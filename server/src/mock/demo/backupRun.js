/**
 * mock/demo/backupRun.js — 데모(DATA_SOURCE=mock) **Backup 현황 › 백업 실행 · 포탈 백업 VM**(v3.75.0 — 하위 탭 순회에서 찾은 빈 곳).
 *
 * 그전에는 데모의 모든 VM 이 '이 vCenter 를 맡는 Veeam B&R 서버가 등록돼 있지 않습니다'(unmapped)였고, 실행 이력 · 포탈 백업 VM 이 0건이었다.
 * Veeam 배지 · 상세는 v2.751 부터 데모 대조(demoVeeamMatch · 서버 '데모 Veeam')로 차 있었는데, 백업 실행만 등록부(serversForVcenter)를 봐서 빈 것이다.
 *
 * 데모에서만(사람이 등록한 B&R 이 그 vCenter 에 없을 때 — routes/api/veeam.js 배지와 같은 조건):
 *   · 그 vCenter 를 맡는 서버 = 가상의 `mock-vbr`('데모 Veeam') · 대조 = demoVeeamMatch(배지와 같은 함수) · Veeam 이 부르는 vCenter 이름 = 합성 FQDN.
 *     → VM 마다 보호 · 미보호 · 백업 중이 보이고 미리보기(plan)까지 된다.
 *   · **실행 · 복원 · 잡에서 빼기 · 백업 삭제 · 복원 지점 조회는 보내지 않는다**(DEMO_NO_SEND — 409). 데모 서버에는 접속할 곳도 비밀번호도 없다.
 *   · 지난 실행 이력(veeam-backup-runs.json)과 포탈 백업 VM 목록(veeam-portal-vms.json)은 **파일이 없을 때 한 번** 채운다 —
 *     목록은 실제 반영 함수(portalVms.notePortalRun)로 만든다(규칙을 복제하지 않는다).
 */
import { isMockMode, demoHash, demoRand } from './flags.js';
import { DEMO_VEEAM_SERVER, demoVeeamMatch } from './veeam.js';
import { morefOf, vmSizeOf, portalJobName } from '../../veeam/run/plan.js';
import { isMockVcenter } from '../generator.js';   // 데모 B&R 은 목 vCenter 에만(사람이 등록한 vCenter 를 '보호됨' 으로 꾸미지 않는다)

export const DEMO_VBR_ID = 'mock-vbr';
export const isDemoVbrId = (id) => String(id || '') === DEMO_VBR_ID;
export const DEMO_NO_SEND = "데모 Veeam 서버('데모 Veeam')입니다 — 데모에서는 Veeam 에 아무것도 보내지 않습니다(미리보기까지만). 실행 이력 · 포탈 백업 VM 은 데모 기록입니다.";
const MIN = 60_000;
const DAY = 86_400_000;

/**
 * 그 vCenter 의 데모 B&R(mock · **목 vCenter**(생성기 SITES 의 id · 이름) · 등록 서버가 없을 때). serversForVcenter 와 같은 모양(비밀 없음).
 * 목 vCenter 조건: mock 모드에서도 사람이 등록한 실제 vCenter 는 B&R 이 없으면 '연결 안 됨'(unmapped)이 정직하다 — 데모 대조로 '보호됨' 을 꾸미지 않는다
 * (처음 판은 이 조건이 없어 기존 시험 veeamRun2818 이 잡았다).
 */
export function demoRunServers(registered = [], vc = null) {
  if (!isMockMode() || (Array.isArray(registered) && registered.length) || !isMockVcenter(vc)) return [];
  return [{ id: DEMO_VBR_ID, name: DEMO_VEEAM_SERVER, agent: '', demo: true }];
}
/** Veeam 이 그 vCenter 를 부르는 이름(데모 — 합성 FQDN). */
export const demoVcHostName = (vc) => `${String(vc?.name || vc?.id || 'vcenter').replace(/[^A-Za-z0-9.-]+/g, '-').toLowerCase()}.corp.example`;
/** 데모 대조 — 배지와 같은 함수 + 별칭 하나(veeamHostFor 가 'alias' 로 쓴다). */
export function demoRunMatch(vc, vms, now = Date.now()) {
  return { known: true, match: { ...demoVeeamMatch(String(vc?.id || ''), vms, now), aliasHosts: [demoVcHostName(vc)] } };
}

/**
 * 지난 실행 계획(순수) — 목 vCenter 몇 곳의 VM 으로 지난 30일의 요청을 만든다(최신이 앞). 상태는 끝난 것만(running 없음 — 재시작 복구 · 409 가드와 무관).
 * 섞는 것: Quick(보호 VM) · 포탈 전용 잡(미보호 VM — 잡 새로 만듦) · 새 VM 복원 1건 · 경고 · 실패(저장소 공간) · 확인 불가(응답 끊김) — 화면의 배지가 다 보이게.
 * @param snapshot { vcenters, vms }
 * @returns {object[]} runs.js 실행 기록과 같은 모양
 */
export function planBackupRunDemo(snapshot, { now = Date.now(), jobPrefix = 'PORTAL-', isMockVc = () => true } = {}) {
  const vcs = (snapshot?.vcenters || []).filter((v) => v?.id && isMockVc(v)).sort((a, b) => String(a.id).localeCompare(String(b.id))).slice(0, 4);
  if (!vcs.length) return [];
  const byVc = new Map(vcs.map((vc) => [vc.id, []]));
  for (const vm of snapshot?.vms || []) {
    const a = byVc.get(vm?.vcenterId);
    if (a && vm.template !== true && !/^vcls/i.test(String(vm.name || '')) && morefOf(vm)) a.push(vm);
  }
  const runs = [];
  const users = ['admin', 'ops.kim', 'ops.lee'];
  const DEF = [
    // [vCenter 순번, 며칠 전, 시, 방식, VM 수, 결과 규칙]
    [0, 28, 10, 'quick', 3, 'success'], [0, 27, 15, 'portal', 4, 'success'], [1, 24, 9, 'quick', 2, 'warning'],
    [1, 21, 14, 'portal', 3, 'mixed-fail'], [2, 18, 11, 'quick', 5, 'success'], [0, 14, 16, 'restore', 1, 'success'],
    [3, 11, 10, 'portal', 2, 'success'], [2, 9, 13, 'quick', 1, 'unknown'], [1, 6, 17, 'quick', 2, 'success'],
    [3, 4, 9, 'quick', 3, 'success'], [0, 2, 20, 'portal', 2, 'success'], [2, 0.3, 8, 'quick', 2, 'success'],
  ];
  const portalPicked = new Map();   // vcId → 포탈 잡에 넣은 VM(복원 대상 고르기)
  DEF.forEach(([vi, daysAgo, hour, how, n, rule], i) => {
    const vc = vcs[vi % vcs.length];
    const pool = byVc.get(vc.id) || [];
    if (!pool.length) return;
    const d = new Date(now - daysAgo * DAY); d.setHours(hour, (demoHash(`br|${i}`) % 50), 0, 0);
    const at = Math.min(d.getTime(), now - 30 * MIN);
    const match = demoVeeamMatch(vc.id, pool, at).byVm;
    const hostName = demoVcHostName(vc);
    const jobName = portalJobName(jobPrefix, vc);
    let picks; let created = false;   // 그 vCenter 의 첫 포탈 잡 요청이면 잡을 새로 만들었다
    if (how === 'restore') {
      const prev = portalPicked.get(vc.id) || [];
      if (!prev.length) return;
      picks = [prev[0]];
    } else {
      const want = how === 'quick' ? (v) => !!match[v.id] : (v) => !match[v.id];
      const cand = pool.filter(want);
      const start = demoHash(`br-pick|${i}`) % Math.max(1, cand.length);
      picks = cand.slice(start, start + n);
      if (picks.length < n) picks = picks.concat(cand.slice(0, n - picks.length));
      if (!picks.length) return;
      if (how === 'portal') { created = !portalPicked.has(vc.id); portalPicked.set(vc.id, [...(portalPicked.get(vc.id) || []), ...picks]); }
    }
    const id = `vbr_mock-${String(i + 1).padStart(2, '0')}`;
    const durMin = 6 + (demoHash(`br-dur|${i}`) % 40);
    const sessions = [];
    const vms = picks.map((vm, k) => {
      const sid = `mock-ses-${i + 1}-${k + 1}`;
      let state = 'success'; let detail = how === 'restore' ? '' : how === 'portal' ? `포탈 전용 잡 '${jobName}'${created ? '(새로 만듦)' : ''}` : 'Quick Backup';
      if (rule === 'warning' && k === 0) state = 'warning';
      if (rule === 'mixed-fail' && k === picks.length - 1) { state = 'failed'; }
      if (rule === 'unknown') state = 'unknown';
      if (state === 'warning') detail = `${detail} — 경고: 스냅샷 정리가 늦어졌습니다(데모)`;
      if (state === 'failed') detail = `${detail} — 실패: 저장소 여유 공간이 부족합니다(데모)`;
      if (state === 'unknown') detail = '응답을 받지 못해 Veeam 이 시작했는지 알 수 없습니다 — 포탈은 다시 보내지 않습니다. Veeam 콘솔에서 확인하세요.';
      const restore = how === 'restore' ? { restorePointId: `mock-rp-${i + 1}`, newName: `${vm.name}-restore`, dest: { hostName, host: { name: String(vm.host || ''), objectId: '' } }, pointAt: at - DAY } : null;
      if (restore) detail = `새 VM '${restore.newName}' 으로 복원(전원 꺼짐)`;
      if (state !== 'unknown') sessions.push({ id: sid, objectIds: [morefOf(vm)], finished: true, result: state === 'failed' ? 'Failed' : state === 'warning' ? 'Warning' : 'Success', state: 'Stopped' });
      const size = vmSizeOf(vm);
      // runs.js metricsOf 와 같은 모양(없는 값은 null — 0 을 만들지 않는다). 크기를 모르는 VM 은 바이트도 모름.
      const GB = 1024 ** 3;
      const bytes = size.sizeGB != null ? Math.round(size.sizeGB * GB) : null;
      const ratio = how === 'portal' ? 0.55 : 0.04 + demoRand(`br-x|${id}|${k}`) * 0.06;
      const metrics = state === 'success' || state === 'warning'
        ? { scope: 'vm', state: 'Stopped', message: '', startedAt: at + 40_000, endedAt: at + durMin * MIN, processedBytes: bytes, readBytes: bytes != null ? Math.round(bytes * Math.min(1, ratio * 1.6)) : null,
          transferredBytes: bytes != null ? Math.round(bytes * ratio) : null, sessionState: 'Stopped', at: at + durMin * MIN }
        : null;
      return {
        vmId: vm.id, name: vm.name || vm.id, vcenterId: vc.id, objectId: morefOf(vm), hostName, serverId: DEMO_VBR_ID, serverName: DEMO_VEEAM_SERVER, how,
        ...size, state, detail, progress: state === 'success' || state === 'warning' ? 100 : null, sessionId: state === 'unknown' ? '' : sid,
        ...(metrics ? { metrics } : {}), ...(restore ? { restore } : {}),
      };
    });
    const c = (s) => vms.filter((v) => v.state === s).length;
    runs.push({
      id, at, user: users[i % users.length], mode: how === 'portal' ? 'portal' : 'quick', status: 'done', finishedAt: at + durMin * MIN, demo: true,
      groups: [{ serverId: DEMO_VBR_ID, serverName: DEMO_VEEAM_SERVER, kind: how, vcenterId: vc.id, jobName: how === 'portal' ? jobName : '', state: rule === 'unknown' ? 'unknown' : 'done',
        reason: rule === 'unknown' ? '전송 오류 — 응답이 끊겼습니다(데모)' : '', variant: how === 'quick' ? 'A' : how === 'portal' ? 'job-start' : 'customized', notes: [], sessions }],
      vms,
      summary: { success: c('success'), warning: c('warning'), failed: c('failed'), unknown: c('unknown'), skipped: c('skipped') },
    });
  });
  return runs.sort((a, b) => b.at - a.at);
}

let _state = null;   // null | 'done'
/**
 * 빈 설치본에 지난 실행 · 포탈 백업 VM 을 넣는다(mock · 두 파일이 모두 없을 때 · 한 번). 데모 틱(idrac.js)이 부른다.
 * @param deps 시험용 { seedRuns(runs) → 넣은 수, portalSeedable(), notePortalRun(run), jobPrefix(), isMockVc }
 */
export async function ensureBackupRunDemo(snapshot, { now = Date.now(), deps = null } = {}) {
  if (!isMockMode()) return { skipped: 'not-mock' };
  if (_state) return { skipped: _state };
  const d = deps || await defaultDeps();
  let prefix = 'PORTAL-'; try { prefix = d.jobPrefix() || prefix; } catch { /* 기본 */ }
  const runs = planBackupRunDemo(snapshot, { now, jobPrefix: prefix, isMockVc: d.isMockVc });
  if (!runs.length) return { waiting: 'no-mock-vcenter' };
  _state = 'done';
  // 포탈 백업 VM 목록이 이미 있으면(사람이 쓴 것) 실행 기록도 넣지 않는다 — 두 파일이 함께 비었을 때만(한쪽만 데모면 표가 서로 어긋난다).
  if (!d.portalSeedable()) return { skipped: 'existing' };
  const n = d.seedRuns(runs);
  if (!n) return { runs: 0, portalVms: 0 };
  // 포탈 백업 VM 목록 — 실제 반영 함수로(오래된 실행부터 — 복원은 그 VM 이 목록에 있어야 붙는다)
  for (const r of [...runs].reverse()) { try { d.notePortalRun(r); } catch { /* 다음 실행 */ } }
  const vmN = new Set(runs.flatMap((r) => r.vms.filter((v) => v.how !== 'restore').map((v) => v.vmId))).size;
  console.log(`[mock] 백업 실행 데모: 지난 요청 ${n}건 · 포탈 백업 VM ${vmN}대(Veeam 접속 0 — 데모 서버는 실행 · 관리 요청을 보내지 않는다)`);
  return { runs: n, portalVms: vmN };
}
async function defaultDeps() {
  const [runs, pv, st, gen] = await Promise.all([import('../../veeam/run/runs.js'), import('../../veeam/run/portalVms.js'), import('../../veeam/run/settings.js'), import('../generator.js')]);
  return { seedRuns: runs.seedDemoRuns, portalSeedable: pv.portalVmsDemoSeedable, notePortalRun: pv.notePortalRun, jobPrefix: () => st.getRunSettings().jobPrefix, isMockVc: gen.isMockVcenter };
}
/** 시험 전용. */
export function _resetBackupRunDemoForTest() { _state = null; }
