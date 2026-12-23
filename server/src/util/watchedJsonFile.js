/**
 * util/watchedJsonFile.js — 사람이 정하는 작은 JSON 설정 파일(목록 하나)을 읽고 · 쓰고 · **세대**(적용한 내용이 바뀌면 오르는 수)를 따라가는 공용 틀.
 *   v3.80(실제 OS VM 성격 수동 지정)에서 스냅샷 보류(vmhygiene/holds.js — v3.77 재반증 r3770o ~ r3770s 가 다듬은 규칙)를 그대로 떼어 냈다.
 *   보류와 성격 지정이 같은 판정을 두 벌 갖지 않게(루트 CLAUDE.md '판정 코어는 하나') — 규칙을 고치면 이 파일 하나만 고친다.
 *
 * 규칙(보류에서 옮긴 그대로 — 근거는 각 줄의 회차):
 *   · 못 읽은 파일(read-error)은 **빈 목록이 아니다** — 직전에 적용한 목록을 이어 쓰고(기동 직후면 빈 목록) unreadable 로 알린다. 쓰기는 부르는 쪽이 거절한다.
 *   · 손상(corrupt)은 보존(preserveCorrupt — jsonFileRead)하고 빈 목록으로 시작한다 · 없음(missing)은 빈 목록.
 *     보존에 실패하면(폴더를 쓸 수 없음) 원본이 **그 자리에** 있다 — corruptInPlace 로 알린다: 옆의 옛 보존 파일은 이번 손상의 것이 아니다(디버깅 3회차: 그 이름을 말해
 *     '되돌리라' 고 안내하면 그 자리의 원본이 옛 사본으로 덮였다). 읽을 때마다(저장할 때 곧바로 · 그 밖은 길어야 RECHECK_MS) 다시 옮겨 보므로 폴더를 고치면 저절로 풀린다. 콘솔은 상태가 바뀔 때 한 줄만.
 *   · 세대는 **적용한 내용이 바뀔 때마다** 오른다 — 쓰기 API 만이 아니라 밖에서 바뀐 파일(손으로 고침 · 손상 · 지움 · 못 읽음에서 다른 내용으로 풀림)도(r3770p P1 · P1b · P3).
 *   · 세대를 물을 때 읽히는 동안에는 stat 서명만 본다(다르면 다시 읽는다) — 서명에 ctime 을 넣고(사람이 되돌릴 수 없다) **막 바뀐 파일은 서명을 믿지 않는다**
 *     (ctime · mtime 이 racyMs 안 — 시각 눈금 안의 같은 크기 재쓰기 · r3770q R3). 서명이 같아도 RECHECK_MS(단조 시계)마다 한 번 내용을 본다(r3770r C1).
 *   · 못 읽는 동안에는 리더의 재읽기 간격 안이면 디스크를 보지 않는다(stat 도 — r3770q E1).
 *   · 목록과 세대는 **같은 읽기**에서 얻는다(load 가 함께 돌려준다 — r3770q R2 · R2b).
 *
 * ⚠ util/ 규약(arch2579): 도메인 모듈을 import 하지 않는다 — fs · atomicWrite · jsonFileRead 만.
 */
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSync } from './atomicWrite.js';
import { makeJsonFileReader } from './jsonFileRead.js';

export const WATCHED_RACY_MS = 2_000;
export const WATCHED_RECHECK_MS = 30_000;
const CORRUPT_AT_MIN = Date.UTC(2000, 0, 1);
const FUTURE_SLACK_MS = 1_000;
const monoNow = () => performance.now();

/**
 * @param {() => string} fileOf  파일 경로(설정 폴더가 바뀌는 시험을 위해 함수)
 * @param {{ parse: (text:string) => any, normalize: (value:any|null) => any, tag: string, emptyWarn?: string, corruptSibling?: boolean }} o
 *   parse — 모양이 틀리면 던진다(손상으로 본다) · normalize(value) — 적용할 목록(손상 · 없음이면 normalize(null)) · emptyWarn — 손상으로 빈 목록이 될 때 콘솔 글
 *   corruptSibling — 파일이 없을 때 옆의 보존 파일(<이름>.corrupt.*)을 손상 표지로 볼지(VM 성격 지정만 켠다 — 보류는 corrupt() 를 쓰지 않아 폴더를 훑지 않는다)
 *   racyParse — 막 바뀐 파일(서명 창 안)의 파싱 실패를 손상으로 단정하지 않을지(VM 성격 지정만 켠다 — 보류는 stat 횟수 · 손상 세대를 시험이 고정해 두었다 ·
 *     같은 위험은 남아 있다: docs/rules/vcenter.md v3.80 절 '디버깅 반복' 의 별건)
 */
export function makeWatchedJsonFile(fileOf, { parse, normalize, tag, emptyWarn = '파일을 읽지 못해 보존하고 빈 목록으로 시작합니다', corruptSibling = false, racyParse = false }) {
  const reader = makeJsonFileReader(fileOf, { parse, tag });
  let last = normalize(null);   // 마지막으로 적용한 목록(읽기 오류 동안 이어 쓴다)
  let unreadable = false;
  let onChange = null;
  let gen = 0;
  let sig = null;    // 마지막으로 적용한 내용(ok 면 원문, 없음 · 손상이면 '') — null 이면 아직 읽지 않음
  let stat = null;   // 그때 파일의 stat 서명
  let racyMs = WATCHED_RACY_MS;
  let mono = monoNow;
  let readAt = -Infinity;   // 마지막으로 내용을 읽은(못 읽음 제외) 단조 시각
  // 손상 표지(v3.80 반증 E C2) — corruptSibling 이면 **보존 파일(<이름>.corrupt.<ms>)이 남아 있는 동안** 켜져 있다: 없음 · 정상 읽기 · 쓰기 모두 보존 파일로 다시 판정한다
  //   (재시작 뒤에도 남고 — 반증 E 2회차 N2 · 지우면 다음 읽기에 풀린다 — 3회차 R-3 · 손상 위에 저장해도 남는다 — 디버깅 1회차). corruptSibling 이 아니면(보류) 정상 읽기 · 쓰기가 푼다.
  //   corruptFile = 가장 새 보존 파일 { name, at }(화면이 이름 · 시각을 보인다 — 지울 파일을 알게).
  let corruptSeen = false;
  let corruptFile = null;
  let corruptInPlace = false;   // 손상된 원본을 옮기지 못함 — 그 자리에 있다
  let warnedFor = null;         // 마지막으로 콘솔에 말한 손상(같은 상태를 읽을 때마다 되풀이하지 않게)

  /**
   * 가장 새 보존 파일 { name, at } — 없으면 null. 보존이 만드는 이름(atomicWrite.corruptBackupPath — '<이름>.corrupt.<ms>')의 **일반 파일만** 본다
   *   (반증 E 4회차 S-2: 앞부분만 보면 관리자가 만든 '…corrupt-archive' 폴더도 표지를 켰고 줄바꿈 · 태그가 든 이름이 응답에 실렸다).
   *   at = 이름의 ms(보존한 시각 — 4회차 S-3: 수정 시각은 손상된 내용이 마지막으로 쓰인 날이라 몇 달 앞일 수 있다).
   *   ms 가 2000년 ~ 지금(+1일) 밖이면(보존 때 시계가 틀림 · 손으로 붙인 이름) 표지는 켜되 날짜는 null 이고, 범위 안의 파일이 있으면 그것을 고른다
   *   (5회차 T-3: 미래 이름이 진짜 보존 파일을 가렸다 · 6회차 U-3: 범위 밖을 아예 버리면 1970 시계로 보존한 진짜 파일을 놓쳤다).
   */
  function newestCorruptSibling() {
    try {
      const f = fileOf(); const dir = path.dirname(f); const pre = `${path.basename(f)}.corrupt.`;
      const hi = Date.now() + 86_400_000;
      let inRange = null; let outRange = null;
      for (const n of fs.readdirSync(dir)) {
        if (!n.startsWith(pre)) continue;
        const tail = n.slice(pre.length);
        if (!/^\d{1,16}$/.test(tail)) continue;
        // 일반 파일 · 심볼릭 링크(보존은 링크 자체를 옮긴다 — 링크를 빼면 링크인 지정 파일의 손상 표지가 같은 요청 안에서 꺼졌다 · 디버깅 1회차) · 폴더는 아니다
        try { const ls = fs.lstatSync(path.join(dir, n)); if (!ls.isFile() && !ls.isSymbolicLink()) continue; } catch { continue; }   // 그 사이 지워짐
        const ms = Number(tail);
        if (ms >= CORRUPT_AT_MIN && ms <= hi) { if (!inRange || ms > inRange.at) inRange = { name: n, at: ms }; }
        else if (!outRange || ms > outRange.ms) outRange = { name: n, ms };
      }
      return inRange || (outRange ? { name: outRange.name, at: null } : null);
    } catch { return null; }
  }
  function statSig(now = Date.now()) {
    try {
      const st = fs.statSync(fileOf());
      const age = now - Math.max(st.mtimeMs, st.ctimeMs);
      // 막 바뀜 — 서명으로 판정하지 않는다(다음 물음에 다시 읽는다). 1초 넘는 미래 시각(시계 어긋남)은 서명을 믿는다.
      //   1초 안의 미래는 시각 정밀도 차이다(파일 시각은 ns · Date.now 는 ms — 막 쓴 파일이 -0.4ms 로 나와 '막 바뀜' 에서 빠졌다 · 디버깅 1회차)
      //   창이 0 이면(시험 · 끔) 막 바뀜은 없다
      if (racyMs > 0 && age > -FUTURE_SLACK_MS && age < racyMs) return null;
      return `${st.mtimeMs}:${st.ctimeMs}:${st.size}:${st.ino}`;
    } catch (e) { return e?.code === 'ENOENT' ? 'missing' : 'stat-error'; }
  }

  /** 손상 표지를 보존 파일로 다시 판정한다(corruptSibling — 보존 파일이 남아 있는 동안 켜져 있다 · 지우면 풀린다). */
  function siblingVerdict() { corruptFile = newestCorruptSibling(); corruptSeen = !!corruptFile; }

  /** 지금 내용을 읽어 적용한다 — { value, unreadable, gen }(같은 읽기의 목록과 세대). */
  function load() {
    // 읽기 **전** 서명 — 읽는 사이 파일이 바뀌면 다음 세대 확인에서 다시 읽는다(놓치지 않는 쪽). 리더가 재읽기 간격 안이면 stat 도 하지 않는다(r3770q E1)
    const st = reader.due() ? statSig() : null;
    const t0 = mono();   // 읽기 **전** 시각(읽는 사이 바뀐 것은 다음 간격에)
    // 막 바뀐 파일의 파싱 실패는 손상으로 단정하지 않는다 — 제자리에서 천천히 쓰는 도중(손으로 · 설정 도구)이면 반쯤 쓴 글이다. 보존(옮기기)하지 않고
    //   이번만 못 읽음으로 두고(직전 목록 · 쓰기 거절) 창이 지난 다음 읽기에서 다시 본다(디버깅 1회차: 반쯤 쓴 파일을 손상으로 옮겨 다 쓴 내용이 보존 파일 쪽에 들어가고 지정이 모두 빠졌다)
    const racy = racyParse && reader.due() && st === null;   // statSig 가 null = 막 바뀐 파일(없음 · stat 오류는 글자로 돌려준다) — stat 을 더 하지 않는다
    const r = reader.read(racy ? { preserve: false } : undefined);
    if (r.kind === 'corrupt' && racy) { unreadable = true; stat = null; return { value: last, unreadable, gen }; }
    if (r.kind !== 'read-error') corruptInPlace = r.kind === 'corrupt' && !r.backup;
    if (r.kind === 'ok') { if (corruptSibling) siblingVerdict(); else { corruptSeen = false; corruptFile = null; } }
    else if (r.kind === 'corrupt') { corruptSeen = true; corruptFile = corruptSibling && r.backup ? newestCorruptSibling() : null; }
    // '없음' — 보존이 원본을 옮겼거나(직전 손상 · 재시작 뒤) 사람이 지웠다. 옆에 보존 파일이 있는 동안만 손상으로 본다(읽을 때마다 다시 — 지우면 풀린다)
    else if (r.kind === 'missing') { if (corruptSibling) siblingVerdict(); else corruptFile = null; }
    if (r.kind === 'read-error') unreadable = true;   // 직전 목록을 이어 쓴다 — 세대 그대로(판이 바뀐 것이 아니다)
    else {
      if (r.kind === 'ok') last = normalize(r.value);
      else last = normalize(null);
      const seen = r.kind === 'corrupt' ? (r.backup ? String(r.backup) : 'in-place') : null;
      if (seen && seen !== warnedFor) console.warn(`[${tag}] ${r.backup ? emptyWarn : '손상된 파일을 옆으로 옮기지 못했습니다 — 원본이 그 자리에 그대로 있습니다. 먼저 복사해 두고 폴더 권한을 확인하세요(그동안 빈 목록으로 봅니다)'}`);
      warnedFor = seen;
      const s = r.kind === 'ok' ? r.text : '';
      // 적용한 내용이 바뀌면 세대. 못 읽는 동안 last 는 sig 의 목록 그대로라 같은 내용으로 풀리면 판이 같다(올리지 않는다) · 기동 때 못 읽었으면 sig 가 null 이라 풀릴 때 오른다
      if (s !== sig) gen += 1;
      unreadable = false; sig = s; stat = st; readAt = t0;
    }
    return { value: last, unreadable, gen };
  }

  return {
    load,
    /** 세대 — 돌려주기 전에 파일이 바뀌었는지 본다(규칙은 머리 주석). 응답 캐시 열쇠는 처리 **전에** 만들므로 세대가 파일 상태를 따라와야 한다(r3770o O1b). */
    generation() {
      if (unreadable || stat === null) load();   // 못 읽음 — 리더 간격 안이면 stat 도 하지 않는다(r3770q E1)
      else if (mono() >= readAt + WATCHED_RECHECK_MS) load();   // 서명이 같아도 간격마다 한 번 내용을 본다(r3770r C1) — 더하기로 견준다(r3770s F1)
      else if (statSig() !== stat) load();   // 서명이 다르거나 막 바뀐 파일
      return gen;
    },
    /** 마지막 load 가 읽기 오류였는가. */
    unreadable: () => unreadable,
    /** 지금 적용한 목록이 손상 파일을 보존하고 시작한 빈 목록인가(쓰기 · 정상 읽기 · 보존 파일 지움이 오면 풀린다). */
    corrupt: () => corruptSeen,
    /** 손상된 원본을 보존 파일로 옮기지 못해 **그 자리에** 있는가(부르는 쪽은 그 위에 쓰지 않는다 — 보존본 없이 덮인다). */
    corruptInPlace: () => corruptSeen && corruptInPlace,
    /** 가장 새 보존 파일 { name, at }(corruptSibling 일 때만 · 손상 표지가 켜진 동안). */
    corruptFile: () => (corruptSeen ? corruptFile : null),
    /** 이 프로세스가 내용을 한 번이라도 적용했는가(못 읽음이 기동 뒤 처음부터인지 — 직전 목록이 빈 목록인지 가른다 · 5축 2회차 N6). */
    everRead: () => sig !== null,
    /** 쓰기 — 원자적으로 쓰고 곧바로 적용한다(세대 +1 · 바뀜 알림). 못 읽은 파일 위에 쓰지 않는 판정은 부르는 쪽이 먼저 한다. */
    commit(text, value) {
      atomicWriteFileSync(fileOf(), text);
      reader.reset(); last = value; gen += 1; sig = text; stat = statSig();
      // 보존 파일이 남아 있으면 저장 뒤에도 손상 표지를 둔다(디버깅 1회차: 손상 위에 새 지정을 저장하면 200 으로 끝나고 표지가 지워져, 앞의 지정이 사라진 사실이 어느 화면에도 남지 않았다)
      corruptInPlace = false; warnedFor = null;
      if (corruptSibling) siblingVerdict(); else { corruptSeen = false; corruptFile = null; }
      if (onChange) { try { onChange(); } catch { /* 캐시 무효화 실패는 다음 읽기에 맡긴다 */ } }
    },
    onChange(fn) { onChange = typeof fn === 'function' ? fn : null; },
    /** 시험 — 읽은 상태를 비운다(세대 · 단조 시각은 둔다 — stat null 이면 다음 확인이 먼저 읽는다). */
    _reset() { reader.reset(); last = normalize(null); unreadable = false; sig = null; stat = null; corruptSeen = false; corruptFile = null; corruptInPlace = false; warnedFor = null; },
    /** 시험 — 막 바뀐 파일을 믿지 않는 창(ms). 인자 없으면 기본값. */
    _setRacyMs(ms = WATCHED_RACY_MS) { racyMs = ms; },
    /** 시험 — 다시 읽기 간격의 단조 시계(ms 를 돌려주는 함수). 인자 없으면 performance.now. */
    _setClock(fn) { mono = typeof fn === 'function' ? fn : monoNow; },
  };
}
