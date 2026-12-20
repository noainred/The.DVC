// 랙 실장도 32회차 R32W-1~4 — 누른 단추 · 창을 연 단추가 그 결과로 사라져 초점이 문서(body)로 빠지던 갈래의 구조 수정(`rackFocus.js`) 회귀.
//   웹 시험 환경에는 DOM 이 없다(vitest environment node · jsdom 미설치) — 판정이 쓰는 DOM 최소 면(parentElement · getAttribute · isConnected ·
//   contains · activeElement · focusin/focusout · MutationObserver)을 흉내 낸 가짜 문서로 본다. 가짜 문서는 Chromium 153 실측 순서를 따른다:
//   초점을 가진 요소를 지우면 **지우는 도중**(요소가 아직 붙어 있을 때) blur · focusout(relatedTarget null)이 나고, 지운 뒤 activeElement 는 body,
//   MutationObserver 는 그 뒤(마이크로태스크). 실제 브라우저 동작은 Chromium 으로 따로 확인한다(rack.md 32회차).
//   배선(어느 자리에 복구 자리를 달았나 · 잠금 모양을 같은 도우미에서 만드는가)은 그린 결과로 본다.
import { describe, it, expect } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import * as F from './rackFocus.js';
import { lockedButtonProps } from './rackView.js';
import { PlaceModal, RackModal, NameModal, TypesModal, DemoNoticeBar } from './RackTool.jsx';
import { RackMaskCensusView, SeenRecordsView } from './RackMaskCensus.jsx';

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOL = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const CENSUS = fs.readFileSync(path.join(here, 'RackMaskCensus.jsx'), 'utf8');
const h = React.createElement;
const noop = () => {};

// ── 가짜 문서 ──────────────────────────────────────────────────────────────
const FOCUSABLE = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A']);
class El {
  constructor(doc, tag, attrs = {}) {
    this.ownerDocument = doc; this.tagName = tag.toUpperCase();
    this.attrs = new Map(Object.entries(attrs).filter(([k]) => k !== 'disabled'));
    this.disabled = !!attrs.disabled; this.children = []; this.parentElement = null; this.ls = new Map(); this.focusCalls = [];
  }
  get tabIndex() { return this.attrs.has('tabindex') ? Number(this.attrs.get('tabindex')) : FOCUSABLE.has(this.tagName) ? 0 : -1; }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  removeAttribute(k) {
    this.attrs.delete(k);
    // 33회차: Chromium 은 초점을 가진 칸의 tabindex 를 떼면(원래 초점을 받지 않는 칸) 초점을 body 로 내리고 blur 를 낸다(에이전트 실측 c1order)
    const doc = this.ownerDocument;
    if (k === 'tabindex' && doc.activeElement === this && !FOCUSABLE.has(this.tagName)) {
      doc.activeElement = doc.body; this.dispatch('blur', { relatedTarget: null }, false); this.dispatch('focusout', { relatedTarget: null }, true);
    }
  }
  append(...cs) { for (const c of cs) { c.parentElement = this; this.children.push(c); } return this; }
  get isConnected() { let n = this; while (n.parentElement) n = n.parentElement; return n === this.ownerDocument.documentElement; }
  contains(x) { for (let n = x; n; n = n.parentElement) if (n === this) return true; return false; }
  addEventListener(t, fn, o) { const a = this.ls.get(t) || []; a.push({ fn, once: !!o?.once }); this.ls.set(t, a); }
  removeEventListener(t, fn) { this.ls.set(t, (this.ls.get(t) || []).filter((x) => x.fn !== fn)); }
  listenerCount(t) { return (this.ls.get(t) || []).length; }
  dispatch(t, ev, bubbles) {
    const e = { type: t, target: this, ...ev };
    for (let n = this; n; n = bubbles ? n.parentElement : null) {
      for (const x of [...(n.ls.get(t) || [])]) { if (x.once) n.removeEventListener(t, x.fn); x.fn(e); }
    }
  }
  focus(opts) { this.focusCalls.push(opts); this.ownerDocument.setFocus(this); }
  /** 지운다 — quiet 면 focusout 을 내지 않는 브라우저 흉내(MutationObserver 만으로 판정하는 길). */
  remove({ quiet = false } = {}) {
    const doc = this.ownerDocument; const a = doc.activeElement;
    const had = a && a !== doc.body && this.contains(a);
    if (had && !quiet) { a.dispatch('blur', { relatedTarget: null }, false); a.dispatch('focusout', { relatedTarget: null }, true); }
    const p = this.parentElement;
    p.children = p.children.filter((c) => c !== this); this.parentElement = null;
    if (had) doc.activeElement = doc.body;
    doc.pending.push(p);
  }
}
function makeDoc() {
  const doc = { pending: [], observers: [], queue: [] };
  const mk = (tag, attrs) => new El(doc, tag, attrs);
  doc.documentElement = mk('html'); doc.body = mk('body'); doc.documentElement.append(doc.body);
  doc.activeElement = doc.body;
  doc.getElementById = (id) => {
    const walk = (n) => { if (n.getAttribute('id') === id) return n; for (const c of n.children) { const r = walk(c); if (r) return r; } return null; };
    return walk(doc.documentElement);
  };
  doc.setFocus = (el) => {
    const old = doc.activeElement;
    if (old === el) return;
    // blur 처리기 안의 activeElement 는 body(Chromium 실측 — 33회차: Tab 으로 옮김 · 배경 누름은 body, 창을 떠남만 그 요소 그대로)
    if (old && old !== doc.body) { doc.activeElement = doc.body; old.dispatch('blur', { relatedTarget: el }, false); old.dispatch('focusout', { relatedTarget: el }, true); }
    doc.activeElement = el;
    el.dispatch('focus', { relatedTarget: old }, false); el.dispatch('focusin', { relatedTarget: old }, true);
  };
  /** 사용자가 초점을 받지 않는 배경을 눌렀다 — 초점이 body 로(요소는 남아 있다). */
  doc.clickBackground = () => { const old = doc.activeElement; doc.activeElement = doc.body; if (old && old !== doc.body) { old.dispatch('blur', { relatedTarget: null }, false); old.dispatch('focusout', { relatedTarget: null }, true); } };
  /** 브라우저 창을 떠났다(다른 프로그램 · 확인 창) — focusout 은 나지만 activeElement 는 그대로. */
  doc.leaveWindow = () => { const a = doc.activeElement; if (a && a !== doc.body) { a.dispatch('blur', { relatedTarget: null }, false); a.dispatch('focusout', { relatedTarget: null }, true); } };
  /** 34회차: 마우스로 el 을 누른다 — pointerdown(조상까지) 뒤 기본 동작: 가장 가까운 초점 받는 조상(자신 포함 · tabindex 있거나 원래 초점을 받는 요소)으로, 없으면 body(Chromium). */
  doc.pointerDown = (el) => {
    el.dispatch('pointerdown', {}, true);
    let n = el; while (n && n !== doc.body && !(n.hasAttribute('tabindex') || FOCUSABLE.has(n.tagName))) n = n.parentElement;
    if (n && n !== doc.body) doc.setFocus(n); else doc.clickBackground();
  };
  doc.MO = class { constructor(cb) { this.cb = cb; this.root = null; doc.observers.push(this); } observe(root) { this.root = root; } disconnect() { this.root = null; } };
  doc.flushMO = () => { const ps = doc.pending.splice(0); for (const o of [...doc.observers]) if (o.root && ps.some((p) => o.root.contains(p))) o.cb([]); };
  doc.later = (fn) => { doc.queue.push(fn); };
  doc.runLater = () => { for (const fn of doc.queue.splice(0)) fn(); };
  /** 지운 뒤 브라우저 순서대로 — MutationObserver(마이크로태스크) → setTimeout. */
  doc.settle = () => { doc.flushMO(); doc.runLater(); };
  return { doc, mk };
}
const RA = F.RESCUE_ATTR;

/**
 * 랙 화면 흉내: body > aside(뿌리 밖 · 메뉴 단추) + root[자리] > (panel[자리] > banner > retry, ok) + dialog(role=dialog) > dlgBody[자리] > (box > dlgRetry, name input)
 */
function scene() {
  const { doc, mk } = makeDoc();
  const aside = mk('div', { [RA]: '' }); const menu = mk('button'); aside.append(menu);   // 뿌리 밖 조상에 자리가 있어도 쓰지 않는다
  const root = mk('div', { [RA]: '' });
  const panel = mk('div', { [RA]: '' }); const banner = mk('div'); const retry = mk('button'); const ok = mk('button');
  banner.append(retry); panel.append(banner, ok);
  const dialog = mk('div', { role: 'dialog' }); const dlgBody = mk('div', { [RA]: '' }); const box = mk('div', { [RA]: '' }); const dlgRetry = mk('button'); const nameInput = mk('input', { id: 'nm' });
  box.append(dlgRetry); dlgBody.append(box, nameInput); dialog.append(dlgBody);
  root.append(panel, dialog);
  const wrap = mk('div', { [RA]: '' }); wrap.append(root);   // 뿌리 위 조상의 자리도 쓰지 않는다
  doc.body.append(aside, wrap);
  const detach = F.attachFocusRescue(root, { MutationObserver: doc.MO, later: doc.later });
  return { doc, mk, aside, menu, root, panel, banner, retry, ok, dialog, dlgBody, box, dlgRetry, nameInput, wrap, detach };
}

describe('R32W: 판정 조각(순수)', () => {
  it('rescueChain — 안쪽부터 · 뿌리에서 멈춘다(뿌리 위 자리는 넣지 않는다)', () => {
    const s = scene();
    expect(F.rescueChain(s.retry, s.root)).toEqual([s.panel, s.root]);
    expect(F.rescueChain(s.ok, s.root)).toEqual([s.panel, s.root]);
  });
  it('rescueChain — 창 안이면 그 창 안의 자리만(창 밖 뿌리 · 판으로 옮기면 열린 창 뒤로 초점이 나간다)', () => {
    const s = scene();
    expect(F.dialogOf(s.dlgRetry)).toBe(s.dialog);
    expect(F.dialogOf(s.retry)).toBe(null);
    expect(F.rescueChain(s.dlgRetry, s.root)).toEqual([s.box, s.dlgBody]);
  });
  it('focusLost — body · 뿌리 · 없음', () => {
    const { doc, mk } = makeDoc(); const b = mk('button'); doc.body.append(b);
    expect(F.focusLost(doc)).toBe(true);
    doc.activeElement = doc.documentElement; expect(F.focusLost(doc)).toBe(true);
    doc.activeElement = null; expect(F.focusLost(doc)).toBe(true);
    doc.activeElement = b; expect(F.focusLost(doc)).toBe(false);
    expect(F.focusLost(undefined)).toBe(true);
  });
  it('rescueTargetOf — 떨어진 자리는 건너뛰고 붙은 첫 자리 · 자리 값이 id 면 그 칸(자리 안 · 잠기지 않았을 때만)', () => {
    const { doc, mk } = makeDoc();
    const outer = mk('div', { [RA]: '' }); const inner = mk('div', { [RA]: 'tgt' }); const tgt = mk('input', { id: 'tgt' }); const gone = mk('div', { [RA]: '' });
    inner.append(tgt); outer.append(inner); doc.body.append(outer);
    expect(F.rescueTargetOf([gone, outer], doc)).toBe(outer);           // gone 은 문서에 없다
    expect(F.rescueTargetOf([inner, outer], doc)).toBe(tgt);            // 자리 값 = id → 그 칸
    tgt.disabled = true;
    expect(F.rescueTargetOf([inner, outer], doc)).toBe(inner);          // 잠긴 칸이면 자리 자체
    tgt.disabled = false;
    const other = mk('div', { [RA]: 'tgt2' }); const stray = mk('input', { id: 'tgt2' }); outer.append(other); doc.body.append(stray);
    expect(F.rescueTargetOf([other], doc)).toBe(other);                 // 그 id 가 자리 밖이면 자리 자체
    const noTarget = mk('div', { [RA]: 'none' }); outer.append(noTarget);
    expect(F.rescueTargetOf([noTarget], doc)).toBe(noTarget);           // 그 id 가 없으면 자리 자체
    expect(F.rescueTargetOf([], doc)).toBe(null);
    expect(F.rescueTargetOf(null, doc)).toBe(null);
  });
  it('moveFocus — 초점을 받지 않는 칸이면 tabindex=-1 을 잠깐 붙이고(떠나면 뗀다) · 화면은 굴리지 않는다', () => {
    const { doc, mk } = makeDoc(); const div = mk('div'); const btn = mk('button'); const tabbed = mk('div', { tabindex: '0' }); doc.body.append(div, btn, tabbed);
    expect(F.moveFocus(div)).toBe(true);
    expect(doc.activeElement).toBe(div);
    expect(div.getAttribute('tabindex')).toBe('-1');
    expect(div.focusCalls).toEqual([{ preventScroll: true }]);
    btn.focus();                                                         // 떠나면 뗀다
    expect(div.hasAttribute('tabindex')).toBe(false);
    expect(div.listenerCount('blur')).toBe(0);
    F.moveFocus(btn);                                                    // 원래 초점을 받는 요소는 건드리지 않는다
    expect(btn.hasAttribute('tabindex')).toBe(false);
    F.moveFocus(tabbed);
    expect(tabbed.getAttribute('tabindex')).toBe('0');
    btn.focus();
    expect(tabbed.getAttribute('tabindex')).toBe('0');                   // 원래 있던 tabindex 는 떼지 않는다
    expect(F.moveFocus(null)).toBe(false);
    expect(F.moveFocus({})).toBe(false);
  });
});

describe('R32W-1 · 4: 누른 단추가 그 결과로 사라지면 가까운 자리로(뿌리에 건 규칙 하나)', () => {
  it('본문: 다시 시도 단추가 든 배너가 사라지면 → 판(가까운 자리)으로 · 한 번만', () => {
    const s = scene();
    s.retry.focus();
    s.banner.remove();
    expect(s.doc.activeElement).toBe(s.doc.body);   // 브라우저가 body 로 떨어뜨린 직후
    s.doc.settle();
    expect(s.doc.activeElement).toBe(s.panel);
    expect(s.panel.getAttribute('tabindex')).toBe('-1');
    expect(s.panel.focusCalls).toHaveLength(1);
    s.doc.settle(); s.doc.runLater();
    expect(s.panel.focusCalls).toHaveLength(1);    // 두 길(MO · focusout)이 겹쳐도 한 번
  });
  it('setTimeout 이 MutationObserver 보다 먼저 돌아도 같은 결과', () => {
    const s = scene();
    s.retry.focus(); s.banner.remove();
    s.doc.runLater(); s.doc.flushMO();
    expect(s.doc.activeElement).toBe(s.panel);
    expect(s.panel.focusCalls).toHaveLength(1);
  });
  it('focusout 을 내지 않는 브라우저 — MutationObserver 만으로 옮긴다', () => {
    const s = scene();
    s.retry.focus(); s.banner.remove({ quiet: true });
    expect(s.doc.queue).toHaveLength(0);
    s.doc.flushMO();
    expect(s.doc.activeElement).toBe(s.panel);
  });
  it('MutationObserver 가 없는 환경 — focusout 만으로 옮긴다', () => {
    const { doc, mk } = makeDoc();
    const root = mk('div', { [RA]: '' }); const spot = mk('div', { [RA]: '' }); const b = mk('button'); spot.append(b); root.append(spot); doc.body.append(root);
    F.attachFocusRescue(root, { later: doc.later });   // MutationObserver 없음(node 의 globalThis)
    b.focus(); b.remove(); doc.runLater();
    expect(doc.activeElement).toBe(spot);
  });
  it('자리째 사라지고 바깥 자리가 뿌리뿐이면 옮기지 않는다(33회차 R33W-1 — 뿌리로 옮기면 다음 Tab 이 화면 처음으로 간다)', () => {
    const s = scene();
    s.retry.focus(); s.panel.remove(); s.doc.settle();
    expect(s.doc.activeElement).toBe(s.doc.body);
    expect(s.root.focusCalls).toHaveLength(0);
  });
  it('창 안: 오류 상자째 사라지면 창 본문 자리로(창 밖으로 나가지 않는다)', () => {
    const s = scene();
    s.dlgRetry.focus(); s.dlgRetry.remove(); s.doc.settle();
    expect(s.doc.activeElement).toBe(s.box);
    s.dlgRetry2 = s.mk('button'); s.box.append(s.dlgRetry2);
    s.dlgRetry2.focus(); s.box.remove(); s.doc.settle();
    expect(s.doc.activeElement).toBe(s.dlgBody);
  });
  it('창 안에 붙은 자리가 하나도 없으면 옮기지 않는다(창 밖 뿌리로 옮기면 열린 창 뒤로 나간다)', () => {
    const s = scene();
    s.dlgRetry.focus(); s.dlgBody.remove(); s.doc.settle();
    expect(s.doc.activeElement).toBe(s.doc.body);
    expect(s.root.focusCalls).toHaveLength(0);
  });
  it('창이 닫혀 통째로 사라지면 옮기지 않는다 — 연 자리로 되돌리는 쪽이 맡는다', () => {
    const s = scene();
    s.nameInput.focus(); s.dialog.remove(); s.doc.settle();
    expect(s.doc.activeElement).toBe(s.doc.body);
    for (const n of [s.root, s.panel, s.wrap]) expect(n.focusCalls).toHaveLength(0);
  });
  it('자리 값이 id 면 그 칸으로(랙 종류 창 — 지운 줄의 단추가 사라지면 이름 칸)', () => {
    const { doc, mk } = makeDoc();
    const root = mk('div', { [RA]: '' }); const dlg = mk('div', { role: 'dialog' }); const body = mk('div', { [RA]: 'tn' });
    const row = mk('div'); const del = mk('button'); const height = mk('input'); const name = mk('input', { id: 'tn' });
    row.append(del); body.append(row, name, height); dlg.append(body); root.append(dlg); doc.body.append(root);
    F.attachFocusRescue(root, { MutationObserver: doc.MO, later: doc.later });
    del.focus(); row.remove(); doc.settle();
    expect(doc.activeElement).toBe(name);
    expect(name.hasAttribute('tabindex')).toBe(false);
  });
});

describe('R32W-3: 사용자가 옮긴 초점은 빼앗지 않는다', () => {
  it('지우는 동안 창 안 다른 칸으로 옮겼으면 — 줄이 사라져도 그 칸에 남는다', () => {
    const { doc, mk } = makeDoc();
    const root = mk('div', { [RA]: '' }); const body = mk('div', { [RA]: 'tn' });
    const row = mk('div'); const del = mk('button'); const name = mk('input', { id: 'tn' }); const height = mk('input');
    row.append(del); body.append(row, name, height); root.append(body); doc.body.append(root);
    F.attachFocusRescue(root, { MutationObserver: doc.MO, later: doc.later });
    del.focus(); doc.settle();
    height.focus(); doc.settle();   // 응답을 기다리는 동안 높이 칸으로
    row.remove(); doc.settle();
    expect(doc.activeElement).toBe(height);
    expect(name.focusCalls).toHaveLength(0);
  });
  it('뿌리 밖(메뉴)으로 옮긴 뒤 그 단추가 사라져도 — 메뉴에 남는다', () => {
    const s = scene();
    s.retry.focus(); s.menu.focus(); s.doc.settle();
    s.banner.remove(); s.doc.settle();
    expect(s.doc.activeElement).toBe(s.menu);
    expect(s.panel.focusCalls).toHaveLength(0);
  });
  it('사용자가 배경을 눌러 스스로 초점을 뺐으면 — 나중에 그 단추가 사라져도 옮기지 않는다', () => {
    const s = scene();
    s.retry.focus(); s.doc.clickBackground(); s.doc.settle();
    s.banner.remove(); s.doc.settle();
    expect(s.doc.activeElement).toBe(s.doc.body);
    expect(s.panel.focusCalls).toHaveLength(0);
  });
  it('브라우저 창을 잠깐 떠난 것(확인 창 · 다른 프로그램)은 잊지 않는다 — 돌아와 단추가 사라지면 옮긴다', () => {
    const s = scene();
    s.retry.focus(); s.doc.leaveWindow(); s.doc.settle();
    s.banner.remove(); s.doc.settle();
    expect(s.doc.activeElement).toBe(s.panel);
  });
  it('뗀 뒤에는 아무것도 하지 않는다(리스너 · 관찰 모두 뗀다)', () => {
    const s = scene();
    s.retry.focus();
    s.detach();
    expect(s.root.listenerCount('focusin')).toBe(0);
    expect(s.root.listenerCount('focusout')).toBe(0);
    s.banner.remove(); s.doc.settle();
    expect(s.doc.activeElement).toBe(s.doc.body);
    expect(F.attachFocusRescue(null)()).toBe(undefined);
  });
});

describe('R32W-2: 창을 닫은 뒤 — 연 단추로, 사라졌으면 연 때 적어 둔 자리로', () => {
  it('openerOf — 연 요소와 그 자리 사슬', () => {
    const s = scene();
    s.ok.focus();
    expect(F.openerOf(s.doc, s.root)).toEqual({ el: s.ok, chain: [s.panel, s.root] });
    s.doc.clickBackground();
    expect(F.openerOf(s.doc, s.root)).toEqual({ el: s.doc.body, chain: [] });   // body 의 부모(html)는 자리가 아니다
  });
  it('연 단추가 남아 있으면 그 단추로', () => {
    const s = scene();
    s.ok.focus(); const saved = F.openerOf(s.doc, s.root);
    s.nameInput.focus(); s.dialog.remove(); s.doc.settle();
    expect(F.restoreFocusAfterClose(saved, s.doc)).toBe('opener');
    expect(s.doc.activeElement).toBe(s.ok);
  });
  it('연 단추가 그 저장으로 사라졌으면 그 단추의 자리로(장비 빼기 · 랙 지우기 · 미배치 놓기)', () => {
    const s = scene();
    s.ok.focus(); const saved = F.openerOf(s.doc, s.root);
    s.nameInput.focus(); s.dialog.remove(); s.ok.remove(); s.doc.settle();
    expect(F.restoreFocusAfterClose(saved, s.doc)).toBe('rescue');
    expect(s.doc.activeElement).toBe(s.panel);
  });
  it('그 사이 초점이 다른 곳에 있으면 빼앗지 않는다', () => {
    const s = scene();
    s.ok.focus(); const saved = F.openerOf(s.doc, s.root);
    s.ok.remove(); s.menu.focus();
    expect(F.restoreFocusAfterClose(saved, s.doc)).toBe(null);
    expect(s.doc.activeElement).toBe(s.menu);
  });
  it('연 요소가 body(초점 없이 열었음)이고 자리도 없으면 아무것도 하지 않는다', () => {
    const s = scene();
    expect(F.restoreFocusAfterClose({ el: s.doc.body, chain: [] }, s.doc)).toBe(null);
    expect(F.restoreFocusAfterClose(null, s.doc)).toBe(null);
    expect(s.doc.activeElement).toBe(s.doc.body);
  });
  it('늦게 사라지는 연 단추(전산실 지우기 — 닫힌 뒤 다음 전산실을 읽는 동안 단추가 사라짐)는 뿌리 규칙이 이어 받는다', () => {
    const s = scene();
    s.ok.focus(); const saved = F.openerOf(s.doc, s.root);
    s.nameInput.focus(); s.dialog.remove(); s.doc.settle();
    expect(F.restoreFocusAfterClose(saved, s.doc)).toBe('opener');   // 닫힐 때는 남아 있다
    s.doc.settle();
    s.ok.remove(); s.doc.settle();                                      // 나중에 사라진다
    expect(s.doc.activeElement).toBe(s.panel);
  });
});

describe('R32W: 잠금 모양은 같은 잠금 값으로(lockedButtonProps 세 번째 인자)', () => {
  const st = { height: 32, cursor: 'pointer', color: 'red' };
  it('잠그면 흐림 · 금지 커서를 얹는다(원본은 건드리지 않는다) · 풀리면 원본 그대로', () => {
    const fn = () => 1;
    expect(lockedButtonProps(true, fn, st)).toEqual({ 'aria-disabled': true, onClick: undefined, style: { height: 32, cursor: 'not-allowed', color: 'red', opacity: 0.5 } });
    expect(st).toEqual({ height: 32, cursor: 'pointer', color: 'red' });
    const p = lockedButtonProps(false, fn, st);
    expect(p).toEqual({ onClick: fn, style: st });
    expect(p.style).toBe(st);
  });
  it('style 을 넘기지 않으면 예전 그대로(style 열쇠 없음)', () => {
    expect('style' in lockedButtonProps(true, noop)).toBe(false);
    expect('style' in lockedButtonProps(false, noop)).toBe(false);
  });
  /** 소스에서 `{...lockedButtonProps(` · `{...editButtonProps(`(고치기 단추 — 잠금 + 사유 · 46회차 R46W-2) 부르는 자리마다 [인자 수, 같은 단추 태그에 style= 가 따로 있나]. */
  const callSites = (src) => {
    const out = [];
    for (const tok of ['{...lockedButtonProps(', '{...editButtonProps(']) {
    let i = 0;
    while ((i = src.indexOf(tok, i)) !== -1) {
      const start = i + tok.length;
      let depth = 0; let args = 1; let j = start; let q = null;
      for (; j < src.length; j += 1) {
        const c = src[j];
        if (q) { if (c === '\\') j += 1; else if (c === q) q = null; continue; }
        if (c === '\'' || c === '"' || c === '`') { q = c; continue; }
        if ('([{'.includes(c)) depth += 1;
        else if (')]}'.includes(c)) { if (depth === 0) break; depth -= 1; } else if (c === ',' && depth === 0) args += 1;
      }
      const tagStart = src.lastIndexOf('<button', i);
      out.push({ args, ownStyle: /\sstyle=\{/.test(src.slice(tagStart, i)), at: src.slice(start, start + 40) });
      i = j;
    }
    }
    return out;
  };
  it('랙 화면 · 가림 집계의 잠금 단추는 모두 모양을 도우미에 넘기고 style 을 따로 주지 않는다(모양과 실제 잠금이 어긋날 수 없게)', () => {
    const tool = callSites(TOOL); const census = callSites(CENSUS);
    expect(tool).toHaveLength(13);   // 데모 1 · 장비 2 · 랙 2 · 이름 2 · 랙 종류 2 · 되돌리기 확인 1 · 엑셀 1 · 고치기 열기 2(랙 고치기 · 상세 — 45회차 R45W-1 · 46회차부터 editButtonProps)
    expect(census).toHaveLength(3);
    for (const c of [...tool, ...census]) expect(c, c.at).toMatchObject({ args: 3, ownStyle: false });
  });
  /** 그린 html 에서 글자가 `label` 인 단추의 여는 태그. */
  const tag = (html, label) => {
    const m = html.match(new RegExp(`<button[^>]*>${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</button>`));
    if (!m) throw new Error(`단추 없음: ${label}`);
    return m[0].slice(0, m[0].indexOf('>') + 1);
  };
  const lookLocked = (t) => /aria-disabled="true"/.test(t) && /opacity:0\.5/.test(t) && /cursor:not-allowed/.test(t);
  const lookOpen = (t) => !/aria-disabled/.test(t) && !/opacity/.test(t) && /cursor:pointer/.test(t);
  it('그린 결과 — 잠긴 단추는 흐림 · 금지 커서, 열린 단추는 그대로(장비 · 랙 · 이름 · 랙 종류 · 데모 · 가림 집계)', () => {
    const racks = [{ id: 'r1', name: 'A1', heightU: 42 }];
    const init = { id: 'p1', rackId: 'r1', uStart: 3, uSize: 2, face: 'full', kind: 'server', label: 'x' };
    const pl = (busy) => renderToStaticMarkup(h(PlaceModal, { init, racks, onClose: noop, onSave: noop, onRemove: noop, busy, saving: busy, error: '' }));
    expect(lookLocked(tag(pl(true), '장비 빼기'))).toBe(true); expect(lookLocked(tag(pl(true), '저장 중…'))).toBe(true);
    expect(lookOpen(tag(pl(false), '장비 빼기'))).toBe(true); expect(lookOpen(tag(pl(false), '저장'))).toBe(true);
    const rk = (busy) => renderToStaticMarkup(h(RackModal, { init: { id: 'r1', name: 'A1' }, types: [], onClose: noop, onSave: noop, onRemove: noop, busy, saving: false, error: '' }));
    expect(lookLocked(tag(rk(true), '랙 지우기(빈 랙만)'))).toBe(true); expect(lookOpen(tag(rk(false), '랙 지우기(빈 랙만)'))).toBe(true);
    const nm = (v, busy) => renderToStaticMarkup(h(NameModal, { title: 't', init: v, onClose: noop, onSave: noop, onRemove: noop, removeLabel: '지우기', busy, saving: false, error: '' }));
    expect(lookLocked(tag(nm('', false), '저장'))).toBe(true);           // 이름이 비면 잠금(busy 아님)
    expect(lookOpen(tag(nm('a', false), '저장'))).toBe(true);
    expect(lookLocked(tag(nm('a', true), '지우기'))).toBe(true);
    const ty = (busy) => renderToStaticMarkup(h(TypesModal, { types: [{ id: 't1', name: 'n', heightU: 42 }], onClose: noop, onAdd: noop, onRemove: noop, busy, error: '' }));
    expect(lookLocked(tag(ty(true), '지우기'))).toBe(true); expect(lookOpen(tag(ty(false), '지우기'))).toBe(true);
    expect(lookLocked(tag(ty(false), '추가'))).toBe(true);              // 이름 칸이 비어 있다
    const demo = (busy) => renderToStaticMarkup(h(DemoNoticeBar, { notice: { text: 't', accept: { corpId: 'c', name: 'n' } }, busy, onAccept: noop }));
    expect(lookLocked(tag(demo(true), '실제 자료로 받아들이기'))).toBe(true); expect(lookOpen(tag(demo(false), '실제 자료로 받아들이기'))).toBe(true);
    const cv = (busy) => renderToStaticMarkup(h(RackMaskCensusView, { data: null, err: null, busy, onReload: noop }));
    expect(lookLocked(tag(cv(true), '세는 중…'))).toBe(true); expect(lookOpen(tag(cv(false), '다시 세기'))).toBe(true);
    const list = { stale: [{ kind: 'addr', key: 'k1', value: '10.0.0.1', corpId: 'c' }], staleTotal: 1 };
    const sr = (busy, items) => renderToStaticMarkup(h(SeenRecordsView, { cap: null, sat: null, busy, err: null, msg: '', list, sel: new Set(), items, onLoad: noop, onPickAll: noop, onForget: noop, onToggle: noop }));
    expect(lookLocked(tag(sr(true, []), '지금 쓰이지 않는 기록 보기'))).toBe(true); expect(lookOpen(tag(sr(false, []), '지금 쓰이지 않는 기록 보기'))).toBe(true);
    expect(lookLocked(tag(sr(false, []), '고른 0건 지우기'))).toBe(true);
    expect(lookOpen(tag(sr(false, [{ k: 1 }]), '고른 1건 지우기'))).toBe(true);
    expect(tag(sr(false, [{ k: 1 }]), '고른 1건 지우기')).toMatch(/border-color:var\(--red\)/);
  });
});

describe('R32W: 배선 — 복구 자리 · 연 자리 되돌림', () => {
  const anchors = (html) => (html.match(/data-focus-rescue="[^"]*"/g) || []);
  it('창 본문 뿌리에 자리(장비 · 랙 · 이름 · 랙 종류 · 가림 집계 본문 · 기록 절)', () => {
    const racks = [{ id: 'r1', name: 'A1', heightU: 42 }];
    expect(renderToStaticMarkup(h(PlaceModal, { init: { rackId: 'r1' }, racks, onClose: noop, onSave: noop, busy: false, error: '' }))).toMatch(/role="dialog"[^>]*>[\s\S]*<div data-focus-rescue=""/);
    expect(anchors(renderToStaticMarkup(h(RackModal, { init: {}, types: [], onClose: noop, onSave: noop, busy: false, error: '' })))).toEqual(['data-focus-rescue=""']);
    expect(anchors(renderToStaticMarkup(h(NameModal, { title: 't', onClose: noop, onSave: noop, busy: false, error: '' })))).toEqual(['data-focus-rescue=""']);
    expect(anchors(renderToStaticMarkup(h(RackMaskCensusView, { data: null, err: null, busy: false, onReload: noop })))).toEqual(['data-focus-rescue=""']);
    expect(anchors(renderToStaticMarkup(h(SeenRecordsView, { cap: null, sat: null, busy: false, err: null, msg: '', list: null, sel: new Set(), items: [], onLoad: noop, onPickAll: noop, onForget: noop, onToggle: noop })))).toEqual(['data-focus-rescue=""']);
  });
  it('랙 종류 창 — 자리 값 = 이름 칸 id(그 칸이 자리 안에 있다) · 지운 뒤 조건 없이 옮기던 배선은 없다', () => {
    const html = renderToStaticMarkup(h(TypesModal, { types: [{ id: 't1', name: 'n', heightU: 42 }], onClose: noop, onAdd: noop, onRemove: noop, busy: false, error: '' }));
    expect(anchors(html)).toEqual(['data-focus-rescue="rk-type-name"']);
    const inner = html.slice(html.indexOf('data-focus-rescue="rk-type-name"'));
    expect(inner).toMatch(/<input id="rk-type-name"/);
    expect(html.match(/id="rk-type-name"/g)).toHaveLength(1);
    expect(TOOL).not.toMatch(/nameRef/);
    expect(TOOL).toContain("{...lockedButtonProps(locked, () => act({ kind: 'remove', id: t.id }, () => onRemove(t.id)), btn)}>{typeButtonText('remove', { busy, acting, id: t.id })}</button>");   // 48회차 R48W-1: 누른 단추를 기억(act) · 글은 typeButtonText · 49회차 R49W-2: 잠금은 typesLocked
  });
  it('랙 화면 본체 — 뿌리에 규칙 · 본문 자리(편집 줄 · 랙 판 · 상세 · 미배치) · 판 기록 창(본문 · 상세 칸)', () => {
    expect(TOOL).toContain("import { useFocusRescue, openerOf, restoreFocusAfterClose } from './rackFocus.js';");
    expect(TOOL).toContain('const [rescueRef, rescueRoot] = useFocusRescue();');
    expect(TOOL).toContain('<div ref={rescueRef} data-focus-rescue="" style={{ display: \'flex\', flexDirection: \'column\', gap: 12, minWidth: 0 }}>');
    expect(TOOL).toContain('lastFocus.current = openerOf(document, rescueRoot.current);');
    expect(TOOL).toContain('if (saved) restoreFocusAfterClose(saved, document);');
    expect(TOOL).not.toMatch(/el\.isConnected && typeof el\.focus === 'function'\) el\.focus\(\)/);   // 옛 되돌림(사라진 단추면 아무 데도 안 감)
    for (const s of [
      '<div data-focus-rescue="" style={{ display: \'flex\', flexWrap: \'wrap\', alignItems: \'center\', gap: 10, padding: \'10px 14px\', border: \'1px solid var(--accent)\'',
      '<div data-focus-rescue="" style={{ ...card, flex: \'999 1 560px\' }}>',
      '<div data-focus-rescue="" style={card}>\n                <Detail ',
      '<div data-focus-rescue="" style={card}>\n                <div style={{ display: \'flex\', alignItems: \'center\', gap: 8, padding: \'10px 14px\' }}>\n                  <strong>미배치 서버</strong>',
      '<Modal title={`판 기록 — ${corpName}`} onClose={onClose} width={980}>\n      <div data-focus-rescue="" ',
      '<div data-focus-rescue="" style={{ flex: \'2 1 420px\', minWidth: 0, display: \'flex\', flexDirection: \'column\', gap: 10 }}>',
    ]) expect(TOOL).toContain(s);
    // 훅은 조기 return 위에서 부른다
    expect(TOOL.indexOf('useFocusRescue();')).toBeLessThan(TOOL.indexOf("if (!tree) return <Loading label=\"랙 실장도\" />;"));
  });
});

describe('33회차 R33W-1 · 2 · 3: 32회차 초점 규칙이 만든 것', () => {
  it('R33W-1 본문: 가까운 자리가 뿌리뿐이면 옮기지 않는다(MO · focusout 두 길 모두) — 브라우저의 Tab 시작점에 맡긴다', () => {
    const { doc, mk } = makeDoc();
    const root = mk('div', { [RA]: '' }); const bar = mk('div'); const close = mk('button'); bar.append(close); root.append(bar); doc.body.append(root);
    F.attachFocusRescue(root, { MutationObserver: doc.MO, later: doc.later });
    close.focus(); bar.remove(); doc.settle();
    expect(doc.activeElement).toBe(doc.body);
    expect(root.focusCalls).toHaveLength(0);
    expect(root.hasAttribute('tabindex')).toBe(false);
    const b2 = mk('button'); root.append(b2); b2.focus(); b2.remove({ quiet: true }); doc.flushMO();
    expect(root.focusCalls).toHaveLength(0);
  });
  it('R33W-1 창을 닫은 뒤 되돌리기는 뿌리를 쓴다(창은 문서 끝 — body 에 두면 다음 Tab 이 페이지 처음으로)', () => {
    const s = scene();
    const lone = s.mk('button'); s.root.append(lone);
    lone.focus(); const saved = F.openerOf(s.doc, s.root);
    expect(saved.chain).toEqual([s.root]);
    s.nameInput.focus(); s.dialog.remove(); lone.remove(); s.doc.settle();
    expect(s.doc.activeElement).toBe(s.doc.body);                 // 본문 규칙은 옮기지 않았다
    expect(F.restoreFocusAfterClose(saved, s.doc)).toBe('rescue');
    expect(s.doc.activeElement).toBe(s.root);
  });
  it('R33W-2 복구한 칸에서 브라우저 탭 · 창을 잠깐 떠났다 돌아와도 초점 · tabindex 가 남는다 — 정말 떠날 때만 뗀다', () => {
    const s = scene();
    s.retry.focus(); s.banner.remove(); s.doc.settle();
    expect(s.doc.activeElement).toBe(s.panel);
    s.doc.leaveWindow();
    expect(s.doc.activeElement).toBe(s.panel);
    expect(s.panel.getAttribute('tabindex')).toBe('-1');
    s.doc.leaveWindow();                                            // 여러 번 떠나도
    expect(s.panel.getAttribute('tabindex')).toBe('-1');
    expect(s.panel.listenerCount('blur')).toBe(1);
    s.ok.focus();                                                   // 정말 떠나면 뗀다(리스너도)
    expect(s.panel.hasAttribute('tabindex')).toBe(false);
    expect(s.panel.listenerCount('blur')).toBe(0);
    expect(s.doc.activeElement).toBe(s.ok);
  });
  it('R33W-2 배경을 눌러 뺀 초점도 뗀다', () => {
    const { doc, mk } = makeDoc(); const div = mk('div'); doc.body.append(div);
    F.moveFocus(div); doc.clickBackground();
    expect(div.hasAttribute('tabindex')).toBe(false);
    expect(div.listenerCount('blur')).toBe(0);
  });
  it('R33W-3 rescueRefOf — 같은 요소를 다시 받으면 떼지 않는다 · null 이면 뗀다 · 다른 요소면 바꿔 단다', () => {
    const log = [];
    const attach = (el) => { log.push(['attach', el.n]); return () => log.push(['detach', el.n]); };
    const { ref, rootRef } = F.rescueRefOf(attach);
    const a = { n: 'a' }; const b = { n: 'b' };
    ref(a); ref(a);
    expect(log).toEqual([['attach', 'a']]);
    expect(rootRef.current).toBe(a);
    ref(null); ref(null);
    expect(log).toEqual([['attach', 'a'], ['detach', 'a']]);
    expect(rootRef.current).toBe(null);
    ref(b); ref(a);
    expect(log).toEqual([['attach', 'a'], ['detach', 'a'], ['attach', 'b'], ['detach', 'b'], ['attach', 'a']]);
  });
  it('R33W-3 같은 요소를 다시 받아도 기억(마지막 초점 요소)을 잃지 않는다 — 지워진 단추를 복구한다', () => {
    const { doc, mk } = makeDoc();
    const root = mk('div', { [RA]: '' }); const spot = mk('div', { [RA]: '' }); const b = mk('button'); spot.append(b); root.append(spot); doc.body.append(root);
    const { ref } = F.rescueRefOf((el) => F.attachFocusRescue(el, { MutationObserver: doc.MO, later: doc.later }));
    ref(root); b.focus();
    ref(root);                                                      // 다시 그려 같은 뿌리를 다시 받음
    b.remove(); doc.settle();
    expect(doc.activeElement).toBe(spot);
  });
  it('R33W-3 훅은 ref 를 한 번만 만든다(useState 초깃값) — 렌더마다 새 함수를 만드는 꼴(useCallback 없앰 · 매번 호출)이 없다', () => {
    const FOCUS = fs.readFileSync(new URL('./rackFocus.js', import.meta.url), 'utf8');
    const hook = FOCUS.slice(FOCUS.indexOf('export function useFocusRescue()'));
    expect(hook).toMatch(/^export function useFocusRescue\(\) \{\n  const \[r\] = useState\(rescueRefOf\);\n  return \[r\.ref, r\.rootRef\];\n\}/);
    expect(FOCUS).toContain("import { useState } from 'react';");
    expect(FOCUS).not.toMatch(/useCallback|useRef/);
  });
  it('R33W-1 배선 — 배너 · 알림 · 본문을 감싼 자리(뿌리와 같은 세로 묶음) · 창은 그 밖', () => {
    const open = '<div data-focus-rescue="" style={{ display: \'flex\', flexDirection: \'column\', gap: 12, minWidth: 0 }}>\n      <ListStaleBanner what="목록을" data={tree}';   // 56회차 R56W-1: 목록 띠는 `ListStaleBanner`
    expect(TOOL).toContain(open);
    const i = TOOL.indexOf(open);
    const seg = TOOL.slice(i, TOOL.indexOf("{modal?.kind === 'place' ? (", i));
    for (const x of ['<DemoNoticeBar ', "onClick={() => setNote(null)}>닫기</button>", "{!corps.length ? ("]) expect(seg).toContain(x);
    expect(seg.trimEnd().endsWith('</div>')).toBe(true);
  });
});

describe('34회차 R34W-3: 복구한 칸 안을 마우스로 누르면 칸이 초점을 붙들지 않는다(32회차가 만든 것)', () => {
  it('글자를 누르면 — 누르는 순간 tabindex 를 떼어 초점이 body 로(복구 없는 화면과 같다 · 다음 Tab 은 누른 자리 다음) · 리스너도 뗀다', () => {
    const s = scene();
    const txt = s.mk('span'); s.panel.append(txt);
    s.retry.focus(); s.banner.remove(); s.doc.settle();
    expect(s.doc.activeElement).toBe(s.panel);
    expect(s.panel.listenerCount('pointerdown')).toBe(1);
    s.doc.pointerDown(txt);
    expect(s.doc.activeElement).toBe(s.doc.body);
    expect(s.panel.hasAttribute('tabindex')).toBe(false);
    expect(s.panel.listenerCount('pointerdown')).toBe(0);
    expect(s.panel.listenerCount('blur')).toBe(0);
    // 대조: 복구한 적 없는 칸의 글자를 누르면 같은 결과
    const { doc, mk } = makeDoc(); const div = mk('div'); const t2 = mk('span'); div.append(t2); doc.body.append(div);
    doc.pointerDown(t2);
    expect(doc.activeElement).toBe(doc.body);
  });
  it('칸 안의 단추를 누르면 그 단추로 · 칸의 tabindex 는 뗀다', () => {
    const s = scene();
    s.retry.focus(); s.banner.remove(); s.doc.settle();
    s.doc.pointerDown(s.ok);
    expect(s.doc.activeElement).toBe(s.ok);
    expect(s.panel.hasAttribute('tabindex')).toBe(false);
    expect(s.panel.listenerCount('pointerdown')).toBe(0);
  });
  it('칸 자체(빈 곳)를 눌러도 붙들지 않는다', () => {
    const { doc, mk } = makeDoc(); const div = mk('div'); doc.body.append(div);
    F.moveFocus(div);
    expect(doc.activeElement).toBe(div);
    doc.pointerDown(div);
    expect(doc.activeElement).toBe(doc.body);
    expect(div.hasAttribute('tabindex')).toBe(false);
  });
  it('정말 떠나면(Tab · 배경) pointerdown 리스너도 함께 뗀다 · 창을 떠난 동안은 둘 다 남는다', () => {
    const s = scene();
    s.retry.focus(); s.banner.remove(); s.doc.settle();
    s.doc.leaveWindow();
    expect(s.panel.listenerCount('pointerdown')).toBe(1);
    expect(s.panel.listenerCount('blur')).toBe(1);
    s.ok.focus();
    expect(s.panel.listenerCount('pointerdown')).toBe(0);
    expect(s.panel.listenerCount('blur')).toBe(0);
    const { doc, mk } = makeDoc(); const div = mk('div'); doc.body.append(div);
    F.moveFocus(div); doc.clickBackground();
    expect(div.listenerCount('pointerdown')).toBe(0);
  });
  it('원래 초점을 받는 칸(단추 · tabindex 있는 칸)으로 옮길 때는 아무것도 달지 않는다 — 떼면 안 되는 tabindex 를 떼지 않는다', () => {
    const { doc, mk } = makeDoc(); const own = mk('div', { tabindex: '0' }); const b = mk('button'); doc.body.append(own, b);
    F.moveFocus(own); F.moveFocus(b);
    expect(own.getAttribute('tabindex')).toBe('0');
    expect(own.listenerCount('pointerdown')).toBe(0);
    expect(b.listenerCount('pointerdown')).toBe(0);
    doc.pointerDown(own);
    expect(own.getAttribute('tabindex')).toBe('0');
    expect(doc.activeElement).toBe(own);
  });
  it('소스 — pointerdown 은 캡처로 달고(누르기 기본 동작보다 먼저) 같은 함수로 뗀다', () => {
    const FOCUS = fs.readFileSync(new URL('./rackFocus.js', import.meta.url), 'utf8');
    expect(FOCUS).toContain("el.addEventListener?.('pointerdown', release, true);");
    expect(FOCUS).toContain("el.removeEventListener?.('pointerdown', release, true);");
  });
});
