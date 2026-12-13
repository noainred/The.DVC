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
