#!/usr/bin/env node
// Страж документов Wynd. Запуск из корня репозитория: node docs/tools/check-docs.mjs
// Ошибки (код выхода 1): битые ссылки, реестр задач не совпадает с планами, файл из реестра не найден.
// Предупреждения (код выхода 0): дубли правил, живые документы без правок дольше 30 дней.

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const git = (a) => execSync('git ' + a, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const read = (p) => { try { return fs.readFileSync(path.join(root, p), 'utf8'); } catch { return ''; } };
const errors = [];
const warnings = [];
let historical = 0;

const tracked = git('ls-files').split(/\r?\n/).filter(Boolean);
const md = tracked.filter((p) => /\.md$/i.test(p));
const LIVING = (p) =>
  p === 'AGENTS.md' || /^docs\/[^/]+\.md$/.test(p) || p.startsWith('docs/plans/') || p.startsWith('docs/reference/') ||
  p.startsWith('docs/regulations/') || p === 'docs/sessions/README.md' || p === 'docs/testing/pending-device-checks.md' ||
  p === 'docs/testing/ui-review-protocol.md' || p.startsWith('.zcode/');

// 1. Битые markdown-ссылки
for (const p of md) {
  const lines = read(p).split(/\r?\n/);
  let inFence = false; let fence = '';
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const fm = raw.match(/^\s*(`{3,}|~{3,})/);
    if (fm) { if (!inFence) { inFence = true; fence = fm[1][0]; } else if (fm[1][0] === fence) inFence = false; continue; }
    if (inFence) continue;
    const noCode = raw.replace(/`[^`]*`/g, '');
    const re = /\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
    let m;
    while ((m = re.exec(noCode))) {
      const target = m[1];
      if (/^(https?:|mailto:|tel:|data:)/i.test(target) || target.startsWith('#')) continue;
      if (/^[A-Za-z]:[\\/]/.test(target) || target.includes('<')) continue;
      let t = target.split('#')[0];
      if (!t) continue;
      try { t = decodeURIComponent(t); } catch {}
      const abs = t.startsWith('/') ? path.join(root, t.slice(1)) : path.resolve(root, path.dirname(p), t);
      if (!fs.existsSync(abs)) {
        if (LIVING(p)) errors.push('битая ссылка: ' + p + ':' + (i + 1) + ' → ' + target);
        else historical++;
      }
    }
  }
}

// 2. Реестр задач
const STATUSES = ['в работе', 'ждёт выпуска', 'ждёт живого прогона', 'ждёт кадров', 'ждёт решения', 'заблокировано', 'отложено', 'не сверено'];
const rows = [];
let status = '';
for (const l of read('docs/registry/tasks.md').split(/\r?\n/)) {
  const h = l.match(/^### (.+?)(?: \(\d+\))?$/);
  if (h) {
    status = h[1].trim();
    if (!STATUSES.includes(status)) errors.push('реестр: неизвестный статус «' + status + '»');
    continue;
  }
  const m = l.match(/^\| (.*?) \| (.*?) \| (.*?) \| `(.*?)` \| (.*?) \|$/);
  if (m) rows.push({ id: m[1], area: m[2], title: m[3], ref: m[4], status });
}
if (!rows.length) errors.push('реестр: не найдено ни одной строки задач');
const ids = new Set();
for (const r of rows) {
  for (const id of r.id.split(', ')) ids.add(id.trim());
  const file = r.ref.split(' · ')[0];
  if (/:\d+$/.test(file)) errors.push('реестр: ссылка с номером строки (ломается при правках) — ' + r.ref);
  if (!fs.existsSync(path.join(root, file))) errors.push('реестр: файл не найден — ' + r.ref);
  if (!r.area || !r.title) errors.push('реестр: пустая область или задача — ' + r.ref);
}

const SOURCES = [
  'docs/plans/debt.plans.md', 'docs/plans/workshop.plans.md', 'docs/plans/android.plans.md',
  'docs/plans/product.plans.md', 'docs/plans/desktop.plans.md', 'docs/plans/server.plans.md',
  'docs/plans/76-wynd-push.plan.md',
];
for (const s of SOURCES) {
  if (!fs.existsSync(path.join(root, s))) continue;
  const open = (read(s).match(/^\s*- \[ \]/gm) || []).length;
  const inReg = rows.filter((r) => r.ref.split(' · ')[0] === s).length;
  if (open !== inReg) errors.push('реестр: ' + s + ' — открытых пунктов ' + open + ', строк в реестре ' + inReg);
}
for (const l of read('docs/plans/debt.plans.md').split(/\r?\n/)) {
  const m = l.match(/^\s*- \[ \]\s*\*\*(C\d{1,3})/);
  if (m && !ids.has(m[1])) errors.push('реестр: нет строки для карточки ' + m[1]);
}
{
  const lines = read('docs/testing/pending-device-checks.md').split(/\r?\n/);
  const secs = [];
  let cur = null;
  for (const l of lines) {
    if (/^#{2,3} /.test(l)) { cur = { h: l, open: 0 }; secs.push(cur); continue; }
    if (cur && /^\s*- \[ \]/.test(l)) cur.open++;
  }
  const openSecs = secs.filter((s) => s.open);
  const inReg = rows.filter((r) => r.ref.split(' · ')[0] === 'docs/testing/pending-device-checks.md').length;
  if (openSecs.length !== inReg) errors.push('реестр: pending-device-checks.md — разделов с открытыми пунктами ' + openSecs.length + ', строк в реестре ' + inReg);
  for (const s of openSecs) {
    const m = s.h.match(/^#{2,3}\s+(\d+(?:[а-яa-z])?(?:\.\d+)?)/);
    if (m && !ids.has('§' + m[1])) errors.push('реестр: нет строки для раздела §' + m[1]);
  }
}

// 3. Дубли правил: фраза должна жить только в перечисленных файлах
const RULES = [
  ['без отдельного одобрения', ['docs/regulations/live-checks.md', 'AGENTS.md']],
  ['Failed to authenticate user', ['docs/regulations/gitea-github.md']],
  ['worktree add', ['AGENTS.md', 'docs/DEVELOPMENT.md']],
];
for (const [phrase, allowed] of RULES) {
  for (const p of md.filter(LIVING)) {
    if (!allowed.includes(p) && read(p).includes(phrase)) warnings.push('дубль правила «' + phrase + '»: ' + p);
  }
}

// 4. Живые документы без правок дольше 30 дней
const last = new Map();
{
  let cur = null;
  for (const line of git('log --pretty=format:@@%cs --name-only').split(/\r?\n/)) {
    if (line.startsWith('@@')) { cur = line.slice(2).trim(); continue; }
    if (cur && line.trim() && !last.has(line)) last.set(line, cur);
  }
}
const cutoff = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
for (const p of md.filter(LIVING)) {
  const d = last.get(p);
  if (d && d < cutoff) warnings.push('не менялся с ' + d + ': ' + p);
}

if (historical) warnings.push('битых ссылок в исторических протоколах и передачах: ' + historical + ' (правилами не переписываются)');
console.log('Страж документов: ошибок ' + errors.length + ', предупреждений ' + warnings.length + ', строк реестра ' + rows.length);
for (const e of errors) console.log('ОШИБКА  ' + e);
for (const w of warnings) console.log('ВНИМАНИЕ ' + w);
process.exit(errors.length ? 1 : 0);
