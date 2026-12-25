/**
 * boardView.js — 관제판의 글자 · 줄 · 칸 상태(순수). 자료(boardModel) · 좌표(boardGeom) · 재생(boardPlay)을 받아 화면이 그대로 넣을 값을 만든다.
 *
 * ⚠ 주기 · 한도 · 가닥 비례 같은 숫자는 응답 · 계산값에서만 온다(문구에 박지 않는다). 값이 없으면 ‘—’ 이고 0 이 아니다.
 * ⚠ 판정하지 않은 연결은 ‘정상’ 이라 부르지 않는다 · 등록부를 못 읽었으면 ‘등록부에 없음’ 이라 단정하지 않는다.
 */
import { agoText } from '../relTime.js';
import { spanText, bytesText, KIND_SHORT, routePath, unregisteredText, sharedMark, shortEdgeLabels } from '../dataFlowText.js';
import { spotlight, placePills } from './boardGeom.js';
import { trailOf } from './boardPlay.js';
import { CARD_ROWS, ATTN_ROWS } from './boardModel.js';

export const STATE_WORD = Object.freeze({ ok: '정상', stale: '낡음', fail: '✕ 실패', skip: '판정 안 함' });
export const CELL_WORD = Object.freeze({ ok: '정상', stale: '낡음', fail: '실패', skip: '판정 안 함', none: '기록 없음' });
/** 비추는 색 — 정상 · 판정 안 함은 파랑 하나, 낡음 · 실패만 제 색(호박은 낡음에만). */
export const SPOT_COLOR = Object.freeze({ ok: '#3b82f6', skip: '#3b82f6', stale: '#e0a43a', fail: '#e5484d' });
/** 화살표 — ↑ ↓ 는 엣지가 거는 요청의 자료 방향, ⇠ ⇢ 는 중앙이 거는 호출의 자료 방향. */
export const KIND_ARROW = Object.freeze({ push: '↑', reply: '↑', pull: '↓', job: '↓', cpull: '⇠', cpush: '⇢' });

const isBad = (s) => s === 'fail' || s === 'stale';
export const fmt = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const ago = (ts, now) => agoText(ts, now, { subMinute: 'seconds' });
/** 경과를 길이로(‘3일 전’ → ‘3일’) — ‘기록을 시작한 지 3일’. */
const since = (ts, now) => (ts ? ago(ts, now).replace(/ 전$/, '') : '');
const size = (l) => (l.state === 'fail' || !l.bytes ? '—' : bytesText(l.bytes));
const routeWord = (r) => (r.state === 'none' ? '기록 없음' : r.state === 'skip' ? '판정 안 함' : r.fail ? `✕ 실패 ${r.fail}` : r.stale ? `낡음 ${r.stale}` : '정상');
const cx = (...xs) => xs.filter(Boolean).join(' ');

/** 비추는 것이 가리키는 색 꼬리(켜진 카드 · 줄의 클래스) — 정상이면 없음(파랑이 기본). */
const badCls = (s) => (isBad(s) ? s : '');

function cardViews(model, cur, now) {
  return model.G.map((g) => {
    const active = !!cur && cur.r.g === g.i;
    const judged = g.ok + g.stale + g.fail;
    let top = g.top.slice(0, CARD_ROWS);
    if (active && !top.includes(cur.r)) top = [...top.slice(0, CARD_ROWS - 1), cur.r]; // 비추는 경로가 줄에 없으면 마지막 줄을 그 경로로
    const n = { ok: 0, stale: 0, fail: 0, skip: 0, none: 0 };
    for (const r of g.rs) n[r.state] = (n[r.state] || 0) + 1;
    return {
      id: g.id, active, cls: cx('cfl-cd', active && 'on', active && badCls(cur.state), !active && cur && 'off'),
      aria: `${g.name} 묶음 — 판정한 연결 ${judged}개 중 정상 ${g.ok} · 낡음 ${g.stale} · 실패 ${g.fail}`,
      name: g.name, sub: g.sub, subTitle: `데이터 흐름 지도의 종류별 경로 수 — ${g.sub}`, routes: g.routes, edgeSide: g.edgeSide, centralSide: g.centralSide,
      pick: `${g.none < g.routes ? '나쁜 순' : '이름순'} ${top.length} / ${g.routes}`,
      rows: top.map((r) => ({ key: r.id, method: r.method, path: `${KIND_ARROW[r.kind] || ''} ${r.path}`, edges: r.edges ? `${r.edges}곳` : '—', st: routeWord(r),
        stCls: cx('cfl-cd-s', r.fail ? 'fail' : r.stale ? 'stale' : r.state === 'none' || r.state === 'skip' ? 'dimx' : ''), cls: cx('cfl-cd-row', active && r === cur.r && 'hl') })),
      dots: g.rs.map((r) => ({ key: r.id, cls: cx(r.state === 'ok' ? '' : r.state, active && r === cur.r && 'cur') })),
      dotsAria: `경로 ${g.routes}개 — 정상 ${n.ok} · 낡음 ${n.stale} · 실패 ${n.fail} · 판정 안 함 ${n.skip} · 기록 없음 ${n.none}`,
      now: active ? `${cur.r.up ? '←' : '→'} ${cur.e.name} · ${ago(cur.at, now)}${cur.state === 'ok' ? '' : ` · ${STATE_WORD[cur.state]}`}` : '',
      judged: fmt(judged), ok: fmt(g.ok), stale: g.stale, fail: g.fail, skip: fmt(g.skip), none: g.none,
    };
  });
}

/** 목록의 꼬리표 — 등록부를 못 읽은 응답에서는 등록 여부를 모른다. ‘이름 미검증’ 은 그 엣지의 연결이 **전부** 미검증일 때만. */
export function edgeTag(e, model) {
  if (!e.registered) return unregisteredText(model);
  if (!e.enabled) return '비활성';
  return e.unverifiedAll ? '이름 미검증' : '';
}

/**
 * 칸에 안 들어가는 이름 줄이기 — 앞이 같은 이름은 뒤를 남긴다(기존 지도의 shortEdgeLabels). 서로 다르게 보이는지는 **모든 엣지**의 이름 사이에서 가른다.
 * @param max 들어가는 글자 수(boardFit.js measureNames). 없으면(들어감 · 아직 못 쟀음) 전체 이름 — 그래도 넘치면 말줄임은 화면이 한다.
 */
const labelMemo = new WeakMap(); // 엣지 목록 → (글자 수 → 이름표). 1초마다 다시 그려도 이름은 자료가 바뀔 때만 다시 줄인다
export function shortName(edges, name, max) {
  if (!(max > 0)) return name;
  let byMax = labelMemo.get(edges);
  if (!byMax) labelMemo.set(edges, byMax = new Map());
  if (!byMax.has(max)) { const names = [...new Set(edges.map((e) => e.name))], s = shortEdgeLabels(names, max); byMax.set(max, new Map(names.map((n, i) => [n, s[i]]))); }
  return byMax.get(max).get(name) ?? name;
}
/** 이름만 든 칸(목록 · 최근 통신) — 앞부분만 남기고 끝을 줄이면 되는 이름은 화면의 말줄임에 맡긴다(칸을 끝까지 쓴다). 뒤를 남겨야 구분되는 이름만 바꾼다. */
const cellName = (edges, name, max) => { const s = shortName(edges, name, max); return s.endsWith('…') && name.startsWith(s.slice(0, -1)) ? name : s; };

function rowViews(model, cur, now, twoCol, fits) {
  const tags = model.edges.map((e) => [edgeTag(e, model), sharedMark(e)].filter(Boolean));
  return model.edges.map((e, i) => {
    const active = !!cur && cur.e === e;
    const st = !e.used ? '기록 없음' : e.fail ? `✕ 실패 ${e.fail}` : e.stale ? `낡음 ${e.stale}` : e.ok ? '정상' : '판정 안 함';
    const cellsTitle = model.G.map((g, gi) => `${g.short} ${CELL_WORD[e.gs[gi]]}`).join(' · ');
    return {
      key: e.id, cls: cx('cfl-ls-row', active && 'on', active && badCls(cur.state)),
      // 두 열은 엇갈려 놓는다 — 홀수째는 첫째 열, 짝수째는 반 줄 아래 둘째 열. 선이 목록에 닿는 높이 순서가 목록 순서와 같다.
      style: twoCol ? { gridColumn: String(i % 2 + 1), gridRow: `${2 * Math.floor(i / 2) + 1 + i % 2} / span 2` } : undefined,
      no: String(i + 1).padStart(2, '0'), name: cellName(model.edges, e.name, fits?.list[e.name]), full: e.name, tags: tags[i],
      aria: `${e.name}${tags[i].length ? ` (${tags[i].join(' · ')})` : ''} — ${st} · 판정한 연결 ${e.ok + e.stale + e.fail}개 · 판정 안 함 ${e.skip}개 · ${e.upAt ? `마지막 올림 ${ago(e.upAt, now)}` : '올림 기록 없음'} · 묶음별 ${cellsTitle}`,
      cellsTitle, cells: e.gs.map((s, gi) => ({ key: model.G[gi].id, cls: cx(s === 'ok' ? 'okc' : s, active && cur.r.g === gi && 'cur'), title: `${model.G[gi].short} — ${CELL_WORD[s]}` })),
      st, stCls: cx('cfl-ls-st', e.fail ? 'fail' : e.stale ? 'stale' : !e.used || !e.ok ? 'dimx' : ''), age: ago(e.upAt, now),
    };
  });
}

function logViews(model, cur, now, fits) {
  return model.recent.map((l) => ({ key: l.key, cls: cx('cfl-lg-row', cur === l && 'on'), age: ago(l.at, now), edge: cellName(model.edges, l.e.name, fits?.log[l.e.name]), full: l.e.name, kind: KIND_SHORT[l.r.kind] || l.r.kind, path: l.r.path,
    bytes: size(l), state: STATE_WORD[l.state], stCls: cx('cfl-lg-st', l.state === 'ok' ? '' : l.state === 'skip' ? 'dimx' : l.state) }));
}

function attnViews(model, cur, pin, now, fits) {
  const at = cur ? model.bad.indexOf(cur) : -1;
  const from = Math.max(0, Math.min(at < 0 ? 0 : at - 1, model.bad.length - ATTN_ROWS)); // 비추는 연결이 뒤에 있으면 그 줄이 보이게 창을 민다
  return model.bad.slice(from, from + ATTN_ROWS).map((l) => {
    const rest = ` · ${KIND_SHORT[l.r.kind] || l.r.kind} ${l.r.path}${l.unverified ? ' · 이름 미검증' : ''}`, full = l.e.name + rest;
    return {
    key: l.key, pinned: pin === l.key, cls: cx('cfl-at-row', l.state, cur === l && 'on'), lab: STATE_WORD[l.state], labCls: cx('cfl-at-lab', l.state),
    what: shortName(model.edges, l.e.name, fits?.attn[full]) + rest, full, nameLen: Array.from(l.e.name).length, grp: model.G[l.r.g].name,
    detail: l.state === 'fail'
      ? [`마지막 실패 ${ago(l.failAt, now)}`, `마지막 성공 ${ago(l.okAt, now)}`, l.failCount ? `실패 누적 ${fmt(l.failCount)}회` : '', `사유 ${l.reason || '모름'}`].filter(Boolean).join(' · ')
      : `마지막 성공 ${ago(l.okAt, now)} · 주기 ${spanText(l.periodMs)} · 한도 ${spanText(l.boundMs)}`,
    };
  });
}

/**
 * @param {object} p { model, geom, play, nowPlay(currentOf 결과), items, now, lost, reduce, autoOn, blocked, twoCol, narrowText, fits(칸에 안 들어가는 이름 — boardFit measureNames) }
 */
export function boardView(p) {
  const { model, geom, play, nowPlay, items, now, lost, reduce, autoOn, blocked, twoCol, narrowText, fits } = p;
  const { cur, at, pinned } = nowPlay;
  const bad = !!cur && isBad(cur.state);
  const noLinks = model.links.length === 0;
  const motionOn = autoOn && !!geom && !!cur;
  const age = model.since != null ? Math.max(0, now - model.since) : null;
  // ‘기록을 시작한 지 얼마 안 됨’ 은 응답의 값으로 가른다(기록 시작 뒤 낡음 바닥을 아직 못 넘김).
  const young = age != null && model.staleMinMs != null && age <= model.staleMinMs;
  const emptyLong = noLinks && model.edges.length > 0 && age != null && model.staleMinMs != null && age > model.staleMinMs;
  const regLost = model.registryUnreadable && model.edges.length > 0;
  const span = since(model.since, now);

  const sp = spotlight(geom, cur);
  const trail = geom ? trailOf(play, model, nowPlay, geom.nar ? 1 : 5) : [];
  const pills = placePills(geom, trail.map((l, i) => ({ r: l.r, cur: i === 0, body: `${KIND_ARROW[l.r.kind] || ''} ${l.r.path}`,
    pre: i === 0 ? (l.state === 'fail' ? '✕ 실패 ' : l.state === 'stale' ? '낡음 ' : '') : '', preShort: i === 0 && l.state === 'fail' ? '✕ ' : '' })));

  let cmd = { text: '비출 연결이 없습니다', age: '', state: '', cls: '' };
  if (cur) {
    const mid = cur.state === 'fail' || !cur.bytes ? '' : `  ·  마지막 ${bytesText(cur.bytes)}`;
    cmd = {
      text: `${cur.r.side === 'collector' ? '중앙이 호출' : '엣지가 요청'}  ·  ${cur.r.method} ${routePath(cur.r)}${cur.r.up ? '  ←  ' : '  →  '}${cur.e.name}${mid}  ·  `,
      age: ago(cur.at, now), // 1초마다 다시 적히는 칸이라 따로 둔다 — 화면 낭독기가 매초 읽지 않게(aria-live 밖)
      state: `${STATE_WORD[cur.state]}${cur.state === 'fail' ? ` ${cur.reason || ''}` : cur.state === 'stale' ? ` · 한도 ${spanText(cur.boundMs)}` : ''}`.trimEnd(),
      cls: bad ? cur.state : '',
    };
  }
  const playN = items.length, badN = model.badTop.length, recN = playN - badN;
  const autoNote = pinned
    ? (at < 0 ? '고른 연결에 고정 — 지금 차례에 없는 연결입니다 · ◀ ▶ 를 누르면 풉니다'
      // 회복된 연결은 확인 칸에 줄이 없다 — 누를 수 없는 줄을 누르라고 하지 않는다
      : `고른 연결에 고정 — ${model.bad.includes(cur) ? '같은 줄을 다시 누르거나 ' : ''}${blocked ? '' : '재생 · '}◀ ▶ 를 누르면 풉니다`)
    : reduce ? '움직임 줄이기 설정 — 자동으로 넘기지 않습니다 · ◀ ▶ 로 넘깁니다'
      : lost ? '조회 실패 — 자동 넘김을 멈췄습니다 · ◀ ▶ 로 직전 값을 봅니다'
        : play.paused ? '재생 멈춤 · 조회는 계속합니다' : '';
  const cmdRight = !playN && !pinned ? (noLinks ? '' : `작업 인출 연결 ${fmt(model.jobLinks)}개만 있어 비출 연결이 없습니다`)
    : `${at >= 0 ? `${at + 1} / ${playN} · ` : ''}${autoNote || `${at < 0 ? '' : model.badTop.includes(cur) ? '확인이 필요한 연결 — ' : '최근 통신 — '}확인이 필요한 연결 ${badN}개 + 최근 통신 ${recN}개를 차례로 비춥니다`}`;

  const attn = attnViews(model, cur, play.pin, now, fits);
  const more = model.bad.length - attn.length;
  const kMax = Math.max(1, ...model.kinds.map((k) => k.n));
  const reg = model.edges.filter((e) => e.registered).length;
  return {
    bad, motionOn, spot: sp, pills: pills.pills, dLead: pills.lead, color: cur ? SPOT_COLOR[cur.state] : SPOT_COLOR.ok,
    runs: motionOn && cur.state !== 'fail', runRev: !!cur?.r.up, even: play.tick % 2 === 0,
    sum: { ok: fmt(model.totals.ok), stale: fmt(model.totals.stale), fail: fmt(model.totals.fail), skip: fmt(model.totals.skip), noEdge: model.noEdge, hasStale: model.totals.stale > 0, hasFail: model.totals.fail > 0 },
    sinceText: `조회 ${ago(model.generatedAt, now)} · ${model.since ? `기록 시작 ${ago(model.since, now)}(중앙 시작)` : '기록 시작 시각 모름'}`,
    // 경과(age)는 1초마다 바뀐다 — 화면 낭독기가 매초 다시 읽지 않게 따로 준다(aria-live 밖)
    banner: lost ? { a: '최근 조회가 실패했습니다 — 아래는 직전 값(', age: ago(model.generatedAt, now), b: ' 조회)입니다. 다시 받아 올 때까지 자동 넘김을 멈춥니다.' }
      : regLost ? { a: '수집 서버 등록부를 읽지 못했습니다 — 아래 이름은 중앙이 받은 통신 기록에서 온 것이고, 등록 여부 · 비활성 여부는 알 수 없습니다. 기록이 없는 엣지는 목록에 없습니다.' }
        : emptyLong ? { a: `기록을 시작한 지 ${span}인데 엣지 통신 기록이 없습니다 — 기다려도 채워지지 않을 수 있습니다. 통신 점검에서 중앙 ↔ 엣지 통신을 확인하세요.` } : null,
    // 붙들어 둔 높이(boardFit holdHeights)를 다시 잴 때 — 이름 길이나 확인할 연결 수가 달라지면 옛 높이가 빈 자리로 남는다
    holdKey: `${model.edges.length}/${Math.max(0, ...model.edges.map((e) => Array.from(e.name).length))}/${model.bad.length}`,
    pauseLabel: blocked ? '자동 넘김 꺼짐' : autoOn ? '재생 멈춤' : '재생', noStep: playN === 0 && !pinned, // 고정 중이면 푸는 단추가 되어야 한다
    cards: cardViews(model, cur, now),
    ports: model.G.map((g) => ({ key: g.id, short: g.short, routes: g.routes, cls: cx('cfl-pt', cur && cur.r.g === g.i && 'on', cur && cur.r.g === g.i && badCls(cur.state)) })),
    rows: rowViews(model, cur, now, twoCol, fits),
    listHead: model.registryUnreadable ? { label: '수집 서버(엣지) · 등록 여부 모름', a: model.edges.length } : { label: '수집 서버(엣지) · 등록', a: reg, mid: ' · 등록부에 없음 ', b: model.edges.length - reg },
    listEmpty: model.registryUnreadable ? '등록부를 읽지 못했습니다 — 엣지 목록을 확인할 수 없습니다.' : '수집 서버(엣지)가 없습니다 — 등록부에도, 중앙이 받은 기록에도 이름이 없습니다.',
    cellsTitle: `묶음 순서: ${model.G.map((g) => g.short).join(' · ')}`,
    fanRule: !geom ? '흰 가닥 = 정상 연결(비례)' : geom.nar ? `흰 가닥 = 정상 연결(${geom.perL}개마다 하나)` : `흰 가닥 = 정상 연결(묶음 쪽 ${geom.perL} · 목록 쪽 ${geom.perR}개마다 하나)`,
    bundleRule: narrowText ? '다발 = 선언 경로' : '다발 = 묶음 쪽 선언 경로 · 목록 쪽 엣지 × 묶음',
    log: logViews(model, cur, now, fits),
    logEmpty: model.jobLinks ? `작업 인출 말고는 기록이 없습니다 — 작업 인출 연결 ${fmt(model.jobLinks)}개.` : '기록이 없습니다.',
    logFoot: model.recent.length ? `최신 ${model.recent.length} / ${fmt(model.dataLinks)}개 연결 · 작업 인출 연결 ${fmt(model.jobLinks)}개는 뺐습니다.` : '',
    attn,
    attnEmpty: noLinks ? '기록이 없어 판정할 연결이 없습니다.'
      : young ? `실패 · 낡음으로 판정된 연결이 없습니다. 기록을 시작한 지 ${span} — 주기가 긴 경로는 아직 오지 않았을 수 있습니다(기록 없음으로 보입니다).` : '실패 · 낡음으로 판정된 연결이 없습니다.',
    attnFoot: [more > 0 ? `외 ${more}건` : '', noLinks ? '' : `판정 안 함 ${fmt(model.totals.skip)}개(주기 미정 — 정상 · 낡음 어디에도 넣지 않음)`,
      model.unauth ? `인증 실패 묶음 마지막 ${ago(model.unauthAt, now)}(토큰 점검에서 대조)` : '',
      model.rejectsWithoutTime ? `시각 모르는 거부 ${fmt(model.rejectsWithoutTime)}건(선에 넣지 않음)` : '',
      model.shared.count ? `주소를 함께 쓰는 엣지 ${fmt(model.shared.edges)}곳의 중앙 호출 ${fmt(model.shared.count)}회(어느 엣지의 것인지 몰라 선에 넣지 않음)` : '',
      model.undeclared ? `라우터에 없는 경로의 기록 ${fmt(model.undeclared)}개` : ''].filter(Boolean).join(' · '),
    total: fmt(model.kinds.reduce((a, k) => a + k.n, 0)),
    outCap: noLinks ? '기록 시작 뒤 관측한 엣지 통신이 없습니다.' : '성공 + 실패 · 인증 실패 묶음 제외',
    kinds: model.kinds.map((k) => ({ key: k.label, label: k.label, n: fmt(k.n), pct: `${((k.n / kMax) * 100).toFixed(1)}%`, zero: !k.n, cls: cx('cfl-ou-row', cur && k.kinds.includes(cur.r.kind) && 'on') })),
    kindsAria: model.kinds.map((k) => `${k.label} ${fmt(k.n)}건`).join(' · '),
    cmd, cmdRight,
  };
}
