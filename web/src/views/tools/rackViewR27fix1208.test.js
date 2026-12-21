// 랙 실장도 27회차 R27L-1(화면 쪽): 판 목록 창은 판을 바꿔 눌러도 앞 판 상세 요청을 끊지 않았다 — 서버는 이제 판 상세 계산을 한 번에 하나씩 줄 세우고
//   받을 사람이 떠난 계산은 시작하지 않으므로, 웹이 끊지 않으면 잇달아 누른 판이 모두 계산된 뒤에야 마지막 판이 돈다.
//   판정은 rackView.js versionDetailLoad 하나(요청표 roomRequests 를 쓴다 — 18회차 T18-2: 소스 글자만 보는 시험은 끊기가 사라져도 통과했다 → 행동으로 본다).
// 27회차 R27W-2(재현 — 그 전부터): 판 상세 읽기가 실패하면 오류 글은 '잠시 뒤 다시 시도하세요' 인데 같은 판을 다시 눌러도 요청이 나가지 않았다(같은 값 고르기 —
//   React 가 갱신을 건너뛴다) · 다시 시도 단추도 없었다. 판정은 rackView.js versionPickAction 하나 · 오류 줄에 '다시 시도'.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './rackView.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOL = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const gate = () => { let open; let fail; const p = new Promise((res, rej) => { open = res; fail = rej; }); return { p, open, fail }; };
const tick = () => new Promise((r) => { setTimeout(r, 0); });

function harness() {
  const rq = V.roomRequests();
  const calls = []; const data = []; const errs = [];
  const load = (vid) => V.versionDetailLoad(rq, vid, {
    load: (signal) => { const g = gate(); calls.push({ vid, signal, g }); return g.p; },
    onData: (d) => data.push(d), onErr: (e) => errs.push(e),
  });
  return { rq, calls, data, errs, load };
}

describe('R27L-1: 판 상세 요청 — 새 판을 누르면 앞 요청을 끊고 늦은 응답을 버린다', () => {
  it('잇달아 누른 판: 앞 요청의 신호가 끊기고, 늦게 온 앞 응답은 그리지 않으며, 마지막 판만 그린다', async () => {
    const h = harness();
    const a = h.load(1); await tick();
    const b = h.load(2); await tick();
    const c = h.load(3); await tick();
    expect(h.calls.map((x) => x.vid)).toEqual([1, 2, 3]);
    expect(h.calls[0].signal.aborted).toBe(true);
    expect(h.calls[1].signal.aborted).toBe(true);
    expect(h.calls[2].signal.aborted).toBe(false);
    h.calls[0].g.open({ v: 1 }); h.calls[1].g.fail(new Error('AbortError'));
    h.calls[2].g.open({ v: 3 });
    await Promise.all([a, b, c]);
    expect(h.data).toEqual([{ v: 3 }]);
    expect(h.errs).toEqual([], '끊긴 요청의 실패는 알리지 않는다');
  });
  it('고른 판을 풀면(null) 진행 중 요청을 끊고, 그 늦은 응답 · 실패를 그리지 않는다', async () => {
    const h = harness();
    const a = h.load(5); await tick();
    await h.load(null);
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0].signal.aborted).toBe(true);
    h.calls[0].g.open({ v: 5 }); await a;
    expect(h.data).toEqual([]);
    const h2 = harness();
    const b = h2.load(6); await tick(); await h2.load(null);
    h2.calls[0].g.fail(new Error('시한')); await b;
    expect(h2.errs).toEqual([]);
  });
  it('끊기지 않은 요청의 실패는 알린다 · 창을 닫으면(cancel) 마지막 요청도 끊긴다', async () => {
    const h = harness();
    const a = h.load(7); await tick();
    const err = new Error('판을 읽지 못했습니다');
    h.calls[0].g.fail(err); await a;
    expect(h.errs).toEqual([err]);
    const b = h.load(8); await tick();
    h.rq.cancel();
    expect(h.calls[1].signal.aborted).toBe(true);
    h.calls[1].g.open({ v: 8 }); await b;
    expect(h.data).toEqual([]);
  });
  it('끊지 못하는 브라우저(AbortController 없음)에서도 늦게 온 앞 판 응답은 그리지 않는다', async () => {
    const rq = V.roomRequests(() => null); const data = []; const gs = [];
    const io = { load: () => { const g = gate(); gs.push(g); return g.p; }, onData: (d) => data.push(d), onErr: () => {} };
    const a = V.versionDetailLoad(rq, 1, io); await tick();
    const b = V.versionDetailLoad(rq, 2, io); await tick();
    gs[1].open({ v: 2 }); await b;
    gs[0].open({ v: 1 }); await a;
    expect(data).toEqual([{ v: 2 }]);
  });
  it('load 가 곧바로 던져도 거절이 새지 않고 실패로 알린다', async () => {
    const rq = V.roomRequests(); const errs = [];
    await V.versionDetailLoad(rq, 9, { load: () => { throw new Error('즉시'); }, onData: () => {}, onErr: (e) => errs.push(e.message) });
    expect(errs).toEqual(['즉시']);
  });
  it('화면 배선: 판 목록 창은 요청표 하나(창마다) · 고른 판이 바뀔 때마다 versionDetailRefresh(→ versionDetailLoad — 28회차) · 그 신호로 fetchJson · 언마운트 cancel', () => {
    const body = TOOL.slice(TOOL.indexOf('function VersionsModal('), TOOL.indexOf('const restore = async () => {', TOOL.indexOf('function VersionsModal(')));
    expect(body).toContain('if (!detailReq.current) detailReq.current = roomRequests();');
    expect(body).toContain('useEffect(() => () => { detailReq.current?.cancel(); }, []);');
    expect(body).toMatch(/versionDetailRefresh\(detailReq\.current, selVid, \{\s*load: \(signal\) => fetchJson\(`\/tools\/rack\/versions\/\$\{selVid\}`, \{ corp: corpId \}, signal\),/);
    expect(body).toContain('}, [selVid, corpId, detailTick]);');
    expect(body).not.toMatch(/seqRef/);   // 옛 순번(끊지 않음)은 없다
    expect(TOOL).not.toMatch(/new AbortController\(\)/);   // 끊기는 요청표 하나에서만(17회차 시험과 같은 규칙)
  });
});

describe('R27W-2: 판 상세 읽기 실패 뒤 같은 판을 다시 누르면 다시 읽는다 · 오류 줄에 다시 시도', () => {
  it('versionPickAction — 다른 판은 고르기 · 실패한 같은 판은 다시 읽기 · 읽는 중 · 읽은 같은 판은 그대로', () => {
    expect(V.versionPickAction(2, 1, false)).toBe('select');
    expect(V.versionPickAction(2, 1, true)).toBe('select');
    expect(V.versionPickAction(2, null, false)).toBe('select');
    expect(V.versionPickAction(1, 1, true)).toBe('retry');
    expect(V.versionPickAction(1, 1, false)).toBe('none');
  });
  it('화면 배선: 판 단추는 pickVersion · 다시 읽기는 detailTick(상세 effect 의 의존) · 오류 줄의 다시 시도 단추', () => {
    const body = TOOL.slice(TOOL.indexOf('function VersionsModal('), TOOL.indexOf('function ', TOOL.indexOf('function VersionsModal(') + 10));
    expect(body).toContain('onClick={() => pickVersion(v.id)}');
    expect(body).not.toContain('onClick={() => setSelVid(v.id)}');
    expect(body).toMatch(/const pickVersion = \(vid\) => \{\s*const a = versionPickAction\(vid, selVid, !!detailErr, busy\);[^\n]*\s*if \(a === 'select'\) setSelVid\(vid\); else if \(a === 'retry'\) retryDetail\(\);\s*\};/);
    expect(body).toContain('const retryDetail = () => setDetailTick((x) => x + 1);');
    expect(body).toContain('}, [selVid, corpId, detailTick]);');
    const errLine = body.slice(body.indexOf('{detailErr ? ('), body.indexOf(') : null}', body.indexOf('{detailErr ? (')));
    expect(errLine).toContain('<button type="button" style={btn} onClick={retryDetail}>다시 시도</button>');
    expect(errLine).toContain('role="alert"');
  });
});
