// 랙 실장도 — 2026-12-21 61회차(60회차 수정분 반증) 수정의 서버 몫. 화면 몫은 web rackViewR61fix1221.
//   R61L-1(L 재현 · 58회차 `twoGenMemo` 부터 두 벌 · 60회차 바이트 무게에서 계약이 깨짐): 두 세대 기억이 지난 세대에서 칸을 옮길 때 **부른 쪽 열쇠**(같은 글 · 다른 객체)로
//     다시 넣어 Map 열쇠만 새 객체가 되고 값 목록은 처음 열쇠를 가리켰다 — 같은 host 글을 두 벌 쥐는데 무게(값이 열쇠와 같으면 세지 않는다)는 한 벌만 셌다.
//     중앙 등록부(`loadRegistry` — 부를 때마다 structuredClone) · 엣지 push(JSON.parse)는 바퀴마다 새 객체라 적대 입력 없이도 생긴다(실제 힙 ÷ 무게 1.2~1.8 — 등록부 5천 대 · 2,048자).
//     60회차 힙 시험은 한 바퀴만 재서 몰랐다 → 옮길 때 처음 열쇠 객체로 넣는다 · 이 시험은 **새 객체로 둘째 바퀴**를 돌린 뒤 잰다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr61fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });

const TH = '\u0e44\u0e17\u0e22';
/** 자식 프로세스(gc)에서 — 한 바퀴를 열쇠 배열 A 로 · 기억을 한 세대 돌리고 · 둘째 바퀴를 A 의 새 복사본(JSON — 등록부 structuredClone · 엣지 push 와 같다)으로 돌린 뒤
 *  두 배열을 놓고 기억만 비울 때 돌아오는 힙과 무게를 잰다. 둘째 바퀴가 같은 배열이면(`same`) 대조. */
function measure(which, shape, mode) {
  const src = new URL('../src/rack/material.js', import.meta.url).href;
  const code = `
    const M = await import(${JSON.stringify(src)});
    const TH = ${JSON.stringify(TH)};
    const p5 = (i) => String(i).padStart(5, '0');
    const P = new URL('https://' + TH.repeat(55)).hostname;
    const shapes = {
      ascii256: (i) => ('https://idrac-' + p5(i) + '.' + 'a'.repeat(240)).slice(0, 248) + '.example',
      ascii2048: (i) => ('https://idrac-' + p5(i) + '.mgmt.example/' + 'p'.repeat(2100)).slice(0, 2048),
      puny: (i) => 'idrac-' + p5(i) + '.' + P + '.example',
    };
    const mk = shapes[${JSON.stringify(shape)}]; const N = 8000; const WHICH = ${JSON.stringify(which)};
    const g = () => { for (let i = 0; i < 4; i += 1) globalThis.gc(); return process.memoryUsage().heapUsed; };
    const fresh = () => JSON.parse(JSON.stringify(Array.from({ length: N }, (_, i) => mk(i))));
    const touch = (list) => { for (const h of list) { if (WHICH === 'forms') M._hostsOfServerForTest({ id: 'w', host: h }); else M.rackVariants(h); } };
    // 맨 위 코드가 배열을 직접 만지면 그 틀의 임시 칸이 끝까지 붙잡는다(60회차 실측) — 함수 안에서만
    const box = {};
    const run = () => {
      M._setFormsMemoMaxForTest();
      box.a = fresh(); touch(box.a);
      M._memoTurnForTest();
      box.b = ${JSON.stringify(mode)} === 'same' ? box.a : fresh(); touch(box.b);
      const st = M._formsMemoForTest()[WHICH];
      box.a = null; box.b = null;
      return st;
    };
    const st = run();
    const h1 = g(); M._setFormsMemoMaxForTest(); const h2 = g();
    console.log(JSON.stringify({ cur: st.cur, prev: st.prev, weight: st.bytes, freed: h1 - h2 }));`;
  const dir = fs.mkdtempSync(path.join(tmp, `${which}-${shape}-${mode}-`));
  const r = spawnSync(process.execPath, ['--expose-gc', '--input-type=module', '-e', code], { cwd: path.dirname(fileURLToPath(import.meta.url)), env: { ...process.env, CONFIG_DIR: dir, RACK_DB: path.join(dir, 'rack.db') }, encoding: 'utf8', timeout: 180_000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

test('R61L-1: 새 객체로 돌린 둘째 바퀴 뒤에도 기억이 쥔 힙 ≤ 무게 — 옮길 때 처음 열쇠로 넣는다(host 갈래 · 랙 판 변형)', () => {
  const cases = [['forms', 'ascii256'], ['forms', 'ascii2048'], ['forms', 'puny'], ['rack', 'puny']];
  for (const [which, shape] of cases) {
    const fr = measure(which, shape, 'fresh');
    const sm = measure(which, shape, 'same');
    const tag = `${which} ${shape} ${JSON.stringify({ fr, sm })}`;
    assert.equal(fr.cur, 8000, tag); assert.equal(fr.prev, 0, tag);   // 둘째 바퀴가 지난 세대에서 모두 옮겼다(다시 계산하지 않았다)
    assert.equal(fr.weight, sm.weight, tag);                           // 옮겨도 무게는 그대로
    assert.ok(fr.freed <= fr.weight, `기억이 무게보다 많은 힙을 쥔다(옮길 때 새 열쇠로 넣어 같은 글을 두 벌?) ${tag}`);
    // 새 객체 바퀴가 같은 객체 바퀴보다 칸당 열쇠 한 벌(256자 · 약 280B)만큼 더 쥐면 두 벌이다 — 칸당 64B 안이어야 한다(측정 흔들림)
    assert.ok(fr.freed - sm.freed <= 64 * 8000, `새 객체 바퀴가 열쇠를 한 벌 더 쥔다 ${tag}`);
    assert.ok(fr.freed >= fr.weight * 0.3, `재는 값이 지나치게 작다(측정이 아무것도 놓지 않았다?) ${tag}`);
  }
});
