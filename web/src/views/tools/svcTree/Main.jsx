/**
 * 서비스 인벤토리 본 화면 — 시안 docs/design/svc-inventory-vcenter-tree 의 Split*.dc.html(14 ~ 16절 · 2026-12-23 컨펌) + 왼쪽 칸은 docs/design/svc-inventory-tree(한 트리 · 2026-12-25 컨펌). 보기만 한다(고치는 일은 설정 화면).
 *   위 두 줄(제목 · 합계 / 법인 · 찾기 · 보기 · 추가 자료) 아래를 좌우로 나눈다: 왼쪽은 고르는 칸(TreeBody.jsx — 서비스별 · 법인별 묶음이 든 한 트리), 오른쪽은 고른 것(Detail.jsx). 좁은 화면은 고르는 칸을 경로 단추로 접고 편다.
 *   무엇을 골랐는가 = nav 의 grp(묶음 — 'svc' · 'corp') + svc(서비스) · sel(줄). 다른 묶음의 줄을 고르면 앞의 것은 풀린다(고른 줄은 트리에 하나).
 *   nav.path = 길 펴기의 장부(svcTreeSplit.js pathPlan 의 next — [고른 줄, ...고른 뒤 그 줄의 위 줄이던 것 전부] · 머리를 고른 동안에도 적는다) — 사람이 고를 때마다 비우고(navTo), 비어 있을 때만 그 줄이 든 묶음을 편다.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import './svcTreeSplit.css';
import { fetchJson, downloadFile, canCsv } from '../../../api.js';
import { useLatest } from '../../../hooks/useLatest.js';
import { Loading, ErrorBox } from '../../../components/ui.jsx';
import { Ic } from './icons.jsx';
import { usePop } from './Pop.jsx';
import { CorpButton, CorpList } from './CorpPicker.jsx';
import { NavTree, FoundList, paneHead } from './TreeBody.jsx';
import { Detail, isLater } from './Detail.jsx';
import { API, SETTINGS_HASH, VIEWS, viewOr, EXTRA_DEFS, parseExtras, shownExtras, indexTree, visibleRows, excludedText, failText, idOf, ancestorsOf } from './svcTreeText.js';
import { corpLayout, carrySel, liveSel, findQuery, csvQuery, emptyText } from './svcTreeCorp.js';
import { groupsOr, grpOr, navTo, foldOf, unfoldOf, pathKeyOf, pathPlan, isStandIn, groupHeads, pickKey, svcView, targetOf, totalsOf, foundItems, pickText } from './svcTreeSplit.js';
import { readPref, writePref, shellPx } from './prefs.js';

const NARROW_AT = 860;   // 본문 폭이 이보다 좁으면 시안의 400px 배치(고르는 칸을 접는다)
const TIGHTER_AT = 1120;   // 메뉴를 편 1,440px 화면(본문 1,156px)보다도 좁다 — 비중 칸의 제목을 두 줄로 접고 이름 칸의 폭을 지킨다(svcTreeSplit.css .svp-tt)
const TIGHT_AT = 1300;   // 오른쪽 칸이 시안보다 더 좁아 장비 표가 다 들어가지 않는 폭 — 여백과 긴 글 칸을 줄여 칸을 모두 보인다(svcTreeSplit.js fitWidth). 이보다 넓어도 서버 표 · 하위 표가 넘치면 그 표만 맞춘다(Detail.jsx useSnug)
const MIN_H = 440;   // 뿌리의 높이는 이보다 줄지 않는다. 좌우 칸 · 표 칸의 최소 높이는 svcTreeSplit.css 가 정하고, 모자라면 쪽이 스크롤한다
const NO_JUMP = Object.freeze({ id: '', n: 0 });
const RETRY = 3;   // 판 번호가 어긋났을 때 트리를 다시 받는 횟수의 상한(쓰기가 끊임없이 이어지는 동안 끝없이 받지 않게)
const useStored = (key, init) => { const [v, setV] = useState(() => init(readPref(key))); return [v, useCallback((n) => { setV(n); writePref(key, n); }, [key])]; };
const Check = ({ on, onChange, children }) => <label className="svp-ck"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /><span className="bx" aria-hidden="true"><Ic n="check" s={11} w={3} /></span>{children}</label>;

function ExtraPopup({ on, onChange, onClose, narrow }) {
  const ref = useRef(null); const style = usePop(ref, '.svp-xb', onClose, { narrow, end: true });
  useEffect(() => { ref.current?.querySelector('input')?.focus({ preventScroll: true }); }, []);
  const box = (g) => <div className="o">{EXTRA_DEFS.filter((d) => d.group === g).map((d) => <Check key={d.k} on={on.includes(d.k)} onChange={(v) => onChange(EXTRA_DEFS.map((x) => x.k).filter((k) => (k === d.k ? v : on.includes(k))))}>{d.label}</Check>)}</div>;
  return (
    <div ref={ref} className="svp-pop svp-sc svp-xp" style={style} role="dialog" aria-label="추가 자료">
      <div className="h"><b>추가 자료</b><span className="g">켠 것만 {narrow ? '아래' : '오른쪽'} 표에 칸이 생깁니다. 처음에는 모두 꺼져 있습니다.</span></div>
      <div className="g">사용량 — 가장 최근 수집값</div>{box('use')}
      <div className="g">상태</div>{box('state')}
      <div className="f"><span>고른 것은 이 브라우저에 기억합니다.</span><button type="button" className="svp-bt" onClick={() => onChange([])}>모두 끄기</button><button type="button" className="svp-bt pri" onClick={onClose}>닫기</button></div>
    </div>
  );
}

/** 안쪽 폭(px) — 부모의 폭에서 여백을 뺀 것. 뿌리 자신을 재면 줄바꿈 · 스크롤 막대에 따라 흔들린다. */
const innerW = (el) => { const cs = getComputedStyle(el); return Math.round(el.getBoundingClientRect().width - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0)); };
/**
 * 본문의 폭과, 뿌리의 자리부터 창 바닥(상태 막대 위)까지의 높이 — 화면 아래를 꽉 채우려면 실제 값이 있어야 한다.
 *   pull = 부모의 아래 여백을 당겨 쓸 몫(부모 여백 − 상태 막대) — 꼭 맞을 때는 쪽이 스크롤하지 않고, 든 것이 더 길면 상태 막대에 가리지 않는 데까지 스크롤한다.
 */
function useFrameSize(rootRef) {
  const [size, setSize] = useState({ w: 0, avail: 0, pull: 0 });
  useLayoutEffect(() => {
    const read = () => {
      const r = rootRef.current; if (!r) return; const top = r.getBoundingClientRect().top + window.scrollY; const bar = shellPx('--statusbar-h', 34);
      const next = { w: innerW(r.parentElement), avail: Math.floor(window.innerHeight - top - bar), pull: Math.round((parseFloat(getComputedStyle(r.parentElement).paddingBottom) || 0) - bar) };
      setSize((c) => (c.w === next.w && c.avail === next.avail && c.pull === next.pull ? c : next));
    };
    read(); window.addEventListener('resize', read); const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read); if (ro) ro.observe(rootRef.current.parentElement);
    return () => { window.removeEventListener('resize', read); ro?.disconnect(); };
  }, [rootRef]);
  return size;
}

export function Main({ title, nav, setNav }) {
  const [view, setView] = useStored('view', viewOr); const [extraOn, setExtraOn] = useStored('extra', parseExtras); const [groups, setGroups] = useStored('groups', groupsOr);   // groups: 편 묶음(처음에는 법인별만)
  const [pick, setPick] = useStored('corp', (v) => v || null);   // 고른 법인 — 지금 목록에 없으면 전체로 보이되 기억은 지우지 않는다(목록을 잠깐 못 읽은 것일 수 있다)
  const [off, setOff] = useState(true); const [pop, setPop] = useState(''); const [open, setOpen] = useState(false);   // pop: 'x' 추가 자료 · 'c' 법인 고르기 · open: 좁은 화면의 고르는 칸
  const [q, setQ] = useState(''); const [hits, setHits] = useState(null); const [tab, setTab] = useState(null); const [dev, setDev] = useState('');   // tab: 사람이 고른 탭 · dev: 찾아서 고른 장비의 키
  // 한 번 켠 자료는 끈 뒤에도 같이 받는다 — 끄고 켤 때마다 다시 부르지 않는다(이 화면을 떠나면 잊는다)
  const [ask, setAsk] = useState(extraOn); const askKey = ask.join(',');
  const [got, setGot] = useState(null);   // { data, stamp(몇 번째로 받은 트리인가) }
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(true); const [nonce, setNonce] = useState(0); const [csvErr, setCsvErr] = useState(null); const [csvBusy, setCsvBusy] = useState(false);
  const rootRef = useRef(null); const run = useLatest(); const runFind = useLatest(); const size = useFrameSize(rootRef); const narrow = size.w > 0 && size.w < NARROW_AT; const data = got?.data || null;

  const stamp = useRef(0);
  useEffect(() => {
    setBusy(true);
    run(fetchJson(API, { extra: askKey || undefined }), (d) => { stamp.current += 1; setGot({ data: d, stamp: stamp.current }); setErr(null); setBusy(false); }, (e) => { setErr(e); setBusy(false); });
  }, [askKey, nonce, run]);
  // 포탈이 막 시작해 첫 수집을 기다리는 동안만 다시 묻는다. 한 번 실패해도 멈추지 않는다 — 요청이 끝날 때(busy)마다 다시 잰다
  useEffect(() => { if (!data?.initial || busy) return undefined; const t = setTimeout(() => setNonce((n) => n + 1), 5000); return () => clearTimeout(t); }, [data, busy]);

  const lay = useMemo(() => corpLayout(data, pick), [data, pick]); const corp = lay.cur?.id || '';
  const word = q.trim(); const hitKey = `${view}|${off ? 1 : 0}|${corp}|${word}`;   // 보기 · 법인을 바꾸면 앞의 찾은 것을 쓰지 않는다
  const lost = useRef({ corp: '', n: 0 });   // 찾는 사이 고른 법인이 없어졌다(404) — 트리를 다시 받는다. 그 요청도 실패할 수 있어 세 번까지, 한 번이라도 찾으면 처음부터 센다
  useEffect(() => {
    if (!word) { setHits(null); return undefined; }
    const t = setTimeout(() => { runFind(fetchJson(`${API}/find`, findQuery({ q: word, view, off, corp })), (d) => { lost.current = { corp: '', n: 0 }; setHits({ at: hitKey, res: d }); }, (e) => {
      setHits({ at: hitKey, res: null, err: e }); if (e?.status !== 404 || !corp) return; const n = lost.current.corp === corp ? lost.current.n + 1 : 1; lost.current = { corp, n }; if (n <= RETRY) setNonce((x) => x + 1);
    }); }, 300);
    return () => clearTimeout(t);
  }, [word, view, off, corp, hitKey, nonce, runFind]);

  const tree = useMemo(() => (data ? indexTree({ vcs: lay.vcs }, lay.tree) : null), [data, lay]); const svcs = useMemo(() => (data ? svcView(data, lay, { view, off }) : null), [data, lay, view, off]);
  const mode = grpOr(nav.grp) === 'svc' && svcs?.ready ? 'svc' : 'corp'; const extras = useMemo(() => shownExtras(extraOn, view), [extraOn, view]); const heads = useMemo(() => (data ? groupHeads(lay, svcs, { initial: data.initial === true }) : []), [data, lay, svcs]);
  const sel = liveSel(tree, nav.sel); const svc = nav.svc || '';
  const t = useMemo(() => (tree ? targetOf({ data, lay, tree, by: mode, sel, svcs, svc, view, off }) : null), [data, lay, tree, mode, sel, svcs, svc, view, off]);
  const rowKey = useMemo(() => pickKey({ tree, by: mode, sel, svcs, svc }), [tree, mode, sel, svcs, svc]);
  const rows = useMemo(() => (tree && !word ? visibleRows(tree, { opened: nav.opened, view, off }) : []), [tree, word, nav.opened, view, off]);
  const found = useMemo(() => (tree && word ? foundItems(tree, word, hits?.at === hitKey ? hits.res : null, { view, off, prefix: lay.cur?.label || '', svcs }) : null), [tree, word, hits, hitKey, view, off, lay, svcs]);

  // 판 맞추기 — 장비 · 이음의 판이 트리와 다르거나 더 새 수집의 것이면 트리를 다시 받는다(위의 합계와 아래의 표가 서로 다른 때의 것이 되지 않게). 맞으면 처음부터 센다
  const busyRef = useRef(busy); busyRef.current = busy; const revRef = useRef(''); revRef.current = data?.rev || ''; const atRef = useRef(''); atRef.current = data?.at || ''; const tries = useRef(0); const tKey = t?.key; useEffect(() => { tries.current = 0; }, [tKey]);
  const onRev = useCallback((rev, at) => { if (busyRef.current) return; if (rev === revRef.current && !isLater(at, atRef.current)) { tries.current = 0; return; } if (tries.current >= RETRY) return; tries.current += 1; setNonce((n) => n + 1); }, []);

  const [jump, setJump] = useState(NO_JUMP); const hop = useCallback((id, was) => setJump((j) => ({ id, n: j.n + 1, was })), []);   // 누른 머리와 그때 펴 있었는지 — 왼쪽 칸의 스크롤을 맞춘다(TreeBody jumpTop)
  const unfold = useCallback((id) => { const next = unfoldOf(groups, id); if (next !== groups) setGroups(next); }, [groups, setGroups]);
  const onFold = useCallback((id) => { setGroups(foldOf(groups, id)); hop(id, groups.includes(id)); setNav((c) => navTo.arrow(c, id)); }, [groups, setGroups, hop, setNav]);
  // 고른 줄까지의 길을 편다(그 줄이 든 묶음 · 그 위의 줄들) — 묶음은 고른 그때 한 번, **위 줄 하나는 고른 뒤 한 번만**(nav.path 가 장부다). 그 뒤에 사람이 접은 것은 그대로 둔다
  //   고른 줄이 보이게 맞추는 것(setShown)은 사람이 고른 뒤 그 줄이 처음 나타난 때만 — 자료가 바뀌어 밀려난 때는 목록이 '보고 있었을 때만' 맞춘다(TreeBody watchStep: gen = data · trail = nav.path).
  //   범위를 바꾸거나(한 법인 → 전체) 목록이 새로 그려진 때 그 줄이 닫힌 새 위 줄 밑이면, 여기서 그 위 줄을 편 그리기에서 목록이 갚는다(watchStep 의 want — 장부가 바뀌는 것이 신호다)
  //   nav.path 는 설정 화면과 같이 쓰는 nav 에 둔다 — 설정에 다녀와도(이 화면이 새로 그려져도) 접어 둔 묶음이 다시 펴지지 않는다. 사람이 고를 때마다 비운다(navTo): 머리를 거쳐 같은 줄을 다시 골라도 편다
  //   판정은 svcTreeSplit.js pathPlan 하나다(순수 함수 — 시험이 표로 본다). **묶음은 사람이 줄을 고른 때(nav.path 가 비어 있다)만 편다** — 열쇠가 위 줄이 달라져 바뀐 것(법인 고르기 · 법인 목록을 잠깐 못 읽음 ·
  //   vCenter 를 못 읽게 됨 · 폴더가 옮겨짐)이면 **새로 생긴 위 줄만** 펴고(고른 뒤 한 번이라도 위 줄이던 것은 사람이 접은 것이다 — 없어졌다 돌아와도) 접어 둔 묶음은 그대로 둔다. 고른 뒤 그 줄이 나타나기 전에 접은 묶음도 그대로다(onFold — navTo.arrow)
  //   머리를 고른 동안에는 열쇠만 적는다(펼 길이 없다 · 묶음은 머리를 누를 때 onHead 가 편다) — nav.path 가 빈 채 남으면 다음에 줄이 고른 것이 될 때 사람이 고른 것으로 잘못 안다
  //   머리가 고른 줄 대신 보이는 중(isStandIn — 자료를 받는 중 · 없어진 줄)에는 적지 않는다 — 그 줄이 나타날 때 펴야 한다
  //   찾는 동안에는 펴지 않는다: 이것저것 눌러 본 뒤 찾는 글을 지우면 마지막에 고른 줄의 길만 펴진다. 고르지 않고 지웠으면 아무것도 펴지 않는다
  const [shown, setShown] = useState(0); const above = useMemo(() => (mode === 'corp' && sel && tree?.nodes.has(sel) ? ancestorsOf(tree, sel) : []), [mode, tree, sel]); const pathKey = isStandIn({ rowKey, ready: !!tree, by: mode, grp: grpOr(nav.grp), sel, svc }) ? '' : pathKeyOf({ word, rowKey, above });
  useEffect(() => {
    const was = { path: nav.path || '', grp: nav.grp, sel: nav.sel, svc: nav.svc }; const plan = pathPlan({ path: was.path, key: pathKey, rowKey, above, opened: nav.opened }); if (!plan) return;
    if (plan.unfold) unfold(mode); setNav((c) => navTo.path(c, { was, key: plan.next, open: plan.open })); if (plan.show) setShown((n) => n + 1);
  }, [pathKey, rowKey, above, nav.path, nav.grp, nav.sel, nav.svc, nav.opened, mode, setNav, unfold]);

  // 누른 것이 화면에서 사라지면(표의 줄 · 막대 조각 · 경로 · 좁은 화면의 고르는 칸) 초점이 쪽 맨 앞으로 떨어진다 — 새 대상의 제목(좁은 화면은 경로 단추)으로 옮긴다. 다른 곳에 초점이 있으면 건드리지 않는다
  //   useEffect 여야 한다 — 펼친 목록(Pop.jsx)이 닫히며 연 단추로 초점을 돌려주는 정리가 먼저 돌고, 그때는 여기서 옮기지 않는다
  const seen = useRef('');
  useEffect(() => { const was = seen.current; const now = tKey ? `${tKey}|${open ? 1 : 0}` : ''; seen.current = now; if (!was || !now || was === now || (document.activeElement && document.activeElement !== document.body)) return; rootRef.current?.querySelector(narrow ? '.svp-pick' : '.svp-hd h2')?.focus({ preventScroll: true }); }, [tKey, open, narrow]);

  const onToggle = useCallback((id) => setNav((c) => { const n = new Set(c.opened); if (n.has(id)) n.delete(id); else n.add(id); return { ...c, opened: n }; }), [setNav]);
  const onSelect = useCallback((id) => { setDev(''); setOpen(false); setNav((c) => navTo.row(c, id)); }, [setNav]); const onSvc = useCallback((id) => { setDev(''); setOpen(false); setNav((c) => navTo.svc(c, id)); }, [setNav]);
  /** 묶음 머리의 글 — 그 묶음의 전체 보기(서비스별 = 전체 서비스 · 법인별 = 전체 요약 또는 고른 법인). 접혀 있었으면 펴고, 그 묶음의 줄이 화면 밖이면 보이게 맞춘다. */
  const onHead = useCallback((id) => { setDev(''); setOpen(false); unfold(id); hop(id, groups.includes(id)); setNav((c) => navTo.head(c, id)); }, [setNav, unfold, hop, groups]);
  const onPick = useCallback((g) => { setPop(''); setDev(''); setPick(g ? g.id : null); setNav((c) => ({ ...c, sel: carrySel(liveSel(tree, c.sel), g) })); }, [setPick, setNav, tree]);
  const onFound = useCallback((x) => { setDev(x.dev || ''); setOpen(false); if (x.svc != null) { setNav((c) => navTo.svc(c, x.svc)); return; } if (x.dev) setTab({ tab: 'dev', kind: '' }); setNav((c) => navTo.row(c, x.id)); }, [setNav]);
  /** 오른쪽 칸에서 누른 것 — { sel } 줄 · { svc } 서비스 · { corp } 그 법인의 이 서비스(고른 줄은 같아도 사람이 고른 것이라 path 를 비워 길을 다시 편다) · { place: [vCenter, 폴더] } 법인별 묶음의 그 폴더로(길을 펴서 고른다). */
  const onGo = useCallback((go) => {
    if (!go) return; setDev(''); if (go.corp) { setPick(go.corp); setNav((c) => ({ ...c, path: '' })); return; } if (go.svc != null) { setNav((c) => navTo.svc(c, go.svc)); return; }
    if (go.place) { setQ(''); setNav((c) => navTo.row(c, idOf(go.place[0], go.place[1]))); return; } if (go.sel != null) setNav((c) => navTo.row(c, go.sel));
  }, [setPick, setNav]);
  const changeExtras = useCallback((on) => { setExtraOn(on); setAsk((a) => (on.every((k) => a.includes(k)) ? a : EXTRA_DEFS.map((d) => d.k).filter((k) => a.includes(k) || on.includes(k)))); }, [setExtraOn]);
  const closePop = useCallback(() => setPop(''), []); useEffect(() => { if (!lay.grouped) setPop((p) => (p === 'c' ? '' : p)); }, [lay.grouped]);   // 묶음이 사라지면(목록을 잠깐 못 읽음) 닫는다 — 돌아왔을 때 저절로 열리지 않게
  const type = (v) => { setQ(v.slice(0, 200)); if (narrow && v.trim()) setOpen(true); };
  const csv = async () => {
    setCsvErr(null); setCsvBusy(true);
    try { await downloadFile(`${API}.csv?${csvQuery({ view, off, corp })}`); } catch (e) { setCsvErr(e); } finally { setCsvBusy(false); }
  };

  const sums = data ? totalsOf(lay, { view, off, initial: data.initial === true }) : null; const ex = data ? excludedText(lay.vcs) : ''; const missed = !!word && hits?.at === hitKey && !!hits.err;   // 장비 이름은 맞춰 보지 못했다 — '없다' 고 하지 않는다
  const warns = data ? [lay.unread && '법인 묶음을 읽지 못해 vCenter 로만 보입니다', data.meta?.bmUnread && '물리 서버 목록을 일부 읽지 못했습니다 — 물리 서버 수가 실제보다 적을 수 있습니다', data.meta?.hvUnreadAll ? 'Hyper-V 등록 목록을 읽지 못했습니다 — Hyper-V VM 이 빠져 있습니다' : data.meta?.hvUnread && `Hyper-V 등록 ${data.meta.hvUnread}곳을 지금 온전히 읽지 못했습니다 — 그 등록의 VM 은 일부 또는 전부 빠져 있습니다`, data.meta?.unsaved && '마지막 변경을 파일에 저장하지 못했습니다', svcs && !svcs.ready && '서비스 목록을 받지 못해 ‘서비스별’ 묶음을 보이지 않습니다'].filter(Boolean) : [];
  const line1 = (
    <div className="svp-l1">
      <h1>{title}</h1>
      {sums && !narrow ? <span className="svp-tot" title="지금 보기에 든 자원의 합계">{sums.name} · {sums.nums.map(([v, w]) => <React.Fragment key={w}><b>{v}</b> {w} · </React.Fragment>)}{sums.vcs}</span> : null}
      {ex && !narrow ? <span className="svp-y" title={`${ex} — 합계에서 빠졌습니다`}>{ex}</span> : null}
      {narrow ? null : <span className="svp-sp" />}
      {canCsv() ? <button type="button" className="svp-bt" onClick={csv} disabled={csvBusy || !data} aria-label={narrow ? 'CSV' : undefined} title="지금 보기의 장비를 한 줄씩 내려받습니다"><Ic n="down" />{narrow ? null : ' CSV'}</button> : null}
      {data?.canSet ? <a className="svp-bt k" href={SETTINGS_HASH} aria-label={narrow ? '설정' : undefined}><Ic n="gear2" />{narrow ? null : ' 설정'}</a> : null}
    </div>
  );
  const find = (
    <label className={`svp-fi${q ? ' on' : ''}`}><span className="svp-vh">찾기</span><Ic n="find2" /><input type="search" value={q} onChange={(e) => type(e.target.value)} placeholder="폴더 · 장비 이름 찾기" />
      {q ? <button type="button" aria-label="찾는 글 지우기" title="찾는 글 지우기" onClick={(e) => { e.preventDefault(); setQ(''); e.currentTarget.parentNode.querySelector('input')?.focus(); }}><Ic n="close" s={12} w={2.4} /></button> : null}</label>
  );
  const offBox = view === 'bm' ? null : <Check on={off} onChange={setOff}>{narrow ? '꺼진 VM' : '꺼진 VM 포함'}</Check>;
  const line2 = (
    <div className="svp-l2">
      <CorpButton lay={lay} open={pop === 'c'} onOpen={(v) => setPop(v ? 'c' : '')} onPick={onPick} />
      {narrow ? null : <>{find}<span className="svp-sp" /></>}
      <span className="svp-seg" role="group" aria-label="보기">{VIEWS.map(([k, label]) => <button key={k} type="button" aria-pressed={view === k} aria-label={label} className={view === k ? 'on' : undefined} onClick={() => setView(k)}>{narrow ? { all: '모두', vm: 'VM', bm: '물리' }[k] : label}</button>)}</span>
      {narrow ? null : offBox}
      <button type="button" className={`svp-bt svp-xb${extraOn.length ? ' cp' : ''}`} aria-expanded={pop === 'x'} aria-haspopup="dialog" aria-label={narrow ? `추가 자료${extraOn.length ? ` ${extraOn.length}가지 켬` : ''}` : undefined} onClick={() => setPop(pop === 'x' ? '' : 'x')}><Ic n="layers" />{narrow ? null : ' 추가 자료 '}{extraOn.length ? <span className="svp-n">{extraOn.length}</span> : null}<Ic n="chev" s={12} w={2.4} /></button>
      {pop === 'x' ? <ExtraPopup on={extraOn} onChange={changeExtras} onClose={closePop} narrow={narrow} /> : null}
      {pop === 'c' && lay.grouped ? <CorpList data={data} lay={lay} view={view} off={off} narrow={narrow} onPick={onPick} onClose={closePop} /> : null}
    </div>
  );
  const searching = !!word && hits?.at !== hitKey; const ph = data ? paneHead({ word, found, view }) : ['', ''];
  const empty = word ? (searching ? '찾는 중…' : emptyText(word, lay.cur?.label, missed)) : '';
  const left = data ? (
    <div className="svp-pane svp-left">
      <div className="svp-ph"><span>{ph[0]}</span><span>{ph[1]}</span></div>
      {word ? <FoundList found={found} word={word} pick={rowKey} dev={dev} keep="" empty={empty} onPick={onFound} />
        : <NavTree heads={heads} open={groups} svcs={svcs} rows={rows} pick={rowKey} view={view} off={off} scope={corp} keep={`${rowKey}|${shown}`} jump={jump} gen={data} trail={nav.path || ''} onHead={onHead} onFold={onFold} onSvc={onSvc} onSelect={onSelect} onToggle={onToggle} />}
      {narrow ? <div className="svp-hint">줄을 누르면 닫히고 아래에 그 자원이 나옵니다</div> : null}
    </div>
  ) : null;
  const right = data && t ? <Detail t={t} data={data} tree={tree} svcs={mode === 'svc' ? svcs : null} view={view} off={off} extras={extras} extraKey={askKey} narrow={narrow} tight={size.w > 0 && size.w < TIGHT_AT} busy={busy} stamp={got.stamp} onRev={onRev} onGo={onGo} picked={tab} onTab={setTab} hit={dev} /> : null;
  const p = narrow && t ? pickText(t) : null; const gap = narrow ? 8 : 20; const h = Math.max(size.avail - gap, MIN_H);
  return (
    <div ref={rootRef} className={`svt svp${narrow ? ' svp-nar' : size.w > 0 && size.w < TIGHT_AT ? ` svp-tight${size.w < TIGHTER_AT ? ' svp-tt' : ''}` : ''}`} style={{ height: h, marginBottom: gap - size.pull }}>
      <div className="svp-top">
        {line1}
        {csvErr ? <ErrorBox error={csvErr} /> : null}{err ? <ErrorBox error={err} /> : null}
        {warns.length ? <div className="svp-notes" role="status">{warns.map((x) => <span key={x}>{x}</span>)}</div> : null}
        {data ? <>{line2}{narrow ? <div className="svp-l3">{find}{offBox}</div> : null}</> : null}
        {missed ? <ErrorBox error={`장비 이름으로 찾지 못했습니다(폴더 이름만 맞춥니다) — ${failText(hits.err)}`} /> : null}
        {p ? <button type="button" className="svp-bt svp-pick" aria-expanded={open} title={t.name} onClick={() => setOpen(!open)}><span className="ic"><Ic n={p.icon} s={15} w={1.8} /></span><span className="nm">{p.pre ? <span className="u">{p.pre}</span> : null}<b>{p.name}</b>{p.side ? <span className="u s">{p.side}</span> : null}</span><Ic n="chev" s={13} w={2.4} /></button> : null}
        {narrow && ex && !open && (t?.kind === 'all' || t?.kind === 'svcAll') ? <div className="svp-y">{ex} — 합계에서 빠졌습니다</div> : null}
      </div>
      {!data ? (err ? null : <Loading />) : narrow ? (open ? left : right) : <div className="svp-two">{left}{right}</div>}
    </div>
  );
}
