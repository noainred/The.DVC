/**
 * svcInventoryText.js — '서비스 인벤토리'(v2.887) 화면 문구·표시 판정(순수). **소속 판정은 서버(servicemap/resolve.js) 하나** —
 *   여기에는 판정을 복제하지 않고, 서버가 준 코드(src·reason)를 문장으로 바꾸고 트리·행렬 모양만 만든다.
 * ⚠ 문구에 백틱 금지(BoldText 는 **강조** 만 해석한다). 값 인용은 ‘ ’.
 */
import { numOrNull } from '../../numOrNull.js';
import { dayStamp } from '../../dayStamp.js';

export const SRC_LABEL = Object.freeze({ pin: '고정', folder: 'vCenter 폴더 규칙', bmfolder: '물리서버 폴더 규칙', scan: '스캔 엔트리', tag: 'vSphere 태그', rule: '이름 규칙', none: '미지정' });
// v3.117 시안 충실(A_Corp '소속 근거' 열 · B_Main 판): '폴더 규칙 38 · 고정 4' · '물리서버 폴더 11' · '이름 규칙 2' — 규칙 종류를 먼저, 고정을 끝에 적는다(SRC_ORDER).
export const SRC_SHORT = Object.freeze({ pin: '고정', folder: '폴더 규칙', bmfolder: '물리서버 폴더', scan: '스캔 라벨', tag: '태그', rule: '이름 규칙' });
export const SRC_ORDER = Object.freeze(['folder', 'bmfolder', 'scan', 'tag', 'rule', 'pin']);
export const SRC_BADGE = Object.freeze({ pin: 'purple', folder: 'blue', bmfolder: 'blue', scan: 'teal', tag: 'blue', rule: 'gray', none: 'amber' });
export const REASON_TEXT = Object.freeze({
  'no-corp': '법인 귀속 없음 — 통합 서버 인벤토리에서 법인을 먼저 정합니다',
  'no-corp-error': '법인 귀속 판정을 돌리지 못함(오류 — 입력 오류 목록 참고) — 이 서버의 법인을 지금은 모릅니다',
  'no-corp-conflict': '같은 서비스 태그가 두 법인에 걸려 귀속을 보류함 — 통합 서버 인벤토리에서 법인을 정합니다',
  'no-corp-assign-unread': '통합 서버 인벤토리 수동 소속을 읽지 못해 이 서버의 법인을 지금 모릅니다(어느 규칙에도 맞지 않는 것이 아닙니다)',
  'no-folder-rule': 'vCenter 폴더 규칙 없음',
  'placement-unknown': 'vSphere 위치를 따라가지 못함(vApp 안 VM 등) — 고정으로만 넣을 수 있습니다',
  'tags-unchecked': '태그를 읽지 못함(확인 안 됨) · 폴더 규칙 없음',
  'tag-unmapped': '태그 값에 맞는 서비스 없음',
  // v3.133: Hyper-V VM 은 폴더 · 태그가 없다 — 이름 규칙에 맞지 않으면 고정으로만 넣는다
  'hyperv-no-name-rule': 'Hyper-V VM — 맞는 이름 규칙 없음(폴더 · 태그가 없어 이름 규칙이나 고정으로 넣습니다)',
  'no-scan-entry': '스캔 엔트리 없음(수동 등록)',
  'scan-entry-unknown': '보고된 스캔 엔트리를 중앙 등록부에서 찾지 못함(엣지가 따로 만든 엔트리 등)',
  'scan-entries-unread': '스캔 대역(엔트리) 등록부를 읽지 못해 스캔 라벨을 확인하지 못함(확인 안 됨)',
  'source-old': '보고한 엣지·수집 서버가 스캔 엔트리 id 를 보내지 않음(구버전 — 최신 버전으로 올리면 엔트리로 묶입니다)',
  'source-unreported': '엣지·수집 서버가 이 서버의 등록 정보를 보내지 않음(OME 장치 · 서버 목록을 보내지 않는 수집 서버 · 아직 못 받음) — 수동 등록인지 모릅니다',
  'source-outside-registry': 'iDRAC 등록부 밖 출처(OME 장치 · 베어메탈로 정한 vCenter 호스트)라 스캔 엔트리 정보가 없음 — 수동 등록이 아닙니다',
  'scan-label-empty': '스캔 엔트리 라벨이 비어 있음',
  'scan-label-unmapped': '스캔 라벨에 맞는 서비스 없음',
});
/** 8차 보강(반증 N7): '확인 안 됨' 의 원인 — 서버 uncheckedBy(윗 순위 입력 중 무엇을 못 읽었는가). */
export const UNCHECKED_BY = Object.freeze({ tag: '태그', folder: 'vCenter 폴더 경로', bmfolder: '물리서버 폴더', scan: '스캔 대역' });
export const uncheckedText = (by) => `${UNCHECKED_BY[by] || '윗 순위 입력'}을(를) 읽지 못해 자동 판정을 확인하지 못함`;
/** 8차 보강 D7: '확인 안 됨' 원인별 수(서버 meta.uncheckedBy — 범위 안) → 띠 문구. 없으면 ''. 오류 원문을 받지 않는 계정도 이유를 안다. */
export const UNCHECKED_CAUSE = Object.freeze({ tag: 'VM 태그를 못 읽음(태그를 읽은 뒤 생긴 VM 포함)', folder: 'vCenter 폴더 경로를 모름(REST 폴백 · 구버전 엣지)', bmfolder: '물리서버 폴더 저장소를 못 읽음', scan: '스캔 대역(엔트리) 등록부를 못 읽음' });
export function uncheckedBannerText(by) {
  const xs = Object.entries(by && typeof by === 'object' ? by : {}).filter(([, n]) => n0(n) > 0);
  if (!xs.length) return '';
  const total = xs.reduce((a, [, n]) => a + n0(n), 0);
  return `윗 순위 입력을 읽지 못해 자동 판정을 확인하지 못한 구성원 ${total}대(${xs.map(([k, n]) => `${UNCHECKED_CAUSE[k] || '그 밖의 입력'} ${n0(n)}`).join(' · ')}) — ‘확인 안 됨’ 으로 표시하고, 그 동안 불필요한 고정 · 드리프트로 묻지 않습니다.`;
}
/** 8차 보강 D2: 첫 수집 전 · 꺼진 법인(서버 meta.heldCorps [{vc, why}]) → 띠 문구. */
export function heldCorpsText(list, corpName = (x) => x) {
  const by = new Map();
  for (const x of Array.isArray(list) ? list : []) { const k = x?.why === 'corp-disabled' ? 'corp-disabled' : 'corp-pending'; if (!by.has(k)) by.set(k, []); by.get(k).push(corpName(x?.vc)); }
  return ['corp-pending', 'corp-disabled'].filter((k) => by.has(k)).map((k) => { const ns = by.get(k); return `${k === 'corp-pending' ? '첫 수집 전 법인' : '수집이 꺼진 법인'} ${ns.length}곳(${ns.slice(0, 5).join(', ')}${ns.length > 5 ? ' 외' : ''})`; }).join(' · ');
}
/** 8차 보강 W1: 재조회 실패 띠의 짧은 원인 — 권한(403) · 일시적 미가용(5xx) · 연결 실패. 자세한 안내는 ErrorBox(펼침). */
export function reloadFailText(e) {
  const st = numOrNull(e?.status);
  if (st === 403) return '권한이 없습니다 — 자세히에서 안내';
  if (st === 401) return '로그인이 만료됐습니다';
  if (st != null && st >= 500) return `서버가 응답하지 못함 · HTTP ${st}`;
  if (st != null) return `HTTP ${st}`;
  return '연결하지 못함';
}
/** 8차 보강 W1: 쓰기는 됐는데 화면을 다시 읽지 못함 — 결과 문구에 경고를 붙인다(보이는 값이 쓰기 전 것이다). */
export function staleAfterWrite(n) {
  return { ok: n?.ok !== false, warn: true, text: `${n?.text || '저장했습니다.'} 단, 화면을 다시 읽지 못해 보이는 값은 쓰기 전 것입니다 — 새로고침하십시오.` };
}
export const GROUP_TITLE = Object.freeze({
  folder: (g) => (g.value === '/' ? 'vCenter 루트(폴더 없음)' : `vCenter 폴더 ${g.value}`),
  tag: (g) => `태그 값 ‘${g.value}’ — 서비스 없음`,
  entry: (g) => `스캔 엔트리 ${g.entry?.range || `#${String(g.value).slice(0, 8)}`} — 라벨 없음`,
  scan: (g) => `스캔 라벨 ‘${g.value}’ — 서비스 없음`,
  placement: () => 'vSphere 위치 모름(vApp 안 VM 등)',
  hyperv: () => 'Hyper-V VM — 맞는 이름 규칙 없음',
  manual: (g) => (g.value === 'old-source' ? '스캔 엔트리 id 를 보내지 않는 구버전 엣지·수집 서버 — 최신 버전으로 올리면 엔트리로 묶입니다'
    : g.value === 'unknown-entry' ? '중앙 등록부에 없는 스캔 엔트리(엣지가 따로 만든 엔트리 등)'
      : g.value === 'entries-unread' ? '스캔 대역(엔트리) 등록부를 읽지 못함 — 스캔 라벨을 확인하지 못했습니다(읽히면 다시 묶입니다)'
      : g.value === 'not-reported' ? '등록 정보가 오지 않은 엣지·수집 서버 출처(OME 장치 · 서버 목록 없음 · 아직 못 받음) — 수동 등록인지 모릅니다'
      : g.value === 'outside-registry' ? 'iDRAC 등록부 밖 출처(OME 장치 · 베어메탈로 정한 vCenter 호스트) — 스캔 엔트리 정보가 없습니다'
        : '묶을 출처 없음(수동 등록 iDRAC)'),
  nocorp: (g) => (g.value === 'attr-error' ? '법인 귀속 없음 — 귀속 판정을 돌리지 못함(오류)'
    : g.value === 'tag-conflict' ? '법인 귀속 없음 — 같은 서비스 태그가 두 법인에 걸려 보류'
      : g.value === 'assign-unread' ? '법인 귀속 없음 — 통합 서버 인벤토리 수동 소속을 읽지 못함(사람이 정한 소속을 지금 모름)'
      : '법인 귀속 없음 — 어느 귀속 규칙에도 맞지 않음(통합 서버 인벤토리에서 법인을 정합니다)'),
});
export const TIER_TEXT = Object.freeze({ 1: '등급 1 — 장애·백업 실패를 가장 먼저 본다', 2: '등급 2', 3: '등급 3' });
export const FAULT_REASON = Object.freeze({ off: '부품 장애 기능이 꺼져 있어 장애 수를 모릅니다', 'no-db': '부품 장애 기록이 아직 없어 장애 수를 모릅니다', unreadable: '부품 장애 DB 를 읽지 못해 장애 수를 모릅니다' });

const n0 = (v) => numOrNull(v) ?? 0;
export const pctText = (v) => { const n = numOrNull(v); return n == null ? '—' : `${Math.round(n)}%`; };
export const numText = (v) => { const n = numOrNull(v); return n == null ? '—' : Math.round(n).toLocaleString(); };
export const gbText = (v) => { const n = numOrNull(v); return n == null ? '—' : `${Math.round(n).toLocaleString()} GB`; };

/** 부품 장애 칸 — 기능이 꺼졌거나 못 읽었으면 null('—'). 구성원 장애와 영향 호스트 장애를 나눠 준다. */
export function faultsView(f, available) {
  if (!available || !f) return null;
  return { member: n0(f.member), host: n0(f.host), unknown: n0(f.memberUnknown) + n0(f.hostUnknown), total: n0(f.member) + n0(f.host) };
}
/**
 * 8차 보강 C10: 서버는 구성원이 없는 서비스 · 전역의 집계를 null 로 싣고 그 한 벌(emptyStat)을 따로 준다 — 받자마자 채워
 * 화면의 다른 코드는 예전처럼 s.stat 을 읽는다(구버전 서버 응답은 emptyStat 이 없고 stat 이 다 차 있다 — 그대로).
 */
export function withEmptyStats(r) {
  const e = r && typeof r === 'object' ? r.emptyStat : null;
  if (!e) return r;
  for (const s of r.services || []) if (s && s.stat == null) s.stat = e;
  for (const g of r.global?.globals || []) if (g && g.stat == null) g.stat = e;
  return r;
}
/** 백업 칸의 분류(서버 backupOf 와 같은 이름 — 8차 보강 D1: Bareos 판정 코어 그대로). */
export const BACKUP_KINDS = Object.freeze(['ok', 'fail', 'never', 'off', 'cancel', 'none', 'unknown']);
/** 구성원 한 대의 백업 칸 문구 · 배지 색 · 뜻(값이 없으면 null — 해당 없음 · 모름은 부르는 쪽이 그린다). */
export const BACKUP_MEMBER = Object.freeze({
  ok: { text: '성공', badge: 'green', title: '24시간 안에 성공(경고 포함)' },
  fail: { text: '실패·지연', badge: 'red', title: '마지막 실행 실패 또는 켜진 잡이 24시간 넘게 성공 없음' },
  never: { text: '백업 전', badge: 'amber', title: '켜진 잡이 아직 한 번도 성공하지 않음(첫 실행 중 포함)' },
  off: { text: '잡 꺼짐', badge: 'gray', title: '백업 잡을 꺼 둠' },
  cancel: { text: '취소', badge: 'gray', title: '마지막 실행을 사람이 멈춤(24시간 안 성공은 있음 — 실패로 세지 않음)' },
  none: { text: '잡 없음', badge: 'gray', title: '이 VM 의 백업 잡이 없음' },
});
/** '모름' 의 뜻 — 원장을 못 읽었거나 그 법인 Director 결과를 믿을 수 없음(조회 정지 · 실패 · 미설정 — Bareos 화면과 같은 판정). */
export const BACKUP_UNKNOWN_TITLE = 'Bareos 원장을 읽지 못했거나 그 법인 Director 의 조회가 정지 · 실패 · 미설정이라(또는 잘린 조회의 진행 중 VM) 결과를 모릅니다';
/** 반증 7: 결과를 믿을 수 없는 법인 수(서버 meta.backup.resultsUnknown — 범위 안)를 '모름' 의 뜻에 붙인다. */
export const backupUnknownTitle = (meta) => (n0(meta?.resultsUnknown) ? `${BACKUP_UNKNOWN_TITLE} — 지금 Director 결과를 믿을 수 없는 법인 ${n0(meta.resultsUnknown)}곳(Bareos 화면에서 상태 확인)` : BACKUP_UNKNOWN_TITLE);
/** 백업 칸 — Bareos 를 쓰지 않으면 null('해당 없음'). */
export function backupView(b, meta) {
  if (!meta?.used) return null;
  // 원장을 못 읽어도 Bareos 를 쓰지 않는 법인(na 만 있는 칸)은 '해당 없음' 그대로 — 구성원 표와 같은 말(5차 1차 반증 6)
  if (meta.unreadable) return n0(b?.na) && BACKUP_KINDS.every((k) => !n0(b?.[k])) ? { ...Object.fromEntries(BACKUP_KINDS.map((k) => [k, 0])), na: n0(b.na) } : { unknown: true };
  // na = 이 법인에 Bareos Director 매핑이 없는 VM(해당 없음 — 5차 검토 M1). 잡 없음(none)·모름(unknown)과 섞지 않는다.
  return { ...Object.fromEntries(BACKUP_KINDS.map((k) => [k, n0(b?.[k])])), na: n0(b?.na) };
}
/**
 * 백업 실패 수(카드 · 합계용 — 8차 보강 W10): Bareos 를 쓰지 않으면 null('해당 없음'), 원장을 통째로 못 읽었으면 null('모름'),
 * 일부 VM 의 결과를 모르면 unknown 에 그 수를 싣는다(0 이 아니다).
 */
export function backupFailOf(b, meta) {
  const v = backupView(b, meta);
  if (!v) return { na: true, fail: null, unknown: 0 };
  if (v.unknown === true) return { na: false, fail: null, unknown: null };
  return { na: false, fail: v.fail, unknown: v.unknown };
}
/** 소속 근거 요약 '폴더 규칙 38 · 고정 4'(시안 A_Corp 순서 — 규칙 종류 먼저 · 고정 끝). */
export function srcSummary(src) {
  return SRC_ORDER.filter((k) => n0(src?.[k]) > 0).map((k) => ({ k, label: SRC_SHORT[k], n: n0(src[k]) }));
}
/** 소속 근거 한 줄 글자('폴더 규칙 38 · 고정 4' — 없으면 ''). */
export const srcLine = (src) => srcSummary(src).map((x) => `${x.label} ${x.n.toLocaleString()}`).join(' · ');
/** 구성원 한 대의 소속 근거(시안 A_Corp 펼친 행 'VM · 폴더 /ERP/prod' · '베어메탈 · 고정'). */
export function memberSrcText(m) {
  const via = String(m?.via || '');
  if (m?.src === 'pin') return '고정';
  if (m?.src === 'folder') { const p = m.folderPath ?? via; return p ? `폴더 ${p}` : '폴더 규칙'; }   // 시안 'VM · 폴더 /ERP/prod' — VM 이 있는 폴더
  if (m?.src === 'bmfolder') return via ? `물리서버 폴더 ${via.split('\\').join(' › ')}` : '물리서버 폴더';
  if (m?.src === 'scan') return via ? `스캔 라벨 ${via}` : '스캔 라벨';
  if (m?.src === 'tag') return via ? `태그 ${via}` : '태그';
  if (m?.src === 'rule') return via ? `이름 규칙 ${via}` : '이름 규칙';
  return '미지정';
}
/** 폴더 경로 표시 — 루트는 '(루트)', 중첩은 '업무 › 개발'(시안 A_Corp 서비스 칸 아래 줄). */
export const folderText = (path) => (path ? String(path).split('\\').join(' › ') : '(루트)');
/** 구성원 칸 'VM 38 · BM 4'(0 인 쪽은 뺀다 — 시안 'VM 60' · 둘 다 0 이면 '0'). */
export function memberCountText(n) {
  const vm = n0(n?.vm); const bm = n0(n?.bm);
  const parts = [vm ? `VM ${vm.toLocaleString()}` : '', bm ? `BM ${bm.toLocaleString()}` : ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : '0';
}
/**
 * 'CPU · 메모리' 칸(시안 '41% · 63%') — 일부 서버를 못 읽었거나 오래됐으면 '?' 를 붙이고(제안 2) 그 수를 title 로. 둘 다 모르면 '—'.
 * @returns {{text:string, partial:number, title:string}}
 */
export function usagePairText(u) {
  const cpu = numOrNull(u?.cpu); const mem = numOrNull(u?.mem);
  const miss = n0(u?.unread) + n0(u?.stale);
  if (cpu == null && mem == null) return { text: '—', partial: miss, title: miss ? `사용률을 못 읽은 서버 ${miss}대` : '사용률을 모릅니다' };
  return { text: `${pctText(cpu)} · ${pctText(mem)}${miss ? '?' : ''}`, partial: miss, title: miss ? `못 읽었거나 오래된 서버 ${miss}대는 평균에서 뺐습니다` : '' };
}
/**
 * 서비스 판(B_Main · B_Narrow) '백업 24h' 한 줄. wide: '성공 40 · 실패 0 · 기록 없음 2' · narrow: '성공 40 · 없음 2'(0 인 실패는 뺀다).
 * 기록 없음 = 백업 전(never) + 잡 없음(none). 그 밖(잡 꺼짐 · 취소 · 모름)은 있을 때만 붙인다. Bareos 미사용 · 원장 못 읽음은 문장.
 */
export function backupLine(b, meta, narrow = false) {
  const v = backupView(b, meta);
  if (!v) return '해당 없음(Bareos 미사용)';
  if (v.unknown === true) return '모름(Bareos 원장을 못 읽음)';
  const noRec = n0(v.never) + n0(v.none);
  const extra = [n0(v.off) ? `잡 꺼짐 ${n0(v.off)}` : '', n0(v.cancel) ? `취소 ${n0(v.cancel)}` : '', n0(v.unknown) ? `모름 ${n0(v.unknown)}` : ''].filter(Boolean);
  const head = narrow
    ? [`성공 ${n0(v.ok)}`, n0(v.fail) ? `실패 ${n0(v.fail)}` : '', noRec ? `없음 ${noRec}` : '']
    : [`성공 ${n0(v.ok)}`, `실패 ${n0(v.fail)}`, noRec ? `기록 없음 ${noRec}` : ''];
  return [...head.filter(Boolean), ...extra].join(' · ');
}
/** 날짜 'M/D'(시안 드리프트 '고정 12/15' — 사용자 로컬 날짜). 못 읽으면 ''. */
export function monthDayText(at) {
  const t = numOrNull(typeof at === 'string' ? Date.parse(at) : at);
  if (t == null) return '';
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()}`;
}
/** 켜짐 칸 — 전원을 모르는 구성원은 분모에서 뺀다. */
export function powerText(p) {
  if (!p) return '—';
  const known = n0(p.on) + n0(p.off);
  return `${n0(p.on)}/${known}${n0(p.unknown) ? ` (+모름 ${n0(p.unknown)})` : ''}`;
}

/**
 * 법인 하나의 폴더 트리(순수) — 명시 폴더 ∪ 서비스 경로 접두. 노드마다 그 아래 서비스 구성원 수의 합(정수라 더해도 된다).
 * @returns {{ path, name, depth, n, services:[...], children:[...] }} 루트
 */
export function folderTreeOf(corp, services) {
  const root = { path: '', name: '', depth: -1, n: 0, services: [], children: [] };
  const nodes = new Map([['', root]]);
  const ensure = (p) => {
    if (nodes.has(p)) return nodes.get(p);
    const i = p.lastIndexOf('\\');
    const parent = ensure(i < 0 ? '' : p.slice(0, i));
    const node = { path: p, name: i < 0 ? p : p.slice(i + 1), depth: parent.depth + 1, n: 0, services: [], children: [] };
    parent.children.push(node); nodes.set(p, node);
    return node;
  };
  for (const f of corp?.folders || []) if (f) ensure(f);
  for (const s of services || []) ensure(s.path || '').services.push(s);
  const sum = (node) => { node.n = node.services.reduce((a, s) => a + n0(s.stat?.n?.total), 0) + node.children.reduce((a, c) => a + sum(c), 0); return node.n; };
  const sort = (node) => { node.children.sort((a, b) => a.name.localeCompare(b.name, 'ko')); node.services.sort((a, b) => a.name.localeCompare(b.name, 'ko')); node.children.forEach(sort); };
  sort(root); sum(root);
  return root;
}

/** 커버리지 행렬 열 — 지역별로 묶은 법인(범위 안). corps: 화면 법인 행, regionOf: id → 지역 이름. */
export function matrixColumns(corps, regionOf = () => '') {
  const groups = new Map();
  for (const c of corps || []) {
    const r = regionOf(c.vcenterId) || '지역 미지정';
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(c);
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ko')).map(([region, cs]) => ({ region, corps: cs.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })) }));
}

/**
 * 매트릭스 칸 모드(5차 M9) — 구성원 수 · 부품 장애 · CPU(가중) · vCPU 할당. 값은 서버가 준 칸 통계에서 읽기만 한다(판정·집계 복제 아님).
 * 반환 { v: 정렬·색 기준 수(null = 모름), text }.
 */
export const MATRIX_MODES = Object.freeze([['n', '구성원 수'], ['faults', '부품 장애'], ['cpu', 'CPU(가중)'], ['vcpu', 'vCPU 할당']]);
/** 8차 보강 D2: 전역 합계가 부분 합인 까닭(서버 globals[].partial — 연결된 법인 중 못 읽음 · 보류). 없으면 ''. */
// 반증 8: 못 읽는 법인은 마지막으로 읽은 값이 합계에 **들어 있다**(지금 값이 아님) · 첫 수집 전 · 꺼진 법인은 VM 이 빠진다 — 둘을 같은 말로 쓰지 않는다
export const partialText = (p) => [n0(p?.stale) ? `지금 못 읽는 법인 ${n0(p.stale)}곳(마지막으로 읽은 값)` : '', n0(p?.held) ? `첫 수집 전 · 꺼진 법인 ${n0(p.held)}곳(VM 이 합계에 없음)` : ''].filter(Boolean).join(' · ');
/**
 * KPI '영향 호스트'(v3.117 시안 A_Corp 구성원 부제) — 서버가 법인마다 중복 없이 센 수(corps[].hosts · corps[].folderHosts)만 쓴다
 * (서비스 합을 더하지 않는다 — 호스트 하나에 서비스 여럿). 첫 수집 전 · 꺼진 법인은 서버가 null(모름 — 0 이 아니다 · 5축 1-1).
 * 전체 법인이면 아는 법인만 더하고 partial 로 표지(화면 '?' + partialText title), 한 법인 · 폴더 · 서비스가 보류면 n=null('—').
 * (미지정) 고르기에는 해당 없음(applies=false — 부제에서 뺀다).
 * @returns {{ applies:boolean, n:number|null, partial:{held:number, stale:number} }}
 */
export function kpiHostsOf(sel, corps = [], selSvc = null) {
  const t = sel?.type;
  if (t === 'un') return { applies: false, n: null, partial: { held: 0, stale: 0 } };
  const cs = t === 'all' ? corps : corps.filter((c) => c.vcenterId === sel?.corp);
  const partial = { held: cs.filter((c) => c.held).length, stale: cs.filter((c) => c.stale).length };
  if (t === 'all') {
    const known = cs.map((c) => numOrNull(c.hosts)).filter((x) => x != null);
    return { applies: true, n: known.length || !cs.length ? known.reduce((a, x) => a + x, 0) : null, partial };
  }
  const row = cs[0];
  if (!row || row.held) return { applies: true, n: null, partial };
  if (t === 'corp') return { applies: true, n: numOrNull(row.hosts), partial };
  if (t === 'folder') {
    const fh = row.folderHosts && typeof row.folderHosts === 'object' ? row.folderHosts : null;
    return { applies: true, n: fh ? (numOrNull(fh[sel.path]) ?? 0) : null, partial };
  }
  if (t === 'svc') return { applies: true, n: numOrNull(selSvc?.stat?.hosts), partial };
  return { applies: false, n: null, partial };
}
/** 8차 보강 D6: 할당 합계에서 빠진 '모름' 대수 — [['vCPU', n], ...] → ' · 모름 vCPU 2대'. 없으면 ''. */
export const allocUnknownText = (pairs) => { const xs = (pairs || []).filter(([, n]) => n0(n) > 0); return xs.length ? ` · 모름 ${xs.map(([l, n]) => `${l} ${n0(n)}대`).join(' · ')}` : ''; };
/** 8차 보강 D2: 법인 보류 사유(서버 corpHold) — 첫 수집 전 · 꺼짐. 그 법인 구성원은 합계에 없다. */
export const HELD_TEXT = Object.freeze({ 'corp-pending': '첫 수집 전', 'corp-disabled': '수집 꺼짐' });
export const heldText = (why) => HELD_TEXT[why] || '보류';
/** 칸이 '모름' 인가 — 구성원이 없는데 그 법인을 지금 못 읽거나 보류 중(0 이 아니다 — 8차 보강 D2). */
export const cellUnknown = (c) => !!c && !!c.empty && (!!c.stale || !!c.held);
export function matrixCellValue(c, mode, faultsOn) {
  if (!c) return null;
  if (cellUnknown(c)) return { v: null, text: '—' };
  if (mode === 'faults') {
    if (!faultsOn || c.stale) return { v: null, text: '—' };
    // 못 읽은 장애(faultsUnknown)는 0 이 아니다 — '?' 로 밝힌다(3차 반증 5: 예전에는 0 장애 + 모름 2 가 '0')
    const f = n0(c.faults); const u = n0(c.faultsUnknown);
    return { v: f, unknown: u, text: u ? (f ? `${f}+?` : '?') : String(f) };
  }
  if (mode === 'cpu') { const p = c.stale ? null : numOrNull(c.usage?.cpu); return { v: p, text: p == null ? '—' : `${Math.round(p)}%` }; }
  if (mode === 'vcpu') { const x = c.empty ? 0 : numOrNull(c.alloc?.vcpu); return { v: x, text: x == null ? '—' : Math.round(x).toLocaleString() }; }   // 빈 칸(구성원 0 — 짧은 형태)은 0
  return { v: n0(c.n), text: n0(c.n).toLocaleString() };   // v3.117 시안 A_Global: 천 단위 구분('1,238')
}
/**
 * 지역을 접었을 때 한 칸(5차 M9) — 구성원·장애·vCPU 는 합, CPU 는 Σ사용÷Σ용량(서버가 준 cpuUsed·cpuTotal — 법인 평균을 다시 평균하지 않는다).
 * 못 읽는 법인(stale)은 CPU·장애 합에서 빼고 stale 개수로 밝힌다. 칸이 하나도 없으면 null.
 */
export function regionCell(list, mode, faultsOn) {
  const cs = (list || []).filter(Boolean);
  if (!cs.length) return null;
  const stale = cs.filter((c) => c.stale).length;
  const held = cs.filter((c) => c.held).length;   // 8차 보강 D2: 첫 수집 전 · 꺼진 법인(구성원 합에 없다)
  if (cs.every(cellUnknown)) return { v: null, text: '—', stale, held, corps: cs.length };
  if (mode === 'cpu') {
    let used = 0; let total = 0;
    for (const c of cs) { if (c.stale) continue; const u = numOrNull(c.usage?.cpuUsed); const t = numOrNull(c.usage?.cpuTotal); if (u != null && t != null && t > 0) { used += u; total += t; } }
    const p = total > 0 ? (used / total) * 100 : null;
    return { v: p, text: p == null ? '—' : `${Math.round(p)}%`, stale, held, corps: cs.length };
  }
  if (mode === 'faults') {
    const live = cs.filter((c) => !c.stale && !cellUnknown(c));   // 반증 3: 구성원을 모르는 보류 칸은 '읽은 법인' 이 아니다
    if (!faultsOn || !live.length) return { v: null, text: '—', stale, held, corps: cs.length };   // 전부 못 읽는 지역은 '0' 이 아니다(3차 반증 5)
    const f = live.reduce((a, c) => a + n0(c.faults), 0); const u = live.reduce((a, c) => a + n0(c.faultsUnknown), 0);
    return { v: f, unknown: u, text: u ? (f ? `${f}+?` : '?') : String(f), stale, held, corps: cs.length };
  }
  if (mode === 'vcpu') { const x = cs.reduce((a, c) => a + n0(c.alloc?.vcpu), 0); return { v: x, text: Math.round(x).toLocaleString(), stale, held, corps: cs.length }; }
  const n = cs.reduce((a, c) => a + n0(c.n), 0);
  return { v: n, text: n.toLocaleString(), stale, held, corps: cs.length };
}

/**
 * 서비스별 현황 표 검색·필터(5차 M8 — 28법인이면 수백 행). q 는 서비스명·폴더·담당자·법인 이름에서 찾는다(대소문자 무시).
 * tier1 = 등급 1만 · noOwner = 담당자 미지정만.
 */
export function filterServices(list, { q = '', tier1 = false, noOwner = false, corpName = (x) => x } = {}) {
  const needle = String(q || '').trim().toLowerCase();
  return (list || []).filter((s) => {
    if (tier1 && s.tier !== 1) return false;
    if (noOwner && String(s.owner || '').trim()) return false;
    if (!needle) return true;
    return [s.name, s.path, s.owner, corpName(s.corp)].some((x) => String(x || '').toLowerCase().includes(needle));
  });
}

/**
 * 범위 계정 판본의 베어메탈 키는 서버가 'masked-' 토큰으로 준다(5차 R7). 화면에는 토큰 문자열 대신 '(가림)' 으로 보인다 —
 * 토큰은 쓰기 연산에 그대로 돌려보내는 값이라 사람이 읽을 뜻이 없다(다음 단계 실화면 검증에서 찾음).
 */
export const isMaskedKey = (k) => typeof k === 'string' && k.startsWith('masked-');
export const keyText = (k) => (isMaskedKey(k) ? '(가림)' : String(k ?? ''));
export const MASKED_KEY_TITLE = '가린 베어메탈 식별 키입니다 — 범위가 지정된 계정에는 서비스태그 키를, 관리자가 아닌 계정에는 주소에서 만든 임시 키(fleetId)를 가린 표지로 보입니다. 고정·정리는 그대로 됩니다';

/** 서버 오류 → 사람이 읽을 문장. */
export function opErrorText(e) {
  const m = String(e?.message || e || '').trim();
  return m || '요청을 처리하지 못했습니다.';
}

/** 미지정 묶음에서 누를 수 있는 연결 동작(순수 — 버튼 문구와 서버 연산 이름). */
// v3.117 시안 충실(A_Todo): 단추는 '연결' 하나 — 예전 '‘이름’ 서비스로 만들기'(service.createLinked)는 미지정 묶음에서 뺐다(제안 15 · ＋ 서비스로 만든 뒤 연결).
export function groupActions(g) {
  if (g.kind === 'folder') return { link: '연결', op: 'rule.add' };
  if (g.kind === 'tag') return { link: '연결', op: 'alias.add', aliasKind: 'tag' };
  if (g.kind === 'scan') return { link: '연결', op: 'alias.add', aliasKind: 'scan' };
  if (g.kind === 'entry') return { link: '연결', op: 'scan.label' };
  if (g.kind === 'placement' || g.kind === 'manual' || g.kind === 'hyperv') return { pinOnly: true }; // Hyper-V 묶음은 연결할 폴더 · 태그가 없다
  return { none: true };
}

/** '검토 필요' 수와 부제(5차 R17 — 수에 들어가는 것을 부제에 전부 적는다). */
export function reviewSummary(q = {}) {
  const parts = [['드리프트', q.drift], ['법인 불일치', q.mismatch], ['유령', q.ghosts], ['태그 모호', q.tagAmbiguous], ['규칙 겹침', q.ruleOverlap], ['없는 서비스 고정', q.dangling]].filter(([, n]) => n0(n) > 0);
  const n = parts.reduce((a, [, x]) => a + n0(x), 0);
  const meta = `${parts.length ? parts.map(([l, x]) => `${l} ${n0(x)}`).join(' · ') : '드리프트·불일치·유령·모호 없음'}${n0(q.ghostsHeld) ? ` (판정 보류 ${n0(q.ghostsHeld)} — 수에 넣지 않음)` : ''}`;
  return { n, meta };
}

/**
 * 쓰기 결과 문구(순수 — 6차 7). 서버가 200 을 줘도 **바뀐 것이 0 건**일 수 있다(범위 계정의 가린 키가 재시작으로 바뀌었거나 다른 법인·사라진 구성원).
 * 그때 '고정했습니다' 를 띄우지 않는다. @returns {{ok:boolean, warn?:boolean, text:string}}
 */
export function writeResultNote(okText, result) {
  const r = result && typeof result === 'object' ? result : {};
  const skip = n0(r.skipped);
  const why = '다른 법인이거나 사라진 구성원, 또는 화면이 오래돼 키가 맞지 않습니다 — 새로 고쳐 다시 고르십시오';
  if (typeof r.changed === 'number') {
    // 8차 보강: 다른 법인 고정(쓰기 범위 밖 — A6) · 그대로 둔 것(판정이 바뀜 · 확인 안 됨)도 말한다(성공 문구만 띄우지 않는다)
    const o = n0(r.otherCorp); const st = n0(r.stale); const un = n0(r.unknown);
    const more = [o ? `다른 법인의 고정이 있는 ${o}건은 그 법인 쓰기 범위가 없어 바꾸지 않았습니다` : '',
      st ? `${st}건은 그대로 뒀습니다${un ? `(그중 ${un}건은 윗 순위 입력을 못 읽어 자동 판정을 확인하지 못함)` : ''}` : ''].filter(Boolean).join(' · ');
    if (r.changed === 0) return { ok: false, warn: true, text: `바뀐 것이 없습니다${skip ? ` — ${skip}건을 건너뛰었습니다(${why})` : ''}${more ? ` — ${more}` : ''}.` };
    if (skip || more) return { ok: true, warn: true, text: `${okText}${skip ? ` 단, ${skip}건은 건너뛰었습니다(${why}).` : ''}${more ? ` ${more}.` : ''}` };
  }
  if (typeof r.moved === 'number') {
    const c = n0(r.conflicts); const o = n0(r.otherCorp);
    const why = [c ? `서비스가 다른 ${c}건(충돌 행에서 고르십시오)` : '', o ? `새 키가 다른 법인에 고정된 ${o}건(법인 불일치 — 정리할 것)` : ''].filter(Boolean).join(' · ');
    if (!r.moved && !n0(r.dropped)) return { ok: false, warn: true, text: why ? `옮긴 것이 없습니다 — ${why}은 옮기지 않았습니다.` : '옮길 옛 키 고정이 없습니다.' };
    if (why) return { ok: true, warn: true, text: `${okText} 단, ${why}은 옮기지 않았습니다.` };
  }
  if (typeof r.removed === 'number' && r.removed === 0) return { ok: false, warn: true, text: `지운 것이 없습니다${skip ? ` — 미리 본 뒤 유령이 아니게 된 ${skip}건을 건너뛰었습니다` : ''}.` };
  return { ok: true, text: okText || '저장했습니다.' };
}

/** CSV 파일 이름. */
export const csvNameOf = (d = new Date()) => `svc-inventory-${dayStamp(d)}.csv`;   // 사용자 로컬 날짜(UTC 날짜 금지 — v2.582 BUG-3)
/** 서비스 하나의 구성원 CSV 파일 이름(서버 ?service= 와 같은 규칙 — 영숫자 · _ · - 만 40자, 남는 것이 없으면 'svc'). */
export const svcCsvNameOf = (id, d = new Date()) => `svc-inventory-${String(id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'svc'}-${dayStamp(d)}.csv`;

// ── v3.101 메뉴 단순화(시안 docs/design/svc-inventory-simplify · 사용자 컨펌 'A안 + 드로어') ─────────────────────────

/** 주소(해시) — '#/tools/svc-inventory' 본 화면 · '…/settings/<절>[/<법인>]' 설정. 도구 키는 바꾸지 않는다(권한 파일의 값). */
export const SVCINV_BASE = Object.freeze(['tools', 'svc-inventory']);
/** 설정 화면의 절 — [키, 제목, 바꿀 수 있는 사람]. 권한 판정은 서버(canWrite · 법인 writable · canFleet)가 하고 이 글은 안내만 한다. */
export const SETTINGS_SECTIONS = Object.freeze([
  ['rules', '소속 규칙', '법인 쓰기 범위'],
  ['globals', '전역 서비스', '전체 범위 관리자'],
  ['folders', '폴더', '법인 쓰기 범위'],
  ['tags', '태그 카테고리', '전체 범위 관리자'],
  ['maint', '유지 관리', '전체 범위 관리자'],
]);
const SECTION_KEYS = SETTINGS_SECTIONS.map(([k]) => k);
const segsOf = (hash) => String(hash || '').replace(/^#\/?/, '').split('/').filter(Boolean);
/**
 * 해시 → { view: 'main', panel } | { view: 'settings', section, corp }. 모르는 절은 첫 절 · 다른 도구 주소 · 깨진 인코딩은 본 화면(딥링크로 화면이 깨지지 않게).
 * v3.117 반증 2: 서비스 판을 연 상태도 주소에 싣는다('…/svc/<서비스 id>') — 뒤로 가기 = 판 닫기(시안 B_Narrow)를 같은 주소에 기록 칸을 덧넣어
 *   흉내 내던 방식은 포탈 사이드바 이동 · 좁음↔넓음 전환에서 거짓 확인창 · 죽은 기록 칸을 남겼다. 주소가 판의 정본이면 뒤로 · 앞으로 · 새로고침이 그대로 맞는다.
 */
export function svcInvRouteOf(hash) {
  const s = segsOf(hash);
  if (s[0] !== SVCINV_BASE[0] || s[1] !== SVCINV_BASE[1] || s[2] !== 'settings') {
    let panel = '';
    if (s[0] === SVCINV_BASE[0] && s[1] === SVCINV_BASE[1] && s[2] === 'svc' && s[3]) { try { panel = decodeURIComponent(s.slice(3).join('/')); } catch { panel = ''; } }
    return { view: 'main', section: '', corp: '', panel };
  }
  const section = SECTION_KEYS.includes(s[3]) ? s[3] : SECTION_KEYS[0];
  let corp = '';
  if (s[4] && (section === 'rules' || section === 'folders')) { try { corp = decodeURIComponent(s.slice(4).join('/')); } catch { corp = ''; } }
  return { view: 'settings', section, corp };
}
/** 보기 → 해시. 법인은 소속 규칙 · 폴더 절에만 싣는다. */
export function svcInvHashOf(view = 'main', section = '', corp = '') {
  const b = `#/${SVCINV_BASE.join('/')}`;
  if (view !== 'settings') return b;
  const sec = SECTION_KEYS.includes(section) ? section : SECTION_KEYS[0];
  let tail = '';
  // 짝 없는 서로게이트가 든 vCenter id(옛 가져오기로 있을 수 있다 — registry.js)는 encodeURIComponent 가 던진다 — 렌더 중 화면 전체가 깨지지 않게 법인을 빼고 연다(반증 5).
  if (corp && (sec === 'rules' || sec === 'folders')) { try { tail = `/${encodeURIComponent(corp)}`; } catch { tail = ''; } }
  return `${b}/settings/${sec}${tail}`;
}
/** 서비스 판 주소 — 인코딩할 수 없는 id(짝 없는 서로게이트)는 본 화면 주소(판은 열리되 주소에 싣지 않는다 — svcInvHashOf 와 같은 이유). */
export function svcInvPanelHashOf(id) {
  const b = `#/${SVCINV_BASE.join('/')}`;
  if (!id) return b;
  try { return `${b}/svc/${encodeURIComponent(id)}`; } catch { return b; }
}
/**
 * 판 상태 → 주소 동작(판정 코어 — 본 화면의 동기화 효과가 이것만 따른다). cur = 지금 주소의 판, want = 화면이 연 판,
 * pushed = 지금 기록 칸을 이 화면이 판을 열며 넣었는가(history.state.sviPanel — 칸에 실린 값이라 다른 도구에 다녀와도 남는다).
 *   연다: 주소에 판이 없으면 한 칸 넣고(push), 다른 판이 있으면 그 칸을 바꿔 쓴다(replace — 판 바꾸기는 기록 깊이가 아니다).
 *   닫는다: 이 화면이 넣은 칸이면 뒤로(back — 죽은 칸을 남기지 않게), 아니면(딥링크 · 새로고침으로 온 판) 본 화면 주소로 바꿔 쓴다.
 */
export function panelUrlStep(cur, want, pushed) {
  const c = cur || ''; const w = want || '';
  if (c === w) return { kind: 'none', hash: '' };
  if (w) return { kind: c ? 'replace' : 'push', hash: svcInvPanelHashOf(w) };
  return pushed ? { kind: 'back', hash: '' } : { kind: 'replace', hash: svcInvHashOf('main') };
}
/**
 * 주소가 바뀌어 도착했을 때(해시 듣기) 열린 판을 어떻게 할지(순수) — 'go'(주소를 따른다) · 'stay'(판을 지키고 판 주소를 다시 넣는다).
 *   - 열린 판이 없거나 같은 판이면 'go'.
 *   - ownBack: 판을 닫으며 이 화면이 부른 history.back() 이 도착했는데 그 사이 판이 다시 열려 있다 → 묻지 않고 'stay'
 *     (느린 PC 에서 Esc 직후 Enter — 늦게 온 주소가 새로 연 판을 닫았다 · v3.117 반증 6 결함 C). 도착은 popstate 가 알아본다(closeGapStep).
 *   - approved: 링크 가로채기에서 이미 물은 이동 → 다시 묻지 않고 'go'.
 *   - 그 밖에는 판에 묻는다(leaveOk — 저장 안 한 편집이면 확인창). 필요할 때만 부른다. 거절하면 'stay'.
 */
export function panelNavStep({ cur, next, approved, ownBack, leaveOk } = {}) {
  const c = cur || ''; const n = next || '';
  if (!c || c === n) return 'go';
  if (ownBack) return 'stay';
  if (approved) return 'go';
  return typeof leaveOk === 'function' && !leaveOk() ? 'stay' : 'go';
}
/**
 * 머물기(거절한 이동)에서 판 주소를 도착한 칸 위에 다시 넣을 때 그 칸에 실을 기록 상태(순수) — arrived = 도착한 주소의 해석(svcInvRouteOf).
 *   도착한 칸이 이 화면의 목록(본 화면 · 판 없음)이면 { sviPanel: 1 } — '이 화면이 넣은 칸' 이라 닫을 때 뒤로 가고, 그 밑이 목록이다
 *   (뒤로 가기를 거절한 경우 · 목록 주소 입력 · 판을 닫으며 부른 뒤로 가기가 늦게 온 경우).
 *   아니면(설정 · 다른 판 — 주소 입력 · '앞으로' 로 닿은 곳) null — 닫을 때 그 칸의 주소를 목록으로 바꿔 쓴다(panelUrlStep 의 replace).
 *   예전에는 늘 표지를 실어, 주소 입력 · '앞으로' 를 거절한 뒤 판을 닫으면 뒤로 가기가 거절했던 곳(설정 · 다른 판)에 닿았다(v3.117 반증 7 결함 2).
 *   떠나온 칸으로 되돌아가는 방식(navigation.traverseTo)은 비동기 틈에 한 이동을 삼켜 걷었다(반증 8 결함 A) — 여기는 넣는 자리에서 끝나는 판정이다.
 */
export function stayPushState(arrived) {
  return arrived && arrived.view === 'main' && !arrived.panel ? { sviPanel: 1 } : null;
}
/**
 * 닫기 틈 — 판을 닫으며 이 화면이 부른 history.back() 과 그 도착 사이(실측 1배속 10 ~ 38ms · CPU 8배 감속 133 ~ 263ms · 브라우저 프로세스가 늦으면 더 길다).
 *   뒤로 가기의 목적지는 부른 때 정해진다(판 칸 → 그 밑 목록 칸). 그 사이에 사용자가 한 일은 늦게 온 뒤로 가기에 덮인다:
 *   - 주소 이동(닫자마자 '설정' · 사이드바)은 새 칸을 넣지만 뒤로 가기가 그 칸을 지나 목록에 닿는다 — 누른 것이 먹히지 않았다.
 *   - 다시 연 판은 주소가 목록으로 바뀌며 닫혔다(반증 6 결함 C) · 그 판을 또 닫으며 뒤로 가기를 한 번 더 부르면 닫은 판 칸에 닿아 그 판이 다시 열렸다(반증 9).
 *   틈은 **popstate** 로 따라간다. popstate 는 주소 이동마다 그 자리에서(동기) 오고 뒤로 가기가 도착할 때 한 번 온다 — 순서가 정해져 있다.
 *   hashchange 는 주 스레드가 한가하면 뒤로 가기 도착보다 먼저, 바쁘면 뒤에 온다(실측 — 순서가 고정이 아니다). 앞선 판본은 hashchange 의 목적지(newURL)로
 *   덮인 이동을 알아봤는데, 한가한 순서에서는 놓쳤고(자체 측정 2/2) 틈에 이동이 둘이면 첫 이동을 되살렸다(반증 9 R1 · R2). 그 장치는 걷었다.
 *   기록 번호(내비게이션 API 의 currentEntry.index)를 알 때만 사용자의 이동을 적는다 — 번호가 없으면 '목록 주소의 popstate' 가 도착인지 사용자가 목록으로
 *   간 것인지 가릴 수 없다(틀린 곳으로 되돌릴 수 있다). 번호가 없는 브라우저에서는 되살리지 않는다(예전과 같다 — 닫자마자 한 이동이 묻힐 수 있다).
 */
export const CLOSE_GAP_TTL_MS = 5000;   // 이 시간이 지나도록 도착하지 않은 뒤로 가기는 기다리지 않는다(실측 최장 0.3초 — 넉넉히)
/** 기록 번호(내비게이션 API) — 없거나 못 읽으면 null. */
export function navIndexOf(win) {
  try { const i = win.navigation.currentEntry.index; return Number.isInteger(i) && i >= 0 ? i : null; } catch { return null; }
}
/** 이 주소가 이 화면의 목록(본 화면 · 판 없음)인가 — 판을 닫는 뒤로 가기가 닿는 곳. */
function isSvcInvListHash(hash) {
  const s = segsOf(hash);
  if (s[0] !== SVCINV_BASE[0] || s[1] !== SVCINV_BASE[1]) return false;
  const r = svcInvRouteOf(hash);
  return r.view === 'main' && !r.panel;
}
/** 닫기 틈을 연다(순수) — idx = 닫는 판 칸의 기록 번호(navIndexOf · 모르면 null), now = 부른 시각(ms). last = 틈에 사용자가 마지막으로 간 주소. */
export function closeGapStart(idx, now) {
  return { idx: Number.isInteger(idx) ? idx : null, last: '', at: now, done: false };
}
/** 틈이 아직 살아 있는가(순수) — 끝나지 않았고 시한 안. 시각이 이상하면(NaN) 죽은 것으로 본다. */
export function closeGapLive(gap, now) {
  return !!gap && !gap.done && now - gap.at <= CLOSE_GAP_TTL_MS;
}
/**
 * 닫기 틈 동안 온 popstate 하나의 뜻(순수) — gap = closeGapStart 가 준 것, ev = { hash, idx, now }(그 popstate 때의 주소 · 기록 번호 · 시각).
 *   - 'none'   : 틈이 없다(또는 이미 끝났다).
 *   - 'drop'   : 시한이 지났다 — 이 popstate 는 틈과 무관하다(틈을 버린다).
 *   - 'arrive' : 뒤로 가기가 도착했다. regain = 틈에 사용자가 마지막으로 간 주소('' = 되살릴 것 없음 — 간 곳이 없거나 이 화면의 목록).
 *                번호를 알면 '닫은 칸 바로 밑 칸', 모르면 '이 화면의 목록 주소' 로 알아본다.
 *   - 'note'   : 틈에 사용자가 새 칸으로 갔다(닫은 칸보다 뒤 번호) — last 를 적는다(마지막 것이 이긴다). 번호를 알 때만.
 *   - 'skip'   : 그 밖(남의 뒤로 · 앞으로 · 번호를 모르는 브라우저의 이동 · 너무 긴 주소) — 적지 않고 계속 기다린다.
 */
export function closeGapStep(gap, { hash, idx, now } = {}) {
  if (!gap || gap.done) return { kind: 'none' };
  if (!closeGapLive(gap, now)) return { kind: 'drop' };
  const h = typeof hash === 'string' ? hash : '';
  const byIdx = Number.isInteger(gap.idx) && Number.isInteger(idx);
  if (byIdx ? idx === gap.idx - 1 : isSvcInvListHash(h)) return { kind: 'arrive', regain: gap.last && !isSvcInvListHash(gap.last) ? gap.last : '' };
  if (byIdx && idx > gap.idx && h.length > 1 && h.length <= 4096) return { kind: 'note', last: h };
  return { kind: 'skip' };
}
/**
 * popstate 하나를 닫기 틈으로 처리한다(win = window — 시험은 흉내를 넣는다). 화면이 떠 있을 때(SvcInventory 의 popstate 듣기)와 내려간 뒤
 * (followCloseGap)가 같이 쓴다 → 'wait'(더 기다린다) · 'arrive'(도착 — 되살릴 이동 없음) · 'regain'(도착 — 사용자가 가려던 주소를 다시 넣었다) · 'drop'.
 *   되살리기는 도착한 그 popstate 안에서(동기) 한다 — 어떤 hashchange 도 '목록에 닿은 주소' 를 보기 전에 끝나고, 새로 기다릴 이동을 만들지 않는다.
 *   새 칸은 도착한 칸(이 화면의 목록 — 'manual')의 스크롤 방식을 물려받는다. 이 화면 밖으로 가는 칸은 'auto' 로 되돌린다(반증 9 R1 — 다른 화면 칸에
 *   'manual' 이 남았다). 이 화면 안이면 화면의 해시 듣기가 정한다. 끝난 틈은 done 으로 닫는다 — 되살리며 난 popstate 가 같은 틈을 다시 읽지 않게.
 */
export function closeGapOnPop(win, gap, now = Date.now) {
  let hash = '';
  try { hash = win.location.hash; } catch { if (gap) gap.done = true; return 'drop'; }
  const step = closeGapStep(gap, { hash, idx: navIndexOf(win), now: now() });
  if (step.kind === 'note') { gap.last = step.last; return 'wait'; }
  if (step.kind === 'skip') return 'wait';
  if (gap) gap.done = true;
  if (step.kind !== 'arrive') return 'drop';
  if (!step.regain) return 'arrive';
  try { win.location.hash = step.regain; } catch { return 'arrive'; }
  const s = segsOf(step.regain);
  if (s[0] !== SVCINV_BASE[0] || s[1] !== SVCINV_BASE[1]) { try { win.history.scrollRestoration = 'auto'; } catch { /* 못 바꿔도 이동은 됐다 */ } }
  // 되살린 곳이 이 화면의 판이면 그 칸에 '이 화면이 넣은 칸' 표지를 싣는다 — 도착한 칸은 이 화면의 목록이고(표지가 있던 판 칸의 밑) 그 위에 넣은 판 칸이라
  //   닫기 = 뒤로 가기가 목록에 닿는다. 표지가 없으면 닫을 때 그 칸의 주소를 목록으로 바꿔 써 목록 칸이 둘이 됐다(반증 10 D3). 넣은 주소가 그대로일 때만(못 넣었으면 목록 칸에 싣지 않는다).
  else if (svcInvRouteOf(step.regain).panel) { try { if (win.location.hash === step.regain) win.history.replaceState({ sviPanel: 1 }, ''); } catch { /* 표지를 못 실어도 판은 열린다(닫으면 주소 바꿔 쓰기) */ } }
  return 'regain';
}
/**
 * 화면이 내려간 뒤에도 닫기 틈을 끝까지 따라가는 popstate 듣기 — 닫자마자 사이드바로 떠나면 셸이 화면을 곧바로 바꿔 이 화면의 듣기가 먼저 내려간다.
 *   그 뒤에 온 뒤로 가기가 떠난 이동을 덮고 이 화면으로 되돌렸다(자체 측정). 화면이 적던 틈(gap — 떠난 이동이 이미 적혀 있을 수 있다)을 그대로 이어받아
 *   같은 처리(closeGapOnPop)를 하고, 틈이 끝나면(도착 · 시한) 스스로 떼어 낸다. 듣기를 붙였으면 true.
 */
export function followCloseGap(win, gap, { now = Date.now } = {}) {
  // 뗄 수 없는 창에는 붙이지 않는다(붙이면 듣기가 영영 남는다). 붙일 수 없는 창은 아래 try 가 걸러 낸다.
  if (!gap || gap.done || !win || typeof win.removeEventListener !== 'function') return false;
  const on = () => {
    if (closeGapOnPop(win, gap, now) === 'wait') return;
    try { win.removeEventListener('popstate', on); } catch { /* 떼지 못해도 끝난 틈(done)은 다시 처리하지 않는다 */ }
  };
  try { win.addEventListener('popstate', on); } catch { return false; }
  return true;
}
/**
 * 보류 법인(첫 수집 전 · 수집 꺼짐 — 서버 corps[].held)의 표지. 그 법인 서비스의 VM 수 · 호스트 수는 0 이 아니라 모름이다(v3.117 반증 2 — 표 행만 가리고
 *   판 개요 · 좁은 화면 카드는 0 을 그대로 보였다). 판정 코어는 이것 하나 — 표 행 · 카드 · 판이 같이 쓴다.
 */
// 판이 열리고 닫힐 때 스크롤을 어떻게 둘지(v3.117 반증 4 — 이 화면이 스크롤을 직접 정한다: 떠 있는 동안 history.scrollRestoration = 'manual').
//   넓은 화면: 열기 · 닫기 = 'anchor'(보던 행을 같은 높이로 — 판이 붙고 걷히면 표 폭이 바뀌어 행 높이가 달라진다. 열 때는 연 서비스 행,
//   닫을 때는 닫는 서비스 행이 화면에 있으면 그 행을 먼저) · 판 바꾸기 = 'none'(붙은 판 폭이 같다).
//   좁은 화면(판이 화면 전체): 목록에서 열기 = 'top' + 목록 자리 적기 · 판 바꾸기 = 'top' · 닫기 = 'list'(적어 둔 목록 자리로 —
//   적은 자리가 없으면(넓은 화면에서 열고 좁혀서 닫음 · 딥링크) 닫는 서비스 카드를 위에).
//   list(적어 둔 목록 자리를 어떻게): 'save' 지금 자리를 적는다 · 'take' 쓰고 지운다 · 'drop' 지운다(넓은 화면 — 목록이 보이므로 옛 자리는 낡았다:
//   좁게 열고 넓혀서 닫은 뒤 다른 판을 좁혀서 닫으면 첫 판의 자리로 갔다 — 반증 5 결함 3) · 'keep' 그대로.
export function scrollPlanKind(cur, next, narrow) {
  const c = cur || ''; const n = next || '';
  if (c === n) return { kind: 'none', prefer: '', list: 'keep' };
  if (narrow) return n ? { kind: 'top', prefer: '', list: c ? 'keep' : 'save' } : { kind: 'list', prefer: c, list: 'take' };
  if (c && n) return { kind: 'none', prefer: '', list: 'drop' };
  return { kind: 'anchor', prefer: n || c, list: 'drop' };
}
export const heldOfCorp = (corps, vc) => (Array.isArray(corps) ? corps.find((c) => c && c.vcenterId === vc)?.held : null) || null;
/** 서비스 영향 호스트 수 — 보류 법인이면 null(모름), 아니면 수(못 읽은 값은 null). */
export const svcHostsOf = (st, held) => (held ? null : numOrNull(st?.hosts));

/**
 * '정리할 것' — 미지정(대) · 매핑 안 된 값(건) · 검토(건, reviewSummary 와 같은 것) · 불필요한 고정 · 옛 키 고정을 한 수로(예전 KPI 3장 · 탭 3개를 합친 것).
 * 단위가 섞이므로 부제에 종류마다 나눠 적는다(v3.117 전까지는 불필요한 고정 · 옛 키 고정을 수에서 뺐다 — 아래 v3.117 주석).
 */
// v3.117 시안 충실(A_Corp KPI 부제 '미지정 9 · 드리프트 2 · 불필요한 고정 1' · 탭 '정리할 것 12'): 수 = 정리할 것 탭에 **카드로 보이는 묶음의 합**이다 —
// 미지정(대) + 매핑 안 된 값 + 검토(드리프트 · 법인 바뀜 · 유령 · 태그 모호 · 규칙 겹침 · 없는 서비스 고정) + 불필요한 고정 + 옛 키 고정(제안 10).
// 판정 보류(ghostsHeld)는 사람이 지금 할 일이 아니어서, 등록 해제 법인 고정(orphaned)은 전체 범위 관리자의 정리여서 수에 넣지 않고 꼬리에 적는다.
export function todoSummary(q = {}) {
  const review = reviewSummary(q);
  const un = n0(q.unassigned); const um = n0(q.unmapped); const rd = n0(q.redundant); const ap = n0(q.aliasPins);
  const labeled = [['미지정', un], ['매핑 안 된 값', um], ['드리프트', n0(q.drift)], ['법인 바뀜', n0(q.mismatch)], ['유령 키', n0(q.ghosts)], ['태그 모호', n0(q.tagAmbiguous)],
    ['규칙 겹침', n0(q.ruleOverlap)], ['없는 서비스 고정', n0(q.dangling)], ['불필요한 고정', rd], ['옛 키 고정', ap]].filter(([, n]) => n > 0);
  const info = [n0(q.ghostsHeld) ? `판정 보류 ${n0(q.ghostsHeld)}` : '', n0(q.orphaned) ? `등록 해제 법인 고정 ${n0(q.orphaned)}` : ''].filter(Boolean);
  const sub = labeled.map(([l, n]) => `${l} ${n.toLocaleString()}`).join(' · ');
  const meta = `${sub || '정리할 것 없음'}${info.length ? ` (${info.join(' · ')} — 수에 넣지 않음)` : ''}`;
  return { n: un + um + review.n + rd + ap, unassigned: un, unmapped: um, redundant: rd, aliasPins: ap, review, sub, meta };
}

/**
 * 화면 위 '확인할 것' 띠의 항목(순수) — 예전에는 띠가 한 장씩 쌓였다. 문구는 예전 띠 그대로(text)이고 접힌 줄에는 짧은 말(short)만.
 * 저장 대기(storeUnsaved — 데이터 손실 위험) · 재조회 실패 · 작업 결과는 여기에 넣지 않는다(따로 그대로 보인다).
 */
export function noticeItems(meta = {}, corpName = (x) => x, extra = {}) {
  const out = [];
  if (meta?.bmFoldersUnread) out.push({ key: 'bmf', short: '물리서버 폴더 못 읽음', mid: '물리서버 폴더를 읽지 못함(베어메탈 일부 확인 안 됨)', text: '물리서버 폴더 저장소를 읽지 못해 물리서버 폴더 규칙을 지금 판정에 쓰지 못합니다 — 그 규칙이 있는 법인의 베어메탈은 ‘확인 안 됨’ 으로 표시하고, 그 동안 불필요한 고정 · 드리프트로 묻지 않습니다. 저장소 상태는 특수 기능 › Bare Metal Server 에서 확인합니다(복원 · 초기화는 전체 범위 관리자).' });
  const unread = Array.isArray(meta?.unreadCorps) ? meta.unreadCorps : [];
  if (unread.length) out.push({ key: 'unread', short: `못 읽는 법인 ${unread.length}`, mid: `지금 읽지 못하는 법인 ${unread.length}곳(${unread.slice(0, 3).map(corpName).join(', ')}${unread.length > 3 ? ' 외' : ''} — 사용률이 ‘오래됨’)`, text: `지금 읽지 못하는 법인 ${unread.length}곳(${unread.slice(0, 5).map(corpName).join(', ')}) — 그 법인의 사용률은 지금 값이 아니라 ‘오래됨’ 으로 빠지고, 그 법인의 고정은 유령으로 보지 않습니다(판정 보류).` });
  const held = Array.isArray(meta?.heldCorps) ? meta.heldCorps : [];
  const pend = held.filter((x) => x?.why !== 'corp-disabled').length; const off = held.length - pend;
  if (held.length) out.push({ key: 'held', short: [pend ? `첫 수집 전 ${pend}` : '', off ? `수집 꺼짐 ${off}` : ''].filter(Boolean).join(' · '), mid: [pend ? `첫 수집 전 법인 ${pend}곳` : '', off ? `수집이 꺼진 법인 ${off}곳` : ''].filter(Boolean).join(' · ') + '(구성원을 모름)', text: `${heldCorpsText(held, corpName)} — 그 법인의 VM 은 합계 · 매트릭스에 없고(‘…’ 칸 · 베어메탈만 있으면 숫자에 ‘?’), 그 법인의 고정은 유령으로 보지 않습니다(판정 보류).` });
  const un = uncheckedBannerText(meta?.uncheckedBy);
  if (un) {
    const total = Object.values(meta.uncheckedBy).reduce((a, n) => a + n0(n), 0);
    out.push({ key: 'unchecked', short: `확인 안 됨 ${total}`, mid: `자동 판정을 확인 못 한 구성원 ${total}대`, text: un });
  }
  // v3.117 제안 4: 범위 계정 안내 · 장애 칸이 꺼진 이유도 이 띠의 항목으로(예전에는 따로 줄이었다).
  if (extra?.scoped) out.push({ key: 'scoped', short: '내 범위만', mid: '내 범위의 법인만 보입니다', text: '범위가 지정된 계정이라 내 범위의 법인만 보입니다 — 법인 미지정 구성원 · 베어메탈 서비스태그 · 스캔 대역은 싣지 않습니다.' });
  if (extra?.faultsOff) out.push({ key: 'faults', short: '장애 칸 꺼짐', mid: '장애 칸을 지금 판정하지 못함', text: `장애 칸을 지금 판정하지 못합니다 — ${extra.faultsOff}` });
  return out;
}

/**
 * 좁은 화면(트리가 위로 쌓이는 폭)에서 트리 대신 쓰는 고르기 상자의 항목(순수) — 전체 · 법인 · 법인 › 폴더 · 법인 › (미지정) · (법인 미지정).
 * 서비스는 넣지 않는다(수백 개 — 아래 표에서 고른다). 항목은 트리 선택과 같은 모양(sel)을 그대로 들고, 상자 값은 **항목 번호**다 —
 * 예전에는 'f:법인:경로' 문자열을 첫 ':' 에서 잘랐는데 vCenter id 에는 ':' 가 허용돼('corp' · 'corp:dr') 다른 법인이 골라졌다(반증 7).
 * @returns {{label:string, sel:{type:string, corp?:string, path?:string}}[]}
 */
export function narrowOptions(corps = [], servicesOf = () => [], noCorp = null) {
  const out = [];
  let total = 0;
  const rows = [];
  for (const c of corps || []) {
    const svcs = servicesOf(c.vcenterId) || [];
    const tree = folderTreeOf(c, svcs);
    const un = n0(c.unassigned?.n?.total);
    total += tree.n + un;
    const nm = String(c.name || c.vcenterId || '').replace(/^vcenter-/, '');
    rows.push({ label: `${nm} (${tree.n + un})`, sel: { type: 'corp', corp: c.vcenterId } });
    const walk = (node) => { for (const ch of node.children) { rows.push({ label: `${nm} › ${ch.path.split('\\').join(' › ')} (${ch.n})`, sel: { type: 'folder', corp: c.vcenterId, path: ch.path } }); walk(ch); } };
    walk(tree);
    if (un) rows.push({ label: `${nm} › (미지정) (${un})`, sel: { type: 'un', corp: c.vcenterId } });
  }
  const nc = n0(noCorp?.n?.total);
  total += nc;
  out.push({ label: `전체 법인 (${total})`, sel: { type: 'all' } }, ...rows);
  if (nc) out.push({ label: `(법인 미지정) (${nc})`, sel: { type: 'un', corp: '' } });
  return out;
}
/**
 * 트리 선택 → 고르기 상자 항목 번호(없으면 -1 — 화면은 '고르십시오' 를 보인다. 없는 값을 주면 브라우저가 첫 항목을 보여 '전체 법인' 을 골라도 바뀌지 않는다).
 * 서비스를 고른 상태는 그 서비스의 폴더(루트면 법인)로 보인다 — 상자에 서비스가 없다.
 */
export function narrowIndexOf(opts = [], sel = null, services = []) {
  let t = sel && sel.type ? sel : { type: 'all' };
  if (t.type === 'svc') { const s = (services || []).find((x) => x.id === t.id); t = s?.path ? { type: 'folder', corp: t.corp, path: s.path } : { type: 'corp', corp: t.corp }; }
  return (opts || []).findIndex(({ sel: o }) => o.type === t.type && (t.type === 'all' || (o.corp === (t.corp || '') && (t.type !== 'folder' || o.path === t.path))));
}

/**
 * 트리 선택을 **지금 있는 것**으로 보정(순수 — 렌더마다 부른다). 설정에서 폴더 이름을 바꾸거나 지우고 · 법인 항목을 정리하고 · 다른 사람이 동시에 지우면
 * 선택이 사라진 것을 가리켜 목록이 비고 경로 표시에 옛 이름이 남았다(반증 1). 폴더는 가장 가까운 살아 있는 위 폴더로, 없으면 법인으로, 법인이 없으면 전체로.
 * 맞으면 **같은 객체**를 돌려준다(useMemo 의존이 매번 바뀌지 않게).
 */
export function liveSel(sel, corps = [], services = []) {
  if (!sel || sel.type === 'all') return sel || { type: 'all' };
  if (sel.type === 'un' && !sel.corp) return sel;
  const c = (corps || []).find((x) => x.vcenterId === sel.corp);
  if (!c) return { type: 'all' };
  if (sel.type === 'corp' || sel.type === 'un') return sel;
  if (sel.type === 'svc') return (services || []).some((s) => s.id === sel.id && s.corp === sel.corp) ? sel : { type: 'corp', corp: sel.corp };
  if (sel.type === 'folder') {
    const known = [...(c.folders || []), ...(services || []).filter((s) => s.corp === sel.corp).map((s) => s.path)].filter(Boolean);
    const alive = (p) => known.some((k) => k === p || k.startsWith(`${p}\\`));   // 트리는 중간 폴더도 노드로 만든다(folderTreeOf ensure)
    let p = String(sel.path || '');
    while (p) {
      if (alive(p)) return p === sel.path ? sel : { type: 'folder', corp: sel.corp, path: p };
      const i = p.lastIndexOf('\\'); p = i > 0 ? p.slice(0, i) : '';
    }
    return { type: 'corp', corp: sel.corp };
  }
  return { type: 'all' };
}

/** 폴더 이름 바꾸기 뒤 선택이 새 이름을 따라가게(순수 — 그 폴더와 아래 폴더). 예전 화면은 r.result.to 로 옮겼다. */
export function selAfterRename(sel, corp, from, to) {
  if (!sel || sel.type !== 'folder' || sel.corp !== corp || !from || !to || from === to) return sel;
  if (sel.path === from) return { ...sel, path: to };
  if (sel.path.startsWith(`${from}\\`)) return { ...sel, path: `${to}${sel.path.slice(from.length)}` };
  return sel;
}

/** 드로어 '소속 근거' — 이 서비스를 가리키는 법인 규칙(서버가 준 법인 행에서 고르기만 한다 · 판정 복제 아님). */
export function rulesForService(corpRow, serviceId) {
  if (!corpRow || !serviceId) return [];
  const mine = (r) => r && r.serviceId === serviceId;
  return [
    ...(corpRow.bmFolderRules || []).filter(mine).map((r) => ({ kind: '물리서버 폴더', value: String(r.prefix).split('\\').join(' › ') })),
    ...(corpRow.folderRules || []).filter(mine).map((r) => ({ kind: 'vCenter 폴더 접두', value: r.prefix })),
    ...(corpRow.aliases || []).filter(mine).map((a) => ({ kind: a.kind === 'scan' ? '스캔 라벨 별칭' : '태그 별칭', value: a.value })),
    ...(corpRow.nameRules || []).filter(mine).map((r) => ({ kind: `이름 ${r.match === 'prefix' ? '접두' : r.match === 'suffix' ? '접미' : '포함'}`, value: r.value })),
  ];
}

/**
 * '정리할 것' 에서 0건인 종류의 이름(순수 — 큐 상세 응답 q). 카드 대신 한 줄로 '확인했고 없음' 을 남긴다.
 * 수는 서버가 준 전체 수(…N · n)를 먼저 보고, 옛 응답이면 실린 행으로 센다.
 */
export function emptyKindsOf(q = {}) {
  const len = (x) => (Array.isArray(x) ? x.length : 0);
  // v3.117 시안 충실(A_Todo '0건인 묶음 7개 — 매핑 안 된 값 · 유령 키 · 법인 바뀜 · 없는 서비스 고정 · 태그 모호 · 옛 키 고정 · 규칙 겹침'): 이름 · 순서를 시안대로.
  const kinds = [
    ['미지정', len(q.unassigned)],
    ['드리프트', q.driftN ?? len(q.drift)],
    ['불필요한 고정', n0(q.redundant?.n)],
    ['매핑 안 된 값', len(q.unmapped)],
    ['유령 키', n0(q.ghostsN ?? len(q.ghosts)) + n0(q.ghostsHeldN ?? len(q.ghostsHeld))],
    ['법인 바뀜', q.mismatchN ?? len(q.mismatch)],
    ['없는 서비스 고정', len(q.dangling)],
    ['태그 모호', n0(q.tagAmbiguous?.n)],
    ['옛 키 고정', n0(q.aliasPins?.n)],
    ['규칙 겹침', n0(q.ruleOverlap?.n)],
  ];
  return kinds.filter(([, n]) => !n0(n)).map(([l]) => l);
}
/** 0건 묶음을 펼쳤을 때 종류마다 붙이는 뜻(시안 A_Todo details — 무엇을 확인했는지). */
export const EMPTY_KIND_MEANING = Object.freeze({
  미지정: '어느 규칙에도 안 걸린 구성원',
  드리프트: '고정과 자동 판정이 다른 구성원',
  '불필요한 고정': '고정과 자동 판정이 같아 지워도 되는 고정',
  '매핑 안 된 값': '태그 · 스캔 라벨 값에 맞는 서비스가 없음',
  '유령 키': '지금 없는 서버를 가리키는 고정',
  '법인 바뀜': '고정한 뒤 다른 법인으로 옮겨 간 구성원',
  '없는 서비스 고정': '지운 서비스를 가리키는 고정',
  '태그 모호': '태그 값이 둘 이상의 서비스에 걸림',
  '옛 키 고정': '키가 바뀌기 전 키로 남은 고정',
  '규칙 겹침': '이름 규칙 둘 이상이 다른 서비스로 걸림',
});
