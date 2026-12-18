/**
 * collectWorker/scope.js — 작업자마다 '맡은 접속처' 보관(순수 — 다른 모듈을 불러오지 않는다).
 *
 * 작업자가 포탈에 묻는 장비 인증서 판정(collectWorker/notes.js 'tls-judge')을 **그 작업자가 맡은 접속처** 로 묶는 데 쓴다(1단계 점검 S-M3).
 * 배분(vcenterDispatch.js)이 맞출 때마다 적고, 등록부(notes.js)가 읽는다 — 두 모듈이 서로를 불러오지 않게 사이에 둔다(감독 → 등록부 → 배분 → 감독 되돌이를 만들지 않는다).
 */
const _scope = new Map();   // 작업자 이름 → [{ host, port }]

/** 접속처 글자(host · host:port · URL) → { host(소문자 · IPv6 대괄호 없음), port } 또는 null. */
export function endpointOf(host) {
  const h = String(host ?? '').trim();
  if (!h || h.length > 300) return null;
  try { const u = new URL(/^[a-z]+:\/\//i.test(h) ? h : `https://${h}`); return { host: u.hostname.replace(/^\[|\]$/g, '').toLowerCase(), port: Number(u.port) || 443 }; } catch { return null; }
}
/** 작업자들의 맡은 접속처를 통째로 바꾼다(Map<이름, 접속처 글자[]>). 목록에 없는 작업자는 범위가 없다(빈 배열 — 모든 물음을 거절한다). */
export function setWorkerScopes(byWorker) {
  _scope.clear();
  for (const [name, hosts] of byWorker || []) _scope.set(String(name), (Array.isArray(hosts) ? hosts : []).map(endpointOf).filter(Boolean));
}
export function workerTlsScope(name) { return _scope.get(String(name ?? '')) || []; }
export function _resetWorkerScopes() { _scope.clear(); }
