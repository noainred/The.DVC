// 랙 실장도 — 2026-12-22 69회차: '서버 이동 상태 기계' 퍼즈(씨앗 250)가 찾은 것의 회귀 — 엣지 쪽(이 시험 프로세스가 엣지다).
//   R69M-3(메인 재현 · 7b단계부터): 엣지는 배포 행이 **이름째** 빠질 때만 만든 항목을 지웠다. 배포에서 뺐다가 한쪽(iDRAC · OS)만 다시 올리면(그 사이 엣지가 인출하지 않았으면)
//          나머지 쪽이 엣지 등록부에 남아 계속 수집됐다 — 옮기는 중인 서버면 중앙도 그 쪽을 되살려 두 곳이 같은 장비를 열었다.
//          고침: 이 엣지가 담은 행을 적용한 적이 있는 쪽(osRow · idracRow)이 행에서 빠지면 그 쪽만 지운다. 표지가 없는 옛 상태 파일의 항목은 예전처럼 행이 빠질 때만.
//   R69M-4(메인 재현 · 7b단계부터): 이름을 바꿔 다시 올린 행(앞 이름을 배포에서 빼고 새 이름으로 — 그 사이 엣지가 인출하지 않았으면)은 엣지가 앞 항목을 **갱신**하는데(주소 · 태그가 같다),
//          만든 항목 목록은 앞 이름이라 '빠진 행' 으로 방금 갱신한 항목을 지웠다 — 서버가 엣지에서 사라졌는데 '반영됨 · 거부 0' 이었다. 고침: 그 id 를 새 이름의 것으로 옮긴다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr69m3-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live';
delete process.env.CENTRAL_URL;
const VAULT = await import(`${S}/security/secretVault.js`);
VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`);
const EA = await import(`${S}/bmusage/onboard/edgeApply.js`);
const BM = await import(`${S}/bmstor/registry.js`);
const IDR = await import(`${S}/idrac/registry.js`);
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const D = await RUN.defaultOnboardDeps();
assert.equal(D.KS.saveAccount({ name: 'edge-idrac', kind: 'idrac', username: 'root', password: 'E-IDR-PW' }, { by: 't' }).ok, true);
const STATE = path.join(tmp, EA.APPLIED_FILE_NAME);
const state = () => JSON.parse(fs.readFileSync(STATE, 'utf8'));
let n = 0;
const apply = (rows, o = {}) => { n += 1; return EA.applyEdgeDeployment(rows, { sig: String(n).padStart(32, '0'), D: o.D || D, corps: [{ id: 'vcE', name: 'KR-EDGE' }], myCorps: ['vcE'] }); };
const R = (name, i, { idrac = true, os: osp = true } = {}) => ({ name, corp: 'vcE', bindOk: true, serviceTag: `T-${name}`, ...(idrac ? { idracHost: `https://10.80.1.${i}`, idracCred: 'edge-idrac' } : {}), ...(osp ? { osHost: `10.80.2.${i}`, osUser: 'mon', mounts: ['/'] } : {}), enabled: true });
const names = () => [IDR.loadRegistry().map((x) => x.name).sort().join(), BM.listBmServersRaw().map((x) => x.name).sort().join()];

test('R69M-3 ① 행은 남고 한쪽이 빠지면 그 쪽만 지운다 — 다른 서버 · 손으로 둔 항목은 그대로 · 다시 담으면 다시 등록 · 행째 빠지면 남은 쪽도', async () => {
  assert.equal(BM.saveBmServer({ name: 'hand', host: '10.80.9.9', username: 'root', mounts: ['/'] }).ok, true);
  let r = await apply([R('a', 1), R('b', 2)]); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual([r.applied, r.rejected, r.removed], [4, 0, 0]);
  assert.deepEqual(names(), ['a,b', 'a,b,hand']);
  r = await apply([R('a', 1, { os: false }), R('b', 2)]); assert.deepEqual([r.rejected, r.removed], [0, 1]); assert.deepEqual(names(), ['a,b', 'b,hand'], 'a 의 OS 만 지운다');
  r = await apply([R('a', 1, { os: false }), R('b', 2, { idrac: false })]); assert.equal(r.removed, 1); assert.deepEqual(names(), ['a', 'b,hand']);
  r = await apply([R('a', 1), R('b', 2, { idrac: false })]); assert.equal(r.removed, 0); assert.deepEqual(names(), ['a', 'a,b,hand'], '다시 담으면 다시 등록한다');
  r = await apply([]); assert.equal(r.removed, 3); assert.deepEqual(names(), ['', 'hand']); assert.deepEqual(state().created, {});
});

test('R69M-3 ② 거부된 행도 빠진 쪽은 지운다(배포가 그 쪽을 담지 않는다) · 지우기가 실패하면 서명을 보고하지 않고 다음에 다시 지운다', async () => {
  await apply([R('c', 3)]); assert.deepEqual(names(), ['c', 'c,hand']);
  const bad = { ...R('c', 3, { os: false }), idracCred: 'no-such' };
  assert.notEqual(state().sig, '');
  let r = await apply([bad], { D: { ...D, BM: { ...D.BM, applyBmServerBatch: (a, o) => (o?.removeIds?.length ? { ok: false } : D.BM.applyBmServerBatch(a, o)) } } });
  assert.equal(r.ok, false); assert.equal(state().sig, '', '서명을 비운다(70회차 R70L-2 — 앞 판 서명을 남기면 배포가 앞 판과 같아질 때 다시 보지 않는다)'); assert.equal(state().created.c.osRow, true); assert.deepEqual(names(), ['c', 'c,hand']);
  r = await apply([bad]); assert.equal(r.rejected, 1); assert.equal(r.removed, 1); assert.deepEqual(names(), ['c', 'hand']); assert.equal('os' in state().created.c || 'osRow' in state().created.c, false);
  await apply([]);
});

test('R69M-3 ③ 옛 상태 파일(표지 없음) — 올린 뒤 말없이 지우지 않는다 · 그 쪽을 담은 행을 한 번 적용한 뒤부터 지운다', async () => {
  await apply([R('d', 4)]);
  const st = state(); for (const c of Object.values(st.created)) { delete c.osRow; delete c.idracRow; } fs.writeFileSync(STATE, JSON.stringify(st));
  let r = await apply([R('d', 4, { os: false })]); assert.equal(r.removed, 0); assert.deepEqual(names(), ['d', 'd,hand'], '예전 판이 남긴 쪽은 그대로');
  assert.deepEqual([state().created.d.idracRow, state().created.d.osRow], [true, undefined]);
  await apply([R('d', 4)]); assert.equal(state().created.d.osRow, true);
  r = await apply([R('d', 4, { os: false })]); assert.equal(r.removed, 1); assert.deepEqual(names(), ['d', 'hand']);
  // 표지가 없어도 행째 빠지면 예전처럼 지운다
  const s2 = state(); for (const c of Object.values(s2.created)) { delete c.osRow; delete c.idracRow; } fs.writeFileSync(STATE, JSON.stringify(s2));
  r = await apply([]); assert.equal(r.removed, 1); assert.deepEqual(names(), ['', 'hand']);
});

test('R69M-3 ④ iDRAC 쪽 지우기가 실패해도 기록이 남아 다음에 다시 지운다 · 엣지에서 손으로 이름을 바꾼 항목은 그 행이 거부돼도 남는다', async () => {
  await apply([R('f', 7)]);
  let r = await apply([R('f', 7, { idrac: false })], { D: { ...D, IDR: { ...D.IDR, removeServersBatch: () => ({ ok: false }) } } });
  assert.equal(r.ok, false); assert.equal(state().created.f.idrac, IDR.loadRegistry().find((x) => x.name === 'f').id);
  r = await apply([R('f', 7, { idrac: false })]); assert.equal(r.removed, 1); assert.deepEqual(names(), ['', 'f,hand']);
  const f = BM.listBmServersRaw().find((x) => x.name === 'f');
  assert.equal(BM.saveBmServer({ id: f.id, name: 'f-hand', host: f.host, username: f.username, mounts: f.mounts, vcenterId: f.vcenterId }).ok, true);
  r = await apply([{ ...R('f', 7, { idrac: false }), osCred: 'no-such' }]); assert.deepEqual([r.rejected, r.removed], [1, 0]); assert.deepEqual(names(), ['', 'f-hand,hand'], '행은 배포에 있다 — 지우지 않는다');
  assert.equal(state().created.f.os, f.id);
  r = await apply([R('f', 7, { idrac: false })]); assert.equal(r.rejected, 0); assert.deepEqual(names(), ['', 'f,hand'], '받은 행의 이름으로');
  await apply([]);
});

test('R69M-4 ① 이름을 바꿔 다시 올린 행 — 앞 항목(같은 id)이 새 이름으로 남고 사라지지 않는다 · 배포에서 빼면 지운다', async () => {
  await apply([R('old', 5), R('keep', 6)]);
  const id0 = [IDR.loadRegistry().find((x) => x.name === 'old').id, BM.listBmServersRaw().find((x) => x.name === 'old').id];
  const ren = { ...R('new', 5), serviceTag: 'T-old' };
  let r = await apply([ren, R('keep', 6)]); assert.deepEqual([r.rejected, r.removed], [0, 0], JSON.stringify(r));
  assert.deepEqual(names(), ['keep,new', 'hand,keep,new']);
  assert.deepEqual([IDR.loadRegistry().find((x) => x.name === 'new').id, BM.listBmServersRaw().find((x) => x.name === 'new').id], id0);
  assert.deepEqual(Object.keys(state().created).sort(), ['keep', 'new']); assert.deepEqual(state().created.new, { idrac: id0[0], idracRow: true, os: id0[1], osRow: true, tag: 't-old' });
  // 한쪽만 새 이름으로 — 담기지 않은 쪽은 앞 이름과 함께 지운다
  r = await apply([{ ...R('third', 5, { os: false }), serviceTag: 'T-old' }, R('keep', 6)]); assert.deepEqual([r.rejected, r.removed], [0, 1]); assert.deepEqual(names(), ['keep,third', 'hand,keep']);
  r = await apply([R('keep', 6)]); assert.equal(r.removed, 1); assert.deepEqual(names(), ['keep', 'hand,keep']);
  // 새 이름의 행이 거부되면(계정 없음) 앞 항목은 갱신되지 않았다 — 배포에서 빠진 이름이므로 지우고 거부 수로 알린다
  r = await apply([{ ...R('keep2', 6), serviceTag: 'T-keep', idracCred: 'no-such' }]); assert.equal(r.rejected, 1); assert.deepEqual(names(), ['', 'hand']); assert.deepEqual(state().created, {});
});
