import './_isolateConfig.js';
// 설정 연동 · 쉬운 등록 1회차 점검(2026-12-04 '버그 안나올때까지 수정' — 5축 + 반증 1인) 확정 결함의 회귀 시험.
//  재현 스크립트(축별)는 세션 scratchpad r1/ 에 있었다 — 여기에는 그 결함이 다시 나면 깨지는 최소 시험만 남긴다.
//  T1 · T2 · S1 ~ S4 · E1 · E2 처럼 엣지 대기 · 시간 경과가 필요한 경로는 svcmonEasyRegister*.test.js 의 소스 고정과 함께 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = (p) => fs.readFileSync(path.join(HERE, '..', 'src', p), 'utf8');
process.env.AUTH_ENABLED = 'true';
delete process.env.CENTRAL_URL;

const { config } = await import('../src/config.js');
const SYNC = await import('../src/svcmon/settingsSync.js');
const STORE = await import('../src/svcmon/store.js');
const KINDS = await import('../src/linkcheck/settingsKinds.js');
const LINKS = await import('../src/linkcheck/settingsLinks.js');
const TRIAL = await import('../src/svcmon/trial.js');
const { edgeOfTarget } = await import('../src/central/svcmonAssignSync.js');

const cat = (kind, ref, o = {}) => ({
  id: `${kind}|${ref}`, kind, ref, label: KINDS.SETTING_KINDS[kind].label, group: KINDS.SETTING_KINDS[kind].group,
  depth: KINDS.SETTING_KINDS[kind].depth, settings: KINDS.SETTING_KINDS[kind].settings, name: o.name || ref,
  agent: o.agent || '', vcenterId: '', enabled: true, address: o.host, host: o.host, port: o.port ?? 443,
  scheme: o.scheme || 'https', basePath: o.basePath || '', facts: o.facts || {},
});
const linkedTarget = (x, origin = {}, tests = []) => ({
  id: `g-${x.ref}`, name: x.name, path: `설정 연동\\x\\전역`, host: x.host, enabled: true, agent: '', tests,
  origin: { key: x.id, kind: x.kind, host: x.host, port: x.port, ...origin },
});

/* ── C1 스킴 · 경로 접두사 ── */
test('C1 — 같은 포트의 스킴 변경 · 경로 접두사 변경을 \'변경\' 으로 올린다(출처 칸 · 옛 출처는 설정 연동 HTTP 점검의 스킴)', () => {
  const x = cat('set:collector', 'e1', { host: '10.0.0.5', port: 8443, scheme: 'https' });
  const row = (st) => SYNC.classifyCatalog({ targets: [x] }, [st]).rows[0];
  assert.equal(row(linkedTarget(x, { scheme: 'http', basePath: '' })).state, 'changed', '출처 스킴 http → 지금 https');
  assert.equal(row(linkedTarget(x, { scheme: 'https', basePath: '' })).state, 'linked');
  assert.equal(row(linkedTarget(x, { scheme: 'https', basePath: '/portal' })).state, 'changed', '경로 접두사 변경');
  // 옛 출처(스킴 칸 없음) — 설정 연동이 만든 HTTP 점검의 스킴만 본다(URL 통째 비교 금지 — §12)
  const httpTest = (u) => [{ id: 't1', tpl: 'settings', tplKey: 'http', type: 'http', url: u, name: 'HTTP' }];
  assert.equal(row(linkedTarget(x, {}, httpTest(`http://10.0.0.5:8443${SYNC.COLLECTOR_PROBE_PATH}`))).state, 'changed');
  assert.equal(row(linkedTarget(x, {}, httpTest(`https://[::1]:8443${SYNC.COLLECTOR_PROBE_PATH}`))).state, 'linked', '옛 출처는 호스트 표기를 비교하지 않는다');
  // 반증 재확인(C1 일부): 옛 출처의 경로 접두사는 점검 URL 이 **지금 탐침 경로로 끝날 때만** 그 앞을 읽어 비교한다(한글 경로는 풀어서)
  assert.equal(row(linkedTarget(x, {}, httpTest(`https://10.0.0.5:8443/portal${SYNC.COLLECTOR_PROBE_PATH}`))).state, 'changed', '옛 출처 접두사 /portal → 지금 없음');
  const xk = cat('set:collector', 'e2', { host: '10.0.0.6', port: 8443, scheme: 'https', basePath: '/다른표기' });
  assert.equal(SYNC.classifyCatalog({ targets: [xk] }, [linkedTarget(xk, {}, httpTest(`https://10.0.0.6:8443/다른표기${SYNC.COLLECTOR_PROBE_PATH}`))]).rows[0].state, 'linked', '%XX 표기와 설정 값이 같다');
  assert.equal(row(linkedTarget(x, {}, httpTest('https://10.0.0.5:8443/사람이/고친/경로'))).state, 'linked', '탐침 경로로 끝나지 않으면 모름 — 올리지 않는다');
  assert.equal(SYNC.basePathFromTests('set:collector', httpTest(`https://h/a${SYNC.COLLECTOR_PROBE_PATH}`)), '/a');
  assert.equal(SYNC.basePathFromTests('set:pdu', httpTest(`https://h/a${SYNC.COLLECTOR_PROBE_PATH}`)), null, 'HTTP 탐침이 아닌 종류는 모름');
  assert.equal(row(linkedTarget(x, {}, [])).state, 'linked', '옛 출처 + 점검 없음 → 판단 근거 없음(올리지 않는다)');
  // HTTP 탐침이 아닌 종류는 스킴('tcp')을 보지 않는다
  const p = cat('set:pdu', 'p1', { host: '10.0.0.9', port: 22, scheme: 'tcp' });
  assert.equal(SYNC.classifyCatalog({ targets: [p] }, [linkedTarget(p, { scheme: 'https' })]).rows[0].state, 'linked');
});

/* ── C13 담당 엣지 ── */
test('C13 — 출처에 선언 엣지(via)가 있으면 그 값과 비교 · 옛 출처 · 선언 없음(\'-\')은 감지마다 올리지 않는다', () => {
  const x = cat('set:idrac', 'i1', { host: '10.1.0.5', agent: 'EDGE-B' });
  const r = (o) => SYNC.classifyCatalog({ targets: [x] }, [linkedTarget(x, o)]).rows[0];
  const a = r({ via: 'EDGE-A' });
  assert.equal(a.state, 'changed'); assert.equal(a.agentChanged, true); assert.equal(a.prevAgent, 'EDGE-A');
  assert.equal(r({ via: 'edge-b' }).state, 'linked', '대소문자만 다르면 같다');
  assert.equal(r({}).state, 'linked', '옛 출처(via 없음)는 대량 \'변경\' 으로 올리지 않는다');
  const none = cat('set:idrac', 'i2', { host: '10.1.0.6' });
  assert.equal(SYNC.classifyCatalog({ targets: [none] }, [linkedTarget(none, { via: SYNC.VIA_NONE })]).rows[0].state, 'linked', '선언 없음 → 없음');
  const o = SYNC.originOf(x, { label: '전역' });
  assert.equal(o.via, 'EDGE-B'); assert.equal(SYNC.originOf(none, { label: '' }).via, SYNC.VIA_NONE);
  assert.equal(SYNC.originOf(cat('set:collector', 'c', { host: 'h' }), {}).via, undefined, '엣지 포탈은 중앙이 잰다 — via 를 남기지 않는다');
  assert.equal(STORE.cleanOrigin({ ...o, scheme: 'HTTPS' }).scheme, 'https');
  assert.equal(STORE.cleanOrigin({ ...o, basePath: '' }).basePath, '', '빈 경로 접두사도 남긴다(옛 출처와 구별)');
});

/* ── C5 · C13 적용 · S11 · S7 ── */
test('C5 · C13 · S11 — 적용이 새 정의에 없는 설정 연동 점검만 지우고(사람 점검 유지) · 담당 엣지는 설정 연동이 놓은 값일 때만 고친다 · 같은 초의 두 적용은 다른 배치', () => {
  const smtp25 = cat('set:smtp', 'mail', { host: '10.2.0.1', port: 25, scheme: 'tcp' });
  const [added] = STORE.bulkAddTargets([{ kind: 'infra', path: '설정 연동\\알림\\전역', name: 'SMTP', host: '10.2.0.1', enabled: false, tests: SYNC.checksFor(smtp25), origin: SYNC.originOf(smtp25, { label: '전역' }) }], { trustedOrigin: true }).ids || [];
  const tg = STORE.listTargets().find((x) => x.origin?.key === smtp25.id);
  assert.ok(tg, added);
  STORE.addTest(tg.id, { type: 'tcp', name: '사람이 더한 점검', port: 2525 });
  const smtp465 = { ...smtp25, port: 465 };
  const rows = SYNC.classifyCatalog({ targets: [smtp465] }, STORE.listTargets()).rows;
  assert.equal(rows[0].state, 'changed');
  const plan = SYNC.planApply(rows, [smtp465.id], { builtByKey: new Map([[smtp465.id, smtp465]]) });
  const out = SYNC.executePlan(plan, { user: 't' });
  assert.equal(out.changed[0].testsRemoved, 1, 'SMTP 배너(25) 점검을 지운다');
  const after = STORE.listTargets().find((x) => x.id === tg.id);
  assert.deepEqual(after.tests.map((x) => x.tplKey || x.name).sort(), ['cert', 'tcp', '사람이 더한 점검'].sort());

  // C13 — 사람이 정한 담당은 그대로(알림), 설정 연동이 놓은 값이면 새 값으로
  const i1 = cat('set:idrac', 'iA', { host: '10.3.0.1', agent: 'EDGE-A' });
  STORE.bulkAddTargets([
    { kind: 'infra', path: '설정 연동\\서버\\전역', name: 'iA', host: '10.3.0.1', agent: 'EDGE-A', enabled: false, tests: [], origin: SYNC.originOf(i1, {}) },
    { kind: 'infra', path: '설정 연동\\서버\\전역', name: 'iB', host: '10.3.0.2', agent: 'HUMAN-PICK', enabled: false, tests: [], origin: SYNC.originOf(cat('set:idrac', 'iB', { host: '10.3.0.2', agent: 'EDGE-A' }), {}) },
  ], { trustedOrigin: true });
  const moved = [cat('set:idrac', 'iA', { host: '10.3.0.1', agent: 'EDGE-B' }), cat('set:idrac', 'iB', { host: '10.3.0.2', agent: 'EDGE-B' })];
  const cands = new Map([['edge-b', 'EDGE-B'], ['edge-a', 'EDGE-A'], ['human-pick', 'HUMAN-PICK']]);
  const rows2 = SYNC.classifyCatalog({ targets: moved }, STORE.listTargets(), { candidates: cands }).rows;
  const out2 = SYNC.executePlan(SYNC.planApply(rows2, moved.map((m) => m.id), { builtByKey: new Map(moved.map((m) => [m.id, m])) }), { user: 't' });
  const byName = new Map(STORE.listTargets().map((x) => [x.name, x]));
  assert.equal(byName.get('iA').agent, 'EDGE-B');
  assert.equal(byName.get('iB').agent, 'HUMAN-PICK', '사람이 정한 담당은 덮지 않는다');
  assert.ok(out2.changed.find((c) => c.name === 'iB').agentKept);
  assert.equal(byName.get('iA').origin.via, 'EDGE-B', '적용 뒤 출처의 선언값도 맞춘다(다음 감지에서 다시 \'변경\' 이 되지 않게)');

  // S11 — 같은 시각(초)의 두 적용
  const now = Date.now();
  const mk = (n) => ({ add: [{ key: `set:pdu|${n}`, row: { kind: 'infra', path: '설정 연동\\전력\\전역', name: n, host: `10.9.0.${n.length}`, enabled: false, tests: [], origin: { key: `set:pdu|${n}`, kind: 'set:pdu' } } }], change: [], gone: [], skip: [] });
  const b1 = SYNC.executePlan(mk('pa'), { now }).batch; const b2 = SYNC.executePlan(mk('pbb'), { now }).batch;
  assert.notEqual(b1, b2, '같은 초의 두 적용이 한 배치가 되면 되돌리기가 남의 적용분까지 지운다');
  assert.ok(b1.length <= 40 && b2.startsWith('settings:'));
  assert.equal(STORE.listTargets().filter((x) => x.batch === b1).length, 1);
  // S7 — 저장 실패를 성공으로 보고하지 않는다(소스 고정 — 실제 실패는 반증 스크립트로 확인)
  assert.match(SRC('svcmon/settingsSync.js'), /if \(r\.committed && r\.saved === false\) out\.saveFailed = true;/);
  assert.match(SRC('routes/svcmon/settingsSync.js'), /if \(out\.saveFailed\) return res\.status\(500\)/);
});

/* ── S12 ── */
test('S12 — 대상 동일성 키가 공백으로 이어 붙지 않는다(경로 \'A\\B\' + 이름 \'c d\' ≠ 경로 \'A\\B c\' + 이름 \'d\')', () => {
  const plan = STORE.planBulkTargets([
    { kind: 'infra', path: 'S12\\B', name: 'c d', host: '10.4.0.1' },
    { kind: 'infra', path: 'S12\\B c', name: 'd', host: '10.4.0.2' },
  ], { dedup: true });
  assert.equal(plan.skipped.length, 0, JSON.stringify(plan.skipped));
  assert.equal(plan.prepared.length, 2);
});

/* ── S5 · S8 상태 파일 ── */
test('S5 — 상태 파일 읽기 오류(EISDIR)는 손상이 아니다: 보존본을 만들지 않고 · 옵션 저장 · 자동 등록을 막고 · 다시 읽히면 원래 값', () => {
  const file = path.join(config.configDir, 'svcmon-settings-sync.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, options: { autoKinds: ['set:pdu'] }, known: { 'set:pdu|x': 1 }, seen: {}, daily: [] }));
  const keep = fs.readFileSync(file);
  fs.rmSync(file); fs.mkdirSync(file);   // 읽기 오류 주입(이름 바꾸기 없이)
  SYNC._resetSettingsSyncForTest();
  try {
    assert.equal(SYNC.syncStateReadError(), 'EISDIR');
    assert.deepEqual(SYNC.getOptions().autoKinds, []);
    const r = SYNC.setOptions({ autoKinds: ['set:pdu', 'set:idrac'] });
    assert.equal(r.saved, false); assert.equal(r.readError, 'EISDIR');
    assert.equal(fs.readdirSync(config.configDir).filter((f) => f.startsWith('svcmon-settings-sync.json.corrupt')).length, 0, '읽기 오류를 손상으로 보존하지 않는다');
  } finally { fs.rmSync(file, { recursive: true, force: true }); fs.writeFileSync(file, keep); }
  assert.equal(SYNC.syncStateReadError(), null);
  assert.deepEqual(SYNC.getOptions().autoKinds, ['set:pdu'], '다시 읽히면 옵션이 그대로');
  assert.ok(SYNC.knownKeys().has('set:pdu|x'), 'known 도 그대로(지운 대상을 되살리지 않는다)');
  assert.match(SRC('routes/svcmon/settingsSync.js'), /const sre = syncStateReadError\(\);\n {2}if \(sre\) return res\.status\(409\)/);
  assert.match(SRC('svcmon/settingsSync.js'), /const auto = new Set\(syncStateReadError\(\) \? \[\] : getOptions\(\)\.autoKinds\);/);
});

test('S8 — 옵션 · 확인 저장이 실패하면 메모리도 되돌린다(다음 감지가 저장되지 않은 종류를 자동 등록하지 않게)', () => {
  const file = path.join(config.configDir, 'svcmon-settings-sync.json');
  SYNC._resetSettingsSyncForTest();
  fs.rmSync(file, { force: true });
  assert.deepEqual(SYNC.getOptions().autoKinds, []);   // 없음 → 빈 상태(캐시)
  fs.mkdirSync(file); fs.writeFileSync(path.join(file, 'block'), 'x');   // 이름 바꾸기 실패 주입
  try {
    const r = SYNC.setOptions({ autoKinds: ['set:pdu'] });
    assert.equal(r.saved, false);
    assert.deepEqual(SYNC.getOptions().autoKinds, [], '저장 실패 → 메모리도 예전 값');
    const before = SYNC.dailySummary();
    const a = SYNC.ackDrift(12345);
    assert.equal(a.saved, false); assert.notEqual(a.ackAt, 12345);
    void before;
  } finally { fs.rmSync(file, { recursive: true, force: true }); SYNC._resetSettingsSyncForTest(); }
});

/* ── S10 감시 범위 ── */
test('S10 — 켜졌지만 켜진 점검이 0개인 연동 대상은 \'감시 중\' 이 아니다(점검 없음으로 따로)', () => {
  SYNC._resetSettingsSyncForTest();
  const rows = [
    { key: 'a', kind: 'set:pdu', kindLabel: 'PDU', state: 'linked', targetEnabled: true, testsOn: 0 },
    { key: 'b', kind: 'set:pdu', kindLabel: 'PDU', state: 'linked', targetEnabled: true, testsOn: 2 },
    { key: 'c', kind: 'set:pdu', kindLabel: 'PDU', state: 'linked', targetEnabled: false, testsOn: 0 },
    { key: 'd', kind: 'set:pdu', kindLabel: 'PDU', state: 'new' },
  ];
  const counts = SYNC.countsOf(rows);
  assert.equal(counts.linkedNoChecks, 1);
  SYNC.noteDetection({ rows, counts }, { at: Date.now() });
  const cov = SYNC.coverageSummary();
  assert.deepEqual({ configured: cov.configured, monitored: cov.monitored, stopped: cov.stopped, noChecks: cov.noChecks, unregistered: cov.unregistered },
    { configured: 4, monitored: 1, stopped: 1, noChecks: 1, unregistered: 1 });
  SYNC._resetSettingsSyncForTest();
});

/* ── C2 · C6 · C7 · C8 · C9 · C10 · C12 카탈로그 · 정의 ── */
test('C2 — 중계 토폴로지 { main, sites:[{dc, edge, irs}] } 를 노드로 펼친다(예전: 없는 nodes 를 읽어 늘 0건)', () => {
  const nodes = LINKS.relayNodesOf({ main: { publicIp: '1.1.1.1', name: 'M' }, services: [], sites: [{ dc: 'PL', edge: { privateIp: '10.0.0.2', ssh: { port: 2222 } }, irs: { publicIp: '' } }] });
  assert.deepEqual(nodes.map((n) => [n.ref, n.role]), [['main', 'main'], ['PL:edge', 'edge']]);
  assert.match(SRC('linkcheck/settingsLinks.js'), /const sides = \[\['A', t\(m\.hostA\), m\.portA\]\];/);
});

test('C6 · C7 — AD 는 URL 포트(3268/3269)와 ldaps 로 · 포트 없는 http:// 는 80', async () => {
  const built = await LINKS.buildSettingsTargets({ ad: { url: 'ldaps://dc.corp.example:3269', enabled: true }, upgrade: { remoteBase: 'http://mirror.corp.example/dvc' } });
  const ad = built.targets.find((x) => x.kind === 'set:ad');
  assert.equal(ad.port, 3269);
  assert.deepEqual(SYNC.checksFor(ad).map((c) => c.tplKey), ['tcp', 'cert'], 'ldaps → 인증서 점검(포트 636 이 아니어도)');
  const gc = (await LINKS.buildSettingsTargets({ ad: { url: 'ldap://dc.corp.example:3268', enabled: true } })).targets.find((x) => x.kind === 'set:ad');
  assert.equal(gc.port, 3268); assert.deepEqual(SYNC.checksFor(gc).map((c) => c.tplKey), ['tcp']);
  const up = built.targets.find((x) => x.kind === 'set:upgrade-src');
  assert.equal(up.port, 80, 'http:// 기본 포트');
});

test('C8 — 옛 엣지 포탈 점검은 경로 접두사가 붙어도 옛 정의로 본다(그 경로 하나만)', () => {
  const tt = (u) => ({ tpl: 'settings', tplKey: 'http', url: u });
  assert.equal(SYNC.isLegacyCheck('set:collector', tt('https://e:8443/portal/api/health')), true);
  assert.equal(SYNC.isLegacyCheck('set:collector', tt('https://e:8443/api/health')), true);
  assert.equal(SYNC.isLegacyCheck('set:collector', tt('https://e:8443/api/health/x')), false);
  assert.equal(SYNC.isLegacyCheck('set:vcenter', tt('https://e/api/health')), false);
});

test('C9 · C10 — 수집 서버 법인은 공용 규칙(collectorDc) · 법인 엣지는 수집 서버 id(ref)로 먼저 찾는다', () => {
  const ctx = { dcNames: new Map([['dc-pl', 'PL 법인'], ['dc-us', 'US 법인']]), vcNames: new Map([['vc-us', 'US vCenter']]), dcOfVc: new Map([['vc-us', 'dc-us']]), collectorDc: new Map([['c1', 'dc-pl']]) };
  const col = { ...cat('set:collector', 'c1', { host: 'h', name: '표시 이름', facts: { vcenterId: 'vc-us' } }) };
  assert.equal(SYNC.corpOf(col, ctx).key, 'dc-pl', '사용자가 고른 법인(collectorDc)이 귀속 vCenter 를 이긴다');
  assert.equal(SYNC.corpOf(col, { ...ctx, collectorDc: new Map() }).key, 'dc-us', '매칭이 없으면 예전 규칙');
  const edges = SYNC.corpEdgesOf([col], ctx, new Map([['c1', 'c1']]));
  assert.equal(edges.get('dc-pl')?.agent, 'c1', '표시 이름이 아니라 id 로 배정 후보를 찾는다');
});

test('C12 — bmstor 법인 · 물리 GPU 귀속 vCenter 를 카탈로그에 싣는다', () => {
  const src = SRC('linkcheck/settingsLinks.js');
  assert.match(src, /datacenterId: t\(b\.datacenterId\)/);
  assert.match(src, /vcenterId: t\(g\.vcenterId\),/);
});

test('C3 — 카탈로그가 보는 읽기 오류 표지 함수는 실제로 그 모듈이 내보낸다(이름이 틀리면 \'사라짐\' 으로 되돌아간다)', async () => {
  const src = SRC('linkcheck/settingsLinks.js');
  const flags = [...src.matchAll(/noteFlag\('(\w+)', '([^']+)', '(\w+)'/g)];
  assert.ok(flags.length >= 3);
  for (const [, , mod, fn] of flags) {
    const m = await import(new URL(mod, new URL('../src/linkcheck/settingsLinks.js', import.meta.url)).href);
    assert.equal(typeof m[fn], 'function', `${mod} ${fn}`);
  }
  const list = src.match(/for \(const fn of \[([^\]]+)\]\)/)[1].match(/'(\w+)'/g).map((s) => s.slice(1, -1));
  for (const want of ['horizonLoadError', 'deployTargetsLoadError', 'relayTopologyReadError', 'credentialsReadError']) assert.ok(list.includes(want), want);
});

/* ── E1 · E3 · E4 ── */
test('E1 — 주기가 긴 점검(인증서 1일)은 기다리지 않는 점검 · 전부 길면 다 기다린다', () => {
  assert.deepEqual(TRIAL.optionalNames([{ name: 'TCP', intervalSec: 120 }, { name: '인증서', intervalSec: 86400 }]), ['인증서']);
  assert.deepEqual(TRIAL.optionalNames([{ name: '인증서', intervalSec: 86400 }]), []);
  assert.deepEqual(TRIAL.optionalNames([{ name: 'X', intervalSec: 86400 }, { name: 'X', intervalSec: 60 }]), [], '같은 이름에 짧은 점검이 있으면 기다린다');
});

test('E3 — 오류 ack 는 \'이미 그 정의로 재는 중\' 이 아니다(readyAtFor 경우 ①)', () => {
  const p = { sig: 's1', startedAt: 1000 };
  assert.equal(TRIAL.readyAtFor(p, { sig: 's1', ackAt: 500, confirmAt: 0, ackOk: true }), 1000);
  assert.equal(TRIAL.readyAtFor(p, { sig: 's1', ackAt: 500, confirmAt: 0, ackOk: false }), 0);
  assert.match(SRC('central/svcmonAssign.js'), /okSigs/);
});

test('E4 — 담당 엣지가 경로 기준 배정인데 대상이 그 범위 밖이면 outside 로 밝힌다', () => {
  const list = [{ agent: 'E1', scope: { path: 'PL', includeSub: true } }];
  assert.deepEqual(edgeOfTarget({ agent: 'E1', path: 'US\\x' }, list), { agent: 'E1', mode: 'path', outside: true });
  assert.deepEqual(edgeOfTarget({ agent: 'E1', path: 'PL\\x' }, list), { agent: 'E1', mode: 'path' });
  assert.deepEqual(edgeOfTarget({ agent: 'E2', path: 'PL\\x' }, list), { agent: 'E2', mode: 'byAgent' });
  const plan = TRIAL.planTrial([{ id: 'g1', name: 'n', path: 'US\\x', host: 'h', agent: 'E1', enabled: false, tests: [{ name: 't', type: 'tcp' }] }], { executes: false, assignments: list });
  assert.match(plan.skip[0].reason, /범위 밖/);
});

/* ── P2 · P5 ── */
test('P2 — 설정 변경 요약(settingsDrift)은 관리자 판본 · 전체 범위에게만(P3 주소 가림은 반증 N4 · N5 로 되돌림 — 결정 대기)', () => {
  const ov = SRC('routes/svcmon/overview.js');
  assert.match(ov, /settingsDrift: showDrift \?/);
  assert.doesNotMatch(ov, /maskEdgeAddress/, 'P3 가림은 /state 한 경로에만 걸려 export · 시험 · 로그로 샜고(N4) operator 편집을 깨뜨렸다(N5) — 전 경로 설계 전까지 걸지 않는다');
});

test('P5 · T1 — 적용이 변경 · 사라짐 대상의 시험 대기를 수정 전 · 후로 정하고 · 사라짐 감사에 처리별 수와 이름을 남긴다', () => {
  const r = SRC('routes/svcmon/settingsSync.js');
  // 반증 재확인 R2-N8: 예전 판정(적용 전에 전부 멈추고 중지)은 바뀌지 않은 대상까지 되돌렸다 — 전 · 후 대상으로 trial.noteHumanEdit 하나가 정한다.
  //   (예전 시험은 indexOf 가 -1 이어도 통과했다 — 찾은 위치를 먼저 확인한다)
  const snap = r.indexOf('const before = new Map(touched.map(');
  const exec = r.indexOf('const out = executePlan(r.plan, { user });');
  const note = r.indexOf('const trialsStopped = noteHumanEditMany([...before].map(([id, bf]) => [bf, getTarget(id)])');   // 2회차 A2-2: 묶어 한 번에
  assert.ok(snap > 0 && exec > snap && note > exec, `${snap} < ${exec} < ${note}`);
  assert.match(r, /사라짐 \$\{out\.gone\.length\}\$\{goneDetail\(out\.gone\)\}/);
  assert.match(r, /coverageWritable: coverageWritable\(req\)/, 'P1 — 쓰기 범위가 일부인 관리자에게 버튼을 잠그게 싣는다');
});

test('P6 — 설정 연동 쓰기 라우트는 전부 엣지 노드에서 409(해제만 빠져 있었다)', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const src = stripComments(SRC('routes/svcmon/settingsSync.js'));
  const routes = [...src.matchAll(/svcmonRouter\.(post|put|delete|patch)\('(\/settings-sync\/[^']+)'[^\n]*\n([^\n]*)/g)];
  assert.ok(routes.length >= 6, `쓰기 라우트를 찾았다(${routes.length})`);
  for (const [, , p, first] of routes) assert.match(first, /if \(!syncAvailableHere\(\)\) return edgeOnly\(res\);/, `${p}: 첫 줄이 엣지 노드 게이트`);
});
