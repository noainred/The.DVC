import { describe, it, expect } from 'vitest';
import { droppedSecretKeys, droppedSecretNote, passwordDroppedLines, relaySecretsDroppedText, relaySecretsWillDropText, ownerOtpRowsOf } from './droppedSecretText.js';

describe('droppedSecretText (WEB2607-03 · LEFT2607-07)', () => {
  it('droppedSecrets 가 있으면 다시 입력하라고 말한다', () => {
    const r = { ok: true, vcenter: {}, hasPassword: false, droppedSecrets: ['password'] };
    expect(droppedSecretKeys(r)).toEqual(['password']);
    expect(droppedSecretNote(r)).toMatch(/비밀번호을\(를\) 폐기했습니다/);
    expect(droppedSecretNote(r)).toMatch(/다시 입력/);
  });
  it('이 서버만의 비밀번호(split)는 따로 말한다 — 접속처의 비밀번호 문장에 섞지 않는다', () => {
    const only = droppedSecretNote({ ok: true, droppedSecrets: ['split'] }); expect(only).toMatch(/^저장했습니다 — 주소 · 포트가 바뀌어 이 서버만의 비밀번호를 지웠습니다/); expect(only).toMatch(/그 비밀번호로 접속하던 서버면.*수집하지 않습니다/); expect(only).not.toMatch(/split|폐기/);
    const both = droppedSecretNote({ ok: true, droppedSecrets: ['password', 'split'] }); expect(both).toMatch(/저장된 비밀번호을\(를\) 폐기했습니다.*이 서버만의 비밀번호를 지웠습니다/); expect(droppedSecretNote({ ok: true, droppedSecrets: [] })).toBe('');
  });
  it('장비 객체 안(r.device.droppedSecrets — 스토리지·SAN)도 본다', () => {
    expect(droppedSecretKeys({ ok: true, device: { id: 'd1', droppedSecrets: ['password'] } })).toEqual(['password']);
    expect(droppedSecretNote({ ok: true, device: { id: 'd1' } })).toBe('');
  });
  it('없거나 비어 있으면 빈 문자열', () => {
    expect(droppedSecretNote({ ok: true })).toBe('');
    expect(droppedSecretNote({ ok: true, droppedSecrets: [] })).toBe('');
    expect(droppedSecretNote(null)).toBe('');
    expect(droppedSecretNote({ droppedSecrets: [null, 3] })).toBe('');
  });
  it('CSV passwordDropped 를 줄 단위로', () => {
    const lines = passwordDroppedLines({ passwordDropped: [{ line: 3, datacenter: 'DC1', reason: '폐기함' }] });
    expect(lines).toEqual(['줄 3 · DC1 — 폐기함']);
    expect(passwordDroppedLines({})).toEqual([]);
  });
  it('중계 토폴로지 secretsDropped', () => {
    expect(relaySecretsDroppedText({ secretsDropped: ['DC1 Edge', 'DC1 IRS'] })).toMatch(/2개: DC1 Edge, DC1 IRS/);
    expect(relaySecretsDroppedText({ secretsDropped: [] })).toBe('');
  });
  it('66회차: 가져오기 미리보기는 아직 저장 전 — 폐기될 곳을 미래형으로', () => {
    const t = relaySecretsWillDropText({ secretsDropped: ['AZ IRS(접속 경로 변경 — 중계 엣지 경유와 직접 접속이 바뀜)'] });
    expect(t).toMatch(/^저장하면 .*폐기되는 곳 1개: AZ IRS/);
    expect(relaySecretsWillDropText({ secretsDropped: [] })).toBe('');
    expect(relaySecretsWillDropText(null)).toBe('');
    expect(/[`*]/.test(t)).toBe(false);
  });
  it('백틱·별표 없음', () => {
    const t = droppedSecretNote({ droppedSecrets: ['password', 'privateKey'] }) + relaySecretsDroppedText({ secretsDropped: ['x'] });
    expect(/[`*]/.test(t)).toBe(false);
  });
});

describe('WEB2612-05 iLO 비밀번호 라벨 · 서버 사유 우선', () => {
  it('iloPassword 원문 키가 새지 않는다', () => {
    const t = droppedSecretNote({ droppedSecrets: ['password', 'iloPassword'] });
    expect(t).toMatch(/iLO 비밀번호/);
    expect(t).not.toMatch(/iloPassword/);
  });
  it('일반 문구는 주소·포트·계정 한쪽 조건으로 단정하지 않는다', () => {
    const t = droppedSecretNote({ droppedSecrets: ['password'] });
    expect(t).not.toMatch(/접속처\(주소·포트·계정\)가/);
    expect(t).toMatch(/대역·수행 엣지/);
  });
  it('서버 skipped[].reason 이 있으면 그 사유를 쓴다(폐기한 키에 해당하는 것만)', () => {
    const t = droppedSecretNote({
      droppedSecrets: ['iloPassword'],
      skipped: [{ field: 'iloPassword', reason: '스캔 대역·수행 엣지·iLO 계정이 바뀌어 저장된 iLO 비밀번호를 폐기했습니다.' }, { field: 'other', reason: '무관' }],
    });
    expect(t).toMatch(/iLO 계정이 바뀌어/);
    expect(t).not.toMatch(/무관/);
  });
});

describe('ownerOtpRowsOf — 가져오기에서 본인 OTP 가 필요한 행 수', () => {
  it('덮어쓰는 행은 덮어쓰기를 허용했을 때만 · 없으면 0', () => {
    expect(ownerOtpRowsOf({ ownerOtpRows: { add: 0, overwrite: 2 } }, false)).toBe(0); expect(ownerOtpRowsOf({ ownerOtpRows: { add: 0, overwrite: 2 } }, true)).toBe(2);
    expect(ownerOtpRowsOf({ ownerOtpRows: { add: 3, overwrite: 2 } }, false)).toBe(3); expect(ownerOtpRowsOf({}, true)).toBe(0); expect(ownerOtpRowsOf(null, true)).toBe(0);
  });
});
