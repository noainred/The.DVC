/**
 * util/persistent503.js — '다시 시도해도 같은 503'(못 읽음 · 사람이 손대야 풀림)을 **응답 머리**로 알린다.
 *
 * 2026-12-01 랙 실장도 13회차 W13-2 · W13-3(구조 재설계): 웹(`web/src/api.js` fetchJson · pollFetch)은 10~12회차 동안 503 **본문**을 시한 안에서 엿봐
 *   지속 503 이면 다시 보내지 않았다. 본문이 늦게 오는 응답에서 요청 수 · 대기 시간이 본문 도착 시각에 따라 흔들렸고(엿보기 시한 · 남은 간격 · 늦은 본문 —
 *   11회차 A11-1 · 12회차 LW12-6 · 13회차 W13-2/W13-3 — 고칠 때마다 다른 틈이 나왔다), 판단하려면 본문을 기다려야 했다.
 *   머리는 상태 줄과 함께 오므로 기다릴 것이 없다 — 서버가 `X-Portal-Retry: no` 를 달고, 웹은 머리만 보고 정한다(본문은 사유를 보일 때만 읽는다).
 *
 *  · 판정은 웹 `components/serviceDownText.js persistent503Body` 와 **같은 규칙**(화면 안내와 재시도가 같은 판정) — 두 벌이므로
 *    `test/persistent503Header.test.js` 가 같은 입력으로 대조한다. 규칙을 바꾸면 둘을 함께 바꾼다.
 *  · `res.json`(Express 의 `res.send(객체)` 도 이것을 부른다)을 감싼다 — 상태가 503 이고 본문이 지속 표지일 때만 머리를 단다(그 밖의 응답은 손대지 않는다).
 *    자리는 index.js 의 **압축(compression) 바로 뒤 · 모든 라우터 앞**이다 — 압축은 res.json 을 통째로 바꿔(res.end 로 직접 보냄) 그 앞에 붙은 이 래퍼를 건너뛴다
 *    (14회차 W14-1 재현: 13회차 판은 queryNormalizer 바로 뒤 — 압축 앞 — 에 있어 실제 서버에서 머리가 한 번도 붙지 않았다. 시험은 압축 없는 앱만 써서 헛통과).
 *  · util/ 규약(arch2579 ②): util/ · node 내장만 import 한다.
 */
export const PERSISTENT_503_HEADER = 'X-Portal-Retry';

/** 503 본문이 '다시 시도해도 같은 상태' 를 밝혔는가(웹 `persistent503Body` 와 같은 규칙). */
export function persistent503Body(b) {
  return !!b && typeof b === 'object' && [b.reason, b.code, b.error].some((v) => typeof v === 'string' && (/(?:Unreadable|-unreadable)$/.test(v) || v === 'usage-unknown' || v === 'maskUnavailable'));
}

/** Express 미들웨어 — 지속 503 JSON 응답에 `X-Portal-Retry: no` 를 단다. */
export function persistent503Header() {
  return function persistent503HeaderMw(req, res, next) {
    const json = res.json;
    if (typeof json === 'function') {
      res.json = function persistentJson(body) {
        if (res.statusCode === 503 && !res.headersSent && persistent503Body(body)) {
          res.setHeader(PERSISTENT_503_HEADER, 'no');
          // 다른 출처에서 띄운 웹(CORS_ORIGINS)도 읽을 수 있게 — 같은 출처에는 해가 없다(앞에서 단 값이 있으면 덧붙인다)
          const prev = res.getHeader('Access-Control-Expose-Headers');
          if (!prev || !String(prev).toLowerCase().includes(PERSISTENT_503_HEADER.toLowerCase())) res.setHeader('Access-Control-Expose-Headers', prev ? `${prev}, ${PERSISTENT_503_HEADER}` : PERSISTENT_503_HEADER);
        }
        return json.call(this, body);
      };
    }
    next();
  };
}
