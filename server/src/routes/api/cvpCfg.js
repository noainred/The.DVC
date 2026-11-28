/**
 * CVP 설정 백업 라우트(v3.60 — docs/design/cvp-config-backup · 사용자 2026-11-29 "구현해줘": 범위 전부 · 지문 키 중앙 · 하루 한 번 메일).
 *
 *  GET  /tools/cvp/cfgbak                    장비별 — 상태 · 기준 대비 · 타일 · CVP 단위 줄(읽은 경로)
 *  GET  /tools/cvp/cfgbak/device             한 장비 — 기준 · 직전 대비 비교 + 이력
 *  GET  /tools/cvp/cfgbak/version            판 전체 보기(가린 판)
 *  GET  /tools/cvp/cfgbak/version/download   가린 판 내려받기(감사)
 *  POST /tools/cvp/cfgbak/base               기준 판 지정(감사)
 *  POST /tools/cvp/cfgbak/collect            지금 받기(중앙 직접 = 바로 · 엣지 위임 = 요청)
 *  GET  /tools/cvp/cfgbak/feed               변경 흐름(같은 변경 묶음)
 *  GET  /tools/cvp/cfgbak/search(.csv)       설정에서 찾기(있는 · 없는 · 알 수 없음 — CSV 는 감사)
 *  GET/PUT /tools/cvp/cfgbak/settings        수집 · 보관 · 낱말 더하기 · 메일(감사)
 *  POST /tools/cvp/cfgbak/words/remove       가림 낱말 빼기 — **소유자 등급 + 본인 OTP**(감사)
 *  POST /tools/cvp/cfgbak/mask-preview       가림 미리보기(읽기성 POST — 붙여 넣은 글은 저장 · 기록하지 않는다)
 *
 * 게이트: 전부 `requireRole('admin')` + tools + **전체 범위**(fullScopeOnly) + **관리자 판본**(isAdminDetailUser — 데모 계정 제외).
 *   가린 판이라도 규칙이 놓친 비밀이 있을 수 있어 관리자 밖에는 보이지 않는다(시안 §5 '남는 위험'). 상태를 바꾸는 POST · PUT 은 쓰기 범위 전체.
 * 무거운 조회(찾기)는 heavyGate(동시 상한 · 같은 조회 합류). 기준 대비 비교는 (기준 판, 최신 판) 쌍으로 기억한다(판은 바뀌지 않는다).
 */
import { requireRole, requirePerm } from '../../auth/auth.js';
import { isAdminReq } from '../../auth/addressMask.js';
import { logAudit } from '../../audit.js';
import { fullScopeOnlyWith, fullReadWriteScopeOnlyWith, requireSettingsOwner } from '../admin/shared.js';
import { ownOtpGate } from './reauth.js';
import { listServers } from '../../cvp/registry.js';
import { rowOwnerOf, corpResolver } from '../../cvp/overview.js';
import { listDatacenters } from '../../datacenter/store.js';
import { heavyJson, heavyKey } from '../../cvp/heavyGate.js';
import { csvLine, CSV_BOM } from '../../util/csv.js';
import { fileStamp, localStamp } from '../../util/dayKey.js';
import { capStr } from '../../util/capStr.js';
import { numOrNull } from '../../util/numOrNull.js';
import { createYielder } from '../../util/timeSlice.js';
import { isMockMode } from '../../mock/demo/flags.js';
import * as store from '../../cvp/cfgbak/store.js';
import { diffLines, remaskForCompare, maskConfig, maskLine, normalizeWords, maskRevOf, searchLines, SEARCH_MIN, SEARCH_MAX, SECTION_KINDS, DEFAULT_WORDS, cleanExtraWords } from '../../cvp/cfgbak/core.js';
import { loadCfgSettings, saveCfgSettings, removeCfgWords, cfgSettingsLoadError, LIMITS as CFG_LIMITS } from '../../cvp/cfgbak/settings.js';
import { cfgKeyStatus } from '../../cvp/cfgbak/key.js';
import { runCfgBackupOnce, queueCfgRequest, hasCfgRequest, cfgWorkerStatus, isCfgBusy, seedDemoCfg } from '../../cvp/cfgbak/worker.js';
import { cfgMailLast, sendCfgDigestNow } from '../../cvp/cfgbak/mail.js';
import { CFG_CANDIDATES } from '../../cvp/cfgbak/fetch.js';

const toolsPerm = requirePerm('tools');
const csvPerm = requirePerm('data.csv');   // CSV 내보내기는 data.csv 권한(cvp.js 와 같은 게이트)
const adminRole = requireRole('admin');
const SCOPE_REASON = 'CVP 설정 백업은 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다.';
const fullScopeOnly = fullScopeOnlyWith(SCOPE_REASON);
const fullScopeReadPost = fullScopeOnlyWith(SCOPE_REASON, { readPost: true });
const fullWrite = fullReadWriteScopeOnlyWith('CVP 설정 백업의 변경은 조회 · 쓰기 모두 전체 범위 계정만 할 수 있습니다.');
/** 관리자 판본(데모 계정 · 관리자가 아닌 계정 403 — 화면의 권한 안내). */
function adminDetail(req, res, next) {
  if (isAdminReq(req)) return next();
  return res.status(403).json({ ok: false, reason: 'CVP 설정 백업은 관리자만 볼 수 있습니다(가린 판이라도 규칙이 놓친 값이 있을 수 있어 관리자에게만 보입니다).' });
}
const view = [adminRole, toolsPerm, fullScopeOnly, adminDetail];
const viewPost = [adminRole, toolsPerm, fullScopeReadPost, adminDetail];
const write = [adminRole, toolsPerm, fullWrite, adminDetail];
const DB_DOWN = { ok: false, reason: '설정 백업 DB 를 열지 못했습니다.' };
const DAY = 86_400_000;
const qs = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const dcList = () => { try { return listDatacenters().map((d) => ({ id: String(d.id), name: String(d.name || d.id) })); } catch { return []; } };

/**
 * 반증 C4: 읽을 때 **지금 가림 규칙으로 다시 가린다** — 낱말을 더한 뒤에도 예전 판 · 변경 흐름 · 내려받기에 그 낱말 뒤의 값이 보였다
 *   (저장된 판에는 그대로 있으므로 읽을 때 가릴 수 있다). 다시 가린 줄은 지문이 없다(비교할 수 없음).
 */
const curWords = () => normalizeWords(loadCfgSettings().extraWords);
const remaskNow = (v, w = curWords()) => (v && !v.unavailable ? remaskForCompare(v, w) : v);
const maskText = (t, w) => maskLine(String(t ?? ''), w).text;
/** 받은 지 오래된 장비(받지 못함으로 본다) — 하루 한 번이므로 이틀 넘게 성공이 없으면. 설정이 켜져 있을 때만(꺼 두면 오래되는 것이 정상). */
export const STALE_MS = 50 * 3600_000;

/** 기준 대비 비교 기억 — (기준 판, 최신 판, 지금 가림 규칙) 은 바뀌지 않는다. */
const _cmp = new Map();
const CMP_MAX = 5000;
async function compareIds(baseId, latestId, w = curWords()) {
  const k = `${baseId}:${latestId}:${maskRevOf(w)}`;
  if (_cmp.has(k)) return _cmp.get(k);
  const [a0, b0] = await Promise.all([store.getVersion(baseId), store.getVersion(latestId)]);
  if (!a0 || !b0 || a0.unavailable || b0.unavailable) return null;
  const a = remaskForCompare(a0, w); const b = remaskForCompare(b0, w);
  const d = diffLines(a, b, { hunkLinesMax: 0 });
  const v = { add: d.add, del: d.del, sec: d.sec, unk: d.unk };
  if (_cmp.size >= CMP_MAX) _cmp.clear();
  _cmp.set(k, v);
  return v;
}

/** 장비 상태 한 줄 → 화면 모양(+ 기준 대비). */
export function stateKind(s, { now = Date.now(), enabled = true } = {}) {
  const failing = !!s.errKind && (s.lastOkAt == null || (s.lastTryAt ?? 0) > s.lastOkAt);
  if (!s.latestId) return failing ? 'fail' : 'none';
  if (failing) return 'fail';
  if (enabled && s.lastOkAt != null && now - s.lastOkAt > STALE_MS) return 'fail';   // 반증 C8: 실패 기록 없이 멈춘 경우(엣지 무소식 · 워커 정지)도 '같음' 이 아니다
  if (!s.baseId) return 'nobase';
  return 'base';
}

async function devicesView({ cvpId = null, now = Date.now() } = {}) {
  const servers = listServers();
  const own = rowOwnerOf(servers);
  const st = await store.listStates(cvpId ? { cvpId } : {});
  if (st.unavailable) return null;
  const corpOf = corpResolver(servers, dcList());
  const nameOf = new Map(servers.map((s) => [String(s.id), s.name || s.id]));
  const rows = st.rows.filter(own);
  const y = createYielder(15);
  const cfgOn = loadCfgSettings().enabled || cfgWorkerStatus().demo === true;
  const w = curWords();
  const devices = []; const cvpRows = [];
  for (const s of rows) {
    const c = corpOf(s.cvpId);
    const base = { cvpId: s.cvpId, cvpName: nameOf.get(String(s.cvpId)) || s.cvpId, corpId: c.corpId, corpName: c.corpName };
    if (!s.key) {
      cvpRows.push({ ...base, path: s.path, pathLabel: (CFG_CANDIDATES.find((x) => x.id === s.path) || {}).label || null, lastTryAt: s.lastTryAt, lastOkAt: s.lastOkAt, errKind: s.errKind, err: s.err, pending: hasCfgRequest(s.cvpId) });
      continue;
    }
    const kind = stateKind(s, { now, enabled: cfgOn });
    const stale = kind === 'fail' && !(s.errKind && (s.lastOkAt == null || (s.lastTryAt ?? 0) > s.lastOkAt));
    let vs = null;
    if (kind === 'base') {
      if (s.baseId === s.latestId || (s.baseSha && s.baseSha === s.latestSha)) vs = { add: 0, del: 0, sec: 0, unk: 0 };
      else vs = await compareIds(s.baseId, s.latestId, w);
    }
    const changedRecent = !!(s.latest && !s.latest.first && !s.latest.rekey && (s.latest.add + s.latest.del + s.latest.sec) > 0 && now - s.latest.seenAt < DAY);
    devices.push({
      ...base, key: s.key, hostname: s.hostname || s.key, lastTryAt: s.lastTryAt, lastOkAt: s.lastOkAt, failCount: s.failCount,
      errKind: stale ? 'stale' : s.errKind, err: stale ? '받은 지 오래됐습니다 — 이틀 넘게 성공한 받기가 없습니다(수집 · 엣지 보고를 확인하세요)' : s.err,
      latestId: s.latestId, changedAt: s.latest ? s.latest.seenAt : null, checkedAt: s.latest ? s.latest.checkedAt : null, first: !!s.latest?.first,
      demo: !!s.latest?.demo, centralMasked: s.latest?.centralMasked || 0,
      baseId: s.baseId, baseAt: s.baseAt, baseBy: s.baseBy, baseNote: s.baseNote, baseSeenAt: s.baseSeenAt,
      state: kind === 'base' ? (vs == null ? 'unknown' : (vs.add + vs.del + vs.sec) > 0 ? 'diff' : 'same') : kind,
      vsBase: vs, changedRecent, pending: hasCfgRequest(s.cvpId),
    });
    await y();
  }
  devices.sort((a, b) => String(a.corpName).localeCompare(String(b.corpName)) || String(a.hostname).localeCompare(String(b.hostname)));
  const count = (f) => devices.filter(f).length;
  const tiles = {
    total: devices.length, backedUp: count((d) => d.latestId && d.state !== 'fail'), diff: count((d) => d.state === 'diff'), recent: count((d) => d.changedRecent),
    fail: count((d) => d.state === 'fail'), nobase: count((d) => d.state === 'nobase'), withBase: count((d) => d.baseId != null), unknown: count((d) => d.state === 'unknown'),
  };
  return { devices, cvps: cvpRows, tiles, orphan: st.rows.length - rows.length };
}

/** 소유 장비 상태 한 줄(없으면 null) — 엣지 행은 저장된 agent 를 그대로 쓴다. */
async function ownedState(cvpId, key) {
  const servers = listServers();
  const own = rowOwnerOf(servers);
  const st = await store.listStates({ cvpId });
  if (st.unavailable) return { unavailable: true };
  return st.rows.find((r) => own(r) && r.key === key) || null;
}

export function registerCvpCfg(api) {

api.get('/tools/cvp/cfgbak', ...view, async (req, res) => {
  if (isMockMode()) await seedDemoCfg().catch(() => {});
  const v = await devicesView({ cvpId: qs(req.query.cvpId) || null });
  if (!v) return res.status(503).json(DB_DOWN);
  let le = null; try { le = cfgSettingsLoadError(); } catch { le = { reason: '판정 실패' }; }
  res.json({
    ...v, settings: loadCfgSettings(), limits: CFG_LIMITS, defaultWords: DEFAULT_WORDS, candidates: CFG_CANDIDATES.map((c) => ({ id: c.id, label: c.label })),
    worker: cfgWorkerStatus(), key: cfgKeyStatus(), mail: cfgMailLast(), db: await store.cfgDbStats(), ...(le ? { settingsUnreadable: true } : {}),
  });
});

api.get('/tools/cvp/cfgbak/device', ...view, async (req, res) => {
  const cvpId = qs(req.query.cvpId); const key = qs(req.query.key);
  const s = cvpId && key ? await ownedState(cvpId, key) : null;
  if (s?.unavailable) return res.status(503).json(DB_DOWN);
  if (!s) return res.status(404).json({ ok: false, reason: '없는 장비입니다(설정을 받은 적이 없거나 담당 밖입니다).' });
  const mode = req.query.mode === 'prev' ? 'prev' : 'base';
  const h = await store.history(s.agent, s.cvpId, s.key, 60);
  if (h.unavailable) return res.status(503).json(DB_DOWN);
  const atId = numOrNull(req.query.at);
  const bId = atId != null && h.rows.some((r) => r.id === atId) ? atId : s.latestId;
  const B = bId ? await store.getVersion(bId) : null;
  let A = null; let note = null;
  if (!B) note = 'none';
  else if (mode === 'base') {
    if (!s.baseId) note = 'nobase';
    else A = await store.getVersion(s.baseId);
  } else {
    A = await store.previousOf(B);
    if (!A) note = 'first';
  }
  let diff = null;
  if (A && B && !A.unavailable && !B.unavailable) {
    const w = curWords();
    diff = diffLines(remaskNow(A, w), remaskNow(B, w), { hunkLinesMax: 600 });
  }
  const strip = (v) => (v && !v.unavailable ? { id: v.id, seenAt: v.seenAt, checkedAt: v.checkedAt, lines: v.lines.length, keyGen: v.keyGen, maskRev: v.maskRev, first: v.first, rekey: v.rekey, centralMasked: v.centralMasked } : null);
  res.json({
    device: { cvpId: s.cvpId, key: s.key, hostname: s.hostname || s.key, lastTryAt: s.lastTryAt, lastOkAt: s.lastOkAt, errKind: s.errKind, err: s.err, baseId: s.baseId, baseAt: s.baseAt, baseBy: s.baseBy, baseNote: s.baseNote, latestId: s.latestId },
    mode, a: strip(A), b: strip(B), note, diff,
    history: h.rows.map((r) => ({ id: r.id, seenAt: r.seenAt, checkedAt: r.checkedAt, first: r.first, rekey: r.rekey, add: r.add, del: r.del, sec: r.sec, unk: r.unk, kinds: r.kinds, isBase: r.id === s.baseId, centralMasked: r.centralMasked })),
    historyTotal: h.total, oldestAt: h.oldestAt,
  });
});

/** 판 한 벌(소유 장비의 판인가까지 본다). */
async function ownedVersion(id) {
  const v = await store.getVersion(id);
  if (!v || v.unavailable) return v;
  const s = await ownedState(v.cvpId, v.key);
  if (!s || s.unavailable || s.agent !== v.agent) return null;
  return { v, s };
}

api.get('/tools/cvp/cfgbak/version', ...view, async (req, res) => {
  const id = numOrNull(req.query.id);
  const r = id != null ? await ownedVersion(id) : null;
  if (r?.unavailable) return res.status(503).json(DB_DOWN);
  if (!r) return res.status(404).json({ ok: false, reason: '없는 판입니다.' });
  const v = remaskNow(r.v);
  res.json({ id: r.v.id, hostname: r.s.hostname || r.v.key, cvpId: r.v.cvpId, key: r.v.key, seenAt: r.v.seenAt, checkedAt: r.v.checkedAt, lines: v.lines, secretLines: Object.keys(v.fps || {}).length, centralMasked: r.v.centralMasked });
});

api.get('/tools/cvp/cfgbak/version/download', ...view, async (req, res) => {
  const id = numOrNull(req.query.id);
  const r = id != null ? await ownedVersion(id) : null;
  if (r?.unavailable) return res.status(503).json(DB_DOWN);
  if (!r) return res.status(404).json({ ok: false, reason: '없는 판입니다.' });
  logAudit({ user: req.user?.username, action: 'CVP 설정 백업 내려받기', target: `${r.v.cvpId}/${r.s.hostname || r.v.key}`, detail: `판 ${r.v.id} · ${localStamp(r.v.seenAt)}`, ip: req.ip });
  const name = String(r.s.hostname || r.v.key).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'device';
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="cvp-config-${name}-${fileStamp(r.v.seenAt)}-masked.txt"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(`! 포탈 CVP 설정 백업 — 비밀 값은 '(가림)' 으로 지웠습니다(이 글로 장비를 복구할 수 없습니다)\n! 장비 ${r.s.hostname || r.v.key} · 판 ${r.v.id} · 처음 본 시각 ${localStamp(r.v.seenAt)}\n${remaskNow(r.v).lines.join('\n')}\n`);
});

api.post('/tools/cvp/cfgbak/base', ...write, async (req, res) => {
  const cvpId = qs(req.body?.cvpId); const key = qs(req.body?.key);
  const s = cvpId && key ? await ownedState(cvpId, key) : null;
  if (s?.unavailable) return res.status(503).json(DB_DOWN);
  if (!s) return res.status(404).json({ ok: false, reason: '없는 장비입니다.' });
  const id = numOrNull(req.body?.id) ?? s.latestId;
  if (id == null) return res.status(409).json({ ok: false, reason: '아직 받은 판이 없습니다 — 받은 뒤에 기준으로 삼을 수 있습니다.' });
  const note = capStr(String(req.body?.note || '').replace(/[\r\n\t]+/g, ' '), 200);
  const r = await store.setBase(s.agent, s.cvpId, s.key, id, { by: req.user?.username || '', note });
  if (r.unavailable) return res.status(503).json(DB_DOWN);
  if (r.notFound) return res.status(404).json({ ok: false, reason: '그 장비의 판이 아닙니다.' });
  logAudit({ user: req.user?.username, action: 'CVP 설정 백업 기준 판 지정', target: `${s.cvpId}/${s.hostname || s.key}`, detail: `판 ${r.id}${note ? ` · ${note}` : ''}`, ip: req.ip });
  res.json({ ok: true, baseId: r.id });
});

api.post('/tools/cvp/cfgbak/collect', ...write, async (req, res) => {
  const cvpId = qs(req.body?.cvpId); const key = qs(req.body?.key);
  const servers = listServers();
  const targets = cvpId ? servers.filter((s) => String(s.id) === cvpId) : servers;
  if (cvpId && !targets.length) return res.status(404).json({ ok: false, reason: '없는 CVP 입니다.' });
  const direct = targets.filter((s) => !String(s.agent || '').trim());
  const edge = targets.filter((s) => String(s.agent || '').trim());
  for (const s of edge) queueCfgRequest(String(s.agent).trim(), s.id, key || '');
  let started = false; let busy = false;
  if (direct.length) {
    if (isCfgBusy()) busy = true;
    else {
      started = true;
      runCfgBackupOnce({ manual: true, only: direct.map((s) => ({ cvpId: s.id, ...(key ? { key } : {}) })), trigger: 'manual' })
        .catch((e) => console.warn(`[cvp-cfgbak] 지금 받기 실패: ${e.message}`));
    }
  }
  logAudit({ user: req.user?.username, action: 'CVP 설정 백업 지금 받기', target: cvpId || '전체', detail: `${key ? `장비 ${key} · ` : ''}중앙 ${direct.length} · 엣지 요청 ${edge.length}${busy ? ' · 진행 중이라 중앙분은 건너뜀' : ''}`, ip: req.ip });
  if (busy && !edge.length) return res.status(409).json({ ok: false, reason: '설정 백업이 이미 진행 중입니다 — 끝난 뒤 다시 누르세요.' });
  res.json({ ok: true, started, busy, requested: edge.length });
});

api.get('/tools/cvp/cfgbak/feed', ...view, async (req, res) => {
  const days = [1, 7, 30].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
  const kind = SECTION_KINDS.includes(String(req.query.kind)) ? String(req.query.kind) : 'all';
  const now = Date.now();
  const ch = await store.changesSince(now - Math.max(days, 14) * DAY);
  if (ch.unavailable) return res.status(503).json(DB_DOWN);
  const servers = listServers();
  const own = rowOwnerOf(servers);
  const v = await devicesView({ now });
  if (!v) return res.status(503).json(DB_DOWN);
  const devOf = new Map(v.devices.map((d) => [`${d.cvpId}\u0000${d.key}`, d]));
  const rows = ch.rows.filter(own);
  const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  // 막대: 최근 14일 날마다 바뀐 장비 수(기간 · 구획과 무관)
  const bars = [];
  for (let i = 13; i >= 0; i -= 1) {
    const t = now - i * DAY; const dk = dayOf(t);
    const set = new Set(rows.filter((r) => dayOf(r.seenAt) === dk).map((r) => `${r.cvpId}\u0000${r.key}`));
    bars.push({ day: dk.slice(5), n: set.size });
  }
  const inPeriod = rows.filter((r) => now - r.seenAt < days * DAY && (kind === 'all' || (r.kinds || []).includes(kind)));
  const w = curWords();
  for (const r of inPeriod) r.delta = (r.delta || []).map((l) => ({ ...l, t: maskText(l.t, w), ...(l.h ? { h: maskText(l.h, w) } : {}) }));   // 구획 머리도(한 줄 구획은 머리가 그 줄이다)
  const groups = new Map();
  for (const r of inPeriod) {
    const gk = `${dayOf(r.seenAt)}\u0000${r.sig || `#${r.id}`}`;
    const d = devOf.get(`${r.cvpId}\u0000${r.key}`);
    const g = groups.get(gk) || { day: dayOf(r.seenAt), at: 0, add: r.add, del: r.del, sec: r.sec, kinds: r.kinds || [], lines: (r.delta || []).slice(0, 30), linesMore: Math.max(0, (r.delta || []).length - 30), devices: [], corps: new Set(), drift: false, demo: true };
    g.at = Math.max(g.at, r.seenAt);
    g.devices.push({ cvpId: r.cvpId, key: r.key, hostname: d?.hostname || r.key });
    g.corps.add(d?.corpName || '');
    if (d?.state === 'diff') g.drift = true;
    if (!r.demo) g.demo = false;
    groups.set(gk, g);
  }
  const list = [...groups.values()].map((g) => ({ ...g, corps: [...g.corps].filter(Boolean), devices: g.devices.slice(0, 50), devicesTotal: g.devices.length }))
    .sort((a, b) => b.at - a.at);
  const devSet = new Set(inPeriod.map((r) => `${r.cvpId}\u0000${r.key}`));
  const secSet = new Set(inPeriod.filter((r) => r.sec > 0).map((r) => `${r.cvpId}\u0000${r.key}`));
  const driftN = [...devSet].filter((k) => devOf.get(k)?.state === 'diff').length;
  res.json({ days, kind, bars, groups: list.slice(0, 300), groupsTotal: list.length, truncated: ch.truncated === true,
    tiles: { devices: devSet.size, groups: list.length, secret: secSet.size, drift: driftN, read: v.tiles.backedUp, fail: v.tiles.fail } });
});

async function searchCompute({ q, hx }) {
  const w = curWords();
  const servers = listServers();
  const own = rowOwnerOf(servers);
  const v = await devicesView({});
  if (!v) return { status: 503, body: DB_DOWN };
  const byKey = new Map(v.devices.map((d) => [`${d.cvpId}\u0000${d.key}`, d]));
  const has = []; const no = [];
  const seen = new Set();
  const r = await store.forEachLatest((st) => own(st), (st, ver) => {
    if (hx?.check) hx.check();
    const d = byKey.get(`${st.cvpId}\u0000${st.key}`);
    if (d?.state === 'fail') return true;   // 받지 못한 장비는 '알 수 없음'
    seen.add(`${st.cvpId}\u0000${st.key}`);
    const found = searchLines(ver.lines, q, 20).map((l) => maskText(l, w));
    const row = { cvpId: st.cvpId, key: st.key, hostname: d?.hostname || st.hostname || st.key, corpName: d?.corpName || '', cvpName: d?.cvpName || st.cvpId, at: ver.seenAt, checkedAt: ver.checkedAt };
    if (found.length) has.push({ ...row, lines: found });
    else no.push(row);
    return true;
  });
  if (r.unavailable) return { status: 503, body: DB_DOWN };
  const unknown = v.devices.filter((d) => !seen.has(`${d.cvpId}\u0000${d.key}`)).map((d) => ({ cvpId: d.cvpId, key: d.key, hostname: d.hostname, corpName: d.corpName, cvpName: d.cvpName, reason: d.state === 'fail' ? (d.err || '받지 못함') : '받은 판 없음' }));
  const shapes = new Map();
  for (const h of has) for (const l of h.lines) shapes.set(l, (shapes.get(l) || 0) + 1);
  const groups = [...shapes.entries()].map(([line, count]) => ({ line, count })).sort((a, b) => b.count - a.count || a.line.localeCompare(b.line)).slice(0, 100);
  const sortH = (a, b) => String(a.corpName).localeCompare(String(b.corpName)) || String(a.hostname).localeCompare(String(b.hostname));
  return { body: { q, scanned: has.length + no.length, has: has.sort(sortH).slice(0, 2000), no: no.sort(sortH).slice(0, 2000), unknown: unknown.slice(0, 2000), groups, counts: { has: has.length, no: no.length, unknown: unknown.length } } };
}
function searchQuery(req, res) {
  const q = String(req.query.q || '').trim();
  if (q.length < SEARCH_MIN || q.length > SEARCH_MAX) { res.status(400).json({ ok: false, reason: `찾을 글자는 ${SEARCH_MIN}~${SEARCH_MAX}자입니다.` }); return null; }
  return q;
}
api.get('/tools/cvp/cfgbak/search', ...view, async (req, res) => {
  const q = searchQuery(req, res);
  if (q == null) return undefined;
  return heavyJson(req, res, heavyKey('cfgsearch', true, q.toLowerCase()), (hx) => searchCompute({ q, hx }));
});
api.get('/tools/cvp/cfgbak/search.csv', ...view, csvPerm, async (req, res) => {
  const q = searchQuery(req, res);
  if (q == null) return undefined;
  const out = await searchCompute({ q });
  if (out.status) return res.status(out.status).json(out.body);
  const b = out.body;
  logAudit({ user: req.user?.username, action: 'CVP 설정 백업 찾기 내려받기', target: q.slice(0, 120), detail: `있음 ${b.counts.has} · 없음 ${b.counts.no} · 알 수 없음 ${b.counts.unknown}`, ip: req.ip });
  const lines = [csvLine(['결과', '법인', 'CVP', '장비', '찾은 줄', '판 시각'])];
  for (const h of b.has) lines.push(csvLine(['있음', h.corpName, h.cvpName, h.hostname, h.lines.join(' | '), localStamp(h.at)]));
  for (const n of b.no) lines.push(csvLine(['없음', n.corpName, n.cvpName, n.hostname, '', localStamp(n.at)]));
  for (const u of b.unknown) lines.push(csvLine(['알 수 없음', u.corpName, u.cvpName, u.hostname, u.reason, '']));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="cvp-config-search-${fileStamp()}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(CSV_BOM + lines.join('\r\n') + '\r\n');
});

api.get('/tools/cvp/cfgbak/settings', ...view, (_req, res) => {
  let le = null; try { le = cfgSettingsLoadError(); } catch { le = { reason: '판정 실패' }; }
  res.json({ settings: loadCfgSettings(), limits: CFG_LIMITS, defaultWords: DEFAULT_WORDS, key: cfgKeyStatus(), mail: cfgMailLast(), ...(le ? { settingsUnreadable: true } : {}) });
});
api.put('/tools/cvp/cfgbak/settings', ...write, (req, res) => {
  let le = null; try { le = cfgSettingsLoadError(); } catch { le = { reason: '판정 실패' }; }
  if (le) return res.status(409).json({ ok: false, reason: '설정 파일을 읽지 못해 저장하지 않았습니다(덮어쓰면 기존 값이 사라집니다) — 서비스 점검의 설정 손상 항목을 먼저 확인하세요.' });
  const before = loadCfgSettings();
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const r = saveCfgSettings(body);
  logAudit({ user: req.user?.username, action: 'CVP 설정 백업 설정 변경', target: 'cvp-cfgbak', detail: JSON.stringify({ before, after: r.settings }).slice(0, 900), ip: req.ip });
  res.json({ ok: true, settings: r.settings, ...(r.removedIgnored.length ? { removedIgnored: r.removedIgnored } : {}) });
});
api.post('/tools/cvp/cfgbak/words/remove', ...write, requireSettingsOwner, ownOtpGate('CVP 설정 백업 가림 낱말 빼기'), (req, res) => {
  const words = Array.isArray(req.body?.words) ? req.body.words.slice(0, 40).map((w) => String(w || '')) : [];
  if (!words.length) return res.status(400).json({ ok: false, reason: '뺄 낱말이 없습니다.' });
  const r = removeCfgWords(words);
  logAudit({ user: req.user?.username, action: 'CVP 설정 백업 가림 낱말 빼기', target: 'cvp-cfgbak', detail: `뺌: ${r.removed.join(', ') || '(없음 — 목록에 없던 낱말)'}`, ip: req.ip });
  res.json({ ok: true, settings: r.settings, removed: r.removed });
});
api.post('/tools/cvp/cfgbak/mask-preview', ...viewPost, (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  if (!text.trim()) return res.status(400).json({ ok: false, reason: '설정 조각을 붙여 넣으세요.' });
  if (text.length > 64 * 1024) return res.status(413).json({ ok: false, reason: '미리보기는 64KB 까지입니다.' });
  const extra = cleanExtraWords(Array.isArray(req.body?.words) ? req.body.words : []);
  const m = maskConfig(text, { words: [...loadCfgSettings().extraWords, ...extra] });
  if (!m.ok) return res.status(400).json({ ok: false, reason: m.reason === 'empty' ? '빈 글입니다.' : '미리보기 상한을 넘었습니다.' });
  // 붙여 넣은 글은 저장 · 기록하지 않는다(감사에도 싣지 않는다 — 원문이 들어 있을 수 있다)
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, lines: m.lines.slice(0, 2000), masked: m.secretLines, total: m.lines.length, truncated: m.lines.length > 2000 });
});
api.post('/tools/cvp/cfgbak/mail-test', ...write, async (req, res) => {
  const r = await sendCfgDigestNow({ by: req.user?.username || 'admin' });
  logAudit({ user: req.user?.username, action: 'CVP 설정 백업 변경 요약 메일 지금 보내기', target: 'cvp-cfgbak', detail: r.sent ? '보냄' : (r.reason || '보내지 않음'), ip: req.ip });
  res.json({ ok: !!r.ok, sent: !!r.sent, reason: r.reason || null });
});

}
