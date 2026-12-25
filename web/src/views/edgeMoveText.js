// 설정 › 담당 엣지 이관(결정 D7) 화면의 순수 판정 · 문구(EdgeMove.jsx — 시험은 edgeMoveText.test.js).

/** 중앙 직접 수집(담당 '') 을 나타내는 고르기 키 — 엣지 이름과 겹치지 않게 NUL 을 넣는다. */
export const CENTRAL = '\u0000central';

/** 장비의 담당 → 고르기 키(대소문자 무시 · '' 는 중앙). 서버 판정(registryCore)과 같은 정규화. */
export function sourceKeyOf(agent) {
  const s = String(agent ?? '').trim().toLowerCase();
  return s ? s : CENTRAL;
}

/** 마지막 연락 시각 → '3분 전' · 모르면 '기록 없음'(0분이 아니다). */
export function agoText(at, now = Date.now()) {
  if (typeof at !== 'number' || !Number.isFinite(at)) return '기록 없음';
  const m = Math.max(0, Math.floor((now - at) / 60_000));
  if (m < 1) return '방금';
  if (m < 60) return `${m}분 전`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}시간 전`;
  return `${Math.floor(h / 24)}일 전`;
}

/** 옮기기 응답 → 결과 문구 줄. 종류마다 옮김 · 건너뜀 · 실패를 따로 적는다(0대 옮김도 숨기지 않는다). */
export function resultText(r) {
  if (!r || typeof r !== 'object') return [];
  if (!Array.isArray(r.results)) return [`옮기지 못했습니다: ${r.reason || '알 수 없는 오류'}`];
  const lines = [`'${r.toText || (r.to ? r.to : '중앙(직접 수집)')}' 로 옮긴 결과`];
  for (const x of r.results) {
    if (x.error) { lines.push(`${x.label}: 실패 — ${x.error}`); continue; }
    const skip = [x.same ? `이미 그 담당 ${x.same}대` : '', x.missing ? `등록부에 없음 ${x.missing}대` : '', x.conflict?.length ? `같은 주소를 새 담당이 이미 가짐 ${x.conflict.length}대(${x.conflict.map((c) => c.name).join(', ')})` : '']
      .filter(Boolean).join(' · ');
    lines.push(`${x.label}: ${x.changed}대 옮김${skip ? ` · 건너뜀 — ${skip}` : ''}`);
    if (x.note) lines.push(`  주의: ${x.note}`);
  }
  if (r.cvpFaultCleanup) lines.push(`CVP 옛 담당의 열린 장애 ${r.cvpFaultCleanup.removed}건을 정리했습니다${r.cvpFaultCleanup.failed ? `(정리하지 못한 CVP ${r.cvpFaultCleanup.failed}대)` : ''}.`);
  if (r.malformed) lines.push(`모양이 틀린 항목 ${r.malformed}개는 무시했습니다.`);
  return lines;
}

/**
 * 고른 장비 중 새 담당이 받지 못하는 종류의 안내 줄(서버 refuseKindFor 와 같은 규칙 — 서버가 다시 판정한다, 이것은 미리 알리기).
 * @param {{kind:string}[]} picked 고른 장비
 * @param {{veeam?:{state:string,reason?:string}, cvp?:{state:string,reason?:string}, vcenter?:{state:string,reason?:string}}|undefined} accepts 새 담당의 받기 상태(중앙이면 undefined)
 * @param {{toCentral?:boolean}} [opt] 새 담당이 중앙이면 true — 법인 관리 vCenter 는 중앙으로 옮기지 않는다
 */
export function acceptNotes(picked, accepts, kindLabel = {}, { toCentral = false } = {}) {
  const kinds = new Set((picked || []).map((d) => d.kind));
  // v3.111 V10: 법인 관리 vCenter 는 중앙 직접으로 옮기지 않는다(서버 refuseKindFor 와 같은 규칙 — 되돌림은 vCenter 설정의 '중앙 관리로 되돌림').
  if (toCentral) return kinds.has('vcenter') ? [`${kindLabel.vcenter || 'vCenter(법인 관리)'}: 옮기지 않습니다 — 중앙 직접으로는 옮기지 않습니다. vCenter 설정의 ‘중앙 관리로 되돌림’ 을 쓰세요(비밀번호를 다시 넣어야 합니다).`] : [];
  if (!accepts) return [];
  const out = [];
  if (kinds.has('vcenter') && accepts.vcenter?.state !== 'ok') out.push(`${kindLabel.vcenter || 'vCenter(법인 관리)'}: 옮기지 않습니다 — ${accepts.vcenter?.reason || '받을 수 없는 엣지입니다.'}`);
  if (kinds.has('veeam') && accepts.veeam?.state !== 'ok') out.push(`${kindLabel.veeam || 'Veeam'}: 옮기지 않습니다 — ${accepts.veeam?.reason || '받을 수 없는 엣지입니다.'}`);
  if (kinds.has('cvp') && accepts.cvp?.state === 'no') out.push(`${kindLabel.cvp || 'CVP'}: 옮기지 않습니다 — ${accepts.cvp.reason}`);
  else if (kinds.has('cvp') && accepts.cvp?.state === 'unknown-version') out.push(`${kindLabel.cvp || 'CVP'}: ${accepts.cvp.reason}`);
  return out;
}

/** 결정 D7 — 지난 이관 표: 작업 기록 action 을 결과 말로(서버 edgeMove.js 의 세 action 과 같은 이름). */
export function historyResultText(action) {
  const a = String(action || '');
  if (a === '담당 엣지 이관 실패') return '실패';
  if (a === '담당 엣지 이관 건너뜀') return '건너뜀';
  if (a === '담당 엣지 이관') return '옮김';
  return a || '—';
}

