// realOsCells.jsx — 실제 OS 카드 표 칸 글자 조각(v3.63.1). 줄바꿈 규약은 realOsProbeText.js WRAP_CELL · WRAP_NUM · WRAP_HEAD 주석.
import React from 'react';
import { breakChunks, dateRuns, BREAK_MAX } from './realOsProbeText.js';

/** 판 · 버전 · 커널 · 빌드처럼 수가 든 글 — 줄바꿈 자리(<wbr>)를 breakChunks 가 정한 곳에만 둔다. 칸은 WRAP_NUM(그 밖에서는 끊지 않음).
 *  max 는 마디 폭 상한 · mono 는 고정폭 글꼴 칸(커널 · 빌드 — BREAK_MAX_MONO 와 함께). 값이 없으면 null(부르는 쪽이 '—' 등을 고른다). */
export function BreakText({ text, max = BREAK_MAX, mono = false }) {
  const parts = breakChunks(text, max, mono);
  if (!parts.length) return null;
  return <>{parts.map((p, i) => <React.Fragment key={i}>{i > 0 && <wbr />}{p}</React.Fragment>)}</>;
}

/** 날짜(YYYY-MM-DD)만 한 줄로 묶은 글 — 하이픈에서 '2027-12-' ⏎ '31' 로 갈리지 않게(기한 조각 · 설명 줄 공통). */
export function DateText({ text }) {
  return <>{dateRuns(text).map((x, j) => (x.date ? <span key={j} style={{ whiteSpace: 'nowrap' }}>{x.t}</span> : <React.Fragment key={j}>{x.t}</React.Fragment>))}</>;
}
