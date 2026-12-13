#!/usr/bin/env node
/**
 * scripts/focusmon-fixture.mjs — 실서버 확인 도구(packaging/tools/focusmon-rhel-check.sh)의 결과 파일 → **시험 픽스처 + 판정 요약**(v3.83.0 묶음 C ①②③).
 *
 *  · 수집 원문(`##CK collect` 구획)은 `server/test/fixtures/focusmon/rhel-<판>-<이름>.txt` 로 — 호스트 이름은 가린다(`host redacted`).
 *    포탈의 실제 해석기(`server/src/focusmon/parse.js createFrameParser`)로 다시 읽어 프레임이 2개 이상 · 리눅스 · HELLO 가 있어야 쓴다(아니면 쓰지 않고 1 로 끝).
 *  · 그 밖의 값(판 글자 · 종료값 · 설정 값)은 같은 이름의 `.check.json` 으로 — 사람이 읽는 판정 요약(① 접속 준비 · ② 디스크 점검 설치 · ③ 수집)을 함께 찍는다.
 *  · 결과 파일은 사용자가 준 **남의 파일**이다 — 줄 수 · 줄 길이 · 파일 크기 상한 · 아는 키만 · 값은 글자 규칙을 지난 것만 싣는다.
 *
 * 사용: node scripts/focusmon-fixture.mjs <결과 파일> [--name 이름] [--out 폴더] [--dry]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../server/src/util/isMainModule.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FIX_DIR = path.join(ROOT, 'server', 'test', 'fixtures', 'focusmon');
export const MAX_BYTES = 8 * 1024 * 1024;
export const MAX_LINES = 200_000;
const LINE_MAX = 4096;
/** 결과 파일에서 받는 키(이 밖은 버린다) — 확인 도구가 쓰는 이름과 같다(시험 대조). */
export const KNOWN_KEYS = Object.freeze(['date', 'kernel', 'release', 'user', 'bash', 'sudo', 'openssh', 'script', 'coreutils', 'python3', 'selinux', 'have', 'home-opts', 'usrlocal', 'usrlocal-fstype',
  'timeout-term', 'timeout-kill', 'script-qc', 'sudo-n', 'sudo-l-self', 'sshd-T', 'pubkeyauthentication', 'authorizedkeysfile', 'authenticationmethods', 'usepam', 'strictmodes', 'permitrootlogin', 'subsystem',
  'allowusers-count', 'denyusers-count', 'allowgroups-count', 'denygroups-count', 'sshd-T-C', 'includedir', 'requiretty', 'disk-audit-sudoers', 'l-U-denied', 'l-U-root']);
const VAL_RE = /^[\x20-\x7e]{0,160}$/;

/** 결과 글 → { version, keys, collect:[줄], collectRc } (순수 — 시험 고정). 형식이 아니면 throw. */
export function parseCheck(text) {
  const t = String(text ?? '');
  if (t.length > MAX_BYTES) throw new Error(`결과 파일이 ${MAX_BYTES} 바이트를 넘습니다`);
  const lines = t.split('\n');
  if (lines.length > MAX_LINES) throw new Error(`결과 파일이 ${MAX_LINES} 줄을 넘습니다`);
  const head = /^##CK 1 ([0-9a-f]{12})$/.exec(lines[0] || '');
  if (!head) throw new Error('확인 도구의 결과 파일이 아닙니다(첫 줄 ##CK 1 <판본>)');
  const keys = Object.create(null); const collect = []; let sec = ''; let collectRc = null; let ended = false;
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i].length > LINE_MAX ? lines[i].slice(0, LINE_MAX) : lines[i];
    if (l.startsWith('##CK ')) {
      const m = /^##CK (meta|sudo|sshd|sudoers|collect|collect-rc|end)(?: (\d{1,4}))?$/.exec(l);
      if (!m) { sec = ''; continue; }
      if (m[1] === 'collect-rc') { collectRc = m[2] != null ? Number(m[2]) : null; sec = ''; continue; }
      if (m[1] === 'end') { ended = true; sec = ''; continue; }
      sec = m[1];
      continue;
    }
    if (sec === 'collect') { collect.push(l); continue; }
    if (!sec) continue;
    const km = /^k ([a-z0-9-]{1,40})(?: (.*))?$/i.exec(l);
    if (!km || !KNOWN_KEYS.includes(km[1])) continue;
    const v = (km[2] ?? '').trim();
    keys[km[1]] = VAL_RE.test(v) ? v : '(글자 규칙 밖 — 버림)';
  }
  return { version: head[1], keys, collect, collectRc, ended };
}

/** 수집 원문 가리기 — HELLO 의 host 줄만(다른 줄은 해석기가 다시 읽을 원문 그대로). */
export function redactCollect(lines) {
  let inHello = false;
  return lines.map((l) => {
    if (l === '##HELLO 1') { inHello = true; return l; }
    if (inHello && l === '##END') { inHello = false; return l; }
    if (inHello && l.startsWith('host ')) return 'host redacted';
    return l;
  });
}

const num = (v) => (v != null && /^-?\d{1,6}$/.test(String(v).split(' ')[0]) ? Number(String(v).split(' ')[0]) : null);
const pyOk = (v) => { const m = /^(\d+)\.(\d+)/.exec(v || ''); return m ? (Number(m[1]) > 3 || (Number(m[1]) === 3 && Number(m[2]) >= 6)) : null; };
/**
 * 판정 요약(사람이 읽는 줄 · 순수). 확인 못 한 항목은 '확인 못 함'(값이 없다고 장애로 단정하지 않는다).
 * @returns {{area:'①'|'②'|'③', item:string, verdict:'ok'|'warn'|'unknown', note:string}[]}
 */
export function judgeCheck(c, { frames = 0 } = {}) {
  const k = c.keys; const out = [];
  const add = (area, item, verdict, note) => out.push({ area, item, verdict, note });
  const tc = k['sshd-T-C'];
  add('①', 'sshd -T -C(laddr · lport 꼴)', tc == null || tc === '-' ? 'unknown' : num(tc) === 0 ? 'ok' : 'warn', tc == null ? 'root 읽기 못 함(sudo -n 안 됨)' : num(tc) === 0 ? '받는다 — 접속 준비의 판정 그대로' : `거절(${tc}) — 접속 준비가 'sshd-unread' 로 멈춘다 · 판정 꼴을 바꿔야 함`);
  const ld = k['l-U-denied'];
  add('①', 'sudo -n -l -U <계정> <명령> — 허용 안 됨', ld == null ? 'unknown' : ld === '1 0' ? 'ok' : 'warn', ld == null ? 'root 읽기 못 함' : ld === '1 0' ? '종료 1 · 다른 글 없음 — 판정 그대로' : `종료 · 글 줄 수 ${ld} — 판정이 '모름(acct-sudo-unknown)' 으로 넘어간다`);
  const lr = k['l-U-root'];
  add('①', 'sudo -n -l -U root /bin/sh — 허용', lr == null ? 'unknown' : num(lr) === 0 ? 'ok' : 'warn', lr == null ? 'root 읽기 못 함' : num(lr) === 0 ? '종료 0 — 허용 판정 그대로' : `종료 ${lr} — root 가 셸을 허용받지 않은 서버(드묾)`);
  const sq = k['script-qc'];
  add('①', 'script -qc(가짜 터미널 · 표지)', sq == null ? 'unknown' : sq === '1' ? 'ok' : 'warn', sq == null ? 'script 없음' : sq === '1' ? '표지를 받는다' : '표지를 못 받음 — requiretty 서버의 판정이 모름이 된다');
  add('①', 'runuser', /\brunuser\b/.test(k.have || '') ? 'ok' : 'warn', /\brunuser\b/.test(k.have || '') ? '있음' : "없음 — 접속 준비가 'no-runuser' 로 멈춘다");
  add('①', 'restorecon · SELinux', k.selinux ? 'ok' : 'unknown', `SELinux ${k.selinux || '모름'} · restorecon ${/\brestorecon\b/.test(k.have || '') ? '있음' : '없음'}`);
  add('①', 'sshd 허용 · 거부 목록', k['allowgroups-count'] == null ? 'unknown' : (num(k['allowgroups-count']) || num(k['denygroups-count'])) ? 'warn' : 'ok',
    k['allowgroups-count'] == null ? 'root 읽기 못 함' : `AllowUsers ${k['allowusers-count']} · DenyUsers ${k['denyusers-count']} · AllowGroups ${k['allowgroups-count']} · DenyGroups ${k['denygroups-count']}(그룹 목록이 있으면 접속 준비는 멈춘다 — 'sshd-groups')`);
  const sn = k['sudo-n'];
  add('②', 'sudo -n(비밀번호 · tty)', sn == null ? 'unknown' : /\bok$/.test(sn) ? 'ok' : 'warn', sn == null ? '모름' : `이 계정 ${sn.split(' ')[1] || '?'} — 설치 계정이 이렇게 보이면 ${/\btty$/.test(sn) ? "'sudo-tty'" : /\bpassword$/.test(sn) ? "'sudo-password'" : '그대로 설치'}`);
  add('②', 'requiretty(sudoers)', k.requiretty == null || k.requiretty === '-' ? 'unknown' : num(k.requiretty) > 0 ? 'warn' : 'ok', k.requiretty == null ? 'root 읽기 못 함' : `${k.requiretty}줄 — 설치 파일은 Defaults!<실행 파일> !requiretty 를 함께 넣는다`);
  add('②', 'includedir /etc/sudoers.d', k.includedir == null || k.includedir === '-' ? 'unknown' : num(k.includedir) > 0 ? 'ok' : 'warn', k.includedir == null || k.includedir === '-' ? 'root 읽기 못 함' : num(k.includedir) > 0 ? '있음' : "없음 — 설치가 'no-includedir' 로 멈춘다");
  add('②', 'SFTP', /sftp/.test(k.subsystem || '') || /sftp-server/.test(k.have || '') ? 'ok' : 'unknown', k.subsystem ? `subsystem ${k.subsystem}` : 'sshd 설정을 못 읽음(sftp-server 파일 유무만)');
  add('②', '홈 마운트(noexec)', k['home-opts'] ? (/(^|,)noexec(,|$)/.test(k['home-opts']) ? 'warn' : 'ok') : 'unknown', k['home-opts'] ? (/(^|,)noexec(,|$)/.test(k['home-opts']) ? '홈이 noexec — 설치 · 준비 파일은 /bin/sh 로 읽혀 돈다(실행 권한 불필요 · 추정)' : 'noexec 아님') : '모름');
  add('②', 'python3 3.6+', pyOk(k.python3) == null ? 'unknown' : pyOk(k.python3) ? 'ok' : 'warn', k.python3 ? `python3 ${k.python3}` : '없음 — 점검 프로그램이 돌지 않는다(설치는 됨 · nopy)');
  add('②', 'timeout -k(원격 시한)', k['timeout-kill'] == null ? 'unknown' : k['timeout-term'] === '124' && k['timeout-kill'] === '137' ? 'ok' : 'warn', k['timeout-kill'] == null ? 'timeout 없음 — 원격 시한 없이 돈다' : `TERM ${k['timeout-term']} · KILL ${k['timeout-kill']}(기대 124 · 137)`);
  add('②', '/usr/local 권한 · 파일시스템', k.usrlocal ? (/^(0:0:7[0-5][0-5] ?){3}$/.test(k.usrlocal) ? 'ok' : 'warn') : 'unknown', `${k.usrlocal || '모름'} · ${k['usrlocal-fstype'] || '모름'}`);
  add('③', '수집 원문', frames >= 2 ? 'ok' : 'warn', `프레임 ${frames}개 · 끝 ${c.collectRc ?? '모름'}(124 = 정해 둔 초에 멈춤)`);
  return out;
}

/** 이름 규칙(파일 이름에 들어간다). */
export const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,40}$/;
export function fixtureBase(c, name) {
  const rel = /release (\d+)\.(\d+)/i.exec(c.keys.release || '');
  const ver = rel ? `${rel[1]}.${rel[2]}` : 'unknown';
  return `rhel-${ver}-${name}`;
}

async function main(argv) {
  const args = argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  if (!file) { console.error('사용법: node scripts/focusmon-fixture.mjs <결과 파일> [--name 이름] [--out 폴더] [--dry]'); return 64; }
  const name = opt('--name') || 'site';
  if (!NAME_RE.test(name)) { console.error('이름은 영문 소문자 · 숫자 · . _ - (41자까지)입니다.'); return 64; }
  const st = fs.lstatSync(file);
  if (!st.isFile()) { console.error('일반 파일이 아닙니다.'); return 66; }
  if (st.size > MAX_BYTES) { console.error(`${MAX_BYTES} 바이트를 넘습니다.`); return 66; }
  const c = parseCheck(fs.readFileSync(file, 'utf8'));
  const P = await import(path.join(ROOT, 'server', 'src', 'focusmon', 'parse.js'));
  const red = redactCollect(c.collect);
  let frames = 0; let hello = null;
  const p = P.createFrameParser({ onHello: (h) => { hello = h; }, onFrame: () => { frames += 1; } });
  for (const l of red) p.push(l);
  const verdicts = judgeCheck(c, { frames });
  for (const v of verdicts) console.log(`${v.area} ${v.verdict === 'ok' ? '✔' : v.verdict === 'warn' ? '⚠' : '?'} ${v.item} — ${v.note}`);
  if (frames < 2 || !hello?.isLinux) { console.error(`수집 원문을 포탈 해석기로 읽지 못했습니다(프레임 ${frames} · 리눅스 ${hello?.isLinux ?? '모름'}) — 픽스처를 쓰지 않습니다.`); return 1; }
  const base = fixtureBase(c, name);
  const outDir = opt('--out') || FIX_DIR;
  if (args.includes('--dry')) { console.log(`(쓰지 않음) ${path.join(outDir, `${base}.txt`)}`); return 0; }
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of [`${base}.txt`, `${base}.check.json`]) if (fs.existsSync(path.join(outDir, f))) { console.error(`이미 있습니다(덮어쓰지 않습니다): ${f} — --name 을 바꾸세요.`); return 73; }
  let end = red.length; while (end > 0 && red[end - 1] === '') end -= 1;   // 끝 빈 줄(정규식 없이 — 남의 파일)
  fs.writeFileSync(path.join(outDir, `${base}.txt`), `${red.slice(0, end).join('\n')}\n`, { flag: 'wx' });
  fs.writeFileSync(path.join(outDir, `${base}.check.json`), `${JSON.stringify({ tool: c.version, keys: { ...c.keys }, collectRc: c.collectRc, frames, verdicts }, null, 2)}\n`, { flag: 'wx' });
  console.log(`썼습니다: ${path.relative(ROOT, path.join(outDir, `${base}.txt`))} · ${base}.check.json`);
  return 0;
}

// 진입 판정은 공용 util/isMainModule.js 하나(실제 경로 · 확장자 없는 진입 — 링크로 불리면 출력 없이 끝 코드 0 으로 끝나던 결함).
if (isMainModule(import.meta)) {
  main(process.argv).then((rc) => process.exit(rc)).catch((e) => { console.error(String(e?.message || e).slice(0, 300)); process.exit(1); });
}
