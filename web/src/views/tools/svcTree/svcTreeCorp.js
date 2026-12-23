/**
 * svcTreeCorp.js — 법인별로 나눠 보기의 순수 계산 · 글(시안 docs/design/svc-inventory-vcenter-tree/README.md 12절 — 2026-12-22 컨펌, 결정 47 ~ 60).
 *   어느 vCenter 가 어느 법인인가 · 법인 소계(합계 한 벌) · 법인 이름은 서버가 정해 보낸다(server/src/svctree/corps.js) — 여기서 더하거나 다시 묶지 않는다.
 *   서버의 corps = { list: [{ id, name(등록된 이름), label(화면에 적는 이름), none?, vcs: [vCenter id], s: 합계 한 벌 }], unread?: 목록을 읽지 못함, empty?: vCenter 가 없는 법인 수(전체 범위 계정에만) }
 */
import { numOrNull } from '../../../numOrNull.js';
import { VC_COLORS, STATE_TEXT, corpIdOf, ancestorsOf } from './svcTreeText.js';

/** '법인 미지정' 의 색 — 세 색 밖의 회색. */
export const CORP_GRAY = '#64748b';
/** 고르기 목록에 찾기 칸을 두는 법인 수(결정 표 — 9곳 이상). */
export const PICK_FIND_AT = 9;

const LAST = Number.MAX_SAFE_INTEGER;   // '법인 미지정' 의 순위 — 늘 맨 끝
const stateText = (s) => STATE_TEXT[s] || '읽지 못함';
/**
 * 서버의 corps + 고른 법인(pick) → 이 화면이 쓰는 묶음.
 *   groups: [{ …서버 값, list: vCenter 들, n, okN, off(하나도 못 읽었으면 그 까닭 · 섞이면 'mixed'), merged(vCenter 하나뿐인 법인 — 한 줄로 합친다. 단 그 vCenter 를 읽지 못했으면 합치지 않는다: 법인 줄 아래에 vCenter 줄을 따로 보인다 — 시안 SplitUnread), color, rank(VM 이 많은 순), lost(줄의 못 읽음 글), short(목록의 못 읽음 글) }]
 *   grouped: 묶음이 둘 이상 — 고르기 단추를 둔다 · cur: 지금 고른 법인(목록에 없으면 null = 전체) · only: 묶음이 법인 하나뿐이면 그 법인(이름만 적는다)
 *   vcs · total: 지금 범위의 vCenter 와 합계 · tree: 트리를 법인으로 묶어 그릴 때의 묶음(아니면 null)
 */
export function corpLayout(data, pick) {
  const raw = data?.corps; const vcs = data?.vcs || []; const at = new Map(vcs.map((v) => [v.vc, v]));
  const groups = (raw?.list || []).map((g) => {
    const list = (g.vcs || []).map((id) => at.get(id)).filter(Boolean); const bad = list.filter((v) => v.state !== 'ok'); const n = list.length; const m = bad.length; const okN = n - m;
    const why = [...new Set(bad.map((v) => v.state))]; const one = why.length === 1 ? stateText(why[0]) : ''; const merged = n === 1 && !m && !g.none;
    const lost = !m ? '' : n === 1 ? one : !one ? `vCenter ${n}곳 중 ${m}곳 값 없음` : okN ? `vCenter ${n}곳 중 ${m}곳 ${one}` : `vCenter ${n}곳 모두 ${one}`;
    return { ...g, list, n, okN, off: okN || !n ? '' : why.length === 1 ? why[0] : 'mixed', merged, lost, short: !m ? '' : okN ? `${m}곳 ${one || '값 없음'}` : one || '값 없음', color: CORP_GRAY, rank: LAST };
  });
  // 색은 VM 이 많은 순위대로 세 색을 돌려 쓴다 — 보기나 '꺼진 VM 포함' 을 바꿔도 같다(늘 꺼진 VM 까지 센 수). '법인 미지정' 은 회색 · 맨 끝
  groups.map((g, i) => [numOrNull(g.s?.v?.[0]) ?? 0, i]).filter(([, i]) => !groups[i].none).sort((a, b) => b[0] - a[0] || a[1] - b[1]).forEach(([, i], r) => { groups[i].rank = r; groups[i].color = VC_COLORS[r % VC_COLORS.length]; });
  const grouped = groups.length >= 2; const cur = grouped && pick ? groups.find((g) => g.id === pick) || null : null;
  return { groups, grouped, cur, only: groups.length === 1 && !groups[0].none ? groups[0] : null, unread: !!raw?.unread, empty: numOrNull(raw?.empty) ?? 0, vcs: cur ? cur.list : vcs, total: cur ? cur.s : data?.total, tree: grouped && !cur ? groups : null };
}

/** 고른 줄의 지금 id — 골라 둔 법인의 vCenter 가 하나로 줄면 그 법인 줄은 vCenter 줄과 한 줄이 된다(합친 줄). 같은 법인이므로 그 줄로 이어 준다. */
export function liveSel(tree, sel) {
  if (!sel || !tree?.grouped || tree.nodes.has(sel)) return sel || '';
  for (const id of tree.roots) { const n = tree.nodes.get(id); if (n.root && corpIdOf(n.corp?.id) === sel) return id; }
  return sel;
}
/** 고른 줄까지의 길 — 접혀 있어 고른 줄을 가리는 위 줄들(이 길만 편다 — 찾아서 고른 뒤 찾는 글을 지웠을 때, 설정에서 돌아왔을 때, 보는 기준 · 법인을 바꿨을 때). */
export const closedAbove = (tree, sel, opened) => (sel && tree?.nodes.has(sel) ? ancestorsOf(tree, sel).filter((id) => !opened.has(id)) : []);
/** 찾은 것이 없을 때의 글 — 장비 이름을 맞춰 보지 못했으면(찾기 요청 실패) VM · 서버가 '없다' 고 하지 않는다. */
export const emptyText = (word, corp, missed) => `${corp ? `${corp}에는 ` : ''}‘${word}’ ${missed ? '에 맞는 폴더가 없습니다 — 장비 이름은 찾지 못했습니다' : '에 맞는 폴더 · 장비가 없습니다'}`;
/** 요청에 싣는 범위 — 찾기 · 내려받기 · 장비 목록이 같은 규칙으로 법인을 보낸다(corp = 지금 고른 법인의 id, 전체면 ''). */
export const findQuery = ({ q, view, off, corp }) => ({ q, view, off: off ? 1 : 0, corp: corp || undefined });
export const csvQuery = ({ view, off, corp }) => `view=${view}&off=${off ? 1 : 0}${corp ? `&corp=${encodeURIComponent(corp)}` : ''}`;
/**
 * 법인을 바꿀 때 고른 줄을 이어 갈지 — 새 범위(g) 안의 것이면 그대로, 법인 줄 자신이거나 밖의 것이면 비운다. g = 새로 고른 법인(전체로 돌아가면 null).
 *   지금 트리가 아니라 그 줄의 vCenter 로 본다 — 설정에서 다른 법인의 줄을 고르고 돌아오면 그 줄은 지금 트리에 없고, 그 법인으로 바꾸는 순간 고른 것이 말없이 사라졌다.
 */
export function carrySel(sel, g) { if (!sel || !g) return sel || ''; const vc = sel.split('\u0000')[0]; return vc && g.list.some((v) => v.vc === vc) ? sel : ''; }
