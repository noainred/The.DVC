/** 설정 화면의 창(시안 화면 3 '단추를 눌렀을 때' · 400px 은 화면 폭을 다 쓴다) — 옮기기 · VM 골라 옮기기 · 폴더만 없애기 확인 · 모두 vCenter 모양으로 확인. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import EscClose from '../../../components/EscClose.jsx';
import { backdropClose } from '../../../components/backdropClose.js';
import { Loading } from '../../../components/ui.jsx';
import { Ic } from './icons.jsx';
import { idOf, int, memParts, pathOf } from './svcTreeText.js';
import { settingRows, filterSettings, selfAndUnder, olderRev, lostText, q, josa } from './svcSetText.js';

/** 창 틀 — ESC · 바깥 누르기로 닫고, 닫으면 열었던 단추로 초점을 돌려준다. Tab 은 창 안에서만 돈다. 보내는 중(busy)에는 닫지 않는다. */
export function Dlg({ label, onClose, busy = false, className = 'svs-cd svs-w', over = '', children }) {
  const ref = useRef(null); const close = () => { if (!busy) onClose(); };
  useEffect(() => {
    const back = document.activeElement; const el = ref.current; (el.querySelector('[data-first]') || el.querySelector('input:not(:disabled), button:not(:disabled)') || el).focus();
    return () => { if (back && back.isConnected && typeof back.focus === 'function') back.focus(); };
  }, []);
  // 보내는 동안 누른 단추가 잠겨 초점이 창 밖(쪽)으로 떨어진다 — 그사이는 창이 쥐고 있다가, 거절되면 누른 단추로 돌려준다
  const held = useRef(null);
  useEffect(() => {
    const el = ref.current; const at = document.activeElement;
    if (busy) { if (at === document.body || (el.contains(at) && at.disabled)) { held.current = at === document.body ? el : at; el.focus(); } return; }
    const b = held.current; held.current = null; if (at === el && b) (b !== el && b.isConnected && !b.disabled ? b : el.querySelector('[data-first]') || el.querySelector('input:not(:disabled), button:not(:disabled)'))?.focus();
  }, [busy]);
  // 초점을 쥔 단추가 잠기거나 사라지면(고른 것이 비워짐 · 같은 이름) 초점이 창 밖(쪽)으로 떨어진다 — 창이 쥔다. 창 안의 다른 곳에 있으면 건드리지 않는다
  useEffect(() => { const el = ref.current; const at = document.activeElement; if (!at || at === document.body || (el.contains(at) && at.disabled && !busy)) el.focus({ preventScroll: true }); });
  const trap = (e) => {
    if (e.key !== 'Tab') return; const all = [...ref.current.querySelectorAll('button, input, a[href], [tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent !== null); if (!all.length) { e.preventDefault(); return; }   // 보내는 중 — 모두 잠겼다
    const a = all[0]; const z = all[all.length - 1]; const now = document.activeElement;
    if (e.shiftKey ? now === a || now === ref.current || !ref.current.contains(now) : now === z || !ref.current.contains(now)) { e.preventDefault(); (e.shiftKey ? z : a).focus(); }
  };
  return (
    <div className={`svs-ov${over ? ` ${over}` : ''}`} {...backdropClose(close)}>
      <EscClose onClose={close} />
      <div ref={ref} className={className} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} onKeyDown={trap}>{children}</div>
    </div>
  );
}

const CAP = 400;
/** 한 vCenter 의 폴더에서 자리 하나 고르기 — ban = 고를 수 없는 줄(id) · here = 지금 자리(id) · wait = 새 모양을 받는 중(지금 고르면 옛 판의 것이라 또 거절된다). */
function PlacePicker({ tree, rootId, here, ban, value, wait, onPick }) {
  const [word, setWord] = useState(''); const [closed, setClosed] = useState(() => new Set());
  const [opened, setOpened] = useState(() => { const s = new Set([rootId]); let n = tree.nodes.get(here); while (n && n.p) { s.add(n.p); n = tree.nodes.get(n.p); } return s; });
  const found = useMemo(() => filterSettings(tree, word, ''), [tree, word]);
  const rows = useMemo(() => settingRows(tree, { opened, found, closed, roots: [rootId] }), [tree, opened, found, closed, rootId]);
  const flip = (id) => (found ? setClosed : setOpened)((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <>
      <label><span className="svt-vh">옮길 곳 찾기</span><input type="search" className="svs-in" data-first placeholder="폴더 찾기" value={word} onChange={(e) => { setWord(e.target.value.slice(0, 200)); setClosed(new Set()); }} /></label>
      <div className="svt-sc scr" role="radiogroup" aria-label="옮길 곳">
        {rows.slice(0, CAP).map(({ n, kids, open }) => {
          const off = ban.has(n.id) || n.id === here; const label = n.root ? `${n.n} / vm` : n.n;
          return (
            <div key={n.id} className="svs-ln">
              {Array.from({ length: n.d }, (_, i) => <i key={i} aria-hidden="true" />)}
              <label className={`svs-r${off ? ' off' : value === n.id ? ' on' : ''}`} title={ban.has(n.id) && n.id !== here ? '자기 자신과 그 하위 폴더로는 옮길 수 없습니다' : label}>
                <input type="radio" name="svs-mv" disabled={off || wait} checked={value === n.id} onChange={() => onPick(n.id)} />
                <span className="svs-nm">{label}</span>
                {kids > 0 ? <button type="button" className="svs-ca" aria-label={`${label} ${open ? '접기' : '펴기'}`} aria-expanded={open} onClick={(e) => { e.preventDefault(); flip(n.id); }}><Ic n={open ? 'chev' : 'chevR'} s={12} w={2.4} /></button> : null}
                {n.s.hidden ? <span className="svs-tag">뺌</span> : null}
                {n.id === here ? <span className="svs-n">지금 자리</span> : n.root ? <span className="svs-n">맨 위</span> : null}
              </label>
            </div>
          );
        })}
        {!rows.length ? <div className="svs-s" style={{ padding: '6px 8px' }}>{q(word.trim(), '이', '가')} 든 폴더가 없습니다.</div> : null}
        {rows.length > CAP ? <div className="svs-s" style={{ padding: '6px 8px' }}>앞의 {int(CAP)}줄만 보입니다. 찾는 말을 더 적어 좁혀 주세요.</div> : null}
      </div>
    </>
  );
}
/** 고른 자리로 가는 단추의 글 — 아직 고르지 않았거나 고른 폴더가 그 사이 없어졌으면 none(없어진 것을 ‘맨 위’ 라고 하지 않는다). */
const goText = (tree, id, none, name, top) => { const n = tree.nodes.get(id); return !n ? none : n.root ? top : name(n.n); };

/** 옮기기 — 옮길 곳 고르기. revNow() = 지금 화면의 판 — 고른 때의 것을 함께 보낸다(onGo(자리, rev)): 고른 뒤 새 모양을 받았는데 남이 그 폴더를 옮겨 두었으면 서버가 거절한다. stale = 거절된 횟수 — 오르면 고른 자리를 비우고 그렇다고 알린다. */
export function MoveDlg({ tree, node, busy, error, stale = 0, wait = false, revNow, onClose, onGo }) {
  const [on, setOn] = useState(null); const to = on?.id || ''; const ban = useMemo(() => selfAndUnder(tree, node.id), [tree, node.id]);
  const [lost, setLost] = useState(false); const had = useRef(false); had.current = !!on; useEffect(() => { if (stale) { setLost(had.current); setOn(null); } }, [stale]);
  return (
    <Dlg label="옮기기 — 옮길 곳 고르기" onClose={onClose} busy={busy}>
      <h3>옮기기 — 옮길 곳 고르기</h3>
      <div className="svs-s">{q(node.n, '을', '를')} 어디 아래로 옮길까요?</div>
      <PlacePicker tree={tree} rootId={idOf(node.vc, '')} here={node.p} ban={ban} value={to} wait={wait} onPick={(id) => { setOn({ id, rev: revNow() }); setLost(false); }} />
      <div className="svs-s">자기 자신과 그 하위 폴더 · 다른 vCenter 는 고를 수 없습니다.</div>
      {error ? <div className="svs-er" role="alert">{error}{lost ? ` ${lostText(0, '고른 자리')}` : ''}</div> : null}
      <div className="svs-row end"><button type="button" className="svs-b" disabled={busy} onClick={onClose}>취소</button><button type="button" className="svs-b p" disabled={busy || !tree.nodes.has(to)} onClick={() => onGo(tree.nodes.get(to), on.rev)}>{goText(tree, to, '옮기기', (n) => `${n} 아래로 옮기기`, '맨 위로 옮기기')}</button></div>
    </Dlg>
  );
}

const specOf = (v) => [v.os, v.vcpu == null ? '' : `${int(v.vcpu)}vCPU`, v.mem == null ? '' : memParts(v.mem).join('')].filter(Boolean).join(' · ') || '사양을 읽지 못함';
/** VM 골라 옮기기 — 이 폴더 바로 아래 VM 만. '바꾸기' 를 누르면 같은 창에서 옮길 곳을 고른다. 고를 때마다 그 목록의 판 번호를 함께 적는다(onGo 의 rev = 그 가운데 가장 오래된 것). stale · wait = 옮기기와 같다. */
export function PickVmDlg({ tree, node, own, batch, busy, error, stale = 0, wait = false, onClose, onGo }) {
  const [on, setOn] = useState(() => new Map()); const [to, setTo] = useState(''); const [pick, setPick] = useState(false); const [tmp, setTmp] = useState('');
  const [lost, setLost] = useState(0); const had = useRef(0); had.current = on.size; useEffect(() => { if (stale) { setLost(had.current); setOn(new Map()); setTo(''); } }, [stale]);
  const vms = own?.vms || []; const n = on.size; const over = batch > 0 && n > batch;
  if (pick) {
    return (
      <Dlg key="pick" label="옮길 곳 고르기" onClose={() => setPick(false)}>
        <h3>VM 골라 옮기기 — 옮길 곳 고르기</h3>
        <PlacePicker tree={tree} rootId={idOf(node.vc, '')} here={node.id} ban={NONE} value={tmp} wait={wait} onPick={setTmp} />
        <div className="svs-s">다른 vCenter 는 고를 수 없습니다.</div>
        <div className="svs-row end"><button type="button" className="svs-b" onClick={() => setPick(false)}>취소</button><button type="button" className="svs-b p" disabled={wait || !tree.nodes.has(tmp)} onClick={() => { setTo(tmp); setPick(false); }}>{goText(tree, tmp, '고르기', (n2) => `${n2}${josa(n2, '으로', '로')} 정하기`, '맨 위로 정하기')}</button></div>
      </Dlg>
    );
  }
  const flip = (k) => { setLost(0); setOn((s) => { const x = new Map(s); if (x.has(k)) x.delete(k); else x.set(k, own.rev); return x; }); };
  const path = !to ? '아직 고르지 않음' : tree.nodes.has(to) ? pathOf(tree, to).slice(1).join(' › ') || '맨 위' : '정해 둔 폴더가 그 사이 없어졌습니다 — 다시 골라 주세요';
  return (
    <Dlg key="main" label="VM 골라 옮기기" onClose={onClose} busy={busy}>
      <h3>VM 골라 옮기기</h3>
      <div className="svs-s">{q(node.n)} 바로 아래 VM {int(own?.vmN ?? node.s.ov)}대 중에서 고릅니다.</div>
      {own ? (
        <div className="svt-sc scr">
          {vms.map((v, i) => <label key={`${v.key}|${i}`} className="svs-li"><input type="checkbox" disabled={wait} checked={on.has(v.key)} onChange={() => flip(v.key)} /> <span className="a">{v.n}</span><span className="svs-s b">{specOf(v)}</span></label>)}
          {own.vmN > vms.length ? <div className="svs-s">앞의 {int(vms.length)}대만 보입니다. 나머지는 ‘VM 찾아 넣기’ 로 옮겨 주세요.</div> : null}
        </div>
      ) : <Loading />}
      <div className="svs-row" style={{ fontSize: 13 }}><span className="svs-2" style={{ minWidth: 0, overflowWrap: 'anywhere' }} title={path}>옮길 곳: {path}</span><button type="button" className="svs-b s" disabled={busy} onClick={() => { setTmp(to); setPick(true); }}>{to ? '바꾸기' : '고르기'}</button></div>
      <div className="svs-s">옮긴 VM 은 vCenter 에서 폴더가 바뀌어도 포탈의 자리를 지킵니다(‘바꾼 곳’ 에 남음).</div>
      {over ? <div className="svs-er" role="alert">한 번에 {int(batch)}대까지 옮길 수 있습니다.</div> : null}
      {error ? <div className="svs-er" role="alert">{error}{lost ? ` ${lostText(0, `고른 VM ${int(lost)}대와 옮길 곳`)}` : ''}</div> : null}
      <div className="svs-row end"><button type="button" className="svs-b" disabled={busy} onClick={onClose}>취소</button><button type="button" className="svs-b p" disabled={busy || !n || !tree.nodes.has(to) || over} onClick={() => onGo(tree.nodes.get(to), [...on.keys()], olderRev(...on.values()))}>{n ? `${int(n)}대 옮기기` : '옮기기'}</button></div>
    </Dlg>
  );
}
const NONE = new Set();

/** 확인 창 — 폴더만 없애기 · 모두 vCenter 모양으로. off = 할 것이 없어졌다(그 사이 남이 했다). */
export function AskDlg({ title, text, go, busy, off = false, error, onClose, onGo }) {
  return (
    <Dlg label={title} onClose={onClose} busy={busy}>
      <h3>{title}</h3>
      <div className="tx">{text}</div>
      {error ? <div className="svs-er" role="alert">{error}</div> : null}
      <div className="svs-row end"><button type="button" className="svs-b" data-first disabled={busy} onClick={onClose}>취소</button><button type="button" className="svs-b d" disabled={busy || off} onClick={onGo}>{go}</button></div>
    </Dlg>
  );
}
