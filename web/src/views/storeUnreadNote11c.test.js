// 화면 반증 11c S11c-2: 저장소 503 안내 줄 — 읽기 오류면 손상 · 초기화를 말하지 않는다(서버는 읽기 오류에 canReset:false · 초기화 409).
//   예전 화면은 503 이면 늘 '손상돼 … 초기화는 전체 범위 관리자만' 이라 전체 범위 관리자에게 틀린 안내였다. 두 화면(물리서버 폴더 · 서비스 인벤토리)이 이 함수 하나를 쓴다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { storeUnreadNote } from './loadErrorText.js';

const CORRUPT = '저장소 파일이 손상돼 빈 트리로 시작하지 않았습니다.';

describe('storeUnreadNote', () => {
  it('읽기 오류 — 손상 문장 · 초기화 단추 · 관리자만 줄이 모두 없다', () => {
    const n = storeUnreadNote({ readError: true, canReset: false }, { corrupt: CORRUPT });
    expect(n.reset).toBe(false); expect(n.adminOnly).toBe(false);
    expect(n.text).not.toContain('손상돼'); expect(n.text).toContain('원본은 그대로');
    expect(n.text).not.toMatch(/`|\d+초/);   // 백틱 금지 · 간격 숫자는 서버 reason 이 말한다
  });
  it('읽기 오류면 canReset 이 잘못 true 로 와도 단추를 열지 않는다', () => {
    expect(storeUnreadNote({ readError: true, canReset: true }, { corrupt: CORRUPT }).reset).toBe(false);
  });
  it('손상 — 예전대로: 전체 범위 관리자는 단추 · 그 밖은 관리자만 줄', () => {
    expect(storeUnreadNote({ canReset: true }, { corrupt: CORRUPT })).toEqual({ text: CORRUPT, reset: true, adminOnly: false });
    expect(storeUnreadNote({ canReset: false }, { corrupt: CORRUPT })).toEqual({ text: CORRUPT, reset: false, adminOnly: true });
  });
  it('섞임(11d S11d-4) — 한 파일 읽기 오류 · 다른 파일 손상: \'손상이 아니다\' 라고 말하지 않고 읽기 오류를 먼저 고치게 한다 · 단추 없음', () => {
    const n = storeUnreadNote({ readError: true, mixed: true, canReset: false }, { corrupt: CORRUPT });
    expect(n.reset).toBe(false); expect(n.adminOnly).toBe(false);
    expect(n.text).not.toContain('손상된 것이 아니고'); expect(n.text).toContain('손상입니다'); expect(n.text).toContain('읽기 오류를 먼저');
    expect(n.text).not.toMatch(/`|\d+초/);
    expect(storeUnreadNote({ readError: true, mixed: true, canReset: true }, { corrupt: CORRUPT }).reset).toBe(false);
  });
  it('읽기 오류의 새로고침 안내는 곧바로가 아니다(11d S11d-6 — 서버가 다시 읽는 간격)', () => {
    expect(storeUnreadNote({ readError: true }, { corrupt: CORRUPT }).text).toContain('잠시 지나');
  });
  it('본문이 없거나 객체가 아니면 손상 판(단추 없음)', () => {
    for (const b of [null, undefined, 'x', 3]) expect(storeUnreadNote(b, { corrupt: CORRUPT })).toEqual({ text: CORRUPT, reset: false, adminOnly: true });
  });
  it('두 화면이 이 함수로 단추 · 관리자만 줄을 고른다(canReset 을 직접 보지 않는다)', () => {
    for (const f of ['tools/BmFolders.jsx', 'tools/SvcInventory.jsx']) {
      const src = fs.readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
      expect(src, f).toMatch(/storeUnreadNote\(err\?\.body/);
      expect(src, f).not.toMatch(/err\?\.body\?\.canReset/);
      expect(src, f).toMatch(/un\.reset \?/); expect(src, f).toMatch(/un\.adminOnly \?/);
    }
  });
});
