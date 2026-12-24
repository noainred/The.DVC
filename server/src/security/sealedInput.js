/**
 * security/sealedInput.js — 신뢰 경계 입력의 봉인 모양 값을 400 으로 거절하는 미들웨어(보안 잔여 11-27 G2 후속 반증 S-3 — 실제 HTTP 라우트 재현).
 *
 * 왜: 낮은 신뢰 주체(엣지 자기등록 — 공유 CENTRAL_TOKEN 이면 아무 엣지나 · 범위 admin)가 진짜 비밀 칸에 'enc$1$aes-256-gcm$15$x' 같은 글자를 쓰면 평문 정책에서는
 *   그대로 디스크에 남고, 다음 읽기에서 키 없음(_keyMissing)이 확정돼 모드와 무관하게 **설치 전체의 비밀 저장**이 멈췄다(관리자 화면으로 되돌릴 수 없음).
 *   판정은 secretVault.sealedInputPath 하나(비밀 칸 이름 · isSealed) — 여기는 배선만 한다.
 *
 * 배선(index.js): 전역 JSON 파서 바로 뒤 · 모든 /api 라우터 앞에 한 번. 라우트마다 넣지 않는 이유 — 비밀 칸을 받는 라우트가 37개 비밀 파일(SECRET_FILES)의 등록부
 *   라우트에 흩어져 있고 새 라우트가 빠뜨리면 같은 결함이 재발한다(전수 대조는 이름으로 하는 편이 확실하다). 전역 파서보다 앞에 마운트되는 라우터(수집기 · 물리서버 이벤트)는
 *   자기 파서를 갖으므로 비밀을 쓰는 핸들러 첫 줄에서 `rejectSealedInput` 을 부른다
 *   (수집기 /idrac-scan — 중앙이 보낸 iDRAC · iLO 계정을 엣지 등록부에 쓴다 · 자기 파서에도 verify 를 붙인다).
 *
 * 비용: body-parser `verify` 로 **원문 바이트**를 먼저 본다(sealScanVerify) — 봉인 모양 값이 파싱 뒤 문자열 앞에 오려면 원문에 'enc$1$' 글자 그대로나
 *   \u 탈출(JSON 의 다른 탈출은 이 여섯 글자를 만들지 못한다)이 있어야 한다. 둘 다 없으면 순회하지 않는다(엣지 inventory 같은 큰 push 가 매번 순회하지 않게).
 *   utf-8 이 아닌 문자 집합(body-parser 1.20 JSON 파서는 'utf-' 로 시작하는 것만 받고 나머지는 415 — iconv-lite 0.4 가 아는 utf-16 · utf-7 이 남는다 ·
 *   latin1 · iso-8859-1 · us-ascii 는 415, utf-32 는 iconv-lite 가 몰라 415 — G2 후속 반증 3회차 T-5 실측으로 정정)이면
 *   원문으로 판단하지 않고 순회한다(utf-7 은 '+ACQ-' 처럼 '$' 를 감춘다 — 실측). verify 를 거치지 않은 본문(다른 파서)도 순회한다.
 *
 * 제외(SEALED_INPUT_SKIP — 넓히면 test/secResidual1127G2Input.test.js 와 docs/rules/security-api.md 를 함께):
 *   · /api/auth/login — 아무 파일에도 쓰지 않는다. 그런 글자로 시작하는 비밀번호를 가진 기존 계정을 400 으로 잠그지 않게.
 *   · /api/admin/vcenters/import — vCenter 등록부 JSON 가져오기(화면의 '파일 업로드'). 같은 포탈(같은 키)의 암호화된 vcenters.json 을 다시 넣는 정당한 경로이고,
 *     전 법인 admin + csvPerm 전용이다(같은 내용을 서버 파일 경로 import-file 로도 넣는다 — 그쪽은 본문이 아니라 이 미들웨어와 무관).
 *   경로는 소문자 · 끝 '/' 제거로 맞춘다(Express 기본 라우팅은 대소문자 · 끝 '/' 를 가리지 않는다). 맞추지 못한 변형은 검사 쪽으로 떨어진다(더 막는 쪽).
 */
import { sealedInputPath, SEALED_INPUT_CODE, SEALED_INPUT_REASON } from './secretVault.js';

const PREFIX_BYTES = Buffer.from('enc$1$', 'utf8');
const ESCAPE_BYTES = Buffer.from('\\u', 'utf8');

/** express.json({ verify }) — 원문 사전 거름. req._vpSealScan = 'clean'(순회 불필요) | 'suspect'(순회). */
export function sealScanVerify(req, _res, buf, encoding) {
  const enc = String(encoding || '').toLowerCase();
  if (enc !== 'utf-8' && enc !== 'utf8') { req._vpSealScan = 'suspect'; return; }
  req._vpSealScan = buf && (buf.includes(PREFIX_BYTES) || buf.includes(ESCAPE_BYTES)) ? 'suspect' : 'clean';
}

export const SEALED_INPUT_SKIP = Object.freeze(['/api/auth/login', '/api/admin/vcenters/import']);

const PATH_MAX = 512;
function normPath(p) {
  const s = String(p || '');
  if (s.length > PATH_MAX) return '';
  let e = s.length;
  while (e > 1 && s.charCodeAt(e - 1) === 47) e--;
  return s.slice(0, e).toLowerCase();
}

// 같은 경로 · 칸의 경고는 1분에 한 번(공유 토큰 엣지가 되풀이해도 콘솔이 넘치지 않게). 값은 싣지 않는다.
const WARN_MS = 60_000;
const _warned = new Map();
function warnOnce(req, field) {
  const key = `${normPath(req.path)}|${field}`;
  const now = Date.now();
  if (now - (_warned.get(key) || 0) < WARN_MS) return;
  if (_warned.size > 256) _warned.clear();
  _warned.set(key, now);
  const who = req.centralAuth?.agent || req.get?.('X-Agent-Name') || '';
  console.warn(`[security] 봉인 모양 값 거절(400 ${SEALED_INPUT_CODE}) — ${req.method} ${normPath(req.path) || '(긴 경로)'} 칸 ${field} · 보낸 쪽 ${req.ip || '?'}${who ? ` · 주장한 이름 ${String(who).slice(0, 64)}` : ''}`);
}

/**
 * 가져오기 본문(CSV · 붙여넣은 글 · 서비스 모니터의 content)은 글자 한 칸이라 비밀 칸 이름으로 보는 판정에 걸리지 않았다 — 평문 포탈에 그런 비밀번호 한 줄이 들어가면 재시작 뒤 비밀 저장이 모두 거절된다(재현 — iDRAC CSV).
 *   내보내기 파일에는 봉인 값이 실리지 않으므로 이 글자가 있을 까닭이 없다. 칸을 나누기 전이라 어느 칸인지는 말하지 않는다.
 * 라우트가 읽는 그대로 본다(재현 — 다섯 모양이 지나갔다): 따옴표로 쪼갠 칸(CSV 해석이 따옴표를 뗀다)과 제어 문자로 쪼갠 칸(util/bulkText.js clean 이 지운다)은 그 글자를 빼고 · 배열로 감싼 글은 라우트의 String() 처럼 이어서 · JSON 글은 앞 공백이 얼마든 풀어서.
 *   그래서 원문 바이트의 사전 거름(clean)과 무관하게 본다 — 쪼갠 글자는 원문에 없다. 이 칸이 있는 요청에만 드는 비용이다.
 */
const asText = (v) => { if (typeof v === 'string') return v; if (!Array.isArray(v)) return ''; try { return String(v); } catch { return ''; } };
const DROPPED = /["\u0000-\u001f\u007f]/g;   // eslint-disable-line no-control-regex -- 해석하면서 사라지는 글자
function sealedText(v) {
  const s = asText(v); if (!s) return false;
  if (s.replace(DROPPED, '').includes('enc$1$')) return true;
  const j = s.trimStart();   // 바이트 순서 표지(U+FEFF)도 공백으로 떼인다
  if (j[0] !== '[' && j[0] !== '{') return false;
  try { return !!sealedInputPath(JSON.parse(j), { acyclic: true }); } catch { return false; }
}
const PASTE_PATH = /\/import|\/agent-deploy\/bulk(?:\/|$)/;   // 붙여넣은 글을 줄마다 풀어 저장하는 라우트 — 대량 배포는 경로에 import 가 없어 지나갔다(재현)
function importTextField(req, b) {
  const paste = PASTE_PATH.test(normPath(req.path)); const hit = ['csv', ...(paste ? ['text', 'content'] : [])].find((k) => sealedText(b[k])); if (hit) return hit;
  // 빈 칸을 채우는 공통값도 글처럼 해석된다 — 따옴표로 쪼갠 값 · 배열이 객체 판정을 지나 저장됐다(재현)
  const d = paste && b.defaults && typeof b.defaults === 'object' ? b.defaults : null;
  const k = d && Object.keys(d).find((x) => sealedText(d[x])); return k ? `defaults.${k}` : '';
}

// 판정 + 응답 한 번(미들웨어 · 핸들러 공용). 거절해 응답했으면 true. 본문이 객체가 아니면(파싱 안 됨 · 다른 형식) 넘긴다.
// onReject — 거절을 따로 적을 곳(index.js 가 준다: 엣지 push 가 여기서 막히면 중앙 라우터의 기록 훅까지 가지 못해 데이터 흐름 지도에 아무것도 남지 않았다 — v3.130.1).
//   이 모듈은 라우터를 import 하지 않는다(의존 방향) · 기록이 던져도 응답은 나간다.
function rejectWith(req, res, skipSet, onReject) {
  const b = req.body;
  if (!b || typeof b !== 'object') return false;
  const imp = importTextField(req, b);
  if (!imp && req._vpSealScan === 'clean') return false;
  if (skipSet && skipSet.size && skipSet.has(normPath(req.path))) return false;
  const field = imp || sealedInputPath(b, { acyclic: true });   // req.body = 파서 출력(JSON.parse · qs — 나무만 만든다 · 순환 없음): 경로 위 집합 비용을 내지 않는다(G2 반증 4회차 U-1)
  if (!field) return false;
  warnOnce(req, field);
  if (onReject) { try { onReject(req, { status: 400, code: SEALED_INPUT_CODE, field }); } catch { /* 기록은 best-effort */ } }
  res.status(400).json({ ok: false, code: SEALED_INPUT_CODE, reason: SEALED_INPUT_REASON, error: SEALED_INPUT_REASON, field });
  return true;
}

/**
 * 핸들러 첫 줄에서 부르는 판(제외 목록 없음) — 전역 파서보다 먼저 마운트되는 자기 파서 라우터용(수집기 /idrac-scan).
 * 미들웨어로 걸지 않는 이유: 라우트 선언의 게이트 목록은 API 문서 생성기(scripts/api-doc.mjs)가 읽는다 — 게이트가 아닌 입력 검사를 거기 넣지 않는다.
 */
export function rejectSealedInput(req, res) { return rejectWith(req, res, null); }

/** 미들웨어(index.js 전역 배선). skip = 제외 경로(전체 경로 — 앱 단계 마운트 기준). */
export function sealedInputGuard({ skip = SEALED_INPUT_SKIP, onReject = null } = {}) {
  const skipSet = new Set(skip.map(normPath));
  const cb = typeof onReject === 'function' ? onReject : null;
  return function sealedInputGuardMw(req, res, next) {
    if (!rejectWith(req, res, skipSet, cb)) next();
  };
}
