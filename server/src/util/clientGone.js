// 받을 사람이 떠나면 그 요청의 AbortController 를 끊는다(랙 실장도 31회차 R31S-1 — 재현).
//
//   res 'close' 하나만 들으면 HTTP/1.1 파이프라인으로 **줄 선** 요청을 놓친다 — 그 응답은 앞 응답이 끝날 때까지 소켓을 받지 못해,
//   연결이 끊겨도(RST · FIN) res 'close' 가 끝내 오지 않는다(Node 22 실측: 앞 요청의 res · 두 요청의 req · 소켓 'close' 는 끊기는 그 자리에 온다).
//   그래서 req 'close' 도 듣는다 — Node 22 는 보통 요청의 req 'close' 를 응답이 끝난 **뒤**에 보내므로 `!res.writableEnded` 로 걸러
//   정상 응답을 끊지 않는다(이 순서는 `server/test/rackR31fix1208.test.js` 가 실제 http 서버로 고정한다 — Node 가 바뀌어 순서가 달라지면 그 시험이 깨진다).
//   등록 전에 이미 끊긴 소켓도 본다(`requestGone` 과 같은 판정). 라우트를 직접 부르는 시험의 가짜 req · res 에는 on · socket 이 없을 수 있다(?.).
/**
 * @param {import('node:http').IncomingMessage | object} req
 * @param {import('node:http').ServerResponse | object} res
 * @param {AbortController} ac
 * @returns {AbortSignal}
 */
export function abortWhenClientGone(req, res, ac) {
  const gone = () => { if (!res?.writableEnded) ac.abort(); };
  res?.on?.('close', gone);
  req?.on?.('close', gone);
  if (req?.socket?.destroyed === true) gone();
  return ac.signal;
}
