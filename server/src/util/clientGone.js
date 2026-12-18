// 받을 사람이 떠나면 그 요청의 AbortController 를 끊는다(랙 실장도 31회차 R31S-1 · 32회차 R32S-1 — 둘 다 재현).
//
//   res 'close' 하나만 들으면 HTTP/1.1 파이프라인으로 **줄 선** 요청을 놓친다 — 그 응답은 앞 응답이 끝날 때까지 소켓을 받지 못해,
//   연결이 끊겨도(RST · FIN) res 'close' 가 끝내 오지 않는다(31회차 R31S-1). 그래서 **소켓 'close'** 를 함께 듣는다 — 줄 선 요청도 같은 소켓이다.
//   ⚠ req 'close' 를 듣지 말 것(32회차 R32S-1 — 31회차가 들어 만든 결함): Node 16+ 의 요청 객체는 본문을 다 읽으면 연결이 살아 있어도
//   'close' 를 낸다(autoDestroy). 전역 express.json 은 GET 이라도 `Content-Type: application/json` + 본문 머리(Content-Length 0 포함 · chunked)가
//   있으면 본문을 읽으므로, 그런 GET 을 '떠난 요청' 으로 보고 응답하지 않아 판 상세가 영영 매달렸다(같은 함정 — `routes/central/pduSanRoutes.js` 롱폴 주석).
//   소켓 리스너는 소켓마다 **하나**(keep-alive · 파이프라인으로 요청이 많아도 쌓이지 않는다)이고 응답이 끝나면 그 요청 몫을 뗀다.
//   등록 전에 이미 끊긴 소켓도 본다. 라우트를 직접 부르는 시험의 가짜 req 는 소켓이 없을 수 있어 그때만 req 'close' 로 본다(?.).
//   회귀 — 실제 http 서버로: `server/test/rackR31fix1208.test.js`(파이프라인 RST · FIN) · `server/test/rackR32fix1208.test.js`(본문 있는 GET · 줄 선 본문 요청 · 리스너 수).

/** 소켓 → 그 소켓이 닫히면 부를 함수들(소켓마다 'close' 리스너 하나). */
const WATCHERS = new WeakMap();

function onSocketClose(sock, fn) {
  let set = WATCHERS.get(sock);
  if (!set) {
    set = new Set();
    WATCHERS.set(sock, set);
    sock.once('close', () => { WATCHERS.delete(sock); const fns = [...set]; set.clear(); for (const f of fns) f(); });
  }
  set.add(fn);
  return () => { set.delete(fn); };
}

/** 시험용 — 그 소켓에 걸려 있는(응답이 아직 끝나지 않은) 요청 수. keep-alive 연결이 끝난 요청을 쥐고 있지 않은지 본다. */
export const _pendingOnSocketForTest = (sock) => WATCHERS.get(sock)?.size ?? 0;

/**
 * @param {import('node:http').IncomingMessage | object} req
 * @param {import('node:http').ServerResponse | object} res
 * @param {AbortController} ac
 * @returns {AbortSignal}
 */
export function abortWhenClientGone(req, res, ac) {
  const gone = () => { if (!res?.writableEnded) ac.abort(); };
  res?.on?.('close', gone);
  const sock = req?.socket;
  if (sock && typeof sock.once === 'function') {
    if (sock.destroyed) { gone(); return ac.signal; }
    const off = onSocketClose(sock, gone);
    res?.once?.('finish', off);
    res?.once?.('close', off);
    return ac.signal;
  }
  // 소켓이 없는(또는 흉내만 낸) 가짜 req — 라우트를 직접 부르는 시험
  if (sock?.destroyed === true) gone();
  req?.on?.('close', gone);
  return ac.signal;
}
