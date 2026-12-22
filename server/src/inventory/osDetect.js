/**
 * 게스트 실제 OS 탐지 — VMware Tools 게스트 작업으로 게스트 OS 안의 정보를 직접 읽는다.
 * Linux: /etc/os-release(우선) → /etc/redhat-release → /etc/lsb-release + uname.
 * Windows: PowerShell(Win32_OperatingSystem.Caption/Version) → ver 폴백.
 * ESXi가 보고하는 guestOS(템플릿 기준일 수 있음)가 아니라 '실제 설치된 OS'를 확인한다.
 */

import { runGuestScript } from '../gpu/guestops.js';
import { identifyGuest } from './osIdentity.js';

const LINUX_SCRIPT = [
  'if [ -r /etc/os-release ]; then echo "===OSRELEASE==="; cat /etc/os-release; fi',
  'if [ -r /etc/redhat-release ]; then echo "===REDHAT==="; cat /etc/redhat-release; fi',
  'if [ -r /etc/lsb-release ]; then echo "===LSB==="; cat /etc/lsb-release; fi',
  'echo "===KERNEL==="; uname -sr 2>/dev/null',
].join('\n');

// cmd.exe /c 로 실행되는 .bat. PowerShell로 OS 캡션/버전 출력, 실패 시 ver.
const WIN_SCRIPT = [
  '@echo off',
  // 11회차(반증 10회차 남긴 것 K6): powershell 은 절대 경로로 — cmd 는 이름만 준 실행 파일을 작업 폴더에서 먼저 찾는다(작업 폴더를 주지 않는 게스트 작업 · OS 보안 script.js 와 같은 꼴)
  '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -ExecutionPolicy Bypass -Command "$o=Get-CimInstance Win32_OperatingSystem; Write-Output (\'CAPTION=\'+$o.Caption); Write-Output (\'VERSION=\'+$o.Version); Write-Output (\'BUILD=\'+$o.BuildNumber)" 2>nul',
  'if errorlevel 1 ver',
].join('\r\n');

const kv = (text, key) => {
  const m = new RegExp(`^${key}=\\"?([^\\"\\r\\n]+)\\"?`, 'mi').exec(text);
  return m ? m[1].trim() : '';
};

/**
 * 탐지 결과의 계열 · 종류 표기 — v3.73(실제 OS 5단계): 옛 classifyOs(이름 글자 포함 검사 — Rocky · RHEL · 'Other')를 판정 코어(osIdentity)로 합쳤다.
 * family 는 판정 코어의 종류 이름(Summary · VM 목록과 같은 글자 — 'Rocky Linux' · 'Windows Server'), osId 는 os-release ID 가 없을 때 종류 키.
 */
function kindOf(os, osVersion, osId = '', kernel = '') {
  const id = identifyGuest({ os, osVersion, osId, kernel });
  return { family: id ? id.kindName : '', kind: id?.kind || '' };
}


function parseLinux(stdout) {
  const osr = /===OSRELEASE===([\s\S]*?)(?:===|$)/.exec(stdout)?.[1] || '';
  const rh = (/===REDHAT===([\s\S]*?)(?:===|$)/.exec(stdout)?.[1] || '').trim();
  const lsb = /===LSB===([\s\S]*?)(?:===|$)/.exec(stdout)?.[1] || '';
  const kernel = (/===KERNEL===([\s\S]*?)$/.exec(stdout)?.[1] || '').trim();
  let os = kv(osr, 'PRETTY_NAME') || rh || kv(lsb, 'DISTRIB_DESCRIPTION') || '';
  let version = kv(osr, 'VERSION_ID') || kv(lsb, 'DISTRIB_RELEASE') || (rh.match(/\d+(\.\d+)?/) || [''])[0];
  if (!os) return null;
  const k = kindOf(os, version, '', kernel);
  const osId = (kv(osr, 'ID') || k.kind).toLowerCase();
  return { os, osId, osVersion: version, family: k.family, kernel, raw: (osr || rh || lsb).trim().slice(0, 800) };
}

function parseWindows(stdout) {
  const caption = kv(stdout, 'CAPTION');
  const version = kv(stdout, 'VERSION');
  if (caption) { const build = kv(stdout, 'BUILD'); return { os: caption.trim(), osId: 'windows', osVersion: version || '', family: kindOf(caption.trim(), version, 'windows', build).family || 'Windows', kernel: build, raw: stdout.trim().slice(0, 400) }; }
  const ver = /Microsoft Windows \[Version ([^\]]+)\]/i.exec(stdout) || /Windows \[?Version ([^\]\r\n]+)/i.exec(stdout);
  if (ver) return { os: `Windows (build ${ver[1]})`, osId: 'windows', osVersion: ver[1], family: kindOf(`Windows (build ${ver[1]})`, ver[1], 'windows').family || 'Windows', kernel: '', raw: stdout.trim().slice(0, 400) };
  return null;
}

/** 한 VM의 실제 OS 탐지. 반환 { os, osId, osVersion, family, kernel, raw } 또는 throw. */
export async function detectGuestOs(c, vmMoref, creds, { isWindows = false, dlHosts = [], timeoutMs = 25_000 } = {}) {
  const r = await runGuestScript(c, vmMoref, creds, isWindows ? WIN_SCRIPT : LINUX_SCRIPT, { isWindows, dlHosts, timeoutMs });
  const out = (r.stdout || '').trim();
  const parsed = isWindows ? parseWindows(out) : parseLinux(out);
  // 11회차 K1: 스크립트가 돌고 결과를 받은 뒤의 실패 — 게스트가 계정을 받아들였다(호출처가 '계정은 통함' 으로 넘긴다 — guestops guestLogonAccepted)
  if (!parsed || !parsed.os) throw Object.assign(new Error(`OS 정보 파싱 실패${r.stderr ? `: ${r.stderr.slice(0, 80)}` : '(빈 출력)'}`), { logonAccepted: true });
  return parsed;
}

