/**
 * backupRefute11b.test.js — 보안 잔여 11-27 화면 반증 11b회차 N11b-1 · N11b-2.
 *
 *  N11b-1(재현 — 탐침 22): N11-1 과 같은 '회복해도 세대 그대로' 부류가 VM 복제 잡 기록(vm-clone.json · vmclone/store.js)에 남아 있었다 —
 *    읽기 오류 동안 load() 는 빈 목록을 캐시하지 않고 돌려주는데 jobsRev() 는 적재하지 않고 세대도 오르지 않아, 오류 동안 받은 Detail(Clone 칸 '모름')이
 *    회복 뒤에도 같은 주소로 60초 남았다. 이제 읽기 오류를 본 뒤 적재가 끝나면 세대를 한 번 올리고, jobsRev() 가 적재를 먼저 한다.
 *  N11b-2(변이 V02 · V10 · V03 · V05 · B01 생존): N11-1 수정은 '세대 함수가 회복을 본다' 와 '그 세대가 응답 캐시 열쇠에 들어 있다' 둘 다가 있어야 동작한다.
 *    앞의 것은 backupRefute11 이 지키지만, 열쇠 조각은 Summary × 표시 · 정책 화면 × 정책 수집본 두 쌍만 라우트로 봤다.
 *    이 파일은 (저장소 × 라우트) 쌍 전부를 표 하나로 본다 — 오류 동안 요청 둘 → 재읽기 간격이 지나도 아직 오류 → 회복 · 간격 → 같은 주소 → 다시.
 *    ETag 는 열쇠의 해시다(shared.js memoJson → snapCache.sendCached weakEtag(key)) — 같은 주소의 ETag 가 바뀌었다 = 열쇠가 바뀌어 새로 계산했다.
 *    쌍은 '그 저장소가 그 라우트의 응답 내용에 실린다' 기준이다(일정 · 오류 · 찾기가 백업 표시 · 복제 잡을 내용에 싣지 않는 것은 veeam.js 주석과 본문으로 확인).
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
const POL = await import('../src/bareos/policy.js');
const MK = await import('../src/veeam/backupMarks.js');
const EMR = await import('../src/veeam/em/registry.js');
const EMST = await import('../src/veeam/em/store.js');
const EMM = await import('../src/veeam/em/mapping.js');
const EMV = await import('../src/veeam/em/vmStore.js');
const VCS = await import('../src/vmclone/store.js');
const JFR = await import('../src/util/jsonFileRead.js');
const { store } = await import('../src/store.js');
const { api } = await import('../src/routes/api.js');

const CF = (n) => path.join(process.env.CONFIG_DIR, n);
let srv; let base; let VC0; let vm; let vm2;
let clock = Date.now();

before(async () => {
  await store.refresh?.().catch?.(() => {});
  SVC._setSessionFactoryForTest?.(async () => { const e = new Error('시험 — 접속하지 않음'); e.code = 'connect'; throw e; });
  const snap = store.get();
  VC0 = String((snap.vcenters || [])[0].id);
  const vms = (snap.vms || []).filter((v) => v.vcenterId === VC0 && v.template !== true && v.vcDcPath && v.folderPath && !/^vcls/i.test(String(v.name || '')));
  [vm, vm2] = vms;
  assert.ok(vm && vm2, '시험 전제: 목 인벤토리 VM 둘');
  // Bareos — Director · 법인 매핑 · 원장 잡(정책 수집본의 스케줄에 든 잡) · 그룹
  const dir = ST.addDirector({ name: 'bd-n11b', host: '10.77.22.21', consoleName: 'bdc11b', password: 'pw-n11b' }).director.id;
  ST.saveSettings({ sites: [{ vcenterId: VC0, directorId: dir, client: 'cl-n11b-fd', storage: 'File', pool: 'Full' }] });
  REG.addJob({ vcenterId: VC0, vmId: vm.id, vmName: vm.name, dc: vm.vcDcPath, folder: vm.folderPath, directorId: dir, bareosJob: 'bj-n11b-a', client: 'cl-n11b-fd', storage: 'File', pool: 'Full', schedule: 'Daily', level: 'Incremental', createdBy: 't11b' });
  GR.addGroup({ vcenterId: VC0, name: 'g-n11b', vmIds: [vm2.id], schedule: { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], time: '02:00', level: 'Incremental' } }, { by: 't11b', directorId: dir });
  const sched = { schedules: [{ name: 'Daily', enabled: true, jobs: [{ name: 'bj-n11b-a', enabled: true }] }], preview: [{ at: Date.now() + 3600e3, schedule: 'Daily', level: 'Incremental' }] };
  fs.writeFileSync(CF('bareos-policy.json'), JSON.stringify({ version: 1, directors: { [dir]: { data: { scheduler: { value: sched, at: Date.now() } } } }, sched: {} }));
  POL._resetPolicyForTest();
  // 백업 표시 — 백업 방식 Clone(Detail 'Clone' 칸 · Summary 우선순위 VM)
  fs.writeFileSync(CF('backup-marks.json'), JSON.stringify({ [vm.id]: { method: 'clone', crit: 'high', vcenterId: VC0, name: vm.name, at: Date.now(), by: 't11b' } }));
  MK._resetMarksForTest();
  // Veeam EM — EM 하나 · 결과(백업 서버 하나) · 매핑(그 서버 → VC0) · VM 기록 파일
  const em = EMR.saveEm({ name: 'em-n11b', host: '10.88.22.21', port: 9398, username: 'u11b', password: 'pw11b' });
  EMST.putEmResult(em.id, { ok: true, ts: Date.now(), backupServers: [{ name: 'VBR-N11B' }] });
  const m = EMM.setEmMap({ emId: em.id, server: 'VBR-N11B', vcenterIds: [VC0] }, { knownVcenters: [VC0], user: { username: 't11b' } });
  assert.ok(m?.ok, `시험 전제: EM 매핑 저장 — ${JSON.stringify(m)}`);
  fs.writeFileSync(CF('veeam-em-vms.json'), JSON.stringify({ v: 1, ems: { [em.id]: { vms: {} } } }));
  EMV._resetEmVmsForTest();
  // VM 복제 잡 — 그 VM 의 잡 하나(마지막 실행 있음)
  const now = Date.now();
  fs.writeFileSync(CF('vm-clone.json'), JSON.stringify({ version: 1, jobs: [{ id: 'cj-n11b', name: 'cj-n11b', vcenterId: VC0, vmId: vm.id, vmName: vm.name, enabled: true, lastRun: { at: now - 3600e3, status: 'ok', endedAt: now - 3500e3 } }], ops: [] }));
  VCS._resetForTest();
  JFR._setJsonFileLoadClockForTest(() => clock);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { username: 'full', role: 'admin', scope: null }; next(); });
  app.use('/api', api);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(() => { srv?.close(); globalThis.fetch = realFetch; JFR._setJsonFileLoadClockForTest(null); });

const quiet = async (fn) => { const w = console.warn; const l = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = w; console.log = l; } };
const get = async (p) => {
  const r = await realFetch(`${base}${p}`);
  const txt = await r.text();
  let j = null; try { j = JSON.parse(txt); } catch { /* JSON 아님 */ }
  assert.equal(r.status, 200, `${p}: ${txt.slice(0, 200)}`);
  const etag = r.headers.get('etag') || '';
  assert.ok(etag, `${p}: ETag 가 있다(열쇠 해시 — 이 시험의 판정 근거)`);
  return { etag, j };
};

/** 기동 때 읽기 오류와 같은 상태 — 파일 자리에 폴더(EISDIR) · 원본은 옆에 · 적재본 없음(reset). fix(kind) 가 'ok' · 'missing' 으로 회복시킨다. */
function breakFile(name, reset) {
  const f = CF(name); const keep = `${f}.n11b`;
  fs.renameSync(f, keep);
  fs.mkdirSync(f);
  reset();
  return (kind = 'ok') => {
    fs.rmSync(f, { recursive: true, force: true });
    if (kind === 'ok') fs.renameSync(keep, f);
    clock += JFR.READ_RETRY_MS + 1;   // 재읽기 간격이 지남
  };
}
function restore(name, reset) {
  const f = CF(name); const keep = `${f}.n11b`;
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) fs.rmSync(f, { recursive: true, force: true });
  if (fs.existsSync(keep)) { fs.rmSync(f, { force: true }); fs.renameSync(keep, f); }
  reset();
}

// ── N11b-1 판정: VM 복제 잡 기록 세대 ────────────────────────────────────────────────────────
for (const kind of ['ok', 'missing']) {
  test(`N11b-1 판정 vm-clone.json — 읽기 오류 → ${kind === 'ok' ? '정상' : '없음'}: jobsRev() 하나만 불러도 세대가 바뀐다 · 오류 동안 그대로 · 한 번만`, () => quiet(() => {
    const fix = breakFile('vm-clone.json', VCS._resetForTest);
    try {
      const r0 = VCS.jobsRev();
      assert.ok(VCS.jobsLoadError()?.readError, '시험 전제: 읽기 오류');
      assert.equal(VCS.jobsRev(), r0, '읽기 오류 동안 세대는 그대로');
      clock += JFR.READ_RETRY_MS + 1;
      assert.equal(VCS.jobsRev(), r0, '재읽기 간격이 지나도 아직 오류면 그대로(열쇠가 헛돌지 않는다)');
      fix(kind);
      const r1 = VCS.jobsRev();   // 이 호출 하나만으로 — 적재를 먼저 한다
      assert.notEqual(r1, r0, `회복하면 세대가 바뀐다(${r0} → ${r1})`);
      assert.equal(VCS.jobsRev(), r1, '한 번만 — 이미 적재돼 있으면 그대로');
      assert.equal(VCS.jobsLoadError(), null, '회복: 오류 없음');
      assert.equal(VCS.listJobs().length, kind === 'ok' ? 1 : 0, '회복 뒤 목록(정상 1 · 없음 0)');
    } finally { restore('vm-clone.json', VCS._resetForTest); }
  }));
}

test('N11b-1 판정 — 읽기 오류 없이 처음 적재하면 복제 잡 세대를 올리지 않는다(예전 그대로)', () => quiet(() => {
  VCS._resetForTest();
  const r0 = VCS.jobsRev();
  assert.equal(VCS.jobsRev(), r0);
  VCS._resetForTest();
  assert.equal(VCS.jobsRev(), r0, '다시 적재해도(읽기 오류 없음) 그대로');
}));

// ── N11b-2: (저장소 × 라우트) 표 ───────────────────────────────────────────────────────────
const vcRow = (j) => (j?.rows || []).find((r) => r.id === VC0) || null;
const ROUTES = {
  sum: '/tools/backup-summary',
  stale: '/tools/backup-summary/stale?n=7&unit=d',
  sched: '/tools/backup-summary/schedule',
  err: '/tools/backup-summary/errors',
  det: () => `/tools/backup-detail?vcenterId=${encodeURIComponent(VC0)}`,
  pol: '/tools/bareos-summary/policy',
  pools: '/tools/bareos-summary/pools',
  em: '/tools/backup-em',
  cnt: '/veeam/backup-counts',
};
const urlOf = (k, tag) => { const p = typeof ROUTES[k] === 'function' ? ROUTES[k]() : ROUTES[k]; return `${p}${p.includes('?') ? '&' : '?'}t=${tag}`; };
const detRow = (j) => (j?.vms || []).find((v) => v.id === vm.id) || null;
/**
 * 저장소마다: 그 저장소가 응답 내용에 실리는 라우트(routes) · 내용 판정(content — 오류 동안 값 · 회복 뒤 값이 달라야 하는 것만).
 * 내용 판정이 없는 쌍은 ETag(열쇠)만 본다 — 열쇠가 바뀌면 새로 계산한다(snapMemo 는 열쇠로 찾는다).
 */
const TABLE = [
  { id: 'M', file: 'backup-marks.json', reset: () => MK._resetMarksForTest(), routes: ['sum', 'stale', 'det', 'pol'],
    content: { sum: (j) => !!j?.marksUnreadable, stale: (j) => !!j?.marksUnreadable, det: (j) => !!j?.marksUnreadable } },
  { id: 'P', file: 'bareos-policy.json', reset: () => POL._resetPolicyForTest(), routes: ['sum', 'sched', 'err', 'det', 'pol', 'pools'],
    content: { sum: (j) => j?.bareosPolicy == null, sched: (j) => (j?.rows || []).flatMap((r) => (r.bareos || []).filter((x) => x.src === 'director')).length === 0, pol: (j) => !!j?.loadError, pools: (j) => !!j?.loadError } },
  { id: 'EMM', file: 'veeam-em-map.json', reset: () => EMM._resetEmMapForTest(), routes: ['sum', 'stale', 'sched', 'err', 'det', 'em', 'cnt'],
    content: { em: (j) => (j?.ems?.[0]?.data?.backupServers?.[0]?.vcenterIds?.length ?? 0) === 0 } },
  { id: 'EMV', file: 'veeam-em-vms.json', reset: () => EMV._resetEmVmsForTest(), routes: ['sum', 'stale', 'sched', 'err', 'det', 'cnt'], content: {} },
  { id: 'C', file: 'vm-clone.json', reset: () => VCS._resetForTest(), routes: ['sum', 'det'],
    content: { det: (j) => detRow(j)?.c == null } },
];

for (const s of TABLE) {
  test(`N11b-2 ${s.id}(${s.file}) × [${s.routes.join(' · ')}] — 오류 동안 열쇠 고정(간격 뒤에도) · 회복하면 같은 주소가 새 열쇠 · 내용도 회복 · 다시 받으면 고정`, () => quiet(async () => {
    const tag = `n11b${s.id}`;
    // 읽힘(대조) — 내용 판정이 '못 읽음 아님' 이어야 시험이 뜻이 있다
    for (const k of s.routes) {
      const { j } = await get(urlOf(k, `${tag}pre`));
      if (s.content[k]) assert.equal(s.content[k](j), false, `${s.id}×${k} 대조(읽힘): 못 읽음 모양이 아니다`);
    }
    const fix = breakFile(s.file, s.reset);
    try {
      const e1 = {}; const e3 = {};
      for (const k of s.routes) {
        const a = await get(urlOf(k, tag));
        if (s.content[k]) assert.equal(s.content[k](a.j), true, `${s.id}×${k} 못 읽음(1): 오류 모양`);
        const b = await get(urlOf(k, tag));
        assert.equal(b.etag, a.etag, `${s.id}×${k} 오류 동안 같은 주소는 같은 열쇠(캐시)`);
        e1[k] = a.etag;
      }
      clock += JFR.READ_RETRY_MS + 1;   // 재읽기 간격 — 아직 오류
      for (const k of s.routes) {
        const x = await get(urlOf(k, tag));
        assert.equal(x.etag, e1[k], `${s.id}×${k} 간격이 지나도 아직 오류면 열쇠 그대로(세대가 헛돌지 않는다)`);
        e3[k] = x.etag;
      }
      fix('ok');
      for (const k of s.routes) {
        const r1 = await get(urlOf(k, tag));
        assert.notEqual(r1.etag, e3[k], `${s.id}×${k} 회복: 같은 주소가 새 열쇠(이 라우트 열쇠에 ${s.file} 세대 조각이 있어야 한다)`);
        if (s.content[k]) assert.equal(s.content[k](r1.j), false, `${s.id}×${k} 회복: 못 읽음 판이 아니다`);
        const r2 = await get(urlOf(k, tag));
        assert.equal(r2.etag, r1.etag, `${s.id}×${k} 회복 뒤 다시 받으면 열쇠 고정`);
      }
    } finally { restore(s.file, s.reset); }
  }));
}

test('N11b-2 대조 — 저장소가 내용에 실리지 않는 라우트는 그 저장소가 회복해도 열쇠가 그대로다(표가 모든 라우트를 바꾸는 헛 시험이 아니다)', () => quiet(async () => {
  const fix = breakFile('vm-clone.json', VCS._resetForTest);
  try {
    const before = {};
    for (const k of ['stale', 'sched', 'err', 'pol']) before[k] = (await get(urlOf(k, 'n11bctl'))).etag;
    fix('ok');
    for (const k of ['stale', 'sched', 'err', 'pol']) assert.equal((await get(urlOf(k, 'n11bctl'))).etag, before[k], `C×${k}: 복제 잡 기록은 이 라우트 내용에 없다 — 열쇠 그대로`);
    assert.notEqual(VCS.jobsRev(), 0, '시험 전제: 복제 잡 세대는 실제로 올랐다');
  } finally { restore('vm-clone.json', VCS._resetForTest); }
}));
