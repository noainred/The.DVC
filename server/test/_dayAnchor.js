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
