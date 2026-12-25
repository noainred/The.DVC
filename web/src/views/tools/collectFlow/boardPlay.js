/**
 * boardPlay.js — 관제판의 ‘차례로 비추기’ 상태(순수). 화면은 이 함수들의 결과만 넣고 뺀다.
 *
 * 재생 목록 = 확인이 필요한 연결(나쁜 순 앞에서 몇 개) + 최근 통신(같은 연결은 한 번만).
 * 상태: { idx 자리, key 지금 비추는 연결, tick 걸음 수(움직임을 다시 거는 데 쓴다), paused, pin 고정한 연결, trail 방금 비춘 연결들(최신부터) }
 * ⚠ 비추는 연결은 **자리(idx)가 아니라 열쇠(key)** 로 붙든다 — 조회마다 최근 통신이 통째로 바뀌므로, 자리로만 고르면 한 걸음(1.6초) 도중에
 *   비추는 연결이 바뀐다. 그 연결이 새 자료에 남아 있으면 걸음이 끝날 때까지 그대로 비춘다.
 */
export const STEP_MS = 1600;
export const TRAIL_MAX = 12;

export const initialPlay = Object.freeze({ idx: 0, key: null, tick: 0, paused: false, pin: null, trail: Object.freeze([]) });

/** 재생 목록. */
export function playItems(model) {
  const bad = model.badTop;
  return [...bad, ...model.recent.filter((l) => !bad.includes(l))];
}

const mod = (i, n) => ((i % n) + n) % n;

/** 지금 비추는 것 — { cur 연결|null, at 재생 목록의 자리(-1 = 차례에 없음 — 고정했거나 새 자료에서 최근 통신 밖으로 밀려난 연결), pinned, stalePin }. */
export function currentOf(play, model, items) {
  const pinned = play.pin ? model.byKey.get(play.pin) || null : null;
  if (pinned) return { cur: pinned, at: items.indexOf(pinned), pinned: true, stalePin: false };
  const stalePin = !!play.pin;
  if (!items.length) return { cur: null, at: -1, pinned: false, stalePin };
  const held = play.key ? model.byKey.get(play.key) || null : null;
  if (held) { const j = items.indexOf(held); return { cur: held, at: j, pinned: false, stalePin }; }
  const at = mod(play.idx, items.length);
  return { cur: items[at], at, pinned: false, stalePin };
}

/**
 * 자리로 고른 연결을 열쇠로 붙든다 — 첫 화면 · 비추던 연결이 사라져 다른 연결로 간 뒤. 걸음이 없는 동안(멈춤 · 움직임 줄이기 · 조회 실패)에는
 * 열쇠를 적어 주는 곳이 없어, 붙들지 않으면 조회가 올 때마다 그 자리에 새로 들어온 다른 연결로 바뀐다. 바꿀 것이 없으면 같은 객체.
 */
export function holdCurrent(play, model) {
  if (play.pin) return play;
  const { cur, at } = currentOf(play, model, playItems(model));
  return !cur || play.key === cur.key ? play : { ...play, idx: at, key: cur.key };
}

/** d 걸음 옮긴다(고정은 푼다 — 고정한 연결이 차례에 있으면 거기서부터). 비출 것이 없으면 그대로. */
export function moveBy(play, model, d) {
  const items = playItems(model);
  if (!items.length) return play.pin ? { ...play, pin: null } : play;
  const now = currentOf(play, model, items);
  const from = now.at >= 0 ? now.at : mod(play.idx, items.length);
  const idx = mod(from + d, items.length);
  const trail = now.cur ? [now.cur.key, ...play.trail.filter((k) => k !== now.cur.key)].slice(0, TRAIL_MAX) : play.trail;
  return { ...play, idx, key: items[idx].key, tick: play.tick + 1, pin: null, trail };
}

/** ◀ ▶ — 자동으로 넘기던 중이면 멈춘다. 이미 자동 넘김이 막혀 있으면(조회 실패 · 움직임 줄이기) ‘멈춤’ 을 세우지 않는다(풀리면 재생이 돌아와야 한다). */
export function stepBy(play, model, d, blocked) {
  return { ...moveBy(play, model, d), paused: blocked ? play.paused : true };
}

/** 재생 / 멈춤. 고정 중에 누르면 고정을 풀고 그 연결부터 이어 넘긴다. */
export function togglePause(play, model, blocked) {
  if (blocked) return play;
  if (play.pin) {
    const { cur, at } = currentOf(play, model, playItems(model));
    return { ...play, pin: null, paused: false, ...(at >= 0 ? { idx: at, key: cur.key } : {}) };
  }
  return { ...play, paused: !play.paused };
}

/** 확인 칸의 줄 누르기 — 같은 줄이면 푼다. 풀거나 바꿀 때도 걸음 수를 올려 움직임을 새로 건다. */
export function togglePin(play, key) {
  return { ...play, pin: play.pin === key ? null : key, tick: play.tick + 1 };
}

/** 꼬리표를 달 연결들 — 지금 것 + 방금 비춘 것. 고정 중에는 지금 것만(지나온 것이 아니다). */
export function trailOf(play, model, now, max) {
  if (!now.cur) return [];
  const out = [now.cur];
  if (now.pinned) return out;
  const seen = new Set([now.cur.r.id]);
  for (const k of play.trail) {
    if (out.length >= max) break;
    const l = model.byKey.get(k);
    if (!l || seen.has(l.r.id)) continue;
    seen.add(l.r.id); out.push(l);
  }
  return out;
}
