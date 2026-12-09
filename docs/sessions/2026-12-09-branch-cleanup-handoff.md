# Передача сессии 09.12: уборка старых веток и worktree

Задание записал владелец: «Запиши это как задачу для другой сессии».
Первая попытка **не выполнена** — инструмент Bash в той сессии не запускался
(`spawn C:\Program Files\Git\bin\bash.exe ENOENT`, при том что файл на месте;
тот же сбой у фонового агента, при `dangerouslyDisableSandbox` и в
`run_in_background`).

**Выполнено 09.12 во второй сессии.** Ниже — что удалено, что оставлено и
что осталось неразобранным.

## Задача (границы выбраны владельцем 09.12)

- **локально** — «слитые + устаревшие»;
- **на Gitea (origin)** — «и удалённые слитые»;
- **не трогать** — выпускные ветки `release-*`, текущую работу плана 80
  (`dev/wynd-step2`, ветка `step2-hover-press`), `codex/project-code-review-2026-11-29`,
  stash `c82-journal-lines` (это не ветки и не деревья).

## Выполнено

### Worktree удалены (`--force`, затем `prune`)

| Дерево | Ветка | Было |
|---|---|---|
| `dev/wynd-post-in-feed` | `post-in-feed-from-notify-search` | `a0542511`, влита |
| `D:/Local/Git/wynd-ctrl-back` | `desktop-ctrl-enter-right-back` | `b511d86f`, влита |
| `D:/Local/Git/wynd-plan46-drift` | `plan46-drift-defects` | `537b2170` |
| `dev/wynd-live-1206` | `live-checks-1206` | `1eb92597` |
| `D:/Local/Git/wynd-review` | `main` | индекс рассинхронизирован, артефакт |

### Ветки удалены локально

- `-d`: `post-in-feed-from-notify-search` (`a0542511`),
  `desktop-ctrl-enter-right-back` (`b511d86f`), `c203-sync-hint` (`5efe4ccf`);
- `-D`: `live-checks-1206` (`1eb92597`), `plan46-drift-defects` (`537b2170`),
  `frames-server-cards` (`b30ae2fe`).

`frames-server-cards` — единственный необратимый пункт (копии на origin нет).
Перед удалением сверено: уникального кода в ней нет — карточка сервера на
входе и поиск по периоду давно в main, остальное — кадры и документы эпохи 0.6x.

### Ветки удалены на Gitea (`git push origin --delete`)

`c203-sync-hint`, `c209-server-unset`, `desktop-ctrl-enter-right-back`,
`live-checks-1208-realme`, `notify-state-collision`, `plan46-drift-defects`,
`post-in-feed-from-notify-search`, `push-install-status`, `push-onboarding`,
`review/workshop-tree-spacing-2026-11-28`.

Перед удалением каждая проверена по содержимому, а не по счётчику (три из них
формально «впереди» origin/main на 4–5 коммитов):

- `notify-state-collision` — правка C209 перенесена в main как C228
  (`5937b4b7`, сверено: `select.ts`/`select.test.ts` идентичны main);
- `plan46-drift-defects` — фикс C206 в main новее (`251d2315`), остальное
  документы/передачи;
- `review/workshop-tree-spacing-2026-11-28` — 0 файлов кода сверх origin/main,
  документы в main есть.

## Оставлено

- `dev/wynd-frames80` / `frames80` и `dev/wynd-frames80-before` /
  `frames80-before` — работа плана 80 (появились после записи задания);
- `dev/wynd-builtin-notify` / `builtin-notify-channel` и
  `dev/wynd-browser-0912` / `browser-checks-0912` — копии других сессий;
- `codex/project-code-review-2026-11-29` — по решению владельца;
- все `release-*`;
- зеркало `github/*` — публичный remote (AGPL §13), в границы уборки не входил.
  На нём остались `c203-sync-hint`, `desktop-ctrl-enter-right-back`,
  `post-in-feed-from-notify-search`, `push-onboarding` (влиты),
  `notify-state-collision`, `plan46-drift-defects` (содержимое в main).
  Решать отдельно, если зеркало тоже чистим.

## Осиротевшие каталоги в dev/ удалены

Шесть каталогов в `dev/` не числились в `git worktree list` и не имели `.git`
(не git-копии, а остатки сессий, уже убравших свои копии):

`wynd-finish-login-address`, `wynd-merge-push`, `wynd-plan80-scope`,
`wynd-push-install-status`, `wynd-push-merge`, `wynd-push-onboarding`.

`wynd-push-onboarding` весил 176M — это `node_modules` (171M), остальные —
обрывки (`web/package.json`, `android`). Уникального кода нет, исходники есть
в main. Удалены `rm -rf`; после этого оставшиеся `dev/wynd-*` точно совпали
с `git worktree list`.

## Грабли

- **Bash недоступен в той сессии.** Признак: `spawn C:\Program Files\Git\bin\bash.exe ENOENT`
  на любой команде, включая `echo`. Лечится перезапуском ZCode; проверка из
  `cmd.exe`: `"C:\Program Files\Git\bin\bash.exe" --version`.
- **Счётчик `rev-list --count` недостаточен.** Влитая по смыслу ветка может
  стоять «впереди» из-за переноса правки другим коммитом (C209 → C228). Сверять
  `git cherry main <ветка>` и `git diff main <ветка> -- <файлы>`.
- `git worktree remove` без `--force` откажется из-за untracked-логов
  (`build-desktop.log`, `web-test*.log`); `--force` уместен.
- Кириллицу из Bash-вывода читать через Read, а не `grep`/`head` (CP866).

## Состояние дерева на конец уборки

- `main` — `b7485252`; локально впереди `origin/main` на 2 коммита
  (`251d2315` C206 + `b7485252` передача), отправлено вместе с этой правкой.
- Worktree: основная копия, `dev/wynd-browser-0912`, `dev/wynd-builtin-notify`,
  `dev/wynd-frames80`, `dev/wynd-frames80-before`.
- `run-7688.log` в корне — лог локального сервера, поднятого 09.12 (процесс
  ещё слушает 127.0.0.1:7688); удалить, когда процесс остановят.
