/**
 * test/_fakeClock.js — 가짜 시계 미리 싣기(`node --import ./test/_fakeClock.js <시험 파일>`).
 *  env `FAKE_EPOCH_MS` 를 '지금' 으로 두고 실제로 흐른 시간은 그대로 더한다 — `Date.now()` · `new Date()`(인자 없음)만 옮기고
 *  타이머 · 시한(setTimeout · performance)은 진짜 시계라 시험 도중 멈춘 시계 때문에 대기가 끝나지 않는 일은 없다.
 *  쓰는 곳: 실제 시각으로 도는 라우트 시험을 '정한 지금' 에서 다시 돌리는 자식 프로세스(`sanStorage2953Clock.test.js`).
 *  env 가 없거나 수가 아니면 아무것도 바꾸지 않는다.
 *  한계(2026-12-22 반증 실측 — 쓰는 시험이 이것에 기대면 안 된다): `class X extends Date` 는 깨진다(인스턴스가 X 가 아니다) ·
 *  `new Date().constructor !== Date`(그 생성자로 만들면 실제 시각) · 인자 없는 `Intl.DateTimeFormat().format()` · HTTP 응답 `Date` 헤더(node 내부)는
 *  실제 시각 · `Date.length` 0 · `Date.name` 'FakeDate'. ④ 경로(sanswitch · 라우트 · publicapi)에는 이런 사용이 없다(grep).
 */
const target = Number(process.env.FAKE_EPOCH_MS);
if (Number.isFinite(target) && target > 0) {
  const RealDate = Date;
  const offset = target - RealDate.now();
  // 함수로 만든다(클래스면 new 없는 `Date()` 호출이 TypeError) · prototype 을 같이 써 `instanceof Date` 도 그대로 참.
  function FakeDate(...a) {
    if (!new.target) return new RealDate(RealDate.now() + offset).toString();
    return a.length === 0 ? new RealDate(RealDate.now() + offset) : new RealDate(...a);
  }
  FakeDate.prototype = RealDate.prototype;
  FakeDate.now = () => RealDate.now() + offset;
  FakeDate.UTC = RealDate.UTC;
  FakeDate.parse = RealDate.parse;
  globalThis.Date = FakeDate;
}
