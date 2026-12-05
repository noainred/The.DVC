#!/usr/bin/env node
/**
 * packaging/secfeed-bundle/build.mjs — 보안 자료 꾸러미 **만들기**(받기 · 해석 · 정리 · 압축 — 서명은 하지 않는다 · v3.79).
 *
 *   node packaging/secfeed-bundle/build.mjs --out <폴더> --run <실행 번호> [--prev-base <릴리스 주소>] [--from-dir <표본 폴더>]
 *                                           [--allow-no-prev] [--accept <출처 id,…>]
 *   env(워크플로 workflow_dispatch 입력 — run 안에 `${{ }}` 로 넣지 않고 env 로 넘긴다 · 아래 readCiInputs 가 앵커 정규식으로 검사):
 *     SECFEED_ALLOW_NO_PREV = 'true' | 'false' | ''   · SECFEED_ACCEPT_SOURCES = '' | '<출처 id>[,<출처 id>…]'
 *     SECFEED_RELEASE_ASSETS_STATE = 'listed' | 'no-release' | 'error' | ''  · SECFEED_RELEASE_ASSETS_FILE = <자산 이름 한 줄씩 — 워크플로가 gh 로 받은 것>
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
 * 점검 반영(v3.79 A1 · A2):
 *  - 직전 판은 '없음(포인터 404 — 첫 게시)' 과 '못 읽음(그 밖의 실패 · 검증 실패)' 을 가른다 — **못 읽으면 꾸러미를 내지 않는다**(기준 · 물려받기가
 *    통째로 꺼진 채 게시하지 않게 · 루트 '못 읽음 ≠ 없음'). 사람이 workflow_dispatch 의 allow_no_prev 로 고를 때만 진행한다.
 *    포인터 404 도 **릴리스 자산 목록**으로 다시 본다 — 지난 판 자산(본체 · manifest)이 있으면 '포인터가 지워짐'(--clobber 중 실패)이지 첫 게시가 아니다.
 *    자산 목록이 없거나 못 읽었으면 첫 게시로 보지 않는다(반증 P1).
 *  - 직전 판은 **관대하게** 읽는다(bundleDoc lenient — 서명 · 해시 · 압축 · 머리 틀은 엄격, 틀린 줄 · 항목은 버리고 센다): 받는 쪽 규칙을 좁힌 뒤
 *    어제 판이 새 규칙에 안 맞아도 매일 멈추지 않게(반증 P2). 버린 수는 보고 · ::warning:: 에 남긴다.
 *  - 새 실행 파일 이름은 allow-names.txt(PR)로만 받는다 — accept_sources 는 수량 · 핵심 칸 결측만 면제한다(반증 P3).
 *  - 기준(baseCount · baseFilled · baseAt — 마지막 정상 판의 값)을 출처마다 실어 다음 빌드가 그것과 견준다(물려받기 14일과 함께 풀리지 않는다).
 *    큰 변화는 사람이 workflow_dispatch 의 accept_sources 로만 받아들인다.
 *  - 원격 접속 도구의 **새 실행 파일 이름**(직전 판에 없던 이름)은 allow-names.txt(PR 로 사람이 넣는 허용 목록)에 없으면 싣지 않는다(withheld).
 *  - 실패 사유는 한 줄(제어 문자 · 줄바꿈 제거 · 300자) — 받는 쪽 머리 규칙을 못 지나 꾸러미 전체가 막히지 않게. 줄 상한을 넘는 항목 · 묶음 합계를 넘기는 출처는
 *    그 항목 · 그 출처만 버린다(한 출처의 이상이 꾸러미 전체를 막지 않는다 — 설계 §4-4).
 *  - 미래 시각(lastOkAt · baseAt)은 믿지 않는다(물려받지 않음 · 기준 날짜 버림 — A1-01).
 * 산출물: <out>/secfeed-<판>.json.gz · <out>/secfeed-NOTICE.txt · <out>/build-report.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  versionFor, encodeBody, gzipBody, parseBody, normItem, pointerName, pointerIssue, manifestName, verifyBundle, LIMITS, ITEM_KINDS, BODY_NAME_RE, isBundleVersion,
} from '../../server/src/secfeed/bundleDoc.js';
import { buildSecfeedTrust, SECFEED_KEYS_FILE, RELEASE_KEYS_FILE } from '../../server/src/secfeed/trust.js';
import {
  SOURCES, NOTICES, LICENSE_FILES, ALLOWED_HOSTS, UA, parseSource, parseDenyList, sourceIdOf, sanityIssue, filledOf, cleanText,
  ransomIssue, knownNamesOf, nextKnownNames, filesOf,
} from './sources.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DENY_FILE = path.join(HERE, 'deny-names.txt');
/** 원격 접속 도구의 새 실행 파일 이름을 받아들이는 허용 목록(PR 로 사람이 넣는다 — 점검 A2-02). */
export const ALLOW_FILE = path.join(HERE, 'allow-names.txt');
/** 실패한 출처의 직전 값을 물려 싣는 최대 날 수(마지막으로 받은 날 기준 — §9 S-06). */
export const STALE_MAX_DAYS = 14;
const DAY = 86_400_000;
const KIND_MAX = Object.freeze({ kev: LIMITS.kev, eol: LIMITS.eol, rmm: LIMITS.rmm });
/** 출처 id 목록(쉼표) — 앵커 · 길이 상한. */
const ACCEPT_RE = /^[a-z0-9][a-z0-9-]{0,47}(?:,[a-z0-9][a-z0-9-]{0,47}){0,39}$/;

/** 실패 사유 — 한 줄 · 300자(받는 쪽 머리 규칙: 제어 문자 · 앞뒤 공백 금지). 예외 문구에는 입력 원문 조각(줄바꿈 · 탭)이 실린다(V8 JSON.parse — 점검 A2-01). */
export const reasonLine = (code, msg = '') => cleanText(msg ? `${code} — ${msg}` : code, 300) || code;

/**
 * 워크플로 입력(env) 검사 — 앵커 정규식 · 고정 값만. 틀리면 { error }.
 * @returns {{ allowNoPrev: boolean, accept: Set<string> } | { error: string }}
 */
export function readCiInputs(env = process.env) {
  const anp = String(env.SECFEED_ALLOW_NO_PREV ?? '');
  if (!['', 'true', 'false'].includes(anp)) return { error: 'SECFEED_ALLOW_NO_PREV 는 true · false 만 받습니다' };
  const acc = String(env.SECFEED_ACCEPT_SOURCES ?? '').trim();
  if (acc.length > 2000 || (acc && !ACCEPT_RE.test(acc))) return { error: 'SECFEED_ACCEPT_SOURCES 는 출처 id 를 쉼표로 이은 글이어야 합니다(예: lolrmm,eol-rhel)' };
  const accept = new Set(acc ? acc.split(',') : []);
  const ids = new Set(SOURCES.map((x) => x.id));
  for (const a of accept) if (!ids.has(a)) return { error: `SECFEED_ACCEPT_SOURCES 에 모르는 출처가 있습니다: ${a}` };
  return { allowNoPrev: anp === 'true', accept };
}

/** 릴리스 자산 이름 — 앵커 · 길이 상한(GitHub 자산 이름 모양). */
const ASSET_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,199}$/;
const MANIFEST_ASSET_RE = /^secfeed-(\d{1,9}\.\d{1,9}\.\d{1,9})\.manifest\.json$/;
/**
 * **이 형식 판(FORMAT_V)의** 지난 판 자산(본체 · manifest)이 있는가 — 포인터가 없는데 이것이 있으면 '포인터가 지워짐' 이다.
 * 다른 형식 판의 자산(형식 판을 올릴 때 남는 옛 판)은 세지 않는다 — 새 형식의 첫 게시가 막히지 않게(반증 2회차 Q4).
 */
export const hasBundleAssets = (names) => (names || []).some((n) => {
  const m = BODY_NAME_RE.exec(n) || MANIFEST_ASSET_RE.exec(n);
  return !!m && isBundleVersion(m[1]);
});

/**
 * 워크플로가 넘긴 릴리스 자산 목록(env · 파일)을 엄격하게 읽는다(반증 P1).
 *  state: 'listed'(목록을 읽음 — 파일에 이름) · 'no-release'(릴리스가 없음 — HTTP 404) · 'error'(조회 실패) · ''(주지 않음 — 손 실행).
 * @returns {{ state: 'listed'|'no-release'|'error'|null, names: string[] } | { error: string }}
 */
export function readAssetsInput(env = process.env, readFile = (f) => fs.readFileSync(f, 'utf8')) {
  const st = String(env.SECFEED_RELEASE_ASSETS_STATE ?? '');
  if (!['', 'listed', 'no-release', 'error'].includes(st)) return { error: 'SECFEED_RELEASE_ASSETS_STATE 는 listed · no-release · error 만 받습니다' };
  if (st !== 'listed') return { state: st || null, names: [] };
  const file = String(env.SECFEED_RELEASE_ASSETS_FILE ?? '');
  if (!file) return { error: 'SECFEED_RELEASE_ASSETS_FILE 이 없습니다(state=listed)' };
  let text;
  try { text = readFile(file); } catch (e) { return { error: `릴리스 자산 목록 파일을 읽지 못했습니다(${e?.code || '오류'})` }; }
  if (text.length > 200_000) return { error: '릴리스 자산 목록이 너무 깁니다' };
  const names = [];
  for (const raw of text.split('\n')) {
    const n = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (!n) continue;
    if (!ASSET_RE.test(n)) return { error: '릴리스 자산 목록에 이름 형식이 아닌 줄이 있습니다' };
    names.push(n);
  }
  if (names.length > 1000) return { error: '릴리스 자산이 너무 많습니다' };
  return { state: 'listed', names };
}

/**
 * 직전 판 결과로 진행할지 — 못 읽음(error)은 allowNoPrev 일 때만 진행. 그 밖(ok · none · skip)은 진행.
 * @returns {string} 멈출 사유(빈 글이면 진행)
 */
export function prevGate(prev, { allowNoPrev = false } = {}) {
  if (prev?.status !== 'error') return '';
  if (allowNoPrev) return '';
  return `직전 판을 읽지 못해 꾸러미를 내지 않습니다(${prev.note}) — 기준 · 물려받기 없이 게시하려면 workflow_dispatch 의 allow_no_prev 를 켜세요`;
}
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
 * status: 'ok'(검증됨) · 'none'(첫 게시 — 포인터 404 이고 릴리스에 지난 판 자산이 없음 · 신뢰 키가 아직 없음 — 서명 단계도 게시하지 않는다)
 *         · 'skip'(주소를 주지 않음 — 손 실행 · 시험)
 *         · **'error'(그 밖의 실패 — 받기 · 형식 · 검증 · 포인터가 지워짐 · 자산 목록 없음. 없는 것이 아니라 못 읽은 것이다 — 점검 A1-04 · 반증 P1)**.
 * 읽기는 관대하다(lenient — 반증 P2): 서명 · 해시 · 압축 · 줄 수 · 머리 틀은 엄격, 규칙에 안 맞는 줄 · 항목은 버리고 lenientDropped 에 센다.
 * @param {{ base, trust, get, assets?: { state, names } | null }} o  assets = readAssetsInput 결과(포인터 404 판정용)
 * @returns {Promise<{ doc: object|null, version: string|null, note: string, status: 'ok'|'none'|'skip'|'error', lenientDropped: number }>}
 */
export async function loadPrev({ base, trust, get, assets = null }) {
  const out = (status, note, doc = null, version = null, lenientDropped = 0) => ({ doc, version, note: reasonLine(note), status, lenientDropped });
  if (!base) return out('skip', '직전 판 주소를 주지 않았습니다 — 물려받기 · 기준 비교 없음');
  // 신뢰 키가 없거나 목록에 문제가 있으면 서명 단계도 서명하지 않는다(게시 없음) — 받기 잡은 형식 확인을 위해 계속 돈다
  if (!trust || trust.fatal) return out('none', `꾸러미 신뢰 키 목록에 문제가 있어 직전 판을 검증할 수 없습니다(${(trust?.errors || [])[0] || '모름'}) — 물려받지 않습니다(서명 단계도 서명하지 않습니다)`);
  if (!trust.activeCount) return out('none', '꾸러미 신뢰 키가 아직 없어 직전 판을 검증할 수 없습니다 — 물려받지 않습니다(서명 단계도 서명하지 않습니다)');
  try {
    const pr = await get(`${base}/${pointerName()}`, LIMITS.pointerBytes);
    if (pr.status === 404) {
      // 포인터만 지워졌을 수 있다(--clobber 중 실패) — 릴리스 자산 목록으로 '첫 게시' 를 확인한다(반증 P1)
      if (!assets?.state) return out('error', '포인터가 없습니다(404) — 첫 게시인지 확인할 릴리스 자산 목록이 없어 첫 게시로 보지 않습니다');
      if (assets.state === 'error') return out('error', '포인터가 없고(404) 릴리스 자산 목록도 읽지 못해 첫 게시인지 확인할 수 없습니다');
      if (assets.state === 'listed' && hasBundleAssets(assets.names)) return out('error', '포인터가 없는데(404) 릴리스에 지난 판 자산이 있습니다 — 포인터가 지워졌을 수 있어 첫 게시로 보지 않습니다');
      return out('none', `직전 판이 없습니다(첫 게시 — 포인터 404 · ${assets.state === 'no-release' ? '릴리스 없음' : '릴리스에 지난 판 자산 없음'})`);
    }
    if (!pr.buf) return out('error', `직전 판 포인터를 받지 못했습니다(HTTP ${pr.status})`);
    let pointer;
    try { pointer = JSON.parse(pr.buf.toString('utf8')); } catch { return out('error', '직전 판 포인터가 JSON 이 아닙니다'); }
    const pi = pointerIssue(pointer);
    if (pi) return out('error', `직전 판 포인터 형식 오류 — ${pi}`);
    const mr = await get(`${base}/${manifestName(pointer.version)}`, LIMITS.manifestBytes);
    const br = await get(`${base}/${pointer.body.name}`, pointer.body.size);
    if (!mr.buf || !br.buf) return out('error', `포인터가 가리키는 직전 판 파일이 없습니다(manifest ${mr.status} · 본체 ${br.status})`);
    const v = await verifyBundle({ manifestText: mr.buf.toString('utf8'), body: br.buf, expectVersion: pointer.version }, trust, { lenient: true });
    if (!v.ok) return out('error', `직전 판 검증 실패(${v.code}) — ${v.reason}`);
    const ld = Number.isSafeInteger(v.stats?.lenientDropped) ? v.stats.lenientDropped : 0;
    return out('ok', `직전 판 ${v.version} 검증됨(키 ${v.keyId})${ld ? ` · 지금 규칙에 맞지 않아 버린 줄 ${ld}개` : ''}`, v.doc, v.version, ld);
  } catch (e) {
    return out('error', `직전 판을 받지 못했습니다(${String(e?.message || e).slice(0, 160)})`);
  }
}

/**
 * 받은 항목을 받는 쪽 규칙으로 다시 거른다 — 틀린 항목 · 한 줄 상한(LIMITS.lineChars)을 넘는 항목은 세고 버린다
 * (한 항목 때문에 꾸러미 전체가 막히지 않게 — 짝 없는 서로게이트는 JSON 에서 6자로 늘어난다 · 점검 A2-01).
 */
function normalizeItems(kind, items) {
  const out = []; let bad = 0; let long = 0;
  for (const it of items) {
    const n = normItem({ t: kind, ...it });
    if (n.kind !== kind) { bad++; continue; }
    if (JSON.stringify({ t: kind, ...n.item }).length > LIMITS.lineChars) { long++; continue; }
    out.push(n.item);
  }
  return { items: out, bad: bad + long, long };
}

/** 원격 접속 도구 — 직전 판에 없던 실행 파일 이름은 허용 목록에 있을 때만 싣는다(점검 A2-02). known 이 null 이면(첫 게시) 전부 받는다. */
function withholdNewNames(items, known, allow) {
  if (!known) return { items, withheld: [] };
  const withheld = new Set(); const out = [];
  for (const it of items) {
    const files = [];
    for (const f of it.files || []) {
      if (known.has(f) || allow.has(f)) files.push(f); else withheld.add(f);
    }
    out.push({ ...it, files });
  }
  return { items: out, withheld: [...withheld].sort() };
}

const isoNotFuture = (v, nowMs) => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) && t <= nowMs ? v : null; };

/**
 * 꾸러미 하나를 만든다(순수에 가깝게 — 받기는 get 으로 주입).
 * @param {{ run: number|string, now?: Date, get: (url, max) => Promise<{status, buf}>, prev?: {doc, version, note, status}, deny?: Set<string>,
 *           allow?: Set<string>, accept?: Set<string> }} o
 * @returns {Promise<{ version, gz: Buffer, notice: string, report: object }>}
 */
export async function buildBundle({ run, now = new Date(), get, prev = { doc: null, version: null, note: '', status: 'skip' }, deny = new Set(), allow = new Set(), accept = new Set() }) {
  const version = versionFor({ date: now, run });
  const at = now.toISOString();
  const nowMs = now.getTime();
  const byKind = Object.fromEntries(ITEM_KINDS.map((k) => [k, []]));
  const sources = []; const notes = {}; const withheldAll = {}; const accepted = [];
  const prevSrc = new Map((prev.doc?.sources || []).map((s) => [s.id, s]));
  const prevItems = (srcId, kind) => (prev.doc?.[kind] || []).filter((it) => sourceIdOf(kind, it) === srcId);
  // 직전 판이 '아는' 원격 접속 도구 이름(실린 이름 ∪ 출처의 knownNames — 기한 없이 이어 싣는다 · 반증 2회차 Q1) — 새 이름 판정의 기준.
  // 직전 판이 없으면(첫 게시 · 주소 없음) null = 전부 받음
  const knownNames = prev.doc ? knownNamesOf(prev.doc) : null;
  const pushAll = (kind, items) => { for (const it of items) byKind[kind].push(it); };
  for (const src of SOURCES) {
    let parsed = null; let reason = '';
    try {
      const r = await get(src.url, src.maxBytes);
      if (r.status === 404 || !r.buf) throw Object.assign(new Error(`없음(HTTP ${r.status})`), { code: 'fetch' });
      parsed = parseSource(src, r.buf.toString('utf8'), { deny });
    } catch (e) { reason = reasonLine(e?.code === 'fetch' ? '받기 실패' : '받기 · 해석 실패', String(e?.message || e).slice(0, 400)); }
    const ps = prevSrc.get(src.id);
    // 기준(마지막 정상 판) — 옛 판(기준 칸 없음)은 그 판이 정상이었으면 그 값. 미래 날짜는 버린다(A1-01)
    const baseCount = Number.isSafeInteger(ps?.baseCount) ? ps.baseCount : (ps?.ok && Number.isSafeInteger(ps.count) ? ps.count : null);
    const baseFilled = Number.isSafeInteger(ps?.baseFilled) ? ps.baseFilled : (ps?.ok && Number.isSafeInteger(ps.filled) ? ps.filled : null);
    const baseAt = isoNotFuture(ps?.baseAt ?? (ps?.ok ? ps.lastOkAt : null), nowMs);
    const isAccepted = accept.has(src.id);
    let items = []; let dropped = 0; let droppedParts = 0; let filled = null; let withheld = [];
    if (parsed) {
      const n = normalizeItems(src.kind, parsed.items);
      items = n.items;
      dropped = Math.min(1_000_000, parsed.dropped + n.bad);
      droppedParts = Math.min(1_000_000, Number.isSafeInteger(parsed.droppedParts) ? parsed.droppedParts : 0);
      if (parsed.notes) notes[src.id] = { ...parsed.notes, ...(n.long ? { longItems: n.long } : {}) };
      else if (n.long) notes[src.id] = { longItems: n.long };
      // 새 이름은 허용 목록(PR)으로만 — accept_sources 는 수량 · 결측만 면제한다(반증 P3)
      const filledRaw = filledOf(src.kind, items);
      if (src.kind === 'rmm') {
        const w = withholdNewNames(items, knownNames, allow);
        items = w.items; withheld = w.withheld;
      }
      filled = filledOf(src.kind, items);
      if (items.length > KIND_MAX[src.kind]) reason = `항목 수(${items.length})가 받는 쪽 상한(${KIND_MAX[src.kind]})을 넘습니다`;
      else if (byKind[src.kind].length + items.length > KIND_MAX[src.kind]) reason = `${src.kind} 묶음 합계(${byKind[src.kind].length + items.length})가 받는 쪽 상한(${KIND_MAX[src.kind]})을 넘습니다`;
      else {
        reason = sanityIssue(src, items.length, baseCount, { filled, baseFilled, accepted: isAccepted });
        // 핵심 칸 실패가 **보류 때문**이면(보류 전 수로는 통과) 사유는 허용 목록 PR 을 가리킨다 — accept_sources 로는 풀리지 않는다(반증 2회차 Q1)
        if (reason && withheld.length && !sanityIssue(src, items.length, baseCount, { filled: filledRaw, baseFilled, accepted: isAccepted })) {
          reason = `새 실행 파일 이름 ${withheld.length}개를 허용 목록에 없어 보류했더니 핵심 칸(실행 파일 이름)이 기준보다 줄었습니다(${baseFilled ?? '—'} → ${filled}) — 이름을 확인해 packaging/secfeed-bundle/allow-names.txt 에 PR 로 넣으세요(accept_sources 로는 풀리지 않습니다)`;
        }
        if (!reason && src.kind === 'kev' && !isAccepted) reason = ransomIssue(items, parsed.recognized);
      }
      if (isAccepted && !reason) accepted.push(src.id);
    }
    if (withheld.length) withheldAll[src.id] = withheld;
    const base = { id: src.id, name: src.name, home: src.home, license: src.license };
    if (!reason) {
      sources.push({
        ...base, ok: true, fetchedAt: at, lastOkAt: at, count: items.length, dropped, droppedParts, filled,
        baseCount: items.length, baseFilled: filled, baseAt: at, withheld: withheld.length,
        ...(src.kind === 'rmm' ? { knownNames: nextKnownNames(knownNames, filesOf(items)) } : {}),
        upstream: parsed.upstream || null, stale: false, reason: null,
      });
      pushAll(src.kind, items);
      continue;
    }
    // 실패 — 직전 판의 그 출처 값을 물려받을 수 있는가(검증된 직전 판 · 마지막으로 받은 날이 기한 안 · 미래가 아님)
    const lastOk = ps?.lastOkAt ? Date.parse(ps.lastOkAt) : NaN;
    const fresh = Number.isFinite(lastOk) && lastOk <= nowMs && nowMs - lastOk <= STALE_MAX_DAYS * DAY;
    let inherited = fresh ? prevItems(src.id, src.kind) : [];
    if (inherited.length && byKind[src.kind].length + inherited.length > KIND_MAX[src.kind]) {
      inherited = [];
      reason = `${reason} · 물려받으면 ${src.kind} 묶음 합계가 상한을 넘어 물려받지 않습니다`;
    }
    sources.push({
      ...base, ok: false, fetchedAt: at, lastOkAt: fresh || !Number.isFinite(lastOk) || lastOk <= nowMs ? (ps?.lastOkAt || null) : null,
      count: inherited.length, dropped, droppedParts, filled: inherited.length ? filledOf(src.kind, inherited) : null,
      baseCount, baseFilled, baseAt: baseCount == null && baseFilled == null ? null : baseAt, withheld: withheld.length,
      // 아는 이름은 실패해도 기한 없이 이어 싣는다(물려받은 항목의 이름은 이미 직전 판의 이름이다)
      ...(src.kind === 'rmm' ? { knownNames: nextKnownNames(knownNames, []) } : {}),
      upstream: inherited.length ? (ps?.upstream || null) : null, stale: inherited.length > 0, reason: reasonLine(reason),
    });
    pushAll(src.kind, inherited);
  }
  if (!sources.some((s) => s.ok)) {
    const e = new Error(reasonLine('모든 출처를 받지 못했습니다 — 꾸러미를 내지 않습니다', sources.map((s) => `${s.id}: ${s.reason}`).join(' / ').slice(0, 600)));
    e.code = 'all-failed'; e.sources = sources;
    throw e;
  }
  if (sources.length > LIMITS.sources) throw Object.assign(new Error(`출처 수(${sources.length})가 받는 쪽 상한(${LIMITS.sources})을 넘습니다 — sources.mjs 를 줄이거나 형식 판을 올리세요`), { code: 'too-many-sources' });
  const doc = { version, builtAt: at, sources, notices: NOTICES.map((n) => ({ ...n })), ...byKind };
  let text = encodeBody(doc);
  // 머리 줄 상한 — 넘으면 실패 사유를 줄여 다시(그래도 넘으면 원인을 밝히고 멈춘다)
  const headLen = () => text.slice(0, text.indexOf('\n')).length;
  if (headLen() > LIMITS.headChars) {
    for (const x of sources) if (x.reason) x.reason = reasonLine(x.reason.slice(0, 80));
    text = encodeBody(doc);
    if (headLen() > LIMITS.headChars) throw Object.assign(new Error(`머리 줄(${headLen()}자)이 받는 쪽 상한(${LIMITS.headChars}자)보다 깁니다 — 출처 수를 줄이세요`), { code: 'head-too-big' });
  }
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
    } catch (e) { parts.push(`(받지 못했습니다 — ${reasonLine(String(e?.message || e).slice(0, 120))} · 위 주소에서 확인하세요)`); }
    parts.push('');
  }
  const report = {
    version, builtAt: at,
    counts: self.stats, bytes: { gz: gz.length, text: Buffer.byteLength(text) },
    sources: sources.map(({ id, ok, count, dropped, droppedParts, filled, baseCount, baseFilled, baseAt, withheld, stale, lastOkAt, upstream, reason }) => ({ id, ok, count, dropped, droppedParts, filled, baseCount, baseFilled, baseAt, withheld, stale, lastOkAt, upstream, reason })),
    prev: { version: prev.version, status: prev.status || null, note: prev.note, lenientDropped: prev.lenientDropped || 0 },
    withheldNames: withheldAll,
    newNamesCheck: knownNames ? 'on' : 'off(직전 판 없음 — 첫 게시는 이름을 전부 받는다)',
    accepted,
    notes,
  };
  return { version, gz, notice: `${parts.join('\n')}\n`, report };
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--out', '--run', '--prev-base', '--from-dir', '--accept'].includes(a)) { o[a.slice(2)] = argv[i + 1]; i++; } else if (a === '--allow-no-prev') o['allow-no-prev'] = true; else o.unknown = a;
  }
  return o;
}

/** 주소 끝 '/' 를 뗀다(반복문 — 끝 빗금 반복 정규식은 루트 규칙이 막는다). */
export function trimSlashes(u) { let s = String(u || ''); while (s.endsWith('/')) s = s.slice(0, -1); return s; }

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
    console.error('사용법: node packaging/secfeed-bundle/build.mjs --out <폴더> --run <실행 번호> [--prev-base <릴리스 주소>] [--from-dir <표본 폴더>] [--allow-no-prev] [--accept <출처 id,…>]');
    process.exit(2);
  }
  // 워크플로 입력(env) + 명령 줄 — 둘 다 같은 검사
  const ci = readCiInputs({ SECFEED_ALLOW_NO_PREV: o['allow-no-prev'] ? 'true' : (process.env.SECFEED_ALLOW_NO_PREV ?? ''), SECFEED_ACCEPT_SOURCES: o.accept ?? (process.env.SECFEED_ACCEPT_SOURCES ?? '') });
  if (ci.error) { console.log(`::error::${ci.error}`); process.exit(2); }
  const assets = readAssetsInput(process.env);
  if (assets.error) { console.log(`::error::${assets.error}`); process.exit(2); }
  const deny = parseDenyList(fs.readFileSync(DENY_FILE, 'utf8'));
  const allow = parseDenyList(fs.readFileSync(ALLOW_FILE, 'utf8'));
  const get = o['from-dir'] ? dirGetter(o['from-dir']) : (url, max) => fetchBytes(url, max);
  let trust = null;
  try { trust = repoSecfeedTrust(); } catch (e) { console.log(`::warning::${reasonLine('꾸러미 신뢰 키 목록을 읽지 못했습니다', e.message)}`); }
  const prev = await loadPrev({ base: trimSlashes(o['prev-base']), trust, get: (url, max) => fetchBytes(url, max), assets });
  console.log(`직전 판(${prev.status}): ${prev.note}`);
  if (prev.lenientDropped) console.log(`::warning::직전 판에서 지금 받는 쪽 규칙에 맞지 않는 줄 ${prev.lenientDropped}개를 버리고 읽었습니다(규칙을 좁힌 뒤라면 정상 — 그 항목은 기준 · 물려받기에서 빠집니다)`);
  const stop = prevGate(prev, { allowNoPrev: ci.allowNoPrev });
  if (stop) { console.log(`::error::${stop}`); process.exit(1); }
  if (prev.status === 'error') console.log(`::warning::직전 판을 읽지 못했지만 allow_no_prev 로 진행합니다 — 기준 비교 · 물려받기 · 새 이름 확인이 꺼진 판입니다`);
  if (ci.accept.size) console.log(`::warning::accept_sources 로 수량 · 핵심 칸 기준 비교를 건너뜁니다(새 이름은 allow-names.txt 로만): ${[...ci.accept].join(', ')}`);
  let r;
  try { r = await buildBundle({ run: o.run, get, prev, deny, allow, accept: ci.accept }); } catch (e) {
    console.log(`::error::${reasonLine(String(e?.message || e))}`);
    process.exit(1);
  }
  fs.mkdirSync(o.out, { recursive: true });
  fs.writeFileSync(path.join(o.out, `secfeed-${r.version}.json.gz`), r.gz);
  fs.writeFileSync(path.join(o.out, 'secfeed-NOTICE.txt'), r.notice);
  fs.writeFileSync(path.join(o.out, 'build-report.json'), `${JSON.stringify(r.report, null, 2)}\n`);
  for (const s of r.report.sources) {
    const line = `${s.id}: ${s.ok ? '받음' : (s.stale ? '받지 못함 — 직전 값 물려받음' : '받지 못함')} · ${s.count}건 · 버림 ${s.dropped} · 버린 조각 ${s.droppedParts} · 핵심 칸 ${s.filled ?? '—'}(기준 ${s.baseFilled ?? '—'})${s.withheld ? ` · 새 이름 보류 ${s.withheld}` : ''}${s.reason ? ` · ${s.reason}` : ''}`;
    console.log(s.ok ? line : `::warning::${line}`);
  }
  for (const [id, names] of Object.entries(r.report.withheldNames)) {
    // 이름은 FILE_NAME_RE 를 지난 소문자 글이다(줄바꿈 없음) — 허용하려면 allow-names.txt 에 PR 로
    console.log(`::warning::${id}: 직전 판에 없던 실행 파일 이름 ${names.length}개를 싣지 않았습니다(allow-names.txt 에 넣어야 실립니다): ${names.slice(0, 50).join(', ')}${names.length > 50 ? ' …' : ''}`);
  }
  console.log(JSON.stringify({ version: r.version, counts: r.report.counts, bytes: r.report.bytes, newNamesCheck: r.report.newNamesCheck, accepted: r.report.accepted, notes: r.report.notes }, null, 1));
}

const realOf = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && pathToFileURL(realOf(process.argv[1])).href === pathToFileURL(realOf(fileURLToPath(import.meta.url))).href) await main();
