// v3.133.0 — 시안 ⑪ 과 다른 것 1~6번을 시안대로(사용자 ‘A의 주요 차이(1~6번)를 시안대로 고쳐’):
//   ① 추이 기간 7일 · 30일 · 기록 시작부터 ② 추이 기간은 추이에만(카드 그림 · 정리된 것은 30일 고정 — 기간 분리는 snapPeriod3133.test.jsx)
//   ③ ‘정리된 것’ 탭의 만든 계정 ④ 법인 카드의 ‘30일 정리 n건’ ⑤ 만든 계정으로 찾기(snapPeriod3133) ⑥ VMware 권고 칸 문구(출처 표기 없음)
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const { snapshotToolView } = await import('../../../../../server/src/snaphist/view.js');
vi.mock('../../../api.js', async (orig) => ({ ...(await orig()), fetchJson: () => new Promise(() => {}), canCsv: () => true, toolAllowed: () => true }));
const T = await import('./snapText.js');
const { default: SnapshotTool, goneWhoText } = await import('./SnapshotTool.jsx');

const DAY = 86_400_000;
const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000;
const localKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const HY = { snapAgeDays: 7, snapCount: 3, snapSizeGB: 100, exceptions: [], notify: { enabled: false, hour: 9 } };
const vm = (vc, name, o = {}) => ({ id: `${vc}:${name}`, vcenterId: vc, name, powerState: 'POWERED_ON', cluster: 'C1', host: 'h1', ...o });
const DATA = snapshotToolView({ vcenters: [{ id: 'va', name: 'VC-A' }, { id: 'vb', name: 'VC-B' }], datastores: [], vms: [
  vm('va', 'alpha', { snapshotCount: 1, snapshotSizeGB: 20, snapshotOldestTs: NOW - 20 * DAY }),
  vm('va', 'kept', { snapshotCount: 0, snapshotSizeGB: 0 }),
  vm('vb', 'beta', { snapshotCount: 1, snapshotSizeGB: 5, snapshotOldestTs: NOW - 3 * DAY }),
] }, { hygiene: HY, now: NOW });
const gone = (vc, vmId, name, reason = 'snap') => ({ vcenterId: vc, vmId, vmName: vmId.split(':')[1], name, createTs: NOW - 9 * DAY, firstSeen: NOW - 9 * DAY, lastSeen: NOW - 2 * DAY, goneAt: NOW - DAY, reason });
const HIST = { ok: true, status: { available: true, started: localKey(NOW - 20 * DAY), recordHour: 3, retentionDays: 400 }, days: [], series: [], byCorp: {}, gaps: [],
  ago7: null, gone: [gone('va', 'va:kept', 'before-patch'), gone('va', 'va:alpha', 'old-1'), gone('va', 'va:deleted', 'x', 'vm')], goneMore: false };
const CREATORS = { ok: true, byVm: { 'va\nva:kept': { user: 'kim.ops', ts: NOW - 9 * DAY }, 'va\nva:alpha': { user: 'park.dba', ts: NOW - 20 * DAY } }, vcenters: {} };
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('snapText — 기간 · 정리 건수 · 권고', () => {
  it('① 추이 기간 선택지는 시안대로 7일 · 30일 · 기록 시작부터(90일 없음)', () => {
    expect(T.TREND_PERIODS.map((p) => p[1])).toEqual(['7일', '30일', '기록 시작부터']);
  });
  it('기록 시작부터 = 시작일 ~ 오늘(오늘 포함) · 보관 기간 · 400일 상한 · 시작일을 모르면 null', () => {
    expect(T.trendDays(7, null)).toBe(7);
    expect(T.trendDays('all', { started: localKey(NOW - 9 * DAY) }, NOW)).toBe(10);
    expect(T.trendDays('all', { started: localKey(NOW) }, NOW)).toBe(1);
    expect(T.trendDays('all', { started: localKey(NOW - 900 * DAY), retentionDays: 400 }, NOW)).toBe(400);
    expect(T.trendDays('all', { started: localKey(NOW - 900 * DAY), retentionDays: 180 }, NOW)).toBe(180);
    expect(T.trendDays('all', { started: localKey(NOW + 3 * DAY) }, NOW)).toBe(1);
    expect(T.trendDays('all', { started: null }, NOW)).toBe(null);
    expect(T.trendDays('all', { started: '2026/01/01' }, NOW)).toBe(null);
    expect(T.trendDays('all', null, NOW)).toBe(null);
  });
  it('④ 법인별 정리 건수 — VM 이 없어진 것은 세지 않는다 · 법인을 모르는 vCenter 는 뺀다 · 잘린 목록은 more', () => {
    const m = T.clearedByCorp(HIST.gone, (id) => ({ va: 'c1' })[id] ?? null);
    expect(m.get('c1')).toEqual({ n: 2, more: false });
    expect(T.clearedByCorp([gone('zz', 'zz:a', 'a')], () => null).size).toBe(0);
    expect(T.clearedByCorp(HIST.gone, () => 'c1', true).get('c1').more).toBe(true);
    expect(T.clearedByCorp(null, () => 'c1').size).toBe(0);
  });
  it('④ 카드 아래 줄 — 정리 건수는 이력이 있을 때만(null 이면 말하지 않는다 · 0 건은 0 건)', () => {
    const c = { n: 1, oldest: 20 };
    expect(T.corpFootText(c, { n: 2, more: false })).toBe('가장 오래된 것 20일 · 30일 정리 2건');
    expect(T.corpFootText(c, { n: 0, more: false })).toMatch(/30일 정리 0건/);
    expect(T.corpFootText(c, { n: 2, more: true })).toMatch(/30일 정리 2건 이상/);
    expect(T.corpFootText(c, null)).not.toMatch(/정리/);
    expect(T.corpFootText(c)).toBe('가장 오래된 것 20일');
  });
  it('⑥ 권고 시간이 사내 기준보다 짧은가 — 기준을 못 읽으면 모름(null)', () => {
    expect(T.adviseShorter({ snapAgeDays: 7 })).toBe(true);
    expect(T.adviseShorter({ snapAgeDays: 3, adviseHours: 72 })).toBe(false);
    expect(T.adviseShorter({ snapAgeDays: 2, adviseHours: 72 })).toBe(false);   // 48시간 < 72시간 — 권고가 더 길다
    expect(T.adviseShorter({ snapAgeDays: 1, adviseHours: 12 })).toBe(true);
    expect(T.adviseShorter({ snapAgeDays: null })).toBe(null);
    expect(T.adviseShorter({})).toBe(null);
  });
  it('③ 정리된 줄의 만든 계정 — VM 이 없어진 줄은 ‘기록 없음’ 으로 단정하지 않는다', () => {
    expect(goneWhoText(CREATORS, gone('va', 'va:kept', 's'))).toMatch(/최근 만든 계정 kim\.ops/);
    expect(goneWhoText(CREATORS, gone('va', 'va:deleted', 's', 'vm'))).toBe('만든 계정 — VM 이 없어져 모름');
    expect(goneWhoText(CREATORS, gone('va', 'va:other', 's'))).toBe('만든 계정 — 31일 안 기록 없음');
    expect(goneWhoText({ ok: true, byVm: { 'va\nva:kept': { user: null, ts: NOW } }, vcenters: {} }, gone('va', 'va:kept', 's'))).toMatch(/관리자만 볼 수 있습니다/);
  });
});

describe('SnapshotTool — 시안 ⑪ 문구 · 정리된 것 · 카드', () => {
  it('⑥ VMware 권고 칸 — 최대 32개 · 사내 기준보다 짧습니다 · 확인하지 못한 출처(KB 번호)는 싣지 않는다', () => {
    const t = text(renderToStaticMarkup(React.createElement(SnapshotTool, { initial: DATA, initialHist: HIST })));
    expect(t).toMatch(/줄기는 2~3개 \(최대 32개\)/);
    expect(t).toMatch(/사내 기준보다 짧습니다 — 판정이 아니라 참고로만 보입니다/);
    expect(t).not.toMatch(/KB 318825|Broadcom/);
    const t3 = text(renderToStaticMarkup(React.createElement(SnapshotTool, { initial: { ...DATA, thresholds: { ...DATA.thresholds, snapAgeDays: 3 } }, initialHist: HIST })));
    expect(t3).not.toMatch(/사내 기준보다 짧습니다/);
  });
  it('④ 법인 카드에 ‘30일 정리 n건’ — 이력을 못 쓰면 없다', () => {
    const t = text(renderToStaticMarkup(React.createElement(SnapshotTool, { initial: DATA, initialHist: HIST })));
    expect(t).toMatch(/30일 정리 2건/);
    expect(t).toMatch(/30일 정리 0건/);   // VC-B 법인은 정리가 없다(0 건 — 이력이 있으니 0 이 맞다)
    const t2 = text(renderToStaticMarkup(React.createElement(SnapshotTool, { initial: DATA, initialHist: { ok: true, status: { available: false } } })));
    expect(t2).not.toMatch(/일 정리 \d/);
  });
  it('②③ ‘정리된 것’ 탭 — 30일 고정 · 스냅샷 · 만든 계정 열 · VM 이 없어진 줄은 모름', () => {
    const t = text(renderToStaticMarkup(React.createElement(SnapshotTool, { initial: DATA, initialHist: HIST, initialCreators: CREATORS, initialTab: 'gone' })));
    expect(t).toMatch(/정리된 것 · 30일 3/);
    expect(t).toMatch(/스냅샷 · 만든 계정/);
    expect(t).toMatch(/before-patch 최근 만든 계정 kim\.ops/);
    expect(t).toMatch(/만든 계정 — VM 이 없어져 모름/);
    const t0 = text(renderToStaticMarkup(React.createElement(SnapshotTool, { initial: DATA, initialHist: HIST, initialTab: 'gone' })));
    expect(t0).not.toMatch(/최근 만든 계정/);   // 만든 계정을 아직 못 받았으면 그 줄은 없다
  });
  it('① 추이 기간 단추 — 7일 · 30일 · 기록 시작부터', () => {
    const html = renderToStaticMarkup(React.createElement(SnapshotTool, { initial: DATA, initialHist: HIST }));
    const seg = html.match(/aria-label="기간">([\s\S]*?)<\/span>/)[1];
    expect(text(seg).trim()).toBe('7일 30일 기록 시작부터');
  });
});
