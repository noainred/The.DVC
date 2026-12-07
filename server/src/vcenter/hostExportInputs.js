/**
 * vcenter/hostExportInputs.js — '호스트 · 클러스터 엑셀'(vcenter/hostExport.js)의 입력 두 가지를 모으는 함수(라우트에서 옮겼다).
 *
 * 왜 옮겼나: 인프라 자산 주간 메일(assetmail/)이 같은 엑셀을 법인마다 만든다. 라우트 파일은 index.js 만 import 할 수 있어(test/arch2579)
 *   두 곳이 같은 입력을 쓰려면 함수가 라우트 밖에 있어야 한다 — 사본을 만들지 않는다(판정 코어는 하나).
 *   · makeIdracFor — 서비스 태그로 iDRAC 인벤토리 찾기(이 포탈 등록부 → 엣지가 보낸 원격 서버)
 *   · rebootsOf — 최근 재부팅 판정(ESXi 호스트 구성 점검 /reboots 와 같은 입력 — 이 vCenter 만)
 */
import { analyzeReboots } from '../hostcfg/reboots.js';
import { HOSTOPS_TYPES } from '../vmchanges/eventDetail.js';
import { getLogsDb } from '../logs/db.js';
import { eventNotCollectedMap } from '../logs/coverage.js';
import { getInventory } from '../idrac/invCache.js';
import { inventoryView } from '../idrac/invView.js';

export const BOOT_DAYS = 30;
const READ_MAX = 20_000;          // 재부팅 근거 이벤트 읽기 상한(hostHygiene.js 와 같다 — 넘으면 readFrom 으로 절단을 밝힌다)

/** iDRAC 찾기 — 서비스 태그가 같은 등록부 항목(이 포탈) → 엣지가 보낸 원격 서버. null = 등록 안 됨 · undefined = 등록됐지만 인벤토리 없음. */
export function makeIdracFor({ registry = [], remote = [], getInv = getInventory } = {}) {
  const norm = (t) => String(t || '').trim().toLowerCase();
  const local = new Map(); for (const r of registry) if (norm(r?.serviceTag) && !local.has(norm(r.serviceTag))) local.set(norm(r.serviceTag), r);
  const rem = new Map(); for (const s of remote) if (norm(s?.serviceTag) && !rem.has(norm(s.serviceTag))) rem.set(norm(s.serviceTag), s);
  return (host) => {
    const tag = norm(host?.serviceTag);
    if (!tag) return null;
    const r = local.get(tag);
    if (r) {
      let raw = null;
      try { raw = getInv(String(r.id)); } catch { raw = null; }
      const inv = raw?.data || raw || null;
      return inv ? inventoryView(inv) : undefined;
    }
    const s = rem.get(tag);
    if (s) return s.inv ? inventoryView(s.inv) : undefined;
    return null;
  };
}

/** 재부팅 판정(hostHygiene.js /reboots 와 같은 입력 — 이 vCenter 만). */
export async function rebootsOf(vc, hosts) {
  const db = await getLogsDb();
  const now = Date.now();
  const since = now - BOOT_DAYS * 86_400_000 - 86_400_000;
  const got = await db.opsEventsAsync({ vcenterIds: [vc.id], since, types: [...HOSTOPS_TYPES] }, READ_MAX + 1);
  const truncated = got.length > READ_MAX;
  const events = truncated ? got.slice(0, READ_MAX) : got;
  const readFrom = truncated && events.length ? events[events.length - 1].ts : null;
  const why = eventNotCollectedMap().get(vc.id) || null;
  const cov = { firstTs: db.firstTs(vc.id) || null, lastTs: db.lastTs(vc.id) || null, why };
  const r = analyzeReboots(hosts, events, { now, days: BOOT_DAYS, vcName: new Map([[vc.id, vc.name || vc.id]]), coverageOf: () => cov, readFrom });
  return new Map(r.rows.map((x) => [x.id, x]));
}

