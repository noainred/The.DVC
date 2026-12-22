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
  // 랙 72회차 R72M-2: 서버 등록부 · 공통 계정(keyRef · credRef) · 스토리지(opPassword)가 보내는 칸 — 라벨이 없어 화면에 원문 키가 나왔다. 서버가 보내는 칸 전부는 시험이 소스와 대조한다
  keyRef: 'SSH 키 지정', credRef: '공통 계정 지정', opPassword: '변경용 비밀번호',
};

/** 비밀 칸의 화면 이름 — 모르는 칸은 그대로(서버와 대조하는 시험이 빠진 라벨을 잡는다). */
export function keyLabel(k) {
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

/** 단건 저장 응답 → 안내 문장('' 이면 폐기 없음). */
export function droppedSecretNote(r) {
  const keys = droppedSecretKeys(r);
  if (!keys.length) return '';
  // 서버가 준 사유(폐기한 키에 해당하는 것만) — 도구마다 폐기 조건이 달라 화면이 지어내지 않는다.
  const reasons = (Array.isArray(r.skipped) ? r.skipped : [])
    .filter((x) => x && typeof x === 'object' && keys.includes(x.field) && typeof x.reason === 'string' && x.reason)
    .map((x) => x.reason);
  if (reasons.length) return `저장했습니다 — 단 ${[...new Set(reasons)].join(' ')}`;
  // 변경용 비밀번호(아이실론)는 수집이 쓰지 않는다 — 그것만 버렸으면 '수집은 인증에 실패합니다' 가 틀린 말이다(랙 73회차 R73W-7)
  if (keys.every((k) => k === 'opPassword')) return '저장했습니다 — 단 주소나 변경용 계정 이름이 바뀌어 저장된 변경용 비밀번호를 폐기했습니다. 다시 입력하기 전에는 이 장비를 바꾸는 작업을 할 수 없습니다(조회 · 수집은 그대로입니다).';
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
