// realOsCells.jsx — 실제 OS 카드 표 칸 글자 조각(v3.63.1). 줄바꿈 규약은 realOsProbeText.js WRAP_CELL · WRAP_NUM · WRAP_HEAD 주석.
import React from 'react';
import { breakChunks, dateRuns, BREAK_MAX, BREAK_MAX_MONO, toolsParts, managedParts } from './realOsProbeText.js';

/** 판 · 버전 · 커널 · 빌드처럼 수가 든 글 — 줄바꿈 자리(<wbr>)를 breakChunks 가 정한 곳에만 둔다. 칸은 WRAP_NUM(그 밖에서는 끊지 않음).
 *  max 는 마디 폭 상한 · mono 는 고정폭 글꼴 칸(커널 · 빌드 — BREAK_MAX_MONO 와 함께). 값이 없으면 null(부르는 쪽이 '—' 등을 고른다). */
export function BreakText({ text, max = BREAK_MAX, mono = false }) {
  const parts = breakChunks(text, max, mono);
  if (!parts.length) return null;
  return <>{parts.map((p, i) => <React.Fragment key={i}>{i > 0 && <wbr />}{p}</React.Fragment>)}</>;
}

/** 고정폭 글(시안 .mono — 커널 · 빌드 · 버전). `.mono` 클래스는 몇몇 화면 안에서만 정의돼 있어 여기서는 스타일로 준다(디버깅 4회차: class="mono" 가 아무 효과가 없었다). */
export const MONO = Object.freeze({ fontFamily: 'var(--mono)' });
/** 실제 OS 글 — 종류 이름 + 고정폭 버전(시안 real-os ② · real-os-nature ① ②). 모르는 종류는 보고된 이름 그대로 · 확인 안 됨은 null(부르는 쪽이 '—'). 칸은 WRAP_CELL.
 *  이름은 낱말 사이에서만(디버깅 4회차: 여덟 자마다 끊어 'SUSE Linux Enterpr' ⏎ 'ise Server' 였다) · 버전은 한 덩어리('8.' ⏎ '10' 이면 다른 판으로 읽힌다) — 현실에 없는 긴 버전만 구분 글자에서. */
const VERSION_WHOLE = 12;
export function OsText({ r }) {
  if (!r?.os) return null;
  const v = r.version ? String(r.version) : '';
  return <><NameText text={r.os} />{v ? <>{' '}<span style={v.length > VERSION_WHOLE ? MONO : { ...MONO, whiteSpace: 'nowrap' }}>{v.length > VERSION_WHOLE ? <BreakText text={v} max={BREAK_MAX_MONO} mono /> : v}</span></> : null}</>;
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
