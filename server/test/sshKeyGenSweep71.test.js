// ssh2 의 `utils.generateKeyPairSync('ed25519')` 는 자기 파서가 거부하는 키를 1/256 쯤 만든다(앞자리 0 바이트를 버린다 — 2026-12-22 실측 125,589개 가운데 478개).
//   v2.590 CI 사고 · v2.677 · 랙 71회차(ossecDbg14R 이 스윕에서 한 번 실패)로 같은 까닭이 세 번 — 시험 · 제품 코드 모두 쓰지 않는다.
//   시험 키는 `_sshKeyFixtures.js ed25519Key()` · 호스트 키는 Node crypto 의 EC SEC1 PEM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RE = /\butils\s*(?:\?\.|\.)\s*generateKeyPair(?:Sync)?\s*\(/;
// rebut113 은 ssh2 가 만든 키의 KDF 값만 보고 '파싱 성공' 을 단정하지 않는다(그 파일의 주석)
const ALLOW = new Set(['rebut113.test.js']);
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])).filter((f) => /\.(?:m|c)?js$/.test(f));

test('ssh2 의 키 생성기를 쓰는 시험 · 제품 코드가 없다', () => {
  const files = [...walk(HERE), ...walk(path.join(HERE, '../src'))].filter((f) => !ALLOW.has(path.basename(f)) && f !== fileURLToPath(import.meta.url));
  assert.ok(files.length > 1500, `훑은 파일이 너무 적다(${files.length})`);
  const bad = files.filter((f) => { const s = fs.readFileSync(f, 'utf8'); return s.includes('generateKeyPair') && RE.test(stripComments(s)); }).map((f) => path.relative(HERE, f));
  assert.deepEqual(bad, []);
  assert.ok(RE.test("const k = ssh2.utils.generateKeyPairSync('ed25519').private;") && RE.test("utils.generateKeyPair('ed25519', cb)") && !RE.test("crypto.generateKeyPairSync('ed25519')"));   // 훑는 식이 살아 있다
});
