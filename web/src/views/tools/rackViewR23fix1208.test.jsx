// 랙 실장도 23회차(전체 디버깅 5회차) 화면 · 시험 축 수정의 회귀.
//   R23W-1 기록을 지운 뒤의 '집계 다시 세기' 가 돌고 있는 집계와 겹쳐 409 를 받고, 요청 순번이 앞 집계의 성공까지 버렸다 — 한 번에 하나(`coalescedRun`).
//   R23W-3 기록 관리 상태(SeenRecords)가 그리기(SeenRecordsView)에 넘기는 속성을 어떤 시험도 보지 않았다(변이 9건 생존) — 넘김 자리를 통째로 고정한다.
//   (R23W-2 는 `rackViewR22fix1205.test.jsx` 의 다시 읽기 시험 · R23W-4 는 `views/perfClientLogic.test.js` loadingView)
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as V from './rackView.js';

const here = path.dirname(new URL(import.meta.url).pathname);
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
const CENSUS = strip(fs.readFileSync(path.join(here, 'RackMaskCensus.jsx'), 'utf8'));
const tick = (ms = 0) => new Promise((res) => { setTimeout(res, ms); });
const gate = () => { let open; const p = new Promise((res) => { open = res; }); return { p, open }; };

describe('R23W-1: 무거운 집계는 한 번에 하나(coalescedRun)', () => {
  const mk = () => {
    const st = { started: 0, finished: 0, running: 0, maxRunning: 0, gates: [] };
    const run = async () => {
      st.started += 1; st.running += 1; st.maxRunning = Math.max(st.maxRunning, st.running);
      const g = gate(); st.gates.push(g);
      await g.p;
      st.running -= 1; st.finished += 1;
    };
    return { st, run };
  };
  it('돌고 있는 동안 다시 부르면 새로 보내지 않고 — 앞 집계를 끝까지 받은 뒤 한 번 더 센다(겹치지 않는다)', async () => {
    const { st, run } = mk();
    const load = V.coalescedRun(run);
    const p1 = load();
    await tick();
    expect(st.started).toBe(1);
    const p2 = load();   // 지운 뒤의 다시 세기
    const p3 = load();   // 또 한 번 — 합쳐진다
    expect(p2).toBe(p1);
    expect(p3).toBe(p1);
    await tick();
    expect(st.started).toBe(1);   // 겹쳐 보내지 않는다(서버 동시 1건 잠금 — 409)
    st.gates[0].open();
    await tick();
    expect(st.finished).toBe(1);   // 앞 집계는 버리지 않고 끝난다
    expect(st.started).toBe(2);    // 끝난 뒤 한 번 더(지운 뒤의 값)
    st.gates[1].open();
    await p1;
    expect(st.finished).toBe(2);
    expect(st.maxRunning).toBe(1);
    // 끝난 뒤 다시 부르면 새 흐름
    const p4 = load();
    expect(p4).not.toBe(p1);
    await tick();
    expect(st.started).toBe(3);
    st.gates[2].open();
    await p4;
  });
  it('겹치지 않으면 한 번만 · 창이 닫히면(alive 거짓) 새로 · 한 번 더 보내지 않는다', async () => {
    const { st, run } = mk();
    let alive = true;
    const load = V.coalescedRun(run, { alive: () => alive });
    const p1 = load();
    await tick();
    load();   // 한 번 더 예약
    alive = false;   // 그 사이 창을 닫음
    st.gates[0].open();
    await p1;
    expect(st.started).toBe(1);   // 닫힌 창은 한 번 더 세지 않는다(22회차 R22W-3 과 같은 꼴)
    await load();
    expect(st.started).toBe(1);   // 닫힌 뒤 부르기도 보내지 않는다
    alive = true;
    const p2 = load();
    await tick();
    st.gates[1].open();
    await p2;
    expect(st.started).toBe(2);
  });
  it('run 이 던져도 다음 부르기는 새로 돈다(잠긴 채 남지 않는다)', async () => {
    let n = 0;
    const load = V.coalescedRun(async () => { n += 1; if (n === 1) throw new Error('x'); });
    await expect(load()).rejects.toThrow('x');
    await load();
    expect(n).toBe(2);
  });
  it('배선 — 가림 집계 창은 집계를 coalescedRun 하나로 보내고(요청 순번 없음) 지운 뒤의 다시 세기 · 다시 세기 단추 · 처음 열기가 모두 그 하나를 부른다', () => {
    const body = CENSUS.slice(CENSUS.indexOf('export default function RackMaskCensus('), CENSUS.indexOf('\nfunction SeenRecords('));
    expect(body).toMatch(/const \[load\] = useState\(\(\) => coalescedRun\(async \(\) => \{\n\s+setBusy\(true\);\n\s+try \{ const r = await fetchJson\('\/tools\/rack\/mask-census'\); if \(alive\.current\) \{ setData\(r\); setErr\(null\); \} \}\n\s+catch \(e\) \{ if \(alive\.current\) setErr\(e\); \}\n\s+finally \{ if \(alive\.current\) setBusy\(false\); \}\n\s+\}, \{ alive: \(\) => alive\.current \}\)\);/);
    expect(body).toMatch(/useEffect\(\(\) => \{ alive\.current = true; load\(\); return \(\) => \{ alive\.current = false; \}; \}, \[load\]\);/);
    expect(body).not.toMatch(/seq/);
    expect(body).not.toMatch(/fetchJson\('\/tools\/rack\/mask-census'\)[\s\S]*fetchJson\('\/tools\/rack\/mask-census'\)/);
    expect(body).toMatch(/disabled=\{busy\} onClick=\{load\}>/);
    expect(body).toMatch(/<SeenRecords material=\{data\.material\} onChanged=\{load\} \/>/);
  });
});

describe('R23W-3: 기록 관리 상태 → 그리기 넘김 자리', () => {
  const seen = CENSUS.slice(CENSUS.indexOf('\nfunction SeenRecords('), CENSUS.indexOf('export function SeenRecordsView('));
  it('SeenRecordsView 에 상태 · 동작을 그대로 넘긴다(오류 · 결과 문구 · 바쁨 · 포화 · 크기 · 목록 · 고른 것 · 지울 항목 · 모두 고르기 · 고르기)', () => {
    expect(seen).toMatch(/return <SeenRecordsView cap=\{cap\} sat=\{sat\} busy=\{busy\} err=\{err\} msg=\{msg\} list=\{list\} sel=\{sel\} items=\{items\}\n\s+onLoad=\{\(\) => load\(\)\} onPickAll=\{\(\) => setSel\(new Set\(\(list\?\.stale \|\| \[\]\)\.map\(seenKeyOf\)\)\)\} onForget=\{forget\} onToggle=\{toggle\} \/>;/);
    expect((seen.match(/<SeenRecordsView /g) || []).length).toBe(1);
  });
  it('넘기는 값의 출처 — 크기 · 포화 안내 · 지울 항목 · 고르기 토글', () => {
    expect(seen).toMatch(/const cap = seenCapText\(material\);/);
    expect(seen).toMatch(/const sat = saturationText\(material\);/);
    expect(seen).toMatch(/const items = forgetItemsOf\(list\?\.stale, sel\);/);
    expect(seen).toMatch(/const toggle = \(k\) => setSel\(\(s0\) => \{ const s1 = new Set\(s0\); if \(s1\.has\(k\)\) s1\.delete\(k\); else s1\.add\(k\); return s1; \}\);/);
    // 상태는 각각 한 번만 선언 — 다른 이름으로 바꿔 넘기는 변이를 막는다
    for (const k of ['list', 'err', 'busy', 'sel', 'msg']) expect((seen.match(new RegExp(`const \\[${k}, set`, 'g')) || []).length).toBe(1);
  });
  it('지울 항목은 고른 것 가운데 목록에 있는 것만(forgetItemsOf — 넘김 자리 변이 B9 의 기대값)', () => {
    const stale = [{ kind: 'h', key: 'a' }, { kind: 't', key: 'B' }];
    expect(V.forgetItemsOf(stale, new Set([V.seenKeyOf(stale[1])]))).toEqual([stale[1]]);
    expect(V.forgetItemsOf(stale, new Set())).toEqual([]);
  });
});
