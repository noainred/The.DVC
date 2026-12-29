/**
 * bmusage/onboard/refs.js — 키볼트에서 접속 계정 받기(resolveOsAuth · withResolvedAuth). 베어메탈 서버에 로그인하는 기능은 계정을 스스로 읽지 않고 여기서 받는다.
 *
 * SSH 키 저장소 ↔ OS 계정 등록부(bm-storage.json) 연결(7b단계 · 설계 PROFILES §18).
 *
 *  · 사용처 수(쓰는 서버 · 계정) — 등록부를 못 읽으면 **모름(null)** 이고 삭제를 막는다(0 으로 지어내 지우지 않는다).
 *  · 회전: 새 키 등록(현장이 authorized_keys 에 배포 — 포탈은 서버에 키를 넣지 않는다) → 참조 교체(등록부 먼저 · 계정 다음 · 옛 키 퇴역)
 *    → 바뀐 서버 목록을 돌려준다(화면이 '전 서버 재시험' 을 권한다 — 자동 재시험 · 자동 재시도 없음).
 *  · 접속 자격 해석 `resolveOsAuth` — 폴러 · 연결 시험이 같은 하나를 쓴다(판정 코어 하나).
 *    순서: 서버 keyRef → 공통 계정(credRef)의 기본 키 → 공통 계정 비밀번호 → 서버 비밀번호. 키 참조가 있는데 키가 없으면 **비밀번호로 몰래 넘어가지 않고** 오류다.
 *    ‘공통 계정 비밀번호’ 자리에 **이 서버만의 비밀번호**(등록부 `splits` — splitOfAccount)가 있으면 그것이 나간다. 계정의 규칙(법인 사용 중지 · 쓸 수 있는 기능 · OS · 접속 방식)은 그대로이고, 거부는 그 서버만의 일이다.
 *    v3.24(서버 접속 — 설계 docs/design/server-access §4.6): 서버에 자기 자격이 **없고** 계층 지정 승인이 살아 있으면(registry.inheritActive)
 *    법인 › OS 종류 → 법인 순으로 가장 가까운 지정의 공통 계정을 쓴다(effectiveAccountOf 하나). 그 계정에도 법인 사용 중지 · 계정 단위 정지 · 허용 기능 · OS 계열을 본다.
 */
import { sshKdfRoundsIssue } from '../../util/sshKeyKdf.js';   // 21회차 L-6
import crypto from 'node:crypto';
import ssh2 from 'ssh2';
import { listBmServersRaw, bmServerRawOf, registryLoadError, bmServerRefCounts, replaceBmServerKeyRefs, inheritActive, hasOwnCred, isSplitOwn, dropBmSplitsOfAccount } from '../../bmstor/registry.js';
import { loadRegistry as loadIdracRegistry, registryLoadError as idracLoadError } from '../../idrac/registry.js';
import * as KS from './keyStore.js';
import { stopMatch, assignFor, accountStopFor, accountRefusedAt, assignRefs } from '../../sshaccess/state.js';   // v3.9.0: 긴급 조치 ‘이 법인 키 사용 중지’(상태 파일 — 못 읽으면 키 접속을 멈춘다) · v3.24: 계층 지정 · 계정 단위 정지
import { SAME_CRED_TEXT } from '../../sshaccess/credGate.js';   // 점검 3회차 R3S-2: 서버 단독 비밀번호 일괄 문 문구(정의는 하나 — 엣지 수집 bmstor/collect.js 도 쓴다)
import { addrKey } from './bindRule.js';
import { bmKindOf, isInherited } from '../../keyvault/kinds.js';
import { kvState, kindByKey, acctFor, listAccts, replaceAcctKeyRefs, kvWriteIssue } from '../../keyvault/accounts.js';   // 키볼트 단계 2: 사용자 구분 · 구분 전체 계정
import { datacenterOfVcenter, datacenterOfServer, datacentersLoadError } from '../../datacenter/store.js';
import { parsePrivateKey } from './keyParse.js';
import { sshHostKeyFingerprint } from '../../proxy/sshExec.js';
import { keyPlacementIssue, lostFeatures, featureLabels, keyShape, keyWriteIssue, accountCorpOk } from './placement.js';

const t = (v) => String(v ?? '').trim();

/** 키 · 계정별 사용처 수. 등록부를 못 읽으면 null(모름). */
export function refUsage() {
  let regOk = true;
  let counts = { byKey: new Map(), byAcc: new Map() };
  try { if (registryLoadError()) regOk = false; else counts = bmServerRefCounts(); } catch { regOk = false; }
  const accKey = new Map();
  const accs = KS.listAccountsRaw();
  for (const a of accs) if (a.keyRef) accKey.set(a.keyRef, (accKey.get(a.keyRef) || 0) + 1);
  // 키볼트의 구분 전체 계정도 키를 쓴다. 저장소를 못 읽었거나 못 푸는 계정이 있으면 어느 키를 쓰는지 모른다 — 모름(null)이면 키를 지우지 않는다.
  const kv = kvState(); const kvAccs = listAccts(); const accOk = kv.mode !== 'unreadable' && !kvAccs.some((a) => a.bad);
  for (const a of kvAccs) if (a.keyRef) accKey.set(a.keyRef, (accKey.get(a.keyRef) || 0) + 1);
  // iDRAC 공통 계정 = 복사 방식 — 사본을 둔 iDRAC 항목(지금도 있는 id)을 센다. iDRAC 등록부를 못 읽으면 모름(null) — 7b 반증 F15.
  let idrIds = null;
  try { if (!idracLoadError()) idrIds = new Set(loadIdracRegistry().map((x) => String(x.id))); } catch { idrIds = null; }
  const byId = new Map(accs.map((a) => [a.id, a]));
  return {
    known: regOk,
    key: (id) => ({ servers: regOk ? (counts.byKey.get(id) || 0) : null, accounts: accOk ? (accKey.get(id) || 0) : null }),
    account: (id) => {
      const a = byId.get(id);
      if (a && a.kind === 'idrac') return { servers: idrIds ? (a.copies || []).filter((x) => idrIds.has(x)).length : null };
      return { servers: regOk ? (counts.byAcc.get(id) || 0) : null };
    },
  };
}

/**
 * 화면의 ‘쓰는 서버’ — 직접 고른 서버와 지금 그 계정 · 키로 붙는 서버(물려받은 것 · 두 쪽)를 합친 수. 직접 고른 수만 보이면 물려받아 쓰는 계정이 ‘0대’ 가 된다.
 *   지워도 되는가는 여기서 정하지 않는다 — refUsage(직접 고른 수)와 계층 지정이 따로 본다.
 * @returns {{of:(kind:'key'|'acc', id:string)=>{servers:number|null, more:boolean}}} more — 어느 계정으로 붙는지 읽지 못한 서버가 있어 센 수가 전부가 아니다
 */
function liveUsers() {
  let servers = []; try { if (registryLoadError()) return { of: () => ({ servers: null, more: false }) }; servers = listBmServersRaw(); } catch { return { of: () => ({ servers: null, more: false }) }; }
  const byId = new Map(KS.listAccountsRaw().map((a) => [a.id, a])); const accOf = (id) => byId.get(id) || KS.accountById(id); const n = { key: new Map(), acc: new Map() }; let more = false;
  for (const s of servers) {
    const hit = { key: new Set([t(s.keyRef)]), acc: new Set([t(s.credRef)]) };
    if (!t(s.agent)) for (const x of accountSides(s)) { if (x.unread) more = true; if (x.ef.accountId && (x.ef.source === 'own' || isInherited(x.ef.source))) hit.acc.add(x.ef.accountId); hit.key.add(keyOfSide(s, x, accOf)); }
    for (const k of ['key', 'acc']) for (const id of hit[k]) if (id) n[k].set(id, (n[k].get(id) || 0) + 1);
  }
  return { of: (k, id) => ({ servers: n[k].get(id) || 0, more }) };
}

/**
 * @param {{scoped?:boolean}} o  scoped — 범위 계정(감사 L-7): 키는 법인 축이 없어 전 함대 목록이 된다 → 이름 · 사용처 · 등록자를 주지 않는다
 *   (범위 계정은 저장 비밀을 주소에 묶을 수 없다 — 설정 소유자 등급 전용이라 목록이 필요 없다).
 */
export function listKeysView({ now = Date.now(), scoped = false } = {}) {
  if (scoped) return { keys: [], usageKnown: null, hidden: 'scoped' };
  const u = refUsage(); const live = liveUsers();
  return { keys: KS.listKeysRaw().map((k) => { const x = live.of('key', k.id); return { ...KS.publicKeyView(k, { usage: { ...u.key(k.id), servers: x.servers }, now }), ...(x.more ? { serversMore: true } : {}) }; }), usageKnown: u.known };
}
/**
 * @param {(corp:string)=>boolean} [visible] 범위 계정이 볼 수 있는 법인인가
 * @param {boolean} [scoped] 범위 계정 — 자기 조회 범위 법인 소속 계정만(전 법인 공용 '' 은 빼고) · 사용처 수는 주지 않는다(법인을 가로지른다 — L-7)
 */
export function listAccountsView({ visible = null, scoped = false } = {}) {
  const u = refUsage();
  const list = KS.listAccountsRaw().filter((a) => (scoped ? !!a.corp && typeof visible === 'function' && visible(a.corp) : (!a.corp || typeof visible !== 'function' || visible(a.corp))));
  const live = scoped ? null : liveUsers();   // iDRAC 계정은 복사 방식이라 사본 수(refUsage)를 그대로 쓴다
  return { accounts: list.map((a) => { const x = !scoped && a.kind === 'os' ? live.of('acc', a.id) : null; return { ...KS.publicAccountView(a, { usage: scoped ? null : x || u.account(a.id) }), ...(x?.more ? { serversMore: true } : {}) }; }), usageKnown: scoped ? null : u.known };
}

/** 키 삭제 — 쓰는 서버 · 계정이 0 일 때만. 사용처를 모르면 거절. */
// 79회차 반증(재현): 저장소를 못 읽은 동안(빈 캐시) 회전 · 삭제가 '키를 찾을 수 없습니다'(404)로 답했다 — 본인 OTP 를 쓰고 틀린 조치를 안내했다. 못 읽음을 먼저 본다.
const storeUnreadable = (what) => (KS.keyStoreLoadError() ? { ok: false, code: 'registry-unreadable', status: 503, reason: KS.keyStoreUnreadableReason(undefined, what) } : null);
export function deleteKeyIfUnused(id) {
  const u0 = storeUnreadable('지우지 않았습니다'); if (u0) return u0;
  const k = KS.keyById(id);
  if (!k) return { ok: false, code: 'not-found', status: 404, reason: '키를 찾을 수 없습니다.' };
  const u = refUsage().key(k.id);
  if (u.servers == null) return { ok: false, code: 'usage-unknown', status: 503, reason: 'OS 계정 등록부를 읽지 못해 이 키를 쓰는 서버 수를 모릅니다 — 삭제하지 않았습니다.' };
  if (u.accounts == null) return { ok: false, code: 'usage-unknown', status: 503, reason: '키볼트의 구분 전체 계정을 읽지 못했거나 풀지 못한 것이 있어 이 키를 쓰는 계정 수를 모릅니다 — 삭제하지 않았습니다.' };
  if (u.servers > 0 || u.accounts > 0) return { ok: false, code: 'in-use', status: 409, reason: `이 키를 쓰는 서버 ${u.servers}대 · 공통 계정 ${u.accounts}개가 있어 지울 수 없습니다 — 회전으로 참조를 옮긴 뒤 지우세요.` };
  return KS._removeKey(k.id);
}

export function deleteAccountIfUnused(id) {
  const u0 = storeUnreadable('지우지 않았습니다'); if (u0) return u0;
  const a = KS.accountById(id);
  if (!a) return { ok: false, code: 'not-found', status: 404, reason: '공통 계정을 찾을 수 없습니다.' };
  const u = refUsage().account(a.id);
  if (u.servers == null) return { ok: false, code: 'usage-unknown', status: 503, reason: '등록부를 읽지 못해 이 계정을 쓰는 서버 수를 모릅니다 — 삭제하지 않았습니다.' };
  // v3.24: 계층 지정이 가리키는 계정은 지우지 않는다(지우면 물려받는 서버 전부가 account-missing 으로 끊긴다). 상태 파일을 못 읽으면 모름 — 지우지 않는다.
  if (a.kind === 'os') {
    const ar = assignRefs(a.id);
    if (ar == null) return { ok: false, code: 'usage-unknown', status: 503, reason: '서버 접속 상태 파일을 읽지 못해 이 계정을 가리키는 계층 지정을 모릅니다 — 삭제하지 않았습니다.' };
    if (ar.length) return { ok: false, code: 'in-use', status: 409, reason: `계층 지정 ${ar.length}곳(법인 · OS 종류)이 이 계정을 가리켜 지울 수 없습니다 — 그 지정을 먼저 바꾸세요.` };
  }
  if (u.servers > 0) return { ok: false, code: 'in-use', status: 409, reason: a.kind === 'idrac' ? `iDRAC ${u.servers}대에 이 계정 비밀번호 사본이 있어 지울 수 없습니다 — 그 항목의 계정을 바꾼 뒤 지우세요.` : `이 계정을 쓰는 서버 ${u.servers}대가 있어 지울 수 없습니다.` };
  const r = KS._removeAccount(a.id);
  // 그 계정의 이름으로 둔 ‘이 서버만의 비밀번호’ 도 함께 지운다(쓰는 서버가 없으므로 모두 잠든 줄). 계정이 먼저다 — 줄만 지우고 계정이 남으면, 다시 골랐을 때 공통 비밀번호가 그 서버로 나간다. 못 지워도 계정이 없어 쓰이지 않는다.
  if (r.ok && a.kind === 'os') { const d = dropBmSplitsOfAccount(a.id); if (!d.ok) console.warn(`[bmusage] 지운 공통 계정에 딸린 서버별 비밀번호를 등록부에서 지우지 못했습니다(${d.code})`); }
  return r;
}

/**
 * 키 회전(참조 교체). 둘 다 있어야 하고 새 키는 활성이어야 한다. 순서: 서버 참조 → 계정 기본 키 → 옛 키 퇴역
 * (중간에 멈춰도 가리키는 키는 늘 존재한다 — 옛 키는 마지막에야 퇴역).
 * @returns {{ok:true, servers:string[], accounts:number, warnings?:{code:'key-feature', features:string[], text:string}[]} | {ok:false, ...}}
 */
export function rotateKey(fromId, toId, { now = Date.now(), by = '' } = {}) {
  const u0 = storeUnreadable('회전하지 않았습니다'); if (u0) return u0;
  const from = KS.keyById(fromId); const to = KS.keyById(toId);
  if (!from || !to) return { ok: false, code: 'not-found', status: 404, reason: '옛 키 또는 새 키를 찾을 수 없습니다.' };
  if (from.id === to.id) return { ok: false, code: 'same-key', reason: '같은 키로는 회전할 수 없습니다.' };
  if (to.status !== 'active') return { ok: false, code: 'retired', reason: '새 키가 퇴역 상태입니다.' };
  const unread = KS.keyStoreLoadError();
  if (unread) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'SSH 키 저장소를 읽지 못해 회전하지 않았습니다.' };
  // v3.9.0(점검 B-4): 새 키의 폴더가 옛 키를 쓰는 서버 · 공통 계정을 덮는지 — 아니면 회전 뒤 수집이 key-folder 로 끊긴다. 쓰기 전에 거절한다.
  //   서버는 자기 키로 쓰는 곳뿐 아니라 물려받은 계정(구분 전체 계정 포함)의 키로 쓰는 곳도 본다 — 구분 전체 계정은 여러 vCenter 에 걸쳐, 한 vCenter 폴더의 새 키로 회전하면 나머지가 끊겼다(재현)
  const conflicts = placementConflicts(to, { serversUsing: (s) => t(s.keyRef) === from.id || usesKey(s, from.id), accountsUsing: (a) => a.keyRef === from.id });
  if (conflicts === null) return { ok: false, code: 'usage-unknown', status: 503, reason: 'OS 계정 등록부나 서버가 물려받는 계정을 읽지 못해 회전하지 않았습니다.' };
  if (conflicts.length) return { ok: false, code: 'folder-conflict', status: 409, reason: `새 키의 폴더 밖인 곳 ${conflicts.length}개가 옛 키를 씁니다 — 새 키의 폴더를 맞춘 뒤 회전하세요.`, conflicts: conflicts.slice(0, 50) };
  // 키볼트의 구분 전체 계정이 옛 키를 쓰면 — 옮길 수 없는 상태(저장소를 못 읽음 · 잠김 · 다른 암호화 키)를 **먼저** 본다(서버 참조만 옮기고 멈추면 그 계정은 퇴역할 키를 가리킨다)
  const kv = refUsage().key(from.id); if (kv.accounts == null) return { ok: false, code: 'usage-unknown', status: 503, reason: '키볼트의 구분 전체 계정을 읽지 못했거나 풀지 못한 것이 있어 이 키를 쓰는 계정을 모릅니다 — 회전하지 않았습니다.' };
  if (listAccts().some((a) => a.keyRef === from.id)) { const no = kvWriteIssue({ secret: true, now }); if (no) return { ...no, reason: `${no.reason} 키를 회전하지 않았습니다.` }; }
  const r1 = replaceBmServerKeyRefs(from.id, to.id);
  if (!r1.ok) return { ...r1, status: 503 };
  const r2 = KS.replaceAccountKeyRefs(from.id, to.id, { now });
  if (!r2.ok) return { ...r2, partial: { servers: r1.ids } };
  const rk = replaceAcctKeyRefs(from.id, to.id, { by, now });
  if (!rk.ok) return { ...rk, partial: { servers: r1.ids, accounts: r2.changed } };
  r2.changed = (r2.changed || 0) + rk.changed;
  const r3 = KS.markKeyRetired(from.id, { now });
  if (!r3.ok) return { ...r3, partial: { servers: r1.ids, accounts: r2.changed } };
  // 4회차 점검 D1(메인 결정): 옛 키로 되던 수집 기능이 새 키의 ‘쓸 수 있는 기능’ 에 없으면 **경고**(기능 제한은 의도일 수 있다 — 회전은 막지 않는다).
  //   연결 시험(conn-test)은 허용 기능을 보지 않아 화면이 권하는 ‘전 서버 재시험’ 이 통과한다 — 그 차이를 결과가 말한다. 판정은 placement.lostFeatures(= keyPlacementIssue).
  const lost = (r1.ids.length || r2.changed) ? lostFeatures(from, to) : [];
  const warnings = lost.length ? [{ code: 'key-feature', features: lost, text: `새 키의 ‘쓸 수 있는 기능’ 에 ${featureLabels(lost)} 이(가) 없어 그 수집은 회전 뒤 이 키로 접속하지 않습니다(연결 시험은 이 제한을 보지 않아 통과합니다) — 의도한 제한이 아니면 설정 › 보안 › 서버 접속(SSH · Windows) › 키 폴더에서 새 키의 기능을 넓히세요.` }] : [];
  return { ok: true, servers: r1.ids, accounts: r2.changed || 0, ...(warnings.length ? { warnings } : {}) };
}

/**
 * 키 `key`(폴더)가 지금 쓰는 곳을 덮는가 — 덮지 못하는 서버 · 공통 계정 목록. 등록부를 못 읽거나 이 키를 쓰는 서버인지 모르는 서버(serversUsing 이 null)가 있으면 null(모름).
 * 판정은 keyPlacementIssue 하나(기능은 보지 않는다 — 폴더만). 서버별 폴더 키는 공통 계정의 기본 키가 될 수 없다.
 */
export function placementConflicts(key, { serversUsing = () => false, accountsUsing = () => false } = {}) {
  let servers;
  try { if (registryLoadError()) return null; servers = listBmServersRaw(); } catch { return null; }
  const probe = { folderCorp: key.folderCorp || '', folderServer: key.folderServer || '', features: null };
  const out = [];
  for (const s of servers) {
    const on = serversUsing(s); if (on === null) return null;
    if (on && keyPlacementIssue(probe, s, 'conn-test')) out.push({ kind: 'server', name: s.name || s.host, corp: t(s.vcenterId) });
  }
  for (const a of KS.listAccountsRaw()) {
    if (a.kind !== 'os' || !accountsUsing(a)) continue;
    if (probe.folderServer) out.push({ kind: 'account', name: a.name, corp: a.corp, why: 'server-folder' });
    else if (probe.folderCorp && a.corp !== probe.folderCorp) out.push({ kind: 'account', name: a.name, corp: a.corp, why: 'other-corp' });
  }
  // 구분 전체 계정은 법인(묶음 여럿) 단위다 — 폴더의 vCenter 가 그 법인의 것이면 받는다(같은 법인의 다른 vCenter 서버에는 key-folder 로 쓰이지 않는다 — 저장 화면이 대수로 말한다).
  for (const a of listAccts()) {
    if (a.bad || !accountsUsing({ ...a, kind: 'os' })) continue;
    const name = kindByKey(a.kind)?.name || a.kind;
    if (probe.folderServer) out.push({ kind: 'account', name, corp: a.corp, why: 'server-folder' });
    else if (probe.folderCorp && datacenterOfVcenter(probe.folderCorp) !== a.corp) out.push({ kind: 'account', name, corp: a.corp, why: 'other-corp' });
  }
  return out;
}

/**
 * 6회차 점검 A2: 공통 계정 저장(법인 · 기본 키 · 종류)이 **그 계정을 쓰는 서버(credRef)** 를 끊는가 — 쓰기 전 판정(라우트가 본인 OTP 앞에서 · 저장 직전에 한 번 더).
 *   예전에는 키 폴더 = 새 계정 법인이면 저장됐고(B-4), 그 계정을 쓰는 옛 법인 서버는 다음 주기부터 key-folder 로 접속하지 않았다
 *   (비밀번호만 쓰는 계정이면 옛 법인 서버가 다른 법인 계정 비밀번호로 접속했다 — 온보딩 분석은 cred-other-corp 로 거부하는 조합).
 *   서버마다(서버 키가 있거나 비밀번호 고정이면 계정 키를 쓰지 않는다 — resolveOsAuth 순서):
 *     ① 효력 키 폴더 — placement.keyWriteIssue(= keyPlacementIssue) 로 저장 전 · 뒤를 보고 **새로 어긋나는** 서버만 센다(이미 어긋나 있던 서버는 이 쓰기가 만든 문제가 아니다).
 *     ② 계정 법인 ↔ 서버 법인 — placement.accountCorpOk(온보딩 분석 cred-other-corp 와 같은 함수) · 같은 규칙으로 새로 어긋나는 서버만.
 *     ③ 종류 — OS 계정을 iDRAC 계정으로 바꾸면 쓰는 서버 전부가 account-kind 로 접속하지 않는다.
 *   등록부를 못 읽으면 모름 — 503(저장하지 않는다). 거부 문구에는 서버 · 키 이름을 싣지 않고 대수만.
 * @param {object|null} before  저장 전 계정 원본(새 계정이면 null — 쓰는 서버가 없다)
 * @param {{kind:string, corp:string, keyRef:string}} after  저장 뒤 모양(keyStore.saveAccount dryRun 의 next)
 * @returns {null | {ok:false, code:string, status:number, reason:string, servers?:object}}
 */
/**
 * v3.24 반증 F7: 옛 7b 계정 화면(POST /tools/bm-usage/accounts)으로 **계층 지정에 쓰이는 계정**의 비밀번호를 바꾸면 ‘한 대 먼저 확인’ 없이 판이 바뀌고
 *   계정 단위 정지도 풀린다(판에 걸린 정지) — 그런 계정의 새 비밀번호는 새 화면(설정 › 보안 › 서버 접속 › 공통 계정 — saveAccountChecked)에서만 받는다.
 *   상태 파일을 못 읽으면 모름 = 거절. 비밀번호를 바꾸지 않는 저장(이름 · 키 등)은 예전 그대로.
 */
export function legacyAccountWriteIssue(before, input = {}) {
  if (!before) return null;
  const pw = typeof input.password === 'string' && input.password !== '' && input.password !== '********';
  if (!pw) return null;
  const refs = assignRefs(before.id);
  if (refs === null) return { ok: false, code: 'usage-unknown', status: 503, reason: '서버 접속 상태 파일을 읽지 못해 이 계정이 계층 지정에 쓰이는지 모릅니다 — 비밀번호를 바꾸지 않았습니다.' };
  if (refs.length) return { ok: false, code: 'use-server-access', status: 409, reason: '이 공통 계정은 계층 지정(법인 › OS 종류)에 쓰이고 있습니다 — 새 비밀번호는 설정 › 보안 › 서버 접속 › 공통 계정에서 저장하세요(그 계정을 쓰는 서버 한 대로 먼저 확인합니다).' };
  return null;
}

export function accountUseIssue(before, after = {}) {
  if (!before || !before.id) return null;
  // v3.24: 계층 지정이 이 계정을 가리키면 — 종류 · OS 계열 · 법인을 바꿔 지정이 어긋나게 하지 않는다(물려받는 서버가 한꺼번에 끊기거나 다른 OS 로 비밀번호가 간다).
  if (before.kind === 'os') {
    const ar = assignRefs(before.id);
    if (ar == null) return { ok: false, code: 'usage-unknown', status: 503, reason: '서버 접속 상태 파일을 읽지 못해 이 계정을 가리키는 계층 지정을 모릅니다 — 저장하지 않았습니다.' };
    const fam = after.os === 'windows' ? 'windows' : 'linux';
    const bad = ar.filter((x) => after.kind !== 'os' || ((x.level === 'linux' || x.level === 'windows') && x.level !== fam)
      || (x.level === 'all' && KS.accountFamily(before) !== fam) || !accountCorpOk(after.corp, x.corp));
    if (bad.length) return { ok: false, code: 'assign-conflict', status: 409, reason: `계층 지정 ${bad.length}곳이 이 계정을 가리키는데 이 저장으로 종류 · OS · 법인이 어긋납니다 — 그 지정을 먼저 바꾸세요.` };
  }
  let servers;
  try { if (registryLoadError()) throw new Error('unread'); servers = listBmServersRaw(); }
  catch { return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못해 이 계정을 쓰는 서버를 모릅니다 — 저장하지 않았습니다.' }; }
  const using = servers.filter((s) => t(s.credRef) === before.id);
  if (!using.length) return null;
  const keyOf = (acc) => (acc && acc.kind === 'os' && t(acc.keyRef) ? keyShape(KS.keyById(acc.keyRef)) : null);
  const kBefore = keyOf(before); const kAfter = keyOf(after);
  const n = { kind: 0, keyFolder: 0, otherCorp: 0 };
  let osBad = 0;
  for (const s of using) {
    if (before.kind === 'os' && after.kind !== 'os') { n.kind += 1; continue; }
    const server = { vcenterId: t(s.vcenterId), name: t(s.name) };
    if (!accountCorpOk(after.corp, server.vcenterId) && accountCorpOk(before.corp, server.vcenterId)) n.otherCorp += 1;
    // 점검 1회차 T5: 계정 OS 를 바꾸면 OS 를 정한 서버가 어긋난다(resolveOsAuth 가 account-os 로 막아 한꺼번에 끊긴다) — 지정과 같이 저장 전에 거절.
    if (before.kind === 'os' && (s.os === 'linux' || s.os === 'windows') && KS.accountFamily(before) === s.os && KS.accountFamily({ ...before, ...after }) !== s.os) osBad += 1;
    if (t(s.keyRef) || s.osAuth === 'password') continue;   // 계정 키를 쓰지 않는 서버
    if (keyWriteIssue(kAfter, server).folder && !keyWriteIssue(kBefore, server).folder) n.keyFolder += 1;
  }
  const parts = [];
  if (n.kind) parts.push(`${n.kind}대가 OS 계정이 아니게 되어 접속하지 못합니다`);
  if (n.keyFolder) parts.push(`${n.keyFolder}대가 바꾼 기본 키의 폴더(법인 · 서버) 밖이 됩니다`);
  if (n.otherCorp) parts.push(`${n.otherCorp}대가 다른 법인의 계정을 쓰게 됩니다`);
  if (osBad) parts.push(`${osBad}대가 계정과 OS 가 달라져 접속하지 못합니다`);
  if (!parts.length) return null;
  const code = n.kind ? 'account-kind' : (n.keyFolder ? 'key-folder' : n.otherCorp ? 'cred-other-corp' : 'account-os');
  return { ok: false, code, status: 409, reason: `이 계정을 쓰는 서버 중 ${parts.join(' · ')} — 저장하지 않았습니다. 그 서버들의 계정을 먼저 바꾸거나(서버 등록 · SSH 공용 접속) 같은 법인의 새 계정을 만드세요.`, servers: osBad ? { ...n, os: osBad } : n };
}

/** 접속 자격 해석 오류 문구(화면 · 수집 오류 · 연결 시험 공용). */
export const AUTH_ERROR = Object.freeze({
  'key-missing': 'SSH 키 참조가 가리키는 키가 키 저장소에 없습니다(삭제됨) — 서버 설정에서 키를 다시 고르세요.',
  'edge-no-key': 'SSH 키 · 공통 계정 인증 서버는 엣지 위임 잡으로 보내지 않습니다(키는 법인 밖으로 나가지 않음) — 이 서버를 그 엣지 포탈에 등록하세요.',
  'key-unreadable': 'SSH 키를 열지 못했습니다(암호화 키가 바뀌었을 수 있음) — 원래 암호화 키를 되돌리고 재시작하세요. 키를 정말 잃어 SECRETS_KEY_LOST=true 로 재시작한 포탈이면 SSH 키를 새로 등록하세요.',
  'key-retired': '회전으로 퇴역한 SSH 키를 가리킵니다 — 퇴역 키로는 접속하지 않습니다. 서버 설정에서 새 키를 고르세요.',
  'key-parse': 'SSH 키를 풀지 못했습니다(passphrase 불일치 또는 형식) — 키를 다시 등록하세요.',
  'account-missing': '공통 계정 참조가 가리키는 계정이 없습니다(삭제됨) — 서버 설정에서 계정을 다시 고르세요.',
  'account-kind': '공통 계정 참조가 OS 계정이 아닙니다.',
  'store-unreadable': 'SSH 키 저장소(ssh-keys.json)를 읽지 못해 키로 접속하지 않았습니다.',
  // v3.9.0 SSH 공용 접속(설계 docs/design/ssh-access §8 · §9)
  'account-tampered': '공통 계정(계정명 · 법인 · 기본 키 · 비밀번호)이 포탈 밖에서 바뀌었습니다 — 이 계정으로는 접속하지 않습니다. 설정 › 보안 › 서버 접속(SSH · Windows) › 키 보안을 확인하세요.',
  'key-tampered': 'SSH 키 원문의 지문이 등록 때와 다릅니다(바꿔치기 의심) — 이 키로는 접속하지 않습니다. 설정 › 보안 › 서버 접속(SSH · Windows) › 키 보안을 확인하고 키를 새로 등록하세요.',
  'key-folder': 'SSH 키가 다른 법인 · 다른 서버의 폴더에 있어 이 서버에는 쓰지 않습니다 — 설정 › 보안 › 서버 접속(SSH · Windows)에서 이 서버의 폴더에 있는 키를 고르세요.',
  'key-feature': '이 SSH 키는 이 기능에 허용되지 않았습니다 — 설정 › 보안 › 서버 접속(SSH · Windows) › 키 폴더에서 키의 ‘쓸 수 있는 기능’ 을 확인하세요.',
  'corp-stopped': '이 법인의 SSH 키 사용이 중지됐습니다(긴급 조치) — 설정 › 보안 › 서버 접속(SSH · Windows)에서 재개하기 전에는 키로 접속하지 않습니다.',
  'state-unreadable': 'SSH 공용 접속 상태 파일(ssh-access-state.json)을 읽지 못해 키로 접속하지 않았습니다 — 사용 중지 기록을 모르는 채 키를 쓰지 않습니다.',
  // v3.24 서버 접속(설계 docs/design/server-access) — 공통 계정 · 계층 지정
  'account-state-unreadable': '서버 접속 상태 파일(ssh-access-state.json)을 읽지 못해 공통 계정으로 접속하지 않았습니다 — 계층 지정 · 정지 기록을 모르는 채 저장된 비밀번호를 보내지 않습니다.',
  'winrm-needs-password': 'WinRM 으로 붙는 Windows 단계 계정에 비밀번호가 없습니다(WinRM 은 비밀번호 로그인만 — 키로는 붙지 않습니다) — 설정 › 보안 › 서버 접속 › 공통 계정에서 비밀번호를 넣으세요.',
  'account-stopped': '이 공통 계정은 로그인 거부(또는 비밀번호를 보낸 뒤 판정 시한이 연달음)로 정지됐습니다(계정 잠금 방지 — 이 계정을 쓰는 서버 전부) — 설정 › 보안 › 서버 접속(키볼트의 구분 전체 계정이면 설정 › 보안 › 키볼트)에서 사유를 보고 비밀번호를 고치거나 ‘한 대로 다시 확인’ 을 하세요.',
  // 한 서버의 거부 — 최근에 통한 다른 서버로 확인해, 통하면 그 서버만 멈춘다(sshaccess/accountTrust.js)
  'account-refused-here': '이 서버가 공통 계정의 로그인을 거부해 이 서버에만 보내지 않습니다(계정 잠금 방지) — 이 서버의 비밀번호가 공통 계정과 다르면 서버에 따로 넣으세요. 서버 쪽을 고쳤다면 설정 › 보안 › 서버 접속(키볼트의 구분 전체 계정이면 설정 › 보안 › 키볼트)의 ‘한 대로 다시 확인’ 에서 이 서버를 고르세요.',
  // 2회차 M1 · B1(계정 탐침 문 — 비밀번호를 보내지 않았다 · 다음 주기에 다시 본다)
  'account-probe-unreached': '같은 공통 계정을 쓰는 서버가 연달아 접속되지 않아(망이 끊겼거나 비밀번호 로그인을 받지 않는 서버들로 추정) 이번에는 이 서버에 붙지 않았습니다 — 비밀번호를 보내지 않았습니다. 2분 뒤(주기 수집은 다음 주기에) 다시 봅니다.',
  'account-login-unknown': '이 서버에 보낸 로그인이 시한 안에 판정되지 않아(거부였을 수 있음 — 계정 잠금 방지) 이 서버는 잠시(최대 30분) 쉽니다. 같은 공통 계정에서 성공 없이 3번이면 계정을 멈춥니다.',
  // 점검 3회차 R3S-2(서버 단독 비밀번호 일괄 문 — sshaccess/credGate.js · 두 폴러가 주기마다 하나): 비밀번호를 보내지 않았다 · 서버별 인증 정지를 걸지 않는다
  'same-cred-rejected': SAME_CRED_TEXT['same-cred-rejected'],
  'same-cred-unreached': SAME_CRED_TEXT['same-cred-unreached'],
  'account-corp-stopped': '이 법인의 저장 계정 · 키 사용이 중지됐습니다(긴급 조치) — 설정 › 보안 › 서버 접속에서 재개하기 전에는 공통 계정으로 접속하지 않습니다.',
  'account-moved': '이 서버의 접속 계정이나 비밀번호가 그 사이 바뀌어(이 서버만의 비밀번호로 나눔 · 다른 계정 · 공통 비밀번호를 새로 넣음) 이번에는 접속하지 않았습니다 — 다음 수집부터 지금 것으로 붙습니다.',
  // 공통 계정의 이름에 이 서버만의 비밀번호를 쓰는 서버(등록부 splits) — 값이 없으면 공통 비밀번호로 넘어가지 않는다(그 서버의 비밀번호가 아니라 거부되고, 거부가 그 계정을 쓰는 서버 전부를 멈춘다)
  'split-missing': '이 서버만의 비밀번호가 없습니다(서버 주소가 바뀌어 지웠습니다) — 붙지 않습니다. 이 서버의 비밀번호를 다시 넣거나 설정 › 보안 › 서버 접속에서 공통 비밀번호로 되돌리세요.',
  'account-feature': '이 공통 계정은 이 기능에 허용되지 않았습니다 — 설정 › 보안 › 서버 접속(키볼트의 구분 전체 계정이면 설정 › 보안 › 키볼트)에서 계정의 ‘쓸 수 있는 기능’ 을 확인하세요.',
  'account-os': '공통 계정의 OS(Linux · Windows)가 서버의 OS 와 다릅니다 — 다른 OS 의 비밀번호를 보내지 않습니다. 서버의 OS 종류나 계정을 확인하세요.',
  'account-other-corp': '다른 법인의 공통 계정입니다 — 계층 지정으로는 다른 법인 계정을 물려받지 않습니다.',
  // v3.31(점검 1회차 T3 — 재현): 승인됐지만 물려받을 계정이 없는 서버 · 비밀이 없는 계정 — 빈 비밀번호(root)로 붙지 않는다
  'not-configured': '이 서버에 정한 계정이 없습니다(따로 정함 · 물려받기 승인 모두 없음 — 주소 · OS · 법인이 바뀌어 승인이 풀렸을 수 있음) — 붙지 않습니다. 설정 › 보안 › 서버 접속에서 정하세요.',
  // 점검(화면 갈래 재현): 걸린 계정이 있는데 승인만 없는 서버를 ‘계정 없음 — 키볼트에서 넣기’ 라고 했다. 할 일이 다르다(넣기가 아니라 승인)
  'inherit-pending': '이 서버에 걸린 계정을 아직 승인하지 않았습니다(또는 승인한 뒤 주소 · OS · 법인 · 구분이 바뀜) — 붙지 않습니다. 설정 › 보안 › 서버 접속(키볼트의 구분 전체 계정이면 설정 › 보안 › 키볼트)에서 승인하세요.',
  'no-account': '물려받기를 승인한 서버인데 그 법인 · OS 종류 단계에 지정된 공통 계정이 없습니다 — 붙지 않습니다. 설정 › 보안 › 서버 접속에서 지정하세요.',
  // 키볼트 단계 1(설계 docs/design/key-vault §4 ‘바꾸지 않는 규칙’): 못 읽은 값은 ‘없음’ 이 아니다 — 옛 칸 · 위 단계 계정으로 넘어가지 않고 붙지 않는다
  'vault-unreadable': '키볼트 저장소를 읽지 못해 이 서버의 비밀번호를 모릅니다 — 붙지 않습니다(다른 계정으로 넘어가지 않음). 설정 › 보안 › 키볼트에서 상태를 확인하세요.',
  'vault-value-lost': '이 서버의 저장된 비밀번호를 풀지 못했습니다(암호화 키가 바뀌었을 수 있음) — 붙지 않습니다. 원래 암호화 키를 되돌리고 재시작하거나 비밀번호를 다시 넣으세요. 키가 통째로 바뀐 포탈은 새 비밀번호를 받지 않습니다(설정 › 보안 › 키볼트의 안내를 따르세요).',
  // 키볼트 단계 2(설계 §11) — 사용자 구분 · 구분 전체 계정 · 전용 계정을 쓰는 기능
  'own-feature': '이 서버의 전용 계정은 이 기능에 쓰지 않도록 정했고, 이 기능이 물려받을 계정이 없습니다(또는 승인 전) — 붙지 않습니다. 설정 › 보안 › 키볼트에서 이 대상을 확인하세요.',
  'kind-missing': '이 서버에 정한 구분이 키볼트에 없습니다 — 다른 계정으로 넘어가지 않고 붙지 않습니다. 설정 › 보안 › 키볼트에서 구분을 다시 고르세요.',
  'kind-off': '이 서버는 사용자 구분의 계정을 쓰도록 정했는데 키볼트가 꺼져 있습니다(자격증명 저장 방식이 평문) — 붙지 않습니다. 저장 방식을 암호화로 바꾸거나 구분을 기본으로 되돌리세요.',
  'kind-mismatch': '이 서버의 구분이 서버의 OS 종류와 맞지 않습니다 — 다른 OS 의 계정을 보내지 않습니다. 설정 › 보안 › 키볼트에서 구분을 다시 고르세요.',
  'kind-feature': '이 구분의 계정은 이 기능에 쓰지 않도록 정했습니다 — 설정 › 보안 › 키볼트 › 구분 관리에서 ‘쓸 수 있는 기능’ 을 확인하세요.',
  'kind-auth': '이 구분이 받지 않는 인증 방식의 계정입니다 — 붙지 않습니다. 설정 › 보안 › 키볼트에서 계정이나 구분의 인증 방식을 고치세요.',
  'kind-unapproved': '이 서버에 걸린 구분 전체 계정을 아직 승인하지 않았습니다(또는 승인한 뒤 법인이 바뀜) — 붙지 않습니다. 설정 › 보안 › 키볼트에서 승인하세요.',
  'dc-unreadable': '법인 목록(datacenters.json)을 읽지 못해 이 서버에 걸린 구분 전체 계정을 정하지 못했습니다 — 붙지 않습니다.',
  'kv-unreadable': '키볼트 저장소를 읽지 못해 이 서버가 물려받는 계정을 모릅니다 — 붙지 않습니다(다른 계정으로 넘어가지 않음). 설정 › 보안 › 키볼트에서 상태를 확인하세요.',
  'kv-account-lost': '이 서버가 물려받는 구분 전체 계정을 풀지 못했습니다(암호화 키가 바뀌었을 수 있음) — 붙지 않습니다. 원래 암호화 키를 되돌리거나 그 계정을 다시 저장하세요(설정 › 보안 › 키볼트).',
  'account-no-secret': '공통 계정에 키 · 비밀번호가 없습니다 — 붙지 않습니다. 설정 › 보안 › 서버 접속에서 계정의 비밀번호나 키를 정하세요.',
  // 키볼트 단계 1 점검(재현): 공통 계정의 비밀번호만 못 풀면 **이 서버의** 비밀번호가 공통 계정 이름으로 나갔다(틀린 로그인 — 계정 잠금)
  'account-secret-lost': '공통 계정에 저장된 비밀번호를 풀지 못했습니다(암호화 키가 바뀌었을 수 있음) — 붙지 않습니다(이 서버의 비밀번호를 그 계정 이름으로 보내지 않음). 원래 암호화 키를 되돌리고 재시작하세요. 키를 정말 잃어 SECRETS_KEY_LOST=true 로 재시작한 포탈이면 설정 › 보안 › 서버 접속에서 그 계정의 비밀번호를 다시 넣으세요.',
});

/**
 * v3.24 — 서버의 **효력 공통 계정**이 어디서 오는가(판정 하나 — resolveOsAuth · 서버 접속 화면 · 법인 사용 중지가 같은 함수).
 *  · own — 서버에 자기 자격(공통 계정 credRef · 키 keyRef · 비밀번호)이 있다(‘따로 정함’ — 계층 지정을 보지 않는다). accountId 는 credRef(있으면).
 *  · os / corp — 승인된 서버가 법인 › OS 종류(os) 또는 법인(corp) 지정을 물려받는다. OS 미지정 서버는 OS 종류 단계를 건너뛴다.
 *    법인 단계 계정은 OS 계열이 같은 서버에만 닿는다(예전 계정 · 미지정 서버는 Linux 로 본다 — Windows 계정을 Linux 서버로 보내지 않게).
 *  · kind / base — 키볼트의 **구분 전체 계정**(법인 × 구분 하나). 고르는 순서(사용자 결정 2026-12-22 — 설계 §8 재컨펌 ①): 대상 전용 → 사용자 구분(kind) → 묶음(os · corp) → 기본 구분(base) → 없음.
 *    승인할 때의 법인(inherit.dc)이 지금과 같아야 효력이 있다(vCenter 를 다른 법인으로 옮기면 그 법인의 계정이 저절로 가지 않게). 사용자 구분의 계정이 있으면 승인 전이라도 묶음으로 내려가지 않는다.
 *    구분을 정했는데 그 구분을 모르거나(없음 · 못 읽음 · 꺼짐) OS 가 다르면 issue — 다음 단계로 넘어가지 않는다. 승인한 뒤 법인이 바뀐(없어진 것 포함) 사용자 구분의 서버도 묶음으로 내려가지 않는다.
 *    법인은 datacenterOfServer 하나 — vCenter 를 정하지 않은 서버도 등록의 ‘법인’ 칸이 있으면 구분 전체 계정이 걸린다.
 *  · none — 없음. pending = 지정은 있는데 승인이 없거나 승인 뒤 주소 · 포트 · OS 가 바뀜(물려받지 않는다). mismatch = 법인 단계 계정의 OS 계열이 다르다.
 *  · 상태 파일을 못 읽으면 unreadable(승인된 서버만 — 호출부가 접속을 멈춘다).
 * @param {{feature?:string, shared?:boolean, sim?:{assign?:{corp:string, levels:object}, acct?:{corp:string, kind:string, value:object|null}}|null}} [o] feature — 전용 계정을 나눠 쓰는 서버에서 어느 기능으로 붙는가(없으면 전용 계정) ·
 *   sim — ‘이렇게 바꾸면 무엇을 쓰는가’ 를 물을 때 그 칸(묶음 지정 · 구분 전체 계정 하나)만 바꿔 끼운다(저장 전 확인 · 영향 미리보기가 같은 판정을 쓴다 — 시뮬레이션을 따로 짜지 않는다)
 * @returns {{source:'own'|'kind'|'os'|'corp'|'base'|'none', accountId?:string, level?:string, auth?:string, pending?:boolean, mismatch?:boolean, unreadable?:boolean, issue?:string, kind?:object}}
 */
export function effectiveAccountOf(server0 = {}, { feature = '', shared = false, sim = null } = {}) {
  const server = serverForFeature(server0, feature, { shared });
  if (t(server.credRef)) return { source: 'own', accountId: t(server.credRef) };
  if (hasOwnCred(server)) return { source: 'own' };
  const corp = t(server.vcenterId);   // 묶음(vCenter) — 비어 있으면 묶음 단계가 없다
  if (t(server.agent)) return { source: 'none' };
  const active = inheritActive(server);
  const fam = server.os === 'windows' ? 'windows' : 'linux';
  const none = (issue) => ({ source: 'none', issue });
  const assigned = (level) => (!corp ? null : sim?.assign && sim.assign.corp === corp ? sim.assign.levels[level] || null : assignFor(corp, level));
  if (t(server.kind)) {
    const k = kindByKey(server.kind);
    if (!k) return none(kvState().mode === 'off' ? 'kind-off' : 'kind-missing');
    if (k.unreadable) return none('kv-unreadable');
    if (k.family !== 'bm' || k.os !== fam) return none('kind-mismatch');
    const hitK = kindAccount(server, 'kind', k, sim); if (hitK) return hitK;
    // 승인한 법인의 구분 계정을 쓰던 서버 — 법인에서 빠지거나 옮겨지면 구분 계정이 ‘없어져’ 묶음의 다른 비밀번호가 나갔다(재현)
    if (active && t(server.inherit.dc) && server.inherit.dc !== datacenterOfServer(server) && !datacentersLoadError()) return { source: 'none', pending: true, issue: 'kind-unapproved' };
  }
  let hit = null;
  if (server.os === 'linux' || server.os === 'windows') {
    const x = assigned(server.os);
    if (x?.unreadable) return active ? { source: 'none', unreadable: true } : { source: 'none' };
    if (x) hit = { ...x, level: server.os };
  }
  let mismatch = false;
  if (!hit) {
    const x = assigned('all');
    if (x?.unreadable) return active ? { source: 'none', unreadable: true } : { source: 'none' };
    if (x) {
      const a = KS.accountById(x.account);
      if (a && a.kind === 'os' && KS.accountFamily(a) !== fam) mismatch = true;
      else hit = { ...x, level: 'all' };
    }
  }
  if (!hit) {
    const b = kindAccount(server, 'base', kindByKey(bmKindOf(server)), sim); if (b) return b;
    return { source: 'none', ...(mismatch ? { mismatch: true } : {}) };
  }
  if (!active) return { source: 'none', pending: true, level: hit.level, accountId: hit.account };
  // v3.25(3단계): Windows 단계 지정은 접속 방식(WinRM HTTPS)과 포트를 함께 가질 수 있다(설계 D11 — OS 종류 단계에). 없으면 SSH.
  const via = hit.level === 'windows' && hit.via === 'winrm' ? { via: 'winrm', port: Number.isInteger(hit.port) ? hit.port : null } : {};
  return { source: hit.level === 'all' ? 'corp' : 'os', level: hit.level, accountId: hit.account, auth: hit.auth || '', ...via };
}
/**
 * 이 서버가 그 공통 계정의 이름에 쓰는 **이 서버만의 비밀번호**(등록부 splits 의 줄) — 없으면 null. 그 계정으로 붙을 때만이다(다른 계정을 고른 동안에는 잠들어 있다).
 *   줄을 둔 주소 · 포트와 다르면 값이 없는 줄로 준다(비밀번호를 새 주소로 보내지 않게 — 등록부가 저장할 때도 지우지만, 주소를 바꿔 끼운 사본을 해석하는 호출부가 있다).
 */
export function splitOfAccount(server = {}, accountId = '') {
  const p = server?.split; if (!p || !accountId || t(p.acct) !== t(accountId)) return null;
  return p.addr === addrKey(server.host, server.port, '') ? p : { ...p, password: '', issue: '', gone: 'moved' };
}
/**
 * 이 서버에 **다른 공통 계정**의 것으로 둔 이 서버만의 비밀번호가 있고, 로그인 이름이 이 계정과 같은가 — 이 계정으로 옮기면 그 비밀번호는 잠들고(위) 이 계정의 공통 비밀번호가 같은 이름으로 나간다.
 *   일괄 변경이 서버마다 다르게 바꾼 비밀번호면 거부된다(값을 잃은 줄 — 주소가 바뀜 · 못 읽음 — 도 그 서버의 비밀번호가 이 계정의 것이 아니라는 표지는 그대로다). **저장하기 전에 말하는 데만** 쓴다 — 다른 계정의 줄로 붙는 판정에 쓰지 말 것(서버의 비밀번호를 새 계정의 것으로 맞춘 뒤 옮기는 정상 길이 막힌다).
 */
export function splitOfOther(server = {}, acc = null) {
  const p = server?.split; if (!p || !acc?.id || t(p.acct) === t(acc.id)) return false;
  return !!t(p.login) && t(p.login).toLowerCase() === KS.loginNameOf(acc).toLowerCase();
}
/**
 * 지금 등록부에서 이 서버가 **그 공통 비밀번호로 붙지 않는가**(다른 계정을 골랐거나, 이 서버만의 비밀번호가 생겼다) — 해석해 둔 자격(`credAccountId`)을 들고 있던 접속이 보내기 직전 · 거부를 본 직후에 묻는다.
 *   일괄 비밀번호 변경이 이 서버를 나눈 뒤 비밀번호를 바꾸면, 그 전에 해석한 공통 비밀번호는 거부된다 — 그 거부로 공통 계정을 멈추면 같은 계정을 쓰는 나머지 서버의 수집이 모두 선다.
 *   그 계정의 **키로** 붙는 접속(keyFingerprint)은 비밀번호가 나뉘어도 그대로다. 전용 계정을 일부 기능에만 쓰는 서버는 그 접속이 물려받은 쪽(`credShared` · `credSource`)이었는지에 맞춰 같은 쪽을 본다 — 전용 쪽을 보면 물려받은 계정의 접속이 늘 ‘바뀜’ 이 된다.
 *   어느 쪽이었는지 모르고 계정만 아는 호출부(accountTrust 의 근거 · ‘한 대로 다시 확인’)는 anySide — 두 쪽 모두 떠났을 때만 떠난 것이다.
 *   모르면(등록부를 못 읽음 · 등록 항목이 아님 · 지워짐) false — 예전 그대로 보내고 센다.
 */
export function leftAccount(srv = {}) {
  const id = t(srv?.id); const acc = t(srv?.credAccountId); if (!id || !acc || registryLoadError()) return false;
  const raw = bmServerRawOf(id); if (!raw) return false;
  if (!srv.keyFingerprint && !srv.privateKey && splitOfAccount(raw, acc)) return true;
  // 계정이 없어졌으면(지정 · 계정을 지움 · 승인이 풀림) 떠난 것이다 — 못 읽은 것만 모른다. anySide 는 없어짐을 떠남으로 치지 않는다: 확인하러 간 로그인의 답을 버리면 다른 서버에 한 번 더 묻는다.
  const left = ({ ef, unread }) => !unread && (ef.source === 'none' ? srv.anySide !== true : t(ef.accountId) !== acc);
  const sides = accountSides(raw); if (srv.anySide === true) return sides.every(left);
  const shared = srv.credShared === true || isInherited(srv.credSource);   // 해석할 때는 물려받기만 하던 서버(credShared 없음)에 그 사이 ‘일부 기능에만’ 전용 계정이 붙었다 — 여전히 물려받은 쪽이다
  return left(sides.find((x) => x.shared === shared) || sides[0]);
}
/** 법인 × 구분의 계정 — 없으면 null(다음 단계로). 물려받는 조건: 승인이 살아 있고 승인할 때의 법인이 지금과 같다. */
function kindAccount(server, source, k, sim = null) {
  const dc = datacenterOfServer(server);
  if (!dc) return datacentersLoadError() && kvState().accounts ? { source: 'none', issue: 'dc-unreadable' } : null;   // 어느 법인에도 들지 않은 서버 — 구분 전체 계정이 걸리지 않는다
  const a = sim?.acct && sim.acct.corp === dc && sim.acct.kind === k.key ? sim.acct.value : acctFor(dc, k.key);
  if (!a) return null;
  if (a.unreadable) return { source: 'none', issue: 'kv-unreadable' };
  const at = { level: source, accountId: a.id, kind: k };
  if (!inheritActive(server) || server.inherit.dc !== dc) return { source: 'none', pending: true, ...at, ...(inheritActive(server) ? { issue: 'kind-unapproved' } : {}) };
  return { source, ...at, auth: '', ...(k.os === 'windows' && a.via === 'winrm' ? { via: 'winrm', port: Number.isInteger(a.port) ? a.port : null } : {}) };
}
export { isInherited };
/** 이 서버가 자격을 쓰는 쪽들(shared 의 값) — 전용 계정을 일부 기능에만 쓰는 서버는 전용 · 물려받은 두 쪽이다. 어느 쪽인지 모르고 계정만 아는 호출부가 둘 다 본다. */
export const authSides = (server) => (isSplitOwn(server) ? [false, true] : [false]);
const UNREAD_ISSUES = new Set(['dc-unreadable', 'kv-unreadable']);
/** 읽지 못해 어느 계정인지 모르는가(effectiveAccountOf 의 결과) — ‘계정이 없음’ 이 아니다. 상태 파일은 unreadable, 법인 목록 · 키볼트 저장소는 issue 로 온다. */
export const isUnread = (ef) => ef?.unreadable === true || UNREAD_ISSUES.has(ef?.issue);
/**
 * 쪽마다 지금 쓰는 계정 — ‘이 계정을 쓰는가 · 몇 대인가 · 막혔는가’ 는 모두 이것으로 묻는다. 기능도 shared 도 없이 effectiveAccountOf 를 부르면 전용 쪽만 보여, 물려받은 계정을 쓰는 서버가 빠진다(재현 여섯 곳 · 소스 스윕 keyvaultSides.test.js).
 * @returns {{shared:boolean, ef:object, unread:boolean}[]} unread — 물려받기로 한 서버인데 어느 계정인지 모른다(없는 것으로 치지 않는다)
 */
export const accountSides = (server) => authSides(server).map((shared) => { const ef = effectiveAccountOf(server, { shared }); return { shared, ef, unread: isUnread(ef) && inheritActive(server) }; });
/**
 * 그 판정(ef)대로 붙을 때 비밀번호로 고정돼 있는가 — 'password' | ''. 확인 로그인이 키와 비밀번호 가운데 무엇을 보낼지, 그 서버로 확인해도 되는지를 모두 이것으로 정한다.
 *   서버의 ‘비밀번호 고정’(osAuth)은 자기 계정의 것이라 자기 계정이 있는 서버의 물려받은 쪽에는 듣지 않는다 — 그대로 보던 판은 키로 붙는 서버의 다시 확인이 공통 비밀번호를 보내 계정을 멈췄다(재현). 자기 계정 없이 표지만 남은 서버는 접속(resolveOsAuth)도 비밀번호로 한다.
 */
export const authOf = (server, ef) => ef?.auth || (server?.osAuth === 'password' && !(isInherited(ef?.source) && hasOwnCred(server)) ? 'password' : '');
/** 서버가 그 쪽(accountSides 의 하나)에서 쓰는 SSH 키의 id — 비밀번호로 고정했거나 키가 없으면 ''. accOf: 계정 찾기(화면은 한 번 읽은 목록을 준다). */
export function keyOfSide(server, { shared, ef }, accOf = KS.accountById) {
  if (authOf(server, ef) === 'password') return '';
  if (!shared && t(server.keyRef)) return t(server.keyRef);
  const acc = ef.accountId && (ef.source === 'own' || isInherited(ef.source)) ? accOf(ef.accountId) : null; return acc?.kind === 'os' ? t(acc.keyRef) : '';
}
/** 이 서버가 그 키를 쓰는가(어느 쪽으로든) — true · false · null(물려받은 계정을 읽지 못해 모른다). 폴더 옮기기 · 회전 · ‘쓰는 서버 N대’ 가 함께 쓴다. */
export function usesKey(server, keyId, accOf = KS.accountById) {
  const sides = accountSides(server); if (sides.some((x) => keyOfSide(server, x, accOf) === keyId)) return true;
  return sides.some((x) => x.unread) ? null : false;
}
/**
 * 키볼트 단계 2(D20) — 전용 계정을 **일부 기능에만** 쓰는 서버: 그 밖의 기능에서는 전용 계정을 떼고 본다(물려받은 계정으로 붙는다). 연결 시험은 전용 계정으로 한다 —
 *   물려받는 쪽을 시험할 때는 shared. 기능을 밝히지 않은 호출(일괄 비밀번호 변경 · 화면)은 전용 계정이다.
 *   엣지가 수집하는 서버도 같다 — 스토리지 수집은 중앙이 이 비밀번호를 엣지로 보내므로, 목록에 없으면 보내지 않는다(물려받을 계정은 없다: 그 엣지가 자기 계정으로 붙는다).
 */
export function serverForFeature(server = {}, feature = '', { shared = false } = {}) {
  if (!isSplitOwn(server)) return server;
  const f = t(feature);
  if (!shared && (!f || f === 'conn-test' || server.ownFeatures.includes(f))) return server;
  const { keyRef: _k, credRef: _c, osAuth: _o, vaultIssue: _v, ...rest } = server;
  return { ...rest, password: '', credShared: true };
}
/*
 * 키 배치 판정(keyPlacementIssue · ALWAYS_ALLOWED_FEATURES)은 순수 모듈 placement.js 로 옮겼다(4회차 점검 D1 — 온보딩 분석이 같은 함수를 직접 부른다).
 *   여기서 그대로 다시 내보낸다 — 기존 호출부(REFS.keyPlacementIssue · sshaccess)는 바뀌지 않는다. 판정은 여전히 하나다.
 */
export { ALWAYS_ALLOWED_FEATURES, EXPLICIT_FEATURES, KEY_EXPLICIT_FEATURES, keyPlacementIssue } from './placement.js';
import { featureBlocked, ALWAYS_ALLOWED_FEATURES } from './placement.js';
/**
 * 해석해 둔 공통 비밀번호를 **보내기 바로 앞에서** — 그 사이 이 서버 · 계정의 법인이 사용 중지(긴급 조치)됐는가. 주기 시작 때 해석한 자격은 길게는 수십 분 뒤에 나간다(sshaccess/accountGate 하나가 부른다).
 * @returns {''|'account-corp-stopped'|'account-state-unreadable'}
 */
export function corpStopOf(srv = {}) {
  const s = (t(srv?.id) && bmServerRawOf(t(srv.id))) || srv; const acc = KS.accountById(t(srv?.credAccountId));
  const si = stopIssue([s.vcenterId, acc?.corp], s, srv.username || (acc ? KS.loginNameOf(acc) : ''));
  return si === 'state-unreadable' ? 'account-state-unreadable' : si ? 'account-corp-stopped' : '';
}
/**
 * 법인 사용 중지 판정 — 서버 법인 · 공통 계정 법인 · 키 폴더 법인 중 하나라도 멈췄거나, 중지할 때 적어 둔 서버(id · 접속처)이면.
 * 법인 칸만 보면 OTP 없이 칸을 비워 빠져나갈 수 있었다(점검 A-4). 상태 파일을 못 읽으면 멈춘 것으로 본다.
 */
function stopIssue(corps, server, username) {
  const s = stopMatch({ corps: corps.map((x) => t(x)).filter(Boolean), serverId: t(server.id), addr: t(server.host) ? addrKey(server.host, server.port, username) : '', serverCorp: t(server.vcenterId) });
  if (s?.unreadable) return 'state-unreadable';
  return s ? 'corp-stopped' : null;
}

/*
 * v3.9.0(점검 A-7 · C-8 · D-1): **첫 사용 때 키 원문과 지문을 대조**한다 — 저장소의 지문 칸과 원문이 다르면(누군가 원문만 바꿈) 그 키로 접속하지 않는다.
 * 프로세스마다 원문 해시 하나에 한 번(passphrase 키는 접속용으로 이미 푼 객체를 쓴다 — bcrypt 를 두 번 돌리지 않는다).
 * 주기 점검(sshaccess/check.js)은 따로 ‘디스크 파일이 포탈이 마지막으로 쓴 내용과 다른가’ 를 본다.
 */
const _verified = new Set();
export function _resetVerifiedForTest() { _verified.clear(); }
function contentKey(m) { return crypto.createHash('sha256').update(m.privateKey).update('\0').update(m.passphrase || '').digest('hex'); }
function integrityOk(m, parsed) {
  const ck = contentKey(m);
  if (_verified.has(ck)) return true;
  let fp = '';
  if (parsed && typeof parsed === 'object' && typeof parsed.getPublicSSH === 'function') { try { fp = sshHostKeyFingerprint(parsed.getPublicSSH()) || ''; } catch { fp = ''; } }
  else { const p = parsePrivateKey(m.privateKey, m.passphrase || ''); fp = p.ok ? p.fingerprint : ''; }
  if (!fp || fp !== m.fingerprint) { KS.markKeyIntegrity(m.id, false); return false; }
  if (_verified.size > 1000) _verified.clear();
  _verified.add(ck);
  return true;
}

/** 키볼트: 등록부가 ‘비밀번호를 못 읽음’ 으로 표시한 서버(registry.listBmServersRaw 의 vaultIssue) → 접속하지 않는 사유. 모르는 코드는 저장소 쪽으로 본다. */
function vaultIssueOf(server) {
  const code = Object.hasOwn(AUTH_ERROR, server.vaultIssue) ? server.vaultIssue : 'vault-unreadable';
  return { code, error: AUTH_ERROR[code] };
}
/**
 * OS 등록 항목 → 접속 자격(폴러 · 연결 시험 공용). 원본(비밀 포함)을 받아 원본을 돌려준다 — **응답에 싣지 말 것**.
 * @returns {{ok:true, username:string, password:string, privateKey?:string, passphrase?:string, authKind:'key'|'password'|'none', keyFingerprint?:string, keyName?:string}
 *          | {ok:false, code:string, error:string}}
 */
export function resolveOsAuth(server0 = {}, { feature = '', ignoreAccountStop = false, ignoreRefused = false, winrm = false, peek = false, shared = false } = {}) {
  const server = serverForFeature(server0, feature, { shared });   // 전용 계정을 나눠 쓰는 서버 — shared 는 연결 시험이 물려받는 쪽을 볼 때
  // winrm — 호출부가 **WinRM 으로 붙을 때만** true(서버 정보 코어 · 먼저 확인). SSH 기능(사용률 · 스토리지 · 연결 시험 …)은 지정에 WinRM 이 있어도 예전 그대로 키 우선이다(v3.25 3단계 반증 F3).
  // ignoreAccountStop — ‘한 대로 다시 확인’(sshaccess/service.verifyAccount) 하나만: 계정 단위 정지를 푸는 확인 한 번은 정지를 넘어야 한다(사람이 누름 · 한 번 · 자동 재시도 없음).
  // peek — 무엇으로 붙는지만 묻는다(키볼트 화면의 셈 · ownPasswordUse). 키를 풀지도 원문을 대조하지도 않는다: passphrase 키 28개를 처음 풀 때 화면 한 번에 포탈이 7초 멈췄다(재현). 결과에 개인키가 없다.
  const keyRef = t(server.keyRef);
  let credRef = t(server.credRef);
  // v3.24: 자기 자격이 없는 승인된 서버 — 계층 지정의 공통 계정(effectiveAccountOf 하나).
  let inherited = null;
  if (!keyRef && !credRef && !hasOwnCred(server) && inheritActive(server)) {
    const ea = effectiveAccountOf(server);
    if (ea.unreadable) return { ok: false, code: 'account-state-unreadable', error: AUTH_ERROR['account-state-unreadable'] };
    if (ea.issue) return { ok: false, code: ea.issue, error: AUTH_ERROR[ea.issue] };   // 구분을 모름 · 승인 전 — 묶음 · 다른 계정으로 넘어가지 않는다
    if (isInherited(ea.source)) { credRef = ea.accountId; inherited = ea; }
  }
  // 키 저장소는 그것을 쓸 때만 본다 — 구분 전체 계정의 비밀번호는 키볼트에 있다(그 계정의 키는 아래 useKey 에서)
  const noStore = () => (KS.keyStoreLoadError() ? { ok: false, code: 'store-unreadable', error: AUTH_ERROR['store-unreadable'] } : null);
  if ((keyRef || (credRef && !KS.isKvAccId(credRef))) && KS.keyStoreLoadError()) return { ok: false, code: 'store-unreadable', error: AUTH_ERROR['store-unreadable'] };
  let acc = null;
  if (credRef) {
    acc = KS.accountById(credRef);
    if (!acc) return { ok: false, code: 'account-missing', error: AUTH_ERROR['account-missing'] };
    if (acc.kind !== 'os') return { ok: false, code: 'account-kind', error: AUTH_ERROR['account-kind'] };
    if (KS.isAccountTampered(acc.id)) return { ok: false, code: 'account-tampered', error: AUTH_ERROR['account-tampered'] };
    if (acc.bad) return { ok: false, code: 'kv-account-lost', error: AUTH_ERROR['kv-account-lost'], accountId: acc.id, source: inherited?.source || 'own' };   // 이름도 모른다 — 아래로 가면 서버 칸의 이름(root)이 된다
    // v3.24: 서버 OS 를 정해 둔 경우 계정 OS 계열이 같아야 한다(예전 서버 · 계정은 칸이 비어 이 판정 밖 — 지금 쓰는 서버를 멈추지 않는다).
    if ((server.os === 'linux' || server.os === 'windows') && KS.accountFamily(acc) !== server.os) return { ok: false, code: 'account-os', error: AUTH_ERROR['account-os'] };
    // 계층 지정은 다른 법인 계정을 물려받지 않는다(지정 쓰기도 막는다 — 여기는 그 뒤 계정 법인을 바꾼 경우).
    if (inherited && !accountCorpOk(acc.corp, server.vcenterId)) return { ok: false, code: 'account-other-corp', error: AUTH_ERROR['account-other-corp'] };
    // v3.30: 판정은 placement.featureBlocked 하나(키와 같은 함수) — 목록이 없는 예전 계정은 ‘직접 켜야 하는 기능’(서버 명령)에만 막힌다.
    if (featureBlocked(acc.features, feature)) return { ok: false, code: 'account-feature', error: AUTH_ERROR['account-feature'] };
  }
  // 사용자 구분은 바탕보다 좁힐 수만 있다(D15). **서버의 구분**으로 본다 — 물려받은 것이 구분 계정이든 묶음 · 기본 구분의 계정이든 같다(출처로 보면 구분 계정을 지운 순간 좁혀 둔 것이 풀렸다 — 재현).
  //   기능을 나누지 않은 구분(null)은 계정의 목록만 본다.
  const ownKind = inherited ? (t(server.kind) ? kindByKey(server.kind) : null) || inherited.kind || null : null;
  if (Array.isArray(ownKind?.features) && featureBlocked(ownKind.features, feature)) return { ok: false, code: 'kind-feature', error: AUTH_ERROR['kind-feature'] };
  // 7b 반증 F19: 공통 계정을 쓰면 접속 계정명도 **공통 계정 쪽**(서버 칸은 '개별' 일 때만) — 서버 칸 기본값 root 로 공통 비밀번호를 보내지 않게.
  //   v3.24: Windows AD 계정은 도메인을 붙인 로그인 이름(keyStore.loginNameOf 하나).
  const username = (acc ? KS.loginNameOf(acc) : '') || t(server.username) || 'root';
  // osAuth 'password' = 비밀번호 고정(공통 계정에 기본 키가 있어도 — CSV os_key ‘password’). v3.24: 물려받은 지정의 auth 'password' 도 같다.
  // v3.25(3단계): WinRM 은 비밀번호(NTLM)만 — 기본 키가 있어도 비밀번호로(키가 없으면 붙지 않는다).
  const viaWinrm = winrm === true && inherited?.via === 'winrm' && server.os === 'windows';
  const pwPinned = server.osAuth === 'password' || inherited?.auth === 'password' || viaWinrm;
  const useKey = pwPinned ? '' : (keyRef || (acc && acc.keyRef) || '');
  if (Array.isArray(ownKind?.auths) && !ownKind.auths.includes(useKey ? 'ssh-key' : acc?.logon === 'ad' ? 'domain' : 'password')) return { ok: false, code: 'kind-auth', error: AUTH_ERROR['kind-auth'] };   // 실제로 쓰게 될 방식으로(키가 있어도 비밀번호로 고정한 지정이 있다)
  const accMeta = { ...(acc ? { accountId: acc.id, accountName: acc.name, source: inherited ? inherited.source : 'own' } : (inherited ? {} : { source: 'own' })),
    ...(viaWinrm ? { via: 'winrm', viaPort: inherited.port || null } : {}) };
  const noAccSecret = () => { const code = acc && KS.accountPasswordLost(acc.id) ? 'account-secret-lost' : viaWinrm ? 'winrm-needs-password' : 'account-no-secret'; return { ok: false, code, error: AUTH_ERROR[code], ...accMeta }; };
  const line = acc ? splitOfAccount(server, acc.id) : null;   // 이 서버만의 비밀번호 — 비밀번호로 붙는 갈래에서만 본다(키로 붙는 서버는 그대로 키)
  if (viaWinrm && !line && !(acc && acc.password)) return noAccSecret();
  if (useKey) {
    const ns = noStore(); if (ns) return ns;
    const m = KS.keyMaterial(useKey);
    if (!m.ok) return { ok: false, code: m.code, error: AUTH_ERROR[m.code] || AUTH_ERROR['key-missing'] };
    // v3.9.0: 사용 중지 → 폴더 → 허용 기능 순(사용 중지가 가장 강하다 — 다른 사유보다 먼저 말한다).
    //   실패에도 키 지문과 로그인 이름을 싣는다 — 폴러의 인증 정지 기록(authCredOf)이 같은 자격으로 남아, 재개 뒤 이미 거부된 키로 다시 로그인하지 않게(점검 B-6).
    const si = stopIssue([server.vcenterId, acc?.corp, m.folderCorp], server, username);
    if (si) return { ok: false, code: si, error: AUTH_ERROR[si], keyFingerprint: m.fingerprint, username };
    const pi = keyPlacementIssue(m, server, t(feature));
    if (pi) return { ok: false, code: pi, error: AUTH_ERROR[pi], keyFingerprint: m.fingerprint, username };
    if (peek) return { ok: true, username, password: '', authKind: 'key', keyFingerprint: m.fingerprint, keyName: m.name, keyId: m.id, ...accMeta };
    // 감사 M-5: passphrase 가 있는 키(OpenSSH bcrypt — 실측 16라운드 약 175ms · 동기)는 접속마다 풀면 1,000대 주기에 이벤트 루프가 수 분 막힌다
    //   → 한 번 푼 ssh2 키 객체를 메모리에 둔다(지문 + 원문 해시 열쇠 — 키를 바꾸면 열쇠가 바뀐다). 디스크의 봉인 원문은 그대로다.
    const pk = m.passphrase ? parsedKeyFor(m) : m.privateKey;
    if (!pk) return { ok: false, code: 'key-parse', error: AUTH_ERROR['key-parse'] };
    if (!integrityOk(m, m.passphrase ? pk : null)) return { ok: false, code: 'key-tampered', error: AUTH_ERROR['key-tampered'], keyFingerprint: m.fingerprint, username };
    // 키 인증일 때 비밀번호는 보내지 않는다(인증 방식을 하나로 — 키가 거부되면 비밀번호로 몰래 넘어가지 않는다).
    return { ok: true, username, password: '', privateKey: pk, passphrase: m.passphrase && typeof pk === 'string' ? m.passphrase : '', authKind: 'key', keyFingerprint: m.fingerprint, keyName: m.name, keyId: m.id, ...accMeta };
  }
  if (acc && (line || acc.password)) {
    // v3.24: 공통 계정 비밀번호에도 법인 사용 중지(긴급 조치)와 계정 단위 정지 · 서버 단위 거부(sshaccess/accountTrust.js — 그 비밀번호 판 동안)를 건다.
    //   상태 파일을 못 읽으면 정지 기록을 모른다 — 저장된 공통 비밀번호를 보내지 않는다(fail-closed · 키와 같은 규칙).
    const si = stopIssue([server.vcenterId, acc.corp], server, username);
    if (si === 'state-unreadable') return { ok: false, code: 'account-state-unreadable', error: AUTH_ERROR['account-state-unreadable'], ...accMeta };
    if (si) return { ok: false, code: 'account-corp-stopped', error: AUTH_ERROR['account-corp-stopped'], ...accMeta };
    const refused = (v) => (ignoreAccountStop || ignoreRefused ? null : accountRefusedAt(acc.id, v, server));
    if (line) return splitAuth(line, acc, accMeta, ignoreAccountStop, refused);
    const version = KS.accountSecretVersion(acc);
    const st = ignoreAccountStop ? null : accountStopFor(acc.id, version);
    if (st?.unreadable) return { ok: false, code: 'account-state-unreadable', error: AUTH_ERROR['account-state-unreadable'], ...accMeta };
    if (st) return { ok: false, code: 'account-stopped', error: AUTH_ERROR['account-stopped'], ...accMeta, stoppedAt: st.at, stoppedOn: st.server };
    const no = refused(version); if (no) return { ok: false, code: 'account-refused-here', error: AUTH_ERROR['account-refused-here'], ...accMeta, stoppedAt: no.at || null };
    return { ok: true, username, password: acc.password, authKind: 'password', ...accMeta, secretVersion: version };
  }
  // v3.31(점검 1회차 T3 — 재현): 예전에는 ok:true · authKind 'none' 을 돌려줘 수집이 root + 빈 비밀번호로 로그인했다
  //   (승인 때 addrOnly 를 지우므로 ‘계정 없이 붙지 않기’ 를 막던 targets 의 거름도 지난다). 자격이 없으면 붙지 않는다 — 호출부는 authError 로 거른다.
  // 키볼트 단계 1 점검: 직접 고른 계정도 같다 — 서버 칸의 비밀번호를 공통 계정 이름으로 보내는 것은 **키만 있는 계정 + 비밀번호 고정**(os_key ‘password’)뿐이다. 못 푼 비밀번호 · 비밀 없는 계정은 붙지 않는다.
  if (inherited || (acc && (KS.accountPasswordLost(acc.id) || !acc.keyRef))) return noAccSecret();
  if (!keyRef && !credRef && !hasOwnCred(server) && (inheritActive(server) || server.credShared)) { const code = server.credShared ? 'own-feature' : 'no-account'; return { ok: false, code, error: AUTH_ERROR[code] }; }
  if (server.vaultIssue) return { ok: false, ...vaultIssueOf(server) };
  const pw = typeof server.password === 'string' ? server.password : '';
  return { ok: true, username, password: pw, authKind: pw ? 'password' : 'none' };
}
/** 자기 비밀번호로 붙는 서버의 `account-refused-here` — 고칠 자리가 다르다(공통 계정이 아니라 이 서버에 넣은 비밀번호). */
const LINE_REFUSED = '이 서버가 이 비밀번호의 로그인을 거부해 이 서버에 보내지 않습니다(계정 잠금 방지) — 이 서버의 지금 비밀번호를 다시 넣으세요. 서버 쪽을 고쳤다면 설정 › 보안 › 서버 접속에서 이 서버로 확인하세요(통하면 다시 접속합니다).';
/**
 * 이 서버만의 비밀번호로 붙는다 — 이름은 그 비밀번호의 주인(줄의 로그인 이름). 결과에 **계정 id · 비밀번호 판을 싣지 않는다**(`splitOf`): 계정 단위 문 · 정지 · ‘이 계정을 확인함’ 표지는 공통 비밀번호의 것이고,
 *   이 비밀번호의 거부는 이 서버만의 정지(util/authGuard)다.
 *  · 아직 바꾸지 않은 줄(값이 공통 비밀번호와 같음)은 그 계정이 정지 중이거나 이 서버가 그 값을 거부했으면 함께 멈춘다 — 나눴다고 거부된 비밀번호가 다시 나가면 계정이 잠긴다.
 *  · 값이 없으면(주소가 바뀌어 지움 · 못 읽음) 공통 비밀번호로 넘어가지 않는다.
 */
function splitAuth(line, acc, { accountId: _id, ...meta }, ignoreAccountStop, refused) {
  const out = { splitOf: acc.id, ...meta }; const no = (code, more = {}) => ({ ok: false, code, error: AUTH_ERROR[code], ...out, ...more });
  if (line.issue) return { ok: false, ...vaultIssueOf({ vaultIssue: line.issue }), ...out };
  if (!line.password) return no('split-missing');
  if (!ignoreAccountStop && line.password === acc.password) {
    const st = accountStopFor(acc.id, KS.accountSecretVersion(acc));
    if (st?.unreadable) return no('account-state-unreadable');
    if (st) return no('account-stopped', { stoppedAt: st.at, stoppedOn: st.server });
    const at = refused(KS.accountSecretVersion(acc)); if (at) return no('account-refused-here', { error: LINE_REFUSED, stoppedAt: at.at || null });
  }
  return { ok: true, username: line.login || KS.loginNameOf(acc) || 'root', password: line.password, authKind: 'password', ...out };
}

/**
 * **이번 한 번만 쓰는 비밀번호**로 붙을 때의 로그인 이름 — 이 서버에 정한(직접 · 물려받은) 공통 계정의 이름, 없으면 서버 칸. 저장된 비밀은 보지 않는다.
 *   비밀번호를 끼워 넣어 resolveOsAuth 로 해석하면 안 된다: 끼운 값이 ‘따로 정한 계정’ 으로 읽혀 물려받는 서버에서 root 로 나갔고(재현 — 키볼트 단계 1 점검),
 *   계정이 정지 · 기능 제한이면 해석이 실패해 역시 root 로 나갔다(예전부터). 이름을 못 구하면 root 로 보내지 않고 거절한다.
 * @returns {{ok:true, username:string}|{ok:false, code:string, error:string}}
 */
export function onceLoginOf(server = {}) {
  const no = (code) => ({ ok: false, code, error: AUTH_ERROR[code] });
  const ea = effectiveAccountOf(server);
  if (ea.unreadable) return no('account-state-unreadable');
  if (ea.issue && inheritActive(server)) return no(ea.issue);   // 어느 계정으로 붙는 서버인지 모른다
  if (!ea.accountId || ea.pending) return { ok: true, username: t(server.username) || 'root' };
  if (!KS.isKvAccId(ea.accountId) && KS.keyStoreLoadError()) return no('store-unreadable');
  const acc = KS.accountById(ea.accountId);
  if (!acc) return no('account-missing');
  if (acc.kind !== 'os') return no('account-kind');
  if (KS.isAccountTampered(acc.id)) return no('account-tampered');
  if (acc.bad) return no('kv-account-lost');
  return { ok: true, username: splitOfAccount(server, acc.id)?.login || KS.loginNameOf(acc) || t(server.username) || 'root' };   // 이 서버만의 비밀번호가 있으면 그 비밀번호의 주인
}

/*
 * 사람이 정했거나 잠시 쉬는 것 — 이것만 ‘쓰이지 않는 비밀번호’ 로 남긴다. 그 밖에 붙지 못하는 까닭(키 · 계정이 없음 · 퇴역 · 비어 있음 · 풀지 못함 …)은 모두 접속하지 못하는 서버다:
 *   ‘풀지 못함’ 만 골라 세던 동안, 새 호스트에 백업만 되돌려 한 대도 붙지 않는 포탈이 초록 ‘접속에 영향이 없습니다’ 였다(재현 — key-missing · account-no-secret).
 */
const ON_PURPOSE = new Set(['key-folder', 'key-feature', 'corp-stopped', 'account-feature', 'account-corp-stopped', 'account-stopped',
  'account-refused-here', 'account-probe-unreached', 'account-login-unknown', 'same-cred-rejected', 'same-cred-unreached']);
/**
 * 이 서버의 접속이 **서버 자기 비밀번호**를 쓰는가 — 키볼트 화면의 셈(‘쓰이지 않는 비밀번호’ · ‘접속에 영향 없음’). 참조가 적혀 있는지로 세면 틀린다(점검에서 재현:
 *   키만 있는 공통 계정 + 비밀번호 고정은 서버 비밀번호로 붙는다 · 암호화 키가 바뀌면 키 · 공통 계정도 함께 못 푼다). 판정은 resolveOsAuth 하나 — 표시 값을 끼워 그 값이 나가는지 본다.
 * @returns {'used'|'idle'|'blocked'} idle — 키 · 공통 계정이 먼저다(사람이 멈춰 둔 것 포함) · blocked — 그 키 · 계정이 없거나 풀지 못해 붙지 않는다
 */
export function ownPasswordUse(server = {}) {
  const probe = 'keyvault-probe'; const { vaultIssue: _v, ...s } = server;
  const a = resolveOsAuth({ ...s, password: probe }, { peek: true });
  if (a.ok) return a.password === probe ? 'used' : 'idle';
  return ON_PURPOSE.has(a.code) ? 'idle' : 'blocked';
}
/**
 * 이 서버의 접속이 **이 서버만의 비밀번호**(등록부 splits)를 쓰는가 — 'used' · 'idle'(줄이 없음 · 지금 다른 계정을 씀 · 키가 먼저). 판정은 위와 같이 resolveOsAuth 하나(표시 값을 끼워 본다).
 *   SSH 는 키로, WinRM 은 비밀번호로 붙는 서버도 'used' 다. 공통 계정의 기능 제한 · 법인 사용 중지는 값의 쓰임을 바꾸지 않는다 — 켜면 그 비밀번호로 붙는다(재현: 사용률만 허용한 계정의 서버가 화면에 ‘공통 비밀번호’ 로 보였다).
 */
export function splitUse(server = {}) {
  if (!server.split) return 'idle';
  const probe = 'keyvault-probe'; const s = { ...server, split: { ...server.split, password: probe, issue: '', addr: addrKey(server.host, server.port, '') } };
  const via = (o) => { const a = resolveOsAuth(s, { feature: 'conn-test', peek: true, ...o }); return a.ok ? !!a.splitOf && a.password === probe : a.code === 'account-corp-stopped' && a.accountId === server.split.acct; };
  return via({ winrm: false }) || via({ winrm: true }) || (isSplitOwn(server) && (via({ shared: true }) || via({ winrm: true, shared: true }))) ? 'used' : 'idle';   // 전용 계정을 일부 기능에만 쓰는 서버는 물려받은 쪽도 본다
}
/**
 * SSH 키 · 공통 계정으로 붙는 서버가 그 키 · 계정이 없거나 풀지 못해 접속하지 못하는가(사람이 멈춘 것은 아니다) — 키볼트 화면의 셈. 법인 · OS 지정으로 물려받은 계정도 본다:
 *   위의 판정은 표시 값을 ‘자기 비밀번호’ 로 끼우므로 물려받은 서버는 언제나 'used' 다.
 */
export function sharedAuthBlocked(server = {}) {
  if (!isSplitOwn(server) && splitUse(server) === 'used') return false;   // 이 서버만의 비밀번호로 붙는다 — 그 값을 못 풀었으면 ‘풀지 못한 비밀번호’ 로 따로 센다(registry.bmVaultStatus)
  if (ownPasswordUse(server) === 'blocked') return true;
  if (hasOwnCred(server)) return false;
  const ea = effectiveAccountOf(server); if (!isInherited(ea.source) && !ea.unreadable && !(ea.issue && inheritActive(server))) return false;   // 승인된 서버가 구분을 모르거나(없음 · 못 읽음) 법인이 바뀌어 멈춘 것도 센다 — 전 서버가 못 붙는데 초록이었다(재현)
  const a = resolveOsAuth(server, { peek: true }); return !a.ok && !ON_PURPOSE.has(a.code);
}

/* 감사 M-5 — 암호화 키 파싱 결과 캐시(메모리 · 상한 256). 값은 ssh2 키 객체(복호된 개인키 — resolveOsAuth 가 원문을 메모리에 두는 것과 같은 범위). */
const _parsed = new Map();
const PARSED_MAX = 256;
let _parseCount = 0;
export function _parsedKeyStats() { return { size: _parsed.size, parses: _parseCount }; }
export function _resetParsedKeysForTest() { _parsed.clear(); _parseCount = 0; }
function parsedKeyFor(m) {
  const k = `${m.fingerprint}|${crypto.createHash('sha256').update(m.privateKey).update('\0').update(m.passphrase).digest('hex')}`;
  const hit = _parsed.get(k);
  if (hit) { _parsed.delete(k); _parsed.set(k, hit); return hit; }
  let p;
  if (sshKdfRoundsIssue(m.privateKey)) return null;   // 21회차 L-6: KDF 반복 상한
  try { _parseCount += 1; p = ssh2.utils.parseKey(m.privateKey, m.passphrase); } catch { p = null; }
  if (!p || p instanceof Error) return null;
  if (Array.isArray(p)) p = p[0];
  if (_parsed.size >= PARSED_MAX) _parsed.delete(_parsed.keys().next().value);
  _parsed.set(k, p);
  return p;
}

/**
 * 인증 정지(authGuard) 판정용 자격 지문 — 해석 **뒤**의 자격으로(키 = 'key:<지문>', 비밀번호 = 해석된 비밀번호). bmusage · bmstor 폴러가 같은 하나를 쓴다(7b 반증 F2 —
 * bmstor 가 해석 전 원본으로 판정해 키 회전 · 공통 계정 비밀번호 변경 뒤에도 정지가 풀리지 않았다).
 */
export function authCredOf(s = {}) {
  return { id: s.credShared ? `${s.id}#shared` : s.id, name: s.name, host: s.host, username: s.username, addr: t(s.host) ? addrKey(s.host, s.port, '') : '', password: s.keyFingerprint ? `key:${s.keyFingerprint}` : (typeof s.password === 'string' ? s.password : '') };
}

/** 같은 자격 · 같은 접속처인가(authCredOf 의 결과끼리). */
export const sameAuthCred = (a, b) => a.addr === b.addr && String(a.username || '') === String(b.username || '') && a.password === b.password;
/**
 * 인증 정지 가드에 넘길 자격 — authCredOf + `isCurrent()`(지금 등록부에서 그 서버가 이 자격으로 붙는가). 정지 기록을 쓰는 두 베어메탈 폴러가 함께 쓴다:
 *   `s.via` 가 'winrm' 이면 WinRM 의 자격으로 본다(withResolvedAuth 의 결과를 그대로 넘기면 실려 있다). 접속해 있는 동안 비밀번호가 바뀌면 늦게 끝난 결과는 새 자격의 기록을 풀지도 덮지도 않는다(util/authGuard.js notMine). 등록부를 못 읽거나 서버가 없어졌으면 ‘지금 자격이 아님’ 이다.
 */
export function guardCredOf(s = {}, feature = '') {
  const dev = authCredOf(s);
  if (!s.id) return dev;   // 등록 항목을 모르는 대상(예전 형태) — 물을 곳이 없다
  return { ...dev, isCurrent: () => {
    if (registryLoadError()) return false;
    const raw = bmServerRawOf(s.id); if (!raw) return false;
    // 전용 계정을 나눠 쓰는 서버의 물려받은 자격(credShared)은 그쪽으로 다시 해석한다 — 연결 시험처럼 전용 계정을 보는 기능으로 물으면 언제나 ‘지금 자격이 아님’ 이었다
    const [cur] = withResolvedAuth([s.credShared ? serverForFeature(raw, feature, { shared: true }) : raw], { feature, winrm: s.via === 'winrm' });   // 같은 접속 방식으로 — SSH 로만 다시 해석하면 WinRM 의 비밀번호가 언제나 ‘지금 자격이 아님’ 이다(키가 함께 있는 계정)
    return !cur.vaultIssue && !(cur.authErrorCode && !cur.keyFingerprint) && sameAuthCred(authCredOf(cur), dev);
  } };
}

/**
 * 폴러용 — OS 등록부 원본에 해석한 자격을 덧씌운다(원본 객체는 바꾸지 않는다). 해석 실패 항목은 authError 를 달아
 * 수집이 접속하지 않고 그 사유로 실패하게 한다(빈 비밀번호로 시도해 인증 실패 · 계정 잠금을 부르지 않게).
 */
export function withResolvedAuth(list = [], { feature = '', winrm = false, peek = false, ignoreRefused = false } = {}) {
  return (Array.isArray(list) ? list : []).map((s) => {
    if (!s || typeof s !== 'object') return s;
    // 이 서버만의 비밀번호(비밀)는 해석에만 쓰고 떼고 낸다 — 결과를 펼쳐 쓰는 곳(엣지 잡 · 상태)에 따라가지 않게
    const r = withResolvedOne(s, { feature, winrm, peek, ignoreRefused }); if (!r.split) return r;
    const { split: _split, ...pub } = r; return pub;
  });
}
function withResolvedOne(s, { feature, winrm, peek, ignoreRefused }) {
  s = serverForFeature(s, feature);   // 전용 계정을 이 기능에 쓰지 않는 서버 — 물려받은 계정으로(credShared 표지가 붙는다)
  // 예전 항목(서버 비밀번호) — 그대로. v3.24: 자기 자격이 없는 승인된 서버(계층 지정을 물려받음)는 해석한다.
  // v3.31(점검 1회차 T3 — 재현): 자격이 하나도 없고 승인도 효력이 없는 서버(승인 거둠 · 주소 · OS · 법인이 바뀌어 승인이 풀림)는 붙지 않는다 —
  //   승인 때 addrOnly 를 지워 targets 의 거름을 지나 root + 빈 비밀번호로 로그인했다. 엣지 위임 서버는 그 엣지가 자기 자격으로 붙는다(중앙 판정 밖 — 그대로 둠).
  //   점검 2회차 X-1(재현 — 가짜 sshd 로그): 주소만 등록(addrOnly)을 거르는 것은 bm-usage targets 뿐이었다 — bm-storage 수집은 계정 없는 addrOnly 서버에
  //   root + 빈 비밀번호로 붙었다(수동 수집은 누를 때마다). 이제 addrOnly 도 같이 막는다(자격이 없으면 붙지 않는다).
  //   키볼트 단계 2: 전용 계정을 이 기능에 쓰지 않도록 정한 서버는 엣지로도 보내지 않는다(빈 비밀번호 잡도 만들지 않는다 — 호출부가 authError 로 뺀다).
  if (!t(s.keyRef) && !t(s.credRef) && !hasOwnCred(s) && !inheritActive(s) && (s.credShared || !t(s.agent))) {
    const code = !t(s.agent) && effectiveAccountOf(s).pending ? 'inherit-pending' : s.credShared ? 'own-feature' : 'not-configured';
    return { ...s, password: '', authError: AUTH_ERROR[code], authErrorCode: code };
  }
  // 키볼트: 서버 단독 비밀번호를 못 읽었으면 붙지 않는다(엣지 위임 서버도 — 호출부가 잡에서 뺀다)
  if (!t(s.keyRef) && !t(s.credRef) && s.vaultIssue) { const v = vaultIssueOf(s); return { ...s, password: '', authError: v.error, authErrorCode: v.code }; }
  if (!t(s.keyRef) && !t(s.credRef) && (hasOwnCred(s) || !inheritActive(s))) return s;
  const a = resolveOsAuth(s, { feature, winrm, peek, ignoreRefused });
  // 키볼트: 키 · 공통 계정으로 붙는 서버 — 쓰지 않는 비밀번호를 못 읽은 표지는 떼고 낸다(남기면 폴러가 ‘못 읽은 서버’ 로 보고 정지 판정 · 기록을 건너뛰었다)
  if (s.vaultIssue && !String(a.code || '').startsWith('vault-')) { s = { ...s }; delete s.vaultIssue; }
  else if (a.splitOf && String(a.code || '').startsWith('vault-')) s = { ...s, vaultIssue: a.code };   // 이 서버만의 비밀번호를 못 읽음 — 폴러에는 서버 비밀번호를 못 읽은 것과 같은 일이다
  // v3.24: 공통 계정 출처(계정 id · 이름 · 비밀번호 판)를 싣는다 — 수집 결과를 본 곳이 계정 사용 기록 · 계정 단위 정지에 쓴다(sshaccess/outcome.js). 비밀은 아니다.
  const accOut = { ...(a.accountId ? { credAccountId: a.accountId, credAccountName: a.accountName || '', credSource: a.source || '', ...(a.secretVersion != null ? { credVersion: a.secretVersion } : {}) }
    // 이 서버만의 비밀번호로 붙는 서버: 계정 이름 · 출처만(계정 id · 판이 없어 계정 단위 문 · 정지 · 확인 표지에서 빠진다 — 거부는 이 서버만의 일)
    : a.splitOf ? { credSplit: true, credAccountName: a.accountName || '', credSource: a.source || '' } : (a.source ? { credSource: a.source } : {})),
    ...(a.via ? { via: a.via, viaPort: a.viaPort || null } : {}) };   // v3.25(3단계): 접속 방식(비밀 아님)
  if (!a.ok) return { ...s, password: '', authError: a.error, authErrorCode: a.code, ...accOut, ...(a.keyFingerprint ? { keyFingerprint: a.keyFingerprint, username: a.username || s.username } : {}) };   // 이름까지 같아야 같은 자격이다 — 서버 칸의 이름(root)으로 두면 사용 중지 → 재개 때 정지가 풀려 거부된 키가 다시 나갔다(재현)
  return { ...s, username: a.username, password: a.password, ...accOut, ...(a.privateKey ? { privateKey: a.privateKey, passphrase: a.passphrase, keyFingerprint: a.keyFingerprint, keyName: a.keyName } : {}) };
}

/** WinRM 으로 붙을 수 있는 기능 — 그 밖의 기능은 지정에 WinRM 이 있어도 SSH 로 붙는다(resolveOsAuth 의 winrm). */
const WINRM_FEATURES = new Set(['server-info', 'server-cmd']);
/**
 * 이 서버가 그 기능으로 **지금 붙을 수 있는가** — 기능 화면용(비밀 없음 · 접속도 키 풀기도 하지 않음). 폴러와 같은 해석(withResolvedAuth)의 결과만 준다:
 *   화면이 등록부 칸(비밀번호 있음 · 승인 있음)을 보고 짐작하던 동안, 승인 대기 · 기능 밖 · 정지된 계정을 ‘계정 없음’ 이나 ‘있음’ 이라고 했다(재현).
 *   기능을 밝히지 않으면(서버 접속 화면) 연결 시험으로 본다 — ‘’ 로 보던 동안 ‘쓸 수 있는 기능’ 을 적은 계정이 모두 ‘이 기능 밖’ 이 되어, 정지된 계정의 정지를 가렸다(재현).
 * @returns {{code:string, source:string, who:string, name:string}} code '' = 붙을 수 있다 · source = own | kind | os | corp | base | none · who · name = 막혔어도 **그 계정**의 로그인 이름 · 이름(서버 칸의 root 가 아니다)
 */
export function accessOf(server = {}, feature = '') {
  const f = t(feature) || ALWAYS_ALLOWED_FEATURES[0]; const [r] = withResolvedAuth([server], { feature: f, winrm: WINRM_FEATURES.has(f), peek: true }); const ea = effectiveAccountOf(server, { feature: f });
  // 엣지가 수집하는 서버 — 스토리지 잡에는 중앙의 비밀번호가 실린다(없으면 엣지도 붙지 않는다). 키 · 고른 공통 계정은 싣지 않는다(bmstor/poller.js keyDelegated)
  const code = r.authErrorCode || (f === 'bm-storage' && t(r.agent) && (t(r.keyRef) || t(r.credRef)) ? 'edge-no-key' : ea.source === 'none' && !hasOwnCred(server) ? 'not-configured' : '');
  const acc = ea.source !== 'none' && ea.accountId ? KS.accountById(ea.accountId) : null;
  return { code, source: ea.source, ...(r.credSplit || code === 'split-missing' ? { split: true } : {}), who: r.credSplit ? t(r.username) : ea.accountId ? (acc ? t(KS.loginNameOf(acc)) : '') : code && ea.source === 'none' ? '' : t(r.username), name: acc ? t(acc.name) : t(r.credAccountName) };
}

/** 서버 목록 화면용 — 인증 방식 표시(비밀 없음). */
export function authLabelOf(server = {}) {
  if (t(server.keyRef)) { const k = KS.keyById(server.keyRef); return { kind: 'key', name: k ? k.name : '', fingerprint: k ? k.fingerprint : '', missing: !k }; }
  if (t(server.credRef)) { const a = KS.accountById(server.credRef); return { kind: 'account', name: a ? a.name : '', missing: !a, keyName: a && a.keyRef ? (KS.keyById(a.keyRef)?.name || '') : '' }; }
  return { kind: server.password || server.hasPassword || server.vaultIssue ? 'password' : 'none' };
}
