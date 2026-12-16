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
const { collectConfigDir, collectConfigDirAsync, REDACTED_META } = await import('../src/backup/service.js');
const { mergeRedactedKeyStore } = await import('../src/bmusage/onboard/keyBundle.js');

/** 마크다운에서 '### n.' 절 하나(다음 '### ' 전까지). */
// 절은 제목으로 찾는다 — 번호는 항목이 더해지면 밀린다(v3.92.1: 12번이 더해져 '33. 자격증명 저장 방식' 이 34번이 되면서 이 시험이 절을 못 찾았다).
function section(md, title) {
  const m = new RegExp(`^### \\d+\\. ${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?= |$)`, 'm').exec(md);
  assert.ok(m, `절을 찾지 못함: ${title}`);
  const i = m.index;
  const j = md.indexOf('\n### ', i + m[0].length);
  return md.slice(i, j < 0 ? undefined : j);
}

// 반증 3회차 nit(10): 백업은 collectConfigDirAsync 를 쓴다(동기 collectConfigDir 는 엣지 push 용) — 백업이 실제로 부르는 함수로 보고, 둘이 같은 결과인지도 본다.
test('① 코드 — 백업 수집 함수(collectConfigDirAsync)는 secrets-key · auth-secret 을 담지 않고 portal.env 의 키 값을 가린다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-key-'));
  fs.writeFileSync(path.join(dir, 'secrets-key'), 'K'.repeat(43));
  fs.writeFileSync(path.join(dir, 'auth-secret'), 'A'.repeat(64));
  fs.writeFileSync(path.join(dir, 'portal.env'), 'PORT=4000\nSECRETS_KEY=kkkkkkkkkkkkkkkkkkkk\nAUTH_SECRET=aaaaaaaaaaaaaaaaaaaa\n');
  fs.writeFileSync(path.join(dir, 'users.json'), '{"users":[]}');
  const out = await collectConfigDirAsync(dir);
  assert.deepEqual(collectConfigDir(dir), out, '엣지 push 용 동기 함수도 같은 결과');
  assert.deepEqual(Object.keys(out).filter((k) => k !== REDACTED_META).sort(), ['portal.env', 'users.json']);
  assert.ok(!('secrets-key' in out) && !('auth-secret' in out));
  assert.doesNotMatch(out['portal.env'], /kkkkkkkk|aaaaaaaa/);
  assert.match(out['portal.env'], /PORT=4000/);
  assert.deepEqual([...out[REDACTED_META]['portal.env']].sort(), ['AUTH_SECRET', 'SECRETS_KEY']);
});

test('② SETTINGS §10 포탈 백업 — 키가 들어 있다고 말하지 않고, 따로 보관 · 없다고 말한다', () => {
  const s = section(read('docs/SETTINGS.md'), '포탈 백업');
  assert.doesNotMatch(s, /백업 파일에는[^\n]*`(secrets-key|auth-secret)`[^\n]*들어 있다/);
  assert.doesNotMatch(s, /CONFIG_DIR` 전체/);
  assert.match(s, /비밀 키는 백업에 없다/);
  assert.match(s, /백업과 따로 보관/);
  assert.match(s, /OTP 는 다시 등록/);
});

test('③ SETTINGS §33 자격증명 저장 방식 — "백업에 반드시 포함" 이 아니라 따로 보관 + 복구 절차(INSTALL.md 와 같은 말)', () => {
  const s = section(read('docs/SETTINGS.md'), '자격증명 저장 방식');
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

/*
 * 반증 3회차 should(4 — 재현 exp/sshkeys.mjs): SSH 키 저장소(ssh-keys.json)는 백업에 들어가지만 개인키 · passphrase · 공통 계정 비밀번호는 봉인돼 있어도
 *   번들에서 빠진다(bmusage/onboard/keyBundle.js — 봉인 키와 무관한 번들 제외). 복원은 지금 파일의 같은 키(지문) · 같은 계정 값을 이어 붙이므로
 *   다른 호스트로 복원하면 **키를 함께 옮겨도** 그 키는 빠지고 계정은 비밀번호 없이 남는다. 고친 §10 · 화면 표지가 이것을 말하지 않아 '키만 따로 두면 된다' 로 읽혔다.
 */
const SSH_STORE = JSON.stringify({
  keys: [{ id: 'k1', name: 'k1', fingerprint: 'SHA256:aaaa', publicKey: 'ssh-ed25519 AAAA k1', privateKey: 'enc:v1:PRIVATE', passphrase: 'enc:v1:PASS' }],
  accounts: [{ id: 'a1', kind: 'common', os: 'linux', username: 'svc', password: 'enc:v1:PW' }],
});

test('⑥ 코드 — SSH 키 저장소의 개인키 · passphrase · 공통 계정 비밀번호는 번들에 없고, 다른 호스트 복원에서 빠진다(같은 호스트면 되살린다)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-ssh-'));
  fs.writeFileSync(path.join(dir, 'ssh-keys.json'), SSH_STORE);
  const out = await collectConfigDirAsync(dir);
  const b = out['ssh-keys.json'];
  assert.ok(b, 'ssh-keys.json 은 백업에 들어간다');
  assert.doesNotMatch(b, /PRIVATE|enc:v1:PASS|enc:v1:PW/);
  assert.match(b, /SHA256:aaaa/, '지문 · 공개키는 남는다');
  const other = mergeRedactedKeyStore(b, '');   // 다른 호스트(지금 파일 없음) — 키를 옮겼든 말든 같은 결과다(봉인 키를 보지 않는다)
  assert.deepEqual(other.dropped.sort(), ['account:a1', 'key:k1']);
  assert.equal(other.restored, 0);
  const same = mergeRedactedKeyStore(b, SSH_STORE);   // 같은 호스트 — 지금 파일의 봉인본을 옮겨 붙인다
  assert.equal(same.dropped.length, 0);
  assert.match(same.text, /enc:v1:PRIVATE/);
});

test('⑦ 문서 · 화면 기준 — §10 · §33 · CONFIG-FILES 가 SSH 키 저장소는 키를 옮겨도 다시 등록해야 한다고 말한다', () => {
  const md = read('docs/SETTINGS.md');
  const s10 = section(md, '포탈 백업');
  assert.match(s10, /ssh-keys\.json/);
  assert.match(s10, /개인키 · passphrase · 법인 공통 계정 비밀번호/);
  assert.match(s10, /키를 함께 옮겨도/);
  assert.match(s10, /설정 › 보안 › 서버 접속\(SSH · Windows\)\(§38\)에서 다시 등록/);   // 반증 4회차 nit 2: 지금 메뉴 이름
  assert.doesNotMatch(s10, /SSH 공용 접속/);
  // 반증 4회차 should 1: 상태 파일은 백업에 들어간다(변경 감시 · 엣지 push 에서만 빠진다) — '상태 파일 제외' 라고 말하지 않는다
  assert.doesNotMatch(s10.split('\n').find((l) => l.startsWith('- **무엇**')) || '', /상태 파일 · /);
  assert.match(s10, /상태 파일\(엣지 수집본 `central-fleet\.json` 등 포함\)은 담되/);
  assert.doesNotMatch(s10, /push 에서만 뺀다/, '반증 5회차 nit N1: 복원은 일부를 건너뛰거나 지금 값을 둔다 — "만" 이 아니다');
  assert.match(s10, /CENTRAL_TOKEN/, '토큰 값은 새 호스트 값 — 엣지가 쓰던 중앙 토큰');
  assert.match(s10, /키를 새 호스트에 먼저 두고 복원하면/);
  const s33 = section(md, '자격증명 저장 방식');
  assert.match(s33, /SSH 키 저장소/);
  assert.match(s33, /키를 옮겨도/);
  const cf = read('docs/CONFIG-FILES.md');
  const head = cf.slice(0, cf.indexOf('💾'));
  assert.match(head, /ssh-keys\.json/);
  assert.match(head, /키를 함께 옮겨도/);
  assert.match(head, /엣지 수집본을 포함한 상태 파일은 담되/, '반증 4 · 5회차: 머리말도 상태 파일(엣지 수집본 포함)을 담는다고 말한다');
  assert.doesNotMatch(head, /push 에서만 뺀다/);
  assert.doesNotMatch(head, /상태 파일 · DB 는 빼고/);
  assert.match(head, /설정 › 보안 › 서버 접속\(SSH · Windows\)에서 다시 등록/);
  const gen = read('scripts/config-doc.mjs');
  const note = (new RegExp(`^\\s*'ssh-keys\\.json':\\s*\\[(.*)\\],?$`, 'm').exec(gen) || [])[1] || '';
  assert.match(note, /포탈 백업에는 싣지 않는다/);
  assert.match(note, /다시 등록/);
});

test('⑧ INSTALL · README · server/CLAUDE — "백업에 portal.env(AUTH_SECRET·CENTRAL_TOKEN) 사본" 이 아니라 그 값은 가려진다(v2.538)', () => {
  for (const f of ['docs/INSTALL.md', 'README.md', 'server/CLAUDE.md']) {
    const lines = read(f).split('\n').filter((l) => /백업/.test(l) && /portal\.env/.test(l) && /AUTH_SECRET/.test(l));
    assert.ok(lines.length >= 1, `${f}: 백업 · portal.env · AUTH_SECRET 을 함께 말하는 줄`);
    for (const l of lines) {
      assert.doesNotMatch(l, /portal\.env`\s*\(\s*\**AUTH_SECRET/, `${f}: ${l.slice(0, 90)}`);
      assert.match(l, /가려|가린다/, `${f}: 가린다는 말이 없다 — ${l.slice(0, 90)}`);
    }
  }
});

test('반증 5회차 should(S1) — 문서가 말하는 \'빠지는 큰 수집 파일 4개\' 는 코드의 DATA_FILE_NAMES 와 같고, 엣지 수집본은 상태 파일로 번들에 들어간다', async () => {
  const { DATA_FILE_NAMES } = await import('../src/backup/stagedRestore.js');
  const { RUNTIME_STATE_NAMES } = await import('../src/backup/service.js');
  const md = read('docs/SETTINGS.md');
  const what = section(md, '포탈 백업').split('\n').find((l) => l.startsWith('- **무엇**')) || '';
  assert.equal(DATA_FILE_NAMES.size, 4, '문서 · 화면이 \'4개\' 라고 말한다 — 바뀌면 함께 고칠 것');
  for (const n of DATA_FILE_NAMES) assert.ok(what.includes('`' + n + '`'), `§10 '무엇' 에 ${n} 이 없다`);
  for (const n of ['central-fleet.json', 'central-agent-storage.json', 'central-agent-cvp.json']) {
    assert.ok(RUNTIME_STATE_NAMES.has(n) && !DATA_FILE_NAMES.has(n), `${n} 은 상태 파일(번들에 들어감)이다`);
  }
  const ui = read('web/src/views/PortalBackup.jsx');
  assert.match(ui, /큰 수집 파일 4개/);
});

