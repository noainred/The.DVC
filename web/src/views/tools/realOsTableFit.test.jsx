// v3.63.1 — '실제 OS 확인' 점검 카드의 표가 1280 ~ 1440 폭에서 끝 열을 가로 스크롤 뒤로 숨겼다
// ('보고 그대로' 1440 에서 166px · 'vCenter별 수집 현황' 1440 + 스크롤 막대에서 28px · 분류 결과 1366 + 막대에서 넘침).
// 원인: 전역 css 가 td · th 를 nowrap 으로 두어 칸 글자 · 머리글 길이가 그대로 표 폭이 됐다.
// 규약(realOsProbeText.js): 글자 칸 WRAP_CELL(낱말 단위 · 긴 낱말만 아무 데서나) · 수가 든 글(판 · 커널 · 빌드 · '11,000 (못 읽음 123)') WRAP_NUM
//   (낱말 가운데서 끊지 않음 — 판 · 커널은 BreakText 가 구분 글자 뒤 · 8자마다 <wbr>) · 순수 수 칸만 한 줄 · 정렬 머리글은 <br /> 로 줄 자리를 정하고 nowrap ·
//   정렬 없는 머리글만 WRAP_HEAD · 칸 안 nowrap 은 날짜뿐.
// 레이아웃은 jsdom/SSR 이 재지 못해 Chromium(스크롤 막대 보임 — Playwright 기본은 막대를 숨긴다)으로 쟀다(측정 스크립트 scripts/ui-fit/realOsTables.cjs).
//   표 자리: 1280 · 사이드바 펼침 · 막대 보임 951px · 분해 칸은 격자 상수에서(DIM_TRACK_MIN − DIM_CELL_INSET = 318 — 1369 · 1548 접힘 · 1719 등에서 실제로 그 폭).
//   출처별 극단값(모든 수 다섯 자리 · 게스트 글자는 공백 · 구분 글자 없는 긴 글 · 넓은 글자 · 긴 커널 / vCenter API 판 · 분류 판은 현실의 가장 긴 모양)에
//   브라우저 최소 글자 13px 를 겹친 최소 내용 폭: vCenter 941 · 분류 927 · 보고 그대로 934 · 미분류 695 · 어플라이언스 622 · 분해 295(글자 13px 없이는 917 · 906 · 914 · 681 · 622 · 290).
//   표마다 '줄바꿈 칸 최소 폭 합 상한' = 자리 − 10 − (실측 최소 내용 폭 − 그때의 줄바꿈 칸 최소 폭 합) — 모든 행에서 본다. 칸을 더하거나 최소 폭을 키우면 다시 잰다.
// 이 시험은 카드 본문 전체를 데이터로 그려 구조(래퍼 · 그려진 최소 폭 · 스타일 · 클래스 허용 목록 · 머리글)와 '보고 값이 그려지는가' 를 고정한다
// (반증 2 · 3회차: 상수만 · 표 하나만 · 첫 행만 · 'nowrap' 글자만 보던 시험이 변이를 놓쳤다).
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProbeBody, VcenterCollectTable, SampleTable, ApplianceTable } from './RealOsProbe.jsx';
import { ClassifyResult, OtherBreakdown, DIM_TRACK_MIN, DIM_CELL_INSET } from './RealOsClassify.jsx';
import { ToolsNum, ManagedNum } from './realOsCells.jsx';
import {
  distroFamilyLines, distroFamilySortKey, archLines, archText, dateRuns, breakChunks, BREAK_MAX, BREAK_MAX_MONO, WRAP_CELL, WRAP_HEAD, WRAP_NUM,
  lifeBadges, lifeSortKey, dimValueText, missRateText, n, at, reasonText, versionSortKey, objRows, glyphUnits, toolsParts, toolsCell, managedParts, managedText, unparsedText,
} from './realOsProbeText.js';

const SEAT = 951;
const DIM_SEAT = DIM_TRACK_MIN - DIM_CELL_INSET;
const MARGIN = 10;
// 표별 '줄바꿈 칸 최소 폭 밖' 폭(실측 최소 내용 폭 − 그때의 줄바꿈 칸 최소 폭 합) — 머리글 · 순수 수 칸 · 극단값 마디가 차지한다
const VC_EXTREME13 = 941;   // vCenter 표 — Tools 두 칸 최소 폭 92(못 읽음 세 자리까지 한 줄 · 반증 6 · 7회차) · 이름 · 상태 92 뒤 실측
const OTHER = { vc: VC_EXTREME13 - 542, cls: 927 - 646, uncl: 695 - 406, smp: 934 - 658, app: 622 - 540, dim: 295 - 80 };

const st = (o = {}) => ({ supported: 0, notLatestMinor: 0, minorUnknown: 0, editionUnknown: 0, prerelease: 0, standardEnded: 0, ended: 0, extendedKernel: 0, unknown: 0, ...o });
const sample = (o = {}) => ({ familyName: 'Linux', distroName: 'Debian GNU/Linux', distroVersion: '12.7', prettyName: 'Debian GNU/Linux 12 (bookworm)', bitness: '64', architecture: 'X86',
  count: 12345, poweredOn: 11111, vcenters: 27, appliance: 3, managed: 4, buildNumber: [{ value: 'B-777', count: 2 }], buildNumberOmitted: 0,
  kernels: [{ value: '6.1.0-25-amd64', count: 278 }], kernelsOmitted: 0, configOs: [{ value: 'Debian 12', count: 278 }], configOsOmitted: 0, ...o });
const FULL = {
  demo: true,
  total: { vms: 5000, templates: 100, poweredOn: 4000, detailed: 2000, toolsKnown: 5000, tools112: 3000, vapp: 50, managed: 7, cfgRead: 5100, extraDropped: 11, unparsedVms: 12, partialVms: 13 },
  noDetail: { notRead: 15 },
  generatedAt: Date.UTC(2026, 11, 2, 3, 4),
  detailedAge: { d1: 1, d7: 2, older: 3, unknown: 4 },
  unparsed: ['raw-a', 'raw-b'], unparsedOmitted: 2,
  extraKeys: [{ key: 'fooKey', count: 3 }],
  samplesOmitted: 5,
  vcenters: [
    { id: 'vc1', name: 'vcenter-ap-northeast-01', version: '8.0.3.00300', vms: 12001, templates: 302, poweredOn: 11007, toolsRunning: 10011, toolsUnread: 13, tools112: 9013, detailed: 8017, vapp: 1019, managed: 23, cfgRead: 12303, restVms: 0, mock: true },
    { id: 'vc2', name: 'vcsa-very-long-fqdn-name-01.corp.subsidiary.example.com', version: '7.0.3', vms: 200, templates: 0, poweredOn: 150, toolsRunning: 140, tools112: 120, detailed: 199, vapp: 3, managed: 5, cfgRead: 100, restVms: 0 },
    { id: 'vc3', name: 'vc-no-inventory', version: null, vms: null, templates: null, poweredOn: null, toolsRunning: null, tools112: null, detailed: null, vapp: null, managed: null, cfgRead: 0, noInventory: true, vcStatus: 'error' },   // 못 읽은 칸은 — · 빈 열쇠(정렬 맨 뒤)
  ],
  samples: [sample(), sample({ familyName: null, distroName: 'Windows', prettyName: 'Windows Server 2022', architecture: 'Some Vendor Specific Architecture Name', distroVersion: '10.0', count: 6060 }),
    sample({ familyName: 'Windows', distroName: 'Windows', count: 5050 }), sample({ distroName: '', familyName: 'Linux', count: 4040 }),
    sample({ prettyName: 'Ubuntu 24.04 LTS', count: 3030, kernels: [{ value: '6.8.0-45-lowlatency', count: 12 }], buildNumber: [] })],
  appliances: [{ name: 'VeryLongApplianceProductNameWithoutAnySpacesAtAll', vendor: 'VMware, Inc.', version: '8.0.3.00300', count: 2468, os: [{ value: 'VMware Photon OS 4.0', count: 9 }], osMissing: 2 }],
  appliancesOmitted: 3,
  classify: {
    summary: { ...st({ supported: 4101, standardEnded: 165 }), appliance: 2, unclassified: 3737, vms: 8005, old: 0, ageUnknown: 0 },
    kinds: [{ kind: 'ubuntu', name: 'Ubuntu', count: 4266, versions: [
      { version: '24.04 LTS', count: 4101, poweredOn: 4093, appliance: 0, configDiff: 1234, configUnread: 99, status: st({ supported: 4101 }), end: '2029-05-31', extEnd: '2039-05-31',
        ext: [{ name: 'ESM(Ubuntu Pro)', end: '2034-05-31' }, { name: 'Legacy 애드온(유료)', end: '2039-05-31' }], grade: 'official', els: 7,
        notes: [{ status: 'supported', note: 'LTSS(유료) 가입 시 2027-12-31 까지', count: 40 }, { status: 'supported', note: '두 번째 설명', count: 61 }], notesOmitted: 2,
        points: [{ value: '24.04.1', count: 101 }], editions: [{ value: 'Server Edition Z', count: 7 }] },
      { version: '20.04 LTS', count: 165, poweredOn: 145, appliance: 0, configDiff: 0, configUnread: 0, status: st({ standardEnded: 165 }), end: '2025-05-31', ext: [{ name: 'ESM(Ubuntu Pro)', end: '2030-05-31' }],
        grade: 'indirect', notes: [], points: [], editions: [] },
      { version: null, count: 9, poweredOn: 8, appliance: 0, configDiff: null, configUnread: 0, status: st({ unknown: 9 }), grade: null, notes: [], points: [], editions: [] },
    ], versionsOmitted: 4 }, { kind: 'alma', name: 'AlmaLinux', count: 2, versions: [
      { version: '9.2', count: 2, poweredOn: 1, appliance: 2, configDiff: 2, configUnread: 0, status: st(), end: '2032-05-31', latest: 9, grade: 'official', notes: [], points: [], editions: [] },
    ] }],
    kindsOmitted: 6, unclassifiedOmitted: 7,
    unclassified: [{ name: 'Kylin Linux Advanced Server', version: '10.1.2', count: 3737, poweredOn: 3333, appliance: 0, reported: [{ value: 'Kylin Linux Advanced Server V10 (Lance)', count: 37 }], reportedOmitted: 0 }],
  },
  otherBreakdown: { population: { missing: 1205, reported: 1944 },
    vcenter: [{ value: 'vc1', missing: 122, reported: 139 }, { value: null, missing: 5, reported: 1 }], vcenterOmitted: 8, esxi: [{ value: '7.0.2', missing: 474, reported: 104 }], tools: [{ value: '12.3', missing: 436, reported: 345 }],
    hw: [{ value: 'vmx-13', missing: 260, reported: 389 }], configFamily: [{ value: 'linux', missing: 842, reported: 1338 }] },
};

const unescape = (x) => x.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
const attr = (a, k) => (a.match(new RegExp(`\\s${k}="([^"]*)"`)) || [])[1];
const styleMap = (s) => Object.fromEntries((s || '').split(';').filter(Boolean).map((kv) => { const i = kv.indexOf(':'); return [kv.slice(0, i), kv.slice(i + 1)]; }));
const strip = (h) => unescape(h.replace(/<wbr\/>/g, '').replace(/<[^>]+>/g, '')).replace(/\u00A0/g, ' ');
/** 그린 HTML 에서 표를 꺼낸다 — 바깥 래퍼 · 표 속성 · 행 · 머리글 · 본문 */
function tablesOf(html) {
  return [...html.matchAll(/(<div[^>]*>)?<table([^>]*)>([\s\S]*?)<\/table>/g)].map((m) => {
    const body = (m[3].match(/<tbody>([\s\S]*)<\/tbody>/) || [])[1] || '';
    const head = (m[3].match(/<thead>([\s\S]*)<\/thead>/) || [])[1] || '';
    const rows = [...body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map((c) => ({
      cls: attr(c[1], 'class') || '', style: attr(c[1], 'style') || '', sort: attr(c[1], 'data-sort'), inner: c[2], text: strip(c[2]) })));
    const ths = [...head.matchAll(/<th([^>]*)>([\s\S]*?)<\/th>/g)].map((h) => ({ attrs: h[1], style: attr(h[1], 'style') || '', cls: attr(h[1], 'class') || '', inner: h[2] }));
    return { wrap: m[1] || '', tableStyle: attr(m[2], 'style') || '', rows, ths, body, head: ths.map((t) => strip(t.inner.replace(/<span[^>]*>[\s\S]*?<\/span>/g, '')).trim()) };
  });
}
const minW = (st) => Number((styleMap(st)['min-width'] || '0').replace('px', '')) || 0;
const PURE_NUMBER = /^[\d,%<>—-]{0,7}$/;          // 순수 수 칸 — 다섯 자리 '12,345' · '>99%' 까지(소수 · 긴 수는 수 칸이 아니다)
const TD_KEYS = new Set(['white-space', 'word-break', 'overflow-wrap', 'min-width', 'font-size', 'font-family', 'color']);
const INNER_KEYS = new Set(['margin-left', 'margin-right', 'margin-bottom', 'display', 'font-size', 'white-space']);
const CLASSES = new Set(['badge', 'green', 'amber', 'red', 'gray', 'blue', 'purple', 'teal', 'muted', 'right', 'tabular']);
// 값 허용 목록 — 글자 크기 · 여백 · 글꼴 · 색을 키워 칸을 넓히는 변경을 막는다(반증 4회차 O3 · O4 · O5 · O9)
const VALUE_OK = { 'font-size': new Set(['12px', '11.5px', '11px']), 'font-family': new Set(['monospace']), color: new Set(['var(--amber)']), display: new Set(['inline-block']) };
const MARGIN_MAX = 6;
const HANGUL = /[가-힣]/;
const estWidth = (line) => [...line].reduce((a, c) => a + (HANGUL.test(c) ? 11.5 : 7), 0);   // 머리글 11px 글꼴의 대략 폭

/** 표 한 장의 규약 — 위반을 모두 모아 돌려준다(빈 배열이면 통과) · 모든 행의 줄바꿈 칸 최소 폭 합 중 최대값도 */
function audit(t, seat, numHeadMax = 70) {
  const bad = [];
  if (!/overflow-x:auto/.test(t.wrap)) bad.push('래퍼 없음(STable minWidth 짝)');
  const ts = styleMap(t.tableStyle);
  for (const k of Object.keys(ts)) if (!['min-width', 'margin-bottom'].includes(k)) bad.push(`표 스타일 ${k}`);
  const mw = minW(t.tableStyle);
  if (!(mw > 0 && mw <= seat)) bad.push(`표 최소 폭 ${mw}`);
  // 본문 안 모든 요소: 클래스 허용 목록 · 스타일 키 허용 목록 · nowrap 은 날짜뿐
  for (const m of t.body.matchAll(/<([a-z]+)((?:\s[^>]*)?)>([^<]*)/g)) {
    const [, tag, attrs, text] = m;
    for (const c of (attr(attrs, 'class') || '').split(/\s+/).filter(Boolean)) if (!CLASSES.has(c)) bad.push(`클래스 ${c}`);
    const sm = styleMap(attr(attrs, 'style'));
    for (const [k, v] of Object.entries(sm)) {
      if (VALUE_OK[k] && !VALUE_OK[k].has(v)) bad.push(`${tag} ${k}:${v}`);
      if (/^margin-/.test(k) && !(parseFloat(v) >= 0 && parseFloat(v) <= MARGIN_MAX)) bad.push(`${tag} ${k}:${v}`);
      if (tag === 'td') { if (!TD_KEYS.has(k)) bad.push(`칸 스타일 ${k}`); if (k === 'white-space' && v !== 'normal') bad.push(`칸 white-space:${v}`); }
      else {
        if (!INNER_KEYS.has(k)) bad.push(`칸 안 스타일 ${k}`);
        if (k === 'display' && v !== 'inline-block') bad.push(`칸 안 display:${v}`);
        if (k === 'white-space' && !(v === 'nowrap' && /^\d{4}-\d{2}-\d{2}$/.test(text))) bad.push(`칸 안 white-space:${v} '${text}'`);
      }
    }
  }
  let maxSum = 0;
  for (const row of t.rows) {
    let sum = 0;
    for (const td of row) {
      const right = /\bright\b/.test(td.cls), tab = /\btabular\b/.test(td.cls), sm = styleMap(td.style);
      sum += minW(td.style);
      const want = right || tab ? WRAP_NUM : WRAP_CELL;
      const ok = sm['white-space'] === want.whiteSpace && sm['word-break'] === want.wordBreak && sm['overflow-wrap'] === want.overflowWrap;
      // 정렬 열쇠 — 수 칸은 보이는 수와 같은 값(빈 칸은 빈 열쇠 → 정렬 맨 뒤), 판 칸은 versionSortKey(반증 4회차: 열쇠를 바꿔도 시험이 몰랐다)
      if (right && td.sort === undefined) bad.push(`수 칸 '${td.text}' 에 정렬 열쇠(data-sort) 없음 — 글자로 정렬된다`);
      if (right && td.sort !== undefined) {
        const nums = (td.text.match(/\d[\d,]*/g) || []).map((x) => Number(x.replace(/,/g, '')));
        const key = td.sort;
        if (td.text === '—') { if (!(key === '' || key === '—')) bad.push(`빈 수 칸 열쇠 '${key}'`); }
        else if (/%$/.test(td.text)) {
          const k = Number(key) * 100, p = nums[0];
          const fine = /^</.test(td.text) ? k > 0 && k < 1 : /^>/.test(td.text) ? k > 99 && k < 100 : Math.round(k) === p;
          if (!fine) bad.push(`비율 칸 '${td.text}' 열쇠 '${key}'`);
        } else {
          const want = nums[0];   // 첫 줄의 수가 그 칸의 값이다(둘째 줄은 설명 — 못 읽음 · 읽은 N대 중)
          if (Number(key) !== want) bad.push(`수 칸 '${td.text}' 열쇠 '${key}'(기대 ${want})`);
        }
      }
      const blankText = ['—', '못 읽음', '버전 모름'].includes(td.text);
      if (blankText && td.sort !== undefined && !(td.sort === '' || td.sort === '—')) bad.push(`빈 칸 '${td.text}' 열쇠 '${td.sort}' — 정렬 맨 뒤로 가지 않는다`);
      // '못 읽음' · '버전 모름' 은 정렬기의 빈 값 목록(sortableText EMPTY_TOKENS)에 없다 — 빈 열쇠를 꼭 달아야 맨 뒤로 간다(반증 6회차: 열쇠를 지워도 시험이 몰랐다)
      if (['못 읽음', '버전 모름'].includes(td.text) && !(td.sort === '' || td.sort === '—')) bad.push(`빈 칸 '${td.text}' 에 빈 열쇠 없음 — 글자로 정렬된다`);
      if (tab && !right && td.sort !== undefined && !blankText) {
        const want = versionSortKey(td.text);
        if (td.sort !== want) bad.push(`판 칸 '${td.text}' 열쇠 '${td.sort}'(기대 '${want}')`);
      }
      // 순수 수는 한 줄이면 된다 — 글자가 섞일 수 있는 칸(‘23’ 이 ‘읽은 100대 중 5’ 가 되기도 하는 칸)은 WRAP_NUM 이어도 좋다. 다른 스타일 키는 위 허용 목록이 막는다.
      if (right && PURE_NUMBER.test(td.text)) { if (td.style && !ok) bad.push(`순수 수 칸 스타일 '${td.text}' ${td.style}`); continue; }
      if (!ok) bad.push(`${right || tab ? '수가 든' : '글자'} 칸 '${td.text.slice(0, 30)}' ${td.style}`);
      // 수가 든 글은 BreakText 가 정한 자리에서만 끊는다 — 칸 안 글 조각(태그 사이)마다 숫자가 있으면 한 마디여야 한다(구분 글자 뒤 · 8자마다 <wbr>)
      const mono = sm['font-family'] === 'monospace';
      if (tab && !right) for (const node of td.inner.split(/<[^>]+>/)) { const x = unescape(node); if (/\d/.test(x) && breakChunks(x, mono ? BREAK_MAX_MONO : BREAK_MAX, mono).length > 1) bad.push(`수가 든 글 '${x}' 에 줄바꿈 자리(BreakText) 없음`); }
    }
    maxSum = Math.max(maxSum, sum);
  }
  for (const th of t.ths) {
    const lines = th.inner.replace(/<span[^>]*>[\s\S]*?<\/span>/g, '').split(/<br\/?>/).map((x) => strip(x).trim());
    if (/data-nosort/.test(th.attrs)) {
      if (lines.some((x) => /\s/.test(x)) && !(/white-space:normal/.test(th.style) && /word-break:keep-all/.test(th.style))) bad.push(`정렬 없는 머리글 '${lines.join('/')}' WRAP_HEAD 없음`);
    } else {
      if (/white-space:normal/.test(th.style)) bad.push(`정렬 머리글 '${lines.join('/')}' 줄바꿈 스타일(화살표가 혼자 떨어진다)`);
      if (/\bright\b/.test(th.cls)) for (const x of lines) if (!/^\S+( ·)?$/.test(x) || estWidth(x) > numHeadMax) bad.push(`수 칸 머리글 줄 '${x}'`);
      for (const x of lines) if (estWidth(x) > 70) bad.push(`정렬 머리글 줄 '${x}' 이 길다(nowrap 이라 칸 폭을 정한다)`);
    }
  }
  return { bad, maxSum };
}
const byHead = (ts, first) => ts.find((t) => t.head[0] === first);
/** 수가 든 글 열(판 · 커널 · 빌드 · 못 읽음 수 · 부분 읽기 · 설정값 다름)은 tabular 칸이어야 WRAP_NUM 규약이 걸린다 — 머리글로 열을 찾아 확인 */
function numColumnsTabular(t, heads) {
  const bad = [];
  for (const h of heads) {
    const i = t.head.indexOf(h);
    if (i < 0) { bad.push(`열 '${h}' 없음`); continue; }
    for (const row of t.rows) if (!/\btabular\b/.test(row[i].cls)) bad.push(`열 '${h}' 칸 '${row[i].text.slice(0, 20)}' 이 tabular 아님`);
  }
  return bad;
}

describe('실제 OS 카드 — 본문 전체를 그려서', () => {
  const html = renderToStaticMarkup(<ProbeBody data={FULL} allSamples onToggleAll={() => {}} />);
  const ts = tablesOf(html);
  const text = strip(html);

  it('표 10장 — 래퍼 · 스타일 · 클래스 · 머리글 규약 · 표별 최소 폭 예산', () => {
    expect(ts.length).toBe(10);
    const dims = ts.filter((t) => t.head[0] === '값');
    expect(dims.length).toBe(5);
    const plan = [[byHead(ts, 'vCenter'), SEAT, OTHER.vc], [byHead(ts, '종류'), SEAT, OTHER.cls], [ts.find((t) => t.head[0] === '보고된 이름' && t.head[1] === '버전 ·빌드'), SEAT, OTHER.uncl],
      [ts.find((t) => t.head[0] === '보고된 이름' && t.head[1] === '배포판 ·계열'), SEAT, OTHER.smp], [byHead(ts, '제품'), SEAT, OTHER.app], ...dims.map((d) => [d, DIM_SEAT, OTHER.dim, 26])];
    // 머리글 목록 · 정렬 없는 머리글을 그대로 고정 — 열을 더하면 예산을 다시 재야 한다(반증 5회차: 열 추가 · 정렬 끄기를 놓쳤다)
    const HEADS = [
      [plan[0][0], ['vCenter', '판', 'VM ·템플릿', '켜짐', 'Tools실행', 'Tools11.2+', '보고있음', '보고율', '제품정보', '시스템VM', '수집 상태'], []],
      [plan[1][0], ['종류', '버전', 'VM', '켜짐', '어플라이언스', '지원 상태(일반 VM)', '기한', '설정값과다름', '세부(상위)'], ['지원 상태(일반 VM)', '세부(상위)']],
      [plan[2][0], ['보고된 이름', '버전 ·빌드', '보고된 전체 이름(상위)', 'VM', '켜짐', '어플라이언스'], ['보고된 전체 이름(상위)']],
      [plan[3][0], ['보고된 이름', '배포판 ·계열', '버전', '아키텍처', 'VM', '켜짐', 'vCenter', 'vCenter 설정값(상위)', '커널 · 빌드(상위)'], ['vCenter 설정값(상위)', '커널 · 빌드(상위)']],
      [plan[4][0], ['제품', '제조사', '판', 'VM', 'Tools 보고 OS'], ['Tools 보고 OS']],
      ...dims.map((d) => [d, ['값', '없음', '있음', '없음비율'], []]),
    ];
    for (const [t, heads, nosort] of HEADS) {
      expect(t.head, heads.join('|')).toEqual(heads);
      expect(t.ths.filter((h) => /data-nosort/.test(h.attrs)).map((h) => strip(h.inner).trim()), heads[0]).toEqual(nosort);
    }
    expect(numColumnsTabular(plan[0][0], ['판', 'Tools실행', 'Tools11.2+', '시스템VM'])).toEqual([]);
    expect(numColumnsTabular(plan[1][0], ['버전', '설정값과다름'])).toEqual([]);
    expect(numColumnsTabular(plan[2][0], ['버전 ·빌드'])).toEqual([]);
    expect(numColumnsTabular(plan[3][0], ['버전', '커널 · 빌드(상위)'])).toEqual([]);
    expect(numColumnsTabular(plan[4][0], ['판'])).toEqual([]);
    for (const [t, seat, other, numHead] of plan) {
      expect(t, '표를 찾는다').toBeTruthy();
      const { bad, maxSum } = audit(t, seat, numHead);
      expect(bad, t.head.join('|')).toEqual([]);
      expect(maxSum, `${t.head.join('|')} 줄바꿈 칸 최소 폭 합(모든 행 중 최대)`).toBeLessThanOrEqual(seat - MARGIN - other);
    }
  });

  it('표 밖 — KPI · 사유 · 머리 문구 · 보고 시각 · 문서에 없는 키 · 기준 시각 · 분해 격자 상수', () => {
    for (const [label, value] of [['VM · 템플릿', '5,100'], ['Tools 보고 있음', '2,000'], ['Tools 11.2 이상', '3,000'], ['어플라이언스 제품 정보', '50']]) {
      expect(html, label).toMatch(new RegExp(`<div class="label">${label}</div><div class="value"[^>]*>${value}</div>`));
    }
    for (const s of [`${reasonText('notRead', FULL.collect, true)} 15`,
      'Tools 가 보고한 OS 종류 · 버전(보고 그대로) 5가지 · 상한으로 5가지 생략(파일에도 없음)', '하루 안 1 · 1~7일 2 · 7일 넘음 3 · 시각 미상 4', '문서에 없는 키: fooKey(3)', `기준 시각 ${at(FULL.generatedAt)}`, '켜짐 4,000', '판을 아는 VM 5,000', '시스템 VM 7',
      '상한 · 이름 형식으로 버린 모르는 키 11개(파일에도 없음)', '형식을 읽지 못한 보고 12건 · 일부만 읽은 보고 13건 — 원문 2가지는 내려받은 파일에 있고, 상한으로 2가지는 파일에도 없습니다.',
      '원인 미상 분해 원인 미상 1,205대 · 같은 조건에서 보고 있음 1,944대', '보고 있는 VM 8,005대 · 2종류 · 상한으로 6종류 생략', 'Ubuntu 4개', '1가지 · 상한으로 7가지 생략']) expect(text, s).toContain(s);
    for (const [label, value] of [['지원 종료', '0'], ['지원 중', '4,101'], ['판정 보류', '0'], ['분류하지 못함', '3,737']]) expect(html, label).toMatch(new RegExp(`<div class="label">${label}</div><div class="value"[^>]*>${value}</div>`));
    expect(text).toContain('기준 없음 0 · 마이너 모름 0 · 에디션 모름 0 · 시험판 0');
    expect(html).toContain(`minmax(min(100%, ${DIM_TRACK_MIN}px), 1fr)`);
    expect(html).toContain(`padding:8px ${(DIM_CELL_INSET - 2) / 2}px`);
    expect(html).toContain('border:1px solid');
  });

  it('vCenter별 수집 현황 — 값', () => {
    for (const s of ['vcenter-ap-northeast-01', '8.0.3.00300', '12,303', '11,007', '10,011못 읽음 13', '9,013못 읽음 13', '8,017', '65%', '1,019', '23', 'auto 폴백 — 접속 실패로 데모 데이터로 채움(실측 아님)',
      'vcsa-very-long-fqdn-name-01.corp.subsidiary.example.com', '7.0.3', '5읽은 100대 중', '데모 데이터(수집 상태 없음)', '>99%']) expect(text, s).toContain(s);
    expect(html).toContain('8.<wbr/>0.<wbr/>3.<wbr/>00300');
    expect(html).toContain('6.<wbr/>1.<wbr/>0-<wbr/>25-<wbr/>amd64 <wbr/>(278대)');   // 커널도 정한 자리에서만
    const t = byHead(ts, 'vCenter');
    expect(t.rows[0].map((c) => c.text)).toEqual(['vcenter-ap-northeast-01', '8.0.3.00300', '12,303', '11,007', '10,011못 읽음 13', '9,013못 읽음 13', '8,017', '65%', '1,019', '23', 'auto 폴백 — 접속 실패로 데모 데이터로 채움(실측 아님)']);
    expect(t.rows[1].map((c) => c.text)).toEqual(['vcsa-very-long-fqdn-name-01.corp.subsidiary.example.com', '7.0.3', '200', '150', '140', '120', '199', '>99%', '3', '5읽은 100대 중', '데모 데이터(수집 상태 없음)']);
    // 수와 설명은 줄을 나눠 정한 모양으로 — 설명 안에서는 줄을 바꾸지 않는다(반증 5회차: '110 (못 읽음' ⏎ '3)' · '읽은 140대 중' ⏎ '5')
    expect(t.rows[0][4].inner).toBe('10,011<div class="muted" style="font-size:11px">못 읽음 13</div>');
    expect(t.rows[1][9].inner).toBe('5<div class="muted" style="font-size:11px">읽은 100대 중</div>');
    // 이름은 구분 글자 뒤에서만 줄바꿈 자리(반증 5회차: FQDN 이 'exampl' ⏎ 'e.com' 으로 갈렸다)
    expect(t.rows[1][0].inner).toContain('vcsa-<wbr/>very-<wbr/>long-<wbr/>fqdn-<wbr/>name-<wbr/>01.<wbr/>corp.<wbr/>subsidiary.<wbr/>example.<wbr/>com');
  });

  it('보고 그대로 — 값 · 계열 줄 · 아키텍처 두 줄 · 정렬 열쇠', () => {
    const t = ts.find((x) => x.head[0] === '보고된 이름' && x.head[1] === '배포판 ·계열');
    expect(html).toMatch(/Debian GNU\/Linux<\/div><div class="muted"[^>]*>Linux<\/div>/);
    expect(html).toMatch(/Windows<\/div><div class="muted"[^>]*>—<\/div>/);   // 계열 미보고는 —
    expect(html).toMatch(/<div>X86<\/div><div>64bit<\/div>/);
    for (const s of ['Debian GNU/Linux 12 (bookworm)', '어플라이언스 3', '확장 관리 4', '12.7', '12,345', '11,111', '27', 'Debian 12 (278대)', '6.1.0-25-amd64 (278대)', '빌드 B-777 (2대)', 'Some Vendor Specific Architecture Name']) expect(text, s).toContain(s);
    const row0 = t.rows.find((r) => r[0].text.startsWith('Debian GNU/Linux 12'));
    expect(row0[1].sort).toBe('Debian GNU/Linux');
    expect(row0[3].sort).toBe('X86 · 64bit');
    expect(t.rows.find((r) => r[4].text === '4,040')[1].sort).toBe('');   // 배포판 미보고 — 빈 열쇠(정렬 맨 뒤)
    expect(html).toContain('6.<wbr/>8.<wbr/>0-<wbr/>45-<wbr/>lowlatency <wbr/>(12대)');   // 고정폭 칸은 12자 마디 — 커널 낱말을 가운데서 자르지 않는다(반증 4회차)
    expect(row0.slice(1).map((c) => c.text)).toEqual(['Debian GNU/LinuxLinux', '12.7', 'X8664bit', '12,345', '11,111', '27', 'Debian 12 (278대)', '6.1.0-25-amd64 (278대)빌드 B-777 (2대)']);
    expect(row0[0].text).toBe('Debian GNU/Linux 12 (bookworm)어플라이언스 3확장 관리 4');
  });

  it('분류 결과 · 분류하지 못한 이름 — 값 · 날짜 한 줄', () => {
    const v0 = FULL.classify.kinds[0].versions[0], v1 = FULL.classify.kinds[0].versions[1];
    for (const b of [...lifeBadges(v0.status), ...lifeBadges(v1.status)]) expect(text).toContain(`${b.text} ${n(b.count)}`);
    expect(html).toContain('표준 <span style="white-space:nowrap">2029-05-31</span>');
    expect(html).toContain('Legacy 애드온(유료) <span style="white-space:nowrap">2039-05-31</span>');
    expect(html).toContain('LTSS(유료) 가입 시 <span style="white-space:nowrap">2027-12-31</span> 까지');
    for (const s of ['24.04 LTS', '4,101', '4,093', '1,234 · 비교 못 함 99', '40대 — ', '두 번째 설명', '설명 2가지 더(상한)', '연장 지원 커널 7대', '에디션 Server Edition Z (7대)', '24.04.1 (101대)', '간접 확인',
      '— 전부 어플라이언스', 'Kylin Linux Advanced Server V10 (Lance) (37대)', '10.1.2', '3,737', '3,333']) expect(text, s).toContain(s);
    const cls = byHead(ts, '종류');
    expect(cls.rows.find((r) => r[1].text === '9.2')[4].text).toBe('2');   // 어플라이언스 수
    const r0 = cls.rows.find((r) => r[1].text === '24.04 LTS');
    expect(r0.slice(0, 5).map((c) => c.text)).toEqual(['Ubuntu', '24.04 LTS', '4,101', '4,093', '0']);
    expect(r0[5].text).toBe(lifeBadges(v0.status).map((b) => `${b.text} ${n(b.count)}`).join(''));
    expect(r0[7].text).toBe('1,234 · 비교 못 함 99');
    expect(r0[6].sort).toBe(lifeSortKey(v0));
    const r1 = cls.rows.find((r) => r[1].text === '20.04 LTS');
    expect(r1[6].sort).toBe(lifeSortKey(v1));
    expect(r1[6].inner).toContain('ESM(Ubuntu Pro) <span style="white-space:nowrap">2030-05-31</span>');
    expect(r1.slice(2, 5).map((c) => c.text)).toEqual(['165', '145', '0']);
    const uncl = ts.find((x) => x.head[0] === '보고된 이름' && x.head[1] === '버전 ·빌드');
    expect(uncl.rows[0].map((c) => c.text)).toEqual(['Kylin Linux Advanced Server', '10.1.2', 'Kylin Linux Advanced Server V10 (Lance) (37대)', '3,737', '3,333', '0']);
  });

  it('원인 미상 분해 · 어플라이언스 — 값', () => {
    const vcNames = new Map(FULL.vcenters.map((r) => [r.id, r.name]));
    for (const d of ['vcenter', 'esxi', 'tools', 'hw', 'configFamily']) {
      const e = FULL.otherBreakdown[d][0];
      const t = ts.filter((x) => x.head[0] === '값').find((x) => x.rows[0][0].text === dimValueText(d, e.value, vcNames));
      expect(t, d).toBeTruthy();
      expect(t.rows[0].map((c) => c.text)).toEqual([dimValueText(d, e.value, vcNames), n(e.missing), n(e.reported), missRateText(e)]);
    }
    // 분해 값도 이름처럼 구분 글자 뒤에서만 줄바꿈(NameText — 반증 6회차: 빼도 시험이 몰랐다)
    const vcDim = ts.filter((x) => x.head[0] === '값').find((x) => x.rows[0][0].text === 'vcenter-ap-northeast-01');
    expect(vcDim.rows[0][0].inner).toBe('vcenter-<wbr/>ap-<wbr/>northeast-<wbr/>01');
    expect(vcDim.rows.find((r) => r[0].text === '못 읽음')[0].sort).toBe('—');
    for (const s of ['VeryLongApplianceProductNameWithoutAnySpacesAtAll', 'VMware, Inc.', '2,468', 'VMware Photon OS 4.0 (9대) · 보고 없음 2대', '상한으로 3가지 생략']) expect(text, s).toContain(s);
    expect(byHead(ts, '제품').rows[0].map((c) => c.text)).toEqual(['VeryLongApplianceProductNameWithoutAnySpacesAtAll', 'VMware, Inc.', '8.0.3.00300', '2,468', 'VMware Photon OS 4.0 (9대) · 보고 없음 2대']);
  });
});

describe('실제 OS 카드 — 이상한 모양의 응답에도 그린다', () => {
  it('배열이 아닌 목록 · 객체가 아닌 행', () => {
    for (const bad of [
      { vcenters: 'x', samples: 'x', appliances: 'x', extraKeys: 'x', classify: 'x', otherBreakdown: { population: { missing: 3, reported: 1 }, vcenter: 'x' } },
      { vcenters: [null, 7, 'x'], samples: null, otherBreakdown: { population: { missing: 3 }, vcenter: [{ value: 'a', missing: 1, reported: 0 }] } },
      { vcenters: {}, total: null, noDetail: null },
    ]) expect(() => renderToStaticMarkup(<ProbeBody data={bad} allSamples={false} onToggleAll={() => {}} />)).not.toThrow();
  });
  it('배열이 아닌 표본은 0가지 · 목록 안 null 행은 거른다', () => {
    const h = renderToStaticMarkup(<ProbeBody data={{ ...FULL, samples: 'a'.repeat(78) }} allSamples={false} onToggleAll={() => {}} />);
    expect(strip(h)).toContain('보고 그대로) 0가지');
    expect(h).not.toContain('모두 보기');
    const withNulls = { ...FULL, samples: [null, sample(), 7], appliances: [null, FULL.appliances[0]], vcenters: [null, FULL.vcenters[0]],
      classify: { ...FULL.classify, kinds: [null, { ...FULL.classify.kinds[0], versions: [null, FULL.classify.kinds[0].versions[0]] }], unclassified: [null, FULL.classify.unclassified[0]] },
      otherBreakdown: { ...FULL.otherBreakdown, esxi: [null, FULL.otherBreakdown.esxi[0]] } };
    const h2 = renderToStaticMarkup(<ProbeBody data={withNulls} allSamples onToggleAll={() => {}} />);
    const t2 = tablesOf(h2);
    expect(t2.find((x) => x.head[0] === '보고된 이름' && x.head[1] === '배포판 ·계열').rows.length).toBe(1);
    expect(byHead(t2, 'vCenter').rows.length).toBe(1);
    expect(byHead(t2, '종류').rows.length).toBe(1);
    expect(objRows([null, 1, 'x', [], {}, { a: 1 }])).toEqual([{}, { a: 1 }]);
  });

  it('표 컴포넌트 단독 — 행 0', () => {
    for (const v of [null, undefined, 'x', 7, {}]) expect(tablesOf(renderToStaticMarkup(<VcenterCollectTable data={{ vcenters: v }} />))[0].rows.length).toBe(0);
    expect(tablesOf(renderToStaticMarkup(<SampleTable samples={null} all />))[0].rows.length).toBe(0);
    expect(renderToStaticMarkup(<ApplianceTable data={{ appliances: 'x' }} />)).toBe('');
    expect(renderToStaticMarkup(<OtherBreakdown data={{ vcenters: 'x', otherBreakdown: { population: { missing: 1 } } }} />)).toContain('원인 미상 분해');
    expect(renderToStaticMarkup(<ClassifyResult data={{ classify: 'x' }} />)).toBe('');
  });
  it('보고 그대로 — 50행에서 자르고 모두 보기면 다 그린다', () => {
    const many = Array.from({ length: 60 }, (_, i) => sample({ prettyName: `OS ${i}`, count: 100 - i }));
    expect(tablesOf(renderToStaticMarkup(<SampleTable samples={many} all={false} />))[0].rows.length).toBe(50);
    expect(tablesOf(renderToStaticMarkup(<SampleTable samples={many} all />))[0].rows.length).toBe(60);
    const body = renderToStaticMarkup(<ProbeBody data={{ ...FULL, samples: many }} allSamples={false} onToggleAll={() => {}} />);
    expect(body).toContain('위 50가지만 표시');
    expect(body).toContain('모두 보기');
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
  it('breakChunks — 구분 글자 뒤 · 8자마다 · 이으면 원문 · 현실의 마디는 끊지 않음', () => {
    expect(BREAK_MAX).toBe(8);
    expect(BREAK_MAX_MONO).toBe(12);
    for (const w of ['lowlatency', 'grsecurity', 'loongarch64', 'microsoft']) expect(breakChunks(`6.8.0-45-${w}`, BREAK_MAX_MONO, true)).toContain(w);
    // 폭 단위 — 넓은 글자 마디는 글자 수가 적어도 끊는다(숫자 8자 폭 안)
    expect(breakChunks('W'.repeat(10))).toEqual(['WWWWW', 'WWWWW']);
    expect(breakChunks('가'.repeat(10))).toEqual(['가가가가', '가가가가', '가가']);
    expect(breakChunks('가'.repeat(10), BREAK_MAX_MONO, true)).toEqual(['가가가가가가', '가가가가']);
    expect(breakChunks('ABCDEFGHIJ')).toEqual(['ABCDEF', 'GHIJ']);
    expect(breakChunks('8.0.3.00300')).toEqual(['8.', '0.', '3.', '00300']);
    expect(breakChunks('24.04 LTS')).toEqual(['24.', '04 ', 'LTS']);
    expect(breakChunks('5.14.0-427.13.1.el9_4.x86_64')).toEqual(['5.', '14.', '0-', '427.', '13.', '1.', 'el9_', '4.', 'x86_', '64']);
    expect(breakChunks('0x1A2B3C4D5E6F7A8B')).toEqual(['0x1A2B3', 'C4D5E6F', '7A8B']);   // 대문자는 1.25 폭
    for (const real of ['20261130', '24322831', '150600', '00300']) expect(breakChunks(real)).toEqual([real]);   // 8자 안 — 숫자 가운데서 끊지 않는다
    expect(breakChunks('')).toEqual([]);
    expect(breakChunks(null)).toEqual([]);
    expect(breakChunks(8)).toEqual([]);
    for (const s of ['15.6.20261130.1234', 'a..b', '.x', 'x.', '😀'.repeat(20), 'x'.repeat(30)]) {
      expect(breakChunks(s).join('')).toBe(s);
      for (const c of breakChunks(s)) expect([...c].reduce((a2, ch) => a2 + glyphUnits(ch), 0)).toBeLessThanOrEqual(BREAK_MAX);
    }
  });
  it('Tools · 시스템 VM 칸 — 글 판과 화면 판이 같은 판정 하나(toolsParts · managedParts)', () => {
    const toolsCases = [[null, 3], [undefined, 0], [0, 0], [110, 0], [110, 3], [12345, 99], [5, null], [5, -1], [5, '3']];
    for (const [v, u] of toolsCases) {
      const p = toolsParts(v, u);
      expect(toolsCell(v, u)).toBe(p.unread ? `${p.value} (못 읽음 ${p.unread})` : p.value);
      const h = renderToStaticMarkup(<ToolsNum v={v} unread={u} />);
      expect(strip(h)).toBe(p.unread ? `${p.value}못 읽음 ${p.unread}` : p.value);
    }
    expect(toolsParts(null, 3)).toEqual({ value: '—', unread: null });
    expect(toolsParts(110, 3)).toEqual({ value: '110', unread: '3' });
    const mCases = [[1, 0, 5], [1, null, 5], [2, 5, 5], [1, 1, 2], [0, 3, null], [7, 10, 9]];
    for (const [m, r, t] of mCases) {
      const p = managedParts(m, r, t);
      expect(managedText(m, r, t)).toBe(p.read ? `읽은 ${p.read}대 중 ${p.value}` : p.value);
      expect(strip(renderToStaticMarkup(<ManagedNum managed={m} cfgRead={r} total={t} />))).toBe(p.read ? `${p.value}읽은 ${p.read}대 중` : p.value);
    }
    expect(managedText(0, 0, 5)).toBe('—');
    expect(managedText(1, 1, 2)).toBe('읽은 1대 중 1');
  });
  it('unparsedText — 목록 · 상한 수에 맞는 말(목록이 비었는데 0가지라고 하지 않는다)', () => {
    expect(unparsedText(2, 2)).toBe('원문 2가지는 내려받은 파일에 있고, 상한으로 2가지는 파일에도 없습니다.');
    expect(unparsedText(0, 2)).toBe('원문은 상한으로 2가지가 빠져 파일에도 없습니다.');
    expect(unparsedText(3, 0)).toBe('원문은 내려받은 파일에 있습니다.');
    expect(unparsedText(0, 0)).toBe('원문은 받지 못했습니다.');
    expect(unparsedText(NaN, undefined)).toBe('원문은 받지 못했습니다.');
    const h = strip(renderToStaticMarkup(<ProbeBody data={{ ...FULL, unparsed: 'xyz', unparsedOmitted: 2 }} allSamples onToggleAll={() => {}} />));
    expect(h).toContain('원문은 상한으로 2가지가 빠져 파일에도 없습니다.');
    expect(h).not.toContain('원문 0가지');
  });
  it('규약 상수 — 바꾸면 예산을 다시 잰다', () => {
    expect(WRAP_CELL).toEqual({ whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'anywhere' });
    expect(WRAP_NUM).toEqual({ whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'break-word' });
    expect(WRAP_HEAD).toEqual({ whiteSpace: 'normal', wordBreak: 'keep-all' });
    expect(Object.isFrozen(WRAP_CELL) && Object.isFrozen(WRAP_NUM) && Object.isFrozen(WRAP_HEAD)).toBe(true);
    expect(DIM_SEAT).toBe(318);
  });
});
