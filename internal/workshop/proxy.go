package workshop

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path"
	"strings"
	"time"

	"github.com/mixeme/ngxside"
)

// Сервер с чужим веб-сервером (план 45, срез 3). Wynd встаёт за ним: контейнер
// слушает только 127.0.0.1:7676, а сайт добавляется веб-серверу отдельным
// своим файлом. Чужие файлы не правим; перед тем как просить веб-сервер
// перечитать настройку — его собственная проверка; перечитать, а не
// перезапустить: чужие сайты не прерываются (решения владельца, 2026-10-10).

const (
	ProxyNginx  = "nginx"
	ProxyApache = "apache"
	ProxyCaddy  = "caddy"

	// siteMark — первая строка каждого нашего файла сайта: по ней откат
	// отличает своё от чужого.
	siteMark = "# Файл создал установщик Wynd."
	// acmeRoot — отсюда nginx отдаёт ответ на проверку Let's Encrypt.
	acmeRoot = installDir + "/acme"
	// certOursDir — пометки «сертификат этого адреса получили мы»: чужой
	// сертификат откат не отзывает. Лежит вне /opt/wynd: папку убирают и тогда,
	// когда данные и сертификат остаются.
	certOursDir = "/var/lib/wynd-workshop"

	caddyConfig = "/etc/caddy/Caddyfile"

	// exitRejected — веб-сервер не принял настройку с нашим файлом.
	exitRejected = 5
	// Чем кончилась просьба перечитать настройку после удаления нашего файла:
	// настройка не проходила проверку ещё до удаления; перестала проходить
	// после него; проверку прошла, а перечитать не вышло.
	markBrokenBefore = "WYND_PROXY_BROKEN_BEFORE"
	markBrokenAfter  = "WYND_PROXY_BROKEN_AFTER"
	markNotReloaded  = "WYND_PROXY_NOT_RELOADED"
)

// proxyNames — как веб-сервер зовут в окне.
var proxyNames = map[string]string{ProxyNginx: "nginx", ProxyApache: "Apache", ProxyCaddy: "Caddy"}

// nginxLayout печатает, как nginx подключает сайты: «layout=sites» — папки
// sites-available и sites-enabled (Debian, Ubuntu), «layout=confd» — conf.d.
// Ничего не печатает — устроен иначе, своего файла положить некуда.
const nginxLayout = `if grep -Eqs '^[[:space:]]*include[[:space:]].*sites-enabled' /etc/nginx/nginx.conf && [ -d /etc/nginx/sites-available ]; then echo layout=sites; elif grep -Eqs '^[[:space:]]*include[[:space:]].*conf\.d' /etc/nginx/nginx.conf && [ -d /etc/nginx/conf.d ]; then echo layout=confd; fi`

// apacheMods — модули Apache, без которых сайт Wynd не заработает
// (deploy/proxy/apache.conf). Недостающие включаем сами — решение владельца,
// 2026-10-11; это единственное, что меняется в чужом веб-сервере помимо
// своего файла сайта, и план говорит об этом заранее.
var apacheMods = []string{"proxy", "proxy_http", "ssl", "headers", "rewrite", "setenvif"}

// apacheLayout печатает «layout=sites», если Apache устроен как в Debian и
// Ubuntu (sites-available и sites-enabled), и «missing=<модуль>» на каждый
// модуль из apacheMods, который не включён.
const apacheLayout = `if [ -d /etc/apache2/sites-available ] && [ -d /etc/apache2/sites-enabled ]; then echo layout=sites; fi; for m in proxy proxy_http ssl headers rewrite setenvif; do [ -e /etc/apache2/mods-enabled/$m.load ] || echo missing=$m; done`

// missingMods читает строки «missing=…» из вывода apacheLayout.
func missingMods(lines []string) []string {
	var res []string
	for _, l := range lines {
		if m, ok := strings.CutPrefix(strings.TrimSpace(l), "missing="); ok && m != "" {
			res = append(res, m)
		}
	}
	return res
}

func hasLine(lines []string, want string) bool {
	for _, l := range lines {
		if strings.TrimSpace(l) == want {
			return true
		}
	}
	return false
}

// nginxSitePaths — куда лечь файлу сайта и нужна ли ссылка на него. root —
// папка настройки веб-сервера: у Apache раскладка та же.
func nginxSitePaths(lines []string, domain, root string) (file, link string, ok bool) {
	name := "wynd-" + domain + ".conf"
	switch {
	case hasLine(lines, "layout=sites"):
		return root + "/sites-available/" + name, root + "/sites-enabled/" + name, true
	case hasLine(lines, "layout=confd"):
		return root + "/conf.d/" + name, "", true
	}
	return "", "", false
}

// caddySitePath ищет в строках import чужого Caddyfile папку, из которой Caddy
// сам подхватит наш файл: «import conf.d/*», «import /etc/caddy/sites/*.caddy».
// Строка с одним файлом или с местами для подстановки нам не подходит.
func caddySitePath(lines []string, domain string) (string, bool) {
	for _, line := range lines {
		fields := strings.Fields(line)
		if len(fields) != 2 || fields[0] != "import" {
			continue
		}
		dir, pattern := path.Split(fields[1])
		if strings.ContainsAny(dir, "*?[{") {
			continue
		}
		ext := ""
		switch {
		case pattern == "*":
			ext = ".caddy"
		case strings.HasPrefix(pattern, "*.") && !strings.ContainsAny(pattern[2:], "*?[{."):
			ext = pattern[1:]
		default:
			continue
		}
		if !path.IsAbs(dir) {
			dir = path.Join(path.Dir(caddyConfig), dir)
		}
		return path.Join(dir, "wynd-"+domain+ext), true
	}
	return "", false
}

// proxyFinding — помехи чужого веб-сервера: всё, из-за чего свой файл сайта
// положить некуда или нельзя просить веб-сервер его прочитать. lines — секция
// осмотра с именем веб-сервера.
func proxyFinding(proxy string, lines []string) (Finding, bool) {
	broken := func(name, check string) Finding {
		return Finding{
			ID: "proxy", Level: LevelBlock,
			Text:   "В настройке веб-сервера " + name + " есть ошибка",
			Advice: "На сервере уже работает веб-сервер " + name + ". Его ставили не мы, и его настройку Мастерская не меняет. Сейчас в ней ошибка, и с ней " + name + " не примет сайт Wynd. Что не так, покажет на сервере команда:",
			Copy:   check,
			After:  "Исправьте ошибку и нажмите «Проверить снова». Сервер настраивал кто-то другой — попросите его.",
		}
	}
	switch proxy {
	case ProxyNginx:
		if _, _, ok := nginxSitePaths(lines, "x", "/etc/nginx"); !ok {
			return unusualWebServer("proxy"), true
		}
		if !hasLine(lines, "test=ok") {
			return broken("nginx", "nginx -t"), true
		}
	case ProxyApache:
		if !hasLine(lines, "layout=sites") {
			return unusualWebServer("proxy"), true
		}
		if !hasLine(lines, "test=ok") {
			return broken("Apache", "apache2ctl configtest"), true
		}
	case ProxyCaddy:
		if _, ok := caddySitePath(lines, "x"); !ok {
			return Finding{
				ID: "proxy", Level: LevelBlock,
				Text:   "Веб-серверу Caddy нужна одна строка в настройке",
				Advice: "На сервере уже работает веб-сервер Caddy. Его ставили не мы, и его настройку Мастерская не меняет. Чтобы Caddy показывал Wynd, откройте на сервере файл " + caddyConfig + " и допишите в конец строку:",
				Copy:   "import " + path.Dir(caddyConfig) + "/conf.d/*",
				After:  "Потом нажмите «Проверить снова». Сервер настраивал кто-то другой — попросите его.",
			}, true
		}
		if !hasLine(lines, "test=ok") {
			return broken("Caddy", "caddy validate --config "+caddyConfig), true
		}
	}
	return Finding{}, false
}

// ownProxyCompose — /opt/wynd/compose.yaml за чужим веб-сервером: то же, что
// deploy/docker/compose.own-proxy.yaml, но с готовым образом.
func ownProxyCompose(spec Spec) string {
	return `# Wynd за веб-сервером, который уже работает на этом сервере. Файл создал
# установщик Wynd; устроен так же, как deploy/docker/compose.own-proxy.yaml в
# исходниках, — обслуживается по той же документации.

services:
  wynd:
    image: ` + spec.imageTag() + `
    ports:
      - "127.0.0.1:7676:7676"
    volumes:
      - ./data:/data
    environment:
      WYND_PUBLIC_URL: https://` + spec.Domain + `
      # The host proxy reaches the container through docker-proxy, so the
      # source is always the gateway of this network. Trust only it: a wider
      # range would let any container on the host pick its rate-limit bucket.
      WYND_TRUSTED_PROXIES: 172.30.76.1
    networks:
      - wynd
    restart: unless-stopped

networks:
  wynd:
    ipam:
      config:
        - subnet: 172.30.76.0/24
          gateway: 172.30.76.1
`
}

// nginxLocation — то же, что deploy/proxy/nginx.conf.
const nginxLocation = `    location / {
        proxy_pass http://127.0.0.1:7676;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
        proxy_buffering off;
        proxy_read_timeout 300s;
        client_max_body_size 100m;
    }
`

// NginxSite — файл сайта Wynd для чужого nginx. withCert ложно, пока
// сертификата нет: сайт только отвечает на проверку Let's Encrypt — nginx не
// примет настройку со ссылкой на сертификат, которого ещё нет. ipv6 — есть ли
// на сервере IPv6: без него `listen [::]` не примет настройку, потому что nginx
// не сможет открыть сокет (живая проверка 2026-12-23, wynd3). ipv6only=on —
// сокет [::] не забирает на себя IPv4, и оба слушателя уживаются (решение
// владельца 2026-12-23: условный listen по IPv6).
func NginxSite(domain string, withCert, ipv6 bool, l Layout) string {
	s, _ := renderNginxSite(domain, withCert, ipv6, "", l)
	return s
}

func renderNginxSite(domain string, withCert, ipv6 bool, extraNote string, l Layout) (string, error) {
	return ngxside.RenderSite(ngxside.RenderOptions{
		Domain:        domain,
		OwnershipMark: siteMark,
		HeaderSuffix: ` Сайт Wynd за nginx; устроен так же, как
# deploy/proxy/nginx.conf в исходниках. Чтобы убрать — удалите этот файл и
# попросите nginx перечитать настройку.`,
		BackendURL:    "http://127.0.0.1:7676",
		WithTLS:       withCert,
		ACMEWebRoot:   l.Acme(),
		IPv6:          ipv6,
		LocationBlock: nginxLocation,
		ExtraNote:     extraNote,
	})
}

// ipv6RefusedNote — пометка в файле сайта, который положили без слушателей
// IPv6, потому что nginx их не принял.
const ipv6RefusedNote = "\n# Слушатели IPv6 nginx не принял — сайт открыт только по IPv4.\n"

// nginxSiteRefused — файл сайта без слушателей IPv6, когда nginx их не принял.
// Пометка отличает его от файла, который положила прежняя версия Мастерской:
// повтор установки не пробует IPv6 заново и не переписывает файл.
func nginxSiteRefused(domain string, withCert bool, l Layout) string {
	s, _ := renderNginxSite(domain, withCert, false, ipv6RefusedNote, l)
	return s
}

// nginxIPv6 — есть ли на сервере IPv6: глобальный адрес (ссылка «только для
// этой сети» до сайта не дотянется). Команды ip может не быть — тогда IPv6
// считаем отсутствующим, и сайт остаётся только на IPv4, как раньше.
const nginxIPv6 = `ip -6 addr show scope global 2>/dev/null | grep -q 'inet6'`

func nginxHasIPv6(ctx context.Context, r *Run) (bool, error) {
	return r.ok(ctx, nginxIPv6)
}

// apacheHTTPS — то же, что блок на 443 в deploy/proxy/apache.conf.
func apacheHTTPS(domain string) string {
	return `<VirtualHost *:443>
    ServerName ` + domain + `
    SSLEngine on
    SSLCertificateFile /etc/letsencrypt/live/` + domain + `/fullchain.pem
    SSLCertificateKeyFile /etc/letsencrypt/live/` + domain + `/privkey.pem

    RequestHeader unset X-Forwarded-For
    RequestHeader set X-Real-IP "%{REMOTE_ADDR}s"
    RequestHeader set X-Forwarded-Proto "https"

    ProxyPreserveHost On
    ProxyPass        "/" "http://127.0.0.1:7676/" timeout=300 flushpackets=on
    ProxyPassReverse "/" "http://127.0.0.1:7676/"

    LimitRequestBody 104857600
    # mod_deflate buffers streamed responses: keep SSE and probes uncompressed.
    SetEnvIfNoCase Accept "text/event-stream" no-gzip
    SetEnvIf Request_URI "^/api/v1/probe/" no-gzip

    Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains"
</VirtualHost>
`
}

// ApacheSite — файл сайта Wynd для чужого Apache; withCert — как у NginxSite.
func ApacheSite(domain string, withCert bool, l Layout) string {
	s := siteMark + ` Сайт Wynd за Apache; устроен так же, как
# deploy/proxy/apache.conf в исходниках. Чтобы убрать — удалите этот файл и
# ссылку на него в sites-enabled и попросите Apache перечитать настройку.

<VirtualHost *:80>
    ServerName ` + domain + `
    Alias /.well-known/acme-challenge/ ` + l.Acme() + `/.well-known/acme-challenge/
    <Directory ` + l.Acme() + `>
        Require all granted
    </Directory>
    RewriteEngine On
    RewriteCond %{REQUEST_URI} !^/\.well-known/acme-challenge/
    RewriteRule ^ https://%{SERVER_NAME}%{REQUEST_URI} [R=301,L]
</VirtualHost>
`
	if !withCert {
		return s
	}
	return s + "\n" + apacheHTTPS(domain)
}

// siteContent — файл сайта для веб-сервера, которому сертификат получает
// certbot (nginx, Apache). ipv6 относится только к nginx.
func siteContent(spec Spec, withCert, ipv6 bool) string {
	if spec.Proxy == ProxyApache {
		return ApacheSite(spec.Domain, withCert, spec.layout())
	}
	return NginxSite(spec.Domain, withCert, ipv6, spec.layout())
}

// nginxSiteReady — лежит ли на сервере уже подходящий файл сайта nginx (out —
// вывод sha256sum). Подходит вариант по IPv6 на сервере, с сертификатом или
// без него, а если IPv6 есть, но nginx его слушатели не принял — вариант с
// пометкой. full — нужен ли вариант с сертификатом (шаг сертификата).
func nginxSiteReady(ctx context.Context, r *Run, out string, full bool) (bool, error) {
	has, err := nginxHasIPv6(ctx, r)
	if err != nil {
		return false, err
	}
	for _, withCert := range []bool{true, false} {
		if full && !withCert {
			continue
		}
		if strings.Contains(out, sum(siteContent(r.spec, withCert, has))) {
			return true, nil
		}
		if has && strings.Contains(out, sum(nginxSiteRefused(r.spec.Domain, withCert, r.spec.layout()))) {
			return true, nil
		}
	}
	return false, nil
}

// applyNginxSite кладёт файл сайта nginx: со слушателями IPv6, если на сервере
// есть IPv6. Не принял — повторяем без них и с пометкой: установка не падает
// из-за чужой настройки, сайт открыт по IPv4, как было до появления IPv6.
func applyNginxSite(ctx context.Context, r *Run, file, link string, withCert bool) error {
	has, err := nginxHasIPv6(ctx, r)
	if err != nil {
		return err
	}
	if !has {
		return applySite(ctx, r, file, link, siteContent(r.spec, withCert, false))
	}
	err = applySite(ctx, r, file, link, siteContent(r.spec, withCert, true))
	var rejected *StepError
	if !errors.As(err, &rejected) {
		return err
	}
	r.note("nginx не принял слушатели IPv6 — сайт будет открыт только по IPv4")
	return applySite(ctx, r, file, link, nginxSiteRefused(r.spec.Domain, withCert, r.spec.layout()))
}

// CaddySite — файл сайта Wynd для чужого Caddy: deploy/proxy/Caddyfile с
// адресом человека. Сертификат Caddy получает сам.
func CaddySite(domain string) string {
	return siteMark + ` Сайт Wynd за Caddy; устроен так же, как
# deploy/proxy/Caddyfile в исходниках. Чтобы убрать — удалите этот файл и
# попросите Caddy перечитать настройку.

` + domain + ` {
    header Strict-Transport-Security "max-age=31536000; includeSubDomains"
    reverse_proxy 127.0.0.1:7676 {
        flush_interval -1
        header_up X-Real-IP {remote_host}
        header_up X-Forwarded-For {remote_host}
        transport http {
            read_timeout 300s
        }
    }
    request_body {
        max_size 100MB
    }
}
`
}

// proxyKind — как говорить с веб-сервером: его проверка настройки и просьба
// её перечитать.
type proxyKind struct {
	name   string
	test   string
	reload string
	// prepare — что сделать до проверки настройки (включить модули Apache).
	prepare string
	// root — папка настройки веб-сервера.
	root string
	// layout печатает, куда класть файл сайта (строки для nginxSitePaths и
	// caddySitePath).
	layout string
}

func proxyOf(name string) proxyKind {
	switch name {
	case ProxyCaddy:
		return proxyKind{
			name:   "Caddy",
			test:   "caddy validate --config " + caddyConfig + " --adapter caddyfile",
			reload: "systemctl reload caddy",
			layout: "grep -Es '^import[[:space:]]' " + caddyConfig,
		}
	case ProxyApache:
		return proxyKind{
			name:    "Apache",
			test:    "apache2ctl configtest",
			reload:  "systemctl reload apache2",
			prepare: "a2enmod -q " + strings.Join(apacheMods, " "),
			root:    "/etc/apache2",
			layout:  apacheLayout,
		}
	}
	return proxyKind{name: "nginx", test: "nginx -t", reload: "systemctl reload nginx", root: "/etc/nginx", layout: nginxLayout}
}

// sitePaths спрашивает сервер, куда лечь файлу сайта.
func sitePaths(ctx context.Context, r *Run) (file, link string, err error) {
	kind := proxyOf(r.spec.Proxy)
	res, err := r.sess.Exec(ctx, kind.layout, nil, shortTimeout)
	if err != nil {
		return "", "", err
	}
	lines := strings.Split(res.Output, "\n")
	ok := false
	if r.spec.Proxy == ProxyCaddy {
		file, ok = caddySitePath(lines, r.spec.Domain)
	} else {
		file, link, ok = nginxSitePaths(lines, r.spec.Domain, kind.root)
	}
	if !ok {
		return "", "", &StepError{
			Message: "Настройка " + kind.name + " изменилась после осмотра",
			Advice:  "Файл сайта Wynd положить некуда. Вернитесь к осмотру и нажмите «Проверить снова» — он скажет, что не так.",
		}
	}
	return file, link, nil
}

// applySite кладёт файл сайта и просит веб-сервер его прочитать — одним
// сценарием: оборвись связь посередине, сервер сам доведёт дело до конца.
// Проверку настройка не прошла — возвращаем, как было до нас (прежний наш файл
// или ничего), и веб-сервер не трогаем.
func applySite(ctx context.Context, r *Run, file, link, content string) error {
	kind := proxyOf(r.spec.Proxy)
	if r.spec.Proxy == ProxyNginx {
		return applyNginxViaLib(ctx, r, kind, file, link, content)
	}
	enable, disable := "", ""
	if link != "" {
		enable = "ln -sfn " + file + " " + link
		disable = " " + link
	}
	// Запасные копии — в /opt/wynd: чужой Caddy читает из своей папки все файлы
	// подряд, лишний там станет частью настройки.
	root := r.layout.Root()
	script := `set -e
keep=` + root + `/site.prev
mkdir -p ` + root + ` ` + path.Dir(file) + `
rm -f "$keep"
if [ -f ` + file + ` ]; then cp -p ` + file + ` "$keep"; fi
cat > ` + root + `/site.new
mv ` + root + `/site.new ` + file + `
` + enable + `
` + kind.prepare + `
if ` + kind.test + ` 2>&1; then
  rm -f "$keep"
  ` + kind.reload + ` 2>&1
else
  if [ -f "$keep" ]; then mv "$keep" ` + file + `; else rm -f ` + file + disable + `; fi
  exit ` + fmt.Sprint(exitRejected) + `
fi`
	res, err := r.sess.Exec(ctx, script, strings.NewReader(content), shortTimeout)
	r.record("запись файла "+file+"\n"+kind.test+" && "+kind.reload, res.Output)
	if err != nil {
		return err
	}
	switch res.Code {
	case 0:
		return nil
	case exitRejected:
		return &StepError{
			Message: kind.name + " не принял настройку сайта Wynd",
			Advice:  "Свой файл мы убрали, " + kind.name + " не трогали — остальные сайты на сервере работают как раньше. Что ответил " + kind.name + ", видно в «подробностях».",
		}
	}
	return &commandError{command: script, output: res.Output, code: res.Code}
}

// ngxSessionRunner — ngxside.Runner поверх SSH-сессии Мастерской: клиент SSH
// остаётся в Мастерской, библиотека получает только выполнение команд и файлы.
type ngxSessionRunner struct{ sess *Session }

func (s *ngxSessionRunner) Exec(ctx context.Context, command string, stdin io.Reader, _ int64) (ngxside.ExecResult, error) {
	timeout := shortTimeout
	if deadline, ok := ctx.Deadline(); ok {
		if left := time.Until(deadline); left < timeout {
			timeout = left
		}
	}
	if timeout <= 0 {
		timeout = time.Second
	}
	res, err := s.sess.Exec(ctx, command, stdin, timeout)
	if err != nil {
		return ngxside.ExecResult{}, err
	}
	return ngxside.ExecResult{Stdout: res.Output, Code: res.Code}, nil
}

func (s *ngxSessionRunner) ReadFile(ctx context.Context, p string) ([]byte, error) {
	res, err := s.sess.Exec(ctx, "cat -- "+shQuote(p), nil, shortTimeout)
	if err != nil {
		return nil, err
	}
	if res.Code != 0 {
		return nil, fmt.Errorf("cat %s: %s", p, strings.TrimSpace(res.Output))
	}
	return []byte(res.Output), nil
}

func (s *ngxSessionRunner) WriteFile(ctx context.Context, p string, data []byte, perm fs.FileMode) error {
	cmd := "cat > " + shQuote(p) + " && chmod " + fmt.Sprintf("%04o", perm.Perm()) + " " + shQuote(p)
	res, err := s.sess.Exec(ctx, cmd, bytes.NewReader(data), shortTimeout)
	if err != nil {
		return err
	}
	if res.Code != 0 {
		return fmt.Errorf("write %s: %s", p, strings.TrimSpace(res.Output))
	}
	return nil
}

// applyNginxViaLib кладёт наш файл сайта через ngxside: проверка владения по
// siteMark, nginx -t до изменений и до reload, перечитывание (не перезапуск) и
// строгий откат только своего файла и своей ссылки при отказе. Тексты ошибок
// для окна прежние.
func applyNginxViaLib(ctx context.Context, r *Run, kind proxyKind, file, link, content string) error {
	layoutKind := ngxside.LayoutConfD
	if link != "" || strings.Contains(file, "/sites-available/") {
		layoutKind = ngxside.LayoutSites
	}
	sr := &ngxSessionRunner{sess: r.sess}
	plan, err := ngxside.BuildPlan(ctx, sr, ngxside.ApplyOptions{
		Domain:         r.spec.Domain,
		Prefix:         "wynd-",
		OwnershipMark:  siteMark,
		Content:        content,
		Root:           kind.root,
		LayoutKind:     layoutKind,
		FilePath:       file,
		LinkPath:       link,
		StageDir:       r.layout.Root(),
		TestCommand:    kind.test,
		ReloadCommand:  kind.reload,
		CommandTimeout: shortTimeout,
	})
	if err != nil {
		var pre *ngxside.PreexistingError
		if errors.As(err, &pre) {
			r.record(kind.test, pre.Output)
			return &StepError{
				Message: kind.name + " уже не проходит свою проверку",
				Advice:  "Свой файл мы не клали: чужие сайты не должны пострадать. Исправьте настройку nginx и нажмите «Проверить снова» — подробности ответа nginx ниже.",
			}
		}
		return err
	}
	_, err = ngxside.Apply(ctx, sr, plan)
	logCmd := kind.test + " && " + kind.reload + " (ngxside)"
	if err == nil {
		r.record(logCmd, "ok")
		return nil
	}
	var rejected *ngxside.RejectedError
	var reloadErr *ngxside.ReloadError
	switch {
	case errors.As(err, &rejected):
		r.record(logCmd, rejected.Output)
		return &StepError{
			Message: kind.name + " не принял настройку сайта Wynd",
			Advice:  "Свой файл мы убрали, " + kind.name + " не трогали — остальные сайты на сервере работают как раньше. Что ответил " + kind.name + ", видно в «подробностях».",
		}
	case errors.As(err, &reloadErr):
		r.record(logCmd, reloadErr.Output)
		return &commandError{command: kind.reload, output: reloadErr.Output, code: 1}
	default:
		return err
	}
}

func certPresent(domain string) string {
	return "test -s /etc/letsencrypt/live/" + domain + "/fullchain.pem"
}

// siteStep — сайт Wynd в чужом веб-сервере. У nginx до сертификата — только
// ответ на проверку Let's Encrypt; полный сайт допишет шаг сертификата.
func siteStep(spec Spec) step {
	kind := proxyOf(spec.Proxy)
	return step{
		id:    "site",
		title: "Сайт в " + kind.name,
		done: func(ctx context.Context, r *Run) (bool, error) {
			file, _, err := sitePaths(ctx, r)
			if err != nil {
				return false, err
			}
			res, err := r.sess.Exec(ctx, "sha256sum "+file+" 2>/dev/null", nil, shortTimeout)
			if err != nil {
				return false, err
			}
			if spec.Proxy == ProxyCaddy {
				return strings.Contains(res.Output, sum(CaddySite(spec.Domain))), nil
			}
			if spec.Proxy == ProxyNginx {
				return nginxSiteReady(ctx, r, res.Output, false)
			}
			return strings.Contains(res.Output, sum(siteContent(spec, true, false))) || strings.Contains(res.Output, sum(siteContent(spec, false, false))), nil
		},
		do: func(ctx context.Context, r *Run) error {
			file, link, err := sitePaths(ctx, r)
			if err != nil {
				return err
			}
			if spec.Proxy == ProxyCaddy {
				return applySite(ctx, r, file, link, CaddySite(spec.Domain))
			}
			if _, err := r.must(ctx, "mkdir -p "+r.layout.Acme(), shortTimeout); err != nil {
				return err
			}
			has, err := r.ok(ctx, certPresent(spec.Domain))
			if err != nil {
				return err
			}
			if spec.Proxy == ProxyNginx {
				return applyNginxSite(ctx, r, file, link, has)
			}
			return applySite(ctx, r, file, link, siteContent(spec, has, false))
		},
	}
}

// certbotScript ставит certbot, если его нет, и включает плановое продление.
// Стоит и ведёт чужие сертификаты — пользуемся им же, чужие не трогаем.
// Без таймера на чистом сервере продление не запускается (находка переезда
// 2026-12-17); на системах без systemd шаг пропускается.
const certbotScript = `command -v certbot >/dev/null 2>&1 || {
  export DEBIAN_FRONTEND=noninteractive
  apt-get -o DPkg::Lock::Timeout=600 install -y -qq certbot
}
if command -v systemctl >/dev/null 2>&1; then
  systemctl enable --now certbot.timer >/dev/null 2>&1 || true
fi`

// proxySubnet — сеть Docker, через которую хост-прокси дотягивается до контейнера
// Wynd (compose.own-proxy.yaml, deploy). Другой диапазон на цели — konflikt.
const proxySubnet = "172.30.76.0/24"
const proxyGateway = "172.30.76.1"

// proxyNetworkCheck — какие сети Docker уже занимают диапазон прокси.
// Выводит «проект|имя» по одной строке; пусто — диапазон свободен.
const proxyNetworkCheck = `docker network ls -q 2>/dev/null | while read -r n; do
  sub=$(docker network inspect -f '{{range .IPAM.Config}}{{.Subnet}} {{end}}' "$n" 2>/dev/null)
  case " $sub " in
    *" ` + proxySubnet + ` "*)
      line=$(docker network inspect -f '{{index .Labels "com.docker.compose.project"}}|{{.Name}}' "$n" 2>/dev/null)
      if [ -n "$line" ]; then echo "$line"; fi
      ;;
  esac
done`

// networkConflict возвращает имя чужой сети, занявшей диапазон прокси.
// Своя сеть (тот же проект) не считается конфликтом.
func networkConflict(out, project string) string {
	for _, line := range strings.Split(strings.ReplaceAll(out, "\r\n", "\n"), "\n") {
		proj, name, ok := strings.Cut(strings.TrimSpace(line), "|")
		if !ok || name == "" || proj == project {
			continue
		}
		return name
	}
	return ""
}

// certbotWait — certbot, который ждёт своей очереди. Запускать его можно по
// одному, а плановое продление держит замок до восьми минут: перед работой оно
// выжидает случайное время (проба 2026-10-10: и выпуск, и отзыв отвечали
// «Another instance of Certbot is already running»). Ждём до десяти минут.
const certbotWait = `cb() {
  n=0
  while :; do
    out=$(certbot "$@" 2>&1); code=$?
    case "$out" in
      *"Another instance of Certbot"*) n=$((n+1)); if [ "$n" -ge 60 ]; then break; fi; sleep 10 ;;
      *) break ;;
    esac
  done
  printf '%s\n' "$out"
  return $code
}
`

// certbotIssue получает сертификат через папку, которую отдаёт наш сайт в
// nginx: в настройку nginx certbot не заходит. После каждого продления nginx
// перечитывает настройку — иначе продолжит отдавать прежний сертификат.
func certbotIssue(spec Spec) string {
	cmd := certbotWait + "cb certonly --non-interactive --agree-tos --register-unsafely-without-email --webroot -w " + spec.layout().Acme() +
		" -d " + spec.Domain + " --deploy-hook '" + proxyOf(spec.Proxy).reload + "'"
	if spec.TestCert {
		cmd += " --test-cert"
	}
	return cmd + " && mkdir -p " + certOursDir + " && : > " + certOursDir + "/cert-" + spec.Domain
}

// waitSite ждёт, пока сайт откроется по HTTPS с действующим сертификатом.
func waitSite(ctx context.Context, r *Run, spec Spec, wait time.Duration) error {
	url := "https://" + spec.Domain + "/health"
	deadline := time.Now().Add(wait)
	for {
		_, err := r.probe(ctx, url)
		if err == nil {
			r.record("проверка "+url, "сайт открывается, сертификат действует")
			return nil
		}
		if errors.Is(err, ErrUnreachable) {
			return err
		}
		if time.Now().After(deadline) {
			r.record("проверка "+url, err.Error())
			return errSiteDown
		}
		if err := sleep(ctx, pollInterval); err != nil {
			return err
		}
	}
}

var errSiteDown = errors.New("workshop: site does not answer")

// nginxCertStep — сертификат от Let's Encrypt через certbot и сайт на 443.
func nginxCertStep(spec Spec) step {
	return step{
		id:    "cert",
		title: "Сертификат для " + spec.Domain,
		do: func(ctx context.Context, r *Run) error {
			has, err := r.ok(ctx, certPresent(spec.Domain))
			if err != nil {
				return err
			}
			if !has {
				r.note("ставим certbot — он получает сертификаты")
				if _, err := r.must(ctx, certbotScript, packageTimeout); err != nil {
					return err
				}
				r.note("ждём ответа Let's Encrypt")
				out, err := r.must(ctx, certbotIssue(spec), 20*time.Minute)
				var failed *commandError
				switch {
				case errors.As(err, &failed) && containsAny(out, "too many certificates", "rateLimited", "too many failed authorizations"):
					return &StepError{
						Message: "Let's Encrypt пока не выдаёт сертификат для этого адреса",
						Advice:  "Для " + spec.Domain + " за последние дни запросили слишком много сертификатов — так бывает после нескольких установок подряд. Когда можно будет снова, видно в «подробностях». Сделанное осталось на месте: позже нажмите «Повторить».",
					}
				case errors.As(err, &failed) && containsAny(out, "Challenge failed", "unauthorized", "Timeout during connect", "DNS problem", "Connection refused"):
					return &StepError{
						Message: "Сертификат не выдали",
						Advice:  "Let's Encrypt не смог зайти на " + spec.Domain + " по порту 80. Проверьте, что входящий порт 80 открыт в панели хостинга (брандмауэр) и что адрес указывает на этот сервер, и нажмите «Повторить».",
					}
				case err != nil:
					return err
				}
			}
			file, link, err := sitePaths(ctx, r)
			if err != nil {
				return err
			}
			res, err := r.sess.Exec(ctx, "sha256sum "+file+" 2>/dev/null", nil, shortTimeout)
			if err != nil {
				return err
			}
			ready, err := nginxSiteReady(ctx, r, res.Output, true)
			if err != nil {
				return err
			}
			if !ready {
				if err := applyNginxSite(ctx, r, file, link, true); err != nil {
					return err
				}
			}
			if err := waitSite(ctx, r, spec, time.Minute); err != nil {
				if !errors.Is(err, errSiteDown) {
					return err
				}
				return &StepError{
					Message: "Сертификат получен, но сайт не открывается",
					Advice:  "Чаще всего входящий порт 443 закрыт в панели хостинга (брандмауэр). Откройте его и нажмите «Повторить».",
				}
			}
			return nil
		},
		explain: func(_ error, output string) *StepError {
			if e := aptBusy(output); e != nil {
				return e
			}
			return noInternet(output, "certbot")
		},
	}
}

// rollbackProxy — часть отката для чужого веб-сервера. Сама находит, что
// убирать: откат зовут и без плана, для сервера, где Wynd уже стоял. Свои
// файлы сайта узнаёт по первой строке, адрес сайта читает из compose.yaml.
// Веб-сервер перечитывает настройку только после своей проверки. Проверка
// идёт дважды — до удаления нашего файла и после: иначе не отличить ошибку,
// которая в настройке уже была, от той, что появилась из-за удаления. Не
// прошла — наш файл всё равно убран, а перечитают настройку при следующем случае.
func rollbackProxy(l Layout, keepData bool) string {
	script := `dom=$(sed -n 's|.*WYND_PUBLIC_URL: https://||p' ` + ShellPath(l.Compose()) + ` 2>/dev/null | head -n 1)
mark=` + shQuote(siteMark) + `
ngx=; cdy=; apa=
ngx_pre=; apa_pre=; cdy_pre=
if command -v nginx >/dev/null 2>&1 && nginx -t >/dev/null 2>&1; then ngx_pre=ok; fi
if command -v apache2ctl >/dev/null 2>&1 && apache2ctl configtest >/dev/null 2>&1; then apa_pre=ok; fi
if command -v caddy >/dev/null 2>&1 && ` + proxyOf(ProxyCaddy).test + ` >/dev/null 2>&1; then cdy_pre=ok; fi
broken() { if [ -n "$1" ]; then echo ` + markBrokenAfter + `; else echo ` + markBrokenBefore + `; fi; }
for f in /etc/apache2/sites-enabled/wynd-*.conf /etc/apache2/sites-available/wynd-*.conf; do
  if grep -qsF "$mark" "$f"; then rm -f "$f"; apa=1; fi
done
for f in /etc/nginx/sites-enabled/wynd-*.conf /etc/nginx/sites-available/wynd-*.conf /etc/nginx/conf.d/wynd-*.conf; do
  if grep -qsF "$mark" "$f"; then rm -f "$f"; ngx=1; fi
done
for f in $(grep -rlsF "$mark" ` + path.Dir(caddyConfig) + ` 2>/dev/null); do
  case "$(basename "$f")" in wynd-*) rm -f "$f"; cdy=1 ;; esac
done
if [ -n "$ngx" ]; then
  if nginx -t 2>&1; then systemctl reload nginx 2>&1 || echo ` + markNotReloaded + `; else broken "$ngx_pre"; fi
fi
if [ -n "$apa" ]; then
  if apache2ctl configtest 2>&1; then systemctl reload apache2 2>&1 || echo ` + markNotReloaded + `; else broken "$apa_pre"; fi
fi
if [ -n "$cdy" ]; then
  if ` + proxyOf(ProxyCaddy).test + ` 2>&1; then systemctl reload caddy 2>&1 || echo ` + markNotReloaded + `; else broken "$cdy_pre"; fi
fi
`
	if keepData {
		return script
	}
	// Данные удаляют — сертификат, который получили мы, отзываем; certbot после
	// отзыва сам убирает его из продления. Сам certbot остаётся, как Docker.
	// У чужого Caddy сертификат адреса Wynd лежит в его хранилище: наш сайт из
	// настройки уже убран, Caddy им больше не занят — отзываем так же, как из
	// тома своего Caddy, и убираем из хранилища вместе с ключом.
	return script + certbotWait + `if [ -n "$dom" ] && [ -e ` + certOursDir + `/cert-"$dom" ]; then
  if cb revoke --non-interactive --cert-name "$dom" --delete-after-revoke --reason cessationofoperation; then
    echo "` + markRevoked + ` $dom"
  else
    echo "` + markRevokeFailed + ` $dom"
    cb delete --non-interactive --cert-name "$dom" || true
  fi
fi
rm -rf ` + certOursDir + `
if [ -n "$cdy" ] && [ -n "$dom" ] && command -v docker >/dev/null 2>&1; then
  store=$(getent passwd caddy | cut -d: -f6)/.local/share/caddy
  if ls "$store"/certificates/*/"$dom"/*.crt >/dev/null 2>&1; then
    docker run --rm -e DOM="$dom" -v "$store":/data/caddy:ro --entrypoint sh ` + certbotImage + ` -c '` + revokeLoop + `' 2>&1 || echo "` + markRevokeFailed + ` certbot did not run"
    docker image rm ` + certbotImage + ` >/dev/null 2>&1 || true
    rm -rf "$store"/certificates/*/"$dom"
  fi
fi
`
}
