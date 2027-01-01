// 일괄 비밀번호 변경 × 법인 엣지 — 중앙이 엣지에 주는 ‘덮어도 되는 값’ 의 지문과 엣지 회신의 기록(pwrotate/ledger.js pastFps · edgeKey, unsaved.js edgeMarks · noteEdge)을 함수로 직접 본다.
//   지문을 덜 주면 엣지가 바꾸기 전의 값을 알아보지 못해 저장이 되지 않고, 더 주면 사람이 넣은 값을 덮는다(열세 번째 반증). 회차 전체로 보는 시험은 pwrotateUnsaved.test.js 의 U6.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'pwedge-')); process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE; test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const L = await import('../src/pwrotate/ledger.js'); const U = await import('../src/pwrotate/unsaved.js'); const { pwDb } = await import('../src/pwrotate/db.js'); const { sealAlways } = await import('../src/pwrotate/vault.js'); const db = await pwDb();
const ek = await L.edgeKey(); const mark = (v) => L.edgeMark(ek, v); const fp = (v) => L.fingerprint(v);
const put = (t, { cur = null, prev = null, past = null, hist = [] } = {}) => {
  db.run('INSERT OR REPLACE INTO ledger (key, account, cur, prev, past, updated_at, phase) VALUES (?, ?, ?, ?, ?, ?, ?)', t, 'root', cur && sealAlways(cur), prev && sealAlways(prev), past, Date.now(), 'verified');
  for (const [event, v] of hist) db.run('INSERT INTO ledger_hist (ts, key, account, event, value) VALUES (?, ?, ?, ?, ?)', Date.now(), t, 'root', event, sealAlways(v));
};

test('엣지에 주는 열쇠는 원장의 지문 열쇠가 아니다 — 그 열쇠로는 원장 · 시도 기록의 지문을 만들 수 없다', async () => {
  const want = await fp('Same#1'); const hmac = (key) => crypto.createHmac('sha256', key).update('Same#1').digest('base64url').slice(0, 22);
  for (const key of [ek, Buffer.from(ek, 'base64url'), Buffer.from(ek)]) assert.notEqual(hmac(key), want); assert.notEqual(mark('Same#1'), want); assert.equal(await L.edgeKey(), ek, '늘 같은 열쇠(지문을 원장에 적어 두고 견준다)');
});

test('지나온 값의 지문 — 원장의 이전 값 · 이력의 값이 두 지문(원장 · 엣지)으로 들어가고, 지금 값은 둘 다 빠진다', async () => {
  put('p1', { cur: 'Now#1', prev: 'Prev#1', past: `old1,${await fp('Now#1')},${mark('Now#1')}`, hist: [['verified', 'Hist#1'], ['cur-replaced', 'Hist#2'], ['verified', 'Now#1'], ['planned', 'Plan#1']] }); const got = await L.pastFps('p1', 'root');
  for (const v of ['Prev#1', 'Hist#1', 'Hist#2']) assert.deepEqual([got.has(await fp(v)), got.has(mark(v))], [true, true], v); assert.ok(got.has('old1'));
  for (const v of ['Now#1', 'Plan#1']) assert.deepEqual([got.has(await fp(v)), got.has(mark(v))], [false, false], `${v} — 지금 값과 바꾸지 못한 계획 값은 지나온 값이 아니다`);
});

test('덮어도 되는 값 — 적지 못한 채인 계정에만 빈 값을 더한다. 다르다고 했거나 읽지 못했다는 계정에는 더하지 않는다(못 읽은 값을 덮는다)', async () => {
  put('p2', { cur: 'Now#1', prev: 'Prev#1' }); const past = [...await L.pastFps('p2', 'root')]; assert.equal(past.length, 2); const over = async (told) => { const m = await U.edgeMarks([{ key: 'p2', accounts: ['root'], told }]); assert.equal(m.key, ek); return m.over.get('p2').root.filter((x) => !past.includes(x)); };
  const told = (v) => JSON.stringify({ root: v });
  assert.deepEqual([await over(''), await over('{깨짐'), await over(told(3)), await over(JSON.stringify({ other: 'write-failed' }))], [[], [], [], []]);
  for (const code of ['write-failed', 'registry-unreadable']) assert.deepEqual(await over(told(code)), [''], code);
  for (const code of ['differs', 'unreadable']) assert.deepEqual(await over(told(code)), [], code);
  assert.deepEqual(await U.edgeMarks(null), { key: ek, over: null }, '변경 · 첫 검증 묶음에는 열쇠만');
});

test('엣지의 회신 적기 — 까닭만 적고 저장되면 지운다. 바꾸기 직전에 있던 값의 지문은 원장의 지나온 값에 남는다(‘다름’ 이 되거나 저장이 끝나도) — 보내지 않은 계정의 것은 받지 않는다', async () => {
  db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, state) VALUES ('7', 'n1', 1, 'c', 'edge:e', 'bm-linux', 'ssh', 'changed')"); const now = () => db.get("SELECT edge_unsaved AS v FROM op_targets WHERE key = 'n1'").v; const sent = new Map([['n1', new Set(['root', 'svc'])], ['n3', new Set(['root'])]]);
  const say = async (unsaved, results = []) => { await U.noteEdge('7', sent, results, unsaved.map((u) => ({ key: 'n1', account: 'root', ...u }))); return now() ? JSON.parse(now()) : {}; }; const at = mark('There#1');
  put('n1', { cur: 'Now#1', past: 'old1' }); for (const a of ['svc', 'nobody']) db.run("INSERT INTO ledger (key, account, phase, updated_at) VALUES ('n1', ?, 'verified', 1)", a); const past = (a = 'root') => db.get("SELECT past FROM ledger WHERE key = 'n1' AND account = ?", a).past;
  assert.deepEqual(await say([{ code: 'write-failed', at }]), { root: 'write-failed' }); assert.equal(past(), `${at},old1`); assert.deepEqual(await say([{ code: 'unreadable' }]), { root: 'write-failed' }, '읽지 못했다는 회신은 ‘적지 못함’ 을 덮지 않는다'); assert.deepEqual(await say([{ code: 'registry-unreadable', at }]), { root: 'registry-unreadable' }); assert.equal(past(), `${at},old1`, '한 번만 적는다');
  assert.deepEqual(await say([{ code: 'differs' }]), { root: 'differs' }); assert.equal(past(), `${at},old1`); assert.deepEqual(await say([{ code: 'unreadable' }]), { root: 'unreadable' });
  assert.deepEqual(await say([{ account: 'svc', code: 'write-failed', at }, { account: 'nobody', code: 'write-failed', at }]), { root: 'unreadable', svc: 'write-failed' }, '보내지 않은 계정은 받지 않는다'); assert.deepEqual([past('svc'), past('nobody')], [at, null]);
  // 저장하면서 밀어낸 값(was) — 저장이 끝난 계정도 그 값을 안다. 원장에 줄이 없는 계정 · 보내지 않은 서버는 지나간다
  const at2 = mark('There#2'); await U.noteEdge('7', sent, [], [], [{ key: 'n1', account: 'root', at: at2 }, { key: 'n1', account: 'nobody', at: at2 }, { key: 'n2', account: 'root', at: at2 }, { key: 'n3', account: 'root', at: at2 }]); assert.deepEqual([past(), past('nobody'), db.get("SELECT COUNT(*) AS n FROM ledger WHERE key IN ('n2', 'n3')").n], [`${at2},${at},old1`, null, 0]); assert.ok((await L.pastFps('n1', 'root')).has(at2));
  // 덮지 않은 줄이 남은 계정(differs) — 앞 판의 엣지는 그 줄의 값까지 밀어낸 값이라고 한다: 지나온 값으로 적으면 다음 재검증이 그 줄을 덮는다(7차 재현). 다른 계정의 것은 그대로 받는다
  const at3 = mark('Kept#3'); await U.noteEdge('7', sent, [], [{ key: 'n1', account: 'root', code: 'differs' }, { key: 'n1', account: 'svc', code: 'write-failed' }], [{ key: 'n1', account: 'root', at: at3 }, { key: 'n1', account: 'svc', at: at3 }]); assert.deepEqual([past().includes(at3), past('svc')], [false, `${at3},${at}`]);
  for (let i = 0; i < 60; i += 1) await U.noteEdge('7', sent, [], [], [{ key: 'n1', account: 'root', at: mark(`Many#${i}`) }]); assert.equal(past().split(',').length, 48, '끝없이 쌓지 않는다'); assert.equal(past().split(',')[0], mark('Many#59'), '새 것이 앞');
  assert.deepEqual(await say([], [{ key: 'n1', accounts: [{ account: 'root', state: 'changed' }, { account: 'svc', state: 'verify-pending' }] }]), { svc: 'write-failed' }); assert.deepEqual(await say([], [{ key: 'n1', accounts: [{ account: 'svc', state: 'changed' }] }]), {}); assert.equal(now(), '');
});
