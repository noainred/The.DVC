/**
 * storage/collectMail.js — 스토리지 **수집 실패가 이어질 때** 메일(v3.90.0 — 사용자 결정 2026-12-15 '수집 실패가 이어질 때 메일도 추가').
 *
 * 왜 따로 있나: 장비가 살아 있는지는 포탈 서비스 상태 모니터링(svcstatus — 등록된 주소:포트 TCP · 연속 failThreshold 회 끊김 · 메일 종류 svc-status)이 본다.
 *   그것은 **포트에 닿는지만** 본다 — 포트는 열려 있는데 로그인 · API 가 실패하는 장비(인증 실패 · API 장애 · 파싱 실패)는 그쪽에서 '정상' 이다.
 *   이 모듈은 그 빈칸만 맡는다: 스토리지 수집이 **연속 `after` 회** 실패하면 한 통, 다시 성공하면 한 통.
 *
 * 규칙(svcstatus/notify.js · bareos 사전 점검과 같은 계열):
 *   · **중앙 전용** · 1분 틱 · 자기 가드. 수집 결과는 중앙 직접 수집분 + 엣지 push 분을 합친 장비별 최신 스냅샷(latestSnapshots — 화면과 같은 판정 하나).
 *   · 연속 횟수는 **새 수집 결과가 올 때만** 센다 — 같은 스냅샷 재전송(엣지 push 주기)은 같은 결과다(식별 = 엣지 원래 시각 `edgeCollectedAt`, 없으면 `collectedAt`).
 *   · 인증 실패로 주기 수집이 멈춘 장비(`extra.authStopped`)는 새 결과가 다시 오지 않으므로 **곧바로** 실패로 본다(storage/authGuard.js — 재시도는 계정만 잠근다).
 *   · 처음 본 장비는 **기준점만**(업그레이드 직후 · 새 등록 직후에 과거 실패를 쏟지 않는다 — 그 뒤 새 실패부터 센다).
 *   · 그 장비가 서비스 상태에서 '끊김' 이면 보내지 않는다(연결 끊김 메일이 이미 갔다 — 같은 사건을 두 통으로 보내지 않는다). 연결이 돌아왔는데 수집이 계속 실패하면 그때 보낸다.
 *   · 정책상 못 보냄(메일 꺼짐 · 이 기능 꺼짐 · 받는 사람 없음 · SMTP 없음)은 **커서만 옮긴다**(나중에 켰을 때 쌓인 실패를 한꺼번에 쏟지 않는다).
 *     보내다 실패(SMTP 오류 · 인증 정지 · 시간당 한도)면 커서를 옮기지 않고 `MAIL_RETRY_MS` 뒤 다시 — 그때의 상태로.
 *   · 한 틱의 변화는 **한 통**(실패 · 회복을 함께) · 비활성 장비는 조용히 잊는다 · 등록부에서 지운 장비는 상태에서 지운다 · 데모는 보내지 않는다(커서는 옮긴다).
 *   · 글에 **장비 주소 · 계정은 싣지 않는다** — 실패 사유 원문의 장비 주소는 '(장비 주소)' 로 바꾼다(netError 는 `<host>:<port>` 를 싣는다).
 *
 * 설정: CONFIG_DIR/storage-collect-mail.json(공용 로더 — 읽기 오류 ≠ 손상 · 오류 중 저장 409). 상태: storage-collect-mail-state.json(원자 쓰기 · 손상 보존).
 */
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeJsonFileLoader, makeJsonFileReader } from '../util/jsonFileLoad.js';
import { numOrNull } from '../util/numOrNull.js';
import { clampSetting } from '../util/clampSetting.js';
import { normalizeAddresses } from '../util/smtp.js';
import { startAdaptiveTimer } from '../util/adaptiveTimer.js';
import { isMockMode } from '../mock/demo/flags.js';
import { registerStateFile } from '../util/stateFiles.js';
import { makeScrubber } from '../auth/addressMask.js';   // 반증 D7: 주소 가림은 공용 치환기 하나(표기 변형 · 대소문자 포함)

export const MAIL_KIND = 'storage-collect';
export const MAIL_RETRY_MS = 10 * 60_000;
export const TICK_MS = 60_000;
export const ROWS_PER_MAIL = 200;
export const TO_MAX = 50;
/** 화면 · 저장 범위(웹은 응답의 limits 로 검사한다 — 숫자를 박지 않는다). */
export const LIMITS = Object.freeze({ after: Object.freeze({ min: 1, max: 10, def: 2 }) });

const t = (v) => String(v ?? '').trim();
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const n = numOrNull;

// ── 설정 ─────────────────────────────────────────────────────────────────────
const FILE = () => path.join(config.configDir, 'storage-collect-mail.json');
const STATE_NAME = 'storage-collect-mail-state.json';
registerStateFile(STATE_NAME);   // 상태 파일 — 틱마다 바뀌는 커서는 설정 변경 백업을 만들지 않는다(backup RUNTIME_STATE_NAMES 와 이중 안전망)
const STATE_FILE = () => path.join(config.configDir, STATE_NAME);

/** 입력(파일 · 화면) → 정규화된 설정(모르는 키는 버린다). 기본 = 켜짐 · 연속 2회 · 회복 메일 · 관리자에게. */
export function normalizeCollectMailSettings(input = {}) {
  const s = isObj(input) ? input : {};
  return {
    enabled: s.enabled !== false,
    after: clampSetting(s.after, LIMITS.after),
    recovery: s.recovery !== false,
    includeAdmin: s.includeAdmin !== false,
    to: normalizeAddresses(Array.isArray(s.to) ? s.to : t(s.to)).ok.slice(0, TO_MAX),
  };
}
export const DEFAULTS = Object.freeze(normalizeCollectMailSettings({}));

const parseStrictObject = (text) => { const v = JSON.parse(text); if (!isObj(v)) throw new SyntaxError('객체가 아닌 JSON 값'); return v; };
// ⚠ 한 줄로 둔다 — audit2633 ① 이 makeJsonFileLoader( 줄에서 label · confirm 을 찾는다(확정 버튼 등재 확인).
const _file = makeJsonFileLoader(FILE, { label: '스토리지 수집 실패 메일 설정(storage-collect-mail.json) — 확정하면 기본값(켜짐 · 연속 2회 · 회복 메일 · 관리자에게)으로 저장됩니다', confirm: () => saveCollectMailSettings({}, { replace: true }), parse: parseStrictObject });
let _cache = null; let _lastGood = null;

export function loadCollectMailSettings() {
  if (_cache && !_file.recheckDue()) return { ..._cache, to: [..._cache.to] };
  const r = _file.load();
  if (r.kind === 'ok') { _cache = normalizeCollectMailSettings(r.value); _lastGood = _cache; }
  else if (r.kind === 'missing' && !_file.loadError()) { _cache = normalizeCollectMailSettings({}); _lastGood = _cache; }
  else _cache = _lastGood || normalizeCollectMailSettings({});   // 못 읽음 — 마지막으로 읽은 값(받는 사람이 사라지지 않게)
  return { ..._cache, to: [..._cache.to] };
}
export function collectMailSettingsLoadError() { loadCollectMailSettings(); return _file.marker(); }
/** 저장 거절(로드 오류 중) — 라우트 409 · 조회 응답 표지. */
export function collectMailWriteRefusal() { loadCollectMailSettings(); return _file.refusal('스토리지 수집 실패 메일 설정'); }

/**
 * 저장 — 보낸 칸만 바꾼다(빈 칸 · 숫자 아님은 현재 값 유지 — `Number('')===0` 함정). 받는 사람 형식 오류 · 상한 초과는 400(조용히 자르지 않는다).
 * 읽기 오류 중에는 409. `replace` 는 '기본값으로 확정' 전용.
 */
export function saveCollectMailSettings(input = {}, { replace = false } = {}) {
  const no = _file.refusal('스토리지 수집 실패 메일 설정');
  if (no && !replace) throw Object.assign(new Error(no.reason), { status: 409, code: 'settings-unreadable' });
  let next;
  if (replace) next = normalizeCollectMailSettings(input);
  else {
    const cur = loadCollectMailSettings();
    const src = isObj(input) ? input : {};
    const merged = { ...cur };
    for (const k of ['enabled', 'recovery', 'includeAdmin']) if (typeof src[k] === 'boolean') merged[k] = src[k];
    if (n(src.after) != null) merged.after = src.after;
    if (src.to !== undefined) {
      const r = normalizeAddresses(Array.isArray(src.to) ? src.to : t(src.to));
      if (r.bad.length) throw Object.assign(new Error(`받는 사람 주소 형식이 올바르지 않습니다: ${r.bad.slice(0, 3).join(', ')}`), { status: 400, field: 'to' });
      if (r.ok.length > TO_MAX) throw Object.assign(new Error(`추가 받는 사람은 ${TO_MAX}명까지입니다(지금 ${r.ok.length}명).`), { status: 400, field: 'to' });
      merged.to = r.ok;
    }
    next = normalizeCollectMailSettings(merged);
  }
  atomicWriteFileSync(FILE(), JSON.stringify({ version: 1, ...next }, null, 2), { mode: 0o600 });
  _cache = next; _lastGood = next;
  _file.saved();
  return loadCollectMailSettings();
}

// ── 판정(순수) ─────────────────────────────────────────────────────────────────
/** 이 스냅샷을 다른 수집 결과와 가르는 값 — 엣지 원래 시각(재전송에도 같다), 없으면 수집 시각. 모르면 null. */
export function collectKeyOf(snap) {
  const e = n(snap?.edgeCollectedAt);
  if (e != null && e > 0) return e;
  const c = n(snap?.collectedAt);
  return c != null && c > 0 ? c : null;
}

/**
 * 실패 사유 원문에서 주소를 가린다 · 200자. 등록 주소(표기 변형 · 소문자 — 공용 `addressMask.makeScrubber`)와 **글자 속 IPv4**
 *   (반증 D7: 호스트명으로 등록한 장비의 SSH · 소켓 오류는 해석된 IP 를 싣는다 — 'connect ETIMEDOUT 10.1.2.3:22').
 *   길이를 먼저 자르고(장비 출력) IPv4 정규식은 고정 길이 반복이라 선형이다. ⚠ IPv6 리터럴은 가리지 않는다(시각 '17:50:12' 와 구분하지 못한다 — 정직 기록).
 */
export function maskedErrorOf(error, host) {
  const src = t(error).slice(0, 2_000).replace(/\s+/g, ' ');
  const h = t(host);
  let s = h ? makeScrubber([h])(src) : src;
  s = s.replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '(주소 가림)');
  return s.length > 200 ? `${s.slice(0, 199)}…` : s;
}

/**
 * 이번 틱의 변화(순수).
 * @param {Array<{id,name,type,host,agent,datacenterId,enabled,snap}>} devices 등록부 장비 + 최신 스냅샷
 * @param {object} state `{ [id]: { key, streak, firstFailAt, notified:'fail'|null, notifiedAt } }` — 이 함수는 고치지 않는다
 * @param {{ after:number, linkDown?:Set<string>, now?:number }} o
 * @returns {{ events:Array<{ id, to:'fail'|'recover', device, streak, firstFailAt, auth:boolean, error:string }>, next:object, dropped:string[] }}
 *   next = 이벤트를 **보냈다고 칠 때** 의 상태(보내지 못하면 부르는 쪽이 이벤트의 notified 만 되돌린다 — `revert`).
 */
export function planCollectMail(devices = [], state = {}, { after = DEFAULTS.after, linkDown = new Set(), now = Date.now() } = {}) {
  const need = clampSetting(after, LIMITS.after);
  const next = {}; const events = []; const seen = new Set();
  for (const d of Array.isArray(devices) ? devices : []) {
    const id = t(d?.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const prev = isObj(state[id]) ? state[id] : null;
    if (d.enabled === false) continue;                       // 비활성 — 조용히 잊는다(다시 켜면 기준점부터)
    const snap = d.snap;
    const key = collectKeyOf(snap);
    if (!snap || key == null) { if (prev) next[id] = { ...prev }; continue; }   // 아직 결과 없음 — 그대로
    const ok = snap.ok === true;
    const auth = !ok && !!snap.extra?.authStopped;
    if (!prev) {                                             // 처음 본 장비 — 기준점만(과거 실패를 쏟지 않는다)
      next[id] = { key, streak: ok ? 0 : 1, firstFailAt: ok ? null : (n(snap.collectedAt) ?? now), notified: ok ? null : 'baseline', notifiedAt: null };
      continue;
    }
    const cur = { ...prev };
    if (key !== prev.key) {                                  // 새 수집 결과
      cur.key = key;
      if (ok) { cur.streak = 0; cur.firstFailAt = null; }
      else if (linkDown.has(id) && cur.notified == null) {
        // 반증 D2: 연결이 끊긴 동안의 실패는 '수집 실패' 가 아니다(끊김 메일이 맡는다) — 세지 않는다. 세면 연결이 돌아온 직후 새 수집 전에
        //   이미 회복된 장비의 사후 '실패' 메일과 곧이은 '회복' 메일이 같은 사건으로 두 통 더 나갔다.
        cur.streak = 0; cur.firstFailAt = null;
      } else { cur.streak = (n(prev.streak) ?? 0) + 1; if (n(cur.firstFailAt) == null) cur.firstFailAt = n(snap.collectedAt) ?? now; }
    }
    if (ok) {
      if (cur.notified === 'fail') events.push({ id, to: 'recover', device: d, streak: 0, firstFailAt: n(prev.firstFailAt), auth: false, error: '' });
      cur.notified = null; cur.notifiedAt = null;
    } else if (cur.notified == null && (auth || (n(cur.streak) ?? 0) >= need) && !linkDown.has(id)) {
      events.push({ id, to: 'fail', device: d, streak: n(cur.streak) ?? 1, firstFailAt: n(cur.firstFailAt), auth, error: maskedErrorOf(snap.error, d.host) });
      cur.notified = 'fail'; cur.notifiedAt = now;
    }
    // 'baseline' 은 기준점이 실패였다는 표지 — 그 뒤 새 결과가 성공이면 위에서 풀리고, 실패가 이어지면 보내지 않는다(업그레이드 전부터 실패하던 것을 새 사건으로 보내지 않는다).
    // 'skipped' 는 정책상 보내지 않은 실패(메일 꺼짐 · 받는 사람 없음 · 데모) — 회복 메일도 보내지 않는다(실패 메일을 받은 적이 없다 — 5축 점검 #11).
    next[id] = cur;
  }
  const dropped = Object.keys(isObj(state) ? state : {}).filter((id) => !seen.has(id));
  return { events, next, dropped };
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTs = (ms) => { if (n(ms) == null) return '—'; try { return new Date(ms).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false }); } catch { return String(ms); } };

/** 메일 한 통(순수). */
export function buildCollectMail(events = [], { typeLabel = {}, dcName = new Map(), after = DEFAULTS.after } = {}) {
  const fails = events.filter((e) => e.to === 'fail'); const recs = events.filter((e) => e.to === 'recover');
  const parts = [fails.length ? `실패 ${fails.length}` : '', recs.length ? `회복 ${recs.length}` : ''].filter(Boolean);
  const one = events.length === 1 ? ` — ${t(events[0].device?.name) || events[0].id}` : '';
  const subject = `[스토리지 수집] ${parts.join(' · ')}${one}`;
  const label = (e) => {
    const d = e.device || {};
    const corp = dcName.get(t(d.datacenterId)) || '';
    return { name: t(d.name) || e.id, type: typeLabel[t(d.type)] || t(d.type), corp, by: t(d.agent) ? `엣지 ${t(d.agent)}` : '중앙' };
  };
  const lines = []; const rowsHtml = [];
  for (const e of events.slice(0, ROWS_PER_MAIL)) {
    const L = label(e);
    const what = e.to === 'recover' ? '회복 — 다시 수집됩니다'
      : e.auth ? '인증 실패로 주기 수집이 멈췄습니다(계정 잠금을 막으려고 다시 시도하지 않습니다 — 계정 · 비밀번호를 고치면 자동 재개)'
        : `${e.streak}회 연달아 실패`;
    lines.push(`- [${e.to === 'recover' ? '회복' : '실패'}] ${L.name} (${[L.type, L.corp, L.by].filter(Boolean).join(' · ')}) — ${what}`
      + (e.to === 'fail' ? `\n  처음 실패: ${fmtTs(e.firstFailAt)}${e.error ? `\n  사유: ${e.error}` : ''}` : (e.firstFailAt ? `\n  실패가 시작된 때: ${fmtTs(e.firstFailAt)}` : '')));
    rowsHtml.push(`<tr><td style="padding:4px 8px"><b>${esc(e.to === 'recover' ? '회복' : '실패')}</b></td><td style="padding:4px 8px">${esc(L.name)}</td>`
      + `<td style="padding:4px 8px">${esc([L.type, L.corp, L.by].filter(Boolean).join(' · '))}</td><td style="padding:4px 8px">${esc(what)}${e.to === 'fail' && e.error ? `<br><span style="color:#555">${esc(e.error)}</span>` : ''}</td>`
      + `<td style="padding:4px 8px">${esc(fmtTs(e.firstFailAt))}</td></tr>`);
  }
  const more = events.length > ROWS_PER_MAIL ? `외 ${events.length - ROWS_PER_MAIL}건은 화면에서 보세요.` : '';
  const foot = `수집(로그인 · API · 응답 해석)이 실패한 장비입니다. 포탈 서비스 상태가 '끊김' 으로 판정하고 그 끊김 메일이 켜져 있는 장비는 이 메일에서 뺍니다 — 그 측정이 꺼져 있거나 아직 끊김 판정 전이면 접속 실패도 여기 옵니다.`
    + ` 기준: 수집이 연속 ${clampSetting(after, LIMITS.after)}회 실패(인증 실패는 곧바로). 화면: 스토리지 › 스토리지 현황.`;
  const text = `${subject}\n\n${lines.join('\n')}${more ? `\n${more}` : ''}\n\n${foot}\n`;
  const html = `<div style="font-family:sans-serif;font-size:13px"><p><b>${esc(subject)}</b></p>`
    + `<table style="border-collapse:collapse" border="1"><tr><th>구분</th><th>장비</th><th>종류 · 법인 · 수집</th><th>내용</th><th>처음 실패</th></tr>${rowsHtml.join('')}</table>`
    + `${more ? `<p>${esc(more)}</p>` : ''}<p style="color:#555">${esc(foot)}</p></div>`;
  return { subject, text, html };
}

/** 받는 사람(순수) — 관리자(종류별 받는 사람 → 기본 받는 사람) + 추가 받는 사람, 중복 제거. */
export function collectMailRecipients(settings, base = []) {
  const out = []; const seen = new Set();
  for (const a of [...(settings.includeAdmin ? (Array.isArray(base) ? base : []) : []), ...(settings.to || [])]) {
    const v = t(a); const k = v.toLowerCase();
    if (!v || seen.has(k)) continue;
    seen.add(k); out.push(v);
  }
  return out;
}

// ── 상태 · 틱(중앙 전용) ──────────────────────────────────────────────────────
const _stateReader = makeJsonFileReader(STATE_FILE, { parse: parseStrictObject, preserve: true, tag: 'storage-collect-mail' });
let _state = null; let _stateUnreadable = false;
function loadState() {
  if (_state && !_stateUnreadable) return _state;
  const r = _stateReader.read();
  if (r.kind === 'ok') { _state = isObj(r.value.devices) ? r.value.devices : {}; _stateUnreadable = false; }
  else if (r.kind === 'read-error') { _stateUnreadable = true; return null; }   // 못 읽음 — 이번 틱은 건너뛴다(빈 상태로 쓰면 기준점을 잃는다)
  else { _state = {}; _stateUnreadable = false; }                                  // 없음 · 손상(보존됨) — 기준점부터
  return _state;
}
let _savedText = null;
/** 바뀐 때만 쓴다(1분 틱마다 같은 내용을 다시 쓰지 않게). */
function saveState(devices) {
  const text = JSON.stringify({ version: 1, devices });
  if (text !== _savedText) { atomicWriteFileSync(STATE_FILE(), text, { mode: 0o600 }); _savedText = text; }
  _state = devices;
}

let _busy = false; let _nextTry = 0; let _last = null; let _timer = null;
export function collectMailInfo() { return _last ? { ..._last } : null; }
const isEdgeNode = () => !!(config.agent?.centralUrl && config.agent?.centralToken);

/** 한 틱. `deps` 는 시험 주입(devices · linkDown · send · baseTo · mock · now). */
export async function collectMailTick(deps = {}) {
  if (_busy) return { skipped: 'busy' };
  if (!deps.force && isEdgeNode()) return { skipped: 'edge' };
  const now = deps.now ?? Date.now();
  if (!deps.force && now < _nextTry) return { skipped: 'retry-wait' };
  _busy = true;
  try {
    const settings = loadCollectMailSettings();
    const state = loadState();
    if (!state) { _last = { at: now, skipped: 'state-unreadable' }; return _last; }
    const devices = deps.devices ? await deps.devices() : await currentDevices();
    if (devices == null) { _last = { at: now, skipped: 'registry-unreadable' }; return _last; }   // 등록부를 못 읽음 — 상태를 지우지 않는다
    const linkDown = deps.linkDown ? await deps.linkDown() : await linkDownIds();
    const plan = planCollectMail(devices, state, { after: settings.after, linkDown, now });
    const sendable = plan.events.filter((e) => e.to === 'fail' || settings.recovery);
    const mock = deps.mock ?? isMockMode();
    let sent = 0; let policy = null;
    if (sendable.length && settings.enabled && !mock) {
      const r = await sendEvents(sendable, settings, deps);
      if (r.retry) {
        // 보내지 못했다 — 이번 이벤트의 커서를 되돌리고(다음 시도에 다시) 나머지 변화(연속 횟수 · 키)는 남긴다.
        for (const e of sendable) if (e.to === 'fail') { plan.next[e.id] = { ...plan.next[e.id], notified: null, notifiedAt: null }; }
        else plan.next[e.id] = { ...plan.next[e.id], notified: 'fail', firstFailAt: e.firstFailAt ?? null };   // 5축 점검 #10: 다시 보낼 회복 메일에 '실패가 시작된 때' 가 남게
        _nextTry = now + MAIL_RETRY_MS;
        saveState(plan.next);
        _last = { at: now, events: sendable.length, sent: 0, error: r.reason || '발송 실패', retryAt: _nextTry };
        console.warn(`[storage-collect-mail] 메일을 보내지 못했습니다(${String(r.reason || '').slice(0, 160)}) — ${Math.round(MAIL_RETRY_MS / 60_000)}분 뒤 다시`);
        return _last;
      }
      if (r.policy) policy = r.policy; else sent = sendable.length;
    } else if (sendable.length) policy = !settings.enabled ? 'settings-off' : 'demo';
    // 5축 점검 #11: 정책상 못 보낸 실패는 커서를 'skipped' 로 — 이미 알린 것으로 치되(나중에 켰을 때 쏟지 않는다) 회복 메일은 보내지 않는다.
    if (policy) for (const e of sendable) if (e.to === 'fail' && plan.next[e.id]?.notified === 'fail') plan.next[e.id] = { ...plan.next[e.id], notified: 'skipped' };
    saveState(plan.next);
    _last = { at: now, events: plan.events.length, sent, ...(policy ? { policy } : {}), devices: Object.keys(plan.next).length, ...(plan.dropped.length ? { dropped: plan.dropped.length } : {}) };
    if (plan.events.length) console.log(`[storage-collect-mail] 변화 ${plan.events.length}건 — ${sent ? `메일 ${sent}건 보냄` : `보내지 않음(${policy || '회복 메일 꺼짐'})`}`);
    return _last;
  } catch (e) {
    _last = { at: now, error: String(e?.message || e).slice(0, 200) };
    console.warn(`[storage-collect-mail] 틱 실패: ${_last.error}`);
    return _last;
  } finally { _busy = false; }
}

async function sendEvents(events, settings, deps) {
  const [{ sendPortalMail }, { load: loadMail }, { resolveRecipients }, { STORAGE_TYPES }, { datacenterChoices }] = await Promise.all([
    import('../mail/service.js'), import('../mail/settings.js'), import('../mail/kinds.js'), import('./types.js'), import('../datacenter/store.js')]);
  const cfg = loadMail();
  const base = deps.baseTo ? deps.baseTo() : (() => { const b = resolveRecipients(cfg, MAIL_KIND, null); return b.ok ? b.to : []; })();
  const to = collectMailRecipients(settings, base);
  if (!to.length) return { policy: 'no-recipients' };
  const typeLabel = Object.fromEntries(STORAGE_TYPES.map((x) => [x.type, x.label]));
  const dcName = new Map(datacenterChoices().map((d) => [t(d.id), t(d.name)]));
  const mail = buildCollectMail(events, { typeLabel, dcName, after: settings.after });
  const send = deps.send || sendPortalMail;
  const r = await send({ kind: MAIL_KIND, subject: mail.subject, text: mail.text, html: mail.html, to });
  if (r?.ok) return { ok: true };
  // 정책(꺼짐 · SMTP 없음 · 종류 꺼짐 · 받는 사람 없음)은 커서를 옮긴다 — 실패 · 인증 정지 · 한도는 다시 시도.
  if (r?.skipped && ['off', 'no-smtp', 'kind-off', 'no-recipients'].includes(r.code)) return { policy: r.code };
  return { retry: true, reason: r?.reason || r?.code || '발송 실패' };
}

/** 등록부 장비 + 장비별 최신 스냅샷(화면 · 공개 API 와 같은 판정). 등록부를 못 읽으면 null. */
async function currentDevices() {
  const [{ listDevices, registryLoadError }, { localSnapshots }, { edgeStorageSnapshots }, { latestMapByDevice }, { isDemoId }] = await Promise.all([
    import('./registry.js'), import('./store.js'), import('../central/storageEdge.js'), import('./latestSnapshots.js'), import('../mock/demo/storage.js')]);
  if (registryLoadError()) return null;
  const byId = latestMapByDevice([localSnapshots(), edgeStorageSnapshots()]);
  const mock = isMockMode();
  return listDevices().filter((d) => mock || !isDemoId(d.id)).map((d) => ({ ...d, snap: byId.get(d.id) || null }));
}

/**
 * 서비스 상태에서 '끊김' 인 스토리지 장비 id — **그 끊김 메일이 실제로 나가는 설정일 때만**(측정 켜짐 · 스토리지 측정 켜짐 · 끊김 알림 켜짐 · 메일 종류 svc-status 켜짐).
 *   5축 점검 #4: 예전에는 조건 없이 뺐다 — 끊김 메일을 꺼 둔 설치본에서는 어느 메일도 나가지 않았다. 못 읽으면 빈 집합 — 보내는 쪽으로 기운다.
 */
async function linkDownIds() {
  try {
    const link = await (await import('../svcstatus/service.js')).storageLinkStates();
    if (!link || link.measuring === false || link.kindOn === false || link.alertsDown === false) return new Set();
    try {
      const cfg = (await import('../mail/settings.js')).load();
      if (!cfg?.enabled || (cfg.kinds || {})['svc-status']?.enabled === false) return new Set();
    } catch { return new Set(); }
    const out = new Set();
    for (const [id, v] of link?.byDevice || []) if (v?.state === 'down') out.add(String(id));
    return out;
  } catch { return new Set(); }
}

export function startStorageCollectMail() {
  if (isEdgeNode()) return null;
  if (_timer) return _timer;
  _timer = startAdaptiveTimer(() => TICK_MS, () => collectMailTick(), { firstDelayMs: 120_000, name: 'storage-collect-mail' });
  return _timer;
}

export function _resetCollectMailForTest() { _cache = null; _lastGood = null; _file.saved(); _state = null; _savedText = null; _stateUnreadable = false; _stateReader.reset(); _busy = false; _nextTry = 0; _last = null; }
