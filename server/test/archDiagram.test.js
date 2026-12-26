/**
 * test/archDiagram.test.js — 구성도 SVG(docs/diagrams)가 낡지 않게 한다.
 * 막는 것: ① 배열만 고치고 SVG 를 다시 만들지 않은 것 ② 옮기거나 지운 모듈이 그림에 남은 것 ③ 끊어진 화살표.
 * 막지 못하는 것: 화살표의 뜻이 코드와 맞는지(사람이 확인한다).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVICE, SYSTEM, render } from '../../scripts/arch-diagram.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASES = ['.', 'server/src', 'web/src'].map((b) => path.join(ROOT, b));

test('구성도 SVG 는 scripts/arch-diagram.mjs 의 출력과 같다', () => {
  for (const D of [SERVICE, SYSTEM]) {
    assert.equal(fs.readFileSync(path.join(ROOT, 'docs/diagrams', D.file), 'utf8'), render(D), `${D.file} — node scripts/arch-diagram.mjs 를 실행하세요`);
  }
});

test('서비스 구성도의 모듈 상자가 가리키는 경로는 모두 실제로 있다', () => {
  let seen = 0;
  for (const [, , , , color, title, sub] of SERVICE.n) {
    if (!sub || color === 'ext') continue;                                  // 바깥 장비 상자의 보조 글자는 경로가 아니다
    const paths = sub.replace(/\(.*\)|\s등$/g, '').trim().split('·');
    for (const p of paths) { seen += 1; assert.ok(BASES.some((b) => fs.existsSync(path.join(b, p))), `${title}: ${p} 가 없습니다`); }
  }
  assert.ok(seen >= SERVICE.n.length - 8, `경로를 ${seen}개만 확인했습니다`);
});

test('화살표의 양 끝은 그림에 있는 상자다', () => {
  for (const D of [SERVICE, SYSTEM]) {
    const ids = new Set(D.n.map((n) => n[0]));
    assert.equal(ids.size, D.n.length, `${D.title}: 상자 id 가 겹칩니다`);
    if (D === SYSTEM) ids.add('site');                                      // 상자가 아니라 법인 그룹 전체를 가리키는 점선
    for (const [a, b] of D.e) assert.ok(ids.has(a) && ids.has(b), `${D.title}: ${a} → ${b}`);
  }
});
