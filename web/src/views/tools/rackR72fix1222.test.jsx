// 랙 실장도 — 2026-12-22 72회차의 화면 쪽 회귀(비밀번호 일괄 변경).
//   R72M-1(main v3.92 부터): 대상 메모(저장 계정 갱신 실패 · 주소가 바뀌어 비밀번호를 보내지 않은 까닭)를 서버가 적기만 하고 회차 화면 어디에도 보이지 않았다.
//   R72S-2: 값을 확인한 접속처와 지금 주소가 다른 서버를 대상 목록이 '변경 · 검증됨' 이라고 했다.
import { describe, it, expect } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { HIST_EVENT, fmtTs, histLabel, rowStatus } from './pwrotate/pwText.js';
import { TargetMemo } from './pwrotate/PwRun.jsx';

const html = (n) => renderToStaticMarkup(<td>{n}</td>);
const run = fs.readFileSync(path.join(import.meta.dirname, 'pwrotate/PwRun.jsx'), 'utf8');

describe('R72M-1 회차 표의 사유 칸', () => {
  // main v3.118 의 확정 시안 ⑫(사유 칸 아래 메모 + 배지)가 같은 메모를 보인다 — 병합(2026-12-22) 뒤로는 그 조각 하나만 쓴다
  it('서버가 적은 메모를 사유 아래에 보인다 · 없으면 자리를 만들지 않는다', () => {
    expect(html(<TargetMemo row={{ reason: 'no-candidate', detail: '메모 하나' }} />)).toMatch(/data-pw-detail="".*메모 하나/);
    expect(html(<TargetMemo row={{ reason: '', detail: '저장 계정 갱신(iDRAC 계정)' }} />)).toMatch(/저장 계정 갱신\(iDRAC 계정\)/);
    expect(html(<TargetMemo row={{ reason: 'no-candidate', detail: '' }} />)).toBe('<td></td>'); expect(html(<TargetMemo row={{}} />)).toBe('<td></td>');
  });
  it('재검증 메모의 시각은 화면의 다른 시각과 같은 꼴이다 — 저장 계정 메모와 함께 있어도', () => {
    const out = html(<TargetMemo row={{ detail: '재검증 통과 2026-12-22T01:02Z · 저장 계정 갱신 안 함(iDRAC 계정 — 까닭)' }} />);
    expect(out).toContain(`재검증 통과 ${fmtTs(Date.parse('2026-12-22T01:02:00Z'))} · 저장 계정 갱신 안 함`); expect(out).not.toContain('T01:02Z');
  });
  it('표와 검색이 이 칸을 쓴다', () => {
    expect(run).toMatch(/whiteSpace: 'normal'[^>]*>\{r\.reason \? reasonLabel\(labels\.reason, r\.reason\) : [^\n]*<TargetMemo row=\{r\} \/><\/td>/);   // 메모는 길다 — 줄을 바꾸지 않으면 옆 칸 글자와 겹친다(Chromium 에서 봄)
    expect(run.match(/<TargetMemo /g)).toHaveLength(1); expect(run).toMatch(/hay: \(r\) => \[[^\n]*r\.detail/);
  });
  it('재검증에서 뺀 서버 수를 말한다', () => { expect(run).toMatch(/x\.moved \? ` 주소 · 장비가 바뀌었거나 목록에 없거나 맡은 곳을 정할 수 없는 \$\{x\.moved\}대는 하지 않습니다\(사유 칸\)\.`/); });
});

describe('R72S-2 대상 목록의 상태', () => {
  it('앞 주소에서 확인한 값이면 검증됨이라고 하지 않는다 · 다른 단계와 회차 진행 중 표시는 그대로', () => {
    const base = { ledger: { phase: 'verified' } };
    expect(rowStatus(base).k).toBe('changed'); expect(rowStatus({ ledger: { phase: 'verified', moved: true } })).toEqual({ k: 'none', label: '주소 바뀜 · 다시 확인', tone: 'amber' });
    expect(rowStatus({ ledger: { phase: 'check', moved: true } })).toEqual(rowStatus({ ledger: { phase: 'check' } }));
  });
  it('밀려난 앞 주소의 값 — 이력에 이름이 있다', () => { expect(HIST_EVENT['cur-moved']).toMatch(/^다른 주소 · 장비에서 확인한 현재 값을 이력으로 내림/); expect(histLabel('cur-moved')).toBe(HIST_EVENT['cur-moved']); });
});
