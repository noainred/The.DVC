#!/usr/bin/env python3
"""dvc_disk_bench.py — 서버 집중 모니터링 ‘디스크 속도 측정’ 의 자체 측정 프로그램(fio 가 없는 서버용).

Python 3.6+ 표준 라이브러리만. 감싸는 실행 파일(dvc-disk-bench)만 부른다.
  dvc_disk_bench.py rseq|rrand <장치> <초> <시작 바이트> <길이 바이트>   읽기 — O_RDONLY 로만 연다
  dvc_disk_bench.py wseq       <파일> <초> 0 <길이 바이트>                 쓰기 — 새 파일만(O_EXCL · O_NOFOLLOW) · 끝에 fsync 까지 잰다
  dvc_disk_bench.py wrand      <파일> <초> 0 <길이 바이트>                 있는 보통 파일에만(O_NOFOLLOW) — 장치 파일이면 거절
출력은 JSON 한 줄: bytes · ios · ns · lat_mean_ns · lat_p99_ns. 동시 요청은 1개다(QD1).
"""
import json
import mmap
import os
import random
import stat
import sys
import time

SEQ = 1024 * 1024
RND = 4096
NS = 1000000000


def now():
    # time.monotonic_ns 는 3.7 부터다(RHEL 7 의 python3 는 3.6)
    return int(time.monotonic() * NS)


def fail(code):
    print(json.dumps({"error": code}))
    return 3


def bucket(ns):
    """2의 거듭제곱 구간을 64칸으로 나눈 칸 번호(칸 너비는 값의 약 1.6% 이하)."""
    e = max(ns.bit_length() - 7, 0)
    return (e << 7) | (ns >> e)


def upper(k):
    e = k >> 7
    return (((k & 127) + 1) << e) - 1


def pct99(hist, total):
    need = total - total // 100
    seen = 0
    for k in sorted(hist):
        seen += hist[k]
        if seen >= need:
            return upper(k)
    return None


def main(argv):
    if len(argv) != 6 or argv[1] not in ("rseq", "rrand", "wseq", "wrand"):
        return fail("args")
    mode, path = argv[1], argv[2]
    try:
        secs, start, length = int(argv[3]), int(argv[4]), int(argv[5])
    except ValueError:
        return fail("args")
    bs = SEQ if mode.endswith("seq") else RND
    if not 1 <= secs <= 120 or start < 0 or start % RND or length < bs:
        return fail("args")
    write = mode[0] == "w"
    base = os.O_DIRECT | os.O_CLOEXEC | os.O_NOFOLLOW
    try:
        if mode == "wseq":
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | base, 0o600)
        else:
            fd = os.open(path, (os.O_WRONLY if write else os.O_RDONLY) | base)
    except OSError as e:
        return fail("open-%d" % (e.errno or 0))
    try:
        st = os.fstat(fd)
        if write and not stat.S_ISREG(st.st_mode):
            return fail("not-file")
        if not write and not (stat.S_ISBLK(st.st_mode) or stat.S_ISREG(st.st_mode)):
            return fail("not-block")
        buf = mmap.mmap(-1, bs)
        if write:
            # 압축 · 중복 제거하는 SSD 에서 부풀지 않게 난수를 쓴다
            buf[:] = os.urandom(bs)
        n = length // bs
        ios = done = lat = i = 0
        hist = {}
        rnd = random.Random()
        t0 = now()
        end = t0 + secs * NS
        t = t0
        while t < end:
            if mode.endswith("rand"):
                off = rnd.randrange(n) * bs
            else:
                if i >= n:
                    if write:
                        break
                    i = 0
                off = i * bs
                i += 1
            if write:
                # 4 KiB 조각마다 순번 3바이트를 찍어 같은 내용이 되풀이되지 않게 한다(중복 제거하는 디스크에서 부풀지 않게)
                for b in (0, 1, 2):
                    buf[b::RND] = bytes((ios >> (8 * b) & 255,)) * (bs // RND)
            os.lseek(fd, start + off, os.SEEK_SET)
            a = now()
            got = os.writev(fd, [buf]) if write else os.readv(fd, [buf])
            t = now()
            if got != bs:
                return fail("short")
            ios += 1
            done += got
            lat += t - a
            k = bucket(t - a)
            hist[k] = hist.get(k, 0) + 1
        if write:
            os.fsync(fd)
            t = now()
        print(json.dumps({"bytes": done, "ios": ios, "ns": t - t0, "lat_mean_ns": lat // ios if ios else None,
                          "lat_p99_ns": pct99(hist, ios) if ios else None}))
        return 0
    except OSError as e:
        return fail("io-%d" % (e.errno or 0))
    finally:
        os.close(fd)


if __name__ == "__main__":
    sys.exit(main(sys.argv))
