// v3.133 — 시안 대조 결함 B1(설정 › 알림 · 메일 › 정기 점검 보고): '미리보기(보관 · 전달 안 함)' 를 누르면 서버는 미리보기를 만들었지만
// 화면이 결과를 버렸다 — ScheduleStandalone 이 onPreview 를 넘기지 않아 ScheduleTab 의 onPreview?.() 가 조용히 끝났다.
// 고정: 설정 화면에서 누르면 그 자리에 미리보기 보고서가 뜨고 '닫기' 로 일정 화면에 돌아온다 · 받을 곳 없는 ScheduleTab 에는 미리보기 단추가 없다.
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { stripComments } from '../../../test/_stripComments.js';

const H = await vi.hoisted(async () => ({ ...(await import('../../../test/_miniReact.js')).makeMini(), api: {} }));
vi.mock('react', async (orig) => H.mockReact(await orig()));
vi.mock('../../../api.js', async (orig) => ({ ...(await orig()), hasRole: () => true, fetchJson: (...a) => H.api.fetchJson(...a), postJson: (...a) => H.api.postJson(...a), putJson: (...a) => H.api.postJson(...a), canCsv: () => true }));
vi.mock('../../../components/STable.jsx', () => ({ STable: ({ children }) => <section>{children}</section> }));
const { all, click, flush, textOf } = await import('../../../test/_miniReact.js');
const { default: ScheduleStandalone, runHash } = await import('./ScheduleStandalone.jsx');
const { default: ScheduleTab } = await import('./ScheduleTab.jsx');

const KINDS = { daily: { enabled: true, time: '08:00' }, weekly: { enabled: true, time: '08:30', weekday: 1 }, monthly: { enabled: false, time: '09:00', monthDay: 1 }, quarterly: { enabled: false, time: '09:30', monthDay: 1 } };
const RUN = { kind: 'daily', periodLabel: '12-24', overall: 'ok', items: [], corps: [], periodFrom: 1, periodTo: 2, generatedAt: 3, corpsReported: 0, corpsTotal: 0 };
let posted;
beforeEach(() => {
  posted = [];
  H.api = {
    fetchJson: async (p) => (p.endsWith('/status') ? { kinds: {}, busy: null } : p.endsWith('/settings') ? { settings: { kinds: KINDS, mail: {}, chat: {}, notice: {}, issues: {}, retainDays: {}, backup: {} } } : []),
    postJson: async (path, body) => { posted.push({ path, body }); return body.preview ? { ok: true, run: RUN, previewId: 'pv1' } : { ok: true, id: 'D-2026-12-24' }; },
  };
});
const previewButtons = (r) => all(r, (n) => n.type === 'button' && textOf(n).trim() === '미리보기(보관 · 전달 안 함)');
/** 숨긴(hidden) 상자 — 미리보기 동안 일정 화면을 지우지 않고 숨긴다(반증 L2) */
const hiddenBoxes = (r) => all(r, (n) => n.type === 'div' && n.props.hidden === true);
/** 보이는 미리보기 단추 = 전체 − 숨긴 상자 안의 것 */
const shownPreviewButtons = (r) => previewButtons(r).length - hiddenBoxes(r).reduce((k, h) => k + previewButtons(h).length, 0);
const timeInputs = (r) => all(r, (n) => n.type === 'input' && n.props.type === 'time');

describe('설정 › 정기 점검 보고 — 미리보기(B1)', () => {
  it('누르면 그 자리에 미리보기 보고서가 뜨고, 닫으면 일정 화면으로 돌아온다', async () => {
    const r = H.mount(<ScheduleStandalone />); await flush();
    const btns = previewButtons(r);
    expect(btns.length).toBe(4);   // 주기마다 하나
    click(r, btns[0]); await flush();
    expect(posted).toEqual([{ path: '/tools/periodic-report/run', body: { kind: 'daily', preview: true } }]);
    const t = textOf(r.out);
    expect(t).toContain('미리보기입니다 — 보관하지 않았고 보내지 않았습니다');
    expect(t).toContain('회차 미리보기(보관 · 전달 안 함)');
    expect(shownPreviewButtons(r), '미리보기를 보는 동안 일정 화면은 숨긴다').toBe(0);
    expect(hiddenBoxes(r).length, '지우지 않고 숨긴다(편집이 남게)').toBe(1);
    click(r, '닫기'); await flush();
    expect(hiddenBoxes(r).length).toBe(0);
    expect(shownPreviewButtons(r)).toBe(4);
    expect(textOf(r.out)).not.toContain('미리보기입니다');
    H.unmount(r);
  });
  it('반증 L2: 미리보기를 열었다 닫아도 저장하지 않은 편집(시각)이 남는다', async () => {
    const r = H.mount(<ScheduleStandalone />); await flush();
    expect(timeInputs(r)[0].props.value).toBe('08:00');
    timeInputs(r)[0].props.onChange({ target: { type: 'time', value: '07:07' } }); await flush();
    expect(timeInputs(r)[0].props.value).toBe('07:07');
    click(r, previewButtons(r)[0]); await flush();
    click(r, '닫기'); await flush();
    expect(timeInputs(r)[0].props.value, '닫은 뒤에도 고친 시각 그대로(예전: 08:00 으로 돌아옴)').toBe('07:07');
    H.unmount(r);
  });
  it('보관하면 보관한 회차를 도구에서 연다', async () => {
    globalThis.window = globalThis.window || { location: { hash: '' } };
    H.api.postJson = async (path, body) => { posted.push({ path, body }); return path.endsWith('/keep') ? { ok: true, id: 'D-2026-12-24' } : { ok: true, run: RUN, previewId: 'pv1' }; };
    const r = H.mount(<ScheduleStandalone />); await flush();
    click(r, previewButtons(r)[1]); await flush();
    click(r, '이대로 보관하고 보내기'); await flush();
    expect(posted.map((x) => x.path)).toEqual(['/tools/periodic-report/run', '/tools/periodic-report/preview/pv1/keep']);
    expect(window.location.hash).toBe(runHash('D-2026-12-24'));
    expect(runHash('D-2026-12-24')).toBe('#/tools/periodic-report/r/D-2026-12-24');
    expect(shownPreviewButtons(r)).toBe(4);
    H.unmount(r);
  });
  it('미리보기를 받을 곳(onPreview)이 없는 ScheduleTab 에는 미리보기 단추가 없다 — 만들고 버리는 일이 다시 생기지 않게', async () => {
    const r = H.mount(<ScheduleTab standalone isAdmin />); await flush();
    expect(previewButtons(r).length).toBe(0);
    expect(all(r, (n) => n.type === 'button' && textOf(n).trim() === '지금 만들어 보내기').length).toBe(4);
    H.unmount(r);
  });
  it('도구 화면(특수 기능 › 정기 점검 보고)도 미리보기 동안 일정 화면을 지우지 않고 숨긴다(반증 L2 — 같은 원인)', () => {
    const src = stripComments(fs.readFileSync(new URL('../PeriodicReport.jsx', import.meta.url), 'utf8'));
    expect(src).toMatch(/\{view === 'schedule' && <div hidden=\{!!preview\}><ScheduleTab /);
    expect(src).not.toMatch(/!preview && view === 'schedule'/);
  });
});
