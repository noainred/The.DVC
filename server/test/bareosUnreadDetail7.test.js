/**
 * bareosUnreadDetail7.test.js — 백업 현황 · 세부의 'Bareos 설정 못 읽음' 표지와 캐시(보안 잔여 11-27 화면 반증 7회차 N7-1 · N7-6).
 *
 *  N7-1(재현): veeam.js 응답 캐시 열쇠 5곳(현황 · 오래됨 · 일정 · 오류 · 세부)에 Bareos 설정 세대 · 못 읽음 비트가 없어, 회복 뒤에도 같은 스냅샷 세대 · 60초 안에는
 *    '설정 못 읽음' 응답이 캐시로 나갔다(Bareos 현황 · 정책 · 진행은 6회차에 비트가 있었다). → 열쇠에 `bareosSetKey()`(설정 세대 + bareosViews.setUnreadBit).
 *  N7-6(변이 F09 · F12 생존): ① 세부 응답의 `bareosSetUnread` 를 빼도 녹색이었다(웹 세부 화면은 이 표지로 원인을 '설정 파일 못 읽음' 으로 말한다).
 *    ② `bareosGroupNext` 에 null 대신 빈 설정을 넘겨도 녹색이었다 — 잡의 directorId 가 설정 없이 Director 를 정하고 정책 수집본(디스크)이 남아 있어
 *    못 읽는 동안에도 Director 스케줄 회차(nx.s)를 그렸다(탐침 13 재현). 이 파일은 사람 Director · 매핑 · 잡 · 정책 수집본을 심어 두 갈래를 요청으로 본다.
 */
import './_isolateConfig.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'false';

// 바깥으로 나가는 연결은 시험에서 막는다(목 모드의 다른 수집이 실제 주소로 나가지 않게) — 이 서버로의 요청만 통과
const realFetch = globalThis.fetch;
globalThis.fetch = async (u, o) => { const s = String(u && u.url ? u.url : u); if (s.startsWith('http://127.0.0.1:')) return realFetch(u, o); throw new TypeError('fetch failed'); };

const ST = await import('../src/bareos/settings.js');
const REG = await import('../src/bareos/registry.js');
const SVC = await import('../src/bareos/service.js');
const PL = await import('../src/bareos/policy.js');
const { store } = await import('../src/store.js');
const { api } = await import('../src/routes/api.js');

const BF = () => path.join(process.env.CONFIG_DIR, 'bareos.json');
const USERS = { full: { username: 'full', role: 'admin', scope: null } };
let srv; let base; let VC0; let vm; const ids = {};

before(async () => {
  await store.refresh?.().catch?.(() => {});
  SVC._setSessionFactoryForTest?.(async () => { const e = new Error('시험 — 접속하지 않음'); e.code = 'connect'; throw e; });
  const snap = store.get();
  VC0 = String((snap.vcenters || [])[0].id);
  vm = (snap.vms || []).find((v) => v.vcenterId === VC0 && v.template !== true && v.vcDcPath && v.folderPath && !/^vcls/i.test(String(v.name || '')));
  assert.ok(vm, '시험 전제: 목 인벤토리 VM');
  ids.dir = ST.addDirector({ name: 'bd-n76', host: '10.77.17.17', consoleName: 'bdconsole', password: 'pw-n76' }).director.id;
  ST.saveSettings({ sites: [{ vcenterId: VC0, directorId: ids.dir, client: 'cl-n76-fd', storage: 'File', pool: 'Full' }] });
  ids.job = REG.addJob({ vcenterId: VC0, vmId: vm.id, vmName: vm.name, dc: vm.vcDcPath, folder: vm.folderPath, directorId: ids.dir, bareosJob: 'bj-n76-a', client: 'cl-n76-fd', storage: 'File', pool: 'Full', schedule: 'Daily', level: 'Incremental', createdBy: 't' }).id;
  // 정책 수집본 — Director 스케줄 'Daily' 의 다음 실행 1시간 뒤(Director 에 접속하지 않고 읽는 디스크 값)
  const sched = { schedules: [{ name: 'Daily', enabled: true, jobs: [{ name: 'bj-n76-a', enabled: true }] }], preview: [{ at: Date.now() + 3600e3, schedule: 'Daily', level: 'Incremental' }] };
  fs.writeFileSync(path.join(process.env.CONFIG_DIR, 'bareos-policy.json'), JSON.stringify({ version: 1, directors: { [ids.dir]: { data: { scheduler: { value: sched, at: Date.now() } } } }, sched: {} }));
  PL._resetPolicyForTest();
  assert.ok([...PL.directorNextByJob(ids.dir, Date.now()).keys()].length > 0, '시험 전제: 정책 수집본에 다음 실행이 있다');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = USERS[req.headers['x-u']] || null; next(); });
  app.use('/api', api);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(() => { srv?.close(); globalThis.fetch = realFetch; });

const get = async (p) => {
  const r = await realFetch(`${base}${p}`, { headers: { 'x-u': 'full' } });
  const txt = await r.text();
  let j = null; try { j = JSON.parse(txt); } catch { /* JSON 아님 */ }
  return { st: r.status, j, txt };
};
const detail = async () => {
  const d = await get(`/tools/backup-detail?vcenterId=${encodeURIComponent(VC0)}`);
  assert.equal(d.st, 200, d.txt.slice(0, 200));
  const row = (d.j?.vms || []).find((x) => x.id === vm.id);
  assert.ok(row, '시험 전제: 세부에 그 VM 행');
  return { j: d.j, row };
};
const summaryFlag = async (p) => { const r = await get(p); assert.equal(r.st, 200, `${p}: ${r.txt.slice(0, 200)}`); return r.j?.bareosSettingsUnreadable === true; };

test('N7-1 · N7-6 — 읽힘 → 못 읽음 → 회복: 세부 bareosSetUnread · Director 회차 모름(nx 없음) · 현황 · 일정 표지가 같은 스냅샷 세대 안에서 캐시 없이 바뀐다', async () => {
  // ── 읽힘(대조) — 시드가 실제로 Director 스케줄 회차를 그린다(헛통과 방지)
  const r0 = await detail();
  assert.equal(r0.j.bareosSetUnread, undefined, '읽힘: 표지 없음');
  assert.equal(r0.row.nx?.s, 'Daily', `읽힘: Director 스케줄 회차(정책 수집본) — ${JSON.stringify(r0.row.nx)}`);
  assert.equal(await summaryFlag('/tools/backup-summary'), false, '읽힘: 현황 표지 없음');
  assert.equal(await summaryFlag('/tools/backup-summary/schedule'), false, '읽힘: 일정 표지 없음');
  // ── 못 읽음(같은 이름 폴더 — 읽기 오류) · 스냅샷 세대는 그대로(store.refresh 없음 — 캐시 열쇠가 바뀌어야 새로 센다)
  fs.renameSync(BF(), `${BF()}.bak`); fs.mkdirSync(BF()); ST._resetForTest();
  try {
    assert.ok(ST.settingsLoadError(), '시험 전제: 못 읽음');
    const r1 = await detail();
    assert.equal(r1.j.bareosSetUnread, true, 'F09: 세부 응답의 까닭 표지(설정 못 읽음) — 웹이 원인 문구를 가른다');
    assert.equal(r1.j.bareosUnreadable, true, '세부: Bareos 결과 모름');
    assert.equal(r1.row.nx, undefined, `F12: 못 읽는 동안 Director 스케줄 회차를 그리지 않는다(잡의 directorId · 남은 정책 수집본으로 정하지 않는다) — ${JSON.stringify(r1.row.nx)}`);
    assert.equal(await summaryFlag('/tools/backup-summary'), true, 'N7-1: 현황 — 캐시(읽힘 판본)가 아니라 못 읽음');
    assert.equal(await summaryFlag('/tools/backup-summary/schedule'), true, 'N7-1: 일정 — 캐시가 아니라 못 읽음');
  } finally {
    fs.rmdirSync(BF()); fs.renameSync(`${BF()}.bak`, BF()); ST._resetForTest();
  }
  // ── 회복(운영의 30초 재읽기 흉내) — 같은 스냅샷 세대에서도 바로 풀린다
  assert.equal(ST.settingsLoadError(), null);
  const r2 = await detail();
  assert.equal(r2.j.bareosSetUnread, undefined, 'N7-1: 세부 — 회복 뒤 캐시된 못 읽음 판본이 나가지 않는다');
  assert.equal(r2.row.nx?.s, 'Daily', '회복 뒤 Director 회차가 돌아온다');
  assert.equal(await summaryFlag('/tools/backup-summary'), false, 'N7-1: 현황 — 회복 뒤 바로');
  assert.equal(await summaryFlag('/tools/backup-summary/schedule'), false, 'N7-1: 일정 — 회복 뒤 바로');
});

test('8회차 N8-2 — 원장 읽기 오류 → 회복: 일정 응답 bareosRegistryUnreadable(그룹 예약 보류 · Director 회차 모름) · 세부 · 현황이 같은 스냅샷 세대 안에서 캐시 없이 바뀐다', async () => {
  const JF = path.join(process.env.CONFIG_DIR, 'bareos-jobs.json');
  const sched = async () => { const r = await get('/tools/backup-summary/schedule'); assert.equal(r.st, 200, r.txt.slice(0, 200)); return r.j; };
  const s0 = await sched();
  assert.equal(s0.bareosRegistryUnreadable, undefined, '읽힘: 표지 없음');
  const d0 = await detail();
  assert.equal(d0.j.bareosUnreadable, undefined, '읽힘: 세부 결과 앎');
  fs.renameSync(JF, `${JF}.n82`); fs.mkdirSync(JF); REG._resetForTest();
  try {
    assert.ok(REG.registryLoadError(), '시험 전제: 원장 읽기 오류');
    const s1 = await sched();
    assert.equal(s1.bareosRegistryUnreadable, true, 'N8-2: 일정 — 원장 못 읽음 표지(캐시된 읽힘 판본이 아니다)');
    assert.equal(s1.bareosSettingsUnreadable, undefined, '설정은 읽힌다(까닭을 섞지 않는다)');
    const d1 = await detail();
    assert.equal(d1.j.bareosUnreadable, true, '세부 — 원장 못 읽음(캐시 아님)');
    assert.equal(d1.j.bareosSetUnread, undefined, '세부 — 까닭은 설정이 아니다(웹 원장 갈래 배너)');
  } finally { fs.rmSync(JF, { recursive: true, force: true }); fs.renameSync(`${JF}.n82`, JF); REG._resetForTest(); }
  assert.equal(REG.registryLoadError(), null);
  const s2 = await sched();
  assert.equal(s2.bareosRegistryUnreadable, undefined, '회복 뒤 바로(같은 스냅샷 세대)');
  const d2 = await detail();
  assert.equal(d2.j.bareosUnreadable, undefined, '세부 — 회복 뒤 바로');
});

test('N7-1 구조 — Bareos 설정을 읽는 백업 현황 캐시 열쇠 5곳 모두 설정 조각(bareosSetKey)을 단다', () => {
  const src = fs.readFileSync(new URL('../src/routes/api/veeam.js', import.meta.url), 'utf8');
  assert.match(src, /const bareosRegUnreadBit = \(\) => \{ try \{ return bareosRegistryLoadError\(\) \? 1 : 0; \} catch \{ return 1; \} \};/);
  assert.match(src, /const bareosSetKey = \(\) => `\|bs\$\{bareosSettingsRev\(\)\}\|bu\$\{bareosSetUnreadBit\(\)\}\|br\$\{bareosRegUnreadBit\(\)\}`;/);
  assert.match(src, /const regUnread = bareosRegUnreadBit\(\) === 1;/);
  assert.match(src, /directorScheduleItems\(bs, regUnread \? \[\] : bareosJobDigests\(\)/);
  assert.match(src, /\.\.\.\(regUnread \? \{ bareosRegistryUnreadable: true \} : \{\}\) \};/);
  for (const k of ["'backup-summary'", "'backup-summary-stale'", "'backup-summary-schedule'", "'backup-summary-errors'", '`backup-detail:${t.vcenterId}`']) {
    const at = src.indexOf(`memoJson(req, res, ${k}`);
    assert.ok(at > 0, `${k} 캐시 자리`);
    const seg = src.slice(at, src.indexOf('});', at));
    assert.match(seg, /\$\{bareosSetKey\(\)\}`/, `${k}: 열쇠에 설정 조각`);
  }
});
