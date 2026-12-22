/**
 * test/secfeedProducer379.test.js — v3.79 보안 자료 꾸러미 **만드는 쪽**(해석기 · 빌드 · 직전 판 · 서명 스크립트 · 워크플로 정적 검사).
 *   (secfeedBundle379.test.js 에서 나눴다 — 점검 반영 때 받는 쪽 코어와 만드는 쪽을 따로 고치려고.)
 *
 *  ⑥ 해석기 — KEV(링크 · 대소문자 · 날짜 · 겹침) · endoflife YAML(따옴표 · 주석 · 참거짓 · 앵커 · 라벨 틀) · LOLRMM(거부 목록 · 와일드카드 · 경로) · 급감 · 급증
 *  ⑦ 빌드 — 물려받기(검증된 직전 판 · 14일) · 전부 실패면 내지 않음 · 고지 파일
 *  ⑧ 직전 판 — 서명이 틀리면 물려받지 않음
 *  ⑨ 서명 스크립트 — 전용 키만 · 릴리스 키와 같으면 거부 · 받는 쪽 검사를 못 지나면 서명 안 함
 *  ⑩ 워크플로 — 받기 잡에 비밀 · 쓰기 권한 없음 · 서명 잡은 새 체크아웃 · 동시 실행 그룹 하나 · 포인터는 마지막 · Environment · 입력은 env 로만
 *  ⑩-b 게시 단계 실제 실행(가짜 gh) — 포인터가 있는데 못 받으면 멈춤 · 낮은 판 거부 · 포인터 업로드 재시도 · 첫 게시
 * 점검 반영(v3.79 A1 · A2):
 *  ⑪ 서명 대조(A1-01 · A2-07) — 판 = 이 실행 번호 · 오늘/어제 · 만든 시각 창 · 출처 시각 ≤ 만든 시각 · 거부 이름 · 파일 이름 판 = 머리 판
 *  ⑫ 미래 시각(A1-01) — 미래 lastOkAt 은 물려받지 않음 · 미래 baseAt 은 버림(기준 수는 유지)
 *  ⑬ 직전 판 상태(A1-04) — 404 만 '없음' · 그 밖은 '못 읽음' → 멈춤(allow_no_prev 만 진행) · 입력 검사
 *  ⑭ 한 출처의 이상이 꾸러미를 막지 않는다(A2-01) — 줄바꿈 든 해석 오류 · BOM · HTML · 줄 상한 넘는 항목 · 큰 dropped · 묶음 합계
 *  ⑮ 새 실행 파일 이름 보류(A2-02) — 허용 목록 · accept · 첫 게시 · 거부 목록 추가분
 *  ⑯ 기준(A2-03 · A2-05) — 14일이 지나도 풀리지 않는 급증 판정 · 핵심 칸 결측 · accept 로만 받아들임
 *  ⑰ 해석기 세부(A2-08 · A2-09 · A2-10) — 링크 끝 문장부호 · 여러 링크 · 버린 조각 수 · CRLF · 들여쓰기 0/4칸 · '' · 탭 · lts
 *  ⑱ 키 용도 분리(A1-03) — --add-to 대상 · 릴리스 서명 사전 점검의 대칭
 * 반증 1회차(만드는 쪽 P1 ~ P4):
 *  ⑩-c 자산 조회 단계 실제 실행(가짜 gh api) — 목록 · 릴리스 없음(404) · 조회 오류
 *  ⑲ 관대한 직전 판 읽기(P2) — 옛 규칙 판(KEV desc 2001자)도 ok · 그 항목만 빠짐 · 버린 수 보고
 *  ⑳ 서명 잡의 직전 판 대조(P3) — 새 이름 · 수량 · 기준 세탁 · 물려받기로 꾸민 항목 · 핵심 칸 수 · 못 읽으면 서명 안 함
 *  ㉑ 작은 기준 · 날짜만 세기(P4)
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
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
const RKG = await import(path.join(ROOT, 'scripts/release-keygen.mjs'));
const RSIGN = await import(path.join(ROOT, 'scripts/release-sign.mjs'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'secfeedprod379-'));
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const V = '1.20261204.7';
const K = mkKey();
const TRUST = buildSecfeedTrust(keysDoc(K.entry), keysDoc());
/** 서명 단계의 '첫 게시' 맥락 — 포인터 404 + 릴리스 없음(반증 P3 뒤로 서명은 직전 판과 대조한다). */
const PREV_BASE = 'https://dl.example.com/secfeed-bundle';
const FIRST = { prevBase: PREV_BASE, get: async () => ({ status: 404, buf: null }), assets: { state: 'no-release', names: [] } };
/** 서명이 받아들이는 자체 일관된 문서(실제 빌드로 만든다 — 출처 전부 · 수 · 핵심 칸 · 기준 · 아는 이름이 맞는 판 · 반증 2회차 Q2). */
async function goodDoc({ run = 7, at = '2026-12-04T00:00:00.000Z' } = {}) {
  const r = await BUILD.buildBundle({ run, now: new Date(at), get: sourceGetter() });
  return (await parseBody(r.gz, { version: r.version })).doc;
}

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
  assert.deepEqual(e.items[0], { product: 'rhel', cycle: '10', label: 'RHEL 10', released: '2025-05-20', activeEnd: '2030-05-31', eol: '2035-05-31', lts: null, latest: '10.3', ref: 'https://access.redhat.com/x' });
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
  const d1 = dir('ok'); fs.writeFileSync(path.join(d1, bodyName(V)), gzOf(await goodDoc()));
  // 서명 실행 = 같은 실행 번호(7) · 만든 시각(AT) 30분 뒤
  const NOW = new Date('2026-12-04T00:30:00Z');
  const ENV = { SECFEED_SIGNING_KEY: K.pem, GITHUB_RUN_NUMBER: '7' };
  const r = await SIGN.signSecfeed({ dist: d1, env: ENV, keysFile: kf, releaseKeysFile: rf, now: NOW, ...FIRST });
  assert.equal(r.version, V); assert.equal(r.keyId, K.keyId);
  const man = fs.readFileSync(path.join(d1, `secfeed-${V}.manifest.json`), 'utf8');
  assert.equal((await verifyBundle({ manifestText: man, body: fs.readFileSync(path.join(d1, bodyName(V))) }, TRUST)).ok, true);
  assert.equal(pointerIssue(JSON.parse(fs.readFileSync(path.join(d1, 'secfeed-v1.json'), 'utf8'))), '');
  assert.equal(man.includes('PRIVATE'), false);
  // 비밀이 없음
  await assert.rejects(() => SIGN.signSecfeed({ dist: d1, env: {}, keysFile: kf, releaseKeysFile: rf, now: NOW, ...FIRST }), /SECFEED_SIGNING_KEY/);
  // 릴리스 키와 같은 키
  const rf2 = path.join(TMP, 'rel-keys2.json'); fs.writeFileSync(rf2, JSON.stringify(keysDoc(K.entry)));
  await assert.rejects(() => SIGN.signSecfeed({ dist: d1, env: ENV, keysFile: kf, releaseKeysFile: rf2, now: NOW, ...FIRST }), /같습니다/);
  // 신뢰 목록에 없는 키
  await assert.rejects(() => SIGN.signSecfeed({ dist: d1, env: { ...ENV, SECFEED_SIGNING_KEY: mkKey().pem }, keysFile: kf, releaseKeysFile: rf, now: NOW, ...FIRST }), /목록에 없습니다/);
  // 받는 쪽 검사를 못 지나는 본체는 서명하지 않는다(manifest 를 쓰지 않는다)
  const d2 = dir('bad'); fs.writeFileSync(path.join(d2, bodyName(V)), gzipBody(encodeBody(sampleDoc(V)).replace('"2026-11-30"', '"2026-11-31"')));
  await assert.rejects(() => SIGN.signSecfeed({ dist: d2, env: ENV, keysFile: kf, releaseKeysFile: rf, now: NOW, ...FIRST }), /받는 쪽 검사/);
  assert.equal(fs.existsSync(path.join(d2, `secfeed-${V}.manifest.json`)), false);
  // 본체가 둘이면 거부
  const d3 = dir('two'); fs.writeFileSync(path.join(d3, bodyName(V)), gzOf(sampleDoc(V))); fs.writeFileSync(path.join(d3, bodyName('1.20261204.8')), gzOf(sampleDoc('1.20261204.8')));
  await assert.rejects(() => SIGN.signSecfeed({ dist: d3, env: ENV, keysFile: kf, releaseKeysFile: rf, now: NOW, ...FIRST }), /정확히 하나/);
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
  // A1-02 — 서명 비밀은 Environment(배포 브랜치 규칙을 GitHub 가 집행)
  assert.match(publish, /\n    environment: secfeed-publish\n/);
  assert.equal(/environment:/.test(build), false, '받기 잡은 Environment 를 쓰지 않는다');
  // 수동 입력은 env 로만 — run 안에 `${{ inputs.` 가 없다(스크립트 주입 방지)
  for (const line of code.split('\n')) if (line.includes('${{ inputs.')) assert.match(line, /^\s+SECFEED_(ALLOW_NO_PREV|ACCEPT_SOURCES): \$\{\{ inputs\.(allow_no_prev|accept_sources) \}\}$/, line);
  assert.match(code, /workflow_dispatch:\n\s+inputs:\n\s+allow_no_prev:/);
  // A1-04 — 포인터 자산이 있는지 먼저 보고, 있는데 못 받으면 멈춤 · 포인터 업로드도 재시도
  assert.match(pub, /--json assets -q '\.assets\[\]\.name' > cur-assets\.txt/);
  assert.equal(/download[^\n]*2>\/dev\/null; then/.test(pub), false, '받기 실패를 없음으로 읽지 않는다');
  assert.match(pub, /for i in 1 2 3 4; do if gh release upload "\$BUNDLE_TAG" "\$ptr" --clobber/);
  // 반증 P1 — 두 잡 모두 릴리스 자산 목록을 먼저 읽고(같은 스크립트), 받기 · 서명 단계에 넘긴다
  assert.equal(stepRun('build', 'List release assets'), stepRun('publish', 'List release assets'), '두 잡의 자산 조회 단계가 같다');
  assert.match(stepRun('build', 'List release assets'), /gh api "repos\/\$GITHUB_REPOSITORY\/releases\/tags\/\$BUNDLE_TAG"/);
  for (const [job, step] of [['build', 'Build bundle'], ['publish', 'Sign']]) {
    const env = stepBlock(job, step);
    assert.match(env, /SECFEED_RELEASE_ASSETS_STATE: \$\{\{ steps\.assets\.outputs\.state \}\}/, `${job}/${step}`);
    assert.match(env, /SECFEED_ALLOW_NO_PREV: \$\{\{ inputs\.allow_no_prev \}\}/, `${job}/${step}`);
  }
  // 반증 P3 — 서명 단계는 직전 판 주소를 받아 스스로 대조한다
  assert.match(stepRun('publish', 'Sign'), /--prev-base "https:\/\/github\.com\/\$GITHUB_REPOSITORY\/releases\/download\/\$\{BUNDLE_TAG\}"/);
  assert.match(stepBlock('publish', 'Sign'), /SECFEED_ACCEPT_SOURCES: \$\{\{ inputs\.accept_sources \}\}/);
});

/** 워크플로의 잡 · 단계(이름 앞부분) 블록 글 · run 글. */
function wfLines() { return fs.readFileSync(path.join(ROOT, '.github/workflows/secfeed-bundle.yml'), 'utf8').split('\n'); }
function stepBlock(job, namePrefix) {
  const L = wfLines();
  const j = L.findIndex((l) => l === `  ${job}:`);
  const i = L.findIndex((l, k) => k > j && l.startsWith(`      - name: ${namePrefix}`));
  const out = [];
  for (let k = i; k < L.length; k++) { if (k > i && (L[k].startsWith('      - name:') || /^ {2}[a-z]/.test(L[k]))) break; out.push(L[k]); }
  return out.join('\n');
}
function stepRun(job, namePrefix) {
  const b = stepBlock(job, namePrefix).split('\n');
  const r = b.findIndex((l) => /^ {8}run: \|$/.test(l));
  if (r < 0) return (b.find((l) => /^ {8}run: /.test(l)) || '').replace(/^ {8}run: /, '');
  return b.slice(r + 1).map((l) => l.slice(10)).join('\n').trimEnd();
}

/** 워크플로의 게시 단계 run 글을 꺼낸다(들여쓰기 10칸). */
function publishRunScript() {
  const lines = fs.readFileSync(path.join(ROOT, '.github/workflows/secfeed-bundle.yml'), 'utf8').split('\n');
  const i = lines.findIndex((l) => l.startsWith("      - name: Publish to release"));
  const j = lines.findIndex((l, k) => k > i && l === '        run: |');
  const out = [];
  for (let k = j + 1; k < lines.length; k++) { if (lines[k] && !lines[k].startsWith('          ')) break; out.push(lines[k].slice(10)); }
  return out.join('\n');
}

test('⑩-b 게시 단계 실제 실행(가짜 gh) — 포인터가 있는데 못 받으면 멈춤 · 낮은 판 거부 · 포인터 업로드 재시도 · 첫 게시', { skip: process.platform === 'win32' }, () => {
  const script = publishRunScript();
  assert.ok(script.includes('gh release upload'), script.slice(0, 200));
  const bin = path.join(TMP, 'fakebin'); fs.mkdirSync(bin, { recursive: true });
  // 가짜 gh — 동작은 env 로(FAKE_ASSETS · FAKE_PTR · FAKE_DL · FAKE_UP_FAIL_N), 부른 것은 로그로
  fs.writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env bash
echo "gh $*" >> "$FAKE_LOG"
if [ "$1 $2" = "release view" ]; then
  if [ "$4" = "--json" ]; then printf '%b' "$FAKE_ASSETS"; fi
  exit 0
fi
if [ "$1 $2" = "release download" ]; then
  [ "$FAKE_DL" = fail ] && exit 1
  printf '%s' "$FAKE_PTR" > "$7"; exit 0
fi
if [ "$1 $2" = "release upload" ]; then
  case "$4" in *secfeed-v1.json)
    n=$(cat "$FAKE_CNT" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$FAKE_CNT"
    if [ "$n" -le "\${FAKE_UP_FAIL_N:-0}" ]; then exit 1; fi;;
  esac
  echo "UP $(basename "$4")" >> "$FAKE_LOG"; exit 0
fi
exit 0
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'sleep'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
  const run = (name, env) => {
    const cwd = path.join(TMP, `pub-${name}`); fs.mkdirSync(path.join(cwd, 'dist-secfeed'), { recursive: true });
    const v = '1.20261205.3';
    fs.writeFileSync(path.join(cwd, 'dist-secfeed/secfeed-v1.json'), JSON.stringify({ version: v }));
    for (const f of [`secfeed-${v}.json.gz`, `secfeed-${v}.manifest.json`, 'secfeed-NOTICE.txt']) fs.writeFileSync(path.join(cwd, 'dist-secfeed', f), 'x');
    const log = path.join(cwd, 'gh.log');
    const r = spawnSync('bash', ['-c', script], { cwd, encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, BUNDLE_TAG: 'secfeed-bundle', KEEP: '14', FAKE_LOG: log, FAKE_CNT: path.join(cwd, 'cnt'), ...env } });
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    return { code: r.status, out: `${r.stdout}${r.stderr}`, ups: calls.split('\n').filter((l) => l.startsWith('UP ')).map((l) => l.slice(3)) };
  };
  // 첫 게시(포인터 자산 없음) — 넷 다 올리고 포인터가 마지막
  const a = run('first', { FAKE_ASSETS: 'other.txt\\n' });
  assert.equal(a.code, 0, a.out); assert.deepEqual(a.ups, ['secfeed-1.20261205.3.json.gz', 'secfeed-1.20261205.3.manifest.json', 'secfeed-NOTICE.txt', 'secfeed-v1.json']);
  // 포인터가 있는데 받지 못함(일시 오류) → 멈춘다(높이 검사를 건너뛰지 않는다)
  const b = run('dlfail', { FAKE_ASSETS: 'secfeed-v1.json\\n', FAKE_DL: 'fail' });
  assert.notEqual(b.code, 0); assert.match(b.out, /받지 못했습니다/); assert.deepEqual(b.ups, []);
  // 지금 포인터가 더 높음 → 거부
  const c = run('older', { FAKE_ASSETS: 'secfeed-v1.json\\n', FAKE_PTR: JSON.stringify({ version: '1.20261205.9' }) });
  assert.notEqual(c.code, 0); assert.match(c.out, /높지 않습니다/); assert.deepEqual(c.ups, []);
  // 지금 포인터가 깨짐 → 멈춤
  const d = run('badptr', { FAKE_ASSETS: 'secfeed-v1.json\\n', FAKE_PTR: '{"version":"x; rm -rf /"}' });
  assert.notEqual(d.code, 0); assert.match(d.out, /판을 읽지 못했습니다/); assert.deepEqual(d.ups, []);
  // 낮은 지금 포인터 + 포인터 업로드 두 번 실패 → 재시도로 성공
  const e = run('retry', { FAKE_ASSETS: 'secfeed-v1.json\\n', FAKE_PTR: JSON.stringify({ version: '1.20261205.2' }), FAKE_UP_FAIL_N: '2' });
  assert.equal(e.code, 0, e.out); assert.equal(e.ups[e.ups.length - 1], 'secfeed-v1.json');
  // 네 번 다 실패 → 빨갛게
  const f = run('upfail', { FAKE_ASSETS: '', FAKE_UP_FAIL_N: '9' });
  assert.notEqual(f.code, 0); assert.match(f.out, /포인터 업로드 실패/);
  // 반증 P1 — 포인터는 없는데 지난 판 자산이 있음(포인터가 지워짐) → 첫 게시로 보지 않고 멈춤 · allow_no_prev 일 때만 진행
  for (const old of ['secfeed-1.20261204.1.json.gz\\n', 'secfeed-1.20261204.1.manifest.json\\n']) {
    const g = run(`lost-${old.length}`, { FAKE_ASSETS: `secfeed-NOTICE.txt\\n${old}` });
    assert.notEqual(g.code, 0, old); assert.match(g.out, /포인터가 없는데 지난 판 자산이 있습니다/); assert.deepEqual(g.ups, []);
  }
  const h = run('lost-allow', { FAKE_ASSETS: 'secfeed-1.20261204.1.json.gz\\n', SECFEED_ALLOW_NO_PREV: 'true' });
  assert.equal(h.code, 0, h.out); assert.equal(h.ups.at(-1), 'secfeed-v1.json');
});

test('⑩-c 자산 조회 단계 실제 실행(가짜 gh api) — 목록 · 릴리스 없음(404) · 조회 오류', { skip: process.platform === 'win32' }, () => {
  const script = stepRun('build', 'List release assets');
  const bin = path.join(TMP, 'fakebin-api'); fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env bash
[ "$1" = "api" ] || exit 9
case "$FAKE_API" in
  ok) printf 'secfeed-v1.json\\nsecfeed-1.20261204.1.json.gz\\n'; exit 0;;
  404) echo 'gh: Not Found (HTTP 404)' >&2; exit 1;;
  *) echo 'gh: Bad Gateway (HTTP 502)' >&2; exit 1;;
esac
`, { mode: 0o755 });
  const run = (mode) => {
    const cwd = path.join(TMP, `assets-${mode}`); fs.mkdirSync(cwd, { recursive: true });
    const outF = path.join(cwd, 'out.txt'); fs.writeFileSync(outF, '');
    const r = spawnSync('bash', ['-c', script], { cwd, encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_OUTPUT: outF, GITHUB_REPOSITORY: 'o/r', BUNDLE_TAG: 'secfeed-bundle', FAKE_API: mode } });
    return { code: r.status, out: fs.readFileSync(outF, 'utf8'), assets: fs.readFileSync(path.join(cwd, 'release-assets.txt'), 'utf8'), log: `${r.stdout}${r.stderr}` };
  };
  const a = run('ok'); assert.equal(a.code, 0, a.log); assert.equal(a.out.trim(), 'state=listed'); assert.match(a.assets, /secfeed-1\.20261204\.1\.json\.gz/);
  const b = run('404'); assert.equal(b.code, 0, b.log); assert.equal(b.out.trim(), 'state=no-release'); assert.equal(b.assets, '');
  const c = run('502'); assert.equal(c.code, 0, c.log); assert.equal(c.out.trim(), 'state=error'); assert.match(c.log, /읽지 못했습니다/);
  // 그 결과를 빌드가 엄격하게 읽는다
  assert.equal(BUILD.readAssetsInput({ SECFEED_RELEASE_ASSETS_STATE: 'listed', SECFEED_RELEASE_ASSETS_FILE: path.join(TMP, 'assets-ok', 'release-assets.txt') }).names.length, 2);
});

/* ───────── 점검 반영(v3.79 A1 · A2) ───────── */

const ENVK = { SECFEED_SIGNING_KEY: K.pem, GITHUB_RUN_NUMBER: '7' };
function signFiles(name) {
  const kf = path.join(TMP, `${name}-sf.json`); fs.writeFileSync(kf, JSON.stringify(keysDoc(K.entry)));
  const rf = path.join(TMP, `${name}-rel.json`); fs.writeFileSync(rf, JSON.stringify(keysDoc(mkKey().entry)));
  const df = path.join(TMP, `${name}-deny.txt`); fs.writeFileSync(df, 'svchost.exe\ndwm.exe\n');
  return { kf, rf, df };
}
const distWith = (name, version, doc) => { const d = path.join(TMP, `dist-${name}`); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, bodyName(version)), gzOf(doc)); return d; };

test('⑪ 서명 대조(A1-01 · A2-07) — 판 = 이 실행 · 오늘/어제 · 만든 시각 창 · 출처 시각 · 거부 이름 · 파일 이름 판', async () => {
  const { kf, rf, df } = signFiles('cons');
  const NOW = new Date('2026-12-04T00:30:00Z');
  const sign = (d, over = {}) => SIGN.signSecfeed({ dist: d, env: ENVK, keysFile: kf, releaseKeysFile: rf, denyFile: df, now: NOW, ...FIRST, ...over });
  // 정상
  assert.equal((await sign(distWith('ok', V, await goodDoc()))).version, V);
  // 실행 번호가 없거나 다름
  await assert.rejects(() => sign(distWith('norun', V, sampleDoc(V)), { env: { SECFEED_SIGNING_KEY: K.pem } }), /실행 번호/);
  await assert.rejects(() => sign(distWith('run8', V, sampleDoc(V)), { env: { ...ENVK, GITHUB_RUN_NUMBER: '8' } }), /이 실행으로 계산한 판/);
  await assert.rejects(() => sign(distWith('runbad', V, sampleDoc(V)), { env: { ...ENVK, GITHUB_RUN_NUMBER: '7; echo x' } }), /실행 번호/);
  // 먼 미래 판(받기 잡 장악 — 1.99991231.7) — 판도 시각도 어긋난다
  const FV = '1.99991231.7';
  await assert.rejects(() => sign(distWith('future', FV, sampleDoc(FV, { builtAt: '9999-12-31T00:00:00.000Z' }))), /이 실행으로 계산한 판|허용 창/);
  // 판은 맞는데 만든 시각이 미래 · 너무 오래됨
  await assert.rejects(() => sign(distWith('bfut', V, sampleDoc(V, { builtAt: '2026-12-04T01:00:00.000Z' }))), /허용 창/);
  await assert.rejects(() => sign(distWith('bold', V, sampleDoc(V)), { now: new Date('2026-12-04T07:00:00Z') }), /허용 창/);
  // 자정을 넘긴 서명(어제 판) — 받아들인다
  const YV = '1.20261203.7';
  const yd = await goodDoc({ at: '2026-12-03T23:55:00.000Z' });
  assert.equal((await sign(distWith('yday', YV, yd), { now: new Date('2026-12-04T00:05:00Z') })).version, YV);
  // 출처 시각이 만든 시각보다 뒤(미래 lastOkAt 세탁)
  const lot = sampleDoc(V); lot.sources[0] = { ...lot.sources[0], lastOkAt: '2099-01-01T00:00:00.000Z' };
  await assert.rejects(() => sign(distWith('lot', V, lot)), /lastOkAt/);
  const bat = sampleDoc(V); bat.sources[1] = { ...bat.sources[1], baseAt: '2026-12-05T00:00:00.000Z', baseCount: 2 };
  await assert.rejects(() => sign(distWith('bat', V, bat)), /baseAt/);
  // 거부 목록의 이름 — 받기 잡이 거르지 않았어도 서명 잡이 다시 거른다
  await assert.rejects(() => sign(distWith('deny', V, sampleDoc(V, { rmm: [{ name: 'X', category: 'RMM', files: ['svchost.exe'] }] }))), /거부 목록/);
  // 파일 이름의 판 ≠ 머리의 판 → 받는 쪽 검사에서 거부(manifest 를 쓰지 않는다)
  const dm = path.join(TMP, 'dist-mis'); fs.mkdirSync(dm, { recursive: true }); fs.writeFileSync(path.join(dm, bodyName(V)), gzOf(sampleDoc('1.20261204.8')));
  await assert.rejects(() => sign(dm), /받는 쪽 검사/);
  assert.equal(fs.existsSync(path.join(dm, `secfeed-${V}.manifest.json`)), false);
  // 순수 판정도 같은 결과
  assert.deepEqual(SIGN.consistencyIssues({ version: V, doc: sampleDoc(V), env: { GITHUB_RUN_NUMBER: '7' }, now: NOW, deny: new Set() }), []);
});

test('⑫ 미래 시각(A1-01) — 미래 lastOkAt 은 물려받지 않는다 · 미래 baseAt 은 버린다', async () => {
  const now = new Date('2026-12-10T21:20:00Z');
  const p0 = (await parseBody((await BUILD.buildBundle({ run: 1, now: new Date('2026-12-04T21:20:00Z'), get: sourceGetter() })).gz, { version: '1.20261204.1' })).doc;
  const evil = structuredClone(p0);
  for (const x of evil.sources) if (x.id === 'cisa-kev') { x.lastOkAt = '2099-01-01T00:00:00.000Z'; x.baseAt = '2099-01-01T00:00:00.000Z'; }
  const r = await BUILD.buildBundle({ run: 2, now, get: sourceGetter({ [URL_OF('cisa-kev')]: null }), prev: { doc: evil, version: '1.20261204.1', note: '', status: 'ok' } });
  const k = (await parseBody(r.gz, { version: r.version })).doc.sources.find((x) => x.id === 'cisa-kev');
  assert.equal(k.stale, false, '미래 lastOkAt 으로는 물려받지 않는다'); assert.equal(k.count, 0); assert.equal(k.lastOkAt, null);
  assert.equal(k.baseAt, null, '미래 기준 날짜는 버린다'); assert.equal(k.baseCount, 600, '기준 수는 유지(비교가 꺼지지 않게)');
});

test('⑬ 직전 판 상태(A1-04) — 404 만 없음 · 그 밖은 못 읽음 → 멈춤 · 입력 검사', async () => {
  const base = 'https://dl.example.com/secfeed-bundle';
  const rel = releaseFiles(V, K);
  const getOf = (map) => async (url) => { const n = url.slice(base.length + 1); if (map[n] === 'throw') throw new Error('ECONNRESET\nline2'); if (map[n] === 500) return { status: 500, buf: null }; return map[n] ? { status: 200, buf: Buffer.from(map[n]) } : { status: 404, buf: null }; };
  const full = { [Object.keys(rel.files)[0]]: rel.files[Object.keys(rel.files)[0]], ...rel.files };
  assert.equal((await BUILD.loadPrev({ base, trust: TRUST, get: getOf(full) })).status, 'ok');
  assert.equal((await BUILD.loadPrev({ base: '', trust: TRUST, get: getOf(full) })).status, 'skip');
  // 포인터 404 — 릴리스 자산 목록으로 '첫 게시' 를 확인할 때만 none(반증 P1)
  assert.equal((await BUILD.loadPrev({ base, trust: TRUST, get: getOf({}), assets: { state: 'no-release', names: [] } })).status, 'none', '릴리스 없음 = 첫 게시');
  assert.equal((await BUILD.loadPrev({ base, trust: TRUST, get: getOf({}), assets: { state: 'listed', names: ['secfeed-NOTICE.txt'] } })).status, 'none', '지난 판 자산 없음 = 첫 게시');
  assert.equal((await BUILD.loadPrev({ base, trust: TRUST, get: getOf({}) })).status, 'error', '자산 목록이 없으면 첫 게시로 보지 않는다');
  assert.equal((await BUILD.loadPrev({ base, trust: TRUST, get: getOf({}), assets: { state: 'error', names: [] } })).status, 'error', '자산 목록을 못 읽음');
  for (const n of ['secfeed-1.20261203.5.json.gz', 'secfeed-1.20261203.5.manifest.json']) {
    const g = await BUILD.loadPrev({ base, trust: TRUST, get: getOf({}), assets: { state: 'listed', names: ['secfeed-NOTICE.txt', n] } });
    assert.equal(g.status, 'error', `포인터가 지워짐(${n})`); assert.match(g.note, /지워졌을 수/);
  }
  // 자산 목록 입력(env · 파일) 검사
  const af = path.join(TMP, 'assets.txt'); fs.writeFileSync(af, 'secfeed-v1.json\r\nsecfeed-1.20261204.1.json.gz\n\n');
  assert.deepEqual(BUILD.readAssetsInput({ SECFEED_RELEASE_ASSETS_STATE: 'listed', SECFEED_RELEASE_ASSETS_FILE: af }), { state: 'listed', names: ['secfeed-v1.json', 'secfeed-1.20261204.1.json.gz'] });
  assert.deepEqual(BUILD.readAssetsInput({}), { state: null, names: [] });
  assert.deepEqual(BUILD.readAssetsInput({ SECFEED_RELEASE_ASSETS_STATE: 'no-release' }), { state: 'no-release', names: [] });
  const bf = path.join(TMP, 'assets-bad.txt'); fs.writeFileSync(bf, 'ok.txt\n$(id)\n');
  for (const bad of [{ SECFEED_RELEASE_ASSETS_STATE: 'maybe' }, { SECFEED_RELEASE_ASSETS_STATE: 'listed' }, { SECFEED_RELEASE_ASSETS_STATE: 'listed', SECFEED_RELEASE_ASSETS_FILE: bf }, { SECFEED_RELEASE_ASSETS_STATE: 'listed', SECFEED_RELEASE_ASSETS_FILE: path.join(TMP, 'none.txt') }]) assert.ok(BUILD.readAssetsInput(bad).error, JSON.stringify(bad));
  assert.equal((await BUILD.loadPrev({ base, trust: buildSecfeedTrust(keysDoc(), keysDoc()), get: getOf(full) })).status, 'none', '신뢰 키 없음(서명도 안 한다)');
  const e1 = await BUILD.loadPrev({ base, trust: TRUST, get: getOf({ 'secfeed-v1.json': 'throw' }) });
  assert.equal(e1.status, 'error'); assert.equal(e1.note.includes('\n'), false, '사유는 한 줄');
  assert.equal((await BUILD.loadPrev({ base, trust: TRUST, get: getOf({ 'secfeed-v1.json': 500 }) })).status, 'error', 'HTTP 500 은 없음이 아니다');
  assert.equal((await BUILD.loadPrev({ base, trust: TRUST, get: getOf({ 'secfeed-v1.json': '{not json' }) })).status, 'error');
  const noMan = { ...full }; delete noMan[`secfeed-${V}.manifest.json`];
  assert.equal((await BUILD.loadPrev({ base, trust: TRUST, get: getOf(noMan) })).status, 'error', '포인터가 가리키는 파일이 없음');
  const t = Buffer.from(rel.body); t[30] ^= 1;
  assert.equal((await BUILD.loadPrev({ base, trust: TRUST, get: getOf({ ...full, [bodyName(V)]: t }) })).status, 'error', '검증 실패');
  // 멈춤 판정
  assert.match(BUILD.prevGate({ status: 'error', note: 'x' }), /allow_no_prev/);
  assert.equal(BUILD.prevGate({ status: 'error', note: 'x' }, { allowNoPrev: true }), '');
  for (const st of ['ok', 'none', 'skip']) assert.equal(BUILD.prevGate({ status: st }), '', st);
  // 입력 검사(env — 앵커 정규식 · 고정 값)
  assert.deepEqual(BUILD.readCiInputs({}), { allowNoPrev: false, accept: new Set() });
  const ok = BUILD.readCiInputs({ SECFEED_ALLOW_NO_PREV: 'true', SECFEED_ACCEPT_SOURCES: 'lolrmm,eol-rhel' });
  assert.equal(ok.allowNoPrev, true); assert.deepEqual([...ok.accept], ['lolrmm', 'eol-rhel']);
  for (const bad of [{ SECFEED_ALLOW_NO_PREV: 'yes' }, { SECFEED_ACCEPT_SOURCES: 'nope' }]) assert.ok(BUILD.readCiInputs(bad).error, JSON.stringify(bad));
  // 형식이 틀린 글(셸 문자 · 빈 조각 · 너무 긴 글)은 id 대조 전에 형식 오류로 거부
  for (const v of ['lolrmm;rm -rf /', 'lolrmm,', '$(id)', 'LOLRMM', `${'a'.repeat(2001)}`]) assert.match(BUILD.readCiInputs({ SECFEED_ACCEPT_SOURCES: v }).error || '', /쉼표로 이은 글/, v);
});

/** 머리를 받는 쪽 규칙으로 읽고 다른 출처가 실렸는지 본다. */
async function okExcept(r, failedId) {
  const p = await parseBody(r.gz, { version: r.version });
  assert.equal(p.ok, true, p.reason);
  for (const x of p.doc.sources) if (x.id !== failedId) assert.equal(x.ok, true, x.id);
  return p.doc.sources.find((x) => x.id === failedId);
}

test('⑭ 한 출처의 이상이 꾸러미를 막지 않는다(A2-01) — 줄바꿈 든 해석 오류 · BOM · HTML · 줄 상한 · 큰 dropped · 묶음 합계', async () => {
  const now = new Date('2026-12-04T21:20:00Z');
  // KEV 가 깨진 JSON(V8 오류 문구에 원문 조각 · 줄바꿈이 실린다) → KEV 만 실패, 사유는 한 줄
  const r1 = await BUILD.buildBundle({ run: 1, now, get: sourceGetter({ [URL_OF('cisa-kev')]: '{\n    "vulnerabilities": NaN\n\t}' }) });
  const k1 = await okExcept(r1, 'cisa-kev');
  assert.equal(k1.ok, false); assert.equal(/[\u0000-\u001f]/.test(k1.reason), false, k1.reason);
  // BOM 이 붙은 KEV · LOLRMM 은 읽는다
  const r2 = await BUILD.buildBundle({ run: 1, now, get: sourceGetter({ [URL_OF('cisa-kev')]: `﻿${kevJsonN(600)}`, [URL_OF('lolrmm')]: `﻿${rmmJsonN(60)}` }) });
  const p2 = await parseBody(r2.gz, { version: r2.version });
  assert.ok(p2.doc.sources.every((x) => x.ok)); assert.equal(p2.doc.kev.length, 600);
  // LOLRMM 이 HTML(200) → LOLRMM 만 실패
  const r3 = await BUILD.buildBundle({ run: 1, now, get: sourceGetter({ [URL_OF('lolrmm')]: '<html>\n<head><title>x</title></head>\n</html>' }) });
  assert.equal((await okExcept(r3, 'lolrmm')).ok, false);
  // 짝 없는 서로게이트로 한 줄이 상한을 넘는 KEV 항목 하나 → 그 항목만 버린다
  const doc = JSON.parse(kevJsonN(600));
  doc.vulnerabilities.push({ cveID: 'CVE-2026-99999', vendorProject: 'V', product: 'P', vulnerabilityName: 'N', dateAdded: '2026-11-30', dueDate: '2026-12-21', knownRansomwareCampaignUse: 'Unknown', shortDescription: '\ud800'.repeat(2000), requiredAction: '\ud800'.repeat(2000) });
  const r4 = await BUILD.buildBundle({ run: 1, now, get: sourceGetter({ [URL_OF('cisa-kev')]: JSON.stringify(doc) }) });
  const p4 = await parseBody(r4.gz, { version: r4.version });
  assert.equal(p4.ok, true, p4.reason); assert.equal(p4.doc.kev.length, 600);
  assert.equal(p4.doc.sources.find((x) => x.id === 'cisa-kev').dropped, 1); assert.equal(r4.report.notes['cisa-kev'].longItems, 1);
  // 버림 수가 상한(1,000,000)을 넘는 묶음 → 상한에서 자르고 그 출처만 실패(최소 수)
  const zeros = `[${new Array(1_000_005).fill('0').join(',')}]`;
  const r5 = await BUILD.buildBundle({ run: 1, now, get: sourceGetter({ [URL_OF('lolrmm')]: zeros }) });
  const l5 = await okExcept(r5, 'lolrmm');
  assert.equal(l5.ok, false); assert.equal(l5.dropped, 1_000_000);
  // eol 묶음 합계(2,000)를 넘기는 출처 → 그 출처만 실패(앞 출처는 실린다)
  const many = (product) => `---\ntitle: x\nreleases:\n${Array.from({ length: 200 }, (_, i) => `  - releaseCycle: "${i}"\n    eol: 2030-01-01\n`).join('')}---\n`.replace(/x/, product);
  const over = Object.fromEntries(SOURCES.SOURCES.filter((x) => x.kind === 'eol').map((x) => [x.url, many(x.product)]));
  const r6 = await BUILD.buildBundle({ run: 1, now, get: sourceGetter(over) });
  const p6 = await parseBody(r6.gz, { version: r6.version });
  assert.equal(p6.ok, true, p6.reason); assert.equal(p6.doc.eol.length, 2000);
  const failedEol = p6.doc.sources.filter((x) => x.id.startsWith('eol-') && !x.ok);
  assert.equal(failedEol.length, 1); assert.match(failedEol[0].reason, /묶음 합계/);
  assert.ok(SOURCES.SOURCES.length <= LIMITS.sources, '출처 수 ≤ 받는 쪽 상한');
});

test('⑮ 새 실행 파일 이름 보류(A2-02) — 허용 목록 · accept · 첫 게시 · 거부 목록', async () => {
  const d0 = new Date('2026-12-04T21:20:00Z'); const d1 = new Date('2026-12-05T21:20:00Z');
  const first = await BUILD.buildBundle({ run: 1, now: d0, get: sourceGetter() });
  assert.equal(first.report.newNamesCheck.startsWith('off'), true, '첫 게시는 전부 받는다(보고에 남김)');
  const prev = { doc: (await parseBody(first.gz, { version: first.version })).doc, version: first.version, note: '', status: 'ok' };
  const up = { [URL_OF('lolrmm')]: rmmJsonN(66) };   // tool60.exe ~ tool65.exe 가 새 이름
  const r = await BUILD.buildBundle({ run: 2, now: d1, get: sourceGetter(up), prev });
  const p = await parseBody(r.gz, { version: r.version });
  const l = p.doc.sources.find((x) => x.id === 'lolrmm');
  assert.equal(l.ok, true); assert.equal(l.withheld, 6); assert.equal(l.count, 66, '도구 항목은 싣고 이름만 보류');
  assert.deepEqual(r.report.withheldNames.lolrmm, ['tool60.exe', 'tool61.exe', 'tool62.exe', 'tool63.exe', 'tool64.exe', 'tool65.exe']);
  assert.deepEqual(p.doc.rmm.find((x) => x.name === 'Tool 61').files, []);
  // 허용 목록에 넣은 이름만 실린다
  const r2 = await BUILD.buildBundle({ run: 2, now: d1, get: sourceGetter(up), prev, allow: new Set(['tool61.exe']) });
  const p2 = await parseBody(r2.gz, { version: r2.version });
  assert.deepEqual(p2.doc.rmm.find((x) => x.name === 'Tool 61').files, ['tool61.exe']); assert.equal(r2.report.withheldNames.lolrmm.length, 5);
  // accept_sources=lolrmm 은 수량만 — 새 이름은 여전히 보류(허용 목록 PR 로만 · 반증 P3)
  const r3 = await BUILD.buildBundle({ run: 2, now: d1, get: sourceGetter(up), prev, accept: new Set(['lolrmm']) });
  assert.equal(r3.report.withheldNames.lolrmm.length, 6); assert.deepEqual(r3.report.accepted, ['lolrmm']);
  // 거부 목록 추가분(점검 A2-02 — 실제 표본에서 확인한 이름 · OS 내장 원격 도구)
  const deny = SOURCES.parseDenyList(fs.readFileSync(path.join(ROOT, 'packaging/secfeed-bundle/deny-names.txt'), 'utf8'));
  for (const n of ['dwm.exe', 'ssh.exe', 'sshd.exe', 'scp.exe', 'msra.exe', 'quickassist.exe', 'plink.exe', 'wintun.dll', 'upload.exe', 'autoupdate.exe']) assert.ok(deny.has(n), n);
  for (const n of ['nvda.exe', 'duet.exe', 'anydesk.exe']) assert.equal(deny.has(n), false, `${n} 는 도구 자신을 가리킨다`);
  // 허용 목록 파일은 있고(빈 목록이어도) 이름 목록 형식
  assert.ok(SOURCES.parseNameList(fs.readFileSync(path.join(ROOT, 'packaging/secfeed-bundle/allow-names.txt'), 'utf8')) instanceof Set);
});

test('⑯ 기준(A2-03 · A2-05) — 14일이 지나도 풀리지 않는 급증 판정 · 핵심 칸 결측 · accept 로만', async () => {
  const day = (n) => new Date(Date.parse('2026-12-01T21:20:00Z') + n * 86_400_000);
  const prevOf = async (r) => ({ doc: (await parseBody(r.gz, { version: r.version })).doc, version: r.version, note: '', status: 'ok' });
  const lol = async (r) => (await parseBody(r.gz, { version: r.version })).doc.sources.find((x) => x.id === 'lolrmm');
  const r0 = await BUILD.buildBundle({ run: 1, now: day(0), get: sourceGetter() });   // 기준 60
  assert.equal((await lol(r0)).baseCount, 60);
  const inflated = { [URL_OF('lolrmm')]: rmmJsonN(200) };
  let prev = await prevOf(r0);
  let last;
  // 날마다 부풀린 목록 — 16일째에도 거부(예전: 물려받기 14일이 끝나면 기준이 0 이 되어 16일째 자동 수용)
  for (let n = 1; n <= 16; n++) {
    last = await BUILD.buildBundle({ run: n + 1, now: day(n), get: sourceGetter(inflated), prev });
    prev = await prevOf(last);
  }
  const l16 = await lol(last);
  assert.equal(l16.ok, false); assert.match(l16.reason, /3배/); assert.equal(l16.baseCount, 60, '기준은 그대로');
  assert.equal(l16.count, 0, '14일이 지나 물려받지는 않는다');
  // 14일이 지나 물려받은 항목은 사라졌지만 아는 이름(knownNames)은 남는다 — accept_sources 로 수량을 받아들이면 실린다(반증 2회차 Q1).
  // 새 이름(tool60 ~ tool199)은 여전히 허용 목록(PR)으로만
  assert.equal(l16.knownNames.length, 60, '실패가 이어져도 아는 이름은 기한 없이 이어 싣는다');
  const ac0r = await BUILD.buildBundle({ run: 20, now: day(17), get: sourceGetter(inflated), prev, accept: new Set(['lolrmm']) });
  const ac0 = await lol(ac0r);
  assert.equal(ac0.ok, true, ac0.reason); assert.equal(ac0.withheld, 140); assert.equal(ac0.filled, 60);
  // 이름을 허용 목록(PR)에 넣고 + 수량을 받아들이면(accept_sources) 싣고 기준이 바뀐다. 허용 목록만으로는 수량(3배)에서 막힌다
  const allowAll = new Set(Array.from({ length: 200 }, (_, i) => `tool${i}.exe`));
  const noAcc = await lol(await BUILD.buildBundle({ run: 20, now: day(17), get: sourceGetter(inflated), prev, allow: allowAll }));
  assert.equal(noAcc.ok, false); assert.match(noAcc.reason, /3배/);
  const ac = await BUILD.buildBundle({ run: 20, now: day(17), get: sourceGetter(inflated), prev, accept: new Set(['lolrmm']), allow: allowAll });
  const la = await lol(ac);
  assert.equal(la.ok, true); assert.equal(la.baseCount, 200);
  // 핵심 칸 결측 — eol 칸 이름이 바뀌어 종료일이 모두 빠짐(항목 수는 그대로)
  const renamed = Object.fromEntries(SOURCES.SOURCES.filter((x) => x.kind === 'eol').map((x) => [x.url, eolMd({ product: x.product }).replace(/\n {4}eol:/g, '\n    endOfLife:')]));
  const re = await BUILD.buildBundle({ run: 21, now: day(1), get: sourceGetter(renamed), prev: await prevOf(r0) });
  const rhel = (await parseBody(re.gz, { version: re.version })).doc.sources.find((x) => x.id === 'eol-rhel');
  assert.equal(rhel.ok, false); assert.match(rhel.reason, /종료일/); assert.equal(rhel.stale, true, '직전 값을 물려받는다');
  // LOLRMM PEMetadata 칸 이름이 바뀌어 실행 파일 이름이 모두 빠짐
  const noPe = { [URL_OF('lolrmm')]: rmmJsonN(60).replace(/PEMetadata/g, 'PeMeta') };
  const pe = await lol(await BUILD.buildBundle({ run: 22, now: day(1), get: sourceGetter(noPe), prev: await prevOf(r0) }));
  assert.equal(pe.ok, false); assert.match(pe.reason, /실행 파일 이름/);
  // KEV 기한 칸이 절반 넘게 빠짐(항목 수는 그대로) → 기준(600)과 견줘 실패
  const kd = JSON.parse(kevJsonN(600)); kd.vulnerabilities.forEach((v, i) => { if (i % 3) delete v.dueDate; });
  const kr = await BUILD.buildBundle({ run: 23, now: day(1), get: sourceGetter({ [URL_OF('cisa-kev')]: JSON.stringify(kd) }), prev: await prevOf(r0) });
  const kk = (await parseBody(kr.gz, { version: kr.version })).doc.sources.find((x) => x.id === 'cisa-kev');
  assert.equal(kk.ok, false); assert.match(kk.reason, /기한/); assert.equal(kk.baseFilled, 600);
  // 랜섬웨어 칸 타입이 바뀜(불린) → 알아보지 못한 칸으로 세어 결측
  const kb = JSON.parse(kevJsonN(600)); kb.vulnerabilities.forEach((v) => { v.knownRansomwareCampaignUse = false; });
  const kbr = await BUILD.buildBundle({ run: 24, now: day(1), get: sourceGetter({ [URL_OF('cisa-kev')]: JSON.stringify(kb) }), prev: await prevOf(r0) });
  assert.equal((await parseBody(kbr.gz, { version: kbr.version })).doc.sources.find((x) => x.id === 'cisa-kev').ok, false);
});

test('⑰ 해석기 세부(A2-08 · A2-09 · A2-10) — 링크 끝 문장부호 · 여러 링크 · 버린 조각 · CRLF · 들여쓰기 · 홑따옴표 · 탭 · lts', () => {
  const k = SOURCES.parseKev(JSON.stringify({ vulnerabilities: [{ cveID: 'CVE-2019-11510', vendorProject: 'P', product: 'C', vulnerabilityName: 'N', dateAdded: '2021-11-03', dueDate: '2021-11-17', knownRansomwareCampaignUse: 'Known',
    notes: 'see (https://a.example/adv-21-03), https://nvd.nist.gov/vuln/detail/CVE-2019-11510. ; https://b.example/x,https://c.example/y ; https://en.wikipedia.org/wiki/A_(b) ; http://old.example/z ; https://x.example/"q' }] }));
  assert.deepEqual(k.items[0].refs, ['https://a.example/adv-21-03', 'https://nvd.nist.gov/vuln/detail/CVE-2019-11510', 'https://b.example/x', 'https://c.example/y', 'https://en.wikipedia.org/wiki/A_(b)']);
  assert.equal(k.notes.httpRefsDropped, 1); assert.equal(k.droppedParts, 2, 'http 1 · 형식이 틀린 https 1');
  // rmm 버린 조각 = 와일드카드 · 경로 2 + 거부 1
  assert.equal(SOURCES.parseRmm(rmmJson(), new Set(['svchost.exe'])).droppedParts, 3);
  // YAML — CRLF · 들여쓰기 0칸 · 4칸 · 홑따옴표 '' · 탭 줄 · lts
  const md = (indent, eolLine = 'eol: 2029-01-09') => `---\r\ntitle: W\r\nreleases:\r\n${indent}- releaseCycle: "2019"\r\n${indent}  lts: true\r\n${indent}  ${eolLine}\r\n${indent}  codename: 'it''s'\r\n${indent}- releaseCycle: "1809"\r\n${indent}  lts: false\r\n${indent}  eol: 2020-11-10\r\n---\r\n`;
  for (const ind of ['', '  ', '    ']) {
    const e = SOURCES.parseEolMd(md(ind), 'windows-server');
    assert.deepEqual(e.items.map((x) => [x.cycle, x.eol, x.lts]), [['2019', '2029-01-09', true], ['1809', '2020-11-10', false]], JSON.stringify(ind));
  }
  assert.equal(SOURCES.yamlScalar("'it''s ok'"), "it's ok");
  const tab = SOURCES.parseEolMd(`---\nreleases:\n  - releaseCycle: "9"\n\teol: 2030-01-01\n---\n`, 'rhel');
  assert.equal(tab.items[0].eol, null); assert.equal(tab.notes.tabLines, 1, '탭 들여쓰기는 읽지 않고 센다');
  // 더 깊은 칸(중첩)은 읽지 않는다
  const nest = SOURCES.parseEolMd(`---\nreleases:\n  - releaseCycle: "9"\n    auto:\n      eol: 2099-01-01\n    eol: 2030-01-01\n---\n`, 'rhel');
  assert.equal(nest.items[0].eol, '2030-01-01');
  // 끝 문장부호 떼기(반복문 — 짝이 맞는 괄호는 남긴다)
  assert.equal(SOURCES.trimUrlTail('https://x.example/a),.;'), 'https://x.example/a');
  assert.equal(SOURCES.trimUrlTail('https://x.example/A_(b)'), 'https://x.example/A_(b)');
  assert.equal(SOURCES.trimUrlTail('https://nvd.nist.gov/vuln/detail/CVE-2026-41940"'), 'https://nvd.nist.gov/vuln/detail/CVE-2026-41940', '끝 따옴표(2026-12-04 실측 2건)');
});

test('⑱ 키 용도 분리(A1-03) — --add-to 대상 · 릴리스 서명 사전 점검의 대칭', () => {
  assert.match(RKG.addToIssue('server/src/secfeed/secfeed-signing-keys.json', 'release'), /꾸러미/);
  assert.equal(RKG.addToIssue('server/src/upgrade/release-signing-keys.json', 'release'), '');
  assert.equal(RKG.addToIssue('/etc/vmware-portal/release-signing-keys.conf', 'release'), '');
  assert.match(RKG.addToIssue('server/src/upgrade/release-signing-keys.json', 'secfeed'), /secfeed-signing-keys\.json 이어야/);
  assert.equal(RKG.addToIssue('server/src/secfeed/secfeed-signing-keys.json', 'secfeed'), '');
  // 실제 실행 — 키를 만들기 전에 거부(개인키 파일이 생기지 않는다)
  for (const [script, target] of [['scripts/secfeed-keygen.mjs', 'release-signing-keys.json'], ['scripts/release-keygen.mjs', 'secfeed-signing-keys.json']]) {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-'));
    const r = spawnSync(process.execPath, [path.join(ROOT, script), '--out-dir', out, '--add-to', path.join(out, target)], { encoding: 'utf8' });
    assert.equal(r.status, 1, `${script}: ${r.stdout}${r.stderr}`);
    assert.deepEqual(fs.readdirSync(out), [], '키를 만들지 않았다');
    try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  }
  // 릴리스 서명 사전 점검 — 릴리스 키가 꾸러미 목록에 있으면 거부 · 목록이 없으면(ENOENT) 통과 · 깨졌으면 확인 못 함
  const R = mkKey();
  const rk = path.join(TMP, 'rs-rel.json'); fs.writeFileSync(rk, JSON.stringify(keysDoc(R.entry)));
  const sk = path.join(TMP, 'rs-sf.json'); fs.writeFileSync(sk, JSON.stringify(keysDoc(R.entry)));
  const env = { RELEASE_SIGNING_KEY: R.pem };
  assert.ok(RSIGN.preflight({ env, keysFile: rk, secfeedKeysFile: sk }).problems.some((p) => /꾸러미 전용 키 목록/.test(p)));
  assert.equal(RSIGN.preflight({ env, keysFile: rk, secfeedKeysFile: path.join(TMP, 'none.json') }).ok, true);
  const bk = path.join(TMP, 'rs-bad.json'); fs.writeFileSync(bk, '{bad');
  assert.ok(RSIGN.preflight({ env, keysFile: rk, secfeedKeysFile: bk }).problems.some((p) => /확인하지 못했습니다/.test(p)));
  // 저장소의 실제 두 목록은 겹치지 않는다(기존 ⑤ 와 같은 판정 — 여기서는 릴리스 쪽에서)
  const relDoc = JSON.parse(fs.readFileSync(RSIGN.DEFAULT_KEYS_FILE, 'utf8'));
  for (const k of relDoc.keys || []) assert.equal(RSIGN.secfeedOverlapIssue(k.keyId), '', k.keyId);
});

/* ───────── 반증 1회차(만드는 쪽 P1 ~ P4) ───────── */

test('⑲ 관대한 직전 판 읽기(P2) — 옛 규칙 판(KEV desc 2001자)도 ok · 그 항목만 빠짐 · 버린 수 보고', async () => {
  const base = 'https://dl.example.com/secfeed-bundle';
  const rel = releaseFiles(V, K, { kev: [kev(1), kev(2, { desc: 'x'.repeat(2001) })] });   // 지금 규칙(글 2000자)을 넘는 옛 판 흉내
  assert.equal((await parseBody(rel.body, { version: V })).ok, false, '엄격하게 읽으면 거부(받는 쪽 규칙)');
  const get = async (url) => { const n = url.slice(base.length + 1); return rel.files[n] ? { status: 200, buf: rel.files[n] } : { status: 404, buf: null }; };
  const p = await BUILD.loadPrev({ base, trust: TRUST, get });
  assert.equal(p.status, 'ok', p.note); assert.equal(p.lenientDropped, 1); assert.match(p.note, /버린 줄 1개/);
  assert.deepEqual(p.doc.kev.map((x) => x.cve), ['CVE-2026-1001']);
  assert.equal(BUILD.prevGate(p), '', '멈추지 않는다');
  // 서명 · 해시는 여전히 엄격 — 바꿔치기한 본체는 error
  const t = Buffer.from(rel.body); t[25] ^= 1;
  const bad = await BUILD.loadPrev({ base, trust: TRUST, get: async (url) => { const n = url.slice(base.length + 1); const b = n === bodyName(V) ? t : rel.files[n]; return b ? { status: 200, buf: b } : { status: 404, buf: null }; } });
  assert.equal(bad.status, 'error');
  // 빌드 보고에 버린 수가 남는다
  const r = await BUILD.buildBundle({ run: 1, now: new Date('2026-12-05T21:20:00Z'), get: sourceGetter(), prev: p });
  assert.equal(r.report.prev.lenientDropped, 1);
});

/** 직전 판(서명 · 포인터)을 흉내 내는 getter — buildBundle 결과 하나를 게시한 것처럼. */
function publishedGetter(base, r) {
  const files = {
    [bodyName(r.version)]: r.gz,
    [`secfeed-${r.version}.manifest.json`]: Buffer.from(signFor(r.version, r.gz, K)),
    'secfeed-v1.json': Buffer.from(JSON.stringify(buildPointer({ version: r.version, body: { size: r.gz.length, sha256: sha256Of(r.gz) }, builtAt: r.report.builtAt }))),
  };
  return async (url) => { const n = url.slice(base.length + 1); return files[n] ? { status: 200, buf: files[n] } : { status: 404, buf: null }; };
}

test('⑳ 서명 잡의 직전 판 대조(P3) — 새 이름 · 수량 · 기준 세탁 · 물려받기로 꾸민 항목 · 핵심 칸 수 · 못 읽으면 서명 안 함', async () => {
  const { kf, rf, df } = signFiles('p3');
  const af = path.join(TMP, 'p3-allow.txt'); fs.writeFileSync(af, '');
  const d0 = new Date('2026-12-04T21:20:00Z'); const d1 = new Date('2026-12-05T21:20:00Z'); const N1 = new Date('2026-12-05T21:30:00Z');
  const r0 = await BUILD.buildBundle({ run: 1, now: d0, get: sourceGetter() });
  const prevGet = publishedGetter(PREV_BASE, r0);
  const prev = { doc: (await parseBody(r0.gz, { version: r0.version })).doc, version: r0.version, note: '', status: 'ok' };
  const ENV2 = { SECFEED_SIGNING_KEY: K.pem, GITHUB_RUN_NUMBER: '2' };
  const sign = (name, doc, over = {}) => SIGN.signSecfeed({ dist: distWith(name, doc.version, doc), env: ENV2, keysFile: kf, releaseKeysFile: rf, denyFile: df, allowFile: af, now: N1, prevBase: PREV_BASE, get: prevGet, assets: { state: 'listed', names: [] }, ...over });
  // 정상 — 받기 잡이 새 이름을 보류한 판은 서명된다
  const r1 = await BUILD.buildBundle({ run: 2, now: d1, get: sourceGetter({ [URL_OF('lolrmm')]: rmmJsonN(66) }), prev });
  const doc1 = (await parseBody(r1.gz, { version: r1.version })).doc;
  const ok = await sign('p3-ok', doc1);
  assert.equal(ok.prev.status, 'ok'); assert.equal(ok.prev.version, r0.version);
  const clone = () => structuredClone(doc1);
  // ① 받기 잡이 보류를 건너뛰고 새 이름을 실음 → 서명 안 함 · 허용 목록에 있으면 서명 · accept_sources 로는 안 됨
  const n1 = clone(); n1.rmm.find((x) => x.name === 'Tool 61').files = ['tool61.exe'];
  for (const it of n1.sources) if (it.id === 'lolrmm') { it.filled += 1; it.baseFilled += 1; it.knownNames = SOURCES.nextKnownNames(SOURCES.knownNamesOf(prev.doc), SOURCES.filesOf(n1.rmm)); }
  await assert.rejects(() => sign('p3-name', n1), /허용 목록.*tool61\.exe/);
  await assert.rejects(() => sign('p3-name-acc', n1, { env: { ...ENV2, SECFEED_ACCEPT_SOURCES: 'lolrmm' } }), /tool61\.exe/);
  fs.writeFileSync(af, 'tool61.exe\n');
  assert.equal((await sign('p3-name-allow', n1)).version, r1.version);
  fs.writeFileSync(af, '');
  // ② 수량 — 기준(60)의 3배를 넘는 LOLRMM(이름은 아는 것만) → 서명 안 함 · accept_sources=lolrmm 이면 수량만 면제
  const q = clone(); const lolItems = q.rmm.filter((x) => x.name.startsWith('Tool '));
  for (let i = 0; i < 150; i++) q.rmm.push({ name: `Extra ${i}`, category: 'RMM', files: [] });
  for (const it of q.sources) if (it.id === 'lolrmm') { it.count = lolItems.length + 150; it.baseCount = it.count; }
  await assert.rejects(() => sign('p3-qty', q), /3배/);
  assert.equal((await sign('p3-qty-acc', q, { env: { ...ENV2, SECFEED_ACCEPT_SOURCES: 'lolrmm' } })).version, r1.version);
  // ③ 기준 세탁 — 정상 출처의 기준을 낮춤 · 실패 출처의 기준을 바꿈
  const b1 = clone(); for (const it of b1.sources) if (it.id === 'cisa-kev') it.baseCount = 1;
  await assert.rejects(() => sign('p3-base-ok', b1), /정상 출처 cisa-kev 의 기준/);
  // 실패 출처 — 받기 잡이 KEV 를 실패 + 물려받기로 만든 판(정상 경로)은 서명되고, 기준이나 항목을 꾸미면 서명 안 함
  const r2 = await BUILD.buildBundle({ run: 2, now: d1, get: sourceGetter({ [URL_OF('cisa-kev')]: null }), prev });
  const doc2 = (await parseBody(r2.gz, { version: r2.version })).doc;
  assert.equal(doc2.sources.find((x) => x.id === 'cisa-kev').stale, true);
  assert.equal((await sign('p3-stale-ok', doc2)).version, r2.version);
  const b2 = structuredClone(doc2); for (const it of b2.sources) if (it.id === 'cisa-kev') it.baseCount = 5;
  await assert.rejects(() => sign('p3-base-fail', b2), /실패 출처 cisa-kev 의 기준/);
  const f2 = structuredClone(doc2); f2.kev[0] = { ...f2.kev[0], name: '꾸민 이름' };
  await assert.rejects(() => sign('p3-forged', f2), /직전 판과 다른 항목/);
  // ④ 핵심 칸 수를 꾸밈(낮춰서 다음 날 기준을 약하게)
  const fl = clone(); for (const it of fl.sources) if (it.id === 'eol-rhel') { it.filled = 1; it.baseFilled = 1; }
  await assert.rejects(() => sign('p3-filled', fl), /핵심 칸 수/);
  // ⑤ 직전 판을 못 읽음 → 서명 안 함(allow_no_prev 만 진행) · 주소 없음도 같다 · 포인터 404 + 지난 판 자산 = 지워짐
  const err500 = async () => ({ status: 500, buf: null });
  await assert.rejects(() => sign('p3-prev-err', doc1, { get: err500 }), /직전 판과 대조하지 못해/);
  assert.equal((await sign('p3-prev-err-allow', doc1, { get: err500, env: { ...ENV2, SECFEED_ALLOW_NO_PREV: 'true' } })).prev.status, 'error');
  await assert.rejects(() => sign('p3-no-base', doc1, { prevBase: '' }), /skip/);
  await assert.rejects(() => sign('p3-lost', doc1, { get: async () => ({ status: 404, buf: null }), assets: { state: 'listed', names: [bodyName(r0.version)] } }), /지워졌을 수/);
  // 입력 env 도 같은 검사
  await assert.rejects(() => sign('p3-badenv', doc1, { env: { ...ENV2, SECFEED_ACCEPT_SOURCES: 'x;y' } }), /입력 검사/);
  // 순수 판정
  assert.deepEqual(SIGN.prevIssues({ doc: doc1, prev }), []);
  assert.deepEqual(SIGN.prevIssues({ doc: n1, prev: { doc: null } }), [], '첫 게시는 대조 없음');
});

test('㉑ 작은 기준 · 날짜만 세기(P4)', async () => {
  const eolSrc = SOURCES.SOURCES.find((x) => x.id === 'eol-rhel');
  assert.equal(SOURCES.RATIO_MIN_BASE, 4);
  assert.match(SOURCES.sanityIssue(eolSrc, 3, 7), /절반/, 'rhel 7 → 3');
  assert.equal(SOURCES.sanityIssue(eolSrc, 4, 7), '', 'rhel 7 → 4 는 정상 범위');
  assert.match(SOURCES.sanityIssue(eolSrc, 13, 4), /3배/, '4 → 13');
  assert.equal(SOURCES.sanityIssue(eolSrc, 1, 3), '', '기준 3 이하는 최소 수만(판 하나에 비율이 크게 흔들린다)');
  assert.match(SOURCES.sanityIssue(eolSrc, 5, 5, { filled: 2, baseFilled: 5 }), /날짜인 종료일/, '핵심 칸 5 → 2');
  // eol 핵심 칸은 날짜만 — 참/거짓은 세지 않는다
  assert.equal(SOURCES.filledOf('eol', [{ eol: '2030-01-01' }, { eol: true }, { eol: false }, { eol: null }]), 1);
  // 실제 흐름 — rhel 종료일이 날짜에서 참/거짓으로 바뀌면(항목 수는 그대로) 실패하고 직전 값을 물려받는다
  const r0 = await BUILD.buildBundle({ run: 1, now: new Date('2026-12-04T21:20:00Z'), get: sourceGetter() });
  const prev = { doc: (await parseBody(r0.gz, { version: r0.version })).doc, version: r0.version, note: '', status: 'ok' };
  const boolMd = eolMd({ product: 'rhel' }).replace(/\n {4}eol: \d{4}-\d{2}-\d{2}[^\n]*/g, '\n    eol: true');
  const r1 = await BUILD.buildBundle({ run: 2, now: new Date('2026-12-05T21:20:00Z'), get: sourceGetter({ [URL_OF('eol-rhel')]: boolMd }), prev });
  const rh = (await parseBody(r1.gz, { version: r1.version })).doc.sources.find((x) => x.id === 'eol-rhel');
  assert.equal(rh.ok, false); assert.match(rh.reason, /날짜인 종료일/); assert.equal(rh.stale, true);
});

/* ───────── 반증 2회차(만드는 쪽 Q1 · Q2 · Q4) ───────── */

test('㉒ 아는 이름(Q1) — 20일 실패 뒤 첫 정상 받기에서 보류 0 · 통과 · 서명 잡도 같은 집합 · 보류 때문이면 사유가 허용 목록을 가리킴', async () => {
  const day = (n) => new Date(Date.parse('2026-12-01T21:20:00Z') + n * 86_400_000);
  const prevOf = async (r) => ({ doc: (await parseBody(r.gz, { version: r.version })).doc, version: r.version, note: '', status: 'ok' });
  const lol = async (r) => (await parseBody(r.gz, { version: r.version })).doc.sources.find((x) => x.id === 'lolrmm');
  const r0 = await BUILD.buildBundle({ run: 1, now: day(0), get: sourceGetter() });
  const l0 = await lol(r0);
  assert.equal(l0.knownNames.length, 60, '첫 판의 아는 이름 = 실린 이름'); assert.deepEqual(l0.knownNames, [...l0.knownNames].sort());
  // 20일 동안 LOLRMM 받기 실패(물려받기는 14일에서 끝난다)
  let prev = await prevOf(r0); let last;
  for (let n = 1; n <= 20; n++) { last = await BUILD.buildBundle({ run: n + 1, now: day(n), get: sourceGetter({ [URL_OF('lolrmm')]: null }), prev }); prev = await prevOf(last); }
  const l20 = await lol(last);
  assert.equal(l20.ok, false); assert.equal(l20.count, 0); assert.equal(prev.doc.rmm.length, 0, '물려받은 항목은 사라졌다');
  assert.equal(l20.knownNames.length, 60, '아는 이름은 기한 없이 남는다');
  // 21일째 상류가 돌아옴 → 보류 0 · 통과(예전: 60개 전부 보류 · 핵심 칸 0 · accept 로도 못 풂)
  const rec = await BUILD.buildBundle({ run: 22, now: day(21), get: sourceGetter(), prev });
  const l21 = await lol(rec);
  assert.equal(l21.ok, true, l21.reason); assert.equal(l21.withheld, 0); assert.equal(l21.filled, 60);
  assert.deepEqual(rec.report.withheldNames, {});
  // 서명 잡도 같은 집합(직전 판 knownNames)으로 대조해 통과한다
  const { kf, rf, df } = signFiles('q1');
  const af = path.join(TMP, 'q1-allow.txt'); fs.writeFileSync(af, '');
  const recDoc = (await parseBody(rec.gz, { version: rec.version })).doc;
  const signed = await SIGN.signSecfeed({ dist: distWith('q1-rec', rec.version, recDoc), env: { SECFEED_SIGNING_KEY: K.pem, GITHUB_RUN_NUMBER: '22' }, keysFile: kf, releaseKeysFile: rf, denyFile: df, allowFile: af, now: new Date(day(21).getTime() + 600_000), prevBase: PREV_BASE, get: publishedGetter(PREV_BASE, last), assets: { state: 'listed', names: [] } });
  assert.equal(signed.prev.status, 'ok');
  // 받기 잡이 knownNames 에 이름을 끼워 넣으면(다음 판의 새 이름 판정을 비켜 가려고) 서명 잡이 거부한다
  const forged = structuredClone(recDoc); for (const x of forged.sources) if (x.id === 'lolrmm') x.knownNames = [...x.knownNames, 'evil.exe'].sort();
  await assert.rejects(() => SIGN.signSecfeed({ dist: distWith('q1-forged', rec.version, forged), env: { SECFEED_SIGNING_KEY: K.pem, GITHUB_RUN_NUMBER: '22' }, keysFile: kf, releaseKeysFile: rf, denyFile: df, allowFile: af, now: new Date(day(21).getTime() + 600_000), prevBase: PREV_BASE, get: publishedGetter(PREV_BASE, last), assets: { state: 'listed', names: [] } }), /아는 이름/);
  // 상류가 실행 파일 이름을 모두 바꿈(수는 그대로) → 보류 때문에 핵심 칸이 줄면 사유가 허용 목록 PR 을 가리킨다(accept_sources 헛길 안내 없음)
  const renamed = JSON.stringify(Array.from({ length: 60 }, (_, i) => ({ Name: `Tool ${i}`, Category: i % 5 ? 'RMM' : 'RAT', Details: { PEMetadata: { Filename: `renamed${i}.exe` } } })));
  const rn = await lol(await BUILD.buildBundle({ run: 23, now: day(22), get: sourceGetter({ [URL_OF('lolrmm')]: renamed }), prev: await prevOf(rec) }));
  assert.equal(rn.ok, false); assert.match(rn.reason, /allow-names\.txt 에 PR/); assert.equal(/accept_sources 로는 풀리지 않습니다/.test(rn.reason), true);
  // 순수 함수 — 합집합 · 정렬 · 상한(이번에 실린 이름 먼저)
  assert.deepEqual(SOURCES.nextKnownNames(new Set(['b.exe']), new Set(['a.exe'])), ['a.exe', 'b.exe']);
  assert.deepEqual(SOURCES.nextKnownNames(new Set(['a.exe', 'b.exe', 'c.exe']), new Set(['z.exe']), 2), ['a.exe', 'z.exe']);
  assert.deepEqual([...SOURCES.knownNamesOf({ rmm: [{ files: ['x.exe'] }], sources: [{ knownNames: ['y.exe'] }] })].sort(), ['x.exe', 'y.exe']);
});

test('㉓ 서명 잡 대조 보강(Q2) — 출처가 빠지면 거부 · KEV 핵심 칸은 정확히 다시 셈 · 정상 출처 시각 · 실패 출처의 마지막 정상 시각', async () => {
  const { kf, rf, df } = signFiles('q2');
  const af = path.join(TMP, 'q2-allow.txt'); fs.writeFileSync(af, '');
  const d0 = new Date('2026-12-04T21:20:00Z'); const d1 = new Date('2026-12-05T21:20:00Z'); const N1 = new Date('2026-12-05T21:30:00Z');
  const r0 = await BUILD.buildBundle({ run: 1, now: d0, get: sourceGetter() });
  const prevGet = publishedGetter(PREV_BASE, r0);
  const prev = { doc: (await parseBody(r0.gz, { version: r0.version })).doc, version: r0.version, note: '', status: 'ok' };
  const r1 = await BUILD.buildBundle({ run: 2, now: d1, get: sourceGetter(), prev });
  const doc1 = (await parseBody(r1.gz, { version: r1.version })).doc;
  const sign = (name, doc, over = {}) => SIGN.signSecfeed({ dist: distWith(name, doc.version, doc), env: { SECFEED_SIGNING_KEY: K.pem, GITHUB_RUN_NUMBER: '2' }, keysFile: kf, releaseKeysFile: rf, denyFile: df, allowFile: af, now: N1, prevBase: PREV_BASE, get: prevGet, assets: { state: 'listed', names: [] }, ...over });
  assert.equal((await sign('q2-ok', doc1)).version, r1.version);
  // ① 받기 잡이 KEV 출처를 통째로 뺌(다음 판의 기준을 없애려고) → 거부. 첫 게시(직전 판 없음)여도 같다
  const noKev = structuredClone(doc1); noKev.sources = noKev.sources.filter((x) => x.id !== 'cisa-kev'); noKev.kev = [];
  await assert.rejects(() => sign('q2-nokev', noKev), /출처 cisa-kev 가 빠졌습니다/);
  await assert.rejects(() => sign('q2-nokev-first', noKev, FIRST), /출처 cisa-kev 가 빠졌습니다/);
  assert.match(SIGN.selfIssues({ doc: noKev }).join(' / '), /cisa-kev 가 빠졌습니다/);
  // ② KEV 핵심 칸을 낮춰 신고(기준을 하루에 절반씩 낮추려고) — 이제 '≤' 가 아니라 정확히 같아야 한다
  const low = structuredClone(doc1); for (const x of low.sources) if (x.id === 'cisa-kev') { x.filled = Math.floor(x.filled * 0.6); x.baseFilled = x.filled; }
  await assert.rejects(() => sign('q2-kevlow', low), /핵심 칸 수/);
  // ③ 정상 출처의 받은 시각을 꾸밈 · 실패 출처의 마지막 정상 시각을 늘림(물려받기 기한 연장)
  const t1 = structuredClone(doc1); for (const x of t1.sources) if (x.id === 'eol-rhel') x.lastOkAt = '2026-12-05T00:00:00.000Z';
  await assert.rejects(() => sign('q2-time', t1), /받은 시각/);
  const r2 = await BUILD.buildBundle({ run: 2, now: d1, get: sourceGetter({ [URL_OF('cisa-kev')]: null }), prev });
  const doc2 = (await parseBody(r2.gz, { version: r2.version })).doc;
  assert.equal((await sign('q2-stale-ok', doc2)).version, r2.version);
  const t2 = structuredClone(doc2); for (const x of t2.sources) if (x.id === 'cisa-kev') x.lastOkAt = '2026-12-05T21:00:00.000Z';
  await assert.rejects(() => sign('q2-lastok', t2), /마지막 정상 시각/);
  // KEV 핵심 칸의 뜻 = 기한 있는 항목 수(받기 · 서명이 같은 함수) · 랜섬웨어 칸 형식은 받기 잡이 따로 본다
  assert.equal(SOURCES.filledOf('kev', [{ due: '2026-01-01' }, { due: null }]), 1);
  assert.match(SOURCES.ransomIssue(Array.from({ length: 30 }, (_, i) => ({ cve: `C${i}` })), new Set(['C0'])), /랜섬웨어 칸/);
  assert.equal(SOURCES.ransomIssue(Array.from({ length: 30 }, (_, i) => ({ cve: `C${i}` })), new Set(Array.from({ length: 30 }, (_, i) => `C${i}`))), '');
});

test('㉔ 형식 판(Q4) — 다른 형식 판의 지난 자산은 포인터 분실로 보지 않는다(빌드 · 게시 단계)', async () => {
  assert.equal(BUILD.hasBundleAssets([`secfeed-${FORMAT_V}.20261204.1.json.gz`]), true);
  assert.equal(BUILD.hasBundleAssets([`secfeed-${FORMAT_V}.20261204.1.manifest.json`]), true);
  assert.equal(BUILD.hasBundleAssets([`secfeed-${FORMAT_V + 1}.20261204.1.json.gz`, `secfeed-${FORMAT_V + 1}.20261204.1.manifest.json`, 'secfeed-3.78.0.manifest.json']), false);
  const base = 'https://dl.example.com/secfeed-bundle';
  const p = await BUILD.loadPrev({ base, trust: TRUST, get: async () => ({ status: 404, buf: null }), assets: { state: 'listed', names: [`secfeed-${FORMAT_V + 1}.20261204.1.json.gz`] } });
  assert.equal(p.status, 'none', '다른 형식 판 자산만 있으면 이 형식의 첫 게시');
  // 게시 단계의 grep 도 이 형식 판만(포인터 이름 secfeed-v<형식 판>.json 과 같은 판)
  const pub = stepRun('publish', 'Publish to release');
  assert.ok(pub.includes(`grep -qx 'secfeed-v${FORMAT_V}.json'`));
  assert.ok(pub.includes(`grep -qE '^secfeed-${FORMAT_V}\\.[0-9]+\\.[0-9]+\\.(json\\.gz|manifest\\.json)$'`), '게시 단계 패턴이 형식 판을 고정');
});
