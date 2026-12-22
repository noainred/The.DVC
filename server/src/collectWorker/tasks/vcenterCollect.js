/**
 * collectWorker/tasks/vcenterCollect.js — 작업자가 하는 일 'vcenter.collect': vCenter 하나를 수집해 결과를 돌려준다(작업자 프로세스에서만 실린다).
 *
 * 포탈의 store.refresh 가 직접 부르던 `collectFromVCenter(vc, {signal})` 를 그대로 부른다 — 주기 판정 · 시한 · 인증 멈춤 · 마지막 정상값 · 합치기는 포탈에 남는다.
 * 돌려주는 것: { data(스냅샷 한 vCenter 분량), side: { vcInfo, rows } }
 *   · vcInfo — vCenter 알람 · 작업 · 권한 캐시(화면 API 가 스냅샷이 아니라 캐시를 직접 읽는다 — 포탈이 자기 캐시에 넣는다).
 *   · rows — 구성 캐시 7종의 이 vCenter 상태 줄(서비스 점검 · 화면 머리말이 읽는다 — collectWorker/sideRows.js).
 * 구성 캐시의 **데이터**는 수집 함수가 같은 주기에 스냅샷 객체에 붙여 돌려주므로 따로 보내지 않는다. 캐시 자체는 이 작업자의 메모리에 남아 다음 주기에 쓰인다
 *   (작업자가 다시 뜨면 비고 몇 주기에 걸쳐 다시 찬다 — 포탈을 재시작했을 때와 같다).
 */
import { collectFromVCenter } from '../../vcenter/restClient.js';
import { forceGpuUtilCollect, clearGpuUtilForce } from '../../vcenter/soapClient.js';
import { syncVcConfigCaches, hostCfgStatus } from '../../hostcfg/cache.js';
import { vmCfgStatus } from '../../vmcfg/cache.js';
import { contentionStatus } from '../../contention/cache.js';
import { storPathStatus } from '../../storpath/cache.js';
import { dsCfgStatus } from '../../dscfg/collect.js';
import { clusterCfgStatus } from '../../clustercfg/collect.js';
import { tagInvStatus } from '../../tags/collect.js';
import { getVcInfo } from '../../vcinfo/collect.js';
import { closeAllUpdateSessions } from '../../vcenter/updateSession.js';
import { onWorkerLeave } from '../../util/workerMode.js';

// 작업자가 끝날 때 이 프로세스가 vCenter 에 열어 둔 증분 세션(VC_WAIT_UPDATES)을 로그아웃한다(점검 P-D2 — 시한 안에서만: child.js leave). 세션이 없으면 하는 일이 없다.
onWorkerLeave(() => closeAllUpdateSessions());

const STATUS = { vmcfg: vmCfgStatus, hostcfg: hostCfgStatus, contention: contentionStatus, storpath: storPathStatus, dscfg: dsCfgStatus, clustercfg: clusterCfgStatus, tags: tagInvStatus };
const rowOf = (fn, vcId) => { try { return fn()?.vcenters?.find((v) => v?.vcenterId === vcId) || null; } catch { return null; } };

export function sideOf(vcId) {
  const rows = {};
  for (const [k, fn] of Object.entries(STATUS)) { const r = rowOf(fn, vcId); if (r) rows[k] = r; }
  return { vcInfo: getVcInfo(vcId), rows };
}

export default async function vcenterCollect(args, { signal } = {}) {
  const vc = args?.vc;
  if (!vc || typeof vc !== 'object' || typeof vc.id !== 'string' || !vc.id) throw Object.assign(new Error('vcenter.collect: vc 가 없습니다'), { code: 'WORKER_BAD_ARGS' });
  // 이 작업자가 맡은 vCenter 목록(id · 접속처) — 빠졌거나 접속처가 바뀐 vCenter 의 구성 캐시를 버린다(옛 vCenter 의 같은 moref 값이 새 스냅샷에 붙지 않게 — v2.721).
  if (Array.isArray(args.known)) syncVcConfigCaches(args.known);
  if (args.gpuForce === true) forceGpuUtilCollect();
  try {
    const data = await collectFromVCenter(vc, { signal });
    return { data, side: sideOf(vc.id) };
  } finally {
    if (args.gpuForce === true) clearGpuUtilForce();
  }
}
