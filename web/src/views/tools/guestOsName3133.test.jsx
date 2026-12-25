// v3.136 — 시안 대조 결함 B27(Guest OS › 실제 설치 OS VM 목록): OS 칸이 이름까지 BreakText 에 넣어 'SUSE Linux Enterprise' 가
// 'Enterpr' ⏎ 'ise' 로 갈렸다(BreakText 는 숫자 8자 폭마다 <wbr> — 판 전용). 이름은 공백 · 구분 글자 뒤에서만, 판만 마디로.
import React from 'react';
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { OsText } from './realOsCells.jsx';
import { stripComments } from '../../test/_stripComments.js';

const here = path.dirname(fileURLToPath(import.meta.url));   // eslint 전역에 here 이 없다(no-undef) — full161web.test.js 와 같은 방식

const html = (os, version) => renderToStaticMarkup(<OsText os={os} version={version} />);
/** <wbr> 로 나뉜 마디들 — 마디 안에서는 줄이 바뀌지 않는다(WRAP_NUM · keep-all) */
const chunks = (h) => h.split('<wbr/>');

describe('OsText — 이름은 낱말 단위 · 판만 마디(B27)', () => {
  it('긴 영어 낱말을 가운데서 끊지 않는다', () => {
    const h = html('SUSE Linux Enterprise Server', '15 SP5');
    expect(h.replace(/<wbr\/>/g, '')).toBe('SUSE Linux Enterprise Server 15 SP5');
    for (const w of ['Enterprise', 'Server', 'Linux']) expect(chunks(h).some((c) => c.includes(w)), `'${w}' 가 한 마디`).toBe(true);
    expect(h).not.toMatch(/Enterpr<wbr\/>ise/);
  });
  it('Windows · 긴 제품명도 낱말 단위', () => {
    const h = html('Microsoft Windows Server 2022 Datacenter', null);
    expect(h.replace(/<wbr\/>/g, '')).toBe('Microsoft Windows Server 2022 Datacenter');
    for (const w of ['Microsoft', 'Datacenter']) expect(chunks(h).some((c) => c.includes(w))).toBe(true);
  });
  it('판은 여전히 마디로 묶는다(구분 글자 뒤 · 8자 폭마다 — 칸 폭을 위로 묶는 기존 규약)', () => {
    const h = html('Ubuntu', '0x1A2B3C4D5E6F7A8B');
    expect(h.startsWith('Ubuntu ')).toBe(true);
    expect(chunks(h.slice('Ubuntu '.length)).length).toBeGreaterThan(1);
  });
  it('이름이 없으면 그리지 않는다 · 판이 없으면 이름만', () => {
    expect(html('', '9.4')).toBe('');
    expect(html(null, '9.4')).toBe('');
    expect(html('Rocky Linux', '').replace(/<wbr\/>/g, '')).toBe('Rocky Linux');
    expect(html('Rocky Linux', 9.4).replace(/<wbr\/>/g, '')).toBe('Rocky Linux 9.4');
  });
  it('화면은 OS 칸에 OsText 를 쓴다(이름을 BreakText 에 넣지 않는다 — 소스 대조)', () => {
    const src = stripComments(fs.readFileSync(path.join(here, 'GuestOsActual.jsx'), 'utf8'));
    expect(src).toMatch(/<OsText os=\{r\.os\} version=\{r\.version\} \/>/);
    expect(src).not.toMatch(/<BreakText text=\{osCellText\(r\)\}/);
  });
});
