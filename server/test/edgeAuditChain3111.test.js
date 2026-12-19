import './_isolateConfig.js';
// v3.111 작업 기록 설계 정렬 — 엣지 → 중앙(A10 이음 · 커서 잃음 · A11 법인 묶음 · A13 첫 전송 보관분 · 보관분 보내기 · A19 엣지 보내기 상태 ·
//   새 엣지 칸의 중앙 정제 화이트리스트). 실제 중앙 라우터(/api/central/audit-report)에 엣지 보내기(agent/auditPush.js)를 붙여 본다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.CENTRAL_TOKEN = 'shared-central-token-3111';

let E; let P; let A; let C; let config; let srv; let base; let issueAgentToken;
const J = (o) => JSON.stringify(o);

before(async () => {
  ({ config } = await import('../src/config.js'));
  // 법인 묶음(A11) 근거 ① — 수집 서버 등록부의 법인 매칭(엣지 이름 = 수집 서버 이름)
  fs.mkdirSync(config.configDir, { recursive: true });
  fs.writeFileSync(path.join(config.configDir, 'collectors.json'), J({ collectors: [{ id: 'c-kr', name: 'corp-edge', url: 'http://127.0.0.1:1', datacenterId: 'kr' }] }));
  const S = await import('../src/datacenter/store.js');
  assert.equal(S.addDatacenter({ id: 'kr', name: '한국 법인' }).ok, true);
  E = await import('../src/central/edgeAudit.js');
  P = await import('../src/agent/auditPush.js');
  A = await import('../src/audit.js');
  C = await import('../src/central/edgeAuditCorp.js');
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
const resetEdgeFiles = () => {
  for (const n of ['audit.ndjson', 'audit-push-cursor.json']) fs.rmSync(path.join(cfg(), n), { force: true });
  fs.rmSync(path.join(cfg(), 'audit-archive'), { recursive: true, force: true });
  A._resetAuditChainForTest();
};
const agentOf = (name) => E.listEdgeAuditAgents().find((a) => a.name === name);
const storedLines = (name) => {
  const dir = path.join(cfg(), 'edge-audit', E.edgeAuditKey(name));
  return fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
};
async function withAgent(name, token, fn) {
  const saved = { ...config.agent };
  Object.assign(config.agent, { centralUrl: base, centralToken: token, name });
  try { return await fn(); } finally { Object.assign(config.agent, saved); }
}

test('정제 화이트리스트 — 새 엣지 칸(전 · 후 값 · 사유 · 묶음 · 합친 기록)은 글자 · 상한만 · 모르는 칸 · 이음(prev)은 저장하지 않는다', () => {
  const now = Date.now();
  const at = new Date(now - 60_000).toISOString();
  const e = E.sanitizeEdgeAuditLine(J({ at, user: 'u', action: 'a', before: '{"x":1}', after: 'y'.repeat(5000), reason: 'r'.repeat(400), batch: 'abcdef012345', batch2: 'x',
    merged: 3, firstAt: at, lastAt: 'nope', targets: ['/a', 5, '/b'], ips: ['1.1.1.1', {}], moreTargets: 2, prev: 'f'.repeat(64), evil: 1 }), 'E', now);
  assert.equal(e.before, '{"x":1}');
  assert.ok(e.after.length < 2100 && e.after.endsWith('…(잘림)'));
  assert.ok(e.reason.length < 320);
  assert.equal(e.batch, 'abcdef012345');
  assert.deepEqual({ merged: e.merged, firstAt: e.firstAt, lastAt: e.lastAt, targets: e.targets, ips: e.ips, moreTargets: e.moreTargets },
    { merged: 3, firstAt: at, lastAt: undefined, targets: ['/a', '/b'], ips: ['1.1.1.1'], moreTargets: 2 });
  for (const k of ['batch2', 'prev', 'evil']) assert.equal(k in e, false, k);
  assert.equal(E.sanitizeEdgeAuditLine(J({ at, batch: 'XYZ', before: 5, merged: -1, targets: ['/x'] }), 'E', now).batch, undefined, '형식이 틀린 묶음 번호');
  const bad = E.sanitizeEdgeAuditLine(J({ at, before: 5, merged: -1, targets: ['/x'] }), 'E', now);
  assert.equal('before' in bad, false); assert.equal('merged' in bad, false); assert.equal('targets' in bad, false, '합친 기록이 아니면 대상 목록도 싣지 않는다');
});

test('A19 — 엣지 보내기 상태 정제: 아는 칸만 · 수는 유한 수 · 엣지 시각은 수신 시각으로 자름', () => {
  const now = Date.now();
  const s = E.sanitizeEdgeAuditStatus({ pending: '12', more: true, from: 'archive', lastOkAt: now + 1e9, lastFailAt: -5, lastFailStatus: 503, lastFailReason: 'x'.repeat(500), failStreak: 2, lostAt: 'abc', backfill: 'weird', evil: 1 }, now);
  assert.deepEqual(s, { recvAt: now, pending: 12, more: true, from: 'archive', lastOkAt: now, lastFailAt: null, lastFailStatus: 503, lastFailReason: s.lastFailReason, failStreak: 2, lostAt: null, backfill: '', intervalMs: null });
  assert.ok(s.lastFailReason.length <= 210);
  assert.equal(E.sanitizeEdgeAuditStatus(null), null);
  assert.equal(E.sanitizeEdgeAuditStatus([1]), null);
  assert.equal(E.sanitizeEdgeAuditStatus({ pending: null }, now).pending, null, '못 읽은 남은 줄 수는 0 이 아니다');
});

test('A10 — 엣지 줄 이음: 이어진 줄은 linked · 엣지에서 줄을 지우면 끊김(brk) · 엣지별 경고 · 되찾기(커서 잃음)는 lost', async () => {
  E._resetEdgeAuditForTest(); P._resetAuditPushForTest(); resetEdgeFiles();
  const tok = issueAgentToken('chain-edge').token;
  for (let i = 0; i < 3; i += 1) A.logAudit({ user: 'e', action: `작업 ${i}` });
  const r1 = await withAgent('chain-edge', tok, () => P.pushAuditNow());
  assert.equal(r1.ok, true, JSON.stringify(r1));
  let ag = agentOf('chain-edge');
  assert.deepEqual({ linked: ag.chain.linked, breaks: ag.chain.breaks, starts: ag.chain.starts }, { linked: 2, breaks: 0, starts: 1 }, '첫 줄은 새로 시작 · 나머지는 이어짐');
  // 엣지에서 아직 보내지 않은 줄 하나를 지운다(변조)
  A.logAudit({ user: 'e', action: '지울 줄' });
  A.logAudit({ user: 'e', action: '그다음 줄' });
  const f = path.join(cfg(), 'audit.ndjson');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').split('\n').filter((l) => !l.includes('지울 줄')).join('\n'));
  const r2 = await withAgent('chain-edge', tok, () => P.pushAuditNow());
  assert.equal(r2.ok, true, JSON.stringify(r2));
  ag = agentOf('chain-edge');
  assert.equal(ag.chain.breaks, 1, '끊김 1곳');
  assert.ok(ag.chain.lastBreakAt);
  const st = storedLines('chain-edge');
  assert.equal(st.find((e) => e.action === '그다음 줄').brk, 1, '끊긴 줄에 표지');
  assert.equal('prev' in st[0], false, '이음 값은 중앙 저장 줄에 싣지 않는다(원문 대조에만)');
  // 조회 정제가 표지를 살린다
  const rd = await E.readEdgeAudit({ key: E.edgeAuditKey('chain-edge'), month: new Date().toISOString().slice(0, 7) });
  assert.equal(rd.items.find((e) => e.action === '그다음 줄').brk, 1);
  // 커서 잃음 — 되찾기 묶음
  const rec = E.ingestEdgeAudit('chain-edge', [J({ at: new Date().toISOString(), user: 'e', action: 'x' })], Date.now(), { recover: true });
  assert.equal(rec.ok, true);
  assert.equal(agentOf('chain-edge').lost.n, 1);
});

test('A19 — 실패한 뒤 붙으면 그 실패 사실과 남은 줄이 중앙에 보인다 · 보낼 줄이 없어도 빈 묶음으로 상태를 올린다', async () => {
  E._resetEdgeAuditForTest(); P._resetAuditPushForTest(); resetEdgeFiles();
  A.logAudit({ user: 'e', action: '하나' });
  const bad = await withAgent('st-edge', 'wrong-token', () => P.pushAuditNow());
  assert.equal(bad.ok, false);
  const tok = issueAgentToken('st-edge').token;
  const ok = await withAgent('st-edge', tok, () => P.pushAuditNow());
  assert.equal(ok.ok, true, JSON.stringify(ok));
  let ag = agentOf('st-edge');
  assert.equal(ag.st.failStreak, 1, '그 전 실패가 실려 왔다');
  assert.ok(ag.st.lastFailStatus >= 400);
  assert.equal(ag.st.pending, 1, '그 묶음을 보낼 때 남은 줄');
  const seen1 = ag.seenAt;
  await new Promise((r) => setTimeout(r, 5));
  const empty = await withAgent('st-edge', tok, () => P.pushAuditNow());
  assert.equal(empty.ok, true);
  assert.equal(empty.sent, 0);
  ag = agentOf('st-edge');
  assert.equal(ag.st.failStreak, 0, '빈 묶음이 상태를 새로 올렸다');
  assert.ok(ag.seenAt >= seen1);
  assert.equal(ag.lines, 1, '빈 묶음은 줄 수를 바꾸지 않는다');
  assert.equal(P.auditPushStatus().history.failStreak, 0);
});

test('A13 — 처음 보내는 엣지는 보관 기간 안의 보관 파일부터 보낸다(기간 밖 달은 보내지 않는다) · 커서에 bf=1', async () => {
  E._resetEdgeAuditForTest(); P._resetAuditPushForTest(); resetEdgeFiles();
  const n = new Date(); const M0 = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1);
  const ago = (k) => { const d = new Date(M0); d.setUTCMonth(d.getUTCMonth() - k); d.setUTCDate(3); return d; };
  const ym = (d) => d.toISOString().slice(0, 7);
  const arc = path.join(cfg(), 'audit-archive');
  fs.mkdirSync(arc, { recursive: true });
  fs.writeFileSync(path.join(arc, `audit-${ym(ago(48))}.ndjson`), `${J({ at: ago(48).toISOString(), user: 'o', action: '4년 전' })}\n`);
  fs.writeFileSync(path.join(arc, `audit-${ym(ago(20))}.ndjson`), `${J({ at: ago(20).toISOString(), user: 'o', action: '20달 전' })}\n`);
  A.logAudit({ user: 'o', action: '지금' });
  const pend = await P.pendingLines(null);
  assert.equal(pend.from, 'start');
  assert.deepEqual(pend.lines.map((l) => JSON.parse(l).action), ['20달 전', '지금']);
  const tok = issueAgentToken('first-edge').token;
  const r = await withAgent('first-edge', tok, () => P.pushAuditNow());
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.sent, 2);
  assert.equal(P.readCursorState().cursor.bf, 1, '처음 보낸 엣지는 보관분 보내기가 필요 없다');
  assert.equal(agentOf('first-edge').firstAt, ago(20).toISOString(), '중앙은 가장 이른 작업 시각을 안다');
});

test('A13 후속 — 예전 판 커서(bf 없음) 엣지는 중앙 firstAt 보다 앞선 보관분을 한 번 보낸다(bf 표지 · 마지막 해시 불변 · 끝나면 bf=1)', async () => {
  E._resetEdgeAuditForTest(); P._resetAuditPushForTest(); resetEdgeFiles();
  const n = new Date(); const M0 = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1);
  const ago = (k) => { const d = new Date(M0); d.setUTCMonth(d.getUTCMonth() - k); d.setUTCDate(3); return d; };
  const arc = path.join(cfg(), 'audit-archive');
  fs.mkdirSync(arc, { recursive: true });
  // 보관 줄도 이음(prev)을 가진다 — 예전에 이 엣지가 쓴 줄(앞 줄은 더 오래된 보관분이라 중앙이 모른다)
  const o1 = J({ at: ago(10).toISOString(), user: 'o', action: '옛 보관 1', prev: 'b'.repeat(64) });
  const o2 = J({ at: ago(10).toISOString(), user: 'o', action: '옛 보관 2', prev: A.auditLineHash(o1) });
  fs.writeFileSync(path.join(arc, `audit-${ago(10).toISOString().slice(0, 7)}.ndjson`), `${o1}\n${o2}\n`);
  for (let i = 0; i < 2; i += 1) A.logAudit({ user: 'o', action: `새 ${i}` });
  const tok = issueAgentToken('old-edge').token;
  // v3.110 판 엣지처럼 — 지금 파일만 보낸 뒤의 커서(bf 없음)를 만든다
  const cur = fs.readFileSync(path.join(cfg(), 'audit.ndjson'), 'utf8').split('\n').filter(Boolean);
  const r0 = E.ingestEdgeAudit('old-edge', cur, Date.now());
  assert.equal(r0.accepted, 2);
  fs.writeFileSync(path.join(cfg(), 'audit-push-cursor.json'), J({ h: P.lineHash(cur[1]), w: cur.map(P.lineHash), at: JSON.parse(cur[1]).at }));
  const lastBefore = JSON.parse(fs.readFileSync(path.join(cfg(), 'edge-audit', 'agents.json'), 'utf8'))[E.edgeAuditKey('old-edge')].chain.last;
  const r = await withAgent('old-edge', tok, () => P.pushAuditNow());
  assert.equal(r.ok, true, JSON.stringify(r));
  const st = storedLines('old-edge');
  const bf = st.filter((e) => e.bf === 1).map((e) => e.action);
  assert.deepEqual(bf, ['옛 보관 1', '옛 보관 2']);
  const ag = agentOf('old-edge');
  assert.equal(ag.backfilled, 2);
  assert.equal(ag.firstAt, ago(10).toISOString());
  assert.equal(ag.chain.breaks, 0, '보관분은 이음 대조를 흐트러뜨리지 않는다');
  const idx = JSON.parse(fs.readFileSync(path.join(cfg(), 'edge-audit', 'agents.json'), 'utf8'))[E.edgeAuditKey('old-edge')];
  assert.equal(idx.chain.last, lastBefore, '마지막 해시는 그대로');
  assert.equal(P.readCursorState().cursor.bf, 1);
  assert.equal(P.auditPushStatus().history.backfill, 'done');
  // 다시 돌려도 보관분을 또 보내지 않는다
  const again = await withAgent('old-edge', tok, () => P.pushAuditNow());
  assert.equal(again.sent, 0);
  assert.equal(storedLines('old-edge').filter((e) => e.bf === 1).length, 2);
});

test('A11 — 엣지 → 법인 묶음: 수집 서버 등록부의 법인 매칭 · 근거 없는 엣지는 법인 모름(지어내지 않는다)', () => {
  const resolve = C.edgeAuditCorpResolver();
  assert.deepEqual(resolve('corp-edge').corps, [{ id: 'kr', name: '한국 법인', basis: ['collector'] }]);
  assert.deepEqual(resolve('CORP-EDGE').corps.map((c) => c.id), ['kr'], '이름은 대소문자 무시');
  assert.deepEqual(resolve('nobody').corps, []);
  const g = C.groupEdgesByCorp([
    { key: 'a1', name: 'corp-edge', months: ['2026-11', '2026-12'] },
    { key: 'a2', name: 'nobody', months: ['2026-12'] },
    { key: 'a3', name: '', months: [] },
  ], resolve);
  assert.deepEqual(g.corps.map((c) => [c.id, c.keys]), [['kr', ['a1']], [C.UNKNOWN_CORP, ['a2', 'a3']]], '법인 모름은 맨 뒤');
  assert.deepEqual(g.corps[0].months, ['2026-12', '2026-11']);
  assert.deepEqual(g.edges[0].corps.map((c) => c.id), ['kr']);
  assert.deepEqual(g.edges[1].corps, []);
  // 두 근거가 다른 법인을 말하면 둘 다(엣지 하나가 여러 법인)
  const two = C.groupEdgesByCorp([{ key: 'b', name: 'x', months: [] }], () => ({ corps: [{ id: 'p', name: 'P', basis: ['vcenter'] }, { id: 'q', name: 'Q', basis: ['collector'] }] }));
  assert.deepEqual(two.corps.map((c) => c.keys), [['b'], ['b']]);
});

test('A11 — 법인 보기는 그 법인 엣지들의 한 달을 합쳐 최신 먼저 · 줄마다 엣지', async () => {
  E._resetEdgeAuditForTest();
  const now = Date.now();
  const at = (s) => new Date(now - s * 1000).toISOString();
  E.ingestEdgeAudit('m-edge-1', [J({ at: at(30), user: 'a', action: '첫째' }), J({ at: at(10), user: 'a', action: '셋째' })], now);
  E.ingestEdgeAudit('m-edge-2', [J({ at: at(20), user: 'b', action: '둘째' })], now);
  const keys = ['m-edge-1', 'm-edge-2'].map(E.edgeAuditKey);
  const r = await E.readEdgeAuditMany({ keys, month: new Date(now).toISOString().slice(0, 7) });
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((e) => [e.action, e.agent]), [['셋째', 'm-edge-1'], ['둘째', 'm-edge-2'], ['첫째', 'm-edge-1']]);
  assert.equal((await E.readEdgeAuditMany({ keys, month: 'bad' })).ok, false);
});
