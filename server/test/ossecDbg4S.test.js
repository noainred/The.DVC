/**
 * OS 보안 점검 — 디버깅 4회차 S 묶음(반증 3회차 V1): 수명 표를 바꾼 뒤의 **다시 판정**이 우리 규칙을 지키는지.
 * 3회차 반증에서 아래 변이가 ossec · secfeed 시험 169건을 모두 통과했다(지금 코드는 맞다 — 시험의 틈). 시험 이름의 꼬리표가 그 변이다.
 *  K13 관리자 아님 대상의 요약 · K14 점수 상태(판정 부족 ↔ 점수) · K4 · K5 조회 캐시(바꾼 직후 → 끝난 뒤 순서) · K16 · K16b 조각(시간 예산 · 행 상한) ·
 *  K24 다시 판정의 기준 시각(사용자 결정 2026-12-12 뒤 — 그 차례의 지금 시각 · 수집 시각은 바꾸지 않음) · G11 표 근거(ls · lh)만 바뀐 행도 고친다.
 * 처리기 시계는 주입(고정 시각 — 정시 경계에서 떨어뜨림 · docs/rules/common.md). 조각 시험만 전역 performance.now 를 한 틱 동안 바꾼다(끝나면 되돌림).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openOssecDb } from '../src/ossec/service/db.js';
import { createHandlers } from '../src/ossec/service/handlers.js';
import { normLifecycleTable } from '../src/ossec/lifecycle.js';

const T0 = Date.UTC(2026, 11, 4, 12, 30);
const DAY = 86_400_000;
const NONCE = 'a1b2c3d4e5f60718';
const META = { version: '1.20261204.7', builtAt: '2026-12-04T00:00:00.000Z', label: '보안 자료 꾸러미 1.20261204.7(시험)' };
const tick = () => new Promise((r) => setImmediate(r));
const until = async (fn, n = 20000) => { for (let i = 0; i < n; i++) { if (fn()) return true; await tick(); } return false; };

/**
 * 리눅스 출력. 기본 = 판정 6(L-AC-01 · L-AC-03 · L-AC-04 · L-SSH-01 · L-SSH-02 · L-PT-02) + 해당 없음 1(L-SV-01) + 출력에 없음 2.
 * lean: 해당 4(L-AC-01 · L-AC-04 판정 · L-SSH-02 출력에 없음 · L-PT-02) · 나머지 해당 없음 — L-PT-02 가 못 읽음이면 판정 2/4(판정 부족) · 판정이면 3/4.
 */
function linuxOut({ uid = 0, id = 'almalinux', version = '8.10', lean = false } = {}) {
  const head = `OSSEC1 H nonce=${NONCE} pid=9 os=linux uid=${uid} v=1`;
  const pt = [`OSSEC1 V L-PT-02 id ${id}`, `OSSEC1 V L-PT-02 version ${version}`];
  if (lean) {
    return [head, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ', 'OSSEC1 V L-AC-04 names root',
      'OSSEC1 N L-AC-03', 'OSSEC1 N L-SSH-01', 'OSSEC1 N L-FS-02', 'OSSEC1 N L-SV-01', 'OSSEC1 N L-PT-01', ...pt, 'OSSEC1 END'].join('\n');
  }
  return [head, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ', 'OSSEC1 V L-AC-03 module pam_faillock', 'OSSEC1 V L-AC-03 pam_deny 5',
    'OSSEC1 V L-AC-04 names root', 'OSSEC1 V L-SSH-01 permitrootlogin no', 'OSSEC1 V L-SSH-02 permitemptypasswords no', 'OSSEC1 N L-SV-01', ...pt, 'OSSEC1 END'].join('\n');
}
const tgt = (n, vc = 'vcA') => ({ id: `vm|${vc}|u-${n}`, vcenterId: vc, name: `vm-${n}`, os: 'linux', kind: 'vm' });

async function mk() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg4s-'));
  const db = await openOssecDb(path.join(d, 'ossec.db'));
  const clock = { t: T0 };
  const h = createHandlers({ db, now: () => clock.t, startedAt: T0 });
  const ingest = (t, o = {}) => h.ingest({ runId: 'r1', target: t, nonce: NONCE, output: { stdout: linuxOut(o), stderr: '' } });
  const row = (id) => db.prepare('SELECT * FROM latest WHERE target_id = ?').get(id);
  const pt = (id) => JSON.parse(row(id).items).find((i) => i.id === 'L-PT-02');
  const setTable = (table) => h.config({ op: 'lifecycle', table, meta: META });
  const idle = () => until(() => h.health().lifecycleRejudge.state === 'idle');
  const q = (view, params) => h.query({ view, scope: { vcenters: null }, detail: true, params });
  const close = () => { try { db.close(); } catch { /* */ } try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } };
  h.run({ phase: 'begin', id: 'r1', trigger: 'manual', actor: 'admin', planned: 1 });
  return { db, h, clock, ingest, row, pt, setTable, idle, q, close };
}
/** AlmaLinux 8 을 끝난 판으로(내장 표는 2029-03-01 — 통과) */
const EXPIRED = { linux: { almalinux: { 8: '2026-01-01' } }, windows: {} };

test('V1-K13 다시 판정 — 관리자 아닌 계정으로 읽은 대상은 표가 바뀌어도 점수 없음(noadmin) 그대로 · 관리자 대상만 점수가 바뀐다', async () => {
  const x = await mk();
  try {
    x.ingest(tgt(1), { uid: 1000 });
    x.ingest(tgt(2), { uid: 0 });
    assert.deepEqual([x.row('vm|vcA|u-1').score_state, x.row('vm|vcA|u-1').score], ['noadmin', null]);
    assert.equal(x.row('vm|vcA|u-2').score, 100);
    x.setTable(EXPIRED);
    assert.ok(await x.idle());
    assert.equal(x.pt('vm|vcA|u-1').r, 'fail', '관리자 아님 대상도 수명 항목은 다시 판정됐다(전제)');
    assert.deepEqual([x.row('vm|vcA|u-1').score_state, x.row('vm|vcA|u-1').score], ['noadmin', null], '다시 판정이 관리자 아님 대상에 점수를 만들지 않는다');
    assert.equal(x.q('target', { id: 'vm|vcA|u-1' }).scoreState, 'noadmin');
    assert.deepEqual([x.row('vm|vcA|u-2').score_state, x.row('vm|vcA|u-2').score], ['ok', 83]);
    const t = x.q('overview').totals;
    assert.deepEqual([t.noAdmin, t.scored], [1, 1]);
  } finally { x.close(); }
});

test('V1-K14 다시 판정 — 못 읽음 → 판정으로 바뀌어 판정 비율이 문턱을 넘으면 점수 상태도 판정 부족 → 점수로(되돌리면 다시 판정 부족)', async () => {
  const x = await mk();
  try {
    const t = tgt(1);
    x.ingest(t, { lean: true, id: 'fedora', version: '40' });   // 내장 표에 fedora 없음 → L-PT-02 못 읽음 → 판정 2/4
    assert.equal(x.pt(t.id).r, 'unread');
    assert.deepEqual([x.row(t.id).score_state, x.row(t.id).score], ['insufficient', null]);
    x.setTable({ linux: { fedora: { 40: '2099-01-01' } }, windows: {} });
    assert.ok(await x.idle());
    assert.equal(x.pt(t.id).r, 'pass');
    assert.deepEqual([x.row(t.id).score_state, x.row(t.id).score], ['ok', 100], '판정 3/4 — 점수 상태를 고친다');
    assert.equal(x.q('overview').totals.insufficient, 0);
    x.setTable(null);   // 내장 표로 — 다시 못 읽음
    assert.ok(await x.idle());
    assert.equal(x.pt(t.id).r, 'unread');
    assert.deepEqual([x.row(t.id).score_state, x.row(t.id).score], ['insufficient', null]);
  } finally { x.close(); }
});

test('V1-K4 · K5 조회 캐시 — 표를 바꾼 직후 조회는 새 표 출처를 · 다시 판정이 끝난 뒤 조회(같은 시각 · 캐시 시한 안)는 새 판정을 보인다', async () => {
  const x = await mk();
  try {
    x.ingest(tgt(1)); x.ingest(tgt(2));
    const ov0 = x.q('overview');
    assert.equal(ov0.lifecycle.kind, 'builtin'); assert.equal(ov0.totals.highFailTargets, 0);
    x.setTable(EXPIRED);
    // 다시 판정은 다음 틱부터 — 지금은 행이 그대로지만 출처는 새 표(캐시가 표 바꾸기를 따라간다 · K5)
    assert.equal(x.h.health().lifecycleRejudge.state, 'running');
    const ov1 = x.q('overview');
    assert.equal(ov1.lifecycle.kind, 'bundle', '바꾼 직후 — 옛 캐시(내장 표)를 내지 않는다');
    assert.equal(ov1.totals.highFailTargets, 0, '아직 다시 판정 전');
    assert.ok(await x.idle());
    const ov2 = x.q('overview');   // 시계는 그대로(캐시 10초 안) — 다시 판정이 캐시를 비워야 새 판정이 보인다(K4)
    assert.equal(ov2.totals.highFailTargets, 2, '끝난 뒤 — 바꾼 직후의 캐시를 내지 않는다');
    assert.equal(x.q('check', { id: 'L-PT-02' }).failing.length, 2);
  } finally { x.close(); }
});

// 사용자 결정 2026-12-12 '수명 항목 매일 다시 판정'(반증 10회차 남긴 것 2): 예전 이 시험은 '표만 바꾼 재판정은 그 행의 수집 시각으로' 를 고정했다 — 그 규칙 때문에
// 주기 점검이 꺼져 있으면 '지난 종료일 + 통과' 가 무기한 남았다. 이제 다시 판정(표 바뀜 · 기동 · 매일)은 **그 차례의 지금 시각**으로 견준다(수집 시각은 바꾸지 않음).
test('V1-K24 다시 판정의 기준 시각은 그 차례의 지금 시각 — 표를 바꾼 뒤 지원 종료가 지났으면 실패 · 수집 시각은 그대로', async () => {
  const x = await mk();
  try {
    const t = tgt(1);
    x.ingest(t);                         // T0(2026-12) 수집
    x.clock.t = T0 + 400 * DAY;          // 2028-01 — 표의 종료일(2027-06-01) 뒤
    x.setTable({ linux: { almalinux: { 8: '2027-06-01' } }, windows: {} });
    assert.ok(await x.idle());
    const it = x.pt(t.id);
    assert.equal(it.ls, 'bundle', '새 표로 다시 판정됐다(전제)');
    assert.equal(it.r, 'fail', '그 차례의 지금 시각(2028-01) 기준 — 지원 종료 뒤');
    assert.match(it.o, /2027-06-01\(지남\)/);
    assert.equal(x.row(t.id).at, T0, '수집 시각을 바꾸지 않는다');
    assert.equal(x.h.health().lifecycleBasisAt, T0 + 400 * DAY, '그 차례의 기준 시각을 남긴다(화면 \'점검 시각 기준\' 의 근거)');
  } finally { x.close(); }
});

test('V1-G11 다시 판정 — 결과 · 읽은 값이 같아도 표 근거(ls · lh)가 바뀐 행은 고친다(화면의 \'다른 표로 판정\' 이 남지 않게)', async () => {
  const x = await mk();
  try {
    const t = tgt(1);
    x.ingest(t);
    assert.deepEqual([x.pt(t.id).ls, x.pt(t.id).lh ?? null, x.pt(t.id).r], ['builtin', null, 'pass']);
    const SAME = { linux: { almalinux: { 8: '2029-03-01' } }, windows: {} };   // 내장 표와 같은 날짜 — 결과는 그대로 통과
    x.setTable(SAME);
    assert.ok(await x.idle());
    const it = x.pt(t.id);
    assert.equal(it.r, 'pass');
    assert.equal(it.ls, 'bundle', '판정 근거가 꾸러미 표로');
    assert.equal(it.lh, normLifecycleTable(SAME, META).tableHash, '그 표의 해시');
  } finally { x.close(); }
});

/* ── 조각 — 한 조각(한 틱)에 다시 판정하는 행 수 ─────────────────────────────────────────────── */
const ROWS = 600;   // 행 상한(400)보다 많게
async function firstSlice(nowStub) {
  const x = await mk();
  try {
    for (let i = 0; i < ROWS; i++) x.ingest(tgt(i));
    const life = normLifecycleTable(EXPIRED, META);
    const written = () => x.db.prepare('SELECT items FROM latest').all().filter((r) => JSON.parse(r.items).find((i) => i.id === 'L-PT-02').lh === life.tableHash).length;
    const orig = performance.now;
    let n;
    try {
      performance.now = nowStub();
      x.setTable(EXPIRED);
      await tick();                     // 첫 조각(표를 바꿀 때 setImmediate 로 걸림)만 돈다
      n = written();
    } finally { performance.now = orig; }
    assert.ok(await x.idle());
    assert.equal(written(), ROWS, '끝까지 돌면 전부');
    return n;
  } finally { x.close(); }
}
test('V1-K16b 조각의 행 상한 — 시간이 흐르지 않아도(시간 예산에 닿지 않아도) 한 조각은 행 상한까지만 쓴다', async () => {
  const n = await firstSlice(() => { const t = performance.now(); return () => t; });
  assert.ok(n > 0 && n <= 400, `첫 조각 ${n}행 — 0 보다 많고 행 상한 400 이하`);
});
test('V1-K16 조각의 시간 예산 — 시간이 흐르면 행 상한 전에 조각을 끝내고 다음 틱으로 넘긴다', async () => {
  const n = await firstSlice(() => { let t = performance.now(); return () => { t += 1; return t; }; });   // 부를 때마다 1ms
  assert.ok(n > 0 && n <= 20, `첫 조각 ${n}행 — 예산(15ms)을 부를 때마다 1ms 로 세면 20행 이하`);
});
