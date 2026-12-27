/**
 * idrac/deviceTag.js — 등록된 iDRAC 이 **지금 어느 장비인가**(서비스 태그 · 랙 74회차 R74S-3 · 77회차에 규칙을 하나로 다시 씀).
 *
 * 등록부의 `serviceTag` 는 등록할 때의 값이다: 주소만으로 대량 등록하면 비어 있고, 장비를 바꾼 뒤 비밀번호만 고치면 앞 장비의 것이 남는다. 장비가 스스로 답한 태그는 수집 인벤토리에 있다 —
 *   비밀번호 일괄 변경이 등록부 값만 보고 '같은 장비' 라고 판단해, 같은 주소에 새로 들어온 장비에 앞 장비의 비밀번호를 보냈다.
 *  · 등록 하나가 하는 **말** 은 하나다(`idracClaim`): 장비가 답한 것 가운데 가장 새것(인벤토리의 태그 · 마지막으로 읽었던 태그 `lastTag` · `keepTag` 로 적어 둔 것) → 없으면 등록부의 태그. 공장 기본 값은 태그가 아니다(`deviceTagOf`).
 *    등록부가 인벤토리보다 새것일 수 있는 자리(주소를 바꿈 · 다른 태그로 다시 등록 · 스캔이 다른 태그를 읽음)에서는 등록부가 그 인벤토리를 버린다(`registry.js staleInventory`) — 그래서 있으면 믿는다.
 *  · 같은 접속처를 두고 말이 여럿이면(등록이 둘 · 엣지와 이 포탈) `decideDevice` 하나가 정한다: **장비가 답한 가장 새 태그가 답이다. 그 뒤에 적힌 다른 태그가 있거나, 앞뒤를 모르는데 다르면 답하지 않는다**
 *    (77회차 — 75 · 76회차는 자리마다 '이쪽이 먼저' 를 정해, 고칠 때마다 다른 쪽의 새 태그를 놓치고 앞 장비의 비밀번호를 보냈다).
 *  · 등록부의 태그를 이 값으로 고쳐 쓰지는 않는다(v2.611 — 등록부는 사람 · 스캔이 쓴 값이다).
 */
import { deviceTagOf } from '../bmusage/commonTag.js';
import { capStr } from '../util/capStr.js';
import { getInventory } from './invCache.js';

/** 믿을 수 있는 때 — 앞서 간 시계로 적힌 시각은 모르는 것(null)으로. */
export const pastAt = (at, now = Date.now()) => (at > 0 && at <= now + 60_000 ? Number(at) : null);

const NOTE_MAX = 20_000;
const put = (m, k, v) => { m.delete(k); m.set(k, v); if (m.size > NOTE_MAX) m.delete(m.keys().next().value); };
const _written = new Map();   // 등록 id → { at, read } 등록부의 태그가 새로 적힌 때(read = 스캔이 방금 장비에게 물은 것). 메모리만 — 포탈을 다시 켜면 '때를 모름' 이 된다
const _kept = new Map();      // 등록 id → { tag, at } 인벤토리 밖에서 들은 장비의 답 — 엣지로 옮기다 되살린 항목이 그전에 답해 둔 것(인벤토리는 뺄 때 지워졌다 — moveHold). 메모리만. 비밀번호를 보내기 직전에 물어 들은 것은 여기가 아니라 회차 DB 의 표 said 에 있다(pwrotate/deviceNow.js)
/** 등록부의 태그가 새로 적혔다(등록 · 고침 · 가져오기 · 스캔). */
export function noteTagWritten(id, { read = false, at = Date.now() } = {}) { put(_written, String(id), { at, read }); }
/** 장비가 답한 태그를 그 등록에 적어 둔다(인벤토리가 아닌 길로 들은 것). */
export function keepTag(id, seen) { if (seen?.tag) put(_kept, String(id), { tag: seen.tag, at: seen.at || null }); }
/** 그 등록이 다른 장비를 가리키게 됐거나 지워졌다 — 적어 둔 것을 버린다. */
export function forgetTagNotes(id) { _written.delete(String(id)); _kept.delete(String(id)); }

/** 등록부에 **적힌** 태그의 말 — read 는 스캔이 방금 읽은 것만. */
export function writtenClaim(entry) { const w = _written.get(String(entry?.id)); return { tag: deviceTagOf(entry?.serviceTag), read: w?.read === true, at: w?.at ?? null }; }
/**
 * 등록 하나의 말. @param {{id?:string, serviceTag?:string}} entry 등록부 항목
 * @returns {{tag:string, read:boolean, at:number|null}} tag = 소문자 태그('' = 모름) · read = 장비가 스스로 답한 것인가 · at = 그때(ms · 모르면 null)
 */
export function idracClaim(entry, getInv = getInventory) {
  const inv = getInv(entry?.id); const kept = _kept.get(String(entry?.id)); let best = null;
  for (const [t, when] of [[inv?.system?.serviceTag, inv?.collectedAt], [inv?.lastTag, inv?.lastTagAt], [kept?.tag, kept?.at]]) {
    const tag = deviceTagOf(t); const at = pastAt(when);
    if (tag && (!best || (at ?? 0) > (best.at ?? 0))) best = { tag, read: true, at };
  }
  return best || writtenClaim(entry);
}
/** 이 포탈이 아는 것만으로 — 소문자 태그('' = 모름). */
export function idracTagNow(entry, getInv = getInventory) { return idracClaim(entry, getInv).tag; }

/** 장비가 답한 지 이만큼이 지나면, 언제 적힌지 모르는 다른 태그보다 새것이라고 하지 못한다(수집은 30분마다 다시 읽는다 — poller.js). */
export const FRESH_MS = 2 * 3_600_000;
/**
 * 같은 접속처를 두고 한 말들 → 지금 어느 장비인가(순수).
 * @param {Array<{tag:string, read:boolean, at:number|null}>} claims
 * @returns {{tag:string, split:boolean, tags:string[], at:number|null, read:boolean}} split = 말이 갈려 답하지 않는다(tag 는 ''). ⚠ 빈 태그만 보고 '모르니 주소로 견준다' 고 하지 말 것 — split 을 먼저 본다 · at = 장비가 그 태그를 답한 가장 새 때(모르면 null) · read = 장비가 답한 것인가(등록에 적힌 글뿐이면 false)
 */
export function decideDevice(claims, now = Date.now()) {
  const list = claims.filter((c) => c?.tag).map((c) => ({ ...c, at: pastAt(c.at, now) }));
  const tags = [...new Set(list.map((c) => c.tag))];
  const best = list.reduce((b, c) => (c.read && c.at !== null && (!b || c.at > b.at) ? c : b), null);
  if (tags.length < 2) return { tag: tags[0] || '', split: false, tags, at: best ? best.at : null, read: list.some((c) => c.read) };
  const past = (c) => c.tag === best.tag || (c.at !== null ? c.at < best.at : !c.read && now - best.at <= FRESH_MS);
  return best && list.every(past) ? { tag: best.tag, split: false, tags, at: best.at, read: true } : { tag: '', split: true, tags, at: null, read: false };
}

/* ── 엣지가 올리는 말(`dev` 칸 · 77회차) ─────────────────────────────────────
 * 엣지는 자기 등록 하나의 말을 그대로 싣는다 — 시각 대신 '몇 초 전' 으로(엣지 시계는 믿지 않는다). 받는 쪽은 받은 때에서 빼되, 오가는 데 걸렸을 시간만큼 더 옛것으로 본다(덜 보내는 쪽). */
const EDGE_LAG_MS = 120_000;
/** @param {{tag:string, read:boolean, at:number|null}} c idracClaim 의 답 */
export function packClaim(c, now = Date.now()) { return { tag: c.tag.slice(0, 64), read: c.read === true, age: pastAt(c.at, now) === null ? null : Math.max(0, Math.round((now - c.at) / 1000)) }; }
/** 받은 `dev` 칸(엣지 입력) — 아는 칸만. 모양이 아니면 null(그 칸이 없는 옛 엣지와 같다). */
export function sanitizeDev(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  return { tag: deviceTagOf(typeof v.tag === 'string' ? capStr(v.tag, 64) : ''), read: v.read === true, age: typeof v.age === 'number' && v.age >= 0 && v.age < 1e9 ? Math.round(v.age) : null };
}
/** 정제한 `dev` + 받은 때(ms · 0 = 모름) → 말. */
export function edgeClaim(dev, receivedAt) { return { tag: dev.tag, read: dev.read, at: dev.age !== null && receivedAt > 0 ? receivedAt - dev.age * 1000 - EDGE_LAG_MS : null }; }
