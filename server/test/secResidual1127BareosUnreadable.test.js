/**
 * secResidual1127BareosUnreadable.test.js — 화면 반증 4회차 S4-1 · N4-1(보안 잔여 11-27 후속).
 *
 *  S4-1(재현): 목 모드에서 Bareos 설정 파일을 못 읽으면(읽기 오류 · 손상) Director 0개로 읽혀 `isDemoActive` 가 참이 됐다 — 사람 Director 를 매핑한
 *    목 설치에서 대상 등록이 **실제 원장에 데모 잡을 썼고**(201 · 설정을 되돌려도 남는다) /health/run 이 503 대신 합성 결과를 냈다.
 *    → 못 읽음은 '0개' 가 아니라 '모름' — 데모로 켜지 않는다(fail-closed).
 *  N4-1(재현): 설정을 못 읽었는데 '묶여 있지 않습니다 · 설정에 없습니다 · Director 를 찾을 수 없습니다'(400 · 409 · 404 · mapped:false)로 단정했다
 *    (등록 후보 · 재해 복구 점검 · 그룹 트리 · 대상 등록 · 그룹 · 정책 · Director 단위 라우트 · Director 세션). → 판정 하나(service.settingsUnreadableError)로 503.
 *
 *  이 파일은 실제 라우터(routes/api.js)를 목 모드로 띄워 요청으로 본다(설정 파일을 폴더로 바꿔 읽기 오류 · 깨진 JSON 으로 손상 — 두 갈래).
 */
import './_isolateConfig.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'false';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');

const ST = await import('../src/bareos/settings.js');
const SVC = await import('../src/bareos/service.js');
const REG = await import('../src/bareos/registry.js');
const BB = await import('../src/routes/api/bareosBackup.js');
const { store } = await import('../src/store.js');

const BF = () => path.join(process.env.CONFIG_DIR, 'bareos.json');
const USERS = { full: { username: 'full', role: 'admin', scope: null } };
let srv; let base;

before(async () => {
  await store.refresh?.().catch?.(() => {});
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = USERS[req.headers['x-u']] || null; next(); });
  app.use('/api', api);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(() => srv?.close());

const call = async (method, p, body) => {
  const r = await fetch(`${base}${p}`, { method, headers: { 'x-u': 'full', 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const txt = await r.text();
  let j = null; try { j = JSON.parse(txt); } catch { /* 본문이 JSON 이 아닐 수 있다 */ }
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

for (const kind of ['read', 'corrupt']) {
  test(`S4-1 · N4-1 (${kind === 'read' ? '읽기 오류' : '손상'}) — 데모로 켜지지 않고, 매핑 · Director 유무로 답하는 곳은 503 settings-unreadable · 원장에 쓰지 않는다`, async () => {
    const restore = breakSettings(kind);
    try {
      assert.ok(ST.settingsLoadError(), '시험 전제: 설정 읽기 오류');
      // S4-1 — 목 모드라도 못 읽으면 데모가 아니다
      assert.equal(SVC.isDemoActive(), false, '못 읽음은 Director 0개가 아니다 — 데모로 켜지 않는다');
      assert.equal(SVC.isDemoActive(ST.loadSettings()), false, '설정 값을 넘겨도 같은 판정');
      const ue = SVC.settingsUnreadableError();
      assert.equal(ue?.code, 'settings-unreadable');
      assert.doesNotMatch(ue.message, /깨진|directors/, '파일 원문 조각을 싣지 않는다');
      const vm = firstVm();
      const vc = String(vm.vcenterId);
      // 판정 함수들
      const el = SVC.eligibility(vm, ST.loadSettings());
      assert.deepEqual([el.ok, el.code], [false, 'settings-unreadable'], `등록 가능 판정: ${JSON.stringify(el)}`);
      assert.deepEqual(BB.noDirectorReply('설정에 없음').status, 503);
      await assert.rejects(SVC.onDirector('dir_x', 'jobNames', {}), (e) => e?.code === 'settings-unreadable', 'Director 세션: 설정에 없음(not-configured)이 아니라 모름');
      // 라우트
      const before = REG.listJobs().length;
      const post = await call('POST', '/tools/bareos-backup/jobs', { vcenterId: vc, vmId: String(vm.id) });
      assert.deepEqual([post.st, post.j?.code], [503, 'settings-unreadable'], `대상 등록: ${post.txt.slice(0, 300)}`);
      const bulk = await call('POST', '/tools/bareos-backup/jobs/bulk', { vcenterId: vc, vmIds: [String(vm.id)] });
      assert.deepEqual([bulk.st, bulk.j?.code], [503, 'settings-unreadable'], `일괄 등록: ${bulk.txt.slice(0, 300)}`);
      assert.equal(REG.listJobs().length, before, 'S4-1: 원장에 (데모) 잡을 쓰지 않는다');
      assert.ok(!REG.listJobs().some((j) => j.demo), '데모 잡이 원장에 없다');
      const q = `vcenterId=${encodeURIComponent(vc)}`;
      for (const p of [`/tools/bareos-backup/vm-candidates?${q}`, `/tools/bareos-backup/dr/check?${q}`, `/tools/bareos-backup/groups/tree?${q}`, `/tools/bareos-backup/groups/options?${q}`,
        '/tools/bareos-backup/policy/volumes?directorId=dir_x&pool=Full', '/tools/bareos-backup/settings/corp/dir_x/config']) {
        const r = await call('GET', p);
        assert.deepEqual([r.st, r.j?.code], [503, 'settings-unreadable'], `${p}: ${r.txt.slice(0, 300)}`);
        assert.doesNotMatch(r.txt, /묶여 있지 않습니다|설정에 없습니다|찾을 수 없습니다|먼저 묶으세요/, `${p}: 모름을 '없음' 으로 단정하지 않는다`);
      }
      for (const [p, b] of [['/tools/bareos-backup/health/run', {}], ['/tools/bareos-backup/health/run', { vcenterId: vc }], ['/tools/bareos-backup/rehearsal/run', { directorId: 'dir_x' }],
        ['/tools/bareos-backup/settings/directors/dir_x/test', {}], ['/tools/bareos-backup/groups', { vcenterId: vc, name: 'g1', vmIds: [String(vm.id)], schedule: { enabled: false, days: [], time: '01:00', level: 'Full' } }]]) {
        const r = await call('POST', p, b);
        assert.deepEqual([r.st, r.j?.code], [503, 'settings-unreadable'], `${p} ${JSON.stringify(b)}: ${r.txt.slice(0, 300)}`);
      }
      // 포탈 점검 field — 관리자는 모름(S3-1 과 같은 결과 · 이제 목 모드에서도)
      const f = await call('GET', '/tools/portal-check/field');
      assert.equal(f.st, 200, f.txt.slice(0, 200));
      const cells = (f.j?.rows || []).map((r) => r.cells?.['bareos-dir']?.state);
      assert.ok(cells.length > 0 && cells.every((s) => s === 'unknown'), `field Bareos 칸: ${JSON.stringify(cells)}`);
    } finally { restore(); }
    // 되돌리면 순수 데모 모드(사람 Director 0개 · 목 모드)로 돌아온다 — 데모를 영영 끄지 않는다
    assert.equal(ST.settingsLoadError(), null);
    assert.equal(SVC.isDemoActive(), true, '읽을 수 있고 사람 Director 가 없으면 데모');
    assert.equal(SVC.settingsUnreadableError(), null);
    assert.deepEqual(BB.noDirectorReply('설정에 없음'), { status: 409, code: 'not-configured', reason: '설정에 없음' }, '읽었으면 예전 그대로 409');
  });
}

test('N4-1 소스 — 라우트의 \'설정에 없음\' 409 는 모두 noDirectorReply 를 거치고, Director 단위 404 · \'묶여 있지 않습니다\' 409 앞에는 못 읽음 판정이 있다', () => {
  const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');
  const bb = read('routes/api/bareosBackup.js');
  assert.doesNotMatch(bb, /status\(409\)\.json\(\{ ok: false, code: 'not-configured', reason: '[^']*설정에 없습니다/, 'bareosBackup: 설정에 없음 409 를 직접 내지 않는다');
  assert.doesNotMatch(bb, /status: 409, code: 'not-configured', reason: '[^']*설정에 없습니다/, 'bareosBackup: 판정 객체도');
  assert.ok((bb.match(/sendNoDirector\(res, '|noDirectorReply\('/g) || []).length >= 4, '설정에 없음 자리 4곳 이상이 판정을 거친다');
  for (const f of ['routes/api/bareosBackup.js', 'routes/api/bareosGroups.js', 'routes/api/bareosPolicy.js', 'routes/api/bareosManage.js']) {
    const s = read(f);
    for (const m of s.matchAll(/res\.status\((404|409)\)\.json\(\{ ok: false, reason: '(Director 를 찾을 수 없습니다\.|그 Director 를 찾을 수 없습니다\.|이 vCenter 가 어느 법인 Director 에도 묶여 있지 않습니다[^']*)' \}\)/g)) {
      const head = s.slice(Math.max(0, m.index - 260), m.index);
      assert.match(head, /sendIfSettingsUnreadable\(res\)|settingsUnreadableError\(\)/, `${f}: '${m[2].slice(0, 30)}' 앞에 못 읽음 판정`);
    }
  }
  // 판정은 하나 — 라우트가 settingsLoadError 로 '설정에 없음' 을 따로 가르지 않는다(1690 · 1700 의 /health/run 은 원래 있던 503)
  const svc = read('bareos/service.js');
  assert.match(svc, /export function isDemoActive\(s = loadSettings\(\)\) \{ return !_factory && isMockMode\(\) && !settingsUnreadable\(\) && /);
  assert.match(svc, /if \(!dir\) throw settingsUnreadableError\(\) \|\| fail\('not-configured'/);
});
