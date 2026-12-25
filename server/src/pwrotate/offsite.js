/**
 * pwrotate/offsite.js — 원장의 **포탈 밖 사본**(안정성 4번 · 설계 §4-2 E5).
 *
 *  · 사본은 **내보낼 때 사람이 넣은 암호 문구**로 봉인한다(scrypt → AES-256-GCM). 포탈의 암호화 키로 봉인하지 않는다 —
 *    이 사본의 목적은 포탈 호스트(와 그 키)를 잃었을 때다. 문구는 저장하지 않는다.
 *  · 안에는 서버별 현재 · 이전 · 예정 값이 **평문으로** 들어 있다(봉인 안쪽). 그래서 만들 때 설정 소유자 + 본인 OTP 를 요구하고 감사 기록을 남긴다(라우트).
 *  · 여는 도구가 따로 없어도 되게 형식을 단순하게 둔다: JSON 머리(버전 · salt · iv · tag · scrypt 값) + base64 암호문. `openBundle` 이 복원 절차다.
 *  · 문구 강도: 16자 이상 · 문자 종류 3가지 이상. 약한 문구는 거부한다(사본을 주운 사람이 오프라인으로 대입할 수 있다).
 */
import crypto from 'node:crypto';
import { pwDb } from './db.js';
import { openStrict } from './vault.js';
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

/** 열기 — 복원 절차. 문구가 틀리면 { ok:false }. */
export async function openBundle(text, passphrase) {
  let j;
  try { j = JSON.parse(String(text)); } catch { return { ok: false, reason: '사본 파일 형식이 아닙니다' }; }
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

/** 원장 전체를 사본으로. 못 연 값은 지어내지 않고 unreadable 로 센다. */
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
  for (const r of db.all('SELECT key, account, name, ip, corp, kind, cur, prev, plan, phase, campaign, changed_at, verified_at FROM ledger ORDER BY corp, name')) {
    await pause();
    rows.push({ key: r.key, account: r.account, name: r.name || '', ip: r.ip || '', corp: r.corp || '', kind: r.kind || '', phase: r.phase, campaign: r.campaign || '', changedAt: r.changed_at ?? null, verifiedAt: r.verified_at ?? null, current: open(r.cur), previous: open(r.prev), planned: open(r.plan) });
  }
  const text = await sealBundle({ exportedAt: Date.now(), by: String(by).slice(0, 64), count: rows.length, unreadable, rows }, passphrase);
  db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', Date.now(), '*', '*', null, 'offsite-export', String(by).slice(0, 64));
  return { text, count: rows.length, unreadable };
}

/** 복원 시험 — 사본을 문구로 열어 줄 수만 돌려준다(값은 돌려주지 않는다). */
export async function inspectBundle(text, passphrase) {
  const o = await openBundle(text, passphrase);
  if (!o.ok) return o;
  const rows = Array.isArray(o.payload?.rows) ? o.payload.rows : [];
  return { ok: true, count: rows.length, withCurrent: rows.filter((r) => typeof r.current === 'string' && r.current).length, exportedAt: Number(o.payload?.exportedAt) || null, unreadable: Number(o.payload?.unreadable) || 0 };
}
