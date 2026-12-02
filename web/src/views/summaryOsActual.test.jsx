// v3.71 — Summary 실제 설치 OS 합계 카드(실제 OS 4단계): 글 도우미와 화면 그리기.
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { sourceSegments, sourceLine, supportCards, foldKinds, addAllocOut, configRefText, kindBadges, versionSub, totalConfigDiff, KIND_SHOW } from './summaryOsActualText.js';
import { cellText } from '../components/sortableText.js';
import { axisLabel, axisHeightOf, axisAngleOf } from './summaryAllocText.js';
import { REASON_TEXT } from './tools/realOsProbeText.js';

const al = (vcpu, ramGB, diskGB, u = 0) => ({ vcpu, ramGB, diskGB, vcpuUnknown: u, ramUnknown: u, diskUnknown: u });
const kind = (k, name, count, extra = {}) => ({ kind: k, name, count, alloc: al(count * 2, count * 4, count * 50), status: { supported: count }, appliance: 0, configDiff: 0, versions: [{ version: '1', count, alloc: al(count * 2, count * 4, count * 50), status: { supported: count } }], ...extra });
const DATA = {
  asOf: '2026-12-01', vms: 120, alloc: al(240, 480, 6000), mockSkipped: 0,
  source: { live: 90, stored: 10, uncertain: 2, reasons: { toolsOld: 12, other: 5, template: 3 } },
  support: { ended: 4, standardEnded: 7, notLatestMinor: 9, appliance: 2, top: { ended: [{ name: 'CentOS 7', count: 4 }], standardEnded: [], notLatestMinor: [{ name: 'Rocky Linux 9.4', count: 9 }] } },
  classify: { kinds: Array.from({ length: 11 }, (_, i) => kind(`k${i}`, `OS ${i}`, 20 - i)), unclassified: [{ name: 'Kylin', version: '10', count: 3, alloc: al(6, 12, 150) }] },
  unconfirmed: { vms: 20, alloc: al(40, 80, 1000), config: [{ kind: 'centos', name: 'CentOS', count: 12 }, { kind: 'unknown', name: '미상', count: 8 }] },
};

describe('summaryOsActualText', () => {
  it('출처 막대 — Tools 보고(살아 있는 + 저장된) 먼저 · 사유는 많은 순 · 글은 점검 카드와 같은 REASON_TEXT · 0 은 뺀다', () => {
    const s = sourceSegments(DATA);
    expect(s.map((x) => x.key)).toEqual(['tools', 'toolsOld', 'other', 'template']);
    expect(s[0].count).toBe(100);
    expect(s[1].label).toBe(REASON_TEXT.toolsOld);
    expect(sourceSegments({ source: { live: 0, stored: 0, reasons: { other: 0 } } })).toEqual([]);
    // v3.73(5단계): 게스트 조회 출처 — Tools 다음, 사유보다 앞 · 확인된 수에 더한다
    const g = { vms: 120, source: { live: 80, stored: 10, guest: 15, uncertain: 0, reasons: { toolsNotRunning: 15 } }, unconfirmed: { vms: 15 } };
    expect(sourceSegments(g).map((x) => [x.key, x.count])).toEqual([['tools', 90], ['guest', 15], ['toolsNotRunning', 15]]);
    expect(sourceLine(g)).toBe('게스트 안에서 확인된 VM 105 / 120 · 확인 안 됨 15 · 그중 마지막 확인값 10(지금 보고 없음 · 확인 시각 기준) · 게스트 조회 15(Tools 로 확인되지 않음 · 조회 시각 기준)');
  });
  it('출처 줄 — 확인 · 확인 안 됨 · 마지막 확인값 · 형식 불완전', () => {
    expect(sourceLine(DATA)).toBe('게스트 안에서 확인된 VM 100 / 120 · 확인 안 됨 20 · 그중 마지막 확인값 10(지금 보고 없음 · 확인 시각 기준) · 확실하지 않은 판정 2(보고 형식 불완전 · 마지막 확실한 판정 없음)');
  });
  it('지원 상태 4칸 — 대수와 종류 · 버전 상위 · 없으면 글', () => {
    const c = supportCards(DATA);
    expect(c.map((x) => [x.key, x.count])).toEqual([['ended', 4], ['standardEnded', 7], ['notLatestMinor', 9], ['appliance', 2]]);
    expect(c[0].detail).toBe('CentOS 7 4');
    expect(c[1].detail).toMatch(/가입 여부는 이 화면에서 알 수 없음/);
  });
  it(`종류 접기 — 많은 순 ${KIND_SHOW}종류 · 나머지 종류와 분류 못 한 이름은 '그 밖의 종류' · 합이 맞는다`, () => {
    const f = foldKinds(DATA.classify);
    expect(f.shown).toHaveLength(KIND_SHOW);
    expect(f.shown[0].name).toBe('OS 0');
    expect(f.others.kinds).toBe(3);   // 접힌 종류 2 + 분류 못 한 이름 1
    expect(f.others.count).toBe(11 + 10 + 3);
    expect(f.others.alloc.vcpu).toBe((11 + 10) * 2 + 6);
    expect(foldKinds({ kinds: [kind('a', 'A', 1)], unclassified: [] }).others).toBeNull();
  });
  it('자원 합 더하기 — 둘 다 모르면 null · 못 읽은 수는 더한다', () => {
    expect(addAllocOut(al(null, 2, 3, 1), al(null, 4, 5, 2))).toEqual({ vcpu: null, ramGB: 6, diskGB: 8, vcpuUnknown: 3, ramUnknown: 3, diskUnknown: 3 });
    expect(addAllocOut(null, al(1, 2, 3))).toEqual(al(1, 2, 3));
  });
  it('설정값 참고 — 상위 5 · 설정값 없음 · 그 밖', () => {
    // v3.71(반증 F): 이름은 서버 한 벌(configKindName) — 웹이 내부 키('windows-other')를 그대로 보이거나 '설정값 없음' · '미상' 을 섞지 않는다
    expect(configRefText(DATA.unconfirmed)).toBe('설정값 참고 — CentOS 약 12 · 미상 약 8');
    expect(configRefText({ config: [{ kind: 'windows-other', name: '기타 Windows', count: 2 }] })).toBe('설정값 참고 — 기타 Windows 약 2');
    expect(configRefText({ config: [] })).toBe('');
  });
  it('배지 — 지원 상태(일반 VM) + 어플라이언스 · 버전 부제', () => {
    expect(kindBadges({ status: { ended: 2 }, appliance: 1 }).map((b) => b.key)).toEqual(['ended', 'appliance']);
    expect(versionSub({ points: [{ value: '22.04.4', count: 3 }, { value: '22.04.5', count: 1 }], pointsOmitted: 0 })).toBe('22.04.4 외 1가지');
    expect(versionSub({})).toBe('');
  });
});

describe('SummaryOsActual 그리기', () => {
  it('넓은 화면 표 — 종류 행 · 그 밖의 종류 · 확인 안 됨 · 합계(맨 아래 고정) · undefined/NaN 없음', async () => {
    globalThis.window = { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
    const api = await import('../api.js');
    const mod = await import('./SummaryOsActual.jsx');
    // usePolling 을 거치지 않고 표 조각만 그린다(데이터 모양 고정)
    expect(typeof mod.default).toBe('function');
    const html = renderToStaticMarkup(React.createElement(mod.__KindTableForTest, { data: DATA, open: { k0: true }, toggle: () => {} }));
    expect(html).toContain('OS 0');
    expect(html).toContain('그 밖의 종류');
    expect(html).toContain('확인 안 됨');
    expect(html).toContain('합계');
    expect(html).not.toMatch(/undefined|NaN|\[object/);
    expect(api).toBeTruthy();
  });
  it('좁은 화면 카드 — 종류 카드 · 그 밖 · 확인 안 됨 · 합계', async () => {
    const mod = await import('./SummaryOsActual.jsx');
    const html = renderToStaticMarkup(React.createElement(mod.__KindCardsForTest, { data: DATA }));
    expect(html).toContain('OS 0');
    expect(html).toContain('그 밖의 종류');
    expect(html).toContain('설정값 참고 — CentOS 약 12');
    expect(html).not.toMatch(/undefined|NaN|\[object/);
  });
});

describe('v3.71 반증 반영(4단계)', () => {
  it('E 수 칸 정렬 — 종류 행의 칸 번호가 밀리지 않는다(자원 칸이 컴포넌트가 아니라 <td>)', async () => {
    globalThis.window = { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
    const mod = await import('./SummaryOsActual.jsx');
    const table = mod.__KindTableForTest({ data: DATA, open: {}, toggle: () => {} });   // 훅 없는 함수 — STable 요소를 돌려준다
    const tbody = React.Children.toArray(table.props.children).find((c) => c.type === 'tbody');
    const rows = React.Children.toArray(tbody.props.children);
    const tr = React.Children.toArray(rows[0].props.children).find((c) => c.type === 'tr');   // 종류 묶음(Fragment)의 첫 행
    expect(cellText(tr, 0)).toBe('OS 0');            // 이름 칸 정렬 열쇠에 ▸/▾ 가 섞이지 않는다
    expect(cellText(tr, 1)).toBe('20');              // VM
    expect(Number(cellText(tr, 2))).toBe(40);        // vCPU — 예전에는 '지원 중 …' 칸이 왔다
    expect(Number(cellText(tr, 3))).toBe(80);        // 메모리
    expect(Number(cellText(tr, 4))).toBe(1000);      // 디스크
    expect(cellText(tr, 6)).toBe('0');               // 설정값과 다름
  });
  it('A 상한 생략분 — 그 밖의 종류 행에 더해 행 합 = 합계 · 생략 수를 밝힌다 · 접힌 종류의 상태 · 설정값과 다름 합', () => {
    const c = { kinds: [kind('a', 'A', 5), kind('b', 'B', 3, { configDiff: 2, status: { ended: 3 } })], unclassified: [{ name: 'X', count: 2, alloc: al(4, 8, 100) }],
      omitted: { kinds: 1, names: 10, count: 11, configDiff: 4, configUnread: 0, appliance: 0, status: { ended: 1 }, alloc: al(22, 44, 550) } };
    const f = foldKinds(c, 1);
    expect(f.others.count).toBe(3 + 2 + 11);
    expect(f.others.kinds).toBe(1 + 1 + 1, '이름 · 버전 쌍(om.names)을 가짓수에 더했다 — 서버가 센 이름 수가 없으면 보이는 이름 수');
    expect(foldKinds({ ...c, unclassifiedNames: 7 }, 1).others.kinds).toBe(1 + 1 + 7, '서버가 센 전체 이름 수를 쓰지 않았다(5축 2회차 N4)');
    expect(f.others.alloc.vcpu).toBe(6 + 4 + 22);
    expect(f.others.configDiff).toBe(2 + 4);
    expect(f.others.status.ended).toBe(3 + 1);
    expect(f.others.items.at(-1).omitted).toBe(true);
    expect(totalConfigDiff(c)).toBe(0 + 2 + 4);
    expect(totalConfigDiff({ kinds: [] })).toBe(null);
  });
  it('C 저장된 마지막 확실한 판정 — 지금 보고가 있지만 형식이 불완전한 VM 을 따로 말한다', () => {
    const d = { vms: 20, source: { live: 5, stored: 10, storedLiveUnsure: 4, uncertain: 0, reasons: {} }, unconfirmed: { vms: 5 } };
    expect(sourceLine(d)).toBe('게스트 안에서 확인된 VM 15 / 20 · 확인 안 됨 5 · 그중 마지막 확실한 판정 10(지금 보고 없음 6 · 지금 보고 형식 불완전 4 · 확인 시각 기준)');
    // 반증 3회차: 불확실한 저장 원문(storedSure 밖)은 '확실하지 않은 판정' 에만 — 두 번 세지 않는다
    const d3 = { vms: 6, source: { live: 1, stored: 5, storedSure: 4, storedLiveUnsure: 1, uncertain: 1, reasons: {} }, unconfirmed: { vms: 0 } };
    expect(sourceLine(d3)).toBe('게스트 안에서 확인된 VM 6 / 6 · 확인 안 됨 0 · 그중 마지막 확실한 판정 4(지금 보고 없음 3 · 지금 보고 형식 불완전 1 · 확인 시각 기준) · 확실하지 않은 판정 1(보고 형식 불완전 · 마지막 확실한 판정 없음)');
  });
  it('F 축 글자 — 긴 이름은 줄이고 축 높이를 가장 긴 이름에 맞춘다(범례와 겹치지 않게)', () => {
    expect(axisLabel('SUSE Linux Enterprise Server')).toBe('SUSE Linux En…');
    expect(axisLabel('Windows Server')).toBe('Windows Server');
    expect(axisLabel('x'.repeat(40)).length).toBe(14);
    expect(axisHeightOf([{ name: 'Ubuntu' }])).toBe(40);
    expect(axisHeightOf([{ name: 'Red Hat Enterprise Linux' }])).toBeGreaterThanOrEqual(70);
    expect(axisHeightOf([{ name: 'x'.repeat(80) }])).toBeLessThanOrEqual(80);
    // 반증 3회차: 종류가 많으면(9 이상) 글자를 세운다 — 높이는 글자 폭 전부
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `Kind ${i} Linux Server` }));
    expect(axisAngleOf(many)).toBe(-90);
    expect(axisAngleOf(many.slice(0, 6))).toBe(-45);
    expect(axisHeightOf(many)).toBeGreaterThan(axisHeightOf(many.slice(0, 6)));
    expect(axisHeightOf(many)).toBeLessThanOrEqual(100);
  });
  it('A 좁은 화면 — 합계 · 확인 안 됨 · 그 밖 카드에도 자원 줄(미상 표지 포함)', async () => {
    const mod = await import('./SummaryOsActual.jsx');
    const d = { ...DATA, alloc: al(240, 480, 6000, 3) };
    const html = renderToStaticMarkup(React.createElement(mod.__KindCardsForTest, { data: d }));
    expect(html).toMatch(/합계[\s\S]*<span style="white-space:nowrap">vCPU 240\(미상 3\)<\/span>/);
    expect(html).toMatch(/확인 안 됨[\s\S]*<span style="white-space:nowrap">vCPU 40<\/span>/);
    expect(html).toMatch(/<span style="white-space:nowrap">디스크 [0-9,]+ GB(\(미상 \d+\))?<\/span>/, '항목(이름 · 수 · 단위)이 한 묶음이 아니다 — 낱말 가운데에서 줄바꿈된다');
    expect(html).toMatch(/미상 3/);
  });
});

