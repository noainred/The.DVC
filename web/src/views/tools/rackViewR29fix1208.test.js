// 랙 실장도 29회차 화면 축의 회귀.
//   R29W-1(그 전부터 — 사본 변이 · Chromium A/B 로 확인): 판 목록 창의 '되돌리기' 배선을 지워도 시험이 모두 통과했다 —
//          WM1 충돌 뒤 고른 판의 미리 보기 다시 읽기(점검 C14 `setDetailTick`) 삭제: 목록에는 새 판이 보이는데 미리 보기는 낡은 채로 다시 확인을 누를 수 있었다 ·
//          WM36 판을 고르면 사유 글 지우기 삭제. 이제 되돌리기 몸통은 rackView.js versionRestoreRun 하나이고 창과 같은 순서의 모형으로 **보이는 것**을 본다.
//   R29W-2(그 전부터 — R28M-1 과 같은 꼴): 되돌리기 확인 문구 'Ashburn 법인 의 … 판 #2 의 모습'(조사 앞 띄어쓰기). 판정은 restoreConfirmText.
//   R29M-1(28회차가 만든 것 — 화면 축 관찰 · 메인 판정): 엑셀 실패 글이 '…엑셀 내보내기 실패 — 내려받지 못했습니다 (HTTP 500) — …' 로 실패를 두 번 말했다.
//   R29M-2(그 전부터 — 화면 축 관찰 · 메인 판정): 되돌리기 충돌 글이 '…판 목록을 다시 불러온 뒤 고르세요. 판 목록을 다시 불러왔습니다.' 로 되풀이했다.
//   R29W-4(그 전부터 — 화면 축 관찰 · 메인 Chromium 400px 실측): 충돌 뒤 미리 보기가 '읽는 중' 으로 줄며 창이 맨 위로 튀고 맨 아래 사유 글은 화면 밖이었다(위 954 > 높이 900).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './rackView.js';
import { downloadFailText } from '../downloadFailText.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOL = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const gate = () => { let open; let fail; const p = new Promise((res, rej) => { open = res; fail = rej; }); return { p, open, fail }; };
const tick = () => new Promise((r) => { setTimeout(r, 0); });
const CONFLICT = '그 사이 이 법인의 랙 실장도가 바뀌었습니다 — 판 목록을 다시 불러온 뒤 고르세요.';   // 서버 rack/db.js restoreVersion 409 사유

/**
 * VersionsModal 의 상태 · effect 순서 그대로(RackTool.jsx — 아래 배선 시험이 그 줄을 고정한다).
 * 상세 effect 의존 [selVid, corpId, detailTick] · 사유 글 effect 의존 [selVid] — React 는 같은 값으로 바꾸면 effect 를 다시 돌리지 않는다.
 */
function modal() {
  const rq = V.roomRequests();
  const s = { selVid: null, detail: null, detailErr: '', confirm: false, tick: 0, msg: '', busy: false, list: { latestId: 9 } };
  const reqs = []; const posts = []; const reloads = []; const parent = [];
  const detailEffect = () => V.versionDetailRefresh(rq, s.selVid, {
    load: (signal) => { const g = gate(); reqs.push({ vid: s.selVid, signal, ...g }); return g.p; },
    setDetail: (d) => { s.detail = d; }, setDetailErr: (t) => { s.detailErr = t; }, setConfirm: (b) => { s.confirm = b; },
  });
  const setSelVid = (v) => { if (v === s.selVid) return; s.selVid = v; detailEffect(); s.msg = ''; };   // 두 effect 를 선언 순서대로
  const retryDetail = () => { s.tick += 1; detailEffect(); };
  const pickVersion = (vid) => {
    const a = V.versionPickAction(vid, s.selVid, !!s.detailErr, s.busy);   // 30회차 R30W-1 — 창과 같이 진행 중이면 고르지 않는다
    if (a === 'select') setSelVid(vid); else if (a === 'retry') retryDetail();
  };
  // 창의 load(): 받으면 목록 · 못 받으면 null(오류는 배너)
  const load = () => { const g = gate(); reloads.push(g); return g.p.then((r) => { s.list = r; return r; }, () => null); };
  const restore = () => V.versionRestoreRun({ corpId: 'kr', versionId: s.selVid, latestId: s.list?.latestId }, {
    post: (body) => { const g = gate(); posts.push({ body, ...g }); return g.p; }, reload: load,
    setBusy: (b) => { s.busy = b; }, setMsg: (t) => { s.msg = t; }, setConfirm: (b) => { s.confirm = b; },
    refreshDetail: retryDetail, clearPick: () => setSelVid(null),
    onRestored: (t, c) => { parent.push(['ok', t, c]); }, onFailed: (t, c) => { parent.push(['fail', t, c]); },
  });
  /** 창에 보이는 것: 오류 줄 · 읽는 중 · 상세 · 사유 글 · 확인 단계 · 진행 중 */
  const shown = () => [
    s.detailErr ? `오류:${s.detailErr}` : null,
    s.selVid != null && !s.detail && !s.detailErr ? '읽는 중' : null,
    s.detail ? `상세:${s.detail.v}` : null,
    s.msg ? `사유:${s.msg}` : null,
    s.confirm ? '확인' : null,
    s.busy ? '진행 중' : null,
  ].filter(Boolean);
  const last = () => reqs[reqs.length - 1];
  return { s, reqs, posts, reloads, parent, last, pickVersion, restore, shown, setConfirm: (b) => { s.confirm = b; } };
}
/** 판 3 을 골라 미리 보기를 받고 확인 단계까지 */
async function readyToRestore() {
  const m = modal();
  m.pickVersion(3); await tick(); m.last().open({ v: '3·옛 원장', readable: true }); await tick();
  m.setConfirm(true);
  expect(m.shown()).toEqual(['상세:3·옛 원장', '확인']);
  return m;
}

describe('R29W-1: 판 목록 창 되돌리기 — 보이는 것으로', () => {
  it('충돌: 확인을 끄고 · 목록을 다시 받고 · 고른 판의 미리 보기를 지금 원장 기준으로 다시 읽는다(낡은 미리 보기가 남지 않는다)', async () => {
    const m = await readyToRestore();
    const p = m.restore();
    expect(m.shown()).toContain('진행 중');
    expect(m.posts[0].body).toEqual({ op: 'version.restore', corpId: 'kr', versionId: 3, expectLatestId: 9 });
    m.posts[0].open({ ok: false, code: 'versionConflict', reason: CONFLICT, latestId: 10 }); await tick();
    expect(m.reloads.length).toBe(1);
    m.reloads[0].open({ latestId: 10 });
    expect(await p).toBe('conflict');
    await tick();
    expect(m.reqs.length).toBe(2);
    expect(m.reqs[1].vid).toBe(3);
    expect(m.shown()).toEqual(['읽는 중', `사유:${V.restoreConflictText()}`]);   // 낡은 미리 보기 · 확인 단계 · 진행 중 모두 사라졌다
    expect(m.parent).toEqual([['fail', CONFLICT, 'kr']]);   // 창을 닫았어도 부모가 알린다
    m.last().open({ v: '3·새 원장', readable: true }); await tick();
    expect(m.shown()).toEqual(['상세:3·새 원장', `사유:${V.restoreConflictText()}`]);
    expect(m.s.list.latestId).toBe(10);
  });
  it('충돌 + 목록을 다시 받지 못함: 서버 사유(다시 불러온 뒤 고르세요)가 남고 미리 보기는 그래도 다시 읽는다', async () => {
    const m = await readyToRestore();
    const p = m.restore();
    m.posts[0].open({ ok: false, code: 'versionConflict', reason: CONFLICT }); await tick();
    m.reloads[0].fail(new Error('HTTP 503'));
    expect(await p).toBe('conflict');
    await tick();
    expect(m.reqs.length).toBe(2);
    expect(m.shown()).toEqual(['읽는 중', `사유:${CONFLICT}`]);
  });
  it('충돌이 아닌 실패: 사유 글 · 부모 알림 — 목록 · 미리 보기는 다시 읽지 않는다', async () => {
    const m = await readyToRestore();
    const p = m.restore();
    m.posts[0].open({ ok: false, code: 'versionUnreadable', reason: '이 판을 읽지 못했습니다(손상).' });
    expect(await p).toBe('failed');
    await tick();
    expect(m.reloads.length).toBe(0);
    expect(m.reqs.length).toBe(1);
    expect(m.shown()).toEqual(['상세:3·옛 원장', '사유:이 판을 읽지 못했습니다(손상).', '확인']);
    expect(m.parent).toEqual([['fail', '이 판을 읽지 못했습니다(손상).', 'kr']]);
    const m2 = await readyToRestore();
    const p2 = m2.restore();
    m2.posts[0].open({ ok: false });
    await p2;
    expect(m2.s.msg).toBe('되돌리지 못했습니다.');
  });
  it('요청이 던진 거절(HTTP 403 — postJson 의 HttpError): 서버 사유만 · 다시 읽지 않는다 · 확인 단계 그대로 — 진행 중은 풀린다(59회차 R59W-1)', async () => {
    const m = await readyToRestore();
    const p = m.restore();
    m.posts[0].fail(Object.assign(new Error('이 법인을 쓸 수 없습니다.'), { status: 403, serverReason: '이 법인을 쓸 수 없습니다.', body: { ok: false, reason: '이 법인을 쓸 수 없습니다.' } }));   // httpFail 과 같은 모양(메시지 = 사유)
    expect(await p).toBe('error');
    await tick();
    expect(m.reloads.length).toBe(0);
    expect(m.s.msg).toBe('이 법인을 쓸 수 없습니다.');
    expect(m.s.confirm).toBe(true);
    expect(m.s.busy).toBe(false);
    expect(m.parent).toEqual([['fail', '이 법인을 쓸 수 없습니다.', 'kr']]);
  });
  it('요청이 결과 모름으로 던지면(502 · 끊김 · 상태 없음): 서버 사유 · 없으면 메시지 · 그것도 없으면 기본 글 — 진행 중은 풀린다', async () => {
    for (const [err, want] of [[Object.assign(new Error('게이트웨이 오류'), { status: 502, serverReason: '게이트웨이 오류' }), '게이트웨이 오류'], [Object.assign(new Error('끊김'), { serverReason: '서버 사유' }), '서버 사유'], [new Error('끊김'), '끊김'], [{}, '되돌리지 못했습니다.']]) {
      const m = await readyToRestore();
      const p = m.restore();
      m.posts[0].fail(err); await tick();
      expect(m.reloads.length).toBe(1);   // 58회차 R58W-1: 던짐(결과 모름)도 목록을 다시 읽는다 — 서버는 되돌렸을 수 있다
      m.reloads[0].open({ latestId: 11 });
      expect(await p).toBe('error');
      expect(m.s.msg).toBe(V.restoreUnknownText(want));   // 58회차: 결과 모름 글(사유는 그대로 앞에)
      expect(m.s.confirm).toBe(false);                    // 58회차: 충돌 갈래처럼 확인을 끄고 미리 보기를 다시 읽는다
      expect(m.s.busy).toBe(false);
      expect(m.parent).toEqual([['fail', want, 'kr']]);
    }
  });
  it('성공: 목록을 다시 받고 고른 판을 풀고(상세 · 확인 사라짐) 부모에 알린다', async () => {
    const m = await readyToRestore();
    const p = m.restore();
    m.posts[0].open({ ok: true, restoredFrom: 3, latestId: 11 }); await tick();
    expect(m.reloads.length).toBe(1);
    m.reloads[0].open({ latestId: 11 });
    expect(await p).toBe('ok');
    expect(m.s.selVid).toBe(null);
    expect(m.shown()).toEqual([]);
    expect(m.parent).toEqual([['ok', '판 #3 상태로 되돌렸습니다(되돌린 결과는 새 판 #11 — 다시 되돌릴 수 있습니다).', 'kr']]);
  });
  it('다른 판을 고르면 앞 되돌리기의 사유 글이 지워진다 — 같은 판을 다시 눌러(읽은 판) 고르기가 바뀌지 않으면 남는다', async () => {
    const m = await readyToRestore();
    const p = m.restore();
    m.posts[0].open({ ok: false, code: 'x', reason: '실패 사유' }); await p;
    m.pickVersion(3); await tick();
    expect(m.s.msg).toBe('실패 사유');
    m.pickVersion(4);
    expect(m.s.msg).toBe('');
    expect(m.shown()).toEqual(['읽는 중']);
  });
  it('화면 배선: 되돌리기는 versionRestoreRun 하나 — 미리 보기 다시 읽기는 retryDetail(detailTick) · 판을 고르면 사유 글을 지운다', () => {
    const body = TOOL.slice(TOOL.indexOf('function VersionsModal('), TOOL.indexOf('const versions = list?.versions || [];', TOOL.indexOf('function VersionsModal(')));
    expect(body).toMatch(/const restore = async \(\) => \{\s*await versionRestoreRun\(\{ corpId, versionId: selVid, latestId: Number\.isInteger\(detail\?\.restoreBase\) \? detail\.restoreBase : null, types: typeof detail\?\.restoreTypes === 'string' \? detail\.restoreTypes : undefined \}, \{\s*post: postOp, reload: load,[^\n]*\s*setBusy, setMsg, setConfirm, refreshDetail: retryDetail, clearPick: \(\) => setSelVid\(null\),\s*onRestored: \(text, c, changed\) => onRestored\(text, c, self\.current, changed\), onFailed: \(why, c, unknown\) => onFailed\?\.\(why, c, alive\.current, self\.current, unknown\),\s*\}\);\s*\};/);   // 49회차 R49W-3 · 50회차 R50W-2(대조 번호는 미리 보기와 같은 시점의 restoreBase): 시작한 창이 살아 있는가를 함께 · 57회차 R57W-1: 이 창의 표지도
    expect(body).toContain("const retryDetail = () => setDetailTick((x) => x + 1);");
    expect(body).toContain('}, [selVid, corpId, detailTick]);');
    expect(body).toContain("useEffect(() => { setMsg(''); }, [selVid]);");
    // 49회차 R49W-3 ②: 목록 읽기는 순번표를 지난다(rackView.js versionsListLoad — 늦게 온 앞 응답은 그리지 않는다 · 행동은 rackViewR49fix1220)
    expect(body).toContain("const load = useCallback(() => versionsListLoad(listReq.current, () => fetchJson('/tools/rack/versions', { corp: corpId }), { setList, setErr }), [corpId]);");
    expect(body).not.toMatch(/postJson\('\/tools\/rack\/op', \{ op: 'version\.restore'/);   // 몸통을 창에 다시 쓰지 않는다
    expect(body).not.toMatch(/postJson\(/);   // 47회차 R47W-1: 창은 원장에 직접 보내지 않는다 — 부모의 쓰기 추적표(postOp)로
    expect(TOOL).toContain('{...lockedButtonProps(busy, restore, ');   // 31회차 R31W-1: 누름 무시 잠금으로(초점이 남게 — rackViewR31fix1208) · 32회차: 모양도 같은 도우미
  });
});

describe('R29M-2: 되돌리기 충돌 글 — 같은 말을 되풀이하지 않는다', () => {
  it('restoreConflictText', () => {
    const t = V.restoreConflictText();
    expect(t.match(/다시 불러/g)).toHaveLength(1);
    expect(t).toContain('되돌리지 않았습니다');
    expect(t).not.toContain('`');
  });
});

describe('R29W-2: 되돌리기 확인 문구 — 조사 앞 띄어쓰기 없음 · 이름 없으면 이 법인', () => {
  it('restoreConfirmText', () => {
    expect(V.restoreConfirmText('Ashburn 법인', 2, true).startsWith('‘Ashburn 법인’의 랙 실장도 전체가 판 #2의 모습으로 바뀝니다.')).toBe(true);
    expect(V.restoreConfirmText('  ', 2, true).startsWith('이 법인의 랙 실장도 전체가')).toBe(true);
    expect(V.restoreConfirmText(undefined, 2, false).startsWith('이 법인의 랙 실장도 전체가')).toBe(true);
    for (const t of [V.restoreConfirmText('X', 7, true), V.restoreConfirmText('X', 7, false)]) expect(t).not.toMatch(/ 의 /);
  });
});

describe('R29M-1: 엑셀 실패 글 — 실패를 한 번만 말한다(대상 + 내려받기 실패 글이 한 문장)', () => {
  const t = V.xlsxTarget({ site: { name: '서울' }, room: { id: 'r', name: '전산실 A' } });
  it('내려받기 실패 글의 갈래마다(500 · 409 · 403 · 상태 없음)', () => {
    const cases = [
      { status: 500, serverReason: '엑셀을 만들지 못했습니다 — 시간 초과.' },
      { status: 409, serverReason: '다른 내보내기가 진행 중입니다.' },
      { status: 403 },
      { message: '끊김' },
    ];
    for (const e of cases) {
      const n = V.xlsxFailNotice(t, downloadFailText(e));
      expect(n.startsWith('‘서울 › 전산실 A’ 엑셀을 내려받지 못했습니다'), n).toBe(true);
      expect(n, n).not.toMatch(/실패 —/);
    }
  });
  it('다른 꼴의 글 · 대상 이름 없음', () => {
    expect(V.xlsxFailNotice(t, '알 수 없는 오류')).toBe('‘서울 › 전산실 A’ 엑셀 내보내기 실패 — 알 수 없는 오류');
    expect(V.xlsxFailNotice(null, '내려받지 못했습니다 — x.')).toBe('전산실 엑셀을 내려받지 못했습니다 — x.');
  });
});

describe('R29W-4: 창의 사유 글 — 오른쪽 칸 맨 위(미리 보기가 다시 그려져도 밀리지 않는다) · 바뀌면 보이는 곳으로', () => {
  it('화면 배선', () => {
    const body = TOOL.slice(TOOL.indexOf('function VersionsModal('), TOOL.indexOf('\nexport default function RackTool('));
    expect(body).toContain("useEffect(() => { if (!msg) return; const el = msgRef.current; el?.focus?.({ preventScroll: true }); el?.scrollIntoView?.({ block: 'nearest' }); }, [msg]);");   // 30회차 R30W-2 — 초점도
    expect(body.match(/\{msg \? <div ref=\{msgRef\} role="alert"/g)).toHaveLength(1);
    const col = body.indexOf("<div data-focus-rescue=\"\" style={{ flex: '2 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>");
    const m = body.indexOf('{msg ? <div ref={msgRef}');
    expect(col).toBeGreaterThan(0);
    expect(body.slice(col, m)).not.toMatch(/\{(detailErr|detail|selVid)/);   // 칸의 첫 줄 — 상세 · 오류 · 읽는 중보다 위
    expect(body.match(/\{msg \?/g)).toHaveLength(1);   // 아래에 또 두지 않는다
  });
});
