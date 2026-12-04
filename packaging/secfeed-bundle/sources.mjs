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
 */
import { isCalendarDate, isHttpsUrl, FILE_NAME_RE } from '../../server/src/secfeed/bundleDoc.js';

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

/** 글 — 제어 문자 · 공백 묶음을 한 칸으로 · 앞뒤 공백 제거 · 상한에서 자름(넘치면 '…'). 비면 null. */
export function cleanText(v, max) {
  if (typeof v !== 'string') return null;
  // 길이를 먼저 자른다(상한의 4배) — 아래 치환이 큰 입력을 오래 붙잡지 않게
  const s = v.slice(0, max * 4).replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/* ───────── ① KEV ───────── */

/**
 * @returns {{ items: object[], dropped: number, upstream: string|null, notes: object }}
 */
export function parseKev(text) {
  const doc = JSON.parse(text);
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.vulnerabilities)) throw new Error('KEV 형식이 아닙니다(vulnerabilities 배열 없음)');
  const items = []; let dropped = 0; let httpRefs = 0; const seen = new Set();
  for (const v of doc.vulnerabilities) {
    if (!v || typeof v !== 'object') { dropped++; continue; }
    const cve = typeof v.cveID === 'string' ? v.cveID.trim().toUpperCase() : '';
    const added = typeof v.dateAdded === 'string' ? v.dateAdded.trim() : '';
    const vendor = cleanText(v.vendorProject, 300); const product = cleanText(v.product, 300); const name = cleanText(v.vulnerabilityName, 300);
    if (!/^CVE-\d{4}-\d{4,7}$/.test(cve) || !isCalendarDate(added) || !vendor || !product || !name || seen.has(cve)) { dropped++; continue; }
    seen.add(cve);
    const due = typeof v.dueDate === 'string' && isCalendarDate(v.dueDate.trim()) ? v.dueDate.trim() : null;
    const refs = [];
    // 메모 = ' ; ' 로 이은 조각 — 조각에 이름표가 붙기도 한다('BOD 26-04: https://…'). 조각마다 첫 주소만 꺼낸다.
    for (const part of String(typeof v.notes === 'string' ? v.notes : '').slice(0, 8000).split(';')) {
      const lower = part.toLowerCase();
      httpRefs += lower.split('http://').length - 1;   // http 링크는 버리고 센다(§9 S-13)
      const hs = lower.indexOf('https://');
      if (hs < 0) continue;
      const u = part.slice(hs).trim().split(/\s/)[0];
      if (isHttpsUrl(u) && !refs.includes(u) && refs.length < 8) refs.push(u);
    }
    items.push({
      cve, vendor, product, name, added, due,
      ransomware: String(v.knownRansomwareCampaignUse || '').trim().toLowerCase() === 'known' ? 'known' : 'unknown',
      desc: cleanText(v.shortDescription, 2000), action: cleanText(v.requiredAction, 2000), refs,
    });
  }
  const up = typeof doc.catalogVersion === 'string' && /^[A-Za-z0-9][A-Za-z0-9 ._:+-]{0,63}$/.test(doc.catalogVersion) ? doc.catalogVersion : null;
  return { items, dropped, upstream: up, notes: { httpRefsDropped: httpRefs } };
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
  if (s[0] === "'") { const end = s.indexOf("'", 1); return end > 0 ? s.slice(1, end) : null; }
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
  const lines = String(text).split('\n');
  if (lines[0].trim() !== '---') throw new Error('머리(---)가 없습니다');
  let end = lines.indexOf('---', 1);
  if (end < 0) end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (end < 0) throw new Error('머리 끝(---)이 없습니다');
  const head = lines.slice(1, end);
  const top = {}; const rels = []; let inRel = false; let cur = null;
  for (const line of head) {
    if (line.length > 1000 || !line.trim() || /^\s*#/.test(line)) continue;   // 긴 줄은 읽지 않는다(아래 정규식에 넘기기 전에)
    if (/^\S/.test(line)) {
      inRel = /^releases:\s*$/.test(line);
      const m = /^([A-Za-z][A-Za-z0-9_]{0,40}):\s*(.*)$/.exec(line);
      if (m && !inRel) top[m[1]] = yamlScalar(m[2]);
      cur = null;
      continue;
    }
    if (!inRel) continue;
    const item = /^ {2}- ([A-Za-z][A-Za-z0-9_]{0,40}):\s*(.*)$/.exec(line);
    if (item) { cur = { [item[1]]: yamlScalar(item[2]) }; rels.push(cur); continue; }
    const kv = /^ {4}([A-Za-z][A-Za-z0-9_]{0,40}):\s*(.*)$/.exec(line);
    if (kv && cur && !Object.hasOwn(cur, kv[1])) cur[kv[1]] = yamlScalar(kv[2]);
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
      latest: latest && /^[A-Za-z0-9][A-Za-z0-9 ._+()-]{0,63}$/.test(latest) ? latest : null,
      ref: isHttpsUrl(r.link) ? r.link : null,
    });
  }
  return { items, dropped, upstream: null };
}

/* ───────── ③ LOLRMM ───────── */

/** 거부 목록 글(한 줄 한 이름 · # 주석) → Set(소문자). */
export function parseDenyList(text) {
  const out = new Set();
  for (const l of String(text).split('\n')) {
    const s = l.replace(/#.*$/, '').trim().toLowerCase();
    if (s) out.add(s);
  }
  return out;
}

/**
 * @returns {{ items: object[], dropped: number, upstream: null, notes: { deniedNames: string[], badNames: number } }}
 */
export function parseRmm(text, deny = new Set()) {
  const doc = JSON.parse(text);
  if (!Array.isArray(doc)) throw new Error('LOLRMM 형식이 아닙니다(배열 아님)');
  const items = []; let dropped = 0; let badNames = 0; const denied = new Set(); const seen = new Set();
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
        if (deny.has(raw)) { denied.add(raw); continue; }
        if (!files.includes(raw) && files.length < 40) files.push(raw);
      }
    }
    items.push({ name, category, files });
  }
  return { items, dropped, upstream: null, notes: { deniedNames: [...denied].sort(), badNames } };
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
 * 직전 판과 견준 항목 수 판정(급감 · 급증 — §9 S-09). 직전 판이 없으면 최소 수(floor)만 본다.
 * @returns {string} 실패 사유(빈 글이면 통과)
 */
export function sanityIssue(src, count, prevCount) {
  if (!Number.isFinite(count) || count < 0) return '항목 수를 세지 못했습니다';
  if (prevCount == null || !Number.isFinite(prevCount)) return count < (src.floor || 1) ? `항목 수(${count})가 최소(${src.floor || 1})보다 적습니다 — 출처 형식이 바뀌었을 수 있습니다` : '';
  if (prevCount >= 20 && count < prevCount * 0.5) return `항목 수가 직전 판의 절반 아래로 줄었습니다(${prevCount} → ${count}) — 출처 형식이 바뀌었을 수 있습니다`;
  if (prevCount >= 20 && count > prevCount * 3) return `항목 수가 직전 판의 3배를 넘었습니다(${prevCount} → ${count}) — 확인 전에는 싣지 않습니다`;
  if (count < (src.floor || 1)) return `항목 수(${count})가 최소(${src.floor || 1})보다 적습니다`;
  return '';
}
