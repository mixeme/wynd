package workshop

import (
	"context"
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
