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
import { inRetryWindow } from '../util/jsonFileRead.js';
import { isMockVcenter } from '../mock/generator.js';
import { unreadVcenterReasons } from '../metrics/unreadVcenters.js';
import { snapshotFrozenByStop } from '../metrics/sampler.js';   // 긴급중단으로 얼어 있는 스냅샷(중단 중 + 푼 뒤 다음 병합 전) — 판정 사본 금지(perf-db.md)
import { isStopped } from '../security/emergencyStop.js';
import { inventoryUnreadReason } from '../vmtrack/diff.js';
import { vcCollectedAtOf } from '../publicapi/time.js';
import { DEFAULTS, LIMITS, INBOX_MAX_AGE_MS, FAIL_CONFIRM_MS, normalizeSettings, vcStateOf, dropOf, dailySlotOf, prunePlan, safeErrText } from './rules.js';
import { index, indexError, saveIndex, vcEntry, storeSlice, copySlice, removeSlice, removeSlices, readInbox, writeInbox, ensureIndex, allGens, nearestDailyWithLive } from './store.js';

const FILE = () => path.join(config.configDir, 'inv-archive.json');   // ⚠ 리터럴 형태 유지(설정 파일 문서 생성기가 읽는다)
const TICK_MS = 60_000;
const PRUNE_EVERY = 60;   // 틱 60번(약 1시간)마다 보존 — 기동 첫 틱에는 하지 않는다
const isEdge = () => !!(config.agent?.centralUrl && config.agent?.centralToken);
const errText = safeErrText;   // 서버 파일 경로를 뺀 문구(화면 · 감사 · 00 읽는법에 경로를 싣지 않는다 — 반증 M7 · L6)
const CLOCK_TOL_MS = 5 * 60_000;
/** 일 세대 실행기 한 회 상한 — 넘으면 남은 vCenter 는 다음 틱이 다시 잡는다(SOAP 호출마다 시한이 있어 매달리지는 않지만 한 회가 하루를 넘기지 않게 · 5축 P3). */
const DAILY_RUN_MAX_MS = 6 * 3_600_000;

/* ── 설정(공용 로더) ─────────────────────────────────────────────────── */
const confirmDefaults = () => { atomicWriteFileSync(FILE(), JSON.stringify({ ...DEFAULTS }, null, 2), { mode: 0o600 }); _cfg = null; _file.saved(); };
// ⚠ 한 줄 유지 — test/audit2633 이 호출 줄에서 label · confirm 을 본다(서비스 점검 '기본값으로 확정' 버튼).
const _file = makeJsonFileLoader(FILE, { label: '인벤토리 보관 설정(오프라인 포함 전체 내보내기 — inv-archive.json) — 확정하면 기본값(켜짐 · 기본 보존 기간)으로 저장됩니다', confirm: confirmDefaults, ownerOnly: true, tag: 'inv-archive' });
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
    // 긴급중단(2인 승인 '수집 정지') — 스냅샷이 중단 전 값으로 얼어 있고 vCenter 상태는 'connected' 그대로다. 그 값을 '정상' 으로 보관하지도,
    //   '끊김' 으로 보고 장애 직전을 굳히지도, 일 세대(로그인)를 시작하지도 않는다. 푼 뒤 다음 병합이 끝나면 다시 돈다(5축 S1 · perf-db.md '긴급중단').
    if (snapshotFrozenByStop(snap)) return note(now, { action: 'emergency-stop', emergencyStop: true });
    const grp = groupOf(snap);
    const why = unreadVcenterReasons(snap);
    const f = { unreadWhy: (vc) => why.get(String(vc.id)) || null, unreadReason: inventoryUnreadReason, collectedAt: (vc) => vcCollectedAtOf(vc, snap) };
    let wrote = 0; let fail = 0; let drop = 0; const dailyDue = [];
    const slot = dailySlotOf(now, s.dailyTime);
    const seen = new Set();
    for (const vc of snap.vcenters) {
      if (!vc || vc.id == null) continue;
      const id = String(vc.id);
      seen.add(id);   // 보관하지 않는 vCenter(실데이터 포탈의 목)도 등록돼 있다 — '등록 해제' 로 보지 않는다(5축)
      if (!archivable(vc, snap)) continue;
      const g = grp.of(id);
      const st = vcStateOf(vc, g.vms.length, f);
      if (st.state === 'skip') {
        // 등록 해제됐다가 '비활성' 으로 다시 등록 — 등록돼 있으니 '등록 해제' 표지를 거둔다(반증 2회차 2-9 — 범위 계정에 보관본이 숨었다)
        const ex = index()?.vcs[id];
        if (ex?.state === 'removed') { ex.state = 'down'; ex.removedAt = null; }
        continue;
      }
      const e = vcEntry(id, vc.name || id);
      if (!e) return note(now, { action: 'index-unreadable' });
      const latest = e.gens.find((x) => x.kind === 'latest') || null;
      try {
        if (st.state === 'fresh') {
          if (e.state !== 'fresh') e.freshAt = now;   // 정상이 된 시각(바뀔 때만 — 틱마다 색인을 고치지 않게 · 5축 P1)
          e.state = 'fresh'; e.downAt = null; e.removedAt = null; delete e.failDue;
          const cur = { vms: g.vms.length, hosts: g.hosts.length };
          // 시계가 튄 흔적(보관 시각이 지금보다 미래)은 '방금 썼다' 로 보지 않는다(반증 L1 — 1년 앞 틱 한 번 뒤 보관이 조용히 멈췄다)
          const latestAt = latest && (latest.savedAt || 0) <= now + CLOCK_TOL_MS ? (latest.savedAt || 0) : -Infinity;
          if (!latest || now - latestAt >= s.latestIntervalMin * 60_000) {
            const d = latest ? dropOf(latest, cur, s.dropPct) : null;
            if (d) {
              // 급변 직전 — 앞 최근본을 굳힌다(최근본은 이미 스스로 완결 — 칸 함께). 굳히지 못해도 최근본은 쓴다(반증 L2).
              try { await copySlice(id, latest, 'drop', { now, drop: d, liveFrom: latest.live ? null : nearestDailyWithLive(id, latest.at) }); drop += 1; }
              catch (err) { _lastError = { at: now, message: `${vc.name || id}: 급변 직전을 굳히지 못함 — ${errText(err)}` }; }
              console.warn(`[inv-archive] ${vc.name || id}: VM ${d.vmsFrom}→${d.vmsTo} · 호스트 ${d.hostsFrom}→${d.hostsTo} — 급변 직전 세대를 굳혔습니다`);
            }
            // 최근본도 쓸 때 스스로 완결 — 그 데이터 시각 이전의 가장 새 일 세대 칸을 붙인다(읽을 때 빌리지 않는다 · 반증 2회차 2-2)
            await storeSlice({ vcId: id, name: vc.name || id, kind: 'latest', at: st.at, src: srcOf(vc), slice: { vcenter: vc, ...g }, liveFrom: nearestDailyWithLive(id, st.at), now });
            wrote += 1;
          }
          const done = (e.dailySlotDone ?? -Infinity) <= now + CLOCK_TOL_MS ? (e.dailySlotDone ?? -Infinity) : -Infinity;
          const back = _dailyBackoff.get(id);
          // 처음 보관하는 vCenter 는 dailySlotDone 이 없어 첫 틱에 일 세대를 띄운다(슬롯을 기다리지 않는다). 그 전에 쓴 첫 최근본은 칸이 없을 수 있다 —
          //   장애 직전 · 화면 기본은 데이터 시각이 가장 새 보관본(그 뒤의 일 세대 — 칸 있음)을 쓴다(반증 3회차 N8).
          if (slot != null && !(done >= slot) && !(back && back.until > now)) dailyDue.push(id);
        } else {
          // 등록 해제됐다가 다시 등록된 vCenter(끊긴 채) — '등록 해제' 표지를 거둔다(반증 M5)
          if (e.state === 'removed') { e.state = 'down'; e.removedAt = null; }
          // 끊김의 시작(정상 → 끊김 · 재시작 뒤 처음 본 끊김) — 장애 직전은 끊김이 FAIL_CONFIRM_MS 넘게 이어지면 굳힌다(깜빡임 · 한 번의 시한 초과는 굳히지 않는다 ·
          //   반증 2회차 2-1: 예전 '6시간 억제' 는 깜빡임 뒤의 진짜 장애를 가렸다). 표지(failDue)는 색인에 남아 재시작을 넘는다.
          if (e.state === 'fresh' || (e.state == null && e.gens.length)) { e.state = 'down'; e.downAt = now; e.failDue = true; }
          else if (e.state == null) { e.state = 'down'; e.downAt = now; }
          // 시계가 튄 흔적(끊긴 시각이 지금보다 미래)은 지금으로 바로잡아 저장한다 — 그대로 두면 확정이 무기한 미뤄졌다(반증 3회차 N2)
          if (e.downAt != null && e.downAt > now + CLOCK_TOL_MS) e.downAt = now;
          // 서빙 중인 마지막 정상 값(lastGood · 엣지 이월)이 최근본보다 새것이면 **지금** 최근본으로 디스크에 굳힌다 — 확정(FAIL_CONFIRM_MS)을 기다리는 동안
          //   재시작 · 비활성 · 긴급중단이 끼면 메모리의 lastGood 을 잃고 더 옛 최근본으로 굳었다(반증 3회차 N1). 최근본은 '가장 최근의 정상 값' 이라 뜻이 같다.
          //   끊긴 동안 새 값은 없으므로(같은 st.at) 한 끊김에 한 번 쓴다 · 빈 목록은 'old' 가 아니라 'none' 이라 여기 오지 않는다. 덮기 전에 급감이면 급변 직전부터(5축 F5).
          //   쓰기 하한(반증 4회차 4-1): **이 갈래가** 최근본을 쓴 지 FAIL_CONFIRM_MS 안이면 다시 쓰지 않는다 — 깜빡이는 vCenter 가 깜빡일 때마다 한 벌을 통째로 다시 썼다.
          //   기준은 '끊김 갈래의 직전 쓰기'(e.oldWriteAt)다 — '아무 최근본 쓰기' 로 재면 정상 틱 직후(10분 안)의 첫 끊김이 lastGood 을 굳히지 못했다(반증 5회차 5-1).
          //   정상 기간 뒤의 첫 끊김은 늘 쓰고, 잇따른 깜빡임만 10분에 한 번으로 묶인다.
          //   시계가 뒤로 가면(지금 < 직전 쓰기) 하한을 풀고 쓴다 — 공용 판정 inRetryWindow(시각이 창 앞이면 지난 것으로 · leftover128 A0)
          const oldW = e.oldWriteAt;
          const throttled = oldW != null && inRetryWindow(now, oldW + FAIL_CONFIRM_MS, FAIL_CONFIRM_MS);
          if (st.state === 'old' && st.at != null && (!latest || st.at > (latest.at ?? -Infinity)) && !throttled) {
            const d = latest ? dropOf(latest, { vms: g.vms.length, hosts: g.hosts.length }, s.dropPct) : null;
            if (d && !e.gens.some((x) => x.kind === 'drop' && x.at === latest.at)) {
              try { await copySlice(id, latest, 'drop', { now, drop: d, liveFrom: latest.live ? null : nearestDailyWithLive(id, latest.at) }); drop += 1; }
              catch (err) { _lastError = { at: now, message: `${vc.name || id}: 급변 직전을 굳히지 못함 — ${errText(err)}` }; }
              console.warn(`[inv-archive] ${vc.name || id}: 끊기기 직전 VM ${d.vmsFrom}→${d.vmsTo} · 호스트 ${d.hostsFrom}→${d.hostsTo} — 급변 직전 세대를 굳혔습니다`);
            }
            await storeSlice({ vcId: id, name: vc.name || id, kind: 'latest', at: st.at, src: srcOf(vc), slice: { vcenter: vc, ...g }, liveFrom: nearestDailyWithLive(id, st.at), now });
            e.oldWriteAt = now;
            wrote += 1;
          }
          const downAt = e.downAt ?? now;
          if (e.failDue && now - downAt >= FAIL_CONFIRM_MS) {
            delete e.failDue;   // 이 끊김에서는 한 번 — 실패해도 매 틱 다시 하지 않는다(손상된 최근본이 매분 같은 오류를 내지 않게 · 반증 2회차 추정)
            const r = await settleFail(id, vc, e, st, g, s, now);
            fail += r.fail; drop += r.drop;
          }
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
    await saveIndex();   // 바뀐 것이 없으면 쓰지 않는다(5축 P1)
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

/**
 * 장애 직전을 굳힌다(끊김이 FAIL_CONFIRM_MS 넘게 이어진 뒤 한 번). 던지지 않는다 — 실패는 _lastError.
 *   후보: 보관본 가운데 데이터 시각이 가장 새 것(최근본 · 일 세대 — 일 세대가 최근본보다 새것일 수 있다)과 지금 서빙 중인 마지막 값(lastGood · 엣지 이월)
 *   가운데 새 쪽. 같은(또는 더 새) 데이터 시각의 장애 직전이 이미 있으면 굳히지 않는다(같은 값을 두 번 — 반증 M1).
 *   서빙 중인 값이 보관본보다 급감했으면(끊기기 직전 삭제 — 5축 F5) 줄기 전 보관본을 먼저 급변 직전으로 굳힌다.
 * @returns {Promise<{ fail:number, drop:number }>}
 */
async function settleFail(id, vc, e, st, g, s, now) {
  const out = { fail: 0, drop: 0 };
  const byAt = (a, b) => (b.at ?? -Infinity) - (a.at ?? -Infinity);
  const base = e.gens.filter((x) => x.kind === 'latest' || x.kind === 'daily').sort(byAt)[0] || null;
  const cand = st.state === 'old' && st.at != null && (!base || st.at > (base.at ?? -Infinity)) ? 'slice' : base ? 'copy' : null;
  if (!cand) return out;
  const candAt = cand === 'slice' ? st.at : base.at ?? null;
  if (candAt != null && e.gens.some((x) => x.kind === 'fail' && (x.at ?? -Infinity) >= candAt)) return out;
  try {
    if (cand === 'slice' && base && !e.gens.some((x) => x.kind === 'drop' && x.at === base.at)) {
      const d = dropOf(base, { vms: g.vms.length, hosts: g.hosts.length }, s.dropPct);
      if (d) {
        try { await copySlice(id, base, 'drop', { now, drop: d, liveFrom: base.live ? null : nearestDailyWithLive(id, base.at) }); out.drop += 1; }
        catch (err) { _lastError = { at: now, message: `${vc.name || id}: 급변 직전을 굳히지 못함 — ${errText(err)}` }; }
        console.warn(`[inv-archive] ${vc.name || id}: 끊기기 직전 VM ${d.vmsFrom}→${d.vmsTo} · 호스트 ${d.hostsFrom}→${d.hostsTo} — 급변 직전 세대를 굳혔습니다`);
      }
    }
    if (cand === 'slice') await storeSlice({ vcId: id, name: vc.name || id, kind: 'fail', at: st.at, src: srcOf(vc), slice: { vcenter: vc, ...g }, liveFrom: nearestDailyWithLive(id, st.at), now });
    else await copySlice(id, base, 'fail', { now, liveFrom: base.live ? null : nearestDailyWithLive(id, base.at) });
    out.fail += 1;
  } catch (err) {
    _lastError = { at: now, message: `${vc.name || id}: 장애 직전을 굳히지 못함 — ${errText(err)}` };
    console.warn(`[inv-archive] ${vc.name || id} 장애 직전 실패: ${errText(err)}`);
  }
  return out;
}

/** 보존(색인 기준) — 지운 세대 수 · 크기. 읽기 오류 중에는 하지 않는다. */
export async function pruneNow(now = Date.now(), s = loadArchiveSettings()) {
  if (!index()) return null;
  const plan = prunePlan(allGens(), now, s);
  let removed = 0;
  // 한 번에 — 색인 저장 한 번 · 그 뒤 파일 삭제(지울 때마다 저장하지 않는다 · 5축 P1)
  try { removed = await removeSlices(plan.remove); } catch (e) { console.warn(`[inv-archive] 세대 정리 실패: ${errText(e)}`); }
  _lastPrune = { at: now, removed, totalBytes: plan.totalBytes, keptBytes: plan.keptBytes, overCap: plan.overCap };
  if (plan.overCap) console.warn(`[inv-archive] 보관 크기가 상한(${s.maxMB}MB)을 넘습니다 — 장애 직전 · 급변 직전 세대와 vCenter 마다 마지막 한 벌은 지우지 않습니다(설정에서 상한 · 보존을 조정하세요).`);
  return _lastPrune;
}

/* ── 일 세대(vCenter 마다 실시간 칸 한 번) ─────────────────────────────── */
let _liveOf = null;   // 시험 전용 — 실시간 조회 대체
let _dailyP = null;   // 도는 일 세대 실행기(시험이 끝을 기다린다 — 시험 사이에 겹치지 않게 · 5축 T4)
function startDaily(slot, ids, s) {
  _daily = { slot, startedAt: Date.now(), done: 0, total: ids.length, current: null };
  _dailyP = runDaily(slot, ids, s).catch((e) => { _lastError = { at: Date.now(), message: `일 세대: ${errText(e)}` }; }).finally(() => { _daily = null; _dailyP = null; });
}
/** 일 세대 실행(차례로 — 실시간 조회는 vCenter 에 로그인하므로 한 번에 하나). 끝나면 결과를 남긴다. */
export async function runDaily(slot, ids, s = loadArchiveSettings()) {
  let wrote = 0; let live = 0; let failed = 0; let lost = 0; let stopped = false; let cut = false;
  // 15분 → 30분 → … 6시간(그동안 다시 조회 · 로그인하지 않는다 — 반증 M9)
  const backoff = (vid) => { const n = (_dailyBackoff.get(vid)?.n || 0) + 1; _dailyBackoff.set(vid, { n, until: Date.now() + Math.min(6 * 3_600_000, 15 * 60_000 * 2 ** (n - 1)) }); };
  const started = Date.now();
  for (const id of ids) {
    // 긴급중단 — 로그인(실시간 조회)도, 얼어 있는 값의 일 세대도 만들지 않는다. 이 슬롯은 끝내지 않은 채로 둔다(푼 뒤 다음 틱이 다시 잡는다 · 5축 S1).
    let frozen = false;
    try { frozen = isStopped() || snapshotFrozenByStop(store.get()); } catch { frozen = true; }   // 판정이 던지면 멈춘 쪽(로그인하지 않는다)
    if (frozen) { stopped = true; break; }
    if (Date.now() - started > DAILY_RUN_MAX_MS) { cut = true; break; }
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
      if (st2.state !== 'fresh') {
        // 조회하는 사이 끊겼다 — 쓰지 않는다(반증 M2). 물러남을 건다: 다음 틱이 곧바로 다시 로그인 · 전 VM 조회를 하지 않게(반증 2회차 2-7) · 화면에 센다
        lost += 1; backoff(id);
        if (_daily) _daily.done += 1; continue;
      }
      if (isStopped()) { stopped = true; break; }   // 조회하는 사이 긴급중단이 걸렸다 — 그 값을 굳히지 않는다
      await storeSlice({ vcId: id, name: vc2.name || id, kind: 'daily', at: st2.at, src: srcOf(vc2), slice: { vcenter: vc2, ...g2 }, live: liveIn, liveWhy: liveIn ? '' : liveWhy });
      e.dailySlotDone = slot; await saveIndex();
      _dailyBackoff.delete(id);
      wrote += 1; if (liveIn) live += 1;
    } catch (err) {
      failed += 1;
      backoff(id);
      _lastError = { at: Date.now(), message: `일 세대 ${vc.name || id}: ${errText(err)}` };
      console.warn(`[inv-archive] 일 세대 ${vc.name || id} 실패: ${errText(err)}`);
    }
    if (_daily) _daily.done += 1;
  }
  _lastDaily = { slot, at: Date.now(), wrote, live, failed, ...(lost ? { lost } : {}), ...(stopped ? { emergencyStop: true } : {}), ...(cut ? { cut: true } : {}) };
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
      // 세대는 스스로 완결 — 실시간 칸은 그 세대가 지닌 것뿐(copied = 굳힐 때 앞선 일 세대에서 붙인 칸). 화면은 판정 없이 이것을 그린다(5축 T5).
      gens: e.gens.slice().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0)).map(({ sha: _s, ...g }) => ({ ...g, live: g.live ? { at: g.live.at, vms: g.live.vms, src: g.live.src, ...(g.live.copied ? { copied: true } : {}) } : null })) });
  }
  return {
    enabled: s.enabled, settings: s, rev: settingsRev(s), limits: LIMITS, edge: isEdge(), emergencyStop: _lastTick?.action === 'emergency-stop',
    failConfirmMin: Math.round(FAIL_CONFIRM_MS / 60_000),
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

/**
 * 서비스 점검 · 엣지 로그 행(edgelog/spec.js 'collect.invArchive' — health/services.js pollerCheck 모양). 주소 · 오류 원문 없음(경로는 이미 뺐다).
 *   꺼짐 · 엣지 → enabled:false · 긴급중단 → emergencyStop · 보관 크기 상한 넘음 · 색인 · 설정 못 읽음 → warn.
 */
export function invArchiveStatus() {
  const s = loadArchiveSettings();
  const warns = [];
  if (archiveLoadError()) warns.push('보관 설정 파일을 읽지 못했습니다');
  if (indexError()) warns.push(`보관 색인을 읽지 못했습니다(${indexError().code}) — 쓰지도 내보내지도 않습니다`);
  if (_lastPrune?.overCap) warns.push('보관 크기가 상한을 넘었습니다(장애 직전 · 급변 직전 · 마지막 한 벌은 지우지 않습니다 — 설정에서 상한 · 보존 조정)');
  if (_lastTick?.action === 'error' || (_lastError && _lastTick && _lastError.at >= _lastTick.at)) warns.push(`마지막 오류: ${String(_lastError?.message || _lastTick?.error || '').slice(0, 120)}`);
  // 일 세대 실패는 다음 일 세대까지 남긴다(틱 오류처럼 다음 틱이 지우지 않게 — 하루 한 번 도는 일이라 1분 깜빡임으로 지나가면 안 보인다)
  if (_lastDaily?.failed) warns.push(`마지막 일 세대 — ${_lastDaily.failed}곳 실패(물러났다가 다시 시도 · 화면의 마지막 오류 참고)`);
  return {
    enabled: !isEdge() && s.enabled !== false, intervalMs: TICK_MS,
    lastRun: _lastTick ? { at: _lastTick.at, action: _lastTick.action, ...(_lastTick.emergencyStop ? { emergencyStop: true } : {}) } : null,
    running: !!_daily, ...(warns.length ? { warn: true, warnText: warns.join(' · ') } : {}),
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
export async function _awaitDailyForTest() { if (_dailyP) await _dailyP; }
