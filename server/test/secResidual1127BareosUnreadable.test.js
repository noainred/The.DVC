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
 *  6회차(화면 반증 — 관문 밖 소비처 · 관문 자체):
 *    S6-1(재현): 백업 현황(veeam.js — 관문 밖)이 빈 설정으로 모든 법인을 'Bareos 미설정 · 매핑 없음' 으로 셌다 → readableSettings(못 읽으면 null) · 행 · 합계 · 응답 표지.
 *    S6-2: 그룹 예약 틱이 빈 설정으로 회차를 '놓침' 으로 넘겼다 → 못 읽는 동안 보류(bareosGroups2830 ⑤ 가 고정) · S6-4: 설치 화면 조회를 허용 목록에서 뺐다.
 *    N6-1(재현): 데모 계정 통과가 도구 권한 라우트(현황 · 세부 · 정책 · 풀 — operator 판본)에도 있어 '미설정' 응답이 공용 캐시로 샜다
 *      → 데모 통과는 관리자 전용(requireRole('admin')) 라우트만 · 캐시 열쇠에 못 읽음 비트. N6-2(변이): use · param · all · route 는 등록 때 던진다.
 *    N6-4(재현): 서비스 점검이 폴러를 '비활성(설정에서 꺼짐)' 으로 칠했다 → 켜짐 + 경고. 일일 요약 메일은 만들지 않고 실패로 남긴다.
 *
 *  이 파일은 ① 등록된 라우트 전수를 구조로 대조하고 ② 실제 라우터를 목 모드로 띄워 요청으로 본다(설정 파일을 폴더로 바꿔 읽기 오류 · 깨진 JSON 으로 손상 — 두 갈래)
 *  ③ 설정을 읽는 소비처 전수를 분류해 '빈 설정을 없음으로 읽는' 새 파일을 막는다.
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
const POLL = await import('../src/bareos/poller.js');
const VIEWS = await import('../src/routes/api/bareosViews.js');
const { periodicProvider } = await import('../src/periodic/providers.js');
const DIG = await import('../src/bareos/digest.js');
const { pollerCheck } = await import('../src/health/services.js');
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
  const seen = new Set(); const strict = [];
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
        // 6회차 N6-1: 데모 통과는 관리자 전용(requireRole('admin') 하나) 라우트만 — 도구 권한 라우트는 데모 계정에게 operator 판본(실제 설정으로 계산)이다
        const adminOnly = hs.slice(0, gi).some((h) => h?.gate?.kind === 'role' && Array.isArray(h.gate.arg) && h.gate.arg.length === 1 && h.gate.arg[0] === 'admin');
        assert.equal(hs[gi].gate.demoPass === true, adminOnly, `${key}: 데모 통과(${hs[gi].gate.demoPass === true}) = 관리자 전용(${adminOnly})`);
        if (!adminOnly) strict.push(key);
      }
    }
  }
  for (const k of allow) assert.ok(seen.has(k), `허용 목록 '${k}' 이 실제 라우트에 없다(낡은 항목)`);
  // 6회차 S6-4: 구성원을 글자로 대조한다(개수만 보면 바꿔치기가 지나간다) — 넓힐 때는 이 목록 · 문서(security-api.md 반증 5회차 · 6회차)를 함께 고친다
  assert.deepEqual([...GATE.BAREOS_UNREADABLE_ALLOW].sort(), [
    'GET /tools/bareos-backup', 'GET /tools/bareos-backup/settings', 'PUT /tools/bareos-backup/settings', 'POST /tools/bareos-backup/settings/directors',
    'POST /tools/bareos-backup/groups/:id/cancel', 'POST /tools/bareos-backup/dr/runs/:id/stop',
    'GET /tools/bareos-backup/settings/install/jobs/:id', 'POST /tools/bareos-backup/settings/install/jobs/:id/stop',
  ].sort());
  assert.ok(!allow.has('GET /tools/bareos-backup/settings/install'), 'S6-4: 설치 화면 조회는 설정으로 대상 · Director 를 계산한다 — 허용 목록 밖');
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
  // 6회차 N6-1: 현황 · 세부 · 정책 · 풀(+CSV · 배지)은 엄격 관문 — 데모 계정도 503(캐시를 함께 쓰는 판본)
  for (const k of ['GET /tools/bareos-summary', 'GET /tools/bareos-detail', 'GET /tools/bareos-summary/policy', 'GET /tools/bareos-summary/pools', 'GET /tools/bareos-summary.csv', 'GET /tools/bareos-detail.csv']) {
    assert.ok(strict.includes(k), `${k}: 엄격 관문(데모 통과 없음) — 엄격 목록 ${JSON.stringify(strict)}`);
  }
  // 6회차 N6-2: 관문을 거치지 않고 처리기를 붙이는 길은 등록 때 던진다(원래 api 에 닿지 않는다)
  const touched = [];
  const fake2 = Object.fromEntries(['use', 'param', 'all', 'route', 'get'].map((m) => [m, (...a) => { touched.push(m); return a; }]));
  const g2 = GATE.gatedBareosApi(fake2);
  for (const m of ['use', 'param', 'all', 'route']) assert.throws(() => g2[m]('/tools/bareos-x', () => {}), /받지 않습니다/, `${m} 은 던진다`);
  assert.deepEqual(touched, [], '거절한 등록은 원래 api 에 닿지 않는다');
  // 소스로도: Bareos 라우트 파일 7개는 감싸개의 다섯 메서드로만 등록한다(비라우트 계층 0)
  assert.ok(!api.stack.some((l) => !l.route && /bareos-/.test(String(l.regexp))), '비라우트 계층(use)에 Bareos 경로가 없다');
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
  // 6회차 N6-1(둘째 잠금): 응답 캐시 열쇠에 못 읽음 비트 — 못 읽는 동안 만든 응답이 회복 뒤 관리자 · operator 에게 남지 않게(엄격 관문이 첫째 잠금)
  const views = stripComments(fs.readFileSync(path.join(SRC, 'routes', 'api', 'bareosViews.js'), 'utf8'));
  assert.match(views, /export const setUnreadBit = \(\) => \{ try \{ return settingsLoadError\(\) \? 1 : 0; \} catch \{ return 1; \} \};/);
  assert.match(views, /cacheKey[\s\S]{0,400}\|u\$\{setUnreadBit\(\)\}/, 'bareosViews 캐시 열쇠');
  const pol = stripComments(fs.readFileSync(path.join(SRC, 'routes', 'api', 'bareosPolicy.js'), 'utf8'));
  assert.equal((pol.match(/\|u\$\{setUnreadBit\(\)\}/g) || []).length, 2, 'bareosPolicy 정책 · 풀 열쇠 둘');
  const live = stripComments(fs.readFileSync(path.join(SRC, 'routes', 'api', 'bareosLive.js'), 'utf8'));
  assert.match(live, /extraKey[\s\S]{0,300}\|u\$\{setUnreadBit\(\)\}/, 'bareosLive 열쇠');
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
      assert.equal(VIEWS.setUnreadBit(), 1, '캐시 열쇠 비트 — 못 읽음');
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
      // 데모 계정 — 관리자 전용 라우트는 관문을 지나 가린 판본(데모 Director 만 — 실제 설정의 못 읽음 상태를 받지 않는다 · N5-3)
      for (const p of [`/tools/bareos-backup/vm-candidates?${q}`, `/tools/bareos-backup/groups/tree?${q}`]) {
        const d = await call('GET', p, null, 'demo');
        assert.notEqual(d.st, 503, `데모 계정 ${p}: ${d.txt.slice(0, 200)}`);
        assert.doesNotMatch(d.txt, /설정 파일을 읽지 못해|settings-unreadable/, `데모 계정 ${p}: 못 읽음 상태가 실리지 않는다`);
      }
      // 6회차 N6-1(재현): 도구 권한 라우트는 데모 계정에게 operator 판본(실제 설정으로 계산)이다 — 통과시키면 '미설정' 을 만들어 공용 캐시에 남겼다 → 503
      for (const p of ['/tools/bareos-summary', '/tools/bareos-summary/policy', '/tools/bareos-summary/pools', `/tools/bareos-detail?${q}`]) {
        const d = await call('GET', p, null, 'demo');
        assert.deepEqual([d.st, d.j?.code], [503, 'settings-unreadable'], `데모 계정 ${p}: ${d.txt.slice(0, 200)}`);
      }
      // 6회차 S6-4: 설치 화면 조회도 관문 안(못 읽으면 대상마다 '설치(Director 없음)' 으로 보였다)
      const ins = await call('GET', '/tools/bareos-backup/settings/install');
      assert.deepEqual([ins.st, ins.j?.code], [503, 'settings-unreadable'], ins.txt.slice(0, 200));
      // 6회차 S6-1(재현): 관문 밖 백업 현황 — 빈 설정으로 모든 법인을 '미설정 · 매핑 없음' 으로 세지 않는다
      const bs = await call('GET', '/tools/backup-summary');
      assert.equal(bs.st, 200, bs.txt.slice(0, 200));
      assert.equal(bs.j?.bareosSettingsUnreadable, true, '응답 표지 — 화면 배너');
      assert.equal(bs.j?.directors, null, 'Director 카드는 모름(null — 0개가 아니다)');
      assert.ok((bs.j?.rows || []).length > 0, '시험 전제: 법인 행');
      for (const r of bs.j.rows) {
        assert.ok(!('bMapped' in r) || r.bMapped !== false, `${r.id}: 매핑 없음(false)으로 단정하지 않는다 — ${JSON.stringify({ bMapped: r.bMapped })}`);
        assert.deepEqual([r.bareosUnknown, r.bareosSetUnread, r.bareosDirFail], [true, true, undefined], `${r.id}: Bareos 결과 모름 · 까닭 = 설정 못 읽음(Director 조회 실패 아님)`);
      }
      assert.equal(bs.j.totals?.bareosSetUnreadSites, bs.j.rows.length, '합계 — 설정 못 읽음 법인 수');
      const sch = await call('GET', '/tools/backup-summary/schedule');
      assert.equal(sch.st, 200, sch.txt.slice(0, 200));
      assert.equal(sch.j?.bareosSettingsUnreadable, true, '일정 — Director 회차 모름 표지');
      // 6회차 S6-1: 정기 점검 보고 백업 적재(backup-observe) — 매핑 'unset(미설정)' 이 아니라 모름(null) · 결과 모름
      const obs = await periodicProvider('backup-observe')();
      const ob = (obs?.vcs || []).map((x) => x.bareos).filter(Boolean);
      assert.ok(ob.length > 0, '시험 전제: 관측 법인');
      for (const b of ob) assert.deepEqual([b.mapped, b.state, b.resultsKnown], [null, 'unreadable', false], JSON.stringify({ mapped: b.mapped, state: b.state }));
      // 6회차 N6-4(재현): 서비스 점검의 폴러 행 — '비활성(설정에서 꺼짐)' 이 아니라 켜짐 + 경고
      const ps = POLL.pollerStatus();
      assert.deepEqual([ps.enabled, ps.warn, ps.settingsUnreadable], [true, true, true], JSON.stringify({ enabled: ps.enabled, warn: ps.warn }));
      const pc = pollerCheck({ ...ps, at: Date.now() }, { now: Date.now(), uptimeMs: 60_000 });
      assert.equal(pc.status, 'warn', JSON.stringify(pc));
      assert.match(pc.detail, /설정 파일을 읽지 못해/);
      assert.doesNotMatch(pc.detail, /비활성/);
      // 일일 요약 메일 — 법인 이름 · Director 를 모르면 만들지 않고 실패로 남긴다(빈 설정의 'Director id 법인 · 모두 모름' 메일 금지)
      const dg = await DIG.sendDigestNow({ by: 't' });
      assert.equal(dg.ok, false, JSON.stringify(dg));
      assert.match(dg.reason, /설정 파일을 읽지 못했습니다/);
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
    assert.equal(VIEWS.setUnreadBit(), 0, '캐시 열쇠 비트 — 회복');
    assert.equal(SVC.isDemoActive(), true, '읽을 수 있고 사람 Director 가 없으면 데모');
    assert.equal(SVC.settingsUnreadableError(), null);
    const ok = await call('GET', `/tools/bareos-backup/vm-candidates?vcenterId=${encodeURIComponent(vc)}`);
    assert.equal(ok.st, 200, `되돌린 뒤 관문이 열린다: ${ok.txt.slice(0, 200)}`);
  });
}

/* ── ③ 소비처 전수 분류(6회차 S6-1 — 관문 밖에서 빈 설정을 '없음' 으로 읽는 새 파일을 막는다) ───────────────────────────────── */
test('6회차 S6-1 구조 — Bareos 설정을 읽는 파일 전수: 관문 라우터 · 못 읽음 판정 · readableSettings · 검토한 예외 중 하나(새 소비처는 분류해야 통과)', () => {
  const T = [path.join(SRC, 'bareos', 'settings.js'), path.join(SRC, 'bareos', 'service.js')];
  // 화면 반증 7회차 N7-4(변이 K01 · K02 생존): 예전에는 세 로더 이름의 중괄호 import 만 봐서, 기본 인자로 설정을 읽는 함수(`directorById(id, s = loadSettings())` ·
  //   `siteFor` · `publicSettings()` …)나 `import * as` 로 읽는 새 소비처가 분류에 들지 않았다 → 두 모듈에서 **본문 · 기본 인자에 loadSettings() · effectiveSettings()
  //   호출이 있는 내보낸 함수**를 모두 로더로 본다(손으로 적는 목록이 아니다 — 새 함수도 저절로 든다) · 이름공간 import 는 모든 로더를 쓰는 것으로 본다.
  //   (남은 빈틈 — 타협: 못 읽음 토큰은 파일 단위다. 토큰이 있는 파일에 판정 없는 새 경로를 더하면(K03) 이 시험은 보지 못한다 — 경로 단위 확인은 사람 검토 몫.)
  const loaderNames = new Set(['loadSettings', 'effectiveSettings', 'readableSettings']);
  for (const f of T) {
    const src0 = stripComments(fs.readFileSync(f, 'utf8'));
    const starts = [...src0.matchAll(/export (?:(?:async )?function (\w+)\s*\(|const (\w+)\s*=\s*(?:async\s*)?\()/g)].map((m) => [m[1] || m[2], m.index]);
    starts.forEach(([n, at], i) => { const seg = src0.slice(at, i + 1 < starts.length ? starts[i + 1][1] : src0.length); if (/\b(loadSettings|effectiveSettings)\(\)/.test(seg)) loaderNames.add(n); });
  }
  for (const n of ['directorById', 'siteFor', 'publicSettings', 'jobDirectorId', 'isDemoActive', 'anyDirectorConfigured']) assert.ok(loaderNames.has(n), `시험 전제: 암묵 로더 ${n} 를 알아본다(${[...loaderNames].join(',')})`);
  // 화면 반증 11b(구조 — 회복 세대): settingsRev() 는 읽기 오류 뒤 회복의 세대 올림을 열쇠에 싣으려고 적재를 먼저 하지만 **세대 숫자만** 돌려준다 —
  //   설정 내용(빈 설정)을 내보내지 않으므로 '빈 설정을 없음으로 읽는 소비처' 가 될 수 없다. 그 모양(숫자만)일 때만 로더에서 뺀다(내용을 돌려주게 바뀌면 다시 로더).
  {
    const st = stripComments(fs.readFileSync(path.join(SRC, 'bareos', 'settings.js'), 'utf8'));
    assert.match(st, /export const settingsRev = \(\) => \{ loadSettings\(\); return _rev; \};/, 'settingsRev 는 적재 뒤 세대 숫자만 돌려준다');
    loaderNames.delete('settingsRev');
  }
  const LOADERS = { test: (x) => loaderNames.has(x) };
  const UNREAD = /\b(settingsLoadError|settingsUnreadableError|isSettingsUnreadable|readableSettings)\b/;
  // 검토한 예외 — 파일마다 왜 빈 설정을 '없음' 으로 내보내지 않는지(판독 근거 · 반증 6회차 9번)
  const REVIEWED = {
    'bareos/autoSetup.js': '설정 쓰기(자동 설정) — 관문 라우트(bareosInstall) · 엣지 대행(ctx 로 받은 값)에서만 부른다',
    'bareos/install/targets.js': '설치 대상 — 부르는 곳(install/job.js runPrecheck · startInstall · install/linkTarget.js · install/demo.js)이 모두 관문 라우트(bareosInstall — 6회차 S6-4 로 조회도 관문 안)에서만 닿는다(7회차 N7-5 정정)',
    'bareos/liveStatus.js': '진행 현황 — 관문 라우트(bareosLive)에서만 부른다(veeam.js 는 상수 LIVE_IDLE_MS 만)',
    'bareos/manage/demo.js': '데모 Director 전용(isDemoActive 는 못 읽으면 거짓)',
    'bareos/manage/service.js': '법인별 설정 — 관문 라우트(bareosManage)에서만 부른다',
    'bareos/policy.js': '정책 수집 — 틱은 Director 0개면 먼저 돌아간다(지우기 분기에 닿지 않음) · 요약 함수는 부르는 쪽이 준 설정만 쓴다(veeam.js 는 readableSettings)',
    'bareos/rehearsal.js': '복원 검증 — 틱은 빈 설정이면 돌 Director 가 없다 · 수동 실행은 관문 라우트',
    'publicapi/actionRun.js': '연동 키 승인 — jobDirectorId 는 실행 정의 지문에만 쓴다 · 못 읽는 동안은 bareos/runNow.js runBlock 이 막는다(접수 503 · 승인 안 함 — publicApiWrite 가 고정)',
    'routes/api/portalCheck.js': '포탈 점검 — 관리자 판본은 health.mappedVcenterIds(못 읽음 = null → 모름) · 합성(synth = 데모 계정 || 데모 모드)일 때만 effectiveSettings — 데모 계정은 못 읽어도 빈 매핑(12개 밖 행 \'매핑되지 않았습니다\')인데 읽힐 때도 같은 빈 매핑이라 새 오판은 아니다(7회차 N7-5 정정)',
  };
  const found = new Map();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!p.endsWith('.js')) continue;
      const s = fs.readFileSync(p, 'utf8');
      for (const m of s.matchAll(/import\s*\{([^}]*)\}\s*from\s*'([^']+)'/g)) {
        if (!T.includes(path.resolve(path.dirname(p), m[2]))) continue;
        const names = m[1].split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter((x) => LOADERS.test(x));
        if (names.length) found.set(path.relative(SRC, p).split(path.sep).join('/'), [...(found.get(path.relative(SRC, p).split(path.sep).join('/')) || []), ...names]);
      }
      for (const m of s.matchAll(/import\s*\*\s*as\s+\w+\s+from\s*'([^']+)'/g)) {   // N7-4: 이름공간 import = 모든 로더
        if (!T.includes(path.resolve(path.dirname(p), m[1]))) continue;
        const rel = path.relative(SRC, p).split(path.sep).join('/');
        found.set(rel, [...(found.get(rel) || []), '*']);
      }
    }
  };
  walk(SRC);
  assert.ok(found.size >= 20, `시험 전제: 소비처 ${found.size}개`);
  const unclassified = [];
  for (const [f, names] of found) {
    const src = stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));
    if (f === 'bareos/settings.js' || f === 'bareos/service.js') continue;
    if (/^routes\/api\/bareos\w+\.js$/.test(f) && /export function registerBareos\w+\(/.test(src)) continue;   // 관문 감싸개로 등록(①이 고정)
    if (names.every((n) => n === 'readableSettings')) continue;
    if (UNREAD.test(src)) continue;
    if (REVIEWED[f]) continue;
    unclassified.push(`${f} (${names.join(',')})`);
  }
  assert.deepEqual(unclassified, [], '분류되지 않은 소비처 — 못 읽음을 판정하거나(readableSettings · settingsLoadError) 검토 사유를 REVIEWED 에 적는다');
  for (const f of Object.keys(REVIEWED)) assert.ok(found.has(f), `REVIEWED '${f}' 는 더 이상 설정을 읽지 않는다(낡은 항목)`);
  // 관문 밖 백업 현황(veeam.js)은 readableSettings 만 — effectiveSettings · loadSettings 를 다시 들이면 S6-1 이 돌아온다
  const vs = stripComments(fs.readFileSync(path.join(SRC, 'routes', 'api', 'veeam.js'), 'utf8'));
  // N7-4: veeam.js 가 쓰는 암묵 로더는 설정을 **인자로 넘겨서만** 부른다(빈 설정을 스스로 읽지 않게) — isDemoActive 는 못 읽으면 거짓이라 인자 없이 된다
  assert.deepEqual([...new Set(found.get('routes/api/veeam.js'))].sort(), ['directorById', 'isDemoActive', 'jobDirectorId', 'readableSettings']);
  for (const m of vs.matchAll(/\b(bareosDirectorById|bareosJobDirectorId)\(([^()]*)\)/g)) assert.match(m[2], /,\s*\w+\s*$/, `veeam.js ${m[0]}: 설정을 둘째 인자로 넘긴다`);
  assert.match(stripComments(fs.readFileSync(path.join(SRC, 'bareos', 'service.js'), 'utf8')), /export function isDemoActive\(s = loadSettings\(\)\) \{ return [^}]*!settingsUnreadable\(\)/, 'isDemoActive 는 못 읽으면 거짓(veeam.js 가 인자 없이 불러도 데모로 켜지지 않는다)');
  assert.doesNotMatch(vs, /\b(effectiveSettings|bareosEffectiveSettings)\b/, 'veeam.js 는 effectiveSettings 를 쓰지 않는다');
  // 동적 import 소비처(svcInventory · linkcheck · 중앙 ops)는 못 읽음을 따로 판정한다(반증 6회차 9번 — 판독)
  for (const f of ['routes/api/svcInventory.js', 'linkcheck/settingsLinks.js', 'routes/central/opsRoutes.js']) {
    const s = stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));
    assert.match(s, /settingsLoadError|registryUnreadable|loadError/, `${f}: 동적 import 소비처도 못 읽음 판정`);
  }
});
