/**
 * mail/kinds.js — 메일 발송 종류 카탈로그 (순수 모듈, v2.454).
 *
 * 포탈의 어떤 기능이 메일을 보낼 수 있는지 한곳에 모은다. 설정 화면은 이 목록으로 만들어지고,
 * 기능별로 **켜기/끄기 + 수신자 재정의**가 가능하다(비우면 기본 수신자로 간다).
 *
 * 새 기능에서 메일을 보내려면:
 *   1. 여기에 `{ id, label, desc }` 를 추가한다.
 *   2. 그 기능에서 `sendPortalMail({ kind: '<id>', subject, html, text })` 를 부른다.
 * 그러면 SMTP 설정·수신자·속도 제한·이력·감사로그가 전부 공용 경로를 탄다 —
 * 기능마다 SMTP 설정을 따로 두면 운영자가 같은 값을 여러 번 입력하고, 한쪽만 고쳐 놓고
 * "왜 이 알림만 안 오지" 를 겪게 된다(v2.454 초안이 실제로 그 구조였다).
 */

export const KINDS = Object.freeze([
  { id: 'alert', label: '알림(임계·장애)', desc: 'vCenter 다운·호스트 분리·데이터스토어 임계 등 알림 규칙과, 네트워크/PDU/HAProxy/RMA 점검이 올리는 이벤트.' },
  { id: 'daily', label: '일일 리포트', desc: '하루 1회 헬스체크 요약(설정 › 알림의 일일 리포트 시각).' },
  { id: 'dirusage', label: '폴더 사용량 Top-N', desc: '엣지 공유 폴더의 하위 폴더별 사용량 상위 목록(설정 › 폴더 사용량 리포트).' },
  { id: 'isidu', label: '아이실론 디렉터리 사용량', desc: '아이실론 디렉터리 사용량 조사 결과(상위 폴더)·선택한 대상의 조사 실패 알림·전 법인 종합 메일(정한 요일·시각). 받는 사람은 설정 › 수집 주기·임계 › 아이실론 디렉터리 사용량의 공통·대상별 수신자와 종합 메일 받는 사람이다(여기 수신자는 쓰지 않는다 — 종합 메일의 ‘통합 관리자’ 는 이 화면의 기본 받는 사람이다).' },
  { id: 'guestpart', label: '게스트 파티션 사용률', desc: '게스트 파티션 사용률이 임계를 넘은 게스트 — 전체 법인 통합 메일(정한 요일·시각)·vCenter 별 담당자 메일·95% 이상 즉시 알림·수집 실패 알림. 받는 사람은 설정 › 게스트·GPU › 게스트 파티션 사용률의 통합 메일·공통·vCenter 별 받는 사람이다(여기 수신자는 쓰지 않는다 — 통합 메일의 ‘통합 관리자’ 는 이 화면의 기본 받는 사람이다).' },
  { id: 'storage-usage', label: '스토리지 사용량 보고', desc: '스토리지 사용량 일간·주간·월간 보고(전체·법인별·종류별·장비별 — 정한 요일·시각, v2.789). 받는 사람은 특수 기능 › 스토리지 사용량 보고서 › 메일 발송의 받는 사람이다(여기 수신자는 쓰지 않는다 — ‘통합 관리자’ 는 이 화면의 기본 받는 사람이다).' },
  { id: 'vm-backup', label: 'VM 백업 실패', desc: 'VM 백업(복제) 센터의 백업·검증·복구 실패와 재시작 정리 포기(v2.794), RPO 초과 — 마지막 성공이 기대 주기의 2배 + 1시간을 넘은 잡(v2.795, 잡마다 한 번). 엣지가 실행한 법인 잡도 중앙이 보고를 받아 보낸다. 같은 확인 주기(1분)의 항목은 한 통으로 묶는다.' },
  { id: 'bareos-backup', label: 'Bareos 백업 실패', desc: 'Bareos VM 백업(Backup 현황 › Bareos)의 백업 실행이 오류·경고로 끝났거나 복원이 오류로 끝났을 때(v2.822). 포탈이 시작한 실행과, Bareos 스케줄이 돌린 실행 중 폴러가 대조 때 읽은 대상별 최신 실행을 본다. 같은 확인 주기(1분)의 항목은 한 통으로 묶는다.' },
  { id: 'bareos-digest', label: 'Bareos 일일 요약', desc: 'Bareos VM 백업의 법인별 최근 24시간 요약(성공 · 경고 · 실패 · 실행 없음 · 복원 · 복원 검증)과 실패한 VM 목록을 하루 한 번(정한 포탈 시각 — 기본 08:30) 보낸다(v2.862). Director 조회가 실패 중인 법인은 수 대신 ‘모름’. 시각 · 켜기는 설정 › 백업 › Bareos 백업 서버 › 공통 기본값 · 수집.' },
  { id: 'bareos-precheck', label: 'Bareos 사전 점검', desc: 'Bareos 사전 점검(매일 정한 포탈 시각 — 기본 20:00)에서 법인 판정이 나빠졌을 때(정상 → 경고 · 불가) 한 통, 회복됐을 때 한 통(v2.892). FD → vCenter:443 접속 · 인증서 지문 · Director 콘솔 · SD 디스크 여유. 같은 상태를 매일 보내지 않는다(매일의 상태는 Bareos 일일 요약의 ‘사전 점검’ 절). 시각 · 기준 · 켜기는 설정 › 백업 › Bareos 백업 서버 › 공통 기본값 · 수집.' },
  { id: 'backup-stale', label: '백업 안 된 VM(매일)', desc: 'Backup 현황 › Summary 의 ‘백업 안 된 VM 찾기’ 조건으로 하루 한 번(정한 포탈 시각) 전 법인에서 찾은 VM 목록(v2.838). 조건 · 시각은 그 화면의 ‘이 조건을 알림으로(메일)’ 에서 관리자가 정한다. 결과를 못 읽은 VM 은 목록에 넣지 않고 수만 적는다.' },
  { id: 'asset-mail', label: '인프라 자산 주간 메일', desc: '법인마다 VM · 가상화 호스트 · 물리 서버 · GPU · 스토리지 · 네트워크 장비 · IP 대장 · IP 스캔 · 백업 · 만료 점검 · 주간 변경 · 전력 엑셀 13개를 압축 파일로 묶어 정한 요일 · 시각에 보낸다(법인 담당자 · 전체 법인 담당자 + 전 법인 요약 한 통). 받는 사람은 특수 기능 › 인프라 자산 주간 메일의 담당자다(여기 수신자는 쓰지 않는다 — ‘통합 관리자’ 는 이 화면의 기본 받는 사람이다).' },
  { id: 'issues', label: '이슈 트래커 알림', desc: '이슈 할당 · 상태 변경 · 댓글(@멘션) · 기한 임박/초과를 그 사람에게(v2.871). 받는 사람은 이슈 › 설정의 ‘사람별 메일 주소’ 다(여기 수신자는 쓰지 않는다). 같은 사람에게 1분 안의 변경은 한 통으로 묶는다. 이 종류를 끄면 이슈 메일이 나가지 않는다.' },
  { id: 'san-storage-report', label: 'SAN 스토리지 성능 월간 보고서', desc: '월간 SAN 스토리지 성능 점검 보고서(판정표 · 상위 어레이 · 주의/이상 항목) — 자급형 HTML 첨부(브라우저에서 PDF 저장). 특수 기능 › SAN 스토리지 성능 › 성능 점검 › 월간 보고서에서 켜고 회차(매달 N일 HH:MM)를 정합니다(v2.950).' },
  { id: 'storage-inspect-report', label: 'PowerScale 주간 점검 보고서', desc: '법인별 PowerScale(아이실론) 주간 점검 결과(20항목 · 이상/주의와 조치 · 확인 불가 · Top 10 노드 편중) — 자급형 HTML 첨부(브라우저에서 PDF 저장). 전체판 · 법인판. 특수 기능 › PowerScale 장비 점검 › 설정(v2.965).' },
  { id: 'ipam-report', label: 'IP 관리 정기 보고', desc: 'IP 관리의 법인별 IP 사용 변화 보고(새 미등록 IP · MAC 변경 · 충돌 의심 · 대역 사용률 · 가득 찬 대역 · 수집 상태) — 전체 종합 한 통 + 받는 사람을 정한 법인마다 한 통(v3.7.0). 기본 매주 일요일 09:00(메인 서버 시각 또는 법인 현지 시각). 받는 사람은 IP 관리 › 설정 › 정기 보고의 전체 종합 · 법인별 받는 사람이다(여기 수신자는 쓰지 않는다 — ‘통합 관리자’ 는 이 화면의 기본 받는 사람이다).' },
  { id: 'disk-bad', label: '디스크 배드 섹터 새 기록', desc: '특수 기능 › 디스크 배드 섹터 분석의 점검(6시간 자동 · 수동)에서 iDRAC 로그에 새로 나온 배드 섹터 계열 기록(PDR46·47·63·64·54·59·57)을 법인별 한 통으로(v3.8.0). 받는 사람은 여기 수신자 + 그 화면 설정의 법인별 담당자. 서버의 첫 점검에서 나온 과거 기록은 보내지 않습니다.' },
  { id: 'svc-status', label: '포탈 서비스 상태', desc: '특수 기능 › 포탈 서비스 상태 모니터링 — 등록부(엣지 포탈 · vCenter · CVP · 스토리지)의 주소:포트 연결이 끊김으로 바뀔 때 · 복구될 때, 그리고 ‘못 잼’ 이 정한 분 넘게 이어질 때(v3.54 — 둘 다 기본 켜짐 · 그 화면 설정에서 끕니다). 지연으로 바뀔 때는 그 화면 설정에서 켭니다. 측정을 꺼 둔 동안은 보내지 않습니다. 같은 확인 주기(1분)의 변화를 법인별 한 통으로 묶고 법인이 많으면 한 통 요약. 받는 사람은 여기 수신자 + 그 화면 설정의 받는 사람. 처음 본 상태 · 데모 데이터는 보내지 않습니다.' },
  { id: 'periodic-report', label: '정기 점검 보고', desc: '특수 기능 › 정기 점검 보고의 일일 · 주간 · 월간 · 분기 보고서(v3.32) — 종합 · 축 요약 · 조치 필요 본문 + 자급형 HTML 보고서 첨부(브라우저에서 PDF 저장). 받는 사람은 그 화면의 일정 · 전달에서 정한다(통합 관리자 = 이 화면의 기본 받는 사람 · 추가 주소 · 법인 담당자는 자기 법인판). 데모 데이터뿐이면 보내지 않는다.' },
  { id: 'cvp-config', label: 'CVP 설정 백업 변경 요약', desc: 'Arista CVP › 설정 백업 — 지난 24시간에 설정이 바뀐 스위치(판 수 · 더한 줄 · 뺀 줄 · 비밀 줄 · 바뀐 구획)와 받지 못한 스위치를 법인별로 하루 한 번(CVP 설정 › 설정 백업의 메일 시각 · 기본 꺼짐, v3.60). 설정 줄은 싣지 않습니다. 바뀐 것이 없으면 보내지 않고, 데모 데이터는 넣지 않습니다.' },
  { id: 'storage-collect', label: '스토리지 수집 실패', desc: '스토리지 장비 수집이 연속으로 실패했을 때(기본 2회 · 인증 실패는 곧바로) 한 통, 다시 수집되면 한 통(v3.90.0). 로그인 · API · 응답 해석이 실패한 장비다 — 포탈 서비스 상태가 끊김으로 판정하고 그 끊김 메일이 켜진 장비는 빼고 보낸다. 받는 사람 · 횟수는 설정 › 스토리지 수집 주기.' },
  { id: 'test', label: '테스트 발송', desc: '설정 화면의 메일 테스트 버튼.' },
]);

const BY_ID = new Map(KINDS.map((k) => [k.id, k]));

export function isKind(id) { return BY_ID.has(String(id || '')); }
export function kindLabel(id) { return BY_ID.get(String(id || ''))?.label || String(id || ''); }

/**
 * 이 종류를 지금 보내야 하는가 + 받는 사람은 누구인가 (순수 — 테스트로 고정).
 *
 * 우선순위: 호출부가 명시한 수신자 > 종류별 수신자 > 기본 수신자.
 * `test` 는 설정 화면에서 수동으로 누르는 것이라 **전역 enabled 만** 보고 종류별 토글은 보지 않는다
 * (테스트를 하려고 종류 토글을 켰다 끄는 것은 번거롭고, 그 토글의 의미와도 다르다).
 *
 * @param {object} cfg  mail.json 설정
 * @param {string} kind
 * @param {string[]|string} [explicitTo] 호출부가 지정한 수신자
 * @returns {{ok:boolean, reason?:string, to:string[], cc:string[]}}
 */
export function resolveRecipients(cfg, kind, explicitTo = null) {
  const empty = { to: [], cc: [] };
  // 2026-12-07(인프라 자산 메일 반증 N8): 건너뛴 사유를 code 로도 싣는다(호출부가 글자로 짐작하지 않게 — 'off' · 'no-smtp' · 'kind-off' · 'no-recipients').
  if (!cfg?.enabled) return { ok: false, code: 'off', reason: '메일 발송이 꺼져 있습니다(설정 › 메일 발송).', ...empty };
  if (!String(cfg?.smtp?.host || '').trim()) return { ok: false, code: 'no-smtp', reason: 'SMTP 서버가 설정되지 않았습니다.', ...empty };

  const per = (cfg.kinds || {})[kind] || {};
  if (kind !== 'test' && per.enabled === false) {
    return { ok: false, code: 'kind-off', reason: `'${kindLabel(kind)}' 메일이 꺼져 있습니다.`, ...empty };
  }
  const list = (v) => (Array.isArray(v) ? v : []).map((s) => String(s).trim()).filter(Boolean);
  const explicit = explicitTo == null ? [] : list(Array.isArray(explicitTo) ? explicitTo : [explicitTo]);
  const to = explicit.length ? explicit : (list(per.to).length ? list(per.to) : list(cfg.defaultTo));
  const cc = explicit.length ? [] : list(per.cc);   // 명시 수신자를 준 호출부는 참조까지 스스로 정한다
  if (!to.length && !cc.length) {
    return { ok: false, code: 'no-recipients', reason: `'${kindLabel(kind)}' 의 받는 사람이 없습니다(종류별 수신자 또는 기본 수신자를 설정하세요).`, ...empty };
  }
  return { ok: true, to, cc };
}

/**
 * 속도 제한 판정 (순수). 최근 1시간 발송 시각 배열을 받아 지금 보내도 되는지 본다.
 * 알림 폭주(수십 대 동시 다운)가 메일 릴레이를 때리는 것을 막는다 — 릴레이가 우리를 차단하면
 * 정작 중요한 메일도 못 나간다.
 */
export function withinRateLimit(sentAtList, limitPerHour, now = Date.now()) {
  const lim = Number(limitPerHour);
  if (!Number.isFinite(lim) || lim <= 0) return true;      // 0/미설정 = 제한 없음
  const cut = now - 3600_000;
  return (sentAtList || []).filter((t) => t > cut).length < lim;
}
