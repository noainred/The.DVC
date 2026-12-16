import './_isolateConfig.js';
/**
 * 화면 반증 11e회차(커밋 9dc6db0ac 반증) — 실제 진입 함수를 부르는 시험:
 *   N1 vcenters.json 손상도 입력 오류로(S2 memo 시한 시계 역행은 readErrRecover11c 의 도우미를 쓰는 그쪽 시험)
 *   S3 엣지 OS push 틱 — 세대 읽기가 던져도 틱이 던지지 않고 상태에 남긴다 · 한 시간 전체 전송 간격도 시계 역행에 굳지 않는다
 *   N3 간격 길이 변이(서버 정보 · 집중 모니터링 규칙 — 간격 안에는 디스크를 보지 않는다 · 지나면 · 시계가 뒤로 가면 다시 읽는다)
 *   N4 · 참고: 노트 라우트를 실제로 부른다(409 · 본문에 status 칸 없음 · 목록의 못 읽음 표지)
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { config } = await import('../src/config.js');
const realRead = fs.readFileSync;
const realNow = Date.now;
const failing = new Set();   // 읽기 오류(EACCES)를 낼 파일의 절대 경로
fs.readFileSync = function (f, ...a) {
  if (typeof f === 'string' && failing.has(path.resolve(f))) throw Object.assign(new Error(`EACCES: permission denied, open '${f}'`), { code: 'EACCES' });
  return realRead.call(this, f, ...a);
};
after(() => { fs.readFileSync = realRead; Date.now = realNow; });
let T = realNow();
const clock = (t) => { T = t; Date.now = () => T; };
const real = () => { Date.now = realNow; };
const quiet = async (fn) => { const w = console.warn; const e = console.error; const l = console.log; console.warn = () => {}; console.error = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = w; console.error = e; console.log = l; } };
const CF = (n) => path.resolve(path.join(config.configDir, n));
const HOUR9 = 9 * 3_600_000;

const SI = await import('../src/serverinfo/store.js');
const FA = await import('../src/focusmon/alerts.js');
const SD = await import('../src/ipam/scanDatacenterSource.js');
const PUSH = await import('../src/agent/osScanPush.js');
const RN = await import('../src/release-notes.js');

test('N3 서버 정보 저장소 — 간격 안에는 다시 읽지 않고 · 간격이 지나면 · 시계가 뒤로 가면 다시 읽는다', () => quiet(() => {
  const f = CF('server-info.json');
  fs.writeFileSync(f, JSON.stringify({ v: 1, servers: { s1: { ok: true } } }));
  SI._resetServerInfoStoreForTest();
  const t0 = realNow(); clock(t0);
  try {
    failing.add(f);
    assert.equal(SI.storeLoadError(), 'EACCES', '시험 전제: 읽기 오류');
    failing.delete(f);   // 권한을 고쳤다(파일 그대로)
    clock(t0 + 1000);
    assert.equal(SI.storeLoadError(), 'EACCES', '간격 안에는 디스크를 보지 않는다(간격 길이가 0 이면 여기서 풀린다 — 변이 N3)');
    clock(t0 + SI.READ_RETRY_MS + 1000);
    assert.equal(SI.storeLoadError(), '', '간격이 지나면 다시 읽는다');
    assert.ok(SI.getResult('s1'), '다시 읽은 값');
    // 시계 역행: 실패 직후 시계가 9시간 뒤로 — 그 차만큼 굳지 않는다
    SI._resetServerInfoStoreForTest(); clock(t0);
    failing.add(f); assert.equal(SI.storeLoadError(), 'EACCES'); failing.delete(f);
    clock(t0 - HOUR9);
    assert.equal(SI.storeLoadError(), '', '시계가 뒤로 가면 곧바로 다시 읽는다');
  } finally { failing.delete(f); real(); SI._resetServerInfoStoreForTest(); fs.rmSync(f, { force: true }); }
}));

test('N3 집중 모니터링 경보 규칙 — 간격 안에는 다시 읽지 않고 · 간격이 지나면 · 시계가 뒤로 가면 다시 읽는다', () => quiet(() => {
  const f = CF(FA.RULES_FILE);
  fs.writeFileSync(f, JSON.stringify({ rules: [] }));
  FA._resetForTest();
  const t0 = realNow(); clock(t0);
  try {
    failing.add(f);
    assert.equal(FA.rulesLoadError()?.readError, true, '시험 전제: 읽기 오류');
    failing.delete(f);
    clock(t0 + 1000);
    assert.equal(FA.rulesLoadError()?.readError, true, '간격 안에는 디스크를 보지 않는다(간격 길이 0 변이가 여기서 죽는다)');
    clock(t0 + 31_000);
    assert.equal(FA.rulesLoadError(), null, '간격이 지나면 다시 읽는다');
    FA._resetForTest(); clock(t0);
    failing.add(f); assert.equal(FA.rulesLoadError()?.readError, true); failing.delete(f);
    clock(t0 - HOUR9);
    assert.equal(FA.rulesLoadError(), null, '시계가 뒤로 가면 곧바로 다시 읽는다');
  } finally { failing.delete(f); real(); FA._resetForTest(); fs.rmSync(f, { force: true }); }
}));

test('N1 스캔 데이터센터 판정 — vcenters.json 손상(형식 오류)도 입력 오류로 싣는다(예전: 오류 없이 vCenter 0개)', () => quiet(() => {
  const f = CF('vcenters.json');
  const had = fs.existsSync(f) ? realRead(f, 'utf8') : null;
  try {
    fs.writeFileSync(f, '{ broken');
    const r = SD.currentScanDatacenters([{ id: 'n1-corrupt' }], { now: realNow() + 60_000 });
    assert.ok(typeof r.inputs?.errors?.vcenters === 'string' && r.inputs.errors.vcenters.length > 0, `손상이 입력 오류로: ${JSON.stringify(r.inputs?.errors)}`);
  } finally {
    for (const n of fs.readdirSync(config.configDir)) if (n.startsWith('vcenters.json.corrupt.')) fs.rmSync(path.join(config.configDir, n), { force: true });
    if (had == null) fs.rmSync(f, { force: true }); else fs.writeFileSync(f, had);
  }
}));

test('S3 엣지 OS push 틱 — 세대 읽기가 던져도 틱은 던지지 않고 실패를 상태에 남긴다 · 진행 표지는 풀린다', () => quiet(async () => {
  const prev = { push: config.agent.pushOsScan, url: config.agent.centralUrl };
  config.agent.pushOsScan = true; config.agent.centralUrl = 'https://central.invalid';
  try {
    PUSH._resetOsScanPushForTest();
    const boom = () => { throw new Error('적재 실패(시험)'); };
    let p;
    PUSH._setOsStoreGenForTest(boom);
    assert.doesNotThrow(() => { p = PUSH.osScanPushTick(realNow()); }, '틱이 던지지 않는다(예전: 타이머 콜백이 던지고 상태는 비었다)');
    assert.ok(p && typeof p.then === 'function', '못 읽으면 보내러 간다');
    const r = await p;
    assert.equal(r.ok, false); assert.match(r.error, /OS 인벤토리 저장소를 읽지 못해 보내지 않았습니다/, '반증 11f N2: 적재 실패는 전송 실패 문구가 아니다(원문 대신 코드 — readErrRecover11f N2)');
    assert.equal(PUSH.osScanPushStatus().last?.ok, false, '상태에 실패가 남는다(무음 실패 아님)');
    const r2 = await PUSH.pushOsScanNow();
    assert.notEqual(r2.reason, 'push 진행 중', '진행 표지는 풀렸다');
  } finally { config.agent.pushOsScan = prev.push; config.agent.centralUrl = prev.url; PUSH._resetOsScanPushForTest(); }
}));

test('S3 엣지 OS push 틱 — 바뀐 것이 없을 때 한 시간 전체 전송 간격: 간격 안에는 쉬고 · 시계가 뒤로 가면 곧바로 보낸다', () => quiet(async () => {
  const prev = { push: config.agent.pushOsScan, url: config.agent.centralUrl };
  config.agent.pushOsScan = true; config.agent.centralUrl = 'https://central.invalid';
  try {
    const t0 = realNow();
    PUSH._resetOsScanPushForTest({ okAt: t0, okGen: 7 });
    const fullMs = PUSH.osScanPushStatus().fullMs;
    PUSH._setOsStoreGenForTest(() => 7);
    assert.equal(PUSH.osScanPushTick(t0 + 1000), null, '바뀐 것이 없고 간격 안 — 보내지 않는다');
    let n = 0; const genThenFail = () => { n += 1; if (n === 1) return 7; throw new Error('보내기 단계(시험 — 네트워크 없이 끝낸다)'); };
    PUSH._setOsStoreGenForTest(genThenFail);
    const p = PUSH.osScanPushTick(t0 - HOUR9);
    assert.ok(p, '시계가 뒤로 가면 곧바로 따라잡기 전송(예전: 역행한 만큼 쉬었다)');
    await p;
    PUSH._resetOsScanPushForTest({ okAt: t0, okGen: 7 }); n = 0; PUSH._setOsStoreGenForTest(genThenFail);
    const p2 = PUSH.osScanPushTick(t0 + fullMs + 1000);
    assert.ok(p2, '간격이 지나면 보낸다'); await p2;
  } finally { config.agent.pushOsScan = prev.push; config.agent.centralUrl = prev.url; PUSH._resetOsScanPushForTest(); }
}));

test('N4 · 참고 노트 라우트(실제 호출) — 읽기 오류면 저장 · 삭제 409(본문에 status 칸 없음) · 목록은 못 읽음 표지를 싣는다', () => quiet(async () => {
  const express = (await import('express')).default;
  const { registerDeployLlm } = await import('../src/routes/admin/deployLlm.js');
  const { registerSearchNotes } = await import('../src/routes/api/searchNotes.js');
  const admin = express.Router(); registerDeployLlm(admin);
  const api = express.Router(); registerSearchNotes(api);
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.user = { username: 'noainred', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } }; next(); });
  app.use('/api/admin', admin); app.use('/api', api);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const f = CF('release-notes.json');
  fs.writeFileSync(f, JSON.stringify({ notes: [{ version: '9.9.1', title: 'a', notes: ['x'] }] }));
  try {
    failing.add(f);
    const s = await fetch(`${base}/admin/release-notes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: '9.9.2', title: 'b', notes: 'y' }) });
    const sb = await s.json();
    assert.equal(s.status, 409, JSON.stringify(sb)); assert.equal(sb.error, 'readError'); assert.equal('status' in sb, false, '내부 칸(status)은 본문에 싣지 않는다');
    const d = await fetch(`${base}/admin/release-notes/9.9.1`, { method: 'DELETE' });
    const db = await d.json();
    assert.equal(d.status, 409, JSON.stringify(db)); assert.equal('status' in db, false);
    const l = await (await fetch(`${base}/release-notes`)).json();
    assert.deepEqual(l.unread, { user: 'EACCES' }, '목록에 못 읽음 표지(오류 코드만)');
    assert.equal(l.notes.some((n) => n.source === 'user'), false, '사용자 노트는 빠진 판');
    failing.delete(f);
    const l2 = await (await fetch(`${base}/release-notes`)).json();
    assert.equal('unread' in l2, false, '회복하면 표지가 없다');
    assert.ok(l2.notes.some((n) => n.version === '9.9.1'));
    const s2 = await fetch(`${base}/admin/release-notes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: '9.9.2', title: 'b', notes: 'y' }) });
    assert.equal(s2.status, 200);
    const bad = await fetch(`${base}/admin/release-notes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: 'x' }) });
    assert.equal(bad.status, 400, '형식 오류는 예전대로 400');
  } finally { failing.delete(f); fs.rmSync(f, { force: true }); RN._resetBuiltinNotesForTest(); await new Promise((r) => srv.close(r)); }
}));
