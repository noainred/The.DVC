/**
 * pwrotate/ad.js — 법인별 AD 컴퓨터 목록 연결(가입 여부 판정용). 법인 : vCenter : 도메인 = 1:1:1(2026-12-16 사용자 확인).
 *
 *  · 읽기 전용 계정의 비밀번호는 **항상 봉인**해 `pwrotate.db ad_links.password` 에 둔다. 응답에는 있다 · 없다만 싣는다.
 *    주소(URL) · 계정 · **신뢰 재료(사설 CA)**가 바뀌면 저장 비밀번호를 승계하지 않는다(옛 비밀번호가 새 서버 · 다른 인증서를 내미는 서버로 가지 않게 — v3.94).
 *  · 전송은 **ldaps:// 만** 받는다(인증서 검증 켬 · 사설 CA 는 PEM 으로). 평문 · 검증 끔 선택지는 만들지 않았다.
 *  · 읽는 것: 컴퓨터 이름 · 전체 이름 · 운영체제 · 마지막 접속 · 사용 중지 · 도메인 컨트롤러 여부 · LAPS 만료 시각 속성의 **유무**. LAPS 비밀번호 속성은 요청하지 않는다.
 *  · 목록을 **끝까지 읽었을 때만** complete=1 이다(판정은 `targets.js adListWhole` 하나). 그렇지 않은 목록에서 **찾은 서버**는 가입이고, **못 찾은 서버**는 '미가입' 이 아니라 '모름' 이다(v3.141 H11).
 *    하위 도메인 참조 · 이름을 못 읽은 항목 · 상한에 닿음 · 도메인 루트가 아닌 기준 DN 은 '끝까지 읽음' 이 아니다. 실패 · 0대 · 목록이 아닌 회신은 앞서 읽은 목록을 지우지 않는다(v3.141 E15).
 *    참조를 **셌다고 말한 회신만** 믿는다 — 이전 판 엣지의 회신 · 이전 판이 저장한 목록은 '끝까지 읽음' 이 아니다(v3.141 반증 D-9 — `adMark.js`).
 *  · 목록은 **읽을 때의 연결**의 것이다(v3.141 반증 D-8): 읽는 동안 연결이 바뀌거나 지워졌으면 회신을 버리고, 새로 연결하거나 다른 도메인으로 바꾸면 옛 목록을 지운다.
 *  · 자동 주기 조회를 하지 않는다(사람이 '지금 읽기' 를 누를 때만 — 읽기 계정 잠금 방지). 인증 거부는 그대로 보여 주고 다시 시도하지 않는다.
 *  · 법인 엣지가 맡은 법인은 엣지가 읽어 요약만 올린다(edgeOps 'ad'). 담당을 모르거나 어긋나거나 확인하지 못한 법인은 중앙이 대신 읽지 않는다(v3.141 반증 D-11).
 * ⚠ 정직한 한계: 실제 AD 에 붙여 보지 못했다(이 환경에 AD 가 없다). LAPS 속성을 읽기 계정으로 볼 수 있는지는 현장 권한에 따라 다르다 — 못 읽으면 laps=모름(null).
 */
import { ssrfBlockReason } from '../util/ssrfBlock.js';
import { pwDb, jparse } from './db.js';
import { sealAlways, openStrict } from './vault.js';
import { adListWhole, execNow, isDomainRootDn, sameExec } from './targets.js';
import { ambiguousHost } from './seats.js';
import { distrustOldLists, refsCounted } from './adMark.js';
import { reasonText } from './classify.js';
import { demoNow } from './demoMode.js';

export const AD_MAX = 20_000;
const T_MS = 30_000;
/** 목록 읽기 전체 시한(연결 · 로그인 · 페이지 전부) — 엣지 위임의 실행 시한(edgeOps AD 회신 시한 − 여유)과 같은 값. 넘으면 끊고 '끝까지 못 읽음' 으로 남긴다(v3.94: 예전에는 전체 시한이 없었다). */
export const AD_FETCH_MS = 180_000;
const DN_RE = /^[^\r\n\0]{3,400}$/;
const s = (v, n = 400) => String(v ?? '').trim().slice(0, n);
const opError = (status, reason, extra = {}) => Object.assign(new Error(reason), { status, expose: true, ...extra });

export function normalizeLink(input = {}) {
  const url = s(input.url, 300);
  if (!/^ldaps:\/\/[A-Za-z0-9.-]{1,253}(:\d{1,5})?\/?$/.test(url)) return { ok: false, reason: 'AD 주소는 ldaps://호스트[:포트] 형식만 받습니다(암호화 연결만)' };
  if (ambiguousHost(url.replace(/^ldaps:\/\//, '').replace(/[:/].*$/, ''))) return { ok: false, reason: 'AD 주소의 IP 표기가 모호합니다(0 으로 시작하는 칸 · 빠진 칸) — 다른 서버로 접속할 수 있어 쓰지 않습니다. 0 을 채우지 않은 네 칸으로 적으세요' };
  const baseDn = s(input.baseDn); const bindDn = s(input.bindDn);
  if (!DN_RE.test(baseDn) || !/=/.test(baseDn)) return { ok: false, reason: '검색 기준 DN 을 넣으세요(예: DC=corp,DC=example,DC=com)' };
  if (!DN_RE.test(bindDn)) return { ok: false, reason: '읽기 전용 계정(DN 또는 계정@도메인)을 넣으세요' };
  const caPem = typeof input.caPem === 'string' ? input.caPem.slice(0, 64_000) : '';
  if (caPem && !/-----BEGIN CERTIFICATE-----/.test(caPem)) return { ok: false, reason: '사설 CA 는 PEM 형식이어야 합니다' };
  { const why = ssrfBlockReason(url.replace(/^ldaps:/, 'https:')); if (why) return { ok: false, reason: `AD 주소를 쓸 수 없습니다 — ${why}` }; }   // v3.93 점검 ④-5: 루프백 · 링크 로컬 · 메타데이터 주소로 읽기 계정 비밀번호를 보내지 않는다
  return { ok: true, cfg: { url: url.replace(/\/$/, ''), baseDn, bindDn, caPem, domain: s(input.domain, 120).replace(/[^\w.-]/g, '') } };
}

/** 이 목록으로 '미가입' 을 말하지 않는 까닭(사람이 볼 문구) — 겹치면 전부 적는다. 원인을 모르는 것은 '~일 수 있습니다' 로만 적는다(단정하지 않는다). */
function partialReason({ count = 1, referrals = 0, unreadable = 0, capped = false, rootDn = true, counted = true } = {}) {
  const parts = [];
  if (!count) parts.push('컴퓨터가 한 대도 나오지 않았습니다(읽기 계정의 권한이 부족하거나 기준 DN 이 맞지 않을 수 있습니다)');
  if (!counted) parts.push('하위 도메인 참조를 세지 않는 이전 판이 읽은 목록입니다(하위 도메인의 컴퓨터가 빠져 있을 수 있습니다. 다시 읽으세요 — 법인 엣지가 읽는 법인은 그 엣지부터 업그레이드하세요)');
  if (referrals) parts.push(`하위 도메인 참조가 ${referrals}개 있습니다(그 도메인의 컴퓨터는 읽지 않았습니다)`);
  if (unreadable) parts.push(`이름을 읽지 못한 항목이 ${unreadable}개 있습니다`);
  if (capped) parts.push(`읽는 상한(${AD_MAX.toLocaleString()}대)에 닿아 그 뒤는 읽지 않았습니다`);
  if (!rootDn) parts.push('기준 DN 이 도메인 루트(DC= 만으로 된 것)가 아니어서 그 아래만 읽었습니다');
  if (!parts.length) parts.push('목록을 끝까지 읽지 못했습니다');
  return `${parts.join(' · ')} — 이 목록에 없는 서버는 가입 여부를 모름으로 둡니다`;
}

export async function listLinks() {
  const db = await pwDb();
  distrustOldLists(db);
  return db.all('SELECT corp, cfg, password IS NOT NULL AS has_pw, updated_at, last_at, last_ok, last_reason, complete, count FROM ad_links ORDER BY corp').map((r) => {
    const c = jparse(r.cfg, {});
    // 예전 판이 '끝까지 읽음' 으로 저장해 둔 0대 · 좁힌 기준 DN 의 목록도 대상 목록과 같은 판정으로 보인다(v3.141 E15 — 읽기는 사람이 누를 때만 돈다)
    const whole = adListWhole({ complete: r.complete, baseDn: c.baseDn, count: r.count });
    const why = r.last_reason || (r.last_ok === 1 && !whole ? partialReason({ count: r.count, rootDn: isDomainRootDn(c.baseDn), counted: refsCounted(c, r.last_at) }) : '');
    return { corp: r.corp, url: c.url || '', baseDn: c.baseDn || '', bindDn: c.bindDn || '', domain: c.domain || '', hasCa: !!c.caPem, hasPassword: !!r.has_pw, updatedAt: r.updated_at ?? null, lastAt: r.last_at ?? null, lastOk: r.last_ok == null ? null : r.last_ok === 1, lastReason: why, complete: whole, count: r.count ?? null };
  });
}

/* 연결의 대조 — 글자 꼴(대소문자 · 쉼표와 등호 옆 공백)만 다른 기준 DN 은 같은 값이다. */
const rdnsOf = (dn) => String(dn || '').toLowerCase().split(',').map((x) => { const i = x.indexOf('='); return i < 0 ? x.trim() : `${x.slice(0, i).trim()}=${x.slice(i + 1).trim()}`; });
const dnKey = (dn) => rdnsOf(dn).join(',');
/** 그 기준 DN 의 도메인 — DC= 로만 된 꼬리. 꼬리가 없거나 이스케이프가 섞여 가를 수 없으면 DN 전체(조금이라도 다르면 다른 도메인으로 본다). */
function domainOfDn(dn) {
  const parts = rdnsOf(dn); let i = parts.length;
  while (i > 0 && parts[i - 1].startsWith('dc=')) i -= 1;
  return (i === parts.length || /[\\"]/.test(String(dn)) ? parts : parts.slice(i)).join(',');
}
/** 읽는 동안 연결이 바뀌었는지 견주는 값 — 연결 칸만 본다(읽은 표지 `refsAt` 를 넣으면 같은 법인의 읽기 둘이 서로를 '바뀜' 으로 읽는다). */
const connOf = (cfg) => JSON.stringify(['url', 'baseDn', 'bindDn', 'domain', 'caPem'].map((k) => String(cfg?.[k] ?? '')));
const CONN_CHANGED = '읽는 동안 연결이 바뀌어 저장하지 않았습니다 — 다시 읽으세요';
const DUTY_CHANGED = '줄을 서 있는 동안 이 법인의 담당이 바뀌어 읽지 않았습니다(다시 읽으면 지금 담당이 읽습니다)';

export async function saveLink(corp, input = {}) {
  const id = s(corp, 128);
  if (!id) throw opError(400, '법인을 고르지 않았습니다');
  const n = normalizeLink(input);
  if (!n.ok) throw opError(400, n.reason);
  const db = await pwDb();
  const prev = db.get('SELECT cfg, password FROM ad_links WHERE corp = ?', id);
  const pc = jparse(prev?.cfg, {});
  if (!n.cfg.caPem && !('caPem' in input) && pc.caPem) n.cfg.caPem = pc.caPem;   // CA 칸을 보내지 않았으면 유지(비교보다 먼저 — 유지한 것을 '바뀜' 으로 보지 않게)
  // 접속처 = 주소 · 계정 · 신뢰 재료(CA). CA 만 바꿔도(넣기 · 빼기 · 다른 CA) 저장 비밀번호를 승계하지 않는다(util/secretCarry.js 규칙 — v3.94:
  //   예전에는 CA 를 자기 것으로 바꾼 저장이 옛 비밀번호를 물려받아, 그 CA 로 서명한 인증서를 내미는 서버가 읽기 계정 비밀번호를 받았다).
  const pem = (v) => String(v || '').replace(/\s/g, '');
  const moved = !!prev && (pc.url !== n.cfg.url || String(pc.bindDn || '').toLowerCase() !== n.cfg.bindDn.toLowerCase() || pem(pc.caPem) !== pem(n.cfg.caPem));
  const given = typeof input.password === 'string' && input.password !== '';
  const sealed = given ? sealAlways(input.password) : (moved ? null : (prev?.password || null));
  // 앞서 읽은 목록은 **그때 그 도메인**의 것이다. 새로 연결하거나 기준 DN 의 도메인이 바뀌면 목록과 읽은 표지를 지운다(v3.141 반증 D-8 — 재현: 새 도메인의 같은 이름 서버가 옛 도메인의 LAPS · 도메인 컨트롤러로
  //   제외됐고, 읽는 도중 지운 연결이 남긴 목록이 다시 연결하자 되살아났다). 주소만 바뀌면 그대로 둔다 — 도메인 컨트롤러 교체와 구분할 수 없다(한계). '도메인 이름' 칸은 표시용이라 보지 않는다(읽는 범위는 기준 DN 이 정한다).
  const other = !prev || domainOfDn(pc.baseDn) !== domainOfDn(n.cfg.baseDn);
  // 같은 도메인 안에서 기준 DN 만 바뀌면 찾은 증거(가입 · 도메인 컨트롤러 · LAPS)는 두고, 다시 읽을 때까지 '끝까지 읽음' 만 내린다(v3.141 E15 — 좁게 읽어 둔 목록이 기준 DN 만 고친 순간 '미가입' 을 말하지 않게)
  const rebased = !other && dnKey(pc.baseDn) !== dnKey(n.cfg.baseDn);
  if (!other && pc.refsAt != null) n.cfg.refsAt = pc.refsAt;   // 목록을 이어 쓰면 읽은 표지도 잇는다(adMark.js)
  db.tx(() => {
    db.run(`INSERT INTO ad_links (corp, cfg, password, updated_at) VALUES (?,?,?,?)
          ON CONFLICT(corp) DO UPDATE SET cfg = excluded.cfg, password = excluded.password, updated_at = excluded.updated_at`, id, JSON.stringify(n.cfg), sealed, Date.now());
    if (other) {
      db.run('DELETE FROM ad_computers WHERE corp = ?', id);
      db.run('UPDATE ad_links SET last_at = NULL, last_ok = NULL, last_reason = NULL, complete = NULL, count = NULL WHERE corp = ?', id);
    }
    if (rebased) db.run('UPDATE ad_links SET complete = 0, last_reason = ? WHERE corp = ? AND complete = 1', '기준 DN 을 바꾼 뒤 아직 다시 읽지 않았습니다 — 앞서 읽은 목록에 없는 서버는 가입 여부를 모름으로 둡니다', id);
  });
  return { ok: true, droppedPassword: moved && !given && !!prev?.password };
}

export async function removeLink(corp) {
  const db = await pwDb();
  db.tx(() => { db.run('DELETE FROM ad_computers WHERE corp = ?', String(corp)); db.run('DELETE FROM ad_links WHERE corp = ?', String(corp)); });
  return { ok: true };
}

/* ── LDAP 읽기(중앙 · 엣지 공용) ─────────────────────────────────────────── */

const ATTRS = ['name', 'dNSHostName', 'operatingSystem', 'lastLogonTimestamp', 'userAccountControl', 'ms-Mcs-AdmPwdExpirationTime', 'msLAPS-PasswordExpirationTime'];
const fileTimeMs = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n / 10_000 - 11_644_473_600_000) : null; };

/** LDAP 항목 → 요약(순수). 이름을 못 읽으면 null — 부른 쪽이 **센다**(버리고 잊으면 그 이름의 서버가 '미가입' 이 된다). 글자 칸은 중앙 정제(sanitizeComputers)와 같은 글자만 남긴다(회신 크기 산수). */
export function computerOf(attrs = {}) {
  const one = (k) => { const v = attrs[k]; return Array.isArray(v) ? v[0] : v; };
  const name = s(one('name'), 64).toLowerCase();
  if (!/^[a-z0-9_-]{1,63}$/.test(name)) return null;
  const uac = Number(one('userAccountControl'));
  const has = (k) => one(k) != null && String(one(k)) !== '';
  return {
    name, dns: s(one('dNSHostName'), 255).toLowerCase().replace(/[^a-z0-9.-]/g, ''), os: s(one('operatingSystem'), 80).replace(/[^\w .()-]/g, ''), lastLogon: fileTimeMs(one('lastLogonTimestamp')),
    // dc: 쓰기 가능 DC(SERVER_TRUST_ACCOUNT 0x2000) + 읽기 전용 DC(PARTIAL_SECRETS_ACCOUNT 0x4000000 — v3.116: RODC 가 '아님' 으로 나왔다)
    disabled: Number.isFinite(uac) ? (uac & 0x2) !== 0 : null, dc: Number.isFinite(uac) ? (uac & 0x2000) !== 0 || (uac & 0x4000000) !== 0 : null,
    // laps: 속성이 **보이면** true, 안 보이면 null(모름) — '없음' 과 '읽기 권한 없음' 을 LDAP 응답으로는 가를 수 없다(v3.116 점검 C6: false 로 단정해 LAPS 제외가 한 대도 걸리지 않았다).
    //   '없음'(false)은 그 법인 목록에서 한 대라도 속성이 보였을 때만 말한다 — lapsResolved(목록 단위 · syncCorp).
    laps: has('ms-Mcs-AdmPwdExpirationTime') || has('msLAPS-PasswordExpirationTime') ? true : null,
  };
}

/**
 * 목록 단위의 LAPS 판정(순수 · 정제된 목록 — laps: 1|0|null): 한 대라도 속성이 보였으면(읽기 계정이 그 속성을 읽을 수 있다) 안 보인 서버는 '없음'(0),
 * 한 대도 안 보였으면 전부 모름(null — 권한이 없는지 LAPS 를 안 쓰는지 알 수 없다). 옛 판 엣지가 보낸 false 도 같은 규칙으로 다시 읽는다.
 */
export function lapsResolved(list) {
  const any = list.some((c) => c.laps === 1);
  return list.map((c) => ({ ...c, laps: c.laps === 1 ? 1 : any ? 0 : null }));
}

/**
 * 검색 참조(searchReference)가 **하위 도메인**을 가리키는가(순수) — 그 도메인의 컴퓨터는 이 목록에 없다(v3.116 점검 C10).
 * DomainDnsZones · ForestDnsZones(애플리케이션 파티션) · CN=Configuration · CN=Schema 참조는 컴퓨터 계정이 사는 곳이 아니라 세지 않는다.
 * 해석하지 못한 참조는 센다(모르면 '끝까지 읽음' 이라고 하지 않는다).
 */
export function isDomainReferral(uri) {
  const u = String(uri ?? '').slice(0, 600);
  const m = /^ldaps?:\/\/[^/]{0,255}\/([^?]{0,300})/i.exec(u);
  if (!m) return true;
  let dn = m[1]; try { dn = decodeURIComponent(dn); } catch { /* 원문으로 본다 */ }
  dn = dn.trim().toLowerCase();
  if (!dn.startsWith('dc=')) return false;                                   // CN=Configuration · CN=Schema 등
  return !/^dc=(domaindnszones|forestdnszones)\s*,/.test(dn);
}

/**
 * 컴퓨터 목록을 페이지 단위로 읽는다. 반환 { ok, complete, computers, unreadable, referrals, refsCounted:true } | { ok:false, reason, auth? }.
 *  · refsCounted: 이 판의 읽기는 하위 도메인 참조를 센다는 표지 — 중앙은 이 칸이 없는 회신(이전 판 엣지)을 '끝까지 읽음' 으로 믿지 않는다(v3.141 반증 D-9). 세는 자리(onReference)를 바꾸면 함께 볼 것.
 *  · 이름을 못 읽은 항목이 하나라도 있으면 complete=false 다(unreadable 에 개수) — 그 컴퓨터가 어느 서버인지 모르므로 이 법인의 '미가입' 을 단정할 수 없다(v3.94).
 *  · 전체 시한(deadlineMs) · 밖에서 준 signal 이 닿으면 접속을 끊고 실패로 돌려준다(읽다 만 목록을 '끝까지 읽음' 으로 쓰지 않는다).
 * @param {{url:string, baseDn:string, bindDn:string, caPem?:string}} cfg · @param {string} password
 */
export async function fetchComputers(cfg, password, { _ldap = null, signal = null, deadlineMs = AD_FETCH_MS } = {}) {
  // v3.116 점검 C9: 저장(normalizeLink)만 스킴을 봤다 — 이 함수도 스스로 본다(엣지는 중앙이 준 주소를 그대로 받는다). 평문 LDAP 로 읽기 계정 비밀번호를 보내지 않는다.
  if (!/^ldaps:\/\//i.test(String(cfg?.url ?? '').slice(0, 16))) return { ok: false, reason: 'AD 주소가 ldaps:// 가 아닙니다 — 암호화 연결로만 읽습니다' };
  const ldap = _ldap || (await import('ldapjs')).default;
  const { parseCaBundle } = await import('../auth/ad.js');
  const tlsOptions = { rejectUnauthorized: true };
  if (cfg.caPem) { const ca = parseCaBundle(cfg.caPem); if (ca.error) return { ok: false, reason: '사설 CA 를 읽지 못했습니다' }; if (ca.certs?.length) tlsOptions.ca = ca.certs; }
  const client = ldap.createClient({ url: cfg.url, timeout: T_MS, connectTimeout: 15_000, tlsOptions, reconnect: false });
  const computers = []; let complete = false; let unreadable = 0; let referrals = 0;
  // 전체 시한 — 연결 · 로그인 · 검색 단계마다 '끊김' 과 경주시킨다(ldapjs 의 timeout 은 요청 하나의 시한이라 페이지가 이어지는 동안은 끝이 없다)
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), Math.max(1_000, Number(deadlineMs) || AD_FETCH_MS)); timer.unref?.();
  const onOuter = () => ac.abort();
  if (signal) { if (signal.aborted) ac.abort(); else signal.addEventListener('abort', onOuter, { once: true }); }
  const cut = new Promise((_, reject) => { const f = () => { try { client.destroy(); } catch { /* 이미 닫힘 */ } reject(Object.assign(new Error('deadline'), { stage: 'deadline' })); }; if (ac.signal.aborted) f(); else ac.signal.addEventListener('abort', f, { once: true }); });
  cut.catch(() => {});
  const within = (p) => Promise.race([p, cut]);
  try {
    await within(new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(Object.assign(new Error('connect timeout'), { stage: 'connect' })), 15_000);
      for (const ev of ['error', 'connectError', 'connectTimeout', 'connectRefused', 'setupError']) client.on(ev, (e) => { clearTimeout(t); reject(Object.assign(e instanceof Error ? e : new Error(String(e)), { stage: 'connect' })); });
      client.on('connect', () => { clearTimeout(t); resolve(); });
    }));
    await within(new Promise((resolve, reject) => client.bind(cfg.bindDn, password, (err) => (err ? reject(Object.assign(err, { stage: 'bind' })) : resolve()))));
    await within(new Promise((resolve, reject) => {
      client.search(cfg.baseDn, { filter: '(objectCategory=computer)', scope: 'sub', attributes: ATTRS, paged: { pageSize: 500 }, sizeLimit: 0, timeLimit: 120 }, (err, res) => {
        if (err) return reject(Object.assign(err, { stage: 'search' }));
        res.on('searchEntry', (entry) => {
          if (computers.length >= AD_MAX) return;
          const attrs = {};
          for (const a of entry.pojo?.attributes || entry.attributes || []) attrs[a.type] = a.values || a.vals;
          const c = computerOf(attrs);
          if (c) computers.push(c); else unreadable += 1;
        });
        // 하위 도메인 참조 — 따라가지 않는다(읽기 계정을 다른 서버로 보내지 않는다). 센 만큼 '끝까지 읽음' 이 아니다.
        //   v3.141 H10(재현): 쪽 나눔(paged) 검색의 `res`(ldapjs SearchPager)는 항목만 넘기고 **참조를 넘기지 않는다** — 하위 도메인이 있어도 0건으로 세어 '끝까지 읽음' 이 됐다.
        //   클라이언트가 참조를 내는 안쪽 통로(`childEmitter`)에도 건다. 같은 참조는 쪽마다 다시 올 수 있어 한 번만 센다(주소를 못 읽은 참조는 개체로 가른다).
        const seenRefs = new Set();
        const onReference = (ref) => {
          const uris = ref?.pojo?.uris || ref?.uris || [];
          const list = Array.isArray(uris) ? uris.slice(0, 16).map((u) => String(u ?? '').slice(0, 600)) : [];
          const id = list.length ? list.map((u) => u.toLowerCase()).sort().join('\n') : ref;
          if (seenRefs.has(id)) return;
          if (seenRefs.size < 10_000) seenRefs.add(id);
          if (!list.length || list.some(isDomainReferral)) referrals += 1;
        };
        for (const em of new Set([res, res.childEmitter])) em?.on?.('searchReference', onReference);
        res.on('error', (e) => reject(Object.assign(e, { stage: 'search' })));
        res.on('end', (r) => { complete = (r?.status ?? 0) === 0 && computers.length < AD_MAX; resolve(); });
      });
    }));
    return { ok: true, complete: complete && unreadable === 0 && referrals === 0, computers, unreadable, referrals, refsCounted: true };
  } catch (e) {
    const auth = e?.stage === 'bind' && (/InvalidCredentials/i.test(String(e?.name || '')) || Number(e?.code) === 49);
    const reason = auth ? '읽기 전용 계정 인증이 거부되었습니다(다시 시도하지 않습니다 — 계정 · 비밀번호를 확인하세요)' : e?.stage === 'deadline' ? '시한 안에 목록을 다 읽지 못해 끊었습니다(이전 목록은 그대로 둡니다)' : e?.stage === 'connect' ? 'AD 서버에 연결하지 못했습니다(주소 · 인증서 · 방화벽)' : e?.stage === 'bind' ? 'AD 로그인 단계에서 실패했습니다' : '컴퓨터 목록을 읽는 중 끊겼습니다';
    return { ok: false, reason, auth, partial: computers.length };
  } finally { clearTimeout(timer); signal?.removeEventListener?.('abort', onOuter); try { client.unbind(() => {}); } catch { /* 이미 닫힘 */ } try { client.destroy(); } catch { /* */ } }
}

/** 받은 목록의 정제(엣지가 보낸 것 포함) — 아는 필드만 · 상한. */
export function sanitizeComputers(list) { return sanitizeComputersCounted(list).list; }
/** 정제 + **버린 수**(이름을 못 읽은 항목 · 상한 밖 — 같은 이름의 중복은 세지 않는다) · 그 가운데 상한 밖의 수(`over` — 이름을 못 읽은 것이 아니다). 버린 것이 있으면 부른 쪽이 '끝까지 읽음' 으로 두지 않는다. */
export function sanitizeComputersCounted(list) {
  const out = []; const seen = new Set(); let dropped = 0;
  const arr = Array.isArray(list) ? list : [];
  const over = Math.max(0, arr.length - AD_MAX);
  dropped += over;
  for (const c of arr.slice(0, AD_MAX)) {
    if (!c || typeof c !== 'object') { dropped += 1; continue; }
    const name = typeof c.name === 'string' ? c.name.toLowerCase() : '';
    if (!/^[a-z0-9_-]{1,63}$/.test(name)) { dropped += 1; continue; }
    if (seen.has(name)) continue;
    seen.add(name);
    const b = (v) => (v === true ? 1 : v === false ? 0 : null);
    out.push({ name, dns: typeof c.dns === 'string' ? c.dns.slice(0, 255).replace(/[^a-z0-9.-]/g, '') : '', os: typeof c.os === 'string' ? c.os.slice(0, 80).replace(/[^\w .()-]/g, '') : '', lastLogon: Number.isFinite(c.lastLogon) && c.lastLogon > 0 ? Math.round(c.lastLogon) : null, disabled: b(c.disabled), dc: b(c.dc), laps: b(c.laps) });
  }
  return { list: out, dropped, over };
}

/** 지금 읽기 — 그 법인의 담당(중앙 | 법인 엣지)이 읽는다. */
export async function syncCorp(corp, { _fetch = null, _exec = null } = {}) {
  const id = String(corp || '');
  const db = await pwDb();
  const row = db.get('SELECT cfg, password FROM ad_links WHERE corp = ?', id);
  if (!row) throw opError(404, '이 법인의 AD 연결이 없습니다');
  if (!row.password) throw opError(400, '읽기 전용 계정의 비밀번호가 없습니다 — 다시 넣어 저장하세요');
  const pw = openStrict(row.password);
  if (!pw.ok) throw opError(503, '저장된 비밀번호를 열지 못했습니다(암호화 키를 확인하세요)');
  const link = jparse(row.cfg, {}); const { caPem, url, baseDn, bindDn } = link;
  const cfg = { url, baseDn, bindDn, caPem };
  // 데모(mock)는 실제 서버에 접속하지 않는다(v3.141 F-31 — 비밀번호 변경의 통로는 가짜인데 AD 읽기만 적어 둔 주소로 실제 LDAPS 연결을 열었다)
  if (!_fetch && demoNow()) throw opError(409, '데모에서는 AD 서버에 접속하지 않습니다 — 연결 저장까지만 해 볼 수 있습니다', { code: 'demo' });
  let exec = _exec; let moved = () => false;
  if (!exec) {
    // 서버 비밀번호 변경과 같은 판정(지금 등록부 · 확인된 담당만). 담당을 모르거나 어긋나거나 확인하지 못했거나 등록부에 없는 법인이면 아무도 읽지 않는다 — 예전에는 엣지가 아니면 전부 중앙이 읽어,
    //   중앙이 그 법인의 AD 에 읽기 계정 비밀번호로 직접 붙었다(v3.141 반증 D-11 재현 — 법인마다 사설 대역이 겹쳐 다른 서버일 수도 있다)
    const duty = await execNow('esxi'); const of = (ask) => ask({ key: 'esxi:', corp: id }); const at = of(duty);
    if (at.reason) throw opError(409, `AD 목록을 읽지 않았습니다. ${reasonText(at.reason)}`, { code: at.reason });
    exec = at.exec; moved = () => { const now = of(duty.again()); return !!now.reason || !sameExec(now.exec, exec); };   // 등록부를 못 읽으면 던진다 — 내주지 않는다
  }
  // 회신은 읽기 시작 때의 연결 것이다 — 그사이 연결이 바뀌었거나 지워졌는지는 여기 하나로 본다(엣지가 묶음을 가져가기 직전 · 저장 직전)
  const same = () => { const now = db.get('SELECT cfg FROM ad_links WHERE corp = ?', id); return !!now && connOf(jparse(now.cfg, {})) === connOf(link); };
  let r;
  if (exec === 'local') r = await (_fetch || fetchComputers)(cfg, pw.value);
  else {
    const { enqueueEdgeJob } = await import('./edgeOps.js');
    const e = await enqueueEdgeJob(exec.slice(5), 'ad', { cfg }, { password: pw.value }, { guard: () => (!same() ? CONN_CHANGED : moved() ? DUTY_CHANGED : null) });   // 지우거나 바꾼 연결의 비밀번호는 내주지 않는다 · 줄을 서 있는 동안 그 엣지 이름이 다른 법인으로 넘어갔을 수도 있다(5차 재현)
    // 엣지가 보낸 사유 문구는 싣지 않는다(정제 밖 — 회차 메모와 같은 규칙 · v3.93 점검 ④-6). 실패는 고정 문구로만 남긴다.
    r = e.ok ? (e.result && typeof e.result === 'object' ? (e.result.ok === false ? { ok: false, reason: '법인 엣지가 AD 조회에 실패했습니다 — 그 엣지의 포탈 로그를 확인하세요' } : e.result) : { ok: false, reason: '엣지 응답을 읽지 못했습니다' }) : { ok: false, reason: e.reason };
  }
  const ts = Date.now();
  // 연결이 바뀌었으면 성공도 실패도 적지 않는다(v3.141 반증 D-8 — 재현: 옛 도메인의 목록이 새 연결에 '끝까지 읽음' 으로 저장됐다). 대조와 저장은 한 트랜잭션.
  const save = (write) => db.tx(() => { if (!same()) return false; write(); return true; });
  // 앞서 읽은 목록은 지우지 않는다 — 다만 '끝까지 읽음' 이 아니다
  const fail = (reason) => { const why = String(reason || '실패').slice(0, 300); return { ok: false, reason: save(() => db.run('UPDATE ad_links SET last_at = ?, last_ok = 0, last_reason = ?, complete = 0 WHERE corp = ?', ts, why, id)) ? why : CONN_CHANGED }; };
  if (!r.ok) return fail(r.reason);
  // v3.141 E15 ①: 목록이 배열이 아니면 '0대' 가 아니라 읽지 못한 것이다(예전에는 빈 목록으로 저장돼 앞서 읽은 도메인 컨트롤러 · LAPS 표지가 지워지고 그 법인 전부가 '미가입' 이 됐다)
  if (!Array.isArray(r.computers)) return fail('회신에서 컴퓨터 목록을 읽지 못했습니다 — 앞서 읽은 목록은 그대로 두고, 그 목록에 없는 서버는 가입 여부를 모름으로 둡니다');
  const cleaned = sanitizeComputersCounted(r.computers);
  const list = lapsResolved(cleaned.list);   // LAPS '없음' 은 목록에서 한 대라도 속성이 보였을 때만(아니면 모름)
  const referrals = Number.isInteger(r.referrals) && r.referrals > 0 ? Math.min(r.referrals, 1_000_000) : 0;
  const capped = r.computers.length >= AD_MAX;   // v3.141 H23: 상한에 닿은 것은 '이름을 못 읽은 항목' 이 아니다 — 사유를 따로 적는다
  // 이름을 못 읽은 항목(읽은 쪽이 센 것 + 정제가 버린 것)이 있으면 '끝까지 읽음' 이 아니다 — 그 컴퓨터가 어느 서버인지 몰라 '미가입' 을 단정할 수 없다(v3.94)
  const unreadable = (Number.isInteger(r.unreadable) && r.unreadable > 0 ? Math.min(r.unreadable, 1_000_000) : 0) + cleaned.dropped - cleaned.over;
  const counted = r.refsCounted === true;   // 하위 도메인 참조를 셌다고 말한 회신만(adMark.js) — 이전 판 엣지는 이 칸이 없다
  const complete = adListWhole({ complete: r.complete === true && counted && unreadable === 0 && referrals === 0 && !capped, baseDn, count: list.length });
  const why = complete ? '' : partialReason({ count: list.length, referrals, unreadable, capped, rootDn: isDomainRootDn(baseDn), counted });
  // v3.141 E15 ②: 도메인에는 적어도 도메인 컨트롤러 한 대가 있다 — 0대는 '없다' 가 아니라 보지 못한 것이다. 빈 목록으로 덮지 않고 실패와 같은 길로 사유를 남긴다(화면은 실패일 때 사유를 보인다)
  if (!list.length) return fail(why);
  const stored = save(() => {
    db.run('DELETE FROM ad_computers WHERE corp = ?', id);
    for (const c of list) db.run('INSERT INTO ad_computers (corp, name, dns, os, last_logon, disabled, dc, laps) VALUES (?,?,?,?,?,?,?,?)', id, c.name, c.dns, c.os, c.lastLogon, c.disabled, c.dc, c.laps);
    db.run('UPDATE ad_links SET cfg = ?, last_at = ?, last_ok = 1, last_reason = ?, complete = ?, count = ? WHERE corp = ?', JSON.stringify({ ...link, refsAt: counted ? ts : undefined }), ts, why, complete ? 1 : 0, list.length, id);
  });
  return stored ? { ok: true, complete, count: list.length, unreadable } : { ok: false, reason: CONN_CHANGED };
}

export async function listComputers(corp, { limit = AD_MAX } = {}) {
  const db = await pwDb();
  return db.all('SELECT name, dns, os, last_logon, disabled, dc, laps FROM ad_computers WHERE corp = ? ORDER BY name LIMIT ?', String(corp), Math.floor(limit))
    .map((c) => ({ name: c.name, dns: c.dns || '', os: c.os || '', lastLogon: c.last_logon ?? null, disabled: c.disabled == null ? null : c.disabled === 1, dc: c.dc == null ? null : c.dc === 1, laps: c.laps == null ? null : c.laps === 1 }));
}
