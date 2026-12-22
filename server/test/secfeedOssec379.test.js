/**
 * test/secfeedOssec379.test.js — v3.79 꾸러미 수명 표 → OS 보안 점검(보안 서비스) 연결(사용자 결정 '기존 config 호출에 싣기').
 *
 *  ① 받는 쪽 재검사(normLifecycleTable) — 아는 칸만 · 달력 날짜 · 상한 · 원형 키 · 해시는 키 순서와 무관
 *  ② 꾸러미 → 보낼 표(lifecycleForOssec) — os-release ID · 주 번호 판 · SLES 제외 · 날짜 없는 종료 제외 · Windows 빌드 · 겹친 빌드 제외
 *  ③ 판정 — 꾸러미 표가 먼저 · 없는 판은 내장 표 · 근거 글에 출처 · 꾸러미가 없으면 글은 예전 그대로
 *  ④ 보안 서비스 config op 'lifecycle' — 검사 · 저장 · 재시작 뒤에도 · 틀리면 거부하고 지금 표 유지 · null 이면 내장 표 · health 에 출처 · 호출은 다섯 그대로
 *  ⑤ 포탈 쪽 대조(syncOssecLifecycle) — 해시가 같으면 보내지 않음 · 설치 필요면 아무 데도 연결하지 않음 · 실패 기록
 *  ⑥ 같은 Windows 빌드의 판 여럿(점검 A5-03) — 장기 지원 판 하나면 그 판 · 아니면 범위 · 후보가 모두 같은 쪽일 때만 판정 · 날짜 없는 후보면 뺌
 *  ⑦ 표가 바뀌면 저장된 수명 판정을 다시 판정(점검 A5-02) — 요약 칸 · 출처 글 · 기록은 그대로 · 옛 저장분은 '다른 표' 를 밝힘 · 화면 '읽는 방법'(A5-01)
 *  ⑧ 대조 — 도는 중에 온 새 판을 버리지 않음(A5-05) · 결과가 바뀔 때만 콘솔 · 정규화 실패는 norm-failed(A5-06) · 서비스 해시를 함께
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normLifecycleTable, lifecycleHash, lifecycleSourceOf, linuxEolSourced, windowsEolSourced, lifeBasisText, BUNDLE_LIFE_LIMITS } from '../src/ossec/lifecycle.js';
import { judgeTarget, rejudgeLifecycle, applyExceptions } from '../src/ossec/judge.js';
import { checkById } from '../src/ossec/catalog.js';
import { CALLS } from '../src/ossec/rpc.js';
import { lifecycleForOssec, lifecycleTableOf, windowsEntryOf, syncOssecLifecycle, _setOssecSyncForTest, ossecSyncStatus } from '../src/secfeed/ossecSync.js';
import { sampleDoc, eol } from './_secfeedFixtures.js';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'secfeed379os-'));
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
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
  // 표 해시 — 판 · 라벨만 바뀌면 같고(다시 판정 기준) 전체 해시는 달라진다(대조 · 보내기 기준 · 반증 O1)
  const a2 = normLifecycleTable(a.table, { ...META, version: '1.20261205.8', label: '보안 자료 꾸러미 1.20261205.8(endoflife.date)' });
  assert.equal(a2.tableHash, a.tableHash); assert.notEqual(a2.hash, a.hash);
  assert.notEqual(normLifecycleTable({ linux: { rocky: { 9: '2032-05-30', 8: '2029-05-31' } }, windows: {} }, META).tableHash, a.tableHash);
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
  // 같은 빌드(11111)가 두 판에 있고 장기 지원 표시가 없으면 범위로(판정은 후보가 모두 같은 쪽일 때만 — ⑥)
  assert.deepEqual(n.table.windows, { 20348: ['Windows Server 2022', '2031-10-14'], 9600: ['Windows Server 2012-r2', '2023-10-10'], 11111: ['Windows Server x1 · Windows Server x2', '2030-01-01', '2031-01-01'] });
  assert.equal(n.meta.version, '1.20261204.7');
  assert.equal(lifecycleForOssec(sampleDoc('1.20261204.7', { eol: [eol('vmware-esxi', '8.0', '2027-10-11')] })), null, '쓸 값이 없으면 null(내장 표)');
  assert.equal(lifecycleForOssec(null), null);
});

const linuxParsed = (id, version) => ({ items: { 'L-PT-02': { fields: { id, version } } } });
const winParsed = (build, pt = '3') => ({ items: { 'W-PT-02': { fields: { build, producttype: pt } } } });
const NOW = Date.UTC(2026, 11, 4);

test('③ 판정 — 꾸러미 표가 먼저 · 없는 판은 내장 표 · 출처는 life 칸(읽은 값에 판 번호 없음) · 출처 글', () => {
  const life = normLifecycleTable({ linux: { almalinux: { 8: '2029-05-31' }, rocky: { 10: '2035-05-31' }, ol: { 9: '2032-06-30' } }, windows: { 26100: ['Windows Server 2025', '2034-11-14'] } }, META);
  const pick = (items, id) => items.find((i) => i.id === id);
  // 내장 표(기억 기준)는 AlmaLinux 8 = 2029-03-01 — 꾸러미 값(2029-05-31)이 이긴다
  const a = pick(judgeTarget(linuxParsed('almalinux', '8.10'), { os: 'linux', now: NOW, lifecycle: life }), 'L-PT-02');
  assert.equal(a.result, 'pass'); assert.equal(a.observed, 'AlmaLinux 8 · 지원 종료 2029-05-31');
  assert.deepEqual(a.life, { src: 'bundle', hash: life.tableHash });
  assert.deepEqual(a.fields, { id: 'almalinux', version: '8.10' }, '다시 판정하려고 읽은 칸을 함께 둔다');
  // 읽은 값에 꾸러미 판 번호 · 출처 글이 없다 — 판이 바뀌어도 '실패한 대상의 읽은 값' 이 쪼개지지 않게(A5-04)
  const a2 = pick(judgeTarget(linuxParsed('almalinux', '8.10'), { os: 'linux', now: NOW, lifecycle: normLifecycleTable(life.table, { ...META, version: '1.20261205.1' }) }), 'L-PT-02');
  assert.equal(a2.observed, a.observed);
  assert.equal(/출처|꾸러미|내장 표/.test(a.observed), false);
  // 꾸러미에 없는 판(rocky 9) → 내장 표 · life.src builtin(그때 꾸러미 표가 있었음 — hash)
  const b = pick(judgeTarget(linuxParsed('rocky', '9.4'), { os: 'linux', now: NOW, lifecycle: life }), 'L-PT-02');
  assert.match(b.observed, /2032-05-31/); assert.deepEqual(b.life, { src: 'builtin', hash: life.tableHash });
  // 꾸러미가 없으면 내장 표 · hash null
  const c = pick(judgeTarget(linuxParsed('almalinux', '8.10'), { os: 'linux', now: NOW }), 'L-PT-02');
  assert.match(c.observed, /2029-03-01/); assert.deepEqual(c.life, { src: 'builtin', hash: null });
  // 어느 표에도 없는 판 — 못 읽음 · life.src null
  const z = pick(judgeTarget(linuxParsed('sles', '15.5'), { os: 'linux', now: NOW, lifecycle: life }), 'L-PT-02');
  assert.equal(z.result, 'unread'); assert.equal(z.life.src, null);
  // Oracle Linux 이름(A5-08)
  const o = pick(judgeTarget(linuxParsed('ol', '9.4'), { os: 'linux', now: NOW, lifecycle: life }), 'L-PT-02');
  assert.equal(o.observed, 'Oracle Linux 9 · 지원 종료 2032-06-30');
  // 지난 날짜면 실패 — 꾸러미 날짜 기준 · '(지남)' 은 날짜 바로 뒤
  const d = pick(judgeTarget(linuxParsed('almalinux', '8'), { os: 'linux', now: Date.UTC(2029, 3, 1), lifecycle: life }), 'L-PT-02');
  assert.equal(d.result, 'pass', '내장 표(3월 1일)라면 지났지만 꾸러미(5월 31일) 기준으로는 아직');
  const d2 = pick(judgeTarget(linuxParsed('almalinux', '8'), { os: 'linux', now: Date.UTC(2029, 6, 1), lifecycle: life }), 'L-PT-02');
  assert.equal(d2.result, 'fail'); assert.equal(d2.observed, 'AlmaLinux 8 · 지원 종료 2029-05-31(지남)');
  // 출처 글(화면 '읽는 방법' 끝)
  assert.equal(lifeBasisText(a.life, life), `이 판정: ${META.label}`);
  // 내장 표 출처 글은 2026-12-12 제조사 문서 대조 뒤의 글(사용자 결정 — 예전 '기억 기준') — 글 하나(BUILTIN_LABEL)
  assert.equal(lifeBasisText(b.life, life), '이 판정: 내장 표(제조사 문서와 대조 2026-12-12 — 일부 줄은 대조 못 함) · 꾸러미 수명 표에 이 판의 종료일이 없음');
  assert.equal(lifeBasisText(c.life, null), '이 판정: 내장 표(제조사 문서와 대조 2026-12-12 — 일부 줄은 대조 못 함)');
  assert.equal(lifeBasisText(null, null), '이 판정: 내장 표(제조사 문서와 대조 2026-12-12 — 일부 줄은 대조 못 함)', 'v3.78 저장분 = 내장 표');
  assert.match(lifeBasisText(null, life), /지금 수명 표와 다른 표로 판정했습니다\(다음 점검 때/, '옛 저장분 · 지금은 꾸러미 표');
  assert.match(lifeBasisText(c.life, life, { hasFields: true }), /다시 판정하는 중/);
  assert.match(lifeBasisText(a.life, null), /그때의 보안 자료 꾸러미 수명 표 — 지금 수명 표와 다른 표/);
  // Windows
  const w = pick(judgeTarget(winParsed('26100'), { os: 'windows', now: NOW, lifecycle: life }), 'W-PT-02');
  assert.equal(w.observed, 'Windows Server 2025 · 지원 종료 2034-11-14'); assert.equal(w.life.src, 'bundle');
  assert.deepEqual(w.fields, { build: '26100', producttype: '3' });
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

test('⑥ 같은 Windows 빌드의 판 여럿 — 장기 지원 판 하나 · 범위 · 후보가 모두 같은 쪽일 때만 판정', () => {
  const W = (cycle, date, over = {}) => eol('windows-server', cycle, date, { label: `Windows Server ${cycle}`, ...over });
  // 실제 표본 모양: 17763 = 1809-sac(2020-11-10 · lts 없음) · 2019(2029-01-09 · lts) / 3790 = 2003(lts) · 2003-sp1(lts false) · 2003-sp2(lts)
  const doc = sampleDoc('1.20261204.7', { eol: [
    W('1809-sac', '2020-11-10', { latest: '10.0.17763' }), W('2019', '2029-01-09', { latest: '10.0.17763', lts: true }),
    W('2003', '2007-04-10', { latest: '5.2.3790', lts: true }), W('2003-sp1', '2009-04-14', { latest: '5.2.3790', lts: false }), W('2003-sp2', '2015-07-14', { latest: '5.2.3790', lts: true }),
    W('a', '2030-01-01', { latest: '10.0.30001' }), W('b', true, { latest: '10.0.30001' }),
    W('c', '2030-01-01', { latest: '10.0.30002' }), W('d', '2030-01-01', { latest: '10.0.30002' }),
  ] });
  const t = lifecycleForOssec(doc).table.windows;
  assert.deepEqual(t['17763'], ['Windows Server 2019', '2029-01-09'], '장기 지원 판이 하나면 그 판');
  assert.deepEqual(t['3790'], ['Windows Server 2003 · Windows Server 2003-sp1 · Windows Server 2003-sp2', '2007-04-10', '2015-07-14'], '장기 지원 판이 둘이면 범위');
  assert.equal(Object.hasOwn(t, '30001'), false, '날짜 없는 후보가 끼면 뺀다');
  assert.deepEqual(t['30002'], ['Windows Server c · Windows Server d', '2030-01-01'], '후보의 날짜가 같으면 한 날짜');
  // lts 가 없는 옛 꾸러미면 17763 은 범위 — 일부만 지났으면 못 읽음(내장 표의 2019 추측으로 넘어가지 않는다 · '꾸러미에 없는 판' 이라 말하지 않는다)
  const noLts = lifecycleForOssec(sampleDoc('1.20261204.7', { eol: [W('1809-sac', '2020-11-10', { latest: '10.0.17763' }), W('2019', '2029-01-09', { latest: '10.0.17763' })] }));
  assert.deepEqual(noLts.table.windows['17763'], ['Windows Server 1809-sac · Windows Server 2019', '2020-11-10', '2029-01-09']);
  const pick = (life, build, now) => judgeTarget(winParsed(build), { os: 'windows', now, lifecycle: life }).find((i) => i.id === 'W-PT-02');
  const u = pick(noLts, '17763', NOW);
  assert.equal(u.result, 'unread'); assert.match(u.reason, /판이 여럿이고 일부만 지원이 끝났습니다/); assert.equal(u.life.src, 'bundle');
  assert.equal(pick(noLts, '17763', Date.UTC(2020, 0, 1)).result, 'pass', '후보가 모두 지원 중이면 통과');
  const f = pick(noLts, '17763', Date.UTC(2029, 5, 1));
  assert.equal(f.result, 'fail'); assert.match(f.observed, /2020-11-10~2029-01-09\(같은 빌드의 판 여럿\)\(모두 지남\)$/);
  // 3790 은 모두 지났다 → 실패(예전에는 빼서 못 읽음이었다)
  assert.equal(pick(lifecycleForOssec(doc), '3790', NOW).result, 'fail');
  // 범위 항목의 받는 쪽 검사 — 늦은 날이 이른 날보다 뒤여야 · 날짜 형식
  assert.equal(normLifecycleTable({ windows: { 17763: ['x', '2029-01-09', '2020-11-10'] } }, META).ok, false);
  assert.equal(normLifecycleTable({ windows: { 17763: ['x', '2029-01-09', '2029-01-09'] } }, META).ok, false);
  assert.equal(normLifecycleTable({ windows: { 17763: ['x', '2020-11-10', '2029-02-30'] } }, META).ok, false);
  assert.equal(normLifecycleTable({ windows: { 17763: ['x', '2020-11-10', '2029-01-09', 'y'] } }, META).ok, false);
  assert.equal(normLifecycleTable({ windows: { 17763: ['x', '2020-11-10', '2029-01-09'] } }, META).ok, true);
  assert.equal(windowsEntryOf([{ cycle: 'a', label: null, eol: true }]), null);
});

const NONCE = 'a1b2c3d4e5f60718';
const linuxOut = (id, version) => [`OSSEC1 H nonce=${NONCE} pid=9 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-04 names root', `OSSEC1 V L-PT-02 id ${id}`, `OSSEC1 V L-PT-02 version ${version}`, 'OSSEC1 END'].join('\n');
const until = async (fn, n = 500) => { for (let i = 0; i < n; i++) { if (fn()) return true; await new Promise((r) => setImmediate(r)); } return false; };

test('⑦ 표가 바뀌면 저장된 수명 판정을 다시 판정 — 요약 칸 · 출처 글 · 기록 그대로 · 옛 저장분 · 읽는 방법', async () => {
  const { openOssecDb } = await import('../src/ossec/service/db.js');
  const { createHandlers } = await import('../src/ossec/service/handlers.js');
  const db = await openOssecDb(path.join(TMP, 'rejudge.db'));
  const T0 = Date.UTC(2026, 11, 4);
  const h = createHandlers({ db, now: () => T0 });
  const tgt = (id) => ({ id: `vm|vcA|${id}`, vcenterId: 'vcA', name: id, os: 'linux', kind: 'vm' });
  // 내장 표로 판정 — AlmaLinux 8 내장 표 2029-03-01(통과) · CentOS 8 내장 표 2021-12-31(실패)
  h.ingest({ runId: 'r1', target: tgt('alma'), nonce: NONCE, output: { stdout: linuxOut('almalinux', '8.10'), stderr: '' } });
  h.ingest({ runId: 'r1', target: tgt('cent'), nonce: NONCE, output: { stdout: linuxOut('centos', '8'), stderr: '' } });
  // 옛 저장분 흉내(v3.78 — 읽은 칸 · 출처 없음)
  h.ingest({ runId: 'r1', target: tgt('old'), nonce: NONCE, output: { stdout: linuxOut('almalinux', '8.10'), stderr: '' } });
  const oldRow = db.prepare('SELECT items FROM latest WHERE target_id = ?').get('vm|vcA|old');
  db.prepare('UPDATE latest SET items = ? WHERE target_id = ?').run(JSON.stringify(JSON.parse(oldRow.items).map(({ id, r, o, why }) => ({ id, r, o, ...(why ? { why } : {}) }))), 'vm|vcA|old');
  const stored = JSON.parse(db.prepare('SELECT items FROM latest WHERE target_id = ?').get('vm|vcA|alma').items).find((i) => i.id === 'L-PT-02');
  assert.deepEqual(stored.f, { id: 'almalinux', version: '8.10' }); assert.equal(stored.ls, 'builtin'); assert.equal(stored.lh, null);
  const histN = db.prepare('SELECT COUNT(*) AS n FROM history').get().n;
  const failBefore = db.prepare('SELECT fail FROM latest WHERE target_id = ?').get('vm|vcA|cent').fail;
  // 꾸러미 표: AlmaLinux 8 = 2026-01-01(지남 — 실패로 바뀜) · CentOS 8 = 2030-01-01(통과로 바뀜 — 표 날짜가 그렇다고 하면)
  h.config({ op: 'lifecycle', table: { linux: { almalinux: { 8: '2026-01-01' }, centos: { 8: '2030-01-01' } }, windows: {} }, meta: META });
  assert.ok(await until(() => h.health().lifecycleRejudge.state === 'idle'), '다시 판정이 끝난다');
  const life = normLifecycleTable({ linux: { almalinux: { 8: '2026-01-01' }, centos: { 8: '2030-01-01' } }, windows: {} }, META);
  const rowOf = (id) => db.prepare('SELECT * FROM latest WHERE target_id = ?').get(`vm|vcA|${id}`);
  const ptOf = (id) => JSON.parse(rowOf(id).items).find((i) => i.id === 'L-PT-02');
  assert.equal(ptOf('alma').r, 'fail'); assert.equal(ptOf('alma').o, 'AlmaLinux 8 · 지원 종료 2026-01-01(지남)'); assert.equal(ptOf('alma').ls, 'bundle'); assert.equal(ptOf('alma').lh, life.tableHash);
  assert.equal(ptOf('cent').r, 'pass');
  assert.equal(rowOf('cent').fail, failBefore - 1, '요약 칸도 다시 센다');
  assert.equal(rowOf('alma').high_fail, 1);
  assert.equal(ptOf('old').r, 'pass', '읽은 칸이 없는 옛 저장분은 그대로');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM history').get().n, histN, '기록은 고치지 않는다');
  assert.deepEqual(Object.keys(h.health().lifecycleRejudge).sort(), ['at', 'error', 'state'], 'health 에 대상 수를 싣지 않는다(범위 계정 화면에 새지 않게)');
  // 화면 — 대상 상세 '읽는 방법' 끝에 표 출처(A5-01 · A5-02)
  const view = (id) => h.query({ view: 'target', scope: null, detail: true, params: { id: `vm|vcA|${id}` } }).items.find((i) => i.id === 'L-PT-02');
  assert.match(view('alma').readHow, new RegExp(`이 판정: ${META.label.replace(/[()]/g, '\\$&')}\\.$`));
  assert.match(view('old').readHow, /지금 수명 표와 다른 표로 판정했습니다\(다음 점검 때 지금 표로 다시 판정\)/);
  assert.equal(/내장 수명 표와 견줍니다/.test(checkById.get('L-PT-02').readHow), false, '목록 문구가 내장 표만 말하지 않는다');
  assert.match(checkById.get('W-PT-02').readHow, /보안 자료 꾸러미의 수명 표/);
  const ck = h.query({ view: 'check', scope: null, detail: true, params: { id: 'L-PT-02' } });
  assert.match(ck.check.readHow, /지금 표: 보안 자료 꾸러미 1\.20261204\.7/);
  // 실패한 대상의 읽은 값 — 판 번호로 쪼개지지 않는다
  assert.deepEqual(ck.observedTop.map((x) => x.value), ['AlmaLinux 8 · 지원 종료 2026-01-01(지남)']);
  // 같은 표를 다시 보내면 다시 판정하지 않는다 · 내장 표로 돌리면 다시 판정
  h.config({ op: 'lifecycle', table: life.table, meta: META });
  assert.equal(h.health().lifecycleRejudge.state, 'idle', '같은 표면 다시 판정을 시작하지 않는다');
  // 판 · 라벨만 바뀐 새 꾸러미(같은 수명 자료) — 다시 판정 0행 · 화면 라벨은 새 판 · '다른 표' 라고 하지 않는다(반증 O1)
  const META2 = { ...META, version: '1.20261205.8', builtAt: '2026-12-05T00:00:00.000Z', label: '보안 자료 꾸러미 1.20261205.8(endoflife.date)' };
  const snap = () => JSON.stringify(db.prepare('SELECT target_id, items, score, fail, high_fail FROM latest ORDER BY target_id').all());
  const before = snap(); const ch0 = db.prepare('SELECT total_changes() AS n').get().n;
  h.config({ op: 'lifecycle', table: life.table, meta: META2 });
  assert.equal(h.health().lifecycleRejudge.state, 'idle', '판만 바뀌면 다시 판정을 시작하지 않는다');
  await until(() => false, 20);
  assert.equal(snap(), before, '행이 그대로');
  assert.equal(db.prepare('SELECT total_changes() AS n').get().n - ch0, 1, '바뀐 것은 저장된 표 한 행(kv)뿐');
  assert.equal(h.health().lifecycle.version, '1.20261205.8', '지금 표는 새 판을 말한다');
  assert.notEqual(h.health().lifecycle.hash, normLifecycleTable(life.table, META).hash, '전체 해시는 새 판 — 대조가 다시 보내지 않게');
  assert.match(view('alma').readHow, /이 판정: 보안 자료 꾸러미 1\.20261205\.8\(endoflife\.date\)\.$/);
  assert.equal(/다른 표/.test(view('alma').readHow), false);
  h.config({ op: 'lifecycle', table: null });
  assert.ok(await until(() => h.health().lifecycleRejudge.state === 'idle'));
  assert.equal(ptOf('alma').r, 'pass'); assert.equal(ptOf('alma').ls, 'builtin'); assert.equal(ptOf('alma').lh, null);
  // 순수 함수 — 읽은 칸이 없거나 예외가 얹힌 항목은 그대로
  const items = [{ id: 'L-PT-02', result: 'pass', observed: 'x' }, { id: 'L-AC-04', result: 'pass', observed: 'root', fields: { names: 'root' } }];
  assert.equal(rejudgeLifecycle(items, { now: T0, lifecycle: life }).changed, false);
  // 예외가 얹혀도 어느 표로 판정했는지(life)를 잃지 않는다
  const ex = applyExceptions([{ id: 'L-PT-02', result: 'pass', observed: 'x', life: { src: 'bundle', hash: 'h' } }], new Map([['L-PT-02', { until: T0 + 86_400_000, reason: 'r' }]]), T0);
  assert.equal(ex[0].result, 'exception'); assert.deepEqual(ex[0].life, { src: 'bundle', hash: 'h' });
  const back = applyExceptions(ex, new Map(), T0);
  assert.equal(back[0].result, 'pass'); assert.deepEqual(back[0].life, { src: 'bundle', hash: 'h' });
  db.close();
});

test('⑧ 대조 — 도는 중의 새 판을 버리지 않음 · 바뀔 때만 콘솔 · 정규화 실패 · 서비스 해시', async () => {
  const A = sampleDoc('1.20261204.7');
  const B = sampleDoc('1.20261205.1', { eol: [eol('rhel', '9', '2032-05-31'), eol('rhel', '10', '2035-05-31')] });
  const hA = lifecycleForOssec(A).hash; const hB = lifecycleForOssec(B).hash;
  let svc = null; const pushed = []; const logs = [];
  let release; const gate = new Promise((r) => { release = r; });
  const log = { log: (m) => logs.push(['log', m]), warn: (m) => logs.push(['warn', m]) };
  _setOssecSyncForTest({ log, mode: () => ({ mode: 'systemd' }), call: async (c, a) => {
    if (c === 'health') { await gate; return { lifecycle: { hash: svc } }; }
    if (c === 'config') { pushed.push(a.meta?.version ?? null); svc = a.table ? normLifecycleTable(a.table, a.meta).hash : null; return { lifecycle: { hash: svc } }; }
    throw new Error('x');
  } });
  const p1 = syncOssecLifecycle(A);
  const p2 = syncOssecLifecycle(B);   // A 가 도는 중 — 버리지 않고 기억했다가 다시
  release();
  await p1; const r2 = await p2;
  assert.deepEqual(pushed, ['1.20261204.7', '1.20261205.1'], '새 판도 넘긴다');
  // 같은 수명 자료 · 판만 바뀐 꾸러미도 보낸다(전체 해시 기준 — 화면의 '지금 표' 가 새 판을 말하게 · 다시 판정은 보안 서비스가 표 해시로 거른다)
  const B2 = { ...B, version: '1.20261206.3' };
  assert.equal(lifecycleForOssec(B2).tableHash, lifecycleForOssec(B).tableHash);
  const rB2 = await syncOssecLifecycle(B2);
  assert.equal(rB2.code, 'pushed'); assert.equal(pushed.at(-1), '1.20261206.3');
  await syncOssecLifecycle(B);
  assert.equal(r2.hash, hB); assert.equal(r2.serviceHash, hB); assert.equal(ossecSyncStatus().hash, hB);
  assert.notEqual(hA, hB);
  // 같은 결과 반복은 콘솔에 다시 찍지 않는다
  const n0 = logs.length;
  await syncOssecLifecycle(B); await syncOssecLifecycle(B);
  assert.equal(logs.length, n0 + 1, 'pushed → in-sync 바뀜만 한 줄');
  await syncOssecLifecycle(B);
  assert.equal(logs.length, n0 + 1);
  // 실패는 warn · 같은 실패 반복은 한 줄
  _setOssecSyncForTest({ log, mode: () => ({ mode: 'systemd' }), call: async () => { throw Object.assign(new Error('down'), { code: 'unavailable' }); } });
  const n1 = logs.length;
  await syncOssecLifecycle(B); await syncOssecLifecycle(B);
  assert.equal(logs.length, n1 + 1); assert.equal(logs.at(-1)[0], 'warn');
  // 포탈 쪽 정규화 실패 — 'cleared' 가 아니라 norm-failed(실패) · 깨진 표는 보내지 않고 내장 표로
  const many = sampleDoc('1.20261204.7', { eol: Array.from({ length: BUNDLE_LIFE_LIMITS.windows + 1 }, (_, i) => eol('windows-server', `c${i}`, '2030-01-01', { latest: `10.0.${10000 + i}` })) });
  assert.equal(lifecycleTableOf(many).want, null); assert.match(lifecycleTableOf(many).error, /상한/);
  svc = 'old-hash'; const sent = [];
  _setOssecSyncForTest({ log, mode: () => ({ mode: 'child' }), call: async (c, a) => { if (c === 'health') return { lifecycle: { hash: svc } }; sent.push(a.table); svc = null; return { lifecycle: { hash: null } }; } });
  const nf = await syncOssecLifecycle(many);
  assert.equal(nf.code, 'norm-failed'); assert.equal(nf.ok, false); assert.deepEqual(sent, [null], '깨진 표 대신 내장 표로'); assert.equal(nf.serviceHash, null);
  assert.equal(logs.at(-1)[0], 'warn');
});

