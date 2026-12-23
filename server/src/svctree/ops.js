/**
 * svctree/ops.js — 서비스 트리를 고치는 동작(순수 — 저장소 초안 d 만 고친다. vCenter 에는 아무것도 보내지 않는다).
 *   폴더: add(하위 폴더 추가) · rename · move · hide(화면에서 빼기) · remove(폴더만 없애기) · revert(바꾼 곳 한 줄) · resetVc(모두 vCenter 모양으로)
 *   장비: placeVms · placeBms(넣기 · 옮기기) · dropPlaces(되돌리기 · 폴더에서 빼기)
 *   스토리지 · 네트워크: placeGears(여러 폴더에 넣을 수 있다 · 등록 안 된 것은 적어 넣는다) · dropGears · editHand
 * 권한 · 범위 · 같은 법인 판정은 라우트가 먼저 한다(routes/api/svcTree.js). 여기서는 트리 규칙만: 같은 곳에 같은 이름 없음 · 자기 자신/하위로 못 감 · 32단계.
 * 모든 동작은 { error, status? } 또는 { result } 를 돌려준다(store.mutate 규약).
 */
import { MAX_DEPTH, isPortalKey, isVcKey, namePath, depthOf } from './build.js';
import { cleanFolderName, newFolderKey, cleanHand, newHandKey, gearSlot, gearFold, handHomes, isGearSide } from './store.js';
import { q } from '../util/josa.js';

const no = (error, status = 400, code) => ({ error, status, ...(code ? { code } : {}) });
const GONE = '그 폴더를 찾지 못했습니다. 화면을 새로 고쳐 주세요.';
const liveNode = (tree, k) => { const n = tree.nodes.get(k); return n && !n.removed ? n : null; };
const okTarget = (tree, k) => k === '' || !!liveNode(tree, k);
export const placeLabel = (tree, k) => (k === '' ? '맨 위' : tree.nodes.get(k)?.name || '');
const kidsOf = (tree, k) => [...tree.nodes.values()].filter((n) => !n.removed && n.up === k);
/** 데이터센터가 다른 vCenter 폴더 둘 — 맨 위에서는 이름이 같아도 겹치는 것이 아니다(vCenter 에서도 따로 있다). */
const otherDc = (parent, a, b) => parent === '' && !!a?.dc && !!b?.dc && a.dc !== b.dc;
/** 그 자리에 같은 이름이 이미 있으면 까닭 글(대소문자는 가른다 — vCenter 와 같다). selfKey = 그 이름으로 그 자리에 놓일 폴더 · skipKey = 세지 않을 폴더(자기 자신 · 없앨 폴더). */
function dupText(tree, parent, name, selfKey, tail = '다른 이름을 적어 주세요.', skipKey = selfKey) {
  const self = tree.nodes.get(selfKey);
  const same = name.normalize('NFC'); const hit = kidsOf(tree, parent).find((n) => n.k !== skipKey && (n.name === name || n.name.normalize('NFC') === same) && !otherDc(parent, n, self));
  return hit ? `‘${placeLabel(tree, parent)}’ 안에 이미 ${q(name, '이', '가')} 있습니다. ${tail}` : '';
}
/** 기록이 가리키는 vCenter 폴더의 지금 길을 함께 적는다(나중에 키를 못 찾으면 길로 찾는다). */
function note(rec, tree, k) {
  if (!isVcKey(k)) return; const n = tree.nodes.get(k); if (!n) return;
  const g = tree.guid || tree.lastGuid || undefined; const cur = rec.seen[k]; if (!cur || cur.path !== n.path || cur.name !== n.vcName || (g && cur.g !== g)) rec.seen[k] = { name: n.vcName, path: n.path, ...(g ? { g } : {}) };
}
/** vCenter 폴더의 손댄 기록 고치기 — 값이 undefined 면 그 칸을 지우고, 남는 칸이 없으면 기록을 지운다. 옛 키(수집 방식이 바뀌기 전)의 기록은 지금 키로 합친다. */
function setEdit(rec, tree, n, patch, by, at) {
  const cur = {}; for (const k of n.editKeys || []) { const { at: _a, by: _b, ...e } = rec.edits[k] || {}; Object.assign(cur, e); delete rec.edits[k]; }
  if (cur.parent !== undefined) cur.parent = tree.resolveKey(cur.parent) ?? cur.parent;
  for (const [k, v] of Object.entries(patch)) if (v === undefined) delete cur[k]; else cur[k] = v;
  if (!Object.keys(cur).length) return;
  rec.edits[n.k] = { ...cur, at, by }; note(rec, tree, n.k); if (cur.parent) note(rec, tree, cur.parent);
}
/** k 의 자손 키(없앤 폴더를 건너뛴 화면 기준). */
function descendants(tree, k) {
  const by = new Map(); for (const n of tree.nodes.values()) if (!n.removed) { if (!by.has(n.up)) by.set(n.up, []); by.get(n.up).push(n.k); }
  const out = new Set(); const todo = [k]; for (let i = 0; i < todo.length; i += 1) for (const c of by.get(todo[i]) || []) if (!out.has(c)) { out.add(c); todo.push(c); }
  return out;
}
const heightOf = (tree, k) => { const base = depthOf(tree, k); let h = 0; for (const c of descendants(tree, k)) h = Math.max(h, depthOf(tree, c) - base); return h; };
const deep = () => no(`폴더는 ${MAX_DEPTH}단계까지 만들 수 있습니다.`);

export function addFolder(d, tree, { vc, parent, name }, { by, at }) {
  if (typeof parent !== 'string' || !okTarget(tree, parent)) return no(GONE, 404);
  const c = cleanFolderName(name); if (c.error) return no(c.error);
  const dup = dupText(tree, parent, c.value); if (dup) return no(dup, 409);
  if (depthOf(tree, parent) + 1 > MAX_DEPTH) return deep();
  const rec = d.rec(vc); const k = newFolderKey();
  rec.added[k] = { name: c.value, parent, at, by }; note(rec, tree, parent);
  return { result: { k, name: c.value, parent: placeLabel(tree, parent) } };
}
export function renameFolder(d, tree, { vc, k, name }, { by, at }) {
  const n = liveNode(tree, k); if (!n) return no(GONE, 404); const was = n.name;
  // vCenter 의 이름은 포탈의 규칙에 맞지 않을 수 있다('/' · 앞뒤 빈칸 · 80자 넘음) — 그 이름 그대로 두거나 되돌리는 것은 막지 않는다
  const c = name === was || (!n.portal && name === n.vcName) ? { value: name } : cleanFolderName(name); if (c.error) return no(c.error);
  if (c.value === was) return { result: { k, was, name: was } };
  const dup = dupText(tree, n.up, c.value, k); if (dup) return no(dup, 409);
  const rec = d.rec(vc);
  if (n.portal) { rec.added[k] = { ...rec.added[k], name: c.value, at, by }; note(rec, tree, rec.added[k].parent); } else setEdit(rec, tree, n, { name: c.value === n.vcName ? undefined : c.value }, by, at);
  return { result: { k, was, name: c.value } };
}
export function moveFolder(d, tree, { vc, k, to }, { by, at }) {
  const n = liveNode(tree, k); if (!n || typeof to !== 'string' || !okTarget(tree, to)) return no(GONE, 404);
  const toName = placeLabel(tree, to);
  if (n.up === to) return { result: { k, name: n.name, to: toName } };
  if (to === k || descendants(tree, k).has(to)) return no('자기 자신이나 그 하위 폴더로는 옮길 수 없습니다.');
  const dup = dupText(tree, to, n.name, k, '이름을 바꾼 뒤 옮겨 주세요.'); if (dup) return no(dup, 409);
  if (depthOf(tree, to) + 1 + heightOf(tree, k) > MAX_DEPTH) return deep();
  const rec = d.rec(vc);
  if (n.portal) { rec.added[k] = { ...rec.added[k], parent: to, at, by }; note(rec, tree, to); } else setEdit(rec, tree, n, { parent: upOfVc(tree, n) === to ? undefined : to }, by, at);
  return { result: { k, name: n.name, to: toName } };
}
/** vCenter 의 자리(없앤 폴더를 건너뛴 화면 기준). */
const upOfVc = (tree, n) => tree.placeKey(n.vcParent);
export function hideFolder(d, tree, { vc, k, hidden }, { by, at }) {
  const n = liveNode(tree, k); if (!n) return no(GONE, 404);
  if (typeof hidden !== 'boolean') return no('뺄지 다시 보일지를 알 수 없습니다.');
  if (!!n.hidden !== hidden) {
    const rec = d.rec(vc);
    if (n.portal) { const { hidden: _h, ...a } = rec.added[k]; rec.added[k] = { ...a, ...(hidden ? { hidden: true } : {}), at, by }; note(rec, tree, a.parent); } else setEdit(rec, tree, n, { hidden: hidden ? true : undefined }, by, at);
  }
  return { result: { k, name: n.name, hidden } };
}
/** 직접 넣은 장비의 자리를 옮겨 적는다(폴더가 없어질 때) — 그 자리에 같은 장비가 이미 있으면 한 줄로 합친다. */
function moveGear(rec, tree, slot, p, to, by, at) {
  if (p.folder === to) return; delete rec.gears[slot]; const s = gearSlot(p.key, to); if (!rec.gears[s]) rec.gears[s] = { ...p, folder: to, at, by }; note(rec, tree, to);
}
/** 폴더만 없애기 — 안의 것은 한 단계 위로. vCenter 폴더는 '없앰' 표시만(되돌릴 수 있다) · 포탈 폴더는 기록을 지우고 안의 것을 위로 옮겨 적는다. */
export function removeFolder(d, tree, { vc, k }, { by, at }, homeOf = () => null) {
  const n = liveNode(tree, k); if (!n) return no(GONE, 404);
  for (const c of kidsOf(tree, k)) { const dup = dupText(tree, n.up, c.name, c.k, '이름을 바꾼 뒤 없애 주세요.', k); if (dup) return no(dup, 409); }
  const rec = d.rec(vc); const up = n.up; const result = { k, name: n.name, to: placeLabel(tree, up) };
  if (!n.portal) { setEdit(rec, tree, n, { removed: true }, by, at); return { result }; }   // '빼기' 는 기록에 남긴다 — 없앤 것을 되돌리면 뺀 폴더로 돌아온다(없앤 동안은 쓰지 않는다)
  // 위 폴더를 지금 못 찾으면(vCenter 를 못 읽는 중 · 폴더 목록을 주지 않는 수집) 화면의 임시 자리가 아니라 **적혀 있던 위 폴더**를 물려준다 — 임시 자리를 적으면 회복한 뒤에도 맨 위에 남는다
  const heir = n.parentLost ? n.parentRaw : up;
  for (const c of tree.nodes.values()) {
    if (c.parent !== k) continue;
    if (c.portal) { rec.added[c.k] = { ...rec.added[c.k], parent: heir, at, by }; note(rec, tree, heir); } else setEdit(rec, tree, c, { parent: !n.parentLost && upOfVc(tree, c) === up ? undefined : heir }, by, at);
  }
  // 트리에 없는 기록까지 — 지금 vCenter 에서 안 보이는 폴더(tree.gone)나 고리로 끊긴 폴더가 이 폴더 아래로 옮겨져 있었을 수 있다
  //   물려줄 위 폴더가 그 폴더 자신이면(고리로 끊긴 자리) 제자리로 — 포탈 폴더는 맨 위, vCenter 폴더는 자리 기록만 지운다
  for (const m of ['edits', 'added']) for (const [ek, e] of Object.entries(rec[m])) if (ek !== k && e.parent === k) { if (heir !== ek) { rec[m][ek] = { ...e, parent: heir }; note(rec, tree, heir); } else rec[m][ek] = m === 'added' ? { ...e, parent: '' } : bareOf(e); }   // 시각은 그대로 — 올리면 같은 폴더의 더 새 기록을 이긴다
  for (const [key, p] of Object.entries(d.vms)) if (p.vc === vc && p.folder === k) { if (!n.parentLost && homeOf(key) === up) delete d.vms[key]; else { d.vms[key] = { ...p, folder: heir, at, by }; note(rec, tree, heir); } }
  for (const [key, p] of Object.entries(d.bms)) if (p.vc === vc && p.folder === k) { d.bms[key] = { ...p, folder: heir, at, by }; note(rec, tree, heir); }
  for (const [s, p] of Object.entries(rec.gears)) if (p.folder === k) moveGear(rec, tree, s, p, heir, by, at);
  delete rec.added[k];
  return { result };
}
const WHAT = new Set(['name', 'parent', 'hidden', 'removed']); const bareOf = ({ parent: _p, ...e }) => e;   // 남는 칸이 없으면 저장소가 기록을 버린다(normEdit)
/** '바꾼 곳' 한 줄 되돌리기 — what: name | parent | hidden | removed(포탈에서 만든 폴더는 'added' = 폴더만 없애기). vCenter 에서 없어진 폴더의 기록도 지울 수 있다. */
export function revertFolder(d, tree, { vc, k, what }, { by, at }, homeOf) {
  if (what === 'added') return isPortalKey(k) ? removeFolder(d, tree, { vc, k }, { by, at }, homeOf) : no(GONE, 404);
  if (!WHAT.has(what)) return no('무엇을 되돌릴지 알 수 없습니다.');
  const rec = d.rec(vc); const tk = tree.resolveKey(k); const n = tk ? tree.nodes.get(tk) : null; const own = Object.hasOwn(rec.edits, k) ? rec.edits[k] : null;
  if (!n) { if (!own) return no(GONE, 404); const { [what]: _x, ...e } = own; if (Object.keys(e).some((x) => WHAT.has(x))) rec.edits[k] = { ...e, at, by }; else delete rec.edits[k]; return { result: { k, name: tree.seenName?.(k) || '' } }; }
  if (n.portal) { if (what !== 'hidden') return no(GONE, 404); return hideFolder(d, tree, { vc, k: tk, hidden: false }, { by, at }); }
  if (what === 'parent') {
    const to = upOfVc(tree, n);
    if (to === n.k || descendants(tree, n.k).has(to)) return no(`${q(placeLabel(tree, to), '이', '가')} 지금 이 폴더 안에 있어 되돌릴 수 없습니다. 그 폴더의 자리를 먼저 되돌려 주세요.`, 409);
  }
  setEdit(rec, tree, n, { [what]: undefined }, by, at);
  return { result: { k: n.k, name: what === 'name' ? n.vcName : n.name } };
}
/**
 * 이 vCenter 에서 포탈이 바꾼 것을 모두 지운다 — 폴더 · 옮긴 VM(다른 vCenter 의 폴더로 보낸 것도) · 넣은 물리 서버.
 * keepGear(기록) 가 참인 스토리지 · 네트워크 장비(그 계정에 알릴 수 없는 것)도 남긴다 — 자리는 같은 방식으로.
 * keysOf(kind, key, rec) = 함께 지울 그 장비의 기록 키(옛 줄까지 — forest.js recordKeys).
 * keep(kind, key, rec) 가 참인 기록(그 계정이 바꿀 수 없는 vCenter 의 장비 · 자리)이 하나라도 섞인 장비는 남긴다 — 들어 있던 폴더가 함께 지워지면 가장 가까운 vCenter 폴더로 옮겨 적는다.
 */
export function resetVc(d, tree, vc, { keep = () => false, keepGear = () => false, keysOf = (_kind, key) => [key] } = {}, { by = '', at = 0 } = {}) {
  const rec = d.rec(vc); const stay = []; const cut = { vm: new Set(), bm: new Set() }; const maps = { vm: d.vms, bm: d.bms };
  for (const kind of ['vm', 'bm']) for (const [k, p] of Object.entries(maps[kind])) {
    if (p.vc !== vc && !(kind === 'vm' && p.from === vc)) continue;
    const all = keysOf(kind, k, p); if (all.some((w) => keep(kind, w, maps[kind][w]))) { if (p.vc === vc) stay.push([maps[kind], k, p]); } else for (const w of all) cut[kind].add(w);
  }
  const safe = (k) => { let c = k; for (let g = 0; g <= tree.nodes.size && isPortalKey(c); g += 1) { const n = tree.nodes.get(c); if (!n) return ''; c = n.parentLost ? n.parentRaw : n.parent; } return c; };
  const seen = { ...rec.seen }; const was = Object.entries(rec.gears); for (const m of ['edits', 'added', 'gears', 'seen']) for (const k of Object.keys(rec[m])) delete rec[m][k];
  for (const kind of ['vm', 'bm']) for (const k of cut[kind]) { d.rec(maps[kind][k].vc); delete maps[kind][k]; }
  for (const [m, k, p] of stay) {
    const f = safe(p.folder); if (f !== p.folder) m[k] = { ...p, folder: f, at, by };
    if (Object.hasOwn(seen, f)) rec.seen[f] = seen[f]; note(rec, tree, f);
  }
  let gears = 0;
  for (const [s, p] of was) {
    if (!keepGear(p)) { gears += 1; continue; }
    const f = safe(p.folder); if (Object.hasOwn(seen, f)) rec.seen[f] = seen[f]; if (f === p.folder) { rec.gears[s] = p; note(rec, tree, f); } else moveGear(rec, tree, s, p, f, by, at);
  }
  return { result: { vms: cut.vm.size, bms: cut.bm.size, ...(gears ? { gears } : {}) } };
}
const newest = (map, olds) => olds.reduce((a, k) => (!a || map[k].at > a.at ? map[k] : a), null);
/**
 * VM 넣기/옮기기 — items: [{ key, olds(이 VM 의 기록 키 전부 — forest.js recordKeys. 다 지우고 한 줄로 적는다), name, vc(그 VM 의 vCenter), home(그 vCenter 에서의 폴더 키) }]. vCenter 의 자리와 같으면 기록을 지운다(다시 vCenter 를 따른다).
 */
export function placeVms(d, tree, { vc, to, items }, { by, at }) {
  if (typeof to !== 'string' || !okTarget(tree, to)) return no(GONE, 404);
  let moved = 0; const rec = d.rec(vc);
  for (const x of items) {
    const olds = x.olds || []; const p = newest(d.vms, olds); const atHome = x.vc === vc && tree.placeKey(x.home ?? '') === to;
    if (olds.length < 2 && (p ? (p.vc === vc && tree.placeKey(p.folder) === to) : atHome)) continue;
    for (const k of olds) { d.rec(d.vms[k].vc); delete d.vms[k]; }
    if (!atHome) { d.vms[x.key] = { vc, folder: to, name: x.name, from: x.vc, at, by }; note(rec, tree, to); }
    moved += 1;
  }
  return { result: { moved, to: placeLabel(tree, to) } };
}
/** 물리 서버 넣기 — 한 서버는 한 폴더(다른 폴더에 있었으면 그쪽에서 빠진다). items: [{ key, olds, name, addr, vc(그 서버의 법인) }]. */
export function placeBms(d, tree, { vc, to, items }, { by, at }) {
  if (typeof to !== 'string' || !okTarget(tree, to)) return no(GONE, 404);
  if (to === '') return no('물리 서버는 폴더를 골라 넣어 주세요.');
  let moved = 0; const rec = d.rec(vc);
  for (const x of items) {
    const olds = x.olds || []; const p = newest(d.bms, olds);
    if (olds.length < 2 && p && p.vc === vc && tree.placeKey(p.folder) === to) continue;
    for (const k of olds) { d.rec(d.bms[k].vc); delete d.bms[k]; }
    d.bms[x.key] = { vc, folder: to, name: x.name, ...(x.addr ? { addr: true } : {}), from: x.vc, at, by }; note(rec, tree, to); moved += 1;
  }
  return { result: { moved, to: placeLabel(tree, to) } };
}
/**
 * 스토리지 · 네트워크 장비 넣기 — 다른 폴더에 넣어 둔 것은 그대로 둔다(결정 83). items: [{ key, name, addr }] · hand = 새로 적은 것 하나({ name, kind, model, memo }) · taken = 같은 법인 · 같은 묶음에 이미 있는 이름(gearFold).
 */
export function placeGears(d, tree, { vc, to, g, items = [], hand = null, taken = new Set() }, { by, at }) {
  if (!isGearSide(g)) return no('무엇을 넣을지 알 수 없습니다.');
  if (typeof to !== 'string' || !okTarget(tree, to)) return no(GONE, 404);
  if (to === '') return no('스토리지 · 네트워크 장비는 폴더를 골라 넣어 주세요.');
  const rec = d.rec(vc); const inHere = new Set(Object.values(rec.gears).filter((p) => tree.placeKey(p.folder) === to).map((p) => p.key)); let moved = 0; let word = null;
  if (hand) {
    const c = cleanHand(g, hand); if (c.error) return no(c.error);
    if (taken.has(gearFold(c.value.name))) return no(`${q(c.value.name, '은', '는')} 이미 있는 장비입니다. 위에서 찾아 고르십시오.`, 409, 'hand-dup');
    word = { key: newHandKey(), name: '' }; d.hands[word.key] = { ...c.value, at, by };
  }
  for (const x of word ? [...items, word] : items) {
    if (inHere.has(x.key)) continue; inHere.add(x.key);
    rec.gears[gearSlot(x.key, to)] = { g, key: x.key, folder: to, name: x.name, ...(x.addr ? { addr: true } : {}), at, by }; moved += 1;
  }
  if (moved) note(rec, tree, to);
  return { result: { moved, to: placeLabel(tree, to), ...(word ? { hand: true } : {}) } };
}
/** 그 폴더에서 빼기 — 지금 그 폴더에 놓인 것으로 가린다(가리키던 폴더가 없어져 위로 올라온 것도). 손으로 적은 장비가 마지막 자리에서 빠지면 적은 내용도 없어진다(저장소가 지운다 — store.js mutate). */
export function dropGears(d, tree, { vc, k, keys }) {
  const rec = d.rec(vc); const set = new Set(keys); let moved = 0; const names = []; const gone = new Set();
  for (const [s, p] of Object.entries(rec.gears)) if (set.has(p.key) && tree.placeKey(p.folder) === k) { if (!gone.has(p.key)) { gone.add(p.key); names.push(d.hands[p.key]?.name || p.name); moved += 1; } delete rec.gears[s]; }
  return moved ? { result: { moved, name: names[0], keys: [...gone] } } : no('폴더에서 뺄 장비를 찾지 못했습니다. 화면을 새로 고쳐 주세요.', 404);
}
/** 손으로 적은 내용 고치기 — 그 장비를 넣어 둔 모든 폴더에 함께 바뀐다(결정 96). vcs = 저장소의 vcs(어느 vCenter 에 놓였는가) · folders = 지금 보이는 자리의 수(기록 줄이 아니라 폴더 — 두 줄이 한 폴더로 모일 수 있다) · always = 이름을 새로 적었다(받은 이름을 그대로 두지 않았다): 이름을 가려 받은 계정이 적은 것이 우연히 원래 이름과 같아도 바뀐 것으로 남긴다('바뀐 것 없음' 이 곧 맞혔다는 답이 된다). */
export function editHand(d, { key, hand, vcs, folders = 0, taken = new Set(), always = false }, { by, at }) {
  const was = d.hands[key]; if (!was) return no('고칠 장비를 찾지 못했습니다. 화면을 새로 고쳐 주세요.', 404);
  const c = cleanHand(was.g, hand); if (c.error) return no(c.error);
  if (gearFold(c.value.name) !== gearFold(was.name) && taken.has(gearFold(c.value.name))) return no(`${q(c.value.name, '은', '는')} 이미 있는 장비입니다. 다른 이름을 적어 주세요.`, 409, 'hand-dup');
  for (const vc of handHomes(vcs, key)) d.rec(vc);
  if (always || ['name', 'kind', 'model', 'memo'].some((f) => (c.value[f] ?? '') !== (was[f] ?? ''))) d.hands[key] = { ...c.value, at, by };
  return { result: { name: c.value.name, folders } };
}
export function dropPlaces(map, keys) { let n = 0; for (const k of keys) if (map[k]) { delete map[k]; n += 1; } return { result: { moved: n } }; }
/**
 * 트리에 있는 겹침의 요약 — { groups: Map<폴더 키, 자리·이름>(같은 자리에 같은 이름이 둘 이상인 폴더만), top: 가장 깊은 단계, loops: 고리로 끊긴 폴더 }. 되돌리기 표에 둔다(트리를 붙들지 않게 글자 · 수만).
 *   수가 아니라 **어느 폴더끼리** 겹치는지를 견준다 — 수만 세면 그 사이 다른 폴더와 바꿔 겹친 것이 통과한다.
 */
export function clashOf(tree) {
  const all = new Map(); const groups = new Map(); const loops = new Set(); let top = 0; const h = new Map();
  const at = (n) => { let v = h.get(n.k); if (v === undefined) { const u = n.up === '' ? null : tree.nodes.get(n.up); h.set(n.k, 1); v = u ? at(u) + 1 : 1; h.set(n.k, v); } return v; };
  for (const n of tree.nodes.values()) {
    if (n.loop) loops.add(n.k);
    if (n.removed) continue;
    top = Math.max(top, at(n)); const g = `${n.up}\n${n.name}`; const first = all.get(g);
    if (first === undefined) all.set(g, n.k); else { groups.set(first, g); groups.set(n.k, g); }
  }
  return { groups, top, loops };
}
/** 새로 겹친 폴더 하나(없으면 null) — was 들 가운데 어디서도 같은 자리에 있지 않던 두 폴더가 한 자리에 같은 이름으로 모였다. */
function newPair(tree, now, was) {
  const by = new Map(); for (const [k, g] of now) { const l = by.get(g); if (l) l.push(k); else by.set(g, [k]); }
  const held = (a, b) => was.some((m) => m.has(a) && m.get(a) === m.get(b));
  for (const l of by.values()) {
    if (was.some((m) => m.has(l[0]) && l.every((k) => m.get(k) === m.get(l[0])))) continue;   // 전부터 한데 있던 무리 — 짝마다 볼 것 없다
    for (let i = 1; i < l.length; i += 1) for (let j = 0; j < i; j += 1) { const a = tree.nodes.get(l[i]); const b = tree.nodes.get(l[j]); if (!otherDc(a.up, a, b) && !held(l[i], l[j])) return a; }
  }
  return null;
}
/**
 * 되돌린 뒤의 트리에 **새로** 생긴 겹침이 있으면 까닭 글('' = 괜찮다) — 되돌리기는 그 자리의 값만 보므로, 그 사이 같은 이름의 폴더가 생겼거나 서로의 안으로 옮겨졌을 수 있다.
 *   vCenter 자체에 있던 겹침(데이터센터가 둘 등)은 그대로 둔다. before · after = overlayOf 의 결과 · vcTop = vCenter 원래 구조의 단계 수(32단계보다 깊은 vCenter 도 제자리로는 돌아간다).
 *   once = 되돌리려는 그 쓰기를 **하기 전** 트리의 clashOf — 그 쓰기가 없앤 겹침은 되돌리면 도로 생기는 것이 맞다(막으면 '모두 vCenter 모양으로' 를 무를 길이 없다).
 */
export function clashText(before, after, vcTop = 0, once = null) {
  const b = clashOf(before); const a = clashOf(after);
  const e = newPair(after, a.groups, once ? [b.groups, once.groups] : [b.groups]); if (e) return `되돌리면 ‘${placeLabel(after, e.up)}’ 안에 ${q(e.name, '이', '가')} 둘이 됩니다. 지금 있는 폴더의 이름을 바꾼 뒤 되돌려 주세요.`;
  if (a.top > MAX_DEPTH && a.top > Math.max(b.top, once?.top || 0, vcTop)) return `되돌리면 폴더가 ${MAX_DEPTH}단계를 넘습니다. 안에 넣은 폴더를 먼저 옮겨 주세요.`;
  for (const k of a.loops) if (!b.loops.has(k) && !once?.loops.has(k)) return `‘${after.nodes.get(k).name}’ 의 자리를 되돌리면 폴더가 자기 안에 들어가게 됩니다. 그 사이 옮긴 폴더의 자리를 먼저 되돌려 주세요.`;
  return '';
}
export { namePath };
