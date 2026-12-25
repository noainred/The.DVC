// realOsCells.jsx — 실제 OS 카드 표 칸 글자 조각(v3.63.1). 줄바꿈 규약은 realOsProbeText.js WRAP_CELL · WRAP_NUM · WRAP_HEAD 주석.
import React from 'react';
import { breakChunks, dateRuns, BREAK_MAX, toolsParts, managedParts } from './realOsProbeText.js';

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

/** 이름(vCenter 표시 이름 · FQDN 등) — 구분 글자(. - _ / :) 뒤에 줄바꿈 자리를 둔다. 칸은 WRAP_CELL 이라 그래도 칸보다 긴 마디만 아무 데서나 끊는다
 *  (반증 5회차: 'vcsa01.kr-seoul.corp.example.com' 이 'exampl' ⏎ 'e.com' 처럼 낱말 가운데서 갈렸다 — 점은 줄바꿈 자리가 아니다). */
export function NameText({ text }) {
  const parts = breakChunks(typeof text === 'string' ? text : String(text ?? ''), Infinity);
  if (!parts.length) return null;
  return <>{parts.map((p, i) => <React.Fragment key={i}>{i > 0 && <wbr />}{p}</React.Fragment>)}</>;
}

/** 실제 OS 이름 + 판 — 이름(낱말)은 공백 · 구분 글자 뒤에서만 접고(NameText) 판만 BreakText 로 마디를 묶는다.
 *  v3.136(시안 대조 B27 — 재현): 이름까지 BreakText 에 넣어 'SUSE Linux Enterprise' 가 'Enterpr' ⏎ 'ise' 로 갈렸다(BreakText 는 숫자 8자 폭마다 끊는다 — 판 전용).
 *  칸은 WRAP_NUM(break-word — 최소 폭에 들지 않음)이라 낱말은 칸보다 길 때만 끊긴다. 이름이 없으면 null(부르는 쪽이 '—'). */
export function OsText({ os, version }) {
  const name = typeof os === 'string' ? os : '';
  if (!name) return null;
  const ver = version == null || version === '' ? '' : String(version);
  return <><NameText text={name} />{ver ? <>{' '}<BreakText text={ver} /></> : null}</>;
}

/** 수 + 둘째 줄 설명 — 칸의 값(수)은 늘 첫 줄 · 설명은 둘째 줄부터(반증 5회차: '110 (못 읽음' ⏎ '3)' · '읽은 140대 중' ⏎ '5' 처럼 값과 설명이 아무 데서나 갈렸다).
 *  설명 줄은 보통 공백이라 좁으면 '못 읽음' ⏎ '3' 처럼 낱말 단위로 내려간다(줄바꿈 없는 공백으로 묶으면 다섯 자리 수에서 칸이 넓어져 표가 넘쳤다 — 실측).
 *  Tools 칸: 못 읽은 VM 이 있으면 둘째 줄 '못 읽음 N'. 값이 없으면(null) '—' — toolsCell 과 같은 판정. */
export function ToolsNum({ v, unread }) {
  const p = toolsParts(v, unread);   // 판정은 toolsCell 과 같은 하나 — 글자만 두 줄
  return <>{p.value}{p.unread ? <div className="muted" style={{ fontSize: 11 }}>못 읽음 {p.unread}</div> : null}</>;
}
/** 시스템 VM 칸 — 구성을 일부만 읽었으면 첫 줄 수 · 둘째 줄 '읽은 N대 중'(managedText 와 같은 판정 · 글자만 두 줄). 하나도 못 읽었으면 '—'. */
export function ManagedNum({ managed, cfgRead, total }) {
  const p = managedParts(managed, cfgRead, total);   // 판정은 managedText 와 같은 하나 — 글자만 두 줄
  return <>{p.value}{p.read ? <div className="muted" style={{ fontSize: 11 }}>읽은 {p.read}대 중</div> : null}</>;
}
