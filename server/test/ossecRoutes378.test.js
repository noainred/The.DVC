/**
 * v3.78 OS 보안 점검 1차 — 라우트(실제 api 라우터 · 실제 보안 서비스 · 데모 실행기).
 *
 *  ① 조회 범위 — 범위 계정은 자기 vCenter 의 수만 · 범위 밖 대상은 404.
 *  ② 관리자 판본 — 대상 이름 · 읽은 값 · 항목별 실패 대상 · 설정은 isAdminDetailUser 만(운영자 · 데모 계정은 403 · 전체 현황에 이름 없음).
 *  ②-2 도구 권한 — 모든 경로가 requirePerm('tools')(설계 결정 3 '도구 권한 + 법인 범위'). 도구 권한이 없는 viewer 는 조회도 403 requiredPerm ['tools']
 *       (반증 10회차 X-1 — 예전 이 시험은 viewer 의 조회 200 을 기대했다: 설계와 어긋난 구현 쪽 가정이었다. 다른 도구 라우트 376개는 viewer 에 403).
 *  ③ 바꾸는 것(설정 · 지금 점검)은 관리자 + 전체 범위 · 감사 로그(읽은 값 없음) · rev 409 · 형식 400.
 *  ④ 지금 점검은 202 · 동시에 두 번 누르면 하나만 시작(가드를 await 앞에서 — 처음 판의 틈).
 *  ⑤ 보안 서비스가 내려가면 503(값을 0 으로 바꾸지 않는다) · 상태 보기는 200 + up:false.
 *  ⑥ 도구 키 매핑 — /tools/os-security 의 모든 하위 경로가 os-security 로 집행된다.
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.AUTH_ENABLED = 'true';
const { config } = await import('../src/config.js');
const SVC = await import('../src/ossec/service/main.js');
const RUN = await import('../src/ossec/runner.js');
const { store } = await import('../src/store.js');
const { toolKeyForPath } = await import('../src/auth/toolAccess.js');
// 길을 데모 자식으로 고정한다 — 데이터 원천 기본값(mock)에 숨어 기대지 않게(5축 D3: DATA_SOURCE=live 로 돌리면 실패했다)
const OSSEC_MODE = await import('../src/ossec/mode.js');
const PIN_CHILD = () => ({ mode: 'child', reason: 'demo' });
OSSEC_MODE._setOssecModeForTest(PIN_CHILD);

let svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn() {} } });
const IU = (n) => `4200${String(n).padStart(4, '0')}-0000-0000-0000-00000000000${n % 10}`;
const VMS = Array.from({ length: 40 }, (_, i) => ({ id: `${i < 20 ? 'vcA' : 'vcB'}:vm-${i}`, vcenterId: i < 20 ? 'vcA' : 'vcB', name: `${i < 20 ? 'kr' : 'us'}-app-${i}`, guestOS: i % 4 === 0 ? 'Microsoft Windows Server 2019' : 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, instanceUuid: IU(i) }));
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'US-EAST' }], vms: VMS, hosts: [] };
RUN._setRunnerDepsForTest({ isMockMode: () => true, loadVcenterConfig: () => ({ vcenters: [{ id: 'vcA', host: 'a' }, { id: 'vcB', host: 'b' }] }), getSnapshot: () => store.get() });

const express = (await import('express')).default;
const { api: router } = await import('../src/routes/api.js');
const USERS = {
  own: { username: 'own', role: 'admin', scope: null },
  sown: { username: 'sown', role: 'admin', scope: { vcenters: ['vcA'] } },
  op: { username: 'op', role: 'operator', scope: null },
  v: { username: 'v', role: 'viewer', scope: null },
  demo: { username: 'thedvcdemp', role: 'admin', demoGuest: true, scope: null },
};
const app = express(); app.use(express.json());
app.use((req, _r, next) => { req.user = USERS[req.headers['x-u']] || null; next(); });
app.use('/api', router);
const hs = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
test.after(async () => { hs.close(); RUN._setRunnerDepsForTest(null); await svc.close().catch(() => {}); });
const call = async (u, method, p, body) => {
  const r = await fetch(`http://127.0.0.1:${hs.address().port}/api${p}`, { method, headers: { 'x-u': u, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch { j = null; }
  return { s: r.status, j, txt };
};
const waitIdle = async () => { for (let i = 0; i < 400 && RUN.runnerStatus().running; i++) await new Promise((r) => setTimeout(r, 25)); };

test('③④ 지금 점검 — 관리자 + 전체 범위 · 202 · 동시에 두 번이면 하나만 · 감사', async () => {
  for (const u of ['sown', 'op', 'v', 'demo']) assert.equal((await call(u, 'POST', '/tools/os-security/run', {})).s, 403, u);
  assert.equal((await call('own', 'POST', '/tools/os-security/run', { targetIds: 'x' })).s, 400);
  assert.equal((await call('own', 'POST', '/tools/os-security/run', { targetIds: [1] })).s, 400);
  const [a, b] = await Promise.all([call('own', 'POST', '/tools/os-security/run', {}), call('own', 'POST', '/tools/os-security/run', {})]);
  assert.deepEqual([a.s, b.s].sort(), [202, 409], '동시에 두 번 눌러도 회차는 하나');
  const ok = a.s === 202 ? a : b;
  assert.equal(ok.j.planned, 40);
  await waitIdle();
  const audit = fs.readFileSync(path.join(config.configDir, 'audit.ndjson'), 'utf8');
  assert.match(audit, /os-security\.run/);
});

test('①② 조회 — 범위 · 관리자 판본', async () => {
  const own = await call('own', 'GET', '/tools/os-security');
  assert.equal(own.s, 200); assert.equal(own.j.detail, true); assert.equal(own.j.overview.totals.targets, 40);
  assert.equal(own.j.catalog.length, 18); assert.equal(own.j.service.up, true);
  assert.equal(own.j.service.health.lastRun.actor, 'own'); assert.equal(own.j.runner.last.planned, 40);
  assert.ok(Number.isSafeInteger(own.j.service.health.pid)); assert.equal(own.j.service.health.latestCount, 40);
  assert.deepEqual(Object.keys(own.j.vcNames).sort(), ['vcA', 'vcB']);
  const sown = await call('sown', 'GET', '/tools/os-security');
  assert.equal(sown.j.overview.totals.targets, 20, '범위 계정은 자기 vCenter 만');
  // 범위 계정 — 범위 밖 vCenter 이름 · 전 법인 수(회차 대상 수 · 서비스의 점검한 대상 수 · DB 크기)를 싣지 않는다
  assert.deepEqual(Object.keys(sown.j.vcNames), ['vcA'], '범위 밖 vCenter 이름 없음');
  assert.equal(sown.j.runner.last.planned, undefined); assert.equal(sown.j.runner.last.done, undefined);
  assert.equal(sown.j.service.health.latestCount, undefined); assert.equal(sown.j.service.health.dbBytes, undefined);
  if (sown.j.overview.lastRun) assert.equal(sown.j.overview.lastRun.planned, undefined);
  assert.equal(/"planned":40|"latestCount":40/.test(sown.txt), false, `전 법인 수가 어디에도 없다: ${(sown.txt.match(/.{80}"(planned|latestCount)":40.{40}/) || [''])[0]}`);
  const sruns = await call('sown', 'GET', '/tools/os-security/runs');
  assert.equal(sruns.s, 200); assert.ok(sruns.j.runs.length >= 1); assert.equal(sruns.j.runs[0].planned, undefined);
  // 관리자 판본이 아니면 회차를 돌린 계정 이름 · pid · 끝난 코드가 없다(도구 권한이 있는 운영자 — viewer 는 아래에서 403)
  for (const u of ['op']) {
    const r = await call(u, 'GET', '/tools/os-security');
    assert.equal(r.j.runner.last.actor, undefined, u); assert.equal(r.j.service.health.pid, undefined, u);
    assert.equal(r.j.service.health.lastRun?.actor, undefined, u);
    const sv = await call(u, 'GET', '/tools/os-security/service');
    assert.equal(sv.j.health.pid, undefined, u); assert.deepEqual(Object.keys(sv.j.supervisor || {}).sort(), ['external', 'mode', 'reason'], u);
    const rr = await call(u, 'GET', '/tools/os-security/runs');
    assert.equal(rr.j.runs[0].actor, undefined, u);
    assert.equal(/"actor":"own"/.test(r.txt + sv.txt + rr.txt), false, `${u}: 계정 이름 없음`);
  }
  // 도구 권한이 없는 viewer — 조회 네 경로도 403 requiredPerm ['tools'](반증 10회차 X-1 · 예전 기대 200 은 설계 결정 3 과 어긋남)
  for (const p of ['/tools/os-security', '/tools/os-security/checks', '/tools/os-security/runs', '/tools/os-security/service']) {
    const r = await call('v', 'GET', p);
    assert.equal(r.s, 403, `viewer ${p}`); assert.deepEqual(r.j, { error: 'forbidden', requiredPerm: ['tools'] }, `viewer ${p}`);
  }
  for (const u of ['op', 'demo']) {
    const r = await call(u, 'GET', '/tools/os-security');
    assert.equal(r.s, 200, u); assert.equal(r.j.detail, false, u);
    assert.equal(/kr-app-|us-app-/.test(r.txt), false, `${u}: 전체 현황에 대상 이름이 없다`);
    for (const p of ['/tools/os-security/targets', '/tools/os-security/target?id=x', '/tools/os-security/check?id=L-SSH-01', '/tools/os-security/settings']) {
      assert.equal((await call(u, 'GET', p)).s, 403, `${u} ${p}`);
    }
    const ck = await call(u, 'GET', '/tools/os-security/checks');
    assert.equal(ck.s, 200, `${u}: 항목별 분포(수)는 본다`); assert.equal(/kr-app-|us-app-/.test(ck.txt), false);
  }
  const tl = await call('sown', 'GET', '/tools/os-security/targets?limit=500');
  assert.equal(tl.s, 200); assert.equal(tl.j.total, 20); assert.ok(tl.j.rows.every((r) => r.vcenterId === 'vcA'));
  const usId = `vm|vcB|${IU(25)}`;
  assert.equal((await call('sown', 'GET', `/tools/os-security/target?id=${encodeURIComponent(usId)}`)).s, 404, '범위 밖 대상은 404');
  const td = await call('own', 'GET', `/tools/os-security/target?id=${encodeURIComponent(usId)}`);
  assert.equal(td.s, 200); assert.equal(td.j.name, 'us-app-25');
  const chk = await call('sown', 'GET', '/tools/os-security/check?id=L-PT-02');
  assert.equal(chk.s, 200); assert.ok(chk.j.failing.every((f) => f.vcenterId === 'vcA'));
  assert.equal((await call('own', 'GET', '/tools/os-security/check?id=NOPE')).s, 404);
});

test('③ 설정 — 관리자 + 전체 범위 · rev 409 · 형식 400 · 감사', async () => {
  assert.equal((await call('sown', 'GET', '/tools/os-security/settings')).s, 403, '범위 관리자는 1차에서 설정을 보지 않는다(전 법인 설정)');
  const g = await call('own', 'GET', '/tools/os-security/settings');
  assert.equal(g.s, 200); assert.equal(g.j.config.enabled, false); assert.equal(g.j.vcenters.length, 2);
  const rev = g.j.config.rev;
  for (const u of ['sown', 'op', 'v', 'demo']) assert.equal((await call(u, 'PUT', '/tools/os-security/settings', { req: { op: 'schedule', rev, enabled: true, schedule: { weekday: 2, hour: 2 }, concurrency: 4, targetTimeoutSec: 120 } })).s, 403, u);
  assert.equal((await call('own', 'PUT', '/tools/os-security/settings', {})).s, 400);
  assert.equal((await call('own', 'PUT', '/tools/os-security/settings', { req: { op: 'schedule', rev: rev + 5, enabled: true, schedule: { weekday: 2, hour: 2 }, concurrency: 4, targetTimeoutSec: 120 } })).s, 409);
  const p = await call('own', 'PUT', '/tools/os-security/settings', { req: { op: 'exclude-add', rev, targetId: `vm|vcA|${IU(3)}`, name: 'kr-app-3', vcenterId: 'vcA', reason: '운영 중단 기간', until: Date.now() + 86_400_000 } });
  assert.equal(p.s, 200, p.txt); assert.equal(p.j.config.exclusions.length, 1);
  // 이름 · vCenter 는 화면이 보낸 값이 아니라 인벤토리 값(예외도 이름을 싣는다 — 목록이 내부 id 를 보이지 않게)
  const e = await call('own', 'PUT', '/tools/os-security/settings', { req: { op: 'exception-add', rev: p.j.config.rev, targetId: `vm|vcA|${IU(5)}`, name: 'FAKE', vcenterId: 'vcB', checkId: 'L-SSH-01', reason: '점검 창 대기', until: Date.now() + 86_400_000 } });
  assert.equal(e.s, 200, e.txt);
  assert.deepEqual([e.j.config.exceptions[0].name, e.j.config.exceptions[0].vcenterId], ['kr-app-5', 'vcA']);
  const audit = fs.readFileSync(path.join(config.configDir, 'audit.ndjson'), 'utf8');
  assert.match(audit, /os-security\.settings\.exclude-add/);
});

test('⑥ 도구 키 — 모든 하위 경로가 os-security 로 집행된다', () => {
  // toolGate 는 /tools 아래 경로(앞의 /tools 를 뗀 것)로 판정한다
  for (const p of ['/os-security', '/os-security/checks', '/os-security/check', '/os-security/targets', '/os-security/target', '/os-security/runs', '/os-security/service', '/os-security/settings', '/os-security/run']) {
    assert.equal(toolKeyForPath(p), 'os-security', p);
  }
});

test('⑤ 보안 서비스가 내려가면 503 · 상태 보기는 200 + up:false', async () => {
  await svc.close();
  const r = await call('own', 'GET', '/tools/os-security');
  assert.equal(r.s, 503); assert.equal(r.j.error, 'ossec-unavailable'); assert.equal(r.j.service.up, false);
  assert.equal(r.j.overview, undefined, '수를 0 으로 채우지 않는다');
  assert.ok(Number.isSafeInteger(r.j.lastOkAt), '마지막으로 응답한 시각');
  const s = await call('own', 'GET', '/tools/os-security/service');
  assert.equal(s.s, 200); assert.equal(s.j.up, false);
  assert.equal((await call('own', 'POST', '/tools/os-security/run', {})).s, 503);
  svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn() {} } });
  assert.equal((await call('own', 'GET', '/tools/os-security')).s, 200, '다시 뜨면 이어서');
});

// 2026-12-04 사용자 결정 '격리 단위 하나' — 운영(live)에 격리 단위가 없으면 설치 필요: 연결하지 않고 503 ossec-not-installed ·
// 설치 명령(경로 · 계정)은 관리자 판본에만 · 지금 점검 · 설정은 잠김(서비스가 살아 있어도 말을 걸지 않는다).
test('⑦ 설치 필요(not-installed) — 503 ossec-not-installed · 설치 안내는 관리자만 · 점검 · 설정 잠김', async () => {
  const MODE = OSSEC_MODE;
  const before = (await call('own', 'GET', '/tools/os-security/runs')).j.runs.length;
  MODE._setOssecModeForTest(() => ({ mode: 'not-installed', reason: 'no-unit' }));
  try {
    const r = await call('own', 'GET', '/tools/os-security');
    assert.equal(r.s, 503); assert.equal(r.j.error, 'ossec-not-installed'); assert.equal(r.j.reason, 'no-unit');
    assert.match(r.j.message, /install\.sh 를 root 로/);
    assert.equal(r.j.overview, undefined, '보안 서비스가 살아 있어도 말을 걸지 않는다(결과를 보이지 않는다)');
    assert.equal(r.j.supervisor.mode, 'not-installed');
    assert.ok(r.j.supervisor.install && 'command' in r.j.supervisor.install, '관리자 판본에 설치 안내');
    assert.equal(r.j.detail, true);
    // 조회는 전체 · 쓰기는 일부인 관리자 — 설정 · 지금 점검을 못 하므로 설치 안내도 받지 않는다(반증 3-4 · 5축 D9 재현)
    USERS.wown = { username: 'wown', role: 'admin', scope: { writeVcenters: ['vcA'] } };
    const w = await call('wown', 'GET', '/tools/os-security');
    assert.equal(w.s, 503); assert.equal(w.j.canWrite, false); assert.equal(w.j.supervisor.install, undefined, '쓰기 일부 관리자에게 설치 안내 없음');
    const wsv = await call('wown', 'GET', '/tools/os-security/service');
    assert.equal(wsv.j.supervisor.install, undefined);
    assert.ok((await call('own', 'GET', '/tools/os-security/service')).j.supervisor.install, '전체 범위 관리자는 /service 에서도 받는다');
    // 도구 권한이 없는 viewer 는 설치 필요여도 403(도구 권한이 먼저 — 반증 10회차 X-1)
    assert.equal((await call('v', 'GET', '/tools/os-security')).s, 403);
    for (const u of ['op', 'demo', 'sown']) {
      const x = await call(u, 'GET', '/tools/os-security');
      assert.equal(x.s, 503, u); assert.equal(x.j.error, 'ossec-not-installed', u);
      assert.equal(x.j.supervisor.install, undefined, `${u} — 경로 · 계정 이름(설치 안내)은 관리자 판본만`);
      assert.equal(x.j.supervisor.reason, 'no-unit', u);
    }
    const s = await call('own', 'GET', '/tools/os-security/service');
    assert.equal(s.s, 200); assert.equal(s.j.up, false); assert.equal(s.j.error, 'ossec-not-installed');
    const run = await call('own', 'POST', '/tools/os-security/run', {});
    assert.equal(run.s, 503); assert.equal(run.j.error, 'ossec-not-installed');
    assert.equal((await call('own', 'GET', '/tools/os-security/settings')).s, 503);
    assert.equal((await call('own', 'GET', '/tools/os-security/checks')).s, 503);
    assert.equal(await RUN.ossecTick(Date.now()), null, '주기 점검도 돌지 않는다');
  } finally { MODE._setOssecModeForTest(PIN_CHILD); }
  assert.equal((await call('own', 'GET', '/tools/os-security/runs')).j.runs.length, before, '설치 필요 동안 회차가 생기지 않았다');
});

// 반증 3-5 · 5축 D1/D2 — 회차는 시작 때의 길에 묶인다. 도중에 데이터 원천이 바뀌면(길이 달라지면) 회차를 멈추고, 남은 결과 · 범위 알림 · 끝 기록을
// 새 길(다른 서비스)로 보내지 않는다 — 데모 결과가 운영 보안 DB 로 가거나 진짜 대상이 '범위 밖' 이 되지 않게.
test('⑧ 회차 도중 길이 바뀌면 멈춘다 — 남은 결과 · 범위 알림을 보내지 않고, 끝 기록은 시작한 서비스에만', async () => {
  const MODE = OSSEC_MODE;
  await waitIdle();
  const before = (await call('own', 'GET', '/tools/os-security/runs')).j.runs.length;
  const warns = []; const ow = console.warn; console.warn = (m) => warns.push(String(m));
  let r;
  try {
    r = await RUN.startRun({ trigger: 'manual', actor: 'own' });
    assert.equal(r.ok, true);
    // 첫 결과는 이미 나갔다(시작 순간의 길) — 이제 길을 바꾼다(데모 → 운영 단위)
    MODE._setOssecModeForTest(() => ({ mode: 'systemd', reason: '' }));
    await r.done;
  } finally { console.warn = ow; MODE._setOssecModeForTest(PIN_CHILD); }
  const last = RUN.runnerStatus().last;
  assert.ok(last.done <= 1, `남은 대상을 돌지 않는다(넣은 결과 ${last.done}/40)`);
  assert.ok(warns.some((m) => /데이터 원천이 바뀌어 멈췄습니다/.test(m)), warns.join('\n'));
  assert.equal(warns.filter((m) => /결과를 넣지 못했습니다|점검 범위 알림/.test(m)).length, 0, "대상마다 '받지 않음' 으로 세거나 범위 알림을 보내지 않는다");
  const runs = (await call('own', 'GET', '/tools/os-security/runs')).j.runs;
  assert.equal(runs.length, before + 1, '시작 기록은 남는다(시작 때의 서비스)');
  const mine = runs.find((x) => x.id === r.runId);
  // 끝 기록은 시작한 서비스(여기서는 데모 자식)로 — 보내지 않으면 '끝 기록 없음 · done 0' 으로 남았다(5축 N2)
  assert.ok(mine && mine.finished, '끝 기록이 시작한 서비스에 남는다');
  assert.match(mine.note, /데이터 원천이 바뀌어 회차를 멈췄습니다/);
  assert.equal(mine.done, last.done);
  // 주기 확인이 본 길과 지금의 길이 다르면 시작하지 않는다 · 주기 회차는 묶인 길의 설정이 꺼짐이면 시작하지 않는다(반증 3b-2)
  assert.deepEqual(await RUN.startRun({ trigger: 'schedule', actor: '주기 점검', expectMode: 'systemd' }), { ok: false, reason: 'mode-changed', runId: null });
  const off = await RUN.startRun({ trigger: 'schedule', actor: '주기 점검', expectMode: 'child' });
  assert.deepEqual(off, { ok: false, reason: 'disabled', runId: null }, '주기 꺼짐(기본)이면 주기 회차를 만들지 않는다');
  assert.equal(RUN.runnerStatus().running, null);
});
