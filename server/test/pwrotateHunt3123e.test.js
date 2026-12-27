import './_isolateConfig.js';
/**
 * pwrotateHunt3123e.test.js — v3.141 점검(2026-12-22 '버그 수정') E 묶음: 비밀번호 일괄 변경의 법인 엣지 큐 · 워커.
 *   E6 회신 재시도의 간격(중앙이 닫을 때까지) · E10 시작 요청의 표(같은 표에는 같은 승인 · 실행은 어떤 경우에도 한 번) · E11 '가져가지 않았습니다' 의 사유 ·
 *   E13 시한을 무시하는 통로 · E7 평문 http 엣지에는 비밀번호를 내려보내지 않음 · E2b 엣지의 저장 방식 알림 · 회신 없는 묶음의 `lost` · `edgeInfoView`.
 * 실제 중앙 라우터 · 실제 엣지 워커를 가짜 통로로 돌린다(서버에 접속하지 않는다). 시계(setTimeout · Date)는 가짜, 소켓은 진짜다 —
 *   워커가 쉬는 시간은 `_setSleepForTest` 로 받아 그만큼 시계를 넘긴다(그래서 간격 · 마감을 값으로 볼 수 있다. 실제로 기다리지 않는다).
 */
import { test, mock, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt3123e-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
delete process.env.SSRF_ALLOW_LOOPBACK;
delete process.env.PWROTATE_HTTP_ALLOW;
process.env.CENTRAL_TOKEN = 'shared-token-pwhunt-3123e-abcdefghijklmnop';
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const policy = (mode) => { for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode, level: 1 })); };
policy('encrypted');

const { config } = await import('../src/config.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const W = await import('../src/agent/pwrotateWorker.js');
const tokens = await import('../src/central/agentTokens.js');

/* ── 가짜 서버 · 통로 ── */
const OLD = 'Old#Pass1'; const NEW = 'New#Value-After1';
const servers = new Map();
const fakeCh = () => ({
  ssh: {
    kind: 'ssh',
    async open(t, account, password) {
      const sv = servers.get(t.key);
      if (!sv) return { login: 'unreachable' };
      sv._logins = (sv._logins || 0) + 1;
      if (sv[account] !== password) return { login: 'reject' };
      return { login: 'ok', session: { persistent: true, family: 'linux',
        async probe(accts) { const o = {}; for (const a of accts) o[a] = sv[a] != null ? 'local' : 'missing'; return { uid: 0, escalation: 'root', accounts: o, uses: {} }; },
        async trySudo() { return 'not-allowed'; },
        async trySu(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
        async trySuDropped(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
        async change(p) { sv._changes = (sv._changes || 0) + 1; sv[p.account] = p.newValue; return { ok: true }; },
        rekey() {}, async close() {} } };
    },
    async validate(t, a, pw) { const sv = servers.get(t.key); return sv && sv[a] === pw ? 'ok' : 'unknown'; },
  },
});
const target = (key) => ({ key, channel: 'ssh', family: 'linux', host: '10.7.31.9', port: 22, want: ['root'], opts: {} });
const secretOf = (key) => ({ targets: { [key]: { tries: [{ account: 'root', value: OLD }], rootTries: [], plan: { root: NEW }, verify: [], via: null } } });
/** 서버 한 대짜리 묶음을 큐에 넣는다 — 결과는 `s.v` 로 본다(아직이면 null). */
const put = (agent, key, o = {}, kind = 'change', args = {}) => {
  servers.set(key, { root: OLD });
  const s = { v: null };
  E.enqueueEdgeJob(agent, kind, { targets: [target(key)], ...args }, secretOf(key), o).then((v) => { s.v = v; });
  return s;
};
const changes = (key) => servers.get(key)?._changes || 0;
const logins = (key) => servers.get(key)?._logins || 0;
const turns = async (n = 5) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };
/** 조건이 될 때까지 소켓 일을 돌린다(시계는 넘기지 않는다). 끝내 안 되면 false — 단언은 부른 쪽이 한다. */
const until = async (fn, n = 4_000) => { for (let i = 0; i < n; i += 1) { if (fn()) return true; await new Promise((r) => setImmediate(r)); } return false; };

/* ── 실제 중앙 라우터 + 유실 주입 ── */
/**
 * plan[<경로 끝>] = 요청마다 하나씩 앞에서부터 쓰는 목록(비면 그대로 지난다) 또는 함수(요청마다 부른다):
 *   'request' 중앙에 닿지 않는다 · 'response' 중앙은 처리했지만 응답이 엣지에 닿지 않는다 · 'dup' 프록시가 같은 요청을 두 번 전달한다(앞 요청의 응답은 버려진다) ·
 *   'half' 중앙은 처리했지만 응답 본문이 도중에 끊긴다 · { status, headers?, body?, raw? } 중앙 앞(프록시 · 큰 본문 게이트)이 대신 답한다.
 */
let plan = {};
let seen = [];           // [{ name, url, at, body }] — 엣지가 보낸 것 그대로
let dropNonce = false;   // 옛 중앙 흉내 — 시작 요청의 표를 읽지 않는다(승인은 한 번)
const express = (await import('express')).default;
const { centralRouter } = await import('../src/routes/central.js');
const app = express();
app.use(express.json({ limit: '8mb' }));
app.use((req, res, next) => {
  if (req.get('x-test-dup')) return next();
  const name = req.path.split('/').pop();
  seen.push({ name, url: req.url, at: Date.now(), body: req.body });
  const src = plan[name];
  const how = typeof src === 'function' ? src(req) : (Array.isArray(src) ? src.shift() : null);
  if (dropNonce && name === 'pwrotate-start') req.body = { id: req.body?.id };
  if (!how) return next();
  if (how === 'request') { req.socket.destroy(); return undefined; }
  if (how === 'dup') {
    return fetch(`${central}${req.originalUrl}`, { method: req.method, headers: { 'Content-Type': 'application/json', 'X-Central-Token': req.get('x-central-token'), 'x-test-dup': '1' }, body: JSON.stringify(req.body) })
      .then((r) => r.text()).then(() => next(), next);
  }
  if (typeof how === 'object') {
    for (const [k, v] of Object.entries(how.headers || {})) res.set(k, v);
    res.status(how.status);
    return how.raw != null ? res.type('text/html').send(how.raw) : res.json(how.body || {});
  }
  if (how === 'half') { res.json = (b) => { const t = JSON.stringify(b); res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(t) }); res.write(t.slice(0, 5), () => req.socket.destroy()); return res; }; return next(); }
  res.end = () => { req.socket.destroy(); return res; };   // 처리는 끝까지 하고 응답만 버린다
  return next();
});
app.use('/api/central', centralRouter);
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const central = `http://127.0.0.1:${srv.address().port}`;
const tokA = tokens.issueAgentToken('edge-a').token;
const tokB = tokens.issueAgentToken('edge-b').token;
const sent = (name) => seen.filter((x) => x.name === name);
after(async () => { mock.timers.reset(); E._resetForTest(); X._setChannelsForTest(null); try { srv.closeAllConnections?.(); } catch { /* */ } await new Promise((r) => srv.close(() => r())); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });

/** 같은 프로세스가 잠시 엣지가 된다 — 실제 워커 진입 함수를 부른다. */
async function edge(name, token, url = central, fn = () => W.runPwRotateWorkerOnce()) {
  const keep = { ...config.agent };
  Object.assign(config.agent, { centralUrl: url, centralToken: token, name });
  try { return await fn(); } finally { Object.assign(config.agent, keep); }
}
const api = (p, token, o = {}) => fetch(`${central}/api/central/${p}`, { ...o, headers: { 'Content-Type': 'application/json', 'X-Central-Token': token, ...o.headers } });

/*
 * 시계는 **파일 전체에서 한 번만** 켠다(실제 시각의 정시 경계에서 시작 · 앞으로만 간다). 시험마다 껐다 켜면 앞 시험의 소켓이 들고 있던 가짜 타이머를 나중에 지울 때
 *   새 시계의 **다른 타이머**가 지워져(node 의 mock.timers — 재현) 중앙의 회신 시한이 울리지 않는다. 시험이 시작한 시각은 `t0`.
 */
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Math.floor(Date.now() / 3_600_000) * 3_600_000 });
let t0 = 0; let waits = []; let onSleep = null;
/** 워커가 콘솔에 쓴 줄 — 모아 두고 시험마다 값이 섞이지 않았는지 본다(화면에는 찍지 않는다). */
let logs = [];
for (const k of ['log', 'warn']) { const orig = console[k].bind(console); console[k] = (...a) => { const line = a.map(String).join(' '); if (line.startsWith('[pwrotate-edge]')) logs.push(line); else orig(...a); }; }
beforeEach(() => {
  t0 = Date.now(); logs = [];
  plan = {}; seen = []; waits = []; onSleep = null; dropNonce = false; servers.clear();
  delete process.env.PWROTATE_HTTP_ALLOW;
  E._resetForTest(); W._resetPwRotateWorkerForTest(); X._setChannelsForTest(fakeCh);
  W._setSleepForTest?.(async (ms) => { waits.push(ms); if (onSleep) await onSleep(ms); mock.timers.tick(ms); });
});
afterEach(() => { for (const l of logs) for (const v of [OLD, NEW, tokA, tokB]) assert.equal(l.includes(v), false, '콘솔에 값 · 토큰이 없다'); });

const TTL = E.resultMs('change', 1, 4) - E.MARGIN_MS;   // 한 대짜리 변경 묶음에 중앙이 주는 실행 시한
const BUSY = Object.freeze({ status: 503, headers: { 'Retry-After': '5' }, body: { ok: false, error: 'busy', reason: 'central-parse-busy', retryAfterSec: 5 } });
const always = (how) => () => how;

/* ── E6 회신 재시도 ── */
test('E6 산수 — 엣지의 마지막 회신은 중앙이 묶음을 닫기 전이다 · 시한을 넘긴 실행의 회신도 그 안에 다시 보낼 틈이 있다 · 시작을 포기한 엣지는 인출 대기 시한 안에 돌아온다', () => {
  for (const k of ['REPLY_GRACE_MS', 'REPLY_TIMEOUT_MS', 'RUN_OVERRUN_MS']) assert.ok(Number.isFinite(W[k]) && W[k] > 0, k);
  // 엣지는 승인(옛 방식은 인출) 응답을 **받은** 때부터 세고 중앙은 **내준** 때부터 센다 — 그 차이는 요청 시한을 넘지 못한다
  assert.ok(W.REPLY_GRACE_MS + Math.max(W.FETCH_TIMEOUT_MS, W.START_TIMEOUT_MS) < E.MARGIN_MS, '마지막 회신 < 중앙의 여유');
  assert.ok(W.RUN_OVERRUN_MS < W.REPLY_GRACE_MS, '실행 초과 판정 < 마지막 회신');
  const starts = W.START_GAPS_MS.reduce((a, b) => a + b, 0) + (W.START_GAPS_MS.length + 1) * W.START_TIMEOUT_MS;
  assert.ok(starts + 2 * W.REPLY_TIMEOUT_MS + W.REPLY_BASE_MS < Math.min(E.PICKUP_MS, E.SECRET_TTL_MS), '시작을 끝내 못 한 엣지도 줄 선 다음 묶음의 인출 대기 시한 안에 돌아온다');
});

test('E6 — 중앙이 잠시 바빠 회신을 세 번 돌려보내도(503 · Retry-After 5초) 결과가 닿는다 · 실행은 한 번 · 헤더가 말한 만큼 쉰다', async () => {
  const s = put('edge-a', 'x:e6a');
  plan['pwrotate-result'] = [BUSY, BUSY, BUSY];
  const last = await edge('edge-a', tokA);
  await turns();
  assert.equal(s.v?.ok, true, `중앙에 결과가 닿았다 — ${JSON.stringify(last)}`);
  assert.equal(s.v.result.results[0].state, 'changed');
  assert.equal(changes('x:e6a'), 1, '묶음을 다시 실행하지 않는다(회신만)');
  assert.equal(sent('pwrotate-result').length, 4);
  assert.equal(waits.length, 3);
  for (const w of waits) assert.ok(w >= 5_000 && w <= 7_500, `Retry-After 5초(+ 흔들림 50% 이내) — ${w}`);
  assert.equal(last.ok, true); assert.equal(last.replyTries, 4, '몇 번 만에 닿았는지 상태에 남는다');
  const ids = new Set(sent('pwrotate-result').map((x) => x.body.id)); assert.equal(ids.size, 1);
});

test('E6 — 끝내 닿지 않으면: 1 · 2 · 4 · 8 · 15초 간격으로, 중앙이 닫기 조금 전까지 · 오류를 남긴다 · 중앙은 그 뒤 "결과 모름"', async () => {
  const s = put('edge-a', 'x:e6b');
  plan['pwrotate-result'] = always('request');
  const last = await edge('edge-a', tokA);
  assert.equal(last.ok, false); assert.match(last.error, /회신 실패/);
  assert.match(W.pwrotateWorkerStatus().lastError.error, /회신 실패/, '무음 실패 금지');
  assert.equal(logs.filter((l) => /회신만 다시 보냅니다\(묶음은 다시 실행하지 않습니다\)/.test(l)).length, 1, '첫 실패에 콘솔 한 줄(되풀이마다 찍지 않는다)');
  assert.deepEqual(waits.slice(0, 6), [1_000, 2_000, 4_000, 8_000, 15_000, 15_000]);
  assert.equal(Math.max(...waits), 15_000, '상한 15초');
  const at = sent('pwrotate-result').map((x) => x.at - t0);
  assert.equal(at[0], 0, '첫 회신은 곧바로');
  assert.equal(at.at(-1), TTL + W.REPLY_GRACE_MS, '마지막 회신은 마감에(남은 시간만큼만 쉰다)');
  assert.equal(s.v, null, '그때 중앙은 아직 닫지 않았다 — 닿았으면 받았을 것이다');
  assert.equal(changes('x:e6b'), 1);
  mock.timers.tick(E.MARGIN_MS - W.REPLY_GRACE_MS); await turns();
  assert.equal(s.v.unknown, true); assert.equal(s.v.lost, true);
});

test('E6 — 마감에 보낸 마지막 회신도 닿으면 결과로 받는다', async () => {
  const s = put('edge-a', 'x:e6c');
  plan['pwrotate-result'] = () => (Date.now() - t0 >= TTL + W.REPLY_GRACE_MS ? null : 'request');
  const last = await edge('edge-a', tokA); await turns();
  assert.equal(last.ok, true); assert.equal(s.v?.ok, true); assert.equal(s.v.result.results[0].state, 'changed');
});

test('E6 — 다시 보내는 것: 망 오류 · 408 · 425 · 429 · 5xx / 두 번까지: 그 밖의 4xx / 곧바로 끝: 413', async () => {
  for (const [name, how, tries] of [
    ['망 오류', 'request', 5], ['408', { status: 408 }, 5], ['425', { status: 425 }, 5], ['429', { status: 429 }, 5], ['500', { status: 500 }, 5], ['502', { status: 502 }, 5], ['503', { status: 503 }, 5], ['504', { status: 504 }, 5],
    ['400', { status: 400 }, 2], ['401', { status: 401 }, 2], ['403', { status: 403 }, 2], ['404', { status: 404 }, 2], ['409', { status: 409 }, 2], ['413', { status: 413 }, 1],
  ]) {
    E._resetForTest(); W._resetPwRotateWorkerForTest(); seen = []; waits = [];
    const key = `x:e6d-${name}`; const s = put('edge-a', key);
    let n = 0;
    plan['pwrotate-result'] = () => { n += 1; return n <= 4 ? how : null; };   // 네 번 거절한 뒤에는 받는다
    const last = await edge('edge-a', tokA); await turns();
    assert.equal(sent('pwrotate-result').length, tries, name);
    assert.equal(changes(key), 1, `${name} — 실행은 한 번`);
    if (tries === 5) { assert.equal(s.v?.ok, true, name); assert.equal(last.ok, true, name); assert.deepEqual(waits, [1_000, 2_000, 4_000, 8_000], name); } else { assert.equal(s.v, null, name); assert.equal(last.ok, false, name); assert.match(last.error, new RegExp(`회신 HTTP ${name}`)); }
  }
});

test('E6 — 200 이라도 중앙의 답이 아니면(프록시 화면 · 빈 답) 닿은 것으로 보지 않고 다시 보낸다 · 끝내 그러면 오류를 남긴다(완료로 보이지 않는다)', async () => {
  for (const how of [{ status: 200, raw: '<html>로그인하세요</html>' }, { status: 200, raw: '' }, { status: 200, body: {} }, { status: 200, body: { ok: false } }, { status: 200, raw: '{"ok":tr' }, { status: 204 }]) {
    E._resetForTest(); W._resetPwRotateWorkerForTest(); seen = []; waits = []; const what = JSON.stringify(how);
    const s = put('edge-a', 'x:e6h'); plan['pwrotate-result'] = [how, how];
    const last = await edge('edge-a', tokA); await turns();
    assert.equal(s.v?.ok, true, `${what} — 중앙에 결과가 닿았다`); assert.equal(s.v.result.results[0].state, 'changed', what);
    assert.equal(last.ok, true, what); assert.equal(last.replyTries, 3, what); assert.deepEqual(waits, [1_000, 2_000], what); assert.equal(changes('x:e6h'), 1, what);
  }
  E._resetForTest(); W._resetPwRotateWorkerForTest(); seen = []; put('edge-a', 'x:e6h2');
  plan['pwrotate-result'] = always({ status: 200, raw: '<html>로그인하세요</html>' });
  const last = await edge('edge-a', tokA); assert.equal(last.ok, false); assert.match(last.error, /회신 응답/); assert.match(W.pwrotateWorkerStatus().lastError.error, /회신 응답/);
});

test('E6 — 중앙이 받은 뒤 응답 본문이 도중에 끊기면 한 번 더 보내고 끝낸다 · 결과는 한 번만', async () => {
  const s = put('edge-a', 'x:e6k'); plan['pwrotate-result'] = ['half'];
  const last = await edge('edge-a', tokA); await turns();
  assert.equal(s.v?.ok, true); assert.equal(sent('pwrotate-result').length, 2); assert.equal(last.ok, true); assert.equal(last.stale, true); assert.equal(changes('x:e6k'), 1);
});

test('E6 — 중앙이 말한 시간(Retry-After): 초로 읽고 상한 30초 · 읽지 못하는 값 · 0 이하는 간격 규칙으로', async () => {
  for (const [status, header, lo, hi] of [[503, '100', 30_000, 30_000], [429, '3', 3_000, 4_500], [503, 'Tue, 22 Dec 2026 12:00:00 GMT', 1_000, 1_000], [503, '0', 1_000, 1_000], [503, '-5', 1_000, 1_000], [503, 'soon', 1_000, 1_000]]) {
    E._resetForTest(); W._resetPwRotateWorkerForTest(); seen = []; waits = [];
    put('edge-a', 'x:e6r'); plan['pwrotate-result'] = [{ status, headers: { 'Retry-After': header } }];
    assert.equal((await edge('edge-a', tokA)).ok, true, header);
    assert.equal(waits.length, 1, header); assert.ok(waits[0] >= lo && waits[0] <= hi, `${status} ${header} — ${waits[0]}`);
  }
});

test('E6 — 섞여 와도: 일시 거절 사이에 낀 4xx 는 모두 합쳐 두 번까지', async () => {
  put('edge-a', 'x:e6e');
  plan['pwrotate-result'] = [{ status: 503 }, { status: 400 }, { status: 502 }, { status: 400 }, { status: 503 }];
  const last = await edge('edge-a', tokA);
  assert.equal(last.ok, false); assert.match(last.error, /회신 HTTP 400/);
  assert.equal(sent('pwrotate-result').length, 4);
});

test('E6 — 기다리는 동안 상태에 "회신을 다시 보내는 중" 이 보인다(값 없음) · 끝나면 사라진다', async () => {
  put('edge-a', 'x:e6f');
  plan['pwrotate-result'] = [{ status: 502 }, BUSY];
  const views = []; onSleep = () => { views.push(W.pwrotateWorkerStatus()); };
  await edge('edge-a', tokA);
  assert.equal(views.length, 2);
  assert.equal(views[0].busy, true);
  assert.match(views[0].reply?.note || '', /회신을 다시 보내는 중/);
  assert.equal(views[0].reply.kind, 'change'); assert.equal(views[0].reply.targets, 1); assert.equal(views[0].reply.tries, 1);
  assert.equal(views[0].reply.error, '회신 HTTP 502'); assert.equal(views[1].reply.tries, 2); assert.equal(views[1].reply.error, '회신 HTTP 503');
  assert.equal(views[0].reply.nextAt, t0 + 1_000); assert.equal(views[0].reply.until, t0 + TTL + W.REPLY_GRACE_MS);
  for (const v of views) for (const pw of [OLD, NEW]) assert.equal(JSON.stringify(v).includes(pw), false, '값이 없다');
  assert.equal(W.pwrotateWorkerStatus().reply, undefined); assert.equal(W.pwrotateWorkerStatus().busy, false);
});

test('E6 — 앞 회신이 닿고 응답만 유실되면 한 번 더 보내고 끝낸다 · 중앙은 결과를 한 번만 받는다(뒤의 것은 이미 닫힌 묶음)', async () => {
  const s = put('edge-a', 'x:e6g');
  plan['pwrotate-result'] = ['response'];
  const last = await edge('edge-a', tokA); await turns();
  assert.equal(s.v?.ok, true); assert.equal(last.ok, true); assert.equal(last.stale, true, '중앙이 이미 닫은 묶음이었다는 것이 상태에 남는다');
  assert.equal(sent('pwrotate-result').length, 2); assert.equal(changes('x:e6g'), 1);
});

test('E6 — "시작 안 함" 회신은 짧게: 두 번까지 · 1초 쉬고(중앙이 바쁘다고 해도 마감까지 끌지 않는다)', async () => {
  put('edge-a', 'x:e6h');
  plan['pwrotate-start'] = [{ status: 404 }];
  plan['pwrotate-result'] = always(BUSY);
  const last = await edge('edge-a', tokA);
  assert.equal(last.notStarted, true); assert.equal(logins('x:e6h') + changes('x:e6h'), 0);
  assert.equal(sent('pwrotate-result').length, 2); assert.deepEqual(waits, [1_000]);
});

/* ── E10 시작 요청의 표 ── */
const N1 = 'a1'.repeat(16); const N2 = 'b2'.repeat(16);
test('E10 큐 — 같은 표의 시작 요청이 다시 오면 같은 승인(남은 시한) · 다른 표 · 표 없음 · 형식이 다른 표는 거절 · "보냄" 표시는 한 번 · 비밀은 다시 나가지 않는다', async () => {
  let marks = 0;
  const s = put('edge-a', 'x:e10a', { beforeStart: () => { marks += 1; } });
  const [g] = E.takeEdgeJobs('edge-a', { startAck: true });
  assert.ok(g.secretArgs, '비밀은 인출 응답에');
  assert.deepEqual(E.startEdgeJob(g.id, 'edge-a', { nonce: N1 }), { ok: true, go: true, ttlMs: TTL });
  mock.timers.tick(7_000);
  assert.deepEqual(E.startEdgeJob(g.id, 'EDGE-A', { nonce: N1 }), { ok: true, go: true, ttlMs: TTL - 7_000 }, '처음 승인 때부터 남은 시한 — 다시 세지 않는다');
  assert.equal(marks, 1, '표시는 한 번');
  for (const bad of [undefined, null, '', N2, N1.slice(0, 15), `${N1} `, N1.toUpperCase(), 7, {}, [N1], 'x'.repeat(65)]) {
    const r = E.startEdgeJob(g.id, 'edge-a', { nonce: bad });
    assert.equal(r.status, 409, JSON.stringify(bad)); assert.equal(r.go, false);
  }
  assert.equal(E.startEdgeJob(g.id, 'edge-a').status, 409, '표를 모르는 옛 엣지의 두 번째 요청');
  assert.equal(E.startEdgeJob(g.id, 'edge-b', { nonce: N1 }).status, 403, '남의 엣지는 표를 알아도 안 된다');
  assert.deepEqual(E._peekForTest().map((j) => [j.status, j.hasSecret]), [['dispatched', false]]);
  // 회신 시한은 처음 승인 때부터 — 다시 준 승인이 늘리지 않는다
  mock.timers.tick(TTL - 7_000); await turns();
  assert.equal(s.v, null);
  assert.equal(E.startEdgeJob(g.id, 'edge-a', { nonce: N1 }).status, 409, '실행 시한이 다 지난 승인은 다시 주지 않는다');
  mock.timers.tick(E.MARGIN_MS); await turns();
  assert.equal(s.v?.unknown, true);
  assert.equal(E.startEdgeJob(g.id, 'edge-a', { nonce: N1 }).status, 409, '닫힌 묶음');
  assert.equal(marks, 1);
});

test('E10 큐 — 중앙의 시계가 뒤로 가도 다시 준 승인의 시한이 처음 것보다 길지 않다', () => {
  put('edge-a', 'x:e10a2');
  const [g] = E.takeEdgeJobs('edge-a', { startAck: true });
  assert.equal(E.startEdgeJob(g.id, 'edge-a', { nonce: N1 }).ttlMs, TTL);
  const at = Date.now();
  try { mock.timers.setTime(at - 3_600_000); assert.equal(E.startEdgeJob(g.id, 'edge-a', { nonce: N1 }).ttlMs, TTL); } finally { mock.timers.setTime(at); }
});

test('E10 큐 — 표 없이 승인받은 묶음에는 나중에 표를 붙여 와도 다시 승인하지 않는다 · 형식이 틀린 표는 기억하지 않는다', () => {
  for (const first of [undefined, 'short', [N1], 'x'.repeat(65)]) {
    E._resetForTest(); put('edge-a', 'x:e10b');
    const [g] = E.takeEdgeJobs('edge-a', { startAck: true });
    assert.equal(E.startEdgeJob(g.id, 'edge-a', { nonce: first }).go, true, '첫 승인은 지금처럼');
    assert.equal(E.startEdgeJob(g.id, 'edge-a', { nonce: first }).status, 409);
    assert.equal(E.startEdgeJob(g.id, 'edge-a', { nonce: N1 }).status, 409);
  }
});

test('E10 큐 — 승인 뒤 사람이 멈췄거나 허용 시간이 지났으면 같은 표라도 다시 승인하지 않는다 · 묶음은 열린 채("시작 안 함" 회신은 승인 뒤의 것 — 결과 모름 쪽)', async () => {
  let why = null;
  const s = put('edge-a', 'x:e10c', { guard: () => { if (why === '던짐') throw new Error('x'); return why; } });
  const [g] = E.takeEdgeJobs('edge-a', { startAck: true });
  assert.equal(E.startEdgeJob(g.id, 'edge-a', { nonce: N1 }).go, true);
  for (const w of ['회차를 멈췄습니다', '변경 허용 시간이 지났습니다', '던짐']) {
    why = w;
    const r = E.startEdgeJob(g.id, 'edge-a', { nonce: N1 });
    assert.equal(r.status, 409, w); assert.equal(r.go, false, w);
  }
  await turns(); assert.equal(s.v, null, '승인이 나간 묶음을 "보내지 않음" 으로 닫지 않는다');
  why = null; assert.equal(E.startEdgeJob(g.id, 'edge-a', { nonce: N1 }).go, true, '조건이 풀리면 같은 승인');
  assert.equal(E.completeEdgeJob(g.id, 'edge-a', { ok: false, notStarted: true }).ok, true); await turns();
  assert.equal(s.v.afterGo, true, '승인 뒤의 "시작 안 함" — 대기로 되돌리지 않는다');
});

for (const lost of [1, 2]) {
  test(`E10 — 승인 응답이 ${lost}번 유실돼도 같은 표로 다시 물어 한 번만 실행한다 · 인출은 한 번`, async () => {
    let marks = 0; const key = `x:e10d${lost}`;
    const s = put('edge-a', key, { beforeStart: () => { marks += 1; } });
    plan['pwrotate-start'] = Array(lost).fill('response');
    const last = await edge('edge-a', tokA); await turns();
    assert.equal(last.ok, true, JSON.stringify(last)); assert.equal(changes(key), 1, '실행 한 번');
    assert.equal(s.v?.ok, true); assert.equal(s.v.result.results[0].state, 'changed');
    const st = sent('pwrotate-start');
    assert.equal(st.length, lost + 1); assert.equal(new Set(st.map((x) => x.body.nonce)).size, 1, '같은 표');
    assert.match(st[0].body.nonce, /^[A-Za-z0-9_-]{16,64}$/); assert.equal(st.every((x) => x.body.id === st[0].body.id), true);
    assert.deepEqual(waits, [1_000, 2_000].slice(0, lost)); assert.equal(marks, 1);
    assert.equal(sent('pwrotate-ops').length, 1, '비밀은 인출 응답 한 번에만');
  });
}

test('E10 — 승인 응답이 세 번 다 유실되면 실행하지 않는다 · "시작 안 함" 회신 → 승인이 나간 변경 묶음이라 "결과 모름" 쪽(afterGo)', async () => {
  const s = put('edge-a', 'x:e10e');
  plan['pwrotate-start'] = always('response');
  const last = await edge('edge-a', tokA); await turns();
  assert.equal(last.notStarted, true); assert.equal(logins('x:e10e') + changes('x:e10e'), 0, '실행 0회');
  assert.equal(sent('pwrotate-start').length, 3); assert.equal(sent('pwrotate-result').length, 1);
  assert.equal(sent('pwrotate-result')[0].body.result.notStarted, true);
  assert.equal(s.v?.notSent, true); assert.equal(s.v.afterGo, true, '대기로 되돌리지 않는다 — 검증이 확정한다');
});

test('E10 — 프록시가 시작 요청을 두 번 전달해도(앞 요청의 승인은 버려진다) 뒤 요청이 같은 승인을 받아 한 번 실행한다', async () => {
  const s = put('edge-a', 'x:e10f');
  plan['pwrotate-start'] = ['dup'];
  const last = await edge('edge-a', tokA); await turns();
  assert.equal(last.ok, true, JSON.stringify(last)); assert.equal(changes('x:e10f'), 1); assert.equal(s.v?.ok, true);
  assert.equal(last.replyTries, undefined, '한 번에 닿은 회신에는 횟수를 적지 않는다'); assert.equal(last.stale, undefined);
  assert.equal(sent('pwrotate-start').length, 1, '엣지는 한 번 보냈다'); assert.deepEqual(waits, []);
});

test('E10 — 시작 요청을 다시 보내는 것(닿지 않음 · 5xx · 읽지 못한 응답)과 보내지 않는 것(거절 · 없는 라우트 · 403) · 403 만 회신하지 않는다', async () => {
  for (const [name, how, again] of [
    ['닿지 않음', 'request', true], ['500', { status: 500, body: { ok: true, go: true } }, true], ['502', { status: 502, raw: '<html>bad gateway</html>' }, true], ['503', BUSY, true],
    ['HTML 200', { status: 200, raw: '<html>login</html>' }, true], ['go 없음', { status: 200, body: { ok: true } }, true], ['go 가 글자', { status: 200, body: { ok: true, go: 'true' } }, true],
    ['go:false', { status: 200, body: { ok: true, go: false } }, false], ['404', { status: 404 }, false], ['409', { status: 409 }, false], ['400', { status: 400 }, false], ['403', { status: 403 }, false],
  ]) {
    E._resetForTest(); W._resetPwRotateWorkerForTest(); seen = []; waits = [];
    const key = `x:e10g-${name}`; const s = put('edge-a', key);
    plan['pwrotate-start'] = [how, how];
    const last = await edge('edge-a', tokA); await turns();
    if (again) {
      assert.equal(changes(key), 1, `${name} — 세 번째에 승인받아 한 번 실행`); assert.equal(last.ok, true, name); assert.equal(s.v?.ok, true, name);
      assert.equal(sent('pwrotate-start').length, 3, name); assert.deepEqual(waits, [1_000, 2_000], name);
    } else {
      assert.equal(logins(key) + changes(key), 0, `${name} — 실행하지 않는다`); assert.equal(last.notStarted, true, name);
      assert.equal(sent('pwrotate-start').length, 1, `${name} — 다시 묻지 않는다`);
      assert.equal(sent('pwrotate-result').length, name === '403' ? 0 : 1, `${name} — 내 묶음이 아닌 것(403)만 회신하지 않는다`);
      if (name !== '403') { assert.equal(sent('pwrotate-result')[0].body.result.notStarted, true); assert.equal(s.v?.notSent, true, name); assert.equal(s.v.afterGo, undefined, '승인 전이라 대기로'); }
    }
  }
});

test('E10 판본 혼재 — 옛 중앙(표를 모른다 · 승인은 한 번)에서 승인 응답이 유실되면 다시 물은 요청은 409 → 실행하지 않고 "시작 안 함" 을 한 번 회신 → 결과 모름 쪽', async () => {
  dropNonce = true;
  const s = put('edge-a', 'x:e10h');
  plan['pwrotate-start'] = ['response'];
  const last = await edge('edge-a', tokA); await turns();
  assert.equal(last.notStarted, true); assert.equal(logins('x:e10h') + changes('x:e10h'), 0, '승인을 읽지 못한 엣지는 실행하지 않는다');
  assert.equal(sent('pwrotate-start').length, 2); assert.equal(sent('pwrotate-result').length, 1, '409 에도 회신한다 — 중앙이 회신 시한을 기다리지 않게');
  assert.equal(s.v?.afterGo, true);
  // 유실이 없으면 옛 중앙에서도 예전처럼 돈다
  seen = []; const s2 = put('edge-a', 'x:e10i');
  assert.equal((await edge('edge-a', tokA)).ok, true); await turns();
  assert.equal(s2.v?.ok, true); assert.equal(changes('x:e10i'), 1); assert.equal(sent('pwrotate-start').length, 1);
});

test('E10 — 다시 보낸 시작 요청이 시작 확인 시한을 넘겨 닿으면 거절된다(앞 요청이 닿지 않은 경우) → 실행 0회 · 중앙은 이미 "보내지 않음"', async () => {
  const s = put('edge-a', 'x:e10j');
  let n = 0;
  plan['pwrotate-start'] = () => { n += 1; if (n === 1) { mock.timers.tick(E.START_MS + 5); return 'request'; } return null; };
  const last = await edge('edge-a', tokA); await turns();
  assert.equal(last.notStarted, true); assert.equal(logins('x:e10j') + changes('x:e10j'), 0);
  assert.equal(s.v?.notSent, true); assert.equal(s.v.afterGo, undefined); assert.equal(s.v.unknown, undefined);
  assert.equal(sent('pwrotate-start').length, 2); assert.equal(sent('pwrotate-result').length, 1);
});

test('E10 — 실행 시한 · 회신 마감은 중앙이 **승인한** 때부터(다시 받은 승인의 남은 시한 + 받은 시각) — 늘어나지도 줄어들지도 않는다', async () => {
  const s = put('edge-a', 'x:e10m'); let n = 0;
  plan['pwrotate-start'] = () => { n += 1; if (n === 1) { mock.timers.tick(8_000); return 'response'; } return null; };   // 8초 뒤에 닿아 승인 · 그 응답은 유실
  plan['pwrotate-result'] = always('request');
  await edge('edge-a', tokA); await turns();
  assert.equal(sent('pwrotate-result').at(-1).at - t0, 8_000 + TTL + W.REPLY_GRACE_MS); assert.equal(s.v, null);
  mock.timers.tick(E.MARGIN_MS - W.REPLY_GRACE_MS); await turns(); assert.equal(s.v?.lost, true, '중앙도 그 승인 때부터 센다');
  assert.equal(changes('x:e10m'), 1);
});

test('E10 — 표는 묶음마다 새로 만든다', async () => {
  for (const k of ['x:e10k1', 'x:e10k2']) { put('edge-a', k); await edge('edge-a', tokA); await turns(); }
  const st = sent('pwrotate-start'); assert.equal(st.length, 2);
  assert.ok(st[0].body.nonce && st[1].body.nonce); assert.notEqual(st[0].body.nonce, st[1].body.nonce);
});

/* ── E13 시한 신호를 무시하는 통로 ── */
const stuckCh = (state) => () => { const never = () => { state.opened = (state.opened || 0) + 1; return new Promise((r) => { state.release = r; }); }; return { ssh: { kind: 'ssh', open: never, validate: never } }; };
test('E13 — 통로가 시한을 무시해도 실행 시한 + 여유에 "실행 오류" 로 회신하고 풀려난다 · 다음 묶음을 받는다', async () => {
  const st = {}; X._setChannelsForTest(stuckCh(st));
  const s = put('edge-a', 'x:e13a');
  const run = { v: undefined }; const p = edge('edge-a', tokA).then((v) => { run.v = v; });
  assert.equal(await until(() => st.opened === 1), true, '실행이 시작됐다');
  mock.timers.tick(TTL + W.RUN_OVERRUN_MS - 1); await turns(20);
  assert.equal(run.v, undefined, '아직 기다린다(시한 신호로 스스로 끝날 틈)'); assert.equal(W.pwrotateWorkerStatus().busy, true);
  mock.timers.tick(1);
  assert.equal(await until(() => run.v !== undefined), true, '풀려났다');
  await p; await turns();
  assert.equal(W.pwrotateWorkerStatus().busy, false);
  assert.deepEqual(s.v, { ok: true, result: { ok: false, reason: '엣지 실행 오류(시한을 넘겨 끝나지 않음)' } }, '중앙이 닫기 전에 닿는다 — 결과 모름으로 기다리지 않는다');
  assert.match(W.pwrotateWorkerStatus().lastError?.error || '', /시한을 넘겨/, '무음 실패 금지');
  // 다음 묶음은 정상으로 돈다 · 뒤늦게 끝난 앞 실행은 아무것도 하지 않는다
  X._setChannelsForTest(fakeCh); const s2 = put('edge-a', 'x:e13b');
  const posts = sent('pwrotate-result').length;
  assert.equal((await edge('edge-a', tokA)).ok, true); await turns();
  assert.equal(s2.v?.ok, true); st.release({ login: 'unreachable' }); await turns(20);
  assert.equal(sent('pwrotate-result').length, posts + 1, '늦은 결과는 회신하지 않는다');
  assert.equal(logs.filter((l) => /뒤늦게 끝났습니다/.test(l)).length, 1, '버렸다는 것이 콘솔에 남는다');
});

test('E13 — 뒤늦게 끝난 실행의 결과는 버린다: 엣지 등록부 갱신도 하지 않는다 · 늦은 오류가 프로세스를 흔들지 않는다', async () => {
  const mk = () => ({ id: 'j', kind: 'change', ttlMs: 60_000, concurrency: 1, args: { targets: [target('x:e13c')], credSync: true }, secretArgs: secretOf('x:e13c') });
  for (const how of ['resolve', 'reject']) {
    let end; let synced = 0; const out = { v: null };
    W.runPwRotateJob(mk(), { receivedAt: Date.now(), _runBatch: () => new Promise((a, b) => { end = how === 'resolve' ? () => a([{ key: 'x:e13c', state: 'changed', accounts: [] }]) : () => b(Object.assign(new Error('late'), { code: 'ELATE' })); }), _syncEdge: async () => { synced += 1; return { updated: 1, skipped: 0, failed: 0, reasons: {} }; } }).then((v) => { out.v = v; });
    await turns();
    mock.timers.tick(60_000 + (W.RUN_OVERRUN_MS || 30_000)); await turns();
    assert.deepEqual(out.v, { ok: false, reason: '엣지 실행 오류(시한을 넘겨 끝나지 않음)' }, how);
    end(); await turns();
    assert.equal(synced, 0, `${how} — 버린 실행은 등록부를 바꾸지 않는다`);
  }
  // 제때 끝난 실행은 예전 그대로(등록부 갱신 포함) · 시한 타이머를 남기지 않는다
  let synced = 0; const live = new Set(); const st = globalThis.setTimeout; const ct = globalThis.clearTimeout;
  globalThis.setTimeout = (f, ms, ...a) => { const t = st(f, ms, ...a); live.add(t); return t; }; globalThis.clearTimeout = (t) => { live.delete(t); return ct(t); };
  try {
    const r = await W.runPwRotateJob(mk(), { receivedAt: Date.now(), _runBatch: async () => [{ key: 'x:e13c', state: 'changed', accounts: [] }], _syncEdge: async () => { synced += 1; return { updated: 1, skipped: 0, failed: 0, reasons: {} }; } });
    assert.equal(r.ok, true); assert.equal(synced, 1); assert.equal(r.credsync.updated, 1); assert.equal(live.size, 0, '묶음마다 타이머가 쌓이지 않는다');
  } finally { globalThis.setTimeout = st; globalThis.clearTimeout = ct; }
});

test('E13 — 뒤늦게 풀린 실행은 아무것도 보내지 않는다: 붙잡혔던 서버에 변경을 넣지 않고 · 줄 서 있던 서버에는 로그인도 하지 않는다', async () => {
  const real = AbortSignal.timeout; let opens = 0; let changed = 0; let release = null;
  // 실행의 시한 신호도 가짜 시계를 따르게 한다(AbortSignal.timeout 은 진짜 시계로 돈다)
  AbortSignal.timeout = (ms) => { const ac = new AbortController(); setTimeout(() => ac.abort(new DOMException('시한', 'TimeoutError')), ms); return ac.signal; };
  try {
    const session = { persistent: true, family: 'linux', probe: async () => ({ uid: 0, escalation: 'root', accounts: { root: 'local' }, uses: {} }), change: async () => { changed += 1; return { ok: true }; }, close: async () => {} };
    X._setChannelsForTest(() => ({ ssh: { kind: 'ssh', open: () => { opens += 1; return new Promise((r) => { release = () => r({ login: 'ok', session }); }); }, validate: async () => 'ok' } }));
    const out = { v: null };
    W.runPwRotateJob({ id: 'j', kind: 'change', ttlMs: 60_000, concurrency: 1, args: { targets: [target('x:e13d'), target('x:e13e')] }, secretArgs: { targets: { ...secretOf('x:e13d').targets, ...secretOf('x:e13e').targets } } }, { receivedAt: Date.now() }).then((v) => { out.v = v; });
    assert.equal(await until(() => opens === 1), true, '첫 서버에 붙었다');
    mock.timers.tick(60_000 + W.RUN_OVERRUN_MS); await turns();
    assert.equal(out.v?.ok, false, '포기했다');
    release(); await turns(20);   // 이제서야 로그인이 성공한다
    assert.equal(changed, 0, '중앙이 "결과 모름" 으로 닫은 뒤에 값을 바꾸지 않는다'); assert.equal(opens, 1, '다음 서버를 시작하지 않는다');
    assert.equal(logs.filter((l) => /뒤늦게 끝났습니다/.test(l)).length, 1);
  } finally { AbortSignal.timeout = real; }
});

test('E13 — 중앙이 준 시한이 터무니없이 커도 곧바로 "시한 넘김" 이 되지 않는다(타이머 상한)', async () => {
  const out = { v: null }; let end;
  W.runPwRotateJob({ id: 'j', kind: 'precheck', ttlMs: 9e15, args: { targets: [] } }, { receivedAt: Date.now(), _runBatch: () => new Promise((r) => { end = () => r([]); }) }).then((v) => { out.v = v; }, (e) => { out.v = e; });
  await turns(); mock.timers.tick(3_600_000); await turns();
  assert.equal(out.v, null, `한 시간 뒤에도 기다린다 — ${String(out.v)}`);
  end(); await turns(); assert.equal(out.v?.ok, true);
});

/* ── E7 평문 http 엣지 ── */
const takeAll = (agent, o) => E.takeEdgeJobs(agent, { startAck: true, ...o });
test('E7 큐 — 중앙 주소가 평문 http 인 엣지(tls:false)에는 묶음을 내주지 않고 그 엣지의 줄 선 묶음을 모두 "보내지 않음" 으로 닫는다 · 다른 엣지는 그대로', async () => {
  const a = put('Edge-A', 'x:e7a'); const b = put('edge-a', 'x:e7b', {}, 'precheck'); const c = put('edge-b', 'x:e7c'); let marks = 0;
  const d = put('edge-a', 'x:e7d', { beforeStart: () => { marks += 1; } });
  assert.deepEqual(takeAll('edge-a', { tls: false }), []); await turns();
  for (const s of [a, b, d]) {
    assert.equal(s.v?.ok, false); assert.equal(s.v.notSent, true); assert.equal(s.v.afterGo, undefined);
    assert.match(s.v.reason, /CENTRAL_URL/); assert.match(s.v.reason, /평문 http/); assert.match(s.v.reason, /PWROTATE_HTTP_ALLOW/); assert.match(s.v.reason, /서버에는 아무것도 보내지 않았습니다/);
    assert.equal(/`/.test(s.v.reason), false, '문구에 백틱이 없다'); assert.equal(s.v.reason.includes(NEW) || s.v.reason.includes(OLD), false);
  }
  assert.equal(marks, 0, '"보냄" 표시도 하지 않는다'); assert.equal(c.v, null);
  // 옛 방식 인출(시작 확인 없음)도 같다 · 표지가 없거나 1 이면 내준다
  put('edge-a', 'x:e7e'); assert.deepEqual(E.takeEdgeJobs('edge-a', { tls: false }), []);
  for (const tls of [true, null, undefined, 0, 'false']) { E._resetForTest(); put('edge-a', 'x:e7f'); const g = takeAll('edge-a', { tls, enc: tls }); assert.equal(g.length, 1, String(tls)); assert.ok(g[0].secretArgs); const [v] = E.edgeInfoView(); assert.deepEqual([v.tls, v.enc], tls === true ? [true, true] : [null, null], `${String(tls)} — 참 · 거짓이 아니면 모름`); }
});

test('E7 큐 — 붙잡고 있는 묶음이 있어도 줄 선 것을 닫는다(붙잡은 묶음은 건드리지 않는다)', async () => {
  const a = put('edge-a', 'x:e7g'); const [g] = takeAll('edge-a', { tls: true }); assert.equal(E.startEdgeJob(g.id, 'edge-a').go, true);
  mock.timers.tick(5); const b = put('edge-a', 'x:e7h');
  assert.deepEqual(takeAll('edge-a', { tls: false }), []); await turns();
  assert.equal(b.v?.notSent, true); assert.match(b.v.reason, /평문 http/); assert.equal(a.v, null);
  assert.deepEqual(E._peekForTest().map((j) => j.status), ['dispatched']);
});

test('E7 큐 — 예외 PWROTATE_HTTP_ALLOW: 그 엣지 이름(대소문자 무시 · 쉼표) · * 는 전체 · 부를 때마다 읽는다', async () => {
  for (const [env, ok] of [['edge-a', true], [' other , EDGE-A ', true], ['*', true], ['edge-b,*', true], ['edge-b', false], ['edge', false], ['edge-aa', false], ['', false], [' , ', false]]) {
    E._resetForTest(); process.env.PWROTATE_HTTP_ALLOW = env; const s = put('edge-a', 'x:e7i');
    const g = takeAll('edge-a', { tls: false }); await turns();
    assert.equal(g.length, ok ? 1 : 0, JSON.stringify(env)); assert.equal(s.v == null, ok, JSON.stringify(env));
    const view = () => E.edgeInfoView()[0]; assert.equal(view().httpAllowed, ok, '화면이 읽는 답도 실제로 내주는지와 같다'); takeAll('edge-a', { tls: true }); assert.equal('httpAllowed' in view(), false, '보호된 회선에는 붙이지 않는다');
  }
  delete process.env.PWROTATE_HTTP_ALLOW; E._resetForTest(); put('edge-a', 'x:e7i'); assert.equal(takeAll('edge-a', { tls: false }).length, 0, '지우면 다시 거절');
});

test('E7 — 실제 워커: 루프백이 아닌 http 중앙에는 tls=0 을 알리고 비밀을 받지 못한다 · 루프백 http 는 tls=1 로 지금처럼', async () => {
  const s = put('edge-a', 'x:e7j');
  const last = await edge('edge-a', tokA, central.replace('127.0.0.1', '0.0.0.0')); await turns();   // 0.0.0.0 은 이 호스트로 붙지만 루프백 표기가 아니다
  assert.match(sent('pwrotate-ops')[0].url, /^\/api\/central\/pwrotate-ops\?startAck=1&split=1&tls=0(&|$)/);
  assert.equal(last.ops, 0, '받은 묶음이 없다'); assert.equal(s.v?.notSent, true); assert.match(s.v.reason, /평문 http/); assert.equal(logins('x:e7j'), 0);
  seen = []; const s2 = put('edge-a', 'x:e7k');
  assert.equal((await edge('edge-a', tokA)).ok, true); await turns();
  assert.match(sent('pwrotate-ops')[0].url, /[?&]tls=1(&|$)/); assert.equal(s2.v?.ok, true);
});

/* ── E2b · 인출 질의 ── */
test('E2b · E7 — 인출 질의: 시작 확인 표지가 맨 앞(그다음이 나누기를 안다는 표지) · 전송 방식과 저장 방식은 아는 것만 싣는다', () => {
  for (const [url, mode, want] of [
    ['https://central.example', 'encrypted', '?startAck=1&split=1&tls=1&enc=1'], ['https://central.example', 'plain', '?startAck=1&split=1&tls=1&enc=0'],
    ['http://10.0.0.5:4000', 'plain', '?startAck=1&split=1&tls=0&enc=0'], ['http://127.0.0.1:4000', 'encrypted', '?startAck=1&split=1&tls=1&enc=1'], ['http://localhost:4000', null, '?startAck=1&split=1&tls=1'],
    ['10.0.0.5:4000', 'unavailable', '?startAck=1&split=1&tls=0'], ['http://[bad', undefined, '?startAck=1&split=1'], ['', '', '?startAck=1&split=1'],
  ]) assert.equal(W.claimQuery(url, mode), want, `${url} ${mode}`);
});

test('E2b — 워커는 비밀 저장 정책의 지금 모드를 싣고, 중앙은 엣지마다 기억만 한다', async () => {
  await edge('edge-a', tokA);
  assert.match(sent('pwrotate-ops')[0].url, /[?&]enc=1(&|$)/);
  assert.deepEqual(E.edgeInfoView(), [{ agent: 'edge-a', lastClaimAt: t0, tls: true, enc: true, demo: false, tokenRejectedAt: null }]);
  policy('plain'); mock.timers.tick(10_000);
  try {
    put('edge-a', 'x:e2b'); seen = [];
    assert.equal((await edge('edge-a', tokA)).ok, true, '평문이어도 묶음은 지금처럼 내준다(기억만)');
    assert.match(sent('pwrotate-ops')[0].url, /[?&]enc=0(&|$)/);
    assert.deepEqual(E.edgeInfoView(), [{ agent: 'edge-a', lastClaimAt: t0 + 10_000, tls: true, enc: false, demo: false, tokenRejectedAt: null }]);
  } finally { policy('encrypted'); mock.timers.tick(10_000); }
});

test('라우트 — 인출 질의의 표지는 0 · 1 만 읽는다(그 밖은 모름 — 지금처럼 내준다) · 이름은 토큰의 것', async () => {
  for (const [q, tls, enc] of [['tls=1&enc=1', true, true], ['tls=0&enc=0', false, false], ['tls=true&enc=yes', null, null], ['', null, null], ['tls=&enc=', null, null]]) {
    E._resetForTest(); const s = put('edge-b', 'x:rt');
    const r = await api(`pwrotate-ops?startAck=1${q ? `&${q}` : ''}`, tokB); assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store');
    const j = await r.json(); await turns();
    assert.equal(j.ops.length, tls === false ? 0 : 1, q); assert.equal(s.v?.notSent === true, tls === false, q);
    assert.deepEqual(E.edgeInfoView().map((v) => [v.agent, v.tls, v.enc]), [['edge-b', tls, enc]], q);
  }
});

/* ── E11 '가져가지 않았습니다' 의 사유 ── */
const waited = async (agent, key, before = 0) => { if (before) mock.timers.tick(before); const s = put(agent, key); mock.timers.tick(E.PICKUP_MS + 5); await turns(); assert.equal(s.v?.notSent, true); assert.match(s.v.reason, /가져가지 않았습니다/); assert.match(s.v.reason, /서버에는 아무것도 보내지 않았습니다/); assert.equal(/`/.test(s.v.reason), false); return s.v.reason; };
test('E11 — 인출 기록이 없으면 지금의 세 원인 + 프록시 가능성 · 있으면 마지막 인출이 언제였는지와 "켜져 있지만 앞 작업 · 통신" 쪽', async () => {
  const none = await waited('edge-a', 'x:e11a');
  assert.match(none, /엣지가 꺼졌거나/); assert.match(none, /v3\.92 미만/); assert.match(none, /개별 토큰이 없습니다/); assert.match(none, /프록시가 \/api\/central\/pwrotate-ops 를 막고 있을 수도 있습니다/);
  assert.equal(/마지막 인출/.test(none), false, '모르는 시각을 지어내지 않는다');
  E.takeEdgeJobs('EDGE-A', { startAck: true });
  for (const [before, want] of [[180_000 - 5, /마지막 인출 5분 전/], [3 * 3_600_000, /마지막 인출 3시간 전/], [44 * 3_600_000, /마지막 인출 47시간 전/], [2 * 3_600_000, /마지막 인출 2일 전/], [3 * 86_400_000, /마지막 인출 5일 전/]]) {
    const r = await waited('edge-a', 'x:e11b', before);
    assert.match(r, want); assert.match(r, /켜져 있지만 앞 작업을 끝내지 못했거나 그 뒤 통신이 끊겼습니다/);
    assert.equal(/v3\.92 미만|개별 토큰이 없습니다/.test(r), false, '가져간 적이 있는 엣지에 맞지 않는 원인을 말하지 않는다');
  }
  // 앞 묶음의 회신이 끝내 오지 않은 엣지 — 그 뒤에 줄 서 있던 묶음의 사유도 '마지막 인출' 쪽이다
  const a = put('edge-a', 'x:e11c'); assert.equal(E.takeEdgeJobs('edge-a', { startAck: false }).length, 1); mock.timers.tick(1); const b = put('edge-a', 'x:e11d');
  mock.timers.tick(E.resultMs('change', 1, 4)); await turns(); assert.equal(a.v?.lost, true); assert.equal(b.v, null, '앞 묶음이 끝난 때부터 다시 센다');
  mock.timers.tick(E.PICKUP_MS); await turns();
  assert.match(b.v.reason, /마지막 인출 6분 전/); assert.match(b.v.reason, /앞 작업을 끝내지 못했거나/);
});

test('E11 — 공유 토큰으로 온 인출은 "인출" 로 세지 않고 "개별 토큰이 아니어서 거절됨" 으로 따로 기억해 사유로 쓴다(주장한 이름 · 64자) · 그 뒤 개별 토큰으로 인출하면 다시 인출 쪽', async () => {
  const shared = process.env.CENTRAL_TOKEN;
  const r = await api('pwrotate-ops?startAck=1&tls=1&enc=1', shared, { headers: { 'X-Agent-Name': 'edge-a' } });
  assert.equal(r.status, 403); assert.equal((await r.json()).agentTokenRequired, true);
  assert.deepEqual(E.edgeInfoView(), [{ agent: 'edge-a', lastClaimAt: null, tls: null, enc: null, demo: null, tokenRejectedAt: t0 }], '인출로 세지 않는다 — 전송 방식도 모름');
  const why = await waited('edge-a', 'x:e11e', 60_000 - 5);
  assert.match(why, /그 이름으로 온 요청이 개별 토큰이 아니어서 거절됨\(3분 전\)/); assert.equal(/엣지가 꺼졌거나/.test(why), false);
  // 개별 토큰으로 인출하면(문제가 풀렸다) 인출 쪽 문구로
  assert.equal((await api('pwrotate-ops?startAck=1', tokA)).status, 200);
  const ok = await waited('edge-a', 'x:e11f'); assert.match(ok, /마지막 인출 2분 전/); assert.equal(/거절됨/.test(ok), false);
  // 다시 공유 토큰으로 바뀌면 거절 쪽 — 마지막 인출도 함께 말한다
  await api('pwrotate-ops', shared, { headers: { 'X-Agent-Name': 'EDGE-A' } });
  const both = E.edgeInfoView(); assert.equal(both.length, 1, '같은 엣지는 한 줄(대소문자 무시)'); assert.equal(both[0].tokenRejectedAt, Date.now()); assert.equal(both[0].lastClaimAt, Date.now() - E.PICKUP_MS - 5); assert.equal(both[0].agent, 'edge-a');
  const back = await waited('edge-a', 'x:e11g'); assert.match(back, /거절됨\(2분 전\)/); assert.match(back, /마지막 인출 4분 전/);
  const s = put('edge-a', 'x:e11h'); mock.timers.tick(E.PICKUP_MS - 20_000); await api('pwrotate-ops', shared, { headers: { 'X-Agent-Name': 'edge-a' } }); mock.timers.tick(20_000); await turns();
  assert.match(s.v.reason, /거절됨\(20초 전\)/, '묶음을 넣은 뒤에 온 거절도 사유로 쓴다(시한이 찬 때 계산)');
  // 이름은 질의 → 헤더 순서로 읽고 64자에서 자른다 · 이름이 없으면 기억하지 않는다 · 시작 · 회신 라우트의 거절은 인출이 아니다
  E._resetForTest();
  await api(`pwrotate-ops?agent=${encodeURIComponent('q'.repeat(90))}`, shared, { headers: { 'X-Agent-Name': 'head-name' } });
  await api('pwrotate-ops', shared);
  for (const p of ['pwrotate-start', 'pwrotate-result']) assert.equal((await api(p, shared, { method: 'POST', body: JSON.stringify({ id: 'x', agent: 'body-name' }), headers: { 'X-Agent-Name': 'post-name' } })).status, 403);
  assert.deepEqual(E.edgeInfoView().map((v) => v.agent), ['q'.repeat(64)]);
});

test('E11 — 기억은 200곳까지(오래된 것부터 버린다) · 주장뿐인 이름이 실제 인출 기록을 밀어내지 못한다', () => {
  for (let i = 0; i < 250; i += 1) { E.takeEdgeJobs(`edge-${i}`); mock.timers.tick(1); }
  let v = E.edgeInfoView(); assert.equal(v.length, 200); assert.equal(v.some((x) => x.agent === 'edge-0'), false); assert.equal(v.some((x) => x.agent === 'edge-249'), true);
  for (let i = 0; i < 250; i += 1) E.noteTokenRejected(`fake-${i}`);
  v = E.edgeInfoView(); assert.equal(v.filter((x) => x.lastClaimAt != null).length, 200); assert.equal(v.filter((x) => x.tokenRejectedAt != null).length, 200);
  E.takeEdgeJobs('edge-50'); for (let i = 0; i < 199; i += 1) E.takeEdgeJobs(`more-${i}`);
  assert.equal(E.edgeInfoView().some((x) => x.agent === 'edge-50'), true, '다시 온 엣지는 최근 것으로 센다');
  for (const bad of ['', '   ', null, undefined, {}, 7]) E.noteTokenRejected(bad);
  assert.equal(E.edgeInfoView().filter((x) => x.tokenRejectedAt != null).length, 200);
  E._resetForTest(); E.noteTokenRejected(` ${'z'.repeat(5_000)} `); assert.deepEqual(E.edgeInfoView().map((x) => x.agent), ['z'.repeat(64)], '큐도 스스로 자른다(라우트만 믿지 않는다)');
});

/* ── 회신 없는 묶음 ── */
test('lost — 회신이 오지 않아 닫힌 묶음은 종류와 무관하게 lost:true · unknown 은 변경만 · 시작 전에 닫힌 것에는 없다', async () => {
  for (const kind of E.EDGE_KINDS) {
    for (const startAck of [true, false]) {
      E._resetForTest(); const s = put('edge-a', 'x:lost', {}, kind);
      const [g] = E.takeEdgeJobs('edge-a', { startAck }); if (startAck) assert.equal(E.startEdgeJob(g.id, 'edge-a').go, true);
      mock.timers.tick(E.resultMs(kind, 1, 4)); await turns();
      assert.equal(s.v?.ok, false, kind); assert.equal(s.v.lost, true, `${kind} startAck=${startAck}`); assert.equal(s.v.unknown, kind === 'change' ? true : undefined, kind); assert.equal(s.v.notSent, undefined);
    }
    E._resetForTest(); const t = put('edge-a', 'x:lost2', {}, kind); E.takeEdgeJobs('edge-a', { startAck: true }); mock.timers.tick(E.START_MS); await turns();
    assert.equal(t.v?.notSent, true); assert.equal(t.v.lost, undefined, '시작을 알리지 않은 묶음은 보내지 않은 것이다');
  }
});

/* ── 소스 모양 ── */
test('소스 — 실행은 한 곳 · 시작 승인 경로는 비밀을 다루지 않는다 · 전송 판정은 공용 함수 하나 · 저장 정책은 읽기만', () => {
  const w = stripComments(fs.readFileSync(path.join(SRC, 'agent/pwrotateWorker.js'), 'utf8'));
  const q = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate/edgeOps.js'), 'utf8'));
  assert.equal((w.match(/await runPwRotateJob\(/g) || []).length, 1, '실행을 부르는 곳은 하나 — 되풀이하는 곳이 없다');
  assert.equal((w.match(/pwrotate-result`/g) || []).length, 1); assert.equal((w.match(/pwrotate-start`/g) || []).length, 1); assert.equal((w.match(/pwrotate-ops`/g) || []).length, 1);
  assert.match(w, /centralUrlTransport\(/); assert.equal(/startsWith\(['"]http/.test(w), false);
  assert.match(w, /secretsPolicyCached/); assert.equal(/sealSecret|ensureKeyCheck|masterKey/.test(w), false);
  const fn = q.slice(q.indexOf('export function startEdgeJob'), q.indexOf('export function completeEdgeJob'));
  assert.ok(fn.length > 100); assert.equal(/secret/i.test(fn), false);
});
