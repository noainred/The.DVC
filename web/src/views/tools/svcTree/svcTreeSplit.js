/**
 * svcTreeSplit.js — 좌우로 나눈 본 화면의 순수 계산 · 글(시안 docs/design/svc-inventory-vcenter-tree/README.md 14 ~ 16절 — 2026-12-23 컨펌, 결정 61 ~ 98).
 *   왼쪽에서 무엇을 골랐든 오른쪽은 **대상 하나**(targetOf)로 그린다: { key, kind, name, crumbs, side, warn, s(합계 한 벌), off, range(장비 · 이음 요청의 범위), kids(바로 아래 줄들), word(그 줄들의 이름) }.
 *   수는 서버가 준 합계 한 벌을 읽기만 한다 — 법인 · 서비스의 수를 여기서 더해 만들지 않는다. 못 읽은 값은 0 이 아니라 '—'(단위 없이) + 까닭.
 */
import { numOrNull } from '../../../numOrNull.js';
import { VC_COLORS, STATE_TEXT, int, gbParts, memParts, partTitle, partsText, statOf, countOf, sumOf, shareOf, excludedText, whereText, idOf, ancestorsOf, descendants, searchTree, deviceSortValue, stateOf } from './svcTreeText.js';
import { CORP_GRAY } from './svcTreeCorp.js';

/** 왼쪽 트리의 묶음(시안 docs/design/svc-inventory-tree — 2026-12-25 컨펌) — 위에서부터 서비스별 · 법인별. 옛 판의 '보는 기준' 단추를 대신한다. */
export const GROUPS = Object.freeze(['svc', 'corp']);
/** 기억해 둔 '편 묶음' — 기억이 없으면 법인별만 편다(처음 모습). 빈 글은 '둘 다 접음' 이다. 모르는 값은 버린다. */
export const groupsOr = (v) => (v == null ? ['corp'] : GROUPS.filter((k) => String(v).split(',').includes(k)));
/** 고른 묶음 — 아는 것만. */
export const grpOr = (v) => (v === 'svc' ? 'svc' : 'corp');
/** 길 열쇠의 칸막이 — 줄 id 에 없는 글자다(idOf 는 \u0000 을 쓴다): 열쇠에서 줄과 그 위 줄들을 도로 읽는다(pathPlan). */
export const PATH_SEP = '\u0001';
/** nav.path 의 표지 — 고른 뒤 그 줄이 나타나기 전에 사람이 그 묶음의 화살표를 눌렀다(navTo.arrow). 진짜 열쇠(줄의 종류 글자 'h:' · 's:' · 'n:' 로 시작)와 겹치지 않고, 비어 있지 않다. */
export const PATH_HELD = PATH_SEP;
/**
 * 사람이 고른 것 → 탐색 상태(nav). head = 묶음 머리의 글(그 묶음의 전체 보기) · svc = 서비스 줄 · row = 법인 › vCenter › 폴더 줄.
 *   고른 줄은 트리에 하나다 — 고른 것이 든 묶음(grp)이 바뀐다. path 를 비우는 것은 '그 줄까지의 길을 다시 편다' 는 뜻이다(같은 줄을 다시 골라도 · 접어 둔 묶음 안이어도).
 */
const samePick = (a, b) => (a.path || '') === (b.path || '') && grpOr(a.grp) === grpOr(b.grp) && (a.sel || '') === (b.sel || '') && (a.svc || '') === (b.svc || '');
export const navTo = Object.freeze({
  head: (c, id) => ({ ...c, grp: grpOr(id), ...(grpOr(id) === 'svc' ? { svc: '' } : { sel: '' }), path: '' }),
  svc: (c, id) => ({ ...c, grp: 'svc', svc: id, path: '' }),
  row: (c, id) => ({ ...c, grp: 'corp', sel: id, path: '' }),
  /**
   * 길을 폈다고 적는다(pathPlan 의 결과 — key = plan.next) — was = 그 판정을 낼 때 본 것({ path, grp, sel, svc }). 그 사이에 사람이 다시 골랐으면 건드리지 않는다:
   *   옛 장부를 덮어쓰면 '방금 골랐다' 가 지워진다(다음 그리기가 새로 판정한다). path 만 견주면 모자라다 — 대역이던 줄(path '')이 나타나 적으려는 사이
   *   사람이 다른 것을 골라도 path 는 여전히 '' 다(4차 점검 — 그 줄의 장부가 새로 고른 것 위에 적혀 그 묶음이 펴지지 않는다). 고른 것(묶음 · 줄 · 서비스)도 견준다.
   */
  path: (c, { was = {}, key = '', open = [] }) => (!samePick(c, was) ? c : { ...c, path: key, opened: open.length ? new Set([...c.opened, ...open]) : c.opened }),
  /** 묶음의 화살표를 눌렀다(접든 펴든) — 고른 줄이 아직 나타나지 않은 채(path 가 비어 있다 — 대역 중)면 그 묶음의 길 펴기를 끝난 것으로 둔다: 고른 **뒤에** 사람이 정한 접힘이 이긴다(나중에 그 줄이 나타나도 묶음을 펴지 않는다). */
  arrow: (c, id) => (!c.path && grpOr(c.grp) === id ? { ...c, path: PATH_HELD } : c),
});
/** 편 묶음 — 화살표(접기 ↔ 펴기). 순서는 늘 GROUPS · 다른 묶음은 그대로. */
export const foldOf = (groups, id) => GROUPS.filter((k) => (k === id ? !groups.includes(k) : groups.includes(k)));
/** 편 묶음 — 펴기만. 이미 펴져 있으면 받은 배열 그대로(다시 그리지 않게). */
export const unfoldOf = (groups, id) => (groups.includes(id) || !GROUPS.includes(id) ? groups : GROUPS.filter((k) => k === id || groups.includes(k)));
/**
 * 고른 것의 길 열쇠 — 찾는 동안은 ''(펴지 않는다). above = 그 줄의 위 줄들(ancestorsOf — 가까운 것부터): 같은 줄이라도 위 줄이 달라지면 다른 열쇠다.
 *   본 화면은 이 열쇠가 nav.path 와 다를 때 **한 번** 편다 — 그 뒤에 사람이 접은 것은 그대로 둔다(설정에 다녀오거나 찾는 글을 넣었다 지워도).
 *   머리를 고른 동안에도 열쇠가 있다(펼 길은 없다 — isHeadKey) — nav.path 가 빈 것은 '사람이 방금 골랐다' 는 뜻 하나여야 한다. 머리에서 열쇠를 비워 두면, 머리를 고른 채
 *   서비스 목록을 받지 못해 법인 쪽으로 떨어질 때(예전에 고른 줄이 다시 고른 줄이 된다) 사람이 고른 것으로 알고 접어 둔 묶음을 편다(v3.139 점검).
 *   위 줄을 그대로 넣는다(법인 · 묶는 꼴 같은 '위 줄이 달라지는 까닭' 이 아니라) — 법인 고르기 · 법인 목록을 못 읽음 말고도 위 줄은 달라진다:
 *   vCenter 를 못 읽게 되어 합쳐 있던 법인 줄이 '법인 › vCenter' 로 갈리거나, 다른 사람이 폴더를 옮긴 때. 까닭을 적으면 빠진 까닭에서 고른 줄이 트리에 보이지 않는다(v3.139 점검).
 */
export const pathKeyOf = ({ word = '', rowKey = '', above = [] }) => (word || !rowKey ? '' : [rowKey, ...above].join(PATH_SEP));
/**
 * 길 펴기의 판정 — 고른 줄까지의 길(그 줄이 든 묶음 · 그 위의 줄들)을 **한 번** 편다. 상태는 nav.path 하나다:
 *   '' = 사람이 방금 골랐다(navTo 가 비운다 — 아직 펴지 않았다) · PATH_HELD = 고른 뒤 그 줄이 나타나기 전에 사람이 그 묶음의 화살표를 눌렀다 ·
 *   그 밖 = [고른 줄, ...**고른 뒤 한 번이라도 그 줄의 위 줄이던 것**](PATH_SEP 로 이음 — 이미 펴 준 위 줄의 장부).
 * @param {{ path?:string, key?:string, rowKey?:string, above?:string[], opened?:Set<string> }} o  key = 지금의 길 열쇠(pathKeyOf — 새 장부의 첫 꼴 [고른 줄, ...지금의 위 줄] · '' = 판정하지 않는다: 찾는 중 · 대역 isStandIn)
 * @returns {null | { unfold:boolean, open:string[], show:boolean, next:string }} null = 할 일 없음 · unfold = 그 줄이 든 묶음을 편다 · open = 펼 위 줄 · show = 고른 줄이 보이게 맞춘다 · next = 적을 nav.path
 *   show 는 **사람이 고른 뒤 그 줄이 처음 나타난 때만**이다(늘 맞춘다). 같은 줄의 위 줄이 달라져 새 위 줄을 편 것이면 요청하지 않는다 — 그때는 사람이 그 줄을 보고 있었을 때만 맞춰야 하고,
 *   그것은 목록이 안다(TreeBody watchStep — 장부(next)가 바뀌는 것이 그 신호다). 여기서 늘 맞추면 딴 데를 보던 사람이 고른 줄로 끌려간다(5차 점검).
 *   묶음은 사람이 방금 고른 때만 편다(위 줄이 달라져 다시 판정하는 것이면 접어 둔 묶음은 그대로).
 *   ★ **위 줄 하나는 고른 뒤 한 번만 편다** — 장부에 있는 위 줄이 닫혀 있으면 사람이 접은 것이다. 같은 줄의 위 줄만 달라질 때(법인 목록을 못 읽음 · 법인 고르기 · 합친 줄이 갈림 · 폴더가 옮겨짐)
 *   새로 생긴 위 줄만 편다. 장부는 **바로 앞의 위 줄이 아니라 고른 뒤 본 위 줄 전부**다: 위 줄이 [vCenter, 법인] → [vCenter] → [vCenter, 법인] 으로 오가면(법인을 골랐다 '전체 법인' 으로 ·
 *   법인 목록을 한 번 못 읽음) 바로 앞만 기억하는 판은 접어 둔 법인 줄을 '새 위 줄' 로 알고 다시 폈다(v3.139 3차 · 4차 점검).
 */
export function pathPlan({ path = '', key = '', rowKey = '', above = [], opened = new Set() } = {}) {
  if (!key) return null;
  const row = !isHeadKey(rowKey); const [was, ...old] = path ? path.split(PATH_SEP) : ['']; const same = !!path && was === rowKey; const seen = same ? new Set(old) : null;
  const fresh = above.filter((id) => !seen?.has(id)); if (same && !fresh.length) return null;
  return { unfold: row && !path, open: fresh.filter((id) => !opened.has(id)), show: row && !same, next: same ? [path, ...fresh].join(PATH_SEP) : key };
}
/** 고른 것이 묶음 머리인가(pickKey 의 'h:…') — 머리는 펼 길이 없다. */
export const isHeadKey = (rowKey) => String(rowKey || '').startsWith('h:');
/**
 * 머리가 고른 줄 **대신** 보이는 중인가 — 고른 줄 · 서비스(sel · svc)가 있는데 지금 트리에 없다(ready 아님 = 자료를 받는 중 · 없어진 줄 · 그 법인에 없는 서비스).
 *   사람이 보려던 묶음(grp)과 지금 그리는 묶음(by)이 다를 때도 대역이다 — 서비스를 골랐는데 서비스 목록을 받지 못해 법인 쪽이 대신 보이는 동안(v3.139 3차 점검 — 거기서
 *   법인 쪽 열쇠를 적으면 목록이 돌아와도 고른 서비스가 든 묶음이 펴지지 않았다).
 *   이때는 길 열쇠를 적지 않는다: 설정에서 줄을 고르고 돌아오면 자료를 받기 전의 첫 그리기에서 머리가 대신 보이는데, 거기서 열쇠를 적으면 '사람이 방금 골랐다'(nav.path 가 빔)가 지워져 그 줄이 나타나도 묶음을 펴지 않는다.
 */
export const isStandIn = ({ rowKey = '', ready = false, by = 'corp', grp = by, sel = '', svc = '' }) => grp !== by || (isHeadKey(rowKey) && (!ready || !!(by === 'svc' ? svc : sel)));
const what = (view) => (view === 'bm' ? '물리 서버' : 'VM');
const color3 = (i) => VC_COLORS[i % VC_COLORS.length];
const cnt = (s, view, off) => countOf(statOf(s, { view, off }), view);
/** 읽지 못한 까닭이 여럿이면 하나로 — 모두 같으면 그것, 섞였으면 'mixed'. 첫 수집 전 · 수집 꺼짐을 '읽지 못함' 이라고 하지 않는다. */
const oneState = (list) => { const why = [...new Set(list)]; return why.length === 1 ? why[0] : 'mixed'; };
const stateText = (s) => STATE_TEXT[s] || '지금 값 없음';

// ───────── 때 ─────────
const p2 = (n) => String(n).padStart(2, '0');
/** 시각(epoch ms) → { days(며칠 전 — 달력 날짜로), day('오늘' · '어제' · 'N일 전'), hm, full }. 모르면 null. */
export function dayOf(ms, now = Date.now()) {
  const t = numOrNull(ms); if (t == null || t <= 0) return null; const d = new Date(t); const a = new Date(now); if (!Number.isFinite(d.getTime())) return null;
  const at = (x) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()); const days = Math.max(0, Math.round((at(a) - at(d)) / 86400000)); const hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  return { days, day: days === 0 ? '오늘' : days === 1 ? '어제' : `${int(days)}일 전`, hm, full: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${hm}` };
}
/** '최근 백업' 칸 — 오늘 · 어제는 시각까지, 그보다 오래됐으면 며칠 전(노란 글). 0 = 두 솔루션 모두에서 백업이 없다고 확인됨. undefined · null = 시각을 모름 → null(부르는 쪽이 분류 글을 적는다). */
export function backupWhen(at, now) {
  if (at === 0) return { text: '없음', old: true, title: '백업된 적이 없습니다' }; const d = dayOf(at, now); if (!d) return null;
  return { text: d.days <= 1 ? `${d.day} ${d.hm}` : d.day, old: d.days > 1, title: d.full };
}
export const lastText = (ms, now) => { const d = dayOf(ms, now); return d ? `마지막으로 읽은 때 ${d.day} ${d.hm}` : '마지막으로 읽은 때를 알 수 없습니다'; };

// ───────── VM 백업 ─────────
export const BM_BACKUP_NOTE = '물리 서버의 백업 여부는 아직 알 수 없어 세지 않습니다';
/**
 * 합계 한 벌의 k · ko([백업됨, Veeam, Bareos, 둘 다, 모름, 이어지지 않음, 세지 않은 것(템플릿 · vCLS), Hyper-V VM(대조하지 않음)] — VM 수) → 요약의 'VM 백업' 칸과 표의 칸이 함께 쓰는 값. all = 지금 보기의 VM 수.
 *   분모 vm = all − 세지 않은 것(Backup › Summary 와 같은 기준) · 안 됨 = vm − 백업됨 − 모름 − 이어지지 않음: 모르는 것을 '안 됨' 으로 세지 않는다. 하나도 판정하지 못했으면 ok = null('—' + why).
 */
export function backupOf(s, off, all) {
  const k = s?.k; if (!Array.isArray(k)) return { ok: null, why: '백업 자료를 받지 못했습니다' };
  const o = !off && Array.isArray(s.ko) ? s.ko : []; const [ok, veeam, bareos, both, unk, none, sys, hv] = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => Math.max(0, (numOrNull(k[i]) ?? 0) - (numOrNull(o[i]) ?? 0)));
  if (!(all > 0)) return { ok: null, why: 'VM 이 없습니다' }; const vm = all - sys - hv;   // k[7] = Hyper-V VM(백업을 대조하지 않는다 — 분모에서 뺀다)
  if (!(vm > 0)) return { ok: null, why: hv ? 'Hyper-V VM 의 백업은 대조하지 않습니다 — 백업을 셀 VM 이 없습니다' : '템플릿 · vCLS 뿐이라 백업을 셀 VM 이 없습니다' };
  if (none >= vm) return { ok: null, why: '이 vCenter 는 백업 솔루션(Veeam · Bareos)과 이어지지 않아 백업 여부를 알 수 없습니다' };
  const no = Math.max(0, vm - ok - unk - none); if (!ok && !no) return { ok: null, why: '백업 결과를 읽지 못해 백업 여부를 알 수 없습니다' };
  const title = [both ? `두 솔루션 모두 ${int(both)}` : '', unk ? `백업되는지 모르는 VM ${int(unk)}대 — ‘안 됨’ 에 넣지 않았습니다` : '', none ? `백업 솔루션과 이어지지 않은 VM ${int(none)}대 — ‘안 됨’ 에 넣지 않았습니다` : '', sys ? `템플릿 · vCLS ${int(sys)}대는 백업 대상이 아니라 세지 않았습니다` : '', hv ? `Hyper-V VM ${int(hv)}대는 백업을 대조하지 않아 세지 않았습니다` : '', BM_BACKUP_NOTE].filter(Boolean).join('\n');
  return { ok, veeam, bareos, both, unk, none, sys, hv, no, vm, title };
}

// ───────── 요약 칸 ─────────
/**
 * 요약 칸(마지막 'VM 백업' 은 backupOf) — [{ k, label, v, unit?, note?, part?(합에서 빠진 것이 있음), title? }]. bad = 읽지 못한 대상: 모두 '—'(단위도 곁글도 없이).
 *   보기가 'VM 만' 이면 물리 서버 칸이, '물리 서버만' 이면 VM 의 칸들이 없다. where = 물리 서버가 어느 폴더에 있는가(장비를 받은 뒤에만).
 */
export function tilesOf({ s, view = 'all', off = true, bad = false, narrow = false, where = null }) {
  const st = statOf(s, { view, off }); const vmOn = view !== 'bm'; const out = []; const no = { v: '—' };
  const put = (k, label, o) => out.push({ k, label, ...(bad ? no : o) });
  const val = (n, u, parts) => (n == null ? { ...no, title: '값을 읽지 못했습니다' } : { v: parts[0], ...(parts[1] ? { unit: parts[1] } : {}), ...(u > 0 ? { part: true, title: partTitle(u) } : {}) });
  const down = numOrNull(Array.isArray(s?.o) ? s.o[0] : 0) ?? 0;
  if (vmOn) put('vm', 'VM', { v: int(st.vm), ...(off && down > 0 && !narrow ? { note: `꺼짐 ${int(down)}` } : {}), title: `켜짐 ${int(st.on)}${off && down > 0 ? ` · 꺼짐 ${int(down)}` : ''}` });
  if (view !== 'vm') { const w = st.bm > 0 ? whereText(where) : ''; put('bm', '물리 서버', { v: int(st.bm), ...(w ? { title: w } : {}) }); }
  if (!vmOn) return out;
  put('vcpu', 'vCPU', val(st.vcpu, st.vcpuU, [int(st.vcpu)]));
  put('mem', '메모리', val(st.mem, st.memU, memParts(st.mem) || []));
  const disk = val(st.disk, st.diskU, gbParts(st.disk) || []); const used = st.used == null ? '' : `VM 디스크 할당 합계 — 사용 ${partsText(gbParts(st.used))}`;
  put('disk', '디스크', used ? { ...disk, title: [disk.title, used].filter(Boolean).join('\n') } : disk);
  put('hosts', narrow ? '호스트' : '올라간 호스트', { v: int(st.hosts), ...(narrow ? {} : { unit: '대' }), title: 'VM 이 올라간 ESXi' });
  return out;
}

/** 묶음이 비었을 때의 글 — 왼쪽 머리 아래 · 오른쪽 표의 빈 자리가 같이 쓴다. */
export const GROUP_EMPTY = Object.freeze({ svc: '이름이 같은 폴더를 모을 서비스가 없습니다', corp: '아직 가져온 폴더가 없습니다' });
/** 첫 수집 전 — 서버 응답의 initial 이고 vCenter 목록이 아직 없다. 그때의 0 은 읽은 값이 아니다 — 왼쪽 둘째 머리(groupHeads) · 오른쪽 칸(targetOf) · 위 머리글(totalsOf)이 이 판정 하나와 이 글 하나를 읽는다. */
export const firstWait = (lay, initial) => initial === true && !lay.vcs.length;
export const WAIT_EMPTY = `vCenter 를 알 수 없습니다 — ${STATE_TEXT.pending}`;
/** '몇 곳' — 첫 수집 전이면 '—'. 이 화면의 법인 · vCenter 수 글(왼쪽 머리 · 제목 옆글 · 위 머리글)은 모두 이것으로 적는다: 갈래마다 따로 적으면 한 갈래가 '0곳' 으로 남는다(3차 점검 — 전체 서비스의 '법인 0곳'). */
const nPlaces = (wait, n) => (wait ? '—' : `${int(n)}곳`);
// ───────── 서비스별 보기 ─────────
/**
 * 서버의 svcs + 지금 고른 법인 → 서비스 목록. 한 법인을 고르면 그 법인의 줄(corps[])만 쓰고, 전체면 서비스의 합계(s)를 쓴다 — 어느 쪽도 더하지 않는다.
 *   rows: [{ id, n, s, lines: 서비스 안의 줄들(법인 · by 가 'vc' 면 vCenter), places('법인 미지정' 을 뺀 줄 수), none(미지정에도 있는가), color, off(그 폴더가 든 vCenter 를 하나도 못 읽은 까닭), lost(전부 · 일부 읽지 못함) }]
 *   · word: 줄을 부르는 말 · rest: 어느 서비스에도 들지 않은 몫 · unknown: 서비스가 하나도 없는데 그 수를 알 수 없는 까닭('' = 안다 — 정말 0개) · empty: 서비스가 없을 때 적는 글. 순서는 지금 보기의 수(왼쪽 줄에 적는 수)가 많은 순, 색은 보기를 바꿔도 그대로(늘 VM 순위 — README 399줄의 법인 색과 같은 규칙).
 */
export function svcView(data, lay, { view = 'all', off = true } = {}) {
  const raw = data?.svcs; const by = raw?.by === 'vc' ? 'vc' : 'corp'; const cur = by === 'corp' ? lay?.cur || null : null; const word = by === 'vc' ? 'vCenter' : '법인';
  const none = new Set((lay?.groups || []).filter((g) => g.none).map((g) => g.id)); const vmOf = (x) => numOrNull(x.s?.v?.[0]) ?? 0;
  const line = (c) => { const st = c.st || 'unread'; return { ...c, off: c.bad ? st : '', lost: c.bad ? stateText(st) : c.part ? `일부 ${stateText(st)}` : '', none: by === 'corp' && none.has(c.id) }; };
  const byNow = (list) => list.map((x, i) => [x, i]).sort((a, b) => (a[0].none ? 1 : 0) - (b[0].none ? 1 : 0) || (a[0].off ? 1 : 0) - (b[0].off ? 1 : 0) || cnt(b[0].s, view, off) - cnt(a[0].s, view, off) || a[1] - b[1]).map((x) => x[0]);
  // 색 = VM 이 많은 순위대로 세 색을 돌려 쓴다 · '법인 미지정' 은 늘 맨 끝 · 회색
  const lines = (list) => { let i = 0; return byNow(list.map(line).map((c, at) => [c, at]).sort((a, b) => a[0].none - b[0].none || vmOf(b[0]) - vmOf(a[0]) || a[1] - b[1]).map(([c]) => ({ ...c, color: c.none ? CORP_GRAY : color3(i++) }))); };
  const list = Array.isArray(raw?.list) ? raw.list : []; let rows = list.map((x) => { const ls = (x.corps || []).filter((c) => !cur || c.id === cur.id); return ls.length ? { id: x.id, n: x.n, s: cur ? ls[0].s : x.s, lines: lines(ls) } : null; }).filter(Boolean);
  if (cur) rows = rows.map((r, i) => [r, i]).sort((a, b) => vmOf(b[0]) - vmOf(a[0]) || a[1] - b[1]).map((x) => x[0]);
  rows = byNow(rows.map((r, i) => { const all = r.lines.every((l) => l.off); const real = r.lines.filter((l) => !l.none).length; return { ...r, color: color3(i), places: real, unset: real < r.lines.length, off: all ? oneState(r.lines.map((l) => l.off)) : '', lost: all ? stateText(oneState(r.lines.map((l) => l.off))) : cur ? r.lines[0].lost : lostLines(r.lines, word), short: all ? '' : partText(r.lines) }; }));
  // 서비스는 vCenter 의 1단계 폴더에서 나온다 — 하나도 없는데 첫 수집 전이거나 값을 받지 못한 vCenter 가 있으면 '없다' 가 아니라 '모른다'(왼쪽 머리 · 오른쪽 제목 · 탭 · 빈 글이 모두 이 값을 읽는다)
  const lost = rows.length ? [] : (lay?.vcs || []).filter((v) => v.state !== 'ok').map((v) => v.state);
  const unknown = rows.length ? '' : data?.initial ? STATE_TEXT.pending : lost.length ? `vCenter ${stateText(oneState(lost))}` : '';
  return { by, word, cur, rows, rest: cur ? raw?.restBy?.[cur.id] || null : raw?.rest || null, ready: Array.isArray(raw?.list), unknown, empty: unknown ? `서비스를 알 수 없습니다 — ${unknown}` : GROUP_EMPTY.svc };
}
/** 왼쪽 줄의 짧은 글 — 일부라도 읽지 못했으면 '일부 읽지 못함'(왜인지는 그 까닭의 말로). */
const partText = (lines) => { const why = lines.filter((l) => l.off || l.part).map((l) => l.st || 'unread'); return why.length ? `일부 ${stateText(oneState(why))}` : ''; };
/** 한 서비스의 줄 가운데 전부 · 일부를 읽지 못한 것 — '법인 1곳 읽지 못함 · 법인 2곳 일부 읽지 못함'. 없으면 ''. */
function lostLines(lines, word) {
  const say = (list, pre) => (list.length ? `${word} ${int(list.length)}곳 ${pre}${stateText(oneState(list.map((l) => l.st || 'unread')))}` : '');
  return [say(lines.filter((l) => l.off), ''), say(lines.filter((l) => !l.off && l.part), '일부 ')].filter(Boolean).join(' · ');
}
/** 서비스가 있는 곳의 수 — '법인 10곳' · '법인 10곳 · 법인 미지정' · '법인 미지정'. 미지정은 법인이 아니므로 세지 않고 따로 적는다(전체 법인의 수 · 탭의 수와 같은 규칙). */
export const placesText = (r, word) => [r.places ? `${word} ${int(r.places)}곳` : '', r.unset ? '법인 미지정' : ''].filter(Boolean).join(' · ');
/** '있는 곳' — 'vcenter › 폴더'. 여러 곳이면 첫 곳 + '외 N곳'(전부는 마우스 글에). */
export function placeOf(at, data, tree) {
  const name = new Map((data?.vcs || []).map((v) => [v.vc, v.name])); const all = (at || []).map(([vc, k]) => [name.get(vc) || vc, tree?.nodes.get(idOf(vc, k))?.n].filter(Boolean).join(' › '));
  return { text: all.length ? `${all[0]}${all.length > 1 ? ` 외 ${int(all.length - 1)}곳` : ''}` : '—', title: all.join('\n') };
}

// ───────── 오른쪽 칸의 대상 ─────────
const MODE_NOTE = { path: ['VM 이 든 폴더만', '이 vCenter 의 폴더 목록을 아직 받지 못해 VM 이 들어 있는 폴더만 보입니다(빈 폴더는 나오지 않습니다).'], none: ['폴더 정보 없음', '이 vCenter 의 폴더 정보를 받지 못했습니다 — VM 은 모두 맨 위에 있습니다.'] };
/** vCenter 줄에 붙던 곁글(폴더 목록을 못 받음 · 상한 · 뺀 폴더) — 왼쪽 줄은 이름과 수뿐이라(결정 63) 줄의 마우스 글과 오른쪽 제목 옆에 적는다. → [{ t, title }] */
export function vcNotes(v, view = 'all') {
  if (!v || v.state !== 'ok') return []; const out = []; const m = v.over ? ['폴더가 많아 일부만', '폴더가 상한을 넘어 일부만 보입니다.'] : MODE_NOTE[v.mode]; if (m) out.push({ t: m[0], title: m[1] });
  const [f, vm, bm] = v.hid || []; if (f > 0) { const t = `뺀 폴더 ${int(f)} · ${view === 'bm' ? `물리 서버 ${int(bm)}` : `VM ${int(vm)}`}`; out.push({ t, title: bm > 0 && view === 'all' ? `${t} · 물리 서버 ${int(bm)}` : t }); }
  return out;
}
/** 왼쪽 줄의 마우스 글 — 전체 이름 + 곁글. */
export const rowTitle = (n, view) => [n.vcn ? `${n.n} · ${n.vcn}` : n.dc ? `${n.n} · ${n.dc}` : n.n, n.corp?.lost, ...vcNotes(n.root, view).map((x) => x.title)].filter(Boolean).join('\n');

const kidOf = (tree, id, view, off) => {
  const n = tree.nodes.get(id); const corp = n.corp && !n.root; const kids = tree.kids.get(id) || [];
  const sub = corp ? `vCenter ${int(n.corp.n)}곳` : n.root ? (kids.length ? `폴더 ${int(kids.length)}개` : '') : '';
  return { id, n: n.n, sub: n.vcn && n.corp ? `vCenter ${int(n.corp.n)}곳` : sub, s: n.s, off: n.off, color: n.color, none: !!n.corp?.none, lost: n.corp ? n.corp.short : n.root && n.off ? STATE_TEXT[n.off] || '읽지 못함' : '', count: n.root && !n.corp ? sumOf(n.root, view, off) : cnt(n.s, view, off), go: { sel: id } };
};
/** 바로 아래 줄들 — 많은 순('법인 미지정' 은 맨 끝). 법인은 제 색을, 나머지는 순서대로 세 색을 쓴다. */
const kidsOf = (tree, ids, view, off) => {
  const list = ids.map((id, i) => [kidOf(tree, id, view, off), i]).sort((a, b) => a[0].none - b[0].none || (a[0].off ? 1 : 0) - (b[0].off ? 1 : 0) || b[0].count - a[0].count || a[1] - b[1]).map((x) => x[0]);
  return list.map((k, i) => (tree.grouped && tree.nodes.get(k.id).corp ? k : { ...k, color: color3(i) }));
};
const offOf = (vcs) => { const bad = vcs.filter((v) => v.state !== 'ok'); return !vcs.length || bad.length < vcs.length ? '' : oneState(bad.map((v) => v.state)); };

/**
 * 지금 오른쪽에 그릴 대상. by = 고른 것이 있는 묶음('svc' 서비스별 · 'corp' 법인별 — 한 트리의 어느 쪽인가) · sel = 고른 줄의 id · svc = 고른 서비스의 id · svcs = svcView().
 *   고른 것이 없으면 전체(kind 'all' · 'svcAll' — 장비 요청 없음) 또는 고른 법인('corp' — 그 법인의 vCenter 표가 먼저).
 */
export function targetOf({ data, lay, tree, by = 'corp', sel = '', svcs = null, svc = '', view = 'all', off = true }) {
  const vcs = lay.vcs; const ex = excludedText(vcs); const real = lay.groups.filter((g) => !g.none).length; const kids = (ids) => kidsOf(tree, ids, view, off); const box = lay.cur || lay.only;
  // 첫 수집 전(서버 응답의 initial) — vCenter 목록이 아직 없다. 읽어서 0 이 아니다: 왼쪽 머리(groupHeads)와 같이 수는 '—', 합계는 '아직 수집한 값이 없음'(pending)으로 둔다
  const wait = firstWait(lay, data?.initial); const all = wait ? 'pending' : offOf(vcs); const vcN = nPlaces(wait, vcs.length); const corpN = nPlaces(wait, real);
  if (by === 'svc' && svcs) {
    const x = svcs.rows.find((r) => r.id === svc); const at = svcs.word;
    // 폴더가 여러 곳인 법인은 첫 폴더로 데려가지 않는다(나머지가 말없이 빠진다) — 막대 조각과 같이 그 법인의 이 서비스로
    const toCorp = (l) => svcs.by === 'corp' && !svcs.cur && { corp: l.id };
    const many = (l) => (l.at?.length > 1 ? `폴더가 ${int(l.at.length)}곳입니다 — ${toCorp(l) ? `그 ${at}의 이 서비스로 갑니다` : '첫 폴더로 갑니다'}` : '');
    const lineKid = (l) => ({ id: l.id, n: l.label, tip: many(l), s: l.s, off: l.off, color: l.color, none: l.none, lost: l.lost, at: l.at, count: cnt(l.s, view, off), go: (l.at?.length > 1 && toCorp(l)) || { place: l.at?.[0] }, bar: toCorp(l) || { place: l.at?.[0] } });
    const crumbIcon = 'layers';
    if (x) {
      const n = x.lines.reduce((a, l) => a + (l.at?.length || 0), 0);
      return { key: `svc:${x.id}|${svcs.cur?.id || ''}`, kind: 'svc', icon: 'layers', crumbIcon, name: x.n, crumbs: [{ t: '전체 서비스', go: { svc: '' } }, { t: x.n }], s: x.s, off: x.off, bads: [], range: { svc: x.id, corp: svcs.cur?.id },
        side: `${svcs.cur ? svcs.cur.label : placesText(x, at)}에 있습니다 · 이름이 같은 폴더 ${int(n)}개를 모았습니다`, warn: x.lost && !x.off ? `${x.lost} — 합계에서 빠졌습니다` : '', where: placesText(x, at), kids: x.lines.map(lineKid), word: at, of: '서비스' };
    }
    return { key: `svcs|${svcs.cur?.id || ''}`, kind: 'svcAll', icon: 'layers', crumbIcon, name: '전체 서비스', crumbs: [], s: lay.total, off: all, bads: [], range: null, rest: svcs.rest, sub: svcs.cur ? '' : at,
      side: `서비스 ${svcs.unknown ? '—' : `${int(svcs.rows.length)}개`} · ${svcs.cur ? svcs.cur.label : svcs.by === 'corp' ? `법인 ${corpN}` : `vCenter ${vcN}`}`, warn: ex ? `${ex} — 합계에서 빠졌습니다` : '',
      kids: svcs.rows.map((r) => ({ id: r.id, n: r.n, s: r.s, off: r.off, color: r.color, lost: r.lost, short: r.short, corps: r.places, where: placesText(r, at), count: cnt(r.s, view, off), go: { svc: r.id } })), word: '서비스', of: '', unknown: !!svcs.unknown, empty: svcs.empty };
  }
  const corpT = (g, ids, crumbs) => ({ key: `c:${g.id}`, kind: 'corp', icon: 'corp', crumbIcon: 'corp', name: g.label, crumbs, s: g.s, off: g.off, bads: g.list.filter((v) => v.state !== 'ok'), range: { corp: g.id }, side: `vCenter ${int(g.n)}곳`, warn: g.off ? '' : g.lost, kids: kids(ids), word: 'vCenter', of: '법인' });
  const node = tree.nodes.get(sel);
  if (!node) {
    if (box) return corpT(box, tree.roots, [{ t: box.label }]);
    const grouped = !!lay.tree;
    return { key: 'all', kind: 'all', icon: '', name: grouped ? '전체 법인' : '전체 vCenter', crumbs: [], s: lay.total, off: all, bads: [], range: null, side: `${grouped ? `법인 ${corpN} · ` : ''}vCenter ${vcN}`, warn: ex ? `${ex} — 합계에서 빠졌습니다` : '', kids: kids(tree.roots), word: grouped ? '법인' : 'vCenter', of: '',
      unknown: wait, empty: wait ? WAIT_EMPTY : '' };
  }
  const path = [sel, ...ancestorsOf(tree, sel)].reverse().flatMap((id) => { const n = tree.nodes.get(id); return n.vcn && n.corp ? [{ t: n.n, go: { sel: id } }, { t: n.vcn, go: { sel: id } }] : [{ t: n.n, go: { sel: id } }]; });
  const merged = !!(node.corp && node.root); if (merged) path.pop();   // 합친 줄을 고르면 법인 이름까지만 — vCenter 이름은 제목 옆에 적는다
  const crumbs = [...(box ? [{ t: box.label, go: { sel: '' } }] : []), ...path].map((c, i, a) => (i === a.length - 1 ? { t: c.t } : c)); const ids = tree.kids.get(sel) || [];
  if (node.corp && !node.root) return corpT(node.corp, ids, crumbs);
  const deep = descendants(tree, sel); const side = [merged ? node.vcn : '', ids.length ? `하위 폴더 ${int(ids.length)}개 포함` : ''].filter(Boolean).join(' · ');
  return { key: `n:${sel}`, kind: node.root ? 'vc' : 'folder', icon: merged ? 'corp' : node.root ? 'net' : 'folderL', crumbIcon: tree.grouped || box ? 'corp' : 'net', name: node.n, crumbs, s: node.s, off: node.off, bads: node.off ? lay.vcs.filter((v) => v.vc === node.vc) : [], range: merged ? { corp: node.corp.id } : { vc: node.vc, k: node.k },
    side, ...(deep > ids.length ? { sideTitle: `그 아래까지 모두 ${int(deep)}개` } : {}), notes: vcNotes(node.root, view), warn: '', kids: kids(ids), vcn: node.vcn, word: '하위 폴더', of: node.root && !merged ? 'vCenter ' : merged ? '법인' : '서비스', vc: node.vc };
}
/**
 * 왼쪽 트리에서 고른 줄의 열쇠 — 오른쪽의 대상(targetOf)과 같은 규칙이다: 고른 서비스 · 줄이 지금 없으면 그 묶음의 머리(전체 보기)를 고른 것이다.
 *   'h:svc' · 'h:corp' 머리 · 's:<서비스 id>' · 'n:<줄 id>' — TreeBody.jsx navItems 의 key 와 같은 꼴.
 */
export const pickKey = ({ tree, by = 'corp', sel = '', svcs = null, svc = '' }) => (by === 'svc' && svcs ? (svcs.rows.some((r) => r.id === svc) ? `s:${svc}` : 'h:svc') : tree?.nodes.has(sel) ? `n:${sel}` : 'h:corp');
/**
 * 묶음 머리 — [{ id, icon, name, side(오른쪽 옅은 글), title, empty(묶음이 비었을 때 머리 아래에 적는 글) }]. 위에서부터 서비스별 · 법인별.
 *   법인 묶음이 없는 포탈(법인을 정하지 않았거나 · 법인 목록을 읽지 못했거나 · 법인이 하나뿐)은 둘째 머리가 'vCenter별' 이다 — 맨 위 줄이 vCenter 다(시안 결정 8). 법인을 골라 한 법인만 볼 때는 오른쪽에 그 법인의 이름.
 *   서비스 목록을 받지 못했으면 서비스별 머리는 없다(본 화면이 그 사실을 따로 알린다). 서비스 수를 알 수 없으면(svcView 의 unknown — 시안 상태 ⑪) 0개가 아니라 '—' 와 그 까닭.
 *   initial = 첫 수집 전(서버 응답의 initial) — 그때의 0곳은 읽은 값이 아니다('—').
 */
export function groupHeads(lay, svcs, { initial = false } = {}) {
  const box = lay.cur; const real = lay.groups.filter((g) => !g.none).length; const n = lay.tree ? real : lay.vcs.length; const wait = firstWait(lay, initial); const side = nPlaces(wait, n); const empty = wait ? WAIT_EMPTY : GROUP_EMPTY.corp;   // 첫 수집 전에는 ‘가져온 폴더가 없다’ 고 하지 않는다 — 오른쪽 칸과 같은 글
  const corp = box || lay.tree ? { id: 'corp', icon: 'corp', name: '법인별', side: box ? box.label : side, title: box ? `${box.label}의 vCenter · 폴더` : '법인 › vCenter › 폴더', empty }
    : { id: 'corp', icon: 'net', name: 'vCenter별', side, title: 'vCenter › 폴더', empty };
  if (!svcs?.ready) return [corp];
  return [{ id: 'svc', icon: 'layers', name: '서비스별', side: svcs.unknown ? '—' : `${int(svcs.rows.length)}개`, title: svcs.unknown ? svcs.empty : '이름이 같은 폴더를 모은 서비스', empty: svcs.empty }, corp];
}
/** 좁은 화면의 경로 단추(시안 SplitNarrow · SplitSvcNarrow) — { icon, pre(옅은 글 — 바로 위까지만), name(굵게), side(옅은 글) }. */
export function pickText(t) {
  const up = t.crumbs.slice(0, -1); const pre = up.length ? `${up.length > 1 ? '… › ' : ''}${up[up.length - 1].t} › ` : ''; const side = t.kind === 'svc' ? t.where : t.kind === 'folder' || t.kind === 'vc' ? (t.icon === 'corp' ? t.vcn : '') : t.side;
  return { icon: t.icon || t.crumbIcon || 'corp', pre, name: t.name, side: side ? ` · ${side}` : '' };
}
/** 위 줄의 합계 글(제목 옆) — [[수, 이름]…]. 읽은 곳이 하나도 없으면 '—'. */
export function totalsOf(lay, { view, off, initial = false }) {
  const none = !lay.vcs.some((v) => v.state === 'ok'); const st = statOf(lay.total, { view, off }); const n = (v) => (none ? '—' : int(v)); const box = lay.cur || lay.only;
  return { name: box ? box.label : '전체', nums: [...(view === 'bm' ? [] : [[n(st.vm), 'VM']]), ...(view === 'vm' ? [] : [[n(st.bm), '물리 서버']])], vcs: `vCenter ${nPlaces(firstWait(lay, initial), lay.vcs.length)}` };
}

// ───────── 비중 막대 ─────────
/** 글을 적는 최소 비중(%) · 막대에 따로 그리는 조각 수(시안 SplitAll — 많은 열둘 + '나머지' 한 조각) · 이름표 수. */
const SEG_TEXT = 7; const SEG_MAX = 12; const LEGEND = 5;
export function barLabel(t, view) {
  const w = what(view); const to = t.kind === 'svc' ? `그 ${t.word === 'vCenter' ? 'vCenter ' : t.word}의 이 ${t.kids?.some((k) => k.bar?.corp) ? '서비스' : '폴더'}로` : { 법인: '그 법인으로', vCenter: '그 vCenter 로', '하위 폴더': '그 폴더로', 서비스: '그 서비스로' }[t.word];
  return `${t.word}별 ${w} — 조각을 누르면 ${to} 갑니다`;
}
/**
 * 고른 줄의 **바로 아래**를 한 줄 막대로 — 많은 순. 비중의 바탕은 고른 줄의 수(total). 바로 아래 줄에 들지 않은 몫(폴더에 바로 든 VM 등)은 회색 조각으로 끝에 둔다 — 빼면 폭과 % 가 어긋난다.
 *   하위가 없거나 수가 모두 0 이면 null(막대 줄이 없다).
 */
export function segsOf(t, { view, off }) {
  if (t.off) return null; const total = cnt(t.s, view, off); const list = t.kids.filter((k) => k.count > 0); if (!list.length || !(total > 0)) return null;
  const seg = (k, n, extra) => { const p = Math.min(100, (n / total) * 100); const text = shareOf(n, total).text; return { id: k.id, name: k.n, n, p, text: p >= SEG_TEXT ? text : '', color: k.color, title: `${k.n} — ${what(view)} ${int(n)}대(${text})`, go: k.bar || k.go || null, ...extra }; };
  const head = list.length > SEG_MAX + 1 ? list.slice(0, SEG_MAX) : list; const tail = list.slice(head.length); const segs = head.map((k) => seg(k, k.count));
  if (tail.length) segs.push(seg({ id: '*more', n: '나머지', color: color3(SEG_MAX) }, tail.reduce((a, k) => a + k.count, 0), { rest: true }));
  const left = t.rest ? cnt(t.rest, view, off) : total - list.reduce((a, k) => a + k.count, 0);
  if (left > 0) segs.push(seg({ id: '*rest', n: t.kind === 'folder' ? '이 폴더에 바로 든 것' : '폴더 밖(맨 위)', color: CORP_GRAY }, left, { rest: true }));
  const legend = segs.slice(0, LEGEND); return { total, segs, legend, more: list.length - Math.min(LEGEND, head.length) };
}

// ───────── 탭 ─────────
/** 탭 — [{ k, label, n(글 · 없으면 '') }]. n: dev = 장비 수 · st/net = 이어진 장비 수(null = 모름 → '—'). 하위가 없는 폴더에는 '하위 폴더' 탭이 없다. */
export function tabsOf(t, { dev = null, st = null, net = null } = {}) {
  const num = (v) => (v == null ? '—' : int(v)); const kids = t.kids.filter((k) => !k.none).length || t.kids.length; const sub = { k: 'sub', label: t.word, n: t.unknown ? '—' : int(kids) };
  if (!t.range) return [sub]; const rest = [{ k: 'all', label: '통합', n: '' }, { k: 'dev', label: '서버', n: num(t.off ? null : dev) }, { k: 'st', label: '스토리지', n: num(t.off ? null : st) }, { k: 'net', label: '네트워크', n: num(t.off ? null : net) }];
  return t.kind === 'svc' ? [sub, ...rest] : t.kids.length ? [...rest, sub] : rest;
}
/** 처음 보이는 탭 — 전체 · 서비스 · 법인은 바로 아래 줄들, 폴더 · vCenter 는 서버. 읽지 못한 것은 서버(까닭 글). */
export const firstTab = (t) => (!t.range || t.kind === 'svc' || (t.kind === 'corp' && !t.off) ? 'sub' : 'dev');
/** 사람이 고른 탭을 이어 쓴다 — '하위' 탭만은 대상의 종류가 바뀌면 처음 탭으로(서비스의 '법인' 과 폴더의 '하위 폴더' 는 다른 것이다). picked = { tab, kind } | null. */
export function tabOf(t, tabs, picked) {
  const same = picked && (picked.tab !== 'sub' || picked.kind === t.word); const k = same ? picked.tab : firstTab(t);
  return tabs.some((x) => x.k === k) ? k : tabs.some((x) => x.k === firstTab(t)) ? firstTab(t) : tabs[0].k;
}
/** 탭 줄 오른쪽의 안내 글. extraN = 지금 켜 둔 추가 자료 수 · cut = 표에 보이는 장비 수(상한에 걸렸을 때만). */
export function noteOf(t, tab, { extraN = 0, cut = 0, view = 'all' } = {}) {
  const x = extraN ? `추가 자료 ${int(extraN)}가지 켬 · 옆으로 밀어 봅니다` : '';
  if (tab === 'all') return '서버 · 스토리지 · 네트워크를 한 화면에';
  if (tab === 'st') return hostNote(t);
  if (tab === 'net') return '확정 · 후보 · 직접 넣음을 나눠 보입니다 · 제목을 누르면 정렬';
  if (tab === 'dev') return t.off ? '' : [cut ? `앞의 ${int(cut)}대만 보입니다` : '', x || `${view === 'all' ? '물리 서버 먼저 · ' : ''}제목을 누르면 정렬`].filter(Boolean).join(' · ');
  if (x) return x;
  if (t.kind === 'all') return `장비 표는 ${t.word === '법인' ? '법인이나' : 'vCenter 나'} 폴더를 고르면 나옵니다`;
  const to = t.kind === 'svc' ? `그 ${t.word === 'vCenter' ? 'vCenter ' : t.word}의 이 폴더` : t.word === '서비스' ? '그 서비스' : t.word === 'vCenter' ? '그 vCenter ' : '그 폴더';
  return `줄을 누르면 ${to}로 갑니다 · 제목을 누르면 정렬`;
}
/** '이 서비스의 VM 이 …' — 폴더 · 서비스는 시안의 글 그대로, 법인 · vCenter 를 골랐을 때는 그 말로. */
export const ofText = (t) => `이 ${t.of || '서비스'}`;
export const hostNote = (t) => `호스트 단위로 이어집니다 — ${ofText(t)}만 쓰는 용량은 나누지 못합니다`;

// ───────── 읽지 못함 ─────────
const BAD_HEAD = { unread: '을 읽지 못했습니다.', pending: '은 아직 수집한 값이 없습니다.', disabled: '은 수집이 꺼져 있습니다.', nofold: '의 폴더를 읽지 못했습니다.', mixed: ' 모두 지금 값이 없습니다.' };
const BAD_ALL = { unread: '를 모두 읽지 못했습니다.', pending: '는 모두 아직 수집한 값이 없습니다.', disabled: '는 모두 수집이 꺼져 있습니다.', nofold: '의 폴더를 모두 읽지 못했습니다.', mixed: '모두 지금 값이 없습니다.' };
const BAD_ONE = { unread: '이 vCenter 를 읽지 못했습니다.', pending: '이 vCenter 는 아직 수집한 값이 없습니다.', disabled: '이 vCenter 는 수집이 꺼져 있습니다.', nofold: '이 vCenter 의 폴더를 읽지 못했습니다.' };
const BAD_EMPTY = { unread: '읽지 못해 보여 줄 장비가 없습니다', pending: '아직 수집한 값이 없어 보여 줄 장비가 없습니다', disabled: '수집이 꺼져 있어 보여 줄 장비가 없습니다', nofold: '폴더를 읽지 못해 보여 줄 장비가 없습니다', mixed: '지금 값이 없어 보여 줄 장비가 없습니다' };
/** 읽지 못한 것을 골랐을 때의 노란 상자 — { head(굵게), text, lines: ['vcenter · 마지막으로 읽은 때 …'] } | null. */
export function badBox(t, now) {
  if (!t.off) return null; const bads = t.bads; const head = t.kind === 'corp' ? `이 법인의 vCenter ${int(bads.length)}곳${BAD_HEAD[t.off] || BAD_HEAD.unread}` : t.kind === 'svc' || t.kind === 'svcAll' || t.kind === 'all' ? `이 자원이 든 vCenter ${BAD_ALL[t.off] || BAD_ALL.unread}` : BAD_ONE[t.off] || BAD_ONE.unread;
  return { head, text: `합계와 장비를 알 수 없어 ‘—’ 로 둡니다. ${t.kind === 'all' || t.kind === 'svcAll' ? '' : '전체 합계에서도 빠져 있습니다.'}`.trim(), lines: bads.map((v) => `${v.name} · ${lastText(v.last, now)}`) };
}
export const badEmpty = (t) => BAD_EMPTY[t.off] || BAD_EMPTY.unread;

// ───────── 찾는 중의 왼쪽 칸 ─────────
/**
 * 찾은 것 — 서비스(이름이 맞는 서비스 — 서비스별 묶음에서) · 폴더(이름이 맞는 vCenter · 폴더 — 트리에서) · 장비(서버가 찾은 것 · 이름 순 앞의 일부) 순.
 *   줄: { h: 묶음 제목 } | { svc, icon, n, path, ct, part? } | { id, icon, n, path, ct?, dev? } | { more: '… 외 N대' }. n = 찾은 것 전체 수(장비는 서버가 센 수 — 아직이면 null).
 *   서비스는 서비스별 묶음에 보이는 것 그대로 찾는다(svcs = svcView() — 목록을 받지 못했으면 찾지 않는다). 수 · 못 읽음 표시도 그 줄과 같다.
 */
export function foundItems(tree, word, res, { view = 'all', off = true, prefix = '', svcs = null } = {}) {
  const pathTo = (id, self) => { const ids = [...(self ? [id] : []), ...ancestorsOf(tree, id)].reverse(); return [prefix, ...ids.flatMap((x) => { const n = tree.nodes.get(x); return n?.vcn ? [n.n, n.vcn] : [n?.n || '']; })].filter(Boolean).join(' › '); };
  const folders = searchTree(tree, word, { view, off }); const items = []; const w = String(word || '').trim().toLowerCase();
  const hit = svcs?.ready && w ? svcs.rows.filter((r) => String(r.n || '').toLowerCase().includes(w)) : [];
  if (hit.length) items.push({ h: `서비스 ${int(hit.length)}` });
  for (const r of hit) items.push({ svc: r.id, icon: 'layers', n: r.n, path: `서비스 · ${svcs.cur ? svcs.cur.label : placesText(r, svcs.word)}의 이름이 같은 폴더`, ct: r.off ? '—' : int(cnt(r.s, view, off)), ...(r.lost && !r.off ? { part: `${r.lost} — 그 몫은 이 수에 들어 있지 않습니다` } : {}) });
  if (folders.length) items.push({ h: `폴더 ${int(folders.length)}` });
  for (const n of folders) items.push({ id: n.id, icon: n.root ? 'net' : 'folderL', n: n.vcn || n.n, path: n.vcn ? n.n : pathTo(n.id), ct: n.off ? '—' : int(cnt(n.s, view, off)) });
  const devs = res?.devs || []; const all = Math.max(devs.length, numOrNull(res?.n) ?? 0);
  if (devs.length) { items.push({ h: `장비 ${int(all)}` }); for (const d of devs) { const id = idOf(d.vc, d.k); items.push({ id, dev: d.key, icon: d.t === 'bm' ? 'server2' : 'vm2', n: d.n, path: tree.nodes.has(id) ? pathTo(id, true) : '' }); } if (all > devs.length) items.push({ more: `… 외 ${int(all - devs.length)}대` }); }
  return { items, n: hit.length + folders.length + (res ? all : 0), folders: folders.length, svcs: hit.length };
}

// ───────── 장비 표 ─────────
const XT = { cpu: ['CPU 사용률', 'CPU 최고'], mem: ['메모리 사용률', '메모리 최고'], io: ['디스크 속도', '디스크 속도 합'], net: ['네트워크 속도', '네트워크 속도 합'], gpu: ['GPU 사용률', 'GPU 최고'], backup: ['최근 백업', 'VM 백업'], faults: ['장애', '장애'] };
/** 추가 자료의 칸 이름 — 장비 표는 그 장비의 값, 하위 폴더 표는 그 폴더의 최고값 · 합. */
export const extraLabel = (k, sum) => XT[k]?.[sum ? 1 : 0] || k;
/**
 * 장비 표의 칸 — [키, 제목, 수인가]. 추가 자료를 켜면 운영체제 · 호스트가 빠지고 그 자리에 추가 자료 칸이 붙는다(시안 SplitExtra).
 *   at = 장비가 어디 것인지 적는 칸: 법인을 골랐으면 'vn'(vCenter) · 서비스를 골랐으면 'cn'(법인 — 한 법인 안에서 볼 때 · 법인이 없을 때는 vCenter) · 그 밖은 없다.
 */
export function deviceColumns({ view = 'all', extras = [], at = '', narrow = false }) {
  const x = extras.map((d) => [`x.${d.k}`, extraLabel(d.k), d.k === 'faults' ? 1 : 0]); const bm = view === 'bm'; const place = at ? [[at, at === 'cn' ? '법인' : 'vCenter']] : [];
  const nums = [['vcpu', 'vCPU', 1], ['mem', '메모리', 1]]; const disk = [['disk', '디스크', 1]];
  if (narrow) return [['n', '이름'], ...(bm ? [] : [['t', '종류']]), ['st', '상태'], ...place, ['f', '폴더'], ...nums, ...x];
  if (x.length) return [['n', '이름'], ...(bm ? [] : [['t', '종류']]), ['st', '상태'], ...place, ['f', '폴더'], ...nums, ...disk, ...x];
  return [['n', '이름'], ...(bm ? [] : [['t', '종류']]), ['st', '상태'], ...place, ['f', '폴더'], ['os', '운영체제'], ...(bm ? [['md', '모델']] : []), ...nums, ...disk, ...(bm ? [] : [['host', '호스트']])];
}
/** 장비 표의 최소 폭(px) — 추가 자료 넷이면 시안의 1,260. 이보다 좁으면 표가 옆으로 밀린다(이름 칸은 남는다). 0 = 칸에 맞춘다. */
export const deviceMinWidth = ({ extras = [], at = '', narrow = false }) => (narrow ? 560 + extras.length * 120 + (at ? 130 : 0) : extras.length ? 700 + extras.length * 140 + (at ? 150 : 0) : 0);
/**
 * 메뉴를 편 보통 화면(본문이 시안의 1,384px 보다 좁다)에서 표를 옆으로 밀지 않고 칸을 모두 보이게 — 긴 글 칸이 남는 폭을 이 몫(%)대로 나눠 갖고 넘치는 글은 줄인다(전체 글은 title).
 *   fitMin(cols) = 이보다 좁으면 줄여도 읽을 수 없다 — 그때만 표가 옆으로 밀린다. 추가 자료를 켰을 때와 좁은 화면(400px)에는 쓰지 않는다.
 */
const FIT = Object.freeze({ n: 26, at: 40, cn: 16, vn: 16, f: 15, os: 18, md: 16, host: 18 }); const FIT_SUB_NAME = 36;   // 하위 표의 이름 칸은 곁글(‘vCenter 3곳’)까지 든다
export const fitWidth = (k, w, sub = false) => (sub && k === 'n' ? FIT_SUB_NAME : sub && k === 'share' ? 1 : FIT[k] || w);   // 비중 칸은 제목 글의 폭까지만 — 남는 폭은 이름이 갖는다(잘린 이름끼리 구별되지 않는다)
export const fitMin = (cols) => cols.reduce((sum, [k]) => sum + (FIT[k] ? 95 : k === 'share' ? 178 : 66), 0);
export const placeKey = (t, svcs) => (t.kind === 'svc' ? (svcs?.by === 'corp' && !svcs.cur ? 'cn' : 'vn') : t.range?.corp && t.kind === 'corp' ? 'vn' : '');
/** 본 화면의 상태 글 — 시안대로 '켜짐 · 꺼짐'. 물리 서버는 전원(pw)을 알면 그것을, 모르면 지금까지처럼 '정상 · 장애 N'. bad = 전원과 따로 알리는 장애('장애' 칸을 켜지 않았을 때만). */
export function runState(r, { faultsOn = false } = {}) {
  const off = ['꺼짐', '#64748b']; const on = ['켜짐', '#22c55e'];
  if (r.t !== 'bm') { const [text, color] = r.st === 'on' ? on : r.st === 'off' ? off : [stateOf(r).text, stateOf(r).color]; return { text, color }; }
  if (r.pw === true || r.pw === false) { const [text, color] = r.pw ? on : off; return { text, color, ...(r.flt > 0 && !faultsOn ? { bad: `장애 ${int(r.flt)}` } : {}) }; }
  const s = stateOf(r); return r.st === 'off' ? { text: off[0], color: off[1] } : { text: s.text, color: s.color };
}
/** 장비 표의 정렬 값 — 상태는 보이는 글로, '최근 백업' 은 시각으로(없음 = 가장 오래됨 · 모름은 늘 뒤). */
export function cellSort(r, k) {
  if (k === 'st') { const s = runState(r); return s.bad ? `${s.text} ${s.bad}` : s.text; }
  if (k === 'x.backup') return r.t === 'bm' ? null : numOrNull(r.bkAt);
  if (k === 'cn' || k === 'md') return r[k] || null;
  return deviceSortValue(r, k);
}

// ───────── 바로 아래 줄들의 표 ─────────
/** 칸 — [키, 제목, 수인가, 폭(%)]. 시안: 폴더 · vCenter · 법인 표 / 전체 서비스 표 / 한 서비스의 법인 표. 좁은 화면은 비중을 막대 없이 % 로만. */
export function subColumns(t, { view = 'all', extras = [], narrow = false }) {
  const w = what(view); const bm = view === 'bm'; const main = bm ? ['bm', '물리 서버', 1] : ['vm', 'VM', 1]; const second = view === 'all' ? [['bm', '물리 서버', 1]] : [];
  const first = ['n', t.word === '하위 폴더' ? '폴더' : t.word]; const x = extras.map((d) => [`x.${d.k}`, extraLabel(d.k, true), 1]); const size = bm ? [] : [['vcpu', 'vCPU', 1], ['mem', '메모리', 1]]; const gear = [['st', '스토리지', 1], ['net', '네트워크', 1]];
  const share = (label, pct) => (narrow ? ['share', '비중', 1] : ['share', `${label}(${w})`, 0, pct]);
  if (t.kind === 'svcAll') { const has = t.sub ? [['corps', `있는 ${t.sub}`, 1]] : []; return narrow ? [first, main, share(), ...has, ...second, ...gear, ...size, ...x] : [first, ...has, share('전체에서 차지하는 비중', 22), main, ...second, ...gear, ...size, ...x]; }   // 한 법인을 고른 동안에는 '있는 법인' 이 늘 한 곳이라 칸을 두지 않는다
  if (t.kind === 'svc') return narrow ? [first, main, share(), ...second, ...gear, ['at', '있는 곳'], ...x] : [first, ['at', '있는 곳'], share('이 서비스에서 차지하는 비중', 20), main, ...second, ...gear, ...x];
  const disk = bm ? [] : [['disk', '디스크', 1]]; return narrow ? [first, main, share(), ...second, ...size, ...disk, ...x] : [first, share('상위에서 차지하는 비중', 26), main, ...second, ...size, ...disk, ...x];
}
export const subMinWidth = (t, { extras = [], narrow = false }) => (narrow ? (t.kind === 'svc' ? 820 : t.kind === 'svcAll' ? 860 : 680) + extras.length * 110 : extras.length ? 820 + extras.length * 110 : 0);
/** 표의 한 줄에 쓰는 값 — 합계 한 벌을 한 번만 읽는다. off 인 줄은 모든 칸이 '—'. counts = 이어진 장비 수({ st, net } — 못 읽었으면 그 칸은 null). 찾은 것이 0 인데 이음을 모르는 서버 · VM 이 있으면(stU · netU) 0 이 아니라 null — 없다고 할 수 없다. */
export function subRows(t, { view, off, counts = null }) {
  const total = cnt(t.s, view, off); const at = (m, id) => (m && Object.hasOwn(m, id) ? numOrNull(m[id]) : null);   // 서비스 이름이 열쇠라 객체에 본래 있는 이름('constructor')도 들어온다
  const gear = (g, id) => { const u = at(counts?.[`${g}Unk`], id) ?? 0; const n = !counts || counts[`${g}Issue`] ? null : at(counts[g], id); return { [g]: n === 0 && u > 0 ? null : n, [`${g}U`]: u }; };
  return t.kids.map((k) => { const st = statOf(k.s, { view, off }); return { k, stat: st, share: k.off || t.off ? null : shareOf(k.count, total), bk: backupOf(k.s, off, st.vm), ...(k.off ? { st: null, net: null } : { ...gear('st', k.id), ...gear('net', k.id) }) }; });
}
export function subSort(r, k) {
  if (k === 'n') return r.k.n; if (r.k.off) return null;
  if (k === 'share') return r.share ? r.share.p : null; if (k === 'st' || k === 'net') return r[k]; if (k === 'corps') return r.k.corps; if (k === 'at') return r.place || null;
  if (k === 'x.backup') return r.bk.ok == null ? null : r.bk.ok / r.bk.vm; if (k.startsWith('x.')) return r.stat.x[k.slice(2)]?.v ?? null;
  return r.stat[k] ?? null;
}

// ───────── 이어진 스토리지 · 네트워크 ─────────
export const HOW = Object.freeze({ st: { sure: '확정', guess: '추정', hand: '직접 넣음' }, net: { sure: '확정', guess: '후보', hand: '직접 넣음' } });
export const WHY = Object.freeze({ one: 'SAN 조닝 · 스토리지 하나', many: 'SAN 조닝 · 스토리지 여럿', port: '직접 맞춘 포트', wwn: 'HBA WWN 로그인', desc: '포트 설명에 서버 이름' });
/** 자동 이음을 계산하지 못한 까닭들 — 없으면 []. */
export const issuesOf = (g) => { const r = g?.issue?.reason; return (Array.isArray(r) ? r : [r]).filter(Boolean).map(String); };
/** 이음을 알 수 없는 것의 수 — 호스트(FC HBA 가 없는 것 포함) · 올라간 호스트를 모르는 VM · 물리 서버(데이터스토어는 구성을 못 읽은 VM). */
const unkOf = (g) => ['unk', 'noFc', 'noHost', 'unkBm', 'noCfg'].reduce((a, k) => a + (numOrNull(g?.[k]) ?? 0), 0);
/** 이어진 장비 수 — 계산하지 못했으면 null('—'). 직접 넣은 줄이 있어도 전체 수는 모른다. 찾은 것이 0 인데 이음을 모르는 것이 있으면 역시 null — '없음' 이 아니다. */
export function gearCount(g) { if (!g || g.issue) return null; const n = numOrNull(g.n); return n === 0 && unkOf(g) > 0 ? null : n; }
/** 이어진 장비가 한 줄도 없을 때의 글 — 모르는 것이 있으면 '없습니다' 라고 단정하지 않는다. */
export function gearEmpty(k, g) {
  const sure = !unkOf(g); if (k === 'ds') return sure ? 'VM 이 쓰는 데이터스토어가 없습니다' : 'VM 이 쓰는 것으로 확인된 데이터스토어가 없습니다';
  return `${sure ? '이어진' : '이어진 것으로 확인된'} ${k === 'st' ? '스토리지' : '네트워크 장비'}가 없습니다`;
}
/** '확정 1 · 추정 2 · 직접 넣음 1' — 0 인 것은 빼고 적는다. */
export const howText = (side, g) => ['sure', 'guess', 'hand'].map((k) => (g?.[k] > 0 ? `${HOW[side][k]} ${int(g[k])}` : '')).filter(Boolean).join(' · ');
/** 이어진 서버 — '호스트 7 · 물리 서버 2'. 직접 넣기만 한 것은 null('—'). */
export function serversText(r) { const h = numOrNull(r.hosts); const b = numOrNull(r.bms); if (h == null && b == null) return null; return [h > 0 || !b ? `호스트 ${int(h ?? 0)}` : '', b > 0 ? `물리 서버 ${int(b)}` : ''].filter(Boolean).join(' · '); }
/** 표 아래에 한 줄씩 — 이음을 알 수 없는 서버 · 어느 데이터스토어인지 모르는 VM. 0 과 '없음' 이 아니라는 것을 말한다. */
export function gearNotes(side, g) {
  const name = side === 'st' ? '스토리지' : '네트워크 장비'; const out = []; const u = numOrNull(g?.unk) ?? 0; const b = numOrNull(g?.unkBm) ?? 0;
  if (u > 0) out.push(`호스트 ${int(u)}대는 어느 ${name}에 이어져 있는지 알 수 없습니다 — HBA 나 스위치 쪽 자료를 읽지 못했습니다`);
  const fc = numOrNull(g?.noFc) ?? 0; const vm = numOrNull(g?.noHost) ?? 0;
  if (fc > 0) out.push(`호스트 ${int(fc)}대는 FC HBA 가 없습니다 — iSCSI · NFS 로 쓰는 스토리지는 이 자료로 알 수 없습니다`);
  if (vm > 0) out.push(`VM ${int(vm)}대는 올라간 호스트를 읽지 못해 어느 ${name}에 이어져 있는지 알 수 없습니다`);
  if (b > 0) out.push(side === 'st' ? `물리 서버 ${int(b)}대는 스토리지로 이어지는 자료를 수집하지 않습니다` : `물리 서버 ${int(b)}대는 어느 ${name}에 이어져 있는지 알 수 없습니다`);
  return out;
}
export const dsNote = (ds) => (numOrNull(ds?.noCfg) > 0 ? `VM ${int(ds.noCfg)}대는 구성(디스크)을 아직 읽지 못해 어느 데이터스토어를 쓰는지 모릅니다` : '');
/** 표의 정렬 값. */
export function gearSort(r, k) { if (k === 'how') return `${{ sure: 0, guess: 1, hand: 2 }[r.how] ?? 3}${WHY[r.why] || ''}`; if (k === 'hosts') { const h = numOrNull(r.hosts); const b = numOrNull(r.bms); return h == null && b == null ? null : (h ?? 0) + (b ?? 0); } if (['vms', 'cap', 'pct'].includes(k)) return numOrNull(r[k]); return r[k] || null; }
/** 사용률 막대의 색(시안 값) — 85% 부터 빨강 · 70% 부터 노랑. */
export const meterTone = (p) => (p >= 85 ? '#f87171' : p >= 70 ? '#fcd34d' : '#3b82f6');
