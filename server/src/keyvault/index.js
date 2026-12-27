/**
 * keyvault/index.js — 키볼트의 화면용 상태(설정 › 보안 › 키볼트 · **비밀 없음**). 설계 docs/design/key-vault.
 *
 * 비밀을 받아 가는 길은 등록부 쪽이다(`bmstor/registry.js listBmServersRaw` → `bmusage/onboard/refs.js resolveOsAuth`) — 이 파일은 수와 상태만 낸다.
 * 라우트는 자격 원본을 만지지 않으므로(sshAccess 와 같은 규칙) 세는 일도 여기서 한다.
 */
import { secretsPolicyCached, keyLostConfirmed } from '../security/secretVault.js';
import { listBmServersRaw, bmVaultStatus, bmVaultWriteRefusal, bmUnreadPasswordIds, registryLoadError, inheritActive, isSplitOwn } from '../bmstor/registry.js';
import { accountSides, ownPasswordUse, serverForFeature, sharedAuthBlocked, splitUse, isInherited } from '../bmusage/onboard/refs.js';
import { isKvAccId } from '../bmusage/onboard/keyStore.js';
import { KINDS, bmKindOf } from './kinds.js';
import { REBUILD_GUIDE, REBUILD_CODES, NOT_SAVED } from './own.js';

export { KINDS, bmKindOf };

const LOST_SHOWN = 200;

/** 베어메탈 두 구분의 대상 수 — 어느 범위의 계정이 쓰이는가(판정은 refs 의 것 하나). 전용 계정을 일부 기능에만 쓰는 서버도 한 대이므로 전용 쪽으로 센다. */
function countBm() {
  const zero = () => ({ targets: 0, own: 0, shared: 0, waiting: 0, edge: 0, none: 0, unread: 0, osUnknown: 0 });
  const out = { 'bm-linux': zero(), 'bm-windows': zero() };
  const unread = bmUnreadPasswordIds();
  for (const s of listBmServersRaw()) {
    const c = out[bmKindOf(s)]; c.targets += 1;
    const lost = !!s.vaultIssue || (!s.password && unread.has(String(s.id)));   // 저장된 비밀번호를 못 읽음 — ‘계정 없음’ 이 아니다(평문 포탈에 남은 옛 암호문 포함)
    if (s.os !== 'linux' && s.os !== 'windows') c.osUnknown += 1;
    const [{ ef: ea, unread: unsure }] = accountSides(s);
    // 칸은 서로 겹치지 않는다(합 = 대상). 서버에 직접 지정한 키 · 공통 계정은 비밀번호보다 먼저 쓰이므로 ‘공통 계정 · 키’ 다(키만 있는 계정 + 비밀번호 고정은 서버 비밀번호 — ownPasswordUse 하나).
    //   비밀번호를 쓰는 서버인데 비밀번호가 없으면(고정만 해 둠) 접속할 자격이 없다 — ‘전용 계정’ 이 아니다.
    // 공통 계정의 이름에 이 서버만의 비밀번호(등록부 splits)를 쓰는 서버는 ‘전용’ 이다 — 공통 비밀번호를 쓰지 않는다(전용 계정을 일부 기능에만 쓰는 서버는 그 전용 계정으로 센다).
    if (!isSplitOwn(s) && splitUse(s) === 'used') c[s.split.issue ? 'unread' : s.split.password ? 'own' : 'none'] += 1;
    else if (ea.source === 'own') c[ownPasswordUse(s) !== 'used' ? 'shared' : lost ? 'unread' : s.password ? 'own' : 'none'] += 1;
    else if (isInherited(ea.source)) c.shared += 1;
    else if (unsure || lost) c.unread += 1;   // 법인 목록 · 키볼트 저장소를 못 읽은 것도 ‘계정 없음’ 이 아니다(재현)
    else if (String(s.agent || '').trim()) c.edge += 1;      // 엣지가 수집하는 서버 — 계정은 그 엣지 포탈이 정한다(D7)
    else if (ea.pending) c.waiting += 1;
    else c.none += 1;
  }
  return out;
}

const agentOf = (s) => String(s.agent || '').trim();
/** 그 쪽이 키 · 계정 때문에 붙지 못하는 까닭 — '' · auth(SSH 키 · 공통 계정) · vault · kindMissing · noAccount(셋은 키볼트의 구분 · 구분 전체 계정 — ‘서버 접속에서 키 · 공통 계정을 되돌리세요’ 가 틀린 안내였다 · 재현). */
function whyBlocked(s, ea) {
  if (ea.issue === 'kind-missing') return 'kindMissing';
  // 구분 전체 계정을 쓰기로 승인했는데(승인에 법인이 적혀 있다) 걸린 계정이 없다 — 저장소를 새로 만들었거나 계정을 지웠다. 붙지 않는데 화면은 초록이었다(재현)
  if (ea.source === 'none' && !ea.issue && !ea.pending && !ea.unreadable && String(s.inherit?.dc || '') && inheritActive(s) && !agentOf(s)) return 'noAccount';
  if (!sharedAuthBlocked(s)) return '';
  return (ea.issue && VAULT_ISSUES.has(ea.issue)) || isKvAccId(ea.accountId) ? 'vault' : 'auth';
}
/** 물려받은 쪽만 떼어 낸 서버 — 전용 계정이 처음부터 없는 서버와 똑같이 판정된다. */
const sharedOnly = (s) => ({ ...serverForFeature(s, '', { shared: true }), ownFeatures: undefined, credShared: undefined });
/**
 * SSH 키 · 공통 계정으로 붙는데 그 키 · 계정이 없거나 풀지 못해 접속하지 못하는 서버 수 — 자기 비밀번호가 없는 서버도 센다(비밀번호를 못 푼 것만 세던 동안, 전 서버가 못 붙는 포탈이 초록이었다 — 재현). 수집을 끈 서버는 사람이 정한 것이라 세지 않는다.
 *   한 대는 한 번만 센다. 전용 계정을 일부 기능에만 쓰는 서버는 전용 쪽이 괜찮으면 물려받은 쪽을 본다(물려받기를 승인하지 않은 서버는 막힌 것이 아니다 — 정해 둔 구분이 없어진 것만). 전용 쪽만 보던 판은 명령을 뺀 모든 기능이 멈췄는데 초록이었다(재현).
 *   part — 그 가운데 물려받은 쪽만 막힌 수(전용 계정을 쓰는 기능은 접속한다).
 */
function countBlocked() {
  const out = { auth: 0, vault: 0, kindMissing: 0, noAccount: 0, part: { auth: 0, vault: 0 } };
  for (const s of listBmServersRaw()) {
    if (s.enabled === false) continue;
    const sides = accountSides(s); let why = whyBlocked(s, sides[0].ef);
    const part = !why && sides.length > 1; if (part) why = whyBlocked(sharedOnly(s), sides[1].ef);
    if (!why) continue;
    if (why === 'kindMissing' || why === 'noAccount') out[why] += 1;
    if (why === 'auth') out.auth += 1; else if (why !== 'kindMissing' || inheritActive(s)) out.vault += 1;
    if (part) out.part[why === 'auth' ? 'auth' : 'vault'] += 1;
  }
  return out;
}
/** 키볼트의 사용자 구분 · 구분 전체 계정으로 붙는 켜진 서버 수(어느 쪽으로든) — 저장 방식을 평문으로 바꾸면 이만큼 접속이 멈춘다(설계 D10). 모르는 서버가 있으면 null. */
function countKvUsers() {
  let n = 0;
  for (const s of listBmServersRaw()) {
    if (s.enabled === false) continue;
    const sides = accountSides(s); if (sides.some((x) => x.unread)) return null;
    if (sides.some(({ ef }) => isInherited(ef.source) && (isKvAccId(ef.accountId) || String(s.kind || '').trim()))) n += 1;
  }
  return n;
}
const VAULT_ISSUES = new Set(['kind-off', 'kind-mismatch', 'kind-unapproved', 'kv-unreadable', 'dc-unreadable']);
/** 지금 새 비밀번호를 저장할 수 없는 까닭(없으면 null) — 저장이 쓰는 판정 그대로(잠금은 기다리지 않는다). 화면은 상태를 말하므로 ‘저장하지 않았습니다’ 를 지금의 말로 바꾼다(그 부분만 떼어 내던 판은 ‘새  원래 키를 되돌리고 …’ 처럼 문장이 끊겼다). */
function writeIssueOf() {
  const no = bmVaultWriteRefusal({ peek: true });
  return no ? { code: no.code, reason: String(no.reason || '').replace(new RegExp(`^${NOT_SAVED} — `), '').replace(`${NOT_SAVED} — 잠시 뒤에 다시 하세요`, NOT_SAVED).replace(/(?:새 )?비밀번호를 저장하지 않았습니다/g, '새 비밀번호를 저장하지 않습니다').replace(/저장하지 않았습니다/g, '저장하지 않습니다').trim() } : null;
}

/** 저장 방식 — 'encrypted' · 'plain' · 'unavailable'(정책 파일을 못 읽음 — 새 비밀을 저장하지 않는다). */
export function keyVaultPolicy() {
  let mode = null;
  try { mode = secretsPolicyCached()?.mode; } catch { mode = null; }
  return mode === 'encrypted' || mode === 'plain' ? mode : 'unavailable';
}

/** 화면 한 번에 필요한 것(비밀 없음). 등록부를 못 읽으면 수 대신 unreadable — 0 으로 보이지 않는다. */
export function buildKeyVaultView() {
  const policy = keyVaultPolicy();
  const regErr = registryLoadError();
  const bm = bmVaultStatus(ownPasswordUse, splitUse);
  const counts = regErr ? null : countBm(); const blocked = regErr ? { auth: 0, vault: 0, kindMissing: 0, noAccount: 0, part: { auth: 0, vault: 0 } } : countBlocked();
  return {
    policy,
    bm: { ...bm, lost: bm.lost.slice(0, LOST_SHOWN), lostTotal: bm.lost.length, blockedAuth: blocked.auth, blockedVault: { n: blocked.vault, kindMissing: blocked.kindMissing, noAccount: blocked.noAccount }, blockedPart: blocked.part, kvUsers: regErr ? null : countKvUsers(), writeIssue: bm.mode === 'on' ? writeIssueOf() : null },   // lost 는 지금 쓰이는 비밀번호만 · lostUnused 는 키 · 공통 계정이 먼저라 접속에 영향이 없는 것 · lostBlocked 는 그 키 · 계정도 못 풀어 붙지 않는 것(수만)
    kinds: KINDS.map((k) => ({ key: k.key, name: k.name, store: k.store === 'vault' && bm.mode === 'off' ? 'legacy' : k.store, step: k.step,
      counts: k.family === 'bm' ? counts?.[k.key] || null : null, unreadable: k.family === 'bm' && !!regErr })),
    // 파일을 옮기면 풀리는 고장에만 — 잠겨 있을 때(저절로 풀린다)는 옮기라고 하지 않는다
    rebuildGuide: bm.mode === 'unreadable' && REBUILD_CODES.has(bm.issue?.code) ? REBUILD_GUIDE : '',
    keyLost: keyLostConfirmed(),   // SECRETS_KEY_LOST=true 로 재시작함 — ‘원래 키를 되돌리세요’ 가 아니라 ‘다시 넣으세요’ 라고 말한다
  };
}
