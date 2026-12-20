// 랙 실장도 22회차(전체 디버깅 4회차) 화면 · 시험 축 수정의 회귀.
//   R22W-1 지우기(mask.forget)가 실패하면 옛 지울 후보 · 고른 것 · 열린 지우기 단추를 버린다(다시 읽기 실패와 같게 — 21회차 R21W-3 은 다시 읽기만 고쳤다).
//   R22W-2 기록 관리 오류 상자(503 사유에 끊을 자리 없는 수집 서버 이름)가 400px 에서 잘렸다 — 줄을 바꾼다.
//   R22W-3 지우는 중에 창을 닫으면 닫힌 창이 다시 읽기 · 집계 다시 세기(동시 1건)를 보내 다시 연 창이 409 를 받았다 — 닫히면 멈춘다.
//   R22W-4 본문 배선 대조가 부분 글자 대조라 조건으로 감싸도 통과했다(변이 WM1~3) — 자리까지 고정 · 오류 상자가 목록 유무와 무관하게 그려지는지(WM4) 렌더로.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as V from './rackView.js';
import { SeenRecordsView } from './RackMaskCensus.jsx';

const h = React.createElement;
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
const here = path.dirname(new URL(import.meta.url).pathname);
const TOOL = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');

describe('R22W-1 · R22W-3: 기록 지우기 흐름(forgetFlow)', () => {
  const mk = (over = {}) => {
    const log = [];
    let isAlive = true;
    const f = {
      items: [{ kind: 'h', key: 'a' }],
      post: vi.fn(async (its) => { log.push(['post', its.length]); return { removed: 1 }; }),
      alive: () => isAlive,
      sent: vi.fn((r) => log.push(['sent', r.removed])),
      fail: vi.fn((e) => log.push(['fail', e.message])),
      reload: vi.fn(async () => { log.push(['reload']); }),
      changed: vi.fn(() => log.push(['changed'])),
      ...over,
    };
    return { f, log, close: () => { isAlive = false; } };
  };
  it('성공 — 보낸 뒤에만 sent → 다시 읽기 → 집계 다시 세기(그 순서)', async () => {
    const { f, log } = mk();
    expect(await V.forgetFlow(f)).toBe('done');
    expect(log).toEqual([['post', 1], ['sent', 1], ['reload'], ['changed']]);
    expect(f.fail).not.toHaveBeenCalled();
  });
  it('실패 — fail(e) 만(화면은 옛 후보를 버린다) · 다시 읽기 · 집계 다시 세기는 보내지 않는다', async () => {
    const e = Object.assign(new Error('503 재료'), { status: 503 });
    const { f, log } = mk({ post: vi.fn(async () => { throw e; }) });
    expect(await V.forgetFlow(f)).toBe('failed');
    expect(log).toEqual([['fail', '503 재료']]);
    expect(f.fail).toHaveBeenCalledWith(e);
    // 화면이 쓰는 꼴 — 다시 읽기 실패와 같다
    const o = V.seenLoadOutcome(null, e);
    expect(o.list).toBe(null);
    expect(o.sel.size).toBe(0);
  });
  it('보내는 동안 창을 닫으면 — 결과를 쓰지 않고 다시 읽기 · 집계 다시 세기를 보내지 않는다(성공 · 실패 둘 다)', async () => {
    const t = mk();
    t.f.post = vi.fn(async () => { t.close(); return { removed: 1 }; });
    expect(await V.forgetFlow(t.f)).toBe('closed');
    expect(t.f.sent).not.toHaveBeenCalled();
    expect(t.f.reload).not.toHaveBeenCalled();
    expect(t.f.changed).not.toHaveBeenCalled();
    const u = mk();
    u.f.post = vi.fn(async () => { u.close(); throw new Error('x'); });
    expect(await V.forgetFlow(u.f)).toBe('failed');
    expect(u.f.fail).not.toHaveBeenCalled();
  });
  it('다시 읽는 동안 창을 닫으면 — 다시 읽기가 끝나기를 기다린 뒤 집계 다시 세기(무거운 동시 1건)를 보내지 않는다', async () => {
    // 23회차 R23W-2: 다시 읽기는 시간이 걸려 끝난다 — 부른 뒤 · 끝나기 전에 창을 닫는다(부르는 순간 동기로 닫으면 `await reload()` 를 빼도 통과했다)
    const t = mk();
    let reloadDone = false;
    t.f.reload = vi.fn(() => new Promise((res) => { setTimeout(() => { reloadDone = true; res(); }, 30); }));
    const p = V.forgetFlow(t.f);
    await new Promise((res) => { setTimeout(res, 10); });
    expect(t.f.reload).toHaveBeenCalledTimes(1);
    expect(reloadDone).toBe(false);
    t.close();
    expect(await p).toBe('closed');
    expect(reloadDone).toBe(true);
    expect(t.f.sent).toHaveBeenCalledTimes(1);
    expect(t.f.changed).not.toHaveBeenCalled();
  });
});

describe('R22W-2 · R22W-4(WM4): 가림 재료 기록 절(SeenRecordsView) — 그린 결과', () => {
  const longName = 'kr_seoul_idc1_edge_collector_primary_01';
  const err = new Error(`수집 서버(엣지)가 보고한 서버 목록 을(를) 다 읽지 못해 지금 등록부에 있는 값인지 가를 수 없습니다 — 기록은 지우지 않았습니다. 받지 못한 수집 서버: ${longName}`);
  const list = { stale: [{ kind: 'h', key: 'old-1.example', firstSeen: 1 }, { kind: 't', key: 'OLDTAG1', firstSeen: 2 }], staleTotal: 2 };
  const noop = () => {};
  const base = { cap: { text: '본 적 있는 주소 1 · 태그 1(종류마다 상한 9)', warn: false }, sat: null, busy: false, err: null, msg: '', list: null, sel: new Set(), items: [], onLoad: noop, onPickAll: noop, onForget: noop, onToggle: noop };
  const draw = (p) => renderToStaticMarkup(h(SeenRecordsView, { ...base, ...p }));
  it('오류 상자는 목록이 있어도 그린다(WM4) · 끊을 자리 없는 이름도 줄을 바꾸는 상자 안에(R22W-2)', () => {
    for (const l of [null, list]) {
      const html = draw({ err, list: l });
      expect(text(html)).toContain(longName);
      expect(html).toMatch(/<div data-seen-error="" style="overflow-wrap:anywhere;min-width:0"><div class="error-box">/);
    }
  });
  it('오류 · 목록 없음(지우기 · 다시 읽기 실패 뒤) — 지울 후보 · 지우기 단추 없음', () => {
    const html = draw({ err, list: null });
    expect(text(html)).not.toContain('지우기');
    expect(text(html)).not.toContain('old-1.example');
  });
  it('고른 것이 있으면 지우기 단추 열림 · 바쁘거나 고른 것이 없으면 닫힘', () => {
    const open = draw({ list, sel: new Set(list.stale.slice(0, 1).map(V.seenKeyOf)), items: [{ kind: 'h', key: 'old-1.example' }] });
    expect(open).toMatch(/<button type="button"[^>]*>고른 1건 지우기<\/button>/);
    expect(open).not.toMatch(/<button[^>]*disabled[^>]*>고른 1건 지우기/);
    // 31회차 R31W-1: 잠금은 aria-disabled(누른 단추의 초점이 남게) — disabled 는 걸지 않는다
    expect(draw({ list, items: [{ kind: 'h', key: 'old-1.example' }], busy: true })).toMatch(/<button[^>]*aria-disabled="true"[^>]*>고른 1건 지우기/);
    expect(draw({ list, items: [] })).toMatch(/<button[^>]*aria-disabled="true"[^>]*>고른 0건 지우기/);
    expect(draw({ list, items: [] })).not.toMatch(/<button[^>]* disabled=""[^>]*>고른 0건 지우기/);
  });
});

describe('R22W-4(WM1~3): 전산실 본문 배선 — 그 자리에 조건 없이', () => {
  it('재료 안내 줄 · 타일은 전산실 조각의 첫 자식(주석 다음) — 조건으로 감싸지 않는다', () => {
    expect(TOOL).toMatch(/: !view \? <Loading label="전산실" \/> : \(\n {8}<>\n(?: {10}\{\/\*[^\n]*\*\/\}\n)* {10}<RegistryGapNote view=\{view\} \/>\n {10}<RoomTiles sum=\{sum\} \/>\n\n {10}<div style=/);
    expect(TOOL.split('<RegistryGapNote ').length - 1).toBe(1);
    expect(TOOL.split('<RoomTiles ').length - 1).toBe(1);
  });
  it('데모 안내 줄은 목록 오류 줄 바로 다음(주석 사이) — 전산실 화면 여부와 무관하게', () => {
    // 56회차 R56W-1: 목록 띠는 `ListStaleBanner` 한 줄
    expect(TOOL).toMatch(/\n {6}<ListStaleBanner what="목록을" data=\{tree\} [^\n]*\n(?: {6}\{\/\*[^\n]*\*\/\}\n)* {6}<DemoNoticeBar notice=\{demoNotice\} busy=\{busy\} onAccept=\{acceptDemo\} \/>\n {6}\{\/\*/);
    expect(TOOL.split('<DemoNoticeBar ').length - 1).toBe(1);
  });
});
