/**
 * invarchive/rules.js — 인벤토리 보관(오프라인 vCenter 포함 전체 내보내기의 저장소) 규칙(순수 — 파일 · 타이머 · 네트워크 없음).
 * 설계 docs/design/offline-inventory-export/README.md(컨펌 2026-12-07 '구현해' — 결정 D1~D8 권장안).
 *
 * 보관 단위 = vCenter 하나의 스냅샷 조각(vcenter 항목 · hosts · vms · datastores · networks). 세대는 네 종류:
 *   latest(최근본 — 정한 간격마다 덮어씀) · daily(일 세대 — 하루 한 번 굳힘 · 실시간 전용 칸 함께) ·
 *   fail(장애 직전 — 끊김이 FAIL_CONFIRM_MS 넘게 이어지면 그 직전의 마지막 정상 값) · drop(급변 직전 — VM · 호스트 수가 급감하면 덮어쓰기 전의 값).
 * 반증 2회차 뒤 재설계(2026-12-07): **세대는 쓸 때 스스로 완결**된다 — 실시간 칸이 없는 세대(최근본 · 장애 직전 · 급변 직전)는 쓸 때 그 데이터 시각 이전의
 *   가장 새 일 세대 조회분을 하드 링크(안 되면 복사)로 붙인다. 읽을 때 다른 세대를 빌리지 않으므로 보존 · 삭제가 다른 세대의 칸을 없애지 못한다.
 * '못 읽은 값은 0 이 아니다'(CLAUDE.md): 끊긴 vCenter 의 빈 목록은 세대를 만들지 않고 앞 세대를 덮지 않는다.
 */
import { numOrNull } from '../util/numOrNull.js';
import { DAY_OFFSET_MIN } from '../util/dayKey.js';

export const KINDS = Object.freeze(['latest', 'daily', 'fail', 'drop']);
export const KIND_TEXT = Object.freeze({ latest: '최근본', daily: '일 세대', fail: '장애 직전', drop: '급변 직전' });
/** 급변 판정의 최소 규모 — 이보다 작은 vCenter 는 몇 대만 지워도 비율이 커 세대가 쏟아진다. */
export const DROP_MIN_VMS = 10;
export const DROP_MIN_HOSTS = 3;
/** 엣지가 올린 실시간 칸이 일 세대에 실릴 수 있는 나이(그보다 오래되면 '엣지 보고 없음'). */
export const INBOX_MAX_AGE_MS = 36 * 3_600_000;
/** 지금 값이 아닌 사유(vcStateOf 의 why) — 화면(web offlineExportText.WHY_TEXT 와 같은 글자 · 시험 대조) · 00 읽는법 공용. 모르는 코드는 그대로. */
export const WHY_TEXT = Object.freeze({ maintenance: '점검 중', unreachable: '접속 불가', stale: '보고 끊김', pending: '첫 수집 전', stopped: '긴급중단(수집 멈춤)', unknown: '상태 모름' });
/**
 * '지금 값' 을 고를 때 실시간 전용 칸(NIC MAC · UUID · 생성일 · 디스크 파일)을 어디서 얻나 — 화면 · 내보내기 공용 판정 하나(5축 F7 · T5).
 *   정상이 아니면(끊김 · 점검 · 긴급중단으로 얼어 있음 — 호출부가 samplingUnreadReasons 로 판정) 로그인하지 않는다(반증 M8) → 'none'.
 *   엣지 위임(collectSource 'site')이면 중앙은 그 vCenter 에 로그인하지 않는다 — 엣지가 올린 조회분(INBOX_MAX_AGE_MS 안)이 있으면 'edge', 없으면 'edge-none'.
 *   그 밖은 내려받을 때 조회('query').
 * @returns {{ mode:'query'|'edge'|'edge-none'|'none', at?:number, vms?:number|null }}
 */
export function currentLiveOf(vc, st, entry, now = Date.now()) {
  if (!vc || st?.state !== 'fresh') return { mode: 'none' };
  if (vc.collectSource === 'site') {
    const ib = entry?.inbox;
    const at = numOrNull(ib?.at);
    return at != null && now - at <= INBOX_MAX_AGE_MS && at <= now + 5 * 60_000 ? { mode: 'edge', at, vms: numOrNull(ib.vms) } : { mode: 'edge-none' };
  }
  return { mode: 'query' };
}
/**
 * 장애 직전을 굳히기까지 끊김이 이어져야 하는 시간. 한 번의 수집 시한 초과 · 짧은 깜빡임은 굳히지 않는다(반증 M1 — 깜빡임마다 세대가 쌓였다).
 * 반증 2회차 2-1: 예전 '마지막 장애 직전에서 6시간 억제' 는 깜빡임 · 점검 뒤 진짜 장애의 장애 직전을 막았다 — 시간 억제를 없애고 '이어진 끊김' 과
 * '같은 데이터 시각이면 다시 굳히지 않음' 으로 바꿨다.
 */
export const FAIL_CONFIRM_MS = 10 * 60_000;
/** vCenter 마다 남기는 장애 직전 · 급변 직전 세대 수의 상한 — 넘으면 사고마다 첫 세대를 지키고 그 밖을 오래된 것부터(반증 2회차 2-4). */
export const EVENT_MAX_PER_VC = 30;
/** 사고 묶음 — 앞 세대와 이보다 멀리 떨어진 장애 직전 · 급변 직전은 새 사고의 첫 세대다(상한 정리에서 지킨다). */
export const EPISODE_GAP_MS = 24 * 3_600_000;
/** 오류 문구에서 서버 파일 경로를 뺀다(반증 M7 · L6 — 화면 · 00 읽는법 · 감사에 경로가 실렸다). */
export const safeErrText = (e) => String(e?.message || e || '').replace(/(?:[A-Za-z]:)?(?:\/[^\s'"`,)]+)+/g, '(경로)').slice(0, 300);

/** 설정 칸 — [기본, 최소, 최대]. 화면은 이 값을 응답으로 받아 그린다(숫자를 박지 않는다). */
export const LIMITS = Object.freeze({
  latestIntervalMin: Object.freeze([60, 10, 1440]),
  dailyKeepDays: Object.freeze([14, 1, 365]),
  eventKeepDays: Object.freeze([90, 1, 3650]),
  dropPct: Object.freeze([30, 5, 95]),
  maxMB: Object.freeze([2048, 256, 102_400]),
});
export const DEFAULTS = Object.freeze({
  enabled: true, liveDaily: true, dailyTime: '00:10',
  ...Object.fromEntries(Object.entries(LIMITS).map(([k, [d]]) => [k, d])),
});
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * 설정 정규화 — 빠진 칸은 이전 값(없으면 기본). 형식 오류는 { error, field }(400).
 * @returns {{ settings: object } | { error: string, field: string }}
 */
export function normalizeSettings(input, cur = DEFAULTS) {
  const p = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const base = { ...DEFAULTS, ...(cur && typeof cur === 'object' ? cur : {}) };
  const out = {};
  for (const k of ['enabled', 'liveDaily']) {
    if (p[k] === undefined) out[k] = base[k] === true || (base[k] !== false && DEFAULTS[k]);
    else if (typeof p[k] === 'boolean') out[k] = p[k];
    else return { error: `${k} 는 참 · 거짓이어야 합니다.`, field: k };
  }
  if (p.dailyTime === undefined) out.dailyTime = HHMM.test(String(base.dailyTime)) ? String(base.dailyTime) : DEFAULTS.dailyTime;
  else if (typeof p.dailyTime === 'string' && HHMM.test(p.dailyTime)) out.dailyTime = p.dailyTime;
  else return { error: '일 세대를 굳히는 시각은 HH:MM(00:00~23:59)이어야 합니다.', field: 'dailyTime' };
  for (const [k, [, lo, hi]] of Object.entries(LIMITS)) {
    const raw = p[k] === undefined ? base[k] : p[k];
    // 글자 숫자('14')는 받되 빈칸 · null · 소수 · 범위 밖은 거절한다(Number('') === 0 함정 — util/numOrNull)
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (!Number.isInteger(n) || n < lo || n > hi) {
      if (p[k] === undefined) { out[k] = LIMITS[k][0]; continue; }   // 저장본이 손으로 틀렸으면 기본으로(그 칸만)
      return { error: `${k} 는 ${lo}~${hi} 사이의 정수여야 합니다.`, field: k };
    }
    out[k] = n;
  }
  return { settings: out };
}

/**
 * 이 tick 에 vCenter 가 어떤 상태인가(스냅샷 항목 하나 — 공용 판정 둘을 잇는다: 사본을 만들지 않는다).
 * @param {object} vc 스냅샷 vcenters[] 항목 @param {number} vmCount 스냅샷에 실린 그 vCenter 의 VM 수
 * @param {{ unreadWhy: (vc)=>string|null, unreadReason: (vc, n)=>string|null, collectedAt: (vc)=>number|null }} f
 *   unreadWhy = metrics/unreadVcenters 의 사유(점검 중 · 연결 실패 이월 · 엣지 보고 끊김) · unreadReason = vmtrack/diff.inventoryUnreadReason ·
 *   collectedAt = publicapi/time.vcCollectedAtOf(그 값을 실제로 읽은 시각 — 모르면 null)
 * @returns {{ state:'skip'|'fresh'|'old'|'none', at:number|null, why?:string }}
 *   fresh = 지금 값(보관한다) · old = 지금 값이 아닌 마지막 값을 서빙 중(장애 직전 세대의 재료) · none = 값 없음 · skip = 비활성
 */
export function vcStateOf(vc, vmCount, f) {
  if (!vc || vc.id == null) return { state: 'skip', at: null };
  if (vc.status === 'disabled') return { state: 'skip', at: null, why: 'disabled' };
  const why = f.unreadWhy(vc);
  const at = numOrNull(f.collectedAt(vc));
  if (!why) {
    // 연결은 됐는데 목록이 비었을 수 있다(진짜 0 대) — inventoryUnreadReason 이 connected 면 null 이다(읽음).
    return f.unreadReason(vc, vmCount) ? { state: 'none', at: null, why: String(vc.status || 'unknown') } : { state: 'fresh', at };
  }
  return Number(vmCount) > 0 ? { state: 'old', at, why } : { state: 'none', at: null, why };
}

/**
 * 급감인가 — 직전 보관본(prev)보다 VM 또는 호스트 수가 pct% 넘게 줄었는가. 작은 vCenter 는 보지 않는다(DROP_MIN_*).
 * @param {{vms:number, hosts:number}|null} prev @param {{vms:number, hosts:number}} cur
 * @returns {null|{ vmsFrom:number, vmsTo:number, hostsFrom:number, hostsTo:number }}
 */
export function dropOf(prev, cur, pct) {
  if (!prev || !cur) return null;
  const pv = numOrNull(prev.vms); const cv = numOrNull(cur.vms);
  const ph = numOrNull(prev.hosts); const ch = numOrNull(cur.hosts);
  const ratio = 1 - Number(pct) / 100;
  // 0 대로 줄면 규모와 무관하게 급변이다(반증 L7 — 작은 vCenter 가 통째로 지워지면 지우기 전 값이 14일 뒤 사라졌다)
  const vmDrop = pv != null && cv != null && ((pv >= DROP_MIN_VMS && cv <= Math.floor(pv * ratio)) || (pv >= 1 && cv === 0));
  const hostDrop = ph != null && ch != null && ((ph >= DROP_MIN_HOSTS && ch <= Math.floor(ph * ratio)) || (ph >= 1 && ch === 0));
  return vmDrop || hostDrop ? { vmsFrom: pv, vmsTo: cv, hostsFrom: ph, hostsTo: ch } : null;
}

/**
 * 가장 최근의 일 세대 시각(now 이하) — 포탈 시각(offsetMin) HH:MM. 못 읽으면 null.
 */
export function dailySlotOf(now, time, offsetMin = DAY_OFFSET_MIN) {
  const m = HHMM.exec(String(time || ''));
  const t = numOrNull(now);
  if (!m || t == null) return null;
  const local = t + offsetMin * 60_000;
  const day = Math.floor(local / 86_400_000) * 86_400_000;
  let slot = day + (Number(m[1]) * 60 + Number(m[2])) * 60_000 - offsetMin * 60_000;
  if (slot > t) slot -= 86_400_000;
  return slot;
}

/**
 * 보존 계획(순수) — 지울 세대 id. 지키는 것: 각 vCenter 의 가장 새 세대 한 벌(끊긴 · 등록 해제된 vCenter 의 마지막 값) · 최근본 ·
 * 보존 기간 안의 세대. 상한(maxMB)을 넘으면 **일 세대만** 오래된 것부터 더 지운다(장애 직전 · 급변 직전은 상한으로 지우지 않는다).
 * 세대는 스스로 완결이라(실시간 칸을 함께 지닌다) 다른 세대가 빌려 쓰는 일 세대를 따로 지킬 것이 없다(반증 2회차 2-2 — 예전 '빌림 보호' 는 작동하지 않았다).
 * 크기는 세대마다 실시간 칸 크기를 더한 값이다 — 하드 링크로 붙인 칸은 디스크에서 한 벌이라 실제보다 크게 센다(상한이 일찍 걸리는 쪽 — 지우는 쪽은 일 세대뿐).
 * @param {Array<{vcId:string, id:string, kind:string, savedAt:number, bytes:number}>} gens 모든 vCenter 의 세대
 * @returns {{ remove: Array<{vcId:string, id:string, why:'age'|'cap'}>, totalBytes:number, keptBytes:number, overCap:boolean }}
 */
export function prunePlan(gens, now, settings) {
  const s = { ...DEFAULTS, ...(settings || {}) };
  const list = (Array.isArray(gens) ? gens : []).filter((g) => g && g.vcId != null && g.id);
  const newest = new Map();
  for (const g of list) { const cur = newest.get(g.vcId); if (!cur || (Number(g.savedAt) || 0) > (Number(cur.savedAt) || 0)) newest.set(g.vcId, g); }
  const keepAge = (g) => (g.kind === 'daily' ? s.dailyKeepDays : s.eventKeepDays) * 86_400_000;
  const protectedOf = (g) => g.kind === 'latest' || newest.get(g.vcId) === g;
  const remove = []; const removed = new Set();
  for (const g of list) {
    if (protectedOf(g)) continue;
    if (now - (Number(g.savedAt) || 0) > keepAge(g)) { remove.push({ vcId: g.vcId, id: g.id, why: 'age' }); removed.add(g); }
  }
  // 장애 직전 · 급변 직전 개수 상한(vCenter 마다 — 반증 M1). 사고마다 첫 세대(사고 직전 값 — 가장 값지다)는 지키고 그 밖을 오래된 것부터 지운다
  //   (반증 2회차 2-4: 오래된 것부터 지우면 0 대 ↔ 가짜 VM 을 반복하는 공격이 사고 직전 급변 직전을 밀어냈다). 지킨 것만으로 넘으면 둔다.
  const events = new Map();
  for (const g of list) if (!removed.has(g) && (g.kind === 'fail' || g.kind === 'drop') && !protectedOf(g)) { if (!events.has(g.vcId)) events.set(g.vcId, []); events.get(g.vcId).push(g); }
  for (const arr of events.values()) {
    if (arr.length <= EVENT_MAX_PER_VC) continue;
    arr.sort((a, b) => (Number(a.savedAt) || 0) - (Number(b.savedAt) || 0));
    const first = new Set(); let prev = -Infinity;
    for (const g of arr) { const t = Number(g.savedAt) || 0; if (t - prev > EPISODE_GAP_MS) first.add(g); prev = t; }
    let n = arr.length;
    for (const g of arr) {
      if (n <= EVENT_MAX_PER_VC) break;
      if (first.has(g)) continue;
      remove.push({ vcId: g.vcId, id: g.id, why: 'count' }); removed.add(g); n -= 1;
    }
  }
  const totalBytes = list.reduce((n, g) => n + (Number(g.bytes) || 0), 0);
  let kept = list.filter((g) => !removed.has(g)).reduce((n, g) => n + (Number(g.bytes) || 0), 0);
  const cap = s.maxMB * 1_048_576;
  if (kept > cap) {
    const dailies = list.filter((g) => !removed.has(g) && g.kind === 'daily' && !protectedOf(g)).sort((a, b) => (Number(a.savedAt) || 0) - (Number(b.savedAt) || 0));
    for (const g of dailies) {
      if (kept <= cap) break;
      remove.push({ vcId: g.vcId, id: g.id, why: 'cap' }); removed.add(g); kept -= Number(g.bytes) || 0;
    }
  }
  return { remove, totalBytes, keptBytes: kept, overCap: kept > cap };
}

/** 세대 id — 종류 · 시각(UTC 초) · 4자리 꼬리(같은 초 겹침). 파일 이름에 그대로 쓰므로 [a-z0-9-] 만. */
/** 세대 id 에 적힌 시각(UTC 초 — genIdOf 의 역) — 색인을 다시 세울 때 복사한 세대의 보관 시각. 못 읽으면 null. */
export function genIdTime(id) {
  const m = /^[a-z]+-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-/.exec(String(id || ''));
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return Number.isFinite(t) ? t : null;
}
export function genIdOf(kind, at, tail) {
  const d = new Date(numOrNull(at) ?? 0);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const stamp = Number.isFinite(d.getTime()) ? `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}` : '00000000-000000';
  return `${KINDS.includes(kind) ? kind : 'latest'}-${stamp}-${String(tail || '').replace(/[^a-z0-9]/g, '').slice(0, 6) || '0000'}`;
}
export const GEN_ID_RE = /^(latest|daily|fail|drop)-\d{8}-\d{6}-[a-z0-9]{1,6}$/;
