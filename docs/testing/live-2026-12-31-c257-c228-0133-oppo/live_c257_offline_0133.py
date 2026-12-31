import sys, time, json
from pathlib import Path
from collections import Counter
sys.path.insert(0, r'D:\tmp\wynd-0133-apk')
import devutil as d

OUT = Path(r'D:\tmp\wynd-0133-apk\c257_shots')
OUT.mkdir(parents=True, exist_ok=True)
d.set_out(str(OUT))

res = {}

def texts():
    try:
        return d.list_texts()
    except Exception:
        return []

def wait_content(want_substrs, timeout_s=30):
    t0 = time.time()
    cur = []
    while time.time() - t0 < timeout_s:
        cur = texts()
        if cur and (not want_substrs or any(w in cur for w in want_substrs)):
            return cur
        time.sleep(2)
    return cur

def tap_once(label, exact=True):
    n = d.find(label, exact=exact)
    if not n:
        return False
    d.adb('shell', 'input', 'tap', n['cx'], n['cy'], timeout=15)
    time.sleep(2.5)
    return True

def tap_until(label, exact, markers, tries=5):
    for i in range(tries):
        cur = texts()
        if any(m in cur for m in markers):
            return True
        tap_once(label, exact=exact)
        time.sleep(1.5)
        cur = texts()
        if any(m in cur for m in markers):
            return True
    return False

# 0. Холодный перезапуск prod на корень (улица)
d.sh('am', 'force-stop', 'mixeme.wynd')
time.sleep(1.5)
d.adb('shell', 'monkey', '-p', 'mixeme.wynd', '-c', 'android.intent.category.LAUNCHER', '1')
t0 = wait_content(['Ни одного круга', 'Новый круг'], timeout_s=35)
res['initial_street_texts'] = t0[:12]
d.shot('c257-00-online-street.png')
print('initial street:', t0[:6])
assert 'Ни одного круга' in t0, 'expected street before offline test'

p_on = d.sh('ping', '-c', '1', '-W', '2', '1.1.1.1')
print('online ping ok:', bool(p_on))
wifi0 = d.sh('settings', 'get', 'global', 'wifi_on').strip()
mob0 = d.sh('settings', 'get', 'global', 'mobile_data').strip()
res['net_initial'] = [wifi0, mob0]

before_logs = Counter(d.logcat_tag('WyndAndroid'))
try:
    d.sh('svc', 'wifi', 'disable')
    d.sh('svc', 'data', 'disable')
    time.sleep(4)
    w_off = d.sh('settings', 'get', 'global', 'wifi_on').strip()
    m_off = d.sh('settings', 'get', 'global', 'mobile_data').strip()
    res['net_offline'] = [w_off, m_off]
    ping_off_failed = False
    try:
        out_p = d.sh('ping', '-c', '1', '-W', '2', '1.1.1.1', timeout=8)
        ping_off_failed = ('0 received' in out_p or '100% packet loss' in out_p)
    except Exception:
        ping_off_failed = True
    res['offline_ping_failed'] = ping_off_failed
    print('offline net:', w_off, m_off, 'ping failed:', ping_off_failed)
    assert w_off == '0' and m_off == '0' and ping_off_failed, 'Network is NOT physically off!'

    # Офлайн-маршруты: улица -> Настройки (/settings) -> Приложение (/settings/app) -> Уведомления (/settings/app/notify)
    ok_set = tap_until('Настройки', True, ['Серверы 1 сервер'], tries=4)
    t_set = texts()
    d.shot('c257-01-offline-settings.png')
    res['offline_settings'] = {'ok': ok_set and ('Серверы 1 сервер' in t_set or any(x.startswith('Серверы') for x in t_set)), 'texts': t_set[:16]}
    print('offline /settings ok:', res['offline_settings']['ok'])

    ok_app = tap_until('Приложение', False, ['УВЕДОМЛЕНИЯ ПО УМОЛЧАНИЮ'], tries=4)
    t_app = texts()
    d.shot('c257-02-offline-settings-app.png')
    res['offline_app'] = {'ok': ok_app and 'УВЕДОМЛЕНИЯ ПО УМОЛЧАНИЮ' in t_app and 'Уведомления на этом телефоне' in t_app, 'texts': t_app[:16]}
    print('offline /settings/app ok:', res['offline_app']['ok'])

    ok_ntf = tap_until('Уведомления на этом телефоне', True, ['Сервер уведомлений', 'push.wynd.mixfed.ru'], tries=5)
    # в OFF-ветке после любых шагов может быть «В этой версии приложения» — добавим маркер проверки ниже
    t_ntf = texts()
    if not ok_ntf and 'В этой версии приложения' in ' '.join(t_ntf):
        ok_ntf = True
    d.shot('c257-03-offline-settings-app-notify.png')
    res['offline_notify'] = {'ok': ok_ntf and 'Уведомления' in t_ntf[:3], 'texts': t_ntf[:18]}
    print('offline /settings/app/notify ok:', res['offline_notify']['ok'], t_ntf[:10])

    # Холодный старт с нуля без сети: полная загрузка главного документа только из APK
    log_before_cold = Counter(d.logcat_tag('WyndAndroid'))
    d.sh('am', 'force-stop', 'mixeme.wynd')
    time.sleep(1.5)
    d.adb('shell', 'monkey', '-p', 'mixeme.wynd', '-c', 'android.intent.category.LAUNCHER', '1')
    cold_texts = wait_content(['Ни одного круга', 'Новый круг'], timeout_s=35)
    d.shot('c257-03b-offline-cold-start-street.png')
    cold_logs = [l for l in (Counter(d.logcat_tag('WyndAndroid')) - log_before_cold).elements() if 'main frame' in l or 'Selected interface loaded' in l or 'intercept' in l]
    res['offline_cold_start'] = {'texts': cold_texts[:12], 'street_ok': 'Ни одного круга' in cold_texts, 'logs': cold_logs}
    print('offline cold start street_ok:', res['offline_cold_start']['street_ok'])
    for l in cold_logs:
        print('  cold log:', l)
finally:
    d.sh('svc', 'wifi', 'enable')
    d.sh('svc', 'data', 'enable')
    time.sleep(8)
    # ждём реального восстановления сети
    online_ok = False
    for i in range(6):
        try:
            w = d.sh('settings', 'get', 'global', 'wifi_on').strip()
            m = d.sh('settings', 'get', 'global', 'mobile_data').strip()
            out_p = d.sh('ping', '-c', '1', '-W', '2', '1.1.1.1', timeout=8)
            if w == '1' and out_p:
                online_ok = True
                break
        except Exception:
            pass
        time.sleep(3)
    res['net_restored_online'] = online_ok
    res['net_after_values'] = [d.sh('settings', 'get', 'global', 'wifi_on').strip(), d.sh('settings', 'get', 'global', 'mobile_data').strip()]
    print('network restored:', online_ok, res['net_after_values'])

new_logs = [l for l in (Counter(d.logcat_tag('WyndAndroid')) - before_logs).elements()]
res['wyndandroid_new_logs'] = [l for l in new_logs if 'main frame' in l or 'embedded' in l.lower() or 'error' in l.lower()]
print('new main-frame logs:')
for l in res['wyndandroid_new_logs']:
    print(' ', l)

# Контроль, что prod всё ещё включён на Wynd Push
d.sh('am', 'force-stop', 'mixeme.wynd')
time.sleep(1.5)
d.launch('mixeme.wynd')
d.shot('c257-04-final-online-street.png')
res['final_street_ok'] = 'Ни одного круга' in texts()

(OUT / 'c257-results.json').write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding='utf-8')
print('C257 OFFLINE DONE')
