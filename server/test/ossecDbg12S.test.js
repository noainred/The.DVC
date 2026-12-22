/**
 * OS 보안 점검 — 디버깅 12회차 S 묶음(보안 서비스 · 판정 · 라우트). 반증 보고 dbg12 S.md 의 S12-1 ~ S12-5 · R12-L3 의 S 몫 · 계약 C8 의 S 몫.
 *
 *  S12-1 같은 슬롯 한 번 더가 그 대상을 못 읽음으로 넣어도 끊긴 회차가 판정한 실패가 '알려진 실패' 로 남는다(건너뛰기는 이번 결과가 판정됐을 때만) ·
 *        다음 주 회차는 끊긴 회차의 결과와 견준다 · 11회차 장면(새로 실패 1 · 대비 -17)은 그대로.
 *  S12-2 잇는 고리 전체 — 두 번 끊긴 뒤 세 번째 회차도 첫 끊긴 회차를 건너뛴다 · 고리 사이에 못 읽음이 끼어도(고리 안 · 사이에 낀 수동 회차) 그 앞의 온전한 판정을 잃지 않는다.
 *  S12-3 시작 표지 — 놓을 때 owner 를 아직 쓰지 않은 남의 새 표지를 지우지 않는다 · owner 를 못 쓴 내 표지는 지운다(P04).
 *  S12-4 3만 대상 조회 — 조각 + 시간 양보(사용자 결정 3): 동기 판 = 양보 판(같은 코어) · 쓰기와 섞여도 시작 순간의 스냅샷 · 세대 · 캐시 · 합류 규칙 ·
 *        최장 정지를 비율로(절대 시간 아님) · 대상 목록 정렬은 예전(Array.prototype.sort)과 같은 순서 · health 의 대상 수는 예전 셈과 같다.
 *  S12-5 살아남은 변이 P02(시계 역행 가드) · P03(이력 basis 는 견준 줄 하나) · P04(owner 못 씀) + S12-1 장면 고정.
 *  R12-L3 -spent 실패 글이 수동 · 주기 둘 다에 맞는다.
 *  C8    정지 대상 선택 돌려주기 — 회차 칸은 허용 목록(retryStopped · clientRef · id · started · trigger 는 모든 판본) · POST /run 202 의 retryStopped ·
 *        화면 표지 clientRef(형식 밖은 무시 · 실행기에 넘기고 202 에 되돌림 · 감사 로그에는 없음 — 메인 결정: 시계 폭 대신 표지 대조).
 * 기준 시각은 실제 시각을 정시 경계로 떨어뜨려 고정한다(docs/rules/common.md).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

process.env.AUTH_ENABLED = 'true';
const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(SERVER, 'src');
const { config } = await import('../src/config.js');
const HND = await import('../src/ossec/service/handlers.js');
const LOCK = await import('../src/ossec/service/startLock.js');
const SVC = await import('../src/ossec/service/main.js');
const { CHECKS } = await import('../src/ossec/catalog.js');
const { openOssecDb, openOssecReadDb } = await import('../src/ossec/service/db.js');
const OSSEC_MODE = await import('../src/ossec/mode.js');
const RUN = await import('../src/ossec/runner.js');

const HOUR = 3_600_000;
const DAY = 86_400_000;
const MIN = 60_000;
const T0 = Math.floor(Date.now() / HOUR) * HOUR - 30 * DAY + 30 * MIN;   // 정시 경계에서 30분 떨어뜨린 고정 시각
const NONCE = 'a1b2c3d4e5f60718';
const tmps = [];
const mkTmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg12s-')); tmps.push(d); return d; };
test.after(() => { for (const d of tmps) try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

async function mkHandlers({ startedAt = T0, readDb = false, sliceMs } = {}) {
  const d = mkTmp();
  const file = path.join(d, 'ossec.db');
  const db = await openOssecDb(file);
  const rdb = readDb ? await openOssecReadDb(file) : null;
  const clock = { t: startedAt };
  const h = HND.createHandlers({ db, readDb: rdb, now: () => clock.t, startedAt, ...(sliceMs != null ? { sliceMs } : {}) });
  await idle(h);
  return { d, file, db, rdb, clock, h, close: () => { for (const x of [rdb, db]) { try { x?.close(); } catch { /* 이미 닫힘 */ } } } };
}
async function idle(h) { for (let i = 0; i < 50000 && h.health().lifecycleRejudge.state === 'running'; i++) await new Promise((r) => setImmediate(r)); }
/**
 * 수명 다시 판정 기준 시각(처리기마다 메모리 값 · 끝난 차례가 kv 에 씀)을 지금 시각으로 맞춘다 — 같은 DB 에 처리기를 따로 만들어 견줄 때
 * (기동 차례가 끝나면 kv 를 지금 시각으로 쓰므로, 맞추지 않으면 먼저 만든 처리기와 lifecycleBasisAt 만 다르다 — 시험의 견줌이 처리기 상태를 보지 않게).
 */
async function alignLife(h) { h.maybeDailyRejudge(); await idle(h); }
/**
 * 양보 판의 앞 계산 뒤 쉼(계산 사이 루프 한 바퀴 — handlers.js withRead)이 지나가게 기다린다. 그 뒤에 부른 조회는 곧바로(다음 마이크로태스크) 시작해
 * 스냅샷을 잡는다 — '시작한 뒤 쓰기' 장면을 정확히 만들려고.
 */
async function settle() { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); await new Promise((r) => setTimeout(r, 5)); }
const tgt = (n, vc = 'vcA', o = 'linux') => ({ id: `vm|${vc}|u-${n}`, vcenterId: vc, name: `vm-${n}`, os: o, kind: 'vm' });
const fullOut = (root) => ({ stdout: [`OSSEC1 H nonce=${NONCE} pid=1 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ', 'OSSEC1 V L-AC-04 names root',
  `OSSEC1 V L-SSH-01 permitrootlogin ${root}`, 'OSSEC1 V L-SSH-02 permitemptypasswords no', 'OSSEC1 V L-FS-02 stat root root 600', 'OSSEC1 V L-SV-01 tool ss', 'OSSEC1 V L-SV-01 listen 3',
  'OSSEC1 V L-SV-01 bad -', 'OSSEC1 END', ''].join('\n'), stderr: '' });
const viewOf = (h, n) => {
  const t = h.query({ view: 'target', scope: null, detail: true, params: { id: tgt(n).id } });
  return { t, ssh: t.items.find((i) => i.id === 'L-SSH-01') };
};
const runOf = (h, id) => h.query({ view: 'runs', scope: null }).runs.find((r) => r.id === id);
const ovOf = (h) => h.query({ view: 'overview', scope: null });
const sshCk = (h) => h.query({ view: 'checks', scope: null }).checks.find((c) => c.id === 'L-SSH-01');
const judgedIn = (h, run, n, root) => h.ingest({ runId: run, target: tgt(n), nonce: NONCE, output: fullOut(root) });
const unreadIn = (h, run, n, code = 'tools') => h.ingest({ runId: run, target: tgt(n), failure: { code } });
/** 지난주 온전한 회차(통과) — w1 · T0. */
function weekOne(x, ns = [1, 2]) {
  x.h.run({ phase: 'begin', id: 'w1', trigger: 'schedule', actor: '주기 점검', planned: ns.length });
  for (const n of ns) judgedIn(x.h, 'w1', n, 'no');
  x.h.run({ phase: 'end', id: 'w1', done: ns.length, note: '' });
}

/* ═════════ S12-1 같은 슬롯 한 번 더 · 못 읽음 ═════════ */
test('S12-1 한 번 더가 그 대상을 못 읽으면 — 끊긴 회차가 판정한 높음 실패가 알려진 실패로 남고(현황 · 대상 상세) 다음 주 회차는 끊긴 회차의 결과와 견준다', async () => {
  const x = await mkHandlers();
  try {
    const h = x.h;
    weekOne(x, [1]);
    x.clock.t = T0 + 7 * DAY;
    h.run({ phase: 'begin', id: 'w2a', trigger: 'schedule', actor: '주기 점검', planned: 2 });
    judgedIn(h, 'w2a', 1, 'yes');   // 끊긴 회차가 판정 — L-SSH-01(높음) 실패
    const cutAt = x.clock.t;
    x.clock.t += 20 * MIN;
    h.run({ phase: 'begin', id: 'w2b', trigger: 'schedule', actor: '주기 점검', planned: 2 });
    assert.equal(runOf(h, 'w2b').resumeOf, 'w2a');
    x.clock.t += MIN;
    unreadIn(h, 'w2b', 1);          // 한 번 더는 못 읽음(Tools 응답 없음)
    h.run({ phase: 'end', id: 'w2b', done: 1, note: '' });
    const v = viewOf(h, 1);
    assert.equal(v.t.state, 'unread');
    // 재현 S.md S12-1: 예전 '알려진 실패 0 · 지난 판정 = 지난주 · 실패 없음 · 지난 점수 100'
    assert.equal(ovOf(h).totals.unreadKnownHighFail, 1, '못 읽음이 끊긴 회차가 판정한 높음 실패를 가리지 않는다');
    assert.deepEqual([v.t.lastJudged?.at, v.t.lastJudged?.items.map((i) => [i.id, i.severity])], [cutAt, [['L-SSH-01', 'high']]]);
    assert.deepEqual([v.t.prevScore, v.t.prevAt], [83, cutAt], '못 읽은 대상의 지난 판정은 가장 새 판정(끊긴 회차)');
    assert.deepEqual(v.t.history.slice(0, 3).map((e) => [e.state, e.cut, e.basis]), [['unread', false, false], ['ok', true, true], ['ok', false, false]], '이력의 견준 줄은 끊긴 회차의 줄');
    // 다음 주 회차(같은 실패) — 끊긴 회차의 결과와 견준다(문서 규칙) · 한 주 전에 이미 실패한 항목을 '새로 실패' 로 다시 세지 않는다
    x.clock.t = T0 + 14 * DAY;
    h.run({ phase: 'begin', id: 'w3', trigger: 'schedule', actor: '주기 점검', planned: 1 });
    judgedIn(h, 'w3', 1, 'yes');
    h.run({ phase: 'end', id: 'w3', done: 1, note: '' });
    const w = viewOf(h, 1);
    assert.deepEqual([w.t.prevScore, w.t.prevAt, w.ssh.newFail], [83, cutAt, false]);
    assert.deepEqual([sshCk(h).fail, sshCk(h).newFail], [1, 0]);
  } finally { x.close(); }
});

test('S12-1 · 11회차 장면 그대로 — 한 번 더가 판정하면 끊긴 회차를 건너뛰어 지난주와 견준다(지난 점수 100 · 새로 실패 1 · 대비 -17) · 겹침도 못 읽음과 같은 규칙', async () => {
  const x = await mkHandlers();
  try {
    const h = x.h;
    weekOne(x, [1, 2]);
    x.clock.t = T0 + 7 * DAY;
    h.run({ phase: 'begin', id: 'w2a', trigger: 'schedule', actor: '주기 점검', planned: 2 });
    judgedIn(h, 'w2a', 1, 'yes'); judgedIn(h, 'w2a', 2, 'yes');
    const cutAt = x.clock.t;
    x.clock.t += 20 * MIN;
    h.run({ phase: 'begin', id: 'w2b', trigger: 'schedule', actor: '주기 점검', planned: 2 });
    judgedIn(h, 'w2b', 1, 'yes');
    // 대상 2 는 겹침(busy) — 못 읽음과 같은 규칙: 가장 새 판정(끊긴 회차)을 알려진 판정으로
    h.ingest({ runId: 'w2b', target: tgt(2), nonce: NONCE, output: { stdout: `OSSEC1 H nonce=${NONCE} pid=1 os=linux busy=1 v=1\n`, stderr: '' } });
    const v1 = viewOf(h, 1); const v2 = viewOf(h, 2);
    assert.deepEqual([v1.t.prevScore, v1.t.prevAt, v1.ssh.newFail], [100, T0, true], '판정된 결과 — 끊긴 회차 건너뜀');
    assert.deepEqual([v2.t.state, v2.t.prevScore, v2.t.prevAt, v2.t.lastJudged?.at], ['busy', 83, cutAt, cutAt], '겹침 — 가장 새 판정');
    assert.equal(ovOf(h).delta, -17);
    assert.equal(ovOf(h).totals.unreadKnownHighFail, 1);
  } finally { x.close(); }
});

/* ═════════ S12-2 잇는 고리 전체 ═════════ */
test('S12-2 두 번 끊긴 뒤 세 번째 회차 — 고리 전체(C → B → A)를 건너뛴다(B 가 닿지 못한 대상도 지난주와 견줌 · 대비 -17 · 새로 실패 2)', async () => {
  const x = await mkHandlers();
  try {
    const h = x.h;
    weekOne(x, [1, 2]);
    x.clock.t = T0 + 7 * DAY;
    h.run({ phase: 'begin', id: 'A', trigger: 'schedule', actor: '주기 점검', planned: 2 });
    judgedIn(h, 'A', 1, 'yes'); judgedIn(h, 'A', 2, 'yes');
    x.clock.t += 20 * MIN;
    h.run({ phase: 'begin', id: 'B', trigger: 'schedule', actor: '주기 점검', planned: 2 });
    judgedIn(h, 'B', 1, 'yes');   // B 도 끊김 — 대상 2 에는 닿지 못함
    x.clock.t += 20 * MIN;
    h.run({ phase: 'begin', id: 'C', trigger: 'schedule', actor: '주기 점검', planned: 2 });
    assert.deepEqual([runOf(h, 'A').cut, runOf(h, 'B').cut, runOf(h, 'B').resumeOf, runOf(h, 'C').resumeOf], [true, true, 'A', 'B']);
    judgedIn(h, 'C', 1, 'yes'); judgedIn(h, 'C', 2, 'yes');
    h.run({ phase: 'end', id: 'C', done: 2, note: '' });
    // 재현 S.md S12-2: 예전 v2 '지난 83' · delta -8.5 · 새로 실패 1
    assert.deepEqual([viewOf(h, 1).t.prevScore, viewOf(h, 2).t.prevScore, viewOf(h, 2).t.prevAt], [100, 100, T0]);
    assert.equal(ovOf(h).delta, -17);
    assert.deepEqual([sshCk(h).fail, sshCk(h).newFail], [2, 2]);
  } finally { x.close(); }
});

test('S12-2 고리 사이에 못 읽음이 끼어도 — (i) 고리 안 회차의 못 읽음 (ii) 사이에 낀 수동 회차의 못 읽음 — 그 앞의 온전한 판정과 견준다(prev_base)', async () => {
  // (i) A 판정 → B(A 를 이음) 못 읽음 · 끊김 → C(B 를 이음) 판정: B 의 못 읽은 행은 '가장 새 판정 = A' 를 들고 있다 — C 는 A 를 건너뛰어 지난주와 견줘야 한다
  const x = await mkHandlers();
  try {
    const h = x.h;
    weekOne(x, [1]);
    x.clock.t = T0 + 7 * DAY;
    h.run({ phase: 'begin', id: 'A', trigger: 'schedule', actor: '주기 점검', planned: 1 });
    judgedIn(h, 'A', 1, 'yes');
    const aAt = x.clock.t;
    x.clock.t += 20 * MIN;
    h.run({ phase: 'begin', id: 'B', trigger: 'schedule', actor: '주기 점검', planned: 1 });
    unreadIn(h, 'B', 1);
    assert.deepEqual([viewOf(h, 1).t.lastJudged?.at, ovOf(h).totals.unreadKnownHighFail], [aAt, 1], 'B 동안 — A 의 실패가 알려진 실패(S12-1)');
    x.clock.t += 20 * MIN;
    h.run({ phase: 'begin', id: 'C', trigger: 'schedule', actor: '주기 점검', planned: 1 });
    judgedIn(h, 'C', 1, 'yes');
    assert.deepEqual([viewOf(h, 1).t.prevScore, viewOf(h, 1).t.prevAt, viewOf(h, 1).ssh.newFail], [100, T0, true], '(i) 고리 안 못 읽음');
  } finally { x.close(); }
  // (ii) A(주기) 판정 · 끊김 → M(수동) 못 읽음 → C(주기 — 앞 주기 회차 A 를 이음) 판정
  const y = await mkHandlers();
  try {
    const h = y.h;
    weekOne(y, [1]);
    y.clock.t = T0 + 7 * DAY;
    h.run({ phase: 'begin', id: 'A', trigger: 'schedule', actor: '주기 점검', planned: 1 });
    judgedIn(h, 'A', 1, 'yes');
    y.clock.t += 10 * MIN;
    h.run({ phase: 'begin', id: 'M', trigger: 'manual', actor: 'own', planned: 1 });
    unreadIn(h, 'M', 1);
    h.run({ phase: 'end', id: 'M', done: 1, note: '' });
    y.clock.t += 20 * MIN;
    h.run({ phase: 'begin', id: 'C', trigger: 'schedule', actor: '주기 점검', planned: 1 });
    assert.deepEqual([runOf(h, 'M').resumeOf, runOf(h, 'C').resumeOf], [null, 'A'], '수동은 잇지 않음 · 주기 한 번 더는 앞 주기 회차를 이음');
    judgedIn(h, 'C', 1, 'yes');
    assert.deepEqual([viewOf(h, 1).t.prevScore, viewOf(h, 1).t.prevAt, viewOf(h, 1).ssh.newFail], [100, T0, true], '(ii) 사이에 낀 수동 회차의 못 읽음');
    // 수동 회차가 판정했으면 그 결과와 견준다(적힌 규칙 — 수동은 건너뛰지 않음)
    y.clock.t = T0 + 14 * DAY;
    h.run({ phase: 'begin', id: 'A2', trigger: 'schedule', actor: '주기 점검', planned: 1 });
    judgedIn(h, 'A2', 1, 'no');
    y.clock.t += 10 * MIN;
    h.run({ phase: 'begin', id: 'M2', trigger: 'manual', actor: 'own', planned: 1 });
    judgedIn(h, 'M2', 1, 'yes');
    const m2At = y.clock.t;
    h.run({ phase: 'end', id: 'M2', done: 1, note: '' });
    y.clock.t += 20 * MIN;
    h.run({ phase: 'begin', id: 'C2', trigger: 'schedule', actor: '주기 점검', planned: 1 });
    judgedIn(h, 'C2', 1, 'yes');
    assert.deepEqual([viewOf(h, 1).t.prevAt, viewOf(h, 1).ssh.newFail], [m2At, false], '수동 판정과 견줌');
  } finally { y.close(); }
});

test('S12-2 옛 행(prev_run 없음)은 출처를 모르니 건너뛰지 않는다(예전 동작) · 손상된 prev_base 는 빈 판정 · 고리는 되돌아오는 기록에 헛돌지 않는다', async () => {
  const x = await mkHandlers();
  try {
    const h = x.h;
    weekOne(x, [1]);
    x.clock.t = T0 + 7 * DAY;
    h.run({ phase: 'begin', id: 'A', trigger: 'schedule', actor: '주기 점검', planned: 1 });
    judgedIn(h, 'A', 1, 'yes');
    x.clock.t += 20 * MIN;
    h.run({ phase: 'begin', id: 'B', trigger: 'schedule', actor: '주기 점검', planned: 1 });
    unreadIn(h, 'B', 1);
    // 옛 판이 쓴 행처럼 — 출처 칸 없음
    x.db.prepare("UPDATE latest SET prev_run = NULL, prev_base = '{not json' WHERE target_id = ?").run(tgt(1).id);
    x.clock.t += 20 * MIN;
    h.run({ phase: 'begin', id: 'C', trigger: 'schedule', actor: '주기 점검', planned: 1 });
    judgedIn(h, 'C', 1, 'no');
    assert.equal(viewOf(h, 1).t.prevScore, 83, '출처를 모르는 지난 판정은 그대로 쓴다(A 의 결과 — 예전 판과 같은 값)');
    // 되돌아오는 resume_of(손상 — A 가 C 를 잇는다고 적힘) — 고리 셈이 멈추고, 자기 회차(C)는 고리에 넣지 않는다(자기 결과를 건너뛰지 않음)
    x.db.prepare("UPDATE runs SET resume_of = 'C' WHERE id = 'A'").run();
    x.clock.t += 20 * MIN;
    const h2 = HND.createHandlers({ db: x.db, now: () => x.clock.t, startedAt: x.clock.t });
    h2.ingest({ runId: 'C', target: tgt(1), nonce: NONCE, output: fullOut('yes') });
    assert.equal(h2.query({ view: 'target', scope: null, detail: true, params: { id: tgt(1).id } }).prevScore, 100, '같은 회차의 앞 결과(C · 100)와 견줌 — C 를 건너뛰면 83');
    assert.ok(HND.RESUME_CHAIN_MAX >= 3 && HND.RESUME_CHAIN_MAX <= 64);
  } finally { x.close(); }
});

/* ═════════ S12-5 살아남은 변이 ═════════ */
test('S12-5 P02 시계가 뒤로 간 채 시작한 주기 회차는 앞 회차를 잇지 않는다(t - started >= 0) — 끊긴 회차의 결과와 그대로 견줌', async () => {
  const x = await mkHandlers();
  try {
    const h = x.h;
    weekOne(x, [1]);
    x.clock.t = T0 + 7 * DAY;
    h.run({ phase: 'begin', id: 'A', trigger: 'schedule', actor: '주기 점검', planned: 1 });
    judgedIn(h, 'A', 1, 'yes');
    x.clock.t -= HOUR;   // 시계가 한 시간 뒤로
    h.run({ phase: 'begin', id: 'B', trigger: 'schedule', actor: '주기 점검', planned: 1 });
    assert.equal(runOf(h, 'A').cut, true);
    assert.equal(runOf(h, 'B').resumeOf, null, '시작이 앞 회차보다 이르면 잇지 않는다');
    judgedIn(h, 'B', 1, 'yes');
    assert.equal(viewOf(h, 1).t.prevScore, 83, '건너뛰지 않음 — 끊긴 회차의 결과와 견줌');
    // 대조: 같은 장면에서 시계가 앞으로(창 안)면 잇는다
    const y = await mkHandlers();
    try {
      weekOne(y, [1]);
      y.clock.t = T0 + 7 * DAY;
      y.h.run({ phase: 'begin', id: 'A', trigger: 'schedule', actor: '주기 점검', planned: 1 });
      judgedIn(y.h, 'A', 1, 'yes');
      y.clock.t += HOUR;
      y.h.run({ phase: 'begin', id: 'B', trigger: 'schedule', actor: '주기 점검', planned: 1 });
      assert.equal(runOf(y.h, 'B').resumeOf, 'A');
    } finally { y.close(); }
  } finally { x.close(); }
});

test('S12-5 P03 이력의 견준 줄(basis)은 지난 판정과 같은 시각의 줄 하나 — 그보다 오래된 줄에는 붙지 않는다', async () => {
  const x = await mkHandlers();
  try {
    const h = x.h;
    const at = [];
    for (const [i, root] of ['no', 'no', 'yes', 'yes'].entries()) {
      x.clock.t = T0 + i * 7 * DAY;
      h.run({ phase: 'begin', id: `w${i}`, trigger: 'schedule', actor: '주기 점검', planned: 1 });
      judgedIn(h, `w${i}`, 1, root); at.push(x.clock.t);
      h.run({ phase: 'end', id: `w${i}`, done: 1, note: '' });
    }
    const v = viewOf(h, 1);
    assert.equal(v.t.prevAt, at[2]);
    assert.deepEqual(v.t.history.map((e) => [e.at, e.basis]), [[at[3], false], [at[2], true], [at[1], false], [at[0], false]]);
  } finally { x.close(); }
});

/* ═════════ S12-3 · P04 시작 표지 놓기 ═════════ */
const lockDirOf = (dir) => path.join(dir, LOCK.START_LOCK_NAME);
const ownerOf = (dir) => path.join(lockDirOf(dir), LOCK.START_LOCK_OWNER);
test('S12-3 쥔 동안 남이 내 표지를 치우고 새로 잡은 직후(owner 쓰기 전)에 놓아도 그 표지를 지우지 않는다 — owner 를 썼든 못 썼든', async () => {
  // ① 내가 owner 를 썼다 — 남의 새 표지(빈 폴더)는 그대로
  const a = mkTmp();
  await LOCK.withStartLock(a, async () => {
    fs.renameSync(lockDirOf(a), `${lockDirOf(a)}.stale-other`);
    fs.mkdirSync(lockDirOf(a), { mode: 0o700 });
  });
  assert.equal(fs.existsSync(lockDirOf(a)), true, '① 남의 새 표지(owner 쓰기 전)를 지우지 않는다');
  // ② 내가 owner 를 못 썼다 — 같은 경로의 새 폴더(남의 것)는 내가 만든 폴더가 아니다(장치:inode:생성 시각)
  const b = mkTmp();
  await LOCK.withStartLock(b, async () => {
    fs.renameSync(lockDirOf(b), `${lockDirOf(b)}.stale-other`);   // 옛 폴더를 남겨 둔다(inode 가 다시 쓰이지 않게)
    fs.mkdirSync(lockDirOf(b), { mode: 0o700 });
  }, { writeOwner: () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); } });
  assert.equal(fs.existsSync(lockDirOf(b)), true, '② owner 를 못 쓴 쪽도 남의 새 표지를 지우지 않는다');
  // ③ 남이 owner 까지 쓴 표지 — 그대로(11회차 규칙)
  const c = mkTmp();
  await LOCK.withStartLock(c, async () => {
    fs.renameSync(lockDirOf(c), `${lockDirOf(c)}.stale-other`);
    fs.mkdirSync(lockDirOf(c), { mode: 0o700 }); fs.writeFileSync(ownerOf(c), `4343 ${'ab'.repeat(16)}`);
  });
  assert.equal(fs.readFileSync(ownerOf(c), 'utf8'), `4343 ${'ab'.repeat(16)}`);
});

test('S12-5 P04 owner 를 못 쓴 내 표지(빈 폴더)는 놓을 때 지운다 — 다음 시작이 30초 기다리지 않는다', async () => {
  const d = mkTmp();
  let ran = false;
  await LOCK.withStartLock(d, async () => { ran = true; assert.equal(fs.existsSync(ownerOf(d)), false, 'owner 없음'); }, { writeOwner: () => { throw new Error('EIO'); } });
  assert.equal(ran, true);
  assert.equal(fs.existsSync(lockDirOf(d)), false, '빈 내 표지를 남기지 않는다');
  // 다음 시작은 기다림 없이
  let sleeps = 0;
  await LOCK.withStartLock(d, async () => {}, { sleep: async () => { sleeps += 1; } });
  assert.equal(sleeps, 0);
  // 소스: 놓기의 owner 없음 갈래는 '못 썼음 · 내가 만든 폴더' 일 때만
  const src = stripComments(fs.readFileSync(path.join(SRC, 'ossec', 'service', 'startLock.js'), 'utf8'));
  assert.match(src, /cur == null && !wrote && mine != null && dirIdOf\(lockDir\) === mine/);
});

/* ═════════ R12-L3 -spent 글 ═════════ */
test('R12-L3 -spent 실패 글은 주기의 한 번 다시만이 아니라 수동 회차의 다시 시도도 말한다(표지는 둘 다에서 붙는다)', () => {
  for (const code of ['vc-nobasis-spent', 'acct-unconfirmed-spent']) {
    const t = HND.FAILURE_TEXT[code];
    assert.match(t, /다시 시도\(첫 주기 점검의 한 번 또는 지금 점검\)도 거부됨/, code);
    assert.doesNotMatch(t, /첫 주기 점검의 한 번 다시 확인도 거부됨/, `${code} — 주기만 말하지 않는다`);
    assert.match(t, /주기 점검은 더 시도하지 않습니다/, code);
    assert.doesNotMatch(t, /`/, code);
  }
});

/* ═════════ S12-4 3만 대상 조회 — 조각 + 시간 양보 ═════════ */
const VCS = ['vcA', 'vcB', 'vcC', 'vcD'];
const NAMES = ['web', '디비', 'app', 'Zeta', 'alpha', '가나', 'b', 'web'];
/** 여러 쪽(PAGE_ROWS 500 을 넘게) · 못 읽음 · 겹침 · 예외 · 뺀 대상 · 범위 밖 · 설정 범위를 섞은 자료. */
async function richData(x, n, seed = 11) {
  let s = seed; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const T = (i) => ({ id: `vm|${VCS[i % VCS.length]}|u-${String(i).padStart(5, '0')}`, vcenterId: VCS[i % VCS.length], name: `${pick(NAMES)}-${i % 23}`, os: i % 5 === 0 ? 'windows' : 'linux', kind: 'vm' });
  const all = Array.from({ length: n }, (_, i) => T(i));
  const out = (t) => (t.os === 'linux'
    ? { stdout: [`OSSEC1 H nonce=${NONCE} pid=1 os=linux uid=${rnd() < 0.1 ? 1000 : 0} v=1`, `OSSEC1 V L-AC-01 count ${rnd() < 0.3 ? 1 : 0}`, 'OSSEC1 V L-AC-01 names ', 'OSSEC1 V L-AC-04 names root',
      `OSSEC1 V L-SSH-01 permitrootlogin ${pick(['no', 'yes', 'yes'])}`, `OSSEC1 V L-SSH-02 permitemptypasswords ${pick(['no', 'yes'])}`, `OSSEC1 V L-FS-02 stat root ${pick(['root', 'shadow'])} ${pick(['600', '640', '644'])}`,
      'OSSEC1 V L-SV-01 tool ss', 'OSSEC1 V L-SV-01 listen 3', 'OSSEC1 V L-SV-01 bad -', ...(rnd() < 0.9 ? ['OSSEC1 END'] : []), ''].join('\n'), stderr: '' }
    : { stdout: [`OSSEC1 H nonce=${NONCE} pid=1 os=windows admin=1 v=1`, `OSSEC1 V W-AC-01 v ${pick(['0', '1'])}`, 'OSSEC1 END', ''].join('\n'), stderr: '' });
  for (let round = 0; round < 2; round++) {
    const rid = `d${round}`;
    x.h.run({ phase: 'begin', id: rid, trigger: 'manual', actor: 'a', planned: n });
    for (const [i, t] of all.entries()) {
      x.clock.t += 100;
      const k = rnd();
      if (k < 0.1) x.h.ingest({ runId: rid, target: t, failure: { code: pick(['tools', 'timeout']) } });
      else if (k < 0.12) x.h.ingest({ runId: rid, target: t, nonce: NONCE, output: { stdout: `OSSEC1 H nonce=${NONCE} pid=1 os=${t.os} busy=1 v=1\n`, stderr: '' } });
      else x.h.ingest({ runId: rid, target: t, nonce: NONCE, output: out(t) });
      if (i % 500 === 0) await new Promise((r) => setImmediate(r));
    }
    x.h.run({ phase: 'end', id: rid, done: n, note: '' });
    x.clock.t += 7 * DAY;
  }
  x.h.run({ phase: 'present', id: 'p1', vcenterId: 'vcA', ids: all.filter((t, i) => t.vcenterId === 'vcA' && i % 3).map((t) => t.id) });
  const cfg = (req) => x.h.config({ op: 'set', actor: 'a', req: { ...req, rev: x.h.config({ op: 'get' }).rev } });
  cfg({ op: 'vcenter-mode', vcenterId: 'vcC', mode: 'selected', selected: all.filter((t) => t.vcenterId === 'vcC' && rnd() < 0.5).map((t) => t.id) });
  cfg({ op: 'vcenter-mode', vcenterId: 'vcD', mode: 'off', selected: [] });
  for (const t of all) if (rnd() < 0.03) cfg({ op: 'exclude-add', targetId: t.id, reason: '뺄 사유', until: x.clock.t + 30 * DAY });
  for (const t of all) if (rnd() < 0.05) { const ck = CHECKS.filter((c) => c.os === t.os); try { cfg({ op: 'exception-add', targetId: t.id, checkId: pick(ck).id, reason: '예외 사유', until: x.clock.t + 40 * DAY }); } catch { /* 같은 예외 */ } }
  return all;
}
const VIEW_REQS = () => {
  const reqs = [];
  for (const sc of [null, { vcenters: ['vcA'] }, { vcenters: ['vcB', 'vcC'] }]) {
    reqs.push({ view: 'overview', scope: sc }, { view: 'checks', scope: sc });
    for (const id of ['L-SSH-01', 'L-FS-02', 'W-AC-01']) reqs.push({ view: 'check', scope: sc, detail: true, params: { id } });
    for (const st of [undefined, 'unread', 'highfail', 'excluded', 'gone']) reqs.push({ view: 'targets', scope: sc, detail: true, params: { state: st, limit: 500 } });
    reqs.push({ view: 'targets', scope: sc, detail: true, params: { q: 'we', offset: 3, limit: 50 } });
  }
  return reqs;
};

test('S12-4 같은 코어 — 동기 판(query) = 양보 판(queryAsync · 읽기 연결 · 조각마다 양보) · 여러 쪽 · 범위 · 예외 · 범위 밖 · 겹침', { timeout: 120_000 }, async () => {
  const x = await mkHandlers({ readDb: true, sliceMs: 0.001 });
  try {
    await richData(x, 1300);
    await alignLife(x.h);
    const y = HND.createHandlers({ db: x.db, now: () => x.clock.t, startedAt: x.clock.t });   // 캐시가 따로인 동기 판
    await idle(y);
    for (const r of VIEW_REQS()) assert.deepEqual(JSON.parse(JSON.stringify(await x.h.queryAsync(r))), JSON.parse(JSON.stringify(y.query(r))), JSON.stringify(r));
    // 작은 조회 · 검증 오류도 같은 갈래
    await assert.rejects(x.h.queryAsync({ view: 'check', scope: null, detail: false, params: { id: 'L-SSH-01' } }), (e) => e.status === 403);
    await assert.rejects(x.h.queryAsync({ view: 'check', scope: null, detail: true, params: { id: 'NOPE' } }), (e) => e.status === 404);
    await assert.rejects(x.h.queryAsync({ view: 'nope', scope: null }), (e) => e.status === 400);
    assert.equal((await x.h.queryAsync({ view: 'runs', scope: null })).runs.length, 2);
  } finally { x.close(); }
});

test('S12-4 대상 목록 정렬 — 예전과 같은 순서(점수 → 이름 localeCompare · 같은 값은 vCenter id · 대상 id 순 · 안정) · 같은 값이 많은 한글 이름', { timeout: 60_000 }, async () => {
  const x = await mkHandlers({ readDb: true, sliceMs: 0.001 });
  try {
    await richData(x, 1600, 23);
    const rows = [];
    for (let off = 0; ; off += 500) { const p = await x.h.queryAsync({ view: 'targets', scope: null, detail: true, params: { offset: off, limit: 500 } }); rows.push(...p.rows); if (rows.length >= p.total) break; }
    assert.ok(rows.length > 600);
    // 기대 — 예전 판 규칙을 시험이 따로 계산: 쪽 순서(vCenter id · 대상 id — 둘 다 ASCII 라 JS 비교 = SQLite BINARY) → Array.prototype.sort(안정)
    const base = [...rows].sort((a, b) => (a.vcenterId < b.vcenterId ? -1 : a.vcenterId > b.vcenterId ? 1 : a.targetId < b.targetId ? -1 : a.targetId > b.targetId ? 1 : 0));
    const exp = base.sort((p, q) => (p.score ?? 1000) - (q.score ?? 1000) || p.name.localeCompare(q.name));
    assert.deepEqual(rows.map((r) => r.targetId), exp.map((r) => r.targetId));
    const ties = rows.filter((r, i) => i && r.score === rows[i - 1].score && r.name === rows[i - 1].name).length;
    assert.ok(ties > 50, `같은 값이 충분히 많다(${ties}) — 안정 정렬을 실제로 본다`);
  } finally { x.close(); }
});

test('S12-4 쓰기와 섞여도 한 시점 — 양보 판은 시작 순간의 스냅샷을 끝까지 본다 · 그동안 바뀐 세대의 값은 캐시에 남기지 않는다 · 끝난 뒤의 조회는 새 값', { timeout: 120_000 }, async () => {
  const x = await mkHandlers({ readDb: true, sliceMs: 0.001 });
  try {
    const all = await richData(x, 1400, 31);
    await alignLife(x.h);
    const fresh = () => HND.createHandlers({ db: x.db, now: () => x.clock.t, startedAt: x.clock.t });   // 따로인 캐시 · 같은 시각의 동기 판(기대값)
    const reqs = [{ view: 'overview', scope: null }, { view: 'checks', scope: null }, { view: 'check', scope: null, detail: true, params: { id: 'L-SSH-01' } }, { view: 'targets', scope: null, detail: true, params: { state: 'gone', limit: 500 } }];
    for (const req of reqs) {
      const ref = fresh();
      const expected = JSON.stringify(ref.query(req));
      // 반드시 결과를 바꾸는 쓰기 두 개(범위 밖 대상 하나를 뺌 · L-SSH-01 실패 대상 하나를 통과로) — 시작한 뒤에 커밋
      const goneOne = ref.query({ view: 'targets', scope: null, detail: true, params: { state: 'gone', limit: 1 } }).rows[0].targetId;
      const failOne = ref.query({ view: 'check', scope: null, detail: true, params: { id: 'L-SSH-01' } }).failing[0].targetId;
      await settle();
      const p = x.h.queryAsync(req);
      let done = false; p.then(() => { done = true; }, () => { done = true; });
      await new Promise((r) => setImmediate(r));   // 양보 판이 시작해 스냅샷을 잡았다
      assert.equal(done, false, `${req.view} — 아직 도는 중`);
      x.h.config({ op: 'set', actor: 'a', req: { op: 'exclude-add', targetId: goneOne, reason: '뺄 사유', until: x.clock.t + 30 * DAY, rev: x.h.config({ op: 'get' }).rev } });
      x.h.ingest({ runId: 'd1', target: all.find((t) => t.id === failOne), nonce: NONCE, output: fullOut('no') });
      let writes = 2; let k = 0;
      while (!done) {
        // 그 사이 적재(못 읽음 · 판정) · 범위 알림 — 모두 주 연결에서 커밋(시각은 그대로 — 예외 만료가 바뀌지 않게)
        const t = all[(k++ * 37) % all.length];
        if (k % 3 === 0) x.h.ingest({ runId: 'd1', target: t, failure: { code: 'tools' } });
        else x.h.ingest({ runId: 'd1', target: t, nonce: NONCE, output: fullOut(k % 2 ? 'yes' : 'no') });
        if (k % 4 === 0) x.h.run({ phase: 'present', id: `p${req.view}${k}`, vcenterId: 'vcB', ids: all.filter((a, i) => a.vcenterId === 'vcB' && (i + k) % 4).map((a) => a.id) });
        writes += 1;
        await new Promise((r) => setImmediate(r));
      }
      assert.ok(writes >= 3, `${req.view} — 조회 도중 쓰기가 끼었다(${writes}번)`);
      assert.equal(JSON.stringify(await p), expected, `${req.view} — 시작 순간의 스냅샷 그대로`);
      // 세대가 바뀌었으니 그 값은 캐시에 없다 — 지금 조회는 지금 DB(따로 센 동기 판과 같음)
      const now1 = JSON.stringify(await x.h.queryAsync(req));
      assert.notEqual(now1, expected, `${req.view} — 끝난 옛 값을 캐시에서 돌려주지 않는다`);
      assert.equal(now1, JSON.stringify(fresh().query(req)), `${req.view} — 지금 값`);
    }
  } finally { x.close(); }
});

test('S12-4 요약 칸만 읽은 행의 항목 JSON 도 같은 스냅샷에서 — 현황이 마지막 쪽의 못 읽은 대상의 지난 판정을 읽기 전에 그 행이 바뀌어도 시작 순간의 값', { timeout: 60_000 }, async () => {
  const x = await mkHandlers({ readDb: true, sliceMs: 0.001 });
  try {
    await richData(x, 1500, 91);
    // 훑는 순서(vCenter id · 대상 id)의 맨 끝 대상 — 높음 실패를 판정한 뒤 못 읽음(지난 판정에 높음 실패)
    const z = { id: 'vm|vcZ|u-zzzz', vcenterId: 'vcZ', name: 'zz-last', os: 'linux', kind: 'vm' };
    x.h.ingest({ runId: 'd1', target: z, nonce: NONCE, output: fullOut('yes') });
    x.h.ingest({ runId: 'd1', target: z, failure: { code: 'tools' } });
    await alignLife(x.h);
    const req = { view: 'overview', scope: null };
    const expected = HND.createHandlers({ db: x.db, now: () => x.clock.t, startedAt: x.clock.t }).query(req);
    await settle();
    const p = x.h.queryAsync(req);
    let done = false; p.then(() => { done = true; }, () => { done = true; });
    await new Promise((r) => setImmediate(r));
    assert.equal(done, false);
    // 그 대상을 두 번 통과로 — 주 연결의 행은 '판정됨 · 지난 판정도 통과' 가 된다(높음 실패 없음)
    x.h.ingest({ runId: 'd1', target: z, nonce: NONCE, output: fullOut('no') });
    x.h.ingest({ runId: 'd1', target: z, nonce: NONCE, output: fullOut('no') });
    const v = await p;
    assert.equal(v.totals.unreadKnownHighFail, expected.totals.unreadKnownHighFail, '못 읽은 대상의 지난 판정(항목 JSON)도 시작 순간의 것');
    assert.deepEqual(v, expected);
  } finally { x.close(); }
});

test('S12-4 조회 도중 수명 표가 바뀌고 다시 판정이 끝나도 한 시점 — 현황의 수명 표 · 기준 시각, 항목 상세의 판정 기준 시각은 시작 순간의 값', { timeout: 120_000 }, async () => {
  const x = await mkHandlers({ readDb: true, sliceMs: 0.001 });
  try {
    // 판정된 대상은 적게(다시 판정이 곧 끝나게) · 못 읽은 대상은 많게(조회는 여러 쪽)
    const lpt = (t) => ({ stdout: [`OSSEC1 H nonce=${NONCE} pid=1 os=linux uid=0 v=1`, 'OSSEC1 V L-SSH-01 permitrootlogin yes', 'OSSEC1 V L-PT-02 id centos', 'OSSEC1 V L-PT-02 version 7.9', 'OSSEC1 END', ''].join('\n'), stderr: '' });
    x.h.run({ phase: 'begin', id: 'm1', trigger: 'manual', actor: 'a', planned: 2400 });
    for (let i = 0; i < 2400; i++) {
      x.clock.t += 50;
      const t = { id: `vm|vcA|u-${String(i).padStart(5, '0')}`, vcenterId: 'vcA', name: `v-${i}`, os: 'linux', kind: 'vm' };
      if (i % 12 === 0) x.h.ingest({ runId: 'm1', target: t, nonce: NONCE, output: lpt(t) });
      else x.h.ingest({ runId: 'm1', target: t, failure: { code: 'tools' } });
      if (i % 500 === 0) await new Promise((r) => setImmediate(r));
    }
    x.h.run({ phase: 'end', id: 'm1', done: 2400, note: '' });
    await alignLife(x.h);
    for (const req of [{ view: 'overview', scope: null }, { view: 'check', scope: null, detail: true, params: { id: 'L-PT-02' } }]) {
      x.clock.t += 2 * DAY;   // 하루가 지나 다시 판정의 기준 시각이 바뀐다
      const ref = HND.createHandlers({ db: x.db, now: () => x.clock.t, startedAt: x.clock.t });   // 같은 시각 · 같은 kv 기준 시각을 읽은 동기 판(기대값)
      const expected = JSON.stringify(ref.query(req));
      await settle();
      const p = x.h.queryAsync(req);
      let done = false; p.then(() => { done = true; }, () => { done = true; });
      await new Promise((r) => setImmediate(r));
      assert.equal(done, false);
      const basis0 = x.h.health().lifecycleBasisAt;
      // 수명 표를 바꾼다(메모리 값이 곧바로 바뀜) — 다시 판정은 표 해시가 바뀔 때 · 매일 다시 판정은 하루가 지나서
      x.h.config({ op: 'lifecycle', table: req.view === 'overview' ? { linux: { centos: { 7: '2024-06-30' } }, windows: {} } : null, meta: { version: '1.0.0', builtAt: '2026-12-01T00:00:00.000Z', label: '시험 표' } });
      x.h.maybeDailyRejudge();
      while (!done) await new Promise((r) => setImmediate(r));
      const h1 = x.h.health();
      assert.ok(h1.lifecycleRejudge.state === 'idle' && h1.lifecycleBasisAt !== basis0, `${req.view} — 조회가 끝나기 전에 다시 판정이 끝났다(이 시험이 그 장면을 실제로 본다)`);
      assert.equal(JSON.stringify(await p), expected, `${req.view} — 시작 순간의 수명 표 · 기준 시각`);
      await idle(x.h);
    }
  } finally { x.close(); }
});

test('S12-4 합류 · 세대 — 같은 열쇠는 아직 시작 전이거나 세대가 그대로일 때만 합류 · 설정을 바꾼 뒤의 조회는 바꾸기 전 스냅샷을 받지 않는다 · 같은 세대면 캐시', { timeout: 60_000 }, async () => {
  const x = await mkHandlers({ readDb: true, sliceMs: 0.001 });
  try {
    const all = await richData(x, 1200, 41);
    const req = { view: 'overview', scope: null };
    // 같은 세대 — 둘이 같은 계산을 받는다(한 번 계산)
    const a1 = x.h.queryAsync(req); const a2 = x.h.queryAsync(req);
    assert.equal(a1, a2, '아직 시작 전 · 같은 세대 — 합류');
    const v1 = await a1;
    assert.equal(await x.h.queryAsync(req), v1, '같은 세대 · 시한 안 — 캐시');
    // 계산이 시작된 뒤 설정이 바뀌면(세대) 새 조회는 합류하지 않는다
    x.h.ingest({ runId: 'd1', target: all[0], nonce: NONCE, output: fullOut('yes') });   // 세대를 바꿔 캐시를 지운다
    await settle();
    const b1 = x.h.queryAsync(req);
    await new Promise((r) => setImmediate(r));   // 시작함(스냅샷)
    const excl = new Set(x.h.config({ op: 'get' }).exclusions.map((e) => e.targetId));
    const tgtEx = all.find((t) => t.vcenterId === 'vcB' && !excl.has(t.id));   // 범위 안 · 세는 대상
    x.h.config({ op: 'set', actor: 'a', req: { op: 'exclude-add', targetId: tgtEx.id, reason: '뺄 사유', until: x.clock.t + 30 * DAY, rev: x.h.config({ op: 'get' }).rev } });
    const b2 = x.h.queryAsync(req);
    assert.notEqual(b1, b2, '세대가 바뀐 뒤에는 시작한 계산에 합류하지 않는다');
    const [r1, r2] = await Promise.all([b1, b2]);
    assert.equal(r2.totals.excluded, r1.totals.excluded + 1, '바꾼 뒤의 조회는 새 설정 — 바꾸기 전 스냅샷을 받지 않는다');
    assert.equal(r2.totals.targets, r1.totals.targets - 1);
    assert.equal(await x.h.queryAsync(req), r2, '새 세대의 값은 캐시');
  } finally { x.close(); }
});

test('S12-4 계산 사이 쉼 — 앞 계산이 끝난 직후의 조회는 루프 한 바퀴 뒤에 시작한다(그 사이 적재 커밋이 읽는 쪽 없이 체크포인트) · 아직 시작 전인 계산에 합류한 조회는 그 뒤의 쓰기를 본다', { timeout: 60_000 }, async () => {
  const x = await mkHandlers({ readDb: true, sliceMs: 0.001 });
  try {
    const all = await richData(x, 700, 71);
    const req = { view: 'checks', scope: null };
    await settle();
    const a = await x.h.queryAsync(req);
    // 끝난 직후 — 세대를 바꾸고 곧바로 부르면 계산은 아직 시작 전(쉼)
    x.h.ingest({ runId: 'd1', target: all[1], nonce: NONCE, output: fullOut('yes') });
    const sync = () => HND.createHandlers({ db: x.db, now: () => x.clock.t, startedAt: x.clock.t }).query(req);
    const before = sync();   // 적재 뒤 · 빼기 전(따로 센 동기 판)
    const b1 = x.h.queryAsync(req);
    let ticks = 0; let started = false;
    const okId = x.h.query({ view: 'targets', scope: null, detail: true, params: { state: 'ok', vcenterId: 'vcB', limit: 1 } }).rows[0].targetId;   // 판정된 · 세는 대상
    const t = all.find((u) => u.id === okId);
    // 시작 전에 쓴 것 — b1 · b2 둘 다 본다(합류)
    x.h.config({ op: 'set', actor: 'a', req: { op: 'exclude-add', targetId: t.id, reason: '뺄 사유', until: x.clock.t + 30 * DAY, rev: x.h.config({ op: 'get' }).rev } });
    const b2 = x.h.queryAsync(req);
    assert.equal(b1, b2, '시작 전 계산에 합류');
    b1.then(() => { started = true; });
    for (; !started && ticks < 1000; ticks++) await new Promise((r) => setImmediate(r));
    const r = await b1;
    assert.equal(r.targets, before.targets - 1, '시작 전에 쓴 뺀 대상까지 본다');
    assert.deepEqual(r, sync(), '시작 전 계산의 값 = 그때의 DB');
    assert.ok(a.targets >= 1);
    assert.ok(ticks >= 2, `계산 사이에 루프 한 바퀴 이상(${ticks})`);
    const src = stripComments(fs.readFileSync(path.join(SRC, 'ossec', 'service', 'handlers.js'), 'utf8'));
    assert.match(src, /readTail = p\.then\(nextLoopTurn, nextLoopTurn\)/);
    const dbs = stripComments(fs.readFileSync(path.join(SRC, 'ossec', 'service', 'db.js'), 'utf8'));
    assert.match(dbs, /PRAGMA journal_size_limit=\$\{WAL_LIMIT_BYTES\}/);
    assert.equal(Number(x.db.prepare('PRAGMA journal_size_limit').get()?.journal_size_limit), 4 * 1024 * 1024);
  } finally { x.close(); }
});

test('S12-4 읽기 연결에 닫지 못한 트랜잭션이 남아 있어도 다음 조회가 되돌리고 연다(영영 실패하지 않음)', async () => {
  const x = await mkHandlers({ readDb: true, sliceMs: 0.001 });
  try {
    await richData(x, 300, 81);
    x.rdb.exec('BEGIN'); x.rdb.prepare('SELECT COUNT(*) AS n FROM latest').get();   // 남은 읽기 트랜잭션(흉내)
    assert.equal(x.rdb.isTransaction, true);
    const v = await x.h.queryAsync({ view: 'overview', scope: null });
    assert.deepEqual(v.totals, HND.createHandlers({ db: x.db, now: () => x.clock.t, startedAt: x.clock.t }).query({ view: 'overview', scope: null }).totals);
    assert.equal(x.rdb.isTransaction, false, '끝나면 닫는다');
  } finally { x.close(); }
});

test('S12-4 최장 정지를 비율로 — 양보 판이 한 번에 쥐는 시간은 동기 판 한 번의 작은 몫 · 조회 하나가 여러 번 양보한다(절대 시간 기준 아님)', { timeout: 300_000 }, async () => {
  const N = 6000;
  const x = await mkHandlers({ readDb: true, sliceMs: 1 });
  try {
    await richData(x, N, 53);
    const y = HND.createHandlers({ db: x.db, now: () => x.clock.t, startedAt: x.clock.t });
    await idle(y);
    const reqs = [{ view: 'overview', scope: null }, { view: 'checks', scope: null }, { view: 'check', scope: null, detail: true, params: { id: 'L-SSH-01' } }, { view: 'targets', scope: null, detail: true, params: {} }];
    /** 조회 하나 동안 루프가 막힌 가장 긴 시간 · 루프 차례 수(setImmediate 고리). */
    const watch = async (fn) => {
      let stop = false; let maxGap = 0; let turns = 0; let last = performance.now();
      const loop = (async () => { while (!stop) { await new Promise((r) => setImmediate(r)); const t = performance.now(); maxGap = Math.max(maxGap, t - last); last = t; turns += 1; } })();
      await fn(); stop = true; await loop;
      return { maxGap, turns };
    };
    for (const req of reqs) {
      // 동기 판 한 번(가운데값 셋) · 양보 판의 최장 정지(가장 작은 값 셋 — GC 같은 우연한 끊김을 빼고)
      const syncMs = []; const gaps = []; let turns = 0;
      for (let k = 0; k < 3; k++) {
        x.clock.t += 11_000;   // 캐시 밖(MEMO_MS)
        const t0 = performance.now(); y.query(req); syncMs.push(performance.now() - t0);
        x.clock.t += 11_000;
        const w = await watch(() => x.h.queryAsync(req));
        gaps.push(w.maxGap); turns = Math.max(turns, w.turns);
      }
      syncMs.sort((a, b) => a - b); gaps.sort((a, b) => a - b);
      const ratio = gaps[0] / syncMs[1];
      assert.ok(turns >= 5, `${req.view} — 조회 하나가 여러 번 양보(${turns}번)`);
      assert.ok(ratio < 0.5, `${req.view} — 최장 정지 ${gaps[0].toFixed(1)}ms / 동기 한 번 ${syncMs[1].toFixed(1)}ms = ${ratio.toFixed(2)} (< 0.5)`);
    }
  } finally { x.close(); }
});

test('S12-4 health 의 점검한 대상 수 — vCenter 별 수로 세도 예전 셈(현황 totals.targets · 범위 없음)과 같다(무작위 설정 · 뺀 대상 · 범위 밖)', async () => {
  const x = await mkHandlers();
  try {
    const all = await richData(x, 400, 61);
    let s = 7; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    const cfg = (req) => x.h.config({ op: 'set', actor: 'a', req: { ...req, rev: x.h.config({ op: 'get' }).rev } });
    for (let round = 0; round < 15; round++) {
      for (const vc of VCS) {
        const mode = ['all', 'selected', 'off'][Math.floor(rnd() * 3)];
        // 고른 목록에 다른 vCenter 의 대상 · 같은 id 두 번도 섞는다(configScopeOf 는 그 vCenter 의 행만 본다)
        const selected = mode === 'selected' ? [...all.filter((t) => rnd() < 0.3).map((t) => t.id), ...(rnd() < 0.5 && all.length ? [all[0].id, all[0].id] : [])] : [];
        try { cfg({ op: 'vcenter-mode', vcenterId: vc, mode, selected: [...new Set(selected)] }); } catch { /* 상한 */ }
      }
      for (const t of all) if (rnd() < 0.03) { try { cfg({ op: 'exclude-add', targetId: t.id, reason: '뺄 사유', until: x.clock.t + 30 * DAY }); } catch { /* 이미 뺌 */ } }
      x.clock.t += 11_000;
      assert.equal(x.h.health().latestCount, ovOf(x.h).totals.targets, `round ${round}`);
    }
    const src = fs.readFileSync(path.join(SRC, 'ossec', 'service', 'handlers.js'), 'utf8');
    for (const m of src.matchAll(/prepare\((['"`])([^'"`]*)\1/g)) assert.ok((m[2].match(/\b(COUNT|SUM|MAX|MIN|AVG)\(/gi) || []).length <= 1, m[2]);
  } finally { x.close(); }
});

test('S12-4 서비스 — 큰 조회는 양보 판(queryAsync)으로 · 읽기 연결을 열고 닫는다 · 생성기 코어 하나(동기 · 양보 판이 같은 코어)', async () => {
  const main = stripComments(fs.readFileSync(path.join(SRC, 'ossec', 'service', 'main.js'), 'utf8'));
  assert.match(main, /name === 'query' \? h\.queryAsync : h\[name\]/);
  assert.match(main, /await callOf\(req\.call\)\(req\.args\)/);
  assert.match(main, /openOssecReadDb\(dbFile\)/);
  assert.match(main, /createHandlers\(\{ db, readDb,/);
  const hs = stripComments(fs.readFileSync(path.join(SRC, 'ossec', 'service', 'handlers.js'), 'utf8'));
  assert.match(hs, /drainGenerator\(pl\.mk\(mainSrc\)\)/);
  assert.match(hs, /drainGeneratorSliced\(pl\.mk\(readSrc\), sliceMs\)/);
  assert.doesNotMatch(hs, /SELECT \* FROM latest WHERE gone_at IS NULL'\)/, '범위 안 행 전부를 한 번에 읽는 문장이 없다');
  assert.equal(HND.QUERY_SLICE_MS, 15);
  // 실제 서비스 — 읽기 연결이 query_only
  const d = mkTmp();
  const s = await SVC.startService({ configDir: d, dir: path.join(d, 'sec'), dbFile: path.join(d, 'o.db'), log: { log() {}, warn() {}, error() {} } });
  try {
    const rdb = await openOssecReadDb(path.join(d, 'o.db'));
    try { assert.throws(() => rdb.exec("INSERT INTO kv (k, v, at) VALUES ('x', 'y', 1)"), /readonly|read-only|query_only|attempt to write/i); } finally { rdb.close(); }
  } finally { await s.close(); }
});

/* ═════════ 계약 C8 ═════════ */
test('계약 C8 — 회차 칸은 허용 목록: retryStopped · id · started · trigger 는 모든 판본 · actor 는 관리자 판본 · 수는 범위 없는 계정만 · 모르는 새 칸은 관리자 전체 판본만', async () => {
  const R = await import('../src/routes/api/osSecurity.js');
  const fv = R._forViewerForTest;
  const running = { id: 'r1', trigger: 'manual', actor: 'own', started: T0, planned: 10, done: 3, retryStopped: true, clientRef: 'ref_ABC-12345', futureSecret: 'x' };
  const last = { id: 'r0', trigger: 'schedule', started: T0 - DAY, finished: T0 - DAY + HOUR, planned: 9, done: 9, retryStopped: false, cut: true, resumeOf: 'rz' };
  for (const detail of [true, false]) {
    for (const scoped of [false, true]) {
      const v = fv(detail, scoped, { runner: { running, last, starting: false }, health: { lastRun: running, pid: 1 }, runs: [last] });
      for (const r of [v.runner.running, v.runner.last, v.health.lastRun, v.runs[0]]) {
        for (const k of ['id', 'started', 'trigger', 'retryStopped']) assert.ok(Object.hasOwn(r, k), `${k} detail=${detail} scoped=${scoped}`);
      }
      assert.equal(v.runner.running.clientRef, 'ref_ABC-12345', `화면 표지는 모든 판본 detail=${detail} scoped=${scoped}`);
      assert.equal(v.health.lastRun.clientRef, 'ref_ABC-12345');
      assert.equal(v.runner.running.retryStopped, true); assert.equal(v.runner.last.retryStopped, false);
      assert.deepEqual([v.runner.last.cut, v.runner.last.resumeOf, v.runner.last.finished], [true, 'rz', T0 - DAY + HOUR]);
      assert.equal(Object.hasOwn(v.runner.running, 'actor'), detail, `actor detail=${detail}`);
      assert.equal(Object.hasOwn(v.runner.running, 'planned'), !scoped, `planned scoped=${scoped}`);
      assert.equal(Object.hasOwn(v.runner.running, 'futureSecret'), detail && !scoped, '모르는 칸은 관리자 전체 판본만(허용 목록)');
    }
  }
  // 메인(C8 보강 — 최근 표지 목록): 범위 · 관리자 아닌 판본에는 아는 칸만 · 상한 8 · 배열이 아니면 빈 목록
  const refs = Array.from({ length: 12 }, (_, i) => ({ clientRef: `ref_${String(i).padStart(8, '0')}`, retryStopped: i % 2 === 0, id: `r${i}`, started: T0 + i, actor: 'own', planned: 9 }));
  for (const [detail, scoped] of [[false, false], [true, true], [false, true]]) {
    const v = fv(detail, scoped, { runner: { running: null, last: null, starting: false, recentRefs: refs } });
    assert.equal(v.runner.recentRefs.length, 8);
    assert.deepEqual(v.runner.recentRefs[0], { clientRef: 'ref_00000000', retryStopped: true, id: 'r0', started: T0 });
    assert.ok(v.runner.recentRefs.every((x) => !Object.hasOwn(x, 'actor') && !Object.hasOwn(x, 'planned')), '사람 · 수 단서 없음');
  }
  assert.deepEqual(fv(false, true, { runner: { running: null, last: null, starting: false, recentRefs: 'x' } }).runner.recentRefs, []);
});

test('계약 C8 — POST /run 202 에 retryStopped(수동 전체 회차에 실렸을 때만 true · 고른 대상 회차는 false · 본문이 정확히 true 일 때만)', { timeout: 60_000 }, async () => {
  OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'child', reason: 'demo' }));
  const svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn() {}, error() {} } });
  const IU = (n) => `4200${String(n).padStart(4, '0')}-0000-0000-0000-${String(n).padStart(12, '0')}`;
  const { store } = await import('../src/store.js');
  const VMS = Array.from({ length: 4 }, (_, i) => ({ id: `vcA:vm-${i}`, vcenterId: 'vcA', name: `kr-app-${i}`, guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, instanceUuid: IU(i + 1) }));
  store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }], vms: VMS, hosts: [] };
  RUN._setRunnerDepsForTest({ isMockMode: () => true, loadVcenterConfig: () => ({ vcenters: [{ id: 'vcA', host: 'a' }] }), getSnapshot: () => store.get() });
  const express = (await import('express')).default;
  const { api: router } = await import('../src/routes/api.js');
  const app = express(); app.use(express.json());
  app.use((req, _r, next) => { req.user = { username: 'own', role: 'admin', scope: null }; next(); });
  app.use('/api', router);
  const hs = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const waitIdle = async () => { for (let i = 0; i < 800 && (RUN.runnerStatus().running || RUN.runnerStatus().starting); i++) await new Promise((r) => setTimeout(r, 25)); };
  const post = async (body) => { const r = await fetch(`http://127.0.0.1:${hs.address().port}/api/tools/os-security/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { s: r.status, j: await r.json() }; };
  const w = console.warn; const l = console.log; console.warn = () => {}; console.log = () => {};
  try {
    const cases = [[{ retryStopped: true }, true], [{}, false], [{ retryStopped: 'true' }, false], [{ retryStopped: true, targetIds: [`vm|vcA|${IU(1)}`] }, false]];
    for (const [body, want] of cases) {
      await waitIdle();
      const r = await post(body);
      assert.equal(r.s, 202, JSON.stringify(r.j));
      assert.equal(r.j.retryStopped, want, JSON.stringify(body));
    }
    await waitIdle();
  } finally {
    console.warn = w; console.log = l;
    hs.close(); RUN._setRunnerDepsForTest(null); RUN._resetRunnerForTest(); OSSEC_MODE._setOssecModeForTest(null);
    await svc.close().catch(() => {});
  }
});

test('계약 C8 — 화면 표지 clientRef: 형식 안이면 실행기에 넘기고 202 에 되돌림 · 형식 밖(짧음 · 김 · 글자 · 종류)이면 400 이 아니라 null · 감사 로그에는 싣지 않음(가짜 startRun · runnerStatus)', { timeout: 60_000 }, async () => {
  const R = await import('../src/routes/api/osSecurity.js');
  const calls = [];
  let n = 0;
  R._setRunDepsForTest({
    startRun: async (o) => { calls.push(o); n += 1; return { ok: true, runId: `rfake${n}`, planned: 3, skipped: {}, done: Promise.resolve() }; },
    runnerStatus: () => ({ running: null, last: null, starting: false }),
  });
  const { store } = await import('../src/store.js');
  store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }], vms: [], hosts: [] };
  const express = (await import('express')).default;
  const { api: router } = await import('../src/routes/api.js');
  const app = express(); app.use(express.json());
  app.use((req, _r, next) => { req.user = { username: 'own', role: 'admin', scope: null }; next(); });
  app.use('/api', router);
  const hs = await new Promise((r) => { const sv = app.listen(0, '127.0.0.1', () => r(sv)); });
  const post = async (body) => { const r = await fetch(`http://127.0.0.1:${hs.address().port}/api/tools/os-security/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { s: r.status, j: await r.json() }; };
  const auditFile = path.join(config.configDir, 'audit.ndjson');
  const auditLen = () => { try { return fs.readFileSync(auditFile, 'utf8').length; } catch { return 0; } };
  try {
    const a0 = auditLen();
    const good = ['abcdEFGH', 'r_1-2_3-4abcdefghij', 'x'.repeat(40)];
    const bad = [undefined, null, 'short7x', 'x'.repeat(41), 'has space1', 'kor한글표지abcd', 'semi;colon1', 12345678, ['abcdefgh'], { a: 'abcdefgh' }];
    for (const ref of good) {
      const r = await post({ clientRef: ref });
      assert.equal(r.s, 202, JSON.stringify(r.j));
      assert.equal(r.j.clientRef, ref, '202 에 되돌린다');
      assert.equal(calls.at(-1).clientRef, ref, '실행기에 넘긴다');
    }
    for (const ref of bad) {
      const r = await post(ref === undefined ? {} : { clientRef: ref });
      assert.equal(r.s, 202, `형식 밖은 400 이 아니다: ${JSON.stringify(ref)}`);
      assert.equal(r.j.clientRef, null, JSON.stringify(ref));
      assert.equal(calls.at(-1).clientRef, null, JSON.stringify(ref));
    }
    // 다른 칸은 그대로 넘긴다(정지 대상 선택 · 고른 대상)
    await post({ clientRef: 'abcdEFGH', retryStopped: true });
    assert.deepEqual([calls.at(-1).trigger, calls.at(-1).retryStopped, calls.at(-1).targetIds], ['manual', true, null]);
    await new Promise((r) => setTimeout(r, 30));
    const added = fs.readFileSync(auditFile, 'utf8').slice(a0);
    assert.match(added, /os-security\.run/, '감사 로그는 남긴다');
    for (const ref of good) assert.ok(!added.includes(ref), `감사 로그에 화면 표지를 싣지 않는다(${ref})`);
    assert.ok(!/clientRef/.test(added));
    assert.ok(R.CLIENT_REF_RE.test('abcdEFGH') && !R.CLIENT_REF_RE.test('abcdEFG'));
  } finally {
    hs.close(); R._setRunDepsForTest(null);
  }
});
