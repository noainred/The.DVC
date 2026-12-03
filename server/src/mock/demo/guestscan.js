/**
 * mock/demo/guestscan.js — 데모(DATA_SOURCE=mock) 게스트 조사 스케줄(v3.75.0).
 *
 * 그전에는 로그인 실패 분석 · 네트워크 이슈 분석 화면의 '게스트 조사 스케줄' 이 '등록된 조사가 없습니다' 였다 —
 * 분석 결과는 v2.708 합성(users.js demoNetIssues · demoLoginFailEvents)으로 차 있는데, 그것을 만드는 작업 목록만 비어 있었다.
 * 데모에서만, **guest-scans.json 이 없을 때** 작업 몇 개를 넣는다:
 *   · id 는 `mock-gscan-` · 게스트 계정 · 비밀번호 없음(비밀을 만들지 않는다) · 목 vCenter 만.
 *   · 실행(주기 · '지금 실행')은 **게스트에 접속하지 않는다** — 스케줄러 runJob 이 mock + 데모 작업이면 `demoGuestScanFound` 로
 *     마지막 실행 · 발견 수만 채운다. 발견 수의 출처는 화면 분석과 같은 합성 자료(그 vCenter · OS 의 최근 한 주기)다 — 저장소에는 아무것도 쓰지 않는다.
 *   · live 로 바꾸면 스케줄러가 이 작업을 건너뛰고, 정리 단계(mock/demo/purge.js — v3.76.0)가 `mock-gscan-` 작업(비밀 없는 것)을 걷어 낸다.
 */
import { isMockMode, demoHash } from './flags.js';

export const GSCAN_DEMO_PREFIX = 'mock-gscan-';
export const isDemoGuestScanId = (id) => String(id || '').startsWith(GSCAN_DEMO_PREFIX);
const MIN = 60_000;
const DAY = 86_400_000;

/*
 * 작업 계획 — 목 vCenter 순서(id 정렬)로 고른다. [유형, vCenter 순번, OS, 주기(분), 조사 기간(일), 최대 VM, 켜짐]
 * 하나는 꺼 둔다(일시 중지된 작업이 어떻게 보이는지 시연).
 */
const PLAN = [
  ['login-fails', 0, 'linux', 60, 7, 200, true],
  ['login-fails', 1, 'windows', 240, 14, 100, true],
  ['login-fails', 5, 'all', 1440, 30, 300, false],
  ['net-issues', 0, 'all', 30, 7, 200, true],
  ['net-issues', 2, 'linux', 60, 7, 150, true],
  ['net-issues', 3, 'windows', 120, 7, 100, true],
];
const TYPE_LABEL = { 'login-fails': '로그인 실패', 'net-issues': '네트워크 이슈' };
const OS_LABEL = { linux: 'Linux', windows: 'Windows', all: '전체 OS' };
const everyText = (m) => (m % 1440 === 0 ? `${m / 1440}일마다` : m % 60 === 0 ? `${m / 60}시간마다` : `${m}분마다`);

/** 데모 작업 목록(순수). 목 vCenter 가 없으면 []. lastRun 은 주기 안의 결정적 시점 — 기동 직후 전부 한꺼번에 돌지 않게. */
export function planGuestScanDemo(snapshot, { now = Date.now(), isMockVc = () => true } = {}) {
  const vcs = (snapshot?.vcenters || []).filter((v) => v?.id && isMockVc(v)).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (!vcs.length) return [];
  const out = [];
  for (const [type, at, os, intervalMin, days, maxVms, enabled] of PLAN) {
    const vc = vcs[at % vcs.length];
    const id = `${GSCAN_DEMO_PREFIX}${type}-${String(vc.id).replace(/[^A-Za-z0-9_-]/g, '')}-${os}`;
    if (out.some((j) => j.id === id)) continue;
    const back = Math.round(((demoHash(id) % 80) / 100 + 0.1) * intervalMin) * MIN;   // 주기의 10~90% 전에 마지막 실행
    out.push({
      id, name: `${vc.name || vc.id} · ${OS_LABEL[os]} ${TYPE_LABEL[type]}(${everyText(intervalMin)})`,
      type, vcenterId: String(vc.id), os, intervalMin, days, maxVms, enabled,
      guestUser: '', guestPass: '',
      lastRun: enabled ? now - back : now - 3 * DAY - back, lastFound: null, lastErr: '',
    });
  }
  return out;
}

/**
 * 데모 작업 한 번의 발견 수(순수 · 접속 없음) — 화면 분석과 같은 합성 자료에서 그 vCenter · OS 의 최근 한 주기(intervalMin) 건수.
 * net-issues: demoNetIssues 행(인터페이스 단위) · login-fails: demoLoginFailEvents(그 vCenter 의 합성 실패 이벤트).
 */
export function demoGuestScanFound(job, snapshot, now, deps) {
  const since = now - Math.max(1, Number(job?.intervalMin) || 60) * MIN;
  const vcId = String(job?.vcenterId || '');
  if (job?.type === 'net-issues') {
    const days = Math.max(1, Math.ceil((now - since) / DAY));
    const osOk = (g) => (job.os === 'windows' ? /windows/i.test(g || '') : job.os === 'linux' ? !/windows/i.test(g || '') : true);
    return deps.demoNetIssues(snapshot, { now, days }).filter((r) => r.vcenterId === vcId && r.ts >= since && osOk(r.os)).length;
  }
  return deps.demoLoginFailEvents(vcId, since, now).length;
}

let _state = null;   // null | 'done'
/**
 * 빈 guest-scans.json 에 데모 작업을 넣는다(mock · 파일이 없을 때만 · 한 번). 데모 틱(idrac.js)이 부른다.
 * @param deps 시험용 주입 { seed(jobs) → 넣은 수, isMockVc, found(job) } · seed 넣기 함수(deps 가 없을 때 — 데모 틱이 넘긴다)
 */
export async function ensureGuestScanDemo(snapshot, { now = Date.now(), deps = null, seed = null } = {}) {
  if (!isMockMode()) return { skipped: 'not-mock' };
  if (_state) return { skipped: _state };
  const d = deps || await defaultDeps(seed);
  const jobs = planGuestScanDemo(snapshot, { now, isMockVc: d.isMockVc });
  if (!jobs.length) return { waiting: 'no-mock-vcenter' };   // 다음 틱에 다시
  _state = 'done';
  for (const j of jobs) { try { j.lastFound = d.found(j, snapshot, j.lastRun); } catch { j.lastFound = null; } }
  const n = d.seed(jobs);
  if (n) console.log(`[mock] 게스트 조사 스케줄 데모: 작업 ${n}개(게스트 접속 0 — 실행은 합성 자료로 발견 수만 채운다)`);
  return { seeded: n };
}
// 스케줄러(security/guestScanScheduler.js)는 이 파일을 가져다 쓴다(runJob → demoGuestScanFound) — 거꾸로 가져오면 순환이라(arch2579 SCC)
//   넣기 함수(seedDemoGuestScans)는 부르는 쪽(데모 틱 idrac.js)이 `seed` 로 넘긴다.
async function defaultDeps(seed) {
  if (typeof seed !== 'function') throw new Error('seed(넣기 함수)가 없습니다 — 데모 틱이 guestScanScheduler.seedDemoGuestScans 를 넘깁니다');
  const [{ isMockVcenter }, users] = await Promise.all([import('../generator.js'), import('./users.js')]);
  return { isMockVc: isMockVcenter, seed, found: (j, snap, at) => demoGuestScanFound(j, snap, at, users) };
}
/** 시험 전용. */
export function _resetGuestScanDemoForTest() { _state = null; }
