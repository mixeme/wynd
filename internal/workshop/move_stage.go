package workshop

import (
	"path"
	"strconv"
	"strings"
)

// Приёмная сторона переноса (аудит 2026-11-29). Архив старого сервера —
// недоверенный: раньше он распаковывался от root сразу в родителя каталога
// установки, и старый сервер мог прислать любые имена — other-app/…, а при
// каталоге вида /etc/wynd — любой файл в /etc. Теперь архив распаковывается
// в пустой промежуточный каталог, проверяется — одно ожидаемое имя первого
// уровня, никаких ссылок наружу, без setuid и специальных файлов — и только
// потом встаёт на место: одним mv при переезде папки, сливается в data при
// переезде одних данных.

// moveStage — приём архива в root на новом сервере; oldIP — адрес старого.
type moveStage struct {
	root     string
	oldIP    string
	dataOnly bool
}

// want — единственное имя первого уровня, которое должно быть в архиве:
// папка Wynd со своим именем или data.
func (s moveStage) want() string {
	if s.dataOnly {
		return "data"
	}
	return path.Base(s.root)
}

// stageDir — промежуточный каталог рядом с местом: тот же диск, поэтому
// mv папки — одно переименование, а не копирование.
func (s moveStage) stageDir() string { return s.root + ".incoming" }

// sshHost — адрес в виде для ssh: IPv6 в скобках, иначе двоеточия примут за
// разделитель порта и переезд не начнётся (C185).
func sshHost(ip string) string {
	if strings.Contains(ip, ":") {
		return "[" + ip + "]"
	}
	return ip
}

// pullCmd принимает архив старого сервера в пустой промежуточный каталог.
// Владельцы — числами: у uid 100 и 101 Wynd в контейнере на разных системах
// разные имена, по именам tar раздал бы файлы чужим.
func (s moveStage) pullCmd(known string) string {
	st := ShellPath(s.stageDir())
	return "set -e; printf '%s\\n' " + shQuote(known) + " > " + moveKnown +
		"; mkdir -p " + ShellPath(path.Dir(s.root)) + " && rm -rf " + st + " && mkdir -m 700 " + st +
		" && ssh -i " + moveKey + " -o UserKnownHostsFile=" + moveKnown +
		" -o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=20 root@" + sshHost(s.oldIP) +
		" | tar -C " + st + " --numeric-owner -xpf -"
}

// Маркеры отказа приёмной стороны: код выхода ненулевой, маркер — в выводе.
const (
	stageBadLayout = "WYND_MOVE_LAYOUT"
	stageBadLink   = "WYND_MOVE_LINK"
	stageBusy      = "WYND_MOVE_BUSY"
)

// dataOwnerCmd выравнивает владельца данных по образу: данные приезжают со
// старого сервера со своими uid/gid, а контейнер запускается от пользователя
// образа. Находка живого переезда 2026-12-17: данные принадлежали 991:991, а
// образ работает от wynd (100:101) — контейнер падал на mkdir /data/keys.
//
// Config.User образа может быть числом или именем. Имя на хосте может и не
// существовать, поэтому разрешаем его внутри образа (id -u/id -g); если образ
// не даёт оболочку — откатываемся на wyndOwner, как у установки.
func dataOwnerCmd(image, data string) string {
	img, dir := shQuote(image), ShellPath(data)
	return `u=$(docker image inspect ` + img + ` --format '{{.Config.User}}' 2>/dev/null)
case "$u" in
  ""|*[!0-9:]*)
    u=$(docker run --rm -u 0 --entrypoint sh ` + img + ` -c 'id -u "$1":$(id -g "$1")' sh "$u" 2>/dev/null) || u=` + wyndOwner + `
    ;;
esac
[ -n "$u" ] || u=` + wyndOwner + `
chown -R "$u" ` + dir
}

// placeCmd проверяет распакованное и ставит на место. Отказ — с маркером и
// уборкой промежуточного каталога: на новом сервере ничего не остаётся.
func (s moveStage) placeCmd() string {
	q := ShellPath
	st, top, root := q(s.stageDir()), q(s.stageDir()+"/"+s.want()), q(s.root)
	refuse := func(marker string, code int) string {
		return "echo " + marker + "; rm -rf " + st + "; exit " + strconv.Itoa(code) + "\n"
	}
	b := "set -e\n"
	b += "top=$(ls -A " + st + ")\n"
	b += "[ \"$top\" = " + shQuote(s.want()) + " ] || { " + refuse(stageBadLayout, 3) + " }\n"
	b += "[ -d " + top + " ] && [ ! -L " + top + " ] || { " + refuse(stageBadLayout, 3) + " }\n"
	// Ссылки наружу: абсолютные или уходящие через «..» — файл под такой
	// ссылкой писал бы мимо папки.
	b += "if find " + st + " -type l \\( -lname '/*' -o -lname '..' -o -lname '../*' -o -lname '*/..' -o -lname '*/../*' \\) | grep -q .; then " + refuse(stageBadLink, 4) + "fi\n"
	// Специальные файлы (устройства, сокеты, каналы) и биты setuid/setgid
	// с чужого сервера на новый не едут.
	b += "find " + st + " ! -type d ! -type f ! -type l -delete\n"
	b += "find " + st + " -type f -perm /6000 -exec chmod a-s {} +\n"
	if s.dataOnly {
		data := q(s.root + "/data")
		b += "mkdir -p " + data + " && cp -a " + top + "/. " + data + "/ && rm -rf " + st + "\n"
		return b
	}
	b += "if [ -e " + root + " ] || [ -L " + root + " ]; then\n"
	b += "  if [ -L " + root + " ] || [ ! -d " + root + " ] || [ -n \"$(ls -A " + root + " 2>/dev/null)\" ]; then\n"
	b += "    " + refuse(stageBusy, 5)
	b += "  fi\n"
	b += "  rmdir " + root + "\n"
	b += "fi\n"
	b += "mkdir -p " + q(path.Dir(s.root)) + " && mv " + top + " " + root + "\n"
	b += "rmdir " + st + " 2>/dev/null || true\n"
	return b
}

// stageFailure — отказ приёмной стороны словами для человека; ok=false —
// вывод не наш (обрыв связи, ошибка tar).
func stageFailure(output string) (message, advice string, ok bool) {
	switch {
	case strings.Contains(output, stageBadLayout):
		return "Старый сервер прислал не то, что ожидалось",
			"В архиве должна быть только папка Wynd (её данные), а там оказалось другое. На новый сервер ничего не встало — старый не тронут. Разберите папку на старом сервере и нажмите «Повторить».", true
	case strings.Contains(output, stageBadLink):
		return "В папке на старом сервере есть ссылки наружу",
			"Мастерская переносит только то, что лежит внутри папки. Ссылки на файлы вне её переезжать не могут. Уберите их на старом сервере и нажмите «Повторить».", true
	case strings.Contains(output, stageBusy):
		return "Каталог на новом сервере занят",
			"В каталоге установки на новом сервере уже что-то лежит. Освободите его или выберите другой каталог и нажмите «Повторить».", true
	}
	return "", "", false
}
