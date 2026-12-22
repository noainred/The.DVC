/**
 * auditChange.js — 작업 기록의 **전 · 후 값**(v3.111 작업 기록 설계 정렬 A1 · A2).
 *
 * 설계(구조 제안서 4판 '변경 이력(전 · 후 값과 사유)' · '법인 포탈 작업 기록(전수)'): 등록 · 수정 · 삭제 때 전 · 후 값을 남기고,
 *   **비밀 항목은 값 없이 「바뀜」 만** 기록한다. 이 파일이 그 판정의 하나다(라우트마다 복제하지 말 것).
 *
 * 규칙:
 *  · 바뀐 칸만 싣는다(같은 값은 빼고, 없던 칸 · 사라진 칸은 싣는다). 값 비교는 JSON 글자 비교(객체 · 배열 포함).
 *  · 비밀 칸 판정은 엣지 상태 가림과 같은 `edgelog/redact.js isSecretKey`(정확 일치 `secretVault.SECRET_FIELDS` + `…_TOKEN`·`…Password` 꼴) +
 *    부르는 쪽이 더 주는 이름(`secret`). 비밀 칸은 **전 값을 싣지 않고** 후 값 자리에 '(바뀜)' 만 남긴다 — 바뀌지 않았으면 칸 자체를 싣지 않는다.
 *    중첩 객체 안의 비밀 칸도 같은 규칙(값은 '(비밀)' 로 가리고, 다르면 후 값에 '(바뀜)').
 *  · 봉인 모양 값(enc$…)은 키 이름과 상관없이 비밀로 본다(이름이 비밀처럼 생기지 않은 칸에 봉인 값이 들어 있는 경우).
 *  · 결과는 글자 두 개 `{ before, after }`(JSON — 없으면 '') — audit.js 가 칸 상한(AUDIT_CHANGE_MAX)으로 자른다.
 *  · 생성은 before = '' · after = 새 값, 삭제는 before = 옛 값 · after = ''.
 *  · 깊이 · 칸 수 상한(순환 · 거대 객체가 여기서 멈추지 않게).
 */
import { isSecretKey } from './edgelog/redact.js';

export const CHANGED_SECRET = '(바뀜)';
export const HIDDEN_SECRET = '(비밀)';
const MAX_DEPTH = 6;
const MAX_KEYS = 200;
const SEALED_RE = /^enc\$\d+\$/;

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => {
  if (a === b) return true;
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
};

/** 비밀 칸 판정 — 공용 판정 + 부르는 쪽의 추가 이름(대소문자 무시). */
function secretTest(extra) {
  const more = new Set((Array.isArray(extra) ? extra : []).map((k) => String(k).toLowerCase()));
  return (k, v) => isSecretKey(k) || more.has(String(k).toLowerCase()) || (typeof v === 'string' && SEALED_RE.test(v));
}

/** 값 안의 비밀을 가린다(보여 줄 판본). other 를 주면 그쪽과 다른 비밀 칸은 '(바뀜)'. */
function mask(v, isSecret, other, depth, side) {
  if (depth > MAX_DEPTH) return '(깊이 상한)';
  if (Array.isArray(v)) return v.slice(0, MAX_KEYS).map((x, i) => mask(x, isSecret, Array.isArray(other) ? other[i] : undefined, depth + 1, side));
  if (!isObj(v)) return v;
  const out = {};
  let n = 0;
  for (const [k, x] of Object.entries(v)) {
    if (++n > MAX_KEYS) { out['…'] = '(칸 수 상한)'; break; }
    if (isSecret(k, x)) {
      const o = isObj(other) ? other[k] : undefined;
      if (side === 'after' && !same(x, o)) out[k] = CHANGED_SECRET;
      else if (x != null && x !== '') out[k] = HIDDEN_SECRET;
      continue;
    }
    out[k] = mask(x, isSecret, isObj(other) ? other[k] : undefined, depth + 1, side);
  }
  return out;
}

/**
 * 전 · 후 값 글자를 만든다.
 * @param {object|null|undefined} before 바꾸기 전 레코드(없으면 생성)
 * @param {object|null|undefined} after 바꾼 뒤 레코드(없으면 삭제)
 * @param {{ secret?: string[], keys?: string[], omit?: string[] }} [o] secret — 비밀로 볼 이름 더하기 · keys — 이 칸만 비교 · omit — 비교에서 뺄 칸(시각 · 실행 상태 등)
 * @returns {{ before: string, after: string, changed: string[] }} changed = 바뀐 칸 이름(비밀 포함)
 */
export function auditChange(before, after, o = {}) {
  const isSecret = secretTest(o.secret);
  const omit = new Set(Array.isArray(o.omit) ? o.omit : []);
  const b = isObj(before) ? before : null;
  const a = isObj(after) ? after : null;
  const keys = Array.isArray(o.keys) && o.keys.length
    ? o.keys
    : [...new Set([...Object.keys(b || {}), ...Object.keys(a || {})])];
  const bo = {}; const ao = {}; const changed = [];
  let n = 0;
  for (const k of keys) {
    if (omit.has(k)) continue;
    if (++n > MAX_KEYS) break;
    const bv = b ? b[k] : undefined;
    const av = a ? a[k] : undefined;
    if (b && a && same(bv, av)) continue;
    if (!b && av === undefined) continue;
    if (!a && bv === undefined) continue;
    changed.push(k);
    if (isSecret(k, bv) || isSecret(k, av)) {
      // 비밀 — 값 없이 '바뀜' 만(생성이면 값이 생겼다는 것 · 삭제면 전 값 자리에 '(비밀)' 만).
      if (a && av !== undefined && av !== null && av !== '') ao[k] = CHANGED_SECRET;
      else if (a) ao[k] = CHANGED_SECRET;
      if (!a && bv !== undefined) bo[k] = HIDDEN_SECRET;
      continue;
    }
    if (b && bv !== undefined) bo[k] = mask(bv, isSecret, av, 1, 'before');
    if (a && av !== undefined) ao[k] = mask(av, isSecret, bv, 1, 'after');
  }
  const str = (x, present) => (present && Object.keys(x).length ? JSON.stringify(x) : '');
  return { before: str(bo, !!b), after: str(ao, !!a), changed };
}

/** 줄에 펼칠 칸만(logAudit({ ...auditChangeFields(전, 후) })). 바뀐 것이 없으면 빈 객체. */
export function auditChangeFields(before, after, o = {}) {
  const c = auditChange(before, after, o);
  return { ...(c.before ? { before: c.before } : {}), ...(c.after ? { after: c.after } : {}) };
}

/**
 * v3.111(반증 7): 등록부가 비밀을 가린 판본(hasPassword)만 돌려주는 저장 — 전 · 후 레코드가 둘 다 hasPassword:true 라 비밀번호만 바꾼
 *   저장이 '바뀐 것 없음' 으로 남았다(설계 '비밀 항목은 값 없이 「바뀜」 만 기록' 미달). 요청 본문에 비밀 칸이 실제 값으로 왔거나(자리표시 '********' · 빈 값 제외),
 *   저장이 접속처 변경으로 비밀을 버렸으면(droppedSecrets) 그 칸을 후 값에 '(바뀜)' 으로 더한다. 값은 싣지 않는다.
 * @param {{before?:string, after?:string}} fields auditChangeFields 결과
 * @param {object} body 요청 본문
 * @param {string[]} names 본문의 비밀 칸 이름
 * @param {string[]} [dropped] 저장이 버린 비밀 칸 이름
 */
export function withSecretChanges(fields, body, names, dropped = []) {
  const touched = [];
  for (const k of Array.isArray(names) ? names : []) {
    const v = body && typeof body === 'object' ? body[k] : undefined;
    // 반증 2차-5: 등록부는 빈 값이 아니면(자리표시 '********' 포함) 그대로 새 비밀번호로 저장한다 — 판정을 저장 동작과 맞춘다.
    if (typeof v === 'string' ? v !== '' : (v !== undefined && v !== null && v !== false)) touched.push(k);
  }
  for (const k of Array.isArray(dropped) ? dropped : []) if (typeof k === 'string' && !touched.includes(k)) touched.push(k);
  if (!touched.length) return fields;
  let after = {};
  try { after = fields?.after ? JSON.parse(fields.after) : {}; } catch { after = {}; }
  if (!isObj(after)) after = {};
  for (const k of touched) after[k] = CHANGED_SECRET;
  return { ...(fields?.before ? { before: fields.before } : {}), after: JSON.stringify(after) };
}
