import './_isolateConfig.js';
/**
 * v3.75.0 — 빠진 데모(mock) 채우기(사용자 요청 2026-12-03 "전체 소스에서 빠진 목업 추가해줘" · 선택 'A+B+C + 하위 탭까지 조사' · 표준 검증).
 *
 * 고정하는 것
 *  ① (랙 실장도 데모는 main 의 mock/demo/rack.js — 시험 demoRack1203 — 로 대체해 이 파일에서 뺐다)
 *  ② 네트워크 Ping 데모 — 데모 엣지 대상(edge_mock-*)이 먼저 들어가 있어도 vCenter 도달 · 포트 시드를 건너뛰지 않는다(예전 `length` 판정 — 하위 탭 순회로 확인).
 *  ③ 게스트 조사 스케줄 데모 — 파일이 없을 때만 `mock-gscan-` 작업 · 비밀 없음 · 실행은 게스트에 접속하지 않고(합성 자료) · live 에서는 돌지 않는다.
 *  ④ 위키 · 게시판 · 이슈 샘플 — 빈 저장소에만 · 한 번 · 작성 시각이 지난 몇 주에 흩어진다 · 데모 이벤트는 알림(메일 · 채팅 · 알림함)으로 가지 않는다.
 *  ⑤ 비용 단가 — mock + 파일 없음에서만 데모 단가(`demo: true`) · live · 손상은 단가 없음 · 저장하면 보인 값이 파일이 된다.
 *  ⑥ 스냅샷 이력 과거분 — 그날 모습의 인벤토리(못 읽음은 그대로 못 읽음) · 기록이 이미 있으면 하지 않는다.
 *  (하위 탭 순회 뒤 선택 '①②③ 모두')
 *  ⑦ 엣지 토큰 자동 적용 기록 — 데모 개별 토큰은 해시만(평문 없음 · 데모 평문으로 인증되지 않음) · 기록의 '완료' 엣지는 토큰 표에 있다 · live 무동작 · 사람이 만든 토큰은 건드리지 않는다.
 *  ⑧ 백업 실행 · 포탈 백업 VM — 등록 B&R 이 없는 목 vCenter 만 데모 서버 · 실행 · 관리 요청은 409(Veeam 에 보내지 않음) · 두 파일이 함께 비었을 때만 시드.
 *  ⑨ IP 스캔 — 데모 엣지 배정 · 결과 · 이력 · 로그 · 변화(결과와 맞음) · 이 포탈 스캔은 켜지 않음 · 틱은 설정을 따른다 · 데모 엣지 변화 · 끊김은 알림으로 가지 않는다.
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
const DAY = 86_400_000;

test('② Ping 데모 — 데모 엣지 대상만 있으면 vCenter 시드를 한다 · 사람이 등록한 대상이 있으면 · 이미 시드했으면 하지 않는다', async () => {
  const { pingSeedSkip } = await import('../src/mock/seed.js');
  assert.equal(pingSeedSkip([]), null);
  assert.equal(pingSeedSkip([{ id: 'edge_mock-edge-seoul' }, { id: 'edge_mock-edge-frankfurt' }]), null, '데모 엣지 대상은 실 대상이 아니다');
  assert.equal(pingSeedSkip([{ id: 'edge_mock-edge-seoul' }, { id: 't_abc_0' }]), 'real');
  assert.equal(pingSeedSkip([{ id: 'edge_seoul-prod' }]), 'real', '사람이 등록한 엣지(이름이 mock- 아님)는 실 대상');
  assert.equal(pingSeedSkip([{ id: 'edge_mock-edge-seoul' }, { id: 'mock-vc-vc-kr-south' }]), 'seeded');
});

test('③ 게스트 조사 스케줄 데모 — 파일 없을 때만 · 비밀 없음 · 실행은 접속 없이 · live 에서는 돌지 않는다', async () => {
  const gs = await import('../src/security/guestScanScheduler.js');
  const demo = await import('../src/mock/demo/guestscan.js');
  const jobs = demo.planGuestScanDemo(SNAP, { isMockVc: gen.isMockVcenter });
  assert.equal(jobs.length, 6);
  assert.ok(jobs.every((j) => j.id.startsWith('mock-gscan-') && !j.guestPass && !j.guestUser));
  assert.equal(jobs.filter((j) => !j.enabled).length, 1, '하나는 꺼 둔다(시연)');
  assert.ok(jobs.every((j) => gen.isMockVcenter(SNAP.vcenters.find((v) => v.id === j.vcenterId))), '목 vCenter 만');
  assert.deepEqual(demo.planGuestScanDemo({ vcenters: [{ id: 'real-vc', name: 'real' }] }, { isMockVc: gen.isMockVcenter }), [], '목 vCenter 가 없으면 계획 없음');

  const r = await demo.ensureGuestScanDemo(SNAP, { seed: gs.seedDemoGuestScans });   // 넣기 함수는 데모 틱(idrac.js)이 넘긴다(순환 없음)
  assert.equal(r.seeded, 6);
  assert.ok(fs.existsSync(path.join(CFG, 'guest-scans.json')));
  assert.deepEqual(await demo.ensureGuestScanDemo(SNAP, { seed: gs.seedDemoGuestScans }), { skipped: 'done' }, '한 번만');
  assert.equal(gs.seedDemoGuestScans(jobs), 0, '이미 파일 · 작업이 있으면 넣지 않는다');
  const list = gs.listGuestScans();
  assert.equal(list.length, 6);
  assert.ok(list.every((j) => typeof j.lastFound === 'number' && j.lastRun > 0), '시드 때 마지막 실행 · 발견 수가 차 있다');

  // 실행 — 데모 작업은 게스트 · vCenter 에 접속하지 않는다(데모가 아닌 길이면 'vCenter 설정 없음(live 필요)' 이 남는다)
  const on = list.find((j) => j.enabled);
  const before = on.lastRun;
  const run = await gs.runGuestScanNow(on.id);
  assert.equal(run.ok, true);
  assert.equal(run.lastErr, '');
  assert.ok(run.lastRun >= before && typeof run.lastFound === 'number');

  // live: 주기 실행이 데모 작업을 건너뛴다
  assert.equal(setDataSource('live').ok, true);
  try {
    assert.equal(gs.guestScanTick(Date.now() + 400 * DAY).length, 0, 'live 에서 mock-gscan- 작업은 돌지 않는다');
    assert.equal(gs.seedDemoGuestScans(jobs), 0, 'live 에서는 시드하지 않는다');
  } finally { setDataSource('mock'); }
  // mock: 도래한 켜진 작업은 돈다(합성 실행)
  const started = gs.guestScanTick(Date.now() + 400 * DAY);
  assert.equal(started.length, 5);
  await Promise.all(started);
});

test('④ 위키 · 게시판 · 이슈 샘플 — 빈 저장소에만 · 한 번 · 지난 시각 · 데모 이벤트는 알림으로 가지 않는다', async () => {
  const docs = await import('../src/mock/demo/docs.js');
  const I = await import('../src/issues/store.js');
  const W = await import('../src/wiki/store.js');
  const B = await import('../src/bulletin/store.js');
  const N = await import('../src/issues/notify.js');
  const now = Date.now();
  const r = await docs.ensureDocsDemo(SNAP, { now });
  assert.deepEqual([r.issues, r.pages, r.posts, r.skipped.length], [12, 12, 5, 0]);
  assert.ok(Date.now() - now < 60_000 && Math.abs(Date.now() - new Date().getTime()) < 1000, 'Date.now 를 되돌렸다');
  const li = I.listIssues({ done: 'all', limit: 100 });
  assert.equal(li.all, 12);
  assert.ok(li.rows.every((x) => x.assignee.startsWith('demo-') && x.reporter.startsWith('demo-')), '샘플 이슈는 모두 데모 담당 · 보고(기한 · 멈춤 알림 가드의 전제)');
  assert.ok(Math.min(...li.rows.map((x) => x.createdAt)) < now - 20 * DAY, '작성 시각이 지난 몇 주에 흩어진다');
  assert.ok(li.rows.some((x) => x.status === 'done') && li.rows.some((x) => x.status === 'progress') && li.rows.some((x) => x.status === 'backlog'));
  const pages = W.searchPages({ q: '', includeArchived: true, limit: 100 });
  assert.equal(pages.total, 12);
  assert.ok(pages.rows.some((p) => p.spaceId !== 'pub'), '법인 스페이스 문서도 있다');
  const pm = pages.rows.find((p) => p.title.includes('포스트모템') && p.status === 'approved');
  assert.ok(/ISS-\d+/.test(W.getPage(pm.id).body), '포스트모템이 실제 이슈 키를 참조한다');
  assert.equal(B.listPosts({ limit: 50 }).all, 5);
  assert.deepEqual(await docs.ensureDocsDemo(SNAP, { now }), { skipped: 'done' });
  docs._resetDocsDemoForTest();
  const again = await docs.ensureDocsDemo(SNAP, { now });
  assert.deepEqual([again.issues, again.pages, again.posts], [0, 0, 0], '저장소가 비어 있지 않으면 넣지 않는다');

  // 알림 가드
  assert.equal(N.isDemoNotifyEvent({ type: 'created', actor: 'demo-kim', issue: { assignee: 'demo-park' } }), true);
  assert.equal(N.isDemoNotifyEvent({ type: 'due', actor: '', issue: { assignee: 'demo-park' } }), true, '기한 알림은 담당으로 가린다');
  assert.equal(N.isDemoNotifyEvent({ type: 'comment', actor: 'demo-lee', page: { createdBy: 'demo-kim' } }), true);
  assert.equal(N.isDemoNotifyEvent({ type: 'created', actor: 'kim', issue: { assignee: 'lee', reporter: 'kim' } }), false, '사람이 쓴 것은 그대로');
  assert.equal(N.isDemoNotifyEvent({ type: 'created', actor: 'demo-kim' }, false), false, 'live 에서는 가리지 않는다');
  // 기본 설정은 메일이 꺼져 있어 반환값이 원래 0 이다 — 알림함(포탈 알림 · 기본 켜짐)에 줄이 생기는지로 본다(변이 검증에서 반환값만으로는 못 잡았다)
  const { listInbox } = await import('../src/issues/inbox.js');
  assert.equal(N.queueIssueEvent({ type: 'created', actor: 'demo-kim', issue: { key: 'ISS-1', title: 't', assignee: 'demo-park', reporter: 'demo-kim', watchers: [] } }), 0);
  assert.equal(listInbox('demo-park').total, 0, '데모 이슈 이벤트는 알림함에도 싣지 않는다');
  assert.equal(N.queueWikiEvent({ type: 'comment', actor: 'demo-kim', page: { id: 'W1', title: 't', spaceId: 'pub', watchers: ['demo-lee'], createdBy: 'demo-choi' } }), 0);
  assert.equal(listInbox('demo-lee').total + listInbox('demo-choi').total, 0, '데모 위키 이벤트도');
  // 대조 — 같은 모양의 사람 이벤트는 알림함에 들어간다(시험이 가드 없이도 통과하는 것이 아님을 보인다)
  N.queueIssueEvent({ type: 'created', actor: 'kim3750', issue: { key: 'ISS-2', title: 't', assignee: 'lee3750', reporter: 'kim3750', watchers: [] } });
  assert.equal(listInbox('lee3750').total, 1);
  N.queueWikiEvent({ type: 'comment', actor: 'kim3750', page: { id: 'W2', title: 't', spaceId: 'pub', watchers: ['park3750'], createdBy: 'choi3750' } });
  assert.equal(listInbox('park3750').total, 1);
  // 시드 자체도 알림함에 아무것도 남기지 않았다
  for (const u of docs.DOCS_DEMO_USERS) assert.equal(listInbox(u).total, 0, `${u} 알림함`);

  // atTime — 예외여도 되돌린다 · Promise 는 받지 않는다
  const real = Date.now;
  assert.throws(() => docs.atTime(1, () => { throw new Error('x'); }), /x/);
  assert.equal(Date.now, real);
  assert.throws(() => docs.atTime(1, async () => 1), /동기 함수만/);
  assert.equal(Date.now, real);
  assert.equal(docs.atTime(12345, () => Date.now()), 12345);
});

test('⑤ 비용 단가 — mock + 파일 없음만 데모 단가 · live · 손상은 없음 · 저장하면 보인 값이 파일', async () => {
  const cs = await import('../src/cost/settings.js');
  const file = path.join(CFG, 'cost-rates.json');
  try { fs.unlinkSync(file); } catch { /* 없음 */ }
  cs._resetCostSettings();
  let s = cs.loadCostSettings();
  assert.equal(s.demo, true);
  assert.deepEqual([s.vcpu, s.ramGB, s.storageGB, s.currency], [cs.DEMO_RATES.vcpu, cs.DEMO_RATES.ramGB, cs.DEMO_RATES.storageGB, 'KRW']);
  assert.ok(!fs.existsSync(file), '데모 단가는 파일에 쓰지 않는다');
  assert.equal(setDataSource('live').ok, true);
  try {
    s = cs.loadCostSettings();
    assert.equal(s.vcpu, null, 'live 로 바꾸면 캐시를 다시 계산해 단가 없음');
    assert.equal(s.demo, undefined);
  } finally { setDataSource('mock'); }
  assert.equal(cs.loadCostSettings().demo, true, 'mock 으로 돌아오면 다시 데모 단가');
  // 저장 — 화면에 보인 값(데모 단가)에 패치한 값이 파일이 된다 · 그 뒤로는 데모가 아니다
  s = cs.saveCostSettings({ vcpu: 20000 }, 'admin');
  assert.equal(s.demo, undefined);
  assert.deepEqual([s.vcpu, s.ramGB], [20000, cs.DEMO_RATES.ramGB]);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.demo, undefined, '표지는 파일에 쓰지 않는다');
  assert.equal(saved.mockMode, undefined);
  // 손상 — 보존한 직후는 데모 단가로 덮지 않는다
  fs.writeFileSync(file, '{broken');
  cs._resetCostSettings();
  s = cs.loadCostSettings();
  assert.equal(s.vcpu, null);
  assert.equal(s.demo, undefined);
});

test('⑥ 스냅샷 이력 과거분 — 그날 모습 · 못 읽음은 그대로 · 이미 기록이 있으면 하지 않는다', async () => {
  const sh = await import('../src/mock/demo/snaphist.js');
  const now = Date.UTC(2026, 11, 3, 3);
  const v = { id: 'vm-1', snapshotCount: 2, snapshotSizeGB: 10, snapshotTree: [{ name: 'a', ts: now - 30 * DAY }, { name: 'b', ts: now - 5 * DAY }] };
  const at10 = sh.vmAt(v, now - 10 * DAY, now);
  assert.equal(at10.snapshotCount, at10.snapshotTree.length);
  assert.ok(at10.snapshotTree.every((n) => n.ts <= now - 10 * DAY || n.desc), '그날 이후에 만든 스냅샷은 없다');
  const unk = { id: 'vm-2', snapshotCount: null, snapshotTree: [] };
  assert.equal(sh.vmAt(unk, now - 10 * DAY, now), unk, '개수를 못 읽은 VM 은 그날도 못 읽음');
  for (let i = 0; i < 200; i++) { const g = sh.goneSnapOf(`vm-${i}`, now); if (g) assert.ok(g.e < now - 2 * DAY && g.s < g.e); }

  let calls = 0;
  const db = { st: { metaGet: { get: () => null } } };
  const deps = { getDb: async () => db, recordHour: () => 3, hygiene: null, snap: { vcenters: [{ id: 'vc' }], vms: [v] },
    dayRecord: (snap, { now: t }) => ({ day: t, snap }), commitDay: async () => { calls += 1; return { ok: true }; } };
  sh._resetSnapHistDemoForTest();
  const r = await sh.backfillSnapHistDemo(deps, { now, days: 5 });
  assert.deepEqual([r.ok, r.fail, calls], [5, 0, 5]);
  assert.deepEqual(await sh.backfillSnapHistDemo(deps, { now, days: 5 }), { skipped: 'done' }, '한 번만');
  sh._resetSnapHistDemoForTest();
  const started = { ...deps, getDb: async () => ({ st: { metaGet: { get: () => ({ v: '1' }) } } }) };
  assert.deepEqual(await sh.backfillSnapHistDemo(started, { now, days: 5 }), { skipped: 'started' }, '기록이 이미 있으면 하지 않는다');
  assert.equal(calls, 5);
  sh._resetSnapHistDemoForTest();
  assert.equal(setDataSource('live').ok, true);
  try { assert.deepEqual(await sh.backfillSnapHistDemo(deps, { now, days: 5 }), { skipped: 'not-mock' }); } finally { setDataSource('mock'); }
});

const HOUR = 3_600_000;
const NOW = Math.floor(Date.now() / HOUR) * HOUR;   // 정시 경계(docs/rules/common.md — 기준 시각)
const ADMIN = { username: 'demo-test-admin', role: 'admin' };

test('⑦ 엣지 토큰 데모 — 해시만 · 데모 평문으로 인증 안 됨 · 완료 기록 엣지는 토큰 표에 · live 무동작 · 사람 토큰은 그대로', async () => {
  const at = await import('../src/central/agentTokens.js');
  const tj = await import('../src/central/tokenApplyJob.js');
  const demo = await import('../src/mock/demo/edgetoken.js');
  const { DEMO_EDGES, demoEdgeToken } = await import('../src/mock/demo/edge.js');
  setDataSource('live');
  try {
    assert.equal(at.seedDemoAgentTokens([{ agent: 'mock-Edge-Seoul' }]), 0, 'live — 토큰을 만들지 않는다');
    assert.equal(tj.seedDemoTokenJobs([{ id: 'tok_mock-x', state: 'ok', agent: 'mock-Edge-Seoul' }]), 0, 'live — 기록을 만들지 않는다');
    demo._resetEdgeTokenDemoForTest();
    assert.deepEqual(await demo.ensureEdgeTokenDemo({ now: NOW }), { skipped: 'not-mock' });
    assert.equal(await demo.touchEdgeTokenDemo(NOW), 0);
  } finally { setDataSource('mock'); }
  assert.equal(at.listAgentTokens().length, 0);
  assert.equal(at.seedDemoAgentTokens([{ agent: 'real-edge' }, { agent: 'mock-a b' }]), 0, '데모 이름(mock-)이 아니면 넣지 않는다');
  // 파일이 있으면(빈 목록이어도) 넣지 않는다 — 사람이 모두 지운 표 · 기록에 데모가 되살아나지 않게(134회차 fileMissing)
  fs.writeFileSync(path.join(CFG, 'central-agent-tokens.json'), '[]');
  assert.equal(at.seedDemoAgentTokens([{ agent: 'mock-Edge-Seoul' }]), 0, '토큰 파일이 있으면 넣지 않는다');
  fs.rmSync(path.join(CFG, 'central-agent-tokens.json'));
  fs.writeFileSync(path.join(CFG, tj.LOG_FILE_NAME), JSON.stringify({ jobs: [] }));
  assert.equal(tj.seedDemoTokenJobs([{ id: 'tok_mock-x', state: 'ok', agent: 'mock-Edge-Seoul' }]), 0, '적용 기록 파일이 있으면 넣지 않는다');
  fs.rmSync(path.join(CFG, tj.LOG_FILE_NAME));
  demo._resetEdgeTokenDemoForTest();
  const r = await demo.ensureEdgeTokenDemo({ now: NOW });
  assert.ok(r.tokens >= 3 && r.jobs >= 5, JSON.stringify(r));
  const toks = at.listAgentTokens();
  assert.ok(toks.every((t) => /^mock-/.test(t.agent)), '데모 엣지 이름만');
  const raw = fs.readFileSync(path.join(CFG, 'central-agent-tokens.json'), 'utf8');
  for (const e of DEMO_EDGES) {
    assert.ok(!raw.includes(demoEdgeToken(e)), '데모 엣지 수집 토큰 평문이 파일에 없다');
    assert.equal(at.resolveAgentByToken(demoEdgeToken(e)), null, '데모 평문으로 인증되지 않는다');
  }
  const jobs = tj.listJobs({ limit: 50 });
  assert.ok(jobs.length >= 5 && jobs.every((j) => /^tok_mock-/.test(j.id) && ['ok', 'warn', 'failed'].includes(j.state)));
  const have = new Set(toks.map((t) => t.agent.toLowerCase()));
  for (const j of jobs.filter((x) => x.state === 'ok')) assert.ok(have.has(String(j.agent).toLowerCase()), `완료 기록 ${j.agent} 의 토큰이 표에 있다`);
  assert.ok(jobs.some((j) => j.state === 'failed'), '실패 기록도 있다(시연)');
  assert.deepEqual(await demo.ensureEdgeTokenDemo({ now: NOW }), { skipped: 'done' });
  // 사람이 만든 토큰은 마지막 사용 시각을 바꾸지 않는다 · 데모 토큰만 갱신
  at.issueAgentToken('real-edge-01');
  const before = at.listAgentTokens().find((t) => t.agent === 'real-edge-01');
  const n = at.touchDemoAgentTokens(NOW + 3 * HOUR);
  assert.equal(n, toks.length);
  const after = at.listAgentTokens();
  assert.equal(after.find((t) => t.agent === 'real-edge-01').lastUsedAt, before.lastUsedAt, '사람 토큰은 그대로');
  assert.ok(after.filter((t) => /^mock-/.test(t.agent)).every((t) => t.lastUsedAt === NOW + 3 * HOUR));
  assert.equal(at.seedDemoAgentTokens([{ agent: 'mock-Edge-Late' }]), 0, '이미 토큰이 있으면 넣지 않는다');
});

test('⑧ 백업 실행 데모 — 등록 B&R 없는 목 vCenter 만 데모 서버 · 실행 · 관리는 409 · 두 파일이 함께 비었을 때만', async () => {
  const br = await import('../src/mock/demo/backupRun.js');
  const runs = await import('../src/veeam/run/runs.js');
  const pv = await import('../src/veeam/run/portalVms.js');
  const { store } = await import('../src/store.js');
  const { planFor } = await import('../src/routes/api/backupRun.js');
  const { registerBackupManage } = await import('../src/routes/api/backupManage.js');
  // 데모 대조는 지금 시각으로 '백업 중' 을 정한다 — 지금 백업 중인 VM 을 고르면 계획이 '건너뜀' 이 되어 시각에 따라 깨진다(실측). 백업 중이 아닌 VM 을 고른다.
  const { demoVeeamMatch } = await import('../src/mock/demo/veeam.js');
  const cand = SNAP.vms.filter((v) => gen.isMockVcenter(SNAP.vcenters.find((c) => c.id === v.vcenterId)) && v.powerState === 'POWERED_ON' && !v.template);
  const dm0 = demoVeeamMatch(cand[0].vcenterId, SNAP.vms, Date.now());
  const vm0 = cand.find((v) => v.vcenterId === cand[0].vcenterId && dm0.byVm[v.id] && !dm0.byVm[v.id].run);
  assert.ok(vm0, '백업 중이 아닌 보호 VM 이 있다');
  const vc0 = SNAP.vcenters.find((c) => c.id === vm0.vcenterId);
  const origGet = store.get; store.get = () => SNAP;
  try {
    setDataSource('live');
    try {
      assert.deepEqual(br.demoRunServers([], vc0), [], 'live — 데모 서버 없음');
      assert.equal(runs.seedDemoRuns([{ id: 'vbr_mock-1', status: 'done', vms: [], groups: [{ serverId: 'mock-vbr' }] }]), 0);
      assert.equal(pv.portalVmsDemoSeedable(), false);
      const live = planFor({ body: { vmIds: [vm0.id] }, user: ADMIN });
      assert.notEqual(live.status, 409, 'live 에서는 데모 서버로 가지 않는다');
      br._resetBackupRunDemoForTest();
      assert.deepEqual(await br.ensureBackupRunDemo(SNAP, { now: NOW }), { skipped: 'not-mock' });
    } finally { setDataSource('mock'); }
    assert.equal(br.demoRunServers([], vc0).length, 1);
    assert.equal(br.demoRunServers([{ id: 'vbr-real' }], vc0).length, 0, '사람이 등록한 B&R 이 있으면 데모 서버 없음');
    // mock 에서도 사람이 등록한 vCenter(목 SITES 가 아님)는 데모 서버를 붙이지 않는다 — B&R 이 없으면 '연결 안 됨' 이 정직하다
    assert.equal(br.demoRunServers([], { id: 'vc-real-01', name: 'vcenter.real.example' }).length, 0, '목 vCenter 가 아니면 데모 서버 없음');
    assert.equal(br.demoRunServers([], { id: vc0.id, name: 'renamed' }).length, 0, '목 vCenter id 라도 이름이 다르면(사람이 같은 id 로 등록) 데모 아님');
    assert.equal(br.demoRunServers([]).length, 0, 'vCenter 를 모르면 데모 서버 없음');
    // 포탈 백업 VM 목록이 이미 있으면 실행 기록도 넣지 않는다(두 파일이 함께 비었을 때만)
    br._resetBackupRunDemoForTest();
    let seeded = 0;
    const r0 = await br.ensureBackupRunDemo(SNAP, { now: NOW, deps: { portalSeedable: () => false, seedRuns: () => { seeded++; return 1; }, notePortalRun: () => { seeded++; }, jobPrefix: () => 'PORTAL-', isMockVc: gen.isMockVcenter } });
    assert.deepEqual(r0, { skipped: 'existing' });
    assert.equal(seeded, 0);
    br._resetBackupRunDemoForTest();
    const r = await br.ensureBackupRunDemo(SNAP, { now: NOW });
    assert.ok(r.runs >= 10 && r.portalVms > 0, JSON.stringify(r));
    const list = runs.listRuns();
    assert.ok(list.every((x) => /^vbr_mock-/.test(x.id) && x.status === 'done' && x.groups.every((g) => g.serverId === br.DEMO_VBR_ID)));
    assert.ok(list.every((x, i) => i === 0 || list[i - 1].at >= x.at), '최신이 앞');
    assert.ok(pv.listPortalVms().length > 0 && pv.portalVmsDemoSeedable() === false);
    assert.equal(runs.seedDemoRuns(list), 0, '이미 기록이 있으면 넣지 않는다');
    // 실행 · 미리보기 판정 — 데모 서버로 가는 묶음이면 409(보내지 않음)
    const p = planFor({ body: { vmIds: [vm0.id] }, user: ADMIN });
    assert.equal(p.status, 409, `${p.error} ${JSON.stringify(p.plan?.vms?.slice(0, 2))}`);
    assert.equal(p.error, br.DEMO_NO_SEND);
    assert.ok(p.plan.groups.length >= 1, '미리보기(계획)는 만든다');
    // 관리 창(복원 지점 · 빼기) — 데모 서버는 409
    const express = (await import('express')).default;
    const app = express(); app.use(express.json()); app.use((req, _res, next) => { req.user = ADMIN; next(); });
    const api = express.Router(); registerBackupManage(api); app.use('/api', api);
    const srv = app.listen(0); await new Promise((res) => srv.once('listening', res));
    const prevAuth = config.auth.enabled; config.auth.enabled = false;   // 재인증(OTP) 게이트 밖 — 데모 차단(409)만 본다(bmEvents352 와 같은 방식)
    try {
      const b = `http://127.0.0.1:${srv.address().port}/api/tools/backup-run/vm/${encodeURIComponent(vm0.id)}`;
      const post = (q, body) => fetch(`${b}${q}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      for (const [q, body] of [['/points', {}], ['/exclude', {}], ['/delete-backup', { confirmName: vm0.name }]]) {
        const res = await post(q, body);
        assert.equal(res.status, 409, `${q} ${res.status === 409 ? "" : JSON.stringify(await res.clone().json())}`);
        assert.equal((await res.json()).reason, br.DEMO_NO_SEND, q);
      }
      assert.equal(runs.serverBusy(br.DEMO_VBR_ID), null, '자리를 차지하지 않았다');
    } finally { config.auth.enabled = prevAuth; srv.close(); }
  } finally { store.get = origGet; }
});

test('⑨ IP 스캔 데모 — 배정 · 결과 · 로그 · 변화가 서로 맞는다 · 이 포탈 스캔은 꺼진 채 · 틱은 설정을 따른다 · 알림으로 가지 않는다', async () => {
  const st = await import('../src/ipam/scanStore.js');
  const lg = await import('../src/ipam/scanLog.js');
  const ch = await import('../src/ipam/changeLog.js');
  const cn = await import('../src/ipam/changeNotify.js');
  const alerts = await import('../src/alerts.js');
  const demo = await import('../src/mock/demo/ipscan.js');
  setDataSource('live');
  try {
    assert.equal(st.seedDemoScan({ settings: { 'mock-Edge-Seoul': { enabled: true, ranges: ['10.0.0.0/24'] } } }), null, 'live — 넣지 않는다');
    assert.equal(lg.seedDemoScanLog([{ event: 'report', agent: 'mock-Edge-Seoul', at: NOW }]), 0);
    assert.equal(ch.seedDemoChanges([{ type: 'baseline', agent: 'mock-Edge-Seoul', ts: NOW }]), 0);
    demo._resetIpScanDemoForTest();
    assert.deepEqual(await demo.ensureIpScanDemo(SNAP, { now: NOW }), { skipped: 'not-mock' });
    assert.equal(await demo.tickIpScanDemo(SNAP, { now: NOW + DAY }), 0);
  } finally { setDataSource('mock'); }
  assert.equal(st.seedDemoScan({ settings: { 'edge-real': { enabled: true } } }), null, '데모 이름(mock-)이 아니면 넣지 않는다');

  // 파일이 있으면(메모리는 비어도) 넣지 않는다 — 사람이 쓴 빈 기록 · 지난 판의 파일(134회차 fileMissing)
  fs.writeFileSync(path.join(CFG, 'ipam-scan-history.json'), '{}');
  assert.equal(st.seedDemoScan({ settings: { 'mock-Edge-Seoul': { enabled: true, ranges: ['10.0.0.0/24'] } } }), null, '이력 파일이 있으면 넣지 않는다');
  fs.rmSync(path.join(CFG, 'ipam-scan-history.json'));
  fs.writeFileSync(path.join(CFG, 'ipam-changes.json'), '[]');
  assert.equal(ch.seedDemoChanges([{ type: 'baseline', agent: 'mock-Edge-Seoul', ts: NOW, spec: '10.0.0.0/24' }]), 0, '변화 기록 파일이 있으면 넣지 않는다');
  fs.rmSync(path.join(CFG, 'ipam-changes.json'));
  const emitted = [];
  const unsub = st.onScanChanges((b) => { emitted.push(b); });

  const plans = demo.planIpScanDemo(SNAP, { now: NOW, isMockVc: gen.isMockVcenter });
  assert.equal(plans.length, 5);
  const allSpecs = plans.flatMap((p) => p.ranges);
  assert.equal(new Set(allSpecs).size, allSpecs.length, '두 엣지가 같은 대역을 맡지 않는다');
  demo._resetIpScanDemoForTest();
  const r = await demo.ensureIpScanDemo(SNAP, { now: NOW });
  assert.ok(r.seeded && r.seeded.agents === 5 && r.seeded.runs > 50 && r.log > 50 && r.changes >= 15, JSON.stringify(r));
  await new Promise((res) => setImmediate(res));
  // 배정 — 데모 엣지만 · 이 포탈 스캔은 켜지 않는다
  const agents = st.listScanAgents();
  assert.equal(agents.length, 5);
  assert.ok(agents.every((a) => /^mock-Edge-/.test(a.name) && a.enabled && a.ranges.length >= 2));
  assert.equal(st.loadScanSettings(st.LOCAL).enabled, false);
  assert.deepEqual(st.loadScanSettings(st.LOCAL).ranges, []);
  // 결과 — VM 대역은 MAC 을 보지 못한다(충돌 의심 판정 밖) · 관리망 장비만 MAC
  const res = st.getScanResults();
  const vmIps = new Set(SNAP.vms.flatMap((v) => v.ipAddresses || []));
  const info = st.scanInfo();
  assert.ok(info.count > 500 && Object.keys(info.byAgent).every((a) => /^mock-Edge-/.test(a)));
  for (const [ip, e] of Object.entries(res)) if (vmIps.has(ip)) assert.ok(!e.arp, `VM IP ${ip} 에 MAC 이 없다`);
  assert.ok(Object.values(res).some((e) => e.arp), '관리망 장비는 MAC 이 있다');
  // 실행 이력 · 보고 · 로그
  const runs = st.getScanRuns(500);
  assert.ok(runs.every((x, i) => (i === 0 || runs[i - 1].at >= x.at) && x.at < NOW));
  const reps = st.getAgentReports();
  for (const a of agents) assert.equal(reps[a.name].at, Math.max(...runs.filter((x) => x.agent === a.name).map((x) => x.at)), `${a.name} 마지막 완료 = 최신 실행`);
  const L = lg.listScanLog({ limit: 1000 }).entries;
  assert.ok(L.every((e, i) => i === 0 || L[i - 1].at >= e.at), '로그는 시각 순서(최신이 먼저)');
  assert.ok(L.some((e) => e.event === 'fail' && e.agent === 'mock-Edge-Shanghai'), '상하이 미완료 한 번');
  // 변화 — 결과와 맞는다
  const C = ch.listChanges({ limit: 1000 });
  assert.equal(C.counts.baseline, allSpecs.length);
  assert.ok(C.entries.every((e) => /^mock-Edge-/.test(e.agent) && ['off', 'none'].includes(e.notify)), '알림 결과는 기록만(규칙 기본값 꺼짐)');
  for (const e of C.entries.filter((x) => x.type === 'rename')) assert.equal(res[e.ip].names.dns.v, e.to, `${e.ip} 지금 이름 = 바뀐 뒤`);
  const lastMac = new Map(); for (const e of [...C.entries].reverse()) if (e.type === 'mac-change') lastMac.set(e.ip, e.to);
  assert.ok(lastMac.size >= 2);
  for (const [ip, to] of lastMac) assert.equal(res[ip].arp.v, to, `${ip} 지금 MAC = 마지막 변경의 바뀐 뒤`);
  for (const e of C.entries.filter((x) => x.type === 'new-ip')) {
    assert.ok(!vmIps.has(e.ip), '새 미등록 IP 는 vCenter 가 모르는 IP');
    assert.equal(st.getIpHistory(e.ip).firstSeen, e.ts, `${e.ip} 처음 응답 = 기록 시각`);
  }
  const mm = C.entries.find((x) => x.type === 'dns-mismatch');
  assert.ok(mm && res[mm.ip].dnsFwd?.v === 'other');
  // 한 번만
  assert.deepEqual(await demo.ensureIpScanDemo(SNAP, { now: NOW }), { skipped: 'done' });
  demo._resetIpScanDemoForTest();
  assert.deepEqual(await demo.ensureIpScanDemo(SNAP, { now: NOW }), { skipped: 'existing' });
  assert.equal(lg.seedDemoScanLog([{ event: 'report', agent: 'mock-Edge-Seoul', at: NOW }]), 0, '이미 데모 줄이 있으면 넣지 않는다');
  assert.equal(ch.seedDemoChanges([{ type: 'baseline', agent: 'mock-Edge-Seoul', ts: NOW }]), 0, '기록이 있으면 넣지 않는다');
  // 틱 — 주기가 지난 데모 엣지만 보고 · 같은 상태라 새 변화 없음 · 설정(끔 · 대역)을 따른다
  const total0 = C.total;
  assert.equal(await demo.tickIpScanDemo(SNAP, { now: NOW + 13 * HOUR }), 5);
  await new Promise((res2) => setTimeout(res2, 20));
  assert.equal(ch.listChanges({ limit: 1 }).total, total0, '같은 상태의 보고는 변화를 내지 않는다');
  // 시드 병합 · 같은 상태의 틱은 스캔 변화 이벤트를 내지 않는다(기준선은 병합 뒤 — 먼저 잡으면 첫 병합이 전부 '새 미등록 IP' 가 된다)
  unsub();
  assert.deepEqual(emitted.flatMap((b) => b.changes.map((c) => c.type)), [], `시드 · 틱이 낸 변화: ${JSON.stringify(emitted).slice(0, 200)}`);
  const infra = plans.find((p) => p.agent === 'mock-Edge-Virginia').ranges.at(-1);
  st.saveScanSettings('mock-Edge-Seoul', { enabled: false });
  st.saveScanSettings('mock-Edge-Virginia', { ranges: [infra] });
  const before = st.getScanRuns(1000).length;
  assert.equal(await demo.tickIpScanDemo(SNAP, { now: NOW + 26 * HOUR }), 4, '꺼진 서울은 보고하지 않는다');
  const vir = st.getScanRuns(1000).slice(0, st.getScanRuns(1000).length - before).find((x) => x.agent === 'mock-Edge-Virginia');
  assert.ok(vir && vir.alive <= 10 && vir.scanned === 254, `대역 밖 IP 는 넣지 않는다(${JSON.stringify(vir)})`);
  // 알림 — 데모 엣지 변화는 규칙이 켜져 있어도 보내지 않는다 · '스캔 보고 끊김' 판정 대상에서 빠진다
  const cfg = { rules: { ipamNewIp: { enabled: true, threshold: 50 }, ipamRename: { enabled: true } } };
  const plan = cn.planBatch({ agent: 'mock-Edge-Seoul', ts: NOW, changes: [{ type: 'new-ip', ip: '10.9.9.9', services: ['SSH'] }, { type: 'rename', ip: '10.9.9.8', src: 'dns', from: 'a', to: 'b' }] }, { cfg, demo: true });
  assert.equal(plan.groups.size, 0, '보낼 묶음이 없다');
  assert.deepEqual(plan.entries.map((e) => e.notify), ['demo', 'demo']);
  assert.equal(cn.planBatch({ agent: 'edge-real', ts: NOW, changes: [{ type: 'new-ip', ip: '10.9.9.9' }] }, { cfg }).groups.size, 1, '대조 — 실제 엣지면 보낸다');
  alerts.saveAlertConfig({ ...alerts.loadAlertConfig(), rules: { ...alerts.loadAlertConfig().rules, ipamNewIp: { enabled: true, threshold: 50 } } });
  await cn._handleBatchForTest({ agent: 'mock-Edge-Seoul', ts: NOW, changes: [{ type: 'new-ip', ip: '10.9.9.7', services: ['SSH'] }] });
  assert.equal(ch.listChanges({ ip: '10.9.9.7' }).entries[0]?.notify, 'demo', 'mock + 데모 엣지 → 기록만(demo)');
  assert.ok(alerts.scanStaleTargets().every((a) => !/^mock-/i.test(a.name)) && alerts.scanStaleTargets().some((a) => a.name === st.LOCAL));
});

