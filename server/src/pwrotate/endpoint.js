/**
 * pwrotate/endpoint.js — '어느 접속처인가' 의 판정 하나(순수 · 72회차 R72S-1 · 2).
 *
 * 원장 · 시도 기록의 열쇠는 등록부 id 다(설계 §4-1 M2 — 이름 · 주소는 바뀐다). 그런데 같은 id 의 **접속처가 바뀌면 다른 장비일 수 있다**(주소만 고침 · 지우고 같은 id 로 다시 등록) —
 * 예전에는 다음 회차가 앞 장비에서 확인한 비밀번호를 새 주소로 보냈고, 앞 장비의 '끝남' · '거부됨' 이 새 장비에 붙었다. 그래서 원장의 값에는 **그 값을 확인한 접속처**(cur_ep)를 함께 적고:
 *  · 다른 접속처에는 그 값을 저절로 보내지 않는다(사람이 후보로 넣은 값은 사람의 결정이다 — 막지 않는다).
 *  · '끝난 계정' · '거부된 조합' 도 같은 접속처일 때만 그 서버의 것으로 친다.
 * 무엇이 '다른 곳' 인가는 등록부가 저장 비밀번호를 버리는 규칙과 같다: iDRAC 은 스킴 · 주소 · 포트(idrac/hostForm.js)와 **서비스 태그**(73회차 R73S-1: 스캔 등록은 id 가 곧 주소라
 *   장비를 바꿔도 id · 주소가 그대로다 — 새 장비가 앞 장비의 비밀번호를 받고 '변경 · 검증됨' 이 됐다) · 서버 등록부와 추가 대상은 주소 · SSH 포트
 *   (WinRM 의 포트는 등록부 값이 아니라 설정값이라 견주지 않는다) · VM 은 vCenter 를 거치므로 주소가 아니라 **VM 의 고유 번호**(instanceUuid — vCenter 를 다시 지어 moref 가 다른 VM 을 가리킬 때) ·
 *   ESXi 는 주소(새 값 확인은 호스트에 직접 로그인한다)와 서비스 태그.
 * ⚠ 실행 위치(중앙 · 엣지)와 법인은 견주지 않는다 — 같은 서버를 엣지로 옮기는 것은 접속처가 바뀐 것이 아니다(등록부도 저장 비밀번호를 그대로 둔다).
 */
import { idracEndpointMoves } from '../idrac/hostForm.js';
import { deviceTagOf } from '../bmusage/commonTag.js';

const s = (v, n) => String(v ?? '').trim().slice(0, n);

/** 주소 비교용(순수 · 선형) — 소문자 · 스킴 · 경로 · 포트를 뗀다. IPv6 글자 꼴은 그대로 둔다. */
export function hostKey(v) {
  let h = String(v ?? '').trim().toLowerCase().slice(0, 300);
  if (h.startsWith('https://')) h = h.slice(8); else if (h.startsWith('http://')) h = h.slice(7);
  const sl = h.indexOf('/'); if (sl >= 0) h = h.slice(0, sl);
  const c = h.indexOf(':'); if (c >= 0 && c === h.lastIndexOf(':')) h = h.slice(0, c);
  return h;
}

/**
 * 접속처 하나. 갈래(k)는 대상 열쇠의 앞머리(vm · esxi · idrac · bm · x).
 * @param {string} key 대상 열쇠 @param {string} channel @param {{host?:string, port?:number, uuid?:string}} ref 대상 기록(op_targets.ref)과 같은 칸
 */
export const endpointOf = (key, channel, ref) => { const k = String(key ?? '').split(':', 1)[0]; const u = s(ref?.uuid, 64).toLowerCase(); return { k, c: s(channel, 16), h: s(ref?.host, 255), p: Number(ref?.port) || 0, u: k === 'vm' ? u : deviceTagOf(u) }; };   // 화이트박스 기본 태그는 장비를 가르지 못한다
/** 대상 목록의 행(targets.composeTargets) → 접속처. 회차를 만들 때 대상 기록에 굳히는 칸과 같다. */
export const endpointOfRow = (r) => endpointOf(r?.key, r?.channel, { host: r?.ip, port: r?.port, uuid: r?.uuid });

/**
 * 두 접속처에서 **무엇이 바뀌었나** — '' = 같은 곳 · 'addr' = 주소(· 포트 · 스킴) · 'device' = 주소는 같은데 장비가 다르다(고유 번호 — 양쪽에 있을 때만 견준다). 한쪽을 모르면(기록 없음) null.
 * 화면 · 메모의 말이 이것으로 갈린다(주소가 그대로인데 '주소가 바뀌었다' 고 하지 않는다).
 * @returns {''|'addr'|'device'|null}
 */
export function endpointChange(a, b) {
  if (!a || !b) return null;
  const other = a.u && b.u && a.u !== b.u ? 'device' : '';
  if (a.k === 'vm') return other;
  if (!a.h || !b.h) return null;
  if (a.k === 'idrac') return a.h !== b.h && idracEndpointMoves(a.h, b.h) ? 'addr' : other;
  if (hostKey(a.h) !== hostKey(b.h)) return 'addr';
  if (a.k === 'esxi') return other;
  return a.c !== 'winrm' && b.c !== 'winrm' && (a.p || 22) !== (b.p || 22) ? 'addr' : '';
}
/**
 * 두 접속처가 **다른가**. 모르면 null — 모름을 같음 · 다름 어느 쪽에도 넣지 않는다(부르는 쪽이 정한다: 값을 보낼 때는 다름으로, 거부 기록을 볼 때는 같음으로 — 둘 다 덜 보내는 쪽).
 * @returns {boolean|null}
 */
export function endpointDiffers(a, b) { const c = endpointChange(a, b); return c === null ? null : c !== ''; }
/** 값을 보내도 되는 '같은 접속처' 인가 — 모르면 아니다. */
export const sameEndpoint = (a, b) => endpointDiffers(a, b) === false;
/**
 * 같은 서버인가('끝난 계정' · 화면 표시용 — 값을 보내는 판정이 아니다). ESXi 는 vCenter 가 읽은 서비스 태그가 양쪽에 있으면 주소보다 그것을 믿는다:
 *   대상 목록의 주소는 관리 IP 이고 못 읽은 때는 이름이라, 주소만 보면 읽기가 오락가락할 때마다 '다른 서버' 가 되어 끝난 호스트를 다시 바꾼다.
 */
export const sameServer = (a, b) => (a?.k === 'esxi' && b && a.u && b.u ? a.u === b.u : sameEndpoint(a, b));
