/**
 * svcTreeCorp.js — 법인별로 나눠 보기의 순수 계산 · 글(시안 docs/design/svc-inventory-vcenter-tree/README.md 12절 — 2026-12-22 컨펌, 결정 47 ~ 60).
 *   어느 vCenter 가 어느 법인인가 · 법인 소계(합계 한 벌) · 법인 이름은 서버가 정해 보낸다(server/src/svctree/corps.js) — 여기서 더하거나 다시 묶지 않는다.
 *   서버의 corps = { list: [{ id, name(등록된 이름), label(화면에 적는 이름), none?, vcs: [vCenter id], s: 합계 한 벌 }], unread?: 목록을 읽지 못함, empty?: vCenter 가 없는 법인 수(전체 범위 계정에만) }
 */
import { numOrNull } from '../../../numOrNull.js';
import { VC_COLORS, STATE_TEXT, statOf, countOf, shareOf, corpIdOf, ancestorsOf } from './svcTreeText.js';

/** '법인 미지정' 의 색 — 세 색 밖의 회색. */
export const CORP_GRAY = '#8a97ad';
/** 고르기 목록에 찾기 칸을 두는 법인 수(결정 표 — 9곳 이상). */
export const PICK_FIND_AT = 9;

const LAST = Number.MAX_SAFE_INTEGER;   // '법인 미지정' 의 순위 — 늘 맨 끝
const stateText = (s) => STATE_TEXT[s] || '읽지 못함';
/**
 * 서버의 corps + 고른 법인(pick) → 이 화면이 쓰는 묶음.
 *   groups: [{ …서버 값, list: vCenter 들, n, okN, off(하나도 못 읽었으면 그 까닭 · 섞이면 'mixed'), merged(vCenter 하나뿐인 법인 — 한 줄로 합친다), color, rank(VM 이 많은 순), lost(줄의 못 읽음 글), short(목록의 못 읽음 글) }]
 *   grouped: 묶음이 둘 이상 — 고르기 단추를 둔다 · cur: 지금 고른 법인(목록에 없으면 null = 전체) · only: 묶음이 법인 하나뿐이면 그 법인(이름만 적는다)
 *   vcs · total: 지금 범위의 vCenter 와 합계 · tree: 트리를 법인으로 묶어 그릴 때의 묶음(아니면 null)
 */
export function corpLayout(data, pick) {
  const raw = data?.corps; const vcs = data?.vcs || []; const at = new Map(vcs.map((v) => [v.vc, v]));
  const groups = (raw?.list || []).map((g) => {
    const list = (g.vcs || []).map((id) => at.get(id)).filter(Boolean); const bad = list.filter((v) => v.state !== 'ok'); const n = list.length; const m = bad.length; const okN = n - m;
    const why = [...new Set(bad.map((v) => v.state))]; const one = why.length === 1 ? stateText(why[0]) : ''; const merged = n === 1 && !g.none;
    const lost = !m ? '' : merged ? one : !one ? `vCenter ${n}곳 중 ${m}곳 값 없음` : okN ? `vCenter ${n}곳 중 ${m}곳 ${one}` : `vCenter ${n}곳 모두 ${one}`;
    return { ...g, list, n, okN, off: okN || !n ? '' : why.length === 1 ? why[0] : 'mixed', merged, lost, short: !m ? '' : okN ? `${m}곳 ${one || '값 없음'}` : one || '값 없음', color: CORP_GRAY, rank: LAST };
  });
  // 색은 VM 이 많은 순위대로 세 색을 돌려 쓴다 — 보기나 '꺼진 VM 포함' 을 바꿔도 같다(늘 꺼진 VM 까지 센 수). '법인 미지정' 은 회색 · 맨 끝
  groups.map((g, i) => [numOrNull(g.s?.v?.[0]) ?? 0, i]).filter(([, i]) => !groups[i].none).sort((a, b) => b[0] - a[0] || a[1] - b[1]).forEach(([, i], r) => { groups[i].rank = r; groups[i].color = VC_COLORS[r % VC_COLORS.length]; });
  const grouped = groups.length >= 2; const cur = grouped && pick ? groups.find((g) => g.id === pick) || null : null;
  return { groups, grouped, cur, only: groups.length === 1 && !groups[0].none ? groups[0] : null, unread: !!raw?.unread, empty: numOrNull(raw?.empty) ?? 0, vcs: cur ? cur.list : vcs, total: cur ? cur.s : data?.total, tree: grouped && !cur ? groups : null };
}

/** 법인별 막대 — VM 이 많은 법인부터, '법인 미지정' 은 맨 끝. 수가 0 인 법인은 조각이 없다(하나도 못 읽은 법인의 장비는 서버가 소계에 넣지 않아 0 이다. 0 이 아니면 읽은 다른 vCenter 의 장비를 여기 폴더에 둔 것이고, 전체 합계에 들어 있으므로 막대에도 있어야 합이 맞는다). 이름표는 넷까지 전부, 넘으면 많은 셋 + '외 N곳'(+ 미지정이 있으면 tail). */
export function corpSegments(groups, view, off) {
  const list = (groups || []).map((g) => ({ id: g.id, name: g.label, color: g.color, rank: g.rank, none: !!g.none, n: countOf(statOf(g.s, { view, off }), view) })).filter((g) => g.n > 0).sort((a, b) => a.rank - b.rank);
  const total = list.reduce((a, g) => a + g.n, 0); const segs = list.map((g) => { const s = shareOf(g.n, total); return { ...g, p: s.p, text: s.text }; });
  if (segs.length <= 4) return { total, segs, legend: segs, more: 0, tail: '' };
  const real = segs.filter((g) => !g.none); const legend = real.slice(0, 3); const none = segs.find((g) => g.none);
  return { total, segs, legend, more: real.length - legend.length, tail: none ? none.name : '' };
}

/** 고른 줄의 지금 id — 골라 둔 법인의 vCenter 가 하나로 줄면 그 법인 줄은 vCenter 줄과 한 줄이 된다(합친 줄). 같은 법인이므로 그 줄로 이어 준다. */
export function liveSel(tree, sel) {
  if (!sel || !tree?.grouped || tree.nodes.has(sel)) return sel || '';
  for (const id of tree.roots) { const n = tree.nodes.get(id); if (n.root && corpIdOf(n.corp?.id) === sel) return id; }
  return sel;
}
/** 고른 줄이 든 법인 줄 — 이 줄이 접혀 있으면 고른 줄이 보이지 않는다(합친 줄 · 묶지 않은 트리에는 그 위에 법인 줄이 없다 → ''). */
export const corpAbove = (tree, sel) => (tree?.grouped && tree.nodes.has(sel) ? ancestorsOf(tree, sel).find((id) => !tree.nodes.get(id).root && tree.nodes.get(id).corp) || '' : '');
/** 찾은 것이 없을 때의 글 — 장비 이름을 맞춰 보지 못했으면(찾기 요청 실패) VM · 서버가 '없다' 고 하지 않는다. */
export const emptyText = (word, corp, missed) => `${corp ? `${corp}에는 ` : ''}‘${word}’ ${missed ? '에 맞는 폴더가 없습니다 — 장비 이름은 찾지 못했습니다' : '에 맞는 서비스 · VM · 서버가 없습니다'}`;
/** 요청에 싣는 범위 — 찾기 · 내려받기 · 장비 목록이 같은 규칙으로 법인을 보낸다(corp = 지금 고른 법인의 id, 전체면 ''). */
export const findQuery = ({ q, view, off, corp }) => ({ q, view, off: off ? 1 : 0, corp: corp || undefined });
export const csvQuery = ({ view, off, corp }) => `view=${view}&off=${off ? 1 : 0}${corp ? `&corp=${encodeURIComponent(corp)}` : ''}`;
/** 장비 목록의 범위 — 법인 줄(합친 줄도)은 법인 단위로 한 번에 받는다: 그 줄의 수가 '전체 합계 가운데 그 법인의 몫' 이라 장비도 그 몫의 것이어야 수가 맞는다. 나머지는 vCenter · 폴더로. */
export const deviceRange = (node) => (node?.corp ? { corp: node.corp.id } : { vc: node?.vc, k: node?.k });

/** 법인을 바꿀 때 고른 줄을 이어 갈지 — 새 범위 안의 것이면 그대로(합친 줄은 그 vCenter 줄과 같은 줄이다), 법인 줄 자신이거나 밖의 것이면 비운다. g = 새로 고른 법인(전체로 돌아가면 null). */
export function carrySel(tree, sel, g) {
  if (!sel || !g) return sel; const n = tree?.nodes.get(sel);
  return n?.vc && g.list.some((v) => v.vc === n.vc) ? sel : '';
}
