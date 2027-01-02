package workshop

import "testing"

// oldNginxSiteReference — прежний ручной шаблон файла сайта nginx дословно:
// перевод генерации на библиотеку не должен менять ни одного байта, иначе
// «done» уже установленного сайта перестанет узнавать свой файл по sha256.
func oldNginxSiteReference(domain string, withCert, ipv6 bool, l Layout) string {
	listen80 := "    listen 80;\n"
	listen443 := "    listen 443 ssl;\n"
	if ipv6 {
		listen80 += "    listen [::]:80 ipv6only=on;\n"
		listen443 += "    listen [::]:443 ssl ipv6only=on;\n"
	}
	s := siteMark + ` Сайт Wynd за nginx; устроен так же, как
# deploy/proxy/nginx.conf в исходниках. Чтобы убрать — удалите этот файл и
# попросите nginx перечитать настройку.

server {
` + listen80 + `    server_name ` + domain + `;

    location /.well-known/acme-challenge/ {
        root ` + l.Acme() + `;
    }
    location / {
        return 301 https://$host$request_uri;
    }
}
`
	if !withCert {
		return s
	}
	return s + `
server {
` + listen443 + `    server_name ` + domain + `;
    ssl_certificate /etc/letsencrypt/live/` + domain + `/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/` + domain + `/privkey.pem;

` + nginxLocation + `}
`
}

func TestNginxSiteUnchangedBytes(t *testing.T) {
	layouts := []Layout{DefaultLayout(), {root: "/srv/custom-install"}}
	for _, l := range layouts {
		for _, domain := range []string{"example.org", "sub.domain-family.example"} {
			for _, withCert := range []bool{false, true} {
				for _, ipv6 := range []bool{false, true} {
					want := oldNginxSiteReference(domain, withCert, ipv6, l)
					if got := NginxSite(domain, withCert, ipv6, l); got != want {
						t.Fatalf("NginxSite(%q, %v, %v) отличается от прежнего файла:\n--- got\n%q\n--- want\n%q", domain, withCert, ipv6, got, want)
					}
					wantRefused := oldNginxSiteReference(domain, withCert, false, l) + ipv6RefusedNote
					if got := nginxSiteRefused(domain, withCert, l); got != wantRefused {
						t.Fatalf("nginxSiteRefused отличается от прежнего файла:\n--- got\n%q\n--- want\n%q", got, wantRefused)
					}
				}
			}
		}
	}
}
