/**
 * ossec/parse.js — 점검 스크립트 출력 해석(v3.78 안). **순수** — 대상에서 온 글자는 전부 믿지 않는다.
 *
 * 규칙(루트 CLAUDE.md '엣지가 보낸 것은 정제한다' · '정규식' 절과 같은 이유):
 *  - 길이를 먼저 자른다(전체 · 줄 · 값) — 그 뒤에 앵커 있는 짧은 정규식만 쓴다(무제한 반복 없음).
 *  - 아는 것만 받는다: 그 OS 의 항목 번호(catalog) · 정한 칸 이름 형식 · 정한 오류 코드. 모르는 줄은 버리고 **센다**.
 *  - 값의 제어 문자는 지우고, 표 계산 프로그램이 식으로 읽을 머리 글자(= + - @)는 화면 · 내보내기 쪽이 다시 막는다(여기서는 글자를 바꾸지 않는다).
 *  - 머리 줄의 회차 표지(nonce)가 이번 회차와 다르면 출력 전체를 버린다 — 다른 회차의 결과 파일을 이번 결과로 읽지 않게.
 */
import { checksFor } from './catalog.js';

export const OUT_MAX_CHARS = 64_000;
export const LINE_MAX_CHARS = 700;
export const LINES_MAX = 600;
export const VALUE_MAX_CHARS = 300;
export const ERROR_CODES = Object.freeze(['perm', 'nocmd', 'fail', 'timeout']);
const FIELD_RE = /^[a-z][a-z0-9_]{0,23}$/;
const HEAD_KV_RE = /^([a-z]{1,12})=([A-Za-z0-9._-]{0,64})$/;
// 제어 문자(탭 · 줄바꿈 포함)와 유니코드 방향 제어 문자 — 화면에서 글자 순서를 뒤집어 보이게 하는 글자(U+202A~202E · U+2066~2069)도 지운다.
const CTRL_RE = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g;

/** 제어 문자를 지우고 max 글자로 — 값(VALUE_MAX_CHARS)과 회차 노트(service/handlers.js RUN_NOTE_MAX — 8회차)가 같은 정제를 쓴다. */
export const cleanTextMax = (s, max) => String(s ?? '').slice(0, max * 2).replace(CTRL_RE, ' ').replace(/ {2,}/g, ' ').trim().slice(0, max);
export const cleanValue = (s) => cleanTextMax(s, VALUE_MAX_CHARS);

/**
 * @param {string} stdout
 * @param {{ os:'linux'|'windows', nonce:string }} o
 * @returns {{ ok:boolean, reason?:string, header:object|null, items:Object<string,{fields:Object<string,string>, error:string|null, na:boolean}>, end:boolean, ignored:number, truncated:boolean }}
 */
export function parseOutput(stdout, { os, nonce }) {
  const known = new Set(checksFor(os).map((c) => c.id));
  const raw = String(stdout ?? '');
  const truncated = raw.length > OUT_MAX_CHARS;
  const body = raw.slice(0, OUT_MAX_CHARS);
  const lines = body.split(/\r?\n/, LINES_MAX + 1);
  const out = { ok: false, header: null, items: {}, end: false, ignored: 0, truncated: truncated || lines.length > LINES_MAX };
  // 마지막 줄이 줄바꿈 없이 끝났으면 잘린 줄일 수 있다(도는 중인 출력 파일을 읽음 · 길이 상한에서 자름) — **항목 줄(V · E · N)이면 버리고 센다**
  // (반증 10회차 R-D1: 'lockout 10' 이 'lockout 1' 로 잘리면 통과였다). 다 받은 출력은 늘 줄바꿈으로 끝난다(스크립트의 o · OssecOut 이 줄마다 줄바꿈).
  // 머리(H) · END 줄은 둔다 — 잘린 머리는 표지 · OS 가 맞지 않아 버려지거나 관리자 여부가 '모름' 이 될 뿐 판정을 만들지 않는다(겹침 줄 'busy=1' 만 오는 출력).
  if (lines.length <= LINES_MAX && body !== '' && !body.endsWith('\n')) {
    const tail = lines[lines.length - 1].slice(0, LINE_MAX_CHARS).replace(/^\uFEFF{1,4}/, '');
    if (/^OSSEC1 [VEN] /.test(tail)) { lines.pop(); out.ignored += 1; }
  }
  const item = (id) => {
    if (!Object.hasOwn(out.items, id)) out.items[id] = { fields: {}, error: null, na: false };
    return out.items[id];
  };
  for (const full of lines.slice(0, LINES_MAX)) {
    // 줄 머리의 BOM(U+FEFF)을 뗀다 — Windows PowerShell 이 리디렉션 출력 맨 앞에 붙이면 머리 줄을 못 찾아 Windows 대상 전부가 못 읽음이 된다
    // (붙는지는 실기로 확인하지 못함 — 방어 · dbg1 f1-11). 길이를 자른 뒤 앵커 있는 짧은 반복만.
    const line = full.slice(0, LINE_MAX_CHARS).replace(/^\uFEFF{1,4}/, '');
    if (!line.startsWith('OSSEC1 ')) { if (line.trim()) out.ignored += 1; continue; }
    const rest = line.slice(7);
    const kind = rest.slice(0, 2);
    if (rest === 'END') { out.end = true; continue; }
    if (kind === 'H ') {
      if (out.header) { out.ignored += 1; continue; }   // 머리는 한 번만 — 둘째 머리(위조 시도)는 버린다
      const h = {};
      for (const tok of rest.slice(2).split(' ', 12)) {
        const m = HEAD_KV_RE.exec(tok);
        if (m && !Object.hasOwn(h, m[1])) h[m[1]] = m[2];
      }
      out.header = h;
      continue;
    }
    if (!out.header) { out.ignored += 1; continue; }   // 머리 앞의 줄은 받지 않는다
    if (kind === 'V ') {
      const body = rest.slice(2);
      const sp1 = body.indexOf(' ');
      const id = sp1 > 0 ? body.slice(0, sp1) : '';
      const after = sp1 > 0 ? body.slice(sp1 + 1) : '';
      const sp2 = after.indexOf(' ');
      const field = sp2 >= 0 ? after.slice(0, sp2) : after;
      const value = sp2 >= 0 ? after.slice(sp2 + 1) : '';
      if (!known.has(id) || !FIELD_RE.test(field)) { out.ignored += 1; continue; }
      const it = item(id);
      if (Object.hasOwn(it.fields, field)) { out.ignored += 1; continue; }   // 같은 칸을 두 번 — 처음 값만
      it.fields[field] = cleanValue(value);
      continue;
    }
    if (kind === 'E ') {
      const [id, code] = rest.slice(2).split(' ', 2);
      if (!known.has(id) || !ERROR_CODES.includes(code)) { out.ignored += 1; continue; }
      const it = item(id);
      if (!it.error) it.error = code;
      continue;
    }
    if (kind === 'N ') {
      const id = rest.slice(2).trim();
      if (!known.has(id)) { out.ignored += 1; continue; }
      item(id).na = true;
      continue;
    }
    out.ignored += 1;
  }
  const h = out.header;
  if (!h) return { ...out, reason: 'no-header' };
  if (h.nonce !== nonce) return { ...out, items: {}, reason: 'nonce-mismatch' };
  if (h.busy === '1') return { ...out, items: {}, reason: 'busy' };
  if (h.os !== os) return { ...out, items: {}, reason: 'os-mismatch' };
  return { ...out, ok: true };
}

/** 머리 줄이 없을 때 — 오류 출력으로 이유를 가른다(지어내지 않는다: 모르면 'unknown'). */
export function classifyNoOutput(stderr = '') {
  const s = String(stderr).slice(0, 4000).toLowerCase();
  if (!s.trim()) return 'empty';
  if (s.includes('execution policy') || s.includes('executionpolicy') || s.includes('is not digitally signed') || s.includes('running scripts is disabled')) return 'execution-policy';
  if (s.includes('not recognized') || s.includes('not found') || s.includes('no such file')) return 'missing-shell';
  if (s.includes('permission denied') || s.includes('access is denied')) return 'permission';
  return 'unknown';
}

/** 머리 줄이 말하는 실행 권한 — Linux uid 0 · Windows 관리자면 true, 모르면 null. */
export function runAsAdmin(header) {
  if (!header) return null;
  if (header.os === 'linux') return header.uid === '0' ? true : (/^\d+$/.test(header.uid || '') ? false : null);
  if (header.os === 'windows') return header.admin === '1' ? true : (header.admin === '0' ? false : null);
  return null;
}
