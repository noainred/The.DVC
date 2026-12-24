// 키볼트 › 가져오기의 글과 판정(importView.js) — 시안 Import.dc.html 의 글 · 서버의 열 목록과 같은가.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import * as I from './importView.js';

const mock = fs.readFileSync(new URL('../../../../docs/design/key-vault/Import.dc.html', import.meta.url), 'utf8').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
const flat = (x) => x.replace(/\*\*/g, '').replace(/\s+/g, ' ');
const P = { counts: { new: 366, same: 18, confirm: 2, skip: 22 }, kinds: [{ key: 'bm-linux', name: '베어메탈 Linux', n: 204 }, { key: '', name: '', n: 2 }], rows: [{ line: 2, verdict: 'confirm' }, { line: 3, verdict: 'confirm' }, { line: 4, verdict: 'skip', corpName: '독일', kindName: 'iDRAC', scope: 'target', name: '=cmd', group: '', auth: 'password', who: 'root', value: { state: 'number' }, reason: 'Excel 숫자 칸, 받지 않습니다' }] };

/* 컨펌한 시안의 글과 **다르게** 쓴 곳(동작이 달라 원래 글이 사실이 아니게 된 세 줄) — 시안 파일은 고치지 않고 여기 적어 재컨펌을 받는다. [시안의 글, 화면의 글] */
const CHANGED = [
  ['비우면 target 칸이 있으면 target, 없으면 all 입니다.', '비우면 target 칸이 있으면 target, 없으면 all 입니다. group 칸만 적었으면 비울 수 없습니다.'],
  ['여러 대상에 걸리는 계정(구분 전체 · 묶음)은 한 대에', '여러 대상에 걸리는 계정(구분 전체 · 묶음 · 도메인 계정 · 같은 계정을 쓰는 네트워크 장비)은 한 대에'],
  ['자르지 않고 ‘앞뒤 공백’ 으로 표시해 사람이 고르게 합니다.', '비밀번호는 자르지 않고 ‘앞뒤 공백’ 으로 표시해 사람이 고르게 합니다. 토큰의 앞뒤 공백은 떼고 넣습니다. 칸 안에 줄바꿈이 있으면 그 행은 건너뜁니다.'],
];
const asMock = (x) => CHANGED.reduce((a, [from, to]) => a.split(to).join(from), x);
describe('가져오기 — 시안의 글', () => {
  it('다르게 쓴 글은 적어 둔 것뿐이다(시안에 원래 글이 있고, 화면에 바뀐 글이 있다)', () => { const ours = flat([...I.COLUMN_HELP.flat(), ...I.CHANGES.flat(), ...I.TEST_RULES].join(' | ')); for (const [from, to] of CHANGED) { expect(mock).toContain(from); expect(mock).not.toContain(to); expect(ours).toContain(to); } });
  it('단계 · 열 설명 · 지나는 길 · 바꾸는 경우 · 시험 규칙이 시안에 그대로 있다', () => {
    for (const x of [...I.STEPS.flat(), ...I.COLUMN_HELP.flat(), ...I.PATHS, ...I.CHANGES.flat(), ...I.TEST_RULES]) expect(mock).toContain(asMock(flat(x)));
  });
  it('열 이름 · 한글 머리글이 서버의 목록과 같다', async () => {
    const { COLUMNS } = await import('../../../../server/src/keyvault/importFile.js'); expect(I.COLUMN_HELP.map((x) => [x[0], x[1]])).toEqual(COLUMNS.map((x) => [x[0], x[1]])); expect(I.SAMPLE.split('\n')[0]).toBe(COLUMNS.map((x) => x[0]).join(','));
  });
  it('백틱이 없다(강조 해석기가 푸는 것은 별 두 개뿐이다)', () => { expect(JSON.stringify([I.COLUMN_HELP, I.PATHS, I.CHANGES, I.TEST_RULES])).not.toContain('`'); });
});
describe('가져오기 — 표의 글', () => {
  it('값 칸은 있는지와 모양만', () => {
    expect(I.valueText({ state: 'given' })).toBe('있음'); expect(I.valueText({ state: 'given', key: 'pl-collect-2026' })).toBe('키 ‘pl-collect-2026’'); expect(I.valueText({ state: 'given', expires: '2027-03-01' })).toBe('있음 · 만료 2027-03-01'); expect(I.valueText({ state: 'given', spaces: true })).toBe('있음 · 앞뒤 공백'); expect(I.valueText({ state: 'number' })).toBe('숫자 칸'); expect(I.valueText({ state: 'none' })).toBe('없음'); expect(I.valueText(null)).toBe('—');
  });
  it('범위 — 여러 대상 행에만 대수', () => { expect(I.scopeText({ scope: 'all', n: 61 })).toEqual(['구분 전체', '61대']); expect(I.scopeText({ scope: 'group', group: '대역 A', n: 65 })).toEqual(['묶음 ‘대역 A’', '65대']); expect(I.scopeText({ scope: 'target', name: 'pl-1', n: 1 })).toEqual(['pl-1', '']); expect(I.scopeText({ scope: 'all', n: null })).toEqual(['구분 전체', '']); });
  it('합 · 적용 문장 · 적용 건수', () => {
    expect(I.sumText(P)).toBe('합 3행 · 구분별: 베어메탈 Linux 204 · 구분 모름 2'); expect(I.applyText({ ...P, counts: { new: 366, same: 18, confirm: 6, skip: 22 } })).toBe('새로 넣음 366건을 키볼트에 저장합니다. 건너뜀 22건 · 그대로 18건은 바뀌지 않습니다. 확인 필요 6건은 체크한 것만 들어갑니다.');
    expect([I.applyCount(P, new Set()), I.applyCount(P, new Set([2, 4])), I.applyCount(null, new Set())]).toEqual([366, 367, 0]);
  });
  it('건너뛴 행 CSV — 수식 가드 · 값 없음 · 쉼표가 든 사유', () => { const x = I.skippedCsv(P); expect(x.startsWith('\ufeff행,법인')).toBe(true); expect(x).toContain("'=cmd"); expect(x).toContain('"Excel 숫자 칸, 받지 않습니다"'); expect(x.trim().split('\r\n')).toHaveLength(2); });
  it('파일 — 옛 엑셀 · 다른 형식 · 큰 파일 · 빈 파일', () => { expect(I.fileIssue({ name: 'a.xls', size: 5 })).toMatch(/\.xls/); expect(I.fileIssue({ name: 'a.pdf', size: 5 })).toMatch(/만 받습니다/); expect(I.fileIssue({ name: 'a.CSV', size: 5 * 1048576 })).toMatch(/4MB/); expect(I.fileIssue({ name: 'a.csv', size: 0 })).toBe('빈 파일입니다.'); expect(I.fileIssue({ name: 'a.xlsx', size: 9 })).toBe(''); });
  it('접속 시험 — 도는 동안과 끝난 뒤', () => { const j = { total: 10, done: 4, ok: 1, rejected: 1, failed: 1, held: 0, skipped: 1, running: true }; expect(I.progressText(j)).toBe('진행 4 / 10'); expect(I.progressText({ ...j, running: false })).toBe('진행 4 / 10 · 확인됨 1 · 거부됨 1 · 확인하지 못함 1 · 보내지 않음 1 · 도중에 멈춤'); expect(I.progressText(null)).toBe(''); expect(I.doneText({ saved: 4, direct: 1, held: 2 })).toBe('7건을 넣었습니다. 그중 2건은 한 대에 붙어 본 뒤에 쓰이기 시작합니다 — 가져오기 화면의 ⑤ 접속 시험을 돌리세요.'); });
});

/* ── 단계 3 점검에서 나온 결함(W-02~15 · V-02) — 글과 판정 ─────────────── */
describe('가져오기 — 지금 값을 바꾸는 행(W-02)', () => {
  const p = (x) => I.applyText({ ...P, counts: { new: 9, same: 0, confirm: 2, skip: 1 }, ...x }).replace(/\*\*/g, '');
  it('몇 건이 지금 쓰이는 값을 갈아 끼우는지 적용 문장에 적는다 — 없으면 시안의 문장 그대로', () => {
    expect(p({ replaces: 3, replacesAsk: 1 })).toBe('새로 넣음 9건(그중 지금 있는 값을 바꾸는 것 3건)을 키볼트에 저장합니다. 건너뜀 1건 · 그대로 0건은 바뀌지 않습니다. 확인 필요 2건(그중 지금 있는 값을 바꾸는 것 1건)은 체크한 것만 들어갑니다.');
    expect(p({ replaces: 0, replacesAsk: 0 })).toBe('새로 넣음 9건을 키볼트에 저장합니다. 건너뜀 1건 · 그대로 0건은 바뀌지 않습니다. 확인 필요 2건은 체크한 것만 들어갑니다.');
  });
  it('승인이 남은 계정(waitingApprove)은 여러 대상 계정(held)과 따로 말한다', () => {
    expect(I.doneText({ saved: 3, direct: 0, held: 0, waitingApprove: 0 })).toBe('3건을 넣었습니다.'); expect(I.doneText({ saved: 2, direct: 1, held: 0, waitingApprove: 1 })).toBe('3건을 넣었습니다. 계정은 저장됐지만 서버 승인이 남은 것이 1건 있습니다 — 가져오기 화면의 ⑤ 접속 시험이 한 대에 통하면 이어서 승인합니다.'); expect(I.doneText({ saved: 1, held: 1, direct: 0, note: '살펴볼 말' }), '살펴볼 것은 할 일과 한 알림에 묶지 않는다').not.toContain('살펴볼 말'); expect([I.doneNote({ note: '살펴볼 말' }), I.doneNote({})]).toEqual(['가져온 계정 — 살펴볼 말', '']);
  });
  it('한 대에서 확인된 뒤에 저장할 행을 적용 문장에 적는다 — 체크하지 않은 ‘확인 필요’ 행은 세지 않는다', () => {
    const rows = [{ line: 2, verdict: 'new', first: true }, { line: 3, verdict: 'new' }, { line: 4, verdict: 'confirm', first: true }, { line: 5, verdict: 'skip', first: true }]; const t = (ack) => I.applyText({ ...P, rows, counts: { new: 2, same: 0, confirm: 1, skip: 1 } }, ack);
    expect(t(new Set())).toContain('넣는 것 가운데 1건은 여러 대상이 함께 쓸 수 있는 계정이라'); expect(t(new Set([4]))).toContain('넣는 것 가운데 2건은'); expect(t(null)).toContain('1건은'); expect(I.applyText({ ...P, rows: [rows[1]], counts: { new: 1, same: 0, confirm: 0, skip: 0 } }, new Set())).not.toContain('가운데');
  });
  it('여러 대상을 한 대기로 묶은 것은 대수로 부른다 · 메모가 있으면 값 칸에 말한다(내용은 싣지 않는다)', () => { expect(I.holdName({ corpName: '법인 2곳', kindName: '구분 3개', scope: 'many', n: 1200 })).toBe('법인 2곳 · 구분 3개 · 대상 1,200대'); expect(I.valueText({ state: 'given', note: true })).toBe('있음 · 메모 있음'); });
  it('서버가 다른 큰 파일을 읽는 중(503)이면 기다릴 시간을 돌려주고, 적용은 ‘저장됐는지 모른다’ 가 아니라 ‘적용하지 않았다’ 고 말한다', () => {
    const e = (body, status = 503) => Object.assign(new Error('x'), { status, body }); expect([I.busyWait(e({ reason: 'central-parse-busy', retryAfterSec: 5 })), I.busyWait(e({ reason: 'central-parse-busy', retryAfterSec: 9999 })), I.busyWait(e({ reason: 'central-parse-busy' })), I.busyWait(e({ reason: '다른 까닭' })), I.busyWait(e({ reason: 'central-parse-busy' }, 500)), I.busyWait(null)]).toEqual([5000, 30000, 5000, 0, 0, 0]);
    expect(I.applyFail(e({ reason: 'central-parse-busy' }))).toEqual({ text: I.BUSY.apply, unsure: false }); expect(JSON.stringify(I.BUSY)).not.toContain('central');
  });
  it('수식 오류 칸의 이름이 있다', () => { expect(I.valueText({ state: 'formula-error' })).toBe('수식 오류'); });
});
describe('가져오기 — 양식 단추(W-05)', () => {
  const V = (x = {}) => ({ corps: [{ id: 'pl', name: '폴란드' }], kinds: [{ key: 'bm-linux', name: '베어메탈 Linux', family: 'bm' }, { key: 'vm-windows', name: 'VM Windows', family: 'vm' }], cells: [{ corp: 'pl', kind: 'bm-linux', none: 5, unknown: 0 }], errors: {}, gaps: [], missing: [], ...x }); const at = { corp: 'pl', kind: 'bm-linux' };
  it('센 것이면 수를, 정말 없으면 없다고 말한다', () => { expect(I.templateState(V(), at)).toEqual({ n: 5, text: '계정 없는 대상 5대를 채운 양식(Excel)', why: '' }); expect(I.templateState(V({ cells: [] }), at)).toEqual({ n: 0, text: '계정 없는 대상이 없습니다', why: '' }); });
  it('등록부를 못 읽은 구분 · 모르는 대상 · 목록을 아직 못 받은 곳은 ‘없습니다’ 가 아니다', () => {
    const bad = I.templateState(V({ cells: [], errors: { bm: { reason: '등록부를 읽지 못했습니다.' } } }), at); expect(bad.n).toBe(0); expect(bad.text).toBe('지금은 셀 수 없습니다'); expect(bad.why).toContain('등록부를 읽지 못했습니다.');
    expect(I.templateState(V({ cells: [], errors: { vm: { reason: 'x' } } }), at).text).toBe('계정 없는 대상이 없습니다');   // 다른 종류의 고장은 이 구분과 무관하다
    const dim = I.templateState(V({ cells: [{ corp: 'pl', kind: 'bm-linux', none: 0, unknown: 7 }] }), at); expect(dim.text).toBe('지금은 셀 수 없습니다'); expect(dim.why).toContain('계정이 있는지 모르는 대상 7대');
    const gap = I.templateState(V({ cells: [], gaps: [{ corp: 'pl', kinds: ['vm-windows'], why: 'vc-01 목록을 받지 못했습니다' }] }), { corp: 'pl', kind: 'vm-windows' }); expect(gap.text).toBe('지금은 셀 수 없습니다'); expect(gap.why).toContain('vc-01 목록을 받지 못했습니다');
    const part = I.templateState(V({ cells: [{ corp: 'pl', kind: 'bm-linux', none: 2, unknown: 3 }] }), at); expect(part.n).toBe(2); expect(part.why).toContain('모르는 대상 3대');   // 일부만 셌으면 그 말을 함께 한다
  });
  it('법인이 없으면 단추를 닫고 등록하라고 한다 — 지운 법인 · ‘법인에 넣지 않은 대상’ 은 법인이 아니다', () => {
    const none = I.templateState(V({ corps: [{ id: '', name: '법인에 넣지 않음' }, { id: 'old', name: '옛 법인', gone: true }], cells: [{ corp: '', kind: 'bm-linux', none: 5 }] }), { corp: '', kind: 'bm-linux' }); expect([none.n, none.noCorp, none.text]).toEqual([0, true, '등록된 법인이 없습니다']);
    expect(I.templateState(V({ corps: [], corpsUnreadable: true }), at)).toMatchObject({ n: 0, text: '지금은 셀 수 없습니다' });   // 못 읽은 것은 없는 것이 아니다
  });
  it('못 읽음 띠 — 바탕마다 · 법인 등록부', () => { expect(I.unreadTexts(V())).toEqual([]); const xs = I.unreadTexts(V({ errors: { bm: { reason: '등록부를 읽지 못했습니다.' } }, corpsUnreadable: true })); expect(xs).toHaveLength(2); expect(xs[0]).toContain('등록부를 읽지 못했습니다.'); expect(xs[1]).toContain('datacenters.json'); });
});
describe('가져오기 — 읽은 것 한 줄', () => {
  it('시트 · 읽지 않은 시트 · 숨긴 행 · 인코딩 · 읽지 않은 # 행', () => {
    expect(I.readText({ encoding: 'utf-8', sheet: null, commented: { n: 0, lines: [] } })).toEqual({ text: '', warn: false }); expect(I.readText({ encoding: 'utf-8-bom' }).text).toBe(''); expect(I.readText({ encoding: 'xlsx', sheet: { name: '계정', others: 0, hidden: 0 } })).toEqual({ text: '시트 ‘계정’ 을 읽었습니다', warn: false });
    const x = I.readText({ encoding: 'xlsx', sheet: { name: '계정', others: 2, hidden: 3 }, commented: { n: 2, lines: [4, 9] } }); expect(x.warn).toBe(true); expect(x.text).toBe('시트 ‘계정’ 을 읽었습니다 — 다른 시트 2개는 읽지 않았습니다 · 숨긴 행 3개도 함께 읽었습니다 · ‘#’ 으로 시작하는 행 2개는 설명으로 보고 읽지 않았습니다(4 · 9행)');
    expect(I.readText({ encoding: 'csv', commented: { n: 30, lines: [2, 3] } }).text).toContain('(2 · 3행 등)'); expect(I.readText({ encoding: 'euc-kr' })).toMatchObject({ warn: true }); expect(I.readText({ encoding: 'euc-kr' }).text).toContain('EUC-KR 로 추정'); expect(I.readText({ encoding: 'utf-16le' })).toMatchObject({ warn: false }); expect(I.readText(null)).toMatchObject({ text: '' });
  });
});
describe('가져오기 — 접속 시험의 수와 이름(W-05 · W-10 · W-11 · V-02)', () => {
  it('단추 — 읽는 중 · 못 읽음 · 셀 수 없음 · 없음을 가른다', () => {
    expect(I.testState(null).text).toBe('시험할 계정을 읽는 중…'); expect(I.testState(null, new Error('x'))).toMatchObject({ n: 0, text: '시험할 계정을 읽지 못했습니다', again: true }); expect(I.testState({ testable: null, testableError: '저장소를 읽지 못했습니다.' })).toEqual({ n: 0, text: '지금은 셀 수 없습니다', why: '저장소를 읽지 못했습니다.', again: true });
    expect(I.testState({ testable: { holds: 2, targets: 5, blocked: 9, already: { ok: 1, rejected: 1 } } })).toEqual({ n: 7, text: '미확인 7건 접속 시험' }); expect(I.testState({ testable: { holds: 0, targets: 0, blocked: 9 } })).toEqual({ n: 0, text: '시험할 계정이 없습니다' });
  });
  it('뺀 것 — 멈춘 계정은 이름과 할 일 · 이미 거부 · 이미 확인', () => {
    const xs = I.leftOut({ holds: 0, targets: 1, blocked: 6, blockedNames: ['a', 'b'], already: { ok: 3, rejected: 2 } }).map((x) => x[0]); expect(xs[0]).toMatch(/^같은 계정이 거부돼 보내지 않은 6건\(a · b\) — /); expect(xs[1]).toContain('이미 거부된 2건'); expect(xs[2]).toContain('이미 확인된 3건');
    expect(I.leftOut({ blocked: 2, blockedNames: ['a', 'b'] })[0][0]).toContain('2건(a · b) —'); expect(I.leftOut({ blocked: 5, blockedNames: ['bad@corp.example'] })[0][0]).toContain('5건(bad@corp.example) —'); expect(I.leftOut({ blocked: 9, blockedNames: ['a', 'b', 'c', 'd', 'e'] })[0][0]).toContain('(a · b · c · d · e 등)'); expect(I.leftOut({ blocked: 0, already: { ok: 0, rejected: 0 } })).toEqual([]); expect(I.leftOut(null)).toEqual([]);
  });
  it('‘닿지 않음’ 은 닿지 않은 것뿐이다', () => {
    expect(['connect', 'hostkey', 'tls', 'read-failed', 'busy', '', undefined].map((k) => I.resultOf('failed', k)[0])).toEqual(['닿지 않음', '신원을 확인하지 못해 보내지 않음', '신원을 확인하지 못해 보내지 않음', '로그인은 됐지만 읽지 못함', '확인하지 못함', '확인하지 못함', '확인하지 못함']);
    expect(I.resultOf('failed', 'constructor')[0]).toBe('확인하지 못함'); expect(I.resultOf('rejected', 'connect')[0]).toBe('거부됨'); expect([I.resultOf('unverified')[0], I.resultOf('edge')[0], I.resultOf('held')[0]]).toEqual(['저장됨 · 확인하지 못함', '여기서 시험할 수 없음', '아직 안 쓰임']);
  });
  it('요약 — 원인별로 가르고 대기(held)를 실패에 합치지 않는다. 줄이 잘렸으면 가르지 않는다', () => {
    const j = { total: 9, done: 9, ok: 1, rejected: 1, failed: 3, held: 2, unverified: 1, edge: 1, skipped: 0, running: false, results: [{ result: 'failed', kind: 'connect' }, { result: 'failed', kind: 'hostkey' }, { result: 'failed', kind: 'connect' }] };
    expect(I.progressText(j)).toBe('진행 9 / 9 · 확인됨 1 · 거부됨 1 · 닿지 않음 2 · 신원을 확인하지 못해 보내지 않음 1 · 아직 안 쓰임 2 · 저장됨 · 확인하지 못함 1 · 여기서 시험할 수 없음 1'); expect(I.progressText({ ...j, results: j.results.slice(1) })).toContain('확인하지 못함 3 ·');
  });
  it('수는 줄 수가 아니라 작업의 건수 · 잘린 수를 말한다', () => {
    const j = { rejected: 600, failed: 700, held: 0, unverified: 0, edge: 0, skipped: 10, cut: 210, running: false }; expect(I.badCount(j)).toBe(1310); expect(I.cutText(j, 1100)).toBe('210건은 줄로 싣지 않았습니다 — 거부된 것은 모두 있습니다.'); expect(I.cutText({ ...j, cut: 0 }, 1310)).toBe(''); expect(I.cutText({ ...j, running: true }, 100)).toContain('최근 100건만'); expect(I.cutText({ rejected: 1, running: true }, 1)).toBe('');
  });
  it('앞 시험인가 — 그 뒤에 가져온 것이 있을 때만', () => { const j = { startedAt: 100, endedAt: 200, by: 'admin', running: false }; expect(I.isPastJob(j, [{ at: 150 }])).toBe(true); expect(I.isPastJob(j, [{ at: 90 }])).toBe(false); expect(I.isPastJob({ ...j, running: true }, [{ at: 150 }])).toBe(false); expect(I.isPastJob(null, [{ at: 1 }])).toBe(false); expect(I.jobWhen({ ...j, by: '' })).toContain('누구인지 모름'); });
});
describe('가져오기 — 대기의 글(W-03)', () => {
  const h = { corpName: '한국', kindName: '베어메탈 Linux', scope: 'all', until: 1_900_000_000_000, why: '로그인을 거부했습니다.', triedOn: 'kr-02' };
  it('저장된 계정의 대기는 지워도 계정이 남는다 — 할 일이 파일이 아니라 키볼트 계정 화면이다', () => {
    const x = I.holdText({ ...h, saved: true, rejected: true, using: 3 }); expect(x.head).toBe('계정은 저장돼 3대가 쓰고 있습니다 · 서버 승인만 남았습니다'); expect(x.note).toContain('키볼트 계정 화면에서 비밀번호를 고치거나 서버를 승인하세요'); expect(x.note).not.toContain('파일을 고쳐'); expect(x.act).toBe('남은 승인 그만두기'); expect(x.done).toContain('계정은 그대로 남아 있습니다');
    expect(I.holdText({ ...h, saved: true, using: 3, left: 2 }).head).toBe('계정은 저장돼 3대가 쓰고 있습니다 · 서버 2대의 승인만 남았습니다'); expect(I.holdText({ ...h, saved: true, using: null }).head).toContain('지금 셀 수 없습니다'); expect(I.holdText({ ...h, saved: true, using: 0 }).head).toContain('쓰는 서버는 아직 없습니다'); expect(I.holdText({ ...h, saved: true, using: 1 }).note).not.toContain('값을 지웁니다');
  });
  it('저장 전의 대기는 예전 그대로', () => { const x = I.holdText({ ...h, rejected: true }); expect([x.head, x.act]).toEqual(['', '대기 지우기']); expect(x.note).toContain('지우고 파일을 고쳐 다시 가져오세요'); expect(I.holdText(h).note).toContain('까지 한 대에서 확인되지 않으면 값을 지웁니다'); expect(I.holdText(h).note).not.toContain('시험하지 않으면'); });
});
describe('가져오기 — 답을 잃은 적용(W-07) · 저장이 막힌 까닭(W-15) · 이력(W-09)', () => {
  it('서버의 답인가 — 끊김 · 까닭 없는 5xx 는 저장됐는지 모른다', () => {
    expect(I.applyFail(new TypeError('Failed to fetch')).unsure).toBe(true); expect(I.applyFail(Object.assign(new Error('Bad Gateway'), { status: 502, body: {} })).unsure).toBe(true); expect(I.applyFail(Object.assign(new Error('x'), { status: 503, body: { code: 'db-full', reason: '디스크가 가득 찼습니다.' } }))).toMatchObject({ unsure: false, text: '디스크가 가득 찼습니다.' }); expect(I.applyFail(Object.assign(new Error('x'), { status: 401, body: { needOtp: true, reason: 'OTP 가 틀렸습니다.' } })).unsure).toBe(false);
  });
  it('이력으로 가른다 — 새 줄이 있으면 저장된 것 · 없으면 없다고 · 이력을 못 읽었으면 모른다', () => {
    const b = { history: [{ id: 'a', file: '계정.xlsx', at: 1 }] }; expect(I.lostText(b, { history: [{ id: 'b', file: '계정.xlsx', at: 1_800_000_000_000, by: 'admin' }, ...b.history] }, '계정.xlsx')).toContain('저장된 것으로 보입니다'); expect(I.lostText(b, b, '계정.xlsx')).toBe(I.LOST.none); expect(I.lostText(b, { history: [{ id: 'b', file: '남의 파일.csv' }, ...b.history] }, '계정.xlsx')).toBe(I.LOST.none);
    expect(I.lostText(null, b, '계정.xlsx')).toBe(I.LOST.unknown); expect(I.lostText(b, { historyUnreadable: true, history: [] }, '계정.xlsx')).toBe(I.LOST.unknown);
  });
  it('저장 방식 링크는 저장 방식 때문에 막혔을 때만', () => { expect(['passwords-need-encryption', 'SECRETS_POLICY_UNAVAILABLE', 'keyvault-unreadable', 'key-changed', 'SECRETS_KEY_MISSING', undefined].map((code) => I.modeBlocked({ code }))).toEqual([true, true, false, false, false, false]); expect(I.modeBlocked(null)).toBe(false); });
  it('기다린 것은 수에 덧붙여 말한다', () => { expect(I.heldText({ counts: { held: 2 } })).toBe('그중 접속 시험을 기다린 것 2건'); expect(I.heldText({ counts: { held: 0 } })).toBe(''); expect(I.heldText({})).toBe(''); });
  it('놓는 칸 — 안의 단추 · 숨은 input 에서 올라온 클릭은 다시 열지 않는다', () => { const el = (hit) => ({ closest: () => (hit ? {} : null) }); expect(I.opensPicker(el(true))).toBe(false); expect(I.opensPicker(el(false))).toBe(true); });
  it('새 글에도 백틱이 없다', () => { expect(JSON.stringify([I.LOST, I.holdText({ saved: true, using: 1 }), I.readText({ encoding: 'euc-kr', sheet: { name: 'a', others: 1, hidden: 1 }, commented: { n: 1, lines: [3] } })])).not.toContain('`'); });
});

/* ── 3차 고침 — 확인하지 않고 바로 저장하는 행 · 칸 수 물음 · 대기의 이름과 시한 ─────────── */
describe('가져오기 — 누르기 전의 말(WEB3-1 · RD-3)', () => {
  const base = { ...P, counts: { new: 9, same: 0, confirm: 2, skip: 0 } }; const row = (line, x) => ({ line, verdict: 'new', scope: 'target', ...x }); const t = (rows, ack) => I.applyText({ ...base, rows }, ack).replace(/\*\*/g, '');
  it('한 대에서 확인한 뒤 저장할 행과 확인하지 않고 바로 저장할 행을 따로 센다', () => {
    const rows = [row(2, { first: 'check' }), row(3, { first: 'check' }), row(4, { first: 'direct' }), row(5, { first: '' }), row(6, {})]; expect([I.firstCount({ rows }), I.directCount({ rows })]).toEqual([2, 1]);
    const x = t(rows); expect(x).toContain('넣는 것 가운데 2건은 여러 대상이 함께 쓸 수 있는 계정이라'); expect(x).toContain('1건은 이 포탈이 붙을 수 있는 대상이 없어 확인하지 않고 바로 저장합니다'); expect(I.applyText({ ...base, rows })).toContain('**확인하지 않고 바로 저장합니다**');
  });
  it('모두 바로 저장하는 파일에서는 ‘확인한 뒤에 저장’ 이라고 하지 않는다 — 어느 것도 아니면 두 말이 다 없다', () => { const x = t([row(2, { first: 'direct' }), row(3, { first: 'direct' })]); expect(x).not.toContain('한 대에서 확인한 뒤에'); expect(x).toContain('2건은 이 포탈이 붙을 수 있는 대상이 없어'); const y = t([row(2)]); expect(y).not.toContain('바로 저장합니다'); expect(y).not.toContain('가운데'); });
  it('체크하지 않은 ‘확인 필요’ 행은 바로 저장에도 세지 않는다 · 옛 답(true)은 확인 뒤 저장이다', () => { const rows = [row(2, { first: 'direct', verdict: 'confirm' }), row(3, { first: true })]; expect([I.directCount({ rows }, new Set()), I.directCount({ rows }, new Set([2])), I.firstCount({ rows }, new Set())]).toEqual([0, 1, 1]); });
  it('구분 전체 · 묶음 행도 적용하면 대기로 간다 — 수에 넣는다. 걸리는 대상이 없는 것(0대)은 바로 저장된다', () => {
    const rows = [row(2, { scope: 'all', verdict: 'confirm', n: 61 }), row(3, { scope: 'group', verdict: 'confirm', n: null }), row(4, { scope: 'all', verdict: 'confirm', n: 0 }), row(5, { first: 'check' })]; expect([I.firstCount({ rows }, new Set()), I.firstCount({ rows }, new Set([2, 3, 4]))]).toEqual([1, 3]); expect(I.directCount({ rows }, new Set([2, 3, 4]))).toBe(0);
  });
});
describe('가져오기 — 칸 수 물음 · 메모 · 자리(RD-2 · RDV-2)', () => {
  it('머리글보다 칸이 적은 줄이 있으면 몇 줄인지 묻는다 — 줄 번호는 앞의 것만', () => {
    expect(I.shapeText({ width: 14, short: 7, lines: [3, 5, 6, 9, 11] })).toBe('머리글은 14칸인데 7줄은 그보다 적습니다(3 · 5 · 6 · 9 · 11번 줄 등) — 끝의 빈 칸을 생략한 것이 맞습니까?'); expect(I.shapeText({ width: 6, short: 2, lines: [2, 3] })).toContain('2줄은 그보다 적습니다(2 · 3번 줄) —'); expect(I.shapeText({ width: 6, short: 1 })).toContain('1줄은 그보다 적습니다 —'); expect(I.shapeText(null)).toBe('');
  });
  it('답하기 전에는 적용할 수 없다고 말하고 건수를 약속하지 않는다', () => { const p = { ...P, counts: { new: 0, same: 0, confirm: 3, skip: 0 }, rows: [], shape: { width: 6, short: 1, lines: [2] } }; expect(I.shapeOpen(p, { shapeOk: false })).toBe(true); expect(I.shapeOpen(p, { shapeOk: true })).toBe(false); expect(I.shapeOpen({ ...p, shape: null }, {})).toBe(false); expect(I.shapeOpen({ rows: [] }, {})).toBe(false); expect(I.shapeOpen(null, {})).toBe(false); });
  it('메모가 든 행의 수를 합계에 말한다 — 서버의 수가 없으면 행에서 센다(건너뛴 행은 빼고)', () => {
    expect(I.sumText({ ...P, counts: { ...P.counts, memo: 3 } })).toContain(' · 메모 있음 3건'); const rows = [{ verdict: 'new', value: { note: true } }, { verdict: 'skip', value: { note: true } }, { verdict: 'new', value: {} }, { verdict: 'new' }]; expect(I.sumText({ rows, kinds: [], counts: {} })).toBe('합 4행 · 메모 있음 1건(메모는 가리지 않습니다)'); expect(I.sumText(P)).not.toContain('메모');
  });
  it('대기 자리가 모자라면 몇 개가 필요하고 몇 자리가 남았는지 — 아니면 빈 글', () => { expect(I.limitText({ code: 'too-many', need: 501, room: 500 })).toBe('한 대 먼저 확인할 계정이 501개인데 지금 남은 자리는 500개입니다 — 접속 시험을 끝내거나 대기를 지운 뒤 나눠 올리세요.'); expect([I.limitText(null), I.limitText(undefined)]).toEqual(['', '']); });
});
describe('가져오기 — 대기의 이름과 시한(WEB3V-2 · WEB3V-3 · WEB3-5)', () => {
  const h = { corpName: '폴란드', kindName: '네트워크 장비', scope: 'many', n: 2, first: 'pl-san-0', who: 'admin', until: 1_900_000_000_000, why: '' };
  it('여러 대상을 묶은 대기는 첫 대상의 이름으로 부른다 — 같은 계정 이름의 대기 둘이 글자까지 같지 않게', () => { expect(I.holdName(h)).toBe('폴란드 · 네트워크 장비 · pl-san-0 외 1대'); expect(I.holdName({ ...h, n: 1 })).toBe('폴란드 · 네트워크 장비 · pl-san-0'); expect(I.holdName({ ...h, first: '' })).toBe('폴란드 · 네트워크 장비 · 대상 2대'); expect(I.holdName({ ...h, scope: 'all' })).toBe('폴란드 · 네트워크 장비 · 구분 전체'); });
  it('지우기 전에 어느 대상의 것인지 말한다', () => { expect(I.holdText({ ...h, n: 9, names: ['pl-san-0', 'pl-san-1', 'pl-san-2'] }).what).toBe('pl-san-0 · pl-san-1 · pl-san-2 외 6대에 넣을 계정입니다. 지우면 이 대상들에는 저장되지 않습니다.'); expect(I.holdText(h).what).toBe('pl-san-0 외 1대에 넣을 계정입니다. 지우면 이 대상들에는 저장되지 않습니다.'); expect(I.holdText({ ...h, n: 1 }).what).toContain('pl-san-0 에 넣을'); expect(I.holdText({ ...h, first: undefined }).what).toContain('대상 2대에 넣을'); expect(I.holdText({ ...h, scope: 'all' }).what).toBe(''); });
  it('시한 — 시험을 했어도 통하지 않았으면 그때 지운다', () => { expect(I.holdText(h).note).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d 까지 한 대에서 확인되지 않으면 값을 지웁니다$/); expect(I.holdText({ ...h, scope: 'all', saved: true, using: 1 }).note).toContain('까지 통하지도 승인하지도 않으면 남은 승인을 그만둡니다'); });
  it('대기 자리 — ‘확인 필요’ 를 체크해야만 모자라면 그렇게 말한다(R5W-2)', () => {
    expect(I.limitText({ need: 2, room: 1, asks: true })).toBe('‘확인 필요’ 까지 모두 넣으면 한 대 먼저 확인할 계정이 2개인데 지금 남은 자리는 1개입니다 — 체크를 줄이거나, 접속 시험을 끝내거나 대기를 지운 뒤 나눠 올리세요.'); expect(I.limitText({ need: 2, room: 1 })).toBe('한 대 먼저 확인할 계정이 2개인데 지금 남은 자리는 1개입니다 — 접속 시험을 끝내거나 대기를 지운 뒤 나눠 올리세요.'); expect(I.limitText(null)).toBe('');
  });
  it('⑤ 의 한 줄 — 날 수는 서버의 값이고, 모르면 숫자를 지어내지 않는다', () => { expect(I.waitText(7)).toBe('아래에서 기다리는 계정은 접속 시험이 통해야 저장됩니다. 주기 수집으로는 확인되지 않고, 가져온 지 7일이 지나면 값을 지웁니다.'); expect(I.waitText(3)).toContain('3일이 지나면'); expect(I.waitText(undefined)).toContain('주기 수집으로는 확인되지 않고, 아래 적힌 때가 지나면 값을 지웁니다'); });
  it('이력 — 기다린 것 가운데 기한이 지나 지운 수', () => { expect(I.heldText({ counts: { held: 3 }, expired: 2 })).toBe('그중 접속 시험을 기다린 것 3건 — 그중 2건은 기한이 지나 지움'); expect(I.heldText({ counts: { held: 3 }, expired: 0 })).toBe('그중 접속 시험을 기다린 것 3건'); expect(I.heldText({ counts: {}, expired: 2 })).toBe('그중 2건은 기한이 지나 지움'); });
});
describe('가져오기 — 시험 결과의 수(WEB3-6)와 까닭 글(W7)', () => {
  it('줄이 여러 대상을 대신하면(나머지 대상 N대) 대상 수로 견준다 — 다 보이는데 ‘최근 N건만’ 이라고 하지 않는다', () => {
    const j = { running: true, rejected: 1, skipped: 4 }; const rows = [{ result: 'rejected' }, { result: 'skipped', n: 4 }]; expect(I.rowsCount(rows)).toBe(5); expect(I.cutText(j, I.rowsCount(rows))).toBe(''); expect(I.cutText(j, I.rowsCount([{ result: 'rejected' }, { result: 'skipped' }]))).toContain('최근 2건만'); expect(I.rowsCount([{ n: 0 }, { n: '3' }, {}])).toBe(3); expect(I.rowsCount(null)).toBe(0);
  });
  it('원인별 요약도 대상 수로 — 나머지 대상 줄이 있어도 가른다', () => { const j = { total: 5, done: 5, ok: 0, failed: 5, running: false, results: [{ result: 'failed', kind: 'connect' }, { result: 'failed', kind: 'rest', n: 4 }] }; expect(I.progressText(j)).toBe('진행 5 / 5 · 확인됨 0 · 닿지 않음 1 · 확인하지 못함 4'); });
  it('거부된 대기 — 여러 대상을 묶은 것은 받지 않는 대상을 빼는 길도 말한다', () => { const h = { corpName: '가', kindName: '나', scope: 'many', first: 'a', n: 3, rejected: true }; expect(I.holdText(h).note).toContain('이 계정을 받지 않는 대상을 뺍니다'); expect(I.holdText({ ...h, scope: 'all' }).note).not.toContain('받지 않는'); });
  it('지금만 닿지 않아 뺀 것(already.later) — 없다고 하지 않고, 닿으면 시험할 수 있다고 말한다. 칸이 없으면 예전 그대로', () => {
    expect(I.leftOut({ already: { later: 2 } })).toEqual([['지금 닿지 않아 시험할 수 없는 2건 — 다시 닿으면 시험할 수 있습니다.', 'warn']]); expect(I.leftOut({ already: { later: 0 } })).toEqual([]);
    expect(I.testState({ testable: { holds: 0, targets: 0, already: { later: 2 } } })).toEqual({ n: 0, text: '지금 시험할 수 있는 계정이 없습니다' }); expect(I.testState({ testable: { holds: 0, targets: 0, already: {} } }).text).toBe('시험할 계정이 없습니다'); expect(I.testState({ testable: { holds: 0, targets: 1, already: { later: 2 } } }).text).toBe('미확인 1건 접속 시험');
  });
  it('막힌 계정은 푸는 길 둘을 말한다', () => { const x = I.leftOut({ blocked: 5, blockedNames: ['svc'] })[0]; expect(x[1]).toBe('warn'); expect(x[0]).toContain('파일을 고쳐 다시 가져오세요'); expect(x[0]).toContain('그 계정을 받는 서버 한 대에'); expect(x[0]).toContain('키볼트 계정 화면'); });
  it('모르는 결과 이름을 영어 그대로 내보내지 않는다', () => { expect(I.resultOf('later')).toEqual(['확인하지 못함', 'warn']); expect(I.resultOf('constructor')).toEqual(['확인하지 못함', 'warn']); expect(I.resultOf('')).toEqual(['—', 'muted']); });
  it('확인은 됐지만 덧붙일 말이 있는 줄(만료일 · 메모를 적지 못함)은 따로 말한다', () => { const rs = [{ name: 'a', who: 'x', result: 'ok', note: '계정은 저장했지만 만료일 · 메모는 적지 못했습니다.' }, { name: 'b', result: 'rejected', reason: 'r' }, { name: 'c', result: 'ok' }]; expect(I.okNotes({ results: rs })).toEqual(['a(x) — 계정은 저장했지만 만료일 · 메모는 적지 못했습니다.']); expect(I.okNotes({ results: [{ name: 'd', result: 'ok', reason: '바뀐 대상 1대에는 넣지 않았습니다.' }] })).toEqual(['d — 바뀐 대상 1대에는 넣지 않았습니다.']); expect(I.okNotes(null)).toEqual([]); });
  it('새 글에도 백틱이 없다', () => { expect(JSON.stringify([I.SHAPE, I.shapeText({ width: 3, short: 1, lines: [2] }), I.waitText(7), I.leftOut({ blocked: 1, blockedNames: ['a'] }), I.limitText({ need: 2, room: 1 }), I.holdText({ scope: 'many', first: 'a', n: 2 }), I.applyText({ ...P, rows: [{ line: 1, verdict: 'new', first: 'direct' }] })])).not.toContain('`'); });
});
