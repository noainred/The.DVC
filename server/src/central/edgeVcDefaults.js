/**
 * central/edgeVcDefaults.js — 엣지별 'vCenter 자동 등록 기본값'(v3.109 — vCenter 법인 전환 3단계 · 시안 docs/design/corp-federation-vcenter 결정 V1 추천
 *   '엣지에 법인 · 지역을 미리 정해 두면 자동, 아니면 승인 대기').
 *
 *   중앙 관리자가 엣지마다 법인(DataCenter id)과 지역을 정해 두면, 그 엣지가 새로 등록한 vCenter 를 중앙이 '법인 관리' 항목으로 바로 만든다
 *   (central/vcCorp.js autoAddFromEdge). 정해 두지 않은 엣지의 새 vCenter 는 대조 화면에 '승인 대기' 로 남는다.
 *   v3.111(설계 정렬 V5): 별도 '자동' 칸을 없앴다 — 설계는 '법인 · 지역을 미리 정해 두면 바로 보임' 이다. 저장은 법인 · 지역이 둘 다 있을 때만(옛 파일의 auto 칸은 읽지 않는다).
 *   v3.109 반증 3: 엣지별 '거절' id 목록(dismissed) — 관리자가 승인 대기를 거절했거나 법인 관리 항목을 중앙에서 지우면 넣는다. 자동 등록은 거절한 id 를
 *   다시 만들지 않는다(지운 항목이 5분 안에 되살아났다). 관리자가 직접 승인하면 풀린다.
 *   이 파일은 **설정**이다(백업 · 복원 대상 — 엣지 요약 사본 edge-vc-registry.json 과 다르다). 비밀 없음. 0600 원자적 쓰기 · 읽기 오류면 쓰지 않는다.
 */
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { readJsonFile } from '../util/jsonFileRead.js';
import { capStr } from '../util/capStr.js';

const FILE = () => path.join(config.configDir, 'edge-vc-defaults.json');
export const EDGE_VC_DEFAULTS_MAX = 1000;
export const EDGE_VC_DISMISS_MAX = 2000;   // 엣지당 거절 id 상한
const lc = (s) => String(s ?? '').trim().toLowerCase();
const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// eslint-disable-next-line no-control-regex
const CTRL = /[\x00-\x1f\x7f]/;

let _db = null; let _readError = null;

function clean(r) {
  if (!isPlain(r) || typeof r.agent !== 'string' || !r.agent.trim() || CTRL.test(r.agent)) return null;
  return {
    agent: capStr(r.agent, 64), datacenterId: capStr(typeof r.datacenterId === 'string' ? r.datacenterId : '', 64).toLowerCase(),
    region: capStr(typeof r.region === 'string' ? r.region : '', 64),
    by: capStr(typeof r.by === 'string' ? r.by : '', 64), at: Number.isFinite(r.at) ? r.at : 0,
  };
}
function load() {
  if (_db && !_readError) return _db;
  const r = readJsonFile(FILE(), { parse: (t) => { const p = JSON.parse(t); if (!isPlain(p)) throw new Error('형식 오류'); return p; } });
  if (r.kind === 'read-error') { _readError = capStr(r.error?.code || 'read-error', 32); if (!_db) _db = { agents: Object.create(null), dismissed: Object.create(null) }; return _db; }
  _readError = null;
  const agents = Object.create(null);
  if (r.kind === 'ok' && isPlain(r.value.agents)) for (const v of Object.values(r.value.agents)) { const c = clean(v); if (c) agents[lc(c.agent)] = c; }
  const dismissed = Object.create(null);
  if (r.kind === 'ok' && isPlain(r.value.dismissed)) {
    for (const [k, ids] of Object.entries(r.value.dismissed)) {
      if (!Array.isArray(ids) || !k || k.length > 64 || CTRL.test(k)) continue;
      const list = [...new Set(ids.filter((x) => typeof x === 'string' && x && x.length <= 128 && !CTRL.test(x)))].slice(0, EDGE_VC_DISMISS_MAX);
      if (list.length) dismissed[lc(k)] = list;
    }
  }
  _db = { agents, dismissed };
  return _db;
}
function persist(db) {
  const out = {}; for (const [k, v] of Object.entries(db.agents)) out[k] = v;
  const dis = {}; for (const [k, v] of Object.entries(db.dismissed || {})) if (v.length) dis[k] = v;
  atomicWriteFileSync(FILE(), JSON.stringify({ v: 1, agents: out, dismissed: dis }, null, 2), { mode: 0o600 });
}

/** 읽기 오류 코드(없으면 null). */
export function edgeVcDefaultsLoadError() { load(); return _readError; }
/** 엣지 이름(소문자) → 기본값. */
export function listEdgeVcDefaults() { return Object.values(load().agents).map((v) => ({ ...v })); }
export function edgeVcDefaultFor(agent) { const v = load().agents[lc(agent)]; return v ? { ...v } : null; }

/**
 * 기본값 저장. 법인 · 지역의 유효성은 호출부(라우트)가 등록부와 대조한다. 둘 다 있어야 한다(v3.111 V5 — 지역은 범위 판정 입력 · 법인은 귀속).
 * @returns {{ok:boolean, code?:string, reason?:string, value?:object}}
 */
export function setEdgeVcDefault(agent, { datacenterId = '', region = '' } = {}, { by = '', now = Date.now() } = {}) {
  const name = String(agent ?? '').trim();
  if (!name || name.length > 64 || CTRL.test(name)) return { ok: false, code: 'bad-agent', reason: '엣지 이름이 올바르지 않습니다(64자 이하).' };
  const db = load();
  if (_readError) return { ok: false, code: 'unreadable', reason: `엣지 기본값 파일(edge-vc-defaults.json)을 읽지 못했습니다(${_readError}) — 덮어쓰지 않습니다.` };
  const key = lc(name);
  if (!db.agents[key] && Object.keys(db.agents).length >= EDGE_VC_DEFAULTS_MAX) return { ok: false, code: 'full', reason: `엣지 수 상한(${EDGE_VC_DEFAULTS_MAX})을 넘었습니다.` };
  const v = clean({ agent: name, datacenterId, region, by, at: now });
  if (!v.region || !v.datacenterId) return { ok: false, code: 'need-placement', reason: '법인과 지역을 둘 다 정하세요(정해 두면 이 엣지의 새 vCenter 가 자동으로 법인 관리 항목이 됩니다).' };
  const prev = db.agents[key];
  db.agents[key] = v;
  try { persist(db); } catch (e) { if (prev) db.agents[key] = prev; else delete db.agents[key]; return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(e?.code || e?.message || e, 80)}` }; }
  return { ok: true, value: { ...v } };
}
export function removeEdgeVcDefault(agent) {
  const db = load();
  if (_readError) return { ok: false, code: 'unreadable', reason: `엣지 기본값 파일(edge-vc-defaults.json)을 읽지 못했습니다(${_readError}).` };
  const key = lc(agent); const prev = db.agents[key];
  if (!prev) return { ok: false, code: 'not-found', reason: '그 엣지의 기본값이 없습니다.' };
  delete db.agents[key];
  try { persist(db); } catch (e) { db.agents[key] = prev; return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(e?.code || e?.message || e, 80)}` }; }
  return { ok: true };
}
/** 거절 목록 — `${엣지 소문자}\u0000${id}` 집합(대조 · 자동 등록이 쓴다). 못 읽으면 빈 집합(자동 등록은 기본값도 모르므로 멈춘다). */
export function dismissedKeys() {
  const out = new Set();
  for (const [k, ids] of Object.entries(load().dismissed || {})) for (const id of ids) out.add(`${k}\u0000${id}`);
  return out;
}
/** 거절 목록에 넣거나(dismiss) 뺀다(undo). */
export function setEdgeVcDismissed(agent, id, dismiss = true) {
  const name = lc(agent); const key = String(id ?? '');
  if (!name || name.length > 64 || CTRL.test(name) || !key || key.length > 128 || CTRL.test(key)) return { ok: false, code: 'bad-input', reason: '엣지 이름 · id 가 올바르지 않습니다.' };
  const db = load();
  if (_readError) return { ok: false, code: 'unreadable', reason: `엣지 기본값 파일(edge-vc-defaults.json)을 읽지 못했습니다(${_readError}).` };
  if (!db.dismissed) db.dismissed = Object.create(null);
  const prev = db.dismissed[name] || [];
  const has = prev.includes(key);
  if (dismiss === has) return { ok: true, changed: false };
  if (dismiss && prev.length >= EDGE_VC_DISMISS_MAX) return { ok: false, code: 'full', reason: `거절 목록 상한(${EDGE_VC_DISMISS_MAX})을 넘었습니다.` };
  db.dismissed[name] = dismiss ? [...prev, key] : prev.filter((x) => x !== key);
  try { persist(db); } catch (e) { db.dismissed[name] = prev; return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(e?.code || e?.message || e, 80)}` }; }
  return { ok: true, changed: true };
}
export function _resetEdgeVcDefaultsForTest() { _db = null; _readError = null; }
