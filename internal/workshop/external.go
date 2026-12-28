package workshop

// Режим «веб-сервер на другой машине» (C70, кадры C70.1–C70.8). HTTPS и
// сертификат обслуживает веб-сервер на отдельной машине; здесь только Wynd:
// порт 7676 открыт лишь для машины с веб-сервером, Caddy и сертификат не
// ставятся, а готовый файл настройки человек забирает на ту машину.

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"strings"
)

// externalProxyFile — маркер режима в каталоге установки: обновление, откат и
// удаление узнают режим по серверу, даже если профиль перезапишет старая
// версия Мастерской (в servers.json неизвестные поля теряются).
const externalProxyFile = "external-proxy.json"

// portGuardName — служба, которая возвращает правило ограничения после
// перезагрузки: записи iptables сами не переживают её.
const portGuardName = "wynd-port-guard"

type externalMark struct {
	Mode      string `json:"mode"`
	Bind      string `json:"bind"`
	ProxyAddr string `json:"proxy_addr"`
	SiteURL   string `json:"site_url"`
}

func externalProxyMark(spec Spec) string {
	data, _ := json.MarshalIndent(externalMark{
		Mode:      ModeExternalProxy,
		Bind:      spec.Bind,
		ProxyAddr: spec.ProxyAddr,
		SiteURL:   "https://" + spec.Domain,
	}, "", "  ")
	return string(data) + "\n"
}

// externalProxyCompose — compose режима C70: только Wynd, порт опубликован на
// выбранный адрес этой машины, доверенный прокси — единственный, кто приходит
// к контейнеру (через docker-proxy этой публикации).
func externalProxyCompose(spec Spec) string {
	// Метка «установщик Wynd» — на одной строке: установщик узнаёт свой
	// compose по этой строке (installMark) и переустанавливает Wynd в тот же
	// каталог, когда compose остался после удаления с сохранением данных.
	return `# Wynd за веб-сервером на другой машине (C70). Файл создал установщик Wynd.
# HTTPS и сертификат — на машине с веб-сервером, здесь только Wynd.

services:
  wynd:
    image: ` + spec.imageTag() + `
    ports:
      - "` + spec.Bind + `:7676:7676"
    volumes:
      - ./data:/data
    environment:
      WYND_PUBLIC_URL: https://` + spec.Domain + `
      # Веб-сервер на другой машине приходит к контейнеру через docker-proxy
      # этой публикации: источник всегда шлюз своей сети. Доверяем только ему.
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

// portGuardRules — правило ограничения источника на опубликованном порту:
// новые соединения к bind:7676 принимаются только от машины с веб-сервером.
// Уже установленные соединения не рвутся: правило смотрит только NEW.
func portGuardRules(bind, proxy string) string {
	return "iptables -C DOCKER-USER -p tcp -m conntrack --ctorigdst " + bind +
		" --ctorigdstport 7676 ! -s " + proxy + " -m conntrack --ctstate NEW -j DROP 2>/dev/null" +
		" || iptables -I DOCKER-USER -p tcp -m conntrack --ctorigdst " + bind +
		" --ctorigdstport 7676 ! -s " + proxy + " -m conntrack --ctstate NEW -j DROP"
}

// portGuardUnit — служба, которая ставит правило после каждой загрузки:
// записи iptables сами её не переживают. Повторный запуск ничего не
// дублирует (-C перед -I).
func portGuardUnit(bind, proxy string) string {
	return `[Unit]
Description=Wynd: порт 7676 открыт только веб-серверу на другой машине
After=docker.service
Wants=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/sh -c '` + portGuardRules(bind, proxy) + `'

[Install]
WantedBy=multi-user.target
`
}

// portGuardRemoveScript — снять ограничение, поставленное установкой C70:
// службу и правило. Служба без правила осталась бы переставлять его после
// каждой загрузки уже удалённой установки. Повтор ничего не ломает.
func portGuardRemoveScript(bind, proxy string) string {
	rule := "iptables -D DOCKER-USER -p tcp -m conntrack --ctorigdst " + bind +
		" --ctorigdstport 7676 ! -s " + proxy + " -m conntrack --ctstate NEW -j DROP"
	return `if command -v systemctl >/dev/null 2>&1; then
  systemctl disable --now ` + portGuardName + `.service >/dev/null 2>&1 || true
fi
rm -f /etc/systemd/system/` + portGuardName + `.service
if command -v systemctl >/dev/null 2>&1; then
  systemctl daemon-reload >/dev/null 2>&1 || true
fi
while ` + rule + ` 2>/dev/null; do :; done
`
}

// readExternalMark — режим C70 по серверу: обновление, откат и удаление не
// должны зависеть от того, что помнит профиль (старая Мастерская неизвестные
// поля servers.json теряет). Нет маркера или он чужой — прежний режим.
func readExternalMark(ctx context.Context, sess *Session, l Layout) (*externalMark, bool) {
	if sess == nil {
		return nil, false
	}
	res, err := sess.Exec(ctx, "cat "+ShellPath(l.Root()+"/"+externalProxyFile), nil, shortTimeout)
	if err != nil || res.Code != 0 {
		return nil, false
	}
	return parseExternalMark(res.Output)
}

// parseExternalMark — маркер режима из содержимого файла: чужой или битый
// файл не делает установку внешней.
func parseExternalMark(output string) (*externalMark, bool) {
	var m externalMark
	if json.Unmarshal([]byte(output), &m) != nil || m.Mode != ModeExternalProxy {
		return nil, false
	}
	if _, err := lanAddress(m.Bind); err != nil {
		return nil, false
	}
	if _, err := lanAddress(m.ProxyAddr); err != nil {
		return nil, false
	}
	return &m, true
}

// ExternalRemoval — что режим C70 оставил на сервере после отката: по этим
// адресам окно говорит, где остались настройка сайта и сертификат.
type ExternalRemoval struct {
	Bind      string `json:"bind"`
	ProxyAddr string `json:"proxy_addr"`
}

// normalizeProxyKind — вид веб-сервера в одном написании: форма C70.2 и
// профиль хранят его без различий регистра.
func normalizeProxyKind(kind string) (string, bool) {
	switch v := strings.ToLower(strings.TrimSpace(kind)); v {
	case ProxyNginx, ProxyApache, ProxyCaddy:
		return v, true
	}
	return "", false
}

// externalGuardStep — правило ограничения источника ставится до запуска
// контейнера: план требует, чтобы порт не открывался без него (C70).
func externalGuardStep(spec Spec) step {
	unit := "/etc/systemd/system/" + portGuardName + ".service"
	return step{
		id:    "guard",
		title: "Ограничение доступа",
		do: func(ctx context.Context, r *Run) error {
			r.note("порт 7676 открываем только " + spec.ProxyAddr)
			if err := r.put(ctx, unit, portGuardUnit(spec.Bind, spec.ProxyAddr)); err != nil {
				return err
			}
			res, err := r.sess.Exec(ctx, "systemctl daemon-reload && systemctl enable --now "+portGuardName+".service", nil, shortTimeout)
			if err != nil {
				return err
			}
			if res.Code != 0 {
				return &StepError{
					Message: "Не удалось ограничить доступ к порту 7676",
					Advice:  "Проверьте, что на сервере есть iptables и DOCKER-USER (Docker ставит его сам), и нажмите «Повторить».",
				}
			}
			r.record("правило доступа к порту 7676", "только "+spec.ProxyAddr)
			return nil
		},
	}
}

// externalCheckStep — проверка на самой машине: Wynd слушает адрес интерфейса.
// Сайт проверяется отдельно, когда человек применит настройку веб-сервера
// (кадры C70.5–C70.7), поэтому здесь только локальный ответ и ссылка первого
// запуска.
func externalCheckStep(spec Spec) step {
	return step{
		id:    "check",
		title: "Проверка",
		do: func(ctx context.Context, r *Run) error {
			url := "http://" + spec.Bind + ":7676/api/v1/instance"
			res, err := r.sess.Exec(ctx, "curl -fsS --max-time 20 "+shQuote(url), nil, shortTimeout)
			if err != nil {
				return err
			}
			if res.Code != 0 {
				return &StepError{
					Message: "Wynd не ответил на " + spec.Bind + ":7676",
					Advice:  "Нажмите «Повторить» — возможно, Wynd ещё запускается.",
				}
			}
			var instance struct {
				Version      string `json:"version"`
				Bootstrapped bool   `json:"bootstrapped"`
			}
			if err := json.Unmarshal([]byte(res.Output), &instance); err != nil {
				return &StepError{
					Message: "По адресу " + spec.Bind + ":7676 отвечает не Wynd",
					Advice:  "Проверьте, что порт 7676 на этой машине занимает наш контейнер, и нажмите «Повторить».",
				}
			}
			r.record("проверка "+url, "Wynd "+instance.Version)
			if instance.Bootstrapped {
				// Сервер уже настроен: ссылки первого запуска у него нет.
				return nil
			}
			return r.readBootstrapLink(ctx, "https://"+spec.Domain)
		},
	}
}

// ExternalSiteFile — готовый файл настройки для машины с веб-сервером (кадр
// C70.4): Apache, nginx или Caddy. Имя — предполагаемое имя файла; в самом
// файле комментариями сказано, куда его положить. Содержимое не зависит от
// наших секретов: только домен и адрес этой машины.
func ExternalSiteFile(kind string, spec Spec) (name, content string) {
	upstream := "http://" + spec.Bind + ":7676"
	domain := spec.Domain
	switch kind {
	case ProxyNginx:
		name = "wynd-" + domain + ".conf"
		content = `# Wynd: сайт ` + domain + ` за веб-сервером на другой машине.
# nginx: положите файл в /etc/nginx/sites-available/ и подключите
# (ln -s ../sites-available/` + name + ` ../sites-enabled/), затем nginx -t
# и systemctl reload nginx. Сохраните настройки HTTPS и сертификат этого сайта.
server {
    listen 443 ssl;
    server_name ` + domain + `;

    # Сертификат этого сайта уже настроен — оставьте свои строки ssl_*.

    client_max_body_size 100m;

    location / {
        proxy_pass ` + upstream + `;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
        proxy_request_buffering off;
        proxy_buffering off;
    }
}
`
		return name, content
	case ProxyCaddy:
		name = "Caddyfile"
		content = `# Wynd: сайт ` + domain + ` за веб-сервером на другой машине.
# Caddy: добавьте этот блок в свой Caddyfile, затем caddy validate
# и systemctl reload caddy. Сохраните настройки HTTPS и сертификат сайта.
` + domain + ` {
	header Strict-Transport-Security "max-age=31536000; includeSubDomains"
	reverse_proxy ` + upstream + ` {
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
		return name, content
	default: // Apache
		name = domain + ".conf"
		content = `# Wynd: сайт ` + domain + ` за веб-сервером на другой машине.
# Apache: положите файл в /etc/apache2/sites-available/ и подключите,
# или вставьте блок в уже работающий сайт (:443). Нужны модули proxy,
# proxy_http, headers и setenvif; сохраните настройки HTTPS и сертификат.
ProxyPreserveHost On
RequestHeader unset X-Forwarded-For
RequestHeader set X-Real-IP "%{REMOTE_ADDR}s"
RequestHeader set X-Forwarded-Proto "https"
ProxyPass / ` + upstream + `/ timeout=300 flushpackets=on
ProxyPassReverse / ` + upstream + `/
LimitRequestBody 104857600
SetEnvIfNoCase Accept "text/event-stream" no-gzip
SetEnvIf Request_URI "^/api/v1/probe/" no-gzip
`
		return name, content
	}
}

// ExternalProxySpec — единая проверка адресов режима C70 для плана: адрес
// этой машины принадлежит ей, адреса различаются, порт свободен.
func ExternalProxySpec(rep Report, bind, proxyAddr, domain string) (Spec, error) {
	bindIP, err := lanAddress(bind)
	if err != nil {
		return Spec{}, err
	}
	proxyIP, err := lanAddress(proxyAddr)
	if err != nil {
		return Spec{}, err
	}
	if bindIP == proxyIP {
		return Spec{}, errors.New("Адрес машины с веб-сервером должен отличаться от адреса машины с Wynd")
	}
	mine := false
	for _, a := range rep.Addresses {
		if a == bindIP {
			mine = true
			break
		}
	}
	if !mine {
		return Spec{}, errors.New("Адрес " + bindIP + " не принадлежит этой машине")
	}
	site := NormalizeDomain(domain)
	if site == "" {
		return Spec{}, errors.New("Укажите домен сайта, например wynd.example.org")
	}
	if rep.Port7676 != "" {
		return Spec{}, errors.New("Порт 7676 на этой машине занят: " + rep.Port7676)
	}
	spec := Spec{Mode: ModeExternalProxy, Bind: bindIP, ProxyAddr: proxyIP, Domain: site}
	for _, f := range rep.Findings {
		if f.ID == "clock" && f.Level == LevelNote {
			spec.FixClock = true
		}
	}
	return spec, nil
}

// externalState — выбор режима C70 в мастере: адреса кадра C70.2 и результат
// проверки сайта (кадры C70.5–C70.7).
type externalState struct {
	Bind      string
	ProxyAddr string
	SiteKind  string
	SiteURL   string
	// SiteChecked — последний исход проверки сайта; сохраняется в профиле окном.
	SiteChecked *ExternalSiteCheck
}

// ExternalState — состояние режима C70 для окна.
type ExternalState struct {
	Bind      string             `json:"bind,omitempty"`
	ProxyAddr string             `json:"proxy_addr,omitempty"`
	SiteKind  string             `json:"site_kind,omitempty"`
	SiteURL   string             `json:"site_url,omitempty"`
	SiteCheck *ExternalSiteCheck `json:"site_check,omitempty"`
}

// ExternalSiteCheck — исход проверки сайта C70.
type ExternalSiteCheck struct {
	OK      bool   `json:"ok"`
	Message string `json:"message"`
	Advice  string `json:"advice,omitempty"`
	// Title — заголовок плашки с причиной (кадр C70.6): «Проблема в
	// веб-сервере перед Wynd».
	Title string `json:"title,omitempty"`
}

// ExternalState отдаёт окну выбранные адреса и последнюю проверку сайта.
func (w *Wizard) ExternalState() ExternalState {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.external == nil {
		return ExternalState{}
	}
	st := ExternalState{Bind: w.external.Bind, ProxyAddr: w.external.ProxyAddr, SiteKind: w.external.SiteKind, SiteURL: w.external.SiteURL}
	if w.external.SiteChecked != nil {
		c := *w.external.SiteChecked
		st.SiteCheck = &c
	}
	return st
}

// MakeExternalPlan — план режима C70 (кадр C70.3): по осмотру проверяет адреса,
// свободный порт 7676 и домен; строки плана — из принятого кадра.
func (w *Wizard) MakeExternalPlan(ctx context.Context, bind, proxyAddr, siteKind, domain string) Plan {
	if kind, ok := normalizeProxyKind(siteKind); ok {
		siteKind = kind
	} else {
		return Plan{Message: "Выберите веб-сервер: Apache, nginx или Caddy"}
	}
	w.mu.Lock()
	sess, rep, version := w.session, w.report, w.Version
	w.mu.Unlock()
	if sess == nil || rep == nil {
		return Plan{Message: "Сначала подключитесь к серверу и дождитесь осмотра"}
	}
	// Версия — как в обычном плане: свежая из хранилища, если она известна.
	wynd := version
	if reg, ok := w.Image.(RegistryImage); ok {
		if latest, found := reg.Latest(ctx, sess, rep.Arch); found {
			wynd = latest
		}
	}
	spec, err := ExternalProxySpec(*rep, bind, proxyAddr, domain)
	if err != nil {
		return Plan{Message: err.Error(), Advice: "Проверьте адреса и домен на этом экране."}
	}
	root := w.Root
	if root == "" {
		root = DefaultLayout().Root()
	}
	plan := Plan{
		OK:      true,
		Domain:  spec.Domain,
		Version: wynd,
		Note:    "Проверка пройдена: порт свободен.",
		Install: []string{
			"Wynd и каталог данных " + root + " на " + spec.Bind + ".",
			"К Wynd из локальной сети сможет обращаться только ваш веб-сервер (" + spec.ProxyAddr + ").",
			"Готовую настройку для вашего веб-сервера дадим после установки — применить её нужно будет самостоятельно.",
		},
		Duration: "около минуты",
		CanBuild: w.Source != nil,
		FixClock: spec.FixClock,
	}
	if rep.LegacyUnknown {
		return Plan{Message: "Не удалось определить схему данных Wynd", Advice: "Проверьте доступность исходной базы и повторите осмотр. Мастерская не начнёт обновление с неизвестной схемой."}
	}
	if len(rep.Legacy) > 0 && !legacyTargetAllowed(wynd) {
		return Plan{Message: "Этот выпуск Wynd не подходит для обновления старой базы", Advice: "Для автоматического обновления данных нужен Wynd 0.53.8 или новее."}
	}
	if len(rep.Legacy) > 0 {
		plan.Legacy = append([]string(nil), rep.Legacy...)
		chain := append(append([]string(nil), rep.Legacy...), wynd)
		plan.Install = append(plan.Install, "Сделаем резервную копию исходных данных Wynd", "Обновим данные по очереди: Wynd "+strings.Join(chain, " → "))
		plan.Duration = "зависит от размера данных"
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.session == nil || w.report == nil {
		return Plan{Message: "Сначала подключитесь к серверу и дождитесь осмотра"}
	}
	if w.progress.Running {
		return Plan{Message: "Установка ещё идёт"}
	}
	w.external = &externalState{Bind: spec.Bind, ProxyAddr: spec.ProxyAddr, SiteKind: siteKind, SiteURL: "https://" + spec.Domain}
	w.plan = &plan
	w.progress = Progress{Steps: StepTitles(w.specLocked(plan))}
	return plan
}

// ClearExternal забывает режим C70: человек вернулся к выбору «на этой машине».
func (w *Wizard) ClearExternal() {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.external = nil
}

// RestoreExternal восстанавливает режим C70 из профиля: после перезапуска
// Мастерской или смены профиля ожидающая настройки сайта установка не теряет
// адреса и готовый файл для веб-сервера (кадр C70.4). Уже выбранный в этом
// сеансе режим не перетирается.
func (w *Wizard) RestoreExternal(bind, proxyAddr, siteURL, siteKind string) {
	// Значения приходят из servers.json и могли быть изменены вручную: в
	// файлы настройки и в проверку сайта пускаем только настоящие адреса и
	// https-домен, иначе строка из профиля ушла бы в чужой сайт.
	var err error
	if bind, err = lanAddress(bind); err != nil {
		return
	}
	if proxyAddr, err = lanAddress(proxyAddr); err != nil {
		return
	}
	if !strings.HasPrefix(siteURL, "https://") {
		return
	}
	domain := NormalizeDomain(strings.TrimPrefix(siteURL, "https://"))
	if domain == "" {
		return
	}
	siteURL = "https://" + domain
	if kind, ok := normalizeProxyKind(siteKind); ok {
		siteKind = kind
	} else {
		siteKind = ""
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.external != nil {
		return
	}
	w.external = &externalState{Bind: bind, ProxyAddr: proxyAddr, SiteKind: siteKind, SiteURL: siteURL}
}

// ExternalSiteConfig — готовый файл настройки для выбранного веб-сервера
// (кадр C70.4): имя и содержимое; секретов в нём нет.
func (w *Wizard) ExternalSiteConfig(kind string) (string, string, error) {
	w.mu.Lock()
	ext := w.external
	w.mu.Unlock()
	if ext == nil {
		return "", "", errors.New("Сначала выберите режим «веб-сервер на другой машине»")
	}
	switch kind {
	case "":
		kind = ext.SiteKind
	case ProxyNginx, ProxyApache, ProxyCaddy:
	default:
		return "", "", errors.New("Выберите веб-сервер: Apache, nginx или Caddy")
	}
	if kind == "" {
		// В профиле вид веб-сервера мог не сохраниться; молча давать Apache
		// нельзя — человек получит не тот файл.
		return "", "", errors.New("Выберите веб-сервер: Apache, nginx или Caddy")
	}
	domain := strings.TrimPrefix(ext.SiteURL, "https://")
	name, content := ExternalSiteFile(kind, Spec{Mode: ModeExternalProxy, Domain: domain, Bind: ext.Bind, ProxyAddr: ext.ProxyAddr})
	return name, content, nil
}

// CheckExternalSite проверяет сайт (кадры C70.5–C70.7): домен не должен
// указывать на машину с Wynd; HTTPS отвечает, сертификат подходит; ответил
// тот же экземпляр Wynd, что установлен, — сверяем по метке /api/v1/probe
// (она случайна у каждого процесса и секретов не несёт).
func (w *Wizard) CheckExternalSite(ctx context.Context) ExternalSiteCheck {
	w.mu.Lock()
	sess, ext, probeFn, testCert := w.session, w.external, w.Probe, w.TestCert
	resolver := w.Resolver
	w.mu.Unlock()
	if ext == nil {
		return ExternalSiteCheck{Message: "Этот сервер не в режиме «веб-сервер на другой машине»"}
	}
	if sess == nil {
		return ExternalSiteCheck{Message: "Нет связи с сервером", Advice: "Подключитесь к серверу заново."}
	}
	domain := strings.TrimPrefix(ext.SiteURL, "https://")
	if resolver == nil {
		resolver = net.DefaultResolver
	}
	addrs, err := resolver.LookupHost(ctx, domain)
	if err != nil {
		return ExternalSiteCheck{
			Message: "Домен пока не находится",
			Advice:  "Проверьте запись домена: он должен указывать на машину с веб-сервером. Изменения DNS иногда расходятся по сети за несколько минут.",
		}
	}
	for _, a := range addrs {
		if a == ext.Bind {
			return ExternalSiteCheck{
				Message: "Домен указывает на машину с Wynd",
				Advice:  "Домен должен указывать на машину с веб-сервером, а не на эту. Исправьте запись в панели домена и повторите проверку.",
			}
		}
	}
	probe := probeFn
	if probe == nil {
		probe = httpProbe
		if testCert {
			probe = untrustedProbe
		}
	}
	body, err := probe(ctx, ext.SiteURL+"/api/v1/probe")
	if errors.Is(err, errProbeRedirect) {
		return ExternalSiteCheck{
			Message: "Сайт перенаправляет на другой адрес",
			Advice:  "Проверка идёт прямо на ваш домен; переадресацию не проходим. Уберите перенаправление с домена на другой сайт или проверьте настройку веб-сервера.",
		}
	}
	if err != nil {
		return ExternalSiteCheck{
			Message: "Сайт пока не отвечает",
			Advice:  "Проверьте, что на веб-сервере действуют предложенные Мастерской настройки сайта.",
			Title:   "Проблема в веб-сервере перед Wynd",
		}
	}
	var site struct {
		Instance string `json:"instance"`
	}
	if json.Unmarshal([]byte(body), &site) != nil || site.Instance == "" {
		return ExternalSiteCheck{Message: "По адресу отвечает не Wynd", Advice: "Проверьте, что домен открывает сайт Wynd, а не другую страницу."}
	}
	res, err := sess.Exec(ctx, "curl -fsS --max-time 20 "+shQuote("http://"+ext.Bind+":7676/api/v1/probe"), nil, shortTimeout)
	if err != nil {
		return ExternalSiteCheck{Message: "Нет связи с сервером", Advice: "Подключитесь к серверу заново и повторите проверку."}
	}
	var local struct {
		Instance string `json:"instance"`
	}
	if res.Code != 0 || json.Unmarshal([]byte(res.Output), &local) != nil || local.Instance == "" {
		return ExternalSiteCheck{Message: "Wynd на машине не ответил", Advice: "Проверьте, что контейнер Wynd запущен, и повторите проверку."}
	}
	if local.Instance != site.Instance {
		return ExternalSiteCheck{
			Message: "По адресу отвечает не тот Wynd",
			Advice:  "Веб-сервер направляет запросы не на эту машину. Проверьте адрес в настройке сайта: нужен " + ext.Bind + ":7676.",
		}
	}
	ok := ExternalSiteCheck{OK: true, Message: "Соединение защищено. Ответил установленный Wynd."}
	w.mu.Lock()
	if w.external == ext {
		c := ok
		ext.SiteChecked = &c
	}
	w.mu.Unlock()
	return ok
}

// ExternalSiteFileResult — готовый файл настройки для окна (кадр C70.4):
// имя, содержимое или причина отказа.
type ExternalSiteFileResult struct {
	Name    string `json:"name,omitempty"`
	Content string `json:"content,omitempty"`
	Message string `json:"message,omitempty"`
}
