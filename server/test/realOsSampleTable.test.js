// v3.63.1 — '실제 OS 확인' 의 'Tools 가 보고한 OS 종류 · 버전(보고 그대로)' 표가 1440 폭(표 자리 1126px)에서
// 마지막 열(커널 · 빌드)을 가로 스크롤 뒤로 숨겼다(표 최소 폭 1140 · 칸 최소 폭 합으로 실제 표 1277px).
// 고친 방식: 계열을 배포판 칸 둘째 줄로 합치고(값은 그대로 보임) 넓은 칸의 최소 폭을 줄였으며 글자 칸은 overflowWrap anywhere
// (긴 낱말이 칸을 넓히지 못함) — Chromium 실측으로 1280 이상(사이드바 펼침 · 표 자리 966px)에서 표 ≤ 자리.
// 레이아웃 자체는 jsdom 이 재지 못해 Chromium 으로 확인하고, 여기서는 숫자 예산과 '보고 값이 사라지지 않았는가' 를 고정한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripComments } from './_stripComments.js';
import { distroFamilyLines, distroFamilySortKey, archLines, archText } from '../../web/src/views/tools/realOsProbeText.js';

const jsx = stripComments(fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8'));
// '보고 그대로' 표 구간만 — 머리글부터 다음 표(어플라이언스) 앞까지
const start = jsx.indexOf('<th>보고된 이름</th>');
const end = jsx.indexOf('어플라이언스 제품 정보(OVF 배포)');
const section = jsx.slice(jsx.lastIndexOf('<STable', start), end);

test('보고 그대로 표 — 표 최소 폭과 칸 최소 폭이 1280 표 자리(966px) 예산 안', () => {
  assert.ok(start > 0 && end > start, '표 구간을 찾는다');
  const tableMin = Number((section.match(/<STable[^>]*minWidth=\{(\d+)\}/) || [])[1]);
  assert.ok(Number.isFinite(tableMin), '표 최소 폭이 있다(래퍼 짝 — STable 규약)');
  assert.ok(tableMin <= 966, `표 최소 폭 ${tableMin} — 1280 표 자리 966px 에 들어가야 한다`);
  // 칸 최소 폭 합 + 고정 칸(아키텍처 86 · VM 59 · 켜짐 62 · vCenter 85 = 실측 292px)이 예산 안
  const cellMins = [...section.matchAll(/<td[^>]*minWidth: (\d+)/g)].map((m) => Number(m[1]));
  assert.equal(cellMins.length, 5, '최소 폭이 있는 글자 칸 5개(이름 · 배포판 · 버전 · 설정값 · 커널)');
  const sum = cellMins.reduce((a, b) => a + b, 0);
  assert.ok(sum + 292 <= 966, `칸 최소 폭 합 ${sum} + 고정 칸 292 > 966`);
  // 최소 폭이 있는 글자 칸은 모두 overflowWrap anywhere — 없으면 긴 낱말(공백 없는 이름 · 버전 · 커널)이 칸을 넓혀 예산이 무의미해진다
  // (Chromium 극단값 실측: 버전 '15.6.20261130.1234' 하나가 칸을 165px 로 넓혀 1280 · 1366 에서 다시 스크롤이 생겼다)
  const wrapCells = [...section.matchAll(/<td[^>]*style=\{\{([^}]*minWidth: \d+[^}]*)\}\}/g)].map((m) => m[1]);
  assert.equal(wrapCells.length, 5);
  for (const st of wrapCells) assert.match(st, /overflowWrap: 'anywhere'/, st);
  // 아키텍처 칸은 두 줄(아키텍처 · 비트) — 전역 td 는 nowrap 이라 'X86 · 64bit' 한 줄이면 머리글보다 넓어 예산을 넘는다
  assert.match(section, /<td className="muted" data-sort=\{archText\(r\)\}>\{archLines\(r\)\.map\(/);
  // 열은 9개 — 다시 늘리면 예산을 새로 재야 한다
  const ths = (section.split('</tr></thead>')[0].match(/<th[ >]/g) || []).length;
  assert.equal(ths, 9);
});

test('보고 그대로 표 — 계열 · 배포판 · 아키텍처 · 커널 값이 화면에서 빠지지 않는다', () => {
  assert.match(section, /distroFamilyLines\(r\)/);
  assert.match(section, /data-sort=\{distroFamilySortKey\(r\)\}/);
  assert.match(section, /<th>아키텍처<\/th>/);
  assert.match(section, /archText\(r\)/);
  assert.match(section, /topText\(r\.kernels/);
  assert.match(section, /topText\(r\.configOs/);
});

test('distroFamilyLines — 계열은 배포판과 다를 때만 둘째 줄 · 보고 글자를 바꾸지 않음', () => {
  assert.deepEqual(distroFamilyLines({ distroName: 'Windows', familyName: 'Windows' }), ['Windows']);
  assert.deepEqual(distroFamilyLines({ distroName: 'Debian GNU/Linux', familyName: 'Linux' }), ['Debian GNU/Linux', 'Linux']);
  assert.deepEqual(distroFamilyLines({ distroName: '', familyName: 'Linux' }), ['—', 'Linux'], '배포판 미보고는 — 로 그대로');
  assert.deepEqual(distroFamilyLines({ familyName: 'Other' }), ['—', 'Other']);
  assert.deepEqual(distroFamilyLines({ distroName: 'SLES' }), ['SLES']);
  assert.deepEqual(distroFamilyLines({}), ['—']);
  assert.deepEqual(distroFamilyLines(null), ['—']);
  assert.deepEqual(distroFamilyLines({ distroName: '  ', familyName: '  ' }), ['—'], '공백만은 값 없음');
  assert.deepEqual(distroFamilyLines({ distroName: 7, familyName: { x: 1 } }), ['—'], '문자열이 아닌 값은 싣지 않는다');
  assert.deepEqual(distroFamilyLines({ distroName: 'linux', familyName: 'Linux' }), ['linux', 'Linux'], '대소문자만 달라도 보고 그대로 둘 다');
});

test('distroFamilySortKey — 첫 줄과 같은 값 · 첫 줄이 — 이면 빈 값(뒤로)', () => {
  assert.equal(distroFamilySortKey({ distroName: 'Rocky Linux', familyName: 'Linux' }), 'Rocky Linux');
  assert.equal(distroFamilySortKey({ distroName: '', familyName: 'Linux' }), '');
  assert.equal(distroFamilySortKey(null), '');
  for (const r of [{ distroName: 'A', familyName: 'B' }, { familyName: 'B' }, {}, { distroName: ' ' }]) {
    const first = distroFamilyLines(r)[0];
    assert.equal(distroFamilySortKey(r) === '' , first === '—', '빈 열쇠 ⇔ 첫 줄 —');
  }
});

test('archLines — archText 와 같은 값을 줄로 · 없으면 —', () => {
  for (const r of [{ architecture: 'X86', bitness: 64 }, { architecture: 'Aarch64' }, { bitness: 32 }, {}, null, { architecture: '', bitness: 0 }]) {
    const lines = archLines(r);
    assert.equal(lines.join(' · '), archText(r), JSON.stringify(r));
  }
  assert.deepEqual(archLines({ architecture: 'X86', bitness: 64 }), ['X86', '64bit']);
  assert.deepEqual(archLines({}), ['—']);
});
