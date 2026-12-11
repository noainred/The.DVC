/**
 * ossec/patterns.js — 탐지 패턴 판의 **형식 검사 · 견주기**(v3.78 안). **순수**.
 *
 * 설계 `docs/design/os-security/README.md` §5-7 · §10 D-02 · 결정 18 · 41. 기본 제공 판은 `builtin-patterns.json`(저장소 파일 — 바꾸려면 PR).
 *
 * 불변식 — 되돌리지 말 것:
 *  - **패턴은 자료다 — 명령이 아니다.** 이미 읽어 둔 값에 견주는 조건만 적는다. 패턴 값은 스크립트 글에 끼워 넣지 않는다(script.js 는 패턴을 모른다).
 *  - **견주기는 여섯 가지뿐**: eq · contains · startsWith · endsWith · in · (횟수 count). 자유 정규식 · 중첩 · 부정 · 앞뒤 순서는 없다(결정 18).
 *    '실패가 몰린 뒤의 성공' 같은 순서 조합은 패턴이 아니라 프로그램의 규칙표 몫이다(§5-7 끝 · D-34).
 *  - **받는 쪽이 다시 검사한다**(§5-7 불변식 ②): 판의 형식 · 상한 · 칸 이름 · 값 길이를 여기서 본다. 문서가 스스로 적은 상한(rules.limits)은
 *    믿지 않는다 — 상한은 이 파일의 상수다. 하나라도 틀리면 **판 전체를 거부**한다(반쯤 받아들이지 않는다).
 *  - 판 해시(sha256)는 전송 중 바뀐 것만 잡는다 — 만든 사람을 증명하지 않는다(§10 D-02 정정). 기본 제공 판은 저장소 · 릴리스 서명이 지킨다.
 */
import crypto from 'node:crypto';
import { SEVERITIES } from './catalog.js';

export const PATTERN_FORMAT = 'portal-os-security-patterns';
export const LIMITS = Object.freeze({ patterns: 500, conditions: 6, values: 40, valueLength: 200, samples: 20, sampleValueLength: 1000, textLength: 300, nameLength: 120 });
export const OPS = Object.freeze(['eq', 'contains', 'startsWith', 'endsWith', 'in']);
const STRING_OPS = new Set(['contains', 'startsWith', 'endsWith']);
export const KINDS = Object.freeze(['log', 'event', 'process', 'file', 'account', 'key', 'autostart']);
export const OSES = Object.freeze(['linux', 'windows', 'any']);
// 심각도는 항목 목록(catalog.js)과 같은 한 벌(반증 10회차 S10-11 — 두 파일에 같은 목록이 따로 있었고 catalog 쪽은 아무도 쓰지 않았다)
export { SEVERITIES };
export const GROUP_BY = Object.freeze(['source', 'account', 'target']);
/** 패턴이 견줄 수 있는 칸 — 수집기가 읽어 두는 값의 이름. 여기에 없는 칸을 쓰는 패턴은 판째 거부한다. */
export const FIELDS = Object.freeze([
  'log.line',
  'event.channel', 'event.id', 'event.groupSid', 'event.commandLine',
  'process.path', 'process.exeDeleted',
  'file.path', 'file.name', 'file.nonEmpty', 'file.inWebRoot', 'file.isNew', 'file.isNewSuid',
  'account.uid', 'account.name', 'account.passwordEmpty',
  'key.isNew', 'key.account',
  'autostart.command',
]);
const FIELD_SET = new Set(FIELDS);
const ID_RE = /^P-[A-Z]{3,5}-\d{4}$/;
const VERSION_RE = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;
// 값 글자: 줄바꿈 · 제어 문자 없음(로그 한 줄에 견주는 글자다)
const CTRL_RE = /[\u0000-\u001f\u007f]/;

const isScalar = (v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

function checkValue(v, op, where, errs) {
  if (STRING_OPS.has(op)) {
    if (typeof v !== 'string' || !v.length || v.length > LIMITS.valueLength || CTRL_RE.test(v)) errs.push(`${where}: ${op} 의 값은 1 ~ ${LIMITS.valueLength}자 글자여야 합니다`);
    return;
  }
  if (typeof v === 'string') {
    if (!v.length || v.length > LIMITS.valueLength || CTRL_RE.test(v)) errs.push(`${where}: 값 길이 · 글자가 틀렸습니다`);
  } else if (typeof v === 'number') {
    if (!Number.isFinite(v)) errs.push(`${where}: 수가 아닙니다`);
  } else if (typeof v !== 'boolean') errs.push(`${where}: 값은 글자 · 수 · 참거짓만`);
}

/**
 * 판 하나를 검사하고 정규화한다. 하나라도 틀리면 ok:false(판 전체 거부).
 * @returns {{ ok:true, version:string, sha256:string, patterns:object[] } | { ok:false, errors:string[] }}
 */
export function validatePatternDoc(doc, { rawText = null } = {}) {
  const errs = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, errors: ['판이 객체가 아닙니다'] };
  if (doc.format !== PATTERN_FORMAT || doc.v !== 1) errs.push('판 형식(format · v)이 아닙니다');
  if (typeof doc.version !== 'string' || !VERSION_RE.test(doc.version)) errs.push('판 번호 형식이 아닙니다');
  const list = doc.patterns;
  if (!Array.isArray(list)) return { ok: false, errors: [...errs, 'patterns 가 배열이 아닙니다'] };
  if (list.length > LIMITS.patterns) errs.push(`패턴이 ${list.length}개 — 상한 ${LIMITS.patterns}`);
  const seen = new Set();
  const out = [];
  for (const [i, p] of list.slice(0, LIMITS.patterns).entries()) {
    const at = `patterns[${i}]`;
    if (!p || typeof p !== 'object' || Array.isArray(p)) { errs.push(`${at}: 객체가 아닙니다`); continue; }
    const id = String(p.id ?? '');
    if (!ID_RE.test(id)) { errs.push(`${at}: 번호 형식이 아닙니다`); continue; }
    if (seen.has(id)) errs.push(`${id}: 번호가 겹칩니다`);
    seen.add(id);
    const name = str(p.name, LIMITS.nameLength + 1);
    if (!name || name.length > LIMITS.nameLength) errs.push(`${id}: 이름이 비었거나 깁니다`);
    if (!OSES.includes(p.os)) errs.push(`${id}: os 가 틀렸습니다`);
    if (!KINDS.includes(p.kind)) errs.push(`${id}: 종류가 틀렸습니다`);
    if (!SEVERITIES.includes(p.severity)) errs.push(`${id}: 심각도가 틀렸습니다`);
    const basis = str(p.basis, LIMITS.textLength + 1);
    if (!basis || basis.length > LIMITS.textLength) errs.push(`${id}: 만든 근거가 없거나 깁니다(근거 없는 패턴은 받지 않는다)`);
    const when = Array.isArray(p.when) ? p.when : null;
    if (!when || !when.length || when.length > LIMITS.conditions) { errs.push(`${id}: 조건은 1 ~ ${LIMITS.conditions}개`); continue; }
    const conds = [];
    for (const [j, c] of when.entries()) {
      const w = `${id}.when[${j}]`;
      if (!c || typeof c !== 'object' || Array.isArray(c)) { errs.push(`${w}: 객체가 아닙니다`); continue; }
      if (!FIELD_SET.has(c.field)) { errs.push(`${w}: 모르는 칸(${String(c.field).slice(0, 40)})`); continue; }
      if (!OPS.includes(c.op)) { errs.push(`${w}: 모르는 견주기(${String(c.op).slice(0, 20)}) — 정규식은 받지 않는다`); continue; }
      const hasV = Object.hasOwn(c, 'value'); const hasVs = Object.hasOwn(c, 'values');
      if (hasV === hasVs) { errs.push(`${w}: value · values 중 하나만`); continue; }
      const vals = hasVs ? c.values : [c.value];
      if (!Array.isArray(vals) || !vals.length || vals.length > LIMITS.values) { errs.push(`${w}: 값은 1 ~ ${LIMITS.values}개`); continue; }
      if (c.op === 'in' && !hasVs) errs.push(`${w}: in 은 values 로`);
      for (const [k, v] of vals.entries()) checkValue(v, c.op, `${w}.values[${k}]`, errs);
      conds.push(Object.freeze({ field: c.field, op: c.op, values: Object.freeze(vals.slice()) }));
    }
    let count = null;
    if (p.count != null) {
      const k = p.count;
      const min = k?.min; const win = k?.windowMin;
      if (!k || typeof k !== 'object' || !Number.isSafeInteger(min) || min < 1 || min > 100_000
        || (win != null && (!Number.isSafeInteger(win) || win < 1 || win > 10_080)) || !GROUP_BY.includes(k.groupBy)) errs.push(`${id}: 횟수 조건 형식이 틀렸습니다`);
      else count = Object.freeze({ min, windowMin: win ?? null, groupBy: k.groupBy });
    }
    const samples = { hit: [], miss: [] };
    for (const side of ['hit', 'miss']) {
      const arr = p.samples?.[side];
      if (!Array.isArray(arr) || !arr.length || arr.length > LIMITS.samples) { errs.push(`${id}: 표본(${side})은 1 ~ ${LIMITS.samples}개`); continue; }
      for (const [k, row] of arr.entries()) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) { errs.push(`${id}.samples.${side}[${k}]: 객체가 아닙니다`); continue; }
        const r = {};
        for (const [f, v] of Object.entries(row)) {
          if (!FIELD_SET.has(f) || !isScalar(v) || (typeof v === 'string' && v.length > LIMITS.sampleValueLength)) { errs.push(`${id}.samples.${side}[${k}]: 칸 · 값이 틀렸습니다`); break; }
          r[f] = v;
        }
        samples[side].push(Object.freeze(r));
      }
    }
    out.push(Object.freeze({
      id, name, os: p.os, kind: p.kind, severity: p.severity, when: Object.freeze(conds), count, basis,
      verified: str(p.verified, 80), falsePositive: str(p.falsePositive, LIMITS.textLength), needs: str(p.needs, LIMITS.textLength),
      samples: Object.freeze(samples),
    }));
  }
  if (errs.length) return { ok: false, errors: errs.slice(0, 50) };
  const sha256 = crypto.createHash('sha256').update(rawText != null ? String(rawText) : JSON.stringify(doc)).digest('hex');
  return { ok: true, version: doc.version, sha256, patterns: Object.freeze(out) };
}

function condHolds(c, row) {
  if (!Object.hasOwn(row, c.field)) return false;
  const v = row[c.field];
  switch (c.op) {
    case 'eq': return c.values.some((x) => x === v);
    case 'in': return c.values.includes(v);
    case 'contains': return typeof v === 'string' && c.values.some((x) => v.includes(x));
    case 'startsWith': return typeof v === 'string' && c.values.some((x) => v.startsWith(x));
    case 'endsWith': return typeof v === 'string' && c.values.some((x) => v.endsWith(x));
    default: return false;
  }
}
/** 한 줄(읽어 둔 값 묶음)이 패턴의 조건을 모두 만족하는가. 횟수 조건은 부르는 쪽이 센다. */
export const matchPattern = (p, row) => !!row && typeof row === 'object' && p.when.every((c) => condHolds(c, row));

/** 표본 자기 검사 — 걸려야 하는데 안 걸리거나, 걸리면 안 되는데 걸린 표본. 빈 배열이면 통과. */
export function selfCheck(patterns) {
  const bad = [];
  for (const p of patterns) {
    p.samples.hit.forEach((r, i) => { if (!matchPattern(p, r)) bad.push({ id: p.id, side: 'hit', index: i }); });
    p.samples.miss.forEach((r, i) => { if (matchPattern(p, r)) bad.push({ id: p.id, side: 'miss', index: i }); });
  }
  return bad;
}
