// 랙 실장도 21회차(전체 디버깅 3회차) 화면 · 시험 축 수정의 회귀 — 소스 글자 대조가 아니라 그린 결과로(반증 R21W-2: 사본 변이가 살아남았다).
//   R21W-2 재료 안내 줄(`hidden` 을 붙여도 정규식이 통과) · 타일('못 읽음' 을 '연결 안 됨' 에 합쳐도 통과) · 데모 안내 줄과 받아들이기 단추 ·
//          상세 칸 '못 읽음' 과 '찾지 못했습니다' 는 서로 배타(둘 다 그려도 통과) · 상태 색 '못 읽음' ≠ '연결 안 됨'.
//   R21W-3 기록 관리 다시 읽기가 실패하면 옛 지울 후보 · 고른 것을 버린다(`seenLoadOutcome`).
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as V from './rackView.js';
import { Detail, RegistryGapNote, RoomTiles, DemoNoticeBar } from './RackTool.jsx';

const h = React.createElement;
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

describe('R21W-2: 재료 안내 줄(RegistryGapNote) — 그린 결과', () => {
  const view = { registryUnreadable: true, registryGaps: ['iDRAC 등록 서버 목록', '수집 서버(엣지)가 보고한 서버 목록(포탈이 켜진 뒤 아직 받지 못함)'] };
  it('못 읽었으면 보이는 상태 줄 하나 — 글은 registryUnreadableText · 숨김 속성 없음', () => {
    const html = renderToStaticMarkup(h(RegistryGapNote, { view }));
    expect(html).toMatch(/^<div role="status" data-registry-unreadable="" style="[^"]*">/);
    expect(html).not.toMatch(/\shidden(=|\s|>)/);
    expect(html).not.toMatch(/display:\s*none|visibility:\s*hidden/);
    expect(text(html)).toBe(V.registryUnreadableText(view));
    expect(text(html)).toContain('수집 서버(엣지)가 보고한 서버 목록');
  });
  it('다 읽었으면 그리지 않는다', () => {
    expect(renderToStaticMarkup(h(RegistryGapNote, { view: { registryUnreadable: false } }))).toBe('');
    expect(renderToStaticMarkup(h(RegistryGapNote, { view: null }))).toBe('');
  });
});

describe('R21W-2: 전산실 타일(RoomTiles) — 못 읽음과 연결 안 됨을 따로 센다', () => {
  const sum = { racks: 2, heightsText: '42U 2', totalU: 84, usedU: 10, usePct: 12, freeU: 74, usedStale: false, devices: 9, servers: 7, manual: 2, crit: 1, warn: 0, unknown: 2, nolink: 3, unplaced: null };
  it('‘못 읽음 2 · 연결 안 됨 3’ — 합치지 않는다', () => {
    const t = text(renderToStaticMarkup(h(RoomTiles, { sum })));
    expect(t).toContain('못 읽음 2 · 연결 안 됨 3');
    expect(t).toContain('1 · 0');
  });
  it('미배치 null 이면 ‘—’ 와 셀 수 없는 이유 · 0 이면 0(없음)', () => {
    const t = text(renderToStaticMarkup(h(RoomTiles, { sum })));
    expect(t).toContain(`미배치 서버—${V.UNPLACED_UNKNOWN_SUB}`);
    const t0 = text(renderToStaticMarkup(h(RoomTiles, { sum: { ...sum, unplaced: 0 } })));
    expect(t0).toContain('미배치 서버0iDRAC 등록 · 원장에 없음');
  });
});

describe('R21W-2: 데모 안내 줄(DemoNoticeBar) — 그린 결과 · 단추가 넘기는 대상', () => {
  const notice = { text: '이 법인 원장에 데모(mock) 자료가 남아 있습니다.', accept: { corpId: 'kr', name: '한국' } };
  it('받아들일 수 있으면 단추(저장 중이 아니면 열림) · 누르면 그 법인을 넘긴다', () => {
    const html = renderToStaticMarkup(h(DemoNoticeBar, { notice, busy: false, onAccept: () => {} }));
    expect(text(html)).toBe(`${notice.text}실제 자료로 받아들이기`);
    expect(html).not.toMatch(/<button[^>]*disabled/);   // aria-disabled 도 없다
    const onAccept = vi.fn();
    const el = DemoNoticeBar({ notice, busy: false, onAccept });
    const button = [].concat(el.props.children).find((c) => c && c.type === 'button');
    button.props.onClick();
    expect(onAccept).toHaveBeenCalledWith({ corpId: 'kr', name: '한국' });
  });
  it('저장 중이면 단추 잠금 · 받아들일 수 없으면 단추 없음 · 안내가 없으면 아무것도', () => {
    // 31회차 R31W-1: 잠금은 disabled 가 아니라 aria-disabled + 누름 무시(누른 단추의 초점이 문서로 빠지지 않게)
    const busyHtml = renderToStaticMarkup(h(DemoNoticeBar, { notice, busy: true, onAccept: () => {} }));
    expect(busyHtml).toMatch(/<button[^>]*aria-disabled="true"/);
    expect(busyHtml).not.toMatch(/<button[^>]*disabled=""/);
    const onAcceptBusy = vi.fn();
    const busyBtn = [].concat(DemoNoticeBar({ notice, busy: true, onAccept: onAcceptBusy }).props.children).find((c) => c && c.type === 'button');
    expect(busyBtn.props.onClick).toBe(undefined);
    expect(onAcceptBusy).not.toHaveBeenCalled();
    const ro = renderToStaticMarkup(h(DemoNoticeBar, { notice: { ...notice, accept: null }, busy: false, onAccept: () => {} }));
    expect(ro).not.toContain('<button');
    expect(text(ro)).toBe(notice.text);
    expect(renderToStaticMarkup(h(DemoNoticeBar, { notice: null, busy: false, onAccept: () => {} }))).toBe('');
  });
});

describe('R21W-2: 상세 칸 — ‘못 읽음’ 과 ‘찾지 못했습니다’ 는 서로 배타', () => {
  const rack = { id: 'k1', name: 'A01', heightU: 42 };
  const p = { id: 'p1', kind: 'server', label: 'web-1', face: 'full', uStart: 3, uSize: 1, serial: 'ABC1234', demo: false };
  const draw = (linkState) => text(renderToStaticMarkup(h(Detail, { p: { ...p, linkState }, rack, edit: false, canFix: false, onEdit: () => {} })));
  it('unknown → 못 읽음 글만', () => {
    const t = draw('unknown');
    expect(t).toContain(V.LINK_UNKNOWN_TEXT);
    expect(t).not.toContain('찾지 못했습니다');
  });
  it('not-found → 찾지 못함 글만', () => {
    const t = draw('not-found');
    expect(t).toContain('이 서비스 태그의 서버를 iDRAC 등록 서버(이 계정이 볼 수 있는 범위)에서 찾지 못했습니다.');
    expect(t).not.toContain(V.LINK_UNKNOWN_TEXT);
  });
});

describe('R21W-2: 상태 색 — 못 읽음 ≠ 연결 안 됨', () => {
  it('테두리 · 글자 색 · 값 글이 다르다(범례도 따로)', () => {
    const u = V.colorOf({ kind: 'server', linkState: 'unknown' }, 'status');
    const n = V.colorOf({ kind: 'server', linkState: 'not-found' }, 'status');
    expect(u.val).toBe('못 읽음');
    expect(n.val).toBe('연결 안 됨');
    expect(u.bd).not.toBe(n.bd);
    expect(u.fg).not.toBe(n.fg);
    const leg = V.legendOf('status');
    const lu = leg.find((x) => x.k === 'unknown'); const ln = leg.find((x) => x.k === 'nolink');
    expect(lu.label).toBe('못 읽음');
    expect(ln.label).toBe('연결 안 됨');
    expect(lu.bd).not.toBe(ln.bd);
  });
});

describe('R21W-3: 기록 관리 다시 읽기 결과(seenLoadOutcome)', () => {
  it('실패하면 옛 목록 · 고른 것을 버리고 오류만', () => {
    const e = Object.assign(new Error('x'), { status: 503 });
    const o = V.seenLoadOutcome(null, e);
    expect(o.list).toBe(null);
    expect(o.err).toBe(e);
    expect(o.sel).toBeInstanceOf(Set);
    expect(o.sel.size).toBe(0);
  });
  it('성공하면 새 목록 · 오류 없음 · 고른 것은 새로(앞 Set 을 돌려 쓰지 않는다)', () => {
    const r = { stale: [{ kind: 'h', key: 'a' }], staleTotal: 1 };
    const a = V.seenLoadOutcome(r, null); const b = V.seenLoadOutcome(r, null);
    expect(a.list).toBe(r);
    expect(a.err).toBe(null);
    expect(a.sel.size).toBe(0);
    expect(a.sel).not.toBe(b.sel);
    expect(V.forgetItemsOf(a.list.stale, a.sel)).toEqual([]);   // 지우기 단추가 닫힌 상태로 시작
  });
});
