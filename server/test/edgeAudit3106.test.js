import './_isolateConfig.js';
// v3.106.0(결정 D11 · D12 — 엣지 작업 기록 중앙 수집): 중앙 저장소(central/edgeAudit.js) · 엣지 보내기(agent/auditPush.js) ·
//   중앙 수신 라우트(/api/central/audit-report) · 관리자 조회(/api/admin/audit/edges) 를 실제로 부른다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const TOKEN = 'shared-central-token-3106';
process.env.CENTRAL_TOKEN = TOKEN;
process.env.EDGE_AUDIT_MONTH_MAX_BYTES = '60000';

let E; let P; let config; let srv; let base; let AGENT_TOKEN;
const line = (o) => JSON.stringify(o);
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');

before(async () => {
  ({ config } = await import('../src/config.js'));
  E = await import('../src/central/edgeAudit.js');
  P = await import('../src/agent/auditPush.js');
  const express = (await import('express')).default;
  const { centralRouter } = await import('../src/routes/central.js');
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/central', centralRouter);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}`;
  const { issueAgentToken } = await import('../src/central/agentTokens.js');
  AGENT_TOKEN = issueAgentToken('edge-pl').token;
});
after(() => { srv?.close(); });

test('정제 — 아는 칸만 · 글자만 · 수신 시각(recvAt) · 기간 밖 엣지 시각은 수신 시각으로 적고 원본은 edgeAt · 결과는 아는 값만', () => {
  const now = Date.parse('2026-12-19T10:00:00.000Z');
  const e = E.sanitizeEdgeAuditLine(line({ at: '2026-12-19T09:00:00.000Z', user: 'kim', action: '사용자 추가', target: 't', detail: 'd', ip: '1.2.3.4', evil: 'x', result: 'denied', status: '403' }), '엣지A', now);
  assert.deepEqual(e, { at: '2026-12-19T09:00:00.000Z', recvAt: '2026-12-19T10:00:00.000Z', agent: '엣지A', user: 'kim', action: '사용자 추가', target: 't', detail: 'd', ip: '1.2.3.4', result: 'denied', status: '403' });
  const f = E.sanitizeEdgeAuditLine(line({ at: '2027-01-01T00:00:00.000Z', user: { username: 'x' }, action: 5, result: 'weird' }), 'A', now);
  assert.equal(f.at, new Date(now).toISOString(), '미래 시각은 수신 시각으로');
  assert.equal(f.edgeAt, '2027-01-01T00:00:00.000Z', '엣지 원본 시각은 따로');
  assert.equal(f.user, 'unknown'); assert.equal(f.action, ''); assert.equal(f.result, undefined);
  // 반증 H1 · H2: 1970 · 음수 연도 · 보관 기간 밖 과거 = 수신 시각
  for (const at of ['1970-01-01T00:00:05Z', '-000100-05-01T00:00:00Z', '2020-01-01T00:00:00Z']) {
    const p = E.sanitizeEdgeAuditLine(line({ at, user: 'u' }), 'A', now, 1095);
    assert.equal(p.at, new Date(now).toISOString(), at); assert.ok(p.edgeAt, at);
  }
  assert.equal(E.sanitizeEdgeAuditLine(line({ at: '2025-01-01T00:00:00Z' }), 'A', now, 1095).at, '2025-01-01T00:00:00.000Z', '기간 안 과거는 엣지 시각');
  assert.equal(E.sanitizeEdgeAuditLine('not json', 'A', now), null);
  assert.equal(E.sanitizeEdgeAuditLine('[1,2]', 'A', now), null);
  assert.equal(E.sanitizeEdgeAuditLine({ at: 'x' }, 'A', now), null, '문자열이 아니면 버림');
  assert.equal(E.sanitizeEdgeAuditLine('x'.repeat(E.EDGE_AUDIT_LINE_MAX + 1), 'A', now), null);
  // 반증 L1: 제어문자 이스케이프로 커진 정상 엣지 줄도 받는다
  const ctl = line({ at: '2026-12-19T09:00:00Z', action: 'a'.repeat(1000), target: '\u0001'.repeat(1000), detail: '\u0002'.repeat(1000), user: 'u' });
  assert.ok(ctl.length > 12000); assert.ok(E.sanitizeEdgeAuditLine(ctl, 'A', now));
  const g = E.sanitizeEdgeAuditLine(line({ at: '2026-12-19T09:00:00Z', detail: 'y'.repeat(5000) }), 'A', now);
  assert.ok(g.detail.length < 1100 && g.detail.endsWith('…(잘림)'), '칸 상한 · 잘림 표시');
});

test('받기 — 수신 달 파일 · 같은 묶음 재전송(묶음 id) 버림 · 같은 줄 두 개는 둘 다 · 되찾기만 줄 중복 버림 · 묶음 상한', () => {
  E._resetEdgeAuditForTest();
  const now = Date.parse('2026-12-19T10:00:00.000Z');
  const ls = [line({ at: '2026-11-30T23:59:00.000Z', user: 'a', action: 'x' }), line({ at: '1970-01-01T00:00:00.000Z', user: 'b', action: 'y' })];
  const bid = sha1('batch-1');
  const r = E.ingestEdgeAudit('Edge-K', ls, now, { batchId: bid });
  assert.deepEqual({ ok: r.ok, accepted: r.accepted, duplicate: r.duplicate }, { ok: true, accepted: 2, duplicate: 0 });
  const dir = path.join(config.configDir, 'edge-audit', E.edgeAuditKey('edge-k'));
  assert.deepEqual(fs.readdirSync(dir), ['audit-2026-12.ndjson'], '달 파일은 수신 달 하나(엣지 시각이 1970 이어도)');
  const replay = E.ingestEdgeAudit('EDGE-K', ls, now, { batchId: bid });
  assert.deepEqual({ replay: replay.replay, accepted: replay.accepted, duplicate: replay.duplicate }, { replay: true, accepted: 0, duplicate: 2 });
  const same = line({ at: '2026-12-02T00:00:00.000Z', user: 'c', action: '같은 작업' });
  const two = E.ingestEdgeAudit('edge-k', [same, same], now, { batchId: sha1('batch-2') });
  assert.equal(two.accepted, 2, '같은 밀리초 · 같은 내용 두 작업은 둘 다 기록(반증 M1a)');
  const rec = E.ingestEdgeAudit('edge-k', [same, ls[0], line({ at: '2026-12-03T00:00:00.000Z', user: 'new' })], now, { batchId: sha1('batch-3'), recover: true });
  assert.deepEqual({ accepted: rec.accepted, duplicate: rec.duplicate }, { accepted: 1, duplicate: 2 }, '되찾기는 최근에 받은 줄을 버린다');
  const many = Array.from({ length: 205 }, (_, i) => line({ at: '2026-12-03T00:00:00.000Z', user: 'u', action: `a${i}` }));
  const m = E.ingestEdgeAudit('edge-k', many, now);
  assert.equal(m.truncated, 5); assert.equal(m.accepted, 200);
  const ag = E.listEdgeAuditAgents().find((a) => a.key === E.edgeAuditKey('Edge-K'));
  assert.equal(ag.name, 'edge-k'); assert.equal(ag.lines, 205); assert.deepEqual(ag.months, ['2026-12']);
  const rd = fs.readFileSync(path.join(dir, 'audit-2026-12.ndjson'), 'utf8').split('\n')[1];
  assert.equal(JSON.parse(rd).recvAt, '2026-12-19T10:00:00.000Z', '모든 줄에 수신 시각');
});

test('상한 — 한 달 파일이 상한을 넘으면 받지 않고(full) 붙이지 않으며 색인 · 목록에 표지 · 다음 수신 달에는 다시 받는다', () => {
  E._resetEdgeAuditForTest();
  const now = Date.parse('2026-12-19T10:00:00.000Z');
  const big = (i) => line({ at: '2026-12-05T00:00:00.000Z', user: 'u', action: `big${i}`, detail: 'z'.repeat(900) });
  let r;
  for (let i = 0; i < 100; i += 1) { r = E.ingestEdgeAudit('full-edge', [big(i)], now); if (!r.ok) break; }
  assert.equal(r.ok, false); assert.equal(r.code, 'full'); assert.equal(r.accepted, 0);
  const f = path.join(config.configDir, 'edge-audit', E.edgeAuditKey('full-edge'), 'audit-2026-12.ndjson');
  assert.ok(fs.statSync(f).size <= 60000, '상한을 넘겨 붙이지 않았다');
  assert.deepEqual(E.listEdgeAuditAgents().find((a) => a.name === 'full-edge').full, { at: now, month: '2026-12' });
  const next = E.ingestEdgeAudit('full-edge', [big(999)], Date.parse('2027-01-01T00:00:10.000Z'));
  assert.equal(next.ok, true, '수신 달이 바뀌면 다시 받는다');
  assert.equal(E.listEdgeAuditAgents().find((a) => a.name === 'full-edge').full, undefined, '받으면 표지를 지운다');
});

test('조회 — 최신 먼저 · 사용자 · 결과 · 검색 · 잘못된 키 · 달', async () => {
  E._resetEdgeAuditForTest();
  const now = Date.parse('2026-12-19T10:00:00.000Z');
  E.ingestEdgeAudit('view-edge', [
    line({ at: '2026-12-10T00:00:00.000Z', user: 'kim', action: '사용자 추가', target: 'lee' }),
    line({ at: '2026-12-11T00:00:00.000Z', user: 'park', action: 'vCenter 삭제', result: 'denied', status: '403' }),
  ], now);
  const key = E.edgeAuditKey('view-edge');
  const all = await E.readEdgeAudit({ key, month: '2026-12' });
  assert.deepEqual(all.items.map((x) => x.user), ['park', 'kim']);
  assert.deepEqual(all.users, ['kim', 'park']);
  assert.deepEqual((await E.readEdgeAudit({ key, month: '2026-12', user: 'kim' })).users, ['kim', 'park'], '사용자 목록은 사용자로 거르기 전(반증 L5)');
  assert.equal((await E.readEdgeAudit({ key, month: '2026-12', result: 'problem' })).total, 1);
  assert.equal((await E.readEdgeAudit({ key, month: '2026-12', q: 'LEE' })).total, 1);
  assert.equal((await E.readEdgeAudit({ key, month: '2026-12', user: 'kim' })).items[0].action, '사용자 추가');
  assert.equal((await E.readEdgeAudit({ key: '../x', month: '2026-12' })).code, 'bad-request');
  assert.equal((await E.readEdgeAudit({ key, month: '2026-13' })).code, 'bad-request');
  assert.equal((await E.readEdgeAudit({ key, month: '2025-01' })).total, 0, '없는 달은 0건');
});

test('정리 — 기간 밖 가장 오래된 한 달만 · 기간 안 달 · 최근 달은 남김 · 전 엣지 기준 시계 의심 · 기록 남김', () => {
  E._resetEdgeAuditForTest();
  const root = path.join(config.configDir, 'edge-audit');
  fs.rmSync(root, { recursive: true, force: true });
  const mk = (name, months) => { const d = path.join(root, E.edgeAuditKey(name)); fs.mkdirSync(d, { recursive: true }); for (const m of months) fs.writeFileSync(path.join(d, `audit-${m}.ndjson`), '{}\n'); return d; };
  const d1 = mk('prune-a', ['2022-01', '2022-02', '2026-12']);
  const d2 = mk('prune-b', ['2024-06', '2025-01']);   // 기간(1095일) 안 · 이 엣지는 오래 보내지 않음
  const d3 = mk('prune-c', ['2023-01', '2023-02']);   // 120일 넘게 보내지 않은 엣지 — 전 엣지 기준이라 정리된다(반증 L6)
  const now = Date.parse('2026-12-19T00:00:00.000Z');
  assert.equal(E.pruneEdgeAudit(Date.parse('2027-12-19T00:00:00.000Z'), 1095), 0, '시계 의심(전 엣지 최근 달보다 120일 넘게 앞섬)');
  E.pruneEdgeAudit(now, 1095);
  assert.deepEqual(fs.readdirSync(d1).sort(), ['audit-2022-02.ndjson', 'audit-2026-12.ndjson'], '가장 오래된 한 달만');
  assert.deepEqual(fs.readdirSync(d2).sort(), ['audit-2024-06.ndjson', 'audit-2025-01.ndjson'], '기간 안은 남김');
  assert.deepEqual(fs.readdirSync(d3).sort(), ['audit-2023-02.ndjson'], '오래 조용한 엣지도 기간 밖이면 정리');
  E.pruneEdgeAudit(now, 1095); E.pruneEdgeAudit(now, 1095);
  assert.deepEqual(fs.readdirSync(d3), ['audit-2023-02.ndjson'], '그 엣지의 가장 최근 달은 지우지 않는다');
  const audit = fs.readFileSync(path.join(config.configDir, 'audit.ndjson'), 'utf8');
  assert.match(audit, /엣지 작업 기록 보관 파일 삭제/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('라우트 — 개별 토큰만 · 이름은 인증된 엣지 · 형식 오류 400 · 상한 507', async () => {
  E._resetEdgeAuditForTest();
  // 한글 이름은 헤더에 실리지 않는다 — 엣지와 같이 ?agent= 로(agent/agentNameCarry.js).
  const post = (body, token, name) => fetch(`${base}/api/central/audit-report${name ? `?agent=${encodeURIComponent(name)}` : ''}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': token }, body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  const shared = await post({ lines: [line({ at: '2026-12-19T00:00:00.000Z', user: 'x' })] }, TOKEN, 'edge-pl');
  assert.equal(shared.status, 403, '공유 토큰은 어느 엣지 기록인지 모른다');
  const bad = await post({ lines: 'nope' }, AGENT_TOKEN, 'edge-pl');
  assert.equal(bad.status, 400);
  const ok = await post({ lines: [line({ at: '2026-12-19T00:00:00.000Z', user: 'x', action: '로그인' })] }, AGENT_TOKEN, 'edge-pl');
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.accepted, 1);
  const ag = E.listEdgeAuditAgents().find((a) => a.name === 'edge-pl');
  assert.ok(ag, '저장 이름 = 인증된 엣지');
  const r = await E.readEdgeAudit({ key: ag.key, month: new Date().toISOString().slice(0, 7) });   // 수신 달 = 지금 달
  assert.equal(r.items[0].user, 'x');
  let full = null;
  for (let i = 0; i < 100; i += 1) {
    full = await post({ lines: [line({ at: '2026-12-19T01:00:00.000Z', user: 'u', action: `f${i}`, detail: 'q'.repeat(900) })] }, AGENT_TOKEN, 'edge-pl');
    if (full.status !== 200) break;
  }
  assert.equal(full.status, 507, '상한은 507(엣지가 커서를 옮기지 않게)');
});

test('엣지 — 쓰는 중인 마지막 줄 제외 · 커서 창 · [A,B,A] · 보관 파일(앞 달 포함) · 커서 잃음 · 손상 커서 · 묶음 자르기', async () => {
  assert.deepEqual(P.completeLines('a\nb\nc'), ['a', 'b'], '줄바꿈 전 조각 제외');
  assert.deepEqual(P.completeLines('a\n\nb\n'), ['a', 'b']);
  const cfg = config.configDir;
  const L = (i, m = '12') => line({ at: `2026-${m}-0${(i % 9) + 1}T00:00:00.000Z`, user: 'u', action: `act${i}` });
  const cur = (ls) => fs.writeFileSync(path.join(cfg, 'audit.ndjson'), ls.join('\n') + '\n');
  const W = (...ls) => ({ h: sha1(ls[ls.length - 1]), w: ls.map(sha1), at: '' });
  cur([L(1), L(2), L(3)]);
  assert.equal((await P.pendingLines(null)).lines.length, 3, '처음은 지금 파일 전부');
  assert.deepEqual((await P.pendingLines(W(L(1)))).lines, [L(2), L(3)]);
  // 반증 M1b: [X, A, B, A] 에서 첫 A 까지 보냈으면 B · A 가 남는다(마지막 줄 해시 하나로 찾으면 0줄)
  const X = L(5); const A = L(6); const B = L(7);
  cur([X, A, B, A]);
  assert.deepEqual((await P.pendingLines(W(X, A))).lines, [B, A]);
  assert.deepEqual(P.findCursor([X, A, B, A], W(B, A)), 3);
  // 커서 줄이 보관 파일로 밀려남 — 커서 달 이후
  cur([L(1), L(2), L(3)]);
  fs.rmSync(path.join(cfg, 'audit-archive'), { recursive: true, force: true });
  fs.mkdirSync(path.join(cfg, 'audit-archive'), { recursive: true });
  fs.writeFileSync(path.join(cfg, 'audit-archive', 'audit-2026-11.ndjson'), [L(7, '11'), L(8, '11')].join('\n') + '\n');
  const arc = await P.pendingLines({ ...W(L(7, '11')), at: '2026-11-08T00:00:00.000Z' });
  assert.equal(arc.from, 'archive'); assert.deepEqual(arc.lines, [L(8, '11'), L(1), L(2), L(3)]);
  // 반증 M2: 커서 줄이 커서 달보다 **앞 달** 보관 파일에 있음(시계가 한때 앞서 있던 엣지) — 전부에서 찾는다
  fs.writeFileSync(path.join(cfg, 'audit-archive', 'audit-2026-10.ndjson'), [L(4, '10')].join('\n') + '\n');
  const early = await P.pendingLines({ ...W(L(4, '10')), at: '2027-06-01T00:00:00.000Z' });
  assert.equal(early.from, 'archive'); assert.deepEqual(early.lines, [L(7, '11'), L(8, '11'), L(1), L(2), L(3)]);
  // 어디에도 없음 → 커서 잃음: 커서 달 이후 보관 + 지금 파일을 시각으로 거르지 않고
  const lost = await P.pendingLines({ h: 'f'.repeat(40), w: ['f'.repeat(40)], at: '2026-11-01T00:00:00.000Z' });
  assert.equal(lost.from, 'lost'); assert.deepEqual(lost.lines, [L(7, '11'), L(8, '11'), L(1), L(2), L(3)]);
  const lostFuture = await P.pendingLines({ h: 'f'.repeat(40), w: ['f'.repeat(40)], at: '2027-06-01T00:00:00.000Z' });
  assert.deepEqual(lostFuture.lines, [L(1), L(2), L(3)], '미래 커서 시각이어도 지금 파일은 보낸다(예전 시각 폴백은 0줄)');
  // 손상 커서 = 처음부터
  fs.writeFileSync(path.join(cfg, 'audit-push-cursor.json'), '{"h":"zz"}');
  assert.equal(P.readCursor(), null);
  fs.writeFileSync(path.join(cfg, 'audit-push-cursor.json'), '{not json');
  assert.equal(P.readCursor(), null);
  assert.ok(fs.readdirSync(cfg).some((n) => n.startsWith('audit-push-cursor.json.corrupt')), '손상 커서는 보존본으로');
  fs.writeFileSync(path.join(cfg, 'audit-push-cursor.json'), JSON.stringify({ h: 'a'.repeat(40), w: ['b'.repeat(40)], at: 'x' }));
  assert.deepEqual(P.readCursor().w, ['a'.repeat(40)], '창의 끝이 h 와 다르면 창을 버린다');
  fs.rmSync(path.join(cfg, 'audit-push-cursor.json'), { force: true });
  fs.rmSync(path.join(cfg, 'audit-archive'), { recursive: true, force: true });
  assert.equal(P.takeBatch(Array.from({ length: 300 }, () => 'x')).length, P.AUDIT_PUSH_MAX_LINES);
  assert.equal(P.AUDIT_PUSH_MAX_LINES, E.EDGE_AUDIT_MAX_LINES_PER_PUSH, '줄 수 상한은 한 벌');
  assert.equal(P.takeBatch(['y'.repeat(1000), 'y'.repeat(1000)], 200, 1500).length, 1, '바이트 상한');
  assert.equal(P.takeBatch(['y'.repeat(5000)], 200, 1500).length, 1, '큰 한 줄도 혼자 보낸다(멈추지 않게)');
});

test('엣지 — 실제로 중앙에 보내고 받은 뒤에만 커서를 옮긴다 · 중앙이 거절하면 커서 그대로 · 다음 주기는 이어서', async () => {
  E._resetEdgeAuditForTest(); P._resetAuditPushForTest();
  const cfg = config.configDir;
  fs.rmSync(path.join(cfg, 'audit-push-cursor.json'), { force: true });
  const ls = Array.from({ length: 250 }, (_, i) => line({ at: '2026-12-19T02:00:00.000Z', user: 'e', action: `push${i}` }));
  fs.writeFileSync(path.join(cfg, 'audit.ndjson'), ls.join('\n') + '\n');
  const saved = { ...config.agent };
  Object.assign(config.agent, { centralUrl: base, centralToken: AGENT_TOKEN, name: 'push-edge' });
  try {
    const denied = await P.pushAuditNow();
    assert.equal(denied.ok, false); assert.equal(P.readCursor(), null, '거절이면 커서를 만들지 않는다');
    assert.equal(denied.pending, 250, `남은 줄 수를 상태에 싣는다 ${JSON.stringify(denied)}`);
    const { issueAgentToken } = await import('../src/central/agentTokens.js');
    config.agent.centralToken = issueAgentToken('push-edge').token;
    const r = await P.pushAuditNow();
    assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.sent, 250); assert.equal(r.pending, 0);
    const c = P.readCursor();
    assert.equal(c.h, sha1(ls[249])); assert.deepEqual(c.w, [ls[247], ls[248], ls[249]].map(sha1));
    assert.equal(P.auditPushStatus().last.accepted, 250);
    fs.appendFileSync(path.join(cfg, 'audit.ndjson'), [ls[0], 'tail-partial'].join('\n'));   // 같은 내용 줄 + 쓰는 중인 조각
    const r2 = await P.pushAuditNow();
    assert.deepEqual({ ok: r2.ok, sent: r2.sent, accepted: r2.accepted }, { ok: true, sent: 1, accepted: 1 }, '다음 주기는 새 줄만 · 같은 내용 줄도 기록');
    assert.deepEqual(P.readCursor().w, [ls[248], ls[249], ls[0]].map(sha1), '커서 창은 앞 주기의 줄을 이어 받는다');
  } finally { Object.assign(config.agent, saved); }
});

test('엣지 — 413 이면 묶음을 반으로 · 507 이면 커서 그대로 · 잘려 받으면(truncated) 받은 만큼만 커서', async () => {
  P._resetAuditPushForTest();
  const cfg = config.configDir;
  fs.rmSync(path.join(cfg, 'audit-push-cursor.json'), { force: true });
  const ls = Array.from({ length: 40 }, (_, i) => line({ at: '2026-12-19T03:00:00.000Z', user: 's', action: `s${i}` }));
  fs.writeFileSync(path.join(cfg, 'audit.ndjson'), ls.join('\n') + '\n');
  const express = (await import('express')).default;
  let mode = '413'; const sizes = [];
  const app = express(); app.use(express.json({ limit: '1mb' }));
  app.post('/api/central/audit-report', (req, res) => {
    const n = req.body.lines.length; if (n) sizes.push(n);   // v3.111 반증 2: 커서가 없으면 먼저 빈 묶음으로 중앙에 묻는다(크기 기록에서 뺀다)
    if (mode === '413' && n > 10) return res.status(413).json({ ok: false });
    if (mode === '507') return res.status(507).json({ ok: false, code: 'full', reason: '상한' });
    if (mode === 'trunc') return res.json({ ok: true, accepted: Math.min(n, 5), truncated: Math.max(0, n - 5) });
    return res.json({ ok: true, accepted: n });
  });
  const stub = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const saved = { ...config.agent };
  Object.assign(config.agent, { centralUrl: `http://127.0.0.1:${stub.address().port}`, centralToken: 't', name: 'stub-edge' });
  try {
    const r = await P.pushAuditNow();
    assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.sent, 40);
    assert.deepEqual(sizes.slice(0, 2), [40, 20], '413 이면 반으로');
    assert.equal(P.readCursor().h, sha1(ls[39]));
    fs.appendFileSync(path.join(cfg, 'audit.ndjson'), ls.slice(0, 12).map((l) => l.replace('"s"', '"t"')).join('\n') + '\n');
    mode = '507';
    const f = await P.pushAuditNow();
    assert.equal(f.ok, false); assert.equal(f.status, 507); assert.equal(f.pending, 12);
    assert.equal(P.readCursor().h, sha1(ls[39]), '507 이면 커서 그대로');
    mode = 'trunc'; sizes.length = 0;
    const t = await P.pushAuditNow();
    assert.equal(t.ok, true, JSON.stringify(t)); assert.equal(t.sent, 12);
    assert.deepEqual(sizes, [12, 7, 2], '잘려 받은 줄은 다음 묶음에 다시');
  } finally { Object.assign(config.agent, saved); stub.close(); }
});

test('내보내기 기록(D11 남긴 것) — /api/insights · /api/capacity 는 민감한 조회만 기록하고 그 밖 GET · POST 는 기록하지 않는다', async () => {
  const { auditSensitiveReadMiddleware } = await import('../src/audit.js');
  const express = (await import('express')).default;
  const app = express();
  app.use((req, _res, next) => { req.user = { username: 'exp-user' }; next(); });
  // 실제 라우터처럼 경로마다 라우트를 둔다(합치기 창의 열쇠가 라우트 모양이다).
  const rt = express.Router();
  for (const p of ['/fleet/hardware-export', '/fleet/hardware-meta', '/data.csv']) rt.get(p, (_req, res) => res.json({ ok: true }));
  rt.get('/fleet/denied-export', (_req, res) => res.status(403).json({ ok: false }));
  rt.post('/chatops', (_req, res) => res.json({ ok: true }));
  app.use('/api/insights', auditSensitiveReadMiddleware, rt);
  const s = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  const u = `http://127.0.0.1:${s.address().port}/api/insights`;
  const AUD = path.join(config.configDir, 'audit.ndjson');
  const count = () => (fs.existsSync(AUD) ? fs.readFileSync(AUD, 'utf8').split('\n').filter((l) => l.includes('exp-user')).length : 0);
  try {
    await fetch(`${u}/fleet/hardware-export?x=1`);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(count(), 1, '내보내기는 기록');
    await fetch(`${u}/fleet/hardware-meta`); await fetch(`${u}/chatops`, { method: 'POST' });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(count(), 1, '일반 조회 · 읽기성 POST 는 기록하지 않음');
    await fetch(`${u}/fleet/denied-export`); await fetch(`${u}/data.csv`);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(count(), 3, '거부된 내보내기 · .csv 도 기록');
    assert.match(fs.readFileSync(AUD, 'utf8'), /"result":"denied","status":"403"/);
  } finally { s.close(); }
  const idx = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  // v3.111(A3): /api/insights 는 쓰기도 덮는 auditRouteOwnedMiddleware(같은 내보내기 판정 + 쓰기 · 실패 · 거부 — test/auditCoverage3111).
  assert.match(idx, /app\.use\('\/api\/insights',[^\n]*auditRouteOwnedMiddleware, insightsRouter\)/);
  assert.match(idx, /app\.use\('\/api\/capacity',[^\n]*auditSensitiveReadMiddleware, capacityRouter\)/);
  const { RUNTIME_STATE_NAMES } = await import('../src/backup/service.js');
  assert.ok(RUNTIME_STATE_NAMES.has('audit-push-cursor.json'), '1분마다 쓰는 커서는 설정 변경 백업을 깨우지 않는다');
});

test('읽기 오류 ≠ 손상 — 커서 · 색인을 읽지 못하면 덮어쓰지 않는다(엣지는 그 주기를 건너뛰고 · 중앙은 색인을 쓰지 않는다)', async () => {
  P._resetAuditPushForTest(); E._resetEdgeAuditForTest();
  const cfg = config.configDir;
  const cur = path.join(cfg, 'audit-push-cursor.json');
  fs.rmSync(cur, { recursive: true, force: true });
  fs.mkdirSync(cur);   // 디렉터리 = 읽기 오류(EISDIR)
  fs.writeFileSync(path.join(cfg, 'audit.ndjson'), line({ at: '2026-12-19T04:00:00.000Z', user: 'r' }) + '\n');
  const saved = { ...config.agent };
  Object.assign(config.agent, { centralUrl: 'http://127.0.0.1:9', centralToken: 't', name: 'rerr' });
  try {
    assert.equal(P.readCursorState().kind, 'read-error');
    const r = await P.pushAuditNow();
    assert.equal(r.ok, false); assert.match(r.reason, /커서 파일.*읽지 못했습니다/);
    assert.ok(fs.statSync(cur).isDirectory(), '덮어쓰지 않았다');
  } finally { Object.assign(config.agent, saved); fs.rmSync(cur, { recursive: true, force: true }); }
  // 중앙 색인
  const idx = path.join(cfg, 'edge-audit', 'agents.json');
  fs.mkdirSync(path.join(cfg, 'edge-audit'), { recursive: true });
  fs.rmSync(idx, { recursive: true, force: true });
  fs.mkdirSync(idx);
  const now = Date.parse('2026-12-19T10:00:00.000Z');
  assert.equal(E.ingestEdgeAudit('idx-edge', [line({ at: '2026-12-19T09:00:00.000Z', user: 'u' })], now).accepted, 1, '기록은 받는다');
  assert.ok(fs.statSync(idx).isDirectory(), '못 읽은 색인을 덮어쓰지 않았다');
  fs.rmSync(idx, { recursive: true, force: true });
  E._resetEdgeAuditForTest();
  fs.writeFileSync(idx, '{broken');
  E.ingestEdgeAudit('idx-edge2', [line({ at: '2026-12-19T09:00:00.000Z', user: 'u' })], now);
  assert.ok(fs.readdirSync(path.join(cfg, 'edge-audit')).some((n) => n.startsWith('agents.json.corrupt')), '손상 색인은 보존본으로');
  assert.equal(JSON.parse(fs.readFileSync(idx, 'utf8'))[E.edgeAuditKey('idx-edge2')].name, 'idx-edge2');
});
