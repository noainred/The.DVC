/**
 * pwrotate/deviceNow.js — 어떤 접속처에 **지금 어느 장비가 있는가**(서비스 태그)를 비밀번호를 보낼 쪽이 아는 것으로 답한다(랙 75회차 R75S-2 · 77회차에 다시 짬).
 *
 * 한 접속처를 두고 말하는 것이 여럿이다: 이 포탈의 등록(같은 장비를 두 번 등록하면 둘) · 엣지로 옮기는 중이라 보관한 항목 · 엣지가 올린 목록(당겨 온 것과 밀어 올린 것). 여기서는 **누구의 말을 듣는가**만 정하고,
 *   그 말들로 어느 장비인지는 `idrac/deviceTag.js decideDevice` 하나가 정한다(75 · 76회차는 여기서 자리마다 먼저를 정해, 엣지의 옛 태그나 앞 등록의 옛 태그가 새 장비의 태그를 이겼다 — R77S-1 · 2 · 3 · 6).
 *  · 이 포탈이 보내는 서버 — 같은 접속처의 등록 · 보관 항목 전부(74회차 R74M-4 의 두 번 등록). 맡은 곳이 다르면 같은 사설 주소라도 다른 망이다 — 듣지 않는다.
 *  · 엣지가 보내는 서버 — 그 엣지가 올린 목록(75회차 — 등록부의 옛 태그만 보고 새 장비에 앞 장비의 비밀번호를 보냈다)과 이 포탈의 등록에 **적힌** 태그. 이 포탈이 그 주소에서 읽은 것은 듣지 않는다(수집기는 등록된 주소를
 *    모두 두드린다 — 이 포탈의 망에 같은 사설 주소의 다른 장비가 있을 수 있다).
 *  · 회차가 비밀번호를 보내기 전에 그 장비에게 물어 들은 태그(`engine.js askDevice` — 표 `said`). 어느 자리(이 포탈 · 엣지)에서 물었는지와 함께 적어 두고 그 자리의 것으로만 듣는다. 수집이 읽지 못하는 서버(장비를 바꿔
 *    저장 비밀번호가 맞지 않는 iDRAC)는 이것이 없으면 새 회차도 옛 번호로 만들어져 끝없이 막힌다.
 *    **말하던 자리는 계속 말해야 한다**: 이 말로 정한 답은 `spoke` 로 알린다 — 보내기 직전에 물었는데 말하지 않으면 다른 장비로 바뀐 것일 수 있어 한 번 멈추고(`runner.js` ‘silent’) 그 말을 지운다(태그를 비운 줄로
 *    남긴다 — 늦게 온 엣지의 회신이 되살리지 못하게). 그 뒤에 등록의 태그를 고치거나 비웠으면 듣지 않는다. 언제 고쳤는지는 포탈을 다시 켜면 잊으므로 그것만 믿지 않는다(커밋 전 점검: 고친 뒤 다시 켜자 앞 장비의 비밀번호가 새 장비로 갔다).
 *    사람이 누르지 않은 재검증은 그 뒤로도 멈춘다(`quiet`) — 다시 누른 사람이 없는데 앞 장비의 비밀번호가 나갔다(커밋 전 점검). 사람이 다시 눌러 들어갔거나(`forgetQuiet`) 그 뒤에 태그를 적었거나 읽었으면 푼다.
 *    지금 묻지 않는 자리(옛 판으로 되돌아간 엣지)의 것은 듣지 않는다 — 확인할 길이 없다.
 *  · 옛 엣지(`dev` 칸 없음)의 당겨 온 목록은 인벤토리의 태그와 그때, 밀어 올린 목록은 언제 읽었는지 모르는 태그다.
 */
import { findCollectorByName } from '../collector/registry.js';
import { collectorServersShared } from '../collector/remoteInventory.js';
import { pushAll } from '../util/pushAll.js';
import { edgeFleetShared } from '../central/fleet.js';
import { deviceTagOf } from '../bmusage/commonTag.js';
import { decideDevice, edgeClaim, idracClaim, pastAt, writtenClaim } from '../idrac/deviceTag.js';
import { spotOf } from '../idrac/hostForm.js';

const byHost = new WeakMap();   // 목록(바뀔 때마다 통째로 새 배열) → Map(접속처 → 항목들). 주소만으로 묶으면 NAT 로 포트만 다른 서버가 많을 때 서로를 다 훑는다
/** 그 항목의 접속처 — 밀어 올린 항목의 관리 주소에는 스킴이 없다(`mgmtHostOf`). 비밀번호는 https 로만 나가므로 https 로 견준다. */
const hostOf = (x) => (!x || x.type === 'ome' ? '' : x.host || (x.mgmtHost ? `https://${x.mgmtHost}` : ''));
function indexOf(list) {
  let m = byHost.get(list);
  if (!m) { m = new Map(); for (const x of list) { const k = spotOf(hostOf(x)); if (k) { const l = m.get(k); if (l) l.push(x); else m.set(k, [x]); } } byHost.set(list, m); }
  return m;
}
/** 그 목록에서 같은 접속처의 항목들. */
const sameSpot = (list, host) => (list && indexOf(list).get(spotOf(host))) || [];
/** 옛 엣지가 올린 항목의 말 — 인벤토리가 있으면 그때 읽은 것(엣지 시계가 앞서 잘린 시각은 모르는 것으로) · 밀어 올린 것은 읽은 때를 모른다. */
function oldRowClaim(x) {
  const read = deviceTagOf(x.inv?.system?.serviceTag); if (read) return { tag: read, read: true, at: x.inv.edgeCollectedAt ? null : Number(x.inv.collectedAt) || null };
  return { tag: deviceTagOf(x.serviceTag), read: !!x.mgmtHost, at: null };
}
const rowClaims = (got, host) => (got ? sameSpot(got.list, host).map((x) => (x.dev ? edgeClaim(x.dev, got.at) : oldRowClaim(x))) : []);

/**
 * 답하는 함수를 만든다 — 엣지 이름 → 수집 서버는 한 번만 찾는다(등록부는 부를 때마다 파일을 읽는다).
 * @param {{list:()=>object[], held?:()=>object[], heldClaim?:(entry:object)=>object, place:(entry:object)=>string, said?:(exec:string, spot:string)=>object|null}} src list = iDRAC 등록부(읽기 전용 공유본) · held = 보관한 항목 · place = 그 항목을 맡은 자리(모르면 던지거나 '') · said = 회차가 그 자리에서 그 접속처에 물어 들은 말(`saidOf`)
 * @returns {(entry:object) => {tag:string, split:boolean, tags:string[], spoke:boolean, quiet:boolean}} `decideDevice` 의 답 + spoke = 그 장비가 스스로 말한 것이 지금의 답인가 · quiet = 말하던 장비가 그 뒤로 말하지 않는가
 */
export function deviceReader({ list, held = () => [], heldClaim = writtenClaim, place, said = () => null }) {
  const ids = new Map();
  const at = (x) => { try { return place(x) || ''; } catch { return ''; } };   // 맡은 곳을 모르면 그 항목이 아는 것으로 — 보내기 직전에는 exec 가 먼저 던진다
  return (entry) => {
    const exec = at(entry); const host = entry?.host; const agent = exec.startsWith('edge:') ? exec.slice(5) : '';
    const keep = held(); const near = new Set([entry]);
    if (exec === 'local' || agent) for (const x of [...sameSpot(list(), host), ...sameSpot(keep, host)]) if (at(x) === exec) near.add(x);
    const claims = [...near].map((x) => { const own = keep.includes(x) ? heldClaim(x) : agent ? writtenClaim(x) : idracClaim(x); return agent ? { ...own, read: false } : own; });
    if (agent) {
      if (!ids.has(agent)) ids.set(agent, findCollectorByName(agent)?.id || agent);
      for (const got of [collectorServersShared(ids.get(agent)), edgeFleetShared(agent)]) pushAll(claims, rowClaims(got, host));
    }
    const told = exec ? said(exec, spotOf(host)) : null; const later = (c) => pastAt(c.at) > told.at;   // 앞서 간 시계로 적힌 말은 뒤의 것이 아니다 — 앞서 간 시계로 들은 말은 무엇도 그 뒤가 아니다(앞뒤를 모르니 `decideDevice` 가 갈림으로 답한다)
    const quiet = !!told && !told.tag && !claims.some((c) => c.tag && later(c));   // 말하지 않은 뒤로 등록에 적거나 수집이 읽은 태그가 없다
    const heard = told?.tag && !claims.some((c) => later(c) && c.tag !== told.tag) ? told : null; if (heard) claims.push(heard);
    const d = decideDevice(claims); return { ...d, spoke: !!heard && d.tag === heard.tag, quiet };
  };
}

/** 비밀번호를 넣기 전에 장비에게 태그를 묻는 엣지들(77회차) — 인출할 때마다 밝힌다(`edgeOps.takeEdgeJobs`). 모르면(중앙이 방금 켜졌다 · 옛 엣지) 묻지 않는 것으로 — 기록만으로 막는다. */
const _asks = new Set();
export const edgeAsks = (agent) => _asks.has(String(agent ?? '').trim().toLowerCase());
export function noteAsks(agent, on) { const me = String(agent ?? '').trim().toLowerCase(); if (on) _asks.add(me); else _asks.delete(me); }
/** 그 자리에서 보내면 장비에게 먼저 묻는가. */
export const asksAt = (exec) => exec === 'local' || (String(exec).startsWith('edge:') && edgeAsks(String(exec).slice(5)));
/** 회차가 들은 말을 읽는 창구(`deviceReader` 의 said). 빈 태그 = 말하던 장비가 말하지 않았다. */
export const saidOf = (db) => (exec, spot) => { const r = spot && asksAt(exec) ? db.get('SELECT tag, at FROM said WHERE exec = ? AND spot = ?', exec, spot) : null; return r ? { tag: r.tag, read: true, at: r.at } : null; };
/** 말하지 않던 자리에 사람이 다시 눌러 들어갔다 — '말하지 않았다' 는 표지를 거둔다. */
export const forgetQuiet = (db, exec, host) => db.run("DELETE FROM said WHERE exec = ? AND spot = ? AND tag = ''", exec, spotOf(host));
/** 장비가 방금 답한 태그를 적는다 — at = 묻기 시작한 때(엣지의 회신은 늦게 온다 — 덜 새것으로). 더 새 말은 덮지 않는다. 빈 태그 = 말하지 않았다(전에 들은 것이 있을 때만 비운다).
 *  앞서 간 시계로 적힌 줄은 더 새것이 아니다 — 덮는다(커밋 전 점검: 시계를 바로잡은 뒤 그 시각이 올 때까지 앞 장비의 번호가 남아, 새 회차마다 막혔다). */
export function noteSaid(db, exec, host, tag, at) {
  const spot = spotOf(host); if (!spot) return; const soon = Date.now() + 60_000;
  if (!tag) { db.run("UPDATE said SET tag = '', at = ? WHERE exec = ? AND spot = ? AND (at <= ? OR at > ?)", at, exec, spot, at, soon); return; }
  db.run('INSERT INTO said (exec, spot, tag, at) VALUES (?,?,?,?) ON CONFLICT(exec, spot) DO UPDATE SET tag = excluded.tag, at = excluded.at WHERE excluded.at >= said.at OR said.at > ?', exec, spot, tag, at, soon);
}
