#!/usr/bin/env node
/**
 * scripts/secfeed-bundle-sign.mjs — 보안 자료 꾸러미의 서명 manifest + 형식 판별 포인터(v3.79). **CI(secfeed-bundle 워크플로)의 서명 잡이 실행한다.**
 *
 *   node scripts/secfeed-bundle-sign.mjs --dist <폴더> --prev-base <릴리스 주소>
 *   env: SECFEED_SIGNING_KEY · GITHUB_RUN_NUMBER · SECFEED_ALLOW_NO_PREV · SECFEED_ACCEPT_SOURCES · SECFEED_RELEASE_ASSETS_STATE · SECFEED_RELEASE_ASSETS_FILE
 *
 * - 서명 잡은 받기 잡과 **다른 잡**이다: 새로 체크아웃한 코드 · 의존성 설치 없음 · 받기 잡이 남긴 것은 **자료 파일(본체 gzip)뿐**(§9 S-01).
 *   그 자료는 받는 쪽 검증기(server/src/secfeed/bundleDoc.js parseBody)로 다시 읽어 형식이 맞을 때만 서명한다.
 * - 키는 **전용 키**(env SECFEED_SIGNING_KEY — 포탈 릴리스 키 RELEASE_SIGNING_KEY 가 아니다). 그 keyId 가 꾸러미 신뢰 목록에 있고 회수되지 않았고,
 *   **포탈 릴리스 키 목록에는 없어야** 한다(겹치면 거부 — 받는 쪽 trust.js 와 같은 판정).
 * - 서명 뒤 받는 쪽과 같은 코드(verifyBundle)로 다시 검증하고 포인터(secfeed-v<형식 판>.json)를 쓴다. 개인키는 출력 · 저장하지 않는다.
 * - **판 · 시각은 받기 잡이 정한 값을 그대로 믿지 않는다**(점검 A1-01): 판은 이 실행 번호(GITHUB_RUN_NUMBER) · 오늘 또는 어제(UTC)로 다시 계산한 값과 같아야 하고,
 *   머리의 만든 시각은 [지금 − 6시간, 지금 + 10분], 출처의 fetchedAt · lastOkAt · baseAt 은 만든 시각을 넘지 않아야 한다 — 먼 미래 판 하나가 전 포탈과
 *   게시 단계를 굳히는 길(이후 정상 판이 전부 '낮은 판')을 서명 단계에서 막는다.
 * - 거부 목록(packaging/secfeed-bundle/deny-names.txt — 새 체크아웃의 파일)으로 원격 접속 도구 이름을 다시 거른다(점검 A2-07 — 받기 잡만 거르면 신뢰 경계 밖 집행).
 * - **직전 판을 스스로 받아**(받기 잡과 같은 loadPrev · 저장소 신뢰 · 관대한 읽기) 다시 대조한다(반증 P3 — 새 이름 · 기준값도 신뢰 경계 안에서):
 *     · 새 실행 파일 이름 ⊆ 직전 판 이름 ∪ allow-names.txt(accept_sources 와 무관)
 *     · 정상 출처의 수량 · 핵심 칸을 직전 판의 기준과 견준다(accept_sources 의 출처만 면제) · 정상 출처의 기준 = 그 수(기준 세탁 방지)
 *     · 실패 출처는 기준이 직전 판 그대로이고 실린 항목이 직전 판 항목 그대로여야 한다(물려받기로 꾸민 항목 방지)
 *     · 직전 판을 못 읽거나(error) 주소가 없으면(skip) 서명하지 않는다 — allow_no_prev 일 때만 대조 없이 진행.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildManifest, signManifest, serializeEnvelope, keyIdOf } from '../server/src/upgrade/signatureCore.js';
import { bodyName, manifestName, pointerName, buildPointer, verifyBundle, parseBody, BODY_NAME_RE, isBundleVersion, sha256Of, SECFEED_PRODUCT, versionFor } from '../server/src/secfeed/bundleDoc.js';
import { buildSecfeedTrust, SECFEED_KEYS_FILE, RELEASE_KEYS_FILE } from '../server/src/secfeed/trust.js';
import { parseDenyList, SOURCES, sanityIssue, filledOf, sourceIdOf, knownNamesOf, nextKnownNames, filesOf } from '../packaging/secfeed-bundle/sources.mjs';
import { loadPrev, fetchBytes, readCiInputs, readAssetsInput, trimSlashes, ALLOW_FILE } from '../packaging/secfeed-bundle/build.mjs';

const DOC = 'docs/design/secfeed-bundle/README.md';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DENY_FILE = path.join(ROOT, 'packaging/secfeed-bundle/deny-names.txt');
const DAY = 86_400_000;
/** 만든 시각 허용 창 — 받기 잡(최대 20분) 뒤 곧바로 서명한다. 실패한 잡만 며칠 뒤 다시 돌리면 거부된다(전체를 다시 돌릴 것). */
export const BUILT_WINDOW = Object.freeze({ pastMs: 6 * 3_600_000, futureMs: 10 * 60_000 });
const RUN_RE = /^[0-9]{1,9}$/;

/**
 * 받기 잡이 남긴 본체의 판 · 시각 · 이름이 이 서명 실행과 맞는가(순수 — 점검 A1-01 · A2-07).
 * @returns {string[]} 문제 목록(비면 통과)
 */
export function consistencyIssues({ version, doc, env = process.env, now = new Date(), deny = new Set() }) {
  const problems = [];
  const run = String(env.GITHUB_RUN_NUMBER ?? '');
  if (!RUN_RE.test(run)) problems.push('실행 번호(GITHUB_RUN_NUMBER)가 없거나 형식이 아니어서 판을 대조할 수 없습니다 — 서명하지 않습니다');
  else {
    const want = [versionFor({ date: now, run }), versionFor({ date: new Date(now.getTime() - DAY), run })];
    if (!want.includes(version)) problems.push(`판(${version})이 이 실행으로 계산한 판(${want.join(' 또는 ')})과 다릅니다 — 받기 잡이 정한 판을 그대로 서명하지 않습니다`);
  }
  const nowMs = now.getTime();
  const built = typeof doc?.builtAt === 'string' ? Date.parse(doc.builtAt) : NaN;
  if (!Number.isFinite(built) || built < nowMs - BUILT_WINDOW.pastMs || built > nowMs + BUILT_WINDOW.futureMs) {
    problems.push(`만든 시각(${String(doc?.builtAt).slice(0, 40)})이 허용 창(지금 − 6시간 ~ 지금 + 10분) 밖입니다`);
  } else {
    const d = new Date(built);
    const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
    if (String(version).split('.')[1] !== ymd) problems.push(`판의 날짜(${version})가 만든 시각(${doc.builtAt})의 UTC 날짜와 다릅니다`);
    for (const x of doc.sources || []) {
      for (const k of ['fetchedAt', 'lastOkAt', 'baseAt']) {
        const t = typeof x[k] === 'string' ? Date.parse(x[k]) : NaN;
        if (Number.isFinite(t) && t > built) problems.push(`출처 ${x.id} 의 ${k}(${x[k]})가 만든 시각보다 뒤입니다`);
      }
    }
  }
  const hit = new Set();
  for (const it of doc?.rmm || []) for (const f of it.files || []) if (deny.has(f)) hit.add(f);
  if (hit.size) problems.push(`거부 목록(deny-names.txt)의 실행 파일 이름이 실려 있습니다: ${[...hit].sort().slice(0, 10).join(', ')}`);
  return problems;
}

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
  if (trust?.fatal) for (const e of trust.errors) problems.push(e);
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

const keyOf = (kind, x) => (kind === 'kev' ? x.cve : kind === 'eol' ? `${x.product}\u0000${x.cycle}` : String(x.name).toLowerCase());
const baseOf = (ps) => ({
  count: ps ? (Number.isSafeInteger(ps.baseCount) ? ps.baseCount : (ps.ok && Number.isSafeInteger(ps.count) ? ps.count : null)) : null,
  filled: ps ? (Number.isSafeInteger(ps.baseFilled) ? ps.baseFilled : (ps.ok && Number.isSafeInteger(ps.filled) ? ps.filled : null)) : null,
});

/**
 * 꾸러미 자체 일관성(직전 판 유무와 무관 — 반증 2회차 Q2). 받기 잡이 정한 값 중 **다시 셀 수 있는 것은 다시 센다**.
 *  · 출처가 다 있는가(sources.mjs 의 출처가 빠지면 거부 — 출처를 없애는 것은 sources.mjs PR 이다. 직전 판에만 있고 sources.mjs 에서 지운 출처는 괜찮다)
 *  · 정상 출처: 핵심 칸 수 = 실린 항목에서 센 값(filledOf — 받기 잡과 같은 함수) · 기준 = 그 판의 수 · 받은 시각 = 만든 시각
 *  · rmm 출처의 knownNames = nextKnownNames(직전 판이 알던 이름, 정상이면 이번에 실린 이름)(받기 잡과 같은 함수 — 이름을 끼워 넣어 다음 판의 새 이름 판정을 비켜 가지 못하게)
 * @returns {string[]} 문제 목록(비면 통과)
 */
export function selfIssues({ doc, prevDoc = null }) {
  const problems = [];
  const ids = new Set((doc.sources || []).map((x) => x.id));
  for (const d of SOURCES) if (!ids.has(d.id)) problems.push(`출처 ${d.id} 가 빠졌습니다 — 출처를 없애려면 packaging/secfeed-bundle/sources.mjs 를 PR 로 바꿉니다`);
  const prevKnown = prevDoc ? knownNamesOf(prevDoc) : new Set();
  for (const s of doc.sources || []) {
    const def = SOURCES.find((x) => x.id === s.id);
    if (!def) { problems.push(`모르는 출처(${s.id})가 실려 있습니다`); continue; }
    const items = (doc[def.kind] || []).filter((it) => sourceIdOf(def.kind, it) === s.id);
    if (items.length !== s.count) { problems.push(`출처 ${s.id} 의 수(${s.count})가 실린 항목 수(${items.length})와 다릅니다`); continue; }
    if (s.ok) {
      const f = filledOf(def.kind, items);
      if (s.filled !== f) problems.push(`출처 ${s.id} 의 핵심 칸 수(${s.filled})가 실린 항목에서 센 값(${f})과 맞지 않습니다`);
      if (s.baseCount !== s.count || s.baseFilled !== s.filled) problems.push(`정상 출처 ${s.id} 의 기준(${s.baseCount}/${s.baseFilled})이 그 판의 수(${s.count}/${s.filled})가 아닙니다`);
      if (s.lastOkAt !== doc.builtAt || s.fetchedAt !== doc.builtAt || s.baseAt !== doc.builtAt) problems.push(`정상 출처 ${s.id} 의 받은 시각 · 기준 시각이 만든 시각(${doc.builtAt})이 아닙니다`);
    }
    if (def.kind === 'rmm') {
      const want = nextKnownNames(prevKnown, s.ok ? filesOf(items) : []);
      const got = Array.isArray(s.knownNames) ? s.knownNames : [];
      if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`출처 ${s.id} 의 아는 이름(knownNames ${got.length}개)이 직전 판과 이번 판에서 정해진 값(${want.length}개)과 다릅니다`);
    }
  }
  return problems;
}

/**
 * 직전 판과의 대조(순수 — 반증 P3 · 2회차 Q1 · Q2). prev.doc 이 없으면(첫 게시) 문제 없음.
 *  · 새 실행 파일 이름 ⊆ 직전 판이 아는 이름(실린 이름 ∪ knownNames) ∪ 허용 목록(accept_sources 와 무관)
 *  · 정상 출처: 수량 · 핵심 칸을 직전 판의 기준과 견준다(accept_sources 의 출처만 면제)
 *  · 실패 출처: 기준 · 마지막 정상 시각이 직전 판 그대로 · 실린 항목이 직전 판 항목 그대로(물려받기로 꾸민 항목 방지)
 * @returns {string[]} 문제 목록(비면 통과)
 */
export function prevIssues({ doc, prev, accept = new Set(), allow = new Set() }) {
  const problems = [];
  const pdoc = prev?.doc;
  if (!pdoc) return problems;
  const known = knownNamesOf(pdoc);
  const fresh = new Set();
  for (const it of doc.rmm || []) for (const f of it.files || []) if (!known.has(f) && !allow.has(f)) fresh.add(f);
  if (fresh.size) problems.push(`직전 판이 알던 이름에도 허용 목록(allow-names.txt)에도 없는 실행 파일 이름 ${fresh.size}개: ${[...fresh].sort().slice(0, 10).join(', ')}`);
  const pmap = new Map((pdoc.sources || []).map((x) => [x.id, x]));
  for (const s of doc.sources || []) {
    const def = SOURCES.find((x) => x.id === s.id);
    if (!def) continue;   // selfIssues 가 잡는다
    const items = (doc[def.kind] || []).filter((it) => sourceIdOf(def.kind, it) === s.id);
    const ps = pmap.get(s.id);
    const base = baseOf(ps);
    if (s.ok) {
      const why = sanityIssue(def, s.count, base.count, { filled: s.filled, baseFilled: base.filled, accepted: accept.has(s.id) });
      if (why) problems.push(`출처 ${s.id}: ${why}`);
    } else {
      if ((s.baseCount ?? null) !== base.count || (s.baseFilled ?? null) !== base.filled) problems.push(`실패 출처 ${s.id} 의 기준(${s.baseCount}/${s.baseFilled})이 직전 판의 기준(${base.count}/${base.filled})과 다릅니다`);
      if (s.lastOkAt != null && s.lastOkAt !== (ps?.lastOkAt ?? null)) problems.push(`실패 출처 ${s.id} 의 마지막 정상 시각(${s.lastOkAt})이 직전 판(${ps?.lastOkAt ?? '없음'})과 다릅니다 — 물려받기 기한을 늘리지 않습니다`);
      const prevItems = new Map();
      for (const it of pdoc[def.kind] || []) if (sourceIdOf(def.kind, it) === s.id) prevItems.set(keyOf(def.kind, it), JSON.stringify(it));
      if (items.some((it) => prevItems.get(keyOf(def.kind, it)) !== JSON.stringify(it))) problems.push(`실패 출처 ${s.id} 는 직전 값을 물려받아야 하는데 직전 판과 다른 항목이 실려 있습니다`);
    }
  }
  return problems;
}

export async function signSecfeed({
  dist, env = process.env, keysFile = SECFEED_KEYS_FILE, releaseKeysFile = RELEASE_KEYS_FILE, now = new Date(), denyFile = DENY_FILE,
  allowFile = ALLOW_FILE, prevBase = '', get = (url, max) => fetchBytes(url, max), assets = null,
}) {
  const pre = preflightSecfeed({ env, keysFile, releaseKeysFile });
  if (!pre.ok) throw new Error(`서명 사전 점검 실패:\n  - ${pre.problems.join('\n  - ')}`);
  const { version, file } = findBody(dist);
  const body = fs.readFileSync(file);
  // 받기 잡이 남긴 자료를 받는 쪽 검증기로 먼저 읽는다 — 형식이 틀리면 서명하지 않는다
  const parsed = await parseBody(body, { version });
  if (!parsed.ok) throw new Error(`꾸러미 본체가 받는 쪽 검사를 지나지 못해 서명하지 않습니다(${parsed.code}) — ${parsed.reason}`);
  // 판 · 시각 · 이름 대조(서명 잡 = 믿는 쪽이 다시 본다)
  let deny;
  try { deny = parseDenyList(fs.readFileSync(denyFile, 'utf8')); } catch (e) { throw new Error(`거부 목록(${path.basename(denyFile)})을 읽지 못해 서명하지 않습니다(${e.code || e.message})`); }
  const issues = consistencyIssues({ version, doc: parsed.doc, env, now, deny });
  if (issues.length) throw new Error(`꾸러미 대조 실패 — 서명하지 않습니다:\n  - ${issues.join('\n  - ')}`);
  // 직전 판과 대조(반증 P3) — 입력은 받기 잡과 같은 env 검사
  const ci = readCiInputs(env);
  if (ci.error) throw new Error(`입력 검사 실패 — 서명하지 않습니다: ${ci.error}`);
  const as = assets || readAssetsInput(env);
  if (as.error) throw new Error(`릴리스 자산 목록 검사 실패 — 서명하지 않습니다: ${as.error}`);
  let allow;
  try { allow = parseDenyList(fs.readFileSync(allowFile, 'utf8')); } catch (e) { throw new Error(`허용 목록(${path.basename(allowFile)})을 읽지 못해 서명하지 않습니다(${e.code || e.message})`); }
  const prev = await loadPrev({ base: trimSlashes(prevBase), trust: pre.trust, get, assets: as });
  if (prev.status === 'error' || prev.status === 'skip') {
    if (!ci.allowNoPrev) throw new Error(`직전 판과 대조하지 못해 서명하지 않습니다(${prev.status} — ${prev.note}) — 확인한 뒤 workflow_dispatch 의 allow_no_prev 로만 진행합니다`);
  } else if (prev.status === 'ok') {
    const pi = prevIssues({ doc: parsed.doc, prev, accept: ci.accept, allow });
    if (pi.length) throw new Error(`직전 판(${prev.version})과 대조 실패 — 서명하지 않습니다:\n  - ${pi.join('\n  - ')}`);
  }
  // 자체 일관성은 직전 판 유무와 무관하게 본다(반증 2회차 Q2)
  const si = selfIssues({ doc: parsed.doc, prevDoc: prev.doc });
  if (si.length) throw new Error(`꾸러미 자체 대조 실패 — 서명하지 않습니다:\n  - ${si.join('\n  - ')}`);
  const meta = { size: body.length, sha256: sha256Of(body) };
  const manifest = buildManifest({ version, keyId: pre.keyId, createdAt: now.toISOString(), product: SECFEED_PRODUCT, files: [{ name: bodyName(version), kind: 'other', platform: 'any', ...meta }] });
  const text = serializeEnvelope(signManifest(manifest, pre.key));
  // 자기 검증 — 받는 쪽(포탈)과 같은 코드 · 같은 신뢰 판정으로
  const v = await verifyBundle({ manifestText: text, body, expectVersion: version }, pre.trust);
  if (!v.ok) throw new Error(`만든 manifest 가 검증되지 않습니다(${v.code}): ${v.reason}`);
  const pointer = buildPointer({ version, body: meta, builtAt: parsed.doc.builtAt });
  fs.writeFileSync(path.join(dist, manifestName(version)), text);
  fs.writeFileSync(path.join(dist, pointerName()), `${JSON.stringify(pointer, null, 2)}\n`);
  return { version, keyId: pre.keyId, pointer, counts: parsed.stats, prev: { status: prev.status, version: prev.version, note: prev.note, lenientDropped: prev.lenientDropped || 0 } };
}

const realOf = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && pathToFileURL(realOf(process.argv[1])).href === pathToFileURL(realOf(fileURLToPath(import.meta.url))).href) {
  const a = process.argv.slice(2);
  const i = a.indexOf('--dist');
  const j = a.indexOf('--prev-base');
  try {
    if (i < 0 || !a[i + 1]) throw new Error('사용법: node scripts/secfeed-bundle-sign.mjs --dist <폴더> --prev-base <릴리스 주소>');
    const r = await signSecfeed({ dist: a[i + 1], prevBase: j >= 0 ? (a[j + 1] || '') : '' });
    if (r.prev.lenientDropped) console.log(`::warning::직전 판에서 지금 받는 쪽 규칙에 맞지 않는 줄 ${r.prev.lenientDropped}개를 버리고 대조했습니다`);
    console.log(JSON.stringify({ version: r.version, keyId: r.keyId, counts: r.counts, prev: { status: r.prev.status, version: r.prev.version } }, null, 2));
  } catch (e) {
    console.error(String(e?.message || e));
    process.exit(1);
  }
}
