/**
 * keyvault/accountsView.js — 키볼트 ‘계정 — 법인 × 구분’ 탭의 셈 · 칸 모양 · 문구(순수 — React · api.js 를 import 하지 않는다). 시안 2판 ②(docs/design/key-vault/Vault.dc.html).
 *
 *  · 판정(쓰이는 계정 · 상태)은 서버가 한다(server/src/keyvault/view.js · adapters). 여기서는 받은 칸을 묶어 더하고 글로 옮기기만 한다.
 *  · 칸이 없다 = 그 법인에 그 구분의 대상이 없다(‘대상 없음’). 그 바탕을 못 읽었으면 ‘모름’ — 둘을 섞지 않는다. 일부만 읽은 합도 수로 말하지 않는다(귀띔에만 적는다).
 *  · 읽기는 했는데 아직 세지 못한 곳(서버 gaps — 목록을 받지 못한 vCenter · 엣지)도 그 법인 · 그 구분은 ‘모름’ 이다. 까닭은 귀띔에 적는다.
 *  · 대상이 없어도 구분 전체 계정은 걸려 있을 수 있다(서버 held) — ‘대상 없음’ 만 보이면 그 계정을 열 자리가 없다. 지운 법인(gone)의 계정도 같은 길로 연다.
 *  · 사용자 구분의 대상은 바탕인 기본 구분에도 함께 세어져 온다 — 법인의 합은 기본 구분만 더한다(두 번 세지 않게).
 */
import { AUTH_ORDER, ageText, agoText, authText, expiryText, featuresText, levelText, num, splitText, srcText, STATE, unit } from './kvText.js';

export const MODES = Object.freeze([['kind', '구분별'], ['type', '종류별 (VM · 베어메탈 · iDRAC · 네트워크)'], ['os', 'OS별 (Linux · Windows)']]);
const TYPES = Object.freeze([['vm', 'VM'], ['bm', '베어메탈'], ['idrac', 'iDRAC'], ['network', '네트워크 장비']]);
const OSES = Object.freeze([['linux', 'Linux'], ['windows', 'Windows']]);
const SUMS = Object.freeze(['total', 'covered', 'none', 'pending', 'unknown', 'edge', 'stopped', 'unverified']);
const zero = () => Object.fromEntries(SUMS.map((k) => [k, 0]));
const addTo = (sum, c) => { for (const k of SUMS) sum[k] += Number.isFinite(c?.[k]) ? c[k] : 0; return sum; };

const cellKey = (corp, kind) => `${corp}\n${kind}`;
export const indexCells = (cells) => new Map((cells || []).map((c) => [cellKey(c.corp, c.kind), c]));
/** 못 읽은 바탕 — 읽기 실패(errors)와 아직 볼 수 없는 것(missing). */
export const unreadFamilies = (view) => new Set([...Object.keys(view?.errors || {}), ...(view?.missing || [])]);
const kindsOf = (view) => view?.kinds || [];
const baseOfKey = (view, key) => kindsOf(view).find((k) => k.key === key)?.base || key;
const GAP_TEXT = '대상 목록을 다 받지 못했습니다';
/** 이 법인의 이 구분들 가운데 아직 세지 못한 곳의 까닭들(없으면 []). 사용자 구분은 바탕으로 본다. kindKeys null = 그 법인 전체. */
export function gapWhys(view, corp, kindKeys = null) {
  const gaps = (view?.gaps || []).filter((g) => g.corp === corp); if (!gaps.length) return [];
  const want = kindKeys && new Set(kindKeys.map((k) => baseOfKey(view, k)));
  return [...new Set(gaps.filter((g) => !want || (g.kinds || []).some((k) => want.has(k))).map((g) => g.why || GAP_TEXT))];
}
const WHY_MAX = 3;
/** 까닭 여럿을 한 줄로 — 많으면 셋만 적고 몇 곳이 더 있는지 말한다. */
export const whyText = (whys) => [...whys.slice(0, WHY_MAX), ...(whys.length > WHY_MAX ? [`그 밖 ${num(whys.length - WHY_MAX)}곳`] : [])].join(' · ');
/** 이 칸에 걸린 구분 전체 계정(대상이 0이어도 온다). 묶어 보기의 칸은 그 바탕을 따르는 사용자 구분의 것까지. kind = 눌렀을 때 열 구분. */
export function heldOf(view, corp, col) {
  const xs = (view?.held || []).filter((h) => h.corp === corp && h.n > 0 && (col.kinds.includes(h.kind) || (col.grouped && col.kinds.includes(baseOfKey(view, h.kind)))));
  return { n: xs.reduce((a, h) => a + h.n, 0), kind: (xs.find((h) => col.kinds.includes(h.kind)) || xs[0])?.kind || '' };
}
/** 그 법인에 걸린 구분 전체 계정의 수(모든 구분). */
export const heldInCorp = (view, corp) => (view?.held || []).reduce((a, h) => a + (h.corp === corp && h.n > 0 ? h.n : 0), 0);
const corpOf = (view, id) => (view?.corps || []).find((c) => c.id === id) || null;
/** 새 계정을 걸 수 없는 법인의 까닭(없으면 '') — 법인은 지웠는데 계정이 남아 줄이 있는 법인이다. */
export const goneCorpText = (view, id) => { const c = corpOf(view, id); return c?.gone ? `${c.name} 에는 새 계정을 걸 수 없습니다 — 남은 계정은 ‘열기’ 에서 지울 수 있습니다.` : ''; };
/** 목록에 보일 법인 — 응답의 법인에, 아직 세지 못한 곳만 있고 대상이 하나도 없어 빠진 자리(법인에 넣지 않은 vCenter)를 더한다. */
export function corpsOf(view) {
  const corps = view?.corps || []; const known = new Set(corps.map((c) => c.id)); const more = [];
  for (const g of view?.gaps || []) if (!known.has(g.corp)) { known.add(g.corp); more.push({ id: g.corp, name: g.corp || '법인에 넣지 않은 대상' }); }
  return more.length ? [...corps, ...more] : corps;
}
/** 법인을 모르는 대상의 이름 — 법인 등록부를 못 읽었으면 ‘넣지 않은 대상’ 이라고 단정하지 않는다. */
export const corpLabel = (view, id, name) => (id === '' && view?.corpsUnreadable ? '법인을 알 수 없는 대상' : name);

/* ── 법인 × 구분 현황 표 ─────────────────────────────────────────── */

/** 표의 열 — kinds: 더할 구분 키 · families: 그 바탕. 구분별은 숨긴 구분을 빼고, 묶어 보기는 기본 구분을 모두 더한다(숨기기는 화면에서만 빼는 것이라 수는 줄지 않는다). */
export function columnsOf(kinds, mode = 'kind') {
  const all = kinds || []; const base = all.filter((k) => !k.custom);
  const group = (id, label, xs) => ({ key: `${mode}:${id}`, label, custom: false, grouped: true, kinds: xs.map((k) => k.key), families: [...new Set(xs.map((k) => k.family))] });
  if (mode === 'type') return TYPES.map(([f, label]) => group(f, label, base.filter((k) => k.family === f))).filter((c) => c.kinds.length);
  if (mode === 'os') return OSES.map(([o, label]) => group(o, label, base.filter((k) => k.os === o))).filter((c) => c.kinds.length);
  return all.filter((k) => !k.hidden).map((k) => ({ key: k.key, label: k.name, custom: !!k.custom, grouped: false, kinds: [k.key], families: [k.family] }));
}

/** 막대 — 계정이 하나도 없으면 빨강(보이게 3%), 95% 부터 초록, 그 사이는 노랑. 엣지가 정하거나 못 읽은 것만 남았으면 흐리게(모자란 것이 아니다). */
export function barOf({ total, covered, none, pending }) {
  const pct = total > 0 ? (covered / total) * 100 : 0; const width = Math.max(3, Math.floor(pct));
  if (covered === 0 && none > 0) return { width, tone: 'bad' };
  if (covered === total || pct >= 95) return { width, tone: 'ok' };
  return { width, tone: none || pending ? 'warn' : 'muted' };
}
const breakdown = (c) => [`계정이 걸린 대상 ${unit(c.covered)}`, `계정 없음 ${unit(c.none)}`, c.pending && `승인 대기 ${unit(c.pending)}`, c.unknown && `모름 ${unit(c.unknown)}`, c.edge && `엣지에서 정함 ${unit(c.edge)}`, c.stopped && `정지 ${unit(c.stopped)}`, c.unverified && `미확인 ${unit(c.unverified)}`].filter(Boolean).join(' · ');
/**
 * 칸 하나의 모양. sort 는 ‘제목을 한 번 누르면 계정 없음이 많은 순’ 이 되게 빼기로 준다('' 은 언제나 뒤).
 * @returns {{shape:'count'|'held'|'none'|'dash'|'unknown', sort:string, title:string, held:number, sum?:object, bar?:{width,tone}}}
 */
export function cellOf(ix, corp, col, view) {
  const unread = unreadFamilies(view); const bad = col.families.filter((f) => unread.has(f));
  const sum = col.kinds.reduce((s, k) => addTo(s, ix.get(cellKey(corp, k))), zero());
  const whys = gapWhys(view, corp, col.kinds); const held = heldOf(view, corp, col).n; const why = whys.length ? `(${whyText(whys)})` : '';
  if (bad.length || whys.length) return { shape: 'unknown', sort: '', held, title: `${sum.total ? `대상 수를 다 읽지 못했습니다${why} — 읽은 것만 ${breakdown(sum)}` : `대상 수를 읽지 못했습니다${why}`}${held ? ` · 구분 전체 계정 ${unit(held, '개')}` : ''}` };
  if (!sum.total && held) return { shape: 'held', sort: '', held, title: `이 법인에 ${col.custom ? '이 구분에 넣은' : '이 종류의'} 대상은 없고, 구분 전체 계정 ${unit(held, '개')}가 걸려 있습니다` };
  if (!sum.total) return { shape: col.custom ? 'dash' : 'none', sort: '', held, title: `${col.custom ? '이 법인에는 이 구분에 넣은 대상이 없습니다' : '이 법인에 이 종류의 대상이 없습니다'}${view?.acctsUnreadable ? ' — 걸린 계정이 있는지는 읽지 못했습니다' : ''}` };
  return { shape: 'count', sum, held, bar: barOf(sum), sort: String(sum.none ? -sum.none : 0), title: `${breakdown(sum)} — 전체 ${unit(sum.total)}` };
}

/** 표의 최소 폭 — 법인 · 정지 열 + 구분마다. */
export const censusWidth = (cols) => 176 + cols * 100;
/** 표 아래 설명에 덧붙이는 말 — 보기에서 빠진 것을 말한다(조용히 빼지 않는다). hidden = 숨긴 기본 구분. */
export const censusExtra = (mode, hidden = []) => (mode === 'os' ? ' iDRAC · 네트워크 장비는 OS 로 나누지 않아 이 보기에 없습니다.' : mode === 'kind' && hidden.length ? ` 숨긴 구분(${hidden.map((k) => k.name).join(' · ')})은 열에서 뺐지만 ‘정지 · 미확인’ 과 법인의 수에는 들어 있습니다.` : '');

/** 법인 하나의 합(기본 구분만 — 숨긴 것도). whole: 대상이 있는데 계정이 하나도 없는 구분이 있다 · unread: 다 읽지 못한 구분이 있다(whys = 세지 못한 까닭). 세지 못한 곳이 있는 구분은 읽은 줄까지 더한다 — 읽은 정지를 숨기지 않는다. */
export function corpSum(view, ix, corp) {
  const unread = unreadFamilies(view); const sum = zero(); let whole = false;
  for (const k of view?.kinds || []) {
    if (k.custom || unread.has(k.family)) continue;
    const c = ix.get(cellKey(corp, k.key)); if (!c) continue;
    addTo(sum, c); if (c.none > 0 && !c.covered) whole = true;
  }
  const whys = gapWhys(view, corp); const lost = sum.unknown > 0 ? (view?.acctsUnreadable ? '키볼트 저장소를' : view?.corpsUnreadable ? '법인 목록을' : '') : ''; if (lost) whys.push(`${lost} 읽지 못해 물려받는 계정을 모름`);
  return { ...sum, whole, unread: whys.length > 0 || (view?.kinds || []).some((k) => !k.custom && unread.has(k.family)), whys, held: heldInCorp(view, corp) };
}
/** 왼쪽 법인 목록의 숫자(계정이 없는 대상 수) — 못 읽은 구분이 있으면 부분 합을 수로 말하지 않는다. */
export function gapChip(s) {
  if (s.unread) return { text: '모름', tone: 'muted', title: `다 읽지 못한 구분이 있습니다${s.whys?.length ? `(${whyText(s.whys)})` : ''} — 읽은 것에서 계정이 없는 대상 ${unit(s.none)}` };
  if (!s.total) return { text: '—', tone: 'muted', title: s.held ? `이 법인에 대상은 없고, 구분 전체 계정 ${unit(s.held, '개')}가 남아 있습니다` : '이 법인에 대상이 없습니다' };
  if (s.none) return { text: num(s.none), tone: s.whole ? 'bad' : 'warn', title: `계정이 없는 대상 ${unit(s.none)}${s.whole ? ' — 계정이 하나도 없는 구분이 있습니다' : ''}${s.unknown ? ` · 모름 ${unit(s.unknown)}` : ''}` };
  return s.unknown ? { text: '0', tone: 'muted', title: `계정이 없는 대상은 없습니다 — 다만 ${unit(s.unknown)}는 모름` } : { text: '0', tone: 'ok', title: '계정이 없는 대상은 없습니다' };
}
/** ‘정지 · 미확인’ 열 — 한 번 누르면 정지가 많은 순(같으면 미확인이 많은 순). */
export function stopCell(s) {
  const chips = [s.stopped && ['bad', `정지 ${num(s.stopped)}`], s.unverified && ['warn', `미확인 ${num(s.unverified)}`], s.unread && ['muted', '모름']].filter(Boolean);
  const rank = s.stopped * 1e6 + s.unverified; return { chips, sort: rank ? String(-rank) : s.unread ? '' : '0', title: s.unread ? `다 읽지 못한 구분이 있습니다${s.whys?.length ? `(${whyText(s.whys)})` : ''} — 그 구분의 정지 · 미확인은 더 있을 수 있습니다` : '' };
}

/* ── 맨 위 숫자 ───────────────────────────────────────────────────── */

/**
 * 맨 위 숫자 여섯 — 못 읽은 바탕이나 세지 못한 곳이 있으면 합을 말하지 않는다(null → ‘모름’). 읽은 만큼은 귀띔(title)에.
 * 구분 · 구분 전체 계정의 저장소를 못 읽으면 대상 수는 알지만 무엇이 걸렸는지는 모른다 — 전체만 말한다.
 * 오래 안 쓰인 계정은 구분 전체 계정과 서버마다의 계정에서 센다 — 저장소나 베어메탈 등록부를 못 읽으면 그 수도 부분이다.
 */
export function kpiOf(view) {
  const k = view?.kpi || {}; const fams = unreadFamilies(view); const partial = fams.size > 0 || (view?.gaps || []).length > 0;
  const at = (x) => (partial || !Number.isFinite(x) ? null : x); const idle = view?.acctsUnreadable || fams.has('bm') || !Number.isFinite(k.idle) ? null : k.idle;
  const has = (x) => (view?.acctsUnreadable ? null : at(x));
  return { total: at(k.total), covered: has(k.covered), none: has(k.none), unverified: has(k.unverified), stopped: has(k.stopped), pending: at(k.pending) || 0, unknown: at(k.unknown) || 0, edge: at(k.edge) || 0,
    idle, idleUnknown: idle == null ? 0 : k.idleUnknown || 0, partial, title: partial && k.total > 0 ? `다 읽지 못했습니다 — 읽은 것만 ${breakdown({ ...zero(), ...k })} · 전체 ${unit(k.total)}` : '' };
}
const NOTE_MAX = 3;
/** 세지 못한 곳을 말하는 한 줄('' = 없음) — ‘한국 › VM Linux · VM Windows — vCenter … 의 VM 목록을 아직 받지 못했습니다’. */
export function gapNote(view, corpName = (id) => id) {
  const gaps = view?.gaps || []; if (!gaps.length) return '';
  const name = (key) => kindsOf(view).find((k) => k.key === key)?.name || key; const xs = gaps.map((g) => `${corpName(g.corp)} › ${(g.kinds || []).map(name).join(' · ') || '전체'} — ${g.why || GAP_TEXT}`);
  return `아직 세지 못한 곳이 있어 그 칸과 위 숫자는 ‘모름’ 입니다. ${xs.slice(0, NOTE_MAX).join(' / ')}${xs.length > NOTE_MAX ? ` / 그 밖 ${num(xs.length - NOTE_MAX)}곳` : ''}`;
}

/* ── 고른 칸 ─────────────────────────────────────────────────────── */

/** 고른 칸이 지금 응답에 있는 것인지 보고 없으면 처음 칸(대상이 있는 첫 법인 · 그 법인에 대상이 있는 첫 구분). kind '' = 그 법인 전체. 법인이 없으면 null. */
export function pickSel(view, sel) {
  const corps = corpsOf(view); const kinds = view?.kinds || []; if (!corps.length || !kinds.length) return null;
  const has = new Set((view.cells || []).filter((c) => c.total > 0).map((c) => cellKey(c.corp, c.kind))); const held = new Set((view.held || []).filter((h) => h.n > 0).map((h) => cellKey(h.corp, h.kind)));
  const corp = sel && corps.some((c) => c.id === sel.corp) ? sel.corp : (corps.find((c) => kinds.some((k) => has.has(cellKey(c.id, k.key)))) || corps[0]).id;
  if (sel && (sel.kind === '' || kinds.some((k) => k.key === sel.kind))) return { corp, kind: sel.kind };
  const shown = kinds.filter((k) => !k.hidden); const pool = shown.length ? shown : kinds;
  return { corp, kind: (pool.find((k) => has.has(cellKey(corp, k.key))) || pool.find((k) => held.has(cellKey(corp, k.key))) || pool[0]).key };
}
/** 표의 칸을 눌렀을 때 열 구분 — 묶어 보기의 칸은 구분 여럿이라 계정 없는 대상이 가장 많은 구분을 연다(같으면 앞의 것). 대상이 없으면 계정이 걸린 구분. */
export function kindOfCell(ix, corp, col, view = null) {
  let best = heldOf(view, corp, col).kind || col.kinds[0]; let top = -1;
  for (const k of col.kinds) { const c = ix.get(cellKey(corp, k)); if (c?.total && c.none > top) { best = k; top = c.none; } }
  return best;
}
/** 고른 칸이 이 열인가 — 묶어 보기에서는 사용자 구분도 바탕인 기본 구분의 열이다. */
export function isCellOn(sel, corp, col, kinds) {
  if (!sel || !sel.kind || sel.corp !== corp) return false;
  if (col.kinds.includes(sel.kind)) return true;
  const k = (kinds || []).find((x) => x.key === sel.kind); return col.grouped && !!k?.custom && col.kinds.includes(k.base);
}
/** 구분 단추의 수 — 그 법인의 대상 수(다 읽지 못했으면 ‘모름’ · 대상은 없고 계정만 있으면 ‘계정 N개’ · 없으면 ‘없음’). */
export function kindCount(ix, corp, kind, view) {
  if (unreadFamilies(view).has(kind.family) || gapWhys(view, corp, [kind.key]).length) return '모름';
  const c = ix.get(cellKey(corp, kind.key)); if (c?.total) return num(c.total);
  const n = heldOf(view, corp, { kinds: [kind.key] }).n; return n ? `계정 ${unit(n, '개')}` : '없음';
}
export const CORP_FOLD = 8;
/** 왼쪽 법인 목록 — 찾는 글자가 있으면 맞는 것 모두, 없으면 앞의 몇 개와 고른 법인만(나머지는 접어 둔다). 하나만 남으면 접지 않는다. */
export function corpList(corps, { q = '', open = false, sel = null, max = CORP_FOLD } = {}) {
  const word = q.trim().toLowerCase(); const all = corps || [];
  if (word) return { items: all.filter((c) => c.name.toLowerCase().includes(word) || c.id.toLowerCase().includes(word)), rest: 0 };
  if (open || all.length <= max + 1) return { items: all, rest: 0 };
  const items = all.filter((c, i) => i < max || c.id === sel); return { items, rest: all.length - items.length };
}

/* ── 고른 칸에서 못 읽은 것 ───────────────────────────────────────── */

/**
 * 고른 칸의 계정 · 대상을 다 읽었는가 — 비어 보일 때 ‘없습니다’ 라고 해도 되는지는 여기서만 정한다.
 *  · 바탕을 못 읽음 · 묶음을 못 읽음 · 세지 못한 곳 → 대상도 계정도 모자랄 수 있다(대상 전용 계정은 대상에서 센다).
 *  · 구분 · 구분 전체 계정 저장소를 못 읽음 · 법인 목록을 못 읽음 → 대상은 보이지만 걸린 계정을 모른다.
 * @returns {{accounts:boolean, targets:boolean, notes:string[]}} notes = 표 위에 적을 말
 */
export function scopeUnread(view, scope, kind) {
  const broken = kind ? (scope?.error ? [scope.error] : []) : Object.values(scope?.errors || {}); const gap = scope?.gap || []; const accts = scope?.acctsUnreadable || null; const lostCorp = scope?.corp === '' && !!view?.corpsUnreadable;
  const notes = [...broken.map((e) => `${e.reason} ${unreadNote(kind, scope)}`), ...gap.map((w) => `${w} — 그곳의 대상은 아래에 없습니다(모름).`)];
  if (accts) notes.push(`${String(accts.reason || '키볼트 저장소를 읽지 못했습니다.').split('. ')[0].replace(/\.$/, '')}. 구분 전체 계정과 사용자 구분은 ‘모름’ 입니다 — 할 일은 맨 위 ‘저장 방식’ 칸에 있습니다.`);   // 되살리는 방법은 길어서 맨 위에 한 번만
  if (scope?.groupsUnreadable) notes.push('묶음에 건 계정을 읽지 못했습니다 — 아래에 없는 계정이 있을 수 있습니다(모름).');
  if (lostCorp) notes.push('법인 목록을 읽지 못해 어느 법인의 대상인지 모릅니다 — 법인마다 걸어 둔 계정은 여기에 보이지 않습니다.');
  const targets = broken.length > 0 || gap.length > 0; return { accounts: targets || !!accts || !!scope?.groupsUnreadable || lostCorp, targets, notes: [...new Set(notes)] };
}
export const noAccountsText = (unread, kind) => (unread ? '모름 — 다 읽지 못했습니다.' : `이 ${kind ? '구분' : '법인'}에 걸린 계정이 없습니다.`);
export const noTargetsText = (unread, kind, filtered) => (unread ? '모름 — 대상 목록을 다 읽지 못했습니다.' : filtered ? '조건에 맞는 대상이 없습니다.' : `이 법인에 ${kind ? '이 구분의 ' : ''}대상이 없습니다.`);
/** 표에 그릴 법인이 없을 때 — 못 읽은 것과 만들지 않은 것은 다르다. */
export const noCorpsText = (view) => (view?.corpsUnreadable ? '법인 목록을 읽지 못했습니다 — 어떤 법인이 있는지 모릅니다.' : '등록된 법인이 없습니다 — 법인을 먼저 만들고 vCenter 를 넣으면 여기에 보입니다.');

/* ── 정지된 구분 전체 계정 — 한 대로 다시 확인 · 정지 풀기 ────────── */

/** 구분 전체 계정(키볼트의 것)인가 — 묶음에 건 공통 계정은 ‘서버 접속’ 화면이 다룬다. */
export const isVaultAcct = (a) => (a?.level === 'base' || a?.level === 'kind') && String(a.acct || '').startsWith('kv_');
const usesAcct = (a, r) => r.acct === a.acct && r.level === a.level && !r.split;   // 이 서버만의 비밀번호로 붙는 서버는 그 계정의 비밀번호를 쓰지 않는다 — 한 대로 확인해도 이 계정의 것이 아니다
/** 사람이 풀 것이 있는가 — 계정이 정지됐거나, 이 계정이 어느 대상에서 거부됐다. */
export const needsRetry = (a, rows = []) => isVaultAcct(a) && (a.state === 'stopped' || rows.some((r) => usesAcct(a, r) && r.state === 'rejected'));
/** 다시 확인할 수 있는 서버 — 이 계정을 쓰고 이 포탈이 직접 붙는 베어메탈(승인 전 · 엣지가 수집하는 것은 서버가 거절한다). 거부된 것이 먼저. */
export function retryTargets(a, rows = []) {
  const m = new Map(); for (const r of rows) if (usesAcct(a, r) && !r.edge && r.state !== 'pending' && /^bm:/.test(r.ref)) m.set(r.ref, { id: r.ref.slice(3), name: r.name || r.ref, addr: r.addr || '', bad: r.state === 'rejected' });
  return [...m.values()].sort((x, y) => Number(y.bad) - Number(x.bad));
}
/** 서버의 답을 한 줄로 — 키로 붙어 정지를 풀지 못한 것은 성공으로 칠하지 않는다. */
export function retryText(what, r, who) {
  const name = who || '이 계정';
  if (what === 'resume') return { tone: 'ok', text: r?.already ? `‘${name}’ 은(는) 이미 정지가 풀려 있습니다.` : `‘${name}’ 의 정지를 풀었습니다 — 다음 수집부터 이 계정으로 접속합니다.` };
  if (r?.keptStop) return { tone: 'warn', text: `${r.server} 에서 로그인됨 — ${r.reason}` };
  return { tone: 'ok', text: `‘${name}’ — ${r?.server || '그 서버'} 에서 로그인됨${r?.resumed ? ' · 계정 정지를 풀었습니다' : ''}.` };
}

/* ── 이 구분에 걸린 계정 ─────────────────────────────────────────── */

/** 비밀번호 없이 쓰는 VM 게스트 계정 — 계정은 있는데 인증 칸이 비어 온다(vm 어댑터). ‘모름’ 이 아니다. */
export const isBare = (r) => !!r?.level && !r.auth && !!r.who && /^vm:/.test(r.ref || '');
export const rowAuth = (r) => (isBare(r) ? '빈 비밀번호' : authText(r?.auth));
/**
 * ‘대상 전용’ 한 줄 — 계정은 대상마다 하나씩이라 모아서 말한다: ‘14개 · 비밀번호 11 · SSH 키 3 · 계정마다 다름’.
 * a = /scope 의 level 'target' 줄 · rows = 같은 응답의 대상 줄(인증을 모르는 것에서 빈 비밀번호를 가른다).
 */
export function ownLine(a, rows = [], now = Date.now()) {
  const soon = expiryText(a?.expires, now); const exp = soon && { tone: soon.tone, text: a.expiring > 1 ? `${soon.text} · 만료 가까움 ${num(a.expiring)}개` : soon.text };
  const by = a?.byAuth || {}; const other = Object.keys(by).filter((k) => !AUTH_ORDER.includes(k)).reduce((s, k) => s + (by[k] || 0), 0);
  const bare = Math.min(other, rows.filter((r) => r.level === 'target' && isBare(r)).length);
  const auth = [...AUTH_ORDER.map((k) => [authText(k), by[k]]), ['빈 비밀번호', bare], ['모름', other - bare]].filter(([, n]) => n > 0).map(([t, n]) => `${t} ${num(n)}`).join(' · ') || '—';
  const chips = [a?.stopped && ['bad', `정지 ${num(a.stopped)}`], a?.unverified && ['warn', `미확인 ${num(a.unverified)}`], a?.unknown && ['muted', `모름 ${num(a.unknown)}`]].filter(Boolean);
  return { count: unit(a?.n, '개'), auth, features: '계정마다 다름', uses: unit(a?.uses), exp, chips: chips.length ? chips : [['ok', STATE.ok.t]], text: [unit(a?.n, '개'), auth, '계정마다 다름'].join(' · ') };
}
/** 묶음 계정의 OS 표시 — 바탕이 하나로 정해져 있어 그 OS 에만 건 것만 적는다. */
const OS_TEXT = { linux: 'Linux 만', windows: 'Windows 만' };
export const groupTitle = (a) => `묶음 ${a?.group || a?.groupId || ''}`.trim();
export const groupOs = (a) => OS_TEXT[a?.os] || '';
/** 계정 줄의 순서 — 시안 ②: 구분 전체 → 사용자 구분 → 묶음(쓰는 대상이 많은 순) → 대상 전용. */
const LEVEL_ORDER = { base: 0, kind: 1, group: 2, target: 3 };
export const orderAccounts = (accounts) => (accounts || []).map((a, i) => ({ a, i })).sort((x, y) => ((LEVEL_ORDER[x.a.level] ?? 9) - (LEVEL_ORDER[y.a.level] ?? 9)) || (x.a.level === 'group' ? (y.a.uses || 0) - (x.a.uses || 0) : 0) || (x.i - y.i)).map((x) => x.a);
/** ‘범위’ 칸의 둘째 줄 — 법인 전체를 볼 때는 어느 구분의 것인지도 적는다. */
export const accountSub = (a, kind, nameOf = (k) => k) => [a.level !== 'kind' && kind !== a.kind && nameOf(a.kind), a.level === 'group' && groupOs(a), a.level === 'group' && a.name && a.name !== a.who && `공통 계정 ‘${a.name}’`].filter(Boolean).join(' · ');
/** 키의 둘째 줄 — ‘ed25519 · 키 암호 있음’. 키 암호가 있는지 응답에 없으면 말하지 않는다. */
export const keyLine = (a) => [a?.keyType, a?.keyHasPassphrase === true && '키 암호 있음'].filter(Boolean).join(' · ');
/** 계정 상태 아래의 까닭 — 서버가 준 까닭이 먼저, 정지면 언제 · 어디서. */
export function accountWhy(a, now) {
  if (a?.why) return a.why;
  if (a?.missing) return '이 계정이 목록에 없습니다';
  if (a?.bad) return '저장된 값을 풀지 못했습니다';
  if (a?.state !== 'stopped') return '';
  return [a.stoppedAt && agoText(a.stoppedAt, now), a.stoppedOn && `${a.stoppedOn} 에서 거부`].filter(Boolean).join(' · ');
}
/** ‘열기’ 가 폼에 넘기는 처음 값 — 고칠 계정과 그 자리. */
export const accountPrefill = (a, corp) => ({ corp, kind: a.kind, scope: a.level === 'group' ? 'group' : 'kind', ...(a.level === 'group' ? { groupId: a.groupId } : {}), account: a });

/* ── 대상 표 ─────────────────────────────────────────────────────── */

/** 못 읽은 바탕이 있을 때의 말 — 등록부 하나만 못 읽어 읽은 줄이 함께 오기도 한다(네트워크 장비). 읽은 것이 있으면 ‘읽은 것만’ 이라고 말한다. */
export const unreadNote = (kind, scope) => {
  const some = !!(scope?.rows?.length || scope?.accounts?.length);
  if (!kind) return '그 종류는 읽은 것만 아래에 있습니다 — 나머지는 ‘모름’ 입니다.';
  return some ? '아래는 읽은 것만입니다 — 나머지는 ‘모름’ 입니다.' : '이 구분의 계정과 대상은 ‘모름’ 입니다.';
};
/** 대상 표의 제목 수 — 못 읽은 것이 있으면 부분 합을 전체처럼 말하지 않는다. */
export const targetsText = (scope, unread) => (!unread ? unit(scope?.targets) : scope?.targets > 0 ? `모름(읽은 것 ${unit(scope.targets)})` : '모름');

/** 줄의 열쇠 — 한 대상에 계정이 둘이면 두 줄이다. */
export const rowKey = (r) => `${r.ref}|${r.level}|${r.acct}`;
export const targetCount = (rows) => new Set((rows || []).map((r) => r.ref)).size;

const sourceKey = (r) => (r.level === 'target' ? 'target' : !r.level ? 'none' : `${r.level}|${r.acct}|${r.level === 'group' ? r.groupId : r.level === 'kind' ? r.kind : r.base}`);
const SOURCE_ORDER = { base: 0, kind: 1, group: 2, target: 3, none: 4 };
/** ‘어느 계정을 쓰나’ 의 선택지 — 여럿이 함께 쓰는 계정은 하나씩, 대상 전용은 한데. @returns {{value,label,n}[]} */
export function sourceOptions(rows, nameOf = (k) => k) {
  const m = new Map();
  for (const r of rows || []) {
    const v = sourceKey(r); const x = m.get(v); if (x) { x.n += 1; continue; }
    m.set(v, { value: v, n: 1, o: SOURCE_ORDER[v === 'target' || v === 'none' ? v : r.level] ?? 9, label: v === 'target' ? '대상 전용' : v === 'none' ? '쓰는 계정 없음' : `${r.who || '이름 모름'} — ${levelText(r, nameOf(r.kind))}` });
  }
  return [...m.values()].sort((a, b) => a.o - b.o || b.n - a.n).map(({ value, label, n }) => ({ value, label, n }));
}
/** 봐야 할 것이 먼저 — 상태 열의 정렬과 고르기의 순서. */
export const STATE_ORDER = Object.freeze(['stopped', 'rejected', 'unknown', 'none', 'pending', 'unverified', 'edge', 'ok']);
const stateRank = (s) => { const i = STATE_ORDER.indexOf(s); return i < 0 ? STATE_ORDER.indexOf('unknown') : i; };
/** ‘대상 전용’ 줄의 상태 정렬 — 가장 급한 것 하나로. */
export const ownRank = (a) => String(stateRank(a?.stopped ? 'stopped' : a?.unknown ? 'unknown' : a?.unverified ? 'unverified' : 'ok'));
export function stateOptions(rows) {
  const n = new Map(); for (const r of rows || []) { const s = STATE[r.state] ? r.state : 'unknown'; n.set(s, (n.get(s) || 0) + 1); }
  return STATE_ORDER.filter((s) => n.has(s)).map((s) => ({ value: s, label: STATE[s].t, n: n.get(s) }));
}
export const stateLabel = (s) => (STATE[s] || STATE.unknown).t;
/** 고른 값이 선택지에서 사라졌으면(다시 읽은 뒤) 그대로 두되 0 으로 보인다 — 조용히 ‘전체’ 로 바뀌면 다른 목록을 보게 된다. */
export const keepOption = (options, value, label) => (!value || options.some((o) => o.value === value) ? options : [...options, { value, label, n: 0 }]);
export const EMPTY_FILTER = Object.freeze({ state: '', source: '', q: '' });
export const isFiltered = (f) => !!(f?.state || f?.source || f?.q?.trim());
export function filterRows(rows, { state = '', source = '', q = '' } = {}) {
  const word = q.trim().toLowerCase(); const has = (v) => String(v ?? '').toLowerCase().includes(word);
  return (rows || []).filter((r) => (!state || (STATE[r.state] ? r.state : 'unknown') === state) && (!source || sourceKey(r) === source) && (!word || has(r.name) || has(r.addr) || has(r.who)));
}

/** ‘어느 범위의 계정인가’ — text 뒤에 only(일부 기능에만) · edge(엣지 수집) 가 붙는다. */
export function rangeOf(r, { kindName = '', catalog = [] } = {}) {
  const own = r?.level === 'target'; const some = own && Array.isArray(r.features);
  return { text: `${levelText(r, kindName)}${own && r.sharedName ? ` · 공통 계정 ‘${r.sharedName}’` : ''}${own && srcText(r) ? ` · ${srcText(r)}` : ''}`, split: splitText(r), only: !some ? '' : r.features.length ? `${featuresText(r.features, catalog)}에만` : '쓰는 기능 없음', edge: r?.edge || '' };
}
/** 대상 줄의 값 나이 — 승인 전에는 아직 이 서버의 값이 아니다(시안 ② 의 ‘승인 대기’ 줄). */
export const rowAge = (r, now) => (r?.state === 'pending' ? '—' : ageText(r, now));
/** 열마다의 정렬 기준(STable data-sort). 모르는 것은 '' — 방향과 상관없이 뒤로 간다. */
export function rowSort(r, { kindName = '', now = Date.now() } = {}) {
  const at = Number.isFinite(r.setAt) && r.setAt > 0 ? r.setAt : Number.isFinite(r.setSince) && r.setSince > 0 ? r.setSince : 0;
  return {
    name: r.name || '', kind: kindName || r.kind || '', who: r.who || '', auth: r.auth || isBare(r) ? rowAuth(r) : '', range: r.level ? levelText(r, kindName) : '',
    state: String(stateRank(r.state)), last: r.lastOkAt > 0 ? String(r.lastOkAt) : '', age: at && r.state !== 'pending' ? String(Math.max(0, now - at)) : '',
  };
}
export const lastOk = (r, now) => agoText(r?.lastOkAt, now);
export const ROW_LIMIT = 300;
/** 표의 상한 안내 — 다 그렸으면 ''. 정렬은 자르기 전에 하므로(STable limit) 제목을 누르면 전체에서 앞의 줄이 다시 골라진다. */
export const limitNote = (total, limit = ROW_LIMIT) => (limit > 0 && total > limit ? `${num(total)}줄 가운데 앞 ${num(limit)}줄만 그렸습니다 — 제목을 누르면 전체를 정렬한 앞 ${num(limit)}줄이 됩니다. ‘모두 고르기’ 는 그린 줄만 고릅니다.` : '');

/* ── 같은 법인의 다른 구분 ───────────────────────────────────────── */

/** 카드로 보일 구분(셋까지) — 지금 구분과 다른 종류를 종류마다 하나씩 먼저, 모자라면 나머지에서. 대상이나 계정이 있거나 못 읽은 것만. */
export function siblingKinds(view, ix, { corp, kind }, max = 3) {
  const kinds = view?.kinds || []; const cur = kinds.find((k) => k.key === kind); if (!cur) return [];
  const unread = unreadFamilies(view); const pool = kinds.filter((k) => !k.hidden && k.key !== kind && (unread.has(k.family) || ix.get(cellKey(corp, k.key))?.total > 0 || gapWhys(view, corp, [k.key]).length > 0 || heldOf(view, corp, { kinds: [k.key] }).n > 0));
  const out = []; const fams = new Set([cur.family]);
  for (const k of pool) if (!k.custom && !fams.has(k.family)) { fams.add(k.family); out.push(k); }
  for (const k of pool) if (!out.includes(k)) out.push(k);
  return out.slice(0, max);
}
const OWN_WORD = { vm: 'VM 전용', bm: '서버 전용', idrac: '장비 전용', network: '장비 전용' };
const FOOT = {
  vm: '접속은 VMware Tools 게스트 작업이 먼저이고, 막히는 VM 만 SSH 로 붙습니다(지금 설정 그대로).',
  idrac: '입력할 때 제조사 기본값(root 와 널리 알려진 초기 비밀번호)이면 저장 전에 경고합니다.',
  network: '이더넷 스위치는 CVP 서버 계정 하나로 봅니다 — 스위치마다 계정을 넣지 않습니다(지금 수집 방식).',
  bm: '기본 계정이 있어도 새 서버에는 사람이 승인하기 전까지 쓰지 않습니다.',
};
export const siblingFoot = (family) => FOOT[family] || '';
/** 네트워크 장비의 종류 — 등록부가 둘(CVP 서버 · SAN 스위치)이다. 서버가 준 종류(sub)로 말한다. */
const deviceOf = (r) => (r.sub === 'CVP' ? 'CVP 서버' : r.sub || '장비');
const MAX_GROUPS = 3;
/**
 * 카드 하나의 줄들 — scope: 그 법인 전체(kind '')의 /scope 응답. { b: 굵은 말, t: 뒤의 말, who?: 계정 이름(고정폭), after?: 계정 이름 뒤의 말 }.
 * 못 읽은 바탕이면 null(카드는 ‘모름’). 세지 못한 곳만 있으면 읽은 줄을 적고 모자란 것을 끝에 말한다(그때는 ‘없음’ 이라고 하지 않는다).
 */
export function siblingLines(view, scope, kind) {
  if (unreadFamilies(view).has(kind.family) || scope?.errors?.[kind.family]) return null;
  const mine = (x) => x.kind === kind.key || x.base === kind.key; const rows = (scope?.rows || []).filter(mine); const lines = [];
  const accts = (scope?.accounts || []).filter((a) => a.level !== 'target' && a.kind === kind.key); const kinds = view?.kinds || [];
  for (const a of accts.filter((x) => x.level === 'base' || x.level === 'kind')) lines.push({ b: a.level === 'kind' ? `${a.kindName || kind.name} 계정` : '기본 계정', who: a.who || '이름 모름', after: ` · ${authText(a.auth)} · ${unit(a.uses)}` });
  for (const c of kinds.filter((k) => k.custom && k.base === kind.key)) for (const a of (scope?.accounts || []).filter((x) => x.level === 'kind' && x.kind === c.key)) lines.push({ b: c.name, t: '(사용자 구분) — ', who: a.who || '이름 모름', after: ` · ${authText(a.auth)} · ${unit(a.uses)}` });
  const groups = accts.filter((x) => x.level === 'group').sort((a, b) => (b.uses || 0) - (a.uses || 0));
  for (const g of groups.slice(0, MAX_GROUPS)) lines.push({ b: '묶음', t: `${g.group || g.groupId} — `, who: g.who || '이름 모름', after: ` · ${authText(g.auth)} · ${unit(g.uses)}` });
  if (groups.length > MAX_GROUPS) lines.push({ b: `그 밖 묶음 ${num(groups.length - MAX_GROUPS)}개`, t: unit(groups.slice(MAX_GROUPS).reduce((s, g) => s + (g.uses || 0), 0)) });
  if (scope?.groupsUnreadable) lines.push({ b: '묶음', t: '모름 — 읽지 못한 묶음이 있습니다' });
  if (scope?.acctsUnreadable && kind.family === 'bm') lines.push({ b: '구분 전체 계정', t: '모름 — 저장소를 읽지 못했습니다' });
  const own = rows.filter((r) => r.level === 'target'); const whys = gapWhys(view, scope?.corp ?? '', [kind.key]);
  if (kind.family === 'network') {   // 장비가 원래 하나씩 계정을 갖는다 — 종류마다 대수와 인증(계정 이름은 모두 같을 때만)
    const by = new Map(); for (const r of own) { const d = deviceOf(r); if (!by.has(d)) by.set(d, []); by.get(d).push(r); }
    for (const [d, xs] of by) { const who = xs.every((r) => r.who === xs[0].who) ? xs[0].who : ''; const auths = [...new Set(xs.map((r) => authText(r.auth)))].join(' · '); lines.push({ b: d, t: `${unit(targetCount(xs))} — ${who ? '' : auths}`, ...(who ? { who, after: ` · ${auths}` } : {}) }); }
  } else if (own.length || !whys.length) lines.push({ b: OWN_WORD[kind.family] || '대상 전용', t: own.length ? `${unit(targetCount(own))}${own.some(isBare) ? ` (${unit(targetCount(own.filter(isBare)))}는 빈 비밀번호 계정)` : ''}` : '없음' });
  for (const [s, word] of [['none', '계정 없음'], ['pending', '승인 대기'], ['unknown', '모름'], ['edge', '엣지에서 정함']]) {
    const xs = rows.filter((r) => r.state === s); if (!xs.length) continue;
    const whys = new Set(xs.map((r) => r.why || '')); const why = whys.size === 1 ? [...whys][0] : ''; lines.push({ b: word, t: `${unit(targetCount(xs))}${why ? ` — ${why}` : ''}` });
  }
  if (whys.length) lines.push({ b: '모름', t: whyText(whys) });
  return lines;
}
