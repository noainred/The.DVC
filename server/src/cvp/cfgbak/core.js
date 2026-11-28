/**
 * cvp/cfgbak/core.js — CVP 설정 백업의 순수 판정 코어(v3.60 — docs/design/cvp-config-backup).
 *
 * 하나만 둔다(판정 코어는 하나 — 엣지 · 중앙 · 미리보기가 같은 함수를 쓴다):
 *  - **가림**(maskConfig): 비밀 값이 든 줄의 값을 '(가림)' 으로 바꾸고, 그 줄의 원래 값으로 HMAC 지문을 만든다(키가 있을 때만).
 *    **멱등**이다 — 이미 가린 판을 다시 돌려도 글자가 같다(중앙이 엣지가 보낸 판을 한 번 더 돌린다). 모르는 형식은 **가리는 쪽**으로 간다.
 *  - **정규화**: CRLF → LF · 줄 끝 공백 · 읽을 때마다 바뀌는 머리 주석('! Command:' · '! Time:' · '! device:' …)을 뺀다.
 *  - **줄 비교**(diffLines): 공통 앞 · 뒤를 떼고 Myers. 남은 크기 · 편집 거리가 상한을 넘으면 구획별 집합 비교로 줄인다(요청 경로 시간 상한).
 *    비밀 줄은 글자가 같아도 지문이 다르면 '~'(값이 바뀜), 지문 세대가 다르거나 한쪽이 없으면 '비교할 수 없음'(세기만 한다 — 바뀜으로 세지 않는다).
 *  - **구획 · 분류 · 변경 묶음 서명 · 찾기**.
 * 정규식 규칙(루트 CLAUDE.md '정규식'): 장비 출력은 외부 입력이다 — 줄 단위로 자르고 공백으로 나눈 낱말에만 짧은 앵커 정규식을 쓴다(무제한 반복 없음).
 * 원문(가리기 전 글)은 이 모듈 밖으로 내보내지 않는다 — 반환값에는 가린 줄과 지문뿐이다.
 */
import crypto from 'node:crypto';

export const MASK = '(가림)';
/** 긴 줄을 자른 표지(가린 뒤에 자른다 — 가린 줄은 자르지 않는다). */
export const TRUNC = '…';
/** 한 판(가리기 전 글자)의 상한 — 넘으면 저장하지 않고 '너무 큼' 으로 센다(잘린 판은 거짓 차이를 만든다). */
export const CONFIG_MAX_CHARS = 4 * 1024 * 1024;
export const LINES_MAX = 80_000;
/** 가린 뒤 한 줄 상한(가린 뒤에 자른다 — 비밀이 잘린 꼬리에 남지 않게). */
export const LINE_MAX = 2048;
/** 기본 가림 낱말 — 끌 수 없다. 낱말 자체이거나 '-낱말' 로 끝나는 낱말(ssh-key · authentication-key · message-digest-key …). */
// 반증 참고(v3.60): 'community' 는 기본 낱말에서 뺐다 — 'set community 65000:100' · 'send-community extended' 같은 라우팅 정책 줄까지 가렸다.
//   SNMP 커뮤니티는 줄 모양으로 따로 가린다('snmp-server community' · 'snmp-server host' 의 자리).
export const DEFAULT_WORDS = Object.freeze(['secret', 'password', 'passwd', 'key', 'token', 'key-string', 'passphrase', 'psk', 'pre-shared-key', 'shared-secret']);
/** 관리자가 더하는 낱말의 모양(정규식이 아니다 — 낱말). */
export const WORD_RE = /^[a-z][a-z0-9-]{2,39}$/;
export const EXTRA_WORDS_MAX = 40;
/** '이름=값' 낱말에서 이름에 이것이 들어 있으면 값을 가린다(TerminAttr -cvauth= · -ingestauth= 등). */
const EQ_NAME_RE = /(auth|token|key|pass|secret|community|psk|cred)/;
/** 값 앞에 오는 형식 낱말(암호 종류 · 키 번호) — 뒤에 낱말이 하나 이상 남을 때만 건너뛴다. */
const TYPE_TOKEN_RE = /^(?:\d{1,5}|sha512|sha384|sha256|sha1|sha|md5|aes|aes128|aes192|aes256|aes-128|aes-256|des|3des|clear|cleartext|encrypted|hashed|plain|plaintext|8a|ascii|hex|hmac-md5|hmac-sha1|hmac-sha-256|hmac-sha-512|type)$/i;
/** 머리 주석(읽을 때마다 바뀐다) — 맨 앞의 주석 덩어리('!' · 빈 줄) 안의 이 모양만 뺀다(반증 C9: '앞 20줄' 은 멱등이 아니었다). */
const HEADER_RE = /^! (?:Command:|Time:|device:|Startup-config last modified|Running-config last modified)/;
const BEGIN_RE = /-----BEGIN [A-Z0-9 ]{1,60}-----/;
const END_RE = /-----END [A-Z0-9 ]{1,60}-----/;

/** 가림 규칙 판 — 낱말 목록이 바뀌면 바뀐다(판마다 남겨, 규칙이 바뀐 뒤 첫 판의 '새로 가려진 줄' 을 변경으로 세지 않는다). */
export function maskRevOf(words) {
  const list = normalizeWords(words);
  return crypto.createHash('sha256').update(`cfgmask-v1\u0000${list.join(',')}`).digest('hex').slice(0, 12);
}
/** 기본 낱말 + 더한 낱말(정규화 · 중복 제거 · 상한). 순서는 고정(정렬). */
export function normalizeWords(extra = []) {
  const out = new Set(DEFAULT_WORDS);
  for (const w of Array.isArray(extra) ? extra.slice(0, EXTRA_WORDS_MAX * 2) : []) {
    const s = String(w ?? '').trim().toLowerCase();
    if (WORD_RE.test(s)) out.add(s);
    if (out.size >= DEFAULT_WORDS.length + EXTRA_WORDS_MAX) break;
  }
  return [...out].sort();
}
/** 관리자 입력 낱말 목록 → 더할 수 있는 것만(기본 낱말 제외). */
export function cleanExtraWords(list) {
  const base = new Set(DEFAULT_WORDS);
  const out = [];
  for (const w of Array.isArray(list) ? list.slice(0, EXTRA_WORDS_MAX * 2) : []) {
    const s = String(w ?? '').trim().toLowerCase();
    if (!WORD_RE.test(s) || base.has(s) || out.includes(s)) continue;
    out.push(s);
    if (out.length >= EXTRA_WORDS_MAX) break;
  }
  return out;
}

const isKeyword = (tok, words) => {
  const t = tok.toLowerCase();
  if (t.length > 48) return false;
  for (const w of words) if (t === w || (t.length > w.length + 1 && t.endsWith(w) && t[t.length - w.length - 1] === '-')) return true;
  return false;
};
/** URL 안 사용자 정보(scheme://user:pass@host) — '://' 뒤 첫 '/' 앞에 '@' 가 있으면 그 앞을 가린다(반증 C1 · C3). 반환 { tok, value|null }. */
function maskUrlUserinfo(tok) {
  const p = tok.indexOf('://');
  if (p < 1) return { tok, value: null };
  const rest = tok.slice(p + 3);
  const slash = rest.indexOf('/');
  const at = rest.lastIndexOf('@', slash < 0 ? rest.length : slash);
  if (at <= 0) return { tok, value: null };
  const info = rest.slice(0, at);
  if (info === MASK) return { tok, value: null };
  return { tok: `${tok.slice(0, p + 3)}${MASK}${rest.slice(at)}`, value: info };
}

/**
 * 한 줄 가림(순수). 반환 { text, values } — values 는 새로 가린 원래 값(이미 '(가림)' 인 자리는 넣지 않는다), alreadyMasked 는 원래부터 '(가림)' 이 있었는가.
 * 들여쓰기는 그대로 둔다. 낱말 사이 공백 모양은 가린 곳 뒤만 하나로 줄어든다.
 */
export function maskLine(line, words = DEFAULT_WORDS) {
  const s = String(line ?? '');
  let i = 0;
  while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i += 1;
  const indent = s.slice(0, i);
  let body = s.slice(i);
  if (!body) return { text: s, values: [], alreadyMasked: false };
  // 잘린 줄('…' 로 끝남 — maskConfig 가 가린 뒤에 자른 줄)은 꼬리표를 떼고 본다(다시 돌려도 같게 — 멱등)
  const trunc = body.endsWith(TRUNC);
  if (trunc) body = body.slice(0, -TRUNC.length).trimEnd();
  const toks = body.split(/[ \t]+/).filter(Boolean);
  const values = [];
  const already = body.includes(MASK);
  const out = [];
  const snmpUser = toks[0] === 'snmp-server' && toks[1] === 'user';
  // SNMP 알림 대상: snmp-server host <주소> [vrf X] [traps|informs] [version 1|2c] <커뮤니티> [udp-port N] — 커뮤니티 낱말은 이름이 없다(위치로 찾는다).
  //   version 3 은 뒤가 사용자 이름이라 가리지 않는다.
  const snmpCommIdx = toks[0] === 'snmp-server' && toks[1] === 'host' ? snmpHostCommunityIdx(toks) : -1;
  const hasIpsec = toks.includes('ipsec');
  const take = (v) => { if (v !== MASK) values.push(v); };
  for (let k = 0; k < toks.length; k += 1) {
    let tok = toks[k];
    if (k === snmpCommIdx) { take(tok); out.push(MASK); continue; }
    // URL 사용자 정보(-cvproxy=http://u:p@h · copy ftp://u:p@h)
    const u = maskUrlUserinfo(tok);
    if (u.value != null) { values.push(u.value); tok = u.tok; }
    // '이름=값' — 이름에 비밀 낱말이 있거나, 값 안에 'auth=' 처럼 비밀 낱말이 있으면 값을 가린다(-cvopt=cv2.auth=key,X — 반증 C1)
    const eq = tok.indexOf('=');
    if (eq > 0 && eq < 64 && eq < tok.length - 1) {
      const name = tok.slice(0, eq).toLowerCase().replace(/^-{1,2}/, '');
      const v = tok.slice(eq + 1);
      const vl = v.toLowerCase();
      if (EQ_NAME_RE.test(name) || words.some((w) => name.includes(w)) || (v !== MASK && (/(auth|token|key|pass|secret|psk|cred)[^=]{0,20}=/.test(vl.slice(0, 200)) || /^(key|token|secret),/.test(vl)))) {
        take(v);
        out.push(`${tok.slice(0, eq)}=${MASK}`);
        continue;
      }
    }
    const tl = tok.toLowerCase();
    // 플래그 + 값(-cvauth key,X · --password X · -u user:pass — 반증 C1 · C3)
    if (tl.startsWith('-') && !tl.includes('=') && k + 1 < toks.length) {
      const fname = tl.replace(/^-{1,2}/, '');
      if (fname.length >= 3 && fname.length <= 40 && (EQ_NAME_RE.test(fname) || words.includes(fname))) { out.push(tok); take(toks[k + 1]); out.push(MASK); k += 1; continue; }
      if ((fname === 'u' || fname === 'user') && toks[k + 1].includes(':')) {
        const n = toks[k + 1]; const c = n.indexOf(':');
        out.push(tok); take(n.slice(c + 1)); out.push(`${n.slice(0, c)}:${MASK}`); k += 1; continue;
      }
    }
    // SNMP v3 사용자: auth <알고리즘> <값> · priv <알고리즘> <값> — 알고리즘 이름을 가리지 않는다(모르는 이름이어도 값은 가린다 — 반증 C2)
    if (snmpUser && (tl === 'auth' || tl === 'priv') && k + 1 < toks.length) {
      if (k + 2 < toks.length && toks[k + 1] !== MASK) { out.push(tok, toks[k + 1]); take(toks[k + 2]); out.push(MASK); k += 2; continue; }
      out.push(tok); take(toks[k + 1]); out.push(MASK); k += 1; continue;
    }
    // SNMP 커뮤니티(snmp-server community <값> [view …] [ro|rw] [ACL]) — 값 하나만
    if (toks[0] === 'snmp-server' && k === 1 && tl === 'community' && k + 1 < toks.length) { out.push(tok); take(toks[k + 1]); out.push(MASK); k += 1; continue; }
    // 인증 글자(vrrp … authentication text <값> · ip ospf authentication … — 반증 C2)
    if (tl === 'text' && k > 0 && toks[k - 1].toLowerCase() === 'authentication' && k + 1 < toks.length) {
      out.push(tok); const rest = toks.slice(k + 1); if (!(rest.length === 1 && rest[0] === MASK)) values.push(rest.join(' ')); out.push(MASK); break;
    }
    // IPsec 키(… authentication|encryption ipsec spi <번호> <알고리즘> [형식] <키> — 반증 C2): spi 번호 · 알고리즘 뒤를 전부 가린다
    if (hasIpsec && tl === 'spi' && k + 3 < toks.length) {
      out.push(tok, toks[k + 1], toks[k + 2]); const rest = toks.slice(k + 3); if (!(rest.length === 1 && rest[0] === MASK)) values.push(rest.join(' ')); out.push(MASK); break;
    }
    // 머리글 모양(X-Api-Key: … · Authorization: …)
    const colon = tl.endsWith(':') && tl.length > 1;
    const kw = colon ? tl.slice(0, -1) : tl;
    if ((isKeyword(kw, words) || (colon && kw === 'authorization')) && k + 1 < toks.length) {
      out.push(tok);
      let j = k + 1;
      while (j < toks.length - 1 && TYPE_TOKEN_RE.test(toks[j])) { out.push(toks[j]); j += 1; }
      const rest = toks.slice(j);
      if (!(rest.length === 1 && rest[0] === MASK)) values.push(rest.join(' '));
      out.push(MASK);
      break;
    }
    out.push(tok);
  }
  if (values.length === 0) return { text: s, values, alreadyMasked: already };
  return { text: indent + out.join(' ') + (trunc ? TRUNC : ''), values, alreadyMasked: already };
}

/** snmp-server host 줄의 커뮤니티 낱말 자리(없으면 -1 — v3 · 모르는 모양). */
function snmpHostCommunityIdx(toks) {
  let j = 3;
  while (j < toks.length) {
    const t = toks[j].toLowerCase();
    if (t === 'vrf' || t === 'udp-port') { j += 2; continue; }
    if (t === 'traps' || t === 'informs') { j += 1; continue; }
    if (t === 'version') { const v = (toks[j + 1] || '').toLowerCase(); if (v === '3') return -1; j += 2; continue; }
    return j;
  }
  return -1;
}

/** HMAC 지문(키가 없으면 null). 값이 여럿이면 순서대로 묶는다. */
export function fingerprint(key, values) {
  if (!key || !Array.isArray(values) || !values.length) return null;
  return crypto.createHmac('sha256', key).update(values.join('\u0000')).digest('hex').slice(0, 24);
}
/** 키 세대(키 자체를 밝히지 않는 짧은 식별자). */
export function keyGenOf(key) {
  if (!key) return '';
  return crypto.createHash('sha256').update(Buffer.concat([Buffer.from('cvpcfg-gen\u0000'), Buffer.isBuffer(key) ? key : Buffer.from(String(key))])).digest('hex').slice(0, 12);
}

/**
 * 정규화 + 가림 + 지문(순수). 원문을 받아 가린 줄 · 지문만 돌려준다.
 * @param {string} text 원문(또는 이미 가린 판 — 멱등)
 * @param {{ words?:string[], key?:Buffer|string|null, keepFps?:Record<string,string|null>|null }} [opts]
 *   keepFps — 이미 가린 판을 다시 돌릴 때(중앙) 들어온 지문. 이미 가려진 줄(alreadyMasked · 새 값 없음)은 들어온 지문을 그대로 쓴다.
 * @returns {{ ok:true, lines:string[], fps:Record<number,string|null>, secretLines:number, newlyMasked:number, keyGen:string, maskRev:string, words:string[] }
 *          | { ok:false, reason:'empty'|'too-large'|'too-many-lines' }}
 */
export function maskConfig(text, { words = [], key = null, keepFps = null } = {}) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'empty' };
  if (text.length > CONFIG_MAX_CHARS) return { ok: false, reason: 'too-large' };
  const list = normalizeWords(words);
  const raw = text.split('\n');
  if (raw.length > LINES_MAX) return { ok: false, reason: 'too-many-lines' };
  const lines = [];
  const fps = {};
  let secretLines = 0; let newlyMasked = 0; let inPem = false; let lead = true;
  for (let n = 0; n < raw.length; n += 1) {
    let ln = raw[n];
    if (ln.endsWith('\r')) ln = ln.slice(0, -1);
    ln = ln.trimEnd();
    if (lead && ln !== '' && !ln.startsWith('!')) lead = false;
    if (lead && HEADER_RE.test(ln)) continue;
    const idx = lines.length;
    if (inPem) {
      if (END_RE.test(ln)) { inPem = false; lines.push(capLine(ln)); continue; }
      // PEM 본문 — 줄 통째로 가린다(이미 가린 줄은 그대로)
      let i = 0; while (i < ln.length && (ln[i] === ' ' || ln[i] === '\t')) i += 1;
      const body = ln.slice(i);
      lines.push(ln.slice(0, i) + MASK);
      secretLines += 1;
      if (body !== MASK) { newlyMasked += 1; fps[idx] = fingerprint(key, [body]); } else fps[idx] = keepFps ? (keepFps[String(idx)] ?? null) : null;
      continue;
    }
    if (BEGIN_RE.test(ln) && !END_RE.test(ln)) { inPem = true; lines.push(capLine(ln)); continue; }
    const m = maskLine(ln, list);
    const out = m.text;
    if (m.values.length || m.alreadyMasked) {
      secretLines += 1;
      if (m.values.length) { newlyMasked += 1; fps[idx] = key ? fingerprint(key, m.values) : null; }
      else fps[idx] = keepFps ? (keepFps[String(idx)] ?? null) : null;
    }
    lines.push(capLine(out));
  }
  // 앞뒤 빈 줄 정리(머리 주석을 뺀 뒤 남는 빈 줄 — 판마다 같게)
  while (lines.length && lines[0] === '') { lines.shift(); shiftFps(fps); }
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  if (!lines.length) return { ok: false, reason: 'empty' };
  return { ok: true, lines, fps, secretLines, newlyMasked, keyGen: key ? keyGenOf(key) : '', maskRev: maskRevOf(words), words: list };
}
/** 가린 줄은 자르지 않는다(가림 표지가 잘려 나가면 중앙이 다시 돌릴 때 글자가 바뀐다). 그 밖의 긴 줄은 자르고 표지를 붙인다. */
function capLine(ln) {
  if (ln.length <= LINE_MAX || ln.includes(MASK)) return ln;
  return `${ln.slice(0, LINE_MAX).trimEnd()}${TRUNC}`;
}
function shiftFps(fps) {
  const keys = Object.keys(fps).map(Number).sort((a, b) => a - b);
  const moved = {};
  for (const k of keys) if (k > 0) moved[k - 1] = fps[k];
  for (const k of keys) delete fps[k];
  Object.assign(fps, moved);
}

/** 가린 판의 동일성(글자 + 지문). 글자만 같은지는 textSha. */
export function textShaOf(lines) { return crypto.createHash('sha256').update(lines.join('\n')).digest('hex'); }
export function versionShaOf(lines, fps, keyGen) {
  const h = crypto.createHash('sha256').update(lines.join('\n')).update('\u0000');
  for (const k of Object.keys(fps || {}).sort((a, b) => Number(a) - Number(b))) h.update(`${k}:${fps[k] ?? '-'};`);
  return h.update(`\u0000${keyGen || ''}`).digest('hex');
}

/** 구획 머리(들여쓰기 없는 줄 · '!' 주석과 'end' 제외)와 분류. */
export function sectionHeads(lines) {
  const heads = new Array(lines.length);
  let cur = '';
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    const top = ln && ln[0] !== ' ' && ln[0] !== '\t';
    if (top) cur = ln.startsWith('!') || ln === 'end' ? '' : ln;
    heads[i] = cur;
  }
  return heads;
}
export const SECTION_KINDS = Object.freeze(['intf', 'route', 'mgmt', 'acl', 'etc']);
export function sectionKind(head) {
  const h = String(head || '').toLowerCase();
  if (h.startsWith('interface ')) return 'intf';
  if (/^(?:ip |ipv6 |mac )?access-list\b/.test(h) || h.startsWith('ip access-group')) return 'acl';
  if (/^(?:router |ip route|ipv6 route|route-map |ip prefix-list|ipv6 prefix-list|peer-filter |ip community-list|ip as-path|ip extcommunity-list|vrf |mpls |ip routing|ipv6 unicast-routing|ip virtual-router)/.test(h)) return 'route';
  if (/^(?:username |enable |aaa |snmp-server|ntp |logging |tacacs-server|radius-server|management |ip name-server|ip domain|dns |hostname |banner |clock |daemon |ssh |role |ip ssh|ip http|sflow |event-handler |alias )/.test(h)) return 'mgmt';
  return 'etc';
}

/** 공통 앞 · 뒤를 뗀 뒤 Myers 로 편집 경로를 찾는다. 상한을 넘으면 null(호출부가 집합 비교로 줄인다). */
export const DIFF_MID_MAX = 24_000;
export const DIFF_D_MAX = 1_500;
function myers(a, b, a0, a1, b0, b1) {
  const n = a1 - a0; const m = b1 - b0;
  const max = n + m;
  if (max === 0) return [];
  const dmax = Math.min(max, DIFF_D_MAX);
  const off = max + 1;
  let v = new Int32Array(2 * max + 3);
  const trace = [];
  for (let d = 0; d <= dmax; d += 1) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x;
      if (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) x = v[off + k + 1];
      else x = v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[a0 + x] === b[b0 + y]) { x += 1; y += 1; }
      v[off + k] = x;
      if (x >= n && y >= m) {
        // 되짚기
        const ops = [];
        let cx = n; let cy = m;
        for (let dd = d; dd > 0; dd -= 1) {
          const tv = trace[dd];
          const toff = dd + 1;
          const kk = cx - cy;
          let pk;
          if (kk === -dd || (kk !== dd && tv[toff + kk - 1] < tv[toff + kk + 1])) pk = kk + 1; else pk = kk - 1;
          const px = tv[toff + pk];
          const py = px - pk;
          while (cx > px && cy > py) { ops.push(['=', a0 + cx - 1, b0 + cy - 1]); cx -= 1; cy -= 1; }
          if (cx === px) { ops.push(['+', -1, b0 + cy - 1]); cy -= 1; } else { ops.push(['-', a0 + cx - 1, -1]); cx -= 1; }
        }
        while (cx > 0 && cy > 0) { ops.push(['=', a0 + cx - 1, b0 + cy - 1]); cx -= 1; cy -= 1; }
        return ops.reverse();
      }
    }
  }
  return null;
}

/** 구획별 집합 비교(상한을 넘은 큰 차이 — 순서는 보지 않는다). 같은 줄은 B 의 실제 자리와 짝짓는다(비밀 줄 지문 비교가 되게 — 반증 C11). */
function setDiff(a, b, a0, a1, b0, b1) {
  const where = new Map();   // 글자 → B 자리들(앞에서부터)
  for (let j = b0; j < b1; j += 1) { const q = where.get(b[j]); if (q) q.push(j); else where.set(b[j], [j]); }
  const used = new Uint8Array(b1 - b0);
  const at = new Map();      // 글자 → 다음에 쓸 자리 번호
  const ops = [];
  for (let i = a0; i < a1; i += 1) {
    const q = where.get(a[i]);
    const n = at.get(a[i]) || 0;
    if (q && n < q.length) { at.set(a[i], n + 1); used[q[n] - b0] = 1; ops.push(['=', i, q[n]]); }
    else ops.push(['-', i, -1]);
  }
  for (let j = b0; j < b1; j += 1) if (!used[j - b0]) ops.push(['+', -1, j]);
  return ops;
}

/**
 * 두 판의 줄 비교(순수).
 * @param {{lines:string[], fps?:object, keyGen?:string}} A 앞 판(기준 또는 직전)
 * @param {{lines:string[], fps?:object, keyGen?:string}} B 뒤 판(지금)
 * @param {{ context?:number, hunkLinesMax?:number }} [opts]
 * @returns {{ add:number, del:number, sec:number, unk:number, approx:boolean, hunks:Array<{head:string, kind:string, lines:Array<{s:string,t:string}>}>, truncated:boolean }}
 *   s: ' ' 같음(맥락) · '+' 더함 · '-' 뺌 · '~' 비밀 값이 바뀜 · '@' 덩어리 안에서 바뀐 구획 머리(표시용) — 바뀐 줄에는 h(구획 머리). unk =비밀 줄인데 지문을 비교할 수 없는 줄 수(바뀜으로 세지 않는다).
 */
export function diffLines(A, B, { context = 2, hunkLinesMax = 400 } = {}) {
  const a = Array.isArray(A?.lines) ? A.lines : [];
  const b = Array.isArray(B?.lines) ? B.lines : [];
  const fa = A?.fps || {}; const fb = B?.fps || {};
  const sameGen = !!(A?.keyGen && B?.keyGen && A.keyGen === B.keyGen);
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p += 1;
  let sa = a.length; let sb = b.length;
  while (sa > p && sb > p && a[sa - 1] === b[sb - 1]) { sa -= 1; sb -= 1; }
  let mid = null; let approx = false;
  if ((sa - p) + (sb - p) <= DIFF_MID_MAX) mid = myers(a, b, p, sa, p, sb);
  if (mid == null) { mid = setDiff(a, b, p, sa, p, sb); approx = true; }
  const ops = [];
  for (let i = 0; i < p; i += 1) ops.push(['=', i, i]);
  for (const o of mid) ops.push(o);
  for (let i = 0; i < a.length - sa; i += 1) ops.push(['=', sa + i, sb + i]);
  // 비밀 줄 판정: 같은 글자 · 둘 다 비밀 줄
  let add = 0; let del = 0; let sec = 0; let unk = 0;
  const marks = new Array(ops.length).fill(' ');
  for (let k = 0; k < ops.length; k += 1) {
    const [op, ia, ib] = ops[k];
    if (op === '+') { marks[k] = '+'; add += 1; continue; }
    if (op === '-') { marks[k] = '-'; del += 1; continue; }
    const isSecA = Object.prototype.hasOwnProperty.call(fa, String(ia)); const isSecB = Object.prototype.hasOwnProperty.call(fb, String(ib));
    if (!isSecA && !isSecB) continue;
    const x = fa[String(ia)] ?? null; const y = fb[String(ib)] ?? null;
    if (sameGen && x && y) { if (x !== y) { marks[k] = '~'; sec += 1; } }
    else if (b[ib]?.includes(MASK)) unk += 1;
  }
  // 덩어리(맥락 context 줄)
  const heads = { a: sectionHeads(a), b: sectionHeads(b) };
  const hunks = [];
  let truncated = false; let total = 0;
  let k = 0;
  while (k < ops.length) {
    if (marks[k] === ' ') { k += 1; continue; }
    let start = Math.max(0, k - context);
    let end = k;
    let gap = 0;
    for (let j = k; j < ops.length; j += 1) {
      if (marks[j] !== ' ') { end = j; gap = 0; } else { gap += 1; if (gap > context * 2) break; }
    }
    end = Math.min(ops.length - 1, end + context);
    const headOf = (j) => { const [op, ia, ib] = ops[j]; return (op !== '-' && ib >= 0 ? heads.b[ib] : heads.a[ia]) || ''; };
    const head = headOf(k);
    const lines = [];
    let cur = null;
    for (let j = start; j <= end; j += 1) {
      const [op, ia, ib] = ops[j];
      const t = op === '-' ? a[ia] : (ib >= 0 ? b[ib] : a[ia]);
      const h = headOf(j);
      // 덩어리 안에서 구획이 바뀌면 머리 줄을 끼운다(그 줄이 머리 자신이면 끼우지 않는다)
      if (h !== cur) { if (h && t !== h && j > start) lines.push({ s: '@', t: h }); cur = h; }
      const s = marks[j] === ' ' ? ' ' : marks[j];
      lines.push(s === ' ' ? { s, t } : { s, t, h });
    }
    if (total + lines.length > hunkLinesMax) { truncated = true; break; }
    total += lines.length;
    hunks.push({ head, kind: sectionKind(head), lines });
    k = end + 1;
  }
  return { add, del, sec, unk, approx, hunks, truncated };
}

/** 바뀐 줄만(변경 흐름 · 묶음 서명 · 메일 요약용) — 맥락 줄을 뺀 목록. */
export function changedLinesOf(diff, max = 200) {
  const out = [];
  for (const h of diff?.hunks || []) {
    for (const l of h.lines) {
      if (l.s === ' ' || l.s === '@') continue;
      const head = l.h ?? h.head;
      out.push({ s: l.s, t: l.t, head, kind: sectionKind(head) });
      if (out.length >= max) return out;
    }
  }
  return out;
}
/**
 * 변경 묶음 서명(순수) — 같은 줄이 같은 방향으로 바뀐 판끼리 같은 값. 들여쓰기 · 구획 머리를 넣어 서로 다른 구획의 같은 줄은 가른다.
 *   비어 있으면 ''(바뀐 줄 없음).
 */
export function changeSigOf(changed) {
  if (!Array.isArray(changed) || !changed.length) return '';
  const parts = changed.map((c) => `${c.s}\u0001${c.head}\u0001${c.t}`).sort();
  return crypto.createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 16);
}
/** 바뀐 구획 분류 목록(중복 없이). */
export function changedKindsOf(changed) {
  const s = new Set();
  for (const c of changed || []) s.add(c.kind || 'etc');
  return SECTION_KINDS.filter((k) => s.has(k));
}

/**
 * 규칙이 바뀐 뒤의 비교(순수): 앞 판을 지금 규칙으로 다시 가린다 — 예전 규칙이 놓친 줄이 이번에 가려져도 '바뀜' 으로 세지 않게.
 *   다시 가려진 줄의 지문은 없다(원문이 없다) → 비교할 수 없음.
 */
export function remaskForCompare(ver, words) {
  if (!ver || !Array.isArray(ver.lines)) return ver;
  const list = normalizeWords(words);
  const lines = []; const fps = { ...(ver.fps || {}) };
  for (let i = 0; i < ver.lines.length; i += 1) {
    const m = maskLine(ver.lines[i], list);
    if (m.values.length) { fps[String(i)] = null; lines.push(m.text); }
    else lines.push(ver.lines[i]);
  }
  return { ...ver, lines, fps };
}

/**
 * 찾기(순수) — 판 하나의 줄에서 글자 그대로(대소문자 무시) 찾는다. 정규식을 받지 않는다.
 * @returns {string[]} 찾은 줄(앞뒤 공백 정리 · 중복 제거 · 상한)
 */
export const SEARCH_MIN = 3;
export const SEARCH_MAX = 120;
export function searchLines(lines, q, max = 50) {
  const needle = String(q || '').trim().toLowerCase();
  if (needle.length < SEARCH_MIN || needle.length > SEARCH_MAX) return [];
  const out = [];
  const seen = new Set();
  for (const ln of lines || []) {
    if (!ln.toLowerCase().includes(needle)) continue;
    const t = ln.trim();
    if (seen.has(t)) continue;
    seen.add(t); out.push(t);
    if (out.length >= max) break;
  }
  return out;
}
