/**
 * backupRefute10.test.js — 보안 잔여 11-27 화면 반증 10회차 N10-1 · S10-2(서버 쪽 — 웹은 backupStaleLowerBound10 · backupSummaryNext9).
 *
 *  N10-1(재현 — 탐침 19 P2): 그룹 파일(bareos-groups.json) 읽기 오류 동안은 적재본을 만들지 않아(30초 간격 재읽기) 회복해 처음 적재해도 세대(groupsRev)가 0 그대로였다 →
 *    세대를 열쇠로 쓰는 응답 캐시(Summary 일정 · Detail · 정책 · 보존 …)가 회복 뒤에도 TTL 동안 '그룹 못 읽음' 판을 내보냈다(Summary 만 보류 비트로 고쳐져 한 페이지 안에서 어긋남).
 *    이제 읽기 오류를 본 뒤 적재가 끝나면 세대를 올리고, groupsRev() 가 적재를 먼저 해 열쇠가 회복을 바로 본다.
 *  S10-2(재현 — 탐침 19b): 일일 메일 제목 · 머리가 모름이 있어도 'VM 0대' → staleCountPhrase(웹과 한 쌍 — 같은 입력 대조) · 발송 결과 · 상태에 모름 수.
 */
import './_isolateConfig.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'false';

const realFetch = globalThis.fetch;
globalThis.fetch = async (u, o) => { const s = String(u && u.url ? u.url : u); if (s.startsWith('http://127.0.0.1:')) return realFetch(u, o); throw new TypeError('fetch failed'); };

const ST = await import('../src/bareos/settings.js');
const REG = await import('../src/bareos/registry.js');
const SVC = await import('../src/bareos/service.js');
const GR = await import('../src/bareos/groups.js');
const JFR = await import('../src/util/jsonFileRead.js');
const SA = await import('../src/veeam/staleAlert.js');
const WEB = await import('../../web/src/views/tools/backupViewText.js');
const { store } = await import('../src/store.js');
const { api } = await import('../src/routes/api.js');

const GF = () => path.join(process.env.CONFIG_DIR, 'bareos-groups.json');
let srv; let base; let VC0; let vm; let vm2; const ids = {};
const USERS = {};
let clock = Date.now();

before(async () => {
  await store.refresh?.().catch?.(() => {});
  SVC._setSessionFactoryForTest?.(async () => { const e = new Error('시험 — 접속하지 않음'); e.code = 'connect'; throw e; });
  const snap = store.get();
  VC0 = String((snap.vcenters || [])[0].id);
  const vms = (snap.vms || []).filter((v) => v.vcenterId === VC0 && v.template !== true && v.vcDcPath && v.folderPath && !/^vcls/i.test(String(v.name || '')));
  [vm, vm2] = vms;
  assert.ok(vm && vm2, '시험 전제: 목 인벤토리 VM 둘');
  USERS.full = { username: 'full', role: 'admin', scope: null };
  ids.dir = ST.addDirector({ name: 'bd-n10', host: '10.77.20.20', consoleName: 'bdc10', password: 'pw-n10' }).director.id;
  ST.saveSettings({ sites: [{ vcenterId: VC0, directorId: ids.dir, client: 'cl-n10-fd', storage: 'File', pool: 'Full' }] });
  REG.addJob({ vcenterId: VC0, vmId: vm.id, vmName: vm.name, dc: vm.vcDcPath, folder: vm.folderPath, directorId: ids.dir, bareosJob: 'bj-n10-a', client: 'cl-n10-fd', storage: 'File', pool: 'Full', schedule: '', level: 'Incremental', createdBy: 't10' });
  REG.addJob({ vcenterId: VC0, vmId: vm2.id, vmName: vm2.name, dc: vm2.vcDcPath, folder: vm2.folderPath, directorId: ids.dir, bareosJob: 'bj-n10-b', client: 'cl-n10-fd', storage: 'File', pool: 'Full', schedule: '', level: 'Incremental', createdBy: 't10' });
  GR.addGroup({ vcenterId: VC0, name: 'g-n10', vmIds: [vm2.id], schedule: { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], time: '02:00', level: 'Incremental' } }, { by: 't10', directorId: ids.dir });
  JFR._setJsonFileLoadClockForTest(() => clock);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = USERS[req.headers['x-u']] || null; next(); });
  app.use('/api', api);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(() => { srv?.close(); globalThis.fetch = realFetch; JFR._setJsonFileLoadClockForTest(null); });

const get = async (p, u = 'full') => {
  const r = await realFetch(`${base}${p}`, { headers: { 'x-u': u } });
  const txt = await r.text();
  let j = null; try { j = JSON.parse(txt); } catch { /* JSON 아님 */ }
  assert.equal(r.status, 200, `${p}(${u}): ${txt.slice(0, 200)}`);
  return j;
};
const quiet = async (fn) => { const w = console.warn; const l = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = w; console.log = l; } };
// tag: 캐시 열쇠에는 요청 주소가 든다(shared.js memoJson) — 읽힘 대조는 다른 주소로 묻는다. _resetGroupsForTest 가 세대를 0 으로 되돌리는 것(시험 인공물 — 운영에서는
//   적재본을 버리지 않는다)이 '읽힘 → 못 읽음' 을 같은 열쇠로 만들지 않게.
const schedRow = async (tag = '') => { const j = await get(`/tools/backup-summary/schedule${tag ? `?t=${tag}` : ''}`); return { j, row: (j.rows || []).find((r) => r.id === VC0) || {} }; };
const policy = (tag = '') => get(`/tools/bareos-summary/policy${tag ? `?t=${tag}` : ''}`);
const detailNx = async (tag = '') => { const j = await get(`/tools/backup-detail?vcenterId=${encodeURIComponent(VC0)}${tag ? `&t=${tag}` : ''}`); const r = (j.vms || j.rows || []).find((x) => x.id === vm2.id); return r?.nx ?? null; };
/** 기동 때 읽기 오류와 같은 상태 — 파일 자리에 폴더(EISDIR) · 적재본 없음. */
const breakGroups = () => { fs.renameSync(GF(), `${GF()}.n10`); fs.mkdirSync(GF()); GR._resetGroupsForTest(); };
const fixGroups = () => { fs.rmSync(GF(), { recursive: true, force: true }); fs.renameSync(`${GF()}.n10`, GF()); };

test('N10-1 판정 — 읽기 오류에서 회복해 처음 적재하면 세대가 한 번 오른다 · groupsRev() 가 적재를 먼저 한다(다른 호출 없이) · 회복 뒤 다시 부르면 그대로', () => quiet(() => {
  breakGroups();
  try {
    const r0 = GR.groupsRev();
    assert.ok(GR.groupsLoadError()?.readError, '시험 전제: 읽기 오류(손상 아님)');
    assert.equal(GR.groupsRev(), r0, '읽기 오류 동안 세대는 그대로');
    fixGroups();
    clock += JFR.READ_RETRY_MS + 1;
    const r1 = GR.groupsRev();   // 이 호출 하나만으로(groupsLoadError · listGroups 를 부르기 전에) 회복을 본다
    assert.ok(r1 > r0, `회복하면 세대가 바뀐다(${r0} → ${r1})`);
    assert.equal(GR.groupsLoadError(), null);
    assert.equal(GR.groupsRev(), r1, '한 번만 — 이미 적재돼 있으면 그대로');
    assert.ok(GR.listGroups().some((g) => g.name === 'g-n10'));
  } finally { if (fs.existsSync(`${GF()}.n10`)) fixGroups(); }
}));

test('N10-1 판정 — 읽기 오류 없이 처음 적재하면 세대를 올리지 않는다(예전 그대로) · 손상(보존본)은 예전처럼 오류', () => quiet(() => {
  GR._resetGroupsForTest();
  assert.equal(GR.groupsRev(), 0, '정상 첫 적재 — 세대 0(올리지 않음)');
  assert.equal(GR.groupsLoadError(), null);
  const keep = fs.readFileSync(GF(), 'utf8');
  try {
    fs.writeFileSync(GF(), '{깨짐');
    GR._resetGroupsForTest();
    assert.equal(GR.groupsRev(), 0, '손상 — 읽기 오류를 본 적이 없으니 세대 그대로');
    assert.ok(GR.groupsLoadError(), '손상은 오류');
  } finally {
    fs.writeFileSync(GF(), keep);
    for (const f of fs.readdirSync(process.env.CONFIG_DIR)) if (f.startsWith('bareos-groups.json.corrupt')) fs.rmSync(path.join(process.env.CONFIG_DIR, f), { force: true });
    GR._resetGroupsForTest();
  }
}));

test('N10-1 라우트 — 회복 직후 같은 TTL 안에서 일정 · 정책 · 세부가 다시 계산된다(그룹 못 읽음 판을 내보내지 않는다)', async () => quiet(async () => {
  // 읽힘(대조) — 시드가 실제로 그룹 줄 · 다음 예정을 낸다(헛통과 방지)
  const a = await schedRow('pre');
  assert.equal(a.j.groupsUnreadable, undefined);
  assert.ok(JSON.stringify(a.row.bareos || []).includes('g-n10'), `읽힘: 일정에 그룹 줄 — ${JSON.stringify(a.row.bareos)}`);
  assert.equal((await policy('pre')).groupsUnreadable, undefined);
  assert.ok(await detailNx('pre'), '읽힘: 세부 다음 예정(nx)');
  breakGroups();
  try {
    const b = await schedRow();
    assert.equal(b.j.groupsUnreadable, true, '못 읽음: 일정 표지');
    assert.ok(!JSON.stringify(b.row.bareos || []).includes('g-n10'), '못 읽음: 그룹 줄 없음');
    assert.equal((await policy()).groupsUnreadable, true, '못 읽음: 정책 표지');
    assert.equal(await detailNx(), null, '못 읽음: 세부 다음 예정 없음');
    fixGroups();
    clock += JFR.READ_RETRY_MS + 1;   // 재읽기 간격이 지남 — 캐시 TTL(60초 · 정책 30초)은 실제 시계라 아직 안이다
    const c = await schedRow();
    assert.equal(c.j.groupsUnreadable, undefined, '회복: 일정이 캐시된 못 읽음 판이 아니다');
    assert.ok(JSON.stringify(c.row.bareos || []).includes('g-n10'), '회복: 그룹 줄');
    assert.equal((await policy()).groupsUnreadable, undefined, '회복: 정책');
    assert.ok(await detailNx(), '회복: 세부 다음 예정');
  } finally { if (fs.existsSync(`${GF()}.n10`)) fixGroups(); }
}));

test('S10-2 — 메일 제목 · 머리는 하한(모름이 있으면 ≥N · 아는 것 0 이면 수 모름) · 모름 없으면 예전 그대로', () => {
  const d = (n, unknown) => ({ q: { n: 7, unit: 'd' }, n, unknown, never: 0, old: n, failing: 0, sites: 1, excluded: {}, rows: [] });
  assert.equal(SA.renderStaleMail(d(0, 1427)).subject, '[Backup] 최근 7일 동안 성공한 백업이 없는 VM 수 모름(아는 것 0 · 결과를 못 읽은 1,427대)', '탐침 19b 모양(예전 VM 0대)');
  assert.equal(SA.renderStaleMail(d(5, 2)).subject, '[Backup] 최근 7일 동안 성공한 백업이 없는 VM ≥5대(결과를 못 읽은 2대 제외)');
  assert.equal(SA.renderStaleMail(d(3, 0)).subject, '[Backup] 최근 7일 동안 성공한 백업이 없는 VM 3대');
  assert.equal(SA.renderStaleMail(d(0, 0)).subject, '[Backup] 최근 7일 동안 성공한 백업이 없는 VM 0대');
  const m = SA.renderStaleMail(d(0, 1427));
  assert.match(m.html, /<h3[^>]*>최근 7일 동안 성공한 백업이 없는 VM 수 모름\(아는 것 0 · 결과를 못 읽은 1,427대\)<\/h3>/, '본문 머리도 같은 글');
  assert.ok(m.text.startsWith('최근 7일 동안 성공한 백업이 없는 VM 수 모름'), '글 본문 머리도');
});

test('S10-2 — 서버 staleCountPhrase 는 웹 staleCountPhrase 와 같은 입력에 같은 글(한 쌍) · 이상한 입력도', () => {
  const cases = [];
  for (const n of [0, 1, 7, 999, 1000, 1234567]) for (const u of [0, 1, 3, 1427, 10000]) cases.push({ n, unknown: u });
  cases.push(null, {}, { n: '3', unknown: '2' }, { n: 3, unknown: null }, { n: NaN, unknown: 2 }, { n: 4, unknown: Infinity }, { n: -1, unknown: 0 });
  for (const c of cases) assert.equal(SA.staleCountPhrase(c), WEB.staleCountPhrase(c), JSON.stringify(c));
});

test('S10-2 — 지금 보내기 결과에 모름 수(웹 보내기 결과 글이 하한을 만든다) · 모름 없으면 0', async () => quiet(async () => {
  SA._resetForTest();
  let unk = 1427;
  SA.setStaleProvider(async () => ({ q: { n: 7, unit: 'd' }, n: 0, unknown: unk, never: 0, old: 0, failing: 0, sites: 1, excluded: {}, total: 1427, rows: [] }));
  const r = await SA.sendNow({ by: 't10' });   // 메일 설정 없음 — 보내기는 실패해도 계산 결과(n · unknown)는 싣는다
  assert.equal(r.n, 0, JSON.stringify(r));
  assert.equal(r.unknown, 1427, `보내기 결과에 모름 수 — ${JSON.stringify(r)}`);
  // 틱의 발송 상태 기록(unknown)은 목 모드에서 틱이 돌지 않아 backupSummary2838 ③ 틱 시험에서 본다.
  unk = 0;
  SA._resetForTest();
  assert.equal((await SA.sendNow({ by: 't10' })).unknown, 0, '모름 없으면 0(웹은 예전 글 — N대)');
  SA.setStaleProvider(null);
}));
