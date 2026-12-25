import React from 'react';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import * as V from './targetView.js';
import AccountForm, { DeleteBox, bringIn, targetOf } from './AccountForm.jsx';
import MembersBar, { MembersForm } from './MembersBar.jsx';
import TargetPanel from './TargetPanel.jsx';

const CATALOG = [{ id: 'bm-usage', label: '사용률' }, { id: 'bm-storage', label: '스토리지' }, { id: 'server-info', label: '서버 정보' }, { id: 'server-cmd', label: '서버 명령 실행', explicit: true }];
const NAMES = { 'bm-linux': '베어메탈 Linux', 'k-db': 'DB 서버' };
const text = { corpName: (c) => (c === 'kr' ? '한국' : c), kindName: (k) => NAMES[k] || k, catalog: CATALOG };
const head = { ref: 'bm:s1', name: 'kr-db-014', addr: '192.0.2.14:22', corp: 'kr', kind: 'k-db', base: 'bm-linux', os: 'linux', edge: '', canTest: true, expectAddr: 'A', expectKey: 'K' };
const row = (x = {}) => ({ ...head, level: 'base', who: 'svc_mon', acct: 'kv_1', auth: 'password', state: 'ok', ...x });

describe('대상 하나 — 고르는 순서와 까닭', () => {
  const t = { ...head, steps: [
    { n: 1, level: 'target', who: 'root', auth: 'password', features: ['server-cmd'], state: 'ok', use: 'part' },
    { n: 2, level: 'kind', label: 'DB 서버', who: 'svc_db', auth: 'password', features: ['bm-usage', 'bm-storage', 'server-cmd'], state: 'ok', use: 'part' },
    { n: 3, level: 'group', label: 'vCenter A', os: 'linux', who: '', use: 'none' }, { n: 3, level: 'group', label: 'vCenter A', os: '', who: '', use: 'none' },
    { n: 4, level: 'base', label: '베어메탈 Linux', who: 'svc_mon', auth: 'ssh-key', use: 'hidden' },
  ] };
  it('시안의 줄 그대로 — 전용(일부 기능에만) · 물려받은 나머지 기능 · 가려진 줄은 번호를 말한다', () => {
    expect(V.headText(t, text)).toBe('kr-db-014 · 한국 · DB 서버(베어메탈 Linux) · 192.0.2.14:22');
    const { rows, empty } = V.stepRows(t, text);
    expect(rows.map((r) => [r.n, r.off, r.who, r.chip, r.text])).toEqual([
      [1, false, 'root', '확인됨', '대상 전용 · 비밀번호 · 서버 명령 실행에만'],
      [2, false, 'svc_db', '확인됨', '한국 › DB 서버 · 비밀번호 · 사용률 · 스토리지'],
      [4, true, 'svc_mon', '가려짐', '한국 › 베어메탈 Linux — 더 좁은 2번이 있어 쓰이지 않음'],
    ]);
    expect(empty).toEqual(['3 묶음 vCenter A']);
    expect(V.stepRows({ ...head, ref: 'network:1', steps: [{ n: 1, level: 'target', who: 'm', auth: 'token', use: 'used', state: 'ok' }, { n: 3, level: 'group', label: '', use: 'none', why: '장비마다 하나씩' }] }, text)).toMatchObject({ rows: [{ text: '대상 전용 · API 토큰' }], empty: ['3 묶음(장비마다 하나씩)'] });
    expect(V.stepRows({ ...head, steps: [{ n: 3, level: 'group', label: 'A', os: 'linux', who: 'a', use: 'used', state: 'ok' }, { n: 3, level: 'group', label: 'A', os: '', use: 'none' }] }, text).empty).toEqual([]);
  });
  it('일부 기능만 맡은 전용 계정은 뒤 단계를 가린다고 말하지 않는다 · 같은 단계는 OS 별이 먼저', () => {
    const r = V.stepRows({ ...head, steps: [{ n: 1, level: 'target', who: 'root', auth: 'password', features: ['server-cmd'], state: 'ok', use: 'part' }, { n: 4, level: 'base', label: 'B', who: 'x', use: 'hidden', why: '' }] }, text).rows[1];
    expect(r.text).toBe('한국 › B — 쓰이지 않음');
    const g = V.stepRows({ ...head, steps: [{ n: 3, level: 'group', label: 'A', os: 'linux', who: 'a', state: 'ok', use: 'used' }, { n: 3, level: 'group', label: 'A', os: '', who: 'b', use: 'hidden' }] }, text).rows[1]; expect(g.text).toContain('OS 별 계정이 먼저');
  });
  it('승인 대기 · 못 읽은 단계 · 엣지가 수집하는 서버', () => {
    const w = V.stepRows({ ...head, steps: [{ n: 4, level: 'base', label: 'B', who: 'svc', auth: 'ssh-key', keyName: 'k1', state: 'pending', use: 'wait', why: '아직 승인하지 않은 서버입니다' }] }, text).rows[0];
    expect(w).toMatchObject({ chip: '승인 대기', off: true, text: '한국 › B · SSH 키 · 키 k1', why: '아직 승인하지 않은 서버입니다' });
    expect(V.stepRows({ ...head, steps: [{ n: 2, level: 'kind', label: 'k-x', who: '', use: 'issue', why: '못 읽음' }] }, text).rows[0]).toMatchObject({ chip: '모름', who: '—', why: '못 읽음' });
    expect(V.stepRows({ ...head, edge: 'e1', steps: [{ n: 4, level: 'base', label: 'B', who: 'svc', use: 'hidden' }] }, text).rows[0].text).toContain('엣지가 수집');
  });
  it('제한 없는 계정 — 전용은 모든 기능 · 물려받은 계정은 직접 켜야 하는 기능을 뺀다 · 베어메탈이 아니면 기능을 말하지 않는다', () => {
    const f = (x) => V.stepRows({ ...head, ...x, steps: [{ n: 1, level: 'target', who: 'r', auth: 'password', features: null, state: 'ok', use: 'used', ...x.step }] }, text).rows[0].text;
    expect(f({ step: {} })).toBe('대상 전용 · 비밀번호 · 모든 기능'); expect(f({ step: { level: 'base', label: 'B' } })).toBe('한국 › B · 비밀번호 · 사용률 · 스토리지 · 서버 정보'); expect(f({ ref: 'vm:1', step: {} })).toBe('대상 전용 · 비밀번호');
  });
  it('구분을 찾지 못한 대상 · 빈 응답', () => { expect(V.kindTitle({ kind: 'bm-linux', base: 'bm-linux', kindMissing: 'k-old' }, text.kindName)).toContain('k-old'); expect(V.stepRows(null, text)).toEqual({ rows: [], empty: [] }); });
  it('전용 계정 넣기의 처음 값 — 이미 있으면 이름 · 인증 · 기능을 채운다(값은 없다)', () => {
    expect(V.ownPrefill({ ...head, lines: [row()] })).toEqual({ scope: 'target', ref: 'bm:s1', name: 'kr-db-014', corp: 'kr', kind: 'k-db' });
    const p = V.ownPrefill({ ...head, lines: [row({ level: 'target', who: 'root', features: ['server-cmd'], acct: 'own:s1' }), row()] }); expect(p.account).toMatchObject({ level: 'target', who: 'root', auth: 'password', features: ['server-cmd'] }); expect('sharedName' in p.account).toBe(false);
    expect(V.ownPrefill({ ...head, expectAddr: 'A', rev: 'r1', lines: [row({ level: 'target', who: 'root' })] })).toMatchObject({ expectAddr: 'A', rev: 'r1' });
  });
});

describe('접속 시험 — 한 대씩 · 계정마다 한 번 · 거부되면 그 계정의 나머지는 보내지 않는다', () => {
  const sender = (map) => { const sent = []; let live = 0; let most = 0; const f = async (b) => { sent.push(b.ref); live += 1; most = Math.max(most, live); await new Promise((r) => setTimeout(r, 1)); live -= 1; const r = map[b.ref]; if (r instanceof Error) throw r; return r; }; return { f, sent, most: () => most }; };
  const ok = { ok: true, connected: true, kind: 'ok' }; const rej = { ok: true, connected: false, kind: 'auth-rejected', reason: '로그인이 거부됐습니다' };
  it('같은 공통 계정은 거부 뒤에 멈추고 다른 계정은 이어 간다', async () => {
    const rows = [row({ ref: 'bm:1', name: 'a' }), row({ ref: 'bm:2', name: 'b' }), row({ ref: 'bm:3', name: 'c' }), row({ ref: 'bm:4', name: 'd', acct: 'kv_2' }), row({ ref: 'bm:5', name: 'e', level: 'target', acct: 'own:5' })];
    const s = sender({ 'bm:1': ok, 'bm:2': rej, 'bm:3': ok, 'bm:4': ok, 'bm:5': rej }); const steps = [];
    const done = await V.runTests(V.testPlan(rows), s.f, { onStep: (d) => steps.push(d.length) });
    expect(s.sent).toEqual(['bm:1', 'bm:2', 'bm:4', 'bm:5']); expect(s.most()).toBe(1); expect(steps).toEqual([1, 2, 3, 4, 5]);
    expect(done[2].result).toMatchObject({ kind: 'held', connected: false }); expect(done[2].result.reason).toBe('같은 계정이 b 에서 거부되어 보내지 않았습니다(계정 잠금 방지).'); expect(V.testSummary(done)).toMatchObject({ ok: 2, bad: 2, held: 1, tone: 'bad' }); expect(V.testSummary(done).text).toBe('접속됨 2 · 실패 2 · 보내지 않음 1');
  });
  it('이미 정지된 계정 — 앞 대상이 거부했다고 말하지 않는다 · 보내지 않은 것은 실패로 세지 않는다', async () => {
    const s = sender({ 'bm:1': { ok: false, kind: 'account-stopped', reason: '정지' }, 'bm:3': { ok: false, kind: 'auth-unresolved', reason: 'r' }, 'bm:4': { ok: false, kind: 'split-missing', reason: 'r' }, 'vm:5': { ok: false, kind: 'blocked', reason: 'r' }, 'bm:7': { ok: true, connected: false, kind: 'connect', reason: 'r' } });
    const done = await V.runTests(V.testPlan([row({ ref: 'bm:1', name: 'a' }), row({ ref: 'bm:2', name: 'b' }), row({ ref: 'bm:3', acct: 'kv_3' }), row({ ref: 'bm:4', acct: 'kv_4' }), row({ ref: 'vm:5', name: 'v', level: 'group', acct: 'g' }), row({ ref: 'vm:6', level: 'group', acct: 'g' }), row({ ref: 'bm:7', acct: 'kv_7' })]), s.f);
    expect(s.sent).toEqual(['bm:1', 'bm:3', 'bm:4', 'vm:5', 'bm:7']); for (const i of [1, 5]) expect(done[i].result.reason).toBe('이 계정은 이미 정지돼 있어 보내지 않았습니다(계정 잠금 방지).'); expect(V.testSummary(done)).toMatchObject({ ok: 0, bad: 1, held: 6, unknown: 0, text: '접속됨 0 · 실패 1 · 보내지 않음 6' }); expect(V.testSummary(done.slice(0, 2)).tone).toBe('warn');
  });
  it('붙어 보는 사이 대상이 바뀌어 보내지 않은 것(slipped) — 실패가 아니라 ‘보내지 않음’ 이고, 같은 계정의 뒤 대상은 이어 간다', async () => {
    const s = sender({ 'bm:1': { ok: false, kind: 'slipped', code: 'slipped', reason: '바뀜' }, 'bm:2': ok }); const done = await V.runTests(V.testPlan([row({ ref: 'bm:1' }), row({ ref: 'bm:2' })]), s.f);
    expect(s.sent).toEqual(['bm:1', 'bm:2']); expect(V.resultText(done[0].result)).toEqual({ tone: 'muted', chip: '보내지 않음', why: '바뀜' }); expect(V.testSummary(done)).toMatchObject({ ok: 1, bad: 0, held: 1 });
  });
  it('응답을 못 받으면 거부였을 수도 있다 — 결과 모름으로 두고 그 계정을 멈춘다 · 접속만 못 한 것은 멈추지 않는다', async () => {
    const s = sender({ 'bm:1': { ok: true, connected: false, kind: 'connect', reason: '시한' }, 'bm:2': new Error('timeout'), 'bm:3': ok });
    const done = await V.runTests(V.testPlan([row({ ref: 'bm:1' }), row({ ref: 'bm:2' }), row({ ref: 'bm:3' })]), s.f); expect(s.sent).toEqual(['bm:1', 'bm:2']);
    expect(done[1].result).toMatchObject({ kind: 'unknown' }); expect(V.resultText(done[1].result).chip).toBe('결과 모름'); expect(V.testSummary(done)).toMatchObject({ bad: 1, unknown: 1, held: 1 }); expect(done[2].result.reason).toMatch(/에 보낸 결과를 몰라 보내지 않았습니다/);
  });
  it('대상만의 계정 · 전용 SSH 키는 묶지 않는다 · 공통 계정을 가리키는 전용 줄은 묶는다', async () => {
    const s = sender({ 'bm:1': rej, 'bm:2': rej, 'bm:3': rej, 'bm:4': ok });
    await V.runTests(V.testPlan([row({ ref: 'bm:1', level: 'target', auth: 'ssh-key', acct: 'key1' }), row({ ref: 'bm:2', level: 'target', auth: 'ssh-key', acct: 'key1' }), row({ ref: 'bm:3', level: 'target', acct: 'acc1' }), row({ ref: 'bm:4', level: 'target', acct: 'acc1' })]), s.f);
    expect(s.sent).toEqual(['bm:1', 'bm:2', 'bm:3']);
  });
  it('이 서버만의 비밀번호로 붙는 서버는 묶지 않는다 — 한 대가 거부해도 나머지를 멈추지 않고, 앞의 거부에도 멈추지 않는다 · 단계 줄이 그렇게 말한다', async () => {
    const s = sender({ 'bm:1': rej, 'bm:2': ok, 'bm:3': rej, 'bm:4': ok, 'bm:5': ok }); const sh = (ref, o = {}) => row({ ref, level: 'base', acct: 'kv_1', ...o });
    await V.runTests(V.testPlan([sh('bm:1', { split: 'own' }), sh('bm:2'), sh('bm:3'), sh('bm:4'), sh('bm:5', { split: 'own' })]), s.f); expect(s.sent).toEqual(['bm:1', 'bm:2', 'bm:3', 'bm:5']);
    expect(V.stepRows({ ...head, steps: [{ n: 4, level: 'base', label: 'B', who: 'svc', auth: 'password', split: 'own', state: 'ok', use: 'used' }] }, text).rows[0].text).toContain('이 서버만의 비밀번호');
  });
  it('두 줄인 대상은 두 번(전용 · 물려받은 쪽) · 같은 줄은 한 번 · which 는 베어메탈의 물려받은 쪽만', () => {
    const own = row({ level: 'target', acct: 'own:s1' }); const p = V.testPlan([own, row(), row()]); expect(p.map((x) => x.body)).toEqual([{ ref: 'bm:s1' }, { ref: 'bm:s1', which: 'shared' }]);
    expect(V.testPlan([row({ ref: 'vm:1', level: 'group', acct: 'g1' })])[0].body).toEqual({ ref: 'vm:1' });
  });
  it('엣지 · 승인 대기 · 계정 없음 · 모름은 보내지 않고 까닭을 적는다 · 사람이 멈추면 남은 것은 보내지 않는다', async () => {
    const rows = [row({ ref: 'bm:1', edge: 'e1', canTest: false }), row({ ref: 'bm:2', state: 'pending' }), row({ ref: 'bm:3', level: '', acct: '', state: 'none' }), row({ ref: 'bm:4', level: '', acct: '', state: 'unknown', why: '저장소를 읽지 못함' }), row({ ref: 'vm:5', canTest: false, level: 'group' })];
    const s = sender({}); const done = await V.runTests(V.testPlan(rows), s.f); expect(s.sent).toEqual([]); expect(done.every((x) => x.result.kind === 'skipped')).toBe(true); expect(done[0].result.reason).toContain('엣지 포탈'); expect(done[3].result.reason).toContain('저장소를 읽지 못함');
    const s2 = sender({ 'bm:1': ok, 'bm:2': ok }); let n = 0; const d2 = await V.runTests(V.testPlan([row({ ref: 'bm:1' }), row({ ref: 'bm:2' })]), s2.f, { stopped: () => n++ > 0 }); expect(s2.sent).toEqual(['bm:1']); expect(d2[1].result.reason).toContain('멈췄습니다'); expect(V.testSummary(d2, 5).text).toMatch(/^2 \/ 5 — /);
  });
  it('원인별 문구 · 모르는 코드는 서버의 까닭 · 던져진 거절도 원인을 살린다', () => {
    expect(V.resultText({ connected: true })).toEqual({ tone: 'ok', chip: '접속됨', why: '' }); expect(V.resultText({ connected: false, kind: 'hostkey', reason: 'r' })).toEqual({ tone: 'warn', chip: '호스트키 신뢰 전', why: 'r' });
    expect(V.resultText({ connected: false, kind: 'read-failed', reason: 'r' })).toMatchObject({ tone: 'warn', chip: '로그인은 됨 — 읽지 못함' }); expect(V.resultText({ connected: true, reason: '전력 값은 주지 않습니다' }).why).toBe('전력 값은 주지 않습니다'); expect(['auth', 'blocked', 'auth-rejected', 'unknown'].every((kind) => V.stopsAccount({ kind }))).toBe(true); expect(['connect', 'tools', 'ok', 'hostkey'].some((kind) => V.stopsAccount({ kind }))).toBe(false);
    expect(V.resultText({ connected: false, kind: 'kv-unreadable', reason: 'r' }).chip).toBe('모름'); expect(V.resultText({ connected: false, kind: 'new-code', reason: 'r' })).toMatchObject({ chip: '접속하지 못함', why: 'r' });
    const e = (body, status) => Object.assign(new Error('m'), { body, status }); expect(V.toResult(null, e({ code: 'kv-unreadable', reason: 'r' }, 503))).toMatchObject({ kind: 'kv-unreadable' }); expect(V.toResult(null, e({ reason: '권한 없음' }, 403)).kind).toBe('cannot-verify'); expect(V.toResult(null, e({ reason: 'x' }, 500)).kind).toBe('unknown');
    expect(V.toResult({ ok: false, code: 'cannot-verify', reason: 'r' })).toMatchObject({ connected: false, kind: 'cannot-verify' }); expect(V.toResult({ ok: true })).toMatchObject({ connected: true, kind: 'ok', who: '' }); expect(V.toResult({ ok: false, kind: 'auth-rejected', who: 'svc_other' }).who).toBe('svc_other'); expect(V.toResult({ ok: true, connected: false, kind: 'connect' }).connected).toBe(false);
  });
});

describe('고른 대상 — 구분 바꾸기 · 승인', () => {
  it('두 줄인 대상은 한 대로 세고 보낼 것은 id · 주소 · 자리', () => {
    const s = V.barState([row({ level: 'target', acct: 'own:s1' }), row({ state: 'pending' })]); expect(s.targets).toHaveLength(1); expect(s.pending).toHaveLength(1); expect(s.kindWhy).toBe(''); expect(s.approveWhy).toBe('');
    expect(V.memberItems(s.targets)).toEqual([{ id: 's1', expectAddr: 'A', expectKey: 'K' }]);
  });
  it('고른 것이 없거나 베어메탈이 아닌 줄 · 엣지 · OS 가 섞이면 끄고 까닭을 말한다(접속 시험은 따로)', () => {
    expect(V.barState([])).toMatchObject({ kindWhy: '대상을 먼저 고르세요.', testWhy: '대상을 먼저 고르세요.' });
    const m = V.barState([row({ state: 'pending' }), row({ ref: 'vm:1', level: 'group' })]); expect(m.kindWhy).toContain('베어메탈이 아닌 대상 1대'); expect(m.approveWhy).toBe(m.kindWhy); expect(m.testWhy).toBe('');
    expect(V.barState([row({ ref: 'vm:1' })]).kindWhy).toBe('구분 바꾸기와 승인은 베어메탈만 합니다.');
    const e = V.barState([row({ edge: 'e1', canTest: false })]); expect(e.kindWhy).toContain('엣지 e1'); expect(e.testWhy).toContain('엣지 포탈'); expect(V.barState([row(), row({ ref: 'bm:2', os: 'windows' })]).kindWhy).toContain('OS 마다');
  });
  it('엣지로 넘긴 서버가 사용자 구분에 남아 있으면 빼는 것만 연다 — 승인 · 다른 줄은 그대로 막는다', () => {
    const kinds = [{ key: 'bm-linux', family: 'bm', os: 'linux' }, { key: 'k-db', family: 'bm', os: 'linux', custom: true }]; const e = row({ edge: 'e1', canTest: false }); const s = V.barState([e], kinds); expect(s).toMatchObject({ outOnly: true, kindWhy: '' }); expect(s.approveWhy).toContain('빼는 것만'); expect(s.approveWhy).toContain('엣지 e1');
    expect(V.barState([e, row({ ref: 'bm:2' })], kinds)).toMatchObject({ outOnly: true, kindWhy: '' }); expect(V.barState([row({ edge: 'e1', kind: 'bm-linux', kindMissing: 'k-old' })], kinds).outOnly).toBe(true);
    for (const rows of [[row({ edge: 'e1', kind: 'bm-linux', name: 'base-1' })], [e, row({ ref: 'bm:2', edge: 'e1', kind: 'bm-linux', name: 'base-1' })]]) { const x = V.barState(rows, kinds); expect(x.outOnly).toBe(false); expect(x.kindWhy).toMatch(/^base-1 — 엣지 e1/); expect(x.approveWhy).toBe(x.kindWhy); }
    expect(V.barState([row()], kinds).outOnly).toBe(false); expect(V.barState([e, row({ ref: 'vm:1' })], kinds)).toMatchObject({ outOnly: false }); expect(V.barState([e, row({ ref: 'bm:2', os: 'windows' })], kinds).kindWhy).toContain('OS 마다');
  });
  it('보낼 본문 — 빼기만 하는 저장은 승인을 싣지 않는다', () => {
    const t = V.targetsOf([row()]); expect(V.membersBody(t, { kind: 'k-db', approve: true, verifyServerId: 's1', otp: ' 1 ' })).toEqual({ items: [{ id: 's1', expectAddr: 'A', expectKey: 'K' }], kind: 'k-db', approve: true, verifyServerId: 's1', otp: '1' }); expect(V.membersBody(t, { kind: 'bm-linux', approve: true, outOnly: true })).toEqual({ items: [{ id: 's1', expectAddr: 'A', expectKey: 'K' }], kind: 'bm-linux', approve: false, otp: '' });
  });
  it('승인 — 승인 대기인 것만 · 구분이 여럿이거나 없는 구분이면 끈다', () => {
    expect(V.barState([row()]).approveWhy).toContain('승인 대기인 대상이 없습니다'); expect(V.barState([row({ state: 'pending' }), row({ ref: 'bm:2', state: 'pending', kind: 'bm-linux' })]).approveWhy).toContain('한 구분씩'); expect(V.barState([row({ state: 'pending', kindMissing: 'k-old' })]).approveWhy).toContain('구분을 먼저');
    expect(V.barState([row({ state: 'pending' }), row({ ref: 'bm:2', kind: 'bm-linux' })]).approveWhy).toBe('');
  });
  it('고를 구분 — 같은 OS 의 베어메탈 바탕만 · 숨긴 구분은 지금 그 구분일 때만', () => {
    const kinds = [{ key: 'bm-linux', family: 'bm', os: 'linux' }, { key: 'k-db', family: 'bm', os: 'linux', hidden: true }, { key: 'bm-windows', family: 'bm', os: 'windows' }, { key: 'vm-linux', family: 'vm', os: 'linux' }];
    expect(V.kindChoices(kinds, [row()]).map((k) => k.key)).toEqual(['bm-linux', 'k-db']); expect(V.kindChoices(kinds, [row({ kind: 'bm-linux' })]).map((k) => k.key)).toEqual(['bm-linux']); expect(V.kindChoices(kinds, [row(), row({ os: 'windows' })])).toEqual([]);
  });
  it('저장한 뒤의 말 — 승인이 풀린 수를 숨기지 않는다', () => {
    expect(V.membersText({ changed: 3, approved: 0, effect: { using: 3, inheritLost: 2, none: 1 } }, { kindName: 'DB 서버' })).toBe('3대의 구분을 바꿨습니다(‘DB 서버’). 2대는 승인이 풀려 다시 승인할 때까지 접속하지 않습니다. 1대에는 물려받을 계정이 없습니다.');
    expect(V.membersText({ changed: 0, approved: 2, effect: {}, verified: { server: 'a', ok: true } }, { approve: true })).toBe('2대를 승인했습니다. a 에서 먼저 확인했습니다.'); expect(V.membersText({ approved: 0 }, { approve: true })).toContain('승인한 대상이 없습니다');
    const r = { changed: 0, approved: 7, effect: { splitMissing: { n: 7, names: ['kr-1', 'kr-2'] } } }; expect(V.membersText(r, { approve: true })).toBe('7대를 승인했습니다. 승인했지만 7대(kr-1 · kr-2 등)는 이 서버만의 비밀번호가 없어 접속하지 않습니다 — 그 서버의 비밀번호를 다시 넣거나 설정 › 보안 › 서버 접속에서 공통 비밀번호로 되돌리세요.');
    expect(V.membersTone(r)).toBe('warn'); expect(V.membersTone({ effect: {} })).toBe('ok'); expect(V.membersText({ ...r, changed: 7, effect: { splitMissing: { n: 1, names: ['kr-1'] } } }, { kindName: 'DB' })).toContain('그 가운데 1대(kr-1)는');
  });
});

describe('그려 보기(첫 화면 — 조회 전)', () => {
  const kinds = [{ key: 'bm-linux', name: '베어메탈 Linux', base: 'bm-linux', family: 'bm', os: 'linux', auths: ['password', 'ssh-key'], features: null, usable: true }, { key: 'k-db', name: 'DB 서버', base: 'bm-linux', family: 'bm', os: 'linux', auths: ['password'], features: null, usable: true, custom: true }, { key: 'vm-linux', name: 'VM Linux', base: 'vm-linux', family: 'vm', os: 'linux', auths: ['password'], features: null, usable: false, notYet: '아직 쓰지 않습니다' }];
  const kvOf = (x = {}) => ({ view: { kinds, corps: [{ id: 'kr', name: '한국' }], features: CATALOG }, rev: 1, reload() {}, say() {}, sel: { corp: 'kr', kind: 'bm-linux' }, form: null, target: '', openForm() {}, closeForm() {}, closeTarget() {}, corpName: (c) => (c === 'kr' ? '한국' : c), kindOf: (k) => kinds.find((y) => y.key === k) || null, ...x });
  const draw = (C, props) => renderToStaticMarkup(React.createElement(C, props)); const button = (html, name) => html.match(new RegExp(`<button[^>]*>${name}</button>`))?.[0] || '';
  it('닫혀 있으면 아무것도 그리지 않는다', () => { expect(draw(AccountForm, { kv: kvOf() })).toBe(''); expect(draw(TargetPanel, { kv: kvOf() })).toBe(''); });
  it('계정 추가 — 시안의 칸 · 여러 대에 걸리는 계정은 먼저 확인을 끌 수 없다', () => {
    const h = draw(AccountForm, { kv: kvOf({ form: {} }) });
    for (const x of ['계정 추가', '범위 — 어디까지 거나', '(이 구분이 받는 것만 켜집니다)', '계정 이름', '비밀번호', '허용 기능', '만료일', '용도 · 담당', '6자리', '한 대 먼저 확인', '인증 방식을 바꾸면 칸이 바뀝니다', '키 폴더에 파일을 넣고']) expect(h).toContain(x);
    expect(h).toMatch(/<input type="checkbox" disabled="" checked=""\/> 한 대 먼저 확인/); expect(button(h, '도메인 계정')).toContain('disabled'); expect(button(h, '저장')).toContain('disabled'); expect(h).not.toContain('지우기');
  });
  it('고치기 — 값이 섞여 온 줄이라도 비밀은 그리지 않는다 · VM 은 구분 전체를 끈다', () => {
    const h = draw(AccountForm, { kv: kvOf({ form: { corp: 'kr', kind: 'bm-linux', scope: 'kind', account: { level: 'base', acct: 'kv_1', kind: 'bm-linux', who: 'svc', username: 'svc', auth: 'password', password: 'LEAK', features: ['bm-usage'], updatedAt: 1 } } }) });
    expect(h).toContain('계정 고치기'); expect(h).toContain('비우면 저장된 값 유지'); expect(h).toContain('지우기'); expect(h).not.toContain('LEAK');
    const v = draw(AccountForm, { kv: kvOf({ form: { kind: 'vm-linux' } }) }); expect(button(v, '구분 전체\\(기본 계정\\)')).toContain('disabled'); expect(v).toContain('아직 쓰지 않습니다'); expect(v).not.toContain('허용 기능');
  });
  it('고른 대상 — 0대면 셋 다 꺼진다 · 섞이면 접속 시험만 켜진다', () => {
    const z = draw(MembersBar, { kv: kvOf(), rows: [] }); expect(z).toContain('고른 대상 0대'); for (const x of ['구분 바꾸기', '접속 시험', '기본 계정 승인']) expect(button(z, x)).toContain('disabled'); expect(z).toContain('값은 어느 칸에도 나오지 않습니다.');
    const m = draw(MembersBar, { kv: kvOf(), rows: [row({ state: 'pending' }), row({ ref: 'vm:1', level: 'group' })] }); expect(button(m, '접속 시험')).not.toContain('disabled'); expect(button(m, '구분 바꾸기')).toContain('disabled'); expect(m).toContain('베어메탈이 아닌 대상 1대가 섞여');
  });
  it('엣지 서버를 사용자 구분에서 빼는 폼 — 기본 구분만 · 승인 칸이 없다', () => {
    const t = V.targetsOf([row({ edge: 'e1' })]); const h = draw(MembersForm, { kv: kvOf(), targets: t, mode: 'kind', outOnly: true }); expect(h).toContain('베어메탈 Linux'); expect(h).not.toContain('DB 서버 (사용자)'); expect(h).not.toContain('같이 승인'); expect(h).not.toContain('승인 대기’ 로 남아'); expect(h).toContain('사용자 구분에서 빼는 것만');
    const b = draw(MembersBar, { kv: kvOf(), rows: [row({ edge: 'e1', canTest: false })] }); expect(button(b, '구분 바꾸기')).not.toContain('disabled'); expect(button(b, '기본 계정 승인')).toContain('disabled'); expect(b).toContain('빼는 것만 할 수 있습니다');
  });
  it('지우기 칸 — 지우기 전에 무엇으로 붙게 되는지 말한다', () => {
    const d = (ownGone, scope = 'target') => draw(DeleteBox, { f: { scope, ref: 'bm:s1' }, target: { ...head, ownGone }, who: 'svc' }); expect(d({ after: 'pending', who: 'svc_mon' })).toContain('사라집니다. 지우면 물려받을 계정(svc_mon)은 아직 승인하지 않아'); expect(d(undefined)).toContain('사라집니다.<div'); expect(d({ after: 'none' }, 'kind')).not.toContain('쓸 계정이 없어');
  });
  it('새로 생긴 칸을 화면 안으로 — 위에 붙은 알림의 높이만큼 여유 · 고르는 칸이면 초점', () => {
    const log = []; const el = { style: {}, scrollIntoView: (o) => log.push(o.block), querySelector: (q) => ({ focus: () => log.push(q) }) }; bringIn(el, true, { offsetHeight: 80 }); expect(log).toEqual(['nearest', 'select']); expect(el.style.scrollMarginTop).toBe('calc(var(--topbar-h, 56px) + 96px)');
    const b = { ...el, style: {} }; bringIn(b, false, null); expect(b.style).toEqual({}); expect(log).toEqual(['nearest', 'select', 'nearest']); expect(() => bringIn({ style: {} }, true, null)).not.toThrow();
  });
  it('승인 · 구분 바꾸기 폼 · 등록부를 못 읽은 대상', () => {
    const t = V.targetsOf([row({ state: 'pending' })]); expect(draw(MembersForm, { kv: kvOf(), targets: t, mode: 'approve' })).toContain('대상 1대가 ‘DB 서버’ 의 계정을 쓰도록 승인합니다'); const k = draw(MembersForm, { kv: kvOf(), targets: t, mode: 'kind' }); expect(k).toContain('DB 서버 (사용자)'); expect(k).not.toContain('VM Linux');
    expect(targetOf({ target: { ref: 'network:1', error: { reason: '못 읽음' } } })).toEqual({ t: null, why: '못 읽음' }); expect(targetOf(null)).toEqual({ t: null, why: '' }); expect(targetOf({ target: head }).t).toBe(head);
  });
});

describe('화면의 연결 — 그려 보기로는 보이지 않는 것(조회 뒤 · 누른 뒤)', () => {
  const src = (f) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), f), 'utf8');
  it('되묻는 칸 · 거절 글은 화면 안으로 옮긴다 · 잠긴 단추는 까닭을 말한다 · 지우기도 거부 뒤 다시 읽는다', () => {
    const f = src('AccountForm.jsx'); expect(f).toContain('aria-label="먼저 확인할 대상" ref={askRef}'); expect(f).toContain('role="alert" ref={askRef}'); expect(f).toContain('role="alert" ref={errRef}'); expect(f).toContain('role="alert" ref={staleRef}'); expect(f).toContain('aria-label="계정 지우기" ref={boxRef}'); expect(f).toContain('ref={pickRef}');
    expect(f).toContain('title={issue || (waitPick ? PICK_FIRST : undefined)}'); expect(f).toContain('title={waitPick ? PICK_FIRST : undefined}'); for (const x of [f, src('TargetPanel.jsx')]) expect(x).toMatch(/<DeleteBox [^\n]*reload=\{kv\.reload\}/); expect(f.match(/<DeleteBox /g)).toHaveLength(1);
    const m = src('MembersBar.jsx'); expect(m).toContain('role="alert" ref={errRef}'); expect(m).toContain('tone: membersTone'); expect(m).toContain('outOnly={s.outOnly}'); expect(src('TargetPanel.jsx')).toContain('outOnly={s.outOnly}'); expect(src('AccountsTab.jsx')).toContain('title={r.whyMore || undefined}');
  });
});
