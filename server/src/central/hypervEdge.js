/**
 * central/hypervEdge.js — 엣지가 올린 Hyper-V 스냅샷 보관(v3.133 — central/pduEdge.js 와 같은 규약).
 *
 *  · 저장 키는 **호출부가 넘긴 인증된 agent 이름**(body.agent 를 믿으면 다른 엣지의 데이터를 덮는다 — central 라우터 규약).
 *  · 엣지가 보낸 것은 정제한다: 객체만 · 식별자 검사 · 크기 상한(sanitizeEdgeDevices) + **아는 필드만 · 수치는 수로**(hyperv/shape.js normSnapshot —
 *    수집기와 같은 한 벌). 엣지 수 상한(admitAgent) · 디바운스 쓰기 · 로드 손상 보존.
 *  · **오래 조용한 엣지의 보관분을 지우지 않는다** — `stale` 표지를 붙여 돌려준다. 지우면 그 법인의 Hyper-V VM 이 서비스 인벤토리에서 사라지고
 *    (구성원이 '유령' 으로 읽힌다) Hyper-V 호스트가 베어메탈로 되돌아간다. 낡은 값의 사용률은 소비처가 '지금 값' 으로 쓰지 않는다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { preserveCorrupt } from '../util/atomicWrite.js';
import { sanitizeEdgeDevices, admitAgent, createDebouncedWriter, isPlainObj } from './edgeRecord.js';
import { numOrNull } from '../util/numOrNull.js';
import { capStr } from '../util/capStr.js';
import { reqTimeoutMs } from '../util/envTimeout.js';
import { normSnapshot } from '../hyperv/shape.js';

const FILE = path.join(config.configDir, 'central-hyperv.json');
/** 이 시간 넘게 보고가 없으면 보관분에 stale 을 붙인다(수집 주기 5분의 6배). */
export const HYPERV_EDGE_STALE_MS = reqTimeoutMs(process.env.CENTRAL_HYPERV_STALE_MS, 30 * 60_000, { min: 10 * 60_000, max: 24 * 3_600_000 });
/** 엣지 하나가 올릴 수 있는 등록 수 · 스냅샷 하나의 크기(VM 4,000대까지 — 기본 1MB 로는 모자란다). */
const MAX_REGS = 64;
const SNAP_MAX_BYTES = 8 * 1024 * 1024;

let _map = null; // agentLower → { agent, at, snapshots: [], status? }

function load() {
  if (_map) return _map;
  _map = new Map();
  if (!fs.existsSync(FILE)) return _map;
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    for (const e of (Array.isArray(parsed?.edges) ? parsed.edges : [])) {
      if (!isPlainObj(e) || !e.agent) continue;
      // 저장분도 같은 정제를 다시 거친다(옛 판본이 쓴 파일이 화면을 죽이지 않게)
      const snaps = (Array.isArray(e.snapshots) ? e.snapshots : []).filter(isPlainObj).map((s) => ({ ...normSnapshot(s), agent: String(e.agent), edgeCollectedAt: numOrNull(s.edgeCollectedAt) }));
      _map.set(String(e.agent).toLowerCase(), { agent: String(e.agent), at: numOrNull(e.at) || 0, snapshots: snaps, ...(isPlainObj(e.status) ? { status: e.status } : {}) });
    }
  } catch (e) { preserveCorrupt(FILE, e.message); _map = new Map(); }
  return _map;
}

const writer = createDebouncedWriter(FILE, () => JSON.stringify({ edges: [...load().values()] }), { name: 'hypervEdge' });

/** 엣지 push 수신 — 이 엣지의 목록을 통째로 바꾼다. @returns {{ok:boolean, count?:number, dropped?:object, coerced?:number}} */
export function saveEdgeHyperv(agent, snapshots) {
  const key = String(agent || '').trim().toLowerCase();
  if (!key) return { ok: false, reason: 'agent 가 필요합니다.' };
  const { devices: clean, dropped, coerced } = sanitizeEdgeDevices(snapshots, { idKey: 'id', max: MAX_REGS, deviceMaxBytes: SNAP_MAX_BYTES, agentMaxBytes: 4 * SNAP_MAX_BYTES });
  const adm = admitAgent(load(), key);
  if (!adm.ok) {
    console.warn(`[central-hyperv] 엣지 수 상한 — 새 이름 '${String(agent).slice(0, 64)}' 거절`);
    return { ok: false, refused: true, reason: '중앙이 보관하는 엣지 수 상한에 닿았습니다(최근 보고한 엣지는 밀어내지 않습니다).', dropped };
  }
  if (adm.evicted) console.warn(`[central-hyperv] 엣지 수 상한 — 오래 조용한 '${adm.evicted}' 보관분을 내렸다`);
  // 표시용 agent 는 인증된 이름으로 박는다. 엣지 시계 원본은 따로(collectedAt 은 라우트가 수신 시각으로 잘랐다).
  const list = clean.map((s) => ({ ...normSnapshot(s), agent: String(agent), edgeCollectedAt: numOrNull(s.edgeCollectedAt) }));
  const prev = load().get(key);
  load().set(key, { agent: String(agent), at: Date.now(), snapshots: list, ...(prev?.status ? { status: prev.status } : {}) });
  writer.save();
  return { ok: true, count: list.length, dropped, coerced, ...(adm.evicted ? { evicted: adm.evicted } : {}) };
}

/** 상태 전용 보고(statusOnly) — 보관 목록은 건드리지 않고 상태만. 아는 키만 담는다. */
export function saveEdgeHypervStatus(agent, status) {
  const key = String(agent || '').trim().toLowerCase();
  if (!key) return false;
  const src = isPlainObj(status) ? status : {};
  if (!load().has(key) && !admitAgent(load(), key).ok) return false;
  const rec = load().get(key) || { agent: String(agent), at: 0, snapshots: [] };
  rec.status = { reason: capStr(src.reason, 64) || 'unknown', registered: numOrNull(src.registered), at: Date.now() };
  load().set(key, rec);
  writer.save();
  return true;
}

/** 보관 중인 엣지 스냅샷 전체 — 보고가 끊긴 엣지의 것은 `stale` 을 붙여 돌려준다(지우지 않는다 — 머리말). */
export function edgeHypervSnapshots(now = Date.now()) {
  const out = [];
  for (const e of load().values()) {
    const old = now - (e.at || 0) > HYPERV_EDGE_STALE_MS;
    for (const s of e.snapshots || []) out.push(old ? { ...s, stale: true, edgeSilent: true } : s);
  }
  return out;
}

/** 엣지별 보고 상태(등록 화면 — '언제 마지막으로 올라왔나'). */
export function edgeHypervStatus(now = Date.now()) {
  return [...load().values()].map((e) => ({ agent: e.agent, at: e.at, devices: (e.snapshots || []).length, stale: now - (e.at || 0) > HYPERV_EDGE_STALE_MS, status: e.status || null }));
}

export function _resetForTest() { _map = null; }
