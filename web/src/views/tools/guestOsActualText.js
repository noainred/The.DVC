// views/tools/guestOsActualText.js — Guest OS 도구 실제 설치 OS VM 목록(실제 OS 4단계)의 순수 글. 판정은 서버(inventory/osActual.js) — 여기는 글만.
import { LIFE_TEXT, LIFE_TONE, LIFE_ORDER, REASON_TEXT } from './realOsProbeText.js';
import { dayStamp } from '../../dayStamp.js';
import { toCsv } from '../../util/csv.js';
import { numOrNull } from '../../numOrNull.js';   // 못 읽은 값은 0 이 아니다(루트 규칙 — 한 벌)   // v3.80 지정 목록 CSV — 수식 가드 한 벌

const n = (v) => (Number.isFinite(v) ? v : 0);

/** 칩(시안 ② — 전체 · 지원 종료 · 표준 지원 종료 · 최신 마이너 아님 · 설정값과 다름 · 확인 안 됨). 0 인 상태 칩은 숨기되 전체 · 확인 안 됨은 늘 보인다. */
export function actualChips(d) {
  const c = d?.counts || {};
  const list = [
    ['all', '전체'], ['ended', LIFE_TEXT.ended], ['standardEnded', '표준 지원 종료'], ['notLatestMinor', LIFE_TEXT.notLatestMinor],
    ['configDiff', '설정값과 다름'], ['unconfirmed', '확인 안 됨'], ['manual', '수동 지정'],   // v3.80 수동 지정 — 누르면 지정 목록
  ];
  // v3.80 'manual' 칩 수는 지정 수(natureTotal — 지정한 VM 이 지금 인벤토리에 없어도 센다 · 반증 E A4: VM 이 모두 사라지면 칩이 숨어 지정 목록에 갈 길이 없었다)
  //   지정 파일을 기동 뒤 한 번도 못 읽었으면 지정 수를 모른다 — null('—' · 칩은 보인다: 지정 목록에서 이유를 본다 · 3회차 화면 확인)
  const countOf = (key) => {
    if (key !== 'manual') return n(c[key]);
    if (Number.isFinite(d?.natureTotal)) return d.natureTotal;
    return d?.natureNeverRead ? null : n(c[key]);
  };
  return list.map(([key, label]) => ({ key, label, count: countOf(key) })).filter((x) => x.key === 'all' || x.key === 'unconfirmed' || x.count > 0 || x.count === null || x.key === d?.chip);
}

/** 지원 상태 칸 — 배지(판정) · 어플라이언스 '제조사 관리' · 확인 안 됨 '판정 안 함' + 사유. sort 는 정렬 열쇠. */
export function statusBadge(r) {
  if (!r?.os) return { badge: false, text: '판정 안 함', sub: r?.reason ? (REASON_TEXT[r.reason] || r.reason) : null, sort: 'zz' };
  if (r.status === 'vendor') return { badge: true, text: '제조사 관리', tone: 'gray', sub: null, sort: 'y-vendor' };
  const t = LIFE_TEXT[r.status] || '기준 없음';
  const sub = r.end ? `${r.end} 까지` : null;
  // v3.71(5축 L8): 정렬 열쇠는 심한 순(LIFE_ORDER 순번) — 상태 키의 알파벳 순이 아니다
  const rank = LIFE_ORDER.indexOf(r.status);
  return { badge: true, text: t, tone: LIFE_TONE[r.status] || 'gray', sub, sort: `${String(rank >= 0 ? rank : 98).padStart(2, '0')}-${r.status}` };
}

const productText = (p) => (p && typeof p === 'object' ? [p.vendor, p.name, p.version].filter(Boolean).join(' ') : '');
/**
 * 성격 · 제품 칸 — 어플라이언스(제품 이름 · 제조사) · 시스템 VM · 일반 VM.
 *   v3.80: 수동 지정이면 manual(파란 '수동 지정' 표시) · sub = 지정자 · 날짜(관리자 판본에만 지정자) · 일반 VM 으로 지정했으면 '자동 판정은 어플라이언스(제품)'.
 */
export function natureText(r) {
  const manual = r?.manual === 'appliance' || r?.manual === 'general';
  const day = manual && Number.isFinite(r.manualAt) ? dayStamp(r.manualAt) : '';
  const whoParts = manual ? [r.manualBy, day].filter(Boolean) : [];   // 지정자 · 날짜(조각 — 화면이 따로 가두고 날짜는 끊지 않는다)
  const who = whoParts.join(' · ');
  if (r?.nature === 'appliance') {
    const name = productText(r.product);
    return { badge: '어플라이언스', text: name || (manual ? '제품 이름 없음' : '제품 정보'), manual, sub: who || null, subParts: whoParts };
  }
  // 시스템 VM(확장이 관리) 표시는 성격 지정과 다른 축이라 그대로 두되, 지정한 성격은 말한다(디버깅 1회차: '시스템 VM · 수동 지정' 만 보여 무엇으로 지정했는지 몰랐다)
  if (r?.nature === 'system') return { badge: '시스템 VM', text: manual ? `${NATURE_TO[r.manual] || ''} 지정` : '', manual, sub: who || null, subParts: whoParts };
  const autoSub = manual && r.auto === 'appliance' ? `자동 판정은 어플라이언스${productText(r.autoProduct) ? `(${productText(r.autoProduct)})` : ''}` : '';
  // subParts — 화면이 조각마다 <bdi> 로 가둔다(vCenter 제품 정보의 방향 제어 문자가 지정자 · 날짜를 뒤집지 않게 · 디버깅 2회차)
  const subParts = [autoSub, ...whoParts].filter(Boolean);
  return { badge: null, text: '일반 VM', manual, sub: subParts.join(' · ') || null, subParts };
}

/* ───────────── v3.80 VM 성격 수동 지정(설계 docs/design/real-os-nature · 사용자 컨펌 2026-12-06) ───────────── */

/** 쓰기 결과 코드(서버 inventory/natureManual.js · routes/api/guestOsNature.js) — writeOutcome.js 에 넘긴다. */
// unreadable — 쓰기 전에 거절한 503(파일 못 읽음 · 파일 쓰기 실패 natureWriteFailed — 아무것도 바뀌지 않았다 · 디버깅 2회차: 쓰기 실패가 500 '결과 모름' 이었다)
export const NATURE_CODES = Object.freeze({ changed: 'nature-changed', unreadable: Object.freeze(['natureUnreadable', 'natureWriteFailed']) });
/** 받지 않은 거절 가운데 목록을 다시 받아야 하는 코드 — VM id 가 다른 VM 을 가리킴(서버 사유를 그대로 보인다 · 디버깅 1회차) · 고유 ID 없음 · 겹침. */
export const NATURE_REFRESH_CODES = Object.freeze(['nature-vm-changed', 'no-key', 'dup-key']);
export const NATURE_LABEL = Object.freeze({ appliance: '어플라이언스', general: '일반 VM', auto: '자동 판정으로 되돌리기' });
/** 조사까지 붙인 성격(‘(으)로’ 를 쓰지 않는다) — 단추 · 결과 글. */
export const NATURE_TO = Object.freeze({ appliance: '어플라이언스로', general: '일반 VM 으로' });
/** 지원 상태 경고(Summary 4칸 중 경고 셋 — summaryOsActualText.supportCards 와 같은 집합). */
export const WARN_STATUS = Object.freeze(['ended', 'standardEnded', 'notLatestMinor']);
export const rowKey = (r) => `${r?.vcenterId}\n${r?.id}`;
/** 이 줄을 고를 수 없는 이유('' = 고를 수 있음) — 서버가 같은 이유로 전부 거절한다(고유 ID 없음 400 · 쓰기 범위 밖 403). */
export function pickBlock(r) {
  if (r?.noKey) return 'VM 고유 ID 를 읽지 못해 지정할 수 없음';
  if (r?.dupKey) return '같은 vCenter 에 고유 ID 가 겹친 VM 이 있어 지정할 수 없음';   // 5축 2회차 N4 — 서버 400 'dup-key' 와 같은 이유
  if (r?.ro) return '쓰기 범위 밖';
  return '';
}
/** 지원 상태 경고 이름(미리 보기 문장 · 지정 목록 셋째 줄 — 시안의 말). */
const WARN_NAME = Object.freeze({ ended: '지원 종료', standardEnded: '표준 지원 종료', notLatestMinor: '최신 마이너 아님' });
/**
 * 저장 전 미리 보기 문장(시안 real-os-nature ① Main) — '지정하면 **지원 상태 경고에서 3대가 빠집니다** — 지원 종료 2 · 최신 마이너 아님 1. Summary 의 어플라이언스 수는 436 → 439 가 됩니다.'
 *   수는 서버 POST /tools/guest-os/nature/preview 의 지정 전후 Summary 지원 상태 칸(판정 함수 한 벌 — 웹이 고른 줄만 세면 다른 VM 의 '최신 마이너 아님' 변화를 놓친다 · 5축 M2).
 *   시안에 그려지지 않은 경우(늘어남 · 둘 다 · 변화 없음 · 되돌리기)는 같은 꼴로. 좁은 화면(시안 ④)은 Summary 문장을 뺀다(부르는 쪽 — summary 를 그리지 않는다).
 * @returns {{ pre:string, lead:string, tail:string, summary:string }}  pre 는 굵지 않은 앞말('지정하면')
 */
export function previewText(d, nature = 'appliance') {
  const b = d?.before; const a = d?.after;
  if (!b || !a) return { pre: '', lead: '', tail: '', summary: '' };
  const num = (v) => (Number.isFinite(v) ? v : 0); const f = (v) => v.toLocaleString('en-US');
  const down = []; const up = []; let dec = 0; let inc = 0;
  for (const k of WARN_STATUS) {
    const x = num(a[k]) - num(b[k]);
    if (x < 0) { dec -= x; down.push(`${WARN_NAME[k]} ${f(-x)}`); } else if (x > 0) { inc += x; up.push(`${WARN_NAME[k]} ${f(x)}`); }
  }
  const back = nature === 'auto';
  const pre = back ? (dec || inc ? '되돌리면' : '되돌려도') : (dec || inc ? '지정하면' : '지정해도');
  const lead = dec && inc ? `지원 상태 경고에서 ${f(dec)}대가 빠지고 ${f(inc)}대가 들어갑니다`
    : dec ? `지원 상태 경고에서 ${f(dec)}대가 빠집니다`
      : inc ? `지원 상태 경고에 ${f(inc)}대가 들어갑니다` : '지원 상태 경고 수는 그대로입니다';
  const tail = dec && inc ? `빠짐 ${down.join(' · ')} / 들어감 ${up.join(' · ')}` : [...down, ...up].join(' · ');
  const summary = num(a.appliance) !== num(b.appliance) ? `Summary 의 어플라이언스 수는 ${f(num(b.appliance))} → ${f(num(a.appliance))} 가 됩니다.` : '';
  return { pre, lead, tail, summary };
}
/**
 * 지정 칸 머리의 '지금 판정'(시안 ① · ④ — '지금 판정: 일반 VM(제품 정보 없음)'). 고른 줄의 판정이 여러 가지면 '… 2 · … 1' 로 센다.
 */
export function natureNowText(rows) {
  const of = (r) => {
    if (r?.nature === 'system') return '시스템 VM';
    if (r?.nature === 'appliance') return r.manual ? '어플라이언스(수동 지정)' : '어플라이언스(제품 정보)';
    return r?.manual ? '일반 VM(수동 지정)' : '일반 VM(제품 정보 없음)';
  };
  const m = new Map();
  for (const r of Array.isArray(rows) ? rows : []) m.set(of(r), (m.get(of(r)) || 0) + 1);
  if (m.size <= 1) return [...m.keys()][0] || '';
  return [...m].sort((x, y) => y[1] - x[1]).map(([k, c]) => `${k} ${c.toLocaleString('en-US')}`).join(' · ');
}
/** 지정 칸 머리의 이름 묶음(시안 — 'a · b (AZ) · c (OC2)': 이어지는 같은 vCenter 는 끝에 한 번). 앞의 max 대만. */
export function nameGroups(rows, max = 4) {
  const out = [];
  for (const r of (Array.isArray(rows) ? rows : []).slice(0, max)) {
    const vc = r.vcenterName || r.vcenterId || '';
    const last = out.at(-1);
    if (last && last.vc === vc) last.names.push(r.name); else out.push({ vc, names: [r.name] });
  }
  return out;
}
/**
 * 지정 목록 '실제 OS · 지원 상태' 칸의 셋째 줄(시안 ② Manage) — 이 지정이 지원 상태 경고에 한 일. 판정을 바꾼 지정(자동 판정과 다름)만:
 *   어플라이언스로 지정 · 일반 VM 이라면 경고 상태 → '지원 종료를 경고에서 뺌' · 일반 VM 으로 지정 · 지금 경고 상태 → '경고에 포함'.
 */
const JOSA_EUL = Object.freeze({ ended: '를', standardEnded: '를', notLatestMinor: '을' });
export function natureEffectText(r) {
  if (!r?.vm?.os || !r.auto || r.auto === r.nature) return '';
  if (r.nature === 'appliance') { const st = r.vm.generalStatus; return WARN_STATUS.includes(st) ? `${WARN_NAME[st]}${JOSA_EUL[st]} 경고에서 뺌` : ''; }
  return WARN_STATUS.includes(r.vm.status) ? '경고에 포함' : '';
}
/**
 * 지정 칸이 보내는 본문(PUT /tools/guest-os/nature) — 대상은 VM id 로(서버가 고유 ID 를 찾는다) · 판 전제는 그 줄의 지정 판(없으면 null) ·
 *   제품 이름은 어플라이언스일 때만 · 되돌리기는 사유를 보내지 않는다(서버가 지웠던 지정의 사유를 감사에 남긴다).
 */
export function natureBody(rows, nature, product = '', reason = '') {
  return {
    nature, product: nature === 'appliance' ? String(product || '') : '', reason: nature === 'auto' ? '' : String(reason || ''),
    // uuid — 화면이 본 VM(고유 ID). 서버가 지금 그 VM id 의 VM 과 대조한다(반증 E B2 — moref 를 다시 받은 VM 에 지정이 붙지 않게)
    targets: (Array.isArray(rows) ? rows : []).map((r) => ({ vcenterId: r.vcenterId, vmId: r.id, ...(r.uuid ? { uuid: r.uuid } : {}), expectRev: r.manual && Number.isFinite(r.manualRev) ? r.manualRev : null })),
  };
}
/** 미리 보기 요청 본문(POST /tools/guest-os/nature/preview) — 대상만(판 전제 · 사유는 저장 때). */
export const naturePreviewBody = (rows, nature) => ({ nature, targets: (Array.isArray(rows) ? rows : []).map((r) => ({ vcenterId: r.vcenterId, vmId: r.id })) });
/** 지정 목록에서 고른 것의 대상(되돌리기 · 다시 확인) — 고유 ID 와 그 줄의 판. */
export const natureListTargets = (rows) => (Array.isArray(rows) ? rows : []).map((r) => ({ vcenterId: r.vcenterId, uuid: r.uuid, expectRev: r.rev }));
/** 처음 고를 성격 — 고른 줄이 모두 어플라이언스면 '일반 VM', 아니면 '어플라이언스'(요구 원문 방향). */
export function defaultNature(rows) {
  const xs = Array.isArray(rows) ? rows : [];
  return xs.length && xs.every((r) => r?.nature === 'appliance') ? 'general' : 'appliance';
}

/**
 * 지정 파일 못 읽음 · 손상 배너 글(VM 목록 · Summary · 점검 카드 한 벌). 처음부터 못 읽었는지는 서버가 안다(natureNeverRead — 5축 2회차 N6: 추정으로 말하지 않는다).
 */
export function natureUnreadText(d) {
  return d?.natureNeverRead
    ? 'VM 성격 지정 파일(vm-nature-manual.json)을 포탈이 시작한 뒤 한 번도 읽지 못했습니다 — 수동 지정이 빠진 판정입니다(서버가 다시 읽으면 돌아옵니다).'
    : 'VM 성격 지정 파일(vm-nature-manual.json)을 지금 읽지 못해 마지막으로 읽은 지정으로 판정합니다(서버가 다시 읽으면 돌아옵니다).';
}
/**
 * 법인 엣지 포탈 안내(VM 목록 · 지정 목록 한 벌) — 지정은 중앙 포탈에서만 받고(서버 409 'central-only') 중앙의 지정은 이 화면에 반영되지 않는다(설계 §6).
 *   디버깅 2026-12-08: 엣지에서는 고르기가 없는데 이유가 어디에도 없었고, 지정 목록이 '줄을 골라 지정합니다' 라고 안내했다.
 */
export const NATURE_EDGE_TEXT = '법인 엣지 포탈입니다 — VM 성격 수동 지정은 중앙 포탈에서 하며, 중앙의 지정은 이 화면에 반영되지 않습니다(이 화면의 성격은 vCenter 제품 정보에 따른 자동 판정입니다).';
export const NATURE_EDGE_EMPTY = '법인 엣지 포탈에는 수동 지정이 없습니다 — 지정은 중앙 포탈에서 합니다.';
/** 지정 목록이 지정을 하나도 모르는 상태인가(기동 뒤 한 번도 못 읽음) — 수 칸은 '—' · 빈 목록 글은 '없음' 이 아니라 '못 읽음'(못 읽은 값은 0 이 아니다). */
export const natureListBlind = (d) => !!(d?.unreadable && d?.neverRead);
export const NATURE_BLIND_EMPTY = '지정 파일을 읽지 못해 지정을 보여 줄 수 없습니다 — 위 알림을 보세요.';
/** 지정 목록 화면의 못 읽음 배너 — 처음부터 못 읽었으면 목록이 비어 보인다(마지막으로 읽은 지정이 없다 · 서버 neverRead). */
export function natureListUnreadText(d) {
  return d?.neverRead
    ? '지정 파일(vm-nature-manual.json)을 포탈이 시작한 뒤 한 번도 읽지 못해 지정이 하나도 보이지 않습니다 — 그동안 바꿀 수 없습니다(서버가 다시 읽으면 풀립니다).'
    : '지정 파일(vm-nature-manual.json)을 읽지 못해 마지막으로 읽은 지정을 보여 줍니다 — 그동안 바꿀 수 없습니다(서버가 다시 읽으면 풀립니다).';
}
/**
 * 지정 파일의 항목 문제 배너 글(Summary · 점검 카드 · VM 목록 · 지정 목록 한 벌 — 반증 E 4회차 S-5: Summary · 점검 카드는 표지를 받고도 그리지 않았다).
 *   상한 넘침(natureOverLimit · 지정 목록은 overLimit) · 읽을 수 없거나 겹친 항목(natureDropped · dropped) — 둘 다 판정에서 빠지고 저장을 막는다(그 항목이 지워지지 않게). 없으면 [].
 */
export function natureFileIssueText(d) {
  const over = numOrNull(d?.natureOverLimit ?? d?.overLimit);
  const dropped = numOrNull(d?.natureDropped ?? d?.dropped);
  const out = [];
  if (over > 0) out.push(`VM 성격 지정 파일에 상한보다 많은 지정이 있어 앞의 것만 판정에 쓰고 저장을 막았습니다(넘친 ${over.toLocaleString('en-US')}건이 지워지지 않게) — 파일을 줄이세요.`);
  if (dropped > 0) out.push(`VM 성격 지정 파일에 읽을 수 없거나 같은 VM 을 두 번 적은 항목 ${dropped.toLocaleString('en-US')}건이 있어 판정에서 빼고 저장을 막았습니다(그 항목이 지워지지 않게) — 파일을 고치세요.`);
  // 바꿔 읽은 항목(반증 E 5회차 T-1) — 저장은 막지 않는다(글 · 확인 시각 같은 부가 칸뿐) · 다음 저장 때 파일도 그렇게 바뀌므로 알린다
  const altered = numOrNull(d?.natureAltered ?? d?.altered);
  if (altered > 0) out.push(`VM 성격 지정 파일의 항목 ${altered.toLocaleString('en-US')}건을 규칙에 맞게 고쳐 읽었습니다(긴 글 자름 · 지정보다 앞선 확인 시각 · 모르는 칸) — 다음 저장 때 파일도 그렇게 바뀝니다.`);
  // 범위 계정 — 범위 밖 항목의 수는 받지 않는다(서버가 빼고 보낸다). 저장이 막힌 이유만(디버깅 1회차)
  if (d?.natureIssueElsewhere || d?.issueElsewhere) out.push('VM 성격 지정 파일에 이 계정 범위 밖의 고쳐야 할 항목이 있어 지금은 저장할 수 없습니다 — 전체 범위 관리자에게 파일을 고쳐 달라고 알리세요.');
  // 법인 엣지 — 지정은 중앙에서만 받으므로 엣지에 남은 지정 파일은 판정에 쓰지 않는다(서버 natureState · 디버깅 1회차)
  const edge = numOrNull(d?.natureEdgeIgnored ?? d?.edgeIgnored);
  if (edge > 0) out.push(`이 엣지 포탈에 VM 성격 지정 파일(vm-nature-manual.json)이 있지만 그 지정 ${edge.toLocaleString('en-US')}건은 판정에 쓰지 않습니다 — 지정은 중앙 포탈에서 합니다(필요 없으면 파일을 지워도 됩니다).`);
  else if (d?.natureEdgeFileUnreadable || d?.edgeFileUnreadable) out.push('이 엣지 포탈에 VM 성격 지정 파일(vm-nature-manual.json)이 있지만 판정에 쓰지 않습니다(읽을 수 없는 파일) — 지정은 중앙 포탈에서 합니다(필요 없으면 파일을 지워도 됩니다).');
  return out;
}
/**
 * 손상 배너 글 — 서버가 준 가장 새 보존 파일(natureCorruptFile · 지정 목록은 corruptFile — { name, at })의 이름 · 날짜를 보인다(지울 파일을 알게 · 반증 E 3회차 R-3).
 *   보존 파일이 남아 있는 동안 켜져 있다 — 새로 저장해도 풀리지 않는다(디버깅 1회차: 저장이 표지를 지워 앞의 지정이 사라진 사실이 어디에도 남지 않았다).
 */
export function natureCorruptText(d) {
  const f = d?.natureCorruptFile || d?.corruptFile;
  const name = f && typeof f.name === 'string' && f.name ? f.name.slice(0, 120) : 'vm-nature-manual.json.corrupt.*';
  const day = f && Number.isFinite(f.at) ? dayStamp(f.at) : '';
  // 되살리는 길(디버깅 2회차: '다시 지정' 만 알려 사유 · 지정자 · 날짜를 잃는 길뿐이었다 — 앞의 보이지 않는 BOM 하나로도 손상이 됐다)
  return `VM 성격 지정 파일이 손상돼 옆에 보존된 파일(${name}${day ? ` · ${day}` : ''})이 있습니다 — 손상 전의 수동 지정이 판정에서 빠졌을 수 있습니다. 보존 파일을 고쳐 원래 이름(vm-nature-manual.json)으로 되돌리면 지정이 돌아오고, 필요 없으면 지우면 이 알림이 사라집니다.`;
}
/**
 * 지정 파일 배너 한 벌(Summary · 점검 카드 · VM 목록 · 지정 목록 — 디버깅 1회차: Summary · 점검 카드는 못 읽음 · 손상 가운데 하나만 그려 '저장하면 풀린다' 와 저장 503 이 엇갈렸다).
 *   list — 지정 목록 응답(칸 이름이 unreadable · corrupt · neverRead). 못 읽음 → 손상 → 항목 문제 순.
 * @returns {string[]}
 */
export function natureFileBanners(d, { list = false } = {}) {
  const out = [];
  if (list ? d?.unreadable : d?.natureUnreadable) out.push(list ? natureListUnreadText(d) : natureUnreadText(d));
  if (list ? d?.corrupt : d?.natureCorrupt) out.push(natureCorruptText(d));
  return out.concat(natureFileIssueText(d));
}
/** 지정 목록 — 실제 OS 저장소를 못 읽는 동안(storeUnavailable — 디버깅 2회차: 'OS 가 바뀜 0' · '정상' 으로만 보였다). */
export const NATURE_STORE_DOWN_TEXT = '실제 OS 저장소(os-inventory.db)를 지금 읽지 못해 지정한 뒤 OS 가 바뀌었는지 확인하지 못했습니다 — 그 지정은 ‘확인 못 함’ 으로 보입니다(저장소가 다시 열리면 돌아옵니다 — 계속되면 서비스 점검의 실제 OS 기록 행에서 원인을 확인하세요).';
/** 지정 목록 상태 글(서버 inventory/natureView.js state). */
export const NATURE_STATE_TEXT = Object.freeze({ review: '다시 확인', cleanup: '정리 대상', unknown: '확인 못 함', ok: '정상' });
export const NATURE_STATE_TONE = Object.freeze({ review: 'amber', cleanup: 'gray', unknown: 'gray', ok: '' });
/** 기한 글 — 서버 reviewAfterDays(일) → '1년' · '180일'(화면에 숫자를 박지 않는다 · 5축 L6). */
export const reviewAfterText = (days) => (Number.isFinite(days) && days > 0 ? (days % 365 === 0 ? `${days / 365}년` : `${days}일`) : '기한');
/** 지정 목록 줄의 상태 설명(사유마다 한 줄). 모르는 이유가 사유에 있으면(고유 ID 못 읽음 · 겹침) 'vCenter 를 다 읽지 못해' 를 덧붙이지 않는다(그 이유가 아니다). */
export function natureWhyText(row, reviewAfterDays) {
  const out = [];
  for (const w of Array.isArray(row?.why) ? row.why : []) {
    if (w === 'osChanged') {
      const c = row.osChange || {};
      const d = Number.isFinite(c.at) ? dayStamp(c.at) : '';
      out.push(`지정한 뒤 OS 가 바뀜${c.from || c.to ? ` — ${c.from || '—'} → ${c.to || '—'}` : ''}${d ? ` (${d})` : ''}`);
    } else if (w === 'old') out.push(row.reviewedAt ? `마지막으로 확인한 지 ${reviewAfterText(reviewAfterDays)}이 넘음` : `지정한 지 ${reviewAfterText(reviewAfterDays)}이 넘음`);
    else if (w === 'uuidUnread') out.push('이번 수집에서 VM 고유 ID 를 읽지 못해 같은 VM 인지 모름');
    else if (w === 'dupKey') out.push('같은 vCenter 에 고유 ID 가 겹친 VM 이 있어 이 지정을 판정에 쓰지 않음');
    else if (w === 'sameAsAuto') out.push('자동 판정과 같아짐 — 지워도 판정이 같습니다');
    else if (w === 'missing') out.push(`VM 이 인벤토리에 없음${Number.isFinite(row.lastSeenAt) ? ` — 마지막으로 본 날 ${dayStamp(row.lastSeenAt)}` : ''}`);
    else if (w === 'vcRemoved') out.push('vCenter 가 등록에서 빠짐');
    else if (w === 'futureAt') out.push('지정 · 확인 시각이 서버 시계보다 미래 — 서버 시계를 확인하세요(그동안 기한 · OS 바뀜을 판정하지 못함)');
  }
  const whyUnknown = Array.isArray(row?.why) && row.why.some((w) => w === 'uuidUnread' || w === 'dupKey');
  if (row?.present === null && !whyUnknown) out.push('vCenter 를 다 읽지 못해 VM 이 있는지 모름');
  if (row?.osChangeUnread) out.push('OS 저장소를 읽지 못해 지정 뒤 OS 가 바뀌었는지 확인하지 못함');
  return out;
}
/** 목록 위 수(시안 ② 4칸) — 지정한 성격 · 다시 확인(사유별) · 정리 대상(사유별). */
export function natureKpis(rows) {
  const k = { appliance: 0, general: 0, review: 0, osChanged: 0, old: 0, cleanup: 0, sameAsAuto: 0, missing: 0 };
  for (const r of Array.isArray(rows) ? rows : []) {
    // 지정한 성격 두 칸은 성격별 **전체**(시안 ② — 12 + 5 = 전체 17). 판정을 바꾼 수와의 차이는 Summary 배너가 말한다(디버깅 1회차에 '바꾼 지정만' 으로 고친 것은 시안 임의 변경이라 되돌렸다)
    if (r?.nature === 'appliance') k.appliance += 1; else if (r?.nature === 'general') k.general += 1;
    const why = Array.isArray(r?.why) ? r.why : [];
    if (r?.state === 'review') { k.review += 1; if (why.includes('osChanged')) k.osChanged += 1; if (why.includes('old')) k.old += 1; }
    if (r?.state === 'cleanup') { k.cleanup += 1; if (why.includes('sameAsAuto')) k.sameAsAuto += 1; if (why.includes('missing') || why.includes('vcRemoved')) k.missing += 1; }
  }
  return k;
}
/** 지정 목록 CSV(엑셀) — 화면에 보이는 칸만(지정자 · 사유는 서버가 준 판본 그대로 — 관리자가 아니면 칸이 비어 있다) · 수식 가드는 공용 util/csv.js 한 벌. */
export function natureCsv(rows, reviewAfterDays) {
  const head = ['vm', 'vcenter', 'uuid', 'nature', 'product', 'auto', 'os', 'state', 'why', 'reason', 'by', 'at', 'reviewed_by', 'reviewed_at'];
  const body = (Array.isArray(rows) ? rows : []).map((r) => [r.vmName, r.vcenterName || r.vcenterId, r.uuid, NATURE_LABEL[r.nature] || r.nature, r.product || '', r.auto ? NATURE_LABEL[r.auto] : '',
    r.vm ? `${r.vm.os || ''} ${r.vm.version ?? ''}`.trim() : '', NATURE_STATE_TEXT[r.state] || r.state, natureWhyText(r, reviewAfterDays).join(' / '),
    r.reason ?? '', r.by ?? '', Number.isFinite(r.at) ? dayStamp(r.at) : '', r.reviewedBy ?? '', Number.isFinite(r.reviewedAt) ? dayStamp(r.reviewedAt) : '']);
  return `\ufeff${toCsv([head, ...body])}\r\n`;
}

/** 실제 OS · 버전 칸 — 종류 이름 + 버전 행(모르는 종류는 보고된 이름 그대로). 확인 안 됨은 ''. */
export function osCellText(r) {
  if (!r?.os) return '';
  return r.version ? `${r.os} ${r.version}` : r.os;
}

/** 커널 / 빌드 칸 — Windows 는 빌드(포인트 — 누적 업데이트까지), 그 밖은 커널. */
export function kernelText(r) {
  if (!r?.os) return '';
  if (r.build != null) return `빌드 ${r.point || r.build}`;
  return r.kernel || '';
}

/** 저장된 마지막 확인값이면 그 날짜 · 보고 형식 불완전 표지. */
export function observedText(r) {
  const parts = [];
  const day = Number.isFinite(r?.observedAt) ? dayStamp(r.observedAt) || null : null;   // v3.71(5축 H1): 로컬 날짜(UTC 날짜는 KST 아침 9시 전 관측을 하루 앞으로 보였다)
  // v3.71(반증 C): 지금 보고가 있지만 형식이 불완전해 마지막 확실한 판정을 쓴 VM — '지금 보고 없음' 과 구별(vcenter.md 4단계 표지)
  // 반증 2회차: Summary 출처 줄과 같은 갈래 — 지금 보고가 있지만 형식 불완전(liveUnsure) / 지금 보고 없음(그 뒤 저장 보고가 불완전하면 덧붙임)
  if (r?.source === 'stored' && r?.liveUnsure) parts.push(day ? `지금 보고 형식 불완전 — 마지막 확실한 판정 ${day}` : '지금 보고 형식 불완전 — 마지막 확실한 판정');
  else if (r?.source === 'stored') {
    if (day) parts.push(`마지막 확인 ${day}`);
    if (r?.newerUnsure) parts.push('그 뒤 보고 형식 불완전');
  }
  // v3.73(실제 OS 5단계): Tools 보고가 없어 게스트 안에서 직접 읽은 결과(실제 OS 스캔) — 출처와 마지막 성공 시각
  if (r?.source === 'guest') parts.push(day ? `게스트 조회 ${day}` : '게스트 조회');
  if (r?.uncertain) parts.push(r?.source === 'guest' ? '판정 불완전' : '확실하지 않은 판정(보고 형식 불완전)');
  return parts.join(' · ');
}
