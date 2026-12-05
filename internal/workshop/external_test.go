package workshop

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// C70: установка за веб-сервером на другой машине — только Wynd, порт на
// адресе этой машины, правило доступа ставится до запуска, Caddy и certbot не
// участвуют, сайт проверяется отдельно.
func TestInstallExternalProxy(t *testing.T) {
	fastPolls(t)
	host := newFakeHost()
	spec := testSpec(t)
	spec.Mode = ModeExternalProxy
	spec.Bind, spec.ProxyAddr = "192.168.1.20", "192.168.1.10"
	sess := dialHost(t, host)

	res := Install(context.Background(), sess, spec, nil)
	if !res.Done || res.Failure != nil {
		t.Fatalf("установка не прошла: %+v\n%+v", res.Failure, res.Log)
	}
	var ids []string
	for _, s := range res.Steps {
		ids = append(ids, s.ID)
	}
	if got := strings.Join(ids, " "); got != "docker place image files guard start check" {
		t.Fatalf("шаги: %s", got)
	}
	compose := host.files[installDir+"/compose.yaml"]
	if compose != ComposeFile(spec) || !strings.Contains(compose, `"192.168.1.20:7676:7676"`) ||
		!strings.Contains(compose, "WYND_TRUSTED_PROXIES: 172.30.76.1") || strings.Contains(compose, "caddy") {
		t.Fatalf("compose.yaml: %s", compose)
	}
	if _, ok := host.files[installDir+"/Caddyfile"]; ok {
		t.Fatal("в режиме C70 свой Caddyfile не нужен")
	}
	mark := host.files[installDir+"/external-proxy.json"]
	if !strings.Contains(mark, `"mode": "external-proxy"`) || !strings.Contains(mark, `"bind": "192.168.1.20"`) ||
		!strings.Contains(mark, `"proxy_addr": "192.168.1.10"`) || !strings.Contains(mark, `"site_url": "https://family.example.ru"`) {
		t.Fatalf("маркер режима: %s", mark)
	}
	for path := range host.files {
		if strings.Contains(path, "port-guard") {
			t.Logf("файл: %s", path)
		}
	}
	guard := host.files["/etc/systemd/system/"+portGuardName+".service"]
	if !strings.Contains(guard, "! -s 192.168.1.10") || !strings.Contains(guard, "--ctorigdst 192.168.1.20") ||
		!strings.Contains(guard, "--ctorigdstport 7676") {
		t.Fatalf("служба ограничения: %q; изменения: %q", guard, host.changes)
	}
	for _, c := range host.changes {
		if strings.HasPrefix(c, "cb certonly") {
			t.Fatalf("сертификат не наш: %s", c)
		}
	}
	// Правило ставится до запуска: в журнале шагов guard раньше start.
	g, s := -1, -1
	for i, step := range res.Steps {
		switch step.ID {
		case "guard":
			g = i
		case "start":
			s = i
		}
	}
	if g < 0 || s < 0 || g > s {
		t.Fatalf("правило доступа после запуска: %d > %d", g, s)
	}

	// Повтор: сервер уже работает — меняется только запуск.
	host.changes = nil
	if res := Install(context.Background(), sess, spec, nil); !res.Done {
		t.Fatalf("повтор: %+v", res.Failure)
	}
}

// C70: свой compose узнаётся установщиком по метке «установщик Wynd».
// Без неё повторная установка в тот же каталог отказывается («уже есть
// свой compose.yaml») — после удаления с сохранением данных compose остаётся.
func TestExternalComposeCarriesInstallMark(t *testing.T) {
	c := externalProxyCompose(Spec{
		Mode:      ModeExternalProxy,
		Domain:    "wynd.example.org",
		Bind:      "192.168.1.20",
		ProxyAddr: "192.168.1.10",
		Version:   "0.62.0",
	})
	if !strings.Contains(c, installMark) {
		t.Fatalf("в compose режима C70 нет метки %q:\n%s", installMark, c)
	}
}

func TestExternalProxyPlanValidation(t *testing.T) {
	rep := ParseInspection(cleanUbuntu, "root", time.Unix(1791460003, 0))
	spec, err := ExternalProxySpec(rep, "185.12.34.56", "185.12.34.57", "https://family.example.ru/path")
	if err != nil || spec.Mode != ModeExternalProxy || spec.Domain != "family.example.ru" || spec.Bind != "185.12.34.56" {
		t.Fatalf("годный план: %+v %v", spec, err)
	}
	if _, err := ExternalProxySpec(rep, "10.0.0.5", "185.12.34.57", "family.example.ru"); err == nil {
		t.Fatal("чужой адрес машины принят")
	}
	if _, err := ExternalProxySpec(rep, "185.12.34.56", "185.12.34.56", "family.example.ru"); err == nil {
		t.Fatal("одинаковые адреса приняты")
	}
	if _, err := ExternalProxySpec(rep, "185.12.34.56", "185.12.34.57", "не домен"); err == nil {
		t.Fatal("негодный домен принят")
	}
	busy := ParseInspection(strings.Replace(cleanUbuntu, "## ports\n",
		"## ports\nLISTEN 0      4096          0.0.0.0:7676      0.0.0.0:*    users:((\"nginx\",pid=1,fd=1))\n", 1),
		"root", time.Unix(1791460003, 0))
	if _, err := ExternalProxySpec(busy, "185.12.34.56", "185.12.34.57", "family.example.ru"); err == nil {
		t.Fatal("занятый порт принят")
	}
}

func TestExternalSiteFile(t *testing.T) {
	spec := Spec{Mode: ModeExternalProxy, Domain: "family.example.ru", Bind: "192.168.1.20", ProxyAddr: "192.168.1.10"}
	cases := []struct{ kind, name, hint string }{
		{ProxyNginx, "wynd-family.example.ru.conf", "/etc/nginx/sites-available/"},
		{ProxyApache, "family.example.ru.conf", "/etc/apache2/sites-available/"},
		{ProxyCaddy, "Caddyfile", "Caddyfile"},
	}
	for _, c := range cases {
		name, content := ExternalSiteFile(c.kind, spec)
		if name != c.name || !strings.Contains(content, "http://192.168.1.20:7676") ||
			!strings.Contains(content, "family.example.ru") || !strings.Contains(content, c.hint) {
			t.Fatalf("%s: %q\n%s", c.kind, name, content)
		}
	}
}

// portGuardRules сначала проверяет правило (-C), потом вставляет (-I):
// повторная установка не плодит строки.
func TestPortGuardRules(t *testing.T) {
	rule := portGuardRules("192.168.1.20", "192.168.1.10")
	if !strings.Contains(rule, "-C DOCKER-USER") || !strings.Contains(rule, "|| iptables -I DOCKER-USER") ||
		!strings.Contains(rule, "! -s 192.168.1.10") || !strings.Contains(rule, "--ctstate NEW") {
		t.Fatalf("правило: %s", rule)
	}
}

// Удаление режима C70 снимает службу и правило ограничения — иначе они
// остались бы на сервере после того, как установки уже нет.
func TestPortGuardRemoveScript(t *testing.T) {
	script := portGuardRemoveScript("192.168.1.20", "192.168.1.10")
	for _, want := range []string{
		"systemctl disable --now " + portGuardName + ".service",
		"rm -f /etc/systemd/system/" + portGuardName + ".service",
		"iptables -D DOCKER-USER",
		"--ctorigdst 192.168.1.20",
		"! -s 192.168.1.10",
		"--ctorigdstport 7676",
	} {
		if !strings.Contains(script, want) {
			t.Fatalf("в снятии ограничения нет %q:\n%s", want, script)
		}
	}
}

// Маркер режима читается только свой и с годными адресами: чужой или битый
// файл не делает установку внешней.
func TestExternalMarkParsing(t *testing.T) {
	spec := Spec{Mode: ModeExternalProxy, Domain: "family.example.ru", Bind: "192.168.1.20", ProxyAddr: "192.168.1.10"}
	mark, ok := parseExternalMark(externalProxyMark(spec))
	if !ok || mark.Bind != "192.168.1.20" || mark.ProxyAddr != "192.168.1.10" || mark.SiteURL != "https://family.example.ru" {
		t.Fatalf("маркер: %+v %v", mark, ok)
	}
	for _, bad := range []string{
		"",
		"не json",
		`{"mode":"external-proxy","bind":"0.0.0.0","proxy_addr":"192.168.1.10"}`,
		`{"mode":"external-proxy","bind":"192.168.1.20","proxy_addr":""}`,
		`{"mode":"other","bind":"192.168.1.20","proxy_addr":"192.168.1.10"}`,
	} {
		if _, ok := parseExternalMark(bad); ok {
			t.Fatalf("принят чужой маркер: %q", bad)
		}
	}
}

// C211: профиль, созданный подключением к существующей установке C70, узнаёт
// режим с маркера на сервере — как это сделала бы установка из этого окна
// (SetExternalProxy). Без этого окно показывает обычный диалог удаления вместо
// C70.8 и не открывает путь C70. Вид веб-сервера маркер не называет — профиль
// его не выдумывает.
func TestServerPageAdoptsExternalModeIntoProfile(t *testing.T) {
	w, _ := testWorkshop(t)
	p := addProfile(t, w, "one.example.org")

	spec := Spec{Mode: ModeExternalProxy, Domain: "family.example.ru", Bind: "192.168.1.20", ProxyAddr: "192.168.1.10", Version: "0.68.0"}
	l := DefaultLayout()
	sess := dialTestHost(t, func(command string, _ []byte) (string, int) {
		switch {
		case command == "true":
			return "", 0
		case command == l.StateScript():
			return "@image ghcr.io/mixeme/wynd:0.68.0\n@url https://family.example.ru\n@running abc\n@container wynd\n", 0
		case command == "cat "+ShellPath(l.Root()+"/"+externalProxyFile):
			return externalProxyMark(spec), 0
		}
		return "unexpected: " + command, 127
	})
	w.mu.Lock()
	s := w.find(p.ID)
	s.wizard.mu.Lock()
	s.wizard.session = sess
	s.wizard.mu.Unlock()
	w.mu.Unlock()

	// Как делает окно: страница сервера через WithProfile, затем RememberCheck
	// с результатом (cmd/wynd-workshop/profiles.go, profileCallWith).
	var page ServerPage
	if err := w.WithProfile(p.ID, false, func(wiz *Wizard, _ ServerProfile) {
		page = wiz.ServerPage(context.Background())
	}); err != nil {
		t.Fatal(err)
	}
	if !page.OK || !page.State.Installed {
		t.Fatalf("страница сервера: %+v", page)
	}
	check := ServerCheck{At: time.Now().UTC(), Domain: page.State.Domain, Version: page.State.Version,
		Installed: page.State.Installed, Running: page.State.Running, FreeBytes: page.State.FreeBytes, Root: page.State.Root}
	if err := w.RememberCheck(p.ID, check); err != nil {
		t.Fatal(err)
	}

	got := w.Profiles()[0]
	if got.Mode != ModeExternalProxy || got.Bind != "192.168.1.20" ||
		got.ProxyAddr != "192.168.1.10" || got.SiteURL != "https://family.example.ru" {
		t.Fatalf("режим C70 не попал в профиль: %+v", got.ServerProfile)
	}
	if got.SiteKind != "" {
		t.Fatalf("вид веб-сервера выдуман: %+v", got.ServerProfile)
	}

	// Подтверждённый маркер не сбрасывает отметку «сайт проверен»: адреса не
	// менялись (тот же проход SetExternalProxy без смены адресов).
	if err := w.SetSiteChecked(p.ID, true); err != nil {
		t.Fatal(err)
	}
	if err := w.WithProfile(p.ID, false, func(wiz *Wizard, _ ServerProfile) {
		page = wiz.ServerPage(context.Background())
	}); err != nil {
		t.Fatal(err)
	}
	check.At = time.Now().UTC()
	if err := w.RememberCheck(p.ID, check); err != nil {
		t.Fatal(err)
	}
	if got := w.Profiles()[0]; !got.SiteChecked || got.Mode != ModeExternalProxy {
		t.Fatalf("повторное подтверждение сбросило состояние: %+v", got.ServerProfile)
	}
}

// Обновление меняет только образ: порт на адресе машины и доверенный прокси
// режима C70 остаются, ограничение источника не переписывается.
func TestSetImageKeepsExternalProxy(t *testing.T) {
	spec := Spec{Mode: ModeExternalProxy, Domain: "family.example.ru", Bind: "192.168.1.20", ProxyAddr: "192.168.1.10", Version: "9.9.9"}
	compose := externalProxyCompose(spec)
	next, ok := SetImage(compose, "wynd:9.9.10")
	if !ok || !strings.Contains(next, "image: wynd:9.9.10") {
		t.Fatalf("образ не заменён: %v\n%s", ok, next)
	}
	for _, want := range []string{`"192.168.1.20:7676:7676"`, "WYND_TRUSTED_PROXIES: 172.30.76.1", "WYND_PUBLIC_URL: https://family.example.ru"} {
		if !strings.Contains(next, want) {
			t.Fatalf("после обновления пропало %q:\n%s", want, next)
		}
	}
}

// Rollback режима C70 снимает ограничение и не трогает сертификат: он на
// машине с веб-сервером, не здесь.
func TestRollbackExternalProxyRemovesGuard(t *testing.T) {
	fastPolls(t)
	host := newFakeHost()
	sess := dialHost(t, host)
	spec := testSpec(t)
	spec.Mode = ModeExternalProxy
	spec.Bind, spec.ProxyAddr = "192.168.1.20", "192.168.1.10"
	if res := Install(context.Background(), sess, spec, nil); !res.Done {
		t.Fatalf("установка: %+v", res.Failure)
	}
	for _, keep := range []bool{true, false} {
		log, external, err := Rollback(context.Background(), sess, spec, keep)
		if err != nil {
			t.Fatalf("откат keepData=%v: %v", keep, err)
		}
		if external == nil || external.Bind != "192.168.1.20" || external.ProxyAddr != "192.168.1.10" {
			t.Fatalf("откат keepData=%v не назвал режим C70: %+v", keep, external)
		}
		cmd := log[0].Command
		if !strings.Contains(cmd, "systemctl disable --now "+portGuardName+".service") ||
			!strings.Contains(cmd, "iptables -D DOCKER-USER") {
			t.Fatalf("откат keepData=%v не снял ограничение:\n%s", keep, cmd)
		}
		if strings.Contains(cmd, "certbot revoke") {
			t.Fatalf("откат keepData=%v трогает чужой сертификат:\n%s", keep, cmd)
		}
	}
}

// После перезапуска Мастерской режим C70 восстанавливается из профиля:
// ожидающая настройки сайта установка не теряет адреса и вид веб-сервера.
func TestRestoreExternal(t *testing.T) {
	w := &Wizard{}
	w.RestoreExternal("192.168.1.20", "192.168.1.10", "https://family.example.ru", "Apache")
	st := w.ExternalState()
	if st.Bind != "192.168.1.20" || st.ProxyAddr != "192.168.1.10" || st.SiteURL != "https://family.example.ru" || st.SiteKind != ProxyApache {
		t.Fatalf("восстановление: %+v", st)
	}
	// Уже выбранный в этом сеансе режим не перетирается.
	w.RestoreExternal("10.0.0.5", "10.0.0.6", "https://other.example.ru", "nginx")
	if st = w.ExternalState(); st.Bind != "192.168.1.20" {
		t.Fatalf("режим перетёрт: %+v", st)
	}
	empty := &Wizard{}
	empty.RestoreExternal("192.168.1.20", "192.168.1.10", "https://family.example.ru", "lighttpd")
	if got := empty.ExternalState(); got.Bind == "" || got.SiteKind != "" {
		t.Fatalf("неизвестный вид сервера: %+v", got)
	}
}

// Профиль — обычный файл: в чужой сайт и в файлы настройки из него не
// попадают не-адреса и не-https домен.
func TestRestoreExternalRejectsEditedProfile(t *testing.T) {
	cases := []struct {
		bind, proxy, site string
	}{
		{"192.168.1.20; rm -rf /", "192.168.1.10", "https://family.example.ru"},
		{"192.168.1.20", "не адрес", "https://family.example.ru"},
		{"192.168.1.20", "192.168.1.10", "http://family.example.ru"},
		{"192.168.1.20", "192.168.1.10", "https://family.example.ru\u2028evil.example"},
	}
	for _, c := range cases {
		w := &Wizard{}
		w.RestoreExternal(c.bind, c.proxy, c.site, "apache")
		if got := w.ExternalState(); got.Bind != "" || got.SiteURL != "" {
			t.Fatalf("принят испорченный профиль %+v: %+v", c, got)
		}
	}
	// Вид сервера не сохранился — файл не выдаём молча под Apache.
	w := &Wizard{}
	w.RestoreExternal("192.168.1.20", "192.168.1.10", "https://family.example.ru", "lighttpd")
	if _, _, err := w.ExternalSiteConfig(""); err == nil {
		t.Fatal("без вида веб-сервера выдан файл")
	}
}

// Переадресацию проверка не проходит: проверяем введённый домен, а не то,
// куда он увёл.
func TestProbeRefusesRedirect(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/other", http.StatusFound)
	}))
	defer srv.Close()
	if _, err := httpProbe(context.Background(), srv.URL); !errors.Is(err, errProbeRedirect) {
		t.Fatalf("переадресация прошла: %v", err)
	}
}

// C70: план проверяет адреса и порт; установка идёт тем же StartInstall, а
// проверка сайта сверяет метку экземпляра и отказывает, когда домен указывает
// на машину с Wynd.
func TestExternalPlanAndSiteCheck(t *testing.T) {
	fastPolls(t)
	host := newFakeHost()
	sess := dialHost(t, host)
	rep := ParseInspection(cleanUbuntu, "root", time.Unix(1791460003, 0))
	w := &Wizard{Version: "9.9.9"}
	w.session, w.report = sess, &rep

	plan := w.MakeExternalPlan(context.Background(), "185.12.34.56", "185.12.34.57", "apache", "https://family.example.ru")
	if !plan.OK || len(plan.Install) != 3 || !strings.Contains(plan.Install[1], "185.12.34.57") ||
		!strings.Contains(plan.Install[2], "настройку для вашего веб-сервера") {
		t.Fatalf("план C70: %+v", plan)
	}
	if st := w.ExternalState(); st.Bind != "185.12.34.56" || st.ProxyAddr != "185.12.34.57" || st.SiteKind != ProxyApache || st.SiteURL != "https://family.example.ru" {
		t.Fatalf("состояние C70: %+v", st)
	}
	spec := w.specLocked(plan)
	if spec.Mode != ModeExternalProxy || spec.Bind != "185.12.34.56" || spec.ProxyAddr != "185.12.34.57" {
		t.Fatalf("spec установки: %+v", spec)
	}
	if got := strings.Join(func() []string {
		var ids []string
		for _, s := range w.progress.Steps {
			ids = append(ids, s.ID)
		}
		return ids
	}(), " "); got != "docker place image files guard start check" {
		t.Fatalf("шаги прогресса: %s", got)
	}
	if _, _, err := w.ExternalSiteConfig("apache"); err != nil {
		t.Fatal(err)
	}
	name, content, err := w.ExternalSiteConfig("")
	if err != nil || name != "family.example.ru.conf" || !strings.Contains(content, "ProxyPass / http://185.12.34.56:7676/") {
		t.Fatalf("файл настройки: %q %v", name, err)
	}

	// Проверка сайта: домен уводит на машину с Wynd — отказ без запросов.
	w.Resolver = fakeResolver{"family.example.ru": {"185.12.34.56"}}
	if res := w.CheckExternalSite(context.Background()); res.OK || !strings.Contains(res.Message, "указывает на машину с Wynd") {
		t.Fatalf("домен на нашу машину: %+v", res)
	}

	// Домен указывает на машину с веб-сервером; сайт отвечает тем же
	// экземпляром, что установлен, — успех.
	w.Resolver = fakeResolver{"family.example.ru": {"185.12.34.57"}}
	w.Probe = func(context.Context, string) (string, error) { return `{"instance":"probe-abc123"}`, nil }
	if res := w.CheckExternalSite(context.Background()); !res.OK || !strings.Contains(res.Message, "Ответил установленный Wynd") {
		t.Fatalf("годный сайт: %+v", res)
	}
	if st := w.ExternalState(); st.SiteCheck == nil || !st.SiteCheck.OK {
		t.Fatalf("отметка проверки не сохранена: %+v", st)
	}

	// По адресу отвечает другой экземпляр — отказ.
	w.Probe = func(context.Context, string) (string, error) { return `{"instance":"someone-else"}`, nil }
	if res := w.CheckExternalSite(context.Background()); res.OK || !strings.Contains(res.Message, "не тот Wynd") {
		t.Fatalf("чужой экземпляр: %+v", res)
	}
	// Сайт не ответил — причина и совет.
	w.Probe = func(context.Context, string) (string, error) { return "", errors.New("timeout") }
	if res := w.CheckExternalSite(context.Background()); res.OK || !strings.Contains(res.Message, "не отвечает") {
		t.Fatalf("молчащий сайт: %+v", res)
	}
}

func TestExternalPlanRefusals(t *testing.T) {
	fastPolls(t)
	host := newFakeHost()
	sess := dialHost(t, host)
	rep := ParseInspection(cleanUbuntu, "root", time.Unix(1791460003, 0))
	w := &Wizard{Version: "9.9.9"}
	w.session, w.report = sess, &rep

	if p := w.MakeExternalPlan(context.Background(), "185.12.34.56", "185.12.34.57", "lighttpd", "family.example.ru"); p.OK {
		t.Fatal("неизвестный веб-сервер принят")
	}
	if p := w.MakeExternalPlan(context.Background(), "10.0.0.1", "185.12.34.57", "nginx", "family.example.ru"); p.OK || p.Message == "" {
		t.Fatal("чужой адрес принят")
	}
	busy := ParseInspection(strings.Replace(cleanUbuntu, "## ports\n",
		"## ports\nLISTEN 0      4096          0.0.0.0:7676      0.0.0.0:*    users:((\"nginx\",pid=1,fd=1))\n", 1),
		"root", time.Unix(1791460003, 0))
	w.report = &busy
	if p := w.MakeExternalPlan(context.Background(), "185.12.34.56", "185.12.34.57", "nginx", "family.example.ru"); p.OK || !strings.Contains(p.Message, "7676") {
		t.Fatalf("занятый порт: %+v", p)
	}
}

// TestExternalSiteFileVariants закрепляет готовые файлы C70.4 для всех трёх
// веб-серверов: upstream берётся с адреса машины с Wynd (bind), а не с
// loopback, иначе внешний прокси ходил бы в никуда или в чужой сервис.
// Имя файла тоже часть договора с экраном: nginx получает отдельный файл,
// Apache — <домен>.conf, Caddy — Caddyfile.
func TestExternalSiteFileVariants(t *testing.T) {
	spec := Spec{
		Mode:      ModeExternalProxy,
		Domain:    "family.example.ru",
		Bind:      "192.168.1.20",
		ProxyAddr: "192.168.1.10",
	}
	cases := []struct {
		kind     string
		name     string
		upstream string
	}{
		{ProxyNginx, "wynd-family.example.ru.conf", "proxy_pass http://192.168.1.20:7676;"},
		{ProxyCaddy, "Caddyfile", "reverse_proxy http://192.168.1.20:7676 {"},
		{ProxyApache, "family.example.ru.conf", "ProxyPass / http://192.168.1.20:7676/"},
	}
	for _, tc := range cases {
		t.Run(tc.kind, func(t *testing.T) {
			name, content := ExternalSiteFile(tc.kind, spec)
			if name != tc.name {
				t.Fatalf("имя файла: %q, ждали %q", name, tc.name)
			}
			if !strings.Contains(content, tc.upstream) {
				t.Fatalf("нет upstream %q в файле:\n%s", tc.upstream, content)
			}
			if strings.Contains(content, "127.0.0.1") {
				t.Fatalf("внешний режим не должен обращаться к loopback:\n%s", content)
			}
			if !strings.Contains(content, spec.Domain) {
				t.Fatalf("в файле нет домена %q:\n%s", spec.Domain, content)
			}
		})
	}
}
