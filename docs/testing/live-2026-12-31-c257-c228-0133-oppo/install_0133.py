import subprocess, time, re, os
from pathlib import Path

ADB = r'D:\android-env\sdk\platform-tools\adb.exe'
SER = 'aa8d50d0'
WORK = Path(r'D:\tmp\wynd-0133-apk')
APK = str(WORK / 'wynd-android.apk')
OUT = Path(r'D:\Local\Git\wynd\dev\wynd-c257-c228-rel\dev\c257-c228-live')
OUT.mkdir(parents=True, exist_ok=True)

def adb(args, timeout=30, binary=False):
    env = dict(os.environ, MSYS_NO_PATHCONV='1')
    r = subprocess.run([ADB, '-s', SER] + args, capture_output=True, timeout=timeout, env=env)
    if r.returncode != 0:
        raise RuntimeError(f'adb {args} failed: {r.stderr.decode("utf-8", "replace")}')
    return r.stdout if binary else r.stdout.decode('utf-8', 'replace')

def shot(name):
    data = adb(['exec-out', 'screencap', '-p'], timeout=30, binary=True)
    p = OUT / name
    p.write_bytes(data)
    return p

def ui_dump():
    try:
        adb(['shell', 'uiautomator', 'dump', '/data/local/tmp/ui_c257.xml'], timeout=12)
    except Exception:
        subprocess.run([ADB, '-s', SER, 'shell', 'pkill', '-9', '-f', 'uiautomator'], capture_output=True, timeout=10)
        raise
    xml = adb(['shell', 'cat', '/data/local/tmp/ui_c257.xml'], timeout=10)
    return xml

def tap_text(xml, candidates):
    import xml.etree.ElementTree as ET
    root = ET.fromstring(xml)
    found = []
    for node in root.iter('node'):
        txt = node.attrib.get('text', '') or node.attrib.get('content-desc', '')
        for cand in candidates:
            if cand.lower() == txt.strip().lower() or cand.lower() in txt.lower():
                m = re.match(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.attrib.get('bounds', ''))
                if m:
                    x1, y1, x2, y2 = map(int, m.groups())
                    if x2 > x1 and y2 > y1:
                        found.append((len(txt), txt, (x1+x2)//2, (y1+y2)//2))
    if not found:
        return None
    found.sort(key=lambda t: t[0])
    _, txt, cx, cy = found[0]
    adb(['shell', 'input', 'tap', str(cx), str(cy)], timeout=15)
    return f'{txt} @ ({cx},{cy})'

# 1. Исходное состояние: prod версия, бодрствование, открываем Wynd Push на подписку
adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'])
adb(['shell', 'wm', 'dismiss-keyguard'])
# svc power stayon на ColorOS заблокирован для shell; таймаут экрана 600000 мс (10 мин) — хватает с запасом.
adb(['shell', 'monkey', '-p', 'mixeme.wynd.push', '-c', 'android.intent.category.LAUNCHER', '1'])
time.sleep(3)
shot('pre-00-push-before-update.png')
print('before version:', [l.strip() for l in adb(['shell', 'dumpsys', 'package', 'mixeme.wynd']).splitlines() if 'versionName=' in l or 'versionCode=' in l][:2])

# Открываем prod, чтобы зафиксировать его состояние до обновления
adb(['shell', 'monkey', '-p', 'mixeme.wynd', '-c', 'android.intent.category.LAUNCHER', '1'])
time.sleep(4)
shot('pre-01-prod-before-update.png')

# 2. Установка с Popen и циклом диалогов
proc = subprocess.Popen([ADB, '-s', SER, 'install', '-r', APK], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
start = time.time()
handled = []
last_tap = 0
while proc.poll() is None and time.time() - start < 180:
    if time.time() - last_tap < 5:
        time.sleep(1)
        continue
    try:
        xml = ui_dump()
    except Exception as e:
        print('ui_dump err:', e)
        time.sleep(3)
        continue
    focus = adb(['shell', 'dumpsys', 'window', 'windows'])
    if 'packageinstaller' not in focus.lower() and 'playprotect' not in xml.lower() and 'google play' not in xml.lower():
        # возможно диалог без явных слов в focus — проверим по кнопкам установки
        pass
    acted = tap_text(xml, ['Всё равно установить', 'Установить', 'Не проверять', 'Продолжить'])
    if acted:
        handled.append((round(time.time()-start, 1), acted))
        print('dialog tap:', acted)
        last_tap = time.time()
        shot(f'install-dialog-{len(handled):02d}.png')
        time.sleep(3)
    else:
        time.sleep(2)

try:
    out, err = proc.communicate(timeout=20)
except subprocess.TimeoutExpired:
    proc.kill()
    out, err = proc.communicate()
print(f'install rc={proc.returncode} elapsed={time.time()-start:.1f}s')
print('stdout:', out)
print('stderr:', err)
if proc.returncode != 0 or 'Success' not in out:
    shot('install-failed-screen.png')
    raise SystemExit('INSTALL FAILED — check screen!')

# 3. Проверка версии и запуск prod
ver = [l.strip() for l in adb(['shell', 'dumpsys', 'package', 'mixeme.wynd']).splitlines() if 'versionName=' in l or 'versionCode=' in l][:2]
print('after version:', ver)
assert any('0.1.33' in v for v in ver), ver
time.sleep(3)
adb(['shell', 'monkey', '-p', 'mixeme.wynd', '-c', 'android.intent.category.LAUNCHER', '1'])
time.sleep(5)
shot('post-01-prod-after-update.png')
adb(['shell', 'monkey', '-p', 'mixeme.wynd.push', '-c', 'android.intent.category.LAUNCHER', '1'])
time.sleep(3)
shot('post-02-push-after-update.png')
print('UPDATE_SCRIPT_DONE', handled)
