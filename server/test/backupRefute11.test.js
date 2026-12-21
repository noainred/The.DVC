/**
 * backupRefute11.test.js — 보안 잔여 11-27 화면 반증 11회차 N11-1 · N11-3 · N11-4(서버 쪽 — N11-2 는 웹 backupSummaryNext9).
 *
 *  N11-1(재현 — 탐침 20b): N10-1(그룹)과 같은 '회복해도 세대 그대로' 부류 —
 *    백업 표시(backup-marks.json)는 load() 가 세대를 올려도 marksRev() 가 적재하지 않아, 캐시가 맞은 요청은 회복을 보지 못했다(오류 동안 요청이 둘이면
 *    둘째 판이 '못 읽음' 으로 회복 뒤 세대 열쇠에 남는다). Bareos 정책 수집본(bareos-policy.json)은 세대가 저장에서만 올랐다(회복 0 → 0).
 *    같은 구조인 EM 매핑(veeam-em-map.json — 매핑과 같은 모양) · EM VM 기록(veeam-em-vms.json — 회복에 세대를 올리지 않음)도 함께 고쳤다.
 *    이제 넷 다 읽기 오류를 본 뒤 적재가 끝나면 세대를 올리고, 세대 함수가 적재를 먼저 한다.
 *  N11-3: 지금 보내기 감사 기록이 'N대'(모름이 있어도) → staleCountPhrase(화면 · 메일 · 상태 글과 같은 하한 문구).
 *  N11-4(변이 A03 생존): 그룹 파일 읽기 오류 → 파일 없음 · 손상 두 갈래의 세대 올림(groups.js 끝 갈래 settled())을 시험이 고정하지 않았다.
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
const SVC = await import('../src/bareos/service.js');
const GR = await import('../src/bareos/groups.js');
const POL = await import('../src/bareos/policy.js');
const MK = await import('../src/veeam/backupMarks.js');
const EMM = await import('../src/veeam/em/mapping.js');
const EMV = await import('../src/veeam/em/vmStore.js');
const EMS = await import('../src/veeam/em/sources.js');
const JFR = await import('../src/util/jsonFileRead.js');
const SA = await import('../src/veeam/staleAlert.js');
const { store } = await import('../src/store.js');
const { api } = await import('../src/routes/api.js');

const CF = (n) => path.join(process.env.CONFIG_DIR, n);
let srv; let base; let VC0; let vm;
const USERS = {};
let clock = Date.now();

before(async () => {
  await store.refresh?.().catch?.(() => {});
  SVC._setSessionFactoryForTest?.(async () => { const e = new Error('시험 — 접속하지 않음'); e.code = 'connect'; throw e; });
  const snap = store.get();
  VC0 = String((snap.vcenters || [])[0].id);
  vm = (snap.vms || []).find((v) => v.vcenterId === VC0 && v.template !== true && v.vcDcPath && v.folderPath && !/^vcls/i.test(String(v.name || '')));
  assert.ok(vm, '시험 전제: 목 인벤토리 VM');
  USERS.full = { username: 'full', role: 'admin', scope: null };
  const dir = ST.addDirector({ name: 'bd-n11', host: '10.77.21.21', consoleName: 'bdc11', password: 'pw-n11' }).director.id;
  ST.saveSettings({ sites: [{ vcenterId: VC0, directorId: dir, client: 'cl-n11-fd', storage: 'File', pool: 'Full' }] });
  GR.addGroup({ vcenterId: VC0, name: 'g-n11', vmIds: [vm.id], schedule: { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], time: '02:00', level: 'Incremental' } }, { by: 't11', directorId: dir });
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
const corruptCopies = (name) => fs.readdirSync(process.env.CONFIG_DIR).filter((f) => f.startsWith(`${name}.corrupt`));
const dropCorrupt = (name) => { for (const f of corruptCopies(name)) fs.rmSync(CF(f), { force: true }); };

/** 기동 때 읽기 오류와 같은 상태 — 파일 자리에 폴더(EISDIR) · 원본은 옆에 · 적재본 없음(reset). 돌려주는 fix(kind) 가 'ok' · 'missing' · 'corrupt' 로 회복시킨다. */
function breakFile(name, reset) {
  const f = CF(name); const keep = `${f}.n11`;
  const had = fs.existsSync(f);
  if (had) fs.renameSync(f, keep);
  fs.mkdirSync(f);
  reset();
  return (kind = 'ok') => {
    fs.rmSync(f, { recursive: true, force: true });
    if (kind === 'ok') { if (had) fs.renameSync(keep, f); else fs.writeFileSync(f, '{}'); }
    else { if (had) fs.renameSync(keep, `${f}.n11keep`); if (kind === 'corrupt') fs.writeFileSync(f, '{깨짐'); }
    clock += JFR.READ_RETRY_MS + 1;   // 재읽기 간격이 지남
  };
}
/** 회복 갈래 시험 뒤 원본을 제자리로. */
function restore(name, reset) {
  const f = CF(name);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) fs.rmSync(f, { recursive: true, force: true });
  for (const k of [`${f}.n11`, `${f}.n11keep`]) if (fs.existsSync(k)) { fs.rmSync(f, { force: true }); fs.renameSync(k, f); }
  dropCorrupt(name);
  reset();
}

// ── N11-4: 그룹 파일 — 읽기 오류 → 없음 · 손상 갈래 ─────────────────────────────────────────────
test('N11-4 그룹 — 읽기 오류 → 파일 없음: 세대 한 번 오름 · 오류 없음 · 그룹 0 · 다시 불러도 그대로', () => quiet(() => {
  const fix = breakFile('bareos-groups.json', GR._resetGroupsForTest);
  try {
    const r0 = GR.groupsRev();
    assert.ok(GR.groupsLoadError()?.readError, '시험 전제: 읽기 오류');
    fix('missing');
    const r1 = GR.groupsRev();
    assert.ok(r1 > r0, `없음으로 회복해도 세대가 바뀐다(${r0} → ${r1}) — 오류 동안 캐시된 '그룹 못 읽음' 판이 남지 않게`);
    assert.equal(GR.groupsLoadError(), null);
    assert.equal(GR.listGroups().length, 0);
    assert.equal(GR.groupsRev(), r1, '한 번만');
  } finally { restore('bareos-groups.json', GR._resetGroupsForTest); }
}));

test('N11-4 그룹 — 읽기 오류 → 손상: 세대 한 번 오름 · 손상 오류 · 보존본 하나 · 다시 불러도 세대 · 보존본 그대로', () => quiet(() => {
  dropCorrupt('bareos-groups.json');
  const fix = breakFile('bareos-groups.json', GR._resetGroupsForTest);
  try {
    const r0 = GR.groupsRev();
    fix('corrupt');
    const r1 = GR.groupsRev();
    assert.ok(r1 > r0, `손상으로 회복해도 세대가 바뀐다(${r0} → ${r1})`);
    const e = GR.groupsLoadError();
    assert.ok(e && !e.readError, `손상 오류(읽기 오류 아님) — ${JSON.stringify(e)}`);
    assert.equal(corruptCopies('bareos-groups.json').length, 1, '보존본 하나');
    assert.equal(GR.groupsRev(), r1, '한 번만');
    assert.equal(corruptCopies('bareos-groups.json').length, 1, '다시 불러도 보존본을 더 만들지 않는다');
  } finally { restore('bareos-groups.json', GR._resetGroupsForTest); }
}));

// ── N11-1 판정: 네 저장소 — 세대 함수 하나만 불러도 회복을 본다 ─────────────────────────────────
const STORES = [
  { name: 'backup-marks.json', reset: MK._resetMarksForTest, rev: MK.marksRev, err: () => MK.marksUnreadable(), body: '{}' },
  { name: 'bareos-policy.json', reset: POL._resetPolicyForTest, rev: POL.policyRev, err: () => POL.policyLoadError(), body: JSON.stringify({ version: 1, directors: {}, sched: {} }) },
  { name: 'veeam-em-map.json', reset: EMM._resetEmMapForTest, rev: EMM.emMapRev, err: () => EMM.emMapUnreadable(), body: JSON.stringify({ servers: {} }) },
  { name: 'veeam-em-vms.json', reset: EMV._resetEmVmsForTest, rev: EMV.emVmRev, err: null, body: JSON.stringify({ v: 1, ems: {} }) },
];
for (const s of STORES) {
  for (const kind of ['ok', 'missing']) {
    test(`N11-1 판정 ${s.name} — 읽기 오류 → ${kind === 'ok' ? '정상' : '없음'}: 세대 함수 하나만 불러도(다른 호출 없이) 세대가 바뀐다 · 다시 불러도 그대로`, () => quiet(() => {
      fs.writeFileSync(CF(s.name), s.body);
      const fix = breakFile(s.name, s.reset);
      try {
        const r0 = s.rev();
        if (s.err) assert.ok(s.err(), '시험 전제: 못 읽음');
        assert.equal(s.rev(), r0, '읽기 오류 동안 세대는 그대로');
        fix(kind);
        const r1 = s.rev();   // 이 호출 하나만으로 — 적재를 먼저 한다
        assert.notEqual(r1, r0, `회복하면 세대가 바뀐다(${r0} → ${r1})`);
        if (s.err) assert.ok(!s.err(), '회복: 못 읽음이 아니다');
        assert.equal(s.rev(), r1, '한 번만 — 이미 적재돼 있으면 그대로');
      } finally { restore(s.name, s.reset); }
    }));
  }
}

test('N11-1 판정 — 읽기 오류 없이 처음 적재하면 정책 · EM 기록 세대를 올리지 않는다(예전 그대로)', () => quiet(() => {
  fs.writeFileSync(CF('bareos-policy.json'), JSON.stringify({ version: 1, directors: {}, sched: {} }));
  POL._resetPolicyForTest();
  assert.equal(POL.policyRev(), 0);
  assert.equal(POL.policyRev(), 0);
  EMV._resetEmVmsForTest();
  const v0 = EMV.emVmRev();
  assert.equal(EMV.emVmRev(), v0);
}));

// ── N11-1 라우트: 오류 동안 요청 둘 → 회복 → 같은 주소(캐시 TTL 안) ───────────────────────────
test('N11-1 라우트 — 백업 표시: 오류 동안 Summary 를 두 번 받은 뒤 회복하면 같은 주소가 다시 계산된다(표시 못 읽음 판을 내보내지 않는다)', async () => quiet(async () => {
  const row = async (tag = '') => { const j = await get(`/tools/backup-summary${tag ? `?t=${tag}` : ''}`); return (j.rows || []).find((r) => r.id === VC0) || null; };
  const pre = await row('pre');
  assert.ok(pre && pre.marks != null, `읽힘(대조): 표시 수가 있다 — ${JSON.stringify(pre?.marks)}`);
  fs.writeFileSync(CF('backup-marks.json'), '{}');
  const fix = breakFile('backup-marks.json', MK._resetMarksForTest);
  try {
    assert.equal((await row())?.marks, null, '못 읽음(1): 표시 수 없음');
    assert.equal((await row())?.marks, null, '못 읽음(2): 표시 수 없음');
    fix('ok');
    const r = await row();
    assert.ok(r && r.marks != null, `회복: 캐시된 못 읽음 판이 아니다 — ${JSON.stringify(r?.marks)}`);
  } finally { restore('backup-marks.json', MK._resetMarksForTest); }
}));

test('N11-1 라우트 — 정책 수집본: 오류 동안 정책 화면을 두 번 받은 뒤 회복하면 같은 주소가 다시 계산된다', async () => quiet(async () => {
  const pol = (tag = '') => get(`/tools/bareos-summary/policy${tag ? `?t=${tag}` : ''}`);
  fs.writeFileSync(CF('bareos-policy.json'), JSON.stringify({ version: 1, directors: {}, sched: {} }));
  POL._resetPolicyForTest();
  assert.ok(!(await pol('pre')).loadError, '읽힘(대조): 오류 표지 없음');
  const fix = breakFile('bareos-policy.json', POL._resetPolicyForTest);
  try {
    assert.ok((await pol()).loadError, '못 읽음(1): 오류 표지');
    assert.ok((await pol()).loadError, '못 읽음(2): 오류 표지');
    fix('ok');
    assert.ok(!(await pol()).loadError, '회복: 캐시된 못 읽음 판이 아니다');
  } finally { restore('bareos-policy.json', POL._resetPolicyForTest); }
}));

test('N11-1 — EM 출처 세대(emSourcesRev)도 회복을 본다(매핑 · VM 기록 둘 다)', () => quiet(() => {
  for (const s of STORES.slice(2)) {
    fs.writeFileSync(CF(s.name), s.body);
    const fix = breakFile(s.name, s.reset);
    try {
      const k0 = EMS.emSourcesRev();
      assert.equal(EMS.emSourcesRev(), k0);
      fix('ok');
      assert.notEqual(EMS.emSourcesRev(), k0, `${s.name}: 회복하면 EM 출처 세대가 바뀐다`);
    } finally { restore(s.name, s.reset); }
  }
}));

// ── N11-3: 지금 보내기 감사 기록 ───────────────────────────────────────────────────────────
test('N11-3 — 지금 보내기 감사 기록은 staleCountPhrase(하한 · 수 모름) — r.n 을 그대로 쓰지 않는다', async () => {
  const strip = (await import('./_stripComments.js')).stripComments;
  const src = strip(fs.readFileSync(new URL('../src/routes/api/veeam.js', import.meta.url), 'utf8'));
  const i = src.indexOf("action: 'backup-stale-alert.send'");
  assert.ok(i > 0, '시험 전제: 감사 줄');
  const line = src.slice(i, src.indexOf('\n', i));
  assert.match(line, /detail: r\.ok \? `보냄 · \$\{staleCountPhrase\(r\)\}`/);
  assert.doesNotMatch(line, /\$\{r\.n\}대/);
  assert.match(src, /import \{[^}]*\bstaleCountPhrase\b[^}]*\} from '\.\.\/\.\.\/veeam\/staleAlert\.js'/);
  // 같은 함수의 출력(모름 · 하한) — 감사에 실릴 글
  assert.equal(SA.staleCountPhrase({ ok: true, n: 0, unknown: 12 }), '수 모름(아는 것 0 · 결과를 못 읽은 12대)');
  assert.equal(SA.staleCountPhrase({ ok: true, n: 3, unknown: 0 }), '3대');
});
