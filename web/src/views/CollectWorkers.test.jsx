/**
 * 설정 › 수집 작업자 — 화면(렌더) 회귀. 1단계 화면 점검(2026-12-16)에서 문구 시험만으로는 살아남은 변이들을 실제 HTML 로 고정한다:
 *  · 못 읽은 값의 칸은 ‘—’ 이고 정렬 값이 비어 있다(data-sort="" — 0 이나 ‘null’ 이 아니다 · 공용 표가 빈 값을 늘 뒤로 보낸다).
 *  · 표는 정렬한 **뒤에** 상한에서 자르고(먼저 자르지 않는다), 잘렸으면 말한다.
 *  · 다시 읽기에 실패한 동안에는 ‘끄기’ 말고는 잠근다.
 *  · 열을 합친 표(설정 본문 폭 691px 에서 마지막 열이 가려지지 않게) — 열 수를 다시 늘리지 말 것.
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../api.js', () => ({
  fetchJson: vi.fn(async () => { throw new Error('시험에서는 부르지 않는다'); }), putJson: vi.fn(), postJson: vi.fn(),
  getCurrentUser: () => ({ name: 'owner', settingsOwnerTier: true }),
}));
const { default: CollectWorkers, TARGET_LIMIT } = await import('./CollectWorkers.jsx');

const NOW = Date.now();
const view = (over = {}) => ({
  enabled: true, configured: { enabled: true, count: 0, pins: 0 }, reason: null, cores: 16, minCores: 4, autoCount: 2, countMax: 16, cannot: null, locked: false, registryUnread: false,
  intervalMs: 30_000, probationMs: 180_000, heapMb: 1024, at: NOW,
  workers: [
    { name: 'vc-1', state: 'ready', pid: 4101, cpuPct: 41.2, rss: 512 * 1048576, restarts: 0, inflight: 1, vcenters: 2, vms: 120, vmsPartial: false, kept: 0, lastOkAt: NOW - 9_000, maxMs: 4200 },
    { name: 'vc-2', state: 'backoff', pid: null, cpuPct: null, rss: null, restarts: 2, vcenters: 1, vms: null, vmsPartial: false, kept: 0, lastOkAt: null, maxMs: null, lastExit: { at: NOW - 20_000, signal: 'SIGKILL' } },
  ],
  targets: [
    { id: 'a', name: 'A 법인', place: 'Seoul · KR', phase: 'worker', worker: 'vc-1', vms: 100, hosts: 8, lastOkAt: NOW - 9_000, lastMs: 4200, status: 'connected', late: false, intervalMs: 30_000 },
    { id: 'b', name: 'B 법인', phase: 'worker', worker: 'vc-1', vms: 20, hosts: 2, lastOkAt: NOW - 400_000, status: 'connected', late: true, intervalMs: 30_000 },
    { id: 'c', name: 'C 법인', phase: 'worker', worker: 'vc-2', vms: null, hosts: null, lastOkAt: null, status: 'unreachable', stale: false, error: 'connect ECONNREFUSED', hint: '주소 · 방화벽을 확인하세요', late: null },
    { id: 's', name: '엣지 위임', phase: 'site', worker: null, vms: null, hosts: null, lastOkAt: null, status: 'pending' },
  ],
  plan: null,
  summary: { targets: 4, eligible: 3, site: 1, assigned: 3, handed: 3, probation: 0, kept: 0, fallback: 0, vms: 120, vmsPartial: true, hosts: 10, oldestOkAt: NOW - 400_000, neverOk: 1, late: 1, workerCpuPct: 41.2, workerRss: 512 * 1048576, workersReady: 1, workersHalted: 0, workersDown: 1, workersStarting: 0, workersStopped: 0 },
  portal: { cpu: { mainPct: 6 }, cpuWindowMs: 30_000, rss: 1e9, memTotal: 64e9, memAvailable: 40e9 },
  ...over,
});
const render = (v, props = {}) => renderToStaticMarkup(React.createElement(CollectWorkers, { initialData: { ok: true, vcenter: v }, ...props }));
const tableOf = (html, which) => { const m = html.match(new RegExp(`<table[^>]*data-cw-table="${which}"[\\s\\S]*?</table>`)); return m ? m[0] : ''; };
const rowsOf = (t) => (t.match(/<tbody>([\s\S]*)<\/tbody>/)?.[1].match(/<tr[\s\S]*?<\/tr>/g)) || [];
const cellsOf = (row) => row.match(/<td[\s\S]*?<\/td>/g) || [];
const textOf = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
// 선택 상자의 여는 태그(그려진 HTML 에서 찾는다) — 무늬를 글자로 잇는다: 소스 스윕(selectSort.test.js ‘날 select 금지’)이 .jsx 의 그 글자를 센다.
const SELECT_TAG = new RegExp(`<${'sel'}${'ect'}[^>]*>`, 'g');
const heads = (t) => (t.match(/<th[\s\S]*?<\/th>/g) || []).map(textOf).map((x) => x.replace(/[↕▲▼⇅]/g, '').trim());

describe('표의 열 — 좁은 본문(1280px 화면에서 691px)에 들어가게 합친 열', () => {
  const html = render(view());
  it('작업자 표는 여섯 열 · vCenter 표는 다섯 열(열을 다시 늘리지 않는다)', () => {
    expect(heads(tableOf(html, 'workers'))).toEqual(['작업자', '상태', 'CPU · 메모리', '담당', '마지막 수집', '다시 띄움']);
    expect(heads(tableOf(html, 'targets'))).toEqual(['vCenter', '상태', '담당', 'VM · 호스트', '마지막 수집']);
  });
  it('못 읽은 값의 칸은 ‘—’ 이고 단위가 없으며 정렬 값이 비어 있다(0 · null 글자가 아니다)', () => {
    const w2 = cellsOf(rowsOf(tableOf(html, 'workers'))[1]);
    expect(w2[2]).toMatch(/^<td data-sort=""/); expect(textOf(w2[2])).toBe('— —');           // CPU · 메모리
    expect(w2[3]).toMatch(/^<td data-sort=""/); expect(textOf(w2[3])).toBe('vCenter 1 VM —');   // 담당(VM 수를 모름)
    expect(w2[4]).toMatch(/^<td data-sort=""/); expect(textOf(w2[4])).toBe('—');               // 마지막 수집 — ‘가장 긴 소요’ 줄도 없다
    const w1 = cellsOf(rowsOf(tableOf(html, 'workers'))[0]);
    expect(w1[2]).toMatch(/^<td data-sort="41.2"/); expect(textOf(w1[2])).toBe('41.2% 512 MB');
    expect(textOf(w1[4])).toContain('가장 긴 소요 4.2초');
    const c = cellsOf(rowsOf(tableOf(html, 'targets')).find((r) => r.includes('C 법인')));
    expect(c[3]).toMatch(/^<td data-sort=""/); expect(textOf(c[3])).toBe('—');
    expect(c[4]).toMatch(/^<td data-sort=""/); expect(textOf(c[4])).toBe('—');
    expect(html).not.toMatch(/data-sort="(null|undefined|NaN)"/);
    expect(html).not.toMatch(/—\s*(MB|GB|%|초|ms|개|곳)/);
  });
  it('한 번도 연결하지 못한 vCenter 는 ‘연결 실패’ 와 받은 까닭 · 늦은 줄은 ‘오래됨’(서버의 판정) · 연결된 줄은 ‘수집 정상’', () => {
    const rows = rowsOf(tableOf(html, 'targets'));
    const st = (name) => textOf(cellsOf(rows.find((r) => r.includes(name)))[1]);
    expect(st('C 법인')).toBe('연결 실패 connect ECONNREFUSED — 주소 · 방화벽을 확인하세요');
    expect(st('B 법인')).toBe('오래됨 수집 주기(30초)보다 오래 새 값을 받지 못했습니다');
    expect(st('A 법인')).toBe('수집 정상');
    // 긴 사유는 줄 수를 자르고, 누르면(키보드로도) 다 보인다 — title 만으로는 터치 화면 · 키보드에서 전체를 볼 수 없었다
    const note = cellsOf(rows.find((r) => r.includes('C 법인')))[1].match(/<div[^>]*data-cw-note-row="clamp"[^>]*>/)?.[0] || '';
    expect(note).toMatch(/role="button"/); expect(note).toMatch(/tabindex="0"/); expect(note).toMatch(/aria-expanded="false"/);
    expect(note).toMatch(/title="눌러서 전체 보기"/); expect(note).toMatch(/-webkit-line-clamp:3/);
    // 장소 글은 좁은 폭에서 줄을 바꾼다 · 담당 칸의 단계 글은 가운데서 끊기지 않는다
    expect(html).not.toMatch(/data-cw-note-row="open"/);
  });
  it('요약 카드의 값은 묶음 단위로 그린다(낱말 가운데서 줄이 끊기지 않게)', () => {
    const card = html.match(/data-cw-card="targets"[\s\S]*?<\/div><\/div>/)?.[0] || '';
    expect((card.match(/white-space:nowrap/g) || []).length).toBeGreaterThanOrEqual(2);
    expect(textOf(card)).toContain('vCenter 3 · VM 120 이상');
  });
});

describe('표 상한 — 정렬한 뒤 자르고, 잘렸으면 말한다', () => {
  const many = Array.from({ length: TARGET_LIMIT + 37 }, (_, i) => ({ id: `v${i}`, name: `vc-${String(i).padStart(4, '0')}`, phase: 'portal', worker: null, vms: i, hosts: 1, lastOkAt: null, status: 'connected' }));
  it('상한을 넘으면 안내 줄 · 줄 수는 상한', () => {
    const html = render(view({ enabled: false, configured: { enabled: false, count: 0, pins: 0 }, workers: [], targets: many }));
    expect(rowsOf(tableOf(html, 'targets')).length).toBe(TARGET_LIMIT);
    expect(html).toMatch(new RegExp(`data-cw-cut="1"[^>]*>vCenter ${TARGET_LIMIT + 37}곳 가운데 ${TARGET_LIMIT}곳만 보입니다`));
  });
  it('상한 안이면 안내가 없다', () => {
    const html = render(view());
    expect(html).not.toContain('data-cw-cut'); expect(rowsOf(tableOf(html, 'targets')).length).toBe(4);
  });
});

describe('다시 읽기에 실패한 동안 — ‘끄기’ 말고는 잠근다', () => {
  const btn = (html, label) => html.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0] || '';
  /** 단추가 **있어야** 하는 단언용 — 없으면 '' 가 돼 `not.toContain('disabled')` 가 그냥 통과한다(재확인 화면의 변이: 단추를 안 그려도 시험이 통과했다). */
  const btnOf = (html, label) => { const b = btn(html, label); expect(b, `‘${label}’ 단추가 있어야 한다`).not.toBe(''); return b; };
  it('조회가 된 상태 — 다시 배정 · 끄기 · 선택 상자가 열려 있다', () => {
    const html = render(view());
    expect(btnOf(html, '다시 배정')).not.toContain('disabled'); expect(btnOf(html, '끄기')).not.toContain('disabled');
    expect(html).not.toContain('data-cw-stale');
    expect((html.match(SELECT_TAG) || []).filter((x) => x.includes('disabled')).length).toBe(0);
  });
  it('조회 실패(마지막 값을 보는 중) — 끄기만 열려 있고 나머지는 잠긴다 · 그 사실을 말한다', () => {
    const html = render(view(), { initialError: 'HTTP 503' });
    expect(btnOf(html, '끄기')).not.toContain('disabled');
    expect(btn(html, '다시 배정')).toContain('disabled');
    const selects = html.match(SELECT_TAG) || [];
    expect(selects.length).toBeGreaterThanOrEqual(4); for (const s of selects) expect(s).toContain('disabled');
    expect(textOf(html.match(/<div data-cw-stale="1"[\s\S]*?<\/div>/)[0])).toMatch(/^다시 읽지 못했습니다\(HTTP 503\) — 아래는 .*마지막으로 읽은 값입니다\. 그 뒤의 변화는 보이지 않습니다\. 다시 읽힐 때까지 ‘끄기’ 말고는 바꿀 수 없습니다\.$/);
    // 통신 계층의 원문은 풀어 쓴다 · 권한이 없다는 답(403)이면 주기 조회를 멈췄다고 말한다
    const gone = render(view(), { initialError: Object.assign(new Error('/admin/collect-workers -> 502'), { status: 502 }) });
    expect(textOf(gone.match(/<div data-cw-stale="1"[\s\S]*?<\/div>/)[0])).toContain('다시 읽지 못했습니다(서버 응답 502)');
    expect(gone).not.toContain('-&gt; 502'); expect(gone).not.toContain('다시 읽기를 멈췄습니다');
    const denied = render(view(), { initialError: Object.assign(new Error('forbidden'), { status: 403 }) });
    expect(textOf(denied.match(/<div data-cw-stale="1"[\s\S]*?<\/div>/)[0])).toMatch(/^다시 읽지 못했습니다\(권한이 없습니다\) — .*권한이 없다는 답이라 다시 읽기를 멈췄습니다\(‘새로 고침’ 으로 다시 읽습니다\)\.$/);
  });
  it('고정 옮기는 중 · 오류 출력 단추 — 선택 상자는 설정에 적힌 고정을 보이고, 죽은 작업자의 안내에는 오류 출력을 펼치는 단추가 있다(처음에는 접혀 있다)', () => {
    const v = view();
    const moved = { ...v.targets.find((t) => t.phase === 'worker'), pin: 'vc-2', pinned: false, worker: 'vc-1' };
    const html = render({ ...v, targets: [moved], workers: [{ ...v.workers[0], state: 'halted', haltReason: '10분 안에 5번 끝났습니다(마지막: SIGABRT)', tail: ['FATAL ERROR: heap out of memory'] }, ...v.workers.slice(1)] });
    expect(html).toMatch(/<div[^>]*data-cw-pinmove="1"[^>]*>다음 주기에 옮깁니다: vc-1 → vc-2<\/div>/);
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*>마지막 경고 · 오류 출력 보기<\/button>/);
    expect(btnOf(html, 'vc-1 다시 시도')).not.toContain('disabled');
    // 판이 달라 멈춘 작업자(포탈 재시작 대기)에는 '다시 시도' 단추가 없다 — 눌러도 다시 멈춘다
    const ver = render({ ...v, workers: [{ ...v.workers[0], state: 'halted', haltKind: 'version', haltReason: '포탈 코드가 디스크에서 바뀌었습니다(v3.96.0 → v3.97.0 — 업그레이드가 적용됐고 재시작을 기다리는 중) — 포탈이 재시작하면 작업자가 다시 뜹니다' }, ...v.workers.slice(1)] });
    expect(ver).toContain('포탈이 재시작하면 작업자가 다시 뜹니다'); expect(btn(ver, 'vc-1 다시 시도')).toBe('');
    // 켜는 중 · 끄는 중에는 끄기 말고 잠근다
    const going = render({ ...v, applying: 'off' });
    expect(btnOf(going, '끄기')).not.toContain('disabled'); expect(btnOf(going, '다시 배정')).toContain('disabled');
    expect(html).not.toContain('data-cw-tail'); expect(html).not.toContain('FATAL ERROR');
    // 꼬리가 없으면 단추도 없다
    expect(render(view())).not.toContain('오류 출력 보기');
    // 끈 상태를 저장하지 못했으면 그 줄에 ‘끈 상태 저장’ 단추가 있다(꺼진 화면에는 ‘끄기’ 단추가 없다)
    const off = render(view({ enabled: false, configured: { enabled: false, count: 0, pins: 0 }, workers: [], unsaved: true }));
    expect(btnOf(off, '끈 상태 저장')).not.toContain('disabled');
    expect(off).toContain('‘끈 상태 저장’ 을 누르세요'); expect(off).not.toMatch(/<button[^>]*>끄기<\/button>/);
    expect(render(view({ enabled: false, configured: { enabled: false, count: 0, pins: 0 }, workers: [] }))).not.toContain('끈 상태 저장');
  });
  it('꺼진 화면에서 조회 실패 — 켜기도 잠긴다', () => {
    const off = view({ enabled: false, configured: { enabled: false, count: 0, pins: 0 }, workers: [] });
    expect(btnOf(render(off), '수집 분리 켜기')).not.toContain('disabled');
    expect(btn(render(off, { initialError: 'x' }), '수집 분리 켜기')).toContain('disabled');
  });
});

describe('꺼짐 · 잠긴 판', () => {
  it('환경 변수로 꺼 둔 포탈에서는 ‘켜면 넘어갑니다’ 라 말하지 않는다 · 배지와 사유', () => {
    const html = render(view({ enabled: false, configured: { enabled: false, count: 0, pins: 0 }, workers: [], locked: true, cannot: { code: 'locked', reason: '환경 변수 COLLECT_WORKERS_DISABLE=1 로 수집 작업자를 꺼 두었습니다.' } }));
    expect(html).toContain('환경 변수로 꺼 둠');
    expect(html).toContain('COLLECT_WORKERS_DISABLE=1');
    expect(html).toContain('지금은 아래 vCenter 를 이 포탈이 직접 수집합니다');
    expect(html).not.toContain('켜면 아래 vCenter 가 작업자에게 넘어갑니다');
  });
  it('화면 어디에도 조사 병기 · 백틱 · null 글자가 없다', () => {
    for (const v of [view(), view({ enabled: false, configured: { enabled: false, count: 0, pins: 0 }, workers: [] }), view({ workers: [{ name: 'vc-1', state: 'halted', haltReason: '10분 안에 5번 끝났습니다', vcenters: 2 }, { name: 'vc-2', state: 'starting', restarts: 0 }] })]) {
      const t = textOf(render(v));
      expect(t).not.toMatch(/이\(가\)|을\(를\)|`|\bnull\b|undefined|NaN/);
    }
  });
});
