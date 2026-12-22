// v3.118 점검 수정(그룹 Y — 라우트 · 설정 · 표시 · 화면)의 회귀 시험.
//   Y1 허용 시간 창 표(시안 ⑩) · Y2 대상 탭 '같은 서버' 열 · Y3 진행 탭 메모 배지 재료 · Y4 닫기 5줄 · 취소 4줄 · Y5 값 응답 라우트의 형식 거절 감사 ·
//   Y6 own 검사 · 법인 키 꼴 · Y7 설정 저장 감사의 바뀐 칸 · Y8 닫은 뒤에도 남는 결과 문구 · Y9 시각 꼴 · Y10 회차 ref 의 짝 · 형식 검사 한 벌 ·
//   Y11 공통 계정 다시 판정 라우트 · Y12 데모의 짝 한 쌍.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwfix118y-'));
process.env.CONFIG_DIR = tmp;
process.env.AUTH_ENABLED = 'true';
delete process.env.DATA_SOURCE;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');
const WEB = path.join(HERE, '..', '..', 'web', 'src', 'views', 'tools', 'pwrotate');
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const { generateSecret } = await import('../src/auth/totp.js');
fs.writeFileSync(path.join(tmp, 'users.json'), JSON.stringify({ users: [{ username: 'alice', role: 'admin', totpEnabled: true, totpSecret: generateSecret() }] }));

const O = await import('../src/pwrotate/ops.js');
const St = await import('../src/pwrotate/settings.js');
const D = await import('../src/pwrotate/db.js');
const T = await import('../src/pwrotate/targets.js');
const RT = await import('../src/routes/admin/pwrotate.js');
const DM = await import('../src/mock/demo/pwrotate.js');

/* ── 가짜 라우터(마지막 = 핸들러 · 그 앞 = 본인 OTP 게이트) ── */
const chains = new Map();
{
  const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h);
  RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') });
}
const mkRes = (done) => ({ code: 200, headers: {}, body: null, status(c) { this.code = c; return this; }, set(k, v) { this.headers[k] = v; return this; }, json(b) { this.body = b; done?.(); return this; }, send(b) { this.body = b; done?.(); return this; } });
const reqOf = (key, { body = {}, params = {}, query = {}, user = 'alice' } = {}) => { const [m, p] = key.split(' '); return { method: m.toUpperCase(), route: { path: p }, body, params, query, user: { username: user }, ip: '127.0.0.1' }; };
async function call(key, o = {}) { const res = mkRes(); await chains.get(key).at(-1)(reqOf(key, o), res); return res; }
function otpGate(key, o = {}) {
  return new Promise((resolve) => {
    const h = chains.get(key);
    const res = mkRes(() => resolve({ res, next: false }));
    h.at(-2)(reqOf(key, o), res, () => resolve({ res, next: true }));
  });
}
const auditLines = () => { try { return fs.readFileSync(path.join(tmp, 'audit.ndjson'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const src = (...p) => stripComments(fs.readFileSync(path.join(SRC, ...p), 'utf8'));
const web = (f) => stripComments(fs.readFileSync(path.join(WEB, f), 'utf8'));
const routeSrc = () => src('routes', 'admin', 'pwrotate.js');

const rowsOf = (keys, corp = 'vc1') => keys.map((key, i) => ({ key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `srv-${i}`, hostName: `srv-${i}`, ip: `10.8.0.${i + 1}`, port: 22, corp, corpName: corp, vcenterId: corp, datacenterId: '', exec: 'local', ad: 'unknown', adDc: null, laps: null, source: 'test', account: '' }));
const OP_BODY = { campaign: '시험 작전', kind: 'os', method: 'random', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 5 };
const mkOp = (name, rows, extra = {}) => O.createOp({ ...OP_BODY, campaign: name, ...extra }, { by: 'alice', _targets: { rows } });

/* ══ Y4 — 닫기 5줄 · 취소 4줄 ══ */

test('Y4 닫기 미리보기 — 남는 서버를 결과 모름 · 확인 필요로 나누고 합은 예전 수와 같다', async () => {
  const keys = ['y4:a', 'y4:b', 'y4:c', 'y4:d', 'y4:e', 'y4:f', 'y4:g'];
  const r = await mkOp('y4-작전', rowsOf(keys));
  const db = await D.pwDb();
  const set = (key, state, sent = null) => db.run('UPDATE op_targets SET state = ?, sent_at = ? WHERE op_id = ? AND key = ?', state, sent, r.id, key);
  set('y4:a', 'changed', 1000); set('y4:b', 'changed', 1000); set('y4:c', 'sent', 1000); set('y4:d', 'verify-pending', 1000); set('y4:e', 'check', 1000); set('y4:f', 'reverted', 1000);
  const pv = await O.closePreview(r.id);
  assert.equal(pv.total, 7);
  assert.equal(pv.changed, 2);
  assert.equal(pv.sentChanges, 6, '변경을 보낸 적이 있는 서버(sent_at)');
  assert.equal(pv.unknownLeft, 2, "'변경 보냄 · 검증 대기' = 결과 모름");
  assert.equal(pv.checkLeft, 2, "'확인 필요 · 되돌림' = 확인 필요");
  assert.equal(pv.attentionLeft, pv.unknownLeft + pv.checkLeft, '두 줄의 합 = 예전의 남는 서버 수');
  assert.equal(pv.candidates, 1);
  // 두 묶음은 겹치지 않고, 합치면 닫은 뒤 남는 상태 전부다
  assert.deepEqual([...O.CLOSE_UNKNOWN_STATES, ...O.CLOSE_CHECK_STATES].sort(), [...O.CLOSE_LEFT_STATES].sort());
  assert.equal(new Set([...O.CLOSE_UNKNOWN_STATES, ...O.CLOSE_CHECK_STATES]).size, O.CLOSE_UNKNOWN_STATES.length + O.CLOSE_CHECK_STATES.length);
  // 값 · 이름은 없다(수와 상태만)
  for (const v of Object.values(pv)) assert.ok(['number', 'boolean', 'string'].includes(typeof v));
  assert.equal(JSON.stringify(pv).includes('srv-'), false);
});

test('Y4 닫기 미리보기 — 집계 함수는 문장마다 하나(대상 수만큼 SQL 을 돌리지 않는다)', () => {
  const s = src('pwrotate', 'ops.js');
  const fn = s.slice(s.indexOf('export async function closePreview('), s.indexOf('function lastWaveOf('));
  assert.ok(fn.length > 200);
  for (const m of fn.matchAll(/['"`]SELECT[^'"`]*['"`]/g)) assert.ok((m[0].match(/\b(COUNT|SUM|MIN|MAX|AVG)\s*\(/gi) || []).length <= 1, m[0]);
  assert.equal(/for\s*\(|\.map\(\s*\(?\w+\)?\s*=>\s*db\./.test(fn.replace(/list\.map\(\(\) => '\?'\)/g, '')), false, '반복문 안의 SQL 없음');
});

test('Y4 화면 — 닫기는 다섯 줄 · 취소는 네 줄(시안 ⑪ 문구 · 순서)', () => {
  const run = web('PwRun.jsx');
  const fn = run.slice(run.indexOf('function CloseConfirm('), run.indexOf('function ResolveConfirm('));
  const [cancelPart, closePart] = [fn.slice(fn.indexOf('cancel ? ['), fn.indexOf('] : [')), fn.slice(fn.indexOf('] : ['), fn.indexOf('];'))];
  const labels = (part) => [...part.matchAll(/label: '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(labels(closePart), ['변경 · 검증됨', '거두는 예정 값', '결과 모름으로 남는 서버', '확인 필요로 남는 서버', '지우는 기존 후보']);
  assert.deepEqual(labels(cancelPart), ['서버에 보낸 변경', '거두는 예정 값', '지우는 기존 후보', '사전 점검 결과']);
  for (const k of ['pv.changed', 'pv.dropValues', 'pv.unknownLeft', 'pv.checkLeft', 'pv.candidates', 'pv.sentChanges', 'pv.total']) assert.ok(fn.includes(k), k);
  assert.match(fn, /같은 작전의 회차 전체<\/b>에서 그 계정이 모두 검증됐을 때만 합니다/);
  assert.match(fn, /닫은 회차는 다시 열 수 없습니다 — 남은 서버는 새 회차로 바꿉니다/);
  assert.match(fn, /ready=\{!!pv && !err\}/, '수를 못 읽으면 실행을 열지 않는다');
  // 확인 창 아래 줄(시안): 본인 OTP · 돌아가기 · 실행 — 값이 없으면 0 이 아니라 '—'
  const common = web('pwCommon.jsx');
  assert.match(common, />본인 OTP</); assert.match(common, />돌아가기</);
  assert.match(common, /disabled=\{!ready \|\| busy\}/);
  assert.match(fn, /v != null && v !== '' \? Number\(v\)\.toLocaleString\(\) : '—'/);
});

/* ══ Y5 — 값 응답 라우트의 형식 거절 감사 ══ */

test('Y5 열람 · 재계산 · 사본 — OTP 앞 형식 거절도 감사에 남는다(본문 값 없이)', async () => {
  const MARK = 'Zx9-본문표지-Qq7';
  const before = auditLines().length;
  const cases = [
    ['post /pwrotate/ledger/reveal', { which: MARK, key: MARK, account: MARK }, '서버 비밀번호 열람 — 형식 오류로 거절'],
    ['post /pwrotate/ledger/rederive', { key: MARK, account: MARK, seed: MARK.slice(0, 5) }, '서버 비밀번호 재계산(씨앗 파생) — 형식 오류로 거절'],
    ['post /pwrotate/ledger/offsite', { passphrase: 'x' }, '비밀번호 원장 포탈 밖 사본 만들기 — 형식 오류로 거절'],
  ];
  for (const [key, body, action] of cases) {
    const g = await otpGate(key, { body });
    assert.equal(g.next, false); assert.equal(g.res.code, 400, key);
    const line = auditLines().at(-1);
    assert.equal(line.action, action); assert.equal(line.user, 'alice'); assert.equal(line.target, 'pwrotate');
  }
  const added = auditLines().slice(before);
  assert.equal(added.length, 3, '거절마다 한 줄');
  assert.equal(JSON.stringify(added).includes('본문표지'), false, '본문 값은 싣지 않는다');
  assert.deepEqual(Object.keys(RT.VALUE_ROUTE_LABEL).sort(), ['post /pwrotate/ledger/offsite', 'post /pwrotate/ledger/rederive', 'post /pwrotate/ledger/reveal']);
});

test('Y5 값을 싣지 않는 라우트의 형식 거절 · 형식은 맞고 OTP 만 틀린 요청은 이 줄을 남기지 않는다', async () => {
  const before = auditLines().length;
  const a = await otpGate('post /pwrotate/ops/:id/close', { params: { id: 'op-x' }, body: { cancel: 'yes' } });
  assert.equal(a.res.code, 400);
  const b = await otpGate('post /pwrotate/ledger/reveal', { body: { key: 'k', account: 'root', otp: '000000' } });
  assert.equal(b.next, false); assert.equal(b.res.code, 403);
  assert.equal(auditLines().slice(before).filter((l) => /형식 오류로 거절/.test(l.action)).length, 0);
});

/* ══ Y6 — own 검사 · 법인 키 꼴 ══ */

test('Y6 법인별 시간대 — 앞뒤 공백 · 쓸 수 없는 이름의 법인 키는 400(말없이 거르지 않는다)', () => {
  const issue = (tzByCorp) => St.settingsFormatIssue({ window: { tzByCorp } });
  assert.equal(issue({ vc1: 'Asia/Seoul' }), null);
  for (const k of [' vc1', 'vc1 ', '\tvc1', '__proto__', 'constructor', 'prototype']) {
    const m = JSON.parse(`{${JSON.stringify(k)}:"Asia/Seoul"}`);
    const e = issue(m);
    assert.equal(e?.status, 400, JSON.stringify(k)); assert.equal(e.code, 'bad-input');
    assert.match(e.message, /법인별 시간대의 법인 값이 올바르지 않습니다/);
    assert.equal(St.tzCorpKeyOk(k), false);
  }
  assert.equal(St.tzCorpKeyOk('vc-us-east'), true);
});

test('Y6 tzOfCorp — 물려받은 속성 이름은 법인 시간대로 읽지 않는다', () => {
  const s = St.normalizeSettings({ window: { enabled: true, tz: 'Asia/Seoul', tzByCorp: { vc1: 'Europe/Warsaw' } } });
  assert.equal(St.tzOfCorp(s.window, 'vc1'), 'Europe/Warsaw');
  for (const k of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) assert.equal(St.tzOfCorp(s.window, k), 'Asia/Seoul', k);
  // 정규화도 그 키를 남기지 않는다(파일을 손으로 고친 경우)
  const n = St.normalizeSettings({ window: { tzByCorp: JSON.parse('{"__proto__":"Europe/Warsaw","constructor":"Europe/Warsaw"," a":"Europe/Warsaw","ok":"Europe/Warsaw"}') } });
  assert.deepEqual(Object.keys(n.window.tzByCorp), ['ok']);
});

test("Y6 소스 — 요청 본문 · 설정 객체에 'in' 연산자로 묻지 않는다(Object.hasOwn)", () => {
  const r = routeSrc(); const s = src('pwrotate', 'settings.js');
  assert.equal(/'caPem' in /.test(r), false);
  assert.equal((r.match(/Object\.hasOwn\(b, 'caPem'\)/g) || []).length, 2);
  assert.equal(/\bin (before|m|map|tzByCorp|s\.window\.tzByCorp)\b/.test(r + s), false);
  assert.match(s, /export const tzOfCorp[\s\S]{0,300}Object\.hasOwn\(/);
});

/* ══ Y7 — 설정 저장 감사의 바뀐 칸 ══ */

test('Y7 바뀐 칸 문구 — 이름만 · 자리 안에서 자르고 넘치면 외 N개', () => {
  const a = St.normalizeSettings({});
  const b = St.normalizeSettings({ ...a, batchSize: a.batchSize - 1, concurrency: a.concurrency === 4 ? 3 : 4, revert: !a.revert, window: { ...a.window, enabled: !a.window.enabled, start: '01:00' } });
  assert.equal(St.changedKeysText(a, a), '바뀐 칸 없음');
  const t = St.changedKeysText(a, b, 200);
  const n = St.settingsDiff(a, b).length;
  assert.ok(n >= 4);
  assert.ok(t.startsWith(`바뀐 칸 ${n}개: `), t);
  for (const k of ['batchSize', 'concurrency', 'revert']) assert.ok(t.includes(k), `${k} in ${t}`);
  assert.equal(/01:00/.test(t), false, '값은 싣지 않는다');
  const short = St.changedKeysText(a, b, 40);
  assert.ok(short.length <= 40, short); assert.match(short, /외 \d+개|바뀐 칸 \d+개$/);
});

test('Y7 감사 상세 — 앞 줄 · 단독 소유자 표지가 잘리지 않고 300자 안', () => {
  const a = St.normalizeSettings({});
  const b = St.normalizeSettings({ ...a, batchSize: a.batchSize - 1, concurrency: a.concurrency === 4 ? 3 : 4, revert: !a.revert, credSync: !a.credSync, twoPerson: !a.twoPerson, tryWindowMin: a.tryWindowMin + 5, perAccountTries: a.perAccountTries === 1 ? 2 : 1 });
  const head = '가'.repeat(245); const sole = ' · 단독 소유자';
  const d = RT.settingsAuditDetail(head, St.changedKeysText, a, b, sole);
  assert.ok(d.length <= 300, String(d.length));
  assert.ok(d.startsWith(`${head}${sole} · 바뀐 칸 `), '표지가 앞 · 바뀐 칸이 맨 뒤(v3.118 2차 R7 — 표지를 뒤에 두면 300자 절단에 잘린다)');
  // 라우트가 실제로 그 함수로 감사를 남긴다(저장 · 약화 요청 · 승인)
  const r = routeSrc();
  assert.match(r, /settingsAuditDetail\(head, S\.changedKeysText, before,/);
  assert.ok((r.match(/S\.changedKeysText, before,/g) || []).length >= 3, '저장 · 승인 요청 · 승인 감사 모두 같은 함수로 바뀐 칸');
});

/* ══ Y9 — 허용 시간 창의 시각 꼴 ══ */

test('Y9 시작 · 끝 시각 — 24시간 HH:MM 이 아니면 400', () => {
  const issue = (w) => St.settingsFormatIssue({ window: w });
  for (const ok of [{ start: '22:00', end: '06:00' }, { start: '00:00' }, { end: '23:59' }, {}]) assert.equal(issue(ok), null, JSON.stringify(ok));
  for (const [w, which] of [[{ start: '25:00' }, '시작'], [{ end: '12:60' }, '끝'], [{ start: 'abc' }, '시작'], [{ end: '' }, '끝'], [{ start: 2200 }, '시작'], [{ end: '22:00:00' }, '끝'], [{ start: '22:0' }, '시작'], [{ start: '9:05' }, '시작']]) {
    const e = issue(w);
    assert.equal(e?.status, 400, JSON.stringify(w)); assert.equal(e.code, 'bad-time');
    assert.ok(e.message.includes(`${which} 시각이 올바르지 않습니다`), e.message); assert.match(e.message, /저장하지 않았습니다/);
  }
});

test('Y9 저장 라우트 — 틀린 시각은 OTP 를 쓰기 전에 거절한다', async () => {
  const g = await otpGate('put /pwrotate/settings', { body: { settings: { window: { start: '24:30' } } } });
  assert.equal(g.next, false); assert.equal(g.res.code, 400); assert.equal(g.res.body.code, 'bad-time');
});

/* ══ Y10 — 회차 ref 의 짝 · 형식 검사 한 벌 ══ */

test('Y10 회차 대상의 ref — 짝은 만든 시점의 것을 늘 싣는다(없으면 null)', async () => {
  const rows = rowsOf(['y10:a', 'y10:b', 'y10:c']);
  rows[0].twin = { key: 'y10:b', name: 'srv-1', extra: '버릴 칸' }; rows[1].twin = { key: 'y10:a', name: 'srv-0' };
  const r = await mkOp('y10-작전', rows);
  const db = await D.pwDb();
  const ref = Object.fromEntries(db.all('SELECT key, ref FROM op_targets WHERE op_id = ?', r.id).map((x) => [x.key, JSON.parse(x.ref)]));
  assert.deepEqual(ref['y10:a'].twin, { key: 'y10:b', name: 'srv-1' }, '아는 칸만');
  assert.deepEqual(ref['y10:b'].twin, { key: 'y10:a', name: 'srv-0' });
  assert.equal(Object.hasOwn(ref['y10:c'], 'twin'), true); assert.equal(ref['y10:c'].twin, null);
  const pub = await O.listOpTargets(r.id);
  const a = pub.find((x) => x.key === 'y10:a');
  assert.deepEqual(a.twin, { key: 'y10:b', name: 'srv-1' });
});

test('Y10 형식 검사는 ops.js 한 벌 — 라우트는 그것을 부르기만 한다', async () => {
  assert.equal(typeof O.createOpFormat, 'function');
  assert.throws(() => O.createOpFormat({ ...OP_BODY, campaign: '' }), (e) => e.status === 400);
  assert.throws(() => O.createOpFormat({ ...OP_BODY, kind: 'nope' }), (e) => e.status === 400);
  const ok = O.createOpFormat({ ...OP_BODY });
  assert.deepEqual(Object.keys(ok).sort(), ['accounts', 'campaign', 'candidates', 'kind', 'method', 'rule']);
  const r = routeSrc();
  const wrap = r.slice(r.indexOf('async function createOpFormat('), r.indexOf('async function createOpFormat(') + 400);
  assert.match(wrap, /O\.createOpFormat\(b\)/);
  assert.equal(/OP_KINDS|METHODS\.includes|작전 이름\(campaign\)이 필요/.test(wrap), false, '라우트에 검사를 다시 적지 않는다');
  // 같은 틀린 입력이 OTP 앞(라우트)에서도 같은 문구로 거절된다
  let direct = null; try { O.createOpFormat({ ...OP_BODY, method: 'nope' }); } catch (e) { direct = e; }
  const g = await otpGate('post /pwrotate/ops', { body: { ...OP_BODY, method: 'nope' } });
  assert.equal(g.res.code, 400); assert.equal(g.res.body.reason, direct.message);
});

/* ══ Y3 — 메모 배지 재료 ══ */

test('Y3 짝 메모 표지 — 계정 결과 · 사유 코드로만 읽는다(메모 문구를 보지 않는다)', () => {
  const tw = { key: 'k', name: 'n' };
  assert.equal(O.twinMemoOf([], null), null, '짝이 없고 표지도 없으면 null');
  assert.deepEqual(O.twinMemoOf([{ account: 'root', state: 'changed', reason: '' }], tw), { done: false, check: false });
  assert.deepEqual(O.twinMemoOf([{ account: 'root', state: 'changed', reason: 'twin-changed' }], tw), { done: true, check: false });
  assert.deepEqual(O.twinMemoOf([{ account: 'root', state: 'failed', reason: 'twin-changed' }], tw), { done: false, check: false }, '바뀌지 않은 계정은 이미 변경됨이 아니다');
  assert.deepEqual(O.twinMemoOf([{ account: 'root', state: 'changed', reason: '', twin: 'miss' }], tw), { done: false, check: true });
  assert.deepEqual(O.twinMemoOf([{ account: 'root', state: 'pending', reason: 'twin-unknown' }], tw), { done: false, check: true });
  assert.deepEqual(O.twinMemoOf([], tw, 'twin-unknown'), { done: false, check: true }, '대상 사유로도');
  assert.deepEqual(O.twinMemoOf(null, tw, 'login-reject'), { done: false, check: false });
  assert.deepEqual(O.twinMemoOf([null, 'x', { state: 'changed', reason: 'twin-changed' }], null), { done: true, check: false });
});

test('Y3 진행 탭 대상 줄 — twinMemo 가 실린다 · 화면은 그 칸으로 배지를 단다', async () => {
  const rows = rowsOf(['y3:a', 'y3:b']);
  rows[0].twin = { key: 'y3:b', name: 'srv-1' }; rows[1].twin = { key: 'y3:a', name: 'srv-0' };
  const r = await mkOp('y3-작전', rows);
  const db = await D.pwDb();
  db.run("UPDATE op_targets SET state = 'changed', accounts = ?, detail = ? WHERE op_id = ? AND key = ?", JSON.stringify([{ account: 'root', state: 'changed', reason: 'twin-changed' }]), '다른 통로(srv-1)에서 이미 변경됨(root)', r.id, 'y3:a');
  db.run("UPDATE op_targets SET state = 'failed', reason = 'twin-unknown' WHERE op_id = ? AND key = ?", r.id, 'y3:b');
  const list = await O.listOpTargets(r.id);
  assert.deepEqual(list.find((x) => x.key === 'y3:a').twinMemo, { done: true, check: false });
  assert.deepEqual(list.find((x) => x.key === 'y3:b').twinMemo, { done: false, check: true });
  const run = web('PwRun.jsx');
  const memo = run.slice(run.indexOf('function TargetMemo('), run.indexOf('function OpPanel('));
  assert.match(memo, /row\.twinMemo/); assert.match(memo, /<Badge tone="blue">이미 변경됨<\/Badge>/); assert.match(memo, /<Badge tone="amber">확인<\/Badge>/);
  assert.equal(/detail\.(includes|match|test|indexOf|startsWith)|\.test\(row\.detail|이미 변경됨\(/.test(memo), false, '메모 문구를 파싱하지 않는다');
  assert.match(run, /<TargetMemo row=\{r\} \/>/);
});

/* ══ Y2 · Y1 · Y8 — 화면 소스 ══ */

test("Y2 대상 탭 — '같은 서버' 는 별도 열(정렬 가능 · 없으면 뒤로)이고 이름 아래 줄은 두지 않는다", () => {
  const t = web('PwTargets.jsx');
  assert.match(t, /<th title=\{TWIN_HELP\}>같은 서버<\/th>/);
  assert.equal(/<th[^>]*data-nosort[^>]*>같은 서버/.test(t), false);
  assert.match(t, /data-sort=\{r\.twin\?\.key \? \(r\.twin\.name \|\| r\.twin\.key\) : ''\}/, "짝이 없으면 정렬 값 '' — 항상 뒤");
  assert.match(t, /<Badge tone="blue" title=\{TWIN_HELP\}>같은 서버<\/Badge> \{r\.twin\.name \|\| r\.twin\.key\}/);
  assert.equal(/<TwinNote/.test(t), false);
  assert.match(t, /두 줄 모두 대상으로 둡니다\. 실행할 때 먼저 닿은 통로가 바꾸고, 나중 통로는 그 값이 맞는지만 확인합니다\./);
  assert.match(web('PwRun.jsx'), /<TwinNote twin=\{r\.twin\} \/>/, '진행 탭은 이름 아래 줄을 유지');
});

test('Y1 설정 — 허용 시간 창 상자는 전체 폭 · 표는 시안 ⑩ 의 다섯 열', () => {
  const s = web('PwSettings.jsx');
  assert.match(s, /data-pw-window=""[^>]*gridColumn: '1 \/ -1'/);
  const tb = s.slice(s.indexOf('<STable minWidth={760}>'), s.indexOf('</STable>', s.indexOf('<STable minWidth={760}>')));
  const heads = [...tb.matchAll(/<th[^>]*>([^<{]+)</g)].map((m) => m[1].trim());
  assert.deepEqual(heads, ['법인', '시간대(IANA 이름)', '지금 현지 시각', '지금 창', '삭제']);
  for (const txt of ['창 안', '변경을 보냄', '창 밖', '기다림', '모르는 시간대 이름']) assert.ok(s.includes(txt), txt);
  assert.match(s, /보호를 약하게 하는 변경으로 봅니다/, '약화 안내는 그대로');
  assert.equal(/<select|<table|<datalist/.test(s), false);
});

test('Y8 닫기 · 취소 결과 문구 — 동작 상자가 사라진 뒤에도 닫힌 회차 상자에 남는다', () => {
  const run = web('PwRun.jsx');
  // v3.118 3차: 동작 문구(act.msg)는 비운다 — 닫힌 상자의 재검증 결과 줄(F3)에 같은 글이 두 번 보이지 않게
  assert.match(run, /if \(r\?\.ok\) \{ setCloseNote\(\{ ok: true, text: text\(r\) \}\); setConfirm\(null\); act\.setMsg\(null\); \}/);
  const at = run.indexOf('<div data-pw-closed=""');
  const box = run.slice(at, run.indexOf('{op.corps.length > 1 ?', at));
  assert.match(run.slice(at - 40, at), /\{closed \? \(\s*$/, '닫힌 회차일 때만');
  assert.ok(box.length > 100, '닫힌 회차 상자');
  assert.match(box, /closeNote \? <div role="status" data-pw-close-note=""/);
  assert.match(box, /공통 계정 다시 판정…/);
  assert.equal((run.match(/post\('close', 'close'/g) || []).length, 1);
});

/* ══ Y11 — 공통 계정 다시 판정 ══ */

test('Y11 라우트 — 본인 OTP 게이트 · 작전 이름이 없으면 OTP 앞에서 400', async () => {
  const key = 'post /pwrotate/campaigns/rejudge';
  assert.ok(chains.has(key));
  assert.match(routeSrc(), /adminRouter\.post\('\/pwrotate\/campaigns\/rejudge', \.\.\.gateOtp, pwSafe\(/);
  assert.match(routeSrc(), /const gateOtp = \[\.\.\.gate, requireOwnOtp\];/);
  for (const body of [{}, { campaign: '' }, { campaign: 7 }]) {
    const g = await otpGate(key, { body });
    assert.equal(g.next, false); assert.equal(g.res.code, 400, JSON.stringify(body).slice(0, 40));
  }
  const g = await otpGate(key, { body: { campaign: 'y11-작전', otp: '000000' } });
  assert.equal(g.res.code, 403, '형식이 맞으면 OTP 를 본다'); assert.equal(g.res.body.otpFailed, true);
});

test('Y11 응답 꼴 — 수와 코드만(판정 쪽이 다른 칸을 더해도 새지 않는다)', () => {
  const v = RT.rejudgeView({ ok: true, updated: 2, skipped: '3', failed: -1, reasons: { 'edge-copy-failed': 2, 'Bad Key': 9, root: 'x', 'x-y': true }, note: '가'.repeat(400), accounts: { updated: 2, names: ['root'] }, errors: ['e'], value: 'S3cret!', fp: 'abcd', ran: true });
  assert.deepEqual(Object.keys(v).sort(), ['failed', 'note', 'ok', 'reasons', 'skipped', 'updated']);
  assert.deepEqual([v.updated, v.skipped, v.failed], [2, 3, 0]);
  assert.deepEqual(v.reasons, { 'edge-copy-failed': 2 });
  assert.equal(v.note.length, 300);
  assert.equal(JSON.stringify(v).includes('S3cret'), false);
  const bad = RT.rejudgeView({ ok: 1, code: 'op-open', updated: null, skipped: true, note: 5 });
  assert.deepEqual(bad, { ok: false, code: 'op-open', updated: 0, skipped: 0, failed: 0, reasons: {} });
  assert.deepEqual(RT.rejudgeView(null), { ok: false, updated: 0, skipped: 0, failed: 0, reasons: {} });
  assert.equal(Object.hasOwn(RT.rejudgeView({ code: 'Bad Code!' }), 'code'), false);
});

test('Y11 핸들러 — 없는 작전은 404 · 열린 회차가 있으면 409 · 감사가 남는다(수와 코드만)', async () => {
  const key = 'post /pwrotate/campaigns/rejudge';
  const a = await call(key, { body: { campaign: 'y11-없는 작전' } });
  assert.equal(a.code, 404); assert.equal(a.body.ok, false); assert.equal(a.body.code, 'not-found'); assert.ok(a.body.reason);
  assert.equal(auditLines().at(-1).action, '비밀번호 변경 공통 계정 다시 판정 거절'); assert.equal(auditLines().at(-1).target, 'y11-없는 작전');
  await mkOp('y11-열린 작전', rowsOf(['y11:a']));
  const b = await call(key, { body: { campaign: 'y11-열린 작전' } });
  assert.equal(b.code, 409); assert.equal(b.body.code, 'op-open');
  for (const k of Object.keys(b.body)) assert.ok(['ok', 'code', 'updated', 'skipped', 'failed', 'reasons', 'note', 'reason'].includes(k), k);
});

test('Y11 화면 — 닫힌 회차 상자의 단추 → 확인 창(OTP) → 수만 보인다', () => {
  const run = web('PwRun.jsx');
  assert.match(run, /onClick=\{\(\) => openConfirm\(\{ type: 'rejudge' \}\)\}>공통 계정 다시 판정…</);
  assert.match(run, /postJson\('\/admin\/pwrotate\/campaigns\/rejudge', body\(\{ campaign: op\.campaign \}\)\)/);
  const fn = run.slice(run.indexOf('function RejudgeConfirm('), run.indexOf('export default function PwRun('));
  assert.match(fn, /<ConfirmModal title="공통 계정 다시 판정 — 확인"[^>]*otp=\{otp\} setOtp=\{setOtp\}/);
  const doIt = run.slice(run.indexOf('const doRejudge = async'), run.indexOf('const doRejudge = async') + 900);
  assert.match(doIt, /갱신 \$\{count\(x\.updated\)\} · 건너뜀 \$\{count\(x\.skipped\)\} · 실패 \$\{count\(x\.failed\)\}/);
  assert.equal(/x\.(accounts|errors|reasons)\b/.test(doIt), false);
  assert.equal(/window\.confirm|\bfetch\(/.test(run), false);
});

/* ══ Y12 — 데모의 짝 한 쌍 ══ */

test('Y12 데모 — 중앙 실행 법인의 켜진 Linux VM 하나에 등록 서버 줄을 붙여 짝이 한 쌍 생긴다', () => {
  DM._resetDemoForTest?.();
  const vm = (i, o = {}) => ({ id: `vc1:vm-${i}`, vcenterId: 'vc1', name: `web-${i}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'Rocky Linux 9 (64-bit)', ipAddress: `10.9.0.${i}`, ...o });
  const vms = [vm(1, { powerState: 'POWERED_OFF' }), vm(2, { guestOS: 'Microsoft Windows Server 2022' }), vm(3, { ipAddress: 'fe80::1' }), vm(4, { vcenterId: 'vc2', id: 'vc2:vm-4' })];
  for (let i = 5; i < 40; i++) vms.push(vm(i));
  vms.push(vm(41, { ipAddress: '10.9.0.5', id: 'vc1:vm-dup' }));   // 5번과 주소가 같다 — 짝 후보에서 빠진다
  const exec = new Map([['vc1', { where: 'local' }], ['vc2', { where: 'edge', agent: 'e1' }]]);
  const extra = DM.demoTwinExtras(vms, exec);
  assert.equal(extra.length, 1);
  const x = extra[0];
  assert.equal(x.id, `${DM.DEMO_TWIN_PREFIX}1`); assert.equal(x.kind, 'bm-linux'); assert.equal(x.corp, 'vc1'); assert.equal(x.port, 22);
  const src0 = vms.find((v) => v.ipAddress === x.host && v.vcenterId === 'vc1');
  assert.ok(src0 && src0.powerState === 'POWERED_ON' && /linux/i.test(src0.guestOS)); assert.notEqual(x.host, '10.9.0.5');
  assert.ok(x.name.startsWith(src0.name)); assert.match(x.name, /데모/);
  // 대상 목록의 짝 판정(twinIndex)이 이 둘을 같은 서버로 본다
  const rows = [{ key: `vm:${src0.id}`, ip: x.host, corp: 'vc1', exec: 'local', channel: 'guest', name: src0.name, kind: 'vm-linux', family: 'linux' }, { key: `x:${x.id}`, ip: x.host, corp: 'vc1', exec: 'local', channel: 'ssh', name: x.name, kind: 'bm-linux', family: 'linux' }];
  const idx = T.twinIndex(rows);
  assert.equal(idx.get(rows[0].key)?.key, rows[1].key); assert.equal(idx.get(rows[1].key)?.key, rows[0].key);
  // 후보가 없으면 지어내지 않는다
  assert.deepEqual(DM.demoTwinExtras([vm(1, { powerState: 'POWERED_OFF' })], exec), []);
  assert.deepEqual(DM.demoTwinExtras(vms, new Map([['vc1', { where: 'edge' }]])), []);
  assert.deepEqual(DM.demoTwinExtras(null, exec), []);
  // 같은 주소의 VM 이 둘씩이면(셋이 한 주소 — 짝이 되지 않는다) 고르지 않는다
  const ok = vms.filter((v) => v.vcenterId === 'vc1' && v.powerState === 'POWERED_ON');
  assert.deepEqual(DM.demoTwinExtras([...ok, ...ok.map((v) => ({ ...v, id: `${v.id}-b` }))], exec), []);
});

test('Y12 대상 목록 — 데모 줄은 mock 모드에서만 끼운다(운영 경로에 넣지 않는다)', () => {
  const t = src('pwrotate', 'targets.js');
  const i = t.indexOf('demoTwinExtras(');
  assert.ok(i > 0);
  assert.match(t.slice(Math.max(0, i - 200), i), /if \(isMockMode\(\)\) \{/);
  assert.equal((t.match(/demoTwinExtras\(/g) || []).length, 1);
});

/* ══ 공통 — 화면 금지 규칙 ══ */

test('화면 소스 — 백틱 문구 · 굵게 표시 · 날 select/table · 직접 fetch · window.confirm 없음', () => {
  for (const f of ['PwRun.jsx', 'PwTargets.jsx', 'PwSettings.jsx', 'pwCommon.jsx']) {
    const s = web(f);
    assert.equal(/<select[\s>]|<table[\s>]|<datalist[\s>]/.test(s), false, `${f} 날 요소`);
    assert.equal(/window\.confirm|\bsetInterval\(|[^.\w]fetch\(/.test(s), false, `${f} 금지 호출`);
    assert.equal(/textTransform:\s*'uppercase'/.test(s), false, f);
    assert.equal(/role === 'admin'/.test(s), false, f);
    for (const m of s.matchAll(/>([^<>{}]*)</g)) assert.equal(/\*\*|`/.test(m[1]), false, `${f}: ${m[1].slice(0, 40)}`);
  }
});
