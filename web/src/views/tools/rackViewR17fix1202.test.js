// 랙 실장도 17회차(16회차 수정분 반증) 화면 수정의 회귀 — K17-1: 관리자도 받는 '원장이 바뀌는 중'(503 ledgerBusy · 일시)의 비용 줄이기.
//   ① 엑셀은 조회처럼 두 번 더 보낸다(첫 503 이 곧 실패였다) ② 첫 불러오기 화면이 '업그레이드 중 · 5분 후' 가 아니라 서버 사유를 보인다
//   ③ 전산실 조회는 앞 요청을 끊는다(서버는 끊긴 요청을 다시 읽지 않는다 — server/test/rackR17fix1202 K17-1).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as V from './rackView.js';
import { fetchJson, retryWaitMs } from '../../api.js';
import { busy503Body, persistent503Body, serviceDownKind } from '../../components/serviceDownText.js';
import { _resetPerfClient } from '../../perfClient.js';

const here = path.dirname(new URL(import.meta.url).pathname);
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const TOOL = strip(fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8'));
const BUSY = { ok: false, code: 'ledgerBusy', reason: '랙 원장이 바뀌는 중이라 한 시점의 화면을 맞추지 못했습니다 — 잠시 뒤 다시 시도하세요.' };
const httpErr = (status, body) => Object.assign(new Error(body?.reason || `-> ${status}`), { status, body });

describe('17회차 K17-1 ①: 엑셀 — 원장이 바뀌는 중이면 조회와 같은 간격으로 두 번 더', () => {
  it('두 번 503 ledgerBusy 뒤 성공 — 세 번 보내고 기다림은 조회 간격(300 · 600ms)', async () => {
    let n = 0; const waits = [];
    const got = await V.xlsxRetrying(async (p, nm) => { n += 1; if (n < 3) throw httpErr(503, BUSY); return `${p}|${nm}`; }, '/x', 'r.xlsx',
      { waitMs: retryWaitMs, sleep: async (ms) => { waits.push(ms); } });
    expect(got).toBe('/x|r.xlsx');
    expect(n).toBe(3);
    expect(waits).toEqual([retryWaitMs(0), retryWaitMs(1)]);
  });
  it('세 번 다 ledgerBusy 면 마지막 오류를 던진다(끝없이 보내지 않는다)', async () => {
    let n = 0;
    const e = await V.xlsxRetrying(async () => { n += 1; throw httpErr(503, BUSY); }, '/x', 'r', { waitMs: retryWaitMs, sleep: async () => {} }).catch((x) => x);
    expect(n).toBe(3);
    expect(e.body.code).toBe('ledgerBusy');
  });
  it('그 밖의 실패는 다시 보내지 않는다 — 지속 503 · 사유 없는 503 · 내보내기 동시 1건 · 404 · 403', async () => {
    for (const [status, body] of [[503, { ok: false, code: 'maskUnavailable', reason: '가림 재료' }], [503, { ok: false, code: 'ledgerBusy' }], [503, { ok: false, reason: '다른 내보내기 중' }], [429, { ok: false, reason: '바쁨' }], [404, { ok: false }], [403, { ok: false }]]) {
      let n = 0;
      await V.xlsxRetrying(async () => { n += 1; throw httpErr(status, body); }, '/x', 'r', { waitMs: retryWaitMs, sleep: async () => {} }).catch(() => {});
      expect(n, `${status} ${JSON.stringify(body)}`).toBe(1);
    }
  });
  it('화면 배선: 엑셀 단추가 이 도우미로 내려받는다(간격은 api.js retryWaitMs)', () => {
    expect(TOOL).toMatch(/xlsxRetrying\(downloadFile, `\/tools\/rack\/room\/\$\{encodeURIComponent\(view\.room\.id\)\}\/xlsx`/);
    expect(TOOL).toContain('{ waitMs: retryWaitMs }');
  });
});

describe('17회차 K17-1 ②: 원장이 바뀌는 중 503 은 업그레이드 안내가 아니다(재시도는 그대로)', () => {
  it('busy503Body — ledgerBusy + 사유만', () => {
    expect(busy503Body(BUSY)).toBe(true);
    expect(busy503Body({ code: 'ledgerBusy' })).toBe(false);          // 사유가 없으면 보일 글이 없다 — 예전 안내
    expect(busy503Body({ code: 'ledgerBusy', reason: '  ' })).toBe(false);
    expect(busy503Body({ code: 'other', reason: 'x' })).toBe(false);
    expect(busy503Body(null)).toBe(false);
    expect(persistent503Body(BUSY)).toBe(false);                      // 지속이 아니다 — 웹은 다시 보낸다
  });
  it('serviceDownKind: ledgerBusy 503 은 null(서버 사유를 그대로) · 다른 503 은 그대로 gateway', () => {
    expect(serviceDownKind(BUSY.reason, { status: 503, body: BUSY })).toBe(null);
    expect(serviceDownKind('x', { status: 503, body: { ok: false } })).toBe('gateway');
    expect(serviceDownKind('x', { status: 503, body: { code: 'ledgerBusy' } })).toBe('gateway');
    expect(serviceDownKind('x', { status: 502, body: BUSY })).toBe('gateway');   // 503 일 때만
  });
});

describe('17회차 K17-1 ③: 전산실 조회는 앞 요청을 끊는다', () => {
  const origFetch = globalThis.fetch;
  beforeEach(() => {
    _resetPerfClient();
    globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  });
  afterEach(() => { globalThis.fetch = origFetch; });
  it('fetchJson 은 호출자가 끊은 요청을 다시 보내지 않고 던진다(끊기가 재시도로 되살아나지 않는다)', async () => {
    let n = 0; const ac = new AbortController();
    globalThis.fetch = (url, init) => { n += 1; return new Promise((_, rej) => { init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')), { once: true }); }); };
    const p = fetchJson('/tools/rack/room/x', {}, ac.signal).catch((e) => e);
    await new Promise((r) => setTimeout(r, 5));
    ac.abort();
    const e = await p;
    expect(e.name).toBe('AbortError');
    await new Promise((r) => setTimeout(r, retryWaitMs(0) + 50));
    expect(n).toBe(1);
  });
  it('요청표(18회차 T18-2 — 행동): 새 요청이 앞 요청을 끊는다 · 늦은 응답은 latest 가 거짓 · 언마운트는 마지막 요청도 끊는다 · 컨트롤러가 없어도 순번은 돈다', () => {
    const rq = V.roomRequests();
    const a = rq.begin(); const b = rq.begin();
    expect(rq.aborted(a)).toBe(true); expect(a.signal.aborted).toBe(true);
    expect(rq.aborted(b)).toBe(false); expect(rq.latest(a)).toBe(false); expect(rq.latest(b)).toBe(true);
    const c = rq.begin();
    expect(rq.aborted(b)).toBe(true); expect(rq.latest(c)).toBe(true);
    rq.cancel();
    expect(rq.aborted(c)).toBe(true);
    const old = V.roomRequests(() => null);   // AbortController 없는 브라우저 — 끊지 못해도 늦은 응답 버리기는 그대로
    const x = old.begin(); const y = old.begin();
    expect(old.aborted(x)).toBe(false); expect(old.latest(x)).toBe(false); expect(old.latest(y)).toBe(true);
  });
  it('화면 배선: 조회는 요청표의 begin(빈 전산실보다 먼저) · 그 신호 · catch 첫머리에서 끊긴 요청 무시 · 언마운트 cancel', () => {
    const body = TOOL.slice(TOOL.indexOf('const loadRoom = useCallback'), TOOL.indexOf('useEffect(() => { loadTree(); }'));
    const at = body.indexOf('const t = rq.begin();');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(body.indexOf('if (!id)'));
    expect(body).toContain('fetchJson(`/tools/rack/room/${encodeURIComponent(id)}`, {}, t.signal)');
    const c = body.indexOf('} catch (e) {'); const ab = body.indexOf('if (rq.aborted(t)) return null;');
    expect(c).toBeGreaterThan(-1); expect(ab).toBeGreaterThan(c);
    expect(body.slice(c, ab).replace(/\s+/g, '')).toBe('}catch(e){');   // catch 첫 문장(17회차 변이 K04 · 18회차 W3)
    expect(TOOL).toContain('if (!roomReq.current) roomReq.current = roomRequests();');
    expect(TOOL).toContain('useEffect(() => () => { roomReq.current?.cancel(); }, []);');
    expect(TOOL).not.toMatch(/new AbortController\(\)/);   // 끊기는 요청표 하나에서만
  });
});

describe('17회차 F1: 못 읽은 표지 괄호 말 — 읽기 오류면 보존본을 말하지 않는다(Bareos 화면)', async () => {
  const { keptNote } = await import('../loadErrorText.js');
  it('표지 객체 · 따로 실린 불리언 · 손상', () => {
    expect(keptNote({ readError: true, reason: 'x' })).toMatch(/^읽기 오류 — 원본은 그대로 · 파일 권한 · 소유자 · 디스크 확인$/);
    expect(keptNote(null, true)).toMatch(/^읽기 오류/);
    expect(keptNote({ reason: 'JSON' })).toBe('손상본 보존');
    expect(keptNote(null)).toBe('손상본 보존');
    expect(keptNote(true)).toBe('손상본 보존');               // 불리언 표지만 오면(옛 서버) 예전 말
    expect(keptNote({ readError: 'yes' })).toBe('손상본 보존');   // 참 불리언만
  });
  it('화면 배선: Bareos 배너 열 줄이 서버가 실은 표지로 고른다', () => {
    const rd = (f) => fs.readFileSync(path.join(here, f), 'utf8');   // 원문 그대로(간이 주석 제거는 문자열 속 '/*' 에서 코드를 지운다 — server/test/_stripComments.js 머리말)
    expect(rd('BareosGroupsTab.jsx')).toContain('{keptNote(null, tree.groupsReadError)}');
    expect(rd('BareosGroupsTab.jsx')).toContain('{keptNote(null, tree.registryReadError)}');
    expect(rd('BareosLiveTab.jsx')).toContain('{keptNote(null, data.registryReadError)}');
    expect(rd('BareosBackupTool.jsx')).toContain('{keptNote(data.settingsLoadError)}');
    expect(rd('BareosBackupTool.jsx')).toContain('{keptNote(data.registryLoadError)}');
    expect(rd('BareosHealth.jsx')).toContain('{keptNote(null, d.loadReadError)}');
    expect(rd('BareosRehearsal.jsx').match(/\{keptNote\(null, d\.loadReadError\)\}/g)?.length).toBe(2);
    expect(rd('BareosSettings.jsx')).toContain('{keptNote(s.loadError)}');
    for (const f of ['BareosPolicyTab.jsx', 'BareosPoolsTab.jsx']) expect(rd(f)).toContain("{keptNote(null, data.loadReadError)}){data.loadReadError ? '' : ' — 다음 수집이 다시 채웁니다'}");
    for (const f of ['BareosGroupsTab.jsx', 'BareosLiveTab.jsx', 'BareosBackupTool.jsx', 'BareosHealth.jsx', 'BareosRehearsal.jsx', 'BareosSettings.jsx', 'BareosPolicyTab.jsx', 'BareosPoolsTab.jsx']) expect(rd(f), f).not.toContain('(손상본 보존');
  });
});

describe('18회차 U18-1: 내려받기 실패 문구에 마침표가 두 번 찍히지 않는다', async () => {
  const { downloadFailText } = await import('../downloadFailText.js');
  it('사유가 마침표로 끝나도 한 번 · 409 · 그 밖 상태 모두', () => {
    for (const [status, reason] of [[503, BUSY.reason], [404, '전산실을 찾지 못했습니다.'], [409, '다른 내보내기가 진행 중입니다.'], [500, '실패。']]) {
      const t = downloadFailText({ status, serverReason: reason });
      expect(t, t).not.toMatch(/[.。]\s*[.。]/);
      expect(t).toMatch(/\. 파일은 저장하지 않았습니다\.$/);
    }
    expect(downloadFailText({ status: 409 })).toContain('다른 내보내기가 진행 중입니다. 끝난 뒤 다시 시도하세요. 파일은');
  });
});

describe('18회차 F18-2 · F18-4: 못 읽음 배너 배선 — 서버 표지를 넘긴다(null 을 넘기면 늘 손상 갈래)', () => {
  const rd = (f) => fs.readFileSync(path.join(here, f), 'utf8');
  it('설정 › Bareos · 집중 모니터링 설치 · 배정 · Veeam 메일 · Bareos 요약 · 상세 · 정책 그룹 줄', () => {
    const page = rd('../BareosSettingsPage.jsx');
    expect(page).toContain('{keptNote(data.settingsLoadError)}');
    expect(page).toContain('{keptNote(data.registryLoadError)}');
    expect(rd('FocusMonAuditInstall.jsx')).toMatch(/\{ins\.settings\.errorRead \? '읽기 오류라 보존본은 없습니다/);
    expect(rd('../svcmon/AssignTab.jsx')).toMatch(/\{data\.loadError\.readError \? '읽기 오류라 원본은 그대로/);
    expect(rd('BackupSummaryAlert.jsx')).toContain('unreadFixText({ readError: alert.unreadableRead === true }');
    for (const f of ['BareosSummaryTool.jsx', 'BareosDetailTool.jsx']) expect(rd(f), f).toContain('{data.registryReadError ? keptNote(null, true) :');
    expect(rd('BareosPolicyTab.jsx')).toContain('{data.groupsReadError ? keptNote(null, true) :');
  });
});
