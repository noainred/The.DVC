/** 서비스 인벤토리 설정의 순수 계산 · 글(시안 화면 3 · 5 · 7). 트리 규칙(같은 이름 · 32단계 · 자기 자신)은 서버가 정한다 — 여기서 다시 판정하지 않는다. */
import { indexTree, ancestorsOf, int, STATE_TEXT } from './svcTreeText.js';

// ───────── 조사 ─────────
const DIGIT = ['', 'l', '', 'n', '', '', 'n', 'l', 'l', ''];   // 끝 숫자를 읽은 소리 — 영(ㅇ)은 아래에서 따로
/** 끝소리: '' 받침 없음 · 'l' ㄹ 받침 · 'n' 그 밖의 받침. 영문은 읽는 소리를 어림한다(Backup → 업 · Network → 크 · Storage → 지). */
export function tailOf(word) {
  const w = String(word || '').slice(-200).replace(/[^0-9A-Za-z\uac00-\ud7a3]+$/u, '').slice(-24); if (!w) return ''; const c = w[w.length - 1];
  if (c >= '\uac00' && c <= '\ud7a3') { const j = (c.charCodeAt(0) - 0xac00) % 28; return j === 0 ? '' : j === 8 ? 'l' : 'n'; }
  if (c >= '0' && c <= '9') return c === '0' ? 'n' : DIGIT[Number(c)];
  const letters = /[A-Za-z]+$/.exec(w)[0];
  if (letters.length === 1 || letters === letters.toUpperCase()) return c === 'L' || c === 'l' || c === 'R' || c === 'r' ? 'l' : /[MNmn]/.test(c) ? 'n' : '';   // 한 글자씩 읽는 말(DB · VDI)
  const s = letters.toLowerCase(); const last = s[s.length - 1]; const prev = s[s.length - 2];
  if (last === 'e' && /[lmn]/.test(prev)) return prev === 'l' ? 'l' : 'n';   // File · Time · Machine
  if (last === 'l') return 'l'; if (last === 'm' || last === 'n' || s.endsWith('ng')) return 'n';
  if (/[pbtk]/.test(last) && (/[aeiou]/.test(prev) || prev === last || s.endsWith('ck'))) return 'n';   // Web · Net · App · Stack
  return '';
}
/** 조사 붙이기 — josa('10.Backup', '을', '를') → '을'. '으로/로' 는 ㄹ 받침이면 '로'. */
export function josa(word, withTail, noTail) { const t = tailOf(word); return !t || (t === 'l' && withTail === '으로') ? noTail : withTail; }
export const q = (name, a, b) => `‘${name}’${a ? ` ${josa(name, a, b)}` : ''}`;

// ───────── 폴더 구조 ─────────
/** 설정 응답 → 본 화면과 같은 색인. 줄의 수 · 표시는 n.s(뿌리는 응답의 vCenter 한 벌 그대로). */
export function indexSettings(data) {
  const tree = indexTree({ vcs: (data?.vcs || []).map((v) => ({ ...v, s: { v: [v.v] }, rows: (v.rows || []).map((r) => ({ k: r.k, p: r.p, d: r.d, n: r.n, dc: r.dc, s: r })) })) });
  for (const id of tree.roots) { const n = tree.nodes.get(id); n.s = n.root; }
  return tree;
}
/** 줄에 붙는 이름표 — vCenter 와 다르게 해 둔 것만. */
export function tagsOf(s) { return [s.was !== undefined ? '이름 바꿈' : '', s.moved ? '옮김' : '', s.hidden ? '뺌' : '', s.portal ? '포탈' : ''].filter(Boolean); }
const changed = (s) => s.was !== undefined || s.moved || s.hidden || s.portal || s.put;
/** 추리기 — 이름 찾기(word)와 단추(mode: 'changed' 바꾼 곳 · 'hidden' 뺀 폴더). 둘 다 없으면 null. 맞는 줄과 그 위 폴더를 남긴다. */
export function filterSettings(tree, word, mode) {
  const w = String(word || '').trim().toLowerCase(); if (!w && !mode) return null; const hit = new Set();
  for (const n of tree.nodes.values()) if ((!w || n.n.toLowerCase().includes(w)) && (!mode || (n.root ? mode === 'changed' && n.s.put : mode === 'hidden' ? n.s.hidden : changed(n.s)))) hit.add(n.id);
  const keep = new Set(hit); for (const id of hit) for (const a of ancestorsOf(tree, id)) keep.add(a);
  return { hit, keep };
}
/** 지금 그릴 줄 — 펼친 것만. 추리는 중이면 남은 줄은 펼쳐 두고, 그때 접은 것은 closed 로 따로 기억한다. roots = 그릴 뿌리(옮기기 창은 그 vCenter 하나). */
export function settingRows(tree, { opened, found = null, closed = null, roots = tree.roots }) {
  const out = [];
  const walk = (ids) => { for (const id of ids) { if (found && !found.keep.has(id)) continue; const ch = (tree.kids.get(id) || []).filter((x) => !found || found.keep.has(x)); const open = ch.length > 0 && (found ? !closed?.has(id) : opened.has(id)); out.push({ n: tree.nodes.get(id), kids: ch.length, open }); if (open) walk(ch); } };
  walk(roots); return out;
}
/** 자기 자신과 그 하위 폴더. */
export function selfAndUnder(tree, id) { const out = new Set([id]); const st = [id]; while (st.length) for (const c of tree.kids.get(st.pop()) || []) if (!out.has(c)) { out.add(c); st.push(c); } return out; }
export const countHidden = (tree) => { let n = 0; for (const x of tree.nodes.values()) if (!x.root && x.s.hidden) n += 1; return n; };
/** 그 폴더를 가리는 위 폴더의 이름(위에서 뺀 폴더가 있을 때). */
export function hiddenAbove(tree, id) { for (const a of ancestorsOf(tree, id)) { const n = tree.nodes.get(a); if (!n.root && n.s.hidden) return n.n; } return ''; }
/** 위 폴더를 부르는 말 — 뿌리면 '맨 위'. */
export const upName = (tree, n) => { const u = tree.nodes.get(n.p); return !u || u.root ? '' : u.n; };
export const whereLabel = (name) => (name ? `${name} 아래` : '맨 위');

/** '안의 VM 4대 · 물리 서버 2대' 의 뒷부분 — 0 인 것은 말하지 않는다. 아무것도 없으면 ''. */
export const insideText = (vm, bm, folders = 0) => [folders > 0 ? `하위 폴더 ${int(folders)}개` : '', vm > 0 ? `VM ${int(vm)}대` : '', bm > 0 ? `물리 서버 ${int(bm)}대` : ''].filter(Boolean).join(' · ');
/** '화면에서 빼기' 아래 글 — [첫 줄, 둘째 줄(켜짐일 때만)]. */
export function hideText(n, narrow) {
  const s = n.s; const inside = insideText(s.v, s.b);
  if (s.hidden) return [`${n.n}${inside ? ` ${josa(n.n, '과', '와')} 안의 ${josaTail(inside, '이', '가')}` : ` ${josa(n.n, '이', '가')}`} 본 화면 · 합계 · 찾기에 나오지 않습니다. 끄면 바로 다시 보입니다.`, `빼 둔 동안 vCenter 에서 이 폴더에 새로 생긴 VM 도 함께 빠집니다.`];
  return [`켜면 이 폴더${inside ? `와 안의 ${josaTail(inside, '이', '가')}` : '가'} 본 화면 · 합계 · 찾기에 나오지 않습니다.${narrow ? '' : ' 여기서 다시 끌 수 있습니다.'}`];
}
/** 'VM 4대' · '하위 폴더 2개' 뒤의 조사 — 대 · 개는 받침이 없다. */
const josaTail = (text, a, b) => `${text}${josa(text, a, b)}`;
export function removeText(tree, n) {
  const up = upName(tree, n); const gear = [n.s.gs > 0 ? `스토리지 ${int(n.s.gs)}대` : '', n.s.gn > 0 ? `네트워크 장비 ${int(n.s.gn)}대` : ''].filter(Boolean).join(' · ');
  const body = insideText(n.s.ov, n.s.ob, (tree.kids.get(n.id) || []).length); const inside = body || gear; const all = [body, gear].filter(Boolean).join(' · ');   // 직접 넣은 스토리지 · 네트워크 장비는 그것만 들었을 때 여기에 적고, 확인 창에는 늘 적는다
  return { up, inside, note: inside ? `폴더 줄만 없어집니다. 안의 ${josaTail(inside, '은', '는')} 한 단계 위(${up || '맨 위'})로 올라갑니다.` : '폴더 줄만 없어집니다. 안에 든 것이 없습니다.',
    ask: `${q(n.n)} 폴더를 없앱니다.${all ? ` 안의 ${josaTail(all, '은', '는')} ${up ? `${q(up)} 바로 아래로` : '맨 위로'} 올라갑니다.` : ''}${inside && n.s.hidden && !hiddenAbove(tree, n.id) ? ' 화면에서 빼 둔 것도 함께 풀려 안의 것이 본 화면에 다시 나옵니다.' : ''}${n.s.portal ? '' : ' vCenter 의 폴더는 그대로입니다.'}` };
}

// ───────── 바꾼 곳 ─────────
const OFF = { lost: '옮길 곳의 폴더를 찾지 못해 적용하지 않음', loop: '서로의 안이 되어 적용하지 않음', dup: '같은 식별값의 VM 이 둘이라 적용하지 않음', corp: '지금은 다른 법인의 장비' };
/** 옮길 곳을 잃은 줄 — 폴더는 vCenter 의 자리에 그대로 있고, 장비는 잃은 폴더의 위 폴더(to)에 가 있다. 대상 vCenter 가 통째로 없으면(to 가 비면) 제 폴더에 보인다. */
function offText(c) {
  if (c.off !== 'lost') return OFF[c.off] || ''; const was = c.was || '이름 모름';
  if (c.t === 'added') return `원래 자리(${was})의 폴더를 찾지 못함`;
  if (!DEV.has(c.t)) return OFF.lost;
  return c.to ? `넣은 폴더(${was})를 찾지 못해 위 폴더에 둠` : '넣은 폴더의 vCenter 를 찾지 못해 적용하지 않음';
}
const T = { hidden: '뺌', name: '이름 바꿈', parent: '옮김', added: '포탈', removed: '없앰', bm: '물리 서버', vm: 'VM', st: '스토리지', net: '네트워크' };
const GEAR_LINE = new Set(['st', 'net']); const DEV = new Set(['bm', 'vm', 'st', 'net']);   // 폴더가 아니라 장비의 줄
/** '바꾼 곳' 한 줄 → { tag, teal, text, sub, op } — op 는 그 줄만 되돌리는 요청. */
export function changeLine(vc, c) {
  const gone = c.gone === 'sure' ? (DEV.has(c.t) ? '지금은 없는 장비' : 'vCenter 에 이제 없는 폴더') : c.gone === 'maybe' ? '지금 있는지 확인하지 못함' : '';
  const sub = c.t === 'hidden' ? insideShort(c) : c.t === 'parent' ? (c.was ? `원래 ${c.was}` : '') : c.t === 'removed' ? (c.to ? `안의 것은 ${c.to === '맨 위' ? '맨 위' : c.to}${josa(c.to, '으로', '로')}` : '') : c.t === 'added' ? (c.to ? whereLabel(c.to === '맨 위' ? '' : c.to) : '') : '';
  const text = c.t === 'name' ? `${c.was || '(이름 모름)'} → ${c.name}` : c.t === 'parent' || DEV.has(c.t) ? `${c.name || '(이름 모름)'}${c.to ? ` → ${c.to}` : ''}` : c.name || '(이름 모름)';
  const op = GEAR_LINE.has(c.t) ? { op: 'gear.remove', vc, k: c.k, keys: [c.key] } : c.t === 'bm' ? { op: 'bms.remove', vc, keys: [c.key] } : c.t === 'vm' ? { op: 'vms.revert', vc, keys: [c.key] } : { op: 'folder.revert', vc, k: c.k, what: c.t };
  return { tag: T[c.t] || c.t, teal: DEV.has(c.t) || c.t === 'added', text, sub: [sub, gone, offText(c)].filter(Boolean).join(' · '), op };
}
const insideShort = (c) => [c.vms > 0 ? `VM ${int(c.vms)}` : '', c.bms > 0 ? `물리 서버 ${int(c.bms)}` : ''].filter(Boolean).join(' · ');

/**
 * 실패한 되돌리기를 다시 누를 수 있는가 — 그 표(token)를 돌려준다(없으면 null). 잠깐 못 읽어 거절된 것(503) · 응답을 받지 못한 것은 표가 살아 있다.
 * 이미 되돌렸거나 그 사이 바뀜(409) · 없음(404) · 권한(403)은 다시 눌러도 같고, applied 면 되돌려졌는데 저장만 못 한 것이다.
 */
export const undoAgain = (body, status = 0, r = null) => (body?.op === 'undo' && !r?.applied && ![403, 404, 409].includes(status) ? body.token : null);
/**
 * 실패한 까닭의 알림 — 앞의 되돌리기가 잠깐 안 돼 남겨 둔 표(now.again)가 있으면 이어받는다. 다른 일이 실패했다고 버리면 되돌릴 길이 없어진다(표는 알림에만 있다).
 *   되돌리기 자신의 실패(own)는 제 결과를 따른다 — 다시 눌러 볼 수 있으면(undo) 남기고, 끝난 것이면 버린다.
 */
export const failToast = (now, text, undo = null, own = false) => { const token = undo || (!own && now?.again ? now.undo : null); return { text, bad: true, undo: token, again: !!token }; };
/** 열어 둔 창이 다루던 것이 없어져 창을 닫았다 — edit = ‘고치기’ 창(적어 둔 장비를 남이 이 폴더에서 뺐다). 말하지 않으면 적던 글이 까닭 없이 사라진다. */
export const shutToast = (now, text) => ({ ...failToast(now, text), warn: true });   // 읽고 손을 써야 한다(적던 것이 없어졌다) — 닫을 때까지 남는다
export const closedText = (name, edit = false) => `${q(name, '이', '가')} 그 사이 ${edit ? '이 폴더에서 빠져' : '없어져'} 창을 닫았습니다. 창에서 적거나 고른 것은 저장되지 않았습니다.`;
/** 바꾼 뒤 화면 아래에 나오는 알림의 글 — 하던 말(sayDone) 뒤에 서버가 알리는 것(result.warn: 같은 이름의 장비가 또 있음 · 확인하지 못함)을 붙인다. */
export const doneText = (body, r, x = {}) => [sayDone(body, r, x), r?.warn].filter(Boolean).join(' ');
/** 하던 말. body = 보낸 요청 · r = 서버의 result · x = 화면이 아는 이름(name · n). 옮긴 수는 서버의 moved 가 먼저다(이미 그 자리에 있던 것은 세지 않는다). */
function sayDone(body, r, x) {
  const res = r || {}; const n = res.moved ?? x.n; const name = res.name || x.name || '';
  switch (body.op) {
    case 'folder.rename': return res.was === res.name ? '이름이 그대로입니다.' : `${q(res.was)} 의 이름을 ${q(res.name, '으로', '로')} 바꿨습니다.`;
    case 'folder.move': return `${q(name, '을', '를')} ${res.to === '맨 위' ? '맨 위로' : `${q(res.to)} 아래로`} 옮겼습니다.`;
    case 'folder.add': return `${res.parent === '맨 위' ? '맨 위에' : `${q(res.parent)} 아래에`} ${q(res.name, '을', '를')} 만들었습니다.`;
    case 'folder.hide': return res.hidden ? `${q(name, '을', '를')} 화면에서 뺐습니다.` : `${q(name, '을', '를')} 다시 보이게 했습니다.`;
    case 'folder.remove': return `${q(name)} 폴더를 없앴습니다.`;
    case 'vms.place': case 'bms.place': return n === 0 ? '이미 그 자리에 있습니다.' : x.moved ? `VM ${int(n)}대를 ${res.to === '맨 위' ? '맨 위로' : q(res.to, '으로', '로')} 옮겼습니다.` : `${int(n)}대를 넣었습니다.`;
    case 'bms.remove': return x.revert ? '되돌렸습니다.' : `${q(x.name, '을', '를')} 폴더에서 뺐습니다.`;
    case 'gear.place': return n === 0 ? '이미 그 자리에 있습니다.' : `${int(n)}대를 넣었습니다.`;
    case 'gear.remove': return x.revert ? `되돌렸습니다.${res.hand ? ' 직접 적은 내용도 함께 없어졌습니다 — ‘되돌리기’ 를 누르면 적은 내용까지 돌아옵니다.' : ''}` : `${q(name, '을', '를')} 폴더에서 뺐습니다.${res.hand ? ' 마지막으로 남은 폴더라 적은 내용도 함께 없어졌습니다 — ‘되돌리기’ 를 누르면 적은 내용까지 돌아옵니다.' : ''}`;
    case 'gear.edit': return x.same ? '적은 내용이 그대로입니다.' : `${q(name)} 의 적은 내용을 고쳤습니다.${res.folders > 1 ? ` 넣어 둔 폴더 ${int(res.folders)}곳에 함께 바뀌었습니다.` : ''}`;
    case 'vc.reset': return `${x.name} 의 바꾼 곳을 모두 vCenter 모양으로 되돌렸습니다.${res.kept > 0 ? ` 이 계정으로 바꿀 수 없는 장비 ${int(res.kept)}대는 그대로 두었습니다.` : ''}${res.unsure ? ' 지금 어느 법인의 것인지 확인할 수 없는 스토리지 · 네트워크 장비는 남겨 두었을 수 있습니다.' : ''}`;
    case 'store.reset': return '손상된 파일을 보관하고 초기화했습니다.';
    default: return '되돌렸습니다.';
  }
}

// ───────── 찾아서 넣기 ─────────
/** 적은 글을 말로 나눈다 — 나누는 글자(띄어쓰기 · 쉼표 · 줄바꿈) 앞의 말은 조각(칩)이 되고 마지막 말은 칸에 남는다. */
export function splitTyped(chips, text) {
  const t = String(text ?? '').slice(0, 1024); if (!/[\s,]/.test(t)) return { chips, text: t };
  const parts = t.split(/[\s,]/); const rest = parts.pop(); const out = [...chips];
  for (const p of parts) if (p && !out.some((c) => c.toLowerCase() === p.toLowerCase())) out.push(p);
  return { chips: out, text: rest };
}
export const wordsOf = (chips, text) => [...chips, String(text || '').trim()].filter(Boolean);
/** 맞은 글자 표시 — [[글, 맞음]]. 대소문자를 가리지 않고 겹치면 합친다(정규식을 만들지 않는다). */
export function markParts(text, tokens) {
  const s = String(text ?? ''); const low = s.toLowerCase(); const on = new Array(s.length).fill(false); if (low.length !== s.length) return [[s, false]];
  for (const t of tokens || []) { const w = String(t).toLowerCase(); if (!w) continue; for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + w.length)) on.fill(true, i, i + w.length); }
  const out = []; for (let i = 0; i < s.length;) { let j = i + 1; while (j < s.length && on[j] === on[i]) j += 1; out.push([s.slice(i, j), on[i]]); i = j; }
  return out;
}
const list = (a) => a.join(' · ');
/** 창에 나오는 칸 — 가린 값의 칸은 만들지 않는다(서버가 show 로 알려 준다). */
export function addColumns(kind, show, multi) {
  const vc = multi ? [['vc', 'vCenter', 130]] : [];
  if (kind === 'vm') return [['n', 'VM 이름', 176], ['hn', '호스트 이름', 170], ['ip', 'IP', 168], ['st', '전원', 86], ...vc, ['at', '지금 폴더', 0]];
  return [['n', show?.addr || show?.tag ? '호스트 이름' : '이름', 148], ...(show?.addr ? [['addr', 'iDRAC 주소', 128], ['sip', '서비스 IP', 132]] : []), ...(show?.tag ? [['tag', '서비스 태그', 104]] : []), ['model', '모델', 152], ...vc, ['at', '지금 폴더', 0]];
}
/** 표의 최소 폭 — '지금 폴더' 칸이 다른 칸에 밀려 잘리지 않게(vCenter 칸이 함께 나올 때). */
export const addMinWidth = (cols) => Math.max(cols.length <= 4 ? 560 : 860, 36 + cols.reduce((a, c) => a + (c[2] || 150), 0));
/** 찾는 값의 안내 — [칸의 흐린 글, 아래 한 줄]. */
export function addHints(kind, show) {
  const tail = '에서 찾습니다. 일부만 적어도 되고, 여러 개는 띄어쓰기 · 쉼표 · 줄바꿈으로 나눕니다.';
  if (kind === 'vm') return ['VM 이름 · 호스트 이름 · IP', `VM 이름 · 호스트 이름 · IP ${tail}`];
  if (show && !show.addr) { const f = show.tag ? ['호스트 이름', '서비스 태그', '모델'] : ['이름', '모델']; return [list(f), `${list(f)}${tail}`]; }
  return ['iDRAC 주소 · 호스트 이름 · 서비스 IP', `iDRAC 주소 · 호스트 이름 · 서비스 IP · 서비스 태그 · 모델${tail}`];
}
export const corpName = (n) => (n.endsWith('법인') ? n : `${n} 법인`);   // 이름이 이미 ‘… 법인’ 이면 한 번만 적는다(서버 svctree/corps.js corpLabel 과 같은 규칙 — 시험이 대조)
export const atCorp = (corp) => (!corp ? '' : corp.kind === 'corp' ? `${corpName(corp.name)}에` : `${corp.name} 에`);
export const scopeText = (corp) => (!corp ? '' : corp.kind === 'corp' ? `${corpName(corp.name)} 장비만` : `${corp.name} 의 장비만`);
/** 지금 폴더 — { t: 'here' | 'none' | 'at', text, hidden }. */
export function placeOf(r) { if (r.here) return { t: 'here', text: '' }; if (!r.at) return { t: 'none', text: '폴더 없음' }; const p = (r.at.p || []).join(' › ') || '맨 위'; return { t: 'at', text: r.at.vc ? `${r.at.vc} › ${p}` : p, hidden: !!r.at.hidden }; }
export function addSortValue(r, k) { if (k === 'at') { const p = placeOf(r); return p.t === 'at' ? p.text : p.t === 'here' ? '이미' : null; } const v = r[k]; return v === undefined || v === '' ? null : v; }
/** 다른 폴더에서 옮겨 오는 것 — 단추 위 한 줄. [굵은 이름, 뒷말] | null. */
export function carryText(rows, folder) {
  const from = rows.filter((r) => placeOf(r).t === 'at'); if (!from.length) return null; const one = from[0]; const tail = `넣으면 그쪽에서 빠지고 ${q(folder, '으로', '로')} 옵니다.`;
  return from.length === 1 ? [one.n, ` ${josa(one.n, '은', '는')} 지금 ${q(placeOf(one).text)} 에 있습니다. ${tail}`] : [one.n, ` 외 ${int(from.length - 1)}대는 지금 다른 폴더에 있습니다. ${tail}`];
}
/** ‘그 사이 바뀜’ 으로 거절되어 고른 것을 비웠을 때 — 몇 대를 비웠는지. what = ‘고른 …대’ 가 아닌 것(고른 자리). */
export const lostText = (n, what = `고른 ${int(n)}대`) => `${what}${josa(what, '은', '는')} 비웠습니다 — 지금 모양에서 다시 골라 주세요.`;
/**
 * 판 번호(<시작 표>-<수>)들 가운데 가장 오래된 것 — 화면과 창은 서로 다른 때에 받은 것을 함께 보고 있다. 가장 오래된 것으로 보내야 그 사이 남이 바꾼 것을 서버가 잡아낸다.
 *   시작 표가 서로 다르면(그 사이 포탈이 다시 시작됨) 견줄 수 없다 — '-' 를 보내 거절을 받는다.
 */
export function olderRev(...revs) {
  let out = '';
  for (const r of revs.filter(Boolean)) {
    const [e, n] = r.split('-'); const [oe, on] = out.split('-');
    if (out && e !== oe) return '-';
    if (!out || Number(n) < Number(on)) out = r;
  }
  return out;
}
/**
 * 쓰기의 답을 받은 뒤 화면의 판 — prev(그 쓰기 바로 앞의 판)가 화면이 들고 있던 것과 같으면 새 판을 이어 쓴다.
 *   아니면 화면은 옛 모양이다(behind): 내가 쓰는 사이 남도 썼거나, 남이 먼저 바꿔 거절됐거나, 바뀌었지만 저장하지 못했다. 다시 받을 때까지 이어 보내면 또 거절된다.
 */
export const nextRev = (rev, ok, r) => (ok && r?.prev && r.prev === rev ? { rev: r.rev, behind: false } : { rev, behind: !!(ok || r?.applied || r?.error === 'changed') });
/** 폴더 안 장비 목록이 화면보다 옛 판인가 — 화면을 새로 받은 뒤 목록이 올 때까지의 틈. 이때 보내면 목록의 옛 판이 함께 가 또 거절된다. */
/** 두 판이 서로 다른 시작 표의 것인가 — 화면을 받은 뒤 포탈이 다시 시작됐다(저장소를 새로 들인 것도). 어느 쪽이 새것인지는 번호로 알 수 없다. */
/**
 * 초점을 어디로 돌려주나 — 누른(열었던) 단추가 el 일 때. 'el' 그 단추 · 'card' 고른 폴더 칸(없어졌거나, 다 받은 뒤에도 잠겨 있다 — 할 것이 없어졌다) · 'retry' ‘다시 받기’ · '' 아직(받는 동안 · 창이 쥐고 있다).
 */
export const focusTo = ({ here, off, err, late, dlg }) => (!here ? 'card' : !off ? 'el' : dlg ? '' : err ? 'retry' : late ? '' : 'card');
/** 저장되는 이름의 꼴(서버의 cleanFolderName 과 같이 자모를 합치고 앞뒤 빈칸을 뺀다). */
export const asName = (v) => String(v ?? '').normalize('NFC').trim();
/**
 * 이름 칸의 상태 하나 — 칸이 하는 일을 여기서만 정한다(표시를 여럿 두고 화면에서 맞추면 순서마다 어긋난다).
 *   v = 칸의 글 · name = 받은 이름 · base = 지금 이름이라고 아는 것(받은 이름 · 내가 저장한 이름) · mine = 적는 중인가(글이 base 와 다르다 — 비운 것 · 끝의 빈칸도 적는 중이다) · known = 이 칸이 아는 이름들.
 * 일: type 적음 · recv 새 모양을 받음(이름이 그대로여도 온다 — 새 모양이 오기 전에 되돌리면 받은 이름이 처음과 같다) · sent 저장됨(보낸 글). 새 하위 폴더 칸은 이름이 늘 '' 이고, 저장하면 비운다.
 */
export const nameStart = (name) => ({ v: name, name, base: name, mine: false, known: [name] });
export function nameBox(s, [what, x]) {
  if (what === 'type') return { ...s, v: x, mine: x !== s.base };
  if (what === 'recv') return !s.mine || s.v === x ? nameStart(x) : { ...s, name: x, base: x, known: x === s.name ? s.known : s.known.includes(x) ? [x] : s.known };   // 적는 중이면 글은 남긴다
  const saved = s.name ? asName(x) : ''; const mine = s.v !== x; return { ...s, v: mine || s.name ? s.v : '', base: saved, mine, known: [...s.known, s.name, saved] };   // 보내는 동안 이어 적은 글은 남긴다
}
/** 남이 바꾼 이름인가 — 아는 이름이 아니고 적은 글과도 다르다. 내가 저장한 이름을 ‘그 사이 바뀌었다’ 고 하지 않는다. */
export const nameMoved = (s) => !s.known.includes(s.name) && asName(s.v) !== s.name;
export const apart = (a, b) => !!a && !!b && olderRev(a, b) === '-';
export const lagging = (page, list) => !!page && !!list && list !== page && olderRev(page, list) !== page;
export const vcStateText = (s) => STATE_TEXT[s] || '';
