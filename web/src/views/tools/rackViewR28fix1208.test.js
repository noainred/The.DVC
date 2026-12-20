// 랙 실장도 28회차 화면 축의 회귀.
//   R28W-2(27회차가 만든 시험 공백 — 사본 변이로 확인): 판 목록 창의 상세 effect 배선(받으면 상세 · 못 받으면 오류 글 · 다시 읽을 때 앞 오류 지우기)을 지워도
//          27회차 시험(글자 고정)이 모두 통과했다 — WV5 onData 무시 · WV6 onErr 무시 · WV7 다시 읽을 때 오류 안 지움. 이제 effect 몸통은 rackView.js versionDetailRefresh 하나이고
//          창과 같은 순서(고르기 → effect · 다시 시도 → detailTick → effect)로 부르는 모형으로 **보이는 것**(오류 줄 · 읽는 중 · 상세)을 본다.
//   R28W-1(재현 — 그 전부터): 엑셀 내보내기 실패 글에 대상 이름이 없어 다른 전산실 · 법인으로 옮긴 뒤 뜨면 지금 화면이 실패한 것처럼 읽혔고, 다른 전산실 단추도 '내보내는 중…' 이었다.
//          판정은 rackView.js xlsxTarget · xlsxButtonText · xlsxFailNotice.
//   R28M-1(화면 확인 중 메인이 찾음 — 그 전부터): 데이터센터가 없는 법인 안내가 '폴란드 법인 에 등록된…'(조사 앞 띄어쓰기) · 이름 없으면 ' 에 등록된…'. 판정은 emptyCorpText.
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

/** VersionsModal 의 상태 · effect 순서 그대로(RackTool.jsx — 아래 배선 시험이 그 줄을 고정한다). */
function modal() {
  const rq = V.roomRequests();
  const s = { selVid: null, detail: null, detailErr: '', confirm: false, tick: 0 };
  const reqs = [];
  const effect = () => V.versionDetailRefresh(rq, s.selVid, {
    load: (signal) => { const g = gate(); reqs.push({ vid: s.selVid, signal, ...g }); return g.p; },
    setDetail: (d) => { s.detail = d; }, setDetailErr: (t) => { s.detailErr = t; }, setConfirm: (b) => { s.confirm = b; },
  });
  const retryDetail = () => { s.tick += 1; effect(); };   // detailTick 이 effect 의존
  const pickVersion = (vid) => {
    const a = V.versionPickAction(vid, s.selVid, !!s.detailErr);
    if (a === 'select') { s.selVid = vid; effect(); } else if (a === 'retry') retryDetail();
  };
  /** 창에 보이는 것(RackTool.jsx 의 분기와 같다): 오류 줄 · 읽는 중 · 상세 — 둘 이상이 함께 보일 수 있다 */
  const shown = () => [
    s.detailErr ? `오류:${s.detailErr}` : null,
    s.selVid != null && !s.detail && !s.detailErr ? '읽는 중' : null,
    s.detail ? `상세:${s.detail.v}` : null,
  ].filter(Boolean);
  const last = () => reqs[reqs.length - 1];   // 요청은 다음 마이크로태스크에 나간다(versionDetailLoad) — 부르는 쪽이 tick() 뒤에 본다
  return { s, reqs, last, pickVersion, retryDetail, shown, rq, setConfirm: (b) => { s.confirm = b; } };
}
const fail503 = () => Object.assign(new Error('원장 쓰기가 잦아 잠시 뒤 다시 시도하세요.'), { status: 503, serverReason: '원장 쓰기가 잦아 잠시 뒤 다시 시도하세요.' });   // 59회차: api.js httpFail 과 같은 모양(메시지 = 사유)

describe('R28W-2: 판 목록 창 — 받으면 상세 · 못 받으면 오류 글 · 다시 읽을 때 앞 오류와 상세를 지운다(보이는 것으로)', () => {
  it('고르면 읽는 중 → 받으면 상세만', async () => {
    const m = modal();
    m.pickVersion(3);
    expect(m.shown()).toEqual(['읽는 중']);
    await tick();
    m.last().open({ v: 3, readable: true });
    await tick();
    expect(m.shown()).toEqual(['상세:3']);
  });
  it('실패하면 오류 글(서버 사유)만 — 읽는 중이 끝없이 남지 않는다', async () => {
    const m = modal();
    m.pickVersion(3); await tick();
    m.last().fail(fail503());
    await tick();
    expect(m.shown()).toEqual(['오류:원장 쓰기가 잦아 잠시 뒤 다시 시도하세요.']);
    m.pickVersion(4); await tick(); m.last().fail(new Error('끊김'));
    await tick();
    expect(m.shown()).toEqual(['오류:끊김']);
    m.pickVersion(5); await tick(); m.last().fail({});
    await tick();
    expect(m.shown()).toEqual(['오류:판을 읽지 못했습니다.']);
  });
  it('실패 뒤 다시 시도(같은 판 다시 누르기 · 단추) — 누르는 즉시 오류가 지워지고 받으면 상세만', async () => {
    for (const how of ['같은 판', '단추']) {
      const m = modal();
      m.pickVersion(3); await tick(); m.last().fail(fail503()); await tick();
      if (how === '같은 판') m.pickVersion(3); else m.retryDetail();
      expect(m.shown(), how).toEqual(['읽는 중']);   // 누르는 즉시(응답 전) 오류가 지워진다
      await tick();
      expect(m.reqs.length, how).toBe(2);
      m.last().open({ v: 3, readable: true }); await tick();
      expect(m.shown(), how).toEqual(['상세:3']);
    }
  });
  it('한 판이 실패한 뒤 다른 판을 고르면 앞 판의 오류가 새 판 위에 남지 않는다', async () => {
    const m = modal();
    m.pickVersion(4); await tick(); m.last().fail(fail503()); await tick();
    m.pickVersion(5);
    expect(m.shown()).toEqual(['읽는 중']);
    await tick();
    m.last().open({ v: 5, readable: true }); await tick();
    expect(m.shown()).toEqual(['상세:5']);
  });
  it('다른 판을 고르면 앞 상세 · 되돌리기 확인을 지운다 · 앞 판의 늦은 응답(성공 · 실패)은 그리지 않는다', async () => {
    const m = modal();
    m.pickVersion(3); await tick(); m.last().open({ v: 3 }); await tick();
    m.setConfirm(true);
    m.pickVersion(4); await tick(); const r4 = m.last();
    m.pickVersion(5); await tick(); const r5 = m.last();
    expect(m.s.confirm).toBe(false);
    expect(m.shown()).toEqual(['읽는 중']);
    expect(r4.signal?.aborted).toBe(true);
    r4.fail(new Error('늦은 실패')); r5.open({ v: 5 }); await tick();
    expect(m.shown()).toEqual(['상세:5']);
  });
  it('읽은 판을 다시 누르면 요청을 다시 보내지 않는다 · 읽는 중인 판도', async () => {
    const m = modal();
    m.pickVersion(3);
    m.pickVersion(3);
    await tick();
    expect(m.reqs.length).toBe(1);
    m.last().open({ v: 3 }); await tick();
    m.pickVersion(3); await tick();
    expect(m.reqs.length).toBe(1);
    expect(m.shown()).toEqual(['상세:3']);
  });
  it('화면 배선: 상세 effect 는 versionDetailRefresh 하나 — 창의 setter 를 그대로 넘긴다(effect 안에 따로 지우기 · 그리기를 두지 않는다)', () => {
    const body = TOOL.slice(TOOL.indexOf('function VersionsModal('), TOOL.indexOf('const restore = async () => {', TOOL.indexOf('function VersionsModal(')));
    expect(body).toMatch(/useEffect\(\(\) => \{\s*versionDetailRefresh\(detailReq\.current, selVid, \{\s*load: \(signal\) => fetchJson\(`\/tools\/rack\/versions\/\$\{selVid\}`, \{ corp: corpId \}, signal\),\s*setDetail, setDetailErr, setConfirm,\s*\}\);\s*\}, \[selVid, corpId, detailTick\]\);/);
    expect(body).not.toMatch(/versionDetailLoad\(/);
    // 창의 표시 분기 — 모형 shown() 과 같아야 한다
    const all = TOOL.slice(TOOL.indexOf('function VersionsModal('), TOOL.indexOf('\nfunction ', TOOL.indexOf('function VersionsModal(') + 10));
    expect(all).toContain('{detailErr ? (');
    expect(all).toContain('{selVid != null && !detail && !detailErr ? <Loading label="판" /> : null}');
  });
});

describe('R28W-1: 엑셀 내보내기 — 누른 때의 대상(데이터센터 › 전산실)을 실패 글 · 단추에 밝힌다', () => {
  const view = { site: { name: 'Ashburn 본센터' }, room: { id: 'r-b', name: '2층 전산실 B' } };
  it('xlsxTarget — 누른 때의 이름 · 빈 이름 · 전산실 없음', () => {
    expect(V.xlsxTarget(view)).toEqual({ roomId: 'r-b', name: 'Ashburn 본센터 › 2층 전산실 B' });
    expect(V.xlsxTarget({ room: { id: 'r1', name: '  ' }, site: { name: '' } })).toEqual({ roomId: 'r1', name: '전산실' });
    expect(V.xlsxTarget({ room: { id: 'r1', name: 'R1' } })).toEqual({ roomId: 'r1', name: 'R1' });
    expect(V.xlsxTarget(null)).toBe(null);
    expect(V.xlsxTarget({ room: {} })).toBe(null);
  });
  it('xlsxButtonText — 쉬는 중 · 이 전산실 · 다른 전산실', () => {
    const t = V.xlsxTarget(view);
    expect(V.xlsxButtonText(null, 'r-b')).toBe('엑셀 내보내기');
    expect(V.xlsxButtonText(t, 'r-b')).toBe('내보내는 중…');
    expect(V.xlsxButtonText(t, 'r-a')).toBe('다른 전산실 내보내는 중…');
    expect(V.xlsxButtonText(t, undefined)).toBe('다른 전산실 내보내는 중…');
  });
  it('xlsxFailNotice — 대상 이름을 앞에 · 서버 사유는 그대로 · 백틱 없음', () => {
    const t = V.xlsxTarget(view);
    const why = downloadFailText({ status: 500, serverReason: '엑셀을 만들지 못했습니다 — 엑셀 생성이 300초 안에 끝나지 않아 멈췄습니다.' });
    const n = V.xlsxFailNotice(t, why);
    expect(n.startsWith('‘Ashburn 본센터 › 2층 전산실 B’ 엑셀을 내려받지 못했습니다 (HTTP 500) — ')).toBe(true);   // 29회차 R29M-1 — 실패를 한 번만 말한다
    expect(n).toContain('300초 안에 끝나지 않아 멈췄습니다');
    expect(n).not.toContain('`');
  });
  it('화면 배선: 누른 때 대상을 잡아 그 전산실로 요청 · 실패 글에 그 이름 · 단추는 지금 전산실과 견준다 · 끝나면 풀린다', () => {
    const body = TOOL.slice(TOOL.indexOf('const exportXlsx = async () => {'), TOOL.indexOf('};', TOOL.indexOf('finally { setExporting(null); }')));
    expect(body).toMatch(/const job = xlsxTarget\(view\);[^\n]*\n\s*if \(exporting \|\| !job\) return;\s*setExporting\(job\);/);
    expect(body).toContain('encodeURIComponent(job.roomId)');
    expect(body).not.toContain('view.room');   // 기다리는 사이 화면이 바뀌어도 누른 대상 그대로
    expect(body).toContain("catch (e) { say('err', xlsxFailNotice(job, downloadFailText(e)), { xlsxRoom: job.roomId }); }");   // 42회차 R42W-1: 실패 알림에 대상 표식
    expect(body).toContain('finally { setExporting(null); }');
    expect(TOOL).toContain('{...lockedButtonProps(!!exporting, exportXlsx, btn)}');   // 31회차 R31W-1: disabled 대신 초점이 남는 잠금(rackViewR31fix1208) · 32회차: 모양도 같은 도우미(rackFocus1208)
    expect(TOOL).toContain('{xlsxButtonText(exporting, view.room?.id)}');
    expect(TOOL).toContain('const [exporting, setExporting] = useState(null);');
  });
});

describe('R28M-1: 데이터센터가 없는 법인 안내 — 조사 앞 띄어쓰기 없음 · 이름 없으면 이 법인', () => {
  it('emptyCorpText', () => {
    expect(V.emptyCorpText('폴란드 법인')).toBe('‘폴란드 법인’에 등록된 데이터센터가 없습니다.');
    expect(V.emptyCorpText('  ')).toBe('이 법인에 등록된 데이터센터가 없습니다.');
    expect(V.emptyCorpText(undefined)).toBe('이 법인에 등록된 데이터센터가 없습니다.');
    expect(V.emptyCorpText('X')).not.toMatch(/ 에 /);
  });
  it('화면 배선', () => {
    expect(TOOL).toContain("{!sites.length ? emptyCorpText(corp?.name) : '이 데이터센터에 전산실이 없습니다.'}");
    expect(TOOL).not.toMatch(/ 에 등록된 데이터센터가 없습니다/);
  });
});
