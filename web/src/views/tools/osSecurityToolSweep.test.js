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
import { expiredR } from '../../test/_osSecWatchKit.js';
import { API_401_MESSAGE, errorText, SESSION_CHANGED_TEXT } from './osSecurityText.js';
import { writeFailed } from './osSecurityState.js';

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
/** 지켜보기 실행기(useWatch) — 소문자 이름이라 fnBody 의 경계(대문자 함수)와 따로 자른다. */
const WATCH = (() => { const at = SRC.indexOf('\nfunction useWatch('); const end = SRC.indexOf('\nexport default function OsSecurityTool('); if (at < 0 || end < at) throw new Error('useWatch 없음'); return SRC.slice(at + 1, end); })();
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
  it('J2 · J10 · R1 · R6 진행 폴링 — 시계는 timerPlan 이 정하고 · key 가 바뀔 때만(응답마다) 다시 걸고 · 정리한다 · 시계 사건은 reduce 가 거른다', () => {
    expect(WATCH).toMatch(/const plan = timerPlan\(s\);/);
    const e = effectWith(WATCH, "type: 'tick'");
    expect(e, '시계 effect').not.toBeNull();
    expect(e.chunk).toMatch(/if \(planKey == null\) return undefined;/);
    expect(e.chunk).toMatch(/const id = setTimeout\(\(\) => send\(\{ type: 'tick', key: planKey \}\), planDelay\);\s*return \(\) => clearTimeout\(id\);/);
    for (const dep of ['planKey', 'planDelay', 'send']) expect(e.deps.split(/[\s,[\]]+/)).toContain(dep);
    // 폴링 간격 숫자를 화면에 박지 않는다(상수는 osSecurityWatch) · 화면 본문에는 시계가 없다
    expect(WATCH).not.toMatch(/setTimeout\([^;]*,\s*\d/);
    expect(MAIN).not.toMatch(/setTimeout\(/);
  });
  it('J4 · R1 · W7-2 · W7-3 · W8 회차 끝 — reduce 가 끝 처리 수(ends)를 올리면 실행기가 탭을 다시 읽는다 · 알림의 수명은 상태 기계의 notice 만(화면은 읽기만) · 규칙은 화면에 없다', () => {
    expect(MAIN).toMatch(/const onEnded = useCallback\(\(\) => \{ refreshTabs\(\); \}, \[refreshTabs\]\);/);
    expect(MAIN).toMatch(/const \[w, send\] = useWatch\(onEnded\);/);
    expect(WATCH).toMatch(/const next = reduce\(prev, \{ \.\.\.ev, now: Date\.now\(\) \}\);\s*if \(next === prev\) return prev;/);
    expect(WATCH).toMatch(/if \(next\.ends > prev\.ends\) onEnded\(\);\s*setS\(next\);\s*return next;/);
    // 반증 8회차: 화면이 알림을 지켜보기에 묶던 꼴(onWatch · noticeEpoch · noticeLive · lastRun)이 돌아오지 않게 — 알림은 shownMsg(msg, w.notice) 로 읽기만
    for (const old of ['onWatch', 'noticeEpoch', 'noticeLive', 'watchKey', 'lastRun?.', 'RUN_ALREADY_ENDED']) expect(SRC.includes(old), old).toBe(false);
    // (반증 13회차 W13-3: 결과 모름 알림도 상태 기계의 unk 가 수명을 갖는다 — 예전 기대값 'shownMsg(msg, w.notice)' 는 그 전 판)
    expect(MAIN).toMatch(/const live = shownMsg\(msg, w\.notice, w\.unk\);/);
    // M15(반증 7회차 W7-6 다): 화면을 떠난 뒤에는 어떤 사건도 상태를 바꾸지 않는다 — 늦게 닿은 지금 점검 응답이 /service 를 보내지 않게(동작 시험 'M15' 가 실제로 본다)
    expect(WATCH).toMatch(/const send = useCallback\(\(ev\) => \{\s*const b = box\.current;\s*if \(!b\.alive\) return null;/);
    // 202 · 409 의 지켜보기는 reduce 가 — 화면은 보냄(post) · 응답(run)을 사건으로 보낸 뒤 알림을 그 결과의 지켜보기에 묶는다(W7-1 · W7-3)
    // (반증 12회차 W12-1: 본문의 '정지 대상' 선택은 post 사건이 돌려준 상태 기계의 값(post.retry)으로 만든다 — 11회차의 화면 상태 retryStopped · retryStoppedSpent 를 걷어 냄 ·
    //  W12-2: 응답의 결과는 runOutcome(writeOutcome 한 벌)로 가르고 넘김 여부도 사건에 싣는다 — 예전 기대값 'status === 202' · 'run, status, data' 는 그 전 판)
    // (메인 결정 2026-12-13: 선택을 실은 POST 마다 표지 clientRef — 화면이 crypto 로 만들어 post 사건에 넘기고, 상태 기계가 실을지 정한 값으로 본문을 만든다)
    // (13회차 메인 결정 ①: 표지는 모든 POST 에 — 예전 기대값 'ref: full ? pickRef() : null')
    expect(MAIN).toMatch(/const full = !\(Array\.isArray\(targetIds\) && targetIds\.length > 0\);\n\s*const sent = send\(\{ type: 'post', full, ref: pickRef\(\) \}\);\n\s*const body = runBody\(targetIds, sent\?\.post\?\.retry === true, sent\?\.post\?\.ref\);\n\s*const r = await sendJsonStatus\('\/tools\/os-security\/run', 'POST', body\)\.catch\(writeFailed\);\n\s*const o = runOutcome\(r\);/);
    expect(MAIN).toMatch(/\n\s*const st = send\(\{ type: 'run', status: r\.status, data: r\.data, redirected: !!r\.redirected \}\);/);
    expect(MAIN).toMatch(/const seq = st && st\.notice \? st\.notice\.seq : null;/);
    // (13회차 메인 결정 ②: 선택을 싣지 않은 POST(held)면 결과 글 끝에 그 사실 — tail)
    expect(MAIN).toMatch(/const tail = \(t\) => \(sent\?\.post\?\.held \? heldLine\(t\) : t\);/);
    expect(MAIN).toMatch(/if \(o === 'ok'\) setMsg\(\{ tone: 'ok', seq, from, fromName, text: tail\(runStartedText\(r\.data, requested\)\) \}\);/);
    // (반증 13회차 W13-3: 결과 모름 알림은 상태 기계 unk 의 번호에 둔다 — 서버가 그 POST 의 표지를 가진 회차를 보이면 '확인함' 으로 바뀐다 · 예전 기대값 'seq: busy ? seq : null')
    expect(MAIN).toMatch(/const useq = st && st\.unk \? st\.unk\.seq : null;/);
    expect(MAIN).toMatch(/setMsg\(\{ tone: o === 'unknown' \? 'warn' : 'bad', seq: busy \? seq : o === 'unknown' \? useq : null, from, fromName, text: tail\(text\) \}\);/);
    // 처음 열 때 전체 현황 + /service(open) · 오류 상자로 바뀌면 연 탭 기억을 비운다(W3-5) · 마지막 회차 줄은 지금 회차와 같은 값(lastRunTail)
    expect(WATCH).toMatch(/b\.alive = true;\s*send\(\{ type: 'open' \}\);/);
    expect(MAIN).toMatch(/useEffect\(\(\) => \{ if \(err\) setVisited\(new Set\(\)\); \}, \[err\]\);/);
    // (사용자 결정 3 · 반증 13회차: 마지막 회차 줄의 '정지 대상도 시도' 표지 — lastRetry 는 실행기 칸에서 같은 id 로 찾은 서버 값)
    expect(MAIN).toMatch(/<Overview ov=\{ov\} vcName=\{vcName\} running=\{rv\?\.kind === 'run' \? rv\.run : rv \? \{ id: rv\.id \} : null\} lastRetry=\{lastRetry\} \/>/);
    // 규칙을 ref 여러 개로 나눠 갖던 옛 꼴이 돌아오지 않게 — 화면 본문에 ref 없음 · 실행기는 상자 하나
    expect(MAIN).not.toMatch(/useRef\(/);
    expect(WATCH.match(/useRef\(/g)).toHaveLength(1);
    for (const old of ['nextRunTrack', 'runningOf', 'svcPollPlan', 'maySeedFromBase', 'reloadBaseOnSvcFail', 'baseEndsWatch', 'wasRunning', 'setTrack']) expect(SRC).not.toMatch(new RegExp(old));
  });
  it('R6 · N1 · W6-3 진행 띠 · 머리 · 지금 점검 설명은 runView 하나를 runStateText 하나가 글로 — 보낸 시각은 실행기가 사건에 싣는다', () => {
    expect(MAIN).toMatch(/const rv = runView\(w\);/);
    expect(MAIN).toMatch(/const rt = runStateText\(rv, fmtTime\);/);
    expect(MAIN).toMatch(/\{rt && <div className="oss-run" role="status"><Dot tone="warn" \/> \{rt\.band\}<\/div>\}/);
    expect(MAIN).toMatch(/\{rt \? <span className="oss-dim">\{rt\.head\}<\/span> :/);
    expect(MAIN).toMatch(/title=\{down \? downLine : rt \? rt\.title :/);
    expect(MAIN).toMatch(/runTitle=\{rt\?\.title\}/);
    expect(DETAIL).toMatch(/title=\{rerunWhy \|\| \(running \? runTitle : undefined\)\}/);
    // 띠 글을 화면이 따로 짓지 않는다(세 곳이 같은 말 — W6-3)
    expect(MAIN).not.toMatch(/점검 중 —|진행 상태를 묻는 중|회차를 세우는 중|이미 돌고 있습니다/);
    // 보낸 시각은 사건 하나에서만(실행기) — 받은 시각을 적는 길이 없다
    expect(SRC.match(/now: Date\.now\(\)/g)).toHaveLength(1);
    expect(MAIN).not.toMatch(/set(Svc|Info)At\(/);
    expect(MAIN).toMatch(/<Service [^>]*svcAt=\{svcAt\}/);
    expect(SERVICE).toMatch(/serviceSource\(svc, svcFailed, baseService, svcFailed\)/);
  });
  it('R2 · R16 다시 읽기 실패는 가진 화면을 둔다 — 오류 상자는 처음 읽기 실패만 · ErrorBox 에 없는 prop(onRetry)을 넘기지 않는다', () => {
    // 읽기 결과(ok · down · stale · error)는 reduce 가 가른다(loadOutcome) — 화면은 상태를 그리기만
    expect(MAIN).not.toMatch(/loadOutcome\(/);
    expect(MAIN).not.toMatch(/r\.s === 503 && r\.j/);
    expect(SRC).not.toMatch(/onRetry=/);
    // 오류 상자의 다시 읽기는 사람의 동작 — 두 경로(reload)를 묻는다(반증 10회차 W10-1: 전체 현황만(reloadBase) 물어 권한이 돌아와도 /service 403 이 남았다)
    expect(MAIN).toMatch(/if \(err\) return <div className="oss"><ErrorBox error=\{err\} \/>.*onClick=\{reloadFromErr\}>다시 읽기<\/button>/);
    expect(MAIN).toMatch(/const reloadFromErr = useCallback\(\(\) => send\(\{ type: 'reload' \}\), \[send\]\);/);
    expect(MAIN).not.toMatch(/type: 'reloadBase' \}\), \[send\]\)/);
    expect(MAIN).toMatch(/\{stale && <div [^>]*>.*보이는 값은 \{fmtTime\(infoAt\)\} 기준/);
  });
  it('J9 503 본문의 권한으로 탭을 보인다 · J12 지금 점검 잠금을 늘 푼다', () => {
    expect(MAIN).toMatch(/const info = base \|\| down;/);
    expect(MAIN).toMatch(/\} finally \{ setRunBusy\(false\); \}/);
  });
  it('R3 상세에서 누른 다시 점검의 결과는 그 상세에(한쪽에만)', () => {
    expect(MAIN).toMatch(/const place = msgPlace\(live, \{ tab, targetSel \}\);/);
    expect(MAIN).toMatch(/\{place === 'main' && <div className="oss-msg" style=\{\{ borderColor: toneVar\(live\.tone\) \}\}>\{msgText\(live, place\)\}/);
    expect(MAIN).toMatch(/runMsg=\{place === 'detail' \? live : null\}/);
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
  it('W4-5 · W4-2 · W4-4 · W4-7 · W6-3 — 요청 수는 같은 id 한 번 · 지켜보기는 reduce · 같은 경로는 동시에 하나(끊고 새로) · 세우는 중 알림은 같은 말', () => {
    // 화면은 지금 대상 하나만 보내 동작 시험으로는 같은 id 두 번을 만들 수 없다 — 넘겨 주는 줄을 고정한다(V9)
    expect(MAIN).toMatch(/const requested = requestedCount\(targetIds\);/);
    expect(MAIN).toMatch(/runStartedText\(r\.data, requested\)/);
    // 세우는 중의 409 busy 알림은 띠와 같은 말(W6-3) · 다시 읽기는 사건 하나(전체 현황 + /service — 덮음은 reduce)
    // (반증 12회차 W12-2: 409 는 그 POST 의 답일 때만 — 앞단이 넘긴 응답이면 결과 모름. 예전 기대값 'r.status === 409 ? busyText' 는 그 전 판)
    expect(MAIN).toMatch(/const is409 = o === 'refused' && r\.status === 409;/);
    expect(MAIN).toMatch(/\(is409 \? busyText\(r\.data\) : null\) \|\| writeFailText\(r, o, '점검을 시작했는지'\)/);
    expect(MAIN).toMatch(/const reloadAll = useCallback\(\(\) => \{ send\(\{ type: 'reload' \}\); refreshTabs\(\); \}/);
    // W4-7 · I1: 실행기는 같은 경로에 가던 요청을 끊고 새로 보낸다 · 끊긴 응답은 버린다 · 화면을 떠나면 모두 끊는다
    expect(WATCH).toMatch(/for \(const \{ path, no \} of next\.out\) \{\s*if \(b\.live\[path\]\) b\.live\[path\]\.abort\(\);/);
    expect(WATCH).toMatch(/readJson\(WATCH_PATH\[path\], undefined, ctl\.signal\)\.then\(\(r\) => \{\s*if \(ctl\.signal\.aborted\) return;/);
    expect(WATCH).toMatch(/send\(\{ type: 'reply', path, no, r \}\);/);
    expect(WATCH).toMatch(/return \(\) => \{ b\.alive = false; for \(const k of Object\.keys\(b\.live\)\) \{ if \(b\.live\[k\]\) b\.live\[k\]\.abort\(\); \}/);
    expect(SRC).toMatch(/fetchJson\(path, params \|\| \{\}, signal, \{ retries: 0 \}\)/);
  });
  it('W10-2 — 실제 401 의 꼴: api.js fetchJson 은 상태 없는 Error(글은 osSecurityText 의 API_401_MESSAGE)를 던지고 화면 readJson 은 e.status 를 s 로 싣는다', () => {
    // 상태 기계는 401 가지를 두지 않는다(isDenied = 403) — 그 전제가 api.js 원문과 맞는지 여기서 대조한다. api.js 가 401 에 상태를 달면 이 시험이 먼저 깨진다
    // (그때는 화면이 남는 401 — 다음 요청이 지금 토큰 — 을 거절로 볼지 다시 정해야 한다). 시험 도우미의 'svc 401' 은 이 꼴이다(expiredR)
    const API = stripComments(fs.readFileSync(new URL('../../api.js', import.meta.url), 'utf8'));
    const at = API.indexOf('export async function fetchJson(');
    expect(at).toBeGreaterThan(0);
    const body = API.slice(at, API.indexOf('\nexport ', at + 10));
    const lines = body.split('\n').filter((l) => /res\.status === 401/.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`throw new Error('${API_401_MESSAGE}');`);
    expect(lines[0]).not.toMatch(/status:|Object\.assign|HttpError/);
    expect(SRC).toMatch(/catch \(e\) \{ return \{ ok: false, s: e\?\.status, j: e\?\.body \|\| null, e \}; \}/);
    const r = expiredR();
    expect([r.ok, r.s, r.j, r.e.message, 'status' in r.e]).toEqual([false, undefined, null, API_401_MESSAGE, false]);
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

/**
 * 반증 11회차 W11-6 — 10회차에 메인이 더한 화면(정지 대상 선택 · 판정 기준 · 지난 예외 · 진단 · 설치 안내)의 배선. 반증의 화면 변이 21개가 모두 살아남았다
 * (Text · State · Sweep 시험이 순수 함수만 봤다). 여기서는 그 배선 줄을 고정하고, 동작은 scripts/ui-fit/osSecurityBehavior.cjs 'W11-' 시험이 실제 화면에서 본다.
 */
describe('OsSecurityTool 배선(반증 11회차 W11-6 · W11-1 · W11-3 · W11-4)', () => {
  // 반증 12회차 W12-1(계약 C8): 선택은 상태 기계의 pick 이 갖는다 — 체크는 w.pick.on · 바꾸면 pick 사건 · 고른 동안 글은 결과를 모르는 동안(pickPending)도 밝힌다.
  // 예전 기대값(화면 상태 retryStopped · setRetryStopped · retryStoppedSpent(body, r.status))은 202 에서만 풀던 11회차 판이다
  it('J1 · J10 · J11 · W11-1 · W12-1 정지 대상 선택 — 쓰기 권한일 때만 · 지금 점검과 같은 잠금 · 고른 동안 글 · 선택은 상태 기계의 것', () => {
    expect(MAIN).toMatch(/const runLock = runLocked\(\{ down, running, runBusy \}\);/);
    // (반증 14회차 W14-1 · 사용자 결정 16회차: 체크 · 글은 그리는 때의 시각으로 시간 상한을 건 값 pk(pickAt — 하루가 지나면 내린 값) · 예전 기대값 'checked={w.pick.on}')
    expect(MAIN).toMatch(/const pickNow = Date\.now\(\); const pk = pickAt\(w, pickNow\);/);
    expect(MAIN).toMatch(/\{canWrite && <label className="oss-check"><input type="checkbox" checked=\{pk\.on\} disabled=\{runLock\} onChange=\{\(e\) => send\(\{ type: 'pick', on: e\.target\.checked \}\)\} \/>정지 대상도 다시 시도<\/label>\}/);
    expect(MAIN).toMatch(/\{canWrite && <button type="button" className="btn primary" disabled=\{runLock\} onClick=\{\(\) => startRun\(\)\}/);
    // (13회차 메인 결정 ②: 결과를 모르는 선택 POST 가 있는 동안(pickHeld) 글의 머리가 '싣지 않습니다' — 보냄 사건과 같은 판정 · 14회차: 같은 시각 pickNow 로)
    expect(MAIN).toMatch(/\{canWrite && pk\.on && <p className="oss-dim">\{retryStoppedText\(true, pickPending\(w\), pk\.lapsed, pickHeld\(w, pickNow\)\)\}<\/p>\}/);
    // 하루가 지나 내린 선택 — 그 사실과 다시 고르는 법(사용자 결정 16회차의 글) · 내린 표지의 회차가 선택을 실었다고 보였으면 그 사실(반증 16회차 W16-1 — 상태 기계의
    // agedCarried 를 그린 값 pk 에서 · 예전 기대값 '{PICK_AGED_TEXT}' 는 그 회차가 정지 대상도 시도한다는 사실 없이 '필요하면 다시 고르세요' 만 보였다)
    expect(MAIN).toMatch(/\{canWrite && !pk\.on && pk\.aged && <p className="oss-dim">\{pickAgedText\(pk\.agedCarried\)\}<\/p>\}/);
    expect(SRC.includes('PICK_AGED_TEXT')).toBe(false);
    // 그리는 판정에 상태의 선택을 그대로 쓰지 않는다(그린 때 ≠ 누른 때 — 시간 상한을 건 값만)
    expect(MAIN).not.toMatch(/w\.pick\.on|w\.pick\.lapsed|Date\.now\(\)\)\)/);
    // 잠금 조건을 화면 곳곳에 다시 쓰지 않는다(한 곳 — runLocked)
    expect(MAIN).not.toMatch(/disabled=\{!!down \|\| running \|\| runBusy\}/);
    // 화면은 선택을 따로 들지 않는다 — 푸는 규칙이 두 곳이면 202 를 잃은 길이 다시 생긴다(W12-1)
    for (const old of ['retryStoppedSpent', 'setRetryStopped', 'useState(false); // 정지']) expect(SRC.includes(old), old).toBe(false);
    expect(SRC.match(/type: 'pick'/g)).toHaveLength(1);
  });
  it('J2 · J3 · J13 · W12-1 지금 점검 본문 — runBody(대상, 상태 기계가 정한 선택) 하나로 · 선택을 화면 상태로 들지 않아 deps 에 없다(낡은 값이 생기지 않는다)', () => {
    expect(MAIN).toMatch(/const body = runBody\(targetIds, sent\?\.post\?\.retry === true, sent\?\.post\?\.ref\);/);
    // 표지는 화면만 만든다(상태 기계는 무작위를 쓰지 않는다 — 순수) · 한 곳
    expect(SRC.match(/pickRef\(\)/g)).toHaveLength(1);
    const WS2 = stripComments(fs.readFileSync(new URL('./osSecurityWatch.js', import.meta.url), 'utf8'));
    expect(WS2).not.toMatch(/Math\.random|getRandomValues|pickRef\(/);
    expect(MAIN.match(/runBody\(/g)).toHaveLength(1);
    const at = MAIN.indexOf('const startRun = useCallback(');
    expect(at).toBeGreaterThan(0);
    const end = MAIN.indexOf('\n  }, [', at);
    expect(MAIN.slice(end, MAIN.indexOf(']);', end) + 3)).toBe('\n  }, [send]);');
  });
  it('W12-1 자동으로 다시 보내지 않는다 — 지금 점검(POST /run)은 사람이 누른 버튼에서만(상태 기계는 POST 를 보내지 않는다 · 실행기의 경로는 두 읽기뿐)', () => {
    expect(SRC.match(/sendJsonStatus\('\/tools\/os-security\/run'/g)).toHaveLength(1);
    // startRun 을 부르는 곳은 머리의 '지금 점검' 버튼과 상세의 '이 대상만 다시 점검' 버튼(onRun)뿐 — effect · 응답 처리에서 부르지 않는다
    expect(SRC.match(/startRun\(/g)).toHaveLength(1);
    expect(MAIN).toMatch(/onClick=\{\(\) => startRun\(\)\}/);
    expect(SRC.match(/onRun\(/g)).toHaveLength(1);
    expect(DETAIL).toMatch(/onClick=\{\(\) => onRun\(\[id\], id, d\?\.name\)\}/);
    expect(SRC).toMatch(/const WATCH_PATH = Object\.freeze\(\{ base: '\/tools\/os-security', svc: '\/tools\/os-security\/service' \}\);/);
    expect(WATCH).toMatch(/readJson\(WATCH_PATH\[path\], undefined, ctl\.signal\)/);
    const WS = stripComments(fs.readFileSync(new URL('./osSecurityWatch.js', import.meta.url), 'utf8'));
    expect(WS).not.toMatch(/\bfetch\(|sendJson|['"`]\/tools|\/run['"`]/);
  });
  it('W12-4 쓰기 성공은 전체 현황만(reloadBase) — 다시 읽기(reload)로 바꾸면 저장마다 /service 를 물어 403 의 \'사람의 동작에만\' 이 깨진다(I9)', () => {
    expect(MAIN).toMatch(/const onChanged = useCallback\(\(\) => \{ send\(\{ type: 'reloadBase' \}\); refreshTabs\(\); \}, \[send, refreshTabs\]\);/);
    expect(MAIN.match(/type: 'reloadBase'/g)).toHaveLength(1);
    // reload 사건을 보내는 곳은 사람의 다시 읽기 둘(머리 · 다시 읽기 실패 줄 = reloadAll, 오류 상자 = reloadFromErr)뿐
    expect(MAIN.match(/type: 'reload' /g)).toHaveLength(2);
    expect(MAIN).toMatch(/const reloadFromErr = useCallback\(\(\) => send\(\{ type: 'reload' \}\), \[send\]\);/);
    // 두 쓰기(상세 · 설정)는 성공에서 onChanged 를 부른다 — 다른 사건을 직접 보내지 않는다
    expect(DETAIL).toMatch(/setForm\(null\); onChanged\?\.\(\);/);
    expect(SETTINGS).toMatch(/onChanged\?\.\(\);\s*return true;/);
    expect(DETAIL + SETTINGS).not.toMatch(/send\(/);
  });
  it('W12-2 세 쓰기의 결과는 writeOutcome 한 벌(settingsOutcome · runOutcome) — 상태만 보고 성공으로 읽지 않는다(앞단 303 · JSON 아닌 200)', () => {
    expect(SRC).not.toMatch(/r\.status === 200|r\.status === 202/);
    expect(DETAIL.match(/const o = settingsOutcome\(r\);/g)).toHaveLength(1);
    expect(SETTINGS.match(/const o = settingsOutcome\(r\);/g)).toHaveLength(1);
    expect(MAIN.match(/const o = runOutcome\(r\);/g)).toHaveLength(1);
    expect(DETAIL).toMatch(/if \(o === 'ok'\) \{/);
    expect(SETTINGS).toMatch(/if \(o === 'ok'\) \{/);
    expect(DETAIL).toMatch(/setNote\(\{ tone: o === 'unknown' \? 'warn' : 'bad', text: writeFailText\(r, o, '저장됐는지'\) \}\);/);
    expect(SETTINGS).toMatch(/setNote\(\{ tone: o === 'unknown' \? 'warn' : 'bad', text: writeFailText\(r, o, '저장됐는지'\) \}\);/);
    // 공용 판정을 화면 파일에 다시 쓰지 않는다(판정 코어는 하나 — 상태 기계 · 화면 판정은 osSecurityState 가 writeOutcome.js 를 부른다)
    const ST = stripComments(fs.readFileSync(new URL('./osSecurityState.js', import.meta.url), 'utf8'));
    expect(ST).toMatch(/import \{ writeOutcome \} from '\.\.\/\.\.\/writeOutcome\.js';/);
    expect(SRC).not.toMatch(/redirected \?|\.redirected\)/);
  });
  // 반증 13회차 — 사용자 결정 3(회차 표지) · W13-4(주기 설정 '모름' 뒤 다시 읽은 값과 견줌)의 배선. 동작은 osSecurityBehavior.cjs 'W13-' 시험이 실제 화면에서 본다
  it('결정 3 · W13-4 — 마지막 회차의 정지 대상 표지는 실행기 칸에서 같은 id 로(머리 · 전체 현황 줄 두 곳) · 주기 설정 모름은 보낸 값을 두고 다음 읽기가 견준다', () => {
    expect(MAIN).toMatch(/const lastRetry = runRetryOf\(w, ov\?\.lastRun\);/);
    expect(MAIN).toMatch(/\{triggerText\(last\.run\.trigger\)\}\{retryTail\(lastRetry\)\}\{last\.tail\}/);
    const OV = fnBody('Overview');
    expect(OV).toMatch(/function Overview\(\{ ov, vcName, running, lastRetry \}\)/);
    expect(OV).toMatch(/\{triggerText\(ov\.lastRun\.trigger\)\}\{retryTail\(lastRetry\)\}\{lastRunTail\(ov\.lastRun, running\)\}/);
    // 띠 · 지금 회차 머리는 runStateText 가(같은 말 — W6-3) · 보안 서비스 탭의 '이 포탈이 마지막으로 돌린 회차' 줄도(반증 14회차 W14-4 · 메인 결정 16회차 — 예전 기대값 2곳)
    expect(SRC.match(/retryTail\(/g)).toHaveLength(3);
    expect(SERVICE).toMatch(/이 포탈이 마지막으로 돌린 회차: \{fmtTime\(svc\.runner\.last\.started\)\} · \{triggerText\(svc\.runner\.last\.trigger\)\}\{retryTail\(svc\.runner\.last\.retryStopped\)\}\{runCountText\(svc\.runner\.last\)\}/);
    // 주기 설정 — 모름이면 보낸 값을 두고 · 다음 읽기(성공)가 서버 값과 견줘 표시를 바로잡는다 · 새 저장 · 되돌리기는 그 기억을 비운다
    // (반증 14회차 W14-2: 기억에 그 모름 응답을 받은 때 마지막으로 보낸 읽기 번호를 함께 둔다 — 그 뒤에 보낸 읽기만 견준다 · 예전 기대값 'unknownSched.current = req')
    expect(SETTINGS).toMatch(/if \(o === 'unknown' && schedule\) unknownSched\.current = \{ req, after: seq\.current \};\n\s*setNote\(\{ tone: o === 'unknown' \? 'warn' : 'bad', text: writeFailText\(r, o, '저장됐는지'\) \}\);/);
    expect(SETTINGS).toMatch(/const my = \+\+seq\.current;/);
    expect(SETTINGS).toMatch(/const u = unknownSched\.current; const cmp = schedSettle\(u, my, r\.j\?\.config\);/);
    expect(SETTINGS).not.toMatch(/schedCompare\(/);
    expect(SETTINGS).toMatch(/if \(cmp\) \{\n\s*unknownSched\.current = null;\n\s*const later = cmp === 'same' && editedRef\.current && !schedSameAsSent\(schedNow\.current, u\.req\);\n\s*if \(cmp === 'same' && !later\) \{ editedRef\.current = false; setEdited\(false\); \}\n\s*setNote\(\{ tone: cmp === 'same' \? 'ok' : 'warn', text: schedSettledText\(cmp, \{ later, cfg: r\.j\.config, offsetMin: r\.j\.offsetMin \}\) \}\);\n\s*\}\n\s*if \(!editedRef\.current\) setSched\(schedOf\(r\.j\.config\)\);/);
    expect(SETTINGS).toMatch(/busyRef\.current = true; setSaving\(true\); setNote\(null\); unknownSched\.current = null;/);
    expect(SETTINGS).toMatch(/const revertSched = useCallback\(\(\) => \{ editedRef\.current = false; setEdited\(false\); unknownSched\.current = null;/);
    expect(SETTINGS).toMatch(/const schedNow = useRef\(null\); schedNow\.current = sched;/);
  });
  it('J4 vCenter 표 겹침 열 — 머리 순서와 같은 자리에 busy(못 읽음 값이 아님 · 없으면 정렬 뒤로)', () => {
    const OV = fnBody('Overview');
    expect(OV).toMatch(/<th>못 읽음<\/th><th>겹침<\/th><th>판정 부족<\/th>/);
    expect(OV).toMatch(/<td data-sort=\{v\.unread\}>\{n\(v\.unread\)\}<\/td><td data-sort=\{v\.busy \?\? ''\}>\{n\(v\.busy\)\}<\/td><td data-sort=\{v\.insufficient\}>/);
  });
  it('J5 · J6 · W11-3 판정 기준 시각 — 전체 현황 · 항목 상세 모두 서버의 다시 판정 주기(limits.lifeRejudgeHours)와 그 대상의 점검 시각으로', () => {
    const OV = fnBody('Overview');
    expect(OV).toMatch(/\{lifeBasisText\(ov\.lifecycleBasisAt, fmtTime, ov\.limits\?\.lifeRejudgeHours\)\}/);
    expect(DETAIL.match(/itemBasisText\(it\.lifeBasisAt, d\.at, fmtTime, limits\?\.lifeRejudgeHours\)/g)).toHaveLength(2);
    expect(SRC).not.toMatch(/하루 한 번/);
  });
  it('J7 · J12 지난 예외 — 저장 글에 지운 수(상세 · 설정 둘 다) · 설정 탭의 지난 예외 글', () => {
    expect(DETAIL).toMatch(/'점검에서 뺐습니다 — 집계에서 빠지고, 기한이 지나도 저절로 다시 넣지 않습니다'\}\$\{prunedText\(r\.data\?\.prunedExceptions, limits\?\.exceptionKeepDays\)\}`/);
    expect(SETTINGS).toMatch(/text: `\$\{okText\}\$\{prunedText\(r\.data\?\.prunedExceptions, limits\?\.exceptionKeepDays\)\}`/);
    expect(SETTINGS).toMatch(/\{cfg\.exceptions\.some\(\(x\) => untilState\(x\.until, now\)\.expired\) && <p className="oss-dim">\{expiredKeepText\(limits\?\.exceptionKeepDays\)\}<\/p>\}/);
  });
  it('J8 · J9 보안 서비스 탭 — 진단 줄(경고면 경고 색) · 설치 명령 아래 공유 위 폴더 글', () => {
    expect(SERVICE).toMatch(/const diag = svcDiagText\(h, fmtTime\);/);
    expect(SERVICE).toMatch(/\{diag && <p className="oss-dim" style=\{\{ color: diag\.tone === 'warn' \? toneVar\('warn'\) : undefined \}\}>\{diag\.text\}<\/p>\}/);
    expect(INSTALL).toMatch(/<pre className="oss-cmd">\{ins\.command\}<\/pre>\s*<span className="oss-dim">\{sharedParentText\(ins\.prefix\)\}<\/span>/);
  });
  it('W11-4 쓰기의 401 — 세 쓰기가 모두 writeFailed 로(상태를 버리지 않음) · api.js sendJsonStatus 는 401 에 status 401 을 단다 · 글은 읽기와 같은 판정', () => {
    expect(SRC.match(/sendJsonStatus\(/g)).toHaveLength(3);
    expect(SRC.match(/sendJsonStatus\([^\n]*\)\.catch\(writeFailed\);/g)).toHaveLength(3);
    expect(SRC).not.toMatch(/status: 0, data:/);
    const API = stripComments(fs.readFileSync(new URL('../../api.js', import.meta.url), 'utf8'));
    const at = API.indexOf('export async function sendJsonStatus(');
    expect(at).toBeGreaterThan(0);
    const body = API.slice(at, API.indexOf('\nexport ', at + 10));
    const lines = body.split('\n').filter((l) => /res\.status === 401/.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/throw Object\.assign\(new Error\('[^']+'\), \{ status: 401 \}\);/);
    // 그 밖에 sendJsonStatus 가 스스로 던지는 것은 없다 — 남는 실패(연결 끊김 · 시한)는 상태가 없어 writeFailed 가 본문 없는 0 으로(브라우저 영문 글을 싣지 않음)
    expect(body.match(/\bthrow\b/g)).toHaveLength(1);
    expect(errorText({ ...writeFailed(new TypeError('Failed to fetch')), body: null })).not.toMatch(/Failed to fetch/);
    // 그 꼴(api.js 가 던지는 것) → 화면의 쓰기 응답 → 글: 읽기의 401 과 같은 글
    const msg = /new Error\('([^']+)'\)/.exec(lines[0])[1];
    const r = writeFailed(Object.assign(new Error(msg), { status: 401 }));
    expect(r.status).toBe(401);
    expect(errorText({ status: r.status, body: r.data })).toBe(SESSION_CHANGED_TEXT);
    expect(errorText(expiredR())).toBe(SESSION_CHANGED_TEXT);
  });
});

describe('OsSecurityTool 배선(반증 11회차 S11-1 의 화면 몫)', () => {
  it('대상 상세 — 지난 점검은 견준 판정의 시각과 함께 · 이력 줄은 끊긴 회차 · 견준 줄 표지 · 전체 현황 마지막 회차는 같은 슬롯 한 번 더', () => {
    expect(DETAIL).toMatch(/<span className="s">\{judgedText\(d\)\}\{prevScoreText\(d\.prevScore, d\.prevAt, fmtTime\)\}<\/span>/);
    // 반증 12회차(S12-1 을 S 가 넘김): 못 읽은 대상의 지난 판정 줄은 '견줌' 이 아니다 — 지금 결과가 판정됐는지를 넘긴다(예전 기대값 historyEntryText(h, fmtTime))
    expect(DETAIL).toMatch(/\{d\.history\?\.length > 1 && <p className="oss-dim">점검 이력: \{d\.history\.slice\(0, 6\)\.map\(\(h\) => historyEntryText\(h, fmtTime, d\.state === 'ok'\)\)\.join\(' · '\)\}/);
    expect(DETAIL).not.toMatch(/지난 점검 \$\{d\.prevScore\}/);
    // 도는 중이면 '다시 도는' — 지금 회차와 같은 값을 넘긴다(반증 12회차 판독 · 예전 기대값 resumeText(ov.lastRun) 은 시제를 몰랐다)
    expect(fnBody('Overview')).toMatch(/\{lastRunTail\(ov\.lastRun, running\)\}\{resumeText\(ov\.lastRun, running\)\}/);
  });
});

