// [7회차 변이 축] 가림 재료 기록 관리 화면 — 순수 판정(seenCapText) 경계와 SeenRecords 배선에서 살아남은 변이를 잡는 시험.
//   + 7회차 화면 수정(U1 · U2/F1 · U4 · U5 · U6)의 순수 함수 · 배선.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as V from './rackView.js';

const here = path.dirname(new URL(import.meta.url).pathname);
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const CENSUS = strip(fs.readFileSync(path.join(here, 'RackMaskCensus.jsx'), 'utf8'));
const seen = CENSUS.slice(CENSUS.indexOf('function SeenRecords('));
const count = (s, sub) => s.split(sub).length - 1;

describe('seenCapText 경계', () => {
  it('[w05] 경고는 주소 · 태그 중 큰 쪽으로(태그만 상한에 가까워도)', () => {
    expect(V.seenCapText({ hosts: 1, tags: 190000, max: 200000 }).warn).toBe(true);
  });
  it('[w07] 태그 수를 못 읽었으면 null(‘—’)', () => {
    expect(V.seenCapText({ hosts: 1, tags: '2', max: 9 })).toBe(null);
    expect(V.seenCapText({ hosts: 1, max: 9 })).toBe(null);
  });
  it('[w08] 상한이 0 이면 경고하지 않는다', () => {
    expect(V.seenCapText({ hosts: 0, tags: 0, max: 0 }).warn).toBe(false);
  });
  it('[w10] 음수는 못 읽은 값', () => {
    expect(V.seenCapText({ hosts: -1, tags: 2, max: 9 })).toBe(null);
  });
});

describe('SeenRecords 배선', () => {
  it('[c01] 지우기 전에 확인을 받고, 취소하면 그 자리에서 멈춘다', () => {
    expect(seen).toMatch(/\n\s*if \(!window\.confirm\(`[^`]*`\)\) return;\n/);
  });
  it('[c02 · c03] 늦게 온 응답(오류 포함) · 닫힌 뒤의 응답은 버린다', () => {
    // 21회차 R21W-3: 실패도 `seenLoadOutcome` 으로(옛 지울 후보 · 고른 것을 버린다)
    expect(seen).toContain('catch (e) { if (my === seq.current) put(seenLoadOutcome(null, e)); }');
    expect(seen).toContain('finally { if (my === seq.current) setBusy(false); }');
    // 22회차 R22W-3: 닫히면 늦은 응답을 버리고(seq) 지우기 흐름도 멈춘다(alive)
    expect(seen).toContain('useEffect(() => { alive.current = true; return () => { alive.current = false; seq.current += 1; }; }, []);');
    expect(seen).toContain('alive: () => alive.current,');
  });
  it('[c04 · c10] 지운 뒤 목록 · 집계를 다시 읽고(결과 문구는 남긴다), 실패하면 busy 를 푼다', () => {
    // 22회차: 흐름은 forgetFlow(다시 읽기 → 창이 살아 있으면 집계 다시 세기 · 실패는 다시 읽기 실패와 같게 — 동작은 rackViewR22fix1205)
    expect(seen).toContain('reload: () => load({ keepMsg: true }),');
    expect(seen).toContain('stale: census.stale,');   // 25회차 R25W-1: 지우기가 끝나면 창이 닫혔어도 진행 중 집계를 낡았다고
    expect(seen).toContain('changed: census.since,');   //   지운 뒤 다시 세기는 그 표 뒤 새로 시작한 집계가 없을 때만
    expect(seen).toContain('fail: (e) => { apply(seenLoadOutcome(null, e)); setBusy(false); },');
  });
  it('[c05] 고른 것이 없으면 지우기 버튼은 닫힌다', () => {
    expect(seen).toContain('{...lockedButtonProps(busy || !items.length, onForget, ');   // 31회차 R31W-1: 초점이 남는 잠금 · 32회차: 모양도 같은 도우미
    expect(seen).toContain('onForget={forget}');
  });
  it('[c08] 기록 크기 안내는 seenCapText 로(못 읽으면 —)', () => {
    expect(seen).toContain('const cap = seenCapText(material);');
    expect(seen).toContain("{cap ? cap.text : '—'}");
  });
  it('[c11] 지운 수 문구는 서버가 돌려준 removed · 건너뛴 수는 skippedCurrent(순수 함수 forgetResultText)', () => {
    expect(seen).toContain('setMsg(forgetResultText(r));');
    expect(V.forgetResultText({ removed: 2, skippedCurrent: 0 })).toBe('2건을 지웠습니다.');
    expect(V.forgetResultText({ removed: 1, skippedCurrent: 1 })).toBe('1건을 지웠습니다 · 지금 등록부 · 원장에 있는 1건은 건너뛰었습니다.');
    expect(V.forgetResultText({ removed: 0, skippedCurrent: 3 })).toBe('0건을 지웠습니다 · 지금 등록부 · 원장에 있는 3건은 건너뛰었습니다.');
    expect(V.forgetResultText({})).toBe('지웠습니다(지운 수를 받지 못했습니다).');
    expect(V.forgetResultText({ removed: '2' })).toBe('지웠습니다(지운 수를 받지 못했습니다).');
  });
});

describe('7회차 화면 수정', () => {
  it('U2 · F1: 지운 뒤 다시 읽어도 결과 문구를 지우지 않는다 — load 는 keepMsg 일 때만 문구를 남긴다', () => {
    expect(seen).toContain("const load = useCallback(async ({ keepMsg = false } = {}) => {");
    expect(seen).toContain("setBusy(true); if (!keepMsg) setMsg('');");
    // 단추 onClick 은 이벤트를 load 에 넘기지 않는다(이벤트 객체가 keepMsg 자리에 들어가지 않게)
    expect(seen).toContain('{...lockedButtonProps(busy, onLoad, btn)}>지금 쓰이지 않는 기록 보기</button>');
    expect(seen).toContain('onLoad={() => load()}');   // 22회차: 그리기 컴포넌트로 나눴다 — 이벤트를 load 에 넘기지 않는 것은 그대로
    expect(count(seen, 'onClick={load}')).toBe(0);
  });
  it('U5: 목록 보기 단추의 글은 바쁠 때도 같다(폭이 줄지 않는다) · 진행은 상태 줄로', () => {
    expect(seen).not.toContain("busy && !list ? '불러오는 중…' : '지금 쓰이지 않는 기록 보기'");
    expect(seen).toContain("{busy && !list ? <div role=\"status\" style={{ fontSize: 12, color: 'var(--text-dim)' }}>불러오는 중…</div> : null}");
  });
  it('U4: 머리 줄 · 목록 머리의 글은 기본 폭(220px)을 갖는다 — 좁은 화면에서 단추 옆에 세로로 늘어서지 않는다', () => {
    expect(count(seen, "flex: '1 1 220px', minWidth: 0, fontSize: 12")).toBe(2);
    expect(count(seen, 'flex: 1, minWidth: 0')).toBe(0);
  });
  it('U6: 미리 보기가 없을 때 관리자 문구는 지금 원장을 읽지 못한 것만 말하고, 확인 단계에서 미리 보기 없이 되돌린다고 밝힌다', () => {
    expect(V.restoreMissingText(true)).toMatch(/^지금 원장과 비교하지 못했습니다\(지금 원장을 판 꼴로 읽지 못했습니다\)/);
    expect(V.restoreMissingText(true)).not.toMatch(/되살릴 수 없습니다/);
    const a = V.restoreConfirmText('KR', 7, true); const b = V.restoreConfirmText('KR', 7, false);
    expect(a).toBe('‘KR’의 랙 실장도 전체가 판 #7의 모습으로 바뀝니다. 지금 모습도 판으로 남아 다시 되돌릴 수 있습니다. 열려 있는 다른 편집 화면은 다음 저장에서 최신을 다시 불러옵니다.');   // 29회차 R29W-2 — 조사 앞 띄어쓰기 없음
    expect(b.startsWith(a)).toBe(true);
    expect(b).toMatch(/⚠ 미리 보기 없이 되돌립니다/);
    const TOOL = strip(fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8'));
    expect(TOOL).toContain('{restoreConfirmText(corpName, selVid, !!detail.restore)}');
  });
  it('U1 · 9회차 F1: 줄 · 용도는 머리글이 아니라 아래 줄에(줄바꿈) — 짧은 이름을 밀어내지 않고, 가린 이름 · 긴 이름에서도 사라지지 않는다', () => {
    const TOOL = strip(fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8'));
    const head = TOOL.slice(TOOL.indexOf('<strong title={rack.name}'), TOOL.indexOf('세로 PDU A'));
    const line1 = head.slice(0, head.indexOf('</div>'));
    expect(line1).toContain("flex: '0 1 auto'");
    expect(line1).not.toContain('rackRowRoleText');
    expect(line1).not.toContain('rack.role');
    expect(head).toContain("{rackRowRoleText(rack) ? <span data-rack-rowrole=\"\" style={{ flex: '1 1 100%', minWidth: 0, fontSize: 11, overflowWrap: 'anywhere' }}>{rackRowRoleText(rack)}</span> : null}");
    expect(V.rackRowRoleText({ row: 'B', role: '코어' })).toBe('B 줄 · 코어');
    expect(V.rackRowRoleText({ row: '', role: '' })).toBe('');
    expect(V.rackRowRoleText(null)).toBe('');
  });
});

describe('8회차 S8-2: 포화 안내', () => {
  it('saturationText — 담지 못한 값이 없으면 null · 주소가 모자라면 조회 계정 전부 · 태그만이면 범위 계정 · 보내는 곳 많은 순 3곳', () => {
    expect(V.saturationText({ short: { h: 0, t: 0 } })).toBe(null);
    expect(V.saturationText({})).toBe(null);
    const a = V.saturationText({ short: { h: 5, t: 0 }, sources: [{ source: 'collector:edge-us', values: 20000 }, { source: 'central', values: 3 }, { source: 'collector:x', values: 2 }, { source: 'collector:y', values: 1 }] });
    expect(a.text).toMatch(/^조회 계정의 랙 실장도가 지금 열리지 않습니다\(가림 재료 주소 5건을 담지 못함 — 503\)/);   // 11회차 W11-1: 종류별 수
    expect(a.text).toContain('수집 서버 ‘edge-us’ 20,000건 · 중앙 등록부 3건 · 수집 서버 ‘x’ 2건');
    expect(a.text).not.toContain('‘y’');
    expect(a.text).not.toContain('`');
    expect(V.saturationText({ short: { h: 0, t: 7 } }).text).toMatch(/^범위가 정해진 조회 계정의/);
    expect(V.saturationText({ short: { h: '3', t: null } })).toBe(null);
  });
  it('seenCapText — 메모리 몫이 종류 하나라도 90% 이상 차면 경고(9회차 F4 — 종류별로 견준다)', () => {
    expect(V.seenCapText({ hosts: 1, tags: 1, max: 200000, overflow: 45000, overflowBy: { h: 45000, t: 0 }, overMax: 50000 }).warn).toBe(true);
    expect(V.seenCapText({ hosts: 1, tags: 1, max: 200000, overflow: 44999, overflowBy: { h: 44999, t: 0 }, overMax: 50000 }).warn).toBe(false);
    expect(V.seenCapText({ hosts: 1, tags: 1, max: 200000, overflow: 50000, overflowBy: { h: 50000, t: 0 } }).warn).toBe(false);
  });
  it('배선 — 기록 관리 창이 포화 안내를 alert 로 그린다', () => {
    expect(seen).toContain('const sat = saturationText(material);');
    expect(seen).toContain("{sat ? <div role=\"alert\" style={{ fontSize: 12, color: 'var(--red)', lineHeight: 1.6, overflowWrap: 'anywhere' }}>{sat.text}</div> : null}");
  });
});
