/**
 * publicApiWrite.test.js — 공개 API 쓰기(시안 docs/design/public-api-write/ — 사용자 컨펌 '권장안대로 구현')의 문 · 중복 방지 · 승인 · 복원 규칙.
 * 소스 대조가 아니라 **실제 라우터를 띄워** 상태 코드와 남은 상태로 본다(publicApi2562 와 같은 까닭). 데이터는 mock.
 */
import './_isolateConfig.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'false';
const express = (await import('express')).default;
const { config } = await import('../src/config.js');
const { store } = await import('../src/store.js');
const v1 = (await import('../src/routes/publicApi.js')).default;
const { adminRouter } = await import('../src/routes/admin.js');
const K = await import('../src/publicapi/keys.js');
const { ACTIONS, ACTION_KEYS } = await import('../src/publicapi/allowlist.js');
const D = await import('../src/publicapi/actionDb.js');
const R = await import('../src/publicapi/actionRun.js');
const gates = await import('../src/routes/publicApiActions.js');
const mutes = await import('../src/alarm-mutes.js');
const breg = await import('../src/bareos/registry.js');
const { createBackupTarget } = await import('../src/bareos/service.js');
const locks = await import('../src/bareos/jobLocks.js');
const { saveJob, getJob: getClone, recordRun } = await import('../src/vmclone/store.js');
const disp = await import('../src/vmclone/dispatch.js');
const { runnerStatus } = await import('../src/vmclone/runner.js');
const { queryNormalizer } = await import('../src/util/queryNormalize.js');
const issuesStore = await import('../src/issues/store.js');
const { reconcileApiKeysText } = await import('../src/backup/stagedRestore.js');

const DAY = 86_400_000;
let srv; let base; let vc; let bjob; let cjob; let admin = { username: 'kim', role: 'admin' };
let n = 0;
const idem = () => `test-key-${++n}`;

before(async () => {
  await store.refresh({ force: true });
  const snap = store.get();
  vc = snap.vcenters.map((v) => v.id);
  const vm = snap.vms.find((v) => v.vcenterId === vc[0] && !v.template);
  bjob = await createBackupTarget({ vcenterId: vc[0], vmId: vm.id, by: 't', demo: true });
  cjob = saveJob({ vcenterId: vc[0], vmId: vm.id, vmName: vm.name, dest: { type: 'nfs', mountId: 'm1' }, schedule: { mode: 'manual' }, keep: 1, enabled: true });
  await (await import('../src/bareos/poller.js')).pollOnce({ trigger: 'timer' });   // 대조한 적이 없으면 사전 점검이 '도는지 확인 못 함' 이라고 말한다
  const app = express();
  app.use(queryNormalizer());   // index.js 와 같은 순서 — 정규화가 없으면 ?dryRun[a]=1 결함이 보이지 않는다
  app.use(express.json());
  app.use('/api/v1', v1);
  app.use('/api/admin', (q, _r, next) => { q.user = admin; next(); }, adminRouter);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => { srv?.close(); D._closeActionDbForTest(); });
beforeEach(() => { gates._resetActionGatesForTest(); R._resetPingGapForTest(); admin = { username: 'kim', role: 'admin' }; });

const issue = (o = {}) => {
  const r = K.issueApiKey({ name: '그룹 통합', groups: [], vcenters: [], expiresAt: Date.now() + 30 * DAY, writeActions: ACTION_KEYS, writeVcenters: vc.slice(0, 2), sourceIps: ['127.0.0.1'], writeRpm: 60, ...o }, 't');
  assert.ok(r.key, `발급 실패: ${r.issues.join(' / ')}`);
  return r;
};
const call = async (k, method, p, body, headers = {}) => {
  const res = await fetch(`${base}/api/v1${p}`, { method, headers: { 'X-Api-Key': k.plaintext, 'Content-Type': 'application/json', ...(method === 'GET' ? {} : { 'Idempotency-Key': idem() }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: await res.json(), headers: res.headers };
};
const adm = async (method, p, body) => { const res = await fetch(`${base}/api/admin${p}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: res.status, body: await res.json() }; };
const mute = (o = {}) => ({ vcenterId: vc[0], entityType: 'host', message: 'Host memory usage 97%', days: 3, ...o });
const settle = async (ok, ms = 8000) => { const t = Date.now(); while (!(await ok())) { if (Date.now() - t > ms) return false; await new Promise((z) => setTimeout(z, 50)); } return true; };
const approveNow = async (id) => adm('POST', `/api-keys/requests/${id}/approve`, { precheckAt: (await inbox()).pending.find((x) => x.id === id).precheckAt });
const inbox = async () => (await adm('GET', '/api-keys/requests')).body;
const clearPending = async () => { const db = await D.actionDb(); db.run("DELETE FROM requests"); };

test('쓰기 경로는 카탈로그에 선언된 여섯뿐이다 — 라우터에 등록된 비조회 경로와 1:1', () => {
  const got = v1.stack.filter((l) => l.route).flatMap((l) => Object.keys(l.route.methods).filter((m) => m !== 'get' && m !== 'head').map((m) => `${m.toUpperCase()} ${l.route.path}`)).sort();
  assert.deepEqual(got, ACTIONS.map((a) => `${a.method} ${a.path.replace(/\{(\w+)\}/g, ':$1')}`).sort());
  assert.deepEqual(v1.stack.filter((l) => l.route).flatMap((l) => l.route.stack.filter((h) => !['get', 'head'].includes(h.method)).map((h) => [h.handle.gate?.action, `${h.method.toUpperCase()} ${l.route.path}`])).sort(), ACTIONS.map((a) => [a.key, `${a.method} ${a.path.replace(/\{(\w+)\}/g, ':$1')}`]).sort(), '경로에 다른 동작의 문이 걸렸습니다');
  assert.deepEqual(ACTIONS.map((a) => [a.key, a.mode]), [['alarm-mutes', 'now'], ['alarm-unmute', 'now'], ['issues', 'now'], ['ping-check', 'now'], ['backup-run', 'approval'], ['clone-run', 'approval']]);
});

test('키 저장 규칙 — 만료(필수 · 90일) · 출처 IP(필수 · /8 이상) · 쓰기 범위 ⊆ 조회 범위 · 상한 60 · 전 법인 동작은 전체 키만', () => {
  const now = Date.now();
  const tryKey = (o) => K.issueApiKey({ name: 'x', vcenters: [], expiresAt: now + 30 * DAY, writeActions: ['issues'], writeVcenters: [vc[0]], sourceIps: '10.0.0.0/8', ...o }, '', { dryRun: true });
  assert.equal(tryKey({}).ok, true);
  assert.match(tryKey({ expiresAt: null }).issues[0], /만료일이 필수/);
  assert.match(tryKey({ expiresAt: now + 92 * DAY }).issues[0], /90일까지/);
  assert.equal(tryKey({ expiresAt: now + 89 * DAY }).ok, true);
  assert.match(tryKey({ sourceIps: '' }).issues[0], /출처 IP 가 필수/);
  for (const bad of ['0.0.0.0/0', '10.0.0.0/7', '10.1', 'host.example', '010.0.0.1', '::1', '10.0.0.1/33', '10.0.0.1/8/8']) assert.match(tryKey({ sourceIps: bad }).issues[0], /읽지 못했습니다/, bad);
  assert.match(tryKey({ vcenters: [vc[1]] }).issues[0], /조회 범위 안에서만/);
  assert.match(tryKey({ writeRpm: 61 }).issues[0], /1~60/);
  assert.match(tryKey({ writeActions: ['restore'] }).issues[0], /모르는 쓰기 동작/);
  assert.match(tryKey({ vcenters: [vc[0]], writeActions: ['ping-check'] }).issues[0], /조회 범위가 전체/);
  const k = issue({ sourceIps: '10.20.30.5/24, 10.1.1.1' }).key;
  assert.deepEqual(k.sourceIps, ['10.20.30.0/24', '10.1.1.1']);
  // 쓰기를 고르지 않으면 나머지 쓰기 칸도 비고, 만료는 예전처럼 선택이다
  const ro = K.issueApiKey({ name: 'ro', groups: ['faults'], writeVcenters: [vc[0]], sourceIps: '10.0.0.1' }).key;
  assert.deepEqual([ro.writeActions, ro.writeVcenters, ro.sourceIps, ro.expiresAt], [[], [], [], null]);
});

test('늘리는 저장 판정 — 동작 · 범위 · 출처 · 만료 · 상한 · 조회를 전체로 넓힘은 늘림, 줄이기 · 끄기 · 이름은 아니다', () => {
  const p = { writeActions: ['issues'], writeVcenters: ['a', 'b'], writeRpm: 10, sourceIps: ['10.0.0.0/24'], expiresAt: 1000, vcenters: ['a', 'b'] };
  const g = (o) => K.writeGrowth(p, { ...p, ...o });
  assert.deepEqual(g({}), []);
  assert.deepEqual(g({ name: '새 이름', writeVcenters: ['a'], writeRpm: 5, expiresAt: 900, sourceIps: ['10.0.0.7'] }), []);
  assert.deepEqual(g({ writeActions: [] }), []);
  assert.deepEqual(g({ writeActions: ['issues', 'backup-run'] }), ['동작']);
  assert.deepEqual(g({ writeVcenters: ['a', 'c'] }), ['쓰기 범위']);
  assert.deepEqual(g({ vcenters: [] }), ['전 법인 규칙(조회 범위를 전체로)']);
  assert.deepEqual(g({ writeRpm: 11 }), ['쓰기 분당 상한']);
  assert.deepEqual(g({ sourceIps: ['10.0.0.0/23'] }), ['출처 IP']);
  assert.deepEqual(g({ sourceIps: ['10.0.1.0/24'] }), ['출처 IP']);
  assert.deepEqual(g({ expiresAt: 1001 }), ['만료일']);
  assert.deepEqual(K.writeGrowth({ writeActions: [] }, p), ['쓰기 켜기']);
  assert.deepEqual(K.writeGrowth({ ...p, expiresAt: null }, p), ['쓰기 켜기'], '만료 없던(아무것도 못 쓰던) 쓰기 키에 만료를 넣는 저장도 켜기다');
});

test('문의 순서와 코드 — 출처 → 동작 → 본문 → 범위(404 → 403) → 중복 방지', async () => {
  const k = issue();
  const code = async (key, p, b, h) => { const r = await call(key, 'POST', p, b, h); return `${r.status} ${r.body.code || 'ok'}`; };
  const far = issue({ sourceIps: '10.0.0.0/8' });
  assert.equal(await code(far, '/actions/alarm-mutes', mute({ days: 99 })), '403 source-ip-denied');
  const few = issue({ writeActions: ['issues'] });
  assert.equal(await code(few, '/actions/alarm-mutes', mute({ days: 99 })), '403 action-denied');
  assert.equal(await code(k, '/actions/alarm-mutes', mute({ days: 8 })), '400 bad-body');
  assert.equal(await code(k, '/actions/alarm-mutes', mute({ days: '3' })), '400 bad-body');
  assert.equal(await code(k, '/actions/alarm-mutes', mute({ day: 3 })), '400 bad-body');
  const { days, ...noDays } = mute(); assert.equal(days, 3);
  assert.equal(await code(k, '/actions/alarm-mutes', noDays), '400 bad-body');
  assert.equal(await code(k, '/actions/alarm-mutes', mute({ vcenterId: 'nope' })), '404 unknown-target');
  assert.equal(await code(k, '/actions/alarm-mutes', mute({ vcenterId: vc[2] }), { 'Idempotency-Key': '' }), '403 write-scope-denied');
  const scoped = issue({ vcenters: [vc[0], vc[1]], writeVcenters: [vc[0]], writeActions: ['alarm-mutes'] });
  assert.equal(await code(scoped, '/actions/alarm-mutes', mute({ vcenterId: vc[2] })), '404 unknown-target');   // 조회 밖 — 있는지 말하지 않는다
  assert.equal(await code(scoped, '/actions/alarm-mutes', mute({ vcenterId: vc[1] })), '403 write-scope-denied');
  assert.equal(await code(k, '/actions/alarm-mutes', mute(), { 'Idempotency-Key': 'short' }), '400 idempotency-required');
  assert.equal(await code(k, '/actions/restore', {}), '404 unknown-endpoint');
  assert.equal(await code(k, '/actions/alarm-mutes?dryrun=1', mute()), '400 bad-query');
  assert.equal(await code(k, '/actions/alarm-mutes?dryRun=true', mute()), '400 bad-query');
  assert.equal(mutes.listMutes().filter((m) => m.keyId === k.key.id).length, 0, '거절된 요청이 규칙을 만들었습니다');
});

test('쓰기 범위를 고르지 않은 키는 아무것도 쓸 수 없다 — 빈 값이 조회 범위 전부로 읽히지 않는다', async () => {
  const k = issue({ writeVcenters: [] });
  for (const [m, p, b] of [['POST', '/actions/alarm-mutes', mute()], ['POST', '/actions/issues', { vcenterId: vc[0], title: 't' }], ['POST', '/actions/ping-check'], ['POST', `/actions/backup-jobs/${bjob.id}/run`], ['POST', `/actions/vm-clone-jobs/${cjob.id}/run`]]) {
    const r = await call(k, m, p, b);
    assert.equal(`${r.status} ${r.body.code}`, '403 write-scope-denied', p);
  }
});

test('조회 전용 키 — 쓰기 전부 403 action-denied · 조회는 그대로 · 출처 IP 를 조회에 걸지 않는다', async () => {
  const ro = K.issueApiKey({ name: 'ro', groups: ['inventory'] });
  assert.equal((await call(ro, 'GET', '/inventory/summary')).status, 200);
  assert.equal((await call(ro, 'POST', '/actions/ping-check')).status, 403);
  const v = await call(ro, 'GET', '/actions');
  assert.equal(v.body.data.write.on, false);
  assert.ok(v.body.data.actions.every((a) => a.allowed === false && a.deniedBy));
  const far = issue({ groups: ['inventory'], sourceIps: '10.0.0.0/8' });
  assert.equal((await call(far, 'GET', '/inventory/summary')).status, 200);
});

test('음소거 — 기한이 지나면 스스로 풀리고 · 사람이 건 규칙과 합치지 않고 · 이 키가 건 것만 풀 수 있다', async () => {
  const a = issue(); const b = issue({ name: '다른 포탈' });
  const human = mutes.addMute({ entityType: 'host', message: 'Host memory usage 97%', vcenterId: vc[0], scope: 'vcenter' }).mute;
  const r = await call(a, 'POST', '/actions/alarm-mutes', mute());
  assert.equal(r.status, 200);
  assert.ok(Math.abs(r.body.result.until - (Date.now() + 3 * DAY)) < 60_000);
  assert.equal(mutes.listMutes().length, 2);
  assert.equal((await call(b, 'DELETE', `/actions/alarm-mutes/${r.body.result.id}`)).body.code, 'unknown-target');
  assert.equal((await call(a, 'DELETE', `/actions/alarm-mutes/${encodeURIComponent(human.id)}`)).body.code, 'unknown-target');
  mutes.removeMute(human.id);
  const al = { message: 'Host memory usage 12%', entityType: 'host', vcenterId: vc[0] };
  assert.equal(mutes.isMuted(al), true);
  assert.equal(mutes.isMuted(al, mutes.listMutes(Date.now() + 3 * DAY + 1000)), false, '기한이 지났는데 계속 가립니다');
  assert.equal((await call(a, 'DELETE', `/actions/alarm-mutes/${r.body.result.id}`)).status, 200);
  assert.equal(mutes.listMutes().length, 0);
  // 수집 경로(store.js)가 쓰는 것은 applyMutes 다 — isMuted 만 보면 기한이 지난 규칙이 알람을 계속 가리는 것을 놓친다.
  const alarm = { vcenterId: vc[0], entityType: 'host', message: 'Host disk latency 9ms' };
  const x = mutes.addKeyMute({ entityType: 'host', message: alarm.message, vcenterId: vc[0], days: 1, keyId: 'k9', by: '연동 키: z' }, Date.now() - 2 * DAY);
  assert.ok(x.ok); assert.deepEqual(mutes.applyMutes([alarm]), [alarm], '기한이 지난 규칙이 알람을 가립니다');
  const y = mutes.addKeyMute({ entityType: 'host', message: alarm.message, vcenterId: vc[0], days: 1, keyId: 'k8', by: '연동 키: y' });
  const z = mutes.addKeyMute({ entityType: 'host', message: alarm.message, vcenterId: vc[0], days: 1, keyId: 'k9', by: '연동 키: z' });
  assert.notEqual(y.mute.id, z.mute.id, '다른 키의 규칙과 합쳐집니다'); assert.deepEqual(mutes.applyMutes([alarm]), []);
  assert.deepEqual(mutes.muteViews([y.mute]).map((m) => [m.keyId, m.by, m.viaKey]), [[undefined, undefined, true]], '키 id · 이름이 관리자 아닌 계정에 나갑니다');
  assert.equal(mutes.muteViews([y.mute], true)[0].by, '연동 키: y');
  mutes.removeMute(y.mute.id); mutes.removeMute(z.mute.id);
  for (let i = 0; i < mutes.KEY_MUTE_MAX; i += 1) assert.ok(mutes.addKeyMute({ entityType: `t${i}`, message: 'm', vcenterId: vc[0], days: 1, keyId: 'full', by: '' }).ok);
  assert.equal(mutes.addKeyMute({ entityType: 'more', message: 'm', vcenterId: vc[0], days: 1, keyId: 'full', by: '' }).code, 'limit');
  for (const m of mutes.listMutes().filter((q) => q.keyId === 'full')) mutes.removeMute(m.id);
});

test('전 법인 규칙(scope: all)은 조회가 전체이고 쓰기 범위가 등록된 vCenter 전부인 키만', async () => {
  const all = { scope: 'all', entityType: 'host', message: 'x 1', days: 1 };
  assert.equal((await call(issue(), 'POST', '/actions/alarm-mutes', all)).body.code, 'write-scope-denied');
  const full = issue({ writeVcenters: vc });
  assert.equal((await call(full, 'POST', '/actions/alarm-mutes', { ...all, vcenterId: vc[0] })).body.code, 'bad-body');
  const ok = await call(full, 'POST', '/actions/alarm-mutes', all);
  assert.equal(ok.status, 200);
  mutes.removeMute(ok.body.result.id);
});

test('중복 방지 — 같은 값 · 같은 내용은 한 번만, 다른 내용은 409, 동시에 와도 한 번, 거절된 뒤에는 다시 시도 가능', async () => {
  const k = issue();
  const h = { 'Idempotency-Key': 'same-key-0001' };
  const body = { vcenterId: vc[0], title: '한 번만' };
  const [x, y] = await Promise.all([call(k, 'POST', '/actions/issues', body, h), call(k, 'POST', '/actions/issues', body, h)]);
  assert.deepEqual([x.status, y.status], [200, 200]);
  assert.equal(x.body.result.key, y.body.result.key);
  assert.deepEqual([x.body.meta.replayed, y.body.meta.replayed].sort(), [false, true]);
  const z = await call(k, 'POST', '/actions/issues', body, h);
  assert.equal(z.body.meta.replayed, true); assert.equal(z.body.result.key, x.body.result.key);
  assert.equal((await call(k, 'POST', '/actions/issues', { ...body, title: '다른 것' }, h)).body.code, 'idempotency-conflict');
  assert.equal((await call(k, 'POST', '/actions/issues?dryRun=1', body, h)).body.wouldDo, 'replay');
  // 다른 키의 같은 값은 남이다
  assert.equal((await call(issue({ name: '남' }), 'POST', '/actions/issues', { ...body, title: '남의 것' }, h)).status, 200);
  // 실행하지 않은 거절은 기록을 남기지 않는다
  const h2 = { 'Idempotency-Key': 'retry-key-0001' };
  assert.equal((await call(k, 'POST', '/actions/issues', { ...body, priority: 'p9' }, h2)).body.code, 'bad-body');
  assert.equal((await call(k, 'POST', '/actions/issues', body, h2)).status, 200);
});

test('시작만 남은 기록(처리 중 재시작)은 다시 실행하지 않는다 — 409 idempotency-unknown · 24시간 뒤에는 새 요청이다', async () => {
  const k = issue(); const db = await D.actionDb();
  const now = Date.now();
  assert.equal(D.idemBegin(db, k.key.id, 'crash-key-01', 'h', null, now).fresh, true);
  assert.equal(D.idemBegin(db, k.key.id, 'crash-key-01', 'h', null, now + 1000).fresh, false);
  assert.equal(D.idemBegin(db, k.key.id, 'crash-key-01', 'h', null, now + D.IDEM_TTL_MS).fresh, true);
  // 실제 경로로: 한 번 실행한 뒤 완료 표시만 지운다(= 끝나기 전에 죽음)
  const h = { 'Idempotency-Key': 'crash-key-02' };
  const body = { vcenterId: vc[0], title: '죽기 전' };
  assert.equal((await call(k, 'POST', '/actions/issues', body, h)).status, 200);
  db.run("UPDATE idem SET status = NULL, body = NULL WHERE idem = 'crash-key-02'");
  assert.equal((await call(k, 'POST', '/actions/issues', body, h)).body.code, 'idempotency-unknown');
});

test('dryRun 은 아무것도 바꾸지 않는다 — 여섯 동작 모두', async () => {
  await clearPending();
  const k = issue(); const db = await D.actionDb();
  const m = (await call(k, 'POST', '/actions/alarm-mutes', mute())).body.result.id;
  const count = () => [issuesStore.issuesSeq(), mutes.listMutes().length, db.get('SELECT COUNT(*) AS n FROM idem').n, db.get('SELECT COUNT(*) AS n FROM requests').n, fs.readFileSync(path.join(config.configDir, 'alarm-mutes.json'), 'utf8')];
  const was = count();
  const want = [['POST', '/actions/alarm-mutes', mute({ message: '새 것' }), 'execute'], ['DELETE', `/actions/alarm-mutes/${m}`, undefined, 'execute'], ['POST', '/actions/issues', { vcenterId: vc[0], title: 'd' }, 'execute'], ['POST', '/actions/ping-check', undefined, 'execute'], ['POST', `/actions/backup-jobs/${bjob.id}/run`, undefined, 'approval'], ['POST', `/actions/vm-clone-jobs/${cjob.id}/run`, undefined, 'approval']];
  for (const [me, p, b, would] of want) {
    const r = await call(k, me, `${p}?dryRun=1`, b);
    assert.equal(r.status, 200, p); assert.equal(r.body.dryRun, true); assert.equal(r.body.wouldDo, would, p);
    assert.deepEqual(r.body.checks, { action: 'ok', scope: 'ok', target: 'ok', rate: 'ok' });
  }
  assert.deepEqual(count(), was);
  const bad = await call(k, 'POST', '/actions/issues?dryRun=1', { vcenterId: vc[0], title: 'd', labels: 7 });
  assert.equal(bad.body.wouldDo, 'refuse'); assert.equal(bad.body.code, 'bad-body');
  mutes.removeMute(m);
});

test('Ping 점검 — 키가 달라도 1분에 한 번(429 too-soon + Retry-After)', async () => {
  assert.equal((await call(issue(), 'POST', '/actions/ping-check')).status, 200);
  const r = await call(issue({ name: 'b' }), 'POST', '/actions/ping-check');
  assert.equal(`${r.status} ${r.body.code}`, '429 too-soon'); assert.ok(Number(r.headers.get('retry-after')) > 0);
});

test('쓰기 상한은 조회와 다른 통 — 쓰기를 다 써도 조회가 되고, 조회를 다 써도 쓰기가 된다', async () => {
  const k = issue({ writeRpm: 2, rpm: 3, groups: ['inventory'] });
  const w = () => call(k, 'POST', '/actions/issues?dryRun=1', { vcenterId: vc[0], title: 'x' });
  assert.deepEqual([(await w()).status, (await w()).status, (await w()).status], [200, 200, 429]);
  assert.equal((await call(k, 'POST', '/actions/nope')).status, 429, '선언되지 않은 쓰기 경로도 센다');
  assert.equal((await call(k, 'GET', '/actions')).status, 200);
  const k2 = issue({ writeRpm: 5, rpm: 1 });
  await call(k2, 'GET', '/actions');
  assert.equal((await call(k2, 'GET', '/actions')).status, 429);
  assert.equal((await call(k2, 'POST', '/actions/issues?dryRun=1', { vcenterId: vc[0], title: 'x' })).status, 200);
});

test('백업 실행 — 접수만 하고, 승인해야 돌고, 같은 대상은 한 건만 대기한다', async () => {
  await clearPending();
  const k = issue();
  const r = await call(k, 'POST', `/actions/backup-jobs/${bjob.id}/run`);
  assert.equal(r.status, 202);
  assert.equal(r.body.request.state, 'pending');
  assert.ok(Math.abs(r.body.request.expiresAt - Date.now() - DAY) < 60_000);
  assert.equal(breg.getJob(bjob.id).pending ?? null, null, '승인 전에 실행됐습니다');
  assert.equal((await call(k, 'POST', `/actions/backup-jobs/${bjob.id}/run`)).body.code, 'already-pending');
  assert.equal((await call(issue({ name: '남' }), 'GET', `/actions/requests/${r.body.request.id}`)).status, 404);
  const p = (await inbox()).pending.find((x) => x.id === r.body.request.id);
  assert.deepEqual(p.precheck.map((i) => i.text), ['대상 있음 · 쓰기 범위 안', '같은 잡이 돌고 있지 않음']);
  const ok = await adm('POST', `/api-keys/requests/${p.id}/approve`, { precheckAt: p.precheckAt });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const jobid = breg.getJob(bjob.id).pending.jobid;
  assert.ok(jobid);
  assert.equal((await adm('POST', `/api-keys/requests/${p.id}/approve`, { precheckAt: p.precheckAt })).body.code, 'already-decided');
  assert.equal((await call(k, 'POST', `/actions/backup-jobs/${bjob.id}/run`)).body.code, 'already-running');
  breg.applyRunRow(bjob.id, { jobid, status: 'T', level: 'I', startedAt: Date.now(), endedAt: Date.now() });
  const st = await call(k, 'GET', `/actions/requests/${p.id}`);
  assert.equal(st.body.data.state, 'done');
  assert.equal(JSON.stringify(st.body).includes('kim'), false, '승인한 사람 이름이 외부로 나갑니다');
  const line = (await inbox()).log.find((l) => l.status === 202 && l.request?.decidedBy === 'kim');
  assert.equal(line.request.state, 'done');
});

test('승인 순간의 사전 점검 — 달라졌으면 실행하지 않고 보이고, 그대로 막혀 있으면 다시 눌러도 실행하지 않는다', async () => {
  await clearPending();
  const k = issue();
  const id = (await call(k, 'POST', `/actions/backup-jobs/${bjob.id}/run`)).body.request.id;
  const see = async () => (await inbox()).pending.find((x) => x.id === id);
  const go = async (at) => adm('POST', `/api-keys/requests/${id}/approve`, { precheckAt: at ?? (await see()).precheckAt });
  breg.patchJob(bjob.id, { enabled: false });
  const a = await go();
  assert.equal(`${a.status} ${a.body.code}`, '409 precheck-changed');
  assert.equal((await see()).changed, true);
  assert.equal((await go()).body.code, 'precheck-blocked');
  breg.patchJob(bjob.id, { enabled: true });
  const old = (await see()).precheckAt;
  assert.equal((await go()).body.code, 'precheck-changed');
  assert.equal((await go(old)).body.code, 'precheck-changed', '옛 화면의 점검으로 승인됐습니다');
  assert.equal(breg.getJob(bjob.id).pending ?? null, null);
  // 키를 폐기하면 대기 중이던 요청도 실행되지 않는다
  K.revokeApiKey(k.key.id, 't');
  assert.equal((await go()).body.code, 'precheck-changed');
  assert.match((await see()).precheck[0].text, /폐기/);
  assert.equal((await go()).body.code, 'precheck-blocked');
  assert.equal((await adm('POST', `/api-keys/requests/${id}/reject`)).body.state, 'rejected');
});

test('키에서 동작 · 쓰기 범위를 빼면 대기 중이던 요청도 막힌다', async () => {
  const k = issue();
  const key = (o) => ({ ...K.getApiKey(k.key.id), ...o });
  assert.equal(R.precheckJob('backup-run', bjob.id, key({})).block, null);
  assert.equal(R.precheckJob('backup-run', bjob.id, key({ writeActions: ['issues'] })).block, 'key');
  assert.equal(R.precheckJob('backup-run', bjob.id, key({ writeVcenters: [vc[1]] })).block, 'scope');
  assert.equal(R.precheckJob('backup-run', bjob.id, key({ vcenters: [vc[1]] })).block, 'scope');
  assert.equal(R.precheckJob('backup-run', bjob.id, null).block, 'key');
  assert.equal(R.precheckJob('backup-run', 'gone', key({})).block, 'gone');
  locks.tryLockJob(bjob.id);
  try { assert.equal(R.precheckJob('backup-run', bjob.id, key({})).block, 'locked'); } finally { locks.unlockJob(bjob.id); }
  assert.ok(R.precheckJob('clone-run', cjob.id, key({})).items.some((i) => i.text === 'NFS 여유는 확인 못 함'));
});

test('24시간이 지난 요청은 만료 — 승인해도 실행하지 않는다', async () => {
  await clearPending();
  const k = issue(); const db = await D.actionDb();
  const id = (await call(k, 'POST', `/actions/backup-jobs/${bjob.id}/run`)).body.request.id;
  const p = (await inbox()).pending[0];
  const late = Date.now() + DAY + 1;
  assert.equal(D.decide(db, id, 'approved', 'kim', late), false);
  const r = await R.approve(id, { by: 'kim', seenAt: p.precheckAt }, late);
  assert.equal(r.status, 409); assert.equal(r.body.state, 'expired');
  assert.equal(breg.getJob(bjob.id).pending ?? null, null);
  assert.equal((await call(k, 'GET', `/actions/requests/${id}`)).body.data.state, 'expired');
});

test('승인 범위 — 조회 밖 404 → 쓰기 밖 403 · 목록에도 범위 밖 요청과 전 법인 줄이 없다', async () => {
  await clearPending();
  const k = issue();
  await call(k, 'POST', '/actions/ping-check');
  const id = (await call(k, 'POST', `/actions/backup-jobs/${bjob.id}/run`)).body.request.id;
  admin = { username: 'a', role: 'admin', scope: { vcenters: [vc[1]] } };
  assert.equal((await inbox()).pending.length, 0);
  assert.equal((await inbox()).log.filter((l) => l.vcenterId !== vc[1]).length, 0);
  assert.equal((await inbox()).keys, null);
  for (const w of ['approve', 'reject']) assert.equal((await adm('POST', `/api-keys/requests/${id}/${w}`, {})).status, 404);
  admin = { username: 'b', role: 'admin', scope: { vcenters: [vc[0], vc[1]], writeVcenters: [vc[1]] } };
  assert.equal((await inbox()).pending[0].canDecide, false);
  for (const w of ['approve', 'reject']) assert.equal((await adm('POST', `/api-keys/requests/${id}/${w}`, {})).status, 403);
});

test('두 관리자가 동시에 승인해도 한 번만 실행한다', async () => {
  await clearPending();
  breg.patchJob(bjob.id, { pending: null });
  const id = (await call(issue(), 'POST', `/actions/backup-jobs/${bjob.id}/run`)).body.request.id;
  const at = (await inbox()).pending[0].precheckAt;
  const rs = await Promise.all([1, 2].map(() => adm('POST', `/api-keys/requests/${id}/approve`, { precheckAt: at })));
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
  breg.patchJob(bjob.id, { pending: null });
});

/** 승인된 복제 요청을 만든다(엣지 갈래는 mock 이 타지 않아 ref 를 직접 넣는다). */
const cloneReq = async (id, ref, at = Date.now()) => {
  const db = await D.actionDb();
  D.insertRequest(db, { id, keyId: 'k', keyName: 'n', fp: 'f', ip: '', action: 'clone-run', targetId: cjob.id, vcenterId: vc[0], vmName: 'v', jobName: 'j', createdAt: at, expiresAt: at + DAY, precheck: { sig: 'ok', items: [] } });
  assert.equal(D.decide(db, id, 'approved', 'kim', at), true);
  D.setRef(db, id, { sentAt: at, agent: '', opId: null, ...ref });
  return () => { const r = D.getRequest(db, id); return r.unknown ? 'unknown' : r.state; };
};

test('복제 결과 — 그 실행의 번호로만 찾는다(남의 수동 실행 · 스케줄 · 앞선 이력을 가져오지 않는다)', async () => {
  await clearPending();
  const st = await cloneReq('req_c', { runId: 'req_c' });
  for (const o of [{ ok: true, trigger: 'manual' }, { ok: true, trigger: 'schedule' }, { ok: false, skipped: 'auth-stopped' }, { ok: true, trigger: 'manual', runId: 'req_other' }]) recordRun(cjob.id, { detail: '남의 실행', ms: 1, ...o });
  await R.settleRequests();
  assert.equal(st(), 'approved');
  recordRun(cjob.id, { ok: false, detail: '디스크 부족', ms: 1, trigger: 'resume', runId: 'req_c' });
  await R.settleRequests();
  assert.equal(st(), 'failed');
  assert.doesNotMatch(R.publicRequest(D.getRequest(await D.actionDb(), 'req_c')).note, /디스크/, '내부 오류 원문이 외부로 나갑니다');
});

test('복제 — 승인하면 실행기가 요청 번호를 이력에 남기고 그 줄로 끝난다(전 구간)', async () => {
  await clearPending();
  const id = (await call(issue(), 'POST', `/actions/vm-clone-jobs/${cjob.id}/run`)).body.request.id;
  assert.equal((await approveNow(id)).status, 200);
  assert.ok(await settle(() => !runnerStatus().running && !runnerStatus().queued.length), '실행기가 끝나지 않았습니다');
  assert.equal(getClone(cjob.id).history.at(-1).runId, id);
  await R.settleRequests();
  assert.equal(D.getRequest(await D.actionDb(), id).state, 'done');
});

test('복제 — 대기하는 사이 잡이 꺼지면 실행하지 못함으로 끝난다(‘도는 중’ 으로 남지 않는다)', async () => {
  await clearPending();
  const id = (await call(issue(), 'POST', `/actions/vm-clone-jobs/${cjob.id}/run`)).body.request.id;
  const raw = getClone(cjob.id);
  const vm2 = store.get().vms.find((v) => v.vcenterId === vc[0] && v.id !== raw.vmId && !v.template);
  const other = saveJob({ vcenterId: vc[0], vmId: vm2.id, vmName: vm2.name, dest: raw.dest, schedule: { mode: 'manual' }, keep: 1, enabled: true });
  const { enqueueRun } = await import('../src/vmclone/runner.js');
  enqueueRun(other.id, 'manual');   // 앞에 하나 세워 둔다
  assert.equal((await approveNow(id)).body.state, 'approved');
  saveJob({ ...getClone(cjob.id), enabled: false });
  assert.ok(await settle(() => !runnerStatus().running && !runnerStatus().queued.length));
  await R.settleRequests();
  const r = D.getRequest(await D.actionDb(), id);
  assert.equal(r.state, 'failed'); assert.match(r.detail, /꺼져/);
  saveJob({ ...getClone(cjob.id), enabled: true });
});

test('복제 — 재시작으로 큐를 잃으면 실패가 아니라 모름이고, 나중에 결과가 오면 바뀐다', async () => {
  await clearPending();
  const st = await cloneReq('req_lost', { runId: 'req_lost' }, Date.now() - 120_000);
  await R.settleRequests();
  assert.equal(st(), 'unknown');
  recordRun(cjob.id, { ok: true, detail: 'x', ms: 1, runId: 'req_lost' });
  await R.settleRequests();
  assert.equal(st(), 'done');
  const db = await D.actionDb();
  D.insertRequest(db, { id: 'req_crash', keyId: 'k', keyName: 'n', fp: 'f', ip: '', action: 'clone-run', targetId: cjob.id, vcenterId: vc[0], vmName: 'v', jobName: 'j', createdAt: Date.now() - 3_600_000, expiresAt: Date.now() + DAY, precheck: { sig: 'ok', items: [] } });
  D.decide(db, 'req_crash', 'approved', 'kim', Date.now() - 1_800_000);   // 보내던 중 죽었다 — ref 가 없다
  await R.settleRequests();
  assert.equal(D.getRequest(db, 'req_crash').unknown, true);
});

test('복제(엣지) — 거절 회신 · 가져가지 않음은 실행하지 못함, 가져간 뒤 무응답은 모름, 결과는 작업 id 로', async () => {
  await clearPending();
  disp._resetDispatchForTest();
  const mk = (now) => disp.createOp({ kind: 'run', jobId: cjob.id, vcenterId: vc[0], target: { where: 'edge', agent: 'e1' } }, now);
  const now = Date.now();
  const a = mk(now); disp.takeOps('e1', now); disp.ackOp('e1', a.id, { ok: false, detail: '실행 불가: 이미 실행/대기 중' }, now);
  const sa = await cloneReq('req_a', { opId: a.id, runId: a.id, agent: 'e1' });
  const c = mk(now - 25 * 60_000); disp.takeOps('e1', now - 25 * 60_000);   // 가져간 뒤 15분 넘게 무응답
  const sc = await cloneReq('req_c2', { opId: c.id, runId: c.id, agent: 'e1' });
  const b = mk(now - 40 * 60_000);   // 30분 안에 가져가지 않음
  const sb = await cloneReq('req_b', { opId: b.id, runId: b.id, agent: 'e1' });
  const d = mk(now); disp.takeOps('e1', now); disp.ackOp('e1', d.id, { ok: true, detail: '큐' }, now);
  const sd = await cloneReq('req_d', { opId: d.id, runId: d.id, agent: 'e1' });
  const se = await cloneReq('req_e', { opId: 'vco-gone', runId: 'vco-gone', agent: 'e1' });   // 중앙 재시작으로 작업 등록부를 잃음
  await R.settleRequests();
  assert.deepEqual([sa(), sb(), sc(), sd(), se()], ['failed', 'failed', 'unknown', 'approved', 'unknown']);
  const targets = new Map([[vc[0], { where: 'edge', agent: 'e1' }]]);
  const hist = [{ at: now - 40 * DAY, kind: 'backup', ok: true, trigger: 'manual', detail: '옛' }, { at: now, kind: 'backup', ok: false, detail: '남', trigger: 'manual' }, { at: now, kind: 'backup', ok: true, detail: 'd', runId: d.id }, { at: now, kind: 'backup', ok: true, detail: 'e', runId: 'vco-gone' }];
  disp.ingestReport('e1', disp.sanitizeReport({ version: '1', proto: 1, jobs: [{ id: cjob.id, history: hist }] }), targets, now);
  await R.settleRequests();
  assert.deepEqual([sa(), sb(), sc(), sd(), se()], ['failed', 'failed', 'unknown', 'done', 'done']);
  disp._resetDispatchForTest();
});

test('백업 결과 — 그 jobid 만, 오류는 실패로, 다시 묶인 뒤의 같은 번호는 남의 실행이다', async () => {
  const run = async (row, epoch) => {
    await clearPending(); breg.patchJob(bjob.id, { pending: null });
    const id = (await call(issue(), 'POST', `/actions/backup-jobs/${bjob.id}/run`)).body.request.id;
    assert.equal((await approveNow(id)).status, 200);
    const jobid = breg.getJob(bjob.id).pending.jobid;
    breg.applyRunRow(bjob.id, { jobid: jobid + 1000, status: 'E', level: 'I', startedAt: 1, endedAt: 2 });
    await R.settleRequests();
    assert.equal(D.getRequest(await D.actionDb(), id).state, 'approved', '다른 번호의 결과를 가져왔습니다');
    if (epoch) { const j = breg.getJob(bjob.id); breg.rebindJobs([{ id: j.id, bareosJob: j.bareosJob, client: j.client, storage: j.storage, pool: j.pool }], { restart: true }); }
    breg.applyRunRow(bjob.id, { jobid, status: row, level: 'I', startedAt: Date.now(), endedAt: Date.now() });
    await R.settleRequests();
    const r = D.getRequest(await D.actionDb(), id);
    return r.unknown ? 'unknown' : r.state;
  };
  assert.equal(await run('E'), 'failed');
  assert.equal(await run('A'), 'failed');
  assert.equal(await run('T', true), 'unknown');
  breg.patchJob(bjob.id, { pending: null });
});

test('백업 — 보낸 결과를 모르다가 늦은 회신이 오면 그 번호로 결과까지 간다(원장 조회가 먼저 봐도)', () => {
  // 엣지 대행의 시한은 분 단위라 service.onDirector 만 갈아 끼우고, 접수 → 승인 → 늦은 회신 → 결과는 실제 코드로 지난다
  const u = (p) => new URL(`../src/${p}`, import.meta.url).href;
  const script = `
    import { mock } from 'node:test';
    const real = await import(${JSON.stringify(u('bareos/service.js'))});
    let onLate = null;
    mock.module(${JSON.stringify(u('bareos/service.js'))}, { namedExports: { ...real, onDirector: async (_d, kind, _a, o = {}) => { if (kind !== 'runJob') throw new Error(kind); onLate = o.onLate; throw Object.assign(new Error('시한'), { code: 'unknown', unknown: true }); } } });
    const { store } = await import(${JSON.stringify(u('store.js'))});
    const K = await import(${JSON.stringify(u('publicapi/keys.js'))});
    const D = await import(${JSON.stringify(u('publicapi/actionDb.js'))});
    const R = await import(${JSON.stringify(u('publicapi/actionRun.js'))});
    const B = await import(${JSON.stringify(u('bareos/registry.js'))});
    await store.refresh({ force: true });
    const snap = store.get(); const vcs = snap.vcenters.map((v) => v.id);
    const vms = snap.vms.filter((v) => v.vcenterId === vcs[0] && !v.template);
    const { ACTION_KEYS, ACTION_BY_KEY } = await import(${JSON.stringify(u('publicapi/allowlist.js'))});
    const key = K.issueApiKey({ name: 'k', groups: [], vcenters: [], expiresAt: Date.now() + 86400000, writeActions: ACTION_KEYS, writeVcenters: [vcs[0]], sourceIps: ['127.0.0.1'], writeRpm: 60 }).key;
    const db = await D.actionDb(); const out = {};
    for (const [n, name] of ['reply', 'poll-done', 'poll-running', 'failed'].entries()) {
      const job = await real.createBackupTarget({ vcenterId: vcs[0], vmId: vms[n].id, by: 't', demo: true });
      const action = ACTION_BY_KEY['backup-run'] || ACTION_BY_KEY.get('backup-run');
      const { id } = R.accept(db, action, K.getApiKey(key.id), R.resolveTarget(K.getApiKey(key.id), action, { id: job.id }, {}), '');
      const a = await R.approve(id, { by: 'kim', seenAt: D.getRequest(db, id).precheck_at });
      const first = { state: a.body.state, unknown: a.body.unknown === true, why: a.body.reason };
      const jobid = 900001 + n; const row = (status) => ({ jobid, status, level: 'I', startedAt: Date.now(), endedAt: status === 'R' ? null : Date.now() });
      if (name === 'poll-done') B.applyRunRow(job.id, row('T'));
      if (name === 'poll-running') B.applyRunRow(job.id, row('R'));
      onLate(name === 'failed' ? { ok: false, code: 'unknown' } : { ok: true, value: jobid });
      if (name !== 'poll-done') B.applyRunRow(job.id, row('T'));
      await R.settleRequests();
      const r = D.getRequest(db, id); out[name] = { first, state: r.state, jobid: r.ref.jobid ?? null };
    }
    console.log(JSON.stringify(out)); process.exit(0);
  `;
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'pubapi-late-'));
  try {
    const res = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', script], { encoding: 'utf8', timeout: 60_000, env: { ...process.env, CONFIG_DIR: cfg, DATA_SOURCE: 'mock' } });
    assert.equal(res.status, 0, res.stderr.slice(-2000));
    const o = JSON.parse(res.stdout.trim().split('\n').pop());
    for (const k of Object.keys(o)) assert.deepEqual([o[k].first.state, o[k].first.unknown], ['approved', true], `${k}: ${o[k].first.why}`);
    assert.deepEqual(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.state])), { reply: 'done', 'poll-done': 'done', 'poll-running': 'done', failed: 'approved' });
    assert.equal(o.failed.jobid, null, '실패한 회신을 실행 번호로 적었습니다');
  } finally { try { fs.rmSync(cfg, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('백업 — Bareos 설정 파일을 못 읽는 동안은 접수하지 않고(503) 승인해도 실행하지 않는다', async () => {
  const ST = await import('../src/bareos/settings.js');
  await clearPending(); breg.patchJob(bjob.id, { pending: null, lastError: null });
  const k = issue(); const url = `/actions/backup-jobs/${bjob.id}/run`;
  const id = (await call(k, 'POST', url)).body.request.id;
  const file = path.join(config.configDir, 'bareos.json'); const was = fs.existsSync(file) ? fs.readFileSync(file) : null;
  try {
    fs.rmSync(file, { force: true }); fs.mkdirSync(file); ST._resetForTest?.();   // 폴더 — 읽기 오류(없음이 아니다)
    const a = await approveNow(id);
    assert.equal(a.status, 409); assert.match(JSON.stringify(a.body.precheck.items), /설정 파일을 읽지 못함/);
    assert.equal(D.getRequest(await D.actionDb(), id).state, 'pending', '실행하지 못할 요청을 써 버렸습니다');
    await clearPending();
    const r = await call(k, 'POST', url);
    assert.equal(r.status, 503); assert.equal(r.body.code, 'unavailable'); assert.ok(!/bareos\.json|EISDIR/.test(JSON.stringify(r.body)), '파일 이름이 밖으로 나갑니다');
  } finally { try { fs.rmdirSync(file); } catch { /* 정리 실패는 시험 결과가 아니다 */ } if (was) fs.writeFileSync(file, was); ST._resetForTest?.(); }
  assert.equal((await call(k, 'POST', url)).status, 202, '되돌린 뒤 다시 받지 않습니다');
  await clearPending();
});

test('Ping 간격 — 시계가 뒤로 가도 1분 넘게 막지 않는다', async () => {
  const k = issue({ writeVcenters: vc }); const real = Date.now;
  assert.equal((await call(k, 'POST', '/actions/ping-check')).status, 200);
  assert.equal((await call(k, 'POST', '/actions/ping-check')).status, 429);
  try { Date.now = () => real() - 2 * 3_600_000; assert.equal((await call(k, 'POST', '/actions/ping-check')).status, 200); } finally { Date.now = real; }
});

test('승인 순간 — 대기하는 사이 실행 정의가 바뀌었거나 vCenter 등록이 풀렸으면 실행하지 않고 보인다', async () => {
  await clearPending();
  const k = issue();
  const id = (await call(k, 'POST', `/actions/vm-clone-jobs/${cjob.id}/run`)).body.request.id;
  const was = getClone(cjob.id);
  saveJob({ ...was, dest: { type: 'nfs', mountId: 'm2' }, keep: 7 });
  const r = await approveNow(id);
  assert.equal(`${r.status} ${r.body.code}`, '409 precheck-changed');
  const p = (await inbox()).pending[0];
  assert.equal(p.changed, true); assert.match(p.precheck.at(-1).text, /잡 설정이 접수 뒤 바뀜.*NFS m2 · 보존 7개/);
  K.setKnownVcenterSource(() => vc.slice(1));
  try {
    const q = await approveNow(id);
    assert.equal(q.body.code, 'precheck-changed'); assert.match(q.body.precheck.reason, /쓰기 범위/);
    assert.equal((await approveNow(id)).body.code, 'precheck-blocked');
    K.setKnownVcenterSource(() => vc);   // 다른 이유로 한 번 더 바뀌어도 '설정이 바뀜' 줄은 남는다(접수 때와 견준다)
    assert.equal((await approveNow(id)).body.code, 'precheck-changed');
    assert.match((await inbox()).pending[0].precheck.at(-1).text, /잡 설정이 접수 뒤 바뀜/);
  } finally { K.setKnownVcenterSource(() => vc); saveJob({ ...getClone(cjob.id), dest: was.dest, keep: was.keep }); }
  await clearPending();
});

test('재전송 — 첫 실행이 대상을 없앴어도 첫 결과가 온다(음소거 풀기 · 지운 잡) · 그 사이 범위를 잃으면 403', async () => {
  const k = issue(); const h = { 'Idempotency-Key': idem() };
  const id = (await call(k, 'POST', '/actions/alarm-mutes', mute({ message: '재전송' }))).body.result.id;
  const rs = await Promise.all([1, 2].map(() => call(k, 'DELETE', `/actions/alarm-mutes/${id}`, undefined, h)));
  assert.deepEqual(rs.map((r) => r.status), [200, 200]);
  const again = await call(k, 'DELETE', `/actions/alarm-mutes/${id}`, undefined, h);
  assert.deepEqual([again.status, again.body.meta.replayed, again.body.result.removed], [200, true, true]);
  assert.equal((await call(k, 'DELETE', `/actions/alarm-mutes/${id}?dryRun=1`, undefined, h)).body.wouldDo, 'replay');
  assert.equal((await call(k, 'DELETE', `/actions/alarm-mutes/${id}`)).status, 404, '새 요청은 404 여야 합니다');
  assert.ok(K.updateApiKey(k.key.id, { writeVcenters: [vc[1]] }).ok);
  assert.equal((await call(k, 'DELETE', `/actions/alarm-mutes/${id}`, undefined, h)).status, 403);
});

test('전 법인 규칙의 재전송도 지금 쓰기 범위로 다시 본다', async () => {
  const k = issue({ writeVcenters: vc }); const h = { 'Idempotency-Key': idem() };
  const body = { scope: 'all', entityType: 'host', message: 'fleet 1', days: 1 };
  const r = await call(k, 'POST', '/actions/alarm-mutes', body, h); assert.equal(r.status, 200);
  assert.equal((await call(k, 'POST', '/actions/alarm-mutes', body, h)).body.meta.replayed, true);
  assert.ok(K.updateApiKey(k.key.id, { writeVcenters: [vc[0]] }).ok);
  assert.equal((await call(k, 'POST', '/actions/alarm-mutes', body, h)).status, 403);
  mutes.removeMute(r.body.result.id);
});

test('빈 chunked 본문은 본문 없음이고, 내용이 있는 chunked 는 JSON 이라고 밝혀야 한다', async () => {
  const http = await import('node:http'); const k = issue();
  const send = (text) => new Promise((resolve, reject) => {
    const u = new URL(`${base}/api/v1/actions/ping-check?dryRun=1`);
    const q = http.request(u, { method: 'POST', headers: { 'X-Api-Key': k.plaintext, 'Idempotency-Key': idem(), 'Transfer-Encoding': 'chunked' } }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve([res.statusCode, JSON.parse(b).code])); });
    q.on('error', reject); if (text) q.write(text); q.end();
  });
  assert.deepEqual(await send(''), [200, undefined]);
  assert.deepEqual(await send('{"dryRun":true}'), [400, 'bad-body']);
});

test('판정만 부탁한 요청이 실행되지 않는다 — ?dryRun[a]=1 · 중복 인자 · JSON 이 아닌 본문', async () => {
  const k = issue(); const seq = issuesStore.issuesSeq();
  for (const q of ['?dryRun[a]=1', '?foo[a]=1', '?dryRun=1&dryRun=0', '?dryRun=0', '?dryRun', '?DryRun=1']) {
    const r = await call(k, 'POST', `/actions/issues${q}`, { vcenterId: vc[0], title: 'q' });
    assert.equal(`${r.status} ${r.body.code}`, '400 bad-query', q);
  }
  for (const ct of ['text/plain', 'application/x-www-form-urlencoded']) {
    const r = await call(k, 'POST', '/actions/ping-check', { dryRun: true }, { 'Content-Type': ct });
    assert.equal(`${r.status} ${r.body.code}`, '400 bad-body', ct);
  }
  assert.equal(issuesStore.issuesSeq(), seq);
});

test('거절 기록 — 노린 대상이 남고(그 vCenter 의 범위 관리자에게도 보임) 응답에는 싣지 않는다 · 없는 동작도 남는다', async () => {
  const k = issue({ writeVcenters: [vc[1]] });
  const a = await call(k, 'POST', '/actions/alarm-mutes', mute({ message: '노림' }));
  const b = await call(k, 'POST', `/actions/backup-jobs/${bjob.id}/run`);
  const c = await call(k, 'POST', '/actions/nope', {});
  assert.deepEqual([a.status, b.status, c.status], [403, 403, 404]);
  const hid = issue({ vcenters: [vc[1]], writeVcenters: [vc[1]], writeActions: ['backup-run'] });
  const d = await call(hid, 'POST', `/actions/backup-jobs/${bjob.id}/run`);
  assert.equal(d.status, 404); assert.ok(!JSON.stringify(d.body).includes(vc[0]), '404 응답이 대상의 vCenter 를 말합니다');
  const log = (await inbox()).log.slice(0, 4).map((l) => [l.vcenterId, l.target, l.code]);
  const vm = breg.getJob(bjob.id).vmName;
  assert.deepEqual(log, [[vc[0], vm, 'unknown-target'], ['', 'POST /actions/nope', 'unknown-endpoint'], [vc[0], vm, 'write-scope-denied'], [vc[0], 'host · 노림', 'write-scope-denied']]);
  admin = { username: 'a', role: 'admin', scope: { vcenters: [vc[0]] } };
  assert.ok((await inbox()).log.some((l) => l.target === 'host · 노림'));
});

test('상한 초과는 1분에 한 줄이지만 건수는 전부 센다', async () => {
  const k = issue({ writeRpm: 1 });
  const base0 = (await inbox()).today.denied.find((x) => x.code === 'rate-limited')?.n || 0;
  for (let i = 0; i < 6; i += 1) await call(k, 'POST', '/actions/issues?dryRun=1', { vcenterId: vc[0], title: 't' });
  const r = await inbox();
  const rows = r.log.filter((l) => l.code === 'rate-limited' && l.fp === k.key.fp);
  assert.equal(rows.length, 1); assert.match(rows[0].note, /5건/);
  assert.equal(r.today.denied.find((x) => x.code === 'rate-limited').n - base0, 5);
});

test('복제가 이미 도는가 — 백업만 막는다(복원 · 삭제 중에는 큐에 선다) · 꺼진 엣지의 묵은 보고는 막지 않는다', async () => {
  const { localBusy, edgeBusy } = await import('../src/vmclone/runNow.js');
  const now = Date.now();
  assert.ok(localBusy('j', { running: { jobId: 'j', kind: 'backup' }, queued: [] }));
  assert.equal(localBusy('j', { running: { jobId: 'j', kind: 'restore' }, queued: [] }), '');
  assert.ok(localBusy('j', { running: null, queued: ['j'] }));
  const state = (at, running) => ({ at, jobs: new Map([['j', { running: true }]]), runner: { running: running ? { jobId: 'j', kind: 'backup' } : null, queued: [] } });   // 잡의 running 은 늘 참 — 재시작 뒤 '정리 대기' 기록이다
  assert.match(edgeBusy('j', { state: state(now, true) }, now), /실행하는 중/);
  assert.equal(edgeBusy('j', { state: state(now - 10 * 60_000, true) }, now), '');
  assert.equal(edgeBusy('j', { state: state(now, false) }, now), '');
  assert.equal(edgeBusy('j', { state: null }, now), '');
  assert.ok(edgeBusy('j', { state: { at: now, runner: { running: null, queued: ['j'] } } }, now));
  assert.ok(edgeBusy('j', { pending: { id: 'x' }, state: null }, now));
});

test('범위 관리자의 기록 — vCenter 마다 읽어 합쳐도 시각 순서이고 상한을 지킨다', async () => {
  const db = await D.actionDb(); const t = Date.now() + 1000;
  for (let i = 0; i < 6; i += 1) D.addLog(db, { at: t + i, keyId: 'k', keyName: 'n', fp: 'f', ip: '', action: 'issues', vcenterId: `z${i % 2}`, target: `줄${i}`, status: 200, outcome: 'run', code: '', reqId: '', note: '' });
  assert.deepEqual(D.listLog(db, { vcenters: ['z0', 'z1'], limit: 4 }).map((r) => r.target), ['줄5', '줄4', '줄3', '줄2']);
  assert.deepEqual(D.listLog(db, { vcenters: [] }), []);
});

test('기록 — 거절까지 건마다 남고 감사 로그에는 키 평문이 없다', async () => {
  const k = issue(); const db = await D.actionDb();
  const before = db.get('SELECT COUNT(*) AS n FROM log').n;
  await call(k, 'POST', '/actions/alarm-mutes', mute({ vcenterId: vc[2] }));
  await call(k, 'POST', '/actions/alarm-mutes', mute({ vcenterId: vc[2] }));
  await call(k, 'POST', '/actions/issues?dryRun=1', { vcenterId: vc[0], title: 't' });
  assert.equal(db.get('SELECT COUNT(*) AS n FROM log').n - before, 3);
  const audit = fs.readFileSync(path.join(config.configDir, 'audit.ndjson'), 'utf8');
  assert.match(audit, /publicapi\.write\.deny/);
  const rows = audit.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const of = (re, a = 'publicapi.write') => rows.find((x) => x.action === a && re.test(x.detail));
  assert.match(of(/음소거 걸기 · 200 실행/).after, /"until"/, '새로 생긴 음소거를 후 값으로 남기지 않습니다');
  assert.match(of(/음소거 풀기 · 200 실행/).before, /"id"/, '사라진 음소거를 전 값으로 남기지 않습니다');
  assert.match(of(/202 접수/).after, /"state":"pending"/);
  assert.match(of(/./, 'apikey.request.approve').before, /"pending"/); assert.match(of(/./, 'apikey.request.reject').after, /"rejected"/);
  assert.ok(!audit.includes(k.plaintext));
});

test('복원 — 쓰기는 켜지거나 넓어지지 않고, 줄인 것이 되돌아가지 않는다', () => {
  const on = { id: 'a', name: 'A', hash: 'h', groups: ['faults'], vcenters: [], expiresAt: 999, writeActions: ['backup-run'], writeVcenters: ['x', 'y'], writeRpm: 60, sourceIps: ['10.0.0.0/8'] };
  const off = { id: 'a', name: 'A', hash: 'h', groups: ['faults'], vcenters: ['x'], expiresAt: null, writeActions: [], writeVcenters: [], sourceIps: [] };
  const small = { ...on, vcenters: ['x'], expiresAt: 500, writeVcenters: ['x'], sourceIps: ['10.0.0.1'], writeRpm: 5 };
  const one = (b, c) => { const r = reconcileApiKeysText(JSON.stringify({ keys: [b] }), c && JSON.stringify({ keys: [c] })); return { k: JSON.parse(r.text).keys[0], r }; };
  assert.equal(one(on, off).k.writeActions, undefined); assert.equal(one(on, off).r.writeStripped, 1);
  assert.deepEqual(one(on, small).k, small);
  assert.deepEqual(one(off, small).k.writeActions, ['backup-run'], '백업 이후 켠 쓰기가 사라졌습니다');
  assert.equal(one(on, null).k.writeActions, undefined, '새 서버 복원이 쓰기를 켰습니다');
  assert.deepEqual(one(on, null).k.groups, ['faults']);
  const forged = reconcileApiKeysText(JSON.stringify({ keys: [on, { ...on, hash: 'evil', fp: 'evil' }] }), JSON.stringify({ keys: [small] }));
  assert.deepEqual(JSON.parse(forged.text).keys.map((k) => k.hash), ['h'], '조작된 백업이 다른 평문에 지금 키의 쓰기 권한을 줬습니다');
  assert.equal(one({ ...on, hash: 'evil' }, small).k.hash, 'h');
  const plain = JSON.stringify({ keys: [{ id: 'r', groups: ['san'] }] });
  assert.equal(reconcileApiKeysText(plain, null).text, plain);
});

test('OpenAPI — 이 키가 할 수 있는 동작만 싣는다', async () => {
  const has = async (k) => Object.keys((await call(k, 'GET', '/openapi.json')).body.paths).filter((p) => p.startsWith('/actions'));
  assert.deepEqual(await has(K.issueApiKey({ name: 'ro', groups: ['faults'] })), []);
  assert.deepEqual(await has(issue({ writeActions: ['issues'] })), ['/actions/issues', '/actions/requests/{id}']);
});

test('저장소를 열 수 없으면 실행하지 않는다(503)', async () => {
  const k = issue();
  D._closeActionDbForTest();
  const was = config.dbDir; config.dbDir = '/nonexistent/dvc-test';
  try {
    const r = await call(k, 'POST', '/actions/alarm-mutes', mute({ message: '저장소 없음' }));
    assert.equal(`${r.status} ${r.body.code}`, '503 unavailable');
    assert.ok(!mutes.listMutes().some((m) => m.sample === '저장소 없음'));
  } finally { config.dbDir = was; D._closeActionDbForTest(); }
});
