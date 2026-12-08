/**
 * OS 보안 점검 faillock 시험의 임시 폴더 기준(7회차 반증 R7-L3) — 스크립트의 사슬 걷기는 경로 전체가 `^[-A-Za-z0-9._/]+$` 일 때만 셸로 넘긴다(script.js).
 * 시험이 `/etc/pam.d` 를 임시 폴더로 바꿔 돌리므로, 임시 폴더 경로에 허용 밖 글자(`+` · 공백 · 한글 · `~`)가 있으면 사슬이 전부 '못 읽음' 이 되어 시험이 틀린 까닭으로 실패했다.
 * os.tmpdir() 가 허용 글자면 그것, 아니면 /tmp(있고 쓸 수 있을 때), 둘 다 안 되면 까닭을 말하는 오류로 멈춘다(건너뛰지 않는다).
 */
import fs from 'node:fs';
import os from 'node:os';

export const PAM_PATH_RE = /^[-A-Za-z0-9._/]+$/;
let picked = null;
export function pamTmpBase() {
  if (picked) return picked;
  const tried = [];
  for (const cand of [os.tmpdir(), '/tmp']) {
    let real = cand;
    try { real = fs.realpathSync(cand); } catch { tried.push(`${cand}(없음)`); continue; }
    if (!PAM_PATH_RE.test(real)) { tried.push(`${real}(허용 밖 글자)`); continue; }
    try { fs.accessSync(real, fs.constants.W_OK); } catch { tried.push(`${real}(쓸 수 없음)`); continue; }
    picked = real;
    return real;
  }
  throw new Error(`faillock 시험의 임시 폴더를 정하지 못함 — 사슬 걷기는 경로가 ${PAM_PATH_RE} 일 때만 읽는다: ${tried.join(' · ')} — TMPDIR 을 허용 글자 경로로 두세요`);
}
