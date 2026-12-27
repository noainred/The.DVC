/**
 * 랙 실장도 77회차 — 닫은 회차의 검증 ②(커밋 전 두 번째 반증에서 확정된 것). 첫 묶음은 `rackR77Vfix1223`.
 *  · 대상 시한이 지났거나 포탈이 다시 켜진 서버는 계정 목록에 '보내지 않음' 표시가 없다 — 닫은 회차가 그 서버를 ‘변경 · 검증됨’ 으로 적었다(로그인 계정은 바꾸지 않았는데)
 *  · 로그인 계정의 새 값만 거절된 서버는 검증 한 번 뒤 막다른 길이었다 — root 의 새 값을 확인하지 못한 채 ‘미변경으로…’ 를 누르게 했다
 *  · 검증이 까닭 없이 그대로였다 · 앞 계정이 비밀번호 로그인을 받지 않으면 뒤 계정을 보지 않았다 · 보낸 회차가 취소로 적혀 검증할 수 없었다 · 할 수 없는 일을 시키는 안내
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77u', { edge: 'Edge-A' }); const { S, O, R, L, DB, fleet, sent, hook, targets, mk, wait, run, addB } = G; const db = await DB.pwDb();
const Q = await import(`${S}/pwrotate/edgeOps.js`); const W = await import(`${S}/agent/pwrotateWorker.js`); const { verifyTarget } = await import(`${S}/pwrotate/engine.js`); const { createSshChannel } = await import(`${S}/pwrotate/chSsh.js`);
const { SSH_HOSTKEY_ERROR_CODE } = await import(`${S}/proxy/sshExec.js`); const T = await import('../../web/src/views/tools/pwrotate/pwText.js');
let mute = false; let busy = false;   // mute = 엣지는 일을 했는데 회신이 오지 않는다
const pump = setInterval(async () => { if (busy) return; busy = true; try { for (const j of Q.takeEdgeJobs('Edge-A', { startAck: true, asks: true })) { if (!Q.startEdgeJob(j.id, 'Edge-A').go) continue; const r = await W.runPwRotateJob(j, { receivedAt: Date.now(), _syncEdge: async () => null }); if (!mute) Q.completeEdgeJob(j.id, 'Edge-A', r); } } finally { busy = false; } }, 5);
const realTimeout = globalThis.setTimeout; const quiet = console.warn; console.warn = () => {};
after(() => { globalThis.setTimeout = realTimeout; console.warn = quiet; clearInterval(pump); G.done(); });
const both = { accounts: { linuxLogin: ['admin'], root: true, loginSelf: true } };
const row = async (op, k) => (await targets(op)).get(k); const led = (k) => Object.fromEntries(db.all('SELECT account, phase FROM ledger WHERE key = ?', k).map((r) => [r.account, r.phase]));
const go = (op, o = {}) => wait(R.startVerify(op, o).catch((e) => ({ err: `${e.status} ${e.message}` })));
const box = (name, ip, o = {}) => { const k = addB(name, ip, o); fleet.set(ip, { admin: 'OLD-1', root: 'OLD-1' }); return k; };
/** 새 값을 보냈는데 답이 없는 회차(장비는 바뀌었다). */
const lost = async (name, ks, o = {}) => { const news = new Set(); hook.change = async (_h, _a, v) => { news.add(v); return true; }; hook.login = (_h, _a, p) => (news.has(p) ? 'unreachable' : null); try { return await run(name, ks, o); } finally { hook.change = null; hook.login = null; } };

test('root 만 바뀌고 시한이 지났거나 포탈이 다시 켜졌다 — 닫은 회차도 ‘변경 · 검증됨’ 이 아니라 일부 남음 · 새 회차가 나머지를 바꾼다', { timeout: 90_000 }, async () => {
  let n = 0;
  for (const how of ['시한', '재시작']) for (const closed of [false, true]) {
    n += 1; const ip = `10.96.1.${n}`; const k = box(`DL${n}`, ip); const op = (await mk(`시한-${n}`, [k], both)).id; await wait(R.startPrecheck(op)); await R.makePlan(op, {}, { by: 'a' });
    if (how === '시한') {
      globalThis.setTimeout = (f, ms, ...a) => realTimeout(f, ms === 180_000 ? 150 : ms, ...a);
      hook.change = async (_h, a, v) => { if (a === 'root') { fleet.get(ip).root = v; await new Promise((r) => { realTimeout(r, 400); }); throw new Error('끊김'); } return true; };
      try { await wait(R.startWave(op, { by: 'a', ackAttention: true })); } finally { globalThis.setTimeout = realTimeout; }
    } else {
      let hit; const at = new Promise((r) => { hit = r; }); hook.change = async (_h, a, v) => { if (a === 'root') { fleet.get(ip).root = v; hit(); await new Promise(() => {}); } return true; };
      globalThis.setTimeout = (f, ms, ...x) => { const t = realTimeout(f, ms, ...x); if (ms >= 60_000) t.unref(); return t; };   // 버린 실행의 시한이 시험 과정을 붙잡지 않게
      R.startWave(op, { by: 'a', ackAttention: true }).then((x) => x.done).catch(() => null); await at; globalThis.setTimeout = realTimeout; await new Promise((r) => { realTimeout(r, 40); }); R._resetRunnerForTest(); await R.recover();
    }
    hook.change = null; assert.equal((await row(op, k)).state, 'sent'); assert.notEqual(fleet.get(ip).root, 'OLD-1');
    if (closed) await R.closeOp(op, {}); await go(op); const t = await row(op, k);
    assert.deepEqual([t.state, t.reason], ['failed', 'partial-left'], `${how} · ${closed ? '닫은' : '열린'} 회차 — 로그인 계정은 바꾸지 않았는데 끝났다고 했다`); assert.equal((await O.opView(op)).summary.by.changed, 0); if (!closed) await R.closeOp(op, {});
    if (closed) { const b = await run(`시한-${n}`, [k], both); assert.equal((await row(b, k)).state, 'changed', '새 회차가 남은 계정을 바꾸지 못했다'); assert.notEqual(fleet.get(ip).admin, 'OLD-1'); await R.closeOp(b, {}); }
  }
});

test('엣지가 root 만 바꿨는데 회신이 없다 — 로그인 계정의 새 값이 거부되면 다시 눌러 앞 비밀번호로 들어가 root 를 확인한다(값을 잃지 않는다)', { timeout: 90_000 }, async () => {
  const ip = '10.93.1.1'; const k = box('EG1', ip, { vcenterId: 'vcE', agent: 'Edge-A' }); const op = (await mk('회신유실', [k], both)).id; await wait(R.startPrecheck(op)); await R.makePlan(op, {}, { by: 'a' });
  hook.change = async (_h, a) => a === 'root'; mute = true; globalThis.setTimeout = (f, ms, ...a) => realTimeout(f, ms >= 100_000 ? 400 : ms, ...a);
  try { await wait(R.startWave(op, { by: 'a', ackAttention: true })); } finally { mute = false; hook.change = null; globalThis.setTimeout = realTimeout; }
  assert.equal((await row(op, k)).state, 'sent'); await R.closeOp(op, {}); const news = fleet.get(ip).root; let inside = false; hook.login = (_h, a, p) => { if (a === 'admin') { inside = p === fleet.get(ip).admin; return null; } return inside ? null : 'reject'; };   // root 의 직접 로그인을 막아 둔 서버(닫은 회차는 그 자리에서 직접 확인해 보지만 판정하지 못한다)
  await go(op); const a = await row(op, k); assert.equal(led(k).admin, 'check'); assert.equal(led(k).root, 'sent'); assert.ok(O.CLOSE_UNKNOWN_STATES.includes(a.state), `${a.state} — root 의 결과를 모르는데 검증할 수 없는 상태다`); assert.match(a.detail, /^검증 못 함 — admin 의 새 비밀번호는 거부됐습니다/);
  sent.length = 0; const r = await go(op); assert.equal(r.started, 1, r.err); assert.equal(led(k).root, 'verified'); const c = await L.currentValue(k, 'root'); assert.equal(c.ok && c.value, news, '살아 있는 root 값을 잃었다');
  const v = await L.plannedValue(op, k, 'admin'); assert.ok(!sent.some(([, a2, p]) => a2 === 'admin' && v.ok && p === v.value), '거부된 값을 다시 보냈다'); assert.doesNotMatch((await row(op, k)).detail || '', /검증 못 함/); hook.login = null;
});

test('검증하지 못한 까닭이 결과마다 그 서버의 메모에 남는다(열린 · 닫은 회차) · 확인되면 지워진다', { timeout: 90_000 }, async () => {
  let n = 0; const want = { unreachable: /닿지 못했거나 비밀번호를 보내기 전에/, timeout: /답하지 않았습니다/, hostkey: /호스트 키\)가 승인되지 않아 비밀번호를 보내지 않았습니다/, lockout: /로그인을 막고 있습니다\(계정 잠금이나 시도 제한/, nopw: /./, error: /판정하지 못했습니다/ }; const seen = new Set();
  for (const closed of [false, true]) for (const [why, re] of Object.entries(want)) {
    n += 1; const k = addB(`Q${n}`, `10.90.1.${n}`); const op = await lost(`조용-${n}`, [k]); if (closed) await R.closeOp(op, {}); hook.login = () => why; await go(op); hook.login = null;
    const t = await row(op, k); assert.equal(t.state, 'verify-pending', why); assert.match(t.detail, /^검증 못 함 — /, `${why}: 까닭이 없다`); assert.match(t.detail, re, why); assert.doesNotMatch(t.detail, / · /); if (closed) seen.add(t.detail);
    await go(op); const u = await row(op, k); assert.equal(u.state, 'changed'); assert.doesNotMatch(u.detail || '', /검증 못 함/); if (!closed) await R.closeOp(op, {});
  }
  assert.equal(seen.size, Object.keys(want).length, '다른 까닭을 같은 말로 적었다');
});

test('앞 계정이 비밀번호 로그인을 받지 않아도 뒤 계정은 확인한다 · 장비 인증서 미승인이면 더 넣지 않는다', async () => {
  const tried = []; let keyBad = false; const no = () => Object.assign(new Error('All configured authentication methods failed'), { level: 'client-authentication' });
  const _withSsh = async (c, fn) => { tried.push(c.username); if (keyBad) throw Object.assign(new Error('승인되지 않은 지문입니다'), { code: SSH_HOSTKEY_ERROR_CODE }); if (c.username === 'root') throw no(); c.onPasswordSent?.(); if (c.password !== 'NEW') throw no(); return fn({ exec: async () => ({ code: 0, stdout: '', stderr: '' }) }); };
  const ask = (pw) => { tried.length = 0; return verifyTarget(createSshChannel({ _withSsh, tells: true }), { key: 'k', family: 'linux', host: '127.0.0.1', port: 22, verify: [{ account: 'root', value: 'NEW', direct: false }, { account: 'ops1', value: pw, direct: false }], via: null }); };
  const r = await ask('NEW'); assert.deepEqual(tried, ['root', 'ops1']); assert.equal(r.state, 'verify-pending'); const by = Object.fromEntries(r.accounts.map((a) => [a.account, a])); assert.equal(by.root.login, 'nopw'); assert.equal(by.ops1.state, 'changed', '들어갈 수 있는 계정을 보지 않았다');
  keyBad = true; await ask('NEW'); assert.deepEqual(tried, ['root']);
});

test('서버에 변경을 보낸 회차의 취소는 닫기로 적는다(결과 모르는 서버를 검증할 수 있게) · 보내기 전이면 취소다 · 옛 판이 취소로 적은 회차는 다시 켤 때 고친다', { timeout: 60_000 }, async () => {
  const k = addB('CX1', '10.91.1.1'); const op = await lost('취소작전', [k]); const r = await R.closeOp(op, { cancel: true }); assert.deepEqual([r.ok, r.cancelled, r.attentionLeft], [true, false, 1]);
  const v = await O.opView(op); assert.deepEqual([v.status, v.holds], ['done', 1]); assert.equal((await go(op)).started, 1); assert.equal((await row(op, k)).state, 'changed');
  const k2 = addB('CX2', '10.91.1.2'); const b = (await mk('취소-둘', [k2])).id; await wait(R.startPrecheck(b)); await R.makePlan(b, {}, { by: 'a' }); const rb = await R.closeOp(b, { cancel: true }); assert.equal(rb.cancelled, true); const c = await O.opView(b); assert.deepEqual([c.status, c.holds], ['cancelled', 0]); assert.equal(led(k2).root || 'none', 'none');
  const k3 = addB('CX3', '10.91.1.3'); const d = await lost('취소-셋', [k3]); await R.closeOp(d, {}); db.run("UPDATE ops SET status = 'cancelled' WHERE id = ?", d); R._resetRunnerForTest(); await R.recover(); assert.equal((await O.opView(d)).status, 'done'); assert.equal((await O.opView(b)).status, 'cancelled', '보내기 전에 취소한 회차는 그대로다');
});

test('안내대로 누르면 된다 — 넣을 서버가 없는 새 회차에 점검을 시키지 않고, 까닭이 풀리면 ‘다시 대기로’', { timeout: 60_000 }, async () => {
  const hint = async (op) => { const v = await O.opView(op); return T.nextHint(v, ['planned', 'wave'].includes(v.phase) ? !(await R.previewWave(op, {})).rows.length : false); };
  const k = addB('H1', '10.92.1.1'); const a = await lost('가작전', [k]); const b = (await mk('나작전', [k])).id; const v = await O.opView(b); assert.deepEqual([v.waiting, v.backable], [0, 1]);
  assert.match(await hint(b), /^점검할 서버가 없습니다 — 뺀 1대는 .* ‘다시 대기로’ 를 누르세요\.$/); assert.equal((await R.retryTargets(b, [k])).reset, 0, '잡고 있는데 놓았다');
  await go(a); await R.closeOp(a, {}); assert.equal((await R.retryTargets(b, [k])).reset, 1); assert.match(await hint(b), /^사전 점검을 돌리세요/); await wait(R.startPrecheck(b)); assert.match(await hint(b), /^새 값을 만드세요/); await R.closeOp(b, {});
  const [k2, k3] = [addB('H2', '10.92.1.2'), addB('H3', '10.92.1.3')]; const c = await lost('다작전', [k2]); const e = await run('라작전', [k2, k3]); assert.equal((await row(e, k3)).state, 'changed'); assert.match(await hint(e), /^대기 서버는 없습니다 — 뺀 1대는 .*그대로 두려면 회차를 닫으세요\.$/); await R.closeOp(c, {}); await R.closeOp(e, {});
  // 새 값을 만든 뒤 다시 점검해 모두 걸렸다 — ‘시험 변경을 시작하세요’ 도 거절된다
  const k4 = addB('H4', '10.92.1.4'); const f = (await mk('마작전', [k4])).id; await wait(R.startPrecheck(f)); await R.makePlan(f, {}, { by: 'a' }); assert.match(await hint(f), /^시험 변경을 시작하세요/); fleet.set('10.92.1.4', { root: 'HAND' }); await wait(R.startPrecheck(f, { all: true })); assert.equal((await row(f, k4)).state, 'mismatch');
  assert.doesNotMatch(await hint(f), /^시험 변경|처리했습니다|^새 값을/); await R.closeOp(f, {});
});

test('다시 대기로 돌릴 수 있는 사유 — 서버와 화면이 같은 집합이다', () => {
  for (const reason of ['endpoint-moved', 'target-gone', 'in-other-op', 'no-channel', 'laps', 'domain-controller', '']) assert.equal(T.canRetry({ rawState: 'excluded', reason }), O.BACKABLE.includes(reason), reason);
});

test('점검이 ‘그 서버가 아니다’ 로 놓은 서버 — 앞 회차를 닫지 않아도 새 회차가 바꾸고, 앞 회차는 그 서버를 되찾지 않는다(두 회차가 한 서버를 바꾸지 않는다)', { timeout: 60_000 }, async () => {
  const k = G.addI('LG1', '10.94.1.1', { serviceTag: 'TAGLG1A' }); const a = (await mk('놓음-앞', [k])).id; assert.ok(G.IDR.updateServer('LG1', { host: 'https://10.94.1.9' }).ok); fleet.set('10.94.1.9', { root: 'OLD-1' });
  await wait(R.startPrecheck(a)); const t = await row(a, k); assert.equal(t.reason, 'endpoint-moved', JSON.stringify(t));
  const b = (await mk('놓음-뒤', [k])).id; assert.equal((await row(b, k)).state, 'pending', '놓은 서버를 새 회차가 바꾸지 못한다'); assert.ok(G.IDR.updateServer('LG1', { host: 'https://10.94.1.1' }).ok);   // 주소를 되돌려도
  await assert.rejects(() => R.startPrecheck(a), /점검할 서버가 없습니다 — 1대는 다른 회차가 잡고 있습니다/); assert.equal((await R.retryTargets(a, [k])).reset, 0); assert.equal((await row(a, k)).preState, 'excluded', '새 회차가 잡은 서버를 앞 회차가 되찾았다');
  await R.closeOp(b, {}); await wait(R.startPrecheck(a)); assert.equal((await row(a, k)).preState, 'pending', '새 회차가 놓은 뒤에는 이어 할 수 있다'); await R.closeOp(a, {});
});

test('닫은 회차가 남긴 후보 — 마지막 검증을 적은 직후 꺼졌으면 다시 켤 때 지운다 · 아직 필요한 값은 남긴다', { timeout: 60_000 }, async () => {
  const [k1, k2] = [addB('CD1', '10.97.1.1'), addB('CD2', '10.97.1.2')]; const n = (op) => db.all('SELECT idx FROM op_cands WHERE op_id = ?', op).length; const a = await lost('후보-1', [k1]); const b = await lost('후보-2', [k2]); await R.closeOp(a, {}); await R.closeOp(b, {}); assert.deepEqual([n(a), n(b)], [1, 1]);
  db.run("UPDATE op_targets SET state = 'changed', reason = NULL WHERE op_id = ?", a); R._resetRunnerForTest(); await R.recover(); assert.deepEqual([n(a), n(b)], [0, 1]);
});
