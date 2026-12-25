/**
 * svctree/backup.js — VM 한 대가 **어느 솔루션으로 백업되는가**(순수). 시안 docs/design/svc-inventory-vcenter-tree/README.md 14절(2026-12-23 컨펌).
 *   기준은 Backup › Summary 의 '실제 백업' 과 같다(veeam/backupPolicy.js actualOf): Veeam = 그 VM 이 Veeam 대조에 있다 · Bareos = 원장에 그 VM 의 잡이 있다.
 *   템플릿 · vCLS 를 세지 않는 것도 같다 — 그 판정은 합계(build.js addVm)가 하고 여기서는 VM 하나의 사실만 말한다.
 *   마지막 백업이 성공했는지는 보지 않는다 — 그것은 추가 자료 '최근 백업' 이 따로 말한다.
 *   값: true(백업됨) · false(백업되지 않는다고 확인) · null(지금 모름) · undefined(그 vCenter 가 그 솔루션과 이어지지 않았다). 모름과 미연동은 '안 됨' 이 아니다.
 */
import { lastOkOf } from '../veeam/backupPolicy.js';

/**
 * @param {null|{known:boolean, absentKnown:boolean, byVm:object}} veeam 그 vCenter 의 Veeam 대조(routes/api/veeam.js veeamActualOf) — null = 이어지지 않음
 * @param {undefined|{job:boolean|null, ok:number|null}} bareos 그 VM 의 Bareos 잡(routes/api/svcInventory.js bareosOfVm) — undefined = 이어지지 않음
 * @returns {{ v:boolean|null|undefined, b:boolean|null|undefined, at?:number }} at = 두 솔루션의 마지막 성공 가운데 늦은 것 · 0 = 백업이 한 번도 없다고 확인됨 · 없음 = 시각을 모름
 */
export function actualBackup(veeam, id, bareos) {
  const hit = veeam?.known && Object.hasOwn(veeam.byVm, id) ? veeam.byVm[id] : null;
  const v = !veeam ? undefined : hit ? true : veeam.known && veeam.absentKnown ? false : null;
  const b = bareos === undefined ? undefined : bareos.job;
  const last = lastOkOf({ v: v === true ? hit : v === null ? undefined : null, b: b === true ? { job: true, ok: bareos.ok } : b === null ? null : undefined });
  return { v, b, ...(last.at ? { at: last.at } : last.never && (v !== undefined || b !== undefined) ? { at: 0 } : {}) };
}
