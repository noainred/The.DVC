/**
 * util/sentDispatcher.js — 이 요청이 **실제로 연결에 실렸는가**를 알려 주는 undici 디스패처 겉옷(랙 77회차).
 *
 * 왜: 비밀번호를 실은 요청이 실패했을 때 '닿지 못함' 과 '보냈는데 답이 없음' 은 다르다 — 앞의 것은 다시 해도 되지만 뒤의 것을 되풀이하면 장비가 계정을 잠근다. fetch 의 오류만으로는 가르지 못한다
 *   (연결을 받고 끊은 것과 연결 거부가 같은 'fetch failed' 다). undici 는 요청을 소켓에 쓰기 **직전에** 처리기의 `onConnect` 를 부른다 — 연결 · TLS 가 끝난 뒤이고, 재사용한 연결에서도 부른다.
 *  · 안쪽 처리기를 먼저 부르고 그것이 중단하지 않았을 때만 알린다(시한이 지난 뒤 늦게 맺어진 연결은 보낸 것이 아니다).
 *  · 이 판(undici 6)의 처리기 모양에 기댄다 — 판을 올리면 `server/test/rackR77Sfix1223.test.js` 가 알린다.
 */
export function sentDispatcher(base, onSent) {
  return {
    dispatch(opts, handler) {
      return base.dispatch(opts, Object.create(handler, { onConnect: { value(abort) {
        let dead = false;
        const r = handler.onConnect.call(this, (e) => { dead = true; abort(e); });
        if (!dead) onSent();
        return r;
      } } }));
    },
  };
}
