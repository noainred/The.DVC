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

/* ── '/dev 통째 묶기' 스윕(반증 13회차 I L13-6) ─────────────────────────────────────────────────────────────────────────────────────────────
 *  12회차 스윕은 두 꼴(`--rbind /dev` · `mount --bind /dev "$RT…`)만 봐 12꼴 가운데 10꼴을 놓쳤다(`/dev/` · `-o bind` · `-o rbind` · `-B` · `-R` · `"${RT}/dev"` · `"$ROOT/dev"` ·
 *  변수에 담은 /dev · 옵션이 사이에 낀 `--rbind` · 그리고 실제로 남아 있던 secResidual1127G2Sudo G4 의 `"$W/olddev"`). 이제 꼴이 아니라 **뜻**으로 본다:
 *  mount 호출(셸 줄 · JS spawn('mount', [...]) · 파이썬 ['mount', ...])이 묶기 종류(--bind · -B · --rbind · -R · --move · -M · -o 의 bind/rbind · 짧은 옵션 묶음)이고
 *  인자 하나가 — 셸 · JS 변수(같은 파일의 대입 · for 목록)를 풀어서 — 통째 /dev(끝 '/' · '//' 포함)이면 걸린다. 재귀 묶기(rbind · move)는 / 통째도 걸린다(그 아래 /dev 를 품는다).
 *  devtmpfs 를 새로 다는 것도 걸린다(컨테이너에서는 호스트와 같은 장치 파일 시스템이다). 주석 줄(#  //  *)은 보지 않는다.
 *  반증 14회차 I L14-3 — 런타임 계산이 아닌 정적 꼴 일곱도 놓쳤다: 경로를 붙인 mount(/bin/mount · /usr/bin/mount · sudo /sbin/mount) · 여러 줄 JS 배열 ·
 *  여러 줄 파이썬 목록 · 인자 배열을 변수로 넘김(const a = [...]; spawnSync('mount', a)) · 셸 기본값(${D:-/dev}) · 가운데 '/./' · case 기본 갈래('*)' 로 시작하는 줄을
 *  주석으로 봄). 그래서: mount 앞의 /bin · /sbin · /usr/(local/)bin · /usr/(local/)sbin 접두와 $(command -v mount) 를 받고 · 배열 꼴은 주석 줄을 뺀 원문 전체에서 '[' 부터
 *  닫는 ']' 까지(줄을 넘어) 보고 · 배열 자리의 변수 이름(JS · 파이썬 배열 대입 · 셸 배열 "${a[@]}" · JS 펼침 ...a)은 같은 파일의 배열 대입으로 풀고 ·
 *  ${이름:-값} · ${이름-값} · ${이름:=값} · ${이름=값} 의 값을 후보로 넣고(:= · = 는 대입으로도 모음) · 절대 경로는 posix 정규화('/./' · '..' · '//')에 /proc/<pid|self>/root 접두를
 *  벗겨 보고 · 줄 머리의 '*' 는 그 뒤가 case 꼴(*…) )이면 주석으로 보지 않는다. 표본은 fixtures/devBindSweep.json('반증 14회차 I L14-3' 표지).
 *  ⚠ 정적 근사다 — 런타임에 만든 경로(함수 결과 · 계산식)는 풀지 못한다. 그래서 하네스는 앞뒤로 호스트 장치를 견주는 단언(devState)을 함께 둔다.
 *    mount 가 아닌 도구(bwrap --dev-bind · systemd-nspawn --bind · docker -v)는 보지 않는다(저장소 시험에 그 도구를 부르는 줄이 없다 — 생기면 이 스윕에 더할 것).
 */
function stripQ(w) { return String(w).replace(/["'`]/g, ''); }
/** 파일 전체에서 변수 → 값 후보(셸 대입 · local/export · for 목록 · JS const/let/var/기본 인자 = '문자열') */
function collectVars(text) {
  const vars = new Map();
  const add = (k, v) => { if (!vars.has(k)) vars.set(k, new Set()); if (vars.get(k).size < 64) vars.get(k).add(v); };
  for (const m of text.matchAll(/(?:^|[\s;&|(`{])(?:(?:local|export|readonly|declare(?:\s+-[A-Za-z]+)*)\s+)?([A-Za-z_][A-Za-z0-9_]*)=(?:"([^"\n]*)"|'([^'\n]*)'|([^\s;&|)'"`]*))/g)) add(m[1], m[2] ?? m[3] ?? m[4] ?? '');
  for (const m of text.matchAll(/\bfor\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\s+([^;\n]*?)\s*(?:;|\n|\bdo\b)/g)) for (const w of m[2].split(/\s+/).filter(Boolean)) add(m[1], stripQ(w));
  for (const m of text.matchAll(/([A-Za-z_$][\w$]*)\s*=\s*(['"`])([^'"`\n]*)\2/g)) add(m[1], m[3]);
  // 반증 14회차 I L14-3: 셸 기본값 대입(: "${D:=/dev}" · ${D=/dev}) — 그 뒤의 "$D" 가 그 값이 된다
  for (const m of text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*):?=([^}\n]*)\}/g)) add(m[1], stripQ(m[2]));
  return vars;
}
/** 반증 14회차 I L14-3: 배열 대입 → 낱말 목록 후보(JS · 파이썬 `이름 = [ ... ]`(여러 줄) · 셸 `이름=( ... )`). 이름마다 최대 16벌. */
function collectArrays(text) {
  const arrs = new Map();
  const add = (k, list) => { if (!arrs.has(k)) arrs.set(k, []); if (arrs.get(k).length < 16) arrs.get(k).push(list); };
  for (const m of text.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*=\s*\[([^\]]*)\]/g)) add(m[1], m[2].split(',').map((x) => x.trim()).filter(Boolean));
  for (const m of text.matchAll(/(?:^|[\s;&|(])(?:(?:local|declare|typeset|readonly)(?:\s+-[A-Za-z]+)*\s+)?([A-Za-z_][A-Za-z0-9_]*)=\(([^)]*)\)/g)) add(m[1], shellWords(m[2].replace(/\n/g, ' ')));
  return arrs;
}
/** 배열 자리의 낱말을 배열 대입으로 펼친 낱말 목록들(셸 "${a[@]}" · JS 펼침 ...a · 배열 꼴의 맨 이름) — 펼칠 것이 없으면 [toks] */
function spreadArrays(toks, arrs, bareIds = false) {
  let outs = [[]];
  for (const t of toks) {
    const raw = String(t).trim();
    const m = /^["']?\$\{([A-Za-z_][A-Za-z0-9_]*)\[[@*]\]\}["']?$/.exec(raw) || /^\.\.\.([A-Za-z_$][\w$]*)$/.exec(raw) || (bareIds ? /^([A-Za-z_$][\w$]*)$/.exec(raw) : null);
    const lists = m && arrs.has(m[1]) ? arrs.get(m[1]) : null;
    if (!lists) { for (const o of outs) o.push(t); continue; }
    const next = [];
    for (const o of outs) for (const l of lists) if (next.length < 64) next.push([...o, ...l]);
    // 배열 꼴의 맨 이름은 배열이 아닐 수도 있다(같은 이름의 문자열 변수) — 낱말 그대로인 벌도 남긴다
    if (bareIds && !m[0].startsWith('$') && !m[0].startsWith('...')) for (const o of outs) if (next.length < 64) next.push([...o, t]);
    outs = next;
  }
  return outs;
}
/** 낱말 하나를 변수 후보로 풀어 본 값들(모르는 변수는 그대로 둔다 — 통째 /dev 로 보이지 않는다) */
function expand(word, vars) {
  let outs = [stripQ(word)];
  for (let guard = 0; guard < 4; guard += 1) {
    const next = [];
    let changed = false;
    for (const w of outs) {
      // 반증 14회차 I L14-3: ${이름:-값} · ${이름-값} · ${이름:=값} · ${이름=값} 은 그 값도 후보(변수가 비었거나 없으면 그 값이 쓰인다)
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
/** 절대 경로는 posix 정규화('//' · 가운데 '/./' · '..' — 반증 14회차 I L14-3)하고 /proc/<pid|self|thread-self>/root 접두(그 프로세스의 / — 컨테이너에서는 같은 /dev)를 벗긴다 */
const norm = (p) => {
  if (!String(p).startsWith('/')) return String(p).replace(/\/{2,}/g, '/').replace(/(?:\/\.)+$/, '');
  const q = path.posix.normalize(p).replace(/^\/proc\/(?:\d+|self|thread-self)\/root(?=\/|$)/, '');
  return q ? path.posix.normalize(q) : '/';
};
/** mount 인자 낱말 목록 → 걸린 사유(없으면 '') */
function judgeMount(toks, vars, bareIds = false) {
  let bind = false; let rec = false; let devtmpfs = false; const pos = [];
  for (let i = 0; i < toks.length; i += 1) {
    const t = stripQ(toks[i]);
    const opt = (v) => { for (const o of String(v).split(',')) { if (o === 'bind') bind = true; if (o === 'rbind') { bind = true; rec = true; } } };
    if (t === '--bind' || t === '-B') bind = true;
    else if (t === '--rbind' || t === '-R' || t === '--move' || t === '-M') { bind = true; rec = true; }
    else if (t === '-o' || t === '--options') { opt(stripQ(toks[i + 1] || '')); i += 1; }
    else if (t.startsWith('--options=')) opt(t.slice('--options='.length));
    else if (/^-o./.test(t)) opt(t.slice(2));
    else if (t === '-t' || t === '--types') { if (/devtmpfs/.test(stripQ(toks[i + 1] || ''))) devtmpfs = true; i += 1; }
    else if (t.startsWith('--types=') || /^-t./.test(t)) { if (/devtmpfs/.test(t)) devtmpfs = true; }
    else if (/^-[A-Za-z]{2,}$/.test(t)) { if (/B/.test(t)) bind = true; if (/[RM]/.test(t)) { bind = true; rec = true; } }
    else if (!t.startsWith('-')) pos.push(toks[i]);
  }
  if (devtmpfs) return 'devtmpfs 를 새로 단다';
  if (!bind) return '';
  for (const w of pos) {
    // 배열 꼴(spawn('mount', [...]) · ['mount', ...])의 따옴표 없는 낱말은 JS · 파이썬 변수 이름이다 — 같은 파일의 대입으로 푼다
    const cands = bareIds && /^[A-Za-z_$][\w$]*$/.test(w) && vars.has(w) ? [...vars.get(w)] : expand(w, vars);
    for (const v of cands) {
      const p = norm(v);
      if (/^\/dev\/?$/.test(p)) return `/dev 를 통째로 묶는다(${w})`;
      if (rec && p === '/') return `/ 를 재귀로 묶는다 — 그 아래 /dev 를 품는다(${w})`;
    }
  }
  return '';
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
/** mount 낱말(앞에 /bin · /sbin · /usr/bin · /usr/sbin · /usr/local/… 접두 · "$(command -v mount)" · $(which mount) 꼴 포함) — 뒤에 공백 */
const MOUNT_WORD = /(?<![\w./$-])(?:\/(?:usr\/(?:local\/)?)?s?bin\/)?mount(?=\s)|["']?\$\(\s*(?:command\s+-v|which|type\s+-[pP])\s+mount\s*\)["']?(?=\s)/g;
/** 원문 → [{ line, text, why }] — '/dev 통째 묶기' 로 보이는 줄들 */
export function findWholeDevBinds(text) {
  const raw = String(text).split('\n');
  const vars = collectVars(String(text));
  // 주석 줄은 비운다(줄 수는 그대로 — 배열 꼴을 원문 전체에서 볼 때 줄 번호를 맞춘다)
  const code = raw.map((l) => (isCommentLine(l.trim()) ? '' : l));
  const arrs = collectArrays(code.join('\n'));
  const hits = new Map();
  const hit = (line, why, text = raw[line - 1]) => { if (why && !hits.has(line)) hits.set(line, { line, text: text.trim().slice(0, 200), why }); };
  for (let i = 0; i < code.length; i += 1) {
    const start = i;
    let line = code[i];
    while (/\\{1,2}\s*$/.test(line) && i + 1 < code.length) { line = line.replace(/\\{1,2}\s*$/, ' ') + code[i + 1]; i += 1; }
    if (!line.trim()) continue;
    for (const m of line.matchAll(MOUNT_WORD)) {
      for (const toks of spreadArrays(shellWords(line.slice(m.index + m[0].length)), arrs)) hit(start + 1, judgeMount(toks, vars), line);
    }
  }
  // 배열 꼴(spawn('mount', [...]) · ['mount', ...] · spawn('mount', 이름)) — 주석을 뺀 원문 전체에서 '[' 부터 닫는 ']' 까지(여러 줄 — 반증 14회차 I L14-3)
  const body = code.join('\n');
  const lineAt = (idx) => body.slice(0, idx).split('\n').length;
  const arrToks = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const judgeArr = (toks) => spreadArrays(toks, arrs, true).map((t) => judgeMount(t, vars, true)).find(Boolean) || '';
  for (const m of body.matchAll(/(['"])mount\1\s*,\s*\[([^\]]*)\]/g)) hit(lineAt(m.index), judgeArr(arrToks(m[2])));
  for (const m of body.matchAll(/\[\s*(['"])mount\1\s*,([^\]]*)\]/g)) hit(lineAt(m.index), judgeArr(arrToks(m[2])));
  for (const m of body.matchAll(/(['"])mount\1\s*,\s*(\.\.\.)?([A-Za-z_$][\w$]*)\s*[,)]/g)) hit(lineAt(m.index), judgeArr([`...${m[3]}`]));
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
