/**
 * hyperv/collect.js — Hyper-V 호스트 수집(v3.133): SSH 로 들어가 **고정된 읽기 전용 PowerShell** 한 번을 돌리고 JSON 을 받는다.
 *
 * 왜 SSH 인가: 이 서버에는 SSH 클라이언트(`ssh2` — proxy/sshExec.js)만 있고 WinRM(WS-Man · NTLM · Kerberos) 구현이 없다.
 *   Windows Server 의 OpenSSH 서버(선택 기능)를 켜면 새 의존성 없이 붙는다. 호스트 키 신뢰(peerTrust)·세션 취소(signal)·출력 상한은 sshExec 가 이미 한다.
 *
 * 명령은 `powershell.exe -EncodedCommand <UTF-16LE base64>` — **사용자 입력을 한 글자도 끼워 넣지 않는 상수**다(명령 주입 여지 없음).
 *   Windows OpenSSH 의 기본 셸(cmd.exe)을 거치므로 따옴표를 맞추는 대신 인코딩한다. cmd.exe 한 줄 상한(8,191자)이 있어
 *   스크립트 길이를 시험이 고정한다(`HYPERV_COMMAND` < 8,000자).
 *
 * 읽기만 한다: Get-VMHost · Get-VM · Get-VHD · Get-VMSnapshot · Get-Cluster · Get-ClusterNode · Get-CimInstance.
 *   Set-/Start-/Stop-/New-/Remove- 계열은 없다(시험이 스크립트 본문을 스윕한다).
 *
 * ⚠ 이 스크립트는 **실 Hyper-V 호스트에서 돌려 보지 못했다**(v3.133 작성 환경에 Windows · PowerShell 이 없다). 그래서
 *   블록마다 try/catch 로 나눠 한 줄이 실패해도 나머지를 싣고, 실패한 블록은 `errors` 로 그대로 올려 연결 시험 화면이 보여 준다.
 *   모르는 필드·빠진 필드는 전부 null(0 이 아니다)로 읽는다 — parseHostOutput.
 */

import { withSsh, isSshAuthError, isSshHostKeyError } from '../proxy/sshExec.js';
import { reqTimeoutMs } from '../util/envTimeout.js';
import { numOrNull } from '../util/numOrNull.js';
import { capStr } from '../util/capStr.js';
import { noPwLoginText, pwUnsentLogin, pwUnsentWhy, markPwUnsent, wasPwUnsent } from '../sshaccess/loginMark.js';
import { pushAll } from '../util/pushAll.js';
import { normSnapshot, HV_VMS_MAX } from './shape.js';
import { hostsOf } from './registry.js';

/** 호스트 한 대의 명령 시한(VM 수십~수백 대의 Get-VHD 까지) · SSH 준비 시한. */
export const HYPERV_EXEC_TIMEOUT_MS = reqTimeoutMs(process.env.HYPERV_EXEC_TIMEOUT_MS, 90_000);
const READY_TIMEOUT_MS = reqTimeoutMs(process.env.HYPERV_SSH_TIMEOUT_MS, 20_000);

/* PowerShell 5.1 기준. 글자 수가 곧 명령 길이라 주석·들여쓰기는 아래 minify 가 뗀다. "$x: " 처럼 변수 바로 뒤에 콜론을 쓰지 말 것(스코프 한정자로 읽힌다). */
const SCRIPT_SRC = `
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
try{[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)}catch{}
$o=[ordered]@{v=1;name=$env:COMPUTERNAME;errors=@()}
try{$h=Get-VMHost;$o.lp=[int]$h.LogicalProcessorCount;$o.memBytes=[long]$h.MemoryCapacity}catch{$o.errors+="Get-VMHost - $($_.Exception.Message)"}
try{$o.cores=[int]((Get-CimInstance Win32_Processor|Measure-Object -Property NumberOfCores -Sum).Sum)}catch{}
try{$b=Get-CimInstance Win32_BIOS;$o.serial="$($b.SerialNumber)"}catch{$o.errors+="Win32_BIOS - $($_.Exception.Message)"}
try{$c=Get-CimInstance Win32_ComputerSystem;$o.model="$($c.Model)";$o.vendor="$($c.Manufacturer)"}catch{$o.errors+="Win32_ComputerSystem - $($_.Exception.Message)"}
try{$s=Get-CimInstance Win32_OperatingSystem;$o.os="$($s.Caption)";$o.osVersion="$($s.Version)";$o.freeKb=[long]$s.FreePhysicalMemory;$o.totalKb=[long]$s.TotalVisibleMemorySize;$o.upSec=[long]((Get-Date)-$s.LastBootUpTime).TotalSeconds}catch{$o.errors+="Win32_OperatingSystem - $($_.Exception.Message)"}
try{$p=Get-CimInstance Win32_PerfFormattedData_HvStats_HyperVHypervisorLogicalProcessor -Filter "Name='_Total'";if($p){$o.cpuPct=[double]$p.PercentTotalRunTime}}catch{$o.errors+="HvStats - $($_.Exception.Message)"}
try{$k=Get-Cluster;$o.cluster="$($k.Name)";$o.nodes=@(Get-ClusterNode|ForEach-Object{[ordered]@{name="$($_.Name)";state="$($_.State)"}})}catch{}
try{$o.vms=@(Get-VM|ForEach-Object{$m=$_
$r=[ordered]@{id="$($m.VMId)";name="$($m.Name)";state="$($m.State)";cpu=[int]$m.ProcessorCount;cpuPct=[int]$m.CPUUsage;memAssigned=[long]$m.MemoryAssigned;memStartup=[long]$m.MemoryStartup;memDemand=[long]$m.MemoryDemand;dyn=[bool]$m.DynamicMemoryEnabled;gen=[int]$m.Generation;upSec=[long]$m.Uptime.TotalSeconds;ver="$($m.Version)";repl="$($m.ReplicationState)";clustered=[bool]$m.IsClustered}
try{$r.ips=@($m.NetworkAdapters|ForEach-Object{$_.IPAddresses}|Where-Object{$_});$r.sw=@($m.NetworkAdapters|ForEach-Object{"$($_.SwitchName)"}|Where-Object{$_}|Select-Object -Unique)}catch{}
try{$d=@(Get-VHD -VMId $m.VMId);$r.disks=$d.Count;$r.diskBytes=[long](($d|Measure-Object -Property Size -Sum).Sum);$r.diskUsedBytes=[long](($d|Measure-Object -Property FileSize -Sum).Sum)}catch{}
try{$r.ckpt=@(Get-VMSnapshot -VM $m).Count}catch{}
$r})}catch{$o.vmsError="$($_.Exception.Message)"}
$o|ConvertTo-Json -Depth 6 -Compress
`;
export const HYPERV_SCRIPT = SCRIPT_SRC.split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
export const HYPERV_COMMAND = `powershell.exe -NoLogo -NoProfile -NonInteractive -InputFormat None -EncodedCommand ${Buffer.from(HYPERV_SCRIPT, 'utf16le').toString('base64')}`;

const MB = 1024 * 1024;
const GB = 1024 * MB;
const r1 = (n) => Math.round(n * 10) / 10;
const div = (v, d) => { const n = numOrNull(v); return n != null && n >= 0 ? r1(n / d) : null; };

/**
 * PowerShell 출력 → 호스트 한 대의 결과(순수). 배너·경고가 앞뒤에 붙어도 첫 '{' ~ 마지막 '}' 만 읽는다(길이를 먼저 자르고 indexOf — 정규식 없음).
 * @returns {{ok:true, host:object, vms:object[], cluster:string, nodes:object[]} | {ok:false, error:string}}
 */
export function parseHostOutput(stdout, { address = '' } = {}) {
  const text = typeof stdout === 'string' ? stdout : '';
  const a = text.indexOf('{'); const b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return { ok: false, error: 'PowerShell 출력에서 결과(JSON)를 찾지 못했습니다' };
  let j;
  try { j = JSON.parse(text.slice(a, b + 1)); } catch { return { ok: false, error: 'PowerShell 출력(JSON)을 해석하지 못했습니다' }; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, error: 'PowerShell 출력이 객체가 아닙니다' };
  const notes = (Array.isArray(j.errors) ? j.errors : []).filter((x) => typeof x === 'string').slice(0, 8).map((x) => capStr(x, 200));
  // VM 목록을 못 읽었으면 그 호스트는 실패다(Hyper-V 모듈 없음 · 권한 없음) — VM 0대로 읽지 않는다.
  if (typeof j.vmsError === 'string' || !Array.isArray(j.vms)) {
    return { ok: false, error: `VM 목록을 읽지 못했습니다 — ${capStr(typeof j.vmsError === 'string' ? j.vmsError : 'Get-VM 결과 없음', 200)}(Hyper-V PowerShell 모듈 · Hyper-V Administrators 권한 확인)` };
  }
  // 이름을 못 읽었으면 빈 값이다 — 접속 주소로 채우지 않는다(이름 칸은 비관리자 판본 · 서비스 트리 · 가상화 호스트 목록에 그대로 실린다: 점검 2회차).
  const name = capStr(j.name, 128);
  const rawVms = j.vms.filter((x) => x && typeof x === 'object' && !Array.isArray(x));
  const vms = rawVms.slice(0, HV_VMS_MAX).map((m) => ({
    id: capStr(m.id, 64), name: capStr(m.name, 256), host: name, state: capStr(m.state, 32),
    cpuCount: numOrNull(m.cpu), cpuPct: numOrNull(m.cpuPct),
    memAssignedMB: div(m.memAssigned, MB), memStartupMB: div(m.memStartup, MB),
    // 수요 0 = 통합 서비스가 수요를 보고하지 않는다(꺼짐·미지원) — 사용률을 0% 로 만들지 않는다
    memDemandMB: numOrNull(m.memDemand) > 0 ? div(m.memDemand, MB) : null,
    dynamicMemory: typeof m.dyn === 'boolean' ? m.dyn : null,
    generation: numOrNull(m.gen), uptimeSec: numOrNull(m.upSec),
    ips: Array.isArray(m.ips) ? m.ips : [], switches: Array.isArray(m.sw) ? m.sw : [],
    disks: numOrNull(m.disks), diskGB: m.disks == null ? null : div(m.diskBytes, GB), diskUsedGB: m.disks == null ? null : div(m.diskUsedBytes, GB),
    checkpoints: numOrNull(m.ckpt), replication: capStr(m.repl, 32), version: capStr(m.ver, 16),
    clustered: typeof m.clustered === 'boolean' ? m.clustered : null,
  }));
  const host = {
    address, name, ok: true,
    serial: capStr(j.serial, 64).trim(), model: capStr(j.model, 128).trim(), vendor: capStr(j.vendor, 64).trim(),
    os: capStr(j.os, 128).trim(), osVersion: capStr(j.osVersion, 32),
    lp: numOrNull(j.lp), cores: numOrNull(j.cores) > 0 ? numOrNull(j.cores) : null, memTotalMB: div(j.memBytes, MB) ?? div(j.totalKb, 1024), memFreeMB: div(j.freeKb, 1024),
    cpuPct: numOrNull(j.cpuPct), uptimeSec: numOrNull(j.upSec), vmCount: rawVms.length, notes,
  };
  const nodes = (Array.isArray(j.nodes) ? j.nodes : []).filter((n) => n && typeof n === 'object').map((n) => ({ name: capStr(n.name, 128), state: capStr(n.state, 32) }));
  return { ok: true, host, vms, vmsOmitted: Math.max(0, rawVms.length - vms.length), cluster: capStr(j.cluster, 128), nodes };
}

/** SSH 오류 → 사람 말(비밀·주소 조각을 더하지 않는다 — ssh2·sshExec 문구 그대로 앞 300자). */
function hostFailure(address, e, sent) {
  // v3.141: 비밀번호 로그인을 받지 않는 호스트면 거부가 아니다(loginMark) · 비밀번호를 보내지 않은 거부는 그 호스트만의 일이다 — 남은 호스트는 읽는다(collectRegistration)
  const denied = isSshAuthError(e); const how = { denied, sent };
  // sshExec 의 시한 · 출력 상한 문구는 뒤에 명령 전문(base64 수백 자)을 붙인다 — 화면 오류에 싣지 않는다(indexOf 로 자른다)
  const raw = pwUnsentWhy(e, how) || String(e?.message || e); const cut = raw.indexOf(': powershell.exe');
  const out = { address, name: '', ok: false, error: capStr(cut > 0 ? raw.slice(0, cut) : raw, 300), ...(denied && !noPwLoginText(e, how) ? { authFailed: true } : {}), ...(isSshHostKeyError(e) ? { hostKey: true } : {}) };
  return pwUnsentLogin(how) ? markPwUnsent(out) : out;
}

/** 호스트 한 대 — SSH 접속 → 스크립트 1회 → 파싱. 던지지 않는다. */
async function collectHost(reg, address, { signal, exec = null } = {}) {
  let sent = !!exec;   // 비밀번호를 보냈는가(시험이 끼운 exec 는 보낸 것으로 본다)
  try {
    const run = exec || (async () => {
      // 비밀번호가 빈 등록(접속처를 넓혀 저장 비밀번호가 폐기된 뒤 등)은 접속하지 않는다 — 빈 비밀번호 로그인도 그 계정의 실패 횟수를 올린다(AD 잠금).
      if (!reg.password) throw new Error('비밀번호가 없습니다 — 등록을 수정해 비밀번호를 넣으세요(접속하지 않았습니다)');
      const r = await withSsh({
        host: address, port: Number(reg.sshPort) || 22, username: reg.username, password: reg.password || '',
        readyTimeout: READY_TIMEOUT_MS, signal,
        singlePasswordAttempt: true,   // 비밀번호는 한 번만(password 가 거부되면 keyboard-interactive 로 같은 값을 또 보내지 않는다 — AD 잠금 횟수가 접속 한 번에 2씩 오른다: ossecDbg14R M2 스윕)
        onPasswordSent: () => { sent = true; },
      }, async (ssh) => ({ out: await ssh.exec(HYPERV_COMMAND, HYPERV_EXEC_TIMEOUT_MS) }));
      return r.out;
    });
    const out = await run(address);
    const p = parseHostOutput(out?.stdout, { address });
    if (!p.ok) {
      const tail = capStr(String(out?.stderr || '').trim().split('\n')[0] || '', 160);
      return { host: { address, name: '', ok: false, error: tail ? `${p.error} · ${tail}` : p.error }, vms: [], cluster: '', nodes: [] };
    }
    return p;
  } catch (e) {
    return { host: hostFailure(address, e, sent), vms: [], cluster: '', nodes: [] };
  }
}

/**
 * 등록 하나 수집 — 호스트를 **차례로** 읽는다(한 클러스터에 SSH 세션을 한꺼번에 열지 않는다. 등록 사이의 동시성은 폴러가 정한다).
 * ⚠ 첫 인증 실패에서 멈춘다 — 같은 틀린 비밀번호로 남은 노드를 다 두드리면 AD 계정이 잠긴다(자동 재시도 금지 규칙과 같은 이유).
 * @param {object} reg 등록(비밀번호 포함)
 * ⚠ skipHosts(주기 수집 전용): 지난 수집에서 인증에 실패한 호스트 주소 — 다른 노드가 읽혀 등록 전체는 멈추지 않았어도, 그 호스트에
 *   주기마다 같은 비밀번호로 다시 로그인하지 않는다(그 호스트의 로컬 계정이 잠긴다). 사람이 누른 '지금 수집'·접속 시험과 등록 수정 뒤에는 다시 시도한다.
 * @param {{signal?:AbortSignal, exec?:Function, skipHosts?:Set<string>|null}} [opts] exec — 시험 전용(주소 → {stdout, stderr})
 * @returns {Promise<object>} 정규화된 스냅샷(실패해도 던지지 않는다 — ok:false + 호스트별 사유)
 */
export async function collectRegistration(reg, { signal = null, exec = null, skipHosts = null } = {}) {
  const t0 = Date.now();
  const hosts = []; const vms = []; let cluster = ''; let nodes = []; let vmsOmitted = 0; let authFailed = false;
  const addrs = hostsOf(reg?.hosts);
  for (const address of addrs) {
    if (signal?.aborted) { hosts.push({ address, name: '', ok: false, error: '수집 시한을 넘겨 이 호스트는 읽지 않았습니다' }); continue; }
    if (authFailed) { hosts.push({ address, name: '', ok: false, error: '앞 호스트에서 인증에 실패해 시도하지 않았습니다(계정 잠금 방지)' }); continue; }
    // 건너뜀 표지는 authSkipped — **authFailed 가 아니다**. authFailed 로 실으면 '이번에 인증 실패가 났다' 로 읽혀, 남은 호스트가 시한 초과 한 번만 나도
    //   로그인 시도 없이 등록 전체가 인증 정지로 굳는다(점검 I-1 — 재현). 다음 주기의 skipHosts 는 두 표지를 모두 읽는다(poller.js).
    if (skipHosts?.has(address)) { hosts.push({ address, name: '', ok: false, authSkipped: true, error: '지난 수집에서 인증에 실패한 호스트라 주기 수집은 다시 로그인하지 않습니다 — 비밀번호를 고치거나 ‘지금 수집’ 으로 한 번 시도하세요' }); continue; }
    const r = await collectHost(reg, address, { signal, exec });
    hosts.push(r.host);
    if (r.host.authFailed && !wasPwUnsent(r.host)) authFailed = true;
    if (r.host.ok) {
      pushAll(vms, r.vms); vmsOmitted += r.vmsOmitted || 0; // 펼침 push 는 큰 배열에서 스택을 넘긴다(util/pushAll.js)
      if (r.cluster && !cluster) cluster = r.cluster;
      if (r.nodes.length > nodes.length) nodes = r.nodes;
    }
  }
  // 클러스터가 알려 준 노드 중 읽은 호스트 이름에 없는 것 — 등록에서 빠진 노드다(그 노드의 VM 은 이 스냅샷에 없다).
  const known = new Set(hosts.filter((h) => h.ok && h.name).map((h) => h.name.toLowerCase()));
  const failedN = hosts.filter((h) => !h.ok).length;
  const unlistedNodes = nodes.map((n) => n.name).filter((n) => n && !known.has(n.toLowerCase()));
  const okN = hosts.length - failedN;
  const firstErr = hosts.find((h) => !h.ok)?.error || '';
  return normSnapshot({
    id: reg?.id, name: reg?.name, vcenterId: reg?.vcenterId, kind: reg?.kind,
    ok: okN > 0, ...(okN > 0 ? {} : { error: addrs.length ? firstErr : '등록에 호스트 주소가 없습니다' }),
    collectedAt: okN > 0 ? Date.now() : null, ...(okN > 0 ? {} : { failedAt: Date.now() }), durationMs: Date.now() - t0,
    cluster, clusterNodes: nodes,
    // 못 읽은 호스트가 있으면 '등록에서 빠진 노드' 를 말하지 않는다 — 그 이름이 못 읽은 호스트일 수 있다(주소와 컴퓨터 이름을 맞춰 볼 수 없다)
    unlistedNodes: failedN ? [] : unlistedNodes,
    hosts, vms, vmsOmitted,
  });
}

/** 인증 실패로 끝난 스냅샷인가(폴러가 주기 수집을 멈출지 정한다) — 읽은 호스트가 하나도 없고 **이번 시도에서** 인증 실패가 났다(건너뜀 authSkipped 는 세지 않는다). */
export function snapshotAuthFailed(snap) {
  return !snap?.ok && (snap?.hosts || []).some((h) => h.authFailed === true);
}
