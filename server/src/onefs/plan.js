/**
 * onefs/plan.js — OneFS 내장 메뉴의 요청 조립 · 입력 판정(v3.89.0, 순수 — 네트워크 없음).
 *
 * 화면이 보낸 값으로 장비에 보낼 요청({method, path, body, headers})을 만든다. 장비에 닿기 **전에** 전부 판정한다 —
 * 라우트는 이 판정이 통과한 뒤에만 본인 OTP 를 묻는다(전제 실패가 1회용 OTP 를 태우지 않게 — bareos 복원 라우트와 같은 순서).
 *
 * 규칙(되돌리지 말 것 — test/isilonOnefs3890.test.js):
 *  · 경로 칸('{x}')은 검증한 값만 넣고 **인코딩한다** — 행 값이라도 그대로 붙이지 않는다('../' · '?' · '#' 로 다른 API 를 부르지 못하게).
 *    파일 경로 칸(t:'path' · '{path}' · '{@path}')만 '/' 를 남기고 조각마다 인코딩하며, /ifs 아래 · '..' 금지다.
 *  · 비밀 칸(t:'secret')은 secretKeys 로 따로 돌려준다 — 감사 · 로그 · 응답 · 엣지 작업 목록에 싣지 않는다(엣지에는 작업 1건에만 — edgeOps).
 *  · 일반 수정(edit · settings)은 **스칼라 칸과 문자열 배열만**, 이름은 영문 · 숫자 · 밑줄만이다(중첩 객체는 만들기 양식의 JSON 칸으로).
 *  · 제어 문자는 어느 칸에도 받지 않는다(헤더 · 로그 오염 — storage/registry.js 비밀번호 규칙과 같은 판단).
 */
import crypto from 'node:crypto';
import { menuByKey, tabOf, actionOf } from './menu.js';

export const LIMITS = Object.freeze({
  text: 1024, secret: 1024, path: 1024, list: 200, jsonBytes: 64 * 1024, bodyBytes: 256 * 1024, changeKeys: 60, changeText: 4096, ident: 512, rowBytes: 16 * 1024,
});
// eslint-disable-next-line no-control-regex
const CTRL = /[\x00-\x1f\x7f]/;
const RE_ZONE = /^[A-Za-z0-9._-]{1,64}$/;
const RE_KEY = /^[A-Za-z0-9_]{1,64}$/;

export class PlanError extends Error {
  constructor(reason, field = null) { super(reason); this.code = 'bad-input'; this.field = field; }
}
const bad = (reason, field) => { throw new PlanError(reason, field); };

/** /ifs 아래 파일 경로 — 정규화한 문자열(끝 '/' 제거) 또는 PlanError. */
export function cleanIfsPath(v, field = 'path') {
  if (typeof v !== 'string') bad('경로는 글자여야 합니다.', field);
  if (CTRL.test(v)) bad('경로에 제어 문자가 있습니다.', field);
  const s = v.trim();
  if (!s) bad('경로를 입력하세요.', field);
  if (s.length > LIMITS.path) bad(`경로가 너무 깁니다(${LIMITS.path}자 이하).`, field);
  if (CTRL.test(s)) bad('경로에 제어 문자가 있습니다.', field);
  if (s !== '/ifs' && !s.startsWith('/ifs/')) bad('경로는 /ifs 로 시작해야 합니다.', field);
  const parts = s.split('/').filter((p, i) => i === 0 || p !== '');
  if (parts.some((p) => p === '.' || p === '..')) bad("경로에 '.' · '..' 를 쓸 수 없습니다.", field);
  if (s.includes('\\')) bad('경로에 역슬래시를 쓸 수 없습니다.', field);
  return '/' + parts.filter(Boolean).join('/');
}
const encPath = (p) => p.split('/').map((seg) => encodeURIComponent(seg)).join('/');

/** 경로 칸 하나에 넣을 값(글자 · 정수) — 검증 뒤 인코딩. */
function identOf(v, name) {
  if (typeof v === 'number' && Number.isFinite(v)) return encodeURIComponent(String(v));
  if (typeof v !== 'string') bad(`'${name}' 값이 없습니다 — 그 행에서 이 동작을 할 수 없습니다.`, name);
  if (CTRL.test(v)) bad(`'${name}' 값의 형식이 맞지 않습니다.`, name);
  const s = v.trim();
  if (!s) bad(`'${name}' 값이 비었습니다.`, name);
  if (s.length > LIMITS.ident || CTRL.test(s)) bad(`'${name}' 값의 형식이 맞지 않습니다.`, name);
  // v3.89.0 반증 C4(재현): encodeURIComponent 는 '.' 을 그대로 두고 fetch 가 점 조각을 정규화한다 —
  //   '..' 이면 DELETE …/quota/quotas/.. 가 DELETE …/quota/ 로 나가 다른(상위 · 모음) 엔드포인트를 부른다. 경로 칸 하나는 '.' · '..' 일 수 없다.
  if (s === '.' || s === '..') bad(`'${name}' 에 '.' · '..' 를 쓸 수 없습니다.`, name);
  return encodeURIComponent(s);
}

function textOf(v, f, max = LIMITS.text) {
  if (typeof v === 'number' && Number.isFinite(v)) v = String(v);
  if (typeof v !== 'string') bad(`'${f.l}' 은 글자여야 합니다.`, f.k);
  if (CTRL.test(v)) bad(`'${f.l}' 에 제어 문자(줄바꿈 · 탭 등)가 있습니다.`, f.k);   // 다듬기 전에 본다(끝의 \r 을 조용히 지우지 않는다)
  const s = v.trim();
  if (s.length > max) bad(`'${f.l}' 이 너무 깁니다(${max}자 이하).`, f.k);
  if (CTRL.test(s)) bad(`'${f.l}' 에 제어 문자(줄바꿈 · 탭 등)가 있습니다.`, f.k);
  return s;
}

/** 필드 하나의 값 → 보낼 값(undefined = 보내지 않음). */
export function fieldValue(f, raw) {
  const empty = raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '') || (Array.isArray(raw) && raw.length === 0);
  if (empty) {
    if (f.req) bad(`'${f.l}' 을 입력하세요.`, f.k);
    return undefined;
  }
  switch (f.t) {
    case 'text': return textOf(raw, f);
    case 'secret': {
      if (typeof raw !== 'string') bad(`'${f.l}' 은 글자여야 합니다.`, f.k);
      if (raw.length > LIMITS.secret || CTRL.test(raw)) bad(`'${f.l}' 의 형식이 맞지 않습니다(제어 문자 · ${LIMITS.secret}자 초과).`, f.k);
      return raw;   // 비밀은 다듬지 않는다(앞뒤 공백도 값일 수 있다)
    }
    case 'path': return cleanIfsPath(raw, f.k);
    case 'int': {
      const n = typeof raw === 'number' ? raw : (typeof raw === 'string' && /^-?\d{1,16}$/.test(raw.trim()) ? Number(raw.trim()) : NaN);
      if (!Number.isSafeInteger(n) || n < 0) bad(`'${f.l}' 은 0 이상의 정수여야 합니다.`, f.k);
      return n;
    }
    case 'octal': {
      // v3.114.0(사용자 결정 '8진수로 받기'): 권한 마스크는 관리자가 아는 8진수('0700')로 받아 OneFS API 가 받는 정수(448)로 보낸다.
      //   숫자형(448)은 10진 · 8진 어느 쪽인지 모호하므로 받지 않는다(글자만).
      const s = typeof raw === 'string' ? raw.trim() : '';
      if (!/^0?[0-7]{1,4}$/.test(s)) bad(`'${f.l}' 은 8진수(예: 0700)로 입력하세요.`, f.k);
      return parseInt(s, 8);
    }
    case 'bool': {
      if (raw === true || raw === false) return raw;
      if (raw === 'true' || raw === 'false') return raw === 'true';
      return bad(`'${f.l}' 은 예/아니오여야 합니다.`, f.k);
    }
    case 'select': {
      const s = textOf(raw, f);
      if (!(f.opts || []).includes(s)) bad(`'${f.l}' 은 목록에 있는 값이어야 합니다.`, f.k);
      return s;
    }
    case 'list': {
      const arr = Array.isArray(raw) ? raw : String(raw).split(/\r?\n/);
      const out = [];
      for (const x of arr) {
        if (typeof x !== 'string' && typeof x !== 'number') bad(`'${f.l}' 의 항목은 글자여야 합니다.`, f.k);
        if (CTRL.test(String(x))) bad(`'${f.l}' 의 항목에 제어 문자가 있습니다.`, f.k);
        const s = String(x).trim();
        if (!s) continue;
        if (s.length > LIMITS.text || CTRL.test(s)) bad(`'${f.l}' 의 항목 형식이 맞지 않습니다.`, f.k);
        out.push(s);
      }
      if (out.length > LIMITS.list) bad(`'${f.l}' 은 ${LIMITS.list}개까지입니다.`, f.k);
      if (!out.length) { if (f.req) bad(`'${f.l}' 을 입력하세요.`, f.k); return undefined; }
      return out;
    }
    case 'json': {
      let v = raw;
      if (typeof raw === 'string') {
        if (raw.length > LIMITS.jsonBytes) bad(`'${f.l}' 이 너무 깁니다.`, f.k);
        try { v = JSON.parse(raw); } catch { bad(`'${f.l}' 이 JSON 형식이 아닙니다.`, f.k); }
      }
      if (v === null || typeof v !== 'object') bad(`'${f.l}' 은 JSON 객체나 배열이어야 합니다.`, f.k);
      if (JSON.stringify(v).length > LIMITS.jsonBytes) bad(`'${f.l}' 이 너무 깁니다.`, f.k);
      return v;
    }
    default: return bad(`알 수 없는 칸 종류 '${f.t}'`, f.k);
  }
}

/** 점 경로 키로 중첩 객체에 넣는다(thresholds.hard → { thresholds: { hard } }). */
function setDeep(obj, dotted, value) {
  const ks = dotted.split('.');
  let o = obj;
  for (let i = 0; i < ks.length - 1; i++) { if (!o[ks[i]] || typeof o[ks[i]] !== 'object') o[ks[i]] = {}; o = o[ks[i]]; }
  o[ks[ks.length - 1]] = value;
}

/** 일반 수정 — 바꾼 칸들(스칼라 · 문자열 배열) 판정. */
export function cleanChanges(changes) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) bad('바꿀 값이 없습니다.', 'changes');
  const keys = Object.keys(changes);
  if (!keys.length) bad('바꾼 칸이 없습니다.', 'changes');
  if (keys.length > LIMITS.changeKeys) bad(`한 번에 ${LIMITS.changeKeys}칸까지 바꿀 수 있습니다.`, 'changes');
  const out = {};
  for (const k of keys) {
    if (!RE_KEY.test(k)) bad(`칸 이름 '${String(k).slice(0, 40)}' 의 형식이 맞지 않습니다.`, k);
    if (k === 'id') bad("'id' 는 바꿀 수 없습니다.", k);
    const v = changes[k];
    if (v === null || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'number') { if (!Number.isFinite(v)) bad(`'${k}' 값이 수가 아닙니다.`, k); out[k] = v; }
    else if (typeof v === 'string') { if (v.length > LIMITS.changeText || CTRL.test(v)) bad(`'${k}' 값의 형식이 맞지 않습니다(제어 문자 · 길이).`, k); out[k] = v; }
    else if (Array.isArray(v)) {
      if (v.length > LIMITS.list) bad(`'${k}' 는 ${LIMITS.list}개까지입니다.`, k);
      out[k] = v.map((x) => {
        if (typeof x === 'number' && Number.isFinite(x)) return x;
        if (typeof x !== 'string' || x.length > LIMITS.text || CTRL.test(x)) bad(`'${k}' 의 항목 형식이 맞지 않습니다.`, k);
        return x;
      });
    } else bad(`'${k}' 는 일반 수정으로 바꿀 수 없는 모양입니다(객체) — 만들기 양식의 JSON 칸을 쓰거나 OneFS 에서 고치세요.`, k);
  }
  return out;
}

/**
 * 경로 틀 채우기. '{x}' → vals.x(없으면 row.x) · '{path}'·'{@path}' 는 파일 경로(조각 인코딩).
 * 틀의 '?' 뒤(쿼리)는 그대로 둔다(카탈로그 값 — 사용자 값이 아니다).
 */
export function fillPath(tpl, vals = {}, row = {}) {
  const [p, q] = tpl.split('?');
  const filled = p.replace(/\{(@?[A-Za-z_][A-Za-z0-9_]*)\}/g, (_m, name) => {
    const v = vals[name] !== undefined ? vals[name] : row?.[name];
    if (name === 'path' || name === '@path') {
      if (v === undefined || v === null || v === '') bad('경로가 없습니다.', 'path');
      return encPath(cleanIfsPath(String(v), 'path'));
    }
    return identOf(v, name.replace(/^@/, ''));
  });
  return q === undefined ? filled : `${filled}?${q}`;
}
function withQuery(path, key, value) {
  return `${path}${path.includes('?') ? '&' : '?'}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
}
function cleanZone(z) {
  if (z === undefined || z === null || z === '') return null;
  if (typeof z !== 'string' || !RE_ZONE.test(z)) bad('액세스 존 이름 형식이 맞지 않습니다(영문 · 숫자 · . _ -).', 'zone');
  return z;
}

/** 읽기 계획 — 후보 경로(앞에서부터 시도). */
export function planRead(menuKey, tabKey, { zone, path } = {}) {
  const menu = menuByKey(String(menuKey || ''));
  if (!menu) bad('알 수 없는 메뉴입니다.', 'menu');
  const tab = tabOf(menu, String(tabKey || ''));
  if (!tab) bad('알 수 없는 탭입니다.', 'tab');
  const z = tab.zone ? cleanZone(zone) : null;
  const vals = {};
  if (tab.ask === 'path') vals.path = cleanIfsPath(path === undefined || path === null || path === '' ? '/ifs' : path, 'path');
  const urls = tab.get.map((tpl) => { const u = fillPath(tpl, vals); return z ? withQuery(u, 'zone', z) : u; });
  return { menu: menu.key, tab: tab.key, urls, ...(vals.path ? { path: vals.path } : {}), ...(z ? { zone: z } : {}) };
}

/**
 * 변경 계획. input = { params?, row?, changes?, zone? }.
 * @returns {{ menu, action, label, kind, risk, method, path, body, headers, secretKeys:string[], changedKeys:string[] }}
 *   body 는 비밀 값을 포함한다(장비에 보낼 것) — 호출부는 secretKeys 로 가려 기록한다.
 */
export function planChange(menuKey, actionKey, input = {}) {
  const menu = menuByKey(String(menuKey || ''));
  if (!menu) bad('알 수 없는 메뉴입니다.', 'menu');
  const a = actionOf(menu, String(actionKey || ''));
  if (!a) bad('알 수 없는 동작입니다.', 'action');
  const row = a.row ? (input.row && typeof input.row === 'object' && !Array.isArray(input.row) ? input.row : bad('대상 행이 없습니다.', 'row')) : {};
  // 반증 L3: 행은 엣지 작업 값(args)으로도 실린다 — 상한(엣지가 인출 응답을 1MB 로 자른다)
  if (a.row && JSON.stringify(row).length > LIMITS.rowBytes) bad('대상 행이 너무 큽니다 — 화면을 새로 읽은 뒤 다시 하세요.', 'row');
  const params = input.params && typeof input.params === 'object' && !Array.isArray(input.params) ? input.params : {};
  const pathVals = {};
  const secretKeys = [];
  let body = a.body === null ? null : (a.body ? JSON.parse(JSON.stringify(a.body)) : {});
  let zone = null;
  let changedKeys = [];
  for (const f of a.fields || []) {
    const v = fieldValue(f, params[f.k]);
    if (f.q === 'zone') { zone = v === undefined ? null : cleanZone(v); continue; }
    if (v === undefined) continue;
    if (f.pathOnly) { pathVals[f.k] = v; continue; }
    if (f.t === 'secret') secretKeys.push(f.k);
    if (body === null) body = {};
    setDeep(body, f.k, v);
  }
  if (a.bodyFromRow) {
    for (const [k, from] of Object.entries(a.bodyFromRow)) {
      const v = row[from];
      if (typeof v !== 'string' && typeof v !== 'number') bad(`행에 '${from}' 값이 없습니다.`, from);
      if (typeof v === 'string' && (v.length > LIMITS.ident || CTRL.test(v))) bad(`'${from}' 값의 형식이 맞지 않습니다.`, from);
      body = body || {};
      body[k] = v;
    }
  }
  if (a.kind === 'edit' || a.kind === 'settings') {
    const ch = cleanChanges(input.changes);
    // 사용자 결정 '권한 칸 모두 8진수': 카탈로그가 8진수로 적은 칸은 0 ~ 0o7777 정수만(화면이 '0644' 를 420 으로 바꿔 보낸다 — 글자 · 범위 밖은 잘못 바꾼 값)
    for (const k of Array.isArray(a.octal) ? a.octal : []) {
      if (!Object.prototype.hasOwnProperty.call(ch, k)) continue;
      const v = ch[k];
      if (!Number.isInteger(v) || v < 0 || v > 0o7777) bad(`'${k}' 은 0 ~ 7777(8진수) 범위의 권한 값이어야 합니다.`, k);
    }
    changedKeys = Object.keys(ch);
    body = ch;
  }
  if (a.kind === 'delete') body = null;
  // 행 동작의 액세스 존: 행이 존 탭에서 왔으면 그 행을 **읽은** 존을 붙인다(같은 이름의 공유가 존마다 있을 수 있다).
  //   반증 C2: 존 탭이 아닌 동작에는 붙이지 않는다(화면 칸에 남은 다른 메뉴의 존이 엉뚱한 요청에 실리지 않게).
  if (!zone && input.zone && tabOf(menu, a.tab)?.zone) zone = cleanZone(input.zone);
  let path = fillPath(a.path, pathVals, row);
  if (zone) path = withQuery(path, 'zone', zone);
  if (body !== null && JSON.stringify(body).length > LIMITS.bodyBytes) bad('보낼 내용이 너무 큽니다.', 'body');
  return {
    menu: menu.key, action: a.key, label: a.label, kind: a.kind, risk: a.risk === 'danger' ? 'danger' : 'normal',
    method: a.method, path, body: a.method === 'GET' ? null : body, headers: a.headers ? { ...a.headers } : null, secretKeys, changedKeys,
  };
}

/** 키를 정렬한 JSON(판이 달라도 같은 내용이면 같은 글자). */
function stableJson(v) {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
/**
 * v3.114.0(반증 14 — 중앙 · 엣지 판 차이): 요청 지문 — 방법 · 경로 · 본문(비밀 칸은 값 대신 표식). 중앙이 작업에 실어 보내고,
 * 엣지는 자기 카탈로그로 다시 조립한 요청의 지문과 대조해 다르면 장비에 보내지 않는다(미리 보기에 보인 칸을 옛 엣지가 조용히 버리지 않게).
 * 비밀 값은 지문에 들어가지 않는다.
 */
export function planFingerprint(plan) {
  const body = plan?.body && typeof plan.body === 'object' ? JSON.parse(JSON.stringify(plan.body)) : (plan?.body ?? null);
  if (body && typeof body === 'object') for (const k of plan.secretKeys || []) if (k in body) body[k] = '(secret)';
  return crypto.createHash('sha256').update(stableJson({ m: plan?.method || '', p: plan?.path || '', b: body })).digest('hex');
}

/** 요청 경로에 실린 액세스 존(없으면 null) — 데모 합성이 화면 값(b.zone) 대신 실제로 나갈 존을 쓰게(반증 1). */
export function planZone(plan) {
  const q = String(plan?.path || '').split('?')[1] || '';
  const m = /(?:^|&)zone=([^&]+)/.exec(q);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return null; }
}

/** 감사 · 로그용 한 줄(비밀 · 본문 값 없이 — 경로의 쿼리도 존만 남긴다). */
export function planSummary(plan) {
  const [p, q] = String(plan.path || '').split('?');
  const zone = q && /(?:^|&)zone=([^&]+)/.exec(q);
  const changed = plan.changedKeys?.length ? ` 칸=${plan.changedKeys.slice(0, 20).join(',')}` : '';
  return `${plan.menu}.${plan.action} ${plan.method} ${p.slice(0, 400)}${zone ? ` zone=${decodeURIComponent(zone[1]).slice(0, 64)}` : ''}${changed}${plan.secretKeys?.length ? ' (비밀 칸 가림)' : ''}`;
}
