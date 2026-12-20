// 랙 실장도 46회차 — 기록 관리 손잡이를 닫으면 읽어 둔 행을 놓는다.
//   R46L-1(L 재현 · 메인 재현 — 45회차 `36701ca7` 가 만든 것 · 낮음): 45회차 재설계의 닫기(`maskSeenClose`)는 등록만 풀었다. 기록 관리가 차례 기다리기 시한(503)으로 끝나면
//     라우트의 차례 끝 갈고리(`atEnd` — 손잡이를 쥔다)가 줄에 남은 흡수 작업(`job.ends`)에 그 작업이 돌 때까지 남아, 손잡이가 쥔 행 전부를 붙들었다
//     (메인 재현: 기록 20만 · 503 세 번 → 힙 +70MB 가 그 흡수가 돌 때까지 · `75666ee2` 는 0MB). 45회차 기록의 '상한은 차례 기다리기 시한 45초' 는 맞지 않았다.
//   고침: 닫기가 손잡이의 행 · 늦게 든 값 · 지운 값을 비운다 · 확정(`maskSeenSnap`)은 닫기 전에 꺼낸다(같은 동기 덩어리).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';
import { stripComments } from './_stripComments.js';

v8.setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr46-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const { setDataSource } = await import(`${S}/runtime-settings.js`);
after(() => { M._setTurnLimitsForTest(); R._closeForTest(); });

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader(k, v) { this.headers[k] = v; }, set() { return this; }, end(b) { this.raw = b; return this; } };
  const req = { user, params: {}, query: {}, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
setDataSource('live');
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
registry.importServers([{ id: 's1', name: 'n-s1', host: 'https://idrac-s1.mgmt.example', username: 'root', password: 'x', serviceTag: 'ST46A01', vcenterId: 'vc-a' }]);
const tick = () => new Promise((r) => setImmediate(r));
async function keepAlive(fn) { const t = setInterval(() => {}, 1000); try { return await fn(); } finally { clearInterval(t); } }
async function quiet(fn) {
  const ow = console.warn; const said = []; console.warn = (...a) => { said.push(a.join(' ')); };
  try { return { value: await fn(), said }; } finally { console.warn = ow; }
}
async function heapMB() { await tick(); gc(); await tick(); gc(); return process.memoryUsage().heapUsed / 1048576; }

// 옛 기록 N 행을 파일에 직접 넣고 사본을 다시 읽힌다(기록 관리가 읽어 둘 행)
const N = 40_000;
async function seedOld() {
  await R.maskState(); await M.absorbFleet(null, { forceInv: true }); R._flushMaskForTest();
  const db = await R.openRackDb();
  db.exec('BEGIN');
  const ins = db.prepare('INSERT OR IGNORE INTO rack_mask_seen (kind, key, first_seen) VALUES (?, ?, ?)');
  for (let i = 0; i < N; i += 1) ins.run(i % 2 ? 't' : 'h', i % 2 ? `GT46${String(i).padStart(7, '0')}` : `https://idrac-gone-${i}.edge${i % 30}.old.example`, 1_700_000_000_000);
  db.exec('COMMIT');
  R._dropMaskMemoryForTest();
  await R.maskState();
}

test('닫은 손잡이는 읽어 둔 행 · 늦게 든 값 · 지운 값을 놓는다 — 손잡이를 쥐고 있어도', async () => {
  await seedOld();
  const rd = await R.maskSeenRead();
  assert.ok(rd.out.length >= N, '읽어 둔 행');
  const rows = new WeakRef(rd.out);
  const late = new WeakRef(rd.late);
  R.maskSeenClose(rd);
  assert.ok(rd.out === null && rd.late === null && rd.forgot === null, '닫은 손잡이의 칸이 비었다');   // 큰 배열을 단언 문구로 펼치지 않게 ok 로
  await tick(); gc(); await tick(); gc();
  assert.ok(rows.deref() === undefined, '쥔 손잡이(차례 끝 갈고리가 쥔 꼴)가 행을 붙들지 않는다');
  assert.ok(late.deref() === undefined);
  assert.ok(R.maskSeenSnap(rd) === null, '닫힌 손잡이는 확정하지 않는다');
  R.maskSeenClose(rd);   // 여러 번 불러도 된다
  // 확정은 닫기가 비우기 전에 꺼낸다 — 행 · 개수 그대로
  const rd2 = await R.maskSeenRead();
  const snap = R.maskSeenSnap(rd2);
  assert.equal(snap.rows.length, snap.counts.hosts + snap.counts.tags);
  assert.ok(snap.rows.length >= N);
  assert.ok(rd2.out === null, '확정한 손잡이도 비었다');
  assert.equal(R._seenCursorsForTest().length, 0);
});

test('R46L-1 — 차례 기다리기 시한 503 으로 끝난 기록 관리는 줄에 남은 흡수가 돌기 전에도 행을 붙들지 않는다', () => keepAlive(async () => {
  // 한 번 읽어 쥔 양(행 N)을 먼저 잰다 — 기준은 이 기계의 값으로
  const h0 = await heapMB();
  const held = await R.maskSeenRead();
  const perRead = (await heapMB()) - h0;
  R.maskSeenClose(held);
  assert.ok(perRead > 1, `한 번 읽은 행이 힙에 잡힌다(${perRead.toFixed(1)}MB)`);
  const h1 = await heapMB();
  let release; const gate = new Promise((r) => { release = r; });
  const hold = M.absorbFleet([], { pause: () => gate });
  await tick();
  assert.equal(M._turnStateForTest().running, true, '차례를 쥐었다');
  M._setTurnLimitsForTest({ waitMs: 150 });
  let after503;
  try {
    for (let i = 0; i < 3; i += 1) {
      const r = await quiet(() => call('GET /tools/rack/mask-seen', { user: ADMIN }));
      assert.equal(r.value.statusCode, 503);
      assert.equal(r.value.body.code, 'maskUnavailable');
    }
    assert.deepEqual(M._turnStateForTest().kinds, ['absorb'], '그 흡수는 줄에 남아 있다(세 요청의 갈고리를 단 채)');
    after503 = (await heapMB()) - h1;
  } finally { M._setTurnLimitsForTest(); release(); }
  // 45판: 503 세 번이 행 세 벌을 붙든다(약 3 × perRead) · 지금: 붙들지 않는다
  assert.ok(after503 < perRead * 0.5, `503 뒤 줄에 남은 갈고리가 붙든 양 ${after503.toFixed(1)}MB < 한 번 읽은 양 ${perRead.toFixed(1)}MB 의 절반`);
  await quiet(async () => { await hold; await M.absorbFleet(null, {}); });
  assert.equal(R._seenCursorsForTest().length, 0);
  const ok = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.body.total, ok.body.counts.hosts + ok.body.counts.tags);
}));

test('배선 — 닫기가 손잡이를 비우고 · 확정은 닫기 전에 꺼낸다', () => {
  const db = stripComments(fs.readFileSync(new URL('../src/rack/db.js', import.meta.url), 'utf8'));
  const close = db.slice(db.indexOf('export function maskSeenClose'), db.indexOf('export function maskSeenSnap'));
  assert.match(close, /rd\.out = null; rd\.late = null; rd\.forgot = null;/);
  const snap = db.slice(db.indexOf('export function maskSeenSnap'), db.indexOf('export async function maskSeenRows'));
  assert.match(snap, /if \(!rd\?\.open\) return null;\s*const \{ out, forgot: fg, late \} = rd;\s*maskSeenClose\(rd\);/);
  assert.ok(!/rd\.(out|late|forgot)\b/.test(snap.slice(snap.indexOf('maskSeenClose(rd)'))), '닫은 뒤에는 손잡이 칸을 읽지 않는다');
});
