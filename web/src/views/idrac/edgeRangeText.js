// iDRAC 스캔 대역 › '법인 대역 대조'(v3.124 — iDRAC 법인 전환 5-1 · 시안 docs/design/corp-federation-idrac)의 순수 판정 · 문구(시험 edgeRangeText.test.js).
import { unitText } from '../unitText.js';
import { recvAgo } from '../edgeVcRegistryText.js';

/** 대조 상태 → 배지 색 · 설명. 키는 서버 central/edgeIdracRanges.js RANGE_COMPARE_STATES 와 같다(라벨은 서버 값을 쓴다). */
export const RANGE_STATE_TONE = Object.freeze({
  'corp-deleted': { color: 'red', hint: '담당 엣지에서 이 대역이 지워졌습니다 — 항목과 찾은 서버의 이력은 그대로입니다. 아래 표에서 확인하고 지우거나 그대로 두세요.' },
  corp: { color: 'green', hint: '법인 관리 대역입니다 — 대역 · 계정 · 스캔은 법인 포탈(엣지)이 주인이고 중앙에는 계정이 없습니다.' },
  switching: { color: 'blue', hint: '법인 관리로 넘어가는 중입니다 — 넘겨주는 대역은 엣지 저장과 첫 스캔이 확인될 때까지 중앙 스캔과 비밀번호가 그대로이고, 중앙이 직접 스캔하던 대역은 엣지의 다음 보고를 기다립니다.' },
  target: { color: 'blue', hint: '스캔은 엣지가 하는데 대역과 계정은 중앙에만 있습니다 — 법인 관리로 바꿀 대상입니다.' },
  both: { color: 'green', hint: '중앙 대역과 같은 IP 를 엣지도 등록해 두었습니다 — 엣지 수집이 확인되면 법인 관리로 전환합니다. 그때까지 화면 자료는 중앙 수집분입니다.' },
  diff: { color: 'amber', hint: '중앙과 엣지의 대역이 일부만 겹칩니다 — 어느 쪽이 맞는지 사람이 봐야 합니다.' },
  'edge-only': { color: 'amber', hint: '중앙 대역과 짝이 되지 않은 엣지 등록입니다 — 승인 대기입니다. 아래 표에서 법인을 정해 승인하세요. 승인 전에는 이 대역에서 찾은 서버가 법인 미지정으로 보입니다. 스캔은 그 엣지가 스스로 합니다.' },
  'need-token': { color: 'amber', hint: '공유 토큰 엣지가 올린 대역입니다 — 어느 엣지인지 인증되지 않아 중앙 대역과 견주지 않습니다. 개별 토큰을 발급하면 승인 대기로 바뀝니다.' },
  central: { color: 'gray', hint: '중앙이 직접 스캔하고 짝이 되는 엣지 등록이 보이지 않습니다 — 지금처럼 중앙 관리입니다.' },
});
/** 상태 순서(사람이 볼 것 먼저) — 칩 순서와 상태 열 정렬 값. */
export const RANGE_STATE_ORDER = ['corp-deleted', 'switching', 'diff', 'edge-only', 'need-token', 'target', 'both', 'corp', 'central'];

const FLAG_TEXT = Object.freeze({
  'no-summary': '엣지 요약 없음 — 옛 판이거나 아직 받지 못함',
  stale: '대역 요약 낡음',
  unreadable: '법인 대역 못 읽음',
  'corp-unknown': '엣지의 법인을 하나로 정할 수 없음 — 같은 법인인지 확인 필요',
  'ranges-cut': '대역이 많아 일부만 받음',
  'bad-ranges': '쓸 수 없는 대역 표기 있음',
  'no-ips': '스캔할 주소 없음',
  'local-collector': '중앙의 로컬 수집 프로세스',
  'local-unknown': '로컬 수집 프로세스인지 확인 못 함',
  partial: '엣지 목록을 다 받지 못함',
  'shared-only': '공유 토큰 요약뿐 — 견주지 않음',
  'overlaps-corp': '법인 관리 대역과 주소가 겹침',
  'corp-unread': '엣지에 정해 둔 법인을 읽지 못함',
  'corp-differs': '엣지에 정해 둔 법인과 다름',
  'over-cap': '주소 4,096개 초과 — 앞부분만 스캔',
  'also-partial': '일부 겹치는 엣지 등록이 더 있음',
});
/** 표지 한 칸의 글 — '낡음' 은 마지막 수신 시각을 붙인다. */
export function rangeFlagText(f, row, now = Date.now()) {
  const t = FLAG_TEXT[f] || f;
  return f === 'stale' ? `${t} · 마지막 수신 ${recvAgo(row?.lastRecvAt, now)}` : t;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 대역 목록 한 줄 — 앞 몇 개만, 나머지는 수로. */
export function rangesText(ranges, max = 4, total = null) {
  const l = Array.isArray(ranges) ? ranges.filter(Boolean) : [];
  if (!l.length) return '—';
  const n = Math.max(l.length, num(total) ?? 0);
  return n > max ? `${l.slice(0, max).join(', ')} 외 ${n - max}개` : l.join(', ');
}
/** 대역 겹침(결정 I5) — 엣지 이름 · 겹치는 IP 수. 겹치지 않으면 ''. */
export function overlapText(row) {
  const l = row?.overlaps || []; if (!l.length) return '';
  return `대역 겹침 — ${l.slice(0, 3).map((o) => `${o.agent} · IP ${o.ips}개${o.unknownCorp ? '(법인을 몰라 같은 망인지 확인 필요)' : ''}`).join(', ')}${l.length + (row.overlapsMore || 0) > 3 ? ` 외 ${l.length + (row.overlapsMore || 0) - 3}곳` : ''}`;
}
/** 스캔 대역 표의 '등록 상태' 칸 — 시안 문구. 중앙 직접 대역은 null('—'). { color, text } */
export function rangeStatusOf(row, labels = {}) {
  if (!row || row.state === 'central') return null;
  if (row.state === 'corp') {
    const f = (row.flags || []).find((x) => ['no-summary', 'shared-only', 'unreadable', 'stale', 'partial', 'corp-differs'].includes(x));
    return f ? { color: 'amber', text: FLAG_TEXT[f] } : { color: 'green', text: '일치' };
  }
  return { color: RANGE_STATE_TONE[row.state]?.color || 'gray', text: labels[row.state] || row.state };
}
/** '스캔 요청' 상태 한 줄 — 없으면 null. { tone, text } */
export function scanRequestText(q, now = Date.now()) {
  if (!q) return null;
  const done = q.state === 'done';
  return { tone: q.active ? 'blue' : done ? 'green' : 'amber',
    text: `스캔 요청(${recvAgo(q.at, now)}) — ${done ? `끝남${num(q.found) != null ? ` · 발견 ${q.found}대` : ''}${num(q.authFailed) ? ` · 인증 실패 ${q.authFailed}대` : ''}${num(q.ownFailed) ? `(그중 자기 비밀번호로 등록된 장비 ${q.ownFailed}대)` : ''}` : q.text}` };
}
/** 스캔 요청을 누를 수 없는 사유 — 누를 수 있으면 ''. */
export function scanRequestBlock(row, enabled = true) {
  if (!row) return '엣지 요약을 읽는 중이거나 읽지 못했습니다.';
  if (row.state === 'switching') return '전환 중입니다 — 엣지의 다음 보고 뒤에 요청하세요.';
  if (row.state !== 'corp') return '법인에서 삭제된 대역입니다.';
  if (!enabled) return '법인이 꺼 둔 대역입니다 — 법인 포탈에서 켜야 합니다.';
  if (row.scanRequest?.active) return '이미 요청했습니다.';
  if (!row.edge?.length || (row.flags || []).some((f) => ['stale', 'unreadable'].includes(f))) return '담당 엣지의 요약이 없거나 오래됐습니다 — 엣지 통신을 확인하세요.';
  if (!row.scanReq) return '엣지 업그레이드 필요 — 스캔 요청을 모르는 판입니다.';
  return '';
}
/** 법인 포탈(엣지) — 중앙이 정한 법인 · 데이터센터(읽기 전용). v = 이 대역의 중앙 보기 · known = 중앙이 목록을 돌려준 적이 있다. */
export function centralPlaceText(v, known) {
  if (!v) return known ? '중앙에 아직 없음' : '—';
  if (v.state === 'corp') return `${v.corp || '—'} · ${v.site === null ? '데이터센터 모름(중앙이 읽지 못함)' : v.site || '데이터센터 미지정'}`;
  return { pending: '중앙 승인 대기', switching: '전환 중', central: '중앙 관리 대역과 짝' }[v.state] || '—';
}

/** 겹치는 엣지 등록이 없는 행의 엣지 칸 — 그 엣지 목록을 다 알 때만 '없음', 아니면 '모름'. */
export function noEdgeText(row) {
  return (row?.flags || []).some((f) => ['no-summary', 'shared-only', 'partial', 'unreadable'].includes(f)) ? '모름' : '없음';
}
const LAST_STATE_TEXT = { fail: ' · 실패', stopped: ' · 중지됨', auth: ' · 로그인 실패' };

/** 마지막 스캔 — 기록이 없으면 '스캔 기록 없음'(0대가 아니다). */
export function lastScanText(last, now = Date.now()) {
  if (!last || num(last.at) == null) return '스캔 기록 없음';
  const f = num(last.found); const a = num(last.authFailed);
  return `마지막 스캔 ${recvAgo(last.at, now)}${LAST_STATE_TEXT[last.state] || ''}${f != null ? ` · 발견 ${f}대` : ''}${a ? ` · 인증 실패 ${a}대` : ''}${num(last.ownFailed) ? `(그중 자기 비밀번호로 등록된 장비 ${last.ownFailed}대)` : ''}${num(last.authSkipped) ? ` · 인증 정지로 건너뜀 ${last.authSkipped}대` : ''}${num(last.own) ? ` · 자기 비밀번호로 등록돼 로그인하지 않은 장비 ${last.own}대` : ''}`;
}

/** 엣지 스캔 주기 — 모르면 '—' · 0 은 끔. */
export function intervalText(ms) {
  const v = num(ms);
  if (v == null) return '—';
  if (v <= 0) return '꺼짐(수동만)';
  const h = v / 3_600_000;
  return h >= 1 ? `${Math.round(h * 10) / 10}시간` : `${Math.max(1, Math.round(v / 60_000))}분`;
}

/** 넘겨주기 상태 한 줄 — 없으면 null. { tone, text } */
export function handoverText(h, now = Date.now(), passwords = null) {
  if (!h) return null;
  if (!h.active) return { tone: 'red', text: `넘겨주기 실패 — ${h.reason}. ${num(passwords) === 0 ? '중앙에 비밀번호가 없어 중앙 스캔이 멈춰 있습니다 — 계정을 다시 입력하세요. ' : h.edited ? '' : '중앙 스캔과 비밀번호는 그대로입니다. '}${h.edgeCopy ? '엣지에도 넘겨받은 대역이 남아 스스로 스캔합니다 — 쓰지 않으려면 법인 포탈에서 지우세요.' : ''}`.trim() };
  return { tone: h.hold ? 'amber' : 'blue', text: `${h.reason}${num(h.at) ? ` · 시작 ${recvAgo(h.at, now)}` : ''}` };
}

/** 중앙 직접 대역의 수 대조 한 줄(서비스 태그 기준 — 5-4). 없으면 ''. 못 받은 수는 0 이 아니라 '모름'. */
export function directCountText(c) {
  if (!c) return '';
  const hand = num(c.manual) ? ` · 이 대역이 등록하지 않은 서버 ${c.manual}대는 중앙에 그대로 둡니다` : '';
  if (num(c.edge) == null) return `서버 중앙 ${unitText(num(c.central), '대')} · 엣지 모름${hand}`;
  return `서버 중앙 ${c.central}대 · 엣지 ${c.edge}대 — 서비스 태그로 양쪽 ${c.both}대${c.foundOnly ? `(그중 ${c.foundOnly}대는 엣지가 발견만 하고 아직 값을 수집하지 못함)` : ''} · 중앙에만 ${c.centralOnly}대 · 엣지에만 ${c.edgeOnly}대${c.unknown ? ` · 태그 모름 ${c.unknown}대` : ''}${c.edgeDropped ? ` · 엣지 목록에서 받지 못한 서버 ${c.edgeDropped}대(어느 대역인지 모름)` : ''}${hand}`;
}
/** 한쪽에만 있는 서버 이름 — 미리 보기와 칸 설명에 쓴다. 없으면 ''. */
export function oneSideNames(c) {
  const part = (label, n, l) => (n ? `${label}: ${(l || []).join(', ')}${n > (l || []).length ? ` 외 ${n - (l || []).length}대` : ''}` : '');
  return c ? [part('중앙에만 있는 서버(전환하면 목록에서 빠집니다)', c.centralOnly, c.centralOnlyNames), part('엣지가 발견만 한 서버(전환하면 엣지가 수집할 때까지 값이 비어 있습니다)', c.foundOnly, c.foundOnlyNames), part('태그를 몰라 맞추지 못한 중앙 서버(전환하면 목록에서 빠집니다)', c.centralUnknown, c.centralUnknownNames), part('난수로 바꾼 비밀번호로 엣지가 수집하는지 확인되지 않은 서버(전환하면 중앙의 서버별 비밀번호를 지웁니다 — 먼저 비밀번호 일괄 변경의 기록에서 값을 보고 법인 포탈에 넣으세요)', c.randOnly, c.randOnlyNames), part('엣지에만 있는 서버', c.edgeOnly, c.edgeOnlyNames), part('중앙에 남는 서버(중앙이 계속 로그인합니다)', c.manual, c.manualNames)].filter(Boolean).join(' · ') : '';
}

/** 전환 미리 보기 한 줄 — 대상 대역 · 넘겨줄 계정 수 · 지워질 비밀번호 수. */
export function convertPreviewText(r) {
  const n = r?.plan?.length || 0;
  if (!n) return '전환할 수 있는 대역이 없습니다.';
  const d = r.plan.filter((x) => x.kind === 'direct'); const h = n - d.length;
  const direct = d.length ? `중앙이 직접 스캔하던 대역 ${d.length}개는 바로 엣지 자료로 바꿉니다 — 중앙 스캔과 서버 ${unitText(num(r.totals?.servers), '대')}의 중앙 수집을 멈추고, 중앙의 대역 비밀번호 ${d.reduce((a, x) => a + (x.passwords || 0), 0)}개와 서버별 비밀번호 ${d.reduce((a, x) => a + (x.serverAccounts || 0), 0)}개를 지웁니다. 이력은 서비스 태그로 이어 봅니다.` : '';
  if (!h) return direct;
  if (d.length) return `${direct} 나머지 대역 ${h}개는 엣지에 한 번 넘겨주고(계정 ${unitText(num(r.totals?.accounts), '개')}), 엣지 첫 스캔이 확인되면 중앙 비밀번호를 지웁니다.`;
  return `대역 ${n}개를 엣지에 한 번 넘겨줍니다 · 넘겨줄 계정 ${unitText(num(r.totals?.accounts), '개')} · 엣지 첫 스캔이 확인되면 지울 중앙 비밀번호 ${unitText(num(r.totals?.passwords), '개')}. 그 전까지 중앙 스캔은 그대로입니다.`;
}

/** 엣지 한 줄의 상태 문구 — 공유 토큰 > 못 읽음 > 낡음 > 정상. */
export function rangeEdgeStatusText(e, now = Date.now()) {
  if (!e) return '';
  if (e.shared) return '공유 토큰 — 승인 대기(개별 토큰 필요)';
  if (e.unreadable) return `법인 대역 못 읽음(${e.unreadable.code || '오류'}) — 마지막으로 받은 목록을 보여 줍니다`;
  if (e.stale) return `대역 요약 낡음 — 마지막 수신 ${recvAgo(e.recvAt, now)}`;
  if (e.dropped) return `받지 못한 항목 ${e.dropped}건(형식 · 중복)`;
  return '정상';
}

/** 옛 엣지별 배정 수 — 못 읽었으면 0 으로 말하지 않는다. */
export function legacyText(l) {
  if (!l) return '';
  if (l.unreadable) return '옛 엣지별 배정: 파일을 읽지 못해 모름';
  const n = num(l.count);
  return n != null ? `옛 엣지별 배정이 남은 엣지 ${n}곳${num(l.withPassword) ? ` (계정 저장 ${l.withPassword}곳)` : ''}` : '';
}

/** 표 행 거르기 — 상태 키(all = 전체) + 검색(법인 · 서비스 · 대역 · 엣지). nameOf = 법인 id → 이름. */
export function filterRangeRows(rows, state, q, nameOf = (x) => x) {
  const needle = String(q || '').trim().toLowerCase();
  return (Array.isArray(rows) ? rows : []).filter((r) => (state === 'all' || r.state === state)
    && (!needle || [r.central?.datacenterId, r.central ? nameOf(r.central.datacenterId) : '', r.central?.service, r.central?.agent, ...(r.central?.ranges || []),
      ...(r.edge || []).flatMap((e) => [e.agent, e.service, ...(e.ranges || [])])].some((v) => String(v || '').toLowerCase().includes(needle))));
}

/** 엣지 포탈의 한 줄(시안: '이 대역은 중앙에 요약으로 올라갑니다 · 마지막으로 올린 시각 · 중앙이 받은 판'). { tone, text } */
export function edgePushLine(push, now = Date.now()) {
  const head = '이 대역은 중앙에 요약으로 올라갑니다(계정 · 비밀번호는 올리지 않습니다)';
  if (!push) return { tone: '', text: `${head} · 보내기 상태를 알 수 없습니다` };
  if (!push.enabled) return { tone: 'amber', text: '중앙 토큰이 없어 이 대역의 요약을 중앙에 올리지 않습니다' };
  const l = push.last;
  if (!l) return { tone: '', text: `${head} · 아직 보내지 않았습니다` };
  if (!l.ok) return { tone: 'amber', text: `${head} · ${recvAgo(l.at, now)} 보내기 실패: ${l.reason || '사유 모름'}` };
  const gen = num(l.gen);
  return { tone: l.unreadable || l.needAgentToken || l.dropped || l.truncated ? 'amber' : '',
    text: `${head} · 마지막으로 올린 때 ${recvAgo(l.at, now)} · 중앙이 받은 판 ${gen ? new Date(gen).toLocaleString('ko-KR', { hour12: false }) : '—'}`
      + `${l.unreadable ? ` · 대역 파일을 읽지 못해(${l.unreadable}) 목록은 올리지 못했습니다` : ` · 대역 ${unitText(num(l.accepted), '건')}`}`
      + `${l.dropped || l.truncated ? ` · 중앙이 받지 않은 항목 ${(l.dropped || 0) + (l.truncated || 0)}건` : ''}`
      + `${l.needAgentToken ? ' · 공유 토큰이라 중앙에서 승인 대기로만 보입니다(개별 토큰 필요)' : ''}` };
}
