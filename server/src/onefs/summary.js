/**
 * onefs/summary.js — 아이실론 OneFS 메뉴의 '클러스터 개요' · 상태 줄 값(v3.108.0 · 시안 docs/design/isilon-onefs ① 대조 재구현).
 *
 * 시안 범례 "표시 없음 = 지금도 포탈이 이 영역을 읽고 있음" — 클러스터 개요의 용량 · 노드 · 처리량 · 노드 상태 표는
 * 스토리지 모니터링 수집 스냅샷(storage/collectors/isilon.js normalizeIsilon — 법인 엣지가 수집하면 엣지 스냅샷)을 그대로 쓴다.
 * 장비에 새로 접속하지 않는다(순수 — test/isilonOnefs3108.test.js).
 *
 * 규칙: 못 읽은 값은 null(0 으로 바꾸지 않는다 — numOrNull) · 노드 상태 판정은 storage/healthWord.js 하나.
 */
import { numOrNull } from '../util/numOrNull.js';
import { healthWord } from '../storage/healthWord.js';

const MAX_NODES = 256;
const media = (m) => (m && typeof m === 'object'
  ? { totalBytes: numOrNull(m.totalBytes), usedBytes: numOrNull(m.usedBytes), pct: numOrNull(m.pct) }
  : null);
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

/**
 * 스냅샷 → 화면 요약. 스냅샷이 없으면 { collected:false }.
 * @returns {{ collected:boolean, ok?:boolean, error?:string, collectedAt?:number|null, version?:string,
 *   capacity?:object|null, media?:{hdd,ssd}|null, nodes?:{count,unhealthy,unknown,list:Array}|null, alerts?:{unresolved:number|null}|null }}
 */
export function summaryOf(snap) {
  if (!snap || typeof snap !== 'object') return { collected: false };
  const cap = snap.capacity && typeof snap.capacity === 'object' ? media(snap.capacity) : null;
  const md = snap.media && typeof snap.media === 'object' ? { hdd: media(snap.media.hdd), ssd: media(snap.media.ssd) } : null;
  const n = snap.nodes && typeof snap.nodes === 'object' ? snap.nodes : null;
  const list = n && Array.isArray(n.list) ? n.list.slice(0, MAX_NODES).filter((x) => x && typeof x === 'object').map((x) => ({
    id: typeof x.id === 'number' || typeof x.id === 'string' ? x.id : null,
    state: healthWord(x.health),
    health: str(x.health, 40),
    hdd: media(x.hdd), ssd: media(x.ssd),
    inBps: numOrNull(x.inBps), outBps: numOrNull(x.outBps), cpuPct: numOrNull(x.cpuPct),
  })) : [];
  const ts = numOrNull(snap.collectedAt);
  return {
    collected: true,
    ok: snap.ok === true,
    error: snap.ok === true ? '' : str(snap.error, 300),
    collectedAt: ts,
    staleMs: numOrNull(snap.staleMs),   // 엣지 보고 나이(storageFaultText.snapAgeMs 재료 — v3.114.0 반증 8)
    version: str(snap.version, 60),
    capacity: cap,
    media: md,
    nodes: n ? { count: numOrNull(n.count), unhealthy: numOrNull(n.unhealthy), unknown: numOrNull(n.unknown), list } : null,
    alerts: snap.alerts && typeof snap.alerts === 'object' ? { unresolved: numOrNull(snap.alerts.unresolved) } : null,
  };
}
