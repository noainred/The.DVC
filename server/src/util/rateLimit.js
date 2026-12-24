/**
 * 경량 인메모리 레이트 리밋 — 외부 의존성 없이 폭주/DoS·버그 클라이언트를 막는다.
 * 키별(기본 클라이언트 IP) 고정 윈도우 카운터. 정상 폴링(사용자당 분당 수십 요청)은 넉넉히
 * 통과하되, 한 IP가 비정상적으로 많은 요청을 보내면 429 + Retry-After로 차단한다.
 *
 * 분산 배포(다중 인스턴스)에서는 인스턴스별로 동작한다(공유 저장소 아님). 단일/소수 인스턴스에
 * 적합. 환경변수: API_RATE_LIMIT(윈도우당 허용, 기본 1800), API_RATE_WINDOW_MS(기본 60000),
 * API_RATE_DISABLED(=true 비활성).
 */

import { envPositive, ENV_INT_MAX } from './envNumber.js';

const DISABLED = String(process.env.API_RATE_DISABLED || '').toLowerCase() === 'true';
/*
 * 102회차 F2(재현): `Math.max(하한, Number(env) || 기본값)` 은 Infinity 를 통과시켰다 — API_RATE_WINDOW_MS=Infinity 면 창이 **영영 안 바뀌어**
 *   한 IP 가 한도에 한 번 닿으면 재시작 전까지 429(Retry-After: Infinity — 프록시 뒤면 전 사용자), API_RATE_LIMIT=Infinity 면 제한이 꺼졌다
 *   (끄는 키는 API_RATE_DISABLED 다). 이제 유한 양수만 · 창은 2^31−1ms 이하(그 밖 기본값).
 */
const MAX = Math.max(1, envPositive(process.env.API_RATE_LIMIT, 1800));   // 분당 1800 = 30 req/s/IP(여유)
const WINDOW_MS = Math.max(1000, envPositive(process.env.API_RATE_WINDOW_MS, 60_000, { max: ENV_INT_MAX }));
export { MAX as API_RATE_MAX, WINDOW_MS as API_RATE_WINDOW_MS };   // 102회차: 해석 결과를 시험이 대조한다
const HARD_CAP = 50_000; // 키 맵 메모리 상한(초과 시 만료 항목 강제 정리)

const buckets = new Map(); // key -> { count, windowStart }

export function clientIp(req) {
  // 기본은 실제 peer(X-Forwarded-For 스푸핑 방지). TRUST_PROXY 로 trust proxy 가 설정된 경우에만 req.ip(v2.428 — 예전에는 주석과 달리
  // req.ip 경로가 도달 불가라 프록시 뒤에서 전 사용자가 한 버킷을 공유했다).
  if (req.app?.get?.('trust proxy') && req.ip) return String(req.ip);
  return (req.socket?.remoteAddress || req.ip || 'unknown').toString();
}

function prune(now) {
  if (buckets.size < HARD_CAP) return;
  for (const [k, b] of buckets) { if (now - b.windowStart >= WINDOW_MS) buckets.delete(k); }
  if (buckets.size >= HARD_CAP) { // 그래도 많으면 절반 비움(백스톱)
    let n = Math.floor(buckets.size / 2);
    for (const k of buckets.keys()) { buckets.delete(k); if (--n <= 0) break; }
  }
}

/**
 * Express 미들웨어. opts.skip(req)=true면 제한 제외(헬스/정적 등).
 * opts.onLimit(req, { status, retryAfterSec }) — 429 로 돌려보내기 **직전**에 한 번 부른다(v3.130.1 반증 2차 E3: 엣지 요청이 여기서 막혀도 어디에도 남지 않았다).
 *   던져도 429 는 그대로 나간다. ⚠ 한도를 넘긴 요청마다 불린다 — 가벼운 일만(기록 한 줄). 본문은 아직 읽지 않았다.
 */
export function rateLimit({ skip = null, onLimit = null } = {}) {
  return function rateLimitMiddleware(req, res, next) {
    if (DISABLED) return next();
    if (skip && skip(req)) return next();
    const now = Date.now();
    prune(now);
    const key = clientIp(req);
    let b = buckets.get(key);
    if (!b || now - b.windowStart >= WINDOW_MS) { b = { count: 0, windowStart: now }; buckets.set(key, b); }
    b.count++;
    if (b.count > MAX) {
      const retryAfter = Math.ceil((b.windowStart + WINDOW_MS - now) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfter)));
      res.setHeader('X-RateLimit-Limit', String(MAX));
      res.setHeader('X-RateLimit-Remaining', '0');
      if (onLimit) { try { onLimit(req, { status: 429, retryAfterSec: retryAfter }); } catch { /* 기록 실패가 제한 응답을 바꾸지 않는다 */ } }
      return res.status(429).json({ error: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.', retryAfterSec: retryAfter });
    }
    res.setHeader('X-RateLimit-Limit', String(MAX));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, MAX - b.count)));
    next();
  };
}
