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
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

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
  const r = await P.purgeDemoSeedsIfLive({ mock: false, steps, sourceUnread: () => null });
  assert.equal(calls, 4, '던진 단계 뒤도 돈다');
  assert.equal(r.removed, 5);
  assert.deepEqual(r.by, { a: 3, c: 2 });
  assert.match(r.notes.b, /오류: 터짐/);
  assert.match(r.notes.c, /사람 손이 닿아 남김: 이슈\(mixed\)/);
  const rows = auditEntriesWithAction('demo.purge');
  assert.equal(rows.length, a0 + 2, '지운 것 한 건 + 남긴 것 한 건');
  assert.ok(rows.some((x) => x.user === 'system' && /가 3 · 다 2/.test(x.detail)), '지운 것 감사');
  assert.ok(rows.some((x) => /지우지 않은 것: .*다: 사람 손이 닿아 남김/.test(x.detail)), '남긴 것 감사');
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
  // 변이 M13 — 사람이 데모 엣지 이름으로 다시 발급한 토큰(데모 표지가 없다)은 사람 것이다(이름만 보고 지우면 안 된다)
  assert.equal(at.issueAgentToken('mock-Edge-Singapore').ok, true);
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
  // IP 스캔 — 데모 엣지 흔적 없음 · 사람 것은 남음
  const res = st.getScanResults();
  assert.ok(Object.values(res).every((x) => x.agent === 'mock-lab' || !/^mock-/i.test(x.agent)), '데모 엣지 결과 없음');
  assert.equal(res[human.ip]?.agent, 'edge-real', '사람 엣지 결과는 남는다');
  assert.equal(st.getIpHistory(demoIp), null, '데모 이력 없음');
  assert.ok(st.getIpHistory(human.ip), '사람 이력은 남는다');
  assert.ok(st.listScanAgents().every((a) => a.name === 'mock-lab' || !/^mock-/i.test(a.name)), '데모 엣지 배정 없음');
  assert.ok(st.loadScanSettings('edge-real').enabled, '사람 엣지 배정은 남는다');
  assert.ok(Object.keys(st.getAgentReports()).every((k) => k === 'mock-lab' || !/^mock-/i.test(k)));
  assert.ok(st.getScanRuns(1000).every((x) => x.agent === 'mock-lab' || !/^mock-/i.test(x.agent)));
  assert.ok(lg.listScanLog({ limit: 1000 }).entries.every((e) => e.agent === 'mock-lab' || !/^mock-/i.test(e.agent)), '데모 로그 줄 없음');
  assert.ok(lg.listScanLog({ limit: 1000 }).entries.some((e) => e.agent === 'edge-real'), '사람 로그 줄은 남는다');
  assert.ok(ch.listChanges({ limit: 1000 }).entries.every((e) => e.agent === 'mock-lab' || !/^mock-/i.test(e.agent)), '데모 변화 기록 없음');
  // 재반증 N2 — 'mock-lab'(사람 엣지)의 배정 · 결과 · 이력 · 보고 · 로그 · 변화 기록 · 토큰은 그대로
  assert.ok(st.loadScanSettings('mock-lab').enabled, "'mock-lab' 배정");
  assert.equal(res[lab.ip]?.agent, 'mock-lab', "'mock-lab' 결과");
  assert.ok(st.getIpHistory(lab.ip), "'mock-lab' 이력");
  assert.ok(lg.listScanLog({ limit: 1000 }).entries.some((e) => e.agent === 'mock-lab'), "'mock-lab' 로그");
  assert.ok(ch.listChanges({ limit: 1000 }).entries.some((e) => e.agent === 'mock-lab'), "'mock-lab' 변화 기록");
  // 토큰 · 기록 · 백업 · 게스트 조사
  assert.deepEqual(at.listAgentTokens().map((t) => t.agent).sort(), ['edge-imported', 'mock-Edge-Singapore', 'mock-lab', 'real-edge-01']);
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
  const one = seeded.runs.find((x) => x.kind === 'daily');
  store.get = () => SNAP;
  try {
    const m1 = await svc.generateRun({ kind: one.kind, slot: one.slot, now: one.slot, deliver: false });
    assert.equal(m1.code, 'exists', JSON.stringify(m1).slice(0, 200));
    const l1 = await live(() => svc.generateRun({ kind: one.kind, slot: one.slot, now: one.slot, deliver: false }))();
    assert.equal(l1.ok, true, JSON.stringify(l1).slice(0, 200));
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

test('⑧ 재반증 N8 — 스냅샷 이력의 목 vCenter 기록(데모 백필)을 걷고 기록 시작일을 고친다 · 등록부에 있는 같은 id 는 둔다 · DB 가 없으면 만들지 않는다', async () => {
  const sdb = await import('../src/snaphist/db.js');
  const rec = await import('../src/snaphist/record.js');
  const poller = await import('../src/snaphist/poller.js');
  const sh = await import('../src/mock/demo/snaphist.js');
  const reg = await import('../src/vcenter/registry.js');
  const gen2 = await import('../src/mock/generator.js');
  const dbFile = path.join(config.dbDir || CFG, 'snap-history.db');
  assert.deepEqual(await sdb.purgeVcentersSnapHist(['vc-ap-northeast']), { rows: 0 });
  assert.ok(!fs.existsSync(dbFile), 'DB 가 없으면 만들지 않는다');
  // 등록부에 목 사이트 id 하나를 실제 vCenter 로(예제 파일을 그대로 쓴 설치본)
  const realId = gen2.mockVcenterIdentities()[0].id;
  const add = reg.addVcenter({ id: realId, name: 'Real vCenter (같은 id)', host: 'https://vc-real.corp.example', username: 'svc', password: 'x' });
  assert.equal(add.ok !== false, true, JSON.stringify(add));
  sh._resetSnapHistDemoForTest();
  const bf = await sh.backfillSnapHistDemo({ getDb: sdb.getSnapHistDb, commitDay: sdb.commitDay, dayRecord: rec.dayRecord, recordHour: poller.recordHour, hygiene: null, snap: SNAP }, { now: NOW, days: 4 });
  assert.equal(bf.ok, 4, JSON.stringify(bf));
  const st0 = await sdb.snapHistStmts();
  const all0 = st0.vcdaySince.all('0000-00-00');
  assert.ok(all0.some((x) => x.vcenter_id === realId) && all0.some((x) => x.vcenter_id !== realId), '두 종류 기록이 있다');
  const startedBefore = (await sdb.snapHistMeta()).started;
  assert.ok(startedBefore);
  // live 정리 — 스냅샷 이력 단계
  P._resetDemoPurgeForTest();
  const r = await live(() => P.purgeDemoSeedsIfLive({ sourceUnread: () => null }))();
  assert.ok(r.by.snapHist > 0, JSON.stringify(r));
  const all1 = st0.vcdaySince.all('0000-00-00');
  assert.ok(all1.length > 0 && all1.every((x) => x.vcenter_id === realId), '등록부에 있는 같은 id 의 기록만 남는다');
  assert.equal((await sdb.snapHistMeta()).started, all1.map((x) => x.day).sort()[0], '기록 시작일 = 남은 기록의 첫 날');
  // 등록부에서도 빼면 다 걷고 시작일도 지운다
  reg.removeVcenter(realId);
  P._resetDemoPurgeForTest();
  const r2 = await live(() => P.purgeDemoSeedsIfLive({ sourceUnread: () => null }))();
  assert.ok(r2.by.snapHist > 0);
  assert.equal(st0.vcdaySince.all('0000-00-00').length, 0);
  assert.equal((await sdb.snapHistMeta()).started, null, '기록이 없으면 시작일도 없다');
  // 변이 M17 — 등록부를 못 읽는 동안에는 스냅샷 이력을 지우지 않는다(지금 등록된 실제 vCenter 의 기록을 목 사이트 것으로 볼 수 있다)
  sh._resetSnapHistDemoForTest();
  const bf2 = await sh.backfillSnapHistDemo({ getDb: sdb.getSnapHistDb, commitDay: sdb.commitDay, dayRecord: rec.dayRecord, recordHour: poller.recordHour, hygiene: null, snap: SNAP }, { now: NOW, days: 2 });
  assert.equal(bf2.ok, 2, JSON.stringify(bf2));
  const rows2 = st0.vcdaySince.all('0000-00-00').length;
  assert.ok(rows2 > 0);
  fs.writeFileSync(path.join(CFG, 'vcenters.json'), '{ 깨진 등록부');
  assert.ok(reg.registryLoadError(), '등록부를 못 읽는다');
  P._resetDemoPurgeForTest();
  const r3 = await live(() => P.purgeDemoSeedsIfLive({ sourceUnread: () => null }))();
  assert.equal(r3.by.snapHist, undefined, JSON.stringify(r3));
  assert.match(r3.notes.snapHist || '', /건너뜀/);
  assert.equal(st0.vcdaySince.all('0000-00-00').length, rows2, '못 읽은 동안 지우지 않는다');
});
