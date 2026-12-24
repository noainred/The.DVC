// 변경 이력의 ‘안 됨’ 까닭 — 서버가 내는 거절 코드에 모두 우리말이 있다. 모르는 코드만 원문.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { failText } from './historyCodes.js';

const SRC = new URL('../../../../server/src/', import.meta.url); const read = (p) => fs.readFileSync(new URL(p, SRC), 'utf8');
describe('거절 까닭', () => {
  it('키볼트가 내는 거절 코드마다 글이 있다(코드 · 백틱 없이)', () => {
    const files = ['keyvault/', 'keyvault/adapters/'].flatMap((d) => fs.readdirSync(new URL(d, SRC)).filter((f) => f.endsWith('.js') && f !== 'importPlan.js').map((f) => d + f)).concat('routes/api/keyVault.js', 'routes/api/keyVaultImport.js');   // importPlan.js 는 행마다의 까닭 — 화면의 미리보기가 글을 그대로 받고 이력에는 남지 않는다
    const codes = new Set(files.flatMap((f) => [...read(f).matchAll(/\bno\((?:\d{3}, )?'([a-zA-Z_-]+)'|\bcode: '([a-zA-Z_-]+)'/g)].map((m) => m[1] || m[2]))); expect(codes.size).toBeGreaterThan(60); expect(codes.has('verify-failed') && codes.has('keyvault-unreadable') && codes.has('moved')).toBe(true);
    expect([...codes].filter((c) => failText(c) === c)).toEqual([]); for (const c of codes) expect(failText(c), c).toMatch(/^[^`]*[가-힣][^`]*$/);
  });
  it('접속 결과는 계정 탭의 칩과 같은 말 · 모르는 코드는 단정하지 않고 원문', () => {
    expect([failText('auth-rejected', { test: true }), failText('connect', { test: true }), failText('tls', { test: true }), failText('auth-unresolved')]).toEqual(['로그인 거부', '접속하지 못함', '인증서 신뢰 전', '자격 해석 실패']); expect([failText('brand-new'), failText('brand-new', { test: true }), failText('kv-unreadable', { test: true }), failText(''), failText(null)]).toEqual(['brand-new', 'brand-new', '키볼트 저장소를 읽지 못함', '', '']);
  });
});
