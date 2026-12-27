// 랙 실장도 — 2026-12-23 75회차 W 축의 화면 쪽 회귀.
//   R75W-1: 저절로 되살린 목록이 '모두 감사 로그에 있습니다' 라고 했는데 앞 20대만 있었고, 사람이 고쳐야 할 서버가 뒤에 있으면 수로만 말했다.   R75W-5: 인증 정지 안내대로 다시 스캔하면 CSV 로 등록한 서버는 풀리지 않고 한 대 더 등록된다.
//   R75W-6: 'OS 등록 모호' 의 첫째 원인(같은 법인에 이름이 같은 등록 둘)은 corp 를 적어도 풀리지 않는다.   R75W-7: 74회차가 고친 안내를 되돌려도 통과하던 문구들.   R75L-2: 단계가 뺀 서버도 다시 대기로.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { MISS_REASON_TEXT, autoRestoredLines, restoredText } from './bmOnboardText.js';
import { missingFootnotes } from './bmUsageText.js';
import { WHY_TEXT } from './bmFolders/whyText.js';
import { IPV4_NONCANON_NOTE } from './bmFolders/hwText.js';
import { OS_ISSUE_TEXT } from './bmKeyOverlapText.js';
import { canRetry, nextHint } from './pwrotate/pwText.js';
import { NO_PATH_REASON } from '../../../../server/src/bmusage/targets.js';

const src = (f) => fs.readFileSync(path.join(import.meta.dirname, f), 'utf8');
const now = Date.now(); const x = (name, o = {}) => ({ name, agent: 'edge-a', at: now - 120_000, os: 1, idrac: 1, skipped: 0, inheritAsleep: 0, twins: 0, ...o });

describe('R75W-1 저절로 되살린 서버의 목록', () => {
  it('사람이 할 일이 있는 서버부터 — 같은 무리 안에서는 새것부터', () => {
    const l = [...Array.from({ length: 7 }, (_, i) => x(`ok${i}`)), x('same', { twins: 1 }), x('skip', { os: 0, idrac: 0, skipped: 1 }), x('again', { inheritAsleep: 3 })];
    const t = autoRestoredLines(l, now); expect(t.map((s) => /— ([a-z]+\d?)(?= 은|\(|$)/.exec(s)?.[1])).toEqual(['same', 'skip', 'again', 'ok0', 'ok1', undefined]); expect(t[5]).toBe('그 밖에 5대(모두 감사 로그에 있습니다)'); expect(l[0].name).toBe('ok0');
    expect(autoRestoredLines(Array.from({ length: 8 }, (_, i) => x(`t${i}`, { twins: 1 })), now)[5]).toBe('그 밖에 3대(그중 확인할 것 3대 — 모두 감사 로그에 있습니다)');
  });
  it('다시 승인할 대수는 다시 승인할 대수다', () => { expect(restoredText('s', { os: 1, skipped: 2, inheritAsleep: 3 })).toMatch(/접속하던 3대는/); });
});

describe('R75W-5 인증 실패로 멈춘 서버의 안내', () => {
  it('CSV 로 등록한 서버와 대역 스캔으로 등록한 서버의 길을 가른다', () => {
    expect(src('BaremetalBoard.jsx')).toContain('CSV · Excel 로 등록한 서버는 베어메탈 사용률 › 설정 › CSV · Excel 로 서버 등록에서 idrac_cred(공통 계정)를 고쳐 올리고, 대역 스캔으로 등록한 서버는 설정 › iDRAC 서버 등록에서 맞는 계정으로 다시 스캔하면');
    const a = src('../IdracAdmin.jsx'); expect(a).toMatch(/대역 스캔으로 등록한 서버는 아래 스캔 대역에서 계정·비밀번호를 고치고 다시 스캔하면/); expect(a).toMatch(/CSV · Excel 로 등록한 서버는 스캔하면 같은 장비가 하나 더 등록되니, .*idrac_cred\(공통 계정\)를 적어 올리세요/);
  });
});

describe('R75W-6 · W-7 되는 길로 안내한다', () => {
  it('OS 등록 모호 — 법인이 비었으면 corp · 같은 법인에 같은 이름이 여럿이면 한쪽을 지우거나 이름을 바꾼다', () => {
    const all = [NO_PATH_REASON['os-ambiguous'], MISS_REASON_TEXT['os-ambiguous'], WHY_TEXT['os-ambiguous'].a, OS_ISSUE_TEXT['os-ambiguous'].long, missingFootnotes([{ missing: ['os-ambiguous'] }]).join(' ')];
    for (const t of all) { expect(t).toMatch(/법인(이 비어 있|\s?미지정이)으?면.*corp\(법인\)를 적어 올리고, 같은 법인에 이름이 같은 등록이 여럿이면 .*베어메탈 스토리지에서 .*지우거나 이름을 바꾸/); expect(t.includes('`')).toBe(false); }
  });
  it('iDRAC 등록 없음 · 정규 표기가 아닌 주소 · 법인이 빈 등록 — 그 칸을 말한다', () => {
    expect(WHY_TEXT['no-idrac'].a).toContain('CSV · Excel 로 서버 등록에서 iDRAC 이나 OS 계정을 등록하십시오'); expect(IPV4_NONCANON_NOTE).toMatch(/CSV · Excel 로 서버 등록.*idrac_host/); expect(src('bmUsageText.js')).toMatch(/iDRAC 등록에 법인이 비어 있음 .*CSV · Excel 로 서버 등록에서 corp\(법인\)를 적어 올리세요/);
  });
  it('회차 화면의 지금 단계는 stageText 하나다', () => { expect(src('pwrotate/PwRun.jsx')).toContain('지금 단계: <b>{stageText(op)}</b>'); });
});

describe('R75L-2 다시 대기로', () => {
  it('단계가 뺀 서버(주소 · 장비가 바뀜 · 목록에 없음)도 고를 수 있다 — 사람이 뺀 서버 · 바뀐 서버 · 결과 모름은 아니다', () => {
    const can = (rawState, reason = '', state = rawState) => canRetry({ rawState, state, reason });
    expect([can('excluded', 'endpoint-moved'), can('excluded', 'target-gone'), can('excluded', 'in-other-op'), can('unreachable'), can('failed'), can('mismatch')]).toEqual(Array(6).fill(true));   // 77회차: 점검이 안 맞았을 뿐인 대기 서버는 이미 대기다
    expect([can('excluded', 'no-combo'), can('excluded'), can('changed'), can('sent'), can('check'), can('pending'), can('running'), can('skipped', 'endpoint-moved'), can('pending', '', 'unreachable'), can('pending', '', 'mismatch')]).toEqual(Array(10).fill(false));
    const run = src('pwrotate/PwRun.jsx'); expect(run).toMatch(/canRetry\(/); expect(run).not.toMatch(/\['unreachable', 'failed', 'mismatch'\]/);
  });
});

describe('R75M-2 다시 대기로 돌린 서버만 남은 회차', () => {
  it('지금 넣을 수 있는 서버가 없으면 시작할 수 있다고 하지 않고 먼저 할 일을 말한다', () => {
    const op = { status: 'idle', phase: 'wave', summary: { by: { pending: 1 }, attention: 0 } };
    expect(nextHint(op)).toMatch(/^다음 단계를 시작할 수 있습니다/); expect(nextHint(op, true)).toMatch(/넣을 수 있는 서버는 없습니다 — ② 사전 점검을 통과하고 ③ 새 값이 만들어진 서버만/);
    expect(nextHint({ ...op, summary: { by: {}, attention: 0 } }, true)).toBe('모든 서버를 처리했습니다 — 회차를 닫으세요.');   // 대기가 없으면 전과 같다
    expect(nextHint({ ...op, summary: { by: {}, attention: 2 } }, true)).toMatch(/^대기 서버는 없습니다/); expect(nextHint({ ...op, running: true }, true)).toMatch(/^돌고 있습니다/);
    // 화면은 미리보기를 받은 뒤에만 말한다(계산 중 · 실패 · 법인을 골라 0대인 것은 '없다' 가 아니다)
    expect(src('pwrotate/PwRun.jsx')).toContain('nextHint(op, !!preview && !preview.error && !preview.count && !corpSel.size)');
  });
});
