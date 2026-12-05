// 물리서버 폴더 v3.79.1 디버깅 — 일괄 등록(assign)의 새 폴더 수는 함께 생기는 조상 폴더까지 센다
//   (예전에는 'APP\\Web' 로 APP · APP\\Web 두 폴더가 생겨도 newFolders 1 — 화면 '새 폴더 1개' 와 요약 '폴더 2개' 가 어긋났다. 목 서버 Chromium 실측)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP_DIRS = [];
const tmpDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TMP_DIRS.push(d); return d; };
const rmTmpDirs = () => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 늦게 flush 되는 기록기와의 경합 — exit 에서 한 번 더 */ } } };
after(() => { rmTmpDirs(); process.once('exit', () => { try { rmTmpDirs(); } catch { /* 종료 중 */ } }); });

const tmp = tmpDir('bmfolders3791-');
process.env.CONFIG_DIR = tmp;

const bs = await import('../src/bmfolders/store.js');
const sm = await import('../src/servicemap/store.js');
const registry = await import('../src/idrac/registry.js');
const { store } = await import('../src/store.js');
const { registerBmFolders } = await import('../src/routes/api/bmFolders.js');
const svcinv = await import('../src/routes/api/svcInventory.js');

const routes = new Map();
const reg = { get: (p, ...h) => routes.set(`GET ${p}`, h.at(-1)), post: (p, ...h) => routes.set(`POST ${p}`, h.at(-1)) };
registerBmFolders(reg); svcinv.registerSvcInventory(reg);
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
async function call(key, { user = ADMIN, query = {}, body = {} } = {}) {
  const res = { statusCode: 200, headers: {}, body: undefined, headersSent: false,
    status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.headersSent = true; return this; },
    setHeader(k, v) { this.headers[k] = v; }, set(k, v) { this.headers[k] = v; return this; }, end() { this.headersSent = true; return this; }, send(x) { this.body = x; this.headersSent = true; return this; } };
  await routes.get(key)({ user, query, body, ip: '127.0.0.1', headers: {}, originalUrl: `${key.replace(/^\w+ /, '/api')}?${new URLSearchParams(query)}&u=${user.username}` }, res);
  return res;
}
let gen = 0;
const snapOf = () => ({ ...store.snapshot, initial: false, generatedAt: Date.now() + 1000 + (gen += 7),
  vcenters: [{ id: 'vc-a', name: 'vcenter-a', status: 'ok' }, { id: 'vc-b', name: 'vcenter-b', status: 'ok' }], hosts: [], vms: [] });
const SRV = (id, name, tag, vc) => ({ id, name, host: `https://192.0.2.${10 + Number(id.replace(/\D/g, '') || 0)}`, username: 'root', password: 'x', serviceTag: tag, vcenterId: vc });
function reset() {
  bs._resetForTest(); sm._resetForTest();
  for (const f of fs.readdirSync(tmp)) fs.rmSync(path.join(tmp, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(tmp, 'service-map.json'), JSON.stringify({ rev: 0, globals: [], settings: { tagCategory: '' }, corps: {} }));
  fs.writeFileSync(path.join(tmp, 'service-map-pins.json'), JSON.stringify({ rev: 0, pins: {} }));
  registry.importServers([SRV('s1', 'kr-app-01', 'TAG1', 'vc-a'), SRV('s2', 'kr-app-02', 'TAG2', 'vc-a'), SRV('s3', 'pl-app-01', 'TAG3', 'vc-b')], 'replace');
}
const withSnap = async (fn) => { const prev = store.snapshot; try { store.snapshot = snapOf(); return await fn(); } finally { store.snapshot = prev; } };
const op = (body, user) => call('POST /tools/bm-folders/op', { body, user });
const foldersOf = (vc) => [...(bs.peekMain().corps[vc]?.folders || [])].sort();

test('새 폴더 수 = 실제로 생긴 폴더(조상 포함) — 법인마다 이미 있는 조상은 세지 않는다', async () => {
  reset();
  await withSnap(async () => {
    assert.equal((await op({ op: 'folder.add', corp: 'vc-b', path: 'APP' })).statusCode, 200);
    const r = await op({ op: 'assign', path: 'APP\\Web', keys: ['st:tag1', 'st:tag2', 'st:tag3'] });
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    assert.equal(r.body.result.added, 3);
    assert.deepEqual(foldersOf('vc-a'), ['APP', 'APP\\Web']);
    assert.deepEqual(foldersOf('vc-b'), ['APP', 'APP\\Web']);
    // vc-a: APP · APP\Web(2) + vc-b: APP\Web(1 — APP 은 이미 있었다)
    assert.equal(r.body.result.newFolders, 3, '응답이 센 새 폴더 수가 실제로 생긴 폴더 수와 같다');
  });
});

test('이미 있는 폴더 · 이미 있는 경로의 아래 단계만 새로 — 0 과 1', async () => {
  reset();
  await withSnap(async () => {
    await op({ op: 'folder.add', corp: 'vc-a', path: 'DB\\Oracle' });
    const r0 = await op({ op: 'assign', path: 'DB\\Oracle', keys: ['st:tag1'] });
    assert.equal(r0.body.result.newFolders, 0);
    const r1 = await op({ op: 'assign', path: 'DB\\Oracle\\RAC', keys: ['st:tag2'] });
    assert.equal(r1.body.result.newFolders, 1);
    assert.deepEqual(foldersOf('vc-a'), ['DB', 'DB\\Oracle', 'DB\\Oracle\\RAC']);
  });
});
