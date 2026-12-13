/**
 * ossec/service/startLock.js — 보안 서비스 **시작 표지**(main.js startService 가 토큰 확인 · 남은 소켓 치우기 · 듣기를 이 표지 안에서만 한다).
 * main.js 에서 떼어 냈다(반증 11회차 S11-3) — main.js 에는 소켓 경로를 지우는 곳이 clearStaleSocket 하나뿐이어야 한다(ossecDbg2S S2-5 소스 스윕).
 * 계정 저장소 · 설정 모듈을 불러오지 않는다(node 내장만).
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * 시작 표지(남긴 것 4 · 반증 10회차 재현: 죽은 소켓이 남은 채 서비스 둘이 같은 순간 뜨면 20번 중 6번 둘 다 떴다).
 * 폴더 안의 표지 폴더를 mkdir 한 번으로 **잡은 쪽만** 토큰 확인 · 남은 소켓 확인 · 지우기 · 듣기를 하고 놓는다 — 확인과 지우기 사이에 남의 새 소켓을 지우지 않게.
 *
 * 남은 표지(잡은 채 죽음 — 시작이 끝나기 전에는 SIGTERM 처리기가 없어 그 순간의 systemctl restart · SIGKILL · 전원 끊김이 표지를 남긴다):
 *  · 잡은 쪽은 표지 안에 `owner`(pid + 회마다 다른 표지값)를 남긴다. 기다리는 쪽은 그 pid 가 없으면(kill 0 → ESRCH) **바로** 치운다 —
 *    반증 11회차 S11-3: 예전에는 30초(START_LOCK_STALE_MS)가 지나야 치웠고 기다림은 10초라, 갓 남은 표지면 끝 코드 3('이미 돎') 으로 끝났다 →
 *    단위는 3 을 성공 · 다시 띄우지 않음으로 보아(RestartPreventExitStatus=3) 보안 서비스가 사람이 다시 시작할 때까지 내려가 있었다.
 *  · pid 가 이 프로세스이면 지금 쥔 표지(heldStamps)일 때만 산 것이다(같은 pid 를 다시 받은 새 프로세스 · 한 프로세스 안의 두 시작 — 시험).
 *  · owner 를 못 읽으면(쓰기 전 · 옛 판 표지) 또는 pid 가 산 것으로 보여도(다른 프로세스가 그 번호를 받음) 나이로 — 30초 넘음 · 30초 넘게 미래(시계가 뒤로 감)면 치운다.
 *    EPERM(다른 계정의 프로세스)은 산 것으로 본다(보수적 — 나이가 마저 판단).
 *  · 치우기는 이름을 바꿔서(같은 표지를 둘이 치우지 않게). 남은 틈(적힌 경합 — 반증 10회차 '남긴 것 3' (나)): 둘이 **같은 순간** 같은 남은 표지를 보고 치우면
 *    늦게 바꾼 쪽이 먼저 잡은 쪽의 새 표지를 옮길 수 있다 — 지원하는 길(단위 하나 · 감독기 자식 하나)은 같은 폴더에 둘을 동시에 띄우지 않는다.
 * 기다림은 START_LOCK_WAIT_MS 까지 — 넘으면 'start-lock-busy'(끝 코드 1 — 'already-running' 이 아니다: 표지만 보고 '이미 돎' 이라고 단정하지 않는다).
 * 놓기는 **자기 표지만**(반증 12회차 S12-3): 내가 쓴 owner 가 그대로면 지운다. owner 가 없는 표지는 **내가 owner 를 못 썼고 그 폴더가 내가 만든 그 폴더일 때만**
 * (장치:inode:생성 시각 — mkdir 직후에 잰 값) 지운다 — 예전에는 owner 가 없으면 무조건 지워, 쥔 동안 내 표지가 남은 것으로 판정돼 다른 쪽이 치우고 새로 잡은
 * 직후(mkdir 은 했고 owner 는 아직 안 씀)의 **남의 새 표지**를 지웠다(그쪽은 표지 없이 임계 구간에 있고 셋째가 또 잡을 수 있었다).
 */
export const START_LOCK_NAME = 'start.lock';
export const START_LOCK_OWNER = 'owner';
export const START_LOCK_STALE_MS = 30_000;
export const START_LOCK_WAIT_MS = 10_000;
const OWNER_RE = /^(\d{1,10}) ([0-9a-f]{32})$/;
const heldStamps = new Set();
/** 그 pid 의 프로세스가 있는가 — true(있음 · 다른 계정이라 EPERM) · false(없음 ESRCH) · null(모름 — pid 가 아님 · 그 밖의 오류). 0 · 1 · 음수는 부르지 않는다(kill 0 은 프로세스 묶음). */
export function pidAlive(pid, kill = (p, sig) => process.kill(p, sig)) {
  if (!Number.isSafeInteger(pid) || pid <= 1) return null;
  try { kill(pid, 0); return true; } catch (e) { return e?.code === 'ESRCH' ? false : (e?.code === 'EPERM' ? true : null); }
}
const readOwner = (file) => { try { return fs.readFileSync(file, 'utf8').slice(0, 100).trim(); } catch { return null; } };
/** 표지를 쥔 프로세스가 확실히 없는가(owner 를 읽었고 그 pid 가 없음 · 또는 이 프로세스인데 지금 쥔 표지가 아님). 모르면 false — 나이로 판단. */
function ownerGone(stamp, alive) {
  const m = OWNER_RE.exec(stamp ?? '');
  if (!m) return false;
  const pid = Number(m[1]);
  if (pid === process.pid) return !heldStamps.has(stamp);
  return alive(pid) === false;
}
/** 남은 표지를 이름을 바꿔 치운다 — 바꿨으면 true. 못 바꿨으면 false(다른 쪽이 먼저 치움 · 폴더에 쓸 수 없음 — 부르는 쪽이 기다림 · 시한으로: 헛돌지 않게). */
function clearStaleLock(lockDir, tag, rename) {
  const gone = `${lockDir}.stale-${process.pid}-${tag}-${randomBytes(4).toString('hex')}`;
  try { rename(lockDir, gone); } catch { return false; }
  try {
    if (fs.lstatSync(gone, { bigint: true }).isDirectory()) { try { fs.unlinkSync(path.join(gone, START_LOCK_OWNER)); } catch { /* 없음 */ } fs.rmdirSync(gone); } else fs.unlinkSync(gone);
  } catch { /* 표지가 아닌 것이 들어 있으면 두고 간다 — 이름이 달라 다음 잡기를 막지 않는다 */ }
  return true;
}
/** 표지 폴더의 정체(장치:inode:생성 시각 — bigint) — 못 읽으면 null. 같은 경로에 새로 만든 폴더와 가른다(놓기 판정). */
const dirIdOf = (p) => {
  try { const st = fs.lstatSync(p, { bigint: true }); return st.isDirectory() ? `${st.dev}:${st.ino}:${st.birthtimeNs}` : null; } catch { return null; }
};
const writeOwnerFile = (file, stamp) => fs.writeFileSync(file, stamp, { flag: 'wx', mode: 0o600 });
/**
 * @param {{ now?: () => number, sleep?: (ms: number) => Promise<void>, alive?: (pid: number) => boolean|null, rename?: (a: string, b: string) => void,
 *   writeOwner?: (file: string, stamp: string) => void }} [o]
 *   시험이 시계 · 기다림 · 쥔 프로세스 확인 · 이름 바꾸기(치우기 실패) · owner 쓰기(쓰기 실패)를 바꾼다.
 */
export async function withStartLock(dir, fn, { now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), alive = pidAlive, rename = fs.renameSync, writeOwner = writeOwnerFile } = {}) {
  const lockDir = path.join(dir, START_LOCK_NAME);
  const ownerFile = path.join(lockDir, START_LOCK_OWNER);
  const stamp = `${process.pid} ${randomBytes(16).toString('hex')}`;
  const t0 = now();
  for (;;) {
    try { fs.mkdirSync(lockDir, { mode: 0o700 }); break; } catch (e) { if (e?.code !== 'EEXIST') throw e; }
    let st = null;
    // 숫자형 stat 대신 bigint(main.js clearStaleSocket 과 같은 이유 — 표지 자리에 소켓 · FIFO 가 있으면 숫자형 stat 이 realpathSync 의 공유 statValues 를 흐린다)
    try { st = fs.lstatSync(lockDir, { bigint: true }); } catch (e) { if (e?.code === 'ENOENT') continue; }   // 방금 풀렸다 — 다시 잡아 본다
    const age = st ? now() - Number(st.mtimeMs) : 0;
    if ((ownerGone(readOwner(ownerFile), alive) || Math.abs(age) > START_LOCK_STALE_MS) && clearStaleLock(lockDir, now(), rename)) continue;
    if (now() - t0 > START_LOCK_WAIT_MS) throw Object.assign(new Error(`보안 서비스 시작 표지(${lockDir})를 ${Math.round(START_LOCK_WAIT_MS / 1000)}초 안에 잡지 못했습니다 — 다른 보안 서비스가 시작 중이거나 표지를 쥔 채 멈췄습니다(끝 코드 1 — 다시 띄우면 그때 다시 봅니다)`), { code: 'start-lock-busy' });
    await sleep(25);
  }
  // 방금 만든 표지 폴더의 정체 — owner 를 못 썼을 때 놓기가 '내가 만든 그 폴더' 인지 본다(갓 만든 표지는 나이가 0 이라 이 사이에 남이 치우지 않는다)
  const mine = dirIdOf(lockDir);
  heldStamps.add(stamp);
  let wrote = false;
  try { writeOwner(ownerFile, stamp); wrote = true; } catch { /* 못 씀 — 남으면 다른 쪽은 나이로만 판단(30초) */ }
  try { return await fn(); } finally {
    heldStamps.delete(stamp);
    // 내 표지일 때만 놓는다(S12-3) — 30초를 넘겨 쥐는 동안 다른 쪽이 치우고 새로 잡은 표지는 owner 가 다르거나(썼음) 아직 없다(쓰기 전) — 어느 쪽도 지우지 않는다.
    // owner 가 없는 표지를 지우는 것은 내가 owner 를 못 썼고 그 자리가 내가 만든 그 폴더일 때뿐(빈 내 표지가 남아 다음 시작이 30초 기다리지 않게 — 반증 12회차 P04)
    const cur = readOwner(ownerFile);
    if (cur === stamp) {
      try { fs.unlinkSync(ownerFile); } catch { /* 이미 없음 */ }
      try { fs.rmdirSync(lockDir); } catch { /* 이미 없음 · 비어 있지 않음(남의 표지) */ }
    } else if (cur == null && !wrote && mine != null && dirIdOf(lockDir) === mine) {
      try { fs.rmdirSync(lockDir); } catch { /* 이미 없음 · 비어 있지 않음 */ }
    }
  }
}
