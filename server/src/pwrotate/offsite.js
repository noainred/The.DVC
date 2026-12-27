/**
 * pwrotate/offsite.js — 원장의 **포탈 밖 사본**(안정성 4번 · 설계 §4-2 E5).
 *
 *  · 사본은 **내보낼 때 사람이 넣은 암호 문구**로 봉인한다(scrypt → AES-256-GCM). 포탈의 암호화 키로 봉인하지 않는다 —
 *    이 사본의 목적은 포탈 호스트(와 그 키)를 잃었을 때다. 문구는 저장하지 않는다.
 *  · 안에는 서버별 현재 · 이전 · 예정 값이 **평문으로** 들어 있다(봉인 안쪽). 그래서 만들 때 설정 소유자 + 본인 OTP 를 요구하고 감사 기록을 남긴다(라우트).
 *    v3.141: **서버에 걸려 있을 수 있는 버린 값**(변경을 보냈는데 '미변경' 으로 정리됐고 그 뒤 검증된 새 값이 없는 것)도 그 서버 · 계정의 `dropped` 배열로 싣는다 —
 *    원장의 세 칸에는 없는 값이라, 예전 사본으로는 포탈 호스트를 잃은 뒤 그 서버에 들어갈 길이 없었다(재현 — hunt7 p18).
 *    현재 값이 지금 서버의 값이 아님을 포탈이 알면 `currentIssue` 로 적는다: 'rejected'(이 서버가 거부함) · 'elsewhere'(같은 서버의 다른 줄에서 바꿈 — 그 줄의 값을 쓴다) · 'other-server'(이 번호가 전에 가리키던 다른 서버의 값).
 *    칸이 없으면 그런 말을 들은 적이 없다는 뜻이다(재현 — 사본에는 두 줄이 다 '검증됨' 이라 어느 값이 맞는지 알 수 없었다).
 *  · 여는 도구가 따로 없어도 되게 형식을 단순하게 둔다: JSON 머리(버전 · salt · iv · tag · scrypt 값) + base64 암호문. `openBundle` 이 복원 절차다.
 *    모르는 칸은 옛 판이 무시하므로 칸이 늘어도 형식 판(v)은 그대로다.
 *  · 문구 강도: 16자 이상 · 문자 종류 3가지 이상. 약한 문구는 거부한다(사본을 주운 사람이 오프라인으로 대입할 수 있다).
 */
import crypto from 'node:crypto';
import { pwDb } from './db.js';
import { openStrict } from './vault.js';
import { classifyDropped, OPENABLE_SQL, DROP_TRACE_SQL } from './ledger.js';
import { DOUBTED } from './stale.js';
import { createYielder } from '../util/timeSlice.js';

const N = 1 << 15; const R = 8; const P = 1;
export const BUNDLE_KIND = 'the-dvc-pwrotate-ledger';

export function passphraseIssue(p) {
  if (typeof p !== 'string' || p.length < 16) return '암호 문구는 16자 이상이어야 합니다';
  if (p.length > 256) return '암호 문구가 너무 깁니다';
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(p)).length;
  return kinds >= 3 ? null : '암호 문구에 문자 종류(대문자 · 소문자 · 숫자 · 기호)를 3가지 이상 섞으세요';
}

const kdf = (pass, salt) => new Promise((resolve, reject) => crypto.scrypt(pass, salt, 32, { N, r: R, p: P, maxmem: 128 * N * R * 2 }, (e, k) => (e ? reject(e) : resolve(k))));

/** 봉인(순수에 가까움). @returns {Promise<string>} 파일 내용 */
export async function sealBundle(payload, passphrase) {
  const issue = passphraseIssue(passphrase);
  if (issue) throw Object.assign(new Error(issue), { status: 400, expose: true });
  const salt = crypto.randomBytes(16); const iv = crypto.randomBytes(12);
  const key = await kdf(passphrase, salt);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const head = { kind: BUNDLE_KIND, v: 1, kdf: 'scrypt', N, r: R, p: P, salt: salt.toString('base64'), iv: iv.toString('base64') };
  c.setAAD(Buffer.from(JSON.stringify(head)));
  const ct = Buffer.concat([c.update(Buffer.from(JSON.stringify(payload), 'utf8')), c.final()]);
  return JSON.stringify({ ...head, tag: c.getAuthTag().toString('base64'), data: ct.toString('base64') });
}

/*
 * 사본 파일의 꼴(v3.141 — 재현: 여는 괄호 1,500만 개를 올리면 `JSON.parse` 가 0.97초 동안 포탈 전체를 막았다).
 * 사본은 **평평한 객체 하나**다 — 첫 칸이 kind, 칸은 열 개(따옴표 32개), 값은 짧은 글자 · 수와 base64 라 괄호도 역슬래시도 없다. 해석하기 전에 그 꼴인지만 선형으로 본다
 * (`indexOf` 몇 번 — 16MB 도 수 ms). 줄을 맞춰 다시 저장한 사본의 공백은 상한 안에서 받는다.
 */
const WS = '[ \\t\\r\\n]';
const HEAD_RE = new RegExp(`^${WS}{0,64}\\{${WS}{0,64}"kind"${WS}{0,8}:${WS}{0,8}"${BUNDLE_KIND}"`);
const MAX_QUOTES = 64;      // 정상 사본의 두 배
const MAX_BARE = 4_096;     // 문자열 밖(구두점 · 수 · 공백)의 글자 수
function bundleShaped(s) {
  if (!HEAD_RE.test(s.slice(0, 400))) return false;
  const from = s.indexOf('{') + 1;
  if (['{', '[', '\\'].some((c) => s.indexOf(c, from) >= 0)) return false;
  let bare = 0; let quotes = 0; let at = 0;
  for (;;) {
    const open = s.indexOf('"', at);
    bare += (open < 0 ? s.length : open) - at;
    if (bare > MAX_BARE) return false;
    if (open < 0) return true;
    const close = s.indexOf('"', open + 1);
    quotes += 2;
    if (close < 0 || quotes > MAX_QUOTES) return false;
    at = close + 1;
  }
}

/** 열기 — 복원 절차. 문구가 틀리면 { ok:false }. */
export async function openBundle(text, passphrase) {
  let j;
  if (typeof text !== 'string' || !bundleShaped(text)) return { ok: false, reason: '사본 파일 형식이 아닙니다' };
  try { j = JSON.parse(text); } catch { return { ok: false, reason: '사본 파일 형식이 아닙니다' }; }
  if (j?.kind !== BUNDLE_KIND || j.v !== 1 || j.kdf !== 'scrypt' || j.N !== N || j.r !== R || j.p !== P) return { ok: false, reason: '이 판이 읽을 수 없는 사본입니다' };
  try {
    const { tag, data, ...head } = j;
    const key = await kdf(String(passphrase), Buffer.from(head.salt, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(head.iv, 'base64'));
    d.setAAD(Buffer.from(JSON.stringify(head)));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    const pt = Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]);
    return { ok: true, payload: JSON.parse(pt.toString('utf8')) };
  } catch { return { ok: false, reason: '암호 문구가 틀렸거나 사본이 손상되었습니다' }; }
}

/** 한 문장에 묶는 대상 번호 수. */
const KEYS_PER_STMT = 200;
/**
 * 원장의 칸에 없는 값 가운데 **서버에 걸려 있을 수 있는 것** — 보낸 적이 있거나(보냈는지 근거가 없는 것 포함) 서버에 있었고(밀려난 현재 값 · 점검 때 통한 값) 그 뒤 검증된 새 값이 없는 값.
 * 판정은 원장의 `classifyDropped` 하나(열람 목록과 같다).
 * 대상 수만큼 조회하지 않는다: 번호를 묶어 버린 값이 있는 서버만 고르고 그 서버들의 이력만 읽는다. 문장마다 양보한다.
 * @returns {Promise<Map<string, Array<{sealed:string, at:number, reason:string, sent:boolean|null}>>>} `번호\n계정` → 오래된 것부터
 */
async function liveDropped(db, keys, pause) {
  const out = new Map();
  for (let i = 0; i < keys.length; i += KEYS_PER_STMT) {
    const has = db.all(`SELECT DISTINCT key FROM ledger_hist WHERE key IN (SELECT value FROM json_each(?)) AND value IS NOT NULL AND event IN (${OPENABLE_SQL})`, JSON.stringify(keys.slice(i, i + KEYS_PER_STMT))).map((r) => r.key);
    await pause();
    if (!has.length) continue;
    const hist = new Map(); const sealed = new Map();
    for (const h of db.all(`SELECT id, ts, key, account, op_id, event, CASE WHEN event IN (${OPENABLE_SQL}) THEN value END AS value FROM ledger_hist WHERE key IN (SELECT value FROM json_each(?)) AND event IN (${DROP_TRACE_SQL}) ORDER BY id`, JSON.stringify(has))) {
      const k = `${h.key}\n${h.account}`;
      if (!hist.has(k)) hist.set(k, []);
      hist.get(k).push(h); if (h.value) sealed.set(h.id, h.value);
    }
    for (const [k, rows] of hist) {
      const live = classifyDropped(rows).filter((d) => d.sent !== false && !d.laterVerified);
      if (live.length) out.set(k, live.map((d) => ({ sealed: sealed.get(d.id), at: d.ts, reason: d.event, sent: d.sent })));
    }
    await pause();
  }
  return out;
}

/**
 * 원장 전체를 사본으로. 못 연 값은 지어내지 않고 unreadable 로 센다.
 * @returns {Promise<{text:string, count:number, unreadable:number, dropped:number}>} dropped = 함께 실은 버린 값의 수
 */
export async function exportLedger(passphrase, { by = '' } = {}) {
  const issue = passphraseIssue(passphrase);
  if (issue) throw Object.assign(new Error(issue), { status: 400, expose: true });
  const db = await pwDb();
  const rows = []; let unreadable = 0;
  const open = (v) => { if (!v) return null; const o = openStrict(v); if (!o.ok) { unreadable += 1; return null; } return o.value; };
  // v3.116(점검 B2 — 실측): 2만 행을 한 덩어리로 풀면 타이머가 0.4초 못 돌았고, 원장을 봉인한 프로세스 수(salt)만큼 `scryptSync`(건당 약 90ms)가 **이어서** 돌았다
  //   (프로세스 20개가 봉인한 100행 = 1.7초 통막힘). 행 사이에서 시간 기준으로 양보한다 — salt 하나의 키 유도(동기)는 그대로지만 사이사이 다른 요청이 돈다.
  //   목록은 한 문장으로 먼저 읽은 한 시점의 것이다(양보하는 사이 바뀐 행은 다음 사본에).
  const pause = createYielder();
  const led = db.all(`SELECT key, account, name, ip, corp, kind, cur, prev, plan, phase, campaign, changed_at, verified_at, COALESCE((SELECT COALESCE(st.why, 'rejected') FROM ledger_stale st WHERE st.key = ledger.key AND st.account = ledger.account), CASE WHEN ${DOUBTED()} THEN 'maybe-elsewhere' END) AS issue FROM ledger ORDER BY corp, name`);
  // 버린 값은 원장 목록을 **읽은 뒤에** 찾는다 — 그 사이에 버려진 예정 값은 planned 와 dropped 두 곳에 실린다(거꾸로 읽으면 어느 쪽에도 없는 틈이 생긴다)
  const live = await liveDropped(db, [...new Set(led.map((r) => r.key))], pause);
  let droppedCount = 0;
  for (const r of led) {
    await pause();
    const row = { key: r.key, account: r.account, name: r.name || '', ip: r.ip || '', corp: r.corp || '', kind: r.kind || '', phase: r.phase, campaign: r.campaign || '', changedAt: r.changed_at ?? null, verifiedAt: r.verified_at ?? null, current: open(r.cur), previous: open(r.prev), planned: open(r.plan), ...(r.issue && r.cur ? { currentIssue: r.issue } : {}) };
    for (const d of live.get(`${r.key}\n${r.account}`) || []) { await pause(); (row.dropped ||= []).push({ value: open(d.sealed), at: d.at, reason: d.reason, sent: d.sent }); droppedCount += 1; }
    rows.push(row);
  }
  const text = await sealBundle({ exportedAt: Date.now(), by: String(by).slice(0, 64), count: rows.length, unreadable, rows }, passphrase);
  db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', Date.now(), '*', '*', null, 'offsite-export', String(by).slice(0, 64));
  return { text, count: rows.length, unreadable, dropped: droppedCount };
}

/** 복원 시험 — 사본을 문구로 열어 줄 수만 돌려준다(값은 돌려주지 않는다). */
export async function inspectBundle(text, passphrase) {
  const o = await openBundle(text, passphrase);
  if (!o.ok) return o;
  const rows = Array.isArray(o.payload?.rows) ? o.payload.rows : [];
  return { ok: true, count: rows.length, withCurrent: rows.filter((r) => typeof r.current === 'string' && r.current).length, withDropped: rows.filter((r) => Array.isArray(r.dropped) && r.dropped.length).length, exportedAt: Number(o.payload?.exportedAt) || null, unreadable: Number(o.payload?.unreadable) || 0 };
}
