# C202: возврат во вшитый интерфейс — страница ошибки на `data:`-документе

**Дата:** 2026-12-02
**Устройство:** OPPO CPH1931 (Android 10, 720 × 1600, ru-RU)
**Пакет:** `mixeme.wynd.debug`
**Стенд:** wynd2 (адрес — `myenv/wynd/env.txt`), один сервер в каталоге источников
**Сборки:** до фикса — `0.1.15-debug` (1015); после фикса — `0.1.16-debug` из `0514badf`
**Коммит с исправлением:** `0514badf`

## Симптом

Исходный прогон 02.12 на `0.1.15-debug` ([протокол](../live-2026-12-02/README.md#33--смена-источника-интерфейса-телефон-c192--ветка-на-сервер-пройдена-возврат--c202)):
переход «Встроенный → сервер» проходит, обратный тап «Встроенный» (2 из 2)
оставляет WebView на странице ошибки
«Не удалось открыть веб-страницу `data:text/html;charset=utf-8;base64` —
`net::ERR_HTTP_RESPONSE_CODE_FAILURE`».

Тот же путь воспроизведён отдельно без смены источника: на `0.1.15-debug`
маркер `embedded_sw_reset` сброшен в 0, приложение остановлено и запущено
заново. Сброс до загрузки пошёл (`embedded reset: clearing SW/caches before
load`), и WebView показал ту же страницу ошибки на `data:`-документе:

![До фикса: страница ошибки на data:-документе](before-error-0.1.15-debug.png)

## Причина

`shouldInterceptRequest` вызывается и для `data:`-документов — это прямо
сказано в документации `WebViewClient`: «This callback is invoked for a
variety of URL schemes (e.g., `http(s):`, `data:`, `file:`, etc.)». Наша
защита от чужих главных фреймов отвечала синтетическим HTTP 403 на любой
главный фрейм вне origin сервера:

```java
if (foreignCleartext || request.isForMainFrame() && !server.contains(url)) {
    return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked", …);
}
```

Для `data:`-документа `server.contains(url)` ложно, поэтому WebView получал
HTTP-ответ 403 на не-сетевую схему и показывал
`net::ERR_HTTP_RESPONSE_CODE_FAILURE`. Скрипт документа не выполнялся —
`location.replace` не вызывался, сброс воркера не заканчивался, и приложение
оставалось на ошибке. На этом документе держатся оба сброса: при обновлении
APK и при смене источника.

**Почему проверка C197 01.12 не поймала дефект.** Шаги 1–2 того протокола
опирались на строки `Selected interface loaded` в логе. Эти строки пишутся и
для неудавшегося `data:`-документа: `onPageFinished` сообщает базовый адрес
(`https://wynd2…`), который проходит проверку `server.contains`. Снимок
«после обновления APK» сделан на следующем запуске, когда маркер сброса уже
был записан и документ не грузился. Рабочим в 0.1.16 был noop-воркер
(`EmbeddedAssets`), а сам сброс до загрузки не проверялся.

## Исправление (`0514badf`)

Правило вынесено в `InterceptPolicy` (`android/app/src/main/java/mixeme/wynd/`):

- синтетический 403 — только для сетевых схем: чужой `https` в главном
  фрейме, чужой `http` (cleartext) в любом фрейме, кроме loopback;
- `data:`, `about:`, `file:`, `content:` отдаются WebView: файловый и
  контентный доступ в нём выключен (`setAllowFileAccess(false)`,
  `setAllowContentAccess(false)`), а переходы по чужим ссылкам по-прежнему
  отсекает `shouldOverrideUrlLoading`;
- поведение для сетевых адресов не изменилось (те же 403 и то же исключение
  loopback для межсерверной синхронизации на http-стендах).

Тесты `InterceptPolicyTest` — 9 случаев: документ сброса `data:` (регрессия
C202), свой origin, чужой `https` в главном фрейме и подресурсом, чужой
`http` в обоих фреймах, loopback-подресурсы и loopback-главный фрейм,
`about:`/`file:`/`content:`, неразборчивый и пустой адрес. Ворота
`testStandardDebugUnitTest` — зелёные.

## Живая проверка после фикса

Сборка `0.1.16-debug` из `0514badf` установлена поверх `0.1.15-debug`
(`adb install -r`, `lastUpdateTime` сменился — сброс должен сработать).

1. **Холодный запуск после обновления APK.** В логе
   `embedded reset: clearing SW/caches before load` → `main frame … url=data:…`
   → `Selected interface loaded`; на экране улица вшитого клиента
   («Что нового? Wynd 0.64»), страницы ошибки нет:
   ![После фикса: холодный запуск со сбросом](after-cold-reset.png)
2. **Смена источника, круг 1.** «Настройки → Приложение → Сменить источник
   интерфейса» → строка wynd2: страницы сервера, галочка у wynd2,
   «Встроенный» без подписи «Сейчас открывает интерфейс»:
   ![Сервер выбран](switch-server-selected.png)
3. **Возврат во вшитый, круг 1.** Тап «Встроенный»: страница перезагружается
   один раз и открывает улицу вшитого клиента — без страницы ошибки:
   ![После возврата: улица](after-return-street.png)
4. **Смена источника, круг 2 (повтор).** Тот же путь ещё раз: сервер выбран,
   возврат во вшитый — снова улица без ошибки. В логе после `data:`-документа
   главный фрейм отдан из APK:

   ```text
   embedded reset: clearing SW/caches before load
   main frame embedded intercept=false url=data:text/html;charset=utf-8;base64,
   main frame not intercepted url=data:text/html;charset=utf-8;base64,
   main frame embedded intercept=true url=https://wynd2.mixfed.ru/
   Selected interface loaded
   ```

5. **Состояние после проверок.** `files/interface-servers.json` —
   `"source":"embedded"`, выбран wynd2; `shared_prefs/wynd.xml` —
   `source_switch_reset=false`, `embedded_sw_reset` равен `lastUpdateTime`
   (2026-12-02 10:30:34). Оба сброса одноразовые и снялись.

## Остаток

- В черновике `android-v0.1.16` (тег `88093742`) фикса **нет** — тег собран
  раньше. Если публиковать его как есть, C202 останется в выпущенном APK;
  нужна пересборка черновика или следующий выпуск с `0514badf`.
- После выпуска APK с фиксом — повтор §33 на подписанной сборке (обе стороны
  смены источника, «смешанный клиент» старого воркера отдельно).

## Грабли

- Экран телефона гаснет и через adb: снимок выходит пустым (4–5 КБ).
  Перед тапом — `input keyevent KEYCODE_WAKEUP`; `svc power stayon true`
  сам по себе не мешает гашению при простое.
- `run-as … sed` через Git Bash: кавычки съедаются, нужен
  `MSYS_NO_PATHCONV=1` и строка без кавычек в шаблоне.
- `Selected interface loaded` в логе — не доказательство успешной загрузки:
  проверять снимок экрана и `main frame embedded intercept=true`.
