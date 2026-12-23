/**
 * 장비 TLS 상대 인증(2026-10-09 검토 S-02) — 자격증명을 보내는 HTTPS 연결이 **정말 그 장비인지** 확인한다.
 *
 * 왜: vCenter·Horizon·스토리지·SAN·iDRAC/OME·NSX·CVP 수집은 자체서명 장비 호환을 위해 인증서 검증을 꺼 두는 것이
 * 기본이었다(env 를 'true' 로 둘 때만 검증). 그 상태에서 경로를 가로챈 쪽은 자기 서버로 접속을 유도해 로그인 비밀번호·AD 계정·
 * 세션 토큰을 그대로 받는다. TLS 로 암호화돼도 상대가 누구인지 확인하지 않으면 그 상대에게 비밀을 보내는 것이다.
 *
 * 판정(연결마다, **핸드셰이크 직후·HTTP 요청 바이트를 보내기 전**):
 *   ① CA 체인 — 시스템(Node 기본) 루트 + 사설 CA 번들(CONFIG_DIR/tls-ca-bundle.pem)로 체인이 맞고 호스트 이름도 맞으면 통과
 *   ② 장비별 지문 — ①이 아니면 peerTrust 의 승인 지문(SHA-256)과 대조한다(정책 enforce: 승인된 것만 · observe: 처음 보는 장비는
 *      관찰 기록 후 통과, 바뀐 지문은 거부 — security/peerTrust.js 머리말)
 *   ③ 그 밖은 소켓을 파기하고 `ERR_TLS_PEER_UNTRUSTED` 로 실패한다 — 요청·자격증명은 나가지 않는다.
 *
 * 모드(env — security/tlsMode.js): 미설정 = 위 판정('verify') · true = ①만('strict') · false = **명시적 예외**('insecure' —
 * 예전처럼 어떤 인증서든 받는다. tlsTrustStatus().exceptions 에 드러난다).
 *
 * 규칙
 *   - 전역 디스패처(setGlobalDispatcher)·전역 CA(tls.setDefaultCACertificates)를 바꾸지 않는다 — 수집기별 로컬 Agent 의 connect 함수다.
 *   - 거부 오류는 인증 실패와 **다른 코드·문구**다(`authFailed` 를 붙이지 않고 '인증 실패'·401 같은 낱말을 쓰지 않는다) —
 *     authGuard 가 이 거부를 자격증명 거부로 읽어 주기 수집을 '인증 정지' 시키면 안 된다.
 *   - TLS 세션 재사용: 판정을 통과한 연결의 세션만 기억한다(재개 연결은 인증서를 다시 보내지 않으므로 — 재개는 처음 판정한 서버의
 *     마스터 비밀을 가진 쪽만 할 수 있다). 승인 지문 경로로 통과한 세션은 재개 때도 peerTrust 를 다시 묻는다(그 사이 거부·삭제 반영).
 *   - IP 등록 장비는 SNI 를 보내지 않는다(RFC 6066 — undici 와 같은 규칙). 호스트 이름 검사는 IP SAN 으로 한다.
 */
import tls from 'node:tls';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildConnector } from 'undici';
import { config } from '../config.js';
import { checkPeer, getPeerPolicy, normalizeFingerprint, peerApproveWhere } from './peerTrust.js';
import { tlsModeInfo, TLS_VERIFY_MODES } from './tlsMode.js';
import { inRetryWindow } from '../util/jsonFileRead.js';
import { inCollectWorker, workerAsk, workerNote, WORKER_ASK_TIMEOUT_MS } from '../util/workerMode.js'; // 수집 작업자는 판정하지 않는다 — 포탈에 묻는다(아래 '수집 작업자')
import { envPositive } from '../util/envNumber.js';
import { markNotSent } from '../util/notSent.js';

export { tlsModeFromEnv, tlsModeInfo, TLS_VERIFY_MODES } from './tlsMode.js';

export const TLS_PEER_ERROR_CODE = 'ERR_TLS_PEER_UNTRUSTED';
export const CA_BUNDLE_FILE = 'tls-ca-bundle.pem';
const CA_BUNDLE_MAX_BYTES = 4194304;     // 4MB — 사설 CA 번들로 충분한 크기
const CA_BUNDLE_MAX_CERTS = 500;
const SESSION_MAX = 512;                 // 연결 대상별 검증된 TLS 세션(연결 함수마다)
const SESSION_TTL_MS = 600000;           // 10분 — 그 뒤에는 인증서를 다시 받아 판정한다
const RECENT_MAX = 50;
const WARN_EVERY_MS = 600000;            // 같은 대상·같은 사유의 콘솔 경고는 10분에 1줄
const WARN_KEYS_MAX = 2000;

const BEGIN = '-----BEGIN CERTIFICATE-----';
const END = '-----END CERTIFICATE-----';

/** 화면·문구용 이름 */
const LABEL = {
  vcenter: 'vCenter', nsx: 'NSX', idrac: 'iDRAC/BMC', ome: 'OME', horizon: 'Horizon',
  storage: '스토리지 REST', sanswitch: 'SAN 스위치 REST', cvp: 'CVP',
};

/** TLS 상대 인증 실패. `code` 는 인증 실패와 겹치지 않는다. */
export class TlsPeerError extends Error {
  constructor(message, info) {
    super(message);
    this.name = 'TlsPeerError';
    this.code = TLS_PEER_ERROR_CODE;
    this.tlsPeer = info;
  }
}

/** 오류 사슬(cause) 안의 TlsPeerError(없으면 null) — 호출부가 문구·종류를 고를 때 쓴다. */
export function tlsPeerErrorOf(err) {
  for (let e = err, i = 0; e && i < 6; e = e.cause, i += 1) {
    if (e.code === TLS_PEER_ERROR_CODE) return e;
  }
  return null;
}
export const isTlsPeerError = (err) => !!tlsPeerErrorOf(err);
/** fetch 가 던진 'fetch failed' 대신 판정 오류 자체를 돌려준다(문구 = 대상·지문·조치). 아니면 원래 오류. */
export const unwrapTlsPeer = (err) => tlsPeerErrorOf(err) || err;

/**
 * 연결 테스트 화면의 '이 지문을 등록하시겠습니까?' 제안(v3.112) — 오류 사슬의 TlsPeerError 에서 대상·지문·사유만 꺼낸다(비밀 없음).
 * 등록 자체는 기존 승인 API(POST /api/admin/security/peer-trust/approve — admin·전체 범위·confirmVerified·감사)가 한다. 이 함수는
 * '그 API 로 풀리는 거부인가' 만 판정한다(사유는 **허용 목록** — 모르는 사유는 열지 않는다):
 *   · 엄격 모드(CA 체인만)는 승인 지문을 쓰지 않는다 — 등록해도 연결되지 않는다(사설 CA 번들이 조치 — 이 문구는 CA 로 풀리는 거부에만)
 *   · 관리자가 거부한 지문(rejected)은 빠른 등록으로 되살리지 않는다 — 설정 › 장비 신뢰에서 직접 판단한다
 *     (설정 화면의 '최근 거부' 승인 — web peerTrustText.js rejectApprovable — 은 확인 대화상자를 거쳐 rejected 도 승인할 수 있다:
 *      이 함수가 여는 것 ⊆ 그 화면이 여는 것. server/test/tlsApproveOffer3112.test.js ④ 가 같은 입력으로 대조한다)
 *   · 그 밖의 사유(인증서 없음 · 지문 못 읽음 · 재개 세션 · 판정 중 오류)는 사유에 맞는 이유만 — 원인을 장비로 단정하지 않는다(반증 3)
 *   · 허용 사유인데 지문 · 호스트 · 포트가 없으면 등록할 값이 없다
 * 반환 null(TLS 상대 거부가 아님) 또는 { kind:'tls', subsystem, host, port, mode, reason, chainError, fingerprint, approvable, why }.
 */
const QUICK_APPROVE_REASONS = new Set(['unknown', 'not-approved', 'changed']);
const OFFER_REASON_WHY = Object.freeze({
  'no-cert': '장비가 인증서를 내지 않아 등록할 지문이 없습니다 — 이 거부는 지문 등록으로 풀리지 않습니다.',
  'bad-fingerprint': '인증서 지문을 읽지 못해 등록할 수 없습니다 — 이 거부는 지문 등록으로 풀리지 않습니다.',
  'resumed-unknown': '기억하지 않은 TLS 세션이 재개된 거부라 이 거부는 지문 등록으로 풀리지 않습니다 — 연결 테스트를 다시 실행해 보세요.',
  internal: '이 포탈이 인증서를 판정하는 중 오류가 나 이 거부는 지문 등록으로 풀리지 않습니다 — 잠시 뒤 다시 시험하고, 계속되면 서버 로그를 확인하세요.',
  'verdict-unavailable': '인증서 판정을 받지 못해 이 거부는 지문 등록으로 풀리지 않습니다 — 잠시 뒤 다시 시험하세요.',
});
export function tlsApprovalOffer(err) {
  const t = tlsPeerErrorOf(err)?.tlsPeer;
  if (!t || typeof t !== 'object') return null;
  const port = Number(t.port);
  const fingerprint = normalizeFingerprint('tls', t.fingerprint || '') || '';
  const out = {
    kind: 'tls', subsystem: String(t.subsystem || ''), host: String(t.host || ''), port: Number.isInteger(port) ? port : null,
    mode: String(t.mode || ''), reason: String(t.reason || ''), chainError: t.chainError ? String(t.chainError) : null,
    fingerprint, approvable: false, why: '',
  };
  // 재반증 1: 엄격 모드 문구('사설 CA 를 등록하세요')는 CA 로 풀리는 거부에만 — 인증서 없음 · 지문 못 읽음 · 판정 오류는 엄격 모드에서도 사유 문구가 먼저다
  //   (judgeTlsFacts 는 strict 에서도 지문 없음을 no-cert · bad-fingerprint 로 먼저 거부한다 — 그 장비는 CA 를 등록해도 풀리지 않는다).
  const STRICT_WHY = '이 수집기는 엄격 모드(CA 체인만)라 지문 등록으로는 연결되지 않습니다 — 사설 CA 를 CONFIG_DIR/tls-ca-bundle.pem 로 등록하세요.';
  if (out.reason === 'rejected') out.why = '관리자가 거부한 지문입니다 — 다시 신뢰하려면 설정 › 장비 신뢰에서 직접 처리하세요.';
  else if (OFFER_REASON_WHY[out.reason]) out.why = OFFER_REASON_WHY[out.reason];
  else if (out.mode === 'strict') out.why = STRICT_WHY;
  else if (!QUICK_APPROVE_REASONS.has(out.reason)) out.why = '이 거부는 지문 등록으로 풀리지 않습니다.';
  else if (!fingerprint) out.why = '장비가 낸 인증서 지문이 없어 등록할 수 없습니다.';
  else if (!out.host || !out.port) out.why = '호스트·포트를 알 수 없어 등록할 수 없습니다.';
  else out.approvable = true;
  return out;
}

/* ── 사설 CA 번들 ─────────────────────────────────────────────────────────── */

let _bundle = { key: 'none', certs: [], info: { present: false } };
let _bundleCheckedAt = 0;

export function caBundlePath() { return path.join(config.configDir, CA_BUNDLE_FILE); }

/** PEM 블록 선형 추출(정규식 없이 indexOf — 긴 입력에서 역추적이 없다). */
function pemBlocks(text) {
  const out = [];
  let otherBlocks = 0;
  let pos = 0;
  for (;;) {
    const b = text.indexOf(BEGIN, pos);
    if (b < 0) break;
    const e = text.indexOf(END, b + BEGIN.length);
    if (e < 0) { out.push({ bad: 'END 표식 없음' }); break; }
    out.push({ pem: text.slice(b, e + END.length) });
    pos = e + END.length;
    if (out.length > CA_BUNDLE_MAX_CERTS) break;
  }
  // 인증서가 아닌 블록(개인키 등)은 쓰지 않는다 — 개수만 밝힌다(번들에 개인키를 두면 안 된다).
  for (let p = 0; ;) {
    const i = text.indexOf('-----BEGIN ', p);
    if (i < 0) break;
    if (!text.startsWith(BEGIN, i)) otherBlocks++;
    p = i + 11;
  }
  return { blocks: out, otherBlocks };
}

const cnOf = (s) => {
  if (!s) return '';
  if (typeof s === 'object') return String(s.CN || s.O || '').slice(0, 200);
  const m = /(?:^|\n|,\s*)CN=([^\n,]{1,200})/.exec(String(s));
  return m ? m[1] : String(s).slice(0, 200);
};

function parseBundle(text) {
  const { blocks, otherBlocks } = pemBlocks(text);
  const certs = [];
  const items = [];
  const errors = [];
  const now = Date.now();
  blocks.forEach((b, idx) => {
    if (b.bad) { errors.push({ index: idx + 1, reason: b.bad }); return; }
    try {
      const x = new crypto.X509Certificate(b.pem);
      const exp = Date.parse(x.validTo);
      items.push({
        subject: cnOf(x.subject), issuer: cnOf(x.issuer), validTo: x.validTo, fingerprint256: x.fingerprint256,
        ca: x.ca === true, expired: Number.isFinite(exp) ? exp < now : null,
      });
      certs.push(b.pem);
    } catch (e) {
      errors.push({ index: idx + 1, reason: `인증서를 읽지 못했습니다(${String(e?.code || e?.message || e).slice(0, 80)})` });
    }
  });
  return { certs, items, errors, otherBlocks, truncated: blocks.length > CA_BUNDLE_MAX_CERTS };
}

/** 번들을 읽는다(파일 mtime·size 가 그대로면 다시 읽지 않는다 · 1초에 한 번만 stat). */
export function loadCaBundle({ force = false } = {}) {
  const now = Date.now();
  if (!force && inRetryWindow(now, _bundleCheckedAt + 1000, 1000)) return _bundle;   // 반증 11f S2: 시계가 뒤로 가면(now < at) 곧바로 다시 읽는다 — 한쪽 비교는 읽기 오류 동안의 값을 그 차만큼 굳혔다
  _bundleCheckedAt = now;
  const file = caBundlePath();
  let st;
  try { st = fs.statSync(file); } catch (e) {
    if (e?.code === 'ENOENT') {
      if (_bundle.key !== 'none') _bundle = { key: 'none', certs: [], info: { present: false, file } };
      else _bundle.info = { present: false, file };
      return _bundle;
    }
    const key = `err|${e?.code || ''}`;
    if (_bundle.key !== key) _bundle = { key, certs: [], info: { present: true, file, error: `읽지 못했습니다(${String(e?.code || e?.message || e).slice(0, 80)})` } };
    return _bundle;
  }
  const key = `${st.mtimeMs}|${st.size}|${st.ino}`;
  if (!force && key === _bundle.key) return _bundle;
  if (!st.isFile()) { _bundle = { key, certs: [], info: { present: true, file, error: '파일이 아닙니다' } }; return _bundle; }
  if (st.size > CA_BUNDLE_MAX_BYTES) {
    _bundle = { key, certs: [], info: { present: true, file, error: `크기 상한(${CA_BUNDLE_MAX_BYTES} 바이트)을 넘었습니다 — 쓰지 않습니다`, bytes: st.size } };
    console.warn(`[tlsTrust] ${file} 이(가) 크기 상한을 넘어 사설 CA 번들을 쓰지 않습니다(${st.size} 바이트).`);
    return _bundle;
  }
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    // 110회차(재현): 읽기 오류를 **stat 열쇠로 기억하지 않는다** — 그 열쇠(mtime · size · inode)는 권한을 고쳐도(chmod 는 mtime 을 바꾸지 않는다) · 일시 오류(EIO)가
    //   지나가도 그대로라, 번들이 다시 읽히는데도 재시작 전까지 '읽지 못했습니다' 로 남아 사설 CA 로 서명한 장비가 계속 거부됐다. 오류 전용 열쇠로 두면 다음 확인(1초 뒤)이 다시 읽는다.
    const code = String(e?.code || e?.message || e).slice(0, 80);
    _bundle = { key: `err-read|${code}`, certs: [], info: { present: true, file, error: `읽지 못했습니다(${code})` } };
    return _bundle;
  }
  const p = parseBundle(text);
  _bundle = {
    key, certs: p.certs,
    info: {
      present: true, file, bytes: st.size, mtime: st.mtimeMs, loadedAt: now,
      certs: p.certs.length, notCa: p.items.filter((x) => !x.ca).length, expired: p.items.filter((x) => x.expired === true).length,
      errors: p.errors, otherBlocks: p.otherBlocks, truncated: p.truncated, items: p.items.slice(0, 100),
    },
  };
  if (p.errors.length || p.otherBlocks) {
    console.warn(`[tlsTrust] 사설 CA 번들 ${file}: 인증서 ${p.certs.length}개를 읽었고 읽지 못한 블록 ${p.errors.length}개 · 인증서가 아닌 블록 ${p.otherBlocks}개는 쓰지 않습니다.`);
  }
  return _bundle;
}

let _defaultRoots = null;
/** Node 기본 신뢰 저장소(NODE_EXTRA_CA_CERTS 포함 — `ca` 를 주면 기본 저장소를 **대체**하므로 합친다). */
function defaultRoots() {
  if (_defaultRoots) return _defaultRoots;
  let list = null;
  try { if (typeof tls.getCACertificates === 'function') list = tls.getCACertificates('default'); } catch { list = null; }
  if (!Array.isArray(list) || !list.length) {
    list = [...tls.rootCertificates];
    const extra = process.env.NODE_EXTRA_CA_CERTS;
    if (extra) {
      try { list = list.concat(pemBlocks(fs.readFileSync(extra, 'utf8')).blocks.filter((b) => b.pem).map((b) => b.pem)); } catch { /* Node 가 이미 경고한다 */ }
    }
  }
  _defaultRoots = list;
  return list;
}

const CTX_KEYS = ['minVersion', 'maxVersion', 'ciphers', 'secureOptions', 'ecdhCurve', 'sigalgs'];
const _ctxCache = new Map(); // `${bundleKey}|${optsKey}` → SecureContext

function secureContextFor(tlsOpts, bundle) {
  const ctxOpts = {};
  for (const k of CTX_KEYS) if (tlsOpts[k] !== undefined) ctxOpts[k] = tlsOpts[k];
  const key = `${bundle.key}|${JSON.stringify(ctxOpts)}`;
  let ctx = _ctxCache.get(key);
  if (ctx) return ctx;
  if (_ctxCache.size > 32) _ctxCache.clear();
  // 번들이 비어 있으면 ca 를 주지 않는다 — Node 기본 저장소(NODE_EXTRA_CA_CERTS 포함)를 그대로 쓴다.
  ctx = tls.createSecureContext(bundle.certs.length ? { ...ctxOpts, ca: [...defaultRoots(), ...bundle.certs] } : ctxOpts);
  _ctxCache.set(key, ctx);
  return ctx;
}

/* ── 상태·기록 ─────────────────────────────────────────────────────────────── */

const _subsystems = new Map(); // name → { name, label, mode, envKey, envRaw, unknownEnv, counts, lastRejectAt }
const _recent = [];            // 최근 거부(화면용)
const _warned = new Map();     // `${subsystem}|${host}|${port}|${reason}` → at

function registerSubsystem(name, { mode, envKey, envRaw, unknownEnv, label, strictHint }) {
  let s = _subsystems.get(name);
  if (!s) {
    s = { name, label: label || LABEL[name] || name, modes: {}, envKey: envKey || '', envRaw: envRaw ?? null, unknownEnv: !!unknownEnv,
      strictHint: strictHint || '', counts: { chain: 0, pin: 0, observed: 0, resumed: 0, insecure: 0, rejected: 0, plain: 0 }, lastRejectAt: null };
    _subsystems.set(name, s);
  }
  if (strictHint) s.strictHint = strictHint;
  s.modes[mode] = true;
  if (envKey) { s.envKey = envKey; s.envRaw = envRaw ?? null; s.unknownEnv = !!unknownEnv; }
  return s;
}

function noteReject(sub, info) {
  sub.counts.rejected++;
  sub.lastRejectAt = Date.now();
  _recent.push({ at: sub.lastRejectAt, subsystem: sub.name, host: info.host, port: info.port, reason: info.reason,
    chainError: info.chainError || null, fingerprint: info.fingerprint || null, mode: info.mode });
  if (_recent.length > RECENT_MAX) _recent.splice(0, _recent.length - RECENT_MAX);
  const wk = `${sub.name}|${info.host}|${info.port}|${info.reason}|${info.fingerprint || ''}`;
  const last = _warned.get(wk) || 0;
  if (Date.now() - last > WARN_EVERY_MS) {
    if (_warned.size > WARN_KEYS_MAX) _warned.clear();
    _warned.set(wk, Date.now());
    console.warn(`[tlsTrust] ${info.message}`);
  }
}

const CHAIN_TEXT = {
  CERT_HAS_EXPIRED: '인증서가 만료됐습니다',
  CERT_NOT_YET_VALID: '인증서 유효 기간이 아직 시작되지 않았습니다',
  ERR_TLS_CERT_ALTNAME_INVALID: '인증서의 이름이 접속 주소와 다릅니다',
  DEPTH_ZERO_SELF_SIGNED_CERT: '자체서명 인증서입니다',
  SELF_SIGNED_CERT_IN_CHAIN: '신뢰하지 않는 자체서명 CA 가 서명했습니다',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: '신뢰하는 CA 가 서명하지 않았습니다',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: '신뢰하는 CA 가 서명하지 않았습니다',
  UNABLE_TO_GET_ISSUER_CERT: '신뢰하는 CA 가 서명하지 않았습니다',
};
const PIN_TEXT = {
  unknown: '승인된 지문이 없습니다',
  changed: '이전에 기록된 인증서와 지문이 다릅니다(인증서 교체·중간자 가능성, 또는 같은 주소 뒤 다른 서버 — 로드밸런서면 서버마다 지문을 확인해 추가 승인하거나 발급 CA 를 등록)',
  rejected: '관리자가 거부한 지문입니다',
  'not-approved': '관찰만 된 지문이고 아직 승인되지 않았습니다',
  'bad-fingerprint': '인증서 지문을 읽지 못했습니다',
  'no-cert': '장비가 인증서를 내지 않았습니다',
  'resumed-unknown': '기억하지 않은 TLS 세션이 재개됐습니다',
};

/**
 * 거부 문구. v2.731(A1-02): 승인할 노드를 말한다 — 엣지가 만든 문구는 스냅샷 오류로 중앙 화면에 실리는데 승인 저장소·CA 번들·env 는
 * 노드마다 따로라 중앙에서는 조치할 수 없다(peerTrust.js peerApproveWhere). ⚠ '장비 인증서를 신뢰할 수 없어 연결을 끊었습니다' 는
 * 표지(util/authGuard.js PEER_REJECT_MARKERS·로그 분석 probe)라 바꾸지 말 것.
 */
function buildMessage({ sub, host, port, mode, chainError, reason, fingerprint }) {
  const where = `${sub.label} ${host}:${port}`;
  const chain = chainError ? `CA 검증: ${CHAIN_TEXT[chainError] || chainError}` : '';
  const pin = mode === 'strict' ? '' : `지문: ${PIN_TEXT[reason] || reason}`;
  const why = [chain, pin].filter(Boolean).join(' · ');
  const fp = fingerprint ? ` · 제시된 인증서 SHA-256 ${fingerprint}` : '';
  let node = { text: '설정 › 장비 신뢰(SSH 호스트키·TLS 인증서)', note: '' };
  try { node = peerApproveWhere(); } catch { /* 문구만 덜 구체적이 된다 — 거부 판정은 그대로 */ }
  const fix = mode === 'strict'
    ? `${sub.envKey ? `${sub.envKey}=true(엄격 — CA 체인만 허용)` : 'CA 체인만 허용(엄격)'}이므로 사설 CA 를 CONFIG_DIR/${CA_BUNDLE_FILE} 로 등록하거나 ${sub.strictHint || (sub.envKey ? `${sub.envKey} 를 지워 승인 지문을 허용하세요` : '승인 지문을 허용하도록 설정을 바꾸세요')}`
    : `${node.text} 화면에서 이 지문을 확인해 승인하거나, 사설 CA 를 CONFIG_DIR/${CA_BUNDLE_FILE} 로 등록하세요`;
  return `${where} 장비 인증서를 신뢰할 수 없어 연결을 끊었습니다(요청·자격증명은 보내지 않았습니다) — ${why}${fp} — ${fix}${node.note ? `(${node.note})` : ''}`;
}

/* ── 판정 ──────────────────────────────────────────────────────────────────── */

/**
 * 핸드셰이크가 끝난 TLS 소켓을 판정한다(node:https 경로는 'secureConnect' 에서 불러 쓴다).
 * @returns {{ok:boolean, via?:string, reason?:string, fingerprint?:string, meta?:object, error?:TlsPeerError}}
 */
export function judgeTlsSocket(socket, { subsystem = 'other', mode = 'verify', host, port, idName, cached = null } = {}) {
  return judgeTlsFacts(tlsFactsOf(socket, { host, idName, cached }), { subsystem, mode, host, port });
}

/**
 * 소켓에서 **판정 재료**만 뽑는다(읽기뿐 — 집계 · 저장소 · 콘솔을 건드리지 않는다). 재료는 평범한 값이라 프로세스 사이 통로를 탄다
 * (수집 작업자가 이것을 포탈에 보내 판정을 받는다 — 아래 '수집 작업자').
 * @returns {{resumed:true, cached:({via:string, fingerprint:string, meta:object|null}|null)} | {resumed:false, fingerprint:string, hadRaw?:boolean, meta?:object, chainError?:(string|null)}}
 */
export function tlsFactsOf(socket, { host, idName, cached = null } = {}) {
  if (typeof socket.isSessionReused === 'function' && socket.isSessionReused()) {
    return { resumed: true, cached: cached ? { via: cached.via, fingerprint: cached.fingerprint, meta: cached.meta || null } : null };
  }
  const cert = (typeof socket.getPeerCertificate === 'function' && socket.getPeerCertificate(false)) || {};
  const fingerprint = normalizeFingerprint('tls', cert.fingerprint256 || '');
  if (!fingerprint) return { resumed: false, fingerprint: '', hadRaw: !!cert.fingerprint256 };
  const meta = { subject: cnOf(cert.subject), issuer: cnOf(cert.issuer), validTo: cert.valid_to || '' };
  // 체인·이름: Node 가 rejectUnauthorized:false 여도 판정은 해 둔다(authorized/authorizationError). 이름은 직접 다시 본다.
  let chainError = null;
  if (!socket.authorized) chainError = String(socket.authorizationError?.code || socket.authorizationError || 'UNKNOWN');
  if (!chainError) {
    let nameErr = null;
    try { nameErr = tls.checkServerIdentity(idName || host, cert); } catch (e) { nameErr = e; }
    if (nameErr) chainError = 'ERR_TLS_CERT_ALTNAME_INVALID';
  }
  return { resumed: false, fingerprint, meta, chainError };
}

/**
 * 재료로 판정하고 **기록한다**(하위 시스템 집계 · 최근 거부 · 콘솔 · 장비 신뢰 저장소 checkPeer — 관찰 · 승인 대기 · 감사 로그).
 * 판정은 이 함수 하나다: 포탈 안 수집은 judgeTlsSocket 이, 수집 작업자의 연결은 포탈이 통로로 받은 재료로(answerWorkerTlsJudge) 부른다.
 * ⚠ 수집 작업자 안에서 부르지 말 것 — 작업자에는 승인 목록이 없다(peerTrust 가 거절한다).
 */
export function judgeTlsFacts(facts, { subsystem = 'other', mode = 'verify', host, port } = {}) {
  const sub = _subsystems.get(subsystem) || registerSubsystem(subsystem, { mode });
  const p = Number(port) || 443;
  const reject = (reason, extra = {}) => {
    const info = { host, port: p, mode, reason, ...extra };
    info.message = buildMessage({ sub, ...info });
    noteReject(sub, info);
    return { ok: false, reason, fingerprint: extra.fingerprint || null, error: new TlsPeerError(info.message, { subsystem, ...info }) };
  };
  if (facts?.resumed) {
    // 재개된 세션은 인증서를 다시 보내지 않는다(getPeerCertificate 가 빈 객체 — Node 22 실측). 판정을 통과한 세션만 기억하므로
    // 재개 = 처음 판정한 서버와 같은 마스터 비밀. 지문 경로로 통과했던 세션은 그 사이의 거부·삭제를 반영하려 다시 묻는다.
    const cached = facts.cached;
    if (!cached) return reject('resumed-unknown');
    if (cached.via === 'pin' && mode !== 'strict') {
      const r = checkPeer('tls', host, p, cached.fingerprint, cached.meta || {});
      if (!r.ok) return reject(r.reason, { fingerprint: cached.fingerprint });
    }
    sub.counts.resumed++;
    return { ok: true, via: cached.via, fingerprint: cached.fingerprint, meta: cached.meta };
  }
  const fingerprint = facts?.fingerprint || '';
  if (!fingerprint) return reject(facts?.hadRaw ? 'bad-fingerprint' : 'no-cert');
  const meta = facts.meta || {};
  const chainError = facts.chainError || null;
  if (!chainError) { sub.counts.chain++; return { ok: true, via: 'chain', fingerprint, meta }; }
  if (mode === 'strict') return reject('chain', { chainError, fingerprint });
  const r = checkPeer('tls', host, p, fingerprint, meta);
  if (r.ok) {
    if (r.reason === 'approved') sub.counts.pin++; else sub.counts.observed++;
    return { ok: true, via: 'pin', reason: r.reason, fingerprint, meta };
  }
  return reject(r.reason, { chainError, fingerprint });
}

/* ── 수집 작업자(collectWorker/) — 판정은 포탈이 한다 ──────────────────────────────
 *
 * 수집 작업자 프로세스도 이 모듈로 장비에 붙는다(같은 연결 함수). 그런데 판정에 필요한 승인 · 회수 목록(peer-trust.json)과 기록
 * (관찰 · 승인 대기 · 감사 로그 · 화면의 거부 집계)은 포탈의 것이다. 작업자가 저장소를 따로 읽어 스스로 판정하면 ① 포탈에서 방금
 * 회수한 지문을 작업자가 한동안 계속 받아들이고 ② 작업자가 본 '처음 보는 장비' · '바뀐 지문' 이 승인 화면에 나타나지 않고 ③ 두 프로세스가
 * 같은 파일을 각자의 사본으로 덮어쓴다. 그래서 작업자는 핸드셰이크가 끝난 소켓에서 **재료만**(tlsFactsOf) 뽑아 포탈에 묻고(workerAsk
 * 'tls-judge'), 포탈이 judgeTlsFacts 로 판정 · 기록해 답한다. 답을 받지 못하면(시한 · 통로 끊김 · 포탈 거절) **연결을 끊는다**(닫힌 쪽).
 * 요청 · 자격증명은 판정 뒤에만 나간다(연결 함수가 판정 전에는 소켓을 넘기지 않는다 — 포탈 안 수집과 같다).
 */

const KNOWN_VIA = new Set(['chain', 'pin']);
const strOf = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
function metaOf(m) {
  if (!m || typeof m !== 'object') return {};
  const o = {};
  for (const k of ['subject', 'issuer', 'validTo']) { const v = strOf(m[k], 200); if (v) o[k] = v; }
  return o;
}

/**
 * 포탈 쪽: 작업자가 보낸 재료를 정제해 판정하고, 통로로 돌려줄 평범한 답을 만든다(collectWorker/notes.js 가 부른다).
 * 모양이 맞지 않으면 던진다(작업자는 거절로 받아 연결을 끊는다). 아는 칸만 · 글자 상한 · 지문은 다시 정규화한다.
 */
export function answerWorkerTlsJudge(payload) {
  const bad = (why) => Object.assign(new Error(`tls-judge: ${why}`), { code: 'BAD_WORKER_ASK' });
  if (inCollectWorker()) throw bad('포탈에서만 판정합니다');
  const o = payload && typeof payload === 'object' ? payload : null;
  if (!o) throw bad('본문 없음');
  const subsystem = strOf(o.subsystem, 32);
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(subsystem)) throw bad('하위 시스템 이름');
  if (!TLS_VERIFY_MODES.includes(o.mode) || o.mode === 'insecure') throw bad('모드');   // insecure 는 판정하지 않는 경로다(물어 올 일이 없다)
  const host = strOf(o.host, 255);
  const port = Number(o.port);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) throw bad('주소');
  const f = o.facts && typeof o.facts === 'object' ? o.facts : null;
  if (!f) throw bad('재료 없음');
  let facts;
  if (f.resumed === true) {
    const c = f.cached && typeof f.cached === 'object' ? f.cached : null;
    const cfp = c ? normalizeFingerprint('tls', strOf(c.fingerprint, 200)) : '';
    facts = { resumed: true, cached: c && KNOWN_VIA.has(c.via) && cfp ? { via: c.via, fingerprint: cfp, meta: metaOf(c.meta) } : null };
  } else {
    const fingerprint = normalizeFingerprint('tls', strOf(f.fingerprint, 200)) || '';
    facts = fingerprint
      // chainError 는 Node 의 오류 코드 꼴만(대문자 · 숫자 · 밑줄) — 자유 글로 받으면 작업자가 줄바꿈을 넣어 포탈 콘솔 · 감사 줄에 가짜 줄을 만든다(재점검 보안 축 — 재현)
      ? { resumed: false, fingerprint, meta: metaOf(f.meta), chainError: /^[A-Z0-9_]{1,64}$/.test(String(f.chainError ?? '')) ? String(f.chainError) : (f.chainError ? 'UNKNOWN' : null) }
      : { resumed: false, fingerprint: '', hadRaw: f.hadRaw === true };
  }
  const v = judgeTlsFacts(facts, { subsystem, mode: o.mode, host, port });
  if (v.ok) return { ok: true, via: v.via, reason: v.reason || null, fingerprint: v.fingerprint, meta: v.meta || null };
  const info = v.error?.tlsPeer || {};
  return { ok: false, reason: v.reason, fingerprint: v.fingerprint || null, message: String(v.error?.message || '').slice(0, 2_000),
    info: { subsystem, host, port, mode: o.mode, reason: v.reason, chainError: info.chainError || null, fingerprint: v.fingerprint || null } };
}

/** 포탈 쪽: 작업자의 '판정 없는 연결' 집계(예외 모드 · 평문)를 같은 칸에 더한다(collectWorker/notes.js). */
export function noteWorkerTlsCount(payload) {
  const subsystem = strOf(payload?.subsystem, 32);
  const key = payload?.key;
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(subsystem) || (key !== 'insecure' && key !== 'plain')) return false;
  const sub = _subsystems.get(subsystem) || registerSubsystem(subsystem, { mode: key === 'insecure' ? 'insecure' : 'verify' });
  sub.counts[key]++;
  return true;
}

/**
 * 작업자가 포탈의 판정을 기다리는 시한(기본 10초 · 환경 변수 `COLLECT_WORKER_ASK_TIMEOUT_MS` 1 ~ 60초). 포탈이 이 시간 안에 답하지 못하면 그 연결은 닫힌다(그 주기는 작업자 장애로 — '오래됨').
 * 포탈이 자주 바빠 답이 늦는 현장에서 늘릴 수 있다(늘린 만큼 연결 하나가 그 시간 동안 판정을 기다린다).
 */
const VERDICT_TIMEOUT_MS = Math.max(1_000, envPositive(process.env.COLLECT_WORKER_ASK_TIMEOUT_MS, WORKER_ASK_TIMEOUT_MS, { max: 60_000 }));
/** 작업자 쪽: 포탈에 판정을 묻는다 → judgeTlsSocket 과 같은 모양의 결과(거부는 같은 TlsPeerError). 답을 못 받으면 거부. */
async function askPortalVerdict(socket, { sub, subsystem, mode, host, port, idName, cached }) {
  let ans;
  try {
    ans = await workerAsk('tls-judge', { subsystem, mode, host, port, facts: tlsFactsOf(socket, { host, idName, cached }) }, { timeoutMs: VERDICT_TIMEOUT_MS });
  } catch (e) {
    const info = { subsystem, host, port, mode, reason: 'verdict-unavailable' };
    // 포탈이 **답하지 못한** 것(시한 · 통로)과 **거절로 답한** 것을 가른다(util/workerMode.js askFail): 앞의 것은 vCenter 의 문제가 아니라 우리 쪽 장애다 —
    //   표지를 달아 배분이 'vCenter 연결 실패' 대신 작업자 장애(유예)로 다루게 한다(재점검 반증 C-5: 포탈이 10초 멈추면 멀쩡한 vCenter 가 연결 실패로 적혔다). 닫히는 것은 같다.
    const unanswered = e?.askFail !== 'refused';
    return { ok: false, reason: info.reason, fingerprint: null,
      error: Object.assign(new TlsPeerError(`${sub.label} ${host}:${port} 인증서 판정을 받지 못해 연결을 끊었습니다(요청·자격증명은 보내지 않았습니다) — 수집 작업자가 포탈에 물었지만 답을 받지 못했습니다(${String(e?.message || e).slice(0, 120)}) — 다음 주기에 다시 시도합니다`, info), unanswered ? { workerFault: 'verdict-unavailable' } : {}) };
  }
  if (ans?.ok === true && KNOWN_VIA.has(ans.via)) return { ok: true, via: ans.via, reason: ans.reason || undefined, fingerprint: ans.fingerprint, meta: ans.meta || undefined };
  const info = { ...(ans?.info && typeof ans.info === 'object' ? ans.info : {}), subsystem, host, port, mode, reason: strOf(ans?.reason, 40) || 'rejected' };
  return { ok: false, reason: info.reason, fingerprint: ans?.fingerprint || null,
    error: new TlsPeerError(strOf(ans?.message, 2_000) || `${sub.label} ${host}:${port} 인증서 판정을 받지 못해 연결을 끊었습니다(요청·자격증명은 보내지 않았습니다) — 포탈의 답을 읽지 못했습니다`, info) };
}

/* ── undici connect 함수 ───────────────────────────────────────────────────── */

const CTX_OR_VERIFY_KEYS = new Set([...CTX_KEYS, 'ca', 'rejectUnauthorized', 'timeout', 'checkServerIdentity', 'secureContext']);

/**
 * 장비 수집기 Agent 의 `connect` 함수를 만든다 — `new Agent({ connect: deviceTlsConnect({...}) })`.
 * @param {object} o
 * @param {string} o.subsystem   'vcenter' | 'nsx' | 'idrac' | 'ome' | 'horizon' | 'storage' | 'sanswitch' | 'cvp' …
 * @param {string} [o.envKey]    모드를 정한 env 이름(상태·문구용)
 * @param {*}      [o.envRaw]    그 env 원문(process.env.X) — mode 를 생략하면 이것으로 정한다
 * @param {string} [o.mode]      'verify' | 'strict' | 'insecure'
 * @param {object} [o.tls]       tls.connect 옵션(lookup·minVersion·ciphers·secureOptions·timeout …). rejectUnauthorized·ca 는 무시한다.
 * @param {string} [o.strictHint] 엄격 모드 거부 문구의 조치(env 가 아닌 화면 설정으로 엄격을 켜는 수집기 — CVP)
 */
/** 판정 없이 지나가는 연결(예외 모드 · 평문)의 집계 — 작업자에서는 포탈의 같은 칸에 더해지게 알린다(화면의 '예외 사용 중' 횟수가 멈추지 않게). */
function bumpUnjudged(sub, key) {
  if (inCollectWorker()) { workerNote('tls-count', { subsystem: sub.name, key }); return; }
  sub.counts[key]++;
}

/** 접속 함수가 돌려주는 오류에는 ‘요청 전’ 표지를 단다 — 요청(자격증명)은 이 콜백이 소켓을 넘긴 뒤에만 나간다(util/notSent.js neverSent 가 읽는다). */
const beforeRequest = (cb) => (err, socket) => (err ? cb(markNotSent(err)) : cb(null, socket));

export function deviceTlsConnect({ subsystem, envKey = '', envRaw, mode, tls: tlsOpts = {}, label, strictHint, resume = true } = {}) {
  // v3.25(3단계): resume:false — TLS 세션을 이어 쓰지 않는다(매번 전체 핸드셰이크). WinRM NTLM 채널 바인딩은 연결마다 서버 인증서가 필요한데 이어 쓴 세션은 인증서를 주지 않는다(실측).
  const info = tlsModeInfo(envRaw);
  const m = TLS_VERIFY_MODES.includes(mode) ? mode : info.mode;
  const sub = registerSubsystem(subsystem, { mode: m, envKey, envRaw: envKey ? info.raw : null, unknownEnv: envKey ? info.unknown : false, label, strictHint });
  if (envKey && info.unknown) console.warn(`[tlsTrust] ${envKey}='${info.raw}' 은(는) 모르는 값입니다 — 검증(승인 지문 허용)으로 동작합니다(true=엄격 · false=예외).`);
  const timeout = Number.isFinite(Number(tlsOpts.timeout)) && Number(tlsOpts.timeout) > 0 ? Number(tlsOpts.timeout) : undefined;
  const base = {};
  for (const [k, v] of Object.entries(tlsOpts)) if (!CTX_OR_VERIFY_KEYS.has(k)) base[k] = v;

  if (m === 'insecure') {
    // 명시적 예외 — 예전 동작 그대로(어떤 인증서든). 상태가 '예외 사용 중' 으로 말한다.
    console.warn(`[tlsTrust] ⚠ ${sub.label}: ${envKey || '설정'} 으로 인증서 검증 예외를 쓰고 있습니다 — 이 경로의 자격증명은 상대 확인 없이 전송됩니다.`);
    const raw = buildConnector({ ...tlsOpts, rejectUnauthorized: false, ...(resume ? {} : { maxCachedSessions: 0 }), ...(timeout ? { timeout } : {}) });
    return function connect(opts, cb) {
      bumpUnjudged(sub, opts?.protocol === 'https:' ? 'insecure' : 'plain');
      return raw(opts, beforeRequest(cb));
    };
  }

  const plain = buildConnector({ ...base, ...(timeout ? { timeout } : {}) });
  const sessions = new Map(); // `${idName}|${port}` → { session, via, fingerprint, meta, at, bundleKey }
  const remember = (key, session, v, bundleKey) => {
    if (!resume) return;   // 이어 쓰지 않는 연결(WinRM)의 세션은 기억하지 않는다(같은 주소의 다른 기능이 꺼내 쓰지 않게)
    if (!session) return;
    if (sessions.size >= SESSION_MAX && !sessions.has(key)) sessions.delete(sessions.keys().next().value);
    sessions.set(key, { session, via: v.via, fingerprint: v.fingerprint, meta: v.meta, at: Date.now(), bundleKey });
  };

  return function connect(opts, cb) {
    const callback = beforeRequest(cb);
    if (opts?.protocol !== 'https:') { bumpUnjudged(sub, 'plain'); return plain(opts, callback); }
    const hostname = String(opts.hostname || '');
    const port = Number(opts.port) || 443;
    const sni = opts.servername || base.servername || (net.isIP(hostname) ? '' : hostname);
    const idName = sni || hostname;
    const bundle = loadCaBundle();
    const key = `${idName}|${port}`;
    let cached = sessions.get(key) || null;   // 세션 목록은 이 연결 함수(하위 시스템) 안에만 있다 — resume:false 면 아무것도 기억하지 않아 비어 있다
    if (cached && (cached.bundleKey !== bundle.key || Date.now() - cached.at > SESSION_TTL_MS)) { sessions.delete(key); cached = null; }
    const connector = buildConnector({
      ...base,
      secureContext: secureContextFor(tlsOpts, bundle),
      rejectUnauthorized: false,           // 판정은 아래에서 — Node 가 먼저 끊으면 승인 지문 경로를 쓸 수 없다
      maxCachedSessions: 0,                // 세션은 판정을 통과한 것만 직접 기억한다
      ...(cached ? { session: cached.session } : {}),
      ...(timeout ? { timeout } : {}),
    });
    let verdict = null;
    let lastSession = null;
    const sock = connector(opts, (err, socket) => {
      if (err) return callback(err);
      const internal = (e) => ({ ok: false, error: new TlsPeerError(`${sub.label} ${hostname}:${port} 인증서 판정 중 오류 — 연결을 끊었습니다(${String(e?.message || e).slice(0, 120)})`, { subsystem, host: hostname, port, reason: 'internal' }) });
      const settle = (v) => {
        if (!v.ok) {
          sessions.delete(key);
          try { socket.destroy(v.error); } catch { /* 이미 닫힘 */ }
          return callback(v.error);
        }
        // 판정을 기다리는 동안(수집 작업자는 포탈에 묻는다 — 최대 10초) 장비가 소켓을 닫았으면 통과 답이 와도 넘기지 않는다(점검 C5: 닫힌 소켓이 넘어가
        //   요청이 건별 시한까지 붙잡혔다). 연결 오류로 돌려주면 부른 쪽이 여느 연결 실패처럼 다룬다.
        if (socket.destroyed) {
          sessions.delete(key);
          return callback(Object.assign(new Error(`${hostname}:${port} 연결이 인증서 판정 중에 닫혔습니다`), { code: 'ECONNRESET' }));
        }
        verdict = v;
        if (lastSession) remember(key, lastSession, v, bundle.key);
        return callback(null, socket);
      };
      if (inCollectWorker()) {
        // 수집 작업자 — 포탈에 묻는다(위 '수집 작업자'). 답이 오기 전에는 소켓을 넘기지 않는다(요청 · 자격증명이 나가지 않는다).
        askPortalVerdict(socket, { sub, subsystem, mode: m, host: hostname, port, idName, cached }).then(settle, (e) => settle(internal(e)));
        return undefined;
      }
      let v;
      try {
        v = judgeTlsSocket(socket, { subsystem, mode: m, host: hostname, port, idName, cached });
      } catch (e) {
        v = internal(e);
      }
      return settle(v);
    });
    // TLS 1.2 는 핸드셰이크 중, 1.3 은 그 뒤(티켓)에 온다 — 판정을 통과한 소켓의 것만 기억한다.
    sock.on('session', (s) => { lastSession = s; if (verdict) remember(key, s, verdict, bundle.key); });
    return sock;
  };
}

/* ── 상태 ──────────────────────────────────────────────────────────────────── */

/**
 * 화면·진단용 상태 — 사설 CA 번들 로드 결과, 수집기별 모드·예외 env, 판정 횟수, 최근 거부.
 * 비밀은 없다(지문·호스트·포트뿐). 범위 계정에 낼지는 라우트가 정한다(전 법인 장비 주소가 들어 있다).
 */
export function tlsTrustStatus() {
  const b = loadCaBundle();
  const subsystems = [..._subsystems.values()].map((s) => ({
    subsystem: s.name, label: s.label, modes: Object.keys(s.modes), envKey: s.envKey || null, envRaw: s.envRaw,
    unknownEnv: s.unknownEnv, exception: !!s.modes.insecure, strict: !!s.modes.strict,
    counts: { ...s.counts }, lastRejectAt: s.lastRejectAt,
  })).sort((a, z) => (a.subsystem < z.subsystem ? -1 : 1));
  let peerPolicy = null;
  try { peerPolicy = getPeerPolicy('tls'); } catch { peerPolicy = null; }
  return {
    caBundle: { ...b.info, file: caBundlePath() },
    defaultRoots: { count: defaultRoots().length, extraEnv: !!process.env.NODE_EXTRA_CA_CERTS },
    peerPolicy,
    subsystems,
    exceptions: subsystems.filter((s) => s.exception).map((s) => ({ subsystem: s.subsystem, label: s.label, envKey: s.envKey })),
    recentRejects: [..._recent].reverse(),
  };
}

/** 테스트 전용 */
export function _resetTlsTrustForTest() {
  _bundle = { key: 'none', certs: [], info: { present: false } };
  _bundleCheckedAt = 0;
  _ctxCache.clear();
  _recent.length = 0;
  _warned.clear();
  for (const s of _subsystems.values()) { for (const k of Object.keys(s.counts)) s.counts[k] = 0; s.lastRejectAt = null; }
}
