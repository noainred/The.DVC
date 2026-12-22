/**
 * keyvault/index.js — 키볼트의 화면용 상태(설정 › 보안 › 키볼트 · **비밀 없음**). 설계 docs/design/key-vault.
 *
 * 비밀을 받아 가는 길은 등록부 쪽이다(`bmstor/registry.js listBmServersRaw` → `bmusage/onboard/refs.js resolveOsAuth`) — 이 파일은 수와 상태만 낸다.
 * 라우트는 자격 원본을 만지지 않으므로(sshAccess 와 같은 규칙) 세는 일도 여기서 한다.
 */
import { secretsPolicyCached } from '../security/secretVault.js';
import { listBmServersRaw, bmVaultStatus, registryLoadError } from '../bmstor/registry.js';
import { effectiveAccountOf } from '../bmusage/onboard/refs.js';
import { KINDS, bmKindOf } from './kinds.js';
import { REBUILD_GUIDE } from './own.js';

export { KINDS, bmKindOf };

const LOST_SHOWN = 200;

/** 베어메탈 두 구분의 대상 수 — 어느 범위의 계정이 쓰이는가(판정은 refs.effectiveAccountOf 하나). */
function countBm() {
  const zero = () => ({ targets: 0, own: 0, shared: 0, waiting: 0, edge: 0, none: 0, unread: 0, osUnknown: 0 });
  const out = { 'bm-linux': zero(), 'bm-windows': zero() };
  for (const s of listBmServersRaw()) {
    const c = out[bmKindOf(s)]; c.targets += 1;
    if (s.os !== 'linux' && s.os !== 'windows') c.osUnknown += 1;
    const ea = effectiveAccountOf(s);
    // 칸은 서로 겹치지 않는다(합 = 대상). 서버에 직접 지정한 키 · 공통 계정은 비밀번호보다 먼저 쓰이므로 ‘공통 계정 · 키’ 다.
    if (ea.source === 'own') c[String(s.keyRef || '').trim() || String(s.credRef || '').trim() ? 'shared' : s.vaultIssue ? 'unread' : 'own'] += 1;
    else if (ea.source === 'os' || ea.source === 'corp') c.shared += 1;
    else if (ea.unreadable) c.unread += 1;
    else if (String(s.agent || '').trim()) c.edge += 1;      // 엣지가 수집하는 서버 — 계정은 그 엣지 포탈이 정한다(D7)
    else if (ea.pending) c.waiting += 1;
    else c.none += 1;
  }
  return out;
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
  const bm = bmVaultStatus();
  const counts = regErr ? null : countBm();
  return {
    policy,
    bm: { ...bm, lost: bm.lost.slice(0, LOST_SHOWN), lostTotal: bm.lost.length },
    kinds: KINDS.map((k) => ({ key: k.key, name: k.name, store: k.store === 'vault' && bm.mode === 'off' ? 'legacy' : k.store, step: k.step,
      counts: k.family === 'bm' ? counts?.[k.key] || null : null, unreadable: k.family === 'bm' && !!regErr })),
    rebuildGuide: bm.mode === 'unreadable' ? REBUILD_GUIDE : '',
  };
}
