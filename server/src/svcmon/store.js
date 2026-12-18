/**
 * 성능점검 대상/폴더 저장소 — `CONFIG_DIR/svcmon.json` 전용 파일(포탈 코어와 분리).
 *
 * 데이터 모델
 *   folders: [{ id, kind, path, createdAt }]        명시적 폴더(대상이 없어도 유지)
 *   targets: [{ id, kind, path, name, host, enabled, order, tests: [...] }]
 *   sort:    { infra: 'manual'|'name', service: 'manual'|'name' }
 * path 는 '\' 구분 트리 경로. 트리는 folders + targets.path 를 합쳐 파생한다.
 *
 * 고부하 설계(1만 대)
 * - 파일은 1개지만 저장은 **디바운스 배치**(200ms)로 묶는다 — 대량 등록/가져오기에서 매 건
 *   원자적 쓰기(temp+rename)를 하면 fsync 가 병목이 된다.
 * - `byTestId` 인덱스로 점검 조회를 O(1) 로(폴러/라우트가 자주 찾는다).
 * - `storeRevision()` 은 변경 카운터 — 폴러가 이 값으로만 인덱스 재구성 여부를 판단한다.
 *
 * 보안: 원자적 쓰기 + 로드 손상 보존, host/url SSRF 가드, 경로/호스트 화이트리스트.
 */

import { isIP } from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileSync, preserveCorrupt } from '../util/atomicWrite.js';
import { makeJsonFileReader } from '../util/jsonFileRead.js';   // 103회차 F1: 읽기 오류 ≠ 손상
import { ssrfBlockReason } from '../collector/registry.js';
import { DEFAULT_PORTS } from './checker.js';
import { TEST_TYPES, KINDS, TEST_FIELDS, TARGET_FIELDS } from './testSchema.js';

const FILE = () => path.join(config.configDir, 'svcmon.json');

// 필드 정의는 testSchema.js 하나만 둔다(CSV·템플릿·검증 공용). 기존 임포트 호환을 위해 재수출.
export { TEST_TYPES, KINDS };

const MAX_TARGETS = 20000;              // 1만 대 × 여유
const MAX_TESTS_PER_TARGET = 200;
const MAX_TOTAL_TESTS = 200000;
const MAX_FOLDERS = 5000;
/**
 * 1회 요청 상한(라우트에서 강제) — 저장소 상한과 별개다.
 * 근거: 다양한 경로 5,000행 등록이 116ms(측정) → 2,000행 ≈ 50ms. 본문 한도 1MB 에서
 * 점검 행 약 150B 면 약 6,500행이 물리 한계다. 초과는 **클램프하지 않고 오류**로 돌린다.
 */
export const LIMITS = {
  maxTargets: MAX_TARGETS,
  maxTestsPerTarget: MAX_TESTS_PER_TARGET,
  maxTotalTests: MAX_TOTAL_TESTS,
  maxFolders: MAX_FOLDERS,
  maxBulkRows: 2000,
  maxBulkTests: 10000,
};
const SAFE_HOST = /^[a-zA-Z0-9._:-]+$/;
const SAFE_SEG = /^[^\\/:*?"<>|]{1,60}$/;                 // 폴더 세그먼트
const SAFE_PATH = /^[^\\]{1,60}(\\[^\\]{1,60}){0,9}$/;    // 트리 깊이 최대 10

let db = null;
let rev = 0;
let byTestId = null;      // testId -> { target, test }
let saveTimer = null;
let dirty = false;

/*
 * 103회차 F1(재현 — EISDIR): 예전 catch 하나는 **읽기 오류**(EACCES · EIO · EISDIR)도 손상으로 보고 온전한 원본(전 감시 대상 · 폴더)을 `.corrupt.*` 로 옮긴 뒤
 *   빈 목록을 캐시했다 — 다음 등록 한 번이 그 한 건만 든 svcmon.json 을 썼고, 엣지 배정(PUT /assign · 설정 연동 동기화)은 빈 목록을 스냅샷으로 굳혀
 *   엣지가 중앙 배포 점검을 전부 지웠다. 읽기 단계는 공용 읽기(util/jsonFileRead.js — 30초 간격 재읽기): 읽기 오류는 원본을 두고 · 캐시하지 않고
 *   (빈 목록을 돌려준다) · save()(모든 쓰기의 길목)가 409 로 거절한다. parse 실패는 아래 catch(예전과 같다 — 보존본 + 빈 목록).
 */
const _reader = makeJsonFileReader(FILE, { parse: (t) => t, preserve: false, tag: 'svcmon' });
let _readErr = null;   // { at, code } — 마지막 읽기가 읽기 오류
/** 103회차 F1: svcmon.json 읽기 오류(원본은 그대로)면 `{ at, code }`, 아니면 null. */
export function svcmonStoreReadError() { load(); return _readErr ? { ..._readErr } : null; }
/** 103회차 F1: 읽기 오류 중 쓰기 거절(라우트 409) — 사람이 읽는 사유 포함. 없으면 null. */
export function svcmonStoreWriteRefusal() {
  if (!svcmonStoreReadError()) return null;
  return { ok: false, status: 409, code: 'settings-unreadable', readError: true,
    reason: `서비스 감시 대상 파일(svcmon.json)을 읽지 못한 상태라 저장하지 않았습니다 — 읽기 오류(${_readErr.code})이고 원본은 그대로 있습니다. 파일 권한 · 소유자 · 디스크를 확인하세요(30초마다 다시 읽고, 읽히면 저장이 다시 열립니다).` };
}
function load() {
  if (db) return db;
  const rr = _reader.read();
  if (rr.kind === 'read-error') {
    if (!_readErr) _readErr = { at: Date.now(), code: String(rr.error?.code || 'read-error').slice(0, 32) };
    return { targets: [], folders: [], sort: { infra: 'manual', service: 'manual' } };   // 캐시하지 않는다 — 쓰기는 save() 가 거절한다
  }
  if (_readErr) { _readErr = null; byTestId = null; rev += 1; }   // 다시 읽혔다 — 빈 목록으로 만든 색인 · 응답 캐시를 버린다
  try {
    if (rr.kind === 'missing') { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; }
    const parsed = JSON.parse(rr.value);
    db = {
      targets: Array.isArray(parsed?.targets) ? parsed.targets.filter(Boolean) : [],
      folders: Array.isArray(parsed?.folders) ? parsed.folders.filter(Boolean) : [],
      sort: parsed?.sort && typeof parsed.sort === 'object' ? parsed.sort : { infra: 'manual', service: 'manual' },
    };
  } catch (e) {
    if (e.code !== 'ENOENT') preserveCorrupt(FILE(), e?.message);
    db = { targets: [], folders: [], sort: { infra: 'manual', service: 'manual' } };
  }
  return db;
}

/** 디바운스 저장 — 대량 변경을 한 번의 원자적 쓰기로 묶는다. */
function save({ immediate = false } = {}) {
  // 103회차 F1: 읽기 오류 중에는 어떤 쓰기도 받지 않는다 — 빈 목록 위의 변경이 원본(전 감시 대상)을 덮지 않게(라우트 409).
  const ref = svcmonStoreWriteRefusal();
  if (ref) throw Object.assign(new Error(ref.reason), { status: 409, code: ref.code, readError: true });
  rev += 1;
  byTestId = null;
  dirty = true;
  if (immediate) return flushSave();
  if (saveTimer) return;
  saveTimer = setTimeout(flushSave, 200);
  saveTimer.unref?.();
}

/** @returns {boolean} 파일에 실제로 썼는지. 호출부가 실패를 201 로 감추지 않게 반환한다. */
function flushSave() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!dirty || !db) return true;
  dirty = false;
  try {
    atomicWriteFileSync(FILE(), JSON.stringify(db));
    return true;
  } catch (e) {
    dirty = true;
    console.error('[svcmon] 저장 실패:', e?.message);
    return false;
  }
}

export function flushStore() { return flushSave(); }
// 화면 반증 11c N11c-1(재현): 예전에는 적재하지 않아, 기동 때 읽기 오류로 빈 색인을 만든 폴러가 폴러 틱만으로는 회복(load 의 rev += 1)을 보지 못했다
//   (다른 타이머가 적재할 때까지 — 최대 약 5분). 세대를 묻는 쪽이 적재를 먼저 한다(정상이면 캐시 — 읽기 오류 동안은 30초 간격 재읽기).
export function storeRevision() { load(); return rev; }

const text = (v, limit, dflt = '') => {
  if (typeof v !== 'string') return dflt;
  const t = v.trim().slice(0, limit);
  return t || dflt;
};
/**
 * 숫자 파싱 — **빈 값은 기본값**이다. `Number('')===0` 이라 이 가드가 없으면 빈 셀이 `low` 로
 * 클램프된다(CSV 가져오기에서 expectStatus 100·intervalSec 10·warnMs 1 이 되어 오류 없이
 * 전 점검이 오설정됨). 같은 저장소의 다른 num 헬퍼도 `v === ''` 를 가드한다.
 */
const num = (v, low, high, dflt) => {
  if (v === null || v === undefined) return dflt;
  if (typeof v === 'string' && v.trim() === '') return dflt;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(high, Math.max(low, Math.round(n))) : dflt;
};
const TRUTHY = new Set(['1', 'true', 'yes', 'y', 'on', 't', '예', 'o']);
const FALSY = new Set(['0', 'false', 'no', 'n', 'off', 'f', '아니오', 'x']);
/**
 * 불리언 파싱 — `!!'false'` 는 **true** 다. CSV 의 `insecure="false"` 가 TLS 검증 해제로
 * 뒤집히던 원인이므로 화이트리스트로만 판정하고, 알 수 없는 값은 기본값을 유지한다
 * (조용한 반전 금지).
 */
const bool = (v, dflt) => {
  if (v === null || v === undefined) return dflt;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v !== 0 : dflt;
  const s = String(v).trim().toLowerCase();
  if (!s) return dflt;
  if (TRUTHY.has(s)) return true;
  if (FALSY.has(s)) return false;
  return dflt;
};
/**
 * undefined 키 제거 — `JSON.stringify` 는 undefined 키를 버리므로, 남겨 두면 **메모리 객체와
 * 저장 후 재로드한 객체의 키 집합이 달라진다**. 템플릿 재적용 diff 가 그 차이를 '변경'으로
 * 오판하고, 20만 점검에서 빈 키 15개는 메모리 낭비이기도 하다.
 */
const compact = (o) => {
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o;
};
/** 열거형 파싱 — 대소문자만 정규화하고, 목록 밖 값은 **조용히 폴백하지 않고 예외**. */
const pickEnum = (v, allowed, dflt, label) => {
  if (v === null || v === undefined || v === '') return dflt;
  const s = String(v).trim().toLowerCase();
  if (!s) return dflt;
  if (allowed.includes(s)) return s;
  throw new Error(`알 수 없는 ${label}: ${String(v).slice(0, 40)} (가능: ${allowed.join(', ')})`);
};
/** 포트 파싱 — 1~65535 정수만 인정하고 그 외는 undefined(미지정). */
const portOf = (v) => {
  if (v === '' || v === null || v === undefined) return undefined;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 65535 ? n : undefined;
};

export function validateEndpoint({ host, url }) {
  if (url) {
    if (!/^https?:\/\//i.test(url)) return 'URL 은 http/https 만 허용됩니다.';
    const reason = ssrfBlockReason(url);
    return reason ? `URL 차단: ${reason}` : null;
  }
  if (!host || !SAFE_HOST.test(host) || host.startsWith('-')) return '호스트 형식이 올바르지 않습니다.';
  // 설정 연동 1회차 C11(재현): IPv6 리터럴을 대괄호 없이 URL 에 넣어 형식 오류 → '호스트 차단' 으로 잘못 말했다.
  const reason = ssrfBlockReason(isIP(host) === 6 ? `http://[${host}]/` : `http://${host}/`);
  return reason ? `호스트 차단: ${reason}` : null;
}

/**
 * 점검 값 정제 — **이 함수가 유일한 정규화 경로다.** 템플릿·CSV·대량등록이 같은 규칙을
 * 쓰도록 export 한다(과거 템플릿 모듈이 이 로직을 복사해 두었고, 그러면 bool 화이트리스트나
 * 빈값 처리를 한쪽만 고친 날 조용히 갈라진다).
 *
 * @param {object} data
 * @param {object|null} existing  있으면 미지정 필드를 승계한다(수정 경로).
 * @param {{endpoints?:boolean}} opts
 *   endpoints=false 면 url/server/record 의 SSRF·형식 검증을 건너뛴다. 템플릿 **항목 저장**
 *   전용이다 — 항목은 `{host}` 같은 치환 변수를 담고 있어 아직 유효한 주소가 아니다.
 *   치환 후 적용 단계에서는 반드시 endpoints=true 로 다시 통과시켜야 한다.
 */
export function normalizeTest(data, existing = null, opts = {}) {
  return cleanTest(data, existing, opts);
}

function cleanTest(data, existing = null, { endpoints = true } = {}) {
  const base = existing || {};
  // 미지 유형을 ping 으로 폴백하면 'disk' 라고 적은 템플릿·CSV 가 전 대상에 ping 점검을
  // 만들면서 오류를 0건으로 보고한다. 목록 밖 값은 거부한다.
  const type = pickEnum(data.type, TEST_TYPES, base.type || 'ping', '점검 유형');
  const t = { id: base.id || ('t-' + crypto.randomUUID().slice(0, 8)), type };
  // 필드는 testSchema.js 의 표에서 파생한다 — 여기에 목록을 다시 적으면 CSV/템플릿과 어긋난다.
  for (const f of TEST_FIELDS) {
    if (f.key === 'type') continue;
    const cur = data[f.key];
    const prev = base[f.key];
    if (f.kind === 'text') {
      const v = text(cur, f.max, prev || '') || undefined;
      t[f.key] = f.optional ? v : (v || '');
    } else if (f.kind === 'bool') {
      t[f.key] = bool(cur, prev === undefined ? f.dflt : prev);
    } else if (f.kind === 'int') {
      const dflt = f.dfltByType ? (f.dfltByType[type] ?? f.dfltByType['*']) : f.dflt;
      const v = num(cur, f.min, f.max, prev ?? dflt);
      t[f.key] = f.optional ? (v || undefined) : v;
    } else if (f.kind === 'port') {
      // 포트는 '무효값을 클램프하지 않는다' — 0/음수/문자를 1로 바꾸면 엉뚱한 포트를 찍는다.
      // 유효 범위 밖이면 미지정으로 보고 기존값 → 유형 기본 포트 순으로 채운다.
      t[f.key] = portOf(cur) || prev || DEFAULT_PORTS[type] || undefined;
    }
  }
  // 템플릿 귀속 태그 — 재적용 멱등성의 매칭 키다. 이 화이트리스트에서 빠지면 저장 시
  // 조용히 사라져 재적용이 매번 점검을 중복 생성한다. CSV 컬럼은 아니므로 표 밖에 둔다.
  t.tpl = text(data.tpl, 40, base.tpl || '') || undefined;
  t.tplKey = text(data.tplKey, 40, base.tplKey || '') || undefined;

  if (!t.name) throw new Error('점검 이름을 입력하세요.');
  for (const f of TEST_FIELDS) {
    if (f.requiredFor?.includes(type) && !t[f.key]) {
      throw new Error(`${type} 점검은 ${f.label} 값이 필요합니다.`);
    }
  }
  if (endpoints) {
    if (t.url) {
      const err = validateEndpoint({ url: t.url });
      if (err) throw new Error(err);
    }
    // server/record 도 목적지가 된다(dns 는 server 를 네임서버로, ntp 는 server 로 질의).
    // 대상 host 만 SSRF 가드를 태우면 이 두 필드로 루프백·메타데이터 주소를 그대로 찍을 수 있다.
    for (const [k, v] of [['server', t.server], ['record', t.record]]) {
      if (!v) continue;
      if (!SAFE_HOST.test(v) || v.startsWith('-')) throw new Error(`${k} 형식이 올바르지 않습니다.`);
      const err = validateEndpoint({ host: v });
      if (err) throw new Error(`${k}: ${err}`);
    }
  }
  return compact(t);
}

/**
 * v2.915(설정 연동): 대상의 **출처** — 포탈 설정 카탈로그(linkcheck/settingsLinks.js)의 어느 항목에서 만들어졌는가.
 *
 * ⚠ 서버만 발급한다(`batch` 와 같은 원칙). 사용자 입력(`/targets` · `/targets/bulk` · CSV · 템플릿)으로 들어온 `origin` 은
 *   cleanTarget 이 읽지 않는다 — 받아들이면 남의 출처를 달아 다음 동기화가 그 대상을 '주소 변경'·'사라짐' 으로 덮어쓴다.
 *   설정 연동 경로만 `opts.origin`(cleanTarget) · `trustedOrigin`(planBulkTargets) 로 넘긴다.
 * 수정 경로(updateTarget)는 기존 값을 **승계**한다 — 손으로 호스트를 고쳐도 출처가 남아야 다음 감지가 '주소 변경' 으로 다시 묻는다.
 * 화이트리스트·길이 상한은 여기 하나다(키를 늘리면 이 함수만 고친다 — 저장 후 재로드 키 집합이 같아야 한다).
 */
/** goneOff(설정 연동이 끈 표지)만 지운 출처 사본. */
function clearGoneOff(o) { const n = { ...o }; delete n.goneOff; return n; }

export function cleanOrigin(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return undefined;
  const key = text(o.key, 200);
  const kind = text(o.kind, 40);
  if (!key || !/^set:[a-z0-9-]{1,30}$/.test(kind) || !key.startsWith(`${kind}|`)) return undefined;
  const port = portOf(o.port);
  const out = {
    key, kind,
    ref: text(o.ref, 160) || undefined,
    host: text(o.host, 253) || undefined,
    port,
    corp: text(o.corp, 80) || undefined,
    // 설정 연동 1회차 C1 · C13: 등록 때 주소의 스킴 · 경로 접두사와 담당 엣지(via — 중앙 직접이면 '-')도 남긴다 — 그것만 바뀐 설정을 '연동' 으로 놓쳤다.
    scheme: /^[a-z][a-z0-9+.-]{0,9}$/.test(text(o.scheme, 10).toLowerCase()) ? text(o.scheme, 10).toLowerCase() : undefined,
    basePath: typeof o.basePath === 'string' ? text(o.basePath, 200) : undefined,
    via: typeof o.via === 'string' && text(o.via, 64) ? text(o.via, 64) : undefined,
    syncedAt: num(o.syncedAt, 0, Number.MAX_SAFE_INTEGER, undefined),
    gone: num(o.gone, 0, Number.MAX_SAFE_INTEGER, undefined),
    // 사라짐 처리 때 설정 연동이 **켜져 있던 대상을 중지**했으면 1 — 다시 나타나 적용하면 다시 켠다(사람이 꺼 둔 것은 켜지 않는다).
    goneOff: o.goneOff ? 1 : undefined,
  };
  if (!out.gone) { delete out.gone; delete out.goneOff; }
  return compact(out);
}

function cleanTarget(data, existing = null, opts = {}) {
  const base = existing || {};
  const target = { id: base.id || ('g-' + crypto.randomUUID().slice(0, 8)) };
  for (const f of TARGET_FIELDS) {
    const cur = data[f.key];
    const prev = base[f.key];
    if (f.kind === 'enum') target[f.key] = pickEnum(cur, f.values, prev || f.values[0], f.label);
    else if (f.kind === 'bool') target[f.key] = bool(cur, prev === undefined ? f.dflt : prev);
    else {
      // text() 는 초과분을 조용히 자른다 — 대량 생성에서 접두사가 같으면 서로 다른 번호가
      // 같은 이름으로 잘려 중복이 된다. 넘치면 거부한다.
      if (typeof cur === 'string' && cur.trim().length > f.max) throw new Error(`${f.label}은 ${f.max}자를 넘을 수 없습니다.`);
      target[f.key] = text(cur, f.max, prev || '');
    }
  }
  // 밀리초 타임스탬프이므로 상한을 1e9(=1970-01-12)로 두면 값이 들어올 때 뭉개진다.
  target.order = num(data.order, 0, Number.MAX_SAFE_INTEGER, base.order ?? Date.now());
  // 대량 등록 배치 태그 — 롤백이 '정확히 그 배치만' 지우는 근거.
  //   전체 점검 26회차 F6(재현): 예전에는 data.batch(사용자 입력)를 받았다 — 'mock-demo' 로 고치면 live 폴러가 데모로 보고 점검을 건너뛰고,
  //   'central:<sig>' 면 엣지 재배정 때 지워지고, 남의 import 배치 id 면 그 배치 롤백이 함께 지웠다. 이제 origin 과 같게 **서버만** 발급한다 —
  //   opts.batch(대량 등록의 서버 태그 · 엣지 pull · 데모 시드) 또는 기존 값 승계. data.batch 는 읽지 않는다.
  target.batch = (Object.prototype.hasOwnProperty.call(opts, 'batch') ? text(opts.batch, 40, '') : (base.batch || '')) || undefined;
  // 출처 — opts.origin 이 있으면(null 포함) 그 값으로, 없으면 기존 값 승계. data.origin 은 **읽지 않는다**(cleanOrigin 머리말).
  target.origin = Object.prototype.hasOwnProperty.call(opts, 'origin') ? cleanOrigin(opts.origin) : (base.origin ? cleanOrigin(base.origin) : undefined);
  target.tests = base.tests || [];

  if (!target.name) throw new Error('대상 이름을 입력하세요.');
  if (!SAFE_PATH.test(target.path)) throw new Error("경로 형식이 올바르지 않습니다(구분자 '\\', 최대 10단계).");
  // 엣지 이름은 감시 배정 키가 된다 — 형식을 강제해 오타/이상값이 무음 공백을 만들지 않게 한다
  // (존재 여부는 배정 시 candidates 로 검증). 비우면 경로 스코프 배정을 따른다.
  if (target.agent && !/^[A-Za-z0-9._-]{1,64}$/.test(target.agent)) {
    throw new Error('엣지 이름 형식이 올바르지 않습니다(영문·숫자·. _ - 만, 최대 64자).');
  }
  const err = validateEndpoint({ host: target.host });
  if (err) throw new Error(err);
  return compact(target);
}

/* ── 조회 ── */
export function listTargets() { return load().targets; }           // 읽기 전용 사용 전제(폴러 성능)
export function listTargetsCopy() { return load().targets.map((t) => ({ ...t, tests: t.tests.map((x) => ({ ...x })) })); }
export function listFolders() { return load().folders.map((f) => ({ ...f })); }
export function getSort() { return { infra: 'manual', service: 'manual', ...load().sort }; }
export function getTarget(id) { return load().targets.find((t) => t.id === id) || null; }

export function totalTests() {
  let n = 0;
  for (const t of load().targets) n += t.tests.length;
  return n;
}

function testIndex() {
  if (byTestId) return byTestId;
  byTestId = new Map();
  for (const target of load().targets) for (const test of target.tests) byTestId.set(test.id, { target, test });
  return byTestId;
}
export function findTest(testId) { return testIndex().get(testId) || null; }

/* ── 폴더 ── */
export function addFolder({ kind, path: p }) {
  const dbx = load();
  if (dbx.folders.length >= MAX_FOLDERS) throw new Error(`폴더는 최대 ${MAX_FOLDERS}개까지입니다.`);
  const k = KINDS.includes(kind) ? kind : 'infra';
  const clean = text(p, 620);
  if (!SAFE_PATH.test(clean)) throw new Error("경로 형식이 올바르지 않습니다(구분자 '\\', 최대 10단계).");
  for (const seg of clean.split('\\')) if (!SAFE_SEG.test(seg)) throw new Error(`폴더 이름에 쓸 수 없는 문자: ${seg}`);
  if (dbx.folders.some((f) => f.kind === k && f.path === clean)) throw new Error('이미 있는 폴더입니다.');
  const folder = { id: 'f-' + crypto.randomUUID().slice(0, 8), kind: k, path: clean, createdAt: Date.now() };
  dbx.folders.push(folder);
  save();
  return folder;
}

export function renameFolder({ kind, path: p, newName }) {
  const dbx = load();
  const k = KINDS.includes(kind) ? kind : 'infra';
  const name = text(newName, 60);
  if (!SAFE_SEG.test(name)) throw new Error('새 폴더 이름 형식이 올바르지 않습니다.');
  const parts = String(p).split('\\');
  parts[parts.length - 1] = name;
  const to = parts.join('\\');
  if (dbx.folders.some((f) => f.kind === k && f.path === to)) throw new Error('같은 이름의 폴더가 이미 있습니다.');
  let moved = 0;
  const swap = (v) => (v === p ? to : (v.startsWith(`${p}\\`) ? to + v.slice(p.length) : v));
  for (const f of dbx.folders) if (f.kind === k && (f.path === p || f.path.startsWith(`${p}\\`))) { f.path = swap(f.path); moved += 1; }
  for (const t of dbx.targets) if (t.kind === k && (t.path === p || t.path.startsWith(`${p}\\`))) { t.path = swap(t.path); moved += 1; }
  if (!moved) throw new Error('폴더를 찾을 수 없습니다.');
  save();
  return { path: to, moved };
}

/**
 * 폴더 이동(reparent) — 폴더 p 를 newParent 하위로 옮긴다(newParent='' 면 최상위).
 * renameFolder 와 같은 '프리픽스 스왑'으로 하위 폴더·대상의 경로를 함께 바꾼다.
 * 불변조건: 자기 자신/하위로 이동 금지(순환), 대상 위치 동명 폴더 충돌 거부, 이동 후 경로가
 * 10단계를 넘으면 **전부 거부**(부분 이동 금지 — 트리가 어긋나면 배정·롤백 키가 깨진다).
 */
export function moveFolder({ kind, path: p, newParent = '' }) {
  const dbx = load();
  const k = KINDS.includes(kind) ? kind : 'infra';
  const src = text(p, 620);
  if (!src) throw new Error('이동할 폴더 경로가 없습니다.');
  const parent = text(newParent, 620);
  const leaf = src.split('\\').pop();
  const to = parent ? `${parent}\\${leaf}` : leaf;
  if (to === src) return { path: src, moved: 0 };                    // 제자리(현재 부모) — no-op
  // 순환 방지: 자기 자신 또는 자기 하위로 옮길 수 없다.
  if (parent === src || parent.startsWith(`${src}\\`)) throw new Error('폴더를 자기 자신의 하위로 옮길 수 없습니다.');
  if (parent && !SAFE_PATH.test(parent)) throw new Error('대상 위치 경로 형식이 올바르지 않습니다.');
  // 대상 위치에 같은 이름의 폴더가 이미 있으면 병합하지 않고 거부.
  if (dbx.folders.some((f) => f.kind === k && f.path === to)) throw new Error('대상 위치에 같은 이름의 폴더가 이미 있습니다.');
  const swap = (v) => (v === src ? to : (v.startsWith(`${src}\\`) ? to + v.slice(src.length) : v));
  const affected = [];
  for (const f of dbx.folders) if (f.kind === k && (f.path === src || f.path.startsWith(`${src}\\`))) affected.push(f);
  for (const t of dbx.targets) if (t.kind === k && (t.path === src || t.path.startsWith(`${src}\\`))) affected.push(t);
  if (!affected.length) throw new Error('폴더를 찾을 수 없습니다.');
  // 이동 후 경로가 전부 유효(≤10단계)한지 먼저 검사 — 하나라도 넘치면 아무 것도 바꾸지 않는다.
  for (const o of affected) { const np = swap(o.path); if (!SAFE_PATH.test(np)) throw new Error(`이동하면 경로가 최대 10단계를 넘습니다: ${np}`); }
  for (const o of affected) o.path = swap(o.path);
  save();
  return { path: to, moved: affected.length };
}

/**
 * 대상 순서 재정렬 — 한 폴더(kind, path) 안 대상들의 표시 순서를 ids 순서로 굳힌다.
 * 그 폴더에 실제로 있는 대상만 order=0..n 으로 부여한다(다른 폴더 대상은 건드리지 않음).
 * order 는 buildTree 수동 정렬이 읽는다(기본값은 생성 시각이라 재정렬 전엔 생성순).
 */
export function reorderTargets({ kind, path: p, ids = [] }) {
  const dbx = load();
  const k = KINDS.includes(kind) ? kind : 'infra';
  const inFolder = new Map(dbx.targets.filter((t) => (t.kind || 'infra') === k && t.path === p).map((t) => [t.id, t]));
  let n = 0;
  (Array.isArray(ids) ? ids : []).forEach((id, i) => { const t = inFolder.get(id); if (t) { t.order = i; n += 1; } });
  if (n) save();
  return { reordered: n };
}

/**
 * 폴더 순서 재정렬 — 같은 부모(parent, '' = 최상위) 아래 형제 폴더들의 표시 순서를 paths 순서로 굳힌다.
 * order 필드를 그 형제들에만 0..n 으로 부여한다(다른 폴더는 배열 인덱스 기본을 유지 → 순서 무변).
 */
export function reorderFolders({ kind, parent = '', paths = [] }) {
  const dbx = load();
  const k = KINDS.includes(kind) ? kind : 'infra';
  const parentOf = (pp) => (pp.includes('\\') ? pp.slice(0, pp.lastIndexOf('\\')) : '');
  const byPath = new Map(dbx.folders.filter((f) => (f.kind || 'infra') === k && parentOf(f.path) === parent).map((f) => [f.path, f]));
  let n = 0;
  (Array.isArray(paths) ? paths : []).forEach((pp, i) => { const f = byPath.get(pp); if (f) { f.order = i; n += 1; } });
  if (n) save();
  return { reordered: n };
}

/** 폴더 삭제 — 기본은 비어 있을 때만. force 면 하위 대상까지 함께 삭제한다. */
export function deleteFolder({ kind, path: p, force = false }) {
  const dbx = load();
  const k = KINDS.includes(kind) ? kind : 'infra';
  const under = (v) => v === p || v.startsWith(`${p}\\`);
  const targets = dbx.targets.filter((t) => t.kind === k && under(t.path));
  if (targets.length && !force) {
    const err = new Error(`폴더에 대상 ${targets.length}개가 있습니다(먼저 이동/삭제하거나 강제 삭제).`);
    err.code = 'NOT_EMPTY';
    err.count = targets.length;
    throw err;
  }
  const before = dbx.folders.length + dbx.targets.length;
  dbx.folders = dbx.folders.filter((f) => !(f.kind === k && under(f.path)));
  if (force) dbx.targets = dbx.targets.filter((t) => !(t.kind === k && under(t.path)));
  if (dbx.folders.length + dbx.targets.length === before) throw new Error('폴더를 찾을 수 없습니다.');
  save();
  return { removedTargets: force ? targets.length : 0 };
}

export function setSort({ kind, mode }) {
  const dbx = load();
  const k = KINDS.includes(kind) ? kind : 'infra';
  dbx.sort = { ...getSort(), [k]: mode === 'name' ? 'name' : 'manual' };
  save();
  return getSort();
}

/* ── 대상/점검 CRUD ── */
export function addTarget(data) {
  const dbx = load();
  if (dbx.targets.length >= MAX_TARGETS) throw new Error(`대상은 최대 ${MAX_TARGETS}개까지입니다.`);
  const t = cleanTarget(data);
  // 전체 점검 26회차 F4(재현): 단건 추가 · 수정만 (구분 · 경로 · 이름 소문자) 중복을 보지 않았다 — 대량 등록 · CSV · 엣지 pull 은 이 키로 대상을 가린다.
  //   같은 키가 둘이면 엣지 적용이 둘째를 건너뛰어 배정이 mismatch 로 굳고(둘째는 엣지에서 영영 점검되지 않음) CSV 왕복이 실패했다.
  dupTargetCheck(dbx, t, null);
  // 경로가 폴더 목록에 없으면 자동 등록(트리에서 즉시 보이게).
  // 폴더 상한 초과로 던질 수 있으므로 대상 push 보다 **먼저** — 순서를 바꾸면 실패한 등록의
  // 대상이 메모리에 남는다.
  ensureFolderPath(dbx, t.kind, t.path);
  dbx.targets.push(t);
  save();
  return t;
}

// v2.500(감사 L4): 구분자를 리터럴 NUL 바이트로 두면 file(1) 이 이 파일을 'data' 로 보고
// grep/ripgrep 이 binary 로 분류해 **파일 전체를 건너뛴다** — 보안 감사의 사각지대를 만들지
// 않는다(루트 CLAUDE.md v2.478 오판이 같은 원인). 같은 값을 이스케이프로 쓴다.
const folderKey = (kind, p) => `${kind}\u0000${p}`;
/** 폴더 경로 인덱스 — 대량 등록에서 행마다 folders.some() 을 돌면 O(행×폴더)가 된다. */
function folderKeySet(dbx) {
  const s = new Set();
  for (const f of dbx.folders) s.add(folderKey(f.kind, f.path));
  return s;
}
/** 아직 없는 상위 경로 목록(생성 순서대로). 인덱스를 주면 그 인덱스로만 판단한다. */
function missingFolderPaths(dbx, kind, p, idx = null) {
  if (!p) return [];
  const segs = p.split('\\');
  const out = [];
  for (let i = 1; i <= segs.length; i += 1) {
    const sub = segs.slice(0, i).join('\\');
    const has = idx ? idx.has(folderKey(kind, sub))
      : dbx.folders.some((f) => f.kind === kind && f.path === sub);
    if (!has) { out.push(sub); idx?.add(folderKey(kind, sub)); }
  }
  return out;
}
function pushFolders(dbx, kind, paths) {
  for (const sub of paths) {
    dbx.folders.push({ id: 'f-' + crypto.randomUUID().slice(0, 8), kind, path: sub, createdAt: Date.now() });
  }
}
/** 상한을 **먼저** 확인한 뒤 한 번에 만든다 — 중간에 던지면 대상만 남고 폴더가 빠진다. */
function ensureFolderPath(dbx, kind, p) {
  const missing = missingFolderPaths(dbx, kind, p);
  if (!missing.length) return 0;
  if (dbx.folders.length + missing.length > MAX_FOLDERS) throw new Error(`폴더는 최대 ${MAX_FOLDERS}개까지입니다.`);
  pushFolders(dbx, kind, missing);
  return missing.length;
}

export function updateTarget(id, data, opts = {}) {
  const dbx = load();
  const i = dbx.targets.findIndex((t) => t.id === id);
  if (i < 0) return null;
  // opts.origin 은 설정 연동(svcmon/settingsSync.js)만 넘긴다 — 라우트(/targets/:id)는 data 만 넘기므로 출처를 바꿀 수 없다.
  const next = cleanTarget(data, dbx.targets[i], Object.prototype.hasOwnProperty.call(opts, 'origin') ? { origin: opts.origin } : {});
  // 반증 N3: text('') 는 이전 값을 돌려줘 담당 엣지를 비울 수 없었다 — 설정 연동 적용(담당 → 중앙)만 opts.clearAgent 로 지운다(라우트 data 로는 못 연다).
  if (opts.clearAgent === true) delete next.agent;
  // 반증 재확인 R2-N5~N7: 사람이 사용/중지를 고른 시각(humanToggleAt) — **대상에** 남긴다(시험 판정 trialTick 이 읽는다). 메모리에 미뤄 둔 취소는
  //   재시작에 사라지고 · 상한에 밀리고 · 뒤의 조작을 덮었다. 라우트 호출(opts.origin 없음)에서 사용 여부가 **실제로** 바뀔 때만(수정 창은 enabled 를 늘 싣는다).
  const prevT = dbx.targets[i];
  if (prevT.humanToggleAt) next.humanToggleAt = prevT.humanToggleAt;
  if (!Object.prototype.hasOwnProperty.call(opts, 'origin') && data && Object.prototype.hasOwnProperty.call(data, 'enabled') && (next.enabled !== false) !== (prevT.enabled !== false)) next.humanToggleAt = Math.max(Date.now(), (Number(prevT.humanToggleAt) || 0) + 1);
  // 설정 연동 1회차 S9(재현): 사라짐 처리가 남긴 '다시 나타나면 켠다'(goneOff)는 사람이 사용/중지를 바꾸면 끝난다(사람이 마지막).
  if (!Object.prototype.hasOwnProperty.call(opts, 'origin') && data && Object.prototype.hasOwnProperty.call(data, 'enabled') && next.origin?.goneOff) next.origin = clearGoneOff(next.origin);
  // 26회차 F4 · 27회차 D-6 교훈: 수정은 **키(구분 · 경로 · 이름)를 바꿀 때만** 견준다(이미 있던 중복 두 대가 사용/중지 · 주소 수정까지 잠기지 않게)
  if (dupKey(next) !== dupKey(dbx.targets[i])) dupTargetCheck(dbx, next, dbx.targets[i]);
  ensureFolderPath(dbx, next.kind, next.path);   // 실패 시 기존 대상을 덮어쓰지 않는다
  dbx.targets[i] = next;
  save();
  return dbx.targets[i];
}

export function deleteTarget(id) {
  const dbx = load();
  const before = dbx.targets.length;
  dbx.targets = dbx.targets.filter((t) => t.id !== id);
  if (dbx.targets.length === before) return false;
  save();
  return true;
}

export function addTest(targetId, data) {
  const dbx = load();
  const target = dbx.targets.find((t) => t.id === targetId);
  if (!target) return null;
  if (target.tests.length >= MAX_TESTS_PER_TARGET) throw new Error(`점검은 대상당 최대 ${MAX_TESTS_PER_TARGET}개까지입니다.`);
  if (totalTests() >= MAX_TOTAL_TESTS) throw new Error(`전체 점검 항목은 최대 ${MAX_TOTAL_TESTS}개까지입니다.`);
  const t = cleanTest(data);
  target.tests.push(t);
  save();
  return t;
}

export function updateTest(targetId, testId, data) {
  const dbx = load();
  const target = dbx.targets.find((t) => t.id === targetId);
  if (!target) return null;
  const i = target.tests.findIndex((x) => x.id === testId);
  if (i < 0) return null;
  target.tests[i] = cleanTest(data, target.tests[i]);
  save();
  return target.tests[i];
}

/**
 * 사용/중지 일괄 전환(v2.960 쉬운 등록 A) — 대상 · 점검의 `enabled` **하나만** 바꾸고 저장은 한 번.
 * 다른 칸은 건드리지 않는다(cleanTarget/cleanTest 재검증을 거치지 않는다 — 이름 · 주소 검증 실패로 켜기가 막히지 않게).
 * @param {{targets?:string[], tests?:{targetId:string,testId:string}[], enabled:boolean}} input
 * @returns {{changed:number, unchanged:number, missing:string[], agents:string[], targetIds:string[]}}
 *   agents = 바뀐 대상의 담당 엣지(배정 동기화 대상) · targetIds = 실제로 바뀐 대상(점검만 바뀐 대상 포함)
 */
export function setEnabledMany({ targets = [], tests = [], enabled, human = false, now = Date.now() } = {}) {
  const on = enabled === true;
  const dbx = load();
  const byId = new Map(dbx.targets.map((x) => [x.id, x]));
  const out = { changed: 0, unchanged: 0, missing: [], agents: [], targetIds: [] };
  const touched = new Set();
  let marked = 0;
  for (const id of new Set((Array.isArray(targets) ? targets : []).map((v) => String(v ?? '').trim()).filter(Boolean))) {
    const tg = byId.get(id);
    if (!tg) { out.missing.push(id); continue; }
    // 반증 재확인 R2-N5~N7: 사람(라우트 · human:true)이 대상의 사용/중지를 고르면 — 바뀌지 않았어도(이미 켜진 대상에 '사용') 고른 것이다 — 시각을 대상에 남긴다.
    //   시험(system)이 켜고 끄는 호출은 남기지 않는다. 시험 판정은 이 시각이 시험 시작 뒤면 사람이 고른 상태를 두고 멈춘다(trial.trialTick).
    //   반증 재확인 R3-N2: 대상마다 **늘 커지게**(벽시계가 뒤로 가도 앞 값보다 1ms 뒤) — 시험은 시작 때 값과 '바뀌었나' 로 견준다.
    if (human) { tg.humanToggleAt = Math.max(Number(now) || Date.now(), (Number(tg.humanToggleAt) || 0) + 1); marked += 1; }
    if ((tg.enabled !== false) === on) { out.unchanged += 1; continue; }
    tg.enabled = on; out.changed += 1; touched.add(tg);
    if (tg.origin?.goneOff) tg.origin = clearGoneOff(tg.origin);   // 1회차 S9
  }
  for (const p of (Array.isArray(tests) ? tests : [])) {
    const tg = byId.get(String(p?.targetId ?? '').trim());
    const x = tg?.tests.find((y) => y.id === String(p?.testId ?? '').trim());
    if (!x) { out.missing.push(`${p?.targetId}/${p?.testId}`); continue; }
    if ((x.enabled !== false) === on) { out.unchanged += 1; continue; }
    x.enabled = on; out.changed += 1; touched.add(tg);
  }
  for (const tg of touched) { out.targetIds.push(tg.id); if (String(tg.agent || '').trim()) out.agents.push(String(tg.agent).trim()); }
  out.agents = [...new Set(out.agents)];
  if (out.changed || marked) save();
  return out;
}

export function deleteTest(targetId, testId) {
  const dbx = load();
  const target = dbx.targets.find((t) => t.id === targetId);
  if (!target) return false;
  const before = target.tests.length;
  target.tests = target.tests.filter((x) => x.id !== testId);
  if (target.tests.length === before) return false;
  save();
  return true;
}

/** 대상 동일성 — 한 폴더 안에서는 이름이 식별자다(CSV 행 그룹핑과 같은 키). */
// 설정 연동 1회차 S12(재현): 구분자가 공백이라 '…\\서울 법인'+'idrac-01' 과 '…\\서울'+'법인 idrac-01' 이 같은 키였다 — 이름 · 경로에 못 쓰는 제어 문자로.
const dupKey = (t) => `${t.kind}\u0001${t.path}\u0001${t.name.toLowerCase()}`;
/** 단건 추가 · 수정의 중복 검사(26회차 F4) — 자기 자신(self)은 뺀다. 대량 등록(planBulkTargets)과 같은 키. */
function dupTargetCheck(dbx, t, self) {
  const k = dupKey(t);
  const hit = dbx.targets.find((x) => x !== self && dupKey(x) === k);
  if (hit) throw new Error(`같은 폴더(${t.path || '최상위'})에 같은 이름의 대상이 이미 있습니다 — '${String(hit.name).slice(0, 80)}'(이름은 대소문자를 가리지 않습니다).`);
}

/**
 * 대량 등록(가져오기·자동 생성) — 검증을 **전량 끝낸 뒤** 한 번의 저장으로 커밋한다.
 *
 * 이전 구현의 문제 3가지를 함께 고친다.
 *  - 트랜잭션이 아니었다: 중간 행이 실패해도 앞 행은 커밋돼 부분 등록이 남았다.
 *  - 중복 검사가 없었다: 같은 (구분·경로·이름) 을 몇 번 가져와도 대상이 계속 늘었다.
 *  - 상한을 대상 수만 봤다: 전체 점검·폴더 상한을 넘겨도 오류 없이 통과했다
 *    (5,000행×50점검 = 25만 점검, 폴더 5,420개가 오류 0건으로 등록됨).
 *
 * @param {object[]} list
 * @param {{atomic?:boolean, dedup?:boolean, batch?:string}} opts
 *   atomic=false 는 오류 행을 건너뛰고 나머지를 커밋한다(가져오기 미리보기에서 쓰지 않는다).
 * @returns {{added:number, errors:object[], skipped:object[], newFolders:number, newTests:number,
 *            committed:boolean, saved:boolean}}
 */
export function bulkAddTargets(list = [], { atomic = true, dedup = true, batch = '', trustedOrigin = false, trustedBatch = false } = {}) {
  const dbx = load();
  const plan = planBulkTargets(list, { dedup, batch, trustedOrigin, trustedBatch });
  const fail = plan.over.length > 0 || (atomic && plan.errors.length > 0);
  if (fail) {
    return {
      added: 0,
      errors: [...plan.errors, ...plan.over.map((reason) => ({ row: 0, name: '', reason }))],
      skipped: plan.skipped,
      newFolders: 0,
      newTests: 0,
      committed: false,
      saved: true,
    };
  }

  for (const { target, folders } of plan.prepared) {
    pushFolders(dbx, target.kind, folders);
    dbx.targets.push(target);
  }
  const saved = plan.prepared.length ? save({ immediate: true }) : true;
  return {
    added: plan.prepared.length,
    errors: plan.errors,
    skipped: plan.skipped,
    newFolders: plan.newFolders,
    newTests: plan.newTests,
    committed: true,
    saved: saved !== false,
  };
}

/**
 * 대량 등록 계획 — **저장하지 않고** 커밋과 똑같은 검증을 수행한다.
 * 미리보기와 실제 등록이 다른 코드로 판정하면 "미리보기는 통과인데 등록은 실패"가 생긴다.
 */
export function planBulkTargets(list = [], { dedup = true, batch = '', trustedOrigin = false, trustedBatch = false } = {}) {
  const dbx = load();
  const errors = [];
  const skipped = [];
  const prepared = [];      // { target, folders: string[] }
  const folderIdx = folderKeySet(dbx);
  const nameIdx = new Set();
  if (dedup) for (const t of dbx.targets) nameIdx.add(dupKey(t));
  let newFolders = 0;
  let newTests = 0;
  const startTests = totalTests();   // 호출당 1회(전수 순회를 행마다 돌리지 않는다)

  list.forEach((row, i) => {
    try {
      // trustedOrigin 은 설정 연동만 켠다 — 가져오기·대량 등록 행의 origin 은 버린다(cleanOrigin 머리말).
      // 26회차 F6: 행의 batch 는 trustedBatch(엣지 pull 롤백이 이전 배포분을 되살릴 때 — 서버가 발급했던 태그)일 때만 쓴다
      const t = cleanTarget(row && typeof row === 'object' ? row : {}, null, { ...(trustedOrigin ? { origin: row?.origin } : {}), batch: (trustedBatch && row?.batch) || batch });
      const key = dupKey(t);
      if (dedup && nameIdx.has(key)) {
        skipped.push({ row: i + 1, name: t.name, path: t.path, reason: '이미 있는 대상(구분+경로+이름 중복)' });
        return;
      }
      const tests = Array.isArray(row?.tests) ? row.tests : [];
      if (tests.length > MAX_TESTS_PER_TARGET) throw new Error(`점검은 대상당 최대 ${MAX_TESTS_PER_TARGET}개까지입니다.`);
      t.tests = tests.map((x) => cleanTest(x));
      const folders = missingFolderPaths(dbx, t.kind, t.path, folderIdx);
      nameIdx.add(key);
      newFolders += folders.length;
      newTests += t.tests.length;
      // row 는 입력 순번(1부터) — 미리보기 표가 CSV 행 번호와 같은 체계로 표시한다.
      prepared.push({ row: i + 1, target: t, folders });
    } catch (e) { errors.push({ row: i + 1, name: row?.name || '', reason: e.message }); }
  });

  // 상한은 행마다 오류를 넣지 않고 **1건으로** 보고한다(2,000행이면 응답이 수백 KB 가 된다).
  const over = [];
  if (dbx.targets.length + prepared.length > MAX_TARGETS) over.push(`대상 상한 초과: 기존 ${dbx.targets.length} + 신규 ${prepared.length} > ${MAX_TARGETS}`);
  if (startTests + newTests > MAX_TOTAL_TESTS) over.push(`전체 점검 상한 초과: 기존 ${startTests} + 신규 ${newTests} > ${MAX_TOTAL_TESTS}`);
  if (dbx.folders.length + newFolders > MAX_FOLDERS) over.push(`폴더 상한 초과: 기존 ${dbx.folders.length} + 신규 ${newFolders} > ${MAX_FOLDERS}`);

  return {
    prepared, errors, skipped, over, newFolders, newTests,
    before: { targets: dbx.targets.length, tests: startTests, folders: dbx.folders.length },
    after: {
      targets: dbx.targets.length + prepared.length,
      tests: startTests + newTests,
      folders: dbx.folders.length + newFolders,
    },
  };
}

/**
 * 배치 롤백 — 대량 등록/가져오기가 붙인 `batch` 태그로 **그 배치만** 지운다.
 * `expectedCount` 를 주면 개수가 다를 때 아무것도 지우지 않는다(미리보기 이후 목록이
 * 바뀐 상태에서 엉뚱한 범위를 지우는 것을 막는다).
 */
export function deleteTargetsByBatch(batchId, { expectedCount = null } = {}) {
  const id = String(batchId || '').trim();
  if (!id) return { removed: 0, tests: 0, error: '배치 ID 가 필요합니다.' };
  const dbx = load();
  const hit = dbx.targets.filter((t) => t.batch === id);
  if (!hit.length) return { removed: 0, tests: 0, error: '그 배치로 등록된 대상이 없습니다(이미 삭제되었을 수 있습니다).' };
  if (expectedCount !== null && Number(expectedCount) !== hit.length) {
    return { removed: 0, tests: 0, error: `대상 수가 다릅니다(예상 ${expectedCount}, 실제 ${hit.length}). 목록을 새로 고친 뒤 다시 시도하세요.` };
  }
  let tests = 0;
  for (const t of hit) tests += t.tests.length;
  dbx.targets = dbx.targets.filter((t) => t.batch !== id);
  const saved = save({ immediate: true });
  return { removed: hit.length, tests, saved: saved !== false };
}

/** 배치별 현재 대상 수 — 롤백 화면이 '지금 몇 개 남아 있는지' 표시할 때 쓴다. */
export function batchCounts() {
  const m = new Map();
  for (const t of load().targets) {
    if (!t.batch) continue;
    const cur = m.get(t.batch) || { targets: 0, tests: 0 };
    cur.targets += 1;
    cur.tests += t.tests.length;
    m.set(t.batch, cur);
  }
  return m;
}

export function _resetCache() { db = null; byTestId = null; rev += 1; dirty = false; _readErr = null; _reader.reset(); }
