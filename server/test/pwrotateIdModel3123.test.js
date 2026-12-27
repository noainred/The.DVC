import './_isolateConfig.js';
/**
 * pwrotateIdModel3123.test.js — v3.123: 등록부를 아무렇게나 고치면서 회차를 돌려도 **원장의 값은 그 값이 확인된 서버에만 간다**(무작위 순서 · 불변식은 `_pwIdModel.js` 머리말).
 *   규칙 하나씩은 `pwrotateHunt3123t.test.js`. 씨앗이 정해져 있어 결과가 늘 같다. 어긋나면 그 씨앗과 앞선 걸음들을 보인다.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';
import { idModel } from './_pwIdModel.js';

const B = await pwBox('pwidmodel3123', { source: 'live' });
after(() => { try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/** 어긋남이 없고, 모형이 실제로 돌았다(바꾸고 검증한 서버가 씨앗마다 하나는 넘는다 — 접속이 모두 막힌 판도 '어긋남 0' 이다). */
const clean = (r, seeds) => { assert.deepEqual(r.bad, []); assert.ok(r.changed > seeds * 2 && r.sent > r.changed, `모형이 제대로 돌지 않았다 — ${JSON.stringify(r)}`); };

test('물리 서버 — 등록 · 추가 대상을 넣고 지우고 다른 주소로 고치고 서버가 주소를 옮기는 사이에도', async () => { clean(await idModel(B, 'phys', { seeds: 24, steps: 60 }), 24); });
test('VM — vCenter 등록을 다른 vCenter 로 고치고 · 두 번 등록하고 · 지웠다 넣고 · 목록이 아직 앞 vCenter 의 것일 때도', async () => { clean(await idModel(B, 'vm', { seeds: 24, steps: 60 }), 24); });
test('VM — 목록이 고유 번호를 자주 못 읽고, 접속한 자리에서도 견주지 않는 앞 판의 엣지여도', async () => { clean(await idModel(B, 'vm', { from: 100, seeds: 24, steps: 60, unread: 3, oldEdge: true }), 24); });
