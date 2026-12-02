// v3.63.1 — '실제 OS 확인' 점검 카드의 표가 1280 ~ 1440 폭에서 끝 열을 가로 스크롤 뒤로 숨겼다
// ('보고 그대로' 1440 에서 166px · 'vCenter별 수집 현황' 1440 + 스크롤 막대에서 28px · 분류 결과 1366 + 막대에서 넘침).
// 원인: 전역 css 가 td · th 를 nowrap 으로 두어 칸 글자 · 머리글 길이가 그대로 표 폭이 됐다.
// 규약(realOsProbeText.js WRAP_CELL · WRAP_HEAD): 글자 칸은 줄을 바꾸고 최소 폭을 칸마다 정한다 · 수 칸만 한 줄 ·
//   정렬 머리글은 <br /> 로 줄 자리를 정해 nowrap 그대로(화살표가 혼자 다음 줄로 떨어지지 않게) · 정렬 없는 머리글만 WRAP_HEAD.
// 레이아웃 자체는 jsdom/SSR 이 재지 못해 Chromium(스크롤 막대 보임 — Playwright 기본은 막대를 숨긴다)으로 쟀다:
//   1280 · 사이드바 펼침 · 막대 보임(표 자리 951px) · 다섯 자리 수 극단값에서 최소 내용 폭
//   'vCenter별 수집 현황' 906 · 분류 결과 906 · '보고 그대로' 914 · 미분류 662 · 어플라이언스 614(모두 951 안).
// 여기서는 그 결과를 만든 구조(칸 규약 · 머리글 · 최소 폭 합)와 '보고 값이 화면에 그려지는가' 를 실제로 그려서 고정한다.
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { VcenterCollectTable, SampleTable, ApplianceTable, VC_TABLE_MIN, SAMPLE_TABLE_MIN, APPLIANCE_TABLE_MIN } from './RealOsProbe.jsx';
import { ClassifyResult, OtherBreakdown, CLASSIFY_TABLE_MIN, UNCLASSIFIED_TABLE_MIN } from './RealOsClassify.jsx';
import { distroFamilyLines, distroFamilySortKey, archLines, archText, dateRuns, WRAP_CELL, WRAP_HEAD } from './realOsProbeText.js';

const SEAT_1280 = 951;   // 1440 이 아니라 1280 · 사이드바 펼침 · 스크롤 막대 15px 의 표 자리(Chromium 실측)

const vc = (o = {}) => ({ id: 'vc1', name: 'vcenter-ap-northeast-01', version: '8.0.3', vms: 12345, templates: 300, poweredOn: 12000, toolsRunning: 11000, toolsUnread: 123,
  tools112: 10000, detailed: 9000, vapp: 1234, managed: 345, cfgRead: 12000, restVms: 0, status: 'ok', ...o });
const sample = (o = {}) => ({ familyName: 'Linux', distroName: 'Debian GNU/Linux', distroVersion: '12', prettyName: 'Debian GNU/Linux 12 (bookworm)', bitness: '64', architecture: 'X86',
  count: 12345, poweredOn: 12000, vcenters: 20, appliance: 3, managed: 1, buildNumber: [{ value: 'B-777', count: 2 }], buildNumberOmitted: 0,
  kernels: [{ value: '6.1.0-25-amd64', count: 278 }], kernelsOmitted: 0, configOs: [{ value: 'Debian 12', count: 278 }], configOsOmitted: 0, ...o });
const status = (o = {}) => ({ supported: 0, notLatestMinor: 0, minorUnknown: 0, editionUnknown: 0, prerelease: 0, standardEnded: 0, ended: 0, extendedKernel: 0, unknown: 0, ...o });
const classifyData = {
  classify: {
    summary: { ...status({ supported: 101, standardEnded: 165 }), appliance: 2, unclassified: 37, vms: 305, old: 0, ageUnknown: 0 },
    kinds: [{ kind: 'ubuntu', name: 'Ubuntu', count: 266, versions: [
      { version: '24.04 LTS', count: 101, poweredOn: 93, appliance: 0, configDiff: 1234, configUnread: 99, status: status({ supported: 101 }), end: '2029-05-31', extEnd: '2039-05-31',
        ext: [{ name: 'ESM(Ubuntu Pro)', end: '2034-05-31' }, { name: 'Legacy 애드온(유료)', end: '2039-05-31' }], grade: 'official', notes: [], points: [{ value: '24.04.1', count: 101 }], editions: [] },
      { version: '20.04 LTS', count: 165, poweredOn: 145, appliance: 0, configDiff: 0, configUnread: 0, status: status({ standardEnded: 165 }), end: '2025-05-31', ext: [{ name: 'ESM(Ubuntu Pro)', end: '2030-05-31' }],
        grade: 'indirect', notes: [], points: [], editions: [] },
    ] }],
    unclassified: [{ name: 'Kylin Linux Advanced Server', version: '10', count: 37, poweredOn: 33, appliance: 0, reported: [{ value: 'Kylin Linux Advanced Server V10 (Lance)', count: 37 }], reportedOmitted: 0 }],
  },
};
const breakdownData = {
  vcenters: [vc()],
  otherBreakdown: { population: { missing: 1205, reported: 1944 },
    vcenter: [{ value: 'vc1', missing: 122, reported: 139 }], esxi: [{ value: '7.0.2', missing: 474, reported: 104 }], tools: [{ value: '12.3', missing: 436, reported: 345 }],
    hw: [{ value: 'vmx-13', missing: 260, reported: 389 }], configFamily: [{ value: 'linux', missing: 842, reported: 1338 }] },
};

/** 그린 표에서 칸 · 머리글을 꺼낸다(SSR 글자 — 속성은 class · style · data-nosort 만 본다). */
function cells(html) {
  const tds = [...html.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map((m) => ({ cls: (m[1].match(/class="([^"]*)"/) || [])[1] || '', style: (m[1].match(/style="([^"]*)"/) || [])[1] || '',
    text: m[2].replace(/<[^>]+>/g, '') }));
  const ths = [...html.matchAll(/<th([^>]*)>([\s\S]*?)<\/th>/g)].map((m) => ({ attrs: m[1], inner: m[2], style: (m[1].match(/style="([^"]*)"/) || [])[1] || '' }));
  return { tds, ths };
}
const isWrap = (st) => /white-space:normal/.test(st) && /word-break:keep-all/.test(st) && /overflow-wrap:anywhere/.test(st);
const minW = (st) => Number((st.match(/min-width:(\d+)px/) || [])[1] || 0);
const tables = (html) => [...html.matchAll(/<table([^>]*)>([\s\S]*?)<\/table>/g)].map((m) => ({ attrs: m[1], html: m[0] }));

/** 표 한 장의 구조 규약 — 글자 칸은 WRAP_CELL · 정렬 머리글은 줄바꿈 스타일 없음(공백이 있으면 <br />) · 정렬 없는 여러 낱말 머리글은 WRAP_HEAD */
function checkTable(t, label) {
  const { tds, ths } = cells(t.html);
  expect(tds.length, `${label} 칸`).toBeGreaterThan(0);
  for (const td of tds) {
    const numeric = /\bright\b/.test(td.cls);
    // 수 칸(오른쪽 정렬)도 글자가 섞이면('읽은 12,000대 중 345' · '11,000 (못 읽음 123)') 줄을 바꿔야 한다 — 수 · 쉼표 · % · — 만이면 한 줄
    const pureNumber = /^[\d,.%—\s-]*$/.test(td.text);
    if (!numeric || !pureNumber) expect(isWrap(td.style), `${label} 글자 칸 '${td.text}' ${td.cls}|${td.style}`).toBe(true);
    else if (td.style) expect(isWrap(td.style), `${label} 수 칸에 스타일이 있으면 WRAP_CELL ${td.style}`).toBe(true);
  }
  for (const th of ths) {
    const text = th.inner.replace(/<span[^>]*>[\s\S]*?<\/span>/g, '').replace(/<br\/?>/g, '\n').replace(/<[^>]+>/g, '');
    const sortable = !/data-nosort/.test(th.attrs);
    if (sortable) {
      expect(/white-space:normal/.test(th.style), `${label} 정렬 머리글 '${text}' 은 nowrap(화살표가 혼자 떨어진다)`).toBe(false);
      for (const line of text.split('\n')) expect(line.trim().length <= 7, `${label} 정렬 머리글 한 줄 '${line}' 이 길다(nowrap 머리글이 칸 폭을 정한다) — <br /> 로 나눌 것`).toBe(true);
    } else if (/\s/.test(text.trim())) {
      expect(/white-space:normal/.test(th.style) && /word-break:keep-all/.test(th.style), `${label} 정렬 없는 머리글 '${text}'`).toBe(true);
    }
  }
  return tds;
}
/** 첫 행의 글자 칸 최소 폭 합 */
function textMinSum(t) {
  const firstRow = (t.html.match(/<tbody>\s*<tr[^>]*>([\s\S]*?)<\/tr>/) || [])[1] || '';
  return cells(`<table>${firstRow}</table>`).tds.filter((td) => !/\bright\b/.test(td.cls) || td.style).reduce((a, td) => a + minW(td.style), 0);
}

describe('실제 OS 카드 표 — 칸 줄바꿈 규약 · 최소 폭 예산(1280 · 막대 보임 951px)', () => {
  it('vCenter별 수집 현황', () => {
    const html = renderToStaticMarkup(<VcenterCollectTable data={{ vcenters: [vc(), vc({ id: 'vc2', name: 'vcsa-very-long-fqdn-name-01.corp.subsidiary.example.com', cfgRead: 100, vms: 200 })] }} />);
    const [t] = tables(html);
    checkTable(t, 'vCenter');
    expect(VC_TABLE_MIN).toBeLessThanOrEqual(SEAT_1280);
    // 실측 906 = 글자 칸 최소 폭 합 554 + 수 칸 · 머리글 352. 여유 30px 를 남기는 글자 칸 상한 = 951 - 30 - 352
    expect(textMinSum(t), '글자 칸 최소 폭 합').toBeLessThanOrEqual(SEAT_1280 - 30 - 352);
    expect(html).toMatch(/읽은 100대 중 345/);
    expect(html).toMatch(/11,000 \(못 읽음 123\)/);
  });

  it('보고 그대로', () => {
    const rows = [sample(), sample({ familyName: null, distroName: 'Windows', prettyName: 'Windows Server 2022', architecture: 'Some Vendor Specific Architecture Name' }), sample({ familyName: 'Windows', distroName: 'Windows' })];
    const html = renderToStaticMarkup(<SampleTable samples={rows} all />);
    const [t] = tables(html);
    checkTable(t, '보고 그대로');
    expect(SAMPLE_TABLE_MIN).toBeLessThanOrEqual(SEAT_1280);
    // 실측 914 = 글자 칸 668 + 수 칸 · 머리글 246 → 상한 951 - 30 - 246
    expect(textMinSum(t)).toBeLessThanOrEqual(SEAT_1280 - 30 - 246);
    // 보고 값이 실제로 그려진다(반증 5: 계열 둘째 줄 · 비트 줄 · 빌드 줄을 지워도 시험이 몰랐다)
    expect(html).toMatch(/Debian GNU\/Linux<\/div><div class="muted"[^>]*>Linux<\/div>/);
    expect(html).toMatch(/Windows<\/div><div class="muted"[^>]*>—<\/div>/);   // 계열 미보고는 — 로 밝힌다
    expect(html).toMatch(/<div>X86<\/div><div>64bit<\/div>/);
    expect(html).toMatch(/빌드 B-777 \(2대\)/);
    expect(html).toMatch(/6\.1\.0-25-amd64 \(278대\)/);
    expect(html).toMatch(/Debian 12 \(278대\)/);
    expect(html).toMatch(/Some Vendor Specific Architecture Name/);
    expect(html).toMatch(/12,345/);
  });

  it('분류 결과 · 분류하지 못한 이름', () => {
    const html = renderToStaticMarkup(<ClassifyResult data={classifyData} />);
    const [cls, uncl] = tables(html);
    checkTable(cls, '분류 결과');
    checkTable(uncl, '분류하지 못한 이름');
    expect(CLASSIFY_TABLE_MIN).toBeLessThanOrEqual(SEAT_1280);
    expect(UNCLASSIFIED_TABLE_MIN).toBeLessThanOrEqual(SEAT_1280);
    // 실측 906 = 글자 칸 646 + 수 칸 · 머리글 260 → 상한 951 - 30 - 260
    expect(textMinSum(cls)).toBeLessThanOrEqual(SEAT_1280 - 30 - 260);
    // 기한: 날짜만 한 줄로 묶고(하이픈에서 쪼개지지 않게) 조각 통째 nowrap 은 없앴다(조각 하나가 칸 최소 폭을 190px 로 정했다)
    expect(html).toMatch(/Legacy 애드온\(유료\) <span style="white-space:nowrap">2039-05-31<\/span>/);
    expect(html).not.toMatch(/<span style="white-space:nowrap">[^<]*[가-힣A-Za-z][^<]*<\/span>/);
    expect(html).toMatch(/1,234 · 비교 못 함 99/);
  });

  it('원인 미상 분해 · 어플라이언스', () => {
    const html = renderToStaticMarkup(<OtherBreakdown data={breakdownData} />);
    const ts = tables(html);
    expect(ts.length).toBe(5);
    ts.forEach((t, i) => checkTable(t, `분해 ${i}`));
    const ap = renderToStaticMarkup(<ApplianceTable data={{ appliances: [{ name: 'VeryLongApplianceProductNameWithoutAnySpacesAtAll', vendor: 'VMware, Inc.', version: '8.0.3', count: 12345, os: [] }] }} />);
    checkTable(tables(ap)[0], '어플라이언스');
    expect(APPLIANCE_TABLE_MIN).toBeLessThanOrEqual(SEAT_1280);
  });
});

describe('칸 글자 함수', () => {
  it('distroFamilyLines — 같을 때만 한 줄 · 미보고는 — · 보고 글자 그대로', () => {
    expect(distroFamilyLines({ distroName: 'Windows', familyName: 'Windows' })).toEqual(['Windows']);
    expect(distroFamilyLines({ distroName: 'Debian GNU/Linux', familyName: 'Linux' })).toEqual(['Debian GNU/Linux', 'Linux']);
    expect(distroFamilyLines({ distroName: 'Windows', familyName: null })).toEqual(['Windows', '—']);
    expect(distroFamilyLines({ distroName: 'Windows', familyName: '' })).toEqual(['Windows', '—']);
    expect(distroFamilyLines({ distroName: '', familyName: 'Linux' })).toEqual(['—', 'Linux']);
    expect(distroFamilyLines({})).toEqual(['—', '—']);
    expect(distroFamilyLines(null)).toEqual(['—', '—']);
    expect(distroFamilyLines({ distroName: '  ', familyName: '  ' })).toEqual(['—', '—']);
    expect(distroFamilyLines({ distroName: 7, familyName: { x: 1 } })).toEqual(['—', '—']);
    expect(distroFamilyLines({ distroName: 'linux', familyName: 'Linux' })).toEqual(['linux', 'Linux']);
  });
  it('distroFamilySortKey — 첫 줄과 같은 값 · 첫 줄이 — 이면 빈 값(뒤로)', () => {
    for (const r of [{ distroName: 'A', familyName: 'B' }, { familyName: 'B' }, {}, { distroName: ' ' }, { distroName: 'Rocky Linux' }]) {
      expect(distroFamilySortKey(r) === '').toBe(distroFamilyLines(r)[0] === '—');
      if (distroFamilyLines(r)[0] !== '—') expect(distroFamilySortKey(r)).toBe(distroFamilyLines(r)[0]);
    }
  });
  it('archLines — archText 와 같은 값을 줄로 · 없으면 —', () => {
    for (const r of [{ architecture: 'X86', bitness: 64 }, { architecture: 'Aarch64' }, { bitness: 32 }, {}, null, { architecture: '', bitness: 0 }]) {
      expect(archLines(r).join(' · ')).toBe(archText(r));
    }
    expect(archLines({ architecture: 'X86', bitness: '64' })).toEqual(['X86', '64bit']);
    expect(archLines({})).toEqual(['—']);
  });
  it('dateRuns — 날짜만 따로 · 이으면 원문', () => {
    for (const s of ['표준 2029-05-31', 'ESM(Ubuntu Pro) 2034-05-31', '2031-10-14 까지', '지원 중(끝나는 날은 기준 표에 없음)', '', 'a2029-05-31b2030-01-01', '최신 9.9']) {
      expect(dateRuns(s).map((x) => x.t).join('')).toBe(s);
      for (const x of dateRuns(s)) expect(x.date).toBe(/^\d{4}-\d{2}-\d{2}$/.test(x.t));
    }
    expect(dateRuns(null)).toEqual([]);
    expect(dateRuns('Legacy 애드온(유료) 2039-05-31')).toEqual([{ t: 'Legacy 애드온(유료) ', date: false }, { t: '2039-05-31', date: true }]);
  });
  it('규약 상수 — 바꾸면 예산을 다시 잰다', () => {
    expect(WRAP_CELL).toEqual({ whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'anywhere' });
    expect(WRAP_HEAD).toEqual({ whiteSpace: 'normal', wordBreak: 'keep-all' });
    expect(Object.isFrozen(WRAP_CELL) && Object.isFrozen(WRAP_HEAD)).toBe(true);
  });
});
