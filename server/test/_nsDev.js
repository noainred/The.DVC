/**
 * 사설 마운트 이름공간 하네스(ossecDbg6I · ossecDbg10I)가 임시 루트에 장치를 다는 줄 · 호스트 장치 상태 — 한 벌(반증 12회차 I L-4 · L-5).
 *
 *  · /dev 를 통째로 묶지 않는다(rbind 면 안쪽 스크립트의 rm · mv 가 호스트 /dev 를 바꾼다 — 11회차 변이 실행 중 호스트 /dev/null 이 보통 파일로 바뀌었다).
 *    쓰는 장치 다섯만 하나씩 bind 한다 — 묶인 자리는 지우기 · 이름 바꾸기 · 덮어 옮기기가 EBUSY 라 호스트 장치가 그대로다.
 *  · bind 는 같은 inode 라 안쪽의 chmod · chown 은 호스트 장치의 권한 · 소유를 바꾼다(12회차 L-5 재현) — 그래서 장치마다 remount,bind,ro 로 다시 단다
 *    (장치 읽기 · 쓰기는 그대로 되고 chmod · chown · touch 는 EROFS). 안쪽 root 가 일부러 다시 rw 로 달면 막지 못한다 — 사고를 막는 격리지 경계가 아니다
 *    (/proc 도 쓰기 가능한 bind 다).
 *  · 단언은 종류 · 장치 번호 · 권한(특수 비트 포함) · 소유(uid:gid) · inode — 12회차 L-5: 예전 devOf 는 uid · gid 를 보지 않아 chown 을 놓쳤다.
 *  · 장치 원본 폴더를 바꿀 수 있다(src) — 하네스 자체를 시험할 때 호스트 /dev 대신 mknod 로 만든 대역 장치 폴더를 건다(ossecDbg12I — 호스트 /dev 에 변이를 걸지 않는다).
 *  · 반증 16회차 I16-4(구조 다시 설계): 저장소 시험의 **묶기 종류 mount 는 이 파일 안에서만** 쓴다(아래 '묶기 mount 스윕 — 허용 목록'). 하네스가 쓰던 임시 루트 바탕 줄
 *    (호스트 /usr · lib 폴더 읽기 전용 · 시험 폴더 · /proc — ossecDbg6I · 10I) · 옛 꼴 재현 줄(대역 장치 폴더 전용 — ossecDbg12I)도 여기 함수로 옮겼다.
 */
import fs from 'node:fs';
import path from 'node:path';

export const NS_DEVS = ['null', 'zero', 'random', 'urandom', 'tty'];

/** 바깥 스크립트(unshare -m 안 · 변수 RT = 임시 루트) 에 넣는 줄 — 장치 다섯을 하나씩 bind 하고 읽기 전용으로 다시 단 뒤 fd · 표준 입출력 링크를 둔다 */
export function nsDevMountLines(src = '/dev') {
  if (!/^\/[A-Za-z0-9._/-]*$/.test(src)) throw new Error(`장치 원본 폴더 경로가 이상하다: ${src}`);
  return [
    `for n in ${NS_DEVS.join(' ')}; do : > "$RT/dev/$n"; mount --bind "${src}/$n" "$RT/dev/$n"; mount -o remount,bind,ro "$RT/dev/$n"; done`,
    'ln -s /proc/self/fd "$RT/dev/fd"; ln -s /proc/self/fd/0 "$RT/dev/stdin"; ln -s /proc/self/fd/1 "$RT/dev/stdout"; ln -s /proc/self/fd/2 "$RT/dev/stderr"',
  ].join('\n');
}

/** 장치 하나의 모습 — 링크를 따라가지 않는다(lstat) */
export function devOf(f) {
  try {
    const x = fs.lstatSync(f);
    return `${x.isCharacterDevice() ? 'c' : 'x'} ${x.rdev} ${(x.mode & 0o7777).toString(8)} ${x.uid}:${x.gid} ${x.ino}`;
  } catch { return 'absent'; }
}

/** 장치 다섯의 모습(이름 · devOf) — 하네스 앞뒤로 견준다 */
export function devState(src = '/dev') {
  return NS_DEVS.map((n) => `${n} ${devOf(path.join(src, n))}`);
}

/**
 * chroot 없이 이름공간 안의 /dev 자체를 가리는 하네스(secResidual1127G2Sudo G4 — 가짜 /dev/log)의 줄 — 반증 13회차 I · 사용자 결정 4.
 *  예전 G4 는 호스트 /dev 를 통째로(쓰기 가능) 이름공간 안 폴더에 묶은 뒤 /dev 를 tmpfs 로 가리고 그 폴더에서 장치를 꺼내 묶었다 — 안쪽에서 그 폴더를 지우거나 바꾸면
 *  호스트 /dev 가 바뀌는 꼴(11회차 사고와 같은 꼴 · 12회차 스윕이 못 잡음)이었다. 이제 장치 다섯을 **하나씩 · 읽기 전용으로** 무대 폴더(stage)에 묶고(nsDevMountLines 그대로)
 *  /dev 를 tmpfs 로 가린 뒤 무대의 장치를 /dev/<이름> 에 다시 묶는다(읽기 전용으로 다시 단다) — 호스트 /dev 를 통째로 묶는 줄이 없다. 부르는 쪽은 앞뒤로 devState() 를 견준다.
 *  stage 는 셸 식(예: '"$W/devstage"') — 그 아래 dev/ 에 빈 파일 다섯이 남는다(이름공간이 끝나면 묶음은 사라지고 빈 파일만 — 부르는 쪽이 임시 폴더째 지운다).
 */
export function nsDevCoverLines(stage, src = '/dev') {
  if (!/^"\$[A-Za-z_][A-Za-z0-9_]*\/[A-Za-z0-9._/-]+"$/.test(stage)) throw new Error(`무대 폴더 식이 이상하다: ${stage}`);
  return [
    `RT=${stage}; mkdir -p "$RT/dev"`,
    nsDevMountLines(src),
    'mount -t tmpfs -o mode=0755 tmpfs /dev',
    `for n in ${NS_DEVS.join(' ')}; do : > "/dev/$n"; mount --bind "$RT/dev/$n" "/dev/$n"; mount -o remount,bind,ro "/dev/$n"; done`,
    'ln -s /proc/self/fd /dev/fd; ln -s /proc/self/fd/0 /dev/stdin; ln -s /proc/self/fd/1 /dev/stdout; ln -s /proc/self/fd/2 /dev/stderr',
  ].join('\n');
}

/**
 * chroot 임시 루트의 바탕(ossecDbg6I · ossecDbg10I 바깥 스크립트 — 변수 RT = 임시 루트 · W = 시험 폴더 · NODEDIR = node 폴더) — 반증 16회차 I16-4 로 시험 파일에서 옮겼다(줄은 그대로).
 *  호스트 /usr · lib 폴더는 읽기 전용으로 다시 단다 · /w(시험 폴더) · /proc 는 쓰기 가능한 bind(사고 방지 격리지 경계가 아니다 — 위 머리말) · 장치는 nsDevMountLines.
 *  usrLocal — /usr/local 을 tmpfs 로(콘솔 도구 · 방화벽 래퍼 자리 · 10I) · hostNode — "$NODEDIR" 를 /hostnode 에 읽기 전용으로(10I).
 */
export function nsRootBaseLines({ usrLocal = false, hostNode = false } = {}) {
  return [
    'mount --bind /usr "$RT/usr"; mount -o remount,bind,ro "$RT/usr"',
    ...(usrLocal ? ['mount -t tmpfs -o mode=0755 tmpfs "$RT/usr/local"; mkdir -p "$RT/usr/local/bin" "$RT/usr/local/libexec" "$RT/usr/local/sbin"'] : []),
    ...(hostNode ? ['mount --bind "$NODEDIR" "$RT/hostnode"; mount -o remount,bind,ro "$RT/hostnode"'] : []),
    'mount --bind "$W" "$RT/w"; mount --bind /proc "$RT/proc" 2>/dev/null || true',
    nsDevMountLines(),
    'for l in bin lib lib64 lib32 libx32 sbin; do',
    '  if [[ -L /$l ]]; then ln -s "$(readlink /$l)" "$RT/$l"',
    '  elif [[ -d /$l ]]; then mkdir -p "$RT/$l"; mount --bind "/$l" "$RT/$l"; mount -o remount,bind,ro "$RT/$l"; fi',
    'done',
  ].join('\n');
}

/** 대역 장치 폴더인가(호스트 /dev · 그것을 품은 폴더 · 호스트 장치 그 자체가 아님) — 아니면 던진다(옛 꼴 재현이 호스트 /dev 에 닿지 않게) */
function assertFakeDevDir(src) {
  if (!/^\/[A-Za-z0-9._/-]+$/.test(String(src))) throw new Error(`대역 장치 폴더 경로가 이상하다: ${src}`);
  const real = fs.realpathSync(src);
  const hostDev = fs.realpathSync('/dev');
  if (real === '/' || real === hostDev || hostDev.startsWith(`${real}/`)) throw new Error(`대역 장치 폴더가 아니다(호스트 /dev 이거나 그것을 품는다): ${src}`);
  for (const n of NS_DEVS) {
    const a = fs.lstatSync(path.join(real, n));
    if (!a.isCharacterDevice()) throw new Error(`대역 장치 ${n} 이 문자 장치가 아니다: ${src}`);
    let h = null;
    try { h = fs.lstatSync(path.join(hostDev, n)); } catch { /* 호스트에 없음 */ }
    if (h && h.dev === a.dev && h.ino === a.ino) throw new Error(`호스트 장치 그 자체다(${n}): ${src}`);
  }
}
/**
 * 옛 꼴 재현 줄 — 반증 12회차 I L-5 '단언이 잡는다'(ossecDbg12I) 전용. **대역 장치 폴더(mknod)에만** 쓴다 — 호스트 /dev 면 던진다(assertFakeDevDir).
 *  kind 'rbind' — 장치 폴더 통째 rbind(11회차 사고의 꼴) · 'bind-rw' — 하나씩 묶되 읽기 전용으로 다시 달지 않음(12회차 L-5 의 꼴).
 */
export function nsLegacyDevLines(src, kind) {
  assertFakeDevDir(src);
  if (kind === 'rbind') return `mount --rbind "${src}" "$RT/dev"`;
  if (kind === 'bind-rw') return `for n in ${NS_DEVS.join(' ')}; do : > "$RT/dev/$n"; mount --bind "${src}/$n" "$RT/dev/$n"; done`;
  throw new Error(`옛 꼴 종류: ${kind}`);
}

/* ── 묶기 mount 스윕 — 허용 목록(반증 16회차 I16-4 · 구조 다시 설계) ───────────────────────────────────────────────────────────────────────────
 *  12 → 13 → 14 → 16회차에 걸쳐 '인자가 통째 /dev 로 풀리는 mount' 의 꼴(금지 목록)을 늘렸지만 회차마다 새 꼴이 남았다(16회차 반증 탐침 45개 가운데 29개가 기대와 다름 —
 *  배열 판의 경로 접두 · 배열 가운데의 mount(sudo · unshare 뒤) · 튜플 · 목록 더하기 · 따옴표 · 백틱 명령 이름 · --source= · $'…' · 중괄호 펼침 · ${D%/} · 명령 변수 · 함수 감싸기 …).
 *  그래서 인자를 풀어 '/dev 인가' 를 판정하지 않는다 — **묶기 종류 mount 는 이 헬퍼(_nsDev.js) 안에서만** 쓴다(허용 목록 = 파일 · 그 안의 줄):
 *   ① findBindMounts — 원문의 mount 호출 가운데 묶기 종류(--bind · -B · --rbind · -R · --move · -M · -o 의 bind · rbind · 짧은 옵션 묶음)이거나 devtmpfs 이거나
 *      옵션을 정적으로 알 수 없는 것(위치 인자 $1 · "$@" · 풀리지 않는 배열 · 펼침 · concat · 목록 더하기 · 풀리지 않는 -o 값)을 **인자가 무엇이든** 모두 낸다.
 *   ② 저장소 시험 전체에서 BIND_ALLOWED_FILES(이 파일 · 표본 자료) 밖에 하나라도 있으면 실패(ossecDbg12I) · 이 파일 안의 묶기 줄은 정해 둔 줄뿐(ossecDbg17I 가 글자로 고정).
 *  mount 호출로 보는 것 — 셸: 낱말 mount(경로 접두 /bin · /sbin · /usr/(local/)(s)bin · 따옴표 "mount" · 'mount' · `mount` · $(command -v mount) · 그 값을 담은 셸 변수 $M) ·
 *   JS · 파이썬: 문자열 'mount'(같은 접두 · 백틱)나 그 값을 담은 이름이 목록([…] · (…))의 원소이거나 호출의 첫 인자일 때(뒤의 원소 · 둘째 인자가 인자다 —
 *   괄호로 감싼 원소 · JS 펼침 ...[…] · ...이름 · 파이썬 풀기 *[…] · *이름 은 같은 파일의 대입으로 풀고, 못 풀면 옵션을 알 수 없다) ·
 *   'mount' 뒤에 + 가 이어지는 식(명령 글을 이어 붙임 — 옵션을 알 수 없다). 주석 줄(# · // · /* · *)은 보지 않는다.
 *  ⚠ 남는 것(정적 근사 — 정직 기록): 셸 함수 · 별칭이 mount 를 다른 이름으로 감싸 그 이름으로 묶기 옵션을 넘기는 꼴 · 실행 중에 만든 명령 이름(printf -v · 문자열 계산)은
 *   못 본다 — 그래서 하네스는 앞뒤로 호스트 장치를 견주는 단언(devState)을 함께 둔다. mount 가 아닌 도구(bwrap --dev-bind · systemd-nspawn --bind · docker -v)는 보지 않는다.
 *   거짓 양성(글 · 단언 문자열 · 줄 끝 주석 안의 'mount --bind')은 걸리는 쪽이다 — 헬퍼 밖 시험에서는 그 글자를 쓰지 않는다(표본 자료 fixtures/devBindSweep.json 으로 옮긴다).
 */
export const BIND_ALLOWED_FILES = Object.freeze([path.join('server', 'test', '_nsDev.js'), path.join('server', 'test', 'fixtures', 'devBindSweep.json')]);
function stripQ(w) { return String(w).replace(/["'`]/g, ''); }
/** 파일 전체에서 변수 → 값 후보(셸 대입 · local/export · for 목록 · JS const/let/var/기본 인자 = '문자열' · 셸 ${이름:=값}) */
function collectVars(text) {
  const vars = new Map();
  const add = (k, v) => { if (!vars.has(k)) vars.set(k, new Set()); if (vars.get(k).size < 64) vars.get(k).add(v); };
  for (const m of text.matchAll(/(?:^|[\s;&|(`{])(?:(?:local|export|readonly|declare(?:\s+-[A-Za-z]+)*)\s+)?([A-Za-z_][A-Za-z0-9_]*)=(?:"([^"\n]*)"|'([^'\n]*)'|([^\s;&|)'"`]*))/g)) add(m[1], m[2] ?? m[3] ?? m[4] ?? '');
  for (const m of text.matchAll(/\bfor\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\s+([^;\n]*?)\s*(?:;|\n|\bdo\b)/g)) for (const w of m[2].split(/\s+/).filter(Boolean)) add(m[1], stripQ(w));
  for (const m of text.matchAll(/([A-Za-z_$][\w$]*)\s*=\s*(['"`])([^'"`\n]*)\2/g)) add(m[1], m[3]);
  for (const m of text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*):?=([^}\n]*)\}/g)) add(m[1], stripQ(m[2]));
  return vars;
}
/** 배열 대입 → 낱말 목록 후보(JS · 파이썬 `이름 = [ ... ]`(여러 줄) · 셸 `이름=( ... )`). 이름마다 최대 16벌. */
function collectArrays(text) {
  const arrs = new Map();
  const add = (k, list) => { if (!arrs.has(k)) arrs.set(k, []); if (arrs.get(k).length < 16) arrs.get(k).push(list); };
  for (const m of text.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*=\s*\[([^\]]*)\]/g)) add(m[1], m[2].split(',').map((x) => x.trim()).filter(Boolean));
  for (const m of text.matchAll(/(?:^|[\s;&|(])(?:(?:local|declare|typeset|readonly)(?:\s+-[A-Za-z]+)*\s+)?([A-Za-z_][A-Za-z0-9_]*)=\(([^)]*)\)/g)) add(m[1], shellWords(m[2].replace(/\n/g, ' ')));
  return arrs;
}
/** 낱말 하나를 같은 파일의 변수 대입으로 풀어 본 값들(모르는 변수는 그대로 — 옵션으로 보이지 않는다) · ${이름:-값} 류는 그 값도 후보 */
function expand(word, vars) {
  let outs = [stripQ(word)];
  for (let guard = 0; guard < 4; guard += 1) {
    const next = [];
    let changed = false;
    for (const w of outs) {
      const m = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::?[-=]([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/.exec(w);
      const name = m && (m[1] || m[3]);
      const dflt = m ? m[2] : undefined;
      if (!m || (!vars.has(name) && dflt === undefined)) { next.push(w); continue; }
      changed = true;
      const vals = [...(vars.get(name) || [])];
      if (dflt !== undefined) vals.push(dflt);
      for (const v of vals) next.push(w.slice(0, m.index) + v + w.slice(m.index + m[0].length));
      if (vars.has(name) && !vars.get(name).size) next.push(w.slice(0, m.index) + w.slice(m.index + m[0].length));
    }
    outs = next.slice(0, 256);
    if (!changed) break;
  }
  return outs;
}
/** mount 명령 글자인가(경로 접두 · $(command -v mount) 꼴 포함) */
const isMountLit = (v) => /^(?:\/(?:usr\/(?:local\/)?)?s?bin\/)?mount$/.test(String(v).trim()) || /^\$\(\s*(?:command\s+-v|which|type\s+-[pP])\s+mount\s*\)$/.test(String(v).trim());
/**
 * mount 뒤 낱말 목록 → 걸린 사유(없으면 '') — 묶기 종류 · devtmpfs · 옵션을 알 수 없음. 인자(원본 · 대상)는 보지 않는다(허용 목록 — 위 머리말).
 *  bareIds: JS · 파이썬 목록의 따옴표 없는 낱말(변수 이름)을 같은 파일의 대입으로 푼다.
 */
function judgeOpts(toks, vars, arrs, bareIds = false) {
  let bind = false; let devtmpfs = false; let unknown = '';
  const words = [];
  for (const t of toks) {
    const raw = String(t).trim();
    if (!raw) continue;
    if (/^["']?\$(?:[@*1-9]|\{(?:[@*]|\d+)\})["']?$/.test(raw)) { unknown ||= `위치 인자 ${raw}`; continue; }
    // JS 펼침 ...[…] · 파이썬 풀기 *[…] · *(…) — 글자 목록이면 그 원소를 낱말로 본다(파이썬 *이름 은 아래 배열 풀기와 같다)
    if (/^(?:\.\.\.|\*)\s*[[(]/.test(raw)) { words.push(...innerElems(raw.replace(/^(?:\.\.\.|\*)\s*/, ''))); continue; }
    const arr = /^["']?\$\{([A-Za-z_][A-Za-z0-9_]*)\[[@*]\]\}["']?$/.exec(raw) || /^(?:\.\.\.|\*)\s*([A-Za-z_$][\w$]*)$/.exec(raw) || (bareIds ? /^([A-Za-z_$][\w$]*)$/.exec(raw) : null);
    if (arr && arrs.has(arr[1])) { for (const l of arrs.get(arr[1])) words.push(...l); continue; }
    if (arr && !/^[A-Za-z_$]/.test(raw)) { unknown ||= `풀리지 않는 배열 ${raw}`; continue; }
    if (/^(?:\.\.\.|\*(?=[\w$(\[]))/.test(raw)) { unknown ||= `펼침 ${raw.slice(0, 40)}`; continue; }
    if (bareIds && /^[A-Za-z_$][\w$]*$/.test(raw)) { words.push(...(vars.has(raw) ? [...vars.get(raw)] : [raw])); continue; }
    const quoted = /^["']/.test(raw);
    for (const v of expand(raw, vars)) words.push(...(quoted ? [v] : v.split(/\s+/).filter(Boolean)));
  }
  const opt = (v) => { if (/\$/.test(v)) unknown ||= `-o 값 ${v.slice(0, 40)}`; for (const o of String(v).split(',')) if (o === 'bind' || o === 'rbind') bind = true; };
  for (let i = 0; i < words.length; i += 1) {
    const t = stripQ(words[i]).trim();
    if (['--bind', '-B', '--rbind', '-R', '--move', '-M'].includes(t)) bind = true;
    else if (t === '-o' || t === '--options') { opt(stripQ(words[i + 1] ?? '')); i += 1; }
    else if (t.startsWith('--options=')) opt(t.slice('--options='.length));
    else if (/^-o./.test(t)) opt(t.slice(2));
    else if (t === '-t' || t === '--types') { if (/devtmpfs/.test(stripQ(words[i + 1] ?? ''))) devtmpfs = true; i += 1; }
    else if (t.startsWith('--types=') || /^-t./.test(t)) { if (/devtmpfs/.test(t)) devtmpfs = true; }
    else if (/^-[A-Za-z]{2,}$/.test(t) && /[BRM]/.test(t)) bind = true;
  }
  if (devtmpfs) return 'devtmpfs 를 단다';
  if (bind) return '묶기 종류(bind · rbind · move)';
  return unknown ? `옵션을 정적으로 알 수 없다(${unknown})` : '';
}
/** 셸 줄의 mount 뒤 낱말(따옴표 존중 · ; & | ) # 줄 끝 · 백틱에서 멈춤) */
function shellWords(s) {
  const out = []; let cur = ''; let q = null; let i = 0;
  for (; i < s.length; i += 1) {
    const c = s[i];
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (/[;&|)`]/.test(c) || (c === '#' && (i === 0 || /\s/.test(s[i - 1])))) break;
    if (/\s/.test(c)) { if (cur) out.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur) out.push(cur);
  return out;
}
/** 줄 머리가 주석인가(#  //  /*  * — 단 '*' 뒤가 case 꼴 '*…)' 이면 셸 case 의 갈래다 — 반증 14회차 I L14-3) */
const isCommentLine = (tr) => /^(#|\/\/|\/\*)/.test(tr) || (/^\*/.test(tr) && !/^\*[^\s()]*\s*\)/.test(tr));
/**
 * body[from..] 을 앞으로 읽어 둘러싼 목록이 닫히는 곳까지의 원소(맨 위 깊이의 쉼표로 나눔)와 닫는 글자 · 자리. 문자열('…' "…" `…` — 백슬래시 이스케이프)은 건너뛴다.
 * 시작 자리는 문자열 · 이름 바로 뒤(코드)라 앞으로 읽기는 문맥이 맞다. 닫히지 않으면 close -1.
 */
function readRest(body, from, limit = 4000) {
  const elems = []; let cur = ''; let depth = 0; let i = from;
  const end = Math.min(body.length, from + limit);
  for (; i < end; i += 1) {
    const c = body[i];
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < end && body[j] !== c) { if (body[j] === '\\') j += 1; j += 1; }
      cur += body.slice(i, j + 1); i = j; continue;
    }
    if ('([{'.includes(c)) { depth += 1; cur += c; continue; }
    if (')]}'.includes(c)) {
      if (depth === 0) { elems.push(cur); return { elems: elems.map((x) => x.trim()).filter(Boolean), close: i, closer: c }; }
      depth -= 1; cur += c; continue;
    }
    if (c === ',' && depth === 0) { elems.push(cur); cur = ''; continue; }
    cur += c;
  }
  return { elems: [], close: -1, closer: '' };
}
/** 목록 글(대괄호 · 괄호 하나를 벗긴 안쪽) → 원소들 */
const innerElems = (lit) => readRest(`${lit.slice(1)}`, 0).elems;
/** 원문 → [{ line, text, why }] — 묶기 종류(또는 옵션을 알 수 없는) mount 호출이 있는 줄들(인자가 무엇이든 — 허용 목록 판정은 부르는 쪽: 파일) */
export function findBindMounts(text) {
  const raw = String(text).split('\n');
  const code = raw.map((l) => (isCommentLine(l.trim()) ? '' : l));
  const body = code.join('\n');
  const vars = collectVars(body);
  const arrs = collectArrays(body);
  const mountNames = [...vars].filter(([, vs]) => [...vs].some(isMountLit)).map(([k]) => k).filter((k) => /^[A-Za-z_$][\w$]*$/.test(k));
  const hits = new Map();
  const hit = (line, why, t = raw[line - 1]) => { if (why && !hits.has(line)) hits.set(line, { line, text: String(t ?? '').trim().slice(0, 200), why }); };
  // ① 셸 꼴 — 줄 이음(\)을 붙여 본다 · mount 낱말(경로 접두 · 따옴표 · $(command -v mount)) 또는 mount 를 담은 셸 변수가 명령 자리에 오고 뒤에 공백
  const esc = (s) => s.replace(/[$]/g, '\\$');
  const varAlt = mountNames.length ? `|["']?\\$\\{?(?:${mountNames.map(esc).join('|')})\\}?["']?(?=\\s)` : '';
  const SHELL = new RegExp(String.raw`(?<![\w./$-])(?:["'\x60]?)(?:\/(?:usr\/(?:local\/)?)?s?bin\/)?mount(?:["'\x60]?)(?=\s)|["']?\$\(\s*(?:command\s+-v|which|type\s+-[pP])\s+mount\s*\)["']?(?=\s)` + varAlt, 'g');
  for (let i = 0; i < code.length; i += 1) {
    const start = i;
    let line = code[i];
    while (/\\{1,2}\s*$/.test(line) && i + 1 < code.length) { line = line.replace(/\\{1,2}\s*$/, ' ') + code[i + 1]; i += 1; }
    if (!line.trim()) continue;
    for (const m of line.matchAll(SHELL)) hit(start + 1, judgeOpts(shellWords(line.slice(m.index + m[0].length)), vars, arrs), line);
  }
  // ② 목록 · 호출 꼴 — 문자열 'mount'(경로 접두 · 백틱) 또는 mount 를 담은 이름이 목록의 원소 · 호출의 첫 인자일 때
  const lineAt = (idx) => body.slice(0, idx).split('\n').length;
  const nameAlt = mountNames.length ? `|(?<![\\w$.])(?:${mountNames.map(esc).join('|')})(?![\\w$])` : '';
  const LIST = new RegExp(String.raw`(['"\x60])(?:\/(?:usr\/(?:local\/)?)?s?bin\/)?mount\1` + nameAlt, 'g');
  for (const m of body.matchAll(LIST)) {
    const at = m.index; const end = at + m[0].length;
    let p = at - 1; while (p >= 0 && /\s/.test(body[p])) p -= 1;
    let q = end; while (q < body.length && /\s/.test(body[q])) q += 1;
    if (body[q] === '+') { hit(lineAt(at), '옵션을 정적으로 알 수 없다(mount 글을 이어 붙인 식)'); continue; }
    if (!['(', '[', ','].includes(body[p]) || ![',', ']', ')'].includes(body[q])) continue;
    const { elems, close, closer } = readRest(body, end);
    if (close < 0) { hit(lineAt(at), '옵션을 정적으로 알 수 없다(목록이 닫히지 않음)'); continue; }
    const tail = body.slice(close + 1, close + 32);
    if (/^\s*(?:\+|\.\s*concat\s*\()/.test(tail)) { hit(lineAt(at), '옵션을 정적으로 알 수 없다(목록 더하기 · concat)'); continue; }
    // 호출의 첫 인자(이름( 'mount', 인자 목록 …)) — 둘째 인자가 인자 목록이다
    const isCall = body[p] === '(' && closer === ')' && /[\w$)\]]$/.test(body.slice(0, p).trimEnd());
    let toks = [];
    if (isCall) {
      const a2 = elems[0];
      if (a2 === undefined || /^\{/.test(a2)) continue;   // 인자 없음(둘째 자리가 없거나 실행 옵션 객체 — 목록 보기 등) — 묶지 않는다
      if (/^\[/.test(a2)) toks = innerElems(a2);
      else if (/^[A-Za-z_$][\w$]*$/.test(a2)) {
        if (!arrs.has(a2)) { hit(lineAt(at), `옵션을 정적으로 알 수 없다(인자 배열 ${a2} 을 같은 파일의 대입으로 풀지 못함)`); continue; }
        toks = [a2];
      } else { hit(lineAt(at), `옵션을 정적으로 알 수 없다(인자 식 ${a2.slice(0, 40)})`); continue; }
    } else {
      for (const e of elems) toks.push(...(/^[[(]/.test(e) ? innerElems(e) : [e]));
    }
    hit(lineAt(at), judgeOpts(toks, vars, arrs, true));
  }
  return [...hits.values()].sort((a, b) => a.line - b.line);
}

/** 스윕이 보는 '저장소 시험 전체' — test · tests · __tests__ 폴더 아래 모든 글 파일 · 이름이 *.test.* · *.spec.* · test_*.py · *_test.py 인 파일 · .github(CI 가 시험을 돌린다).
 *  node_modules · .git · dist · build · coverage 는 보지 않는다. 바이너리(앞 4KB 에 NUL)와 4MB 넘는 파일은 건너뛴다. → [{ rel, text }] */
export function repoTestTexts(root) {
  const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'coverage']);
  const out = [];
  const walk = (d, inTest) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p, inTest || /^(test|tests|__tests__)$/.test(e.name) || p === path.join(root, '.github')); continue; }
      if (!e.isFile()) continue;
      if (!(inTest || /\.(test|spec)\.[cm]?[jt]sx?$/.test(e.name) || /^test_.*\.py$|_test\.py$/.test(e.name))) continue;
      if (fs.statSync(p).size > 4e6) continue;
      const b = fs.readFileSync(p);
      if (b.subarray(0, 4096).includes(0)) continue;
      out.push({ rel: path.relative(root, p), text: b.toString('utf8') });
    }
  };
  walk(root, false);
  return out;
}
