/**
 * 통신 경로 점검(net-path · v3.88) 화면 문구 · 표시 판정(순수 — 판정 자체는 서버 netpath/core.js 하나, 여기는 글자 · 색만).
 * 못 읽은 값은 '—'(0 이 아니다) · 값이 없으면 단위를 붙이지 않는다.
 */
import { numOrNull } from '../../numOrNull.js';
import { TONE, countText } from './cvpFlowText.js';
import { agoText } from './relTime.js';

export const NP_RANGES = Object.freeze([['1h', '1시간'], ['6h', '6시간'], ['24h', '24시간'], ['7d', '7일']]);
export const NP_DAYS = Object.freeze([['1', '오늘'], ['7', '7일'], ['30', '30일']]);
export const TYPE_LABEL = Object.freeze({ vm: 'VM', host: 'ESXi 호스트', bm: '베어메탈' });
export const typeText = (t) => TYPE_LABEL[t] || t || '—';

export const NP_NOTE = '서버를 고르면 **이 서버가 누구와 얼마나 주고받았는지**(스위치 흐름 기록)와, 상대를 고르면 **그 사이 경로의 스위치 포트마다 드롭 · 오류가 늘었는지**를 보여 줍니다. '
  + '새로 수집하지 않고 이미 모은 자료(CVP 흐름 · 경로 추적 · 포트 표본 · ESXi vmnic · 게스트 스캔 · 베어메탈 사용률)를 잇습니다.';
export const PORT_COUNTER_NOTE = '포트 값은 그 포트를 지나는 **모든 트래픽의 합**입니다 — 이 두 서버 사이 대화만의 값이 아닙니다. 받음 = 스위치가 그 포트로 받다 버리거나 오류난 것(In) · 보냄 = 그 포트로 내보내다 버린 것(Out).';
export const FLEET_NOTE = '스위치 포트 일별 합(링크 품질과 같은 창)에서 드롭 · 오류가 늘어난 포트를 고르고, 그 포트에서 배운 MAC 을 vCenter 의 VM · 호스트 NIC 와 맞춰 **그 포트를 쓰는 서버**를 붙였습니다. '
  + '스위치 사이 포트와 MAC 을 많이 배운 포트(지나는 곳 — 등록부 밖 스위치 · 묶음 링크)는 지나는 서버가 너무 많아 이름을 늘어놓지 않습니다. '
  + '다만 LLDP 이웃이 없거나 LLDP 를 못 읽은 포트에서 배운 MAC 이 모두 한 ESXi 호스트의 VM 과 그 호스트 NIC 이면 가상화 호스트 포트로 보고 서버를 늘어놓습니다(인벤토리로 판정). '
  + '베어메탈 NIC MAC 은 인벤토리에 없어 **이름 모르는 MAC** 으로 셉니다.';

/** 포트 칸 이름(서버 netpath/core.js FIELDS 와 같은 이름) → 글자. */
const FIELD_LABEL = Object.freeze({ inDrop: '받음 드롭', outDrop: '보냄 드롭', inErr: '받음 오류', outErr: '보냄 오류' });
/** 못 읽은 칸 이름들 → 짧은 글자(드롭 두 칸이면 '드롭' · 오류 두 칸이면 '오류' · 그 밖은 칸 이름). */
export function missingText(missing) {
  const m = Array.isArray(missing) ? missing.filter((k) => Object.hasOwn(FIELD_LABEL, k)) : [];
  if (!m.length) return '';
  const has = (k) => m.includes(k);
  if (m.length === 2 && has('inDrop') && has('outDrop')) return '드롭';
  if (m.length === 2 && has('inErr') && has('outErr')) return '오류';
  return m.map((k) => FIELD_LABEL[k]).join(' · ');
}

/**
 * 포트 판정 → { label, tone, title }. st 가 없으면(그 쪽 포트 없음) null.
 *   missing = 기간 내내 값이 없는 칸(받음 드롭 · 보냄 드롭 · 받음 오류 · 보냄 오류) — 읽은 칸이 0 이어도 '0' 이라 하지 않는다(반증 2회차 R2-1).
 *   down = 표본이 없고 포트 표가 링크 내려감 — '표본 없음' 과 가른다(점검 A N3). sparse = 표본이 기간을 덮는 비율이 낮다(점검 A N5).
 */
export function portStateText(st) {
  if (!st) return null;
  const smp = numOrNull(st.samples) ?? 0;
  const miss = missingText(st.missing);
  const cover = numOrNull(st.cover);
  const tail = (st.partial ? ` · 값이 있는 표본 드롭 ${countText(st.dropN)} · 오류 ${countText(st.errN)} / 전체 ${countText(smp)}` : '')
    + (st.truncated ? ' · 표본 상한에 닿아 가장 최근 표본까지만 더했습니다(기간 전체 합보다 작을 수 있음)' : '')
    + (st.lateStart ? ' · 기간 앞부분에 표본이 없습니다(수집 시작 · 실패 · 보관 기간) — 그 구간의 드롭 · 오류는 모릅니다' : '')
    + (st.lateEnd ? ' · 기간 끝부분(마지막 표본 뒤)에 표본이 없습니다(수집이 멈춤 · 링크 내려감 등) — 그 구간의 드롭 · 오류는 모릅니다' : '')
    // v3.88 재설계 A: 덮음은 표본이 실제로 덮은 시간으로 잰다 — 옛 표본(간격을 기록하기 전)이 섞이면 서버가 coverEstimated 를 단다(추정이라고 밝힌다).
    //   빈 구간의 원인은 단정하지 않는다(수집 실패 · 링크 내려감 모두 표본이 없다 — 반증 4회차 D5)
    + (st.sparse ? ` · 표본이 기간의 ${cover == null ? '일부' : `약 ${Math.round(cover * 100)}%`}만 덮습니다${st.coverEstimated ? '(간격을 기록하기 전 표본이 섞여 추정)' : '(표본이 없는 구간이 있음 — 수집 실패 · 링크 내려감 등)'} — 그 구간의 드롭 · 오류는 모릅니다` : '')
    // 덮음 부족이 아니어도 추정 몫이 있으면 밝힌다(반증 5회차 E6 — 간격을 기록하기 전 표본은 앞뒤 간격으로 추정했다)
    + (!st.sparse && st.coverEstimated ? ' · 일부 표본은 간격을 기록하기 전이라 기간을 덮었는지는 앞뒤 표본 간격으로 추정했습니다' : '')
    // 지금 링크가 내려가 있음(표본이 있어도 — 반증 4회차 D4) · 살아 있는 묶음의 멤버면 대역폭만 줄었다
    + (st.linkDown && smp > 0 ? ` · 포트 표가 지금 링크가 내려가 있다고 합니다${st.oper ? `(${st.oper})` : ''} — 이 포트로는 지금 통신하지 않습니다(위의 합은 내려가기 전 표본)` : '')
    + (st.downNow ? ` · 묶음 멤버의 링크가 지금 내려가 있습니다${st.oper ? `(${st.oper})` : ''} — 묶음의 대역폭이 줄어 있습니다` : '');
  switch (st.state) {
    // v3.88 반증 3회차 N2: 묶음 멤버가 아닌 포트가 내려가 있으면 '못 읽음 + 링크 내려감' — 그 포트로는 지금 통신하지 않는다(초록으로 두지 않는다)
    case 'unread': return st.linkDown
      ? { label: '링크 내려감', tone: TONE.amber, title: `표본이 없고 포트 표가 링크가 내려가 있다고 합니다${st.oper ? `(${st.oper})` : ''} — 이 포트로는 지금 통신하지 않습니다. 위치 · 경로 자료가 오래됐을 수도 있습니다(서버를 옮겼거나 NIC 가 바뀜). 0 이 아닙니다.` }
      : { label: '표본 없음', tone: TONE.dim, title: '이 기간에 이 포트의 표본이 없습니다 — 수집 실패 · 보관 기간 밖 · 포트 이름 불일치 중 하나입니다. 0 이 아닙니다.' };
    case 'down': return { label: '멤버 링크 내려감', tone: TONE.dim, title: `묶음 멤버의 표본이 없고 포트 표가 링크가 내려가 있다고 합니다${st.oper ? `(${st.oper})` : ''} — 내려간 멤버로는 트래픽이 지나지 않아 드롭 · 오류를 판정하지 않습니다. 묶음의 대역폭이 줄어 있습니다.` };
    case 'novalue': {
      // 지금 링크가 내려간 포트는 칸 글자에도 밝힌다(점검 B5-4 — 판정 머리 글자가 말하는 내려간 포트를 표에서 찾을 수 없었다)
      if (st.linkDown) return { label: `${miss || '값'} 없음 · 링크 내려감`, tone: TONE.amber, title: `표본 ${countText(smp)}개${miss ? `에서 ${miss} 값은 한 번도 없습니다` : '가 있지만 드롭 · 오류 값이 한 번도 없습니다'}.${tail}` };
      if (miss) return { label: `${miss} 값 없음`, tone: TONE.dim, title: `표본 ${countText(smp)}개에서 읽은 칸은 늘지 않았지만 ${miss} 값은 한 번도 없습니다(그 값을 수집하지 않는 엣지 판 · 장비가 주지 않음) — 그 칸이 0 이라는 뜻이 아닙니다.${tail}` };
      return { label: '값 없음', tone: TONE.dim, title: `표본 ${countText(smp)}개가 있지만 드롭 · 오류 값이 한 번도 없습니다(첫 주기 · 드롭을 수집하지 않는 엣지 판).` };
    }
    case 'issue': {
      const label = st.hasDrop && st.hasErr ? '드롭 · 오류' : st.hasDrop ? '드롭' : '오류';
      return { label, tone: st.hasErr ? TONE.red : TONE.amber, title: `표본 ${countText(smp)}개의 합${miss ? ` · ${miss} 값은 한 번도 없습니다(그 칸은 모름)` : ''}${tail}` };
    }
    case 'ok': {
      const sample = st.partial || st.truncated; const period = st.lateStart || st.lateEnd || st.sparse;
      // 지금 링크가 내려간 포트는 '0' 으로 말하지 않는다(그 포트로는 지금 통신하지 않는다 — 반증 4회차 D4)
      if (st.linkDown) return { label: '0(링크 내려감)', tone: TONE.amber, title: `읽은 표본에서 드롭 · 오류가 늘지 않았습니다 — 표본 ${countText(smp)}개${tail}` };
      return { label: sample ? '0(표본 일부)' : period ? '0(기간 일부)' : '0', tone: sample || period ? TONE.amber : TONE.green, title: `읽은 표본에서 드롭 · 오류가 늘지 않았습니다 — 표본 ${countText(smp)}개${tail}` };
    }
    default: return { label: '—', tone: TONE.dim, title: '' };
  }
}

/** 받음(In) / 보냄(Out) 두 값 — 둘 다 못 읽었으면 '—'. */
export function pairText(a, b) {
  const x = numOrNull(a); const y = numOrNull(b);
  if (x == null && y == null) return '—';
  return `${countText(x)} / ${countText(y)}`;
}

/** 경로 판정 한 줄 → { label, tone, text }. */
export function verdictText(v) {
  if (!v) return { label: '—', tone: TONE.dim, text: '' };
  const where = v.first ? `먼저 볼 곳: 홉 ${v.first.hop + 1} ${v.first.hostname} ${v.first.port}(드롭 ${countText(v.first.drop)} · 오류 ${countText(v.first.err)})` : '';
  const miss = v.unread + v.novalue;
  // down = 링크가 내려간 묶음 멤버(묶음은 살아 있음) — 판정하지 않고 따로 밝힌다(점검 A N3 — '값을 못 읽은 포트' 로 세지 않는다)
  const down = numOrNull(v.down) ?? 0;
  const linkDown = numOrNull(v.linkDown) ?? 0;
  const downTail = down ? ` 링크가 내려간 묶음 멤버 ${countText(down)}개는 판정하지 않았습니다(묶음은 다른 멤버로 돕니다).` : '';
  // 지금 링크가 내려간 본 포트 · 끝 포트 · 묶음 전체(반증 3회차 N2 · 4회차 D3 · D4) — 따로 한 문장(점검 B4-7: '그중' 이 멤버 문장을 가리켰다)
  const linkTail = linkDown ? ` 지금 링크가 내려간 포트 ${countText(linkDown)}개 — 그 포트로는 지금 통신하지 않습니다(위치 · 경로 자료가 오래됐을 수도 있습니다).` : '';
  // 끝 위치 후보(같은 MAC 이 보이는 다른 위치 — v3.88 재설계 · 반증 7회차 재구성): 판정(state)은 경로 포트만으로 내리고, 이 판정이 지나는 끝의 후보 요약을
  //   꼬리 한 문장으로 단다(자세한 것은 끝마다 한 번 — 후보 표). 하나라도 'altwarn' 이면 초록 · 회색을 주황으로 올린다(초록으로 두지 않는다 — 반증 6회차 F1).
  const altTail = altEndsTail(v.altEnds);
  // 빨강(issue) 문장은 마침표 없이 ' ·' 로 잇는 꼴이라 후보 꼬리도 ' ·' 로 잇는다(반증 8회차 H3 — '…(드롭 4 · 오류 0) A 끝과 …' 로 붙었다)
  const altOf = (r) => (v.altWarn && r.tone !== TONE.red ? { ...r, label: `${r.label} · 끝 위치 후보 주의`, tone: TONE.amber, text: `${r.text}${altTail}` }
    : { ...r, text: altTail && r.tone === TONE.red && !/\.$/.test(r.text) ? `${r.text} ·${altTail}` : `${r.text}${altTail}` });
  return altOf(baseVerdictText(v, { where, miss, down, downTail, linkTail }));
}

/** 판정의 끝 위치 후보 꼬리(끝마다 한 문장 — 자세한 것은 그 끝의 후보 표). */
function altEndsTail(ends) {
  const out = [];
  for (const s of Array.isArray(ends) ? ends : []) {
    if (!s || typeof s !== 'object') continue;
    const E = s.end === 'b' ? 'B' : 'A';
    const down = numOrNull(s.down) ?? 0; const issue = numOrNull(s.issue) ?? 0; const live = numOrNull(s.live) ?? 0; const n = numOrNull(s.n) ?? 0;
    if (s.state === 'altwarn') {
      const parts = [down ? `${countText(down)}곳은 지금 링크가 내려가 있습니다` : '', issue ? `${countText(issue)}곳에서 드롭 · 오류가 늘었습니다` : ''].filter(Boolean).join(' · ');
      out.push(` ${E} 끝과 같은 MAC 이 보이는 다른 위치 ${countText(n)}곳 중 ${parts}(아래 '${E} 끝 위치 후보' 표 — 어느 쪽이 지금 위치인지 판정하지 않습니다).`);
    } else if (s.state === 'altlive') {
      // 기점이 지금 내려갔고 다른 위치가 살아 있다 — 서버는 그쪽으로 통신하고 있을 수 있다(반증 7회차 G1 — 판정 문장이 살아 있는 짝을 말하지 않았다)
      out.push(` ${E} 끝 포트는 지금 링크가 내려가 있지만 같은 MAC 이 보이는 다른 위치 ${countText(live)}곳은 링크가 살아 있습니다 — 이중화 한쪽만 내려갔거나 서버를 옮겼을 수 있습니다(아래 '${E} 끝 위치 후보' 표).`);
    }
  }
  return out.join('');
}

/**
 * 끝 위치 후보 표의 판정 글자(서버 altSummary — 끝마다 한 번). 어느 쪽이 지금 위치인지 판정하지 않는다.
 *   onPath = 경로 위 포트와 같은 후보(경로 판정이 이미 센다 — 여기서 세지 않는다 · 반증 7회차 G5).
 */
export function altVerdictText(s) {
  if (!s || typeof s !== 'object') return { label: '—', tone: TONE.dim, text: '' };
  const E = s.end === 'b' ? 'B' : 'A';
  const n = numOrNull(s.n) ?? 0; const down = numOrNull(s.down) ?? 0; const issue = numOrNull(s.issue) ?? 0; const live = numOrNull(s.live) ?? 0;
  const unread = numOrNull(s.unread) ?? 0; const thin = numOrNull(s.thin) ?? 0; const onPath = numOrNull(s.onPath) ?? 0;
  const why = ' 이중화(MLAG) 짝 · 옮기기 전 옛 위치 · 같은 MAC 을 쓰는 다른 서버일 수 있고, 어느 쪽이 지금 위치인지 판정하지 않습니다.';
  const pickTail = s.pickDown ? ` ${E} 끝 포트(경로 기점)는 지금 링크가 내려가 있습니다${live ? ` — 링크가 살아 있는 후보 ${countText(live)}곳으로 통신하고 있을 수 있습니다` : ''}.` : '';
  const onTail = onPath ? ` 경로 위 포트와 같은 후보 ${countText(onPath)}곳은 경로 판정이 이미 셉니다.` : '';
  const unreadTail = unread && s.state !== 'unread' ? ` 값을 못 읽은 후보 ${countText(unread)}곳은 판정하지 않았습니다.` : '';
  if (s.state === 'altwarn') {
    const parts = [down ? `${countText(down)}곳은 지금 링크가 내려가 있습니다` : '', issue ? `${countText(issue)}곳에서 드롭 · 오류가 늘었습니다` : ''].filter(Boolean).join(' · ');
    return { label: '끝 위치 후보 주의', tone: TONE.amber, text: `후보 ${countText(n)}곳 중 ${parts}.${why}${pickTail}${unreadTail}${onTail}` };
  }
  if (s.state === 'altlive') return { label: '기점 내려감 · 후보 살아 있음', tone: TONE.amber, text: `${pickTail.trim()} 이중화 한쪽만 내려갔거나 서버를 옮겼을 수 있습니다.${unreadTail}${onTail}` };
  if (s.state === 'none') return { label: '경로 위 포트와 같음', tone: TONE.dim, text: `후보가 모두 경로 위 포트와 같아 경로 판정이 이미 셉니다.${pickTail}` };
  if (s.state === 'unread') return { label: '후보 값 없음', tone: TONE.dim, text: `후보 ${countText(n)}곳의 값을 읽지 못했습니다 — 0 이 아닙니다.${pickTail}${onTail}` };
  if (s.state === 'partial') return { label: '후보 일부만 확인', tone: TONE.amber, text: `읽은 후보 ${countText(n - unread)}곳은 0 — 값을 못 읽은 후보 ${countText(unread)}곳은 판정하지 않았습니다.${pickTail}${onTail}` };
  if (s.state === 'thin') return { label: '읽은 범위에서 후보 0', tone: TONE.amber, text: `후보 ${countText(n)}곳에서 드롭 · 오류가 늘지 않았습니다. 그중 ${countText(thin)}곳은 기간 · 표본 일부만 봤습니다.${pickTail}${onTail}` };
  return { label: '후보 모두 0', tone: TONE.green, text: `후보 ${countText(n)}곳에서 드롭 · 오류가 늘지 않았고 지금 내려간 곳도 없습니다.${pickTail}${onTail}` };
}

/** 끝 위치 후보 줄의 역할 글자(경로 위 포트와 같은 후보는 그렇다고 — 반증 7회차 G5). 후보가 아니면 null(호출자가 roleText 로). */
export function altRoleText(h) {
  if (!h || (h.role !== 'alt-a' && h.role !== 'alt-b')) return null;
  const E = h.role === 'alt-b' ? 'B' : 'A';
  return h.onPath ? { label: `${E} 끝 후보 · 경로 위 포트와 같음`, tone: TONE.dim } : { label: `${E} 끝 후보`, tone: TONE.amber };
}

function baseVerdictText(v, { where, miss, down, downTail, linkTail }) {
  // 못 읽은 포트 수에서 '지금 링크 내려감' 으로 이미 말한 포트를 뺀다(반증 6회차 F8 — 내려간 채널을 두 번 셌다)
  const missNoLink = Math.max(0, miss - (numOrNull(v.linkDownUnread) ?? 0));
  if (v.state === 'issue') return { label: `드롭 · 오류 포트 ${v.issue}개`, tone: TONE.red, text: `${where}${missNoLink ? ` · 값을 못 읽은 포트 ${missNoLink}개` : ''}${downTail ? ` ·${downTail}` : ''}${linkTail ? ` ·${linkTail}` : ''}` };
  // linkdown = 드롭 · 오류는 없지만 지금 링크가 내려간 포트가 있다 — 초록 · '일부만 확인' 보다 앞선다
  // 점검 B5-4: '읽은 포트 0개' 빈 문장 금지 · 못 읽은 포트에 '링크 내려감 포함' 을 붙이지 않는다(표본이 있는 내려간 포트는 못 읽은 것이 아니다) · 기간 일부 꼬리도
  if (v.state === 'linkdown') {
    const thinL = numOrNull(v.thin) ?? 0;
    const okPart = (numOrNull(v.ok) ?? 0) > 0 ? ` 드롭 · 오류가 늘지 않은 포트 ${countText(v.ok)}개${thinL ? `(그중 ${countText(thinL)}개는 기간 · 표본 일부만 봄)` : ''}.` : '';
    const missPart = missNoLink ? ` 값을 못 읽은 포트 ${countText(missNoLink)}개는 판정하지 않았습니다.` : '';
    return { label: '링크 내려간 포트', tone: TONE.amber, text: `${linkTail.trim()}${okPart}${missPart}${downTail}` };
  }
  // thin = 0 이지만 기간 · 표본 일부만 본 포트 — '모두 0' 을 기간 전체에 대한 말로 쓰지 않는다
  const thin = numOrNull(v.thin) ?? 0;
  const thinTail = thin ? ` 그중 ${thin}개는 기간 · 표본 일부만 봤습니다(포트 칸에 마우스를 올리면 이유).` : '';
  if (v.state === 'ok') return thin
    ? { label: '읽은 범위에서 모두 0', tone: TONE.amber, text: `읽은 포트 ${v.ok}개에서 드롭 · 오류가 늘지 않았습니다.${thinTail}${downTail}` }
    : { label: '경로 위 포트 모두 0', tone: TONE.green, text: `읽은 포트 ${v.ok}개에서 드롭 · 오류가 늘지 않았습니다.${downTail}` };
  if (v.state === 'partial') return { label: '일부만 확인', tone: TONE.amber, text: `읽은 포트 ${v.ok}개는 0 — 값을 못 읽은 포트 ${miss}개는 판정하지 않았습니다(0 으로 보지 않습니다).${thinTail}${downTail}` };
  if (!v.ports && down) return { label: '포트 값 없음', tone: TONE.dim, text: `경로 위 묶음 멤버 ${countText(down)}개는 모두 링크가 내려가 있습니다 — 드롭 · 오류를 판정하지 않았습니다.` };
  return { label: '포트 값 없음', tone: TONE.dim, text: (v.ports ? `경로 위 포트 ${v.ports}개의 값을 읽지 못했습니다.` : '경로 위 포트를 찾지 못했습니다.') + downTail };
}

/** 흐름 기록 안내 줄들(서버 응답 flow). */
export function flowNotes(f) {
  if (!f) return [];
  if (f.cvpDenied) return [`통신 상대는 CVP 흐름 기록이라 CVP 기능 권한이 있어야 보입니다${f.reason ? ` — ${f.reason}` : '.'}`];
  if (f.noIp) return ['이 서버의 IP 를 몰라 흐름 기록에서 찾을 수 없습니다(VM 은 VMware Tools 가 IP 를 알려야 합니다 · 베어메탈은 OS 접속 주소가 IP 일 때만).'];
  const out = [];
  out.push(`흐름 기록은 구간마다 **상위 대화만** 남깁니다(노드 상위 ${countText(f.topPerBucket?.node)} · 중앙 5분 행은 엣지가 상위 ${countText(f.topPerBucket?.centralFine)}로 줄여 보냄) — 작은 대화는 여기 없을 수 있습니다. 양은 표본으로 추정한 값입니다.`);
  if (f.corpUnmatched) out.push('이 서버의 법인을 맡은 흐름 노드를 가르지 못해 **모든 노드**의 기록에서 찾았습니다 — 법인끼리 같은 사설 주소를 쓰면 다른 서버의 대화가 섞일 수 있습니다.');
  else if (f.corpShared || f.corpSharedUnassigned) {
    // corpSharedUnassigned = 그 노드가 법인 미지정 CVP 도 맡는다 — 그 CVP 쪽 대화는 어느 법인 것인지 모른다(반증 2회차 R1)
    const who = f.corpShared && f.corpSharedUnassigned ? '다른 법인과 법인이 지정되지 않은 CVP 도' : f.corpShared ? '다른 법인도' : '법인이 지정되지 않은 CVP 도';
    out.push(`이 서버의 법인을 맡은 흐름 노드가 **${who} 함께 맡습니다** — 그 노드 기록 안에서는 법인을 가를 수 없어, 같은 사설 주소를 쓰는 다른 서버의 대화가 섞일 수 있습니다.`);
  }
  // ipCollision: 다른 법인 이름 · '' = 법인이 지정되지 않은 vCenter(반증 2회차 R1b — 예전에는 '' 를 버려 그 충돌이 안내에서 빠졌다)
  const coll = Array.isArray(f.ipCollision) ? f.ipCollision.filter((c) => typeof c === 'string') : [];
  const named = [...new Set(coll.filter(Boolean))]; const unassigned = coll.includes('');
  if (named.length || unassigned) {
    const where = [named.length ? `다른 법인(${named.join(', ')})` : '', unassigned ? '법인이 지정되지 않은 vCenter' : ''].filter(Boolean).join(' · ');
    out.push(`**같은 주소가 ${where}의 인벤토리에도 있습니다** — 아래 대화 일부는 그 서버의 것일 수 있습니다(흐름 기록에는 법인 표시가 없습니다).`);
  }
  const unk = numOrNull(f.firstUnknownNodes) ?? 0;
  if (unk > 0) out.push(`흐름 노드 ${countText(unk)}곳은 기록이 언제부터 있는지 몰라(그 노드에 기록이 없음) 그 노드에서는 '대화 없음' 과 '수집 전' 을 가를 수 없습니다.`);
  if (f.enabled === false) out.push('흐름 수신이 지금 꺼져 있습니다 — 보이는 것은 켜져 있던 동안의 기록입니다.');
  if (f.rowsTruncated) out.push('대화 행이 상한에 닿아 일부만 읽었습니다.');
  if (f.partnersTruncated) out.push(`상대 ${countText(f.partnersTotal)}곳 중 양이 많은 순으로 앞부분만 보입니다.`);
  return out;
}

/** 길이(ms) → '40분' · '20시간' · '3일'(경과가 아니라 길이 — '전' 을 붙이지 않는다). 못 읽으면 '—'. */
export function durText(ms) {
  const v = numOrNull(ms);
  if (v == null || v < 0) return '—';
  const m = Math.round(v / 60_000);
  if (m < 60) return `${m}분`;
  const h = Math.round(v / 3_600_000);
  return h < 48 ? `${h}시간` : `${Math.round(v / 86_400_000)}일`;
}

/**
 * 게스트 NIC 구간 요약. 이슈는 직전 스캔 값과의 차이로만 생긴다 — 이 기간에 스캔이 없었거나(noScanInWindow) 첫 스캔뿐이면(compared:false)
 * '이슈 없음'(초록)이 아니라 '모름'(회색)이다. compared:null = 이 판 전에 쓴 기록이라 비교했는지 모름(주황 — 이슈 기록은 없다).
 * comparedIfaces = NIC 일부만 비교됐다(나머지는 첫 스캔뿐 — 반증 2회차 R2-3) · scanTailGap = 마지막 스캔 뒤 기간 끝까지 스캔이 없다(점검 B N3).
 * 둘 다 초록이 아니다. 합은 **패킷 수**다(표의 '기록 수' 와 단위가 다르다 — 점검 B L8).
 */
export function guestText(g) {
  if (!g) return null;
  if (g.adminOnly) return { tone: TONE.dim, text: '게스트 NIC 스캔 결과는 관리자 전용 자료라 관리자에게만 보입니다.' };
  if (!g.scanned) return { tone: TONE.dim, text: '게스트 스캔 기록이 없습니다 — 게스트 NIC 드롭은 알 수 없습니다(0 이 아닙니다).' };
  const n = (g.ifaces || []).reduce((a, x) => a + (numOrNull(x.drop) ?? 0) + (numOrNull(x.err) ?? 0), 0);
  const unreadTail = g.stateUnread ? ' 스캔 상태 파일을 읽지 못해 스캔한 인터페이스 수는 모릅니다.' : '';
  const cmpN = numOrNull(g.comparedIfaces);
  const partCmp = g.compared === false && cmpN != null && cmpN > 0;
  const partTail = partCmp ? ` 인터페이스 ${countText(g.scanIfaces)}개 중 ${countText(cmpN)}개만 직전 스캔과 비교했습니다(나머지는 첫 스캔뿐 — 모름).` : '';
  const gapTail = g.scanTailGap ? ' 마지막 스캔 뒤 지금까지는 스캔이 없어 그 구간은 모릅니다.' : '';
  if (n > 0) return { tone: TONE.red, text: `게스트 NIC 에서 이 기간 드롭 · 오류 패킷 ${countText(n)}개가 기록됐습니다(직전 스캔 값과의 차이).${partTail}${gapTail}${unreadTail}` };
  if (g.noScanInWindow) return { tone: TONE.dim, text: '이 기간에는 게스트 스캔이 없었습니다 — 이 기간 게스트 NIC 드롭은 알 수 없습니다(0 이 아닙니다).' };
  // 꼬리(스캔 주기 안이어도 마지막 스캔 뒤가 길면) — 일부 비교 분기에도(점검 B4-8)
  const tailMs0 = numOrNull(g.scanTailMs);
  const tailTail = !g.scanTailGap && tailMs0 != null && tailMs0 > 0 ? ` 마지막 스캔(${agoText(g.lastScanTs)}) 뒤 ${durText(tailMs0)}은 아직 스캔하지 않아 모릅니다.` : '';
  if (partCmp) return { tone: TONE.amber, text: `비교한 게스트 NIC 에서는 이 기간 드롭 · 오류가 늘지 않았습니다.${partTail}${gapTail}${tailTail}` };
  if (g.compared === false) return { tone: TONE.dim, text: '아직 첫 게스트 스캔뿐이라 비교할 직전 값이 없습니다 — 드롭 · 오류가 늘었는지 알 수 없습니다(0 이 아닙니다).' };
  if (g.compared == null) return { tone: TONE.amber, text: `게스트 스캔(인터페이스 ${countText(g.scanIfaces)}개)에 이 기간 드롭 · 오류 기록이 없습니다 — 이 판 전에 쓴 스캔 기록이라 직전 값과 비교했는지는 모릅니다.${gapTail}` };
  if (g.scanTailGap) return { tone: TONE.amber, text: `게스트 스캔(인터페이스 ${countText(g.scanIfaces)}개)에서 마지막 스캔까지는 드롭 · 오류가 늘지 않았습니다(직전 스캔 값과 비교).${gapTail}` };
  // 점검 B3-3: 스캔 주기 안이어도 마지막 스캔 뒤 구간이 창의 10% 를 넘으면 그 구간은 모른다고 말한다(색은 주기 안이라 초록 — '이 기간 늘지 않았다' 로 단정하지 않는다)
  const tailMs = numOrNull(g.scanTailMs);
  if (tailMs != null && tailMs > 0) return { tone: TONE.green, text: `게스트 스캔(인터페이스 ${countText(g.scanIfaces)}개)에서 마지막 스캔(${agoText(g.lastScanTs)})까지는 드롭 · 오류가 늘지 않았습니다(직전 스캔 값과 비교) — 그 뒤 ${durText(tailMs)}은 아직 스캔하지 않아 모릅니다(스캔 주기 안).` };
  return { tone: TONE.green, text: `게스트 스캔(인터페이스 ${countText(g.scanIfaces)}개)에서 이 기간 드롭 · 오류가 늘지 않았습니다(직전 스캔 값과 비교).` };
}

/** 베어메탈 NIC 칸 코드 → 색 · 글자(베어메탈 사용률의 코드 그대로). */
const CODE = Object.freeze({ ok: ['정상', TONE.green], warn: ['주의', TONE.amber], bad: ['나쁨', TONE.red], none: ['해당 없음', TONE.dim], missing: ['못 읽음', TONE.dim], nopath: ['수집 경로 없음', TONE.dim], stale: ['오래됨', TONE.amber] });
export function codeText(c) { const x = CODE[c] || CODE.missing; return { label: x[0], tone: x[1] }; }
export function bmReasonText(b) {
  if (!b || b.read) return '';
  if (b.reason === 'edge-none') return '이 서버를 맡은 엣지가 보낸 성능 자료에 이 서버가 없습니다.';
  if (b.reason === 'no-sample') return '아직 수집한 표본이 없습니다(OS 경로가 없거나 첫 주기 전).';
  if (b.reason === 'no-perm') return '베어메탈 사용률 기능 권한이 없어 보여 드리지 않습니다.';
  if (b.reason === 'no-target') return '베어메탈 사용률 수집 대상에서 이 서버를 찾지 못했습니다.';
  return '베어메탈 사용률 자료를 읽지 못했습니다.';
}

/** 법인 현황 포트 종류. transit = LLDP 이웃이 없거나 등록부 밖인데 MAC 을 많이 배운 포트(지나는 곳 — 반증 2회차 R5c · 위치 찾기와 같은 기준). */
export const KIND = Object.freeze({ uplink: ['스위치 사이', TONE.purple], transit: ['지나는 곳', TONE.purple], host: ['가상화 호스트', TONE.blue], edge: ['가장자리', TONE.dim], unknown: ['LLDP 못 읽음', TONE.amber] });
export function kindText(k) { const x = KIND[k] || KIND.edge; return { label: x[0], tone: x[1] }; }

/** 그 포트를 쓰는 서버 글자 꼬리(외 n · 이름 모르는 MAC n · 다른 법인 n · 법인 미지정 n · 상한 · 법인 모름). */
export function serversTail(r) {
  const more = (numOrNull(r?.serversTotal) ?? 0) - (Array.isArray(r?.servers) ? r.servers.length : 0);
  const out = [];
  if (more > 0) out.push(`외 ${countText(more)}대`);
  if ((numOrNull(r?.unknownMacs) ?? 0) > 0) out.push(`이름 모르는 MAC ${countText(r.unknownMacs)}개`);
  if ((numOrNull(r?.otherMacs) ?? 0) > 0) out.push(`다른 법인 서버와만 맞은 MAC ${countText(r.otherMacs)}개(붙이지 않음)`);
  // 법인 미지정 vCenter 의 서버 — 다른 법인이라 단정하지 않고 붙이되 밝힌다(반증 2회차 R5b)
  if ((numOrNull(r?.corpUnknownServers) ?? 0) > 0) out.push(`법인 미지정 vCenter 서버 ${countText(r.corpUnknownServers)}대(같은 법인인지 모름)`);
  if (r?.macsTruncated) out.push('MAC 상한에 닿음');
  if (r?.corpUnfiltered) out.push('스위치의 법인을 몰라 모든 법인 서버와 맞춤');
  return out.join(' · ');
}

/**
 * 법인 현황 줄의 MAC 표 상태 글자 — 서버 칸에 쓸 안내 한 줄(없으면 null). 못 읽은 것을 '배운 MAC 없음' 으로 말하지 않는다(v3.88 반증 R5-2 · R5-3 · 점검 B H2).
 *   skipped = 조회 상한 밖 · never = 그 스위치 MAC 표를 아직 못 읽음(failing 이면 '시도했지만 실패' — 앞선 값이 없으니 '앞서 읽은 값' 이라 하지 않는다 · 점검 A N4)
 *   · over = 포트당 상한을 넘어 수집이 그 포트를 뺐다 · ok 이고 kind transit = 지나는 곳(서버를 늘어놓지 않음) · ok 이고 배운 MAC 0 = '배운 MAC 없음'
 *   (장비 표가 잘렸으면 '읽은 표에는 없음' · 묶음 일부만 읽었으면 그 사실). 꼬리: 최근 실패(앞선 값) · 장비 상한 잘림 · 오래된 표(macStale) · 묶음 일부만 읽음(macPartial).
 * @returns {{ text:string, tone:string }|null}
 */
export function macStateText(r, now = Date.now()) {
  const st = r?.macState;
  if (!st) return null;
  const partial = Array.isArray(r?.macPartial) ? r.macPartial.filter((x) => x && typeof x.port === 'string') : [];
  // '(읽은 표만으로 붙였습니다)' 는 서버를 실제로 붙인 줄에만(over · 지나는 곳 줄은 붙인 서버가 없다 — 점검 B3-4)
  const attached = st === 'ok' && r?.kind !== 'transit' && Array.isArray(r?.servers) && r.servers.length > 0;
  const partText = partial.length ? `${partial.map((x) => x.port).join(', ')} 의 MAC 표는 ${partial.every((x) => x.state === 'skipped') ? '조회 상한 밖이라' : '아직'} 읽지 못했습니다${attached ? '(읽은 표만으로 붙였습니다)' : ''}` : '';
  // 엣지가 보낸 표(macViaEdge)는 '읽지 못했다' 가 아니라 '중앙이 받은 뒤로 새 표가 오지 않았다'(엣지는 읽었는데 중앙이 다시 받지 못했을 수 있다 — 점검 B3-1)
  const staleText = r?.macStale ? (r.macViaEdge ? `엣지가 ${agoText(r.macAt, now)} 읽은 MAC 표 뒤로 중앙에 새 표가 오지 않았습니다 — 그 뒤 옮겨 간 서버는 다를 수 있습니다` : `MAC 표를 ${agoText(r.macAt, now)} 읽은 뒤로 새로 읽지 못했습니다 — 그 뒤 옮겨 간 서버는 다를 수 있습니다`) : '';
  const tail = [st !== 'never' && r?.macsFailing ? '최근 MAC 표 수집이 실패해 앞서 읽은 값입니다' : '', r?.macsDevTruncated ? '이 스위치 MAC 표가 장비 상한에서 잘렸습니다' : '', staleText, partText].filter(Boolean);
  const t = tail.length ? ` — ${tail.join(' · ')}` : '';
  switch (st) {
    case 'skipped': return { text: 'MAC 표 조회 상한 밖이라 이 포트는 서버를 붙이지 못했습니다', tone: TONE.amber };
    case 'never': return { text: `${r?.macsFailing ? '이 스위치의 MAC 표를 읽으려 했지만 실패했습니다' : '이 스위치의 MAC 표를 아직 읽지 못했습니다'}(배운 MAC 이 없다는 뜻이 아닙니다)${t}`, tone: TONE.amber };
    case 'over': {
      const n = numOrNull(r?.overMacs);
      // 상한을 넘은 것이 묶음이면 묶음 이름으로(멤버 줄에 '이 포트에서' 라 말하지 않는다 — 점검 B3-4)
      const where = typeof r?.overPort === 'string' && r.overPort && r.overPort !== r.port ? `묶음 ${r.overPort} 에서` : '이 포트에서';
      return { text: `${where} 배운 MAC 이 ${n == null ? '포트당 상한보다' : `${countText(n)}개로 상한보다`} 많아 수집이 ${where === '이 포트에서' ? '이 포트를' : '그 묶음을'} 뺐습니다(스위치 · 가상화 묶음 링크일 수 있습니다)${t}`, tone: TONE.amber };
    }
    case 'ok': {
      if (r.kind === 'transit') return { text: `이 포트에서 MAC ${countText(r.macs)}개를 배웠습니다 — 스위치 · 묶음 링크가 지나는 곳으로 보여 서버를 늘어놓지 않습니다${t}`, tone: tail.length ? TONE.amber : TONE.dim };
      const learned = numOrNull(r.macs) ?? ((Array.isArray(r.servers) ? r.servers.length : 0) + (numOrNull(r.unknownMacs) ?? 0) + (numOrNull(r.otherMacs) ?? 0));
      if (learned === 0) {
        const head = r.macsDevTruncated ? '읽은 MAC 표에는 이 포트의 MAC 이 없습니다(장비 상한에서 잘려 빠졌을 수 있습니다)' : partial.length ? '읽은 MAC 표에는 이 포트의 MAC 이 없습니다' : '배운 MAC 없음';
        const rest = tail.filter((x) => x !== '이 스위치 MAC 표가 장비 상한에서 잘렸습니다');
        return { text: `${head}${rest.length ? ` — ${rest.join(' · ')}` : ''}`, tone: tail.length ? TONE.amber : TONE.dim };
      }
      return tail.length ? { text: tail.join(' · '), tone: TONE.amber } : null;
    }
    default: return null;
  }
}

/**
 * '그 포트를 쓰는 서버' 칸의 정렬 값 — 서버 수를 다 아는 줄만 수, 그 밖(스위치 사이 · 지나는 곳 · 못 읽음 · 일부만 · 오래된 표 · 장비 표 잘림 · 포트 MAC 상한 ·
 *   최근 수집 실패로 앞선 값)은 '' (방향과 상관없이 뒤로 — 점검 B U2 · B3-5 · web.md). 화면 꼬리가 '일부 · 앞선 값' 이라 밝히는 줄은 수로 정렬하지 않는다.
 */
export function serversSortValue(r) {
  if (!r || r.kind === 'uplink' || r.kind === 'transit' || r.macState !== 'ok' || r.macStale || (Array.isArray(r.macPartial) && r.macPartial.length)
    || r.macsDevTruncated || r.macsTruncated || r.macsFailing) return '';
  const n = numOrNull(r.serversTotal);
  return n == null ? '' : n;
}

/** 경로 포트 값 안내 줄들(경로 응답) — 보관일보다 긴 창 · 표본 상한. */
export function pathNotes(r) {
  const out = [];
  const keep = numOrNull(r?.retentionClipped?.keepDays);
  if (keep != null) out.push(`포트 원시 표본은 ${countText(keep)}일만 보관합니다 — 그보다 앞은 더하지 못했습니다(기간 전체 합이 아닙니다).`);
  const tr = numOrNull(r?.samplesTruncated) ?? 0;
  if (tr > 0) out.push(`포트 ${countText(tr)}개는 표본 상한에 닿아 가장 최근 표본까지만 더했습니다.`);
  return out;
}

/** 법인 머리 줄의 드롭 · 오류 합 — 값을 못 읽은 포트(빼고 더함) · 한 방향만 읽은 포트(읽은 방향만 더함)가 있으면 부분 합임을 밝힌다(반증 2회차 R2-1). */
export function corpSumText(c) {
  const part = (unread, half) => {
    const x = [(numOrNull(unread) ?? 0) > 0 ? `값 없는 포트 ${countText(unread)}개 제외` : '', (numOrNull(half) ?? 0) > 0 ? `한 방향만 읽은 포트 ${countText(half)}개 포함` : ''].filter(Boolean);
    return x.length ? `(${x.join(' · ')})` : '';
  };
  // clipped = 전체 포트 상한에 닿아 많은 순 앞부분만 읽었다 — 법인 합도 그 줄들만의 합이다(점검 B L1)
  return `포트 ${countText(c?.ports)}개 · 드롭 ${countText(c?.drop)}${part(c?.dropUnread, c?.dropHalf)} · 오류 ${countText(c?.err)}${part(c?.errUnread, c?.errHalf)}${c?.clipped ? ' · 상한 안 줄만의 합' : ''}`;
}

/**
 * 경로 끝 후보의 다른 법인 것(pathCompute endCorps — 같은 사설 주소가 다른 법인에도 있을 때).
 *   otherCorp = { places:{kept,dropped}(스위치 위치 행) · servers:{kept,dropped}(인벤토리 서버) · corpsKept · corpsDropped(법인 이름) · onlyOther }(v3.88 점검 B3-2 · B4-6 —
 *   예전 kept 하나로는 '위치는 이 법인 · 서버는 다른 법인' 같은 섞인 경우를 '쪽에서만 찾았습니다' 로 잘못 말했고 뺀 쪽을 세지 않았다).
 *   onlyOther = 다른 법인 후보뿐이라 남겼다(B 끝 — 법인 사이 통신일 수 있다) · places.kept 만(onlyOther 아님) = 이 법인(또는 모름) 서버인데 위치가 다른 법인 스위치 ·
 *   dropped = 뺐다(같은 주소의 다른 법인 서버 · 법인 지정 어긋남 — 둘을 가를 수 없다). 한 끝에 여러 줄이 날 수 있다.
 */
export function otherCorpNotes(p) {
  const out = [];
  const n = (v) => numOrNull(v) ?? 0;
  for (const [w, e] of [['A', p?.a], ['B', p?.b]]) {
    const oc = e?.otherCorp;
    if (!oc || typeof oc !== 'object' || typeof oc.places !== 'object' || typeof oc.servers !== 'object' || !oc.places || !oc.servers) continue;
    const pk = n(oc.places.kept); const pd = n(oc.places.dropped); const sk = n(oc.servers.kept); const sd = n(oc.servers.dropped);
    if (pk + pd + sk + sd <= 0) continue;
    // 법인 이름은 남긴 것 · 뺀 것을 따로(점검 B4-6 — 한 목록이면 두 줄에 같은 이름이 붙었다)
    const names = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : []);
    const whoOf = (list) => (list.length ? `다른 법인(${list.join(', ')})` : '다른 법인');
    const keptWho = whoOf(names(oc.corpsKept)); const dropWho = whoOf(names(oc.corpsDropped));
    const what = (pl, sv) => [pl > 0 ? `스위치 위치 ${countText(pl)}곳` : '', sv > 0 ? `서버 ${countText(sv)}대` : ''].filter(Boolean).join(' · ');
    // 뺀 위치 중 이 서버 자신의 것(own — A 끝 엄격)과 다른 법인 서버의 집이 있어 뺀 이 법인 스위치 위치(ext — L2 확장)는 '다른 법인 서버를 뺐다' 와 따로(점검 B5-2 · 반증 5회차 E2)
    const pOwn = n(oc.places.droppedOwn); const pExt = n(oc.places.droppedExt); const pOther = Math.max(0, pd - pOwn - pExt);
    if (oc.onlyOther && (pk > 0 || sk > 0)) out.push(`${w} 주소는 ${keptWho} 쪽에서만 찾았습니다(${what(pk, sk)}) — 법인 사이 통신이거나, 같은 사설 주소를 쓰는 다른 서버일 수 있습니다(가를 수 없습니다).`);
    else if (pk > 0) out.push(`${w} 서버의 스위치 위치가 ${keptWho} 스위치입니다(${countText(pk)}곳) — 서버를 옮겼거나 CVP · vCenter 의 법인 지정이 어긋났을 수 있습니다.`);
    if (pOwn > 0) out.push(`${w} 서버의 MAC 이 ${dropWho} 스위치에서 보였지만(${countText(pOwn)}곳) 이 서버 쪽 끝은 그 법인 스위치로 그리지 않았습니다 — 서버를 옮겼거나, CVP · vCenter 의 법인 지정이 어긋났거나, 같은 MAC 을 쓰는 다른 서버일 수 있습니다.`);
    // 집이 법인 미지정 CVP 스위치면 '서버가 있는 법인 스위치' 라고 단정하지 않는다(반증 7회차 G6)
    const home = oc.extHomeUnknown ? '법인이 지정되지 않은 CVP 스위치 위치(서버 법인 쪽일 수 있습니다)' : '서버가 있는 법인 스위치 위치';
    if (pExt > 0) out.push(`${w} 서버(다른 법인)의 MAC 을 이쪽 법인 스위치(${countText(pExt)}곳${names(oc.corpsExt).length ? ` — ${names(oc.corpsExt).join(', ')}` : ''})도 배웠지만 ${home}를 썼습니다(법인 사이 L2 확장 구간일 수 있습니다).`);
    if (pOther > 0 || sd > 0) out.push(`${w} 주소로 찾은 후보 중 ${dropWho}의 후보(${what(pOther, sd)})를 뺐습니다 — 같은 사설 주소를 쓰는 다른 법인 서버이거나, 법인 지정이 어긋났을 수 있습니다.`);
  }
  return out;
}

/** 끝 이름 안내(v3.88 재설계 · 반증 6회차 F2) — 같은 MAC 을 쓰는 서버가 여럿이면(복제 VM 등) 이름은 그중 하나(위치와 법인이 맞는 쪽)라고 밝힌다. */
export function endNotes(p) {
  const out = [];
  for (const [w, e] of [['A', p?.a], ['B', p?.b]]) {
    const n = numOrNull(e?.subjectAmbiguous);
    if (n != null && n > 1) out.push(`${w} 끝 MAC 을 쓰는 서버가 인벤토리에 ${countText(n)}대 있습니다(복제 VM 등) — 이름은 그중 하나입니다(위치와 법인이 맞는 쪽).`);
    // 위치와 법인이 같은 주인으로 이름을 붙였어도 다른 법인에도 같은 MAC 주인이 있다(반증 7회차 G6 — 두 법인 복제 VM)
    const o = numOrNull(e?.subjectOthers);
    if (o != null && o > 0) out.push(`${w} 끝 MAC 을 쓰는 서버가 다른 법인 인벤토리에도 ${countText(o)}대 있습니다(복제 VM 등) — 이름은 스위치 위치와 법인이 같은 서버입니다.`);
  }
  return out;
}

/** 경로는 지금 자료(최신 LLDP · 경로 표)로 그리고 포트 값은 기간 합이다 — 기간 동안 경로가 바뀌었을 수 있다(점검 B L6). */
export const PATH_NOW_NOTE = '경로는 **지금** 읽어 둔 LLDP · 경로 표로 그렸고, 포트 값은 고른 기간의 합입니다 — 그 기간에 경로가 바뀌었다면 예전 경로의 포트는 여기 없습니다.';
