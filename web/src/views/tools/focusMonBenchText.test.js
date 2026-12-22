import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { unreadableDetail } from '../../api.js';
import * as T from './focusMonBenchText.js';
import { spanBands } from './focusMonHistoryText.js';

const L = { runGapMin: 30, checkGapSec: 60, nodeConcurrency: 1, deadlineMin: 15, batchMax: 10, busyPct: 30, runLimitSec: 800, keepFreePct: 20, keepFreeGb: 20, keepRuns: 20, keepDays: 365, peerMin: 3, peerLowPct: 70, writeWord: '쓰기 측정', est: { quick: 10, read: 50, write: 90 } };
const NOW = 1_800_000_000_000;
const disk = (dev, o = {}) => ({ dev, model: 'M', size: 1e12, skip: null, os: false, ...o });
const ready = (o = {}) => ({ at: NOW, state: 'ready', reason: '', info: { tool: 'fio', toolVer: '3.7', busy: 7, left: 0, measurable: 2, wsizeGb: 4, disks: [disk('sda'), disk('sdb', { os: true }), disk('sdc', { skip: 'san' })], wdirs: [{ dir: '/data', state: 'ok', disk: 'sda', avail: 1.4e12 }], ...o } });
const row = (o = {}) => ({ id: 'fm-1', name: 'db-1', agent: '', ready: ready(), lastTry: null, lastError: null, job: null, final: null, slow: [], nextAt: null, ...o });

describe('값 글', () => {
  it('못 잰 값은 — 이고 단위가 없다(0 이 아니다)', () => { for (const v of [null, undefined, '', NaN]) { expect(T.mbps(v)).toBe('—'); expect(T.iops(v)).toBe('—'); expect(T.sizeText(v)).toBe('—'); } expect(T.latText(null, null)).toBe('—'); });
  it('단위', () => { expect(T.mbps(2.983e9)).toBe('2,983 MB/s'); expect(T.iops(417380)).toBe('417,380 IOPS'); expect(T.latText(84000, 2.1e6)).toBe('0.08 · 2.1 ms'); expect(T.sizeText(1.6e12)).toBe('1.6 TB'); expect(T.spanText(268000)).toBe('4분 28초'); });
});
describe('단계', () => {
  const prog = { plan: [{ dev: 'sda', items: ['rseq', 'rr1', 'rr32', 'wseq', 'wr1'] }, { dev: 'sdb', items: ['rseq', 'rr1', 'rr32'] }], done: ['sda rseq', 'sda rr1', 'sda rr32', 'sda wseq', 'sda wr1', 'sdb rseq'], cur: { dev: 'sdb', item: 'rr1' }, vals: [{ dev: 'sda', seq: 1.2e9, q1: 300, q32: null, wseq: 9e8, wr1: 2000 }, { dev: 'sdb', seq: 5e8 }] };
  it('끝남 · 재는 중 · 기다림으로 묶고 비율은 항목 수', () => {
    const s = T.stepRows(prog); expect(s.rows.map((r) => `${r.dev}|${r.items}|${r.state}`)).toEqual(['sda|순차 읽기 · 랜덤 읽기 · 순차 쓰기 · 랜덤 쓰기|done', 'sdb|순차 읽기|done', 'sdb|랜덤 읽기|cur']);
    expect([s.now, s.total, s.pct]).toEqual([3, 3, 75]); expect(s.rows[0].value).toBe('1,200 MB/s · 300 IOPS · 900 MB/s · 2,000 IOPS'); expect(s.rows[2].value).toBe('—');
  });
  it('읽기 측정에서는 총수가 처음부터 끝까지 같다', () => {
    const plan = ['sda', 'sdb', 'sdc', 'sdd'].map((dev) => ({ dev, items: ['rseq', 'rr1', 'rr32'] })); const all = plan.flatMap((q) => q.items.map((item) => ({ dev: q.dev, item }))); const seen = []; const nows = [];
    all.forEach((cur, i) => { const done = all.slice(0, i).map((x) => `${x.dev} ${x.item}`); for (const c of [cur, null]) { const s = T.stepRows({ plan, done, cur: c, vals: [] }); seen.push(s.total); nows.push(s.now); } });
    expect(new Set(seen)).toEqual(new Set([5])); expect(nows).toEqual([...nows].sort((a, b) => a - b));
  });
  it('진행값이 없으면 빈 표', () => { expect(T.stepRows(null)).toMatchObject({ rows: [], total: 0, pct: 0 }); });
});
describe('상태', () => {
  const st = (o) => T.rowStatus(row(o), L, NOW);
  const fin = { at: NOW - 9e6, ended: NOW - 8e6, profile: 'write', outcome: 'done', failed: 0, tool: 'fio', best: { seq: 1, wseq: 2, disks: 4 } };
  it('측정함 · 느림 · 일부 못 잼', () => { expect(st({ final: fin })).toMatchObject({ tone: 'ok', label: '측정함', sub: '읽기 · 쓰기 · 4개 모두 잼' }); expect(st({ final: fin, slow: [{}] }).label).toBe('같은 모델보다 느림 1'); expect(st({ final: { ...fin, outcome: 'errors', failed: 2 } }).label).toBe('일부 항목 못 잼'); });
  it('준비 안 됨 · 키 거부는 누를 수 없다', () => { expect(st({ ready: { at: NOW, state: 'nosudo', reason: 'x', info: {} } })).toMatchObject({ can: false, label: '준비 안 됨 · sudo 규칙 없음' }); expect(st({ lastError: { at: NOW, kind: 'auth' } }).can).toBe(false); });
  it('바쁨은 기준과 함께 · 예전 시도가 새 결과를 가리지 않는다', () => { const lt = { at: NOW, outcome: 'busy', loaded: false, busy: 64 }; expect(st({ lastTry: lt }).sub).toMatch(/바쁨 64% \(기준 30%\)/); expect(st({ final: fin, lastTry: { ...lt, at: NOW - 9e7 } }).label).toBe('측정함'); expect(st({ lastTry: { ...lt, outcome: 'timeout', loaded: true } }).label).toBe('시한 초과'); });
  it('중단한 뒤 — 확인한 만큼만 말한다', () => {
    const t = (o) => st({ lastTry: { at: NOW, outcome: 'stopped', loaded: true, ...o } }).sub;
    expect(t({ after: { running: false, left: 0 } })).toMatch(/프로그램 끝남 · 임시 파일 없음/); expect(t({ after: { running: true, left: 0 } })).toMatch(/아직 도는 중/); expect(t({ after: { running: false, left: 4e9 } })).toMatch(/4 GB 남음/); expect(t({})).toMatch(/확인하지 못함/);
  });
  it('지우지 못한 파일은 크기를 몰라도 지우기 단추를 연다', () => { expect(st({ ready: ready({ dirty: true }), lastClean: { at: NOW, ok: false, outcome: 'left' } })).toMatchObject({ left: true }); expect(st({ ready: ready({ dirty: true }), lastClean: { at: NOW, ok: false, outcome: 'left' } }).sub).toMatch(/지우기 실패.*크기 모름/); });
  it('요약 칸 — 접속이 안 되는 서버를 준비됨으로 세지 않는다', () => { const k = T.kpis([row(), row({ lastError: { at: NOW, kind: 'auth' } }), row({ ready: null, lastError: { at: NOW, kind: 'unreachable' } })]); expect(k.bad).toBe(2); expect(k.unknown).toBe(0); expect(k.badText).toMatch(/키 로그인 거부 1/); });
  it('끝난 작업이 화면에 남지 않는다', () => { const d = { now: 10, rows: [{ id: 'a', job: {} }, { id: 'b' }] }; expect(T.jobsStale(d, { now: 11, jobs: [] })).toBe(true); expect(T.jobsStale(d, { now: 9, jobs: [] })).toBe(false); expect(T.jobsStale(d, { now: 11, jobs: [{ id: 'a' }] })).toBe(false); expect(T.jobsStale(d, { now: 11, jobs: [{ id: 'a' }] }, ['b'])).toBe(true); });
  it('남은 임시 파일', () => { expect(st({ ready: ready({ left: 4e9 }) })).toMatchObject({ left: true, label: '임시 파일이 남음' }); });
});
describe('실행 확인', () => {
  const c = (rows, mode) => T.runChecks(rows, mode, L, NOW); const txt = (x) => x.items.map((i) => `${i.label}: ${i.text}`).join('\n');
  it('한 대 · 쓰기', () => { const x = c([row()], 'write'); expect(x.todo).toEqual(['fm-1']); expect(x.est).toBe(15 + 100 + 90); expect(txt(x)).toMatch(/잴 디스크 2개 — sda · sdb \(SAN LUN sdc 는 뺐습니다\)/); expect(txt(x)).toMatch(/‘\/data’ 여유 1\.4 TB — 파일 4 GB/); expect(txt(x)).toMatch(/sdb\(OS 디스크\)는 서버 설정에 쓰기 허용 자리가 없어/); });
  it('바쁨 · 간격 · 준비 안 됨 · 작업 중은 시작 목록에서 뺀다', () => { for (const o of [{ ready: ready({ busy: 30 }) }, { nextAt: NOW + 60_000 }, { ready: { at: NOW, state: 'version' } }, { job: { mode: 'read' } }, { ready: null }, { lastError: { kind: 'hostkey' } }]) expect(c([row(o)], 'read').todo).toEqual([]); });
  it('못 읽은 바쁨은 한가함이 아니다', () => { const x = c([row({ ready: ready({ busy: null }) })], 'read'); expect(txt(x)).toMatch(/모름: 바쁨을 읽지 못했습니다/); expect(txt(x)).not.toMatch(/한가합니다/); });
  it('다시 확인하지 못했거나 오래된 바쁨은 ‘지금’ 이 아니다', () => { const e = c([row({ ready: { ...ready(), at: NOW - 10 }, lastError: { at: NOW, kind: 'timeout' } })], 'read'); expect(e.todo).toEqual([]); expect(txt(e)).not.toMatch(/한가합니다/); const o = c([row({ ready: { ...ready(), at: NOW - 600_000 } })], 'read'); expect(txt(o)).toMatch(/모름: 바쁨을/); expect(c([row({ ready: ready({ running: true }) })], 'read').todo).toEqual([]); });
  it('시간은 노드마다 차례 · 노드끼리는 함께', () => { const a = row(); const b = row({ id: 'fm-2', name: 'b' }); expect(c([a, b], 'quick').est).toBe(70); expect(c([a, { ...b, agent: 'E1' }], 'quick').est).toBe(35); });
  it('시한을 넘길 서버는 미리 말한다', () => { const many = row({ ready: ready({ disks: Array.from({ length: 24 }, (_, i) => disk(`sd${String.fromCharCode(97 + i)}`)), wdirs: [] }) }); expect(txt(c([many], 'read'))).toMatch(/시한 넘음: .*24개/); expect(txt(c([many], 'quick'))).not.toMatch(/시한 넘음/); });
});
describe('결과 설명 · 띠', () => {
  const run = (o) => ({ id: 'r', at: NOW, final: true, outcome: 'done', tool: 'fio', disks: [], ...o });
  it('느린 디스크 — 지난 회차와 견준 말은 실제 값대로', () => {
    const d = (seq) => ({ dev: 'nvme0n1', model: 'M', seq, peer: { low: true, pct: 61, median: 2.95e9 } }); const f = (now, old) => T.resultNotes(run({ disks: [d(now)] }), old == null ? null : run({ disks: [d(old)] }), L).join(' ');
    expect(f(1.8e9, 2.9e9)).toMatch(/내려갔으므로/); expect(f(1.8e9, 1.8e9)).toMatch(/비슷합니다/); expect(f(1.8e9, null)).not.toMatch(/지난 회차/); expect(f(1.8e9, 1.2e9)).toMatch(/올랐습니다/);
    expect(T.resultNotes(run({ disks: [d(1e9)] }), { ...run({ disks: [d(2e9)] }), sameHost: false }, L).join(' ')).not.toMatch(/지난 회차/, '예전 주소의 회차와 견주지 않는다');
  });
  it('백틱이 없다', () => { expect(JSON.stringify([T.caseRows(L), T.OUTCOME_TEXT, T.READY_BAD])).not.toMatch(/`/); });
  it('측정 구간 띠 — 자르고 · 도는 중이면 끝까지 · 밖이면 없음', () => { expect(spanBands([{ from: 50, to: 150 }, { from: 180, to: null }, { from: 1, to: 20 }], 100, 200)).toEqual([{ x0: 0, x1: 0.5 }, { x0: 0.8, x1: 1 }]); expect(spanBands(null, 100, 200)).toEqual([]); });
  it('기록 DB 를 못 읽은 503 은 영문 코드가 아니라 한국어 안내로 보인다(api.js unreadableDetail 규칙)', () => {
    const src = readFileSync(new URL('../../../../server/src/routes/api/focusMonBench.js', import.meta.url), 'utf8');
    const got = [...src.matchAll(/status\(503\)\.json\(\{ ok: false, code: '[^']+', reason: '([^']+)', detail: '([^']+)'/g)];
    expect(got.length).toBe(2); for (const m of got) expect(unreadableDetail({ reason: m[1], detail: m[2] })).toBe(m[2]);
  });
});
