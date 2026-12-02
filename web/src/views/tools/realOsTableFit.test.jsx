// v3.63.1 — '실제 OS 확인' 점검 카드의 표가 1280 ~ 1440 폭에서 끝 열을 가로 스크롤 뒤로 숨겼다
// ('보고 그대로' 1440 에서 166px · 'vCenter별 수집 현황' 1440 + 스크롤 막대에서 28px · 분류 결과 1366 + 막대에서 넘침).
// 원인: 전역 css 가 td · th 를 nowrap 으로 두어 칸 글자 · 머리글 길이가 그대로 표 폭이 됐다.
// 규약(realOsProbeText.js): 글자 칸 WRAP_CELL(낱말 단위 · 긴 낱말만 아무 데서나) · 판과 수가 섞인 글 WRAP_NUM(낱말 가운데서 끊지 않음 — 판은 점 뒤 <wbr>) ·
//   순수 수 칸만 한 줄 · 정렬 머리글은 <br /> 로 줄 자리를 정하고 nowrap(화살표가 혼자 떨어지지 않게) · 정렬 없는 머리글만 WRAP_HEAD · 칸 안 nowrap 은 날짜뿐.
// 레이아웃은 jsdom/SSR 이 재지 못해 Chromium(스크롤 막대 보임 — Playwright 기본은 막대를 숨긴다)으로 쟀다.
//   1280 · 사이드바 펼침 · 막대 보임에서 표 자리 951px(분해 칸은 1440 펼침 342px 가 가장 좁다). 극단값(모든 수 다섯 자리 · 공백 없는 긴 글 · 긴 판)의 최소 내용 폭:
//   vCenter 926 · 분류 906 · 보고 그대로 917 · 미분류 662 · 어플라이언스 622 · 분해 310.
//   각 표의 '줄바꿈 칸 최소 폭 합 상한' = 자리 − 여유 15 − (실측 최소 내용 폭 − 그때의 줄바꿈 칸 최소 폭 합). 칸을 더하거나 최소 폭을 키우면 Chromium 으로 다시 잰다.
// 여기서는 그 구조와 '보고 값이 화면에 그려지는가' 를 실제로 그려서 고정한다(반증 2회차: 상수만 보던 시험이 변이 34/41 을 놓쳤다).
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { VcenterCollectTable, SampleTable, ApplianceTable } from './RealOsProbe.jsx';
import { ClassifyResult, OtherBreakdown } from './RealOsClassify.jsx';
import { distroFamilyLines, distroFamilySortKey, archLines, archText, dateRuns, versionChunks, WRAP_CELL, WRAP_HEAD, WRAP_NUM } from './realOsProbeText.js';

const SEAT = 951;        // 1280 · 사이드바 펼침 · 스크롤 막대 15px 의 표 자리(Chromium 실측)
const DIM_SEAT = 342;    // 원인 미상 분해 칸 하나의 자리 — 가장 좁은 경우(1440 펼침)
const MARGIN = 15;

const vc = (o = {}) => ({ id: 'vc1', name: 'vcenter-ap-northeast-01', version: '8.0.3.00300', vms: 12345, templates: 300, poweredOn: 12000, toolsRunning: 11000, toolsUnread: 123,
  tools112: 10000, detailed: 9000, vapp: 1234, managed: 345, cfgRead: 12000, restVms: 0, ...o });
const sample = (o = {}) => ({ familyName: 'Linux', distroName: 'Debian GNU/Linux', distroVersion: '12.7', prettyName: 'Debian GNU/Linux 12 (bookworm)', bitness: '64', architecture: 'X86',
  count: 12345, poweredOn: 12000, vcenters: 27, appliance: 3, managed: 4, buildNumber: [{ value: 'B-777', count: 2 }], buildNumberOmitted: 0,
  kernels: [{ value: '6.1.0-25-amd64', count: 278 }], kernelsOmitted: 0, configOs: [{ value: 'Debian 12', count: 278 }], configOsOmitted: 0, ...o });
const status = (o = {}) => ({ supported: 0, notLatestMinor: 0, minorUnknown: 0, editionUnknown: 0, prerelease: 0, standardEnded: 0, ended: 0, extendedKernel: 0, unknown: 0, ...o });
const classifyData = {
  classify: {
    summary: { ...status({ supported: 101, standardEnded: 165 }), appliance: 2, unclassified: 37, vms: 305, old: 0, ageUnknown: 0 },
    kinds: [{ kind: 'ubuntu', name: 'Ubuntu', count: 266, versions: [
      { version: '24.04 LTS', count: 101, poweredOn: 93, appliance: 0, configDiff: 1234, configUnread: 99, status: status({ supported: 101 }), end: '2029-05-31', extEnd: '2039-05-31',
        ext: [{ name: 'ESM(Ubuntu Pro)', end: '2034-05-31' }, { name: 'Legacy 애드온(유료)', end: '2039-05-31' }], grade: 'official',
        notes: [{ status: 'supported', note: 'LTSS(유료) 가입 시 2027-12-31 까지', count: 40 }, { status: 'supported', note: '두 번째 설명', count: 61 }],
        points: [{ value: '24.04.1', count: 101 }], editions: [{ value: 'Server Edition Z', count: 7 }] },
      { version: '20.04 LTS', count: 165, poweredOn: 145, appliance: 0, configDiff: 0, configUnread: 0, status: status({ standardEnded: 165 }), end: '2025-05-31', ext: [{ name: 'ESM(Ubuntu Pro)', end: '2030-05-31' }],
        grade: 'indirect', notes: [], points: [], editions: [] },
    ] }, { kind: 'alma', name: 'AlmaLinux', count: 2, versions: [
      { version: '9.2', count: 2, poweredOn: 1, appliance: 2, configDiff: 2, configUnread: 0, status: status(), end: '2032-05-31', latest: 9, grade: 'official', notes: [], points: [], editions: [] },
    ] }],
    unclassified: [{ name: 'Kylin Linux Advanced Server', version: '10.1.2', count: 37, poweredOn: 33, appliance: 0, reported: [{ value: 'Kylin Linux Advanced Server V10 (Lance)', count: 37 }], reportedOmitted: 0 }],
  },
};
const breakdownData = {
  vcenters: [vc()],
  otherBreakdown: { population: { missing: 1205, reported: 1944 },
    vcenter: [{ value: 'vc1', missing: 122, reported: 139 }], esxi: [{ value: '7.0.2', missing: 474, reported: 104 }], tools: [{ value: '12.3', missing: 436, reported: 345 }],
    hw: [{ value: 'vmx-13', missing: 260, reported: 389 }], configFamily: [{ value: 'linux', missing: 842, reported: 1338 }] },
};
const appData = { appliances: [{ name: 'VeryLongApplianceProductNameWithoutAnySpacesAtAll', vendor: 'VMware, Inc.', version: '8.0.3.00300', count: 12345, os: [{ value: 'VMware Photon OS 4.0', count: 9 }], osMissing: 2 }], appliancesOmitted: 3 };

const unescape = (x) => x.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
const attr = (a, k) => (a.match(new RegExp(`${k}="([^"]*)"`)) || [])[1] || '';
/** 그린 HTML 에서 표를 꺼낸다 — 바깥 래퍼 · 표 속성 · 칸 · 머리글 */
function tablesOf(html) {
  return [...html.matchAll(/(<div[^>]*>)?<table([^>]*)>([\s\S]*?)<\/table>/g)].map((m) => {
    const body = (m[3].match(/<tbody>([\s\S]*)<\/tbody>/) || [])[1] || '';
    const head = (m[3].match(/<thead>([\s\S]*)<\/thead>/) || [])[1] || '';
    const rows = [...body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map((c) => ({ cls: attr(c[1], 'class'), style: attr(c[1], 'style'), inner: c[2], text: unescape(c[2].replace(/<[^>]+>/g, '')) })));
    const ths = [...head.matchAll(/<th([^>]*)>([\s\S]*?)<\/th>/g)].map((h) => ({ attrs: h[1], style: attr(h[1], 'style'), cls: attr(h[1], 'class'), inner: h[2] }));
    return { wrap: m[1] || '', tableStyle: attr(m[2], 'style'), rows, ths, body };
  });
}
const has = (st, rule) => st.split(';').includes(rule);
const isCell = (st) => has(st, 'white-space:normal') && has(st, 'word-break:keep-all') && has(st, 'overflow-wrap:anywhere');
const isNum = (st) => has(st, 'white-space:normal') && has(st, 'word-break:keep-all') && has(st, 'overflow-wrap:break-word');
const minW = (st) => Number((st.match(/min-width:(\d+)px/) || [])[1] || 0);
const PURE_NUMBER = /^[\d,.%<>—\s-]*$/;   // pct 는 '>99%' · '<1%' 를 낸다

/** 표 한 장의 규약을 검사하고 첫 행의 줄바꿈 칸 최소 폭 합을 돌려준다 */
function checkTable(t, label, seat) {
  expect(t.wrap, `${label} 가로 스크롤 래퍼(STable minWidth 짝)`).toMatch(/overflow-x:auto/);
  const mw = minW(t.tableStyle);
  expect(mw > 0 && mw <= seat, `${label} 표 최소 폭 ${mw} — 0 이면 래퍼가 없어 400 폭에서 페이지가 넘친다 · ${seat} 이하`).toBe(true);
  expect(t.rows.length, `${label} 행`).toBeGreaterThan(0);
  for (const row of t.rows) {
    for (const td of row) {
      const right = /\bright\b/.test(td.cls), tab = /\btabular\b/.test(td.cls);
      if (right && PURE_NUMBER.test(td.text)) continue;                       // 순수 수 — 한 줄
      if (right || tab) {                                                      // 판 · 수가 섞인 글 — 낱말 가운데서 끊지 않는다
        expect(isNum(td.style), `${label} 판 · 수 칸 '${td.text}' ${td.style}`).toBe(true);
        if (tab && !right && /\d\.\d/.test(td.text)) expect(td.inner, `${label} 판 '${td.text}' 은 점 뒤 <wbr>`).toMatch(/<wbr\/>/);
      } else {
        expect(isCell(td.style), `${label} 글자 칸 '${td.text.slice(0, 40)}' ${td.style}`).toBe(true);
      }
    }
  }
  // 칸 안 nowrap 은 날짜뿐(배지 · 굵은 글 · 이름에 nowrap 을 걸면 그 글이 칸 최소 폭이 된다)
  for (const m of t.body.matchAll(/<[a-z]+[^>]*style="[^"]*white-space:nowrap[^"]*"[^>]*>([^<]*)</g)) {
    expect(/^\d{4}-\d{2}-\d{2}$/.test(m[1]), `${label} 칸 안 nowrap '${m[1]}' — 날짜만`).toBe(true);
  }
  for (const th of t.ths) {
    const lines = th.inner.replace(/<span[^>]*>[\s\S]*?<\/span>/g, '').split(/<br\/?>/).map((x) => x.replace(/<[^>]+>/g, '').trim());
    if (/data-nosort/.test(th.attrs)) {
      if (lines.some((x) => /\s/.test(x))) expect(has(th.style, 'white-space:normal') && has(th.style, 'word-break:keep-all'), `${label} 정렬 없는 머리글 '${lines.join('/')}'`).toBe(true);
    } else {
      expect(has(th.style, 'white-space:normal'), `${label} 정렬 머리글 '${lines.join('/')}' 에 줄바꿈 스타일(화살표가 혼자 떨어진다)`).toBe(false);
      // 수 칸 머리글은 줄마다 한 낱말(끝의 '·' 는 허용) — 두 낱말 한 줄('보고 있음')은 nowrap 머리글이 수 칸 폭을 정한다
      if (/\bright\b/.test(th.cls)) for (const x of lines) expect(/^\S+( ·)?$/.test(x), `${label} 수 칸 머리글 줄 '${x}' — <br /> 로 나눌 것`).toBe(true);
    }
  }
  return t.rows[0].filter((td) => td.style).reduce((a, td) => a + minW(td.style), 0);
}

describe('실제 OS 카드 표 — 래퍼 · 칸 규약 · 최소 폭 예산 · 보고 값', () => {
  it('vCenter별 수집 현황', () => {
    const data = { demo: true, vcenters: [vc({ mock: true }), vc({ id: 'vc2', name: 'vcsa-very-long-fqdn-name-01.corp.subsidiary.example.com', version: '7.0.3', cfgRead: 100, vms: 200, templates: 0, detailed: 199, managed: 5 })] };
    const html = renderToStaticMarkup(<VcenterCollectTable data={data} />);
    const [t] = tablesOf(html);
    // 실측 극단값 926 = 줄바꿈 칸 최소 폭 합 534 + 392
    expect(checkTable(t, 'vCenter', SEAT)).toBeLessThanOrEqual(SEAT - MARGIN - 392);
    expect(t.rows.length).toBe(2);
    for (const s of ['vcenter-ap-northeast-01', '8.<wbr/>0.<wbr/>3.<wbr/>00300', '12,645', '12,000', '11,000 (못 읽음 123)', '10,000 (못 읽음 123)', '9,000', '71%', '1,234', '345',
      'auto 폴백 — 접속 실패로 데모 데이터로 채움(실측 아님)', '읽은 100대 중 5', '데모 데이터(수집 상태 없음)', '&gt;99%', '7.<wbr/>0.<wbr/>3']) expect(html, s).toContain(s);
  });

  it('vCenter별 수집 현황 — vcenters 가 배열이 아니어도 그린다(행 0)', () => {
    for (const v of [null, undefined, 'x', 7, {}]) expect(tablesOf(renderToStaticMarkup(<VcenterCollectTable data={{ vcenters: v }} />))[0].rows.length).toBe(0);
  });

  it('보고 그대로', () => {
    const rows = [sample(), sample({ familyName: null, distroName: 'Windows', prettyName: 'Windows Server 2022', architecture: 'Some Vendor Specific Architecture Name', distroVersion: '10.0' }), sample({ familyName: 'Windows', distroName: 'Windows' })];
    const html = renderToStaticMarkup(<SampleTable samples={rows} all />);
    const [t] = tablesOf(html);
    // 실측 극단값 917 = 658 + 259
    expect(checkTable(t, '보고 그대로', SEAT)).toBeLessThanOrEqual(SEAT - MARGIN - 259);
    expect(html).toMatch(/Debian GNU\/Linux<\/div><div class="muted"[^>]*>Linux<\/div>/);   // 계열 둘째 줄
    expect(html).toMatch(/Windows<\/div><div class="muted"[^>]*>—<\/div>/);                // 계열 미보고는 —
    expect(html).toMatch(/<div>X86<\/div><div>64bit<\/div>/);
    for (const s of ['Debian GNU/Linux 12 (bookworm)', '어플라이언스 3', '확장 관리 4', '12.<wbr/>7', '12,345', '12,000', '>27<', 'Debian 12 (278대)', '6.1.0-25-amd64 (278대)', '빌드 B-777 (2대)', 'Some Vendor Specific Architecture Name']) expect(html, s).toContain(s);
  });

  it('보고 그대로 — 50행에서 자르고 모두 보기면 다 그린다', () => {
    const many = Array.from({ length: 60 }, (_, i) => sample({ prettyName: `OS ${i}`, count: 100 - i }));
    expect(tablesOf(renderToStaticMarkup(<SampleTable samples={many} all={false} />))[0].rows.length).toBe(50);
    expect(tablesOf(renderToStaticMarkup(<SampleTable samples={many} all />))[0].rows.length).toBe(60);
    expect(tablesOf(renderToStaticMarkup(<SampleTable samples={null} all />))[0].rows.length).toBe(0);
  });

  it('분류 결과 · 분류하지 못한 이름', () => {
    const html = renderToStaticMarkup(<ClassifyResult data={classifyData} />);
    const [cls, uncl] = tablesOf(html);
    // 실측 극단값 906 = 646 + 260 · 미분류 662 = 406 + 256
    expect(checkTable(cls, '분류 결과', SEAT)).toBeLessThanOrEqual(SEAT - MARGIN - 260);
    expect(checkTable(uncl, '분류하지 못한 이름', SEAT)).toBeLessThanOrEqual(SEAT - MARGIN - 256);
    // 기한 · 설명 줄: 날짜만 한 줄로 묶는다(하이픈에서 '2027-12-' ⏎ '31' 로 갈리지 않게)
    expect(html).toContain('Legacy 애드온(유료) <span style="white-space:nowrap">2039-05-31</span>');
    expect(html).toContain('LTSS(유료) 가입 시 <span style="white-space:nowrap">2027-12-31</span> 까지');
    for (const s of ['24.<wbr/>04 LTS', '1,234 · 비교 못 함 99', '40대 — ', '두 번째 설명', '에디션 Server Edition Z (7대)', '24.04.1 (101대)', '간접 확인',
      'Kylin Linux Advanced Server V10 (Lance) (37대)', '10.<wbr/>1.<wbr/>2', '— 전부 어플라이언스']) expect(html, s).toContain(s);
  });

  it('원인 미상 분해 · 어플라이언스', () => {
    const ts = tablesOf(renderToStaticMarkup(<OtherBreakdown data={breakdownData} />));
    expect(ts.length).toBe(5);
    // 실측 극단값 310 = 100 + 210
    ts.forEach((t, i) => expect(checkTable(t, `분해 ${i}`, DIM_SEAT)).toBeLessThanOrEqual(DIM_SEAT - MARGIN - 210));
    const ap = renderToStaticMarkup(<ApplianceTable data={appData} />);
    // 실측 극단값 622 = 540 + 82
    expect(checkTable(tablesOf(ap)[0], '어플라이언스', SEAT)).toBeLessThanOrEqual(SEAT - MARGIN - 82);
    for (const s of ['VeryLongApplianceProductNameWithoutAnySpacesAtAll', 'VMware, Inc.', '8.<wbr/>0.<wbr/>3.<wbr/>00300', 'VMware Photon OS 4.0 (9대) · 보고 없음 2대', '상한으로 3가지 생략']) expect(ap, s).toContain(s);
    expect(renderToStaticMarkup(<ApplianceTable data={{ appliances: 'x' }} />)).toBe('');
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
    for (const r of [{ architecture: 'X86', bitness: 64 }, { architecture: 'Aarch64' }, { bitness: 32 }, {}, null, { architecture: '', bitness: 0 }]) expect(archLines(r).join(' · ')).toBe(archText(r));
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
  it('versionChunks — 점 뒤에서만 마디 · 이으면 원문', () => {
    expect(versionChunks('8.0.3.00300')).toEqual(['8.', '0.', '3.', '00300']);
    expect(versionChunks('24.04 LTS')).toEqual(['24.', '04 LTS']);
    expect(versionChunks('10')).toEqual(['10']);
    expect(versionChunks('1.')).toEqual(['1.']);
    expect(versionChunks('')).toEqual([]);
    expect(versionChunks(null)).toEqual([]);
    expect(versionChunks(8)).toEqual([]);
    for (const s of ['15.6.20261130.1234', 'a..b', '.x', 'x.']) expect(versionChunks(s).join('')).toBe(s);
  });
  it('규약 상수 — 바꾸면 예산을 다시 잰다', () => {
    expect(WRAP_CELL).toEqual({ whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'anywhere' });
    expect(WRAP_NUM).toEqual({ whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'break-word' });
    expect(WRAP_HEAD).toEqual({ whiteSpace: 'normal', wordBreak: 'keep-all' });
    expect(Object.isFrozen(WRAP_CELL) && Object.isFrozen(WRAP_NUM) && Object.isFrozen(WRAP_HEAD)).toBe(true);
  });
});
