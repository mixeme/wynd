# Wynd UI — справочник

**Wynd UI** — design system Wynd: компоненты (`$ui/...` → `web/src/lib/components/`, без barrel `$ui/index.ts`), layouts (`$lib/layouts/`, без алиаса), CSS-токены (`tokens.css`, `ui.css`). Dev-каталог: `/dev/ui`. Guard: `npm run check:ui` (`web/scripts/check-ui.mjs` + `ui-guard.mjs`), не ESLint. Сторож агента: `web/scripts/ui-screens-guard.mjs`, правило `docs/reference/ui-screens-rule.md`.

Перед показом изменения владельцу применять [протокол визуальной проверки](../testing/ui-review-protocol.md) и [регламент кадров](../regulations/ui-frames.md) (механизмы съёмки, применимость, правило утверждения).

Библиотека интерфейса: правила и компоненты по папкам. Макеты: [screens.html](../visual/screens.html). Стек и выбор Bits UI: [stack.html](../stack.html).  
Таблица «компонент → экран» в `web/src/routes/dev/ui/catalog.ts`.

**Выбор:** ветка **Б** — Bits UI + свой CSS на токенах (`ui.css`, классы `.cbar`, `.post`, `.r`).

**Правила:** shell без цвета круга; accent через `--c` / `--ct`; Danger — ink border; Mark только в AppBar, в `Loading` и пять других мест по макету. Новые npm-пакеты для UI не ставить. [screens.html](../visual/screens.html) и [wynd.html](../wynd.html) не синхронизировать с `VERSION`.

**Пробел библиотеки:** экран — только существующие `$ui` и `$lib/layouts`. Не хватает куска — сначала расширить уже лежащий компонент. Если объективно нельзя, это **отдельная задача** на Wynd UI: `docs/plans/<slug>.plan.md`, затем стоп. В той же задаче `.svelte` в `$ui` не заводить и дыру на экране не верстать. Сторож пропустит новый файл позже, только если открытый план его перечисляет в таблице.

**`/dev/*` в сборке.** `/dev/ui` (каталог компонентов) и `/dev/smoke/*` (кадры для сверки) остаются и закрыты проверкой `dev` в `routes/dev/+layout.ts`: вне `vite dev` маршрут отвечает 404 — SvelteKit не умеет исключать маршруты из сборки. `/dev/spike/*` (отчёт о сравнении библиотек) удалён в 0.7.3.

```markdown
# … — пробел Wynd UI

**Тип:** пробел Wynd UI
**Статус:** открыт
**Экран / макет:** /circles/[id]/… · screens.html #e…

## Почему нельзя собрать из имеющихся

Какие `$ui` смотрели. Почему не расширить уже лежащий (какой).

## Добавить в библиотеку

| Компонент | Путь | Зачем |
|-----------|------|-------|
| Foo | `$ui/forms/Foo.svelte` | … |

- [ ] Библиотека по таблице, catalog.ts, /dev/ui, этот справочник
- [ ] Экран — следующая задача, не эта
```

**Интерактив:**

- Корень кнопки — `<button type="button">`, не `div`/`span` + `role="button"`. `Button.onclick` обязателен; без действия в макетах — `onclick={() => {}}`. Загрузка — prop `loading` (кнопка остаётся со своим названием и видом `.off`); если действие нужно назвать иначе, `loadingLabel` — «Сохраняем…», «Подключаемся…». Текст `…` по умолчанию не подставляется. Не `class:off` на экранах. `Chip` без `onclick` — `<span>`, с действием — `<button aria-pressed>`.
- `Button stableHeight` сохраняет одинаковую высоту активной, выключенной и загружающейся кнопки: активной добавляется прозрачная рамка той же толщины. По умолчанию выключен; применяется к «Дальше» и «Повторить» в предварительном локальном старте Android, чтобы ответ сервера не сдвигал действия.
- Навигационные строки (`SettingsRow`, `CircleRow`, `ServerRow`, `SearchResultRow`, `MemberRow` в режиме transfer) несут `onclick` на корне. `CircleRow` в режиме `card` — `div`-карточка: действие и чипы групп под строкой, без вложенных `button`. Ссылки с URL остаются `<a class="under" href>`.
- Identity в `CircleBar` — `<button type="button" class="idn">` (без `circleId` — `span.idn`), не `IconButton`. Compose: `TextButton` `bar` / `barAction`. Вложенные `<button>` запрещены: меню в `MemberRow` только если строка не кликабельна целиком. `AdminNav` при `links` — `<button type="button">`, не `span` + `role="button"`.
- Правое действие шапки круга (`action` / `onaction` → `.bar-act`: «К записи» в альбоме записи, «В ленте» в обсуждении) — обычное начертание, 13,5 px, белый, как кнопки `ComposeHeader`; жирным действие в шапке круга не делается (слово владельца 05.12, [протокол](../testing/discussion-feed-button-2026-12-05/README.md)). В обсуждении место identity занято действием «В ленте»: имени и аватара там нет. «В ленте» открывает ленту с фокусом на записи (`?post=`) с заменой записи — «Назад» из ленты ведёт к источнику обсуждения.
- Карточки ленты и дней: `PostCard` — корневой `div.post` (вложенные контролы, не `<button>`); клик по телу через action, не `onclick` на разметке. `DayCard` при `onclick` — `<button type="button">`, иначе `div`. Прочие атрибуты `PostCard` передаёт на корень: по `data-post-id` лента находит запись для фокуса (`?post=`), сторож — `PostCard.test.ts` (C220).
- `PostCard` action игнорирует `button, a, input, textarea, select, label, .rxpick` — чипам реакций `stopPropagation` не нужен; альбом и прочие не-кнопки по-прежнему останавливают всплытие сами.

**Формы:** `Label aside="необязательно"` — мелкая подпись справа без капители. Ввод — `Input` / `TextArea` / `SearchField`; статика — `FieldDisplay` (бывший `Field`). Админка: `Input admin={true}` и `FieldDisplay admin={true}` (класс `.inp`), не отдельный `AdminInput`. `Input mono` — моноширинный (адрес, почта), `Input small` — 12,5 px для длинного значения в узком поле. Размер и шрифт поля — пропами, не служебными классами: `input.fld` / `input.inp` сильнее одного класса (`.w72`, `.sz-12`, `.mono` на поле не действуют). `SearchField` — редактируемый поиск и поля фильтров (тот же виджет: `/search`, поиск в круге, 9.3 почта); `BackBar` свой `.sfield`. `TextArea variant`: `area` \| `field` \| `compose` \| `comment` \| `commentEdit` (правка комментария, `.fld.ced`).

---

## Layout-шаблоны

`web/src/lib/layouts/`

| Layout | CSS | Примеры экранов |
|--------|-----|-----------------|
| PlainLayout | `.ph` | e1-1, e1-4 |
| ShellLayout | `.ph.shell` + при `app` `.shell-body` | e2-1, e2-6, e7-* |
| CircleLayout | `.ph.{color}` | e3-*, e4-*, e5-*, e6-* |
| FormLayout | `.ph.{color\|shell}` | e1-4, e1-5, e2-14, e2-17, e6-1 |
| OverlayLayout | absolute | sheets, dialogs, push; `ondismiss` → Scrim и модальность; `label` → `aria-label` |
| AdminWideLayout | `.ph.wide.shell` | e9-* |
| StreetLayout | `.ph.shell` (как ShellLayout) | улочка: целым экраном на телефоне и левой колонкой на широком (план 76) |
| CirclesSplitLayout | `.ph.app.split` | широкое окно раздела: колонка 340 слева, содержимое 720 справа; без выбора правая часть пустая (план 76) |
| SettingsNav | `.ph.shell` (как ShellLayout) | левая колонка общих настроек; на телефоне — сам экран «Настройки» (план 76) |
| CircleSettingsNav | `.ph.shell` (как ShellLayout) | левая колонка настроек круга на широком: только пункты, ведущие на экран (план 76) |
| SearchPane | `.ph.shell` (как ShellLayout) | поиск: поле, фильтры и результаты; на широком — левая колонка, справа круг с найденной записью (план 76) |
| PayGateLayout | — (шлюз, не каркас) | `+layout` групп `/circles/*` и `/search/*`: пока доступ не оплачен — вместо экрана «Доступ закрыт» с реквизитами или заявкой в ожидании (**#e10-***), иначе children |

`SettingsNav` — пункты общих настроек («Серверы», «Приложение», «Что нового», обновление, версия и ссылки). На широком окне стоит левой колонкой, выбранный раздел отмечен подложкой; на телефоне это сам экран «Настройки». Открытие раздела из списка заменяет запись истории при уже открытом разделе.

`CircleSettingsNav` — левая колонка настроек круга и их разделов (`/settings/**`, `/quota/**`, `/archive`, `/split`, `/move`): «Настройки круга», «Пригласить», «Живые ссылки», «Кто вы в этом круге», «Уведомления», «Место и архив», «Свой архив», «Отделиться», «Участники», «Перенести на другой сервер». Только пункты, ведущие на отдельный экран; название, цвет, окно правок, переключатель места и опасные действия остаются в правой главной форме.

`SearchPane` — поле «Искать по всем кругам», фильтры, группы результатов и подсказка. На телефоне это сам экран поиска; на широком — левая колонка `/search` и левая колонка круга, открытого из поиска (`wideSource`). Правка запроса меняет только результаты, открытый справа круг остаётся до выбора другого результата.

`StreetLayout` — содержимое улочки, вынесенное из `routes/circles/+page.svelte` без изменения вида: шапка, полосы, список, плюс (план 76). На широком окне та же улочка стоит в `.split-side`; телефонный экран не меняется. `hideSearch` убирает лупу из шапки в раскладке: поиск живёт в шапке правой панели. `CirclesSplitLayout` — две колонки на `PhoneFrame app split`: `--app-split-max-width` 1060 px, слева 340 px, справа 720 px. Порог один: ниже 1060 px каркас не монтируется, рейла и промежуточного вида нет. `empty` — ничего не выбрано: справа `EmptyState`, без поиска. В шапке открытого круга — единственная лупа: поле открывается там же, «Все круги» внутри даёт поиск по всем. `/circles/new` и `/circles/{id}/join` остаются одноколоночными. Ширина интерфейса (C213, план 82) — во всех клиентах: по умолчанию (`html.wide-stretch`) каркас и правая панель тянутся на всю ширину окна; переключатель «Интерфейс на всю ширину» в «Настройки → Приложение» (виден всем, у кого включился широкий каркас) оставляет принятый вид плана 76 — каркас 1060 по центру, панель 720 (`html.wide-readable`). В readable у колонки видны боковые границы 1 px (`--line`, C214): шапка круга идёт на всю ширину колонки, карточки — с отступом 14 px.

`ShellLayout` в `app` скрывает полосу прокрутки `.shell-body`, пока строки помещаются (`class:fit` по `scrollHeight`/`clientHeight`); при переполнении полоса возвращается.

`FormLayout`: при `circleTitle` — шапка вступления **#e1-4** (`div.cbar`, имя по центру, без `BackBar`); список участников на join (`?members=1`) — `color` + `subtitle` (цветная `.cbar` с назад), не серый `BackBar`. Ветки: `compose`, `circleTitle`, snippet `bar`, `color && subtitle`, иначе `BackBar`.

Сиблинги `.dlg` / `.sheet` / `.scrim` вне `.ph.app` — колонка `--app-max-width` (не `inset:auto` на scrim: сбивает `left:50%`). Лайтбокс `fixed` — весь вьюпорт. `body .dlg` держит верх и высоту по `--app-h` (C156): клавиатура не прячет «Отмена»/«Удалить», в коротком окне диалог прокручивается внутри; сторож — `dialog-guard` в `check:ui`. `VolumeChart` — шаг 26px или сжатый, пачка по центру; отсечка квоты из `volumeChart.ts`.

---

## Компоненты по папкам

### `chrome/`

PhoneFrame, StatusBar, AppBar, CircleBar, BackBar, AdminBar, **ComposeHeader**, **ComposeToolbar**, **ConnectionStrip**, **SpaceNote**, **UpdateBar**

`ComposeHeader` — шапка редактора записи и экрана кадра (**#e4-2**, **#e4-3**, **#e6-13**): «Отмена» (или стрелка при `cancelBack`), название по центру, действие справа. Одна на оба экрана: `title`, `publishLabel`, `canPublish`, `publishing`, `compact` (по умолчанию — да, 48 px; без него — нижний запас 12 px) и `oncancel`/`onpublish`. Отдельная копия шапки на экране кадра разошлась с редактором по высоте — держать одну.

**Высота шапки зависит от её роли.** Выбирать общий компонент по содержимому: `AppBar` для улочки, `BackBar` для перехода назад и форм, `CircleBar` для навигации круга, `FormLayout compose` для редактирования. У шапок одной роли общая геометрия. Дополнительная высота следует из видимого содержимого: поля поиска, вкладок или подзаголовка. Размеры задаются в компоненте. При уплотнении проверять, что текст помещается, кнопки сохраняют область нажатия и включение действий не сдвигает содержимое. Системная строка телефона и заголовок настольного окна измеряются отдельно.

Новая запись использует `FormLayout compose compact`: 8 px сверху и строка действий от 40 px. Типовая высота — 48 CSS px, в том числе при импорте файлов. У `BackBar` минимум 48 px по умолчанию, у общего поиска — 60 px через `FormLayout barMinHeight`. `compact` у `BackBar` задаёт нижний отступ 10 px. `FormLayout circleTitle` использует 48 px, цветная форма с подзаголовком — 48 + 24 px при однострочной подписи. Одноуровневый `AdminBar` использует минимум 48 px. [Лесенка высот](../testing/wynd-header-scale-2026-11-19.md).

Шапка альбома с датой (`CircleBar` с подзаголовком) занимает 48 + 24 CSS px при однострочной подписи. Высота строки подписи — 18 px, отступ под ней — 6 px. Если текст переносится, шапка растёт по содержимому. [Кадры альбома](../testing/wynd-header-scale-2026-11-19.md#альбом-48--24-px).

Шапка круга с вкладками (`CircleBar` с `tabs`) занимает 48 + 36 CSS px при обычном размере текста. Строка вкладок может расти по содержимому. Над вкладками 3 px, под текстом остаётся место для отступа и индикатора выбранной вкладки. [Кадры круга](../testing/wynd-header-scale-2026-11-19.md#круг-с-вкладками-48--36-px).

[Лесенка высот и итоговая галерея](../testing/wynd-header-scale-2026-11-19.md). Вертикальное положение текста в первой и второй строках — [задача C98](../plans/debt.plans.md#c98).

`ComposeToolbar` — нижняя полоса новой записи (**#e4-2**): snippet `tools` (кнопки вложений), опц. snippet `note` — мелкая подпись справа («до 32 КБ · как Мышь»). Ставится в `footer` у `FormLayout compose`.

`AudioBar` — полоса плеера (**#e4-9**): что играет, откуда, ход в цвете круга, пауза и крестик; ставится один раз в корневом `+layout`. Видна на любом экране, кроме ленты круга звука и экрана его записи. Пока видна, задаёт `--player-h` — полоса ввода, плюс и нижние панели встают над ней. Только вид: `title`, `subtitle`, `coverUrl`, `color`, `progress`, `loading`, `playing`, `onopen`, `ontoggle`, `onstop`. Что играет, когда прятать и `--player-h` — `useAudioBar()` из `$lib/media/audioBar.svelte` (план 48).

`ConnectionStrip` — полоса связи под шапкой (**#e7-37–e7-39**, C25): `notice` — `offline` («Нет сети. Новое уйдёт само…», значок облака), `down` («Сервер не отвечает — доступно сохранённое», часы) или `sending` («Соединение установлено — отправляем N записей» и ход цветом круга); без `notice` не рисует ничего — на связи знака нет (**#e7-36**). Состояние считает `$lib/session/connection.svelte` (`connectionNotice(origin?)`); ставят `CircleLayout` (сервер своего круга) и `ShellLayout` (улочка — только «нет сети»). `CircleRow silent="хост"` — круг молчащего сервера на улочке (**#e7-40**): «хост не отвечает» со значком часов вместо последней строки, строка приглушена.
`StackLegend` — легенда под `StackBar` (**#e9-7**): `items` — `{label, swatch}`, образец цвета полоской; «круги — 18,4 ГБ, цвета как в таблице ниже», «готовые архивы — 10,5 ГБ» (штриховка `ARCHIVE_HATCH`).

`StatusCard` — карточка «что происходит» (**#e6-26**, **#e6-31**): `title` и `text`, скругление и подложка карточки; без действия — кнопка или тихая ссылка стоят под ней. `SettingsRow trailingIcon` — значок справа вместо шеврона (скачать файл, **#e6-27**).

`AcceptTaskCard` — единая карточка задачи принятия круга (C253, план `docs/plans/c253-accept-tasks.plan.md`): все состояния одной задачи рисуются на ней одной без отдельных экранов. Пропсы: `kind` (вид работы), `title` (имя круга), `initial` и `color` плитки, плашка `statusLabel` с точкой (`tone`: `pending` | `active` | `done` | `bad`), `text`, необязательная полоса `progress` (0..1), необязательный слот `children` (поле ввода состояния, например `SizeField`) и слот `actions` (кнопки состояния в подвале — главные `<Button variant="colored">` в цвете `color`). Для списка задач на «Принять круг» под `<Label>Задачи</Label>`, в любом числе вертикально; не замена пунктам меню. Сниппеты `children`/`actions` передаются прямыми потомками `<AcceptTaskCard>` (не внутри `{#if}` внутри тега — иначе Svelte складывает их в `children` и карточка их не увидит); ветвление по состоянию делать вокруг самого `<AcceptTaskCard>`.

`PayTermPicker` — срок подписки в панели (**#e10-12**, **#e10-15** и окно включения подписки): одной группой чипы «30 дней», «3 месяца», «Год», «Своё…» (поле дней), «Бессрочно»; `noneLabel` добавляет «Не давать». Привязки `days`, `custom`, `customDays`, `unlimited`, `none`.

`CirclePlace` — «Место» круга (**#e6-15**, **#e6-18**): подпись, шкала и «776 МБ из 1,0 ГБ» (без квоты — «· ограничение не задано», круг полон — «· писать в круг больше нельзя»); `usedBytes`, `quotaBytes`. Одно и то же на «Архиве и очистке» и на «Попросить место».

`SpaceNote` — полоса «места нет» наверху экрана (**#e4-25**, C42): `notice` из `spaceNotice()` (`$lib/circles/space`) — две строки, у владельца вторая — ссылка на «Архив и очистку». Ставит экран правки записи в круге без места; внизу ленты та же полоса — `CircleLayout notice` (**#e3-10**).

`UpdateBar` — полоса обновления оболочки (окно Настольного — план 63; Мастерская — A25, кадры 10г–10е): `head` (готовая строка «Вышла версия 0.5.5» / «Вышла Мастерская 0.5.0»), `bad` и `error` (отказ подписи и текст отказа), `busy`, `done`/`total` (ход скачивания — `Meter` под заголовком, на кнопке «Скачиваем 46 %…»), `attestation` («Что нового»), `blocked` и `hint` (занятость других операций), `onapply`/`onhide`/`onreleases`, `onattest` («Проверить сборку» — необязательная ссылка на страницу удостоверений; передаёт Мастерская, окно Настольного её не показывает). Место полосы, фон и мерки кнопки задаёт оболочка классом (`desk-update-inner` у окна, `selfbar` у Мастерской). Пришла на смену `workshop/SelfBar` (кадр 10а) — одна на оба окна. Кадр 10ж (ход скачивания в Мастерской) принят владельцем 27.11; полоса вынесена в общий компонент по его слову 27.11 ([протокол](../testing/update-bar-shared-2026-11-27/README.md)).

### `forms/`

**Label**, **Input**, **FieldDisplay**, **TextArea**, ScreenTitle, Hint, **Button**, **Chip**, ChipGroup, Switch, ColorSwatches, CodeBox, InviteCard, **RequisitesCard**, **SearchField**, DangerZone (опц. `class`, `style`), Meter, PeopleStrip, **MentionPicker**, AddPhotoButton, DangerNote, VolumeChart, **IconButton**, **TextButton**, **EditWindowPicker**, **IdentityForm**, **NumberField**, **SizeField**, **DateRow**, **DateRange**, **DayPicker**, **FilePicker**, **QrScanner**, **GenderPicker**, **CommentMediaEdit**

Интерактивные примитивы (фаза 1–4):

| Компонент | Корень | Обязательные props | Поведение |
|-----------|--------|-------------------|-----------|
| `Button` | `<button class="btn">` | `onclick` | `variant`, `disabled`/`loading` → класс `.off`; при `loading` текст `loadingLabel` (по умолчанию `…`) внутри кнопки, `aria-busy` |
| `Chip` | `<button class="chip">` или `<span>` | — | с `onclick` — кнопка, `aria-pressed={selected}`; опц. `color` — цветная метка перед текстом, например цвет круга в «положить ещё» |
| `IconButton` | `<button class="ib">` | `name`, `label`, `onclick` | рендер только при `onclick`; опц. pointer-события (длинное нажатие FAB); `pressed` — переключатель: `true` в цвете круга, `false` приглушён (`.ib.off`), с `aria-pressed` |
| `TextButton` | `<button>` | `onclick` | `variant`: `link` (`.under`), `admin` (`.act` в `.chk`), `adminBox` (`.inp`), `bar` (`.t`), `barAction` (`.rt`/`.rt.on`) |
| `AddPhotoButton` | `button.addph` | `onclick`, опц. `class` | без `previewUrl` — плюс; с `previewUrl` — `.addph.preview`, cover-фон, `aria-label` «сменить фото» (**#e1-4**); `class` — метка места: `.ident-photo` в `IdentityForm`, только он получает форму аватаров A16 |

`CodeBox` — шесть клеток `.codebox`; без `bind:value` — display (`digits` / `active`, каталог). С `bind:value` — прозрачный `input.code-input` поверх (**.code-wrap**), `inputmode="numeric"`, `autocomplete="one-time-code"`, обрезка до `length`; опц. `bind:el`, `autofocus` (**#e1-3**).

`DangerZone` пояснение под действием — children (**#e6-29**, **#e6-28**): чем действие грозит или что сделать сначала; с `disabled` блок погашен.

`DangerNote` — красная зона «Необратимо»: пояснение — children; с `title` — заголовок действия («Удалить с сервера») и snippet `action` с кнопкой под текстом (`.danger.titled`).

`EditWindowPicker` — «Окно правок» (**#e2-14**, **#e6-2**): шесть чипов в два ряда и при «Своё…» поле часов; `value`, `bind:customHours`, `onpick(key)`, опц. `oncustomchange` — настройки круга сохраняют сразу. Подсказку о сдвиге часов экран ставит сам.

`GenderPicker` — «Пол» для строк журнала (**#e1-4**, **#e6-12**; план 46, A5): чипы «Мужской» / «Женский», `bind:value` (`''` \| `'m'` \| `'f'`), повторное касание снимает выбор. Стоит в `IdentityForm` и в «Кто вы в этом круге».

`QrScanner` — видоискатель QR (**#e2-8**): задняя камера, кадр раз в 250 мс; `onread(text)` → `true` — хватит (камера гаснет), `false` — ждать следующий; `onerror(message)` — камеры нет или её не дали. Камера гаснет и при уходе с экрана.

`CommentMediaEdit` — вложения комментария при правке (4.19, C53): `items` (`{key, url?, name}[]`) — те же плитки `.cpend` с крестиком, что в `.cstrip` под строкой ввода, в `.cstrip.cstrip-edit` (без черты и фона, с переносом); `onremove(i)`; `onadd` — плитка «+» `.cpend-add`, нет — места больше нет. Выбор файлов держит экран (`FilePicker`).

`FilePicker` — скрытый выбор файлов, который открывает своя кнопка: `accept`, `multiple`, `capture`, `onfiles(files)`; экран держит его через `bind:this` и зовёт `open()`. Поле сбрасывается само — тот же файл можно выбрать снова. Опциональный `preservePhotoLocation` (по умолчанию `false`) связывает выбор фотографии записи с Android-доступом к исходным геоданным; `onerror(error)` передаёт ошибку существующей подсказке экрана. Без нативной возможности остаётся обычный выбор браузера. `CommentBar` и `CircleLayout` передают этот флаг и обработчик от ленты к её выбору фото. Оформление не меняется. Сырые `<input type="file" hidden>` на экранах не ставить.

`DateRange` — период «с — по» двумя полями даты поровну (**#e2-19**, поиск в круге): `bind:from`, `bind:to`; подписи «с»/«по» внутри полей, своя стрелка вместо нативной.
`DayPicker` — свой выбор дня (план 80, шаг 5а; план 81): сетка 7×N по неделям месяца (без пустых недель), навигация по месяцам, выбор одной даты; открывается в `Dialog` поверх `Scrim`; `bind:value` (`2026-10-01`), `label`, `min`/`max`, `ondismiss`/`onpick`. Используется внутри `DateRow` и `DateRange`; нативный `<input type="date">` больше не применяется в этих компонентах.

`DateRow` — строка, которая открывает системный выбор дня (**#e4-2** «Отнести к дате»): `bind:value` (`2026-10-01`), `title`, `subtitle`, `icon`, `style`. Поле даты скрыто под строкой (`.date-pick`), выбор открывается у неё; без `showPicker` — по клику.

`NumberField` — число «Своё…» с единицей справа: `Input` 72 px и подпись `.hint` в `.rowin` (окно правок, кэш, квота, люди и дни приглашения). `bind:value` (число), `min`, `max`, `unit` («часов», «ГБ, до 100»), опц. `onchange` — подтверждение поля. Строки админки с подписью слева — `AdminField`.

`SizeField` — размер места «Своё…»: число и единица чипами «МБ / ГБ» (2026-10-17, владелец: «просить и ставить мегабайты»). `bind:bytes` — байты, 0 пока число не задано; значение снаружи (загрузка, другой круг) поле перечитывает. Опц. `admin` — поле панели (`Input admin`, в строку с чипами), `onchange` — число или единицу поменяли. «Попросить место» (6.18), квота круга по умолчанию и квота круга в панели. Потолок сервера — в ГБ, `Input` с подписью.

`IdentityForm` — «Как вас зовут в этом круге?» (**#e1-4**) у вступающего и у создателя круга: заголовок, `AddPhotoButton` + кадрирование `AvatarCrop`, «Имя», первая запись с «необязательно». `color`, `bind:name`, `bind:firstPost`, `bind:avatar` (откадрированное фото; загружает экран — `setIdentityAvatar` из `$lib/circles/settings`), опц. `postLabel` / `postPlaceholder` (дневник), `onerror`. Кнопку и ошибку ставит экран.

`RequisitesCard` — платёжные реквизиты в `div.req` (**#e10-1** / **#e10-2** / **#e10-6** / **#e10-8**): проп `text` или snippet `children`; стили в `ui.css`, не кликабельна.

`MentionPicker` — оболочка `div.men-pick` для списка `@` (**#e4-2**, **#e4-4**): snippet `children` (`MemberRow` с экрана). Базовые стили `.men-pick` в `ui.css`; в полосе комментария — `.comp-wrap .men-pick` (отступы, `max-height`). Фильтрация — в `CommentBar` / compose, не в компоненте.

Формы (фаза 5):

| Компонент | Корень | Поведение |
|-----------|--------|-----------|
| `Label` | `<div class="lab">` | подпись поля |
| `Input` | `<input class="fld">` или `.inp` | `admin`, `active`, `gray`, `bind:value`. `gray` — `.fld.gr` (`--faint`); не для живого ввода, который надо прочитать |
| `FieldDisplay` | `<div class="fld">` или `.inp` | статика (бывший `Field`); `admin` → `.inp` (9.2 URL инвайта) |
| `TextArea` | `<textarea class="ta">`, `.fld`, `.compose-text` или `.inp` | `variant`: `area` \| `field` \| `compose` \| `comment`, `bind:value`; `compose` — зеркало + `.men` для `@имя` |
| `SearchField` | `.sfield` + `<input type="search">` | иконка, `bind:value`; поиск и фильтры |
| `VolumeChart` | `.chart` + SVG | `volume`, `cutoffLabel`, `bind:cutoffX`, `oncutoff(index)`; при `oncutoff` — `role="slider"`, Tab, стрелки ±месяц, PageUp/PageDown ±год, Home/End (UI-4); без него — `aria-hidden` |

Guard: `npm run check:ui` — экран = существующие `$ui` + `$lib/layouts` (не Bits UI, не одноразовый `.svelte` у маршрута, в `routes/` только `+page`/`+layout`/`+error`); новый файл в библиотеке — только по открытому плану «пробел Wynd UI»; в `web/src` запрещён импорт `$lib/components` (использовать `$ui`); в `routes/` запрещены `role="button"`, сырой `class="btn"`, сырой `class="lab"`, `<input class="fld">`, `<textarea class="fld|ta">`, сырой `<button class="row2|one|cm|…">`, сырой `<div class="row2">`, сырой `class="compose-text"` (prod-маршруты, не `/dev`). Классы сторож читает по разметке (скрипт и стили вырезаны), из открывающего тега целиком: слова `class="…"` в любом месте, строковые литералы в `class={…}`, в интерполяциях значения и внутри `${…}` шаблонных строк, директивы `class:x` (`markupElements`, `RAW_CLASS_RULES`; GUARD-1). Динамический импорт `.svelte` (`import(…)`, `import.meta.glob`) и `<svelte:component>` в экранах сторож отклоняет: компонент из переменной обошёл бы проверку импортов (GUARD-4). Структурные классы шапки — у одного хозяина (`chrome-guard.mjs`, C140): `cbar` только в `chrome/` и `layouts/`, `compose-top` — в `ComposeHeader`, `appbar` — в `AppBar`, `idn`/`idn-t`/`bar-act` — в `CircleBar`, `top-back` — в `FormLayout`; копия шапки в чужом компоненте роняет `check:ui`.

Свои `<style>` есть у четырёх экранов: корневые `+layout`/`+page` и два `admin/pay/**` (`requests/[id]`, `subscription`). Они перечислены в `STYLE_BLOCK_SCREENS`; `<style>` в любом другом боевом экране сторож отклоняет, а строку экрана, где `<style>` убрали, просит вычеркнуть — список ходит только вниз (GUARD-3).

**Классы на `<button>`.** Браузерные умолчания снимает один сброс `:where(button)` в начале `ui.css` (нулевая весомость), поэтому любой `.X` ложится на кнопку как на `div` — зеркал `button.X` нет (с 0.7.3).

Нативный `<button>` не растягивается как `div`: `.btn` сам задаёт `display:block` и `width: calc(100% - 32px)` (поля 16+16, как `input.fld`); в `.rowin` / `.chk` — `width:auto`. Текстовые (`act`, `t`, `rt`, `under`) — padding:0 намеренно. Какие классы можно вешать на `<button>` в `$ui` — `BUTTON_LAYOUT_CLASSES` / `BUTTON_TEXT_CLASSES` в `web/scripts/ui-guard.mjs`; новый класс вне списков роняет `npm run check:ui`.

### `data/`

SectionLabel, Avatar, EventDivider, **FeedDayPromptCard**, CircleRow, PostCard, **ReactionBar**, **CommentPreview**, **CommentRow**, **ReactionListRow**, **SettingsRow**, MemberRow, SearchGroupHeader, **SearchResultRow**, **ServerRow**, **ServerPlate**, FoldHeader, **GroupFoldCard**, AttachmentRow, PhotoPlaceholder, PhotoGrid, **MediaTile**, **HintBanner**, **MapBadge**, **MapPostSheet**, MonthLabel, DayCard, DayGrid, DayHeader, EntryDateMark, ArchiveBanner, **PayStreetBanner**, **MentionText**, **AttachmentList**, **QrCode**, **InviteLinkCard**, **EmptyState**, **PullRefresh**, **FeedEnd**, **ResponseEntry**, **PostRef**, **PostByline**, **BylineParts**, **PeekMemberList**, **AboutFooter**, **CirclePlace**, **PayTermPicker**, **PushInstallBlock**, **CollapsibleRows**, **AcceptTaskCard**

`CollapsibleRows` — раскрывающийся блок строк под нажимаемой строкой («Серверы»: карточка сервера и её пункты; план 82, шаг 2): `open` и children. Слайд по высоте `grid-template-rows 0fr → 1fr` за `--anim-dur`/`--anim-ease`; строки остаются в DOM (иначе анимировать нечем), `prefers-reduced-motion` гасит переход.

`PushInstallBlock` — установка Wynd Push из приложения (план 76, этап B; кадры `docs/testing/push-stage-b-install-2026-12-06`): `state` `install` \| `download` \| `verify` \| `permission` \| `incomplete` \| `cancelled` \| `noNetwork` \| `noRelease` \| `badFile` \| `installer`, `version` и `percent` для скачивания; `onInstall` / `onRetry` / `onSettings`, `githubHref` — настоящая ссылка на выпуски (в WebView жест открывает браузер). Скачивание с полосой `Meter` и процентами, кнопки компактные справа, как у баннера уведомлений. `incomplete` — §63: вернулись из системного установщика, пакет не появился; «Установка не завершилась. Можно повторить.» (согласовано 07.12).

`PayStreetBanner` — баннеры оплаты на улочке (`/circles`, кадр **#e10-5**): `variant` `donate` \| `reminder` \| `pending`. Donate — `text`, `onclick` (help), опционально `dismissible` / `ondismiss`. Reminder — `expiresAtLabel`, `reminderDaysLeft`, `onclick` (extend). Pending — `pendingAtLabel`, опционально `expiresAtLabel`; без корневой кнопки. Стили `.pay-banner*` в `ui.css`; кликабельные зоны — `button.pay-banner-main`, `button.pay-reminder`.

`NewsBanner` — баннер «Что нового?» на улочке (кадр **#e7-7**), тем же видом, что donate у `PayStreetBanner`: `version` (минорная, «0.26»), `onclick` — к странице, `ondismiss` — крестик. Для обновления Android принимает опциональные `title` / `text`; прежние значения и компоновка по умолчанию сохранены, новый компонент не создаётся (план 50; отдельная визуальная приёмка Android ещё требуется). `NewsBlock` — одна версия на странице «Что нового» (**#e7-8**): `version`, `day` («8 октября»), `items` — строки списком. Текст — `$lib/news/notes.ts`, отметка «видел» — `$lib/news/seen.ts` (localStorage).

`MentionText` — текст записи или комментария (`body`): `@имя` цветом круга, переносы и пустые строки как написаны (`white-space: pre-wrap` на `.mention-text`).

`AttachmentList` — вложения записи, не фото и не видео (**#e4-29**, **#e4-6**, **#e4-7**): звуки подряд — одна рамка `.att-group` со строками `grouped`, одиночный звук — `AttachmentRow audio`, файл — строка «скачать». `items`, `origin`, `circleId`, `circleName`, `color`, `postId`, `coverUrls` (обложки звуков по blob id).
`VoiceRow` — голосовое в записи (**#e4-16**): круглая кнопка цвета круга, `VoiceWave` и длительность; играет через общий плеер и полосу 4.9. `origin`, `blobId`, `peaks`, `durationMs`, `meta`. Без волны (старое) — ровная линия.
`VoiceWave` — волна голосового (**#e4-12**, **#e4-13**, **#e4-16**): столбики уровней 0–100, прослушанное — цветом круга. `peaks`, `progress` (0–1). В карточках `fill` распределяет столбики на всю ширину волны. У коротких записей повторяет уровни до 48 столбиков, у старых записей без уровней рисует ровную линию.
`Thread` — нить комментариев под записью (**#e4-17**): `div.thread` — черта над первым комментарием, запас снизу под полосу. `children`.
`MapPane` — поле «Карты» (**#e5-6**): `div.map-wrap`, колонка во всю высоту под шапкой круга. `children`.
`ThumbStrip` — ряд выбранных снимков и вложений на новой записи (**#e4-2**): `div.thumbs`, плюс в конце. `children`.

`PeekMemberList` — «Кто уже здесь» до входа (**#e1-4**): `members` из приглашения или заявки; строки `MemberRow`, цвета по порядку.

`AboutFooter` — подвал «Wynd x.y · AGPL-3.0 · исходный код · лицензии» (настройки приложения, панель): `wrap` — ссылки второй строкой, `class` — отступ. Адрес исходников экран загружает сам (`loadSourceUrl`). В Android и Настольном после версии интерфейса стоит сегмент версии оболочки — «приложение 0.1.27» / «приложение 0.5.28» (15.12): Android берёт `androidUpdate.version` из моста, Настольный — `desktopVersion()` (`$lib/desktop/version.svelte`); до ответа моста и в браузере/PWA сегмента нет. Строка версии оболочки не нажимается и без шеврона ([протокол](../testing/footer-version-2026-12-15/README.md)).

`PostByline` — левая часть шапки карточки записи, для snippet `author` у `PostCard`: аватар (`initial`, `color`, `src`), `name`, `time`, опц. `icon` перед временем (часы у записи в очереди), опц. `day` — день записи строкой под временем (экран записи, где справа правка и обложка). `time` — всегда когда внесли (`formatPostTime`), день записи — отдельно значком календаря (C49). Справа в шапке ленты — `EntryDateMark` (`label`, `icon`: `day` — к какому дню). `BylineParts` — «Аня · 20 октября, 17:37 · [календарь] 28 сентября» одной строкой (`parts` из `postBylineParts` / `lightboxCaption`): шапка альбома (`subtitle` у `CircleLayout` и `CircleBar` принимает snippet), подпись `Lightbox` (`caption` — тоже), время в `MapPostSheet` (опц. `day`).

`CommentPreview` — комментарии под карточкой в ленте (`button.cm`): `first` (с временем `time`), `more` («ещё N»), `onclick`; `children` — своё содержимое (кадры /dev).

`ResponseEntry` — строка «Откликов» (**#e3-18**): ссылка туда, где отклик живёт (`href`, `onopen`), внутри `CommentRow bare`; `initial`, `name`, `color`, `src`, `emoji` (знак реакции), `label` («комментарий · 14:02»), под словами — children (текст, `PostRef`). Между строками — черта.

`PostRef` — рамка «к чему это» под откликом: `author` (жирным), `date`, `excerpt`, `cover` (место под обложку сразу) и `coverUrl`. Может заменить шапку `MapPostSheet` / `SearchResultRow` (план 47, 3.1).

`FeedEnd` — низ ленты круга (**#e3-1**): знак и откуда лента видна. `since` — человек видит круг не с начала («Вы здесь с…», «что было раньше — не ваше», знак в цвете круга); без него — «Здесь начинается круг», знак приглушён. `started` — дата начала круга (при `since` — с годом). Даты — готовыми строками.

`PullRefresh` — полоса «потянуть, чтобы обновить» (3.5): знак дорисовывается с жестом и держится, пока идёт обновление; проп `pull` (состояние). Жест ведёт контроллер `PullRefresh` из `$lib/gestures/pullRefresh.svelte` (`new PullRefresh(scrollTop, refresh)`, обработчики `start` / `move` / `end` на прокручиваемом списке, `destroy()` при уходе). Полоса — над списком; список — `.feed` (`overscroll-behavior: contain`, иначе браузер показывает своё обновление).

`EmptyState` — экран или вкладка без содержимого: заголовок по центру, пояснение (children), кнопки (snippet `actions`). `place` — отступы по кадрам: `screen` (экран-состояние, 48 px, поля пояснения 10/30), `list` (пустая улочка **#e2-6**, 24 px), `tab` (пустая вкладка **#e3-19**, заголовок посередине, 8/34), `feed` (пустая лента **#e3-1** со знаком, 8/34, кнопка с полями 60 px).

`QrCode` — QR-код ссылки в рамке `.qr` (**#e6-12**, **#e6-10**, админка «Доступ»): `value` (пусто — ничего), `size` `md` (168 px) \| `sm` (150 px), `class`. SVG строит сам из `qrcode`; `{@html}` в экранах запрещён сторожем.

`InviteLinkCard` — ссылка-приглашение целиком (`FieldDisplay.invite-url`) и «Поделиться / Скопировать» (**#e6-12**, **#e6-10**): `url`, `shared` / `copied` (подписи «Отправлено» / «Скопировано»), `onshare`, `oncopy`. В листе — те же поля экрана, что у ссылки; лист ставится в `footer` макета, чтобы кнопкам достался цвет круга. QR над ней экран ставит сам.

`CommentMedia` — вложения комментария (`div.cmedia`, 4.20–4.22): `items` (`CommentMediaItem[]` из `commentMediaItems` в `present.ts`) — до трёх плиток `.ctile` и «+N», голосовое (`VoiceRow`), файл строкой `.crow`; `onphoto(index)`, `onfile(item)`, `audio` (для полосы плеера); `inert` — только вид, без нажатий (строка-ссылка «Откликов», реплика в очереди). Один компонент в нити, в превью под записью и в «Откликах».

`CommentBar` — к полю комментария (4.20): `onfiles` — значок «Файл» рядом с «Фото», `photoAccept`, `pending` (`{key, url?, name}[]`) — полоска выбранного `.cstrip` над полем с крестиком `onremovepending(i)`; с вложением кнопка «Отправить» активна и без слов; `onvoice` без `onvideo` — «Запись» сразу пишет голос, без выбора. Ctrl+Enter (Cmd+Enter) в поле отправляет, как кнопка (`ctrlEnterSubmit` из `$lib/a11y/enter.ts`); обычный Enter — перенос строки. `CommentPreview` — слот `media`: вложения последней реплики; рамка `.cm` тогда `div`, строки — кнопки `.cm-line`.

`CommentRow` — строка треда (`div.cmt`, опц. `.q`): аватар, `name`, snippet `time`, snippet `children` (текст / правка); `onedit` / `ondelete` → `.acts` (**#e4-17**–**#e4-19**). Колонка `.acts` в треде стоит всегда — текст одной ширины у своих и чужих; `bare` — без неё (строка-ссылка, `ResponseEntry`). Не путать с `CommentPreview` (`button.cm` в ленте).

`FeedDayCard` — открытка дня в ленте (`button.dayc`, 3.20–3.23): `date`, `title?` (нет — на его месте дата), `hasCover` / `coverUrl` / `video`, `caption`, `onclick` (открывает день). Подложка — `--ct`, в тёмной теме `#3A2E29`; стили `.dayc` — в `ui.css`.

`FeedEventCard` — карточка события смены идентичности (82, `div.idc` + `button.idc-av`): `kind` (`identity.renamed` \| `identity.avatar_set` \| `identity.avatar_cleared` \| `circle.renamed`), `text` (summary), `time?`, `initial`, `color`, `avatarUrl?`, `onavatarclick?`, `strikethrough?` (прежнее имя/название, которое перечёркивается). Фото крупнее — через `Lightbox` на клик по аватару; карточка сама не кликабельна. Кикеры: «Новая фотография», «Фотография убрана», «Новое имя», «Переименование круга». Стили `.idc` — в `ui.css`.

`FeedDayPromptCard` — служебная карточка в ленте (`div.post.day-prompt`): `title`, snippet текста, `primaryLabel` / `secondaryLabel`, `onprimary` / `onsecondary` (`Button` в `.rowin`). Стили `.day-prompt` и раскладка ленты (`.feed`, `.ptr`, `.empty`, `.feed-end`) — в `ui.css`.

`SearchResultRow` — строка найденного (**#e2-19**): `author`, `time`, превью — либо snippet `preview`, либо по `kind` (`post` / `comment` — «· комментарий» / `day` — «день») из `snippet` с найденными словами `query` жирным (`highlightParts` из `$lib/journal/search`); миниатюра `thumb` / `thumbUrl` / `thumbVariant`.

`MapBadge` / `MapPostSheet` — вкладка «Карта» круга: счётчик пинов (`.map-badge`) и нижняя плашка выбранной записи (`button.map-sheet`, thumb + автор + время + текст). Стили в [`map.css`](../../web/src/lib/styles/map.css); сброс кнопки — `button.map-sheet` в `ui.css`.

`HintBanner` — объявление над списком кругов без перехода: `title`, `text`, `ondismiss` (крестик). Вид — как у `NewsBanner` (классы `.pay-banner*`); первым — подсказка про браузер (7.7а).

`MediaTile` — фото/видео в ленте, сетке, альбоме, шапке поста и compose: `variant` `feed` \| `grid` \| `album` \| `headerMini` \| `compose`. `feed` — `div.pic` + `stopPropagation` при `onclick`; `grid` / `album` / `headerMini` / `compose` — `button`. Стили `.cell`, `.thumbs`, `.pic.sq.mini` в `ui.css`; счётчик сетки — `.g3 .cnt`. `kind="video"` — плитка рисует картинку кадра (`src`) и значок `.vid-mark` посередине; тега `<video>` в плитке нет ни в одном варианте, без `src` остаётся значок на заглушке (план 49). `durationMs` (`feed`, `grid`, `album`) — длительность ролика в правом нижнем углу, `formatDuration` (4.16а, C47); счётчик снимков встаёт с ней одной строкой — `.tile-br`. Нет — только значок. `Lightbox`: опционально `fixed`, `dotCount` / `dotIndex` / `onDotSelect` (snippet `dots` в приоритете).

Строки с опциональным `onclick`: корень `button.row2` / `button.r` или `div` (`SettingsRow`, `CircleRow`, `ServerRow`, `SearchResultRow`, `MemberRow`).

- `SettingsRow divided` (`top` \| `bottom` \| `both`) — черта над и/или под строкой, когда она стоит среди текста (не в списке строк). `DateRow` пробрасывает `divided` и `class`.
- `Meter` — полоса заполнения; `inline` — короткая полоска в строке таблицы (`.qbar`, квота круга в админке), `color` — свой цвет заполнения.
- `PhotoGrid album` — сетка альбома с полями 12 px по бокам и 16 снизу.
- `Avatar size="lg"` — 96 px по центру, буква 38 px («Кто вы в этом круге»).
- `SettingsRow` с snippet `control` — всегда `div.row2`, справа контрол (например `Switch`); `chevron`/`value` не рендерятся; title без `font-weight:600`.
- `Switch`: `bind:checked` — для формы с кнопкой «Сохранить»; `onchange(checked)` — когда нажатие сразу пишет на сервер: вызывается только от нажатия, не от смены `checked` извне (иначе обновление карточки перезаписало бы сервер старым значением).
- `PostCard` — `div.post`, клик через action; `DayCard` — `<button>` при `onclick`, иначе `div`. `FoldHeader` — `button.fold` при `onclick`, сворачивание через `expanded`. `DayHeader`: `ontitle` / `oncover` (`button.pic` при `oncover`).
- `CircleRow`: при `card` — оболочка `.circle-row-card`, `actionLabel` / опционально `actionLabel2` под строкой (`circle-row-action`). `GroupFoldCard` — та же оболочка для **группы** на улочке (**#e2-13**): `FoldHeader` + до двух `circle-row-action`; long-press и сворачивание — rest на `FoldHeader`, опционально `foldStyle`.

Лента (3.1 / 4.28 / 4.26):

| Компонент | Корень | Поведение |
|-----------|--------|-----------|
| `ReactionBar` | `.rx` + при открытии `.rxpick` | `groups` → `button.one` (эмодзи + имена); `showAdd` → `button.add` (круг 24 px с плюсом); `pickerOpen` → `button.rcho` (эмодзи 21 px; `selectedKey` → `.on`); колбэки `onopenList` / `onadd` / `onpick`. Знак — готовый эмодзи; группировка, плюс, `?reactions=` — на маршруте (ниже). |
| `CommentPreview` | `button.cm` | Сосед `PostCard`, не внутри `.post` (слот `comments` у карточки — другое, напр. ошибка очереди). Контент — snippet. |
| `ReactionListRow` | `div.row2` | Оверлей 4.28: Avatar + имя + эмодзи. Без `onclick`. Не расширять `MemberRow`: справа знак реакции, не subtitle/меню. |

`ReactionBar` получает знак готовым: `reactionEmoji` и `REACTION_OPTIONS` живут в `$lib`, не в `$ui`. Ночная тема: `.ph.dark .rx .one` — подложка `#3A2E29`.

### `overlays/`

`Fab` — кружок `.fab` в `.fab-wrap`; опц. `menuOpen` + `items[]` — карточка `.fab-menu` над плюсом (**#e2-10**), `role="menu"`: при открытии фокус на первом пункте, стрелки по кругу, Escape → `onclose` (UI-3; `ShellLayout` — `onfabmenuclose`). `ShellLayout` прокидывает `fabMenuOpen` / `fabMenuItems`; snippet `fab` — только содержимое кружка. Fab, CommentBar (`oncompose` — фото и шеврон; пустое поле на таче ведёт на compose, на ПК с мышью только фокус; без `oncompose` — полоса комментария; `onvoice` / `onvideo` — пустое поле ставит «Запись» с выбором голос / видео, диктофон прямо в полосе, 4.10–4.13; `status` — строка над полосой), Scrim (`button.scrim`), Sheet, Dialog, PushBanner, Lightbox (`.mid` — `role="region"`), AvatarCrop, **ConfirmDialog**, **ReactionsSheet**, **ContextMenu**
`VideoRecorder` — запись видео (**#e4-14**) и просмотр перед отправкой (**#e4-15**): камера во весь экран, смена камеры, касание — старт и стоп, предел 5 минут; «Переснять» / «Отправить». `onsend(file)`, `onclose`. Модален (`use:modal`): системная «Назад» закрывает.

`ContextMenu` — своё контекстное меню (план 80, шаг 1; принято 15.12): `items` (`id`, `label`, `danger`, `disabled`), `bind:open`, `x`/`y`, `onselect(id)`, опц. `ondismiss`. Позиция у края окна переворачивается, клавиатура — стрелки и Escape. Меню правки в полях ввода остаётся системным (решение 4).

`ConfirmDialog` — вопрос с двумя кнопками на `Scrim` + `Dialog` (`.dlgq`, `.rowin.ask`): `title`, `confirmLabel`, опц. `cancelLabel` («Отмена»), `loading`, `confirmDisabled` (действие не нажимается, пока не набрано имя — 7.16), `onconfirm`, `oncancel`, пояснение — children. Все подтверждения «удалить / исключить / передать / выйти» — на нём.

`ReactionsSheet` — лист «Кто отреагировал» (**#e4-28**) на `Scrim` + `Sheet`: `reactions`, `color`, `ondismiss`; строки — `ReactionListRow`.
`ProfileCard` — оверлейная карточка профиля участника на `Scrim` + `Sheet`: фото, имя, обложка, почта, дата вступления, число и дата последней записи; смена обложки своей через `AvatarCrop`; просмотр фото на весь экран через `Lightbox`. Открывается из ленты по клику на имя/фото автора (`PostByline` + `openProfile`).

`VideoDiag` и маршрут `album/diag` (временная диагностика видео для iPhone, план 46, C26) убраны 2026-10-23: причина найдена — пустая дорожка `<track>` у плеера.

**Модальность оверлеев (UI-1, UI-2).** `Dialog` и `Sheet` с `ondismiss`, `Lightbox` с `fixed` и `onclose` — `role="dialog"`, `aria-modal`, action `modal` из `$lib/a11y/modal`: фокус при открытии — на первый фокусируемый элемент, Tab по кругу внутри, фокус снаружи возвращается внутрь, Escape → `ondismiss`, при закрытии фокус — туда, где был. Оверлеи в стеке: клавиши слушает только верхний. Без `ondismiss` (каталог `/dev/ui`) оверлей статичен и ничего не перехватывает. Экран даёт оверлею имя через `label` — обычно его заголовок. `AvatarCrop` на том же action с `initialFocus: 'last'`: фокусируемы только кнопки панели, фокус при открытии и при возврате снаружи — на «Готово», Escape → «Отмена» (во время сохранения — ничего). (светлые токены на корне `.crop`, не следует `.ph.dark`)

`CircleLayout` — опц. `notice` (snippet): полоса на месте строки ввода, когда писать нельзя (3.10, 3.11) — `.write-note`; тексты — `$lib/circles/space.ts`. `DangerZone` — блок «Необратимо»; `disabled` гасит его и снимает нажатие: правило видно, действие недоступно (7.15).

### Плашка сервера

`ServerRow`: `name` — имя, `subtitle` — адрес, `detail` — необязательные сведения третьей строкой. Межстрочный шаг 20 px; длинный адрес переносится. При неизвестном имени адрес показывается один раз. `card` имеет одну ширину с действием и без. `variant="select"` — рабочий переход, `ok` — выбранный сервер в списке; закрытая регистрация не является предупреждением.

`ServerPlate` (план 85): плашка ответа сервера с резервом высоты — держит место под карточку `ServerRow`, чтобы поле ниже не прыгало. `state` `empty` \| `checking` \| `ready` \| `unavailable` \| `outdated`; `name`, `subtitle`, `detail`, `gdpr`, `top={0}` по умолчанию. Слот children — только для ошибок формы (не для состояния сервера). `aria-live="polite"`, `aria-busy` при проверке.`

`onremove` — отдельный крестик у неактивного источника интерфейса (планы 62 и 50),
`removeDisabled` блокирует его на время действия. Крестик — соседняя кнопка,
не вложенная в кнопку выбора; место под него и позиция повторяют принятую
адаптацию `232adff3`. Родитель открывает стандартный `ConfirmDialog` и не
передаёт `onremove` текущему источнику. Обычные строки сохраняют свою разметку.

`ReceivingServerPicker` — выбор принимающего сервера по утверждённому 7.20а (A23, план 57). `origin`, `onselect(session)` с ожиданием отзыва/проверки и `onback`. Использует `FormLayout`, `Hint`, `Label` и `ServerRow`: показывает свои серверы, доступное место и GDPR; выбранный отмечен `ok`. На время смены блокирует повторный выбор и возврат; ошибка не закрывает выбор. Родитель сохраняет ссылку или архив, отзывает конкретную просьбу и меняет сервер только после необходимых проверок.

`connection="checking" | "unavailable"` заменяет третью строку на «Проверяем связь…» / «Сервер не отвечает», сохраняя известные имя и адрес. `gdpr` ставит значок у имени только при подтверждённом `allow_name_erasure`; неизвестность не равна false. Сохранённые свойства с недоступного сервера не разрешают действие стирания имени: оно требует свежего подтверждения.

У входа, регистрации и добавления сервера третья строка — «Открыт для новых», «Только по приглашению» или «Регистрация закрыта». После входа — число кругов при выборе; квота, одобренное или свободное место при приёме круга. Версия остаётся в технических сведениях. Метаданные приглашения не требуют дополнительного запроса ради одинаковой подписи.

Макеты утверждены 2026-10-29: [единый лист плашек](../visual/server-cards.html), источник из Wynd UI — план 56, кадры в истории git. Выбор целевого сервера переноса/оживления с сохранением формы и отзывом запроса места — отдельная реализация A23 в плане 57; до рабочего выбора шеврон не показывается.

**Строки `row2` — на общей основе `Row`** (UI-5): `ServerRow`, `SettingsRow`, `MemberRow`, `SearchResultRow` — тонкие обёртки над `$ui/data/Row.svelte` (сниппеты `leading` / `main` / `trailing`; с `onclick` — `<button>`, без — `<div>`). Экраны зовут именные строки: их имена и параметры — словарь кадров, кадры не меняются. `CircleRow` (`.r`, другая форма) держит одно содержимое в сниппете вместо четырёх копий. Разметку всех пяти во всех вариантах сторожат слепки `rows.test.ts`, снятые с прежних компонентов. Новая строка `row2` — ещё одна обёртка над `Row`, не копия разметки.

### `admin/`

AdminNav (`ADMIN_NAV`: Проверка, Общие, Доступ, Люди, Хранилище, Сжатие, Оплата; кадры 9.1–9.3, 9.5, 9.7–9.8, 9.10–9.13 без «Оплата»), AdminSection, DataTable, StackBar, CheckRow, StatusIcon, CodeBlock (`lines[]`, `.hi` / `span.cmt`), InlineInput, **CheckRow** (`dotColor` — цветной квадратик вместо значка статуса), QuotaRequestRow (`Button` `.btn` / `.btn.gh` на «Дать» / «Отказать», не `.act`), **Panel**, **AdminField**, **SwitchRow**

`SwitchRow` — переключатель админки с заголовком и пояснением (кадры 9.x, 10.x): `bind:checked`, `title` (он же подпись `Switch` для чтения с экрана), пояснение — children, опц. `onchange` (только нажатие человеком), `disabled`, `end` — переключатель справа от текста (9.4). Переключатель на 2 px ниже верха строки, как на кадрах.

`Panel` — карточка админки `.panel` (рамка, фон карточки, скругление; отступ — служебным классом: `pad-12`, `pad-16`). `AdminField` — строка формы «подпись · поле · единица» (**#e9-***): `label`, `width` 88 \| 120 (короткие и длинные подписи, чтобы поля стояли столбцом), опц. `unit`, поле — children. Сетку мастера (`form-grid`) не заменяет.

### `workshop/`

Окно Мастерской (`cmd/wynd-workshop/frontend`, кадры [workshop.html](../visual/workshop.html); план 54). Клиенту не нужны. Общие правила раздела — `$lib/styles/workshop.css` (оттенки текста `.ins-dim` `.ins-strong` `.ins-mono` `.ins-note`, значок строки `.ins-mark`, блок команд `.ins-raw`, «✕» `.ins-x`, галочки `.ins-check`); его подключает только окно Мастерской. Цвета `--c` `--ok` `--warn` `--bad` задаёт контейнер окна `.ins`. Остальные стили — внутри компонентов. Живьём раздел виден не в `/dev/ui`, а на стенде окна `cmd/wynd-workshop/frontend/gallery.html` (`?scene=<имя>` — одна сцена; `?run` — снимок всех сцен и сверка с эталоном; `?run&save` — запомнить эталон).

`TitleBar` — своя полоса заголовка окна: `title`, `maximised`, `onminimise` / `ontoggle` / `onclose`. `WorkshopTabs` — вкладки под ней: `tabs` (`{ id, label }[]`), `bind:value`. `StepNav` — колонка шагов слева: `steps` (подписи), `index`, `bad`.

Для утверждённой компоновки «список и пульт» тот же `StepNav` принимает `servers` (`id`, `name`, `host`, `status`, `busy`), `selected`, `onselect`, `onadd`. `Notice profile` (`name`, `host`, `user`, `domain`, `status`, `state`) показывает постоянную шапку выбранного сервера; children — подключение и автоподключение. `Checkbox native` использует браузерный контрол принятого макета; `onchange(checked)` получает новое значение непосредственно из события. Обычные варианты этих компонентов сохраняются. `Select` (`value`, `options` из `{ value, label }`, `disabled`, `label`) — выбор способа входа меню Мастерской: кнопка с `aria-haspopup="listbox"`, варианты с `role="option"`, закрытие по Escape и щелчку мимо; системный `select` в форме не используется. Основа расширений: `workshop-servers.fragment.html`, кадры 1/7а/7в, `b827aff8`; приёмка внешнего вида реализации по настоящему снимку ещё впереди.

`Notice` — плашка `.ins-box`: `title` (жирная строка), `text` (пояснение), остальное — children; `tone` `bad` (отказ) или `note` (итог над заголовком экрана), `mono`, `alert` (`role="alert"`), `action` — кнопка справа для прежнего варианта. В утверждённом пульте 7а действие обновления стоит под пояснением в children через `FootBar`. `MarkRows` / `MarkRow` — строки «значок — текст — действие»: `mark` (пустая строка — без значка), `tone` `ok` · `note` · `block`, `dim` (шаг не начат), `action`; значок вровень с первой строкой текста. `StepList` — ход работы из `steps` (`{ id, title, status, note }`, как `StepState` Go): ✓ · ! · ··· · ○ (текущий этап — средние точки: обычное многоточие «…» стоит на базовой линии и читается ниже текста); опциональный `meter` показывает долю завершённых этапов существующим `Meter`, без оценки оставшегося времени. `FileRow` — файл во вкладке «Архивы»: `name`, `detail` или `error`, `action`.

`FootBar` — ряд кнопок внизу экрана; неброское действие справа — класс `ins-push` на нём. В правой панели Мастерской ряд одной высоты — как ряд кнопок (37 px): строка-ссылки колонтитул не понижает, линия над действиями стоит на одном месте на всех экранах (C146). `Checkbox` (`bind:checked`, `disabled`) и `Radio` (`bind:group`, `value`, `name`, `disabled`) — нарисованные, подпись — children, пояснение в ней — `<span class="ins-dim">`. `CopyLine` — строка для человека и «Скопировать»: `text`, `copied`, `oncopy`. `FieldLine` — поле и кнопка в ряд (children: `Input class="ins-grow"` и `Button`). `CommandLog` — что выполнялось на сервере: `text`. `RawSheet` — окно поверх «Что проверили» (кадр 2е): `parts` (`{ name, body, cause }[]`), `copied`, `oncopy`, `onclose`; Escape и щелчок мимо закрывают.

### Бренд

`Mark.svelte`, `Logo.svelte`, `Icon.svelte` + `web/static/icons.svg`

`Icon name="folder"` — контур папки для дерева каталогов Мастерской.

**`Loading.svelte`** — экран, пока грузится: знак Wynd по центру покачивается в цвете круга (`--c`, вне круга — `--faint`), появляется через 0,3 с, при `prefers-reduced-motion` неподвижен, для экранного чтеца — `role="status"` и «Загрузка…». Вместо строки «Загрузка…» на экранах: на весь экран — `<Loading />` (стартовая, список кругов, круг и его вкладки, разметка панели), внутри раздела панели — `<Loading compact />`. В широком окне из двух колонок `<Loading />` центрируется в своей панели (левой или правой), а не в окне. Кадра в макетах нет. Добавлен в 0.10.4 по прямой просьбе владельца, без плана-пробела.

---

## Тема круга

```css
.ph { --c: var(--terracotta); --ct: #F1E1DA; }
.ph.teal { --c: var(--teal); --ct: #DCE8E9; }
/* + .shell, .dark, .wide */
```

Токены: `web/src/lib/styles/tokens.css`, классы: `web/src/lib/styles/ui.css`.

---

## Вне scope

Не менять [screens.html](../visual/screens.html). Не собирать все 58 экранов в `routes/` — только prod-маршруты по [client-reference.md](client-reference.md).
