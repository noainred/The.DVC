// 랙 실장도 — 2026-12-20 55회차(54회차 수정분 반증) 수정의 화면 몫. 서버 몫은 rackR55fix1220.
//   R55W-1(W 변이 — 시험 틈): 낡은 화면 띠의 `locked` 가 부르는 곳마다 시험에 닿지 않았다(기본값 false · 전산실 띠 · 목록 · 판 목록 띠) →
//     전산실 화면의 편집 가능 · 잠금 판정을 순수 함수 `roomEditState` 로 떼고, 띠는 정적 렌더 · 부르는 곳은 배선으로 본다.
//     55회차 관찰(W): 낡아 잠긴 전산실에도 편집 띠가 '끌어 놓으면 바로 저장됩니다' 를 보였다 → 끌어 놓을 수 있을 때만.
//   R55W-2(W 변이 — 시험 틈): 미배치 서버를 놓는 두 입구(끌어 놓기 · '놓기' 단추)의 처음 값이 `defaultLabelOf` 를 거치는지 시험이 없었다 → `placeInitOf` 하나.
//   R55W-3(W 변이 — 시험 틈): 이름 통째 판정의 포트 5자리 · 앞 공백 + 마디 안 빈칸을 서버와 대조하는 입력이 없었다.
//   55회차 결정: 집계의 '구분자를 바꾼 IP' 는 IPv4 만 센다(띄우거나 구분자를 바꾼 IPv6 는 세지 않는다 — 문구를 IPv4 로 · 타협으로 적음).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as V from './rackView.js';
import { EditBand, StaleBanner } from './RackTool.jsx';
import * as S from '../../../../server/src/rack/layout.js';
import * as A from '../../../../server/src/rack/altIp.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const censusSrc = fs.readFileSync(path.join(here, 'RackMaskCensus.jsx'), 'utf8');
const LOCK = '(다시 불러올 때까지 편집은 잠깁니다)';
/** 소스에서 `<StaleBanner what="…"` 로 시작하는 요소 하나(자기 닫힘까지). */
const bannerOf = (what) => { const i = src.indexOf(`<StaleBanner what="${what}"`); expect(i, what).toBeGreaterThan(-1); return src.slice(i, src.indexOf('/>', i) + 2); };

describe('R55W-1 낡은 화면 띠의 잠금', () => {
  it('roomEditState — 잠금은 편집할 수 있는 사람이 낡은 화면을 볼 때만', () => {
    const e = new Error('x');
    expect(V.roomEditState(null)).toEqual({ canEdit: false, staleLocked: false });
    expect(V.roomEditState(undefined)).toEqual({ canEdit: false, staleLocked: false });
    expect(V.roomEditState({ canEdit: true })).toEqual({ canEdit: true, staleLocked: false });
    expect(V.roomEditState({ canEdit: true, staleErr: e })).toEqual({ canEdit: false, staleLocked: true });
    expect(V.roomEditState({ canEdit: false, staleErr: e })).toEqual({ canEdit: false, staleLocked: false });   // 조회 계정 — 풀릴 편집이 없다
    expect(V.roomEditState({ staleErr: e })).toEqual({ canEdit: false, staleLocked: false });
    expect(V.roomEditState({ canEdit: 1, staleErr: null })).toEqual({ canEdit: true, staleLocked: false });
  });
  it('띠 정적 렌더 — 기본은 잠금 문구 없음 · locked 일 때만', () => {
    const plain = renderToStaticMarkup(h(StaleBanner, { what: '목록을', error: new Error('시간 초과') }));
    expect(plain).toContain('목록을 다시 불러오지 못했습니다(시간 초과)');
    expect(plain).not.toContain(LOCK);
    expect(plain).toContain('>다시 시도</button>');
    const locked = renderToStaticMarkup(h(StaleBanner, { what: '전산실을', error: new Error('x'), locked: true }));
    expect(locked).toContain(LOCK);
  });
  it('배선 — 전산실 띠는 판정의 잠금 · 목록 · 판 목록 띠는 잠금 없음 · 랙 종류 창 띠는 종류 목록 잠금', () => {
    // 56회차 R56W-1: 전산실 띠 · 목록 띠(판 목록 · 본문 목록)를 컴포넌트(RoomStaleBanner · ListStaleBanner)로 뗐다 — 그리는 조건 · 사유 · 다시 시도는 rackViewR56fix1221 이 렌더로 본다
    expect(src).toMatch(/const \{ canEdit \} = roomEditState\(view\);/);
    expect(src).not.toMatch(/const canEdit = /);
    expect(bannerOf('전산실을')).toContain('locked={roomEditState(view).staleLocked}');
    expect(src).toMatch(/export function ListStaleBanner\(\{ what, data, error, onRetry \}\) \{\n  return error && data \? <StaleBanner what=\{what\} error=\{error\} onRetry=\{onRetry\} \/> : null;/);   // 목록 띠는 잠금 없음
    // '목록을' 띠는 둘 — 본문(목록 · 잠금 없음 — ListStaleBanner) · 랙 종류 창(내 쓰기 뒤 목록을 못 그렸으면 잠금)
    const lists = [...src.matchAll(/<StaleBanner what="목록을"[^]*?\/>/g)].map((m) => m[0]);
    expect(lists).toHaveLength(1);
    expect(lists[0]).toContain('locked={staleLocked}');
    expect(src.match(/<ListStaleBanner what="목록을" /g)).toHaveLength(1);
    expect(src.match(/<ListStaleBanner what="판 목록을" /g)).toHaveLength(1);
    expect(src).toMatch(/export function StaleBanner\(\{ what, error, onRetry, locked = false \}\)/);
    expect(src.match(/<StaleBanner /g)).toHaveLength(3);
  });
});

describe('55 관찰 — 편집 띠의 끌어 놓기 안내는 끌어 놓을 수 있을 때만', () => {
  const base = { corpWritable: true, corpId: 'kr', siteId: 'site-1', siteName: 'S', firstRackId: 'rack-1' };
  const view = { room: { id: 'room-1', name: 'R' } };
  const html = (p) => renderToStaticMarkup(h(EditBand, { ...base, ...p }));
  it('편집할 수 있는 전산실이면 보이고 · 낡아 잠겼거나(canEdit false) 전산실이 없으면 안 보인다', () => {
    expect(html({ view, canEdit: true })).toContain('바로 저장');
    expect(html({ view, canEdit: false })).not.toContain('바로 저장');
    expect(html({ view: null, canEdit: true })).not.toContain('바로 저장');
    expect(html({ view: null, canEdit: false })).not.toContain('바로 저장');
    // 띠 머리와 법인 단추는 그대로(데이터센터 · 전산실을 만들 수 있다)
    expect(html({ view, canEdit: false })).toContain('배치 편집 중');
    expect(html({ view, canEdit: false })).toContain('>+ 데이터센터</button>');
  });
  it('배선 — 편집 띠에는 판정의 canEdit 을 준다', () => {
    expect(src).toMatch(/<EditBand corpWritable=\{corpWritable\}[^\n]*\bview=\{view\} canEdit=\{canEdit\}/);
  });
});

describe('R55W-2 미배치 서버 놓기의 처음 값 — placeInitOf 하나', () => {
  it('이름은 defaultLabelOf 를 거친다(주소 · 태그 그대로인 이름은 비운다) · 모델 · 시리얼은 등록부 값', () => {
    expect(V.placeInitOf({ name: '10.20.30.71', model: 'R750', serviceTag: 'SVX0001' }, 'rack-1')).toEqual({ rackId: 'rack-1', kind: 'server', label: '', model: 'R750', serial: 'SVX0001' });
    expect(V.placeInitOf({ name: 'web-01', serviceTag: 'SVX0002' }, 'rack-2')).toEqual({ rackId: 'rack-2', kind: 'server', label: 'web-01', model: '', serial: 'SVX0002' });
    expect(V.placeInitOf({ name: 'SVX0003', serviceTag: 'SVX0003' }, 'r').label).toBe('');
    expect(V.placeInitOf({ name: ' 1 0.20.30.40' }, 'r').label).toBe('');
    expect(V.placeInitOf({}, 'r')).toEqual({ rackId: 'r', kind: 'server', label: '', model: '', serial: '' });
    expect(V.placeInitOf(null, 'r')).toEqual({ rackId: 'r', kind: 'server', label: '', model: '', serial: '' });
  });
  it('끌어 놓은 자리를 받으면 시작 U 와 빈 높이 · 앞뒤 면(높이를 1U 로 가정하지 않는다)', () => {
    expect(V.placeInitOf({ name: 'db-01', model: 'R650' }, 'rack-1', 12)).toEqual({ rackId: 'rack-1', kind: 'server', label: 'db-01', model: 'R650', serial: '', uStart: 12, uSize: '', face: 'full' });
    expect(V.placeInitOf({ name: 'db-01' }, 'rack-1')).not.toHaveProperty('uStart');
    expect(V.placeInitOf({ name: 'db-01' }, 'rack-1')).not.toHaveProperty('uSize');
  });
  it('배선 — 두 입구 모두 placeInitOf · 처음 값을 컴포넌트 안에서 따로 만들지 않는다', () => {
    expect(src).toContain("setModal({ kind: 'place', init: placeInitOf(d, rack.id, c.uStart) });");
    expect(src).toContain("setModal({ kind: 'place', init: placeInitOf(u, racks[0].id) })");
    expect(src).not.toMatch(/init: \{ rackId: [^}\n]*kind: 'server'/);
    expect(src).not.toContain('defaultLabelOf');
  });
});

describe('R55W-3 이름 통째 판정의 포트 · 앞 공백 — 서버와 대조', () => {
  const eyeFold = (x) => S.matchFold(S.seenText(x));
  it('포트 5자리까지 · 앞 공백 + 마디 안 빈칸', () => {
    const T = ['10.20.30.71:10443', '10 20 30 71:65535', ' 1 0.20.30.40', '\u{1f5a5}1 0.20.30.40', '  10.2 0.30.40 ', '1 0.20.30.40:10443', '10.20.30.71:'];
    const F = ['10.20.30.71:123456', '10.20.30.71:1234567', 'a 1 0.20.30.40'];
    for (const x of T) { expect(V.quadWholeW(eyeFold(x)), x).toBe(true); expect(A.quadWhole(eyeFold(x)), x).toBe(true); expect(V.defaultLabelOf({ name: x }), x).toBe(''); }
    for (const x of F) { expect(V.quadWholeW(eyeFold(x)), x).toBe(false); expect(A.quadWhole(eyeFold(x)), x).toBe(false); }
    expect(V.defaultLabelOf({ name: '10.20.30.71:123456' })).toBe('10.20.30.71:123456');
  });
  it('포트 자릿수 1~7 을 하나씩(경계 5 · 6)', () => {
    for (let n = 1; n <= 7; n += 1) {
      const x = `10.20.30.71:${'9'.repeat(n)}`;
      expect(V.quadWholeW(eyeFold(x)), x).toBe(n <= 5);
      expect(A.quadWhole(eyeFold(x)), x).toBe(n <= 5);
    }
  });
});

describe('55 관찰 — 웹 눈의 결합 문자 연속 자르기(앞 보기로 결합 문자 자리에서만 뒤 보기)는 서버 눈과 같다', () => {
  it('합쳐지는 결합 문자가 연속 30자 앞 · 뒤에 올 때(자르기 길이가 결과를 가른다)', () => {
    // 'e' + 아래 결합 문자 k개 + U+0301 — NFC 가 U+0301 을 'e' 와 합친다(아래 표지는 막지 않는다). 30자를 넘는 U+0301 은 잘려 'e' 로 남는다.
    for (let k = 26; k <= 34; k += 1) {
      for (const tail of ['\u0301', '\u0301\u0301', '\u0302']) {
        const x = `xe${'\u0316'.repeat(k)}${tail}y`;
        expect(V.serialFold(x), `k=${k}`).toBe(S.seenText(x).toLowerCase());
      }
    }
    expect(V.serialFold(`e${'\u0316'.repeat(28)}\u0301`)).toBe('\u00e9');
    expect(V.serialFold(`e${'\u0316'.repeat(30)}\u0301`)).toBe('e');
  });
  it('무작위 — 연속 길이 · 아스트랄 결합 문자 섞기', () => {
    let seed = 0x55c3;
    const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
    const MARKS = ['\u0301', '\u0316', '\u0302', '\u{1d165}', '\u0e31', '\u20dd'];
    for (let i = 0; i < 2000; i += 1) {
      let x = '';
      for (let p = 0, n = 1 + rnd(4); p < n; p += 1) {
        x += ['a', 'e', '\uac00', '1', ' ', ''][rnd(6)];
        const run = [0, 1, 28, 29, 30, 31, 32, 60, 61][rnd(9)];
        for (let j = 0; j < run; j += 1) x += MARKS[rnd(MARKS.length)];
      }
      expect(V.serialFold(x), JSON.stringify(x)).toBe(S.seenText(x).toLowerCase());
    }
  });
});

describe('55 결정 — 집계 문구는 IPv4', () => {
  it('걸린 종류 이름 · 화면 문구', () => {
    expect(V.CENSUS_HIT_LABEL.altIp).toBe('구분자를 바꾼 IPv4');
    expect(V.censusHitsText(['addr', 'altIp'])).toBe('주소 · 구분자를 바꾼 IPv4');
    expect(censusSrc).toContain('구분자를 바꾼 IPv4${NB}${num(c.sum.altIp)}');
    expect(censusSrc).toContain('넓히면: 구분자를 바꾼 IPv4');
    expect(censusSrc).toContain('띄우거나 구분자를 바꿔 적은 IPv6 는 세지 않습니다');
    expect(censusSrc).toContain('한 글이 여러 칸에 들 수 있습니다');
    expect(censusSrc).not.toMatch(/구분자를 바[꾼꿔] (적은 )?IP[^v]/);
  });
  it('타일 아래 줄의 수는 앞 낱말에 붙는다(1440 에서 수만 다음 줄로 떨어졌다 — 55회차 화면 판독)', () => {
    expect(censusSrc).toContain("const NB = '\\u00a0';");
    const subs = [...censusSrc.matchAll(/<Tile [^\n]*?\bs=\{`([^`]*)`\}/g)].map((m) => m[1]);
    expect(subs.length).toBeGreaterThanOrEqual(2);
    let nums = 0;
    for (const t of subs) {
      for (const m of t.matchAll(/(.{0,5})\$\{num\(/g)) { nums++; expect(m[1], t).toMatch(/\$\{NB\}$/); }
    }
    expect(nums).toBe(4);
  });
});
