/**
 * pwrotate/splitShared.js — 공통 계정(여러 서버가 함께 쓰는 저장 값)으로 붙는 물리 서버에 **이 서버만의 비밀번호**를 둔다
 *   (2026-12-23 사용자 ‘모든 서버에 난수화된 비밀번호를 사용하게 됐어’ → ‘기본값으로 구현’).
 *
 *  왜: 서버마다 다른 새 비밀번호를 넣으면 공통 계정의 값은 어느 서버와도 맞지 않는다. 그대로 두던 판은 다음 수집이 옛 공통 비밀번호로 로그인해 거부되면 **계정 단위 정지**가 걸려
 *   같은 계정을 쓰는 서버 전부(아직 바꾸지 않은 서버까지)의 수집이 섰다.
 *  · **참조를 떼지 않는다** — 서버의 계정 지정(credRef · 계층 지정)은 그대로이고, 등록부의 `splits` 에 그 계정 이름의 비밀번호 한 줄을 겹쳐 둔다(bmstor/registry.js putBmServerSplits). 접속은 그 줄의 값으로
 *    한다(refs.resolveOsAuth). 참조를 떼고 자기 비밀번호 서버로 바꾸던 판은 원래 있던 비밀번호를 지웠고, 등록부를 다시 올리거나(CSV · 엣지 배포) 옛 편집 창을 저장하면 도로 묶였고, 기능 제한 ·
 *    사용 중지 · WinRM 포트를 따로 옮겨 적어야 했다(점검 37건 — 모두 재현). 되살리지 말 것.
 *  · **바꾸기 전에** 둔다 — 그 서버가 이미 쓰던 공통 비밀번호를 줄에 적고(접속은 그대로다), 비밀번호를 바꾼 뒤에는 그 줄만 갱신한다.
 *    ‘바꾸고 검증한 뒤’ 로 만들지 말 것: 바꾼 뒤 저장하기 전에 포탈이 꺼지면 옛 공통 비밀번호가 다시 나가 공통 계정 전체가 멈춘다.
 *  · **단위는 대상 번호가 아니라 주소다** — 로그인한 주소의 등록 항목 전부(storeEntry.bmFinder). VM 통로로 바꾸거나 같은 주소가 두 번 등록돼 있으면 나머지 항목이 옛 공통 비밀번호를 계속 보낸다(재현).
 *  · 비밀번호가 바뀌지 **않은 것이 분명한** 서버의 줄은 지운다(`undo` — 이번에 만든 줄이고 공통 계정의 지금 값과 같을 때만). 결과를 모르는 서버는 둔 채 둔다 — 틀려도 그 서버만의 정지다.
 *  · 정지된 공통 계정의 서버도 미리 둔다 — 줄의 값이 멈춘 공통 비밀번호와 같은 동안은 접속하지 않는다(refs). 법인 사용 중지 · 기능 제한은 공통 계정의 규칙 그대로라 막는 까닭이 아니다.
 *  · SSH 키로 붙는 서버에는 두지 않는다(접속 방식을 바꾸지 않는다).
 *  · 판정은 접속이 쓰는 해석(refs.resolveOsAuth) 하나를 묻는다. 비밀은 등록부로만 가고 반환 · 문구 · 로그에 없다.
 */
import { bmFinder, bmKey, holdsBack, hostKey, otherCorp, regOf, sameAddr, sameServer } from './storeEntry.js';
import { siteOf } from './targets.js';
import { accountKey } from './classify.js';
import { addrKey } from '../bmusage/onboard/bindRule.js';
import { createYielder } from '../util/timeSlice.js';

const lc = (v) => String(v ?? '').trim().toLowerCase();
/** 바꿀 계정 가운데 이 로그인 이름과 같은 계정(없으면 undefined) — 대소문자는 Windows 에서만 가리지 않는다. Linux 의 ‘Admin’ 과 ‘admin’ 은 다른 계정이라, 바꾸지 않는 계정의 줄을 만들지 않는다.
 *  OS 는 **대상 줄의 것**(family)을 먼저 본다(credsync.js winOf 와 같다) — 등록부의 칸만 보던 판은 그 칸이 빈 Windows 서버에서 이름의 대소문자만 다른 공통 계정을 못 알아보고, 막지도 나누지도 않은 채 바꿨다(재현). */
const sameLogin = (sv, accounts, login, family) => { const f = (family || lc(sv?.os)) === 'windows' ? 'windows' : ''; const k = accountKey(f, String(login ?? '').trim()); return (accounts || []).find((a) => accountKey(f, String(a ?? '').trim()) === k); };

/** 시작을 막는 까닭 — 어느 계정으로 붙는 서버인지 알 수 없을 때뿐이다. 코드는 엣지 회신에도 쓴다(edgeOps SPLIT_WHY). */
export const SPLIT_HELD = Object.freeze({
  'store-unreadable': '공통 계정 저장소 · 키볼트 저장소 · 법인 목록 · 정지 기록 가운데 하나를 읽지 못해 어느 계정으로 붙는 서버인지 알 수 없습니다 — 설정 › 보안의 서버 접속 · 키볼트 화면을 확인하세요.',
  'registry-unreadable': '서버 등록부를 읽지 못했습니다.',
});
/** 비밀번호로 붙는 서버지만 지금 내줄 공통 비밀번호가 없다 — 미리 둘 값이 없으므로 새 값이 검증된 뒤에 줄을 만든다(나중에 옛 공통 비밀번호를 다시 넣어도 그 서버로 나가지 않게). */
const NO_SECRET = new Set(['account-secret-lost', 'account-no-secret', 'winrm-needs-password']);

export async function splitDeps() {
  const [BM, REFS, KS, ST] = await Promise.all([import('../bmstor/registry.js'), import('../bmusage/onboard/refs.js'), import('../bmusage/onboard/keyStore.js'), import('../sshaccess/state.js')]);
  return { BM, REFS, KS, accountStopFor: ST.accountStopFor, accountRefusedAt: ST.accountRefusedAt };
}

/**
 * 이 서버가 지금 **바꿀 계정**의 공통 비밀번호로 붙는가 — 그렇다면 줄에 적을 내용. 아니면 null(이미 줄이 있음 · 서버 자기 비밀번호 · 키 · 다른 계정 · 도메인 계정).
 * @param {object} sv 등록부 원본 @param {string[]} accounts 이 서버에서 바꿀 계정 @param {string} [family] 대상 줄이 아는 OS
 * @returns {null|{state:'split'|'later'|'held', code?:string, reason?:string, stopped?:boolean, refused?:boolean, account:string, acct:string, accountName:string, login?:string, password?:string}} later = 지금은 내줄 공통 비밀번호가 없다 · password 는 비밀이다(등록부 쓰기에만)
 */
export function splitOf(sv, accounts, D, family = '') {
  if (!sv || String(sv.agent || '').trim()) return null;
  return sideOf(sv, accounts, D, family) || (Array.isArray(sv.ownFeatures) ? sideOf(sv, accounts, D, family, true) : null);   // 키볼트: 전용 계정을 일부 기능에만 쓰는 서버는 나머지 기능이 쓰는 물려받은 계정도 본다
}
/** 이 서버가 지금 무엇으로 붙는가(접속이 쓰는 해석 하나 · 정지는 보지 않는다) — 보통 하나, 전용 계정을 일부 기능에만 쓰는 서버는 물려받은 계정도(걸린 계정이 있을 때). */
function asksOf(sv, D) {
  const ask = (shared) => D.REFS.resolveOsAuth(sv, { feature: 'conn-test', winrm: D.REFS.effectiveAccountOf(sv, { shared }).via === 'winrm', ignoreAccountStop: true, peek: true, shared });
  const rest = D.REFS.accountSides(sv)[1];
  return [ask(false), ...(rest && (rest.unread || rest.ef.source !== 'none') ? [ask(true)] : [])];
}
function sideOf(sv, accounts, D, family, shared = false) {
  const held = (at) => ({ state: 'held', code: 'store-unreadable', reason: SPLIT_HELD['store-unreadable'], account: '', acct: '', accountName: '', ...at });
  const { ef, unread } = D.REFS.accountSides(sv)[shared ? 1 : 0];
  if (unread) return held();   // 상태 파일뿐 아니라 키볼트 저장소 · 법인 목록도 — ‘공통 계정을 쓰지 않는 서버’ 로 보고 시작하던 판은 줄 없이 비밀번호를 바꿔, 파일이 돌아온 뒤 옛 공통 비밀번호가 나갔다(재현)
  if (!ef.accountId || ef.source === 'none' || D.REFS.splitOfAccount(sv, ef.accountId)) return null;
  if (D.KS.keyStoreLoadError()) return held({ acct: ef.accountId });
  const acc = D.KS.accountById(ef.accountId); if (!acc || acc.kind !== 'os' || acc.logon === 'ad') return null;   // 도메인 계정은 일괄 변경의 대상이 아니다
  const login = D.KS.loginNameOf(acc); const account = sameLogin(sv, accounts, login, family); if (!account) return null;
  const at = { account, acct: acc.id, accountName: String(acc.name || ''), login };
  // 정지는 따로 본다(아래) · conn-test = 기능 제한을 보지 않는 쓰임(어느 기능이든 이 비밀번호를 쓰는 서버인가) · 법인 사용 중지(account-corp-stopped)는 비밀번호로 붙는 갈래에서만 나온다 — 재개하면 그 비밀번호가 나간다
  const a = D.REFS.resolveOsAuth(sv, { feature: 'conn-test', winrm: ef.via === 'winrm', ignoreAccountStop: true, peek: true, shared });
  if (!a.ok && a.code !== 'account-corp-stopped') return a.code === 'account-state-unreadable' || a.code === 'store-unreadable' ? held(at) : NO_SECRET.has(a.code) ? { state: 'later', ...at, password: '' } : null;
  if (a.ok && (a.authKind !== 'password' || a.accountId !== acc.id || a.secretVersion == null)) return null;   // 키로 붙거나, 공통 계정이 걸려 있지만 서버의 비밀번호로 붙는다
  const st = D.accountStopFor(acc.id, D.KS.accountSecretVersion(acc));
  if (st?.unreadable) return held(at);
  return { state: 'split', ...at, halted: !a.ok, stopped: !!st, refused: D.accountRefusedAt(acc.id, D.KS.accountSecretVersion(acc), sv)?.at > 0, password: acc.password };
}

/** 이 회차가 로그인한 주소의 등록 항목들(그 사이 주소를 다른 장비로 고친 항목은 뺀다). */
const entriesOf = (find, row) => { const { main, rest } = find(row); return main && sameAddr('bm', row, main) ? [main, ...rest] : rest; };
/** 등록부에서 찾아볼 대상 — 물리 서버 · 따로 넣은 대상 · VM. */
const mineOf = (rows) => rows.filter((r) => bmKey(String(r?.key || '')));
/** 이 대상들과 번호나 주소가 같은 등록 항목만 — 묶음마다 등록부 전체를 베끼지 않는다. */
const nearBy = (D, mine) => { const hosts = new Set(mine.map((r) => hostKey(r.host))); const nums = new Set(mine.map(regOf)); return D.BM.listBmServersRaw((s) => nums.has(`bm:${s.id}`) || hosts.has(hostKey(s.host))); };

/**
 * 이 항목은 **다른 서버**인가 — 법인 묶음이 다르게 적혀 있고(far — 그 주소가 다른 VM 과 겹쳐 까닭이 'copy' 여도) 그 비밀번호도 바꾸기 전의 값이 아니다(같은 사설 주소를 쓰는 다른 법인). 세지 않고, 이 서버만의 비밀번호도 두지 않고, 바꾼 뒤에 말하지도 않는다(credsync.js judgeServer 의 keep).
 *  줄을 두던 판은 그 법인이 공통 계정의 비밀번호를 바꾼 뒤에도 그 서버에는 옛 비밀번호가 나갔다(5차 재현 — 바꾼 회차는 그 서버를 말하지도 않았다).
 */
const notOurs = async (far, other, key, account, value) => far && !!other && await other(key, account, value);

/**
 * 공통 계정으로 붙는 서버의 수(읽기 전용 · 값 없음) — 시작 전에 사람에게 말하고, 알 수 없으면 막는 데 쓴다.
 * @param {object[]} rows @param {(key:string)=>string[]} accountsOf @param {{match?:'key'|'host', other?:(key:string, account:string, value:string)=>Promise<boolean>, waits?:Set<string>}} [o] other = 이 값이 바꾸기 전의 값이 **아닌 것이 분명한가**(runner.js — 모르면 false) · waits = VM 목록이 아직 없는 vCenter 를 기다리는 실행 위치
 * @returns {Promise<{n:number, accounts:number, names:string[], stopped:number, refusedN:number, held:Record<string, number>, heldN:number, unsureN:number, waitN:number}>} n = 이 서버만의 비밀번호를 둘 서버(정지된 계정의 서버 포함) · stopped = 그 가운데 공통 계정이 멈춰 접속하지 않는 서버 · refusedN = 계정은 멈추지 않았고 그 서버만 공통 비밀번호를 거부해 멈춘 서버(겹치지 않게) — 둘 다 수집을 꺼 두거나 법인 사용 중지로 막힌 서버는 세지 않는다(‘다시 접속합니다’ 라고 말하는 수다) · held = 알 수 없는 까닭별 대수 ·
 *   unsureN = 주소는 같지만 같은 서버인지 몰라 **바꾼 뒤에도 새 비밀번호를 적지 않을** 등록 항목(storeEntry.js holdsBack — n 과 겹친다). 바꾸면 그 항목의 수집이 거부될 것이 정해져 있는데 말하지 않던 판은 시작 상자가 ‘서버만의 비밀번호를 따로 둡니다’ 라고만 했다(재현).
 *     법인이 다르게 적혀 있고 비밀번호도 바꾸기 전에 확인한 값과 다르면 다른 서버다(`notOurs`) — 바꾼 뒤에 말하지 않으므로 여기서도 세지 않는다. ·
 *   waitN = unsureN 가운데 같은 주소를 쓰는 다른 VM 이 있는지 **아직 모를 뿐**인 것(재시작 직후 — vCenter 의 첫 수집이 끝나면 풀린다). 조금 뒤에 시작하면 새 비밀번호를 적는다
 */
export async function sharedUse(rows, accountsOf, { match = 'key', other = null, waits = null } = {}) {
  const out = { n: 0, accounts: 0, names: [], stopped: 0, refusedN: 0, held: {}, heldN: 0, unsureN: 0, waitN: 0 };
  const mine = mineOf(rows); if (!mine.length) return out;
  const D = await splitDeps(); if (D.BM.registryLoadError()) return { ...out, held: { 'registry-unreadable': mine.length }, heldN: mine.length };
  const find = bmFinder(nearBy(D, mine), match, await siteOf({ host: match === 'host' })); const accts = new Map(); const seen = new Set(); const kept = new Set(); const later = new Set(); const pause = createYielder();
  /** 이 항목이 지금 이번에 바꿀 계정의 비밀번호로 붙는 쪽마다(전용 · 물려받은) { common 그 값이 공통 비밀번호인가 · account · value(비밀 — 견주는 데만) } */
  const uses = (sv, accounts, family) => asksOf(sv, D).flatMap((a) => {
    const account = a.ok && a.authKind === 'password' ? sameLogin(sv, accounts, a.username, family) : null;
    return account ? [{ account, value: a.password, common: a.secretVersion != null || (!!a.splitOf && D.KS.accountById(a.splitOf)?.password === a.password) }] : [];
  });
  for (const r of mine) for (const sv of entriesOf(find, r)) {
    await pause(); const f = find(r); const why = f.unsure(sv); const far = f.far(sv);
    if (why && !kept.has(sv.id)) for (const u of uses(sv, accountsOf(r.key), r.family)) if (holdsBack(why, u.common) && !await notOurs(far, other, r.key, u.account, u.value)) { kept.add(sv.id); if (r.sameIp === '?' && !r.mute && waits?.has(r.exec)) later.add(sv.id); break; }
    if (seen.has(sv.id)) continue; const x = splitOf(sv, accountsOf(r.key), D, r.family); if (!x || x.state === 'later' || (x.state === 'split' && await notOurs(far, other, r.key, x.account, x.password))) continue; seen.add(sv.id);   // 같은 서버의 다른 대상(다른 통로)이 다른 계정을 바꿀 수 있어, 걸린 것만 본 것으로 친다
    if (x.state === 'held') { out.held[x.code] = (out.held[x.code] || 0) + 1; out.heldN += 1; continue; }
    out.n += 1; if (sv.enabled !== false && !x.halted) { if (x.stopped) out.stopped += 1; else if (x.refused) out.refusedN += 1; } accts.set(x.acct, x.accountName);
  }
  out.unsureN = kept.size; out.waitN = later.size; out.accounts = accts.size; out.names = [...accts.values()].filter(Boolean).sort((a, b) => a.localeCompare(b)).slice(0, 5);
  return out;
}
/**
 * 이 포탈이 줄을 둘 수 없는 자리의 수(읽기 전용 · 값 없음) — 막지 않고 시작 전에 말하기만 한다(말하지 않던 판은 0대라고 보이고 시작해, 다음 수집에서 공통 계정이 멈췄다 — 재현).
 *  · edgeN = 법인 엣지가 바꾸는 서버. 그 서버가 공통 계정으로 붙는지는 엣지의 등록부에만 있어 여기서 세지 못한다(나누는 회차면 엣지가 스스로 나눈다).
 *  · edgeSame = 중앙이 바꾸는 서버와 같은 주소를 **담당 엣지가** 수집하는 등록 항목. 새 비밀번호를 그 엣지에 적을 길이 없고, 무엇으로 붙는지도 모른다.
 *  · hubSame = 엣지가 바꾸는 서버와 같은 주소 · 같은 법인(양쪽에 적혀 있을 때만 — 사설 대역이 겹친다)을 **중앙이 직접** 수집하는 등록 항목 가운데 이번에 바꿀 계정의 비밀번호로 붙는(또는 무엇으로 붙는지 모르는) 것.
 */
export async function elsewhereUse(rows, accountsOf) {
  const out = { edgeN: 0, edgeSame: 0, hubSame: 0 }; const mine = mineOf(rows); if (!mine.length) return out;
  const far = (r) => String(r.exec || '').startsWith('edge:'); out.edgeN = mine.filter(far).length;
  const D = await splitDeps(); if (D.BM.registryLoadError()) return out; const site = await siteOf();   // 등록부를 못 읽은 것은 sharedUse 가 막는 까닭으로 말한다
  const byHost = new Map(); for (const x of nearBy(D, mine)) { const h = hostKey(x.host); if (h && x.enabled !== false) byHost.set(h, [...(byHost.get(h) || []), x]); }
  const seen = new Set(); const pause = createYielder();
  for (const r of mine) for (const x of byHost.get(hostKey(r.host)) || []) {
    await pause();
    const theirs = !!String(x.agent || '').trim(); if (seen.has(x.id) || regOf(r) === `bm:${x.id}` || theirs === far(r) || otherCorp(r, x, site) || !sameServer(r, x, site)) continue;
    if (theirs) { seen.add(x.id); out.edgeSame += 1; continue; }
    if (!r.vcenterId || r.vcenterId !== x.vcenterId) continue;
    if (asksOf(x, D).every((a) => a.ok && (a.authKind !== 'password' || !sameLogin(x, accountsOf(r.key), a.username, r.family)))) continue;   // 키로 붙거나 다른 계정으로 붙는다 — 이번에 바꾸는 비밀번호를 쓰지 않는다
    seen.add(x.id); out.hubSame += 1;
  }
  return out;
}
export const heldText = (held) => Object.entries(held).map(([code, n]) => `${n}대 — ${SPLIT_HELD[code] || SPLIT_HELD['store-unreadable']}`).join(' ');

/**
 * 묶음을 바꾸기 직전 — 공통 비밀번호로 붙는 서버마다 이 서버만의 비밀번호를 둔다(한 번 쓰기 · 한 대라도 안 되면 아무것도 바꾸지 않는다). other = `sharedUse` 의 것(엣지는 주지 않는다 — vCenter 의 법인을 모른다).
 * @returns {Promise<{ok:true, split:Map<string,string>, ids:Map<string, {account:string, keys:Set<string>}>, unchanged:Function, undo:(ids:Iterable<string>)=>{done:number, left:number, reason?:string}} | {ok:false, code:string, reason:string}>}
 *   split = 대상 번호(기록 번호) → 그 계정 이름 · ids = 새 줄을 둔 등록 번호 → 그 주소로 로그인하는 이 묶음의 대상들. 되돌릴지는 **그 대상 전부**를 보고 정한다(하나라도 바꿨거나 모르면 그대로).
 */
export async function splitBefore(rows, accountsOf, { match = 'key', other = null } = {}) {
  const none = { ok: true, split: new Map(), ids: new Map(), unchanged: surelyUnchanged, undo: () => ({ done: 0, left: 0 }) };
  const mine = mineOf(rows); if (!mine.length) return none;
  const D = await splitDeps(); if (D.BM.registryLoadError()) return { ok: false, code: 'registry-unreadable', reason: SPLIT_HELD['registry-unreadable'] };
  const site = await siteOf({ host: match === 'host' }); const apart = new Map(); const seat = (r, sv) => `${r.key}\n${sv.id}`;
  if (other) { const f = bmFinder(nearBy(D, mine), match, site); for (const r of mine) for (const sv of entriesOf(f, r)) { const far = f(r).far(sv); const x = far ? splitOf(sv, accountsOf(r.key), D, r.family) : null; if (x?.state === 'split' && await notOurs(far, other, r.key, x.account, x.password)) apart.set(seat(r, sv), x.password); } }   // 묻는 동안 양보하므로 먼저 묻고, 쓰는 틱에서는 물어본 그 값일 때만 따른다
  const find = bmFinder(nearBy(D, mine), match, site); const items = new Map(); const split = new Map(); const ids = new Map(); const held = {};   // 여기서부터 쓰기까지 한 틱(await 없음)
  for (const r of mine) for (const sv of entriesOf(find, r)) {
    const had = ids.get(sv.id); const x = splitOf(sv, accountsOf(r.key), D, r.family); if (!x || x.state === 'later' || (x.state === 'split' && apart.get(seat(r, sv)) === x.password)) continue;
    if (x.state === 'held') { held[x.code] = (held[x.code] || 0) + 1; continue; }
    split.set(r.key, x.account); if (had) { had.keys.add(r.key); continue; }
    ids.set(sv.id, { account: x.account, keys: new Set([r.key]) }); items.set(sv.id, { sid: sv.id, acct: x.acct, login: x.login, password: x.password, expectAddr: addrKey(sv.host, sv.port, sv.username) });
  }
  if (Object.keys(held).length) return { ok: false, code: Object.keys(held)[0], reason: `공통 계정으로 붙는 서버인지 확인하지 못했습니다: ${heldText(held)}` };
  if (!items.size) return none;
  const w = D.BM.putBmServerSplits([...items.values()]);
  if (!w.ok) return { ok: false, code: w.code, reason: `공통 계정으로 붙는 서버에 이 서버만의 비밀번호를 두지 못했습니다: ${w.reason}` };
  return { ok: true, split, ids, unchanged: surelyUnchanged, undo: (list) => {
    const back = [...new Set(list)].filter((id) => ids.has(id)); if (!back.length) return { done: 0, left: 0 };
    const u = w.undo(back, { sharedOf: (acct) => D.KS.accountById(acct)?.password ?? null }); return { done: u.done.length, left: u.left.length, ...(u.reason ? { reason: u.reason } : {}) };
  } };
}

/* ── 지금 비밀번호를 바꾸는 중인 서버 ──────────────────────────────────────
 * 그 사이 ‘공통 비밀번호로 되돌리기’(sshaccess/service.js)를 누르면 안 된다: 아직 바뀌지 않은 순간에 공통 비밀번호로 로그인이 통해 줄을 지우고, 곧 비밀번호가 바뀌면 옛 공통 비밀번호가 거부돼 그 계정을 쓰는 서버 전부가 멈춘다.
 * 나누지 않는 회차(단일 비밀번호)도 줄을 가진 서버를 바꾸므로 모든 변경 묶음이 표시한다. 메모리뿐이다 — 포탈이 꺼지면 묶음도 없다. */
const _busy = new Map();
/**
 * 이 묶음이 끝날 때까지 표시한다. 서버 등록부의 번호로 온 대상은 부르는 즉시(첫 await 앞) 표시한다 — 주소로 같은 서버를 찾는 동안 들어온 저장이 틈으로 지나가지 않게.
 * @returns {Promise<() => void>} 푸는 함수(한 번만 듣는다)
 */
export async function holdServers(rows, { match = 'key' } = {}) {
  const mine = mineOf(rows); if (!mine.length) return () => {};
  const ids = new Set(); const hold = (id) => { if (!ids.has(id)) { ids.add(id); _busy.set(id, (_busy.get(id) || 0) + 1); } };
  let on = true; const free = () => { if (!on) return; on = false; for (const id of ids) { const n = (_busy.get(id) || 0) - 1; if (n > 0) _busy.set(id, n); else _busy.delete(id); } };
  try {
    if (match === 'key') for (const r of mine) if (regOf(r).startsWith('bm:')) hold(regOf(r).slice(3));
    const { listBmServers } = await import('../bmstor/registry.js'); const site = await siteOf({ host: match === 'host' });
    const find = bmFinder(listBmServers(), match, site); for (const r of mine) for (const s of entriesOf(find, r)) hold(String(s.id));   // 등록부는 기다린 뒤에 읽는다
    return free;
  } catch (e) { free(); throw e; }
}
export const splitBusy = (sid) => _busy.has(String(sid));

/**
 * 엔진의 결과로 볼 때 이 계정의 비밀번호가 **바뀌지 않은 것이 분명한가**(모르면 false) — 원장이 없는 엣지가 되돌릴 서버를 가린다. 러너의 판정(runner.js touchedBy)과 같은 뜻이다.
 *   ‘되돌림’ 은 분명하지 않다: 새 비밀번호를 받았다고 답하고 로그인은 거부한 서버가 되돌렸다고 답한 것이고, 옛 비밀번호로 로그인해 보지 않았다.
 */
export function surelyUnchanged(res, account) {
  if (!res || typeof res !== 'object') return false;
  const accounts = Array.isArray(res.accounts) ? res.accounts : [];
  if (['unreachable', 'mismatch', 'excluded'].includes(res.state) || (res.state === 'failed' && !accounts.length)) return true;
  const a = accounts.find((x) => x?.account === account);
  if (a) return !['changed', 'check', 'verify-pending', 'sent', 'reverted'].includes(a.state);
  const sent = Array.isArray(res.sentAccounts) ? res.sentAccounts : [];
  return res.state !== 'sent' ? !sent.includes(account) : sent.length > 0 && !sent.includes(account);
}
