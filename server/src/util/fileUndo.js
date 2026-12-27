/**
 * util/fileUndo.js — 설정 파일 하나를 **지금 바이트 그대로** 되돌리는 함수를 만든다.
 *
 *  · 저장소 여럿에 이어서 쓰는 저장(키볼트 가져오기 — ‘전부 넣거나 전부 안 넣거나’)이 뒤의 저장소에서 실패했을 때 앞서 쓴 파일을 되돌리는 데 쓴다.
 *  · 값으로 되돌리면 지금 키로 못 연 암호문(메모리에는 빈 값)이 사라진다 — 바이트로 되돌리면 그대로 돌아온다.
 *  · ⚠ **한 틱 안에서만** 쓴다(쓰기 → 되돌리기 사이에 await 가 있으면 그 사이의 다른 저장을 지운다). 메모리 사본을 가진 등록부는 자기 모듈에서 감싸 함께 되돌린다.
 *  · 지금 바이트가 예전과 같으면 쓰지 않는다. 디스크가 가득 차 그 파일을 **못 쓴** 저장을 되돌릴 때 예전에는 같은 바이트를 또 쓰다 실패해, 아무것도 바뀌지 않았는데 ‘되돌리지 못했습니다’ 라고 했다(재현).
 *    쓰기가 던져도 파일이 예전과 같으면 되돌린 것이다 — 던진 것이 아니라 바이트로 판정한다(저장이 파일을 쓴 뒤에 던진 경우도 여기서 되돌린다).
 *  · SQLite 파일에는 쓰지 않는다(트랜잭션이 있다 · fs 로 열면 잠금이 풀린다).
 */
import fs from 'node:fs';
import { atomicWriteFileSync } from './atomicWrite.js';

/** @param {string} file @returns {() => void} 되돌리기 — 부를 때 파일이 없었으면 지운다. 읽지 못하면 던진다(되돌릴 수 없는 채로 쓰기를 시작하지 않는다) */
export function fileUndoPoint(file) {
  if (/\.db$/i.test(file)) throw Object.assign(new Error('fileUndoPoint: SQLite 파일은 되돌리지 않습니다'), { code: 'ERR_INVALID_ARG_VALUE' });
  let was = null; let mode = 0o600;
  try { mode = fs.statSync(file).mode & 0o777; was = fs.readFileSync(file); } catch (e) { if (e?.code !== 'ENOENT') throw e; }
  const same = () => { try { return was !== null && fs.readFileSync(file).equals(was); } catch (e) { return was === null && e?.code === 'ENOENT'; } };
  return () => {
    if (same()) return;
    try { if (was === null) fs.rmSync(file, { force: true }); else atomicWriteFileSync(file, was, { mode }); } catch (e) { if (!same()) throw e; }
  };
}
