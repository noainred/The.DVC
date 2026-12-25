/**
 * views/hypervText.js — Hyper-V 화면 문구·판정(순수 · vitest 고정, v3.133).
 *
 * 상태는 서버(hyperv/view.js stateOf)가 준 값 하나로 읽는다 — 화면이 다시 판정하지 않는다:
 *   ok 정상 · partial 호스트 일부만 읽음 · stale 지금은 못 읽고 직전 값 · error 한 번도 못 읽음 · pending 수집 전 · disabled 수집 끔.
 * ⚠ '못 읽은 값은 0 이 아니다': stale·error·pending·disabled 의 수량은 합계에 넣지 않고 따로 센다(hvTotals.excluded).
 *   partial 은 읽은 만큼만 더하고 '일부' 라고 말한다.
 * ⚠ 문구에 백틱을 쓰지 않는다(BoldText 는 **강조** 만 해석한다 — 값 인용은 ‘ ’).
 */
import { numOrNull } from '../numOrNull.js';

/** 상세 주소 조각 — vCenter 화면 주소(#/vcenters/<id>)를 같이 쓴다. vCenter id 와 겹치지 않게 접두를 붙인다. */
export const hvRouteId = (id) => `hv:${id}`;
export const hvIdOfRoute = (vcId) => (typeof vcId === 'string' && vcId.startsWith('hv:') && vcId.length > 3 ? vcId.slice(3) : null);

export const KIND_LABEL = Object.freeze({ cluster: '장애 조치 클러스터', standalone: '독립 호스트' });
export const kindLabel = (k) => (Object.hasOwn(KIND_LABEL, k) ? KIND_LABEL[k] : '독립 호스트');   // hasOwn — 'constructor' 같은 값이 함수로 읽히지 않게

const STATE = Object.freeze({
  ok: { label: '정상', tone: 'green', showMetrics: true },
  partial: { label: '일부만 읽음', tone: 'amber', showMetrics: true },
  stale: { label: '낡은 값', tone: 'amber', showMetrics: true },
  error: { label: '수집 실패', tone: 'red', showMetrics: false },
  pending: { label: '수집 전', tone: 'gray', showMetrics: false },
  disabled: { label: '수집 끔', tone: 'gray', showMetrics: false },
});

/** 지난 시간 — 값이 없으면 ''(지어내지 않는다). */
export function agoShort(ts, now = Date.now()) {
  const t = numOrNull(ts);
  if (t == null || t <= 0) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86_400) return `${Math.floor(s / 3600)}시간 전`;
  return `${Math.floor(s / 86_400)}일 전`;
}

/**
 * 카드·상세 머리의 상태. `{ state, label, tone, showMetrics, live, text }`
 *  - live: 사용률을 '지금 값' 으로 그려도 되는가(ok·partial 만)
 *  - text: 상태 설명 한 줄(BoldText 로 그린다 — 정상이면 '')
 */
export function hvState(item, now = Date.now()) {
  const state = typeof item?.state === 'string' && Object.hasOwn(STATE, item.state) ? item.state : 'pending';
  const base = STATE[state];
  const s = item?.summary || {};
  const err = String(item?.error || '').slice(0, 200);
  let text = '';
  if (state === 'partial') text = `호스트 **${s.hostsFailed ?? '?'}대**를 읽지 못했습니다 — 그 호스트의 VM 은 목록에 없습니다(VM 수는 읽은 호스트 기준).`;
  else if (state === 'stale') {
    const ago = agoShort(item?.collectedAt, now);
    text = item?.authStopped
      ? `인증 실패로 주기 수집을 멈췄습니다 — ${ago ? `**${ago}** 값` : '직전 값'}을 보이는 중입니다. 비밀번호를 고치면 다시 수집합니다.`
      : item?.edgeSilent
        ? `담당 엣지가 보고를 보내지 않습니다 — ${ago ? `**${ago}** 값` : '직전 값'}을 보이는 중입니다(사용률은 지금 값이 아닙니다).`
        : `지금은 읽지 못했습니다 — ${ago ? `**${ago}** 값` : '직전 값'}을 보이는 중입니다(사용률은 지금 값이 아닙니다).`;
  } else if (state === 'error') text = '아직 한 번도 읽지 못했습니다.';
  else if (state === 'pending') text = item?.agent ? `담당 엣지 ‘${item.agent}’ 의 첫 보고를 기다립니다.` : '첫 수집을 기다립니다.';
  else if (state === 'disabled') text = '수집을 꺼 둔 등록입니다.';
  return { state, label: base.label, tone: base.tone, showMetrics: base.showMetrics, live: state === 'ok' || state === 'partial', text, error: state === 'error' || state === 'stale' ? err : '' };
}

/** 누가 수집하나 — 카드 꼬리. */
export const collectorText = (item) => (item?.agent ? `엣지 ${item.agent}` : '중앙 직접');

/**
 * 목록 합계(순수) — 읽은 등록(ok·partial·stale 의 직전 값은 제외)만 더한다.
 * @returns {{regs:number, counted:number, hosts:number, vms:number, vmsOn:number, excluded:number, partial:number, note:string}}
 */
export function hvTotals(items) {
  const list = Array.isArray(items) ? items : [];
  let hosts = 0; let vms = 0; let vmsOn = 0; let counted = 0; let partial = 0;
  for (const it of list) {
    if (it?.state !== 'ok' && it?.state !== 'partial') continue;
    const s = it.summary || {};
    counted += 1; if (it.state === 'partial') partial += 1;
    hosts += numOrNull(s.hostsOk) || 0; vms += numOrNull(s.vms) || 0; vmsOn += numOrNull(s.vmsOn) || 0;
  }
  const excluded = list.length - counted;
  const parts = [];
  if (excluded) parts.push(`지금 못 읽은 ${excluded}곳 제외`);
  if (partial) parts.push(`${partial}곳은 일부 호스트만`);
  return { regs: list.length, counted, hosts, vms, vmsOn, excluded, partial, note: parts.join(' · ') };
}

/** 검색어(공백 AND) — 이름·id·클러스터·법인 이름. */
export function hvMatches(item, keywords, corpName = '') {
  if (!keywords?.length) return true;
  const hay = [item?.name, item?.id, item?.cluster, item?.vcenterId, corpName, 'hyper-v', 'hyperv'].filter(Boolean).join(' ').toLowerCase();
  return keywords.every((kw) => hay.includes(kw));
}

const r1 = (n) => Math.round(n * 10) / 10;
/** MB → 'N GB'/'N TB' — 값이 없으면 '—'(단위를 붙이지 않는다). */
export function mbText(mb) {
  const v = numOrNull(mb);
  if (v == null) return '—';
  if (v > 0 && v < 1024) return `${Math.round(v)} MB`;   // 1 GB 미만을 ‘0 GB’ 로 적지 않는다
  const gb = v / 1024;
  return gb >= 1024 ? `${r1(gb / 1024)} TB` : `${r1(gb)} GB`;
}
export const pctText = (v) => (numOrNull(v) == null ? '—' : `${numOrNull(v)}%`);
export const numText = (v) => (numOrNull(v) == null ? '—' : numOrNull(v).toLocaleString());
/** 초 → '12일'·'5시간' — 값이 없거나 0 이면 '—'. */
export function uptimeText(sec) {
  const v = numOrNull(sec);
  if (v == null || v <= 0) return '—';
  if (v >= 86_400) return `${Math.floor(v / 86_400)}일`;
  if (v >= 3600) return `${Math.floor(v / 3600)}시간`;
  return `${Math.max(1, Math.floor(v / 60))}분`;
}
/** VM 메모리 사용률(수요 ÷ 할당) — 켜져 있고 둘 다 읽었을 때만. 100 을 넘지 않게. */
export function vmMemPct(vm) {
  const d = numOrNull(vm?.memDemandMB); const a = numOrNull(vm?.memAssignedMB);
  if (vm?.powered !== true || d == null || a == null || a <= 0) return null;
  return Math.min(100, r1((d / a) * 100));
}
const VM_STATE = Object.freeze({ Running: '켜짐', Off: '꺼짐', Paused: '일시 중지', Saved: '저장됨', Starting: '시작 중', Stopping: '끄는 중', Saving: '저장 중' });
export const vmStateLabel = (s) => (typeof s === 'string' && Object.hasOwn(VM_STATE, s) ? VM_STATE[s] : (typeof s === 'string' && s) || '—');

/** 접속 시험 결과 한 줄(등록 화면). */
export function testSummary(r) {
  if (!r || typeof r !== 'object') return '';
  const hosts = Array.isArray(r.hosts) ? r.hosts : [];
  const ok = hosts.filter((h) => h?.ok).length;
  if (!hosts.length) return r.reason || (r.ok ? '성공' : '실패');
  if (ok === hosts.length) return `호스트 ${ok}대 모두 읽었습니다 — VM ${numText(r.summary?.vms)}대.`;
  if (ok === 0) return `호스트 ${hosts.length}대 모두 읽지 못했습니다.`;
  return `호스트 ${hosts.length}대 중 ${ok}대만 읽었습니다 — 읽은 호스트의 VM ${numText(r.summary?.vms)}대.`;
}
