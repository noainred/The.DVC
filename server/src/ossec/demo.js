/**
 * ossec/demo.js — 데모(DATA_SOURCE=mock) 점검 출력(v3.78 안). **게스트에 접속하지 않는다.**
 *
 * 실제 스크립트가 내는 것과 같은 모양(`OSSEC1 …` 줄)을 VM 이름으로 정해진 값(해시 — 다시 돌려도 같다)으로 만든다.
 * 그 출력은 실제 회차와 **같은 길**(보안 서비스의 해석 · 판정 · 저장)을 탄다 — 화면 · 시험이 실제 경로를 본다.
 * 일부 대상은 못 읽음(계정 없음 · Tools 응답 없음 · 실행 정책 · 시한)으로 만든다 — '못 읽음은 0 이 아니다' 를 화면에서 보이려고.
 * 값은 전부 가상이다(공개 저장소 — 이름 · 주소 · 수치).
 */
import { demoHash } from '../mock/demo/flags.js';

const pick = (h, arr) => arr[h % arr.length];

/** 인벤토리의 게스트 OS 글 → 출력에 실을 배포판 · 빌드(데모가 인벤토리와 다른 OS 를 말하지 않게 — Chromium 판독: Debian 12 VM 이 'CentOS 7' 로 나왔다). */
export function demoOsOf(guestOS) {
  const g = String(guestOS || '').slice(0, 200).toLowerCase();
  const m = (re) => re.exec(g);
  let x;
  if ((x = m(/windows server (2025|2022|2019|2016|2012 r2|2012|2008 r2)/))) return { build: { 2025: '26100', 2022: '20348', 2019: '17763', 2016: '14393', '2012 r2': '9600', 2012: '9200', '2008 r2': '7601' }[x[1]] };
  if ((x = m(/ubuntu[^0-9]*(\d{2}\.\d{2})/))) return { id: 'ubuntu', version: x[1] };
  if ((x = m(/debian[^0-9]*(\d+)/))) return { id: 'debian', version: x[1] };
  if ((x = m(/centos stream[^0-9]*(\d+)/))) return { id: 'centos', version: x[1] };
  if ((x = m(/centos[^0-9]*(\d+)/))) return { id: 'centos', version: x[1] };
  if ((x = m(/red hat[^0-9]*(\d+(?:\.\d+)?)/))) return { id: 'rhel', version: x[1] };
  if ((x = m(/rocky[^0-9]*(\d+(?:\.\d+)?)/))) return { id: 'rocky', version: x[1] };
  if ((x = m(/alma[^0-9]*(\d+(?:\.\d+)?)/))) return { id: 'almalinux', version: x[1] };
  if ((x = m(/suse[^0-9]*(\d+)/))) return { id: 'sles', version: x[1] };
  return null;
}

/** @returns {{ stdout?:string, stderr?:string, ms?:number, failure?:{code:string} }} */
export function demoOutputFor(t, nonce, now) {
  const h = demoHash(`ossec:${t.id}`);
  const roll = h % 100;
  if (roll < 6) return { failure: { code: 'no-creds' } };
  if (roll < 9) return { failure: { code: 'tools' } };
  if (roll === 9) return { failure: { code: 'timeout' } };
  if (roll === 10 && t.os === 'windows') return { stdout: '', stderr: 'File C:\\Windows\\Temp\\portal-ossec.ps1 cannot be loaded because running scripts is disabled on this system.', ms: 2100 };
  const nowSec = Math.floor(now / 1000);
  const ms = 4000 + (h % 9000);
  const bit = (n) => ((h >>> n) & 1) === 1;
  const lines = [];
  const V = (id, k, v) => lines.push(`OSSEC1 V ${id} ${k} ${v}`);
  if (t.os === 'windows') {
    lines.push(`OSSEC1 H nonce=${nonce} pid=${1000 + (h % 8000)} os=windows admin=${roll < 14 ? 0 : 1} v=1`);
    V('W-AC-01', 'disabled', bit(1) && bit(2) ? 0 : 1);
    if (roll < 14) { lines.push('OSSEC1 E W-AC-03 perm', 'OSSEC1 E W-AC-05 perm'); }
    else { V('W-AC-03', 'lockout', pick(h >>> 3, ['0', '5', '5', '3', '10'])); V('W-AC-05', 'complexity', bit(5) && bit(6) ? 0 : 1); }
    V('W-AC-04', 'value', pick(h >>> 7, ['1', 'absent', '1', '1']));
    V('W-RD-01', 'deny', bit(8) ? 1 : 0); V('W-RD-01', 'deny_policy', 'nokey'); V('W-RD-01', 'nla', bit(9) && bit(10) ? 0 : 1); V('W-RD-01', 'nla_policy', 'nokey');
    V('W-SV-01', 'smb1', bit(11) && bit(12) ? 1 : 0); V('W-SV-01', 'source', 'cmdlet');
    V('W-PT-01', 'last', nowSec - (10 + (h % 160)) * 86_400); V('W-PT-01', 'kb', `KB50${(h % 90000) + 10000}`); V('W-PT-01', 'now', nowSec);
    V('W-PT-02', 'build', demoOsOf(t.guestOS)?.build || pick(h >>> 13, ['17763', '20348', '14393', '9600', '17763'])); V('W-PT-02', 'producttype', '3');
    if (bit(15) && bit(16)) { V('W-AV-01', 'mode', 'Passive Mode'); V('W-AV-01', 'rtp', 0); } else { V('W-AV-01', 'mode', 'Normal'); V('W-AV-01', 'rtp', bit(17) && bit(18) && bit(19) ? 0 : 1); }
  } else {
    const root = roll >= 13;
    lines.push(`OSSEC1 H nonce=${nonce} pid=${1000 + (h % 30000)} os=linux uid=${root ? 0 : 1001} v=1`);
    if (root) { const n = bit(1) && bit(2) && bit(3) ? 1 : 0; V('L-AC-01', 'count', n); V('L-AC-01', 'names', n ? 'test' : ''); } else lines.push('OSSEC1 E L-AC-01 perm');
    V('L-AC-03', 'module', pick(h >>> 4, ['pam_faillock', 'none', 'pam_faillock', 'pam_tally2'])); V('L-AC-03', 'pam_deny', pick(h >>> 6, ['', '5', '', '10'])); V('L-AC-03', 'conf_deny', '');
    V('L-AC-04', 'names', bit(7) && bit(8) && bit(9) && bit(10) ? 'root toor' : 'root');
    if (root) { V('L-SSH-01', 'permitrootlogin', pick(h >>> 11, ['no', 'yes', 'prohibit-password', 'without-password', 'yes'])); V('L-SSH-02', 'permitemptypasswords', 'no'); }
    else lines.push('OSSEC1 E L-SSH-01 fail', 'OSSEC1 E L-SSH-02 fail');
    V('L-FS-02', 'stat', `root shadow ${pick(h >>> 14, ['0', '640', '600', '644', '640'])}`);
    V('L-SV-01', 'tool', 'ss'); V('L-SV-01', 'listen', 3 + (h % 9)); V('L-SV-01', 'bad', bit(16) && bit(17) && bit(18) ? '21' : '-');
    V('L-PT-01', 'last', nowSec - (5 + (h % 200)) * 86_400); V('L-PT-01', 'now', nowSec); V('L-PT-01', 'source', 'rpm');
    const known = demoOsOf(t.guestOS);
    const os = known?.id ? [known.id, known.version] : pick(h >>> 19, [['rocky', '9.4'], ['rhel', '8.8'], ['centos', '7'], ['ubuntu', '22.04'], ['rocky', '8.10'], ['ubuntu', '20.04']]);
    V('L-PT-02', 'id', os[0]); V('L-PT-02', 'version', os[1]);
  }
  lines.push('OSSEC1 END');
  return { stdout: lines.join('\n'), stderr: '', ms };
}
