/** writeText.test.js — 연동 키 ‘쓰기 동작’ · 승인 대기 · 쓰기 기록의 셈과 문구(시안 docs/design/public-api-write/). */
import { describe, it, expect } from 'vitest';
import * as W from './writeText.js';
import { keyState } from '../apiKeyText.js';

const NOW = new Date(2026, 11, 26, 9, 0, 0).getTime();   // 로컬 시각 기준(문구가 브라우저 날짜로 갈린다)
const H = 3_600_000;
const ACTIONS = [{ key: 'alarm-mutes', mode: 'now' }, { key: 'issues', mode: 'now' }, { key: 'backup-run', mode: 'approval' }];
const LIM = { rpmDefault: 10, rpmMax: 60, expiryMaxDays: 90 };
const form = (o) => ({ groups: [], vcenters: [], expiresDay: '2027-03-25', ...W.emptyWrite, writeOn: true, ...o });

describe('폼', () => {
  it('꺼진 키는 쓰기 칸을 비워 보낸다 — OTP 도 싣지 않는다', () => {
    expect(W.writeBody(form({ writeOn: false, writeActions: ['issues'], otp: '123456' }))).toEqual({ writeActions: [] });
  });
  it('켠 키는 고른 값 그대로 — 빈 OTP 는 싣지 않고, 빈 상한은 서버 기본값', () => {
    const b = W.writeBody(form({ writeActions: ['issues'], writeVcenters: ['a'], sourceIps: '10.0.0.0/24' }));
    expect(b).toEqual({ writeActions: ['issues'], writeVcenters: ['a'], writeRpm: undefined, sourceIps: '10.0.0.0/24' });
    expect(W.writeBody(form({ otp: ' 123456 ' })).otp).toBe('123456');
  });
  it('켜져 있는데 동작이 없으면 저장을 막는다(끄는 것으로 읽지 않는다)', () => {
    expect(W.writeBlock(form({}))).toMatch(/고른 동작이 없습니다/);
    expect(W.writeBlock(form({ writeActions: ['issues'] }))).toBe('');
    expect(W.writeBlock(form({ writeOn: false }))).toBe('');
  });
  it('켤 때의 만료일 — 비었거나 90일을 넘으면 90일째, 안이면 그대로', () => {
    expect(W.expiryForWrite('', 90, NOW)).toBe('2027-03-26');
    expect(W.expiryForWrite('2030-01-01', 90, NOW)).toBe('2027-03-26');
    expect(W.expiryForWrite('2027-01-10', 90, NOW)).toBe('2027-01-10');
  });
  it('쓰기 범위 후보 — 조회 범위 안에서만, 밖에 남은 것은 밝혀서 뺄 수 있게', () => {
    const vcs = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
    expect(W.writeScopeRows(form({}), vcs).map((r) => r.id)).toEqual(['a', 'b']);
    const r = W.writeScopeRows(form({ vcenters: ['a'], writeVcenters: ['a', 'b'] }), vcs);
    expect(r.map((x) => [x.id, !!x.stale])).toEqual([['a', false], ['b', true]]);
  });
  it('요약 — 시안 문구', () => {
    const s = W.writeSummary(form({ writeActions: ['alarm-mutes', 'backup-run'], writeVcenters: ['a', 'b'], writeRpm: '10' }), ACTIONS, LIM);
    expect(s.head).toBe('동작 2개');
    expect(s.line).toBe('바로 1 · 승인 뒤 1 · 쓰기 범위 2곳 · 분당 10회 · 2027-03-25 만료');
    expect([s.hasApproval, s.noScope]).toEqual([true, false]);
    expect(W.writeSummary(form({ writeActions: ['issues'] }), ACTIONS, LIM).noScope).toBe(true);
    expect(W.writeSummary(form({ writeOn: false }), ACTIONS, LIM).head).toBe('꺼짐 — 조회 전용');
  });
  it('수정할 때 저장된 값을 되살리되 OTP 는 비운다', () => {
    expect(W.writeFormOf({ writeActions: ['issues'], writeVcenters: ['a'], writeRpm: 5, sourceIps: ['10.0.0.1', '10.1.0.0/16'] }))
      .toEqual({ writeOn: true, writeActions: ['issues'], writeVcenters: ['a'], writeRpm: '5', sourceIps: '10.0.0.1, 10.1.0.0/16', otp: '' });
    expect(W.writeFormOf({}).writeOn).toBe(false);
  });
  it('쓰기만 켠 키는 ‘분류 없음’ 이 아니라 사용중이다', () => {
    expect(keyState({ groups: [], writeActions: ['issues'] }, NOW)).toBe('live');
  });
});

describe('승인 대기 · 쓰기 기록', () => {
  it('승인 · 거절 응답 — 실행하지 않은 것을 ‘보냈습니다’ 로 말하지 않는다(postJson 은 409 를 던지지 않는다)', () => {
    const t = (b, w = 'approve') => { const x = W.decisionText(b, w, 'vm1 백업 지금 실행'); return [x.tone, /보냈습니다\.|거절했습니다/.test(x.text)]; };
    expect(t({ ok: true, state: 'approved' })).toEqual(['ok', true]);
    for (const code of ['precheck-changed', 'precheck-blocked', 'already-decided']) expect(t({ ok: false, code, reason: '이유' })).toEqual(['bad', false]);
    expect(t({ ok: true, state: 'failed', reason: '못 함' })).toEqual(['bad', false]);
    expect(t({ ok: true, state: 'approved', unknown: true, reason: '모름' })).toEqual(['warn', false]);
    expect(t(null)).toEqual(['warn', false]);
    expect(t({ ok: false, reason: '이미' }, 'reject')).toEqual(['bad', false]);
    expect(t({ ok: true, state: 'rejected' }, 'reject')).toEqual(['ok', true]);
  });
  it('시각 · 지문 · 남은 시간', () => {
    expect(W.whenText(NOW - H, NOW)).toBe('오늘 08:00');
    expect(W.whenText(NOW - 12 * H, NOW, true)).toBe('어제 21:00:00');
    expect(W.whenText(NOW - 72 * H, NOW)).toBe('12-23 09:00');
    expect(W.whenText(null, NOW)).toBe('—');
    expect(W.fpShort('sha256:829d025e(len=50)')).toBe('829d025e…');
    expect(W.leftText(NOW + 23 * H + 12 * 60_000, NOW)).toEqual({ text: '23시간 12분', soon: false });
    expect(W.leftText(NOW + 34 * 60_000, NOW)).toEqual({ text: '34분 — 곧 만료', soon: true });
    expect(W.leftText(NOW - 1, NOW).text).toBe('만료됨');
  });
  it('결과 — 시안의 여섯 줄', () => {
    const t = (o) => W.resultOf(o, NOW).text;
    expect(t({ outcome: 'run', status: 200 })).toBe('200 실행');
    expect(t({ outcome: 'accepted', status: 202, request: { state: 'pending' } })).toBe('202 접수 — 승인 대기');
    expect(t({ outcome: 'dry', status: 200 })).toBe('200 사전 점검만(dryRun)');
    expect(t({ outcome: 'denied', status: 403, code: 'write-scope-denied' })).toBe('403 쓰기 범위 밖');
    expect(t({ outcome: 'denied', status: 403, code: 'source-ip-denied' })).toBe('403 출처 IP 밖');
    const at = new Date(2026, 11, 26, 8, 31).getTime();
    expect(t({ outcome: 'accepted', status: 202, request: { state: 'done', decidedAt: at, decidedBy: 'kim', detail: '성공' } })).toBe('승인(08:31 · kim) → 끝남 · 성공');
  });
  it('결과를 모르는 것을 실패로도 성공으로도 말하지 않는다', () => {
    const r = W.resultOf({ outcome: 'accepted', status: 202, request: { state: 'approved', unknown: true, decidedAt: NOW, decidedBy: 'kim' } }, NOW);
    expect(r.text).toMatch(/결과를 모름/); expect(r.tone).toBe('warn');
  });
  it('KPI — 거절의 나머지를 숨기지 않고, 범위 계정의 키 수를 0 으로 말하지 않는다', () => {
    const d = { pending: [{ expiresAt: NOW + 30 * 60_000 }, { expiresAt: NOW + 5 * H }], today: { now: 6, approved: 1, denied: [{ code: 'write-scope-denied', n: 1 }, { code: 'source-ip-denied', n: 1 }, { code: 'bad-body', n: 3 }] }, keys: null };
    const k = W.inboxKpis(d, NOW);
    expect(k.map((x) => x.value)).toEqual([2, 7, 5, '—']);
    expect(k[0].sub).toBe('그중 1건은 1시간 안에 만료');
    expect(k[2].sub).toBe('쓰기 범위 밖 1 · 출처 IP 밖 1 · 그 밖 3');
  });
  it('서버가 내는 코드는 전부 글이 있다', async () => {
    const fs = await import('node:fs');
    const src = ['routes/publicApiActions.js', 'publicapi/actionRun.js'].map((f) => fs.readFileSync(new URL(`../../../../server/src/${f}`, import.meta.url), 'utf8')).join('\n');
    const codes = new Set([...src.matchAll(/ActionDenied\(\d{3}, '([a-z-]+)'/g)].map((m) => m[1]));
    expect(codes.size).toBeGreaterThan(8);
    expect([...codes].filter((c) => !W.CODE_TEXT[c])).toEqual([]);
  });
  it('알람 무시 규칙의 기한 — 사람이 건 것은 없음', () => {
    expect(W.muteUntilText({}, NOW)).toBe('없음');
    expect(W.muteUntilText({ until: NOW + H }, NOW)).toBe('오늘 10:00 까지');
  });
});
