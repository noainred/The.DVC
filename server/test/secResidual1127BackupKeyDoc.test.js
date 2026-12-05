// 보안 잔여 11-27 후속(반증 2회차 [11] — real · should): 포탈 백업에는 비밀 키가 없다 — 문서가 반대로 적었다.
//
// 배경: 포탈 백업(backup/service.js)은 CONFIG_DIR 맨 위의 .json · .env 만 담고(ALLOW_EXT), .env 의 키 · 토큰 값은 가린다(util/envRedact.js).
//   그래서 secrets-key · auth-secret(확장자 없음)은 번들에 없고 portal.env 의 SECRETS_KEY · AUTH_SECRET 값도 없다(재현 — scratchpad sec1127/review2/verify/bkkey).
//   그런데 docs/SETTINGS.md §10 · §33 · '어떤 파일을 백업해야 하나' 와 docs/CONFIG-FILES.md 머리말(생성기 scripts/config-doc.mjs)은
//   '백업에 secrets-key · auth-secret 이 들어 있다 · 통째로 담는다 · 백업에 반드시 포함' 이라고 적었다 — 이 말을 믿은 운영자는 키를 따로 보관하지 않고,
//   M3 뒤로는 키 없이 다른 호스트로 복원하면 장비 비밀번호 재입력에 더해 OTP 재등록까지 필요하다.
// 이 시험은 ① 코드가 실제로 키를 담지 않음을 실제 수집 함수로 확인하고 ② 문서가 그 사실과 같은 말을 하는지 고정한다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const { collectConfigDir, REDACTED_META } = await import('../src/backup/service.js');

/** 마크다운에서 '### n.' 절 하나(다음 '### ' 전까지). */
function section(md, head) {
  const i = md.indexOf(head);
  assert.ok(i >= 0, `절을 찾지 못함: ${head}`);
  const j = md.indexOf('\n### ', i + head.length);
  return md.slice(i, j < 0 ? undefined : j);
}

test('① 코드 — 수집 함수는 secrets-key · auth-secret 을 담지 않고 portal.env 의 키 값을 가린다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-key-'));
  fs.writeFileSync(path.join(dir, 'secrets-key'), 'K'.repeat(43));
  fs.writeFileSync(path.join(dir, 'auth-secret'), 'A'.repeat(64));
  fs.writeFileSync(path.join(dir, 'portal.env'), 'PORT=4000\nSECRETS_KEY=kkkkkkkkkkkkkkkkkkkk\nAUTH_SECRET=aaaaaaaaaaaaaaaaaaaa\n');
  fs.writeFileSync(path.join(dir, 'users.json'), '{"users":[]}');
  const out = collectConfigDir(dir);
  assert.deepEqual(Object.keys(out).filter((k) => k !== REDACTED_META).sort(), ['portal.env', 'users.json']);
  assert.ok(!('secrets-key' in out) && !('auth-secret' in out));
  assert.doesNotMatch(out['portal.env'], /kkkkkkkk|aaaaaaaa/);
  assert.match(out['portal.env'], /PORT=4000/);
  assert.deepEqual([...out[REDACTED_META]['portal.env']].sort(), ['AUTH_SECRET', 'SECRETS_KEY']);
});

test('② SETTINGS §10 포탈 백업 — 키가 들어 있다고 말하지 않고, 따로 보관 · 없다고 말한다', () => {
  const s = section(read('docs/SETTINGS.md'), '### 10. 포탈 백업');
  assert.doesNotMatch(s, /백업 파일에는[^\n]*`(secrets-key|auth-secret)`[^\n]*들어 있다/);
  assert.doesNotMatch(s, /CONFIG_DIR` 전체/);
  assert.match(s, /비밀 키는 백업에 없다/);
  assert.match(s, /백업과 따로 보관/);
  assert.match(s, /OTP 는 다시 등록/);
});

test('③ SETTINGS §33 자격증명 저장 방식 — "백업에 반드시 포함" 이 아니라 따로 보관 + 복구 절차(INSTALL.md 와 같은 말)', () => {
  const s = section(read('docs/SETTINGS.md'), '### 33. 자격증명 저장 방식');
  assert.doesNotMatch(s, /백업에 반드시 포함/);
  assert.match(s, /포탈 백업에는 키가 들어가지 않으므로/);
  assert.match(s, /SECRETS_KEY_LOST=true/);
  assert.match(s, /sudo vmware-portal-otp/);
  // 기존 안내(INSTALL.md)와 같은 절차인가 — 두 문서가 같은 env 이름 · 같은 도구를 말한다.
  const inst = read('docs/INSTALL.md');
  assert.match(inst, /SECRETS_KEY_LOST=true/);
  assert.match(inst, /vmware-portal-otp/);
});

test('④ SETTINGS 자주 묻는 것 — "포탈 백업이 전부 담는다" 가 아니다', () => {
  const md = read('docs/SETTINGS.md');
  const i = md.indexOf('**Q. 어떤 파일을 백업해야 하나**');
  assert.ok(i >= 0);
  const qa = md.slice(i, md.indexOf('\n**Q.', i + 10));
  assert.doesNotMatch(qa, /전부 담는다/);
  assert.match(qa, /비밀 키는 담지 않는다/);
  assert.match(qa, /secrets-key/);
});

test('⑤ CONFIG-FILES 머리말 · NOTES(생성기) — 통째로 담는다 · 반드시 포함이 아니라 없다 · 따로 보관(머리말 🔑 줄과 모순 없음)', () => {
  const cf = read('docs/CONFIG-FILES.md');
  const head = cf.slice(0, cf.indexOf('💾'));
  assert.doesNotMatch(head, /통째로 담는다/);
  assert.doesNotMatch(head, /반드시 포함할 것/);
  assert.match(head, /비밀 키는 백업에 없다/);
  assert.match(head, /백업과 따로/);
  const gen = read('scripts/config-doc.mjs');
  const note = (k) => (new RegExp(`^\\s*'${k}':\\s*\\[(.*)\\],?$`, 'm').exec(gen) || [])[1] || '';
  assert.match(note('secrets-key'), /포탈 백업에 들어가지 않는다/);
  assert.match(note('secrets-key'), /SECRETS_KEY_LOST=true/);
  assert.match(note('auth-secret'), /포탈 백업에 들어가지 않는다/);
  assert.doesNotMatch(note('portal.env'), /백업 필수/);
  assert.match(note('portal.env'), /가려서 싣고/);
});
