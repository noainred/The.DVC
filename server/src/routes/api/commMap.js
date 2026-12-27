/**
 * routes/api/commMap.js — 특수기능 '통신 지도'(중앙 ↔ 엣지 통신 시각화) API(v2.584).
 *
 * 사용자 요청(2026-09-23): "이런 방식으로 메인과 edge 가 통신하는 것을 비주얼하게 보여주는 dashboard 추가해줘"
 * (라디얼 그래프 캡처 — 중앙 허브 → 안쪽 링 엣지 → 바깥 링 위임 자원).
 *
 * ── 권한: adminOnly + fullScopeOnly ─────────────────────────────────────────
 * 응답에 **엣지 출처(스킴·호스트·포트)·엣지 호스트명·위임 장비 이름**이 전 법인분으로 들어간다 —
 * v2.549(엣지 로그)·v2.552(통신 점검)·v2.560(토큰 점검)과 **같은 기준**이다. 엣지는 vCenter 귀속이
 * 아니라 범위 계정에 나눌 축이 없다 → 403(v2.525 규약).
 *
 * ── 비용 ────────────────────────────────────────────────────────────────────
 * 15초 폴링 화면이다. 장비·엣지 왕복은 **0** — 등록부(파일 캐시)·인메모리 통계·`link_latest` SELECT 1회뿐이다.
 * `memoJson`(스냅샷 세대 + URL 키, TTL 12초)이 동시 사용자·탭의 계산을 1회로 합류시킨다(v2.577 `/top` 규약).
 * ⚠ v3.131.1 정정: 예전 주석은 "화면 폴링이 15초라 TTL 이 폴링보다 짧다 — 다음 폴에서는 새 값이다" 였는데 **사실이 아니었다** — 화면은 If-None-Match 를 보내고
 *   ETag 가 열쇠(스냅샷 세대 + URL)의 해시라, 스냅샷 세대가 바뀔 때까지 304 로 옛 지도를 받았다(재현). 이 응답은 스냅샷 밖의 값(수신 통계 · pull 상태)도 담으므로
 *   세대에 시간 버킷을 붙인다(`dataFlow.js instrumentGen` — 세 지도 공용).
 */
import { requireRole } from '../../auth/auth.js';
import { config, currentVersion } from '../../config.js';
import { store, SITE_STALE_MS } from '../../store.js';
import { memoJson } from './shared.js';
import { fullScopeOnlyWith } from '../admin/shared.js';
import { safeLoadText } from '../../util/atomicWrite.js';
import { collectorsOrError, registryUnreadableIn, INSTRUMENT_TTL_MS, instrumentGen } from './flowShared.js';
import { allCollectorStatus } from '../../collector/state.js';
import { getIngestStats } from '../../central/ingestStats.js';
import { rejectStats } from '../../central/ingestReject.js';
import { pullStats } from '../../central/pullStats.js';
import { latestAll } from '../../linkcheck/db.js';
import { linkCheckEnabled } from '../../linkcheck/settings.js';
import { allEdgeLinkReports } from '../../central/linkCheckEdge.js';
import { listRegistry as listVcenters } from '../../vcenter/registry.js';
import { listDevices as listStorage } from '../../storage/registry.js';
import { listDevices as listSanSwitch } from '../../sanswitch/registry.js';
import { listDevices as listPdu } from '../../pdu/registry.js';
import { edgeStorageReports } from '../../central/storageEdge.js';
import { edgePduStatus } from '../../central/pduEdge.js';
import { edgeSanSwitchSnapshots } from '../../central/sanSwitchEdge.js';
import { demoDecorateVcenters, isDemoCollector, isDemoEdgeId, isDemoHost } from '../../mock/demo/edge.js'; // v2.708: mock 이면 데모 엣지가 맡는 vCenter 를 위임으로 표시(입력만)
import { isDemoGuest } from '../../auth/demoGuest.js';
import { maskFlowInputsForDemoGuest } from '../../commmap/demoMask.js';
import { buildCommMap, RES_MAX_PER_KIND, DIRECT_MAX_PER_KIND, PUSH_FRESH_FACTOR, REASON_SEVERITY } from '../../commmap/build.js';

const adminOnly = requireRole('admin');
const fullScopeOnly = fullScopeOnlyWith('통신 지도는 전체 범위(vCenter 제한 없는) 계정만 조회할 수 있습니다 — 전 법인의 엣지 주소·위임 장비 이름이 들어갑니다.');

/**
 * 저장소 읽기 실패가 화면 전체를 죽이지 않게 — 빈 목록 + 사유(조용히 비우지 않는다).
 * v3.131.1: 사유는 예외 원문이 아니라 `safeLoadText`(파일 조각을 싣지 않는 요약) — 등록부는 자격증명 파일이고 JSON.parse 오류 원문은 그 조각을 싣는다.
 */
function safeList(fn, errors, name) {
  try { return fn(); } catch (e) { errors.push({ source: name, error: safeLoadText(String(e?.message || e), 160) }); return []; }
}

/** SAN 엣지 보고는 per-agent export 가 없어 스냅샷에서 접는다(`pushedAt` = 그 엣지의 마지막 push). */
function sanReportsOf(snaps) {
  const m = new Map();
  for (const s of snaps || []) {
    const ag = String(s.agent || '').trim(); if (!ag) continue;
    const cur = m.get(ag) || { agent: ag, at: 0, devices: 0 };
    cur.devices += 1; if ((s.pushedAt || 0) > cur.at) cur.at = s.pushedAt || 0;
    m.set(ag, cur);
  }
  return [...m.values()].map((r) => ({ ...r, at: r.at || null }));
}

/**
 * 통신 지도 입력을 모은다 — 3단 지도(v2.588 `device-flow`)가 같은 입력을 재사용한다(판정 복제 금지).
 * 왕복 0: 등록부·인메모리 통계·link_latest SELECT 1회뿐이다.
 */
export async function gatherCommInputs(snap, sourceErrors) {
  // vCenter 별 호스트·VM 수(스냅샷 1회 순회 — O(N))
  const vcCounts = new Map();
  for (const h of snap.hosts || []) { const c = vcCounts.get(h.vcenterId) || { hosts: 0, vms: 0 }; c.hosts += 1; vcCounts.set(h.vcenterId, c); }
  for (const v of snap.vms || []) { const c = vcCounts.get(v.vcenterId) || { hosts: 0, vms: 0 }; c.vms += 1; vcCounts.set(v.vcenterId, c); }
  return {
    now: Date.now(),
    collectors: collectorsOrError(sourceErrors), // v3.131.1: 등록부를 못 읽었으면(던지지 않고 빈 목록) 그 사실을 싣는다
    status: allCollectorStatus(),
    ingest: getIngestStats(),
    rejects: rejectStats(),
    pulls: pullStats(),   // 반증 3차 F1: '확인된 엣지' 판정(확인된 pull 도 근거) — 데모 계정 가림은 demoMask 의 pulls 가 이미 한다
    latestLinks: await latestAll().catch(() => []),
    edgeReports: allEdgeLinkReports(),
    vcenters: safeList(listVcenters, sourceErrors, 'vcenters'),
    snapVcenters: demoDecorateVcenters(snap.vcenters || []),
    vcCounts,
    storage: safeList(listStorage, sourceErrors, 'storage'),
    sanswitch: safeList(listSanSwitch, sourceErrors, 'sanswitch'),
    pdu: safeList(listPdu, sourceErrors, 'pdu'),
    storageReports: safeList(edgeStorageReports, sourceErrors, 'storage-edge'),
    pduReports: safeList(edgePduStatus, sourceErrors, 'pdu-edge'),
    sanReports: sanReportsOf(safeList(edgeSanSwitchSnapshots, sourceErrors, 'sanswitch-edge')),
    pullIntervalMs: config.collector.pullIntervalMs,
    siteStaleMs: SITE_STALE_MS,
    linkCheckEnabled: linkCheckEnabled(),
  };
}

/**
 * v2.768(점검 R3-C2-2): 데모 계정 판본의 판정 — 사람이 등록한 항목을 가리고 데모 엣지·데모 항목만 남긴다(세 지도 공용).
 * 데모 판정은 기존 함수(isDemoCollector·isDemoEdgeId·isDemoHost) 그대로다.
 */
export const DEMO_FLOW_PREDS = Object.freeze({
  isDemoCollector,
  isDemoAgent: isDemoEdgeId,
  isDemoItem: (x) => isDemoEdgeId(x?.id),
  isDemoOrigin: (u) => { try { return isDemoHost(new URL(String(u || '')).hostname); } catch { return false; } },
});
/** 이 요청이 데모 판본을 받는가 + memoJson 키 축(관리자 판본과 같은 칸에 섞이지 않게). */
export function demoFlowKey(req) { return isDemoGuest(req.user) ? 'demo' : 'full'; }

export function registerCommMap(api) {
  api.get('/tools/comm-map', adminOnly, fullScopeOnly, async (req, res) => {
    const demo = demoFlowKey(req) === 'demo';
    await memoJson(req, res, 'comm-map', async (snap) => {
      const sourceErrors = [];
      const inputs0 = await gatherCommInputs(snap, sourceErrors);
      // v2.768(점검 R3-C2-2): 데모 계정은 사람이 등록한 엣지·vCenter·장비를 가린 입력으로 조립한다(가린 수는 demoMasked).
      const { inputs, masked } = demo ? maskFlowInputsForDemoGuest(inputs0, DEMO_FLOW_PREDS) : { inputs: inputs0, masked: null };
      const map = buildCommMap(inputs);
      return {
        ok: true, ...map,
        ...(demo ? { demoMasked: masked } : {}),
        central: { version: currentVersion(), agentName: config.agent?.name || '', centralTokenSet: !!config.central?.token, dataSource: snap.source || '', generatedAt: snap.generatedAt || null },
        limits: { resMaxPerKind: RES_MAX_PER_KIND, directMaxPerKind: DIRECT_MAX_PER_KIND, pushFreshFactor: PUSH_FRESH_FACTOR },
        reasonSeverity: REASON_SEVERITY,
        sourceErrors,
        registryUnreadable: registryUnreadableIn(sourceErrors),
      };
    }, { extraKey: demoFlowKey(req), ttlMs: INSTRUMENT_TTL_MS, genKey: instrumentGen() });
  });
}
