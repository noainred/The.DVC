/**
 * vCenter id 네임스페이스 판정 코어 하나 — 인벤토리 원소 id 는 수집기가 늘 `${vc.id}:<moref>` 로 만든다(vcenter/restClient · soapClient · mock 은 `${site.id}:<이름>`).
 *
 * vc.id 자체에 콜론이 있을 수 있다(예 'corp' 와 'corp:dr' 이 함께 등록). 그래서 머리말(`${vcId}:`)만 보면 'corp' 가 'corp:dr:vm-7' 을 제 것으로 본다 —
 * **더 긴 등록 id 가 그 머리말을 가로채면 그쪽 것**이다(최장 프리픽스). v2.767 게스트 디스크 수신(guestdisk/analyze.js)에 있던 판정을 여기로 옮겼다
 * (반증 19회차 E1' — 18회차의 인벤토리 정제 · 정기 보고 VM 묶기가 머리말만 봐 콜론 id 짝에서 다른 법인 VM 을 받았다). 같은 판정을 복제하지 말 것.
 */

/**
 * VM(원소) id 의 소유 vCenter — 알려진 vCenter id 중 `${id}:` 로 시작하는 가장 긴 것.
 * @param {string} vmId
 * @param {Iterable<string>} vcIds 알려진 vCenter id
 * @returns {string|null} 소유 vCenter id(없으면 null)
 */
export function vmOwnerByPrefix(vmId, vcIds) {
  const s = String(vmId || '');
  let best = null;
  for (const raw of vcIds || []) {
    const id = String(raw || '');
    if (id && s.startsWith(`${id}:`) && (best == null || id.length > best.length)) best = id;
  }
  return best;
}

/**
 * 이 vCenter 의 머리말을 가로챌 수 있는 더 긴 등록 id(`${vcId}:` 로 시작) — 한 번 구해 두고 원소마다 `inVcNamespace` 에 넘긴다(O(원소 × 소수)).
 * @param {string} vcId
 * @param {Iterable<string>} knownVcIds 알려진 vCenter id(등록부)
 * @returns {string[]}
 */
export function namespaceShadows(vcId, knownVcIds) {
  const vc = String(vcId ?? '');
  if (!vc) return [];
  const pre = `${vc}:`;
  return [...(knownVcIds || [])].map((x) => String(x ?? '')).filter((id) => id.length > vc.length && id.startsWith(pre));
}

/**
 * 원소 id 가 이 vCenter 의 네임스페이스인가 — `${vcId}:` 로 시작하고 더 긴 등록 id(shadows)가 가로채지 않는다.
 * @param {string} id
 * @param {string} vcId
 * @param {string[]} [shadows] namespaceShadows(vcId, …)
 */
export function inVcNamespace(id, vcId, shadows = []) {
  const s = String(id ?? '');
  const vc = String(vcId ?? '');
  return !!vc && s.startsWith(`${vc}:`) && !shadows.some((x) => s.startsWith(`${x}:`));
}
