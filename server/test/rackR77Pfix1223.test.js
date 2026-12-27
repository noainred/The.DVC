// 랙 실장도 77회차 — 주기 읽기가 목록을 뜬 뒤, 그 서버의 차례가 오기 전에 등록의 주소가 바뀌었다: 옛 주소의 장비에서 읽은 인벤토리(서비스 태그)를 새 주소의 등록에 붙이지 않는다.
//   ‘지금 어느 장비인가’ 를 그 태그로 답하므로(idrac/deviceTag.js) 앞 장비의 비밀번호가 새 장비로 갈 수 있는 자리다. 동시에 읽는 수를 1로 두어 순서를 고정한다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r77p-')); Object.assign(process.env, { CONFIG_DIR: tmp, DATA_SOURCE: 'live', SSRF_ALLOW_LOOPBACK: 'true', IDRAC_POLL_CONCURRENCY: '1' });
const open = []; after(() => { for (const s of open) s.close(); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
let first = null; const hit = {};
const device = async (name, tag) => {
  const s = http.createServer((q, r) => {
    hit[name] = (hit[name] || 0) + 1; if (first && name === 'A') { const f = first; first = null; f(); }
    const u = q.url.replace(/\/$/, ''); r.setHeader('content-type', 'application/json');
    const body = u === '/redfish/v1/Systems' ? { Members: [{ '@odata.id': '/redfish/v1/Systems/1' }] } : u === '/redfish/v1/Systems/1' || u === '/redfish/v1/Systems/System.Embedded.1' ? { SKU: tag, SerialNumber: tag, Model: 'R', Manufacturer: 'Dell Inc.', PowerState: 'On' } : null;
    if (body) r.end(JSON.stringify(body)); else { r.statusCode = 404; r.end('{}'); }
  });
  await new Promise((k) => { s.listen(0, '127.0.0.1', k); }); open.push(s); return `http://127.0.0.1:${s.address().port}`;
};
const [A, B, C] = [await device('A', 'TAGAAA1'), await device('B', 'TAGBBB2'), await device('C', 'TAGCCC3')];
const REG = await import('../src/idrac/registry.js'); const INV = await import('../src/idrac/invCache.js'); const POLL = await import('../src/idrac/poller.js'); const { idracClaim } = await import('../src/idrac/deviceTag.js');
for (const [id, host] of [['a', A], ['b', B]]) assert.equal(REG.addServer({ id, name: id, host, username: 'u', password: 'p' }).ok, true);
const entry = (id) => REG.loadRegistry().find((e) => e.id === id); const tagIn = (id) => INV.getInventory(id)?.system?.serviceTag || '';

test('주기 읽기 도중 주소를 고친 등록 — 옛 주소에서 읽은 태그를 붙이지 않고, 다음 주기에 새 주소의 장비를 읽는다', { timeout: 60_000 }, async () => {
  first = () => { assert.equal(REG.updateServer('b', { host: C, password: 'p2' }).ok, true); };
  await POLL.pollNow(); assert.equal(entry('b').host, C); assert.ok(hit.B > 0, '전제: 이 주기는 옛 주소를 읽었다'); assert.equal(hit.C || 0, 0);
  assert.equal(tagIn('a'), 'TAGAAA1', '주소가 그대로인 등록은 읽은 것을 쓴다'); assert.equal(tagIn('b'), '', '옛 주소의 장비가 말한 태그가 새 주소의 등록에 붙었다'); assert.notEqual(idracClaim(entry('b')).tag, 'tagbbb2');
  await POLL.pollNow(); assert.ok(hit.C > 0); assert.equal(tagIn('b'), 'TAGCCC3'); assert.equal(idracClaim(entry('b')).tag, 'tagccc3');
});
