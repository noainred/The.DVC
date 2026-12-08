/**
 * test/_secfeedFixtures.js — 보안 자료 꾸러미(v3.79) 시험 공용 재료. **합성 표본**이다(받은 원본을 저장소에 넣지 않는다 — 모양만 같게).
 *   형식 근거: 2026-12-04 실제로 받아 본 KEV JSON · endoflife.date 제품 Markdown · LOLRMM rmm_tools.json(scratchpad 에서만 열어 봄).
 */
import crypto from 'node:crypto';
import { keyIdOf, spkiBase64Of, buildManifest, signManifest, serializeEnvelope, KEYS_FORMAT } from '../src/upgrade/signatureCore.js';
import { bodyName, encodeBody, gzipBody, sha256Of, buildPointer, pointerName, manifestName, SECFEED_PRODUCT } from '../src/secfeed/bundleDoc.js';

export function mkKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const keyId = keyIdOf(publicKey);
  return { publicKey, privateKey, keyId, entry: { keyId, publicKey: spkiBase64Of(publicKey) }, pem: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}
export const keysDoc = (...entries) => ({ format: KEYS_FORMAT, schema: 1, keys: entries, revoked: [] });

/** 서명 manifest 글(꾸러미 전용 형식 — 본체 한 파일 · 용도 SECFEED_PRODUCT). name · product 를 바꿔 다른 제품 흉내를 낼 수 있다. */
export function signFor(version, body, key, { name = bodyName(version), files = null, product = SECFEED_PRODUCT, createdAt = '2026-12-04T00:00:00.000Z' } = {}) {
  const m = buildManifest({ version, keyId: key.keyId, createdAt, product, files: files || [{ name, kind: 'other', platform: 'any', size: body.length, sha256: sha256Of(body) }] });
  return serializeEnvelope(signManifest(m, key.privateKey));
}

export const AT = '2026-12-04T00:00:00.000Z';
export const src = (id, over = {}) => ({ id, name: id, home: 'https://example.com/src', license: 'MIT', ok: true, fetchedAt: AT, lastOkAt: AT, count: 1, dropped: 0, upstream: null, stale: false, reason: null, ...over });
export const kev = (n, over = {}) => ({ cve: `CVE-2026-${String(1000 + n)}`, vendor: 'Acme', product: `Widget ${n}`, name: `Acme Widget ${n} RCE`, added: '2026-11-30', due: '2026-12-21', ransomware: 'unknown', desc: '설명', action: '조치', refs: ['https://example.com/a'], ...over });
export const eol = (product, cycle, eolDate, over = {}) => ({ product, cycle, label: null, released: '2022-05-18', activeEnd: null, eol: eolDate, latest: null, ref: null, ...over });
export const rmm = (name, files = [], over = {}) => ({ name, category: 'RMM', files, ...over });

/** 정규화된 문서 하나(시험마다 덮어쓴다). */
export function sampleDoc(version, over = {}) {
  return {
    version, builtAt: AT,
    sources: [src('cisa-kev', { count: 2, license: 'CC0-1.0' }), src('eol-rhel', { count: 2 }), src('eol-windows-server', { count: 1 }), src('lolrmm', { count: 1, license: 'Apache-2.0' })],
    notices: [{ source: 'cisa-kev', license: 'CC0-1.0', text: 'CC0 고지' }],
    kev: [kev(1), kev(2, { ransomware: 'known' })],
    eol: [eol('rhel', '9', '2032-05-31'), eol('rhel', '8', '2029-05-31'), eol('windows-server', '2022', '2031-10-14', { latest: '10.0.20348', label: 'Windows Server 2022' })],
    rmm: [rmm('AnyDesk', ['anydesk.exe'])],
    ...over,
  };
}
export const gzOf = (doc) => gzipBody(encodeBody(doc));

/** 릴리스 흉내 — 판 하나의 세 파일(포인터 · manifest · 본체). */
export function releaseFiles(version, key, docOver = {}) {
  const body = gzOf(sampleDoc(version, docOver));
  const manifest = signFor(version, body, key);
  const pointer = buildPointer({ version, body: { size: body.length, sha256: sha256Of(body) }, builtAt: AT });
  return { version, body, manifest, pointer, files: { [pointerName()]: Buffer.from(JSON.stringify(pointer)), [manifestName(version)]: Buffer.from(manifest), [bodyName(version)]: body } };
}

/** fetch 흉내 — base 아래 파일 이름 → Buffer. 부른 주소를 기록한다. */
export function fakeFetcher(base) {
  const files = new Map(); const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const name = url.startsWith(`${base}/`) ? url.slice(base.length + 1) : null;
    const buf = name != null ? files.get(name) : null;
    if (!buf) return { ok: false, status: 404, body: (async function* () {})() };
    return { ok: true, status: 200, body: (async function* () { yield buf; })() };
  };
  return { fn, files, calls, publish(rel) { for (const [k, v] of Object.entries(rel.files)) files.set(k, v); } };
}

/* ───────── 출처 합성 표본 ───────── */

export function kevJson() {
  return JSON.stringify({
    title: 'CISA Catalog of Known Exploited Vulnerabilities', catalogVersion: '2026.11.30', dateReleased: '2026-11-30T19:44:39.2733Z', count: 5,
    vulnerabilities: [
      { cveID: 'CVE-2026-0001', vendorProject: 'Acme', product: 'Widget', vulnerabilityName: 'Acme  Widget\tRCE', dateAdded: '2026-11-30', shortDescription: 'line1\nline2', requiredAction: 'Apply', dueDate: '2026-12-21', knownRansomwareCampaignUse: 'Known', forensicTriage: 'No',
        notes: 'https://vendor.example/adv ; BOD 26-04: https://www.cisa.gov/bod ; http://insecure.example/x ; https://nvd.nist.gov/vuln/detail/CVE-2026-0001', cwes: ['CWE-79'] },
      { cveID: 'cve-2026-0002', vendorProject: 'Acme', product: 'Gadget', vulnerabilityName: 'Gadget', dateAdded: '2026-11-29', shortDescription: '', requiredAction: '', dueDate: 'soon', knownRansomwareCampaignUse: 'Unknown', notes: '' },
      { cveID: 'CVE-2026-0001', vendorProject: 'Dup', product: 'Dup', vulnerabilityName: 'Dup', dateAdded: '2026-11-30' },
      { cveID: 'NOT-A-CVE', vendorProject: 'X', product: 'Y', vulnerabilityName: 'Z', dateAdded: '2026-11-30' },
      { cveID: 'CVE-2026-0003', vendorProject: 'X', product: 'Y', vulnerabilityName: 'Z', dateAdded: '2026-02-30' },
    ],
  });
}

export function eolMd({ product = 'rhel', extra = '' } = {}) {
  return `---
title: Red Hat Enterprise Linux
category: os
releaseLabel: "RHEL __RELEASE_CYCLE__"
# 주석 줄
releases:
  - releaseCycle: "10"
    releaseDate: 2025-05-20
    eoas: 2030-05-31
    eol: 2035-05-31 # 줄 끝 주석
    latest: "10.3"
    link: https://access.redhat.com/x

  - releaseCycle: "9"
    releaseDate: 2022-05-18
    eoas: 2027-05-31
    eol: 2032-05-31
    latest: "9.9"
    releaseLabel: "<b>RHEL 9</b>"

  - releaseCycle: "6"
    eol: true
    eoas: false
    latest: &anchor "6.10"
  - releaseCycle: "9"
    eol: 2099-01-01
  - releaseCycle: "bad cycle!"
    eol: 2030-01-01
${extra}
---

> [Red Hat Enterprise Linux](https://www.redhat.com/) 본문은 읽지 않는다.
`.replace(/rhel/g, product);
}

export function rmmJson() {
  return JSON.stringify([
    { Name: 'AnyDesk', Category: 'RMM', Details: { PEMetadata: [{ Filename: 'AnyDesk.exe', OriginalFileName: 'AnyDesk.exe' }, { Filename: 'svchost.exe' }] } },
    { Name: 'GoTo Opener', Category: 'RMM', Details: { PEMetadata: { Filename: '', OriginalFileName: '' } } },
    { Name: 'Evil RAT', Category: 'RAT', Details: { PEMetadata: { Filename: 'svchost-windows-amd64-*.exe', OriginalFileName: 'C:\\x\\evil.exe' } } },
    { Name: 'Shady', Category: 'Other', Details: { PEMetadata: { Filename: 'shady.exe' } } },
    { Name: 'anydesk', Category: 'RMM', Details: null },
    { Name: 'Agent Tool', Category: 'RMM', Details: { PEMetadata: null } },
  ]);
}

/** 바닥 수(KEV 500 · LOLRMM 50)를 넘는 합성 표본. */
export function kevJsonN(n) {
  return JSON.stringify({ catalogVersion: '2026.11.30', vulnerabilities: Array.from({ length: n }, (_, i) => ({ cveID: `CVE-2026-${String(10000 + i)}`, vendorProject: 'V', product: `P${i}`, vulnerabilityName: `N${i}`, dateAdded: '2026-11-30', dueDate: '2026-12-21', knownRansomwareCampaignUse: 'Unknown', notes: '' })) });
}
export function rmmJsonN(n) {
  return JSON.stringify(Array.from({ length: n }, (_, i) => ({ Name: `Tool ${i}`, Category: i % 5 ? 'RMM' : 'RAT', Details: { PEMetadata: { Filename: `tool${i}.exe` } } })));
}
