/**
 * v3.78 OS 보안 점검 — 보안 서비스의 **조회 때 판정**(5축 점검 반영 — 1-1 · 1-7 · 1-8 · 1-9 · 4-4).
 *
 * 고정하는 것:
 *  ① 예외는 조회 때 지금 시각 · 지금 설정으로 얹는다 — 새로 건 예외는 바로 보이고, 만료 · 풀기는 바로 원래 결과(다음 점검을 기다리지 않는다).
 *     예전에는 결과를 넣을 때 한 번만 얹어 저장해 만료된 예외가 실패를 무기한 가렸다(재현).
 *  ② '새로 실패' 는 지난 판정에서 **통과** 였던 항목만(못 읽음 · 해당 없음 → 실패는 새로 실패가 아니다).
 *  ③ 뺀 대상 · 점검 범위 밖(인벤토리에 없음 · 끈 · 위임 · 등록부에서 지운 vCenter)은 집계에 넣지 않고 따로 센다 · 다시 결과가 오면 풀린다.
 *  ④ 못 읽은 회차가 지난 판정의 높음 실패를 가리지 않는다(현황 수 · 상세의 지난 판정).
 *  ⑤ 이력에 점수 상태(판정 부족 · 없음)가 실린다 · 옛 저장분(예외를 얹어 저장한 행)도 원래 결과로 되돌려 다시 얹는다.
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { openOssecDb } = await import('../src/ossec/service/db.js');
const { createHandlers } = await import('../src/ossec/service/handlers.js');
const SCR = await import('../src/ossec/script.js');

const NOW = Date.UTC(2026, 11, 4, 3, 0);
const H = 3_600_000; const DAY = 86_400_000;
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-views-'));
const db = await openOssecDb(path.join(d, 'ossec.db'));
let clock = NOW;
const h = createHandlers({ db, now: () => clock });
test.after(() => { db.close(); try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

let runSeq = 0;
const T = (n, vc = 'vcA') => ({ id: `vm|${vc}|u-${n}`, vcenterId: vc, name: `vm-${vc}-${n}`, os: 'linux', kind: 'vm' });
/** 손으로 만든 Linux 출력 — 판정 가능한 항목이 충분하게(판정 부족이 되지 않게). sshRoot: 'yes' 면 L-SSH-01 실패. */
function out(nonce, { sshRoot = 'no', emptyPw = 0, uid0 = 'root', uid = 0 } = {}) {
  return [`OSSEC1 H nonce=${nonce} pid=9 os=linux uid=${uid} v=1`,
    `OSSEC1 V L-AC-01 count ${emptyPw}`, `OSSEC1 V L-AC-01 names ${emptyPw ? 'test' : ''}`,
    'OSSEC1 V L-AC-03 module pam_faillock', 'OSSEC1 V L-AC-03 pam_deny 3', 'OSSEC1 V L-AC-03 conf_deny ',
    `OSSEC1 V L-AC-04 names ${uid0}`, `OSSEC1 V L-SSH-01 permitrootlogin ${sshRoot}`, 'OSSEC1 V L-SSH-02 permitemptypasswords no',
    'OSSEC1 V L-FS-02 stat root shadow 0', 'OSSEC1 V L-SV-01 tool ss', 'OSSEC1 V L-SV-01 listen 4', 'OSSEC1 V L-SV-01 bad -',
    `OSSEC1 V L-PT-01 last ${Math.floor(clock / 1000) - 5 * 86400}`, `OSSEC1 V L-PT-01 now ${Math.floor(clock / 1000)}`, 'OSSEC1 V L-PT-01 source rpm',
    'OSSEC1 V L-PT-02 id rocky', 'OSSEC1 V L-PT-02 version 9.4', 'OSSEC1 END'].join('\n');
}
function ingest(t, o) {
  const runId = `r${++runSeq}`;
  h.run({ phase: 'begin', id: runId, trigger: 'manual', actor: 'admin', planned: 1 });
  if (o?.failure) return h.ingest({ runId, target: t, failure: o.failure });
  const nonce = SCR.newNonce();
  return h.ingest({ runId, target: t, nonce, output: { stdout: out(nonce, o), stderr: '' } });
}
const q = (view, params, scope = null) => h.query({ view, scope: { vcenters: scope }, detail: true, params });
const item = (tid, id) => q('target', { id: tid }).items.find((i) => i.id === id);
let rev = 0;
const cfg = (req) => { const c = h.config({ op: 'set', actor: 'admin', req: { rev, ...req } }); rev = c.rev; return c; };

test('① 예외는 조회 때 — 새 예외는 바로 · 만료 · 풀기는 바로 원래 결과(다음 점검을 기다리지 않는다)', () => {
  const t = T(1);
  assert.equal(ingest(t, { sshRoot: 'yes' }).state, 'ok');
  assert.equal(item(t.id, 'L-SSH-01').result, 'fail');
  const before = q('target', { id: t.id });
  const c = cfg({ op: 'exception-add', targetId: t.id, checkId: 'L-SSH-01', reason: '점검 창 대기', until: clock + DAY });
  assert.equal(item(t.id, 'L-SSH-01').result, 'exception', '건 즉시(다시 점검하지 않아도)');
  const after = q('target', { id: t.id });
  assert.equal(after.fail, before.fail - 1); assert.equal(after.exception, 1);
  assert.ok(after.score > before.score, '분모에서 빠져 점수가 오른다');
  assert.equal(after.rev, c.rev, '상세가 설정 판을 싣는다(예외 · 빼기를 저장할 때 설정 전체를 다시 읽지 않게)');
  clock += DAY + H;   // 만료
  assert.equal(item(t.id, 'L-SSH-01').result, 'fail', '만료되면 다음 점검 전에도 원래 결과(재현된 결함: 계속 exception · 점수 100)');
  assert.equal(q('overview').totals.highFail >= 1, true);
  cfg({ op: 'exception-add', targetId: `vm|vcA|u-1`, checkId: 'L-AC-04', reason: '다른 항목', until: clock + DAY });
  const id = h.config({ op: 'get' }).exceptions.find((e) => e.checkId === 'L-AC-04').id;
  assert.equal(item(t.id, 'L-AC-04').result, 'exception', '통과 항목에도 예외가 얹힌다(분모에서 뺌)');
  cfg({ op: 'exception-remove', id });
  assert.equal(item(t.id, 'L-AC-04').result, 'pass', '풀면 바로');
});

test('② 새로 실패 — 지난 판정에서 통과였던 항목만', () => {
  const t = T(2);
  ingest(t, {});                                            // 전부 통과
  ingest(t, { sshRoot: 'yes' });                            // L-SSH-01 통과 → 실패
  assert.equal(item(t.id, 'L-SSH-01').newFail, true);
  const t3 = T(3);
  ingest(t3, { failure: { code: 'tools' } });               // 못 읽음(지난 판정 없음)
  ingest(t3, { sshRoot: 'yes' });
  assert.equal(item(t3.id, 'L-SSH-01').newFail, false, '지난 판정이 없으면 새로 실패가 아니다');
  ingest(t3, { sshRoot: 'yes' });
  assert.equal(item(t3.id, 'L-SSH-01').newFail, false, '지난번에도 실패');
  const ck = q('check', { id: 'L-SSH-01' });
  assert.equal(ck.failing.find((f) => f.targetId === t.id).newFail, true);
  assert.equal(ck.failing.find((f) => f.targetId === t3.id).newFail, false);
  // 항목별 집계도 같은 기준 — 지금 L-SSH-01 실패는 셋(①의 대상 · t · t3)이고 그중 통과 → 실패는 t 하나
  const agg = q('checks').checks.find((c) => c.id === 'L-SSH-01');
  assert.equal(agg.fail, 3); assert.equal(agg.newFail, 1);
});

test('③ 뺀 대상 · 점검 범위 밖은 집계에 넣지 않고 따로 센다 · 결과가 다시 오면 풀린다', () => {
  const a = T(10, 'vcB'); const b = T(11, 'vcB'); const c3 = T(12, 'vcC');
  for (const t of [a, b, c3]) ingest(t, { sshRoot: 'yes' });
  const base = q('overview').totals;
  cfg({ op: 'exclude-add', targetId: a.id, name: a.name, vcenterId: 'vcB', reason: '폐기 예정', until: clock + DAY });
  const o1 = q('overview').totals;
  assert.equal(o1.targets, base.targets - 1); assert.equal(o1.excluded, 1);
  assert.equal(o1.highFailTargets, base.highFailTargets - 1, '뺀 대상의 실패를 세지 않는다');
  assert.equal(q('targets', { state: 'excluded' }).rows.map((r) => r.targetId).join(), a.id);
  assert.equal(q('targets', {}).rows.some((r) => r.targetId === a.id), false, '기본 목록은 집계와 같은 대상');
  clock += 2 * DAY;   // 빼기 기한이 지나도 계속 뺀다(결정 24)
  assert.equal(q('overview').totals.excluded, 1);
  // 인벤토리 범위: vcB 의 지금 대상은 b 뿐(a 는 뺐어도 목록에 없으면 범위 밖) · vcC 는 등록부에서 지움
  assert.deepEqual(h.run({ phase: 'present', id: 'r-p1', vcenterId: 'vcB', ids: [b.id] }), { marked: 1, cleared: 0 });
  h.run({ phase: 'present', id: 'r-p1', known: ['vcA', 'vcB'] });
  const o2 = q('overview').totals;
  assert.equal(o2.gone, 1, '등록부에서 지운 vCenter 의 대상(뺀 대상은 뺀 쪽에 센다)');
  assert.equal(q('targets', { state: 'gone' }).rows.map((r) => r.targetId).join(), c3.id);
  assert.equal(q('check', { id: 'L-SSH-01' }).failing.some((f) => f.targetId === c3.id), false, '범위 밖은 항목 상세에도 없다');
  assert.ok(Number.isSafeInteger(q('target', { id: c3.id }).goneAt));
  ingest(c3, {});
  assert.equal(q('target', { id: c3.id }).gone, false, '다시 결과가 오면 풀린다');
  assert.deepEqual(h.run({ phase: 'present', id: 'r-p2', vcenterId: 'vcB', ids: [a.id, b.id] }), { marked: 0, cleared: 1 });
  assert.throws(() => h.run({ phase: 'present', id: 'r-p3', vcenterId: 'vcB', ids: ['bad id with space'] }), /형식/);
  assert.throws(() => h.run({ phase: 'present', id: 'r-p3', known: [{}] }), /형식/);
});

test('④ 못 읽은 회차가 지난 판정의 높음 실패를 가리지 않는다', () => {
  const t = T(20);
  ingest(t, { sshRoot: 'yes', emptyPw: 1 });
  const before = q('overview').totals;
  ingest(t, { failure: { code: 'guest-auth' } });
  const o = q('overview').totals;
  assert.equal(o.unreadKnownHighFail, before.unreadKnownHighFail + 1);
  const td = q('target', { id: t.id });
  assert.equal(td.state, 'unread');
  assert.deepEqual(td.lastJudged.items.map((i) => i.id).sort(), ['L-AC-01', 'L-SSH-01']);
  assert.ok(Number.isSafeInteger(td.lastJudged.at));
  ingest(t, { failure: { code: 'tools' } });
  assert.equal(q('target', { id: t.id }).lastJudged.items.length, 2, '못 읽음이 이어져도 마지막 판정을 들고 간다');
});

test('⑤ 이력의 점수 상태 · 옛 저장분(예외를 얹어 저장한 행)도 다시 얹는다', () => {
  const t = T(30);
  ingest(t, {});
  const hist = q('target', { id: t.id }).history;
  assert.equal(hist[0].scoreState, 'ok');
  // 옛 판이 저장한 모양: r='exception' · u=원래 결과 · 이미 만료된 예외
  db.prepare("UPDATE latest SET items = ?, exception = 1, fail = 0 WHERE target_id = ?").run(JSON.stringify([{ id: 'L-SSH-01', r: 'exception', o: 'yes', u: 'fail', until: clock - 1 }]), t.id);
  const it = item(t.id, 'L-SSH-01');
  assert.equal(it.result, 'fail', '옛 저장분의 만료된 예외도 원래 결과로');
  assert.equal(q('target', { id: t.id }).fail, 1);
});

test('⑥ 관리자가 아닌 계정으로 읽은 대상은 점수를 내지 않는다(반증 1 — 비 root 가 root 전용 항목을 못 읽고도 문턱을 넘어 점수가 더 높았다)', () => {
  const t = T(40);
  // 비 root: root 전용 세 항목을 못 읽는다(실제 스크립트가 내는 모양) — 판정 비율은 정확히 3분의 2
  const nonce = SCR.newNonce();
  const lines = out(nonce, { uid: 1001 }).split('\n').filter((l) => !/ L-AC-01 | L-SSH-0[12] /.test(l));
  lines.splice(1, 0, 'OSSEC1 E L-AC-01 perm', 'OSSEC1 E L-SSH-01 fail', 'OSSEC1 E L-SSH-02 fail');
  const runId = `r${++runSeq}`; h.run({ phase: 'begin', id: runId, trigger: 'manual', actor: 'admin', planned: 1 });
  const r = h.ingest({ runId, target: t, nonce, output: { stdout: lines.join('\n'), stderr: '' } });
  assert.equal(r.state, 'ok'); assert.equal(r.score, null); assert.equal(r.scoreState, 'noadmin');
  const row = q('targets', { state: 'noadmin' }).rows.find((x) => x.targetId === t.id);
  assert.ok(row); assert.equal(row.admin, false);
  const o = q('overview').totals;
  assert.ok(o.noAdmin >= 1);
  ingest(t, {});   // 같은 대상을 root 로 다시 — 점수가 난다
  assert.equal(q('target', { id: t.id }).scoreState, 'ok');
});

test('⑦ 조회 캐시 — 같은 세대 · 10초 안이면 다시 세지 않고, 결과 · 설정이 바뀌거나 시간이 지나면 다시 센다(반증 4ⓒ)', () => {
  const o1 = q('overview').totals.targets;
  // 세대를 건드리지 않고 DB 만 바꾼다(캐시가 실제로 쓰이는지 보려고) — 10초 안에는 그대로
  db.prepare("UPDATE latest SET gone_at = ? WHERE target_id = ?").run(clock, T(2).id);
  assert.equal(q('overview').totals.targets, o1, '10초 안 · 같은 세대 — 캐시');
  clock += 11_000;
  assert.equal(q('overview').totals.targets, o1 - 1, '시간이 지나면 다시 센다(예외 만료도 이렇게 따라간다)');
  // 결과 넣기 하나만으로(회차 시작 없이) 세대가 바뀌는지 — 회차 시작도 세대를 바꾸므로 따로 본다
  const runId = `r${++runSeq}`; h.run({ phase: 'begin', id: runId, trigger: 'manual', actor: 'admin', planned: 2 });
  const o2 = q('overview').totals.targets;
  const nonce = SCR.newNonce();
  h.ingest({ runId, target: T(50), nonce, output: { stdout: out(nonce, {}), stderr: '' } });
  assert.equal(q('overview').totals.targets, o2 + 1, '결과가 들어오면(세대) 바로 다시 센다');
  assert.ok(q('overview').totals.targets > 0);
  assert.equal(h.query({ view: 'overview', scope: { vcenters: ['vcZ'] }, detail: true }).totals.targets, 0, '범위마다 따로(전체 범위의 캐시가 범위 계정에 새지 않는다)');
});
