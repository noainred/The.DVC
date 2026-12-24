/**
 * keyvault/index.js — 키볼트의 화면용 상태(설정 › 보안 › 키볼트 · **비밀 없음**). 설계 docs/design/key-vault.
 *
 * 비밀을 받아 가는 길은 등록부 쪽이다(`bmstor/registry.js listBmServersRaw` → `bmusage/onboard/refs.js resolveOsAuth`) — 이 파일은 수와 상태만 낸다.
 * 라우트는 자격 원본을 만지지 않으므로(sshAccess 와 같은 규칙) 세는 일도 여기서 한다.
 */
import { secretsPolicyCached, keyLostConfirmed } from '../security/secretVault.js';
import { listBmServersRaw, bmVaultStatus, bmVaultWriteRefusal, bmUnreadPasswordIds, registryLoadError } from '../bmstor/registry.js';
import { effectiveAccountOf, ownPasswordUse, sharedAuthBlocked, splitUse } from '../bmusage/onboard/refs.js';
import { KINDS, bmKindOf } from './kinds.js';
import { REBUILD_GUIDE, REBUILD_CODES, NOT_SAVED } from './own.js';

export { KINDS, bmKindOf };

const LOST_SHOWN = 200;

/** 베어메탈 두 구분의 대상 수 — 어느 범위의 계정이 쓰이는가(판정은 refs.effectiveAccountOf 하나). */
function countBm() {
  const zero = () => ({ targets: 0, own: 0, shared: 0, waiting: 0, edge: 0, none: 0, unread: 0, osUnknown: 0 });
  const out = { 'bm-linux': zero(), 'bm-windows': zero() };
  const unread = bmUnreadPasswordIds();
  for (const s of listBmServersRaw()) {
    const c = out[bmKindOf(s)]; c.targets += 1;
    const lost = !!s.vaultIssue || (!s.password && unread.has(String(s.id)));   // 저장된 비밀번호를 못 읽음 — ‘계정 없음’ 이 아니다(평문 포탈에 남은 옛 암호문 포함)
    if (s.os !== 'linux' && s.os !== 'windows') c.osUnknown += 1;
    const ea = effectiveAccountOf(s);
    // 칸은 서로 겹치지 않는다(합 = 대상). 서버에 직접 지정한 키 · 공통 계정은 비밀번호보다 먼저 쓰이므로 ‘공통 계정 · 키’ 다(키만 있는 계정 + 비밀번호 고정은 서버 비밀번호 — ownPasswordUse 하나).
    //   비밀번호를 쓰는 서버인데 비밀번호가 없으면(고정만 해 둠) 접속할 자격이 없다 — ‘전용 계정’ 이 아니다.
    // 공통 계정의 이름에 이 서버만의 비밀번호(등록부 splits)를 쓰는 서버는 ‘전용’ 이다 — 공통 비밀번호를 쓰지 않는다.
    if (splitUse(s) === 'used') c[s.split.issue ? 'unread' : s.split.password ? 'own' : 'none'] += 1;
    else if (ea.source === 'own') c[ownPasswordUse(s) !== 'used' ? 'shared' : lost ? 'unread' : s.password ? 'own' : 'none'] += 1;
    else if (ea.source === 'os' || ea.source === 'corp') c.shared += 1;
    else if (ea.unreadable || lost) c.unread += 1;
    else if (String(s.agent || '').trim()) c.edge += 1;      // 엣지가 수집하는 서버 — 계정은 그 엣지 포탈이 정한다(D7)
    else if (ea.pending) c.waiting += 1;
    else c.none += 1;
  }
  return out;
}

/** SSH 키 · 공통 계정으로 붙는데 그 키 · 계정이 없거나 풀지 못해 접속하지 못하는 서버 수 — 자기 비밀번호가 없는 서버도 센다(비밀번호를 못 푼 것만 세던 동안, 전 서버가 못 붙는 포탈이 초록이었다 — 재현). 수집을 끈 서버는 사람이 정한 것이라 세지 않는다. */
const countBlocked = () => listBmServersRaw().filter((s) => s.enabled !== false && sharedAuthBlocked(s)).length;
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
  const counts = regErr ? null : countBm();
  return {
    policy,
    bm: { ...bm, lost: bm.lost.slice(0, LOST_SHOWN), lostTotal: bm.lost.length, blockedAuth: regErr ? 0 : countBlocked(), writeIssue: bm.mode === 'on' ? writeIssueOf() : null },   // lost 는 지금 쓰이는 비밀번호만 · lostUnused 는 키 · 공통 계정이 먼저라 접속에 영향이 없는 것 · lostBlocked 는 그 키 · 계정도 못 풀어 붙지 않는 것(수만)
    kinds: KINDS.map((k) => ({ key: k.key, name: k.name, store: k.store === 'vault' && bm.mode === 'off' ? 'legacy' : k.store, step: k.step,
      counts: k.family === 'bm' ? counts?.[k.key] || null : null, unreadable: k.family === 'bm' && !!regErr })),
    // 파일을 옮기면 풀리는 고장에만 — 잠겨 있을 때(저절로 풀린다)는 옮기라고 하지 않는다
    rebuildGuide: bm.mode === 'unreadable' && REBUILD_CODES.has(bm.issue?.code) ? REBUILD_GUIDE : '',
    keyLost: keyLostConfirmed(),   // SECRETS_KEY_LOST=true 로 재시작함 — ‘원래 키를 되돌리세요’ 가 아니라 ‘다시 넣으세요’ 라고 말한다
  };
}
