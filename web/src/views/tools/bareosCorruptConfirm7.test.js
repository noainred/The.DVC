// bareosCorruptConfirm7.test.js — 보안 잔여 11-27 화면 반증 7회차 S7-1: 손상된 Bareos 설정 위의 Director 추가 · 저장은 확인 뒤 확정으로만.
//   서버는 손상 중 저장을 409 settings-corrupt-confirm(orphanJobs)으로 거절한다(server/test/bareosCorruptConfirm7.test.js). 화면은 묻고 확정(resetCorrupt:true)으로만 다시 보낸다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORRUPT_CONFIRM_CODE, directorsEmptyText, addDirectorLock, corruptResetConfirmText, sendWithCorruptConfirm } from './bareosText.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

describe('S7-1 빈 Director 표 · 추가 잠금', () => {
  it('못 읽음이면 \'없습니다\' 가 아니라 모름 — 손상은 보존본 · 복원 안내, 읽기 오류는 보존본을 말하지 않는다', () => {
    const c = directorsEmptyText({ reason: 'x' });
    expect(c).toMatch(/^모름/);
    expect(c).toMatch(/보존본\(bareos\.json\.corrupt\.\*\)/);
    expect(c).toMatch(/복원/);
    expect(c).not.toMatch(/없습니다/);
    const r = directorsEmptyText({ reason: 'x', readError: true });
    expect(r).toMatch(/^모름/);
    expect(r).toMatch(/읽기 오류/);
    expect(r).not.toMatch(/보존본|corrupt/);
    expect(directorsEmptyText(null)).toMatch(/^등록한 Director 가 없습니다/);
    expect(directorsEmptyText(undefined)).toMatch(/^등록한 Director 가 없습니다/);
    for (const t of [c, r, directorsEmptyText(null)]) expect(t).not.toMatch(/`/);
  });
  it('추가 잠금 — 읽기 오류만(손상은 확인 대화로 연다) · 정상은 열림', () => {
    expect(addDirectorLock({ readError: true })).toMatch(/읽기 오류/);
    expect(addDirectorLock({ reason: 'x' })).toBe('');
    expect(addDirectorLock(null)).toBe('');
  });
});

describe('S7-1 확인 대화 문구', () => {
  it('고아가 될 원장 대상 수 — 숫자면 개수 · 못 읽었으면(null) 모름(0 으로 보이지 않는다)', () => {
    expect(corruptResetConfirmText({ orphanJobs: 1234 }, '이 Director 를 추가')).toMatch(/기존 백업 대상\(1,234개\)/);
    expect(corruptResetConfirmText({ orphanJobs: 0 }, 'x')).toMatch(/기존 백업 대상\(0개\)/);
    const u = corruptResetConfirmText({ orphanJobs: null }, 'x');
    expect(u).toMatch(/몇 개인지 모름/);
    expect(u).not.toMatch(/\(0개\)/);
    expect(corruptResetConfirmText({}, 'x')).toMatch(/몇 개인지 모름/);
    expect(corruptResetConfirmText({ orphanJobs: '' }, 'x')).toMatch(/몇 개인지 모름/);
    const t = corruptResetConfirmText({ orphanJobs: 2 }, '이 Director 를 추가');
    expect(t).toMatch(/이 Director 를 추가하면 빈 설정에서 새로 시작/);
    expect(t).toMatch(/복원/);
    expect(t).not.toMatch(/`/);
  });
});

describe('S7-1 보내기 — 409 본문(돌려받음 · 던짐 모두)이면 묻고 확정으로 한 번만', () => {
  const conflict = { ok: false, code: CORRUPT_CONFIRM_CODE, corrupt: true, orphanJobs: 3, reason: '손상' };
  it('정상 응답은 묻지 않고 그대로', async () => {
    const calls = [];
    let asked = 0;
    const r = await sendWithCorruptConfirm(async (rc) => { calls.push(rc); return { ok: true }; }, 'x', () => { asked += 1; return true; });
    expect(r).toEqual({ ok: true });
    expect(calls).toEqual([false]);
    expect(asked).toBe(0);
  });
  it('돌려받은 409 본문(postJson · putJson 규약) — 확인하면 resetCorrupt 로 다시 보낸다', async () => {
    const calls = [];
    let text = '';
    const r = await sendWithCorruptConfirm(async (rc) => { calls.push(rc); return rc ? { ok: true, director: { id: 'd' } } : conflict; }, '이 Director 를 추가', (t) => { text = t; return true; });
    expect(calls).toEqual([false, true]);
    expect(r.ok).toBe(true);
    expect(text).toMatch(/3개/);
  });
  it('던진 오류의 본문(e.body)도 같다', async () => {
    const calls = [];
    const r = await sendWithCorruptConfirm(async (rc) => { calls.push(rc); if (!rc) throw Object.assign(new Error('x'), { body: conflict }); return { ok: true }; }, 'x', () => true);
    expect(calls).toEqual([false, true]);
    expect(r.ok).toBe(true);
  });
  it('묻기를 거절하면 다시 보내지 않고 cancelled 로 던진다 · 기본 ask 는 거절(묻지 않고 확정하지 않는다)', async () => {
    const calls = [];
    await expect(sendWithCorruptConfirm(async (rc) => { calls.push(rc); return conflict; }, 'x', () => false)).rejects.toMatchObject({ cancelled: true });
    expect(calls).toEqual([false]);
    const calls2 = [];
    await expect(sendWithCorruptConfirm(async (rc) => { calls2.push(rc); return conflict; }, 'x')).rejects.toMatchObject({ cancelled: true });
    expect(calls2).toEqual([false]);
  });
  it('다른 실패(400 · stale 409 · 던진 다른 오류)는 묻지 않고 그대로', async () => {
    let asked = 0;
    const ask = () => { asked += 1; return true; };
    const stale = { ok: false, code: 'stale', reason: 'x' };
    expect(await sendWithCorruptConfirm(async () => stale, 'x', ask)).toEqual(stale);
    await expect(sendWithCorruptConfirm(async () => { throw new Error('boom'); }, 'x', ask)).rejects.toThrow('boom');
    expect(asked).toBe(0);
  });
});

describe('S7-1 배선(소스) — 설정 화면의 추가 · 공통 기본값 저장이 확인 헬퍼를 지나고 빈 표 문구 · 잠금을 쓴다', () => {
  const src = fs.readFileSync(path.join(HERE, 'BareosSettings.jsx'), 'utf8');
  it('Director 추가 · 공통 기본값 저장', () => {
    expect(src).toMatch(/sendWithCorruptConfirm\(\(resetCorrupt\) => postJson\(`\$\{BASE\}\/settings\/directors`/);
    expect(src).toMatch(/sendWithCorruptConfirm\(\(resetCorrupt\) => putJson\(`\$\{BASE\}\/settings`/);
    expect((src.match(/\(t\) => window\.confirm\(t\)\)/g) || []).length).toBe(2);
    expect(src).toMatch(/\.\.\.\(resetCorrupt \? \{ resetCorrupt: true \} : \{\}\)/);
  });
  it('빈 표 문구는 헬퍼 · 옛 고정 글 없음 · 추가 잠금', () => {
    expect(src).toMatch(/\{directorsEmptyText\(s\.loadError\)\}/);
    expect(src).not.toMatch(/>등록한 Director 가 없습니다/);
    expect(src).toMatch(/disabled=\{!!err \|\| !writable \|\| !!addDirectorLock\(s\.loadError\)\}/);
  });
});
