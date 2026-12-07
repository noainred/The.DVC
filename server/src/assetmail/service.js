/**
 * assetmail/service.js — 인프라 자산 주간 메일의 설정 · 상태 · 예약 틱 · 발송(파일 · 타이머 · SMTP 가 있는 쪽). 규칙은 rules.js(순수),
 * 엑셀은 build.js, 본문은 mailHtml.js.
 *
 * ── 지키는 것(스토리지 사용량 메일 storage/usageMail.js · 아이실론 종합 메일과 같은 틀) ─────────────────────────────
 *  · **중앙만 보낸다** — 엣지는 틱을 돌지 않는다(메일 주소를 엣지에 퍼뜨리지 않는다).
 *  · 회차는 한 번만 — 처리한 회차(lastSlot)를 **만들기 전에** 상태 파일에 남긴다(보내는 중 재시작해도 두 번 보내지 않는다).
 *    도는 동안은 진행 표지(running — 보낸 통 수)를 상태 파일에 남기고, 재시작 뒤 처음 읽을 때 그 표지를 '중단(재시작)' 기록으로 바꾼다(반증 2회차 N12).
 *    놓친 회차는 몰아서 보내지 않는다(놓침으로 기록). 다른 회차 · 내려받기가 도는 동안 온 예약 회차는 끝난 뒤 보낸다(반증 2회차 N9) —
 *    **별도 '미룬 회차' 상태를 두지 않는다**(반증 3 · 4회차: 그 상태가 일정 변경 · 재시작 · 첫 수집 · 다음 회차와 엇갈려 회차마다 새 결함을 냈다 — 구조 재설계).
 *    근거는 **바쁜 동안 틱이 실제로 본 것 하나**(반증 5회차 재설계): 틱이 바빠서 '보낼 차례(send)' 회차를 못 보냈으면 그 회차를 막힌 회차(blocked —
 *    회차 · 본 시각 · 본 프로세스의 기동 시각)로 진행 표지 파일에 남기고, 끝난 뒤 그 회차만 판정한다(blockedDecision): 같은 프로세스 · 12시간 안 = 늦게 보냄 ·
 *    다른 프로세스(재시작) = 'busy-restart' · 12시간 넘음 · 다음 회차가 먼저 옴 = 'busy-late' · 그 사이 일정을 바꾸거나 끔 = 'schedule-changed'.
 *    바쁜 구간 시각을 겹쳐 보던 4회차 방식은 상태 파일 오류 · 1초 내려받기 · 재시작 뒤 긴 정지를 '바빴다' 로 잘못 읽었다(5회차 F1 · F3 · F4).
 *  · 설정 파일(asset-mail.json)은 공용 로더(util/jsonFileLoad.js — 읽기 오류는 원본을 두고 다시 읽음 · 손상은 보존본 · 서비스 점검 등재)로 읽는다.
 *    로드 오류 중에는 조회 503 · 저장 409 · 발송 건너뜀. 저장은 화면이 연 판의 표지(rev)와 지금 판이 같을 때만(반증 2회차 N1 — 잠깐 못 읽은 동안 연 화면이
 *    기본값 위에서 저장해 담당자 목록을 지웠다).
 *  · 법인(DataCenter) 등록부를 못 읽으면 보내지 않는다(반증 2회차 N2 — 'DataCenter 지정 없음' 구조로 나가고 법인 담당자가 조용히 빠졌다).
 *  · 기록(상태 파일 · 화면)에는 주소를 남기지 않는다 — 개수만. 주소는 설정 조회(관리자 · 전체 범위)에만 있다.
 *  · 한 회차는 메일이 많다(법인 × 판본 × 조각 + 요약). 공용 메일의 시간당 한도를 넘으면 공용 서비스가 건너뛰므로, 보내기 전에 한도 여유를 보고
 *    **기다렸다 보낸다**(자동 발송 대기열 · RATE_RESERVE 통은 알림 몫 · 최대 RATE_WAIT_MAX_MS). 한도로 건너뛴 메일(code 'rate-limit')은 다시 기다렸다 보낸다 —
 *    '메일 꺼짐' 으로 회차를 멈추지 않는다(반증 2회차 N8). 그래도 자리가 안 나면 그 메일은 'rate-limit' 으로 기록한다(조용히 버리지 않는다).
 *  · 법인 하나가 실패해도(파일 · 묶기 · 보내기) 다른 법인은 보낸다(반증 2회차 N10).
 */
import path from 'node:path';
import { createHash } from 'node:crypto';
import { config } from '../config.js';
import { store } from '../store.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeJsonFileLoader, makeJsonFileReader } from '../util/jsonFileLoad.js';
import { registerStateFile } from '../util/stateFiles.js';
import { zipManyAsync } from '../util/zip.js';
import { fileStamp } from '../util/dayKey.js';
import { sendPortalMail, mailStatus } from '../mail/service.js';
import { load as loadMailCfg } from '../mail/settings.js';
import { listDatacenters, getDatacenterAssign, datacentersLoadError } from '../datacenter/store.js';
import { planDigestTick, nextDigestSlots, slotLabel, DIGEST_GRACE_MS } from '../isidu/digestRules.js';
import { settingsOf, normalizeSettings, planDeliveries, plannedMailCount, packParts, zipNameOf, scheduleOf, corpsOf, MAIL_KIND, HISTORY_MAX, PART_MAX_BYTES, EDITIONS } from './rules.js';
import { corpContext, buildCorpFiles, noteText, countsOf } from './build.js';
import { renderCorpMail, renderSummaryMail } from './mailHtml.js';

registerStateFile('asset-mail-state.json');
registerStateFile('asset-mail-run-state.json');
const FILE = () => path.join(config.configDir, 'asset-mail.json');               // ⚠ 리터럴 형태 유지 — scripts/config-doc.mjs 가 이 모양으로 찾는다
const STATE_FILE = () => path.join(config.configDir, 'asset-mail-state.json');   // ⚠ 리터럴 형태 유지
// 진행 표지 · 미룬 회차(작은 파일 — 메일마다 쓴다). 상태 파일(지난 발송 표식 — 전 VM id → 이름, 운영 규모 약 0.5MB)을 메일마다 다시 쓰지 않게 따로 둔다(반증 3회차 D8).
const RUN_FILE = () => path.join(config.configDir, 'asset-mail-run-state.json');       // ⚠ 리터럴 형태 유지
let BOOT_AT = Date.now();
/** 막힌 회차(바쁜 동안 온 회차)를 늦게라도 보내는 상한 — 이보다 늦으면 'busy-late' 놓침(몰아서 보내지 않는다는 원칙의 상한 · 반증 5회차 F5). */
export const LATE_BUSY_MAX_MS = 12 * 3600_000;
export const TICK_MS = 30_000;
export const RATE_RESERVE = 10;
export const RATE_WAIT_MAX_MS = 75 * 60_000;
const RATE_POLL_MS = 30_000;
const ZIP_MIME = 'application/zip';

const isEdge = () => !!(config.agent?.centralUrl && config.agent?.centralToken);
const errText = (e) => noteText(e);
const MISSED_TEXT = {
  down: '포탈이 꺼져 있던 동안의 회차라 보내지 않았습니다(몰아서 보내지 않습니다).',
  late: '정한 시각보다 30분 넘게 늦게 확인해 보내지 않았습니다(몰아서 보내지 않습니다).',
  'busy-restart': '다른 회차 · 내려받기가 돌던 중 포탈이 재시작돼 이 회차를 보내지 못했습니다(몰아서 보내지 않습니다).',
  initial: '포탈이 막 시작해 첫 수집이 끝나기를 기다리다 30분 유예를 넘겨 보내지 않았습니다(빈 목록을 보내지 않습니다 · 몰아서 보내지 않습니다).',
  'busy-late': '다른 회차(지금 보내기 · 내려받기)가 도는 동안 온 회차인데, 12시간 넘게 끝나지 않았거나 그 사이 다음 회차가 와서 보내지 않았습니다(몰아서 보내지 않습니다).',
  'schedule-changed': '다른 회차가 도는 동안 온 회차인데, 끝나기 전에 일정을 바꾸거나 꺼서 보내지 않았습니다.',
  clock: '서버 시계가 뒤로 가 처리 기록을 지금으로 다시 잡았습니다.',
};

/* ── 설정(공용 로더) ─────────────────────────────────────────────────── */
const confirmDefaults = () => { atomicWriteFileSync(FILE(), JSON.stringify(settingsOf(null), null, 2), { mode: 0o600 }); _cfg = null; _file.saved(); };
// ⚠ 한 줄 유지 — test/audit2633 이 호출 줄에서 label · confirm 을 본다(서비스 점검 '기본값으로 확정' 버튼).
const _file = makeJsonFileLoader(FILE, { label: '인프라 자산 주간 메일 설정(일정 · 담당자 — asset-mail.json) — 확정하면 기본값(꺼짐 · 담당자 없음)으로 저장됩니다', confirm: confirmDefaults, ownerOnly: true, tag: 'asset-mail' });
let _cfg = null;
/** 지금 설정. 읽기 오류 동안은 기본값을 돌려주되 기억하지 않는다(간격 뒤 다시 읽는다) — 호출부는 assetMailLoadError() 로 먼저 거른다. */
export function loadAssetMailSettings() {
  if (_cfg && !_file.recheckDue()) return _cfg;
  const r = _file.load();
  if (r.kind === 'read-error') return settingsOf(null);
  _cfg = settingsOf(r.kind === 'ok' ? r.value : null);
  return _cfg;
}
/** 설정 파일 로드 오류 표지({ reason, at, readError }) 또는 null. */
export function assetMailLoadError() { loadAssetMailSettings(); return _file.marker(); }
/** 저장 거절(409 settings-unreadable) 또는 null. */
export function assetMailSaveRefusal() { loadAssetMailSettings(); return _file.refusal('인프라 자산 주간 메일 설정'); }
/** 설정 판의 표지 — 화면이 연 판과 저장 직전의 판이 같은지 본다(반증 2회차 N1). */
export function settingsRev(s) { return createHash('sha256').update(JSON.stringify(s ?? null)).digest('hex').slice(0, 16); }

/** 법인 등록부(DataCenter) 로드 오류 표지 또는 null. */
export function corpRegistryError() { try { return datacentersLoadError(); } catch (e) { return { reason: errText(e), readError: true }; } }
/** 지금 있는 법인(DataCenter 마다 + DataCenter 지정 없는 vCenter 마다 — rules.corpsOf). 등록부를 못 읽었으면 error(법인 목록을 지어내지 않는다). */
export function corpState(snap = store.get()) {
  const error = corpRegistryError();
  if (error) return { corps: [], assign: {}, error };
  let dcs = []; let assign = {};
  try { dcs = listDatacenters() || []; assign = getDatacenterAssign() || {}; } catch (e) { return { corps: [], assign: {}, error: { reason: errText(e), readError: true } }; }
  return { corps: corpsOf(snap?.vcenters || [], dcs, assign), assign, error: null };
}
/** 법인 목록만(등록부 오류면 빈 목록 — 쓰는 쪽은 corpState().error 를 먼저 본다). */
export function corpList(snap = store.get()) { return corpState(snap).corps; }

/** 저장(관리자). rev = 화면이 연 판의 표지. @returns {{ok:true, settings, rev}|{ok:false, status, error, code?, field?}} */
export function saveAssetMailSettings(input, now = Date.now(), { rev = undefined } = {}) {
  const refusal = assetMailSaveRefusal();
  if (refusal) return { ok: false, status: 409, code: refusal.code, error: refusal.reason };
  const cur = loadAssetMailSettings();
  // 판 표지는 늘 본다(없으면 거절) — 라우트가 아닌 호출부도 '연 판' 위에서만 쓴다(반증 2회차 N1 재현은 서비스 함수를 직접 불렀다).
  if (typeof rev !== 'string' || rev !== settingsRev(cur)) {
    return { ok: false, status: 409, code: 'settings-changed', error: '화면을 연 뒤 설정이 바뀌었습니다(다른 관리자가 저장했거나 파일을 다시 읽었습니다) — 새로 불러온 뒤 다시 저장하세요.' };
  }
  const cs = corpState();
  if (cs.error) return { ok: false, status: 503, code: 'registryUnreadable', error: '법인(DataCenter) 등록부를 읽지 못해 담당자의 법인을 확인할 수 없습니다 — 저장하지 않았습니다.' };
  const r = normalizeSettings(input, cur, now, { knownCorpIds: new Set(cs.corps.map((c) => c.id)) });
  if (r.error) return { ok: false, status: 400, error: r.error, field: r.field };
  atomicWriteFileSync(FILE(), JSON.stringify(r.settings, null, 2), { mode: 0o600 });
  _cfg = r.settings; _file.saved();
  return { ok: true, settings: r.settings, rev: settingsRev(r.settings) };
}

/* ── 상태(회차 · 기록 · 지난 발송 표식 · 진행 표지) ─────────────────────── */
const _stateReader = makeJsonFileReader(STATE_FILE, { tag: 'asset-mail' });
const _runReader = makeJsonFileReader(RUN_FILE, { tag: 'asset-mail' });
let _state = null;
let _stateErr = null;   // 상태 · 진행 표지 파일 읽기 오류(원본은 그대로) — 그동안 쓰지도 보내지도 않는다(덮어쓰면 처리한 회차 · 기록을 잃는다)
const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
function freshState() { return { lastSlot: null, lastSentAt: null, history: [], marks: {}, counts: {}, running: null, blocked: null }; }
/** 막힌 회차 표지(진행 표지 파일) — 모양이 틀리면 없는 것으로(지어내지 않는다). */
const BLOCKED_BY = Object.freeze({ download: '압축 파일 내려받기', manual: '지금 보내기', run: '다른 회차' });
function blockedOf(v) {
  if (!v || typeof v !== 'object') return null;
  const slot = num(v.slot); const at = num(v.at); const boot = num(v.boot);
  const by = Object.hasOwn(BLOCKED_BY, v.by) ? v.by : 'run';
  return slot != null && at != null && boot != null ? { slot, at, boot, by } : null;
}
function state() {
  if (_state && !_stateErr) return _state;
  const r = _stateReader.read();
  const rr = _runReader.read();
  if (r.kind === 'read-error' || rr.kind === 'read-error') { _stateErr = { at: Date.now(), reason: errText((r.kind === 'read-error' ? r : rr).error) }; return _state || freshState(); }
  _stateErr = null;
  const raw = r.kind === 'ok' ? r.value : {};
  const run = rr.kind === 'ok' ? rr.value : {};
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  _state = { lastSlot: num(raw.lastSlot), lastSentAt: num(raw.lastSentAt),
    history: (Array.isArray(raw.history) ? raw.history : []).filter((h) => h && typeof h === 'object').slice(0, HISTORY_MAX),
    marks: obj(raw.marks), counts: obj(raw.counts),
    running: run.running && typeof run.running === 'object' ? run.running : null, blocked: blockedOf(run.blocked) };
  // 반증 2회차 N12: 진행 표지가 남아 있다 = 이 프로세스가 시작하기 전에 회차가 돌다 끊겼다(재시작 · 종료). 기록으로 바꾼다.
  if (_state.running && !_run) {
    const rn = _state.running;
    const sent = Number(rn.sent) || 0;
    const startedAt = num(rn.startedAt);
    // 진행 표지 파일 쓰기만 실패해 같은 표지가 다시 읽혀도 기록은 한 번(반증 4회차 추정)
    if (!_state.history.some((h) => h.code === 'restart' && startedAt != null && h.startedAt === startedAt)) {
      _state.history.unshift({ at: Date.now(), slot: num(rn.slot), kind: rn.kind === 'manual' ? 'manual' : 'schedule', ...(rn.by ? { by: String(rn.by).slice(0, 64) } : {}),
        state: 'aborted', code: 'restart', mails: sent, corps: num(rn.corps), ...(startedAt != null ? { startedAt } : {}),
        reason: `포탈이 회차 도중 재시작(또는 종료)돼 끊겼습니다 — 그때까지 ${sent}통을 보냈습니다. 나머지는 다음 회차에 보냅니다(이 회차를 다시 보내지 않습니다).` });
    }
    _state.history.length = Math.min(_state.history.length, HISTORY_MAX);
    if (sent > 0) _state.lastSentAt = num(rn.lastSentAt) ?? _state.lastSentAt;
    _state.running = null;
    saveState(); saveRun();
  }
  return _state;
}
function saveState() {
  if (_stateErr) { console.warn('[asset-mail] 상태 파일을 읽지 못한 상태라 쓰지 않았습니다(원본 보호 — 읽히면 다시 씁니다).'); return; }
  const { running: _r, blocked: _b, ...st } = state();
  try { atomicWriteFileSync(STATE_FILE(), JSON.stringify(st), { mode: 0o600 }); _stateReader.reset(); }
  catch (e) { console.warn(`[asset-mail] 상태 파일을 저장하지 못했습니다(메모리로 계속 — 재시작하면 같은 회차를 한 번 더 볼 수 있습니다): ${e.message}`); }
}
/** 진행 표지 · 막힌 회차(작은 파일). 쓰기 실패는 회차를 멈추지 않는다(재시작 기록 · 막힌 회차의 사유만 잃는다 — 콘솔에 남긴다). */
function saveRun() {
  if (_stateErr) return;
  const st = state();
  try { atomicWriteFileSync(RUN_FILE(), JSON.stringify({ running: st.running || null, blocked: st.blocked || null }), { mode: 0o600 }); _runReader.reset(); }
  catch (e) { console.warn(`[asset-mail] 진행 표지 파일을 쓰지 못했습니다(재시작하면 '중단' 기록을 잃을 수 있습니다): ${e.message}`); }
}
function record(entry) {
  const st = state();
  const e = { at: Date.now(), ...entry };
  if (e.reason) e.reason = String(e.reason).slice(0, 400);
  st.history.unshift(e);
  st.history.length = Math.min(st.history.length, HISTORY_MAX);
  saveState();
  return e;
}

/* ── 한도를 지키며 보내기 ──────────────────────────────────────────── */
const defaultSleep = (ms, signal) => new Promise((r) => {
  const t = setTimeout(done, ms); t.unref?.();
  function done() { clearTimeout(t); signal?.removeEventListener?.('abort', done); r(); }
  signal?.addEventListener?.('abort', done, { once: true });
});
let _sleep = defaultSleep;
/**
 * 시간당 한도에 자리가 날 때까지 기다린다. 자리가 나면 true, 시한을 넘기거나 멈추면 false. 한도 0(제한 없음)이면 바로 true.
 *   자리 = 최근 1시간 시도 + 줄 선 자동 발송(autoQueued — 알림 폭주) < 한도 − 예비분(자동만 · 반증 2회차 N8).
 */
export async function waitForMailSlot({ manual = false, maxMs = RATE_WAIT_MAX_MS, now = () => Date.now(), status = mailStatus, signal = null } = {}) {
  const start = now();
  for (;;) {
    if (signal?.aborted) { if (_run) _run.waiting = null; return false; }
    let st = null;
    try { st = status(); } catch { return true; }
    const lim = Number(st?.rateLimitPerHour);
    if (!Number.isFinite(lim) || lim <= 0) return true;
    const reserve = manual ? 0 : Math.min(RATE_RESERVE, Math.floor(lim / 3));
    const used = (Number(st.attemptsLastHour) || 0) + (Number(st.autoQueued) || 0);
    if (used < lim - reserve) { if (_run) _run.waiting = null; return true; }
    if (now() - start >= maxMs) { if (_run) _run.waiting = null; return false; }
    if (_run) _run.waiting = { since: start, limit: lim };
    await _sleep(RATE_POLL_MS, signal);
  }
}
/**
 * 메일 한 통 — 자리를 기다렸다 보내고, 한도로 건너뛰면(code 'rate-limit') 다시 기다렸다 보낸다(시한 RATE_WAIT_MAX_MS).
 * @returns {Promise<{ok:boolean, rate?:boolean, code?:string, reason?:string, authStopped?:object, skipped?:boolean}>}
 */
export async function sendWithSlot(payload, { manual, signal, now = () => Date.now(), send = sendPortalMail, status = mailStatus } = {}) {
  const start = now();
  for (;;) {
    const left = RATE_WAIT_MAX_MS - (now() - start);
    if (left <= 0 || !(await waitForMailSlot({ manual, signal, maxMs: left, now, status }))) return { ok: false, rate: true };
    const r = await send(payload);
    if (r.ok || !(r.skipped && r.code === 'rate-limit')) return r;
    if (signal?.aborted) return { ok: false, rate: true };
    await _sleep(RATE_POLL_MS, signal);   // 공용 서비스의 창이 비기를 기다린다(같은 순간 다시 보내면 또 건너뛴다)
  }
}

/* ── 한 회차 ───────────────────────────────────────────────────────── */
let _run = null;          // 진행 중인 회차(화면 진행 표시)
let _dl = false;          // 내려받기(압축 파일 만들기) 중 — 회차와 겹치지 않게(반증 F10)
let _lastRun = null;      // 마지막으로 끝난 회차 요약
let _timer = null;
let _lastTick = null;
let _lastError = null;
let _abort = null;
/**
 * 막힌 회차(바쁜 동안 틱이 '보낼 차례' 로 보고도 못 보낸 회차)를 바쁜 일이 끝난 뒤 어떻게 다룰지 — 순수(반증 5회차 재설계).
 *   근거는 틱이 본 것 하나다: 바쁜 구간 시각을 겹쳐 보지 않는다(상태 파일 오류 중 내려받기 · 회차 시각 전에 끝난 일 · 재시작 뒤 긴 정지를 '바빴다' 로 읽지 않게 — F1 · F3 · F4).
 * @param {{slot:number, boot:number}|null} blocked 진행 표지 파일의 막힌 회차
 * @param {object} plan planDigestTick 결과(바쁘지 않을 때)
 * @returns {null|{ act:'send' }|{ act:'missed', code:string, recompute:boolean }|{ act:'drop' }}
 *   null = 막힌 회차 없음(보통 판정) · send = 그 회차를 늦게(또는 제때) 보낸다 · missed = 그 회차를 그 사유로 놓침 기록(recompute = 그 뒤 판정을 다시 본다 —
 *   그 뒤에 온 회차가 있다) · drop = 이미 처리됨(표지만 지운다)
 */
export function blockedDecision(blocked, plan, { lastSlot = null, since = null, now = Date.now(), bootAt = BOOT_AT, lateMax = LATE_BUSY_MAX_MS } = {}) {
  if (!blocked) return null;
  if (lastSlot != null && !(blocked.slot > lastSlot)) return { act: 'drop' };          // 이미 보냈거나 놓침으로 적은 회차
  if (blocked.slot > now) return null;                                                   // 시계가 뒤로 갔다 — 그 회차 시각이 다시 올 때까지 둔다
  // 그 회차 뒤에 일정을 저장했다(켜기 · 요일 · 시각 — since 가 그 뒤로) — 뒤에 새 시각 회차가 와도 사유는 일정 변경(6회차 R2 · 뒤 회차는 다시 판정)
  if (since != null && !(blocked.slot > since)) return { act: 'missed', code: 'schedule-changed', recompute: true };
  const restarted = blocked.boot !== bootAt;
  const p = plan?.action === 'send' || plan?.action === 'missed' ? plan.slot : null;
  if (p != null && p > blocked.slot) return { act: 'missed', code: restarted ? 'busy-restart' : 'busy-late', recompute: true };   // 그 뒤 회차가 먼저 왔다(몰아서 보내지 않는다)
  if (p === blocked.slot) {
    if (plan.action === 'send') return { act: 'send' };                                // 유예 안에 끝났다 — 제때 보낸다
    if (restarted) return { act: 'missed', code: 'busy-restart', recompute: false };    // 막힌 채로 프로세스가 끝났다(재시작 · 종료)
    if (now - blocked.slot > lateMax) return { act: 'missed', code: 'busy-late', recompute: false };   // 12시간 넘게 바빴다(F5)
    return { act: 'send' };
  }
  if (plan?.action === 'rebase') return null;                                            // 시계 역행 — 기록을 다시 잡는 판정이 먼저(다음 틱에 drop)
  // 판정이 그 회차를 더는 보지 않는다(일정을 바꾸거나 껐다 — since 가 그 뒤로 · 요일 · 시각이 바뀜) — 조용히 버리지 않는다(F2)
  return { act: 'missed', code: 'schedule-changed', recompute: false };
}
/** 바쁜 틱이 표지를 이 프로세스 것으로 (고쳐) 쓰는가 — 그 회차를 '보낼 차례' 로 볼 때(G1). */
const blockedRewrites = (blocked, plan, bootAt) => plan?.action === 'send' && (blocked?.slot !== plan.slot || blocked.boot !== bootAt);
/**
 * 막힌 회차의 전망(화면 안내 · 폴링) — **틱과 같은 판정(blockedDecision)에 같은 입력을 넣어** 낸다(반증 8회차 재설계: 상태가 판정을 따로 흉내 내
 * phase 가 실제 동작과 어긋났다 — J1~J4). 바쁘면 '지금 끝났다면' 의 판정을 본다(send 면 wait — 끝나면 보냄).
 * @returns {null|{ outlook:'wait'|'send'|'initial'|'miss'|'clock', code?:string }} wait = 바쁜 일이 끝나면 보냄 · send = 곧 보냄 · initial = 첫 수집을 기다림(유예 안에 끝나면 보냄) ·
 *   miss = 놓침으로 적음(code) · clock = 시계가 그 회차 앞
 */
export function blockedOutlook(blocked, plan, { busy = false, edge = false, initialPending = false, lastSlot = null, since = null, now = Date.now(), bootAt = BOOT_AT } = {}) {
  if (!blocked || edge) return null;                                          // 엣지는 틱이 표지를 다루지 않는다(J4)
  // 바쁜 틱이 표지를 이 프로세스로 고쳐 쓰는 경우(plan 이 그 회차를 send)는 판정이 boot 를 보지 않으므로(send) 고쳐 쓴 표지로 보지 않아도 같다
  const d = blockedDecision(blocked, plan, { lastSlot, since, now, bootAt });
  if (!d) return blocked.slot > now ? { outlook: 'clock' } : null;             // 시계 역행 · rebase(다음 틱이 표지를 지운다)
  if (d.act === 'drop') return null;
  if (d.act === 'send') return { outlook: busy ? 'wait' : initialPending ? 'initial' : 'send' };   // 첫 수집 전이면 틱은 기다린다(wait-initial — 9회차 K1)
  return { outlook: 'miss', code: d.code };
}

const adminTo = () => { try { return loadMailCfg().defaultTo || []; } catch { return []; } };
/** 첫 수집 전(기동 직후 빈 스냅샷 · 골격)인가 — store.beforeFirstCollection 이 없으면 initial 표지로. */
const firstCollectionPending = () => { try { return typeof store.beforeFirstCollection === 'function' ? store.beforeFirstCollection() : store.get()?.initial === true; } catch { return false; } };

/**
 * 법인 하나 · 판본 하나의 압축 파일 조각. 크기로 뺄 파일을 먼저 정하고 → 그 상태로 README 를 만들고 → 묶는다(반증 2회차 N11 —
 * 예전에는 README 를 먼저 만들어 첨부에서 뺀 파일이 README 에 '정상' 으로 적혔다).
 * @param {{id?:string,name:string}} corp
 * @param {(files:object[]) => Promise<object>} [readme] build.buildCorpFiles 의 readme(edition, files) 를 판본으로 묶은 것
 * @returns {Promise<{ parts: Array<{ name:string, buffer:Buffer, keys:string[] }>, oversize:string[], files:object[] }>} files = README 를 뺀 최종 상태
 */
export async function packCorp(corp, edition, files, { ymd, limit = PART_MAX_BYTES, readme = null } = {}) {
  const kOf = (f) => f.fileKey || f.key;
  const body = files.filter((f) => f.key !== 'readme');
  const mark = (f) => ({ ...f, state: 'oversize', note: `파일 하나가 메일 첨부 상한(${Math.round(limit / 1048576)}MB)보다 큽니다(${(f.buffer.length / 1048576).toFixed(1)}MB) — 포탈 화면에서 내려받으십시오.` });
  // 크기로 뺄 파일 → README(그 상태로) → 묶기. README 크기가 바뀌어 또 넘치면 그 파일도 빼고 README 를 다시 — 안정될 때까지(파일 수만큼이 상한).
  //   README 몫은 실제 README 크기로 센다(고정 여유를 두면 상한 바로 아래 파일이 이유 없이 빠졌다 — 반증 3회차 추정).
  let fileList = body;
  let rd = readme ? await readme(fileList) : (files.find((f) => f.key === 'readme') || null);
  let made; let packed;
  for (let round = 0; round <= body.length; round++) {
    const rdBytes = rd?.buffer ? rd.buffer.length : 0;
    const over = new Set(fileList.filter((f) => f.buffer && f.state !== 'oversize' && f.buffer.length + rdBytes > limit).map(kOf));
    made = fileList.filter((f) => f.buffer && f.state !== 'oversize' && !over.has(kOf(f)));
    packed = packParts([...(rd?.buffer ? [{ key: 'readme', name: rd.name, bytes: rdBytes }] : []), ...made.map((f) => ({ key: kOf(f), name: f.name, bytes: f.buffer.length }))], limit);
    for (const k of packed.oversize) if (k !== 'readme') over.add(k);
    if (!over.size) break;
    fileList = fileList.map((f) => (over.has(kOf(f)) ? mark(f) : f));
    rd = readme ? await readme(fileList) : rd;
  }
  const byKey = new Map(made.map((f) => [kOf(f), f]));
  if (rd?.buffer) byKey.set('readme', rd);
  const out = [];
  for (let i = 0; i < packed.parts.length; i++) {
    const keys = packed.parts[i].filter((k) => byKey.has(k));
    const buffer = await zipManyAsync(keys.map((k) => ({ name: byKey.get(k).name, data: byKey.get(k).buffer })));
    out.push({ name: zipNameOf(corp, ymd, { edition, part: i + 1, parts: packed.parts.length }), buffer, keys });
  }
  return { parts: out, oversize: fileList.filter((f) => f.state === 'oversize').map(kOf), files: fileList };
}

/** 회차 공유 기억(스캔 목록 · 함대 인벤토리 · 전력 합계 — 법인마다 다시 읽지 않는다 · 반증 F6). */
function sharedMemo() {
  const memo = new Map();
  return { once: (k, fn) => { if (!memo.has(k)) memo.set(k, Promise.resolve().then(fn)); return memo.get(k); } };
}
const dateLabelOf = (ymd) => ymd.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
/** 진행 표지를 상태 파일에 — 재시작 뒤 '중단' 기록으로 바뀐다(반증 2회차 N12). 작은 파일 하나라 메일마다 써도 된다. */
function markRunning(patch) {
  const st = state();
  st.running = patch ? { ...(st.running || {}), ...patch } : null;
  saveRun();
}

/**
 * 회차 하나 — 법인(DataCenter)마다 파일을 만들고(필요한 판본만) 보낸다. 던지지 않는다.
 * @param {{ slot:number, manual?:boolean, by?:string, corpId?:string|null, now?:number, delayed?:string }} o corpId = 한 법인만(지금 보내기) · delayed = 미뤘다 보내는 사유
 */
export async function runAssetMail({ slot, manual = false, by = 'system', corpId = null, now = Date.now(), delayed = '' } = {}) {
  if (_run || _dl) return { ok: false, state: 'busy', reason: _dl ? '압축 파일 내려받기가 진행 중입니다.' : '이미 진행 중인 회차가 있습니다.' };
  const kind = manual ? 'manual' : 'schedule';
  if (isEdge()) return { ok: false, state: 'edge', reason: '엣지는 이 메일을 보내지 않습니다(메인만 보냅니다).' };
  if (assetMailLoadError()) return { ok: false, state: 'skipped', ...record({ slot, kind, state: 'skipped', code: 'unreadable', reason: '설정 파일을 읽지 못해 보내지 않았습니다(서비스 점검 참고).' }) };
  state();
  if (_stateErr) return { ok: false, state: 'skipped', code: 'state-unreadable', reason: '상태 파일(처리한 회차 · 기록)을 읽지 못해 보내지 않았습니다 — 같은 회차를 두 번 보내지 않게(읽히면 다시 엽니다).' };
  if (firstCollectionPending()) return { ok: false, state: 'skipped', ...record({ slot, kind, state: 'skipped', code: 'initial', reason: '포탈이 막 시작해 첫 수집이 끝나지 않았습니다 — 빈 목록을 보내지 않았습니다.' }) };
  const snap = store.get();
  const cs = corpState(snap);
  if (cs.error) return { ok: false, state: 'skipped', ...record({ slot, kind, state: 'skipped', code: 'registry', reason: '법인(DataCenter) 등록부를 읽지 못해 보내지 않았습니다 — 법인 구조를 지어내 보내지 않습니다(서비스 점검 참고).' }) };
  // 동기 구간에서 잠근다(await 전에) — 틱 · 지금 보내기 · 내려받기가 겹치지 않게.
  const ac = new AbortController(); _abort = ac;
  _run = { startedAt: Date.now(), kind, by: manual ? by : 'system', total: 0, done: 0, current: null, step: null, waiting: null, sent: 0, failed: 0 };
  let sent = 0; let failed = 0; let skippedRate = 0; let builtFailed = 0; let oversize = 0; let stopCode = null; let stopReason = '';
  const summary = [];
  try {
    const s = loadAssetMailSettings();
    const { corps: all, assign } = cs;
    const plan = planDeliveries(s, all, adminTo());
    const targets = corpId ? plan.corps.filter((c) => c.id === corpId) : plan.corps;
    if (!targets.length) {
      const code = all.length ? 'no-recipients' : 'no-corps';
      return { ok: false, state: 'skipped', ...record({ slot, kind, by: manual ? by : undefined, state: 'skipped', code,
        reason: code === 'no-corps' ? '법인(DataCenter · vCenter)이 없습니다.' : corpId ? '그 법인에 받는 사람이 없습니다.' : '받는 사람이 없습니다 — 담당자를 추가하거나 통합 관리자를 포함하세요.' }) };
    }
    _run.total = targets.length;
    markRunning({ slot, kind, by: manual ? by : '', startedAt: _run.startedAt, corps: targets.length, sent: 0 });
    const corpById = new Map(all.map((c) => [c.id, c]));
    const shared = sharedMemo();
    const ymd = fileStamp(now).replace(/[^0-9]/g, '').slice(0, 8);
    const onSent = () => { sent++; state().lastSentAt = Date.now(); markRunning({ sent, lastSentAt: state().lastSentAt }); };   // 진행 표지 파일만(상태 파일은 회차 끝 · 법인마다)
    for (const t of targets) {
      if (ac.signal.aborted || stopCode) break;
      const corp = corpById.get(t.id);
      _run.current = t.name; _run.step = null;
      const editions = EDITIONS.filter((e) => t[e].length);
      const row = { id: t.id, name: t.name, vms: null, hosts: null, files: [], mails: 0, failed: 0 };
      summary.push(row);
      // 법인 하나의 실패(파일 · 묶기 · 보내기 준비)는 그 법인만 — 다른 법인은 보낸다(반증 2회차 N10).
      try {
        const ctx = await corpContext(corp, { snap, now, settings: s, shared, assign });
        const built = await buildCorpFiles(ctx, editions, { signal: ac.signal, prevMarks: state().marks?.[t.id] || null, prevCounts: state().counts?.[t.id] || null, onStep: (k) => { if (_run) _run.step = k; } });
        row.vms = built.kpis[editions[0]]?.vms ?? null; row.hosts = built.kpis[editions[0]]?.hosts ?? null;
        const sentCounts = {};
        for (const ed of editions) {
          if (ac.signal.aborted || stopCode) break;
          const pk = await packCorp({ id: t.id, name: t.name }, ed, built.editions[ed], { ymd, readme: (files) => built.readme(ed, files) });
          if (pk.oversize.length) oversize += pk.oversize.length;
          row.files = pk.files.map((f) => ({ key: f.fileKey || f.key, state: f.state }));
          let edSent = 0;
          for (let i = 0; i < pk.parts.length; i++) {
            if (ac.signal.aborted || stopCode) break;
            const part = pk.parts[i];
            const body = renderCorpMail({ corpName: t.name, vcNames: ctx.vcs.map((v) => v.name || v.id), edition: ed, at: now, dateLabel: dateLabelOf(ymd), part: i + 1, parts: pk.parts.length,
              zipName: part.name, zipBytes: part.buffer.length, inZip: part.keys, files: pk.files, kpis: built.kpis[ed], changes: built.changes,
              schedule: scheduleOf(s), manual });
            const r = await sendWithSlot({ kind: MAIL_KIND, subject: body.subject, html: body.html, text: body.text, to: t[ed], by: manual ? (by || 'admin') : 'system',
              attachments: [{ filename: part.name, contentType: ZIP_MIME, content: part.buffer }] }, { manual, signal: ac.signal });
            if (r.ok) { onSent(); row.mails++; edSent++; }
            else if (r.rate) { if (ac.signal.aborted) break; skippedRate++; row.failed++; }
            else {
              failed++; row.failed++;
              // 반증 F4 · 2회차 N8: 판정은 메일 모듈이 돌려준 신호 하나 — 인증 거부(authStopped)면 회차를 멈춘다(계정 잠금 방지) ·
              //   메일이 꺼졌거나 SMTP 없음 · 종류 끔이면 그 뒤 메일도 같다(mail-off). 한도로 건너뛴 것은 sendWithSlot 이 이미 기다렸다.
              if (r.authStopped || r.code === 'auth-stopped') { stopCode = 'auth-stopped'; stopReason = 'SMTP 인증이 거부돼 회차를 멈췄습니다(계정 잠금 방지) — 설정 › 메일 발송에서 계정을 고치십시오.'; }
              else if (r.skipped && ['off', 'no-smtp', 'kind-off'].includes(r.code)) { stopCode = 'mail-off'; stopReason = `메일을 보내지 않는 상태라 회차를 멈췄습니다: ${String(r.reason || '').slice(0, 160)}`; }
            }
            if (_run) { _run.sent = sent; _run.failed = failed + skippedRate; }
          }
          if (edSent > 0) sentCounts[ed] = countsOf(pk.files);
        }
        // 다음 회차 비교 기준 — 한 통이라도 나갔고 전 법인 회차일 때만 옮긴다(못 보낸 회차 · 한 법인 수동 발송이 '지난 발송' 이 되지 않게).
        //   줄 수는 실제로 보낸 판본 · 첨부에 든 파일만(반증 2회차 N11).
        if (row.mails > 0 && !corpId) { state().marks[t.id] = built.marks; state().counts[t.id] = { ...(state().counts[t.id] || {}), ...sentCounts }; saveState(); }
      } catch (e) {
        if (ac.signal.aborted) break;
        builtFailed++; row.skipped = `파일을 만들지 못함: ${errText(e)}`;
        console.warn(`[asset-mail] ${t.name} 파일을 만들지 못했습니다: ${errText(e)}`);
      }
      if (_run) _run.done++;
    }
    if (!corpId && plan.summaryTo.length && !ac.signal.aborted && !stopCode) {
      const body = renderSummaryMail({ at: now, dateLabel: dateLabelOf(ymd), corps: summary, schedule: scheduleOf(s), manual });
      const r = await sendWithSlot({ kind: MAIL_KIND, subject: body.subject, html: body.html, text: body.text, to: plan.summaryTo, by: manual ? (by || 'admin') : 'system' }, { manual, signal: ac.signal });
      if (r.ok) onSent(); else if (r.rate) { if (!ac.signal.aborted) skippedRate++; } else failed++;
    }
    const aborted = ac.signal.aborted;
    const problems = failed + skippedRate + builtFailed + oversize;
    const stateText = aborted ? 'aborted' : stopCode ? (sent ? 'partial' : 'failed') : sent && !problems ? 'sent' : sent ? 'partial' : 'failed';
    const reason = [delayed, aborted ? '관리자가 멈췄습니다' : '', stopReason, skippedRate ? `시간당 메일 한도로 ${skippedRate}통을 보내지 못함` : '', builtFailed ? `${builtFailed}개 법인의 파일을 만들지 못함` : '',
      oversize ? `첨부 상한보다 큰 파일 ${oversize}개를 뺌(포탈에서 내려받기)` : '', failed && !stopCode ? `${failed}통 실패(메일 기록 참고)` : ''].filter(Boolean).join(' · ');
    const code = stopCode || (skippedRate ? 'rate-limit' : builtFailed ? 'build-failed' : oversize ? 'oversize' : undefined);
    state().running = null;
    const entry = record({ slot, kind, by: manual ? by : undefined, state: stateText, corps: targets.length, mails: sent, failed: failed + skippedRate,
      ...(code ? { code } : {}), reason,
      perCorp: summary.map((c) => ({ name: c.name, mails: c.mails, failed: c.failed, bad: c.files.filter((f) => ['unread', 'partial', 'oversize', 'stale'].includes(f.state)).length, ...(c.skipped ? { skipped: c.skipped } : {}) })).slice(0, 60) });
    _lastRun = { ...entry, plannedMails: plannedMailCount(plan) };
    return { ok: sent > 0 && !stopCode, state: stateText, ...entry };
  } catch (e) {
    _lastError = { at: Date.now(), message: errText(e) };
    console.warn(`[asset-mail] 회차 실패: ${errText(e)}`);
    state().running = null;
    return { ok: false, state: 'failed', ...record({ slot, kind, state: 'failed', reason: `회차 실패: ${errText(e)}`, mails: sent }) };
  } finally {
    if (state().running) state().running = null;
    saveState(); saveRun(); _run = null; _abort = null;
    kickTick();   // 도는 동안 온 예약 회차를 곧바로(다음 틱 30초를 기다리지 않는다 — 판정은 틱 하나)
  }
}
/** 틱을 곧바로 한 번(바쁜 일이 끝난 뒤). 틱이 이미 돌면 그 틱이 'busy' 로 돌려준다(재진입 없음). */
function kickTick() { const t = setTimeout(() => { assetMailTick().catch(() => {}); }, 0); t.unref?.(); }

/** 진행 중인 회차 멈추기(관리자). 이미 보낸 메일은 되돌릴 수 없다. */
export function abortAssetMail() { if (!_abort) return false; _abort.abort(); return true; }

/** 지금 보내기(사람이 누름) — 회차 기록(lastSlot)은 건드리지 않는다. 오래 걸리므로 기다리지 않고 시작만 한다. */
export function startAssetMailNow(by = 'admin', { corpId = null, now = Date.now() } = {}) {
  if (_run || _dl) return { ok: false, state: 'busy', reason: _dl ? '압축 파일 내려받기가 진행 중입니다.' : '이미 진행 중인 회차가 있습니다.' };
  // 반증 3회차 D7: 상태 파일을 못 읽으면 '시작했습니다' 라고 하고 아무것도 하지 않았다 — 시작 전에 거절한다.
  state();
  if (_stateErr) return { ok: false, state: 'state-unreadable', reason: '상태 파일(처리한 회차 · 기록)을 읽지 못해 보내지 않습니다 — 같은 회차를 두 번 보내지 않게. 읽히면 다시 엽니다.' };
  const p = runAssetMail({ slot: now, manual: true, by, corpId, now });
  p.catch(() => {});
  return { ok: true, state: 'started' };
}

/**
 * 한 법인 · 한 판본의 압축 파일 하나(내려받기 — 첨부 상한 없이 파일 전부). 보내지 않는다. 회차와 겹치지 않는다(반증 F10).
 * @returns {Promise<{ok:true, name:string, buffer:Buffer, files:object[]}|{ok:false, status:number, error:string, code?:string}>}
 */
export async function buildCorpZip(corpId, edition, { now = Date.now(), signal = null } = {}) {
  if (_run || _dl) return { ok: false, status: 409, error: _run ? '메일 회차가 진행 중입니다 — 끝난 뒤에 받으십시오.' : '다른 내려받기가 진행 중입니다.' };
  if (firstCollectionPending()) return { ok: false, status: 409, error: '포탈이 막 시작해 첫 수집이 끝나지 않았습니다 — 잠시 뒤에 받으십시오.' };
  const snap = store.get();
  const cs = corpState(snap);
  if (cs.error) return { ok: false, status: 503, code: 'registryUnreadable', error: '법인(DataCenter) 등록부를 읽지 못했습니다 — 법인 파일을 만들지 않았습니다(서비스 점검 참고).' };
  const corp = cs.corps.find((c) => c.id === String(corpId));
  if (!corp) return { ok: false, status: 404, error: '법인을 찾을 수 없습니다.' };
  _dl = true;
  try {
    const s = loadAssetMailSettings();
    const ctx = await corpContext(corp, { snap, now, settings: s, assign: cs.assign });
    const built = await buildCorpFiles(ctx, [edition], { signal, prevMarks: state().marks?.[corp.id] || null, prevCounts: state().counts?.[corp.id] || null });
    const files = built.editions[edition];
    const readme = await built.readme(edition, files);
    const made = [readme, ...files].filter((f) => f.buffer);
    const buffer = await zipManyAsync(made.map((f) => ({ name: f.name, data: f.buffer })));
    const ymd = fileStamp(now).replace(/[^0-9]/g, '').slice(0, 8);
    return { ok: true, name: zipNameOf(corp, ymd, { edition }), buffer, files: [readme, ...files].map(({ buffer: b, ...f }) => ({ ...f, bytes: b ? b.length : null })) };
  } finally {
    _dl = false;
    kickTick();
  }
}

/* ── 예약 틱 ───────────────────────────────────────────────────────── */
let _ticking = false;
/** 틱이 판정 전에 멈추는 사유 — 틱과 화면 전망이 같은 것을 본다(반증 9회차 K2: 설정 파일 오류 중 전망이 기본값으로 '놓침' 을 말했다). */
function tickHold() {
  if (isEdge()) return 'edge';
  if (assetMailLoadError()) return 'unreadable';
  state();
  return _stateErr ? 'state-unreadable' : null;
}
let _waitInitial = null;   // 이 프로세스가 첫 수집 대기(wait-initial)로 기다린 회차 — 그러다 유예를 넘기면 사유 'initial'(6회차 R3)
/** 막힌 회차를 그 사유로 놓침 기록 — lastSlot 을 그 회차로 올리고(다시 보지 않게) 표지를 지운다. 사유 뒤에 막은 일을 밝힌다(6회차 R1). */
function noteBlockedMissed(st, code) {
  const { slot, by } = st.blocked;
  if (_waitInitial === slot && code === 'busy-restart') code = 'initial';   // 재시작 뒤 유예 안에 떴지만 첫 수집을 기다리다 넘겼다 — 진짜 사유
  if (_waitInitial === slot) _waitInitial = null;
  st.lastSlot = Math.max(st.lastSlot ?? -Infinity, slot);
  st.blocked = null;
  const byText = code === 'busy-restart' || code === 'busy-late' ? ` — 막은 일: ${BLOCKED_BY[by] || BLOCKED_BY.run}` : '';
  record({ slot, kind: 'schedule', state: 'missed', code, count: 1, reason: `${MISSED_TEXT[code] || '보내지 않았습니다.'} (${slotLabel(slot)} 회차${byText})` });
  saveRun();
  return { slot, code };
}
export async function assetMailTick(now = Date.now()) {
  if (isEdge()) return { action: 'edge' };
  if (_ticking) return { action: 'busy' };
  _ticking = true;
  try {
    const hold = tickHold();
    if (hold) return { action: hold };
    const s = loadAssetMailSettings();
    const st = state();
    let plan = planDigestTick({ digest: scheduleOf(s), state: st, now, bootAt: BOOT_AT });
    // 반증 2회차 N9 · 4회차 · 5회차 재설계: 바쁜 동안(회차 · 내려받기) '보낼 차례' 회차는 막힌 회차로 남기고(lastSlot 은 쓰지 않는다) 끝난 뒤 그 회차만 판정한다.
    if (_run || _dl) {
      if (plan.action === 'send') {
        const d = blockedDecision(st.blocked, plan, { lastSlot: st.lastSlot, since: s.since, now });
        if (d?.act === 'missed') noteBlockedMissed(st, d.code);   // 앞서 막힌 회차 뒤에 새 회차가 왔다 — 앞 회차는 놓침(몰아서 보내지 않는다)
        // 같은 회차라도 이전 프로세스가 남긴 표지면 이 프로세스로 고쳐 쓴다 — 이 프로세스가 직접 막은 회차를 '재시작으로 못 보냄' 으로 버리지 않게(6회차 G1)
        const by = _dl ? 'download' : _run?.kind === 'manual' ? 'manual' : 'run';
        if (blockedRewrites(st.blocked, plan, BOOT_AT)) { st.blocked = { slot: plan.slot, at: now, boot: BOOT_AT, by }; saveRun(); }
      }
      _lastTick = { at: now, action: 'busy' }; return { action: 'busy' };
    }
    let delayed = '';
    let olderMissed = null;
    let noted = null;   // 이번 틱이 놓침으로 적은 막힌 회차 — 다시 판정한 결과가 '할 일 없음' 이면 그것을 돌려준다
    for (let i = 0; i < 2; i++) {
      const d = blockedDecision(st.blocked, plan, { lastSlot: st.lastSlot, since: s.since, now });
      if (!d) break;
      if (d.act === 'drop') { st.blocked = null; saveRun(); break; }
      if (d.act === 'missed') {
        noted = noteBlockedMissed(st, d.code);
        if (!d.recompute) { _lastTick = { at: now, action: 'missed' }; return { action: 'missed', slot: noted.slot, reason: noted.code }; }
        plan = planDigestTick({ digest: scheduleOf(s), state: st, now, bootAt: BOOT_AT });   // 그 뒤 회차는 보통 판정으로
        continue;
      }
      // send — 막힌 회차를 보낸다(유예를 넘겼으면 늦게 · 그 앞의 놓친 회차(count − 1)는 놓침으로 적는다)
      if (plan.action === 'missed') {
        delayed = `다른 회차(지금 보내기 · 내려받기)가 돌던 동안 온 회차라 ${slotLabel(plan.slot)} 에서 늦게 보냈습니다`;
        if (plan.count > 1) olderMissed = { count: plan.count - 1, reason: plan.reason };
        plan = { action: 'send', slot: plan.slot, late: true };
      }
      break;
    }
    if (noted && plan.action === 'none') { _lastTick = { at: now, action: 'missed' }; return { action: 'missed', slot: noted.slot, reason: noted.code }; }
    _lastTick = { at: now, action: plan.action };
    if (plan.action === 'rebase') { st.lastSlot = plan.lastSlot; saveState(); if (st.blocked) { st.blocked = null; saveRun(); } console.warn(`[asset-mail] ${MISSED_TEXT.clock}`); return plan; }
    if (plan.action === 'missed') {
      st.lastSlot = plan.slot;
      if (_waitInitial === plan.slot) plan = { ...plan, reason: 'initial' };   // 그 회차를 첫 수집 대기로 기다리다 넘겼다(6회차 R3 — 'down' · 'late' 가 아니다)
      _waitInitial = null;
      if (st.blocked && !(st.blocked.slot > plan.slot)) { st.blocked = null; saveRun(); }
      record({ slot: plan.slot, kind: 'schedule', state: 'missed', code: plan.reason, count: plan.count,
        reason: `${MISSED_TEXT[plan.reason] || '보내지 않았습니다.'}${plan.count > 1 ? ` (놓친 회차 ${plan.count}번 — 마지막 ${slotLabel(plan.slot)})` : ''}` });
      return plan;
    }
    if (plan.action === 'send') {
      // 기동 직후(첫 수집 전 빈 스냅샷)면 회차를 쓰지 않고 기다린다 — 빈 목록을 '자산 0' 으로 보내지 않는다. 회차 유예(30분) 안에 첫 수집이 끝나면 그때 보낸다.
      if (firstCollectionPending()) { _waitInitial = plan.slot; _lastTick = { at: now, action: 'wait-initial' }; return { action: 'wait-initial', slot: plan.slot }; }
      st.lastSlot = plan.slot; saveState();   // 만들기 전에 남긴다 — 도중 재시작해도 같은 회차를 두 번 보내지 않는다
      _waitInitial = null;
      if (st.blocked) { st.blocked = null; saveRun(); }
      if (olderMissed) record({ slot: null, kind: 'schedule', state: 'missed', code: olderMissed.reason, count: olderMissed.count,
        reason: `${MISSED_TEXT[olderMissed.reason] || '보내지 않았습니다.'} (${slotLabel(plan.slot)} 회차 앞의 놓친 회차 ${olderMissed.count}번)` });
      const result = await runAssetMail({ slot: plan.slot, now, delayed });
      if (!result.ok) console.warn(`[asset-mail] 회차(${slotLabel(plan.slot)})를 보내지 못했습니다: ${result.reason || result.state}`);
      return { ...plan, result };
    }
    return plan;
  } catch (e) {
    _lastError = { at: Date.now(), message: errText(e) };
    console.warn(`[asset-mail] 틱 실패: ${errText(e)}`);
    return { action: 'error', error: _lastError.message };
  } finally { _ticking = false; }
}

/** 지금 바쁜 일의 종류(막은 일 표시). */
const busyBy = () => (_dl ? 'download' : _run?.kind === 'manual' ? 'manual' : 'run');
/** 화면용 막힌 회차 — 틱이 판정 전에 멈추는 동안(엣지 · 설정 · 상태 파일 오류 — tickHold)은 싣지 않는다(틱이 아무것도 하지 않는다 · 폴링하지 않게). 전망은 틱과 같은 판정(blockedOutlook). */
function blockedView(st, s, now) {
  if (!st.blocked || tickHold()) return null;
  const busy = !!(_run || _dl);
  const plan = planDigestTick({ digest: scheduleOf(s), state: st, now, bootAt: BOOT_AT });
  const o = blockedOutlook(st.blocked, plan, { busy, edge: isEdge(), initialPending: firstCollectionPending(), lastSlot: st.lastSlot, since: s.since, now });
  if (!o) return null;
  const code = o.code === 'busy-restart' && _waitInitial === st.blocked.slot ? 'initial' : o.code;
  return { slot: st.blocked.slot, by: busy ? busyBy() : st.blocked.by, until: st.blocked.slot + LATE_BUSY_MAX_MS, outlook: o.outlook, ...(code ? { code } : {}) };
}
/** 화면용 상태(주소 없음 — 개수만). */
export function assetMailStatus(now = Date.now()) {
  const loadError = assetMailLoadError();
  const s = loadAssetMailSettings();
  const st = state();
  const cs = corpState();
  const plan = cs.error ? null : planDeliveries(s, cs.corps, adminTo());
  const reachable = cs.corps.filter((c) => c.vcIds.length > 0).length;
  let mail = null;
  try { const m = mailStatus(); mail = { enabled: m.enabled, configured: m.configured, rateLimitPerHour: m.rateLimitPerHour, attemptsLastHour: m.attemptsLastHour, autoQueued: m.autoQueued, authStopped: !!m.authStopped }; } catch { mail = null; }
  return {
    enabled: s.enabled, next: nextDigestSlots(scheduleOf(s), now, 3), lastSlot: st.lastSlot, lastSentAt: st.lastSentAt,
    history: st.history.map((h) => ({ ...h })), running: _run ? { ...(_run) } : null, lastRun: _lastRun, lastTick: _lastTick, lastError: _lastError, edge: isEdge(),
    loadError: loadError ? { at: loadError.at, readError: !!loadError.readError } : null,
    stateError: _stateErr ? { at: _stateErr.at } : null,
    registryError: cs.error ? { readError: !!cs.error.readError } : null,
    busy: !!(_run || _dl),
    // 막힌 회차(바쁜 일이 끝나면 보낼 예약 회차) — 화면이 알린다(6회차 G2 · 8회차 재설계: 전망은 틱과 같은 판정). until = 늦게라도 보내는 상한
    blocked: blockedView(st, s, now),
    downloading: _dl,
    plan: plan ? { corps: plan.corps.length, corpsTotal: cs.corps.length, corpsWithVc: reachable, summaryTo: plan.summaryTo.length, mails: plannedMailCount(plan), unknownCorpContacts: plan.unknownCorpContacts,
      disabled: plan.disabled, blockedDomain: plan.blockedDomain, corpsWithoutOwn: plan.corpsWithoutOwn.length,
      perCorp: plan.corps.map((c) => ({ id: c.id, admin: c.admin.length, normal: c.normal.length })) } : null,
    mail,
  };
}

export function startAssetMail() {
  if (_timer || isEdge()) return;
  _timer = setInterval(() => { assetMailTick().catch(() => {}); }, TICK_MS);
  _timer.unref?.();
}

export function _resetForTest() {
  _cfg = null; _state = null; _stateErr = null; _run = null; _dl = false; _lastRun = null; _lastTick = null; _lastError = null; _ticking = false; _waitInitial = null;
  _file.resetRetry(); _stateReader.reset(); _runReader.reset();
  if (_timer) { clearInterval(_timer); _timer = null; }
}
export function _setSleepForTest(fn) { _sleep = fn || defaultSleep; }
/** 시험 전용 — 내려받기 잠금을 세워 '다른 일이 도는 중' 을 만든다(막힌 회차 시험). */
export function _setBusyForTest(v) { _dl = !!v; }
export const _bootAtForTest = () => BOOT_AT;
export function _setBootAtForTest(t) { BOOT_AT = t; }
