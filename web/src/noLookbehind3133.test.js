// v3.136 반증 2회차 N1: 웹 소스에 정규식 뒤보기((?<= · (?<!)를 쓰지 않는다.
//   옛 Safari(16.4 미만)는 뒤보기를 모른다. 빌드 대상(safari14)이라 esbuild 가 정규식 리터럴을 new RegExp(...) 로 바꾸므로, 묶음을 읽는 단계가 아니라
//   그 줄이 실행되는 순간(그리기) SyntaxError 가 나 화면 영역이 통째로 오류 상자로 바뀐다(물리서버 폴더 이름 칸 첫 판 — 모의 재현).
//   syncLogic.js 에 같은 규칙이 이미 있었지만 시험이 없어 다시 들어왔다 — 여기서 웹 소스 전체를 훑는다(시험 파일 · 주석 제외).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './test/_stripComments.js';

const here = path.dirname(fileURLToPath(import.meta.url));
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(js|jsx|mjs)$/.test(e.name) && !/\.test\.(js|jsx|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('웹 소스 — 정규식 뒤보기 금지(옛 Safari)', () => {
  it('src 아래 시험이 아닌 파일에 (?<= · (?<! 가 없다', () => {
    const files = walk(here);
    expect(files.length).toBeGreaterThan(200);   // 훑기 자체가 비지 않았는지
    const hits = files.filter((f) => /\(\?<[=!]/.test(stripComments(fs.readFileSync(f, 'utf8')))).map((f) => path.relative(here, f));
    expect(hits).toEqual([]);
  });
});
