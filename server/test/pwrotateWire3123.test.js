/**
 * v3.141 S6 배선 — 러너는 묶음에서 검증된 새 값을 저장 계정에 **한 번에** 반영한다(`credsync.syncStoredMany`).
 * 예전에는 서버마다 등록부 전체를 다시 봉인해 썼다(서버 1,000대 등록부에서 한 묶음 10번). 재검증도 같은 길을 지난다 —
 * 앞서 실패했거나 건너뛴 저장 계정(예: 엣지가 평문이던 동안)이 거기서 맞춰진다. 이미 같은 값이면 파일을 쓰지 않는다.
 */
import './_isolateConfig.js';   // 첫 import — 직접 돌려도 실제 server/config 에 쓰지 않는다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox, CANDS } from './_pwBox.js';

const box = await pwBox('pwwire');
const B = await import('../src/bmstor/registry.js');
const { currentValue } = box.L;

/** fn 을 도는 동안 파일마다 바꿔 쓴 횟수(원자적 쓰기 = rename). fail 에 든 파일은 디스크 가득처럼 실패한다. */
async function countWrites(fn, fail = []) {
  const n = {}; const r0 = fs.renameSync;
  fs.renameSync = function rename(a, b) { const f = path.basename(String(b)); if (fail.includes(f)) throw Object.assign(new Error('no space left'), { code: 'ENOSPC' }); if (f === 'bm-storage.json') n[f] = (n[f] || 0) + 1; return r0.call(this, a, b); };
  try { return { out: await fn(), n }; } finally { fs.renameSync = r0; }
}
const bmPw = (id) => B.listBmServersRaw().find((x) => x.id === id)?.password;
/** 등록부의 서버 n 대와 그 대상 줄 · 가짜 서버(비밀번호는 저장된 값과 같다). */
function park(n, sv = {}) {
  B.applyBmServerBatch([], { removeIds: B.listBmServersRaw().map((x) => x.id) });
  const r = B.applyBmServerBatch(Array.from({ length: n }, (_, i) => ({ name: `b${i}`, host: `10.96.1.${i + 1}`, port: 22, username: 'root', password: CANDS[0], mounts: ['/'] })));
  assert.equal(r.ok, true);
  return r.results.map(({ server }, i) => { const t = box.lin(`b${i}`, { key: `bm:${server.id}`, kind: 'bm-linux', channel: 'ssh', port: 22, ip: `10.96.1.${i + 1}`, moref: undefined }); box.put(t, { acc: { root: CANDS[0] }, ...sv }); return { ...t, id: server.id }; });
}
const mk = (name, rows) => box.mk(name, rows, { accounts: { linuxLogin: ['root'], extra: [] } });
const detail = (op, t) => box.row(op.id, t.key).detail || '';

test('배선 — 변경 묶음마다 등록부를 한 번만 쓰고, 서버마다 결과가 대상 메모에 남는다 · 쓰기에 실패하면 그 묶음의 서버마다 실패가 보인다(볼 때마다 지금 상태로 판정한다)', async () => {
  await box.reset({ credSync: true });
  let rows = park(14); let op = await mk('w1', rows); await box.precheck(op.id); await box.plan(op.id);
  let w = await countWrites(() => box.wave(op.id)); const pilot = rows.filter((t) => box.st(op.id, t)[0] === 'changed').length;
  assert.ok(pilot >= 2, `시험 단계 ${pilot}대`); assert.deepEqual(w.n, { 'bm-storage.json': 1 }, `시험 묶음 하나(${pilot}대)에 쓰기 한 번 — 예전에는 서버마다`);
  w = await countWrites(() => box.wave(op.id)); assert.ok(rows.every((t) => box.st(op.id, t)[0] === 'changed'));
  assert.deepEqual(w.n, { 'bm-storage.json': Math.ceil((14 - pilot) / 10) }, '남은 서버도 묶음마다 한 번');
  for (const t of rows) { const v = await currentValue(t.key, 'root'); assert.equal(bmPw(t.id) === v.value && v.value !== CANDS[0], true, `${t.name} 저장 값 = 원장 값`); assert.match(detail(op, t), /저장 계정 갱신\(bmstor\)/); }
  // 쓰기 실패
  rows = park(4); op = await mk('w2', rows); await box.precheck(op.id); await box.plan(op.id);
  await countWrites(() => box.wave(op.id), ['bm-storage.json']);
  assert.ok(rows.every((t) => box.st(op.id, t)[0] === 'changed'), '서버는 바뀌었다 — 저장 계정 때문에 상태가 달라지지 않는다');
  const shown = new Map((await box.O.listOpTargets(op.id)).map((t) => [t.key, t.detail || '']));
  assert.ok(rows.every((t) => /저장 계정 갱신 실패\(bmstor\)/.test(shown.get(t.key)) && bmPw(t.id) === CANDS[0]), JSON.stringify([...shown.values()]));
  // 재검증 — 실패했던 저장 계정이 맞춰진다(묶음에 한 번) · 다시 재검증하면 쓰지 않는다
  w = await countWrites(() => box.verify(op.id, { re: true })); assert.deepEqual(w.n, { 'bm-storage.json': 1 }, '재검증이 저장 계정을 맞춘다(예전에는 사람이 등록부에서 하나씩 고쳐야 했다)');
  for (const t of rows) { assert.equal(bmPw(t.id), (await currentValue(t.key, 'root')).value); assert.match(detail(op, t), /저장 계정 갱신\(bmstor\)/); assert.doesNotMatch(detail(op, t), /갱신 실패/, '고쳐진 실패가 메모에 남지 않는다'); assert.match(detail(op, t), /재검증/, '저장 계정이 아닌 메모는 그대로다'); }
  assert.deepEqual((await countWrites(() => box.verify(op.id, { re: true }))).n, {}, '이미 같은 값이면 파일을 쓰지 않는다');
  assert.ok(rows.every((t) => detail(op, t).split('저장 계정 갱신(bmstor)').length === 2), '메모가 재검증마다 늘지 않는다');
});

test('배선 — 결과를 모르던 서버를 검증으로 확정할 때도 묶음에 한 번이고 메모에 남는다 · 갱신을 끈 회차는 어느 길로도 쓰지 않는다', async () => {
  await box.reset({ credSync: true });
  let rows = park(5); let op = await mk('v1', rows); await box.precheck(op.id); await box.plan(op.id);
  for (const t of rows) { const sv = box.servers.get(t.ip); sv.change = () => { sv.down = true; return 'lost'; }; }   // 바꾸고 곧바로 끊겼다 — 확인하지 못한다
  const lost = await countWrites(() => box.wave(op.id));
  assert.ok(rows.every((t) => ['sent', 'verify-pending'].includes(box.st(op.id, t)[0])), JSON.stringify(rows.map((t) => box.st(op.id, t))));
  assert.deepEqual(lost.n, {}, '확정되지 않은 값은 저장 계정에 적지 않는다'); assert.ok(rows.every((t) => bmPw(t.id) === CANDS[0]));
  for (const t of rows) box.servers.get(t.ip).down = false;
  const w = await countWrites(() => box.verify(op.id)); assert.deepEqual(w.n, { 'bm-storage.json': 1 }, '검증 묶음도 한 번(예전에는 서버마다)');
  assert.ok(rows.every((t) => box.st(op.id, t)[0] === 'changed'), JSON.stringify(rows.map((t) => box.st(op.id, t))));
  for (const t of rows) { assert.equal(bmPw(t.id), (await currentValue(t.key, 'root')).value); assert.match(detail(op, t), /저장 계정 갱신\(bmstor\)/); }
  await box.reset({ credSync: false });
  rows = park(3); op = await mk('v2', rows); await box.precheck(op.id); await box.plan(op.id);
  const off = await countWrites(async () => { await box.wave(op.id); await box.verify(op.id, { re: true }); });
  assert.deepEqual(off.n, {}); assert.ok(rows.every((t) => bmPw(t.id) === CANDS[0] && !/저장 계정/.test(detail(op, t))));
});
