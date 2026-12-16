/**
 * pwrotate/ad.js — 법인별 AD 컴퓨터 목록 연결(가입 여부 판정용). 법인 : vCenter : 도메인 = 1:1:1(2026-12-16 사용자 확인).
 *
 *  · 읽기 전용 계정의 비밀번호는 **항상 봉인**해 `pwrotate.db ad_links.password` 에 둔다. 응답에는 있다 · 없다만 싣는다.
 *    주소(URL) · 계정이 바뀌면 저장 비밀번호를 승계하지 않는다(옛 비밀번호가 새 서버로 가지 않게).
 *  · 전송은 **ldaps:// 만** 받는다(인증서 검증 켬 · 사설 CA 는 PEM 으로). 평문 · 검증 끔 선택지는 만들지 않았다.
 *  · 읽는 것: 컴퓨터 이름 · 전체 이름 · 운영체제 · 마지막 접속 · 사용 중지 · 도메인 컨트롤러 여부 · LAPS 만료 시각 속성의 **유무**. LAPS 비밀번호 속성은 요청하지 않는다.
 *  · 목록을 **끝까지 읽었을 때만** complete=1 이다. 덜 읽었거나 실패하면 이전 목록을 지우지 않고 '끝까지 못 읽음' 으로 남긴다 — 그 법인 서버는 가입 여부 '모름' 이 된다.
 *  · 자동 주기 조회를 하지 않는다(사람이 '지금 읽기' 를 누를 때만 — 읽기 계정 잠금 방지). 인증 거부는 그대로 보여 주고 다시 시도하지 않는다.
 *  · 법인 엣지가 맡은 법인은 엣지가 읽어 요약만 올린다(edgeOps 'ad').
 * ⚠ 정직한 한계: 실제 AD 에 붙여 보지 못했다(이 환경에 AD 가 없다). LAPS 속성을 읽기 계정으로 볼 수 있는지는 현장 권한에 따라 다르다 — 못 읽으면 laps=모름(null).
 */
import { ssrfBlockReason } from '../util/ssrfBlock.js';
import { pwDb, jparse } from './db.js';
import { sealAlways, openStrict } from './vault.js';

export const AD_MAX = 20_000;
const T_MS = 30_000;
const DN_RE = /^[^\r\n\0]{3,400}$/;
const s = (v, n = 400) => String(v ?? '').trim().slice(0, n);
const opError = (status, reason) => Object.assign(new Error(reason), { status, expose: true });

export function normalizeLink(input = {}) {
  const url = s(input.url, 300);
  if (!/^ldaps:\/\/[A-Za-z0-9.-]{1,253}(:\d{1,5})?\/?$/.test(url)) return { ok: false, reason: 'AD 주소는 ldaps://호스트[:포트] 형식만 받습니다(암호화 연결만)' };
  const baseDn = s(input.baseDn); const bindDn = s(input.bindDn);
  if (!DN_RE.test(baseDn) || !/=/.test(baseDn)) return { ok: false, reason: '검색 기준 DN 을 넣으세요(예: DC=corp,DC=example,DC=com)' };
  if (!DN_RE.test(bindDn)) return { ok: false, reason: '읽기 전용 계정(DN 또는 계정@도메인)을 넣으세요' };
  const caPem = typeof input.caPem === 'string' ? input.caPem.slice(0, 64_000) : '';
  if (caPem && !/-----BEGIN CERTIFICATE-----/.test(caPem)) return { ok: false, reason: '사설 CA 는 PEM 형식이어야 합니다' };
  { const why = ssrfBlockReason(url.replace(/^ldaps:/, 'https:')); if (why) return { ok: false, reason: `AD 주소를 쓸 수 없습니다 — ${why}` }; }   // v3.93 점검 ④-5: 루프백 · 링크 로컬 · 메타데이터 주소로 읽기 계정 비밀번호를 보내지 않는다
  return { ok: true, cfg: { url: url.replace(/\/$/, ''), baseDn, bindDn, caPem, domain: s(input.domain, 120).replace(/[^\w.-]/g, '') } };
}

export async function listLinks() {
  const db = await pwDb();
  return db.all('SELECT corp, cfg, password IS NOT NULL AS has_pw, updated_at, last_at, last_ok, last_reason, complete, count FROM ad_links ORDER BY corp').map((r) => {
    const c = jparse(r.cfg, {});
    return { corp: r.corp, url: c.url || '', baseDn: c.baseDn || '', bindDn: c.bindDn || '', domain: c.domain || '', hasCa: !!c.caPem, hasPassword: !!r.has_pw, updatedAt: r.updated_at ?? null, lastAt: r.last_at ?? null, lastOk: r.last_ok == null ? null : r.last_ok === 1, lastReason: r.last_reason || '', complete: r.complete === 1, count: r.count ?? null };
  });
}

export async function saveLink(corp, input = {}) {
  const id = s(corp, 128);
  if (!id) throw opError(400, '법인을 고르지 않았습니다');
  const n = normalizeLink(input);
  if (!n.ok) throw opError(400, n.reason);
  const db = await pwDb();
  const prev = db.get('SELECT cfg, password FROM ad_links WHERE corp = ?', id);
  const pc = jparse(prev?.cfg, {});
  const moved = !!prev && (pc.url !== n.cfg.url || String(pc.bindDn || '').toLowerCase() !== n.cfg.bindDn.toLowerCase());
  const given = typeof input.password === 'string' && input.password !== '';
  const sealed = given ? sealAlways(input.password) : (moved ? null : (prev?.password || null));
  if (!n.cfg.caPem && !('caPem' in input) && pc.caPem) n.cfg.caPem = pc.caPem;
  db.run(`INSERT INTO ad_links (corp, cfg, password, updated_at) VALUES (?,?,?,?)
          ON CONFLICT(corp) DO UPDATE SET cfg = excluded.cfg, password = excluded.password, updated_at = excluded.updated_at`, id, JSON.stringify(n.cfg), sealed, Date.now());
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

/** LDAP 항목 → 요약(순수). */
export function computerOf(attrs = {}) {
  const one = (k) => { const v = attrs[k]; return Array.isArray(v) ? v[0] : v; };
  const name = s(one('name'), 64).toLowerCase();
  if (!/^[a-z0-9_-]{1,63}$/.test(name)) return null;
  const uac = Number(one('userAccountControl'));
  const has = (k) => one(k) != null && String(one(k)) !== '';
  return {
    name, dns: s(one('dNSHostName'), 255).toLowerCase(), os: s(one('operatingSystem'), 80), lastLogon: fileTimeMs(one('lastLogonTimestamp')),
    disabled: Number.isFinite(uac) ? (uac & 0x2) !== 0 : null, dc: Number.isFinite(uac) ? (uac & 0x2000) !== 0 : null,
    laps: has('ms-Mcs-AdmPwdExpirationTime') || has('msLAPS-PasswordExpirationTime'),
  };
}

/**
 * 컴퓨터 목록을 페이지 단위로 읽는다. 반환 { ok, complete, computers } | { ok:false, reason, auth? }.
 * @param {{url:string, baseDn:string, bindDn:string, caPem?:string}} cfg · @param {string} password
 */
export async function fetchComputers(cfg, password, { _ldap = null } = {}) {
  const ldap = _ldap || (await import('ldapjs')).default;
  const { parseCaBundle } = await import('../auth/ad.js');
  const tlsOptions = { rejectUnauthorized: true };
  if (cfg.caPem) { const ca = parseCaBundle(cfg.caPem); if (ca.error) return { ok: false, reason: '사설 CA 를 읽지 못했습니다' }; if (ca.certs?.length) tlsOptions.ca = ca.certs; }
  const client = ldap.createClient({ url: cfg.url, timeout: T_MS, connectTimeout: 15_000, tlsOptions, reconnect: false });
  const computers = []; let complete = false;
  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(Object.assign(new Error('connect timeout'), { stage: 'connect' })), 15_000);
      for (const ev of ['error', 'connectError', 'connectTimeout', 'connectRefused', 'setupError']) client.on(ev, (e) => { clearTimeout(t); reject(Object.assign(e instanceof Error ? e : new Error(String(e)), { stage: 'connect' })); });
      client.on('connect', () => { clearTimeout(t); resolve(); });
    });
    await new Promise((resolve, reject) => client.bind(cfg.bindDn, password, (err) => (err ? reject(Object.assign(err, { stage: 'bind' })) : resolve())));
    await new Promise((resolve, reject) => {
      client.search(cfg.baseDn, { filter: '(objectCategory=computer)', scope: 'sub', attributes: ATTRS, paged: { pageSize: 500 }, sizeLimit: 0, timeLimit: 120 }, (err, res) => {
        if (err) return reject(Object.assign(err, { stage: 'search' }));
        res.on('searchEntry', (entry) => {
          if (computers.length >= AD_MAX) return;
          const attrs = {};
          for (const a of entry.pojo?.attributes || entry.attributes || []) attrs[a.type] = a.values || a.vals;
          const c = computerOf(attrs);
          if (c) computers.push(c);
        });
        res.on('error', (e) => reject(Object.assign(e, { stage: 'search' })));
        res.on('end', (r) => { complete = (r?.status ?? 0) === 0 && computers.length < AD_MAX; resolve(); });
      });
    });
    return { ok: true, complete, computers };
  } catch (e) {
    const auth = e?.stage === 'bind' && (/InvalidCredentials/i.test(String(e?.name || '')) || Number(e?.code) === 49);
    const reason = auth ? '읽기 전용 계정 인증이 거부되었습니다(다시 시도하지 않습니다 — 계정 · 비밀번호를 확인하세요)' : e?.stage === 'connect' ? 'AD 서버에 연결하지 못했습니다(주소 · 인증서 · 방화벽)' : e?.stage === 'bind' ? 'AD 로그인 단계에서 실패했습니다' : '컴퓨터 목록을 읽는 중 끊겼습니다';
    return { ok: false, reason, auth, partial: computers.length };
  } finally { try { client.unbind(() => {}); } catch { /* 이미 닫힘 */ } try { client.destroy(); } catch { /* */ } }
}

/** 받은 목록의 정제(엣지가 보낸 것 포함) — 아는 필드만 · 상한. */
export function sanitizeComputers(list) {
  const out = []; const seen = new Set();
  for (const c of Array.isArray(list) ? list.slice(0, AD_MAX) : []) {
    if (!c || typeof c !== 'object') continue;
    const name = typeof c.name === 'string' ? c.name.toLowerCase() : '';
    if (!/^[a-z0-9_-]{1,63}$/.test(name) || seen.has(name)) continue;
    seen.add(name);
    const b = (v) => (v === true ? 1 : v === false ? 0 : null);
    out.push({ name, dns: typeof c.dns === 'string' ? c.dns.slice(0, 255).replace(/[^a-z0-9.-]/g, '') : '', os: typeof c.os === 'string' ? c.os.slice(0, 80).replace(/[^\w .()-]/g, '') : '', lastLogon: Number.isFinite(c.lastLogon) && c.lastLogon > 0 ? Math.round(c.lastLogon) : null, disabled: b(c.disabled), dc: b(c.dc), laps: b(c.laps) });
  }
  return out;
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
  const { caPem, url, baseDn, bindDn } = jparse(row.cfg, {});
  const cfg = { url, baseDn, bindDn, caPem };
  let exec = _exec;
  if (!exec) { const { loadTargets } = await import('./targets.js'); const { execMap } = await loadTargets('esxi'); const tg = execMap.get(id); exec = tg?.where === 'edge' ? `edge:${tg.agent}` : 'local'; }
  let r;
  if (exec === 'local') r = await (_fetch || fetchComputers)(cfg, pw.value);
  else {
    const { enqueueEdgeJob } = await import('./edgeOps.js');
    const e = await enqueueEdgeJob(exec.slice(5), 'ad', { cfg }, { password: pw.value });
    // 엣지가 보낸 사유 문구는 싣지 않는다(정제 밖 — 회차 메모와 같은 규칙 · v3.93 점검 ④-6). 실패는 고정 문구로만 남긴다.
    r = e.ok ? (e.result && typeof e.result === 'object' ? (e.result.ok === false ? { ok: false, reason: '법인 엣지가 AD 조회에 실패했습니다 — 그 엣지의 포탈 로그를 확인하세요' } : e.result) : { ok: false, reason: '엣지 응답을 읽지 못했습니다' }) : { ok: false, reason: e.reason };
  }
  const ts = Date.now();
  if (!r.ok) {
    db.run('UPDATE ad_links SET last_at = ?, last_ok = 0, last_reason = ?, complete = 0 WHERE corp = ?', ts, String(r.reason || '실패').slice(0, 200), id);   // 이전 목록은 지우지 않는다 — 다만 '끝까지 읽음' 이 아니다
    return { ok: false, reason: String(r.reason || '실패').slice(0, 200) };
  }
  const list = sanitizeComputers(r.computers);
  const complete = r.complete === true;
  db.tx(() => {
    db.run('DELETE FROM ad_computers WHERE corp = ?', id);
    for (const c of list) db.run('INSERT INTO ad_computers (corp, name, dns, os, last_logon, disabled, dc, laps) VALUES (?,?,?,?,?,?,?,?)', id, c.name, c.dns, c.os, c.lastLogon, c.disabled, c.dc, c.laps);
    db.run('UPDATE ad_links SET last_at = ?, last_ok = 1, last_reason = ?, complete = ?, count = ? WHERE corp = ?', ts, complete ? '' : '목록을 끝까지 읽지 못했습니다 — 가입 여부는 모름으로 둡니다', complete ? 1 : 0, list.length, id);
  });
  return { ok: true, complete, count: list.length };
}

export async function listComputers(corp, { limit = AD_MAX } = {}) {
  const db = await pwDb();
  return db.all('SELECT name, dns, os, last_logon, disabled, dc, laps FROM ad_computers WHERE corp = ? ORDER BY name LIMIT ?', String(corp), Math.floor(limit))
    .map((c) => ({ name: c.name, dns: c.dns || '', os: c.os || '', lastLogon: c.last_logon ?? null, disabled: c.disabled == null ? null : c.disabled === 1, dc: c.dc == null ? null : c.dc === 1, laps: c.laps == null ? null : c.laps === 1 }));
}
