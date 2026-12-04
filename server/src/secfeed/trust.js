/**
 * secfeed/trust.js — 보안 자료 꾸러미의 **전용 신뢰 키**(v3.79 · 설계 docs/design/secfeed-bundle/README.md 결정 8 · §9 S-01).
 *
 * - 신뢰 키는 저장소 파일 `server/src/secfeed/secfeed-signing-keys.json` 하나(포탈 릴리스와 함께 배포된다). 호스트 파일 · 화면 · env 로 키를 늘리는 길은 두지 않는다.
 * - **포탈 릴리스 키와 겹치면 전체를 못 믿음(fatal)** 으로 본다 — 꾸러미를 만드는 예약 실행(사람이 누르지 않는다)이 포탈 업그레이드 manifest 까지
 *   서명할 수 있는 키를 쥐면 안 된다(signatureCore 의 신뢰 키에는 용도 구분이 없다 — checkPayload 가 키 ↔ 종류를 보지 않는다).
 *   반대 방향(포탈 릴리스 키로 서명한 꾸러미)도 이 목록에 없으니 거부된다.
 * - 회수(revoked)는 이 파일과 포탈 릴리스 목록 어디서 와도 이긴다(릴리스 쪽에서 회수한 키를 여기서 되살리지 못한다).
 * - 읽기 실패 · 형식 오류는 fatal(빈 목록으로 보지 않는다 — '아무것도 믿지 않음' 과 '못 읽음' 을 섞지 않되, 둘 다 꾸러미를 받지 않는다).
 * - 호스트의 업그레이드 키 파일(`CONFIG_DIR/release-signing-keys.conf` — 업그레이드 신뢰에 키를 더하는 곳)도 본다(점검 A1-03): 그 파일의 **키 추가**에
 *   꾸러미 키가 있으면 겹침(fatal — 호스트 관리자가 꾸러미 공개키를 업그레이드 신뢰에 넣은 오조작), 그 파일의 **회수**는 꾸러미 키에도 적용한다
 *   (현장의 긴급 회수 경로 — 회수는 더 엄격해질 뿐이다). 파일이 없으면(ENOENT 만) 건너뛰고, 못 읽거나 형식이 틀리면 fatal(겹침을 확인하지 못했다).
 *   경로는 서버 런타임(service.js)이 configureSecfeedTrust 로 넣는다 — CI 스크립트는 config 를 불러오지 않는다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseKeysDoc, mergeTrust } from '../upgrade/signatureCore.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SECFEED_KEYS_FILE = path.join(HERE, 'secfeed-signing-keys.json');
// 포탈 릴리스 키 목록 — upgrade/signature.js REPO_KEYS_FILE 과 같은 파일(그 모듈은 config 를 불러와 CI 스크립트에서 쓰기 무겁다 — 경로만 같게)
export const RELEASE_KEYS_FILE = path.join(HERE, '..', 'upgrade', 'release-signing-keys.json');
const KEYS_FILE_MAX = 262_144;
let _hostFileOf = () => null;
/** 서버 런타임 — 호스트 업그레이드 키 파일 경로(함수). CI 스크립트는 부르지 않는다(호스트 파일 없음). */
export function configureSecfeedTrust({ hostReleaseFile = null } = {}) { _hostFileOf = typeof hostReleaseFile === 'function' ? hostReleaseFile : () => hostReleaseFile; _cache = null; }

function readDoc(file, label, { optional = false } = {}) {
  let st;
  try { st = fs.statSync(file); } catch (e) {
    if (optional && e?.code === 'ENOENT') return { missing: true };
    return { errors: [`${label} 를 읽지 못했습니다(${e?.code || 'stat'})`] };
  }
  if (!st.isFile() || st.size > KEYS_FILE_MAX) return { errors: [`${label} 가 일반 파일이 아니거나 너무 큽니다`] };
  try { return { doc: JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) { return { errors: [`${label} 를 읽지 못했습니다(${e?.code || 'JSON 아님'})`] }; }
}

/**
 * 순수 판정 — 두 목록의 문서로 꾸러미 신뢰를 만든다.
 * @returns {{ byId: Map, activeCount: number, revokedCount: number, errors: string[], fatal: boolean, overlap: string[] }}
 */
export function buildSecfeedTrust(secfeedDoc, releaseDoc, hostDoc = null) {
  const own = parseKeysDoc(secfeedDoc, 'secfeed');
  const rel = parseKeysDoc(releaseDoc, 'release');
  const host = hostDoc == null ? null : parseKeysDoc(hostDoc, 'host');
  const errors = [];
  for (const e of own.errors) errors.push(e);
  // 릴리스 목록을 온전히 읽지 못하면 겹침을 확인하지 못한다 — 받지 않는다
  if (rel.errors.length) errors.push(`포탈 릴리스 키 목록에 형식 오류가 있어 키 겹침을 확인하지 못했습니다(${String(rel.errors[0]).slice(0, 120)})`);
  if (host?.errors.length) errors.push(`호스트 업그레이드 키 파일(release-signing-keys.conf)에 형식 오류가 있어 키 겹침을 확인하지 못했습니다(${String(host.errors[0]).slice(0, 120)})`);
  const relIds = new Set([...rel.keys.map((k) => k.keyId), ...rel.revokedIds]);
  for (const k of host?.keys || []) relIds.add(k.keyId);   // 호스트 파일의 키 추가도 업그레이드 신뢰다(회수 항목은 아래에서 회수로)
  // 겹침 — 업그레이드 신뢰(릴리스 목록 · 회수 포함 · 호스트 키 추가)에 있는 keyId 가 꾸러미 목록의 쓸 수 있는 키이면 용도 분리가 깨진 것이다
  const overlap = own.keys.filter((k) => !k.revoked && !own.revokedIds.has(k.keyId) && relIds.has(k.keyId)).map((k) => k.keyId);
  if (overlap.length) errors.push(`꾸러미 신뢰 키가 포탈 업그레이드 키와 같습니다(${overlap.join(', ')}) — 용도를 나눈 전용 키여야 합니다`);
  // 회수는 어느 목록에서 와도 이긴다(꾸러미 목록에 있는 키에만 — 다른 회수 항목은 세지 않는다)
  const ownIds = new Set(own.keys.map((k) => k.keyId));
  const relRevoked = [...rel.revokedIds, ...(host ? host.revokedIds : [])].filter((id) => ownIds.has(id));
  const merged = mergeTrust([own, { keys: [], revokedIds: new Set(relRevoked), errors: [] }]);
  const fatal = errors.length > 0;
  return { byId: fatal ? new Map() : merged.byId, activeCount: fatal ? 0 : merged.activeCount, revokedCount: merged.revokedCount, errors, fatal, overlap };
}

let _cache = null; let _at = 0;
let _forTest = null;
/** 시험 전용 — 신뢰를 바꿔 끼운다(운영 코드는 부르지 않는다). */
export function _setSecfeedTrustForTest(t) { _forTest = t; _cache = null; }

/** 꾸러미 신뢰(60초 기억 — 파일이 바뀌어도 1분 안에 반영). */
export function loadSecfeedTrust({ file = SECFEED_KEYS_FILE, releaseFile = RELEASE_KEYS_FILE, hostFile = _hostFileOf(), now = Date.now() } = {}) {
  if (_forTest) return _forTest;
  if (_cache && now - _at < 60_000) return _cache;
  const a = readDoc(file, '꾸러미 신뢰 키 목록(secfeed-signing-keys.json)');
  const b = readDoc(releaseFile, '포탈 릴리스 키 목록(release-signing-keys.json)');
  const h = hostFile ? readDoc(hostFile, '호스트 업그레이드 키 파일(release-signing-keys.conf)', { optional: true }) : { missing: true };
  const fatalOf = (errors) => ({ byId: new Map(), activeCount: 0, revokedCount: 0, errors, fatal: true, overlap: [] });
  let t;
  if (a.errors) t = fatalOf(a.errors);
  else if (b.errors) t = fatalOf(b.errors);   // 겹침을 확인하지 못하면 받지 않는다
  else if (h.errors) t = fatalOf(h.errors);
  else t = buildSecfeedTrust(a.doc, b.doc, h.missing ? null : h.doc);
  _cache = t; _at = now;
  return t;
}

/** 화면 · 상태용 요약(공개키 원문은 싣지 않는다). */
export function trustSummary(t = loadSecfeedTrust()) {
  return { active: t.activeCount, revoked: t.revokedCount, fatal: !!t.fatal, errors: (t.errors || []).map((e) => String(e).slice(0, 200)).slice(0, 5), keyIds: [...t.byId].filter(([, k]) => !k.revoked).map(([id]) => id).slice(0, 10) };
}
