// v3.71 — Guest OS 도구 실제 설치 OS VM 목록(실제 OS 4단계): 글 도우미.
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { actualChips, statusBadge, natureText, kernelText, observedText, powerName, productText, pickButtonText } from './guestOsActualText.js';
import { LIFE_TEXT, LIFE_SHORT, LIFE_ORDER, REASON_TEXT, lifeBadges } from './realOsProbeText.js';
import { OsText } from './realOsCells.jsx';

describe('guestOsActualText', () => {
  it('칩 — 전체 · 확인 안 됨은 늘 · 0 인 상태 칩은 숨김(고른 칩은 남김)', () => {
    const d = { counts: { all: 10, ended: 0, standardEnded: 2, notLatestMinor: 0, configDiff: 3, unconfirmed: 0 }, chip: 'ended' };
    expect(actualChips(d).map((c) => c.key)).toEqual(['all', 'ended', 'standardEnded', 'configDiff', 'unconfirmed']);
  });
  it('지원 상태 칸 — 판정 글 한 벌 · 제조사 관리 · 판정 안 함 + 사유', () => {
    expect(statusBadge({ os: 'CentOS', status: 'ended', end: '2024-06-30' })).toMatchObject({ badge: true, text: LIFE_TEXT.ended, date: '2024-06', sub: null });
    expect(statusBadge({ os: 'Photon', status: 'vendor' }).text).toBe('제조사 관리');
    expect(statusBadge({ os: null, reason: 'toolsOld' })).toMatchObject({ badge: false, text: '판정 안 함', sub: REASON_TEXT.toolsOld });
  });
  it('배지는 짧은 이름 · 날짜는 달까지 — 끝난 것은 끝난 달, 지원 중만 까지 · 그 상태의 날짜가 아니면 붙이지 않는다(시안 ① · 디버깅 4회차)', () => {
    const b = (status, end = '2025-05-31') => { const x = statusBadge({ os: 'Ubuntu', status, end }); return [x.text, x.date]; };
    expect(LIFE_ORDER.map((k) => b(k))).toEqual([['지원 종료', '2025-05'], ['표준 지원 종료', '2025-05'], ['최신 마이너 아님', null], ['연장 지원 커널', null], ['마이너 모름', '2025-05 까지'],
      ['에디션 모름', null], ['시험판', null], ['기준 없음', null], ['지원 중', '2025-05 까지']]);
    expect(b('vendor')).toEqual(['제조사 관리', null]);
    for (const end of [null, '', 20250531, '모름', '25-05-31']) expect(b('ended', end)).toEqual(['지원 종료', null]);
    expect(statusBadge({ os: 'Photon', status: 'ended' }).date).toBe(null);
    expect(b('처음 보는 상태')).toEqual(['기준 없음', null]);
    // 긴 이름은 점검 카드만 — 배지를 만드는 함수는 이름 표를 받는다(Summary 는 짧은 이름)
    expect(lifeBadges({ standardEnded: 3 }).map((x) => x.text)).toEqual(['표준 지원 종료 · 유료 연장 별도']);
    expect(lifeBadges({ standardEnded: 3, ended: 1 }, LIFE_SHORT).map((x) => [x.key, x.text, x.count])).toEqual([['ended', '지원 종료', 1], ['standardEnded', '표준 지원 종료', 3]]);
    expect(LIFE_ORDER.filter((k) => LIFE_SHORT[k] !== LIFE_TEXT[k])).toEqual(['standardEnded']);
  });
  it('제품 글은 이름 · 판 — 제조사는 이름이 없을 때만 · 전원 점의 이름 · 지정 단추의 이름(시안 ① ④ · 디버깅 4회차)', () => {
    expect(productText({ vendor: 'VMware, Inc.', name: 'VMware vCenter Server Appliance', version: '8.0.3' })).toBe('VMware vCenter Server Appliance 8.0.3');
    expect([productText({ vendor: 'Acme', version: '2' }), productText({ name: 'A' }), productText({}), productText(null), productText('글')]).toEqual(['Acme 2', 'A', '', '', '']);
    expect(['POWERED_ON', 'POWERED_OFF', 'SUSPENDED', 'UNKNOWN', undefined].map((powerState) => powerName({ powerState }))).toEqual(['켜짐', '꺼짐', '일시 정지', '전원 상태 모름', '전원 상태 모름']);
    expect([pickButtonText(false), pickButtonText(true)]).toEqual(['선택한 VM 성격 지정', '성격 지정']);
  });
  it('실제 OS 글 — 종류 이름 + 고정폭 버전 · 버전이 없으면 이름만 · 확인 안 됨은 비움(시안 ① ② .mono)', () => {
    const h = (r) => renderToStaticMarkup(React.createElement(OsText, { r })).replaceAll('<wbr/>', '');
    expect(h({ os: 'Rocky Linux', version: '8.10' })).toBe('Rocky Linux <span style="font-family:var(--mono);white-space:nowrap">8.10</span>');
    // 이름은 낱말 사이에서만 줄을 바꾼다('Enterpr' ⏎ 'ise' 였다) · 현실에 없는 긴 버전만 구분 글자에서 끊는다
    const raw = (r) => renderToStaticMarkup(React.createElement(OsText, { r }));
    expect(raw({ os: 'SUSE Linux Enterprise Server', version: '15 SP5' })).toBe('SUSE <wbr/>Linux <wbr/>Enterprise <wbr/>Server <span style="font-family:var(--mono);white-space:nowrap">15 SP5</span>');
    expect(raw({ os: 'X', version: '15.6.20261130.1234' })).toBe('X <span style="font-family:var(--mono)">15.<wbr/>6.<wbr/>20261130.<wbr/>1234</span>');
    expect(h({ os: 'FreeBSD' })).toBe('FreeBSD');
    expect([h({ os: null, version: '9' }), h(null)]).toEqual(['', '']);
  });
  it('성격 · 커널 · 마지막 확인', () => {
    expect(natureText({ nature: 'appliance', product: { vendor: 'VMware', name: 'vCenter', version: '8.0' } })).toEqual({ badge: '어플라이언스', text: 'vCenter 8.0', manual: false, sub: null, subParts: [] });
    expect(natureText({ nature: 'general' })).toEqual({ badge: null, text: '일반 VM', manual: false, sub: null, subParts: [] });   // v3.80: 수동 지정 표지 · 아래 줄
    expect(kernelText({ os: 'Windows Server', build: 17763, point: '17763.2931' })).toBe('빌드 17763.2931');
    expect(kernelText({ os: 'Rocky', build: null, kernel: '5.14.0-427' })).toBe('5.14.0-427');
    expect(observedText({ source: 'stored', observedAt: new Date(2026, 10, 30, 12).getTime(), uncertain: true })).toBe('마지막 확인 2026-11-30 · 확실하지 않은 판정(보고 형식 불완전)');
    expect(observedText({ source: 'live' })).toBe('');
    // v3.71(5축 L8): 지원 상태 정렬은 심한 순 — 상태 키의 알파벳 순이 아니다(standardEnded 가 notLatestMinor 보다 앞)
    const k = (st) => statusBadge({ os: 'Rocky Linux', status: st }).sort;
    expect([k('supported'), k('notLatestMinor'), k('standardEnded'), k('ended')].sort()).toEqual([k('ended'), k('standardEnded'), k('notLatestMinor'), k('supported')]);
    expect(k('supported') < statusBadge({ os: 'x', status: 'vendor' }).sort).toBe(true);
    expect(statusBadge({ os: 'x', status: 'vendor' }).sort < statusBadge({}).sort).toBe(true);
    // v3.71(반증 C): 지금 보고가 있지만 형식이 불완전해 마지막 확실한 판정을 쓴 VM
    expect(observedText({ source: 'stored', liveUnsure: true, newerUnsure: true, observedAt: new Date(2026, 10, 28, 12).getTime() })).toBe('지금 보고 형식 불완전 — 마지막 확실한 판정 2026-11-28');
    // 반증 2회차: 지금 보고는 없고 그 뒤 저장 보고가 불완전 — Summary 의 '지금 보고 없음' 갈래와 같게
    expect(observedText({ source: 'stored', liveUnsure: false, newerUnsure: true, observedAt: new Date(2026, 10, 28, 12).getTime() })).toBe('마지막 확인 2026-11-28 · 그 뒤 보고 형식 불완전');
    // v3.71(5축 H1): 로컬 날짜 — 이른 아침(로컬 08:00) 관측이 하루 앞(UTC 날짜)으로 보이지 않는다
    expect(observedText({ source: 'stored', observedAt: new Date(2026, 10, 30, 0, 30).getTime() })).toBe('마지막 확인 2026-11-30');
    // v3.73(5단계): 게스트 조회 출처 — 출처와 마지막 성공 날짜 · 확실하지 않으면 '판정 불완전'(Tools 의 '보고 형식' 이 아니다)
    expect(observedText({ source: 'guest', observedAt: new Date(2026, 10, 29, 12).getTime() })).toBe('게스트 조회 2026-11-29');
    expect(observedText({ source: 'guest', observedAt: null, uncertain: true })).toBe('게스트 조회 · 판정 불완전');
  });
});

describe('useTool 상태 고르기(v3.71 5축 2회차 N1)', () => {
  it('조건이 바뀐 첫 렌더에 옛 조건의 상태를 돌려주지 않는다 — 실제 설치 OS(경로 없음) → OS·버전별 전환', async () => {
    const { toolStateFor, toolKeyOf } = await import('./shared.jsx');
    const params = { power: 'all' };
    const nullState = { loading: false, k: toolKeyOf(null, params) };   // '실제 설치 OS' 보기에서 남은 상태
    expect(toolStateFor(nullState, '/tools/guest-os', params)).toEqual({ loading: true });   // 예전: { loading:false } → data.items 를 읽어 깨졌다
    expect(toolStateFor(nullState, null, params)).toBe(nullState);
    const got = { loading: false, data: { items: [] }, k: toolKeyOf('/tools/guest-os', params) };
    expect(toolStateFor(got, '/tools/guest-os', params)).toBe(got);
    expect(toolStateFor(got, '/tools/guest-os', { power: 'on' })).toEqual({ loading: true }, '다른 질의의 data 를 돌려줬다');
    expect(toolStateFor(null, null, {})).toEqual({ loading: false });
  });
});
