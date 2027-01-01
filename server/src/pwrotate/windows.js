/**
 * pwrotate/windows.js — Windows 서버에서 쓰는 스크립트(PowerShell)와 출력 해석(순수).
 *
 * ⚠ 이 파일의 스크립트는 **실기에서 돌려 보지 못했다**(이 저장소의 개발 환경에는 Windows 가 없다) — 가짜 통로 단위 테스트만 있다.
 *   그래서 알 수 없는 출력은 전부 '모름' 으로 떨어지게 했다(관리자 · 도메인 컨트롤러 여부를 넘겨짚지 않는다 — 모르면 변경하지 않는다).
 *
 * 규칙
 *  · 비밀번호는 스크립트 본문 · 명령줄에 넣지 않는다 — 0600 임시 파일 한 개로 넘기고, 스크립트가 **읽자마자 지운다**(설계 §4-1 M9).
 *  · 계정 이름은 `WIN_ACCOUNT_RE` 를 지난 값만 넣는다.
 *  · 점검 스크립트는 바꾸지 않는 조회만 한다(토큰의 관리자 그룹 · 레지스트리 읽기 · 계정 조회).
 *  · 변경은 기본 '변경'(이전 값 + 새 값, `ChangePassword`) — 관리자 재설정(`SetPassword`)은 그 계정의 암호화된 데이터를 잃게 할 수 있다고
 *    알려져 있어(미확인 — §4-1 M8) 회차 설정으로 고를 때만 쓴다. 이전 값을 모르는 계정은 재설정뿐이다.
 */
export const WIN_ACCOUNT_RE = /^[A-Za-z0-9._-]{1,20}$/;

const okAcct = (a) => { if (!WIN_ACCOUNT_RE.test(String(a))) throw Object.assign(new Error('계정 이름 형식 오류'), { code: 'PW_BAD_ACCOUNT' }); return String(a); };

/** 점검 스크립트(읽기 전용). */
export function winProbeScript(accounts = []) {
  const list = accounts.filter((a) => WIN_ACCOUNT_RE.test(String(a))).map((a) => `'${a}'`).join(',');
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    '"PWR user=$env:USERNAME"',
    '$local = ($env:USERDOMAIN -eq $env:COMPUTERNAME)',
    '"PWR session=" + $(if ($local) { \'local\' } else { \'domain\' })',
    // v3.94: 관리자 판정은 **지금 토큰에서 Administrators(S-1-5-32-544)가 켜져 있는가**(WindowsPrincipal.IsInRole)로 본다. 예전의 `whoami /groups` 문구 대조는
    //   UAC 로 걸러진 토큰(그룹이 'deny only' 로만 실린다)에서도 SID 가 보여 관리자라고 답했다 — 그런 세션은 계정을 바꿀 권한이 없다.
    //   판정을 못 하면(예외) 줄을 내지 않는다 — 모름(관리자라고도 아니라고도 하지 않는다). 읽기만 한다.
    //   이 구간만 오류를 예외로 바꾼다(Stop) — SilentlyContinue 로 두면 만들지 못한 객체($null)가 조용히 '관리자 아님' 이 된다.
    'try {',
    "  $ErrorActionPreference = 'Stop'",
    '  $wi = [Security.Principal.WindowsIdentity]::GetCurrent()',
    '  $wp = New-Object Security.Principal.WindowsPrincipal($wi)',
    "  $as = New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')",
    '  $ia = $wp.IsInRole($as)',
    '  if ($ia -eq $true) { "PWR admin=1" } elseif ($ia -eq $false) { "PWR admin=0" }',
    "} catch { } finally { $ErrorActionPreference = 'SilentlyContinue' }",
    "$pt = (Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\ProductOptions' -Name ProductType).ProductType",
    '"PWR ptype=$pt"',
    '$cs = Get-CimInstance Win32_ComputerSystem',
    'if ($cs) { "PWR domain=" + $(if ($cs.PartOfDomain) { \'1\' } else { \'0\' }) }',
    "$users = Get-CimInstance Win32_UserAccount -Filter 'LocalAccount=TRUE'",
    'if ($users) {',
    "  $b = $users | Where-Object { $_.SID -like '*-500' } | Select-Object -First 1",
    '  if ($b) { "PWR b500=" + $b.Name }',
    `  foreach ($a in @(${list})) { if ($users | Where-Object { $_.Name -eq $a }) { "PWR acct=$a local" } else { "PWR acct=$a missing" } }`,
    `} else { foreach ($a in @(${list})) { "PWR acct=$a unknown" } }`,
    '"PWR end"',
  ].join('\r\n') + '\r\n';
}

/** 점검 출력 → 값(순수). 끝 표지가 없으면 null(못 읽음). 읽지 못한 항목은 null 로 둔다. */
export function parseWinProbe(stdout) {
  const s = String(stdout || '').slice(0, 20_000).replace(/\r/g, '');
  if (!/^PWR end$/m.test(s)) return null;
  const admin = /^PWR admin=([01])$/m.exec(s)?.[1];
  const ptype = /^PWR ptype=([A-Za-z]{1,16})$/m.exec(s)?.[1] || '';
  const domain = /^PWR domain=([01])$/m.exec(s)?.[1];
  const session = /^PWR session=(local|domain)$/m.exec(s)?.[1] || null;
  const accounts = {};
  for (const m of s.matchAll(/^PWR acct=([A-Za-z0-9._-]{1,20}) (local|missing|unknown)$/gm)) accounts[m[1]] = m[2];
  const user = /^PWR user=([A-Za-z0-9._$-]{1,32})$/m.exec(s)?.[1] || '';
  // 도메인 계정으로 들어온 세션이면 그 계정은 로컬 계정이 아니다(같은 이름의 로컬 계정이 있어도).
  //   USERNAME 은 계정 저장소의 표기이고 목록은 사람이 적은 표기다 — Windows 는 이름의 대소문자를 가리지 않는다(v3.141).
  if (session === 'domain' && user) for (const a of Object.keys(accounts)) if (a.toLowerCase() === user.toLowerCase()) accounts[a] = 'directory';
  return {
    user, session,
    isAdmin: admin == null ? null : admin === '1',
    // LanmanNT = 도메인 컨트롤러 · ServerNT = 서버 · WinNT = 워크스테이션. 못 읽었으면 null — 아니라고 넘겨짚지 않는다.
    isDc: ptype ? /^LanmanNT$/i.test(ptype) : null,
    domain: domain == null ? null : domain === '1',
    builtinAdmin: /^PWR b500=([A-Za-z0-9._-]{1,20})$/m.exec(s)?.[1] || '',
    accounts,
  };
}

/**
 * 변경 스크립트. 비밀번호 파일(첫 줄 이전 값 · 둘째 줄 새 값)을 읽자마자 지운다.
 * @param {{account:string, pwFile:string, mode:'change'|'reset'}} p
 */
export function winChangeScript({ account, pwFile, mode = 'change' }) {
  const a = okAcct(account);
  if (!/^C:\\Windows\\Temp\\portal-pwr-[A-Za-z0-9-]{8,64}\.in$/.test(pwFile)) throw Object.assign(new Error('임시 파일 경로 오류'), { code: 'PW_BAD_PATH' });
  return [
    "$ErrorActionPreference = 'Stop'",
    `$f = '${pwFile}'`,
    'try {',
    '  $l = [IO.File]::ReadAllLines($f)',
    '  Remove-Item -LiteralPath $f -Force',
    `  $u = [ADSI]'WinNT://./${a},user'`,
    mode === 'reset' ? '  $u.SetPassword($l[1])' : '  $u.ChangePassword($l[0], $l[1])',
    '  "PWR change=ok"',
    '} catch {',
    '  $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }',
    '  "PWR change=fail"',
    '  "PWR hresult=" + (\'{0:X8}\' -f $e.HResult)',
    '} finally {',
    '  if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force }',
    '  "PWR end"',
    '}',
  ].join('\r\n') + '\r\n';
}

/**
 * 앞서 끊겨 남긴 값 파일을 지우는 줄(게스트 통로의 점검 뒤에 붙인다 — chGuest.js `LEFT`). 남은 것이 있으면 `PWR left`, 끝까지 돌았으면 `PWR swept`. 점검의 답(`PWR end`)을 이미 낸 뒤라 여기서 무엇이 어긋나도 점검은 그대로다.
 * @param {string[]} paths 이 포탈이 남긴 것으로 아는 경로 @param {number} minutes 이름으로 찾는 것의 나이(분) — 이보다 새것은 지금 도는 명령의 것일 수 있다
 */
export function winSweepScript(paths = [], minutes = 5) {
  const list = paths.filter((p) => /^C:\\Windows\\Temp\\portal-pwr-[A-Za-z0-9-]{8,64}\.in$/.test(p)).map((p) => `'${p}'`);
  const all = "Get-ChildItem -Path 'C:\\Windows\\Temp\\portal-pwr-*.in' | Where-Object { -not $_.PSIsContainer }";   // 폴더는 우리 것이 아니다 — 넘기면 Remove-Item 이 확인을 물으려다 멈춘다(-File 은 PowerShell 2.0 에 없다)
  return [
    'try {',
    ...list.map((p) => `  Remove-Item -LiteralPath ${p} -Force; if (Test-Path -LiteralPath ${p}) { "PWR left" }`),
    `  ${all} | Where-Object { $_.LastWriteTimeUtc -lt [DateTime]::UtcNow.AddMinutes(-${Number(minutes) || 5}) } | Remove-Item -Force`,
    `  if (${all}) { "PWR left" }`,
    '  "PWR swept"',
    '} catch { }',
  ].join('\r\n') + '\r\n';
}

/* ── WinRM 통로(v3.93 물리 Windows) — 값은 **표준 입력**으로만 받는다(명령줄 · 파일 없음) ───────────────────────── */
/** 표준 입력 한 줄(base64 로 싼 UTF-8)을 푸는 식. 줄이 없거나 비면 빈 글자가 아니라 **예외**다(빈 비밀번호로 바꾸지 않게). */
const PS_READ = [
  "function Read-Pw { $x = [Console]::In.ReadLine(); if ([string]::IsNullOrEmpty($x)) { throw 'no-input' }; [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($x)) }",
];
const b64 = (v) => Buffer.from(String(v), 'utf8').toString('base64');
/** PowerShell 을 스크립트 본문과 함께 부르는 인자(-EncodedCommand = UTF-16LE base64 — 따옴표 · 줄바꿈 문제가 없다). 본문에는 비밀을 넣지 않는다. */
export function psEncodedArgs(script) {
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(String(script), 'utf16le').toString('base64')];
}
/**
 * 변경 스크립트(표준 입력 판) — change 는 두 줄(이전 값 · 새 값), reset 은 한 줄(새 값). 값을 읽지 못하면 계정에 손대기 **전에** 실패한다(PWR input=missing).
 * @returns {{script:string, stdin:(oldValue:string|null, newValue:string)=>string}}
 */
export function winChangeStdin({ account, mode = 'change' }) {
  const a = okAcct(account);
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    ...PS_READ,
    '$got = $false',
    'try {',
    ...(mode === 'reset' ? ['  $n = Read-Pw'] : ['  $o = Read-Pw', '  $n = Read-Pw']),
    '  $got = $true',
    `  $u = [ADSI]'WinNT://./${a},user'`,
    mode === 'reset' ? '  $u.SetPassword($n)' : '  $u.ChangePassword($o, $n)',
    '  "PWR change=ok"',
    '} catch {',
    '  $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }',
    '  "PWR change=fail"',
    '  if (-not $got) { "PWR input=missing" }',
    '  "PWR hresult=" + (\'{0:X8}\' -f $e.HResult)',
    '} finally {',
    '  "PWR end"',
    '}',
  ].join('\r\n') + '\r\n';
  return { script, stdin: (oldValue, newValue) => (mode === 'reset' ? `${b64(newValue)}\r\n` : `${b64(oldValue)}\r\n${b64(newValue)}\r\n`) };
}
/**
 * 로컬 계정의 값이 맞는지 **그 서버 안에서** 확인(계정에 손대지 않는다 — 인증 1회). WinRM 로그인 권한이 없는 계정도 판정할 수 있다.
 * 출력: PWR valid=1|0 · PWR end. 값은 표준 입력 한 줄.
 */
export function winValidateStdin({ account }) {
  const a = okAcct(account);
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    ...PS_READ,
    'try {',
    '  $p = Read-Pw',
    '  Add-Type -AssemblyName System.DirectoryServices.AccountManagement',
    "  $c = New-Object System.DirectoryServices.AccountManagement.PrincipalContext([System.DirectoryServices.AccountManagement.ContextType]::Machine)",
    `  "PWR valid=" + $(if ($c.ValidateCredentials('${a}', $p)) { '1' } else { '0' })`,
    '} catch {',
    '  "PWR valid=error"',
    '} finally {',
    '  "PWR end"',
    '}',
  ].join('\r\n') + '\r\n';
  return { script, stdin: (value) => `${b64(value)}\r\n` };
}
/** 확인 출력 → 'ok' | 'no' | 'unknown'(순수). 끝 표지가 없으면 모름. */
export function parseWinValidate(stdout) {
  const s = String(stdout || '').slice(0, 2000).replace(/\r/g, '');
  if (!/^PWR end$/m.test(s)) return 'unknown';
  const v = /^PWR valid=(1|0|error)$/m.exec(s)?.[1];
  return v === '1' ? 'ok' : v === '0' ? 'no' : 'unknown';
}

/**
 * 변경이 거절된 오류 코드(HRESULT = 0x8007 + Win32 · 네트워크 관리 오류) → 사유. 전부 바뀌지 않은 것이다. 근거: Microsoft 'Network Management Error Codes' · 'System Error Codes'.
 * v3.141: 예전에는 800708C5 · 8007052D · 80070056 셋만 알아 나머지 정책 거절과 계정 잠김이 '변경 명령 오류' 로 나갔다(새 값을 고쳐야 하는지 알 수 없었다). 실기 미확인.
 */
const HRESULT_CODE = new Map([
  // 정책: 2245 짧음 · 복잡도 · 이력 / 2246 최소 사용 기간 / 2244 지금 쓸 수 없는 값 / 1325 길이 · 복잡도 · 이력 / 1324 쓸 수 없는 글자 / 2703 너무 긺 / 2704 복잡도 부족 / 2705 암호 필터
  ...['800708C5', '800708C6', '800708C4', '8007052D', '8007052C', '80070A8F', '80070A90', '80070A91'].map((k) => [k, 'policy-reject']),
  ['80070056', 'auth-reject'], ['8007052B', 'auth-reject'],          // 86 · 1323 이전 값이 틀림
  // 1909 · 2702 계정 잠김 — 관리자가 막아 둔 계정이 아니라 거부가 쌓여 걸린 일시 잠금이다. 'account-locked'(건너뛰고 예정 값을 버린다)가 아니라 'lockout' 이다
  ['80070775', 'lockout'], ['80070A8E', 'lockout'],
  ['800708AD', 'account-missing'], ['80070525', 'account-missing'],   // 2221 · 1317 그 계정이 없음
]);

/** 변경 출력 → 결과(순수). */
export function parseWinChange(stdout) {
  const s = String(stdout || '').slice(0, 4000).replace(/\r/g, '');
  if (/^PWR change=ok$/m.test(s)) return { ok: true };
  if (!/^PWR change=fail$/m.test(s)) return { ok: false, unknown: true };          // 결과 줄이 없다 — 바뀌었는지 모른다
  if (/^PWR input=missing$/m.test(s)) return { ok: false, code: 'input-missing' };  // v3.93 WinRM: 값을 받지 못해 계정에 손대지 않았다
  const hr = (/^PWR hresult=([0-9A-F]{8})$/m.exec(s)?.[1] || '').toUpperCase();
  if (hr === '80070005') return { ok: false, code: 'change-error', denied: true };   // 권한 없음
  return { ok: false, code: HRESULT_CODE.get(hr) || 'change-error' };
}

/** PowerShell 스크립트를 부르는 배치 한 줄(게스트 작업은 cmd.exe 로 .bat 을 돌린다). */
export function winLauncher(ps1Path) {
  if (!/^C:\\Windows\\Temp\\portal-pwr-[A-Za-z0-9-]{8,64}\.ps1$/.test(ps1Path)) throw Object.assign(new Error('임시 파일 경로 오류'), { code: 'PW_BAD_PATH' });
  return `@echo off\r\npowershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${ps1Path}"\r\n`;
}
