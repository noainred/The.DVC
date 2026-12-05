import './_isolateConfig.js';
// 설정 연동 · 쉬운 등록 1회차 — 반증(재확인)이 찾은 새 결함 N1 ~ N13 의 회귀 시험(2026-12-04 '버그 안나올때까지 수정').
//  1회차 수정이 만든 부작용이라 같은 수정이 다시 들어오면 깨지게 실제 모듈을 부른다(소스 고정은 라우트 게이트처럼 호출로 보기 어려운 곳만).
//  재현 스크립트는 세션 scratchpad r1/verify2/new/ 에 있었다 — 설계 기록은 docs/design/monitoring-autoreg/README.md §13.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = (p) => stripComments(fs.readFileSync(path.join(HERE, '..', 'src', p), 'utf8'));
process.env.AUTH_ENABLED = 'true';
delete process.env.CENTRAL_URL;

const { config } = await import('../src/config.js');
const S = await import('../src/svcmon/store.js');
const SYNC = await import('../src/svcmon/settingsSync.js');
const TRI = await import('../src/svcmon/trial.js');
const TR = await import('../src/svcmon/transitions.js');
const KINDS = await import('../src/linkcheck/settingsKinds.js');
const LINKS = await import('../src/linkcheck/settingsLinks.js');

const okSync = (agents) => agents.map((agent) => ({ agent, ok: true }));
const edgeDeps = { executes: false, assignments: [], sync: okSync };
const tcp = (name, port, extra = {}) => ({ name, type: 'tcp', port, intervalSec: 60, ...extra });
function seed(rows) {
  const r = S.bulkAddTargets(rows.map((x) => ({ kind: 'infra', path: 'N', host: '10.0.0.1', enabled: false, ...x })), { dedup: false });
  assert.equal(r.committed, true, JSON.stringify(r.errors));
  S.flushStore();
  const byName = new Map(S.listTargets().map((x) => [x.name, x]));
  return rows.map((x) => byName.get(x.name));
}
const cat = (kind, ref, o = {}) => ({
  id: `${kind}|${ref}`, kind, ref, label: KINDS.SETTING_KINDS[kind].label, group: KINDS.SETTING_KINDS[kind].group,
  depth: KINDS.SETTING_KINDS[kind].depth, settings: KINDS.SETTING_KINDS[kind].settings, name: o.name || ref,
  agent: o.agent || '', ...(o.agentUnknown ? { agentUnknown: true } : {}), vcenterId: '', enabled: true, address: o.host, host: o.host, port: o.port ?? 443,
  scheme: o.scheme || 'https', basePath: o.basePath || '', facts: o.facts || {},
});
const tick = (now, rows, t0) => TRI.trialTick(now, { ackAt: () => t0, edgeRows: () => rows, sync: okSync });
const row = (x, test, status, measuredAt, extra = {}) => ({ path: x.path, target: x.name, host: x.host, kind: 'infra', test, status, reply: status, measuredAt, ...extra });

/* ── N1 세대 ── */
test('N1 — 엣지 재적용으로 점검 id 가 바뀐 옛 세대 행을 같은 점검의 두 번째 보고로 세지 않는다(같은 이름 점검 둘)', () => {
  assert.deepEqual(TRI.latestGeneration([{ name: 'a', snap: 1 }, { name: 'a', snap: 2 }, { name: 'b' }]).map((r) => r.snap), [2, undefined], '가장 최근 스냅샷 + snap 없는 행');
  assert.equal(TRI.latestGeneration([{ name: 'a' }, { name: 'b' }]).length, 2, 'snap 이 없으면 전부');
  assert.equal(TRI.countAgainstExpect([{ name: 'TCP' }, { name: 'TCP' }, { name: 'TCP' }], ['TCP', 'TCP']), 2, '이름별 기대 수를 넘겨 세지 않는다');
  assert.equal(TRI.countAgainstExpect([{ name: 'X' }], ['TCP']), 0, '기대 밖 이름은 세지 않는다');

  TRI._resetTrialForTest();
  const [x] = seed([{ name: 'n1-x', agent: 'edge-n1', tests: [tcp('TCP', 22), tcp('TCP', 443)] }]);
  const t0 = Date.now();
  TRI.startTrial([x.id], { now: t0, deps: edgeDeps });
  // 1세대(id g1-*)에서 하나 · 재적용 뒤 2세대(id g2-*)에서 하나 — 같은 대상의 점검 둘 중 하나만 보고된 상태가 두 번
  const rows = [row(x, 'TCP', 'ok', t0 + 1000, { id: 'g1-a', snap: 1 }), row(x, 'TCP', 'ok', t0 + 2000, { id: 'g2-a', snap: 2 })];
  tick(t0 + 3000, rows, t0);
  assert.equal(TRI.trialOf(x.id)?.state, 'wait', '두 세대 행으로 기대 2건을 채워 통과하면 안 된다');
  tick(t0 + 4000, [...rows, row(x, 'TCP', 'ok', t0 + 2500, { id: 'g2-b', snap: 2 })], t0);
  assert.equal(TRI.trialOf(x.id)?.state, 'pass', '같은 세대에서 둘 다 보고되면 통과');
});

/* ── N2 · N3 담당 엣지 ── */
test('N2 — 현지 수집 vCenter 의 담당을 모르면(선언 · 관측 없음) 판정하지 않는다: 카탈로그 표지 · 출처에 via 를 남기지 않음 · \'변경\' 으로 올리지 않음', async () => {
  const vcenters = [{ id: 'vc-pl', name: 'VC-PL', host: 'https://vc-pl.corp.example', collectMode: 'site' }, { id: 'vc-us', name: 'VC-US', host: 'https://vc-us.corp.example', collectMode: 'site' }];
  const built = await LINKS.buildSettingsTargets({ snapshot: { vcenters: [{ id: 'vc-us', collectedBy: 'us-edge' }] }, vcenters });
  const pl = built.targets.find((y) => y.kind === 'set:vcenter' && y.ref === 'vc-pl');
  const us = built.targets.find((y) => y.kind === 'set:vcenter' && y.ref === 'vc-us');
  assert.equal(pl.agentUnknown, true, '관측이 빈 현지 수집 vCenter 는 담당 미상');
  assert.equal(us.agentUnknown, undefined, '관측이 있으면 미상이 아니다');
  assert.equal(us.agent, 'us-edge');

  const x = cat('set:vcenter', 'vc-pl', { host: 'vc-pl.corp.example', agentUnknown: true });
  assert.equal('via' in SYNC.originOf(x, { label: '' }), false, '모르는 담당을 \'-\'(중앙)로 굳히지 않는다');
  const tg = { id: 'g-pl', name: 'VC-PL', path: '설정 연동\\x\\전역', host: x.host, enabled: true, agent: 'pl-edge', tests: [], origin: { key: x.id, kind: x.kind, host: x.host, port: x.port, scheme: 'https', basePath: '', via: 'pl-edge' } };
  const r = SYNC.classifyCatalog({ targets: [x] }, [tg], { candidates: new Map([['pl-edge', 'pl-edge']]) }).rows[0];
  assert.equal(r.state, 'linked', '관측이 잠깐 빈 감지가 \'담당 엣지 변경(→ 중앙)\' 으로 깜빡이지 않는다');
  assert.equal(r.agentChanged, undefined);
  const known = cat('set:vcenter', 'vc-pl', { host: 'vc-pl.corp.example' });
  assert.equal(SYNC.classifyCatalog({ targets: [known] }, [tg], { candidates: new Map([['pl-edge', 'pl-edge']]) }).rows[0].state, 'changed', '담당이 \'중앙\' 으로 확정되면(미상 아님) 예전처럼 변경');
});

test('N3 — 담당이 \'중앙\'(빈 값)으로 바뀐 적용은 대상의 담당을 실제로 지운다(결과 · 출처 · 대상이 같은 값)', () => {
  const i1 = cat('set:idrac', 'n3', { host: '10.3.3.1', agent: 'EDGE-A' });
  S.bulkAddTargets([{ kind: 'infra', path: '설정 연동\\서버\\전역', name: 'n3', host: '10.3.3.1', agent: 'EDGE-A', enabled: false, tests: [], origin: SYNC.originOf(i1, {}) }], { trustedOrigin: true });
  const moved = cat('set:idrac', 'n3', { host: '10.3.3.1', agent: '' });
  const rows = SYNC.classifyCatalog({ targets: [moved] }, S.listTargets(), { candidates: new Map([['edge-a', 'EDGE-A']]) }).rows;
  assert.equal(rows[0].state, 'changed'); assert.equal(rows[0].agentChanged, true);
  const out = SYNC.executePlan(SYNC.planApply(rows, [moved.id], { builtByKey: new Map([[moved.id, moved]]) }), { user: 't' });
  const tg = S.listTargets().find((y) => y.origin?.key === moved.id);
  assert.equal(out.changed[0].agentTo, '');
  assert.equal(tg.agent || '', '', '결과는 \'중앙\' 인데 대상은 옛 엣지 그대로였다');
  assert.equal(tg.origin.via, SYNC.VIA_NONE);
  // 라우트(data)로는 담당을 비울 수 없다 — opts.clearAgent 는 설정 연동만
  S.updateTarget(tg.id, { agent: 'EDGE-Z' });
  S.updateTarget(tg.id, { agent: '', clearAgent: true });
  assert.equal(S.getTarget(tg.id).agent, 'EDGE-Z', 'data.clearAgent 는 무시된다');
});

/* ── N6 · N7 ── */
test('N6 — 상태 파일을 못 읽는 동안 상태를 쓰는 라우트(적용 · 확인)는 409(입력을 읽기 전에)', () => {
  const r = SRC('routes/svcmon/settingsSync.js');
  for (const route of ['/settings-sync/apply', '/settings-sync/ack']) {
    const body = r.slice(r.indexOf(`'${route}'`), r.indexOf('});', r.indexOf(`'${route}'`)));
    assert.match(body, /if \(stateUnreadable\(res\)\) return;/, `${route}: 상태 파일 게이트`);
    const gate = body.indexOf('stateUnreadable(res)');
    const work = Math.max(body.indexOf('planFrom('), body.indexOf('ackDrift('));
    assert.ok(gate > 0 && gate < work, `${route}: 쓰기 전에 거절`);
  }
});

test('N7 — 파일 저장이 실패한 적용도 메모리에 추가됐으면 known · 추가 id 를 기록한다(라우트는 원장도 남긴다)', () => {
  const file = path.join(config.configDir, 'svcmon.json');
  S.listTargets(); S.flushStore();
  const keep = `${file}.n7`;
  fs.renameSync(file, keep);
  fs.mkdirSync(file);
  let out;
  try {
    const x = { id: 'set:pdu|n7', kind: 'set:pdu', ref: 'n7', name: 'PDU-N7', host: '10.7.7.7', port: 22 };
    out = SYNC.executePlan(SYNC.planApply(SYNC.classifyCatalog({ targets: [x] }, S.listTargets(), {}).rows, [x.id], { builtByKey: new Map([[x.id, x]]) }), { user: 't' });
    assert.equal(out.saveFailed, true, '저장 실패는 밝힌다');
    assert.equal(out.added, 1);
    assert.equal(out.addedIds.length, 1, '메모리에 있는 대상 id');
    assert.equal(SYNC.knownKeys().has(x.id), true, 'known 이 빠지면 사람이 지운 대상을 자동 등록이 되살린다');
  } finally { fs.rmdirSync(file); fs.renameSync(keep, file); }
  S.flushStore();
  const r = SRC('routes/svcmon/settingsSync.js');
  assert.match(r, /if \(out\.added\) \{\s*recordBatch\(/, '원장은 저장 실패여도 남긴다(다음 저장이 배치를 디스크에 쓴다 — 되돌리기가 되게)');
});

/* ── N8 다시 나타난 중지 대상 ── */
test('N8 — 다시 나타난 \'사라짐 → 중지\' 대상: 카드(restoreGoneOff:false)는 켜지 않고 표지만 지운다 · 설정 연동 탭은 예전처럼 되살린다', () => {
  const mk = (ref) => ({ id: `set:pdu|${ref}`, kind: 'set:pdu', ref, name: `PDU-${ref}`, host: `10.8.8.${ref.length}`, port: 22 });
  const reg = (x, keys, opts = {}) => SYNC.executePlan(SYNC.planApply(SYNC.classifyCatalog({ targets: x ? [x] : [] }, S.listTargets(), {}).rows.filter((r) => keys.includes(r.key)), keys, { builtByKey: new Map(x ? [[x.id, x]] : []), ...opts }), { user: 't' });
  for (const [ref, restore, want] of [['r8', false, false], ['r88', true, true]]) {
    const x = mk(ref);
    reg(x, [x.id], { enabled: true });
    reg(null, [x.id], { goneAction: 'disable' });
    const tg = S.listTargets().find((y) => y.origin?.key === x.id);
    assert.equal(tg.enabled, false); assert.ok(tg.origin.goneOff, '사라짐 → 중지 표지');
    const back = SYNC.classifyCatalog({ targets: [x] }, S.listTargets(), {}).rows.find((r) => r.key === x.id);
    assert.equal(back.state, 'changed');
    reg(x, [x.id], { restoreGoneOff: restore });
    const now = S.getTarget(tg.id);
    assert.equal(now.enabled, want, restore ? '설정 연동 탭 적용은 되살린다' : '카드는 \'시험 점검 후 등록\' — 시험 없이 켜지 않는다');
    assert.equal(!!now.origin.gone || !!now.origin.goneOff, false, '사라짐 표지는 지운다');
  }
  assert.match(SRC('routes/svcmon/settingsSync.js'), /restoreGoneOff: body\.restoreGoneOff !== false/);
});

/* ── N10 ~ N12 시험 대기와 사람의 수정 ── */
test('N10 — 사람이 사용/중지를 바꿔 멈춘 시험은 바뀐 이름(alt)의 억제도 푼다', () => {
  TRI._resetTrialForTest();
  const [x] = seed([{ name: 'n10-x', agent: 'edge-n10', tests: [tcp('TCP 22', 22)] }]);
  const t0 = Date.now();
  TRI.startTrial([x.id], { now: t0, deps: edgeDeps });
  S.updateTarget(x.id, { name: 'n10-renamed' });
  tick(t0 + 1000, [], t0);
  assert.equal(TRI.pendingTrials().length, 1, '이름만 바뀌면 시험을 잇는다');
  assert.equal(TR.isMuted('N', 'n10-renamed', t0 + 2000), true, '새 이름의 실패도 시험 동안 억제');
  assert.equal(TRI.cancelTrials([x.id]), 1);
  assert.equal(TR.isMuted('N', 'n10-renamed', t0 + 2000), false, '사람이 켠 대상의 실패는 알려야 한다');
  assert.equal(TR.isMuted('N', 'n10-x', t0 + 2000), false);
});

test('N11 — 시험 중 켜진 점검 정의(포트 등)가 바뀌면 멈추고 중지로 되돌린다 · 주기만 바뀌면 잇는다', () => {
  TRI._resetTrialForTest();
  const [x, y] = seed([
    { name: 'n11-x', agent: 'edge-n11', tests: [tcp('TCP 22', 22)] },
    { name: 'n11-y', agent: 'edge-n11', tests: [tcp('TCP 22', 22)] },
  ]);
  assert.notEqual(TRI.testsSigOf([tcp('a', 1)]), TRI.testsSigOf([tcp('a', 2)]));
  assert.equal(TRI.testsSigOf([tcp('a', 1, { intervalSec: 60 })]), TRI.testsSigOf([tcp('a', 1, { intervalSec: 600 })]), '주기는 판정 키가 아니다');
  const t0 = Date.now();
  TRI.startTrial([x.id, y.id], { now: t0, deps: edgeDeps });
  assert.equal(S.getTarget(x.id).enabled, true, '엣지 시험은 대상을 켜서 배정에 싣는다');
  S.updateTest(x.id, S.getTarget(x.id).tests[0].id, { port: 2222 });
  S.updateTest(y.id, S.getTarget(y.id).tests[0].id, { intervalSec: 120 });
  tick(t0 + 1000, [], t0);
  assert.deepEqual(TRI.pendingTrials().map((p) => p.targetId), [y.id]);
  assert.equal(S.getTarget(x.id).enabled, false, '검증 없이 켜진 채 남기지 않는다(그래야 다시 시험이 된다)');
  assert.equal(TRI.trialOf(x.id).state, 'skip');
  assert.match(TRI.trialOf(x.id).reason, /다시 시험하세요/);
});

test('N11 · 재확인 R2-N5~N7 — 대기 파일을 못 읽는 동안의 사람 조작은 대상에 남은 기록으로 판정한다(재시작 · 순서 · 상한 무관)', () => {
  TRI._resetTrialForTest();
  const [k, sx, r] = seed(['k', 's', 'r'].map((n) => ({ name: `r2-${n}`, agent: 'edge-r2', tests: [tcp('TCP 22', 22)] })));
  const t0 = Date.now();
  TRI.startTrial([k.id, sx.id, r.id], { now: t0, deps: edgeDeps });
  const file = path.join(config.configDir, 'svcmon-trial.json');
  TRI._resetTrialForTest({ reload: true });
  fs.renameSync(file, `${file}.bak`); fs.mkdirSync(file);
  try {
    assert.ok(TRI.trialReadError(), '읽기 오류(손상 아님)');
    const edit = (id, data) => { const bf = structuredClone(S.getTarget(id)); S.updateTarget(id, data); return TRI.noteHumanEdit(bf, S.getTarget(id)); };
    assert.equal(edit(k.id, { host: '10.0.0.77' }), 0, '지금은 대기가 안 보인다 — 미뤄 두지 않는다');
    edit(sx.id, { host: '10.0.0.78' });
    for (const id of [sx.id, r.id]) {   // 주소를 고친 뒤(sx) · 그냥(r) 사람이 껐다 켬 — 마지막 조작은 사람의 '사용'
      S.setEnabledMany({ targets: [id], enabled: false, human: true, now: t0 + 1000 });
      S.setEnabledMany({ targets: [id], enabled: true, human: true, now: t0 + 2000 });
    }
    assert.equal(TRI.trialTick(t0 + 3000, { ackAt: () => t0, edgeRows: () => [], sync: okSync }).deferred, 'trial-file');
    TRI._resetTrialForTest({ reload: true });   // 읽기 오류가 이어지는 중 재시작(R2-N6) — 메모리에는 아무것도 없다
  } finally { fs.rmdirSync(file); fs.renameSync(`${file}.bak`, file); }
  tick(t0 + 4000, [], t0);
  assert.deepEqual(TRI.pendingTrials().filter((p) => [k.id, sx.id, r.id].includes(p.targetId)), []);
  assert.equal(S.getTarget(k.id).enabled, false, '주소만 바뀐 대상은 다시 읽힌 뒤 판정 틱이 시험 전처럼 중지');
  assert.equal(S.getTarget(sx.id).enabled, true, 'R2-N7: 키를 바꾼 뒤 사람이 껐다 켰으면 사람의 \'사용\' 이 마지막');
  assert.equal(S.getTarget(r.id).enabled, true, 'R2-N6: 재시작 뒤에도 사람이 켠 대상을 system 이 끄지 않는다');
  assert.equal(TRI.trialOf(r.id), null, '사람 조작으로 멈춘 시험은 정상 경로(cancelTrials)처럼 표지를 지운다(재확인 3 관찰)');
  assert.match(TRI.trialOf(k.id).reason, /다시 시험하세요/);
  assert.equal(TR.isMuted('N', 'r2-r', t0 + 5000), false, '사람이 켠 대상의 실패는 알린다');
  assert.doesNotMatch(SRC('svcmon/trial.js'), /_deferredCancel/, 'R2-N5: 메모리 미룬 취소(상한 · 유실)를 되살리지 않는다');
});

test('재확인 R2-N5~N7 — 사람이 사용/중지를 고른 시각(humanToggleAt)은 라우트 조작에만 · 바뀌지 않은 \'사용\' 도 남는다 · 시험 · 설정 연동(system)은 남기지 않는다', () => {
  const [a, b] = seed([{ name: 'ht-a', tests: [tcp('TCP 22', 22)] }, { name: 'ht-b', enabled: true, tests: [tcp('TCP 22', 22)] }]);
  S.setEnabledMany({ targets: [a.id], enabled: true });
  assert.equal(S.getTarget(a.id).humanToggleAt, undefined, 'system 호출(human 없음)은 남기지 않는다');
  S.flushStore();
  const rev0 = S.storeRevision();
  S.setEnabledMany({ targets: [b.id], enabled: true, human: true, now: 123 });
  assert.equal(S.getTarget(b.id).humanToggleAt, 123, '이미 켜진 대상에 \'사용\' 도 사람이 고른 것');
  assert.ok(S.storeRevision() > rev0, '바뀐 사용 여부가 없어도 저장을 건다');
  S.flushStore();
  assert.equal(JSON.parse(fs.readFileSync(path.join(config.configDir, 'svcmon.json'), 'utf8')).targets.find((x) => x.id === b.id).humanToggleAt, 123, '바뀐 것이 없어도 저장한다(재시작 뒤에도 읽힌다)');
  S.updateTarget(b.id, { name: 'ht-b2', enabled: true });
  assert.equal(S.getTarget(b.id).humanToggleAt, 123, '수정 창은 enabled 를 늘 싣는다 — 값이 같으면 새로 남기지 않고 · 다른 칸 수정에도 지우지 않는다');
  S.updateTarget(b.id, { enabled: false });
  assert.ok(S.getTarget(b.id).humanToggleAt > 123, '라우트 수정으로 사용 여부가 바뀌면 남긴다');
  const was = S.getTarget(b.id).humanToggleAt;
  S.updateTarget(b.id, { enabled: true }, { origin: S.getTarget(b.id).origin || null });
  assert.equal(S.getTarget(b.id).humanToggleAt, was, '설정 연동(opts.origin)이 켜는 것은 사람 조작이 아니다');
});

test('N12 — 사람의 수정 전 · 후로 정한다: 판정 키 변경 = 멈추고 중지 · 경로 · 이름만 = 잇기 · 사용/중지 = 멈추고 사람 상태 · 삭제 = 멈춤', () => {
  TRI._resetTrialForTest();
  const [a, b, c, d] = seed(['a', 'b', 'c', 'd'].map((k) => ({ name: `n12-${k}`, agent: 'edge-n12', tests: [tcp('TCP 22', 22)] })));
  const t0 = Date.now();
  TRI.startTrial([a.id, b.id, c.id, d.id], { now: t0, deps: edgeDeps });
  const snap = (id) => structuredClone(S.getTarget(id));
  let before = snap(a.id); S.updateTarget(a.id, { host: '10.0.0.99' });
  assert.equal(TRI.noteHumanEdit(before, S.getTarget(a.id)), 1);
  assert.equal(S.getTarget(a.id).enabled, false, '주소가 바뀐 대상은 시험 전처럼 중지');
  before = snap(b.id); S.updateTarget(b.id, { path: 'N2', name: 'n12-b2' });
  assert.equal(TRI.noteHumanEdit(before, S.getTarget(b.id)), 0, '경로 · 이름만이면 잇는다');
  before = snap(c.id); S.setEnabledMany({ targets: [c.id], enabled: false });
  assert.equal(TRI.noteHumanEdit(before, S.getTarget(c.id)), 1);
  assert.equal(TR.isMuted('N', 'n12-c'), false, '사람의 조작 — 억제를 푼다');
  before = snap(d.id); S.deleteTarget(d.id);
  assert.equal(TRI.noteHumanEdit(before, null), 1);
  assert.deepEqual(TRI.pendingTrials().map((p) => p.targetId), [b.id]);
  // 라우트는 판정하지 않는다 — 설정 연동 적용도 전 · 후 대상으로 같은 판정(재확인 R2-N8)
  const route = SRC('routes/svcmon/settingsSync.js');
  assert.match(route, /const out = executePlan\(r\.plan, \{ user \}\);\s*const trialsStopped = noteHumanEditMany\(\[\.\.\.before\]\.map\(\(\[id, bf\]\) => \[bf, getTarget\(id\)\]\)/);
  assert.doesNotMatch(route, /cancelTrials\(/);
});

test('재확인 R2-N1 — 점검 하나의 사용/중지(상세 패널)는 점검 서명을 바꾸는 사람 수정이다: 멈추고 시험 전처럼 중지', () => {
  TRI._resetTrialForTest();
  const [x] = seed([{ name: 'r2n1-x', agent: 'edge-r2n1', tests: [tcp('TCP 22', 22), tcp('TCP 443', 443)] }]);
  TRI.startTrial([x.id], { now: Date.now(), deps: edgeDeps });
  const bf = structuredClone(S.getTarget(x.id));
  S.setEnabledMany({ tests: [{ targetId: x.id, testId: bf.tests[1].id }], enabled: false, human: true });
  assert.equal(S.getTarget(x.id).humanToggleAt, bf.humanToggleAt, '점검 토글은 대상의 사용/중지가 아니다');
  assert.equal(TRI.noteHumanEdit(bf, S.getTarget(x.id)), 1);
  assert.equal(S.getTarget(x.id).enabled, false, '검증 없이 켜진 채 남기지 않는다');
  const route = SRC('routes/svcmon/trial.js');
  assert.match(route, /const r = setEnabledMany\(\{ targets, tests, enabled: b\.enabled, human: true \}\);\s*(\/\/[^\n]*\n\s*)*cancelled \+= noteHumanEditMany\(\[\.\.\.before\]\.map\(\(\[id, bf\]\) => \[bf, getTarget\(id\)\]\), \{ actor: user \}\);/);
});

test('재확인 R2-N8 — 설정 연동 적용에서 대상이 바뀌지 않은 행(사람이 정한 담당 유지만)은 시험을 잇는다', () => {
  TRI._resetTrialForTest();
  const i1 = cat('set:idrac', 'r2n8', { host: '10.8.2.1', agent: 'EDGE-A' });
  S.bulkAddTargets([{ kind: 'infra', path: '설정 연동\\서버\\전역', name: 'r2n8', host: '10.8.2.1', agent: 'HUMAN-PICK', enabled: false, tests: SYNC.checksFor(i1), origin: SYNC.originOf(i1, {}) }], { trustedOrigin: true });
  const tg = S.listTargets().find((y) => y.origin?.key === i1.id);
  TRI.startTrial([tg.id], { now: Date.now(), deps: edgeDeps });
  const moved = cat('set:idrac', 'r2n8', { host: '10.8.2.1', agent: 'EDGE-B' });
  const rows = SYNC.classifyCatalog({ targets: [moved] }, S.listTargets(), { candidates: new Map([['edge-b', 'EDGE-B'], ['human-pick', 'HUMAN-PICK']]) }).rows;
  assert.equal(rows.find((y) => y.key === moved.id).state, 'changed');
  const bf = structuredClone(S.getTarget(tg.id));
  const out = SYNC.executePlan(SYNC.planApply(rows, [moved.id], { builtByKey: new Map([[moved.id, moved]]) }), { user: 't' });
  assert.ok(out.changed.find((c) => c.key === moved.id).agentKept);
  assert.equal(TRI.noteHumanEdit(bf, S.getTarget(tg.id)), 0, '대상이 그대로면 시험을 멈추지 않는다');
  assert.equal(TRI.pendingTrials().filter((p) => p.targetId === tg.id).length, 1);
});

test('재확인 R2-N4 — 되돌림의 엣지 배정 동기화가 실패하면 사유에 싣는다', () => {
  TRI._resetTrialForTest();
  const [x] = seed([{ name: 'r2n4-x', agent: 'edge-r2n4', tests: [tcp('TCP 22', 22)] }]);
  TRI.startTrial([x.id], { now: Date.now(), deps: edgeDeps });
  const failSync = (agents) => agents.map((agent) => ({ agent, ok: false, reason: '배정 파일 저장 실패' }));
  assert.equal(TRI.cancelTrials([x.id], '사람이 주소를 고쳤습니다.', { revert: true, deps: { sync: failSync } }), 1);
  assert.equal(S.getTarget(x.id).enabled, false);
  assert.match(TRI.trialOf(x.id).reason, /엣지 배정은 다시 굳히지 못했습니다 — 배정 파일 저장 실패/);
  // 판정 틱의 되돌림도 같은 문구
  TRI._resetTrialForTest();
  const [y] = seed([{ name: 'r2n4-y', agent: 'edge-r2n4', tests: [tcp('TCP 22', 22)] }]);
  const t0 = Date.now();
  TRI.startTrial([y.id], { now: t0, deps: edgeDeps });
  S.updateTarget(y.id, { host: '10.0.4.4' });
  TRI.trialTick(t0 + 1000, { ackAt: () => t0, edgeRows: () => [], sync: failSync });
  assert.match(TRI.trialOf(y.id).reason, /다시 시험하세요\. 엣지 배정은 다시 굳히지 못했습니다/);
});

/* ── 재확인 R2-N2 · R2-N3 ── */
test('재확인 R2-N2 — 옛 출처 경로 접두사는 양쪽을 같은 표기로 견준다(한글 · 공백 %XX)', () => {
  const httpTest = (u) => [{ id: 't1', tpl: 'settings', tplKey: 'http', type: 'http', url: u, name: 'HTTP' }];
  const enc = encodeURI('/포탈 경로');
  for (const base of [enc, '/포탈 경로']) {
    const x = cat('set:collector', `r2n2-${base.length}`, { host: '10.2.2.2', port: 8443, scheme: 'https', basePath: base });
    const tg = { id: `g-${x.ref}`, name: x.name, path: '설정 연동\\x\\전역', host: x.host, enabled: true, agent: '', tests: httpTest(`https://10.2.2.2:8443${enc}${SYNC.COLLECTOR_PROBE_PATH}`), origin: { key: x.id, kind: x.kind, host: x.host, port: x.port } };
    assert.equal(SYNC.classifyCatalog({ targets: [x] }, [tg]).rows[0].state, 'linked', `카탈로그 값 ${base}`);
  }
  assert.equal(SYNC.samePathPrefix('/a%20b', '/a b'), true);
  assert.equal(SYNC.samePathPrefix('/a', '/b'), false);
  assert.equal(SYNC.samePathPrefix('/%E0%A4%A', '/%E0%A4%A'), true, '못 푸는 표기는 원문끼리');
});

test('재확인 R2-N3 — 담당 미상일 때 등록한 대상은 \'-\'(중앙)를 남겨, 나중에 담당이 확인되면 \'변경\' 으로 올린다', () => {
  const unk = cat('set:vcenter', 'r2n3', { host: 'vc-r2n3.corp.example', agentUnknown: true });
  assert.equal(SYNC.originOf(unk, {}, Date.now(), { registering: true }).via, SYNC.VIA_NONE);
  const rows = SYNC.classifyCatalog({ targets: [unk] }, S.listTargets()).rows;
  SYNC.executePlan(SYNC.planApply(rows, [unk.id], { builtByKey: new Map([[unk.id, unk]]) }), { user: 't' });
  const tg = S.listTargets().find((y) => y.origin?.key === unk.id);
  assert.equal(tg.origin.via, SYNC.VIA_NONE);
  const known = cat('set:vcenter', 'r2n3', { host: 'vc-r2n3.corp.example', agent: 'pl-edge' });
  const r = SYNC.classifyCatalog({ targets: [known] }, S.listTargets(), { candidates: new Map([['pl-edge', 'pl-edge']]) }).rows.find((y) => y.key === unk.id);
  assert.equal(r.state, 'changed'); assert.equal(r.agentChanged, true);
});


/* ── N13 옛 점검 정리 ── */
test('N13 — 주소 반영이 지우는 옛 설정 연동 점검은 옛 템플릿 그대로인 것만 · 사람이 손본 것은 남기고 미리보기 · 결과에 알린다', () => {
  const smtp25 = cat('set:smtp', 'n13', { host: '10.13.0.1', port: 25, scheme: 'tcp' });
  const smtpB = cat('set:smtp', 'n13b', { host: '10.13.0.2', port: 25, scheme: 'tcp' });
  S.bulkAddTargets([smtp25, smtpB].map((x) => ({ kind: 'infra', path: '설정 연동\\알림\\전역', name: x.ref, host: x.host, enabled: false, tests: SYNC.checksFor(x), origin: SYNC.originOf(x, { label: '전역' }) })), { trustedOrigin: true });
  const tB = S.listTargets().find((y) => y.origin?.key === smtpB.id);
  const banner = tB.tests.find((y) => y.tplKey === 'smtp');
  assert.ok(banner, '25 번은 SMTP 배너 점검');
  S.updateTest(tB.id, banner.id, { name: '메일 배너(사람이 고침)' });
  const moved = [{ ...smtp25, port: 465 }, { ...smtpB, port: 465 }];
  const tA = S.listTargets().find((y) => y.origin?.key === smtp25.id);
  assert.deepEqual(SYNC.staleTplTests(tA, moved[0]).remove.map((y) => y.tplKey), ['smtp']);
  assert.deepEqual(SYNC.staleTplTests(S.getTarget(tB.id), moved[1]).keep.map((y) => y.name), ['메일 배너(사람이 고침)']);
  const rows = SYNC.classifyCatalog({ targets: moved }, S.listTargets()).rows;
  const plan = SYNC.planApply(rows, moved.map((m) => m.id), { builtByKey: new Map(moved.map((m) => [m.id, m])) });
  const pv = SYNC.previewOf(plan);
  assert.ok(pv.change.find((c) => c.key === smtp25.id).removeTests?.length, '미리보기에 지울 점검');
  assert.deepEqual(pv.change.find((c) => c.key === smtpB.id).keptTests, ['메일 배너(사람이 고침)'], '미리보기에 남길 점검');
  const out = SYNC.executePlan(plan, { user: 't' });
  assert.equal(out.changed.find((c) => c.key === smtp25.id).testsRemoved, 1);
  const cB = out.changed.find((c) => c.key === smtpB.id);
  assert.equal(cB.testsRemoved, 0); assert.deepEqual(cB.testsKept, ['메일 배너(사람이 고침)']);
  assert.ok(S.getTarget(tB.id).tests.some((y) => y.id === banner.id), '사람이 손본 점검은 지우지 않는다');
});

/* ── 재확인 3: R3-N1 · R3-N2 ── */
test('재확인 R3-N1 — 직접 시험 중 대상이 무엇이든 바뀌면(설정 연동 사라짐 → 중지 포함) 통과로 켜지 않는다', async () => {
  TRI._resetTrialForTest();
  const mk = (ref) => ({ id: `set:pdu|${ref}`, kind: 'set:pdu', ref, name: `PDU-${ref}`, host: `10.31.0.${ref.length}`, port: 22 });
  const reg = (x, keys, opts = {}) => SYNC.executePlan(SYNC.planApply(SYNC.classifyCatalog({ targets: x ? [x] : [] }, S.listTargets(), {}).rows.filter((r) => keys.includes(r.key)), keys, { builtByKey: new Map(x ? [[x.id, x]] : []), ...opts }), { user: 't' });
  const gated = () => { let release; const gate = new Promise((r) => { release = r; }); const run = async (items) => { await gate; return items.map(({ test }) => ({ testId: test.id, status: 'ok', reply: 'ok', ms: 1 })); }; return { run, release }; };
  for (const [ref, goneMid] of [['r31a', true], ['r31bb', false]]) {
    const x = mk(ref);
    reg(x, [x.id]);
    const tg = S.listTargets().find((y) => y.origin?.key === x.id);
    assert.equal(tg.enabled, false);
    const g = gated();
    const st = TRI.startTrial([tg.id], { deps: { executes: true, assignments: [], run: g.run } });
    assert.equal(st.job.items[0].where, 'local');
    if (goneMid) {
      reg(null, [x.id], { goneAction: 'disable' });   // 이미 중지 — 사용 여부 · 주소 · 점검 그대로(noteHumanEdit 는 0)
      assert.ok(S.getTarget(tg.id).origin.gone);
    }
    g.release(); await st.done;
    assert.equal(S.getTarget(tg.id).enabled, !goneMid, goneMid ? '설정에서 사라진 대상을 시험 통과로 켜지 않는다' : '바뀐 것이 없으면 통과로 켠다(대조)');
  }
  assert.notEqual(TRI.localKeyOf({ host: 'h', tests: [] }), TRI.localKeyOf({ host: 'h', tests: [], origin: { gone: 1 } }));
});

test('재확인 R3-N2 — 사람 조작 판정은 벽시계 순서가 아니라 시험 시작 때 값에서 바뀌었나로 본다(시계가 뒤로 가도)', () => {
  TRI._resetTrialForTest();
  const [x] = seed([{ name: 'r32-x', agent: 'edge-r32', tests: [tcp('TCP 22', 22)] }]);
  const t0 = Date.now();
  S.setEnabledMany({ targets: [x.id], enabled: false, human: true, now: t0 + 600_000 });   // 시험 **전** 사람 조작 — 그 뒤 시계가 10분 뒤로 감
  TRI.startTrial([x.id], { now: t0, deps: edgeDeps });
  tick(t0 + 1000, [], t0);
  assert.equal(TRI.pendingTrials().length, 1, '시험 전 조작을 시험 중 조작으로 보지 않는다');
  TRI._resetTrialForTest({ reload: true });   // 재시작 — 시작 때 값(hta)은 대기 파일에서 다시 읽는다
  tick(t0 + 1500, [], t0);
  assert.equal(TRI.pendingTrials().length, 1, '재시작 뒤에도 같은 기준');
  S.setEnabledMany({ targets: [x.id], enabled: true, human: true, now: t0 + 2000 });   // 시험 중 사람의 '사용' — 시계로는 앞 값보다 이르다
  assert.ok(S.getTarget(x.id).humanToggleAt > t0 + 600_000, '대상마다 늘 커진다');
  tick(t0 + 3000, [], t0);
  assert.equal(TRI.pendingTrials().length, 0, '바뀌었으면 사람이 고른 상태를 두고 멈춘다');
  assert.equal(S.getTarget(x.id).enabled, true);
  assert.equal(TRI.trialOf(x.id), null, '사람 조작으로 멈춘 시험은 표지를 지운다(정상 경로와 같게)');
});

/* ── 재확인 4: R4-N1 ── */
test('재확인 R4-N1 — 시작 때 값이 없는 옛 대기(hta 없음)는 대기 파일을 다시 쓰고 읽어도 null 로 남는다(Number(null) 함정 — 0 이 되면 시험 전 조작을 시험 중 조작으로 본다)', () => {
  TRI._resetTrialForTest();
  const [x] = seed([{ name: 'r41-x', agent: 'edge-r41', tests: [tcp('TCP 22', 22)] }]);
  const t0 = Date.now();
  S.setEnabledMany({ targets: [x.id], enabled: false, human: true, now: t0 - 60_000 });   // 시험 1분 **전** 사람이 끔
  TRI.startTrial([x.id], { now: t0, deps: edgeDeps });
  const file = path.join(config.configDir, 'svcmon-trial.json');
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const p of j.pending) delete p.hta;   // 옛 판본이 남긴 대기
  fs.writeFileSync(file, JSON.stringify(j));
  TRI._resetTrialForTest({ reload: true });
  assert.equal(TRI.pendingTrials().find((p) => p.targetId === x.id)?.hta, null, '옛 대기는 null(시작 시각과 견준다)');
  const [y] = seed([{ name: 'r41-y', agent: 'edge-r41', tests: [tcp('TCP 22', 22)] }]);
  TRI.startTrial([y.id], { now: t0 + 500, deps: edgeDeps });   // 다른 시험 — 대기 파일을 다시 쓴다(hta:null)
  TRI._resetTrialForTest({ reload: true });
  assert.equal(TRI.pendingTrials().find((p) => p.targetId === x.id)?.hta, null, '다시 읽어도 null — 0 이 아니다');
  tick(t0 + 1000, [], t0);
  assert.ok(TRI.pendingTrials().some((p) => p.targetId === x.id), '시험 전 조작으로는 멈추지 않는다');
  assert.equal(SRC('svcmon/trial.js').includes('hta: numOrNull(p.hta)'), true, '대기 읽기는 numOrNull 하나로');
});
