/**
 * 저장 비밀 폐기 안내(v2.607, 감사 WEB2607-03 · LEFT2607-07).
 *
 * 서버는 접속처(host·계정·대역·엣지 등)가 바뀐 수정에서 저장된 비밀번호를 **승계하지 않고 버린다**(v2.503 S-2 ·
 * util/secretCarry.js). 그 사실을 응답에 싣는다 —
 *  · 단건 저장: `droppedSecrets: ['password', ...]`(vCenter·NSX·iDRAC·Horizon·GPU 물리·배포 대상·iDRAC 스캔 대역·
 *    스토리지·SAN·PDU)
 *  · CSV 가져오기: `passwordDropped: [{ line, datacenter, reason }]`(iDRAC 스캔 대역)
 *  · 중계 토폴로지: `secretsDropped: ['<DC> Edge', ...]`
 * 예전에는 화면이 이것을 하나도 읽지 않아 모달을 닫고 '저장됨' 만 말했고, 다음 주기가 빈 비밀번호로 로그인해 실패했다
 * (v2.590 authGuard 가 주기 수집을 멈춘다). 폐기가 있으면 **모달을 닫지 말고** 이 문장을 보여 줄 것.
 * v2.612 WEB2612-05: 폐기 조건은 도구마다 다르다 — 장비 등록은 주소·포트·계정(수집 엣지만 바꾸면 승계), **iDRAC 스캔 대역은
 *   대역·수행 엣지·계정·iLO 계정**(엣지만 바꿔도 폐기). 그래서 서버가 `skipped[].reason` 으로 사유를 주면 그것을 쓰고,
 *   없으면 한쪽 조건으로 단정하지 않는 일반 문구를 쓴다. `iloPassword`(v2.610) 도 라벨이 있어야 원문 키가 새지 않는다.
 */

const KEY_LABEL = {
  password: '비밀번호', winPassword: 'Windows 비밀번호', secret: '비밀번호', privateKey: '개인 키', passphrase: '키 암호',
  iloPassword: 'iLO 비밀번호',
  token: '토큰', centralToken: '중앙 토큰', collectorToken: '수집 토큰', apiKey: 'API 키', community: 'SNMP 커뮤니티',
};

function keyLabel(k) {
  return KEY_LABEL[k] || String(k);
}

/** 단건 저장 응답 → 폐기된 비밀 키 목록(문자열만). */
export function droppedSecretKeys(r) {
  if (!r || typeof r !== 'object') return [];
  // 위치가 두 가지다 — 최상위(vCenter·NSX·iDRAC·PDU·bmstor 등)와 장비 객체 안(스토리지·SAN 스위치: r.device.droppedSecrets).
  const top = Array.isArray(r.droppedSecrets) ? r.droppedSecrets : [];
  const dev = r.device && typeof r.device === 'object' && Array.isArray(r.device.droppedSecrets) ? r.device.droppedSecrets : [];
  return [...new Set([...top, ...dev].filter((x) => typeof x === 'string' && x))];
}

const SPLIT_DROPPED = '주소 · 포트가 바뀌어 이 서버만의 비밀번호를 지웠습니다. 그 비밀번호로 접속하던 서버면 새 비밀번호를 넣거나 설정 › 보안 › 서버 접속에서 다시 정할 때까지 수집하지 않습니다.';

/** 단건 저장 응답 → 안내 문장('' 이면 폐기 없음). 이 서버만의 비밀번호(split)는 따로 말한다 — 접속처의 비밀번호와 되돌리는 길이 다르다. */
export function droppedSecretNote(r) {
  const all = droppedSecretKeys(r); const keys = all.filter((k) => k !== 'split'); const split = all.length > keys.length;
  if (!keys.length) return split ? `저장했습니다 — ${SPLIT_DROPPED}` : '';
  return split ? `${keysNote(r, keys)} ${SPLIT_DROPPED}` : keysNote(r, keys);
}
function keysNote(r, keys) {
  // 서버가 준 사유(폐기한 키에 해당하는 것만) — 도구마다 폐기 조건이 달라 화면이 지어내지 않는다.
  const reasons = (Array.isArray(r.skipped) ? r.skipped : [])
    .filter((x) => x && typeof x === 'object' && keys.includes(x.field) && typeof x.reason === 'string' && x.reason)
    .map((x) => x.reason);
  if (reasons.length) return `저장했습니다 — 단 ${[...new Set(reasons)].join(' ')}`;
  const names = [...new Set(keys.map(keyLabel))].join('·');
  return `저장했습니다 — 단 접속처(주소·계정·대역·수행 엣지 등)가 바뀌어 저장된 ${names}을(를) 폐기했습니다. 다시 입력하고 저장하세요(그 전까지 수집·스캔은 인증에 실패합니다).`;
}

/** CSV 가져오기 응답의 passwordDropped → 줄 목록(각 '줄 N · 이름 — 사유'). */
export function passwordDroppedLines(r) {
  const list = r && Array.isArray(r.passwordDropped) ? r.passwordDropped : [];
  return list.filter((x) => x && typeof x === 'object').map((x) => {
    const where = [x.line != null ? `줄 ${x.line}` : '', x.datacenter || x.name || ''].filter(Boolean).join(' · ');
    const reason = typeof x.reason === 'string' && x.reason ? x.reason : '저장된 비밀번호를 폐기했습니다 — 다시 입력하세요.';
    return where ? `${where} — ${reason}` : reason;
  });
}

/** 중계 토폴로지 저장·가져오기 응답의 secretsDropped → 문장('' 이면 없음). */
export function relaySecretsDroppedText(r) {
  const list = r && Array.isArray(r.secretsDropped) ? r.secretsDropped.filter((x) => typeof x === 'string' && x) : [];
  if (!list.length) return '';
  return `접속처(주소 · 경로)가 바뀌어 저장된 SSH 비밀번호·키를 폐기한 곳 ${list.length}개: ${list.join(', ')} — 다시 입력하세요`;
}

/** 66회차: 중계 토폴로지 가져오기 **미리보기**의 secretsDropped → 문장(아직 저장 전 — '폐기됩니다'). '' 이면 없음. */
export function relaySecretsWillDropText(r) {
  const list = r && Array.isArray(r.secretsDropped) ? r.secretsDropped.filter((x) => typeof x === 'string' && x) : [];
  if (!list.length) return '';
  return `저장하면 접속처(주소 · 경로)가 바뀌어 저장된 SSH 비밀번호·키가 폐기되는 곳 ${list.length}개: ${list.join(', ')} — 저장 뒤 다시 입력하세요`;
}

/**
 * 키볼트 단계 1(점검): 베어메탈 서버 수정 창 — **저장하기 전에** 알린다. 주소 · 포트 · 계정이 바뀌는데 새 비밀번호가 없으면 저장된 비밀번호가 폐기된다(서버 util/secretCarry accessMoved 와 같은 칸).
 *   설정 소유자가 아닌 관리자는 새 비밀번호를 넣을 수 없으므로(locked) 저장하면 수집이 멈춘다 — 예전에는 저장한 뒤에야 알았다.
 * @param {{hasPassword?:boolean, host?:string, port?:number, username?:string}|undefined} saved @param {{host?:string, port?:any, username?:string, password?:string, auth?:string}} form
 */
export function pwWillDropNote(saved, form, { locked = false } = {}) {
  if (!saved?.hasPassword || form?.password) return '';
  const id = (x) => [String(x.host || '').trim().toLowerCase(), Number(x.port) || 22, String(x.username || '').trim().toLowerCase() || 'root'].join('|');
  if (id(saved) === id(form || {})) return '';
  return locked
    ? '주소 · 포트 · 계정을 바꾸면 저장된 비밀번호를 지웁니다(다른 곳으로 보내지 않게). 새 비밀번호는 설정 소유자만 넣을 수 있어, 저장하면 소유자가 넣을 때까지 이 서버를 수집하지 않습니다.'
    : '주소 · 포트 · 계정을 바꾸면 저장된 비밀번호를 지웁니다(다른 곳으로 보내지 않게). 새 비밀번호를 함께 넣으세요.';
}

/**
 * 키볼트 단계 1: CSV 가져오기에서 **실제로 저장될** 비밀번호 행 수 — 0 이면 본인 OTP 를 묻지 않는다(서버 적용과 같은 셈 — routes/api/bmstor.js 의 ownerOtpRows: 오류 행 · 상한 밖 제외).
 *   덮어쓰는 행은 ‘덮어쓰기 허용’ 을 켰을 때만 저장된다. 예전 미리보기는 비밀번호 칸이 찬 행을 모두 세어 저장되지 않을 때도 OTP 가 필요하다고 했다.
 */
export function ownerOtpRowsOf(check, allowOverwrite) {
  const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0); const p = check?.ownerOtpRows;
  return n(p?.add) + (allowOverwrite === true ? n(p?.overwrite) : 0);
}
