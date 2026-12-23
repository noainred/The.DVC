// realOsProbeText.js — '실제 OS 수집 점검'(v3.54 · 실제 OS 1단계 실측) 화면 문구 · 숫자 표기(순수 — node 테스트).
// 판정(사유 키)은 서버 inventory/osProbe.js NO_DETAIL_REASONS 하나다 — 여기는 그 키의 글자만 소유한다(키가 같은지 테스트가 대조).

import { EMPTY_TOKENS } from '../../components/sortableText.js';

export const REASON_TEXT = Object.freeze({
  mockFill: 'auto 폴백 — 접속 실패 vCenter 를 데모 데이터로 채움(실측 아님)',
  restFallback: 'REST 폴백 수집 — Tools 보고를 읽지 않음',
  notRead: '아직 읽지 않음(수집 전 · 꺼짐 · 엣지 미업그레이드 등)',
  notAsked: '묻지 않음(vCenter API 8.0.2 미만 또는 판 미상)',
  legacyEdge: '옛 엣지 보고 — 판정 보류(엣지 업그레이드 뒤 다시 읽음)',
  unreadable: 'vCenter 가 읽기를 거부(권한 등 — 갱신 주기보다 짧게 다시 물음)',
  emptyValues: '보고는 왔으나 값이 모두 빔',
  unparsed: '보고는 왔으나 형식을 못 읽음',
  template: '템플릿',
  toolsOld: 'Tools 11.2 미만',
  toolsNotRunning: '켜짐 · Tools 미실행',
  poweredOff: '꺼짐 · 보고 기록 없음',
  toolsUnknown: 'Tools 판 미상 · Tools 못 읽음',
  other: 'Tools 정상인데 보고 없음',
});

/**
 * 사유 글 — 키의 글자(REASON_TEXT)에, 읽기 거부는 이 포탈의 실제 재요청 간격(응답 collect.unreadableRetryMs)을 붙인다(15회차 — 숫자를 박지 않는다).
 * 간격을 못 읽으면 숫자 없이. 엣지가 수집하는 법인은 그 엣지 설정을 따른다.
 */
export function reasonText(key, collect = null, demo = false) {
  const base = REASON_TEXT[key] || key;
  // 27회차: 데모는 키보다 먼저 본다 — 데모에는 수집 전 · 꺼짐 · 엣지 미업그레이드가 원인이 아니다(생성기가 일부러 뺀 VM).
  if (demo && key === 'notRead') return '아직 읽지 않음(데모 데이터에 보고가 없는 VM)';
  if (key !== 'unreadable') return base;
  if (demo) return 'vCenter 가 읽기를 거부(권한 등)';   // 24 · 26회차: 데모에는 수집기가 없다 — 재요청 · 꺼짐을 말하지 않는다
  // 23회차(재현): 이 포탈 수집이 꺼졌으면 '이 포탈이 다시 묻는다' 고 말하지 않는다(꺼짐 배너와 어긋났다).
  if (collect?.osEnabled === false) return 'vCenter 가 읽기를 거부(권한 등 — 이 포탈 수집은 꺼짐 · 엣지 수집은 그 엣지 설정에 따라 다시 물음)';
  const p = periodText(collect?.unreadableRetryMs);
  return p ? `vCenter 가 읽기를 거부(권한 등 — 이 포탈 수집은 ${p}이 지나면 정상 VM 다음 차례로 다시 물음 · 엣지 수집은 그 엣지 설정)` : base;
}

/** 어플라이언스 행의 Tools 보고 OS 칸 — 종류 상위 + 보고 없는 VM 수(15회차: 부분 합을 전체 분포처럼 보이지 않게). */
export function applianceOsText(r) {
  const top = topText(r?.os, 3, r?.osOmitted);
  const miss = typeof r?.osMissing === 'number' && r.osMissing > 0 ? `보고 없음 ${n(r.osMissing)}대` : '';
  if (!miss) return top;
  return top === '—' ? miss : `${top} · ${miss}`;
}

/**
 * 카드 설명의 수집 주기 구절 — 꺼졌으면 주기를 말하지 않는다(19회차: 꺼진 포탈에 '6시간 주기로 모읍니다' 가 함께 나왔다).
 * @returns 문장 조각(…를 ‘이 조각’ 모읍니다 앞)
 */
export function collectPhrase(collect, demo = false) {
  // 24회차(demo.md 규칙 '꺼짐을 말하는 화면은 데모를 먼저 본다'): 데모 값은 수집 설정과 무관하게 만들어진다.
  if (demo) return '모읍니다(데모 데이터는 수집 설정과 무관하게 만들어집니다).';
  if (collect?.osEnabled === false) return '이 포탈은 지금 모으지 않습니다(엣지가 수집하는 법인은 그 엣지의 설정을 따릅니다).';
  const p = periodText(collect?.refreshMs);
  return `${p ? `${p} 주기로` : '주기적으로'} 모읍니다(엣지가 수집하는 법인은 그 엣지의 설정을 따릅니다).`;
}

/** 수집 꺼짐 배너 — 끄면 이미 읽은 값도 다음 수집 주기에 지운다(vmcfg/collect.js dropKind — 19회차: 남는다는 투로 읽혔다). */
/** 수집 꺼짐 배너를 보일 것인가 — 데모는 수집 설정과 무관하게 값을 만들므로 보이지 않는다(24회차 · demo.md). */
export function showOsOffBanner(data) { return !!data && !data.demo && data.collect?.osEnabled === false; }

export const OS_OFF_BANNER = '이 포탈의 실제 OS 수집이 꺼져 있습니다(VM_OS_SCAN=false). 이 포탈이 직접 수집하는 vCenter 는 새 값이 들어오지 않고, 이미 읽은 값도 다음 수집 주기에 지워져 ‘아직 읽지 않음’ 으로 셉니다.';   // 33회차: 32회차에 덧붙인 '점검 · 정지 예외' 는 도달할 수 없는 상태였다(VM_OS_SCAN 은 기동 때만 읽고 캐시는 메모리 — 재기동하면 비어 있다)

/** Tools 칸의 판정 하나(v3.64.2 — 글 판 toolsCell 과 화면 판 ToolsNum 이 같은 판정을 두 벌 들고 있었다).
 *  { value: 첫 줄 글 · 못 읽었으면 '—', unread: 일부를 못 읽었으면 그 수(글) · 아니면 null } */
export function toolsParts(v, unread) {
  if (v == null) return { value: '—', unread: null };
  return { value: n(v), unread: typeof unread === 'number' && unread > 0 ? n(unread) : null };
}
/** Tools 칸 글 — 못 읽었으면 '—', 일부만 못 읽었으면 '(못 읽음 N)' 을 덧붙인다(19회차: REST 폴백 행이 0 으로 보였다). 판정은 toolsParts. */
export function toolsCell(v, unread) {
  const p = toolsParts(v, unread);
  return p.unread ? `${p.value} (못 읽음 ${p.unread})` : p.value;
}

/** 보고율 분모 — VM · 템플릿 가운데 Tools 보고를 읽는 수집 경로의 VM(REST 폴백 제외 · 20회차). 못 읽으면 null. */
export function readableOf(o) {
  if (!o || typeof o.vms !== 'number') return null;
  const all = o.vms + (o.templates || 0);
  return all - (typeof o.restVms === 'number' ? o.restVms : 0);   // 33회차: 데모 VM 은 vms 에 들어가지 않는다(mockVms 로만)
}

/** 수 → '1,234' · 못 읽음(null · NaN)은 '—'. */
export function n(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('ko-KR') : '—';
}

/**
 * a / b 백분율('87%') — 분모가 0 이거나 못 읽으면 '—'(0% 로 말하지 않는다).
 * 점검 3회차: 채움 비율을 재는 화면이라 경계에서 반올림이 사실을 뒤집지 않게 — 하나라도 빠졌으면 '100%' 가 아니라 '>99%', 하나라도 있으면 '0%' 가 아니라 '<1%'.
 */
export function pct(a, b) {
  if (!(typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b) && b > 0)) return '—';
  const p = Math.round((a / b) * 100);
  if (p >= 100 && a < b) return '>99%';
  if (p <= 0 && a > 0) return '<1%';
  return `${p}%`;
}

/** 시각(ms) → 'MM-DD HH:mm' · 없으면 '—'. */
export function at(ms) {
  if (!(typeof ms === 'number' && Number.isFinite(ms) && ms > 0)) return '—';
  const d = new Date(ms);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * 수집 상태 칸 — 상태가 없는 이유를 단정하지 않는다(점검 1회차 반증: 예전에는 상태가 없으면 무조건 '엣지 수집' 이라 말했다).
 * @param st   vCenter 행의 status(이 포탈의 vmcfg 상태 — 직접 수집 vCenter 만 있다)
 * @param row  vCenter 행(collectSource 'site' | 'direct')
 * @param ctx  응답의 { collect:{ osEnabled }, demo }
 */
export function statusText(st, row = null, ctx = null) {
  // 9회차 재구성: **수집 경로를 먼저** 정한다 — 이 포탈의 상태(st)는 이 포탈이 SOAP 로 수집하는 행(direct)에만 뜻이 있다(서버도 그 행에만 싣는다).
  //   예전에는 st 를 먼저 읽어, st 가 딸려 온 엣지 · REST 행이 '… · Tools 보고 요청' 으로 보일 수 있었다.
  // 29회차(재현): 스냅샷에 인벤토리가 없는 vCenter 는 이 포탈의 낡은 수집 상태보다 먼저 그 사실을 말한다(예전에는 'VM 0' 에 정상 톤 '… · Tools 보고 요청').
  //   30회차: 데모보다도 먼저(데모의 접속 실패 행이 '데모 데이터' 로만 보였다).
  // 34회차(재현): 인증 정지는 인벤토리 유무보다 먼저(인벤토리 없는 인증 정지 행이 '접속 실패 — 인벤토리 없음' 으로 보여 원인 · 재개 조건이 사라졌다).
  if (row?.authStopped) return { text: `인증 실패로 수집 정지 — 자격증명을 고치거나 ‘지금 수집’ 전까지 재개되지 않음${row.noInventory ? ' · 인벤토리 없음' : row.stale ? ' · 마지막 정상 수집 값' : ''}${st?.osAt != null ? ` · 마지막 실제 OS 수집 ${at(st.osAt)}` : ''}`, tone: 'amber' };
  if (row?.noInventory) return { text: NO_INV_TEXT[row.vcStatus] || '인벤토리 없음', tone: row.vcStatus === 'disabled' ? 'muted' : 'amber' };
  // 31회차(재현): 점검 중 vCenter 는 수집이 멈춘다(store.js — 직접 · 위임 모두) — 오래됨 여부와 상관없이 그 사실을 먼저 말하고,
  //   '다음 주기에 이어서' · '다음 시도 …' 같은 이어 읽기 약속은 하지 않는다(정상 수집 뒤 점검으로 바꾼 행이 정상 톤 '… · Tools 보고 요청' 이었다).
  // 32회차(재현): auto 폴백 데모 데이터 · 인증 정지도 수집이 멈춘 상태다 — 이어 읽기를 약속하지 않는다(점검 중과 같은 규칙).
  if (row?.mock) return { text: 'auto 폴백 — 접속 실패로 데모 데이터로 채움(실측 아님)', tone: 'amber' };
  if (row?.vcStatus === 'maintenance') {
    // 34 · 35회차: 위임 행에 인벤토리와 함께 오는 점검 표지는 **엣지가 보낸 것**이다(중앙 등록부 점검은 store.js 가 최소 항목으로 만든다 — 위 noInventory) — 출처를 지어내지 않고,
    //   엣지 쪽 REST 폴백이면 그 사실도 함께(보고 칸이 '—' 인 이유).
    if (row.collectSource === 'site') return { text: `점검 중(엣지 보고) — 엣지가 보낸 값${row.collectMethod === 'rest' ? ' · REST 폴백 — Tools 보고를 읽지 않음' : ''}${row.stale ? ` · ${staleText(row)}` : ''}`, tone: 'amber' };
    return { text: `점검 중 — 수집 멈춤${row.stale ? ' · 마지막 정상 수집 값' : ''}${st?.osAt != null ? ` · 마지막 실제 OS 수집 ${at(st.osAt)}` : ''}`, tone: 'amber' };
  }
  if (ctx?.demo && !st) return { text: '데모 데이터(수집 상태 없음)', tone: 'muted' };
  const r0 = statusTextOf(st, row, ctx);
  return row?.stale ? { text: `${staleText(row)} · ${r0.text}`, tone: 'amber' } : r0;
}

/**
 * 오래된 값의 원인 글 — 30회차(재현): 29회차 판은 stale 이면 늘 'vCenter 접속 실패' 라 썼다. 위임 행은 엣지 push 지연만으로도 stale 이고(store.js pushStale),
 * 점검 중 vCenter 도 lastGood 을 이월한다. 원인을 아는 만큼만 말하고, 모르면 단정하지 않는다.
 */
export function staleText(row) {
  if (row?.collectSource === 'site') {
    if (row.edgeStale) return '엣지가 보낸 마지막 정상 수집 값(엣지 쪽 수집이 오래됨)';
    return `담당 엣지 수신 지연 — 마지막 수신${row.receivedAt != null ? ` ${at(row.receivedAt)}` : ''} 값`;
  }
  if (row?.vcStatus === 'maintenance') return '점검 중 — 마지막 정상 수집 값';
  if (row?.vcStatus === 'unreachable') return 'vCenter 접속 실패 — 마지막 정상 수집 값';
  return '오래된 값 — 마지막 정상 수집 값';
}

const NO_INV_TEXT = Object.freeze({ unreachable: 'vCenter 접속 실패 — 인벤토리 없음', disabled: '비활성 — 수집하지 않음', pending: '첫 수집 전 — 인벤토리 없음', maintenance: '점검 중 — 인벤토리 없음' });

function statusTextOf(st, row, ctx) {
  // 5회차: REST 폴백으로 받은 vCenter 는 Tools 보고 · 구성을 읽지 않는다.
  if (row?.collectSource === 'rest') return { text: 'REST 폴백 수집 — Tools 보고를 읽지 않음', tone: 'amber' };
  if (row?.collectSource === 'site' && row?.collectMethod === 'rest') return { text: '엣지 수집(REST 폴백 — Tools 보고를 읽지 않음)', tone: 'amber' };
  if (row?.collectSource === 'site') return { text: '엣지 수집(상태는 엣지에)', tone: 'muted' };
  // 이하 이 포탈이 직접 수집하는 행.
  // 9회차: 수집을 껐으면 남은 상태보다 먼저 말한다(꺼진 뒤 정상 톤 '… · Tools 보고 요청' 이 남았다).
  if (ctx?.collect?.osEnabled === false) {
    return { text: `이 포탈의 실제 OS 수집 꺼짐${st?.osAt != null ? ` · 마지막 수집 ${at(st.osAt)}` : ''}`, tone: 'amber' };
  }
  // 4회차: 오류도 언제 났는지 · 마지막 성공이 언제인지 함께(오류 문구만 보이면 낡은 오류인지 지금 오류인지 가를 수 없었다).
  if (st?.osError) {
    const when = st.osErrorAt != null ? ` ${at(st.osErrorAt)}` : '';
    const last = st.osAt != null && (st.osErrorAt == null || st.osAt < st.osErrorAt) ? ` · 마지막 성공 ${at(st.osAt)}` : (st.osAt == null ? ' · 성공 기록 없음' : '');
    const rest = st.osBackoffUntil != null ? ` · 경로 오류로 쉼 — 다음 시도 ${at(st.osBackoffUntil)}` : '';   // 11회차
    return { text: `오류${when} — ${String(st.osError).slice(0, 80)}${last}${rest}${restingText(st)}`, tone: 'amber' };
  }
  // 3회차: 예산 때문에 일부만 읽었거나 이번 주기를 건너뛴 것을 정상 톤으로 덮지 않는다.
  // 29회차(재현): 수집기가 건너뛰지 않은 주기마다 osSkipReason 을 지우므로 이 값 하나로 판정한다 — 예전 시각 비교(osAt > osSkippedAt)는 시계가 뒤로 갔을 때만 결과를 바꿔 건너뜀을 '일부만 읽음' 으로 가렸다.
  if (st?.osSkipReason === 'budget') {
    return { text: `이번 주기 건너뜀(수집 시간 예산 소진${st.osAt != null ? ` · 마지막 수집 ${at(st.osAt)}` : ''})${restingText(st)}`, tone: 'amber' };   // 14회차: 쉬는 VM 도
  }
  // 19회차: 남은 수는 상한(perCycle)으로 자르기 전 대상 기준(osLeft) — 없으면(옛 응답) 이번 주기 몫 안의 수(osCut).
  const left = typeof st?.osLeft === 'number' ? st.osLeft : st?.osCut;
  if (st && st.osAt != null && typeof left === 'number' && left > 0) {
    return { text: `${at(st.osAt)} · 일부만 읽음(${n(left)}대 남음 · 다음 주기에 이어서)${restingText(st)}${noConfigText(st)}`, tone: 'amber' };
  }
  // 4회차: 묻지 않은 이유가 '판 미달' 인지 '판 미상' 인지 가른다(서버 detailedApiOk 는 판을 못 읽어도 묻지 않는다).
  // 11회차: 요청 시한으로 쉬는 VM 이 있으면 정상 톤으로 덮지 않는다.
  const resting = restingText(st);
  if (st && st.osAt != null) return { text: `${at(st.osAt)} · ${st.osAsked ? 'Tools 보고 요청' : notAskedText(st.apiVersion)}${resting}${noConfigText(st)}`, tone: resting ? 'amber' : 'ok' };
  if (ctx?.demo) return { text: '데모 데이터(수집 상태 없음)', tone: 'muted' };
  return { text: '이 포탈 수집 기록 없음(수집 전 · 접속 실패 등)', tone: 'muted' };
}

/** 쉬는 VM 글 — ' · N대 시한 초과로 쉼(다음 시도 …)'. 없으면 ''(오류 · 정상 분기가 같은 함수 — 13회차). */
function restingText(st) {
  return st && st.osBackoffVms > 0 ? ` · ${n(st.osBackoffVms)}대 시한 초과로 쉼${st.osBackoffNextAt != null ? `(다음 시도 ${at(st.osBackoffNextAt)})` : ''}` : '';
}

/**
 * 구성(config)이 오지 않아 이번 주기에 묻지 않은 VM 수 — 접근 불가 · 고아 VM(디버깅 4회차: 빈 답이 '제품 정보 없음' 으로 굳지 않게 마지막 값을 둔다).
 *   색은 바꾸지 않는다 — 이런 VM 은 몇 대씩 늘 있을 수 있고 수집 자체는 정상이다.
 */
function noConfigText(st) {
  return st && st.osNoConfig > 0 ? ` · 구성을 읽지 못한 VM ${n(st.osNoConfig)}대는 묻지 않고 마지막 값을 둠` : '';
}

/** 묻지 않은 vCenter 의 사유 글 — 판을 읽었으면 '판 미달 · 8.0.1.0', 못 읽었으면 '판 미상'. */
export function notAskedText(apiVersion) {
  return typeof apiVersion === 'string' && /^\d{1,3}\.\d{1,3}/.test(apiVersion) ? `제품 정보만(판 미달 · ${apiVersion})` : '제품 정보만(판 미상)';
}

/** 수집 주기(ms) → '6시간' · '30분' — 못 읽으면 null(화면이 숫자 없이 말한다 · 주기 숫자를 박지 않는다). */
export function periodText(ms) {
  if (!(typeof ms === 'number' && Number.isFinite(ms) && ms > 0)) return null;
  const min = Math.round(ms / 60_000);
  if (min >= 60 && min % 60 === 0) return `${min / 60}시간`;
  return min >= 1 ? `${min}분` : null;
}

/** {value,count}[] → 'A (3대) · B (1대)' (상위 몇 개) — 보여 주지 않은 종류가 있으면 '외 N가지'(서버가 자른 수 omitted 포함 · 조용히 자르지 않는다). */
export function topText(list, max = 3, omitted = 0) {
  if (!Array.isArray(list) || !list.length) return '—';
  const hidden = Math.max(0, list.length - max) + (Number.isFinite(omitted) && omitted > 0 ? omitted : 0);
  // 37회차(재현): 개수는 값과 떼어 '(N대)' — 숫자로 끝나는 값('Red Hat Enterprise Linux 9 9' · '17763.6293 511')이 판 · 빌드처럼 읽혔다.
  return list.slice(0, max).map((x) => `${x.value} (${n(x.count)}대)`).join(' · ') + (hidden ? ` 외 ${hidden}가지` : '');
}

/** 시스템 VM 수 — 구성(vm.cfg)을 읽은 VM 에서만 셀 수 있다(점검 2회차: 못 읽은 VM 을 0 으로 섞지 않는다). 다 읽었으면 숫자만, 일부면 '읽은 N대 중 M', 하나도 못 읽었으면 '—'. */
export function managedText(managed, cfgRead, total) {
  const p = managedParts(managed, cfgRead, total);
  return p.read ? `읽은 ${p.read}대 중 ${p.value}` : p.value;
}
/** 시스템 VM 칸의 판정 하나(v3.64.2 — managedText 와 화면 판 ManagedNum 이 같은 판정을 두 벌 들고 있었다).
 *  { value: 첫 줄 글 · 구성을 하나도 못 읽었으면 '—', read: 일부만 읽었으면 읽은 수(글) · 아니면 null } */
export function managedParts(managed, cfgRead, total) {
  if (!(typeof cfgRead === 'number' && cfgRead > 0)) return { value: '—', read: null };
  return { value: n(managed), read: typeof total === 'number' && cfgRead < total ? n(cfgRead) : null };
}

/**
 * 판 정렬 키 — 숫자 마디는 자리를 맞춘다('8.10' 이 '8.4' 앞에 오지 않게 · 7회차). 없으면 '' (정렬 맨 뒤).
 * 8회차(반증 재현): 앞에 글자 'v' 를 붙여 STable(sortableText.sortKeyOf)이 **늘 글자로** 읽게 한다 — 마디 1~2개 키는 수로, 3개 이상은 글자로 읽혀
 *   compareKeys 가 수를 늘 앞에 두는 탓에 '22.04' 가 '8.10.1' 앞에 왔다. 시험은 실제 비교기(sortKeyOf + compareKeys)로 한다.
 */
export function versionSortKey(v) {
  if (typeof v !== 'string' || !v.trim()) return '';
  if (EMPTY_TOKENS.has(v.trim())) return '';   // 9회차: '-' · 'n/a' · '미상' 같은 빈 값 표기는 정렬 맨 뒤(STable 규약)
  return `v${v.trim().slice(0, 64).split(/([.\-_ ])/).map((p) => (/^\d{1,12}$/.test(p) ? p.padStart(12, '0') : p)).join('')}`;
}

/** 아키텍처 칸 — 'X86 · 64bit'. 둘 다 없으면 '—'. */
function archParts(r) {
  const a = r?.architecture || '';
  const b = r?.bitness ? `${r.bitness}bit` : '';
  return [a, b].filter(Boolean);
}
export function archText(r) {
  return archParts(r).join(' · ') || '—';
}
/** '보고 그대로' 표 아키텍처 칸(v3.63.1) — 아키텍처 · 비트를 두 줄로(좁은 폭에서 'X86 ·' 처럼 구분점이 줄 끝에 남지 않게). 값은 archText 와 같다. */
export function archLines(r) {
  const p = archParts(r);
  return p.length ? p : ['—'];
}

/** 내려받을 파일 이름 — real-os-probe-YYYYMMDD-HHmm.json */
export function probeFileName(now = new Date()) {
  const p = (x) => String(x).padStart(2, '0');
  return `real-os-probe-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.json`;
}

/* ------------------------------ v3.62 실제 OS 2단계 — 분류 결과 · 원인 미상 분해 ------------------------------ */

/** 지원 상태 키(서버 inventory/osLifecycle.js LIFE_STATUS) → 화면 이름 · 배지 색. 심한 것부터. */
export const LIFE_ORDER = Object.freeze(['ended', 'standardEnded', 'notLatestMinor', 'extendedKernel', 'minorUnknown', 'editionUnknown', 'prerelease', 'unknown', 'supported']);
export const LIFE_TEXT = Object.freeze({
  ended: '지원 종료',
  standardEnded: '표준 지원 종료 · 유료 연장 별도',
  notLatestMinor: '최신 마이너 아님',
  extendedKernel: '연장 지원 커널',
  minorUnknown: '마이너 모름',
  editionUnknown: '에디션 모름',
  prerelease: '시험판',
  unknown: '기준 없음',
  supported: '지원 중',
});
/** 배지 · 칩 · Summary 칸 제목의 짧은 이름(시안 real-os · real-os-nature 의 배지는 모두 '표준 지원 종료'). 긴 글(LIFE_TEXT)은 점검 카드만 쓴다
 *  (디버깅 4회차: VM 목록 배지가 긴 글이라 두 줄로 접히고, 같은 화면의 칩 · 지정 목록과 이름이 달랐다). */
export const LIFE_SHORT = Object.freeze({ ...LIFE_TEXT, standardEnded: '표준 지원 종료' });
export const LIFE_TONE = Object.freeze({ ended: 'red', standardEnded: 'amber', notLatestMinor: 'amber', extendedKernel: 'blue', minorUnknown: 'gray', editionUnknown: 'gray', prerelease: 'gray', unknown: 'gray', supported: 'green' });

/** 상태별 개수({key:n}) → 0 이 아닌 것만 심한 순서로 [{key, text, count, tone}]. text — 이름 표(점검 카드 LIFE_TEXT · Summary LIFE_SHORT). */
export function lifeBadges(status, text = LIFE_TEXT) {
  if (!status || typeof status !== 'object') return [];
  return LIFE_ORDER.filter((k) => Number.isFinite(status[k]) && status[k] > 0).map((k) => ({ key: k, text: text[k], count: status[k], tone: LIFE_TONE[k] }));
}

/**
 * 버전 행의 기한 조각들 — 에디션마다 끝이 다르면 갈래별로, 아니면 표준 끝 · 유료 연장 단계(이름 · 끝)마다 · 최신 마이너(함대 보고로 정했으면 밝힌다).
 * 5축 점검 D-8 · D2-N2: 유료 연장은 에디션 갈래 행에서도 싣는다. LTSC · LTSB 행은 Education 판이 없어 'Enterprise' 로만 쓴다.
 * 화면은 조각마다 줄바꿈 없이(날짜가 줄 끝에서 쪼개지지 않게 · D2-N1) 그린다.
 */
export function lifeDateParts(v) {
  if (!v) return [];
  const parts = [];
  const ee = v.editionEnds;
  const steps = Array.isArray(v.ext) ? v.ext : [];
  if (ee && (ee.other || ee.iot)) {
    const lts = typeof v.version === 'string' && /^LTS[BC] /.test(v.version);
    if (ee.ent) parts.push(`${lts ? 'Enterprise' : 'Enterprise · Education'} ${ee.ent}`);
    if (ee.other) parts.push(`그 밖 에디션 ${ee.other}`);
    if (ee.iot) parts.push(`IoT ${ee.iot}`);
  } else if (v.end) {
    parts.push(steps.length ? `표준 ${v.end}` : `${v.end} 까지`);
  } else if (v.state === 'active') {
    parts.push('지원 중(끝나는 날은 기준 표에 없음)');   // 날짜 없이 상태만 실린 행(Photon · Server 2025) — 어플라이언스만 있어 설명이 없는 행도 기한 칸에서 밝힌다
  } else if (v.state === 'ended') {
    parts.push('지원 종료(끝난 날은 기준 표에 없음)');
  }
  for (const x of steps) parts.push(`${x.name} ${x.end || '끝 미확인'}`);
  if (v.latest) parts.push(`최신 ${v.latest}${v.latestFrom === 'fleet' ? '(이 화면의 보고 기준)' : ''}`);
  return parts;
}
/** 기한 글 한 줄(조각을 ' · ' 로). 기준이 없으면 '—'. */
export function lifeDateText(v) {
  return lifeDateParts(v).join(' · ') || '—';
}

/** 기한 칸 정렬 열쇠 — 마지막 지원일(유료 연장 끝 → 표준 끝). 없으면 '—'(맨 뒤). */
export function lifeSortKey(v) {
  if (!v) return '—';
  const ee = v.editionEnds;
  return v.extEnd || v.end || (ee && (ee.ent || ee.other || ee.iot)) || '—';
}

/** 설정값과 다름 칸 — 다른 수, 비교하지 못한 VM 이 있으면 그 수를 함께(0 으로 섞지 않는다). */
export function configDiffText(o) {
  if (!o) return '—';
  const d = Number.isFinite(o.configDiff) ? o.configDiff : null;
  if (d == null) return '—';
  return `${n(d)}${o.configUnread > 0 ? ` · 비교 못 함 ${n(o.configUnread)}` : ''}`;
}

/** null 이 아닌 수의 합 — 하나라도 못 읽었으면 null(0 으로 채우지 않는다 · 5축 점검 D-9). */
export function sumOrNull(...xs) {
  let t = 0;
  for (const x of xs) { if (!(typeof x === 'number' && Number.isFinite(x))) return null; t += x; }
  return t;
}

/** '간접 확인' 의 뜻 — 표 아래 문장으로(마우스를 올려야 보이는 설명에 두지 않는다 · 5축 점검 D-10). */
export const GRADE_NOTE = '‘간접 확인’ 은 제조사 원문을 직접 열지 못해 제조사 데이터 · 공식 패키지 · 원문 링크가 달린 집계 출처에서 가져온 기한입니다.';

/** 원인 미상 분해 칸 이름. */
export const DIM_TEXT = Object.freeze({ vcenter: 'vCenter', esxi: 'ESXi 호스트 판', tools: 'Tools 판', hw: 'VM 하드웨어 판', configFamily: '설정된 OS 계열' });
const CFG_FAMILY_TEXT = Object.freeze({ windows: 'Windows', linux: 'Linux', other: '그 밖' });

/** 분해 값 → 화면 글. 값이 없으면(못 읽음) '못 읽음' — 0 이나 빈칸으로 두지 않는다. vCenter 는 이름으로. */
export function dimValueText(dim, value, vcNames = null) {
  if (value == null || value === '') return '못 읽음';
  if (dim === 'vcenter') return (vcNames && typeof vcNames.get === 'function' && vcNames.get(value)) || value;
  if (dim === 'configFamily') return CFG_FAMILY_TEXT[value] || value;
  return String(value);
}

/** 원인 미상 비율 — 그 칸에서 (원인 미상 / (원인 미상 + 보고 있음)). 분모가 0 이면 '—'. */
export function missRateText(e) {
  if (!e) return '—';
  const total = (e.missing || 0) + (e.reported || 0);
  return total > 0 ? pct(e.missing || 0, total) : '—';
}

/** 기준 표 행의 확인 등급(서버 osLifecycle.js grade) — 원문을 직접 열지 못한 값은 밝힌다. official · 없음은 null(덧붙이지 않음). */
export function gradeText(grade) {
  return grade === 'indirect' ? '간접 확인' : null;
}

/** '보고 그대로' 표의 배포판 · 계열 칸(v3.63.1) — 첫 줄 배포판 · 둘째 줄 계열. 계열이 배포판과 **같을 때만** 한 줄(Windows 는 둘 다 'Windows').
 *  보고되지 않은 값은 '—' 로 그대로 밝힌다(반증: 계열 미보고와 '배포판과 같음' 이 한 줄로 같아 보였다 — 이 카드는 'Tools 가 무엇을 보내는가' 를 보는 진단 카드).
 *  보고 글자를 바꾸지 않는다(대소문자만 달라도 둘 다). */
const txt = (v) => (typeof v === 'string' && v.trim() ? v : '');
export function distroFamilyLines(r) {
  const d = txt(r?.distroName), f = txt(r?.familyName);
  if (d && f === d) return [d];
  return [d || '—', f || '—'];
}
/** 정렬 열쇠 — 화면 첫 줄과 같은 값(배포판). 배포판이 없으면 빈 값이라 방향과 무관하게 뒤로 간다(첫 줄이 '—'). */
export function distroFamilySortKey(r) {
  return txt(r?.distroName);
}

/** 표 칸 줄바꿈 규약(v3.63.1 — 실제 OS 카드의 표 셋: 'vCenter별 수집 현황' · 분류 결과 · '보고 그대로').
 *  전역 css 는 td · th 모두 white-space: nowrap 이라 칸 글자 · 머리글 길이가 그대로 표 폭이 되어, 1280 ~ 1440 폭에서 끝 열이 가로 스크롤 뒤로 숨었다.
 *  WRAP_CELL — 공백에서 줄을 바꾸고 한글은 낱말 단위로(음절 사이에서 끊지 않음) · 칸보다 긴 낱말만 아무 데서나 끊는다 → 글자 칸의 최소 폭은 minWidth 가 정한다.
 *  WRAP_HEAD — **정렬하지 않는 머리글(data-nosort)** 만 공백에서 두 줄로. 정렬 머리글은 STable 이 화살표(↕)를 뒤에 붙이는데, 한글 낱말과 화살표 사이에도
 *    줄이 바뀔 수 있어 화살표가 혼자 다음 줄로 떨어졌다(Chromium 실측) — 정렬 머리글은 줄 자리를 <br /> 로 정해 nowrap 그대로 둔다(화살표가 마지막 줄에 붙는다).
 *  수 칸(오른쪽 정렬)은 줄을 바꾸지 않는다 — 예산은 다섯 자리 수로 잡는다. 예산 · 시험은 web/src/views/tools/realOsTableFit.test.jsx. */
export const WRAP_CELL = Object.freeze({ whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'anywhere' });
export const WRAP_HEAD = Object.freeze({ whiteSpace: 'normal', wordBreak: 'keep-all' });
/** WRAP_NUM — 판 · 버전 · 수가 섞인 글(‘11,000 (못 읽음 123)’ · ‘읽은 12,000대 중 345’) 칸. 낱말(공백 · 점 뒤 <wbr>) 사이에서만 줄을 바꾸고
 *  낱말 가운데서는 끊지 않는다(반증 2회차: anywhere 로 두었더니 판 ‘8.0.3.00300’ 이 ‘8.0.3.0030’ ⏎ ‘0’ 으로 갈려 다른 판으로 읽혔다).
 *  break-word 는 최소 내용 폭에 들어가지 않으므로 칸의 최소 폭 = max(minWidth, 가장 긴 마디) — 판은 점마다 마디를 끊어(VerText) 마디가 짧다. */
export const WRAP_NUM = Object.freeze({ whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'break-word' });

/** 판 · 버전 · 커널 · 빌드처럼 수가 든 글자의 줄바꿈 자리 — 구분 글자(. - _ / :) · 공백 **뒤**, 그리고 마디의 폭이 상한(숫자 8자 폭)에 이르면 거기서.
 *  이으면 원문. 현실의 마디(날짜 '20261130' · VMware 빌드 '24322831' · '150600' · '00300')는 숫자 8자 안이라 숫자 가운데서 끊지 않고,
 *  그보다 긴 마디(현실에 없는 값 — 구분 글자 없는 긴 판 '0x1A2B3C4D5E6F7A8B')는 상한마다 끊어 칸 폭을 위로 묶는다.
 *  폭은 글자 수가 아니라 **글자 폭 단위**로 센다(반증 4 · 5차 실측: 'W' · 한글 8자 마디는 숫자 8자보다 1.6 ~ 2배 넓어 좁은 판 칸을 다시 넓혔다) —
 *  숫자 · 소문자 1 · 대문자 1.25 · W M w m 1.6 · 한글 · 한자 · 전각 2. 고정폭 칸(mono)은 ASCII 가 모두 1. 글자가 아니거나 비었으면 []. */
export const BREAK_MAX = 8;
/** 고정폭 글꼴 칸(커널 · 빌드)의 상한 — 글자 폭이 일정해 12(약 83px)로도 칸(최소 120px) 안에 들고, 커널 낱말('lowlatency' · 'grsecurity' · 'loongarch64')을 가운데서 자르지 않는다(반증 4회차: 8 이면 'lowlaten' ⏎ 'cy'). */
export const BREAK_MAX_MONO = 12;
const BREAK_AFTER = new Set(['.', '-', '_', '/', ':']);
const WIDE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]|[\u{1F300}-\u{1FAFF}]/u;
export function glyphUnits(ch, mono = false) {
  if (WIDE.test(ch)) return 2;
  if (mono) return 1;
  if (/[WMwm]/.test(ch)) return 1.6;
  if (/[A-Z]/.test(ch)) return 1.25;
  return 1;
}
export function breakChunks(v, max = BREAK_MAX, mono = false) {
  if (typeof v !== 'string' || !v) return [];
  const out = [];
  let cur = '', w = 0;
  for (const ch of v) {
    const u = glyphUnits(ch, mono);
    if (cur && w + u > max) { out.push(cur); cur = ''; w = 0; }   // 이 글자를 더하면 상한을 넘는다 — 앞에서 끊는다
    cur += ch; w += u;
    if (BREAK_AFTER.has(ch) || ch === ' ') { out.push(cur); cur = ''; w = 0; }
  }
  if (cur) out.push(cur);
  return out;
}

/** 기한 글자를 날짜 조각과 나머지로 — 날짜(YYYY-MM-DD)는 줄을 바꾸지 않게 따로 감싼다(하이픈에서 '2034-' · '05-31' 로 쪼개지지 않게).
 *  [{ t, date }] · 조각을 이으면 원문과 같다. */
const DATE_RE = /\d{4}-\d{2}-\d{2}/g;
export function dateRuns(text) {
  const s = typeof text === 'string' ? text : '';
  const out = [];
  let at = 0;
  for (const m of s.matchAll(DATE_RE)) {
    if (m.index > at) out.push({ t: s.slice(at, m.index), date: false });
    out.push({ t: m[0], date: true });
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push({ t: s.slice(at), date: false });
  return out;
}

/** 목록 칸 — 배열이 아니면 빈 목록, 객체가 아닌 행은 거른다(서버는 늘 배열 · 객체 행을 보내지만 화면이 그 가정 하나로 통째 깨지지 않게 · 반증 3 · 4회차). */
export function objRows(x) {
  return Array.isArray(x) ? x.filter((r) => r != null && typeof r === 'object' && !Array.isArray(r)) : [];
}

/** 형식을 못 읽은 보고 원문 줄의 뒷말(v3.64.2 — 반증 6회차 B: 원문 목록이 비었는데 상한 수만 오면 '원문 0가지는 내려받은 파일에 있고' 라고 했다).
 *  listed = 파일에 실린 원문 가짓수 · omitted = 상한으로 빠진 가짓수(파일에도 없음). */
export function unparsedText(listed, omitted) {
  const l = Number.isFinite(listed) && listed > 0 ? listed : 0;
  const o = Number.isFinite(omitted) && omitted > 0 ? omitted : 0;
  if (l && o) return `원문 ${n(l)}가지는 내려받은 파일에 있고, 상한으로 ${n(o)}가지는 파일에도 없습니다.`;
  if (o) return `원문은 상한으로 ${n(o)}가지가 빠져 파일에도 없습니다.`;
  if (l) return '원문은 내려받은 파일에 있습니다.';
  return '원문은 받지 못했습니다.';
}
