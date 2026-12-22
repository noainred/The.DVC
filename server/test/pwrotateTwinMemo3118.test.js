import './_isolateConfig.js';
/**
 * pwrotateTwinMemo3118.test.js — v3.118 4차(사용자 결정 2026-12-22 '짝 값 빼고 메모만').
 *
 * 같은 서버의 두 통로(VM 게스트 통로 + 서버 등록부)에서 **짝의 값을 서버에 넣는 기능을 없앴다**. 남은 것은 메모 하나다 —
 * 뒤 통로가 후보를 넣어 거부된 불일치이고 짝 대상이 같은 작전에서 변경 · 검증됐으면 '다른 통로에서 이미 변경됨' 메모(인증 0회).
 *  ① 엔진 동등성: 짝이 있을 때 통로가 본 인증 호출 열이 짝이 없을 때와 **글자 그대로** 같다 · 묶음 비밀에 짝 값이 없다(sudo · su · 직접 root × 예산 × 실행 위치)
 *  ② 소스 스윕: 지운 식별자가 되살아나지 않는다
 *  ③ 메모가 붙는 조건 · 붙지 않는 조건 · 거둠 · 차단기 중립 · 옛 엣지 · 원장 미갱신
 *  ④ 4차 낮음(L1 · L2 · I2 · L3 · I1 · 8번) 회귀
 * 가짜 통로만 쓴다(서버에 접속하지 않는다). 절대 시간 단언 없음.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwtwinmemo-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
delete process.env.SSRF_ALLOW_LOOPBACK;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const Lg = await import('../src/pwrotate/ledger.js');
const St = await import('../src/pwrotate/settings.js');
const T = await import('../src/pwrotate/targets.js');
const C = await import('../src/pwrotate/classify.js');
const RT = await import('../src/routes/admin/pwrotate.js');
const TX = await import('../../web/src/views/tools/pwrotate/pwText.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const { stripComments } = await import('./_stripComments.js');
const db = await pwDb();

/* ── 가짜 서버 · 통로(대상 key → 서버 객체. 두 key 가 같은 객체면 같은 서버의 두 통로다). 통로가 받은 인증을 **값과 함께** 전부 적는다 ── */
const OLD = 'Old#Pass1-admin'; const OLD_ROOT = 'Old#Root1-root'; const WRONG = 'Wrong#Cand0-zz';
const servers = new Map();
const note = (sv, t, kind, account, pw, ok) => { (sv._auth ||= []).push({ key: t.key, kind, account, pw, ok }); };
const chan = () => ({
  async open(t, account, password) {
    const sv = servers.get(t.key);
    if (!sv || sv._down) return { login: 'unreachable' };
    const ok = sv[account] === password;
    note(sv, t, 'login', account, password, ok);
    if (!ok) return { login: 'reject' };
    const su = (kind) => async (a, pw) => { note(sv, t, kind, a, pw, sv[a] === pw); return sv[a] === pw ? 'ok' : 'reject'; };
    return { login: 'ok', session: { persistent: true, family: 'linux',
      async probe(accts) { const o = {}; for (const a of accts) o[a] = sv[a] != null ? 'local' : 'missing'; return { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : (sv._sudo ? 'sudo-nopasswd' : 'none'), accounts: o, uses: {} }; },
      async trySudo() { return 'not-allowed'; },
      trySu: su('su'), trySuDropped: su('sud'),
      async change(p) { (sv._changeLog ||= []).push(`${t.key}|${p.account}`); if (sv._policy) return { ok: false, code: 'policy-reject' }; sv[p.account] = p.newValue; return { ok: true }; },
      rekey() {}, async close() {} } };
  },
  async validate(t, a, pw) { const sv = servers.get(t.key); note(sv, t, 'validate', a, pw, sv[a] === pw); return sv && sv[a] === pw ? 'ok' : 'unknown'; },
});
const fakeCh = () => ({ ssh: chan(), guest: chan() });
const mkServer = (o = {}) => ({ root: OLD_ROOT, admin: OLD, _sudo: true, ...o });
const vmRow = (id, ip, o = {}) => ({ key: `vm:vc1:${id}`, kind: 'vm-linux', family: 'linux', channel: 'guest', noChannel: '', name: `${id}-vm`, hostName: `${id}-vm`, ip, port: 0, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', moref: 'vm-1', ...o });
const bmRow = (id, ip, o = {}) => ({ key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${id}-bm`, hostName: `${id}-bm`, ip, port: 22, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', ...o });
/** 대상 목록(`composeTargets`)처럼 행마다 `twin` 을 싣는다 — `ops.createOp` 가 회차의 ref 에 굳힌다. `link:false` 면 짝이 없는 것으로(null). */
const withTwin = (rows, link = true) => { const tw = link ? T.twinIndex(rows) : new Map(); return rows.map((r) => (Object.hasOwn(r, 'twin') ? r : { ...r, twin: tw.get(r.key) || null })); };
const mk = (name, rows, extra = {}, link = true) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [OLD, OLD_ROOT], accounts: { linuxLogin: ['admin'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows: withTwin(rows, link) } });
const quiet = async (fn) => { try { const r = await fn(); if (r?.done) await r.done; return r; } catch (e) { return { err: e.message }; } };
async function ready(op, secrets = {}) { const r = await R.startPrecheck(op.id); await r.done; const p = await R.makePlan(op.id, secrets, { by: 'alice' }); assert.equal(p.ok, true, JSON.stringify(p.failures || p.errors || '')); return p; }
async function startW(id, o = {}) { let w = await R.startWave(id, { by: 'alice', ackAttention: true, ...o }); if (w.needApproval) w = await R.approveWave(id, { by: 'bob' }); await w.done; return w; }
const setSettings = (patch) => St.saveSettings({ ...St.loadSettings(), ...patch });
const reset = () => { X._setChannelsForTest(fakeCh); E._resetForTest(); R._resetRunnerForTest(); };
const row = (opId, key) => db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
const pub = async (opId, key) => (await O.listOpTargets(opId)).find((x) => x.key === key);
const ledOf = (key) => db.all('SELECT account, phase, campaign, (cur IS NOT NULL) AS cur, (plan IS NOT NULL) AS plan FROM ledger WHERE key = ? ORDER BY account', key).map((r) => `${r.account}:${r.phase}:${r.cur}:${r.plan}`);
const attOf = (key) => db.all("SELECT account, result FROM attempts WHERE key = ? AND COALESCE(op_id, '') != 'seed' ORDER BY ts, id", key).map((r) => `${r.account}:${r.result}`);
const curOf = async (key, account) => { const c = await Lg.currentValue(key, account); return c.ok ? c.value : null; };
function linkRef(opId, key, twin) { const ref = JSON.parse(row(opId, key).ref); db.run('UPDATE op_targets SET ref = ? WHERE op_id = ? AND key = ?', JSON.stringify({ ...ref, twin }), opId, key); }
function seedRejects(key, n, account = null) { for (let i = 0; i < n; i += 1) db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,?,?,'reject','seed')", Date.now(), key, account || (i % 2 ? 'su:root' : 'admin'), `seedFp${i}aaaaaaaaaaaaaaa`); }
const DEF = St.loadSettings();
const BASE = { twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, perAccountTries: DEF.perAccountTries, perTargetTries: DEF.perTargetTries };
const memoOf = (name) => `같은 서버로 보이는 다른 통로(${name})에서 이미 변경됨 — 이 통로의 불일치는 그 때문일 수 있습니다`;

const AG = 'ag-memo';
/** 엣지 흉내 — `old` 면 시작 확인을 모르는 옛 판본(인출 = 시작). 받은 묶음 비밀을 적어 둔다. */
function pump(old, seen = []) {
  let busy = false;
  const iv = setInterval(async () => {
    if (busy) return; busy = true;
    try {
      for (const job of E.takeEdgeJobs(AG, { startAck: !old })) {
        if (job.needStart && !E.startEdgeJob(job.id, AG).go) continue;
        const sec = job.secretArgs?.targets || {};
        for (const k of Object.keys(sec)) seen.push({ kind: job.kind, key: k, secret: JSON.parse(JSON.stringify(sec[k])), pub: JSON.stringify(job.args.targets.find((t) => t.key === k) || null) });
        const results = await X.runBatch({ mode: job.kind, targets: job.args.targets.map((t) => ({ ...t, ...sec[t.key] })) }, { concurrency: job.concurrency });
        E.completeEdgeJob(job.id, AG, { ok: true, results });
      }
    } finally { busy = false; }
  }, 2);
  return () => clearInterval(iv);
}

/* ══ ① 엔진 동등성 — 짝이 있어도 서버에 넣는 값과 순서는 짝이 없을 때와 같다 ═════════ */

let seq = 0;
/**
 * 같은 서버의 두 통로(a = VM · b = 등록부). a 가 먼저 바꾼 뒤 b 가 변경을 돈다 — b 의 옛 후보는 거부된다.
 *  flow 'cross' = 두 회차(b 의 회차가 먼저 사전 점검 → a 의 회차가 변경 · 닫기 → b 의 변경) · 'same' = 한 회차 안의 두 대상(서버 잠금이 순서를 만든다).
 *  link = 짝으로 이어졌는가(회차의 ref.twin). esc = sudo | su | root(직접 root 로 로그인).
 */
async function scenario({ link, flow, esc, perAccount, perTarget, engine, wrongFirst = false, pre = 0 }) {
  reset(); await setSettings({ ...BASE, perAccountTries: perAccount, perTargetTries: perTarget });
  seq += 1; const id = `e${seq}`; const ip = `10.61.${seq >> 8}.${seq & 255}`; const camp = `memo-eq-${id}`;
  const edge = engine !== 'local'; const ex = edge ? { exec: `edge:${AG}` } : {};
  const a = vmRow(id, ip, ex); const b = bmRow(id, ip, ex);
  const sv = mkServer({ _sudo: esc === 'sudo' }); servers.set(a.key, sv); servers.set(b.key, sv);
  const extra = esc === 'root' ? { accounts: { linuxLogin: ['root'] }, candidates: wrongFirst ? [WRONG, OLD_ROOT] : [OLD_ROOT] } : { candidates: wrongFirst ? [WRONG, OLD, OLD_ROOT] : [OLD, OLD_ROOT] };
  const seen = []; const stop = edge ? pump(engine === 'edge-old', seen) : () => {};
  let opB; let aState = '';
  try {
    if (flow === 'cross') {
      opB = await mk(camp, [b], extra, false);
      if (link) linkRef(opB.id, b.key, { key: a.key, name: a.name });
      await quiet(() => R.startPrecheck(opB.id));
      const opA = await mk(camp, [a], extra, false); await quiet(() => R.startPrecheck(opA.id)); await quiet(() => R.makePlan(opA.id, {}, { by: 'alice' })); await quiet(() => startW(opA.id)); await R.closeOp(opA.id);
      aState = row(opA.id, a.key).state;
      seedRejects(b.key, pre);
      await quiet(() => R.makePlan(opB.id, {}, { by: 'alice' }));
      await quiet(() => startW(opB.id));
    } else {
      opB = await mk(camp, [a, b], extra, link);
      await quiet(() => R.startPrecheck(opB.id));
      seedRejects(b.key, pre);
      await quiet(() => R.makePlan(opB.id, {}, { by: 'alice' }));
      await quiet(() => startW(opB.id));
      aState = row(opB.id, a.key).state;
    }
  } finally { stop(); }
  // 통로가 본 인증 호출 열(b 통로) — 값은 글자 그대로 견주되, 회차마다 무작위인 새 값만 등장 순서 번호로 바꾼다. 짝(a)의 원장 값은 따로 표시한다(나오면 안 된다)
  const twinVals = new Set(); for (const acct of ['admin', 'root']) { const v = await curOf(a.key, acct); if (v) twinVals.add(v); }
  const names = new Map([[OLD, 'OLD'], [OLD_ROOT, 'OLD_ROOT'], [WRONG, 'WRONG']]);
  const tag = (pw) => { if (names.has(pw)) return names.get(pw); if (twinVals.has(pw)) return 'TWIN'; names.set(pw, `new${names.size}`); return names.get(pw); };
  const auth = (sv._auth || []).filter((x) => x.key === b.key).map((x) => `${x.kind}|${x.account}|${tag(x.pw)}|${x.ok ? 'ok' : 'reject'}`);
  const t = row(opB.id, b.key);
  const secrets = seen.filter((x) => x.key === b.key);
  return { auth, state: t.state, reason: t.reason, pre: `${t.pre_state}/${t.pre_reason}`, hint: t.hint, detail: t.detail || '', att: attOf(b.key), led: ledOf(b.key), changes: (sv._changeLog || []).filter((x) => x.startsWith(`${b.key}|`)).map((x) => x.slice(b.key.length + 1)),
    secrets, twinVals: [...twinVals], a, b, opB, aState };
}

const SECRET_KEYS = ['plan', 'rootTries', 'tries', 'verify', 'via'];
const BUDGETS = []; for (const perAccount of [1, 2, 3]) for (const perTarget of [2, 5]) BUDGETS.push({ perAccount, perTarget });
let hinted = 0; let rejectedRuns = 0; let aChanged = 0; let total = 0;
for (const engine of ['local', 'edge-new', 'edge-old']) for (const esc of ['sudo', 'su', 'root']) {
  test(`① 엔진 동등성 — ${engine} · ${esc}: 짝이 있을 때 통로가 본 인증 호출 열 = 짝이 없을 때(글자 그대로) · 결과 · 시도 기록 · 원장도 같다 · 짝 값은 어디에도 나가지 않는다(계정당 1·2·3 × 서버당 2·5 × 두 흐름)`, async () => {
    for (const flow of ['cross', 'same']) for (const bud of BUDGETS) for (const wrongFirst of [false, true]) {
      const label = JSON.stringify({ engine, esc, flow, ...bud, wrongFirst }); total += 1;
      const none = await scenario({ link: false, flow, esc, engine, wrongFirst, ...bud });
      const twin = await scenario({ link: true, flow, esc, engine, wrongFirst, ...bud });
      assert.equal(twin.aState, none.aState, label); if (twin.aState === 'changed') aChanged += 1;
      assert.deepEqual(twin.auth, none.auth, `인증 호출 열 ${label}`);
      assert.equal(twin.auth.some((x) => x.includes('|TWIN|')), false, `짝의 값을 서버에 넣지 않는다 ${label}`);
      assert.deepEqual([twin.state, twin.reason, twin.pre], [none.state, none.reason, none.pre], `상태 · 사유 ${label}`);
      assert.deepEqual(twin.att, none.att, `시도 기록 ${label}`);
      assert.deepEqual(twin.led, none.led, `이 통로의 원장 ${label}`);
      assert.deepEqual(twin.changes, none.changes, `변경 호출 ${label}`);
      assert.equal(none.hint, null, `짝이 없으면 메모도 없다 ${label}`);
      if (twin.hint) { hinted += 1; assert.equal(twin.detail.startsWith(memoOf(twin.a.name)), true, label); assert.equal(R.stripTwinHint(twin.detail), none.detail, `메모를 뗀 나머지는 같다 ${label}`); } else assert.equal(twin.detail, none.detail, label);
      if (twin.auth.some((x) => x.endsWith('|reject'))) rejectedRuns += 1;
      if (engine !== 'local') {
        assert.ok(twin.secrets.length > 0, `엣지 묶음이 나갔다 ${label}`);
        assert.deepEqual(twin.secrets.map((x) => [x.kind, Object.keys(x.secret).sort(), (x.secret.tries || []).length, (x.secret.rootTries || []).length]),
          none.secrets.map((x) => [x.kind, Object.keys(x.secret).sort(), (x.secret.tries || []).length, (x.secret.rootTries || []).length]), `엣지 묶음 비밀의 칸 · 후보 수 ${label}`);
        for (const s of twin.secrets) {
          for (const k of Object.keys(s.secret)) assert.ok(SECRET_KEYS.includes(k), `묶음 비밀의 칸 ${k} ${label}`);
          const text = JSON.stringify(s.secret) + s.pub;
          for (const v of twin.twinVals) assert.equal(text.includes(v), false, `묶음(비밀 · 공개 인자)에 짝의 값이 없다 ${label}`);
          assert.equal(/twin/i.test(s.pub), false, `공개 인자에 짝이 없다 ${label}`);
        }
      }
    }
  });
}
test('① 헛돌지 않았다 — 위 표에서 뒤 통로의 후보가 실제로 거부된 칸 · 메모가 붙은 칸이 있다', () => {
  assert.ok(aChanged * 2 >= total, `앞 통로가 바뀐 칸 ${aChanged}/${total}`);
  assert.ok(rejectedRuns * 2 >= total, `거부가 난 칸 ${rejectedRuns}/${total}`);
  assert.ok(hinted * 3 >= total, `메모가 붙은 칸 ${hinted}/${total}`);
});

/* ══ ② 소스 스윕 — 지운 것이 되살아나지 않는다 ═══════════════════════════ */

const SRC = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src');
const WEB = path.join(SRC, '..', '..', 'web', 'src', 'views', 'tools');
const raw = (...p) => fs.readFileSync(path.join(SRC, ...p), 'utf8');
const GONE = /attachTwin|twinMapOf|twinTries|twinRoot|twinRoom|twinOff|provenRoot|confirmStrict|twin-changed|adoptTwin|twinValues|twinUnsure|twin-unknown|BREAKER_NEUTRAL|staleTwin|markTwinStale|twin-reject|TWIN_STALE|twinMiss|staleLeft|CLOSE_STALE_SQL|TWIN_CHECK|planCompareTally|VIA_REJECTED_MEMO|campaignVerifiedAccounts|'unsure'/;
test('② 소스 스윕 — 짝 값을 서버에 넣던 코드의 식별자가 없다(주석 포함) · 엔진 · 통로 · 정제 · 엣지 워커에는 짝이라는 낱말이 없다', () => {
  const files = [['pwrotate', 'engine.js'], ['pwrotate', 'runner.js'], ['pwrotate', 'ledger.js'], ['pwrotate', 'sanitize.js'], ['pwrotate', 'credsync.js'], ['agent', 'pwrotateWorker.js'],
    ['pwrotate', 'classify.js'], ['pwrotate', 'ops.js'], ['pwrotate', 'policy.js'], ['pwrotate', 'chSsh.js'], ['pwrotate', 'chGuest.js'], ['pwrotate', 'chWinrm.js'], ['pwrotate', 'exec.js'], ['pwrotate', 'edgeOps.js'],
    ['routes', 'admin', 'pwrotate.js'], ['mock', 'demo', 'pwrotate.js']];
  for (const f of files) { const m = GONE.exec(raw(...f)); assert.equal(m, null, `${f.join('/')}: ${m?.[0]}`); }
  for (const f of [['pwrotate', 'engine.js'], ['pwrotate', 'sanitize.js'], ['pwrotate', 'credsync.js'], ['agent', 'pwrotateWorker.js'], ['pwrotate', 'chSsh.js'], ['pwrotate', 'chGuest.js'], ['pwrotate', 'chWinrm.js'], ['pwrotate', 'exec.js'], ['pwrotate', 'edgeOps.js'], ['pwrotate', 'classify.js'], ['pwrotate', 'policy.js']]) {
    assert.equal(/twin/i.test(raw(...f)), false, `${f.join('/')} 에 twin 이 없다`);
  }
  for (const f of ['PwRun.jsx', 'pwText.js', 'pwCommon.jsx', 'PwTargets.jsx']) { const p = path.join(WEB, 'pwrotate', f); const m = GONE.exec(fs.readFileSync(p, 'utf8')); assert.equal(m, null, `${f}: ${m?.[0]}`); }
  // 러너가 짝에게서 읽는 것은 '검증된 계정이 있는가' 하나다 — 다른 대상의 원장 값을 여는 길이 없다
  const runner = stripComments(raw('pwrotate', 'runner.js'));
  const hints = runner.slice(runner.indexOf('async function twinHints('), runner.indexOf('async function applyPrecheck('));
  assert.ok(hints.length > 100);
  assert.equal((hints.match(/L\.\w+\(/g) || []).join(','), 'L.campaignVerifiedKeys(', '메모 판정의 원장 읽기는 한 함수 · 묶음에 한 번');
  assert.equal(/currentValue|plannedValue|openStrict|fingerprint/.test(hints), false, '값 · 지문을 읽지 않는다');
  const ledger = stripComments(raw('pwrotate', 'ledger.js'));
  const cvk = ledger.slice(ledger.indexOf('export async function campaignVerifiedKeys('), ledger.indexOf('export async function sameAsCurrent('));
  assert.match(cvk, /SELECT DISTINCT key FROM ledger WHERE campaign = \? AND phase = 'verified' AND plan IS NULL AND cur IS NOT NULL AND \$\{NOT_STALE\(\)\} AND key IN \(/);
  assert.equal(/SELECT[^`]*\bcur\b(?! IS NOT NULL)[^`]*FROM/.test(cvk), false, '값 칸을 읽어 오지 않는다');
  // 묶음 비밀 · 엔진 입력은 예전 다섯 칸 그대로
  assert.match(runner, /secret = \{ targets: Object\.fromEntries\(send\.map\(\(\{ input \}\) => \[input\.key, \{ tries: input\.tries, rootTries: input\.rootTries, plan: input\.plan, verify: input\.verify, via: input\.via \}\]\)\) \};/);
  // 메모 문구 · 표지 — 고정 문구(값 없음 · 백틱 · 강조 없음) · 표지는 한 벌(ops)
  assert.equal(R.twinHintMemo('srv-1'), memoOf('srv-1')); assert.equal(/`|\*\*|[0-9]/.test(R.twinHintMemo('')), false);
  assert.equal(R.twinHintMemo('가'.repeat(200)).length < 160, true, '이름은 자른다');
  assert.equal(R.stripTwinHint(`${memoOf('x')} · 뒤 메모`), '뒤 메모'); assert.equal(R.stripTwinHint(memoOf('x')), ''); assert.equal(R.stripTwinHint('그냥 메모'), '그냥 메모'); assert.equal(R.stripTwinHint(null), '');
});

/* ══ ③ 메모 — 붙는 조건 · 붙지 않는 조건 ═══════════════════════════════ */

test('③ twinHintable(순수) — 후보를 실제로 넣어 거부된 불일치만: 로그인 후보 불일치(거부 기록 있음) · 승격 후보 불일치(su:root 거부)', () => {
  const rej = (account) => ({ account, result: 'reject' });
  assert.equal(R.twinHintable({ state: 'mismatch', reason: 'auth-reject', attempts: [rej('admin')] }), true);
  assert.equal(R.twinHintable({ state: 'mismatch', reason: 'budget', attempts: [rej('admin')] }), true, '거부 뒤 상한에 걸린 불일치');
  assert.equal(R.twinHintable({ state: 'mismatch', reason: 'budget', attempts: [] }), false, '후보를 하나도 넣지 못한 예산 소진');
  assert.equal(R.twinHintable({ state: 'mismatch', reason: 'no-candidate', attempts: [] }), false);
  assert.equal(R.twinHintable({ state: 'mismatch', attempts: [{ account: 'admin', result: 'ok' }] }), false);
  assert.equal(R.twinHintable({ state: 'excluded', reason: 'no-escalation', attempts: [{ account: 'admin', result: 'ok' }, rej('su:root')] }), true);
  assert.equal(R.twinHintable({ state: 'excluded', reason: 'no-escalation', attempts: [{ account: 'admin', result: 'ok' }] }), false, 'root 후보를 넣지 못한 승격 실패');
  assert.equal(R.twinHintable({ state: 'excluded', reason: 'ad-account', attempts: [rej('su:root')] }), false);
  for (const st of ['unreachable', 'failed', 'changed', 'sent', 'pending', 'check', 'skipped']) assert.equal(R.twinHintable({ state: st, attempts: [rej('admin')] }), false, st);
  for (const v of [null, undefined, {}, { state: 'mismatch' }, { state: 'mismatch', attempts: 'x' }, { state: 'mismatch', attempts: [null] }]) assert.equal(R.twinHintable(v), false);
});

test('③ 붙는다 — 한 회차의 두 통로: 뒤 통로는 불일치 그대로(상태 · 사유 · 원장 · 시도 기록) + 메모 · 표지 · 화면 칸 { hint: true } · 인증을 더 보내지 않는다', async () => {
  reset(); await setSettings(BASE);
  const a = vmRow('m1', '10.62.0.1'); const b = bmRow('m1', '10.62.0.1'); const sv = mkServer(); servers.set(a.key, sv); servers.set(b.key, sv);
  const op = await mk('memo-m1', [a, b]);
  assert.deepEqual(JSON.parse(row(op.id, b.key).ref).twin, { key: a.key, name: a.name });
  await ready(op); const before = ledOf(b.key);
  await startW(op.id);
  assert.equal(row(op.id, a.key).state, 'changed');
  const t = row(op.id, b.key);
  assert.equal(t.state, 'mismatch'); assert.ok(Object.hasOwn(C.REASONS, t.reason), `사유는 엔진이 낸 그대로(${t.reason})`);
  assert.equal(t.hint, O.TWIN_HINT_MARK); assert.equal(t.detail.startsWith(memoOf(a.name)), true, t.detail);
  assert.deepEqual((await pub(op.id, b.key)).twinMemo, { hint: true }); assert.equal((await pub(op.id, a.key)).twinMemo, null);
  // 이 통로의 원장: 현재 값으로 적지 않는다(짝의 값을 가져오지 않는다) — 불일치가 예전에 하던 대로만 움직인다
  assert.equal(await curOf(b.key, 'admin'), null); assert.equal(await curOf(b.key, 'root'), null);
  assert.equal(ledOf(b.key).some((x) => /:verified:/.test(x)), false, `${before} → ${ledOf(b.key)}`);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ledger_stale WHERE key IN (?, ?)', a.key, b.key).n, 0, '짝의 원장에 낡음 표지를 달지 않는다');
  // 통로가 본 인증: 뒤 통로는 옛 후보만 넣었다(짝의 새 값 없음)
  const mine = sv._auth.filter((x) => x.key === b.key && x.kind !== 'validate');
  const twinVals = [await curOf(a.key, 'admin'), await curOf(a.key, 'root')];
  assert.ok(mine.length > 0); for (const x of mine) assert.equal(twinVals.includes(x.pw), false);
  // 닫기 미리보기 · 닫기: 불일치는 남는 서버(결과 모름 · 확인 필요)가 아니다 — 메모가 수를 바꾸지 않는다
  const pv = await O.closePreview(op.id);
  assert.deepEqual([pv.attentionLeft, pv.unknownLeft, pv.checkLeft, pv.changed], [0, 0, 0, 1]); assert.equal(Object.hasOwn(pv, 'staleLeft'), false);
  const closed = await R.closeOp(op.id); assert.deepEqual(Object.keys(closed).sort(), ['attentionLeft', 'ok']);
  assert.equal(row(op.id, b.key).hint, O.TWIN_HINT_MARK, '닫아도 메모는 남는다');
});

test('③ 붙는다 — 승격 후보 불일치(로그인은 됐는데 su root 후보가 거부) · 사전 점검 결과에도(다른 회차의 짝이 이미 바꾼 뒤)', async () => {
  reset(); await setSettings(BASE);
  // su 서버: a 가 root 만 바꿨다 → b 는 admin 으로 들어가지만 root 후보가 거부된다
  const a = vmRow('m2', '10.62.0.2'); const b = bmRow('m2', '10.62.0.2'); const sv = mkServer({ _sudo: false }); servers.set(a.key, sv); servers.set(b.key, sv);
  const opA = await mk('memo-m2', [a], { accounts: { linuxLogin: ['root'] }, candidates: [OLD_ROOT] }, false); await ready(opA); await startW(opA.id); await R.closeOp(opA.id);
  assert.equal(row(opA.id, a.key).state, 'changed'); assert.equal(sv.admin, OLD);
  const opB = await mk('memo-m2', [b], {}, false); linkRef(opB.id, b.key, { key: a.key, name: a.name });
  await quiet(() => R.startPrecheck(opB.id));
  const t = row(opB.id, b.key);
  assert.deepEqual([t.pre_state, t.pre_reason], ['excluded', 'no-escalation']);
  assert.equal(t.hint, O.TWIN_HINT_MARK); assert.equal(t.detail, memoOf(a.name));
  // 사람이 root 를 알려진 값으로 되돌린 뒤 다시 점검 → 통과: 메모 · 표지를 거둔다
  sv.root = OLD_ROOT;
  db.run('DELETE FROM attempts WHERE key = ?', b.key);
  await quiet(() => R.startPrecheck(opB.id));
  const t2 = row(opB.id, b.key);
  assert.equal(t2.pre_state, 'pending'); assert.equal(t2.hint, null); assert.equal(t2.detail || '', '');
  await R.closeOp(opB.id, { cancel: true });
});

test('③ 붙지 않는다 — 짝이 다른 작전 · 짝이 아직 검증 전 · 같은 서버로 보이는 대상이 셋 이상 · 불일치가 아님(닿지 못함) · 후보를 못 넣은 예산 소진 · 짝 칸이 없는 옛 회차', async () => {
  reset(); await setSettings(BASE);
  let n = 0;
  /** 주소만 같은 **다른 서버** 둘(a 는 제 서버를 바꾸고, b 의 서버는 사전 점검 뒤 누군가 값을 바꿔 불일치가 된다) — 메모 조건만 가른다. */
  const world = async ({ camp2 = null, aVerified = true, third = false, down = false, exhaust = false, noRef = false, control = false } = {}) => {
    n += 1; const id = `n${n}`; const ip = `10.63.0.${n}`;
    const a = vmRow(id, ip); const b = bmRow(id, ip); const c = bmRow(`${id}x`, ip);
    const svA = mkServer(aVerified ? {} : { _policy: true }); const svB = mkServer(); servers.set(a.key, svA); servers.set(b.key, svB); servers.set(c.key, mkServer());
    const camp = `memo-neg-${id}`;
    const opA = await mk(camp, [a], {}, false); await ready(opA); await quiet(() => startW(opA.id)); await R.closeOp(opA.id);
    assert.equal(row(opA.id, a.key).state === 'changed', aVerified);
    const rows = third ? withTwin([a, b, c]).filter((r) => r.key !== a.key) : [{ ...b, twin: noRef ? null : { key: a.key, name: a.name } }];
    const opB = await mk(camp2 || camp, rows, {}, false);
    if (exhaust) {   // 시도 상한이 이미 찬 서버 — 후보를 하나도 넣지 못한다(사전 점검 단계의 불일치 · 예산)
      seedRejects(b.key, St.loadSettings().perTargetTries);
      await quiet(() => R.startPrecheck(opB.id));
      const t = row(opB.id, b.key); await R.closeOp(opB.id, { cancel: true });
      return { t, a, b, auth: (svB._auth || []).length };
    }
    if (noRef) { const ref = JSON.parse(row(opB.id, b.key).ref); delete ref.twin; db.run('UPDATE op_targets SET ref = ? WHERE op_id = ? AND key = ?', JSON.stringify(ref), opB.id, b.key); }
    await ready(opB);
    if (down) svB._down = true; else { svB.admin = 'Someone#Else-admin'; svB.root = 'Someone#Else-root'; }
    if (control) assert.equal(JSON.parse(row(opB.id, b.key).ref).twin.key, a.key);
    await quiet(() => startW(opB.id));
    const t = row(opB.id, b.key); await R.closeOp(opB.id);
    return { t, a, b };
  };
  // 대조군: 조건이 다 맞으면 붙는다(아래 부정 사례가 헛돌지 않았다는 증거)
  const ok = await world({ control: true });
  assert.deepEqual([ok.t.state, ok.t.hint], ['mismatch', 'twin']); assert.equal(ok.t.detail.startsWith(memoOf(ok.a.name)), true);
  const other = await world({ camp2: 'memo-neg-다른-작전' });
  assert.deepEqual([other.t.state, other.t.hint], ['mismatch', null], '짝이 다른 작전에서 바뀜'); assert.equal(other.t.detail.includes('다른 통로'), false);
  const unver = await world({ aVerified: false });
  assert.deepEqual([unver.t.state, unver.t.hint], ['mismatch', null], '짝이 검증 전(바뀌지 않음)');
  const three = await world({ third: true });
  assert.equal(JSON.parse(three.t.ref).twin, null, '셋 이상이면 짝이 없다'); assert.deepEqual([three.t.state, three.t.hint], ['mismatch', null]);
  const down = await world({ down: true });
  assert.equal(down.t.state, 'unreachable'); assert.equal(down.t.hint, null, '불일치가 아니다');
  const ex = await world({ exhaust: true });
  assert.deepEqual([ex.t.pre_state, ex.t.pre_reason, ex.t.hint, ex.auth], ['mismatch', 'budget', null, 0], '후보를 하나도 넣지 못한 예산 소진(인증 0회)');
  const noRef = await world({ noRef: true });
  assert.deepEqual([noRef.t.state, noRef.t.hint], ['mismatch', null], '회차에 짝 칸이 없으면(옛 회차) 지금의 대상 목록으로 짝을 다시 찾지 않는다');
});

test('③ 짝의 원장 값에 거부 표지가 붙었으면(그 값이 서버 값이 아님을 안다) 메모를 붙이지 않는다 · iDRAC · ESXi 회차에는 붙이지 않는다', async () => {
  reset(); await setSettings(BASE);
  const a = vmRow('s1', '10.64.0.1'); const b = bmRow('s1', '10.64.0.1'); const svA = mkServer(); const svB = mkServer(); servers.set(a.key, svA); servers.set(b.key, svB);
  const opA = await mk('memo-stale', [a], {}, false); await ready(opA); await startW(opA.id); await R.closeOp(opA.id);
  assert.deepEqual([...(await Lg.campaignVerifiedKeys('memo-stale', [a.key, b.key, 'nope']))], [a.key]);
  assert.deepEqual([...(await Lg.campaignVerifiedKeys('memo-다른', [a.key]))], []);
  assert.deepEqual([...(await Lg.campaignVerifiedKeys('', [a.key]))], []); assert.deepEqual([...(await Lg.campaignVerifiedKeys('memo-stale', null))], []);
  for (const acct of ['admin', 'root']) await Lg.markStale(opA.id, a.key, acct);
  assert.deepEqual([...(await Lg.campaignVerifiedKeys('memo-stale', [a.key]))], [], '검증된 값이 전부 거부 표지');
  const opB = await mk('memo-stale', [{ ...b, twin: { key: a.key, name: a.name } }], {}, false); await ready(opB);
  svB.admin = 'Someone#Else-admin';
  await quiet(() => startW(opB.id));
  assert.deepEqual([row(opB.id, b.key).state, row(opB.id, b.key).hint], ['mismatch', null]);
  await R.closeOp(opB.id);
  // 묶음 하나에 원장 조회 한 문장(대상 수만큼이 아니다)
  const many = Array.from({ length: 900 }, (_, i) => `bm:many-${i}`);
  const calls = []; const realAll = db.all.bind(db);
  db.all = (sql, ...args) => { calls.push(sql); return realAll(sql, ...args); };
  try { await Lg.campaignVerifiedKeys('memo-stale', many); } finally { db.all = realAll; }
  assert.ok(calls.length <= 3, `900 대상에 ${calls.length} 문장`);
  // 종류: os 회차만
  const runner = stripComments(raw('pwrotate', 'runner.js'));
  assert.match(runner.slice(runner.indexOf('async function twinHints('), runner.indexOf('async function applyPrecheck(')), /if \(op\.kind !== 'os'\) return out;/);
});

test('③ 거둔다 — 다시 대기로 돌리면 표지 · 메모를 지우고, 재실행 결과가 달라지면(변경됨) 붙지 않는다 · 같은 불일치면 다시 붙는다(쌓이지 않는다)', async () => {
  reset(); await setSettings(BASE);
  const a = vmRow('r1', '10.65.0.1'); const b = bmRow('r1', '10.65.0.1'); const svA = mkServer(); const svB = mkServer(); servers.set(a.key, svA); servers.set(b.key, svB);
  const op = await mk('memo-r1', [a, b]); await ready(op);
  svB.admin = 'Someone#Else-admin';   // 주소만 같은 다른 서버 — 누군가 값을 바꿨다
  await startW(op.id);
  assert.deepEqual([row(op.id, a.key).state, row(op.id, b.key).state, row(op.id, b.key).hint], ['changed', 'mismatch', 'twin']);
  // 같은 불일치로 한 번 더: 메모는 하나
  await R.retryTargets(op.id, [b.key]);
  assert.equal(row(op.id, b.key).hint, null, '다시 대기로 돌리면 표지를 거둔다'); assert.equal(String(row(op.id, b.key).detail || '').includes('다른 통로'), false);
  db.run('DELETE FROM attempts WHERE key = ?', b.key);
  const again = async () => { await quiet(() => R.startPrecheck(op.id, { keys: [b.key] })); await quiet(() => R.makePlan(op.id, {}, { by: 'alice' })); await quiet(() => startW(op.id)); };
  await again();
  let t = row(op.id, b.key);
  assert.deepEqual([t.pre_state, t.hint], ['mismatch', 'twin'], '다시 점검해도 같은 불일치 — 다시 붙는다'); assert.equal(t.detail.split('이미 변경됨').length, 2, `메모는 한 번만: ${t.detail}`);
  // 사람이 값을 되돌려 놓았다 → 다시 돌리면 바뀐다: 메모 · 표지 없음
  svB.admin = OLD; db.run('DELETE FROM attempts WHERE key = ?', b.key);
  await R.retryTargets(op.id, [b.key]);
  await again();
  t = row(op.id, b.key);
  assert.equal(t.state, 'changed', `${t.state}/${t.reason}`); assert.equal(t.hint, null); assert.equal(String(t.detail || '').includes('다른 통로'), false);
  assert.equal((await pub(op.id, b.key)).twinMemo, null);
  await R.closeOp(op.id);
});

test('③ 옛 엣지(시작 확인을 모르는 판본)의 결과에도 붙는다 — 판정은 중앙이 결과를 적을 때 한다(엣지 회신의 hint · twin 칸은 받지 않는다)', async () => {
  reset(); await setSettings(BASE);
  const ex = { exec: `edge:${AG}` };
  const a = vmRow('o1', '10.66.0.1', ex); const b = bmRow('o1', '10.66.0.1', ex); const sv = mkServer(); servers.set(a.key, sv); servers.set(b.key, sv);
  const stop = pump(true);
  let op;
  try { op = await mk('memo-o1', [a, b]); await ready(op); await startW(op.id); } finally { stop(); }
  assert.deepEqual([row(op.id, a.key).state, row(op.id, b.key).state, row(op.id, b.key).hint], ['changed', 'mismatch', 'twin']);
  await R.closeOp(op.id);
  // 엣지가 표지를 지어 보내도 통과하지 않는다(정제 화이트리스트)
  const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
  const out = [...sanitizeResults('change', [{ key: 'bm:x', state: 'mismatch', reason: 'auth-reject', hint: 'twin', twin: { values: { root: 'x' } }, twinMemo: { hint: true }, attempts: [{ account: 'admin', fp: 'f'.repeat(24), result: 'unsure' }, { account: 'admin', fp: 'f'.repeat(24), result: 'reject' }], accounts: [] }], ['bm:x']).values()];
  assert.equal(out.length, 1); assert.equal(Object.hasOwn(out[0], 'hint'), false); assert.equal(Object.hasOwn(out[0], 'twin'), false); assert.equal(Object.hasOwn(out[0], 'twinMemo'), false);
  assert.deepEqual(out[0].attempts.map((x) => x.result), ['reject'], '시도 결과는 ok · reject 뿐');
});

test('③ 차단기 — 메모가 붙은 불일치는 실패로도 성공으로도 세지 않는다(연속 실패를 늘리지도 끊지도 않는다 · 같은 사유 · 실패율에도 안 든다)', async () => {
  reset(); await setSettings(BASE);
  const rows = Array.from({ length: 12 }, (_, i) => bmRow(`b${i}`, `10.67.0.${i + 1}`));
  const op = await mk('memo-breaker', rows, {}, false);
  const since = Date.now() - 1000;
  const put = (i, state, reason, hint, at) => db.run('UPDATE op_targets SET wave = 0, state = ?, reason = ?, hint = ?, done_at = ? WHERE op_id = ? AND key = ?', state, reason, hint, since + 10 + at, op.id, rows[i].key);
  const verdict = (o = {}) => R.breakerVerdictAgg(R.breakerInput(db, op.id, 0, since, { consecutive: 3, ...o }), { consecutive: 3, sameReason: 5, minSample: 10, failPct: 30, ...o });
  // 메모 붙은 불일치만 12대: 멈추지 않는다 — 표지가 없으면 연속 실패로 멈춘다(대조)
  for (let i = 0; i < 12; i += 1) put(i, 'mismatch', 'auth-reject', 'twin', i);
  assert.deepEqual(verdict(), { trip: false });
  db.run('UPDATE op_targets SET hint = NULL WHERE op_id = ?', op.id);
  assert.equal(verdict().trip, true, '대조: 표지가 없으면 멈춘다');
  // 끊지 않는다: 실패 · 실패 · (메모) · 실패 = 연속 3
  db.run("UPDATE op_targets SET state = 'pending', reason = '', hint = NULL, done_at = NULL WHERE op_id = ?", op.id);
  put(0, 'changed', '', null, 0); put(1, 'failed', 'change-failed', null, 1); put(2, 'failed', 'change-failed', null, 2); put(3, 'mismatch', 'auth-reject', 'twin', 3); put(4, 'failed', 'change-failed', null, 4);
  assert.deepEqual(verdict(), { trip: true, why: 'consecutive', n: 3 }, '사이에 낀 메모 줄이 연속을 끊지 않는다');
  // 늘리지 않는다: 실패 · 실패 · (메모) = 연속 2
  put(4, 'pending', '', null, 4); db.run('UPDATE op_targets SET done_at = NULL WHERE op_id = ? AND key = ?', op.id, rows[4].key);
  assert.deepEqual(verdict(), { trip: false }, '메모 줄은 연속 실패에 더하지 않는다');
  // 같은 사유 · 실패율: 메모 줄은 분모 · 분자 어디에도 없다(전체 대수에는 들어간다)
  db.run("UPDATE op_targets SET state = 'pending', reason = '', hint = NULL, done_at = NULL WHERE op_id = ?", op.id);
  for (let i = 0; i < 6; i += 1) put(i, 'mismatch', 'auth-reject', 'twin', i);
  for (let i = 6; i < 12; i += 1) put(i, 'changed', '', null, i);
  const input = R.breakerInput(db, op.id, 0, since, { consecutive: 3 });
  assert.deepEqual(input.groups.map((g) => [g.state, g.neutral, g.n]).sort(), [['changed', 0, 6], ['mismatch', 1, 6]]);
  assert.deepEqual(input.tail.map((r) => r.state), ['changed', 'changed', 'changed', 'changed', 'changed', 'changed'].slice(0, input.tail.length));
  assert.deepEqual(verdict(), { trip: false }, '같은 사유 6대(기준 5) · 실패율 50%(기준 30%)여도 세지 않는다');
  db.run('UPDATE op_targets SET hint = NULL WHERE op_id = ?', op.id);
  assert.equal(verdict().trip, true, '대조: 표지가 없으면 같은 사유로 멈춘다');
  // 판정 칸은 hint 하나 — 사유 문구 · 메모 문구를 보지 않는다
  const fn = stripComments(raw('pwrotate', 'runner.js')); const bi = fn.slice(fn.indexOf('export function breakerInput('), fn.indexOf('async function execute('));
  assert.equal(/detail|이미 변경됨/.test(bi), false);
  assert.equal((bi.match(/COUNT\(|SUM\(|MIN\(|MAX\(/g) || []).length, 1, '집계 함수는 한 문장에 하나');
  await R.closeOp(op.id, { cancel: true });
});

test('③ 종단 차단기 — 메모가 붙는 뒤 통로 6대가 회차를 세우지 않는다(짝이 없으면 연속 실패로 멈춘다 — 대조)', async () => {
  for (const link of [true, false]) {
    reset(); await setSettings({ ...BASE, concurrency: 1, batchSize: 1 });
    const rows = []; const tag = link ? 'L' : 'N';
    for (let i = 0; i < 6; i += 1) { const a = vmRow(`bk${tag}${i}`, `10.68.${link ? 1 : 2}.${i + 1}`); const b = bmRow(`bk${tag}${i}`, `10.68.${link ? 1 : 2}.${i + 1}`); const sv = mkServer(); servers.set(a.key, sv); servers.set(b.key, sv); rows.push(a, b); }
    // 앞 통로(VM)가 먼저, 뒤 통로(등록부)가 그 뒤에 끝나게 순서를 준다
    const ordered = [...rows.filter((r) => r.key.startsWith('vm:')), ...rows.filter((r) => r.key.startsWith('bm:'))];
    const op = await mk(`memo-bk-${tag}`, ordered, {}, link); await ready(op);
    // 첫 단계(시범) 뒤 남은 단계까지 — 멈추면 거기서 그친다
    for (let i = 0; i < 4; i += 1) { await quiet(() => startW(op.id)); if ((await O.opRow(op.id)).status !== 'idle' || !ordered.some((r) => row(op.id, r.key).state === 'pending')) break; }
    const o = await O.opRow(op.id);
    const states = ordered.map((r) => row(op.id, r.key).state);
    if (link) { assert.equal(o.status, 'idle', o.note); assert.deepEqual(states, [...Array(6).fill('changed'), ...Array(6).fill('mismatch')]); }
    else { assert.equal(o.status, 'paused', '대조: 짝이 없으면 연속 실패로 멈춘다'); assert.ok(states.filter((s) => s === 'mismatch').length >= 3); }
    await R.closeOp(op.id);
  }
});

/* ══ ④ 4차 점검 낮음 — L1 · L2 · I2 · L3 · I1 · 8번 ═══════════════════════ */

test('L1 — 지금 값과 같아 거절할 때의 "현재 값이 없는 서버" 수는 러너가 판정과 같은 읽기에서 센다(바꿀 계정 기준) · 라우트는 그 수를 그대로 싣는다', async () => {
  reset(); await setSettings(BASE);
  const S1 = 'Zx9#Single-Value-2026a';
  const rows = ['l1a', 'l1b', 'l1c'].map((id, i) => bmRow(id, `10.69.0.${i + 1}`)); for (const r of rows) servers.set(r.key, mkServer());
  const mkS = (name, list) => mk(name, list, { method: 'single', singleScope: 'all', accounts: { linuxLogin: ['root'] }, candidates: [OLD_ROOT, OLD] }, false);
  // 앞 작전: a 의 root 를 S1 으로 · b 는 **admin 만** 원장에 값이 있다(root 는 없다) · c 는 원장에 없다
  const op1 = await mkS('L1 앞', [rows[0]]); await ready(op1, { single: { values: { '*': S1 } } }); await startW(op1.id); await R.closeOp(op1.id);
  db.run("INSERT INTO ledger (key, account, cur, phase, campaign, updated_at) VALUES (?, 'admin', 'sealed-other-account', 'verified', 'x', ?)", rows[1].key, Date.now());
  const op2 = await mkS('L1 뒤', rows); const pre = await R.startPrecheck(op2.id); await pre.done;
  const bad = await R.makePlan(op2.id, { single: { values: { '*': S1 } } }, { by: 'alice' });
  assert.equal(bad.ok, false); assert.equal(bad.failureCount, 1);
  assert.equal(bad.noCurrentServers, 2, 'b(다른 계정의 값만 있음) · c(원장에 없음) — 예전 집계는 b 를 세지 않았다');
  const SAME = (await import('../src/pwrotate/policy.js')).ISSUE_TEXT['same-as-current'];
  assert.deepEqual(RT.planFailView(bad, SAME).sameValue, { values: 1, servers: 1, noCurrentServers: 2 });
  assert.equal(RT.planFailView.length, 2, '따로 센 수를 받는 셋째 인자가 없다');
  await R.closeOp(op2.id, { cancel: true });
});

test('L2 · I2 — 닫힌 회차의 재검증: 도는 동안에도 · 끝난 뒤에도 회차의 상태 · 메모를 쓰지 않는다(멈춰도 · 오류로 끝나도)', async () => {
  reset(); await setSettings(BASE);
  const a = bmRow('l2a', '10.70.0.1'); const sv = mkServer(); servers.set(a.key, sv);
  const op = await mk('L2 닫힌 재검증', [a], {}, false); await ready(op); await startW(op.id); await R.closeOp(op.id);
  const before = await O.opRow(op.id); assert.equal(before.status, 'done');
  const opWrites = []; const realRun = db.run.bind(db);
  const spy = () => { db.run = (sql, ...args) => { if (/UPDATE ops SET/.test(sql)) opWrites.push(sql); return realRun(sql, ...args); }; };
  // ① 보통의 재검증 — 도는 중에도 닫힌 상태
  let during = null;
  const base = chan(); const slow = { ...base, async validate(t, acct, pw) { during = (await O.opRow(op.id)).status; return base.validate(t, acct, pw); }, async open(t, acct, pw, o) { during = (await O.opRow(op.id)).status; return base.open(t, acct, pw, o); } };
  X._setChannelsForTest(() => ({ ssh: slow, guest: slow }));
  spy();
  try { const v = await R.startVerify(op.id, { re: true }); await v.done; } finally { db.run = realRun; }
  assert.equal(during, 'done', '도는 동안에도 닫힌 회차로 읽힌다(예전: running)');
  let after = await O.opRow(op.id);
  assert.deepEqual([after.status, after.note || ''], [before.status, before.note || '']);
  assert.match(row(op.id, a.key).detail, /재검증 통과/, '검증 자체는 돌았다');
  // ② 사람이 멈춘 재검증 — '멈췄습니다' 메모가 닫힌 회차에 남지 않는다
  const stopper = { ...base, async open(t, acct, pw, o) { R.stopRun(op.id); return base.open(t, acct, pw, o); }, async validate(t, acct, pw) { R.stopRun(op.id); return base.validate(t, acct, pw); } };
  X._setChannelsForTest(() => ({ ssh: stopper, guest: stopper }));
  spy();
  try { const v = await R.startVerify(op.id, { re: true }); await v.done; } finally { db.run = realRun; }
  after = await O.opRow(op.id);
  assert.deepEqual([after.status, after.note || ''], [before.status, before.note || ''], '멈춘 뒤에도 그대로');
  // ③ 던지는 통로 — 오류로 끝나도 그대로
  const boom = { ...base, async open() { throw new Error('boom'); }, async validate() { throw new Error('boom'); } };
  X._setChannelsForTest(() => ({ ssh: boom, guest: boom }));
  spy();
  try { const v = await R.startVerify(op.id, { re: true }); await v.done.catch(() => {}); } finally { db.run = realRun; }
  after = await O.opRow(op.id);
  assert.deepEqual([after.status, after.note || ''], [before.status, before.note || '']);
  assert.deepEqual(opWrites.filter((s) => /status|note/.test(s)), [], '닫힌 회차의 상태 · 메모 칸에 쓰는 문장이 없다');
  // 열린 회차는 예전 그대로(상태가 돌아온다)
  reset();
  const b = bmRow('l2b', '10.70.0.2'); servers.set(b.key, mkServer());
  const op2 = await mk('L2 열린 검증', [b], {}, false); await ready(op2); await startW(op2.id);
  const v2 = await R.startVerify(op2.id, { re: true }); await v2.done;
  assert.equal((await O.opRow(op2.id)).status, 'idle');
  await R.closeOp(op2.id);
});

/** root 변경이 서버에는 닿지만 결과를 못 받고 · 바로 뒤의 확인도 판정이 안 나는 통로(한 번). */
const brokenOnce = () => { const base = chan(); let broke = false; const wrap = { ...base, async open(t, acct, pw, o) { const r = await base.open(t, acct, pw, o);
  if (r.session && t.plan && Object.keys(t.plan).length && !broke) { const rc = r.session.change; const rs = r.session.trySu; r.session.change = async (p) => { await rc(p); broke = true; throw new Error('x'); }; r.session.trySu = async (x, y) => (broke ? 'error' : rs(x, y)); }
  return r; } }; return { ssh: wrap, guest: wrap }; };

test('L3 — 경유 값이 거부되어 기다리는 서버: 문구는 사유 라벨 하나(메모에 같은 글을 또 싣지 않는다) · 덮기 전 사유를 두었다가 풀린 검증에서 되돌린다', async () => {
  reset(); await setSettings(BASE);
  const b = bmRow('l3', '10.71.0.1'); const sv = mkServer(); servers.set(b.key, sv);
  const op = await mk('L3 경유', [b], {}, false); await ready(op);
  X._setChannelsForTest(brokenOnce);
  await startW(op.id);
  X._setChannelsForTest(fakeCh);
  assert.equal(row(op.id, b.key).state, 'verify-pending');
  const reason0 = row(op.id, b.key).reason;
  sv.admin = 'Someone#Else-0001';
  const verify = async (o = {}) => { sv._auth = []; const v = await R.startVerify(op.id, o); await v.done; return sv._auth.filter((x) => x.key === b.key).map((x) => `${x.kind}|${x.account}|${x.ok ? 'ok' : 'reject'}`); };
  assert.deepEqual(await verify(), ['login|admin|reject']);
  const reason1 = row(op.id, b.key).reason;   // 거부된 검증이 남긴 사유(덮기 전)
  assert.deepEqual(await verify(), [], '창 안: 인증을 보내지 않는다');
  let t = row(op.id, b.key);
  assert.deepEqual([t.state, t.reason, t.reason_prev], ['verify-pending', 'via-rejected', reason1]);
  assert.equal(String(t.detail || '').includes(C.REASONS['via-rejected']), false, '메모에는 사유 라벨과 같은 글이 없다(화면에 두 번 보였다)');
  assert.equal((await pub(op.id, b.key)).reasonText ?? C.reasonText(t.reason), C.REASONS['via-rejected']);
  assert.deepEqual(await verify(), []); assert.equal(row(op.id, b.key).reason_prev, reason1, '거듭 기다려도 보관한 사유를 via-rejected 로 덮지 않는다');
  // 시도 창이 지났다 · 값은 여전히 틀리다 — 사람이 누른 검증이 한 번 넣는다: 기다림이 풀렸으니 사유를 되돌린다(예전: 빈 값)
  const windowMs = St.loadSettings().tryWindowMin * 60_000;
  db.run('UPDATE attempts SET ts = ts - ? WHERE key = ?', windowMs + 60_000, b.key);
  assert.deepEqual(await verify(), ['login|admin|reject']);
  t = row(op.id, b.key);
  assert.deepEqual([t.state, t.reason, t.reason_prev], ['verify-pending', reason1, null], `되돌린다(처음 사유 ${reason0})`);
  assert.notEqual(reason1, 'via-rejected');
  await R.closeOp(op.id);
});

test('8번 — 검증의 경유 후보도 시도 예산 안에서만: 그 계정의 창 안 거부가 계정당 상한(또는 서버당 상한)에 닿았으면 넣지 않는다 · 이 회차가 보낸 값의 확인은 예전 그대로', async () => {
  for (const cap of ['account', 'target', 'none']) {
    reset(); await setSettings({ ...BASE, perAccountTries: 2, perTargetTries: 4 });
    const b = bmRow(`c8${cap}`, '10.72.0.1'); const sv = mkServer(); servers.set(b.key, sv);
    const op = await mk(`8번 ${cap}`, [b], {}, false); await ready(op);
    X._setChannelsForTest(brokenOnce);
    await startW(op.id);
    X._setChannelsForTest(fakeCh);
    assert.equal(row(op.id, b.key).state, 'verify-pending');
    // 창 안의 다른 거부(다른 지문)를 채운다 — 경유 후보(사전 점검에서 맞은 값)는 거부된 적이 없다
    if (cap === 'account') seedRejects(b.key, 2, 'admin');
    if (cap === 'target') { seedRejects(b.key, 2, 'su:root'); seedRejects(b.key, 2, 'ops9'); }
    sv._auth = [];
    const v = await R.startVerify(op.id); await v.done;
    const auth = sv._auth.filter((x) => x.key === b.key).map((x) => `${x.kind}|${x.account}|${x.ok ? 'ok' : 'reject'}`);
    const t = row(op.id, b.key);
    if (cap === 'none') { assert.deepEqual(auth, ['login|admin|ok', 'su|root|ok'], '대조: 상한 안이면 경유로 확인한다'); assert.notEqual(t.reason, 'via-rejected'); }
    else { assert.deepEqual(auth, [], `${cap}: 상한에 닿았으면 인증을 보내지 않는다`); assert.deepEqual([t.state, t.reason], ['verify-pending', 'via-rejected']); }
    await R.closeOp(op.id);
  }
});

test('I1 — 진행 탭이 보일 회차: 목록에 없는 선택은 기본 선택으로 떨어진다(사라진 회차를 주기마다 조회하지 않는다) · 방금 만든 회차만 예외 · 닫은 회차는 그대로', () => {
  const ops = [{ id: 'a', status: 'done' }, { id: 'b', status: 'idle' }, { id: 'c', status: 'paused' }];
  assert.equal(TX.pickOp('gone', ops), 'b'); assert.equal(TX.pickOp('gone', []), ''); assert.equal(TX.pickOp('gone', null), '');
  assert.equal(TX.pickOp('a', ops), 'a', '닫은 회차는 목록에 남는다 — 고정이 유지된다(R1)');
  assert.equal(TX.pickOp('new1', ops, 'new1'), 'new1', '방금 만든 회차는 목록에 아직 없어도 보인다');
  assert.equal(TX.pickOp('gone', ops, 'new1'), 'b', '예외는 그 id 하나');
  assert.equal(TX.pickOp('', ops, 'new1'), 'b'); assert.equal(TX.pickOp('c', ops, ''), 'c');
  const run = stripComments(fs.readFileSync(path.join(WEB, 'pwrotate', 'PwRun.jsx'), 'utf8'));
  assert.match(run, /const cur = pickOp\(sel, ops, fresh \|\| openOp\);/);
  assert.match(run, /const \[fresh, setFresh\] = useState\(''\);/);
});

test('화면 · 문구 — 배지는 twinMemo.hint 로만 · 닫기 창에 낡음 상자가 없다 · 금지 꼴(백틱 · 별표 강조 · 주황 확인 배지) 없음', () => {
  const run = stripComments(fs.readFileSync(path.join(WEB, 'pwrotate', 'PwRun.jsx'), 'utf8'));
  const memo = run.slice(run.indexOf('function TargetMemo('), run.indexOf('function OpPanel('));
  assert.match(memo, /const hint = row\.twinMemo\?\.hint === true;/);
  assert.match(memo, /<Badge tone="blue"><span data-pw-twin-hint="">다른 통로에서 변경됨<\/span><\/Badge>/);
  assert.equal(/twinMemo\.(done|check)|낡음|data-pw-close-stale/.test(run), false);
  const common = fs.readFileSync(path.join(WEB, 'pwrotate', 'pwCommon.jsx'), 'utf8');
  const help = /export const TWIN_HELP = '([^']+)'/.exec(common)?.[1] || /TWIN_HELP = "([^"]+)"/.exec(common)?.[1] || '';
  assert.ok(help.length > 20, 'TWIN_HELP'); assert.match(help, /값은 넘겨 쓰지 않습니다/); assert.equal(/`|\*\*/.test(help), false);
});
