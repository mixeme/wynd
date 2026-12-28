package workshop

import (
	"context"
	"fmt"
	"path"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Level — что находка значит для установки.
type Level string

const (
	// LevelOK — в порядке.
	LevelOK Level = "ok"
	// LevelNote — не так, как на чистом сервере, но установке не мешает:
	// поставим сами или обойдём.
	LevelNote Level = "note"
	// LevelBlock — ставить нельзя, пока человек это не поправит.
	LevelBlock Level = "block"
)

// Finding — строка осмотра словами человека. Text — что найдено; Plan — что
// установщик с этим сделает (у LevelNote); Advice — что сделать человеку (у
// LevelBlock). Copy — строка, которую человеку предстоит вставить на сервере:
// окно показывает её отдельным полем с «Скопировать», After — текст под ней.
// Final — повторная проверка ничего не изменит: главная кнопка — «Другой сервер».
type Finding struct {
	ID     string `json:"id"`
	Level  Level  `json:"level"`
	Text   string `json:"text"`
	Plan   string `json:"plan,omitempty"`
	Advice string `json:"advice,omitempty"`
	Copy   string `json:"copy,omitempty"`
	After  string `json:"after,omitempty"`
	Final  bool   `json:"final,omitempty"`
	// Domain — сертификат какого домена касается находка (certstale): по нему
	// кнопка «Убрать сертификат» зовёт DeleteStaleCert.
	Domain string `json:"domain,omitempty"`
}

// Report — итог осмотра. Сервер при осмотре не меняется.
type Report struct {
	Findings []Finding `json:"findings"`
	// Addresses — адреса IPv4 сервера: с ними сверяется домен.
	Addresses []string `json:"addresses"`
	// Proxy — чужой веб-сервер на 80/443 («nginx», «apache», «caddy») или пусто.
	Proxy string `json:"proxy,omitempty"`
	// Port7676 — кто слушает порт Wynd: пусто — свободен, «wynd» — наш
	// контейнер из этой папки, иначе имя программы (проверка режима C70).
	Port7676 string `json:"port_7676,omitempty"`
	// Arch — архитектура, как её зовут образы: «amd64», «arm64» или пусто.
	Arch string `json:"-"`
	// Git — на сервере есть git: сборке из открытого кода ставить его не надо.
	Git bool `json:"-"`
	// Certbot — на сервере есть certbot: за nginx и Apache сертификат получает он.
	Certbot bool `json:"-"`
	// ApacheMods — модули, которые придётся включить в чужом Apache.
	ApacheMods []string `json:"-"`
	// ForeignSite — файлы сайта в настройке веб-сервера, которые ведут на порт
	// Wynd, но без нашей первой строки: их ставила не Мастерская, и «Убрать
	// Wynd» их не трогает — только называет (кадры 5е, 5е2).
	ForeignSite []string `json:"foreign_site,omitempty"`
	// Root — каталог уже известной установки: своя или с оставленными данными.
	// Окно удаления называет именно его, а не /opt/wynd (C130).
	Root string `json:"root,omitempty"`
	// Certs — срок сертификатов Let's Encrypt (домен → конец, unix-секунды),
	// сколько их прочиталось; окно удаления за nginx/Apache называет срок
	// сертификата сайта точно.
	Certs map[string]int64 `json:"certs,omitempty"`
	// Raw — вывод команд осмотра, для «подробнее, что проверили».
	Raw string `json:"raw"`
	// Legacy is the exact chain for a recognised database in the installation.
	Legacy        []string `json:"-"`
	LegacyUnknown bool     `json:"-"`
}

// Blocked сообщает, есть ли помеха, с которой ставить нельзя.
func (r Report) Blocked() bool {
	for _, f := range r.Findings {
		if f.Level == LevelBlock {
			return true
		}
	}
	return false
}

const (
	// Сколько места нужно самой установке — и только ей. Сколько займут
	// записи и фотографии, осмотр знать не может и не гадает: для текста
	// хватит любого диска, а объём медиа зависит от людей (решение владельца,
	// 2026-10-09). На пробном сервере Docker с пакетами занял 0,7 ГБ, образы
	// Wynd и Caddy — 0,4 ГБ; порог — с запасом на распаковку.
	minFreeBytes           = 2 << 30
	minFreeBytesWithDocker = 1 << 30
	// Расхождение часов, с которого коды входа и сертификаты начинают
	// отказывать. Синхронизацию установщик настроит сам.
	maxClockSkew = 60 * time.Second
	// Сколько диск в среднем подтверждает запись на носитель (сброс кэша,
	// его ждёт каждый fsync). У SSD это миллисекунды, у обычного диска —
	// десятки; пробный сервер 2026-10-09 отвечал 1,3–1,7 секунды, и на нём
	// вход по SSH шёл минуту, а пакеты ставились десятки минут.
	slowFlush = 200 * time.Millisecond
	// Меньше сбросов — среднему верить рано (сервер только что загрузился).
	minFlushes = 20
)

// inspectScript только читает. Каждая секция — от строки «## имя» до
// следующей; порядок и наличие секций разбор не предполагает. Команды, которых
// на сервере нет, молчат: пустая секция — тоже ответ.
func inspectScriptAt(l Layout) string {
	return `export LC_ALL=C
asroot() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo -n "$@"; fi; }
echo '## os'; cat /etc/os-release 2>/dev/null
echo '## arch'; uname -m 2>/dev/null
echo '## uid'; id -u 2>/dev/null
echo '## sudo'; if command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then echo yes; fi
echo '## disk'; df -Pk / 2>/dev/null | tail -n 1
echo '## flush'; d=$(findmnt -no SOURCE / 2>/dev/null); p="/sys/class/block/${d##*/}"; if [ -e "$p/partition" ]; then p=$(readlink -f "$p/.."); fi; cat "$p/stat" 2>/dev/null
echo '## time'; date -u +%s 2>/dev/null
echo '## ntp'; timedatectl show -p NTPSynchronized --value 2>/dev/null
echo '## docker'; docker --version 2>/dev/null
echo '## compose'; docker compose version 2>/dev/null
echo '## ports'; ss -H -ltnp 2>/dev/null
echo '## addr'; ip -4 -o addr show scope global 2>/dev/null
echo '## git'; git --version 2>/dev/null
echo '## wynd'; ls -d ` + ShellPath(l.Compose()) + ` /etc/wynd 2>/dev/null
echo '## wyndmark'; if [ -f ` + ShellPath(l.Compose()) + ` ] && grep -qF ` + shQuote(installMark) + ` ` + ShellPath(l.Compose()) + ` 2>/dev/null; then echo yes; fi
echo '## certbot'; command -v certbot 2>/dev/null
echo '## certrenew'; for f in /etc/letsencrypt/renewal/*.conf; do
  [ -e "$f" ] || continue
  dom=$(basename "$f" .conf)
  webroot=$(grep -E '^[[:space:]]*webroot_path[[:space:]]*=' "$f" 2>/dev/null | head -n 1 | sed 's/^[^=]*=[[:space:]]*//; s/,.*//')
  auth=$(grep -E '^[[:space:]]*authenticator[[:space:]]*=' "$f" 2>/dev/null | head -n 1 | sed 's/^[^=]*=[[:space:]]*//')
  end=$(openssl x509 -enddate -noout -in "/etc/letsencrypt/live/$dom/cert.pem" 2>/dev/null | sed 's/notAfter=//' | { read d; date -d "$d" +%s 2>/dev/null; })
  ours=no; wroot_ok=no
  if [ -n "$webroot" ]; then
    root=$(dirname "$webroot")
    [ -e "$webroot" ] && wroot_ok=yes
    if grep -qs "установщик Wynd" "$root/compose.yaml" 2>/dev/null; then ours=yes; fi
  fi
  site=no
  for s in "/etc/nginx/conf.d/wynd-$dom.conf" "/etc/nginx/sites-enabled/wynd-$dom.conf" "/etc/apache2/sites-enabled/wynd-$dom.conf"; do
    [ -e "$s" ] && site=yes
  done
  echo "domain=$dom end=$end ours=$ours site=$site webroot=$webroot wroot_ok=$wroot_ok auth=$auth"
done
echo '## nginx'; if command -v nginx >/dev/null 2>&1; then ` + nginxLayout + `; if asroot nginx -t >/dev/null 2>&1; then echo test=ok; else echo test=fail; fi; fi
echo '## apache'; if command -v apache2ctl >/dev/null 2>&1; then ` + apacheLayout + `; if asroot apache2ctl configtest >/dev/null 2>&1; then echo test=ok; else echo test=fail; fi; fi
echo '## caddy'; if command -v caddy >/dev/null 2>&1; then grep -Es '^import[[:space:]]' ` + caddyConfig + ` | head -n 20; if asroot caddy validate --config ` + caddyConfig + ` --adapter caddyfile >/dev/null 2>&1; then echo test=ok; else echo test=fail; fi; fi
echo '## wyndup'; ` + l.RunningFilter() + `
echo '## wyndelse'; { pgrep -x wynd; docker ps -a --format '{{.Image}}' | grep wynd; grep -lsE '^ExecStart=.*wynd' /etc/systemd/system/*.service; } 2>/dev/null
echo '## foreignsite'; for f in $(grep -RlsE '(127\.0\.0\.1|localhost):7676' /etc/apache2/sites-enabled /etc/nginx/sites-enabled /etc/nginx/conf.d ` + path.Dir(caddyConfig) + ` 2>/dev/null); do grep -qsF ` + shQuote(siteMark) + ` "$f" || echo "$f"; done
echo '## ownproxy'; docker ps --filter ` + shQuote("label=com.docker.compose.project.working_dir="+l.Root()) + ` --filter publish=443 --format '{{.Names}} {{.Image}}' 2>/dev/null
echo '## own7676'; docker ps --filter ` + shQuote("label=com.docker.compose.project.working_dir="+l.Root()) + ` --filter publish=7676 --format '{{.Names}} {{.Image}}' 2>/dev/null
echo '## done'
`
}

// Inspect осматривает сервер: одна команда, только чтение.
func Inspect(ctx context.Context, s *Session) (Report, error) {
	return InspectAt(ctx, s, DefaultLayout())
}

// InspectAt — осмотр с известным размещением установки: так «своя» установка
// узнаётся в своём каталоге, а не только в /opt/wynd.
func InspectAt(ctx context.Context, s *Session, l Layout) (Report, error) {
	sent := time.Now()
	out, err := s.Run(ctx, inspectScriptAt(l))
	if err != nil {
		return Report{}, err
	}
	// Код возврата осмотра сам по себе ничего не значит (последняя команда
	// может не найти docker), а вот отсутствие метки — значит: скрипт не
	// доехал до конца, и вывод неполный (C189).
	if !inspectionComplete(out) {
		return Report{}, fmt.Errorf("%w: осмотр не закончился", ErrUnreachable)
	}
	// Часы сервера сверяем с серединой запроса: команда идёт доли секунды,
	// но на медленной связи — секунды.
	mid := sent.Add(time.Since(sent) / 2)
	rep := ParseInspectionAt(out, s.User, mid, l)
	inspectLegacy(ctx, s, l, &rep)
	return rep, nil
}

// inspectionComplete — скрипт осмотра доехал до последней метки: вывод не
// оборван на середине (C189).
func inspectionComplete(out string) bool {
	return strings.Contains(out, "## done")
}

func sections(out string) map[string][]string {
	res := map[string][]string{}
	name := ""
	for _, line := range strings.Split(strings.ReplaceAll(out, "\r\n", "\n"), "\n") {
		if rest, ok := strings.CutPrefix(line, "## "); ok {
			name = strings.TrimSpace(rest)
			res[name] = nil
			continue
		}
		if name != "" && strings.TrimSpace(line) != "" {
			res[name] = append(res[name], line)
		}
	}
	return res
}

func first(lines []string) string {
	if len(lines) == 0 {
		return ""
	}
	return strings.TrimSpace(lines[0])
}

// ParseInspection превращает вывод inspectScript в находки. now — время на
// этом компьютере в момент, когда сервер назвал своё.
func ParseInspection(out, user string, now time.Time) Report {
	return ParseInspectionAt(out, user, now, DefaultLayout())
}

// ParseInspectionAt — разбор осмотра с известным размещением установки: своя
// установка узнаётся в своём каталоге, а не только в /opt/wynd.
func ParseInspectionAt(out, user string, now time.Time, l Layout) Report {
	sec := sections(out)
	rep := Report{Raw: out, Addresses: parseAddresses(sec["addr"]), Git: first(sec["git"]) != "", Certbot: first(sec["certbot"]) != ""}
	for _, f := range sec["foreignsite"] {
		rep.ForeignSite = append(rep.ForeignSite, strings.TrimSpace(f))
	}
	switch first(sec["arch"]) {
	case "x86_64", "amd64":
		rep.Arch = "amd64"
	case "aarch64", "arm64":
		rep.Arch = "arm64"
	}
	add := func(f Finding) { rep.Findings = append(rep.Findings, f) }

	add(osFinding(sec["os"], first(sec["arch"])))
	if f, ok := rootFinding(user, first(sec["uid"]), first(sec["sudo"]) == "yes"); ok {
		add(f)
	}
	need := uint64(minFreeBytes)
	if first(sec["docker"]) != "" {
		need = minFreeBytesWithDocker
	}
	add(diskFinding(first(sec["disk"]), need))
	if f, ok := flushFinding(first(sec["flush"])); ok {
		add(f)
	}
	add(clockFinding(first(sec["time"]), first(sec["ntp"]), now))
	add(dockerFinding(first(sec["docker"]), first(sec["compose"])))
	proxy, f := portsFinding(sec["ports"], first(sec["ownproxy"]))
	rep.Proxy = proxy
	add(f)
	rep.Port7676, f = port7676Finding(sec["ports"], first(sec["own7676"]))
	add(f)
	if proxy == ProxyApache {
		rep.ApacheMods = missingMods(sec[proxy])
	}
	if f, ok := proxyFinding(proxy, sec[proxy]); ok {
		add(f)
	}
	for _, line := range sec["certrenew"] {
		if ts := certRenewEnd(line); ts > 0 {
			if rep.Certs == nil {
				rep.Certs = map[string]int64{}
			}
			rep.Certs[certRenewDomain(line)] = ts
		}
		if f, ok := certStaleFinding(line); ok {
			add(f)
		}
		if f, ok := certStandaloneFinding(line); ok {
			add(f)
		}
	}
	switch {
	case len(sec["wynd"]) == 0 && len(sec["wyndelse"]) > 0:
		// Кадр 7з: Wynd не в /opt/wynd или не в Docker — окно спросит страницу сервера.
		add(Finding{ID: "wyndelse", Level: LevelNote, Text: "Wynd на этом сервере поставлен не Мастерской"})
	case len(sec["wynd"]) == 0:
	case len(sec["wyndup"]) == 0 && strings.Join(sec["wynd"], "\n") == l.Compose():
		// Убран с оставленными данными: папка /opt/wynd есть, контейнера нет.
		// C232: «свои» данные узнаются по метке установщика в compose.yaml —
		// чужой compose без метки не называется данными Wynd и не предлагается
		// «поставить снова с ними».
		if len(sec["wyndmark"]) > 0 {
			add(Finding{
				ID:    "wynd",
				Level: LevelNote,
				Text:  "Wynd на этом сервере не запущен, его данные на месте",
				Plan:  "поставим снова с ними",
			})
		} else {
			add(Finding{ID: "wyndelse", Level: LevelNote, Text: "Wynd на этом сервере поставлен не Мастерской"})
		}
	default:
		add(Finding{
			ID:    "wynd",
			Level: LevelNote,
			Text:  "Wynd на этом сервере уже стоит",
			Plan:  "проверим и доделаем, чего не хватает",
		})
	}
	// Своя установка узнана — называем её каталог. Без неё Root пуст:
	// на чистом сервере каталог ещё выбирают.
	for _, f := range rep.Findings {
		if f.ID == "wynd" {
			rep.Root = l.Root()
			break
		}
	}
	return rep
}

func osRelease(lines []string) map[string]string {
	res := map[string]string{}
	for _, line := range lines {
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		res[strings.TrimSpace(k)] = strings.Trim(strings.TrimSpace(v), `"'`)
	}
	return res
}

func osFinding(lines []string, arch string) Finding {
	rel := osRelease(lines)
	name := rel["NAME"]
	if v := rel["VERSION_ID"]; v != "" && name != "" {
		name += " " + v
	}
	if name == "" {
		name = rel["PRETTY_NAME"]
	}
	supported := rel["ID"] == "debian" || rel["ID"] == "ubuntu"
	switch {
	case len(lines) == 0:
		return Finding{
			ID: "os", Level: LevelBlock,
			Text:   "Не удалось узнать, какая система стоит на сервере",
			Advice: "Wynd ставится на Debian и Ubuntu. Выберите одну из них при заказе сервера или переустановите систему в панели хостинга.",
		}
	case !supported:
		return Finding{
			ID: "os", Level: LevelBlock,
			Text:   fmt.Sprintf("На сервере %s", name),
			Advice: "Wynd ставится на Debian и Ubuntu. Переустановите систему в панели хостинга — обычно это кнопка «Переустановить ОС».",
		}
	case arch != "" && arch != "x86_64" && arch != "aarch64":
		return Finding{
			ID: "os", Level: LevelBlock,
			Text:   fmt.Sprintf("Процессор сервера (%s) не подходит", arch),
			Advice: "Wynd собран для обычных 64-разрядных серверов (x86-64 и ARM64). Закажите сервер такого типа.",
		}
	}
	return Finding{ID: "os", Level: LevelOK, Text: name + " — подходит"}
}

// rootFinding молчит, когда прав хватает: человеку незачем знать слово root,
// пока оно не мешает.
func rootFinding(user, uid string, sudo bool) (Finding, bool) {
	if uid == "0" || sudo {
		return Finding{}, false
	}
	return Finding{
		ID: "root", Level: LevelBlock,
		Text:   fmt.Sprintf("Пользователю %s нельзя ставить программы на сервер", user),
		Advice: "Подключитесь пользователем root — он указан в письме хостинга рядом с паролем.",
	}, true
}

func diskFinding(line string, need uint64) Finding {
	// df -Pk: файловая система, всего, занято, свободно (КБ), процент, точка.
	fields := strings.Fields(line)
	if len(fields) < 4 {
		return Finding{
			ID: "disk", Level: LevelNote,
			Text: "Не удалось узнать, сколько свободного места",
			Plan: "проверим ещё раз перед установкой",
		}
	}
	kb, err := strconv.ParseUint(fields[3], 10, 64)
	if err != nil {
		return Finding{
			ID: "disk", Level: LevelNote,
			Text: "Не удалось узнать, сколько свободного места",
			Plan: "проверим ещё раз перед установкой",
		}
	}
	free := kb * 1024
	text := "Свободно " + formatGB(free)
	if free < need {
		return Finding{
			ID: "disk", Level: LevelBlock,
			Text:   text + " — этого мало",
			Advice: fmt.Sprintf("Самой установке нужно хотя бы %s: иначе Docker и Wynd не поместятся. Освободите место или увеличьте диск в панели хостинга.", formatGB(need)),
		}
	}
	return Finding{ID: "disk", Level: LevelOK, Text: text}
}

// flushFinding смотрит, как быстро диск подтверждает запись, — по счётчикам
// ядра с загрузки (/sys/block/…/stat: шестнадцатое поле — сколько было сбросов
// кэша, семнадцатое — сколько миллисекунд они заняли). Сам осмотр ничего не
// пишет. Счётчиков нет (старое ядро, том LVM, сбросы отключены) или их мало —
// находки нет: молчим, а не гадаем.
func flushFinding(line string) (Finding, bool) {
	fields := strings.Fields(line)
	if len(fields) < 17 {
		return Finding{}, false
	}
	count, err1 := strconv.ParseUint(fields[15], 10, 64)
	ms, err2 := strconv.ParseUint(fields[16], 10, 64)
	if err1 != nil || err2 != nil || count < minFlushes {
		return Finding{}, false
	}
	avg := time.Duration(ms) * time.Millisecond / time.Duration(count)
	if avg < slowFlush {
		return Finding{}, false
	}
	took := fmt.Sprintf("%d мс", avg.Milliseconds())
	if avg >= time.Second {
		took = strings.Replace(fmt.Sprintf("%.1f с", avg.Seconds()), ".", ",", 1)
	}
	return Finding{
		ID: "flush", Level: LevelNote,
		Text: "Диск сервера медленно сохраняет записи: " + took + " на каждую",
		Plan: "поставим, но и установка, и сам Wynd будут медленными: дело в диске хостинга",
	}, true
}

func formatGB(n uint64) string {
	gb := float64(n) / (1 << 30)
	if gb >= 10 {
		return fmt.Sprintf("%.0f ГБ", gb)
	}
	return strings.Replace(fmt.Sprintf("%.1f ГБ", gb), ".", ",", 1)
}

func clockFinding(epoch, ntp string, now time.Time) Finding {
	sec, err := strconv.ParseInt(epoch, 10, 64)
	if err != nil {
		return Finding{
			ID: "clock", Level: LevelNote,
			Text: "Не удалось сверить часы сервера",
			Plan: "настроим синхронизацию времени",
		}
	}
	skew := time.Unix(sec, 0).Sub(now)
	if skew < 0 {
		skew = -skew
	}
	if skew > maxClockSkew {
		return Finding{
			ID: "clock", Level: LevelNote,
			Text: "Часы сервера расходятся с вашими на " + formatSkew(skew),
			Plan: "настроим синхронизацию времени",
		}
	}
	if ntp == "no" {
		return Finding{
			ID: "clock", Level: LevelNote,
			Text: "Часы идут верно, но сами не сверяются",
			Plan: "настроим синхронизацию времени",
		}
	}
	return Finding{ID: "clock", Level: LevelOK, Text: "Часы идут верно"}
}

func formatSkew(d time.Duration) string {
	if d < 2*time.Minute {
		return fmt.Sprintf("%d с", int(d.Seconds()))
	}
	if d < 2*time.Hour {
		return fmt.Sprintf("%d мин", int(d.Minutes()))
	}
	return fmt.Sprintf("%d ч", int(d.Hours()))
}

func dockerFinding(docker, compose string) Finding {
	switch {
	case docker == "":
		return Finding{ID: "docker", Level: LevelNote, Text: "Docker не установлен", Plan: "поставим"}
	case compose == "":
		return Finding{
			ID: "docker", Level: LevelNote,
			Text: "Docker есть, но без Compose",
			Plan: "доставим Compose",
		}
	}
	return Finding{ID: "docker", Level: LevelOK, Text: "Docker установлен"}
}

// knownProxies — веб-серверы, за которые Wynd умеет встать (deploy/proxy).
var knownProxies = map[string]string{
	"nginx":   "nginx",
	"apache2": "apache",
	"httpd":   "apache",
	"caddy":   "caddy",
}

// portsFinding читает `ss -H -ltnp`: кто слушает 80 и 443.
func portsFinding(lines []string, ownProxy string) (string, Finding) {
	type holder struct{ ports map[int]bool }
	holders := map[string]*holder{}
	for _, line := range lines {
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}
		local := fields[3]
		i := strings.LastIndex(local, ":")
		if i < 0 {
			continue
		}
		port, err := strconv.Atoi(local[i+1:])
		if err != nil || (port != 80 && port != 443) {
			continue
		}
		name := "неизвестная программа"
		if _, rest, ok := strings.Cut(line, `users:(("`); ok {
			if proc, _, ok := strings.Cut(rest, `"`); ok && proc != "" {
				name = proc
			}
		}
		if holders[name] == nil {
			holders[name] = &holder{ports: map[int]bool{}}
		}
		holders[name].ports[port] = true
	}
	if len(holders) == 0 {
		return "", Finding{ID: "ports", Level: LevelOK, Text: "Веб-сервера нет: порты 80 и 443 свободны"}
	}
	names := make([]string, 0, len(holders))
	for name := range holders {
		names = append(names, name)
	}
	sort.Strings(names)
	// docker-proxy на 80/443 — чей-то контейнер. Запущен из нашей папки
	// /opt/wynd (так говорит метка Docker) — веб-сервер свой. Какой именно,
	// человеку не важно: называем по образу, без подробностей.
	if len(names) == 1 && names[0] == "docker-proxy" && ownProxy != "" {
		text := "Веб-сервер есть: контейнер из папки Wynd"
		if _, image, ok := strings.Cut(ownProxy, " "); ok {
			image = image[strings.LastIndex(image, "/")+1:]
			image, _, _ = strings.Cut(image, ":")
			if image != "" {
				text += " (" + image + ")"
			}
		}
		return "", Finding{ID: "ports", Level: LevelOK, Text: text}
	}
	if len(names) == 1 {
		if proxy, ok := knownProxies[names[0]]; ok {
			return proxy, Finding{
				ID: "ports", Level: LevelNote,
				Text: "Веб-сервер есть: " + proxyNames[proxy],
				Plan: "его не трогаем, Wynd встанет за ним",
			}
		}
	}
	return "", unusualWebServer("ports")
}

// port7676Finding читает те же строки `ss -H -ltnp`: кто слушает будущий порт
// Wynd. Для режима «веб-сервер на другой машине» (C70) это проверка кадра
// C70.3 — «порт свободен»; занятый чужой программой порт останавливает план
// раньше, чем установка упадёт на запуске.
func port7676Finding(lines []string, own string) (string, Finding) {
	proc := ""
	for _, line := range lines {
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}
		local := fields[3]
		i := strings.LastIndex(local, ":")
		if i < 0 {
			continue
		}
		port, err := strconv.Atoi(local[i+1:])
		if err != nil || port != 7676 {
			continue
		}
		proc = "неизвестная программа"
		if _, rest, ok := strings.Cut(line, `users:(("`); ok {
			if p, _, ok := strings.Cut(rest, `"`); ok && p != "" {
				proc = p
			}
		}
	}
	if proc == "" {
		return "", Finding{ID: "port7676", Level: LevelOK, Text: "Порт 7676 свободен", Plan: "его займёт Wynd"}
	}
	// Наш Wynd из этой папки уже слушает порт — это не помеха.
	if proc == "docker-proxy" && own != "" {
		return "wynd", Finding{ID: "port7676", Level: LevelOK, Text: "Порт 7676 слушает Wynd из этой папки"}
	}
	return proc, Finding{
		ID: "port7676", Level: LevelBlock,
		Text:   "Порт 7676 занят: " + proc,
		Advice: "Освободите порт 7676: его занимает другая программа, а Wynd работает на нём.",
	}
}

// certRenewFields разбирает строку секции certrenew («domain=… end=… ours=…»).
func certRenewFields(line string) map[string]string {
	fields := map[string]string{}
	for _, part := range strings.Fields(line) {
		if k, v, ok := strings.Cut(part, "="); ok && k != "" {
			fields[k] = v
		}
	}
	return fields
}

func certRenewDomain(line string) string { return certRenewFields(line)["domain"] }

func certRenewEnd(line string) int64 {
	ts, _ := strconv.ParseInt(certRenewFields(line)["end"], 10, 64)
	return ts
}

// certStaleFinding читает строку секции certrenew осмотра и находит
// сертификаты, продление которых сломалось (Stale): наш сертификат остался,
// а сайта, через который Let's Encrypt проверяет домен, больше нет — удаление
// с сохранением данных убирает сайт из веб-сервера; или папка проверки домена
// пропала. Чужие сертификаты без webroot и с authenticator = standalone не
// трогаем: как их продлевать, знает только тот, кто их ставил.
func certStaleFinding(line string) (Finding, bool) {
	fields := certRenewFields(line)
	dom := fields["domain"]
	if dom == "" {
		return Finding{}, false
	}
	siteGone := fields["ours"] == "yes" && fields["site"] == "no"
	webroot := fields["webroot"]
	webrootGone := webroot != "" && fields["wroot_ok"] == "no"
	if (!siteGone && !webrootGone) || fields["auth"] == "standalone" {
		return Finding{}, false
	}
	var body string
	if siteGone {
		body = "Поставьте Wynd заново — данные остались на месте, сайт и продление вернутся."
	} else {
		body = "Папка проверки домена (" + webroot + ") пропала. Поставьте Wynd заново или верните папку."
	}
	plan := "истечёт " + certRenewDate(fields)
	return Finding{
		ID:     "certstale",
		Level:  LevelNote,
		Text:   "Сертификат " + dom + " не продлевается",
		Plan:   plan,
		Advice: body,
		Domain: dom,
	}, true
}

// certStandaloneFinding — отдельная находка/совет для чужих сертификатов с
// authenticator = standalone: они занимают порт 80 на время продления, поэтому
// общий `certbot renew --dry-run` по всем сертификатам падает. У гостя нет
// webroot, его продление не ломается само по себе — не называем это «не
// продлевается» и не предлагаем «Убрать сертификат».
func certStandaloneFinding(line string) (Finding, bool) {
	fields := certRenewFields(line)
	dom := fields["domain"]
	if dom == "" || fields["auth"] != "standalone" || fields["ours"] == "yes" {
		return Finding{}, false
	}
	return Finding{
		ID:    "certstandalone-" + dom,
		Level: LevelNote,
		Text:  "Чужой сертификат " + dom + " продлевается через standalone (порт 80)",
		Plan:  "проверять только свои сертификаты: certbot renew --cert-name <домен> --dry-run",
	}, true
}

// certRenewDate — срок сертификата из строки certrenew («26.01.2027»); не
// прочитался — «скоро».
func certRenewDate(fields map[string]string) string {
	if ts, err := strconv.ParseInt(fields["end"], 10, 64); err == nil && ts > 0 {
		return time.Unix(ts, 0).UTC().Format("02.01.2006")
	}
	return "скоро"
}

// unusualWebServer — один ответ на все необычные случаи (кадр 2д): порты 80 и
// 443 держит незнакомая программа или несколько сразу, nginx или Apache
// устроены так, что свой файл сайта положить некуда. Веб-сервер не называем:
// человеку с именем делать нечего, оно видно в «подробнее, что проверили».
func unusualWebServer(id string) Finding {
	return Finding{
		ID: id, Level: LevelBlock, Final: true,
		Text:   "На этот сервер Мастерская не поставит Wynd",
		Advice: "На сервере уже работает веб-сервер, и устроен он не так, как принято. Его ставили не мы, и его настройку Мастерская не меняет — добавить к нему сайт Wynd она не может.",
		After:  "Возьмите для Wynd другой сервер. Или попросите того, кто настраивал этот, поставить Wynd вручную.",
	}
}

func capitalize(s string) string {
	if s == "" {
		return s
	}
	r := []rune(s)
	return strings.ToUpper(string(r[0])) + string(r[1:])
}

// parseAddresses читает `ip -4 -o addr show scope global`.
func parseAddresses(lines []string) []string {
	var res []string
	for _, line := range lines {
		fields := strings.Fields(line)
		for i, f := range fields {
			if f == "inet" && i+1 < len(fields) {
				addr, _, _ := strings.Cut(fields[i+1], "/")
				res = append(res, addr)
			}
		}
	}
	return res
}
