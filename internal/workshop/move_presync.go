package workshop

import (
	"context"
	"path"
	"strings"
)

// Предварительная копия и финальный синк переезда (для установки Мастерской,
// Foreign == nil): пока сайт на старом работает, на новый уходит основная
// часть папки без файлов БД. Затем сайт останавливается, и после остановки
// передаются только изменения (по нетронутому снапшоту предкопии) и полная
// чистая БД с остановленного источника. Так простой сайта короткий, а живая
// копия SQLite в архив не попадает. Чужая установка (Foreign != nil) идёт
// прежним однопроходным переносом.

const (
	// moveTarHelper — скрипт на старом сервере, который единственное и
	// выполняет временный ключ переноса (forced command в authorized_keys).
	moveTarHelper = "/root/.wynd-move-tar.sh"
	// moveSnar — снапшот предкопии на старом сервере (только root, 0600).
	moveSnar = "/root/.wynd-move.snar"
	// moveDeltaFlag — маркер подтверждённой остановки сайта на старом:
	// без него хелпер не отдаёт ни дельту, ни файлы БД.
	moveDeltaFlag = "/root/.wynd-move-delta"
	// moveRecvSnar — снапшот приёмника на новом сервере. Лежит вне
	// промежуточного каталога приёма (moveStage.stageDir), иначе проверка
	// placeCmd «в каталоге ровно одна папка» отвергла бы перенос.
	moveRecvSnar = "/root/.wynd-move-recv.snar"
)

// presyncTop — что кладётся в архив первым уровнем: папка установки со своим
// именем или data при переезде одних данных.
func presyncTop(l Layout, dataOnly bool) (dir, top string) {
	if dataOnly {
		return l.Root(), "data"
	}
	return path.Dir(l.Root()), path.Base(l.Root())
}

// presyncExcludes — исключения архива, записанные литералами в команду tar
// (кавычки внутри переменной оболочки sh повторно не разбирает, поэтому
// исключения нельзя складывать в строку-переменную). Дополнительно к
// moveTarAt/dataTarAt исключаем файлы БД: их передаём отдельно после остановки.
func presyncExcludes(l Layout, dataOnly bool) string {
	dir, top := presyncTop(l, dataOnly)
	dataRel := strings.TrimPrefix(l.Data(), dir+"/")
	ex := []string{}
	if !dataOnly {
		ex = append(ex, top+"/backups", top+"/src")
	}
	ex = append(ex, dataRel+"/backups", dataRel+"/.workshop-*")
	// Пометки переезда и обновления в корне папки установки — только при
	// переносе папки целиком (при переносе data они и так вне архива, но
	// сохраним симметрию с dataTarAt).
	if !dataOnly {
		ex = append(ex, top+"/.workshop-*")
	}
	// Файлы БД и временные файлы её обслуживания (wynd.db, -wal, -shm, -journal, .vacuum).
	ex = append(ex, dataRel+"/wynd.db*")
	out := ""
	for _, e := range ex {
		out += " --exclude=" + shQuote(e)
	}
	return out
}

// presyncTarCmd — команда GNU tar полного/инкрементального снимка без БД.
// snarExpr — shell-выражение пути снапшота внутри хелпера (например "$snar.tmp").
// Формат pax и снапшот формата 2: GNU tar сравнивает mtime с наносекундами,
// поэтому правка в ту же секунду, что сканирование папки, не теряется.
func presyncTarCmd(l Layout, dataOnly bool, snarExpr string) string {
	dir, top := presyncTop(l, dataOnly)
	return "tar -C " + ShellPath(dir) + presyncExcludes(l, dataOnly) +
		" --format=pax --listed-incremental=" + snarExpr + " -cf - " + ShellPath(top)
}

// moveTarHelperScript — отдающий скрипт на старом сервере. Разбирает ровно
// четыре фиксированных слова из SSH_ORIGINAL_COMMAND без eval и аргументов
// из сети. Снапшот предкопии не портится при повторе: sync-delta работает на
// копии snar.p2, а snar обновляется атомарно только успешным precopy.
func moveTarHelperScript(l Layout, dataOnly bool) string {
	_, top := presyncTop(l, dataOnly)
	dataDir := l.Data()
	bulkCmd := presyncTarCmd(l, dataOnly, `"$snar.tmp"`)
	dataRel := path.Join(top, "data")
	if dataOnly {
		dataRel = "data"
	}

	var b strings.Builder
	b.WriteString("#!/bin/sh\n")
	b.WriteString("# Временный отдающий скрипт переезда Wynd; снимается Мастерской после переноса.\n")
	b.WriteString("set -eu\numask 077\n")
	b.WriteString("snar=" + ShellPath(moveSnar) + "\n")
	b.WriteString("flag=" + ShellPath(moveDeltaFlag) + "\n")
	dir, _ := presyncTop(l, dataOnly)
	b.WriteString("dir=" + ShellPath(dir) + "\n")
	b.WriteString("data_dir=" + ShellPath(dataDir) + "\n")
	b.WriteString("data_rel=" + shQuote(dataRel) + "\n")

	b.WriteString(`case "${SSH_ORIGINAL_COMMAND:-}" in
  precopy)
    rm -f "$snar.tmp"
    set +e
`)
	b.WriteString("    " + bulkCmd + "\n")
	b.WriteString(`    rc=$?
    set -e
    if [ "$rc" -eq 0 ] || [ "$rc" -eq 1 ]; then
      # rc=1 у GNU tar — «файл изменился во время чтения» на живом сайте: снимок
      # годится как тёплый кэш, дельта дольёт правку (mtime до начала чтения).
      mv -f "$snar.tmp" "$snar"
      exit 0
    fi
    rm -f "$snar.tmp"
    exit "$rc"
    ;;
  sync-delta)
    if [ ! -f "$flag" ]; then
      echo WYND_MOVE_NOT_STOPPED >&2
      exit 65
    fi
    if [ -f "$snar" ]; then
      cp "$snar" "$snar.p2"
      exec ` + presyncTarCmd(l, dataOnly, `"$snar.p2"`) + `
    fi
    # Снапшота предкопии нет — отдаём полный объём без БД с уже остановленного сервера.
    rm -f "$snar.tmp"
    ` + bulkCmd + `
    mv -f "$snar.tmp" "$snar"
    ;;
  sync-db)
    if [ ! -f "$flag" ]; then
      echo WYND_MOVE_NOT_STOPPED >&2
      exit 65
    fi
    set --
    for f in wynd.db wynd.db-wal wynd.db-shm wynd.db-journal; do
      if [ -f "$data_dir/$f" ]; then set -- "$@" "$data_rel/$f"; fi
    done
    if [ "$#" -eq 0 ]; then
      echo WYND_MOVE_NO_DB >&2
      exit 66
    fi
    exec tar -C "$dir" -cf - "$@"
    ;;
  reset)
    rm -f "$snar" "$snar.tmp" "$snar.p2" "$flag"
    exit 0
    ;;
  *)
    exit 64
    ;;
esac
`)
	return b.String()
}

// putMoveHelper кладёт хелпер на старый сервер с правами 0700 и только root.
func putMoveHelper(ctx context.Context, r *Run, old *Session, l Layout, dataOnly bool) error {
	script := moveTarHelperScript(l, dataOnly)
	cmd := "umask 077; printf '%s\\n' " + shQuote(script) + " > " + ShellPath(moveTarHelper) +
		" && chmod 700 " + ShellPath(moveTarHelper)
	_, err := onOld(ctx, r, old, cmd, shortTimeout)
	return err
}

// authorizeMoveKey разрешает ключу нового сервера одну forced-команду на
// старом и записывает отпечаток хоста старого в known_hosts нового.
func authorizeMoveKey(ctx context.Context, r *Run, old *Session, oldIP, forcedCmd string) (string, error) {
	out, err := r.must(ctx, "test -f "+moveKey+" || ssh-keygen -q -t ed25519 -N '' -C "+moveKeyLabel+" -f "+moveKey+"; cat "+moveKey+".pub", shortTimeout)
	if err != nil {
		return "", err
	}
	pub, ok := movePublicKey(out)
	if !ok {
		return "", &StepError{Message: "Новый сервер не назвал ключ для переноса", Advice: "Нажмите «Повторить»."}
	}
	hostKey, err := onOld(ctx, r, old, "cat /etc/ssh/ssh_host_ed25519_key.pub 2>/dev/null || cat /etc/ssh/ssh_host_ecdsa_key.pub", shortTimeout)
	if err != nil {
		return "", err
	}
	fields := strings.Fields(hostKey)
	if len(fields) < 2 || !hostKeyRe.MatchString(fields[0]+" "+fields[1]) {
		return "", &StepError{Message: "Старый сервер не назвал свой ключ", Advice: "Нажмите «Повторить»."}
	}
	line := transferKeyLine(forcedCmd, pub) + " " + moveKeyLabel
	authCmd := "umask 077; mkdir -p /root/.ssh && touch /root/.ssh/authorized_keys" +
		" && sed -i '/ " + moveKeyLabel + "$/d' /root/.ssh/authorized_keys" +
		" && printf '%s\\n' " + shQuote(line) + " >> /root/.ssh/authorized_keys" +
		" && chmod 600 /root/.ssh/authorized_keys"
	if _, err := onOld(ctx, r, old, authCmd, shortTimeout); err != nil {
		return "", err
	}
	known := oldIP + " " + fields[0] + " " + fields[1]
	if _, err := r.must(ctx, "printf '%s\\n' "+shQuote(known)+" > "+moveKnown+" && chmod 600 "+moveKnown, shortTimeout); err != nil {
		return "", err
	}
	return known, nil
}

func cleanupMoveKeys(ctx context.Context, r *Run, old *Session) {
	_, _ = onOld(ctx, r, old, "sed -i '/ "+moveKeyLabel+"$/d' /root/.ssh/authorized_keys", shortTimeout)
	_, _ = r.sh(ctx, "rm -f "+moveKey+" "+moveKey+".pub "+moveKnown, shortTimeout)
}

// presyncOldFiles — временные файлы предкопии на старом сервере (все в /root).
func presyncOldFiles(includeHelper bool) string {
	files := []string{moveSnar, moveSnar + ".tmp", moveSnar + ".p2", moveDeltaFlag}
	if includeHelper {
		files = append(files, moveTarHelper)
	}
	out := ""
	for _, f := range files {
		out += " " + ShellPath(f)
	}
	return out
}

// presyncSSH — общие опции ssh от нового сервера к старому для переноса.
func presyncSSH(oldIP string) string {
	return "ssh -i " + moveKey + " -o UserKnownHostsFile=" + moveKnown +
		" -o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=20 root@" + sshHost(oldIP)
}

// pullPrecopyCmd принимает предкопию в ЗАНОВО созданный пустой промежуточный
// каталог. pipefail не даёт ошибке удалённого tar потеряться в трубе ssh | tar.
func (s moveStage) pullPrecopyCmd(known string) string {
	st := ShellPath(s.stageDir())
	rsn := ShellPath(moveRecvSnar)
	script := "set -euo pipefail\n" +
		"printf '%s\\n' " + shQuote(known) + " > " + moveKnown + "\n" +
		"chmod 600 " + moveKnown + "\n" +
		"mkdir -p " + ShellPath(path.Dir(s.root)) + "\n" +
		"rm -rf " + st + " && mkdir -m 700 " + st + "\n" +
		"rm -f " + rsn + "\n" +
		presyncSSH(s.oldIP) + " precopy | tar -C " + st + " --numeric-owner --listed-incremental=" + rsn + " -xpf -\n"
	return "bash -o pipefail -c " + shQuote(script)
}

// pullDeltaCmd дольет изменения в УЖЕ существующую предкопию (не очищая её) и
// положит сверху чистую БД с остановленного сервера. Каталог приёма сохраняет
// проверку placeCmd — в нём только папка s.want().
func (s moveStage) pullDeltaCmd(known string) string {
	st := ShellPath(s.stageDir())
	rsn := ShellPath(moveRecvSnar)
	script := "set -euo pipefail\n" +
		"printf '%s\\n' " + shQuote(known) + " > " + moveKnown + "\n" +
		"chmod 600 " + moveKnown + "\n" +
		"mkdir -p " + st + "\n" +
		presyncSSH(s.oldIP) + " sync-delta | tar -C " + st + " --numeric-owner --listed-incremental=" + rsn + " -xpf -\n" +
		presyncSSH(s.oldIP) + " sync-db | tar -C " + st + " --numeric-owner -xpf -\n"
	return "bash -o pipefail -c " + shQuote(script)
}

// presyncPrecopyStep — шаг предкопии (между установкой на новый и остановкой).
// Пометку переезда на старом НЕ пишет: до остановки сайта старый сервер не
// меняет статус. PreCopied хранится в памяти mark и записывается шагом stop.
func presyncPrecopyStep(old *Session, oldLayout, layout Layout, spec MoveSpec, mark *MoveMark) step {
	stage := moveStage{root: layout.Root(), oldIP: spec.OldIP, dataOnly: spec.DataOnly}
	return step{
		id:    "precopy",
		title: "Данные скопированы заранее",
		done: func(_ context.Context, _ *Run) (bool, error) {
			return mark.PreCopied || mark.Transferred, nil
		},
		do: func(ctx context.Context, r *Run) error {
			if mark.PreCopied || mark.Transferred {
				return nil
			}
			if err := putMoveHelper(ctx, r, old, oldLayout, spec.DataOnly); err != nil {
				return err
			}
			known, err := authorizeMoveKey(ctx, r, old, spec.OldIP, moveTarHelper)
			if err != nil {
				cleanupMoveKeys(ctx, r, old)
				return err
			}
			_, pullErr := r.must(ctx, stage.pullPrecopyCmd(known), imageTimeout)
			// Ключ с обоих серверов сразу: до следующего прохода он не нужен.
			cleanupMoveKeys(ctx, r, old)
			if pullErr != nil {
				// Предкопия неполная — не оставляем её на новом и снимок на старом,
				// чтобы повтор начал с чистого каталога и не долил дельту поверх огрызка.
				_, _ = r.sh(ctx, "rm -rf "+ShellPath(stage.stageDir())+" "+ShellPath(moveRecvSnar), shortTimeout)
				_, _ = onOld(ctx, r, old, "rm -f"+presyncOldFiles(false), shortTimeout)
				return pullErr
			}
			mark.PreCopied = true
			return nil
		},
		explain: func(_ error, output string) *StepError {
			if containsAny(output, "Connection timed out", "Connection refused", "No route to host", "Could not resolve", "Connection reset") {
				return &StepError{
					Message: "Новый сервер не достучался до старого",
					Advice:  "Серверы друг друга не видят: старый принимает подключения не от всех. Разрешите на старом вход по SSH с адреса " + spec.NewIP + " и нажмите «Повторить».",
				}
			}
			if strings.Contains(output, "No space left on device") {
				return &StepError{
					Message: "На новом сервере не хватило места для данных",
					Advice:  "Освободите место на диске нового сервера и нажмите «Повторить». Сайт на старом сервере пока не остановлен.",
				}
			}
			return &StepError{
				Message: "Предварительное копирование не получилось",
				Advice:  "Сайт на старом сервере пока не остановлен. Нажмите «Повторить» — копирование начнётся заново. Что ответили серверы — в «подробностях».",
			}
		},
	}
}

// presyncTransfer — перенос после остановки сайта: дельта по предкопии (или
// полный объём без БД, если снапшота нет) и чистая БД, затем прежняя проверка
// placeCmd и атомарная установка на место.
func presyncTransfer(ctx context.Context, r *Run, old *Session, spec MoveSpec, oldLayout, layout Layout, mark *MoveMark, markAt string) error {
	stage := moveStage{root: layout.Root(), oldIP: spec.OldIP, dataOnly: spec.DataOnly}
	if err := putMoveHelper(ctx, r, old, oldLayout, spec.DataOnly); err != nil {
		return err
	}
	known, err := authorizeMoveKey(ctx, r, old, spec.OldIP, moveTarHelper)
	if err != nil {
		cleanupMoveKeys(ctx, r, old)
		return err
	}
	// Архив старого сервера — недоверенный: принимается в промежуточный каталог,
	// проверяется placeCmd и только потом встаёт на место (moveStage).
	_, pullErr := r.must(ctx, stage.pullDeltaCmd(known), imageTimeout)
	var placed string
	if pullErr == nil {
		placed, pullErr = r.must(ctx, stage.placeCmd(), imageTimeout)
	}
	if pullErr == nil && spec.Image != nil {
		// Владелец файлов по пользователю образа — как при однопроходном переносе.
		_, pullErr = r.must(ctx, dataOwnerCmd(spec.Image.Ref(spec.Version), layout.Data()), imageTimeout)
	}
	// Ключ — с обоих серверов всегда, даже если перенос не вышел.
	cleanupMoveKeys(ctx, r, old)
	if pullErr != nil {
		// При обрыве связи st, rsn и snar оставляем: повтор дольёт ту же дельту
		// из нетронутого снапшота предкопии. При отказе placeCmd сбрасываем
		// снапшот — повтор возьмёт полный объём с уже остановленного сервера.
		if message, advice, ok := stageFailure(placed); ok {
			// Состав каталога не сошёлся — частичный st очищен placeCmd; чтобы
			// следующий повтор не собирал его кусочками без снимка каталогов,
			// сбрасываем снапшот предкопии: повтор возьмёт полный объём с остановленного.
			_, _ = onOld(ctx, r, old, "rm -f "+ShellPath(moveSnar)+" "+ShellPath(moveSnar+".tmp")+" "+ShellPath(moveSnar+".p2"), shortTimeout)
			_, _ = r.sh(ctx, "rm -rf "+ShellPath(stage.stageDir())+" "+ShellPath(moveRecvSnar), shortTimeout)
			return &StepError{Message: message, Advice: advice}
		}
		return pullErr
	}
	// Успех: временные файлы на старом и снапшот приёмника на новом убираем.
	_, _ = onOld(ctx, r, old, "rm -f"+presyncOldFiles(true), shortTimeout)
	_, _ = r.sh(ctx, "rm -f "+ShellPath(moveRecvSnar), shortTimeout)
	mark.Transferred = true
	_, err = onOld(ctx, r, old, markCmdAt(markAt, *mark), shortTimeout)
	return err
}

// presyncTransferExplain — объяснение отказа синка после остановки.
func presyncTransferExplain(spec MoveSpec) func(err error, output string) *StepError {
	return func(_ error, output string) *StepError {
		if strings.Contains(output, "WYND_MOVE_NOT_STOPPED") {
			return &StepError{
				Message: "Старый сервер ещё не подтвердил остановку сайта",
				Advice:  "Нажмите «Повторить» — Мастерская остановит сайт на старом и перенесёт изменения.",
			}
		}
		if containsAny(output, "Connection timed out", "Connection refused", "No route to host", "Could not resolve", "Connection reset") {
			return &StepError{
				Message: "Новый сервер не достучался до старого",
				Advice:  "Серверы друг друга не видят: старый принимает подключения не от всех. Разрешите на старом вход по SSH с адреса " + spec.NewIP + " и нажмите «Повторить».",
			}
		}
		return &StepError{Message: "Изменения перенести не получилось", Advice: "Нажмите «Повторить». Сайт на старом сервере сейчас остановлен. Что ответили серверы — в «подробностях»."}
	}
}
