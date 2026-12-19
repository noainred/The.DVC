import './_isolateConfig.js';
// v3.102 결정 D11 · D12(사용자 '작업 기록 보관 3년' · 추천 '쓰기 + 민감한 조회'):
//   ① 줄 수 상한을 넘어 잘리는 줄은 버리지 않고 달별 보관 파일로 옮긴다 — 실제 정리 경로(logAuditMany → maybeTrim)를 태워 확인한다.
//   ② 보관 파일은 기간이 지난 달만 지운다(달 마지막 날 기준).
//   ③ 옮기기가 실패하면 자르지 않는다(기록을 잃지 않는다).
//   ④ 민감한 조회(내보내기 · 내려받기 GET)는 남기고, 그 밖의 GET · 서식 견본은 남기지 않는다 — 실제 express 앱에 요청을 보내 확인한다.
process.env.AUDIT_MAX = '50';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

let audit; let FILE; let ARC; let srv; let base;

before(async () => {
  audit = await import('../src/audit.js');
  const { config } = await import('../src/config.js');
  FILE = path.join(config.configDir, 'audit.ndjson');
  ARC = path.join(config.configDir, 'audit-archive');
  const app = express();
  app.use((req, _res, next) => { req.user = { username: 'u1' }; next(); });
  app.use('/api', audit.auditMiddleware);
  for (const p of ['/tools/vm-dns.csv', '/tools/waste/export', '/admin/backup/download/x.json', '/admin/audit/archive/2026-01/download', '/tools/offline-export',
    '/tools/vm-hygiene', '/tools/gpu-alloc/export-meta', '/admin/bm-assets/sample.csv', '/tools/vm-export/prefs', '/tools/same.csv']) {
    app.get(`/api${p}`, (_req, res) => res.json({ ok: true }));
  }
  app.get('/api/denied.csv', (_req, res) => res.status(403).json({ ok: false }));
  app.get('/api/own.csv', (_req, res) => { audit.logAudit({ user: 'u1', action: '직접 남긴 내보내기', detail: '행 3' }); res.json({ ok: true }); });
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(() => { try { srv?.close(); } catch { /* */ } });
beforeEach(() => {
  fs.rmSync(FILE, { force: true });
  fs.rmSync(ARC, { recursive: true, force: true });
  audit._resetAuditFailWindow();
});

const read = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean); } catch { return []; } };
const line = (at, i) => JSON.stringify({ at, user: 'u', action: `작업 ${i}`, target: '', detail: '', ip: '' });

test('상한을 넘어 잘리는 줄은 달별 보관 파일로 옮긴다 — 지금 파일은 최근 상한만, 합치면 한 줄도 빠지지 않는다', () => {
  // 옛 줄 80개(1월 40 · 2월 40)를 미리 두고, 정리를 부르는 실제 경로(500줄 단위 셈)를 태운다.
  const old = [];
  for (let i = 0; i < 40; i += 1) old.push(line(`2026-01-0${1 + (i % 9)}T00:00:00.000Z`, `a${i}`));
  for (let i = 0; i < 40; i += 1) old.push(line(`2026-02-1${i % 9}T00:00:00.000Z`, `b${i}`));
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, old.join('\n') + '\n');
  audit.logAuditMany(Array.from({ length: 500 }, (_, i) => ({ user: 'u', action: `새 ${i}` })));
  const live = read(FILE);
  assert.equal(live.length, 50, '지금 파일은 상한(AUDIT_MAX)만큼');
  const files = audit.listAuditArchive();
  const months = files.map((f) => f.month);
  assert.ok(months.includes('2026-01') && months.includes('2026-02'), `달별로 나뉜다: ${months}`);
  const archived = files.flatMap((f) => read(path.join(ARC, `audit-${f.month}.ndjson`)));
  assert.equal(archived.length + live.length, 580, '옮긴 줄 + 남은 줄 = 전체(빠진 줄 없음)');
  assert.equal(read(path.join(ARC, 'audit-2026-01.ndjson')).length, 40);
  assert.ok(files.every((f) => typeof f.bytes === 'number' && f.bytes > 0));
  assert.deepEqual(months, [...months].sort().reverse(), '최신 달 먼저');
});

test('옮기기가 실패하면 자르지 않는다 — 기록을 잃지 않는다', () => {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(ARC, 'not a dir');   // 보관 폴더 자리에 파일 — mkdir/append 가 실패한다
  const before0 = Array.from({ length: 60 }, (_, i) => line('2026-03-01T00:00:00.000Z', i));
  fs.writeFileSync(FILE, before0.join('\n') + '\n');
  audit.logAuditMany(Array.from({ length: 500 }, (_, i) => ({ user: 'u', action: `새 ${i}` })));
  assert.equal(read(FILE).length, 560, '자르지 않았다');
  fs.rmSync(ARC, { force: true });
});

test('보관 기간이 지난 달만 지운다 — 달의 마지막 날이 기간 밖일 때', () => {
  fs.mkdirSync(ARC, { recursive: true });
  for (const m of ['2022-11', '2022-12', '2023-01', '2025-12']) fs.writeFileSync(path.join(ARC, `audit-${m}.ndjson`), 'x\n');
  fs.writeFileSync(path.join(ARC, 'other.txt'), 'x');
  const now = Date.UTC(2025, 11, 20);              // 2025-12-20
  const days = 1095;                               // 3년 → 기준 2022-12-21 근처
  const n = audit.pruneAuditArchive(now, days);
  const left = fs.readdirSync(ARC).sort();
  assert.equal(n, 1, `지운 수: ${left}`);
  assert.deepEqual(left, ['audit-2022-12.ndjson', 'audit-2023-01.ndjson', 'audit-2025-12.ndjson', 'other.txt'],
    '2022-11 만 지운다(2022-12 는 마지막 날이 아직 기간 안) · 모르는 이름은 건드리지 않는다');
  assert.equal(audit.AUDIT_RETENTION_DAYS, 1095, '기본 보관 기간은 3년(1,095일)');
});

test('보관 파일 경로 — YYYY-MM 형식이고 실제 있을 때만', () => {
  fs.mkdirSync(ARC, { recursive: true });
  fs.writeFileSync(path.join(ARC, 'audit-2026-04.ndjson'), 'x\n');
  assert.ok(audit.auditArchivePath('2026-04'));
  for (const bad of ['2026-05', '../audit', '2026-4', '2026-04/../../x', '', null, 5, ['2026-04']]) assert.equal(audit.auditArchivePath(bad), null, String(bad));
});

test('민감한 조회 판정 — 내보내기 · 내려받기 GET 만, 견본 · 화면 조회 · 쓰기 메서드는 아님', () => {
  const f = audit.auditSensitiveRead;
  for (const p of ['/api/tools/vm-dns.csv', '/api/x.xlsx', '/api/a/export.txt', '/api/tools/waste/export', '/api/admin/backup/download/a.json', '/api/admin/audit/archive/2026-01/download', '/api/x/export.csv']) assert.equal(f('GET', p), true, p);
  for (const p of ['/api/tools/vm-hygiene', '/api/tools/gpu-alloc/export-meta', '/api/admin/bm-assets/sample.csv', '/api/tools/vm-export/prefs', '/api/tools/vm-export/catalog', '/api/tools/vm-export',
    '/api/x/template.csv', '/api/x/sample.txt', '/api/tools/offline-export']) assert.equal(f('GET', p), false, p);
  // 반증 1: express 는 대소문자 · 끝 슬래시를 가리지 않는다 — 그 표기로 기록을 피하지 못한다.
  for (const p of ['/api/tools/IPAM.CSV', '/api/tools/ipam.csv/', '/api/X/EXPORT', '/api/x/export//', '/api/tools/rack/room/r1/xlsx', '/api/tools/storage-usage/xlsx']) assert.equal(f('GET', p), true, p);
  assert.equal(f('POST', '/api/x.csv'), false, '쓰기는 원래 규칙으로 남는다');
});

test('민감한 조회는 성공 · 거부 모두 남고, 그 밖의 GET 은 남지 않으며, 라우트가 직접 남겼으면 한 줄', async () => {
  const get = (p) => fetch(base + p).then((r) => r.status);
  for (const p of ['/tools/vm-dns.csv', '/tools/waste/export', '/admin/backup/download/x.json', '/tools/offline-export',
    '/tools/vm-hygiene', '/tools/gpu-alloc/export-meta', '/admin/bm-assets/sample.csv', '/tools/vm-export/prefs', '/denied.csv', '/own.csv']) await get(p);
  await new Promise((r) => setTimeout(r, 40));
  const ls = read(FILE).map((l) => JSON.parse(l));
  const targets = ls.map((e) => e.target).sort();
  assert.deepEqual(targets, ['', '/api/admin/backup/download/x.json', '/api/denied.csv', '/api/tools/vm-dns.csv', '/api/tools/waste/export'], JSON.stringify(ls));
  const ok = ls.find((e) => e.target === '/api/tools/vm-dns.csv');
  assert.match(ok.action, /^내보내기 · 내려받기 /);
  assert.equal('result' in ok, false);
  const den = ls.find((e) => e.target === '/api/denied.csv');
  assert.equal(den.result, 'denied');
  assert.equal(ls.filter((e) => /직접 남긴/.test(e.action)).length, 1, '라우트가 남긴 줄 하나만(미들웨어 줄을 더하지 않는다)');
});

test('같은 내려받기를 되풀이하면 창 안에서 한 줄 + 합친 건수 한 줄(반증 4 — 성공 줄로 기록을 밀어내지 못한다)', async () => {
  for (let i = 0; i < 25; i += 1) await fetch(base + '/tools/same.csv');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(read(FILE).length, 1, '창 안에서는 첫 줄만');
  audit.flushAuditFailWindow(Date.now() + 61_000);
  const ls = read(FILE).map((l) => JSON.parse(l));
  assert.equal(ls.length, 2);
  assert.match(ls[1].detail, /내보내기 · 내려받기 24건/);
  assert.equal('result' in ls[1], false, '성공을 합친 줄은 실패로 표시하지 않는다');
});

test('시계가 앞으로 튀면 지우지 않고, 정상일 때도 한 번에 가장 오래된 한 달만 지우며 감사 줄을 남긴다(반증 2)', () => {
  fs.mkdirSync(ARC, { recursive: true });
  for (const m of ['2020-01', '2020-02', '2026-11']) fs.writeFileSync(path.join(ARC, `audit-${m}.ndjson`), 'x\n');
  assert.equal(audit.pruneAuditArchive(Date.UTC(2030, 0, 1)), 0, '가장 최근 달(2026-11)보다 4년 앞 — 시계 의심');
  assert.equal(fs.readdirSync(ARC).length, 3);
  assert.equal(audit.pruneAuditArchive(Date.UTC(2026, 11, 20)), 1);
  assert.deepEqual(fs.readdirSync(ARC).sort(), ['audit-2020-02.ndjson', 'audit-2026-11.ndjson'], '가장 오래된 한 달만');
  const ls = read(FILE).map((l) => JSON.parse(l));
  assert.ok(ls.some((e) => /보관 파일 삭제/.test(e.action) && e.target === 'audit-2020-01.ndjson'), '지운 일을 남긴다');
});

test('잘못된 달 이름 · 1970년 줄 · 미래 줄은 곧바로 지워질 파일로 가지 않는다(반증 3)', () => {
  fs.mkdirSync(ARC, { recursive: true });
  fs.writeFileSync(path.join(ARC, 'audit-0000-00.ndjson'), 'x\n');
  fs.writeFileSync(path.join(ARC, 'audit-2026-13.ndjson'), 'x\n');
  assert.equal(audit.auditArchivePath('2026-13'), null);
  assert.equal(audit.auditArchivePath('2026-00'), null);
  const now = new Date(Date.UTC(2026, 11, 5));
  const r = audit.archiveAuditLines([line('1970-01-01T00:00:01.000Z', 1), line('2031-05-01T00:00:00.000Z', 2), line('2026-10-01T00:00:00.000Z', 3), 'garbage'], now);
  assert.deepEqual(r, { archived: 4, error: null });
  assert.equal(read(path.join(ARC, 'audit-2026-12.ndjson')).length, 3, '1970 · 미래 · 못 읽는 줄은 지금 달');
  assert.equal(read(path.join(ARC, 'audit-2026-10.ndjson')).length, 1);
  assert.ok(!fs.existsSync(path.join(ARC, 'audit-1970-01.ndjson')));
  audit.pruneAuditArchive(Date.UTC(2026, 11, 20));
  assert.ok(fs.existsSync(path.join(ARC, 'audit-0000-00.ndjson')), '모르는 이름은 지우지 않는다');
});

test('보관 중간에 실패하면 붙인 줄까지만 뗀다 — 다음 정리가 같은 줄을 또 붙이지 않는다(반증 5)', () => {
  fs.mkdirSync(ARC, { recursive: true });
  fs.mkdirSync(path.join(ARC, 'audit-2026-02.ndjson'));   // 2월 파일 자리에 폴더 — 2월 묶음 붙이기가 실패한다
  const old = [...Array.from({ length: 30 }, (_, i) => line('2026-01-05T00:00:00.000Z', `a${i}`)), ...Array.from({ length: 30 }, (_, i) => line('2026-02-05T00:00:00.000Z', `b${i}`))];
  fs.writeFileSync(FILE, old.join('\n') + '\n');
  audit.logAuditMany(Array.from({ length: 500 }, (_, i) => ({ user: 'u', action: `새 ${i}` })));
  assert.equal(read(path.join(ARC, 'audit-2026-01.ndjson')).length, 30, '1월은 옮겼다');
  const live = read(FILE);
  assert.equal(live.length, 530, '1월 30줄만 뗐다(2월 · 새 줄은 남는다)');
  assert.match(live[0], /"작업 b0"/);
  fs.rmSync(path.join(ARC, 'audit-2026-02.ndjson'), { recursive: true, force: true });
});
