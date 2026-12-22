#!/usr/bin/env node
/**
 * scripts/bareos-bundle-sign.mjs — Bareos 완전 설치 오프라인 번들의 서명 manifest + 최신 포인터(v2.844). **CI(bareos-bundle 워크플로)가 실행한다.**
 *
 *   node scripts/bareos-bundle-sign.mjs --version <BV> --dist <dir>
 *
 * dist 의 bareos-bundle-<BV>.tar.gz · bareos-bundle-<BV>.json 을 해시해 포탈 릴리스와 **같은 서명 키·같은 형식**(upgrade/signatureCore.js)으로
 * manifest 를 만들고, 수신측과 같은 코드(bareos/install/bundleDoc.js verifyBundle)로 다시 검증한 뒤 bareos-bundle.json(포인터)을 쓴다.
 * 개인키: env RELEASE_SIGNING_KEY(scripts/release-sign.mjs 와 같은 비밀) — 출력·저장하지 않는다.
 *
 * 잡 분리(워크플로 머리 주석 — 되돌리지 말 것): 번들은 인터넷 스크립트를 root 로 돌리는 **build 잡**이 만들고, 이 스크립트는 **publish 잡**이
 * 새 체크아웃에서 실행한다. 그래서 dist 의 두 파일은 **믿지 않는 입력**이다 — 키를 읽기 전에 `inspectDist` 로 받는 쪽 규칙(이름 · 판 · 일반 파일 ·
 * 크기 상한 · normContents)을 다시 본다. CI 의 서명 전 점검(scripts/bareos-bundle-check.mjs)은 같은 함수를 strict(두 파일 말고는 아무것도 없음)로 부른다.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isMainModule } from '../server/src/util/isMainModule.js';
import { buildManifest, signManifest, serializeEnvelope, VERSION_RE } from '../server/src/upgrade/signatureCore.js';
import { preflight, privateKeyFromEnv, loadRepoTrust, DEFAULT_KEYS_FILE } from './release-sign.mjs';
import { tarName, contentsName, manifestName, POINTER_NAME, buildPointer, verifyBundle, normContents, TAR_RE, TAR_MAX_BYTES, CONTENTS_MAX_BYTES } from '../server/src/bareos/install/bundleDoc.js';

/**
 * 믿지 않는 글을 로그 한 줄로 — 제어 문자 · 줄 구분 문자(U+2028/2029 포함)를 \uXXXX 로 바꾼다. 빌드 잡이 정한 값(파일 이름 · 내용 목록의 version 원문 —
 * 받는 쪽 normContents 사유에 실린다)이 publish 잡 로그에서 새 줄을 열어 워크플로 명령(`::add-mask::` · `::warning::` …)이 되지 않게(반증 4).
 * 받는 쪽 코드(bundleDoc.js)의 사유 문구는 중앙 화면에도 나가므로 그대로 두고, 로그로 나가는 이 스크립트 · 점검 CLI 쪽에서 감싼다.
 */
export const oneLine = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
/** 로그에 싣는 파일 이름 — 따옴표 · 이스케이프 · 길이 제한(산출물 이름은 빌드 잡이 정한 값). */
const shown = (n) => oneLine(JSON.stringify(String(n).slice(0, 80)));

/** 일반 파일만(심링크 · 디렉터리 · 장치 거부 — lstat). 없으면 null. */
function regularFile(p) {
  let st;
  try { st = fs.lstatSync(p); } catch (e) { if (e?.code === 'ENOENT') return null; throw e; }
  if (!st.isFile()) throw new Error(`${shown(path.basename(p))} 가 일반 파일이 아닙니다(심링크 · 디렉터리 거부)`);
  return st;
}

/**
 * 산출물 폴더를 받는 쪽 규칙으로 다시 본다(서명 전 · 키를 읽기 전) — 빌드 잡이 넘긴 이름 · 판 · 내용을 믿지 않는다.
 *  - strict(CI 서명 전 점검): 폴더에 **본체 + 내용 목록 두 파일만** · 판은 본체 이름(TAR_RE)에서 다시 구한다 · version 을 주면 그것과 같아야 한다.
 *  - 기본(signBundle): version(VERSION_RE)의 두 파일이 일반 파일로 있어야 하고, 이 스크립트가 쓸 manifest · 포인터 자리에 일반 파일이 아닌 것이 있으면 거부.
 *  공통: 크기(0 초과 · 상한 이하 — 받는 쪽 pointerIssue 와 같은 상한) · 내용 목록 JSON · normContents(받는 쪽 코드) · 판 일치.
 * @returns {{ version: string, tar: { path, size }, contents: { path, size, doc } }} 문제가 있으면 throw
 */
export function inspectDist({ dist, version, strict = false }) {
  if (typeof dist !== 'string' || !dist) throw new Error('산출물 폴더(--dist)를 주세요');
  let dst;
  try { dst = fs.lstatSync(dist); } catch { throw new Error(`산출물 폴더가 없습니다: ${shown(dist)}`); }
  if (!dst.isDirectory()) throw new Error(`산출물 폴더가 디렉터리가 아닙니다(심링크 거부): ${shown(dist)}`);
  let v = version;
  if (strict) {
    const names = fs.readdirSync(dist).sort();
    const tars = names.filter((n) => TAR_RE.test(n));
    if (tars.length !== 1) throw new Error(`본체(bareos-bundle-<x.y.z>.tar.gz)가 정확히 하나여야 합니다(${tars.length}개) — 폴더: ${names.slice(0, 8).map(shown).join(', ')}`);
    const fromName = TAR_RE.exec(tars[0])[1];
    if (v !== undefined && v !== fromName) throw new Error(`요청한 판(${shown(v)})이 산출물의 판(${fromName})과 다릅니다`);
    v = fromName;
    const want = [contentsName(v), tarName(v)];
    const extra = names.filter((n) => !want.includes(n));
    if (extra.length || names.length !== 2) throw new Error(`산출물 폴더에는 본체와 내용 목록 두 파일만 있어야 합니다 — 그 밖: ${extra.slice(0, 8).map(shown).join(', ') || '(없음)'} · 파일 ${names.length}개`);
  }
  if (!VERSION_RE.test(String(v || ''))) throw new Error(`번들 버전 형식이 아닙니다: ${shown(v)}`);
  const tarP = path.join(dist, tarName(v));
  const conP = path.join(dist, contentsName(v));
  const tarSt = regularFile(tarP); const conSt = regularFile(conP);
  for (const [st, p] of [[tarSt, tarP], [conSt, conP]]) if (!st) throw new Error(`산출물이 없습니다: ${path.basename(p)}`);
  for (const p of [path.join(dist, manifestName(v)), path.join(dist, POINTER_NAME)]) regularFile(p); // 덮어쓸 자리 — 심링크면 거부(따라가 쓰지 않게)
  if (tarSt.size <= 0 || tarSt.size > TAR_MAX_BYTES) throw new Error(`본체 크기(${tarSt.size}B)가 0 이거나 상한(${TAR_MAX_BYTES}B)보다 큽니다`);
  if (conSt.size <= 0 || conSt.size > CONTENTS_MAX_BYTES) throw new Error(`내용 목록 크기(${conSt.size}B)가 0 이거나 상한(${CONTENTS_MAX_BYTES}B)보다 큽니다`);
  let doc;
  try { doc = JSON.parse(fs.readFileSync(conP, 'utf8')); } catch { throw new Error('내용 목록이 JSON 이 아닙니다'); }
  const n = normContents(doc, v);
  if (n.issue) throw new Error(`내용 목록이 받는 쪽 규칙을 지나지 못합니다 — ${oneLine(n.issue)}`);
  return { version: v, tar: { path: tarP, size: tarSt.size }, contents: { path: conP, size: conSt.size, doc: n.contents } };
}

function sha256File(p) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(p, 'r');
  const buf = Buffer.alloc(1 << 20);
  let size = 0;
  try { for (;;) { const n = fs.readSync(fd, buf, 0, buf.length, null); if (!n) break; size += n; h.update(buf.subarray(0, n)); } } finally { fs.closeSync(fd); }
  return { sha256: h.digest('hex'), size };
}

export function signBundle({ version, dist, keysFile = DEFAULT_KEYS_FILE, env = process.env, now = new Date() }) {
  if (!VERSION_RE.test(String(version || ''))) throw new Error(`번들 버전 형식이 아닙니다: ${shown(version)}`);
  // 받는 쪽 규칙을 **키를 읽기 전에** — 틀린 산출물은 키에 닿지 않는다(잡 분리 · inspectDist)
  const { tar: { path: tarP }, contents: { path: conP } } = inspectDist({ dist, version });
  const pre = preflight({ env, keysFile });
  if (!pre.ok) throw new Error(`서명 사전 점검 실패:\n  - ${pre.problems.join('\n  - ')}`);
  const key = privateKeyFromEnv(env.RELEASE_SIGNING_KEY);
  const tar = sha256File(tarP); const con = sha256File(conP);
  const manifest = buildManifest({ version, keyId: pre.keyId, createdAt: now.toISOString(), files: [
    { name: tarName(version), kind: 'other', platform: 'linux-x64', ...tar },
    { name: contentsName(version), kind: 'other', platform: 'any', ...con },
  ] });
  const text = serializeEnvelope(signManifest(manifest, key));
  const pointer = buildPointer({ version, tarball: tar, contents: con });
  // 자기 검증 — 수신측(중앙)과 같은 코드로
  const { trust } = loadRepoTrust(keysFile);
  const v = verifyBundle({ pointer, manifestText: text, contentsBuf: fs.readFileSync(conP), contentsSha256: con.sha256, tar }, trust);
  if (!v.ok) throw new Error(`만든 번들 manifest 가 검증되지 않습니다(${oneLine(v.code)}): ${oneLine(v.reason)}`);
  fs.writeFileSync(path.join(dist, manifestName(version)), text);
  fs.writeFileSync(path.join(dist, POINTER_NAME), `${JSON.stringify(pointer, null, 2)}\n`);
  return { keyId: pre.keyId, pointer, contents: { bareosVersion: v.contents.bareosVersion, pyvmomi: v.contents.pyvmomi.versions, vddk: v.contents.vddk } };
}

if (isMainModule(import.meta)) {
  const a = process.argv.slice(2);
  const get = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  try {
    const r = signBundle({ version: get('--version'), dist: get('--dist') });
    console.log(JSON.stringify(r, null, 2));
  } catch (e) {
    console.error(String(e?.message || e));
    process.exit(1);
  }
}
