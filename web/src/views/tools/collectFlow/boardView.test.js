/** 관제판의 글자 — 모르는 것을 정상 · 0 · ‘없음’ 이라 말하지 않는지, 줄과 합계가 같은 말을 하는지 본다. */
import { describe, it, expect } from 'vitest';
import { flow, usual, collectors, NOW, M, H, POLL, wide, narrow } from '../../../test/_flowKit.js';
import { buildBoardModel } from './boardModel.js';
import { initialPlay, playItems, currentOf, moveBy, togglePin } from './boardPlay.js';
import { buildGeom } from './boardGeom.js';
import { boardView, shortName } from './boardView.js';

function view(d, o = {}) {
  const model = buildBoardModel(d, { pollMs: POLL }), items = playItems(model), play = o.play ? o.play(model) : initialPlay, nowPlay = currentOf(play, model, items);
  const lost = !!o.lost, reduce = !!o.reduce, blocked = reduce || lost || !items.length, autoOn = !blocked && !play.paused && !nowPlay.pinned;
  return { ...boardView({ model, geom: o.geo ? buildGeom(o.geo(model.edges.length), model) : null, fits: o.fits && { list: {}, log: {}, attn: {}, ...o.fits }, play, nowPlay, items, now: o.now ?? NOW, lost, reduce, autoOn, blocked, twoCol: !!o.twoCol, narrowText: !!o.narrowText }), model, play };
}
/** 기록(outbound)만 바꿔 다시 조립한다. */
const flowWith = (make, outbound) => make({ outbound });
/** 모든 글자를 한 줄로 — 금지어를 찾는 데 쓴다. */
const strings = (v) => { const out = []; const go = (x) => { if (typeof x === 'string') out.push(x); else if (Array.isArray(x)) x.forEach(go); else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) if (k !== 'model' && k !== 'play' && k !== 'cls') go(y); }; go(v); return out; };

describe('머리줄 · 카드 · 목록이 같은 말을 한다', () => {
  const v = view(usual(28));
  it('합계 — 서버의 수에 쉼표만 넣는다', () => { expect(v.sum).toMatchObject({ fail: '1', stale: '1', hasFail: true, hasStale: true, noEdge: 0 }); expect(v.sum.ok).toBe(String(v.model.totals.ok).replace(/\B(?=(\d{3})+(?!\d))/g, ',')); });
  it('카드의 판정한 연결 = 정상 + 낡음 + 실패 — 판정 안 함은 넣지 않고 따로 적는다', () => {
    const s = view(usual(3, { out: [{ e: 'e01', path: '/token-check', ago: 60_000 }] })).cards[5]; expect(s.skip).toBe('1'); expect(s.judged).toBe(s.ok); // 전제 — 판정 안 함이 실제로 있는 카드
    for (const c of v.cards) { const n = (x) => Number(String(x).replace(/,/g, '')); expect(n(c.judged)).toBe(n(c.ok) + c.stale + c.fail); }
  });
  it('목록 — 실패 · 낡음 · 정상 · 기록 없음을 그 엣지의 수로', () => {
    expect(v.rows[1].st).toBe('✕ 실패 1'); expect(v.rows[2].st).toBe('낡음 1'); expect(v.rows[0].st).toBe('정상');
    expect(v.rows[1].cells[0].title).toBe('vCenter — 실패'); expect(v.rows[0].cells[3].title).toBe('스위치 — 기록 없음');
  });
  it('판정하지 않은 연결만 있는 엣지는 ‘정상’ 이 아니다', () => {
    const w = view(flow({ out: [{ e: 'e01', path: '/token-check', ago: 30 * M }] }));
    expect(w.rows[0].st).toBe('판정 안 함'); expect(w.rows[1].st).toBe('기록 없음'); expect(w.sum).toMatchObject({ ok: '0', stale: '0', skip: '1', noEdge: 2 });
  });
  it('모르는 값은 ‘—’ 이다(0 · 방금이 아니다)', () => {
    const w = view(flow({ out: [{ e: 'e01', path: '/export', failAgo: M, bytes: 0 }] }));
    expect(w.rows[0].age).toBe('—'); expect(w.log[0].bytes).toBe('—'); expect(w.attn[0].detail).toContain('마지막 성공 —');
    expect(w.cmd.text).not.toContain('마지막'); expect(strings(w).join('\n')).not.toMatch(/NaN|undefined|null|\bInfinity\b/);
  });
  it('실패한 연결 옆에 지난번 성공의 크기를 적지 않는다 · 카드의 ‘비추는 중’ 줄도 자료 방향이다', () => {
    const w = view(flow({ out: [{ e: 'e01', path: '/export', ago: 5000 }, { e: 'e02', path: '/export', ago: 4 * M, failAgo: 6000, err: 'HTTP 504' }] })); expect(w.log.map((x) => [x.edge, x.bytes === '—'])).toEqual([['Edge-e01', false], ['Edge-e02', true]]);
    const now = (path) => view(usual(3), { play: (m) => togglePin(initialPlay, m.links.find((l) => l.r.path === path && l.e.id === 'e01').key) }).cards.find((c) => c.now).now;
    expect(now('/inventory')).toBe('← Edge-e01 · 5초 전'); expect(now('/users-config')).toBe('→ Edge-e01 · 30초 전');
  });
  it('비추는 색 — 정상과 판정 안 함은 같은 파랑이다(판정 안 함을 낡음 색으로 칠하지 않는다)', () => {
    const color = (d, st) => view(d, { play: (m) => togglePin(initialPlay, m.links.find((l) => l.state === st).key) }).color, d = usual(3, { out: [{ e: 'e01', path: '/edge-log', ago: 30 * M }] });
    expect(color(d, 'skip')).toBe(color(d, 'ok')); expect(new Set(['ok', 'stale', 'fail'].map((s) => color(d, s))).size).toBe(3);
  });
  it('비추는 경로가 카드의 줄에 없으면 마지막 줄을 그 경로로 바꾼다', () => {
    const paths = ['/capacity-report', '/guest-disk', '/inv-live', '/vc-registry-report'];
    const d = usual(3, { push: [...paths.map((ep) => ({ e: 'e01', ep, ago: 60_000 })), { e: 'e02', ep: paths[0], ago: 60_000 }, { e: 'e02', ep: paths[1], ago: 60_000 }] });
    const pick = (path) => view(d, { play: (m) => togglePin(initialPlay, m.links.find((l) => l.r.path === path && l.e.id === 'e01').key) }).cards[0];
    const hidden = pick('/vc-registry-report'), shown = pick('/export');
    expect(shown.rows.map((r) => r.key)).not.toContain('central:POST /vc-registry-report'); // 전제 — 평소에는 줄에 없다
    expect(hidden.rows).toHaveLength(4); expect(hidden.rows.map((r) => r.cls.includes('hl'))).toEqual([false, false, false, true]); expect(hidden.rows[3].path).toContain('/vc-registry-report');
    expect(shown.rows.filter((r) => r.cls.includes('hl'))).toHaveLength(1);
  });
});
describe('꼬리표', () => {
  it('등록부에 없음 · 비활성 · 이름 미검증', () => {
    const d = flow({ collectors: collectors(3, { e02: { enabled: false } }), push: [{ e: 'e01', ep: '/inventory', ago: 5, v: false }, { e: 'Edge-lab', ep: '/inventory', ago: 5 }] });
    const w = view(d); expect(w.rows.map((r) => r.tags)).toEqual([['이름 미검증'], ['비활성'], [], ['등록부에 없음']]);
    expect(w.listHead).toMatchObject({ a: 3, b: 1 });
  });
  it('등록부를 읽지 못했으면 ‘등록부에 없음’ 이라 단정하지 않는다', () => {
    const w = view(flow({ collectors: [], push: [{ e: 'e01', ep: '/inventory', ago: 5 }], extra: { registryUnreadable: true } }));
    expect(w.rows[0].tags).toEqual(['등록 여부 모름']); expect(w.listHead.label).toContain('등록 여부 모름'); expect(w.banner.a).toContain('등록부를 읽지 못했습니다');
    const none = view(flow({ collectors: [], extra: { registryUnreadable: true } })); expect(none.listEmpty).toContain('확인할 수 없습니다'); expect(none.banner).toBe(null);
  });
});
describe('주소 공유 — 기존 지도의 처리를 그대로 잇는다', () => {
  // 태그(수집 서버 id)가 없는 호출은 어느 엣지의 것인지 모른다
  const twins = (o = {}) => flow({ collectors: collectors(3).map((c) => (c.id === 'e03' ? c : { ...c, url: 'https://gw.example' })), out: [], ...o });
  const lost = { rows: [{ tag: '', base: 'https://gw.example', method: 'GET', path: '/api/collector/token-check', count: 1200, failCount: 300, lastOkAt: NOW - 5000, lastFailAt: 0 }] };
  it('같은 주소를 쓰는 두 엣지에 표지를 단다 · 다른 꼬리표와 함께 보인다', () => {
    const w = view(twins({ collectors: collectors(3, { e02: { enabled: false } }).map((c) => (c.id === 'e03' ? c : { ...c, url: 'https://gw.example' })) }));
    expect(w.rows.map((r) => r.tags)).toEqual([['주소 공유'], ['비활성', '주소 공유'], []]); expect(w.rows[1].aria).toContain('(비활성 · 주소 공유)');
  });
  it('선에 넣지 못한 호출은 수로 밝힌다 — 다른 기록이 하나도 없을 때도', () => {
    const d = flowWith(twins, lost); expect(d.links).toHaveLength(0); expect(d.sharedUrl).toHaveLength(1);
    expect(view(d).attnFoot).toBe('주소를 함께 쓰는 엣지 2곳의 중앙 호출 1,200회(어느 엣지의 것인지 몰라 선에 넣지 않음)');
    expect(view(twins()).attnFoot).not.toContain('주소를 함께');
  });
});
describe('칸에 안 들어가는 이름', () => {
  const names = ['Edge-Asia-Office-01', 'Edge-Asia-Office-02', 'Edge-EU'], es = names.map((name) => ({ name })), cut = (n, max) => shortName(es, n, max);
  it('잰 값이 없으면 그대로 · 있으면 앞이 같은 이름은 뒤를 남겨 서로 다르게 보인다', () => {
    for (const x of [undefined, 0]) expect(cut(names[0], x)).toBe(names[0]);
    const a = cut(names[0], 11), b = cut(names[1], 11); expect(a).not.toBe(b); expect(a.endsWith('01')).toBe(true); for (const x of [a, b]) expect(Array.from(x).length).toBeLessThanOrEqual(11); expect(cut(names[2], 11)).toBe('Edge-EU');
  });
  it('같은 이름이 여러 줄에 나와도 줄인다(최근 통신에는 한 엣지가 여러 번 나온다) · 목록에 없는 이름은 그대로', () => { const twice = [...es, { name: names[0] }]; expect(shortName(twice, names[0], 8)).toMatch(/…/); expect(cut('모르는 이름', 3)).toBe('모르는 이름'); });
  it('가운데 번호만 다른 이름은 그 번호를 남긴다 — 앞도 뒤도 말줄임이어도 화면의 말줄임에 맡기지 않는다', () => {
    const mk = (i) => `EDGE-Illinois-Will ${i} 미국 일리노이 물류센터`, over = Object.fromEntries(['e01', 'e02', 'e03'].map((e, i) => [e, { name: mk(`0${i + 1}`) }])), w = view(usual(3, { edges: over }), { fits: { list: Object.fromEntries([1, 2, 3].map((i) => [mk(`0${i}`), 12])), log: {}, attn: {} } });
    expect(w.rows.map((r) => r.name)).toEqual(['…01 미국 일리노이 …', '…02 미국 일리노이 …', '…03 미국 일리노이 …'].map((x) => `${Array.from(x).slice(0, 11).join('')}…`)); expect(w.rows.map((r) => r.full)).toEqual([1, 2, 3].map((i) => mk(`0${i}`)));
  });
  it('앞부분만 남기면 되는 이름은 목록 · 최근 통신에서 화면의 말줄임에 맡긴다(칸을 끝까지 쓴다) · 확인 칸에서는 줄여 경로 자리를 남긴다', () => {
    const n = 'Edge-Frankfurt-Backup', d = usual(3, { edges: { e02: { name: n } } }), a = view(d).attn.find((x) => x.full.startsWith(n)); expect(a).toBeTruthy();
    const w = view(d, { fits: { list: { [n]: 9 }, log: { [n]: 9 }, attn: { [a.full]: 9 } } }); expect(w.rows.some((r) => r.name === n)).toBe(true); expect(w.log.find((l) => l.full === n).edge).toBe(n);
    expect(w.attn.find((x) => x.full === a.full).what).toBe(`Edge-Fra…${a.full.slice(n.length)}`);
  });
  it('목록 · 최근 통신 · 확인 칸 — 잰 이름만 줄이고 전체 이름은 title 에 남는다', () => {
    const plain = view(usual(3)).attn[0], full = plain.full, who = full.slice(0, plain.nameLen); expect(plain.what).toBe(full); expect(who).toMatch(/^Edge-e0\d$/);
    const w = view(usual(3), { fits: { list: { 'Edge-e01': 5 }, log: { 'Edge-e02': 5 }, attn: { [full]: 5 } } });
    expect(w.rows.map((r) => /…/.test(r.name))).toEqual([true, false, false]); expect(w.rows[0].full).toBe('Edge-e01'); expect(w.rows[0].aria).toContain('Edge-e01 —');
    for (const l of w.log) expect(/…/.test(l.edge)).toBe(l.full === 'Edge-e02'); expect(w.log.some((l) => l.full === 'Edge-e02')).toBe(true);
    const [x] = w.attn, name = x.what.slice(0, x.what.indexOf(' · ')); expect(name).toMatch(/…/); expect(Array.from(name).length).toBe(5); expect(x.what.slice(name.length)).toBe(full.slice(who.length)); expect(x.full).toBe(full); // 줄이는 것은 이름뿐이다 — 종류 · 경로는 그대로
  });
});
describe('자동으로 넘기는 동안의 화면(좌표가 있을 때)', () => {
  const run = (o = {}) => view(usual(4), { geo: wide, ...o }), play = (path, e) => (m) => ({ ...initialPlay, key: m.links.find((l) => l.r.path === path && l.e.id === e).key });
  it('정상 연결을 비추면 빛점이 지나가고, 실패는 비추되 빛점이 없다', () => {
    const ok = run({ play: play('/inventory', 'e01') }); expect(ok.motionOn).toBe(true); expect(ok.runs).toBe(true); expect(ok.runRev).toBe(true); expect(ok.bad).toBe(false);
    const down = run({ play: play('/users-config', 'e01') }); expect(down.runs).toBe(true); expect(down.runRev).toBe(false);
    const bad = run({ play: play('/export', 'e02') }); expect(bad.motionOn).toBe(true); expect(bad.runs).toBe(false); expect(bad.bad).toBe(true);
  });
  it('조회 실패 · 멈춤 · 움직임 줄이기에서는 움직이지 않는다', () => { for (const o of [{ lost: true }, { reduce: true }, { play: () => ({ ...initialPlay, paused: true }) }]) { const w = run(o); expect(w.motionOn).toBe(false); expect(w.runs).toBe(false); } });
  it('꼬리표 — 실패 · 낡음이면 앞에 그렇게 적고 화살표는 자료 방향이다(중앙이 거는 것은 점선 화살표)', () => {
    const cur = (path, e) => run({ play: play(path, e) }).pills.find((q) => q.cur).title;
    expect(cur('/export', 'e02')).toBe('✕ 실패 ⇠ /export'); expect(cur('/storage-data', 'e03')).toBe('낡음 ↑ /storage-data'); expect(cur('/inventory', 'e01')).toBe('↑ /inventory'); expect(cur('/users-config', 'e01')).toBe('↓ /users-config');
  });
  it('넓은 판은 지나온 것까지, 좁은 판은 지금 것만 · 가닥 비례는 계산값 그대로', () => {
    const far = (m) => { let p = initialPlay; for (let i = 0; i < 6; i++) p = moveBy(p, m, 1); return p; };
    const w = run({ play: far }), n = run({ play: far, geo: narrow, narrowText: true }); expect(w.pills.length).toBeGreaterThan(1); expect(n.pills).toHaveLength(1);
    const g = buildGeom(wide(4), w.model); expect(w.fanRule).toBe(`흰 가닥 = 정상 연결(묶음 쪽 ${g.perL} · 목록 쪽 ${g.perR}개마다 하나)`); expect(n.fanRule).toMatch(/^흰 가닥 = 정상 연결\(\d+개마다 하나\)$/);
  });
  it('두 열은 엇갈려 놓는다 — 홀수째는 첫째 열, 짝수째는 반 줄 아래 둘째 열', () => {
    expect(run({ twoCol: true }).rows.map((r) => [r.style.gridColumn, r.style.gridRow])).toEqual([['1', '1 / span 2'], ['2', '2 / span 2'], ['1', '3 / span 2'], ['2', '4 / span 2']]); expect(run().rows[0].style).toBe(undefined);
  });
});
describe('확인이 필요한 연결', () => {
  it('실패는 실패 · 성공 시각과 횟수 · 사유, 낡음은 마지막 성공과 주기 · 한도(응답 값)', () => {
    const [f, s] = view(usual(3)).attn;
    expect(f.detail).toBe('마지막 실패 48초 전 · 마지막 성공 4분 전 · 실패 누적 4회 · 사유 HTTP 504'); expect(s.detail).toBe('마지막 성공 47분 전 · 주기 5분 · 한도 15분');
  });
  it('공유 토큰으로 온 연결은 그 사실을 줄에 적는다', () => {
    const [a] = view(flow({ pull: [{ e: 'e01', ep: '/users-config', ago: 9 * M, failAgo: 1000, status: 403, v: false }] })).attn;
    expect(a.what).toBe('Edge-e01 · ↓ pull /users-config · 이름 미검증'); expect(a.detail).toContain('사유 HTTP 403');
  });
  it('비추는 연결이 뒤에 있으면 그 줄이 보이게 창을 민다 · 숨은 수를 밝힌다', () => {
    const d = flow({ collectors: collectors(8), out: collectors(8).map((c, i) => ({ e: c.id, path: '/export', ago: (9 - i) * M, failAgo: 1000 })) });
    const w = view(d, { play: (m) => togglePin(initialPlay, m.bad[5].key) });
    expect(w.attn).toHaveLength(3); expect(w.attn.some((a) => a.pinned && a.cls.includes('on'))).toBe(true); expect(w.attnFoot).toContain('외 5건');
  });
  it('판정된 연결이 없을 때 — 기록이 없는 것 · 시작한 지 얼마 안 된 것 · 정말 없는 것을 가른다', () => {
    const push = [{ e: 'e01', ep: '/inventory', ago: 5 }];
    expect(view(flow({})).attnEmpty).toContain('기록이 없어'); expect(view(flow({ push, since: NOW - 3 * M })).attnEmpty).toContain('기록을 시작한 지 3분');
    expect(view(flow({ push })).attnEmpty).toBe('실패 · 낡음으로 판정된 연결이 없습니다.');
  });
  it('‘판정 안 함’ · 시각 모르는 거부 · 라우터에 없는 경로는 아래에 수로 밝힌다', () => {
    const w = view(usual(3, { push: [{ e: 'e01', ep: '/old-path', ago: 5 }], extra: { rejectsWithoutTime: 7 } }));
    expect(w.attnFoot).toMatch(/판정 안 함 \d+개/); expect(w.attnFoot).toContain('시각 모르는 거부 7건'); expect(w.attnFoot).toContain('라우터에 없는 경로의 기록 1개');
    expect(w.attnFoot).not.toContain('인증 실패'); expect(view(usual(3, { extra: { unauth: { lastAt: NOW - 3 * M } } })).attnFoot).toContain('인증 실패 묶음 마지막 3분 전(토큰 점검에서 대조)');
    expect(view(flow({ extra: { unauth: { lastAt: NOW - 3 * M } } })).attnFoot).toContain('인증 실패 묶음 마지막 3분 전'); // 연결이 하나도 없어도 밝힌다
  });
});
describe('띠 · 안내', () => {
  it('조회 실패 — 직전 값의 시각을 말하고 자동 넘김을 멈춘다', () => { const w = view(usual(3), { lost: true, now: NOW + 2 * M }); expect(w.banner.a + w.banner.age + w.banner.b).toContain('직전 값(2분 전 조회)'); expect(w.banner.a + w.banner.b).not.toMatch(/\d/); expect(w.pauseLabel).toBe('자동 넘김 꺼짐'); expect(w.motionOn).toBe(false); expect(w.cmdRight).toContain('조회 실패'); });
  it('오래 기다려도 기록이 없으면 통신 점검을 권하고, 막 시작했으면 권하지 않는다', () => {
    expect(view(flow({ since: NOW - 2 * H })).banner.a).toContain('통신 점검'); expect(view(flow({ since: NOW - 2 * M })).banner).toBe(null); expect(view(flow({ since: null })).banner).toBe(null);
  });
  it('움직임 줄이기 · 멈춤 · 고정의 안내가 다르다', () => {
    expect(view(usual(3), { reduce: true }).cmdRight).toContain('움직임 줄이기'); expect(view(usual(3), { play: () => ({ ...initialPlay, paused: true }) }).cmdRight).toBe('1 / 9 · 재생 멈춤 · 조회는 계속합니다');
    expect(view(usual(3), { play: (m) => togglePin(initialPlay, m.bad[1].key) }).cmdRight).toBe('2 / 9 · 고른 연결에 고정 — 같은 줄을 다시 누르거나 재생 · ◀ ▶ 를 누르면 풉니다');
  });
  it('회복된 연결에 고정돼 있으면 누를 수 없는 줄을 누르라고 하지 않는다 · 비출 것이 없어도 고정은 풀 수 있다', () => {
    const say = (d, path, o) => view(d, { play: (m) => togglePin(initialPlay, m.links.find((l) => l.r.path === path && l.e.id === 'e01').key), ...o });
    expect(say(usual(3), '/inventory').cmdRight).toBe('3 / 9 · 고른 연결에 고정 — 재생 · ◀ ▶ 를 누르면 풉니다'); expect(say(usual(3), '/inventory', { reduce: true }).cmdRight).toContain('고정 — ◀ ▶ 를');
    const job = say(flow({ pull: [{ e: 'e01', ep: '/capture-jobs', ago: 5 }] }), '/capture-jobs'); expect(job.noStep).toBe(false); expect(job.cmdRight).toContain('◀ ▶ 를 누르면 풉니다');
  });
  it('비추던 연결이 차례 밖으로 밀려나면 자리 번호를 지어내지 않는다', () => {
    const d = usual(4), far = (m) => m.links.find((l) => l.r.path === '/export' && l.e.id === 'e01');
    const w = view(d, { play: (m) => { expect(playItems(m)).not.toContain(far(m)); return { ...initialPlay, key: far(m).key }; } });
    expect(w.cmd.text).toContain('/export'); expect(w.cmdRight).toMatch(/^확인이 필요한 연결 \d+개 \+ 최근 통신 \d+개를 차례로/); expect(w.log.some((x) => x.path === '/export' && x.edge === 'Edge-e01')).toBe(false); // 표에 없는 연결을 ‘최근 통신’ 이라 부르지 않는다
  });
  it('작업 인출만 있으면 그 사실을 말한다(‘기록 없음’ 이 아니다)', () => {
    const w = view(flow({ pull: [{ e: 'e01', ep: '/capture-jobs', ago: 5 }] })); expect(w.cmdRight).toContain('작업 인출 연결 1개만'); expect(w.logEmpty).toContain('작업 인출 연결 1개'); expect(w.noStep).toBe(true);
  });
});
describe('명령줄', () => {
  it('누가 거는지와 자료가 가는 방향을 따로 말한다', () => {
    const at = (path) => { const d = usual(3); const w = view(d, { play: (m) => togglePin(initialPlay, m.links.find((l) => l.r.path === path && l.e.id === 'e02').key) }); return `${w.cmd.text}|${w.cmd.state}`; };
    expect(at('/export')).toBe('중앙이 호출  ·  GET /api/collector/export  ←  Edge-e02  ·  |✕ 실패 HTTP 504');
    expect(at('/inventory')).toMatch(/^엣지가 요청 {2}· {2}POST \/api\/central\/inventory {2}← {2}Edge-e02/);
    expect(at('/users-config')).toMatch(/^엣지가 요청 {2}· {2}GET \/api\/central\/users-config {2}→ {2}Edge-e02/);
  });
});
describe('문구 규칙', () => {
  it('백틱 · 별표 강조 · 숫자로 박은 주기가 없다', () => {
    const fs = strings(view(usual(28))).concat(strings(view(flow({}))), strings(view(usual(3), { lost: true })));
    expect(fs.filter((s) => /[`]|\*\*/.test(s))).toEqual([]); expect(fs.filter((s) => /15초마다|15초 주기/.test(s))).toEqual([]);
  });
});
