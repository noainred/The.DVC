/**
 * keyVaultText.js — 설정 › 보안 › 키볼트 화면의 문구 · 칸(순수 — 서버 응답을 글로). 설계 docs/design/key-vault.
 * 판정은 서버가 한다(server/src/keyvault/index.js) — 여기서는 받은 상태를 말로 옮기기만 한다. 못 읽은 수는 0 이 아니라 ‘—’.
 */
const num = (v) => (Number.isFinite(v) ? v.toLocaleString('ko-KR') : '—');

/** 맨 위 띠 — 지금 키볼트가 어떤 상태인가. @returns {{tone:'ok'|'warn'|'bad'|'muted', title:string, text:string, link?:{href:string,label:string}}} */
export function vaultHeadline(v) {
  const bm = v?.bm || {};
  const secrets = { href: '#/settings/secrets', label: '자격증명 저장 방식 열기' };
  if (bm.registryUnreadable) return { tone: 'bad', title: '서버 목록을 읽지 못함', text: 'OS 계정 등록부(bm-storage.json)를 읽지 못해 어느 서버의 비밀번호인지 맞추지 못했습니다. 서버 수를 세지 못하고 새 비밀번호도 저장하지 않습니다 — 파일 권한 · 디스크 · 손상 보존본(bm-storage.json.corrupt)을 확인하세요.' };
  if (v?.policy === 'plain' && bm.mode === 'off') return { tone: 'muted', title: '키볼트 꺼짐', text: '자격증명 저장 방식이 **평문**이라 키볼트를 쓰지 않습니다. 각 기능은 지금 저장소를 그대로 씁니다. 저장 방식을 암호화로 바꾸면 베어메탈 서버의 비밀번호가 자동으로 옮겨집니다.', link: secrets };
  if (bm.mode === 'off') return { tone: 'bad', title: '저장 방식을 읽지 못함', text: '자격증명 저장 방식(secrets-policy.json)을 읽지 못해 키볼트를 켜지 못했습니다. 각 기능은 지금 저장소를 그대로 씁니다.', link: secrets };
  if (bm.mode === 'unreadable') return { tone: 'bad', title: '저장소를 읽지 못함', text: `${bm.issue?.reason || '키볼트 저장소를 읽지 못했습니다.'} 여기 든 비밀번호로는 **접속하지 않습니다**(다른 계정으로 넘어가지 않습니다). ${v?.rebuildGuide || ''}`.trim() };
  if (bm.otherKey) return { tone: 'bad', title: '암호화 키가 다름', text: '저장된 비밀번호를 만들 때의 암호화 키와 지금 키가 다릅니다. 풀지 못한 서버에는 접속하지 않고, 새 비밀번호도 저장하지 않습니다. **원래 키를 되돌리고 재시작**하세요. 키를 정말 잃었으면 SECRETS_KEY_LOST=true 로 재시작한 뒤 비밀번호를 다시 넣으세요.' };
  if (v?.policy !== 'encrypted') return { tone: 'warn', title: '읽기만 됨', text: '자격증명 저장 방식(secrets-policy.json)을 읽지 못해 **새 비밀번호를 저장하지 않습니다**. 이미 저장한 비밀번호로는 접속합니다.', link: secrets };
  if (bm.pending) return { tone: 'warn', title: '저장소에 아직 쓰지 못함', text: `${bm.pending.reason || '키볼트 저장소에 쓰지 못했습니다.'} 접속은 이어지고, 1분마다 다시 시도합니다.` };
  if (bm.lost?.length) return { tone: 'warn', title: '비밀번호를 풀지 못한 서버가 있음', text: '아래 서버는 저장된 비밀번호를 풀지 못해 접속하지 않습니다. 비밀번호를 다시 넣으세요.' };
  return { tone: 'ok', title: '암호화', text: '값을 저장할 수 있습니다. 저장한 값은 다시 보이지 않습니다.' };
}

/** 위 설명의 둘째 문장 — 지금 실제로 무엇이 옮겨져 있는가(꺼져 있거나 아직 못 옮겼으면 옮겼다고 말하지 않는다). */
export function vaultScopeText(v) {
  const bm = v?.bm || {};
  if (bm.mode === 'on' && !bm.registryUnreadable && !bm.pending) return '**구분 하나씩 옮기는 중**이며 지금은 베어메탈 서버의 비밀번호가 옮겨져 있습니다.';
  return '**구분 하나씩 옮기는 중**이며 베어메탈 서버의 비밀번호가 첫 번째입니다.';
}

/** 못 푼 비밀번호에 지금 할 일 — 새 비밀번호를 받지 않는 상태에서는 ‘다시 넣으세요’ 라고 하지 않는다. */
export function lostTodo(v) {
  if (v?.bm?.otherKey) return '원래 암호화 키를 되돌리고 재시작하면 풀립니다';
  if (v?.policy !== 'encrypted') return '자격증명 저장 방식을 먼저 고친 뒤 비밀번호를 다시 넣으세요';
  return '';
}

/** 숫자 칸 네 개 — 값 · 설명. 꺼져 있거나 못 읽었으면 ‘—’. */
export function vaultKpis(v) {
  const bm = v?.bm || {}; const on = bm.mode === 'on' && !bm.registryUnreadable;
  return [
    { k: '키볼트에 있는 비밀번호', n: num(on ? bm.held : null), sub: on ? `베어메탈 서버 ${num(bm.targets)}대 중` : '' },
    { k: '풀지 못함', n: num(on ? bm.lostTotal : null), sub: lostTodo(v) ? '아래 표의 ‘할 일’ 을 보세요' : '비밀번호를 다시 넣어야 합니다', tone: on && bm.lostTotal ? 'bad' : '' },
    { k: '지금 쓰이지 않음', n: num(on ? bm.shadowed : null), sub: 'SSH 키 · 공통 계정이 먼저 쓰입니다' },
    { k: '계정 없는 서버', n: num(noneCount(v)), sub: '전용 · 공통 계정이 모두 없습니다', tone: noneCount(v) ? 'warn' : '' },
  ];
}
function noneCount(v) {
  const bm = (v?.kinds || []).filter((k) => k.counts);
  return bm.length ? bm.reduce((a, k) => a + (k.counts.none || 0), 0) : null;
}

/** 처음 옮긴 결과 한 줄(없으면 ''). fmt 는 시각 → 글자. */
export function firstMoveText(bm, fmt) {
  const f = bm?.first;
  if (!f || !Number.isFinite(f.at) || bm.registryUnreadable) return '';
  return `${fmt(f.at)} 에 베어메탈 서버 비밀번호 ${num(f.moved)}건을 옮겼습니다${f.lost ? ` — ${num(f.lost)}건은 암호를 풀지 못해 옮기지 못했습니다` : ''}.`;
}

/** 구분 표의 한 줄. legacy 는 세지 않는다(그 기능의 화면이 센다) — 수를 0 으로 보이지 않는다. */
export function kindRow(k) {
  const c = k?.counts; const f = (x) => (c ? num(c[x]) : '—');
  return { key: k.key, name: k.name, store: k.store === 'vault' ? '키볼트' : '그 기능의 지금 저장소', tone: k.store === 'vault' ? 'ok' : 'muted',
    note: k.unreadable ? '서버 목록을 읽지 못해 세지 못했습니다' : k.key === 'bm-linux' && c?.osUnknown ? `OS 종류를 정하지 않은 ${num(c.osUnknown)}대 포함` : '',
    targets: f('targets'), own: f('own'), shared: f('shared'), waiting: f('waiting'), edge: f('edge'), none: f('none'), unread: f('unread') };
}
