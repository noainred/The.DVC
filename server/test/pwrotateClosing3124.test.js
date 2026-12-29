import './_isolateConfig.js';
/**
 * pwrotateClosing3124.test.js — v3.141(4차 반증 4C-4 · 4E-1): 회차를 닫은 뒤 · 담당 엣지가 바뀐 뒤에 하는 말이 사실과 맞는가.
 *   ① 닫기의 답과 감사 — ‘재검증’ 이 다시 저장할 서버와 사람이 값을 직접 넣을 서버를 따로 센다  ② 엣지가 알려 온 ‘저장 못 함’ 은 지금 그 서버를 맡은 엣지가 말한 것일 때만 센다  ③ 엣지가 저장하지 못해 멈춘 까닭 — 남은 서버가 있을 때만 ‘다음 서버’ 를 말한다
 * 왜: 덮어쓰지 않으니 직접 넣으라는 서버를 두고도 닫을 때는 ‘재검증을 누르면 다시 저장합니다’ 라고 했고(눌러도 저장되지 않는다), 담당을 중앙으로 옮긴 서버의 표시는 앞 엣지가 더 회신하지 않아 영영 남았다(메모는 이름이 빈 엣지를 탓했다).
 * 등록부 · 대상 목록 · 회차 · 라우트의 처리기는 실제 코드이고 서버와 엣지만 가짜다. 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

process.env.AUTH_ENABLED = 'true';
const B = await pwBox('pwclose3124', { source: 'live' });
const { E, L, O, R, X, db, C, HOUR, lin, put, reset, mk, row, st, val, age, precheck, plan, wave, verify, edgeTurn } = B;
fs.writeFileSync(path.join(B.tmp, 'users.json'), JSON.stringify({ users: [{ username: 'alice', role: 'admin', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' }] })); fs.writeFileSync(path.join(B.tmp, 'settings-owners.txt'), 'alice\n');
const RT = await import('../src/routes/admin/pwrotate.js'); const U = await import('../src/pwrotate/unsaved.js'); const Reg = await import('../src/bmstor/registry.js'); const { store } = await import('../src/store.js'); const snap0 = store.snapshot;
after(() => { X._setChannelsForTest(null); store.snapshot = snap0; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const chains = new Map();
{ const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') }); }
/** 닫기 처리기만 부른다. */
async function close(id, body = {}) {
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, set() { return this; }, json(b) { this.body = b; return this; } };
  await chains.get('post /pwrotate/ops/:id/close').at(-1)({ method: 'POST', route: { path: '/pwrotate/ops/:id/close' }, body, params: { id }, query: {}, user: { username: 'alice' }, ip: '127.0.0.1', headers: {}, get() { return ''; } }, res); assert.equal(res.code, 200); return res.body;
}
const audits = (id) => fs.readdirSync(B.tmp).filter((n) => /^audit/.test(n)).flatMap((n) => fs.readFileSync(path.join(B.tmp, n), 'utf8').split('\n')).filter((l) => l.includes(id) && l.includes('회차 닫기')).join('\n');
const OTHER = 'Someone-Else-99!'; const ROOT = { root: true, linuxLogin: ['root'], loginSelf: true, extra: [] };
const sum = async (id) => { U.forgetView(id); const u = (await O.opView(id)).unsaved; return { again: u.again, edge: u.edge, back: u.back, hand: u.hand, unread: u.unread, hold: u.hold }; };
const only = (o) => ({ again: 0, edge: 0, back: 0, hand: 0, unread: 0, hold: 0, ...o });
const notes = async (id, t) => (await U.unsavedOf(await O.opRow(id))).get(t.key)?.notes || [];
const left = ({ unsavedLeft, handLeft, attentionLeft }) => [attentionLeft, unsavedLeft, handLeft];

/* ═══ ① 닫기 ═══ */

const raw = (host) => Reg.listBmServersRaw().find((s) => s.host === host);
const setPw = (host, password) => { const r = Reg.saveBmServer({ ...raw(host), password }); assert.ok(r.ok, r.reason); };
/** 그 서버에는 새 값을 적지 못했다 — 확정할 때 있던 값(`seen`)만 남아 있고, 등록부에는 `now` 가 들어 있다(바꾸기 전의 값이면 다시 저장할 것 · 다른 값이면 사람이 볼 것). 저장까지 확인한 뒤에 사람이 바꾼 값은 말하지 않는 것이 규칙이다(pwrotateUnsaved U2). */
const never = async (id, key, host, now) => { setPw(host, now); db.run('UPDATE ledger SET seen = ? WHERE key = ?', L.seenMark(id, await L.fingerprint(C[0])), key); };
/** 서버 등록부의 서버들을 바꾼 회차 — 모두 새 값으로 저장된 상태에서 시작한다. */
async function changed(hosts) {
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id); await reset({ credSync: true }); R._setExecNowForTest();
  fs.writeFileSync(path.join(B.tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc1', name: 'vc1', host: 'https://10.1.0.1', collectMode: 'direct' }] })); store.snapshot = { ...snap0, source: 'live', initial: false, generatedAt: new Date().toISOString(), hosts: [], vms: [], vcenters: [{ id: 'vc1', status: 'connected', instanceUuid: 'U-1' }] };
  for (const host of hosts) { const r = Reg.saveBmServer({ name: `s-${host}`, host, os: 'linux', port: 22, username: 'root', password: C[0], mounts: ['/'], vcenterId: 'vc1', enabled: true }); assert.ok(r.ok, r.reason); B.servers.set(host, { acc: { root: C[0] }, log: [] }); }
  const { id } = await O.createOp({ campaign: `닫기 ${hosts[0]}`, kind: 'os', method: 'random', candidates: C.slice(0, 2), accounts: ROOT, pilotCount: 50, scope: { vcenterIds: ['vc1'] } }, { by: 'alice' }); await precheck(id); await plan(id); await wave(id, { ackAttention: true });
  const keyOf = Object.fromEntries(db.all('SELECT key, ip FROM op_targets WHERE op_id = ?', id).map((r) => [r.ip, r.key])); for (const h of hosts) assert.deepEqual([st(id, keyOf[h])[0], raw(h).password], ['changed', B.servers.get(h).acc.root], `전제 — ${h}`); assert.deepEqual(await sum(id), only({}), '전제 — 모두 저장했다');
  return { id, keyOf };
}

test('① 닫기는 재검증이 다시 저장할 서버(적지 못함 · 앞 값으로 돌아감)와 사람이 직접 볼 서버(다른 값이 들어 있음)를 따로 답하고, 감사도 따로 적는다 — 저장된 서버는 어느 쪽에도 넣지 않는다', async () => {
  const [ok, back, again, hand, hand2] = ['10.7.6.1', '10.7.6.2', '10.7.6.3', '10.7.6.4', '10.7.6.5']; const { id, keyOf } = await changed([ok, back, again, hand, hand2]);
  setPw(back, C[0]); await never(id, keyOf[again], again, C[0]); for (const h of [hand, hand2]) await never(id, keyOf[h], h, OTHER); assert.deepEqual(await sum(id), only({ back: 1, again: 1, hand: 2 }), '전제');
  const r = await close(id); assert.deepEqual(left(r), [0, 2, 2]); const line = audits(id); assert.match(line, /바꾼 비밀번호가 포탈에 저장돼 있지 않은 서버 2대 · 저장된 비밀번호를 직접 확인할 서버 2대/);
  // 그 말대로다 — 닫은 회차의 재검증이 앞의 둘은 다시 저장하고, 뒤의 둘은 덮지 않는다
  age(HOUR); await verify(id, { re: true }); for (const h of [ok, back, again]) assert.equal(raw(h).password, B.servers.get(h).acc.root, h); for (const h of [hand, hand2]) assert.equal(raw(h).password, OTHER, h); assert.deepEqual(await sum(id), only({ hand: 2 }));
});

test('① 한쪽만 있으면 그쪽만 말한다 — 앞 값으로 돌아간 서버만 남은 회차도 말하고(예전에는 아무 말이 없었다), 직접 볼 서버만 남은 회차는 ‘다시 저장합니다’ 라고 하지 않는다 · 없으면 칸도 없다', async () => {
  const [h1, h2, h3] = ['10.7.6.11', '10.7.6.12', '10.7.6.13']; const a = await changed([h1]); setPw(h1, C[0]); let r = await close(a.id); assert.deepEqual(left(r), [0, 1, undefined]); assert.equal('handLeft' in r, false); assert.match(audits(a.id), /저장돼 있지 않은 서버 1대/); assert.doesNotMatch(audits(a.id), /직접 확인할/);
  const b = await changed([h2]); await never(b.id, b.keyOf[h2], h2, OTHER); r = await close(b.id); assert.deepEqual(left(r), [0, undefined, 1]); assert.equal('unsavedLeft' in r, false); assert.match(audits(b.id), /직접 확인할 서버 1대/); assert.doesNotMatch(audits(b.id), /저장돼 있지 않은/);
  const c = await changed([h3]); r = await close(c.id); assert.deepEqual([left(r), 'unsavedLeft' in r, 'handLeft' in r], [[0, undefined, undefined], false, false]); assert.doesNotMatch(audits(c.id), /저장된 비밀번호|저장돼 있지/);
});

test('① 다시 저장할 수에 드는 갈래는 셋뿐이다(적지 못함 · 엣지가 적지 못함 · 앞 값으로 돌아감) — 직접 볼 것 · 읽지 못함 · 보류는 재검증이 저장하지 않는다 · 한 서버에 갈래가 여럿이어도 한 대다(순수)', () => {
  const S = (...list) => { const r = U.unsavedSummary(new Map(list.map((kinds, i) => [`k${i}`, { again: [], edge: [], look: [], notes: [], where: '', kinds: new Set(kinds) }]))); return [r.toSave, r.hand]; };
  for (const [kind, want] of [['again', [1, 0]], ['edge', [1, 0]], ['back', [1, 0]], ['hand', [0, 1]], ['unread', [0, 0]], ['hold', [0, 0]]]) assert.deepEqual(S([kind]), want, kind);
  assert.deepEqual([S(['again', 'back', 'edge']), S(['back', 'hand'], ['hand'], ['unread', 'hold'], ['edge']), S()], [[1, 0], [2, 2], [0, 0]]);
});

/* ═══ ② 엣지가 알려 온 것의 주인 ═══ */

const at = (id, t) => { const r = row(id, t); return [r.exec, r.edge_unsaved, r.edge_by]; };
/** 가짜 엣지의 회신 — 같은 실행기로 돌고, 자기 등록부에 적지 못한 계정을 `bad`(계정 → 까닭)로 알린다. null = 그 칸을 모르는 옛 엣지. */
const answer = (bad, log = []) => async (job, targets) => {
  log.push(Object.fromEntries(targets.map((t) => [t.key, t.over]))); const results = await X.runBatch({ mode: job.kind, targets }, { concurrency: 4 }); if (job.kind === 'precheck') return { ok: true, results };
  const done = results.flatMap((r) => (r.accounts || []).filter((x) => x.state === 'changed').map((x) => ({ key: r.key, account: x.account }))); const no = bad ? done.filter((x) => bad[x.account]).map((x) => ({ ...x, code: bad[x.account] })) : [];
  return { ok: true, results, credsync: { updated: done.length - no.length, skipped: 0, failed: no.filter((x) => x.code === 'write-failed').length, reasons: {}, ...(bad ? { unsaved: no } : {}) } };
};
/** 엣지 `edge:e1` 이 맡은 서버를 바꾼 회차. */
async function byEdge(name, bad, o = {}) {
  await reset({ credSync: true, ...o }); R._setExecNowForTest(async () => () => null); const t = lin(name, { exec: 'edge:e1' }); put(t, { acc: { root: C[0], app: C[0] }, log: [] }); const x = await mk(name, [t], { accounts: { linuxLogin: ['root'], root: true, loginSelf: true, extra: ['app'] } });
  const p = precheck(x.id); await edgeTurn('e1', answer({})); await p; await plan(x.id); const w = wave(x.id); await edgeTurn('e1', answer(bad)); await w; assert.equal(st(x.id, t)[0], 'changed', '전제'); return { id: x.id, t };
}
const move = (id, exec) => { db.run('UPDATE op_targets SET exec = ? WHERE op_id = ?', exec, id); };
/** 재검증 한 번 — 엣지가 `accounts` 의 결과만 돌려준다(앞 계정에서 멈춤). */
const turn = async (id, agent, bad, accounts) => { age(HOUR); const v = verify(id, { re: true }); await edgeTurn(agent, async (job, targets) => { const r = await answer(bad)(job, targets); return { ...r, results: r.results.map((x) => ({ ...x, accounts: x.accounts.filter((a) => accounts.includes(a.account)) })) }; }); await v; };
const re = async (id, agent, bad, log) => { age(HOUR); const v = verify(id, { re: true }); if (agent) await edgeTurn(agent, answer(bad, log)); await v; };

test('② 담당이 중앙이나 다른 엣지로 바뀐 서버에는 앞 엣지가 알려 온 ‘저장 못 함’ 을 세지 않는다 — 담당이 돌아오면 다시 그 엣지의 일이다 · 이름의 대소문자는 가리지 않는다 · 누가 말했는지 모르면(앞 판) 지금 엣지의 것으로 본다', async () => {
  const { id, t } = await byEdge('own-1', { root: 'write-failed' }); assert.deepEqual(at(id, t), ['edge:e1', '{"root":"write-failed"}', 'e1']); assert.deepEqual(await sum(id), only({ edge: 1 })); assert.match((await notes(id, t)).join(), /법인 엣지 e1/);
  for (const [exec, n] of [['local', 0], ['edge:e2', 0], ['edge:E1', 1], ['edge:e1', 1]]) { move(id, exec); assert.deepEqual([await sum(id), (await notes(id, t)).length], [only({ edge: n }), n], exec); }
  db.run('UPDATE op_targets SET edge_by = NULL WHERE op_id = ?', id); for (const [exec, n] of [['edge:e2', 1], ['local', 0]]) { move(id, exec); assert.deepEqual(await sum(id), only({ edge: n }), `앞 판이 적은 것 · ${exec}`); assert.equal((await notes(id, t)).join().includes('법인 엣지  '), false, '이름이 빈 엣지를 탓하지 않는다'); }
  // 앞 판의 표지 위에는 잇는다 — 지금 엣지가 app 만 답했으면 root 는 아직 적지 못한 채다
  move(id, 'edge:e1'); await turn(id, 'e1', { app: 'write-failed' }, ['app']); assert.deepEqual(at(id, t), ['edge:e1', '{"root":"write-failed","app":"write-failed"}', 'e1']); await re(id, 'e1', {}); assert.deepEqual([at(id, t), await sum(id)], [['edge:e1', '', 'e1'], only({})]);
  await re(id, 'e1', { root: 'write-failed' }); move(id, 'local'); const r = await close(id); assert.deepEqual(left(r), [0, undefined, undefined], '닫을 때도 세지 않는다');
});

test('② 엣지가 자기 등록부에 적지 못한 채 닫으면 다시 저장할 서버로 답한다 — 재검증을 그 엣지에 보내면 다시 적는다', async () => {
  const { id } = await byEdge('own-3', { root: 'write-failed' }); assert.deepEqual(left(await close(id)), [0, 1, undefined]); await re(id, 'e1', {}); assert.deepEqual(await sum(id), only({}));
});

test('② 그 사이 다른 엣지가 답했어도 앞 엣지가 알려 온 ‘저장 못 함’ 은 잊지 않는다 — 담당이 돌아오면 다시 그 엣지의 일이다: 세고 · 재검증에 빈 칸도 채우라고 하고 · 그 엣지가 답하면 그 엣지의 것만 지운다', async () => {
  const { id, t } = await byEdge('own-4', { root: 'write-failed' }); const kept = () => JSON.parse(row(id, t).edge_kept || '[]'); const log = []; const blank = () => Object.entries(log.at(-1)[t.key]).filter(([, l]) => l.includes('')).map(([a]) => a).sort();
  move(id, 'edge:e2'); await re(id, 'e2', {}, log); assert.deepEqual([at(id, t), kept(), await sum(id), blank()], [['edge:e2', '', 'e2'], [['e1', '{"root":"write-failed"}']], only({}), []], '새 엣지에서는 세지 않는다');
  await re(id, 'e2', { app: 'write-failed' }, log); assert.deepEqual([at(id, t), kept()], [['edge:e2', '{"app":"write-failed"}', 'e2'], [['e1', '{"root":"write-failed"}']]], '같은 엣지의 다음 답은 앞 엣지의 것을 건드리지 않는다');
  move(id, 'edge:E1'); assert.deepEqual(await sum(id), only({ edge: 1 })); assert.match((await notes(id, t)).join(), /저장 계정 갱신 실패\(법인 엣지 E1/);
  await turn(id, 'E1', {}, ['app']); assert.deepEqual([at(id, t), kept()], [['edge:E1', '{"root":"write-failed"}', 'E1'], [['e2', '{"app":"write-failed"}']]], '묻지 않은 계정은 그대로다 · 둘이 자리를 바꾼다');
  move(id, 'edge:e3'); await re(id, 'e3', {}, log); assert.deepEqual([at(id, t), kept().map(([a]) => a)], [['edge:e3', '', 'e3'], ['e2', 'E1']], '셋도 따로 기억한다');
  move(id, 'edge:e1'); await re(id, 'e1', {}, log); assert.deepEqual([blank(), at(id, t), kept(), await sum(id)], [['root'], ['edge:e1', '', 'e1'], [['e2', '{"app":"write-failed"}']], only({})]);
  move(id, 'local'); assert.deepEqual(await sum(id), only({}), '중앙이 맡으면 세지 않는다');
});

test('② 중앙으로 옮긴 뒤의 재검증은 앞 엣지의 표시에 매이지 않고, 새 엣지가 말한 것은 앞 엣지의 것 위에 잇지 않는다 — 새 엣지에 ‘비었거나 못 읽는 값도 덮어도 된다’ 고 하지도 않는다', async () => {
  const { id, t } = await byEdge('own-2', { root: 'write-failed' }); const log = []; const blank = () => Object.fromEntries(Object.entries(log.at(-1)[t.key]).map(([a, l]) => [a, l.includes('')]));
  await re(id, 'e1', { root: 'write-failed' }, log); assert.deepEqual(blank(), { root: true, app: false }, '전제 — 적지 못했다고 말한 그 엣지에는 빈 칸도 채우라고 한다');
  move(id, 'edge:e2'); await re(id, 'e2', { app: 'write-failed' }, log); assert.deepEqual(blank(), { root: false, app: false }); assert.deepEqual(at(id, t), ['edge:e2', '{"app":"write-failed"}', 'e2'], '앞 엣지의 root 를 물려받지 않는다'); assert.deepEqual(await sum(id), only({ edge: 1 }));
  await re(id, 'e2', {}, log); assert.deepEqual([at(id, t), await sum(id)], [['edge:e2', '', 'e2'], only({})]);
  // 새 엣지가 그 계정에는 답하지 않았다(앞 계정만 확인) — 앞 엣지가 말한 ‘root 를 적지 못함’ 이 새 엣지의 말이 되지 않는다
  move(id, 'edge:e1'); await re(id, 'e1', { root: 'write-failed' }, log); move(id, 'edge:e2'); await turn(id, 'e2', { app: 'write-failed' }, ['app']); assert.deepEqual(at(id, t), ['edge:e2', '{"app":"write-failed"}', 'e2']);
  // 앞 엣지의 표시가 남은 채 이 칸을 모르는 옛 엣지로 옮겼다 — 옛 엣지는 서버마다 답하지 않으므로 적지도 지우지도 않는다(그 엣지가 말한 적 없는 것을 세지 않을 뿐이다)
  move(id, 'edge:e1'); await re(id, 'e1', { root: 'write-failed' }, log); move(id, 'edge:old'); await re(id, 'old', null, log); assert.deepEqual([at(id, t), await sum(id)], [['edge:old', '{"root":"write-failed"}', 'e1'], only({})]);
  move(id, 'local'); await re(id, ''); assert.deepEqual([st(id, t)[0], await sum(id)], ['changed', only({})]); assert.match(row(id, t).detail || '', /재검증 통과/);
});

/* ═══ ③ 엣지가 저장하지 못해 멈춘 까닭 ═══ */

test('③ 엣지가 저장하지 못하면 그 법인의 다음 서버를 멈춘다 — 남은 서버가 없으면 ‘다음 서버는 바꾸지 않았습니다’ 라고 하지 않고 재검증이 필요하다고 한다', async () => {
  const note = async (id) => (await O.opRow(id)).note || ''; const one = await byEdge('stop-1', { root: 'write-failed' }); assert.match(await note(one.id), /법인 엣지 ‘e1’ 가 바꾼 비밀번호를 자기 등록부에 저장하지 못해 재검증이 필요합니다/); assert.doesNotMatch(await note(one.id), /다음 서버/);
  await reset({ credSync: true, batchSize: 1 }); R._setExecNowForTest(async () => () => null); const rows = ['a', 'b'].map((n) => { const t = lin(`stop-2${n}`, { exec: 'edge:e1' }); put(t, { acc: { root: C[0] }, log: [] }); return t; }); const x = await mk('stop-2', rows, { accounts: ROOT });
  const p = precheck(x.id); await edgeTurn('e1', answer({})); await edgeTurn('e1', answer({})); await p; await plan(x.id); const w = wave(x.id); await edgeTurn('e1', answer({ root: 'write-failed' })); await w;
  assert.deepEqual(rows.map((t) => st(x.id, t)[0]).sort(), ['changed', 'pending']); assert.match(await note(x.id), /저장하지 못해 이 법인의 다음 서버는 바꾸지 않았습니다/); assert.doesNotMatch(await note(x.id), /재검증이 필요합니다/); assert.equal(await val(rows.find((t) => st(x.id, t)[0] === 'pending'), 'root'), null, '보내지 않았다');
});
