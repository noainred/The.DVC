// 코어 방향 전체 시안 — 관제판 아트보드 생성.  node gen.mjs [이름…]   (세로로 흐르는 판의 높이는 heights.json — fit.mjs 가 잰다)
import fs from 'node:fs';
import { makeModel } from './data.mjs';
import { buildWide, buildNarrow, buildMid, buildNotice } from './board.mjs';
const OUT = process.env.HUD_OUT || new URL('..', import.meta.url).pathname; fs.mkdirSync(OUT, { recursive: true });
const HF = new URL('./heights.json', import.meta.url); const HT = fs.existsSync(HF) ? JSON.parse(fs.readFileSync(HF, 'utf8')) : {};
const B = {
  Board: () => buildWide(makeModel('main'), '관제판 — 기본(확인 필요 3 · 실패를 비춤)'),
  BoardCalm: () => buildWide(makeModel('calm'), '관제판 — 확인할 것이 없을 때(최근 통신을 비춤)'),
  BoardPinned: () => buildWide(makeModel('pinned'), '관제판 — 낡음 연결에 고정'),
  BoardFail: () => buildWide(makeModel('fail'), '관제판 — 엣지 한 곳이 통째로 실패'),
  BoardMany56: () => buildWide(makeModel('many56'), '관제판 — 엣지 56곳'),
  BoardMany80: () => buildWide(makeModel('many80'), '관제판 — 엣지 80곳'),
  BoardMany96: () => buildWide(makeModel('many96'), '관제판 — 엣지 96곳'),
  BoardWarm: () => buildWide(makeModel('warm'), '관제판 — 중앙 재시작 3분 뒤'),
  BoardNoData: () => buildWide(makeModel('nodata'), '관제판 — 3시간 뒤에도 기록 없음'),
  BoardLost: () => buildWide(makeModel('lost'), '관제판 — 조회 실패(직전 값)'),
  BoardRegistry: () => buildWide(makeModel('registry'), '관제판 — 등록부 · 주기 설정을 못 읽음'),
  BoardNoGroups: () => buildNotice(makeModel('nogroups'), '관제판 — 응답에 묶음 정보가 없음'),
  Board1280: () => buildWide(makeModel('main'), '관제판 — 1280×720(0.8배)', { scale: 0.8 }),
  BoardMid: () => buildMid(makeModel('main'), '관제판 — 중간 배치(1024)', { W: 1024, H: HT.BoardMid || 1400 }),
  BoardTablet: () => buildNarrow(makeModel('main'), '관제판 — 좁은 판 두 열(768)', { W: 768, H: HT.BoardTablet || 1700 }),
  BoardNarrow: () => buildNarrow(makeModel('main'), '관제판 — 좁은 판(400)', { W: 400, H: HT.BoardNarrow || 2400 }),
};
const want = process.argv.slice(2);
for (const [k, fn] of Object.entries(B)) if (!want.length || want.includes(k)) { const h = fn(); if (h.includes('{{')) throw new Error(k + ' 에 겹중괄호'); fs.writeFileSync(`${OUT}/${k}.dc.html`, h); console.log(k, h.length); }
