// 랙 실장도 — 2026-12-22 71회차 W 축의 화면 쪽 회귀(설정 › 베어메탈 성능 › 서버 등록).
//   R71W-5(7b 부터): 적용 중에 다른 파일을 고르면, 늦게 온 앞 파일의 적용 결과가 새 파일의 분석을 지우고 파일 이름 없이 '적용했습니다' 로 덮었다 — 고르지 않은 파일이 적용된 것으로 읽혔다.
//   R71W-6(시험 공백): 공통 계정 저장 뒤 사본 대수 문구(R71M-1)가 화면 안에 있어 어느 시험도 보지 않았다.
//   관찰: 되살리는 동안 단추가 잠기지 않아, 두 번 누르면 되살아났는데 '되살리지 못했습니다' 가 마지막 말이 됐다.
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { accountSavedText, applyResultText } from './bmOnboardText.js';
import { EdgeReceived, HeldList, PickBar } from './BmOnboardPanel.jsx';

const find = (n, type, out = []) => { if (Array.isArray(n)) n.forEach((x) => find(x, type, out)); else if (n && typeof n === 'object') { if (n.type === type) out.push(n); find(n.props?.children, type, out); } return out; };
const src = fs.readFileSync(path.join(import.meta.dirname, 'BmOnboardPanel.jsx'), 'utf8');

describe('R71W-5 적용 중에는 다른 파일을 고르지 않는다', () => {
  it('적용하는 동안 파일 고르기가 잠기고, 끝나면 풀린다', () => {
    const onPick = vi.fn(); const input = (o) => find(PickBar({ onPick, ...o }), 'input')[0]; const label = (o) => find(PickBar({ onPick, ...o }), 'label')[0];
    expect(input({ busy: true }).props.disabled).toBe(true); expect(label({ busy: true }).props.className).toMatch(/bmob-off/);
    expect(input({ busy: false }).props.disabled).toBe(false); expect(label({}).props.className).not.toMatch(/bmob-off/);
    input({}).props.onChange('ev'); expect(onPick).toHaveBeenCalledWith('ev');
    expect(renderToStaticMarkup(<PickBar file={{ name: 'a.csv' }} />)).toMatch(/>a\.csv</);
    expect(fs.readFileSync(path.join(import.meta.dirname, 'bmOnboard.css'), 'utf8')).toMatch(/\.bmob-off\s*\{\s*opacity:/);
  });
  it('결과 · 실패가 어느 파일의 것인지 말한다', () => {
    const applied = { os: 0, idrac: 1, edge: 0, removed: 0 };
    expect(applyResultText({ ok: true, applied }, 'a.csv').text).toMatch(/^적용했습니다\(a\.csv\) — OS 0 · iDRAC 1/); expect(applyResultText({ ok: true, applied }).text).toMatch(/^적용했습니다 — OS 0/);
    expect(src.match(/적용하지 못했습니다\(\$\{file\.name\}\)/g)).toHaveLength(1); expect(src.match(/msg: applyFailText\(file\.name, e\)/g)).toHaveLength(1);
  });
  it('배선 — 잠금은 적용 상태 그대로 · 고르는 창을 미리 열어 두었어도 막는다 · 실패해도 푼다', () => {
    expect(src).toMatch(/<PickBar file=\{file\} busy=\{ap\.busy\} onPick=\{pick\} \/>/); expect(src).toMatch(/if \(!fl \|\| applying\.current\) return;/);
    expect(src).toMatch(/applying\.current = true; setAp\(\{ busy: true/); expect(src).toMatch(/finally \{ applying\.current = false; \}/);
    expect(src.match(/type="file"/g)).toHaveLength(1);
  });
});

describe('R71W-6 공통 계정 저장 결과', () => {
  const acc = { ok: true, account: { name: 'idB' } };
  it('다시 복사할 대수와 따로 바꾼 대수를 각각 말하고, 다시 적용할 것이 있을 때만 주의 색이다', () => {
    const both = accountSavedText({ ...acc, copiesStale: 3, copiesOwn: 2 });
    expect(both.text).toMatch(/^저장했습니다 — idB · iDRAC 3대에 이 계정과 다른 비밀번호 사본이 있습니다 — .*다시 적용해야.* · iDRAC 2대는 이 계정과 따로 바꾼 비밀번호라 그대로 둡니다$/); expect(both.tone).toBe('warn');
    expect(accountSavedText({ ...acc, copiesStale: 1 })).toMatchObject({ tone: 'warn' }); expect(accountSavedText({ ...acc, copiesStale: 1 }).text).not.toMatch(/따로 바꾼/);
    expect(accountSavedText({ ...acc, copiesOwn: 1 })).toEqual({ tone: 'ok', text: '저장했습니다 — idB · iDRAC 1대는 이 계정과 따로 바꾼 비밀번호라 그대로 둡니다' });
    for (const o of [{}, { copiesStale: 0, copiesOwn: 0 }, { copiesStale: null, copiesOwn: undefined }]) expect(accountSavedText({ ...acc, ...o })).toEqual({ tone: 'ok', text: '저장했습니다 — idB' });
  });
  it('잇지 않은 비밀을 말한다 · 화면이 이 함수를 쓴다', () => {
    expect(accountSavedText({ ...acc, droppedSecrets: ['password'] })).toEqual({ tone: 'warn', text: '저장했습니다 — idB (법인 · 계정명이 바뀌어 잇지 않았습니다: 비밀번호 — 다시 입력하세요)' });   // 서버가 보내는 값은 칸 이름이다(72회차 R72M-2 — 예전 시험은 서버가 보내지 않는 글자를 넣었다)
    expect(src).toMatch(/setMsg\(accountSavedText\(r\)\);/); expect(src).not.toMatch(/copiesStale/);
  });
});

describe('관찰로 고친 것', () => {
  it('되살리는 중인 서버의 단추만 잠근다', () => {
    const held = ['s1', 's2'].map((name) => ({ name, agent: 'edge-a', at: Date.now(), os: true, idrac: false, onRow: false }));
    expect(find(HeldList({ held, busy: new Set(['s2']), onRestore: () => {} }), 'button').map((b) => b.props.disabled)).toEqual([false, true]);
    expect(find(HeldList({ held, onRestore: () => {} }), 'button').map((b) => b.props.disabled)).toEqual([false, false]);
    expect(src).toMatch(/setBusy\(\(s\) => busyNames\(s, name, true\)\);\s*const m = await restoreHeldFlow\([^\n]*\n\s*setBusy\(\(s\) => busyNames\(s, name, false\)\);/);
  });
  it('거부한 행 — 전에 받은 등록은 남아 있다고 말한다', () => {
    expect(renderToStaticMarkup(<EdgeReceived r={{ at: Date.now(), applied: 0, rejected: 1, removed: 0, rejects: [{ name: 's2', corp: 'vcE', reason: 'x' }] }} />)).toMatch(/등록 · 갱신하지 않았습니다\(전에 받은 등록이 있으면 그대로입니다\)/);
  });
});
