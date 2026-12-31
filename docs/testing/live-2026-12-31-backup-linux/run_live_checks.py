#!/usr/bin/env python3
import hashlib
import json
import os
import pathlib
import shutil
import signal
import sqlite3
import subprocess
import time

BASE = pathlib.Path('/root/wynd-bak-linux-test')
BIN_DIR = BASE / 'bin'
WYND = str(BIN_DIR / 'wynd-linux')
SEEDCHECK = str(BIN_DIR / 'seedcheck')
TRACEKILL = str(BIN_DIR / 'tracekill-linux')

results = {}


def sha256_file(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def run_cmd(args, env_extra=None, timeout=120):
    env = dict(os.environ)
    if env_extra:
        env.update(env_extra)
    t0 = time.perf_counter()
    r = subprocess.run(args, capture_output=True, text=True, encoding='utf-8', errors='replace', env=env, timeout=timeout)
    return {
        'rc': r.returncode,
        'ms': round((time.perf_counter() - t0) * 1000),
        'stdout': r.stdout.strip()[-2000:],
        'stderr': r.stderr.strip()[-2000:],
    }


def check_db(db_path):
    r = run_cmd([SEEDCHECK, 'check', str(db_path)], timeout=60)
    j = json.loads(r['stdout'].strip().splitlines()[-1])
    j['rc'] = r['rc']
    con = sqlite3.connect(f'file:{db_path}?mode=ro', uri=True)
    j['pythonSqliteQuickCheck'] = con.execute('PRAGMA quick_check').fetchone()[0]
    con.close()
    assert j['openOk'] and j['integrity'] == 'ok' and j['pythonSqliteQuickCheck'] == 'ok', j
    return j


def main():
    src = BASE / 'srcdata'
    dest = BASE / 'dest'
    shutil.rmtree(src, ignore_errors=True)
    shutil.rmtree(dest, ignore_errors=True)
    s = run_cmd([SEEDCHECK, 'seed', str(src)], timeout=120)
    assert s['rc'] == 0, s
    for i in range(4):
        (src / 'blobs' / f'test-blob-{i}.bin').write_bytes(os.urandom(1024 * 256))
    env_src = {'WYND_DATA_DIR': str(src)}

    # 0. Native Linux Go test suite for internal/backup
    t_go = run_cmd([str(BIN_DIR / 'backup-tests-linux.test'), '-test.v', '-test.count=1'], timeout=300)
    results['goTestsLinux'] = {'rc': t_go['rc'], 'ms': t_go['ms']}
    (BASE / 'go-tests.log').write_text(t_go['stdout'] + '\n--- STDERR ---\n' + t_go['stderr'], encoding='utf-8')
    assert t_go['rc'] == 0, t_go
    assert t_go['stdout'].count('--- PASS:') >= 12, t_go['stdout']
    print('0. Go tests native Linux PASS', flush=True)

    # 1. Repeat backup into same directory
    b1 = run_cmd([WYND, 'backup', str(dest)], env_extra=env_src)
    assert b1['rc'] == 0, b1
    c1 = check_db(dest / 'wynd.db')
    assert c1['markers'] == ['v1'], c1
    sha1 = sha256_file(dest / 'wynd.db')
    ino1 = (dest / 'wynd.db').stat().st_ino

    run_cmd([SEEDCHECK, 'add-marker', str(src), 'v2'])
    b2 = run_cmd([WYND, 'backup', str(dest)], env_extra=env_src)
    assert b2['rc'] == 0, b2
    c2 = check_db(dest / 'wynd.db')
    assert c2['markers'] == ['v1', 'v2'], c2
    sha2 = sha256_file(dest / 'wynd.db')
    ino2 = (dest / 'wynd.db').stat().st_ino
    results['repeatBackupSameDir'] = {
        'b1Ms': b1['ms'], 'b2Ms': b2['ms'],
        'check1Markers': c1['markers'], 'check2Markers': c2['markers'],
        'shaChangedOnNewVersion': sha1 != sha2, 'inodeChangedOnRename': ino1 != ino2,
        'lockFileStillExistsAfterNormalRun': (dest / '.wynd-backup.lock').exists(),
        'manifestExists': (dest / 'blobs' / 'manifest.json').exists(),
    }
    assert results['repeatBackupSameDir']['shaChangedOnNewVersion'] and results['repeatBackupSameDir']['inodeChangedOnRename']
    print('1. Repeat backup same dir PASS', flush=True)

    # 2. Kill between snapshot (VACUUM INTO) and rename syscall (entry stop)
    run_cmd([SEEDCHECK, 'add-marker', str(src), 'v3'])
    prev_sha = sha256_file(dest / 'wynd.db')
    prev_ino = (dest / 'wynd.db').stat().st_ino
    tk_entry_r = run_cmd([TRACEKILL, 'entry', WYND, str(src), str(dest)], timeout=90)
    tk_entry = None
    for line in tk_entry_r['stdout'].splitlines():
        if line.startswith('TRACEKILL_JSON='):
            tk_entry = json.loads(line.split('=', 1)[1])
    assert tk_entry is not None, tk_entry_r
    assert tk_entry['targetHit'] and tk_entry['syscallInfoOp'] == 3 and tk_entry['oldPath'].endswith('wynd.db.vacuum'), tk_entry

    entry_sha_after = sha256_file(dest / 'wynd.db')
    entry_ino_after = (dest / 'wynd.db').stat().st_ino
    check_entry_prev = check_db(dest / 'wynd.db')
    vac_path = dest / 'wynd.db.vacuum'
    vac_exists = vac_path.exists()
    vac_check = None
    if vac_exists:
        vac_copy = BASE / 'vac-at-kill-copy.db'
        if vac_copy.exists():
            vac_copy.unlink()
        shutil.copyfile(vac_path, vac_copy)
        vac_check = check_db(vac_copy)
        vac_copy.unlink()
    lock_remains = (dest / '.wynd-backup.lock').exists()
    b_after_kill = run_cmd([WYND, 'backup', str(dest)], env_extra=env_src)
    check_after_rerun = check_db(dest / 'wynd.db')

    results['killBetweenSnapshotAndRename'] = {
        'tracekill': tk_entry,
        'previousVersionIntactSha': entry_sha_after == prev_sha,
        'inodeUnchanged': entry_ino_after == prev_ino,
        'checkDbAfterKillMarkers': check_entry_prev['markers'],
        'orphanVacuumPresentAtKill': vac_exists,
        'orphanVacuumMarkersAtKill': vac_check['markers'] if vac_check else None,
        'lockFileRemainsAfterKill': lock_remains,
        'immediateBackupAfterKillMs': b_after_kill['ms'],
        'immediateBackupAfterKillRc': b_after_kill['rc'],
        'checkAfterRerunMarkers': check_after_rerun['markers'],
        'leftoverVacuumClearedByRerun': not (dest / 'wynd.db.vacuum').exists(),
    }
    assert results['killBetweenSnapshotAndRename']['previousVersionIntactSha']
    assert results['killBetweenSnapshotAndRename']['inodeUnchanged']
    assert check_entry_prev['markers'] == ['v1', 'v2']
    assert vac_exists and vac_check['markers'] == ['v1', 'v2', 'v3']
    assert lock_remains and b_after_kill['rc'] == 0
    assert check_after_rerun['markers'] == ['v1', 'v2', 'v3']
    print('2. Kill between snapshot and rename PASS (prev intact, .vacuum full new snapshot, immediate rerun ok)', flush=True)

    # 3. Control kill right after rename syscall exit -> new snapshot published intact
    run_cmd([SEEDCHECK, 'add-marker', str(src), 'v4'])
    ino_before_exit = (dest / 'wynd.db').stat().st_ino
    tk_exit_r = run_cmd([TRACEKILL, 'exit', WYND, str(src), str(dest)], timeout=90)
    tk_exit = None
    for line in tk_exit_r['stdout'].splitlines():
        if line.startswith('TRACEKILL_JSON='):
            tk_exit = json.loads(line.split('=', 1)[1])
    assert tk_exit is not None, tk_exit_r
    assert tk_exit['targetHit'] and tk_exit['syscallInfoOp'] == 2, tk_exit
    ino_after_exit = (dest / 'wynd.db').stat().st_ino
    check_exit_db = check_db(dest / 'wynd.db')
    results['killRightAfterRenameExit'] = {
        'tracekill': tk_exit,
        'inodeChangedNewFilePublished': ino_after_exit != ino_before_exit,
        'checkDbMarkersAfterKill': check_exit_db['markers'],
        'integrityOk': check_exit_db['integrity'] == 'ok',
    }
    assert results['killRightAfterRenameExit']['inodeChangedNewFilePublished']
    assert check_exit_db['markers'] == ['v1', 'v2', 'v3', 'v4']
    print('3. Control kill right after rename exit PASS (new version published intact)', flush=True)

    # 4. Real concurrent refusal + kernel flock release on SIGKILL of holder
    run_cmd([SEEDCHECK, 'add-marker', str(src), 'v5'])
    p1 = subprocess.Popen([WYND, 'backup', str(dest)], env={**os.environ, **env_src}, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    lock_p = dest / '.wynd-backup.lock'
    held = False
    state_t = False
    t0 = time.time()
    while time.time() - t0 < 10:
        if p1.poll() is not None:
            break
        try:
            for fd in os.listdir(f'/proc/{p1.pid}/fd'):
                try:
                    if os.readlink(f'/proc/{p1.pid}/fd/{fd}') == str(lock_p):
                        held = True
                        break
                except OSError:
                    continue
        except OSError:
            pass
        if held:
            break
        time.sleep(0.002)
    assert held, 'p1 never opened lock file'
    os.kill(p1.pid, signal.SIGSTOP)
    for _ in range(500):
        st_txt = open(f'/proc/{p1.pid}/status').read()
        if '\nState:\tT (stopped)' in st_txt:
            state_t = True
            break
        time.sleep(0.002)
    assert state_t, 'p1 not stopped after SIGSTOP'
    sha_before_p2 = sha256_file(dest / 'wynd.db')
    p2 = run_cmd([WYND, 'backup', str(dest)], env_extra=env_src, timeout=60)
    sha_after_p2 = sha256_file(dest / 'wynd.db')
    p1.kill()
    p1.wait(timeout=10)
    p3 = run_cmd([WYND, 'backup', str(dest)], env_extra=env_src, timeout=60)
    p3_check = check_db(dest / 'wynd.db')
    results['concurrentRefusalAndKillUnlock'] = {
        'p1LockFdFoundAndStoppedStateT': held and state_t,
        'p2WhileP1Stopped': p2,
        'p2RefusedWithBusyError': p2['rc'] != 0 and 'another backup is already writing this directory' in p2['stderr'],
        'p2LeftExistingDbUntouched': sha_before_p2 == sha_after_p2,
        'p3ImmediatelyAfterKillOfP1Rc': p3['rc'],
        'p3ImmediatelyAfterKillOfP1Ms': p3['ms'],
        'p3CheckMarkers': p3_check['markers'],
    }
    assert results['concurrentRefusalAndKillUnlock']['p2RefusedWithBusyError']
    assert results['concurrentRefusalAndKillUnlock']['p2LeftExistingDbUntouched']
    assert p3['rc'] == 0 and p3_check['markers'] == ['v1', 'v2', 'v3', 'v4', 'v5']
    print('4. Concurrent refusal and kernel unlock after SIGKILL PASS', flush=True)

    (BASE / 'results.json').write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8')
    print('ALL ASSERTS PASSED', flush=True)


if __name__ == '__main__':
    main()
