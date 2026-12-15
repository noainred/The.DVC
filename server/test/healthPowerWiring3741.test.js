/**
 * v3.74.1(반증 5회차 결함 6) — 서비스 점검 '전력 수집(iDRAC/OME)' 행의 **연결부를 실제 진입 함수로** 시험한다.
 *   healthPowerRow3741 은 판정 · 증거 셈을 직접 부르고 연결부(puller 의 기록 · poller 의 주기 기록 · store 순서)는 소스 스윕으로만 지켰다 —
 *   반증이 스윕을 통과하는 행동 회귀 두 가지를 재현했다(S1: 정규 주기 기록을 수동 폴에서만 → 4회차 B 회귀 · S2: hosts > 0 일 때만 기록 →
 *   SAN 전용 엣지가 재시작 뒤 '꺼짐' 대신 영구 '확인 중'). 루트 CLAUDE.md 'push/pull 진입 함수는 실제로 호출하는 테스트를 둔다'.
 *  ① 실제 pullNow(127.0.0.1 가짜 엣지) → 기록 파일 → 재시작(메모리 비움) → 엣지 불통 pull → 행(4회차 F · S2)
 *  ② 실제 pollNow(불통 iDRAC) → 주기 기록 → 행(4회차 B · S1) · 긴급중단 중 · 해제 직후 · 다시 폴(결함 3)
 *  ③ 주기 pull 꺼짐(결함 2) · 업그레이드 첫 기동처럼 기록 없이 끊긴 엣지(결함 4 — 판정 보류)
 * 장비 쪽은 live 모드(목 표본이 섞이지 않게) · vCenter 는 등록하지 않는다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'healthPowerWiring3741-'));
Object.assign(process.env, { CONFIG_DIR: DIR, DATA_DIR: DIR, IDRAC_DB_DIR: DIR, DATA_SOURCE: 'live', AUTH_ENABLED: 'true', IPAM_WRITE_WORKER: '0' });
const edges = [];
after(async () => {
  for (const e of edges) await e.close().catch(() => {});
  try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ }
  process.once('exit', () => { try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 종료 중 */ } });
});
const COLS = path.join(DIR, 'collectors.json');
const REG = path.join(DIR, 'idrac.json');
const SENDERS = path.join(DIR, 'collector-power-state.json');

const { store } = await import('../src/store.js');
const { config } = await import('../src/config.js');
const H = await import('../src/health/services.js');
const CS = await import('../src/collector/state.js');
const P = await import('../src/collector/puller.js');
const PS = await import('../src/collector/powerSenders.js');
const PC = await import('../src/idrac/pollCycle.js');
const IP = await import('../src/idrac/poller.js');
const ES = await import('../src/security/emergencyStop.js');

/** 가짜 엣지(평문 HTTP · 127.0.0.1) — /api/collector/export 만 답한다(전력 호스트 hosts 개 · 표본 나이 ageMs). */
function startFakeEdge({ hosts = 3, ageMs = 30_000, prefix = 'esx' } = {}) {
  const srv = http.createServer((req, res) => {
    if (!req.url.startsWith('/api/collector/export')) { res.writeHead(404); return res.end(); }
    const now = Date.now();
    const byHost = [];
    for (let i = 0; i < hosts; i++) byHost.push({ host: `${prefix}-${i}`, watts: 300 + i, ts: now - ageMs, serverName: `${prefix}-${i}`, serverId: i + 1, serviceTag: '', model: '' });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ version: '3.74.1', datacenter: 'dc1', agent: prefix, hostname: prefix, mock: false, generatedAt: now, poller: {}, omeDevices: 0, hosts: byHost.length, authDeny: null, power: { byHost }, servers: [] }));
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => {
    const e = { port: srv.address().port, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(() => r()); }) };
    edges.push(e); ok(e);
  }));
}
/** 불통 엣지 — 연결을 받자마자 끊는다(닫은 포트 번호를 다시 쓰면 병렬 시험이 그 번호를 잡는 경합이 있다 — 반증 6회차 추정). */
async function deadEdge() {
  const srv = http.createServer();
  srv.on('connection', (sock) => sock.destroy());
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const e = { port: srv.address().port, close: () => new Promise((r) => { srv.close(() => r()); }) };
  edges.push(e); return e.port;
}
const col = (id, port) => ({ id, name: id, url: `http://127.0.0.1:${port}`, token: 'x', enabled: true });
const pr = async () => { await store.refresh({ force: true }); return H.getServiceCheck({ isAdmin: true }).checks.find((c) => c.key === 'power'); };
/** 재시작 흉내 — 메모리(수집기 상태 · 원격 값 · 기록 캐시 · 폴 주기)를 비우고 파일만 남긴다. */
function restart(ids) {
  PS._resetPowerSendersForTest();
  for (const id of ids) { CS.clearCollectorStatus(id); CS.clearCollectorHosts(id); }
  PC._resetIdracPollCycleForTest();
}

test('W1 실제 pullNow → 기록 파일 → 재시작 → 엣지 불통 — 보내던 곳은 주의 · SAN 전용은 출처 아님(4회차 F · 반증 5회차 S2)', async () => {
  const pwr = await startFakeEdge({ hosts: 3, prefix: 'pw' });
  const san = await startFakeEdge({ hosts: 0, prefix: 'san' });
  fs.writeFileSync(COLS, JSON.stringify({ collectors: [col('e-pw', pwr.port), col('e-san', san.port)] }));
  await P.pullNow();
  let r = await pr();
  assert.equal(r.status, 'ok', r.detail);
  assert.match(r.detail, /^물리 실측 3대\(iDRAC 0 · OME 0 · 원격 3\) · .* · 전력 원격 수집기 1곳/);
  PS._flushPowerSendersForTest();
  const rec = JSON.parse(fs.readFileSync(SENDERS, 'utf8')).collectors;
  assert.equal(rec['e-pw']?.sends, true, '전력을 보낸 pull 이 남긴다');
  assert.equal(rec['e-san']?.sends, false, '전력 호스트 0 인 정상 pull 도 남긴다(안 보냄 — 재시작 뒤 출처에서 뺀다)');

  // 재시작 — 두 엣지 모두 끊겼다(처음부터 실패 · neverOk)
  restart(['e-pw', 'e-san']);
  const dead = await deadEdge();
  fs.writeFileSync(COLS, JSON.stringify({ collectors: [col('e-pw', dead), col('e-san', dead)] }));
  r = await pr();
  assert.equal(r.status, 'unknown', `첫 pull 전 — 확인 중: ${r.detail}`);
  await P.pullNow();
  r = await pr();
  assert.equal(r.status, 'warn', `재시작 뒤 처음부터 끊긴 '보내던' 엣지 — 꺼짐 · 정상이 아니다: ${r.detail}`);
  assert.match(r.detail, /전력을 보내던 원격 수집기 1곳이 실패 중입니다/);
  assert.match(r.detail, /전력 원격 수집기 1곳\(실패 1\)/, 'SAN 전용(기록: 안 보냄)은 세지 않는다');

  // SAN 전용만 남으면 출처가 없다(재시작 앞뒤가 같다)
  fs.writeFileSync(COLS, JSON.stringify({ collectors: [col('e-san', dead)] }));
  r = await pr();
  assert.equal(r.status, 'off', r.detail);
  fs.rmSync(COLS, { force: true });
  restart(['e-pw', 'e-san']);
});

test('W2 실제 pollNow(불통 iDRAC) → 주기 기록 → 주의 · 긴급중단 중 판정하지 않음 · 해제 직후 확인 중(4회차 B · 반증 5회차 S1 · 결함 3)', async () => {
  fs.writeFileSync(REG, JSON.stringify({ servers: [{ id: 'i1', name: 'bm1', host: 'https://127.0.0.1:1', username: 'root', password: 'pw' }] }));
  try {
    let r = await pr();
    assert.equal(r.status, 'unknown', `폴 전 — 확인 중: ${r.detail}`);
    assert.match(r.detail, /폴이 아직 끝나지 않아 확인 중입니다 · 폴 대상 iDRAC 1대 · OME 연결 0개/);
    await IP.pollNow();   // 정규 주기(수동 아님) — 기록은 수동 여부와 무관해야 한다
    r = await pr();
    assert.equal(r.status, 'warn', `이 기동에서 폴했는데 값이 없다: ${r.detail}`);
    assert.match(r.detail, /이 기동에서 폴한 iDRAC · OME 1곳에서 전력 값이 하나도 없습니다/);

    ES.setEmergencyStop(true, ['t1', 't2']);
    try {
      await IP.pollNow();   // 중단 중 주기 — '긴급중단' 으로 건너뛴 기록
      r = await pr();       // store.refresh 는 중단 중 돌지 않는다(스냅샷이 언다)
      assert.equal(r.status, 'unknown', `긴급중단 중 — 중단 전 판정(주의)을 그대로 보이지 않는다: ${r.detail}`);
      assert.match(r.detail, /긴급중단 중 — 수집과 스냅샷 갱신이 멈춰 판정하지 않습니다/);
    } finally { ES.setEmergencyStop(false, ['t1', 't2']); }
    r = await pr();
    assert.equal(r.status, 'unknown', r.detail);
    assert.match(r.detail, /긴급중단이 풀린 뒤 iDRAC · OME 폴이 아직 끝나지 않아 확인 중입니다/, '해제됐는데 \'멈춰 있습니다\' 라고 말하지 않는다');
    await IP.pollNow();
    r = await pr();
    assert.equal(r.status, 'warn', r.detail);
  } finally {
    ES._resetEmergencyStopForTest(); fs.rmSync(path.join(DIR, 'emergency-stop.json'), { force: true });
    fs.rmSync(REG, { force: true }); PC._resetIdracPollCycleForTest();
  }
});

test('W3 주기 pull 꺼짐은 출처 아님(결함 2 · 6회차 A — 상태 꼴과 무관) · 기록 없이 끊긴 엣지는 판정 보류(결함 4)', async () => {
  const dead = await deadEdge();
  fs.writeFileSync(COLS, JSON.stringify({ collectors: [col('e-old', dead)] }));
  fs.rmSync(SENDERS, { force: true }); PS._resetPowerSendersForTest();   // 기록 파일이 없다(이 기록을 쓰기 전 판에서 올라온 첫 기동)
  try {
    await P.pullNow();
    let r = await pr();
    assert.equal(r.status, 'unknown', r.detail);
    assert.match(r.detail, /원격 수집기 1곳이 실패 중인데 전력을 보내는지 기록이 없어 판정을 보류합니다/);
    assert.doesNotMatch(r.detail, /기동 뒤 아직 받지 못해/, '수십 번 실패한 엣지를 진행 중인 확인처럼 말하지 않는다');

    // 주기 pull 꺼짐 — 재시작 뒤 받은 적 없는 곳(기록: 보냄)은 기다려도 오지 않는다
    restart(['e-old']);
    fs.writeFileSync(SENDERS, JSON.stringify({ v: 1, collectors: { 'e-old': { sends: true, at: 1 } } })); PS._resetPowerSendersForTest();
    const was = config.collector.pullIntervalMs;
    config.collector.pullIntervalMs = 0;
    try {
      r = await pr();
      assert.equal(r.status, 'off', `확인 중이 아니다: ${r.detail}`);
      assert.match(r.detail, /주기 pull 꺼짐\(COLLECTOR_PULL_INTERVAL_MS=0\)으로 받지 않는 1곳/);
      // 6회차 A(재현): pull 이 아닌 경로가 심은 상태(자기등록 버전 표지 · 미검증 등록 표지)가 있어도 출처 아님 — 영구 '확인 중' · '실패 중' 이 아니다
      for (const st of [{ version: '3.74.0', registeredVersion: true }, { ok: false, error: '등록 URL 검증 실패', unverified: true }]) {
        CS.setCollectorStatus('e-old', st);
        r = await pr();
        assert.equal(r.status, 'off', `${JSON.stringify(st)}: ${r.detail}`);
        CS.clearCollectorStatus('e-old');
      }
      // 즉시 당김(위임 스캔 회신 — pull 꺼짐에도 돈다)으로 받은 신선한 값은 정상 · 그 뒤 오래된 표본만 오면 '오래됨(주의)' 이 아니라 출처 아님
      const live = await startFakeEdge({ hosts: 2, prefix: 'po' });
      fs.writeFileSync(COLS, JSON.stringify({ collectors: [col('e-old', live.port)] }));
      assert.equal(await P.pullCollectorByAgent('e-old'), true);
      r = await pr();
      assert.equal(r.status, 'ok', r.detail); assert.match(r.detail, /원격 2\)/);
      const old = await startFakeEdge({ hosts: 2, prefix: 'po', ageMs: 3 * 3_600_000 });
      fs.writeFileSync(COLS, JSON.stringify({ collectors: [col('e-old', old.port)] }));
      assert.equal(await P.pullCollectorByAgent('e-old'), true);
      r = await pr();
      assert.equal(r.status, 'off', `pull 꺼짐 — 오래된 표본을 주의로 올리지 않는다: ${r.detail}`);
      assert.match(r.detail, /으로 받지 않는 1곳\(그 가운데 이 기동에 받던 값이 오래된 곳 1\)/, '사실은 적는다(반증 7회차 1)');
    } finally { config.collector.pullIntervalMs = was; }
    restart(['e-old']);
    r = await pr();
    assert.equal(r.status, 'unknown', '주기 pull 이 켜져 있으면 첫 pull 전은 확인 중(기록: 보냄)');
  } finally { restart(['e-old']); fs.rmSync(COLS, { force: true }); fs.rmSync(SENDERS, { force: true }); }
});
