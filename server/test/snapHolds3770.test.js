/**
 * snapHolds3770.test.js — v3.77.0 스냅샷 보류 결정 1 · 2 · 3(사용자 '결정 1 2 3 권장안대로 구현해줘' · 반증 r3350 이 남긴 결정).
 *   ① 결정 1 — 여러 건 풀기: 키마다 본 판(at) 필수 · 그 사이 다른 관리자가 바꾼 보류가 하나라도 있으면 409 'hold-changed' 이고 아무것도 풀지 않는다
 *   ② 결정 1 — 한 건(PUT): expect = { held, at } 이 있으면 판을 본다(걸기 · 연장 · 풀기) · 없으면 예전 그대로 · 모양 400 은 범위 판정(404 · 403) 뒤
 *   ③ 결정 2 — 여러 건 풀기 감사는 건마다 한 줄 · 한 번에 쓴다(append 한 번) · 줄 수 상한 정리는 줄 수만큼 센다
 *   ④ 결정 3 — 스냅샷 목록의 줄마다 writable(쓰기 범위) · 보류 판(hold.at) · 응답 캐시가 쓰기 범위가 다른 계정끼리 섞이지 않는다
 * 실제 api 라우터를 index.js 순서(queryNormalizer → express.json → 사용자 → 라우터)로 띄운다(로그인 켠 채 — 역할 · 범위 판정이 돈다).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'snapholds3770-'));
Object.assign(process.env, { CONFIG_DIR: DIR, DB_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'mock', API_RATE_DISABLED: 'true', SNAPHIST_DB_PATH: path.join(DIR, 'snap-history.db'),
  AUDIT_MAX: '50' });   // ③ 정리(줄 수 상한)가 여러 줄 쓰기에서도 도는지 본다
delete process.env.CENTRAL_URL;

const DAY = 86_400_000;
const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000;   // 정시 경계(docs/rules/common.md)
fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc-1', name: 'Seoul', host: '127.0.0.1' }, { id: 'vc-2', name: 'Warsaw', host: '127.0.0.1' }] }));

const express = (await import('express')).default;
const { queryNormalizer } = await import('../src/util/queryNormalize.js');
const { store } = await import('../src/store.js');
const { setHold, loadHolds, HOLDS_FILE_NAME, _resetHoldsForTest } = await import('../src/vmhygiene/holds.js');
const { listAudit, logAuditMany } = await import('../src/audit.js');

store.snapshot = {
  generatedAt: new Date(NOW).toISOString(), source: 'mock',
  vcenters: [{ id: 'vc-1', name: 'Seoul', status: 'connected' }, { id: 'vc-2', name: 'Warsaw', status: 'connected' }],
  hosts: [], datastores: [], alarms: [], networks: [],
  vms: [
    { id: 'vc-1:a', vcenterId: 'vc-1', name: 'erp-app-02', snapshotCount: 2, snapshotSizeGB: 10, snapshotOldestTs: NOW - 10 * DAY },
    { id: 'vc-1:b', vcenterId: 'vc-1', name: 'db-ap-0133', snapshotCount: 1, snapshotSizeGB: 1, snapshotOldestTs: NOW - 2 * DAY },
    { id: 'vc-2:c', vcenterId: 'vc-2', name: 'web-eu-0205', snapshotCount: 1, snapshotSizeGB: 2, snapshotOldestTs: NOW - DAY },
  ],
};
const USERS = {
  fadm: { username: 'fadm', role: 'admin' },
  kim: { username: 'kim', role: 'admin' },                                                                     // 다른 관리자(그 사이 바꾸는 쪽)
  sadm: { username: 'sadm', role: 'admin', scope: { vcenters: ['vc-1'] } },
  rw2: { username: 'rw2', role: 'admin', scope: { vcenters: ['vc-1', 'vc-2'] } },                              // 조회 = 쓰기 = vc-1 · vc-2
  wadm: { username: 'wadm', role: 'admin', scope: { vcenters: ['vc-1', 'vc-2'], writeVcenters: ['vc-1'] } },   // 조회는 rw2 와 같고 vc-2 는 쓰기 밖
};
const { api } = await import('../src/routes/api.js');
const app = express();
app.use(queryNormalizer());
app.use(express.json());
app.use((req, _res, next) => { if (req.headers['x-u']) req.user = USERS[req.headers['x-u']] || null; next(); });
app.use('/api', api);
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => res.status(Number(err?.status) || 500).json({ ok: false, error: 'internal error' }));
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const PORT = srv.address().port;
test.after(() => { srv.close(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

function send(user, method, url, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: PORT, path: url, method, headers: { 'x-u': user, ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => { t += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(t); } catch { /* */ } resolve({ status: res.statusCode, body: j }); });
    });
    req.setTimeout(20_000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data); req.end();
  });
}
function reset(seed = []) {
  try { fs.rmSync(path.join(DIR, HOLDS_FILE_NAME)); } catch { /* 없음 */ }
  _resetHoldsForTest();
  for (const [vcenterId, vmId, vmName, at] of seed) assert.equal(setHold({ vcenterId, vmId, vmName, days: 30, reason: `사유 ${vmName}` }, 'kim', at).ok, true);
}
const atOf = (vmId) => loadHolds().holds.find((h) => h.vmId === vmId)?.at ?? undefined;
const URL_REL = '/api/tools/snapshots/holds/release';
const URL_SET = '/api/tools/snapshots/holds';

test('① 결정 1 — 여러 건 풀기: 판 필수 · 그 사이 바뀐 보류가 하나라도 있으면 409 · 아무것도 풀지 않는다', async () => {
  reset([['vc-1', 'vc-1:a', 'erp-app-02', NOW - 3 * DAY], ['vc-1', 'vc-1:b', 'db-ap-0133', NOW - 2 * DAY]]);
  const list = (await send('fadm', 'GET', URL_SET)).body.holds;
  const seen = Object.fromEntries(list.map((h) => [h.vmId, h.at]));
  assert.equal(seen['vc-1:a'], NOW - 3 * DAY, '목록이 판(at)을 싣는다');
  // 그 사이 다른 관리자가 a 를 연장(판이 바뀐다)
  assert.equal((await send('kim', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 60, reason: '연장' })).status, 200);
  assert.notEqual(atOf('vc-1:a'), seen['vc-1:a']);
  const keys = list.map((h) => ({ vcenterId: h.vcenterId, vmId: h.vmId, at: h.at }));
  const r = await send('fadm', 'POST', URL_REL, { keys });
  assert.equal(r.status, 409); assert.equal(r.body.code, 'hold-changed'); assert.equal(r.body.changed, 1);
  assert.match(r.body.reason, /다른 관리자가 이 보류를 바꿨습니다|다른 관리자가 바꾼 보류가/);
  assert.equal(loadHolds().holds.length, 2, '하나라도 바뀌었으면 아무것도 풀지 않는다');
  // 새로 받은 판이면 푼다
  const fresh = (await send('fadm', 'GET', URL_SET)).body.holds.map((h) => ({ vcenterId: h.vcenterId, vmId: h.vmId, at: h.at }));
  const ok = await send('fadm', 'POST', URL_REL, { keys: fresh });
  assert.equal(ok.status, 200); assert.equal(ok.body.released, 2); assert.equal(loadHolds().holds.length, 0);
  // 다시 걸린(풀린 뒤 새로 건) 보류도 판이 달라 409
  reset([['vc-1', 'vc-1:a', 'erp-app-02', NOW - 3 * DAY]]);
  const old = { vcenterId: 'vc-1', vmId: 'vc-1:a', at: NOW - 3 * DAY };
  assert.equal((await send('kim', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 0 })).status, 200);
  assert.equal((await send('kim', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 10, reason: '다시' })).status, 200);
  assert.equal((await send('fadm', 'POST', URL_REL, { keys: [old] })).status, 409, '풀었다가 다시 건 보류는 다른 판이다');
  assert.equal(loadHolds().holds.length, 1);
});

test('① 결정 1 — 키 모양: 판이 없거나 · 수가 아니거나 · 같은 보류가 다른 판으로 두 번이면 400', async () => {
  reset([['vc-1', 'vc-1:a', 'erp-app-02', NOW - 3 * DAY]]);
  for (const k of [{ vcenterId: 'vc-1', vmId: 'vc-1:a' }, { vcenterId: 'vc-1', vmId: 'vc-1:a', at: String(NOW - 3 * DAY) }, { vcenterId: 'vc-1', vmId: 'vc-1:a', at: { n: 1 } }]) {
    const r = await send('fadm', 'POST', URL_REL, { keys: [k] });
    assert.equal(r.status, 400, JSON.stringify(k)); assert.equal(r.body.field, 'keys');
  }
  const dup = await send('fadm', 'POST', URL_REL, { keys: [{ vcenterId: 'vc-1', vmId: 'vc-1:a', at: NOW - 3 * DAY }, { vcenterId: 'vc-1', vmId: 'vc-1:a', at: NOW }] });
  assert.equal(dup.status, 400, '같은 보류가 다른 판으로 두 번');
  assert.equal(loadHolds().holds.length, 1);
  const same = await send('fadm', 'POST', URL_REL, { keys: [{ vcenterId: 'vc-1', vmId: 'vc-1:a', at: NOW - 3 * DAY }, { vcenterId: 'vc-1', vmId: 'vc-1:a', at: NOW - 3 * DAY }] });
  assert.equal(same.status, 200); assert.equal(same.body.released, 1, '같은 판 두 번은 한 번으로');
  // 판이 없는 옛 보류(at null)는 null 로 푼다
  reset();
  fs.writeFileSync(path.join(DIR, HOLDS_FILE_NAME), JSON.stringify({ holds: [{ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', until: NOW + 5 * DAY, reason: '옛 보류' }] }));
  _resetHoldsForTest();
  assert.equal((await send('fadm', 'POST', URL_REL, { keys: [{ vcenterId: 'vc-1', vmId: 'vc-1:a', at: NOW }] })).status, 409, '옛 보류에 수를 보내면 다른 판');
  assert.equal((await send('fadm', 'POST', URL_REL, { keys: [{ vcenterId: 'vc-1', vmId: 'vc-1:a', at: null }] })).status, 200);
});

test('① 결정 1 — 404 · 403 이 409 보다 먼저(존재 은닉 · 권한 판정이 앞)', async () => {
  reset([['vc-1', 'vc-1:a', 'erp-app-02', NOW - 3 * DAY], ['vc-2', 'vc-2:c', 'web-eu-0205', NOW - 3 * DAY]]);
  const stale = NOW - 99 * DAY;   // 일부러 틀린 판
  assert.equal((await send('sadm', 'POST', URL_REL, { keys: [{ vcenterId: 'vc-2', vmId: 'vc-2:c', at: stale }] })).status, 404, '조회 밖은 판이 틀려도 404');
  assert.equal((await send('wadm', 'POST', URL_REL, { keys: [{ vcenterId: 'vc-2', vmId: 'vc-2:c', at: stale }] })).status, 403, '쓰기 밖은 판이 틀려도 403');
  assert.equal(loadHolds().holds.length, 2);
});

test('② 결정 1 — 한 건(PUT): expect 가 있으면 판을 본다 · 없으면 예전 그대로 · 모양 400 은 범위 판정 뒤', async () => {
  reset();
  // 보류 없는 VM 에 걸기 — 연 때 '없음' 을 봤다
  assert.equal((await send('fadm', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 30, reason: 'x', expect: { held: false, at: null } })).status, 200);
  const at1 = atOf('vc-1:a');
  // 같은 창(‘없음’ 을 본 창)으로 다시 걸면 — 그 사이 걸렸으니 409
  const r = await send('kim', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 10, reason: 'y', expect: { held: false, at: null } });
  assert.equal(r.status, 409); assert.equal(r.body.code, 'hold-changed');
  assert.equal(atOf('vc-1:a'), at1, '거절된 요청은 아무것도 바꾸지 않는다');
  // 판이 다르면 연장 · 풀기도 409 · 맞으면 된다
  assert.equal((await send('kim', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 0, expect: { held: true, at: at1 - 1 } })).status, 409);
  assert.equal((await send('kim', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 60, reason: '연장', expect: { held: true, at: at1 } })).status, 200);
  // 풀린 보류를 ‘있음’ 으로 보고 풀면 409(사라진 VM 의 풀기 길도 같다)
  reset([['vc-1', 'vc-1:gone', 'tmp-restore-eu-07', NOW - DAY]]);
  assert.equal((await send('fadm', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:gone', days: 0, expect: { held: true, at: NOW - 2 * DAY } })).status, 409);
  assert.equal((await send('fadm', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:gone', days: 0, expect: { held: true, at: NOW - DAY } })).status, 200);
  // 연 창이 ‘있음’ 을 봤는데 그 사이 풀렸으면(VM 은 그대로) 연장이 보류를 되살리지 않는다 — 409
  assert.equal((await send('fadm', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:b', days: 30, reason: '연장', expect: { held: true, at: NOW - 5 * DAY } })).status, 409);
  assert.equal(atOf('vc-1:b'), undefined, '풀린 보류를 되살리지 않았다');
  // expect 가 없으면 예전 그대로(외부 호출 호환)
  assert.equal((await send('fadm', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:b', days: 7, reason: 'z' })).status, 200);
  // 모양 — 범위 판정 뒤(조회 밖은 404 · 쓰기 밖은 403 · 그다음 400)
  for (const expect of [null, [], { held: 'yes', at: null }, { held: true, at: '1' }, { held: true }]) {
    const b = await send('fadm', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:b', days: 7, reason: 'z', expect });
    assert.equal(b.status, 400, JSON.stringify(expect)); assert.equal(b.body.field, 'expect');
  }
  assert.equal((await send('sadm', 'PUT', URL_SET, { vcenterId: 'vc-2', vmId: 'vc-2:c', days: 7, reason: 'z', expect: 'bad' })).status, 404, '조회 밖이면 모양보다 404 가 먼저');
  assert.equal((await send('wadm', 'PUT', URL_SET, { vcenterId: 'vc-2', vmId: 'vc-2:c', days: 7, reason: 'z', expect: 'bad' })).status, 403, '쓰기 밖이면 모양보다 403 이 먼저');
});

test('③ 결정 2 — 여러 건 풀기 감사: 건마다 한 줄 · append 한 번 · 정리는 줄 수만큼 센다', async () => {
  reset();
  const N = 30;
  for (let i = 0; i < N; i += 1) setHold({ vcenterId: 'vc-1', vmId: `vc-1:m${i}`, vmName: `m${i}`, days: 30, reason: `r${i}` }, 'kim', NOW - DAY);
  const keys = loadHolds().holds.map((h) => ({ vcenterId: h.vcenterId, vmId: h.vmId, at: h.at }));
  const auditFile = path.join(DIR, 'audit.ndjson');
  const orig = fs.appendFileSync; let appends = 0;
  fs.appendFileSync = function patched(f) { if (f === auditFile) appends += 1; return orig.apply(this, arguments); };
  let r;
  try { r = await send('fadm', 'POST', URL_REL, { keys }); } finally { fs.appendFileSync = orig; }
  assert.equal(r.status, 200); assert.equal(r.body.released, N);
  assert.equal(appends, 1, `${N}건이어도 감사 파일 쓰기는 한 번`);
  const lines = listAudit({ limit: 500 }).items.filter((e) => e.action === 'snapshot.hold' && e.detail.startsWith(`보류 풀기(여러 건 ${N}건`));
  assert.equal(lines.length, N, '건마다 한 줄');
  assert.deepEqual(new Set(lines.map((e) => e.target)), new Set(Array.from({ length: N }, (_, i) => `vc-1/m${i}`)));
  // 줄 수 상한(AUDIT_MAX=50) — 정리는 500줄 쓸 때마다 돈다. 여러 줄 쓰기도 **줄 수만큼** 센다: 한 번에 520줄을 쓰면 정리가 돌아 50줄 이하로
  //   (호출 수로 세면 한 번 +1 이라 정리가 돌지 않고 파일이 상한을 넘겨 자란다)
  logAuditMany(Array.from({ length: 520 }, (_, i) => ({ user: 't', action: 'test.many', target: `x${i}` })));
  const total = fs.readFileSync(auditFile, 'utf8').split('\n').filter(Boolean).length;
  assert.ok(total <= 50, `정리가 돌았다(남은 줄 ${total})`);
  // 옵션 객체가 아닌 것 · 요청 객체(오용)는 건너뛴다
  const before = fs.readFileSync(auditFile, 'utf8').split('\n').filter(Boolean).length;
  logAuditMany([null, 'x', { headers: {}, method: 'POST' }]);
  logAuditMany('not-array');
  assert.equal(fs.readFileSync(auditFile, 'utf8').split('\n').filter(Boolean).length, before);
});

test('④ 결정 3 — 스냅샷 목록: 줄마다 writable · 보류 판 · 쓰기 범위가 다른 계정끼리 캐시가 섞이지 않는다', async () => {
  reset([['vc-1', 'vc-1:a', 'erp-app-02', NOW - 3 * DAY]]);
  const a = await send('rw2', 'GET', '/api/tools/snapshots');   // 먼저 — 조회 범위가 같은 wadm 이 이 캐시를 받으면 안 된다
  assert.equal(a.status, 200);
  assert.ok(a.body.items.every((x) => x.writable === true), 'rw2 는 전부 쓸 수 있다');
  const w = await send('wadm', 'GET', '/api/tools/snapshots');
  const wv = Object.fromEntries(w.body.items.map((x) => [x.id, x.writable]));
  assert.equal(wv['vc-1:a'], true); assert.equal(wv['vc-2:c'], false, '쓰기 범위 밖 줄은 writable:false(캐시가 rw2 판을 주지 않는다)');
  const held = w.body.items.find((x) => x.id === 'vc-1:a');
  assert.equal(held.hold.at, NOW - 3 * DAY, '보류 판을 싣는다(바꿀 때 전제로 보낸다)');
  assert.equal('by' in held.hold, false, '건 계정은 싣지 않는다(예전 그대로)');
  const f = await send('fadm', 'GET', '/api/tools/snapshots');
  assert.ok(f.body.items.every((x) => x.writable === true), '전체 범위는 전부');
});
