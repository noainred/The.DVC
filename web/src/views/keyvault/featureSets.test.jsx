// 허용 기능 묶음(키볼트 시안 E4) — 고르기 부품이 묶음을 어떻게 보이고 무엇을 켜는가.
import { describe, it, expect } from 'vitest';
import React from 'react';
import { FeaturePicker, featureSetsFor } from '../sshAccessParts.jsx';

const CAT = [{ id: 'bm-usage', label: '베어메탈 사용률' }, { id: 'bm-storage', label: '베어메탈 스토리지' }, { id: 'server-info', label: '서버 정보' }, { id: 'server-cmd', label: '서버 명령 실행', explicit: true }];
const SETS = [{ id: 'collect', label: '수집 전용', features: ['bm-usage', 'bm-storage'] }, { id: 'check', label: '점검', features: ['server-info', 'server-cmd'] }];
const walk = (n, out = []) => { if (Array.isArray(n)) n.forEach((x) => walk(x, out)); else if (React.isValidElement(n)) { out.push(n); walk(n.props.children, out); } return out; };
const buttons = (props) => walk(FeaturePicker({ catalog: CAT, sets: SETS, value: [], onChange: () => {}, ...props })).filter((e) => e.type === 'button');

describe('허용 기능 묶음', () => {
  it('이름 옆에 담긴 기능을 말하고, 누르면 그 묶음의 기능만 켠다 — 지금 고른 것이 묶음과 똑같을 때만 눌린 모양이다', () => {
    const got = []; const b = buttons({ value: ['bm-usage'], onChange: (v) => got.push(v) });
    expect(b.map((e) => [e.props.children, e.props['aria-pressed'], e.props.type])).toEqual([['수집 전용(베어메탈 사용률 · 베어메탈 스토리지)', false, 'button'], ['점검(서버 정보 · 서버 명령 실행)', false, 'button']]);
    b[1].props.onClick(); expect(got).toEqual([['server-info', 'server-cmd']]); got[0].push('x'); expect(SETS[1].features).toHaveLength(2);
    expect(buttons({ value: ['bm-storage', 'bm-usage'] }).map((e) => e.props['aria-pressed'])).toEqual([true, false]); expect(buttons({ value: ['bm-storage', 'bm-usage', 'server-info'] }).map((e) => e.props['aria-pressed'])).toEqual([false, false]); expect(buttons({ value: null }).map((e) => e.props['aria-pressed'])).toEqual([false, false]);
  });
  it('이 구분이 받지 않는 기능은 묶음에서도 빠지고, 남는 것이 없으면 그 묶음은 보이지 않는다 · 묶음을 주지 않은 화면은 예전 그대로다', () => {
    expect(featureSetsFor(SETS, CAT.slice(0, 1))).toEqual([{ id: 'collect', features: ['bm-usage'], label: '수집 전용(베어메탈 사용률)' }]); expect(featureSetsFor(undefined, CAT)).toEqual([]); expect(featureSetsFor(SETS, null)).toEqual([]);
    expect(buttons({ sets: null })).toEqual([]); expect(walk(FeaturePicker({ catalog: CAT, value: [], onChange: () => {} })).filter((e) => e.type === 'input')).toHaveLength(4);
  });
});
