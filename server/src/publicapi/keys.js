/**
 * 외부 연동 API 키 저장소 (v2.562) — 다른 포탈이 이 포탈의 조회 API 를 읽을 수 있게 하는 인증.
 *
 * ⚠⚠ **왜 기존 토큰을 재사용하지 않는가**(설계의 중심):
 *  · 세션 토큰은 TTL 8시간(`config.js:282` `AUTH_TOKEN_TTL`)이고 admin·operator 는 OTP 전용이라
 *    `passwordHash` 가 삭제된다(`auth/auth.js:478`) — **비밀번호로 프로그램 로그인이 구조적으로
 *    불가능**하고 OTP 코드는 사람이 앱에서 봐야 하므로 자동화가 안 된다.
 *  · `CENTRAL_TOKEN`·`COLLECTOR_TOKEN` 은 엣지↔중앙 프로토콜 전용이고 **범위를 좁힐 축이 없다** —
 *    재사용하면 외부 포탈이 전 법인 수집 데이터와 설정 배포 경로를 얻는다.
 *  그래서 **별도 이름공간의 키**를 둔다. 이 키는 조회만 하고, 허용 목록 밖은 무엇도 못 본다.
 *
 * ⚠⚠ **평문을 저장하지 않는다.** 저장하는 것은 `sha256(키)` 와 앞 8자 지문(`tokenFingerprint`)
 * 뿐이다. 발급 순간 **1회만** 평문을 돌려주고 그 뒤에는 어떤 API·화면·로그에도 나오지 않는다
 * (v2.560 토큰 점검과 같은 규약 — 전체 해시를 돌려주는 export 도 만들지 않는다).
 * ⚠ 그래서 **키를 잃으면 재발급밖에 없다** — 화면이 그 사실을 먼저 말한다.
 *
 * ⚠ 파일은 `SECRET_FILES` 등록 + `.gitignore` **둘 다** 해야 한다(v2.500 M4 · v2.535 규약).
 *   봉인해도 이름·지문·허용목록은 평문으로 남으므로 두 조치가 별개다.
 *
 * 범위 축 셋을 **모두** 갖는다(하나라도 빠지면 '전부 열림' 이 된다):
 *   ① `groups` — 허용 분류(거부 기본값. `allowlist.js` 가 소유)
 *   ② `vcenters` — vCenter scope(빈 배열 = 전체. 기존 `scopedVcenterIds` 와 같은 의미)
 *   ③ `expiresAt` — 만료(없으면 무기한이고 화면이 경고한다)
 * 쓰기 축(사용자 컨펌 시안 `docs/design/public-api-write/` — 기본은 전부 빈 값 = 조회 전용): `writeActions`(고른 동작) · `writeVcenters`(쓰기 범위 —
 *   ⚠ 여기서 빈 배열은 '전체' 가 아니라 **쓰기 불가**다) · `writeRpm`(조회 상한과 따로) · `sourceIps`(출처 IPv4 주소 · 대역 — 필수). 쓰기 키는 만료도 필수(최대 90일).
 *   켜거나 늘리는 저장의 판정은 `writeGrowth` 하나 — 라우트가 그때만 본인 OTP 를 묻는다.
 * 추가로 `rpm`(분당 상한)과 `lastUsedAt`·`useCount` 를 둔다 — 쓰지 않는 키를 찾아 지우게.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeJsonFileReader } from '../util/jsonFileRead.js';   // 97회차 F1: 읽기 오류 ≠ 손상
import { tokenFingerprint } from '../util/tokenFingerprint.js';
import { GROUP_KEYS, ACTION_KEYS, ACTION_BY_KEY, writeOn } from './allowlist.js';
import { strictIpv4Num, numToIp, cidrMatch } from '../util/ipv4.js';
import { dayIndex } from '../util/dayKey.js';

const FILE = () => path.join(config.configDir, 'api-keys.json');

/** 키 접두 — 로그·붙여넣기에서 '이게 무슨 값인지' 바로 보이게 한다(v2.560 지문 규약의 연장). */
export const KEY_PREFIX = 'dvcapi_';
/** 분당 요청 상한 기본값. 조회 전용이라 넉넉하지만 무제한은 아니다. */
export const DEFAULT_RPM = 120;
const RPM_MAX = 6000;
/** 쓰기 키의 한도(시안 §6 — 사용자 컨펌 '권장안대로'). 화면은 이 값을 API 로 받는다. */
export const WRITE_LIMITS = Object.freeze({ rpmDefault: 10, rpmMax: 60, expiryMaxDays: 90, sourceMax: 20, prefixMin: 8 });

function sha256(s) { return crypto.createHash('sha256').update(String(s), 'utf8').digest('hex'); }

/* ── 파일 ─────────────────────────────────────────────────────────────────── */

let _cache = null;

/*
 * 97회차 F1(재현 — EISDIR): 예전 catch 하나는 ENOENT 가 아닌 **읽기 오류**(EACCES · EIO · EISDIR)도 손상으로 보고 온전한 원본(전 키의 해시)을
 *   `.corrupt.*` 로 옮긴 뒤 빈 목록을 **캐시했다** — 표지 없이 모든 연동 키가 401 이 되고(재시작해도 원본은 보존본에만), 다음 발급 한 번이 그 키 하나만 든
 *   파일을 썼다. 판정은 공용 읽기 하나(util/jsonFileRead.js — 읽기 단계 실패 = read-error · parse 실패 = corrupt → 예전처럼 보존):
 *   읽기 오류는 원본을 두고 · 캐시하지 않고(30초 간격으로 다시 읽는다) · 발급 · 수정 · 폐기 · 삭제 · 사용 통계 저장을 거절한다(409). 검증은 그동안 실패 쪽이다.
 */
const _reader = makeJsonFileReader(FILE, {
  parse: (text) => { const j = JSON.parse(text); return Array.isArray(j?.keys) ? { keys: j.keys } : { keys: [] }; },
  tag: 'api-keys',
});
let _readErr = null;   // { at, code } — 마지막 읽기가 읽기 오류였다
function load() {
  if (_cache) return _cache;
  const r = _reader.read();
  if (r.kind === 'read-error') {
    if (!_readErr) _readErr = { at: Date.now(), code: String(r.error?.code || 'read-error').slice(0, 32) };
    return { keys: [] };   // 캐시하지 않는다 — 간격 안의 다음 호출은 디스크를 보지 않고 같은 결과
  }
  _readErr = null;
  // ⚠ 손상은 조용히 `[]` 로 넘기지 않는다 — 보존본으로 옮겼다(readJsonFile · v2.190 규약).
  _cache = r.kind === 'ok' ? r.value : { keys: [] };
  return _cache;
}
/** 97회차 F1: 키 파일을 읽지 못했으면(읽기 오류 — 원본은 그대로) `{ at, code, reason }`, 아니면 null. */
export function apiKeysLoadError() {
  load();
  return _readErr ? { at: _readErr.at, code: _readErr.code, readError: true, reason: `연동 키 파일(api-keys.json)을 읽지 못했습니다(${_readErr.code}) — 손상이 아니라 원본은 그대로 둡니다. 파일 권한 · 소유자 · 디스크를 확인하세요(30초마다 다시 읽습니다).` } : null;
}
/** 97회차 F1: 읽기 오류 중의 쓰기 거절(라우트 409) 또는 null. */
function writeRefusal() {
  const e = apiKeysLoadError();
  return e ? { ok: false, status: 409, code: 'settings-unreadable', reason: `${e.reason} 그동안 발급 · 수정 · 폐기 · 삭제는 하지 않습니다(지금 쓰면 원본을 덮습니다).` } : null;
}

function persist() {
  // 97회차 F1: 마지막 방어선 — 읽기 오류 중에는 어떤 경로(사용 통계 포함)도 원본을 덮지 않는다.
  const no = writeRefusal();
  if (no) throw Object.assign(new Error(no.reason), { status: 409, code: no.code });
  atomicWriteFileSync(FILE(), JSON.stringify({ keys: load().keys }, null, 2), { mode: 0o600 });
}

/** 테스트용 — 캐시를 버린다(파일은 건드리지 않는다). */
export function _resetApiKeyCache() { _cache = null; _readErr = null; _reader.reset(); _rate.clear(); _writeRate.clear(); }

/* ── 정규화 ───────────────────────────────────────────────────────────────── */

const clampRpm = (v) => {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_RPM;
  return Math.max(1, Math.min(RPM_MAX, n));
};

/**
 * 입력 정규화(순수). **아는 키만** 남긴다 — 스키마 밖 값이 파일로 유입되지 않게.
 * @returns {{values:object, issues:string[]}}
 */
/*
 * v2.601 WEB2601-04 — 등록된 vCenter id 집합의 출처(주입). 이 모듈은 `security/secretVault.js` 가 import 하므로
 * vCenter 등록부(→ secretVault)를 정적으로 import 하면 순환이 된다. 공개 API 라우트가 기동 시 공급자를 넣는다.
 * 공급자가 없거나 실패하면 `null`(= 모른다) — 그때는 경고하지 않는다(모르는 것을 '삭제됐다' 고 말하지 않는다).
 */
let _knownVcenterSource = null;
export function setKnownVcenterSource(fn) { _knownVcenterSource = typeof fn === 'function' ? fn : null; }
export function knownVcenterIds() {
  if (!_knownVcenterSource) return null;
  try {
    const ids = _knownVcenterSource();
    return ids instanceof Set ? ids : (Array.isArray(ids) ? new Set(ids.map(String)) : null);
  } catch { return null; }
}
/** 키 범위 중 지금 등록부·스냅샷에 없는 vCenter id(모르면 null). */
export function unknownScopeVcenters(vcenters, known = knownVcenterIds()) {
  if (!(known instanceof Set)) return null;
  return (vcenters || []).map(String).filter((id) => !known.has(id));
}

/** 출처 IP 한 칸 → 정규형('10.20.30.0/24' · '10.20.30.14'), 못 받으면 null. 호스트 비트는 지운다(10.20.30.5/24 → 10.20.30.0/24). IPv4 만. */
export function normalizeSource(entry) {
  const [base, bits, extra] = String(entry ?? '').trim().split('/');
  const n = strictIpv4Num(base);
  if (typeof n !== 'number' || extra !== undefined) return null;
  if (bits === undefined) return numToIp(n);
  if (!/^\d{1,2}$/.test(bits)) return null;
  const k = Number(bits);
  if (k < WRITE_LIMITS.prefixMin || k > 32) return null;   // /0 ~ /7 은 '어디서든' 과 다르지 않다 — 출처 제한이 뜻을 잃는다
  const mask = (0xffffffff << (32 - k)) >>> 0;
  return k === 32 ? numToIp(n) : `${numToIp((n & mask) >>> 0)}/${k}`;
}
/** 대역 a 가 대역 b 안에 드는가(둘 다 정규형). */
function sourceWithin(a, b) {
  const p = (s) => { const [ip, k] = s.split('/'); return { n: strictIpv4Num(ip), k: k === undefined ? 32 : Number(k) }; };
  const x = p(a); const y = p(b);
  const mask = (0xffffffff << (32 - y.k)) >>> 0;
  return x.k >= y.k && ((x.n & mask) >>> 0) === ((y.n & mask) >>> 0);
}
const listOf = (v) => (Array.isArray(v) ? v : (typeof v === 'string' ? v.split(/[\s,]+/) : [])).filter((s) => typeof s === 'string' || typeof s === 'number').map((s) => String(s).trim()).filter(Boolean);

/**
 * 쓰기 축 정규화(순수). 조회 축과 달리 **틀린 값은 버리지 않고 저장을 거절한다**(errors) — 쓰기 권한에서 '일부만 반영' 은 관리자가 고른 것과 다른 권한이다.
 * @param {object} input  writeActions · writeVcenters · writeRpm · sourceIps
 * @param {{vcenters:string[], expiresAt:number|null}} read  이미 정규화한 조회 축
 * @param {{prev?:object|null, now?:number}} [opt]  prev — 지금 저장된 키(수정일 때)
 */
export function normalizeWriteInput(input = {}, read = {}, { prev = null, now = Date.now() } = {}) {
  const off = { writeActions: [], writeVcenters: [], writeRpm: WRITE_LIMITS.rpmDefault, sourceIps: [] };
  const errors = []; const issues = [];
  const rawActs = [...new Set(listOf(input.writeActions))];
  if (!rawActs.length) return { values: off, errors, issues };   // 고른 동작이 없으면 꺼짐 — 나머지 쓰기 칸도 비운다
  const unknown = rawActs.filter((a) => !ACTION_KEYS.includes(a));
  if (unknown.length) errors.push(`모르는 쓰기 동작이 있습니다: ${unknown.slice(0, 5).map((s) => s.slice(0, 40)).join(', ')}`);
  const writeActions = ACTION_KEYS.filter((k) => rawActs.includes(k));
  const vcs = read.vcenters || [];
  const fleet = writeActions.filter((k) => ACTION_BY_KEY[k].fleet);
  if (fleet.length && vcs.length) errors.push(`‘${ACTION_BY_KEY[fleet[0]].label}’ 은 전 법인에 걸리는 동작이라 조회 범위가 전체인 키만 고를 수 있습니다.`);

  const writeVcenters = [...new Set(listOf(input.writeVcenters))];
  if (writeVcenters.length > 200) errors.push('쓰기 범위는 200곳까지입니다.');
  const outside = vcs.length ? writeVcenters.filter((v) => !vcs.includes(v)) : [];
  if (outside.length) errors.push(`쓰기 범위는 조회 범위 안에서만 고를 수 있습니다 — 밖: ${outside.slice(0, 5).map((s) => s.slice(0, 80)).join(', ')}`);
  if (!writeVcenters.length) issues.push('쓰기 범위를 고르지 않았습니다 — 이대로는 동작을 골라도 쓸 수 있는 대상이 없습니다.');

  const rawIps = [...new Set(listOf(input.sourceIps))];
  const sourceIps = [...new Set(rawIps.map(normalizeSource).filter(Boolean))];
  const badIps = rawIps.filter((s) => !normalizeSource(s));
  if (badIps.length) errors.push(`출처 IP 를 읽지 못했습니다: ${badIps.slice(0, 5).map((s) => s.slice(0, 40)).join(', ')} — IPv4 주소나 대역(/${WRITE_LIMITS.prefixMin}~/32)을 쉼표로 적으세요.`);
  else if (!sourceIps.length) errors.push('쓰기 키는 출처 IP 가 필수입니다 — 이 키를 쓸 서버의 주소나 대역을 적으세요.');
  if (sourceIps.length > WRITE_LIMITS.sourceMax) errors.push(`출처 IP 는 ${WRITE_LIMITS.sourceMax}개까지입니다.`);

  let writeRpm = WRITE_LIMITS.rpmDefault;
  if (input.writeRpm != null && input.writeRpm !== '') {
    const n = typeof input.writeRpm === 'number' || typeof input.writeRpm === 'string' ? Number(input.writeRpm) : NaN;
    if (Number.isInteger(n) && n >= 1 && n <= WRITE_LIMITS.rpmMax) writeRpm = n;
    else errors.push(`쓰기 분당 상한은 1~${WRITE_LIMITS.rpmMax} 사이의 정수입니다.`);
  }

  const exp = read.expiresAt ?? null;
  if (exp == null) errors.push(`쓰기 키는 만료일이 필수입니다(최대 ${WRITE_LIMITS.expiryMaxDays}일).`);
  else if (!(prev && writeOn(prev) && prev.expiresAt === exp)) {   // 만료를 그대로 둔 저장(줄이기 · 이름 고치기)은 다시 재지 않는다
    if (exp <= now) errors.push('만료일이 이미 지났습니다.');
    else if (dayIndex(exp) - dayIndex(now) > WRITE_LIMITS.expiryMaxDays) errors.push(`쓰기 키의 만료일은 오늘부터 ${WRITE_LIMITS.expiryMaxDays}일까지입니다.`);
  }
  return { values: { writeActions, writeVcenters, writeRpm, sourceIps }, errors, issues };
}

/**
 * 이 저장이 쓰기 권한을 **켜거나 늘리는가** — 늘어나는 것의 이름 목록(빈 배열 = 안 늘어남 = OTP 를 묻지 않는다). 판정은 이 함수 하나.
 *   줄이기 · 끄기 · 이름 고치기는 빈 배열. 모르겠으면 늘어나는 쪽으로 본다(출처 대역은 옛 대역 **하나** 안에 드는지만 본다).
 */
export function writeGrowth(prev, next) {
  if (!writeOn(next)) return [];
  const was = writeOn(prev) ? prev : null;
  if (!was || was.expiresAt == null) return ['쓰기 켜기'];   // 만료 없는 쓰기 키는 아무것도 못 쓴다(actionAllowed) — 만료를 넣는 저장이 곧 켜기다
  const out = [];
  if (next.writeActions.some((a) => !was.writeActions.includes(a))) out.push('동작');
  if ((next.writeVcenters || []).some((v) => !(was.writeVcenters || []).includes(v))) out.push('쓰기 범위');
  if ((was.vcenters || []).length && !(next.vcenters || []).length) out.push('전 법인 규칙(조회 범위를 전체로)');   // scope:'all' 음소거는 조회 범위가 전체인 키만 — 여기서 열린다
  if ((next.writeRpm ?? WRITE_LIMITS.rpmDefault) > (was.writeRpm ?? WRITE_LIMITS.rpmDefault)) out.push('쓰기 분당 상한');
  if ((next.sourceIps || []).some((s) => !(was.sourceIps || []).some((o) => sourceWithin(s, o)))) out.push('출처 IP');
  if (next.expiresAt == null || next.expiresAt > was.expiresAt) out.push('만료일');
  return out;
}

export function normalizeKeyInput(input = {}, { knownVcenters = undefined, prev = null, now = Date.now() } = {}) {
  const issues = [];
  const name = String(input.name ?? '').trim().slice(0, 80);
  if (!name) issues.push('이름은 필수입니다 — 어느 포탈이 쓰는 키인지 나중에 알 수 없습니다.');

  // ⚠ 모르는 분류는 **버리고 개수를 밝힌다**(조용히 통과시키면 허용목록이 뜻을 잃는다).
  const rawGroups = Array.isArray(input.groups) ? input.groups.map((s) => String(s)) : [];
  const groups = rawGroups.filter((g) => GROUP_KEYS.includes(g));
  const unknown = rawGroups.filter((g) => !GROUP_KEYS.includes(g));
  if (unknown.length) issues.push(`모르는 분류 ${unknown.length}개를 무시했습니다: ${unknown.slice(0, 5).join(', ')}`);
  /*
   * ⚠⚠ **빈 허용목록을 '전부 허용' 으로 해석하지 말 것** — 거부 기본값이다.
   * 빈 목록은 정당한 설정("아직 아무것도 주지 않는다")이고 그대로 저장한다(v2.555 규약).
   */
  if (!groups.length) issues.push('허용 분류를 고르지 않았습니다 — 이 키로는 아무것도 조회할 수 없습니다(거부 기본값).');

  const vcenters = Array.isArray(input.vcenters)
    ? [...new Set(input.vcenters.map((s) => String(s).trim()).filter(Boolean))].slice(0, 200)
    : [];
  /*
   * v2.601 WEB2601-04: 존재하지 않는(오타·삭제된) vCenter 로 범위를 두면 그 키는 **아무것도 보지 못하는데**
   *   공개 API 는 합계 0 을 ok:true 로 줬다('자원이 0개' 라는 거짓). 저장은 막지 않되(곧 등록할 수도 있다) 경고한다.
   */
  const unknownVc = unknownScopeVcenters(vcenters, knownVcenters === undefined ? knownVcenterIds() : knownVcenters);
  if (unknownVc && unknownVc.length) {
    issues.push(unknownVc.length === vcenters.length
      ? `범위의 vCenter ${unknownVc.length}곳이 전부 등록돼 있지 않습니다(${unknownVc.slice(0, 5).join(', ')}) — 이 키로는 아무것도 조회할 수 없고 공개 API 가 scope-empty 로 거절합니다.`
      : `범위의 vCenter ${unknownVc.length}곳이 등록돼 있지 않습니다(${unknownVc.slice(0, 5).join(', ')}) — 그 곳의 자원은 보이지 않습니다.`);
  }

  let expiresAt = null;
  if (input.expiresAt != null && input.expiresAt !== '') {
    const t = Number(input.expiresAt);
    if (Number.isFinite(t) && t > 0) expiresAt = Math.floor(t);
    else issues.push('만료일을 읽지 못해 무기한으로 뒀습니다.');
  }
  if (expiresAt == null) issues.push('만료일이 없습니다 — 무기한 키입니다. 기한을 두는 것을 권합니다.');

  const w = normalizeWriteInput(input, { vcenters, expiresAt }, { prev, now });
  for (const x of w.issues) issues.push(x);
  return { values: { name, groups, vcenters, expiresAt, rpm: clampRpm(input.rpm), note: String(input.note ?? '').trim().slice(0, 300), ...w.values }, issues, errors: w.errors };
}

/* ── 발급·폐기·조회 ───────────────────────────────────────────────────────── */

/**
 * 키 발급. **평문은 이 반환값에만 있다** — 저장하지 않는다.
 * @returns {{key:object, plaintext:string, issues:string[]}}
 */
export function issueApiKey(input = {}, by = '', { dryRun = false } = {}) {
  const no = writeRefusal();   // 97회차 F1
  if (no) return { key: null, plaintext: '', issues: [no.reason], status: no.status, code: no.code };
  const { values, issues, errors } = normalizeKeyInput(input);
  if (!values.name) return { key: null, plaintext: '', issues };
  if (errors.length) return { key: null, plaintext: '', issues: [...errors, ...issues] };
  const growth = writeGrowth(null, values);
  if (dryRun) return { key: null, plaintext: '', issues, ok: true, growth };   // 라우트가 OTP 를 묻기 전의 판정 — 틀린 입력이 1회용 코드를 태우지 않게

  // 32바이트 난수 → base64url(43자). 접두를 붙여 총 50자.
  const plaintext = KEY_PREFIX + crypto.randomBytes(32).toString('base64url');
  const rec = {
    id: crypto.randomUUID(),
    ...values,
    hash: sha256(plaintext),
    fp: tokenFingerprint(plaintext),
    createdAt: Date.now(),
    createdBy: String(by || ''),
    revokedAt: null,
    lastUsedAt: null,
    useCount: 0,
  };
  load().keys.push(rec);
  persist();
  return { key: publicKey(rec), plaintext, issues, growth };
}

/** 폐기 — 행을 지우지 않고 `revokedAt` 을 찍는다(감사 흔적을 남긴다). */
export function revokeApiKey(id, by = '') {
  const no = writeRefusal(); if (no) return no;   // 97회차 F1
  const rec = load().keys.find((k) => k.id === String(id));
  if (!rec) return { ok: false, reason: '없는 키입니다.' };
  if (rec.revokedAt) return { ok: false, reason: '이미 폐기된 키입니다.' };
  rec.revokedAt = Date.now();
  rec.revokedBy = String(by || '');
  persist();
  return { ok: true, key: publicKey(rec) };
}

/** 이미 폐기된 키의 행을 완전히 지운다(목록 정리용 — 산 키는 지울 수 없다). */
export function deleteApiKey(id) {
  const no = writeRefusal(); if (no) return no;   // 97회차 F1
  const ks = load().keys;
  const i = ks.findIndex((k) => k.id === String(id));
  if (i < 0) return { ok: false, reason: '없는 키입니다.' };
  if (!ks[i].revokedAt) return { ok: false, reason: '먼저 폐기해야 지울 수 있습니다.' };
  ks.splice(i, 1);
  persist();
  return { ok: true };
}

/** 수정 — 허용 분류·범위·만료·상한만 바꾼다. **해시는 바꾸지 않는다**(키 값은 그대로). */
export function updateApiKey(id, input = {}, { dryRun = false } = {}) {
  const no = writeRefusal(); if (no) return no;   // 97회차 F1
  const rec = load().keys.find((k) => k.id === String(id));
  if (!rec) return { ok: false, reason: '없는 키입니다.' };
  if (rec.revokedAt) return { ok: false, reason: '폐기된 키는 수정할 수 없습니다.' };
  const prev = publicKey(rec);
  const { values, issues, errors } = normalizeKeyInput({ ...prev, ...input }, { prev });
  if (!values.name) return { ok: false, reason: '이름은 필수입니다.', issues };
  if (errors.length) return { ok: false, reason: errors[0], issues: [...errors, ...issues] };
  const growth = writeGrowth(prev, values);
  if (dryRun) return { ok: true, key: prev, issues, growth };
  Object.assign(rec, values, { updatedAt: Date.now() });
  persist();
  return { ok: true, key: publicKey(rec), issues, growth };
}

/**
 * 응답·화면에 나가는 형태. ⚠ **`hash` 를 절대 싣지 않는다** — 전체 해시가 곧 저장값이고,
 * 사람이 정한 값이 아니어도 유출되면 검증을 우회할 수 있다(v2.560 규약).
 */
export function publicKey(rec) {
  if (!rec) return null;
  return {
    id: rec.id, name: rec.name, groups: [...(rec.groups || [])], vcenters: [...(rec.vcenters || [])],
    expiresAt: rec.expiresAt ?? null, rpm: rec.rpm ?? DEFAULT_RPM, note: rec.note || '',
    fp: rec.fp || '', createdAt: rec.createdAt ?? null, createdBy: rec.createdBy || '',
    revokedAt: rec.revokedAt ?? null, revokedBy: rec.revokedBy || '',
    lastUsedAt: rec.lastUsedAt ?? null, useCount: rec.useCount ?? 0,
    updatedAt: rec.updatedAt ?? null,
    // 쓰기 축 — 옛 키(칸 없음)는 전부 빈 값 = 조회 전용
    writeActions: (Array.isArray(rec.writeActions) ? rec.writeActions : []).filter((a) => ACTION_KEYS.includes(a)),
    writeVcenters: [...(rec.writeVcenters || [])], writeRpm: clampWriteRpm(rec.writeRpm), sourceIps: [...(rec.sourceIps || [])],
  };
}

/** 이 주소가 키의 출처 IP(주소 · 대역) 안인가 — 목록이 비었거나 IPv4 가 아니면 밖이다(제한 없음으로 읽지 않는다). */
export function sourceAllowed(key, ip) {
  const n = strictIpv4Num(ip);
  return typeof n === 'number' && (key?.sourceIps || []).some((s) => cidrMatch(n, s) === true);
}
export function listApiKeys() { return load().keys.map(publicKey); }
/** 키 하나(공개 형태) — 승인 순간의 재확인이 쓴다. 없으면 null. */
export function getApiKey(id) { return publicKey(load().keys.find((k) => k.id === String(id)) || null); }
/** 지금 쓸 수 있는 키인가(폐기 · 만료 — 승인 순간 재확인용. 인증과 같은 규칙). */
export const keyUsable = (key, now = Date.now()) => !!key && !key.revokedAt && !(key.expiresAt != null && now > key.expiresAt);

/* ── 검증 ─────────────────────────────────────────────────────────────────── */

/** 키 상태 — 화면·응답이 **원인을 구분해** 말할 수 있게 나눈다(한 문구로 덮지 않는다). */
export const KEY_STATE = Object.freeze({
  OK: 'ok', UNKNOWN: 'unknown', REVOKED: 'revoked', EXPIRED: 'expired', NO_GROUPS: 'no-groups',
});

/**
 * 평문 키 → 레코드. **상수시간 비교**를 쓴다(해시 문자열 비교의 조기 종료로 값을 탐색하지 못하게).
 * @returns {{state:string, rec?:object}}
 */
export function verifyApiKey(plaintext) {
  if (plaintext == null || plaintext === '') return { state: KEY_STATE.UNKNOWN };
  const want = Buffer.from(sha256(plaintext), 'utf8');
  let hit = null;
  for (const rec of load().keys) {
    const got = Buffer.from(String(rec.hash || ''), 'utf8');
    if (got.length === want.length && crypto.timingSafeEqual(got, want)) { hit = rec; break; }
  }
  if (!hit) return { state: KEY_STATE.UNKNOWN };
  if (hit.revokedAt) return { state: KEY_STATE.REVOKED, rec: hit };
  if (hit.expiresAt != null && Date.now() > hit.expiresAt) return { state: KEY_STATE.EXPIRED, rec: hit };
  // 쓰기만 켠 키는 조회 분류가 없어도 정당하다(최소 권한) — 조회 경로는 endpointAllowed 가 no-groups 로 막는다
  if (!(hit.groups || []).length && !writeOn(publicKey(hit))) return { state: KEY_STATE.NO_GROUPS, rec: hit };
  return { state: KEY_STATE.OK, rec: hit };
}

/** 사용 기록 — 파일 쓰기를 매 요청마다 하지 않는다(60초 디바운스). */
let _dirtyAt = 0;
export function markUsed(rec) {
  if (!rec) return;
  rec.lastUsedAt = Date.now();
  rec.useCount = (rec.useCount || 0) + 1;
  // ⚠ 매 요청 persist 는 조회 API 의 처리량을 파일 I/O 에 묶는다 — 60초마다 한 번만 쓴다.
  if (Date.now() - _dirtyAt > 60_000) { _dirtyAt = Date.now(); try { persist(); } catch { /* 통계는 유실돼도 된다 */ } }
}

/* ── 레이트리밋 ───────────────────────────────────────────────────────────── */

const _rate = new Map();        // keyId -> { windowStart, count }
const _writeRate = new Map();   // 쓰기 요청은 따로 센다(시안 §6-6)
const clampWriteRpm = (v) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= 1 ? Math.min(WRITE_LIMITS.rpmMax, n) : WRITE_LIMITS.rpmDefault; };

/**
 * 분당 상한. 초과면 `{ok:false, retryAfterSec}`.
 * ⚠ 인메모리다 — 재시작하면 창이 초기화된다. 남용 방지가 목적이고 과금이 아니므로 충분하다.
 */
export function rateAllow(rec, now = Date.now()) { return windowAllow(_rate, rec, clampRpm(rec?.rpm), now); }
/** 쓰기 분당 상한 — 조회 상한과 다른 통이다(쓰기가 꺼진 키도 기본값으로 센다: 거절될 요청이라도 무한히 받지 않는다). */
export function writeRateAllow(rec, now = Date.now()) { return windowAllow(_writeRate, rec, clampWriteRpm(rec?.writeRpm), now); }
function windowAllow(map, rec, limit, now) {
  if (!rec) return { ok: false, retryAfterSec: 60 };
  const w = map.get(rec.id);
  if (!w || now - w.windowStart >= 60_000) { map.set(rec.id, { windowStart: now, count: 1 }); return { ok: true, remaining: limit - 1, limit }; }
  if (w.count >= limit) return { ok: false, retryAfterSec: Math.max(1, Math.ceil((w.windowStart + 60_000 - now) / 1000)), limit };
  w.count += 1;
  return { ok: true, remaining: limit - w.count, limit };
}
