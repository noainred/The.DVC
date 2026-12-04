/**
 * secfeed/bundleDoc.js — 보안 자료 꾸러미(secfeed-bundle)의 **이름 · 포인터 · 본체 형식 · 검증**(순수 · v3.79 · 설계 docs/design/secfeed-bundle/README.md §4).
 *
 * 만드는 쪽(CI — packaging/secfeed-bundle/build.mjs · scripts/secfeed-bundle-sign.mjs)과 받는 쪽(포탈 — secfeed/service.js)이 **같은 코드**로 본다.
 *
 * 파일(릴리스 태그 `secfeed-bundle`):
 *   secfeed-<판>.json.gz          본체 — 줄 단위 JSON(gzip). 첫 줄 머리 · 그 뒤 한 줄 = 한 항목(`t` 로 묶음 이름)
 *   secfeed-<판>.manifest.json    서명 manifest — upgrade/signatureCore.js 형식 · **전용 키**(secfeed-signing-keys.json — 포탈 릴리스 키와 겹치면 거부)
 *   secfeed-v<형식 판>.json       형식 판별 최신 포인터(서명 없음 — 가리키기만 한다. 믿는 것은 manifest 서명과 해시 대조다)
 *   secfeed-NOTICE.txt            출처별 저작권 · 허가 고지(Apache-2.0 · MIT 의 고지 유지 조건)
 * 판 = `<형식 판>.<YYYYMMDD>.<실행 번호>`(서명 코어의 x.y.z 규칙) — 첫 조각이 이 파일의 FORMAT_V 가 아니면 받지 않는다(다른 제품의 manifest 를 거른다).
 *
 * 불변식 — 되돌리지 말 것:
 *  - **선언적 자료만**: 명령 · 스크립트 · 정규식을 싣지 않는다. 받는 쪽은 아는 필드만 꺼내고(모르는 필드는 버림) 타입 · 길이 · 개수 상한을 여기 상수로 건다 —
 *    꾸러미가 스스로 적은 상한은 믿지 않는다. 선언한 필드가 하나라도 틀리면 **꾸러미 전체를 거부**한다(반쯤 받아들이지 않는다).
 *  - 압축 해제는 `maxOutputLength`(docs/rules/security-api.md '압축 해제에는 예외 없이') · 비동기(스레드 풀 — 이벤트 루프를 막지 않는다) · 깨진 UTF-8 거부.
 *  - 줄 해석 사이에 시간 기준 양보(호출부가 `yielder` 를 넘긴다 — 루트 CLAUDE.md '요청 경로의 큰 집계는 조각 + 시간 기준 양보').
 *  - 외부 입력에 앵커 없는 무제한 반복 정규식 금지 — 아래 정규식은 전부 앵커 + 길이 상한(길이를 먼저 본다).
 *  - 모르는 줄 종류(`t`)는 **세고 버린다**(같은 형식 판에서 새 묶음을 더해도 옛 포탈이 거부하지 않게) — 형식이 바뀌면 FORMAT_V 를 올린다.
 */
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { verifyEnvelopeText, matchArtifact, VERSION_RE, MANIFEST_MAX_BYTES } from '../upgrade/signatureCore.js';

const gunzipAsync = promisify(zlib.gunzip);

export const BUNDLE_TAG = 'secfeed-bundle';
/** 형식 판 — 받는 쪽이 읽지 못하게 바뀔 때만 올린다(올릴 때는 포탈 릴리스가 먼저 · 전환 기간 두 형식 병행 게시 — 설계 §4-1). */
export const FORMAT_V = 1;
export const HEAD_FORMAT = 'portal-secfeed-bundle';
export const POINTER_FORMAT = 'portal-secfeed-pointer';
export const pointerName = (fv = FORMAT_V) => `secfeed-v${fv}.json`;
export const bodyName = (v) => `secfeed-${v}.json.gz`;
export const manifestName = (v) => `secfeed-${v}.manifest.json`;
export const NOTICE_NAME = 'secfeed-NOTICE.txt';
export const BODY_NAME_RE = /^secfeed-(\d{1,9}\.\d{1,9}\.\d{1,9})\.json\.gz$/;

/** 받는 쪽 상한 — 실측 근거(2026-12-04): KEV 전량 원본 1,907,769 바이트 · gzip 204,695 바이트 · 1,810건. */
export const LIMITS = Object.freeze({
  pointerBytes: 8192,
  manifestBytes: MANIFEST_MAX_BYTES,
  bodyGzBytes: 8 * 1024 * 1024,
  bodyBytes: 32 * 1024 * 1024,
  lineChars: 16_384,
  lines: 12_000,
  kev: 5000,
  eol: 2000,
  rmm: 2000,
  rmmFiles: 40,
  refs: 8,
  sources: 64,
  notices: 16,
  unknownLines: 2000,
  errors: 20,
});
const STR = Object.freeze({ id: 64, name: 300, text: 2000, url: 500, short: 120, notice: 600 });

/* ───────── 판 ───────── */

/** 이 형식의 꾸러미 판인가(x.y.z · 첫 조각 = FORMAT_V · 둘째 = 달력에 있는 YYYYMMDD). */
export function isBundleVersion(v) {
  const s = String(v ?? '');
  if (s.length > 32 || !VERSION_RE.test(s)) return false;
  const [f, d] = s.split('.');
  if (Number(f) !== FORMAT_V || !/^\d{8}$/.test(d)) return false;
  return isCalendarDate(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`);
}
/** 판 비교(숫자 조각) — a > b 면 양수. 형식이 아니면 NaN. */
export function cmpVersion(a, b) {
  if (!VERSION_RE.test(String(a ?? '')) || !VERSION_RE.test(String(b ?? ''))) return NaN;
  const x = String(a).split('.').map(Number); const y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if (x[i] !== y[i]) return x[i] - y[i]; }
  return 0;
}
/** 만드는 쪽 — 판 이름(UTC 날짜 · 실행 번호). */
export function versionFor({ date = new Date(), run }) {
  const n = Number(run);
  if (!Number.isSafeInteger(n) || n < 0 || n > 999_999_999) throw new Error(`실행 번호가 틀렸습니다: ${run}`);
  const d = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`;
  const v = `${FORMAT_V}.${d}.${n}`;
  if (!isBundleVersion(v)) throw new Error(`판 이름을 만들지 못했습니다: ${v}`);
  return v;
}

/* ───────── 값 판정 ───────── */

const CTRL_RE = /[\u0000-\u001f\u007f]/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const CVE_RE = /^CVE-\d{4}-\d{4,7}$/;
const SRC_ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const PRODUCT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const CYCLE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const LATEST_RE = /^[A-Za-z0-9][A-Za-z0-9 ._+()-]{0,63}$/;
const LICENSE_RE = /^[A-Za-z0-9][A-Za-z0-9.+-]{0,39}$/;
const UPSTREAM_RE = /^[A-Za-z0-9][A-Za-z0-9 ._:+-]{0,63}$/;
/** 실행 파일 이름(소문자) — 고정 문자열 비교에만 쓴다. 와일드카드(*) · 경로 구분자 없음. */
export const FILE_NAME_RE = /^[a-z0-9][a-z0-9 ._()+-]{0,99}$/;
// https 만 · 호스트는 글자 · 숫자 · 점 · 하이픈 · 경로에 공백 · 따옴표 · 꺾쇠 · 역슬래시 · 백틱 없음(길이는 먼저 본다)
const URL_RE = /^https:\/\/[A-Za-z0-9.-]{1,253}(?::\d{1,5})?(?:\/[^\s"'<>\\`]*)?$/;

export function isCalendarDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
export function isHttpsUrl(s) { return typeof s === 'string' && s.length <= STR.url && !CTRL_RE.test(s) && URL_RE.test(s); }
const isText = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max && !CTRL_RE.test(s) && s.trim() === s;

/**
 * 객체 하나를 칸 규칙(spec)으로 정규화한다. 선언한 칸만 꺼내고 모르는 칸은 버린다. 틀리면 errs 에 넣는다.
 * spec: { 칸: [종류, 옵션] } — 종류: text · re · date · iso · url · int · bool · enum · dateOrBool · list
 */
function pick(o, spec, where, errs) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) { errs.push(`${where}: 객체가 아닙니다`); return null; }
  const out = {};
  for (const [k, [kind, opt = {}]] of Object.entries(spec)) {
    const v = Object.hasOwn(o, k) ? o[k] : undefined;
    const missing = v === undefined || v === null;
    if (missing) {
      if (opt.req) errs.push(`${where}.${k}: 값이 없습니다`);
      else out[k] = kind === 'list' ? [] : null;
      continue;
    }
    let ok = true; let val = v;
    switch (kind) {
      case 'text': ok = isText(v, opt.max || STR.name); break;
      case 're': ok = typeof v === 'string' && v.length <= (opt.max || 64) && opt.re.test(v); break;
      case 'date': ok = isCalendarDate(v); break;
      case 'iso': ok = typeof v === 'string' && v.length <= 40 && ISO_RE.test(v) && !Number.isNaN(Date.parse(v)); break;
      case 'url': ok = isHttpsUrl(v); break;
      case 'int': ok = Number.isSafeInteger(v) && v >= 0 && v <= (opt.max ?? 1e9); break;
      case 'bool': ok = typeof v === 'boolean'; break;
      case 'enum': ok = opt.values.includes(v); break;
      case 'dateOrBool': ok = typeof v === 'boolean' || isCalendarDate(v); break;
      case 'list': {
        if (!Array.isArray(v) || v.length > opt.max) { ok = false; break; }
        const seen = new Set();
        for (const x of v) {
          if (!opt.item(x) || seen.has(x)) { ok = false; break; }
          seen.add(x);
        }
        val = [...v];
        break;
      }
      default: ok = false;
    }
    if (!ok) errs.push(`${where}.${k}: 형식이 틀렸습니다`);
    else out[k] = val;
  }
  return out;
}

const SOURCE_SPEC = Object.freeze({
  id: ['re', { re: SRC_ID_RE, max: 48, req: true }],
  name: ['text', { max: STR.short, req: true }],
  home: ['url'],
  license: ['re', { re: LICENSE_RE, max: 40 }],
  ok: ['bool', { req: true }],
  fetchedAt: ['iso'],
  lastOkAt: ['iso'],
  count: ['int', { req: true, max: 100_000 }],
  dropped: ['int', { max: 1_000_000 }],
  upstream: ['re', { re: UPSTREAM_RE, max: 64 }],
  stale: ['bool'],
  reason: ['text', { max: 300 }],
});
const NOTICE_SPEC = Object.freeze({
  source: ['re', { re: SRC_ID_RE, max: 48, req: true }],
  license: ['re', { re: LICENSE_RE, max: 40, req: true }],
  text: ['text', { max: STR.notice, req: true }],
});
const KEV_SPEC = Object.freeze({
  cve: ['re', { re: CVE_RE, max: 20, req: true }],
  vendor: ['text', { max: STR.name, req: true }],
  product: ['text', { max: STR.name, req: true }],
  name: ['text', { max: STR.name, req: true }],
  added: ['date', { req: true }],
  due: ['date'],
  ransomware: ['enum', { values: ['known', 'unknown'], req: true }],
  desc: ['text', { max: STR.text }],
  action: ['text', { max: STR.text }],
  refs: ['list', { max: LIMITS.refs, item: isHttpsUrl }],
});
const EOL_SPEC = Object.freeze({
  product: ['re', { re: PRODUCT_RE, max: 48, req: true }],
  cycle: ['re', { re: CYCLE_RE, max: 32, req: true }],
  label: ['text', { max: STR.short }],
  released: ['date'],
  activeEnd: ['dateOrBool'],
  eol: ['dateOrBool'],
  latest: ['re', { re: LATEST_RE, max: 64 }],
  ref: ['url'],
});
const RMM_SPEC = Object.freeze({
  name: ['text', { max: STR.short, req: true }],
  category: ['enum', { values: ['RMM', 'RAT'], req: true }],
  files: ['list', { max: LIMITS.rmmFiles, item: (x) => typeof x === 'string' && x.length <= 100 && FILE_NAME_RE.test(x) }],
});
/** 묶음(줄 종류) → [칸 규칙 · 상한 · 겹침 열쇠]. 여기 없는 종류는 세고 버린다. */
const KINDS = Object.freeze({
  kev: { spec: KEV_SPEC, max: LIMITS.kev, key: (x) => x.cve },
  eol: { spec: EOL_SPEC, max: LIMITS.eol, key: (x) => `${x.product}\u0000${x.cycle}` },
  rmm: { spec: RMM_SPEC, max: LIMITS.rmm, key: (x) => x.name.toLowerCase() },
});
export const ITEM_KINDS = Object.freeze(Object.keys(KINDS));

/** 머리 줄 정규화. @returns {{ head } | { errors }} */
export function normHead(o, version) {
  const errs = [];
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { errors: ['머리: 객체가 아닙니다'] };
  if (o.t !== 'head') errs.push('머리: 첫 줄이 머리(t=head)가 아닙니다');
  if (o.format !== HEAD_FORMAT || o.v !== FORMAT_V) errs.push('머리: 형식(format · v)이 아닙니다');
  if (o.version !== version) errs.push(`머리: 판(${String(o.version).slice(0, 32)})이 파일 판(${version})과 다릅니다`);
  if (typeof o.builtAt !== 'string' || !ISO_RE.test(o.builtAt)) errs.push('머리: 만든 시각(builtAt) 형식이 틀렸습니다');
  const sources = []; const notices = [];
  if (!Array.isArray(o.sources) || !o.sources.length || o.sources.length > LIMITS.sources) errs.push('머리: 출처 목록(sources)이 비었거나 너무 깁니다');
  else {
    const ids = new Set();
    o.sources.forEach((s, i) => {
      const r = pick(s, SOURCE_SPEC, `출처[${i}]`, errs);
      if (!r) return;
      if (ids.has(r.id)) errs.push(`출처[${i}]: 같은 id(${r.id})가 두 번 있습니다`);
      ids.add(r.id);
      sources.push({ ...r, dropped: r.dropped ?? 0, stale: r.stale === true });
    });
  }
  if (o.notices != null) {
    if (!Array.isArray(o.notices) || o.notices.length > LIMITS.notices) errs.push('머리: 고지 목록(notices)이 너무 깁니다');
    else o.notices.forEach((n, i) => { const r = pick(n, NOTICE_SPEC, `고지[${i}]`, errs); if (r) notices.push(r); });
  }
  if (errs.length) return { errors: errs };
  return { head: { format: HEAD_FORMAT, v: FORMAT_V, version, builtAt: o.builtAt, sources, notices } };
}

/** 항목 한 줄 정규화(t 를 뺀 칸). 모르는 종류면 { unknown: true }. */
export function normItem(o, where = '항목') {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { errors: [`${where}: 객체가 아닙니다`] };
  const k = KINDS[o.t];
  if (!k || !Object.hasOwn(KINDS, o.t)) return { unknown: true };
  const errs = [];
  const r = pick(o, k.spec, `${where}(${o.t})`, errs);
  return errs.length ? { errors: errs } : { kind: o.t, item: r };
}

/* ───────── 본체(만들기 · 읽기) ───────── */

/** 만드는 쪽 — 정규화된 문서를 줄 단위 글로. 항목은 열쇠 순으로 정렬(같은 자료 = 같은 바이트). */
export function encodeBody(doc) {
  const lines = [JSON.stringify({ t: 'head', format: HEAD_FORMAT, v: FORMAT_V, version: doc.version, builtAt: doc.builtAt, sources: doc.sources, notices: doc.notices || [] })];
  for (const kind of ITEM_KINDS) {
    const items = [...(doc[kind] || [])].sort((a, b) => (KINDS[kind].key(a) < KINDS[kind].key(b) ? -1 : KINDS[kind].key(a) > KINDS[kind].key(b) ? 1 : 0));
    for (const it of items) lines.push(JSON.stringify({ t: kind, ...it }));
  }
  return `${lines.join('\n')}\n`;
}
/** 만드는 쪽 — gzip(머리의 시각 칸은 0 이라 같은 글이면 같은 바이트). */
export const gzipBody = (text) => zlib.gzipSync(Buffer.from(text, 'utf8'), { level: 9 });

const fail = (code, reason, extra = {}) => ({ ok: false, code, reason, ...extra });

/**
 * 본체(gzip 바이트)를 풀고 줄마다 정규화한다. 선언한 칸이 하나라도 틀리면 전체 거부.
 * @param {Buffer} gz
 * @param {{ version: string, yielder?: () => Promise<any> }} o
 * @returns {Promise<{ ok:true, doc, stats } | { ok:false, code, reason, errors? }>}
 */
export async function parseBody(gz, { version, yielder = null } = {}) {
  if (!Buffer.isBuffer(gz)) return fail('body', '본체가 바이트가 아닙니다');
  if (!isBundleVersion(version)) return fail('version', '꾸러미 판 형식이 아닙니다');
  if (gz.length > LIMITS.bodyGzBytes) return fail('too-big', `본체가 상한(${LIMITS.bodyGzBytes}바이트)보다 큽니다`);
  let raw;
  try { raw = await gunzipAsync(gz, { maxOutputLength: LIMITS.bodyBytes }); } catch (e) {
    return e?.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength|too large/i.test(String(e?.message || ''))
      ? fail('too-big', `푼 본체가 상한(${LIMITS.bodyBytes}바이트)보다 큽니다`)
      : fail('body', '본체를 풀지 못했습니다(gzip 아님 · 손상)');
  }
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { return fail('body', '본체가 UTF-8 이 아닙니다'); }
  raw = null;
  if (!text.endsWith('\n')) return fail('body', '본체가 줄바꿈으로 끝나지 않습니다(잘린 파일)');
  const lines = text.slice(0, -1).split('\n');
  text = null;
  if (lines.length > LIMITS.lines + 1) return fail('too-big', `줄 수가 상한(${LIMITS.lines})보다 많습니다`);
  const parseLine = (s, i) => {
    if (s.length > LIMITS.lineChars) return { err: `${i + 1}째 줄이 상한(${LIMITS.lineChars}자)보다 깁니다` };
    try { return { v: JSON.parse(s) }; } catch { return { err: `${i + 1}째 줄이 JSON 이 아닙니다` }; }
  };
  const h = parseLine(lines[0] || '', 0);
  if (h.err) return fail('format', h.err);
  const nh = normHead(h.v, version);
  if (nh.errors) return fail('format', nh.errors[0], { errors: nh.errors.slice(0, LIMITS.errors) });
  const doc = { ...nh.head };
  for (const kind of ITEM_KINDS) doc[kind] = [];
  const keys = Object.fromEntries(ITEM_KINDS.map((k) => [k, new Set()]));
  const errors = []; let unknown = 0;
  for (let i = 1; i < lines.length; i++) {
    if (yielder) await yielder();
    const p = parseLine(lines[i], i);
    if (p.err) { errors.push(p.err); break; }
    const n = normItem(p.v, `${i + 1}째 줄`);
    if (n.unknown) { if (++unknown > LIMITS.unknownLines) { errors.push('모르는 줄이 너무 많습니다'); break; } continue; }
    if (n.errors) { errors.push(...n.errors); if (errors.length >= LIMITS.errors) break; continue; }
    const list = doc[n.kind];
    if (list.length >= KINDS[n.kind].max) { errors.push(`${n.kind} 항목이 상한(${KINDS[n.kind].max})보다 많습니다`); break; }
    const key = KINDS[n.kind].key(n.item);
    if (keys[n.kind].has(key)) { errors.push(`${i + 1}째 줄: 같은 ${n.kind} 항목이 두 번 있습니다`); if (errors.length >= LIMITS.errors) break; continue; }
    keys[n.kind].add(key);
    list.push(n.item);
  }
  if (errors.length) return fail('format', errors[0], { errors: errors.slice(0, LIMITS.errors) });
  const stats = { ...Object.fromEntries(ITEM_KINDS.map((k) => [k, doc[k].length])), unknown };
  return { ok: true, doc, stats };
}

/* ───────── 포인터 ───────── */

/** 서명 스크립트가 쓰는 포인터(순수). */
export function buildPointer({ version, body, builtAt }) {
  return { format: POINTER_FORMAT, v: FORMAT_V, version, builtAt, body: { name: bodyName(version), size: body.size, sha256: body.sha256 }, manifest: manifestName(version) };
}
/** 포인터 판정 — 형식이 맞지 않으면 사유 글. */
export function pointerIssue(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return '포인터가 객체가 아닙니다';
  if (p.format !== POINTER_FORMAT || p.v !== FORMAT_V) return '포인터 형식이 아닙니다';
  if (!isBundleVersion(p.version)) return '꾸러미 판 형식이 아닙니다';
  const b = p.body;
  if (!b || b.name !== bodyName(p.version) || !Number.isSafeInteger(b.size) || b.size <= 0 || !SHA_RE.test(String(b.sha256 || ''))) return '포인터의 본체 항목이 틀렸습니다';
  if (b.size > LIMITS.bodyGzBytes) return '본체가 상한보다 큽니다';
  if (p.manifest !== manifestName(p.version)) return '포인터의 manifest 이름이 틀렸습니다';
  return '';
}

/* ───────── 검증(서명 + 해시 + 형식) ───────── */

export const sha256Of = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/**
 * 서명 manifest 만 먼저 본다(본체를 받기 전 — 포인터의 크기 · 해시와 대조). 본체를 받은 뒤에는 verifyBundle 을 다시 부른다.
 * @returns {{ ok:true, version, keyId } | { ok:false, code, reason }}
 */
export function verifyManifestFor(manifestText, trust, { name, size, sha256, expectVersion = null } = {}) {
  if (typeof manifestText !== 'string' && !Buffer.isBuffer(manifestText)) return fail('manifest-missing', '서명 manifest 가 없습니다');
  if (Buffer.byteLength(manifestText) > LIMITS.manifestBytes) return fail('manifest', '서명 manifest 가 상한보다 큽니다');
  const v = verifyEnvelopeText(manifestText, trust);
  if (!v.ok) return fail(v.code, `꾸러미 서명을 확인하지 못했습니다 — ${v.reason}`);
  const version = v.manifest.version;
  if (!isBundleVersion(version)) return fail('not-secfeed', `이 꾸러미 형식의 판이 아닙니다(${String(version).slice(0, 32)}) — 다른 제품의 manifest 입니다`);
  if (expectVersion != null && expectVersion !== version) return fail('version-mismatch', `manifest 판(${version})이 기대한 판(${String(expectVersion).slice(0, 32)})과 다릅니다`);
  const m = matchArtifact(v.manifest, { name: name || bodyName(version), kind: 'other', size, sha256, expectVersion: version });
  if (!m.ok) return fail(m.code, `꾸러미 대조 실패 — ${m.reason}`);
  return { ok: true, version, keyId: v.keyId };
}

/**
 * 받은 두 파일(본체 gzip · manifest 글)을 대조한다 — 서명 · 판 · 본체 이름 · 크기 · sha256 · 형식. 하나라도 틀리면 거부(경고 폴백 없음).
 * @param {{ manifestText: string|Buffer, body: Buffer, expectVersion?: string|null }} got
 * @param trust signatureCore mergeTrust 결과(전용 신뢰 키 — secfeed/trust.js)
 * @returns {Promise<{ ok:true, version, keyId, sha256, size, doc, stats } | { ok:false, code, reason }>}
 */
export async function verifyBundle({ manifestText, body, expectVersion = null }, trust, { yielder = null } = {}) {
  if (!Buffer.isBuffer(body)) return fail('body', '본체가 없습니다');
  if (body.length > LIMITS.bodyGzBytes) return fail('too-big', `본체가 상한(${LIMITS.bodyGzBytes}바이트)보다 큽니다`);
  const sha256 = sha256Of(body);
  // 판은 manifest 에서 읽는다 — 본체 이름은 그 판으로 만든다(파일로 올린 이름을 믿지 않는다)
  const m = verifyManifestFor(manifestText, trust, { size: body.length, sha256, expectVersion });
  if (!m.ok) return m;
  const p = await parseBody(body, { version: m.version, yielder });
  if (!p.ok) return p;
  return { ok: true, version: m.version, keyId: m.keyId, sha256, size: body.length, doc: p.doc, stats: p.stats };
}
