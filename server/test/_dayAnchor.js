/**
 * DB 시험의 '방금' 기준 시각 — 실제 시각 근처이되 **하루 경계에서 떨어뜨린다**(docs/rules/common.md '기준 시각').
 *
 * 왜: 날 단위 기록(일 롤업 · 플랩 · 포트 수 …)을 보는 시험이 `Date.now() - 60_000` 에 저장하고 `{ days: 1 }`(오늘 칸만)로 읽으면,
 *   하루가 바뀐 뒤 첫 1분 동안 그 기록이 '어제' 칸으로 들어가 조회에 안 잡힌다. 하루 경계는 util/dayKey(기본 한국 시각 = 15:00Z)라
 *   UTC 러너에서는 15:00:00~15:01:00Z 에만 깨져 좀처럼 드러나지 않았다(2026-12-05 00:00 KST 실측 — cvpNet338 ⑦ · cvpBugRound342 ⑥ · ⑩,
 *   가짜 시계 15:00:02Z · 15:00:40Z 로 재현 · 15:01:30Z 는 통과).
 * 쓰는 법: `const RECENT = recentAwayFromDayStart(); const t0 = RECENT - 60_000;` 로 저장하고, **날 단위 조회에는 `now: RECENT` 를 넘긴다**
 *   (실제 시각을 조회 기준으로 두면 시험 도중 날이 바뀔 때 같은 꼴이 된다). 하루의 첫 guardMs 안이면 기준을 어제의 끝에서 guardMs 앞으로 옮긴다 —
 *   언제나 과거이고(미래 시각 저장 없음), 기준에서 guardMs 안쪽으로 뺀 시각은 모두 기준과 같은 날이다.
 */
import { dayIndex, dayStartMs } from '../src/util/dayKey.js';

export function recentAwayFromDayStart(now = Date.now(), guardMs = 10 * 60_000) {
  const d0 = dayStartMs(dayIndex(now));
  return now - d0 < guardMs ? d0 - guardMs : now;
}

/**
 * 이 시험 파일의 시계(`Date.now`)를 하루 경계에서 떨어뜨린다 — **라우트가 스스로 `Date.now()` 를 읽는** 시험용(위 함수처럼 `now` 를 넘길 자리가 없다).
 *
 * 왜: 표본을 '최근 1시간 창' 안에 심고 라우트의 '오늘 날 행'(days=1)으로 읽는 시험은 두 창이 함께 걸려, 하루가 바뀐 뒤 첫 1시간에는 둘 다 만족하는 자리가 모자란다
 *   (2026-12-22 00:00 KST 전량 실측 — netPath388 ⑤ · netPath388b ⑥ 이 `rows: []` 로 실패 · 시계를 경계 + 30초로 옮겨 재현).
 * 하루의 첫 `after` 안이거나 끝 `before` 안이면 시계를 그 경계보다 `before` 앞(늘 과거 · 어제 또는 오늘의 끝 무렵)으로 옮긴다. 그 밖에는 손대지 않는다.
 *   끝 쪽도 보는 까닭: 심은 뒤 라우트를 부르기 전에 날이 바뀌면 같은 꼴이다. 모듈을 부르기 전, 파일 맨 위에서 한 번 부른다. 옮긴 양(ms)을 돌려준다.
 *   ⚠ 옮기는 것은 `Date.now` 뿐이다 — 인자 없는 `new Date()` · SQLite 의 현재 시각 · 파일 시각은 그대로다(그것을 '지금' 으로 읽는 경로를 보는 시험에는 쓰지 말 것).
 */
export function holdClockAwayFromDayEdge({ after = 70 * 60_000, before = 10 * 60_000 } = {}) {
  const real = Date.now; const now = real.call(Date); const d = dayIndex(now); const d0 = dayStartMs(d); const d1 = dayStartMs(d + 1);
  const to = now - d0 < after ? d0 - before : d1 - now < before ? d1 - before : now; const off = now - to;
  if (off) Date.now = () => real.call(Date) - off;
  return off;
}
