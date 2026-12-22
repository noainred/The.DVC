// 랙 실장도 — 2026-12-21 66회차 L 재현(45회차 관찰 ② · 20회차부터 '다음 점검 후보')의 회귀.
//   흡수 한 번의 동기 덩어리가 iDRAC 등록부를 두 번 통째 복제했다 — `fleetAndMaterialServers()` 가 한 번(쓰는 사본), 바로 뒤 `fleetSourceGaps(fm)` →
//   `idrac/registry.js registryLoadError()` → `loadRegistry()` 가 또 한 번(버리는 사본). 6만 대 실측: registryLoadError 81~156ms · 흡수 한 덩어리 196~349ms
//   (복제 없는 읽기 실험 121~200ms). 판정만 하는 함수(registryLoadError · registryWriteRefusal)는 캐시 · 오류 상태만 갱신하면 된다.
//   고침: 복제 없는 읽기 하나(캐시 · 오류 갱신 + 공유 배열) — main v3.80 의 얼린 공유본 `_loadFrozen()` 과 병합(70회차 뒤) · 밖으로는 loadRegistry(복사본)와 loadRegistryShared(깊게 얼린 읽기 전용) 둘.
//   시험은 '등록부 배열을 복제한 횟수' 를 센다(시간 비율보다 결정적) — 그리고 복제를 뺀 뒤에도 판정 · 복사본 의미가 그대로인지 본다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr66l-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db');
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const M = await import(`${S}/rack/material.js`);
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');

const FILE = path.join(tmp, 'idrac.json');
const N = 7;
const LIST = Array.from({ length: N }, (_, i) => ({ id: `l${i}`, name: `s${i}`, host: `https://idrac-l${i}.example`, username: 'root', password: 'x', serviceTag: `LTAG${i}`, vcenterId: 'vc-a' }));
let bump = 0;
// 파일을 직접 쓴다(mtime 을 앞으로 밀어 캐시가 확실히 다시 읽게)
const writeRaw = (text) => { fs.writeFileSync(FILE, text); const t = Date.now() / 1000 + 10 + (++bump); fs.utimesSync(FILE, t, t); };
const isRegArray = (v) => Array.isArray(v) && v.length === N && v[0]?.id === 'l0';
async function clonesDuring(f) {
  const real = globalThis.structuredClone; let n = 0;
  globalThis.structuredClone = (v, o) => { if (isRegArray(v)) n++; return real(v, o); };
  try { await f(); } finally { globalThis.structuredClone = real; }
  return n;
}

test('R66L-1 ① 판정만 하는 함수는 등록부를 복제하지 않는다 — 흡수 한 번의 복제는 쓰는 사본 하나', async () => {
  writeRaw(JSON.stringify({ servers: LIST }));
  assert.equal(registry.loadRegistry().length, N);
  assert.equal(await clonesDuring(() => assert.equal(registry.registryLoadError(), null)), 0, 'registryLoadError');
  assert.equal(await clonesDuring(() => assert.equal(registry.registryWriteRefusal(), null)), 0, 'registryWriteRefusal');
  assert.equal(await clonesDuring(() => registry.loadRegistry()), 1, 'loadRegistry 는 그대로 복사본 하나');
  const fm = M.fleetAndMaterialServers();
  assert.equal(fm.all.length, N);
  assert.equal(await clonesDuring(() => assert.deepEqual(M.fleetSourceGaps(fm), [])), 0, '재료 공백 판정(흡수 · 기록 관리 · 전산실 조회가 등록부 읽기 바로 뒤에 부른다)');
  assert.equal(await clonesDuring(() => M.absorbFleet()), 1, '흡수 한 번 = 등록부 읽기(쓰는 사본) 하나');
});

test('R66L-1 ② 밖으로 나가는 값은 여전히 복사본 — 고쳐도 캐시 · 다음 판정이 바뀌지 않는다', () => {
  const a = registry.loadRegistry();
  a[0].host = 'https://changed.example'; a.push({ id: 'zz' }); a.length = 3;
  const b = registry.loadRegistry();
  assert.equal(b.length, N); assert.equal(b[0].host, 'https://idrac-l0.example');
  assert.equal(registry.registryLoadError(), null);
  const c = registry.loadRegistry();
  assert.notEqual(b, c); assert.notEqual(b[0], c[0]);
  c[1].password = 'leak';
  assert.equal(registry.loadRegistry()[1].password, 'x');
  assert.equal(registry.listRegistry()[1].hasPassword, true);
  assert.equal('password' in registry.listRegistry()[1], false);
});

test('R66L-1 ③ 판정 함수가 먼저 불려도 파일 변화를 본다 — 손상 → 사유(흡수 공백) · 고친 파일 → 풀림', () => {
  writeRaw('{ "servers": [ broken');
  const e = registry.registryLoadError();   // loadRegistry 를 먼저 부르지 않는다
  assert.ok(e && typeof e.reason === 'string' && e.reason.length > 0, '손상을 사유로');
  assert.deepEqual(M.fleetSourceGaps(null).map((g) => g.code), ['registry']);
  assert.equal(registry.loadRegistry().length, 0);
  assert.ok(registry.registryLoadError(), '보존본만 남아도 못 읽은 것');
  writeRaw(JSON.stringify({ servers: LIST }));
  assert.equal(registry.registryLoadError(), null, '다시 나타난 파일을 정상으로 읽으면 풀린다');
  assert.deepEqual(M.fleetSourceGaps(null), []);
  assert.equal(registry.loadRegistry().length, N);
  for (const f of fs.readdirSync(tmp)) if (f.startsWith('idrac.json.corrupt')) fs.rmSync(path.join(tmp, f), { force: true });
});

test('R66L-1 ④ 배선 — 판정 두 함수는 복제 없는 읽기만 · 밖으로 나가는 공유본은 깊게 얼어 있다', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/idrac/registry.js', import.meta.url), 'utf8'));
  assert.match(src, /export function registryLoadError\(\) \{\s*_loadFrozen\(\);/);
  assert.match(src, /export function registryWriteRefusal\(\) \{ _loadFrozen\(\); return /);
  assert.match(src, /export function loadRegistry\(\) \{\s*return structuredClone\(_loadFrozen\(\)\);\s*\}/);
  assert.doesNotMatch(src, /export (?:function|\{[^}]*)\s*_loadFrozen/);
  // 읽은 뒤에도 · 저장한 뒤에도 공유본은 얼어 있고(고치면 던진다) 복사본은 자유롭게 고칠 수 있다
  for (const step of ['읽기', '저장']) {
    if (step === '저장') registry.importServers([{ id: 'frz-1', name: 'frz-1', host: '10.9.9.9', username: 'root', password: 'pw' }], 'merge');
    const shared = registry.loadRegistryShared();
    assert.ok(shared.length && Object.isFrozen(shared) && shared.every((x) => Object.isFrozen(x)), `${step} 뒤 공유본이 얼어 있다`);
    assert.throws(() => { shared[0].password = 'x'; }, TypeError);
    const mine = registry.loadRegistry(); mine[0].note = '고침'; mine.push({ id: 'zz' });
    assert.equal(registry.loadRegistryShared().length, shared.length); assert.notEqual(registry.loadRegistryShared()[0].note, '고침');
  }
  // 공유 배열은 그 함수 안에서만 돌려준다(캐시 맞음 · 새로 읽음 두 곳) — 다른 곳에서 _regCache.servers 를 그대로 돌려주지 않는다
  assert.equal((src.match(/return _regCache\.servers;/g) || []).length, 1);
});

test('R66L-1 ⑤ 읽기 오류(파일 자리가 폴더) — 판정 함수만 불러도 쓰기 거절 · 못 읽음(마지막 시험: 다시 읽기 간격 30초)', () => {
  fs.rmSync(FILE, { force: true });
  fs.mkdirSync(FILE);
  const t = Date.now() / 1000 + 100; fs.utimesSync(FILE, t, t);
  const w = registry.registryWriteRefusal();     // loadRegistry 를 먼저 부르지 않는다
  assert.ok(w, '읽기 오류 중에는 쓰기를 거절한다');
  assert.ok(registry.registryLoadError());
  assert.deepEqual(registry.loadRegistry(), []);
  assert.ok(fs.statSync(FILE).isDirectory(), '읽기 오류는 원본을 옮기지 않는다');
});
