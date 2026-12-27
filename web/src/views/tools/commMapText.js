/**
 * commMapText.js — 통신 지도(중앙 ↔ 엣지 시각화)의 **문구·색 판정**(순수, vitest 고정, v2.584).
 *
 * 규칙:
 *  · 서버(`commmap/build.js`)가 `state` + `reasons`(코드)만 주고 문장은 여기서 만든다(v2.553 remedy 규약).
 *    `REASON_TEXT` 의 키 집합은 서버 `REASON_SEVERITY` 와 **1:1** 이어야 한다 — 서버 테스트가 이 파일을
 *    읽어 대조한다(한쪽만 늘면 화면이 코드를 그대로 보여준다).
 *  · **'기록 없음' 을 정상 색으로 칠하지 않는다** — `unknown` 은 회색이고, 이유(재시작 직후 등)를 말한다.
 *  · 입자(흐름)는 **마지막 두 조회 사이에 관측된 통신**만 그린다 — 관측이 없으면 선만 남는다(지어내지 않는다).
 *  · 백틱 금지(BoldText 는 `**강조**` 만 해석한다). 값 인용은 홑화살괄호 ‘ ’.
 */
import { agoText, elapsedText } from './relTime.js';

export const STATE_LABEL = Object.freeze({ ok: '정상', warn: '주의', fail: '장애', disabled: '비활성', unknown: '확인 불가' });
/** 색은 상태의 뜻이다 — `unknown`·`disabled` 는 초록도 빨강도 아니다. */
export const STATE_COLOR = Object.freeze({ ok: '#4ade80', warn: '#fbbf24', fail: '#f87171', disabled: '#475569', unknown: '#94a3b8' });

export const RES_KIND_LABEL = Object.freeze({ vcenter: 'vCenter', storage: '스토리지', sanswitch: 'SAN 스위치', pdu: 'PDU' });
export const RES_KIND_ICON = Object.freeze({ vcenter: '◆', storage: '▣', sanswitch: '⋈', pdu: '⚡' });
export const RES_STATE_LABEL = Object.freeze({
  ok: '수신 정상', stale: '낡음(push 끊김)', pending: '첫 수집 대기', fail: '연결 실패', maintenance: '점검중', disabled: '비활성',
  registered: '등록됨(등록부 기준)',
});
/** 자원 색 — 장비(스토리지·SAN·PDU)는 등록부만 보므로 `registered` 는 중립색이다(정상이라 말하지 않는다). */
export const RES_STATE_COLOR = Object.freeze({
  ok: '#4ade80', stale: '#fbbf24', pending: '#94a3b8', fail: '#f87171', maintenance: '#a78bfa', disabled: '#475569', registered: '#7dd3fc',
});

export const PULL_LABEL = Object.freeze({ ok: '정상', degraded: '저하(1회 실패)', fail: '실패', none: '기록 없음' });
export const PUSH_LABEL = Object.freeze({ ok: '수신 중', stale: '낡음', rejected: '거부됨', none: '기록 없음' });

/**
 * 사유 코드 → {title, fix}. ⚠ 서버 `REASON_SEVERITY` 와 키 집합 동일(테스트 대조). 문구에 ` — ` 3단 금지.
 */
export const REASON_TEXT = Object.freeze({
  'disabled': { title: '등록부에서 비활성으로 둔 엣지입니다.', fix: '수집이 필요하면 설정 › 엣지·원격 › 수집 서버(원격)에서 활성으로 바꾸세요.' },
  'pull-fail': { title: '중앙이 이 엣지의 export 를 당기지 못하고 있습니다(연속 실패).', fix: '엣지 포탈이 떠 있는지, 중앙에서 그 주소·포트가 열려 있는지 확인하세요. 통신 점검 화면이 어느 단계에서 막혔는지 보여줍니다.' },
  'pull-auth': { title: '중앙이 보낸 수집 토큰을 엣지가 거부했습니다(401/403).', fix: '포탈 점검 › 토큰 점검에서 중앙 등록값과 엣지 저장값을 대조하세요. 다시 눌러도 같은 결과입니다.' },
  'pull-degraded': { title: '직전 pull 한 번이 실패했습니다(직전 데이터를 유지 중).', fix: '다음 주기에서 회복되면 정상으로 돌아옵니다. 두 번 연속 실패하면 장애로 바뀝니다.' },
  'pull-none': { title: '중앙이 이 엣지를 아직 당긴 기록이 없습니다.', fix: '중앙이 방금 재시작했으면 한 주기 안에 채워집니다. 그 뒤에도 비어 있으면 등록 URL 을 확인하세요.' },
  'pull-edge-registry': { title: '엣지가 자기 iDRAC 등록부(idrac.json)를 읽지 못해 export 를 거절했습니다(503).', fix: '중앙은 직전에 받은 서버·전력을 유지합니다. 그 엣지 설정 폴더의 손상 보존본(idrac.json.corrupt.시각)을 되돌리거나 엣지에서 iDRAC 서버를 다시 저장하세요.' },
  'pull-identity': { title: '이 URL 에 응답한 엣지의 이름이 등록 항목과 다릅니다.', fix: '포트포워딩이 다른 엣지로 가거나 자기등록 URL 이 중계 엣지를 가리킵니다. 수집 서버 진단 모달을 여세요.' },
  'push-rejected': { title: '이 이름으로 온 push 가 마지막 정상 수신 뒤에 거부됐습니다.', fix: '거부 종류(토큰 불일치·목 차단·소유권 충돌)를 상세에서 보세요. 개별 토큰 엣지는 그 토큰으로 확인된 거부만 판정에 쓰고, 공유 토큰 엣지의 거부는 이름이 검증되지 않은 값입니다.' },
  'push-stale': { title: '엣지 → 중앙 push 가 평소 간격보다 오래 끊겼습니다.', fix: '엣지 로그 화면에서 push 워커의 마지막 실패 사유를 보세요. 중앙 화면은 그동안 낡은 값을 보여줍니다.' },
  'push-none': { title: '엣지 → 중앙 push 수신 기록이 없습니다(위임 자원도 없음).', fix: '위임 자원이 없는 엣지는 push 가 없어도 이상이 아닙니다. 수신 통계는 중앙 재시작 시 초기화됩니다.' },
  'push-none-expected': { title: '위임 자원이 있는데 엣지 → 중앙 push 수신 기록이 없습니다.', fix: '중앙 재시작 직후면 첫 push 를 기다리세요. 계속 비어 있으면 엣지의 CENTRAL_URL·CENTRAL_TOKEN 과 엣지 로그를 확인하세요.' },
  'push-claimed-only': { title: '개별 토큰으로 확인된 push 가 없습니다(위임 자원도 없음). 같은 이름의 공유 토큰 요청은 있지만 판정에 넣지 않았습니다.', fix: '이 엣지는 개별 토큰으로 확인된 적이 있어 그 토큰의 요청만 판정에 씁니다. 토큰을 막 적용했다면 다음 push 에서 풀립니다. 이어지면 엣지가 아직 공유 토큰으로 올리고 있거나 다른 곳에서 같은 이름을 쓰는 것일 수 있습니다 — 설정 › 엣지 토큰 맞추기에서 이 엣지의 토큰 상태를 확인하세요.' },
  'push-claimed-only-expected': { title: '위임 자원이 있는데 개별 토큰으로 확인된 push 가 없습니다. 같은 이름의 공유 토큰 요청은 있지만 판정에 넣지 않았습니다.', fix: '이 엣지는 개별 토큰으로 확인된 적이 있어 그 토큰의 요청만 판정에 씁니다. 토큰을 막 적용했다면 다음 push 에서 풀립니다. 이어지면 엣지가 아직 공유 토큰으로 올리고 있거나 다른 곳에서 같은 이름을 쓰는 것일 수 있습니다 — 설정 › 엣지 토큰 맞추기에서 이 엣지의 토큰 상태를 확인하세요.' },
  'link-fail': { title: '통신 점검(중앙 → 엣지)의 최신 판정이 실패입니다.', fix: '통신 점검 화면에서 막힌 단계(DNS·TCP·TLS·HTTP·인증)를 확인하세요.' },
  'edge-report-stale': { title: '엣지가 올린 통신 점검 보고가 오래됐습니다.', fix: '엣지의 점검 워커가 멈췄거나 개별 토큰이 아닙니다(공유 토큰은 이 보고를 올릴 수 없습니다).' },
  'mock': { title: '이 엣지는 목(데모) 데이터로 응답하고 있습니다.', fix: '운영 엣지라면 DATA_SOURCE 설정을 확인하세요. 목 엣지의 push 는 중앙이 차단합니다.' },
  'puller-off': { title: '중앙의 수집 서버 pull 주기가 0(꺼짐)입니다.', fix: 'COLLECTOR_PULL_INTERVAL_MS 를 확인하세요. 꺼져 있으면 중앙 → 엣지 방향은 측정되지 않습니다.' },
});
export const REASON_CODES = Object.freeze(Object.keys(REASON_TEXT));

import { numOrNull as num } from '../../numOrNull.js'; // v2.618(ARCH-6): 사본 대신 웹 코어
export { num };

export const ageText = (ts, now = Date.now()) => agoText(ts, now, { dash: '없음', subMinute: 'seconds' });
export const durText = (ms) => elapsedText(ms, { dash: '—', subMinute: 'seconds' });
/**
 * 상세 패널의 pull 시각 행 — 라벨·값·부가 설명(v2.604 감사 WEB2604-03).
 * 실패·저하 중인 엣지의 `at` 은 마지막 시도가 아니라 **마지막 정상 pull** 시각이다(v2.548 H5). 한 번도 성공하지
 * 못한 엣지는 v2.601 부터 at 이 null 이고 `neverOk` 가 붙는다 — 예전 부가 설명 '그 전 성공이 없으면 첫 실패 시각'
 * 은 더는 일어나지 않는 경우를 말하고 있었다. 그때는 '성공한 pull 없음' 이라고 말한다.
 */
export function pullAtRow(pull, now = Date.now()) {
  const failing = pull?.state === 'fail' || pull?.state === 'degraded';
  const at = num(pull?.at);
  const hasAt = at != null && at > 0;
  if (!failing) return { label: '마지막 pull', value: hasAt ? ageText(at, now) : '기록 없음', note: '' };
  if (!hasAt) {
    return { label: '마지막 정상 pull', value: pull?.neverOk ? '성공한 pull 없음' : '기록 없음',
      note: pull?.neverOk ? '이 엣지에서 pull 이 한 번도 성공하지 않았습니다 · 재시도는 주기마다 계속됩니다' : '재시도는 주기마다 계속됩니다' };
  }
  return { label: '마지막 정상 pull', value: ageText(at, now), note: '재시도는 주기마다 계속됩니다' };
}
/** 기간(길이) 표기 — ‘N초 전’ 이 아니라 ‘N초’ 다(주기·경계처럼 시점이 아닌 값에 쓴다). null 은 ‘—’. */
export function spanText(ms) {
  const n = num(ms);
  if (n == null || n < 0) return '—';
  // v3.131.1: 단위는 **반올림한 뒤의 값**으로 가른다 — 59.6초가 ‘60초’, 59분 59초가 ‘60.0분’, 23시간 59분이 ‘24.0시간’ 으로 나왔다
  //   (관측 간격은 지터가 섞인 평균이라 경계 바로 아래 값이 흔하다). 소수 첫째 자리가 0 이면 떼어 적는다(‘5.0분’ → ‘5분’).
  const s = Math.round(n / 1000);
  if (s < 60) return `${s}초`;
  const m = Math.round(n / 6_000) / 10;
  if (m < 60) return `${Number.isInteger(m) ? m : m.toFixed(1)}분`;
  const h = Math.round(n / 360_000) / 10;
  return `${Number.isInteger(h) ? h : h.toFixed(1)}시간`;
}

/** 바이트 — ⚠ null 은 '0 B' 가 아니라 '—' 다(측정값 규약). */
export function bytesText(b) {
  const n = num(b);
  if (n == null) return '—';
  // v3.131.1: 단위는 **반올림한 뒤에** 고른다(spanText 와 같은 규칙) — 1023.6 이 ‘1024 B’ · 1048575 가 ‘1024.0 KB’ 로 보였다.
  if (Math.round(n) < 1024) return `${Math.round(n)} B`;
  if (Number((n / 1024).toFixed(1)) < 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (Number((n / 1024 ** 2).toFixed(1)) < 1024) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

/**
 * 거부 줄 아래 한 줄 — 이 거부의 이름이 확인된 것인가(v3.131.1). 서버가 개별 토큰으로 확인된 근거로 판정했으면 `rejects.unverified:false`.
 * 예전에는 늘 '검증되지 않은 값' 이라고만 적었다(판정도 늘 섞인 값이었다).
 */
export function rejectNameNote(rejects) {
  if (!rejects) return '';
  return rejects.unverified === false
    ? '이 엣지의 개별 토큰으로 온 요청이 거부된 것입니다(이름 확인됨).'
    : '거부된 요청의 엣지 이름은 검증되지 않은 값입니다.';
}

/**
 * 판정에서 **뺀** 미검증 기록 한 줄(v3.131.1 — `push.claimed`). 없으면 ''.
 * 개별 토큰으로 확인된 근거가 있는 엣지는 그것만으로 판정한다 — 같은 이름을 주장한 공유 토큰 요청(거부 · 수신)은 판정에 넣지 않고 여기서 수와 시각을 밝힌다.
 */
export function pushClaimedText(push, now = Date.now()) {
  const c = push?.claimed;
  if (!c) return '';
  const bits = [];
  const rej = num(c.rejects);
  if (rej != null && rej > 0) bits.push(`거부 ${rej}건${num(c.lastRejectAt) ? `(마지막 ${ageText(c.lastRejectAt, now)})` : ''}`);
  const pushed = !!num(c.lastPushAt);
  if (pushed) bits.push(`수신(마지막 ${ageText(c.lastPushAt, now)})`);
  if (!bits.length) return '';
  const head = `같은 이름을 쓴 공유 토큰 요청 ${bits.join(' · ')}은 판정에 넣지 않았습니다. 이 엣지는 개별 토큰으로 확인된 요청만으로 판정합니다.`;
  // 반증 4차 H1(재현): 확인된 push 가 하나도 없으면(state 'none' — 개별 토큰으로는 가져가기만 했다) 화면의 수신 누계는 '—' 이고 경로 표도 없다 —
  //   예전 문구는 그때도 '수신 누계와 경로 표의 횟수에는 그 수신도 들어 있습니다' 로 끝났다(틀린 말). 그 상태는 엣지 자신이 아직 공유 토큰으로 올리는 것일 수 있다
  //   (개별 토큰을 막 적용했거나 엣지에 적용되지 않았다) — 가능성과 볼 곳을 적는다(원인을 단정하지 않는다).
  if (push?.state === 'none') return `${head} 확인된 push 는 아직 없습니다. 엣지 자신이 아직 공유 토큰으로 올리는 것일 수 있습니다(개별 토큰 적용 직후이거나 엣지에 적용되지 않은 경우) — 설정 › 엣지 토큰 맞추기에서 확인하세요.`;
  // 수신 누계 · 경로 표의 횟수 · 바이트는 이름 단위 합이다 — 판정에서만 뺐다는 것을 같이 적는다(숫자가 서로 어긋나 보이지 않게). 화면이 누계를 그릴 때만
  //   (없으면 '—' 이다), 그리고 '섞여 있을 수 있다' 로 — 별칭(대소문자만 다른 이름)의 행은 누계에 들어 있지 않다.
  return `${head}${pushed && num(push?.pushes) > 0 ? ' 수신 누계와 경로 표의 횟수는 이름 단위 합이라 그 수신이 섞여 있을 수 있습니다.' : ''}`;
}

/**
 * push 상태 글자(상세 · 한 줄 요약 공용). 반증 4차 H1: 확인된 push 는 없는데 같은 이름의 공유 토큰 요청(판정에서 뺀 것)이 있으면 '기록 없음' 이 아니다 —
 * 기록은 있고 **확인된 것이 없다**. 서버 사유 `push-claimed-only`(`-expected`) 와 같은 조건이다.
 */
export function pushStateLabel(push) {
  if (push?.state === 'none' && push.verified === true && push.claimed) return '확인된 수신 없음';
  return PUSH_LABEL[push?.state] || '—';
}

/**
 * ‘확인 불가’ 카드의 한 줄(v3.131.1 반증 5차 R3 — 재현): 고정 글자 ‘기록 없음(재시작 직후 등)’ 은 확인 불가 엣지의 push 쪽에 **판정에서 뺀 요청만 있는** 상태일 때도 그대로 나왔다
 *  (상세는 ‘확인된 수신 없음’ 인데 카드는 기록이 없다고 했다). 확인 불가 엣지의 사유를 보고 고른다 — 원인은 단정하지 않는다.
 *  ⚠ 반증 6차 F1: 처음 문구는 ‘판정에서 뺀 요청**만** 있음’ 이었다 — 틀린 말이다. push 가 없는데 ‘확인된 엣지’ 가 되는 길은 **확인된 가져가기(GET)** 뿐이라
 *    (`commmap/pushEvidence.js`) 그 엣지에는 정의상 확인된 요청이 있다. 없는 것은 확인된 **수신(push)** 이다.
 */
export function unknownMeta(edges) {
  const un = (Array.isArray(edges) ? edges : []).filter((e) => e && e.state === 'unknown');
  const claimedOnly = un.filter((e) => Array.isArray(e.reasons) && e.reasons.some((r) => r === 'push-claimed-only' || r === 'push-claimed-only-expected')).length;
  if (!claimedOnly) return '기록 없음(재시작 직후 등)';
  if (claimedOnly === un.length) return '확인된 수신 없음(판정에서 뺀 요청 있음)';
  return `기록 없음 · 그중 ${claimedOnly}곳은 판정에서 뺀 요청 있음`;
}

/** 엣지 한 줄 요약(툴팁·상세 머리말). */
export function edgeSummary(e, now = Date.now()) {
  if (!e) return '';
  const parts = [`${STATE_LABEL[e.state] || e.state}`];
  parts.push(`pull ${PULL_LABEL[e.pull?.state] || '—'}${e.pull?.at ? ` (${ageText(e.pull.at, now)})` : ''}`);
  parts.push(`push ${pushStateLabel(e.push)}${e.push?.lastAt ? ` (${ageText(e.push.lastAt, now)})` : ''}`);
  if (e.resourceCounts?.total) parts.push(`위임 ${e.resourceCounts.total}개`);
  return parts.join(' · ');
}

/** 자원 한 줄(툴팁). vCenter 는 스냅샷 상태, 장비는 등록부 기준임을 밝힌다. */
export function resourceSummary(r, now = Date.now()) {
  if (!r) return '';
  const kind = RES_KIND_LABEL[r.kind] || r.kind;
  const st = RES_STATE_LABEL[r.state] || r.state;
  const bits = [`${kind} ${r.name}`, st];
  if (r.kind === 'vcenter') {
    if (r.receivedAt) bits.push(`마지막 수신 ${ageText(r.receivedAt, now)}`);
    if (r.hosts != null || r.vms != null) bits.push(`호스트 ${r.hosts ?? '—'} · VM ${r.vms ?? '—'}`);
    if (r.agentMismatch) bits.push(`담당 등록 ‘${r.remoteAgent}’ 인데 실제 push 는 ‘${r.collectedBy}’`);
  } else if (r.type) bits.push(r.type);
  return bits.join(' · ');
}

/** 결정(56~75 남긴 것) 63 ③: 상태가 정상(ok)인데 한 방향(pull 또는 push) 기록이 없는(info 사유) 엣지 수. */
export function oneWayNoRecordCount(edges) {
  return (Array.isArray(edges) ? edges : []).filter((e) => e && e.state === 'ok' && Array.isArray(e.reasons) && !e.reasons.includes('push-claimed-only') && e.reasons.some((r) => r === 'pull-none' || r === 'push-none')).length;
}

/**
 * 정상 엣지 중 ‘확인된 수신 없음’(사유 push-claimed-only) 수 — **한 방향 기록 없음과 따로 센다**(반증 8차 G2 — 재현).
 *  4차 수정(H1)이 이 사유를 ‘한 방향 기록 없음’ 에 넣어, 머리말이 그 엣지를 ‘한 방향 기록 없음 · 이상이 아닙니다’ 라고 했다 — 그 방향에 요청은 **왔고**
 *  판정에서 뺐을 뿐이며(상세 · 카드는 ‘확인된 수신 없음’), 이상이 아니라고 단정할 수도 없다(엣지가 아직 공유 토큰으로 올리거나 다른 곳이 그 이름을 쓰는 경우).
 *  ‘정상 N곳’ 의 수는 어느 쪽으로 세든 같다 — 확인되지 않은 요청이 그 수를 바꾸지 못한다는 4차의 불변식은 그대로다.
 */
export function claimedOnlyOkCount(edges) {
  return (Array.isArray(edges) ? edges : []).filter((e) => e && e.state === 'ok' && Array.isArray(e.reasons) && e.reasons.includes('push-claimed-only')).length;
}

/**
 * 상단 배너 — 화면이 '지금 무엇을 보고 있는가' 를 한 번만 말한다(패널마다 반복 금지, v2.509).
 * 우선순위: 수집 서버 0 → 전부 unknown(재시작 직후) → 장애 있음 → 주의 있음 → 정상.
 */
/**
 * 화면에 적을 사유 목록(v3.131.1 화면 확인에서 재현): pull 주기가 꺼진 중앙에서는 서버가 사유 ‘puller-off’ 와 ‘pull-none’ 을 함께 준다 —
 *  ‘pull-none’ 의 조치(‘방금 재시작했으면 한 주기 안에 채워집니다’)는 주기가 꺼져 있으면 틀린 말이다. 원인(‘puller-off’)이 이미
 *  ‘중앙 → 엣지 방향은 측정되지 않습니다’ 를 말하므로 그 줄만 뺀다(판정 · 집계는 서버 사유 그대로 — 화면의 문장만 고른다).
 */
export function displayReasons(reasons) {
  const list = Array.isArray(reasons) ? reasons : [];
  return list.includes('puller-off') ? list.filter((r) => r !== 'pull-none') : list;
}

/**
 * ‘전부 확인 불가’ 안내의 pull · push 절(v3.131.1 반증 5차 화면 확인에서 재현): pull 주기가 **꺼져 있으면**(0) ‘한 주기(0초) 안에 채워진다’ 고 적혔다 — 채워지지 않는다.
 *  꺼짐(0 이하 — 서버 `commmap/build.js` 의 꺼짐 판정과 같은 경계) · 못 읽음(null) · 켜짐을 가른다(못 읽은 값은 0 이 아니다 — 주기 숫자를 지어내지 않는다).
 *  ⚠ 반증 6차 F3: 꺼짐 문장은 ‘pull 기록은 채워지지 않습니다’ 였다 — 수동 수집 · 수집 서버 등록 직후의 한 번(`pullNow`)은 주기가 꺼져 있어도 기록을 남긴다. **주기 수집으로는** 안 채워진다.
 */
export function unknownFillText(pullIntervalMs) {
  const n = num(pullIntervalMs);
  const push = 'push 기록은 각 엣지의 다음 push 에 채워집니다';
  if (n != null && n <= 0) return `중앙의 엣지 pull 주기가 꺼져 있어 주기 수집으로는 pull 기록이 채워지지 않습니다. 중앙이 재시작한 직후면 ${push}.`;
  // 1초 미만은 주기 글자가 ‘0초’ 가 된다(spanText 는 초로 반올림) — 숫자를 적지 않는다(설정이 5초 아래를 받지 않아 지금은 닿지 않는 방어 · 반증 7차 관찰).
  if (n == null || n < 1000) return `중앙이 재시작한 직후면 pull 기록은 다음 pull 주기에, ${push}.`;
  return `중앙이 재시작한 직후면 pull 기록은 한 주기(${spanText(n)}) 안에 채워지고 ${push}.`;
}

export function headerNote(data, now = Date.now()) {
  if (!data) return { tone: 'muted', text: '' };
  const c = data.counts || {}; const by = c.byState || {};
  if (!c.edges) return { tone: 'muted', text: '등록된 수집 서버(엣지)가 없습니다. 설정 › 엣지·원격 › 수집 서버(원격)에서 엣지를 등록하면 이 지도에 나타납니다. 중앙이 직접 수집하는 자원은 허브 옆에 표시됩니다.' };
  const bits = [];
  if (by.fail) bits.push(`**장애 ${by.fail}곳**`);
  if (by.warn) bits.push(`주의 ${by.warn}곳`);
  if (by.unknown) bits.push(`확인 불가 ${by.unknown}곳`);
  if (by.disabled) bits.push(`비활성 ${by.disabled}곳`);
  const live = (by.ok || 0) + (by.warn || 0) + (by.fail || 0);
  // 반증 7차 G1(재현 — 예전부터 있던 것): ‘엣지 N곳 전부 · 모두’ 의 N 이 **비활성 엣지까지** 셌다 — 비활성 1 + 확인 불가 1 이 ‘엣지 2곳 전부 확인 불가’,
  //   비활성 1 + 정상 2 가 ‘엣지 3곳 모두 정상’, **전부 비활성** 이 초록 ‘모두 pull·push 가 정상’ 이었다. 비활성은 정상에도 장애에도 넣지 않는다(서버 EDGE_STATES 의 계약) —
  //   ‘전부 · 모두’ 는 활성 엣지만 세고 비활성은 따로 적는다.
  const off = by.disabled || 0;
  const active = Math.max(0, c.edges - off);
  const scope = off ? `활성 엣지 ${active}곳(비활성 ${off}곳 제외)` : `엣지 ${active}곳`;
  let text;
  if (live === 0 && by.unknown) text = `${scope} 전부 ‘확인 불가’ 입니다 — ${unknownFillText(data.hub?.pullIntervalMs)} 그 뒤에도 비어 있으면 등록 URL·토큰을 보세요.`;
  else if (by.fail) text = `엣지 ${c.edges}곳 중 ${bits.join(' · ')}. 장애 엣지의 법인은 중앙 화면이 **낡은 값**을 보여주고 있을 수 있습니다 — 노드를 눌러 어느 방향이 막혔는지 보세요.`;
  else if (by.warn || by.unknown) text = `엣지 ${c.edges}곳 중 ${bits.join(' · ')}. 노드를 누르면 사유와 조치가 나옵니다.`;
  else if (off && !active) text = `엣지 ${off}곳이 모두 비활성입니다 — 등록부에서 비활성으로 둔 엣지는 이 지도의 판정 대상이 아닙니다. 수집이 필요하면 설정 › 엣지·원격 › 수집 서버(원격)에서 활성으로 바꾸세요.`;
  else {
    // 결정(56~75 남긴 것) 63 ③: '정상' 엣지 중 한 방향 기록 없음(info — pull-none · push-none)은 정상과 따로 센다(판정은 그대로 — 이상 아님, 문구만).
    //   반증 8차 G2: ‘확인된 수신 없음’(push-claimed-only)은 그 옆에 **따로** 센다 — 기록이 없는 것이 아니고, 이상이 아니라고 말하지도 않는다.
    const oneWay = oneWayNoRecordCount(data.edges);
    const claimed = claimedOnlyOkCount(data.edges);
    if (oneWay || claimed) {
      const counts = [`정상 ${Math.max(0, (by.ok || 0) - oneWay - claimed)}곳`, oneWay ? `한 방향 기록 없음 ${oneWay}곳` : '', claimed ? `확인된 수신 없음 ${claimed}곳` : ''].filter(Boolean).join(' · ');
      const notes = [oneWay ? '한 방향 기록 없음은 이상이 아닙니다' : '', claimed ? '확인된 수신 없음은 그 엣지의 토큰으로 확인된 push 가 없고 같은 이름의 공유 토큰 요청은 판정에 넣지 않았다는 뜻입니다' : ''].filter(Boolean).join(' · ');
      const hint = claimed ? '노드를 누르면 사유와 조치가 나옵니다' : '노드를 누르면 어느 방향인지 나옵니다';
      text = `${scope} — ${counts}입니다(${notes} — ${hint} · 마지막 조회 ${ageText(data.at, now)}).`;
    } else text = `${scope} 모두 pull·push 가 정상입니다(마지막 조회 ${ageText(data.at, now)}).`;
  }
  if (c.unassigned) text += ` 담당 엣지를 알 수 없는 자원 ${c.unassigned}개는 그래프에 붙이지 않고 아래 목록에 두었습니다.`;
  return { tone: by.fail ? 'red' : (by.warn || by.unknown) ? 'amber' : (off && !active) ? 'muted' : 'green', text };
}

/**
 * 두 조회 사이의 통신 관측(입자 흐름 근거). ⚠ 첫 조회는 비교 대상이 없어 **전부 false** 다 — 그것이 정직하다.
 *  pull: pull.at 이 바뀌었다(중앙이 그 사이 엣지를 당겼다)  push: pushes 가 늘었다(엣지가 올렸다)
 */
export function activityOf(prev, cur) {
  const out = {};
  if (!cur) return out;
  for (const e of cur.edges || []) {
    const p = prev?.edges?.find?.((x) => x.id === e.id) || null;
    out[e.id] = {
      pull: !!(p && e.pull?.at != null && p.pull?.at != null && e.pull.at !== p.pull.at) || !!(p && p.pull?.at == null && e.pull?.at != null),
      push: !!(p && num(e.push?.pushes) != null && num(p.push?.pushes) != null && e.push.pushes > p.push.pushes),
    };
  }
  return out;
}

/** 범례·각주(표 아래 1회). */
export const LEGEND_NOTES = Object.freeze([
  '선 두 가닥: 바깥쪽이 **중앙 → 엣지 pull**(수집 서버 export, 주기는 서버 설정), 안쪽이 **엣지 → 중앙 push**(인벤토리·스토리지·SAN·PDU 등). 색은 그 방향의 상태입니다.',
  '흐르는 점은 **마지막 두 조회(15초) 사이에 관측된 통신**만 그립니다. 점이 없어도 통신이 없다는 뜻은 아닙니다(주기가 15초보다 길 수 있습니다).',
  '바깥 링의 vCenter 색은 스냅샷 상태(수신 정상·낡음·대기·실패)이고, 스토리지·SAN·PDU 는 **등록부 기준**이라 정상이라는 뜻이 아닙니다.',
  '수신 통계·pull 상태는 중앙 메모리에만 있어 **중앙 재시작 시 초기화**됩니다. 그때 ‘확인 불가’ 는 장애가 아닙니다.',
]);
