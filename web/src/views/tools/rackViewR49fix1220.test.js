// 랙 실장도 — 2026-12-20 49회차 R49S-1(화면 몫): 미배치 서버를 놓을 때 채우는 기본 표시 이름(`defaultLabelOf`)은
//   공백류(ASCII · 탭 · NBSP · 좁은 공백 U+2000~200A · U+202F · U+205F · U+3000)와 점자 빈칸(U+2800)을 뺀 눈으로 주소 · 서비스 태그를 판정한다 —
//   등록부 이름 '10.20<U+200A>.30.71'(헤어 공백 — 눈에 IP 와 같다)이 그대로 채워졌고, 탭 꼴은 비우는데 공백 꼴은 채워 판정이 갈렸다.
//   서버 몫(정리 · 가림 집계)은 rackR49fix1220.
//   R49W-1 랙 종류 창: 앞 동작의 끝(finally)이 뒤 동작의 '…중' 표식을 지웠다(48회차 `7302ab38` 이 만든 회귀) — 그 동작의 표식만 지운다(`clearActing`) ·
//   R49W-2 저장 뒤 목록을 다시 읽는 동안 단추가 풀려 연타가 둘째 추가(409 가 성공 알림을 덮음) · 지운 줄 다시 누르기가 됐고, 가는 동안 고쳐 적은 이름을 지웠다(11-20 부터) —
//     동작 하나(요청 + 다시 읽기) 동안 창을 잠그고(`typesLocked`) 보낸 이름 그대로일 때만 비운다(`nameAfterAdd`) · 몸통은 `typesActions`(행동 시험) ·
//   R49W-3 판 기록 창: 되돌리는 동안 법인을 A → B → A 로 오가면 실패 사유가 사라졌고(창 객체로 판정 — `restoreFailNotice` 는 시작한 창이 살아 있는가로) ·
//     되돌리는 동안 닫았다 다시 연 창은 되돌리기 전 목록을 보였다(부모의 신호 `versionsReloadDue` · 겹친 읽기의 늦은 앞 응답은 버림 `versionsListLoad`) ·
//   R49W-4 시험 공백: 48회차 미리 채우기 시험은 앞뒤 공백 · 보이지 않는 글자가 섞인 꼴을 보지 않았다(`.trim()` 을 지워도 통과).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './rackView.js';
import * as S from '../../../../server/src/rack/layout.js';
import { stripComments } from '../../../../server/test/_stripComments.js';

const src = stripComments(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'RackTool.jsx'), 'utf8'));
const gate = () => { let open; let fail; const p = new Promise((r, j) => { open = r; fail = j; }); return { p, open, fail }; };
const tick = () => new Promise((r) => setTimeout(r, 0));
/** useState 세터 흉내 — 함수면 지금 값에 적용(React 의 함수 갱신과 같다). */
const cell = (v0) => { const c = { v: v0, set: (f) => { c.v = typeof f === 'function' ? f(c.v) : f; } }; return c; };

const SEPS = [' ', '  ', '\t', '\u00a0', '\u1680', '\u2000', '\u2001', '\u2002', '\u2003', '\u2004', '\u2005', '\u2006', '\u2007', '\u2008', '\u2009', '\u200a', '\u202f', '\u205f', '\u3000', '\u2800'];

describe('R49S-1 미리 채우기 — 공백을 뺀 눈', () => {
  it('공백류 · 점자 빈칸으로 띄운 IPv4 · IPv6 는 채우지 않는다(모든 꼴이 같은 판정)', () => {
    for (const sep of SEPS) {
      const hex = `U+${sep.codePointAt(0).toString(16)}`;
      expect(V.defaultLabelOf({ name: `10.20${sep}.30.71` }), hex).toBe('');
      expect(V.defaultLabelOf({ name: `10${sep}.${sep}20.30.71:443` }), hex).toBe('');
      expect(V.defaultLabelOf({ name: `fe80${sep}::1` }), hex).toBe('');
      expect(V.defaultLabelOf({ name: `SVZ${sep}0009`, serviceTag: 'SVZ0009' }), hex).toBe('');
      expect(V.defaultLabelOf({ name: 'SVZ0009', serviceTag: `SVZ${sep}0009` }), `태그 쪽 ${hex}`).toBe('');   // 등록부 태그에 낀 공백도 같은 눈
    }
  });
  it('서버가 저장한 꼴(정리가 공백 갈래를 ASCII 공백으로)도 채우지 않는다 — 화면 판정과 서버 정리가 같은 눈', () => {
    for (const sep of SEPS) {
      const stored = S.cleanText(`10.20${sep}.30.71`, 64);
      expect(V.defaultLabelOf({ name: stored }), `U+${sep.codePointAt(0).toString(16)} → ${JSON.stringify(stored)}`).toBe('');
    }
  });
  it('이름은 원문 그대로 채운다 — 공백이 든 보통 이름 · 이름 안의 주소 낱말(조회 계정에는 가림이 고친다) · 붙여 쓴 이름', () => {
    expect(V.defaultLabelOf({ name: 'web\u00a0server 01' })).toBe('web\u00a0server 01');
    expect(V.defaultLabelOf({ name: 'rack 10.20.30.71' })).toBe('rack 10.20.30.71');
    expect(V.defaultLabelOf({ name: 'R\u200a01' })).toBe('R\u200a01');
    expect(V.defaultLabelOf({ name: 'kr esx 01', serviceTag: 'KRESX02' })).toBe('kr esx 01');
    // 52회차: 띄어 적은 숫자 넷도 채우지 않는다 — 판정은 저장될 꼴로('10<U+0660>20<U+0660>30<U+0660>71' 과 같은 '10 20 30 71' 로 저장된다 · 보수적 — 49회차는 채웠다)
    expect(V.defaultLabelOf({ name: '10 20 30 71' })).toBe('');
    expect(V.defaultLabelOf({ name: 'rack 10 20 30' })).toBe('rack 10 20 30');
  });
});

describe('R49W-4 미리 채우기 — 앞뒤 공백 · 보이지 않는 글자가 섞인 꼴', () => {
  it('주소 앞뒤에 공백 · 폭 없는 글자 · 전각 공백이 붙어도 채우지 않는다', () => {
    for (const name of ['10.20.30.71 \u200b', '\u200b 10.20.30.71', '10.20.30.71\u00a0\u2060', '\u2060\u3000１０.２０.３０.７１', 'fd00::1 \u200b', '\t10.20.30.71\n']) {
      expect(V.defaultLabelOf({ name }), JSON.stringify(name)).toBe('');
    }
  });
  it('이름은 앞뒤 공백을 다듬어 채운다 · 공백 · 보이지 않는 글자뿐이면 빈 칸', () => {
    expect(V.defaultLabelOf({ name: '  kr-esx-01  ' })).toBe('kr-esx-01');
    expect(V.defaultLabelOf({ name: '   ' })).toBe('');
    expect(V.defaultLabelOf({ name: '\u200b\u2060' })).toBe('');
    expect(V.defaultLabelOf({ name: '\u00a0\u2800' })).toBe('');
  });
});

describe('R49W-1 · R49W-2 랙 종류 창 — 동작 하나 동안 잠금 · 그 동작의 표식만 지움 · 보낸 이름만 비움', () => {
  it('typesLocked: 이 창의 동작이 가는 동안(다시 읽기 포함) · 다른 저장이 가는 동안 잠근다', () => {
    expect(V.typesLocked(false, null)).toBe(false);
    expect(V.typesLocked(true, null)).toBe(true);
    expect(V.typesLocked(false, { kind: 'add' })).toBe(true);   // R49W-2: 요청이 끝나고(busy 거짓) 목록을 다시 읽는 동안
  });
  it('typesActions.act: 겹친 두 동작 — 앞 동작이 끝나도 뒤 동작의 표식은 남는다(R49W-1 재현 꼴)', async () => {
    const acting = cell(null); const name = cell('');
    const ta = V.typesActions({ setActing: acting.set, setName: name.set });
    const g1 = gate(); const g2 = gate();
    const a = { kind: 'remove', id: 't1' }; const b = { kind: 'add' };
    const p1 = ta.act(a, () => g1.p);
    expect(acting.v).toBe(a);
    const p2 = ta.act(b, () => g2.p);   // 잠금이 막는 꼴이지만 표식 주인은 함수가 지킨다
    expect(acting.v).toBe(b);
    g1.open(true); await p1;
    expect(acting.v).toBe(b);           // 48회차 판(setActing(null))은 여기서 null — 추가가 가는데 '추가'
    expect(V.typeButtonText('add', { busy: true, acting: acting.v })).toBe('추가 중…');
    g2.open(true); await p2;
    expect(acting.v).toBe(null);
  });
  it('typesActions.act: 던지거나 거절돼도 · 누르는 자리에서 던져도 표식을 지운다 · fn 은 누른 그 자리에서(동기) 부른다', async () => {
    const acting = cell(null);
    const ta = V.typesActions({ setActing: acting.set, setName: () => {} });
    let called = false;
    const p = ta.act({ kind: 'add' }, () => { called = true; return Promise.reject(new Error('x')); });
    expect(called).toBe(true);
    await expect(p).rejects.toThrow('x');
    expect(acting.v).toBe(null);
    await expect(ta.act({ kind: 'add' }, () => { throw new Error('y'); })).rejects.toThrow('y');
    expect(acting.v).toBe(null);
  });
  it('typesActions.add: 동작이 끝날 때까지(부모가 목록을 다시 읽을 때까지) 표식 · 성공하면 보낸 이름 그대로일 때만 비운다 · 실패면 둔다', async () => {
    const acting = cell(null); const name = cell('랙 42U');
    const ta = V.typesActions({ setActing: acting.set, setName: name.set });
    const req = gate(); const reload = gate();
    const sent = [];
    // 부모의 onAdd 와 같은 짜임: 요청(run) → 성공이면 목록 다시 읽기(loadTree)를 기다린 뒤 성공 여부
    const onAdd = async (n) => { sent.push(n); const r = await req.p; if (r) await reload.p; return !!r; };
    const p = ta.add(name.v, onAdd);
    expect(sent).toEqual(['랙 42U']);
    name.set('랙 48U');                  // 가는 동안 고쳐 적었다
    req.open(true); await tick();
    expect(acting.v).toEqual({ kind: 'add' });   // R49W-2: 요청이 끝나도 다시 읽는 동안은 그 동작 — 창은 잠겨 있다
    expect(V.typesLocked(false, acting.v)).toBe(true);
    reload.open(); expect(await p).toBe(true);
    expect(acting.v).toBe(null);
    expect(name.v).toBe('랙 48U');       // 보낸 이름이 아니므로 지우지 않는다(48회차 판은 '' — 고쳐 적은 이름을 잃었다)
    const p2 = ta.add(name.v, async () => true); await p2;
    expect(name.v).toBe('');             // 보낸 이름 그대로면 비운다
    name.set('x'); await ta.add(name.v, async () => false);
    expect(name.v).toBe('x');            // 실패(취소 · 거절)면 둔다
  });
  it('배선: 창의 단추는 typesLocked · typesActions 를 지나고 부모의 onAdd · onRemove 는 다시 읽기까지 기다린다', () => {
    const body = src.slice(src.indexOf('export function TypesModal('), src.indexOf('function VersionsModal('));
    expect(body).toContain('const locked = typesLocked(busy || staleLocked, acting);');   // 53회차 R53W-1
    expect(body).toContain('const { act, add: addAs } = typesActions({ setActing, setName });');
    expect(body.match(/lockedButtonProps\(locked/g)).toHaveLength(2);
    // 50회차 R50W-1: 몸통은 부모의 수(typesRun)를 지난다 — 다시 읽기까지 기다리는 것은 그대로
    expect(src).toMatch(/onAdd=\{\(name, heightU\) => typesRun\(async \(\) => \{ const r = await run\(\{ op: 'type\.add', name, heightU \}[^\n]*if \(r\) await reloadAfterTypes\(\); return !!r; \}\)\}/);   // 53회차 R53W-1: 다시 읽기는 잠금 도우미로(기다리는 것은 그대로)
    expect(src).toMatch(/onRemove=\{\(id\) => \{[^\n]*return typesRun\(async \(\) => \{ const r = await run\(\{ op: 'type\.remove', id \}[^\n]*if \(r\) await reloadAfterTypes\(\); return !!r; \}\); \}\}/);
  });
});

describe('R49W-3 판 기록 창 — 실패 알림은 시작한 창이 사라졌을 때 · 다시 연 창은 목록을 다시 읽는다', () => {
  it('restoreFailNotice: 시작한 창이 살아 있으면 창 안 문구로 · 사라졌으면 그 법인을 보고 있을 때만 알림 줄에', () => {
    expect(V.restoreFailNotice(true, 'ashburn', 'ashburn')).toBe(false);
    expect(V.restoreFailNotice(false, 'ashburn', 'ashburn')).toBe(true);    // A → B → A: 창 객체는 같아도 시작한 창은 사라졌다(재현 꼴)
    expect(V.restoreFailNotice(false, 'ashburn', 'atlanta')).toBe(false);
  });
  it('versionsReloadDue: 이 창이 본 뒤 새로 온 같은 법인 신호만', () => {
    expect(V.versionsReloadDue(null, 0, 'a')).toBe(false);
    expect(V.versionsReloadDue({ corp: 'a', n: 1 }, 0, 'a')).toBe(true);
    expect(V.versionsReloadDue({ corp: 'a', n: 1 }, 1, 'a')).toBe(false);   // 창이 열릴 때 이미 와 있던 신호(열 때 읽는다)
    expect(V.versionsReloadDue({ corp: 'b', n: 2 }, 1, 'a')).toBe(false);
  });
  it('versionsListLoad: 겹친 두 읽기 — 늦게 온 앞 응답은 그리지 않는다 · 그린 목록만 돌려준다(57회차 R57W-1) · 앞 요청을 끊지 않는다', async () => {
    const rq = V.roomRequests(() => null);
    const list = cell(null); const err = cell(null);
    const g1 = gate(); const g2 = gate();
    const p1 = V.versionsListLoad(rq, () => g1.p, { setList: list.set, setErr: err.set });   // 창을 열 때(되돌리기 전 목록)
    const p2 = V.versionsListLoad(rq, () => g2.p, { setList: list.set, setErr: err.set });   // 되돌리기 신호
    g2.open({ latestId: 23 }); await p2;
    expect(list.v).toEqual({ latestId: 23 });
    g1.open({ latestId: 22 });
    expect(await p1).toBe(null);                  // 57회차 R57W-1: 그리지 않은 응답은 돌려주지 않는다(충돌 문구는 그린 목록일 때만 — rackViewR57fix1221)
    expect(list.v).toEqual({ latestId: 23 });     // 앞 응답이 뒤 목록을 덮지 않는다
    const g3 = gate(); const p3 = V.versionsListLoad(rq, () => g3.p, { setList: list.set, setErr: err.set });
    g3.fail(new Error('down')); expect(await p3).toBe(null);
    expect(err.v?.message).toBe('down');
    const g4 = gate(); const g5 = gate();
    const p4 = V.versionsListLoad(rq, () => g4.p, { setList: list.set, setErr: err.set });
    const p5 = V.versionsListLoad(rq, () => g5.p, { setList: list.set, setErr: err.set });
    g5.open({ latestId: 24 }); await p5; expect(err.v).toBe(null);
    g4.fail(new Error('late')); await p4;
    expect(err.v).toBe(null);                     // 늦게 온 앞 실패도 그리지 않는다
  });
  it('배선: 실패 알림 · 다시 읽기 신호 · 순번표', () => {
    const vm = src.slice(src.indexOf('function VersionsModal('), src.indexOf('const versions = list?.versions'));
    expect(vm).toContain('if (!listReq.current) listReq.current = roomRequests(() => null);');
    expect(vm).toContain("const load = useCallback(() => versionsListLoad(listReq.current, () => fetchJson('/tools/rack/versions', { corp: corpId }), { setList, setErr }), [corpId]);");
    expect(vm).toContain('useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);');
    expect(vm).toMatch(/const due = versionsReloadDue\(reloadSignal, seenSignal\.current, corpId, self\.current\);\s*seenSignal\.current = reloadSignal\?\.n \|\| 0;\s*if \(due\) load\(\);\s*\}, \[reloadSignal, corpId, load\]\);/);
    expect(vm).toContain('onFailed: (why, c, unknown) => onFailed?.(why, c, alive.current, self.current, unknown),');   // 57회차 R57W-1 — 이 창의 표지도 · 58회차 R58W-1 — 결과 모름(던짐)
    expect(src).toMatch(/<VersionsModal key=\{corpId\}[^\n]*reloadSignal=\{verSignal\}/);
    // 63회차 R63W-1: 부모 몸통은 rackView.js restoredParentRun · restoreFailedParentRun — 둘 다 신호를 먼저 · 실패 알림 판정은 restoreFailNotice(행동은 rackViewR63fix1221)
    expect(src).toContain('onRestored={(text, forCorp, from, changed) => restoredParentRun({ text, forCorp, from, changed }, restoreIo(modal))}');
    expect(src).toContain('onFailed={(text, forCorp, alive, from, unknown) => restoreFailedParentRun({ text, forCorp, alive, from, unknown }, restoreIo(modal))}');
    expect(src).toContain('signal: (corp, from) => setVerSignal((v) => ({ corp, n: v.n + 1, from })),');
    const view = stripComments(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'rackView.js'), 'utf8'));
    expect(view).toMatch(/export async function restoredParentRun\(\{ text, forCorp, from, changed = null \}, io\) \{\n {2}io\.signal\(forCorp, from\);/);   // 65회차: changed(없앤 · 되살린 항목) 인자
    expect(view).toMatch(/export async function restoreFailedParentRun\(\{ text, forCorp, alive, from, unknown \}, io\) \{\n {2}io\.signal\(forCorp, from\);\n {2}if \(restoreFailNotice\(alive, forCorp, io\.corpNow\(\)\)\) io\.say\('err',/);
    expect(src).not.toMatch(/modalRef\.current !== modal && spotVisible/);
  });
});
