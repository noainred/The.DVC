import './_isolateConfig.js';
/**
 * 화면 반증 11d R2(재현 — 데이터 유실): 사용자 릴리스 노트(CONFIG_DIR/release-notes.json)를 **읽지 못하면**(EACCES · EIO — 파일은 온전)
 *   예전 readJson 은 손상과 같이 원본을 `.corrupt.*` 로 옮기고 빈 목록을 돌려줬다 — 다음 관리자 저장이 한 건만 든 파일을 써서 그동안의 노트가
 *   보존본에만 남았다(권한을 고쳐도 돌아오지 않는다). 목록 캐시도 stat 열쇠라 권한만 고친 회복(파일 그대로)을 놓쳤다.
 *   이제: 읽기 오류는 옮기지 않고 · 저장 · 삭제는 409 로 거절하고 · 목록은 그 판을 캐시하지 않는다. 손상은 예전대로(보존본 + 새 파일).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const { config } = await import('../src/config.js');
const RN = await import('../src/release-notes.js');
const USER = path.join(config.configDir, 'release-notes.json');
const realRead = fs.readFileSync;
const BUILTIN = path.resolve(new URL('../src/release-notes.json', import.meta.url).pathname);
let failing = false; let failBuiltin = false;
fs.readFileSync = function (f, ...a) {
  if (failing && typeof f === 'string' && path.resolve(f) === path.resolve(USER)) throw Object.assign(new Error(`EACCES: permission denied, open '${f}'`), { code: 'EACCES' });
  if (failBuiltin && typeof f === 'string' && path.resolve(f) === BUILTIN) throw Object.assign(new Error(`EIO: i/o error, read`), { code: 'EIO' });
  return realRead.call(this, f, ...a);
};
after(() => { fs.readFileSync = realRead; });
const corruptCopies = () => fs.readdirSync(config.configDir).filter((f) => f.startsWith('release-notes.json.corrupt.'));
const userVersions = () => RN.listNotes().filter((n) => n.source === 'user').map((n) => n.version).sort();
const quiet = (fn) => { const w = console.warn; const e = console.error; console.warn = () => {}; console.error = () => {}; try { return fn(); } finally { console.warn = w; console.error = e; } };
const put = (notes) => fs.writeFileSync(USER, JSON.stringify({ notes }, null, 2));

test('R2 읽기 오류 — 원본을 옮기지 않고 저장 · 삭제를 409 로 거절한다 · 고치면 그동안의 노트 위에 저장된다', () => quiet(() => {
  for (const f of corruptCopies()) fs.rmSync(path.join(config.configDir, f));
  put([{ version: '9.0.1', title: 'a', notes: ['x'] }, { version: '9.0.2', title: 'b', notes: ['y'] }]);
  assert.deepEqual(userVersions(), ['9.0.1', '9.0.2'], '시험 전제');
  const body = realRead(USER, 'utf8');
  failing = true;
  try {
    const s = RN.saveNote({ version: '9.0.3', title: 'c', notes: ['z'] });
    assert.equal(s.ok, false); assert.equal(s.status, 409); assert.equal(s.error, 'readError');
    assert.match(s.reason, /원본은 그대로/); assert.match(s.reason, /EACCES/);
    const d = RN.deleteNote('9.0.1');
    assert.equal(d.ok, false); assert.equal(d.status, 409, '삭제도 거절(빈 목록에서 \'없음\' 이라 답하지 않는다)');
    assert.deepEqual(corruptCopies(), [], '읽기 오류에 보존본을 만들지 않는다(예전: 온전한 원본을 .corrupt 로 옮겼다)');
    assert.equal(realRead(USER, 'utf8'), body, '원본은 그대로');
  } finally { failing = false; }
  assert.equal(RN.saveNote({ version: '9.0.3', title: 'c', notes: ['z'] }).ok, true, '고치면 저장된다');
  assert.deepEqual(userVersions(), ['9.0.1', '9.0.2', '9.0.3'], '그동안의 노트 위에 저장됐다(예전: 9.0.3 하나만 남았다)');
  fs.rmSync(USER, { force: true });
}));

test('R2 목록 — 읽기 오류 판은 캐시하지 않는다: 파일 stat 그대로 권한만 고친 회복도 다음 호출에 보인다', () => quiet(() => {
  put([{ version: '9.1.1', title: 'a', notes: ['x'] }]);
  failing = true;
  let st0;
  try {
    put([{ version: '9.1.1', title: 'a', notes: ['x'] }, { version: '9.1.2', title: 'b', notes: ['y'] }]);   // 교체(권한이 틀린 채) — stat 이 바뀌어 다시 읽는다
    st0 = fs.statSync(USER);
    assert.deepEqual(userVersions(), [], '읽지 못한 동안은 사용자 노트가 빠진다(내장본만)');
    assert.ok(RN.listNotes().some((n) => n.source === 'builtin'), '내장본은 그대로');
  } finally { failing = false; }
  const st1 = fs.statSync(USER);
  assert.equal(`${st1.mtimeMs}:${st1.size}`, `${st0.mtimeMs}:${st0.size}`, '시험 전제: 파일 stat 그대로');
  assert.deepEqual(userVersions(), ['9.1.1', '9.1.2'], '회복이 보인다(예전: stat 열쇠가 같아 빈 판을 계속 돌려줬다)');
  fs.rmSync(USER, { force: true });
}));

test('R2 내장본 — 읽기 오류(EIO)는 캐시하지 않는다: 다음 호출이 다시 읽어 내장 노트가 돌아온다(파일 그대로)', () => quiet(() => {
  const builtins = () => RN.listNotes().filter((n) => n.source === 'builtin').length;
  const n0 = builtins();
  assert.ok(n0 > 0, '시험 전제: 내장 노트');
  fs.writeFileSync(USER, JSON.stringify({ notes: [{ version: '9.3.1', title: 'a', notes: ['x'] }] }));   // 목록 열쇠를 바꿔 다시 만들게
  failBuiltin = true;
  try { RN._resetBuiltinNotesForTest(); assert.equal(builtins(), 0, '시험 전제: 내장본을 못 읽은 판'); } finally { failBuiltin = false; }
  assert.equal(builtins(), n0, '회복 — 못 읽은 내장본을 캐시하지 않았다');
  fs.rmSync(USER, { force: true });
}));

test('R2 대조 — 손상(형식 오류)은 예전대로 보존본으로 옮기고 다음 저장이 새 파일을 만든다(v2.479 B-18)', () => quiet(() => {
  for (const f of corruptCopies()) fs.rmSync(path.join(config.configDir, f));
  fs.writeFileSync(USER, '{ broken');
  assert.deepEqual(userVersions(), []);
  assert.equal(corruptCopies().length, 1, '손상본 보존');
  assert.equal(RN.saveNote({ version: '9.2.1', title: 'a', notes: ['x'] }).ok, true, '손상은 저장을 막지 않는다');
  assert.deepEqual(userVersions(), ['9.2.1']);
  fs.rmSync(USER, { force: true });
  for (const f of corruptCopies()) fs.rmSync(path.join(config.configDir, f));
}));

test('R2 라우트 — 거절 상태 코드(409)를 그대로 낸다 · 모듈은 existsSync 로 유무를 가르지 않는다', () => {
  const route = stripComments(realRead(new URL('../src/routes/admin/deployLlm.js', import.meta.url), 'utf8'));
  assert.equal(route.split('res.status(body.ok ? 200 : (status || 400)).json(body)').length - 1, 2, '저장 · 삭제 두 라우트(반증 11e: status 칸은 떼어 내고 — 실제 호출은 readErrRecover11e)');
  const mod = stripComments(realRead(new URL('../src/release-notes.js', import.meta.url), 'utf8'));
  assert.doesNotMatch(mod, /\bexistsSync\(|preserveCorrupt\(/, '판정은 readJsonFile 하나(손상 보존도 그 안에서)');
});
