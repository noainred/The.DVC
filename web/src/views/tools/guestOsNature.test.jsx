// v3.80 — 실제 OS · VM 성격 수동 지정(설계 docs/design/real-os-nature · 사용자 컨펌 2026-12-06 '모두 제안대로'): 화면 글 · 보내는 본문 · 쓰기 결과 판정.
//   미리 보기(바뀌는 경고 수)는 **서버 집계를 직접 불러 대조**한다 — 지정 전후 Summary 합계의 실제 변화와 같아야 한다(판정 코어 한 벌 · 웹은 세기만).
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../../api.js', async (orig) => ({ ...(await orig()), fetchJson: () => new Promise(() => {}), sendJsonStatus: vi.fn() }));
const T = await import('./guestOsActualText.js');
const { writeOutcome, statusWrite } = await import('../../writeOutcome.js');
const { applianceDetail } = await import('../summaryOsActualText.js');
const { NaturePanel } = await import('./GuestOsNature.jsx');

const H = 3_600_000;
const NOW = Math.floor(Date.now() / H) * H;
const PROD = { name: 'Fancy Proxy', vendor: 'Acme', version: '3.1' };

describe('쓰기 결과 판정 — writeOutcome 한 벌(스냅샷 보류와 같은 규칙 · 코드 글자만 다르다)', () => {
  const O = (st, d, r) => writeOutcome(st, d, r, T.NATURE_CODES);
  it('상태가 먼저 · 판 코드 · 못 읽음 코드 · 넘겨진 응답', () => {
    expect(O(200, { ok: true, changed: 2 })).toBe('ok');
    expect(O(200, { ok: false })).toBe('refused');
    expect(O(200, null)).toBe('unknown');
    expect(O(409, { code: 'nature-changed' })).toBe('changed');
    expect(O(409, { code: 'hold-changed' })).toBe('refused', '다른 라우트의 판 코드는 판이 아니다');
    expect(O(409, { code: 'central-only' })).toBe('refused');
    expect(O(404, {})).toBe('gone');
    expect(O(400, { code: 'no-key' })).toBe('refused');
    expect(O(503, { code: 'natureUnreadable' })).toBe('refused');
    expect(O(503, { code: 'holdsUnreadable' })).toBe('unknown');
    expect(O(502, null)).toBe('unknown');
    expect(O(200, { ok: true }, true)).toBe('unknown');
  });
  it('statusWrite — 성공은 본문 · 실패는 outcome · 사람이 읽을 사유', async () => {
    const W = (r) => statusWrite(() => r, (d) => Number.isFinite(d.changed), T.NATURE_CODES).catch((e) => e);
    expect(await statusWrite(() => ({ status: 200, data: { ok: true, changed: 3 } }), (d) => Number.isFinite(d.changed), T.NATURE_CODES)).toEqual({ ok: true, changed: 3 });
    let e = await W({ status: 200, data: { ok: true } });
    expect([e.outcome, e.message]).toEqual(['unknown', '예상하지 못한 응답입니다(HTTP 200)']);
    e = await W({ status: 409, data: { ok: false, code: 'nature-changed', reason: '그 사이 다른 사람이 1대의 지정을 바꿨습니다' } });
    expect([e.outcome, e.message]).toEqual(['changed', '그 사이 다른 사람이 1대의 지정을 바꿨습니다']);
    e = await W({ status: 403, data: { error: 'forbidden' } });
    expect([e.outcome, e.message]).toEqual(['refused', '권한이 없습니다(HTTP 403 · forbidden)']);
    e = await W(Promise.reject(new Error('Failed to fetch')));
    expect([e.outcome, e.message]).toEqual(['unknown', '응답을 받지 못했습니다(Failed to fetch)']);
  });
});

describe('성격 칸 · 고르기 · 보내는 본문', () => {
  it('수동 지정 표지 · 지정자 · 자동 판정 글', () => {
    expect(T.natureText({ nature: 'appliance', manual: 'appliance', product: { name: '보안 장비', manual: true }, manualBy: 'kim', manualAt: new Date(2026, 11, 4, 9).getTime() }))
      .toEqual({ badge: '어플라이언스', text: '보안 장비', manual: true, sub: 'kim · 2026-12-04' });
    expect(T.natureText({ nature: 'appliance', manual: 'appliance', product: null, manualAt: new Date(2026, 11, 4, 9).getTime() }))
      .toEqual({ badge: '어플라이언스', text: '제품 이름 없음', manual: true, sub: '2026-12-04' }, '관리자 판본이 아니면 지정자 없이 날짜만');
    expect(T.natureText({ nature: 'general', manual: 'general', auto: 'appliance', autoProduct: PROD, manualBy: 'kim', manualAt: new Date(2026, 11, 4, 9).getTime() }))
      .toEqual({ badge: null, text: '일반 VM', manual: true, sub: '자동 판정은 어플라이언스(Acme Fancy Proxy 3.1) · kim · 2026-12-04' });
    expect(T.natureText({ nature: 'system', manual: 'general', auto: 'appliance', manualAt: null }).badge).toBe('시스템 VM');
  });
  it('고를 수 없는 이유 — 고유 ID 없음 · 쓰기 범위 밖(서버가 같은 이유로 전부 거절)', () => {
    expect(T.pickBlock({ noKey: true, ro: true })).toBe('VM 고유 ID 를 읽지 못해 지정할 수 없음');
    expect(T.pickBlock({ ro: true })).toBe('쓰기 범위 밖');
    expect(T.pickBlock({})).toBe('');
    expect(T.rowKey({ vcenterId: 'vc-1', id: 'vc-1:a' })).toBe('vc-1\nvc-1:a');
  });
  it('본문 — 판 전제는 그 줄의 지정 판(없으면 null) · 제품 이름은 어플라이언스만 · 되돌리기는 사유를 보내지 않는다', () => {
    const rows = [{ vcenterId: 'vc-1', id: 'a', uuid: 'ua', manual: 'general', manualRev: 1700 }, { vcenterId: 'vc-2', id: 'b' }, { vcenterId: 'vc-1', id: 'c', manual: 'appliance', manualRev: null }];
    expect(T.natureBody(rows, 'appliance', ' 장비 ', '사유')).toEqual({ nature: 'appliance', product: ' 장비 ', reason: '사유',
      targets: [{ vcenterId: 'vc-1', vmId: 'a', uuid: 'ua', expectRev: 1700 }, { vcenterId: 'vc-2', vmId: 'b', expectRev: null }, { vcenterId: 'vc-1', vmId: 'c', expectRev: null }] });   // uuid — 화면이 본 VM(반증 E B2)
    expect(T.natureBody(rows, 'general', '장비', '사유').product).toBe('');
    expect(T.natureBody(rows, 'auto', '장비', '사유')).toMatchObject({ product: '', reason: '' });
    expect(T.natureListTargets([{ vcenterId: 'vc-1', uuid: 'u', rev: 9, vmName: 'x' }])).toEqual([{ vcenterId: 'vc-1', uuid: 'u', expectRev: 9 }]);
    expect(T.defaultNature([{ nature: 'appliance' }, { nature: 'appliance' }])).toBe('general');
    expect(T.defaultNature([{ nature: 'appliance' }, { nature: 'general' }])).toBe('appliance');
  });
  it('칩 — 수동 지정 수는 지정 수(natureTotal — VM 이 사라진 지정도) · 있으면 늘 보인다(반증 E A4)', () => {
    const m = (d) => T.actualChips(d).find((c) => c.key === 'manual');
    expect(m({ counts: { all: 3, manual: 0 }, natureTotal: 2 })).toEqual({ key: 'manual', label: '수동 지정', count: 2 });
    expect(m({ counts: { all: 3, manual: 2 } }).count).toBe(2, '옛 서버(natureTotal 없음)');
    expect(m({ counts: { all: 3, manual: 0 }, natureTotal: 0 })).toBeUndefined();
    expect(m({ counts: { all: 3, manual: 0 }, natureTotal: 0, chip: 'manual' })).toBeDefined();
  });
});

describe('미리 보기 글 — 서버가 준 지정 전후 Summary 칸의 차이만(판정은 서버 한 벌 · 5축 M2)', () => {
  it('줄어듦 · 늘어남 · 둘 다 · 그대로 · 어플라이언스 변화', () => {
    const b = { ended: 431, standardEnded: 287, notLatestMinor: 955, appliance: 436 };
    expect(T.previewText({ before: b, after: { ...b, ended: 429, notLatestMinor: 954, appliance: 439 } }))
      .toEqual({ lead: '지원 상태 경고가 3대 줄어듭니다', tail: '지원 종료 431 → 429 · 최신 마이너 아님 955 → 954 · 어플라이언스 436 → 439' });
    // 함대 효과 — 고른 2대가 일반 VM 이 되면 다른 VM 3대가 최신 마이너 아님(5축 재현 · 반증 E A5)
    expect(T.previewText({ before: { ...b, notLatestMinor: 0, appliance: 2 }, after: { ...b, notLatestMinor: 3, appliance: 0 } }).lead).toBe('지원 상태 경고가 3대 늘어납니다');
    expect(T.previewText({ before: b, after: { ...b, ended: 430, notLatestMinor: 956 } }).lead).toBe('지원 상태 경고가 바뀝니다');
    expect(T.previewText({ before: b, after: b })).toEqual({ lead: '지원 상태 경고 수는 그대로입니다', tail: '' });
    expect(T.previewText({})).toEqual({ lead: '', tail: '' });
  });
  it('미리 보기 요청 본문 — 대상만(판 전제 · 사유는 저장 때)', () => {
    expect(T.naturePreviewBody([{ vcenterId: 'vc-1', id: 'a', uuid: 'u', manualRev: 3 }], 'general')).toEqual({ nature: 'general', targets: [{ vcenterId: 'vc-1', vmId: 'a' }] });
  });
});

describe('지정 칸(정적 그림) · 지정 목록 글 · Summary 칸', () => {
  it('사유가 비면 저장 단추가 잠긴다 · 상한 넘음 · 못 읽음(미리 보기는 서버 — 그림에서는 아직 없음)', () => {
    const rows = [{ vcenterId: 'vc-1', id: 'a', name: 'sec-proxy-01', nature: 'general', os: 'CentOS', status: 'ended' }];
    const h = renderToStaticMarkup(React.createElement(NaturePanel, { rows, limits: { batchMax: 500, reasonMax: 200, productMax: 100 }, unreadable: false, resync: false, onDone() {}, onStale() {}, onCancel() {} }));
    expect(h).toMatch(/선택한 VM 1대의 성격 지정/);
    expect(h).toMatch(/min-height:44px/, '누르는 곳 44px(설계 §4)');
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>1대를 어플라이언스로 지정<\/button>/);
    expect(h).toMatch(/maxLength="200"/);
    const over = renderToStaticMarkup(React.createElement(NaturePanel, { rows: [rows[0], { ...rows[0], id: 'b' }], limits: { batchMax: 1 }, unreadable: true, resync: false, onDone() {}, onStale() {}, onCancel() {} }));
    expect(over).toMatch(/한 번에 1대까지 바꿀 수 있습니다/);
    expect(over).toMatch(/지정 파일을 읽지 못해 지금은 저장할 수 없습니다/);
  });
  it('상태 글 · 수 · CSV(수식 가드 — 공용 util/csv.js)', () => {
    const rows = [
      { vcenterId: 'vc-1', uuid: 'u1', vmName: '=cmd|x', nature: 'appliance', state: 'review', why: ['osChanged', 'old'], osChange: { from: 'CentOS 7', to: 'Rocky Linux 9.4', at: new Date(2026, 9, 2, 9).getTime() }, reviewedAt: null, at: NOW, present: true },
      { vcenterId: 'vc-1', uuid: 'u2', vmName: 'old-fw', nature: 'general', state: 'cleanup', why: ['missing'], lastSeenAt: new Date(2026, 9, 30, 9).getTime(), at: NOW, present: false },
      { vcenterId: 'vc-1', uuid: 'u3', vmName: 'x', nature: 'appliance', state: 'unknown', why: [], present: null, osChangeUnread: true, at: NOW },
    ];
    expect(T.natureWhyText(rows[0], 365)).toEqual(['지정한 뒤 OS 가 바뀜 — CentOS 7 → Rocky Linux 9.4 (2026-10-02)', '지정한 지 1년이 넘음']);
    expect(T.natureWhyText({ ...rows[0], why: ['old'], reviewedAt: 1 }, 180)).toEqual(['마지막으로 확인한 지 180일이 넘음'], '기한은 서버 값(화면에 박지 않는다)');
    expect(T.natureWhyText({ why: ['uuidUnread'], present: null }, 365)).toEqual(['이번 수집에서 VM 고유 ID 를 읽지 못해 같은 VM 인지 모름', 'vCenter 를 다 읽지 못해 VM 이 있는지 모름']);
    expect(T.natureWhyText(rows[1])).toEqual(['VM 이 인벤토리에 없음 — 마지막으로 본 날 2026-10-30']);
    expect(T.natureWhyText(rows[2])).toEqual(['vCenter 를 다 읽지 못해 VM 이 있는지 모름', 'OS 저장소를 읽지 못해 지정 뒤 OS 가 바뀌었는지 확인하지 못함']);
    expect(T.natureKpis(rows)).toEqual({ appliance: 2, general: 1, review: 1, osChanged: 1, old: 1, cleanup: 1, sameAsAuto: 0, missing: 1 });
    const csv = T.natureCsv(rows);
    expect(csv.startsWith('﻿vm,vcenter,uuid,')).toBe(true);
    expect(csv).toMatch(/\r\n'=cmd\|x,vc-1,u1,/);
  });
  it('Summary 어플라이언스 칸 — 수동 지정이 있을 때만 나눠 말한다', () => {
    expect(applianceDetail({ appliance: 436, manual: { appliance: 12, general: 5 } })).toBe('제품 정보로 판정 424 · 수동 지정 12 · 일반 VM 으로 수동 지정 5대는 지원 상태 판정에 포함 · 제품 업데이트로 올라가는 VM — OS 지원 상태를 경고로 세지 않음');
    expect(applianceDetail({ appliance: 3, manual: { appliance: 0, general: 0 } })).toBe('제품 업데이트로 올라가는 VM — OS 지원 상태를 경고로 세지 않음');
    expect(applianceDetail({ appliance: 3 })).toBe('제품 업데이트로 올라가는 VM — OS 지원 상태를 경고로 세지 않음', '옛 서버');
  });
});
