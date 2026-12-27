// 랙 실장도 — 2026-12-23 77회차 W 축의 화면 쪽 회귀(비밀번호 일괄 변경).
//   R77W-4(v3.92 부터): 고른 서버만 점검하면 체크 칸은 사라지는데 단추는 ‘고른 2대’ 그대로였다(풀 수도 없고, 누르면 0대).   R77W-5(v3.92 부터): 사전 점검을 통과한 서버가 0대인데 '새 값을 만드세요' 라고 했다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { canPrecheck, canRetry, candsHint, closedLeftText, heldText, nextHint, pickedFor } from './pwrotate/pwText.js';

const run = fs.readFileSync(path.join(import.meta.dirname, 'pwrotate/PwRun.jsx'), 'utf8');
const row = (key, rawState, prechecked = false, preState = '', o = {}) => ({ key, rawState, prechecked, preState, state: rawState === 'pending' && preState && preState !== 'pending' ? preState : rawState, reason: '', ...o });

describe('R77W-4 고른 서버의 수', () => {
  const rows = [row('새것', 'pending'), row('통과', 'pending', true, 'pending'), row('안맞음', 'pending', true, 'mismatch'), row('닿지못함', 'unreachable', true, 'pending'), row('바뀜', 'changed', true, 'pending'), row('빠짐', 'excluded', true, 'pending', { reason: 'endpoint-moved' }), row('다른회차', 'excluded', false, '', { reason: 'in-other-op' }), row('통로없음', 'excluded', false, '', { reason: 'no-channel' })];
  const all = new Set([...rows.map((r) => r.key), '사라진서버']);
  it('단추마다 지금 그 단추로 할 수 있는 서버만 센다', () => { expect(pickedFor(rows, all, canPrecheck)).toEqual(['새것', '안맞음']); expect(pickedFor(rows, all, canRetry)).toEqual(['닿지못함', '빠짐', '다른회차']); });
  it('고르지 않은 것 · 목록을 아직 못 받은 것은 0대다', () => { expect(pickedFor(rows, new Set(['새것']), canRetry)).toEqual([]); expect(pickedFor(rows, new Set(), canPrecheck)).toEqual([]); expect(pickedFor(null, all, canPrecheck)).toEqual([]); });
  it('화면이 이 셈을 쓴다 — 고를 수 있는 행 = 두 단추 가운데 하나라도 되는 행', () => {
    expect(run).toContain('const preKeys = pickedFor(rows, picked, canPrecheck); const retryKeys = pickedFor(rows, picked, canRetry);'); expect(run).toContain("{ keys: preKeys }"); expect(run).toContain('고른 {preKeys.length}대만'); expect(run).toContain("{ keys: retryKeys }"); expect(run).toContain('disabled={!!act.busy || !retryKeys.length}'); expect(run).toContain('고른 {retryKeys.length}대 다시 대기로');
    expect(run).toContain('{canRetry(r) || canPrecheck(r) ? <input type="checkbox"'); expect(run).not.toMatch(/picked\.size|\[\.\.\.picked\]/);
  });
});

describe('R77W-5 사전 점검을 통과한 서버가 없을 때', () => {
  const op = { status: 'idle', phase: 'prechecked', summary: { by: { pending: 3 } } };
  it('할 수 없는 일을 시키지 않는다 — 원인을 고치고 다시 점검하거나, 후보가 틀렸으면 새 회차', () => { const t = nextHint({ ...op, ready: 0 }); expect(t).toMatch(/^사전 점검을 통과한 서버가 없습니다/); expect(t).toMatch(/다시 점검/); expect(t).toMatch(/새 회차/); expect(t).not.toMatch(/새 값을 만드세요/); });
  it('한 대라도 통과했으면 새 값 만들기 · 수를 모르면 단정하지 않는다', () => { for (const ready of [1, undefined]) expect(nextHint({ ...op, ready })).toMatch(/^새 값을 만드세요/); });
  it('통과할 서버가 없는 까닭이 실패가 아니면 그렇게 말하지 않는다 — 전부 이미 끝났으면 닫기, 일부만 걸렸으면 나머지라고', () => {
    const at = (by, o = {}) => nextHint({ ...op, ready: 0, summary: { by }, ...o }); expect(at({ skipped: 3 })).toBe('모든 서버를 처리했습니다 — 회차를 닫으세요.'); expect(at({ skipped: 2, mismatch: 1 })).toMatch(/^나머지 서버는 사전 점검을 통과하지 못했습니다/);
    for (const k of ['pending', 'mismatch', 'unreachable', 'failed', 'excluded']) expect(at({ [k]: 1 }), k).toMatch(/^사전 점검을 통과한 서버가 없습니다/);
  });
  it('다른 단계의 안내는 그대로다', () => { expect(nextHint({ ...op, phase: 'created', ready: 0 })).toMatch(/^사전 점검을 돌리세요/); expect(nextHint({ ...op, phase: 'planned', ready: 0 })).toMatch(/^시험 변경을/); });
});

describe('대기 서버가 없는 회차의 안내', () => {
  const op = { status: 'idle', phase: 'created', ready: 0, waiting: 0, backable: 1234, summary: { by: { excluded: 1234 } } };
  it('점검할 서버가 없으면 사전 점검을 시키지 않는다 — 뺀 서버를 다시 넣는 길을 말하고, 그 길도 없으면 닫으라고 한다', () => {
    expect(nextHint(op)).toMatch(/^점검할 서버가 없습니다 — 뺀 1,234대는 까닭\(.*\)이 풀린 뒤 표에서 골라 ‘다시 대기로’ 를 누르세요\.$/);
    expect(nextHint({ ...op, backable: 0 })).toMatch(/^점검할 서버가 없습니다 — .*닫으세요\.$/); expect(nextHint({ ...op, backable: 0 })).not.toMatch(/다시 대기로/);
    for (const waiting of [1, undefined]) expect(nextHint({ ...op, waiting })).toMatch(/^사전 점검을 돌리세요/);   // 수를 모르면(옛 응답) 예전 안내
  });
  it('점검한 뒤 · 새 값을 만든 뒤 모두 빠져도 거절될 단추를 시키지 않는다', () => {
    expect(nextHint({ ...op, phase: 'prechecked' })).toMatch(/^지금 새 값을 만들 서버가 없습니다 — 뺀 1,234대는/);
    const planned = { ...op, phase: 'planned' }; expect(nextHint(planned, true)).toMatch(/^지금 새 값을 만들 서버가 없습니다 — 뺀 1,234대는/); expect(nextHint(planned, false)).toMatch(/^시험 변경을 시작하세요/);
    expect(nextHint({ ...planned, waiting: 2, summary: { by: { pending: 2 } } }, true)).toMatch(/^대기 서버가 있지만/);
  });
  it('다 돌고 나서 뺀 서버가 남았으면 ‘모든 서버를 처리했습니다’ 라고 하지 않는다', () => {
    const going = { ...op, phase: 'running' }; expect(nextHint(going)).toMatch(/^대기 서버는 없습니다 — 뺀 1,234대는 .* 그대로 두려면 회차를 닫으세요\.$/); expect(nextHint({ ...going, backable: 0 })).toBe('모든 서버를 처리했습니다 — 회차를 닫으세요.');
  });
  it('취소를 눌렀는데 그사이 변경을 보냈으면 취소했다고 하지 않는다', () => { expect(run).toMatch(/cancel && x\.cancelled !== false \? '회차를 취소했습니다\.'/); expect(run).toContain('그사이 서버에 변경을 보내 취소가 아니라 닫기로 끝냈습니다'); });
});

describe('R77W-1 다른 회차가 잡은 서버', () => {
  const op = { status: 'idle', phase: 'prechecked', summary: { by: { pending: 3 } } }; const held = { servers: 1234, by: ['‘첫째’'], ops: 1 };
  it('서버가 준 회차 이름(따옴표 포함)을 그대로 말하고 할 일을 적는다 — 없으면 말하지 않는다', () => {
    const t = heldText(held); expect(t).toMatch(/^1,234대는 다른 회차\(‘첫째’\)가 보낸 새 비밀번호의 결과를 아직 모릅니다/); expect(t).toMatch(/그 회차에서 먼저 검증하거나 ‘미변경으로…’ 로 정리한 뒤/); expect(t).not.toMatch(/‘‘|’’|`|undefined/);
    expect(heldText({ servers: 5, by: ['‘가’', '‘나’', '‘다’'], ops: 7 })).toContain('(‘가’ · ‘나’ · ‘다’ 외 4개)'); expect(heldText({ servers: 2, by: [], ops: 1 })).toMatch(/^2대는 다른 회차가 보낸/); for (const none of [undefined, null, {}, { servers: 0, by: [], ops: 0 }]) expect(heldText(none)).toBe('');
  });
  it('지금 할 일 — 만들 서버가 하나도 없으면 후보가 틀렸다고 하지 않고 그 회차를 말한다 · 만들 수 있는 서버가 있으면 둘 다 · 단계가 지난 뒤에도 · 닫은 회차는 말하지 않는다', () => {
    const none = nextHint({ ...op, ready: 0, held }); expect(none).toMatch(/^지금 새 값을 만들 서버가 없습니다\. 1,234대는/); expect(none).not.toMatch(/후보/); expect(nextHint({ ...op, ready: 2, held })).toMatch(/^새 값을 만드세요 .*1,234대는 다른 회차/);
    expect(nextHint({ ...op, phase: 'running', held }, true)).toMatch(/^대기 서버가 있지만 .*1,234대는/); expect(nextHint({ ...op, status: 'done', held })).toBe('닫은 회차입니다.');
  });
});

describe('보낸 뒤 결과를 모르는 서버 · 다른 회차가 잡은 서버의 안내', () => {
  const op = { status: 'idle', phase: 'running', summary: { by: { sent: 1234, pending: 5 }, attention: 1234 } };
  it('결과를 모르는 서버가 있으면 다음 단계를 시작할 수 있다고 하지 않는다 — 누를 단추와, 그래도 안 되면 할 일을 말한다', () => {
    const t = nextHint(op); expect(t).toMatch(/^결과를 모르는 서버가 1,234대 있습니다 — ‘결과 모르는 서버 검증’ 을 누르세요\./); expect(t).toMatch(/‘미변경으로…’ 로 정리하세요\(그 전에는 다음 단계를 시작할 수 없습니다\)\.$/); expect(nextHint(op, true)).toBe(t);
    expect(nextHint({ ...op, summary: { by: { sent: 1 }, attention: 1 } })).toMatch(/로 정리하세요\.$/); expect(nextHint({ ...op, summary: { by: { pending: 5 }, attention: 0 } })).toMatch(/^다음 단계를 시작할 수 있습니다/);
  });
  it('이 회차가 놓은 서버를 다른 회차가 잡았다 — 점검할 수 없다고 말하고 고르지 못하게 한다', () => {
    const none = nextHint({ status: 'idle', phase: 'prechecked', ready: 0, waiting: 2, taken: 1234, summary: { by: { pending: 2 } } }); expect(none).toMatch(/^지금 새 값을 만들 서버가 없습니다\. 1,234대는 다른 회차가 잡고 있습니다 — 그 회차가 끝난 뒤 다시 점검하세요\.$/);
    const r = row('놓은서버', 'pending', true, 'excluded'); expect(canPrecheck(r)).toBe(true); expect(canPrecheck({ ...r, taken: true })).toBe(false);
  });
  it('누른 결과의 글 — 이미 닫은 회차를 또 닫으면 바꾼 것이 없다고 · 다시 대기로에서 다른 회차가 잡은 서버는 그대로 둔다고 말한다', () => {
    expect(run).toContain("x.already ? `이미 ${x.cancelled ? '취소한' : '닫은'} 회차입니다 — 바꾼 것은 없습니다.`"); expect(run).toContain("${x.held ? ` 다른 회차가 잡고 있는 ${x.held}대는 그대로 둡니다.` : ''}");
  });
});

describe('R77W-1 닫은 회차에 남은 서버', () => {
  const srv = fs.readFileSync(path.join(import.meta.dirname, '../../../../server/src/pwrotate/ops.js'), 'utf8'); const set = (n) => [...new RegExp(`${n} = Object\\.freeze\\(\\[([^\\]]*)\\]`).exec(srv)[1].matchAll(/'([a-z-]+)'/g)].map((m) => m[1]).sort();
  it('셈이 서버의 두 묶음과 같다 — 결과 모름(검증할 수 있는 것) · 정리해야 하는 것 전부', () => {
    expect(run).toContain("const unknownLeft = (s.by?.sent || 0) + (s.by?.['verify-pending'] || 0); const left = unknownLeft + (s.by?.check || 0) + (s.by?.reverted || 0);"); expect(set('CLOSE_UNKNOWN_STATES')).toEqual(['sent', 'verify-pending']); expect(set('CLOSE_LEFT_STATES')).toEqual(['check', 'reverted', 'sent', 'verify-pending']);
  });
  it('‘다른 회차가 바꾸지 않는다’ 는 이 회차가 실제로 잡고 있는 서버에만 말한다 · 나머지는 새 회차에서 바꿀 수 있다고 · 검증 단추가 없으면 누르라고 하지 않는다', () => {
    const only = closedLeftText({ left: 1200, holds: 1200, unknown: 1200 }); expect(only).toMatch(/^결과를 모르거나 확인이 필요한 채로 닫은 서버가 1,200대 있습니다\. 정리하기 전에는 다른 회차가 비밀번호를 바꾸지 않습니다 — ‘결과 모르는 서버 검증’ 을 누르거나, /); expect(only).not.toMatch(/나머지|새 회차/);
    expect(closedLeftText({ left: 1, holds: 1, unknown: 0 })).not.toMatch(/결과 모르는 서버 검증/); const free = closedLeftText({ left: 2, holds: 0 }); expect(free).toMatch(/2대 있습니다\. 서버에서 직접 확인하세요 — 비밀번호는 새 회차에서 바꿀 수 있습니다\.$/); expect(free).not.toMatch(/바꾸지 않습니다/);
    const mix = closedLeftText({ left: 5, holds: 2, unknown: 2 }); expect(mix).toMatch(/그 가운데 2대는 정리하기 전에는/); expect(mix).toMatch(/나머지 3대는 서버에서 직접 확인하세요/); expect(closedLeftText({ left: 0 })).toBe(''); expect(closedLeftText({ left: 1, holds: 9 })).not.toMatch(/나머지|-\d/);
    expect(run).toContain('closedLeftText({ left, holds: op.holds, unknown: unknownLeft + (op.recheck || 0) })');   // recheck = ‘확인 필요’ 지만 아직 모르는 계정이 남은 서버(서버 `ops.unseenChecks`)
  });
  it('닫기 확인 창 — 결과를 모르는 서버에 들어갈 때 쓴 후보 값은 남긴다고 말한다 · 남길 것이 없으면 말하지 않는다', () => { expect(candsHint(1500)).toMatch(/1,500개는 그 서버를 정리할 때까지 남깁니다$/); for (const none of [0, undefined, null]) expect(candsHint(none)).toBe('이 회차에 넣은 후보 값'); expect(run.match(/hint: candsHint\(pv\.keptCandidates\)/g)).toHaveLength(2); });
  it('닫은 뒤에도 정리할 길이 있다 — 안내 · 검증 단추 · 줄마다 ‘미변경으로…’ (돌고 있을 때만 감춘다)', () => {
    const closed = run.slice(run.indexOf('{left ? <Note')); expect(run.split('{left ? <Note')).toHaveLength(2); expect(closed.slice(0, 900)).toContain('{unknownLeft || op.recheck ? verifyBtn : null}'); expect(run.match(/\{verifyBtn\}|\? verifyBtn :/g)).toHaveLength(2);
    expect(run).toContain("{!running && ['sent', 'check', 'verify-pending', 'reverted'].includes(r.rawState)"); expect(run).not.toContain("{idle && ['sent'");
  });
});
