// 랙 실장도 — 2026-12-22 70회차 R70L-5 의 라우트 쪽(엣지 포탈의 '중앙이 보낸 서버 등록' 응답) — 엣지로 도는 포탈(CENTRAL_URL)이라 따로 둔다.
//   인출 자체가 실패하면(통신 · 수집 법인 없음) 상태 파일에는 앞 판의 수만 있어, 화면이 방금 성공한 것처럼 보였다 · 거부한 행 · 남은 등록은 조회 범위만.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr70e-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; process.env.AUTH_ENABLED = 'true'; process.env.CENTRAL_URL = 'https://central.invalid'; process.env.CENTRAL_TOKEN = 'x'.repeat(32);
const REGISTRY = [{ id: 'vcE', name: 'KR-EDGE', host: 'e.invalid' }, { id: 'vcF', name: 'KR-EDGE2', host: 'f.invalid' }];
fs.writeFileSync(path.join(tmp, 'vcenters.json'), JSON.stringify({ vcenters: REGISTRY }));
const VAULT = await import(`${S}/security/secretVault.js`); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const { store } = await import(`${S}/store.js`); store.snapshot = { ...store.get(), vcenters: REGISTRY.map((v) => ({ id: v.id, name: v.name })) };
const PULL = await import(`${S}/agent/bmOnboardPull.js`);
const BM = await import(`${S}/bmstor/registry.js`);
const { registerBmOnboard } = await import(`${S}/routes/api/bmOnboard.js`);
const express = (await import('express')).default;
const USERS = { full: { username: 'full', role: 'admin', scope: null }, eadm: { username: 'eadm', role: 'admin', scope: { vcenters: ['vcE'] } } };
const app = express(); app.use(express.json()); const api = express.Router(); registerBmOnboard(api, { edgeOfFactory: async () => () => null });
app.use((req, _r, next) => { req.user = USERS[req.headers['x-u']] || null; next(); }); app.use('/api', api);
const srv = http.createServer(app); const port = await new Promise((r) => { srv.listen(0, '127.0.0.1', () => r(srv.address().port)); });
after(() => { srv.close(); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const received = async (u) => { const j = await (await fetch(`http://127.0.0.1:${port}/api/tools/bm-usage/onboard/edge-rows`, { headers: { 'x-u': u } })).json(); assert.equal(j.edge, true); return j.received; };

test('엣지 화면 응답 — 인출 실패를 말하고(앞 판의 수 · 시각은 그대로) · 다시 되면 지운다 · 거부한 행과 남은 등록은 조회 범위만', async () => {
  const ids = {}; for (const [n, vc] of [['e1', 'vcE'], ['f1', 'vcF'], ['z1', '']]) { assert.equal(BM.saveBmServer({ name: n, host: `10.95.1.${n.charCodeAt(0)}`, username: 'm', password: 'P', mounts: ['/'], vcenterId: vc }).ok, true); ids[n] = BM.listBmServersRaw().find((x) => x.name === n).id; }
  const at = Date.now() - 3_600_000;
  fs.writeFileSync(path.join(tmp, 'bm-onboard-applied.json'), JSON.stringify({ sig: 'S1', at, created: {}, result: { applied: 3, rejected: 2, removed: 0, at }, rejects: [{ name: 'r1', corp: 'vcE', code: 'dup-os' }, { name: 'r2', corp: 'vcF', code: 'dup-os' }, { name: 'r3', corp: '', code: 'dup-os' }],
    stuck: Object.values(ids).map((id) => ({ part: 'os', id, since: Date.now() - 1000 })) }));
  const names = (r) => [r.rejects.map((x) => x.name), r.left.map((x) => x.name)];
  let r = await received('full'); assert.deepEqual([r.at, r.applied, r.rejected, r.error], [at, 3, 2, undefined]); assert.deepEqual(names(r), [['r1', 'r2', 'r3'], ['e1', 'f1', 'z1']]);
  assert.deepEqual(names(await received('eadm')), [['r1'], ['e1']], '다른 법인 · 귀속 없는 이름은 범위 계정에 보이지 않는다');
  const p = await PULL.pullBmOnboardNow({ fetchImpl: async () => { throw new Error('connect ETIMEDOUT'); } }); assert.equal(p.ok, false);
  r = await received('full'); assert.match(r.error, /ETIMEDOUT/); assert.ok(r.failedAt > at); assert.deepEqual([r.at, r.applied], [at, 3], '끝까지 적용한 판의 수와 시각은 그대로');
  const okBody = { ok: true, distribute: true, rows: [], sig: 'a'.repeat(32), pending: [] };
  const q = await PULL.pullBmOnboardNow({ fetchImpl: async () => new Response(JSON.stringify(okBody), { status: 200, headers: { 'content-type': 'application/json' } }), apply: async () => ({ ok: true, skipped: true }) }); assert.equal(q.ok, true, JSON.stringify(q)); assert.equal(q.error, undefined);
  assert.equal((await received('full')).error, undefined);
});
