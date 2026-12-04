/**
 * packaging/secfeed-bundle/sources.mjs — 보안 자료 꾸러미의 **출처 목록과 해석기**(순수 · v3.79 · 설계 docs/design/secfeed-bundle/README.md §8).
 *
 * 출처는 **형식 · 이용 조건을 실제로 받아 확인한 세 곳**만(사용자 결정 4 — 2026-12-04):
 *   ① CISA KEV — cisagov/kev-data(CC0 1.0 · cisa.gov 원본의 공식 거울)
 *   ② endoflife.date — 제품별 Markdown 머리의 YAML(MIT · 사람이 제조사 문서를 보고 적은 값 — 정확성 보증 없음)
 *   ③ LOLRMM — 원격 접속 도구 목록 묶음 JSON(Apache-2.0)
 * 주소는 전부 GitHub(raw) — 2026-12-04 이 실행 환경에서 cisa.gov · endoflife.date · lolrmm.io 는 막혔고 GitHub 경유만 받았다.
 *
 * 규칙(되돌리지 말 것):
 *  - **받기만 한다**: 고정 주소 · 일반 User-Agent 뿐 — 질의 인자 · 헤더에 우리 환경 정보(서버 이름 · 판 · 주소 · 해시)를 싣지 않는다.
 *  - 해석기는 **아는 칸만** 꺼낸다. 필수 칸이 틀린 항목은 버리고 센다(dropped — 조용히 사라지지 않게). 글은 공백을 한 칸으로 · 상한에서 자른다.
 *  - 링크는 https 만(KEV 메모의 http 링크는 버리고 센다 — §9 S-13).
 *  - 실행 파일 이름은 소문자 고정 문자열만(와일드카드 · 경로 버림) + **거부 목록**(deny-names.txt — OS 기본 · 너무 일반적인 이름. 2026-12-04 실측:
 *    LOLRMM 묶음에 'svchost.exe' 가 실려 있었다 — 그대로 쓰면 전 법인 오탐이다 · §9 S-09).
 *  - YAML 은 해석기 라이브러리 없이 **releases 목록의 'key: 값' 줄만** 읽는다(앵커 · 별칭 · 여러 줄 값은 읽지 않는다 — §9 S-14). 파일 크기는 받을 때 자른다.
 *    줄 끝 CR 은 하나 떼고, 목록 들여쓰기는 releases 아래 첫 '- ' 에서 잰다(0 · 2 · 4칸 모두 유효한 YAML — 점검 A2-10).
 *  - 첫 글자 BOM 은 뗀다(JSON.parse 는 BOM 을 건너뛰지 않는다 — 점검 A2-01).
 *  - 해석기는 항목 말고도 **버린 조각 수(droppedParts — http 링크 · 거부 · 와일드카드 · 경로 이름)** 와 핵심 칸 판정 재료를 돌려준다(점검 A2-05 · A2-09).
 */
import { isCalendarDate, isHttpsUrl, FILE_NAME_RE, LIMITS } from '../../server/src/secfeed/bundleDoc.js';

const RAW = 'https://raw.githubusercontent.com';
export const UA = 'secfeed-bundle-builder';
/** 받은 응답의 마지막 주소가 이 호스트일 때만 쓴다(리다이렉트로 다른 곳에서 받지 않게). */
export const ALLOWED_HOSTS = Object.freeze(['raw.githubusercontent.com', 'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);

/** endoflife.date 제품(파일 이름) — OS 보안 점검의 수명 판정(Linux · Windows Server)과 화면(ESXi · vCenter)이 쓴다. */
export const EOL_PRODUCTS = Object.freeze(['rhel', 'centos', 'rocky-linux', 'almalinux', 'oracle-linux', 'ubuntu', 'debian', 'sles', 'windows-server', 'vmware-esxi', 'vmware-vcenter']);

/** 출처 정의. maxBytes = 받을 때 자르는 상한(실측의 약 4배 이상). floor = 직전 판이 없을 때의 최소 항목 수(형식이 바뀌어 0건이 되는 것을 잡는다). */
export const SOURCES = Object.freeze([
  {
    id: 'cisa-kev', kind: 'kev', name: 'CISA Known Exploited Vulnerabilities', license: 'CC0-1.0',
    home: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog',
    url: `${RAW}/cisagov/kev-data/develop/known_exploited_vulnerabilities.json`, maxBytes: 8 * 1024 * 1024, floor: 500,
  },
  ...EOL_PRODUCTS.map((p) => ({
    id: `eol-${p}`, kind: 'eol', product: p, name: `endoflife.date · ${p}`, license: 'MIT',
    home: `https://endoflife.date/${p}`,
    url: `${RAW}/endoflife-date/endoflife.date/master/products/${p}.md`, maxBytes: 256 * 1024, floor: 1,
  })),
  {
    id: 'lolrmm', kind: 'rmm', name: 'LOLRMM', license: 'Apache-2.0',
    home: 'https://lolrmm.io',
    url: `${RAW}/magicsword-io/LOLRMM/main/website/public/api/rmm_tools.json`, maxBytes: 16 * 1024 * 1024, floor: 50,
  },
]);

/** 고지(머리의 notices — 짧은 글 · 전문은 NOTICE 파일). */
export const NOTICES = Object.freeze([
  { source: 'cisa-kev', license: 'CC0-1.0', text: 'CISA Known Exploited Vulnerabilities Catalog — CC0 1.0. 메모의 제3자 링크는 그 사이트의 조건을 따른다. CISA 로고 · DHS 인장을 쓰지 않으며 CISA · DHS 의 보증이 아니다.' },
  { source: 'endoflife', license: 'MIT', text: 'endoflife.date — Copyright (c) 2020 endoflife.date contributors. MIT License(전문은 secfeed-NOTICE.txt). 날짜는 제조사 문서를 옮긴 값이며 정확성을 보증하지 않는다.' },
  { source: 'lolrmm', license: 'Apache-2.0', text: 'LOLRMM (magicsword-io/LOLRMM) — Apache License 2.0(전문은 secfeed-NOTICE.txt). 도구 이름 · 실행 파일 이름만 옮겼다.' },
]);
/** NOTICE 파일에 전문을 싣는 라이선스 파일. */
export const LICENSE_FILES = Object.freeze([
  { source: 'cisa-kev', url: `${RAW}/cisagov/kev-data/develop/LICENSE` },
  { source: 'endoflife', url: `${RAW}/endoflife-date/endoflife.date/master/LICENSE` },
  { source: 'lolrmm', url: `${RAW}/magicsword-io/LOLRMM/main/LICENSE` },
]);

/* ───────── 글 다듬기 ───────── */

/** 첫 글자 BOM(U+FEFF) 하나를 뗀다 — 정규식 없이. */
export const stripBom = (t) => { const s = String(t ?? ''); return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s; };

/**
 * 주소 끝의 문장부호(`) , . ; " ' >`)를 뗀다 — 반복문(끝 문장부호 반복 정규식 금지 · 루트 규칙). 괄호가 짝이 맞는 ')' 는 남긴다(위키 주소 등).
 * 2026-12-04 실측: KEV 메모에 `…/CVE-2026-41940"` 처럼 끝 따옴표가 붙은 주소가 2개 있었다.
 */
export function trimUrlTail(u) {
  let s = String(u ?? '');
  for (let guard = 0; guard < 16 && s.length; guard++) {
    const c = s[s.length - 1];
    if (c === ',' || c === '.' || c === ';' || c === '"' || c === "'" || c === '>') { s = s.slice(0, -1); continue; }
    if (c === ')') {
      let open = 0; let close = 0;
      for (const ch of s) { if (ch === '(') open++; else if (ch === ')') close++; }
      if (close > open) { s = s.slice(0, -1); continue; }
    }
    break;
  }
  return s;
}

/** 글 — 제어 문자 · 공백 묶음을 한 칸으로 · 앞뒤 공백 제거 · 상한에서 자름(넘치면 '…'). 비면 null. */
export function cleanText(v, max) {
  if (typeof v !== 'string') return null;
  // 길이를 먼저 자른다(상한의 4배) — 아래 치환이 큰 입력을 오래 붙잡지 않게
  const s = v.slice(0, max * 4).replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/* ───────── ① KEV ───────── */

/** 조각 하나에서 https 주소를 모두 꺼낸다 — 공백 · 다음 주소 시작에서 끊고 끝 문장부호를 뗀다(점검 A2-08). */
function urlsInPart(part) {
  const lower = part.toLowerCase();
  const out = [];
  let pos = 0;
  for (let guard = 0; guard < 64; guard++) {
    const hs = lower.indexOf('https://', pos);
    if (hs < 0) break;
    let end = part.length;
    for (let i = hs + 8; i < part.length; i++) {
      const ch = part.charCodeAt(i);
      if (ch <= 0x20 || ch === 0x7f) { end = i; break; }
      if (lower.startsWith('https://', i) || lower.startsWith('http://', i)) { end = i; break; }
    }
    out.push(trimUrlTail(part.slice(hs, end)));
    pos = end;
  }
  return out;
}

/**
 * @returns {{ items: object[], dropped: number, droppedParts: number, upstream: string|null, notes: object, recognized: Set<string> }}
 *   recognized = 랜섬웨어 칸을 알아본(Known · Unknown 글) 항목의 CVE — ransomIssue 가 쓴다(칸 타입이 바뀌면 조용히 전부 'unknown' 이 되던 것 — 점검 A2-05).
 */
export function parseKev(text) {
  const doc = JSON.parse(stripBom(text));
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.vulnerabilities)) throw new Error('KEV 형식이 아닙니다(vulnerabilities 배열 없음)');
  const items = []; let dropped = 0; let httpRefs = 0; let refsOver = 0; let badRefs = 0; const seen = new Set(); const recognized = new Set();
  for (const v of doc.vulnerabilities) {
    if (!v || typeof v !== 'object') { dropped++; continue; }
    const cve = typeof v.cveID === 'string' ? v.cveID.trim().toUpperCase() : '';
    const added = typeof v.dateAdded === 'string' ? v.dateAdded.trim() : '';
    const vendor = cleanText(v.vendorProject, 300); const product = cleanText(v.product, 300); const name = cleanText(v.vulnerabilityName, 300);
    if (!/^CVE-\d{4}-\d{4,7}$/.test(cve) || !isCalendarDate(added) || !vendor || !product || !name || seen.has(cve)) { dropped++; continue; }
    seen.add(cve);
    const due = typeof v.dueDate === 'string' && isCalendarDate(v.dueDate.trim()) ? v.dueDate.trim() : null;
    const refs = [];
    // 메모 = ' ; ' 로 이은 조각 — 조각에 이름표가 붙기도 하고('BOD 26-04: https://…') 쉼표 · 괄호로 주소 여럿을 잇기도 한다. 조각 안의 https 주소를 모두 꺼낸다.
    for (const part of String(typeof v.notes === 'string' ? v.notes : '').slice(0, 8000).split(';')) {
      httpRefs += part.toLowerCase().split('http://').length - 1;   // http 링크는 버리고 센다(§9 S-13)
      for (const u of urlsInPart(part)) {
        if (!isHttpsUrl(u)) { badRefs++; continue; }
        if (refs.includes(u)) continue;
        if (refs.length >= 8) { refsOver++; continue; }
        refs.push(u);
      }
    }
    const rw = typeof v.knownRansomwareCampaignUse === 'string' ? v.knownRansomwareCampaignUse.trim().toLowerCase() : '';
    if (rw === 'known' || rw === 'unknown') recognized.add(cve);
    items.push({
      cve, vendor, product, name, added, due,
      ransomware: rw === 'known' ? 'known' : 'unknown',
      desc: cleanText(v.shortDescription, 2000), action: cleanText(v.requiredAction, 2000), refs,
    });
  }
  const up = typeof doc.catalogVersion === 'string' && /^[A-Za-z0-9][A-Za-z0-9 ._:+-]{0,63}$/.test(doc.catalogVersion) ? doc.catalogVersion : null;
  return { items, dropped, droppedParts: httpRefs + badRefs + refsOver, upstream: up, recognized, notes: { httpRefsDropped: httpRefs, badRefsDropped: badRefs, refsOverLimit: refsOver, ransomUnrecognized: items.length - recognized.size } };
}

/* ───────── ② endoflife.date ───────── */

/** 'key: 값' 의 값 — 따옴표 글 · 날짜 · 참거짓 · 그 밖은 글(줄 끝 주석 제거). 여러 줄 · 목록 · 앵커는 null. */
export function yamlScalar(raw) {
  const r = String(raw ?? '');
  if (r.length > 600) return null;   // 길이를 먼저 본다(아래 탐색이 긴 줄을 붙잡지 않게)
  let s = r.trim();
  if (!s) return null;
  const hash = s.search(/\s#/);   // 줄 끝 주석(따옴표 밖이라고 보장하지 않는다 — 아래 따옴표 처리는 닫는 따옴표까지만 본다)
  if (s[0] === '"') {
    const end = s.indexOf('"', 1);
    if (end < 0) return null;
    const q = s.slice(1, end);
    // 이스케이프가 든 글은 읽지 않는다(endoflife 파일은 단순 글이다 — 못 읽으면 버림)
    return q.includes('\\') ? null : q;
  }
  if (s[0] === "'") {
    // 홑따옴표 글 — '' 는 ' 하나(YAML 규칙 · 점검 A2-10)
    let out = '';
    for (let i = 1; i < s.length; i++) {
      if (s[i] !== "'") { out += s[i]; continue; }
      if (s[i + 1] === "'") { out += "'"; i++; continue; }
      return out;
    }
    return null;   // 닫는 따옴표 없음
  }
  if (/^[&*|>[{!]/.test(s)) return null;   // 앵커 · 별칭 · 여러 줄 · 흐름 목록 — 읽지 않는다
  if (hash >= 0) s = s.slice(0, hash).trim();
  if (s === 'true') return true;
  if (s === 'false') return false;
  return s;
}

/**
 * 제품 파일(Markdown 머리 YAML)에서 releases 목록만 읽는다.
 * @returns {{ items: object[], dropped: number, upstream: null }}
 */
export function parseEolMd(text, product) {
  // 줄 끝 CR 하나를 뗀다(CRLF 파일 — 점검 A2-10)
  const lines = stripBom(text).split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (lines[0].trim() !== '---') throw new Error('머리(---)가 없습니다');
  let end = lines.indexOf('---', 1);
  if (end < 0) end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (end < 0) throw new Error('머리 끝(---)이 없습니다');
  const head = lines.slice(1, end);
  const top = {}; const rels = []; let inRel = false; let cur = null; let listIndent = -1; let tabLines = 0;
  for (const line of head) {
    if (line.length > 1000 || !line.trim() || /^\s*#/.test(line)) continue;   // 긴 줄은 읽지 않는다(아래 정규식에 넘기기 전에)
    let indent = 0;
    while (indent < line.length && line[indent] === ' ') indent++;
    if (line[indent] === '\t') { tabLines++; continue; }   // YAML 은 탭 들여쓰기를 허용하지 않는다 — 읽지 않고 센다
    const body = line.slice(indent);
    // releases 목록 항목 — 들여쓰기는 첫 '- ' 에서 잰다(0 · 2 · 4칸)
    if (inRel && body.startsWith('- ') && (listIndent < 0 || indent === listIndent)) {
      if (listIndent < 0) listIndent = indent;
      const item = /^- ([A-Za-z][A-Za-z0-9_]{0,40}):[ ]*(.*)$/.exec(body);
      cur = item ? { [item[1]]: yamlScalar(item[2]) } : null;
      if (cur) rels.push(cur);
      continue;
    }
    if (indent === 0) {
      inRel = /^releases:[ ]*$/.test(line);
      const m = /^([A-Za-z][A-Za-z0-9_]{0,40}):[ ]*(.*)$/.exec(line);
      if (m && !inRel) top[m[1]] = yamlScalar(m[2]);
      cur = null; listIndent = -1;
      continue;
    }
    if (!inRel || !cur || indent !== listIndent + 2) continue;   // 더 깊은 칸(중첩)은 읽지 않는다
    const kv = /^([A-Za-z][A-Za-z0-9_]{0,40}):[ ]*(.*)$/.exec(body);
    if (kv && !Object.hasOwn(cur, kv[1])) cur[kv[1]] = yamlScalar(kv[2]);
  }
  if (!rels.length) throw new Error('releases 목록이 없습니다');
  const items = []; let dropped = 0; const seen = new Set();
  const dateOrBool = (v) => (typeof v === 'boolean' || (typeof v === 'string' && isCalendarDate(v)) ? v : null);
  for (const r of rels) {
    const cycle = r.releaseCycle == null ? '' : String(r.releaseCycle).trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(cycle) || seen.has(cycle)) { dropped++; continue; }
    seen.add(cycle);
    let label = typeof r.releaseLabel === 'string' ? r.releaseLabel : (typeof top.releaseLabel === 'string' ? top.releaseLabel : null);
    if (label) {
      label = label.replace(/__RELEASE_CYCLE__/g, cycle).replace(/__CODENAME__/g, typeof r.codename === 'string' ? r.codename : '');
      label = /__|[<>]/.test(label) ? null : cleanText(label, 120);
    }
    const latest = r.latest == null ? null : cleanText(String(r.latest), 64);
    items.push({
      product, cycle, label: label || null,
      released: typeof r.releaseDate === 'string' && isCalendarDate(r.releaseDate) ? r.releaseDate : null,
      activeEnd: dateOrBool(r.eoas), eol: dateOrBool(r.eol),
      lts: typeof r.lts === 'boolean' ? r.lts : null,
      latest: latest && /^[A-Za-z0-9][A-Za-z0-9 ._+()-]{0,63}$/.test(latest) ? latest : null,
      ref: isHttpsUrl(r.link) ? r.link : null,
    });
  }
  return { items, dropped, droppedParts: 0, upstream: null, notes: tabLines ? { tabLines } : undefined };
}

/* ───────── ③ LOLRMM ───────── */

/** 이름 목록 글(한 줄 한 이름 · # 주석 — 거부 목록 deny-names.txt · 허용 목록 allow-names.txt) → Set(소문자). */
export function parseDenyList(text) {
  const out = new Set();
  for (const l of String(text).split('\n')) {
    const h = l.indexOf('#');
    const s = (h >= 0 ? l.slice(0, h) : l).trim().toLowerCase();
    if (s) out.add(s);
  }
  return out;
}
export const parseNameList = parseDenyList;

/**
 * @returns {{ items: object[], dropped: number, droppedParts: number, upstream: null, notes: { deniedNames: string[], badNames: number } }}
 */
export function parseRmm(text, deny = new Set()) {
  const doc = JSON.parse(stripBom(text));
  if (!Array.isArray(doc)) throw new Error('LOLRMM 형식이 아닙니다(배열 아님)');
  const items = []; let dropped = 0; let badNames = 0; let deniedCount = 0; const denied = new Set(); const seen = new Set();
  for (const t of doc) {
    if (!t || typeof t !== 'object') { dropped++; continue; }
    const name = cleanText(t.Name, 120);
    const category = t.Category === 'RMM' || t.Category === 'RAT' ? t.Category : null;
    if (!name || !category || seen.has(name.toLowerCase())) { dropped++; continue; }
    seen.add(name.toLowerCase());
    const pm = t.Details && typeof t.Details === 'object' ? t.Details.PEMetadata : null;
    const metas = Array.isArray(pm) ? pm : (pm && typeof pm === 'object' ? [pm] : []);
    const files = [];
    for (const m of metas.slice(0, 200)) {
      if (!m || typeof m !== 'object') continue;
      for (const k of ['Filename', 'OriginalFileName']) {
        const raw = typeof m[k] === 'string' ? m[k].trim().toLowerCase() : '';
        if (!raw) continue;
        if (raw.length > 100 || !FILE_NAME_RE.test(raw)) { badNames++; continue; }   // 와일드카드 · 경로 · 이상한 글자
        if (deny.has(raw)) { denied.add(raw); deniedCount++; continue; }
        if (!files.includes(raw) && files.length < 40) files.push(raw);
      }
    }
    items.push({ name, category, files });
  }
  return { items, dropped, droppedParts: badNames + deniedCount, upstream: null, notes: { deniedNames: [...denied].sort(), badNames } };
}

/** 출처 하나를 해석한다(종류에 맞는 해석기). */
export function parseSource(src, text, { deny } = {}) {
  if (src.kind === 'kev') return parseKev(text);
  if (src.kind === 'eol') return parseEolMd(text, src.product);
  if (src.kind === 'rmm') return parseRmm(text, deny);
  throw new Error(`모르는 출처 종류: ${src.kind}`);
}

/** 항목 → 그 항목을 낸 출처 id(물려받기 · 급감 판정에 쓴다). */
export function sourceIdOf(kind, item) {
  if (kind === 'kev') return 'cisa-kev';
  if (kind === 'eol') return `eol-${item.product}`;
  if (kind === 'rmm') return 'lolrmm';
  return null;
}

/**
 * 기준과 견준 판정(급감 · 급증 · 핵심 칸 결측 — §9 S-09 · 점검 A2-03 · A2-05).
 * 기준(baseCount · baseFilled)은 **마지막으로 정상이던 판의 값**이다(실패 · 물려받기가 이어져도 그대로 — 14일이 지나도 풀리지 않는다).
 * 기준이 없으면(첫 게시) 최소 수(floor)와 '핵심 칸이 하나라도 있는가' 만 본다. accepted 면 기준 비교를 건너뛴다(사람이 workflow_dispatch 로 받아들임).
 * @param {{ filled?: number|null, baseFilled?: number|null, accepted?: boolean }} [o]
 * @returns {string} 실패 사유(빈 글이면 통과)
 */
export function sanityIssue(src, count, baseCount, { filled = null, baseFilled = null, accepted = false } = {}) {
  if (!Number.isFinite(count) || count < 0) return '항목 수를 세지 못했습니다';
  const label = FILLED_LABEL[src.kind] || '핵심 칸';
  if (!accepted && Number.isFinite(baseCount) && baseCount >= RATIO_MIN_BASE) {
    if (count < baseCount * 0.5) return `항목 수가 기준(마지막 정상 판)의 절반 아래로 줄었습니다(${baseCount} → ${count}) — 출처 형식이 바뀌었을 수 있습니다(받아들이려면 workflow_dispatch accept_sources)`;
    if (count > baseCount * 3) return `항목 수가 기준(마지막 정상 판)의 3배를 넘었습니다(${baseCount} → ${count}) — 확인 전에는 싣지 않습니다(받아들이려면 workflow_dispatch accept_sources)`;
  }
  if (!accepted && Number.isFinite(filled) && Number.isFinite(baseFilled) && baseFilled >= RATIO_MIN_BASE && filled < baseFilled * 0.5) {
    return `핵심 칸(${label})이 채워진 수가 기준의 절반 아래로 줄었습니다(${baseFilled} → ${filled}) — 출처 칸 이름이 바뀌었을 수 있습니다(받아들이려면 workflow_dispatch accept_sources)`;
  }
  const floor = src.floor || 1;
  if (count < floor) return `항목 수(${count})가 최소(${floor})보다 적습니다 — 출처 형식이 바뀌었을 수 있습니다`;
  if (Number.isFinite(filled) && count > 0 && filled < 1) return `핵심 칸(${label})이 채워진 항목이 없습니다 — 출처 형식이 바뀌었을 수 있습니다`;
  return '';
}

/**
 * 비율 규칙(절반 미만 · 3배 초과)을 적용하는 가장 작은 기준(반증 P4 — 예전 20 은 배포판 수명 표 대부분(rhel 7 · centos 4 · debian 18 …)을 비교 밖에 두었다).
 * 4 이상이면 '절반 미만' 은 기준의 반 넘게(4 → 1) 잃은 것이고 '3배 초과' 는 4 → 13 이다 — 제조사 판이 한두 개 늘거나 주는 정상 변화로는 닿지 않는다.
 * 4 미만(1 ~ 3 — rocky-linux · almalinux 3)은 판 하나만 바뀌어도 비율이 크게 흔들려(3 → 1 은 정상 정리일 수 있다) 최소 수(floor)만 본다.
 */
export const RATIO_MIN_BASE = 4;
/**
 * 핵심 칸 채움(filled)의 뜻 — 출처 항목의 filled · baseFilled 가 세는 것. **꾸러미에 실린 항목만으로 다시 셀 수 있는 값**이어야 한다
 * (서명 잡이 정확히 대조해 기준을 낮춰 세탁하지 못하게 — 반증 2회차 Q2). eol 은 **날짜인** 종료일만(참/거짓은 보안 서비스 수명 대조가 쓰지 않는다 — 반증 P4).
 * kev 의 랜섬웨어 칸 형식 변화는 꾸러미에 남지 않아(알아보지 못한 값은 'unknown' 으로 실린다) 받기 잡의 ransomIssue 가 따로 본다.
 */
export const FILLED_LABEL = Object.freeze({ kev: '기한', eol: '날짜인 종료일', rmm: '실행 파일 이름' });
/** 핵심 칸 채움 수(정규화된 항목 기준 — 받기 · 서명 잡이 같은 함수로 센다). */
export function filledOf(kind, items) {
  if (kind === 'kev') { let n = 0; for (const x of items) if (x.due) n++; return n; }
  if (kind === 'eol') { let n = 0; for (const x of items) if (typeof x.eol === 'string') n++; return n; }
  if (kind === 'rmm') { let n = 0; for (const x of items) n += Array.isArray(x.files) ? x.files.length : 0; return n; }
  return 0;
}

/**
 * KEV 랜섬웨어 칸 형식 판정(받기 잡만 — 해석기가 알아본 값 목록이 필요하다). 20건 이상에서 절반 넘게 알아보지 못하면 형식이 바뀐 것으로 본다(점검 A2-05).
 * @returns {string} 실패 사유(빈 글이면 통과)
 */
export function ransomIssue(items, recognized) {
  if (!(recognized instanceof Set) || items.length < 20) return '';
  let un = 0;
  for (const x of items) if (!recognized.has(x.cve)) un++;
  return un > items.length * 0.5 ? `랜섬웨어 칸을 알아보지 못한 항목이 절반을 넘습니다(${un}/${items.length}) — 출처 칸 형식이 바뀌었을 수 있습니다(받아들이려면 workflow_dispatch accept_sources)` : '';
}

/** 서명된 직전 판이 '아는' 실행 파일 이름 — 실린 rmm 이름 ∪ 출처 항목의 knownNames(기한 없이 이어 싣는 합집합 — 반증 2회차 Q1). */
export function knownNamesOf(prevDoc) {
  const out = new Set();
  for (const it of prevDoc?.rmm || []) for (const f of it.files || []) out.add(f);
  for (const x of prevDoc?.sources || []) for (const f of Array.isArray(x.knownNames) ? x.knownNames : []) out.add(f);
  return out;
}
/**
 * 다음 판에 실을 knownNames(순수 · 받기 · 서명 잡이 같은 함수) — 직전에 알던 이름 ∪ 이번에 실린 이름, 정렬.
 * 상한(LIMITS.knownNames)을 넘으면 이번에 실린 이름을 먼저 남기고 나머지는 글자 순으로 채운다(결정적 — 서명 잡이 같은 값을 다시 만든다).
 */
export function nextKnownNames(prevKnown, shipped, limit = LIMITS.knownNames) {
  const ship = [...new Set(shipped)].sort();
  const all = new Set([...(prevKnown || []), ...ship]);
  if (all.size <= limit) return [...all].sort();
  const keep = new Set(ship.slice(0, limit));
  for (const n of [...all].sort()) { if (keep.size >= limit) break; keep.add(n); }
  return [...keep].sort();
}
/** 항목들의 실행 파일 이름 집합. */
export function filesOf(items) { const out = new Set(); for (const it of items || []) for (const f of it.files || []) out.add(f); return out; }
