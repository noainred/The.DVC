/**
 * OS 보안 점검 — 디버깅 10회차 S 묶음(보안 서비스 · 판정 · 감독 · 라우트). 반증 보고 dbg10 S.md · W.md X-1 · R.md D1 · D3 의 S 몫.
 *
 *  X-1   도구 권한 — registerOsSecurity 가 등록하는 모든 경로의 첫 게이트가 requirePerm('tools') · viewer 403 · 운영자 · 범위 계정은 그대로.
 *  R-D1  끊긴 출력 — 판정에 쓰는 칸이 없으면 못 읽음 · END 없는 출력의 '칸 없음 = 기본값' 항목은 판정하지 않음 · 잘린 마지막 줄은 버림(줄 경계 · 글자 경계 전수).
 *  S10-1 연결 상한(계약 C1) — 실행기 최대 동시 수 + 여유 · 넘으면 기다림 · 줄까지 넘치면 끊되 셈 · 요청 읽기 시한.
 *  S10-2 끊긴 주기 회차(계약 C2) — last-schedule runningId · recent · 끝 기록 · scheduleDue 한 번 더 · 자동 업그레이드가 도는 회차를 기다림.
 *  S10-3 진단 — 서비스의 뜻밖의 오류 · 정리 실패를 세고 남김 · 라우트 500 한 줄.
 *  S10-4 감독기 — 남의 서비스를 묻는 사이의 reconcile 이 자식을 또 띄우지 않음.
 *  S10-5 이벤트 루프 멈춤 감시 — 프로세스 단위.
 *  S10-7 W-PT-02 빌드 번호 10진만 · 제품 종류 1 · 2 · 3 밖은 '모름'.
 *  S10-9 vCenter 별 겹침 수 · S10-10 범위 알림 조각(계약 C3) · S10-11 죽은 코드 · S10-12 살아남은 변이 · 남긴 것 4 시작 표지 · 계약 C4 retryStopped.
 * 기준 시각은 실제 시각을 정시 경계로 떨어뜨려 고정한다(docs/rules/common.md).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';
import { openRawDb } from './_rawDb.js';

process.env.AUTH_ENABLED = 'true';
const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(SERVER, 'src');
const { config } = await import('../src/config.js');
const SVC = await import('../src/ossec/service/main.js');
const RPC = await import('../src/ossec/rpc.js');
const CLI = await import('../src/ossec/client.js');
const RUN = await import('../src/ossec/runner.js');
const CFG = await import('../src/ossec/config.js');
const JDG = await import('../src/ossec/judge.js');
const PAR = await import('../src/ossec/parse.js');
const CAT = await import('../src/ossec/catalog.js');
const SCR = await import('../src/ossec/script.js');
const LIFE = await import('../src/ossec/lifecycle.js');
const SUP = await import('../src/ossec/supervisor.js');
const HND = await import('../src/ossec/service/handlers.js');
const UPG = await import('../src/upgrade/manager.js');
const { openOssecDb } = await import('../src/ossec/service/db.js');
const OSSEC_MODE = await import('../src/ossec/mode.js');
const { resolveVmCreds } = await import('../src/gpu/settings.js');
const PIN_CHILD = () => ({ mode: 'child', reason: 'demo' });
OSSEC_MODE._setOssecModeForTest(PIN_CHILD);

const HOUR = 3_600_000;
const DAY = 86_400_000;
const T0 = Math.floor(Date.now() / HOUR) * HOUR - 5 * DAY + 30 * 60_000;   // 정시 경계에서 30분 떨어뜨린 고정 시각
const NONCE = 'a1b2c3d4e5f60718';
const quiet = { log() {}, warn() {}, error() {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg10s-'));
const tmps = [];
const mkTmp = () => { const d = tmp(); tmps.push(d); return d; };

/* ── 공용: 포탈 라우트 + 보안 서비스(데모 자식 길) ─────────────────────────────── */
const svcLog = [];
const svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn: (m) => svcLog.push(String(m)), error: (m) => svcLog.push(String(m)) } });
const IU = (n) => `4200${String(n).padStart(4, '0')}-0000-0000-0000-${String(n).padStart(12, '0')}`;
const VMS = Array.from({ length: 12 }, (_, i) => ({ id: `${i < 6 ? 'vcA' : 'vcB'}:vm-${i}`, vcenterId: i < 6 ? 'vcA' : 'vcB', name: `${i < 6 ? 'kr' : 'us'}-app-${i}`, guestOS: i % 4 === 0 ? 'Microsoft Windows Server 2019' : 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, instanceUuid: IU(i + 1) }));
const { store } = await import('../src/store.js');
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'US-EAST' }], vms: VMS, hosts: [] };
const DEMO_DEPS = { isMockMode: () => true, loadVcenterConfig: () => ({ vcenters: [{ id: 'vcA', host: 'a' }, { id: 'vcB', host: 'b' }] }), getSnapshot: () => store.get() };
RUN._setRunnerDepsForTest(DEMO_DEPS);
const express = (await import('express')).default;
const { api: router } = await import('../src/routes/api.js');
const USERS = {
  own: { username: 'own', role: 'admin', scope: null },
  sown: { username: 'sown', role: 'admin', scope: { vcenters: ['vcA'] } },
  op: { username: 'op', role: 'operator', scope: null },
  sop: { username: 'sop', role: 'operator', scope: { vcenters: ['vcA'] } },
  v: { username: 'v', role: 'viewer', scope: null },
  sv: { username: 'sv', role: 'viewer', scope: { vcenters: ['vcA'] } },
};
const app = express(); app.use(express.json());
app.use((req, _r, next) => { req.user = USERS[req.headers['x-u']] || null; next(); });
app.use('/api', router);
const hs = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
test.after(async () => {
  hs.close(); RUN._setRunnerDepsForTest(null); RUN._resetRunnerForTest(); SUP._setSupervisorDepsForTest(null); OSSEC_MODE._setOssecModeForTest(null);
  await svc.close().catch(() => {});
  for (const d of tmps) try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
});
const call = async (u, method, p, body) => {
  const r = await fetch(`http://127.0.0.1:${hs.address().port}/api${p}`, { method, headers: { 'x-u': u, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch { j = null; }
  return { s: r.status, j, txt };
};
const waitIdle = async () => { for (let i = 0; i < 800 && (RUN.runnerStatus().running || RUN.runnerStatus().starting); i++) await sleep(25); };
const quietly = async (fn) => { const w = console.warn; const l = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = w; console.log = l; } };
const auditLines = () => { try { return fs.readFileSync(path.join(config.configDir, 'audit.ndjson'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

test('준비 — 데모 회차 하나(12대)', async () => {
  const r = await call('own', 'POST', '/tools/os-security/run', {});
  assert.equal(r.s, 202, r.txt);
  await waitIdle();
  assert.equal((await call('own', 'GET', '/tools/os-security')).j.overview.totals.targets, 12);
});

/* ═════════ X-1 도구 권한 ═════════ */
test('X-1 등록하는 모든 경로의 첫 게이트가 requirePerm(tools) — 실제 등록 · 소스 · 실제 호출(viewer 403 requiredPerm)', async () => {
  const { registerOsSecurity } = await import('../src/routes/api/osSecurity.js');
  const routes = [];
  const fake = new Proxy({}, { get: (_t, m) => (p, ...hs) => { routes.push({ m: String(m), p, hs }); } });
  registerOsSecurity(fake);
  assert.ok(routes.length >= 10, `등록 수 ${routes.length}`);
  for (const r of routes) {
    assert.match(r.p, /^\/tools\/os-security(\/|$)/, r.p);
    assert.deepEqual(r.hs[0]?.gate, { kind: 'perm', arg: ['tools'] }, `${r.m} ${r.p} — 첫 게이트가 도구 권한`);
  }
  const src = stripComments(fs.readFileSync(path.join(SRC, 'routes', 'api', 'osSecurity.js'), 'utf8'));
  const regs = [...src.matchAll(/\bapi\.(get|put|post|delete|patch)\(\s*'([^']+)'\s*,\s*([A-Za-z_$][\w$]*)/g)];
  assert.equal(regs.length, routes.length, '소스의 등록 수 = 실제 등록 수');
  for (const m of regs) assert.equal(m[3], 'toolsPerm', `${m[1]} ${m[2]}`);
  // 실제 호출 — 도구 권한이 없는 viewer(범위 · 전체)는 모든 경로가 403 requiredPerm ['tools'](쓰기 경로도 겹으로)
  for (const u of ['v', 'sv']) {
    for (const r of routes) {
      const res = await call(u, r.m.toUpperCase(), r.p, r.m === 'get' ? undefined : {});
      assert.equal(res.s, 403, `${u} ${r.m} ${r.p}`);
      assert.deepEqual(res.j, { error: 'forbidden', requiredPerm: ['tools'] }, `${u} ${r.m} ${r.p}`);
    }
  }
});

test('X-1 도구 권한이 있는 계정의 동작은 그대로 — 운영자 · 범위 운영자 · 범위 관리자(M18 /checks 범위 전달)', async () => {
  for (const u of ['op', 'sop']) {
    for (const p of ['/tools/os-security', '/tools/os-security/checks', '/tools/os-security/runs', '/tools/os-security/service']) assert.equal((await call(u, 'GET', p)).s, 200, `${u} ${p}`);
    assert.equal((await call(u, 'GET', '/tools/os-security/targets')).s, 403, `${u} — 대상 이름은 관리자 판본만`);
  }
  // 변이 M18: /checks 가 범위 없이 물으면 범위 계정에 전 법인 항목별 수가 나간다 — 범위 계정의 대상 수는 자기 vCenter 만
  const own = await call('own', 'GET', '/tools/os-security/checks');
  const sown = await call('sown', 'GET', '/tools/os-security/checks');
  const sop = await call('sop', 'GET', '/tools/os-security/checks');
  assert.equal(own.j.targets, 12); assert.equal(sown.j.targets, 6, '범위 관리자 — vcA 만'); assert.equal(sop.j.targets, 6, '범위 운영자 — vcA 만');
  const sum = (j) => j.checks.reduce((n, c) => n + c.pass + c.fail + c.na + c.unread + c.exception, 0);
  assert.ok(sum(sown.j) < sum(own.j), '항목별 수도 범위 안 대상만');
  assert.equal((await call('sop', 'GET', '/tools/os-security')).j.overview.totals.targets, 6);
});

/* ═════════ R-D1 끊긴 출력 ═════════ */
const sec = Math.floor(T0 / 1000);
const H = (osn, extra = '') => `OSSEC1 H nonce=${NONCE} pid=1 os=${osn} ${osn === 'linux' ? 'uid=0' : 'admin=1'} v=1${extra}`;
const lin = (ac03) => [H('linux'), 'OSSEC1 V L-AC-01 count 2', 'OSSEC1 V L-AC-01 names a b', ...ac03.map((x) => `OSSEC1 ${x}`), 'OSSEC1 V L-AC-04 names root toor',
  'OSSEC1 V L-SSH-01 permitrootlogin yes', 'OSSEC1 V L-SSH-02 permitemptypasswords no', 'OSSEC1 V L-FS-02 stat root shadow 644', 'OSSEC1 V L-SV-01 tool ss', 'OSSEC1 V L-SV-01 listen 5',
  'OSSEC1 V L-SV-01 bad 23 ', `OSSEC1 V L-PT-01 last ${sec - 400 * 86400}`, `OSSEC1 V L-PT-01 now ${sec}`, 'OSSEC1 V L-PT-01 source rpm', 'OSSEC1 V L-PT-02 id rocky', 'OSSEC1 V L-PT-02 version 9.4', 'OSSEC1 END'];
const win = (rd, { sv = ['V W-SV-01 smb1 1', 'V W-SV-01 source cmdlet'], av = ['V W-AV-01 mode Normal', 'V W-AV-01 rtp 0'], ac03 = '10' } = {}) => [H('windows'), 'OSSEC1 V W-AC-01 disabled 0',
  `OSSEC1 V W-AC-03 lockout ${ac03}`, 'OSSEC1 V W-AC-05 complexity 0', 'OSSEC1 V W-AC-04 value 0', ...rd.map((x) => `OSSEC1 ${x}`), ...sv.map((x) => `OSSEC1 ${x}`),
  `OSSEC1 V W-PT-01 last ${sec - 400 * 86400}`, 'OSSEC1 V W-PT-01 kb KB1', `OSSEC1 V W-PT-01 now ${sec}`, 'OSSEC1 V W-PT-02 build 17763', 'OSSEC1 V W-PT-02 producttype 3', ...av.map((x) => `OSSEC1 ${x}`), 'OSSEC1 END'];
const D1_CASES = {
  'linux PAM deny=0': ['linux', lin(['V L-AC-03 module pam_faillock', 'V L-AC-03 pam_deny 0'])],
  'linux PAM deny=10': ['linux', lin(['V L-AC-03 module pam_faillock', 'V L-AC-03 pam_deny 10'])],
  'linux 잠금 없는 스택': ['linux', lin(['V L-AC-03 module pam_faillock', 'V L-AC-03 nolock sshd', 'V L-AC-03 pam_deny 5'])],
  'linux 사슬 못 읽음': ['linux', lin(['V L-AC-03 module pam_faillock', 'V L-AC-03 chain_unread sshd', 'V L-AC-03 pam_deny 5'])],
  'linux faillock.conf deny=0': ['linux', lin(['V L-AC-03 module pam_faillock', 'V L-AC-03 pam_deny ', 'V L-AC-03 conf_deny 0'])],
  'linux faillock.conf 기본 3': ['linux', lin(['V L-AC-03 module pam_faillock', 'V L-AC-03 pam_deny ', 'V L-AC-03 conf_deny '])],
  'linux faillock.conf 못 읽음': ['linux', lin(['V L-AC-03 module pam_faillock', 'V L-AC-03 pam_deny ', 'E L-AC-03 fail'])],
  'linux pam_tally 기본': ['linux', lin(['V L-AC-03 module pam_tally2', 'V L-AC-03 pam_deny ', 'E L-AC-03 fail'])],
  'linux 잠금 모듈 없음': ['linux', lin(['V L-AC-03 module none', 'V L-AC-03 pam_deny ', 'V L-AC-03 conf_deny '])],
  'windows RDP 켬(정책) · 로컬 끔': ['windows', win(['V W-RD-01 deny 1', 'V W-RD-01 deny_policy 0', 'V W-RD-01 nla 0', 'V W-RD-01 nla_policy absent'])],
  'windows NLA 끔(정책) · 로컬 켬': ['windows', win(['V W-RD-01 deny 0', 'V W-RD-01 deny_policy absent', 'V W-RD-01 nla 1', 'V W-RD-01 nla_policy 0'])],
  'windows RDP 꺼짐': ['windows', win(['V W-RD-01 deny 1', 'V W-RD-01 deny_policy absent', 'V W-RD-01 nla 0', 'V W-RD-01 nla_policy absent'])],
  'windows SMB1 레지스트리 없음 · Defender 수동': ['windows', win(['V W-RD-01 deny 0', 'V W-RD-01 deny_policy absent', 'V W-RD-01 nla 1', 'V W-RD-01 nla_policy absent'],
    { sv: ['V W-SV-01 smb1 absent', 'V W-SV-01 source registry'], av: ['V W-AV-01 mode Passive Mode', 'V W-AV-01 rtp 0'] })],
  'windows Defender 이후 오류': ['windows', win(['V W-RD-01 deny 0', 'V W-RD-01 deny_policy absent', 'V W-RD-01 nla 1', 'V W-RD-01 nla_policy absent'], { av: ['V W-AV-01 mode Normal', 'E W-AV-01 fail'], ac03: '3' })],
};
const judgeText = (osn, text) => { const p = PAR.parseOutput(text, { os: osn, nonce: NONCE }); return p.ok ? new Map(JDG.judgeTarget(p, { os: osn, now: T0 }).map((x) => [x.id, x])) : null; };

test('R-D1 온전한 출력의 판정(기준) — 끊긴 출력이 견줄 값', () => {
  const r = (name, id) => judgeText(D1_CASES[name][0], `${D1_CASES[name][1].join('\n')}\n`).get(id);
  assert.deepEqual([r('linux PAM deny=0', 'L-AC-03').result, r('linux PAM deny=10', 'L-AC-03').result, r('linux 잠금 없는 스택', 'L-AC-03').result, r('linux 사슬 못 읽음', 'L-AC-03').result],
    ['fail', 'fail', 'fail', 'unread']);
  assert.deepEqual([r('linux faillock.conf deny=0', 'L-AC-03').result, r('linux faillock.conf 기본 3', 'L-AC-03').result, r('linux faillock.conf 못 읽음', 'L-AC-03').result, r('linux 잠금 모듈 없음', 'L-AC-03').result],
    ['fail', 'pass', 'unread', 'fail']);
  assert.deepEqual([r('windows RDP 켬(정책) · 로컬 끔', 'W-RD-01').result, r('windows NLA 끔(정책) · 로컬 켬', 'W-RD-01').result, r('windows RDP 꺼짐', 'W-RD-01').result], ['fail', 'fail', 'na']);
  assert.equal(r('windows SMB1 레지스트리 없음 · Defender 수동', 'W-SV-01').result, 'fail');
  assert.equal(r('windows SMB1 레지스트리 없음 · Defender 수동', 'W-AV-01').result, 'na');
});

test('R-D1 줄 경계 · 글자 경계 전수 — 끊긴 출력의 통과 · 실패 · 해당 없음은 온전한 출력과 같다(거짓 통과 · 거짓 해당 없음 0)', () => {
  let cuts = 0; const bad = [];
  for (const [name, [osn, lines]] of Object.entries(D1_CASES)) {
    const full = `${lines.join('\n')}\n`;
    const want = judgeText(osn, full);
    for (let k = 1; k < full.length; k++) {
      const got = judgeText(osn, full.slice(0, k));
      if (!got) continue;
      cuts += 1;
      for (const [id, f] of want) {
        const p = got.get(id);
        if (['pass', 'fail', 'na'].includes(p.result) && p.result !== f.result) bad.push(`[${name}] ${k}자에서 끊김 → ${id}: 온전 ${f.result} · 끊김 ${p.result}(${p.observed ?? p.reason})`);
      }
    }
  }
  assert.ok(cuts > 5000, `끊은 자리 수 ${cuts}`);
  assert.deepEqual(bad.slice(0, 10), [], `거짓 판정 ${bad.length}건`);
});

test('R-D1 END 없는 출력 — 칸 없음 = 기본값 항목(L-AC-03 · W-RD-01)은 판정하지 않음 · 다른 항목은 판정 · 잘린 마지막 줄은 버림', () => {
  const noEnd = (lines) => `${lines.filter((l) => l !== 'OSSEC1 END').join('\n')}\n`;
  const l = judgeText('linux', noEnd(D1_CASES['linux faillock.conf 기본 3'][1]));
  assert.equal(l.get('L-AC-03').result, 'unread'); assert.match(l.get('L-AC-03').reason, /끝까지 오지 않아/);
  assert.equal(l.get('L-SSH-01').result, 'fail', '다른 항목은 읽은 값 그대로');
  const w = judgeText('windows', noEnd(D1_CASES['windows RDP 꺼짐'][1]));
  assert.equal(w.get('W-RD-01').result, 'unread', 'END 없으면 해당 없음(RDP 꺼짐)으로 치지 않는다');
  assert.equal(w.get('W-AC-03').result, 'fail');
  // 잘린 마지막 줄 — 'lockout 10' 이 'lockout 1' 로 잘리면 통과였다
  const full = D1_CASES['windows RDP 꺼짐'][1].join('\n');
  const at = full.indexOf('lockout 10') + 'lockout 1'.length;
  const p = PAR.parseOutput(full.slice(0, at), { os: 'windows', nonce: NONCE });
  assert.equal(p.items['W-AC-03'], undefined, '줄바꿈 없는 마지막 항목 줄은 버린다');
  assert.equal(p.ignored, 1);
  assert.equal(JDG.judgeTarget(p, { os: 'windows', now: T0 }).find((x) => x.id === 'W-AC-03').result, 'unread');
  // 머리 · END 는 줄바꿈 없이 끝나도 받는다(겹침 줄 · 끝 줄)
  assert.equal(PAR.parseOutput(`OSSEC1 H nonce=${NONCE} busy=1`, { os: 'linux', nonce: NONCE }).reason, 'busy');
  assert.equal(PAR.parseOutput(`${H('linux')}\nOSSEC1 V L-AC-01 count 0\nOSSEC1 END`, { os: 'linux', nonce: NONCE }).end, true);
});

// 판정에 쓰는 칸의 명세 — 모듈 값을 그대로 믿지 않고 시험이 따로 적는다(모듈에서 칸을 빼도 시험이 그 칸을 요구하게 — 변이 D1f 가 모듈 값으로 짠 시험을 통과했다)
const NEED_SPEC = {
  'L-AC-01': ['count'], 'L-AC-03': ['module', 'pam_deny'], 'L-AC-04': ['names'], 'L-SSH-01': ['permitrootlogin'], 'L-SSH-02': ['permitemptypasswords'], 'L-FS-02': ['stat'],
  'L-SV-01': ['tool', 'listen', 'bad'], 'L-PT-01': ['last', 'now'], 'L-PT-02': ['id', 'version'], 'W-AC-01': ['disabled'], 'W-AC-03': ['lockout'], 'W-AC-04': ['value'],
  'W-AC-05': ['complexity'], 'W-RD-01': ['deny', 'deny_policy', 'nla', 'nla_policy'], 'W-SV-01': ['smb1', 'source'], 'W-PT-01': ['last', 'now'], 'W-PT-02': ['build', 'producttype'], 'W-AV-01': ['mode', 'rtp'],
};
test('R-D1 판정에 쓰는 칸(NEED_FIELDS) — 카탈로그 18항목 전부 · 스크립트가 그 항목으로 내는 칸 · 하나라도 없으면 못 읽음(END 가 있어도)', () => {
  assert.deepEqual(Object.keys(JDG.NEED_FIELDS).sort(), CAT.CHECKS.map((c) => c.id).sort());
  assert.deepEqual(Object.fromEntries(Object.entries(JDG.NEED_FIELDS).map(([k, v]) => [k, [...v]])), NEED_SPEC, '명세와 같다');
  const linux = SCR.buildLinuxScript({ nonce: NONCE });
  const ps1 = SCR.buildWindowsScript({ nonce: NONCE }).ps1;
  for (const [id, fields] of Object.entries(JDG.NEED_FIELDS)) {
    for (const f of [...fields, ...(id === 'L-AC-03' ? ['conf_deny'] : [])]) {
      if (id.startsWith('L-')) assert.match(linux, new RegExp(`\\bV ${id} ${f}\\b`), `${id} ${f} — 리눅스 스크립트가 내는 칸`);
      else assert.match(ps1, new RegExp(`'${id}' '${f}'`), `${id} ${f} — 파워셸 스크립트가 내는 칸`);
    }
  }
  assert.deepEqual([...JDG.ABSENT_DEFAULT_CHECKS].sort(), ['L-AC-03', 'W-RD-01']);
  // 칸 하나씩 빼 본다 — 온전한(END 있는) 출력이어도 그 항목은 못 읽음
  for (const [name, [osn, lines]] of Object.entries(D1_CASES)) {
    const want = judgeText(osn, `${lines.join('\n')}\n`);
    lines.forEach((ln, i) => {
      const m = /^OSSEC1 V (\S+) (\S+)/.exec(ln);
      if (!m) return;
      const f = Object.fromEntries(lines.map((x) => /^OSSEC1 V (\S+) (\S+) ?(.*)$/.exec(x)).filter((x) => x && x[1] === m[1]).map((x) => [x[2], x[3]]));
      const need = [...NEED_SPEC[m[1]], ...(m[1] === 'L-AC-03' && f.module !== 'none' && Object.hasOwn(f, 'pam_deny') && !String(f.pam_deny).trim() ? ['conf_deny'] : [])];
      const got = judgeText(osn, `${lines.filter((_, j) => j !== i).join('\n')}\n`).get(m[1]);
      if (need.includes(m[2]) && want.get(m[1]).result !== 'unread') assert.equal(got.result, 'unread', `[${name}] ${m[1]} ${m[2]} 칸이 없으면 못 읽음`);
    });
  }
  assert.match(judgeText('linux', `${D1_CASES['linux faillock.conf 기본 3'][1].filter((x) => !x.includes('conf_deny')).join('\n')}\n`).get('L-AC-03').reason, /conf_deny/);
  // 수명 항목 — 칸이 모자라 못 읽은 항목은 읽은 칸(fields)을 저장하지 않고, 저장분에 칸이 모자라면 다시 판정하지 않는다(사유가 '표에 없는 판' 으로 바뀌지 않게)
  const cutPt = judgeText('linux', `${D1_CASES['linux PAM deny=0'][1].filter((x) => !x.includes('L-PT-02 version')).join('\n')}\n`).get('L-PT-02');
  assert.equal(cutPt.result, 'unread'); assert.equal(cutPt.fields, undefined);
  const stored = { id: 'L-PT-02', result: 'unread', observed: null, reason: '출력에 판정할 칸이 없음(version) — 끝까지 읽지 못함', fields: { id: 'rocky' } };
  const rj = JDG.rejudgeLifecycle([stored], { now: T0, lifecycle: null });
  assert.equal(rj.changed, false); assert.equal(rj.items[0].reason, stored.reason);
});

/* ═════════ S10-7 W-PT-02 ═════════ */
test('S10-7 W-PT-02 — 빌드 번호 10진 3~6자리만 · 제품 종류 1 · 2 · 3 밖은 모름(표에 없는 판이 아니다)', () => {
  const R = (f) => JDG.JUDGES['W-PT-02'](f, { now: T0, lifecycle: null });
  for (const b of ['0x4563', '1.7763e4', '17763.0', '0b100010101100011', '1e4', '-17763', '17763x']) {
    const r = R({ build: b, producttype: '3' });
    assert.equal(r.result, 'unread', b); assert.match(r.reason, /빌드 번호 형식을 모름/, b);
    assert.equal(LIFE.windowsEol(b, '3'), null, `lifecycle.windowsEol 도 ${b} 를 받지 않는다`);
  }
  assert.equal(R({ build: ' 17763 ', producttype: '3' }).result, 'pass');
  assert.equal(R({ build: '17763', producttype: '2' }).result, 'pass', '도메인 컨트롤러(2)');
  for (const pt of ['0', '4', '-3', '9']) { const r = R({ build: '17763', producttype: pt }); assert.equal(r.result, 'unread', pt); assert.match(r.reason, /제품 종류 값을 모름/, pt); }
  assert.match(R({ build: '17763', producttype: '1' }).reason, /클라이언트/);
  assert.match(R({ build: '', producttype: '3' }).reason, /빌드 번호를 읽지 못함/);
  assert.equal(LIFE.windowsEol('17763', '0x3'), null); assert.equal(LIFE.windowsEol('17763', '3')?.name, 'Windows Server 2019');
});

/* ═════════ S10-1 연결 상한 ═════════ */
test('S10-1 연결 상한(계약 C1) — 실행기 최대 동시 수 + 여유 · 실행기 상수 = 계약 상수 · 시한 상한', () => {
  assert.equal(CFG.RUN_VC_PARALLEL, 4);
  assert.equal(RUN.VC_PARALLEL, CFG.RUN_VC_PARALLEL, '실행기의 동시 vCenter 수는 계약 상수(config.js RUN_VC_PARALLEL)');
  assert.equal(SVC.MAX_CONN, CFG.RUN_VC_PARALLEL * CFG.CONFIG_RANGES.concurrency.max + SVC.CONN_SPARE);
  assert.ok(SVC.MAX_CONN >= CFG.RUN_VC_PARALLEL * CFG.CONFIG_RANGES.concurrency.max + 16, '화면 · 감시 · 범위 알림 몫(16 이상)');
  assert.ok(SVC.MAX_CONN + SVC.CONN_WAIT_MAX <= 512, '파일 손잡이 예산(단위 기본 1024) 안 — 상한 없음(변이 M01)이 아니다');
  assert.ok(SVC.CONN_WAIT_MS > 0 && SVC.CONN_WAIT_MS < 5_000, '포탈 호출 시한 중 가장 짧은 것(health 5초)보다 짧게');
  assert.ok(SVC.REQUEST_READ_MS > 0 && SVC.REQUEST_READ_MS <= 15_000, '보내지 않는 연결이 자리를 오래 붙들지 않게(변이 M03)');
});

test('S10-1 상한을 넘는 연결은 기다리게 한다 — 모두 성공 · 동시에 여는 수는 상한 이하 · 줄까지 넘치면 끊되 세고 남긴다', { skip: process.platform === 'win32' }, async () => {
  const d = mkTmp(); const dir = path.join(d, 'sec');
  const logs = [];
  const s = await SVC.startService({ configDir: d, dir, dbFile: path.join(d, 'o.db'), log: { log() {}, warn: (m) => logs.push(m), error: (m) => logs.push(m) }, maxConn: 2, waitMax: 60 });
  try {
    const token = RPC.readToken(dir);
    const one = () => RPC.callService({ socketPath: s.socketPath, token, call: 'health', timeoutMs: 10_000 });
    const rs = await Promise.allSettled(Array.from({ length: 40 }, one));
    assert.deepEqual(rs.filter((r) => r.status === 'rejected').map((r) => r.reason?.code), [], '상한(2)을 넘어도 끊지 않는다');
    const h = await one();
    assert.ok(h.conn.peakOpen <= 2, `동시에 처리한 연결 ${h.conn.peakOpen} ≤ 2`); assert.ok(h.conn.waited > 0, '기다린 연결이 있다');
    assert.equal(h.conn.refused, 0); assert.equal(h.conn.max, 2);
  } finally { await s.close(); }
  // 줄까지 넘침 — 자리 1 · 줄 1: 요청을 보내지 않는 연결로 자리 · 줄을 채우고 셋째는 끊는다(세고 남긴다)
  const d2 = mkTmp(); const dir2 = path.join(d2, 'sec');
  const logs2 = [];
  const s2 = await SVC.startService({ configDir: d2, dir: dir2, dbFile: path.join(d2, 'o.db'), log: { log() {}, warn: (m) => logs2.push(m), error: (m) => logs2.push(m) }, maxConn: 1, waitMax: 1, waitMs: 3_000, readMs: 3_000 });
  const raw = [];
  try {
    const open = () => new Promise((res) => { const c = net.createConnection(s2.socketPath); c.on('error', () => {}); c.once('connect', () => res(c)); raw.push(c); });
    await open(); await sleep(50); await open(); await sleep(50);
    const third = await open();
    const closed = await new Promise((res) => { third.once('close', () => res(true)); setTimeout(() => res(false), 2_000); });
    assert.equal(closed, true, '셋째 연결은 끊긴다');
    assert.ok(logs2.some((m) => /상한\(1 \+ 기다림 1\)을 넘어 끊었습니다/.test(m)), `끊을 때 남긴다: ${logs2.join(' | ')}`);
    for (const c of raw) c.destroy();
    await sleep(100);
    const h = await RPC.callService({ socketPath: s2.socketPath, token: RPC.readToken(dir2), call: 'health', timeoutMs: 5_000 });
    assert.equal(h.conn.refused, 1); assert.ok(Number.isSafeInteger(h.conn.lastRefusedAt));
  } finally { for (const c of raw) c.destroy(); await s2.close(); }
});

test('S10-1 요청을 보내지 않는 연결은 읽기 시한에 닫는다(변이 M03 — 자리를 붙드는 연결) · 기다림 시한도', { skip: process.platform === 'win32' }, async () => {
  const d = mkTmp(); const dir = path.join(d, 'sec');
  const logs = [];
  const s = await SVC.startService({ configDir: d, dir, dbFile: path.join(d, 'o.db'), log: { log() {}, warn: (m) => logs.push(m), error: (m) => logs.push(m) }, maxConn: 1, waitMax: 5, waitMs: 300, readMs: 400 });
  const socks = [];
  try {
    const t0 = Date.now();
    const c1 = net.createConnection(s.socketPath); c1.on('error', () => {}); socks.push(c1);
    const c2 = net.createConnection(s.socketPath); c2.on('error', () => {}); socks.push(c2);
    const closedAt = (c) => new Promise((res) => { c.once('close', () => res(Date.now() - t0)); setTimeout(() => res(null), 3_000); });
    const [a, b] = await Promise.all([closedAt(c1), closedAt(c2)]);
    assert.ok(a != null && a < 2_000, `보내지 않는 연결은 읽기 시한(400ms)에 닫힌다: ${a}`);
    assert.ok(b != null && b < 2_000, `자리를 기다린 연결은 기다림 시한(300ms)에 닫힌다: ${b}`);
    assert.ok(logs.some((m) => /자리를 기다리다 끊겼습니다/.test(m)), logs.join(' | '));
    const h = await RPC.callService({ socketPath: s.socketPath, token: RPC.readToken(dir), call: 'health', timeoutMs: 5_000 });
    assert.ok(h.conn.readFails >= 1); assert.ok(h.conn.waitTimeouts >= 1);
  } finally { for (const c of socks) c.destroy(); await s.close(); }   // 실패해도 연결을 닫는다 — 열린 연결이 남으면 close 가 끝나지 않아 시험이 멈췄다(변이 M03b 실행에서 확인)
});

/* ═════════ S10-2 끊긴 주기 회차 ═════════ */
const slotCfg = () => {
  const local = new Date(T0 + 540 * 60_000);
  return CFG.normalizeConfig({ enabled: true, schedule: { weekday: local.getUTCDay(), hour: local.getUTCHours() }, scheduleSetAt: T0 - 8 * DAY });
};
const SLOT = Math.floor(T0 / HOUR) * HOUR;   // T0 의 정시(포탈 시각 9시간 차는 정시 단위라 슬롯과 같다)

test('S10-2 scheduleDue · nextScheduledAt(recentScheduled) — 0개면 돎 · 끊긴 1개면 한 번 더 · 끝난 1개 · 2개면 안 돎 · 없으면 예전 판정', () => {
  const cfg = slotCfg();
  const due = (recent, last = recent?.[0]?.started ?? null) => CFG.scheduleDue(cfg, { now: T0, lastScheduledAt: last, tzOffsetMin: 540, recentScheduled: recent });
  assert.equal(due([]), true, '슬롯 뒤 주기 회차 0개');
  assert.equal(due([{ id: 'a', started: SLOT - 7 * DAY + 60_000, finished: SLOT - 7 * DAY + HOUR, cut: false }]), true, '지난 슬롯의 회차는 세지 않는다');
  assert.equal(due([{ id: 'a', started: SLOT + 60_000, finished: null, cut: false }]), true, '끝 기록 없는 회차 하나 — 한 번 더');
  assert.equal(due([{ id: 'a', started: SLOT + 60_000, finished: SLOT + 120_000, cut: true }]), true, '끊김으로 끝난 회차 하나 — 한 번 더');
  assert.equal(due([{ id: 'a', started: SLOT + 60_000, finished: SLOT + 120_000, cut: false }]), false, '끝까지 돈 회차');
  assert.equal(due([{ id: 'b', started: SLOT + 600_000, finished: null, cut: true }, { id: 'a', started: SLOT + 60_000, finished: SLOT + 120_000, cut: true }]), false, '한 슬롯에 최대 두 번');
  assert.equal(CFG.SLOT_RUNS_MAX, 2);
  // 하위 호환 — recentScheduled 가 없으면 예전 판정(lastScheduledAt)
  assert.equal(CFG.scheduleDue(cfg, { now: T0, lastScheduledAt: SLOT + 60_000, tzOffsetMin: 540 }), false);
  assert.equal(CFG.scheduleDue(cfg, { now: T0, lastScheduledAt: null, tzOffsetMin: 540 }), true);
  // 따라잡기 창 밖이면 끊긴 회차여도 돌지 않는다
  assert.equal(CFG.scheduleDue(cfg, { now: SLOT + CFG.CATCHUP_MS + 1, lastScheduledAt: SLOT + 60_000, tzOffsetMin: 540, recentScheduled: [{ id: 'a', started: SLOT + 60_000, finished: null, cut: true }] }), false);
  assert.equal(CFG.nextScheduledAt(cfg, { now: T0, lastScheduledAt: SLOT + 60_000, tzOffsetMin: 540, recentScheduled: [{ id: 'a', started: SLOT + 60_000, finished: SLOT + 70_000, cut: true }] }), SLOT, '한 번 더 돌 슬롯이 다음 예정');
  assert.equal(CFG.nextScheduledAt(cfg, { now: T0, lastScheduledAt: SLOT + 60_000, tzOffsetMin: 540, recentScheduled: [{ id: 'a', started: SLOT + 60_000, finished: SLOT + 70_000, cut: false }] }), SLOT + 7 * DAY);
});

async function mkHandlers({ startedAt = T0, diag = null } = {}) {
  const d = mkTmp();
  const db = await openOssecDb(path.join(d, 'ossec.db'));
  const clock = { t: startedAt };
  const h = HND.createHandlers({ db, now: () => clock.t, startedAt, diag });
  return { d, db, clock, h, close: () => { try { db.close(); } catch { /* */ } } };
}
const tgt = (n, vc = 'vcA', o = 'linux') => ({ id: `vm|${vc}|u-${n}`, vcenterId: vc, name: `vm-${n}`, os: o, kind: 'vm' });
const okOut = (o = 'linux') => ({ stdout: `${H(o)}\nOSSEC1 V L-AC-01 count 0\nOSSEC1 V L-AC-04 names root\nOSSEC1 END\n`, stderr: '' });

test('S10-2 last-schedule — runningId 가 오면 끝 기록 없는 다른 회차를 끊김으로 닫는다(끝 시각 = 마지막 결과 · 한 수 = 받은 결과) · 칸이 없으면 닫지 않음 · 갓 시작한 회차 · 도는 회차는 두고 · 형식 400', async () => {
  const x = await mkHandlers();
  try {
    x.h.run({ phase: 'begin', id: 's1', trigger: 'schedule', actor: '주기 점검', planned: 5 });
    x.clock.t = T0 + 60_000; x.h.ingest({ runId: 's1', target: tgt(1), nonce: NONCE, output: okOut() });
    x.clock.t = T0 + 120_000; x.h.ingest({ runId: 's1', target: tgt(2), failure: { code: 'tools' } });
    x.clock.t = T0 + 10 * 60_000;
    // 보기 호출(칸 없음 — 화면 · 옛 실행기)은 닫지 않는다
    const v = x.h.run({ phase: 'last-schedule', id: 'view' });
    assert.equal(v.closed, 0); assert.deepEqual(v.recent.map((r) => [r.id, r.finished, r.cut]), [['s1', null, false]]);
    assert.equal(v.started, T0);
    assert.throws(() => x.h.run({ phase: 'last-schedule', id: 'tick', runningId: 'bad id!' }), (e) => e.status === 400);
    // 도는 회차가 s1 이면 닫지 않는다
    assert.equal(x.h.run({ phase: 'last-schedule', id: 'tick', runningId: 's1' }).closed, 0);
    const r = x.h.run({ phase: 'last-schedule', id: 'tick', runningId: null });
    assert.equal(r.closed, 1);
    assert.deepEqual(r.recent, [{ id: 's1', started: T0, finished: T0 + 120_000, cut: true }]);
    const row = x.h.query({ view: 'runs', scope: null }).runs[0];
    assert.deepEqual([row.finished, row.done, row.note, row.cut], [T0 + 120_000, 2, HND.CUT_NOTE, true]);
    // 이미 닫힌 회차는 다시 바꾸지 않는다 · 실행기의 늦은 끝 기록도 덮지 않는다(변이 M39)
    assert.equal(x.h.run({ phase: 'last-schedule', id: 'tick', runningId: null }).closed, 0);
    x.h.run({ phase: 'end', id: 's1', done: 99, note: '늦은 끝 기록' });
    assert.equal(x.h.query({ view: 'runs', scope: null }).runs[0].done, 2);
    // 갓 시작한 회차(늦게 닿은 확인)는 닫지 않는다 — CUT_MIN_AGE_MS
    x.h.run({ phase: 'begin', id: 's2', trigger: 'manual', actor: 'a', planned: 1 });
    x.clock.t += HND.CUT_MIN_AGE_MS - 1;
    assert.equal(x.h.run({ phase: 'last-schedule', id: 'tick', runningId: null }).closed, 0, '1분이 안 된 회차');
    x.clock.t += 2;
    assert.equal(x.h.run({ phase: 'last-schedule', id: 'tick', runningId: null }).closed, 1);
    // 수동 회차는 recent(주기 회차만)에 없다
    assert.deepEqual(x.h.run({ phase: 'last-schedule', id: 'view' }).recent.map((q) => q.id), ['s1']);
  } finally { x.close(); }
});

test('S10-2 끝 기록 — 실행기가 멈춘 회차(halted)는 끊김 · 끝까지 돈 회차는 아님 · 새 회차 시작도 끊긴 회차를 같은 꼴로 닫는다', async () => {
  const x = await mkHandlers();
  try {
    x.h.run({ phase: 'begin', id: 'a1', trigger: 'schedule', actor: '', planned: 3 });
    x.h.run({ phase: 'end', id: 'a1', done: 1, note: '실패: 응답 없음', halted: true });
    x.h.run({ phase: 'begin', id: 'a2', trigger: 'schedule', actor: '', planned: 3 });
    x.h.run({ phase: 'end', id: 'a2', done: 3, note: '' });
    assert.deepEqual(x.h.run({ phase: 'last-schedule', id: 'view' }).recent.map((r) => [r.id, r.cut]), [['a2', false], ['a1', true]]);
    x.clock.t += 1;
    x.h.run({ phase: 'begin', id: 'a3', trigger: 'schedule', actor: '', planned: 3 });
    x.clock.t += 5_000;
    x.h.ingest({ runId: 'a3', target: tgt(3), failure: { code: 'tools' } });
    x.clock.t += 5_000;
    x.h.run({ phase: 'begin', id: 'a4', trigger: 'manual', actor: 'own', planned: 1 });
    const a3 = x.h.query({ view: 'runs', scope: null }).runs.find((r) => r.id === 'a3');
    assert.deepEqual([a3.finished, a3.done, a3.cut, a3.note], [T0 + 5_001, 1, true, HND.CUT_NOTE]);
  } finally { x.close(); }
});

test('S10-2 자동 업그레이드는 도는 OS 보안 회차를 기다린다(restartBlockers · 다른 긴 작업과 같은 상한) · 끝나면 목록에서 빠진다', async () => {
  RUN._resetRunnerForTest();
  let open; let gate = new Promise((r) => { open = r; });
  RUN._setRunnerDepsForTest({
    loadVcenterConfig: () => ({ vcenters: [{ id: 'vcA', host: 'a.example', enabled: true }] }),
    getSnapshot: () => ({ hosts: [], vcenters: [{ id: 'vcA', status: 'ok' }], vms: [VMS[1]] }),
    loadGpuGuestSettings: () => ({ vcenters: { vcA: { username: 'root', password: 'pw' } } }), resolveVmCreds,
    isMockMode: () => false, gpuGuestSettingsLoadError: () => null,
    VimSoapClient: class { async login() { await gate; } async logout() {} },
    async runGuestScript() { return { ok: true, ended: true, exitCode: 0, stdout: '', stderr: '' }; },
  });
  try {
    await quietly(async () => {
      const r = await RUN.startRun({ actor: 't', trigger: 'manual' });
      assert.equal(r.ok, true);
      const b = UPG.restartBlockers({ all: [], queued: [] });
      const os1 = b.filter((x) => x.kind === 'ossec');
      assert.equal(os1.length, 1, JSON.stringify(b));
      assert.equal(os1[0].key, `ossec:${r.runId}`); assert.equal(os1[0].resumable, false); assert.match(os1[0].label, /OS 보안 점검 회차\(지금 점검\) 0\/1대/);
      assert.ok(Number.isSafeInteger(os1[0].since));
      open(); await r.done; await waitIdle();
      assert.equal(UPG.restartBlockers({ all: [], queued: [] }).filter((x) => x.kind === 'ossec').length, 0);
    });
    const src = stripComments(fs.readFileSync(path.join(SRC, 'upgrade', 'manager.js'), 'utf8'));
    assert.match(src, /return \[[^\n]*\.\.\.runningOssecRuns\(\)[,\]]/, '자동 적용 · 중앙 push 보류가 같은 목록(restartBlockers)');
    assert.match(src, /NON_SCAN_KINDS = new Set\(\[[^\]]*'ossec'/, '스캔 재개 문구에 넣지 않는다');
  } finally { gate = Promise.resolve(); RUN._resetRunnerForTest(); RUN._setRunnerDepsForTest(DEMO_DEPS); }
});

/* ═════════ S10-3 진단 ═════════ */
test('S10-3 서비스 안의 뜻밖의 오류 — 서비스 로그에 한 줄(같은 것은 1분에 한 번) · health.errors · 라우트 500 도 포탈 로그에 한 줄', async () => {
  const dbFile = path.join(config.configDir, 'ossec.db');
  const victim = 'vm|vcA|' + IU(2);
  const raw = openRawDb(dbFile);
  const before = raw.prepare('SELECT os, state, score, score_state FROM latest WHERE target_id = ?').get(victim);
  assert.ok(before, '준비 회차의 대상');
  const bump = async () => { const c = await CLI.ossecCall('config', { op: 'get' }); await CLI.ossecCall('config', { op: 'set', actor: 't', req: { op: 'schedule', rev: c.rev, enabled: false, schedule: c.schedule, concurrency: c.concurrency, targetTimeoutSec: c.targetTimeoutSec } }); };
  const warns = []; const ow = console.warn; console.warn = (m) => warns.push(String(m));
  svcLog.length = 0;
  try {
    raw.prepare("UPDATE latest SET os = 'solaris', state = 'ok', score = 50, score_state = 'ok' WHERE target_id = ?").run(victim);
    await bump();   // 조회 캐시 세대
    const h0 = await CLI.ossecCall('health');
    const r1 = await call('own', 'GET', '/tools/os-security');
    assert.equal(r1.s, 500); assert.equal(r1.j.message, '보안 서비스 처리 중 오류', '화면에는 원문을 싣지 않는다');
    await bump();
    const r2 = await call('own', 'GET', '/tools/os-security');
    assert.equal(r2.s, 500);
    const lines = svcLog.filter((m) => /\[ossec\] 뜻밖의 오류\(호출 query\)/.test(m));
    assert.equal(lines.length, 1, `같은 오류는 1분에 한 줄: ${svcLog.join(' | ')}`);
    const h1 = await CLI.ossecCall('health');
    assert.equal(h1.errors.count - h0.errors.count, 2, '수는 다 센다'); assert.equal(h1.errors.lastWhere, '호출 query'); assert.ok(Number.isSafeInteger(h1.errors.lastAt));
    assert.equal(warns.filter((m) => /\[ossec\] 라우트 GET \/tools\/os-security — 보안 서비스 오류 500/.test(m)).length, 1, `포탈 로그 한 줄: ${warns.join(' | ')}`);
    // 정해 둔 오류(형식 400 · 404)는 뜻밖의 오류로 세지 않는다
    await assert.rejects(CLI.ossecCall('query', { view: 'nope', scope: null }), (e) => e.status === 400);
    assert.equal((await CLI.ossecCall('health')).errors.count, h1.errors.count);
    // 관리자 판본이 아니면 연결 · 오류 수를 싣지 않는다
    const opv = await call('op', 'GET', '/tools/os-security/service');
    assert.equal(opv.j.health.errors, undefined); assert.equal(opv.j.health.conn, undefined);
    const ownv = await call('own', 'GET', '/tools/os-security/service');
    assert.ok(ownv.j.health.errors && ownv.j.health.conn, '관리자 판본에는 싣는다');
  } finally {
    console.warn = ow;
    raw.prepare('UPDATE latest SET os = ?, state = ?, score = ?, score_state = ? WHERE target_id = ?').run(before.os, before.state, before.score, before.score_state, victim);
    raw.close();
    await bump();
  }
});

test('S10-3 정리 실패는 무음이 아니다 — diag 에 세고(where prune) 다음 차례에 다시', async () => {
  const notes = [];
  const diag = { note: (where, e) => notes.push([where, e?.code || e?.message]), view: () => ({ errors: { count: notes.length } }) };
  const x = await mkHandlers({ diag });
  try {
    const realPrepare = x.db.prepare.bind(x.db);
    x.db.prepare = (sql) => { if (/^DELETE FROM history/.test(sql)) throw Object.assign(new Error('disk I/O error'), { code: 'ERR_SQLITE_ERROR' }); return realPrepare(sql); };
    x.clock.t = T0 + HND.PRUNE_MIN_UPTIME_MS + 1;
    x.h.ingest({ runId: 'r1', target: tgt(1), failure: { code: 'tools' } });
    assert.deepEqual(notes, [['prune', 'ERR_SQLITE_ERROR']]);
    assert.equal(x.h.health().errors.count, 1, 'health 에 실린다');
    x.db.prepare = realPrepare;
    x.clock.t += 1;
    x.h.ingest({ runId: 'r1', target: tgt(2), failure: { code: 'tools' } });
    assert.equal(notes.length, 1, '다음 차례에 다시 정리(성공)');
  } finally { x.close(); }
});

/* ═════════ S10-4 감독기 ═════════ */
test('S10-4 남의 서비스를 묻는 사이의 reconcile 은 자식을 또 띄우지 않는다 · 남의 것이 이어 무응답이면 사람에게 한 번 알린다', async () => {
  const timers = []; let now = 1_000_000; const spawned = []; const logs = [];
  let healthResolve = null; let healthMode = 'wait';
  SUP._setSupervisorDepsForTest({
    spawn: () => { const c = new EventEmitter(); c.pid = 100 + spawned.length; c.kill = () => {}; spawned.push(c); return c; },
    health: () => (healthMode === 'wait' ? new Promise((res) => { healthResolve = res; }) : Promise.reject(Object.assign(new Error('x'), { code: 'timeout' }))),
    now: () => now, setTimeout: (fn, ms) => { const t = { fn, at: now + ms, dead: false, unref() {} }; timers.push(t); return t; }, clearTimeout: (t) => { if (t) t.dead = true; },
    log: { log: (m) => logs.push(m), warn: (m) => logs.push(m) }, execPath: 'node', env: {}, watchdogMs: 0, reconcileMs: 0, mode: PIN_CHILD,
  });
  const fire = () => { const t = timers.find((q) => !q.dead); if (!t) return false; t.dead = true; now = Math.max(now, t.at); t.fn(); return true; };
  try {
    SUP.startOssecService();
    spawned[0].emit('exit', SUP.EXIT_ALREADY_RUNNING, null);
    assert.equal(SUP.supervisorStatus().external, true);
    fire();   // 1분 뒤 watchExternal — health 를 기다리는 중
    SUP.ossecReconcileNow();
    assert.equal(spawned.length, 1, '묻는 사이의 reconcile 은 띄우지 않는다');
    healthResolve({}); await new Promise((r) => setImmediate(r));
    assert.equal(spawned.length, 1); assert.equal(SUP.supervisorStatus().external, true);
    // 남의 것이 걸림(무응답) — 띄우면 끝 코드 3 · 두 번째부터 알림 한 번
    healthMode = 'fail';
    for (let i = 0; i < 3; i++) {
      fire(); await new Promise((r) => setImmediate(r));
      spawned.at(-1).emit('exit', SUP.EXIT_ALREADY_RUNNING, null);
    }
    assert.equal(logs.filter((m) => /살아 있으나 응답하지 않습니다/.test(m)).length, 1, logs.join(' | '));
  } finally { SUP._setSupervisorDepsForTest(null); }
});

/* ═════════ S10-5 멈춤 감시(프로세스 단위) ═════════ */
const stallChild = (body) => new Promise((res) => {
  const mod = path.join(SRC, 'ossec', 'service', 'stallWatch.js');
  const code = `import(${JSON.stringify(`file://${mod}`)}).then((m) => { m.startStallWatch({ stallMs: 500, pollMs: 100, beatMs: 50 }); ${body} });`;
  const c = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; c.stderr.on('data', (b) => { err += b; });
  const killer = setTimeout(() => c.kill('SIGKILL'), 15_000);
  c.once('exit', (codeN, signal) => { clearTimeout(killer); res({ code: codeN, signal, err }); });
});
test('S10-5 이벤트 루프가 멈추면 감시 스레드가 프로세스를 끝낸다(SIGKILL — systemd 가 다시 띄움) · 멈추지 않으면 그대로 · 짧은 막힘은 두고', { skip: process.platform === 'win32' }, async () => {
  // 프로세스가 통째로 멈췄다 풀림(SIGSTOP · SIGCONT — VM 멈춤 흉내): 두 스레드가 같이 멈췄으니 걸림이 아니다 — 끝내지 않는다
  const frozen = new Promise((res) => {
    const mod = path.join(SRC, 'ossec', 'service', 'stallWatch.js');
    const c = spawn(process.execPath, ['-e', `import(${JSON.stringify(`file://${mod}`)}).then((m) => { m.startStallWatch({ stallMs: 500, pollMs: 100, beatMs: 50 }); process.stdout.write('ready\\n'); setTimeout(() => process.exit(0), 2500); });`], { stdio: ['ignore', 'pipe', 'ignore'] });
    c.stdout.once('data', () => { setTimeout(() => { c.kill('SIGSTOP'); setTimeout(() => c.kill('SIGCONT'), 1_500); }, 200); });
    const killer = setTimeout(() => c.kill('SIGKILL'), 15_000);
    c.once('exit', (code, signal) => { clearTimeout(killer); res({ code, signal }); });
  });
  const [hung, ok, short, fz] = await Promise.all([
    stallChild('setTimeout(() => { const t = Date.now(); while (Date.now() - t < 8000) {} process.exit(7); }, 200);'),
    stallChild('setTimeout(() => process.exit(0), 1500);'),
    stallChild('setTimeout(() => { const t = Date.now(); while (Date.now() - t < 200) {} setTimeout(() => process.exit(0), 600); }, 200);'),
    frozen,
  ]);
  assert.deepEqual([fz.code, fz.signal], [0, null], `통째로 멈췄다 풀린 프로세스는 끝내지 않는다: ${JSON.stringify(fz)}`);
  assert.equal(hung.signal, 'SIGKILL', `걸린 프로세스는 끝난다: ${JSON.stringify(hung)}`);
  assert.match(hung.err, /이벤트 루프가 \d+초 동안 돌지 않아/);
  assert.deepEqual([ok.code, ok.signal], [0, null], '도는 프로세스는 그대로');
  assert.deepEqual([short.code, short.signal], [0, null], '문턱보다 짧은 막힘은 두고');
  const src = stripComments(fs.readFileSync(path.join(SRC, 'ossec', 'service', 'main.js'), 'utf8'));
  assert.match(src, /if \(isMainModule\(import\.meta\)\) \{\s*startService\(\)\.then\(\(svc\) => \{\s*startStallWatch\(\);/, '서비스 진입점이 감시를 켠다');
});

/* ═════════ S10-9 · S10-10 ═════════ */
test('S10-9 현황의 vCenter 별 표 — 겹침(busy)도 센다: 대상 = 점검함 + 못 읽음 + 겹침', async () => {
  const x = await mkHandlers();
  try {
    x.h.run({ phase: 'begin', id: 'r1', trigger: 'manual', actor: 'a', planned: 3 });
    x.h.ingest({ runId: 'r1', target: tgt(1), nonce: NONCE, output: okOut() });
    x.h.ingest({ runId: 'r1', target: tgt(2), failure: { code: 'tools' } });
    x.h.ingest({ runId: 'r1', target: tgt(3), nonce: NONCE, output: { stdout: `OSSEC1 H nonce=${NONCE} busy=1\n`, stderr: '' } });
    const v = x.h.query({ view: 'overview', scope: null }).byVcenter.find((r) => r.vcenterId === 'vcA');
    assert.deepEqual([v.targets, v.ok, v.unread, v.busy], [3, 1, 1, 1]);
    assert.equal(v.targets, v.ok + v.unread + v.busy);
  } finally { x.close(); }
});

test('S10-10 범위 알림 조각(계약 C3) — more 조각을 모았다가 마지막 조각에서만 표시 · 조각 번호로 잃은 조각을 알면 표시하지 않음 · 시한 · 상한(M38)', async () => {
  const x = await mkHandlers();
  const gone = () => new Set(x.db.prepare('SELECT target_id FROM latest WHERE gone_at IS NOT NULL').all().map((r) => r.target_id));
  try {
    for (let i = 1; i <= 5; i++) x.h.ingest({ runId: 'r1', target: tgt(i), failure: { code: 'tools' } });
    const id = (n) => tgt(n).id;
    assert.deepEqual(x.h.run({ phase: 'present', id: 'p1', vcenterId: 'vcA', ids: [id(1), id(2)], more: true, part: 0 }), { marked: 0, cleared: 0, held: 2 });
    assert.equal(gone().size, 0, '조각만으로는 표시하지 않는다');
    x.h.run({ phase: 'present', id: 'p1', vcenterId: 'vcA', ids: [id(3)], more: true, part: 1 });
    assert.deepEqual(x.h.run({ phase: 'present', id: 'p1', vcenterId: 'vcA', ids: [id(4)], part: 2 }), { marked: 1, cleared: 0 });
    assert.deepEqual([...gone()], [id(5)]);
    // 조각 번호가 맞지 않으면(앞 조각을 잃음 — 서비스가 다시 뜸 · 시한) 표시하지 않는다
    assert.deepEqual(x.h.run({ phase: 'present', id: 'p2', vcenterId: 'vcA', ids: [id(1)], part: 1 }), { marked: 0, cleared: 0, incomplete: true });
    x.h.run({ phase: 'present', id: 'p3', vcenterId: 'vcA', ids: [id(1)], more: true, part: 0 });
    x.clock.t += HND.PRESENT_HOLD_MS + 1;
    assert.equal(x.h.run({ phase: 'present', id: 'p3', vcenterId: 'vcA', ids: [id(2)], part: 1 }).incomplete, true, '시한이 지난 보류는 버리고 그 마지막 조각은 표시하지 않는다');
    assert.deepEqual([...gone()], [id(5)], '그동안 바뀐 것 없음');
    // 첫 조각(0)이 다시 오면(실행기가 처음부터 다시 보냄) 앞의 보류를 버리고 새로 모은다
    x.h.run({ phase: 'present', id: 'p6', vcenterId: 'vcA', ids: [id(1)], more: true, part: 0 });
    x.h.run({ phase: 'present', id: 'p6', vcenterId: 'vcA', ids: [id(2), id(3)], more: true, part: 0 });
    assert.deepEqual(x.h.run({ phase: 'present', id: 'p6', vcenterId: 'vcA', ids: [id(4), id(5)], part: 1 }), { marked: 1, cleared: 1 });
    assert.deepEqual([...gone()].sort(), [id(1)], '처음부터 다시 보낸 조각만 범위 안');
    // 조각 번호 없는 한 번짜리(예전 계약) — 그대로
    assert.deepEqual(x.h.run({ phase: 'present', id: 'p4', vcenterId: 'vcA', ids: [id(1), id(2), id(3), id(4), id(5)] }), { marked: 0, cleared: 1 });
    assert.equal(gone().size, 0);
    // 상한 — 조각 하나의 대상 수(LIMITS.selected · 변이 M38) · 형식
    assert.throws(() => x.h.run({ phase: 'present', id: 'p5', vcenterId: 'vcA', ids: Array.from({ length: CFG.LIMITS.selected + 1 }, (_, i) => `vm|vcA|z-${i}`) }), (e) => e.status === 400);
    assert.throws(() => x.h.run({ phase: 'present', id: 'p5', vcenterId: 'vcA', ids: [], part: -1 }), (e) => e.status === 400);
    assert.ok(HND.PRESENT_IDS_MAX >= CFG.LIMITS.selected && HND.PRESENT_KEYS_MAX >= CFG.RUN_VC_PARALLEL);
  } finally { x.close(); }
});

/* ═════════ S10-11 죽은 코드 ═════════ */
test('S10-11 죽은 코드를 지웠다 — client 의 fs · rpc tokenEqual · config exceptionsFor · judge ALL_CHECK_IDS · ctx.exceptions · catalog CHECK_ID_RE', () => {
  const s = (rel) => stripComments(fs.readFileSync(path.join(SRC, rel), 'utf8'));
  assert.doesNotMatch(s('ossec/client.js'), /import fs\b/);
  assert.equal(RPC.tokenEqual, undefined); assert.equal(CFG.exceptionsFor, undefined); assert.equal(JDG.ALL_CHECK_IDS, undefined); assert.equal(CAT.CHECK_ID_RE, undefined);
  assert.doesNotMatch(s('ossec/judge.js'), /ctx\.exceptions/);
  // db.js 의 겹친 chmodSync(file, 0o600) 는 지우지 않았다 — 보안 스윕(secAudit2535 ★)이 DB 를 여는 모듈마다 그 줄을 요구한다(동치 · M48)
  const PAT = s('ossec/patterns.js');
  assert.doesNotMatch(PAT, /const SEVERITIES = /, '심각도 목록은 catalog 한 벌');
});

/* ═════════ S10-12 살아남은 변이 ═════════ */
test('S10-12 M13 범위 계정에는 회차 노트를 싣지 않는다(범위 밖 vCenter 이름 · 전 법인 수) · M16 오류 원문(소켓 경로)은 관리자 판본만', async () => {
  await CLI.ossecCall('run', { phase: 'begin', id: 'rnote1', trigger: 'manual', actor: 'own', planned: 2 });
  await CLI.ossecCall('run', { phase: 'end', id: 'rnote1', done: 2, note: '비밀노트 US-EAST 2대' });
  for (const p of ['/tools/os-security', '/tools/os-security/runs', '/tools/os-security/service']) {
    assert.doesNotMatch((await call('sown', 'GET', p)).txt, /비밀노트/, `범위 관리자 ${p}`);
    assert.doesNotMatch((await call('sop', 'GET', p)).txt, /비밀노트/, `범위 운영자 ${p}`);
  }
  assert.match((await call('own', 'GET', '/tools/os-security/runs')).txt, /비밀노트/, '전체 범위 관리자는 본다');
  // M16 — 마지막 실패의 원문(소켓 경로)이 있는 상태에서 서비스를 못 쓰면 상태 칸의 error 는 관리자 판본만
  const empty = mkTmp();
  await CLI.ossecCall('health', {}, { configDir: empty }).catch(() => {});
  assert.ok(CLI.serviceStatus().error, '실패 원문이 있다');
  OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'off', reason: 'off' }));
  try {
    const opv = await call('op', 'GET', '/tools/os-security/service');
    assert.equal(opv.j.up, false); assert.equal(Object.hasOwn(opv.j.status, 'error'), false, '운영자에게 오류 원문 없음');
    assert.doesNotMatch(opv.txt, new RegExp(empty.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const ownv = await call('own', 'GET', '/tools/os-security/service');
    assert.ok(ownv.j.status.error, '관리자 판본에는 원문');
  } finally { OSSEC_MODE._setOssecModeForTest(PIN_CHILD); await CLI.ossecCall('health'); }
});

test('S10-12 M26 서비스의 대상 상세는 관리자 판본만 · M54 틀린 범위 형식은 넓히지 않고 거부 · M05 · M06 회차 시작 · 끝이 조회 캐시를 비운다', async () => {
  const x = await mkHandlers();
  try {
    x.h.ingest({ runId: 'r1', target: tgt(1), nonce: NONCE, output: okOut() });
    assert.throws(() => x.h.query({ view: 'target', scope: null, detail: false, params: { id: tgt(1).id } }), (e) => e.status === 403);
    assert.equal(x.h.query({ view: 'target', scope: null, detail: true, params: { id: tgt(1).id } }).targetId, tgt(1).id);
    for (const bad of [{ vcenters: 'vcA' }, { vcenters: { a: 1 } }, { vcenters: Array.from({ length: 1001 }, (_, i) => `v${i}`) }]) {
      assert.throws(() => x.h.query({ view: 'overview', scope: bad }), (e) => e.status === 400, JSON.stringify(bad).slice(0, 40));
    }
    assert.equal(x.h.query({ view: 'overview', scope: { vcenters: ['vcB'] } }).totals.targets, 0, '형식이 맞는 범위는 자른다');
    // 캐시 시한(10초) 안 · 같은 시각 — 시작 · 끝 직후의 현황이 새 회차를 보인다
    assert.equal(x.h.query({ view: 'overview', scope: null }).lastRun, null);
    x.h.run({ phase: 'begin', id: 'm5', trigger: 'manual', actor: 'a', planned: 1 });
    assert.equal(x.h.query({ view: 'overview', scope: null }).lastRun?.id, 'm5', '시작이 캐시를 비운다(M05)');
    x.h.run({ phase: 'end', id: 'm5', done: 1, note: '' });
    assert.equal(x.h.query({ view: 'overview', scope: null }).lastRun?.finished, T0, '끝이 캐시를 비운다(M06)');
  } finally { x.close(); }
});

test('S10-12 M37 응답의 요청 표지가 이 요청과 다르면 받지 않는다(되보낸 봉인) · M42 꾸러미 상태를 모르면 보안 서비스의 수명 표를 지우지 않는다', { skip: process.platform === 'win32' }, async () => {
  const d = mkTmp();
  const sock = RPC.socketPathFor(d);
  const token = 'ab'.repeat(32);
  const fake = net.createServer((c) => { c.on('error', () => {}); c.once('data', () => c.end(RPC.responseLine(token, 'f'.repeat(32), { ok: true, result: 'stolen' }))); });
  await new Promise((r) => fake.listen(sock, r));
  try {
    await assert.rejects(RPC.callService({ socketPath: sock, token, call: 'health', timeoutMs: 3_000 }), (e) => e.code === 'unauthorized' && /다른 요청의 응답/.test(e.message));
  } finally { await new Promise((r) => fake.close(r)); }
  // M42 — 상태 파일을 못 읽으면(모름) 보안 서비스에 '표 없음' 을 보내지 않는다 · 읽었는데 꾸러미가 없으면 보낸다(대조)
  const SF = await import('../src/secfeed/service.js');
  const SYNC = await import('../src/secfeed/ossecSync.js');
  const calls = [];
  SYNC._setOssecSyncForTest({ call: async (c, a) => { calls.push([c, a?.op ?? null]); if (c === 'health') return { lifecycle: { hash: 'x' } }; return { lifecycle: { hash: null } }; }, mode: PIN_CHILD, log: quiet });
  const STATE = path.join(config.configDir, 'secfeed-state.json');
  try {
    SF._resetSecfeedServiceForTest();
    fs.mkdirSync(STATE, { recursive: true });
    const r = await SF.loadCurrent();
    assert.equal(r.reason, 'state-unreadable');
    await sleep(50);
    assert.deepEqual(calls, [], '모름 — 아무것도 보내지 않는다');
    fs.rmSync(STATE, { recursive: true, force: true });
    const STORE = await import('../src/secfeed/store.js');
    STORE._resetSecfeedStoreForTest?.();
    SF._resetSecfeedServiceForTest();
    await SF.loadCurrent();
    for (let i = 0; i < 50 && !calls.some(([, op]) => op === 'lifecycle'); i++) await sleep(20);
    assert.deepEqual(calls.at(-1), ['config', 'lifecycle'], '읽었는데 꾸러미가 없으면 보안 서비스 표를 내장 표로');
  } finally { fs.rmSync(STATE, { recursive: true, force: true }); SYNC._setOssecSyncForTest(); SF._resetSecfeedServiceForTest(); }
});

/* ═════════ 남긴 것 4 시작 표지 ═════════ */
test('남긴 것 4 시작 표지 — 죽은 소켓이 남은 채 같은 순간 둘이 떠도 하나만(같은 프로세스 10번 · 다른 프로세스 3번) · 남은 표지는 치움', { skip: process.platform === 'win32' }, async () => {
  const deadSocket = (dir) => {
    fs.mkdirSync(dir, { recursive: true });
    const sp = RPC.socketPathFor(dir);
    const { spawnSync } = process.getBuiltinModule('node:child_process');
    spawnSync(process.execPath, ['-e', `require('net').createServer().listen(${JSON.stringify(sp)}, () => process.kill(process.pid, 'SIGKILL'))`]);
    assert.ok(fs.lstatSync(sp, { bigint: true }).isSocket(), '죽은 소켓');
  };
  for (let i = 0; i < 10; i++) {
    const d = mkTmp(); const dir = path.join(d, 'sec'); deadSocket(dir);
    const rs = await Promise.allSettled([0, 1].map((k) => SVC.startService({ configDir: d, dir, dbFile: path.join(d, `o${k}.db`), log: quiet })));
    const up = rs.filter((r) => r.status === 'fulfilled');
    try {
      assert.equal(up.length, 1, `회차 ${i}: 하나만 뜬다`);
      assert.equal(rs.find((r) => r.status === 'rejected').reason.code, 'already-running');
      const h = await RPC.callService({ socketPath: up[0].value.socketPath, token: RPC.readToken(dir), call: 'health', timeoutMs: 3_000 });
      assert.equal(h.pid, process.pid, '뜬 쪽이 소켓 · 토큰을 갖는다');
      assert.equal(fs.existsSync(path.join(dir, SVC.START_LOCK_NAME)), false, '표지는 놓았다');
    } finally { await Promise.all(up.map((u) => u.value.close())); }   // 둘 다 떠도(회귀) 닫는다 — 열린 채 두면 시험 파일이 끝나지 않았다(변이 L4a 실행에서 확인)
  }
  const main = path.join(SRC, 'ossec', 'service', 'main.js');
  for (let i = 0; i < 3; i++) {
    const d = mkTmp(); deadSocket(path.join(d, 'ossec'));
    const ps = [0, 1].map(() => spawn(process.execPath, ['--experimental-sqlite', main], { env: { PATH: process.env.PATH, CONFIG_DIR: d }, stdio: 'ignore' }));
    const ex = ps.map((p) => new Promise((r) => p.once('exit', (c) => r(c))));
    const ends = await Promise.race([Promise.any(ex), sleep(8_000).then(() => 'none')]);
    await sleep(300);
    const alive = ps.filter((p) => p.exitCode == null && p.signalCode == null).length;
    for (const p of ps) p.kill('SIGKILL');
    await Promise.all(ex);
    assert.equal(ends, SVC.EXIT_ALREADY_RUNNING, `프로세스 회차 ${i}: 하나는 끝 코드 3`);
    assert.equal(alive, 1, `프로세스 회차 ${i}: 하나만 산다`);
  }
  // 잡은 채 죽은 표지(오래됨)는 치우고 뜬다 · 갓 잡힌 표지(쥔 쪽 모름)는 기다리다 시한에 start-lock-busy(반증 11회차 S11-3 — 예전 already-running 은 끝 코드 3 이라 단위가 다시 띄우지 않았다)
  const d = mkTmp(); const dir = path.join(d, 'sec'); fs.mkdirSync(path.join(dir, SVC.START_LOCK_NAME), { recursive: true });
  const old = (Date.now() - SVC.START_LOCK_STALE_MS - 5_000) / 1000;
  fs.utimesSync(path.join(dir, SVC.START_LOCK_NAME), old, old);
  const s = await SVC.startService({ configDir: d, dir, dbFile: path.join(d, 'o.db'), log: quiet });
  await s.close();
  fs.mkdirSync(path.join(dir, SVC.START_LOCK_NAME));
  // 가짜 시계는 실제 시각에서 시작한다 — 11회차부터 30초 넘게 미래인 표지(시계가 뒤로 감)는 남은 것으로 치운다(0 에서 시작하면 방금 만든 표지가 미래로 보인다)
  let t = Date.now(); let ran = false;
  await assert.rejects(SVC.withStartLock(dir, async () => { ran = true; }, { now: () => t, sleep: async (ms) => { t += ms * 100; } }), (e) => e.code === 'start-lock-busy');
  assert.equal(ran, false, '잡지 못하면 치우기 · 듣기를 하지 않는다');
  fs.rmdirSync(path.join(dir, SVC.START_LOCK_NAME));
});

/* ═════════ 계약 C4 ═════════ */
test('계약 C4 — 지금 점검의 retryStopped 는 본문이 정확히 true 일 때만 실행기로 · 감사 로그에 남김', async () => {
  await waitIdle();
  const before = auditLines().length;
  const a = await call('own', 'POST', '/tools/os-security/run', { retryStopped: 'true' });
  assert.equal(a.s, 202, a.txt); await waitIdle();
  const b = await call('own', 'POST', '/tools/os-security/run', { retryStopped: true });
  assert.equal(b.s, 202, b.txt); await waitIdle();
  const runs = auditLines().slice(before).filter((x) => x.action === 'os-security.run').map((x) => JSON.parse(x.detail));
  assert.deepEqual(runs.map((x) => x.retryStopped === true), [false, true]);
  const src = stripComments(fs.readFileSync(path.join(SRC, 'routes', 'api', 'osSecurity.js'), 'utf8'));
  assert.match(src, /const retryStopped = b\.retryStopped === true;/);
  // 12회차 계약 C8: 화면 표지(clientRef)도 함께 넘긴다 — 시험용 의존(runDeps)을 거쳐 부른다(예전 기대 'startRun({ … retryStopped })')
  assert.match(src, /runDeps\.startRun\(\{ trigger: 'manual', actor: who\(req\), targetIds: ids, retryStopped, clientRef \}\)/);
});

/* ═════════ 사용자 결정 2026-12-12 ═════════ */
test('결정 1(S10-6) 예외를 더할 때 기한이 지난 지 30일 넘은 예외를 먼저 지운 뒤 상한을 본다 · 30일 안은 남김 · 빼기는 그대로 · 지운 수는 감사 로그', async () => {
  assert.equal(CFG.EXCEPTION_EXPIRED_KEEP_DAYS, 30);
  const base = CFG.normalizeConfig(null);
  const NOW = T0;
  const ex = (i, until) => ({ id: `e${i}`, targetId: `vm|vcA|t-${i}`, name: '', vcenterId: 'vcA', checkId: 'L-SSH-01', reason: '사유 있음', until, by: 'a', at: 1 });
  const full = CFG.normalizeConfig({ ...base, exceptions: [
    ...Array.from({ length: CFG.LIMITS.exceptions - 2 }, (_, i) => ex(i, NOW - 31 * DAY)),   // 지난 지 31일 — 지운다
    ex('k1', NOW - 29 * DAY), ex('k2', NOW + 10 * DAY),                                           // 지난 지 29일 · 아직 — 남긴다
  ], exclusions: [{ id: 'x1', targetId: 'vm|vcA|old', reason: '오래된 빼기', until: NOW - 400 * DAY, by: 'a', at: 1 }] });
  assert.equal(full.exceptions.length, CFG.LIMITS.exceptions);
  const stats = {};
  const ctx = { now: NOW, actor: 'own', newId: () => 'new1', stats };
  const next = CFG.applyConfigOp(full, { op: 'exception-add', rev: full.rev, targetId: 'vm|vcA|new', checkId: 'L-SSH-01', reason: '점검 창 대기', until: NOW + 30 * DAY }, ctx);
  assert.equal(stats.prunedExceptions, CFG.LIMITS.exceptions - 2);
  assert.deepEqual(next.exceptions.map((e) => e.id).sort(), ['ek1', 'ek2', 'new1'].sort());
  assert.equal(next.exclusions.length, 1, '빼기는 기한이 지나도 그대로(결정 24)');
  // 30일 경계 — 딱 30일 지난 것은 남긴다(지난 지 30일을 '넘은' 것만)
  const edge = CFG.normalizeConfig({ ...base, exceptions: [ex('b', NOW - 30 * DAY)] });
  const s2 = {}; CFG.applyConfigOp(edge, { op: 'exception-add', rev: 0, targetId: 'vm|vcA|n2', checkId: 'L-SSH-01', reason: '점검 창 대기', until: NOW + DAY }, { ...ctx, stats: s2 });
  assert.equal(s2.prunedExceptions, 0);
  // 라우트 — 응답 · 감사 로그에 지운 수(설정 문서 칸은 아니다)
  const g = await call('own', 'GET', '/tools/os-security/settings');
  const before = auditLines().length;
  const dbFile = path.join(config.configDir, 'ossec.db');
  const raw = openRawDb(dbFile);
  try {
    const cur = JSON.parse(raw.prepare("SELECT v FROM kv WHERE k = 'config'").get()?.v || '{}');
    const old = Date.now() - 40 * DAY;
    cur.exceptions = [...(cur.exceptions || []), ex('o1', old), ex('o2', old)].map((e) => ({ ...e, checkId: 'L-SSH-01' }));
    raw.prepare("UPDATE kv SET v = ? WHERE k = 'config'").run(JSON.stringify(cur));
  } finally { raw.close(); }
  const rev = (await CLI.ossecCall('config', { op: 'get' })).rev;
  assert.equal(g.s, 200);
  const r = await call('own', 'PUT', '/tools/os-security/settings', { req: { op: 'exception-add', rev, targetId: `vm|vcA|${IU(2)}`, checkId: 'L-SSH-01', reason: '점검 창 대기', until: Date.now() + 5 * DAY } });
  assert.equal(r.s, 200, r.txt); assert.equal(r.j.prunedExceptions, 2); assert.equal(r.j.config.prunedExceptions, undefined, '설정 문서 칸이 아니다');
  const a = auditLines().slice(before).find((x) => x.action === 'os-security.settings.exception-add');
  assert.equal(JSON.parse(a.detail).prunedExceptions, 2);
  assert.equal((await CLI.ossecCall('config', { op: 'get' })).prunedExceptions, undefined, '저장 문서에 싣지 않는다');
});

test('결정 2(S10-8) L-FS-02 — 그룹 읽기는 그룹이 root · shadow 일 때만 · 그룹 칸이 없으면 못 읽음 · 스크립트는 그룹 이름(%G)을 낸다', () => {
  const R = (stat) => JDG.JUDGES['L-FS-02']({ stat }, {});
  for (const s of ['root shadow 640', 'root root 640', 'root shadow 0', 'root users 600', 'root nobody 400', 'root users 0']) assert.equal(R(s).result, 'pass', s);
  for (const s of ['root users 640', 'root nobody 640', 'root users 4640', 'root wheel 440', 'root UNKNOWN 640']) {
    const r = R(s); assert.equal(r.result, 'fail', s); assert.match(r.observed, /그룹 \S+ 이 읽을 수 있음/, s);
  }
  assert.equal(R('root shadow 660').result, 'fail', '그룹 쓰기는 어느 그룹이든 실패');
  assert.equal(R('bob shadow 640').result, 'fail');
  assert.equal(R('root 640').result, 'unread', '그룹 칸이 없으면(칸 둘) 못 읽음');
  assert.deepEqual([...JDG.SHADOW_READ_GROUPS], ['root', 'shadow']);
  assert.match(SCR.buildLinuxScript({ nonce: NONCE }), /stat -c '%U %G %a' \/etc\/shadow/, '그룹은 이름으로');
  assert.match(CAT.checkById.get('L-FS-02').expected, /root 또는 shadow/);
  assert.match(CAT.checkById.get('L-FS-02').readHow, /그룹 이름/);
});

test('결정 3(남긴 것 2) 수명 항목 매일 다시 판정 — 지금 시각으로 · 하루 한 번 · 판정 기준 시각을 응답에 · 90일 패치 항목 · 기록은 그대로', async () => {
  const x = await mkHandlers();
  try {
    const META = { version: '1.1.1', builtAt: '2026-12-01T00:00:00.000Z', label: '시험 꾸러미' };
    const eolDay = new Date(T0 + 2 * DAY).toISOString().slice(0, 10);
    x.h.config({ op: 'lifecycle', table: { linux: { almalinux: { 8: eolDay } }, windows: {} }, meta: META });
    const out = { stdout: `${H('linux')}\nOSSEC1 V L-AC-01 count 0\nOSSEC1 V L-AC-04 names root\nOSSEC1 V L-PT-01 last ${sec - 10 * 86400}\nOSSEC1 V L-PT-01 now ${sec}\nOSSEC1 V L-PT-02 id almalinux\nOSSEC1 V L-PT-02 version 8.10\nOSSEC1 END\n`, stderr: '' };
    x.h.ingest({ runId: 'r1', target: tgt(1), nonce: NONCE, output: out });
    const idle = async () => { for (let i = 0; i < 20000 && x.h.health().lifecycleRejudge.state === 'running'; i++) await new Promise((r) => setImmediate(r)); };
    await idle();
    const pt = () => x.h.query({ view: 'target', scope: null, detail: true, params: { id: tgt(1).id } }).items.find((i) => i.id === 'L-PT-02');
    assert.equal(pt().result, 'pass');
    const histN = () => x.db.prepare('SELECT COUNT(*) AS n FROM history').get().n;
    const h0 = histN();
    x.clock.t = T0 + HOUR;
    assert.equal(x.h.maybeDailyRejudge(), false, '하루가 안 지났으면 돌지 않는다');
    x.clock.t = T0 + 3 * DAY;   // 종료일 뒤 · 마지막 다시 판정 뒤 하루 넘음
    assert.equal(x.h.maybeDailyRejudge(), true);
    assert.equal(x.h.maybeDailyRejudge(), false, '도는 중이면 두 번 시작하지 않는다');
    await idle();
    const it = pt();
    assert.equal(it.result, 'fail', '지금 시각으로 지원 종료 지남'); assert.match(it.observed, /\(지남\)/);
    assert.equal(it.lifeBasisAt, T0 + 3 * DAY, '판정 기준 시각 = 이번 다시 판정 시각');
    const l1 = x.h.query({ view: 'target', scope: null, detail: true, params: { id: tgt(1).id } });
    assert.equal(l1.items.find((i) => i.id === 'L-PT-01').lifeBasisAt, null, '90일 패치 항목은 다시 판정하지 않는다(대상 시계) — 기준 시각 칸 없음');
    assert.equal(l1.at, T0, '수집 시각은 그대로');
    assert.equal(histN(), h0, '기록(history)은 고치지 않는다');
    assert.equal(x.h.health().lifecycleBasisAt, T0 + 3 * DAY);
    assert.equal(x.h.query({ view: 'overview', scope: null }).lifecycleBasisAt, T0 + 3 * DAY);
    assert.equal(x.h.query({ view: 'overview', scope: null }).limits.exceptionKeepDays, 30);
    const ck = x.h.query({ view: 'check', scope: null, detail: true, params: { id: 'L-PT-02' } });
    assert.equal(ck.failing[0].lifeBasisAt, T0 + 3 * DAY);
    // 예외가 얹혀도 기준 시각은 원래 판정의 것(예외를 얹기 전 항목으로)
    const cfg0 = x.h.config({ op: 'get' });
    x.h.config({ op: 'set', actor: 'a', req: { op: 'exception-add', rev: cfg0.rev, targetId: tgt(1).id, checkId: 'L-PT-02', reason: '교체 계획 있음', until: T0 + 30 * DAY } });
    const ex = pt();
    assert.equal(ex.result, 'exception'); assert.equal(ex.lifeBasisAt, T0 + 3 * DAY);
    // 새로 읽은 대상은 수집 시각이 기준(다시 판정 뒤에 넣었다)
    x.clock.t = T0 + 4 * DAY;
    x.h.ingest({ runId: 'r1', target: tgt(2), nonce: NONCE, output: out });
    assert.equal(x.h.query({ view: 'target', scope: null, detail: true, params: { id: tgt(2).id } }).items.find((i) => i.id === 'L-PT-02').lifeBasisAt, T0 + 4 * DAY);
    // 다시 뜬 서비스도 기준 시각을 이어 받는다(kv)
    const h2 = HND.createHandlers({ db: x.db, now: () => T0 + 4 * DAY, startedAt: T0 + 4 * DAY });
    assert.ok([T0 + 3 * DAY, T0 + 4 * DAY].includes(h2.health().lifecycleBasisAt));
  } finally { x.close(); }
  const src = stripComments(fs.readFileSync(path.join(SRC, 'ossec', 'service', 'main.js'), 'utf8'));
  assert.match(src, /setInterval\(\(\) => \{ try \{ h\.maybeDailyRejudge\(\); \}/, '서비스가 매일 다시 판정을 확인한다');
  assert.match(src, /clearInterval\(lifeTimer\)/);
  assert.equal(HND.LIFE_REJUDGE_MS, DAY);
});

test('결정 4(남긴 것 1) 내장 수명 표 — 더한 판(Rocky · AlmaLinux 10 · Debian 13 · Ubuntu 26.04) · 고친 판(Ubuntu 22.04 · 24.04) · RHEL 10 은 없음 · 출처 글 · 기동 다시 판정이 옛 표 판정을 고친다', async () => {
  assert.deepEqual(LIFE.linuxEol('rocky', '10.0'), { name: 'Rocky Linux 10', eol: '2035-05-31' });
  assert.deepEqual(LIFE.linuxEol('almalinux', '10.1'), { name: 'AlmaLinux 10', eol: '2035-05-31' });
  assert.deepEqual(LIFE.linuxEol('debian', '13'), { name: 'Debian 13', eol: '2030-06-30' });
  assert.deepEqual(LIFE.linuxEol('ubuntu', '26.04'), { name: 'Ubuntu 26.04', eol: '2031-04-30' });   // 두 문서가 어긋나 이른 쪽(거짓 통과를 피함)
  assert.deepEqual(LIFE.linuxEol('ubuntu', '22.04'), { name: 'Ubuntu 22.04', eol: '2027-05-31' });
  assert.deepEqual(LIFE.linuxEol('ubuntu', '24.04'), { name: 'Ubuntu 24.04', eol: '2029-05-31' });
  assert.equal(LIFE.linuxEol('rhel', '10.0'), null, 'RHEL 10 은 종료일을 확인하지 못해 싣지 않는다(못 읽음)');
  assert.equal(JDG.JUDGES['L-PT-02']({ id: 'rhel', version: '10.0' }, { now: T0 }).result, 'unread');
  const src = fs.readFileSync(path.join(SRC, 'ossec', 'lifecycle.js'), 'utf8');
  for (const u of ['https://docs.rockylinux.org/10/releases', 'https://wiki.almalinux.org/release-notes', 'https://www.debian.org/releases/trixie/', 'https://ubuntu.com/about/release-cycle']) assert.ok(src.includes(u), u);
  assert.match(src, /다시 대조 못 함/);
  assert.equal(LIFE.lifecycleSourceOf(null).label, LIFE.BUILTIN_LABEL);
  // 옛 표로 판정된 저장분(22.04 = 2027-06-30) — 서비스가 뜰 때 지금 표 · 지금 시각으로 다시 판정한다
  const x = await mkHandlers();
  try {
    const out = { stdout: `${H('linux')}\nOSSEC1 V L-AC-01 count 0\nOSSEC1 V L-AC-04 names root\nOSSEC1 V L-PT-02 id ubuntu\nOSSEC1 V L-PT-02 version 22.04\nOSSEC1 END\n`, stderr: '' };
    x.h.ingest({ runId: 'r1', target: tgt(9), nonce: NONCE, output: out });
    const row = () => x.db.prepare('SELECT items FROM latest WHERE target_id = ?').get(tgt(9).id);
    const items = JSON.parse(row().items).map((i) => (i.id === 'L-PT-02' ? { ...i, o: 'Ubuntu 22.04 · 지원 종료 2027-06-30' } : i));
    x.db.prepare('UPDATE latest SET items = ? WHERE target_id = ?').run(JSON.stringify(items), tgt(9).id);
    const h2 = HND.createHandlers({ db: x.db, now: () => T0 + HOUR, startedAt: T0 + HOUR });
    for (let i = 0; i < 20000 && h2.health().lifecycleRejudge.state === 'running'; i++) await new Promise((r) => setImmediate(r));
    assert.equal(JSON.parse(row().items).find((i) => i.id === 'L-PT-02').o, 'Ubuntu 22.04 · 지원 종료 2027-05-31');
  } finally { x.close(); }
});

/* ═════════ R 그룹에서 넘어온 S 몫(10회차) ═════════ */
test('R 몫 — 회차 노트 상한 1600(실행기 10회차 노트 최악 1,245자 · 잘려 조용히 잃지 않게) · 새 실패 코드 글 · 근거 없음 · 판정 못 함 글의 30분 뒤 한 번 다시', async () => {
  assert.ok(HND.RUN_NOTE_MAX >= 1300, '최악 길이(1,245자)보다 넉넉히');
  assert.equal(HND.RUN_NOTE_MAX, 1600);
  const x = await mkHandlers();
  try {
    x.h.run({ phase: 'begin', id: 'n1', trigger: 'manual', actor: 'a', planned: 1 });
    const note = `${'가'.repeat(1245)} · 끝`;
    assert.equal(x.h.run({ phase: 'end', id: 'n1', done: 1, note }).note, note, '1,245자 넘는 노트도 끝까지');
    for (const [code, re] of [['guest-perm', /게스트 작업 권한 없음/], ['guest-xfer', /파일 전송 실패/], ['vm-stopped', /이 수동 회차에서 건너뜀/]]) {
      assert.match(HND.FAILURE_TEXT[code], re, code);
      assert.equal(x.h.ingest({ runId: 'n1', target: tgt(code.length), failure: { code } }).reason, HND.FAILURE_TEXT[code], `${code} — '실행 실패' 가 아니다`);
    }
    assert.equal(x.h.ingest({ runId: 'n1', target: tgt(99), failure: { code: 'nope' } }).reason, HND.FAILURE_TEXT.error, '모르는 코드는 실행 실패');
  } finally { x.close(); }
  for (const [k, v] of Object.entries(HND.FAILURE_TEXT)) assert.doesNotMatch(v, /`/, `${k} — 화면 글에 백틱 없음`);
  for (const code of ['vc-nobasis', 'acct-unconfirmed']) {
    assert.match(HND.FAILURE_TEXT[code], /멈춘 지 30분 뒤 첫 주기 점검이 한 번 다시 확인합니다/, code);
    assert.match(HND.FAILURE_TEXT[code], /그때도 거부되면 지금 점검으로 직접 확인/, code);
    assert.doesNotMatch(HND.FAILURE_TEXT[code], /계정을 고친 뒤/, code);
  }
});

/* ═════════ 메인(합친 뒤) — 설치 안내가 install.sh vp_prefix_unit_visible 과 같은 규칙(I '실기 3' · 단위가 못 보는 경로) ═════════ */
test('메인 — 설치 안내: /home · /root · /run/user · /tmp · /var/tmp 아래 설치 폴더는 install.sh 처럼 거부(셸 함수와 같은 입력 대조 · 링크를 푼 경로도) · 명령 없음', { skip: process.platform !== 'linux' }, async () => {
  const { spawnSync } = await import('node:child_process');
  const MODE = await import('../src/ossec/mode.js');
  const inst = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'packaging', 'offline', 'install.sh'), 'utf8');
  const a = inst.indexOf('vp_prefix_unit_visible() {');
  assert.ok(a > 0, '셸 함수를 찾았다');
  const fn = inst.slice(a, inst.indexOf('\n}\n', a) + 3);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-unitvis-'));
  try {
    // 링크: 숨는 자리 밖(/dev/shm — tmpfs · 시험이 시스템 폴더에 쓰지 않게)에 둔 링크가 /tmp 아래를 가리키면 둘 다 거부(링크를 푼 경로). /dev/shm 이 없으면 링크 칸은 뺀다
    const shm = fs.existsSync('/dev/shm') ? fs.mkdtempSync('/dev/shm/ossec-unitvis-') : null;
    try {
      const link = shm ? path.join(shm, 'lnk') : null;
      if (link) fs.symlinkSync(tmp, link);
      const inputs = ['/opt/vmware-portal', '/data/vp', '/home/u/vp', '/home', '/homes/vp', '/root/vp', '/run/user/1000/vp', '/run/users/vp', '/tmp/vp', '/tmpx/vp', '/var/tmp/vp', '/var/tmpx/vp',
        '/srv/vp', ...(link ? [path.join(link, 'vp'), link] : [])];
      const bash = spawnSync('bash', ['-c', `${fn}\nfor p in "$@"; do if vp_prefix_unit_visible "$p" 2>/dev/null; then echo 1; else echo 0; fi; done`, 'x', ...inputs], { encoding: 'utf8' });
      assert.equal(bash.status, 0, bash.stderr);
      const sh = bash.stdout.trim().split('\n').map((x) => x === '1');
      assert.equal(sh.length, inputs.length);
      for (const [i, p] of inputs.entries()) assert.equal(MODE.installPrefixUnitVisible(p), sh[i], `규칙이 갈린다: ${JSON.stringify(p)} (install.sh ${sh[i]})`);
      if (link) assert.equal(MODE.installPrefixUnitVisible(path.join(link, 'vp')), false, '링크를 푼 경로가 /tmp 아래면 거부');
    } finally { if (shm) try { fs.rmSync(shm, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
  const h = MODE.installHint({ configDir: '/etc/vmware-portal', here: '/home/ops/vp/app/server/src/ossec/mode.js', user: 'vmportal', version: '3.87.4', port: '4000' });
  assert.equal(h.why, 'prefix-hidden'); assert.equal(h.command, null); assert.equal(h.standard, false);
  const ok = MODE.installHint({ configDir: '/etc/vmware-portal', here: '/data/vp/app/server/src/ossec/mode.js', user: 'vmportal', version: '3.87.4', port: '4000' });
  assert.equal(ok.why, ''); assert.equal(ok.command, 'sudo ./install.sh --prefix /data/vp');
});
