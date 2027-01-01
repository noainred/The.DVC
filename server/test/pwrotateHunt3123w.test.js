import './_isolateConfig.js';
/**
 * pwrotateHunt3123w.test.js — v3.141 점검(2026-12-22 '버그 수정') W2 묶음: 대상 · VM 폴더 · 원장 · 로그인 정보 종합 탭과 그 조회(`views.js` · `ledger.listLedger`).
 * 가짜 통로만 쓴다(서버에 접속하지 않는다). 절대 시간 단언 없음. 화면 판정(`pwText.js`)은 서버가 준 줄로 그대로 돌려 대조한다.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt3123w-'));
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
const V = await import('../src/pwrotate/views.js');
const C = await import('../src/pwrotate/classify.js');
const Tg = await import('../src/pwrotate/targets.js');
const TX = await import('../../web/src/views/tools/pwrotate/pwText.js');
const TB = await import('../../web/src/views/tools/pwrotate/pwTabsText.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const { localStamp } = await import('../src/util/dayKey.js');
const db = await pwDb();

/* ── 가짜 서버 · 통로 ── */
const OLD = 'Old#Pass1-admin'; const OLD_ROOT = 'Old#Root1-root';
const servers = new Map();
const chan = () => ({
  async open(t, account, password) {
    const sv = servers.get(t.key);
    if (!sv || sv._down) return { login: 'unreachable' };
    if (sv[account] !== password) return { login: 'reject' };
    const su = async (a, pw) => (sv[a] === pw ? 'ok' : 'reject');
    return { login: 'ok', session: { persistent: true, family: t.family,
      async probe(accts) {
        const accounts = Object.fromEntries(accts.map((a) => [a, sv._local?.[a] || (sv[a] != null ? 'local' : 'missing')]));
        if (t.family === 'windows') return { isAdmin: true, isDc: !!sv._dc, builtinAdmin: 'Administrator', domain: false, accounts };
        return { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : 'sudo-nopasswd', accounts, uses: {} };
      },
      async trySudo() { return 'ok'; }, trySu: su, trySuDropped: su,
      async change(p) {
        if (sv._refuse?.has(p.account)) return { ok: false, code: 'policy-reject' };
        // 새 값이 아니라 엉뚱한 값이 들어간 서버(새 값 로그인이 거부된다) — 되돌리기는 그대로 된다
        if (sv._wrong?.has(p.account) && p.winMode !== 'reset') { sv[p.account] = `${p.newValue}!x`; return { ok: true }; }
        sv[p.account] = p.newValue; return { ok: true };
      },
      rekey() {}, async close() {} } };
  },
  async validate(t, a, pw) { const sv = servers.get(t.key); if (!sv || sv._down) return 'unreachable'; return sv[a] === pw ? 'ok' : 'unknown'; },
});
const mkServer = (o = {}) => ({ root: OLD_ROOT, admin: OLD, ...o });
let ipSeq = 0;
const vmRow = (id, o = {}) => ({ key: `vm:vc1:${id}`, kind: 'vm-linux', family: 'linux', channel: 'guest', noChannel: '', name: `${id}-vm`, hostName: `${id}-vm`, ip: `10.70.${Math.floor(ipSeq / 200)}.${(ipSeq++ % 200) + 1}`, port: 0, vcenterId: 'vc1', corp: 'vc1', corpName: 'A 법인', exec: 'local', ad: 'unknown', moref: 'vm-1', twin: null, folderPath: '/Prod', vmFolder: 'Prod', ...o });
const OFF = { channel: 'none', noChannel: 'powered-off' };
const mk = (campaign, rows, extra = {}) => O.createOp({ campaign, kind: 'os', method: 'random', candidates: [OLD, OLD_ROOT], accounts: { linuxLogin: ['admin'] }, pilotCount: 50, ...extra }, { by: 'alice', _targets: { rows } });
async function ready(op) { const r = await R.startPrecheck(op.id); await r.done; const p = await R.makePlan(op.id, {}, { by: 'alice' }); assert.equal(p.ok, true, JSON.stringify(p.failures || p.errors || '')); return p; }
async function wave(id, o = {}) { let w = await R.startWave(id, { by: 'alice', ackAttention: true, ...o }); if (w.needApproval) w = await R.approveWave(id, { by: 'bob', digest: w.digest }); await w.done; return w; }
const BASE = { twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, credSync: false };
async function reset(patch = {}) { X._setChannelsForTest(() => ({ ssh: chan(), guest: chan(), winrm: chan() })); E._resetForTest(); R._resetRunnerForTest(); await St.saveSettings({ ...St.loadSettings(), ...BASE, ...patch }); }
/** 대상 탭이 받는 줄 — 이름 → 줄(상태 `st` 를 붙인다). */
async function view(rows) {
  const out = await V.targetsWithStatus('os', { _load: async () => ({ rows, vcenters: [] }) });
  return Object.fromEntries(out.rows.map((r) => [r.name.replace(/-vm$/, ''), { ...r, st: TX.rowStatus(r, C.STATE_LABEL) }]));
}
const labels = (v) => Object.fromEntries(Object.entries(v).map(([k, r]) => [k, r.st.label]));

/* ══ F-1 · H1 · H2 — 회차를 닫아도 '바뀌지 않은 서버' 가 바뀐 것으로 보이지 않는다 ══ */

test('F-1 회차를 닫은 뒤에도 대상 줄이 그 회차의 결과를 말한다 — 일부만 변경 · 되돌림 · 거절 · 점검에서 걸림 · 손대지 않음이 ‘변경됨’ 이나 ‘기록 없음’ 이 되지 않는다', async () => {
  await reset();
  const rows = ['ok', 'part', 'rev', 'fail', 'left', 'mis', 'down'].map((n) => vmRow(`a${n}`)); const off = vmRow('aoff', OFF); rows.push(off);
  for (const r of rows) servers.set(r.key, mkServer());
  const key = (n) => `vm:vc1:a${n}`; const sv = (n) => servers.get(key(n));
  sv('part')._refuse = new Set(['admin']);        // root 는 바뀌고 admin 은 거절된다
  sv('rev')._wrong = new Set(['admin']);          // root 는 바뀌고 admin 은 되돌아간다
  sv('fail')._refuse = new Set(['root', 'admin']); // 하나도 바뀌지 않는다
  sv('mis').admin = 'Someone#Else9'; sv('down')._down = true;
  const op = await mk('f1-close', rows); await ready(op);
  await wave(op.id, { keys: ['ok', 'part', 'rev', 'fail'].map(key) });
  const open = await view(rows);
  assert.deepEqual(labels(open), { aok: '변경 · 검증됨', apart: '일부만 변경', arev: '되돌림 · 확인 필요', afail: '변경 거절', aleft: '변경 대기', amis: '후보 불일치', adown: '닿지 못함', aoff: '통로 없음' });
  await R.closeOp(op.id);
  const v = await view(rows);
  assert.deepEqual(labels(v), { aok: '변경 · 검증됨', apart: '일부만 변경', arev: '되돌림 · 확인 필요', afail: '변경 거절', aleft: '변경 안 됨', amis: '후보 불일치', adown: '닿지 못함', aoff: '통로 없음' });
  assert.notEqual(sv('part').root, OLD_ROOT); assert.equal(sv('part').admin, OLD, '실제로 admin 은 예전 값 그대로다');
  // 응답에 실린 꼴 — 열린 회차가 없으니 op 는 없고, 마지막 회차의 결과가 last 다. 계정 목록 · 지문 · 값은 싣지 않는다
  assert.equal(v.apart.op, null);
  assert.deepEqual(v.apart.last, { opId: op.id, campaign: 'f1-close', state: 'failed', reason: 'policy-reject', partial: true });
  assert.deepEqual([v.afail.last.state, v.afail.last.partial, v.aok.last.partial, v.amis.last.state], ['failed', false, false, 'mismatch']);
  assert.equal(/"(fp|combo|accounts|cur|plan|prev)":(?!\d)/.test(JSON.stringify(v.apart)), false, '계정 목록 · 지문 · 값이 실리지 않는다');
  // 폴더 합계 — 바뀐 것은 한 대뿐이고, 일부만 변경 · 되돌림 · 거절은 '확인 필요' 로 센다
  const counts = Object.fromEntries(TX.folderCounts(TX.folderTree(Object.values(v)).by).map((c) => [c.k, c.n]));
  assert.deepEqual(counts, { changed: 1, check: 3, nochannel: 1, rest: 3 });
});

test('F-1 같은 작전의 다음 회차(남은 서버를 잇는 회차)를 만들고 닫아도: 앞 회차에서 끝난 서버는 그대로 ‘변경 · 검증됨’, 일부만 바뀐 서버는 그대로 ‘일부만 변경’', async () => {
  await reset();
  const [ok, part, offLater] = ['bok', 'bpart', 'boff'].map((n) => vmRow(n));
  for (const r of [ok, part, offLater]) servers.set(r.key, mkServer());
  servers.get(part.key)._refuse = new Set(['admin']);
  const op1 = await mk('f1-camp', [ok, part, offLater]); await ready(op1); await wave(op1.id); await R.closeOp(op1.id);
  // 다음 회차를 만들 때 한 대는 꺼져 있다 — 만들 때의 순서상 '건너뜀' 이 아니라 '제외(전원 꺼짐)' 가 된다(값은 이 작전에서 이미 다 바뀌었다)
  const rows = [ok, part, { ...offLater, ...OFF }];
  const op2 = await mk('f1-camp', rows);
  assert.deepEqual(db.all('SELECT key, state FROM op_targets WHERE op_id = ? ORDER BY seq', op2.id).map((t) => t.state), ['skipped', 'pending', 'excluded']);
  let v = await view(rows);
  assert.deepEqual(labels(v), { bok: '변경 · 검증됨', bpart: '다시 변경 대기', boff: '변경 · 검증됨' }, '열려 있는 동안');
  await R.closeOp(op2.id);
  v = await view(rows);
  assert.deepEqual(labels(v), { bok: '변경 · 검증됨', bpart: '일부만 변경', boff: '변경 · 검증됨' }, '닫은 뒤 — 손대지 않은 회차가 앞 회차의 결과를 지우지 않는다');
  assert.equal(v.bok.last.opId, op1.id); assert.equal(v.bpart.last.partial, true);
});

test('F-1 새 작전의 회차가 바꾸지 않고 닫혔으면, 앞 작전에서 바뀐 서버라도 ‘변경 · 검증됨’ 이라고 하지 않는다(그 작전의 결과를 말한다)', async () => {
  await reset();
  const [a, b, c] = ['c1', 'c2', 'c3'].map((n) => vmRow(n)); for (const r of [a, b, c]) servers.set(r.key, mkServer());
  const op1 = await mk('f1-old', [a, b, c]); await ready(op1); await wave(op1.id); await R.closeOp(op1.id);
  assert.deepEqual(labels(await view([a, b, c])), { c1: '변경 · 검증됨', c2: '변경 · 검증됨', c3: '변경 · 검증됨' });
  const rows = [a, b, { ...c, ...OFF }]; servers.get(b.key)._down = true;
  const op2 = await mk('f1-new', rows); await ready(op2); await R.closeOp(op2.id);
  const v = await view(rows);
  assert.deepEqual(labels(v), { c1: '변경 안 됨', c2: '닿지 못함', c3: '통로 없음' });
  assert.deepEqual([v.c1.last.campaign, v.c1.last.partial], ['f1-new', false], '앞 작전에서 바뀐 것은 이 작전의 ‘일부만 변경’ 이 아니다');
  assert.ok(v.c1.ledger.changedAt, '앞 작전에서 바뀐 시각은 그대로 실린다');
});

test('F-1 나중에 만든 회차가 먼저 닫혀도(그 서버는 ‘다른 회차가 잡고 있음’) 실제로 다룬 회차의 결과가 보인다 · 취소한 회차는 결과가 아니다', async () => {
  await reset();
  const a = vmRow('d1'); servers.set(a.key, mkServer({ _refuse: new Set(['admin']) }));
  const op1 = await mk('f1-hold', [a]); await ready(op1);
  const op2 = await mk('f1-late', [a, vmRow('d2')]);
  assert.equal(db.get('SELECT reason FROM op_targets WHERE op_id = ? AND key = ?', op2.id, a.key).reason, 'in-other-op');
  assert.equal((await view([a])).d1.op.opId, op1.id, '열린 회차가 둘이면 그 서버를 실제로 잡은 회차');
  await R.closeOp(op2.id); await wave(op1.id); await R.closeOp(op1.id);
  let v = await view([a]);
  assert.equal(v.d1.last.opId, op1.id); assert.equal(v.d1.st.label, '일부만 변경');
  const op3 = await mk('f1-cancel', [a]); await R.closeOp(op3.id, { cancel: true });
  v = await view([a]); assert.equal(v.d1.last.opId, op1.id, '취소한 회차는 아무것도 하지 않았다 — 앞 회차의 결과를 덮지 않는다');
  // 취소를 막기 전 판(v3.122 까지)은 변경을 시작한 회차도 취소될 수 있었다 — 그 회차의 결과는 잃지 않는다
  db.run("UPDATE ops SET status = 'cancelled' WHERE id = ?", op1.id);
  assert.equal((await view([a])).d1.last?.opId, op1.id);
});

test('F-1 열린 회차가 둘이면(한쪽은 제외 · 건너뜀) 실제로 다루는 회차를 고른다 — 회차 번호의 순서와 무관하다', async () => {
  await reset();
  const [p, q, z] = ['e1', 'e2', 'e3'].map((n) => vmRow(n));
  const put = (id, at, t) => {
    db.run("INSERT INTO ops (id, campaign, kind, scope, status, phase, wave, cfg, created_at, updated_at) VALUES (?,?,'os','fleet','idle','created',-1,'{}',?,?)", id, `camp-${id}`, at, at);
    t.forEach(([r, state, reason], i) => db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, state, reason) VALUES (?,?,?,'vc1','local','vm-linux','guest',?,?)", id, r.key, i, state, reason));
  };
  const at = Date.now() - 60_000;
  put('op-0000', at, [[p, 'excluded', 'powered-off'], [q, 'mismatch', ''], [z, 'excluded', 'laps']]);
  put('op-ffff', at + 1, [[p, 'pending', ''], [q, 'excluded', 'in-other-op'], [z, 'skipped', '']]);
  const v = await view([p, q, z]);
  assert.deepEqual([v.e1.op.opId, v.e2.op.opId, v.e3.op.opId], ['op-ffff', 'op-0000', 'op-0000']);
  assert.deepEqual(labels(v), { e1: '변경 대기', e2: '후보 불일치', e3: '제외' });
  assert.equal(v.e3.st.reason, 'laps', '제외한 까닭을 함께 준다');
  db.run("DELETE FROM op_targets WHERE op_id IN ('op-0000','op-ffff')"); db.run("DELETE FROM ops WHERE id IN ('op-0000','op-ffff')");
});

test('F-1 이 작전에서 계정 일부만 검증된 서버가 다음 회차에서 제외 · 점검 탈락하면 ‘변경 · 검증됨’ 이 아니라 ‘일부만 변경’ 이다 · 검증된 값이 나중에 거부된 서버는 ‘끝난 서버’ 로 치지 않는다', async () => {
  await reset();
  const [half, full, bad, mis] = ['k1', 'k2', 'k3', 'k4'].map((n) => vmRow(n)); const at = Date.now() + 1000;
  const led = (r, account, campaign, phase = 'verified') => db.run("INSERT INTO ledger (key, account, name, corp, kind, phase, campaign, changed_at, verified_at, updated_at) VALUES (?,?,?,'vc1','vm-linux',?,?,?,?,?)", r.key, account, r.name, phase, campaign, phase === 'verified' ? at : null, phase === 'verified' ? at : null, at);
  for (const r of [half, full, bad, mis]) { led(r, 'root', 'f1-half'); led(r, 'admin', r === half || r === mis ? '' : 'f1-half', r === half || r === mis ? 'none' : 'verified'); }
  db.run('INSERT INTO ledger_stale (key, account, ts, op_id) VALUES (?,?,?,?)', bad.key, 'admin', at, 'op-rv');
  db.run("INSERT INTO ops (id, campaign, kind, scope, status, phase, wave, cfg, created_at, updated_at) VALUES ('op-half','f1-half','os','fleet','done','wave',0,'{}',?,?)", at, at);
  const put = (r, i, state, reason, pre = 'pending', preReason = '') => db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, state, reason, pre_state, pre_reason) VALUES ('op-half',?,?,'vc1','local','vm-linux','guest',?,?,?,?)", r.key, i, state, reason, pre, preReason);
  put(half, 0, 'excluded', 'powered-off'); put(full, 1, 'excluded', 'powered-off'); put(bad, 2, 'excluded', 'powered-off'); put(mis, 3, 'pending', '', 'mismatch', 'no-candidate');
  const v = await view([half, full, bad, mis]);
  assert.deepEqual(labels(v), { k1: '일부만 변경', k2: '변경 · 검증됨', k3: TX.STALE_LABEL, k4: '일부만 변경' });
  assert.deepEqual(v.k1.last, { opId: 'op-half', campaign: 'f1-half', state: 'excluded', reason: 'powered-off', partial: true });
  assert.equal(v.k2.last, null, '이 작전에서 계정이 모두 검증된 서버 — 원장이 답이다');
  assert.equal(v.k3.last?.state, 'excluded', '거부된 값이 있으면 이 작전에서 끝난 서버가 아니다(다음 회차도 건너뛰지 않는다)');
  assert.deepEqual([v.k4.last.state, v.k4.last.reason], ['mismatch', 'no-candidate'], '점검에서 걸린 상태 · 사유를 그대로 준다'); assert.equal(v.k4.st.reason, 'no-candidate');
  db.run("DELETE FROM op_targets WHERE op_id = 'op-half'"); db.run("DELETE FROM ops WHERE id = 'op-half'");
  for (const r of [half, full, bad, mis]) { db.run('DELETE FROM ledger WHERE key = ?', r.key); db.run('DELETE FROM ledger_stale WHERE key = ?', r.key); }
});

test('F-1 열린 회차가 다루지 않는 서버(그때 다른 회차가 잡고 있어 뺀 서버)에는 그 다른 회차의 결과를 싣는다 — 열린 회차가 있다는 까닭으로 잃지 않는다', async () => {
  await reset();
  const a = vmRow('m1'); servers.set(a.key, mkServer({ _refuse: new Set(['admin']) }));
  const op1 = await mk('f1-first', [a]); await ready(op1);
  const op2 = await mk('f1-second', [a, vmRow('m2')]);
  await wave(op1.id); await R.closeOp(op1.id);                       // 앞 회차는 닫혔고, 그 서버를 다루지 않는 뒤 회차는 아직 열려 있다
  const v = await view([a]);
  assert.equal(v.m1.op.opId, op2.id); assert.deepEqual([v.m1.last?.opId, v.m1.last?.partial], [op1.id, true]);
  assert.equal(v.m1.st.label, '일부만 변경'); assert.equal(v.m1.st.campaign, 'f1-first');
  await R.closeOp(op2.id, { cancel: true });
});

test('F-1 비용: 다른 종류(iDRAC · ESXi)의 닫힌 회차는 읽지 않는다', async () => {
  await reset();
  const a = vmRow('n1'); const at = Date.now() + 5000;
  db.tx(() => {
    for (let k = 0; k < 20; k += 1) db.run("INSERT INTO ops (id, campaign, kind, scope, status, phase, wave, cfg, created_at, updated_at) VALUES (?,'other','idrac','fleet','done','wave',1,'{}',?,?)", `op-idr${k}`, at + k, at + k);
    db.run("INSERT INTO ops (id, campaign, kind, scope, status, phase, wave, cfg, created_at, updated_at) VALUES ('op-osone','mine','os','fleet','done','wave',1,'{}',?,?)", at - 1, at - 1);
    db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, state, reason) VALUES ('op-osone',?,0,'vc1','local','vm-linux','guest','unreachable','network')", a.key);
  });
  const all = db.all; const seen = []; db.all = (sql, ...x) => { if (/op_targets/.test(sql) && !/EXISTS/.test(sql)) seen.push(x.find((y) => /^op-/.test(String(y)))); return all(sql, ...x); };
  let v; try { v = await view([a]); } finally { db.all = all; }
  assert.equal(v.n1.last.opId, 'op-osone'); assert.deepEqual(seen, ['op-osone'], `읽은 회차: ${seen.join(' ')}`);
  db.tx(() => { db.run("DELETE FROM op_targets WHERE op_id = 'op-osone'"); db.run("DELETE FROM ops WHERE id = 'op-osone' OR id LIKE 'op-idr%'"); });
});

test('F-1 앞 회차가 ‘결과 모름’ 으로 남긴 서버는 새 회차가 열려 있어도(아직 손대기 전) ‘변경 대기’ 가 아니라 확인 필요다', async () => {
  await reset();
  const a = vmRow('g1'); servers.set(a.key, mkServer());
  const op1 = await mk('f1-sent', [a]); await ready(op1);
  for (const r of await Lg.plannedAccounts(op1.id, a.key)) await Lg.markSent(op1.id, a.key, r.account);
  db.run("UPDATE op_targets SET state = 'sent', reason = 'timeout', sent_at = ? WHERE op_id = ? AND key = ?", Date.now(), op1.id, a.key);
  await R.closeOp(op1.id);
  let v = await view([a]); assert.equal(v.g1.st.k, 'check'); assert.equal(v.g1.st.tone, 'red');
  const op2 = await mk('f1-next', [a]);
  v = await view([a]);
  assert.equal(v.g1.op.opId, op2.id); assert.equal(v.g1.st.k, 'check', JSON.stringify(v.g1.st)); assert.equal(v.g1.st.campaign, 'f1-sent', '회차 칸은 그 상태를 남긴 회차');
  await R.closeOp(op2.id, { cancel: true });
});

test('F-1 비용: 대상 수만큼 조회하지 않는다 · 최신 회차에서 모두 풀리면 옛 회차를 훑지 않는다 · 한 번도 회차에 든 적 없는 서버가 섞여도 같다', async () => {
  await reset();
  const N = 3000; const rows = Array.from({ length: N }, (_, i) => vmRow(`h${i}`)); const fresh = Array.from({ length: 50 }, (_, i) => vmRow(`hn${i}`));
  const base = Date.now() + 60_000;   // 앞 시험들이 닫은 회차보다 뒤(= 최신)
  db.tx(() => {
    for (let k = 0; k < 30; k += 1) {
      const id = `op-bulk${String(k).padStart(2, '0')}`;
      db.run("INSERT INTO ops (id, campaign, kind, scope, status, phase, wave, cfg, created_at, updated_at, finished_at) VALUES (?,?,'os','fleet','done','wave',1,'{}',?,?,?)", id, `bulk-${k}`, base + k * 1000, base, base);
      const part = k === 29 ? rows : rows.slice(0, 40);
      part.forEach((r, i) => db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, state, reason, accounts) VALUES (?,?,?,'vc1','local','vm-linux','guest',?,'',?)", id, r.key, i, k === 29 && i % 2 ? 'failed' : 'changed', '[{"account":"root","state":"changed"},{"account":"admin","state":"failed"}]'));
    }
  });
  const all = db.all; const seen = [];
  db.all = (sql, ...a) => { seen.push(sql); return all(sql, ...a); };
  let v; try { v = await view([...rows, ...fresh]); } finally { db.all = all; }
  assert.equal(Object.values(v).filter((r) => r.last?.opId === 'op-bulk29').length, N, '전부 최신 회차에서 풀린다');
  assert.equal(Object.values(v).filter((r) => r.last?.partial).length, N / 2); assert.equal(v.hn0.last, null);
  assert.ok(seen.length < 30, `조회 ${seen.length}번 — 대상 ${rows.length + fresh.length}대 · 닫힌 회차 30개`);
  const perOp = seen.filter((s) => /FROM op_targets/.test(s) && /t\.op_id = \?/.test(s)).length;
  assert.ok(perOp <= 2, `최신 회차 하나(나눠 읽기 2번)로 끝난다 — ${perOp}번`);
  // 가장 옛 회차에만 있는 서버 한 대 — 그 사이 회차(여기서는 29개 · 하나는 3,000대)를 통째로 읽지 않고 그 서버만 짚는다
  const old = vmRow('hold');
  db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, state, reason) VALUES ('op-bulk00',?,99999,'vc1','local','vm-linux','guest','unreachable','network')", old.key);
  let read = 0; db.all = (sql, ...a) => { const r = all(sql, ...a); if (/FROM op_targets t|CROSS JOIN op_targets/.test(sql) && !/EXISTS/.test(sql)) read += r.length; return r; };
  try { v = await view([old]); } finally { db.all = all; }
  assert.deepEqual([v.hold.last.opId, v.hold.st.label], ['op-bulk00', '닿지 못함']); assert.equal(read, 1, `읽은 줄 ${read}`);
  db.tx(() => { db.run("DELETE FROM op_targets WHERE op_id LIKE 'op-bulk%'"); db.run("DELETE FROM ops WHERE id LIKE 'op-bulk%'"); });
});

test('F-1 화면과 서버가 같은 목록으로 판정한다 — 손댄 상태(TOUCHED)', () => {
  assert.deepEqual([...V.TOUCHED].sort(), [...TX.TOUCHED].sort());
  for (const s of V.TOUCHED) assert.ok(C.STATE_LABEL[s], `${s} — 없는 상태`);
});

/* ══ F-32 — 폴더로 만든 회차가 화면에서 센 서버와 같다 ══ */

test('F-32 폴더 범위 — 화면이 세는 서버와 서버가 회차에 넣는 서버가 같다(최상위 · 하위 · 폴더를 모르는 VM · 이름이 이어지는 폴더 · 다른 법인 · 물리 서버 · 데이터센터가 둘 이상인 vCenter 의 길)', () => {
  const at = (id, folderPath, o = {}) => vmRow(`p${id}`, { folderPath, ...o });
  const rows = [at(1, '/Prod'), at(2, '/Prod/Web'), at(3, '/Prod2'), at(4, null), at(5, ''), at(6, '/'), at(7, '/Prod', { corp: 'vc2' }), at(8, null, { kind: 'bm-linux' }), at(9, '/Prod', { kind: 'vm-unknown' }), at(10, '/prod'), at(11, '/DC-A/Prod'), at(12, '/DC-A')];
  for (const [folder, n] of [[{ vcenterId: 'vc1', path: '' }, 10], [{ vcenterId: 'vc1', path: '/DC-A' }, 2], [{ vcenterId: 'vc1', path: '/DC-A/Prod' }, 1], [{ vcenterId: 'vc1', path: '/Prod' }, 3], [{ vcenterId: 'vc1', path: '/Prod/Web' }, 1], [{ vcenterId: 'vc2', path: '' }, 1], [{ vcenterId: 'vc3', path: '' }, 0]]) {
    const inOp = Tg.filterTargets(rows, { folder }).map((r) => r.key);
    assert.deepEqual(rows.filter((r) => TB.inFolder(r, folder)).map((r) => r.key), inOp, JSON.stringify(folder)); assert.equal(inOp.length, n, JSON.stringify(folder));
  }
});

/* ══ F-26 — 화면이 읽은 대로 서버가 받는다 ══ */

test('F-26 추가 서버 붙여넣기 — 화면이 읽어 보낸 줄을 서버가 그대로 받는다(종류 · 이름 · 포트) · 한 번에 넣는 수가 같다 · 서버가 말하는 줄 번호는 입력칸의 줄로 바뀐다', () => {
  const p = TX.parseExtraLines('10.30.0.1\n\n10.30.0.2, db-2\n10.30.0.3, db-3, windows\n10.30.0.4, db-4, 리눅스, 2222\n10.30.0.5, db-5, 2022\n10.30.0.6, , win', 'vc1');
  assert.deepEqual([p.errors, p.over], [[], 0]);
  assert.deepEqual(V.parseExtra(p.servers).map((x) => [x.corp, x.kind, x.name, x.host, x.port]), [
    ['vc1', 'bm-linux', '10.30.0.1', '10.30.0.1', 22], ['vc1', 'bm-linux', 'db-2', '10.30.0.2', 22], ['vc1', 'bm-windows', 'db-3', '10.30.0.3', 0],
    ['vc1', 'bm-linux', 'db-4', '10.30.0.4', 2222], ['vc1', 'bm-linux', 'db-5', '10.30.0.5', 2022], ['vc1', 'bm-windows', '10.30.0.6', '10.30.0.6', 0]]);
  const many = (n) => TX.parseExtraLines(Array.from({ length: n }, (_, i) => `10.40.${i >> 8}.${i & 255}`).join('\n'));
  assert.equal(many(TX.EXTRA_MAX).over, 0); assert.equal(V.parseExtra(many(TX.EXTRA_MAX).servers).length, TX.EXTRA_MAX, '화면이 받는 만큼 서버도 받는다');
  const over = many(TX.EXTRA_MAX + 1); assert.equal(over.over, 1); assert.throws(() => V.parseExtra(over.servers), /까지 넣을 수 있습니다/);
  // 서버만 아는 오류(주소 꼴 · 같은 주소) — 서버의 번호는 보낸 줄의 차례라, 빈 줄이 있으면 입력칸과 어긋난다
  const say = (text) => { const q = TX.parseExtraLines(text); assert.deepEqual(q.errors, []); try { V.parseExtra(q.servers); } catch (e) { return [e.message, TB.realLines(e.message, q.lines)]; } return assert.fail('거절해야 한다'); };
  assert.deepEqual(say('10.30.0.1\n\n\nbad host!'), ['2번째 줄: 주소 형식이 아닙니다', '4번째 줄: 주소 형식이 아닙니다']);
  assert.deepEqual(say('\n10.30.0.1\n10.30.0.2\n\n10.30.0.1'), ['3번째 줄: 1번째 줄과 같은 주소입니다', '5번째 줄: 2번째 줄과 같은 주소입니다']);
});

test('F-26 규칙 미리보기 — 서버가 만들 값과 같고 · 서버가 값을 내지 못하는 조각은 ‘?’ 다 · 만들기 앞의 글자 수 검사도 서버와 같은 것을 거른다', async () => {
  const P = await import('../src/pwrotate/policy.js');
  const n = { value: 0, issue: 0 };
  for (const name of ['web-prod-0142', 'db1', 'a', '', '한글', 'web_prod.corp.example', 'A-1']) for (const ip of ['10.20.30.142', '10.1.2.3', '', 'fd00::1', '10.20.30'])
    for (const from of ['head', 'tail']) for (const cs of ['upper', 'lower', 'keep']) for (const h of [1, 3, 4, 16]) for (const d of [1, 3, 6]) {
      const rule = { tokens: [{ type: 'host', from, n: h, case: cs }, { type: 'fixed', text: '#' }, { type: 'secret' }, { type: 'ip', n: d }] };
      const r = P.normalizeRule(rule); assert.equal(r.ok, true); const got = P.composePassword(r.rule, { name, ip }, '●●●●'); const shown = TX.rulePreview(rule, { name, ip });
      if (got.issue) { n.issue += 1; assert.ok(shown.includes('?'), `${name} ${ip} ${h}/${d}: ${shown}`); } else { n.value += 1; assert.equal(shown, got.value); }
    }
  assert.ok(n.value > 100 && n.issue > 100, JSON.stringify(n));
  for (const type of ['host', 'ip']) for (const v of ['', 0, 1, 1.5, 6, 7, 16, 17, -3, 'x', null, undefined]) {
    const rule = { tokens: [{ type, n: v }, { type: 'secret' }] }; const ok = P.normalizeRule(rule).ok;
    assert.equal(TB.ruleIssue(rule) === '', ok, `${type} ${v}`); assert.equal(TX.rulePreview(rule, { name: 'web-prod-seoul-0142', ip: '10.20.30.142' }).includes('?'), !ok, `${type} ${v} 미리보기`);   // 이름이 16자보다 길어, 물음표는 글자 수가 틀렸을 때만 나온다
  }
  for (const text of ['', '#', null]) { const rule = { tokens: [{ type: 'fixed', text }, { type: 'secret' }] }; assert.equal(TB.ruleIssue(rule) === '', P.normalizeRule(rule).ok, `고정 문구 ${text}`); }
});

/* ══ F-6 — 설정 탭을 연 사이 다른 사람이 저장한 칸이 내 저장으로 되돌아가지 않는다 ══ */

test('F-6 화면이 바뀐 칸만 보내면(settingsPatch) 서버의 실제 합치기에서 다른 사람이 저장한 칸이 남는다 — 전부 보내면 되돌아간다', () => {
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const read = St.normalizeSettings({ window: { tzByCorp: { vc1: 'Europe/Warsaw' } } });
  const now = St.normalizeSettings({ perAccountTries: 1, revert: false, window: { enabled: true, tzByCorp: { vc1: 'Europe/Warsaw', vc3: 'Asia/Tokyo' } }, breaker: { consecutive: 2 }, complexity: { minLen: 20 }, linuxLogin: ['root', 'ops'] }, read);
  const mine = copy(read); mine.breaker.failPct = 20; mine.window.start = '21:00'; mine.window.tzByCorp = { vc2: 'America/New_York' }; mine.revealSeconds = 60; mine.waves = [10, 100]; mine.winLogin = ['Administrator', 'svcadmin'];
  const patch = TB.settingsPatch(read, mine, now);
  assert.equal(St.settingsFormatIssue(patch), null, '보내는 칸은 전부 서버가 아는 칸 · 형식이다');
  assert.deepEqual(St.normalizeSettings(patch, now), { ...now, revealSeconds: 60, waves: [10, 100], winLogin: ['Administrator', 'svcadmin'], breaker: { ...now.breaker, failPct: 20 }, window: { ...now.window, start: '21:00', tzByCorp: { vc3: 'Asia/Tokyo', vc2: 'America/New_York' } } });
  assert.deepEqual(St.normalizeSettings(TB.settingsPatch(read, copy(read), now), now), now, '바꾼 것이 없으면 아무것도 바뀌지 않는다');
  const whole = St.normalizeSettings(mine, now);   // 고치기 전의 화면(전부 보냄)
  assert.deepEqual([whole.perAccountTries, whole.revert, whole.window.enabled, whole.complexity.minLen], [2, true, false, 14], '전부 보내면 다른 사람의 저장이 되돌아간다(재현)');
});

test('손상된 설정 — 상태 응답이 준 값 전부(화면이 보내는 것)를 실제 저장 라우트가 받아 잠금이 풀린다 · 손상되기 전에 읽어 둔 화면이면 그 값이 되살아난다 · 설정에 없는 칸은 섞이지 않는다', async () => {
  const RT = await import('../src/routes/admin/pwrotate.js'); const chains = new Map(); const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h.at(-1)); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') });
  const call = async (key, body = {}) => { const res = { code: 200, status(c) { this.code = c; return this; }, set() { return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; } }; const [m, p] = key.split(' '); await chains.get(key)({ method: m.toUpperCase(), route: { path: p }, headers: {}, body, params: {}, query: {}, user: { username: 'alice' }, ip: '127.0.0.1' }, res); return res; };
  const f = path.join(tmp, 'pwrotate-settings.json'); const now = async () => (await call('get /pwrotate/status')).body; const strict = 'base-lost' in St.WEAKEN_TEXT;   // 합치기 전의 서버(설정에 없는 칸 · 빈 저장을 받아 주던 판)와 가른다
  // 화면이 들고 있는 값 — 목록 칸은 글자로 고쳐 적었다가 다시 읽은 것이다(PwSettings 의 draft)
  const asDraft = (s) => ({ ...JSON.parse(JSON.stringify(s)), waves: TB.numberList(s.waves.join(', ')), linuxLogin: s.linuxLogin.join(', ').split(/[\s,]+/), winLogin: s.winLogin.join(', ').split(/[,\n]+/).map((x) => x.trim()) });
  St.saveSettings({ ...St.normalizeSettings({}), batchSize: 3, perAccountTries: 1, winLogin: ['Administrator', 'svcadmin'], window: { enabled: true, start: '21:30', end: '05:10', tz: 'Asia/Seoul', tzByCorp: {} } }); const seen = asDraft((await now()).settings);
  for (const [name, screen, want] of [['손상되기 전에 읽은 화면', () => seen, seen], ['손상된 뒤에 연 화면', (st) => asDraft(st.settings), St.normalizeSettings({})]]) {
    fs.writeFileSync(f, '{"twoPerson": tru'); const st = await now(); assert.equal(st.settingsError?.kind, 'corrupt', name); assert.deepEqual(st.settings, St.normalizeSettings({}), '손상된 동안 서버가 주는 것은 기본값이다'); assert.throws(() => St.readableSettings(), /손상/);
    const mine = screen(st); const body = TB.settingsToSend(mine, mine, st.settings, true); assert.deepEqual(TB.settingsToSend(mine, mine, mine, false), {}, '바꾼 칸만 보내던 길 — 보낼 것이 없다(재현)');
    if (strict) { const none = await call('put /pwrotate/settings', { settings: {} }); assert.equal(none.code, 400, '빈 저장으로는 풀 수 없다'); assert.equal((await call('put /pwrotate/settings', { settings: { ...body, extra: 1 } })).code, 400, '설정에 없는 칸이 섞이면 거절한다'); }
    const r = await call('put /pwrotate/settings', { settings: body }); assert.equal(r.code, 200, `${name}: ${r.body?.reason}`); assert.equal(r.body.applied, true); if (strict) assert.equal(r.body.soleOwner, true, '승인할 다른 소유자가 없는 곳 — 승인 없이 적용한 사실을 답에 남긴다');
    const after = await now(); assert.equal(after.settingsError, null, name); assert.deepEqual(after.settings, want, name); assert.deepEqual(St.readableSettings(), want);
  }
  // 승인할 다른 소유자가 있는 곳 — 바꾼 칸이 없어도 요청이 되고, 승인하면 화면의 값이 저장된다
  if (strict) {
    fs.writeFileSync(f, '{"twoPerson": tru'); const p = St.proposeSettings(TB.settingsToSend(seen, seen, null, true), { by: 'alice', approvers: 1 }); assert.equal(p.applied, false); assert.ok(p.pending.weak.some((w) => w.code === 'base-lost')); assert.equal(St.settingsLoadError()?.kind, 'corrupt', '승인 전에는 잠겨 있다');
    St.approveSettings({ by: 'bob', digest: p.pending.digest }); assert.deepEqual(St.readableSettings(), seen);
  }
});

test('E-19 저장 · 승인의 답을 받아들일 때 남긴 칸(keepMine)은 다음 저장에서 그대로 서버에 들어간다 — 그 사이 다른 사람이 저장한 칸은 되돌리지 않는다', () => {
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const read = St.normalizeSettings({ window: { tzByCorp: { vc1: 'Europe/Warsaw' } } }); const mine = copy(read); mine.batchSize = 9; mine.window.tzByCorp.vc2 = 'America/New_York';
  const next = St.normalizeSettings({ perAccountTries: 1, window: { tzByCorp: { vc1: 'Europe/Warsaw', vc3: 'Asia/Tokyo' } } }, read);   // 승인돼 적용된 값
  const r = TB.keepMine(next, read, mine); assert.deepEqual(r.kept, ['batchSize', 'window.tzByCorp']); assert.equal(r.settings.perAccountTries, 1);
  assert.deepEqual(St.normalizeSettings(TB.settingsPatch(next, r.settings, next), next), { ...next, batchSize: 9, window: { ...next.window, tzByCorp: { vc1: 'Europe/Warsaw', vc3: 'Asia/Tokyo', vc2: 'America/New_York' } } });
  assert.deepEqual(TB.keepMine(next, read, copy(read)), { settings: next, kept: [] }, '적어 둔 것이 없으면 서버 값 그대로다');
});

test('내가 낸 요청의 끝 — 대기 요청이 준 설정(pending.settings)은 승인 뒤의 설정과 칸마다 같다(화면은 이것으로 ‘적용됐다’ 를 가린다) · 무효가 되거나 취소된 요청은 같지 않다', () => {
  const at = (o) => { St.saveSettings(St.normalizeSettings(o)); return St.loadSettings(); }; const inPlace = (p, before) => { const off = TB.changedCells(p.settings, St.loadSettings()); const cells = TB.changedCells(before, p.settings); assert.ok(cells.length > 0); return !cells.some((k) => off.includes(k)); };
  const loose = { twoPerson: false, waves: [50, 100], perAccountTries: 3, linuxLogin: ['root', 'ops', 'root'], winLogin: ['Admin2'], window: { enabled: false, tzByCorp: { vcB: 'Asia/Tokyo', vcA: 'Europe/Warsaw' } }, breaker: { failPct: 60 }, complexity: { minLen: 9 } };
  let before = at({ window: { enabled: true } }); let p = St.proposeSettings(loose, { by: 'alice', approvers: 1 }); assert.equal(p.applied, false); assert.equal(inPlace(p.pending, before), false, '승인 전');
  assert.equal(St.pendingSettings().digest, p.pending.digest, '상태 응답이 주는 번호가 저장의 답과 같다 — 화면은 이 번호로 보였다가 없어졌는지 본다'); St.approveSettings({ by: 'bob', digest: p.pending.digest }); assert.equal(St.pendingSettings(), null); assert.equal(inPlace(p.pending, before), true, '승인 뒤');
  St.proposeSettings({ concurrency: 1 }, { by: 'bob', approvers: 1 }); assert.equal(inPlace(p.pending, before), true, '승인 뒤 다른 칸이 바뀌어도 요청한 값은 들어 있다');
  before = at({}); p = St.proposeSettings({ twoPerson: false }, { by: 'alice', approvers: 1 }); const r = St.proposeSettings({ perAccountTries: 1 }, { by: 'bob', approvers: 1 }); assert.equal(r.applied, true); assert.equal(St.pendingSettings(), null, '설정이 달라져 무효'); assert.equal(inPlace(p.pending, before), false);
  before = at({}); p = St.proposeSettings({ twoPerson: false }, { by: 'alice', approvers: 1 }); St.cancelSettingsRequest(); assert.equal(St.pendingSettings(), null); assert.equal(inPlace(p.pending, before), false, '취소');
});

test('메인 ⑧ 승인 상자 — 서버 설정의 참 · 거짓 칸은 전부 ‘켬’ · ‘끔’ 으로 읽히고, 다른 칸은 서버가 적은 글자 그대로다(칸이 늘면 이 시험이 알린다)', () => {
  const on = St.normalizeSettings({}); const flip = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'boolean' ? !v : v && typeof v === 'object' && !Array.isArray(v) ? flip(v) : v]));
  const diff = St.settingsDiff(on, flip(on)); assert.ok(diff.length >= 8, String(diff.length));
  for (const c of diff) assert.deepEqual([TB.settingText(c.key, c.before), TB.settingText(c.key, c.after)].sort(), ['끔', '켬'], c.key);
  const other = St.settingsDiff(on, St.normalizeSettings({ linuxLogin: ['true'], perAccountTries: 1, winMode: 'reset', waves: [50, 100], window: { tz: 'Asia/Tokyo', tzByCorp: { vc1: 'Asia/Tokyo' } } }, on)); const text = Object.fromEntries(other.map((c) => [c.key, [TB.settingText(c.key, c.before), TB.settingText(c.key, c.after)]]));
  assert.deepEqual(text.linuxLogin[1], 'true', '계정 이름은 옮기지 않는다'); assert.deepEqual(text.perAccountTries, ['2', '1']); assert.deepEqual(text.winMode, ['변경', '재설정']); assert.equal(text.waves[1], '50, 100');
  for (const c of other) if (c.key !== 'winMode') assert.deepEqual(text[c.key], [c.before, c.after], c.key);
});

/* ══ B-5 · E-15 — 버린 · 밀려난 값의 까닭 ══ */

/** 소스에서 `<이름 …>` 여는 태그 전부 — 중괄호 깊이로 자른다(화살표 함수의 `>` 에 속지 않게). */
function openTags(src, name) {
  const out = []; const head = `<${name} `;
  for (let i = src.indexOf(head); i >= 0; i = src.indexOf(head, i + 1)) {
    let depth = 0; let j = i;
    for (; j < src.length; j += 1) { const c = src[j]; if (c === '{') depth += 1; else if (c === '}') depth -= 1; else if (c === '>' && !depth) break; }
    out.push(src.slice(i, j + 1));
  }
  return out;
}
test('E-20 새 회차 · 대상 · 폴더 · 원장 · 종합 · AD · 정책 준수 · 설정 탭에서 잠길 수 있는 단추는 전부 까닭(title)을 적는다 — 동작이 도는 동안만 잠기는 것은 뺀다', () => {
  let seen = 0;
  for (const f of ['PwNew', 'PwTargets', 'PwFolder', 'PwLedger', 'PwSurvey', 'PwAd', 'PwPolicy', 'PwSettings']) {
    const src = fs.readFileSync(new URL(`../../web/src/views/tools/pwrotate/${f}.jsx`, import.meta.url), 'utf8');
    for (const tag of openTags(src, 'button').filter((x) => /\sdisabled=/.test(x) && !/\sdisabled=\{!!act\.busy\}/.test(x))) { seen += 1; assert.match(tag, /\stitle=/, `${f} — ${tag.replace(/\s+/g, ' ').slice(0, 160)}`); }
  }
  assert.ok(seen >= 15, `잠길 수 있는 단추를 찾지 못했습니다(${seen}) — 단추를 적는 꼴이 바뀌었으면 이 시험도 고친다`);
});

test('버린 · 밀려난 값 — 서버가 목록으로 줄 수 있는 사건마다 화면이 까닭을 말한다(이력의 이름으로 때우지 않는다)', () => {
  for (const e of Lg.DROPPED_EVENTS) { const said = TB.dropFacts({ event: e, sent: true }).split(' · 서버로 보낸 적이 있음')[0]; assert.ok(said && said !== TX.histLabel(e) && said !== e, `${e}: ${said}`); }
});

/* ══ F-27 · C24 — 로그인 정보 종합 CSV ══ */

test('F-27 종합 CSV — 시각은 포탈 시각(다른 CSV 와 같은 규약)이고 · 못 읽은 시각은 빈 칸이며 · ‘도메인 가입’ 은 맨 뒤에 더한다(있던 열의 이름 · 순서는 그대로)', () => {
  const ts = Date.UTC(2026, 11, 21, 16, 5);   // 한국은 다음 날 새벽
  const row = (o) => ({ key: 'vm:vc1:a', ts, corpName: 'A 법인', kind: 'vm-windows', family: 'windows', name: 'win-01', ip: '10.70.1.1', login: 'ok', account: 'Administrator', escalationLabel: '', clsLabel: '관리자', isAdmin: true, isDc: false, domain: true, change: ['Administrator'], skipped: [], reasonText: '', ...o });
  const csv = V.surveyCsv([row({}), row({ domain: false, ts: null }), row({ domain: null }), row({ domain: 'corp.local' }), row({ family: 'linux', kind: 'vm-linux', domain: null, isAdmin: null, isDc: null })]);
  assert.ok(csv.startsWith('\ufeff법인,서버,주소,종류,로그인,로그인 계정,분류,승격,관리자,도메인 컨트롤러,바꿀 계정,건너뛴 계정,사유,점검 시각,도메인 가입\r\n'), csv.slice(0, 120));
  const cells = csv.trim().split('\r\n').slice(1).map((l) => l.split(','));
  assert.deepEqual(cells.map((c) => c.slice(13)), [[localStamp(ts), '예'], ['', '아니오'], [localStamp(ts), '모름'], [localStamp(ts), 'corp.local'], [localStamp(ts), '']]);
  assert.ok(cells.every((c) => c.length === 15));
});

test('C24 종합 CSV — 전각 기호(＝ ＋ － ＠)로 시작하는 칸도 수식으로 읽히지 않게 한다 · 있던 가드 · 따옴표 규칙은 공용 함수 그대로다', () => {
  const row = (name) => ({ ts: 0, corpName: 'A', kind: 'vm-linux', family: 'linux', name, ip: '', login: 'reject', account: '', escalationLabel: '', clsLabel: '', isAdmin: null, isDc: null, domain: null, change: [], skipped: [], reasonText: '' });
  const nameOf = (n) => V.surveyCsv([row(n)]).split('\r\n')[1].split(',')[1];
  for (const c of ['＝1+1', '＋1', '－1', '＠SUM(A1)', '=1+1', '@x', '\tx']) assert.equal(nameOf(c), `'${c}`, c);
  assert.equal(nameOf('web－01'), 'web－01', '가운데의 전각 기호는 그대로'); assert.equal(nameOf('-12'), '-12', '순수 음수는 수로 둔다(공용 규칙)');
  assert.match(V.surveyCsv([row('a"b\nc')]), /"a""b\nc"/);
});

/* ══ 목록에 넣지 못한 것 ══ */

test('대상 목록에 넣지 못한 것(gaps)은 대상 읽기가 준 그대로 넘긴다 · 없으면 null(없다고 지어내지 않는다)', async () => {
  const gaps = { corps: [{ id: 'vc9', name: 'Z 법인', why: 'disabled' }], physical: null, edgeIdrac: { count: 3 } };
  const load = (o) => ({ _load: async () => ({ rows: [], vcenters: [{ id: 'vc1', name: 'A 법인' }], ...o }) });
  assert.deepEqual((await V.targetsWithStatus('os', load({ gaps }))).gaps, gaps);
  assert.equal((await V.targetsWithStatus('os', load({}))).gaps, null);
});

test('종류 · LAPS 지정 — 주지 않은 칸은 그대로 둔다(종류만 지정 · 풀기가 사람의 LAPS 지정을 지우지 않는다) · 둘 다 비면 줄을 지운다', async () => {
  const rows = [{ key: 'vm:mk1' }]; const at = () => { const m = db.get("SELECT kind, laps, by FROM marks WHERE key = 'vm:mk1'"); return m ? [m.kind, m.laps, m.by] : null; };
  const set = (o) => V.setMark('vm:mk1', { ...o, _targets: rows });
  assert.deepEqual(await set({ laps: false, by: 'alice' }), { ok: true }); assert.deepEqual(at(), [null, 0, 'alice']);
  // 화면의 ‘종류 지정’ 은 종류만 보낸다 — ‘LAPS 아님’(0)은 이제 AD 값보다 먼저라, 지워지면 그 서버가 말없이 제외된다
  assert.deepEqual(await set({ kind: 'windows', by: 'bob' }), { ok: true }); assert.deepEqual(at(), ['windows', 0, 'bob'], '종류만 바꿨다');
  assert.deepEqual(await set({ kind: '', by: 'bob' }), { ok: true, cleared: true }); assert.deepEqual(at(), [null, 0, 'bob'], '종류 지정만 풀렸다');
  assert.deepEqual(await set({ kind: '' }), { ok: true, cleared: false }, '풀 종류가 없었다 — LAPS 지정은 남아 있다'); assert.equal(at()[1], 0);
  assert.deepEqual(await set({ kind: 'linux', by: 'c' }), { ok: true }); assert.deepEqual(await set({ laps: true, by: 'c' }), { ok: true }); assert.deepEqual(at(), ['linux', 1, 'c'], 'LAPS 만 지정해도 종류가 남는다');
  assert.deepEqual(await set({}), { ok: true, cleared: false }, '아무 칸도 주지 않으면 아무것도 바꾸지 않는다'); assert.deepEqual(at(), ['linux', 1, 'c']);
  assert.deepEqual(await set({ kind: 'windows', laps: null, by: 'd' }), { ok: true }); assert.deepEqual(at(), ['windows', null, 'd'], '준 칸은 빈 값(null)도 지움이다');
  assert.deepEqual(await V.setMark('vm:mk1', { kind: '', laps: null }), { ok: true, cleared: true }, '지우기는 대상 목록 없이도 받는다'); assert.equal(at(), null, '둘 다 비면 줄이 남지 않는다');
  assert.deepEqual(await set({ laps: true }), { ok: true }); assert.deepEqual(await V.setMark('vm:mk1', { laps: null }), { ok: true, cleared: true }); assert.equal(at(), null);
});

/* ══ F-22 · B8 — 원장 목록이 말없이 잘리지 않는다(이 묶음의 맨 끝 — 원장 표를 비우고 시작한다) ══ */

const putLedger = (list) => db.tx(() => { for (const [key, account, name, corp, o = {}] of list) db.run('INSERT INTO ledger (key, account, name, ip, corp, kind, cur, prev, plan, phase, campaign, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,1)', key, account, name, '10.80.0.1', corp, 'vm-linux', o.cur ?? 'SEALED-CUR', o.prev ?? null, o.plan ?? null, o.phase || 'verified', 'c'); });

test('E-1 추가 대상 지우기 — 화면이 말하는 대로다: 남는 원장 줄 수만 말하고, 다시 넣으면 이어진다고 하지 않는다(똑같이 다시 넣어도 새 번호다)', async () => {
  const vc = { _vcenters: [{ id: 'vc-x1', name: 'X' }] }; const line = { kind: 'bm-linux', host: '10.77.1.5', port: 2222, name: 'p-x1', corp: 'vc-x1' };
  const ids = () => db.all('SELECT id FROM extra_targets WHERE host = ?', line.host).map((r) => r.id); const del = async (id) => TB.removedNote({ ok: true, ...(await V.removeExtra(id)) });
  await V.addExtra([line], vc); const [id] = ids(); putLedger([[`x:${id}`, 'root', 'p-x1', 'vc-x1'], [`x:${id}`, 'admin', 'p-x1', 'vc-x1'], [`x:${id}`, 'ops', 'p-x1', 'vc-x1', { plan: 'SEALED-PLAN', phase: 'planned' }]]); db.run("UPDATE ledger SET cur = NULL WHERE key = ? AND account = 'ops'", `x:${id}`);
  const said = await del(id); assert.match(said, /원장 기록 2줄은 남습니다/); assert.doesNotMatch(said, /다시 넣|이어/, '다시 넣으면 이어진다고 하지 않는다(3차 — 원장 이어받기를 걷어 냈다)'); assert.equal(db.get('SELECT COUNT(*) AS n FROM ledger WHERE key = ?', `x:${id}`).n, 3, '지워도 원장은 그대로다');
  await V.addExtra([line], vc); const [again] = ids(); assert.notEqual(again, id, '똑같이 다시 넣어도 새 번호다'); assert.equal(await del(again), '삭제했습니다.', '원장에 기록이 없는 서버는 남는다고 하지 않는다');
});

test('C3 설정 탭의 안내 글 — ‘이미 만든 회차에도 적용’ 이라 한 칸은 서버(guardSettings)가 지금 설정의 더 엄격한 값을 쓰는 칸이고, ‘만들 때의 값’ 이라 한 칸은 쓰지 않는 칸이다', async () => {
  const S = await import('../src/pwrotate/settings.js');
  const note = /<Note>(2인 승인 · 허용 시간 창[\s\S]*?)<\/Note>/.exec(fs.readFileSync(new URL('../../web/src/views/tools/pwrotate/PwSettings.jsx', import.meta.url), 'utf8'))[1].replace(/<[^>]+>/g, '');
  const cut = note.indexOf('단계 비율'); assert.ok(cut > 0); const [live, own] = [note.slice(0, cut), note.slice(cut)];
  const mk = (o) => ({ ...S.DEFAULTS, ...o, ...Object.fromEntries(['window', 'breaker', 'complexity'].map((g) => [g, { ...S.DEFAULTS[g], ...o[g] }])) });
  const CELLS = {   // 글에 적힌 이름 → [엄격한 값, 느슨한 값, 실행이 보는 값]
    '2인 승인': [{ twoPerson: true }, { twoPerson: false }, (g) => g.twoPerson], '허용 시간 창': [{ window: { enabled: true } }, { window: { enabled: false } }, (g) => g.windows.length],
    차단기: [{ breaker: { failPct: 5 } }, { breaker: { failPct: 90 } }, (g) => g.breaker.failPct], '시도 상한': [{ perAccountTries: 1 }, { perAccountTries: 3 }, (g) => g.perAccountTries],
    '시도 창': [{ tryWindowMin: 600 }, { tryWindowMin: 60 }, (g) => g.tryWindowMin], 되돌리기: [{ revert: true }, { revert: false }, (g) => g.revert],
    'Windows 변경 방식': [{ winMode: 'change' }, { winMode: 'reset' }, (g) => g.winMode], '자동 재검증': [{ reverifyHours: 1 }, { reverifyHours: 0 }, (g) => g.reverifyHours],
    '단계 비율': [{ waves: [1, 100] }, { waves: [50, 100] }, (g) => g.waves.join()], '묶음 크기': [{ batchSize: 1 }, { batchSize: 50 }, (g) => g.batchSize], '새 값 기준': [{ complexity: { minLen: 40 } }, { complexity: { minLen: 16 } }, (g) => g.complexity.minLen],
  };
  for (const [name, [strict, loose, read]] of Object.entries(CELLS)) {
    const at = (made, now) => read(S.guardSettings(mk(made), mk(now))); assert.notEqual(at(strict, strict), at(loose, loose), name);
    assert.equal(at(strict, loose), at(strict, strict), `${name} — 느슨하게 바꾼 것은 이미 만든 회차를 풀지 않는다`);
    const guarded = at(loose, strict) === at(strict, strict); assert.deepEqual([live.includes(name), own.includes(name)], [guarded, !guarded], `${name} — ${note}`);
  }
});

test('F-22 원장 목록 — 원장에 있는 줄 수와 잘림 표지를 함께 준다 · 법인 · 이름 차례로 앞에서부터 싣는다 · 값은 있다 · 없다만', async () => {
  db.run('DELETE FROM ledger');
  assert.deepEqual(await Lg.listLedger(), { rows: [], total: 0, truncated: false });
  putLedger([['k5', 'root', 'zeta', 'vc-b'], ['k1', 'root', 'beta', 'vc-a', { prev: 'SEALED-PREV' }], ['k2', 'admin', 'alpha', 'vc-a', { plan: 'SEALED-PLAN', phase: 'sent' }], ['k4', 'root', 'alpha', 'vc-b'], ['k6', 'root', 'no-corp', null], ['k7', 'root', 'empty-corp', '']]);
  const all = await Lg.listLedger();
  assert.deepEqual([all.total, all.truncated], [6, false]); assert.deepEqual(all.rows.map((r) => r.name), ['no-corp', 'empty-corp', 'alpha', 'beta', 'alpha', 'zeta'], '법인을 모르는 줄도 싣는다');
  assert.deepEqual(all.rows.map((r) => r.key), db.all('SELECT key FROM ledger ORDER BY corp, name').map((r) => r.key), '예전과 같은 차례');
  assert.deepEqual(all.rows.filter((r) => r.corp === 'vc-a').map((r) => [r.hasCurrent, r.hasPrevious, r.hasPlan]), [[true, false, true], [true, true, false]]); assert.doesNotMatch(JSON.stringify(all), /SEALED/);
  const cut = await Lg.listLedger({ limit: 4 }); assert.deepEqual([cut.rows.length, cut.total, cut.truncated], [4, 6, true]); assert.deepEqual(cut.rows, all.rows.slice(0, 4), '법인 · 이름 차례로 앞에서부터');
  const size = async (limit) => { const x = await Lg.listLedger({ limit }); return [x.rows.length, x.total, x.truncated]; };
  assert.deepEqual(await size(6), [6, 6, false], '딱 맞으면 잘린 것이 아니다'); assert.deepEqual(await size(3), [3, 6, true], '법인 가운데서 잘려도 상한을 넘지 않는다');
  // 봉인된 값은 응답에 없을 뿐 아니라 읽지도 않는다(있다 · 없다만 묻는다) · 거부된 현재 값의 표지는 함께 온다
  db.run("INSERT INTO ledger_stale (key, account, ts, op_id) VALUES ('k1','root',1,'op-rv')");
  const read = db.all; const got = []; db.all = (sql, ...a) => { const x = read(sql, ...a); got.push(...x); return x; };
  let again; try { again = await Lg.listLedger(); } finally { db.all = read; }
  assert.doesNotMatch(JSON.stringify(got), /SEALED/); assert.deepEqual(again.rows.filter((x) => x.stale).map((x) => x.key), ['k1']);
  db.run("DELETE FROM ledger_stale WHERE key = 'k1'");
});

test('F-22 이 포탈의 규모(서버 1만 대 × 계정 2 + iDRAC 2,000 + ESXi 400 = 22,400줄)에서 뒤쪽 법인이 빠지지 않는다 · 줄 수만큼 조회하지 않고 나눠 읽는다 · 화면의 합이 맞는다', async () => {
  db.run('DELETE FROM ledger');
  putLedger(Array.from({ length: 22_400 }, (_, i) => [`k${i >> 1}`, i % 2 ? 'root' : 'admin', `srv-${i >> 1}`, `vc-${String((i >> 1) % 28).padStart(2, '0')}`, { phase: i % 7 ? 'verified' : i % 2 ? 'check' : 'none' }]));
  const all = db.all; let calls = 0; let most = 0; db.all = (sql, ...a) => { const r = all(sql, ...a); calls += 1; most = Math.max(most, r.length); return r; };
  let out; try { out = await Lg.listLedger(); } finally { db.all = all; }
  assert.deepEqual([out.rows.length, out.total, out.truncated], [22_400, 22_400, false]); assert.equal(new Set(out.rows.map((r) => r.corp)).size, 28);
  assert.ok(calls <= 60, `조회 ${calls}번`); assert.ok(most <= 2000, `한 번에 읽은 줄 ${most}`);
  const by = (p) => out.rows.filter((r) => TX.ledgerCountPhase(r) === p).length; const t = TB.ledgerTotal(out.rows, out.total);
  assert.equal(t.all, 22_400); assert.equal(t.note, ''); assert.equal(by('verified') + by('check') + by('none'), t.all, '카드의 합 = 전체'); assert.ok(t.meta.includes(by('none').toLocaleString()), t.meta);
});
