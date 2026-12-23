/**
 * inventory/natureView.js — VM 성격 수동 지정 **목록** 줄(순수 · v3.80 · 설계 docs/design/real-os-nature 시안 ② Manage).
 *
 * 상태(state) — 결정 ③ '기한 없음 + 다시 확인':
 *   · review  지정(또는 마지막 확인) 뒤 OS 종류 · 주 버전이 바뀜(os-inventory.db 변경 이력) · 지정(또는 확인)한 지 1년 넘음.
 *   · cleanup 지워도 판정이 같다 — 자동 판정과 같아짐 · VM 이 인벤토리에 없음(그 vCenter 를 **다 읽었을 때만**) · vCenter 가 등록부에서 빠짐.
 *            표시만 한다 — 자동으로 지우지 않는다(vCenter 를 잠시 못 읽은 것과 VM 이 지워진 것을 늘 가를 수는 없다 · 지정이 사라지면 같은 경고가 되살아난다).
 *   · unknown VM 이 스냅샷에 없는데 그 vCenter 를 다 읽지 못했다(연결 끊김 · 초기 수집 · 긴급중단 동결) — '없음' 으로 단정하지 않는다.
 *   · ok      그 밖.
 * '다 읽은 vCenter' 는 기록기 정리와 같은 판정(osStore.pruneScopeOf — 라우트가 넘긴다) · REST 로 받는 vCenter 는 VM 고유 ID 가 없어 '없음' 을 판정하지 않는다.
 * 못 읽은 값(저장소를 못 여는 중 — latestOf · changesOf 가 undefined)은 '바뀌지 않음' 이 아니다 — osChangeUnread 로 따로 알린다.
 */
import { natureKey, natureRevOf, natureBaseOf, natureUuidOf } from './vmNature.js';
import { OS_KINDS, identifyGuest, labelOfIdentity } from './osIdentity.js';

export const NATURE_REVIEW_AFTER_MS = 365 * 86_400_000;
/** 지정 · 확인 시각이 이만큼 넘게 미래면 '시각이 미래'(시계 어긋남 — 작은 NTP 보정은 넘긴다). */
export const NATURE_FUTURE_SLACK_MS = 3_600_000;

/**
 * 이력 판정 열쇠(osRecorder.idLabel — '종류|버전 행|에디션' · 모르는 종류는 '?이름|주.부|') → 종류 · 주 버전.
 *   주 버전은 종류의 판 단위(osIdentity OS_KINDS.unit)로 — 디버깅 1회차: Windows 10 · 11 의 기능 업데이트(21H2 → 22H2)를 '주 버전 바뀜' 으로 읽어
 *   해마다 모든 윈도 클라이언트 지정이 '다시 확인' 으로 갔다. 그리고 판이 이름 하나인 종류(서버 '2012 R2' · 'SAC 1909' · 옛 윈도 '8.1')는 첫 낱말만 보면 다른 판을 같게 읽었다.
 *   · feature(Windows 10 · 11): 기능 업데이트는 같은 판 — 채널(LTSC · LTSB 판)이 바뀔 때만 · 옛 윈도(7 · 8 · 8.1 · XP · Vista)는 판 이름 전체
 *   · release(Windows Server): 판 이름 전체('2012' ≠ '2012 R2' · 'SAC 1909' ≠ 'SAC 2004')
 *   · 그 밖(리눅스 · 모르는 종류): 첫 낱말의 첫 마디('9.4' → '9' · '15 SP5' → '15')
 */
export function labelMajor(label) {
  if (typeof label !== 'string' || !label) return null;
  const [kind = '', ver = ''] = label.split('|');
  if (!kind) return null;
  const v = String(ver).trim();
  if (!v) return { kind, major: '' };
  const unit = OS_KINDS[kind]?.unit;
  let major;
  // yymm(Ubuntu) — yy.mm 하나가 지원 기간이 따로인 판이다(수명 표도 판마다 한 행). 'LTS' 꼬리만 뗀다(디버깅 2회차: 22.04 → 22.10 을 같은 판으로 읽었다)
  if (kind === 'windows-legacy' || unit === 'release') major = v;
  else if (unit === 'yymm') major = v.replace(/\s*LTS$/i, '');
  else if (unit === 'feature') major = /^LTS[BC]\b/i.test(v) ? v : 'GA';
  else major = v.split(/[.\s]/)[0] || '';
  return { kind, major };
}
/**
 * 변경 이력 한 줄의 판정 열쇠 둘 — Tools 보고(src 'tools')는 기록기 idLabel 글 그대로, 게스트 조회(src 'guest')는 '계열|osId|버전' 글이라
 *   판정 코어(identifyGuest — 표시 이름 + 버전)로 다시 읽어 같은 꼴로 맞춘다(디버깅 2회차: 두 번째 칸 osId 를 버전으로 읽어 Rocky 8 → 9 를 놓쳤다).
 */
export function changeLabels(c) {
  if (c?.src !== 'guest') return { from: c?.from_label, to: c?.to_label };
  const g = (label, text) => {
    if (typeof label !== 'string') return null;
    const [family = '', osId = '', osVersion = ''] = label.split('|');
    return labelOfIdentity(identifyGuest({ os: typeof text === 'string' ? text : '', family, osId, osVersion }));
  };
  return { from: g(c.from_label, c.from_text), to: g(c.to_label, c.to_text) };
}
/** 두 판정 열쇠의 종류 또는 주 버전이 다른가(마이너 · 서비스 팩 · 패치는 지정을 낡게 하지 않는다 — 결정 ③ '종류 · 주 버전'). 하나라도 못 읽으면 false. */
export function majorChanged(fromLabel, toLabel) {
  const a = labelMajor(fromLabel); const b = labelMajor(toLabel);
  if (!a || !b) return false;
  return a.kind !== b.kind || (a.major !== '' && b.major !== '' && a.major !== b.major);
}

/** 정리 대상 사유(지워도 판정이 같다) — 상태가 '다시 확인' 보다 먼저다. */
export const NATURE_CLEANUP_WHY = Object.freeze(['missing', 'vcRemoved', 'sameAsAuto']);

/**
 * 스냅샷의 VM 색인 — VM id · 고유 ID 열쇠 · 겹친 열쇠 · REST 로 받는 vCenter(지정 목록 · Summary · 대상 해석 한 벌). isRest(vc) — vcSource.restCollected(부르는 쪽이 넘긴다 · 이 모듈은 순수).
 *   REST 로 받는 vCenter 의 VM 은 고유 ID 가 없어 열쇠를 만들지 않는다.
 */
export function natureVmIndex(snap, isRest = () => false) {
  const byId = new Map(); const byKey = new Map(); const dup = new Set();
  const rest = new Set((snap?.vcenters || []).filter((vc) => vc && vc.id != null && isRest(vc)).map((vc) => String(vc.id)));
  for (const vm of snap?.vms || []) {
    if (!vm || vm.vcenterId == null || vm.id == null) continue;
    byId.set(`${vm.vcenterId}\n${vm.id}`, vm);
    const u = rest.has(String(vm.vcenterId)) ? null : natureUuidOf(vm);
    if (!u) continue;
    const k = natureKey(String(vm.vcenterId), u);
    if (byKey.has(k)) dup.add(k); else byKey.set(k, vm);
  }
  return { byId, byKey, rest, dup };
}

/**
 * 지정 하나가 지금 VM 과 어떻게 이어지는가 — 지정 목록(natureRows) · Summary 의 '다시 확인' 수가 **같은 판정**을 쓴다
 *   (디버깅 1회차: Summary 는 정리 대상을 빼지 않아 링크를 따라간 목록의 '다시 확인' 수와 달랐다).
 * @param {{ vmByKey:Map, vmById?:Map, dupKeys?:Set|null, scope:object|null, restVc:Set, sameOf:(vm:object)=>boolean }} ctx  sameOf — 그 VM 의 자동 판정이 지정과 같은가
 * @returns {{ vm:object|null, present:boolean|null, why:string[] }} why — dupKey · uuidUnread · vcRemoved · missing · sameAsAuto 가운데 하나 이하
 */
export function naturePresenceOf(e, { vmByKey, vmById = new Map(), dupKeys = null, scope, restVc, sameOf, mockVc = null }) {
  const key = natureKey(e.vcenterId, e.uuid);
  // 데모 데이터로 채운 vCenter(DATA_SOURCE=auto 접속 실패 등) — 실제 인벤토리를 읽은 것이 아니다: 있음 · 없음 · 같음을 말하지 않는다(디버깅 2회차 — Summary · VM 목록도 데모 vCenter 를 뺀다)
  if (mockVc && mockVc.has(String(e.vcenterId))) return { vm: null, present: null, why: [] };
  const vm = vmByKey.get(key) || null;
  const why = []; let present = true;
  // 5축 2회차 N2: 같은 vCenter 에 같은 고유 ID 의 VM 이 둘이면 판정에 이 지정을 쓰지 않는다(vmNature.natureOfVm) — 목록도 '정상' 이라 하지 않고 모른다고 말한다
  if (dupKeys && dupKeys.has(key)) { present = null; why.push('dupKey'); }
  else if (!vm) {
    const vc = String(e.vcenterId);
    // 5축 L1: 지정에 적힌 VM id 의 VM 이 있는데 이번 수집에서 고유 ID 를 읽지 못했으면(접근 불가 등) '없음' 이 아니다 — 모른다.
    //   그 VM 이 **다른** 고유 ID 를 말하면 moref 를 다시 받은 다른 VM 이다(그때는 아래 판정 그대로).
    const byId = e.vmId ? vmById.get(`${vc}\n${e.vmId}`) : null;
    const byIdUuid = byId ? natureUuidOf(byId) : null;
    if (byId && !byIdUuid && !restVc.has(vc)) { present = null; why.push('uuidUnread'); }
    else if (scope && scope.registryKnown && !scope.known.has(vc)) { present = false; why.push('vcRemoved'); }
    else if (scope && scope.complete.has(vc) && !restVc.has(vc)) { present = false; why.push('missing'); }
    else present = null;   // 다 읽지 못한 vCenter — 모른다
  } else if (sameOf(vm)) why.push('sameAsAuto');
  return { vm, present, why };
}

/**
 * @param {object[]} entries  범위로 거른 지정(natureManual 항목)
 * @param {{ vmByKey:Map<string,object>, vmById?:Map<string,object>, rowsByVm:Map<string,object>, scope:{complete:Set<string>, known:Set<string>, registryKnown:boolean}|null, restVc:Set<string>,
 *   latestOf:(vc:string, uuid:string)=>object|null|undefined, changesOf:(vc:string, uuid:string)=>object[]|undefined, now:number, admin:boolean,
 *   writable:Set<string>|null, vcNames:Map<string,string> }} o
 *   rowsByVm — 같은 범위의 VM 목록 줄(osActual.buildOsActualVms chip 'manual' — 열쇠 'vcenterId\nvmId') · writable null = 쓰기 무제한
 */
export function natureRows(entries, { vmByKey, vmById = new Map(), dupKeys = null, rowsByVm, scope, restVc, latestOf, changesOf, now, admin, writable, vcNames, mockVc = null }) {
  const out = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    const key = natureKey(e.vcenterId, e.uuid);
    const vm = vmByKey.get(key) || null;
    const row = vm ? rowsByVm.get(`${e.vcenterId}\n${vm.id}`) || null : null;
    const rev = natureRevOf(e);   // 판(쓰기 전제 — 화면이 돌려보낸다)
    const base = natureBaseOf(e);   // 지정 · 다시 확인 시각(벽시계) — 기한 · OS 바뀜 판정은 이것으로(판은 시각이 아니다 · 반증 E 2회차 N3)
    const why = [];
    let osChange = null; let osChangeUnread = false; let lastSeenAt = null;
    // 지정 · 확인 시각이 지금보다 미래(시계가 앞서 있던 포탈이 적음 — 되감긴 시계와 가를 수 없다): 기한 · OS 바뀜을 그 시각으로 판정하면 놓친다 — '확인 못 함'(디버깅 2회차)
    const future = base > now + NATURE_FUTURE_SLACK_MS;
    if (future) why.push('futureAt');
    // 지정 뒤 OS 종류 · 주 버전이 바뀜 — 지정 · 다시 확인 시각 뒤의 이력만(오래된 순 · 묻히지 않게 — 디버깅 2회차). 표시는 '첫 주 버전 변경 전 OS → 지금 OS'
    const ch = future ? null : changesOf(e.vcenterId, e.uuid, base);
    if (ch === undefined) osChangeUnread = true;
    else if (ch) {
      const rows = ch.filter((c) => Number(c.at) > base);
      const hit = rows.find((c) => { const l = changeLabels(c); return majorChanged(l.from, l.to); });
      if (hit) {
        const last = rows.reduce((a, c) => (Number(c.at) >= Number(a.at) ? c : a), hit);
        why.push('osChanged'); osChange = { from: hit.from_text || null, to: last.to_text || hit.to_text || null, at: Number(hit.at) || null };
      }
    }
    if (!future && now - base > NATURE_REVIEW_AFTER_MS) why.push('old');
    // 있음 · 정리 판정은 Summary 와 한 벌(naturePresenceOf) — 자동 판정과 같음은 VM 목록 줄의 판정(같은 판정 함수 natureOfVm)으로
    const pr = naturePresenceOf(e, { vmByKey, vmById, dupKeys, scope, restVc, mockVc, sameOf: () => !!(row && row.manual && row.auto === row.manual) });
    const { present } = pr; why.push(...pr.why);
    if (!vm && !(dupKeys && dupKeys.has(key))) {
      const lr = latestOf(e.vcenterId, e.uuid);
      lastSeenAt = lr && Number.isFinite(Number(lr.observed_at)) ? Number(lr.observed_at) : null;
    }
    // 저장소를 못 읽어 OS 바뀜을 확인하지 못한 줄 · 시각이 미래인 줄은 '정상' 이라 하지 않는다(못 읽은 값은 0 이 아니다 — 디버깅 2회차)
    const state = why.some((w) => NATURE_CLEANUP_WHY.includes(w)) ? 'cleanup'
      : why.some((w) => w === 'osChanged' || w === 'old') ? 'review' : present === null || osChangeUnread || future ? 'unknown' : 'ok';
    out.push({
      vcenterId: e.vcenterId, vcenterName: vcNames.get(String(e.vcenterId)) || null, uuid: e.uuid,
      vmId: vm ? vm.id : e.vmId, vmName: vm ? (vm.name || '') : e.vmName, present,
      nature: e.nature, product: e.product, rev, at: e.at, reviewedAt: e.reviewedAt,
      ...(admin ? { by: e.by, reason: e.reason, reviewedBy: e.reviewedBy } : {}),
      vm: row ? { os: row.os, version: row.version, status: row.status, generalStatus: row.generalStatus || null, end: row.end || null, nature: row.nature, powerState: row.powerState } : null,
      auto: row ? row.auto || null : null, autoProduct: row ? row.autoProduct || null : null,
      state, why, osChange, osChangeUnread, lastSeenAt,
      writable: writable == null || writable.has(String(e.vcenterId)),
    });
  }
  const order = { review: 0, cleanup: 1, unknown: 2, ok: 3 };
  out.sort((a, b) => order[a.state] - order[b.state] || String(a.vcenterName || a.vcenterId).localeCompare(String(b.vcenterName || b.vcenterId)) || String(a.vmName).localeCompare(String(b.vmName)));
  return out;
}
