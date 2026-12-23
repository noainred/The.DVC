#!/usr/bin/env node
/**
 * sshaccess/inboxImportCli.js — **개인키를 받는 곳(ssh-keys-inbox)에 놓는 콘솔 도구**(v3.83.0 묶음 C ⑨ — 11-20 남은 일 '엣지 OS root 키 가져오기 콘솔 도구').
 *
 * 왜: 집중 모니터링 접속 준비(v3.18.0)는 법인 공통 계정(root)의 키를 쓴다. 엣지 노드가 맡은 서버의 root 키는 그 엣지 OS 에 있는데, 화면에 붙여 넣으려면
 *   키를 사람 PC 로 옮겨야 했다(컨펌 ⑮ '엣지 OS root 키 등록은 사람이 한다 — 콘솔 도구 없음'). 이 도구는 키를 **그 노드 안에서** 받는 곳으로만 옮긴다.
 *
 * 하는 일 · 하지 않는 일(불변조건 — sshaccess/CLAUDE.md '받는 곳'):
 *  · **키 저장소(ssh-keys.json)에 쓰지 않는다** — 돌고 있는 포탈이 저장소를 쥐고 있고, 밖에서 바꾸면 바꿔치기(`keyStore.diskDrift`)로 본다.
 *    받는 곳에 0600 파일을 하나 놓을 뿐이고, **승인은 화면에서 설정 소유자 등급 + 본인 OTP**(지문 · 내용 해시를 사람이 본 뒤)다.
 *  · 법인은 **등록된 vCenter id** 만(받는 곳 폴더 = 법인 폴더 — 모르는 이름은 화면이 '알 수 없는 폴더' 로만 보인다).
 *  · 폴더 어느 조각이든 심볼릭 링크면 멈춘다 · 파일은 O_EXCL | O_NOFOLLOW 0600 으로 새로 만든다(있으면 덮지 않는다).
 *  · 키는 쓰기 **전에** 포탈과 같은 판정(`keyParse.parsePrivateKey`)으로 본다 — 키가 아니면 아무것도 만들지 않는다. 키 내용은 어디에도 찍지 않는다(지문만).
 *  · root 로 직접 돌지 않는다 — 앱 트리는 서비스 계정이 고칠 수 있다. root 가 읽어야 하는 키 파일은 root 소유 런처(`vmware-portal-keys` —
 *    `packaging/offline/release-verify-lib.sh vp_write_launcher keys`)가 열어 표준 입력으로 넘긴다(`--stdin`).
 *
 * 사용(설치본):
 *   sudo vmware-portal-keys list
 *   sudo vmware-portal-keys import /root/.ssh/id_ed25519 --corp <vCenter id> [--server <서버 이름>] [--name <파일 이름>]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadVcenterConfig, vcenterRegistryUnknown } from '../config.js';
import { parsePrivateKey, KEY_REJECT } from '../bmusage/onboard/keyParse.js';
import { inboxDir, inboxPathOf, folderSlug, serverSlug, MAX_FILE_BYTES } from './inbox.js';
import { isMainModule } from '../util/isMainModule.js';

const C = fs.constants;
export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const EXIT = Object.freeze({ ok: 0, usage: 2, corp: 3, key: 4, path: 5, exists: 6, io: 7, registry: 8 });

/** 인자 → { cmd, file, stdin, corp, server, name } | { error }. 순수. */
export function parseArgs(argv) {
  const a = Array.isArray(argv) ? argv.map(String) : [];
  const o = { cmd: '', file: '', stdin: false, corp: '', server: '', name: '' };
  const rest = [];
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const val = () => { if (i + 1 >= a.length) return null; i += 1; return a[i]; };
    if (x === '--stdin') o.stdin = true;
    else if (x === '--corp' || x === '--server' || x === '--name') { const v = val(); if (v == null) return { error: `${x} 뒤에 값이 없습니다.` }; o[x.slice(2)] = v; }
    else if (x === '-h' || x === '--help') return { cmd: 'help' };
    else if (x.startsWith('-')) return { error: `모르는 옵션: ${x.slice(0, 40)}` };
    else rest.push(x);
  }
  o.cmd = rest[0] || 'help';
  if (o.cmd === 'import') {
    if (rest.length > 2) return { error: '키 파일은 하나만 줍니다.' };
    o.file = rest[1] || '';
    if (!o.stdin && !o.file) return { error: '키 파일 경로를 주세요(또는 --stdin).' };
    if (o.stdin && o.file) return { error: '--stdin 과 파일 경로를 함께 줄 수 없습니다.' };
    if (!o.corp) return { error: '--corp <vCenter id> 가 필요합니다(목록: list).' };
    if (o.name && !NAME_RE.test(o.name)) return { error: '--name 은 영문 · 숫자 · . _ - 로 64자 안(첫 글자는 영문 · 숫자)입니다.' };
  } else if (o.cmd !== 'list' && o.cmd !== 'help') return { error: `모르는 명령: ${o.cmd.slice(0, 40)}` };
  return o;
}

/** 기본 파일 이름 — 'root-<호스트>-<YYYYMMDD-HHMMSS>'(키 내용 · 사람 이름을 싣지 않는다). 순수(시각 · 호스트 이름을 받는다). */
export function defaultName(hostname, now = Date.now()) {
  const h = String(hostname || 'node').split('.')[0].replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32) || 'node';
  const d = new Date(now); const p = (n) => String(n).padStart(2, '0');
  return `root-${h}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`.replace(/^[^A-Za-z0-9]/, 'r');
}

/** 등록된 법인(vCenter) — 읽기만(등록부를 옮기거나 고치지 않는다). 못 읽었으면 { error }. */
export function knownCorps() {
  let r;
  try { r = loadVcenterConfig(); } catch (e) { return { error: `vCenter 등록부를 읽지 못했습니다(${String(e?.code || 'error').slice(0, 16)}) — 법인을 확인할 수 없어 멈춥니다.` }; }
  const why = r.readError || vcenterRegistryUnknown(r)?.text;   // 손상(형식 오류 · 보존본만 남음)도 '등록된 법인 없음' 이 아니다(공용 판정)
  if (why) return { error: `vCenter 등록부를 읽지 못했습니다(${why}) — 법인을 확인할 수 없어 멈춥니다.` };
  const list = (r.vcenters || []).filter((v) => v && typeof v.id === 'string' && v.id).map((v) => ({ id: v.id, name: typeof v.name === 'string' ? v.name.slice(0, 80) : '' }));
  return { list };
}

async function readStdin(max) {
  const chunks = []; let n = 0;
  for await (const c of process.stdin) { n += c.length; if (n > max) return { error: 'too-long' }; chunks.push(c); }
  return { text: Buffer.concat(chunks).toString('utf8') };
}

/** 서비스 계정이 직접 읽는 키 파일(런처 없이 — 예: 서비스 계정으로 로그인한 경우). 링크 · 일반 파일이 아님 · 남이 읽을 수 있음은 거절. */
function readKeyFile(file) {
  if (!path.isAbsolute(file)) return { error: '키 파일은 절대 경로로 주세요.' };
  let fd;
  try { fd = fs.openSync(file, C.O_RDONLY | (C.O_NOFOLLOW || 0) | (C.O_NONBLOCK || 0) | (C.O_NOCTTY || 0)); } catch (e) {
    return { error: e?.code === 'ELOOP' ? '키 파일이 심볼릭 링크입니다 — 실제 파일 경로를 주세요.' : e?.code === 'ENOENT' ? '키 파일이 없습니다.' : `키 파일을 열지 못했습니다(${String(e?.code || 'error').slice(0, 16)}).` };
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { error: '일반 파일이 아닙니다.' };
    if (st.mode & 0o077) return { error: `다른 계정이 읽을 수 있는 키 파일입니다(권한 ${(st.mode & 0o777).toString(8)}) — chmod 600 뒤 다시 하세요(받는 곳도 이런 키를 승인하지 않습니다).` };
    if (st.size > MAX_FILE_BYTES) return { error: 'too-long' };
    const buf = Buffer.alloc(st.size); let off = 0;
    while (off < st.size) { const n = fs.readSync(fd, buf, off, st.size - off, off); if (n <= 0) break; off += n; }
    return { text: buf.subarray(0, off).toString('utf8') };
  } finally { try { fs.closeSync(fd); } catch { /* */ } }
}

/** p 가 심볼릭 링크가 아닌 디렉터리인가 — 없으면 0700 으로 만든다. */
function ensureRealDir(p) {
  try { fs.mkdirSync(p, { mode: 0o700 }); } catch (e) { if (e?.code !== 'EEXIST') return `폴더를 만들지 못했습니다(${String(e?.code || 'error').slice(0, 16)}): ${p}`; }
  let st; try { st = fs.lstatSync(p); } catch (e) { return `폴더를 확인하지 못했습니다(${String(e?.code || 'error').slice(0, 16)}): ${p}`; }
  if (st.isSymbolicLink()) return `심볼릭 링크라 쓰지 않습니다: ${p}`;
  if (!st.isDirectory()) return `폴더가 아닙니다: ${p}`;
  return '';
}

/**
 * 받는 곳에 키 파일을 놓는다. 반환 { ok, path, fingerprint, algo, bits } | { ok:false, code, message }.
 * dir 은 inboxPathOf(corp, server) — 받는 곳 루트부터 한 조각씩 링크가 아닌 폴더인지 본다(만들면서).
 */
export function placeKey({ text, corp, server = '', name }) {
  const p = parsePrivateKey(text);
  if (!p.ok && p.code !== 'need-passphrase') return { ok: false, code: 'key', message: KEY_REJECT[p.code] || p.reason || '키가 아닙니다.' };
  const base = inboxDir();
  const rel = server ? [folderSlug(corp), 'servers', serverSlug(server)] : [folderSlug(corp), 'common'];
  if (!rel[0] || (server && !rel[2])) return { ok: false, code: 'path', message: '법인 · 서버 이름으로 폴더를 정하지 못했습니다.' };
  let cur = base;
  for (const seg of ['', ...rel]) {
    cur = seg ? path.join(cur, seg) : cur;
    const issue = ensureRealDir(cur);
    if (issue) return { ok: false, code: 'path', message: issue };
  }
  if (cur !== inboxPathOf(corp, server)) return { ok: false, code: 'path', message: '받는 곳 경로가 포탈의 판정과 다릅니다.' };
  const file = path.join(cur, name);
  let fd;
  try { fd = fs.openSync(file, C.O_WRONLY | C.O_CREAT | C.O_EXCL | (C.O_NOFOLLOW || 0), 0o600); } catch (e) {
    if (e?.code === 'EEXIST') return { ok: false, code: 'exists', message: `같은 이름의 파일이 이미 있습니다 — --name 으로 다른 이름을 주세요: ${file}` };
    return { ok: false, code: 'io', message: `파일을 만들지 못했습니다(${String(e?.code || 'error').slice(0, 16)}).` };
  }
  try {
    fs.fchmodSync(fd, 0o600);
    const buf = Buffer.from(text.endsWith('\n') ? text : `${text}\n`, 'utf8');
    let off = 0; while (off < buf.length) off += fs.writeSync(fd, buf, off, buf.length - off);
    fs.fsyncSync(fd);
  } catch (e) {
    try { fs.closeSync(fd); } catch { /* */ } fd = null;
    try { fs.unlinkSync(file); } catch { /* */ }
    return { ok: false, code: 'io', message: `파일을 쓰지 못했습니다(${String(e?.code || 'error').slice(0, 16)}) — 만든 파일은 지웠습니다.` };
  } finally { if (fd != null) try { fs.closeSync(fd); } catch { /* */ } }
  return { ok: true, path: file, fingerprint: p.ok ? p.fingerprint : '', algo: p.ok ? p.algo : '', bits: p.ok ? p.bits : null, encrypted: !p.ok };
}

const HELP = `받는 곳(ssh-keys-inbox)에 개인키를 놓는 도구 — 승인은 포탈 화면(설정 소유자 + OTP)에서 합니다.

  list                                   등록된 법인(vCenter id)과 받는 곳 경로
  import <키 파일> --corp <vCenter id> [--server <서버 이름>] [--name <파일 이름>]
  import --stdin   --corp <vCenter id> ...   (root 소유 런처가 키를 넘길 때)

  · 키 파일은 0600(남이 읽을 수 없음)이어야 합니다. root 키는 'sudo vmware-portal-keys import …' 로 넘기세요.
  · 이 도구는 키 저장소를 바꾸지 않습니다 — 화면 '설정 › SSH 공용 접속 › 받는 곳' 에서 지문을 확인하고 승인하세요.`;

export async function main(argv = process.argv.slice(2), { out = (s) => process.stdout.write(`${s}\n`), err = (s) => process.stderr.write(`${s}\n`), hostname = os.hostname(), now = Date.now(), stdinText = null } = {}) {
  // root 로는 root 소유 런처가 부를 때만(VP_LAUNCHER=1 — 서비스 계정이 root 인 설치본은 앱 트리도 root 소유다). 이 검사는 안내다 — 경계는 런처가 권한을 내리는 것.
  if (typeof process.getuid === 'function' && process.getuid() === 0 && process.env.VP_LAUNCHER !== '1') {
    err('✖ root 로 직접 돌지 않습니다(앱 트리는 서비스 계정이 고칠 수 있다) — sudo vmware-portal-keys 로 실행하세요.');
    return EXIT.usage;
  }
  const o = parseArgs(argv);
  if (o.error) { err(`✖ ${o.error}`); err(HELP); return EXIT.usage; }
  if (o.cmd === 'help') { out(HELP); return EXIT.ok; }
  const corps = knownCorps();
  if (corps.error) { err(`✖ ${corps.error}`); return EXIT.registry; }
  if (o.cmd === 'list') {
    if (!corps.list.length) { out('등록된 vCenter(법인)가 없습니다 — 이 노드의 설정 › vCenter 등록에서 먼저 등록하세요.'); return EXIT.ok; }
    out(`받는 곳: ${inboxDir()}`);
    for (const c of corps.list) out(`  ${c.id}${c.name && c.name !== c.id ? `  (${c.name})` : ''}  →  ${inboxPathOf(c.id)}`);
    return EXIT.ok;
  }
  if (!corps.list.some((c) => c.id === o.corp)) { err(`✖ 등록된 vCenter id 가 아닙니다: ${o.corp.slice(0, 80)} — 'list' 로 확인하세요(받는 곳 폴더 = 법인).`); return EXIT.corp; }
  const got = o.stdin ? (stdinText != null ? (Buffer.byteLength(stdinText) > MAX_FILE_BYTES ? { error: 'too-long' } : { text: stdinText }) : await readStdin(MAX_FILE_BYTES)) : readKeyFile(o.file);
  if (got.error) { err(`✖ ${got.error === 'too-long' ? KEY_REJECT['too-long'] : got.error}`); return EXIT.key; }
  const name = o.name || defaultName(hostname, now);
  const r = placeKey({ text: got.text, corp: o.corp, server: o.server, name });
  if (!r.ok) { err(`✖ ${r.message}`); return EXIT[r.code] || EXIT.io; }
  out(`✔ 받는 곳에 놓았습니다: ${r.path}`);
  out(r.encrypted ? '  passphrase 로 잠긴 키입니다 — 승인할 때 화면에서 passphrase 를 넣으세요(지문은 그때 보입니다).' : `  지문 ${r.fingerprint} · ${r.algo}${r.bits ? ` ${r.bits}비트` : ''}`);
  out('  다음: 포탈 화면 › 설정 › SSH 공용 접속 › 받는 곳 — 이 지문을 확인하고 승인(OTP)하세요.');
  out('        집중 모니터링 접속 준비에 쓰려면 승인한 키의 허용 기능에 \'집중 모니터링 접속 준비\' 를 켜고 법인 공통 계정(root)의 키로 정하세요.');
  if (o.server) out(`  ⓘ 서버 폴더는 SSH 공용 접속에 등록된 서버 이름(대소문자 무시 · 그 법인)과 같아야 합니다 — 다르면 화면에 '알 수 없는 폴더' 로 보입니다.`);
  out('  ⓘ 원본 키 파일은 그대로 있습니다. 승인하면 받는 곳의 사본은 포탈이 지웁니다.');
  return EXIT.ok;
}

// 진입 판정은 공용 util/isMainModule.js 하나(실제 경로 · 확장자 없는 진입 — 링크로 불리면 출력 없이 끝 코드 0 으로 끝나던 결함).
if (isMainModule(import.meta)) {
  main().then((c) => process.exit(c), (e) => { process.stderr.write(`✖ ${String(e?.message || e).slice(0, 200)}\n`); process.exit(EXIT.io); });
}
