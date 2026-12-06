/**
 * secResidual1127DemoViews.test.js — 보안 잔여 11-27 G7 화면 관찰(데모 계정 판본 · Chromium 판독 3건 중 서버 2건).
 *
 *  ① Bareos(도구 키 bareos-backup — adminOnly): 데모 계정 화면에 사람이 등록한 Director 'bd-realq' 가 보였다 —
 *     목록 GET 의 directors[](이름 · 조회 실패 칩) · 백업 그룹 탭의 법인 선택('vCenter · Bareos bd-realq') · 사람이 만든 그룹 'grp-q' · 복원 탭.
 *     작업 목록(L7 — 데모 대상만 + 뺀 수)과 같은 규칙으로 **관리 화면(adminOnly)의 Bareos 조회 GET** 을 '데모 Director 만' 으로(bareos/demoView.js):
 *     목록 · 그룹 트리 · 등록 후보 · 진행 현황 · 재해 복구 점검 · 회차 · 복원 검증. (정정 — 반증 S-1: 처음 머리말은 '모든 Bareos GET' 이라 적었으나 사실이 아니다.
 *     toolsPerm 현황 화면(bareos-summary · bareos-detail · policy · pools · backup-*)은 v2.743 규약대로 데모 = operator 판본이라 Director · 잡 · 그룹 이름이
 *     그대로 보인다 — 그 화면에서 이번에 고친 것은 포탈 계정 이름뿐(관리자 판본만 — v2.901 S3 · 아래 'S-1 후속'). 이름 노출은 사용자 결정 사항.)
 *     Director 에 실시간으로 묻는 GET(그룹 편집 목록 · 이력 · 복원 지점)은
 *     기존 규칙 그대로 403 demoGuest(readDirector({ demoOnly }) — 접속 0 · bareosRoutes ⑦ · bareosGroups2830 ② H1).
 *     데모 Director = 데모 모드(mock ∧ 사람 Director 0개)일 때 effectiveSettings 가 만든 메모리 Director. 사람이 하나라도 등록하면 데모 계정에 Director 는 0개다.
 *     관리자 판본은 그대로(같은 응답에 카나리가 남아 있는지 대조) · operator 는 그대로 403(adminOnly).
 *  ② Veeam EM(도구 키 backup-em — toolsPerm · 전체 범위): 비관리자 판본(operator · 데모 — v2.743 데모 = operator 판본)의 수집 상태 오류 문구에
 *     EM 주소가 실렸다('10.66.40.40:9398 연결이 거부되었습니다'). 같은 모듈의 형제 출구(veeam/em/sources.js — 백업 현황의 EM 출처)는
 *     이미 비관리자에게 고정 문구(EM_FAIL_TEXT)를 보낸다 — 같은 문구로. 세션 상세(실시간 EM 조회)는 데모 계정이 사람이 등록한 EM 에 닿지 않게 403.
 *  ③ 리소스 적정성 화면 안내 줄(과 ① 의 화면 안내 줄)은 웹 시험(web/src/views/demoViews1127.test.js).
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TMP_DIRS = [];
const tmpDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TMP_DIRS.push(d); return d; };
after(() => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } } });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../src');
const J = (p) => JSON.stringify(path.join(SRC, p));
const HUMAN_DIR_GONE = 'dir_0a1b2c3d4e';   // 지운 사람 Director 의 id 모양(dir_ + 16진 10자 — settings.addDirector 와 같은 모양)

/* ─────────────────────────── ① 순수 판정 ─────────────────────────── */

test('① 순수 — demoDirectorSettings: 데모 모드면 그대로, 아니면 Director · 매핑 0개(뺀 수) · id 모양으로 가르지 않는다', async () => {
  const { demoDirectorSettings, ownerDirectorId, directorIdSet } = await import('../src/bareos/demoView.js');
  const s = { version: 2, defaults: { level: 'Full' }, directors: [{ id: 'dir_demo_1', name: 'a' }, { id: 'dir_abc', name: 'bd-realq' }], sites: [{ vcenterId: 'vc1', directorId: 'dir_abc' }] };
  const on = demoDirectorSettings(s, true);
  assert.deepEqual(on.settings.directors.map((d) => d.id), ['dir_demo_1', 'dir_abc']);
  assert.deepEqual(on.omitted, { directors: 0, sites: 0 });
  const off = demoDirectorSettings(s, false);
  assert.deepEqual(off.settings.directors, []);
  assert.deepEqual(off.settings.sites, []);
  assert.deepEqual(off.settings.defaults, { level: 'Full' }, '공통 기본값은 남긴다(Director 정보가 아니다)');
  assert.deepEqual(off.omitted, { directors: 2, sites: 1 }, '사람 설정 안의 dir_demo_ 모양 id 도 사람 것(설정 복원 · 손편집) — 모양으로 가르지 않는다');
  for (const bad of [undefined, 'true', 1, null]) assert.deepEqual(demoDirectorSettings(s, bad).settings.directors, [], `demoActive=${String(bad)} 은 데모 모드가 아니다(fail-closed)`);
  assert.deepEqual(demoDirectorSettings(null, false).omitted, { directors: 0, sites: 0 });
  assert.deepEqual(demoDirectorSettings({ directors: 'x', sites: null }, false).settings.directors, []);
  // 소유 Director — 저장된 id 만. 없으면(옛 기록 · 손편집) 모른다 — 지금 매핑으로 짐작하지 않는다(반증 N-3: 사람 Director 를 모두 지워 데모 모드가 되면
  //   사람이 만든 옛 그룹이 데모 매핑으로 풀려 데모 계정에 보였다 — '모르면 빼는 쪽')
  assert.equal(ownerDirectorId({ directorId: 'dir_x', vcenterId: 'vc1' }, s), 'dir_x');
  assert.equal(ownerDirectorId({ directorId: '', vcenterId: 'vc1' }, s), '', '매핑된 vCenter 여도 저장 id 가 없으면 모른다');
  assert.equal(ownerDirectorId({ vcenterId: 'vc1' }, s), '');
  assert.equal(ownerDirectorId({ vcenterId: 'vc9' }, s), '');
  assert.equal(ownerDirectorId({ directorId: ['dir_x'], vcenterId: 'vc9' }, s), '', '글자가 아닌 id 는 없는 것으로');
  assert.equal(ownerDirectorId(null, s), '');
  assert.deepEqual([...directorIdSet(s)], ['dir_demo_1', 'dir_abc']);
  assert.deepEqual([...directorIdSet(null)], []);
});

test('② 순수 — emStatusForViewer: 관리자는 그대로, 비관리자는 오류 · 항목 사유 · 인증 정지 사유를 고정 문구로, 노트는 EM 주소를 지운다', async () => {
  const { emStatusForViewer, EM_FAIL_TEXT, EM_SECTION_FAIL_TEXT } = await import('../src/veeam/em/view.js');
  const raw = '10.66.40.40:9398 연결이 거부되었습니다 — 장비가 꺼져 있거나 그 포트를 듣지 않습니다 (ECONNREFUSED)';
  const st = { ok: false, ts: 1, error: raw, kind: '', authStop: { at: 1, reason: `인증 실패 ${raw}` }, lastOkTs: 0, stale: true,
    sections: { jobs: { ok: false, reason: raw, status: 502 }, overview: { ok: true } }, notes: [`복제 작업 세션은 읽지 못했습니다(백업 세션만): ${raw}`, 'em01.corp 메모'] };
  assert.equal(emStatusForViewer(st, { admin: true, hosts: ['10.66.40.40'] }), st, '관리자 판본은 같은 객체(무변경)');
  const v = emStatusForViewer(st, { admin: false, hosts: ['10.66.40.40', 'EM01.Corp'] });
  assert.equal(v.error, EM_SECTION_FAIL_TEXT, 'G7 후속 N-2: 화면이 \'마지막 수집 실패 — …\' 로 잇는다 — 오류 칸도 앞뒤에 붙는 짧은 사유 하나');
  assert.equal(v.authStop.reason, '인증 실패');
  assert.equal(v.authStop.at, 1);
  assert.deepEqual(v.sections.overview, { ok: true });
  assert.equal(v.sections.jobs.reason, EM_SECTION_FAIL_TEXT);
  assert.equal(v.sections.jobs.status, 502);
  assert.equal(JSON.stringify(v).includes('10.66.40.40'), false, JSON.stringify(v));
  assert.equal(JSON.stringify(v).toLowerCase().includes('em01.corp'), false, '등록부 표기(EM01.Corp)와 fetch 가 쓰는 소문자 표기 둘 다(addressMask hostVariants)');
  assert.ok(v.notes[0].startsWith('복제 작업 세션은 읽지 못했습니다'), '노트는 지우지 않고 주소만');
  assert.equal(st.error, raw, '원본을 바꾸지 않는다');
  assert.equal(emStatusForViewer({ ok: true, error: '', sections: {}, notes: [] }, { admin: false }).error, '', '오류 없음은 빈 칸 그대로');
  assert.equal(emStatusForViewer(null, { admin: false }), null);
  for (const t of [EM_FAIL_TEXT, EM_SECTION_FAIL_TEXT]) assert.equal(/`/.test(t), false);
  // G7 후속 N-2(반증 — 판독): 화면은 '작업 목록을 읽지 못했습니다 — {사유}.' · '마지막 수집 실패 — {오류} · 아래 값은…' 으로 잇는다.
  //   사유 칸 문구가 '읽지 못했습니다' 로 시작하거나 마침표로 끝나면 '읽지 못했습니다 — 읽지 못했습니다 … 있습니다..' 가 된다.
  assert.equal(/읽지 못했습니다/.test(EM_SECTION_FAIL_TEXT), false, EM_SECTION_FAIL_TEXT);
  assert.equal(/[.。]\s*$/.test(EM_SECTION_FAIL_TEXT), false, '사유 칸 문구는 마침표로 끝나지 않는다(화면이 붙인다)');
  const { EM_FAIL_TEXT: srcText } = await import('../src/veeam/em/sources.js');
  assert.equal(srcText, EM_FAIL_TEXT, '형제 출구(백업 현황 EM 출처)와 같은 문구 하나');
});

/* ─────────────────────────── 실 라우터 하네스 ─────────────────────────── */

function harnessScript(phase) {
  return `
    const fs = await import('node:fs');
    const realFetch = globalThis.fetch;
    const fetchLog = [];
    // 바깥(127.0.0.1 밖)으로 나가는 fetch 는 기록하고 연결 거부로 끝낸다 — 사람이 등록한 EM(10.66.40.40)에 닿는지 센다
    // emMode 'partial' — EM 이 로그인 · VM 별 기록에는 답하고 세션 머리만 연결 거부(세션 상세의 부분 성공 · errors.head 에 접속 오류 원문)
    let emMode = 'refuse';
    const refused = () => { const cause = Object.assign(new Error('connect ECONNREFUSED 10.66.40.40:9398'), { code: 'ECONNREFUSED', errno: -111, syscall: 'connect', address: '10.66.40.40', port: 9398 });
      return Object.assign(new TypeError('fetch failed'), { cause }); };
    const jres = (b, st = 200, h = {}) => new Response(JSON.stringify(b), { status: st, headers: { 'content-type': 'application/json', ...h } });
    globalThis.fetch = async (u, o) => {
      const s = String(u && u.url ? u.url : u);
      if (s.startsWith('http://127.0.0.1:')) return realFetch(u, o);
      fetchLog.push(s);
      if (emMode === 'partial') {
        const pth = new URL(s).pathname;
        if (pth === '/api/sessionMngr/') return jres({ SessionId: 'L1' }, 201, { 'X-RestSvcSessionId': 'sid-1' });
        if (pth.endsWith('/taskSessions')) return jres({ BackupTaskSessions: [{ VmDisplayName: 'web-realq', Result: 'Failed', Reason: 'snapshot failed' }] });
        if (pth.startsWith('/api/logonSessions/')) return new Response(null, { status: 204 });
      }
      throw refused();
    };
    const express = (await import('express')).default;
    const auth = await import(${J('auth/auth.js')});
    const { store } = await import(${J('store.js')});
    await store.refresh();
    const snap = store.get();
    const vcs = (snap.vcenters || []).map((v) => String(v.id));
    const VC0 = vcs[0];
    const vmsOf = (vc) => (snap.vms || []).filter((v) => v.vcenterId === vc && v.template !== true && !/^vcls/i.test(String(v.name || '')));
    const V0 = vmsOf(VC0);
    const VC1 = vcs.find((v) => v !== VC0);   // 매핑하지 않은 vCenter(사람 Director 설치본) — 데모 판본 응답이 매핑된 VC0 과 같아야 한다(반증 N-1)
    const seeds = {}; const ids = {};
    const tryi = async (k, f) => { try { const r = await f(); seeds[k] = 'ok'; return r; } catch (e) { seeds[k] = 'ERR ' + (e && e.message); return null; } };
    const ST = await import(${J('bareos/settings.js')});
    const BR = await import(${J('bareos/registry.js')});
    const G = await import(${J('bareos/groups.js')});
    const DR = await import(${J('bareos/drRunner.js')});
    const SVC = await import(${J('bareos/service.js')});
    const sched = { enabled: false, time: '02:00' };
    const SESS_UID = 'urn:veeam:BackupJobSession:3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c';
    const job = (vm, o) => BR.addJob({ vcenterId: o.vc || VC0, vmId: vm.id, vmName: vm.name, dc: '', folder: '', directorId: o.dir, bareosJob: o.name, client: o.client, storage: 'File', pool: 'Full', schedule: 'Daily', level: 'Incremental', createdBy: o.by, demo: !!o.demo });
    const rvState = (runs, weeks) => fs.writeFileSync(process.env.CONFIG_DIR + '/bareos-rehearsal-state.json', JSON.stringify({ weeks, lastAt: {}, triedAt: {}, runs }));
    ${phase === 'human' ? `
    // ── 사람이 등록한 Director(bd-realq) · 매핑 · 대상 · 그룹 · 재해 복구 회차 · 복원 검증 기록 · 조회 실패 — 데모 모드가 아니다
    await tryi('dir', async () => { ids.dir = ST.addDirector({ name: 'bd-realq', host: '10.66.16.16', consoleName: 'bdconsoleuserQ', password: 'pw-BD-qq' }).director.id; });
    await tryi('site', async () => ST.saveSettings({ sites: [{ vcenterId: VC0, directorId: ids.dir, client: 'cl-realq-fd', storage: 'File', pool: 'Full' }] }));
    await tryi('hjob', async () => { const j = job(V0[2], { dir: ids.dir, name: 'bj-realq', client: 'cl-realq-fd', by: 'bjbyuserq' }); ids.hjob = j.id;
      BR.markPending(j.id, { jobid: 777, level: 'I', by: 'pendbyuserq' });
      BR.addRestore(j.id, { verify: true, mode: 'newVm', target: { name: 'rvnew-realq' }, by: 'rvbyuserq', client: 'cl-realq-fd', rehearsal: 'rv-q1' }); });
    await tryi('djob', async () => { ids.djob = job(V0[3], { dir: 'dir_demo_1', name: 'bj-mockdemo', client: 'mockdemo-fd', by: 'bjdemouserq', demo: true }).id; });
    // G7 후속 S-1: 백업 표시(방식 bareos — Bareos 현황 행의 재료 · 표시한 포탈 계정 'markbyuserq') — 백업 현황 법인별 화면의 m.by
    await tryi('marks', async () => { const M = await import(${J('veeam/backupMarks.js')});
      const r = M.setMarks([V0[2], V0[4]].map((v) => ({ id: v.id, name: v.name, vcenterId: VC0 })), { method: 'bareos', crit: 'high' }, { username: 'markbyuserq' }); if (!r.ok) throw new Error(r.reason); });
    // G7 후속 S-3: 사람 Director 에 실제로 돌았던 사전 점검 기록(bareos/health.js 'dir' 항목의 실제 세부 문구 모양 — 주소 · 이름은 싣지 않는다)
    await tryi('health', async () => fs.writeFileSync(process.env.CONFIG_DIR + '/bareos-health-state.json', JSON.stringify({ corps: { [VC0]: { directorId: ids.dir, directorName: 'bd-realq', at: Date.now() - 60e3, from: 'central', verdict: 'bad',
      items: [{ key: 'dir', status: 'bad', detail: '접속 실패(connect)' }] } }, disks: {}, mail: {} })));
    await tryi('grpHuman', async () => G.addGroup({ name: 'grp-realq', vcenterId: VC0, vmIds: [V0[4].id], schedule: sched }, { by: 'grpuserq', directorId: ids.dir }));
    await tryi('grpLegacy', async () => G.addGroup({ name: 'grp-q', vcenterId: VC0, vmIds: [V0[5].id], schedule: sched }, { by: 'grpuserq' }));
    await tryi('grpDemoLeft', async () => G.addGroup({ name: 'grp-mockdemo', vcenterId: VC0, vmIds: [V0[6].id], schedule: sched }, { by: 'grpuserq', directorId: 'dir_demo_1' }));
    await tryi('drRun', async () => DR.createRun({ vcenterId: VC0, directorId: ids.dir, by: 'drbyuserq', waves: [{ name: 'wave-realq', concurrency: 1, items: [{ id: ids.hjob, jobid: 501, newVm: { name: 'nvm-realq' } }] }] }));
    await tryi('rvState', async () => rvState([{ id: 'rv-q1', directorId: ids.dir, at: Date.now() - 3600e3, trigger: 'manual', reason: '', items: [{ jobId: ids.hjob, vmName: 'rvvm-realq', ok: false, reason: 'rsn-realq' }] },
      { id: 'rv-d1', directorId: 'dir_demo_1', at: Date.now() - 7200e3, trigger: 'timer', reason: '', items: [] }], { [ids.dir]: '2026-11-28', dir_demo_1: '2026-11-21' }));
    await tryi('poll', async () => {
      const { BareosConsoleError } = await import(${J('bareos/console.js')});
      SVC._setSessionFactoryForTest(async () => { throw new BareosConsoleError('connect', '10.66.16.16:9101 연결이 거부되었습니다 (ECONNREFUSED)'); });
      try { const p = await (await import(${J('bareos/poller.js')})).pollOnce({ trigger: 'manual' }); ids.pollErr = String(p.error || ''); ids.pollDirs = Object.keys(p.directors || {}); }
      finally { SVC._setSessionFactoryForTest(null); }
    });
    // ── Veeam EM — 사람이 등록한 EM(em-realq · 10.66.40.40): 성공 한 번(세션 uid) 뒤 연결 거부(describeFetchError 문구 그대로)
    await tryi('em', async () => {
      const EMR = await import(${J('veeam/em/registry.js')}); const EMS = await import(${J('veeam/em/store.js')});
      const { describeFetchError } = await import(${J('storage/collectors/netError.js')});
      const em = EMR.saveEm({ name: 'em-realq', host: '10.66.40.40', username: 'emuserQ', password: 'pw-EM-qq' }); ids.em = em.id;
      const target = EMR.emFingerprint(EMR.getEmWithSecret(em.id));
      const cause = Object.assign(new Error('connect ECONNREFUSED 10.66.40.40:9398'), { code: 'ECONNREFUSED' });
      const msg = describeFetchError(Object.assign(new TypeError('fetch failed'), { cause }), { host: '10.66.40.40', port: 9398 });
      ids.emErr = msg;
      // 성공 수집(항목 하나는 실패 — 부분 실패의 항목 사유 · 노트에도 같은 문구가 실린다) 뒤 전체 실패. 화면의 항목 · 노트는 마지막 성공 결과에서 온다(emView)
      EMS.putEmResult(em.id, { ok: true, ts: Date.now() - 3600e3, ms: 1, target, error: '', sections: { overview: { ok: true }, jobs: { ok: false, reason: msg } }, notes: ['복제 작업 세션은 읽지 못했습니다(백업 세션만): ' + msg],
        sessions: { recentBad: [{ uid: SESS_UID, name: 'job-q', server: 'vbr-q', result: 'Failed', at: Date.now() - 3600e3 }] } });
      EMS.putEmResult(em.id, { ok: false, ts: Date.now(), ms: 1, target, error: msg, kind: '', sections: {}, notes: [] });
    });
    ` : `
    // ── 데모 모드(사람 Director 0개): 데모 Director 의 그룹 · 회차는 보이고, 지운 사람 Director(${HUMAN_DIR_GONE})의 것은 뺀다
    const eff = SVC.effectiveSettings();
    const site0 = eff.sites.find((s) => s.vcenterId === VC0);
    ids.dd = site0 && site0.directorId;
    ids.demoDirs = eff.directors.map((d) => d.id);
    await tryi('djob', async () => { ids.djob = job(V0[3], { dir: ids.dd, name: 'bj-mockdemo', client: 'mockdemo-fd', by: 'bjdemouserq', demo: true }).id;
      BR.markPending(ids.djob, { jobid: 601, level: 'I', by: 'pendbyuserq' }); });   // 진행 현황의 실행 행(그룹 이름 칸 — 아래 지운 Director 그룹이 이 VM 을 품는다)
    await tryi('goneJob', async () => { ids.gjob = job(vmsOf(VC1)[2], { vc: VC1, dir: '${HUMAN_DIR_GONE}', name: 'bj-gone-realq', client: 'cl-gone-realq', by: 'bjbyuserq' }).id; });
    await tryi('grpDemo', async () => G.addGroup({ name: 'grp-mockdemo', vcenterId: VC0, vmIds: [V0[4].id], schedule: sched }, { by: 'grpuserq', directorId: ids.dd }));
    await tryi('grpLegacy', async () => G.addGroup({ name: 'grp-legacy', vcenterId: VC0, vmIds: [V0[5].id], schedule: sched }, { by: 'grpuserq' }));
    // 스케줄을 켠다 — 목록의 '적용 정책' 칸이 그룹 이름을 싣는 조건(bareos/policy.js — 스케줄 러너는 index.js 만 띄운다 · 이 하네스는 띄우지 않는다)
    await tryi('grpGone', async () => G.addGroup({ name: 'gone-realq', vcenterId: VC0, vmIds: [V0[6].id, V0[3].id], schedule: { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], time: '02:10', level: 'Incremental' } }, { by: 'grpuserq', directorId: '${HUMAN_DIR_GONE}' }));
    await tryi('drDemo', async () => DR.createRun({ vcenterId: VC0, directorId: ids.dd, by: 'drbyuserq', waves: [{ name: 'wave-demo', concurrency: 1, items: [{ id: ids.djob, jobid: 501, newVm: { name: 'nvm-demo' } }] }] }));
    await tryi('drGone', async () => DR.createRun({ vcenterId: VC1, directorId: '${HUMAN_DIR_GONE}', by: 'drbyuserq', waves: [{ name: 'wave-realq', concurrency: 1, items: [{ id: ids.gjob, jobid: 502, newVm: { name: 'nvm-realq' } }] }] }));
    await tryi('rvState', async () => rvState([{ id: 'rv-d1', directorId: ids.dd, at: Date.now() - 3600e3, trigger: 'timer', reason: '', items: [] },
      { id: 'rv-g1', directorId: '${HUMAN_DIR_GONE}', at: Date.now() - 7200e3, trigger: 'manual', reason: '', items: [{ jobId: ids.gjob, vmName: 'rvvm-realq', ok: false, reason: 'rsn-realq' }] }],
      { [ids.dd]: '2026-11-28', '${HUMAN_DIR_GONE}': '2026-11-21' }));
    `}
    const mk = (u) => auth.createUser(u, { trusted: true });
    mk({ username: 'fadm', role: 'admin', password: 'Passw0rd!long1' });
    mk({ username: 'oper', role: 'operator', password: 'Passw0rd!long1' });
    const tok = (name) => { const u = auth.getUser(name); const sid = 'sid-' + name; const exp = Math.floor(Date.now() / 1000) + 3600;
      const t = auth.signToken({ sub: name, role: u.role, name: u.name || name, src: 'local', tv: u.tokenVersion || 0, sid }, { exp });
      auth.noteIssuedSession({ sub: name, sid, exp }); return t; };
    const TOK = { demo: tok(auth.DEMO_USERNAME), fadm: tok('fadm'), oper: tok('oper') };
    const R = ${JSON.stringify(path.join(SRC, 'routes') + '/')};
    const app = express(); app.use(express.json({ limit: '2mb' }));
    app.use('/api', auth.authMiddleware, auth.requireEnrolled, (await import(R + 'api.js')).api);
    app.use((err, req, res, _n) => res.status(500).json({ err: String(err?.message || err) }));
    const srv = app.listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
    const base = 'http://127.0.0.1:' + srv.address().port;
    const call = async (who, p) => {
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 30000);
      try { const r = await realFetch(base + p, { headers: { authorization: 'Bearer ' + TOK[who] }, signal: ac.signal }); const txt = await r.text(); let body = null; try { body = JSON.parse(txt); } catch { body = null; }
        return { st: r.status, txt, body }; }
      catch (e) { return { st: -1, txt: String(e.message), body: null }; } finally { clearTimeout(t); }
    };
    const E = encodeURIComponent;
    const P = {
      list: '/api/tools/bareos-backup', tree: '/api/tools/bareos-backup/groups/tree?vcenterId=' + E(VC0), options: '/api/tools/bareos-backup/groups/options?vcenterId=' + E(VC0),
      cand: '/api/tools/bareos-backup/vm-candidates?vcenterId=' + E(VC0), live: '/api/tools/bareos-backup/live', drCheck: '/api/tools/bareos-backup/dr/check?vcenterId=' + E(VC0),
      drRuns: '/api/tools/bareos-backup/dr/runs', rehearsal: '/api/tools/bareos-backup/rehearsal', folders: '/api/tools/bareos-backup/restore-folders',
    };
    if (ids.hjob) { P.hHistory = '/api/tools/bareos-backup/jobs/' + E(ids.hjob) + '/history'; P.hPoints = '/api/tools/bareos-backup/jobs/' + E(ids.hjob) + '/restore-points'; }
    if (ids.em) { P.em = '/api/tools/backup-em'; }
    if (${JSON.stringify(phase)} === 'human') {
      // G7 후속 S-2 · N-1: 매핑하지 않은 vCenter 의 같은 조회(데모 판본은 매핑된 VC0 과 같은 중립 응답이어야 한다)
      Object.assign(P, { candVc1: '/api/tools/bareos-backup/vm-candidates?vcenterId=' + E(VC1), drCheckVc1: '/api/tools/bareos-backup/dr/check?vcenterId=' + E(VC1),
        optionsVc1: '/api/tools/bareos-backup/groups/options?vcenterId=' + E(VC1), treeVc1: '/api/tools/bareos-backup/groups/tree?vcenterId=' + E(VC1) });
      // G7 후속 S-1: toolsPerm 현황 화면(operator · 데모 = operator 판본) — 포탈 계정 이름은 관리자 판본만
      Object.assign(P, { bView: '/api/tools/bareos-detail?vcenterId=' + E(VC0), bSum: '/api/tools/bareos-summary', bPolicy: '/api/tools/bareos-summary/policy', bPools: '/api/tools/bareos-summary/pools',
        vDetail: '/api/tools/backup-detail?vcenterId=' + E(VC0), vSum: '/api/tools/backup-summary', vErr: '/api/tools/backup-summary/errors?days=7', vSched: '/api/tools/backup-summary/schedule' });
      // G7 후속 S-3: 포탈 점검 › 법인별 실환경 확인(adminOnly — 데모 계정은 관리자 문맥)
      P.field = '/api/tools/portal-check/field';
    }
    const views = {};
    // 순서: 관리자 → 데모 → operator → 관리자(응답 캐시가 판본을 섞지 않는지 — 목록 · 진행 현황은 memoJson)
    for (const [k, p] of Object.entries(P)) views[k] = { fadm: await call('fadm', p), demo: await call('demo', p), oper: await call('oper', p), fadm2: await call('fadm', p) };
    const out = { phase: ${JSON.stringify(phase)}, seeds, ids, vcs, views, paths: P };
    if (P.field) {
      // 데모 판본의 기대값 — 같은 원천의 사전 점검 라우트(/bareos-backup/health)가 데모 계정에 주는 합성 값(demoHealth)을 같은 판정(judgeBareosDir)에 넣은 것
      const JD = await import(${J('fieldcheck/judge.js')}); const HL = await import(${J('bareos/health.js')});
      const corp = HL.demoHealth(snap.vcenters || []).corps.find((c) => c.vcenterId === VC0) || null;
      out.expectDemoDir = JD.judgeBareosDir({ corp });
    }
    if (${JSON.stringify(phase)} === 'demoActive') {
      // G7 후속 M-1 · N-2: 순수 데모 모드(사람 EM 0개 — 데모 EM 합성) — EM 탭 · 데모 EM 세션 상세
      const tab = { fadm: await call('fadm', '/api/tools/backup-em'), demo: await call('demo', '/api/tools/backup-em'), oper: await call('oper', '/api/tools/backup-em') };
      const e1 = ((tab.demo.body && tab.demo.body.ems) || []).find((x) => x.id === 'mock-em-1');
      const uid = (e1 && e1.data && e1.data.sessions && (e1.data.sessions.recentBad || [])[0] || {}).uid || '';
      const sp = '/api/tools/backup-em/session?em=mock-em-1&uid=' + E(uid || 'x');
      const n0 = fetchLog.length;
      const session = { demo: await call('demo', sp), oper: await call('oper', sp), fadm: await call('fadm', sp) };
      out.demoEm = { tab, uid, session, fetches: fetchLog.slice(n0) };
      // 화면 후속 반증 2회차 N-b: 순수 데모 모드의 포탈 점검 Bareos 칸 — 사전 점검 라우트(/health)가 모든 계정에 합성 값(demoHealth — 앞 12개 법인)을 주고,
      // 데모 설정(effectiveSettings — 데모 Director 매핑)은 그보다 많은 vCenter 를 매핑한다. 기대값은 같은 원천(합성 기록 · 데모 매핑)을 같은 판정에 넣은 것.
      const FP = '/api/tools/portal-check/field';
      out.demoField = { demo: await call('demo', FP), fadm: await call('fadm', FP), oper: await call('oper', FP) };
      const JDa = await import(${J('fieldcheck/judge.js')}); const HLa = await import(${J('bareos/health.js')}); const DVa = await import(${J('bareos/demoView.js')});
      const dcorps = HLa.demoHealth(snap.vcenters || []).corps;
      out.demoFieldExpect = { corpIds: dcorps.map((c) => c.vcenterId), mapped: DVa.demoDirectorSettings(SVC.effectiveSettings(), true).settings.sites.map((x) => x.vcenterId),
        byCorp: Object.fromEntries(dcorps.map((c) => [c.vcenterId, JDa.judgeBareosDir({ corp: c })])) };
    }
    if (ids.em) {
      const sp = '/api/tools/backup-em/session?em=' + E(ids.em) + '&uid=' + E(SESS_UID);
      const n0 = fetchLog.length; const demoSess = await call('demo', sp); const demoFetches = fetchLog.slice(n0);
      const operSess = await call('oper', sp); const fadmSess = await call('fadm', sp);
      out.session = { demo: demoSess, demoFetches, oper: operSess, fadm: fadmSess, fetchLog: fetchLog.slice() };
      // 화면 후속 반증 2회차 N-d(변이 C7): 사람 EM 이 있는 설치에서는 데모 EM id 라도 합성 상세를 주지 않는다(EM 탭도 데모 EM 을 싣지 않는다 — 같은 조건)
      const nm = fetchLog.length;
      out.session.demoMockId = await call('demo', '/api/tools/backup-em/session?em=mock-em-1&uid=' + E(SESS_UID)); out.session.demoMockIdFetches = fetchLog.slice(nm);
      out.session.tabDemoIds = (((await call('demo', '/api/tools/backup-em')).body || {}).ems || []).map((x) => x.id);
      // 인증 정지(사유 = 접속 오류 원문) — 409 사유: operator 는 고정 문구 · 관리자는 원문
      const { emAuthGuard } = await import(${J('veeam/em/poller.js')});
      const ERg = await import(${J('veeam/em/registry.js')});
      emAuthGuard.markAuthStopped(ids.em, ERg.getEmWithSecret(ids.em), '10.66.40.40:9398 인증 거부 원문');
      out.session.stopOper = await call('oper', sp); out.session.stopFadm = await call('fadm', sp);
      emAuthGuard.clearAuthStop(ids.em);
      // 부분 성공 — operator(새로 읽음) → 관리자(캐시) → operator(캐시): 항목 오류는 비관리자 판본에서 고정 문구
      emMode = 'partial';
      out.session.partOper = await call('oper', sp); out.session.partFadm = await call('fadm', sp); out.session.partOper2 = await call('oper', sp);
      emMode = 'refuse';
    }
    if (${JSON.stringify(phase)} === 'human' && P.field) {
      // 화면 반증 3회차 S3-1 · S3-2 · N3-3(맨 끝 — 다른 측정에 영향 없게): 사람 Director 를 합성 12개 밖(마지막) vCenter 에도 매핑한다.
      //   관리자 = 실제 설정(매핑됐고 사전 점검 기록 없음 → 대기) · 데모 계정 = 가린 판본(매핑 0개 → 13번째 이후는 '매핑되지 않았습니다' — 사람 매핑 위치가 드러나지 않는다)
      const FAR = vcs[vcs.length - 1];
      await tryi('dirFar', async () => { ids.dirFar = ST.addDirector({ name: 'bd-farq', host: '10.66.16.17', consoleName: 'bdconsoleuserF', password: 'pw-BD-ff' }).director.id; });
      await tryi('siteFar', async () => ST.saveSettings({ sites: [{ vcenterId: VC0, directorId: ids.dir, client: 'cl-realq-fd', storage: 'File', pool: 'Full' },
        { vcenterId: FAR, directorId: ids.dirFar, client: 'cl-farq-fd', storage: 'File', pool: 'Full' }] }));
      const HLf = await import(${J('bareos/health.js')});
      out.far = { vc: FAR, idx: vcs.indexOf(FAR), demoCorpIds: HLf.demoHealth(snap.vcenters || []).corps.map((c) => c.vcenterId), adminCorpIds: HLf.healthView().corps.map((c) => c.vcenterId),
        mapped: [...(HLf.mappedVcenterIds() || [])], fadm: await call('fadm', P.field), demo: await call('demo', P.field) };
      // 설정을 못 읽으면(읽기 오류 — 그 자리가 폴더) 관리자 = '모름'(매핑되지 않았다고 단정하지 않는다) · 데모 계정은 그 상태를 받지 않는다.
      //   목 모드에서는 못 읽은 설정(Director 0개)이 순수 데모 모드로 읽힌다(service.isDemoActive — 기존 동작 · 목 한정) — 운영 설치(비목)를 흉내 내려고
      //   시험용 세션 팩토리를 세워 데모 모드를 끈다(이 호출은 Director 에 접속하지 않는다 — 팩토리는 던진다).
      const bf = process.env.CONFIG_DIR + '/bareos.json';
      fs.renameSync(bf, bf + '.bak'); fs.mkdirSync(bf); ST._resetForTest();
      SVC._setSessionFactoryForTest(async () => { throw new Error('시험: 접속하지 않는다'); });
      out.far.unreadable = { err: !!ST.settingsLoadError(), demoActive: SVC.isDemoActive(), fadm: await call('fadm', P.field), demo: await call('demo', P.field) };
      SVC._setSessionFactoryForTest(null);
      fs.rmdirSync(bf); fs.renameSync(bf + '.bak', bf); ST._resetForTest();
    }
    srv.close();
    fs.writeFileSync(process.env.CONFIG_DIR + '/harness-out.json', JSON.stringify(out));
    console.log('@@done');
    process.exit(0);`;
}

function runHarness(phase) {
  const dir = tmpDir(`sec1127g7v-${phase}-`);
  const r = spawnSync(process.execPath, ['--input-type=module', '--experimental-sqlite', '-e', harnessScript(phase)], {
    env: { ...process.env, CONFIG_DIR: dir, DATA_SOURCE: 'mock', AUTH_ENABLED: 'true', AUTH_SECRET: 'x'.repeat(40), OTP_ROLE_ENFORCE: 'false', SETTINGS_OWNERS: 'fadm' },
    encoding: 'utf8', cwd: path.resolve(SRC, '..'), timeout: 300_000, maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(r.status, 0, (r.stderr || '').slice(-3000));
  assert.ok(r.stdout.includes('@@done'), r.stdout.slice(-600) + (r.stderr || '').slice(-600));
  return JSON.parse(fs.readFileSync(path.join(dir, 'harness-out.json'), 'utf8'));
}
const H = {};
const harness = (phase) => (H[phase] ||= runHarness(phase));

// 사람이 등록한 Director 쪽 카나리(이름 · id · 주소 · 콘솔 · FD · 그룹 · 회차 · 검증 · 계정)
const humanCanaries = (h) => ['bd-realq', h.ids.dir, '10.66.16.16', 'bdconsoleuser', 'cl-realq', 'bj-realq', 'grp-realq', '"grp-q"', 'grp-mockdemo', 'grpuserq',
  'wave-realq', 'nvm-realq', 'drbyuserq', 'rvvm-realq', 'rsn-realq', 'rvnew-realq', 'pendbyuserq', 'bjbyuserq'].filter(Boolean);
const lc = (s) => String(s || '').toLowerCase();

test('① 하네스 시드 — 사람 Director · 매핑 · 대상 · 그룹 3개 · 재해 복구 회차 · 검증 기록 · 조회 실패 · EM 이 모두 들어갔다', () => {
  const h = harness('human');
  for (const [k, v] of Object.entries(h.seeds)) assert.equal(v, 'ok', `시드 ${k}: ${v}`);
  assert.ok(h.ids.dir && h.ids.dir.startsWith('dir_') && !h.ids.dir.startsWith('dir_demo_'), h.ids.dir);
  assert.ok(h.ids.pollDirs.includes(h.ids.dir), '폴러가 사람 Director 의 상태를 남겼다(조회 실패 칩의 재료)');
  assert.match(h.ids.pollErr, /bd-realq/, '폴러 합계 오류 문구에 Director 이름이 실린다(가림 대상)');
  assert.match(h.ids.emErr, /10\.66\.40\.40:9398 연결이 거부되었습니다/, 'EM 실패 문구는 실제 수집과 같은 모양(describeFetchError)');
});

test('① Bareos 사람 Director 설치본 — 데모 계정의 Bareos GET 어디에도 사람 Director 쪽 값이 없다 · 관리자는 그대로 · operator 403', () => {
  const h = harness('human');
  const C = humanCanaries(h);
  for (const k of ['list', 'tree', 'options', 'cand', 'live', 'drCheck', 'drRuns', 'rehearsal', 'folders', 'hHistory', 'hPoints']) {
    const v = h.views[k];
    assert.ok(v, k);
    const t = lc(v.demo.txt);
    const leaked = C.filter((c) => t.includes(lc(c)));
    assert.deepEqual(leaked, [], `${h.paths[k]} 데모 ${v.demo.st}: ${v.demo.txt.slice(0, 300)}`);
    assert.equal(v.oper.st, 403, `${k} operator 는 adminOnly 403 그대로`);
  }
  // 관리자 판본은 그대로(캐시 앞뒤 모두)
  const must = { list: ['bd-realq', '10.66.16.16', 'bj-realq'], tree: ['grp-realq', '"grp-q"', 'grp-mockdemo', 'bd-realq'], cand: ['bd-realq'], live: ['cl-realq', 'bd-realq'],
    drCheck: ['bd-realq'], drRuns: ['wave-realq', 'nvm-realq'], rehearsal: ['rsn-realq', 'rvnew-realq'] };
  for (const [k, cs] of Object.entries(must)) for (const who of ['fadm', 'fadm2']) {
    assert.equal(h.views[k][who].st, 200, `${k} ${who}`);
    for (const c of cs) assert.ok(h.views[k][who].txt.includes(c), `${k} ${who} 관리자 판본에 ${c}`);
  }
});

test('① Bareos 사람 Director 설치본 — 데모 판본의 모양(Director 0개 · 뺀 수 · 상태 · 그룹 · 회차)', () => {
  const h = harness('human');
  const V = h.views;
  const d = V.list.demo.body;
  assert.equal(V.list.demo.st, 200);
  assert.deepEqual(d.directors, []);
  assert.equal(d.demoOnly, true);
  assert.deepEqual(d.demoMasked, { jobs: 1, directors: 1 });
  assert.deepEqual(d.jobs.map((j) => j.bareosJob), ['bj-mockdemo'], '데모 대상은 그대로(L7)');
  assert.equal(d.configured, false, '보이는 Director 가 없다');
  assert.deepEqual(d.mappedVcenters, []); assert.equal(d.sitesCount, 0);
  assert.deepEqual(d.poller.directors, {}, '폴러 상태도 보이는 Director 만(범위 계정과 같은 함수)');
  assert.equal(lc(d.poller.error).includes('bd-realq'), false);
  const f = V.list.fadm.body;
  assert.equal(f.directors.length, 1); assert.equal(f.directors[0].name, 'bd-realq'); assert.equal('demoMasked' in f, false);
  // 그룹 트리 — 사람 Director(저장 id) · 옛 그룹(매핑으로 푼 Director) · 지금 설정에 없는 데모 Director 그룹 모두 뺀다
  assert.equal(V.tree.demo.st, 200);
  assert.deepEqual(V.tree.demo.body.groups, []);
  assert.deepEqual(V.tree.demo.body.demoMasked, { groups: 3, directors: 1 }); assert.equal(V.tree.demo.body.demoOnly, true);   // G7 후속 S-2: 가린 Director 수(화면이 '묶여 있지 않습니다' 대신 이 안내)
  assert.equal(V.tree.demo.body.director, null); assert.equal(V.tree.demo.body.siteDefaults, null);
  assert.equal(V.tree.fadm.body.groups.length, 3); assert.equal('demoMasked' in V.tree.fadm.body, false);
  assert.ok(V.tree.demo.body.vms.every((x) => !x.job || x.id === (V.list.demo.body.jobs[0] || {}).vmId), '트리의 잡 요약도 보이는 대상만');
  // 그룹 편집 목록(Director 카탈로그) — 기존 규칙 그대로 403 demoGuest(readDirector({ demoOnly }) · bareosGroups2830 ② H1 · '먼저 묶으세요' 같은 설정 안내를 내지 않는다)
  assert.equal(V.options.demo.st, 403, V.options.demo.txt); assert.equal(V.options.demo.body.demoGuest, true);
  // 등록 후보 — Director 없음 · 등록 표시는 보이는 대상만
  assert.equal(V.cand.demo.body.director, null); assert.equal(V.cand.demo.body.mapped, false);
  assert.equal(V.cand.demo.body.items.filter((x) => x.registered).length, 1, '데모 대상 1건만 등록으로');
  assert.equal(V.cand.fadm.body.items.filter((x) => x.registered).length, 2);
  // 진행 현황 — 법인 0개(뺀 수)
  assert.deepEqual(V.live.demo.body.corps, []); assert.deepEqual(V.live.demo.body.demoMasked, { corps: 1 });
  assert.equal(V.live.fadm.body.corps.length, 1);
  // 재해 복구 점검 — Director 없음 · 대상 수는 보이는 대상만
  assert.equal(V.drCheck.demo.body.directorId, null);
  assert.equal(V.drCheck.demo.body.counts.jobs, 1);
  assert.equal(V.drCheck.fadm.body.directorId, h.ids.dir); assert.equal(V.drCheck.fadm.body.counts.jobs, 2);
  // 재해 복구 회차 · 복원 검증 — 보이는 Director 의 것만(뺀 수)
  assert.deepEqual(V.drRuns.demo.body.runs, []); assert.deepEqual(V.drRuns.demo.body.demoMasked, { runs: 1 });
  assert.equal(V.drRuns.fadm.body.runs.length, 1);
  const rv = V.rehearsal.demo.body;
  assert.deepEqual(rv.runs, []); assert.deepEqual(rv.weeks, {}); assert.deepEqual(rv.results, []);
  assert.deepEqual(rv.demoMasked, { runs: 2 });
  assert.deepEqual((rv.vcenters || []).map((x) => x.jobs), [1], '정책 화면의 vCenter 별 대상 수도 보이는 대상만');
  assert.equal(V.rehearsal.fadm.body.runs.length, 2); assert.equal(V.rehearsal.fadm.body.results.length, 1);
  // 단건 GET(이력 · 복원 지점 — Director 에 묻는 조회) — 기존 규칙 그대로 403 demoGuest(readDirector({ demoOnly }) · bareosRoutes ⑦ · 접속 0)
  for (const k of ['hHistory', 'hPoints']) { assert.equal(V[k].demo.st, 403, V[k].demo.txt); assert.equal(V[k].demo.body.demoGuest, true, k); }
});

test('① Bareos 데모 모드(사람 Director 0개) — 데모 계정은 관리자와 같은 Director 를 보고, 지운 사람 Director 의 그룹 · 회차만 뺀다', () => {
  const h = harness('demoActive');
  for (const [k, v] of Object.entries(h.seeds)) assert.equal(v, 'ok', `시드 ${k}: ${v}`);
  const V = h.views;
  assert.ok(h.ids.dd && h.ids.dd.startsWith('dir_demo_'), h.ids.dd);
  assert.equal(V.list.demo.st, 200);
  assert.deepEqual(V.list.demo.body.directors.map((x) => x.id), V.list.fadm.body.directors.map((x) => x.id));
  assert.deepEqual(V.list.demo.body.directors.map((x) => x.id), h.ids.demoDirs);
  assert.equal(V.list.demo.body.demo, true); assert.equal(V.list.demo.body.configured, true);
  assert.equal(V.list.demo.body.demoMasked?.directors, undefined, '데모 모드에서는 뺀 Director 가 없다');
  assert.deepEqual(V.list.demo.body.mappedVcenters, V.list.fadm.body.mappedVcenters);
  // 그룹 — 데모 Director(저장 id)의 그룹은 보이고, 지운 사람 Director 의 그룹 · Director 를 모르는 옛 그룹(저장 id 없음)은 뺀다
  //   (G7 후속 N-3 — 처음 판본은 옛 그룹을 지금 매핑(데모 Director)으로 풀어 데모 계정에 보였다. 사람이 만든 그룹일 수 있다 — 모르면 뺀다)
  assert.deepEqual(V.tree.demo.body.groups.map((g) => g.name).sort(), ['grp-mockdemo']);
  assert.ok(V.tree.demo.body.groups.every((g) => g.createdBy === ''), '데모 그룹의 만든 계정은 비운다(L7 그대로)');
  assert.deepEqual(V.tree.demo.body.demoMasked, { groups: 2 });
  assert.equal(V.tree.demo.txt.includes('grp-legacy'), false);
  assert.equal(V.tree.fadm.body.groups.length, 3);
  assert.ok(V.tree.demo.body.director && V.tree.demo.body.director.id === h.ids.dd);
  assert.equal(V.options.demo.st, 200, V.options.demo.txt);
  // 재해 복구 회차 · 복원 검증
  assert.deepEqual(V.drRuns.demo.body.runs.map((r) => r.directorId), [h.ids.dd]); assert.deepEqual(V.drRuns.demo.body.demoMasked, { runs: 1 });
  assert.equal(V.drRuns.fadm.body.runs.length, 2);
  assert.deepEqual(V.rehearsal.demo.body.runs.map((r) => r.directorId), [h.ids.dd]); assert.deepEqual(Object.keys(V.rehearsal.demo.body.weeks), [h.ids.dd]);
  assert.equal(V.rehearsal.fadm.body.runs.length, 2);
  // 목록 '적용 정책' — 데모 대상 VM 을 품은 지운 Director 의 그룹(스케줄 켬)은 데모 판본의 정책 출처가 아니다(대조: 관리자 판본은 그 그룹)
  const polOf = (b) => ((b.jobs || []).find((j) => j.id === h.ids.djob) || {}).policy || null;
  assert.notEqual(polOf(V.list.demo.body)?.src?.kind, 'group', JSON.stringify(polOf(V.list.demo.body)));
  assert.equal(polOf(V.list.fadm.body)?.src?.name, 'gone-realq', '대조: 시드가 정책 출처 칸에 닿는다');
  // 진행 현황 — 데모 대상의 실행 행은 보이고, 그 VM 을 품은 지운 Director 의 그룹 이름은 싣지 않는다(대조: 관리자 행에는 그 이름)
  const rowsOf = (b) => (b.corps || []).flatMap((c) => c.rows || []);
  assert.deepEqual(rowsOf(V.live.demo.body).map((r) => r.group), [''], V.live.demo.txt.slice(0, 300));
  assert.deepEqual(rowsOf(V.live.fadm.body).map((r) => r.group), ['gone-realq'], '대조: 시드가 그룹 이름 칸에 닿는다');
  for (const k of ['tree', 'drRuns', 'rehearsal', 'list', 'live']) for (const c of ['gone-realq', 'wave-realq', 'nvm-realq', 'rsn-realq', 'rvvm-realq', 'bj-gone-realq', 'cl-gone-realq'])
    assert.equal(V[k].demo.txt.includes(c), false, `${k} 데모에 ${c}`);
});

test('② Veeam EM — 비관리자(operator · 데모) 판본의 수집 상태에 EM 주소가 없다 · 관리자는 원문 그대로', () => {
  const h = harness('human');
  const E = h.views.em;
  assert.ok(E, 'EM 시드');
  for (const who of ['oper', 'demo']) {
    assert.equal(E[who].st, 200, `${who} ${E[who].txt.slice(0, 200)}`);
    assert.equal(E[who].txt.includes('10.66.40.40'), false, `${who}: ${E[who].txt.slice(0, 400)}`);
    const em = E[who].body.ems.find((x) => x.name === 'em-realq');
    assert.ok(em && !('host' in em) && !('port' in em), '주소 칸은 예전처럼 없다(v2.788)');
    assert.equal(em.status.ok, false);
    assert.equal(em.status.error, '자세한 사유는 관리자 화면에 있습니다', 'G7 후속 N-2: 화면이 \'마지막 수집 실패 — …\' 로 잇는 짧은 사유');
    assert.equal(em.status.sections.jobs.reason, '자세한 사유는 관리자 화면에 있습니다');
    assert.ok(em.status.notes.length === 1 && !em.status.notes[0].includes('10.66.40.40'));
  }
  assert.deepEqual(E.oper.body.ems, E.demo.body.ems, '데모 = operator 판본(v2.743 — 비 adminOnly 라우트)');
  for (const who of ['fadm', 'fadm2']) {
    const em = E[who].body.ems.find((x) => x.name === 'em-realq');
    assert.equal(em.host, '10.66.40.40');
    assert.equal(em.status.error, h.ids.emErr, '관리자 판본은 원문 그대로');
  }
});

test('② Veeam EM 세션 상세 — 데모 계정은 사람이 등록한 EM 에 접속하지 않는다(403) · operator 실패 사유에 EM 주소 없음 · 관리자 원문', () => {
  const h = harness('human');
  const S = h.session;
  assert.equal(S.demo.st, 403, S.demo.txt);
  assert.equal(S.demo.body.demoGuest, true);
  assert.deepEqual(S.demoFetches, [], '데모 요청 동안 바깥 fetch 0건');
  // 반증 2회차 N-d: 사람 EM 이 있으면 데모 EM id 도 합성하지 않는다(데모 EM 분기의 '사람 EM 0개' 조건 — EM 탭과 같은 조건)
  assert.equal(S.demoMockId.st, 403, `사람 EM 설치의 데모 EM id: ${S.demoMockId.txt}`);
  assert.equal(S.demoMockId.body.demoGuest, true);
  assert.deepEqual(S.demoMockIdFetches, [], '바깥 fetch 0건');
  assert.equal(S.tabDemoIds.includes('mock-em-1'), false, `EM 탭도 데모 EM 을 싣지 않는다: ${S.tabDemoIds}`);
  assert.equal(S.demo.txt.includes('10.66.40.40'), false);
  assert.equal(S.oper.st, 502, S.oper.txt);
  assert.equal(S.oper.txt.includes('10.66.40.40'), false, S.oper.txt);
  assert.equal(S.fadm.st, 502, S.fadm.txt);
  assert.ok(S.fadm.txt.includes('10.66.40.40'), '관리자 판본은 원문(무변경)');
  assert.ok(S.fetchLog.length >= 2 && S.fetchLog.every((u) => u.includes('10.66.40.40')), 'operator · 관리자는 예전처럼 EM 에 묻는다(이 시험의 가짜 fetch)');
  // 인증 정지 409 — 정지 사유 원문은 관리자 판본만
  assert.equal(S.stopOper.st, 409, S.stopOper.txt); assert.equal(S.stopOper.body.code, 'auth-stopped');
  assert.equal(S.stopOper.txt.includes('10.66.40.40'), false, S.stopOper.txt);
  assert.equal((S.stopOper.body.reason.match(/인증 실패/g) || []).length, 1, `G7 후속 N-2: '인증 실패로 … (인증 실패)' 겹침 없음 — ${S.stopOper.body.reason}`);
  assert.equal(S.stopFadm.st, 409); assert.ok(S.stopFadm.txt.includes('10.66.40.40'), '관리자 판본은 정지 사유 원문(무변경)');
  // 부분 성공 200 — 머리는 못 읽고 VM 별 기록만: 비관리자는 항목 오류가 고정 문구(새로 읽은 응답 · 캐시 응답 둘 다), 관리자는 원문
  for (const k of ['partOper', 'partOper2']) {
    assert.equal(S[k].st, 200, S[k].txt);
    assert.equal(S[k].body.tasks[0].vm, 'web-realq', k);
    assert.equal(S[k].body.errors.head, '자세한 사유는 관리자 화면에 있습니다', k);
    assert.equal(S[k].txt.includes('10.66.40.40'), false, `${k}: ${S[k].txt}`);
  }
  assert.equal(S.partOper2.body.cachedAt > 0, true, '두 번째 operator 응답은 캐시(판본 변환이 캐시 경로에도)');
  assert.equal(S.partFadm.st, 200); assert.ok(S.partFadm.txt.includes('10.66.40.40'), '관리자 판본은 항목 오류 원문(무변경)');
});

/* ─────────────────────────── G7 후속(반증 G7views-refute — M-1 · S-1 · S-2 · S-3 · N-1 · N-2) ─────────────────────────── */

test('M-1 후속 — 순수 데모 모드(사람 EM 0개): 데모 계정도 데모 EM 세션 상세를 받는다(200 합성 · 바깥 접속 0) · 데모 EM 상태 문구는 합성 원문 그대로(N-2)', () => {
  const h = harness('demoActive');
  const D = h.demoEm;
  assert.ok(D && D.uid, `데모 EM 의 세션 uid: ${JSON.stringify(D && D.tab.demo.txt.slice(0, 200))}`);
  for (const who of ['demo', 'oper', 'fadm']) {
    const r = D.session[who];
    assert.equal(r.st, 200, `${who} ${r.txt.slice(0, 300)}`);
    assert.equal(r.body.demo, true, who); assert.equal(r.body.uid, D.uid); assert.equal(r.body.tasks.length, 4, who);
  }
  assert.deepEqual(D.fetches, [], '데모 EM 상세는 합성 — 바깥 fetch 0건');
  // N-2: 사람 EM 이 없으면 EM 탭은 합성 값 — 비관리자 판본에서도 합성 상태 문구(주소 없음)를 그대로(가리는 것은 사람이 등록한 EM 만)
  const SYN = '수집 시한(240초)이 지나 일부만 읽었습니다 — 부분 결과는 저장하지 않습니다';
  for (const who of ['demo', 'oper', 'fadm']) {
    assert.equal(D.tab[who].st, 200, who);
    const e3 = D.tab[who].body.ems.find((x) => x.id === 'mock-em-3');
    assert.equal(e3.status.error, SYN, `${who}: ${e3.status.error}`);
  }
  for (const who of ['demo', 'oper']) for (const e of D.tab[who].body.ems) assert.ok(!('host' in e) && !('port' in e), `${who} ${e.id}: 주소 칸은 비관리자 판본에 없다(v2.788 그대로)`);
});

test('S-2 · N-1 후속 — 사람 Director 설치본: 데모 계정의 등록 후보 · 재해 복구 점검 · 그룹 트리는 설정 안내가 아니라 중립 문구 · 매핑된 vCenter 와 아닌 vCenter 가 같은 응답', async () => {
  const { DEMO_DIRECTOR_HIDDEN_TEXT } = await import('../src/bareos/demoView.js');
  assert.equal(typeof DEMO_DIRECTOR_HIDDEN_TEXT, 'string');
  assert.equal(/`/.test(DEMO_DIRECTOR_HIDDEN_TEXT), false);
  const h = harness('human');
  const V = h.views;
  const SETTINGS_HINT = /먼저 묶으세요|매핑하세요|채우세요|설정에 없습니다|묶여 있지 않습니다/;
  // 등록 후보 — Director 칸 · 매핑 칸 · 사유가 두 vCenter 에서 같다(이 세 라우트끼리 — 현황 화면(toolsPerm)은 v2.743 판본이라 Director 이름이 보인다: 반증 2회차 S-B)
  for (const k of ['cand', 'candVc1']) {
    const r = V[k].demo;
    assert.equal(r.st, 200, `${k} ${r.txt.slice(0, 200)}`);
    assert.equal(SETTINGS_HINT.test(r.txt), false, `${k} 데모에 설정 안내: ${(r.txt.match(SETTINGS_HINT) || [])[0]}`);
    assert.ok(r.body.items.some((x) => x.reason === DEMO_DIRECTOR_HIDDEN_TEXT), `${k}: 중립 사유`);
    assert.equal(r.body.director, null); assert.equal(r.body.mapped, false); assert.equal(r.body.mappingMissing, null);
    assert.deepEqual(r.body.demoMasked, { directors: 1 }); assert.equal(r.body.demoOnly, true);
  }
  // 재해 복구 점검 — Director · 사이트 매핑 칸은 ✕ 그대로(데모 계정은 이 법인으로 보낼 수 없다 — 화면의 보내기 막기를 열지 않는다) · 글자만 중립 문구 · 두 vCenter 가 같은 글자
  for (const k of ['drCheck', 'drCheckVc1']) {
    const r = V[k].demo;
    assert.equal(r.st, 200, `${k} ${r.txt.slice(0, 200)}`);
    assert.equal(SETTINGS_HINT.test(r.txt), false, `${k} 데모에 설정 안내: ${(r.txt.match(SETTINGS_HINT) || [])[0]}`);
    for (const key of ['director', 'site']) {
      const c = r.body.checks.find((x) => x.key === key);
      assert.equal(c.state, 'bad', `${k} ${key}`); assert.equal(c.detail, DEMO_DIRECTOR_HIDDEN_TEXT, `${k} ${key}`);
    }
    assert.equal(r.body.directorId, null); assert.deepEqual(r.body.demoMasked, { directors: 1 });
  }
  // 그룹 트리 — VM 사유도 같은 중립 문구(화면은 법인 선택이 없어 닿지 않지만 API 는 같은 판본)
  for (const k of ['tree', 'treeVc1']) {
    const r = V[k].demo;
    assert.equal(r.st, 200, k);
    assert.equal(SETTINGS_HINT.test(r.txt), false, `${k} 데모에 설정 안내: ${(r.txt.match(SETTINGS_HINT) || [])[0]}`);
    assert.equal(r.body.mappingMissing, null, k); assert.equal(r.body.demoMasked.directors, 1, k);
  }
  // N-1: 그룹 편집 목록 — 매핑된 vCenter(사람 Director) · 매핑 안 된 vCenter 모두 같은 403(데모 계정은 사람 Director 에 접속하지 않는다 — 접속 전)
  assert.equal(V.options.demo.st, 403); assert.equal(V.optionsVc1.demo.st, 403, V.optionsVc1.demo.txt);
  assert.deepEqual(V.optionsVc1.demo.body, V.options.demo.body);
  // 대조: 관리자 판본은 그대로 — 매핑 안 된 vCenter 는 설정 안내 · 매핑된 vCenter 는 Director
  assert.match(V.candVc1.fadm.txt, /먼저 묶으세요/); assert.equal(V.cand.fadm.body.director.name, 'bd-realq');
  assert.match(V.drCheckVc1.fadm.txt, /매핑하세요/); assert.equal(V.drCheck.fadm.body.directorId, h.ids.dir);
  assert.equal(V.optionsVc1.fadm.st, 409); assert.equal('demoMasked' in V.cand.fadm.body, false);
});

test('S-1 후속 — Bareos · 백업 현황 toolsPerm 화면: 포탈 계정 이름(만든 · 표시한 사람)은 관리자 판본만(v2.901 S3) — operator · 데모 계정에는 없다', () => {
  const h = harness('human');
  const V = h.views;
  const ACC = ['bjbyuserq', 'bjdemouserq', 'markbyuserq', 'grpuserq', 'pendbyuserq', 'rvbyuserq', 'drbyuserq'];
  for (const k of ['bView', 'bSum', 'bPolicy', 'bPools', 'vDetail', 'vSum', 'vErr', 'vSched']) for (const who of ['oper', 'demo']) {
    const r = V[k][who];
    assert.equal(r.st, 200, `${h.paths[k]} ${who} ${r.txt.slice(0, 200)}`);
    assert.deepEqual(ACC.filter((a) => r.txt.includes(a)), [], `${h.paths[k]} ${who}`);
  }
  // 대조 — 관리자 판본은 그대로(응답 캐시 앞뒤 모두 — 관리자 → 데모 → operator → 관리자 순서라 캐시가 판본을 섞으면 여기서 깨진다)
  for (const who of ['fadm', 'fadm2']) {
    assert.ok(V.bView[who].txt.includes('bjbyuserq'), `Bareos 법인별 현황 ${who}: 잡을 만든 계정`);
    assert.ok(V.vDetail[who].txt.includes('markbyuserq'), `백업 법인별 현황 ${who}: 표시한 계정`);
  }
  // 계정 칸은 지우지 않고 비운다(화면은 '—') — 등록 시각 · 표시 시각은 그대로
  const jobOf = (b) => (b.rows || []).find((r) => r.job && r.job.name === 'bj-realq')?.job;
  assert.equal(jobOf(V.bView.oper.body).by, ''); assert.ok(jobOf(V.bView.oper.body).at > 0);
  const markOf = (b) => (b.vms || []).find((x) => x.m && x.m.method === 'bareos')?.m;
  assert.equal(markOf(V.vDetail.oper.body).by, ''); assert.ok(markOf(V.vDetail.oper.body).at);
});

test('S-3 후속 — 포탈 점검 › 법인별 실환경 확인의 Bareos 칸: 데모 계정은 사전 점검 화면과 같은 합성 값(사람 Director 의 상태가 아니다) · 관리자 그대로', () => {
  const h = harness('human');
  const F = h.views.field;
  const cellOf = (b) => ((b.rows || []).find((r) => r.id === h.vcs[0]) || {}).cells?.['bareos-dir'];
  assert.equal(F.demo.st, 200, F.demo.txt.slice(0, 200));
  const d = cellOf(F.demo.body);
  assert.ok(d, '데모 판본에 VC0(목 vCenter) 행');
  assert.equal(d.state, h.expectDemoDir.state); assert.equal(d.detail, h.expectDemoDir.detail);
  assert.notEqual(d.detail, '접속 실패(connect)');
  for (const who of ['fadm', 'fadm2']) {
    const a = cellOf(F[who].body);
    assert.equal(a.state, 'failed', who); assert.equal(a.detail, '접속 실패(connect)', `${who}: 관리자 판본은 사람 Director 의 사전 점검 기록 그대로`);
  }
  assert.equal(F.oper.st, 403, 'operator 는 adminOnly 403 그대로');
});

test('S-3 후속(화면 반증 3회차 S3-1 · S3-2 · N3-3) — 사람 Director 모드: 관리자는 매핑됐고 사전 점검 기록이 없는 vCenter 를 대기로(\'매핑되지 않았습니다\' 가 아니다) · 데모 계정은 가린 판본이라 합성 12개 밖은 모두 \'매핑되지 않았습니다\'(사람 매핑 위치가 드러나지 않는다) · 설정을 못 읽으면 관리자는 모름 · 데모 계정은 그 상태를 받지 않는다', () => {
  const h = harness('human');
  const f = h.far;
  assert.ok(f, '하네스 결과');
  assert.equal(h.seeds.siteFar, 'ok', `시드: ${JSON.stringify(h.seeds)}`);
  assert.ok(f.idx >= 12 && !f.demoCorpIds.includes(f.vc), `시험 전제: 먼 vCenter(${f.idx}번째)는 합성 사전 점검 12개 밖`);
  assert.ok(f.mapped.includes(f.vc) && !f.adminCorpIds.includes(f.vc), `시험 전제: 실제 설정에 매핑됐고 사전 점검 기록은 없다 — ${JSON.stringify(f)}`);
  const cellOf = (b, id) => ((b.rows || []).find((r) => r.id === id) || {}).cells?.['bareos-dir'];
  assert.equal(f.fadm.st, 200, f.fadm.txt.slice(0, 200));
  const a = cellOf(f.fadm.body, f.vc);
  assert.deepEqual([a?.state, a?.detail], ['pending', '사전 점검 기록이 아직 없습니다'], '관리자: 매핑됐고 기록만 없다(수정 전 — \'매핑되지 않았습니다\')');
  const a0 = cellOf(f.fadm.body, h.vcs[0]);
  assert.deepEqual([a0?.state, a0?.detail], ['failed', '접속 실패(connect)'], '관리자: 기록이 있는 매핑 법인은 그 기록 그대로');
  const unmapped = h.vcs.find((id, i) => i > 0 && id !== f.vc && !f.mapped.includes(id));
  assert.equal(cellOf(f.fadm.body, unmapped)?.state, 'na', '관리자: 매핑하지 않은 vCenter 는 그대로 \'매핑되지 않았습니다\'');
  // 데모 계정 — 합성 12개 밖 행은 모두 같은 글자(변이 B4: 실제 설정으로 매핑을 보면 사람 매핑 행만 대기 · B7: 매핑 없이 모두 대기)
  assert.equal(f.demo.st, 200, f.demo.txt.slice(0, 200));
  const demoSet = new Set(f.demoCorpIds);
  const beyond = (f.demo.body.rows || []).filter((r) => !demoSet.has(r.id)).map((r) => [r.id, r.cells?.['bareos-dir']?.state, r.cells?.['bareos-dir']?.detail]);
  assert.ok(beyond.some(([id]) => id === f.vc), `데모 판본에도 먼 vCenter 행이 있다: ${JSON.stringify(beyond)}`);
  for (const [id, st, dt] of beyond) assert.deepEqual([st, dt], ['na', '이 법인에 Bareos Director 가 매핑되지 않았습니다'], `데모 ${id}: 가린 판본(매핑 0개) — 사람 매핑 여부가 드러나지 않는다`);
  // 설정을 못 읽음
  const u = f.unreadable;
  assert.equal(u.err, true, '시험 전제: Bareos 설정 읽기 오류');
  assert.equal(u.demoActive, false, '시험 전제: 운영 설치(데모 모드 아님)');
  const ua = cellOf(u.fadm.body, f.vc);
  assert.deepEqual([ua?.state, ua?.detail], ['unknown', 'Bareos 설정을 읽지 못해 매핑 여부를 모릅니다'], '관리자: 못 읽으면 모름(\'매핑되지 않았습니다\' 로 단정하지 않는다)');
  for (const r of u.demo.body.rows || []) assert.notEqual(r.cells?.['bareos-dir']?.state, 'unknown', `데모 ${r.id}: 실제 설정 상태(못 읽음)를 싣지 않는다`);
});

test('S-3 후속(화면 반증 2회차 N-b) — 순수 데모 모드: 데모 매핑 법인은 합성 사전 점검 값 · 합성 기록이 없는 매핑 법인은 대기(\'매핑되지 않았습니다\' 가 아니다) · 관리자도 같은 합성', () => {
  const h = harness('demoActive');
  const F = h.demoField; const X = h.demoFieldExpect;
  assert.ok(F && X, '하네스 결과');
  assert.ok(X.mapped.length > X.corpIds.length, `시험 전제: 데모 매핑(${X.mapped.length})이 합성 사전 점검 기록(${X.corpIds.length})보다 많다`);
  const corpSet = new Set(X.corpIds);
  for (const who of ['demo', 'fadm']) {
    assert.equal(F[who].st, 200, `${who}: ${F[who].txt.slice(0, 200)}`);
    const rows = F[who].body.rows || [];
    let beyond = 0; let withCorp = 0;
    for (const id of X.mapped) {
      const c = rows.find((r) => r.id === id)?.cells?.['bareos-dir'];
      assert.ok(c, `${who}: ${id} 행의 Bareos 칸`);
      if (corpSet.has(id)) {
        withCorp++;
        assert.equal(c.state, X.byCorp[id].state, `${who} ${id}`); assert.equal(c.detail, X.byCorp[id].detail, `${who} ${id}`);
      } else {
        beyond++;
        assert.equal(c.state, 'pending', `${who} ${id}: 매핑은 됐고 사전 점검 기록만 없다`); assert.equal(c.detail, '사전 점검 기록이 아직 없습니다', `${who} ${id}`);
      }
    }
    assert.ok(beyond > 0 && withCorp > 0, `${who}: 두 경우 모두 지난다(합성 ${withCorp} · 기록 없음 ${beyond})`);
  }
  assert.equal(F.oper.st, 403, 'operator 는 adminOnly 403 그대로');
});
