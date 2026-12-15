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
 *  ⚠ 정적 근사다 — 런타임에 만든 경로(함수 결과 · 계산식)는 풀지 못한다. 그래서 하네스는 앞뒤로 호스트 장치를 견주는 단언(devState)을 함께 둔다.
 */
function stripQ(w) { return String(w).replace(/["'`]/g, ''); }
/** 파일 전체에서 변수 → 값 후보(셸 대입 · local/export · for 목록 · JS const/let/var/기본 인자 = '문자열') */
function collectVars(text) {
  const vars = new Map();
  const add = (k, v) => { if (!vars.has(k)) vars.set(k, new Set()); if (vars.get(k).size < 64) vars.get(k).add(v); };
  for (const m of text.matchAll(/(?:^|[\s;&|(`{])(?:(?:local|export|readonly|declare(?:\s+-[A-Za-z]+)*)\s+)?([A-Za-z_][A-Za-z0-9_]*)=(?:"([^"\n]*)"|'([^'\n]*)'|([^\s;&|)'"`]*))/g)) add(m[1], m[2] ?? m[3] ?? m[4] ?? '');
  for (const m of text.matchAll(/\bfor\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\s+([^;\n]*?)\s*(?:;|\n|\bdo\b)/g)) for (const w of m[2].split(/\s+/).filter(Boolean)) add(m[1], stripQ(w));
  for (const m of text.matchAll(/([A-Za-z_$][\w$]*)\s*=\s*(['"`])([^'"`\n]*)\2/g)) add(m[1], m[3]);
  return vars;
}
/** 낱말 하나를 변수 후보로 풀어 본 값들(모르는 변수는 그대로 둔다 — 통째 /dev 로 보이지 않는다) */
function expand(word, vars) {
  let outs = [stripQ(word)];
  for (let guard = 0; guard < 4; guard += 1) {
    const next = [];
    let changed = false;
    for (const w of outs) {
      const m = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/.exec(w);
      const name = m && (m[1] || m[2]);
      if (!m || !vars.has(name)) { next.push(w); continue; }
      changed = true;
      for (const v of vars.get(name)) next.push(w.slice(0, m.index) + v + w.slice(m.index + m[0].length));
      if (!vars.get(name).size) next.push(w.slice(0, m.index) + w.slice(m.index + m[0].length));
    }
    outs = next.slice(0, 256);
    if (!changed) break;
  }
  return outs;
}
const norm = (p) => p.replace(/\/{2,}/g, '/').replace(/(?:\/\.)+$/, '');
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
      if (rec && /^\/+$/.test(v.replace(/\/\.$/, ''))) return `/ 를 재귀로 묶는다 — 그 아래 /dev 를 품는다(${w})`;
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
/** 원문 → [{ line, text, why }] — '/dev 통째 묶기' 로 보이는 줄들 */
export function findWholeDevBinds(text) {
  const raw = String(text).split('\n');
  const vars = collectVars(String(text));
  const hits = [];
  for (let i = 0; i < raw.length; i += 1) {
    const start = i;
    let line = raw[i];
    while (/\\{1,2}\s*$/.test(line) && i + 1 < raw.length) { line = line.replace(/\\{1,2}\s*$/, ' ') + raw[i + 1]; i += 1; }
    const tr = line.trim();
    if (/^(#|\/\/|\*|\/\*)/.test(tr)) continue;
    const found = [];
    for (const m of line.matchAll(/(?<![\w./$-])mount(?=\s)/g)) found.push(judgeMount(shellWords(line.slice(m.index + 5)), vars));
    for (const m of line.matchAll(/(['"])mount\1\s*,\s*\[([^\]]*)\]/g)) found.push(judgeMount(m[2].split(',').map((x) => x.trim()).filter(Boolean), vars, true));
    for (const m of line.matchAll(/\[\s*(['"])mount\1\s*,([^\]]*)\]/g)) found.push(judgeMount(m[2].split(',').map((x) => x.trim()).filter(Boolean), vars, true));
    const why = found.find(Boolean);
    if (why) hits.push({ line: start + 1, text: tr.slice(0, 200), why });
  }
  return hits;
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
