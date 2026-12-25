/**
 * keyVaultText.js — 설정 › 보안 › 키볼트 화면의 문구 · 칸(순수 — 서버 응답을 글로). 설계 docs/design/key-vault.
 * 판정은 서버가 한다(server/src/keyvault/index.js) — 여기서는 받은 상태를 말로 옮기기만 한다. 못 읽은 수는 0 이 아니라 ‘—’.
 */
import { NOT_IN_BACKUP } from './keyvault/kvText.js';

/** 잃은 뒤의 말 — 백업을 되돌리면 돌아온다고 믿지 않게. */
const NO_BACKUP = `${NOT_IN_BACKUP} — 포탈 백업을 되돌려도 돌아오지 않습니다.`;
const num = (v) => (Number.isFinite(v) ? v.toLocaleString('ko-KR') : '—');

/** 서버 목록 손상에 겹친 다른 고장(손상 안내가 이것을 가리면 새 비밀번호가 왜 거절되는지 알 수 없다). */
function alsoBroken(v) {
  const bm = v?.bm || {};
  if (bm.mode === 'unreadable') return `키볼트 저장소도 읽지 못해 **새 비밀번호를 저장하지 않습니다**. ${v?.rebuildGuide || ''}`.trim();
  if (v?.policy !== 'encrypted' && v?.policy !== 'plain') return '자격증명 저장 방식(secrets-policy.json)도 읽지 못해 **새 비밀번호를 저장하지 않습니다**.';
  if (bm.otherKey) return bm.keyCheck === 'none' ? '남아 있는 비밀번호도 지금 암호화 키로 풀지 못해 **새 비밀번호를 저장하지 않습니다** — 암호화 키부터 확인하세요.' : '암호화 키도 저장된 비밀번호를 만들 때와 달라 **새 비밀번호를 저장하지 않습니다** — 원래 키를 먼저 되돌리세요.';
  return '';
}
/** 맨 위 띠 — 지금 키볼트가 어떤 상태인가. strong 은 정상일 때만(시안 ② — 칩 옆의 굵은 말). @returns {{tone:'ok'|'warn'|'bad'|'muted', title:string, strong?:string, text:string, link?:{href:string,label:string}}} */
export function vaultHeadline(v) {
  const bm = v?.bm || {};
  const secrets = { href: '#/settings/secrets', label: '자격증명 저장 방식 열기' };
  // registryGone — 지금 손상된 것이 아니라 파일이 없고 예전 보존본만 있다(언제 것인지 모른다 — ‘방금 손상돼 옮겼다’ 고 하지 않는다)
  if (bm.registryUnreadable && bm.registryWritable) return { tone: 'bad', title: bm.registryGone ? '서버 목록 파일이 없음' : '서버 목록이 손상됨', text: [
    bm.registryGone ? 'OS 계정 등록부(bm-storage.json)가 없고 예전에 손상돼 옮겨 둔 보존본(bm-storage.json.corrupt…)만 있어 **빈 목록으로 시작했습니다**.' : 'OS 계정 등록부(bm-storage.json)가 손상돼 보존본(bm-storage.json.corrupt…)으로 옮기고 **빈 목록으로 시작했습니다**.',
    bm.mode === 'on' ? '키볼트의 비밀번호는 지우지 않고 두었습니다.' : '', `지금 서버를 저장하면 새 등록부가 만들어지므로, 먼저 ${bm.registryGone ? '최근 백업을 복원하거나(보존본은 이름에 적힌 때의 것이라 더 오래됐을 수 있습니다) ' : ''}보존본을 고쳐 되돌리고 재시작하세요.`,
    bm.mode === 'on' ? '되돌린 목록에 비밀번호가 들어 있으면 키볼트의 값을 그 값으로 바꿉니다.' : '', alsoBroken(v)].filter(Boolean).join(' ') };
  if (bm.registryUnreadable) return { tone: 'bad', title: '서버 목록을 읽지 못함', text: 'OS 계정 등록부(bm-storage.json)를 읽지 못해 어느 서버의 비밀번호인지 맞추지 못했습니다. 서버 수를 세지 못하고 **새 비밀번호도 저장하지 않습니다** — 파일 권한 · 디스크를 확인하세요.' };
  const vault = vaultText(v);   // 키볼트의 구분 · 구분 전체 계정이 원인 — 키볼트를 쓰지 않는 포탈에도 앞서 정한 구분은 남아 있다(평문이면 없어진 것이 아니라 꺼 둔 것이라 말이 다르다)
  if (v?.policy === 'plain' && bm.mode === 'off') return { tone: vault ? 'warn' : 'muted', title: '키볼트 꺼짐', text: `자격증명 저장 방식이 **평문**이라 키볼트를 쓰지 않습니다. 각 기능은 지금 저장소를 그대로 씁니다. 저장 방식을 암호화로 바꾸면 베어메탈 서버의 비밀번호가 자동으로 옮겨집니다.${vault ? ` ${plainText(bm)}` : ''}`, link: secrets };
  if (bm.mode === 'off') return { tone: 'bad', title: '저장 방식을 읽지 못함', text: `자격증명 저장 방식(secrets-policy.json)을 읽지 못해 키볼트를 켜지 못했습니다. 접속은 각 기능의 지금 저장소로 이어지고, **새 비밀번호는 저장하지 않습니다**.${vault ? ` ${vault}` : ''}`, link: secrets };
  if (bm.mode === 'unreadable') return { tone: 'bad', title: '저장소를 읽지 못함', text: `${bm.issue?.reason || '키볼트 저장소를 읽지 못했습니다.'} 여기 든 비밀번호로는 **접속하지 않습니다**(다른 계정으로 넘어가지 않습니다). ${[v?.rebuildGuide, NO_BACKUP].filter(Boolean).join(' ')}` };
  // 확인 값이 아직 없으면(처음 옮김 · 파일을 옮긴 뒤) 키가 바뀐 것인지, 예전에 키를 잃은 뒤 남은 값인지 모른다 — 단정하지 않는다
  if (bm.otherKey && bm.keyCheck === 'none') return { tone: 'bad', title: '저장된 비밀번호를 풀지 못함', text: '저장된 비밀번호를 지금 암호화 키로 하나도 풀지 못했습니다 — 키가 바뀌었거나, 예전에 키를 잃은 뒤 남은 값입니다. 그 서버에는 접속하지 않고, 두 키의 값이 섞이지 않게 새 비밀번호도 저장하지 않습니다. 원래 키가 있으면 **되돌리고 재시작**하세요. 키를 정말 잃었으면 SECRETS_KEY_LOST=true 로 재시작한 뒤 비밀번호를 다시 넣으세요.' };
  if (bm.otherKey) return { tone: 'bad', title: '암호화 키가 다름', text: '저장된 비밀번호를 만들 때의 암호화 키와 지금 키가 다릅니다. 풀지 못한 서버에는 접속하지 않고, 새 비밀번호도 저장하지 않습니다. **원래 키를 되돌리고 재시작**하세요. 키를 정말 잃었으면 SECRETS_KEY_LOST=true 로 재시작한 뒤 비밀번호를 다시 넣으세요.' };
  const lost = lostText(v);
  if (v?.policy !== 'encrypted') return { tone: 'warn', title: '읽기만 됨', text: `자격증명 저장 방식(secrets-policy.json)을 읽지 못해 **새 비밀번호를 저장하지 않습니다**. ${lost || '이미 저장한 비밀번호로는 접속합니다.'}`, link: secrets };
  // 서버의 저장 판정이 거절이면 초록이 아니다(암호화 키 없음 · 임시 키 · 읽기 전용 · 디스크 가득 …) — 예전에는 ‘값을 저장할 수 있습니다’ 라고 했다
  if (bm.writeIssue && !bm.pending) return { tone: 'bad', title: '새 비밀번호를 저장할 수 없음', text: [bm.writeIssue.reason || '키볼트가 새 비밀번호를 받지 못하는 상태입니다.', lost || '이미 저장한 비밀번호로는 접속합니다.'].join(' ') };
  if (bm.pending) return { tone: 'warn', title: '저장소에 아직 쓰지 못함', text: `${bm.pending.reason || '키볼트 저장소에 쓰지 못했습니다.'} 접속은 이어지고, 1분마다 다시 시도합니다.${bm.writeIssue ? ' 그동안 **새 비밀번호는 저장하지 않습니다**.' : ''}${bm.fileSealed ? ` **포탈을 재시작하지 마세요** — 비밀번호 ${num(bm.fileSealed)}건은 등록부 파일에도 아직 적지 못해, 재시작하면 잃을 수 있습니다. 파일을 옮기라는 안내가 있으면 재시작하지 말고 옮기고, 옮긴 파일은 지우지 마세요.` : ''}${lost ? ` ${lost}` : ''}` };
  if (lost) return { tone: 'warn', title: bm.lost?.length ? '비밀번호를 풀지 못한 서버가 있음' : '접속하지 못하는 서버가 있음', text: lost, ...(blockedOf(bm) ? { link: { href: '#/settings/ssh-access', label: '서버 접속 열기' } } : vaultOf(bm).kind ? { link: { href: '#/settings/key-vault/kinds', label: '구분 관리 열기' } } : {}) };
  if (bm.fileSealed) return { tone: 'warn', title: '등록부 파일에 아직 적지 못함', text: `키볼트의 값으로 되살린 비밀번호 ${num(bm.fileSealed)}건을 등록부 파일(bm-storage.json)에 아직 적지 못했습니다. 접속은 이어지고 1분마다 다시 적습니다 — 그때까지 keyvault.db 를 지우거나 저장 방식을 평문으로 바꾸지 마세요.` };
  return { tone: 'ok', title: '암호화', strong: '값을 저장할 수 있습니다', text: '평문 방식이면 저장 · 가져오기가 막힙니다' };
}

/** 키 · 공통 계정으로 붙는데 그쪽이 없거나 풀지 못한 서버 수(자기 비밀번호가 없는 서버 포함 — 서버가 센다). */
const blockedOf = (bm) => Math.max(bm?.blockedAuth || 0, bm?.lostBlocked || 0);
/** 접속하지 못하는 서버 설명(없으면 ''). 새 비밀번호를 받지 않는 상태에서는 ‘다시 넣으세요’ 라고 하지 않는다. */
const lostText = (v) => [v?.bm?.lost?.length ? `아래 서버는 저장된 비밀번호를 풀지 못해 접속하지 않습니다.${v.bm.writeIssue ? '' : ' 비밀번호를 다시 넣으세요.'}` : '', blockedOf(v?.bm) ? blockedText(blockedOf(v.bm), v?.keyLost) + partText(v.bm.blockedPart?.auth) : '', vaultText(v)].filter(Boolean).join(' ');

/**
 * 키볼트의 구분 · 구분 전체 계정 때문에 못 붙는 서버(서버 status.bm.blockedVault) — 원인이 달라 할 일도 다르다. SSH 키 · 공통 계정(blockedAuth)과 겹치지 않는다.
 *  kind 구분이 키볼트에 없음 · none 승인은 남았는데 걸린 계정이 없음 · other 그 밖(못 읽음 · 못 풂 · 바탕이 다름 …). kind 에는 아직 승인하지 않은 서버도 들어 있어 n 보다 클 수 있다 — other 는 확실한 만큼만 센다.
 */
function vaultOf(bm) {
  const x = bm?.blockedVault || {}; const at = (n) => (Number.isFinite(n) && n > 0 ? n : 0); const n = at(x.n); const kind = at(x.kindMissing); const none = at(x.noAccount);
  return { any: n > 0 || kind > 0 || none > 0, kind, none, other: Math.max(0, n - kind - none) };
}
/** 저장 방식이 평문인 동안 — 구분 · 구분 전체 계정은 지워진 것이 아니라 쓰지 않을 뿐이고 새로 받지도 않는다(‘걸린 계정이 없으니 다시 넣으세요’ 대로 하면 409 였다 — 재현). */
function plainText(bm) {
  const x = vaultOf(bm);
  return `평문인 동안에는 키볼트의 사용자 구분과 구분 전체 계정도 쓰지 않습니다 — 그것으로 접속하기로 한 서버 **${num(x.kind + x.none + x.other)}대는 접속하지 않습니다**. 저장한 계정은 지우지 않았고, 저장 방식을 암호화로 바꾸면 다시 씁니다.${partText(bm?.blockedPart?.vault)}`;
}
/** 앞에 센 서버 가운데 물려받은 쪽만 막힌 수 — 서버가 통째로 멈춘 것으로 읽히지 않게(없으면 ''). */
const partText = (n) => (Number.isFinite(n) && n > 0 ? ` 그 가운데 ${num(n)}대는 전용 계정을 일부 기능에만 쓰는 서버라, 전용 계정을 쓰지 않는 기능만 접속하지 못합니다.` : '');
/** 저장 방식을 평문으로 바꾸기 전에(설정 › 자격증명 저장 방식) — status = 키볼트 상태 응답의 status. @returns {string} 멈출 서버가 없으면 '' · 수를 모르면 그렇게 말한다 */
export function plainSwitchText(status) {
  const n = status?.bm?.kvUsers; const tail = '저장한 계정은 지우지 않으며, 암호화로 되돌리면 다시 씁니다.';
  if (!Number.isFinite(n)) return `키볼트의 사용자 구분이나 구분 전체 계정을 쓰는 서버가 있으면, 평문으로 바꾸는 동안 접속하지 않습니다 — 지금 몇 대인지는 읽지 못했습니다. ${tail}`;
  return n > 0 ? `평문으로 바꾸면 키볼트의 사용자 구분과 구분 전체 계정을 쓰지 않습니다 — 그것으로 접속하는 서버 **${num(n)}대의 접속이 멈춥니다**. ${tail}` : '';
}
function vaultText(v) {
  const x = vaultOf(v?.bm); if (!x.any) return '';
  return [x.kind ? `정해 둔 구분이 키볼트에 없는 서버 ${num(x.kind)}대는 접속하지 않습니다 — 같은 키로 구분을 다시 만들거나 그 서버의 구분을 다시 고르세요.` : '',
    x.none ? `구분 전체 계정을 쓰기로 승인했는데 걸린 계정이 없는 서버 ${num(x.none)}대는 접속하지 않습니다 — 그 법인 · 구분에 계정을 다시 넣으세요.` : '',
    x.other ? `구분 · 구분 전체 계정을 읽지 못했거나 쓸 수 없는 서버 ${num(x.other)}대는 접속하지 않습니다 — 까닭은 계정 탭의 ‘상태’ 칸에 있습니다.` : ''].filter(Boolean).join(' ') + partText(v?.bm?.blockedPart?.vault);
}
/** 저장소가 새로 만들어졌거나 옛 사본으로 바뀐 뒤의 띠(없으면 '') — 무엇을 잃었는지는 모르므로 단정하지 않고, 지금 못 붙는 서버가 있으면 맨 위 상태가 센다. */
export const lostStoreText = (state) => (state?.mayBeLost ? `키볼트 저장소가 새로 만들어졌거나 다른 파일로 바뀌었습니다 — 사용자 구분과 구분 전체 계정이 사라졌을 수 있습니다. 구분을 모르는 서버에는 접속하지 않습니다. ${NO_BACKUP}` : '');

/** 키를 정말 잃었다고 확정하고 재시작한 포탈(keyLost)에 ‘원래 키를 되돌리세요’ 라고 하지 않는다 — 그때는 키 · 계정을 다시 넣을 수 있다. */
const blockedText = (n, keyLost) => `SSH 키 · 공통 계정으로 붙는 서버 ${num(n)}대는 그 키 · 계정이 없거나 풀지 못해 접속하지 않습니다 — 설정 › 보안 › 서버 접속에서 ${keyLost ? '그 키를 다시 등록하거나 계정의 비밀번호를 다시 넣으세요.' : '그 키 · 계정을 확인하세요(암호화 키가 바뀌었으면 원래 키를 되돌리고 재시작).'}`;

/** 위 설명의 둘째 문장 — 지금 실제로 무엇이 옮겨져 있는가(꺼져 있거나 아직 못 옮겼으면 옮겼다고 말하지 않는다). */
export function vaultScopeText(v) {
  const bm = v?.bm || {};
  if (bm.mode === 'on' && !bm.registryUnreadable && !bm.pending) return '**구분 하나씩 옮기는 중**이며 지금은 베어메탈 서버의 비밀번호가 옮겨져 있습니다.';
  if (v?.policy === 'plain') return '구분 하나씩 옮기며 베어메탈 서버의 비밀번호가 첫 번째입니다 — 저장 방식이 암호화일 때만 옮깁니다.';
  return '**구분 하나씩 옮기는 중**이며 베어메탈 서버의 비밀번호가 첫 번째입니다.';
}

/** 못 푼 비밀번호에 지금 할 일 — 새 비밀번호를 받지 않는 상태에서는 ‘다시 넣으세요’ 라고 하지 않는다. */
export function lostTodo(v) {
  if (v?.bm?.otherKey) return v.bm.keyCheck === 'none' ? '맨 위 안내대로 암호화 키부터 확인하세요' : '원래 암호화 키를 되돌리고 재시작하면 풀립니다';
  if (v?.policy !== 'encrypted') return '자격증명 저장 방식을 먼저 고친 뒤 비밀번호를 다시 넣으세요';
  return v?.bm?.writeIssue ? '맨 위 안내를 먼저 해결한 뒤 비밀번호를 다시 넣으세요' : '';
}

/** 숫자 칸 네 개 — 값 · 설명. 꺼져 있거나 못 읽었으면 ‘—’ 이고 그때는 할 일도 말하지 않는다(왜인지는 맨 위 띠가 말한다). */
export function vaultKpis(v) {
  const bm = v?.bm || {}; const on = bm.mode === 'on' && !bm.registryUnreadable;
  const blocked = on ? blockedOf(bm) : 0; const vault = on ? vaultOf(bm) : vaultOf(null); const vaultN = vault.kind + vault.none + vault.other; const blockedPw = on ? bm.lostBlocked || 0 : 0;    // 키 · 공통 계정이 먼저인데 그쪽도 없거나 풀지 못한 서버 — ‘영향이 없다’ 고 하지 않는다
  const lost = on && bm.lostTotal > 0; const idle = on ? bm.lostUnused || 0 : 0;   // idle — 못 풀었지만 키 · 공통 계정이 먼저라 접속에는 영향이 없는 비밀번호
  const lostSub = !on ? '' : [lost ? (lostTodo(v) ? '아래 표의 ‘할 일’ 을 보세요' : '비밀번호를 다시 넣어야 합니다') : idle || blocked || vault.any ? '' : '모두 풀 수 있습니다', blocked ? `${num(blocked)}대는 접속에 쓸 SSH 키 · 공통 계정이 없거나 풀지 못했습니다` : '', vaultN ? `${num(vaultN)}대는 구분이나 구분 전체 계정 때문에 접속하지 않습니다` : '', idle ? `${num(idle)}건은 쓰이지 않는 비밀번호라 접속에 영향이 없습니다` : ''].filter(Boolean).join(' · ');
  return [
    { k: '키볼트에 있는 비밀번호', n: num(on ? bm.held : null), sub: on ? `베어메탈 서버 ${num(bm.targets)}대 중` : '' },
    { k: '풀지 못함', n: num(on ? (bm.lostTotal || 0) + idle + blockedPw : null), sub: lostSub, tone: lost || blockedPw ? 'bad' : blocked || vault.any ? 'warn' : '' },
    { k: '지금 쓰이지 않음', n: num(on ? bm.shadowed : null), sub: on ? 'SSH 키 · 공통 계정이 먼저 쓰입니다' : '' },
    { k: '계정 없는 서버', n: num(noneCount(v)), sub: noneCount(v) == null ? '' : '접속에 쓸 비밀번호 · 키가 없습니다', tone: noneCount(v) ? 'warn' : '' },
  ];
}
function noneCount(v) {
  const bm = (v?.kinds || []).filter((k) => k.counts);
  return bm.length ? bm.reduce((a, k) => a + (k.counts.none || 0), 0) : null;
}

/** 처음 옮긴 결과 한 줄(없으면 ''). fmt 는 시각 → 글자. */
export function firstMoveText(bm, fmt) {
  const f = bm?.first;
  if (!f || !Number.isFinite(f.at) || bm.registryUnreadable || !(f.moved > 0 || f.lost > 0)) return '';   // 옮길 것이 없던 새 포탈에 ‘0건을 옮겼습니다’ 를 남기지 않는다
  return `${fmt(f.at)} 에 베어메탈 서버 비밀번호 ${num(f.moved)}건을 옮겼습니다${f.lost ? ` — ${num(f.lost)}건은 암호를 풀지 못해 옮기지 못했습니다` : ''}.`;
}

/** 서버 목록에 없는 서버의 비밀번호 — 포탈이 스스로 지우지 않는다(없으면 ''). 왜 남았는지는 포탈이 모르므로 단정하지 않는다. */
export function orphanText(bm) {
  const n = bm?.orphans?.n;
  if (bm?.mode !== 'on' || !(n > 0)) return '';
  const lost = bm.orphans.lost || 0;   // 지금 키로 열리지 않는 값 — 서버가 돌아와도 이어지지 않는다
  return [`지금 서버 목록에 없는 서버의 비밀번호 ${num(n)}건이 키볼트에 남아 있습니다. 서버 목록이 손상됐거나, 목록을 옛 백업으로 되돌렸거나, 이전 판에서 서버를 지웠을 때 남습니다. 접속에는 쓰지 않고 포탈이 스스로 지우지도 않습니다.`,
    n > lost ? '그 서버가 목록에 돌아오면 다시 이어집니다(돌아온 목록에 비밀번호가 들어 있으면 그 값이 대신합니다).' : '',
    lost ? `${n > lost ? `그 가운데 ${num(lost)}건은` : '모두'} 지금 암호화 키로 풀지 못해, 서버가 돌아와도 비밀번호를 다시 넣어야 합니다.` : ''].filter(Boolean).join(' ');
}

/** 구분 표의 한 줄. legacy 는 세지 않는다(그 기능의 화면이 센다) — 수를 0 으로 보이지 않는다. mode = 지금 저장소 상태(못 읽는 중이면 초록으로 두지 않는다) · writeIssue = 새 비밀번호를 받지 못하는 상태. */
export function kindRow(k, mode = 'on', writeIssue = null) {
  const c = k?.counts; const f = (x) => (c ? num(c[x]) : '—');
  const bad = k.store === 'vault' && mode === 'unreadable';
  // 서버 목록이 없으면(손상 · 읽기 오류) 어느 서버의 값인지 모른다 — 초록으로 두지 않는다
  return { key: k.key, name: k.name, store: bad ? '키볼트 — 읽지 못함' : k.store === 'vault' ? '키볼트' : k.unreadable ? '확인하지 못함' : '그 기능의 지금 저장소', tone: bad ? 'bad' : k.store !== 'vault' || k.unreadable ? 'muted' : writeIssue ? 'warn' : 'ok',
    note: k.unreadable ? '서버 목록이 없어 세지 못했습니다' : k.key === 'bm-linux' && c?.osUnknown ? `OS 종류를 정하지 않은 ${num(c.osUnknown)}대 포함` : '',
    targets: f('targets'), own: f('own'), shared: f('shared'), waiting: f('waiting'), edge: f('edge'), none: f('none'), unread: f('unread') };
}
