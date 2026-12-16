/**
 * cvp/cfgbak/fetch.js — CVP 에서 장비 실행 설정을 읽는다(v3.60). **경로 3개 모두 실장비 미확인**(docs/design/cvp-config-backup §3-1):
 *   ① cvpservice: `/cvpservice/inventory/device/config?netElementId=<시스템 MAC>` → `{ output: '<설정>' }` (cvprac 의 기억 — 검색으로 확인 못 함)
 *   ② Resource API configstatus.v1: `Configuration`(장비 + CONFIG_TYPE_RUNNING_CONFIG) → `uri` 를 다시 GET (모델 문서로 확인 · REST 모양은 추정)
 *   ③ 텔레메트리 `/api/v1/rest/<serial>/Config/running/lines` (기억 — 응답에서 설정 글이 통째로 보일 때만 쓴다)
 * 지난번에 된 후보를 먼저 시도한다(CVP 마다). 응답 본문은 **어디에도 남기지 않는다**(비밀이 들어 있다) — 진단에는 상태 코드와
 *   응답 모양(맨 위 칸 이름 · 길이)만 싣는다. 오류 본문 앞부분(openSession 의 head)도 싣지 않는다.
 */
import { capStr } from '../../util/capStr.js';

export const CFG_CANDIDATES = Object.freeze([
  { id: 'cvpservice', label: '후보 1 — 장비 설정 조회(cvpservice)', path: (d) => (d.mac ? `/cvpservice/inventory/device/config?netElementId=${encodeURIComponent(d.mac)}` : null) },
  { id: 'configstatus', label: '후보 2 — 설정 상태 조회(Resource API)', path: (d) => `/api/resources/configstatus/v1/Configuration?key.deviceId=${encodeURIComponent(d.serial || d.key)}&key.type=CONFIG_TYPE_RUNNING_CONFIG` },
  { id: 'telemetry', label: '후보 3 — 텔레메트리 실행 설정', path: (d) => `/api/v1/rest/${encodeURIComponent(d.key)}/Config/running/lines` },
]);
export const CANDIDATE_IDS = Object.freeze(CFG_CANDIDATES.map((c) => c.id));
const TEXT_KEYS = ['output', 'runningConfig', 'running_config', 'config', 'configuration', 'body', 'text', 'content'];
/** ② 의 uri 를 따라갈 때 허용하는 모양 — 같은 CVP 의 상대 경로만('//' · '..' · 스킴 없음). */
const URI_RE = /^\/[A-Za-z0-9/_.~%=&?:,+-]{1,500}$/;

const looksConfig = (t) => typeof t === 'string' && t.length >= 20 && t.includes('\n');

/** 응답 모양(진단용 — 값은 싣지 않는다). */
export function shapeOf(text) {
  const len = typeof text === 'string' ? text.length : 0;
  let keys = [];
  try { const j = JSON.parse(text); if (j && typeof j === 'object' && !Array.isArray(j)) keys = Object.keys(j).slice(0, 10).map((k) => capStr(k, 32)); else if (Array.isArray(j)) keys = ['(배열)']; }
  catch { keys = ['(JSON 아님)']; }
  return { len, keys };
}

/**
 * 응답 본문 → 설정 글 · 다시 GET 할 uri · 못 읽음(순수).
 * @returns {{text:string}|{uri:string}|null}
 */
export function extractConfig(body) {
  if (typeof body !== 'string' || !body) return null;
  let j;
  try { j = JSON.parse(body); }
  catch {
    // 줄마다 JSON(스트림) — 첫 줄만 다시 본다. 그것도 아니면 글 자체가 설정인지 본다.
    const nl = body.indexOf('\n');
    if (nl > 0 && body[0] === '{') { try { j = JSON.parse(body.slice(0, nl)); } catch { j = undefined; } }
    if (j === undefined) return looksConfig(body) && /(^|\n)(hostname |interface |!)/.test(body.slice(0, 4096)) ? { text: body } : null;
  }
  return fromJson(j, 0);
}
function fromJson(j, depth) {
  if (depth > 4 || j == null) return null;
  if (typeof j === 'string') return looksConfig(j) ? { text: j } : null;
  if (Array.isArray(j)) {
    if (j.length && j.every((x) => typeof x === 'string')) { const t = j.join('\n'); return looksConfig(t) ? { text: t } : null; }
    if (j.length && j.every((x) => x && typeof x === 'object' && typeof (x.text ?? x.line) === 'string')) { const t = j.map((x) => x.text ?? x.line).join('\n'); return looksConfig(t) ? { text: t } : null; }
    for (const x of j.slice(0, 4)) { const r = fromJson(x, depth + 1); if (r) return r; }
    return null;
  }
  if (typeof j !== 'object') return null;
  for (const k of TEXT_KEYS) if (typeof j[k] === 'string' && looksConfig(j[k])) return { text: j[k] };
  if (Array.isArray(j.lines)) { const r = fromJson(j.lines, depth + 1); if (r) return r; }
  if (typeof j.uri === 'string' && URI_RE.test(j.uri) && !j.uri.startsWith('//') && !j.uri.includes('..')) return { uri: j.uri };
  for (const k of ['value', 'result', 'data', 'Value']) if (j[k] && typeof j[k] === 'object') { const r = fromJson(j[k], depth + 1); if (r) return r; }
  // 텔레메트리 알림 — 값 하나가 설정 글 통째일 때만(줄 조각을 순서 모르게 이어 붙이지 않는다)
  if (Array.isArray(j.notifications)) {
    for (const n of j.notifications.slice(0, 8)) {
      for (const u of Array.isArray(n?.updates) ? n.updates.slice(0, 64) : Object.values(n?.updates || {}).slice(0, 64)) {
        const v = u?.value ?? u;
        if (typeof v === 'string' && looksConfig(v) && v.length > 200) return { text: v };
      }
    }
  }
  return null;
}

/** 상태 코드 → 실패 종류. */
export function failKindOf(statuses) {
  const vals = Object.values(statuses || {});
  if (!vals.length) return 'no-path';
  if (vals.some((s) => s === 'auth')) return 'auth';
  if (vals.every((s) => s === 0)) return 'conn';
  if (vals.some((s) => s === 401 || s === 403)) return 'denied';
  if (vals.some((s) => s === 'unread')) return 'unread';
  if (vals.some((s) => s === 'too-large')) return 'too-large';
  if (vals.some((s) => typeof s === 'number' && s >= 500)) return 'server';
  return 'no-path';
}
export const FAIL_TEXT = Object.freeze({
  'no-path': '조회 경로를 찾지 못했습니다',
  denied: 'CVP 가 거부했습니다(권한)',
  conn: 'CVP 에 연결하지 못했습니다',
  unread: '응답은 왔지만 설정 글을 찾지 못했습니다',
  'too-large': '응답이 상한보다 큽니다',
  server: 'CVP 오류 응답',
  auth: '로그인 실패',
  timeout: '시간 초과',
  empty: '빈 설정',
  'too-many-lines': '줄 수가 상한보다 많습니다',
  'no-mac': '장비 MAC 을 몰라 후보 1 을 건너뛰었습니다',
});

/** 상태 요약 글(값 없음 — 후보별 코드만). */
export function statusSummary(statuses) {
  return Object.entries(statuses || {}).map(([id, s]) => `${id} ${typeof s === 'number' ? (s === 0 ? '연결 실패' : `HTTP ${s}`) : s}`).join(' · ');
}

/**
 * 장비 한 대의 실행 설정을 읽는다. 세션은 호출부(openSession)가 연다.
 * @param {{get:(p:string)=>Promise<{ok:boolean,status:number,text?:string,tooLarge?:boolean}>}} sess
 * @param {{key:string, serial?:string, mac?:string}} dev
 * @param {string|null} prefer 지난번에 된 후보 id
 * @returns {Promise<{ok:true, text:string, path:string}|{ok:false, kind:string, statuses:object}>}
 */
export async function fetchRunningConfig(sess, dev, prefer = null) {
  const order = [...CFG_CANDIDATES].sort((a, b) => (a.id === prefer ? -1 : b.id === prefer ? 1 : 0));
  const statuses = {};
  for (const c of order) {
    const p = c.path(dev);
    if (!p) continue;
    const r = await sess.get(p);
    if (!r.ok) { statuses[c.id] = r.tooLarge ? 'too-large' : r.status; continue; }
    let ex = extractConfig(r.text);
    if (ex?.uri) {
      const r2 = await sess.get(ex.uri);
      if (!r2.ok) { statuses[c.id] = r2.tooLarge ? 'too-large' : r2.status; continue; }
      ex = extractConfig(r2.text);
      if (ex?.uri) ex = null;   // 두 번 따라가지 않는다
    }
    if (ex?.text) return { ok: true, text: ex.text, path: c.id };
    statuses[c.id] = 'unread';
  }
  return { ok: false, kind: failKindOf(statuses), statuses };
}
