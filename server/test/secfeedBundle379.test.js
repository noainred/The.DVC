/**
 * test/secfeedBundle379.test.js — v3.79 보안 자료 꾸러미: 형식 · 검증 코어 · 전용 신뢰 키 · 만드는 쪽(해석기 · 빌드 · 서명) · 워크플로 정적 검사.
 *
 *  ① 판 이름 — 형식 판 · 달력 날짜 · 다른 제품 판 거부 · 숫자 비교
 *  ② 본체 — 왕복 · 같은 자료 = 같은 바이트 · 모르는 칸 버림 · 모르는 줄 종류는 세고 버림
 *  ③ 본체 거부 — 틀린 칸 · http 링크 · 제어 문자 · 겹침 · 판 불일치 · 압축 폭탄 · 깨진 UTF-8 · 잘린 파일 · gzip 아님
 *  ④ verifyBundle — 서명 · 해시 · 판 · 이름 · 다른 키 · 다른 제품 manifest(포탈 · Bareos) 거부
 *  ⑤ 전용 신뢰 키 — 포탈 릴리스 키와 겹치면 fatal · 릴리스 쪽 회수가 이김 · 저장소 목록끼리 겹침 없음
 *  ⑥ 해석기 — KEV(링크 · 대소문자 · 날짜 · 겹침) · endoflife YAML(따옴표 · 주석 · 참거짓 · 앵커 · 라벨 틀) · LOLRMM(거부 목록 · 와일드카드 · 경로) · 급감 · 급증
 *  ⑦ 빌드 — 물려받기(검증된 직전 판 · 14일) · 전부 실패면 내지 않음 · 고지 파일
 *  ⑧ 직전 판 — 서명이 틀리면 물려받지 않음
 *  ⑨ 서명 스크립트 — 전용 키만 · 릴리스 키와 같으면 거부 · 받는 쪽 검사를 못 지나면 서명 안 함
 *  ⑩ 워크플로 — 받기 잡에 비밀 · 쓰기 권한 없음 · 서명 잡은 새 체크아웃 · 동시 실행 그룹 하나 · 포인터는 마지막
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
  bodyName, sha256Of, LIMITS, FORMAT_V,
} from '../src/secfeed/bundleDoc.js';
import { buildSecfeedTrust, SECFEED_KEYS_FILE, RELEASE_KEYS_FILE } from '../src/secfeed/trust.js';
import { mkKey, keysDoc, signFor, sampleDoc, gzOf, kev, eol, src, AT, kevJson, eolMd, rmmJson, releaseFiles, fakeFetcher, kevJsonN, rmmJsonN } from './_secfeedFixtures.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const SOURCES = await import(path.join(ROOT, 'packaging/secfeed-bundle/sources.mjs'));
const BUILD = await import(path.join(ROOT, 'packaging/secfeed-bundle/build.mjs'));
const SIGN = await import(path.join(ROOT, 'scripts/secfeed-bundle-sign.mjs'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'secfeed379-'));
after(() => { fs.rmSync(TMP, { recursive: true, force: true }); });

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

test('⑥ 해석기 — KEV · endoflife YAML · LOLRMM · 급감 · 급증', () => {
  const k = SOURCES.parseKev(kevJson());
  assert.deepEqual(k.items.map((x) => x.cve), ['CVE-2026-0001', 'CVE-2026-0002']);
  assert.equal(k.dropped, 3, '겹침 · 번호 형식 · 없는 날짜');
  const a = k.items[0];
  assert.equal(a.name, 'Acme Widget RCE', '공백 묶음 · 탭은 한 칸'); assert.equal(a.desc, 'line1 line2');
  assert.equal(a.ransomware, 'known');
  assert.deepEqual(a.refs, ['https://vendor.example/adv', 'https://www.cisa.gov/bod', 'https://nvd.nist.gov/vuln/detail/CVE-2026-0001'], '이름표 붙은 조각에서도 주소만 · http 는 버림');
  assert.equal(k.notes.httpRefsDropped, 1);
  assert.equal(k.items[1].due, null, '날짜가 아닌 기한은 비움'); assert.equal(k.items[1].desc, null);
  assert.equal(k.upstream, '2026.11.30');
  assert.throws(() => SOURCES.parseKev('{"x":1}'));

  const e = SOURCES.parseEolMd(eolMd({ extra: `  - releaseCycle: "11"\n    eol: ${'9'.repeat(2000)}` }), 'rhel');
  assert.deepEqual(e.items.map((x) => x.cycle), ['10', '9', '6', '11'], '겹친 판 · 틀린 판 이름은 버림');
  assert.equal(e.dropped, 2);
  assert.equal(e.items[3].eol, null, '긴 줄(값)은 읽지 않는다 — 날짜 없음');
  assert.deepEqual(e.items[0], { product: 'rhel', cycle: '10', label: 'RHEL 10', released: '2025-05-20', activeEnd: '2030-05-31', eol: '2035-05-31', latest: '10.3', ref: 'https://access.redhat.com/x' });
  assert.equal(e.items[1].label, null, 'HTML 이 든 라벨은 버림');
  assert.equal(e.items[2].eol, true); assert.equal(e.items[2].activeEnd, false); assert.equal(e.items[2].latest, null, '앵커 값은 읽지 않음');
  assert.throws(() => SOURCES.parseEolMd('no front matter', 'x'));
  assert.equal(SOURCES.yamlScalar('"a\\"b"'), null, '이스케이프 든 따옴표 글은 버림');
  assert.equal(SOURCES.yamlScalar('2030-01-01 # c'), '2030-01-01');
  assert.equal(SOURCES.yamlScalar(`"${'x'.repeat(700)}"`), null, '긴 값은 읽지 않음');

  const deny = SOURCES.parseDenyList(fs.readFileSync(path.join(ROOT, 'packaging/secfeed-bundle/deny-names.txt'), 'utf8'));
  for (const n of ['svchost.exe', 'explorer.exe', 'powershell.exe', 'agent.exe', 'sshd']) assert.ok(deny.has(n), n);
  const r = SOURCES.parseRmm(rmmJson(), deny);
  assert.deepEqual(r.items.map((x) => x.name), ['AnyDesk', 'GoTo Opener', 'Evil RAT', 'Agent Tool']);
  assert.equal(r.dropped, 2, '분류가 틀린 것 · 이름 겹침(대소문자 무시)');
  assert.deepEqual(r.items[0].files, ['anydesk.exe'], 'svchost.exe 는 거부 목록');
  assert.deepEqual(r.items[2].files, [], '와일드카드 · 경로는 버림');
  assert.equal(r.items[2].category, 'RAT');
  assert.deepEqual(r.notes.deniedNames, ['svchost.exe']); assert.equal(r.notes.badNames, 2);

  const kevSrc = SOURCES.SOURCES.find((s) => s.id === 'cisa-kev');
  assert.equal(SOURCES.sanityIssue(kevSrc, 1800, 1810), '');
  assert.match(SOURCES.sanityIssue(kevSrc, 800, 1810), /절반/);
  assert.match(SOURCES.sanityIssue(kevSrc, 6000, 1810), /3배/);
  assert.match(SOURCES.sanityIssue(kevSrc, 10, null), /최소/);
  assert.equal(SOURCES.sanityIssue(kevSrc, 600, null), '');
  // 받는 주소는 GitHub(raw)만 · 우리 값을 싣는 질의 인자 없음
  for (const s of SOURCES.SOURCES) { const u = new URL(s.url); assert.equal(u.hostname, 'raw.githubusercontent.com', s.id); assert.equal(u.search, '', s.id); }
});

/** 빌드용 받기 흉내 — 출처 주소 → 글. */
function sourceGetter(over = {}) {
  const map = new Map();
  for (const s of SOURCES.SOURCES) {
    if (s.kind === 'kev') map.set(s.url, kevJsonN(600));
    if (s.kind === 'eol') map.set(s.url, eolMd({ product: s.product }));
    if (s.kind === 'rmm') map.set(s.url, rmmJsonN(60));
  }
  for (const l of SOURCES.LICENSE_FILES) map.set(l.url, `LICENSE of ${l.source}`);
  for (const [k, v] of Object.entries(over)) { if (v === null) map.delete(k); else map.set(k, v); }
  return async (url) => (map.has(url) ? { status: 200, buf: Buffer.from(map.get(url)) } : { status: 404, buf: null });
}
const URL_OF = (id) => SOURCES.SOURCES.find((s) => s.id === id).url;

test('⑦ 빌드 — 전부 받음 · 실패 출처 물려받기(14일) · 전부 실패면 내지 않음 · 고지 파일', async () => {
  const now = new Date('2026-12-04T21:20:00Z');
  const r = await BUILD.buildBundle({ run: 9, now, get: sourceGetter(), deny: new Set(['svchost.exe']) });
  assert.equal(r.version, '1.20261204.9');
  const p = await parseBody(r.gz, { version: r.version });
  assert.equal(p.ok, true, p.reason);
  assert.equal(p.doc.sources.length, SOURCES.SOURCES.length);
  assert.ok(p.doc.sources.every((s) => s.ok && s.fetchedAt === now.toISOString()));
  assert.match(r.notice, /LICENSE of lolrmm/); assert.match(r.notice, /CC0/);
  // 직전 판(검증됐다고 치고 doc 를 넘긴다) — KEV 실패 → 직전 값을 stale 로
  const prev = { doc: p.doc, version: r.version, note: '시험' };
  const later = new Date('2026-12-10T21:20:00Z');
  const r2 = await BUILD.buildBundle({ run: 10, now: later, get: sourceGetter({ [URL_OF('cisa-kev')]: null }), prev });
  const p2 = await parseBody(r2.gz, { version: r2.version });
  const k2 = p2.doc.sources.find((s) => s.id === 'cisa-kev');
  assert.equal(k2.ok, false); assert.equal(k2.stale, true); assert.equal(k2.lastOkAt, now.toISOString()); assert.equal(k2.count, 600);
  assert.equal(p2.doc.kev.length, 600, '직전 값을 물려 실었다');
  // 급감(600 → 2 — 절반 아래) → 그 출처를 실패로 보고 직전 값을 물려받는다
  const r2b = await BUILD.buildBundle({ run: 10, now: later, get: sourceGetter({ [URL_OF('cisa-kev')]: kevJson() }), prev });
  const k2b = (await parseBody(r2b.gz, { version: r2b.version })).doc.sources.find((s) => s.id === 'cisa-kev');
  assert.equal(k2b.ok, false); assert.match(k2b.reason, /절반/); assert.equal(k2b.stale, true);
  // 급증(60 → 600 — 3배 넘음) — LOLRMM 을 막는다(§9 S-09)
  const r2c = await BUILD.buildBundle({ run: 10, now: later, get: sourceGetter({ [URL_OF('lolrmm')]: rmmJsonN(600) }), prev });
  const l2c = (await parseBody(r2c.gz, { version: r2c.version })).doc.sources.find((s) => s.id === 'lolrmm');
  assert.equal(l2c.ok, false); assert.match(l2c.reason, /3배/); assert.equal(l2c.count, 60);
  // 직전 판이 없을 때는 바닥 수 — KEV 2건은 형식이 바뀐 것으로 본다
  const r2d = await BUILD.buildBundle({ run: 10, now: later, get: sourceGetter({ [URL_OF('cisa-kev')]: kevJson() }) });
  const k2d = (await parseBody(r2d.gz, { version: r2d.version })).doc.sources.find((s) => s.id === 'cisa-kev');
  assert.equal(k2d.ok, false); assert.match(k2d.reason, /최소/); assert.equal(k2d.count, 0);
  // 14일이 지나면 물려받지 않는다(날짜 기준 — 판 수가 아니다)
  const r3 = await BUILD.buildBundle({ run: 11, now: new Date('2026-12-19T21:20:01Z'), get: sourceGetter({ [URL_OF('cisa-kev')]: null }), prev });
  const p3 = await parseBody(r3.gz, { version: r3.version });
  const k3 = p3.doc.sources.find((s) => s.id === 'cisa-kev');
  assert.equal(k3.stale, false); assert.equal(k3.count, 0); assert.equal(p3.doc.kev.length, 0);
  assert.match(k3.reason, /404|없음/);
  // 전부 실패면 내지 않는다
  const allNull = Object.fromEntries(SOURCES.SOURCES.map((s) => [s.url, null]));
  await assert.rejects(() => BUILD.buildBundle({ run: 12, now, get: sourceGetter(allNull) }), (e) => e.code === 'all-failed');
  // 받는 쪽 규칙을 못 지나는 항목은 세고 버린다(꾸러미 전체가 막히지 않게)
  const weird = JSON.stringify({ catalogVersion: 'x', vulnerabilities: [JSON.parse(kevJson()).vulnerabilities[0], { cveID: 'CVE-2026-0009', vendorProject: 'A', product: 'B', vulnerabilityName: 'C', dateAdded: '2026-11-30', notes: `https://${'a'.repeat(600)}.example` }] });
  const r4 = await BUILD.buildBundle({ run: 13, now, get: sourceGetter({ [URL_OF('cisa-kev')]: weird }) });
  assert.ok(r4.report.sources.find((s) => s.id === 'cisa-kev'), '빌드는 계속된다');
});

test('⑧ 직전 판 — 서명 · 해시가 맞을 때만 물려받는다', async () => {
  const base = 'https://dl.example.com/secfeed-bundle';
  const rel = releaseFiles(V, K);
  const ff = fakeFetcher(base); ff.publish(rel);
  const get = async (url, max) => { const r = await ff.fn(url); if (!r.ok) return { status: 404, buf: null }; const chunks = []; for await (const c of r.body) chunks.push(c); const b = Buffer.concat(chunks); if (b.length > max) throw new Error('big'); return { status: 200, buf: b }; };
  const okPrev = await BUILD.loadPrev({ base, trust: TRUST, get });
  assert.equal(okPrev.version, V); assert.ok(okPrev.doc);
  // 본체를 바꿔치기 → 물려받지 않는다
  const t = Buffer.from(rel.body); t[20] ^= 1; ff.files.set(bodyName(V), t);
  const bad = await BUILD.loadPrev({ base, trust: TRUST, get });
  assert.equal(bad.doc, null); assert.match(bad.note, /검증 실패|받지 못했습니다/);
  // 신뢰 키가 없으면 받으러 가지도 않는다
  const n0 = ff.calls.length;
  const none = await BUILD.loadPrev({ base, trust: buildSecfeedTrust(keysDoc(), keysDoc()), get });
  assert.equal(none.doc, null); assert.equal(ff.calls.length, n0);
});

test('⑨ 서명 스크립트 — 전용 키만 · 릴리스 키와 같으면 거부 · 받는 쪽 검사를 못 지나면 서명 안 함', async () => {
  const dir = (n) => { const d = path.join(TMP, n); fs.mkdirSync(d, { recursive: true }); return d; };
  const kf = path.join(TMP, 'sf-keys.json'); fs.writeFileSync(kf, JSON.stringify(keysDoc(K.entry)));
  const rf = path.join(TMP, 'rel-keys.json'); fs.writeFileSync(rf, JSON.stringify(keysDoc(mkKey().entry)));
  const d1 = dir('ok'); fs.writeFileSync(path.join(d1, bodyName(V)), gzOf(sampleDoc(V)));
  const r = await SIGN.signSecfeed({ dist: d1, env: { SECFEED_SIGNING_KEY: K.pem }, keysFile: kf, releaseKeysFile: rf });
  assert.equal(r.version, V); assert.equal(r.keyId, K.keyId);
  const man = fs.readFileSync(path.join(d1, `secfeed-${V}.manifest.json`), 'utf8');
  assert.equal((await verifyBundle({ manifestText: man, body: fs.readFileSync(path.join(d1, bodyName(V))) }, TRUST)).ok, true);
  assert.equal(pointerIssue(JSON.parse(fs.readFileSync(path.join(d1, 'secfeed-v1.json'), 'utf8'))), '');
  assert.equal(man.includes('PRIVATE'), false);
  // 비밀이 없음
  await assert.rejects(() => SIGN.signSecfeed({ dist: d1, env: {}, keysFile: kf, releaseKeysFile: rf }), /SECFEED_SIGNING_KEY/);
  // 릴리스 키와 같은 키
  const rf2 = path.join(TMP, 'rel-keys2.json'); fs.writeFileSync(rf2, JSON.stringify(keysDoc(K.entry)));
  await assert.rejects(() => SIGN.signSecfeed({ dist: d1, env: { SECFEED_SIGNING_KEY: K.pem }, keysFile: kf, releaseKeysFile: rf2 }), /같습니다/);
  // 신뢰 목록에 없는 키
  await assert.rejects(() => SIGN.signSecfeed({ dist: d1, env: { SECFEED_SIGNING_KEY: mkKey().pem }, keysFile: kf, releaseKeysFile: rf }), /목록에 없습니다/);
  // 받는 쪽 검사를 못 지나는 본체는 서명하지 않는다(manifest 를 쓰지 않는다)
  const d2 = dir('bad'); fs.writeFileSync(path.join(d2, bodyName(V)), gzipBody(encodeBody(sampleDoc(V)).replace('"2026-11-30"', '"2026-11-31"')));
  await assert.rejects(() => SIGN.signSecfeed({ dist: d2, env: { SECFEED_SIGNING_KEY: K.pem }, keysFile: kf, releaseKeysFile: rf }), /받는 쪽 검사/);
  assert.equal(fs.existsSync(path.join(d2, `secfeed-${V}.manifest.json`)), false);
  // 본체가 둘이면 거부
  const d3 = dir('two'); fs.writeFileSync(path.join(d3, bodyName(V)), gzOf(sampleDoc(V))); fs.writeFileSync(path.join(d3, bodyName('1.20261204.8')), gzOf(sampleDoc('1.20261204.8')));
  await assert.rejects(() => SIGN.signSecfeed({ dist: d3, env: { SECFEED_SIGNING_KEY: K.pem }, keysFile: kf, releaseKeysFile: rf }), /정확히 하나/);
});

test('⑩ 워크플로 — 받기 잡에 비밀 · 쓰기 권한 없음 · 서명 잡 분리 · 동시 실행 그룹 하나 · 포인터는 마지막', () => {
  const y = fs.readFileSync(path.join(ROOT, '.github/workflows/secfeed-bundle.yml'), 'utf8');
  const code = y.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  const jobAt = (name) => code.indexOf(`\n  ${name}:\n`);
  const build = code.slice(jobAt('build'), jobAt('publish'));
  const publish = code.slice(jobAt('publish'));
  assert.ok(jobAt('build') > 0 && jobAt('publish') > jobAt('build'));
  assert.match(code, /\npermissions: \{\}\n/, '전역 권한 없음');
  assert.match(build, /permissions:\n\s+contents: read/);
  assert.equal(/secrets\./.test(build), false, '받기 잡에는 비밀이 없다');
  assert.equal(/contents: write/.test(build), false);
  assert.match(publish, /permissions:\n\s+contents: write/);
  assert.match(publish, /if: github\.event_name != 'pull_request' && github\.ref == 'refs\/heads\/main'/);
  assert.match(publish, /concurrency:\n\s+group: secfeed-bundle-publish\n/, '이벤트 이름으로 나누지 않는다(§9 S-10)');
  assert.match(publish, /actions\/checkout@v4/, '서명 잡은 새로 체크아웃');
  assert.equal((code.match(/SECFEED_SIGNING_KEY/g) || []).length, 2, '비밀은 서명 단계 env 한 곳(이름 · 값)');
  const signStep = publish.slice(publish.indexOf('- name: Sign'), publish.indexOf('- name: Publish'));
  assert.match(signStep, /SECFEED_SIGNING_KEY: \$\{\{ secrets\.SECFEED_SIGNING_KEY \}\}/);
  assert.equal(/RELEASE_SIGNING_KEY/.test(code), false, '포탈 릴리스 키를 쓰지 않는다');
  assert.equal(/npm (ci|install)|yarn|pnpm/.test(code), false, '의존성 설치 없음');
  const pub = publish.slice(publish.indexOf('- name: Publish'));
  assert.ok(pub.indexOf('gh release upload "$BUNDLE_TAG" "$ptr"') > pub.indexOf('for f in'), '포인터는 본체 · manifest 뒤에');
  assert.match(pub, /higher=\$\(node -e/); assert.match(pub, /if \[ "\$higher" != "yes" \]; then .*exit 1; fi/);
  assert.match(code, /schedule:\n\s+- cron:/);
});
