/**
 * v3.78 OS 보안 점검 1차 — 별도 보안 서비스(결정 42 '나') · 설정 문서 · 대상 고르기 · 통신.
 * 설계 docs/design/os-security/README.md §5-10 · §5-14 · 목업 ㉔.
 *
 * 고정하는 것:
 *  ① 설정 연산 — rev 가 다르면 409(남의 저장을 덮지 않음) · 빼기는 사유 · 기한(최장 365일) 필수 · 기한이 지나도 저절로 다시 넣지 않음(결정 24) · 예외는 아는 항목만.
 *  ② 대상 고르기 · 주기 판정(기본 꺼짐 · 주 1회 슬롯).
 *  ③ 통신 — 판 · 토큰 · 정해 둔 호출 다섯 가지만 · 줄 길이 상한을 읽는 중에 · 소켓 · 토큰 파일 0600 · 남은 소켓은 아무도 듣지 않을 때만 지움.
 *  ④ 끝에서 끝 — 실제 Linux 스크립트 출력을 넣어 판정 · 저장 · 조회(범위로 자름 · 관리자 판본만 이름 목록) · 실패 · 겹침 · 다른 회차.
 *  ⑤ 실제 자식 프로세스로 띄우고 SIGTERM 으로 끝내면 소켓을 치운다.
 *  ⑥ 소스 경계 — 보안 서비스는 계정 저장소를 불러오지 않고, 포탈 코드는 보안 DB 를 열지 않는다.
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
const require32 = () => crypto.randomBytes(16).toString('hex');
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');
const CFG = await import('../src/ossec/config.js');
const RPC = await import('../src/ossec/rpc.js');
const SCR = await import('../src/ossec/script.js');
const SVC = await import('../src/ossec/service/main.js');
const CLI = await import('../src/ossec/client.js');
// 길을 데모 자식으로 고정한다 — 데이터 원천 기본값(mock)에 숨어 기대지 않게(5축 D3: DATA_SOURCE=live 로 돌리면 실패했다)
const OSSEC_MODE = await import('../src/ossec/mode.js');
const PIN_CHILD = () => ({ mode: 'child', reason: 'demo' });
OSSEC_MODE._setOssecModeForTest(PIN_CHILD);

const NOW = Date.UTC(2026, 11, 4, 12, 30);
const DAY = 86_400_000;
let seq = 0;
const ctx = (extra = {}) => ({ now: NOW, actor: 'admin', newId: () => `id${++seq}`, ...extra });

test('① 설정 연산 — rev · 사유 · 기한 · 겹침 · 모르는 연산', () => {
  const c0 = CFG.normalizeConfig(null);
  assert.equal(c0.enabled, false, '기본 꺼짐(결정 4)');
  assert.throws(() => CFG.applyConfigOp(c0, { op: 'schedule', rev: 5, enabled: true }, ctx()), (e) => e.status === 409 && e.code === 'rev-mismatch');
  const c1 = CFG.applyConfigOp(c0, { op: 'schedule', rev: 0, enabled: true, schedule: { weekday: 3, hour: 1 }, concurrency: 2, targetTimeoutSec: 90 }, ctx());
  assert.equal(c1.rev, 1); assert.equal(c1.enabled, true); assert.deepEqual(c1.schedule, { weekday: 3, hour: 1 });
  assert.equal(c0.rev, 0, '입력 문서를 바꾸지 않는다');
  for (const bad of [{ schedule: { weekday: 7, hour: 1 } }, { schedule: { weekday: 1, hour: 24 } }, { concurrency: 0 }, { targetTimeoutSec: 5000 }]) {
    assert.throws(() => CFG.applyConfigOp(c1, { op: 'schedule', rev: 1, enabled: true, schedule: { weekday: 1, hour: 1 }, concurrency: 2, targetTimeoutSec: 90, ...bad }, ctx()), (e) => e.status === 400);
  }
  assert.throws(() => CFG.applyConfigOp(c1, { op: 'schedule', rev: 1, enabled: 'yes', schedule: { weekday: 1, hour: 1 }, concurrency: 2, targetTimeoutSec: 90 }, ctx()), /켜짐 여부/);
  const tid = 'vm|vcA|4200aaaa-0000-0000-0000-000000000001';
  assert.throws(() => CFG.applyConfigOp(c1, { op: 'exclude-add', rev: 1, targetId: tid, reason: '', until: NOW + DAY }, ctx()), /사유/);
  assert.throws(() => CFG.applyConfigOp(c1, { op: 'exclude-add', rev: 1, targetId: tid, reason: '운영 중단 기간' }, ctx()), /기한/);
  assert.throws(() => CFG.applyConfigOp(c1, { op: 'exclude-add', rev: 1, targetId: tid, reason: '운영 중단 기간', until: NOW - 1 }, ctx()), /하루 뒤/);
  // 반증 6 — 이상한 형 · 보이지 않는 사유 · 0일 기한을 받았다
  for (const bad of [{ until: NOW + 1 }, { until: String(NOW + 2 * DAY) }, { until: `0x${(NOW + 2 * DAY).toString(16)}` }, { until: [NOW + 2 * DAY] }]) {
    assert.throws(() => CFG.applyConfigOp(c1, { op: 'exclude-add', rev: 1, targetId: tid, reason: '운영 중단 기간', ...bad }, ctx()), /기한/, JSON.stringify(bad));
  }
  for (const reason of ['\u200b\u200b\u200b', '\u202e\u2066', {}, ['ab'], 12]) {
    assert.throws(() => CFG.applyConfigOp(c1, { op: 'exclude-add', rev: 1, targetId: tid, reason, until: NOW + 2 * DAY }, ctx()), /사유/, JSON.stringify(reason));
  }
  assert.throws(() => CFG.applyConfigOp(c1, { op: 'exclude-add', rev: 1, targetId: tid, reason: '운영 중단 기간', until: NOW + 366 * DAY }, ctx()), /최장 365일/);
  assert.throws(() => CFG.applyConfigOp(c1, { op: 'exclude-add', rev: 1, targetId: 'bad id;rm', reason: '운영 중단 기간', until: NOW + DAY }, ctx()), /대상 id/);
  const c2 = CFG.applyConfigOp(c1, { op: 'exclude-add', rev: 1, targetId: tid, name: 'kr-db-01', vcenterId: 'vcA', reason: '운영 중단 기간', until: NOW + 30 * DAY }, ctx());
  assert.equal(c2.exclusions.length, 1); assert.equal(c2.exclusions[0].by, 'admin');
  assert.throws(() => CFG.applyConfigOp(c2, { op: 'exclude-add', rev: 2, targetId: tid, reason: '두 번째', until: NOW + DAY }, ctx()), (e) => e.status === 409);
  const xid = c2.exclusions[0].id;
  const c3 = CFG.applyConfigOp(c2, { op: 'exclude-extend', rev: 2, id: xid, reason: '연장 사유', until: NOW + 60 * DAY }, ctx());
  assert.equal(c3.exclusions[0].until, NOW + 60 * DAY);
  assert.throws(() => CFG.applyConfigOp(c3, { op: 'exclude-remove', rev: 3, id: 'nope' }, ctx()), (e) => e.status === 404);
  const c4 = CFG.applyConfigOp(c3, { op: 'exception-add', rev: 3, targetId: tid, checkId: 'L-SSH-01', reason: '이전 계획 있음', until: NOW + 10 * DAY }, ctx());
  assert.equal(c4.exceptions.length, 1);
  assert.throws(() => CFG.applyConfigOp(c4, { op: 'exception-add', rev: 4, targetId: tid, checkId: 'L-XX-99', reason: '모름', until: NOW + DAY }, ctx()), /모르는 항목/);
  assert.throws(() => CFG.applyConfigOp(c4, { op: 'delete-all', rev: 4 }, ctx()), /모르는 설정 연산/);
  // 예전 exceptionsFor(대상 하나의 예외 Map)는 호출처 없는 죽은 코드라 지웠다(반증 10회차 S10-11 — 보안 서비스는 viewCtx 가 직접 만든다) — 저장된 예외로 같은 것을 본다
  assert.deepEqual(c4.exceptions.filter((e) => e.targetId === tid).map((e) => e.checkId), ['L-SSH-01']);
  // 읽기는 관대하게 — 틀린 줄은 버리고, 모르는 칸은 버린다
  const n = CFG.normalizeConfig({ rev: 3, enabled: true, evil: 1, exclusions: [{ id: 'a', targetId: 'ok|x', until: 5 }, { id: 'b', targetId: 'bad id', until: 5 }], exceptions: [{ id: 'c', targetId: 'ok|x', checkId: 'NOPE', until: 5 }] });
  assert.equal(n.exclusions.length, 1); assert.equal(n.exceptions.length, 0); assert.equal(n.evil, undefined);
});

test('② 대상 고르기 · 주기 판정', () => {
  const cand = [
    { id: 'vm|vcA|1', vcenterId: 'vcA', collectable: true }, { id: 'vm|vcA|2', vcenterId: 'vcA', collectable: true },
    { id: 'vm|vcB|3', vcenterId: 'vcB', collectable: true }, { id: 'vm|vcC|4', vcenterId: 'vcC', collectable: false },
    { id: 'vm|vcD|5', vcenterId: 'vcD', collectable: true }, { id: 'vm|vcD|6', vcenterId: 'vcD', collectable: true },
  ];
  const cfg = CFG.normalizeConfig({ vcenters: { vcB: { mode: 'off' }, vcD: { mode: 'selected', selected: ['vm|vcD|5'] } },
    exclusions: [{ id: 'e1', targetId: 'vm|vcA|2', until: NOW - 1 }] });
  const r = CFG.selectTargets(cand, cfg, { now: NOW });
  assert.deepEqual(r.targets.map((t) => t.id), ['vm|vcA|1', 'vm|vcD|5']);
  assert.equal(r.skipped.excludedExpired, 1, '기한이 지난 빼기도 여전히 뺀다(결정 24) — 따로 센다');
  assert.equal(r.skipped.off, 1); assert.equal(r.skipped.notSelected, 1); assert.equal(r.skipped.notCollectable, 1);
  assert.deepEqual(CFG.selectTargets(cand, cfg, { now: NOW, onlyIds: ['vm|vcA|1', 'vm|vcB|3'] }).targets.map((t) => t.id), ['vm|vcA|1'], '고른 대상도 끈 vCenter 는 돌지 않는다');
  // 주기: 화요일(2) 02시 KST
  const on = CFG.normalizeConfig({ enabled: true, schedule: { weekday: 2, hour: 2 } });
  const tue0230 = Date.UTC(2026, 11, 7, 17, 30);   // 12-08(화) 02:30 KST
  assert.equal(CFG.scheduleDue(on, { now: tue0230, lastScheduledAt: null }), true);
  assert.equal(CFG.scheduleDue(on, { now: tue0230, lastScheduledAt: tue0230 - 10 * 60_000 }), false, '이번 슬롯에 이미 돌았다');
  assert.equal(CFG.scheduleDue(on, { now: tue0230, lastScheduledAt: tue0230 - 2 * DAY }), true, '지난주 실행 뒤 처음');
  assert.equal(CFG.scheduleDue(on, { now: Date.UTC(2026, 11, 7, 16, 30), lastScheduledAt: Date.UTC(2026, 11, 1, 17, 5) }), false, '슬롯 전(01:30)에는 지난주 실행으로 충분');
  assert.equal(CFG.scheduleDue(CFG.normalizeConfig({ enabled: false }), { now: tue0230, lastScheduledAt: null }), false, '꺼져 있으면 돌지 않는다');
  // 5축 1-2(재현): 화 02시로 목 14:00 에 켜면 — 예전에는 5분 안에 돌았다(지난 주기 회차가 없으니 '놓친 슬롯')
  const thu1400 = Date.UTC(2026, 11, 10, 5, 0);   // 목 14:00 KST
  const c0 = CFG.normalizeConfig(null);
  const en = CFG.applyConfigOp(c0, { op: 'schedule', rev: 0, enabled: true, schedule: { weekday: 2, hour: 2 }, concurrency: 4, targetTimeoutSec: 120 }, ctx({ now: thu1400 }));
  assert.equal(en.scheduleSetAt, thu1400);
  assert.equal(CFG.scheduleDue(en, { now: thu1400 + 5 * 60_000, lastScheduledAt: null }), false, '켜자마자 돌지 않는다');
  const nextTue = Date.UTC(2026, 11, 14, 17, 10);   // 다음 화 02:10 KST
  assert.equal(CFG.scheduleDue(en, { now: nextTue, lastScheduledAt: null }), true, '켠 뒤의 첫 슬롯');
  assert.equal(CFG.nextScheduledAt(en, { now: thu1400, lastScheduledAt: null }), Date.UTC(2026, 11, 14, 17, 0), '화면의 다음 점검 예정');
  // 포탈이 슬롯 시각에 꺼져 있었다 — 3시간 안이면 따라잡고, 넘으면 다음 주(업무 시간에 돌지 않게)
  assert.equal(CFG.scheduleDue(en, { now: Date.UTC(2026, 11, 14, 19, 30), lastScheduledAt: null }), true, '04:30 — 따라잡기 창 안');
  assert.equal(CFG.scheduleDue(en, { now: Date.UTC(2026, 11, 15, 0, 0), lastScheduledAt: null }), false, '09:00 — 창 밖');
  assert.equal(CFG.nextScheduledAt(en, { now: Date.UTC(2026, 11, 15, 0, 0), lastScheduledAt: null }), Date.UTC(2026, 11, 21, 17, 0));
  // 이미 켜진 채 요일 · 시각만 바꾸면 그 순간부터 다시 센다 · 같은 값 저장은 켠 시각을 바꾸지 않는다
  const same = CFG.applyConfigOp(en, { op: 'schedule', rev: en.rev, enabled: true, schedule: { weekday: 2, hour: 2 }, concurrency: 8, targetTimeoutSec: 120 }, ctx({ now: thu1400 + DAY }));
  assert.equal(same.scheduleSetAt, thu1400);
  const moved = CFG.applyConfigOp(en, { op: 'schedule', rev: en.rev, enabled: true, schedule: { weekday: 3, hour: 1 }, concurrency: 4, targetTimeoutSec: 120 }, ctx({ now: thu1400 + DAY }));
  assert.equal(moved.scheduleSetAt, thu1400 + DAY);
  assert.equal(CFG.normalizeConfig({ scheduleSetAt: 'x' }).scheduleSetAt, null);
});

test('③ 통신 — 경로 · 토큰 · 요청 검사', () => {
  assert.match(RPC.socketPathFor('/x/cfg', 'linux'), /\/x\/cfg\/ossec\.sock$/);
  assert.match(RPC.socketPathFor('/x/cfg', 'win32'), /^\\\\\.\\pipe\\vmware-portal-ossec-[0-9a-f]{16}$/);
  assert.notEqual(RPC.socketPathFor('/a', 'win32'), RPC.socketPathFor('/b', 'win32'), '설치마다 다른 파이프');
  const tok = 'a'.repeat(64);
  // 판 2: 토큰을 싣지 않는다 — 본문 + HMAC(토큰, 'req' 본문) · 표지 · 시각 · 되보내기 거부
  const T0 = Date.UTC(2026, 11, 4, 3, 0);
  let nseq = 0;
  const plainOf = (bo = {}) => JSON.stringify({ call: 'health', args: {}, nonce: (++nseq).toString(16).padStart(32, '0'), ts: T0, ...bo });
  const mk = (bo = {}, o = {}, key = tok) => JSON.stringify({ v: RPC.PROTOCOL_V, body: RPC.sealBody(key, 'req', plainOf(bo)), ...o });
  assert.equal(RPC.parseRequest(mk(), { token: tok, now: T0 }).call, 'health');
  assert.equal(RPC.PROTOCOL_V, 2);
  assert.throws(() => RPC.parseRequest(mk({}, { v: 1 }), { token: tok, now: T0 }), (e) => e.code === 'version-mismatch');
  assert.throws(() => RPC.parseRequest(mk({}, {}, 'b'.repeat(64)), { token: tok, now: T0 }), (e) => e.code === 'unauthorized', '다른 키로 만든 확인 값');
  assert.throws(() => RPC.parseRequest(mk({}, { body: plainOf() }), { token: tok, now: T0 }), (e) => e.code === 'unauthorized', '봉인하지 않은 평문 본문은 받지 않는다');
  { const line = JSON.parse(mk()); const [iv, ct, tag] = line.body.split('.'); const b = Buffer.from(ct, 'base64'); b[0] ^= 1; line.body = [iv, b.toString('base64'), tag].join('.'); assert.throws(() => RPC.parseRequest(JSON.stringify(line), { token: tok, now: T0 }), (e) => e.code === 'unauthorized', '봉인을 한 비트만 바꿔도 받지 않는다(GCM 태그)'); }
  { const body = RPC.sealBody(tok, 'res', plainOf()); assert.throws(() => RPC.parseRequest(JSON.stringify({ v: 2, body }), { token: tok, now: T0 }), (e) => e.code === 'unauthorized', '응답 방향 키로 봉인한 것은 요청으로 통하지 않는다'); }
  assert.equal(JSON.parse(mk()).body.includes('health'), false, '본문은 봉인돼 선 위에서 읽히지 않는다(가로챈 쪽이 점검 출력을 읽지 못하게)');
  assert.throws(() => RPC.parseRequest(mk({ ts: T0 - RPC.SKEW_MS - 1 }), { token: tok, now: T0 }), (e) => e.code === 'unauthorized', '오래된 요청');
  const seen = new Map(); const once = mk();
  RPC.parseRequest(once, { token: tok, now: T0, seen });
  assert.throws(() => RPC.parseRequest(once, { token: tok, now: T0, seen }), (e) => /되보내기/.test(e.message), '같은 요청을 다시 보내면 거부');
  assert.equal(JSON.stringify(mk()).includes(tok), false, '요청에 토큰이 실리지 않는다');
  for (const call of ['purge', 'delete', 'exec', 'constructor', '__proto__', 'toString']) assert.throws(() => RPC.parseRequest(mk({ call }), { token: tok, now: T0 }), (e) => e.code === 'unknown-call', call);
  assert.throws(() => RPC.parseRequest('{', { token: tok, now: T0 }), (e) => e.code === 'bad-frame');
  assert.throws(() => RPC.parseRequest(mk({ args: [] }), { token: tok, now: T0 }), (e) => e.code === 'bad-frame');
  assert.throws(() => RPC.parseRequest(mk({ nonce: 'x' }), { token: tok, now: T0 }), (e) => e.code === 'bad-frame');
  // 응답 — 표지를 되돌리고 'res' 로 서명한다
  const res = JSON.parse(RPC.responseLine(tok, 'f'.repeat(32), { ok: true, result: 1 }));
  assert.equal(JSON.parse(RPC.openBody(tok, 'res', res.body)).nonce, 'f'.repeat(32));
  assert.deepEqual([...RPC.CALLS], ['health', 'run', 'ingest', 'query', 'config'], '호출은 다섯 가지 — 지우기 호출 없음');
  // 토큰은 선에 싣지 않는다(봉인 키로만) — 예전 tokenEqual(대조)은 호출처 없는 죽은 코드라 지웠다(반증 10회차 S10-11)
  assert.equal(RPC.tokenEqual, undefined);
  assert.equal(mk().includes(tok), false, '요청 줄에 토큰이 없다');
});

/* ── 끝에서 끝(같은 프로세스 안에서 서비스를 띄움) ── */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-svc-'));
const cfgDir = path.join(dir, 'cfg');
let clock = NOW;
const svc = await SVC.startService({ configDir: cfgDir, dbFile: path.join(dir, 'db', 'ossec.db'), now: () => clock, log: { log() {}, warn() {} } });
test.after(async () => { await svc.close(); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const call = (c, a, o = {}) => CLI.ossecCall(c, a, { configDir: cfgDir, ...o });

/** root 로 돌 때 시험 파일끼리 대상용 잠금 표지(/run)를 함께 쓰지 않게 — 시험 폴더로 바꾼 사본을 돌린다(병렬 시험이 서로 '겹침' 으로 본 간헐 실패). */
const lockForTest = (script, dir) => (process.getuid?.() === 0 ? script.replace('L=/run/portal-ossec.lock', `L=${dir}/root-ossec.lock`) : script);
/** 실제 Linux 스크립트를 이 기계의 sh 로 돌린 출력(Linux 가 아니면 손으로 만든 출력). */
function realLinuxOutput(nonce) {
  if (process.platform !== 'linux') return { stdout: `OSSEC1 H nonce=${nonce} pid=1 os=linux uid=0 v=1\nOSSEC1 V L-AC-04 names root\nOSSEC1 END`, stderr: '' };
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-run-'));
  const f = path.join(d, 's.sh');
  fs.writeFileSync(f, lockForTest(SCR.buildLinuxScript({ nonce }), d));
  const r = spawnSync('sh', [f], { encoding: 'utf8', env: { ...process.env, HOME: d }, timeout: 60_000 });
  try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  return { stdout: r.stdout, stderr: r.stderr };
}

test('③-2 소켓 · 토큰 파일 0600 · 토큰이 틀리면 거부 · 모르는 호출 거부 · 큰 요청은 읽는 중에 끊음', { skip: process.platform === 'win32' }, async () => {
  assert.equal(fs.statSync(svc.socketPath).mode & 0o777, 0o600, '소켓 0600');
  const odir = RPC.ossecDirOf(cfgDir);
  assert.equal(path.dirname(svc.socketPath), odir, '소켓 · 토큰 · DB 는 설정 폴더 아래 ossec/ 한 곳(단위 파일이 이 폴더만 보이게 한다)');
  assert.equal(fs.statSync(odir).mode & 0o777, 0o700, '보안 서비스 폴더 0700');
  assert.equal(fs.statSync(RPC.tokenPathFor(odir)).mode & 0o777, 0o600, '토큰 0600');
  assert.equal(fs.existsSync(RPC.tokenPathFor(cfgDir)), false, '설정 폴더 바로 아래에는 토큰이 없다');
  const raw = (line) => new Promise((resolve) => { const s = net.createConnection(svc.socketPath, () => s.write(line)); let b = ''; s.on('data', (d) => { b += d; }); s.on('close', () => resolve(b)); s.on('error', () => resolve(b)); });
  const tok = RPC.readToken(RPC.ossecDirOf(cfgDir));
  const req = (bo, key = tok) => `${JSON.stringify({ v: RPC.PROTOCOL_V, body: RPC.sealBody(key, 'req', JSON.stringify({ call: 'health', args: {}, nonce: require32(), ts: Date.now(), ...bo })) })}\n`;
  const body = (line) => JSON.parse(RPC.openBody(tok, 'res', JSON.parse(line).body));
  const bad = body(await raw(req({}, 'f'.repeat(64))));
  assert.equal(bad.ok, false); assert.equal(bad.error.code, 'unauthorized');
  const unk = body(await raw(req({ call: 'purge' })));
  assert.equal(unk.error.code, 'unknown-call');
  // 응답을 받고도 닫지 않는 연결이 자리 상한(SVC.MAX_CONN — 반증 10회차 S10-1 에서 32 → 실행기 최대 동시 수 + 여유)만큼 있어도 자리를 무기한 차지하지 않는다 —
  // 서비스가 응답 뒤 2초 안에 자기 쪽을 닫는다(반증 4ⓐ). 상한을 다 채워야 그 닫기가 없을 때(변이 M02) 다음 호출이 자리를 못 얻는다(기다림 시한에 끊김)
  const holders = await Promise.all(Array.from({ length: SVC.MAX_CONN }, () => new Promise((resolve) => {
    const s = net.createConnection({ path: svc.socketPath, allowHalfOpen: true }, () => s.write(req({})));
    s.on('error', () => {}); s.on('data', () => resolve(s)); s.on('end', () => {});
  })));
  await new Promise((r) => setTimeout(r, 2_600));
  const after = await CLI.ossecCall('health', {}, { configDir: cfgDir }).catch((e) => ({ err: e.code }));
  assert.ok(after && !after.err, `붙잡힌 연결 ${SVC.MAX_CONN}개 뒤에도 호출이 통한다: ${JSON.stringify(after).slice(0, 80)}`);
  for (const h of holders) h.destroy();
  const t0 = Date.now();
  const big = await raw(`{"v":1,"x":"${'a'.repeat(RPC.REQUEST_MAX_BYTES + 10)}`);
  assert.equal(big, '', '상한을 넘으면 답 없이 끊는다');
  assert.ok(Date.now() - t0 < 10_000);
  // 토큰이 없으면 포탈 쪽은 '응답 없음' 으로 본다(지어내지 않는다)
  await assert.rejects(CLI.ossecCall('health', {}, { configDir: path.join(dir, 'empty') }), (e) => e.code === 'no-token');
  const h = CLI.httpOf(Object.assign(new Error('x'), { code: 'unavailable' }));
  assert.equal(h.status, 503); assert.equal(h.body.error, 'ossec-unavailable');
});

test('③-4 통로를 가로챈 쪽 — 토큰을 받지 못하고 응답을 위조하지 못한다 · 끊긴 연결은 응답 없음(503)', { skip: process.platform === 'win32' }, async () => {
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-imp-'));
  const sockPath = path.join(d2, 'imp.sock');
  const tok = 'c'.repeat(64);
  let got = '';
  const mode = { v: 'forge' };
  const srv = net.createServer((s) => {
    s.on('data', (b) => {
      got += b;
      if (!got.includes('\n')) return;
      if (mode.v === 'drop') { s.destroy(); return; }
      // 가로챈 쪽은 요청을 풀지 못한다 — 아무 표지로나 다른 키로 봉인해 답해 본다
      let readable = true; try { RPC.openBody('d'.repeat(64), 'req', JSON.parse(got.split('\n')[0]).body); } catch { readable = false; }
      mode.readable = readable;
      const body = RPC.sealBody('d'.repeat(64), 'res', JSON.stringify({ ok: true, result: { pwned: true }, nonce: '0'.repeat(32) }));
      s.end(`${JSON.stringify({ v: RPC.PROTOCOL_V, body })}\n`);
    });
  });
  await new Promise((r) => srv.listen(sockPath, r));
  await assert.rejects(RPC.callService({ socketPath: sockPath, token: tok, call: 'health' }), (e) => e.code === 'unauthorized', '토큰을 모르는 쪽의 응답은 받지 않는다');
  assert.equal(got.includes(tok), false, '가로챈 쪽은 토큰을 받지 못한다');
  assert.equal(mode.readable, false, '가로챈 쪽은 요청 본문을 풀지 못한다');
  assert.equal(got.includes('health'), false, '호출 이름도 평문으로 가지 않는다');
  assert.ok(CLI.UNAVAILABLE_CODES.includes('unauthorized'), '화면은 응답 없음(503)으로 본다');
  mode.v = 'drop'; got = '';
  await assert.rejects(RPC.callService({ socketPath: sockPath, token: tok, call: 'health' }), (e) => CLI.UNAVAILABLE_CODES.includes(e.code), '받기 전에 끊기면 응답 없음 — 500 으로 새지 않는다(반증 4ⓑ)');
  await new Promise((r) => srv.close(r));
  try { fs.rmSync(d2, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
});

test('③-5 격리 단위(다른 계정) — OSSEC_DIR · 그룹 공유 권한(폴더 0750 · 소켓 0660 · 토큰 0640 · DB 0600)', { skip: process.platform === 'win32' }, async () => {
  assert.equal(RPC.ossecDirOf('/etc/vmware-portal', { OSSEC_DIR: '/var/lib/vmware-portal-sec' }), '/var/lib/vmware-portal-sec');
  assert.equal(RPC.ossecDirOf('/etc/vmware-portal', { OSSEC_DIR: 'relative/dir' }), '/etc/vmware-portal/ossec', '절대 경로만');
  assert.equal(RPC.ossecDirOf('/etc/vmware-portal', {}), '/etc/vmware-portal/ossec');
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-share-'));
  const sv = await SVC.startService({ configDir: path.join(d2, 'cfg'), dir: path.join(d2, 'state'), shareGroup: true, log: { log() {}, warn() {} } });
  try {
    assert.equal(fs.statSync(path.join(d2, 'state')).mode & 0o777, 0o750);
    assert.equal(fs.statSync(sv.socketPath).mode & 0o777, 0o660);
    assert.equal(fs.statSync(RPC.tokenPathFor(path.join(d2, 'state'))).mode & 0o777, 0o640);
    assert.equal(fs.statSync(path.join(d2, 'state', 'ossec.db')).mode & 0o777, 0o600, '보안 기록은 그 계정만');
  } finally { await sv.close(); try { fs.rmSync(d2, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('③-3 남은 소켓 — 살아 있으면 두 번째 시작을 거부, 소켓이 아닌 파일은 지우지 않음', { skip: process.platform === 'win32' }, async () => {
  // 거부돼야 할 시작이 떠 버리면(회귀) 그 서비스를 곧바로 닫는다 — 열린 채 두면 시험 파일이 끝나지 않아 실패가 시한 초과로만 드러났다(반증 3회차 V6 · 변이 N12)
  const startOrError = async (opts) => {
    let s;
    try { s = await SVC.startService(opts); } catch (e) { return e; }
    await s.close();
    return null;
  };
  const e1 = await startOrError({ configDir: cfgDir, dbFile: path.join(dir, 'db2', 'ossec.db'), log: { log() {} } });
  assert.ok(e1 && /이미 돌고/.test(e1.message) && e1.code === 'already-running', `끝 코드 3 으로 이어지는 코드 — ${e1 ? e1.message : '두 번째 서비스가 떴다'}`);
  const d2 = path.join(dir, 'cfg2'); fs.mkdirSync(path.join(d2, 'ossec'), { recursive: true });
  fs.writeFileSync(path.join(d2, 'ossec', 'ossec.sock'), 'not a socket');
  const e2 = await startOrError({ configDir: d2, dbFile: path.join(dir, 'db3', 'ossec.db'), log: { log() {} } });
  assert.match(e2 ? e2.message : '서비스가 떴다', /소켓이 아닙니다/);
  assert.equal(fs.readFileSync(path.join(d2, 'ossec', 'ossec.sock'), 'utf8'), 'not a socket');
});

test('④ 끝에서 끝 — 설정 · 회차 · 결과 넣기 · 조회(범위 · 관리자 판본)', async () => {
  const h = await call('health');
  assert.equal(h.enabled, false); assert.equal(h.latestCount, 0);
  assert.equal(h.lastIngestAt, null, '결과가 없으면 null — 0(1970년)이 아니다');
  assert.equal(h.historyDays, 400, '보관일은 서비스 값 — 화면이 숫자를 박지 않는다');
  const cfg = await call('config', { op: 'get' });
  assert.equal(cfg.rev, 0);
  await assert.rejects(call('config', { op: 'set', actor: 'a', req: { op: 'schedule', rev: 9, enabled: true } }), (e) => e.status === 409);
  const c1 = await call('config', { op: 'set', actor: 'admin', req: { op: 'exception-add', rev: 0, targetId: 'vm|vcA|u-2', checkId: 'L-AC-04', reason: '계정 정리 예정', until: NOW + 5 * DAY } });
  assert.equal(c1.rev, 1);
  await call('run', { phase: 'begin', id: 'r1', trigger: 'manual', actor: 'admin', planned: 4, skipped: { off: 1 } });
  const n1 = SCR.newNonce();
  const o1 = realLinuxOutput(n1);
  const t1 = { id: 'vm|vcA|u-1', vcenterId: 'vcA', name: 'kr-web-01', os: 'linux', kind: 'vm', guestOS: 'Ubuntu' };
  const r1 = await call('ingest', { runId: 'r1', target: t1, nonce: n1, output: { ...o1, ms: 1200 } });
  assert.equal(r1.state, 'ok', JSON.stringify(r1));
  // 손으로 만든 출력 — UID 0 둘(예외 있음) · root SSH 허용
  const n2 = SCR.newNonce();
  const o2 = [`OSSEC1 H nonce=${n2} pid=9 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-04 names root toor', 'OSSEC1 V L-SSH-01 permitrootlogin yes', 'OSSEC1 V L-SSH-02 permitemptypasswords no', 'OSSEC1 END'].join('\n');
  const r2 = await call('ingest', { runId: 'r1', target: { ...t1, id: 'vm|vcA|u-2', name: 'kr-db-02' }, nonce: n2, output: { stdout: o2, stderr: '' } });
  assert.equal(r2.state, 'ok');
  assert.equal(r2.scoreState, 'insufficient', '판정 3 ÷ 해당 8 — 판정 부족');
  const r3 = await call('ingest', { runId: 'r1', target: { ...t1, id: 'vm|vcB|u-3', vcenterId: 'vcB', name: 'us-app-03' }, failure: { code: 'no-creds' } });
  assert.equal(r3.state, 'unread');
  const n4 = SCR.newNonce();
  const r4 = await call('ingest', { runId: 'r1', target: { ...t1, id: 'vm|vcB|u-4', vcenterId: 'vcB', name: 'us-app-04', os: 'windows' }, nonce: n4, output: { stdout: '', stderr: 'File C:\\x.ps1 cannot be loaded because running scripts is disabled on this system.' } });
  assert.equal(r4.state, 'unread');
  const r5 = await call('ingest', { runId: 'r1', target: { ...t1, id: 'vm|vcB|u-5', vcenterId: 'vcB', name: 'us-app-05' }, nonce: n4, output: { stdout: `OSSEC1 H nonce=${n4} busy=1`, stderr: '' } });
  assert.equal(r5.state, 'busy');
  const r6 = await call('ingest', { runId: 'r1', target: { ...t1, id: 'vm|vcB|u-6', vcenterId: 'vcB', name: 'us-app-06' }, nonce: SCR.newNonce(), output: { stdout: o2, stderr: '' } });
  assert.equal(r6.state, 'unread', '다른 회차 표지의 출력은 버린다');
  await assert.rejects(call('ingest', { runId: 'r1', target: { ...t1, id: 'bad id' }, nonce: n1, output: o1 }), (e) => e.status === 400);
  await assert.rejects(call('ingest', { runId: 'r1', target: t1, nonce: "'; rm -rf /", output: o1 }), (e) => e.status === 400);
  const end = await call('run', { phase: 'end', id: 'r1', done: 6, note: '' });
  assert.equal(end.done, 6); assert.equal(end.skipped.off, 1);

  const ov = await call('query', { view: 'overview', scope: { vcenters: null } });
  assert.equal(ov.totals.targets, 6); assert.equal(ov.totals.ok, 2); assert.equal(ov.totals.unread, 3); assert.equal(ov.totals.busy, 1);
  assert.ok(ov.unreadReasons.some((x) => x.reason === 'Windows 실행 정책이 점검 스크립트를 막음'));
  assert.ok(ov.unreadReasons.some((x) => x.reason === '게스트 계정 없음'));
  assert.equal(ov.totals.insufficient, 1);
  const ovA = await call('query', { view: 'overview', scope: { vcenters: ['vcA'] } });
  assert.equal(ovA.totals.targets, 2, '범위로 자른다');
  assert.deepEqual(ovA.byVcenter.map((v) => v.vcenterId), ['vcA']);
  assert.equal(JSON.stringify(ov).includes('kr-web-01'), false, '전체 현황에는 대상 이름이 없다(관리자 판본만)');
  await assert.rejects(call('query', { view: 'targets', scope: { vcenters: null }, detail: false }), (e) => e.status === 403);
  await assert.rejects(call('query', { view: 'check', scope: { vcenters: null }, detail: false, params: { id: 'L-SSH-01' } }), (e) => e.status === 403);
  const tl = await call('query', { view: 'targets', scope: { vcenters: ['vcB'] }, detail: true, params: {} });
  assert.equal(tl.total, 4); assert.ok(tl.rows.every((r) => r.vcenterId === 'vcB'));
  await assert.rejects(call('query', { view: 'target', scope: { vcenters: ['vcB'] }, detail: true, params: { id: 'vm|vcA|u-2' } }), (e) => e.status === 404, '범위 밖 대상은 404');
  const td = await call('query', { view: 'target', scope: { vcenters: null }, detail: true, params: { id: 'vm|vcA|u-2' } });
  const ac04 = td.items.find((i) => i.id === 'L-AC-04');
  assert.equal(ac04.result, 'exception'); assert.equal(ac04.underlying, 'fail');
  assert.equal(td.items.find((i) => i.id === 'L-SSH-01').result, 'fail');
  assert.ok(td.items.find((i) => i.id === 'L-SSH-01').fix.length > 10, '조치 안내문이 실린다');
  const ck = await call('query', { view: 'checks', scope: { vcenters: null } });
  assert.equal(ck.checks.find((c) => c.id === 'L-SSH-01').fail >= 1, true);
  const one = await call('query', { view: 'check', scope: { vcenters: null }, detail: true, params: { id: 'L-SSH-01' } });
  assert.ok(one.failing.some((f) => f.name === 'kr-db-02'));
  assert.equal((await call('query', { view: 'runs', scope: null })).runs[0].id, 'r1');
  // 두 번째 회차 — '지난 점검 대비' 와 새로 실패
  clock = NOW + 7 * DAY;
  await call('run', { phase: 'begin', id: 'r2', trigger: 'schedule', planned: 1 });
  const n7 = SCR.newNonce();
  const o7 = [`OSSEC1 H nonce=${n7} pid=9 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-01 count 1', 'OSSEC1 V L-AC-01 names test', 'OSSEC1 V L-AC-04 names root toor', 'OSSEC1 V L-SSH-01 permitrootlogin yes', 'OSSEC1 V L-SSH-02 permitemptypasswords no', 'OSSEC1 END'].join('\n');
  await call('ingest', { runId: 'r2', target: { ...t1, id: 'vm|vcA|u-2', name: 'kr-db-02' }, nonce: n7, output: { stdout: o7, stderr: '' } });
  const td2 = await call('query', { view: 'target', scope: null, detail: true, params: { id: 'vm|vcA|u-2' } });
  assert.equal(td2.items.find((i) => i.id === 'L-AC-01').newFail, true, '지난번 통과 → 이번 실패');
  assert.equal(td2.items.find((i) => i.id === 'L-SSH-01').newFail, false, '지난번에도 실패');
  assert.equal(td2.history.length, 2);
  assert.equal(td2.name, 'kr-db-02'); assert.equal(td2.state, 'ok', '상세의 머리 칸(목록을 거치지 않음)');
  assert.equal((await call('run', { phase: 'last-schedule', id: 'x' })).started, NOW + 7 * DAY);
  // 예외 기한이 지나면 원래 결과
  clock = NOW + 9 * DAY;
  const n8 = SCR.newNonce();
  await call('ingest', { runId: 'r2', target: { ...t1, id: 'vm|vcA|u-2', name: 'kr-db-02' }, nonce: n8, output: { stdout: o7.replace(n7, n8), stderr: '' } });
  const td3 = await call('query', { view: 'target', scope: null, detail: true, params: { id: 'vm|vcA|u-2' } });
  assert.equal(td3.items.find((i) => i.id === 'L-AC-04').result, 'fail', '만료된 예외는 적용하지 않는다');
});

test('④-2 다시 켠 뒤 — 마지막으로 받은 결과는 DB 의 최신 시각(집계 함수는 한 문장에 하나)', async () => {
  const { openOssecDb } = await import('../src/ossec/service/db.js');
  const { createHandlers } = await import('../src/ossec/service/handlers.js');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-restart-'));
  const db = await openOssecDb(path.join(d, 'ossec.db'));
  const A = createHandlers({ db, now: () => NOW });
  A.run({ phase: 'begin', id: 'r9', trigger: 'manual', actor: 'admin', planned: 1 });
  const nc = SCR.newNonce();
  const out = [`OSSEC1 H nonce=${nc} pid=9 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-04 names root', 'OSSEC1 END'].join('\n');
  A.ingest({ runId: 'r9', target: { id: 'vm|vcA|u-9', vcenterId: 'vcA', name: 'x', os: 'linux', kind: 'vm' }, nonce: nc, output: { stdout: out, stderr: '' } });
  // 끝 기록 없이 다음 회차가 시작되면 앞 회차는 끊긴 회차 — 끝 기록을 적는다(반증 10회차 S10-2 · 계약 C2: 예전에는 finished null · 노트만이라 '돈 것' 으로 슬롯을 소진했다).
  // 끝 시각은 지어내지 않는다 — 그 회차가 **마지막으로 받은 결과의 시각**(여기서는 적재 시각 NOW) · 한 수는 받은 결과 수(1) · 끊김 표지 cut.
  A.run({ phase: 'begin', id: 'r10', trigger: 'schedule', actor: '주기 점검', planned: 0 });
  const r9 = db.prepare("SELECT finished, done, note, cut FROM runs WHERE id = 'r9'").get();
  assert.deepEqual({ ...r9 }, { finished: NOW, done: 1, note: '포탈 재시작 · 업그레이드로 멈춤 — 끝 기록 없음(끝 시각은 마지막으로 받은 결과 · 한 수는 받은 결과 수)', cut: 1 });
  assert.equal(db.prepare("SELECT note FROM runs WHERE id = 'r10'").get().note, '', '새 회차는 건드리지 않는다');
  const B = createHandlers({ db, now: () => NOW + 60_000 });
  const h = B.health();
  assert.equal(h.latestCount, 1);
  assert.equal(h.lastIngestAt, NOW, '다시 켠 뒤에도 DB 의 최신 시각');
  const src = fs.readFileSync(path.join(SRC, 'ossec', 'service', 'handlers.js'), 'utf8');
  for (const m of src.matchAll(/prepare\((['"`])([^'"`]*)\1/g)) {
    const n = (m[2].match(/\b(COUNT|SUM|MAX|MIN|AVG)\(/gi) || []).length;
    assert.ok(n <= 1, `집계 함수 둘 이상 한 문장: ${m[2]}`);
  }
  db.close();
});

test('⑤ 실제 자식 프로세스 — 띄우고 health · SIGTERM 으로 끝내면 소켓을 치운다', { skip: process.platform === 'win32' }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-child-'));
  // 환경은 PATH · CONFIG_DIR 둘뿐 — 단위 파일이 portal.env 를 읽지 않아도 뜬다(비밀이 이 프로세스 환경에 없다)
  const env = { PATH: process.env.PATH, CONFIG_DIR: d };
  const main = path.join(SRC, 'ossec', 'service', 'main.js');
  const child = spawn(process.execPath, ['--experimental-sqlite', main], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  // 단언이 실패해도 띄운 서비스를 고아로 남기지 않는다(반증 2회차 T3 — 실패한 실행 뒤 PPid 1 로 636초째 남아 있었다)
  try {
    let errOut = ''; child.stderr.on('data', (b) => { errOut += b; });
    const sock = RPC.socketPathFor(RPC.ossecDirOf(d));
    for (let i = 0; i < 100 && !fs.existsSync(sock); i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(fs.existsSync(sock), `소켓이 생겨야 함 — ${errOut.slice(0, 300)}`);
    const h = await CLI.ossecCall('health', {}, { configDir: d });
    assert.equal(h.pid, child.pid, '다른 프로세스가 답한다');
    // 같은 폴더로 하나 더 — 끝 코드 3(반복 실행이 그 코드에서 멈춘다) · 살아 있는 소켓을 지우지 않는다
    const second = spawnSync(process.execPath, ['--experimental-sqlite', main], { env, encoding: 'utf8', timeout: 20_000 });
    assert.equal(second.status, SVC.EXIT_ALREADY_RUNNING, second.stderr.slice(0, 300));
    assert.equal((await CLI.ossecCall('health', {}, { configDir: d })).pid, child.pid, '첫 서비스가 그대로 답한다');
    const exited = new Promise((r) => child.once('exit', (code) => r(code)));
    child.kill('SIGTERM');
    assert.equal(await exited, 0);
    assert.equal(fs.existsSync(sock), false, '끝날 때 소켓을 치운다');
    await assert.rejects(CLI.ossecCall('health', {}, { configDir: d }), (e) => e.code === 'unavailable');
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const gone = new Promise((r) => child.once('exit', r));
      child.kill('SIGKILL');
      await gone;
    }
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  }
});

test('⑦ 판 바뀜 감시 — 디스크의 판이 바뀌면 한 번만 끝내고, 못 읽음은 바뀜이 아니다', () => {
  let disk = '3.78.0'; let fired = 0; let got = null;
  const timers = { setInterval: () => ({ unref() {} }), clearInterval: () => {} };
  const w = SVC.watchAppVersion({ started: '3.78.0', read: () => disk, onChange: (v) => { fired += 1; got = v; }, timers });
  assert.equal(w.check(), false);
  disk = null; assert.equal(w.check(), false, '업그레이드가 폴더를 바꾸는 순간의 못 읽음 — 끝내지 않는다');
  disk = '3.79.0'; assert.equal(w.check(), true); assert.equal(got, '3.79.0');
  assert.equal(w.check(), false); assert.equal(fired, 1, '한 번만');
  const w2 = SVC.watchAppVersion({ started: '', read: () => '9.9.9', onChange: () => { fired += 1; }, timers });
  assert.equal(w2.check(), false, '시작 판을 못 읽었으면 감시하지 않는다(끝없는 재시작 방지)');
  assert.equal(SVC.readAppVersion(new URL('file:///nonexistent/package.json')), null);
  assert.match(SVC.readAppVersion(), /^\d+\.\d+\.\d+/);
});

test('⑥-2 실제 모듈 그래프 — 보안 서비스 프로세스가 평가 중에 불러오는 모듈(동적 import 포함)에 계정 · 인벤토리 · 서버 설정 모듈이 없다', { skip: process.platform === 'win32' }, () => {
  // 5축 점검 2-2: 정적 import 만 보던 ⑥ 은 config.js 가 평가 때 secretVault.js 를 동적으로 불러오는 것을 놓쳤다 — 해석 훅으로 실제로 센다
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-graph-'));
  const out = path.join(d, 'loaded.txt');
  fs.writeFileSync(path.join(d, 'hooks.mjs'), `import fs from 'node:fs';\nexport async function resolve(s, c, n) { const r = await n(s, c); if (r.url.startsWith('file:')) fs.appendFileSync(${JSON.stringify(out)}, r.url + '\\n'); return r; }\n`);
  fs.writeFileSync(path.join(d, 'reg.mjs'), `import { register } from 'node:module';\nregister(${JSON.stringify(`file://${path.join(d, 'hooks.mjs')}`)});\n`);
  const main = path.join(SRC, 'ossec', 'service', 'main.js');
  const r = spawnSync(process.execPath, ['--experimental-sqlite', '--import', `file://${path.join(d, 'reg.mjs')}`, '--input-type=module', '-e',
    `await import(${JSON.stringify(`file://${main}`)}); await new Promise((r) => setTimeout(r, 300));`], { encoding: 'utf8', env: { PATH: process.env.PATH, CONFIG_DIR: d }, timeout: 30_000 });
  assert.equal(r.status, 0, r.stderr.slice(0, 400));
  const loaded = fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((u) => path.relative(SRC, fileURLToPath(u)));
  assert.ok(loaded.includes(path.join('ossec', 'service', 'handlers.js')), '훅이 그래프를 센다');
  const BAD = /^(config\.js|store\.js|security\/|auth\/|vcenter\/|gpu\/|bmstor\/|sshaccess\/|winrm\/|serverinfo\/)/;
  assert.deepEqual(loaded.filter((f) => BAD.test(f.split(path.sep).join('/'))), [], '보안 서비스가 불러오면 안 되는 모듈');
  try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
});

test('⑦-2 부모 감시 — 포탈이 사라지면 자식이 스스로 끝난다(반증 7 — SIGKILL 된 포탈의 자식이 고아로 남았다)', async () => {
  const timers = { setInterval: () => ({ unref() {} }), clearInterval: () => {} };
  let gone = 0; let alive = true;
  const w = SVC.watchParent({ pid: 4242, kill: () => { if (!alive) throw Object.assign(new Error('x'), { code: 'ESRCH' }); }, onGone: () => { gone += 1; }, timers });
  assert.equal(w.check(), false);
  const wp = SVC.watchParent({ pid: 4243, kill: () => { throw Object.assign(new Error('x'), { code: 'EPERM' }); }, onGone: () => { gone += 10; }, timers });
  assert.equal(wp.check(), false, 'EPERM 은 살아 있다');
  alive = false;
  assert.equal(w.check(), true); assert.equal(w.check(), false); assert.equal(gone, 1, '한 번만');
  assert.equal(SVC.watchParent({ pid: 1, onGone: () => { gone += 100; }, timers }).check(), false, 'pid 1 · 틀린 값은 보지 않는다');
  if (process.platform === 'win32') return;
  // 실제 — 이미 끝난 프로세스의 pid 를 부모로 주면 5초 남짓 안에 끝난다
  const dead = spawnSync(process.execPath, ['-e', '0']).pid;
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-orphan-'));
  const child = spawn(process.execPath, ['--experimental-sqlite', path.join(SRC, 'ossec', 'service', 'main.js')], { env: { PATH: process.env.PATH, CONFIG_DIR: d, OSSEC_PARENT_PID: String(dead) }, stdio: 'ignore' });
  const code = await new Promise((r) => { const t = setTimeout(() => { child.kill('SIGKILL'); r('timeout'); }, 15_000); child.once('exit', (c) => { clearTimeout(t); r(c); }); });
  assert.equal(code, 0, '부모가 없으면 정상 종료');
  try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
});

test('⑥ 소스 경계 — 보안 서비스는 계정 저장소를 모르고, 포탈 코드는 보안 DB 를 열지 않는다', () => {
  const svcDir = path.join(SRC, 'ossec', 'service');
  const FORBID = /from\s+['"][^'"]*(credentialStore|secretVault|gpu\/settings|gpu\/guestops|vcenter\/|store\.js|bmstor\/|sshaccess\/|winrm\/|auth\/)[^'"]*['"]/;
  const seen = new Set();
  const walk = (f) => {
    if (seen.has(f)) return; seen.add(f);
    const t = fs.readFileSync(f, 'utf8');
    assert.ok(!FORBID.test(t), `${path.relative(SRC, f)} 가 계정 · 인벤토리 모듈을 불러온다`);
    for (const m of t.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) walk(path.resolve(path.dirname(f), m[1]));
  };
  for (const f of fs.readdirSync(svcDir)) walk(path.join(svcDir, f));
  // 포탈 쪽(서비스 폴더 밖)은 service/db.js · ossec.db 를 열지 않는다
  const portalSide = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'service' && d.endsWith('ossec') ? [] : portalSide(path.join(d, e.name))) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
  for (const f of portalSide(SRC)) {
    const t = fs.readFileSync(f, 'utf8');
    assert.ok(!/ossec\/service\/db\.js|['"]ossec\.db['"]/.test(t), `${path.relative(SRC, f)} 가 보안 DB 를 직접 연다`);
  }
});
