/**
 * OS 보안 점검 화면(OsSecurityTool.jsx) 구조 스윕 — 반증 2회차(화면 파일 변이 13개가 전부 살아남음).
 *
 * 웹 시험 환경은 node(jsdom 없음)라 이 화면을 그릴 수 없다. 판정은 osSecurityState.js 로 빼서 그쪽 시험이 보고,
 * 여기서는 **순수 함수로 뺄 수 없는 구조**(key · effect 의 타이머 정리 · deps · 잠금 · 순수 함수를 실제로 부르는지)를
 * 주석을 뗀 본문에서 고정한다. 이 저장소의 소스 스윕 관행(web/src/test/_stripComments.js).
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { stripComments } from '../../test/_stripComments.js';

const SRC = stripComments(fs.readFileSync(new URL('./OsSecurityTool.jsx', import.meta.url), 'utf8'));
/** 이름 붙은 함수 컴포넌트 본문(다음 최상위 function 까지). */
function fnBody(name) {
  const re = new RegExp(`\\n(?:export default )?function ${name}\\(`);
  const m = re.exec(SRC);
  if (!m) throw new Error(`${name} 없음`);
  const rest = SRC.slice(m.index + 1);
  const next = rest.slice(1).search(/\n(?:export default )?function [A-Z]\w*\(/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}
const MAIN = fnBody('OsSecurityTool');
const TARGETS = fnBody('Targets');
const DETAIL = fnBody('TargetDetail');
const CHECKS = fnBody('Checks');
const SETTINGS = fnBody('Settings');
const SERVICE = fnBody('Service');
const INSTALL = fnBody('InstallGuide');
/** useEffect( … ) 한 덩어리를, 그 안에 needle 이 든 것으로 찾는다 — 돌려주는 것: 본문 · deps 글. */
function effectWith(body, needle) {
  let i = 0;
  for (;;) {
    const at = body.indexOf('useEffect(', i);
    if (at < 0) return null;
    let depth = 0; let j = at + 'useEffect'.length;
    for (; j < body.length; j += 1) { const c = body[j]; if (c === '(') depth += 1; else if (c === ')') { depth -= 1; if (depth === 0) break; } }
    const chunk = body.slice(at, j + 1);
    if (chunk.includes(needle)) { const dm = /\],?\s*\)$/.exec(chunk) && chunk.slice(chunk.lastIndexOf('['), chunk.lastIndexOf(']') + 1); return { chunk, deps: dm || '' }; }
    i = j + 1;
  }
}

describe('OsSecurityTool 구조(반증 2회차)', () => {
  it('J1 대상 상세는 대상마다 새 인스턴스(key) — 앞 대상의 폼이 다른 대상에 저장되던 높음 결함(W1)', () => {
    expect(TARGETS).toMatch(/<TargetDetail key=\{sel\} id=\{sel\}/);
  });
  it('J2 · J10 · R1 · R6 진행 폴링 — svcPollPlan 으로 정하고 · 응답마다(svcTick) 다시 걸고 · 타이머를 정리한다', () => {
    const e = effectWith(MAIN, 'svcPollPlan(');
    expect(e, '폴링 effect').not.toBeNull();
    expect(e.chunk).toMatch(/if \(!plan\.poll\) return undefined;/);
    expect(e.chunk).toMatch(/const id = setTimeout\(\(\) => \{ if \(!svcInflight\.current\) loadSvc\(\); \}, plan\.delay\);\s*return \(\) => clearTimeout\(id\);/);
    expect(e.chunk).toMatch(/watching: watchId != null/);
    for (const dep of ['running', 'watchId', 'svcTick', 'svcRead', 'loadSvc']) expect(e.deps.split(/[\s,[\]]+/)).toContain(dep);
    // 폴링 간격 숫자를 화면에 박지 않는다(상수는 osSecurityState)
    expect(MAIN).not.toMatch(/setTimeout\(loadSvc, \d/);
  });
  it('J4 · R1 회차 끝 — loadSvc 가 nextRunTrack 으로 판정하고, 끝나면 전체 현황 · 탭을 다시 읽고 시작 알림을 치운다', () => {
    expect(MAIN).toMatch(/const onRunEnded = useCallback\(\(\) => \{ load\(\); refreshTabs\(\); setMsg\(\(m\) => \(m\?\.kind === 'run' \? null : m\)\); \}/);
    expect(MAIN).toMatch(/const t = nextRunTrack\(track\.current, r\.j\?\.runner\);\s*setTrack\(t\.track, \{ svc: my - 1, base: seq\.current \}\);\s*if \(t\.ended\) onRunEnded\(\);/);
    // 202 를 받은 순간부터 그 회차를 지켜본다(빨리 끝나는 회차)
    expect(MAIN).toMatch(/if \(r\.status === 202\) \{\s*setTrack\(startedTrack\(r\.data\?\.runId\), \{ svc: svcSeq\.current, base: seq\.current \}\);/);
    // 전체 현황은 지켜보기 시작만(seed) — 끝 판정을 하지 않는다
    expect(MAIN).toMatch(/if \(maySeedFromBase\(sentAt, svcSent\.current\)\) setTrack\(seedRunTrack\(track\.current, r\.j\?\.runner\), \{ svc: svcSeq\.current, base: my - 1 \}\)/);
    expect(MAIN.match(/nextRunTrack\(/g)).toHaveLength(1);
    // '한 번 도는 것을 봐야 끝' 이던 옛 판정이 돌아오지 않게
    expect(MAIN).not.toMatch(/wasRunning/);
  });
  it('R6 · N1 진행 여부는 보낸 시각 · 지켜보는 회차 · 못 읽음으로 가른다 · 띠는 못 읽음을 알린다', () => {
    expect(MAIN).toMatch(/const runInfo = runningOf\(svc, base, svcAt, infoAt, \{ watching: watchId != null, svcStale: svcIsStale, watchId,/);
    // 보낸 시각을 요청 전에 적고 그 응답과 함께 반영(받은 시각 Date.now() 를 쓰지 않는다)
    expect(MAIN).toMatch(/const sentAt = Date\.now\(\);\s*baseInflight\.current = true; baseInflightNo\.current = my;\s*const r = await readJson\('\/tools\/os-security'\);/);
    expect(MAIN).toMatch(/const sentAt = Date\.now\(\);\s*svcInflight\.current = true;\s*const r = await readJson\('\/tools\/os-security\/service'\);/);
    expect(MAIN).not.toMatch(/set(Svc|Info)At\(Date\.now\(\)\)/);
    expect(MAIN).toMatch(/const svcIsStale = svcStale\(svcRead\);/);
    expect(MAIN).toMatch(/svcIsStale \? ` — 진행 상태를 읽지 못하고 있습니다/);
    expect(MAIN).toMatch(/<Service [^>]*svcAt=\{svcAt\}/);
    expect(SERVICE).toMatch(/serviceSource\(svc, svcFailed, baseService, svcFailed\)/);
  });
  it('R2 · R16 다시 읽기 실패는 가진 화면을 둔다 — 오류 상자는 처음 읽기 실패만 · ErrorBox 에 없는 prop(onRetry)을 넘기지 않는다', () => {
    expect(MAIN).toMatch(/const out = loadOutcome\(r, hasInfo\.current\);/);
    expect(MAIN).toMatch(/else if \(out === 'stale' && !errRef\.current\) setStale\(/);
    expect(MAIN).not.toMatch(/r\.s === 503 && r\.j/);
    expect(SRC).not.toMatch(/onRetry=/);
    expect(MAIN).toMatch(/if \(err\) return <div className="oss"><ErrorBox error=\{err\} \/>.*onClick=\{load\}>다시 읽기<\/button>/);
    expect(MAIN).toMatch(/\{stale && <div [^>]*>.*보이는 값은 \{fmtTime\(infoAt\)\} 기준/);
  });
  it('J9 503 본문의 권한으로 탭을 보인다 · J12 지금 점검 잠금을 늘 푼다', () => {
    expect(MAIN).toMatch(/const info = base \|\| down;/);
    expect(MAIN).toMatch(/\} finally \{ setRunBusy\(false\); \}/);
  });
  it('R3 상세에서 누른 다시 점검의 결과는 그 상세에(한쪽에만)', () => {
    expect(MAIN).toMatch(/const place = msgPlace\(msg, \{ tab, targetSel \}\);/);
    expect(MAIN).toMatch(/\{place === 'main' && <div className="oss-msg"/);
    expect(MAIN).toMatch(/runMsg=\{place === 'detail' \? msg : null\}/);
    expect(TARGETS).toMatch(/runMsg=\{runMsg\?\.from === sel \? runMsg : null\}/);
    expect(DETAIL).toMatch(/\{runMsg && <div className="oss-msg"/);
    expect(DETAIL).toMatch(/onClick=\{\(\) => onRun\(\[id\], id, d\?\.name\)\}/);
  });
  it('R14 한 번 연 탭은 숨겨 두고(언마운트하지 않음) 숨긴 탭은 새로 읽기 번호를 따라가지 않는다', () => {
    for (const k of ['targets', 'checks', 'settings']) {
      expect(MAIN).toMatch(new RegExp(`\\{shown\\('${k}'\\)[^\\n]*<div className="oss-pane" hidden=\\{tab !== '${k}'\\}>[^\\n]*reloadKey=\\{keyOf\\('${k}'\\)\\}`));
    }
    expect(MAIN).toMatch(/const keyOf = \(k\) => \(tab === k \? reloadKey : \(tabKeys\[k\] \?\? reloadKey\)\);/);
    expect(MAIN).toMatch(/setTabKeys\(\(p\) => syncTabKeys\(p, tab, reloadKey\)\)/);
    // 조건부로 그려 언마운트하던 옛 꼴이 돌아오지 않게
    expect(MAIN).not.toMatch(/\{tab === 'settings' && canWrite && <Settings/);
    expect(MAIN).not.toMatch(/\{tab === 'targets' && detail && <Targets/);
  });
  it('J6 · J5 · R4 설정 — 겹친 저장을 막고 · 편집 중이면 다시 읽기가 덮지 않고 · 보내는 중에는 주기 칸을 잠근다', () => {
    expect(SETTINGS).toMatch(/if \(busyRef\.current \|\| !s\?\.config\) return false;/);
    expect(SETTINGS).toMatch(/if \(!editedRef\.current\) setSched\(schedOf\(r\.j\.config\)\);/);
    for (const v of ["sched.enabled ? 'on' : 'off'", 'String(sched.weekday)', 'String(sched.hour)', 'sched.concurrency', 'sched.targetTimeoutSec']) {
      const at = SETTINGS.indexOf(`value={${v}}`);
      expect(at, v).toBeGreaterThan(0);
      expect(SETTINGS.slice(at, at + 160), v).toMatch(/disabled=\{saving\}/);
    }
  });
  it('R13 · J15 · R11 연장 폼 — 대상 이름 · 그 항목이 사라지면 닫음 · 기한 상한 · 예외 표 이름 칸 줄바꿈', () => {
    const e = effectWith(SETTINGS, 'extStillValid(');
    expect(e).not.toBeNull();
    expect(e.chunk).toMatch(/setExt\(null\)/);
    expect(SETTINGS).toMatch(/<b>연장 — \{ext\.name \|\| ext\.id\}<\/b>/);
    expect(SETTINGS).toMatch(/until: untilFromDays\(ext\.days, Date\.now\(\), limits\?\.maxDays\) \}, '기한을 연장했습니다'/);
    const exc = SETTINGS.slice(SETTINGS.indexOf('cfg.exceptions.map('));
    expect(exc).toMatch(/^[^\n]*\n\s*<tr key=\{x\.id\}><td className="oss-name">/);
  });
  it('J13 · R5 · R17 상세 — 저장 버튼은 writable · 응답의 새 판 · 범위 밖 다시 점검은 잠그고 이유를 보이는 글로', () => {
    expect(DETAIL).toMatch(/disabled=\{!writable \|\| form\.reason\.trim\(\)\.length < 2/);
    expect(DETAIL).toMatch(/setD\(\(x\) => withSavedRev\(x, r\.data\)\);/);
    expect(DETAIL).toMatch(/const rerunWhy = rerunBlockedText\(d\);/);
    expect(DETAIL).toMatch(/\{canWrite && !d\?\.exclusion && rerunWhy && <p className="oss-dim">/);
    expect(DETAIL).toMatch(/disabled=\{!rerunAllowed\(\{ d, err, disabled, busy: busy \|\| runBusy, running \}\)\}/);
  });
  it('J14 · J8 · R10 대상 목록 — 실패 때 앞 표를 지우고 · 오류 아래 Loading 없음 · 거르기 선택지는 마지막 성공 목록', () => {
    expect(TARGETS).toMatch(/else \{ setData\(null\); setErr\(errorText\(r\)\); \}/);
    expect(TARGETS).toMatch(/\{err \? null : !data \? <Loading label="대상 목록" \/> : \(/);
    expect(TARGETS).toMatch(/const vcs = useMemo\(\(\) => vcOptions\(names, vc\), \[names, vc\]\);/);
    expect(TARGETS).toMatch(/setNames\(r\.j\?\.vcNames \|\| \{\}\)/);
  });
  it('W4-5 · W4-2 · W4-4 · W4-7 — 요청 수는 같은 id 한 번 · 409 busy 지켜보기 · 다시 읽기 조회는 현황을 또 부르지 않음 · 가는 중이면 폴링 안 함', () => {
    // 화면은 지금 대상 하나만 보내 동작 시험으로는 같은 id 두 번을 만들 수 없다 — 넘겨 주는 줄을 고정한다(V9)
    expect(MAIN).toMatch(/const requested = requestedCount\(targetIds\);/);
    expect(MAIN).toMatch(/text: runStartedText\(r\.data, requested\)/);
    expect(MAIN).toMatch(/r\.data\?\.error === 'busy'\) setTrack\(startedTrack\(r\.data\?\.runId\)/);
    expect(MAIN).toMatch(/const reloadAll = useCallback\(\(\) => \{ load\(\); loadSvc\(\{ baseCovered: true \}\); refreshTabs\(\); \}/);
  });
  it('J7 고른 항목이 바뀌면 앞 본문을 비운다(W10)', () => {
    expect(CHECKS).toMatch(/setOne\(null\);\s*if \(!sel \|\| !detail\) return;/);
  });
  it('R8 · R9 단정 글 — 사유별 한 줄(downText)을 머리 · 전체 현황 · 읽는 중 · 설치 안내에', () => {
    expect(MAIN).toMatch(/const downLine = downText\(down\);/);
    expect(MAIN).toMatch(/<b>\{downLine\}<\/b>/);
    expect(SRC).not.toMatch(/보안 서비스가 없어 점검 결과를/);
    expect(CHECKS).toMatch(/disabled \? <p className="oss-dim">\{downLine\}<\/p>/);
    expect(SETTINGS).toMatch(/disabled \? <p className="oss-dim">\{downLine\} /);
    expect(INSTALL).toMatch(/missingTexts\(reason\)\.kpi/);
    expect(INSTALL).not.toMatch(/여전히 '설치 필요'/);
  });
  it('화면 규약 — 문구에 백틱 없음 · uppercase 없음 · 표는 STable', () => {
    const jsx = SRC.replace(/`[^`]*`/g, '');   // 템플릿 리터럴 자체는 코드
    expect(/<table/.test(SRC)).toBe(false);
    expect(/>[^<{]*`[^<{]*</.test(jsx)).toBe(false);
    const css = fs.readFileSync(new URL('./osSecurity.css', import.meta.url), 'utf8');
    expect(/text-transform:\s*uppercase/i.test(css)).toBe(false);
    expect(css).toMatch(/\.oss-pane\[hidden\] \{ display: none !important; \}/);
  });
});
