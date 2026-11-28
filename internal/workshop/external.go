package workshop

// Режим «веб-сервер на другой машине» (C70, кадры C70.1–C70.8). HTTPS и
// сертификат обслуживает веб-сервер на отдельной машине; здесь только Wynd:
// порт 7676 открыт лишь для машины с веб-сервером, Caddy и сертификат не
// ставятся, а готовый файл настройки человек забирает на ту машину.

import (
	"context"
	"encoding/json"
	"errors"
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
	return `# Wynd за веб-сервером на другой машине (C70). Файл создал установщик
# Wynd; HTTPS и сертификат — на машине с веб-сервером, здесь только Wynd.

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
					Advice: "Проверьте, что на сервере есть iptables и DOCKER-USER (Docker ставит его сам), и нажмите «Повторить».",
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
			// Ссылку в журнал не кладём: по ней становятся администратором.
			out, err := r.sess.Exec(ctx, r.layout.ComposeCommand()+"logs --no-color wynd 2>&1 | grep -o 'bootstrap URL: [^ ]*' | tail -n 1", nil, shortTimeout)
			if err != nil {
				return err
			}
			link, ok := strings.CutPrefix(strings.TrimSpace(out.Output), "bootstrap URL: ")
			site := "https://" + spec.Domain + "/"
			if !ok || !strings.HasPrefix(link, site) {
				return &StepError{
					Message: "Wynd работает, но не назвал ссылку первого запуска",
					Advice:  "Нажмите «Повторить».",
				}
			}
			r.record("ссылка первого запуска", "получена — она на следующем экране")
			r.mu.Lock()
			r.link = link
			r.mu.Unlock()
			return nil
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
