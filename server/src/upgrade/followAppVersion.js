/**
 * upgrade/followAppVersion.js — 로컬 수집 프로세스가 중앙의 업그레이드를 따라간다(설계 `docs/design/cpu-stability` R3-B).
 *
 * 로컬 수집 프로세스(LOCAL_COLLECTOR=1)는 중앙과 **같은 앱 디렉터리**를 쓰고 스스로 업그레이드하지 않는다(config.js — 두 프로세스가
 * 같은 디렉터리를 바꾸면 안 된다). 중앙이 업그레이드로 앱을 바꾸면 수집 프로세스는 옛 코드를 메모리에 든 채 계속 돈다 — 그래서
 * 60초마다 디스크의 `package.json` 버전을 읽어 **지금 도는 버전과 다르면 정상 종료 경로로 끝난다.** 서비스 관리자(systemd
 * Restart=always)가 새 코드로 다시 띄운다.
 *  - 읽기 실패 · 형식 오류는 버전이 바뀐 것으로 보지 않는다(업그레이드 중간의 빈 순간에 끝나지 않게 — 다음 주기에 다시 본다).
 *  - 같은 '다른 버전' 이 두 번 연속 보일 때만 끝난다(교체 중 잠깐 보이는 값에 반응하지 않게).
 */
import fs from 'node:fs';

/** 디스크의 버전(읽지 못하면 null). */
export function readDiskVersion(file) {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'))?.version;
    return typeof v === 'string' && /^\d+\.\d+\.\d+/.test(v) ? v : null;
  } catch { return null; }
}

/**
 * 판정기 — check() 를 부를 때마다 디스크 버전을 보고, 다른 버전이 두 번 연속이면 { exit: true, to }.
 * @param running 지금 도는 버전
 */
export function createVersionFollower(running, { read }) {
  let seen = null;
  return {
    check() {
      const v = read();
      if (!v || v === running) { seen = null; return { exit: false }; }
      if (seen === v) return { exit: true, from: running, to: v };
      seen = v;
      return { exit: false, pending: v };
    },
  };
}

let timer = null;
/** 기동 시 1회(LOCAL_COLLECTOR 일 때만 index.js 가 부른다). */
export function startFollowAppVersion({ running, file, onExit, everyMs = 60_000 }) {
  if (timer || !running || running === '0.0.0') return false;
  const f = createVersionFollower(running, { read: () => readDiskVersion(file) });
  timer = setInterval(() => {
    try {
      const r = f.check();
      if (r.exit) {
        clearInterval(timer); timer = null;
        console.log(`[local-collector] 앱 버전이 ${r.from} → ${r.to} 로 바뀌었습니다(중앙 업그레이드) — 새 코드로 다시 시작하려고 끝냅니다`);
        onExit(r);
      }
    } catch { /* 다음 주기에 다시 본다 */ }
  }, everyMs);
  timer.unref?.();
  return true;
}
