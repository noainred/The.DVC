/**
 * test/secfeedOssec379.test.js — v3.79 꾸러미 수명 표 → OS 보안 점검(보안 서비스) 연결(사용자 결정 '기존 config 호출에 싣기').
 *
 *  ① 받는 쪽 재검사(normLifecycleTable) — 아는 칸만 · 달력 날짜 · 상한 · 원형 키 · 해시는 키 순서와 무관
 *  ② 꾸러미 → 보낼 표(lifecycleForOssec) — os-release ID · 주 번호 판 · SLES 제외 · 날짜 없는 종료 제외 · Windows 빌드 · 겹친 빌드 제외
 *  ③ 판정 — 꾸러미 표가 먼저 · 없는 판은 내장 표 · 근거 글에 출처 · 꾸러미가 없으면 글은 예전 그대로
 *  ④ 보안 서비스 config op 'lifecycle' — 검사 · 저장 · 재시작 뒤에도 · 틀리면 거부하고 지금 표 유지 · null 이면 내장 표 · health 에 출처 · 호출은 다섯 그대로
 *  ⑤ 포탈 쪽 대조(syncOssecLifecycle) — 해시가 같으면 보내지 않음 · 설치 필요면 아무 데도 연결하지 않음 · 실패 기록
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normLifecycleTable, lifecycleHash, lifecycleSourceOf, linuxEolSourced, windowsEolSourced, BUNDLE_LIFE_LIMITS } from '../src/ossec/lifecycle.js';
import { judgeTarget } from '../src/ossec/judge.js';
import { CALLS } from '../src/ossec/rpc.js';
import { lifecycleForOssec, syncOssecLifecycle, _setOssecSyncForTest, ossecSyncStatus } from '../src/secfeed/ossecSync.js';
import { sampleDoc, eol } from './_secfeedFixtures.js';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'secfeed379os-'));
after(() => { fs.rmSync(TMP, { recursive: true, force: true }); });
const META = { version: '1.20261204.7', builtAt: '2026-12-04T00:00:00.000Z', label: '보안 자료 꾸러미 1.20261204.7(endoflife.date)' };

test('① 받는 쪽 재검사 — 아는 칸 · 달력 날짜 · 상한 · 원형 키 · 해시', () => {
  const ok = normLifecycleTable({ linux: { rocky: { 9: '2032-05-31', 10: '2035-05-31' }, ubuntu: { '24.04': '2029-05-31' } }, windows: { 26100: ['Windows Server 2025', '2034-11-14'] }, extra: 1 }, META);
  assert.equal(ok.ok, true, ok.reason);
  assert.deepEqual(Object.keys(ok.table), ['linux', 'windows'], '모르는 칸은 버림');
  const bad = (t, m = META) => assert.equal(normLifecycleTable(t, m).ok, false, JSON.stringify(t).slice(0, 80));
  bad({ linux: { rocky: { 9: '2032-02-30' } } });
  bad({ linux: { rocky: { '9.4': '2032-05-31' } } });
  bad({ linux: { 'Rocky!': { 9: '2032-05-31' } } });
  bad({ linux: JSON.parse('{"__proto__":{"9":"2032-05-31"}}') });
  bad({ windows: { 26100: ['x'.repeat(BUNDLE_LIFE_LIMITS.nameLen + 1), '2034-11-14'] } });
  bad({ windows: { 26100: ['a\nb', '2034-11-14'] } });
  bad({ windows: { abc: ['x', '2034-11-14'] } });
  bad({ windows: Object.fromEntries(Array.from({ length: BUNDLE_LIFE_LIMITS.windows + 1 }, (_, i) => [String(1000 + i), ['x', '2030-01-01']])) });
  bad({ linux: {} }, { ...META, version: '3.78' });
  bad({ linux: {} }, { ...META, label: '' });
  bad([], META); bad({ linux: [] });
  // 해시는 키 순서와 무관 · 값이 바뀌면 달라진다
  const a = normLifecycleTable({ linux: { rocky: { 9: '2032-05-31', 8: '2029-05-31' } }, windows: {} }, META);
  const b = normLifecycleTable({ windows: {}, linux: { rocky: { 8: '2029-05-31', 9: '2032-05-31' } } }, META);
  assert.equal(a.hash, b.hash);
  assert.notEqual(a.hash, normLifecycleTable({ linux: { rocky: { 9: '2032-05-30', 8: '2029-05-31' } }, windows: {} }, META).hash);
  assert.equal(lifecycleHash(a), a.hash);
  assert.equal(lifecycleSourceOf(null).kind, 'builtin'); assert.equal(lifecycleSourceOf(a).kind, 'bundle'); assert.equal(lifecycleSourceOf(a).hash, a.hash);
});

test('② 꾸러미 → 보낼 표 — ID · 주 번호 · SLES 제외 · 날짜 없는 종료 제외 · Windows 빌드 · 겹친 빌드 제외', () => {
  const doc = sampleDoc('1.20261204.7', {
    eol: [
      eol('rocky-linux', '9', '2032-05-31'), eol('rocky-linux', '9.4', '2030-01-01'), eol('oracle-linux', '9', '2032-06-30'),
      eol('ubuntu', '24.04', '2029-05-31'), eol('ubuntu', '24', '2030-01-01'), eol('debian', '12', '2028-06-30'), eol('centos', '6', true),
      eol('sles', '15', '2031-07-31'), eol('vmware-esxi', '8.0', '2027-10-11'),
      eol('windows-server', '2022', '2031-10-14', { latest: '10.0.20348', label: 'Windows Server 2022' }),
      eol('windows-server', '2012-r2', '2023-10-10', { latest: '6.3.9600' }),
      eol('windows-server', 'x1', '2030-01-01', { latest: '10.0.11111' }), eol('windows-server', 'x2', '2031-01-01', { latest: '10.0.11111' }),
      eol('windows-server', 'odd', '2031-01-01', { latest: '10.0 Update 3' }),
    ],
  });
  const n = lifecycleForOssec(doc);
  assert.equal(n.ok, true);
  assert.deepEqual(n.table.linux, { rocky: { 9: '2032-05-31' }, ol: { 9: '2032-06-30' }, ubuntu: { '24.04': '2029-05-31' }, debian: { 12: '2028-06-30' } });
  assert.deepEqual(n.table.windows, { 20348: ['Windows Server 2022', '2031-10-14'], 9600: ['Windows Server 2012-r2', '2023-10-10'] });
  assert.equal(n.meta.version, '1.20261204.7');
  assert.equal(lifecycleForOssec(sampleDoc('1.20261204.7', { eol: [eol('vmware-esxi', '8.0', '2027-10-11')] })), null, '쓸 값이 없으면 null(내장 표)');
  assert.equal(lifecycleForOssec(null), null);
});

const linuxParsed = (id, version) => ({ items: { 'L-PT-02': { fields: { id, version } } } });
const winParsed = (build, pt = '3') => ({ items: { 'W-PT-02': { fields: { build, producttype: pt } } } });
const NOW = Date.UTC(2026, 11, 4);

test('③ 판정 — 꾸러미 표가 먼저 · 없는 판은 내장 표 · 근거에 출처 · 꾸러미가 없으면 예전 글', () => {
  const life = normLifecycleTable({ linux: { almalinux: { 8: '2029-05-31' }, rocky: { 10: '2035-05-31' } }, windows: { 26100: ['Windows Server 2025', '2034-11-14'] } }, META);
  const pick = (items, id) => items.find((i) => i.id === id);
  // 내장 표(기억 기준)는 AlmaLinux 8 = 2029-03-01 — 꾸러미 값(2029-05-31)이 이긴다
  const a = pick(judgeTarget(linuxParsed('almalinux', '8.10'), { os: 'linux', now: NOW, lifecycle: life }), 'L-PT-02');
  assert.equal(a.result, 'pass'); assert.match(a.observed, /2029-05-31/); assert.match(a.observed, /출처 보안 자료 꾸러미 1\.20261204\.7/);
  // 꾸러미에 없는 판(rocky 9) → 내장 표 · 근거에 '내장 표(기억 기준'
  const b = pick(judgeTarget(linuxParsed('rocky', '9.4'), { os: 'linux', now: NOW, lifecycle: life }), 'L-PT-02');
  assert.match(b.observed, /2032-05-31/); assert.match(b.observed, /내장 표\(기억 기준/);
  // 꾸러미가 없으면 글은 예전 그대로(출처 문구 없음)
  const c = pick(judgeTarget(linuxParsed('almalinux', '8.10'), { os: 'linux', now: NOW }), 'L-PT-02');
  assert.match(c.observed, /2029-03-01/); assert.equal(/출처|내장 표/.test(c.observed), false);
  // 지난 날짜면 실패 — 꾸러미 날짜 기준
  const d = pick(judgeTarget(linuxParsed('almalinux', '8'), { os: 'linux', now: Date.UTC(2029, 3, 1), lifecycle: life }), 'L-PT-02');
  assert.equal(d.result, 'pass', '내장 표(3월 1일)라면 지났지만 꾸러미(5월 31일) 기준으로는 아직');
  // Windows
  const w = pick(judgeTarget(winParsed('26100'), { os: 'windows', now: NOW, lifecycle: life }), 'W-PT-02');
  assert.match(w.observed, /2034-11-14/); assert.match(w.observed, /출처/);
  const wc = pick(judgeTarget(winParsed('26100', '1'), { os: 'windows', now: NOW, lifecycle: life }), 'W-PT-02');
  assert.equal(wc.result, 'unread', '클라이언트 판은 꾸러미가 있어도 수명 표에 없음');
  assert.equal(linuxEolSourced('rocky', '10.1', life).src, 'bundle');
  assert.equal(windowsEolSourced('20348', '3', life).src, 'builtin');
});

test('④ 보안 서비스 config op lifecycle — 검사 · 저장 · 재시작 뒤 · 거부 시 유지 · null · health · 호출 다섯', async () => {
  assert.deepEqual([...CALLS], ['health', 'run', 'ingest', 'query', 'config'], '호출은 다섯 가지 그대로');
  const { openOssecDb } = await import('../src/ossec/service/db.js');
  const { createHandlers } = await import('../src/ossec/service/handlers.js');
  const file = path.join(TMP, 'ossec.db');
  const db = await openOssecDb(file);
  let h = createHandlers({ db });
  assert.equal(h.health().lifecycle.kind, 'builtin');
  const table = { linux: { almalinux: { 8: '2029-05-31' } }, windows: {} };
  const r = h.config({ op: 'lifecycle', table, meta: META });
  assert.equal(r.lifecycle.kind, 'bundle');
  const hash = h.health().lifecycle.hash;
  assert.equal(hash, normLifecycleTable(table, META).hash);
  // 틀린 표 — 400 · 지금 표 유지
  assert.throws(() => h.config({ op: 'lifecycle', table: { linux: { almalinux: { 8: 'soon' } } }, meta: META }), (e) => e.status === 400);
  assert.equal(h.health().lifecycle.hash, hash);
  // table 칸이 아예 없으면 거부(실수로 내장 표로 돌지 않게)
  assert.throws(() => h.config({ op: 'lifecycle', meta: META }), (e) => e.status === 400);
  // 다시 만든 처리기(재시작)도 저장된 표를 쓴다
  h = createHandlers({ db });
  assert.equal(h.health().lifecycle.hash, hash);
  assert.equal(h.query({ view: 'overview', scope: null }).lifecycle.kind, 'bundle');
  // DB 에 손으로 틀린 값을 넣으면 읽을 때 버리고 내장 표
  db.prepare("UPDATE kv SET v = ? WHERE k = 'lifecycle'").run(JSON.stringify({ table: { linux: { x: { 9: 'bad' } } }, meta: META }));
  assert.equal(createHandlers({ db }).health().lifecycle.kind, 'builtin');
  // null → 내장 표 · 행은 지우지 않는다
  h.config({ op: 'lifecycle', table: null });
  assert.equal(h.health().lifecycle.kind, 'builtin');
  assert.ok(db.prepare("SELECT v FROM kv WHERE k = 'lifecycle'").get(), '행을 지우지 않고 바꾼다');
  db.close();
  // 판정에 쓰인다(ingest 가 judgeTarget 에 넘긴다 — 소스 확인)
  const src = fs.readFileSync(new URL('../src/ossec/service/handlers.js', import.meta.url), 'utf8');
  assert.match(src, /judgeTarget\(p, \{ os: t\.os, now: at, lifecycle: life \}\)/);
});

test('⑤ 포탈 쪽 대조 — 같으면 보내지 않음 · 설치 필요면 연결 없음 · 실패 기록', async () => {
  const doc = sampleDoc('1.20261204.7');
  const want = lifecycleForOssec(doc);
  const calls = [];
  let serviceHash = null;
  _setOssecSyncForTest({ mode: () => ({ mode: 'systemd' }), call: async (c, a) => { calls.push([c, a?.op]); if (c === 'health') return { lifecycle: { hash: serviceHash } }; if (c === 'config') { serviceHash = a.table ? want.hash : null; return {}; } throw new Error('x'); } });
  let r = await syncOssecLifecycle(doc);
  assert.equal(r.code, 'pushed'); assert.deepEqual(calls, [['health', undefined], ['config', 'lifecycle']]);
  calls.length = 0;
  r = await syncOssecLifecycle(doc);
  assert.equal(r.code, 'in-sync'); assert.deepEqual(calls, [['health', undefined]], '해시가 같으면 보내지 않는다');
  calls.length = 0;
  r = await syncOssecLifecycle(null);
  assert.equal(r.code, 'cleared'); assert.equal(serviceHash, null);
  // 설치 필요 — 아무 데도 연결하지 않는다
  calls.length = 0;
  _setOssecSyncForTest({ mode: () => ({ mode: 'needs-install', reason: 'no-unit' }), call: async (...a) => { calls.push(a); return {}; } });
  assert.equal((await syncOssecLifecycle(doc)).code, 'not-installed'); assert.equal(calls.length, 0);
  // 응답 없음 · 넣기 실패
  _setOssecSyncForTest({ mode: () => ({ mode: 'systemd' }), call: async () => { throw Object.assign(new Error('down'), { code: 'unavailable' }); } });
  assert.equal((await syncOssecLifecycle(doc)).code, 'unavailable');
  _setOssecSyncForTest({ mode: () => ({ mode: 'child' }), call: async (c) => { if (c === 'health') return { lifecycle: { hash: null } }; throw Object.assign(new Error('bad'), { status: 400 }); } });
  const f = await syncOssecLifecycle(doc);
  assert.equal(f.code, 'push-failed'); assert.equal(ossecSyncStatus().ok, false);
});
