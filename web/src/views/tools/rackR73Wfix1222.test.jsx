// 랙 실장도 — 2026-12-22 73회차 W 축의 화면 쪽 회귀(비밀번호 일괄 변경 · 온보딩 · 저장 안내).
//   R73W-1(main 병합이 이 값을 '견주지 않은 것' 에 넣으며): 주소 · 장비가 바뀐 서버의 값이라 견주지 않았는데 화면은 '원장의 현재 값을 읽지 못해' 라고 했다 — 읽을 수 있는 값이다.
//   R73W-5(72회차): 회차가 열려 있는 동안에는 주소가 바뀐 서버가 여전히 '변경됨' 이었다.
//   R73W-7(main): 아이실론 변경용 비밀번호만 폐기했는데 '수집은 인증에 실패합니다' 라고 했다.   R73L-2 의 화면 쪽: 되살린 서버와 이름이 같은 다른 서버가 있으면 말한다.
//   R73W-8: 배포에서 뺄 때 묻는 말이 이름의 대소문자를 가리지 않는다(시험이 없었다).
import { describe, it, expect } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { rowStatus, uncomparedText } from './pwrotate/pwText.js';
import { edgeRemoveAsk, restoredText } from './bmOnboardText.js';
import { droppedSecretNote } from '../droppedSecretText.js';

const run = fs.readFileSync(path.join(import.meta.dirname, 'pwrotate/PwRun.jsx'), 'utf8');

describe('R73W-1 견주지 못한 값', () => {
  it('까닭을 하나로 단정하지 않는다 · 없으면 말하지 않는다', () => {
    const t = uncomparedText(3); expect(t).toContain('견주지 못한 값이 3개'); expect(t).toMatch(/읽지 못했거나.*거부됨.*다른 값으로 로그인함.*주소나 장비가 바뀜/); expect([0, null, undefined, -1].map(uncomparedText)).toEqual(['', '', '', '']);
  });
  it('거절 두 자리와 성공 안내가 같은 문구를 쓴다', () => {
    expect(run).toMatch(/\{fail\.uncompared > 0 \? <Note>\{uncomparedText\(fail\.uncompared\)\}<\/Note> : null\}/); expect(run).toMatch(/\{planFail\.uncompared > 0 \? <div>\{uncomparedText\(planFail\.uncompared\)\}<\/div> : null\}/);
    expect(run).toMatch(/x\.uncompared > 0 \? ` \$\{uncomparedText\(x\.uncompared\)\} 그 값은 그대로 기록했습니다\.`/); expect(run).not.toContain('읽지 못해 지금 값과');
  });
});

describe('R73W-5 대상 목록의 상태 — 회차가 열려 있어도', () => {
  const row = (state, ledger) => rowStatus({ op: { state, id: 'x' }, ledger });
  it('바꾼 뒤 주소 · 장비가 바뀐 서버는 변경됨이 아니다', () => {
    expect(row('changed', { phase: 'verified', moved: 'addr' })).toEqual({ k: 'none', label: '주소 바뀜 · 다시 확인', tone: 'amber' }); expect(row('changed', { phase: 'verified', moved: 'device' })).toEqual({ k: 'none', label: '서버 바뀜 · 다시 확인', tone: 'amber' });
    expect(rowStatus({ ledger: { phase: 'verified', moved: 'device' } }).label).toBe('서버 바뀜 · 다시 확인');
  });
  it('그 밖의 진행 상태는 회차의 것이 먼저다', () => {
    expect(row('changed', { phase: 'verified' }).k).toBe('changed'); expect(row('changed', { phase: 'check', moved: 'addr' }).k).toBe('changed'); expect(row('running', { phase: 'verified', moved: 'addr' }).k).toBe('running'); expect(row('attention', { phase: 'verified', moved: 'addr' }).k).toBe('attention');
  });
});

describe('R73W-7 폐기 안내 · R73L-2 되살리기 안내 · 배포에서 빼기', () => {
  it('변경용 비밀번호만 버렸으면 조회 · 수집은 그대로라고 말한다', () => {
    const only = droppedSecretNote({ droppedSecrets: ['opPassword'] }); expect(only).toMatch(/변경용 비밀번호를 폐기/); expect(only).toMatch(/조회 · 수집은 그대로/); expect(only).not.toMatch(/인증에 실패/);
    const both = droppedSecretNote({ droppedSecrets: ['password', 'opPassword'] }); expect(both).not.toBe(only); expect(both).not.toMatch(/수집은 그대로/); expect(droppedSecretNote({ droppedSecrets: [] }) || '').toBe('');
  });
  it('이름이 같은 다른 서버가 있으면 한쪽 이름을 바꾸라고 말한다', () => {
    expect(restoredText('db01', { ok: true, idrac: 1, twins: 1 })).toMatch(/이름이 같은 다른 서버가 이미 있습니다 — 한쪽의 이름을 바꾸세요/); expect(restoredText('db01', { ok: true, idrac: 1 })).not.toMatch(/다른 서버/);
    expect(restoredText('db01', { ok: true, skipped: 1 })).toMatch(/같은 서버이거나 같은 법인의 같은 주소/);
  });
  it('보관 중인 등록 안내는 이름의 대소문자를 가리지 않는다', () => {
    expect(edgeRemoveAsk('edge-a', 'DB01', [{ name: 'db01' }])).toMatch(/보관 중인 중앙 등록은 엣지가 반영한 뒤 되살립니다/); expect(edgeRemoveAsk('edge-a', 'db01', [{ name: 'DB01' }])).toMatch(/보관 중인/); expect(edgeRemoveAsk('edge-a', 'db01', [{ name: 'db02' }, null])).not.toMatch(/보관/); expect(edgeRemoveAsk('edge-a', 'db01')).not.toMatch(/보관/);
  });
});
