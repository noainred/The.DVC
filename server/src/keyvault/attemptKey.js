/**
 * keyvault/attemptKey.js — 가져온 계정을 여러 대상에 보낼 때 **무엇을 같은 계정으로 셀 것인가**(열쇠)와 잇따른 거부의 차단기. 설계 docs/design/key-vault/README.md §12. 의존 없는 잎이고 비밀을 갖지 않는다.
 *
 *  · 세는 열쇠(key)와 묶는 열쇠(pack)는 다르다
 *     도메인 계정   d:<도메인을 뗀 이름>   — 잠금은 이름에 걸린다. svc@corp.example · CORP\svc · corp/svc 는 하나이고, 비밀번호가 달라도 하나다(서로 다른 도메인의 같은 이름도 함께 세인다 — 덜 보내는 쪽).
 *       realm = 도메인의 첫 마디(CORP\svc 와 svc@corp.example 은 corp) · pack = 이름 + realm. **확인을 함께 쓰는 것은 pack 이다** — 세는 열쇠로 묶으면 폴란드 계정이 통했다고 확인한 적 없는 미국 계정까지 저장된다(재현).
 *     그 밖의 계정  p:<이름>:<비밀번호의 mac> — 같은 이름 + 같은 비밀번호. 표기가 없는 중앙 인증 계정(SAN 의 RADIUS · AD 에 넣은 Linux)도 여기서 잡힌다. 서버마다 비밀번호가 다른 root 는 저마다 다른 열쇠다. pack 은 key 그대로다.
 *     SSH 키        k:<이름>:<키 id>
 *     토큰          없음 — 잠기지 않는다(대상마다 다른 값이다).
 *  · mac 은 이 프로세스의 난수 열쇠로 만든다 — 원문도 해시도 남기지 않고, 다시 시작하면 견줄 수 없다(기억도 함께 사라진다).
 *  · 차단기는 **작업 밖**에 있다: 시험을 다시 눌러도 이어 센다(누를 때마다 3번씩 더 나가 AD 계정이 잠겼다 — 재현). 잇따라 TRIP 번 거부되면 멈추고, 도메인 계정은 새로 가져온 값이 **거부된 적 없는 비밀번호**일 때와 그 값이 어디서든 통했을 때만 푼다. 그 밖의 계정은 새로 가져오면 **한 번만** 더 해 본다(앞의 세 대만 틀려 멈춘 서버 계정이 파일을 고쳐 올려도 풀리지 않았다 — 재현).
 *     도메인 계정의 거부는 realm 마다 적고 **수는 함께** 센다. 푸는 것은 realm 마다다 — 미국 계정의 거부가 보낸 적 없는 폴란드 값을 막지 않고, 폴란드 계정이 통했다고 거부된 미국 값이 풀리지 않는다.
 *     풀린 뒤에도 거부됐던 비밀번호를 가진 대상에는 보내지 않는다(dead) — 새 값을 받지 못한 대상이 옛 값을 다시 보내지 않게.
 *  · **보냈는데 답을 받지 못한 로그인**(noteMiss 의 sure:false — 서버가 거부 대신 끊거나 시한 안에 답하지 않음)도 수에는 넣는다: 거부였을 수 있다. 다만 그 비밀번호를 틀린 것으로 적지는 않는다.
 *  · 다시 시작하면 기억이 비므로 저장소에 남은 대기로 한 번 되짚는다(replay): **가져온 순서와 거부된 순서대로**. 거부된 것만 다시 셌더니, 그 뒤에 가져온 고친 값과 다른 도메인의 값까지 막혔다(재현).
 */
import crypto from 'node:crypto';

export const TRIP = 3;
const SECRET = crypto.randomBytes(32); const MAX = 20_000;
const lc = (v) => String(v ?? '').trim().toLowerCase();
export const secretMac = (v) => (typeof v === 'string' && v ? crypto.createHmac('sha256', SECRET).update(v).digest('base64url').slice(0, 22) : '');
/** ‘.\Administrator’ 는 그 서버의 계정이라는 Windows 표기다 — 도메인이 아니다. */
const local = (who) => who.replace(/^\.[\\/]/, '');
const isDomain = (who) => /[\\@/]/.test(who);
const bare = (who) => who.slice(Math.max(who.lastIndexOf('\\'), who.lastIndexOf('/')) + 1).split('@')[0];

/** 계정 표기에서 세는 이름만 — 도메인을 떼고 소문자로. */
export const nameOf = (username) => bare(local(lc(username))) || lc(username);
/** 도메인의 첫 마디 — CORP · corp.example · corp.example.com 을 하나로 본다. 표기에 없으면 domain 칸, 그것도 없으면 ''(모름). */
const realmOf = (who, domain) => { const i = Math.max(who.lastIndexOf('\\'), who.lastIndexOf('/')); const at = who.indexOf('@', i + 1); const d = at > i && at >= 0 ? who.slice(at + 1) : i > 0 ? who.slice(0, i) : lc(domain); return d.split('.')[0].trim(); };

/** @param {{auth?:string, username?:string, domain?:string, password?:string, keyRef?:string}} c @returns {{key:string, pack:string, name:string, realm:string, mac:string, domain:boolean}|null} null — 세지 않는다 */
export function attemptKey(c = {}) {
  const auth = c.auth || 'password'; const who = local(lc(c.username)); if (auth === 'token' || !who) return null; const flat = (key, name, mac) => ({ key, pack: key, name, realm: '', mac, domain: false });
  if (auth === 'ssh-key') return flat(`k:${who}:${c.keyRef || ''}`, who, String(c.keyRef || ''));
  const mac = secretMac(c.password); if (auth === 'domain' || lc(c.domain) || isDomain(who)) { const name = bare(who) || who; const realm = realmOf(who, c.domain); return { key: `d:${name}`, pack: `d:${name}@${realm}`, name, realm, mac, domain: true }; }
  return flat(`p:${who}:${mac}`, who, mac);
}
/** 함께 확인하고 함께 저장하는 한 덩어리의 열쇠(같은 계정 · 같은 도메인 · 같은 비밀번호) — 미리보기(importPlan) · 적용(importApply) · 접속 시험(importTest)이 이 하나를 쓴다. */
export const packKey = (k) => `${k.pack}\n${k.mac}`;

/** 열쇠 → realm → { miss: 잇따른 거부, missAt: 마지막 거부, open: 새 값이 왔거나 통했고 그 뒤 거부가 없다(다른 realm 의 거부에 막히지 않는다), bad: 거부된 비밀번호, dead: 풀린 뒤에도 보내지 않을 비밀번호, ok: 통했고 그 뒤 거부가 없다, fresh: 마지막으로 새 비밀번호를 가져온 때, live: 그때 가져온 비밀번호들, late: 새 값이 온 뒤에 거부된 옛 값의 수 }. 도메인이 아닌 열쇠는 realm 이 '' 하나다. */
const mem = new Map(); const NEW = () => ({ miss: 0, missAt: 0, open: false, bad: new Set(), dead: new Set(), ok: false, fresh: 0, live: new Set(), late: 0, vague: false });
const missOf = (m) => { let n = 0; for (const x of m.values()) n += x.miss; return n; };
const at = (k) => { let m = mem.get(k.key); if (!m) { if (mem.size >= MAX) for (const [id, y] of mem) if (missOf(y) < TRIP && ![...y.values()].some((x) => x.dead.size)) { mem.delete(id); break; } m = new Map(); mem.set(k.key, m); } let x = m.get(k.realm); if (!x) { x = NEW(); m.set(k.realm, x); } return x; };
const tripped = (k) => { const m = k && mem.get(k.key); if (!m) return false; const x = m.get(k.realm); return (x?.miss || 0) >= TRIP || (!x?.open && missOf(m) >= TRIP); };
/** 새 값이 온 뒤의 옛 값들 — 새 값의 거부와 합쳐 세 번이면 남은 옛 값도 보내지 않는다. */
const spent = (k) => { const x = k && mem.get(k.key)?.get(k.realm); return !!x && x.live.size > 0 && !x.live.has(k.mac) && x.miss + x.late >= TRIP; };
/** 이 계정으로는 더 보내지 않는가 — '' · 'tripped'(잇따라 거부됨) · 'dead'(새 값이 온 뒤에도 거부됐던 옛 비밀번호를 가진 대상). */
export const blockOf = (k) => (!k ? '' : tripped(k) ? 'tripped' : isDead(k) ? 'dead' : spent(k) ? 'tripped' : '');
/** 바로 이 비밀번호가 이미 거부됐는가 — blockOf 는 이름이 막힌 것(tripped)을 먼저 답하므로, 비밀번호만 물을 때는 이것으로. */
export const isDead = (k) => !!k && mem.get(k.key)?.get(k.realm)?.dead.has(k.mac) === true;
/** 센 것 가운데 거부인지 모르는 것(보냈는데 답이 없음)이 있는가 — 화면이 ‘거부’ 라고 단정하지 않게. */
export const isVague = (k) => !!k && [...(mem.get(k.key)?.values() || [])].some((x) => x.vague);
/** 이 계정의 마지막 거부(같은 realm) — 이보다 뒤의 로그인만 푸는 증거다. */
export const missAtOf = (k) => (k && mem.get(k.key)?.get(k.realm)?.missAt) || 0;
/** 함께 보내도 되는가 — 이 열쇠로 한 번 통했고 도메인 계정이 아니다. */
export const isProven = (k) => !!k && !k.domain && mem.get(k.key)?.get(k.realm)?.ok === true;
/** 거부 하나 — 이번으로 멈춰 있으면 true. since — 그 값을 가져온 때: 그 뒤에 새 비밀번호가 왔으면 새 값의 거부로 세지 않는다(옛 값의 뒤늦은 거부다 — 옛 값들끼리는 따로 센다: 비밀번호가 다른 파일을 여럿 올리면 끝없이 나갔다). */
export function noteMiss(k, { since = 0, now = Date.now(), sure = true } = {}) {
  if (!k) return false; const x = at(k); if (sure) x.bad.add(k.mac); else x.vague = true; if (since && x.fresh > since && !x.live.has(k.mac)) { if (sure) x.dead.add(k.mac); x.late += 1; x.missAt = Math.max(x.missAt, now); return tripped(k) || spent(k); }
  x.miss += 1; x.missAt = Math.max(x.missAt, now); x.ok = false; x.open = false; return tripped(k);
}
/** 거부됐던 값은 더 보내지 않는다 — 남아 있는 것이 새 값(또는 통한 값)을 뺀 나머지가 되게. */
const bury = (x) => { for (const m of x.bad) x.dead.add(m); };
/** 성공 하나 — 그 비밀번호는 맞다. 같은 realm 의 다른 값은 틀린 것이라 거부된 채로 남는다. now — 붙은 때: 마지막 거부보다 앞의 성공은 증거가 아니다. */
export function notePass(k, { now = Date.now() } = {}) { if (!k) return; const x = at(k); if (now < x.missAt) return; x.bad.delete(k.mac); if (k.domain) bury(x); x.dead.delete(k.mac); Object.assign(x, { miss: 0, late: 0, open: true, ok: true, vague: false }); }
/**
 * 새로 가져온 값들. 도메인 계정은 거부된 적 없는 비밀번호가 왔을 때만 푼다(같은 틀린 값을 다시 올리면 풀리지 않는다).
 * 그 밖의 계정은 비밀번호가 열쇠에 들어 있다 — 같은 열쇠가 멈춰 있으면 한 번만 더 보낸다(거부되면 바로 다시 멈춘다): 틀린 값을 가진 세 대를 파일에서 고쳤어도 나머지 대상의 열쇠는 그대로다.
 */
export function noteFresh(ks, { now = Date.now() } = {}) {
  for (const k of ks) { if (!k) continue; if (!k.domain) { if (tripped(k)) at(k).miss = TRIP - 1; continue; } const x = at(k); if (x.bad.has(k.mac) || x.dead.has(k.mac)) continue; bury(x); Object.assign(x, { miss: 0, late: 0, ok: false, open: true, vague: false }); if (x.fresh !== now) x.live = new Set(); x.fresh = now; x.live.add(k.mac); }
}
let _replayed = false;
/**
 * 다시 시작한 뒤 처음 한 번 — 남은 대기로 기억을 되짚는다. list() 는 그때만 불린다(대기를 하나씩 여는 일이라).
 * @param {() => ({key:object|null, at:number, missAt:number}[]|null)} list at — 가져온 때 · missAt — 거부된 때(0 = 거부되지 않음) · null 이면 못 읽은 것이라 다음에 다시 한다
 */
export function replay(list) {
  if (_replayed) return; const xs = list(); if (!xs) return; _replayed = true; const ev = new Map();
  for (const x of xs) { if (!x.key) continue; const e = ev.get(x.at) || { t: x.at, fresh: [], miss: [] }; ev.set(x.at, e); e.fresh.push(x.key); if (x.missAt) ev.set(`${x.at}|${ev.size}`, { t: Math.max(x.missAt, x.at), fresh: [], miss: [[x.key, x.at]] }); }
  for (const e of [...ev.values()].sort((a, b) => a.t - b.t || b.fresh.length - a.fresh.length)) { if (e.fresh.length) noteFresh(e.fresh, { now: e.t }); for (const [k, since] of e.miss) noteMiss(k, { since, now: e.t }); }
}
export const _resetAttemptsForTest = () => { mem.clear(); _replayed = false; };
