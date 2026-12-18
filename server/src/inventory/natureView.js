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

export const NATURE_REVIEW_AFTER_MS = 365 * 86_400_000;

/** 이력 판정 열쇠(osRecorder.idLabel — '종류|버전 행|에디션' · 모르는 종류는 '?이름|주.부|') → 종류 · 주 버전. */
export function labelMajor(label) {
  if (typeof label !== 'string' || !label) return null;
  const [kind = '', ver = ''] = label.split('|');
  if (!kind) return null;
  const major = String(ver).trim().split(/[.\s]/)[0] || '';
  return { kind, major };
}
/** 두 판정 열쇠의 종류 또는 주 버전이 다른가(마이너 · 서비스 팩 · 패치는 지정을 낡게 하지 않는다 — 결정 ③ '종류 · 주 버전'). 하나라도 못 읽으면 false. */
export function majorChanged(fromLabel, toLabel) {
  const a = labelMajor(fromLabel); const b = labelMajor(toLabel);
  if (!a || !b) return false;
  return a.kind !== b.kind || (a.major !== '' && b.major !== '' && a.major !== b.major);
}

/**
 * @param {object[]} entries  범위로 거른 지정(natureManual 항목)
 * @param {{ vmByKey:Map<string,object>, vmById?:Map<string,object>, rowsByVm:Map<string,object>, scope:{complete:Set<string>, known:Set<string>, registryKnown:boolean}|null, restVc:Set<string>,
 *   latestOf:(vc:string, uuid:string)=>object|null|undefined, changesOf:(vc:string, uuid:string)=>object[]|undefined, now:number, admin:boolean,
 *   writable:Set<string>|null, vcNames:Map<string,string> }} o
 *   rowsByVm — 같은 범위의 VM 목록 줄(osActual.buildOsActualVms chip 'manual' — 열쇠 'vcenterId\nvmId') · writable null = 쓰기 무제한
 */
export function natureRows(entries, { vmByKey, vmById = new Map(), dupKeys = null, rowsByVm, scope, restVc, latestOf, changesOf, now, admin, writable, vcNames }) {
  const out = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    const key = natureKey(e.vcenterId, e.uuid);
    const vm = vmByKey.get(key) || null;
    const row = vm ? rowsByVm.get(`${e.vcenterId}\n${vm.id}`) || null : null;
    const rev = natureRevOf(e);   // 판(쓰기 전제 — 화면이 돌려보낸다)
    const base = natureBaseOf(e);   // 지정 · 다시 확인 시각(벽시계) — 기한 · OS 바뀜 판정은 이것으로(판은 시각이 아니다 · 반증 E 2회차 N3)
    const why = [];
    let osChange = null; let osChangeUnread = false; let lastSeenAt = null;
    // 지정 뒤 OS 종류 · 주 버전이 바뀜 — 지정 · 다시 확인 시각 뒤의 이력만
    const ch = changesOf(e.vcenterId, e.uuid);
    if (ch === undefined) osChangeUnread = true;
    else {
      const hit = (ch || []).find((c) => Number(c.at) > base && majorChanged(c.from_label, c.to_label));
      if (hit) { why.push('osChanged'); osChange = { from: hit.from_text || null, to: hit.to_text || null, at: Number(hit.at) || null }; }
    }
    if (now - base > NATURE_REVIEW_AFTER_MS) why.push('old');
    let present = true;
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
      const lr = latestOf(e.vcenterId, e.uuid);
      lastSeenAt = lr && Number.isFinite(Number(lr.observed_at)) ? Number(lr.observed_at) : null;
    } else if (row && row.manual && row.auto === row.manual) why.push('sameAsAuto');
    const state = why.some((w) => w === 'missing' || w === 'vcRemoved' || w === 'sameAsAuto') ? 'cleanup'
      : why.some((w) => w === 'osChanged' || w === 'old') ? 'review' : present === null ? 'unknown' : 'ok';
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
