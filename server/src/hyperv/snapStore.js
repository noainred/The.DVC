/**
 * hyperv/snapStore.js — 이 노드가 들고 있는 Hyper-V 스냅샷(등록 id → 최근 스냅샷, 인메모리 · v3.133).
 *
 * 폴러(쓰기)와 push · 화면 판정(읽기)이 함께 쓰는 한 곳이다. 폴러 안에 두면 push.js ↔ poller.js 가 서로를 import 하는 순환이 된다
 *   (arch2579 · audit2613c 가 순환 SCC 와 '되돌이 경로가 있는 동적 import' 수를 고정한다) — 그래서 의존 없는 잎 모듈로 뺐다.
 * 값은 hyperv/shape.js normSnapshot 을 거친 것만 넣는다(폴러 책임). 재시작하면 비고, 다음 수집 주기가 다시 채운다.
 */
export const snapshots = new Map();
/** 최근 스냅샷 전부(중앙 직접 수집분 또는 엣지 로컬분). */
export const localSnapshots = () => [...snapshots.values()];
/** 설정 pull 로 빠진 등록의 스냅샷을 즉시 지운다(다음 push 에 실리지 않게). @returns {number} 지운 수 */
export function forgetDevices(ids) { let n = 0; for (const id of ids || []) if (snapshots.delete(String(id))) n++; return n; }
