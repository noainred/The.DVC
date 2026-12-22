/**
 * v3.78 OS 보안 점검 — 디버깅 10회차 R 묶음(반증 10회차 R: 높음 D1 · 중간 D2 · D3 · 낮음 D4 · D5 · L1 ~ L5 · 사용자 결정 '다음 주기에 한 번 다시' ·
 * '정지 VM 은 기본 건너뜀' · 남긴 것 4(SIGCHLD · mawk) · 그룹 사이 계약 C1 ~ C5 의 R 몫) 회귀.
 *
 *  D1  끊긴 출력 — 스크립트가 한 항목의 줄을 모아 한 번에 낸다(Linux printf 한 번 · Windows 원시 출력 스트림 Write 한 번). 구조 대조(전 항목) ·
 *      실제 dash · bash --posix 출력을 '내보낸 덩어리' 경계마다 잘라 판정 — 거짓 통과 · 거짓 해당 없음 0 · (strace 가 있으면) write 수 = 덩어리 수.
 *  13  사슬 걷기가 awk system() 에 기대지 않음 — 셸이 보통 파일 목록을 넘김(절대 경로 include 한 단계 · 폴더 · 링크 · 점 파일 · SIGCHLD 무시).
 *  L4  Windows 실행 파일은 절대 경로 · 작업 폴더 System32(GuestProgramSpec.workingDirectory — 실기 미확인).
 *  L5  vCenter 를 시작할 때 관리자 참조를 한 번 얻어 확인 호출 · 게스트 작업에 넘김.
 *  D4  세션 끊김(NotAuthenticated) — 그 vCenter 에 한 번만 다시 로그인 · 안 되면 남은 대상에 결과를 넣지 않음 · 노트 · 다음 회차에 앞으로.
 *  L1  도는 vCenter 가 점검중 · 위임이 되면 새 대상을 시작하지 않음(등록부 다시 보기 — 계정 설정과 같은 간격).
 *  L2  게스트 작업 오류의 갈래(권한 없음 · 파일 전송 실패 · 세션 끊김)와 로그(갈래마다 첫 3건 · 이름 60자 · 사유 160자 · 토큰 가림) · 노트.
 *  L3  정지 기록 파일을 못 읽는 동안 VM 단위도 탐침(authStopFor) — 못 읽음 정지는 결과를 넣지 않음.
 *  D2 · D5 · 11  세 도구 공용 계정 판정(acctGate createAcctRun) — 기록 갈래 · soft 기록은 30분 뒤 첫 주기가 한 번 다시(그 vCenter 는 첫 통함까지 하나씩 —
 *      시도마다 추가 거부 ≤ 3) · 다시 시도를 쓴 기록은 수동 회복 · 확인된 끊김을 낮추지 않음 · 계정 전체 끊김은 돌 예정이던 vCenter 전부에 기록.
 *  C4  수동 전체 회차는 VM 정지 대상을 기본으로 건너뜀(vm-stopped) · retryStopped 면 맨 뒤에 시도 · 대상을 고른 회차는 시도.
 *  C1 · C2 · C3  VC_PARALLEL = config RUN_VC_PARALLEL · 주기 확인이 runningId 를 싣고 recentScheduled 를 넘김(계약 꼴의 가짜 scheduleDue) · 범위 알림 나눠 보내기.
 */
import './_isolateConfig.js';
import { pamTmpBase } from './_pamTmp.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';

process.env.AUTH_ENABLED = 'true';
const { config } = await import('../src/config.js');
const SVC = await import('../src/ossec/service/main.js');
const RUN = await import('../src/ossec/runner.js');
const CLI = await import('../src/ossec/client.js');
const SCR = await import('../src/ossec/script.js');
const PAR = await import('../src/ossec/parse.js');
const JDG = await import('../src/ossec/judge.js');
const CFGM = await import('../src/ossec/config.js');
const OSSEC_MODE = await import('../src/ossec/mode.js');
const ACCT = await import('../src/ossec/acctGate.js');
const GOPS = await import('../src/gpu/guestops.js');
const { FAILURE_TEXT, RUN_NOTE_MAX } = await import('../src/ossec/service/handlers.js');
const { gpuAuthGuard, guestAccountStopDev } = await import('../src/gpu/sshCollect.js');
const { vcAuthGuard } = await import('../src/vcenter/restClient.js');
const { resolveVmCreds } = await import('../src/gpu/settings.js');

OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'child', reason: 'demo' }));
const svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn() {} } });
test.after(async () => { RUN._setRunnerDepsForTest(null); OSSEC_MODE._setOssecModeForTest(null); await svc.close().catch(() => {}); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = 60_000;
const NONCE = '0123456789abcdef';
const waitIdle = async () => { for (let i = 0; i < 12000 && RUN.runnerStatus().running; i++) await sleep(10); };
let iuSeq = 70000;
const IU = () => { iuSeq += 1; return `4200${String(iuSeq).padStart(4, '0')}-0000-0000-0000-${String(iuSeq).padStart(12, '0')}`; };
const vmOf = (vcId, name, o = {}) => ({ id: `${vcId}:${name}`, vcenterId: vcId, name, guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, host: 'h', instanceUuid: IU(), ...o });
const okOut = (nonce) => [`OSSEC1 H nonce=${nonce} pid=1 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ', 'OSSEC1 V L-AC-04 names root', 'OSSEC1 END'].join('\n');
const nonceOf = (text) => /N=([0-9a-f]{16})/.exec(text)?.[1];
const authE = () => Object.assign(new Error('게스트 로그인 실패: InvalidGuestLogin'), { authFailed: true, guestAuth: true });
const q = (view, params) => CLI.ossecCall('query', { view, scope: { vcenters: null }, detail: true, params });
const setCfg = async ({ conc = 4, enabled = false } = {}) => { const c = await CLI.ossecCall('config', { op: 'get' }); await CLI.ossecCall('config', { op: 'set', actor: 'a', req: { op: 'schedule', rev: c.rev, enabled, schedule: c.schedule, concurrency: conc, targetTimeoutSec: 60 } }); };
const quietly = async (fn) => { const ow = console.warn; const ol = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = ow; console.log = ol; } };
const runOnce = (o = {}) => quietly(async () => { const r = await RUN.startRun({ actor: 't', trigger: 'manual', ...o }); if (r.ok) { await r.done; await waitIdle(); } return r; });
const lastNote = async () => { const runs = (await q('runs', {})).runs || []; return String(runs.sort((a, b) => b.started - a.started)[0]?.note || ''); };
const rowsOf = async (prefix) => (await q('targets', { q: prefix, limit: 2000 })).rows.filter((r) => String(r.name).startsWith(prefix));
const tally = (rows) => { const by = {}; for (const x of rows) { const k = `${x.state}|${x.reason}`; by[k] = (by[k] || 0) + 1; } return by; };
const hasCmd = (c) => spawnSync('sh', ['-c', `command -v ${c}`]).status === 0;
const needTool = (missing) => (missing && !process.env.CI ? missing : false);

/* ══════════════════ D1 — 스크립트: 한 항목의 줄을 한 번에 ══════════════════ */
/** 몸통에서 내보내는 줄(o · OssecOut 꼴)과 내보내기(fl · OssecFlush)를 차례대로 — 항목 무리(L-SSH-01/02 는 한 덩어리)마다. */
function emitSequence(body, os) {
  const out = [];
  const re = os === 'linux'
    ? /\bo "(H|V|E|N|END)\b(?: ([LW]-[A-Z]{2,3}-\d{2}))?|(?:^|[;{\s])fl(?=$|[;}\s])/gm
    : /\bOssec(?:Val|Err|NA) '([LW]-[A-Z]{2,3}-\d{2})'|\bOssecOut \(?'(H|END)\b|\bOssecFlush\b(?!\(\) \{)/g;
  for (const m of body.matchAll(re)) {
    const s = m[0];
    if (/fl$|OssecFlush$/.test(s.trim()) && !/^o |^Ossec(?:Val|Err|NA|Out)/.test(s.trim())) { out.push({ flush: true }); continue; }
    const kind = os === 'linux' ? m[1] : (m[2] || 'V');
    const id = os === 'linux' ? (m[2] || kind) : (m[1] || m[2]);
    // 한 덩어리로 내는 무리: L-SSH-01/02(sshd -T 한 번) · W-AC-03/05(secedit 내보내기 한 번)
    out.push({ group: /^L-SSH-0[12]$/.test(id) ? 'L-SSH' : /^W-AC-0[35]$/.test(id) ? 'W-AC-03/05' : id, kind });
  }
  return out;
}
function assertFlushedPerGroup(seq, label) {
  let open = null; let flushed = true;
  for (const x of seq) {
    if (x.flush) { flushed = true; open = null; continue; }
    if (open && open !== x.group) assert.fail(`${label}: '${open}' 의 줄을 내보내기 전에 '${x.group}' 의 줄이 붙음(한 덩어리에 두 항목)`);
    if (!open && !flushed) assert.fail(`${label}: 내보내기 없이 이어짐`);
    open = x.group; flushed = false;
  }
  assert.equal(open, null, `${label}: 마지막 줄(END)이 내보내지지 않음`);
}

test('D1 구조 — Linux: o 는 모으기만 · 항목(무리)마다 fl 한 번 · H · END 도 따로 · 출구(EXIT 덫)에서 내보내지 않음', () => {
  const s = SCR.buildLinuxScript({ nonce: NONCE });
  const body = s.slice(s.indexOf('Q=""'));
  const oDef = /o\(\) \{([\s\S]*?)\}; *\n/.exec(body)?.[1] || '';
  assert.doesNotMatch(oDef, /printf|echo/, `o() 는 쓰지 않는다: ${oDef}`);
  assert.match(body, /fl\(\) \{ if \[ -n "\$Q" \]; then printf '%s' "\$Q"; Q=""; fi; \}/, 'fl 은 printf 한 번');
  assert.doesNotMatch(body, /trap '[^']*fl[^']*' EXIT/, '출구 덫에서 남은 줄을 내보내지 않는다(끊긴 항목은 통째로 빠진다)');
  const seq = emitSequence(body, 'linux');
  const groups = [...new Set(seq.filter((x) => !x.flush).map((x) => x.group))];
  for (const id of SCR.scriptCheckIds('linux')) assert.ok(groups.includes(/^L-SSH/.test(id) ? 'L-SSH' : id), `${id} 를 내보내는 줄을 찾지 못함`);
  assertFlushedPerGroup(seq, 'Linux');
});

test('D1 구조 — Windows: OssecOut 은 모으기만(Console.Out 에 쓰지 않음) · OssecFlush 는 원시 출력 스트림에 Write 한 번 · 항목마다 · H · busy · END 따로', () => {
  const { ps1 } = SCR.buildWindowsScript({ nonce: NONCE });
  const outDef = /function OssecOut\(\[string\]\$s\) \{([^\n]*)\}/.exec(ps1)?.[1] || '';
  assert.doesNotMatch(outDef, /Console\]::Out|\.Write\(|WriteLine/, `OssecOut 은 쓰지 않는다: ${outDef}`);
  const flushDef = /function OssecFlush\(\) \{([\s\S]*?)\r\n\}/.exec(ps1)?.[1] || '';
  assert.equal((flushDef.match(/\$OssecStd\.Write\(/g) || []).length, 1, `원시 스트림 Write 한 번: ${flushDef}`);
  assert.match(ps1, /\[Console\]::OpenStandardOutput\(\)/);
  assert.match(ps1, /OssecOut \('H nonce=' \+ \$N \+ ' busy=1'\); OssecFlush; exit 0/);
  const body = ps1.slice(ps1.indexOf('$mx = $null'));
  const seq = emitSequence(body, 'windows');
  const groups = [...new Set(seq.filter((x) => !x.flush).map((x) => x.group))];
  for (const id of SCR.scriptCheckIds('windows')) assert.ok(groups.includes(/^W-AC-0[35]$/.test(id) ? 'W-AC-03/05' : id), `${id} 를 내보내는 줄을 찾지 못함`);
  assertFlushedPerGroup(seq, 'Windows');
  assert.doesNotMatch(ps1.slice(ps1.indexOf('} finally {', ps1.indexOf("OssecOut 'END'"))), /OssecFlush/, '끝(finally)에서 남은 줄을 내보내지 않는다');
});

/** 실제 Linux 스크립트를 pam 흉내 폴더로 — 내보내기마다 표지 줄을 끼운 판(instrumented)과 그대로의 판을 함께 돌린다. */
function runLinuxBlocks({ shell = ['sh'], files = {}, dirs = [], links = {}, pre = [] }) {
  const d = fs.mkdtempSync(path.join(pamTmpBase(), 'ossec-dbg10r-'));
  try {
    for (const rel of dirs) fs.mkdirSync(path.join(d, rel), { recursive: true });
    for (const [rel, body] of Object.entries(files)) { const f = path.join(d, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body.split('@D@').join(d)); }
    for (const [rel, to] of Object.entries(links)) { const f = path.join(d, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.symlinkSync(to.split('@D@').join(d), f); }
    let s = SCR.buildLinuxScript({ nonce: NONCE });
    s = s.replace('L=/run/portal-ossec.lock', `L=${d}/root-ossec.lock`);
    s = s.split('/etc/pam.d').join(path.join(d, 'pamd')).split('/etc/security/faillock.conf').join(path.join(d, 'faillock.conf'));
    const marked = s.replace(`fl() { if [ -n "$Q" ]; then printf '%s' "$Q"; Q=""; fi; }`, `fl() { if [ -n "$Q" ]; then printf '%s' "$Q"; printf 'OSSEC1 #FL\\n'; Q=""; fi; }`);
    assert.notEqual(marked, s, 'fl 줄을 찾지 못함');
    const run = (text) => { const f = path.join(d, 's.sh'); fs.writeFileSync(f, text); const r = spawnSync(pre.length ? pre[0] : shell[0], [...(pre.length ? [...pre.slice(1), ...shell] : shell.slice(1)), f], { encoding: 'utf8', env: { ...process.env, HOME: d }, timeout: 120_000 }); return { out: String(r.stdout || ''), err: String(r.stderr || '') }; };
    const plain = run(s); const inst = run(marked);
    const blocks = inst.out.split('OSSEC1 #FL\n');
    const last = blocks.pop();
    assert.equal(last, '', '마지막 덩어리 뒤에 내보내지 않은 줄이 없다');
    return { plain: plain.out, err: plain.err, blocks, rejoined: blocks.join('') };
  } finally { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
}
const judgeLinux = (text) => new Map(JDG.judgeTarget(PAR.parseOutput(text, { os: 'linux', nonce: NONCE }), { os: 'linux', now: Date.UTC(2026, 11, 7, 12, 0) }).map((x) => [x.id, x]));
const F = 'auth required pam_faillock.so preauth silent';
const PAM_CASES = {
  'deny=0(PAM 줄 · 실패)': { 'pamd/system-auth': `${F} deny=0\n`, 'pamd/password-auth': `${F} deny=0\n`, 'pamd/sshd': 'auth substack password-auth\n', 'pamd/login': 'auth substack system-auth\n' },
  '잠금 없는 스택(nolock)': { 'pamd/system-auth': `${F} deny=5\n`, 'pamd/sshd': 'auth sufficient pam_unix.so\n', 'pamd/login': 'auth substack system-auth\n' },
  '사슬 못 읽음(폴더)': { 'pamd/system-auth': `${F} deny=5\n`, 'pamd/sshd': 'auth include gone\n', 'pamd/login': 'auth substack system-auth\n' },
  'faillock.conf deny=0': { 'pamd/system-auth': `${F}\n`, 'pamd/sshd': 'auth substack system-auth\n', 'faillock.conf': 'deny = 0\n' },
  'faillock.conf 못 읽음': { 'pamd/system-auth': `${F}\n`, 'pamd/sshd': 'auth substack system-auth\n', 'faillock.conf': 'deny = 20 attempts\n' },
};
const SHELLS = [['dash', ['sh']], ['bash --posix', ['bash', '--posix']]];
const hasBash = spawnSync('bash', ['--version']).status === 0;

test('D1 덩어리 경계 전수 — 실제 dash · bash --posix 출력을 내보낸 덩어리마다 잘라 판정: 온전한 판정이 실패 · 못 읽음인 항목이 통과 · 해당 없음이 되는 자리 0 · 덩어리 하나 = 항목(무리) 하나', { skip: process.platform !== 'linux' }, () => {
  let cuts = 0;
  for (const [label, shell] of SHELLS) {
    if (shell[0] === 'bash' && !hasBash) { if (process.env.CI) assert.fail('CI 에 bash 없음'); continue; }
    for (const [name, files] of Object.entries(PAM_CASES)) {
      const r = runLinuxBlocks({ shell, files, dirs: name.includes('폴더') ? ['pamd/gone'] : [] });
      // 두 번 돌린 실제 스크립트는 이 기계의 값을 읽는다 — pid · 시각과 함께 **열린 포트**(L-SV-01 listen · bad — ss)도 두 실행 사이에 바뀔 수 있다
      // (CI 에서 같은 기계의 다른 시험이 포트를 열고 닫아 listen 5 · 4 로 갈렸다 — v3.87.4 PR CI). 그 값만 가리고 줄의 꼴 · 차례는 그대로 견준다.
      const norm = (x) => x.replace(/ pid=\d+ /, ' pid=N ').replace(/(V L-PT-01 (?:now|last) )\d+/g, '$1T').replace(/^(OSSEC1 V L-SV-01 (?:listen|bad) ).*$/gm, '$1X');
      assert.equal(norm(r.rejoined), norm(r.plain), `${label} · ${name}: 표지를 뺀 출력이 그대로의 출력과 같다(pid · 시각 · 열린 포트 값 빼고)`);
      // 온전한 판정은 덩어리를 자른 **같은 실행**(표지 판을 다시 이은 것)에서 — 다른 실행이면 이 기계의 포트 값이 달라 견줌이 어긋난다
      const full = judgeLinux(r.rejoined);
      assert.ok(['fail', 'unread'].includes(full.get('L-AC-03')?.result), `${label} · ${name}: 이 장면은 실패 · 못 읽음이어야(${full.get('L-AC-03')?.result} ${full.get('L-AC-03')?.observed})`);
      for (const b of r.blocks) {
        const ids = new Set(b.split('\n').filter(Boolean).map((l) => (/^OSSEC1 (?:V|E|N) ([LW]-[A-Z]{2,3}-\d{2})/.exec(l)?.[1] || (/^OSSEC1 (H|END)\b/.exec(l)?.[1]) || '?').replace(/^L-SSH-0[12]$/, 'L-SSH')));
        assert.equal(ids.size, 1, `${label} · ${name}: 덩어리 하나에 항목 여럿 ${[...ids]}`);
      }
      for (let k = 1; k < r.blocks.length; k++) {
        const part = judgeLinux(r.blocks.slice(0, k).join(''));
        cuts += 1;
        for (const [id, f] of full) {
          const p = part.get(id);
          if ((f.result === 'fail' || f.result === 'unread') && (p?.result === 'pass' || p?.result === 'na')) assert.fail(`${label} · ${name}: 덩어리 ${k} 뒤에서 끊기면 ${id} ${f.result} → ${p.result}(${p.observed})`);
        }
      }
    }
  }
  assert.ok(cuts > 40, `자른 자리 ${cuts}`);
});

test('D1 쓰기 — strace 로 본 표준 출력 write 중 OSSEC1 를 실은 것의 수 = 내보낸 덩어리 수(dash · bash --posix)', { skip: process.platform !== 'linux' || (!hasCmd('strace') && 'strace 없음(보조 시험 — 구조 · 덩어리 시험이 주 고정)') }, () => {
  for (const [label, shell] of SHELLS) {
    if (shell[0] === 'bash' && !hasBash) continue;
    const d = fs.mkdtempSync(path.join(pamTmpBase(), 'ossec-dbg10r-st-'));
    try {
      const files = PAM_CASES['deny=0(PAM 줄 · 실패)'];
      for (const [rel, body] of Object.entries(files)) { const f = path.join(d, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); }
      let s = SCR.buildLinuxScript({ nonce: NONCE }).replace('L=/run/portal-ossec.lock', `L=${d}/root-ossec.lock`);
      s = s.split('/etc/pam.d').join(path.join(d, 'pamd')).split('/etc/security/faillock.conf').join(path.join(d, 'faillock.conf'));
      fs.writeFileSync(path.join(d, 's.sh'), s);
      const outF = path.join(d, 'out'); const stF = path.join(d, 'st');
      const r = spawnSync('sh', ['-c', `strace -f -e trace=write -e signal=none -o '${stF}' ${shell.join(' ')} '${path.join(d, 's.sh')}' > '${outF}' 2>/dev/null`], { encoding: 'utf8', env: { ...process.env, HOME: d }, timeout: 120_000 });
      if (r.status !== 0 && !fs.existsSync(stF)) { assert.fail(`strace 실행 실패: ${r.stderr}`); }
      const writes = fs.readFileSync(stF, 'utf8').split('\n').filter((l) => /write\(1, "OSSEC1 /.test(l));
      const blocks = runLinuxBlocks({ shell, files }).blocks.length;
      assert.equal(writes.length, blocks, `${label}: write ${writes.length} · 덩어리 ${blocks}`);
    } finally { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
  }
});

/* ══════════════════ 남긴 것 4(사용자 결정 '고칠 수 있음') — 사슬 걷기는 awk system() 에 기대지 않음 ══════════════════ */
const judge03 = (out) => judgeLinux(out).get('L-AC-03');
test('13 — 사슬 걷기: 셸이 만든 보통 파일 목록만 읽음 · 절대 경로 include(목록 폴더 안 · 그 파일들이 이름 붙인 한 단계) · 폴더 · 매달린 링크 · 점 파일 · 둘째 단계 절대 경로는 못 읽음 · 링크(보통 파일로) 읽음', { skip: process.platform !== 'linux' }, () => {
  for (const [label, shell] of SHELLS) {
    if (shell[0] === 'bash' && !hasBash) continue;
    const run = (o) => judge03(runLinuxBlocks({ shell, ...o }).plain);
    const base = { 'pamd/system-auth': `${F} deny=5\n`, 'pamd/login': 'auth substack system-auth\n' };
    assert.equal(run({ files: { ...base, 'pamd/sshd': 'auth include @D@/pamd/lk\n', 'pamd/lk': `${F} deny=5\n` } }).result, 'pass', `${label}: 목록 폴더 안 절대 경로`);
    assert.equal(run({ files: { ...base, 'pamd/sshd': 'auth include @D@/ext/lk\n', 'ext/lk': `${F} deny=5\n` } }).result, 'pass', `${label}: pam 파일이 이름 붙인 바깥 절대 경로(한 단계)`);
    assert.equal(run({ files: { ...base, 'pamd/sshd': 'auth include @D@/ext/a\n', 'ext/a': 'auth include @D@/ext/b\n', 'ext/b': `${F} deny=5\n` } }).result, 'unread', `${label}: 둘째 단계 바깥 절대 경로는 목록에 없음 — 못 읽음`);
    assert.equal(run({ files: { ...base, 'pamd/sshd': 'auth include sub\n' }, dirs: ['pamd/sub'] }).result, 'unread', `${label}: 폴더`);
    assert.equal(run({ files: { ...base, 'pamd/sshd': 'auth include .hid\n', 'pamd/.hid': `${F} deny=5\n` } }).result, 'unread', `${label}: 점 파일(목록 밖)`);
    assert.equal(run({ files: { ...base, 'pamd/sshd': 'auth include ln\n', 'real/lk': `${F} deny=5\n` }, links: { 'pamd/ln': '@D@/real/lk' } }).result, 'pass', `${label}: 보통 파일로 가는 링크`);
    assert.equal(run({ files: { ...base, 'pamd/sshd': 'auth include ln\n' }, links: { 'pamd/ln': '@D@/nowhere' } }).result, 'unread', `${label}: 매달린 링크`);
  }
});

test('13 — SIGCHLD 를 무시한 채 띄워져도(env --ignore-signal=CHLD) bash · bash --posix · dash 의 사슬은 정상(이 기계의 awk 가 system() -1 이어도)', { skip: process.platform !== 'linux' || needTool(spawnSync('env', ['--ignore-signal=CHLD', 'true']).status !== 0 && 'env --ignore-signal 없음(coreutils 8.31 아래)') }, (t) => {
  const probe = spawnSync('env', ['--ignore-signal=CHLD', 'bash', '-c', 'awk \'BEGIN { print system("true") }\''], { encoding: 'utf8' });
  t.diagnostic(`SIGCHLD 무시 아래 awk system("true") = ${String(probe.stdout || '').trim() || '(출력 없음)'}`);
  const files = { 'pamd/sshd': 'auth substack password-auth\n', 'pamd/password-auth': `${F} deny=5\n`, 'pamd/login': 'auth include system-auth\n', 'pamd/system-auth': `${F} deny=5\n` };
  for (const sh of [['bash'], ['bash', '--posix'], ['dash']]) {
    if (spawnSync(sh[0], ['-c', 'true']).status !== 0) { if (process.env.CI) assert.fail(`CI 에 ${sh[0]} 없음`); continue; }
    const it = judge03(runLinuxBlocks({ shell: sh, files, pre: ['env', '--ignore-signal=CHLD'] }).plain);
    assert.equal(it.result, 'pass', `${sh.join(' ')}: ${it.result} ${it.observed}`);
  }
});

/* ══════════════════ L4 — Windows 실행 파일 절대 경로 · 작업 폴더 ══════════════════ */
test('L4 — .bat 는 %SystemRoot% 의 powershell.exe 를 절대 경로로 · ps1 의 Start-Process 는 이름만 쓰지 않음 · 실행기는 Windows 에 작업 폴더 System32', () => {
  const w = SCR.buildWindowsScript({ nonce: NONCE });
  assert.match(w.bat, /^@echo off\r\n"%SystemRoot%\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe" -NoProfile /);
  assert.doesNotMatch(w.bat, /(?:^|\n)powershell\.exe/);
  assert.doesNotMatch(w.ps1, /-FilePath '(?:powershell|secedit)\.exe'/i);
  assert.match(w.ps1, /Join-Path \$env:windir 'System32\\WindowsPowerShell\\v1\.0\\powershell\.exe'/);
  assert.match(w.ps1, /-FilePath \(Join-Path \$env:windir 'System32\\secedit\.exe'\)/);
  assert.equal(RUN.WIN_WORKDIR, 'C:\\Windows\\System32');
  assert.ok(!/[^\x20-\x7e\r\n]/.test(w.ps1 + w.bat), 'ASCII 만');
});

/* ══════════════════ guestops — 관리자 참조(L5) · 작업 폴더(L4) · 세션 끊김(D4) · 오류 갈래(L2) ══════════════════ */
/** 가짜 게스트 작업 클라이언트 — callRaw(작업 이름 → 처리) · 파일 전송은 이 시험의 HTTP 흉내. */
async function guestFake() {
  const files = new Map(); const st = { puts: 0, gets: 0, put500: false, get404: false };
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); const k = u.searchParams.get('k') || '';
    if (req.method === 'PUT') { const ch = []; req.on('data', (d) => ch.push(d)); req.on('end', () => { st.puts += 1; if (st.put500) { res.writeHead(500); res.end(); return; } files.set(k, Buffer.concat(ch).toString()); res.writeHead(200); res.end(); }); return; }
    st.gets += 1;
    if (st.get404 || !files.has(k)) { res.writeHead(404); res.end('no file'); return; }
    res.writeHead(200); res.end(files.get(k));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const mk = ({ onCall = null, size = null } = {}) => {
    const calls = []; const xmls = [];
    const c = {
      vc: { host: `http://127.0.0.1:${port}` }, sc: { guestOperationsManager: 'gom' }, holdLogout() {},
      async retrieveObjectProps() { calls.push('RetrieveProperties'); return [{ props: { processManager: 'pm', fileManager: 'fm', authManager: 'am' } }]; },
      async callRaw(xml) {
        const op = /<(\w+) xmlns="urn:vim25"/.exec(xml)?.[1] || ''; calls.push(op); xmls.push(xml);
        const special = onCall ? await onCall(op, xml) : undefined;
        if (special !== undefined) return special;
        const tag = (t) => new RegExp(`<${t}>([^<]*)</${t}>`).exec(xml)?.[1] || '';
        if (op === 'InitiateFileTransferToGuest') return `<returnval>http://127.0.0.1:${port}/up?k=${encodeURIComponent(tag('guestFilePath'))}</returnval>`;
        if (op === 'StartProgramInGuest') { const out = /1&gt;&quot;([^&]+)&quot;/.exec(xml)?.[1] || /1&gt;(\/tmp\/[^ ]+\/cmd\.out)/.exec(xml)?.[1] || ''; if (out) files.set(out, 'OSSEC1 H x\n'); return '<returnval>4242</returnval>'; }
        if (op === 'ListProcessesInGuest') return '<returnval><pid>4242</pid><endTime>x</endTime><exitCode>0</exitCode></returnval>';
        if (op === 'InitiateFileTransferFromGuest') { const p = tag('guestFilePath'); return `<returnval><url>http://127.0.0.1:${port}/down?k=${encodeURIComponent(p)}</url><size>${size ?? Buffer.byteLength(files.get(p) || '')}</size></returnval>`; }
        return `<${op}Response/>`;
      },
    };
    return { c, calls, xmls };
  };
  return { mk, st, close: () => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }) };
}
const MGR = { processManager: 'pm', fileManager: 'fm', authManager: 'am' };
const SL = () => Object.assign(new Error('SOAP 500: The session is not authenticated.'), { fault: 'NotAuthenticated' });

test('L5 · L4 — runGuestScript: 넘긴 관리자 참조면 조회하지 않음(꼴이 틀리면 조회) · workDir 은 GuestProgramSpec.workingDirectory(넘긴 호출만 · 꼴 검사) · guestManagerRefs 는 실패면 null', async () => {
  const g = await guestFake();
  try {
    const a = g.mk();
    const r = await GOPS.runGuestScript(a.c, 'vm-1', { username: 'u', password: 'p' }, '@echo off\r\n', { isWindows: true, managers: MGR, workDir: 'C:\\Windows\\System32', timeoutMs: 3000, pollMs: 50, blockedAsResult: true });
    assert.equal(a.calls.includes('RetrieveProperties'), false, '관리자 조회 없음');
    const start = a.xmls.find((x) => x.includes('<StartProgramInGuest'));
    assert.match(start, /<\/arguments><workingDirectory>C:\\Windows\\System32<\/workingDirectory><\/spec>/);
    assert.ok(r.ended);
    const b = g.mk();
    await GOPS.runGuestScript(b.c, 'vm-1', { username: 'u', password: 'p' }, 'echo\n', { isWindows: false, managers: { processManager: 'pm<x>', fileManager: 'fm' }, timeoutMs: 3000, pollMs: 50, blockedAsResult: true });
    assert.equal(b.calls[0], 'RetrieveProperties', '꼴이 틀린 참조는 쓰지 않고 조회');
    assert.doesNotMatch(b.xmls.find((x) => x.includes('<StartProgramInGuest')), /workingDirectory/, '넘기지 않으면 넣지 않음(다른 도구는 그대로)');
    await assert.rejects(GOPS.runGuestScript(g.mk().c, 'vm-1', { username: 'u', password: 'p' }, 'x', { isWindows: true, managers: MGR, workDir: 'C:\\Win"dows&x' }), /작업 폴더 형식/);
    assert.deepEqual(await GOPS.guestManagerRefs(g.mk().c), MGR);
    assert.equal(await GOPS.guestManagerRefs({ sc: {}, async retrieveObjectProps() { throw SL(); } }), null);
  } finally { await g.close(); }
});

test('D4 · L2 — 세션 끊김(fault NotAuthenticated)은 상태 묻기 · 올리기 · 받기 어디서든 바로 던짐(대상 시한까지 묻지 않음) · 권한 없음 · 전송 실패는 갈래 표지 · 받지 못한 결과는 readFailed', async () => {
  const g = await guestFake();
  try {
    const t0 = Date.now();
    const a = g.mk({ onCall: (op) => { if (op === 'ListProcessesInGuest') throw SL(); } });
    await assert.rejects(GOPS.runGuestScript(a.c, 'vm-1', { username: 'u', password: 'p' }, 'echo\n', { managers: MGR, timeoutMs: 8000, pollMs: 50, blockedAsResult: true }), (e) => GOPS.isVcSessionLost(e) && GOPS.guestErrorKind(e) === 'vc-session');
    assert.ok(Date.now() - t0 < 4000, `바로 던짐(${Date.now() - t0}ms)`);
    for (const [op, fault, kind] of [['InitiateFileTransferToGuest', 'NotAuthenticated', 'vc-session'], ['InitiateFileTransferToGuest', 'NoPermission', 'guest-perm'], ['StartProgramInGuest', 'NoPermission', 'guest-perm'], ['MakeDirectoryInGuest', 'NotAuthenticated', 'vc-session']]) {
      const x = g.mk({ onCall: (o) => { if (o === op) throw Object.assign(new Error(`SOAP 500: ${fault}`), { fault }); } });
      await assert.rejects(GOPS.runGuestScript(x.c, 'vm-1', { username: 'u', password: 'p' }, 'echo\n', { managers: MGR, timeoutMs: 3000, pollMs: 50, blockedAsResult: true }), (e) => GOPS.guestErrorKind(e) === kind && !e.guestAuth, `${op} ${fault}`);
    }
    const y = g.mk({ onCall: (o) => { if (o === 'InitiateFileTransferFromGuest') throw SL(); } });
    await assert.rejects(GOPS.runGuestScript(y.c, 'vm-1', { username: 'u', password: 'p' }, 'echo\n', { managers: MGR, timeoutMs: 3000, pollMs: 50, blockedAsResult: true }), (e) => GOPS.isVcSessionLost(e));
    g.st.put500 = true;
    await assert.rejects(GOPS.runGuestScript(g.mk().c, 'vm-1', { username: 'u', password: 'p' }, 'echo\n', { managers: MGR, timeoutMs: 3000, pollMs: 50, blockedAsResult: true }), (e) => GOPS.guestErrorKind(e) === 'guest-xfer');
    g.st.put500 = false; g.st.get404 = true;
    const r1 = await GOPS.runGuestScript(g.mk().c, 'vm-1', { username: 'u', password: 'p' }, 'echo\n', { managers: MGR, timeoutMs: 3000, pollMs: 50, blockedAsResult: true });
    assert.equal(r1.stdout, ''); assert.equal(r1.readFailed?.transfer, true, '크기가 있는데 받지 못함 — 전송 실패');
    const r0 = await GOPS.runGuestScript(g.mk({ size: 0 }).c, 'vm-1', { username: 'u', password: 'p' }, 'echo\n', { managers: MGR, timeoutMs: 3000, pollMs: 50, blockedAsResult: true });
    assert.equal(r0.readFailed?.transfer, false, '크기 0 의 404 는 빈 파일일 수 있음 — 전송 실패로 단정하지 않음');
    assert.equal(GOPS.guestErrorKind(new Error('Permission to perform this operation was denied.')), 'guest-perm');
    assert.equal(GOPS.guestErrorKind(new Error('The session is not authenticated.')), 'error', '문구만으로는 세션 끊김으로 보지 않음(fault 타입만)');
    assert.equal(GOPS.guestErrorKind(new Error('GuestOperationsUnavailable')), 'tools');
  } finally { await g.close(); }
});

/* ══════════════════ 실행기 — 가짜 의존 ══════════════════ */
const vcStat = { logins: {}, logouts: {}, mgr: 0 };
class FakeVc {
  constructor(vc) { this.vc = vc; this.alive = false; this.held = new Set(); }
  async login() {
    // 차례를 시험이 정한다 — waitFor 가 참이 될 때까지(5초 안) 로그인을 미룬다
    if (typeof this.vc.waitFor === 'function') for (let i = 0; i < 1000 && !this.vc.waitFor(); i++) await sleep(5);
    if (this.vc.loginFail) throw Object.assign(new Error('incorrect user name or password'), { authFailed: true });
    this.alive = true; vcStat.logins[this.vc.id] = (vcStat.logins[this.vc.id] || 0) + 1;
  }
  async retrieveObjectProps() { vcStat.mgr += 1; return [{ props: { ...MGR } }]; }
  holdLogout(p) { const h = Promise.resolve(p).then(() => {}, () => {}); this.held.add(h); h.then(() => this.held.delete(h)); return p; }
  async logout() { await Promise.allSettled([...this.held]); if (this.alive) vcStat.logouts[this.vc.id] = (vcStat.logouts[this.vc.id] || 0) + 1; this.alive = false; }
}
FakeVc.prototype.sc = { guestOperationsManager: 'gom' };
const resetVc = () => { vcStat.logins = {}; vcStat.logouts = {}; vcStat.mgr = 0; };
/** vCenter 여럿 · 계정은 vCenter 마다(acct 함수) · guest(c, 이름, 계정, 글, 옵션) 가 결과를 정한다(기본 통과). 섞기 없음(이름순). */
function harness({ tag, vcs, acct = () => 'a', guest = null, validate = null }) {
  const VCS = vcs.map(([id, n, o]) => ({ id: `${tag}${id}`, host: 'x', name: `${tag}${id}`, n, ...(o || {}) }));
  const vms = []; for (const v of VCS) for (let i = 0; i < v.n; i++) vms.push(vmOf(v.id, `${v.id}-${String(i).padStart(3, '0')}`));
  const st = { calls: 0, rej: 0, ok: 0, rejBy: {}, okBy: {}, callsBy: {}, checks: 0, order: [], opts: [], validateOpts: [] };
  const nameOf = (m) => String(m).split(':').pop();
  const vcOfName = (nm) => nm.slice(0, nm.lastIndexOf('-'));
  let reg = VCS;
  const deps = {
    isMockMode: () => false, resolveVmCreds, gpuGuestSettingsLoadError: () => null, random: () => 0.999999, VimSoapClient: FakeVc,
    loadVcenterConfig: () => ({ vcenters: reg }), getSnapshot: () => ({ vcenters: VCS.map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms }),
    loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(VCS.map((v) => [v.id, { username: `scan-${tag}${acct(v.id.slice(tag.length))}`, password: 'pw' }])) }),
    async validateGuestCreds(c, m, cr, o) { st.checks += 1; st.validateOpts.push(o); if (validate) return validate(c, nameOf(m), cr); return true; },
    async runGuestScript(c, m, cr, text, o) {
      const nm = nameOf(m); const vc = vcOfName(nm); st.calls += 1; st.order.push(nm); st.opts.push(o); st.callsBy[vc] = (st.callsBy[vc] || 0) + 1;
      try {
        const r = guest ? await guest(c, nm, cr, text, o, st) : undefined;
        if (r !== undefined) return r;
      } catch (e) { if (e?.guestAuth) { st.rej += 1; st.rejBy[vc] = (st.rejBy[vc] || 0) + 1; } throw e; }
      st.ok += 1; st.okBy[vc] = (st.okBy[vc] || 0) + 1;
      return { ok: true, ended: true, exitCode: 0, stdout: okOut(nonceOf(text)), stderr: '' };
    },
  };
  const credsOf = (id) => deps.loadGpuGuestSettings().vcenters[id];
  const recOf = (id) => gpuAuthGuard.peekAuthStop(guestAccountStopDev(id, credsOf(id)));
  const reset = () => { for (const k of Object.keys(st)) st[k] = Array.isArray(st[k]) ? [] : typeof st[k] === 'object' ? {} : 0; };
  return { VCS, vms, st, deps, recOf, credsOf, reset, id: (k) => `${tag}${k}`, setReg: (r) => { reg = r; } };
}

test('C1 — VC_PARALLEL 은 config.js 의 RUN_VC_PARALLEL 하나(서비스 연결 상한 계산과 같은 값)', () => {
  assert.equal(RUN.VC_PARALLEL, CFGM.RUN_VC_PARALLEL);
  // 값이 우연히 같은 것(따로 박은 4)이 아니라 그 이름을 가져다 쓴다
  assert.match(fs.readFileSync(new URL('../src/ossec/runner.js', import.meta.url), 'utf8'), /\nexport const VC_PARALLEL = RUN_VC_PARALLEL;\n/);
  assert.ok(Number.isSafeInteger(RUN.VC_PARALLEL) && RUN.VC_PARALLEL >= 1);
});

test('L5 — vCenter 를 시작할 때 관리자 참조를 한 번 얻어 게스트 작업 · 확인 호출(authManager)에 넘김', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  const h = harness({ tag: 'l5-', vcs: [['A', 8]], guest: (c, nm) => { if (/-00[3-5]$/.test(nm)) throw authE(); } });
  RUN._setRunnerDepsForTest({ ...h.deps, guestManagerRefs: GOPS.guestManagerRefs });
  await runOnce({ trigger: 'schedule' });
  assert.equal(vcStat.mgr, 1, `관리자 조회는 vCenter 마다 한 번(${vcStat.mgr})`);
  assert.ok(h.st.opts.every((o) => o?.managers?.processManager === 'pm'), '게스트 작업마다 참조를 넘김');
  assert.ok(h.st.checks >= 1, '통했던 VM 으로 확인');
  assert.deepEqual(h.st.validateOpts[0], { authManager: 'am' }, '확인 호출에 authManager');
  // L4: Windows 대상의 게스트 작업에는 작업 폴더 System32 · Linux 에는 넣지 않음
  gpuAuthGuard._resetForTest(); resetVc();
  const hw = harness({ tag: 'l4w-', vcs: [['A', 2]] });
  hw.vms.push(vmOf(hw.id('A'), `${hw.id('A')}-w00`, { guestOS: 'Microsoft Windows Server 2019' }));
  RUN._setRunnerDepsForTest({ ...hw.deps, guestManagerRefs: GOPS.guestManagerRefs, loadGpuGuestSettings: () => ({ vcenters: { [hw.id('A')]: { username: 'lnx', password: 'p', winUsername: 'win', winPassword: 'p' } } }) });
  await runOnce({ trigger: 'manual' });
  const wo = hw.st.opts.filter((o) => o.isWindows); const lo = hw.st.opts.filter((o) => !o.isWindows);
  assert.equal(wo.length, 1); assert.equal(wo[0].workDir, 'C:\\Windows\\System32');
  assert.equal(lo.length, 2); assert.ok(lo.every((o) => o.workDir === undefined), 'Linux 는 작업 폴더를 넘기지 않음');
  await setCfg({ conc: 4, enabled: false });
});

test('D4 — 세션 끊김: 그 vCenter 에 한 번만 다시 로그인 · 끊긴 대상은 결과를 넣지 않음(다시 돌리지 않음) · 새 세션으로 남은 대상을 돎 · 다시 끊기면 남은 대상은 시작하지 않음 · 노트 · 다음 회차에 앞으로 · vCenter 인증 정지면 다시 로그인하지 않음', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1 });
  gpuAuthGuard._resetForTest(); resetVc();
  // ⓐ 다시 로그인이 통함 — 다섯째 대상에서 첫 세션이 죽는다
  let dead = new Set(); let n = 0;
  const h = harness({ tag: 'd4a-', vcs: [['A', 12]], guest: (c) => { n += 1; if (n === 5) dead.add(c); if (dead.has(c)) throw SL(); } });
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce();
  assert.equal(vcStat.logins[h.id('A')], 2, '한 번 다시 로그인');
  assert.equal(h.st.ok, 11, '끊긴 대상 하나만 빠지고 나머지는 새 세션으로');
  assert.equal((await rowsOf('d4a-')).length, 11, '끊긴 대상에는 결과를 넣지 않음(지난 결과 유지)');
  assert.match(await lastNote(), /vCenter 세션이 끊겨 1곳에서 대상 1개를 돌지 못함/);
  // ⓑ 다시 로그인한 세션도 죽음 — 그 vCenter 의 남은 대상은 시작하지 않는다(다시 로그인은 한 번뿐)
  resetVc(); dead = new Set(); n = 0;
  const h2 = harness({ tag: 'd4b-', vcs: [['A', 12], ['B', 3]], guest: (c, nm) => { if (!nm.startsWith('d4b-A')) return undefined; n += 1; if (n === 4 || n === 5) dead.add(c); if (dead.has(c)) throw SL(); return undefined; } });
  RUN._setRunnerDepsForTest(h2.deps);
  await runOnce();
  assert.equal(vcStat.logins[h2.id('A')], 2, '다시 로그인은 한 번뿐');
  assert.equal(h2.st.okBy[h2.id('A')], 3, '처음 세 대만');
  assert.equal(h2.st.callsBy[h2.id('A')], 5, '끊긴 둘 뒤로는 시작하지 않음');
  assert.equal((await rowsOf('d4b-A')).length, 3);
  assert.match(await lastNote(), /vCenter 세션이 끊겨 1곳에서 대상 9개를 돌지 못함\(지난 결과 유지 · 다음 회차에 앞으로\)/);
  // 다음 회차 — 끊긴 vCenter(A)가 앞으로(vCenter 순서는 대상 순서에서 온다 — B 의 대상을 앞에 두어 기본 순서는 B 가 먼저)
  resetVc(); dead = new Set(); n = 100;
  h2.vms.sort((x, y) => (x.vcenterId === h2.id('B') ? 0 : 1) - (y.vcenterId === h2.id('B') ? 0 : 1));
  const order = []; const orig = h2.deps.VimSoapClient;
  RUN._setRunnerDepsForTest({ ...h2.deps, VimSoapClient: class extends orig { async login() { order.push(this.vc.id); return super.login(); } } });
  await runOnce();
  assert.equal(order[0], h2.id('A'), `세션이 끊겨 다 못 돈 vCenter 가 앞: ${order}`);
  // ⓒ vCenter 인증 정지면 다시 로그인하지 않는다(relogin 규칙)
  resetVc(); dead = new Set(); n = 0;
  const h3 = harness({ tag: 'd4c-', vcs: [['A', 6]], guest: (c) => { n += 1; if (n === 2) { dead.add(c); vcAuthGuard.markAuthStopped(h3.VCS[0].id, h3.VCS[0], '시험 — vCenter 인증 정지'); } if (dead.has(c)) throw SL(); } });
  RUN._setRunnerDepsForTest(h3.deps);
  await runOnce();
  assert.equal(vcStat.logins[h3.id('A')], 1, 'vCenter 인증 정지 — 다시 로그인 없음');
  assert.equal(h3.st.calls, 2);
  vcAuthGuard.clearAuthStop(h3.VCS[0].id);
});

test('L1 — 도는 vCenter 가 점검중이 되면(등록부 다시 보기 · 계정 설정과 같은 간격) 새 대상을 시작하지 않고 결과를 넣지 않음 · 노트 · 간격 안에서는 등록부를 다시 읽지 않음', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1 });
  gpuAuthGuard._resetForTest(); resetVc();
  let flipped = false; let readsBefore = 0; let readsAfter = 0; let started = false;
  const h = harness({ tag: 'l1-', vcs: [['A', 10]], guest: (c, nm, cr, text, o, st) => { started = true; if (st.calls === 3) { flipped = true; h.setReg([{ ...h.VCS[0], maintenance: true }]); } } });
  const base = Date.now();
  RUN._setRunnerDepsForTest({ ...h.deps, loadVcenterConfig: () => { if (started && !flipped) readsBefore += 1; if (flipped && h.st.calls === 3) readsAfter += 1; return h.deps.loadVcenterConfig(); } });
  await runOnce({ now: () => base + (flipped ? RUN.GSET_REFRESH_MS + 1000 : 0) });
  assert.equal(h.st.calls, 3, '전환 뒤 새로 시작한 게스트 작업 0');
  assert.equal((await rowsOf('l1-')).length, 3, '시작하지 않은 대상에는 결과를 넣지 않음');
  assert.match(await lastNote(), /회차 도중 점검중 · 위임 · 끔이 된 vCenter 1곳의 대상 7개를 시작하지 않음/);
  assert.equal(readsBefore, 0, '간격 안에서는 대상마다 등록부를 다시 읽지 않음');
  assert.ok(readsAfter >= 1, '간격이 지나면 다시 읽어 점검중을 봄');
});

test('L2 — 게스트 작업 오류의 갈래: 실패 코드(권한 없음 · 파일 전송 실패) · 갈래마다 첫 3건만 로그(이름 60자 · 사유 160자 · 토큰 가림) · 노트 실행 실패 n대(상위 2가지)', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1 });
  gpuAuthGuard._resetForTest(); resetVc();
  const LONG = 'x'.repeat(90);
  const plan = ['perm', 'perm', 'perm', 'perm', 'xfer', 'xfer', 'read', 'err'];
  const h = harness({ tag: 'l2-', vcs: [['A', 8]], guest: (c, nm, cr, text, o, st) => {
    const k = plan[st.calls - 1];
    if (k === 'perm') throw Object.assign(new Error(`SOAP 500: Permission to perform this operation was denied. ${LONG}`), { fault: 'NoPermission' });
    if (k === 'xfer') throw Object.assign(new Error(`스크립트 업로드 실패: 업로드 실패: 10.0.0.9=HTTP403 https://esx/guestFile?id=7&token=SECRETTOKEN ${'y'.repeat(300)}`), { xferFailed: true });
    if (k === 'read') return { ok: true, ended: true, exitCode: 0, stdout: '', stderr: '', readFailed: { transfer: true, error: '파일 다운로드 실패(size=40B): esx=HTTP404' } };
    if (k === 'err') throw new Error('뜻 모를 게스트 오류');
    return undefined;
  } });
  for (const v of h.vms) v.name = `${v.name}-${LONG}`;
  RUN._setRunnerDepsForTest(h.deps);
  const warns = []; const ow = console.warn; console.warn = (...a) => warns.push(a.join(' '));
  try { const r = await RUN.startRun({ actor: 't', trigger: 'manual' }); await r.done; await waitIdle(); } finally { console.warn = ow; }
  const lines = warns.filter((l) => /게스트 작업 실패\(/.test(l));
  assert.equal(lines.filter((l) => /\(권한 없음\)/.test(l)).length, 3, '갈래마다 첫 3건');
  assert.equal(lines.filter((l) => /\(파일 전송 실패\)/.test(l)).length, 3);
  assert.equal(lines.filter((l) => /\(그 밖\)/.test(l)).length, 1);
  for (const l of lines) {
    const m = /— (.*?): (.*)$/.exec(l);
    assert.ok(m && m[1].length <= 60 && m[2].length <= 160, `이름 ≤ 60 · 사유 ≤ 160: ${l.slice(0, 120)}`);
    assert.doesNotMatch(l, /SECRETTOKEN/, '토큰 가림');
  }
  const note = await lastNote();
  assert.match(note, /실행 실패 8대\(권한 없음 4 · 파일 전송 실패 3 — 포탈 로그 \[ossec\]\)/, note);
  const rows = await rowsOf('l2-');
  const want = (code) => FAILURE_TEXT[code] || FAILURE_TEXT.error;   // 화면 글은 서비스(메인이 붙임) — 붙기 전에는 '실행 실패'
  assert.equal(rows.filter((r) => r.reason === want('guest-perm')).length >= 4, true, JSON.stringify(tally(rows)));
});

test('L3 — 정지 기록 파일을 못 읽는 동안: 주기 회차의 VM 단위도 탐침(지문마다 한 대상) — 통하면 전부 돎 · 탐침이 거부되면 나머지는 결과를 넣지 않음(인증 실패라 하지 않음) · 노트', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1, enabled: true });
  const file = gpuAuthGuard._fileForTest();
  gpuAuthGuard._resetForTest();
  fs.mkdirSync(file, { recursive: true });   // EISDIR — 파일은 있는데 못 읽음
  try {
    assert.ok(gpuAuthGuard.unreadable(), '못 읽는 중');
    const h = harness({ tag: 'l3a-', vcs: [['A', 6]] });
    RUN._setRunnerDepsForTest(h.deps);
    await runOnce({ trigger: 'schedule' });
    assert.equal(h.st.ok, 6, '탐침이 통해 전부 돎');
    const h2 = harness({ tag: 'l3b-', vcs: [['A', 6]], acct: () => 'b', guest: () => { throw authE(); } });
    RUN._setRunnerDepsForTest(h2.deps);
    await runOnce({ trigger: 'schedule' });
    assert.equal(h2.st.calls, 1, '탐침 하나만 시도');
    const rows = await rowsOf('l3b-');
    assert.equal(rows.length, 1, `나머지 다섯은 결과를 넣지 않음: ${JSON.stringify(tally(rows))}`);
    assert.match(await lastNote(), /정지 기록 파일을 읽지 못해 결과를 넣지 않은 대상 5개\(지난 결과 유지\)/);
  } finally { fs.rmSync(file, { recursive: true, force: true }); gpuAuthGuard._resetForTest(); await setCfg({ conc: 4, enabled: false }); }
});

/* ══════════════════ 11 — soft 기록은 30분 뒤 첫 주기가 한 번 다시(사용자 결정) · 시도마다 추가 거부 ≤ 3 ══════════════════ */
test('11 — 근거 없음(그 vCenter 만): 30분 안 주기는 건너뜀(vc-nobasis) · 31분 뒤 주기가 한 번 다시 — 계정이 다른 vCenter 에서 열려 있어도(동시 16) 그 vCenter 는 첫 통함까지 하나씩이라 추가 거부 ≤ 3 · 다시 멈추면 표지 · 그다음 주기는 0 · 노트', { timeout: 120_000 }, async (t) => {
  for (const conc of [1, 4, 16]) {
    await setCfg({ conc, enabled: true });
    gpuAuthGuard._resetForTest(); resetVc(); RUN._setRunnerDepsForTest(null);
    const tag = `r11a${conc}-`;
    // A 는 정상(계정이 통해 문이 동시 수로 넓어진다) · B 는 전부 거부이고 A 가 한 번 통한 **뒤에** 로그인한다 — 다시 시도하는 회차에서 B 의 첫 대상들이
    // 넓은 문으로 함께 들어갈 수 있는 차례(그 vCenter 의 한 번에 하나가 없으면 동시 수만큼 거부가 쌓인다 — 변이 R21 · A8 가 이 차례로 잡힌다)
    let okA = false;
    const h = harness({ tag, vcs: [['A', 1], ['B', 30, { waitFor: () => okA }]], guest: async (c, nm) => { if (nm.includes(`${tag}B-`)) { await sleep(5); throw authE(); } await sleep(5); okA = true; } });
    RUN._setRunnerDepsForTest(h.deps);
    const base = Date.now();
    await runOnce({ trigger: 'schedule', now: () => base });
    const B = h.id('B');
    t.diagnostic(`동시 ${conc}: 첫 주기(처음 멈춤 — 다시 시도 아님)의 B 거부 ${h.st.rejBy[B] || 0}(상한 max(3, 동시 수 + 2) — 11회차 R11-L4 정정)`);
    // 11회차 R11-L4: 진단만 있던 상한을 단언으로(acctGate 머리말의 산수 — 연속 2 인 채로 문이 다시 넓어지면 동시 수만큼이 함께 들어간다)
    assert.ok((h.st.rejBy[B] || 0) <= Math.max(ACCT.ACCT_THRESHOLD, conc + 2), `동시 ${conc}: 처음 멈춤 거부 ${h.st.rejBy[B]} ≤ max(3, 동시 수 + 2)`);
    assert.equal(ACCT.acctStopKind(h.recOf(B)), 'vc-only', `동시 ${conc}: 첫 주기 — B 만 근거 없음`);
    assert.equal(ACCT.isRetrySpent(h.recOf(B)), false);
    h.reset(); okA = false; await runOnce({ trigger: 'schedule', now: () => base + 10 * T });
    assert.equal(h.st.callsBy[B] || 0, 0, `동시 ${conc}: 30분 안 주기 B 시도 0`);
    const rows = (await rowsOf(`${tag}B-`)).filter((r) => r.reason === FAILURE_TEXT['vc-nobasis']);
    assert.ok(rows.length >= 30 - 16, `동시 ${conc}: 사유 vc-nobasis ${rows.length}`);
    // 다시 시도하는 회차는 섞는다(씨앗 고정) — 첫 묶음에 아직 VM 정지가 아닌 대상이 섞이게(첫 회차와 같은 차례면 첫 묶음이 전부 VM 정지라 건너뛰어 차례가 가려진다)
    let seed = conc * 7 + 1; const lcg = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    RUN._setRunnerDepsForTest({ ...h.deps, random: lcg });
    h.reset(); okA = false; await runOnce({ trigger: 'schedule', now: () => base + 31 * T });
    RUN._setRunnerDepsForTest(h.deps);
    assert.ok((h.st.rejBy[B] || 0) <= ACCT.ACCT_THRESHOLD, `동시 ${conc}: 한 번 다시의 추가 거부 ${h.st.rejBy[B]} ≤ ${ACCT.ACCT_THRESHOLD}`);
    assert.ok((h.st.rejBy[B] || 0) >= 1, `동시 ${conc}: 한 번 다시 시도는 했다`);
    assert.equal(h.st.okBy[h.id('A')], 1, `동시 ${conc}: A 는 그대로`);
    assert.equal(ACCT.isRetrySpent(h.recOf(B)), true, `동시 ${conc}: 다시 멈춘 기록에 표지(${h.recOf(B)?.reason})`);
    assert.match(await lastNote(), /멈춰 있던 vCenter 1곳을 한 번 다시 시도/);
    h.reset(); okA = false; await runOnce({ trigger: 'schedule', now: () => base + 62 * T });
    assert.equal(h.st.callsBy[B] || 0, 0, `동시 ${conc}: 다시 시도를 쓴 뒤 주기 B 시도 0`);
    h.reset(); okA = false; await runOnce({ trigger: 'schedule', now: () => base + 7 * 24 * 60 * T });
    assert.equal(h.st.callsBy[B] || 0, 0, `동시 ${conc}: 한 주 뒤에도 0(수동 회복)`);
  }
  await setCfg({ conc: 4, enabled: false });
});

test('11 — 기록 갈래별 주기 판단: 확인된 끊김 · 어디서도 안 통함은 다시 시도 없음(auth-stopped) · 판정 못 함은 30분 뒤 한 번(표지가 있으면 acct-unconfirmed 로 건너뜀) · 옛 판 다른 도구의 연속 3회 기록은 판정 못 함으로 읽어 한 번 다시 · 못 읽음 정지는 다시 시도로 세지 않음', () => {
  const now = Date.UTC(2026, 11, 7, 3, 0);
  const rec = (reason, at = now - 31 * T, extra = {}) => ({ since: at, at, attempts: 1, reason, ...extra });
  const V = (r, n = now) => ACCT.periodicVerdict(r, { now: n });
  assert.deepEqual(V(null), { skip: false, kind: null, retry: false, unread: false });
  assert.deepEqual(V(rec(ACCT.acctReason('vc-only', 'x'))), { skip: false, kind: 'vc-only', retry: true, unread: false });
  assert.equal(V(rec(ACCT.acctReason('vc-only', 'x'), now - 29 * T)).skip, true, '30분 안');
  assert.deepEqual(V(rec(ACCT.acctReason('vc-only', 'x', true))), { skip: true, kind: 'vc-only', retry: false, unread: false });
  assert.deepEqual(V(rec(ACCT.acctReason('unconfirmed', 'x'))), { skip: false, kind: 'unconfirmed', retry: true, unread: false });
  assert.deepEqual(V(rec(ACCT.acctReason('unconfirmed', 'x', true))), { skip: true, kind: 'unconfirmed', retry: false, unread: false });
  for (const k of ['confirmed', 'nobasis']) assert.deepEqual(V(rec(ACCT.acctReason(k, 'x'), now - 7 * 24 * 60 * T)), { skip: true, kind: 'account', retry: false, unread: false }, k);
  assert.equal(V(rec('게스트 계정 거부 연속 3회 — 게스트 로그인 실패 — 계정/비밀번호 확인')).kind, 'unconfirmed', '옛 판 OS 판별 · 게스트 조사 기록');
  assert.equal(V(rec('게스트 계정 거부 연속 3회 — x')).retry, true);
  assert.equal(V(rec('알 수 없는 글')).kind, 'account', '모르는 글은 보수적으로 수동 회복');
  assert.deepEqual(V({ since: now, at: now, attempts: 0, unread: true, reason: 'x' }), { skip: true, kind: null, retry: false, unread: true });
  assert.equal(V(rec(ACCT.acctReason('vc-only', 'x'), now + 3600_000)).skip, true, '시계가 뒤로 가도(기록이 미래) 다시 시도하지 않음');
  // 사유 글 — 표지는 머리 바로 뒤(200자 자르기에 잘리지 않음) · 옛 판의 확인된 끊김 · 어디서도 안 통함 글과 머리가 같다
  assert.ok(ACCT.acctReason('vc-only', 'z'.repeat(500), true).slice(0, 200).includes(ACCT.RETRY_SPENT_MARK));
  assert.ok(ACCT.acctReason('confirmed', 'm').startsWith('게스트 계정 거부 연속 3회 · 이 회차에 통했던 VM 으로 확인해도 거부 — '));
  assert.ok(ACCT.acctReason('nobasis', 'm').startsWith('게스트 계정 거부 — 이 회차에 어디서도 통하지 않음(vCenter 둘 이상) — '));
  assert.equal(ACCT.isVcOnlyStop(rec(ACCT.acctReason('vc-only', 'x', true))), true, '표지가 있어도 근거 없음');
  assert.equal(ACCT.isUnconfirmedStop(rec(ACCT.acctReason('unconfirmed', 'x', true))), true);
});

test('11 — 실행기의 갈래별 건너뜀 사유: 표지 단 판정 못 함 → acct-unconfirmed · 확인된 끊김 → auth-stopped(한 주 뒤에도) · 옛 판 다른 도구 기록(40분 전) → 한 번 다시 돌아 통하면 지움', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 4, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  const h = harness({ tag: 'r11k-', vcs: [['U', 4], ['C', 4], ['L', 4]], acct: (k) => k });
  RUN._setRunnerDepsForTest(h.deps);
  const mark = (k, reason) => { const ad = guestAccountStopDev(h.id(k), h.credsOf(h.id(k))); gpuAuthGuard.markAuthStopped(ad.id, ad, reason); };
  mark('U', ACCT.acctReason('unconfirmed', '시험', true));
  mark('C', ACCT.acctReason('confirmed', '시험'));
  mark('L', '게스트 계정 거부 연속 3회 — 게스트 로그인 실패 — 계정/비밀번호 확인');
  const base = Date.now();
  await runOnce({ trigger: 'schedule', now: () => base + 7 * 24 * 60 * T });
  const rowsU = await rowsOf(h.id('U')); const rowsC = await rowsOf(h.id('C'));
  // 11회차 C6(계약): 표지 단 기록은 실패 코드 acct-unconfirmed-spent(글은 S 그룹 FAILURE_TEXT — 합치기 전 판에는 없어 서비스가 '실행 실패' 로 둔다) · 노트로 실행기 쪽 갈래를 함께 본다.
  //   예전 기대(acct-unconfirmed)의 글은 '30분 뒤 첫 주기 점검이 한 번 다시' 를 말해 표지 뒤에는 사실이 아니었다(반증 11회차 R11-M1 덧붙임 · L6)
  assert.equal(rowsU.filter((r) => r.reason === (FAILURE_TEXT['acct-unconfirmed-spent'] || FAILURE_TEXT.error)).length, 4, JSON.stringify(tally(rowsU)));
  assert.match(await lastNote(), /다시 시도해도 거부된 정지 기록으로 건너뛴 대상 4개/);
  assert.equal(rowsC.filter((r) => r.reason === FAILURE_TEXT['auth-stopped']).length, 4, JSON.stringify(tally(rowsC)));
  assert.equal(h.st.okBy[h.id('L')], 4, '옛 판 기록 — 한 번 다시 돌아 통함');
  assert.equal(h.recOf(h.id('L')), null, '통해서 지움');
  assert.equal(h.st.callsBy[h.id('U')] || 0, 0); assert.equal(h.st.callsBy[h.id('C')] || 0, 0);
  await setCfg({ conc: 4, enabled: false });
});

test('11 — 확인된 끊김을 낮추지 않음: 수동(식힘 지난 뒤)이 그 vCenter 에서 다시 근거 없음으로 멈춰도 기록은 확인된 끊김 그대로(시각만 새로) · 같은 실행 안의 두 번째 soft 쓰기는 다시 시도로 세지 않음', async () => {
  gpuAuthGuard._resetForTest();
  const book = new Map();
  const guard = {
    markAuthStopped(id, dev, reason) { const p = book.get(id); const r = { since: p?.since ?? 1, at: Date.now(), attempts: (p?.attempts || 0) + 1, reason }; book.set(id, r); return r; },
    clearAuthStop(id) { return book.delete(id); }, peekAuthStop(dev) { return book.get(dev.id) || null; }, authStopFor(dev) { return book.get(dev.id) || null; }, unreadable: () => null,
  };
  const stopDev = (vcId, cr) => ({ id: `acct|${vcId}|${cr.username}`, username: cr.username, password: cr.password });
  const cr = { username: 'svc', password: 'pw' };
  guard.markAuthStopped('acct|B|svc', cr, ACCT.acctReason('confirmed', '앞선 확인'));
  const run = ACCT.createAcctRun({ concurrency: 4, guard, stopDev, validate: async () => true });
  const g = run.gateOf(cr);
  for (let i = 0; i < 3; i++) { const rel = await run.acquire(g, 'B'); run.begin(g, 'B', cr); await run.reject(g, 'B', 'x'); await run.end(g, 'B'); rel(); }
  assert.equal(ACCT.acctStopKind(book.get('acct|B|svc')), 'account', `낮추지 않음: ${book.get('acct|B|svc').reason}`);
  // 같은 실행 안: 근거 없음(첫 쓰기) 뒤 판정 못 함(같은 id) — 다시 시도 표지를 달지 않는다
  book.clear();
  const run2 = ACCT.createAcctRun({ concurrency: 4, guard, stopDev, validate: async () => { throw new Error('일시 오류'); }, sessionOf: () => ({}) });
  const g2 = run2.gateOf(cr);
  { const rel = await run2.acquire(g2, 'A'); const s0 = run2.begin(g2, 'A', cr); run2.succeed(g2, 'A', s0, cr, { vcId: 'A', moref: 'm', creds: cr }); await run2.end(g2, 'A'); rel(); }
  for (let i = 0; i < 3; i++) { const rel = await run2.acquire(g2, 'B'); run2.begin(g2, 'B', cr); await run2.reject(g2, 'B', 'x'); await run2.end(g2, 'B'); rel(); }
  const rb = book.get('acct|B|svc');
  assert.ok(rb && !ACCT.isRetrySpent(rb), `같은 실행의 두 번째 쓰기 — 표지 없음: ${rb?.reason}`);
});

test('11 — 한 번에 하나(probation)의 수명: 다시 시도로 들어간 vCenter 는 둘째 대상이 첫 대상이 끝날 때까지 기다림 · 그 vCenter 에서 통하면 열림(동시 수로) · 다른 vCenter 는 영향 없음 · 다시 멈추면 열림(기다리던 대상은 멈춤을 봄)', async () => {
  ACCT._resetAcctMemoryForTest();   // 12회차: 장부가 포탈 전체 하나라 앞 시험이 같은 계정(svc/pw)에 남긴 상태를 비운다
  const book = new Map();
  const at = Date.now() - 31 * T;
  const guard = {
    markAuthStopped(id, dev, reason) { const p = book.get(id); const rr = { since: p?.since ?? at, at: Date.now(), attempts: (p?.attempts || 0) + 1, reason }; book.set(id, rr); return rr; },
    clearAuthStop(id) { return book.delete(id); }, peekAuthStop(dev) { return book.get(dev.id) || null; }, authStopFor(dev) { return book.get(dev.id) || null; }, unreadable: () => null,
  };
  const stopDev = (vcId, cr) => ({ id: `acct|${vcId}|${cr.username}`, username: cr.username, password: cr.password });
  const cr = { username: 'svc', password: 'pw' };
  book.set('acct|B|svc', { since: at, at, attempts: 1, reason: ACCT.acctReason('vc-only', '앞선 정지') });
  const run = ACCT.createAcctRun({ concurrency: 4, guard, stopDev, validate: async () => true });
  assert.equal(run.periodic('B', cr).retry, true);
  assert.equal(run.periodic('A', cr).retry, false);
  const g = run.gateOf(cr);
  assert.equal(run.inProbation(g, 'B'), true); assert.equal(run.inProbation(g, 'A'), false);
  // 계정을 A 에서 먼저 열어 둔다(문 4)
  { const rel = await run.acquire(g, 'A'); const s0 = run.begin(g, 'A', cr); run.succeed(g, 'A', s0, cr, { vcId: 'A', moref: 'a', creds: cr }); await run.end(g, 'A'); rel(); }
  const r1 = await run.acquire(g, 'B');
  let second = false; const p2 = run.acquire(g, 'B').then((rel) => { second = true; return rel; });
  const a2 = await run.acquire(g, 'A');   // 다른 vCenter 는 기다리지 않는다
  await sleep(20);
  assert.equal(second, false, 'B 의 둘째 대상은 첫 대상이 끝날 때까지 기다림');
  const s1 = run.begin(g, 'B', cr); run.succeed(g, 'B', s1, cr, { vcId: 'B', moref: 'b', creds: cr });
  assert.equal(run.inProbation(g, 'B'), false, '통해서 열림');
  assert.equal(book.has('acct|B|svc'), false, '그 vCenter 의 근거 없음 기록 지움');
  await sleep(5);
  assert.equal(second, true, '열리면 기다리던 대상이 들어옴');
  await run.end(g, 'B'); r1(); (await p2)(); a2();
  // 다시 멈추면 열린다 — 기다리던 대상은 들어와 멈춤(vc-stopped)을 본다
  book.set('acct|C|svc', { since: at, at, attempts: 1, reason: ACCT.acctReason('vc-only', '앞선 정지') });
  // 12회차: 포탈 전체 장부 — 앞 실행(run)이 A · B 에서 통한 근거가 이어져 C 의 셋째 거부에서 확인을 보낸다. 실제 도구처럼 세션 공급자를 넘긴다(R12-M2 — 없으면 판정 못 함 = 계정 끊김)
  const run2 = ACCT.createAcctRun({ concurrency: 4, guard, stopDev, validate: async () => true, sessionOf: () => ({}) });
  run2.periodic('C', cr);
  const g2 = run2.gateOf(cr);
  const q1 = await run2.acquire(g2, 'C');
  let in2 = false; let in3 = false;
  const w2 = run2.acquire(g2, 'C').then((x) => { in2 = true; return x; });
  const w3 = run2.acquire(g2, 'C').then((x) => { in3 = true; return x; });
  await sleep(10);
  assert.equal(in2 || in3, false, '첫 대상이 안에 있는 동안 둘 다 기다림');
  run2.begin(g2, 'C', cr); await run2.reject(g2, 'C', '거부'); await run2.end(g2, 'C'); q1();
  const q2 = await w2; await sleep(10);
  assert.equal(in3, false, '하나씩 — 셋째는 둘째가 끝날 때까지');
  run2.begin(g2, 'C', cr); await run2.reject(g2, 'C', '거부'); await run2.end(g2, 'C'); q2();
  const q3 = await w3;
  run2.begin(g2, 'C', cr); await run2.reject(g2, 'C', '거부'); await run2.end(g2, 'C'); q3();
  assert.equal(run2.inProbation(g2, 'C'), false, '셋째 거부로 다시 멈춤 — 열림');
  assert.equal(ACCT.isRetrySpent(book.get('acct|C|svc')), true, '다시 멈춘 기록에 표지');
  const w = await run2.acquire(g2, 'C');
  assert.equal(run2.blockedWhy(g2, 'C', cr)?.why === 'vc-stopped' || run2.blockedWhy(g2, 'C', cr)?.why === 'vc-cool', true, '들어온 대상은 멈춤을 본다');
  w();
});

/* ══════════════════ D5 — 계정 전체 끊김은 돌 예정이던 vCenter 전부에 ══════════════════ */
test('D5 — 어디서도 안 통하는 계정: 첫 주기 회차의 거부 ≤ 4 · 기록은 그 계정으로 돌 예정이던 vCenter 전부(8/8) · 다음 주기 · 한 주 뒤 주기 거부 0', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 4, enabled: true });
  gpuAuthGuard._resetForTest(); resetVc();
  const h = harness({ tag: 'd5-', vcs: Array.from({ length: 8 }, (_, i) => [`v${i}`, 5]), guest: () => { throw authE(); } });
  RUN._setRunnerDepsForTest(h.deps);
  const base = Date.now();
  await runOnce({ trigger: 'schedule', now: () => base });
  assert.ok(h.st.rej <= 4, `거부 ${h.st.rej}`);
  assert.equal(h.VCS.filter((v) => ACCT.acctStopKind(h.recOf(v.id)) === 'account').length, 8, '8곳 모두 계정 전체 끊김 기록');
  for (const t of [31 * T, 7 * 24 * 60 * T]) { h.reset(); await runOnce({ trigger: 'schedule', now: () => base + t }); assert.equal(h.st.calls, 0, `${t / T}분 뒤 주기 시도 0`); }
  await setCfg({ conc: 4, enabled: false });
});

/* ══════════════════ C4 — 수동 전체 회차의 VM 정지 대상 ══════════════════ */
test('C4 — 수동 전체 회차: VM 정지 대상은 기본으로 건너뜀(실패 코드 vm-stopped · 시도 0 · 노트) · retryStopped 면 맨 뒤에 시도 · 대상을 고른 회차는 시도', { timeout: 60_000 }, async () => {
  await setCfg({ conc: 1 });
  gpuAuthGuard._resetForTest(); resetVc();
  const bad = new Set(['c4-A-001', 'c4-A-004']);
  const h = harness({ tag: 'c4-', vcs: [['A', 8]], guest: (c, nm) => { if (bad.has(nm)) throw authE(); } });
  RUN._setRunnerDepsForTest(h.deps);
  await runOnce();
  assert.equal(h.st.rej, 2, '처음 — 둘이 거부(VM 정지 기록)');
  h.reset(); RUN._setRunnerDepsForTest(h.deps);
  await runOnce({ now: () => Date.now() + 31 * T });
  assert.equal(h.st.rej, 0, '기본 — 정지 VM 시도 0');
  assert.equal(h.st.calls, 6);
  const rows = (await rowsOf('c4-A-00')).filter((r) => bad.has(r.name));
  assert.ok(rows.every((r) => r.reason === (FAILURE_TEXT['vm-stopped'] || FAILURE_TEXT.error)), JSON.stringify(tally(rows)));
  assert.match(await lastNote(), /게스트 계정 거부로 멈춘 VM 2개는 건너뜀/);
  h.reset(); RUN._setRunnerDepsForTest(h.deps);
  await runOnce({ now: () => Date.now() + 62 * T, retryStopped: true });
  assert.deepEqual(h.st.order.slice(-2).sort(), [...bad].sort(), `retryStopped — 맨 뒤에 시도: ${h.st.order}`);
  h.reset(); RUN._setRunnerDepsForTest(h.deps);
  await runOnce({ now: () => Date.now() + 93 * T, targetIds: h.vms.filter((v) => bad.has(v.name)).map((v) => RUN.targetIdOf(v).id) });
  assert.equal(h.st.calls, 2, '대상을 고른 회차는 시도');
});

/* ══════════════════ C2 — 주기 확인 ══════════════════ */
test('C2 — 주기 확인: last-schedule 에 runningId(도는 회차 없으면 null · 확인 사이에 시작한 회차면 그 id) · scheduleDue · nextScheduledAt 에 recentScheduled(서비스가 준 recent · 없으면 null)와 포탈 시각', { timeout: 60_000 }, async () => {
  gpuAuthGuard._resetForTest(); resetVc(); RUN._resetRunnerForTest();
  const seen = []; const due = [];
  const recent = [{ id: 'rA', started: 1000, finished: null }, { id: 'rB', started: 500, finished: 600 }];
  let startInside = false; let insideId = null;
  const h = harness({ tag: 'c2-', vcs: [['A', 2]], guest: async () => { await sleep(150); } });
  const tickCall = async (call, args, o) => {
    seen.push({ call, args });
    if (call === 'config') {
      const c = await CLI.ossecCall('config', { op: 'get' }, o);
      if (startInside) { const r = await RUN.startRun({ trigger: 'manual', actor: 't' }); insideId = r.runId; }
      return { ...c, enabled: true };
    }
    if (call === 'run' && args.phase === 'last-schedule') return args.withRecent === false ? { started: 1000 } : { started: 1000, recent };
    return CLI.ossecCall(call, args, o);
  };
  RUN._setRunnerDepsForTest({ ...h.deps, tickCall, scheduleDue: (cfg, s) => { due.push(s); return false; }, nextScheduledAt: () => 0 });
  assert.equal(await RUN.ossecTick(Date.UTC(2026, 11, 8, 2, 5)), null);
  const ls = seen.find((x) => x.args.phase === 'last-schedule');
  assert.equal(ls.args.runningId, null);
  assert.deepEqual(due[0].recentScheduled, recent);
  assert.equal(due[0].lastScheduledAt, 1000);
  assert.equal(due[0].tzOffsetMin, (await import('../src/util/dayKey.js')).DAY_OFFSET_MIN);
  // 확인 사이에 수동 회차가 시작됐으면 그 id 를 싣는다(서비스가 그 회차를 '끝 기록 없음' 으로 닫지 않게)
  seen.length = 0; due.length = 0; startInside = true;
  await quietly(() => RUN.ossecTick(Date.UTC(2026, 11, 8, 2, 5)));
  startInside = false;
  assert.ok(insideId, '확인 사이에 회차 시작');
  assert.equal(seen.find((x) => x.args.phase === 'last-schedule').args.runningId, insideId);
  await waitIdle();
  // 서비스가 recent 를 주지 않으면(옛 서비스) null — scheduleDue 는 예전처럼
  seen.length = 0; due.length = 0;
  RUN._setRunnerDepsForTest({ ...h.deps, tickCall: async (call, args, o) => (call === 'run' && args.phase === 'last-schedule' ? { started: 1000 } : tickCall(call, args, o)), scheduleDue: (cfg, s) => { due.push(s); return false; }, nextScheduledAt: () => 0 });
  await RUN.ossecTick(Date.UTC(2026, 11, 8, 2, 5));
  assert.equal(due[0].recentScheduled, null);
  RUN._setRunnerDepsForTest(null);
});

/* ══════════════════ C3 — 범위 알림 나눠 보내기 ══════════════════ */
test('C3 — 범위 알림: vCenter 하나의 대상 id 를 바이트(256KB) · 개수(5000) 기준으로 나눠 보냄 · 마지막이 아닌 조각에 more · 한 조각이 거부되면 그 vCenter 의 남은 조각(마지막 포함)은 보내지 않음 · 다른 vCenter 와 known 은 보냄', async () => {
  const ids = Array.from({ length: 2000 }, (_, i) => `vm|${'한'.repeat(40)}|${String(i).padStart(200, '0')}`);
  const parts = RUN.presenceChunks(ids);
  assert.deepEqual(parts.flat(), ids, '순서 · 빠짐 없음');
  for (const p of parts) assert.ok(Buffer.byteLength(JSON.stringify(p)) <= RUN.PRESENT_CHUNK_BYTES, `조각 ${Buffer.byteLength(JSON.stringify(p))}B`);
  assert.ok(parts.length >= 2);
  assert.deepEqual(RUN.presenceChunks([]), [[]], '빈 목록은 빈 조각 하나');
  assert.equal(RUN.presenceChunks(Array.from({ length: 12_001 }, (_, i) => `i${i}`)).map((p) => p.length).join(','), '5000,5000,2001');
  // 실행기 — 6,000대 vCenter(개수로 두 조각) · 하나는 첫 조각에서 거부
  const vcs = [{ id: 'p-big', host: 'x' }, { id: 'p-bad', host: 'x' }, { id: 'p-small', host: 'x' }];
  const vms = []; for (const v of vcs) for (let i = 0; i < (v.id === 'p-small' ? 3 : 6000); i++) vms.push(vmOf(v.id, `${v.id}-${i}`));
  RUN._setRunnerDepsForTest({ isMockMode: () => false, loadVcenterConfig: () => ({ vcenters: vcs }), getSnapshot: () => ({ vcenters: vcs.map((v) => ({ id: v.id, status: 'ok' })), hosts: [], vms }) });
  const sent = [];
  const call = async (c, a) => { sent.push(a); if (a.vcenterId === 'p-bad') throw Object.assign(new Error('too-large'), { code: 'bad-request', answered: true }); return { ok: true }; };
  await quietly(() => RUN.reportPresence('r1', { call, demo: false }));
  const of = (id) => sent.filter((a) => a.vcenterId === id);
  assert.deepEqual(of('p-big').map((a) => [a.ids.length, a.more === true, a.part]), [[5000, true, 0], [1000, false, 1]], '조각 번호 part 0 부터(서비스가 앞 조각 유실을 가린다 — S10-10)');
  assert.equal(of('p-bad').length, 1, '거부된 vCenter 는 첫 조각 뒤로 보내지 않음');
  assert.deepEqual(of('p-small').map((a) => [a.ids.length, a.more === true, a.part]), [[3, false, 0]]);
  assert.ok(sent.some((a) => Array.isArray(a.known)), 'known 은 보냄');
  RUN._setRunnerDepsForTest(null);
});

/* ══════════════════ 노트 길이 — 10회차에 더한 노트(D4 · L1 · L2 · L3 · 11 · C4)까지의 최악 ══════════════════ */
/**
 * 서비스의 노트 상한(service/handlers.js RUN_NOTE_MAX)은 이 회차 전 1000 이었다. 10회차 노트를 더한 최악은 그보다 길어(아래 실측 1,245자) S 가 1600 으로 올렸다(합친 뒤 메인).
 * 이 시험은 실행기 쪽 최악이 예산을 넘지 않고 · 예산이 서비스 상한 안인지 함께 고정한다(노트가 늘어나면 예산 · 서비스 상한을 함께 다시 본다 — 잘라서 조용히 잃지 않게).
 */
// 11회차(C7): 다시 시도해도 거부된 기록으로 건너뛴 노트(C6 — spentSkips)를 더해 예산 1300 → 1400(서비스 상한 1600 안)
const NOTE_WORST_BUDGET = 1400;
test('노트 길이 — 모든 노트 · 수 7자리 · vCenter 이름 60자 셋 · 회차 끝 덧붙임까지 최악 ≤ 예산(서비스 상한은 메인이 이 이상으로)', (t) => {
  const big = 9_999_999; const base = Date.UTC(2026, 11, 7, 3, 0);
  const many = (p, v) => new Map(Array.from({ length: 999 }, (_, i) => [`${p}${i}`, i ? 0 : v]));
  // 12회차 C7: 수동 회차의 다시 시도 노트(R12-L3 — '첫 통함까지 대상을 하나씩')가 주기 글보다 길다 — 최악은 수동(trigger 'manual')
  const worst = RUN.runNote({ run: { trigger: 'manual', vcChanged: big, credsUnread: big, vcNoBasis: new Set(['a', 'b', 'c', 'd']), noBasisSkips: big, spentSkips: big, acctCoolSkips: big, acctCoolUntil: base + 30 * T, coolSkips: big, coolUntil: base + 30 * T, acctCuts: { confirmed: big, unconfirmed: big, nobasis: big },
    vcLost: many('l', big), vcPaused: many('p', big), stopsUnread: big, retriedVc: 999, vmStoppedSkips: big, fails: { 'guest-perm': big, 'guest-xfer': big, tools: big, error: big, 'vc-session': big } },
  unfinished: new Set(Array.from({ length: 999 }, (_, i) => `u${i}`)), broken: new Set(Array.from({ length: 999 }, (_, i) => `b${i}`)), vcNames: new Map(['a', 'b', 'c'].map((k) => [k, 'x'.repeat(60)])), now: () => base })
    + ` · 보안 서비스가 받지 않은 결과 ${big}건(포탈 로그 [ossec]) · 뜻밖의 오류 ${big}건(포탈 로그 [ossec])`;
  t.diagnostic(`10회차 노트까지의 최악 ${worst.length}자 · 예산 ${NOTE_WORST_BUDGET} · 서비스 상한 RUN_NOTE_MAX ${RUN_NOTE_MAX}`);
  assert.ok(worst.length <= NOTE_WORST_BUDGET, `최악 ${worst.length} ≤ ${NOTE_WORST_BUDGET}`);
  assert.ok(NOTE_WORST_BUDGET <= RUN_NOTE_MAX, `예산 ${NOTE_WORST_BUDGET} ≤ 서비스 상한 ${RUN_NOTE_MAX}(넘으면 서비스가 노트 끝을 조용히 자른다)`);
  for (const re of [/vCenter 세션이 끊겨 999곳/, /끔이 된 vCenter 999곳/, /정지 기록 파일을 읽지 못해/, /멈춰 있던 vCenter 999곳은 첫 통함까지 대상을 하나씩 시도/, /멈춘 VM 9999999개는 건너뜀/, /실행 실패 \d+대\(/, /다시 시도해도 거부된 정지 기록으로 건너뛴 대상 9999999개/]) assert.match(worst, re);
  assert.doesNotMatch(worst, /vCenter 세션 끊김 \d/, '세션 끊김은 실행 실패 갈래에 세지 않음(따로 된 줄)');
});
