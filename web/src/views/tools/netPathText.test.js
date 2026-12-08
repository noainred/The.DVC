/**
 * netPathText.test.js — 통신 경로 점검(net-path · v3.87) 화면 문구 · 표시 회귀.
 * 고정하는 것: 못 읽은 값은 '—'(0 이 아니다) · 표본 없음/값 없음/부분/상한을 0 과 섞지 않음 · 경로 판정 문구 · 권한 없음 안내 ·
 * 법인 합의 부분 합 표시 · 문구에 백틱 없음(BoldText 는 **강조** 만 해석) · 대문자 변환 없음.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from './netPathText.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));

describe('포트 판정 글자', () => {
  it('표본 없음 · 값 없음은 회색이고 0 이 아니다', () => {
    expect(T.portStateText(null)).toBe(null);
    expect(T.portStateText({ state: 'unread', samples: 0 }).label).toBe('표본 없음');
    expect(T.portStateText({ state: 'unread', samples: 0 }).title).toMatch(/0 이 아닙니다/);
    expect(T.portStateText({ state: 'novalue', samples: 4 }).label).toBe('값 없음');
  });
  it('드롭 · 오류 — 오류가 있으면 빨강, 드롭만이면 주황', () => {
    const both = T.portStateText({ state: 'issue', hasDrop: true, hasErr: true, samples: 3 });
    expect(both.label).toBe('드롭 · 오류');
    expect(T.portStateText({ state: 'issue', hasDrop: true, hasErr: false, samples: 3 }).label).toBe('드롭');
    expect(T.portStateText({ state: 'issue', hasDrop: false, hasErr: true, samples: 3 }).label).toBe('오류');
    expect(T.portStateText({ state: 'issue', hasDrop: true, hasErr: false, samples: 3 }).tone).not.toBe(both.tone);
  });
  it('0 — 모든 표본이면 녹색 0, 일부 표본 · 상한이면 0(표본 일부)', () => {
    const ok = T.portStateText({ state: 'ok', samples: 5, dropN: 5, errN: 5 });
    expect(ok.label).toBe('0');
    const part = T.portStateText({ state: 'ok', samples: 5, dropN: 2, errN: 5, partial: true });
    expect(part.label).toBe('0(표본 일부)');
    expect(part.title).toMatch(/드롭 2 · 오류 5 \/ 전체 5/);
    const cut = T.portStateText({ state: 'ok', samples: 5, dropN: 5, errN: 5, truncated: true });
    expect(cut.label).toBe('0(표본 일부)');
    expect(cut.title).toMatch(/가장 최근 표본까지만/);
    expect(part.tone).not.toBe(ok.tone);
    const late = T.portStateText({ state: 'ok', samples: 6, dropN: 6, errN: 6, lateStart: true });
    expect(late.label).toBe('0(기간 일부)');
    expect(late.title).toMatch(/기간 앞부분에 표본이 없습니다/);
    expect(late.tone).toBe(part.tone);
    expect(T.portStateText({ state: 'ok', samples: 6, dropN: 2, errN: 6, partial: true, lateStart: true }).label).toBe('0(표본 일부)');
  });
  it('받음 / 보냄 — 둘 다 못 읽으면 —, 하나만 읽으면 그 칸만 —', () => {
    expect(T.pairText(null, undefined)).toBe('—');
    expect(T.pairText('', null)).toBe('—');
    expect(T.pairText(0, null)).toBe('0 / —');
    expect(T.pairText(1234, 5)).toBe('1,234 / 5');
  });
});

describe('경로 판정 글자', () => {
  it('드롭 · 오류 — 먼저 볼 곳(홉 번호는 1부터) · 못 읽은 포트 수', () => {
    const v = T.verdictText({ state: 'issue', issue: 2, ok: 1, novalue: 1, unread: 1, ports: 5, first: { hop: 1, hostname: 'spine1', port: 'Et3', drop: 5, err: 0 } });
    expect(v.label).toBe('드롭 · 오류 포트 2개');
    expect(v.text).toMatch(/홉 2 spine1 Et3\(드롭 5 · 오류 0\)/);
    expect(v.text).toMatch(/값을 못 읽은 포트 2개/);
  });
  it('일부만 — 0 으로 보지 않는다고 밝힌다 · 모두 0 · 값 없음', () => {
    expect(T.verdictText({ state: 'partial', ok: 2, novalue: 1, unread: 0, issue: 0 }).text).toMatch(/0 으로 보지 않습니다/);
    expect(T.verdictText({ state: 'ok', ok: 4, novalue: 0, unread: 0, issue: 0 }).label).toBe('경로 위 포트 모두 0');
    const thin = T.verdictText({ state: 'ok', ok: 4, novalue: 0, unread: 0, issue: 0, thin: 2 });
    expect(thin.label).toBe('읽은 범위에서 모두 0');
    expect(thin.text).toMatch(/그중 2개는 기간 · 표본 일부만/);
    expect(thin.tone).not.toBe(T.verdictText({ state: 'ok', ok: 4, novalue: 0, unread: 0, issue: 0 }).tone);
    expect(T.verdictText({ state: 'partial', ok: 2, novalue: 1, unread: 0, issue: 0, thin: 1 }).text).toMatch(/그중 1개는/);
    expect(T.verdictText({ state: 'unread', ports: 3, ok: 0, novalue: 0, unread: 3, issue: 0 }).text).toMatch(/3개의 값을 읽지 못했습니다/);
    expect(T.verdictText({ state: 'unread', ports: 0, ok: 0, novalue: 0, unread: 0, issue: 0 }).text).toMatch(/찾지 못했습니다/);
    expect(T.verdictText(null).label).toBe('—');
  });
  it('경로 안내 — 보관일 · 표본 상한', () => {
    expect(T.pathNotes({})).toEqual([]);
    expect(T.pathNotes({ retentionClipped: { keepDays: 3 }, samplesTruncated: 2 })).toEqual([
      '포트 원시 표본은 3일만 보관합니다 — 그보다 앞은 더하지 못했습니다(기간 전체 합이 아닙니다).',
      '포트 2개는 표본 상한에 닿아 가장 최근 표본까지만 더했습니다.',
    ]);
  });
});

describe('흐름 · 앞 구간 · 법인 현황', () => {
  it('흐름 안내 — 권한 없음 · 주소 없음 · 상위 대화만 · 법인 노드 못 가름 · 꺼짐 · 상한', () => {
    expect(T.flowNotes(null)).toEqual([]);
    expect(T.flowNotes({ cvpDenied: true, reason: '차단' })[0]).toMatch(/CVP 기능 권한.*차단/);
    expect(T.flowNotes({ noIp: true })[0]).toMatch(/IP 를 몰라/);
    const n = T.flowNotes({ topPerBucket: { node: 50, centralFine: 20 }, corpUnmatched: true, enabled: false, rowsTruncated: true, partnersTruncated: true, partnersTotal: 80 });
    expect(n[0]).toMatch(/상위 50/); expect(n[0]).toMatch(/상위 20/);
    expect(n.some((x) => /모든 노드/.test(x))).toBe(true);
    expect(n.some((x) => /꺼져 있습니다/.test(x))).toBe(true);
    expect(n.some((x) => /80곳 중/.test(x))).toBe(true);
    expect(T.flowNotes({ topPerBucket: {} })[0]).toMatch(/상위 —/);
  });
  it('게스트 NIC — 관리자 전용 · 스캔 안 함(0 이 아님) · 이슈 없음 · 이슈 있음', () => {
    expect(T.guestText(null)).toBe(null);
    expect(T.guestText({ adminOnly: true }).text).toMatch(/관리자에게만/);
    expect(T.guestText({ scanned: false }).text).toMatch(/0 이 아닙니다/);
    expect(T.guestText({ scanned: true, scanIfaces: 2, ifaces: [] }).text).toMatch(/이슈가 없었습니다/);
    expect(T.guestText({ scanned: true, scanIfaces: 2, ifaces: [{ drop: 3, err: null }, { drop: '', err: 2 }] }).text).toMatch(/5건/);
  });
  it('베어메탈 — 코드 색 · 못 읽은 사유', () => {
    expect(T.codeText('bad').label).toBe('나쁨');
    expect(T.codeText(undefined).label).toBe('못 읽음');
    expect(T.bmReasonText({ read: true })).toBe('');
    expect(T.bmReasonText({ read: false, reason: 'no-perm' })).toMatch(/권한이 없어/);
    expect(T.bmReasonText({ read: false, reason: 'edge-none' })).toMatch(/엣지/);
    expect(T.bmReasonText({ read: false, reason: '???' })).toMatch(/읽지 못했습니다/);
  });
  it('포트 종류 · 서버 꼬리 · 법인 합(부분 합 밝힘)', () => {
    expect(T.kindText('uplink').label).toBe('스위치 사이');
    expect(T.kindText('unknown').label).toBe('LLDP 못 읽음');
    expect(T.kindText('zzz').label).toBe('가장자리');
    expect(T.serversTail({ servers: [{}, {}], serversTotal: 5, unknownMacs: 3, macsTruncated: true })).toBe('외 3대 · 이름 모르는 MAC 3개 · MAC 상한에 닿음');
    expect(T.serversTail({ servers: [], serversTotal: null })).toBe('');
    expect(T.corpSumText({ ports: 3, drop: 10, err: 0, dropUnread: 0, errUnread: 2 })).toBe('포트 3개 · 드롭 10 · 오류 0(값 없는 포트 2개 제외)');
    expect(T.typeText('bm')).toBe('베어메탈');
    expect(T.typeText('')).toBe('—');
  });
});

describe('문구 규약', () => {
  it('BoldText 로 그리는 문구에 백틱이 없다 · 화면 파일에 대문자 변환이 없다', () => {
    for (const s of [T.NP_NOTE, T.PORT_COUNTER_NOTE, T.FLEET_NOTE]) expect(s.includes('`')).toBe(false);
    const ui = fs.readFileSync(path.join(DIR, 'NetPathTool.jsx'), 'utf8');
    expect(/uppercase/i.test(ui)).toBe(false);
    expect(/<table[\s>]/.test(ui)).toBe(false);   // 표는 STable(제목 클릭 정렬)
  });
});
