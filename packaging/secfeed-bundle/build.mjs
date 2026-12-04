#!/usr/bin/env node
/**
 * packaging/secfeed-bundle/build.mjs — 보안 자료 꾸러미 **만들기**(받기 · 해석 · 정리 · 압축 — 서명은 하지 않는다 · v3.79).
 *
 *   node packaging/secfeed-bundle/build.mjs --out <폴더> --run <실행 번호> [--prev-base <릴리스 주소>] [--from-dir <표본 폴더>]
 *
 * CI(.github/workflows/secfeed-bundle.yml)의 **받기 잡**이 돌린다 — 그 잡에는 비밀 값이 없고 저장소 쓰기 권한도 없다(§9 S-01).
 * 서명은 다른 잡이 새로 체크아웃한 코드로 한다(scripts/secfeed-bundle-sign.mjs) — 이 스크립트가 무엇을 하든 서명 키에 닿지 않는다.
 * 의존성 설치 없이 node 내장만 쓴다.
 *
 * 하는 일:
 *  ① 출처(sources.mjs SOURCES)를 고정 주소에서 **받기만** 한다(우리 환경 정보를 보내지 않는다).
 *  ② 해석 → 받는 쪽과 같은 정규화(bundleDoc.normItem)를 지난 항목만 싣는다(틀린 항목은 세고 버린다).
 *  ③ 직전 판(릴리스의 포인터 → manifest → 본체)을 **받는 쪽 검증기로 서명 · 해시를 확인한 뒤에만** 견주고 물려받는다(§9 S-04).
 *     - 급감 · 급증이면 그 출처를 실패로 본다(sources.mjs sanityIssue).
 *     - 실패한 출처는 직전 판의 그 출처 항목을 '오래된 값'(stale)으로 싣되, 마지막으로 받은 날(lastOkAt)이 STALE_MAX_DAYS 를 넘으면 빼고 '받지 못함' 만 남긴다(§9 S-06 — 판 수가 아니라 날짜).
 *  ④ 전부 실패하면 꾸러미를 내지 않는다(종료 코드 1 — 워크플로가 빨갛게 보인다).
 *  ⑤ 만든 본체를 받는 쪽과 같은 parseBody 로 다시 읽어 본다(자기 검증).
 * 산출물: <out>/secfeed-<판>.json.gz · <out>/secfeed-NOTICE.txt · <out>/build-report.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  versionFor, encodeBody, gzipBody, parseBody, normItem, pointerName, pointerIssue, manifestName, verifyBundle, LIMITS, ITEM_KINDS,
} from '../../server/src/secfeed/bundleDoc.js';
import { buildSecfeedTrust, SECFEED_KEYS_FILE, RELEASE_KEYS_FILE } from '../../server/src/secfeed/trust.js';
import { SOURCES, NOTICES, LICENSE_FILES, ALLOWED_HOSTS, UA, parseSource, parseDenyList, sourceIdOf, sanityIssue } from './sources.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DENY_FILE = path.join(HERE, 'deny-names.txt');
/** 실패한 출처의 직전 값을 물려 싣는 최대 날 수(마지막으로 받은 날 기준 — §9 S-06). */
export const STALE_MAX_DAYS = 14;
const DAY = 86_400_000;
const KIND_MAX = Object.freeze({ kev: LIMITS.kev, eol: LIMITS.eol, rmm: LIMITS.rmm });

/** 네트워크 받기 — 고정 주소 · 크기 상한(읽는 중에) · 시한 · 마지막 주소의 호스트 확인. 404 는 { status: 404 }. */
export async function fetchBytes(url, maxBytes, { timeoutMs = 60_000 } = {}) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  let host = '';
  try { host = new URL(res.url || url).hostname; } catch { /* */ }
  if (!ALLOWED_HOSTS.includes(host)) throw new Error(`허용하지 않은 호스트로 넘어갔습니다(${host || '?'})`);
  if (res.status === 404) return { status: 404, buf: null };
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const chunks = []; let n = 0;
  for await (const c of res.body) {
    n += c.length;
    if (n > maxBytes) throw new Error(`응답이 상한(${maxBytes}바이트)보다 큽니다`);
    chunks.push(Buffer.from(c));
  }
  return { status: res.status, buf: Buffer.concat(chunks) };
}

/** 저장소의 두 키 목록으로 꾸러미 신뢰를 만든다(받는 쪽 trust.js 와 같은 판정). */
export function repoSecfeedTrust({ file = SECFEED_KEYS_FILE, releaseFile = RELEASE_KEYS_FILE } = {}) {
  return buildSecfeedTrust(JSON.parse(fs.readFileSync(file, 'utf8')), JSON.parse(fs.readFileSync(releaseFile, 'utf8')));
}

/**
 * 직전 판 — 받는 쪽 검증기로 서명 · 해시 · 형식이 맞을 때만 돌려준다.
 * @returns {Promise<{ doc: object|null, version: string|null, note: string }>}
 */
export async function loadPrev({ base, trust, get }) {
  if (!base) return { doc: null, version: null, note: '직전 판 주소를 주지 않았습니다 — 물려받기 · 급감 판정 없음' };
  if (!trust || trust.fatal) return { doc: null, version: null, note: `꾸러미 신뢰 키 목록에 문제가 있어 직전 판을 검증할 수 없습니다(${(trust?.errors || [])[0] || '모름'}) — 물려받지 않습니다` };
  if (!trust.activeCount) return { doc: null, version: null, note: '꾸러미 신뢰 키가 아직 없어 직전 판을 검증할 수 없습니다 — 물려받지 않습니다' };
  try {
    const pr = await get(`${base}/${pointerName()}`, LIMITS.pointerBytes);
    if (pr.status === 404) return { doc: null, version: null, note: '직전 판이 없습니다(첫 게시)' };
    const pointer = JSON.parse(pr.buf.toString('utf8'));
    const pi = pointerIssue(pointer);
    if (pi) return { doc: null, version: null, note: `직전 판 포인터 형식 오류 — ${pi}` };
    const mr = await get(`${base}/${manifestName(pointer.version)}`, LIMITS.manifestBytes);
    const br = await get(`${base}/${pointer.body.name}`, pointer.body.size);
    if (!mr.buf || !br.buf) return { doc: null, version: null, note: '직전 판 파일이 없습니다' };
    const v = await verifyBundle({ manifestText: mr.buf.toString('utf8'), body: br.buf, expectVersion: pointer.version }, trust);
    if (!v.ok) return { doc: null, version: null, note: `직전 판 검증 실패(${v.code}) — ${v.reason} · 물려받지 않습니다` };
    return { doc: v.doc, version: v.version, note: `직전 판 ${v.version} 검증됨(키 ${v.keyId})` };
  } catch (e) {
    return { doc: null, version: null, note: `직전 판을 받지 못했습니다(${String(e?.message || e).slice(0, 160)}) — 물려받지 않습니다` };
  }
}

/** 받은 항목을 받는 쪽 규칙으로 다시 거른다(틀린 항목은 세고 버린다 — 한 항목 때문에 꾸러미 전체가 막히지 않게). */
function normalizeItems(kind, items) {
  const out = []; let bad = 0;
  for (const it of items) {
    const n = normItem({ t: kind, ...it });
    if (n.kind === kind) out.push(n.item); else bad++;
  }
  return { items: out, bad };
}

/**
 * 꾸러미 하나를 만든다(순수에 가깝게 — 받기는 get 으로 주입).
 * @param {{ run: number|string, now?: Date, get: (url, max) => Promise<{status, buf}>, prev?: {doc, version, note}, deny?: Set<string> }} o
 * @returns {Promise<{ version, gz: Buffer, notice: string, report: object }>}
 */
export async function buildBundle({ run, now = new Date(), get, prev = { doc: null, version: null, note: '' }, deny = new Set() }) {
  const version = versionFor({ date: now, run });
  const at = now.toISOString();
  const byKind = Object.fromEntries(ITEM_KINDS.map((k) => [k, []]));
  const sources = []; const notes = {};
  const prevSrc = new Map((prev.doc?.sources || []).map((s) => [s.id, s]));
  const prevItems = (srcId, kind) => (prev.doc?.[kind] || []).filter((it) => sourceIdOf(kind, it) === srcId);
  for (const src of SOURCES) {
    let parsed = null; let reason = '';
    try {
      const r = await get(src.url, src.maxBytes);
      if (r.status === 404 || !r.buf) throw new Error('없음(404)');
      parsed = parseSource(src, r.buf.toString('utf8'), { deny });
    } catch (e) { reason = `받기 · 해석 실패 — ${String(e?.message || e).slice(0, 200)}`; }
    let items = []; let dropped = 0;
    if (parsed) {
      const n = normalizeItems(src.kind, parsed.items);
      items = n.items; dropped = parsed.dropped + n.bad;
      if (parsed.notes) notes[src.id] = parsed.notes;
      if (items.length > KIND_MAX[src.kind]) reason = `항목 수(${items.length})가 받는 쪽 상한(${KIND_MAX[src.kind]})을 넘습니다`;
      else {
        const pi = prev.doc ? prevItems(src.id, src.kind) : null;
        reason = sanityIssue(src, items.length, pi && prevSrc.has(src.id) ? pi.length : null);
      }
    }
    const base = { id: src.id, name: src.name, home: src.home, license: src.license };
    if (!reason) {
      sources.push({ ...base, ok: true, fetchedAt: at, lastOkAt: at, count: items.length, dropped, upstream: parsed.upstream || null, stale: false, reason: null });
      byKind[src.kind].push(...items);
      continue;
    }
    // 실패 — 직전 판의 그 출처 값을 물려받을 수 있는가(검증된 직전 판 · 마지막으로 받은 날이 기한 안)
    const ps = prevSrc.get(src.id);
    const lastOk = ps?.lastOkAt ? Date.parse(ps.lastOkAt) : NaN;
    const fresh = Number.isFinite(lastOk) && now.getTime() - lastOk <= STALE_MAX_DAYS * DAY;
    const inherited = fresh ? prevItems(src.id, src.kind) : [];
    sources.push({ ...base, ok: false, fetchedAt: at, lastOkAt: ps?.lastOkAt || null, count: inherited.length, dropped, upstream: inherited.length ? (ps?.upstream || null) : null, stale: inherited.length > 0, reason: String(reason).slice(0, 300) });
    byKind[src.kind].push(...inherited);
  }
  if (!sources.some((s) => s.ok)) {
    const e = new Error(`모든 출처를 받지 못했습니다 — 꾸러미를 내지 않습니다(${sources.map((s) => `${s.id}: ${s.reason}`).join(' / ').slice(0, 600)})`);
    e.code = 'all-failed'; e.sources = sources;
    throw e;
  }
  const doc = { version, builtAt: at, sources, notices: NOTICES.map((n) => ({ ...n })), ...byKind };
  const text = encodeBody(doc);
  const gz = gzipBody(text);
  // 자기 검증 — 받는 쪽과 같은 코드로 읽힌다
  const self = await parseBody(gz, { version });
  if (!self.ok) throw Object.assign(new Error(`만든 본체가 받는 쪽 검사를 지나지 못했습니다(${self.code}) — ${self.reason}`), { code: 'self-check' });
  for (const k of ITEM_KINDS) if (self.stats[k] !== byKind[k].length) throw Object.assign(new Error(`만든 본체의 ${k} 항목 수가 다릅니다`), { code: 'self-check' });
  // 고지 파일 — 머리 + 출처별 라이선스 전문(받은 그대로 · 상한 64KB)
  const parts = [`보안 자료 꾸러미 secfeed ${version} — 출처와 이용 조건 고지`, `만든 시각 ${at}`, ''];
  for (const n of NOTICES) parts.push(`■ ${n.source} (${n.license})`, n.text, '');
  for (const lf of LICENSE_FILES) {
    parts.push(`──────── ${lf.source} 라이선스 전문 (${lf.url}) ────────`);
    try {
      const r = await get(lf.url, 65_536);
      parts.push(r.buf ? r.buf.toString('utf8').replace(/\r\n/g, '\n').trimEnd() : '(받지 못했습니다 — 위 주소에서 확인하세요)');
    } catch (e) { parts.push(`(받지 못했습니다 — ${String(e?.message || e).slice(0, 120)} · 위 주소에서 확인하세요)`); }
    parts.push('');
  }
  const report = {
    version, builtAt: at,
    counts: self.stats, bytes: { gz: gz.length, text: Buffer.byteLength(text) },
    sources: sources.map(({ id, ok, count, dropped, stale, lastOkAt, upstream, reason }) => ({ id, ok, count, dropped, stale, lastOkAt, upstream, reason })),
    prev: { version: prev.version, note: prev.note },
    notes,
  };
  return { version, gz, notice: `${parts.join('\n')}\n`, report };
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--out', '--run', '--prev-base', '--from-dir'].includes(a)) { o[a.slice(2)] = argv[i + 1]; i++; } else o.unknown = a;
  }
  return o;
}

/** --from-dir: 출처 주소 대신 폴더의 파일(<출처 id>.txt · license-<출처>.txt)을 읽는다 — 손으로 확인 · 시험용(네트워크 없음). */
function dirGetter(dir) {
  return async (url, max) => {
    const src = SOURCES.find((s) => s.url === url);
    const lic = LICENSE_FILES.find((l) => l.url === url);
    const name = src ? `${src.id}.txt` : lic ? `license-${lic.source}.txt` : null;
    if (!name) return { status: 404, buf: null };
    try {
      const buf = fs.readFileSync(path.join(dir, name));
      if (buf.length > max) throw new Error('상한보다 큽니다');
      return { status: 200, buf };
    } catch (e) { if (e?.code === 'ENOENT') return { status: 404, buf: null }; throw e; }
  };
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.unknown || !o.out || o.run == null) {
    console.error('사용법: node packaging/secfeed-bundle/build.mjs --out <폴더> --run <실행 번호> [--prev-base <릴리스 주소>] [--from-dir <표본 폴더>]');
    process.exit(2);
  }
  const deny = parseDenyList(fs.readFileSync(DENY_FILE, 'utf8'));
  const get = o['from-dir'] ? dirGetter(o['from-dir']) : (url, max) => fetchBytes(url, max);
  let trust = null;
  try { trust = repoSecfeedTrust(); } catch (e) { console.log(`::warning::꾸러미 신뢰 키 목록을 읽지 못했습니다(${e.message})`); }
  const prev = await loadPrev({ base: o['prev-base'] ? String(o['prev-base']).replace(/\/+$/, '') : '', trust, get: (url, max) => fetchBytes(url, max) });
  console.log(`직전 판: ${prev.note}`);
  let r;
  try { r = await buildBundle({ run: o.run, get, prev, deny }); } catch (e) {
    console.log(`::error::${e.message}`);
    process.exit(1);
  }
  fs.mkdirSync(o.out, { recursive: true });
  fs.writeFileSync(path.join(o.out, `secfeed-${r.version}.json.gz`), r.gz);
  fs.writeFileSync(path.join(o.out, 'secfeed-NOTICE.txt'), r.notice);
  fs.writeFileSync(path.join(o.out, 'build-report.json'), `${JSON.stringify(r.report, null, 2)}\n`);
  for (const s of r.report.sources) {
    const line = `${s.id}: ${s.ok ? '받음' : (s.stale ? '받지 못함 — 직전 값 물려받음' : '받지 못함')} · ${s.count}건 · 버림 ${s.dropped}${s.reason ? ` · ${s.reason}` : ''}`;
    console.log(s.ok ? line : `::warning::${line}`);
  }
  console.log(JSON.stringify({ version: r.version, counts: r.report.counts, bytes: r.report.bytes, notes: r.report.notes }, null, 1));
}

const realOf = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && pathToFileURL(realOf(process.argv[1])).href === pathToFileURL(realOf(fileURLToPath(import.meta.url))).href) await main();
