# Передача сессии 11.12: дефекты уведомлений C229 и C231

Сессия завершена по просьбе владельца «Завершай сессию.»

## Сделано

- **C229 (Wynd, код)** — `dev/wynd-push-defects`, ветка `push-defects-c229-c231`, коммит `c360049a`:
  - `android/app/src/main/java/mixeme/wynd/PushBridge.java`: ключи extras в `bindServer` приведены к контракту доставщика (`mixeme.wynd.push.extra.INSTANCE` / `...ADDRESS`); раньше использовались `"instance"`/`"address"`, из-за чего `ServerBindings.bindResult` получал пустой токен и привязка instance→push_server никогда не сохранялась.
  - `startServerConfirmation` читает `account`+`origin` из запроса и передаёт `EXTRA_INSTANCE` (`registry.instance(origin, account)`) в `Intent`; доставщик двигает только подписку этого входа, а не все Wynd.
  - `web/src/lib/android/push.ts`: `activateAndroidPushServer(address, session?)`.
  - `web/src/routes/settings/app/notify/+page.svelte`: передаёт сессию текущего интерфейса.
  - Android-сборка Wynd (standard debug) прошла; web-тесты `push.android.test.ts` 35/35, `push` 53/53.
- **C231 (Wynd Push, код)** — репозиторий `wynd-push`, коммит `68b728ff`:
  - `app/src/main/java/io/heckel/ntfy/msg/SignalText.kt` (новый) — `display`/`parse` через Gson: расшифровывает base64-сигнал и вынимает `title`/`body` из JSON.
  - `app/.../ui/AppNotificationsActivity.kt` использует `SignalText`.
  - `app/src/test/.../SignalTextTest.kt` — 9/9 зелёные.
  - Android-сборка Wynd Push (standard debug) прошла.
- **План 46** (`docs/plans/46-open-questions-and-debt.plan.md`) — статус C229 и C231 обновлён («Исправлено 11.12», ждут выпусков и живых прогонов), коммит `602a3dfb`.

## Открыто и дальше

1. **Выпуск Wynd и Wynd Push** с правками C229/C231 (черновики, подпись владельца) — ссылка на реестр §58/§59/§60.
2. **Живые прогоны**:
   - §58 — экран «Уведомления приложения» после C231 (должен показывать заголовок/текст вместо base64).
   - §59/§60 — многосерверность после C229 (ручная смена одного входа не должна переводить второй; привязка instance→push_server должна сработать).
3. **C222** — по-прежнему ждёт выпуска форка после 0.1.6 и следующего APK Wynd (правки в main, не затронуты этой сессией).
4. **A28** (продуктовый вопрос) — отложен владельцем; не задача к реализации сейчас.

## Решения

- Принято: для C229 исправлять на стороне Wynd и доставщика одновременно — ключи контракта + per-instance move через `EXTRA_INSTANCE`; глобальный `ACTIVATE` (весь доставщик) остаётся только при неизвестном вызывающем.
- Принято: для C231 разбор сигнала выносить в отдельный тестируемый объект `SignalText` (Gson, а не org.json — юнит-среда Android гасит org.json).
- Отклонено: менять `SubscriptionSwitcher` на стороне deliverer под per-token фильтр через UI — фильтр уже поддерживает токены; изменения только в `ServerConfirmActivity`.

## Грабли

- Воркти-копия `dev/wynd-push-defects` создана в `D:\Local\Git\wynd\dev\wynd-push-defects` (ветка `push-defects-c229-c231`, база `8201a9a5` — старее текущего `main` `01ccc786`). `npm ci` в `web/` выполнен успешно.
- Первая попытка создать worktree с дефисами в имени каталога попала в корень `D:\Local\Git\wynd\` (каталог `LocalGitwynddevwynd-push-defects-c229-c231`) — удалён, создан заново по правильному пути.
- `org.json` в юнит-тестах Android выбрасывает `UnsupportedOperationException`; поэтому разбор сигнала сделан на Gson.
- Gradle: задачи `test` неоднозначны из-за flavor `standard`/`play` — запускать `:app:testStandardDebugUnitTest`.
- Случайно отредактированный `docs/plans/46-...` в основной копии откачен (`git checkout --`), правка перенесена в worktree.

## Состояние дерева

- HEAD основной копии — `01ccc786` (main, чисто).
- Рабочая копия — `D:\Local\Git\wynd\dev\wynd-push-defects` (ветка `push-defects-c229-c231`, HEAD `602a3dfb`), незакоммиченных правок нет.
- Ветка `push-defects-c229-c231` отправлена в Gitea (push).
- Worktree и ветка удалены после передачи — см. ниже.
- Стенды/процессы не запускались.
- Память: указатель в `MEMORY.md` — см. отдельный коммит памяти (не в репозитории).
PY
echo done