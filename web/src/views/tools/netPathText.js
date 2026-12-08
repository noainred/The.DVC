/**
 * 통신 경로 점검(net-path · v3.87) 화면 문구 · 표시 판정(순수 — 판정 자체는 서버 netpath/core.js 하나, 여기는 글자 · 색만).
 * 못 읽은 값은 '—'(0 이 아니다) · 값이 없으면 단위를 붙이지 않는다.
 */
import { numOrNull } from '../../numOrNull.js';
import { TONE, countText } from './cvpFlowText.js';

export const NP_RANGES = Object.freeze([['1h', '1시간'], ['6h', '6시간'], ['24h', '24시간'], ['7d', '7일']]);
export const NP_DAYS = Object.freeze([['1', '오늘'], ['7', '7일'], ['30', '30일']]);
export const TYPE_LABEL = Object.freeze({ vm: 'VM', host: 'ESXi 호스트', bm: '베어메탈' });
export const typeText = (t) => TYPE_LABEL[t] || t || '—';

export const NP_NOTE = '서버를 고르면 **이 서버가 누구와 얼마나 주고받았는지**(스위치 흐름 기록)와, 상대를 고르면 **그 사이 경로의 스위치 포트마다 드롭 · 오류가 늘었는지**를 보여 줍니다. '
  + '새로 수집하지 않고 이미 모은 자료(CVP 흐름 · 경로 추적 · 포트 표본 · ESXi vmnic · 게스트 스캔 · 베어메탈 사용률)를 잇습니다.';
export const PORT_COUNTER_NOTE = '포트 값은 그 포트를 지나는 **모든 트래픽의 합**입니다 — 이 두 서버 사이 대화만의 값이 아닙니다. 받음 = 스위치가 그 포트로 받다 버리거나 오류난 것(In) · 보냄 = 그 포트로 내보내다 버린 것(Out).';
export const FLEET_NOTE = '스위치 포트 일별 합(링크 품질과 같은 창)에서 드롭 · 오류가 늘어난 포트를 고르고, 그 포트에서 배운 MAC 을 vCenter 의 VM · 호스트 NIC 와 맞춰 **그 포트를 쓰는 서버**를 붙였습니다. '
  + '스위치 사이 포트는 지나는 서버가 너무 많아 이름을 늘어놓지 않습니다. 베어메탈 NIC MAC 은 인벤토리에 없어 **이름 모르는 MAC** 으로 셉니다.';

/** 포트 판정 → { label, tone, title }. st 가 없으면(그 쪽 포트 없음) null. */
export function portStateText(st) {
  if (!st) return null;
  const smp = numOrNull(st.samples) ?? 0;
  const partial = (st.partial ? ` · 값이 있는 표본 드롭 ${countText(st.dropN)} · 오류 ${countText(st.errN)} / 전체 ${countText(smp)}` : '')
    + (st.truncated ? ' · 표본 상한에 닿아 가장 최근 표본까지만 더했습니다(기간 전체 합보다 작을 수 있음)' : '')
    + (st.lateStart ? ' · 기간 앞부분에 표본이 없습니다(수집 시작 · 실패 · 보관 기간) — 그 구간의 드롭 · 오류는 모릅니다' : '');
  switch (st.state) {
    case 'unread': return { label: '표본 없음', tone: TONE.dim, title: '이 기간에 이 포트의 표본이 없습니다 — 수집 실패 · 보관 기간 밖 · 포트 이름 불일치 중 하나입니다. 0 이 아닙니다.' };
    case 'novalue': {
      // half = 한쪽(드롭 또는 오류)만 한 번도 값이 없고 다른 쪽은 0 — '0' 으로 말하면 못 읽은 쪽까지 0 이라고 하게 된다(v3.87 반증 R2-1)
      if (st.half === 'drop') return { label: '드롭 값 없음', tone: TONE.dim, title: `표본 ${countText(smp)}개에서 오류는 늘지 않았지만 드롭 값은 한 번도 없습니다(드롭을 수집하지 않는 엣지 판 · 장비가 주지 않음) — 드롭이 0 이라는 뜻이 아닙니다.${partial}` };
      if (st.half === 'err') return { label: '오류 값 없음', tone: TONE.dim, title: `표본 ${countText(smp)}개에서 드롭은 늘지 않았지만 오류 값은 한 번도 없습니다 — 오류가 0 이라는 뜻이 아닙니다.${partial}` };
      return { label: '값 없음', tone: TONE.dim, title: `표본 ${countText(smp)}개가 있지만 드롭 · 오류 값이 한 번도 없습니다(첫 주기 · 드롭을 수집하지 않는 엣지 판).` };
    }
    case 'issue': {
      const label = st.hasDrop && st.hasErr ? '드롭 · 오류' : st.hasDrop ? '드롭' : '오류';
      return { label, tone: st.hasErr ? TONE.red : TONE.amber, title: `표본 ${countText(smp)}개의 합${partial}` };
    }
    case 'ok': { const part = st.partial || st.truncated || st.lateStart; return { label: part ? (st.lateStart && !st.partial && !st.truncated ? '0(기간 일부)' : '0(표본 일부)') : '0', tone: part ? TONE.amber : TONE.green, title: `읽은 표본에서 드롭 · 오류가 늘지 않았습니다 — 표본 ${countText(smp)}개${partial}` }; }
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
  if (v.state === 'issue') return { label: `드롭 · 오류 포트 ${v.issue}개`, tone: TONE.red, text: `${where}${miss ? ` · 값을 못 읽은 포트 ${miss}개` : ''}` };
  // thin = 0 이지만 기간 · 표본 일부만 본 포트 — '모두 0' 을 기간 전체에 대한 말로 쓰지 않는다
  const thin = numOrNull(v.thin) ?? 0;
  const thinTail = thin ? ` 그중 ${thin}개는 기간 · 표본 일부만 봤습니다(포트 칸에 마우스를 올리면 이유).` : '';
  if (v.state === 'ok') return thin
    ? { label: '읽은 범위에서 모두 0', tone: TONE.amber, text: `읽은 포트 ${v.ok}개에서 드롭 · 오류가 늘지 않았습니다.${thinTail}` }
    : { label: '경로 위 포트 모두 0', tone: TONE.green, text: `읽은 포트 ${v.ok}개에서 드롭 · 오류가 늘지 않았습니다.` };
  if (v.state === 'partial') return { label: '일부만 확인', tone: TONE.amber, text: `읽은 포트 ${v.ok}개는 0 — 값을 못 읽은 포트 ${miss}개는 판정하지 않았습니다(0 으로 보지 않습니다).${thinTail}` };
  return { label: '포트 값 없음', tone: TONE.dim, text: v.ports ? `경로 위 포트 ${v.ports}개의 값을 읽지 못했습니다.` : '경로 위 포트를 찾지 못했습니다.' };
}

/** 흐름 기록 안내 줄들(서버 응답 flow). */
export function flowNotes(f) {
  if (!f) return [];
  if (f.cvpDenied) return [`통신 상대는 CVP 흐름 기록이라 CVP 기능 권한이 있어야 보입니다${f.reason ? ` — ${f.reason}` : '.'}`];
  if (f.noIp) return ['이 서버의 IP 를 몰라 흐름 기록에서 찾을 수 없습니다(VM 은 VMware Tools 가 IP 를 알려야 합니다 · 베어메탈은 OS 접속 주소가 IP 일 때만).'];
  const out = [];
  out.push(`흐름 기록은 구간마다 **상위 대화만** 남깁니다(노드 상위 ${countText(f.topPerBucket?.node)} · 중앙 5분 행은 엣지가 상위 ${countText(f.topPerBucket?.centralFine)}로 줄여 보냄) — 작은 대화는 여기 없을 수 있습니다. 양은 표본으로 추정한 값입니다.`);
  if (f.corpUnmatched) out.push('이 서버의 법인을 맡은 흐름 노드를 가르지 못해 **모든 노드**의 기록에서 찾았습니다 — 법인끼리 같은 사설 주소를 쓰면 다른 서버의 대화가 섞일 수 있습니다.');
  else if (f.corpShared) out.push('이 서버의 법인을 맡은 흐름 노드가 **다른 법인도 함께 맡습니다** — 그 노드 기록 안에서는 법인을 가를 수 없어, 법인끼리 같은 사설 주소를 쓰면 다른 서버의 대화가 섞일 수 있습니다.');
  const coll = Array.isArray(f.ipCollision) ? f.ipCollision.filter(Boolean) : [];
  if (coll.length) out.push(`**같은 주소가 다른 법인(${coll.join(', ')})의 vCenter 인벤토리에도 있습니다** — 아래 대화 일부는 그 서버의 것일 수 있습니다(흐름 기록에는 법인 표시가 없습니다).`);
  const unk = numOrNull(f.firstUnknownNodes) ?? 0;
  if (unk > 0) out.push(`흐름 노드 ${countText(unk)}곳은 기록이 언제부터 있는지 몰라(그 노드에 기록이 없음) 그 노드에서는 '대화 없음' 과 '수집 전' 을 가를 수 없습니다.`);
  if (f.enabled === false) out.push('흐름 수신이 지금 꺼져 있습니다 — 보이는 것은 켜져 있던 동안의 기록입니다.');
  if (f.rowsTruncated) out.push('대화 행이 상한에 닿아 일부만 읽었습니다.');
  if (f.partnersTruncated) out.push(`상대 ${countText(f.partnersTotal)}곳 중 양이 많은 순으로 앞부분만 보입니다.`);
  return out;
}

/** 게스트 NIC 구간 요약. */
/**
 * 게스트 NIC 구간 요약. 이슈는 직전 스캔 값과의 차이로만 생긴다 — 이 기간에 스캔이 없었거나(noScanInWindow) 첫 스캔뿐이면(compared:false)
 * '이슈 없음'(초록)이 아니라 '모름'(회색)이다. compared:null = 이 판 전에 쓴 기록이라 비교했는지 모름(주황 — 이슈 기록은 없다).
 * 합은 **패킷 수**다(표의 '기록 수' 와 단위가 다르다 — 점검 B L8).
 */
export function guestText(g) {
  if (!g) return null;
  if (g.adminOnly) return { tone: TONE.dim, text: '게스트 NIC 스캔 결과는 관리자 전용 자료라 관리자에게만 보입니다.' };
  if (!g.scanned) return { tone: TONE.dim, text: '게스트 스캔 기록이 없습니다 — 게스트 NIC 드롭은 알 수 없습니다(0 이 아닙니다).' };
  const n = (g.ifaces || []).reduce((a, x) => a + (numOrNull(x.drop) ?? 0) + (numOrNull(x.err) ?? 0), 0);
  const unreadTail = g.stateUnread ? ' 스캔 상태 파일을 읽지 못해 스캔한 인터페이스 수는 모릅니다.' : '';
  if (n > 0) return { tone: TONE.red, text: `게스트 NIC 에서 이 기간 드롭 · 오류 패킷 ${countText(n)}개가 기록됐습니다(직전 스캔 값과의 차이).${unreadTail}` };
  if (g.noScanInWindow) return { tone: TONE.dim, text: '이 기간에는 게스트 스캔이 없었습니다 — 이 기간 게스트 NIC 드롭은 알 수 없습니다(0 이 아닙니다).' };
  if (g.compared === false) return { tone: TONE.dim, text: '아직 첫 게스트 스캔뿐이라 비교할 직전 값이 없습니다 — 드롭 · 오류가 늘었는지 알 수 없습니다(0 이 아닙니다).' };
  if (g.compared == null) return { tone: TONE.amber, text: `게스트 스캔(인터페이스 ${countText(g.scanIfaces)}개)에 이 기간 드롭 · 오류 기록이 없습니다 — 이 판 전에 쓴 스캔 기록이라 직전 값과 비교했는지는 모릅니다.` };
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

/** 법인 현황 포트 종류. */
export const KIND = Object.freeze({ uplink: ['스위치 사이', TONE.purple], host: ['가상화 호스트', TONE.blue], edge: ['가장자리', TONE.dim], unknown: ['LLDP 못 읽음', TONE.amber] });
export function kindText(k) { const x = KIND[k] || KIND.edge; return { label: x[0], tone: x[1] }; }

/** 그 포트를 쓰는 서버 글자 꼬리(외 n · 이름 모르는 MAC n · 다른 법인 n · 상한 · 법인 모름). */
export function serversTail(r) {
  const more = (numOrNull(r?.serversTotal) ?? 0) - (Array.isArray(r?.servers) ? r.servers.length : 0);
  const out = [];
  if (more > 0) out.push(`외 ${countText(more)}대`);
  if ((numOrNull(r?.unknownMacs) ?? 0) > 0) out.push(`이름 모르는 MAC ${countText(r.unknownMacs)}개`);
  if ((numOrNull(r?.otherMacs) ?? 0) > 0) out.push(`다른 법인 서버와만 맞은 MAC ${countText(r.otherMacs)}개(붙이지 않음)`);
  if (r?.macsTruncated) out.push('MAC 상한에 닿음');
  if (r?.corpUnfiltered) out.push('스위치의 법인을 몰라 모든 법인 서버와 맞춤');
  return out.join(' · ');
}

/**
 * 법인 현황 줄의 MAC 표 상태 — 못 읽은 것을 '배운 MAC 없음' 으로 말하지 않는다(v3.87 반증 R5-2 · R5-3 · 점검 B H2).
 *   ok = 읽음 → null(서버 칸을 그대로) · skipped = 조회 상한 밖 · never = 그 스위치 MAC 표를 아직 못 읽음 · over = 포트당 상한을 넘어 수집이 그 포트를 뺐다.
 *   failing(최근 수집 실패 — 앞선 값) · devTruncated(장비 MAC 표가 상한에서 잘림)는 꼬리로 덧붙인다.
 * @returns {{ text:string, tone:string }|null}
 */
export function macStateText(r) {
  const tail = [r?.macsFailing ? '최근 MAC 표 수집이 실패해 앞서 읽은 값입니다' : '', r?.macsDevTruncated ? '이 스위치 MAC 표가 장비 상한에서 잘렸습니다' : ''].filter(Boolean);
  const t = tail.length ? ` — ${tail.join(' · ')}` : '';
  switch (r?.macState) {
    case 'skipped': return { text: `MAC 표 조회 상한 밖이라 이 포트는 서버를 붙이지 못했습니다${t}`, tone: TONE.amber };
    case 'never': return { text: `이 스위치의 MAC 표를 아직 읽지 못했습니다(배운 MAC 이 없다는 뜻이 아닙니다)${t}`, tone: TONE.amber };
    case 'over': { const n = numOrNull(r?.overMacs); return { text: `이 포트에서 배운 MAC 이 ${n == null ? '포트당 상한보다' : `${countText(n)}개로 상한보다`} 많아 수집이 이 포트를 뺐습니다(스위치 · 가상화 묶음 링크일 수 있습니다)${t}`, tone: TONE.amber }; }
    case 'ok': return tail.length ? { text: tail.join(' · '), tone: TONE.amber } : null;
    default: return null;
  }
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

/** 법인 머리 줄의 드롭 · 오류 합 — 값을 못 읽은 포트가 있으면 부분 합임을 밝힌다. */
export function corpSumText(c) {
  const part = (n) => ((numOrNull(n) ?? 0) > 0 ? `(값 없는 포트 ${countText(n)}개 제외)` : '');
  // clipped = 전체 포트 상한에 닿아 많은 순 앞부분만 읽었다 — 법인 합도 그 줄들만의 합이다(점검 B L1)
  return `포트 ${countText(c?.ports)}개 · 드롭 ${countText(c?.drop)}${part(c?.dropUnread)} · 오류 ${countText(c?.err)}${part(c?.errUnread)}${c?.clipped ? ' · 상한 안 줄만의 합' : ''}`;
}

/** 경로 끝 후보에서 다른 법인 것을 뺀 수(pathCompute endCorps — 같은 사설 주소가 다른 법인에도 있을 때). */
export function otherCorpNotes(p) {
  const out = [];
  for (const [w, e] of [['A', p?.a], ['B', p?.b]]) {
    const n = numOrNull(e?.otherCorp) ?? 0;
    if (n > 0) out.push(`${w} 주소로 찾은 위치 후보 중 다른 법인 스위치 ${countText(n)}곳을 뺐습니다(같은 사설 주소를 쓰는 다른 법인 서버).`);
  }
  return out;
}

/** 경로는 지금 자료(최신 LLDP · 경로 표)로 그리고 포트 값은 기간 합이다 — 기간 동안 경로가 바뀌었을 수 있다(점검 B L6). */
export const PATH_NOW_NOTE = '경로는 **지금** 읽어 둔 LLDP · 경로 표로 그렸고, 포트 값은 고른 기간의 합입니다 — 그 기간에 경로가 바뀌었다면 예전 경로의 포트는 여기 없습니다.';
