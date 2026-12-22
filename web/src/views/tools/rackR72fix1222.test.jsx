// 랙 실장도 — 2026-12-22 72회차의 화면 쪽 회귀(비밀번호 일괄 변경).
//   R72M-1(main v3.92 부터): 대상 메모(저장 계정 갱신 실패 · 주소가 바뀌어 비밀번호를 보내지 않은 까닭)를 서버가 적기만 하고 회차 화면 어디에도 보이지 않았다.
//   R72S-2: 값을 확인한 접속처와 지금 주소가 다른 서버를 대상 목록이 '변경 · 검증됨' 이라고 했다.
import { describe, it, expect } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { HIST_EVENT, histLabel, rowStatus } from './pwrotate/pwText.js';
import { reasonCell } from './pwrotate/pwCommon.jsx';
import { textOf } from '../../components/sortableText.js';

const html = (n) => renderToStaticMarkup(<td>{n}</td>);
const run = fs.readFileSync(path.join(import.meta.dirname, 'pwrotate/PwRun.jsx'), 'utf8');

describe('R72M-1 회차 표의 사유 칸', () => {
  const L = { 'no-candidate': '넣을 후보가 없음' };
  it('사유와 메모를 함께 보인다 · 하나만 있으면 그것만 · 둘 다 없으면 —', () => {
    expect(html(reasonCell(L, { reason: 'no-candidate', detail: '메모 하나' }))).toMatch(/넣을 후보가 없음.*class="muted".*메모 하나/);
    expect(html(reasonCell(L, { reason: 'no-candidate', detail: '' }))).toBe('<td>넣을 후보가 없음</td>'); expect(html(reasonCell(L, { reason: 'no-candidate' }))).toBe('<td>넣을 후보가 없음</td>');
    expect(html(reasonCell(L, { reason: '', detail: '저장 계정 갱신(iDRAC 계정)' }))).toBe('<td><div class="muted" style="font-size:11.5px">저장 계정 갱신(iDRAC 계정)</div></td>'); expect(html(reasonCell(L, {}))).toBe('<td>—</td>');
  });
  it('표 정렬이 글자를 읽는다 · 표와 검색이 이 칸을 쓴다', () => {
    expect(textOf(<td>{reasonCell(L, { reason: 'no-candidate', detail: '메모' })}</td>)).toBe('넣을 후보가 없음 메모');
    expect(run).toMatch(/whiteSpace: 'normal'[^>]*>\{reasonCell\(/);   // 메모는 길다 — 줄을 바꾸지 않으면 옆 칸 글자와 겹친다(Chromium 에서 봄)
    expect(run.match(/\{reasonCell\(labels\.reason, r\)\}/g)).toHaveLength(1); expect(run).toMatch(/reasonLabel\(labels\.reason, r\.reason\), r\.detail, r\.loginAccount\]/);
  });
  it('재검증에서 뺀 서버 수를 말한다', () => { expect(run).toMatch(/x\.moved \? ` 주소가 바뀐 \$\{x\.moved\}대는 하지 않습니다\(사유 칸\)\.`/); });
});

describe('R72S-2 대상 목록의 상태', () => {
  it('앞 주소에서 확인한 값이면 검증됨이라고 하지 않는다 · 다른 단계와 회차 진행 중 표시는 그대로', () => {
    const base = { ledger: { phase: 'verified' } };
    expect(rowStatus(base).k).toBe('changed'); expect(rowStatus({ ledger: { phase: 'verified', moved: true } })).toEqual({ k: 'none', label: '주소 바뀜 · 다시 확인', tone: 'amber' });
    expect(rowStatus({ ledger: { phase: 'check', moved: true } })).toEqual(rowStatus({ ledger: { phase: 'check' } }));
  });
  it('밀려난 앞 주소의 값 — 이력에 이름이 있다', () => { expect(HIST_EVENT['cur-moved']).toMatch(/^다른 주소에서 확인한 현재 값을 이력으로 내림/); expect(histLabel('cur-moved')).toBe(HIST_EVENT['cur-moved']); });
});
