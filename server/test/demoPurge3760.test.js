import './_isolateConfig.js';
/**
 * v3.76.0 — live 로 바꾸면 데모 시드를 걷어 내는 정리 단계(mock/demo/purge.js) · 반증 F1~F7 수정(사용자 결정 2026-12-03 '① 구조 재설계').
 *
 * 고정하는 것
 *  ① 정리 단계 규약 — mock · 데이터 소스를 못 읽음이면 아무것도 하지 않는다 · 단계 하나가 던져도 나머지는 돈다 · 지운 것이 있으면 감사 한 건 ·
 *     live 구간마다 처음 몇 번만 · 다시 mock 이면 횟수를 새로 센다 · 동시에 부르면 진행 중인 것을 함께 기다린다.
 *  ② 실제 저장소 — mock 에서 실제 넣기 함수로 시드(IP 스캔 · 엣지 토큰 · 토큰 적용 기록 · 백업 실행 · 포탈 백업 VM · 게스트 조사) + 사람 데이터를 섞은 뒤
 *     live 정리: 데모만 사라지고 사람 데이터는 남는다 · 정리 뒤 실제 엣지가 같은 대역을 보고해도 가짜 변화(호스트명 · MAC)가 나오지 않는다(F1a).
 *  ③ F4 — 데모 토큰만 있으면 '개별 토큰 있음' 이 아니다(central 게이트).
 *  ④ 위키 · 게시판 · 이슈 — 넣은 기록 · 손대지 않은 저장소만 비운다(섞이면 남긴다) · 남은 샘플 이슈는 기한 알림 · P0 채팅으로 가지 않는다(F2 · F3).
 *  ⑤ F5 정기 보고 — 데모 회차(만든 사람 demo-seed)만 지우고 예약 회차는 남는다 · DB 파일이 없으면 만들지 않는다.
 *  ⑥ SAN 플로우 · 집중 모니터링 — 시드가 만든 것만.
 *  ⑦ F7 Ping — 한 번 넣었으면(표지) 데모 대상을 다 지워도 다시 넣지 않는다.
 *  ⑧ · ⑧b 스냅샷 이력 — 표지(기록하는 순간에만)가 있는 것만 걷는다 · 옛 DB 에는 표지를 달지 않는다(6차 X1).
 *  ⑨ 기동마다 처음 몇 번 · 지우지 않은 것 감사 중복 없음.  ⑩ 6차 X2(자동 모드 vc.mock 표지) · X4(live 에서 남은 mock 스냅샷은 기록하지 않음).
 *  ⑪ 7차 Y3(데모 기록은 실제 자료를 바꾸지 않음 · 실제 기록은 데모가 쓴 날을 같은 날 덮음) · Y2(DB 못 엶 = 오류 · 상한 유지) · mock 모드 기록.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openRawDb } from './_rawDb.js';

process.env.DATA_SOURCE = 'mock';
const { config } = await import('../src/config.js');
const CFG = config.configDir;
const { setDataSource } = await import('../src/runtime-settings.js');
const gen = await import('../src/mock/generator.js');
const SNAP = gen.generateSnapshot();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Math.floor(Date.now() / HOUR) * HOUR;   // 정시 경계(docs/rules/common.md — 기준 시각)
const P = await import('../src/mock/demo/purge.js');
const { auditEntriesWithAction } = await import('../src/audit.js');
const live = (fn) => async () => { assert.equal(setDataSource('live').ok, true); try { return await fn(); } finally { setDataSource('mock'); } };

test('① 정리 단계 규약 — mock · 못 읽음 무동작 · 단계 격리 · 감사 · live 구간 횟수 · 진행 중 공유', async () => {
  P._resetDemoPurgeForTest();
  let calls = 0;
  const steps = [
    ['a', '가', () => { calls++; return 3; }],
    ['b', '나', () => { calls++; throw new Error('터짐'); }],
    ['c', '다', () => { calls++; return { x: 2, kept: ['이슈(mixed)'] }; }],
    ['d', '라', () => { calls++; return 0; }],
  ];
  assert.equal(await P.purgeDemoSeedsIfLive({ mock: true, steps }), null, 'mock — 아무것도 안 한다');
  assert.equal(calls, 0);
  assert.equal(await P.purgeDemoSeedsIfLive({ mock: false, steps, sourceUnread: () => ({ readError: true }) }), null, '데이터 소스를 못 읽으면 지우지 않는다');
  assert.equal(await P.purgeDemoSeedsIfLive({ mock: false, steps, sourceUnread: () => { throw new Error('x'); } }), null, '판정이 던져도 지우지 않는다');
  assert.equal(calls, 0);
  const a0 = auditEntriesWithAction('demo.purge').length;
  const k0 = auditEntriesWithAction(P.KEPT_AUDIT_ACTION).length;
  const r = await P.purgeDemoSeedsIfLive({ mock: false, steps, sourceUnread: () => null });
  assert.equal(calls, 4, '던진 단계 뒤도 돈다');
  assert.equal(r.removed, 5);
  assert.deepEqual(r.by, { a: 3, c: 2 });
  assert.match(r.notes.b, /오류: 터짐/);
  assert.match(r.notes.c, /사람 손이 닿아 남김: 이슈\(mixed\)/);
  const rows = auditEntriesWithAction('demo.purge');
  assert.equal(rows.length, a0 + 1, '지운 것 한 건');
  assert.ok(rows.at(-1).user === 'system' && /가 3 · 다 2/.test(rows.at(-1).detail), '지운 것 감사');
  const keptRows = auditEntriesWithAction(P.KEPT_AUDIT_ACTION);
  assert.equal(keptRows.length, k0 + 1, '남긴 것 한 건(따로 — 같은 내용이면 다시 적지 않으려고 동작 이름을 나눈다)');
  assert.ok(keptRows.at(-1).user === 'system' && /지우지 않은 것: .*다: 사람 손이 닿아 남김/.test(keptRows.at(-1).detail), '남긴 것 감사');
  // live 구간마다 LIVE_PASSES 번까지
  for (let i = 1; i < P.LIVE_PASSES; i++) assert.ok(await P.purgeDemoSeedsIfLive({ mock: false, steps, sourceUnread: () => null }));
  const c0 = calls;
  assert.equal(await P.purgeDemoSeedsIfLive({ mock: false, steps, sourceUnread: () => null }), null, '다 쓴 뒤에는 돌지 않는다');
  assert.equal(calls, c0);
  assert.ok(await P.purgeDemoSeedsIfLive({ mock: false, steps, sourceUnread: () => null, force: true }), 'force 는 횟수를 무시');
  await P.purgeDemoSeedsIfLive({ mock: true, steps });   // 다시 mock — 횟수를 새로 센다
  assert.ok(await P.purgeDemoSeedsIfLive({ mock: false, steps, sourceUnread: () => null }), 'mock 을 거치면 다시 돈다');
  // 진행 중 공유
  P._resetDemoPurgeForTest();
  let release; const gate = new Promise((res) => { release = res; });
  let slow = 0;
  const s2 = [['s', '느림', async () => { slow++; await gate; return 1; }]];
  const p1 = P.purgeDemoSeedsIfLive({ mock: false, steps: s2, sourceUnread: () => null });
  const p2 = P.purgeDemoSeedsIfLive({ mock: false, steps: s2, sourceUnread: () => null });
  assert.equal(p1, p2, '진행 중인 정리를 함께 기다린다');
  release();
  assert.equal((await p1).removed, 1);
  assert.equal(slow, 1);
  // '나중에'(null)를 돌려준 단계가 있으면 횟수가 끝나도 한 번 더 본다
  P._resetDemoPurgeForTest();
  let later = 0;
  const s3 = [['p', '정기', () => { later++; return null; }]];
  for (let i = 0; i < P.LIVE_PASSES; i++) await P.purgeDemoSeedsIfLive({ mock: false, steps: s3, sourceUnread: () => null });
  assert.ok(await P.purgeDemoSeedsIfLive({ mock: false, steps: s3, sourceUnread: () => null }), '못 한 단계 — 한 번 더');
  // 재반증 N4 — 오류를 함께 돌려줘도 그때까지 지운 수는 센다(감사 '걷어 냄' 이 빠지지 않게)
  P._resetDemoPurgeForTest();
  const a1 = auditEntriesWithAction('demo.purge').length;
  const r4 = await P.purgeDemoSeedsIfLive({ mock: false, steps: [['e', '부분', () => ({ results: 4, settings: 0, error: '배정 파일 쓰기 실패' })]], sourceUnread: () => null });
  assert.equal(r4.removed, 4);
  assert.match(r4.notes.e, /오류: 배정 파일 쓰기 실패/);
  assert.ok(auditEntriesWithAction('demo.purge').slice(a1).some((x) => /부분 4/.test(x.detail)), '지운 것 감사');
  // 재반증 N3 — 정리 도중 다시 mock 이 되면 남은 단계는 하지 않는다(실제 데이터 소스로)
  P._resetDemoPurgeForTest();
  let after = 0;
  assert.equal(setDataSource('live').ok, true);
  let r3;
  try {
    r3 = await P.purgeDemoSeedsIfLive({ sourceUnread: () => null, steps: [
      ['x', '첫', () => { assert.equal(setDataSource('mock').ok, true); return 2; }],
      ['y', '둘', () => { after++; return 7; }],
    ] });
  } finally { setDataSource('mock'); }
  assert.equal(after, 0, 'mock 으로 돌아간 뒤 단계는 돌지 않는다');
  assert.equal(r3.removed, 2);
  assert.equal(r3.stopped, 'mock');
  P._resetDemoPurgeForTest();
});

test('② 실제 저장소 — 데모만 걷히고 사람 데이터는 남는다 · 정리 뒤 실제 엣지 보고에 가짜 변화 없음(F1a) · ③ F4 central 게이트', async () => {
  const st = await import('../src/ipam/scanStore.js');
  const lg = await import('../src/ipam/scanLog.js');
  const ch = await import('../src/ipam/changeLog.js');
  const ipd = await import('../src/mock/demo/ipscan.js');
  const at = await import('../src/central/agentTokens.js');
  const tj = await import('../src/central/tokenApplyJob.js');
  const etd = await import('../src/mock/demo/edgetoken.js');
  const runs = await import('../src/veeam/run/runs.js');
  const pv = await import('../src/veeam/run/portalVms.js');
  const brd = await import('../src/mock/demo/backupRun.js');
  const gs = await import('../src/security/guestScanScheduler.js');
  const gsd = await import('../src/mock/demo/guestscan.js');
  const { store } = await import('../src/store.js');

  // mock — 실제 넣기 함수로 시드
  const sIp = await ipd.ensureIpScanDemo(SNAP, { now: NOW });
  assert.ok(sIp.seeded?.merged > 1000, JSON.stringify(sIp));
  assert.ok((await etd.ensureEdgeTokenDemo({ now: NOW })).tokens >= 3);
  assert.equal(at.hasAnyAgentToken(), false, 'F4 — 데모 토큰(평문 없는 해시)만 있으면 개별 토큰이 없는 것이다');
  const origGet = store.get; store.get = () => SNAP;
  try { assert.ok((await brd.ensureBackupRunDemo(SNAP, { now: NOW })).runs >= 10); } finally { store.get = origGet; }
  assert.equal((await gsd.ensureGuestScanDemo(SNAP, { now: NOW, seed: gs.seedDemoGuestScans })).seeded, 6);
  // 사람 데이터
  at.issueAgentToken('real-edge-01');
  assert.equal(at.hasAnyAgentToken(), true, '사람이 발급한 토큰이 있으면 있다');
  const human = { ip: '10.250.1.5', openPorts: [22], services: ['SSH'], names: { dns: 'real-host.corp.example' }, tried: ['dns'] };
  st.mergeScanResults([human], NOW, 'edge-real');
  st.saveScanSettings('edge-real', { enabled: true, ranges: ['10.250.1.0/24'] });
  lg.recordScanLog({ event: 'report', agent: 'edge-real', scanned: 254, alive: 1, durationMs: 1000, dropped: 0, message: '' });
  // 재반증 N2 — 사람이 'mock-' 으로 지은 엣지(토큰 발급이 막지 않는다)의 자료는 데모가 아니다
  assert.equal(at.issueAgentToken('mock-lab').ok !== false, true);
  // 변이 M13 · 재반증 5차 — 사람이 데모 엣지 이름으로 다시 발급해 실제 엣지가 인증한 이름은 사람 것이다(이름만 보고 지우면 안 된다).
  //   '인증' = central 게이트가 이름 바인딩을 통과한 요청에서 적는 것(noteAgentClaim — 실제 게이트는 demoPurgeClaim3760 시험). 토큰이 맞기만 한 것(사용 시각)은 아니다.
  const sgpTok = at.issueAgentToken('mock-Edge-Singapore');
  assert.equal(sgpTok.ok, true);
  // 보안 잔여 11-27 G6 L4: 기록은 `{ record: true }` 를 주는 centralRouter.use 한 곳뿐(기본 호출은 기록 안 함) — 게이트와 같은 호출로 본다
  assert.equal(at.resolveAgentByToken(sgpTok.token, { record: true }), 'mock-Edge-Singapore', '토큰이 맞았다(사용 시각 — 바인딩 전에 찍힌다)');
  assert.ok(!at.humanClaimedAgentNames().has('mock-edge-singapore'), '사용 시각만으로는 사람 것이 아니다(바인딩 전 — 403 으로 끝날 요청도 찍힌다)');
  assert.equal(at.noteAgentClaim('mock-Edge-Singapore'), true, '게이트가 바인딩 통과 뒤 적는다');
  assert.equal(at.noteAgentClaim('mock-Edge-Singapore'), false, '한 번만 쓴다');
  // 5차(추정 → 고침): 회전(재발급)해도 남는다 — 4차의 lastUsedAt 판정은 회전이 비워 그 엣지가 다시 '데모'(보고 끊김 알림 막힘 · 자료 정리 대상)가 됐다
  assert.equal(at.issueAgentToken('mock-Edge-Singapore').ok, true);
  assert.equal(at.listAgentTokens().find((t) => t.agent === 'mock-Edge-Singapore')?.lastUsedAt, null, '회전 — 사용 시각은 비었다');
  assert.ok(at.humanClaimedAgentNames().has('mock-edge-singapore'), '회전해도 인증한 이름은 남는다');
  // 재반증 4차 S2 — 발급만 하고 인증한 적 없는 토큰은 사람 것으로 보지 않는다(mock 동안 시드 이름으로 다시 발급 — 그 이름의 자료는 아직 데모뿐이다)
  const seoulTok = at.issueAgentToken('mock-Edge-Seoul');
  assert.equal(seoulTok.ok, true);
  assert.equal(at.listAgentTokens().find((t) => t.agent === 'mock-Edge-Seoul')?.lastUsedAt, null);
  // 5차(추정 → 고침): 다른 이름의 엣지에 잘못 넣은 토큰 — 토큰은 맞아 사용 시각이 찍히지만 게이트가 403(바인딩)이라 적지 않는다
  assert.equal(at.resolveAgentByToken(seoulTok.token, { record: true }), 'mock-Edge-Seoul');
  assert.ok(at.listAgentTokens().find((t) => t.agent === 'mock-Edge-Seoul')?.lastUsedAt > 0);
  assert.ok(!at.humanClaimedAgentNames().has('mock-edge-seoul'), '바인딩을 통과한 적 없는 재발급 이름은 사람 것이 아니다');
  assert.equal(at.noteAgentClaim('real-edge-01'), false, '시드 이름이 아니면 적지 않는다(목록은 시드 이름뿐)');
  assert.ok(!at.humanClaimedAgentNames().has('real-edge-01'));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(CFG, 'central-agent-tokens.json'), 'utf8')).claimed, ['mock-edge-singapore'], '파일의 claimed 칸');
  const seoul0 = Object.values(st.getScanResults()).filter((x) => x.agent === 'mock-Edge-Seoul').length;
  assert.ok(seoul0 > 0, '재발급한 이름의 데모 결과가 있다');
  // 변이 M12 — 데모 표지가 있어도 시드가 쓰지 않은 이름이면 남긴다(가져온 · 손으로 고친 파일 — 표지 하나만 보고 지우지 않는다)
  const tokFile = path.join(CFG, 'central-agent-tokens.json');
  const tokJson = JSON.parse(fs.readFileSync(tokFile, 'utf8'));
  tokJson.tokens.push({ agent: 'edge-imported', hash: 'a'.repeat(64), createdAt: NOW, lastUsedAt: null, note: '', demo: true });
  fs.writeFileSync(tokFile, JSON.stringify(tokJson)); at._resetAgentTokenCache();
  assert.ok(at.listAgentTokens().some((t) => t.agent === 'edge-imported'), '손으로 넣은 항목을 읽었다');
  const lab = { ip: '10.251.7.9', openPorts: [443], services: ['HTTPS'], names: { dns: 'lab-gw.corp.example' }, tried: ['dns'] };
  st.saveScanSettings('mock-lab', { enabled: true, ranges: ['10.251.7.0/24'] });
  st.mergeScanResults([lab], NOW, 'mock-lab');
  lg.recordScanLog({ event: 'report', agent: 'mock-lab', scanned: 254, alive: 1, durationMs: 900, dropped: 0, message: '' });
  ch.appendChanges([{ type: 'new-ip', ip: lab.ip, agent: 'mock-lab', services: ['HTTPS'] }], NOW);
  const alerts = await import('../src/alerts.js');
  assert.ok(alerts.scanStaleTargets().some((a) => a.name === 'mock-lab'), "사람 엣지 'mock-lab' 은 '스캔 보고 끊김' 대상이다");
  assert.ok(alerts.scanStaleTargets().every((a) => a.name !== 'mock-Edge-Seoul'), '데모 엣지는 아니다');
  // 재반증 3차 C3 — 사람이 토큰으로 가져간 데모 이름은 사람 엣지다('끊김' 을 알린다)
  assert.ok(alerts.scanStaleTargets().some((a) => a.name === 'mock-Edge-Singapore'), "사람이 가져간 'mock-Edge-Singapore' 는 끊김 판정 대상");
  const sgpResults0 = Object.values(st.getScanResults()).filter((x) => x.agent === 'mock-Edge-Singapore').length;
  assert.ok(sgpResults0 > 0, '가져간 이름의 결과가 있다');
  const sgpLog0 = lg.listScanLog({ limit: 1000 }).entries.filter((e) => e.agent === 'mock-Edge-Singapore').length;
  const sgpChg0 = ch.listChanges({ limit: 1000 }).entries.filter((e) => e.agent === 'mock-Edge-Singapore').length;
  assert.ok(sgpLog0 > 0 && sgpChg0 > 0, `가져간 이름의 로그 ${sgpLog0} · 변화 기록 ${sgpChg0}`);
  const runs0 = runs.listRuns().length; const pv0 = pv.listPortalVms().length;
  assert.ok(runs0 >= 10 && pv0 > 0);
  const tok0 = at.listAgentTokens().length;
  const job0 = tj.listJobs({ limit: 50 }).length;
  assert.ok(job0 >= 5);
  const demoIp = Object.entries(st.getScanResults()).find(([, r]) => r.agent === 'mock-Edge-Shanghai' && r.names?.dns)?.[0];
  assert.ok(demoIp, '데모 엣지 결과가 있다');

  // live 정리
  P._resetDemoPurgeForTest();
  const r = await live(() => P.purgeDemoSeedsIfLive({ sourceUnread: () => null }))();
  assert.ok(r && r.removed > 1000, JSON.stringify(r));
  for (const k of ['ipScan', 'ipScanLog', 'ipChanges', 'agentTokens', 'tokenJobs', 'backupRuns', 'portalVms', 'guestScans']) assert.ok(r.by[k] > 0, `${k} 를 지웠다 ${JSON.stringify(r.by)}`);
  // 재반증 3차 C3 — 사람이 토큰으로 가져간 데모 이름의 스캔 자료는 남기고 감사에 적는다(이름만 보고 지우지 않는다)
  assert.match(r.notes.ipScan || '', /mock-Edge-Singapore\(사람 토큰\)/, JSON.stringify(r.notes));
  assert.doesNotMatch(r.notes.ipScan || '', /mock-Edge-Seoul/, '인증한 적 없는 재발급 이름은 남기지 않는다');
  // 재반증 4차 S2 — 인증한 적 없는 재발급 이름(Seoul)의 데모 자료는 걷히고, 없는 엣지에 '스캔 보고 끊김' 을 알리지 않는다
  assert.equal(Object.values(st.getScanResults()).filter((x) => x.agent === 'mock-Edge-Seoul').length, 0, '재발급 이름의 데모 결과');
  assert.equal(st.loadScanSettings('mock-Edge-Seoul').enabled, false, '재발급 이름의 데모 배정');
  assert.ok(lg.listScanLog({ limit: 1000 }).entries.every((e) => e.agent !== 'mock-Edge-Seoul'), '재발급 이름의 데모 로그');
  assert.ok(ch.listChanges({ limit: 1000 }).entries.every((e) => e.agent !== 'mock-Edge-Seoul'), '재발급 이름의 데모 변화 기록');
  assert.ok(alerts.scanStaleTargets().every((a) => a.name !== 'mock-Edge-Seoul'), '없는 엣지에 끊김 알림 없음');
  assert.ok(st.loadScanSettings('mock-Edge-Singapore').enabled, '가져간 이름의 배정');
  assert.equal(Object.values(st.getScanResults()).filter((x) => x.agent === 'mock-Edge-Singapore').length, sgpResults0, '가져간 이름의 결과');
  assert.ok(Object.keys(st.getAgentReports()).includes('mock-Edge-Singapore'), '가져간 이름의 보고');
  assert.equal(lg.listScanLog({ limit: 1000 }).entries.filter((e) => e.agent === 'mock-Edge-Singapore').length, sgpLog0, '가져간 이름의 로그');
  assert.equal(ch.listChanges({ limit: 1000 }).entries.filter((e) => e.agent === 'mock-Edge-Singapore').length, sgpChg0, '가져간 이름의 변화 기록');
  assert.ok(alerts.scanStaleTargets().some((a) => a.name === 'mock-Edge-Singapore'));
  // IP 스캔 — 데모 엣지 흔적 없음 · 사람 것은 남음
  const res = st.getScanResults();
  const HUMAN = new Set(['mock-lab', 'mock-Edge-Singapore']);   // 재반증 3차 C3: 사람이 토큰으로 가져간 데모 이름(Singapore)도 사람 엣지다
  assert.ok(Object.values(res).every((x) => HUMAN.has(x.agent) || !/^mock-/i.test(x.agent)), '데모 엣지 결과 없음');
  assert.equal(res[human.ip]?.agent, 'edge-real', '사람 엣지 결과는 남는다');
  assert.equal(st.getIpHistory(demoIp), null, '데모 이력 없음');
  assert.ok(st.getIpHistory(human.ip), '사람 이력은 남는다');
  assert.ok(st.listScanAgents().every((a) => HUMAN.has(a.name) || !/^mock-/i.test(a.name)), '데모 엣지 배정 없음');
  assert.ok(st.loadScanSettings('edge-real').enabled, '사람 엣지 배정은 남는다');
  assert.ok(Object.keys(st.getAgentReports()).every((k) => HUMAN.has(k) || !/^mock-/i.test(k)));
  assert.ok(st.getScanRuns(1000).every((x) => HUMAN.has(x.agent) || !/^mock-/i.test(x.agent)));
  assert.ok(lg.listScanLog({ limit: 1000 }).entries.every((e) => HUMAN.has(e.agent) || !/^mock-/i.test(e.agent)), '데모 로그 줄 없음');
  assert.ok(lg.listScanLog({ limit: 1000 }).entries.some((e) => e.agent === 'edge-real'), '사람 로그 줄은 남는다');
  assert.ok(ch.listChanges({ limit: 1000 }).entries.every((e) => HUMAN.has(e.agent) || !/^mock-/i.test(e.agent)), '데모 변화 기록 없음');
  // 재반증 N2 — 'mock-lab'(사람 엣지)의 배정 · 결과 · 이력 · 보고 · 로그 · 변화 기록 · 토큰은 그대로
  assert.ok(st.loadScanSettings('mock-lab').enabled, "'mock-lab' 배정");
  assert.equal(res[lab.ip]?.agent, 'mock-lab', "'mock-lab' 결과");
  assert.ok(st.getIpHistory(lab.ip), "'mock-lab' 이력");
  assert.ok(lg.listScanLog({ limit: 1000 }).entries.some((e) => e.agent === 'mock-lab'), "'mock-lab' 로그");
  assert.ok(ch.listChanges({ limit: 1000 }).entries.some((e) => e.agent === 'mock-lab'), "'mock-lab' 변화 기록");
  // 토큰 · 기록 · 백업 · 게스트 조사
  assert.deepEqual(at.listAgentTokens().map((t) => t.agent).sort(), ['edge-imported', 'mock-Edge-Seoul', 'mock-Edge-Singapore', 'mock-lab', 'real-edge-01'], '사람이 발급한 토큰은(인증 전이라도) 남는다');
  assert.ok(tok0 > 1);
  assert.equal(tj.listJobs({ limit: 50 }).length, 0);
  assert.equal(runs.listRuns().length, 0);
  assert.equal(pv.listPortalVms().length, 0);
  assert.equal(gs.listGuestScans().length, 0);
  // F1a — 정리 뒤 실제 엣지가 같은 데모 대역을 보고: 이전 상태가 없으니 이름 · MAC 변화가 아니다
  const emitted = [];
  const unsub = st.onScanChanges((b) => emitted.push(b));
  st.mergeScanResults([{ ip: demoIp, openPorts: [22], services: ['SSH'], names: { dns: 'other-name.real.example' }, tried: ['dns'] }], NOW + HOUR, 'edge-real2');
  await new Promise((res2) => setTimeout(res2, 20));
  unsub();
  const types = emitted.flatMap((b) => b.changes.map((c) => c.type));
  assert.ok(!types.includes('rename') && !types.includes('mac-change'), `정리 뒤 가짜 변화 없음 — ${JSON.stringify(types)}`);
  // 두 번째 정리는 지울 것이 없다(파일을 다시 쓰지 않는다)
  P._resetDemoPurgeForTest();
  const r2 = await live(() => P.purgeDemoSeedsIfLive({ sourceUnread: () => null }))();
  assert.equal(r2.removed, 0, JSON.stringify(r2));
  // 재반증 3차 C3 — 토큰 목록을 못 읽으면 누가 가져간 이름인지 모르므로 스캔 자료는 건너뛴다(끝냄으로 적지 않는다)
  fs.writeFileSync(tokFile, '{ 깨진 토큰 목록'); at._resetAgentTokenCache();
  assert.equal(at.humanClaimedAgentNames(), null);
  P._resetDemoPurgeForTest();
  const r3 = await live(() => P.purgeDemoSeedsIfLive({ sourceUnread: () => null }))();
  for (const k of ['ipScan', 'ipScanLog', 'ipChanges']) assert.match(r3.notes[k] || '', /토큰 목록을 읽지 못함/, `${k} ${JSON.stringify(r3.notes)}`);
  assert.ok(alerts.scanStaleTargets().every((a) => a.name !== 'mock-Edge-Singapore'), '모르면 시드 이름은 끊김 판정에서 뺀다(데모 경보가 실제 채널로 가지 않게)');
});

test('④ 위키 · 게시판 · 이슈 — 넣은 기록 · 손대지 않은 저장소만 비운다 · 남은 샘플 이슈는 기한 알림 · P0 채팅 없음(F2 · F3)', async () => {
  const docs = await import('../src/mock/demo/docs.js');
  const seedReg = await import('../src/mock/demo/docsSeed.js');
  const I = await import('../src/issues/store.js');
  const W = await import('../src/wiki/store.js');
  const B = await import('../src/bulletin/store.js');
  const N = await import('../src/issues/notify.js');
  const A = await import('../src/issues/automation.js');
  const now = Date.now();
  const r = await docs.ensureDocsDemo(SNAP, { now });
  assert.deepEqual([r.issues, r.pages, r.posts, r.skipped.length], [12, 12, 5, 0]);
  const reg = seedReg.readDocsSeed();
  assert.equal(reg.issues.ids.length, 12);
  assert.equal(reg.wiki.ids.length, 12);
  assert.equal(reg.board.ids.length, 5);
  assert.deepEqual(reg.wiki.spaces, ['pub']);
  // F3 — P0 채팅: 샘플 P0 는 보내지 않는다(mock · live 모두) · 사람이 만든 P0 는 보낸다(대조)
  const sent = [];
  A._setAutomationChatForTest(async (text) => { sent.push(text); return ['slack:200']; });
  try {
    const p0 = I.listIssues({ done: 'all', limit: 100 }).rows.find((x) => x.priority === 'p0');
    assert.ok(p0, '샘플 P0 가 있다');
    const ev = { type: 'created', actor: p0.reporter, issue: { key: p0.key, id: p0.id, type: 'incident', priority: 'p0', assignee: p0.assignee, reporter: p0.reporter, title: p0.title } };
    const settings = { automation: { p0Chat: true } };
    await A.runAutomation(ev, settings);
    await live(() => A.runAutomation(ev, settings))();
    assert.equal(sent.length, 0, `샘플 P0 는 팀 채팅으로 가지 않는다 — ${sent.join(' | ')}`);
    await live(() => A.runAutomation({ type: 'created', actor: 'kim', issue: { key: 'ISS-999', id: 'x-real', type: 'incident', priority: 'p0', assignee: 'lee', reporter: 'kim', title: '실제 장애' } }, settings))();
    assert.equal(sent.length, 1, '대조 — 사람이 만든 P0 는 보낸다');
  } finally { A._setAutomationChatForTest(null); }

  // 사람이 이슈에 댓글 → 이슈 저장소는 섞임(남김) · 위키 · 게시판은 손대지 않음(비움)
  const seedIssue = I.listIssues({ done: 'open', limit: 100 }).rows.find((x) => x.dueAt);
  I.addComment(seedIssue.key, { body: '확인했습니다' }, 'real-kim');
  P._resetDemoPurgeForTest();
  const out = await live(() => docs.purgeDocsDemo({ now }))();
  assert.equal(out.issues, 0);
  assert.equal(out.pages, 12);
  assert.equal(out.posts, 5);
  assert.deepEqual(out.kept, ['이슈(mixed)']);
  assert.equal(I.listIssues({ done: 'all', limit: 100 }).all, 12, '섞인 이슈 저장소는 그대로');
  assert.equal(W.searchPages({ q: '', includeArchived: true, limit: 100 }).total, 0, '위키를 비웠다');
  assert.equal(W.getSpace?.('pub')?.homeMd ?? '', '', '공용 스페이스 설정(샘플 대문)도 비웠다');
  assert.equal(B.listPosts({ limit: 50 }).all, 0, '게시판을 비웠다');
  const reg2 = seedReg.readDocsSeed();
  assert.ok(reg2.wiki.purgedAt && !reg2.wiki.ids.length && reg2.issues.ids.length === 12, JSON.stringify(reg2).slice(0, 200));

  // F2 — live 에서 남은 샘플 이슈의 기한 · SLA · 멈춤 알림이 나가지 않는다(알림함 · 메일 · 채팅 모두 묶음으로 가므로 묶음 수로 본다)
  const due = await live(() => N.scanDue(now + 30 * DAY))();
  assert.equal(due, 0, '샘플 이슈 기한 알림 없음');
  assert.equal(N.isDemoNotifyEvent({ type: 'due', actor: '', issue: { key: seedIssue.key, assignee: seedIssue.assignee, reporter: seedIssue.reporter } }, false), true, 'live 에서도 샘플 이슈는 가린다(이벤트 모양 — issues/store evIssue: 키 · 담당 · 보고자)');
  // 사람이 자기에게 다시 맡기면 그 사람 일이다(알림을 되살린다)
  assert.equal(seedReg.isSeedIssue(I.getIssue(seedIssue.key)), true, '맡기기 전 — 샘플');
  I.assignIssue(seedIssue.key, 'real-kim', 'real-kim');
  const cur = I.getIssue(seedIssue.key);
  assert.equal(cur.assignee, 'real-kim');
  assert.equal(seedReg.isSeedIssue(cur), false, '사람이 맡은 샘플은 더는 샘플 알림 억제 대상이 아니다');
  assert.equal(N.isDemoNotifyEvent({ type: 'due', actor: '', issue: { key: cur.key, id: cur.id, assignee: cur.assignee } }, false), false, 'live — 그 사람에게 알림이 간다');

  // 다시 mock 으로 — 정리된 저장소(위키 · 게시판)는 다시 넣을 수 있다(이슈는 남아 있으니 넣지 않는다)
  docs._resetDocsDemoForTest();
  const again = await docs.ensureDocsDemo(SNAP, { now });
  assert.deepEqual([again.issues, again.pages, again.posts], [0, 12, 5], JSON.stringify(again));
  // 재반증 N1 — 정리는 번호를 되감지 않는다: 다시 넣은 문서는 13번부터 · 이슈 저장소를 비운 뒤 사람 이슈는 옛 샘플 키를 다시 쓰지 않는다
  const nums = W.searchPages({ q: '', includeArchived: true, limit: 100 }).rows.map((x) => x.num);
  assert.ok(nums.length === 12 && Math.min(...nums) > 12, `문서 번호 되감지 않음 — ${nums.join(',')}`);
  const oldKeys = seedReg.readDocsSeed().issues.keys;
  assert.ok(I.purgeIssuesIfAll(() => true).removed === 12);
  const mine = I.createIssue({ title: '실제 장애 — 스토리지 지연', type: 'incident', priority: 'p2' }, 'real-kim');
  assert.ok(mine.key && !oldKeys.includes(mine.key), `사람 이슈 키 ${mine.key} 는 샘플 키(${oldKeys.join(',')})가 아니다`);
  assert.ok(W.searchPages({ q: '', issueKey: mine.key, includeArchived: true, limit: 10 }).total === 0, '남은 샘플 문서가 사람 이슈를 가리키지 않는다');
  // 재반증 N6 — 키만 같은 사람 이슈를 샘플로 보지 않는다(id 가 있으면 id 로만 · 이벤트는 키 + 보고자 demo-)
  assert.equal(seedReg.isSeedIssue({ id: 'human-id-1', key: oldKeys[0], reporter: 'demo-kim', assignee: '' }), false, 'id 가 기록에 없다');
  assert.equal(seedReg.isSeedIssue({ key: oldKeys[0], reporter: 'real-kim', assignee: '' }), false, '이벤트 — 보고자가 사람');
  assert.equal(seedReg.isSeedIssue({ key: oldKeys[0], reporter: 'demo-kim', assignee: '' }), true, '이벤트 — 기록의 키 + 데모 보고자');
  // 재반증 3차 C4 — 섞인 게시판에서 사람이 샘플 글을 다 지웠으면 '남김' 으로 알리지 않고 기록을 비운다(재기동마다 '남김' 감사가 쌓였다 ·
  //   다시 mock 이 돼도 넣지 않는다 — 사람 글이 있는 저장소다)
  B.createPost({ title: '사람 글', body: '본문' }, 'real-kim');
  const o1 = await live(() => docs.purgeDocsDemo({ now }))();
  assert.ok(o1.kept.includes('게시판(mixed)'), `샘플이 남은 섞인 게시판은 남김 — ${JSON.stringify(o1)}`);
  assert.ok(!o1.kept.some((k) => k.startsWith('이슈')), `이슈 저장소에는 사람 이슈만 남았다 — 남김이 아니다 ${JSON.stringify(o1)}`);
  assert.equal(seedReg.readDocsSeed().issues.ids.length, 0, '이슈 기록을 비웠다');
  const boardIds = seedReg.readDocsSeed().board.ids;
  assert.equal(boardIds.length, 5);
  for (const id of boardIds) B.deletePost(id, 'admin', { isAdmin: true });
  const o2 = await live(() => docs.purgeDocsDemo({ now }))();
  assert.ok(!o2.kept.some((k) => k.startsWith('게시판')), `샘플이 하나도 없으면 남김이 아니다 — ${JSON.stringify(o2)}`);
  assert.equal(o2.posts, 0);
  const reg3 = seedReg.readDocsSeed();
  assert.equal(reg3.board.ids.length, 0, '기록을 비웠다(다음부터 보지 않는다)');
  assert.ok(!reg3.board.purgedAt, '비운 것이 아니라 사람 것이 됐다(purgedAt 없음)');
  assert.equal(B.listPosts({ limit: 50 }).all, 1, '사람 글은 그대로');
  const o3 = await live(() => docs.purgeDocsDemo({ now }))();
  assert.deepEqual(o3, { removed: 0 }, `기록이 모두 비어 더 보지 않는다 — ${JSON.stringify(o3)}`);
  docs._resetDocsDemoForTest();
  const again2 = await docs.ensureDocsDemo(SNAP, { now });
  assert.equal(again2.posts, 0, '사람 저장소에는 다시 넣지 않는다');
  // 위키도 같다 — 휴지통에 있는 샘플은 '남은 것'(되살릴 수 있다) · 영구 삭제까지 하면 남김이 아니다
  assert.equal(again2.pages, 12, '위키는 앞의 정리가 비운 저장소라 다시 넣었다');
  W.createPage({ title: '사람 문서', body: '본문', spaceId: 'pub' }, 'real-kim');
  const wikiIds = seedReg.readDocsSeed().wiki.ids;
  for (let pass = 0; pass < 12; pass++) for (const id of wikiIds) { try { W.deletePage(id, 'admin', { isMod: true }); } catch { /* 하위 문서가 먼저 */ } }
  const w1 = await live(() => docs.purgeDocsDemo({ now }))();
  assert.ok(w1.kept.includes('위키(mixed)'), `휴지통의 샘플은 남은 것 — ${JSON.stringify(w1)}`);
  // 재반증 4차 W1 — 샘플 스페이스 설정(대문 · 담당 · 당번 — 데모 이름)이 아직 있다(샘플 문서가 휴지통에 남은 동안은 손대지 않는다)
  assert.ok(W.spaceView('pub').owners.includes('demo-kim') && W.spaceView('pub').oncall.length > 0, JSON.stringify(W.spaceView('pub')).slice(0, 200));
  for (const id of wikiIds) W.purgeTrashItem(id, 'admin', { isMod: true });
  const w2 = await live(() => docs.purgeDocsDemo({ now }))();
  assert.ok(!(w2.kept || []).some((k) => k.startsWith('위키')), JSON.stringify(w2));
  assert.equal(seedReg.readDocsSeed().wiki.ids.length, 0);
  assert.equal(W.searchPages({ q: '', includeArchived: true, limit: 100 }).total, 1, '사람 문서는 그대로');
  // 샘플 문서가 하나도 없으면 사람 손이 닿지 않은 샘플 스페이스 설정도 걷는다(기본값 — 빈 설정) · 지운 것으로 센다
  assert.equal(w2.spaces, 1, JSON.stringify(w2));
  const pubAfter = W.spaceView('pub');
  assert.deepEqual([pubAfter.homeMd, pubAfter.notice, pubAfter.quickLinks, pubAfter.owners, pubAfter.oncall], ['', null, [], [], []], JSON.stringify(pubAfter).slice(0, 200));
  // store 단위 — 사람이 손댄 스페이스(판정 false)는 남기고, 넣은 샘플 문서가 남아 있으면(left > 0) 샘플 스페이스도 건드리지 않는다
  W.updateSpace('pub', { homeMd: '사람 대문' }, 'real-kim');
  assert.equal(W.spaceView('pub').homeMd, '사람 대문');
  const humanPageId = W.searchPages({ q: '', includeArchived: true, limit: 100 }).rows?.[0]?.id;
  assert.ok(humanPageId, '사람 문서 id');
  assert.deepEqual(W.purgeWikiIfAll(() => false, () => false, { recorded: () => false }), { kept: 'mixed', recordedLeft: 0 });
  assert.equal(W.spaceView('pub').homeMd, '사람 대문', '사람이 고친 스페이스(판정 false)는 남는다');
  assert.deepEqual(W.purgeWikiIfAll(() => false, () => true, { recorded: (p) => p.id === humanPageId }), { kept: 'mixed', recordedLeft: 1 });
  assert.equal(W.spaceView('pub').homeMd, '사람 대문', '샘플 문서가 남아 있으면 스페이스를 건드리지 않는다');
  assert.deepEqual(W.purgeWikiIfAll(() => false, () => true, { recorded: () => false }), { kept: 'mixed', recordedLeft: 0, spacesRemoved: 1 });
  assert.equal(W.spaceView('pub').homeMd, '');
  assert.equal(W.searchPages({ q: '', includeArchived: true, limit: 100 }).total, 1, '문서는 그대로');

  // 손대지 않은 판정 — 사람 칸
  assert.equal(seedReg.touchedByHuman({ createdBy: 'demo-kim', comments: [{ author: 'demo-lee' }], watchers: ['demo-park'] }), false);
  assert.equal(seedReg.touchedByHuman({ createdBy: 'demo-kim', comments: [{ author: 'kim' }] }), true);
  assert.equal(seedReg.touchedByHuman({ by: 'demo-kim', likes: ['demo-a', 'lee'] }), true);
  assert.equal(seedReg.touchedByHuman({ by: 'demo-kim', blockedBy: ['ISS-3'] }), false, 'blockedBy 는 이슈 키 — 사람 칸이 아니다');
});

test('⑤ F5 정기 보고 — 데모 회차만 지우고 예약 회차는 남는다 · DB 가 없으면 만들지 않는다', async () => {
  const db = await import('../src/periodic/db.js');
  const svc = await import('../src/periodic/service.js');
  const file = db.periodicDbFile();
  assert.equal(await db.deleteRunsBy('demo-seed'), 0);
  assert.ok(!fs.existsSync(file), 'DB 가 없으면 열지 않는다(만들지 않는다)');
  // 데모 백필은 지난 회차에 '데모 회차' 표지(만든 사람 demo-seed)를 남긴다 — 예약 회차('schedule')와 가를 수 있어야 정리가 예약 회차를 건드리지 않는다
  const { store } = await import('../src/store.js');
  const origGet = store.get; store.get = () => SNAP;
  let bf;
  try { bf = await svc.demoBackfillRuns(NOW); } finally { store.get = origGet; }
  assert.ok(bf?.made >= 10, JSON.stringify(bf));
  const seeded = await db.listRuns({ from: 0, limit: 100 });
  assert.equal(seeded.total, bf.made);
  assert.ok(seeded.runs.length === bf.made && seeded.runs.every((x) => x.by === svc.DEMO_RUN_BY), `백필 회차 표지 — ${JSON.stringify(seeded.runs.map((x) => x.by))}`);
  // 재반증 N7 — 정리가 돌기 전에 예약 틱이 같은 기간을 만나도: mock 이면 'exists' · live 면 데모 회차를 지우고 실제 회차를 만든다
  // 가장 최근 일일 회차(그 앞에도 데모 회차가 있다 — 재반증 3차 C1 은 그 앞 회차가 '직전' 으로 실리는지 본다)
  const one = seeded.runs.filter((x) => x.kind === 'daily').sort((a, b) => b.slot - a.slot)[0];
  assert.ok(seeded.runs.some((x) => x.kind === 'daily' && x.slot < one.slot), '그 앞 기간에도 데모 일일 회차가 있다');
  store.get = () => SNAP;
  try {
    const m1 = await svc.generateRun({ kind: one.kind, slot: one.slot, now: one.slot, deliver: false });
    assert.equal(m1.code, 'exists', JSON.stringify(m1).slice(0, 200));
    // mock 에서는 데모 회차끼리 직전 대비를 보인다(시연 — 재반증 3차 C1 은 live 만 거른다). 미리보기는 보관하지 않는다.
    const prevDemo = seeded.runs.filter((x) => x.kind === 'daily' && x.slot < one.slot).sort((a, b) => b.slot - a.slot)[0];
    const pv = await svc.generateRun({ kind: one.kind, slot: one.slot, now: one.slot, preview: true, deliver: false });
    assert.equal(pv.ok, true, JSON.stringify(pv).slice(0, 200));
    assert.ok(pv.doc && typeof pv.doc === 'object' && 'prevId' in pv.doc, '미리보기 문서에 직전 회차 칸이 있다');
    assert.equal(pv.doc.prevId, prevDemo.id, 'mock 의 직전 회차는 앞 기간의 데모 회차다');
    const l1 = await live(() => svc.generateRun({ kind: one.kind, slot: one.slot, now: one.slot, deliver: false }))();
    assert.equal(l1.ok, true, JSON.stringify(l1).slice(0, 200));
    // 재반증 3차 C1 — live 의 실제 회차는 데모 회차를 '직전 회차' 로 쓰지 않는다(그 직전 대비가 메일 · 채팅으로 나갔다)
    const made = await db.getRun(one.id);
    assert.equal(made.run?.by, 'schedule');
    assert.ok(made.run.doc && typeof made.run.doc === 'object', '회차 문서가 있다(아래 검사가 헛돌지 않게)');
    assert.ok('prevId' in made.run.doc, '문서에 직전 회차 칸이 있다');
    assert.equal(made.run.doc.prevId, null, `직전 회차가 데모 회차다: ${made.run.doc.prevId}`);
    // mock 에서는 데모 회차끼리 직전 대비를 보인다(시연)
    const demoPrev = await db.previousRun('daily', one.periodFrom ?? one.slot);
    assert.equal(demoPrev?.by, svc.DEMO_RUN_BY, '대조 — 걸러 내지 않으면 데모 회차가 직전이다');
  } finally { store.get = origGet; }
  assert.equal((await db.getRun(one.id)).run?.by, 'schedule', '그 기간은 실제(예약) 회차가 됐다');
  assert.equal(await db.deleteRunIfBy(one.id, svc.DEMO_RUN_BY), false, '예약 회차는 데모 표지로 지우지 않는다');
  assert.equal(await svc.purgeDemoRuns(), bf.made - 1, '나머지 백필 회차를 걷는다');
  assert.equal((await db.getRun(one.id)).run?.by, 'schedule', '실제 회차는 남는다');
  assert.ok(await db.deleteRunIfBy(one.id, 'schedule'));
  assert.equal((await db.listRuns({ from: 0, limit: 1 })).total, 0);
  const run = (id, by) => ({ id, kind: 'daily', slot: NOW, periodFrom: NOW - DAY, periodTo: NOW, generatedAt: NOW, by, manual: false, status: 'done', overall: 'ok', counts: {} });
  assert.equal((await db.putRun(run('D-demo-1', svc.DEMO_RUN_BY))).ok, true);
  assert.equal((await db.putRun(run('D-demo-2', svc.DEMO_RUN_BY))).ok, true);
  assert.equal((await db.putRun(run('D-real', 'schedule'))).ok, true);
  assert.ok(await db.addDelivery({ runId: 'D-demo-1', kind: 'daily', channel: 'mail', target: 'x', state: 'sent', at: NOW }));
  assert.equal(await svc.purgeDemoRuns(), 2);
  assert.equal((await db.getRun('D-demo-1')).run, null, '데모 회차 — 같은 기간 예약 회차가 다시 만들 수 있다');
  assert.ok((await db.getRun('D-real')).run, '예약 회차는 남는다');
  assert.equal((await db.deliveriesOfRun('D-demo-1')).length, 0, '데모 회차의 전달 기록도');
  assert.equal(await svc.purgeDemoRuns(), 0);
  // 재반증 3차 C2 — live 에서 데모 회차를 지우려는 사이 정리가 먼저 지웠으면(deleteRunIfBy false) 다시 보고 '비었다' 로(예전엔 'exists' 로 건너뛰어 그 기간 회차를 영영 만들지 않았다)
  const fake = (seq, del) => { let i = 0; return { hasRun: async () => seq[Math.min(i++, seq.length - 1)], deleteRunIfBy: async () => del }; };
  assert.equal(await svc.periodSlotTaken('D-x', { live: true, d: fake([true, false], false) }), false, '정리가 먼저 지웠다');
  assert.equal(await svc.periodSlotTaken('D-x', { live: true, d: fake([true, true], false) }), true, '사람(예약) 회차가 있다');
  assert.equal(await svc.periodSlotTaken('D-x', { live: true, d: fake([true], true) }), false, '데모 회차를 지웠다');
  assert.equal(await svc.periodSlotTaken('D-x', { live: true, d: fake([true], null) }), true, '지우기 실패 — 있는 것으로');
  assert.equal(await svc.periodSlotTaken('D-x', { live: true, d: fake([true, null], false) }), null, '다시 볼 때 DB 를 못 열었다');
  assert.equal(await svc.periodSlotTaken('D-x', { live: false, d: fake([true], true) }), true, 'mock 은 지우지 않는다');
  assert.equal(await svc.periodSlotTaken('D-x', { live: true, d: fake([null], true) }), null);
  assert.equal(await svc.periodSlotTaken('D-x', { live: true, d: fake([false], true) }), false);
});

test('⑥ SAN 플로우 · 집중 모니터링 — 시드가 만든 것만 정리한다', async () => {
  const fj = await import('../src/sanswitch/flowJobs.js');
  const reg = { flows: [
    { deviceId: 'mock-san-a', name: 'dvc_demo1', createdBy: 'demo-seed', state: 'active' },
    { deviceId: 'mock-san-a', name: 'dvc_human1', createdBy: 'admin', state: 'active' },
    { deviceId: 'mock-san-b', name: 'dvc_demo2', createdBy: 'demo-seed', state: 'active' },
    { deviceId: 'real-san-1', name: 'dvc_demo3', createdBy: 'demo-seed', state: 'active' },
  ], checks: { 'mock-san-a': { ok: true }, 'mock-san-b': { ok: true }, 'real-san-1': { ok: true } } };
  fs.writeFileSync(path.join(CFG, 'san-flows.json'), JSON.stringify(reg));
  fj._resetFlowsForTest();
  const n = fj.purgeDemoFlows();
  assert.equal(n, 3, '시드 플로우 2(데모 스위치) + 남은 플로우 없는 데모 스위치 점검 1');
  const left = fj.listFlows({ includeDeleted: true }).map((f) => f.name).sort();
  assert.deepEqual(left, ['dvc_demo3', 'dvc_human1'], '사람이 만든 것 · 실제 스위치 것은 남는다');
  assert.deepEqual(Object.keys(fj.flowChecks()).sort(), ['mock-san-a', 'real-san-1'], '사람 플로우가 남은 데모 스위치 점검은 남긴다');
  assert.equal(fj.purgeDemoFlows(), 0);

  const fm = await import('../src/focusmon/service.js');
  const fstore = await import('../src/focusmon/store.js');
  const { DEMO_TARGETS } = await import('../src/focusmon/mock.js');
  const r = fm.startDemoRecord();
  assert.equal(r.ok, true, JSON.stringify(r));
  const busy = new Set(fstore.listSessions().flatMap((x) => x.targets));
  const free = DEMO_TARGETS.find((t) => !busy.has(t.id));
  assert.ok(free, '기록에 안 들어간 데모 대상이 있다');
  const human = fm.startCollection({ targets: [free.id], interval: 10, mode: 'watch', by: 'admin' });
  assert.equal(human.ok, true, JSON.stringify(human));
  assert.equal(fm.purgeDemoRecord(), 1);
  const left2 = fstore.listSessions();
  assert.equal(left2.length, 1);
  assert.equal(left2[0].by, 'admin', '사람이 시작한 수집은 남는다');
  assert.equal(fm.purgeDemoRecord(), 0);
  fm.stopCollection(left2[0].id, 'test');
});

test('⑦ F7 Ping — 한 번 넣었으면(표지) 데모 vCenter 대상을 다 지워도 다시 넣지 않는다', async () => {
  const { pingSeedSkip } = await import('../src/mock/seed.js');
  assert.equal(pingSeedSkip([{ id: 'edge_mock-edge-seoul' }]), null);
  assert.equal(pingSeedSkip([{ id: 'edge_mock-edge-seoul' }], { marked: true }), 'seeded', '표지가 있으면 넣지 않는다');
  assert.equal(pingSeedSkip([{ id: 'edge_mock-edge-seoul' }, { id: 't_real' }], { marked: true }), 'real');
  // 실제 흐름 — 첫 틱이 넣고 표지를 남긴다 · 데모 vCenter 대상을 다 지운 뒤(재기동 흉내) 다시 넣지 않는다
  const seed = await import('../src/mock/seed.js');
  const ping = await import('../src/ping/store.js');
  await seed.mockPingPollTick(SNAP);
  assert.ok(ping.listTargets().some((t) => t.id.startsWith('mock-vc')), '넣었다');
  assert.ok(fs.existsSync(path.join(CFG, 'demo-ping-seed.json')), '표지');
  for (const t of ping.listTargets()) if (t.id.startsWith('mock-vc')) ping.removeTarget(t.id);
  assert.equal(pingSeedSkip(ping.listTargets(), { marked: fs.existsSync(path.join(CFG, 'demo-ping-seed.json')) }), 'seeded');
});

test('⑧ 재반증 N8 · 5차 R4 — 스냅샷 이력은 데모 표지가 있는 것만 걷는다(예제 id 를 쓴 실제 vCenter · 복원으로 바뀐 등록부와 무관) · DB 가 없으면 만들지 않는다', async () => {
  const sdb = await import('../src/snaphist/db.js');
  const rec = await import('../src/snaphist/record.js');
  const poller = await import('../src/snaphist/poller.js');
  const sh = await import('../src/mock/demo/snaphist.js');
  const gen2 = await import('../src/mock/generator.js');
  const dbFile = path.join(config.dbDir || CFG, 'snap-history.db');
  assert.deepEqual(await sdb.purgeDemoSnapHist(), { rows: 0 });
  assert.ok(!fs.existsSync(dbFile), 'DB 가 없으면 만들지 않는다');
  // mock — 데모 백필(과거 4일)
  sh._resetSnapHistDemoForTest();
  const bf = await sh.backfillSnapHistDemo({ getDb: sdb.getSnapHistDb, commitDay: sdb.commitDay, dayRecord: rec.dayRecord, recordHour: poller.recordHour, hygiene: null, snap: SNAP }, { now: NOW, days: 4 });
  assert.equal(bf.ok, 4, JSON.stringify(bf));
  const st0 = await sdb.snapHistStmts();
  const x0 = await sdb.getSnapHistDb();
  const demoDays = () => x0.db.prepare('SELECT vcenter_id, day FROM snap_demo ORDER BY day, vcenter_id').all().map((r) => `${r.vcenter_id}|${r.day}`);
  const demoItems = () => x0.db.prepare('SELECT COUNT(*) AS n FROM snap_item WHERE demo = 1').get().n;
  const allItems = () => x0.db.prepare('SELECT COUNT(*) AS n FROM snap_item').get().n;
  const all0 = st0.vcdaySince.all('0000-00-00');
  assert.ok(all0.length > 0);
  assert.deepEqual(demoDays(), all0.map((r) => `${r.vcenter_id}|${r.day}`).sort((a, b) => a.split('|')[1].localeCompare(b.split('|')[1]) || a.localeCompare(b)), '데모 백필이 쓴 (vCenter, 날)마다 표지');
  assert.ok(demoItems() > 0 && demoItems() === allItems(), `데모 백필이 만든 항목은 모두 표지 ${demoItems()}/${allItems()}`);
  // 목 인벤토리를 기록하면(live 로 바꾼 직후 새 수집 전이라도) 표지가 붙는다 — 지금 데이터 소스가 아니라 기록한 인벤토리로 가른다
  assert.ok(rec.dayRecord(SNAP, { now: NOW }).perVc.every((v) => v.demo === true), 'source mock → demo');
  const realSnap = { ...SNAP, source: 'live' };
  assert.ok(rec.dayRecord(realSnap, { now: NOW }).perVc.every((v) => v.demo === undefined), 'live 인벤토리 → 표지 없음');
  // 재반증 5차 R4 — 예제 id(vc-ap-northeast)를 그대로 쓴 실제 vCenter 의 기록: 실제 기록이 같은 날을 다시 쓰면 그 (vCenter, 날) 표지를 지운다 · 본 항목은 표지를 벗는다
  //   (재현은 vc-ap-northeast — 목 인벤토리는 목 사이트를 만들므로 같은 처지인 첫 목 사이트 id 를 실제 vCenter 로 쓴다)
  const exVc = SNAP.vcenters[0];
  const realId = exVc.id;
  assert.ok(gen2.mockVcenterIdentities().some((v) => v.id === realId), '목 id 와 같은 id 의 실제 vCenter');
  const oneVc = { ...realSnap, vcenters: [exVc], vms: SNAP.vms.filter((v) => v.vcenterId === realId) };
  assert.ok(oneVc.vms.some((v) => Number(v.snapshotCount) > 0), '그 vCenter 에 스냅샷 VM 이 있다');
  const bfKeys = x0.db.prepare('SELECT vm_id, skey FROM snap_item WHERE vcenter_id = ? AND demo = 1').all(realId).map((r) => `${r.vm_id}|${r.skey}`);
  assert.ok(bfKeys.length > 0, '데모 백필이 그 vCenter 에 만든 항목');
  const liveDays = [];
  const demoOkBefore = new Set(demoDays().filter((k) => k.startsWith(`${realId}|`)).map((k) => k.split('|')[1]));
  for (const k of [3, 2, 1, 0]) {   // 실제 기록 4일(이 중 3일은 데모가 쓴 날과 같다 — 7차 Y3: 실제 기록은 데모가 쓴 'ok' 날을 그대로 덮고 표지를 지운다)
    // 날짜는 달력으로(데모 과거분 mock/demo/snaphist.js 와 같은 getDate() - k) — NOW - k*DAY 는 서머타임이 끝난 25시간짜리 날을 지나면 같은 날을 두 번 만들어
    // 현지 23시대(반 시간 단위 시간대는 0시대)에 실패했다(반증 15회차 H1 — UTC · 서울에서는 생기지 않는다).
    const b = new Date(NOW);
    const t = new Date(b.getFullYear(), b.getMonth(), b.getDate() - k, b.getHours(), b.getMinutes()).getTime();
    const r = rec.dayRecord(oneVc, { now: t });
    const c = await sdb.commitDay(r);
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(c.recorded, 1, `데모가 쓴 날(${demoOkBefore.has(r.day) ? '표지' : '빈 날'})도 실제 기록이 쓴다 ${r.day}`);
    liveDays.push(r.day);
  }
  assert.ok(liveDays.filter((d) => demoOkBefore.has(d)).length >= 3, `데모가 'ok' 로 쓴 날 3일을 덮었다 ${[...demoOkBefore].join(',')}`);
  const markedReal = demoDays().filter((k) => k.startsWith(`${realId}|`));
  assert.ok(markedReal.every((k) => !liveDays.includes(k.split('|')[1])), `실제 기록이 쓴 날은 표지가 없다 ${markedReal.join(',')}`);
  const liveItems = x0.db.prepare('SELECT COUNT(*) AS n FROM snap_item WHERE vcenter_id = ? AND demo = 0').get(realId).n;
  assert.ok(liveItems > 0, '실제 기록이 본 항목은 표지를 벗었다');
  // 데모가 만든 항목을 실제 기록이 보면(같은 스냅샷) 표지를 벗는다 · 실제 기록 뒤 열린 항목에 표지가 남지 않는다
  const seenBf = x0.db.prepare('SELECT vm_id, skey FROM snap_item WHERE vcenter_id = ? AND demo = 0').all(realId).filter((r) => bfKeys.includes(`${r.vm_id}|${r.skey}`)).length;
  assert.ok(seenBf > 0, `데모 백필 항목을 실제 기록이 봤다 ${seenBf}/${bfKeys.length}`);
  assert.equal(x0.db.prepare('SELECT COUNT(*) AS n FROM snap_item WHERE vcenter_id = ? AND gone_at IS NULL AND demo = 1').get(realId).n, 0, '실제 기록이 지금 보는 항목에 표지가 없다');
  // 거꾸로 데모 기록은 실제 항목에 표지를 달지 않는다 — 사라졌다 되살아난 항목(충돌 갱신)도 · 지금 열린 항목(본 시각 갱신)도
  //   재반증 7차 Y3(b): 데모 기록은 실제 항목을 **아예 건드리지 않는다** — 사라진 실제 항목을 되살리지 않고 · 열린 실제 항목을 닫거나 본 시각을 올리지 않는다
  const revived = x0.db.prepare('SELECT vm_id, skey FROM snap_item WHERE vcenter_id = ? AND gone_at IS NULL AND demo = 0 LIMIT 1').get(realId);
  assert.ok(revived);
  x0.db.prepare("UPDATE snap_item SET gone_at = ?, gone_reason = 'snap' WHERE vcenter_id = ? AND vm_id = ? AND skey = ?").run(NOW - DAY, realId, revived.vm_id, revived.skey);
  const realOpen = () => x0.db.prepare('SELECT vm_id, skey, last_seen, gone_at, name FROM snap_item WHERE vcenter_id = ? AND demo = 0 ORDER BY vm_id, skey').all(realId).map((r) => ({ ...r }));
  const openBefore = realOpen();
  const vmGoneKeys = new Set(oneVc.vms.slice(0, 1).map((v) => v.id));
  const demoRec = rec.dayRecord({ ...oneVc, vms: oneVc.vms.filter((v) => !vmGoneKeys.has(v.id)) }, { now: NOW - 20 * DAY });   // VM 하나가 없는 데모 기록 — 실제였다면 그 VM 항목을 닫는다
  assert.equal((await sdb.commitDay({ ...demoRec, demo: true })).ok, true);
  const revRow = x0.db.prepare('SELECT gone_at, demo FROM snap_item WHERE vcenter_id = ? AND vm_id = ? AND skey = ?').get(realId, revived.vm_id, revived.skey);
  assert.deepEqual({ gone: revRow.gone_at, demo: revRow.demo }, { gone: NOW - DAY, demo: 0 }, '데모 기록은 사라진 실제 항목을 되살리지 않는다(같은 열쇠 — 충돌 갱신 경로)');
  assert.deepEqual(realOpen(), openBefore, '데모 기록은 실제 항목을 닫거나(없는 VM) 본 시각 · 이름을 고치지 않는다');
  const realKeys = new Set(openBefore.map((r) => `${r.vm_id}|${r.skey}`));
  const demoItemKeys = x0.db.prepare('SELECT vm_id, skey FROM snap_item WHERE vcenter_id = ? AND demo = 1').all(realId).map((r) => `${r.vm_id}|${r.skey}`);
  assert.ok(demoItemKeys.every((k) => !realKeys.has(k)), `데모 기록은 실제 항목에 표지를 달지 않는다 — 데모 항목은 데모 기록이 새로 만든 것뿐 ${demoItemKeys.join(',')}`);
  assert.ok(demoDays().includes(`${realId}|${demoRec.day}`), '데모 기록이 쓴 날은 표지');
  // 키 모양이 바뀌어 이름으로 짝지어진 항목(줄기 있는 기록 → 이름만 있는 기록 — db.matchItems 의 touch)도 실제 기록이 보면 표지를 벗는다
  const tv = { ...exVc, id: 'vc-touch-real', name: 'vc-touch-real' };
  const vmBase = oneVc.vms.find((v) => Number(v.snapshotCount) > 0);
  const vmT = { ...vmBase, id: 'vm-touch-1', vcenterId: tv.id, snapshotCount: 1, snapshotNames: ['pre-patch'], snapshotTree: [{ d: 0, name: 'pre-patch', ts: NOW - 30 * DAY, state: 'poweredOff' }] };
  const touchSnap = (vm) => ({ ...realSnap, vcenters: [tv], vms: [vm] });
  assert.equal((await sdb.commitDay({ ...rec.dayRecord(touchSnap(vmT), { now: NOW - 2 * DAY }), demo: true })).ok, true);
  const tItem = () => x0.db.prepare('SELECT skey, demo, gone_at FROM snap_item WHERE vcenter_id = ?').all(tv.id);
  assert.deepEqual(tItem().map((x) => x.demo), [1], '데모 기록이 만든 항목');
  const { snapshotTree: _drop, ...vmBare } = vmT;
  assert.equal((await sdb.commitDay(rec.dayRecord(touchSnap(vmBare), { now: NOW - DAY }))).ok, true);
  assert.deepEqual(tItem().map((x) => ({ demo: x.demo, gone: x.gone_at })), [{ demo: 0, gone: null }], '이름으로 짝지은 항목도 실제 기록이 보면 표지를 벗는다');
  for (const tb of ['snap_vcday', 'snap_day', 'snap_item', 'snap_demo']) x0.db.prepare(`DELETE FROM ${tb} WHERE vcenter_id = ?`).run(tv.id);   // 이 시험만의 vCenter — 아래 대조를 흐리지 않게
  // 복원으로 등록부가 옛 판이 된 것을 흉내 — 등록부는 정리와 무관하다(비어 있음 · 그 id 없음)
  fs.writeFileSync(path.join(CFG, 'vcenters.json'), JSON.stringify([]));
  const before = st0.vcdaySince.all('0000-00-00');
  const realRows = before.filter((r) => r.vcenter_id === realId && liveDays.includes(r.day));
  assert.equal(realRows.length, 4, '실제 기록 4일');
  const realDayRows = x0.db.prepare(`SELECT COUNT(*) AS n FROM snap_day WHERE vcenter_id = ? AND day IN (${liveDays.map(() => '?').join(',')})`).get(realId, ...liveDays).n;
  assert.ok(realDayRows > 0);
  // live 정리 — 스냅샷 이력 단계
  P._resetDemoPurgeForTest();
  const r = await live(() => P.purgeDemoSeedsIfLive({ sourceUnread: () => null }))();
  assert.ok(r.by.snapHist > 0, JSON.stringify(r));
  const after = st0.vcdaySince.all('0000-00-00');
  assert.deepEqual(after.map((x) => `${x.vcenter_id}|${x.day}`).sort(), liveDays.map((d) => `${realId}|${d}`).sort(), '실제 기록만 남는다(예제 id · 등록부에 없어도)');
  assert.equal(x0.db.prepare(`SELECT COUNT(*) AS n FROM snap_day WHERE vcenter_id = ? AND day IN (${liveDays.map(() => '?').join(',')})`).get(realId, ...liveDays).n, realDayRows, '실제 날의 VM 행도 그대로');
  assert.equal(demoItems(), 0, '표지 달린 항목은 없다');
  assert.equal(x0.db.prepare('SELECT COUNT(*) AS n FROM snap_day').get().n, realDayRows, '데모 날의 VM 행은 모두 걷었다(실제 날의 행만)');
  assert.equal(x0.db.prepare('SELECT COUNT(*) AS n FROM snap_item WHERE vcenter_id = ?').get(realId).n >= liveItems, true, '실제 항목은 남는다');
  assert.deepEqual(demoDays(), [], '표지도 걷었다');
  assert.ok(x0.db.prepare('SELECT 1 AS x FROM snap_item WHERE vcenter_id = ? AND vm_id = ? AND skey = ?').get(realId, revived.vm_id, revived.skey), '데모 기록이 되살린 실제 항목은 남는다');
  assert.equal((await sdb.snapHistMeta()).started, [...liveDays].sort()[0], '기록 시작일 = 남은 기록의 첫 날');
  // 몇 번 돌아도 같다 — 두 번째 정리는 지울 것이 없다
  P._resetDemoPurgeForTest();
  const r2 = await live(() => P.purgeDemoSeedsIfLive({ sourceUnread: () => null }))();
  assert.equal(r2.by.snapHist, undefined, JSON.stringify(r2));
  assert.equal(st0.vcdaySince.all('0000-00-00').length, 4);
  // 재반증 3차 E1 — 정리 단계는 멈춤 판정(다시 mock)을 스냅샷 정리에 넘긴다 · 여러 번 양보하는 긴 정리는 묶음마다 멈춘다
  sh._resetSnapHistDemoForTest();
  x0.st.metaDel.run('started');   // 백필은 기록이 없을 때만 — 시험이 다시 넣으려고 시작일을 비운다(실제 기록 4일은 그대로)
  // 데모 백필은 스냅샷 출처와 무관하게 표지를 단다(rec.demo — 출처 칸이 없는 스냅샷으로 돌려도)
  const bf2 = await sh.backfillSnapHistDemo({ getDb: sdb.getSnapHistDb, commitDay: sdb.commitDay, dayRecord: rec.dayRecord, recordHour: poller.recordHour, hygiene: null, snap: { ...SNAP, source: undefined } }, { now: NOW, days: 6 });
  assert.equal(bf2.ok, 6, JSON.stringify(bf2));
  const marked2 = demoDays().length;
  assert.ok(marked2 > 6, `표지 ${marked2}`);
  const snapStep = (await P._defaultStepsForTest(() => true)).find(([key]) => key === 'snapHist')[2];
  assert.deepEqual(await snapStep(), { rows: 0, stopped: true }, '멈춤 판정이 스냅샷 정리에 닿는다');
  assert.equal(demoDays().length, marked2);
  let k = 0;
  const part = await sdb.purgeDemoSnapHist({ batch: 5, shouldStop: () => k++ >= 1 });
  assert.equal(part.stopped, true, JSON.stringify(part));
  assert.equal(k, 2, '한 묶음을 지운 뒤 멈췄다');
  assert.equal(demoDays().length, marked2 - 5, '멈춘 뒤의 표지는 그대로(다음 정리가 본다)');
  assert.ok(part.rows > 0);
  assert.ok(demoItems() > 0, '멈추면 항목은 지우지 않았다');
  const thr = await sdb.purgeDemoSnapHist({ shouldStop: () => { throw new Error('판정 오류'); } });
  assert.deepEqual(thr, { rows: 0, stopped: true }, '판정이 던지면 지우지 않고 멈춘다');
  const full = await sdb.purgeDemoSnapHist({ batch: 3, shouldStop: () => false });
  assert.ok(full.rows > 0 && !full.stopped, JSON.stringify(full));
  assert.deepEqual(demoDays(), []);
  assert.equal(demoItems(), 0);
  assert.deepEqual(st0.vcdaySince.all('0000-00-00').map((x) => `${x.vcenter_id}|${x.day}`).sort(), liveDays.map((d) => `${realId}|${d}`).sort(), '실제 기록 4일은 그대로');
  // 표지가 없는 기록만 남으면 빠른 길(쓰지 않는다 — 세대만)
  assert.deepEqual(await sdb.purgeDemoSnapHist(), { rows: 0 });
  // 보관 정리는 보관 기간을 넘긴 날의 표지도 지운다(기록은 지워졌는데 표지만 남지 않게) — 기간 안의 표지는 그대로
  const recentDay = rec.dayKeyOf(NOW);
  x0.st.insDemo.run('vc-old-demo', '2000-01-01');
  x0.st.insDemo.run('vc-old-demo', recentDay);
  assert.equal((await sdb.pruneSnapHist(30)).ok, true);
  assert.deepEqual(demoDays(), [`vc-old-demo|${recentDay}`], '보관 기간 밖 표지만 지웠다');
  x0.st.delDemo.run('vc-old-demo', recentDay);
  assert.deepEqual(st0.vcdaySince.all('0000-00-00').map((x) => `${x.vcenter_id}|${x.day}`).sort(), liveDays.map((d) => `${realId}|${d}`).sort(), '보관 기간 안 실제 기록은 그대로');
});

test('⑧b 6차 X1 — 옛 DB(표지 이전 판)는 mock 으로 열든 live 로 열든 표지를 달지 않고, 정리는 한 줄도 지우지 않는다(가를 수 없는 기록은 남긴다)', async () => {
  const mk = (file) => {
    const db = openRawDb(file);
    db.exec(`CREATE TABLE snap_vcday (day TEXT NOT NULL, vcenter_id TEXT NOT NULL, status TEXT NOT NULL, vms INTEGER, snaps INTEGER, gb REAL, gb_unknown INTEGER, age_unknown INTEGER, over INTEGER, count_unknown INTEGER, ts INTEGER NOT NULL, PRIMARY KEY (day, vcenter_id));
      CREATE TABLE snap_item (vcenter_id TEXT NOT NULL, vm_id TEXT NOT NULL, skey TEXT NOT NULL, name TEXT, vm_name TEXT, create_ts INTEGER, mem INTEGER, quiesced INTEGER, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, gone_at INTEGER, gone_reason TEXT, PRIMARY KEY (vcenter_id, vm_id, skey));
      CREATE TABLE snap_meta (k TEXT PRIMARY KEY, v TEXT);`);
    const mockId = gen.mockVcenterIdentities()[0].id;   // 예제 id 를 그대로 쓴 실제 vCenter 와 옛 mock 기록은 글자로 가를 수 없다(6차 X1 — 재현)
    for (const [d, id] of [['2026-11-01', mockId], ['2026-11-02', mockId], ['2026-11-01', 'vc-real-corp']]) db.prepare("INSERT INTO snap_vcday (day, vcenter_id, status, ts) VALUES (?, ?, 'ok', 1)").run(d, id);
    for (const id of [mockId, 'vc-real-corp']) db.prepare("INSERT INTO snap_item (vcenter_id, vm_id, skey, first_seen, last_seen) VALUES (?, 'vm-1', 'k', 1, 1)").run(id);
    db.close();
  };
  const run = async (mode) => {
    const dir = fs.mkdtempSync(path.join(CFG, `legacy-${mode}-`));   // 자식은 이 시험의 데이터 소스 덮어쓰기(runtime-settings)를 보지 않게 따로
    const file = path.join(dir, 'snap-history.db');
    mk(file);
    const code = `process.env.SNAPHIST_DB_PATH=${JSON.stringify(file)};process.env.DATA_SOURCE=${JSON.stringify(mode)};process.env.CONFIG_DIR=${JSON.stringify(dir)};
      const s=await import(${JSON.stringify(path.resolve('src/snaphist/db.js'))});const x=await s.getSnapHistDb();
      const marks=()=>({demo:x.db.prepare('SELECT COUNT(*) AS n FROM snap_demo').get().n,items:x.db.prepare('SELECT COUNT(*) AS n FROM snap_item WHERE demo=1').get().n});
      const before=marks();const purged=await s.purgeDemoSnapHist();
      const out={before,purged,days:x.db.prepare('SELECT COUNT(*) AS n FROM snap_vcday').get().n,items:x.db.prepare('SELECT COUNT(*) AS n FROM snap_item').get().n,mark:x.st.metaGet.get('demoMark')?.v||null};
      process.stdout.write(JSON.stringify(out));`;
    const { execFileSync } = await import('node:child_process');
    const out = JSON.parse(execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', code], { encoding: 'utf8' }));
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
    return out;
  };
  for (const mode of ['mock', 'live']) {
    const r = await run(mode);
    assert.deepEqual(r.before, { demo: 0, items: 0 }, `${mode}: 옛 기록에 표지를 달지 않는다(표지는 기록하는 순간에만)`);
    assert.deepEqual(r.purged, { rows: 0 }, `${mode}: 표지가 없으니 정리는 빠른 길로 끝난다`);
    assert.equal(r.days, 3, `${mode}: 하루치 3줄 그대로`);
    assert.equal(r.items, 2, `${mode}: 항목 2줄 그대로`);
    assert.equal(r.mark, null, `${mode}: 옮김 표식(demoMark)도 쓰지 않는다 — 옮김 단계가 없다`);
  }
});

test('⑨ 재반증 5차 — 상태 파일 없이 기동마다 처음 몇 번: 다음 기동은 다시 본다(복원 · 읽기 오류 · 나중 정리) · \'지우지 않은 것\' 감사는 같은 내용이면 다시 적지 않는다', async () => {
  P._resetDemoPurgeForTest();
  let calls = 0;
  const run = (steps) => live(() => P.purgeDemoSeedsIfLive({ sourceUnread: () => null, steps }))();
  const kept = (t) => [['d', '문서', async () => { calls++; return { x: 0, kept: [t] }; }]];
  const keptRows = () => auditEntriesWithAction(P.KEPT_AUDIT_ACTION);
  const k0 = keptRows().length;
  for (let i = 0; i < P.LIVE_PASSES; i++) assert.ok(await run(kept('위키(mixed)')));
  assert.equal(await run(kept('위키(mixed)')), null, '이번 기동의 횟수를 다 썼다');
  assert.equal(calls, P.LIVE_PASSES);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(keptRows().length, k0 + 1, '같은 내용은 한 번만');
  assert.match(keptRows().at(-1).detail, /지우지 않은 것: 문서: 사람 손이 닿아 남김: 위키\(mixed\)/);
  // 다음 기동(메모리 처음) — 다시 돈다(상태 파일이 없다) · 같은 내용이면 감사 로그의 마지막 줄과 견줘 다시 적지 않는다
  P._resetDemoPurgeForTest();
  calls = 0;
  for (let i = 0; i < P.LIVE_PASSES; i++) assert.ok(await run(kept('위키(mixed)')), '다음 기동은 다시 본다');
  assert.equal(calls, P.LIVE_PASSES);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(keptRows().length, k0 + 1, '재기동해도 같은 내용은 다시 적지 않는다(3차 N8b)');
  // 내용이 바뀌면 적고, 다시 예전 내용이 되면 그것도 적는다(마지막 줄과만 견준다)
  P._resetDemoPurgeForTest();
  await run(kept('이슈(mixed)'));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(keptRows().length, k0 + 2);
  P._resetDemoPurgeForTest();
  await run(kept('위키(mixed)'));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(keptRows().length, k0 + 3);
  // 상태 파일을 만들지 않는다(옛 판의 demo-purge-state.json — 복원 · 세대 없음)
  assert.ok(!fs.readdirSync(CFG).some((n) => n.startsWith('demo-purge-state')), '상태 파일 없음');
  // 재반증 5차 R2 — 문서 저장소를 못 읽음 · 예외는 '남김' 이 아니라 오류다(감사에 '사람 손이 닿아 남김' 으로 적지 않는다 · 다음 기동이 다시 본다)
  const docs = await import('../src/mock/demo/docs.js');
  const seedReg = await import('../src/mock/demo/docsSeed.js');
  const reg0 = seedReg.readDocsSeed();
  seedReg.writeDocsSeed('issues', { ids: ['iss-r2'], keys: ['ISS-R2'] });
  seedReg.writeDocsSeed('wiki', { ids: ['wiki-r2'], spaces: [] });
  seedReg.writeDocsSeed('board', { ids: ['post-r2'] });
  const reg = JSON.parse(JSON.stringify(seedReg.readDocsSeed()));
  const bad = { issues: () => ({ kept: 'read-error' }), wiki: () => { throw new Error('터짐'); }, board: () => ({ kept: 'mixed', recordedLeft: 1 }) };
  const e1 = await docs.purgeDocsDemo({ deps: bad });
  assert.deepEqual(e1.kept, ['게시판(mixed)'], `섞인 저장소만 남김 — ${JSON.stringify(e1)}`);
  assert.equal(e1.error, '이슈(read-error) · 위키(error: 터짐)', JSON.stringify(e1));
  assert.deepEqual(seedReg.readDocsSeed(), reg, '오류 회차는 기록을 건드리지 않는다(다음 기동이 다시 본다)');
  P._resetDemoPurgeForTest();
  const viaPurge = await run([['docs', '위키 · 게시판 · 이슈 샘플', () => docs.purgeDocsDemo({ deps: bad })]]);
  assert.match(viaPurge.notes.docs, /^오류: /, JSON.stringify(viaPurge.notes));
  assert.match(viaPurge.notes.docs, /오류: 이슈\(read-error\) · 위키\(error: 터짐\) · 사람 손이 닿아 남김: 게시판\(mixed\)/, '못 읽은 저장소는 남김으로 적지 않는다');
  // 사람이 샘플을 다 지운 저장소(mixed · 남은 샘플 0 — 3차 C4)의 넣은 기록을 비우지 못함도 오류다('남김' 이 아니다 — 다음 기동이 다시 본다)
  const okDeps = { issues: () => ({ kept: 'mixed', recordedLeft: 0 }), wiki: () => ({ kept: 'mixed', recordedLeft: 1 }), board: () => ({ kept: 'mixed', recordedLeft: 1 }) };
  const ren = mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('디스크 가득'), { code: 'ENOSPC' }); });
  let e2;
  try { e2 = await docs.purgeDocsDemo({ deps: okDeps }); } finally { ren.mock.restore(); }
  assert.equal(e2.issues, 0, JSON.stringify(e2));
  assert.equal(e2.error, '이슈(기록을 비우지 못함)', JSON.stringify(e2));
  assert.deepEqual(e2.kept, ['위키(mixed)', '게시판(mixed)']);
  for (const k of ['issues', 'wiki', 'board']) seedReg.writeDocsSeed(k, reg0[k]);
  // 지운 것이 함께 있는 회차(감사 'demo.purge' 가 먼저 쌓인다)도 '지우지 않은 것' 은 **그 동작의 마지막 줄**과만 견준다
  const withRemoval = [['d', '문서', async () => ({ x: 1, kept: ['위키(mixed)'] })]];
  P._resetDemoPurgeForTest();
  assert.equal((await run(withRemoval)).removed, 1);   // 첫 기동 — 남김 내용이 앞과 달라 한 줄 적는다
  await new Promise((r) => setTimeout(r, 30));
  const k3 = keptRows().length;
  P._resetDemoPurgeForTest();
  assert.equal((await run(withRemoval)).removed, 1);   // 다음 기동 — 걷어 냄 감사가 다시 쌓인다
  await new Promise((r) => setTimeout(r, 30));
  const { listAuditByActionPrefix } = await import('../src/audit.js');
  assert.equal((await listAuditByActionPrefix(['demo.purge'], { limit: 1 }))[0]?.action, 'demo.purge', '앞머리가 같은 동작 중 마지막 줄은 걷어 냄 감사다(남김 감사는 그 동작끼리만 견준다)');
  assert.equal(keptRows().length, k3, '걷어 냄 감사가 끼어도 같은 남김 내용은 다시 적지 않는다');
  // 기동 감시 — mock 이면 아무것도 쓰지 않는다(상태 파일 · 감사 없음)
  P._resetDemoPurgeForTest();
  const stop = P.startDemoPurgeWatch({ firstMs: 3_600_000 });
  try { assert.ok(!fs.readdirSync(CFG).some((n) => n.startsWith('demo-purge-state'))); } finally { stop(); }
  P._resetDemoPurgeForTest();
});

test('⑩ 6차 X2 · X4 — 자동 모드에서 목으로 채운 vCenter 기록에도 표지 · live 에서 남은 mock 스냅샷은 하루 기록을 남기지 않는다', async () => {
  const { dayRecord, dayKeyOf } = await import('../src/snaphist/record.js');
  const vcs = SNAP.vcenters.slice(0, 3);
  const ids = new Set(vcs.map((v) => String(v.id)));
  const small = { ...SNAP, vcenters: vcs, vms: SNAP.vms.filter((v) => ids.has(String(v.vcenterId))), hosts: [], datastores: [] };
  const auto = { ...small, source: 'auto', vcenters: vcs.map((v, i) => ({ ...v, mock: i === 0 })) };
  assert.deepEqual(dayRecord(auto, { now: NOW }).perVc.map((r) => r.demo === true), [true, false, false], 'X2 — 자동 모드는 목으로 채운 vCenter(vc.mock)만 표지');
  assert.ok(dayRecord(small, { now: NOW }).perVc.every((r) => r.demo === true), '통째 mock 스냅샷은 전부 표지');
  const { store } = await import('../src/store.js');
  const SP = await import('../src/snaphist/poller.js');
  const sdb = await import('../src/snaphist/db.js');
  const prev = store.snapshot;
  const T = NOW - 40 * DAY;
  const day = dayKeyOf(T);
  try {
    await live(async () => {
      store.snapshot = { ...small, source: 'mock', generatedAt: new Date().toISOString() };
      const r = await SP.runSnapHistOnce({ now: T, force: true });
      assert.equal(r.idle, 'mock-inventory', `X4 — live 로 바꾼 직후 남은 mock 스냅샷: ${JSON.stringify(r)}`);
      assert.equal((await sdb.okVcentersOfDay(day)).size, 0, '표지 없는 mock 기록을 남기지 않는다');
      store.snapshot = { ...small, source: 'live', generatedAt: new Date().toISOString() };
      const r2 = await SP.runSnapHistOnce({ now: T, force: true });
      assert.equal(r2.ok, true, JSON.stringify(r2));
      assert.equal((await sdb.okVcentersOfDay(day)).size, vcs.length, '대조 — live 스냅샷은 그대로 기록한다');
    })();
  } finally { store.snapshot = prev; }
});

test('⑪ 7차 Y3 · Y2 — 데모 기록은 실제 자료를 바꾸지 않고 실제 기록은 데모가 쓴 날을 같은 날 덮는다 · mock 모드는 목 인벤토리를 기록한다 · DB 를 못 열면 오류(횟수 상한 유지)', async () => {
  const { dayRecord, dayKeyOf } = await import('../src/snaphist/record.js');
  const { store } = await import('../src/store.js');
  const SP = await import('../src/snaphist/poller.js');
  const sdb = await import('../src/snaphist/db.js');
  const x = await sdb.getSnapHistDb();
  const vcs = SNAP.vcenters.slice(3, 5);
  const ids = new Set(vcs.map((v) => String(v.id)));
  const small = { ...SNAP, vcenters: vcs, vms: SNAP.vms.filter((v) => ids.has(String(v.vcenterId))), hosts: [], datastores: [] };
  const v0 = String(vcs[0].id);
  const plan = x.db.prepare('EXPLAIN QUERY PLAN SELECT vcenter_id FROM snap_demo WHERE day = ?').all('2026-01-01').map((r) => r.detail).join(' | ');
  assert.match(plan, /^SEARCH snap_demo USING (COVERING )?INDEX/, `폴러가 매 분 부르는 날짜 조회는 색인을 쓴다(8차 P1) — ${plan}`);
  const vcday = (d, id) => x.db.prepare('SELECT status, vms, snaps FROM snap_vcday WHERE day = ? AND vcenter_id = ?').get(d, id);
  const prev = store.snapshot;
  if (!x.st.metaGet.get('started')) x.st.metaSet.run('started', dayKeyOf(NOW - 300 * DAY));   // 데모 과거분(기록이 하나도 없을 때만)이 이 시험의 날을 미리 채우지 않게
  try {
    // 변이 X4b: mock 모드는 목 인벤토리를 그대로 기록한다(표지와 함께) — live 가드가 mock 모드까지 막으면 데모 이력이 멈춘다
    const Tm = NOW - 50 * DAY;
    store.snapshot = { ...small, source: 'mock', generatedAt: new Date().toISOString() };
    const rm = await SP.runSnapHistOnce({ now: Tm, force: true });
    assert.equal(rm.ok, true, JSON.stringify(rm));
    assert.equal(rm.recorded, vcs.length, 'mock 모드 — 목 인벤토리 기록');
    assert.deepEqual([...(await sdb.demoVcentersOfDay(dayKeyOf(Tm)))].sort(), [...ids].sort(), '모두 표지');
    // Y3(a): auto 모드 — 접속 실패로 목으로 채운 vCenter(표지) → 같은 날 실제로 복구되면 실제 값으로 다시 쓴다(정리를 기다리지 않는다)
    // 아래는 Ta · +1분 · +1시간 · +2시간을 '같은 날'(dayKeyOf — 현지 날짜)로 본다 — NOW 는 정시로만 내렸으므로 현지 22 · 23시대에 돌면
    // +2시간이 다음 날이 되어 실패했다(가짜 시계로 재현 — 실제 시각 의존). 그날 현지 10시로 고정한다(시간대 전환 시각 0~3시에서도 떨어져 있다).
    const Ta = (() => { const d = new Date(NOW - 60 * DAY); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 10).getTime(); })();
    const da = dayKeyOf(Ta);
    assert.equal(dayKeyOf(Ta + 7_200_000), da, '시험 전제 — 마지막 호출도 같은 날');
    await live(async () => {
      store.snapshot = { ...small, source: 'auto', vcenters: vcs.map((v, i) => ({ ...v, mock: i === 0 })), generatedAt: new Date().toISOString() };
      const r1 = await SP.runSnapHistOnce({ now: Ta, force: true });
      assert.equal(r1.recorded, vcs.length, JSON.stringify(r1));
      assert.deepEqual([...(await sdb.demoVcentersOfDay(da))], [v0], '목으로 채운 vCenter 만 표지');
      const fake = vcday(da, v0);
      const r1b = await SP.runSnapHistOnce({ now: Ta + 60_000, force: true });
      assert.equal(r1b.idle, 'done', `아직 목으로 채운 동안은 그날을 다시 쓰지 않는다 ${JSON.stringify(r1b)}`);
      const dropVm = small.vms.find((v) => String(v.vcenterId) === v0 && Number(v.snapshotCount) > 0);
      assert.ok(dropVm);
      store.snapshot = { ...small, source: 'auto', vms: small.vms.filter((v) => v !== dropVm), generatedAt: new Date().toISOString() };   // 복구 — 실제 값(스냅샷 VM 하나 적다)
      const r2 = await SP.runSnapHistOnce({ now: Ta + 3_600_000, force: true });
      assert.equal(r2.recorded, 1, `복구된 vCenter 만 다시 쓴다 ${JSON.stringify(r2)}`);
      assert.equal((await sdb.demoVcentersOfDay(da)).size, 0, '표지가 지워졌다');
      const realRow = vcday(da, v0);
      assert.ok(realRow.status === 'ok' && realRow.snaps < fake.snaps, `실제 값으로 덮었다 ${JSON.stringify({ fake, realRow })}`);
      assert.equal(x.db.prepare('SELECT COUNT(*) AS n FROM snap_day WHERE day = ? AND vcenter_id = ? AND vm_id = ?').get(da, v0, dropVm.id).n, 0, '가짜 VM 행을 남기지 않는다');
      const r3 = await SP.runSnapHistOnce({ now: Ta + 7_200_000, force: true });
      assert.equal(r3.idle, 'done', '실제로 쓴 날은 하루 한 번 규칙 그대로');
    })();
    // Y3: 데모 기록은 실제 행을 덮지 않는다('ok' 가 아니어도 — 실제가 '못 읽음' 이라고 적은 날)
    const Tn = NOW - 70 * DAY; const dn = dayKeyOf(Tn);
    const ny = 'vc-y3-real';
    const ySnap = { ...small, source: 'mock', vcenters: [{ ...vcs[0], id: ny, name: ny }], vms: small.vms.filter((v) => String(v.vcenterId) === v0).map((v) => ({ ...v, vcenterId: ny })) };
    assert.equal((await sdb.commitDay({ day: dn, ts: Tn, perVc: [{ vcenterId: ny, status: 'unreachable' }] })).ok, true);
    const rd = await sdb.commitDay(dayRecord(ySnap, { now: Tn + 60_000 }));
    assert.equal(rd.recorded + rd.missing, 0, `데모 기록이 실제 '못 읽음' 행을 덮지 않는다 ${JSON.stringify(rd)}`);
    assert.equal(vcday(dn, ny).status, 'unreachable');
    assert.equal((await sdb.demoVcentersOfDay(dn)).size, 0, '표지도 달지 않는다');
    // 거꾸로 실제 기록이 '못 읽음' 이어도 데모가 쓴 날의 가짜 VM 행 · 합계를 남기지 않는다(표지도 지운다)
    const Tb = NOW - 80 * DAY; const db2 = dayKeyOf(Tb);
    assert.equal((await sdb.commitDay(dayRecord(ySnap, { now: Tb }))).recorded, 1, '데모 기록');
    assert.ok(x.db.prepare('SELECT COUNT(*) AS n FROM snap_day WHERE day = ? AND vcenter_id = ?').get(db2, ny).n > 0);
    assert.equal((await sdb.commitDay({ day: db2, ts: Tb + 60_000, perVc: [{ vcenterId: ny, status: 'unreachable' }] })).missing, 1);
    assert.deepEqual({ ...vcday(db2, ny) }, { status: 'unreachable', vms: null, snaps: null }, '합계는 실제 사유로');
    assert.equal(x.db.prepare('SELECT COUNT(*) AS n FROM snap_day WHERE day = ? AND vcenter_id = ?').get(db2, ny).n, 0, '가짜 VM 행을 남기지 않는다');
    assert.equal((await sdb.demoVcentersOfDay(db2)).size, 0);
    for (const tb of ['snap_vcday', 'snap_day', 'snap_item', 'snap_demo']) x.db.prepare(`DELETE FROM ${tb} WHERE vcenter_id = ?`).run(ny);
  } finally { store.snapshot = prev; }
  // Y2: 스냅샷 이력 · 정기 보고 DB 를 못 열면 '나중에'(null)가 아니라 오류 — 정리 횟수 상한(LIVE_PASSES)이 풀리지 않는다
  const dir = fs.mkdtempSync(path.join(CFG, 'y2-'));
  fs.mkdirSync(path.join(dir, 'snap-history.db')); fs.mkdirSync(path.join(dir, 'periodic.db'));   // 폴더라 열 수 없다
  const code = `process.env.SNAPHIST_DB_PATH=${JSON.stringify(path.join(dir, 'snap-history.db'))};process.env.DATA_SOURCE='live';process.env.CONFIG_DIR=${JSON.stringify(dir)};
    const s=await import(${JSON.stringify(path.resolve('src/snaphist/db.js'))});const p=await import(${JSON.stringify(path.resolve('src/periodic/service.js'))});
    const P=await import(${JSON.stringify(path.resolve('src/mock/demo/purge.js'))});
    const a=await s.purgeDemoSnapHist();const b=await p.purgeDemoRuns();
    const steps=[['snapHist','스냅샷',()=>s.purgeDemoSnapHist()],['periodic','정기',()=>p.purgeDemoRuns()]];
    let n=0;let notes=null;for(let i=0;i<P.LIVE_PASSES+3;i++){const r=await P.purgeDemoSeedsIfLive({mock:false,sourceUnread:()=>null,steps});if(r){n++;notes=r.notes;}}
    process.stdout.write(JSON.stringify({a,b,n,max:P.LIVE_PASSES,notes}));process.exit(0);`;
  const { execFileSync } = await import('node:child_process');
  const out = JSON.parse(execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', code], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  assert.ok(out.a && typeof out.a.error === 'string', `스냅샷 이력 못 엶 = 오류 ${JSON.stringify(out.a)}`);
  assert.ok(out.b && typeof out.b.error === 'string', `정기 보고 못 엶 = 오류 ${JSON.stringify(out.b)}`);
  assert.equal(out.n, out.max, `정리는 상한(${out.max})만큼만 돈다 — 못 엶이 상한을 풀지 않는다`);
  assert.ok(/오류/.test(out.notes?.snapHist || '') && /오류/.test(out.notes?.periodic || ''), `'지우지 않은 것' 에 오류로 남는다 ${JSON.stringify(out.notes)}`);
  // 대조 — 정기 보고가 회차를 만드는 중(곧 풀리는 일시 상태)만 '나중에'(null): 그때는 정리가 한 번 더 본다
  const svc = await import('../src/periodic/service.js');
  const gen1 = svc.generateRun({ kind: 'daily', preview: true, now: NOW });   // 미리보기 — 보관 · 전달 없음 · 바쁨 표지는 첫 await 전에 선다
  const busyR = await svc.purgeDemoRuns();
  const g = await gen1;
  assert.equal(g.ok, true, JSON.stringify(g).slice(0, 200));
  assert.equal(busyR, null, '만드는 중 — 나중에(null)');
  const idleR = await svc.purgeDemoRuns();
  assert.ok(Number.isFinite(idleR), `바쁘지 않으면 지운 수 ${JSON.stringify(idleR)}`);
});
