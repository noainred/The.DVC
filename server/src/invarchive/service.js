/**
 * invarchive/service.js — 인벤토리 보관(설정 · 60초 틱 · 일 세대 · 보존 · 엣지가 올린 실시간 칸 받기 · 상태). 규칙은 rules.js(순수), 파일은 store.js.
 * 설계 docs/design/offline-inventory-export/README.md(컨펌 2026-12-07 — 결정 D1~D8 권장안).
 *
 * 왜: store.js 는 끊긴 vCenter 의 마지막 정상 값(lastGood)을 **메모리에 6시간** 만 들고(LASTGOOD_HOLD_MS) 재시작하면 잃는다. 실시간 전용 칸
 *   (NIC MAC · UUID · 생성일 · 디스크 파일)은 어디에도 저장하지 않는다(내려받을 때 조회). 그래서 '끊긴 vCenter 를 온라인과 같은 모양으로 내보내기' 는
 *   디스크 보관이 먼저다.
 *
 * 지키는 것(CLAUDE.md 성능 · 보관 규칙):
 *  · 틱은 스냅샷만 읽는다(vCenter 왕복 없음). 쓰기는 vCenter 하나씩 — 직렬화는 줄 묶음 + 양보, 압축 · 쓰기는 스레드 풀(format.js · store.js).
 *  · 재진입 가드(_ticking) · 일 세대는 따로 도는 실행기(_daily — vCenter 마다 실시간 조회 한 번, 차례로) · 보존은 스로틀(기동 첫 틱 아님).
 *  · '못 읽은 값은 0 이 아니다': 끊긴 vCenter · 빈 목록은 세대를 만들지 않고 앞 세대를 덮지 않는다(상태 판정 rules.vcStateOf — 공용 판정 둘).
 *  · 급감(rules.dropOf)이면 최근본을 덮기 **전에** 앞 최근본을 '급변 직전' 으로 굳힌다. 정상 → 끊김으로 바뀌면 '장애 직전' 을 굳힌다.
 *  · 엣지는 보관하지 않는다(중앙이 받은 값으로 보관) — 엣지는 실시간 칸만 하루 한 번 떠서 올린다(agent/invLivePush.js · 중앙 /api/central/inv-live).
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { config } from '../config.js';
import { store } from '../store.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeJsonFileLoader } from '../util/jsonFileLoad.js';
import { isMockVcenter } from '../mock/generator.js';
import { unreadVcenterReasons } from '../metrics/unreadVcenters.js';
import { inventoryUnreadReason } from '../vmtrack/diff.js';
import { vcCollectedAtOf } from '../publicapi/time.js';
import { DEFAULTS, LIMITS, INBOX_MAX_AGE_MS, FAIL_COOLDOWN_MS, normalizeSettings, vcStateOf, dropOf, dailySlotOf, prunePlan, safeErrText } from './rules.js';
import { index, indexError, saveIndex, vcEntry, storeSlice, copySlice, removeSlice, readInbox, writeInbox, ensureIndex, allGens, nearestDailyWithLive } from './store.js';

const FILE = () => path.join(config.configDir, 'inv-archive.json');   // ⚠ 리터럴 형태 유지(설정 파일 문서 생성기가 읽는다)
const TICK_MS = 60_000;
const PRUNE_EVERY = 60;   // 틱 60번(약 1시간)마다 보존 — 기동 첫 틱에는 하지 않는다
const isEdge = () => !!(config.agent?.centralUrl && config.agent?.centralToken);
const errText = safeErrText;   // 서버 파일 경로를 뺀 문구(화면 · 감사 · 00 읽는법에 경로를 싣지 않는다 — 반증 M7 · L6)
const CLOCK_TOL_MS = 5 * 60_000;

/* ── 설정(공용 로더) ─────────────────────────────────────────────────── */
const confirmDefaults = () => { atomicWriteFileSync(FILE(), JSON.stringify({ ...DEFAULTS }, null, 2), { mode: 0o600 }); _cfg = null; _file.saved(); };
// ⚠ 한 줄 유지 — test/audit2633 이 호출 줄에서 label · confirm 을 본다(서비스 점검 '기본값으로 확정' 버튼).
const _file = makeJsonFileLoader(FILE, { label: '인벤토리 보관 설정(오프라인 포함 전체 내보내기 — inv-archive.json) — 확정하면 기본값(켜짐 · 일 세대 14일 · 장애 직전 90일)으로 저장됩니다', confirm: confirmDefaults, ownerOnly: true, tag: 'inv-archive' });
let _cfg = null;
const settingsOf = (raw) => { const r = normalizeSettings(raw || {}, DEFAULTS); return r.settings || { ...DEFAULTS }; };
/** 지금 설정. 읽기 오류 동안은 기본값을 돌려주되 기억하지 않는다 — 호출부는 archiveLoadError() 로 먼저 거른다. */
export function loadArchiveSettings() {
  if (_cfg && !_file.recheckDue()) return _cfg;
  const r = _file.load();
  if (r.kind === 'read-error') return settingsOf(null);
  _cfg = settingsOf(r.kind === 'ok' ? r.value : null);
  return _cfg;
}
export function archiveLoadError() { loadArchiveSettings(); return _file.marker(); }
export function archiveSaveRefusal() { loadArchiveSettings(); return _file.refusal('인벤토리 보관 설정'); }
export function settingsRev(s) { return createHash('sha256').update(JSON.stringify(s ?? null)).digest('hex').slice(0, 16); }
/** 저장 — 화면이 연 판의 표지(rev)가 지금 판과 같을 때만(asset-mail 반증 2회차 N1 과 같은 규칙). */
export function saveArchiveSettings(input, rev) {
  const refusal = archiveSaveRefusal();
  if (refusal) return { ok: false, status: 409, code: refusal.code, error: refusal.reason };
  const cur = loadArchiveSettings();
  if (typeof rev !== 'string' || rev !== settingsRev(cur)) return { ok: false, status: 409, code: 'settings-changed', error: '화면을 연 뒤 설정이 바뀌었습니다 — 새로 불러온 뒤 다시 저장하세요.' };
  const r = normalizeSettings(input, cur);
  if (r.error) return { ok: false, status: 400, error: r.error, field: r.field };
  atomicWriteFileSync(FILE(), JSON.stringify(r.settings, null, 2), { mode: 0o600 });
  _cfg = r.settings; _file.saved();
  return { ok: true, settings: r.settings, rev: settingsRev(r.settings) };
}

/* ── 틱 ────────────────────────────────────────────────────────────── */
let _ticking = false;
let _tickN = 0;
let _timer = null;
let _lastTick = null;     // { at, action, wrote, failed }
let _lastError = null;    // { at, message }
let _lastPrune = null;    // { at, removed, totalBytes, keptBytes, overCap }
let _daily = null;        // 진행 중인 일 세대 { slot, startedAt, done, total, current }
let _lastDaily = null;    // { slot, at, wrote, live, failed }
const _dailyBackoff = new Map();   // vcId → { until, n } — 일 세대 쓰기가 실패한 vCenter 를 틱마다 다시 조회(로그인)하지 않게(반증 M9)

/** 이 tick 에 쓸 vCenter 묶음 — 한 번 훑어 vCenter 별로 모은다(O(N)). */
function groupOf(snap) {
  const by = new Map();
  const get = (id) => { let g = by.get(id); if (!g) { g = { hosts: [], vms: [], datastores: [], networks: [] }; by.set(id, g); } return g; };
  for (const k of ['hosts', 'vms', 'datastores', 'networks']) for (const x of snap[k] || []) if (x && x.vcenterId != null) get(String(x.vcenterId))[k].push(x);
  return { of: (id) => by.get(String(id)) || { hosts: [], vms: [], datastores: [], networks: [] } };
}
const srcOf = (vc) => (vc?.collectSource === 'site' ? 'site' : 'direct');
/** 이 vCenter 를 보관하는가 — 실데이터 포탈의 목 vCenter 는 넣지 않는다(데모 포탈은 넣는다 — 화면 시험). */
const archivable = (vc, snap) => !(snap.source !== 'mock' && (vc.mock === true || isMockVcenter(vc)));

/**
 * 틱 한 번(수동 · 시험 공용). 던지지 않는다.
 * @returns {Promise<{ action:string, wrote?:number, fail?:number, drop?:number, queuedDaily?:number }>}
 */
export async function archiveTick(now = Date.now(), { snap: snapIn = null } = {}) {
  if (isEdge()) return { action: 'edge' };
  if (_ticking) return { action: 'busy' };
  _ticking = true;
  try {
    if (archiveLoadError()) return note(now, { action: 'unreadable' });
    // 색인 확보 · 기동 정리(재구성 · 편입)는 보관을 끈 동안에도 먼저 — 그사이 엣지 수신 · 삭제가 반쪽 색인을 저장하지 않게(반증 H2)
    if (!(await ensureIndex())) return note(now, { action: 'index-unreadable' });
    const s = loadArchiveSettings();
    if (!s.enabled) return note(now, { action: 'off' });
    const snap = snapIn || store.get();
    if (!snap || snap.initial === true || !Array.isArray(snap.vcenters)) return note(now, { action: 'initial' });
    const grp = groupOf(snap);
    const why = unreadVcenterReasons(snap);
    const f = { unreadWhy: (vc) => why.get(String(vc.id)) || null, unreadReason: inventoryUnreadReason, collectedAt: (vc) => vcCollectedAtOf(vc, snap) };
    let wrote = 0; let fail = 0; let drop = 0; const dailyDue = [];
    const slot = dailySlotOf(now, s.dailyTime);
    const seen = new Set();
    for (const vc of snap.vcenters) {
      if (!vc || vc.id == null || !archivable(vc, snap)) continue;
      const id = String(vc.id);
      seen.add(id);
      const g = grp.of(id);
      const st = vcStateOf(vc, g.vms.length, f);
      if (st.state === 'skip') continue;
      const e = vcEntry(id, vc.name || id);
      if (!e) return note(now, { action: 'index-unreadable' });
      const latest = e.gens.find((x) => x.kind === 'latest') || null;
      try {
        if (st.state === 'fresh') {
          e.state = 'fresh'; e.freshAt = st.at ?? now; e.downAt = null; e.removedAt = null;
          const cur = { vms: g.vms.length, hosts: g.hosts.length };
          // 시계가 튄 흔적(보관 시각이 지금보다 미래)은 '방금 썼다' 로 보지 않는다(반증 L1 — 1년 앞 틱 한 번 뒤 보관이 조용히 멈췄다)
          const latestAt = latest && (latest.savedAt || 0) <= now + CLOCK_TOL_MS ? (latest.savedAt || 0) : -Infinity;
          if (!latest || now - latestAt >= s.latestIntervalMin * 60_000) {
            const d = latest ? dropOf(latest, cur, s.dropPct) : null;
            if (d) {
              // 급변 직전 — 앞 최근본을 굳힌다(그 데이터 시각 이전의 일 세대 조회분도 함께 — 반증 H1 · M3). 굳히지 못해도 최근본은 쓴다(반증 L2).
              try { await copySlice(id, latest, 'drop', { now, drop: d, liveFrom: nearestDailyWithLive(id, latest.at) }); drop += 1; }
              catch (err) { _lastError = { at: now, message: `${vc.name || id}: 급변 직전을 굳히지 못함 — ${errText(err)}` }; }
              console.warn(`[inv-archive] ${vc.name || id}: VM ${d.vmsFrom}→${d.vmsTo} · 호스트 ${d.hostsFrom}→${d.hostsTo} — 급변 직전 세대를 굳혔습니다`);
            }
            await storeSlice({ vcId: id, name: vc.name || id, kind: 'latest', at: st.at, src: srcOf(vc), slice: { vcenter: vc, ...g }, now });
            wrote += 1;
          }
          const done = (e.dailySlotDone ?? -Infinity) <= now + CLOCK_TOL_MS ? (e.dailySlotDone ?? -Infinity) : -Infinity;
          const back = _dailyBackoff.get(id);
          if (slot != null && !(done >= slot) && !(back && back.until > now)) dailyDue.push(id);
        } else {
          // 등록 해제됐다가 다시 등록된 vCenter(끊긴 채) — '등록 해제' 표지를 거둔다(반증 M5)
          if (e.state === 'removed') { e.state = 'down'; e.removedAt = null; }
          if (e.state === 'fresh' || (e.state == null && latest)) {
            // 정상 → 끊김(또는 재시작 뒤 처음 본 끊김 · 색인을 다시 세움) — 마지막 정상 값을 '장애 직전' 으로 굳힌다.
            //   지금 서빙 중인 마지막 값(lastGood · 엣지 이월)이 최근본보다 새것이면 그것을, 아니면 최근본을 복사한다.
            //   같은 값(데이터 시각)을 이미 굳혔거나, 마지막 장애 직전에서 FAIL_COOLDOWN_MS 안이면 새로 굳히지 않는다(반증 M1 — 깜빡임마다 쌓였다 ·
            //   첫 장애 직전이 가장 값지다).
            const cand = st.state === 'old' && st.at != null && (!latest || st.at > (latest.at ?? -Infinity)) ? 'slice' : latest ? 'copy' : null;
            const candAt = cand === 'slice' ? st.at : latest?.at ?? null;
            const lastFail = e.gens.filter((x) => x.kind === 'fail').sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))[0] || null;
            const dup = lastFail && ((candAt != null && (lastFail.at ?? -Infinity) >= candAt) || (now - (lastFail.savedAt || 0) < FAIL_COOLDOWN_MS && (lastFail.savedAt || 0) <= now + CLOCK_TOL_MS));
            if (cand && !dup) {
              const liveFrom = nearestDailyWithLive(id, candAt);
              if (cand === 'slice') await storeSlice({ vcId: id, name: vc.name || id, kind: 'fail', at: st.at, src: srcOf(vc), slice: { vcenter: vc, ...g }, liveFrom, now });
              else await copySlice(id, latest, 'fail', { now, liveFrom });
              fail += 1;
            }
            e.state = 'down'; e.downAt = now;
          } else if (e.state == null) { e.state = 'down'; e.downAt = now; }
        }
      } catch (err) {
        _lastError = { at: now, message: `${vc.name || id}: ${errText(err)}` };
        console.warn(`[inv-archive] ${vc.name || id} 보관 실패: ${errText(err)}`);
      }
    }
    // 등록부에서 빠진 vCenter — 세대는 둔다(사고 대응으로 빼도 보존 기간까지 · 마지막 한 벌은 늘). 스냅샷이 비었으면(등록부를 못 읽음 등) 판정하지 않는다.
    if (snap.vcenters.length) {
      for (const [id, e] of Object.entries(index()?.vcs || {})) if (!seen.has(id) && e.state !== 'removed') { e.state = 'removed'; e.removedAt = now; }
    }
    saveIndex();
    if ((++_tickN % PRUNE_EVERY) === 0) await pruneNow(now, s);
    if (dailyDue.length && !_daily) startDaily(slot, dailyDue, s);
    return note(now, { action: 'ok', wrote, fail, drop, queuedDaily: _daily ? dailyDue.length : 0 });
  } catch (e) {
    _lastError = { at: now, message: errText(e) };
    console.warn(`[inv-archive] 틱 실패: ${errText(e)}`);
    return note(now, { action: 'error', error: errText(e) });
  } finally { _ticking = false; }
}
function note(now, r) { _lastTick = { at: now, ...r }; return r; }

/** 보존(색인 기준) — 지운 세대 수 · 크기. 읽기 오류 중에는 하지 않는다. */
export async function pruneNow(now = Date.now(), s = loadArchiveSettings()) {
  if (!index()) return null;
  const plan = prunePlan(allGens(), now, s);
  let removed = 0;
  for (const r of plan.remove) { try { if (await removeSlice(r.vcId, r.id)) removed += 1; } catch (e) { console.warn(`[inv-archive] 세대 정리 실패: ${errText(e)}`); } }
  _lastPrune = { at: now, removed, totalBytes: plan.totalBytes, keptBytes: plan.keptBytes, overCap: plan.overCap };
  if (plan.overCap) console.warn(`[inv-archive] 보관 크기가 상한(${s.maxMB}MB)을 넘습니다 — 장애 직전 · 급변 직전 세대와 vCenter 마다 마지막 한 벌은 지우지 않습니다(설정에서 상한 · 보존을 조정하세요).`);
  return _lastPrune;
}

/* ── 일 세대(vCenter 마다 실시간 칸 한 번) ─────────────────────────────── */
let _liveOf = null;   // 시험 전용 — 실시간 조회 대체
function startDaily(slot, ids, s) {
  _daily = { slot, startedAt: Date.now(), done: 0, total: ids.length, current: null };
  runDaily(slot, ids, s).catch((e) => { _lastError = { at: Date.now(), message: `일 세대: ${errText(e)}` }; }).finally(() => { _daily = null; });
}
/** 일 세대 실행(차례로 — 실시간 조회는 vCenter 에 로그인하므로 한 번에 하나). 끝나면 결과를 남긴다. */
export async function runDaily(slot, ids, s = loadArchiveSettings()) {
  let wrote = 0; let live = 0; let failed = 0;
  for (const id of ids) {
    const snap = store.get();
    const vc = (snap.vcenters || []).find((v) => String(v?.id) === id);
    if (_daily) { _daily.current = vc?.name || id; }
    const g = groupOf(snap).of(id);
    const why = unreadVcenterReasons(snap);
    const st = vc ? vcStateOf(vc, g.vms.length, { unreadWhy: (x) => why.get(String(x.id)) || null, unreadReason: inventoryUnreadReason, collectedAt: (x) => vcCollectedAtOf(x, snap) }) : { state: 'none' };
    const e = vcEntry(id);
    if (!vc || !e || st.state !== 'fresh') { if (_daily) _daily.done += 1; continue; }   // 그사이 끊겼다 — 끊긴 동안에는 새 세대를 만들지 않는다
    try {
      let liveIn = null; let liveWhy = '';
      if (!s.liveDaily) liveWhy = 'off';
      else if (srcOf(vc) === 'site') {
        // 엣지 위임 vCenter — 중앙은 그 vCenter 에 로그인하지 않는다(법인 로컬 원칙). 엣지가 올린 것 중 최근 것만.
        if (e.inbox && Date.now() - (e.inbox.at || 0) <= INBOX_MAX_AGE_MS) {
          try { const ib = await readInbox(id); liveIn = { at: e.inbox.at, details: ib.details, src: 'edge' }; } catch { liveWhy = 'edge-unreadable'; }
        } else liveWhy = 'edge-none';
      } else {
        // 로그인할 수 있는가를 먼저 본다(데모 · 접속 정보 없음 · 점검중 · 인증 정지 — vmExport.liveAvailability, 내보내기 화면과 같은 판정).
        const vmx = await import('../vcenter/vmExport.js');
        const av = _liveOf ? { state: 'ok' } : vmx.liveAvailability(id, snap);
        if (av.state !== 'ok') liveWhy = av.state;
        else {
          const L = await (_liveOf || vmx.buildVmExport)(id);
          if (L?.enriched) liveIn = { at: Date.now(), details: L.details, src: 'direct' };
          else liveWhy = L?.enrichBlocked ? 'blocked' : 'failed';   // 사유 원문(주소 · 오류 문구)은 색인에 싣지 않는다
        }
      }
      // 실시간 조회에 걸린 시간만큼 새 값으로 — 단 그사이 끊겼으면 쓰지 않는다(반증 M2 — 0 대 일 세대를 '지금 읽은 값' 으로 썼다)
      const snap2 = store.get();
      const vc2 = (snap2.vcenters || []).find((v) => String(v?.id) === id);
      const g2 = groupOf(snap2).of(id);
      const why2 = unreadVcenterReasons(snap2);
      const st2 = vc2 ? vcStateOf(vc2, g2.vms.length, { unreadWhy: (x) => why2.get(String(x.id)) || null, unreadReason: inventoryUnreadReason, collectedAt: (x) => vcCollectedAtOf(x, snap2) }) : { state: 'none' };
      if (st2.state !== 'fresh') { if (_daily) _daily.done += 1; continue; }
      await storeSlice({ vcId: id, name: vc2.name || id, kind: 'daily', at: st2.at, src: srcOf(vc2), slice: { vcenter: vc2, ...g2 }, live: liveIn, liveWhy: liveIn ? '' : liveWhy });
      e.dailySlotDone = slot; saveIndex();
      _dailyBackoff.delete(id);
      wrote += 1; if (liveIn) live += 1;
    } catch (err) {
      failed += 1;
      const n = (_dailyBackoff.get(id)?.n || 0) + 1;
      _dailyBackoff.set(id, { n, until: Date.now() + Math.min(6 * 3_600_000, 15 * 60_000 * 2 ** (n - 1)) });   // 15분 → 30분 → … 6시간(그동안 다시 조회하지 않는다)
      _lastError = { at: Date.now(), message: `일 세대 ${vc.name || id}: ${errText(err)}` };
      console.warn(`[inv-archive] 일 세대 ${vc.name || id} 실패: ${errText(err)}`);
    }
    if (_daily) _daily.done += 1;
  }
  _lastDaily = { slot, at: Date.now(), wrote, live, failed };
  return _lastDaily;
}

/* ── 엣지가 올린 실시간 칸 받기(중앙 라우트가 신뢰 경계를 본 뒤 부른다) ───────── */
export async function acceptEdgeLive(vcId, name, details, { agent = '' } = {}) {
  if (!(await ensureIndex())) return { ok: false, status: 503, code: 'archiveUnreadable', reason: '보관 색인을 읽지 못해 받지 않았습니다(서비스 점검 참고).' };
  const r = await writeInbox(String(vcId), name, details, { at: Date.now(), agent });   // 시각은 중앙 수신 시각(엣지 시계를 믿지 않는다)
  return { ok: true, vms: r.vms };
}

/* ── 사람의 삭제(설정 소유자 — 라우트가 본다) ─────────────────────────────── */
export async function deleteGenByOwner(vcId, id) { if (!(await ensureIndex())) return { ok: false, status: 503 }; return { ok: await removeSlice(String(vcId), String(id)) }; }

/* ── 상태(화면) ──────────────────────────────────────────────────────── */
/**
 * 보관 상태(주소 없음). allowed = 범위 계정의 vCenter 집합(null = 전체). removedVisible = 등록 해제된 vCenter 를 보이는가(전체 범위 관리자만).
 */
export function archiveStatus({ allowed = null, removedVisible = false, now = Date.now() } = {}) {
  const scoped = !!allowed;   // 범위 계정 — 함대 전체 값(오류 문구 · 진행 중 vCenter 이름 · 사용량)을 싣지 않는다(반증 M7)
  const s = loadArchiveSettings();
  const idx = index();
  const vcs = [];
  let bytes = 0; let gens = 0;
  for (const [id, e] of Object.entries(idx?.vcs || {})) {
    for (const g of e.gens) { bytes += g.bytes || 0; gens += 1; }
    if (allowed && !allowed.has(id)) continue;
    if (e.state === 'removed' && !removedVisible) continue;
    vcs.push({ id, name: e.name || id, state: e.state, freshAt: e.freshAt, downAt: e.downAt, removedAt: e.removedAt,
      inbox: e.inbox ? { at: e.inbox.at, vms: e.inbox.vms } : null,
      gens: e.gens.slice().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0)).map(({ sha: _s, ...g }) => ({ ...g, live: g.live ? { at: g.live.at, vms: g.live.vms, src: g.live.src } : null })) });
  }
  return {
    enabled: s.enabled, settings: s, rev: settingsRev(s), limits: LIMITS, edge: isEdge(),
    loadError: archiveLoadError() ? { readError: !!archiveLoadError().readError } : null,
    indexError: indexError() ? { at: indexError().at } : null,
    ...(scoped ? { scoped: true } : {
      usage: { bytes, gens, maxBytes: s.maxMB * 1_048_576, overCap: _lastPrune?.overCap === true },
      lastTick: _lastTick, lastError: _lastError, lastPrune: _lastPrune, daily: _daily ? { ...(_daily) } : null, lastDaily: _lastDaily,
    }),
    nextDaily: (() => { const sl = dailySlotOf(now, s.dailyTime); return sl == null ? null : sl + 86_400_000; })(),
    vcs,
  };
}

export function startInvArchive() {
  if (_timer || isEdge()) return;
  _timer = setInterval(() => { archiveTick().catch(() => {}); }, TICK_MS);
  _timer.unref?.();
}

export function _resetForTest() { _cfg = null; _ticking = false; _tickN = 0; _lastTick = null; _lastError = null; _lastPrune = null; _daily = null; _lastDaily = null; _dailyBackoff.clear(); _file.resetRetry(); }
export function _setLiveForTest(fn) { _liveOf = fn || null; }
export const _dailyState = () => _daily;
