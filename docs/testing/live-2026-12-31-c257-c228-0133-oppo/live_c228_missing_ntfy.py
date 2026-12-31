import sys, time, json, re, os
from pathlib import Path
import xml.etree.ElementTree as ET
sys.path.insert(0, r'D:\tmp\wynd-0133-apk')
import devutil as d

OUT = Path(r'D:\tmp\wynd-0133-apk\c228_shots')
OUT.mkdir(parents=True, exist_ok=True)
d.set_out(str(OUT))

log = {'steps': []}
def record(name, data):
    log['steps'].append({'name': name, **data})
    (OUT / 'results.json').write_text(json.dumps(log, ensure_ascii=False, indent=2), encoding='utf-8')
    print('===', name, '===')
    for k, v in data.items():
        if k != 'all_texts':
            print(' ', k, ':', str(v)[:500])

def all_texts():
    return d.list_texts()

def tap_exact_any(label, exact=True):
    # Перебираем свежий дамп, находим текст/описание и тапаем
    n = d.find(label, exact=exact)
    if not n:
        return None
    d.adb('shell', 'input', 'tap', n['cx'], n['cy'], timeout=15)
    time.sleep(2.5)
    return (n['cx'], n['cy'])

def switch_bounds():
    for n in d.nodes(d.uixml()):
        if n['cls'].endswith('Switch') and n['clickable']:
            return (n['cx'], n['cy'])
    return None

def tap_switch():
    sb = switch_bounds()
    if not sb:
        raise RuntimeError('Switch not found on screen')
    d.adb('shell', 'input', 'tap', sb[0], sb[1], timeout=15)
    time.sleep(2)
    return sb

def wait_settled(timeout_s=22):
    start = time.time()
    last_texts = None
    stable = 0
    while time.time() - start < timeout_s:
        time.sleep(2)
        t = ' '.join(all_texts())
        if ('Создаём подписку' in t) or ('подтвердите адрес' in t.lower()) or d.find('ResolverActivity'):
            stable = 0
            last_texts = t
            continue
        if d.focus().startswith('u0 mixeme.wynd/') and t == last_texts:
            stable += 1
            if stable >= 2:
                return all_texts()
        else:
            stable = 0
        last_texts = t
    return all_texts()

def open_prod_notify():
    d.launch('mixeme.wynd')
    for _ in range(8):
        texts = all_texts()
        joined = ' '.join(texts)
        if 'Сервер уведомлений' in texts or 'Для получения пуш-уведомлений' in joined or 'Уведомления на этом телефоне' in texts and 'Уведомления' in texts[:3] and 'УВЕДОМЛЕНИЯ ПО УМОЛЧАНИЮ' not in texts:
            # проверим что это не экран «Приложение» (там есть УВЕДОМЛЕНИЯ ПО УМОЛЧАНИЮ)
            if 'УВЕДОМЛЕНИЯ ПО УМОЛЧАНИЮ' not in texts:
                return True
        if 'Уведомления на этом телефоне' in texts and 'УВЕДОМЛЕНИЯ ПО УМОЛЧАНИЮ' in texts:
            tap_exact_any('Уведомления на этом телефоне', exact=True)
            time.sleep(2)
        elif 'Приложение' in texts and 'Настройки' in texts:
            tap_exact_any('Приложение', exact=True)
            time.sleep(2)
        elif 'Ни одного круга' in texts or 'Настройки' in texts:
            if 'Серверы' not in joined and 'Настройки' in texts[:3]:
                # заголовок «Настройки» или шестерёнка
                d.adb('shell', 'input', 'tap', 663, 104)
                time.sleep(2)
            elif 'Серверы 1 сервер' in texts or any(t.startswith('Серверы') for t in texts):
                tap_exact_any('Приложение', exact=False)
                time.sleep(2)
            else:
                d.adb('shell', 'input', 'tap', 663, 104)
                time.sleep(2)
        else:
            d.sh('input', 'keyevent', 'KEYCODE_BACK')
            time.sleep(2)
    return False

def choose_in_chooser(target_label):
    # Ищем плитку в системном выборе (ResolverActivity или нативный лист)
    for i in range(10):
        f = d.focus()
        texts = all_texts()
        if target_label in texts:
            r = tap_exact_any(target_label, exact=True)
            print(f'chooser tap {target_label} at {r} (focus {f})')
            time.sleep(3)
            return True
        time.sleep(2)
    print('chooser label not found:', target_label, 'texts seen:', all_texts()[:30], 'focus:', d.focus())
    return False

def open_push_app_card():
    d.launch('mixeme.wynd.push')
    for _ in range(3):
        texts = all_texts()
        if 'Wynd' in texts:
            # Тапаем строку «Wynd» — ищем узел с текстом ровно «Wynd» в нижней части списка (cy > 400, если карточки есть)
            for n in d.nodes(d.uixml()):
                if n['text'].strip() == 'Wynd' and n['cy'] > 500:
                    d.adb('shell', 'input', 'tap', n['cx'], n['cy'])
                    time.sleep(2.5)
                    return True
            r = tap_exact_any('Wynd', exact=True)
            time.sleep(1.5)
            return bool(r)
        time.sleep(1.5)
    return False

def delete_prod_sub_from_push():
    ok = open_push_app_card()
    if not ok:
        print('Could not open Wynd card in Push')
        return False
    # Открылся лист приложения: найдём «Удалить из Wynd Push»
    for label in ['Удалить из Wynd Push']:
        r = tap_exact_any(label, exact=True)
        print('tap in push sheet:', label, r)
        if r:
            time.sleep(2)
            break
    # Диалог подтверждения — печатаем тексты для протокола и выбираем «Удалить»
    texts = all_texts()
    print('confirm dialog texts:', texts)
    d.shot('s48-01-delete-confirm-dialog.png')
    for n in d.nodes(d.uixml()):
        if n['text'].strip() == 'Удалить':
            # Ищем ближайший кликабельный элемент или просто тапаем по центру текста
            d.adb('shell', 'input', 'tap', n['cx'], n['cy'])
            time.sleep(4)
            break
    d.shot('s48-02-push-after-delete.png')
    return True

def restore_prod_push():
    # Восстановление через включение тумблера на экране уведомлений prod
    if not open_prod_notify():
        print('restore: could not open prod notify')
        return False
    texts = all_texts()
    joined = ' '.join(texts)
    if 'включено · Wynd Push' in texts or 'push.wynd.mixfed.ru' in texts and 'Сервер уведомлений' in texts:
        if 'push.wynd.mixfed.ru' in texts and 'включено · Wynd Push' in texts:
            print('restore: already enabled on Wynd Push')
            return True
    for attempt in range(3):
        if switch_bounds():
            tap_switch()
            time.sleep(2)
            # Если открылся chooser — выбираем точно Wynd Push (не (debug), если он есть)
            choose_in_chooser('Wynd Push')
            wait_settled(25)
            t = all_texts()
            print(f'restore attempt {attempt+1} texts:', t[:16])
            if 'включено · Wynd Push' in t or ('push.wynd.mixfed.ru' in t and 'Сервер уведомлений' in t):
                return True
            # Если выключено с подсказкой — попробуем ещё раз
        else:
            open_prod_notify()
    return False

try:
    d.wake()
    d.launch('mixeme.wynd')
    open_prod_notify()
    t0 = all_texts()
    d.shot('s48-00-baseline-notify-on-0133.png')
    record('baseline_notify', {'texts': t0, 'switch': switch_bounds()})

    # Шаг 1: удаляем подписку прода из Wynd Push (ровно как на 29.12) и перечитываем экран
    delete_prod_sub_from_push()
    d.launch('mixeme.wynd')
    open_prod_notify()
    # Уход HOME + возврат для visibilitychange + повторный заход на экран для чистоты
    d.sh('input', 'keyevent', 'KEYCODE_HOME')
    time.sleep(2)
    d.launch('mixernote' if False else 'mixeme.wynd')
    open_prod_notify()
    time.sleep(2)
    t_missing = all_texts()
    d.shot('s43-missing-sub-notify.png')
    record('missing_subscription_state', {
        'texts': t_missing,
        'has_wyndpush_missing_hint': any('В Wynd Push нет подписки на уведомления' in t for t in t_missing),
        'has_mute_only_lack_of_hint': not any('нет подписки' in t for t in t_missing) and 'Сервер уведомлений' not in t_missing,
        'switch': switch_bounds(),
    })

    # Шаг 2: возвращаем подписку prod на Wynd Push
    restored1 = restore_prod_push()
    t_rest1 = all_texts()
    d.shot('s44-restored-after-missing-test.png')
    record('restored_after_missing', {'restored': restored1, 'texts': t_rest1})

    # Проверяем окно Wynd Push после первого восстановления
    d.launch('mixeme.wyst'.replace('wyst','wynd.push'))
    time.sleep(2)
    push_t1 = all_texts()
    d.shot('s45-push-window-after-missing-restore.png')
    record('push_window_after_missing_restore', {'texts': push_t1, 'has_1_sub': any('1 подписка' in x for x in push_t1)})

    # Шаг 3: ветка чужого дистрибьютора ntfy (C228)
    open_prod_notify()
    # Выключим и включим через Switch -> в листе выберем ntfy
    tap_switch()
    t_after_off = all_texts()
    d.shot('c228-01-toggle-off-before-ntfy.png')
    record('off_before_ntfy', {'texts': t_after_off})
    # Если тумблер выключился, включаем и ловим chooser
    tap_switch()
    time.sleep(2)
    d.shot('c228-02-after-tap-on-for-ntfy.png')
    chose_ntfy = choose_in_chooser('ntfy')
    time.sleep(6)
    wait_settled(20)
    t_ntfy = all_texts()
    d.shot('c228-03-after-ntfy-choice.png')
    record('ntfy_branch', {
        'chose_ntfy': chose_ntfy,
        'focus': d.focus(),
        'texts': t_ntfy,
        'has_server_row': 'Сервер уведомлений' in t_ntfy,
        'has_unset_hint_wynd': any('Сервер уведомлений не выбран:' in t for t in t_ntfy),
        'has_missing_hint': any('нет подписки на уведомления' in t for t in t_ntfy),
        'has_google_intro': any('В этой версии приложения нет пуш-уведомлений' in t for t in t_ntfy),
        'switch': switch_bounds(),
    })

    # Шаг 4: возврат prod на Wynd Push
    # Если после выбора ntfy осталось включённое состояние, выключаем перед повторным включением Wynd Push
    t_now = all_texts()
    if any('включено' in x and 'Wynd Push' not in x for x in t_now) and switch_bounds():
        tap_switch()
        time.sleep(2)
    restored2 = restore_prod_push()
    open_prod_notify()
    t_final = all_texts()
    d.shot('c228-04-restored-wynd-push-notify.png')
    record('final_prod_notify_restored', {'restored': restored2, 'texts': t_final})

    d.launch('mixeme.wynd.push')
    time.sleep(2)
    push_tf = all_texts()
    d.shot('c228-05-final-wynd-push-window.png')
    record('final_push_window', {'texts': push_tf, 'has_1_sub': any('1 подписка' in x for x in push_tf)})

    d.launch('mixeme.wynd')
    time.sleep(2)
    d.shot('c228-06-final-prod-open.png')
except Exception as e:
    record('EXCEPTION', {'error': repr(e)})
    try:
        restore_prod_push()
    except Exception as e2:
        record('RESTORE_EXCEPTION', {'error': repr(e2)})
    raise
