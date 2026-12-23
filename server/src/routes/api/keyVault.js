/**
 * routes/api/keyVault.js — 설정 › 보안 › **키볼트** API(설계 docs/design/key-vault · 본체 `keyvault/`).
 *
 * 권한: 조회도 관리자 + **설정 소유자 등급**(2026-12-22 재컨펌 — ‘설정 소유자만 봄’ · requireSettingsOwner: 소유자 ∧ 전체 범위). 응답에 비밀 값 · 지문이 없다.
 * 단계 1 은 조회뿐이다 — 서버 비밀번호를 넣는 쓰기는 베어메탈 스토리지 라우트(bmstor.js · 같은 등급 + 본인 OTP)가 받는다.
 */
import { requireRole } from '../../auth/auth.js';
import { requireSettingsOwner } from '../admin/shared.js';
import { buildKeyVaultView } from '../../keyvault/index.js';

const adminOnly = requireRole('admin');

export function registerKeyVault(api) {
  api.get('/settings/key-vault', adminOnly, requireSettingsOwner, (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json({ ok: true, ...buildKeyVaultView() }); }
    catch { res.status(500).json({ ok: false, reason: '키볼트 상태를 읽지 못했습니다(서버 로그를 확인하세요).' }); }
  });
}
