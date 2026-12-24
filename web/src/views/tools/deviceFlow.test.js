import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { layoutDeviceFlow, geometry, W, MIN_W, EDGE_X, EDGE_W, MAIN_X, MAIN_W, CHIPS_MAX_X, MAIN_MIN_H } from './deviceFlowLayout.js';
import {
  worstTone, groupNote, countsText, channelText, channelStateLabel, headerNote, itemExtra, LEGEND,
  CHANNEL_LABEL, ITEM_STATE_LABEL, TONE_LABEL, DEV_KIND_LABEL, CH_STATE_LABEL,
} from './deviceFlowText.js';

const g = (kind, tone, total = 3, extra = {}) => ({ kind, tone, total, counts: { registered: total }, items: [], omitted: 0, ...extra });
const data = {
  main: { groups: [g('vcenter', 'ok', 2)] },
  edges: [
    { id: 'a', name: 'A', registered: true, line: 'fail', groups: [g('vcenter', 'ok'), g('idrac', 'neutral', 70)] },
    { id: 'b', name: 'B', registered: true, line: 'none', groups: [] },
  ],
};

describe('deviceFlowLayout', () => {
  it('맨 위는 메인 직접 줄, 그 아래 엣지마다 한 줄', () => {
    const l = layoutDeviceFlow(data);
    expect(l.rows.map((r) => r.key)).toEqual(['main', 'edge:a', 'edge:b']);
    expect(l.rows[0].outLine).toBe(null);
    expect(l.rows[0].inLine.d).toMatch(`L${MAIN_X} `);
    expect(l.width).toBe(W);
  });
  it('엣지 → 메인 선: 기록 없음은 점선, 장비 없는 엣지는 장비 선 없음', () => {
    const l = layoutDeviceFlow(data);
    expect(l.rows[1].outLine).toMatchObject({ state: 'fail', dashed: false });
    expect(l.rows[2].outLine).toMatchObject({ state: 'none', dashed: true });
    expect(l.rows[2].inLine).toBe(null);
    expect(l.rows[1].inLine.tone).toBe('ok');
  });
  it('칩은 엣지 칸 앞에서 끝나고 메인은 모든 줄을 덮는다', () => {
    const l = layoutDeviceFlow(data);
    expect(CHIPS_MAX_X).toBeLessThan(EDGE_X);
    for (const r of l.rows) for (const c of r.chips) expect(c.x + c.w).toBeLessThanOrEqual(CHIPS_MAX_X);
    const last = l.rows[l.rows.length - 1];
    expect(l.main.y + l.main.h).toBeGreaterThanOrEqual(last.y + last.h);
    expect(l.main.h).toBeGreaterThanOrEqual(MAIN_MIN_H);
  });
  it('선택한 줄 밖은 흐리게', () => {
    const l = layoutDeviceFlow(data, { type: 'group', where: 'edge', edgeId: 'a', kind: 'idrac' });
    expect(l.rows.map((r) => r.dim)).toEqual([true, false, true]);
    expect(layoutDeviceFlow(data, { type: 'group', where: 'unassigned', kind: 'idrac' }).rows.every((r) => !r.dim)).toBe(true);
  });
  it('빈 데이터에서도 죽지 않는다', () => {
    const l = layoutDeviceFlow({});
    expect(l.rows).toHaveLength(1); expect(l.height).toBeGreaterThan(0);
  });
  // v3.130.1 — 화면에서 본 결함: 메뉴를 편 1440 화면(상자 1154px)에서 메인 카드가 오른쪽에서 잘려 있었다(폭 1344 고정).
  it('그래프 폭은 상자를 따라간다 — 메뉴를 편 1440 화면의 상자 안에 메인 카드까지 들어간다', () => {
    const box = 1154 - 24; // 상자 clientWidth(1440 화면 · 메뉴 편 상태 실측 1154) − 좌우 여백
    const l = layoutDeviceFlow(data, null, { width: box });
    expect(l.width).toBe(box); expect(l.fits).toBe(true);
    expect(l.main.x + l.main.w).toBe(box);                    // 메인 카드의 오른쪽 끝 = 그래프 폭(잘리지 않는다)
    expect(l.main.w).toBe(MAIN_W); expect(l.rows[1].edge.w).toBe(EDGE_W); // 카드 폭은 그대로 — 간격만 줄인다
    expect(l.rows[1].edge.x).toBe(l.cols.edge); expect(l.rows[2].edge.x).toBe(l.cols.edge); // 엣지 카드도 줄어든 자리에(선만 옮기고 카드는 두면 어긋난다)
    expect(l.cols.edge).toBeLessThan(EDGE_X); expect(l.cols.main).toBeLessThan(MAIN_X);
    expect(l.cols.edge).toBeGreaterThan(CHIPS_MAX_X);           // 칩 5개가 다 있어도 엣지 카드와 겹치지 않는다
    expect(l.cols.main).toBeGreaterThan(l.cols.edge + EDGE_W);
    // 선 · 안내 상자도 줄어든 자리를 쓴다
    expect(l.rows[0].inLine.d).toMatch(`L${l.cols.main} `);
    expect(l.rows[1].outLine.d).toBe(`M${l.cols.edge + EDGE_W} ${l.rows[1].cy} L${l.cols.main} ${l.rows[1].cy}`);
    expect(l.rows[1].inLine.d).toMatch(new RegExp(` ${l.cols.edge} ${l.rows[1].cy}$`));
    expect(layoutDeviceFlow({ main: { groups: [] }, edges: [] }, null, { width: box }).emptyEdges.x).toBe(l.cols.edge);
  });
  it('geometry — 폭이 없으면 기본 · 넓으면 기본에서 멈춤 · 좁으면 MIN_W 에서 멈추고 fits=false', () => {
    expect(geometry()).toEqual({ width: W, edgeX: EDGE_X, mainX: MAIN_X, fits: true });
    expect(geometry(NaN).width).toBe(W); expect(geometry(0).width).toBe(W); expect(geometry(-5).width).toBe(W);
    expect(geometry(1920)).toEqual({ width: W, edgeX: EDGE_X, mainX: MAIN_X, fits: true });
    const m = geometry(MIN_W);
    expect(m.width).toBe(MIN_W); expect(m.fits).toBe(true);
    expect(m.mainX + MAIN_W).toBe(MIN_W);
    expect(m.edgeX - CHIPS_MAX_X).toBeGreaterThanOrEqual(24);          // 칩 끝 ↔ 엣지 간격이 남는다
    expect(m.mainX - (m.edgeX + EDGE_W)).toBeGreaterThanOrEqual(64);   // 엣지 → 메인 선이 읽힐 만큼
    const n = geometry(376);                                           // 400px 화면
    expect(n.width).toBe(MIN_W); expect(n.fits).toBe(false);
    expect(n.edgeX).toBe(m.edgeX); expect(n.mainX).toBe(m.mainX);
    // 줄이는 몫은 두 간격에 원래 비율로 — 한쪽만 0 이 되지 않는다
    const mid = geometry(1224);
    const a0 = EDGE_X - CHIPS_MAX_X; const b0 = MAIN_X - (EDGE_X + EDGE_W);
    const a1 = mid.edgeX - CHIPS_MAX_X; const b1 = mid.mainX - (mid.edgeX + EDGE_W);
    expect(a1 / b1).toBeCloseTo(a0 / b0, 1);
    expect(a1 + b1).toBe(a0 + b0 - (W - 1224));
  });
  it('화면이 상자 폭을 재서 배치에 넘기고, 그래도 안 들어가면 가로로 밀라고 안내한다(소스)', () => {
    const src = fs.readFileSync(new URL('./DeviceFlow.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/layoutDeviceFlow\(data, sel, \{ width: boxW > 0 \? boxW - GRAPH_PAD \* 2 : undefined \}\)/);
    expect(src).toMatch(/<div ref=\{boxRef\} style=\{\{ overflowX: 'auto'/);
    expect(src).toMatch(/\}, \[hasData\]\);/);                       // 상자는 데이터가 온 뒤에야 그려진다 — 마운트 1회 효과면 영영 못 잰다
    expect(src).toMatch(/boxW > 0 && boxW < lay\.width \+ GRAPH_PAD \* 2 && <div className="muted"[^>]*>화면이 좁아 지도의 오른쪽/);
    expect(src).toMatch(/width: lay\.width \+ GRAPH_PAD \* 2, height: lay\.height, padding: `0 \$\{GRAPH_PAD\}px`, boxSizing: 'border-box'/);
    expect(src).not.toMatch(/\bEDGE_X\b|\bMAIN_X\b|width: W \+/);   // 고정 자리를 화면이 다시 쓰지 않는다
    // 훅은 조기 return 위
    expect(src.indexOf('useLayoutEffect(() => {')).toBeLessThan(src.indexOf('if (error && !data) return'));
  });
});

describe('deviceFlowText', () => {
  it('가장 나쁜 색조 — neutral 은 ok 보다 약하다(초록으로 끌어올리지 않는다)', () => {
    expect(worstTone([g('a', 'neutral'), g('b', 'ok')])).toBe('ok');
    expect(worstTone([g('a', 'neutral'), g('b', 'warn')])).toBe('warn');
    expect(worstTone([g('a', 'neutral')])).toBe('neutral');
    expect(worstTone([])).toBe(null);
  });
  it('묶음 머리말 — 판정 안 함·생략·pull 기준을 말한다', () => {
    expect(groupNote(g('idrac', 'neutral'), 'edge')).toMatch('판정하지 않습니다');
    expect(groupNote(g('idrac', 'neutral', 90, { reportBasis: 'pull', reportAt: null }), 'edge')).toMatch('정상 pull 기록이 없습니다');
    expect(groupNote(g('storage', 'ok', 90, { omitted: 10, items: new Array(80) }), 'edge')).toMatch('10대는 생략');
    expect(groupNote(g('vcenter', 'ok'), 'main')).toMatch('직접');
  });
  it('채널 — 기록 없음은 정상이 아니다', () => {
    expect(channelText({ state: 'none' })).toMatch('정상이라는 뜻이 아닙니다');
    // v3.130.1(반증 D3): 이 엣지의 토큰으로 확인되지 않은 연결은 채널 상태에서 뺐다 — 뺀 수를 밝힌다
    // 반증 5차 R2(재현): 뺀 연결만 있는 방향을 ‘기록 없음 — 이 방향 통신이 없었습니다’ 라고 했다(그 이름으로 온 통신은 있었다 — 뺐을 뿐). 통신 지도의 ‘확인된 수신 없음’ 과 같은 상태다.
    for (const c of [{ state: 'none', routes: 0, claimed: 2 }, { state: 'none', claimed: 2 }, { state: 'ok', routes: 0, claimed: 2 }]) {
      const txt = channelText(c);
      expect(txt).toMatch(/^확인된 통신 없음 — /);
      expect(txt).not.toMatch('통신이 없었습니다');
      expect(txt).toMatch('확인되지 않은 연결 2개는 판정에 넣지 않았습니다');
      expect(txt).toMatch('정상이라는 뜻이 아닙니다');
      expect(txt).toMatch('데이터 흐름 지도');
      expect(txt).not.toMatch(/`/);
      expect(channelStateLabel(c)).toBe('확인된 통신 없음');
    }
    // 뺀 연결이 없으면 예전 그대로 ‘기록 없음’ 이다 — 0 · 음수 · 글자 · 없는 값은 ‘있음’ 이 아니다
    for (const claimed of [0, undefined, null, -1, 'x', NaN]) {
      expect(channelText({ state: 'none', routes: 0, claimed })).toBe('기록 없음 — 중앙이 시작된 뒤 이 방향 통신이 없었습니다(정상이라는 뜻이 아닙니다).');
      expect(channelStateLabel({ state: 'none', routes: 0, claimed })).toBe('기록 없음');
    }
    expect(channelStateLabel(undefined)).toBe('기록 없음'); expect(channelStateLabel(null)).toBe('기록 없음'); expect(channelText()).toMatch(/^기록 없음 — /);
    // 판정할 기록이 있는 채널은 상태 글자 그대로다(뺀 연결이 있어도) · 모르는 상태는 ‘기록 없음’ 으로
    for (const s of ['ok', 'stale', 'fail']) expect(channelStateLabel({ state: s, routes: 1, claimed: 3 })).toBe(CH_STATE_LABEL[s]);
    expect(channelStateLabel({ state: 'weird', routes: 1 })).toBe('기록 없음');
    // 화면의 표 칸이 이 함수를 쓴다(상태 글자표를 직접 읽지 않는다)
    const jsx = fs.readFileSync(new URL('./DeviceFlow.jsx', import.meta.url), 'utf8');
    expect(jsx).toMatch(/\{channelStateLabel\(c\)\}<\/td>/);
    expect(jsx).not.toMatch(/CH_STATE_LABEL\[c\.state/);
    expect(channelText({ state: 'ok', routes: 1, claimed: 1, lastOkAt: Date.now() })).toMatch('확인되지 않은 연결 1개는 뺌');
    expect(channelText({ state: 'ok', routes: 1, lastOkAt: Date.now() })).not.toMatch('뺌');
    expect(channelText({ state: 'fail', routes: 2, failRoutes: 1, lastFailAt: Date.now() })).toMatch('실패 1');
  });
  it('상태 개수·부가 정보', () => {
    expect(countsText({ counts: { fail: 1, registered: 2, ok: 0 } })).toBe('수집 실패 1 · 등록됨(판정 안 함) 2');
    expect(itemExtra({ kind: 'idrac', serviceTag: 'ABC', hasInventory: false })).toBe('ABC · 인벤토리 미수신');
    expect(itemExtra({ kind: 'vcenter', hosts: 3, vms: null })).toBe('호스트 3');
    expect(headerNote({ totals: { unassignedDevices: 2 }, edges: [{ registered: false }] })).toMatch('2대');
  });
  it('문구에 백틱 없음', () => {
    const all = [...LEGEND, ...Object.values(CHANNEL_LABEL), ...Object.values(ITEM_STATE_LABEL), ...Object.values(TONE_LABEL), ...Object.values(DEV_KIND_LABEL)];
    for (const s of all) expect(s.includes('`')).toBe(false);
  });
});

describe('reasonText', () => {
  it('사유 코드를 문장으로(객체를 그대로 내보내지 않는다)', async () => {
    const { reasonText } = await import('./deviceFlowText.js');
    expect(reasonText('pull-fail')).toMatch('export');
    expect(reasonText('not-registered')).toMatch('등록부에 없는');
    expect(reasonText('zzz')).toBe('zzz');
    expect(typeof reasonText('mock')).toBe('string');
  });
});

describe('v2.600 WEB2600-04 — 3단 지도 머리말', () => {
  it('인증 실패 칸은 등록부 밖 엣지로 세지 않고 따로 밝힌다', () => {
    const now = Date.UTC(2026, 8, 24, 2, 30, 0);
    const t = headerNote({ edges: [{ registered: true }], totals: {}, unauth: { count: 3, routes: [{}] } }, now);
    expect(t).toContain('인증에 실패한 요청 3건');
    expect(t).not.toContain('등록부에 없는 이름');
  });
});
