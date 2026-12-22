/**
 * test/ossecMerge379.test.js — v3.79 '보안 자료 꾸러미(수명 표 · 다시 판정)' 와 OS 보안 점검 디버깅 1 · 2회차(dbg1 · dbg2)를 합친 뒤 두 기능이 함께 도는지.
 *
 *  ① 수명 표의 날짜를 해석하지 못하거나 기준 시각이 없으면 **못 읽음**(실패 아님) — 꾸러미 표 · 같은 빌드의 판 여럿(eolMax) · 다시 판정 모두 · 못 읽음에도 표 근거(life)
 *     W-PT-02 는 제품 종류를 못 읽으면 표를 보기 전에 못 읽음(우리 쪽) · 클라이언트 판 · 꾸러미 표(main 쪽) 순서
 *  ② 다시 판정이 지난 점수(prev_score · prev_items) · 예외 · 범위 밖 판정 · 뺀 대상 · 조회 캐시를 깨지 않는다 —
 *     지난 판정은 그때의 표 그대로(고치지 않음) · 예외를 얹은 지난 점수는 '저장된 지난 점수가 있을 때만' 규칙 그대로 · 범위 밖(gone_at) · 설정 범위 밖 행도 다시 판정
 *     (범위 알림 · 설정 변경만으로 적재 없이 범위 안으로 돌아온다) · 현황 등식 ok = scored + insufficient + noAdmin + noScore
 *  ③ 다시 판정이 여러 조각으로 도는 동안 적재 · 범위 밖 정리(maybePrune)가 겹쳐도 — 새 결과를 덮지 않고 · 지운 행에서 멈추지 않고 · 등식이 선다
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JUDGES, rejudgeLifecycle, judgeTarget } from '../src/ossec/judge.js';
import { normLifecycleTable } from '../src/ossec/lifecycle.js';
import { openOssecDb, HISTORY_KEEP_DAYS } from '../src/ossec/service/db.js';
import { createHandlers, PRUNE_MIN_UPTIME_MS } from '../src/ossec/service/handlers.js';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ossecmerge379-'));
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
// 기준 시각 — 정시 경계에서 떨어진 고정 시각(docs/rules/common.md)
const T0 = Date.UTC(2026, 11, 4, 12, 30);
const DAY = 86_400_000;
const NONCE = 'a1b2c3d4e5f60718';
const META = { version: '1.20261204.7', builtAt: '2026-12-04T00:00:00.000Z', label: '보안 자료 꾸러미 1.20261204.7(endoflife.date)' };
/** AlmaLinux 8 을 끝난 판으로 하는 꾸러미 표(내장 표는 2029-03-01 — 통과) */
const EXPIRED = { linux: { almalinux: { 8: '2026-01-01' } }, windows: {} };
const until = async (fn, n = 5000) => { for (let i = 0; i < n; i++) { if (fn()) return true; await new Promise((r) => setImmediate(r)); } return false; };
/** 판정 6건(L-AC-01 · L-AC-03 · L-AC-04 · L-SSH-01 · L-SSH-02 · L-PT-02) + 해당 없음 1 + 못 읽음 2 — 점수가 나는 출력. sshRoot='yes' 면 L-SSH-01 실패. */
const linuxOut = ({ id = 'almalinux', version = '8.10', sshRoot = 'no' } = {}) => [
  `OSSEC1 H nonce=${NONCE} pid=9 os=linux uid=0 v=1`,
  'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ',
  'OSSEC1 V L-AC-03 module pam_faillock', 'OSSEC1 V L-AC-03 pam_deny 5',
  'OSSEC1 V L-AC-04 names root',
  `OSSEC1 V L-SSH-01 permitrootlogin ${sshRoot}`, 'OSSEC1 V L-SSH-02 permitemptypasswords no',
  'OSSEC1 N L-SV-01',
  `OSSEC1 V L-PT-02 id ${id}`, `OSSEC1 V L-PT-02 version ${version}`,
  'OSSEC1 END'].join('\n');
const tgt = (vc, name) => ({ id: `vm|${vc}|${name}`, vcenterId: vc, name, os: 'linux', kind: 'vm' });
const equation = (t) => t.ok === t.scored + t.insufficient + t.noAdmin + t.noScore;

test('① 수명 표 날짜를 해석하지 못함 · 기준 시각 없음 → 못 읽음(실패 아님) — 꾸러미 표 · 같은 빌드의 판 여럿 · 다시 판정 · W-PT-02 순서', () => {
  // normLifecycleTable 은 틀린 날짜를 받지 않는다 — 판정 코어의 방어는 그 검사를 거치지 않은 표(내장 표 인자 · 손으로 만든 표)를 위한 것
  const badLife = { ok: true, tableHash: 'h-bad', table: { linux: { almalinux: { 8: 'soon' } }, windows: { 20348: ['Windows Server 2022', '2030-01-01', '2031/01/01'], 17763: ['Windows Server 2019', 'later'] } } };
  const l = JUDGES['L-PT-02']({ id: 'almalinux', version: '8.10' }, { now: T0, lifecycle: badLife });
  assert.equal(l.result, 'unread', JSON.stringify(l));
  assert.match(l.reason, /수명 표의 날짜를 해석하지 못함/);
  assert.deepEqual(l.life, { src: 'bundle', hash: 'h-bad' }, '못 읽음에도 어느 표인지(life)를 붙인다');
  // 같은 빌드의 판 여럿 — 뒤 날짜(eolMax)가 틀려도 못 읽음('모두 지남' 실패가 아니다)
  const wMax = JUDGES['W-PT-02']({ build: '20348', producttype: '3' }, { now: Date.UTC(2032, 0, 1), lifecycle: badLife });
  assert.equal(wMax.result, 'unread', JSON.stringify(wMax));
  assert.match(wMax.reason, /날짜를 해석하지 못함/);
  const w1 = JUDGES['W-PT-02']({ build: '17763', producttype: '3' }, { now: T0, lifecycle: badLife });
  assert.equal(w1.result, 'unread');
  // 내장 표 인자 쪽도 같다
  assert.equal(JUDGES['L-PT-02']({ id: 'almalinux', version: '8' }, { now: T0, linuxTable: { almalinux: { 8: '2029-3-1' } } }).result, 'unread');
  // 기준 시각이 없으면 못 읽음 — 'now < 끝' 이 false 라 '지남(실패)' 이 되지 않게
  const noNow = JUDGES['L-PT-02']({ id: 'almalinux', version: '8' }, { now: NaN });
  assert.equal(noNow.result, 'unread'); assert.match(noNow.reason, /기준 시각이 없어/); assert.deepEqual(noNow.life, { src: 'builtin', hash: null });
  // 정상 표는 그대로 판정(방어가 판정을 막지 않는다)
  const good = normLifecycleTable(EXPIRED, META);
  const ok = JUDGES['L-PT-02']({ id: 'almalinux', version: '8.10' }, { now: T0, lifecycle: good });
  assert.equal(ok.result, 'fail'); assert.deepEqual(ok.life, { src: 'bundle', hash: good.tableHash });
  // W-PT-02 — 제품 종류를 못 읽으면 표를 보기 전에 못 읽음(우리 쪽) · 클라이언트 판(둘 다) · 그 밖은 꾸러미 표(main 쪽)
  assert.match(JUDGES['W-PT-02']({ build: '20348', producttype: '' }, { now: T0, lifecycle: badLife }).reason, /제품 종류/);
  assert.match(JUDGES['W-PT-02']({ build: '20348', producttype: '1' }, { now: T0, lifecycle: badLife }).reason, /클라이언트 판/);
  const wb = normLifecycleTable({ linux: {}, windows: { 20348: ['Windows Server 2022', '2026-01-01'] } }, META);
  const wj = JUDGES['W-PT-02']({ build: '20348', producttype: '3' }, { now: T0, lifecycle: wb });
  assert.equal(wj.result, 'fail'); assert.equal(wj.life.src, 'bundle');
  // 다시 판정도 같은 코어 — 틀린 날짜의 표로 다시 판정하면 실패가 아니라 못 읽음(이전 통과에서 바뀜)
  const items = judgeTarget({ items: { 'L-PT-02': { fields: { id: 'almalinux', version: '8.10' }, error: null, na: false } } }, { os: 'linux', now: T0 });
  const pt = items.find((i) => i.id === 'L-PT-02');
  assert.equal(pt.result, 'pass'); assert.deepEqual(pt.fields, { id: 'almalinux', version: '8.10' });
  const re = rejudgeLifecycle(items, { now: T0, lifecycle: badLife });
  assert.equal(re.changed, true);
  assert.equal(re.items.find((i) => i.id === 'L-PT-02').result, 'unread');
});

test('② 다시 판정 — 지난 점수 · prev_items 그대로 · 예외를 얹은 지난 점수 · 범위 밖 · 뺀 대상 · 조회 캐시 · 등식', async () => {
  const db = await openOssecDb(path.join(TMP, 'two.db'));
  let t = T0;
  const h = createHandlers({ db, now: () => t, startedAt: T0 });
  const cfgSet = (req) => { const cur = h.config({ op: 'get' }); return h.config({ op: 'set', actor: 'admin', req: { ...req, rev: cur.rev } }); };
  // p: 지난 회차 SSH-01 실패(5/6=83) → 이번 회차 전부 통과(6/6=100) — 지난 점수 83 이 저장된다
  h.ingest({ runId: 'r1', target: tgt('vcA', 'p'), nonce: NONCE, output: { stdout: linuxOut({ sshRoot: 'yes' }), stderr: '' } });
  t += 60_000;
  h.ingest({ runId: 'r2', target: tgt('vcA', 'p'), nonce: NONCE, output: { stdout: linuxOut(), stderr: '' } });
  // q: 처음 점검(지난 점수 없음) · g: 인벤토리에서 빠짐(gone_at) · o: 끈 vCenter(설정 범위 밖) · x: 뺀 대상
  h.ingest({ runId: 'r2', target: tgt('vcA', 'q'), nonce: NONCE, output: { stdout: linuxOut(), stderr: '' } });
  h.ingest({ runId: 'r2', target: tgt('vcB', 'g'), nonce: NONCE, output: { stdout: linuxOut(), stderr: '' } });
  h.ingest({ runId: 'r2', target: tgt('vcC', 'o'), nonce: NONCE, output: { stdout: linuxOut(), stderr: '' } });
  h.ingest({ runId: 'r2', target: tgt('vcA', 'x'), nonce: NONCE, output: { stdout: linuxOut(), stderr: '' } });
  h.run({ id: 'r2', phase: 'present', vcenterId: 'vcB', ids: [] });
  cfgSet({ op: 'vcenter-mode', vcenterId: 'vcC', mode: 'off' });
  cfgSet({ op: 'exclude-add', targetId: 'vm|vcA|x', name: 'x', vcenterId: 'vcA', reason: '시험으로 뺌', until: t + 30 * DAY });
  // p · q 에 예외(L-SSH-02 통과 → 예외) — 지난 점수는 예외를 얹어 다시 센다(저장된 지난 점수가 있는 p 만)
  cfgSet({ op: 'exception-add', targetId: 'vm|vcA|p', checkId: 'L-SSH-02', name: 'p', vcenterId: 'vcA', reason: '시험 예외', until: t + 30 * DAY });
  cfgSet({ op: 'exception-add', targetId: 'vm|vcA|q', checkId: 'L-SSH-02', name: 'q', vcenterId: 'vcA', reason: '시험 예외', until: t + 30 * DAY });

  const row = (id) => db.prepare('SELECT * FROM latest WHERE target_id = ?').get(id);
  const ptOf = (id) => JSON.parse(row(id).items).find((i) => i.id === 'L-PT-02');
  const view = (id) => h.query({ view: 'target', scope: null, detail: true, params: { id } });
  const ov = () => h.query({ view: 'overview', scope: null });
  // 다시 판정 전 — p 지금 점수: 통과 5 · 예외 1 → 100 · 지난 점수: 저장 83 · 예외를 얹으면 통과 4 · 실패 1 → 80
  assert.equal(row('vm|vcA|p').prev_score, 83);
  assert.equal(view('vm|vcA|p').score, 100);
  assert.equal(view('vm|vcA|p').prevScore, 80, '예외를 얹은 지난 점수');
  assert.equal(view('vm|vcA|q').prevScore, null, '저장된 지난 점수가 없으면 예외를 얹어도 없다');
  const ov0 = ov();
  assert.equal(ov0.totals.targets, 2); assert.equal(ov0.totals.gone, 2); assert.equal(ov0.totals.excluded, 1);
  assert.equal(ov0.totals.highFailTargets, 0);
  assert.ok(equation(ov0.totals));
  const prevBefore = db.prepare('SELECT target_id, prev_score, prev_at, prev_fails, prev_items FROM latest ORDER BY target_id').all();
  const histN = db.prepare('SELECT COUNT(*) AS n FROM history').get().n;
  // 지난 판정 항목(prev_items)도 저장 모양이 같다 — 수명 항목의 읽은 칸 · 표 근거가 실려도 조회가 깨지지 않는다
  const prevPt = JSON.parse(row('vm|vcA|p').prev_items).find((i) => i.id === 'L-PT-02');
  assert.deepEqual(prevPt.f, { id: 'almalinux', version: '8.10' }); assert.equal(prevPt.ls, 'builtin');

  // 꾸러미 표 — AlmaLinux 8 끝남
  h.config({ op: 'lifecycle', table: EXPIRED, meta: META });
  assert.ok(await until(() => h.health().lifecycleRejudge.state === 'idle'), '다시 판정이 끝난다');
  const life = normLifecycleTable(EXPIRED, META);
  // 범위 안 · 범위 밖(gone_at) · 설정 범위 밖 · 뺀 대상 모두 다시 판정됐다
  for (const id of ['vm|vcA|p', 'vm|vcA|q', 'vm|vcB|g', 'vm|vcC|o', 'vm|vcA|x']) {
    assert.equal(ptOf(id).r, 'fail', id); assert.equal(ptOf(id).lh, life.tableHash, id);
  }
  // 지난 판정(prev_*) · 기록은 그대로 — 지난 점수는 그때의 표로 센 값
  assert.deepEqual(db.prepare('SELECT target_id, prev_score, prev_at, prev_fails, prev_items FROM latest ORDER BY target_id').all(), prevBefore);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM history').get().n, histN);
  // p: 저장 요약은 예외 없이(통과 5 · 실패 1 → 83) · 조회는 예외를 얹어(통과 4 · 실패 1 · 예외 1 → 80) · 지난 점수는 80 그대로
  assert.equal(row('vm|vcA|p').score, 83); assert.equal(row('vm|vcA|p').fail, 1); assert.equal(row('vm|vcA|p').high_fail, 1);
  const vp = view('vm|vcA|p');
  assert.equal(vp.score, 80); assert.equal(vp.exception, 1); assert.equal(vp.prevScore, 80);
  assert.equal(vp.items.find((i) => i.id === 'L-PT-02').newFail, true, '지난 판정(그때 표)은 통과 — 표가 바뀌어 새로 실패');
  assert.equal(vp.items.find((i) => i.id === 'L-SSH-02').result, 'exception', '예외는 다시 판정 뒤에도 얹힌다');
  assert.equal(view('vm|vcA|q').prevScore, null);
  // 조회 캐시 — 다시 판정이 세대를 올려 현황이 새 판정을 보인다
  const ov1 = ov();
  assert.equal(ov1.totals.highFailTargets, 2, '범위 안 p · q 만');
  assert.equal(ov1.totals.gone, 2); assert.equal(ov1.totals.excluded, 1); assert.equal(ov1.totals.targets, 2);
  assert.ok(equation(ov1.totals), JSON.stringify(ov1.totals));
  const ck = h.query({ view: 'check', scope: null, detail: true, params: { id: 'L-PT-02' } });
  assert.deepEqual(ck.failing.map((f) => f.targetId).sort(), ['vm|vcA|p', 'vm|vcA|q'], '범위 밖 · 뺀 대상은 실패 목록에 없다');
  const gl = h.query({ view: 'targets', scope: null, detail: true, params: { state: 'gone' } });
  assert.deepEqual(gl.rows.map((r) => [r.targetId, r.goneReason, r.fail]).sort(), [['vm|vcB|g', 'inventory', 1], ['vm|vcC|o', 'off', 1]]);
  // 적재 없이 범위 안으로 돌아오면(범위 알림 · 설정) 이미 지금 표의 판정이다
  h.run({ id: 'r3', phase: 'present', vcenterId: 'vcB', ids: ['vm|vcB|g'] });
  cfgSet({ op: 'vcenter-mode', vcenterId: 'vcC', mode: 'all' });
  const ov2 = ov();
  assert.equal(ov2.totals.targets, 4); assert.equal(ov2.totals.gone, 0); assert.equal(ov2.totals.highFailTargets, 4);
  assert.ok(equation(ov2.totals));
  assert.equal(h.health().latestCount, 4, 'health 점검한 대상 수 = 현황 대상 수(뺀 대상 제외)');
  db.close();
});

test('③ 다시 판정 중 적재 · 범위 밖 정리가 겹쳐도 — 새 결과를 덮지 않음 · 지운 행에서 멈추지 않음 · 등식', async () => {
  const db = await openOssecDb(path.join(TMP, 'three.db'));
  let t = T0;
  const h = createHandlers({ db, now: () => t, startedAt: T0 });
  const N = 1200;   // REJUDGE_MAX_ROWS(400)보다 많아 여러 조각으로 돈다
  for (let i = 0; i < N; i++) h.ingest({ runId: 'r1', target: tgt(i % 3 === 0 ? 'vcB' : 'vcA', `t${i}`), nonce: NONCE, output: { stdout: linuxOut({ sshRoot: i % 5 === 0 ? 'yes' : 'no' }), stderr: '' } });
  // vcB 를 범위 밖으로 — 그중 절반은 보관일이 지난 범위 밖(정리 대상)
  h.run({ id: 'r1', phase: 'present', vcenterId: 'vcB', ids: [] });
  const oldGone = T0 - (HISTORY_KEEP_DAYS + 5) * DAY;
  db.prepare("UPDATE latest SET gone_at = ? WHERE vcenter_id = 'vcB' AND (CAST(substr(name, 2) AS INTEGER) % 2) = 0").run(oldGone);
  const pruneTargets = db.prepare('SELECT COUNT(*) AS n FROM latest WHERE gone_at = ?').get(oldGone).n;
  assert.ok(pruneTargets > 0);
  const ov0 = h.query({ view: 'overview', scope: null });

  h.config({ op: 'lifecycle', table: EXPIRED, meta: META });
  assert.equal(h.health().lifecycleRejudge.state, 'running');
  // 조각 사이마다 적재(새 at) — 정리 조건(뜬 지 10분 · 지난 정리(적재 500건마다 — 위 1200건 적재 때) 뒤 하루)을 맞춰 첫 적재가 정리도 돌린다
  t = T0 + 2 * DAY;
  assert.ok(t - T0 >= PRUNE_MIN_UPTIME_MS);
  const fresh = [];
  let ticks = 0;
  while (h.health().lifecycleRejudge.state === 'running' && ticks < 2000) {
    const i = N - 1 - ((ticks * 7) % (N / 2));   // 뒤쪽 행 — 다시 판정이 아직 닿지 않은 행에 새 결과를 넣는다
    if (i % 3 !== 0) {
      // 새 결과는 새 판(9.4 — 꾸러미 표에 없음 → 내장 표 2032 · 통과) — 다시 판정이 이 행을 예전 읽은 칸으로 덮으면 실패로 바뀐다
      h.ingest({ runId: 'r2', target: tgt('vcA', `t${i}`), nonce: NONCE, output: { stdout: linuxOut({ version: '9.4' }), stderr: '' } });
      fresh.push(`vm|vcA|t${i}`);
    }
    ticks += 1;
    await new Promise((r) => setImmediate(r));
  }
  assert.ok(await until(() => h.health().lifecycleRejudge.state === 'idle'), '다시 판정이 끝난다');
  assert.equal(h.health().lifecycleRejudge.error, null);
  assert.ok(fresh.length > 0, '다시 판정 도중 적재가 있었다');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM latest WHERE gone_at = ?').get(oldGone).n, 0, '정리가 돌았다(보관일 지난 범위 밖 행)');
  const life = normLifecycleTable(EXPIRED, META);
  const rows = db.prepare('SELECT target_id, items, fail, score FROM latest').all();
  const freshSet = new Set(fresh);
  for (const r of rows) {
    const pt = JSON.parse(r.items).find((i) => i.id === 'L-PT-02');
    if (freshSet.has(r.target_id)) {
      assert.equal(pt.r, 'pass', `${r.target_id} — 도중 적재한 새 결과를 덮지 않는다`);
      assert.deepEqual(pt.f, { id: 'almalinux', version: '9.4' });
    } else {
      assert.equal(pt.r, 'fail', `${r.target_id} — 다시 판정됨`);
      assert.equal(pt.lh, life.tableHash);
    }
  }
  const ov1 = h.query({ view: 'overview', scope: null });
  assert.ok(equation(ov1.totals), JSON.stringify(ov1.totals));
  assert.equal(ov1.totals.targets, ov0.totals.targets, '범위 안 대상 수는 그대로');
  assert.equal(ov1.totals.gone, ov0.totals.gone - pruneTargets, '정리된 만큼 범위 밖이 준다');
  assert.equal(ov1.totals.targets + ov1.totals.gone, rows.length);
  assert.equal(h.health().latestCount, ov1.totals.targets);
  db.close();
});
