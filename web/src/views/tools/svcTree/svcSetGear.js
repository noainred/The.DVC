/**
 * 스토리지 · 네트워크 장비 직접 넣기(시안 README 15 · 16절 — SplitSetGear2 · SplitSetGearHand · SplitSetGearAdd 와 400px 셋)의 순수 계산 · 글.
 *   g = 'st'(스토리지) | 'net'(네트워크 장비). 같은 이름 · 같은 법인 · 마지막 폴더의 판정은 서버가 한다 — 여기서는 화면에 이미 보이는 것만으로 미리 알려 준다.
 */
import { int } from './svcTreeText.js';
import { atCorp, corpName, q, josa } from './svcSetText.js';

export const GEARS = Object.freeze(['st', 'net']);
const FROM = { st: '스토리지', net: 'Arista 스위치 · SAN 스위치' };
export const GEAR = Object.freeze({
  st: Object.freeze({ label: '스토리지', title: '스토리지 넣기', thing: '스토리지', hand: '등록 안 된 스토리지 적어 넣기', edit: '직접 적은 스토리지 고치기', icon: 'layers' }),
  net: Object.freeze({ label: '네트워크 장비', title: '네트워크 장비 넣기', thing: '장비', hand: '등록 안 된 장비 적어 넣기', edit: '직접 적은 장비 고치기', icon: 'net' }),
});
export const HAND_TAG = '직접 적음';

// ───────── 고른 폴더 칸 ─────────
/** 그 폴더에 직접 넣은 것 — 받은 목록이 먼저, 없으면 폴더 줄의 수. */
export const gearRows = (own, g) => (g === 'st' ? own?.stor : own?.net) || [];
export const gearCount = (own, s, g) => (own ? gearRows(own, g).length : (g === 'st' ? s?.gs : s?.gn) || 0);
/** 이름 옆의 글 — 스토리지는 모델, 네트워크 장비는 종류. 손으로 적은 스토리지에 모델이 없으면 종류(늘 적혀 있다). */
export function gearSub(g, r) { return (g === 'net' ? r.kind : r.model || (r.hand ? r.kind : '')) || '—'; }
const GONE = { sure: '지금은 없는 장비', maybe: '지금 있는지 확인하지 못함' };
/** 등록에서 없어졌거나(gone) 그 뒤로 다른 법인의 것이 된(off) 장비 — ‘바꾼 곳’ 줄과 같은 말. */
export const goneText = (r) => GONE[r.gone] || (r.off === 'corp' ? '지금은 다른 법인의 장비' : '');
/** 줄에 마우스를 올리면 나오는 글 — 줄에 다 적지 않은 것(적은 모델 · 메모)까지. */
export const gearTitle = (r) => [r.n, r.kind ? `종류 ${r.kind}` : '', r.model ? `모델 ${r.model}` : '', r.memo ? `메모 ${r.memo}` : ''].filter(Boolean).join(' · ');
/** 줄 아래 안내 — 시안의 글. 좁은 화면은 앞 문장만. 적은 장비가 있으면 ‘적은 내용도 없어진다’ 를 빼지 않는다. */
export function gearNote(g, { narrow = false, hand = false } = {}) {
  const lose = `직접 적은 ${josaOf(GEAR[g].thing, '은', '는')} 마지막으로 남은 폴더에서 빼면 적은 내용도 함께 없어집니다.`; const own = '직접 넣은 것만 여기에 나옵니다.';
  if (narrow) return hand ? `${own} ${lose}` : own;
  if (g === 'net') return `${own} ${lose}`;
  return `${own} 자동으로 이어진 스토리지는 본 화면의 ‘스토리지’ 탭에 함께 보입니다.${hand ? ` ${lose}` : ''}`;
}
const josaOf = (w, a, b) => `${w}${josa(w, a, b)}`;

// ───────── 넣기 창 ─────────
/** 창 이름 아래 글. */
export function gearIntro(g, folder, narrow) {
  const t = GEAR[g].thing; const at = `${q(folder)} 에 넣을 ${josaOf(t, '을', '를')}`;
  return narrow ? `${at} 고릅니다.` : `${at} 찾아서 고르거나, 등록 안 된 ${josaOf(t, '은', '는')} 아래에 적어 넣습니다.`;
}
const SOURCE = { st: `포탈에 등록된 ${FROM.st}와 이 법인에 직접 적어 둔 스토리지`, net: `포탈에 등록된 ${FROM.net}와 이 법인에 직접 적어 둔 장비` };
/** 찾는 값의 안내 — [칸의 흐린 글, 아래 한 줄]. 볼 수 없는 값(관리 주소)으로는 찾지도 못하므로 안내에서도 뺀다. show 를 받기 전에는 넓은 쪽 글. */
export function gearHints(g, show, narrow) {
  const f = ['이름', g === 'st' ? '모델' : '종류', ...(show && !show.addr ? [] : ['관리 주소'])].join(' · ');
  return [f, `${SOURCE[g]}의 ${f}에서 찾습니다.${narrow ? '' : ' 여러 개는 띄어쓰기 · 쉼표 · 줄바꿈으로 나눕니다.'}`];
}
/** 결과 표의 칸 — [키, 제목, 폭]. 폭은 시안 두 장의 값. */
export function gearColumns(g, show) {
  const st = g === 'st'; const addr = show?.addr ? [['addr', '관리 주소', st ? 120 : 110]] : [];
  return [['n', '이름', st ? 170 : 220], st ? ['model', '모델', 140] : ['kind', '종류', 120], ...addr, ['how', '이 폴더에 이어진 근거', st ? 190 : 230], ['put', '직접 넣어 둔 폴더', 0]];
}
const WHY = { st: { one: 'SAN 조닝', many: 'SAN 조닝' }, net: { port: '직접 맞춘 포트', wwn: 'HBA WWN 로그인', desc: '포트 설명에 서버 이름' } };
/** 이 폴더에 이어진 근거 — { tone, text, why } | null('—'). 자동으로 이어졌으면 그 근거가 먼저, 직접 넣은 것뿐이면 ‘직접 넣음’. */
export function basisOf(g, r) {
  if (r.how === 'sure' || r.how === 'guess') return { tone: r.how, text: r.how === 'sure' ? '확정' : g === 'st' ? '추정' : '후보', why: WHY[g][r.why] || '' };
  return r.here || r.how === 'hand' ? { tone: 'hand', text: '직접 넣음', why: '' } : null;
}
/** 직접 넣어 둔 폴더 — { t: 'here' | 'none' | 'at', text }. */
export function gearPlace(r, short) {
  if (r.here) return { t: 'here', text: short ? '이미 있음' : '이미 이 폴더에 있음' };
  const n = Math.max(r.putN || 0, r.put?.length || 0); if (!n) return { t: 'none', text: '없음' };
  const name = r.put?.[0] || '다른 폴더'; return { t: 'at', text: n > 1 ? `${name} 외 ${int(n - 1)}` : name };
}
const RANK = { sure: 0, guess: 1, hand: 2 };
/** 정렬 값 — 근거는 확정 · 추정(후보) · 직접 넣음 차례, 없는 것은 늘 뒤. */
export function gearSortValue(g, r, k) {
  if (k === 'how') { const b = basisOf(g, r); return b ? RANK[b.tone] : null; }
  if (k === 'put') { const p = gearPlace(r); return p.t === 'none' ? null : p.t === 'here' ? '이미' : p.text; }
  const v = r[k]; return v === undefined || v === '' ? null : v;
}
/** 맞는 것이 없을 때 — [첫 줄, 둘째 줄]. issue = 읽지 못한 등록부가 있다(그때는 ‘없습니다’ 라고 단정하지 않는다). */
export function gearNone(g, words, corp, issue) {
  const t = GEAR[g].thing; const to = words.length > 1 ? '적은 말에' : `${q(words[0] || '')} 에`;
  return [issue ? `${to} 맞는 ${josaOf(t, '을', '를')} 찾지 못했습니다.` : `${to} 맞는 ${josaOf(t, '이', '가')} ${atCorp(corp)} 없습니다.`, `${SOURCE[g]}에서 찾았습니다.`];
}
/** 읽지 못한 등록부 · 권한이 없어 뺀 도구의 까닭 — 글 여럿. 서버는 { reason: 글 | 글[] } 로 준다. */
export const issueTexts = (x) => [...new Set([x?.reason].flat().filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim().slice(0, 300)))];

// ───────── 적어 넣기 ─────────
export const HAND_EMPTY = Object.freeze({ name: '', kind: '', model: '', memo: '' });
const tidy = (v) => String(v ?? '').trim();
/** 보낼 꼴 — 앞뒤 공백을 뗀다. */
export const handBody = (h) => ({ name: tidy(h.name), kind: tidy(h.kind), model: tidy(h.model), memo: tidy(h.memo) });
export const handStarted = (h) => Object.values(handBody(h)).some(Boolean);
export const handReady = (h) => { const b = handBody(h); return !!b.name && !!b.kind; };
/** 비어 있는 필수 칸 — { name?, kind? }. */
export function handMissing(h) { const b = handBody(h); return { ...(b.name ? {} : { name: '이름을 적어 주세요.' }), ...(b.kind ? {} : { kind: '종류를 골라 주세요.' }) }; }
export const nameKey = (v) => tidy(v).toLowerCase();
/** 지금 보이는 결과 가운데 같은 이름(대소문자 · 앞뒤 공백 무시)이 있으면 그 까닭 — 보내기 전에 알린다. 보이지 않는 것은 서버가 거절한다. */
export function sameName(rows, name) {
  const w = nameKey(name); if (!w) return ''; const r = (rows || []).find((x) => nameKey(x.n) === w); if (!r) return '';
  return r.here ? `${q(r.n, '은', '는')} 이미 이 폴더에 있습니다.` : `${q(r.n, '은', '는')} 이미 있는 장비입니다. 위에서 찾아 고르십시오.`;
}
/** 적는 칸 아래의 법인 안내. */
export function handLaw(corp) {
  const tail = ' 관리 주소는 적지 않습니다.'; if (!corp) return `법인은 이 폴더의 법인으로 정해집니다.${tail}`;
  return corp.kind === 'corp' ? `법인은 이 폴더의 법인(${corpName(corp.name)})으로 정해집니다.${tail}` : `이 폴더의 vCenter(${corp.name})에만 속하는 장비로 정해집니다.${tail}`;
}
export const handAbout = (g) => `포탈에 등록되지 않은 ${josaOf(GEAR[g].thing, '을', '를')} 이름으로 넣습니다. 적은 내용만 보이고 상태 · 연결은 읽지 않습니다.`;
/** 아래 줄의 글 — [굵은 앞말, 뒷말]. 적은 것이 있을 때만 수를 나눠 적는다. */
export function gearFoot(g, { picked = 0, hand = false, narrow = false } = {}) {
  const t = GEAR[g].thing; const stay = `다른 폴더에 넣어 둔 ${josaOf(t, '은', '는')} 거기에도 그대로 남습니다`;
  if (!hand) return ['', narrow ? `${stay}.` : `${stay} — 한 ${josaOf(t, '을', '를')} 여러 폴더에 넣을 수 있습니다.`];
  return picked > 0 ? [`고른 것 ${int(picked)} · 적은 것 1`, ` — ${stay}.`] : ['적은 것 1', ''];
}
export const gearGo = (n) => (n > 0 ? `${int(n)}대 넣기` : '넣기');
/** 넣기 요청 하나 — 고른 것과 적은 것을 함께 보낸다(결정 93). */
export const placeGearBody = (node, g, keys, hand) => ({ op: 'gear.place', vc: node.vc, to: node.k, g, keys, ...(hand ? { hand: handBody(hand) } : {}) });
/**
 * ‘고치기’ 창에서 손댄 것 — { v: 손댄 칸만, was: 그 칸에 처음 손댄 때의 값 } | null. 보내는 판은 늘 지금 보이는 줄의 것이다(옛 판을 붙들면 몇 번을 눌러도 거절된다).
 *   손대지 않은 칸은 새 값으로 보이고, 손댄 칸은 그 사이 남이 바꾼 값을 칸 아래에 적는다(heldNotes) — 그래서 남의 것을 모르고 덮지 않는다.
 */
export function touchHand(mine, row, next) {
  const now = handOf(row); const v = Object.fromEntries(Object.entries(next).filter(([k, t]) => t !== now[k])); const ks = Object.keys(v);
  return ks.length ? { v, was: Object.fromEntries(ks.map((k) => [k, mine && Object.hasOwn(mine.was, k) ? mine.was[k] : now[k]])) } : null;
}
/** 손댄 칸 가운데 그 사이 다른 값이 된 것 — { 칸: 글 }. 적은 값과 같아졌으면 말할 것이 없다. */
export function heldNotes(mine, row) {
  const now = handOf(row); const ks = Object.keys(mine?.v || {}).filter((k) => now[k] !== mine.was[k] && now[k] !== mine.v[k]);
  return Object.fromEntries(ks.map((k) => [k, `그 사이 ${now[k] ? `${q(now[k], '으로', '로')} 바뀌었습니다` : '지워졌습니다'} — ‘고치기’ 를 누르면 적은 값으로 바뀝니다.`]));
}
/** 넣기 단추를 잠그는가 — 찾기가 실패했으면 고른 것은 보이지 않아 확인할 수 없으므로 잠근다. 적기만 한 것은 찾기와 상관없다. */
export const gearLock = ({ busy = false, picked = 0, started = false, over = false, err = false, same = '' }) => busy || (!picked && !started) || over || (err && picked > 0) || !!same;
/** 넣어 둔 것이 다 보이지 않을 수 있다 — 서버가 준 까닭(등록부를 읽지 못해 이 계정에 보여도 되는지 가를 수 없다). 없으면 ''. */
export function gearHidden(own, g) { const why = issueTexts({ reason: own?.[g === 'st' ? 'storWhy' : 'netWhy'] }); return why.length ? `넣어 둔 것이 다 보이지 않을 수 있습니다 — ${why.join(' · ')}` : ''; }
/** 고친 것이 없는가 — 줄에 있던 값과 견준다. */
export const sameHand = (r, h) => { const a = handBody(handOf(r)); const b = handBody(h); return Object.keys(a).every((k) => a[k] === b[k]); };
export const handOf = (r) => ({ name: r?.n || '', kind: r?.kind || '', model: r?.model || '', memo: r?.memo || '' });
