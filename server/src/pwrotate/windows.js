/**
 * pwrotate/windows.js — Windows 서버에서 쓰는 스크립트(PowerShell)와 출력 해석(순수).
 *
 * ⚠ 이 파일의 스크립트는 **실기에서 돌려 보지 못했다**(이 저장소의 개발 환경에는 Windows 가 없다) — 가짜 통로 단위 테스트만 있다.
 *   그래서 알 수 없는 출력은 전부 '모름' 으로 떨어지게 했다(관리자 · 도메인 컨트롤러 여부를 넘겨짚지 않는다 — 모르면 변경하지 않는다).
 *
 * 규칙
 *  · 비밀번호는 스크립트 본문 · 명령줄에 넣지 않는다 — 0600 임시 파일 한 개로 넘기고, 스크립트가 **읽자마자 지운다**(설계 §4-1 M9).
 *  · 계정 이름은 `WIN_ACCOUNT_RE` 를 지난 값만 넣는다.
 *  · 점검 스크립트는 바꾸지 않는 조회만 한다(그룹 SID · 레지스트리 읽기 · 계정 조회).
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
    "$g = (whoami /groups /fo csv /nh) -join \"`n\"",
    "\"PWR admin=\" + $(if ($g -match 'S-1-5-32-544') { '1' } else { '0' })",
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
  if (session === 'domain' && user && accounts[user]) accounts[user] = 'directory';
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

/** 변경 출력 → 결과(순수). */
export function parseWinChange(stdout) {
  const s = String(stdout || '').slice(0, 4000).replace(/\r/g, '');
  if (/^PWR change=ok$/m.test(s)) return { ok: true };
  if (!/^PWR change=fail$/m.test(s)) return { ok: false, unknown: true };          // 결과 줄이 없다 — 바뀌었는지 모른다
  const hr = (/^PWR hresult=([0-9A-F]{8})$/m.exec(s)?.[1] || '').toUpperCase();
  // 0x800708C5 정책 위반(길이 · 복잡도 · 이력) · 0x8007052D 암호 제한(최소 사용 기간 포함) · 0x80070056 이전 값 틀림 · 0x80070005 권한 없음
  if (hr === '800708C5' || hr === '8007052D') return { ok: false, code: 'policy-reject' };
  if (hr === '80070056') return { ok: false, code: 'auth-reject' };
  if (hr === '80070005') return { ok: false, code: 'change-error', denied: true };
  return { ok: false, code: 'change-error' };
}

/** PowerShell 스크립트를 부르는 배치 한 줄(게스트 작업은 cmd.exe 로 .bat 을 돌린다). */
export function winLauncher(ps1Path) {
  if (!/^C:\\Windows\\Temp\\portal-pwr-[A-Za-z0-9-]{8,64}\.ps1$/.test(ps1Path)) throw Object.assign(new Error('임시 파일 경로 오류'), { code: 'PW_BAD_PATH' });
  return `@echo off\r\npowershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${ps1Path}"\r\n`;
}
