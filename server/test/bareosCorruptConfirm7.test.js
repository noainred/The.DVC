/**
 * bareosCorruptConfirm7.test.js — 손상된 Bareos 설정 위의 저장은 명시 확정일 때만(보안 잔여 11-27 화면 반증 7회차 S7-1).
 *
 *  S7-1(재현): 설정 파일(bareos.json)이 손상(깨진 JSON — 보존본으로 옮김)이면 loadSettings 는 빈 설정을 준다. 허용 목록 화면이 '등록한 Director 가 없습니다 —
 *    + Director 추가' 를 보였고 그 추가 한 번(POST settings/directors 201)이 빈 설정 위에 새 파일을 써 오류 표지를 지웠다 → 관문(bareosGate) · orphanOf 잠금이 풀리고
 *    원장의 기존 대상이 모두 '모르는 Director' 를 가리키는 고아가 됐다(그 대상 삭제는 Director 를 끄지 않고 원장에서만 지운다). 공통 기본값 저장(PUT settings)도 같다.
 *    → 손상 중 저장은 `resetCorrupt:true`(사람이 '빈 설정에서 새로 시작' 을 확정)일 때만 — 아니면 409 settings-corrupt-confirm + 고아가 될 원장 대상 수.
 *      내부 호출(설치 작업 · 자동 설정)은 확정을 넘기지 않는다. 읽기 오류는 확정해도 덮지 않는다(원본이 제자리 — assertWritable).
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
const REG = await import('../src/bareos/registry.js');
const BB = await import('../src/routes/api/bareosBackup.js');
const { store } = await import('../src/store.js');
const { api } = await import('../src/routes/api.js');

const BF = () => path.join(process.env.CONFIG_DIR, 'bareos.json');
const USERS = { full: { username: 'full', role: 'admin', scope: null } };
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
  let j = null; try { j = JSON.parse(txt); } catch { /* JSON 이 아닐 수 있다 */ }
  return { st: r.status, j, txt };
};

const corruptCopies = () => fs.readdirSync(process.env.CONFIG_DIR).filter((x) => x.startsWith('bareos.json.corrupt'));
function clean() {
  fs.rmSync(BF(), { recursive: true, force: true });
  for (const x of corruptCopies()) fs.rmSync(path.join(process.env.CONFIG_DIR, x), { force: true });
  ST._resetForTest();
}
/** kind 'corrupt'(깨진 JSON — 보존본으로 옮김) · 'read'(폴더 — 읽기 오류) · 'ok'(정상 설정 — Director 하나). */
function setState(kind) {
  clean();
  if (kind === 'corrupt') fs.writeFileSync(BF(), '{"directors": [ 깨진');
  else if (kind === 'read') fs.mkdirSync(BF());
  else if (kind === 'ok') fs.writeFileSync(BF(), JSON.stringify({ version: 2, directors: [{ id: 'dir_ok', name: '정상', host: '10.0.0.9', port: 9101, consoleName: 'c' }], defaults: {}, sites: [] }));
  ST._resetForTest();
}

test('S7-1 모듈 — 손상: 확정 없는 추가 · 저장은 409(파일 안 씀 · 표지 유지) / 확정하면 새로 시작(표지 해제) · 읽기 오류는 확정해도 거절 · 정상은 확정 없이 그대로', () => {
  try {
    // ── 손상 ──
    setState('corrupt');
    assert.ok(ST.settingsLoadError(), '시험 전제: 손상 표지');
    assert.equal(ST.settingsLoadError().readError, undefined, '시험 전제: 읽기 오류가 아니라 손상');
    assert.equal(corruptCopies().length, 1, '시험 전제: 원본은 보존본으로 옮겨졌다');
    assert.equal(fs.existsSync(BF()), false, '시험 전제: bareos.json 은 없다(보존본만)');
    const isConfirm = (e) => e?.code === ST.CORRUPT_CONFIRM_CODE && e?.code === 'settings-corrupt-confirm' && e?.status === 409 && e?.corrupt === true;
    assert.throws(() => ST.addDirector({ name: 'x', host: '10.0.0.1', port: 9101 }), isConfirm, 'Director 추가 — 확정 없음');
    assert.throws(() => ST.addDirector({ name: 'x', host: '10.0.0.1', port: 9101 }, { resetCorrupt: 'true' }), isConfirm, '확정은 불리언 true 만');
    assert.throws(() => ST.saveSettings({ defaults: { level: 'Full' } }), isConfirm, '공통 기본값 저장 — 확정 없음');
    assert.equal(fs.existsSync(BF()), false, '거절한 저장은 파일을 쓰지 않는다');
    assert.ok(ST.settingsLoadError(), '거절한 저장은 표지를 지우지 않는다(관문 · orphanOf 잠금 유지)');
    // 재시작 뒤(보존본만 남음)도 같다 — 확정 없이는 풀리지 않는다
    ST._resetForTest();
    assert.ok(ST.settingsLoadError(), '재시작 뒤: 보존본만 남은 상태도 못 읽음');
    assert.throws(() => ST.addDirector({ name: 'x', host: '10.0.0.1', port: 9101 }), isConfirm, '재시작 뒤 — 확정 없음');
    // 확정 → 새로 시작
    const r = ST.addDirector({ name: '새 법인', host: '10.0.0.1', port: 9101 }, { resetCorrupt: true });
    assert.equal(r.director.name, '새 법인');
    assert.equal(ST.settingsLoadError(), null, '확정 저장은 표지를 지운다');
    assert.ok(fs.existsSync(BF()), '확정 저장은 새 파일을 쓴다');
    assert.equal(corruptCopies().length, 1, '보존본은 그대로 둔다(되돌릴 길)');
    // 그 뒤의 저장은 확정 없이 된다(정상 상태)
    const s2 = ST.saveSettings({ defaults: { level: 'Full' } });
    assert.equal(s2.settings.directors.length, 1);

    // 공통 기본값 저장으로 확정해도 같다
    setState('corrupt');
    assert.ok(ST.settingsLoadError());
    ST.saveSettings({ defaults: { level: 'Full' } }, { resetCorrupt: true });
    assert.equal(ST.settingsLoadError(), null, '저장 확정도 표지를 지운다');

    // ── 읽기 오류 — 확정해도 덮지 않는다 ──
    setState('read');
    assert.equal(ST.settingsLoadError()?.readError, true, '시험 전제: 읽기 오류');
    assert.throws(() => ST.addDirector({ name: 'x', host: '10.0.0.1', port: 9101 }, { resetCorrupt: true }), (e) => e?.code !== 'settings-corrupt-confirm' && /읽지 못한|읽기 오류/.test(String(e?.message)), '읽기 오류는 확정과 무관하게 거절(assertWritable)');
    assert.equal(fs.statSync(BF()).isDirectory(), true, '원본(여기서는 폴더)을 덮지 않았다');

    // ── 정상 — 확정 없이 그대로 ──
    setState('ok');
    assert.equal(ST.settingsLoadError(), null);
    const a = ST.addDirector({ name: '둘째', host: '10.0.0.2', port: 9101 });
    assert.equal(a.director.name, '둘째', '정상 상태의 추가는 확정을 묻지 않는다');
  } finally { clean(); }
});

test('S7-1 라우트 — 손상: POST settings/directors · PUT settings 는 409(code · corrupt · 고아가 될 원장 대상 수) · resetCorrupt:true 면 201/200 + 감사 문구 · 원장 대상은 그대로', async () => {
  const vm = (store.get()?.vms || [])[0];
  assert.ok(vm, '시험 전제: 목 인벤토리 VM');
  const vc = String(vm.vcenterId);
  setState('ok');
  const jobs = [
    REG.addJob({ vcenterId: vc, vmId: `${vc}:s7-a`, vmName: 's7-a', dc: 'DC', folder: '/', directorId: 'dir_ok', bareosJob: 'pv-s7-a', client: 'c', storage: 's', pool: 'p', createdBy: 't' }),
    REG.addJob({ vcenterId: vc, vmId: `${vc}:s7-b`, vmName: 's7-b', dc: 'DC', folder: '/', directorId: 'dir_ok', bareosJob: 'pv-s7-b', client: 'c', storage: 's', pool: 'p', createdBy: 't' }),
  ];
  // 8회차 N8-3(변이 P06 생존): 데모 잡은 고아 수에서 뺀다 — 시드에 데모 잡이 없으면 빼기를 지워도 녹색이었다
  jobs.push(REG.addJob({ vcenterId: vc, vmId: `${vc}:s7-demo`, vmName: 's7-demo', dc: 'DC', folder: '/', directorId: 'dir_ok', bareosJob: 'pv-s7-demo', client: 'c', storage: 's', pool: 'p', createdBy: 't', demo: true }));
  assert.ok(REG.listJobs().some((j) => j.demo), '시험 전제: 원장에 데모 잡');
  const nonDemo = REG.listJobs().filter((j) => !j.demo).length;
  assert.ok(nonDemo < REG.listJobs().length, '시험 전제: 데모 잡을 빼면 수가 다르다');
  try {
    setState('corrupt');
    assert.ok(ST.settingsLoadError(), '시험 전제: 손상');
    const add = await call('POST', '/tools/bareos-backup/settings/directors', { name: '새 법인', host: '10.0.0.1', port: 9101 });
    assert.deepEqual([add.st, add.j?.code, add.j?.corrupt], [409, 'settings-corrupt-confirm', true], add.txt.slice(0, 300));
    assert.equal(add.j?.orphanJobs, nonDemo, '고아가 될 원장 대상 수(데모 잡 제외)');
    assert.match(add.j?.reason || '', /보존본/);
    assert.ok(ST.settingsLoadError(), '409 뒤에도 표지 유지');
    const put = await call('PUT', '/tools/bareos-backup/settings', { defaults: { level: 'Full' } });
    assert.deepEqual([put.st, put.j?.code], [409, 'settings-corrupt-confirm'], put.txt.slice(0, 300));
    assert.equal(put.j?.orphanJobs, nonDemo);
    // 8회차 N8-3(변이 P07 생존 · 탐침 15 C2 실측): 원장을 못 읽으면 listJobs() 가 빈 목록이라 '(0개)' 로 보였을 것 — 수를 모른다(null)
    const JF = path.join(process.env.CONFIG_DIR, 'bareos-jobs.json');
    fs.renameSync(JF, `${JF}.n83`); fs.mkdirSync(JF); REG._resetForTest();
    try {
      assert.ok(REG.registryLoadError(), '시험 전제: 원장 읽기 오류');
      assert.equal(REG.listJobs().length, 0, '시험 전제: 못 읽은 원장은 빈 목록을 준다(0 으로 셀 위험)');
      const u = await call('POST', '/tools/bareos-backup/settings/directors', { name: '새 법인', host: '10.0.0.1', port: 9101 });
      assert.deepEqual([u.st, u.j?.code], [409, 'settings-corrupt-confirm'], u.txt.slice(0, 300));
      assert.equal(u.j?.orphanJobs, null, '원장을 못 읽으면 고아 수는 모름(null) — 0 이 아니다');
    } finally { fs.rmSync(JF, { recursive: true, force: true }); fs.renameSync(`${JF}.n83`, JF); REG._resetForTest(); }
    assert.equal(REG.registryLoadError(), null, '시험 정리: 원장 회복');
    // 두 번째 잠금(orphanOf) — 거절 뒤에도 원장 대상은 고아로 보지 않는다
    for (const j of jobs) assert.equal(BB.orphanOf(REG.getJob(j.id)), false, `${j.id}: 손상 동안 고아 아님`);
    // 확정 → 201 · 표지 해제(사람이 고른 결과 — 그 뒤 원장 대상은 아는 Director 가 없다)
    const ok = await call('POST', '/tools/bareos-backup/settings/directors', { name: '새 법인', host: '10.0.0.1', port: 9101, resetCorrupt: true });
    assert.equal(ok.st, 201, ok.txt.slice(0, 300));
    assert.equal(ok.j?.director?.resetCorrupt, undefined, 'resetCorrupt 는 Director 레코드에 실리지 않는다');
    assert.equal(ST.settingsLoadError(), null);
    assert.equal(REG.listJobs().filter((j) => !j.demo).length, nonDemo, '원장 대상은 지우지 않는다');
    // PUT 확정
    setState('corrupt');
    const put2 = await call('PUT', '/tools/bareos-backup/settings', { defaults: { level: 'Full' }, resetCorrupt: true });
    assert.equal(put2.st, 200, put2.txt.slice(0, 300));
    assert.equal(ST.settingsLoadError(), null);
  } finally {
    for (const j of jobs) REG.deleteJob(j.id);
    clean();
  }
});

test('S7-1 구조 — resetCorrupt 를 넘기는 곳은 설정 라우트 두 곳뿐(설치 작업 · 자동 설정 · 엣지 대행은 확정하지 않는다) · persist 가 assertWritable 뒤에 확정을 본다', () => {
  // Bareos 설정 모듈을 쓰는 파일(bareos/ 아래 전부 + bareos/settings.js 를 import 하는 파일) 중 resetCorrupt 를 말하는 곳
  //   (같은 이름은 bmfolders · servicemap 의 자기 확정에도 쓰인다 — 그 파일들은 Bareos 설정을 import 하지 않는다)
  const hits = []; let users = 0;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js')) {
    const rel = path.relative(SRC, p).split(path.sep).join('/');
    const t = stripComments(fs.readFileSync(p, 'utf8'));
    const usesBareosSettings = rel.startsWith('bareos/') || /from\s+'[^']*bareos\/settings\.js'/.test(t);
    if (!usesBareosSettings) continue;
    users += 1;
    if (/resetCorrupt/.test(t)) hits.push(rel);
  } } };
  walk(SRC);
  assert.ok(users >= 20, `시험 전제: Bareos 설정을 쓰는 파일 ${users}개`);
  assert.deepEqual(hits.sort(), ['bareos/settings.js', 'routes/api/bareosBackup.js'], `resetCorrupt 사용처: ${hits.join(', ')}`);
  const rt = stripComments(fs.readFileSync(path.join(SRC, 'routes', 'api', 'bareosBackup.js'), 'utf8'));
  assert.equal((rt.match(/resetCorrupt\s*=\s*\w+\.resetCorrupt\s*===\s*true/g) || []).length, 2, '라우트 두 곳 — 불리언 true 만 확정');
  const st = stripComments(fs.readFileSync(path.join(SRC, 'bareos', 'settings.js'), 'utf8'));
  const body = st.slice(st.indexOf('function persist('), st.indexOf('atomicWriteFileSync(FILE()', st.indexOf('function persist(')));
  assert.ok(body.indexOf('assertWritable') >= 0 && body.indexOf('corruptConfirmIssue') > body.indexOf('assertWritable'), 'persist: 읽기 오류 거절 → 손상 확정 검사 → 쓰기 순서');
  // 저장 함수 중 손상 상태에서 persist 에 닿는 것(추가 · 공통 저장)만 확정을 넘긴다 — 수정 · 삭제는 빈 설정에서 not-found 로 먼저 멈춘다
  assert.equal((st.match(/persist\(next, \{ resetCorrupt \}\)/g) || []).length, 2, 'addDirector · saveSettings 만 확정을 persist 로 넘긴다');
});
