import './_isolateConfig.js';
// v3.111 작업 기록 설계 정렬 — 반증 결함 1~10 재발 방지(재현 시나리오를 그대로 고정).
//   1 보관분 보내기가 한 주기 예산을 넘으면 나머지를 빠뜨리고 '끝남' · 2 커서 파일을 잃으면 3년치를 다시 보냄 · 3 요청 문맥이 타이머로 샘 ·
//   4 부분 읽기가 최신 쪽을 버림 · 6 이음 검사 조각 · 동시 1건 · 7 비밀번호만 바꾼 저장 · 9 키 변경 기록 보관분 기억 · 10 엣지 주기 정제.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.CENTRAL_TOKEN = 'shared-central-token-3111r';

let E; let P; let A; let config; let srv; let base; let issueAgentToken; let AC;
const J = (o) => JSON.stringify(o);

before(async () => {
  ({ config } = await import('../src/config.js'));
  fs.mkdirSync(config.configDir, { recursive: true });
  E = await import('../src/central/edgeAudit.js');
  P = await import('../src/agent/auditPush.js');
  A = await import('../src/audit.js');
  AC = await import('../src/auditChange.js');
  const express = (await import('express')).default;
  const { centralRouter } = await import('../src/routes/central.js');
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/central', centralRouter);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}`;
  ({ issueAgentToken } = await import('../src/central/agentTokens.js'));
});
after(() => { srv?.close(); });

const cfg = () => config.configDir;
const arcDir = () => path.join(cfg(), 'audit-archive');
const resetEdgeFiles = () => {
  for (const n of ['audit.ndjson', 'audit-push-cursor.json']) fs.rmSync(path.join(cfg(), n), { force: true });
  fs.rmSync(arcDir(), { recursive: true, force: true });
  A._resetAuditChainForTest();
};
const storedLines = (name) => {
  const dir = path.join(cfg(), 'edge-audit', E.edgeAuditKey(name));
  let fsx = [];
  try { fsx = fs.readdirSync(dir).filter((f) => f.endsWith('.ndjson')); } catch { return []; }
  return fsx.flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
};
const agentOf = (name) => E.listEdgeAuditAgents().find((a) => a.name === name);
async function withAgent(name, token, fn) {
  const saved = { ...config.agent };
  Object.assign(config.agent, { centralUrl: base, centralToken: token, name });
  try { return await fn(); } finally { Object.assign(config.agent, saved); }
}
const monthAgo = (k) => { const n = new Date(); const d = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1)); d.setUTCMonth(d.getUTCMonth() - k); d.setUTCDate(3); return d; };

test('반증 1 — 보관분이 한 주기 예산(약 4,800줄)을 넘어도 기준 시각을 커서(bfUntil)에 고정해 끝까지 보낸다', async () => {
  E._resetEdgeAuditForTest(); P._resetAuditPushForTest(); resetEdgeFiles();
  fs.mkdirSync(arcDir(), { recursive: true });
  const d = monthAgo(6);
  const N = 6000;
  const rows = [];
  for (let i = 0; i < N; i += 1) rows.push(J({ at: new Date(d.getTime() + i * 1000).toISOString(), user: 'o', action: `옛 ${i}` }));
  fs.writeFileSync(path.join(arcDir(), `audit-${d.toISOString().slice(0, 7)}.ndjson`), rows.join('\n') + '\n');
  for (let i = 0; i < 2; i += 1) A.logAudit({ user: 'o', action: `새 ${i}` });
  const cur = fs.readFileSync(path.join(cfg(), 'audit.ndjson'), 'utf8').split('\n').filter(Boolean);
  assert.equal(E.ingestEdgeAudit('bf-edge', cur, Date.now()).accepted, 2);
  // v3.110 판 커서(bf 없음)
  fs.writeFileSync(path.join(cfg(), 'audit-push-cursor.json'), J({ h: P.lineHash(cur[1]), w: cur.map(P.lineHash), at: JSON.parse(cur[1]).at }));
  const tok = issueAgentToken('bf-edge').token;
  for (let k = 0; k < 4; k += 1) {
    const r = await withAgent('bf-edge', tok, () => P.pushAuditNow());
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  const bf = storedLines('bf-edge').filter((e) => e.bf === 1);
  assert.equal(new Set(bf.map((e) => e.action)).size, N, `보관분 ${N}줄이 모두 중앙에 있어야 한다(받은 ${bf.length})`);
  assert.equal(P.readCursorState().cursor.bf, 1);
  assert.equal(P.auditPushStatus().history.backfill, 'done');
});

test('반증 2 — 커서 파일을 잃어도 중앙의 마지막 해시(lastHash)로 위치를 되찾는다(중복 · 거짓 이음 경고 없음)', async () => {
  E._resetEdgeAuditForTest(); P._resetAuditPushForTest(); resetEdgeFiles();
  for (let i = 0; i < 6; i += 1) A.logAudit({ user: 'o', action: `줄 ${i}` });
  const tok = issueAgentToken('lost-edge').token;
  const r1 = await withAgent('lost-edge', tok, () => P.pushAuditNow());
  assert.equal(r1.sent, 6);
  fs.rmSync(path.join(cfg(), 'audit-push-cursor.json'));
  A.logAudit({ user: 'o', action: '줄 6' });
  const r2 = await withAgent('lost-edge', tok, () => P.pushAuditNow());
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.equal(r2.sent, 1, '새 줄 하나만 보낸다');
  assert.equal(storedLines('lost-edge').length, 7, '중앙 중복 없음');
  const ag = agentOf('lost-edge');
  assert.equal(ag.chain.starts, 1, '이음이 새로 시작됐다는 거짓 경고 없음');
  assert.equal(ag.chain.breaks, 0);
});

test('반증 2 후속 — 중앙이 받은 마지막 줄이 엣지에 없으면(엣지 파일이 바뀜) 지금 파일만 되찾기로 보낸다(3년치 재전송 없음)', async () => {
  E._resetEdgeAuditForTest(); P._resetAuditPushForTest(); resetEdgeFiles();
  const tok = issueAgentToken('gone-edge').token;
  for (let i = 0; i < 3; i += 1) A.logAudit({ user: 'o', action: `먼저 ${i}` });
  await withAgent('gone-edge', tok, () => P.pushAuditNow());
  // 엣지 파일 · 커서를 모두 잃고, 보관 파일만 남은 상태
  resetEdgeFiles();
  fs.mkdirSync(arcDir(), { recursive: true });
  const d = monthAgo(3);
  fs.writeFileSync(path.join(arcDir(), `audit-${d.toISOString().slice(0, 7)}.ndjson`), `${J({ at: d.toISOString(), user: 'o', action: '옛 보관' })}\n`);
  A.logAudit({ user: 'o', action: '새로' });
  const r = await withAgent('gone-edge', tok, () => P.pushAuditNow());
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.from, 'lost');
  const st = storedLines('gone-edge');
  assert.ok(st.some((e) => e.action === '새로'));
  assert.equal(st.filter((e) => /^먼저/.test(e.action)).length, 3, '이미 받은 줄을 다시 쌓지 않는다');
  // 중앙 firstAt 보다 오래된 보관 줄은 중앙에 없는 줄이다 — 보관분 보내기(bf)로 한 번 간다(중복이 아니다)
  assert.deepEqual(st.filter((e) => e.action === '옛 보관').map((e) => e.bf), [1]);
});

test('반증 3 — 요청 안에서 무장된 타이머의 나중 시스템 줄에는 그 요청의 사유 · 묶음 번호가 붙지 않는다', async () => {
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  let fired = null;
  const done = new Promise((r) => { fired = r; });
  app.post('/x', A.auditMiddleware, (req, res) => {
    setTimeout(() => { A.logAudit({ user: 'system', action: '나중 시스템 작업 3111r' }); fired(); }, 30);
    res.json({ ok: true });
  });
  const s = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  try {
    const res = await fetch(`http://127.0.0.1:${s.address().port}/x`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: J({ reason: '사용자 A 의 사유' }) });
    assert.equal(res.status, 200);
    await done;
  } finally { s.close(); }
  const lines = fs.readFileSync(path.join(cfg(), 'audit.ndjson'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const sys = lines.find((e) => e.action === '나중 시스템 작업 3111r');
  assert.ok(sys);
  assert.equal(sys.reason, undefined, `사유가 샜다: ${sys.reason}`);
  const req = lines.find((e) => e.target === '/x');
  if (req && req.batch && sys.batch) assert.notEqual(sys.batch, req.batch, '묶음 번호가 샜다');
});

test('반증 4 — 바이트 상한에 닿으면 오래된 쪽을 버리고 최신(지금 파일)은 반드시 읽는다(기간 조회 · 이음 검사)', async () => {
  resetEdgeFiles();
  fs.mkdirSync(arcDir(), { recursive: true });
  const d = monthAgo(2);
  const big = [];
  for (let i = 0; i < 3000; i += 1) big.push(J({ at: new Date(d.getTime() + i).toISOString(), user: 'o', action: `옛 ${i}`, detail: 'x'.repeat(40) }));
  fs.writeFileSync(path.join(arcDir(), `audit-${d.toISOString().slice(0, 7)}.ndjson`), big.join('\n') + '\n');
  A.logAudit({ user: 'o', action: '오늘 작업 3111r' });
  const from = new Date(d.getTime() - 86_400_000).toISOString(); const to = new Date(Date.now() + 60_000).toISOString();
  const r = await A.searchAuditRange({ from, to, limit: 10 }, { maxBytes: 100_000 });
  assert.equal(r.ok, true);
  assert.equal(r.partial, true);
  assert.ok(r.items.some((e) => e.action === '오늘 작업 3111r'), '오늘 줄이 빠졌다');
  assert.deepEqual(r.skipped, [d.toISOString().slice(0, 7)]);
  const v = await A.verifyAuditFiles({ maxBytes: 100_000 });
  assert.equal(v.ok, true);
  assert.equal(v.files, 1, '지금 파일은 검사한다');
  assert.equal(v.partial, true);
  assert.ok(v.lines >= 1);
});

test('반증 6 — 이음 검사는 조각으로 나눠도 끊긴 줄 번호가 맞고, 동시에 두 번 돌지 않는다', async () => {
  resetEdgeFiles();
  for (let i = 0; i < 4500; i += 1) A.logAudit({ user: 'o', action: `줄 ${i}` });
  const f = path.join(cfg(), 'audit.ndjson');
  const ls = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
  ls.splice(3000, 1);   // 3,001번째 줄을 지운다 → 새 3,001번째 줄의 prev 가 어긋난다
  fs.writeFileSync(f, ls.join('\n') + '\n');
  const [a, b] = await Promise.all([A.verifyAuditFiles(), A.verifyAuditFiles()]);
  const ok = [a, b].find((x) => x.ok); const busy = [a, b].find((x) => !x.ok);
  assert.ok(ok && busy, '하나는 돌고 하나는 busy');
  assert.equal(busy.code, 'busy');
  assert.equal(ok.breaks.length, 1);
  assert.equal(ok.breaks[0].line, 3001);
  assert.equal(ok.lines, 4499);
});

test('반증 7 — 비밀번호만 바꾼 저장도 후 값에 「(바뀜)」 이 남는다(값은 싣지 않는다)', () => {
  const prev = { id: 'p1', host: 'h', hasPassword: true };
  const f0 = AC.auditChangeFields(prev, { ...prev });
  assert.deepEqual(f0, {}, '가린 판본끼리는 바뀐 것이 없다(예전 결함)');
  const f = AC.withSecretChanges(f0, { id: 'p1', password: 'S3cret!' }, ['password']);
  assert.equal(JSON.parse(f.after).password, AC.CHANGED_SECRET);
  assert.equal(JSON.stringify(f).includes('S3cret'), false);
  // 반증 2차-5: 등록부는 '********' 도 새 비밀번호로 저장한다 — 기록도 바뀜
  assert.equal(JSON.parse(AC.withSecretChanges(f0, { password: '********' }, ['password']).after).password, AC.CHANGED_SECRET);
  assert.deepEqual(AC.withSecretChanges(f0, { password: '' }, ['password']), {});
  const g = AC.withSecretChanges(AC.auditChangeFields(prev, { ...prev, host: 'h2', hasPassword: false }), {}, ['password'], ['password']);
  assert.equal(JSON.parse(g.after).password, AC.CHANGED_SECRET, '접속처 변경으로 버린 비밀도 바뀜');
  assert.equal(JSON.parse(g.after).host, 'h2');
});

test('반증 9 — 키 변경 기록 조회는 바뀌지 않은 보관 파일의 결과를 기억해 다시 읽지 않는다', async () => {
  resetEdgeFiles();
  fs.mkdirSync(arcDir(), { recursive: true });
  const d = monthAgo(4);
  const f = path.join(arcDir(), `audit-${d.toISOString().slice(0, 7)}.ndjson`);
  fs.writeFileSync(f, `${J({ at: d.toISOString(), user: 'o', action: 'SSH 키 교체 A' })}\n`);
  const T = Math.floor(Date.now() / 1000) - 100;
  fs.utimesSync(f, T, T);   // 정수 초 — 다시 맞출 때 밀리초 아래가 어긋나지 않게
  const r1 = await A.listAuditByActionPrefix(['SSH 키'], { limit: 5 });
  assert.deepEqual(r1.map((e) => e.action), ['SSH 키 교체 A']);
  // 크기 · 수정 시각이 같으면 기억한 결과 — 내용만 바꿔 다시 읽지 않았음을 본다
  fs.writeFileSync(f, `${J({ at: d.toISOString(), user: 'o', action: 'SSH 키 교체 B' })}\n`);
  fs.utimesSync(f, T, T);
  const r2 = await A.listAuditByActionPrefix(['SSH 키'], { limit: 5 });
  assert.deepEqual(r2.map((e) => e.action), ['SSH 키 교체 A'], '기억한 결과를 썼다');
  // 바뀌면(수정 시각) 다시 읽는다
  fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
  const r3 = await A.listAuditByActionPrefix(['SSH 키'], { limit: 5 });
  assert.deepEqual(r3.map((e) => e.action), ['SSH 키 교체 B']);
});

test('반증 10 — 엣지 보내기 주기(intervalMs)는 정제해 받는다(1초 ~ 1일 · 모르면 null)', () => {
  const now = Date.now();
  assert.equal(E.sanitizeEdgeAuditStatus({ intervalMs: 60_000 }, now).intervalMs, 60_000);
  assert.equal(E.sanitizeEdgeAuditStatus({ intervalMs: 5 }, now).intervalMs, 1000);
  assert.equal(E.sanitizeEdgeAuditStatus({ intervalMs: 1e12 }, now).intervalMs, 86_400_000);
  assert.equal(E.sanitizeEdgeAuditStatus({ intervalMs: 'x' }, now).intervalMs, null);
  assert.equal(E.sanitizeEdgeAuditStatus({}, now).intervalMs, null);
});

test('반증 2차-1 — 응답(202) 뒤 그 요청 사용자로 남기는 완료 줄은 같은 묶음 · 사유를 갖고, 다른 사용자(system) 줄에는 붙지 않는다', async () => {
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { username: 'opA' }; next(); });
  let fired = null;
  const done = new Promise((r) => { fired = r; });
  app.post('/job', A.auditMiddleware, (req, res) => {
    res.status(202).json({ ok: true });
    setTimeout(() => { A.logAudit({ user: 'opA', action: '작업 완료 3111r2' }); A.logAudit({ user: 'system', action: '시스템 3111r2' }); fired(); }, 30);
  });
  const s = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  try {
    const res = await fetch(`http://127.0.0.1:${s.address().port}/job`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: J({ reason: '변경 요청 CHG-1' }) });
    assert.equal(res.status, 202);
    await done;
  } finally { s.close(); }
  const lines = fs.readFileSync(path.join(cfg(), 'audit.ndjson'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const mw = lines.find((e) => e.target === '/job');
  const fin = lines.find((e) => e.action === '작업 완료 3111r2');
  const sys = lines.find((e) => e.action === '시스템 3111r2');
  assert.ok(mw && fin && sys);
  assert.equal(fin.reason, '변경 요청 CHG-1'); assert.equal(fin.batch, mw.batch, '같은 묶음');
  assert.equal(sys.reason, undefined); assert.notEqual(sys.batch, mw.batch);
});

test('반증 2차-2 — 커서를 되찾으면 보관분 보내기를 다시 돌리지 않는다(같은 시각 줄 중복 없음)', async () => {
  E._resetEdgeAuditForTest(); P._resetAuditPushForTest(); resetEdgeFiles();
  fs.mkdirSync(arcDir(), { recursive: true });
  const d = monthAgo(2);
  fs.writeFileSync(path.join(arcDir(), `audit-${d.toISOString().slice(0, 7)}.ndjson`), [0, 1, 2].map((i) => J({ at: new Date(d.getTime() + i).toISOString(), user: 'o', action: `옛 ${i}` })).join('\n') + '\n');
  A.logAudit({ user: 'o', action: '지금 0' });
  const tok = issueAgentToken('rebf-edge').token;
  await withAgent('rebf-edge', tok, () => P.pushAuditNow());
  fs.rmSync(path.join(cfg(), 'audit-push-cursor.json'));
  const r = await withAgent('rebf-edge', tok, () => P.pushAuditNow());
  assert.equal(r.ok, true, JSON.stringify(r));
  const acts = storedLines('rebf-edge').map((e) => e.action);
  assert.equal(acts.filter((a) => a === '옛 0').length, 1, `중복: ${J(acts)}`);
  assert.equal(P.readCursorState().cursor.bf, 1);
});

test('반증 2차-4 — 옛 기간 조회에서 기간과 겹치지 않는 지금 파일이 예산을 먼저 차지하지 않는다', async () => {
  resetEdgeFiles();
  fs.mkdirSync(arcDir(), { recursive: true });
  const d = monthAgo(6);
  const old = [];
  for (let i = 0; i < 500; i += 1) old.push(J({ at: new Date(d.getTime() + i).toISOString(), user: 'o', action: `옛 ${i}`, detail: 'x'.repeat(60) }));
  const f = path.join(arcDir(), `audit-${d.toISOString().slice(0, 7)}.ndjson`);
  fs.writeFileSync(f, old.join('\n') + '\n');
  for (let i = 0; i < 900; i += 1) A.logAudit({ user: 'o', action: `새 ${i}`, detail: 'y'.repeat(60) });
  const curSize = fs.statSync(path.join(cfg(), 'audit.ndjson')).size;
  const max = Math.max(curSize, fs.statSync(f).size) + 10;
  const day = d.toISOString().slice(0, 10);
  const r = await A.searchAuditRange({ from: `${day}T00:00:00.000Z`, to: `${day}T23:59:59.999Z`, limit: 5 }, { maxBytes: max });
  assert.equal(r.ok, true);
  assert.equal(r.partial, false, J({ skipped: r.skipped }));
  assert.ok(r.total >= 500);
});

test('반증 3차-2 — 커서를 잃고 지금 파일도 비었으면(줄 0) 상태는 「잃음」 · lostAt 을 올리고, 같은 잃음을 매 주기 새 시각으로 다시 올리지 않는다', async () => {
  E._resetEdgeAuditForTest(); P._resetAuditPushForTest(); resetEdgeFiles();
  const tok = issueAgentToken('empty-lost-edge').token;
  for (let i = 0; i < 2; i += 1) A.logAudit({ user: 'o', action: `먼저 ${i}` });
  await withAgent('empty-lost-edge', tok, () => P.pushAuditNow());
  resetEdgeFiles();
  fs.writeFileSync(path.join(cfg(), 'audit.ndjson'), '');
  const r = await withAgent('empty-lost-edge', tok, () => P.pushAuditNow());
  assert.equal(r.ok, true, J(r));
  assert.equal(r.from, 'lost');
  const st1 = agentOf('empty-lost-edge').st;
  assert.equal(st1.from, 'lost', `상태가 'start' 로 남으면 안 된다: ${J(st1)}`);
  assert.equal(st1.pending, 0);
  assert.ok(st1.lostAt, `lostAt 이 올라가야 한다: ${J(st1)}`);
  await new Promise((res) => setTimeout(res, 5));
  await withAgent('empty-lost-edge', tok, () => P.pushAuditNow());
  assert.equal(agentOf('empty-lost-edge').st.lostAt, st1.lostAt, '같은 잃음은 한 번만 시각을 남긴다');
});

test('반증 3차-3 — 스토리지 저장의 비밀 「(바뀜)」 은 등록부가 실제로 저장한 키만(비아이실론 opPassword · 계정 없이 보낸 opPassword 는 아니다) · 목록은 응답에 없다', async () => {
  const reg = await import('../src/storage/registry.js');
  const a = reg.saveDevice({ type: 'powerstore', name: 'u-3r', host: '10.9.9.31', username: 'admin', password: 'pw1', opUsername: 'op', opPassword: 'x' });
  assert.deepEqual(a.changedSecrets, ['password'], '비아이실론은 opPassword 를 저장하지 않는다');
  const b = reg.saveDevice({ id: a.id, type: 'powerstore', name: 'u-3r', host: '10.9.9.31', username: 'admin', password: '' });
  assert.deepEqual(b.changedSecrets, []);
  const c = reg.saveDevice({ type: 'isilon', name: 'i-3r', host: '10.9.9.32', username: 'admin', password: '', opUsername: '', opPassword: 'y' });
  assert.deepEqual(c.changedSecrets, [], '변경용 계정 이름 없이 보낸 비밀번호는 저장하지 않는다');
  const d = reg.saveDevice({ id: c.id, type: 'isilon', name: 'i-3r', host: '10.9.9.32', username: 'admin', opUsername: 'op', opPassword: 'y' });
  assert.deepEqual(d.changedSecrets, ['opPassword']);
  // 계정 이름을 보내지 않으면 이전 계정을 쓴다 — 그때 보낸 비밀번호는 저장되고 「(바뀜)」 이다
  const e = reg.saveDevice({ id: c.id, type: 'isilon', name: 'i-3r', host: '10.9.9.32', username: 'admin', opPassword: 'z' });
  assert.deepEqual(e.changedSecrets, ['opPassword']);
  const f = AC.withSecretChanges({ after: J({ name: 'u-3r' }) }, {}, [], [...a.changedSecrets]);
  assert.equal(JSON.parse(f.after).password, '(바뀜)');
  const src = fs.readFileSync(new URL('../src/routes/api/storageMon.js', import.meta.url), 'utf8');
  assert.match(src, /const \{ changedSecrets = \[\], \.\.\.d \} = saveDevice\(req\.body/, '응답 device 에서 목록을 뺀다');
});
