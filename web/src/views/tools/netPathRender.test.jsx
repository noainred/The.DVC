/**
 * 통신 경로 점검(net-path · v3.88) — 법인 현황 카드 · 경로 홉 표 렌더 스모크(서버 없이 계약 모양 응답으로 · renderToStaticMarkup 이라 레이아웃은 Chromium 몫).
 * 고정하는 것: 서버 칸 글자는 macStateText 하나가 정한다('배운 MAC 없음' 을 화면이 따로 붙이지 않는다 — 점검 A N2 · B N1 · A N4) ·
 * 지나는 곳(transit)은 서버를 늘어놓지 않는다(반증 2회차 R5c) · 서버 칸 정렬 값은 다 아는 줄만 수(serversSortValue) · 법인 미지정 서버 표시(R5b) ·
 * 링크가 내려간 묶음 멤버(점검 A N3) · 'null' · 'undefined' · 'NaN' 이 화면에 새지 않는다.
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CorpCard, HopTable } from './NetPathTool.jsx';

const h = React.createElement;
const base = { corpName: 'KR 법인', cvpName: 'KR CVP', hostname: 'kr-leaf1', inDrop: 4, outDrop: 0, inErr: 0, outErr: 0, drop: 4, err: 0, days: 1 };
const card = (rows) => renderToStaticMarkup(h(CorpCard, { c: { corpName: 'KR 법인', ports: rows.length, drop: 4, err: 0, dropUnread: 0, errUnread: 0, dropHalf: 0, errHalf: 0, rows }, onPickServer: () => {} }));
/** 줄마다 마지막 칸(그 포트를 쓰는 서버)의 정렬 값과 글자. */
const serverCells = (html) => [...html.matchAll(/<td data-sort="([^"]*)" data-servers="" style="([^"]*)">([\s\S]*?)<\/td><\/tr>/g)].map((m) => ({ sort: m[1], style: m[2], html: m[3] }));
const count = (s, needle) => s.split(needle).length - 1;
const clean = (html) => { expect(html).not.toMatch(/>(null|undefined|NaN)</); expect(html).not.toMatch(/(?:^|[\s(])(?:null|undefined|NaN)(?:[\s)·]|$)/); };

describe('법인 현황 카드 — 서버 칸', () => {
  it('지나는 곳 · 배운 MAC 없음 · 상한 넘음 · 서버 · 스위치 사이 — 글자는 한 함수, 정렬 값은 다 아는 줄만', () => {
    const rows = [
      { ...base, rid: '0', port: 'Ethernet30', kind: 'transit', macState: 'ok', macs: 70 },
      { ...base, rid: '1', port: 'Ethernet7', kind: 'edge', macState: 'ok', macs: 0, servers: [], serversTotal: 0, unknownMacs: 0 },
      { ...base, rid: '2', port: 'Ethernet40', lag: 'Port-Channel40', kind: 'unknown', macState: 'over', overMacs: 500 },
      { ...base, rid: '3', port: 'Ethernet20', kind: 'edge', macState: 'ok', macs: 1, servers: [{ type: 'vm', name: 'newsrv', vcenterName: 'VC-신규', ref: 'vm:vm-u', corpUnknown: true }], serversTotal: 1, unknownMacs: 0, corpUnknownServers: 1 },
      { ...base, rid: '4', port: 'Ethernet2', kind: 'edge', macState: 'ok', macs: 1, servers: [{ type: 'vm', name: 'krstale', vcenterName: 'VC-KR', ref: 'vm:vm-s' }], serversTotal: 1, unknownMacs: 0, macStale: true, macAt: Date.now() - 20 * 86_400_000 },
      { ...base, rid: '5', port: 'Ethernet49', kind: 'uplink' },
    ];
    const html = card(rows);
    clean(html);
    const cells = serverCells(html);
    expect(cells.length).toBe(rows.length);
    // 공용 CSS 'tbody td { white-space: nowrap }' 를 이 칸만 풀어야 안내 문장이 잘리지 않는다(Chromium 3회차 1440px 147px 가로 스크롤)
    for (const c of cells) { expect(c.style).toMatch(/white-space:normal/); expect(c.style).toMatch(/word-break:keep-all/); }
    const [tr, empty, over, unk, stale, up] = cells;
    // 지나는 곳 — 서버 버튼 없이 MAC 수와 이유
    expect(tr.html).toMatch(/MAC 70개를 배웠습니다/);
    expect(tr.html).not.toMatch(/<button/);
    expect(tr.sort).toBe('');
    expect(html).toMatch(/지나는 곳/);
    // 배운 MAC 없음 — 한 번만(화면이 따로 붙이지 않는다)
    expect(count(empty.html, '배운 MAC 없음')).toBe(1);
    expect(empty.sort).toBe('0');
    // 채널이 상한 넘음 — 배운 MAC 없음이 아니다
    expect(over.html).toMatch(/500개로 상한보다/);
    expect(over.html).not.toMatch(/배운 MAC 없음/);
    expect(over.sort).toBe('');
    // 법인 미지정 vCenter 서버 — 붙이되 표시
    expect(unk.html).toMatch(/newsrv/);
    expect(unk.html).toMatch(/\(법인 미지정\)/);
    expect(unk.html).toMatch(/법인 미지정 vCenter 서버 1대/);
    expect(unk.sort).toBe('1');
    // 오래된 MAC 표 — 서버는 보이되 정렬 값은 ''(지금 그 포트에 있는지 모른다)
    expect(stale.html).toMatch(/krstale/);
    expect(stale.html).toMatch(/20일 전 읽은 뒤로/);
    expect(stale.sort).toBe('');
    expect(up.html).toMatch(/스위치 사이 링크/);
    expect(up.sort).toBe('');
    // 이 표 어디에도 '배운 MAC 없음' 은 빈 줄 하나뿐
    expect(count(html, '배운 MAC 없음')).toBe(1);
  });
});

describe('경로 홉 표', () => {
  it('링크가 내려간 묶음 멤버는 링크 내려감 · 값은 — · 판정 줄이 따로 밝힌다(점검 A N3)', () => {
    const hops = [{ hostname: 'leafA', role: 'edge-a', inPort: 'Ethernet3', inSt: { state: 'ok', samples: 12, inDrop: 0, outDrop: 0, inErr: 0, outErr: 0 },
      outPort: 'Ethernet49', outSt: { state: 'ok', samples: 12, inDrop: 0, outDrop: 0, inErr: 0, outErr: 0 },
      outMembers: [{ port: 'Ethernet50', st: { state: 'issue', hasDrop: true, hasErr: false, samples: 12, inDrop: 60, outDrop: 0, inErr: 0, outErr: 0 } },
        { port: 'Ethernet51', st: { state: 'down', samples: 0, oper: 'down' } }] }];
    const v = { state: 'issue', issue: 1, ok: 2, novalue: 0, unread: 0, thin: 0, ports: 3, down: 1, first: { hop: 0, hostname: 'leafA', port: 'Ethernet50', drop: 60, err: 0 } };
    const html = renderToStaticMarkup(h(HopTable, { title: '경로', hops, v, gaps: [] }));
    clean(html);
    expect(html).toMatch(/└ Ethernet51/);
    expect(html).toMatch(/링크 내려감/);
    expect(html).toMatch(/링크가 내려간 포트 1개는 판정하지 않았습니다/);
    expect(html).toMatch(/드롭 · 오류 포트 1개/);
  });
  it('한 방향만 못 읽은 포트 — 칸 이름 값 없음 · 받음 / 보냄은 0 / —', () => {
    const hops = [{ hostname: 'kr-leaf1', role: 'edge-ab', inPort: 'Ethernet1', inSt: { state: 'novalue', samples: 12, missing: ['outDrop'], inDrop: 0, outDrop: null, inErr: 0, outErr: 0 } }];
    const html = renderToStaticMarkup(h(HopTable, { title: '경로', hops, v: { state: 'partial', issue: 0, ok: 0, novalue: 1, unread: 0, thin: 0, ports: 1 }, gaps: [] }));
    clean(html);
    expect(html).toMatch(/보냄 드롭 값 없음/);
    expect(html).toMatch(/0 \/ —/);
  });
});
