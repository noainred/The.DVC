// v3.136 — 시안 대조(2026-12-25) 화면 배치 결함의 구조 고정(소스 대조). 실제 배치는 jsdom 이 재지 못해 CI 'ui-fit' 의
// scripts/ui-fit/screenLayouts.cjs 가 Chromium 으로 잰다(수정 전 판 92개 중 28개 틀림 — A/B). 이 시험은 그 규칙을 지우거나 되돌리면 로컬 npm test 에서도 깨지게 한다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from '../test/_stripComments.js';
import { hostSegments } from './tools/bmFolders/hostSegments.js';

const here = path.dirname(fileURLToPath(import.meta.url));   // eslint 전역에 here 이 없다(no-undef) — full161web.test.js 와 같은 방식

const read = (...p) => fs.readFileSync(path.join(here, ...p), 'utf8');
const css = (txt) => txt.replace(/\/\*[\s\S]*?\*\//g, '');
/** 선택자 규칙 본문(첫 번째) */
const rule = (txt, sel) => { const i = txt.indexOf(`${sel} {`); if (i < 0) return null; return txt.slice(i, txt.indexOf('}', i) + 1); };
/** @media (max-width: 720px) { … } 본문 — 중괄호 짝을 센다 */
function media720(txt) {
  const out = [];
  for (let i = txt.indexOf('@media (max-width: 720px)'); i >= 0; i = txt.indexOf('@media (max-width: 720px)', i + 1)) {
    let d = 0; let j = txt.indexOf('{', i);
    for (let k = j; k < txt.length; k += 1) { if (txt[k] === '{') d += 1; else if (txt[k] === '}') { d -= 1; if (d === 0) { out.push(txt.slice(j + 1, k)); break; } } }
  }
  return out.join('\n');
}

describe('물리서버 폴더 본 표 — 띄어쓰기에서만 접힌다(B1 · 세 번째 재발)', () => {
  const styles = css(read('..', 'styles.css'));
  const src = stripComments(read('tools', 'BmFolders.jsx'));
  it('본 표는 bmf-main · 칸은 normal + keep-all · anywhere 금지(낱말 가운데를 끊지 않는다)', () => {
    expect(src).toMatch(/<STable className="table bmf-t bmf-main" minWidth=\{720\}/);
    const r = rule(styles, 'table.bmf-main tbody td');
    expect(r).toMatch(/white-space:\s*normal/);
    expect(r).toMatch(/word-break:\s*keep-all/);
    expect(r).not.toMatch(/anywhere/);
  });
  it('이름(점 + 호스트 이름)은 한 덩어리 · 폴더 경로는 폭 상한 · 사용률 표지 · 사유 글은 접힌다', () => {
    // 점과 이름은 한 묶음(bmf-nm-k nowrap) · 이름은 그 안에서 구분 글자 뒤(<wbr>)에서만 접힌다(bmf-nm-n normal — 반증 M3: 통째 nowrap 이면 긴 호스트 이름 하나로 넘쳤다)
    expect(src).toMatch(/<span className="bmf-nm"><HostName dot=\{<StatusDot [^>]*\/>\} name=\{r\.name\} \/>/);
    expect(src).toMatch(/<span className="bmf-nm-k">\{dot\}<span className="bmf-nm-n">\{hostSegments\(name\)\.map\(\(p, i\) => <React\.Fragment key=\{i\}>\{i \? <wbr \/> : null\}\{p\}<\/React\.Fragment>\)\}<\/span><\/span>/);
    expect(rule(styles, '.bmf-nm-k')).toMatch(/white-space:\s*nowrap/);
    const nr = rule(styles, 'table.bmf-main .bmf-nm-n');
    expect(nr).toMatch(/white-space:\s*normal/);
    // 반증 2회차 L-b: 구분 글자가 없는 긴 이름은 접을 자리가 없다 — 폭 상한 + break-word(상한보다 긴 낱말만 끊음) · anywhere 금지
    expect(nr).toMatch(/max-width:\s*\d+px/);
    expect(nr).toMatch(/overflow-wrap:\s*break-word/);
    expect(nr).not.toMatch(/anywhere/);
    expect(src).toMatch(/<span className="bmf-path" title=\{PLACE_LABEL\[r\.place\]\}>\{pathText\(r\.path\)\}/);
    const pr = rule(styles, 'table.bmf-main .bmf-path');
    expect(pr).toMatch(/max-width:\s*\d+px/);
    expect(pr).toMatch(/overflow-wrap:\s*break-word/);   // 반증 M4: 상한보다 긴 한 낱말은 상한에서 끊는다(normal 이면 옆 칸을 덮었다) · anywhere 는 금지(최소 폭이 한 글자)
    expect(pr).not.toMatch(/anywhere/);
    expect(rule(styles, 'table.bmf-main .bmf-up')).toMatch(/flex-wrap:\s*wrap/);
    expect(rule(styles, 'table.bmf-main .bmf-why-b')).toMatch(/white-space:\s*normal/);
  });
});

describe('물리서버 폴더 hostSegments — 구분 글자 뒤에만 줄바꿈 자리', () => {
  it('하이픈 · 점 · 밑줄 뒤에서만 나뉘고 이어 붙이면 원문', () => {
    expect(hostSegments('bm-ap-northeast-hanadb01')).toEqual(['bm-', 'ap-', 'northeast-', 'hanadb01']);
    expect(hostSegments('node01.corp.example.com')).toEqual(['node01.', 'corp.', 'example.', 'com']);
    expect(hostSegments('BMULSAN01')).toEqual(['BMULSAN01']);
    expect(hostSegments('a--b_')).toEqual(['a-', '-', 'b_']);
    expect(hostSegments(null)).toEqual(['']);
    expect(hostSegments('')).toEqual(['']);
    for (const n of ['bm-ap-northeast-hanadb01', 'a_b.c-d', '', 'x.', '서버-01']) expect(hostSegments(n).join('')).toBe(n);
  });
});

describe('Monitoring 설정 연동 — 미리보기 표(B35) · 400 선택 단추(B40)', () => {
  const tv = css(read('svcmon', 'techView.css'));
  const src = stripComments(read('svcmon', 'SettingsSyncTab.jsx'));
  it('미리보기 표는 tv-wrap — 칸은 normal + keep-all · anywhere 금지', () => {
    expect(src).toMatch(/<STable className="tv-table tv-wrap" minWidth=\{640\} limit=\{300\}>\s*<thead><tr><th>결과<\/th>/);
    const r = rule(tv, '.tv-table.tv-wrap tbody td');
    expect(r).toMatch(/white-space:\s*normal/);
    expect(r).toMatch(/word-break:\s*keep-all/);
    expect(r).not.toMatch(/anywhere/);
  });
  it('선택 단추는 좁으면 접힌다(.btn 의 nowrap 을 이 단추만 푼다)', () => {
    expect(src).toMatch(/className="btn btn-sm tv-pick-all" style=\{\{ marginLeft: 'auto' \}\} disabled=\{!selectableShown\.length\} onClick=\{pickAll\}/);
    const r = rule(tv, '.tv-list-head .tv-pick-all');
    expect(r).toMatch(/white-space:\s*normal/);
    expect(r).toMatch(/max-width:\s*100%/);
  });
});

describe('스냅샷 보류 400 — 탭 한 줄(B1) · 트랙 보임(B2)', () => {
  const snp = css(read('tools', 'snapshots', 'snapshots.css'));
  const m = media720(snp);
  const src = stripComments(read('tools', 'snapshots', 'SnapshotTool.jsx'));
  it('표 위 탭 그룹은 snp-tabs — 720px 이하에서 세 칸 같은 폭 한 줄 · 44px', () => {
    expect(src).toMatch(/<span className="rt snp-seg snp-tabs" role="group" aria-label="지금 있는 것 · 정리된 것 · 보류">/);
    expect(rule(m, '.snp-tabs')).toMatch(/flex-wrap:\s*nowrap/);
    const b = rule(m, '.snp-tabs button');
    expect(b).toMatch(/flex:\s*1 1 0/);
    expect(b).toMatch(/min-height:\s*44px/);
  });
  it('보류 카드 배경은 트랙(--panel-deep)과 다르다(시안 카드 #141b2d = --panel)', () => {
    expect(rule(m, '.snp-hcard')).toMatch(/background:\s*var\(--panel\)/);
    expect(rule(snp, '.snp-track')).toMatch(/background:\s*var\(--panel-deep\)/);
  });
});

describe('CI 가 화면 배치 측정을 돌린다', () => {
  it('ui-fit 작업에 screenLayouts.cjs 단계', () => {
    const ci = read('..', '..', '..', '.github', 'workflows', 'ci.yml');
    expect(ci).toMatch(/node scripts\/ui-fit\/screenLayouts\.cjs 4797 "\$RUNNER_TEMP\/layout-shots"/);
    expect(fs.existsSync(path.join(here, '..', '..', '..', 'scripts', 'ui-fit', 'screenLayouts.cjs'))).toBe(true);
  });
});
