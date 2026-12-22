/**
 * test/secfeedBundle379.test.js — v3.79 보안 자료 꾸러미: 형식 · 검증 코어 · 전용 신뢰 키(만드는 쪽은 secfeedProducer379.test.js).
 *
 *  ① 판 이름 — 형식 판 · 달력 날짜 · 다른 제품 판 거부 · 숫자 비교
 *  ② 본체 — 왕복 · 같은 자료 = 같은 바이트 · 모르는 칸 버림 · 모르는 줄 종류는 세고 버림
 *  ③ 본체 거부 — 틀린 칸 · http 링크 · 제어 문자 · 겹침 · 판 불일치 · 압축 폭탄 · 깨진 UTF-8 · 잘린 파일 · gzip 아님
 *  ④ verifyBundle — 서명 · 해시 · 판 · 이름 · 다른 키 · 다른 제품 manifest(포탈 · Bareos) 거부
 *  ⑤ 전용 신뢰 키 — 포탈 릴리스 키와 겹치면 fatal · 릴리스 쪽 회수가 이김 · 저장소 목록끼리 겹침 없음
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  isBundleVersion, cmpVersion, versionFor, encodeBody, gzipBody, parseBody, verifyBundle, verifyManifestFor, pointerIssue, buildPointer,
  bodyName, sha256Of, LIMITS, FORMAT_V, SECFEED_PRODUCT, formatFingerprint, futureIssue, versionDateMs, FUTURE_SLACK_MS,
} from '../src/secfeed/bundleDoc.js';
import { verifyEnvelopeText, mergeTrust, parseKeysDoc } from '../src/upgrade/signatureCore.js';
import { buildSecfeedTrust, SECFEED_KEYS_FILE, RELEASE_KEYS_FILE } from '../src/secfeed/trust.js';
import { mkKey, keysDoc, signFor, sampleDoc, gzOf, kev, eol, src, AT, kevJson, eolMd, rmmJson, releaseFiles, fakeFetcher, kevJsonN, rmmJsonN } from './_secfeedFixtures.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'secfeed379-'));
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const V = '1.20261204.7';
const K = mkKey();
const TRUST = buildSecfeedTrust(keysDoc(K.entry), keysDoc());

test('① 판 이름 — 형식 판 · 달력 날짜 · 다른 제품 판 거부 · 숫자 비교', () => {
  assert.equal(isBundleVersion(V), true);
  for (const bad of ['2.20261204.7', '1.20261332.1', '1.20260230.1', '3.78.0', '24.20261101.3', '1.2026120.1', '1.20261204', 'v1.20261204.7', '']) assert.equal(isBundleVersion(bad), false, bad);
  assert.ok(cmpVersion('1.20261204.10', '1.20261204.9') > 0, '숫자로 비교한다(글자 순 아님)');
  assert.ok(cmpVersion('1.20261205.1', '1.20261204.99') > 0);
  assert.equal(cmpVersion(V, V), 0);
  assert.ok(Number.isNaN(cmpVersion('x', V)));
  assert.equal(versionFor({ date: new Date('2026-12-04T23:00:00Z'), run: 7 }), V);
  assert.throws(() => versionFor({ date: new Date(), run: -1 }));
  assert.equal(FORMAT_V, 1);
  // 정규형만(앞자리 0 없음) — 숫자로 같은 판이 글자로 달라 보류 판정이 갈리지 않게(점검 A1-05)
  for (const bad of ['1.20261204.07', '01.20261204.7', '1.020261204.7']) assert.equal(isBundleVersion(bad), false, bad);
  assert.equal(isBundleVersion('1.20261204.0'), true);
  // 미래 판정 — 판 날짜 · 만든 시각 · 서명 시각 중 하나라도 지금 + 하루보다 뒤면(점검 A1-01)
  const now = Date.parse('2026-12-04T12:00:00.000Z');
  assert.equal(versionDateMs(V), Date.parse('2026-12-04T00:00:00.000Z'));
  assert.equal(futureIssue({ version: V }, now), '');
  assert.equal(futureIssue({ version: '1.20261205.1' }, now), '', '하루 여유(시계 어긋남)');
  assert.match(futureIssue({ version: '1.20261206.1' }, now), /판의 날짜/);
  assert.match(futureIssue({ version: V, builtAt: new Date(now + FUTURE_SLACK_MS + 1).toISOString() }, now), /만든 시각/);
  assert.match(futureIssue({ version: V, createdAt: new Date(now + FUTURE_SLACK_MS + 1).toISOString() }, now), /서명 시각/);
  assert.equal(futureIssue({ version: V, createdAt: new Date(now + FUTURE_SLACK_MS).toISOString() }, now), '');
});

test('①-b 형식 지문 — 받는 쪽 규칙(칸 · 상한 · 정규식 · enum)이 바뀌면 FORMAT_V 를 올릴지 사람이 정한다(점검 A2-04)', () => {
  // ⚠ 이 값이 바뀌어 실패하면: 규칙을 **넓혔으면**(새 enum 값 · 더 긴 글 · 더 큰 상한 · 느슨한 정규식) FORMAT_V 를 올리고 포탈 릴리스를 먼저 낸다
  //   (CI 는 main 규칙으로 만들고 법인 포탈은 설치된 판의 규칙으로 읽는다 — 넓힌 규칙의 꾸러미를 옛 포탈 전부가 통째로 거부한다).
  //   **좁히기만** 했으면 아래 값만 바꾼다. 어느 쪽이었는지 커밋 메시지에 적는다.
  // 이력: 1:d8f09d0600798435(점검 반영) → 1:5801c9460c9d007a(반증 2회차 — 출처 knownNames · headChars 131072 · knownNames 상한. 넓힌 변경이지만 이 형식을 읽는 포탈이
  //   아직 한 판도 나가지 않았다(v3.79 가 첫 판) — FORMAT_V 를 올리지 않았다)
  assert.equal(`${FORMAT_V}:${formatFingerprint()}`, '1:5801c9460c9d007a');
});

test('② 본체 — 왕복 · 같은 자료 = 같은 바이트 · 모르는 칸 버림 · 모르는 줄은 세고 버림', async () => {
  const doc = sampleDoc(V);
  const a = gzOf(doc); const b = gzOf(structuredClone(doc));
  assert.ok(a.equals(b), '같은 자료면 같은 바이트(서명 · 해시가 안정)');
  const p = await parseBody(a, { version: V });
  assert.equal(p.ok, true, p.reason);
  assert.deepEqual(p.stats, { kev: 2, eol: 3, rmm: 1, unknown: 0 });
  assert.equal(p.doc.kev.find((x) => x.cve === 'CVE-2026-1002').ransomware, 'known');
  // 모르는 칸 · 모르는 줄 종류
  const text = encodeBody(doc).replace('"cve":"CVE-2026-1001"', '"cve":"CVE-2026-1001","evil":"<script>"') + JSON.stringify({ t: 'advisory', id: 'X' }) + '\n' + JSON.stringify({ t: '__proto__', x: 1 }) + '\n';
  const q = await parseBody(gzipBody(text), { version: V });
  assert.equal(q.ok, true, q.reason);
  assert.equal(q.stats.unknown, 2);
  assert.equal('evil' in q.doc.kev.find((x) => x.cve === 'CVE-2026-1001'), false, '모르는 칸은 싣지 않는다');
  // 양보 함수를 주면 줄 사이에 부른다
  let n = 0;
  const r = await parseBody(a, { version: V, yielder: async () => { n++; } });
  assert.equal(r.ok, true);
  assert.ok(n >= 6, `줄마다 양보 기회(${n})`);
});

test('③ 본체 거부 — 틀린 칸 · http · 제어 문자 · 겹침 · 판 불일치 · 압축 폭탄 · 깨진 UTF-8 · 잘림 · gzip 아님', async () => {
  const bad = async (doc, code = 'format') => { const r = await parseBody(gzOf(doc), { version: V }); assert.equal(r.ok, false, JSON.stringify(doc).slice(0, 80)); assert.equal(r.code, code); return r; };
  await bad(sampleDoc(V, { kev: [kev(1, { added: '2026-13-01' })] }));
  await bad(sampleDoc(V, { kev: [kev(1, { refs: ['http://insecure.example/x'] })] }));
  await bad(sampleDoc(V, { kev: [kev(1, { name: 'a\u0007b' })] }));
  await bad(sampleDoc(V, { kev: [kev(1, { cve: 'CVE-2026-12' })] }));
  await bad(sampleDoc(V, { kev: [kev(1), kev(1)] }));
  await bad(sampleDoc(V, { kev: [kev(1, { refs: 'https://x.example' })] }));
  await bad(sampleDoc(V, { eol: [eol('rhel', '9', '2032-02-30')] }));
  await bad(sampleDoc(V, { rmm: [{ name: 'X', category: 'RMM', files: ['svc*.exe'] }] }));
  await bad(sampleDoc(V, { rmm: [{ name: 'X', category: 'RMM', files: ['c:\\x.exe'] }] }));
  await bad(sampleDoc(V, { sources: [src('cisa-kev', { count: -1 })] }));
  await bad(sampleDoc(V, { sources: [] }));
  // 판 불일치(파일 판 ≠ 머리 판)
  const other = await parseBody(gzOf(sampleDoc('1.20261204.8')), { version: V });
  assert.equal(other.ok, false); assert.match(other.reason, /판/);
  // 압축 폭탄 — 푼 크기 상한(읽는 중에)
  const bomb = zlib.gzipSync(Buffer.alloc(LIMITS.bodyBytes + 1024, 0x20));
  assert.ok(bomb.length < LIMITS.bodyGzBytes);
  assert.equal((await parseBody(bomb, { version: V })).code, 'too-big');
  // 압축본 상한
  assert.equal((await parseBody(Buffer.alloc(LIMITS.bodyGzBytes + 1), { version: V })).code, 'too-big');
  // 깨진 UTF-8 · 잘린 파일(줄바꿈으로 끝나지 않음) · gzip 아님
  assert.equal((await parseBody(zlib.gzipSync(Buffer.from([0x7b, 0xff, 0xfe, 0x0a])), { version: V })).code, 'body');
  const t = encodeBody(sampleDoc(V));
  assert.equal((await parseBody(gzipBody(t.slice(0, -1)), { version: V })).code, 'body');
  assert.equal((await parseBody(Buffer.from('plain'), { version: V })).code, 'body');
  // 긴 줄 · 상한 초과 항목 수
  const longLine = t + JSON.stringify({ t: 'kev', ...kev(9, { desc: 'x'.repeat(LIMITS.lineChars) }) }) + '\n';
  assert.equal((await parseBody(gzipBody(longLine), { version: V })).ok, false);
  // 머리 줄만 더 긴 상한(출처 사유 · 기준 칸 — 점검 A2-11) — 항목 줄 상한을 넘는 머리는 받고, 머리 상한을 넘으면 거부
  const longHead = (n) => `${JSON.stringify({ t: 'head', format: 'portal-secfeed-bundle', v: 1, version: V, builtAt: '2026-12-04T00:00:00.000Z', sources: Array.from({ length: n }, (_, i) => src(`s${i}`, { reason: 'r'.repeat(300) })), notices: [] })}\n`;
  assert.ok(longHead(39).length > LIMITS.lineChars);
  assert.equal((await parseBody(gzipBody(longHead(39)), { version: V })).ok, true, '출처 39개 · 사유 300자 머리도 받는다');
  assert.equal((await parseBody(gzipBody(longHead(LIMITS.sources + 1)), { version: V })).ok, false);
  // 관대한 읽기(만드는 쪽의 직전 판 읽기 전용 — 반증 P2): 틀린 줄 · 항목 · 겹침은 버리고 세며, 머리 틀 · 압축 · 줄 수는 그대로 엄격
  const headOnly = encodeBody(sampleDoc(V, { kev: [], eol: [], rmm: [] }));
  const mixed = headOnly + JSON.stringify({ t: 'kev', ...kev(1) }) + '\n' + JSON.stringify({ t: 'kev', ...kev(2, { desc: 'x'.repeat(2001) }) }) + '\n' + 'not-json\n' + JSON.stringify({ t: 'kev', ...kev(1) }) + '\n';
  assert.equal((await parseBody(gzipBody(mixed), { version: V })).ok, false, '받는 쪽은 엄격');
  const lz = await parseBody(gzipBody(mixed), { version: V, lenient: true });
  assert.equal(lz.ok, true); assert.equal(lz.doc.kev.length, 1); assert.equal(lz.stats.lenientDropped, 3);
  assert.equal((await parseBody(gzipBody('{"t":"x"}\n'), { version: V, lenient: true })).ok, false, '머리 틀은 관대하게 읽지 않는다');
  // 줄 수는 글로 바꾸기 전에 센다 — 줄바꿈만 가득한 본체를 split 하지 않는다(점검 A2-06)
  const nl = Buffer.alloc(LIMITS.lines + 5, 0x0a);
  const tn = Date.now(); const rn = await parseBody(zlib.gzipSync(nl), { version: V });
  assert.equal(rn.code, 'too-big'); assert.match(rn.reason, /줄 수/); assert.ok(Date.now() - tn < 2000);
  const many = sampleDoc(V, { rmm: Array.from({ length: LIMITS.rmm + 1 }, (_, i) => ({ name: `T${i}`, category: 'RMM', files: [] })) });
  assert.equal((await parseBody(gzOf(many), { version: V })).ok, false);
});

test('④ verifyBundle — 서명 · 해시 · 판 · 이름 · 다른 키 · 다른 제품 manifest 거부', async () => {
  const body = gzOf(sampleDoc(V));
  const man = signFor(V, body, K);
  const ok = await verifyBundle({ manifestText: man, body }, TRUST);
  assert.equal(ok.ok, true, ok.reason);
  assert.equal(ok.version, V); assert.equal(ok.keyId, K.keyId); assert.equal(ok.sha256, sha256Of(body));
  // 본체 한 바이트
  const t = Buffer.from(body); t[t.length - 5] ^= 1;
  assert.equal((await verifyBundle({ manifestText: man, body: t }, TRUST)).code, 'sha-mismatch');
  // 기대한 판과 다른 manifest(옛 판 manifest 재사용)
  assert.equal((await verifyBundle({ manifestText: man, body, expectVersion: '1.20261204.8' }, TRUST)).code, 'version-mismatch');
  // 신뢰 목록에 없는 키(포탈 릴리스 키 흉내)
  const R = mkKey();
  assert.equal((await verifyBundle({ manifestText: signFor(V, body, R), body }, TRUST)).ok, false);
  // 다른 제품: 포탈 판 번호 · Bareos 번들 판 번호(같은 키로 서명돼도)
  for (const ver of ['3.78.0', '24.20261101.3']) {
    const m = signFor(ver, body, K, { name: `secfeed-${ver}.json.gz` });
    const r = await verifyBundle({ manifestText: m, body }, TRUST);
    assert.equal(r.code, 'not-secfeed', ver);
  }
  // 용도(product) 분리 — 같은 키 · 같은 이름이어도 포탈 릴리스 용도로 서명한 manifest 는 꾸러미가 아니고(점검 A1-03),
  //   꾸러미 manifest 는 포탈 업그레이드 · Bareos 검증(기본 용도 'vmware-portal')을 지나지 못한다(키 목록이 섞여도)
  const asPortal = signFor(V, body, K, { product: 'vmware-portal' });
  const rp = await verifyBundle({ manifestText: asPortal, body }, TRUST);
  assert.equal(rp.ok, false); assert.match(rp.reason, /제품 이름/);
  const upgradeTrust = mergeTrust([parseKeysDoc(keysDoc(K.entry), 'repo')]);
  const asUpgrade = verifyEnvelopeText(man, upgradeTrust);
  assert.equal(asUpgrade.ok, false, '꾸러미 manifest 는 업그레이드 검증을 지나지 못한다'); assert.match(asUpgrade.reason, /제품 이름이 vmware-portal 가/);
  assert.equal(verifyEnvelopeText(man, upgradeTrust, { product: SECFEED_PRODUCT }).ok, true);
  assert.equal(ok.createdAt, AT, '서명 시각(서명 잡이 정한 값)을 돌려준다 — 오래됨 판정의 기준');
  // manifest 에 이 본체 이름이 없음(다른 파일만 서명)
  const m2 = signFor(V, body, K, { files: [{ name: 'bareos-bundle-24.20261101.3.tar.gz', kind: 'other', platform: 'any', size: body.length, sha256: sha256Of(body) }] });
  assert.equal((await verifyBundle({ manifestText: m2, body }, TRUST)).code, 'file-not-in-manifest');
  // kind 'bundle'(포탈 업그레이드 항목)로 서명된 이름은 받지 않는다
  const m3 = signFor(V, body, K, { files: [{ name: bodyName(V), kind: 'bundle', platform: 'any', size: body.length, sha256: sha256Of(body) }] });
  assert.equal((await verifyBundle({ manifestText: m3, body }, TRUST)).code, 'kind-mismatch');
  // 사전 대조(포인터 값) — 크기 · 해시가 서명과 다르면
  assert.equal(verifyManifestFor(man, TRUST, { size: body.length + 1, sha256: sha256Of(body) }).code, 'size-mismatch');
  // 포인터
  const ptr = buildPointer({ version: V, body: { size: body.length, sha256: sha256Of(body) }, builtAt: AT });
  assert.equal(pointerIssue(ptr), '');
  assert.ok(pointerIssue({ ...ptr, version: '3.78.0' }));
  assert.ok(pointerIssue({ ...ptr, body: { ...ptr.body, name: 'other.gz' } }));
  assert.ok(pointerIssue({ ...ptr, body: { ...ptr.body, size: LIMITS.bodyGzBytes + 1 } }));
});

test('⑤ 전용 신뢰 키 — 릴리스 키와 겹치면 fatal · 릴리스 쪽 회수가 이김 · 저장소 목록끼리 겹침 없음', () => {
  const t = buildSecfeedTrust(keysDoc(K.entry), keysDoc(K.entry));
  assert.equal(t.fatal, true); assert.deepEqual(t.overlap, [K.keyId]); assert.equal(t.activeCount, 0); assert.equal(t.byId.size, 0);
  // 릴리스 목록의 회수 항목에만 있어도 겹침
  const relRevoked = { ...keysDoc(), revoked: [K.keyId] };
  const t2 = buildSecfeedTrust(keysDoc(K.entry), relRevoked);
  assert.equal(t2.fatal, true, '회수 목록에 있는 키도 겹침(용도 분리)');
  // 릴리스 목록이 깨져 있으면 겹침을 확인하지 못해 받지 않는다
  assert.equal(buildSecfeedTrust(keysDoc(K.entry), { format: 'x', keys: 'no' }).fatal, true);
  // 정상
  const t3 = buildSecfeedTrust(keysDoc(K.entry), keysDoc(mkKey().entry));
  assert.equal(t3.fatal, false); assert.equal(t3.activeCount, 1);
  // 저장소 파일: 꾸러미 목록의 어떤 키도 릴리스 목록에 없다
  const own = JSON.parse(fs.readFileSync(SECFEED_KEYS_FILE, 'utf8')); const rel = JSON.parse(fs.readFileSync(RELEASE_KEYS_FILE, 'utf8'));
  const relIds = new Set([...rel.keys.map((k) => k.keyId), ...(rel.revoked || [])]);
  for (const k of own.keys) assert.equal(relIds.has(k.keyId), false, `저장소의 꾸러미 키 ${k.keyId} 가 릴리스 키와 같다`);
  assert.equal(buildSecfeedTrust(own, rel).fatal, false);
});
