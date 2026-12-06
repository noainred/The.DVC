/**
 * secResidual1127BareosUnreadable.test.js — Bareos 설정 '못 읽음' 은 '없음' 이 아니다(보안 잔여 11-27 화면 반증 4 · 5회차).
 *
 *  S4-1(재현): 목 모드에서 Bareos 설정 파일을 못 읽으면(읽기 오류 · 손상) Director 0개로 읽혀 `isDemoActive` 가 참이 됐다 — 대상 등록이 실제 원장에 데모 잡을 썼다.
 *    → 못 읽음은 '0개' 가 아니라 '모름' — 데모로 켜지 않는다(fail-closed).
 *  N4-1 → 5회차 구조 재설계: 4회차는 '설정에 없습니다 · 묶여 있지 않습니다 · 찾을 수 없습니다' 자리를 라우트마다 고쳤고, 5회차에 같은 꼴이 또 나왔다 —
 *    S5-1(재현 · 파괴적): 잡 삭제가 Director 를 끄지 않고 원장에서만 지웠다(200) · 취소가 추적을 지웠다 · S5-2(4회차가 만든 회귀): 그룹 실행이 보내지 않은 VM 을 '실패' 로 셌다 ·
 *    N5-1 통합 현황 '미설정' · N5-2 정책 수집 400 · Director 수정 404 · 재해 복구 실행기 '설정에 없습니다' · N5-3 데모 계정이 실제 설정의 못 읽음(503)을 받았다.
 *    → Bareos 라우트는 모두 관문 감싸개(routes/api/bareosGate.js)로 등록 — 허용 목록 밖은 마지막 처리 함수 앞에서 503(기본 거절 · 데모 계정 제외).
 *
 *  이 파일은 ① 등록된 라우트 전수를 구조로 대조하고 ② 실제 라우터를 목 모드로 띄워 요청으로 본다(설정 파일을 폴더로 바꿔 읽기 오류 · 깨진 JSON 으로 손상 — 두 갈래).
 */
import './_isolateConfig.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'false';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');

const ST = await import('../src/bareos/settings.js');
const SVC = await import('../src/bareos/service.js');
const REG = await import('../src/bareos/registry.js');
const BB = await import('../src/routes/api/bareosBackup.js');
const GATE = await import('../src/routes/api/bareosGate.js');
const GR = await import('../src/bareos/groupRunner.js');
const { store } = await import('../src/store.js');
const { api } = await import('../src/routes/api.js');

const BF = () => path.join(process.env.CONFIG_DIR, 'bareos.json');
const USERS = {
  full: { username: 'full', role: 'admin', scope: null },
  demo: { username: 'thedvcdemp', role: 'admin', scope: null, demoGuest: true },
};
let srv; let base;

before(async () => {
  await store.refresh?.().catch?.(() => {});
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = USERS[req.headers['x-u']] || null; next(); });
  app.use('/api', api);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(() => srv?.close());

const call = async (method, p, body, who = 'full') => {
  const r = await fetch(`${base}${p}`, { method, headers: { 'x-u': who, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const txt = await r.text();
  let j = null; try { j = JSON.parse(txt); } catch { /* 본문이 JSON 이 아닐 수 있다(CSV) */ }
  return { st: r.status, j, txt };
};

/** 설정 파일을 못 읽는 상태를 만든다 — kind 'read'(폴더 — 읽기 오류) · 'corrupt'(깨진 JSON — 손상 보존). 되돌리는 함수를 돌려준다. */
function breakSettings(kind) {
  const f = BF();
  try { fs.rmSync(f, { recursive: true, force: true }); } catch { /* 없음 */ }
  if (kind === 'read') fs.mkdirSync(f); else fs.writeFileSync(f, '{"directors": [ 깨진');
  ST._resetForTest();
  return () => {
    fs.rmSync(f, { recursive: true, force: true });
    for (const x of fs.readdirSync(process.env.CONFIG_DIR)) if (x.startsWith('bareos.json.corrupt')) fs.rmSync(path.join(process.env.CONFIG_DIR, x), { force: true });
    ST._resetForTest();
  };
}

function firstVm() {
  const snap = store.get();
  const vm = (snap?.vms || []).find((v) => v && !v.template && v.vcDcPath && v.folderPath) || (snap?.vms || [])[0];
  assert.ok(vm, '시험 전제: 목 인벤토리에 VM 이 있다');
  return vm;
}

/* ── ① 구조: 등록된 Bareos 라우트 전수 ─────────────────────────────────────────────────────────────────────── */
test('5회차 구조 — 등록된 Bareos 라우트 전부: 허용 목록 밖이면 관문이 마지막 처리 함수 바로 앞(앞 미들웨어 뒤) · 허용 목록은 실제 라우트와 1:1 · api.js 는 감싸개로만 등록', () => {
  const routes = api.stack.filter((l) => l.route && /^\/tools\/bareos-/.test(l.route.path));
  assert.ok(routes.length >= 80, `Bareos 라우트 ${routes.length}개(시험 전제 — 7개 파일)`);
  const allow = new Set(GATE.BAREOS_UNREADABLE_ALLOW);
  const seen = new Set();
  for (const l of routes) {
    for (const m of Object.keys(l.route.methods)) {
      const key = `${m.toUpperCase()} ${l.route.path}`;
      seen.add(key);
      // 라우터가 처리 함수를 감싸므로(util/asyncRoute.js) 함수 동일성이 아니라 게이트 태그로 알아본다
      const hs = l.route.stack.filter((x) => x.method === m || !x.method).map((x) => x.handle);
      const isGate = (h) => h?.gate?.kind === 'bareosSettings';
      const gi = hs.findIndex(isGate);
      if (allow.has(key)) assert.equal(gi, -1, `${key}: 허용 목록 — 관문 없음`);
      else {
        assert.notEqual(gi, -1, `${key}: 관문이 없다(기본 거절이 빠졌다)`);
        assert.equal(gi, hs.length - 2, `${key}: 관문은 마지막 처리 함수 바로 앞(권한 · 관리자 전용 미들웨어 뒤)`);
        assert.equal(hs.filter(isGate).length, 1, `${key}: 관문 하나`);
        // 503 이 권한 판정을 앞지르지 않는다 — 관문 앞에 역할 · 기능 권한 게이트가 있다(operator · viewer 는 여전히 403 먼저)
        assert.ok(hs.slice(0, gi).some((h) => ['role', 'perm'].includes(h?.gate?.kind)), `${key}: 관문 앞에 역할 · 권한 게이트`);
      }
    }
  }
  for (const k of allow) assert.ok(seen.has(k), `허용 목록 '${k}' 이 실제 라우트에 없다(낡은 항목)`);
  assert.equal(GATE.BAREOS_UNREADABLE_ALLOW.length, 9, '허용 목록을 넓히면 이 시험 · 문서(security-api.md 반증 5회차)를 함께 고친다');
  const apiSrc = stripComments(fs.readFileSync(path.join(SRC, 'routes', 'api.js'), 'utf8'));
  const calls = [...apiSrc.matchAll(/registerBareos(\w+)\((\w+)\)/g)];
  assert.equal(calls.length, 7, 'Bareos 등록 7개');
  for (const c of calls) assert.equal(c[2], 'bareosApi', `registerBareos${c[1]} 은 감싸개(bareosApi)로 등록`);
  assert.match(apiSrc, /const bareosApi = gatedBareosApi\(api\);/);
  // 감싸개는 글자 경로 · Bareos 접두 · 마지막 함수만 받는다(등록 때 던진다 — 관문 대상 판정이 등록 글자로 이뤄진다)
  const fake = { get: () => 'ok' };
  const g = GATE.gatedBareosApi(fake);
  assert.throws(() => g.get(/\/tools\/bareos-x/, () => {}), /글자/);
  assert.throws(() => g.get('/tools/other', () => {}), /bareos-/);
  assert.throws(() => g.get('/tools/bareos-x', [() => {}]), /마지막 처리 함수/);
});

test('5회차 S5-2 · N5-2 소스 — 그룹 실행기는 settings-unreadable 을 보내지 않음으로 · 재해 복구 실행기는 점검(✕ 설정에 없음) 전에 못 읽음으로 멈춘다 · 4회차 라우트 판정 사본은 걷어 냈다', () => {
  assert.equal(GR.chunkErrorState({ code: 'settings-unreadable' }), 'notsent', '보내지 않았다(실패가 아니다)');
  assert.equal(GR.chunkErrorState({ code: 'not-configured' }), 'notsent');
  const dr = stripComments(fs.readFileSync(path.join(SRC, 'bareos', 'drRunner.js'), 'utf8'));
  const iU = dr.indexOf('settingsUnreadableError()'); const iG = dr.indexOf('drGateBlock({');
  assert.ok(iU > 0 && iG > iU, '재해 복구 걸음: 못 읽음 확인이 점검(drGateBlock)보다 먼저');
  assert.match(dr.slice(iU, iU + 200), /state: 'paused'/, '못 읽음이면 멈춤(보내지 않음)');
  for (const f of ['bareosBackup.js', 'bareosGroups.js', 'bareosPolicy.js', 'bareosManage.js']) {
    const s = stripComments(fs.readFileSync(path.join(SRC, 'routes', 'api', f), 'utf8'));
    assert.doesNotMatch(s, /sendIfSettingsUnreadable|noDirectorReply|sendNoDirector/, `${f}: 라우트 판정 사본 없음(관문 하나)`);
  }
  const svc = stripComments(fs.readFileSync(path.join(SRC, 'bareos', 'service.js'), 'utf8'));
  assert.match(svc, /export function isDemoActive\(s = loadSettings\(\)\) \{ return !_factory && isMockMode\(\) && !settingsUnreadable\(\) && /);
  assert.match(svc, /if \(!dir\) throw settingsUnreadableError\(\) \|\| fail\('not-configured'/);
});

/* ── ② 실제 라우터 ─────────────────────────────────────────────────────────────────────────────────────── */
for (const kind of ['read', 'corrupt']) {
  test(`S4-1 · 5회차 (${kind === 'read' ? '읽기 오류' : '손상'}) — 데모로 켜지지 않고 · 관문 밖 라우트는 503(원장 보존 · 삭제 · 취소 포함) · 허용 목록은 안내와 함께 열림 · operator 는 403 먼저 · 데모 계정은 가린 판본`, async () => {
    const vm = firstVm();
    const vc = String(vm.vcenterId);
    // 사람 Director 의 잡 하나(읽을 수 있을 때 원장에 둔다 — 못 읽는 동안 삭제 · 취소가 원장에서만 지우면 안 된다)
    const human = REG.addJob({ vcenterId: vc, vmId: `${vc}:s5-${kind}`, vmName: `s5-${kind}`, dc: 'DC', folder: '/', directorId: 'dir_h', bareosJob: `pv-s5-${kind}`, client: 'c', storage: 's', pool: 'p', createdBy: 't' });
    REG.markPending(human.id, { jobid: 42, level: 'Full', by: 't' });
    const restore = breakSettings(kind);
    try {
      assert.ok(ST.settingsLoadError(), '시험 전제: 설정 읽기 오류');
      assert.equal(SVC.isDemoActive(), false, '못 읽음은 Director 0개가 아니다 — 데모로 켜지 않는다');
      assert.equal(SVC.isDemoActive(ST.loadSettings()), false, '설정 값을 넘겨도 같은 판정');
      const ue = SVC.settingsUnreadableError();
      assert.equal(ue?.code, 'settings-unreadable');
      assert.doesNotMatch(ue.message, /깨진|directors/, '파일 원문 조각을 싣지 않는다');
      const el = SVC.eligibility(vm, ST.loadSettings());
      assert.deepEqual([el.ok, el.code], [false, 'settings-unreadable'], `등록 가능 판정: ${JSON.stringify(el)}`);
      await assert.rejects(SVC.onDirector('dir_x', 'jobNames', {}), (e) => e?.code === 'settings-unreadable', 'Director 세션: 설정에 없음(not-configured)이 아니라 모름');
      assert.equal(BB.orphanOf(REG.getJob(human.id)), false, 'S5-1: 못 읽음은 \'Director 가 설정에 없음(원장에서만 정리)\' 이 아니다 — 두 번째 잠금');
      // 쓰기 — 원장 보존
      const before = REG.listJobs().length;
      for (const [m, p, b] of [['POST', '/tools/bareos-backup/jobs', { vcenterId: vc, vmId: String(vm.id) }], ['POST', '/tools/bareos-backup/jobs/bulk', { vcenterId: vc, vmIds: [String(vm.id)] }],
        ['DELETE', `/tools/bareos-backup/jobs/${human.id}`, null], ['POST', `/tools/bareos-backup/jobs/${human.id}/cancel`, {}], ['PATCH', `/tools/bareos-backup/jobs/${human.id}`, { enabled: false }]]) {
        const r = await call(m, p, b);
        assert.deepEqual([r.st, r.j?.code], [503, 'settings-unreadable'], `${m} ${p}: ${r.txt.slice(0, 300)}`);
      }
      assert.equal(REG.listJobs().length, before, '원장 대상 수 그대로(등록 · 삭제 없음)');
      assert.ok(!REG.listJobs().some((j) => j.demo), 'S4-1: 데모 잡이 원장에 없다');
      const h = REG.getJob(human.id);
      assert.ok(h && h.enabled === true && h.pending?.jobid === 42, `S5-1: 사람 잡 · 추적이 그대로 — ${JSON.stringify(h && { enabled: h.enabled, pending: h.pending })}`);
      // 조회 · 실행 — 매핑 · Director 유무로 답하던 곳(4회차 N4-1 · 5회차 N5-1 · N5-2)
      const q = `vcenterId=${encodeURIComponent(vc)}`;
      for (const [m, p, b] of [['GET', `/tools/bareos-backup/vm-candidates?${q}`], ['GET', `/tools/bareos-backup/dr/check?${q}`], ['GET', `/tools/bareos-backup/groups/tree?${q}`],
        ['GET', `/tools/bareos-backup/groups/options?${q}`], ['GET', '/tools/bareos-backup/policy/volumes?directorId=dir_x&pool=Full'], ['GET', '/tools/bareos-backup/settings/corp/dir_x/config'],
        ['GET', '/tools/bareos-backup/settings/corp'], ['GET', '/tools/bareos-summary'], ['GET', `/tools/bareos-detail?${q}`], ['GET', '/tools/bareos-summary.csv'], ['GET', '/tools/bareos-backup/live'],
        ['GET', `/tools/bareos-backup/jobs/${human.id}/history`], ['GET', '/tools/bareos-backup/health'],
        ['POST', '/tools/bareos-backup/health/run', {}], ['POST', '/tools/bareos-backup/health/run', { vcenterId: vc }], ['POST', '/tools/bareos-backup/rehearsal/run', { directorId: 'dir_x' }],
        ['POST', '/tools/bareos-backup/settings/directors/dir_x/test', {}], ['PUT', '/tools/bareos-backup/settings/directors/dir_x', { name: 'x' }], ['DELETE', '/tools/bareos-backup/settings/directors/dir_x'],
        ['POST', '/tools/bareos-backup/policy/collect', {}], ['POST', '/tools/bareos-backup/groups/g-none/run', {}],
        ['POST', '/tools/bareos-backup/groups', { vcenterId: vc, name: 'g1', vmIds: [String(vm.id)], schedule: { enabled: false, days: [], time: '01:00', level: 'Full' } }]]) {
        const r = await call(m, p, b);
        assert.deepEqual([r.st, r.j?.code], [503, 'settings-unreadable'], `${m} ${p}: ${r.txt.slice(0, 300)}`);
        assert.doesNotMatch(r.txt, /묶여 있지 않습니다|설정에 없습니다|찾을 수 없습니다|먼저 묶으세요|미설정/, `${p}: 모름을 '없음' 으로 단정하지 않는다`);
      }
      // 허용 목록 — 설정을 고치는 길과 그 안내는 열려 있다
      const main = await call('GET', '/tools/bareos-backup');
      assert.equal(main.st, 200, main.txt.slice(0, 200));
      assert.ok(main.j?.settingsLoadError, '목록 화면은 못 읽음 안내(배너)를 싣는다');
      const set = await call('GET', '/tools/bareos-backup/settings');
      assert.equal(set.st, 200, set.txt.slice(0, 200));
      assert.ok(set.j?.loadError, '설정 화면은 못 읽음 안내를 싣는다');
      // (권한 검사가 관문보다 먼저라는 것은 구조 시험이 고정한다 — 이 파일은 인증을 끈 구성이라 역할 게이트가 모두 통과한다)
      // 데모 계정은 관문을 지나 가린 판본 — 실제 설정의 못 읽음 상태를 받지 않는다(N5-3)
      for (const p of [`/tools/bareos-backup/vm-candidates?${q}`, '/tools/bareos-summary', `/tools/bareos-backup/groups/tree?${q}`]) {
        const d = await call('GET', p, null, 'demo');
        assert.notEqual(d.st, 503, `데모 계정 ${p}: ${d.txt.slice(0, 200)}`);
        assert.doesNotMatch(d.txt, /설정 파일을 읽지 못해|settings-unreadable/, `데모 계정 ${p}: 못 읽음 상태가 실리지 않는다`);
      }
      // 포탈 점검 field — 관리자는 모름(S3-1 과 같은 결과 · 이제 목 모드에서도)
      const f = await call('GET', '/tools/portal-check/field');
      assert.equal(f.st, 200, f.txt.slice(0, 200));
      const cells = (f.j?.rows || []).map((r) => r.cells?.['bareos-dir']?.state);
      assert.ok(cells.length > 0 && cells.every((s) => s === 'unknown'), `field Bareos 칸: ${JSON.stringify(cells)}`);
    } finally {
      restore();
      REG.deleteJob(human.id);
    }
    // 되돌리면 순수 데모 모드(사람 Director 0개 · 목 모드)로 돌아온다 — 데모를 영영 끄지 않는다 · 관문도 열린다
    assert.equal(ST.settingsLoadError(), null);
    assert.equal(SVC.isDemoActive(), true, '읽을 수 있고 사람 Director 가 없으면 데모');
    assert.equal(SVC.settingsUnreadableError(), null);
    const ok = await call('GET', `/tools/bareos-backup/vm-candidates?vcenterId=${encodeURIComponent(vc)}`);
    assert.equal(ok.st, 200, `되돌린 뒤 관문이 열린다: ${ok.txt.slice(0, 200)}`);
  });
}
