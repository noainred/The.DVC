/**
 * pwrotate/ad.js — 법인별 AD 컴퓨터 목록 연결(가입 여부 판정용). 법인 : vCenter : 도메인 = 1:1:1(2026-12-16 사용자 확인).
 *
 *  · 읽기 전용 계정의 비밀번호는 **항상 봉인**해 `pwrotate.db ad_links.password` 에 둔다. 응답에는 있다 · 없다만 싣는다.
 *    주소(URL) · 계정 · **신뢰 재료(사설 CA)**가 바뀌면 저장 비밀번호를 승계하지 않는다(옛 비밀번호가 새 서버 · 다른 인증서를 내미는 서버로 가지 않게 — v3.94).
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
/** 목록 읽기 전체 시한(연결 · 로그인 · 페이지 전부) — 엣지 위임의 실행 시한(edgeOps AD 회신 시한 − 여유)과 같은 값. 넘으면 끊고 '끝까지 못 읽음' 으로 남긴다(v3.94: 예전에는 전체 시한이 없었다). */
export const AD_FETCH_MS = 180_000;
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
  if (!n.cfg.caPem && !('caPem' in input) && pc.caPem) n.cfg.caPem = pc.caPem;   // CA 칸을 보내지 않았으면 유지(비교보다 먼저 — 유지한 것을 '바뀜' 으로 보지 않게)
  // 접속처 = 주소 · 계정 · 신뢰 재료(CA). CA 만 바꿔도(넣기 · 빼기 · 다른 CA) 저장 비밀번호를 승계하지 않는다(util/secretCarry.js 규칙 — v3.94:
  //   예전에는 CA 를 자기 것으로 바꾼 저장이 옛 비밀번호를 물려받아, 그 CA 로 서명한 인증서를 내미는 서버가 읽기 계정 비밀번호를 받았다).
  const pem = (v) => String(v || '').replace(/\s/g, '');
  const moved = !!prev && (pc.url !== n.cfg.url || String(pc.bindDn || '').toLowerCase() !== n.cfg.bindDn.toLowerCase() || pem(pc.caPem) !== pem(n.cfg.caPem));
  const given = typeof input.password === 'string' && input.password !== '';
  const sealed = given ? sealAlways(input.password) : (moved ? null : (prev?.password || null));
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
 * 컴퓨터 목록을 페이지 단위로 읽는다. 반환 { ok, complete, computers, unreadable } | { ok:false, reason, auth? }.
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
        res.on('searchReference', (ref) => {
          const uris = ref?.pojo?.uris || ref?.uris || [];
          if (!Array.isArray(uris) || !uris.length || uris.slice(0, 16).some(isDomainReferral)) referrals += 1;
        });
        res.on('error', (e) => reject(Object.assign(e, { stage: 'search' })));
        res.on('end', (r) => { complete = (r?.status ?? 0) === 0 && computers.length < AD_MAX; resolve(); });
      });
    }));
    return { ok: true, complete: complete && unreadable === 0 && referrals === 0, computers, unreadable, referrals };
  } catch (e) {
    const auth = e?.stage === 'bind' && (/InvalidCredentials/i.test(String(e?.name || '')) || Number(e?.code) === 49);
    const reason = auth ? '읽기 전용 계정 인증이 거부되었습니다(다시 시도하지 않습니다 — 계정 · 비밀번호를 확인하세요)' : e?.stage === 'deadline' ? '시한 안에 목록을 다 읽지 못해 끊었습니다(이전 목록은 그대로 둡니다)' : e?.stage === 'connect' ? 'AD 서버에 연결하지 못했습니다(주소 · 인증서 · 방화벽)' : e?.stage === 'bind' ? 'AD 로그인 단계에서 실패했습니다' : '컴퓨터 목록을 읽는 중 끊겼습니다';
    return { ok: false, reason, auth, partial: computers.length };
  } finally { clearTimeout(timer); signal?.removeEventListener?.('abort', onOuter); try { client.unbind(() => {}); } catch { /* 이미 닫힘 */ } try { client.destroy(); } catch { /* */ } }
}

/** 받은 목록의 정제(엣지가 보낸 것 포함) — 아는 필드만 · 상한. */
export function sanitizeComputers(list) { return sanitizeComputersCounted(list).list; }
/** 정제 + **버린 수**(이름을 못 읽은 항목 · 상한 밖 — 같은 이름의 중복은 세지 않는다). 버린 것이 있으면 부른 쪽이 '끝까지 읽음' 으로 두지 않는다. */
export function sanitizeComputersCounted(list) {
  const out = []; const seen = new Set(); let dropped = 0;
  const arr = Array.isArray(list) ? list : [];
  if (arr.length > AD_MAX) dropped += arr.length - AD_MAX;
  for (const c of arr.slice(0, AD_MAX)) {
    if (!c || typeof c !== 'object') { dropped += 1; continue; }
    const name = typeof c.name === 'string' ? c.name.toLowerCase() : '';
    if (!/^[a-z0-9_-]{1,63}$/.test(name)) { dropped += 1; continue; }
    if (seen.has(name)) continue;
    seen.add(name);
    const b = (v) => (v === true ? 1 : v === false ? 0 : null);
    out.push({ name, dns: typeof c.dns === 'string' ? c.dns.slice(0, 255).replace(/[^a-z0-9.-]/g, '') : '', os: typeof c.os === 'string' ? c.os.slice(0, 80).replace(/[^\w .()-]/g, '') : '', lastLogon: Number.isFinite(c.lastLogon) && c.lastLogon > 0 ? Math.round(c.lastLogon) : null, disabled: b(c.disabled), dc: b(c.dc), laps: b(c.laps) });
  }
  return { list: out, dropped };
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
  if (!exec) { const { loadTargets, execOf } = await import('./targets.js'); exec = execOf((await loadTargets('esxi')).execMap.get(id)); }   // 누가 맡는가의 규칙은 하나다(76회차 R76S-7 — 담당 엣지가 어긋난 법인도 이 포탈이 보냈다)
  let r;
  if (exec === 'none' || exec === 'conflict') r = { ok: false, reason: '이 법인을 맡은 곳(이 포탈이나 법인 엣지)을 정할 수 없어 읽지 않았습니다(비밀번호를 보내지 않았습니다 — 설정 › vCenter 등록·관리에서 담당 엣지를 확인하세요)' };
  else if (exec === 'local') r = await (_fetch || fetchComputers)(cfg, pw.value);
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
  const cleaned = sanitizeComputersCounted(r.computers);
  const dropped = cleaned.dropped;
  const list = lapsResolved(cleaned.list);   // LAPS '없음' 은 목록에서 한 대라도 속성이 보였을 때만(아니면 모름)
  const referrals = Number.isInteger(r.referrals) && r.referrals > 0 ? Math.min(r.referrals, 1_000_000) : 0;
  // 이름을 못 읽은 항목(읽은 쪽이 센 것 + 정제가 버린 것)이 있으면 '끝까지 읽음' 이 아니다 — 그 컴퓨터가 어느 서버인지 몰라 '미가입' 을 단정할 수 없다(v3.94)
  const unreadable = (Number.isInteger(r.unreadable) && r.unreadable > 0 ? Math.min(r.unreadable, 1_000_000) : 0) + dropped;
  const complete = r.complete === true && unreadable === 0 && referrals === 0;
  const why = complete ? '' : referrals ? `하위 도메인 참조가 ${referrals}개 있습니다(그 도메인의 컴퓨터는 읽지 않았습니다) — 가입 여부는 모름으로 둡니다` : unreadable ? `이름을 읽지 못한 항목이 ${unreadable}개 있습니다 — 가입 여부는 모름으로 둡니다` : '목록을 끝까지 읽지 못했습니다 — 가입 여부는 모름으로 둡니다';
  db.tx(() => {
    db.run('DELETE FROM ad_computers WHERE corp = ?', id);
    for (const c of list) db.run('INSERT INTO ad_computers (corp, name, dns, os, last_logon, disabled, dc, laps) VALUES (?,?,?,?,?,?,?,?)', id, c.name, c.dns, c.os, c.lastLogon, c.disabled, c.dc, c.laps);
    db.run('UPDATE ad_links SET last_at = ?, last_ok = 1, last_reason = ?, complete = ?, count = ? WHERE corp = ?', ts, why, complete ? 1 : 0, list.length, id);
  });
  return { ok: true, complete, count: list.length, unreadable };
}

export async function listComputers(corp, { limit = AD_MAX } = {}) {
  const db = await pwDb();
  return db.all('SELECT name, dns, os, last_logon, disabled, dc, laps FROM ad_computers WHERE corp = ? ORDER BY name LIMIT ?', String(corp), Math.floor(limit))
    .map((c) => ({ name: c.name, dns: c.dns || '', os: c.os || '', lastLogon: c.last_logon ?? null, disabled: c.disabled == null ? null : c.disabled === 1, dc: c.dc == null ? null : c.dc === 1, laps: c.laps == null ? null : c.laps === 1 }));
}
