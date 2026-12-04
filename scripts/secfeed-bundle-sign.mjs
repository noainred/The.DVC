#!/usr/bin/env node
/**
 * scripts/secfeed-bundle-sign.mjs — 보안 자료 꾸러미의 서명 manifest + 형식 판별 포인터(v3.79). **CI(secfeed-bundle 워크플로)의 서명 잡이 실행한다.**
 *
 *   node scripts/secfeed-bundle-sign.mjs --dist <폴더>
 *
 * - 서명 잡은 받기 잡과 **다른 잡**이다: 새로 체크아웃한 코드 · 의존성 설치 없음 · 받기 잡이 남긴 것은 **자료 파일(본체 gzip)뿐**(§9 S-01).
 *   그 자료는 받는 쪽 검증기(server/src/secfeed/bundleDoc.js parseBody)로 다시 읽어 형식이 맞을 때만 서명한다.
 * - 키는 **전용 키**(env SECFEED_SIGNING_KEY — 포탈 릴리스 키 RELEASE_SIGNING_KEY 가 아니다). 그 keyId 가 꾸러미 신뢰 목록에 있고 회수되지 않았고,
 *   **포탈 릴리스 키 목록에는 없어야** 한다(겹치면 거부 — 받는 쪽 trust.js 와 같은 판정).
 * - 서명 뒤 받는 쪽과 같은 코드(verifyBundle)로 다시 검증하고 포인터(secfeed-v<형식 판>.json)를 쓴다. 개인키는 출력 · 저장하지 않는다.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildManifest, signManifest, serializeEnvelope, keyIdOf } from '../server/src/upgrade/signatureCore.js';
import { bodyName, manifestName, pointerName, buildPointer, verifyBundle, parseBody, BODY_NAME_RE, isBundleVersion, sha256Of } from '../server/src/secfeed/bundleDoc.js';
import { buildSecfeedTrust, SECFEED_KEYS_FILE, RELEASE_KEYS_FILE } from '../server/src/secfeed/trust.js';

const DOC = 'docs/design/secfeed-bundle/README.md';

/** env 값 → Ed25519 개인키. 실패 사유에 키 내용을 싣지 않는다. */
export function secfeedKeyFromEnv(raw) {
  const s = String(raw || '').trim();
  if (!s) throw new Error(`비밀 SECFEED_SIGNING_KEY 가 비어 있습니다 — node scripts/secfeed-keygen.mjs 로 전용 키를 만들어 GitHub 비밀에 등록하세요(${DOC} '키 준비')`);
  const pem = s.includes('-----BEGIN') ? s : (() => { try { return Buffer.from(s, 'base64').toString('utf8'); } catch { return ''; } })();
  let key;
  try { key = crypto.createPrivateKey({ key: pem, format: 'pem' }); } catch { throw new Error('SECFEED_SIGNING_KEY 를 PKCS#8 PEM 개인키로 읽지 못했습니다(원문 PEM 또는 그 base64 여야 합니다)'); }
  if (key.asymmetricKeyType !== 'ed25519') throw new Error(`SECFEED_SIGNING_KEY 가 Ed25519 키가 아닙니다(${key.asymmetricKeyType})`);
  return key;
}

/** 두 저장소 목록 → 꾸러미 신뢰(받는 쪽과 같은 판정). */
function readTrust(keysFile, releaseKeysFile) {
  const rd = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { throw new Error(`키 목록을 읽지 못했습니다(${path.basename(f)}: ${e.code || e.message})`); } };
  return buildSecfeedTrust(rd(keysFile), rd(releaseKeysFile));
}

/** 사전 점검 — 게시 전에 실패해야 할 조건을 모두 본다. */
export function preflightSecfeed({ env = process.env, keysFile = SECFEED_KEYS_FILE, releaseKeysFile = RELEASE_KEYS_FILE } = {}) {
  const problems = [];
  let trust = null;
  try { trust = readTrust(keysFile, releaseKeysFile); } catch (e) { problems.push(e.message); }
  if (trust?.fatal) problems.push(...trust.errors);
  else if (trust && !trust.activeCount) problems.push(`꾸러미 신뢰 키 목록(server/src/secfeed/secfeed-signing-keys.json)에 쓸 수 있는 키가 없습니다 — 이 상태로 게시하면 포탈이 받지 않습니다(${DOC} '키 준비')`);
  let keyId = null; let key = null;
  try {
    key = secfeedKeyFromEnv(env.SECFEED_SIGNING_KEY);
    keyId = keyIdOf(crypto.createPublicKey(key));
    const k = trust?.byId?.get(keyId);
    if (!k || !k.publicKey) problems.push(`서명 개인키의 keyId(${keyId})가 꾸러미 신뢰 목록에 없습니다 — 공개키를 목록에 추가해 포탈 릴리스로 내보내거나 비밀을 맞는 키로 바꾸세요`);
    else if (k.revoked) problems.push(`서명 개인키의 keyId(${keyId})가 회수된 키입니다`);
  } catch (e) { problems.push(e.message); }
  // 포탈 릴리스 키와 같은 키면 거부(받는 쪽도 거부하지만 게시 전에 멈춘다)
  if (keyId) {
    try {
      const rel = JSON.parse(fs.readFileSync(releaseKeysFile, 'utf8'));
      const ids = new Set([...(Array.isArray(rel.keys) ? rel.keys.map((x) => x?.keyId) : []), ...(Array.isArray(rel.revoked) ? rel.revoked : [])]);
      if (ids.has(keyId)) problems.push(`SECFEED_SIGNING_KEY 가 포탈 릴리스 키(${keyId})와 같습니다 — 전용 키를 쓰세요(용도 분리)`);
    } catch (e) { problems.push(`포탈 릴리스 키 목록을 읽지 못했습니다(${e.code || e.message})`); }
  }
  return { ok: problems.length === 0, problems, keyId, key: problems.length ? null : key, trust };
}

/** dist 에서 꾸러미 본체 하나를 찾는다(정확히 하나여야 한다). */
export function findBody(dist) {
  const names = fs.readdirSync(dist).filter((n) => BODY_NAME_RE.test(n));
  if (names.length !== 1) throw new Error(`꾸러미 본체가 정확히 하나여야 합니다(${names.length}개)`);
  const version = BODY_NAME_RE.exec(names[0])[1];
  if (!isBundleVersion(version)) throw new Error(`꾸러미 판 형식이 아닙니다: ${version}`);
  return { version, file: path.join(dist, names[0]) };
}

export async function signSecfeed({ dist, env = process.env, keysFile = SECFEED_KEYS_FILE, releaseKeysFile = RELEASE_KEYS_FILE, now = new Date() }) {
  const pre = preflightSecfeed({ env, keysFile, releaseKeysFile });
  if (!pre.ok) throw new Error(`서명 사전 점검 실패:\n  - ${pre.problems.join('\n  - ')}`);
  const { version, file } = findBody(dist);
  const body = fs.readFileSync(file);
  // 받기 잡이 남긴 자료를 받는 쪽 검증기로 먼저 읽는다 — 형식이 틀리면 서명하지 않는다
  const parsed = await parseBody(body, { version });
  if (!parsed.ok) throw new Error(`꾸러미 본체가 받는 쪽 검사를 지나지 못해 서명하지 않습니다(${parsed.code}) — ${parsed.reason}`);
  const meta = { size: body.length, sha256: sha256Of(body) };
  const manifest = buildManifest({ version, keyId: pre.keyId, createdAt: now.toISOString(), files: [{ name: bodyName(version), kind: 'other', platform: 'any', ...meta }] });
  const text = serializeEnvelope(signManifest(manifest, pre.key));
  // 자기 검증 — 받는 쪽(포탈)과 같은 코드 · 같은 신뢰 판정으로
  const v = await verifyBundle({ manifestText: text, body, expectVersion: version }, pre.trust);
  if (!v.ok) throw new Error(`만든 manifest 가 검증되지 않습니다(${v.code}): ${v.reason}`);
  const pointer = buildPointer({ version, body: meta, builtAt: parsed.doc.builtAt });
  fs.writeFileSync(path.join(dist, manifestName(version)), text);
  fs.writeFileSync(path.join(dist, pointerName()), `${JSON.stringify(pointer, null, 2)}\n`);
  return { version, keyId: pre.keyId, pointer, counts: parsed.stats };
}

const realOf = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && pathToFileURL(realOf(process.argv[1])).href === pathToFileURL(realOf(fileURLToPath(import.meta.url))).href) {
  const a = process.argv.slice(2);
  const i = a.indexOf('--dist');
  try {
    if (i < 0 || !a[i + 1]) throw new Error('사용법: node scripts/secfeed-bundle-sign.mjs --dist <폴더>');
    const r = await signSecfeed({ dist: a[i + 1] });
    console.log(JSON.stringify({ version: r.version, keyId: r.keyId, counts: r.counts }, null, 2));
  } catch (e) {
    console.error(String(e?.message || e));
    process.exit(1);
  }
}
