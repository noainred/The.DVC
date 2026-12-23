/**
 * 전체 점검 128회차 — 앞 회차들이 '범위 밖 · 남긴 것' 으로 적어 둔 같은 꼴의 잔여.
 *
 *  A  재읽기 간격의 벽시계 비교(125회차 F2 의 형제): 읽기 오류 뒤 다시 읽기 간격을 `now < retryAt` 로만 봐서 **시계가 뒤로 가면**
 *     (NTP 보정 · 수동 변경 · VM 스냅샷 복귀) 그 차만큼 재읽기가 미뤄졌다 — 파일을 바로잡아도 쓰기 거절 · 닫힘이 이어졌다.
 *     유틸은 125회차에 `inRetryWindow`(간격을 건 시각보다 앞이면 지난 것으로)로 고쳤고, 유틸을 거치지 않는 곳이 남아 있었다:
 *       util/exportPrefs · ipam/subnetNotes · ipam/rangeStore · bmusage/maint/store · security/emergencyStop · security/loginStore ·
 *       security/loginHistory · security/peerTrust (125 보고서의 8곳) + grep 으로 더 찾은 central/inventory · central/fleet ·
 *       central/assignments(결과 파일) · sshaccess/state.
 *     닫는 쪽 판정(emergencyStop · peerTrust · sshaccess)은 '여전히 못 읽으면 닫힌 채' 를 함께 고정한다(안전측이 바뀌지 않는다).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'leftover128-'));
const CHILD_DIRS = [];
process.env.CONFIG_DIR = TMP;
process.env.DATA_DIR = TMP;
process.env.AUTH_ENABLED = 'true';
process.env.DATA_SOURCE = 'live';
after(() => { for (const d of [TMP, ...CHILD_DIRS]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } } });
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const F = (n) => path.join(TMP, n);
const corruptOf = (n) => fs.readdirSync(TMP).filter((x) => x.startsWith(`${n}.corrupt.`));

// 시계: 실제 시각에서 정시 경계로 떨어뜨려 고정(util/jsonFileRead.js nowMs 를 쓰는 모듈 전부).
const RD = await import('../src/util/jsonFileRead.js');
let NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000;
RD._setJsonFileLoadClockForTest(() => NOW);
after(() => RD._setJsonFileLoadClockForTest());
const HOUR = 3_600_000;
const BACK = 9 * HOUR;   // RTC 가 로컬 시각(KST)이던 장비의 첫 NTP 동기화 = 9시간 뒤로

const realRead = fs.readFileSync;
const eio = new Set();          // 이 이름의 파일은 읽기가 EIO
const reads = new Map();        // 이름 → 읽기 시도 횟수
fs.readFileSync = function patched(f, ...a) {
  const n = path.basename(String(f));
  if (eio.has(n)) { reads.set(n, (reads.get(n) || 0) + 1); const e = new Error('EIO: i/o error, read'); e.code = 'EIO'; throw e; }
  return realRead.call(this, f, ...a);
};
after(() => { fs.readFileSync = realRead; });
const quiet = async (fn) => { const w = console.warn; const e = console.error; const l = console.log; console.warn = () => {}; console.error = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = w; console.error = e; console.log = l; } };
const put = (n, v) => { const s = typeof v === 'string' ? v : JSON.stringify(v); fs.writeFileSync(F(n), s); return s; };

/**
 * 공통 시나리오: 읽기 오류 → (파일은 바로잡힘) → 시계가 9시간 뒤로 → 곧바로 다시 읽어 풀려야 한다.
 *   그리고 간격 규칙은 그대로다 — 오류 직후 간격 안에는 디스크를 다시 보지 않는다(핫패스가 죽어 가는 디스크를 두드리지 않게).
 * @param {{ name:string, failing:()=>void, stillFailing:()=>void, healed:()=>void }} c
 */
function clockBackCase(c) {
  eio.add(c.name); reads.delete(c.name);
  c.failing();
  const r1 = reads.get(c.name) || 0;
  assert.ok(r1 >= 1, `${c.name}: 읽기를 시도했다(전제)`);
  c.stillFailing();
  assert.equal(reads.get(c.name), r1, `${c.name}: 간격 안에는 디스크를 다시 읽지 않는다`);
  eio.delete(c.name);
  c.stillFailing();   // 파일은 바로잡혔지만 간격 안 — 아직 옛 판정(예전과 같다)
  NOW -= BACK;        // 시계가 9시간 뒤로
  c.healed();
  assert.deepEqual(corruptOf(c.name), [], `${c.name}: 읽기 오류에 보존본을 만들지 않는다`);
  NOW += BACK + RD.READ_RETRY_MS + 1_000;   // 다음 테스트를 위해 앞으로
}

test('A 스윕: 읽기 재시도 간격을 벽시계 한쪽 비교(`now < retryAt` · `now >= retryAt`)로만 보는 곳이 남아 있지 않다', () => {
  const files = ['util/exportPrefs.js', 'ipam/subnetNotes.js', 'ipam/rangeStore.js', 'bmusage/maint/store.js', 'security/emergencyStop.js', 'security/loginStore.js',
    'security/loginHistory.js', 'security/peerTrust.js', 'central/inventory.js', 'central/fleet.js', 'central/assignments.js', 'sshaccess/state.js'];
  for (const f of files) {
    const text = stripComments(realRead(path.join(SRC, f), 'utf8'));
    assert.match(text, /inRetryWindow\(/, `${f}: 공용 판정(util/jsonFileRead.js inRetryWindow)을 쓴다`);
    assert.doesNotMatch(text, /(nowMs\(\)|Date\.now\(\))\s*(<|>=)\s*_?\w*(retryAt|RetryAt|readFailUntil)\b/, `${f}: 벽시계 한쪽 비교가 남았다`);
    assert.doesNotMatch(text, /Date\.now\(\)\s*-\s*readFailAt\s*</, `${f}: 벽시계 차 비교가 남았다`);
    assert.doesNotMatch(text, /function inRetryWindow|const inRetryWindow/, `${f}: 판정을 복제하지 않는다`);
  }
});

test('A0 훑기(11d S11d-1 · 반증 11e N2 · 11f S1 · S2 재설계): 실패 · 재시도 · 기억(캐시) 시각을 벽시계 한쪽으로만 비교하는 식 — 하나하나 공용 판정이거나 사유 있는 예외', () => {
  // 11d 판은 세 모양 정규식 + 파일 단위 예외였다 — 반증 11e 가 숫자 리터럴 간격(rack/db.js 가림 재료) · 다른 모양 · 예외 파일 안의 새 식을 통과시키는 것을 보였다(재현).
  //   11e 판은 식 단위였지만 예외를 `expr.includes(e)`(일부 글자)로 맞추고 개수를 세지 않아 — 반증 11f S1 — 예외 글자를 접미사로 갖는 새 식
  //   (`(_readFail?.retryAt || 0) > now`)과 예외 파일 안의 같은 글자 새 식(`now < retryAt`)이 통과했다(변이로 재현).
  //   이제: 주석을 지운 줄에서 비교 연산자(< <= > >=)마다 앞뒤 피연산자를 떼어, 한쪽에 지금 시각(Date.now() · nowMs() · now)이 있고
  //   ⓐ 어느 쪽이든 실패 · 재시도 이름(fail · err(error 제외) · retry · unread · backoff — 상수 이름 포함) 또는
  //   ⓑ 기억 시각 이름(`_…At` — 반증 11f S2: 보안 설정 3초 캐시가 읽기 오류 동안의 엄격 값을 역행한 만큼 굳혔다)이 있으면 걸린다.
  //   예외는 **파일 + 식 전체 글자 + 개수**로 맞춘다(일부 글자 · 파일 단위 금지 — 같은 식이 하나 더 생겨도 걸린다).
  //   한계(정직): 한 줄에 쓴 식만 본다 · 이름이 이 꼴이 아닌 시각(예: last · t · cache.at)은 못 본다 — 이름 규칙을 따를 것
  //   (실패 시각은 …FailAt · …RetryAt · …ErrAt, 모듈 기억 시각은 _…At). 반증 11g SH1: 시각을 객체 속성(`.at` · `.ts`)에 둔 캐시는 이 훑기 밖이다 —
  //   넓혀 보면 411줄(11g 기준 · 11h 407줄 — 분류하지 않았다). 공용 캐시 도우미(snapMemo — memoJson 의 바탕 · SSH 키 저장소)와 재현 · 지목된 곳만 고쳐 동작 시험(readErrRecover11f 11g · 11h)으로 고정했다.
  //   메모리 안 경과(재진입 가드 · 실시간 조회 유휴 정지)는 단조 시계(performance.now — 11h N1: 벽시계 당김은 역행 뒤 바로잡힘에 가드를 놓았다)라 이 훑기 대상이 아니다.
  //   전수는 메모리 안 간격을 단조 시계로 재는 공용 도우미로 — 별건(타협으로 보고했다).
  //   범위: 이 이름 꼴 안의 읽기 오류 재시도 · 파일 값을 담는 기억 캐시는 공용 inRetryWindow 만. 아래 예외(수집 · 통신 물러남 · 알림 · 경고 간격 · 정리 간격 · 재진입 상한 ·
  //   보안/업그레이드 시한 · 표시/진단)의 시계 역행은 범위 밖 — 타협으로 보고했다(제대로 된 해법은 단조 시계 — 별도 과제).
  const NOW = /\bDATE_NOW\b|\bNOW_MS\b|(?<![.\w$])now(?![\w$(])/;
  const FAILN = /[\w$]*(?:fail|Fail|FAIL|(?:err|Err)(?![a-z])|ERR(?![A-Z])|retry|Retry|RETRY|unread|Unread|backoff|Backoff|BACKOFF)[\w$]*/;   // err 는 낱말 조각으로만(error · overran 제외)
  const MEMO = /(?<![\w$.])_[\w$]*At(?![\w$])/;
  const CMP = /(?<![=<>!])(<=?|>=?)(?![=>])/g;
  // 피연산자는 괄호 짝을 맞춰 뗀다(반증 11e: `now - (lastFailAt) < …` 처럼 괄호가 든 식) — 짝 없는 여는/닫는 괄호 · 바깥 구분자(&& || ; , ? : { } = == != =>)에서 멈추고
  //   왼쪽은 마지막 return 까지 버린다(반증 11f N4: `if (isLongFailure(last)) return now - …` 가 앞 조건의 이름으로 걸렸다)
  const STOP = new Set([';', ',', '?', ':', '{', '}']);
  const leftOf = (s, i) => { let d = 0; let j = i - 1;
    for (; j >= 0; j -= 1) { const c = s[j]; if (c === ')' || c === ']') d += 1; else if (c === '(' || c === '[') { if (d === 0) break; d -= 1; } else if (d === 0 && (STOP.has(c) || ((c === '&' || c === '|') && s[j - 1] === c) || (c === '>' && s[j - 1] === '=') || c === '=')) break; }   // => 화살표 · 대입 · 같음도 경계
    return s.slice(j + 1, i).replace(/^.*\breturn\b/, '').replace(/^\s*if\b/, ''); };
  const rightOf = (s, i) => { let d = 0; let j = i;
    for (; j < s.length; j += 1) { const c = s[j]; if (c === '(' || c === '[') d += 1; else if (c === ')' || c === ']') { if (d === 0) break; d -= 1; } else if (d === 0 && (STOP.has(c) || ((c === '&' || c === '|') && s[j + 1] === c) || c === '=' || (c === '!' && s[j + 1] === '='))) break; }
    return s.slice(i, j); };
  const scan = (text) => {
    const out = [];
    for (const raw of text.split('\n')) {
      const line = raw.replace(/\bDate\.now\(\)/g, 'DATE_NOW').replace(/\bnowMs\(\)/g, 'NOW_MS');
      if (!NOW.test(line) || !(FAILN.test(line) || MEMO.test(line))) continue;
      CMP.lastIndex = 0; let m;
      while ((m = CMP.exec(line))) {
        const L = leftOf(line, m.index).trim(); const R = rightOf(line, m.index + m[0].length).trim();
        if ((NOW.test(L) || NOW.test(R)) && (FAILN.test(L) || FAILN.test(R) || MEMO.test(L) || MEMO.test(R))) out.push(`${L} ${m[0]} ${R}`);
      }
    }
    return out;
  };
  // 탐침 자신의 시험 — 11e · 11f 가 놓쳤다고 보인 모양을 모두 잡는다(정규식이 다시 좁아지면 여기서 깨진다)
  for (const s of ['if (Date.now() - _matLoadFailAt < 5000) throw x;', 'if (nowMs() >= at + READ_RETRY_MS) {', 'return now < readErrUntil;', 'if (g.retryAt > now) return;', 'const w = now - (lastFailAt) < Math.min(X_RETRY_MS, 9);',
    'if ((_readFail?.retryAt || 0) > now) return;', 'if (_polAt && now - _polAt < 3000) return _polCache;', 'function t() { if (!_t || Date.now() - _trustAt > 60_000) _t = 1; }']) {
    assert.ok(scan(s).length > 0, `탐침이 잡는다: ${s}`);
  }
  for (const s of ['if (now - at < TTL_MS) return m;', 'if (inRetryWindow(now, at + READ_RETRY_MS, READ_RETRY_MS)) return;', 'const e = now > 3 ? error : 0;', 'if (isLongFailure(last)) return now - last.ts >= iv;']) {
    assert.deepEqual(scan(s), [], `실패 · 기억 이름이 없거나 공용 판정이면 걸리지 않는다: ${s}`);
  }
  assert.deepEqual(scan('const past = now - _startedAt >= grace;'), ['now - _startedAt >= grace'], '대입 왼쪽은 피연산자가 아니다');
  const NET = '수집 · 통신 실패 뒤 물러남(네트워크 상대 — 읽기 오류 재시도 아님)';
  const WARN = '경고 · 로그 출력 간격(역행 때 경고가 덜 나올 뿐 — 판정 아님)';
  const HOUSE = '정리 · 저장 간격(역행 때 정리가 늦을 뿐 — 판정 아님)';
  // [파일, 식 전체 글자, 사유, 개수(기본 1)]
  const ALLOW = [
    ['util/jsonFileRead.js', 'now < retryAt', '판정 자신(inRetryWindow)'], ['util/jsonFileRead.js', 'now >= retryAt - retryMs', '판정 자신(inRetryWindow)'],
    ['util/sqliteOpen.js', 'now < retryAt', '양쪽 비교(125회차 — 같은 판정)'], ['util/sqliteOpen.js', 'now >= retryAt - retryMs', '양쪽 비교(125회차 — 같은 판정)'],
    ...[['agent/svcmonConfigPull.js', 'DATE_NOW < failedUntil'], ['clustercfg/collect.js', 'st.backoffUntil > now'], ['contention/collect.js', 'st.backoffUntil > now'],
      ['cvp/flow/worker.js', 'now >= _failUntil'], ['dscfg/collect.js', 'st.backoffUntil > now'], ['horizon/sessionCollect.js', 'now - prev.failedAt >= Math.min(CATALOG_RETRY_MS, CATALOG_TTL_MS)'],
      ['hostcfg/collect.js', 'g.retryAt > now'], ['hostcfg/collect.js', 'st.backoffUntil > now'], ['inventory/osProbe.js', 's.osBackoffNextAt > now'], ['inventory/osProbe.js', 's.osBackoffUntil > now'],
      ['routes/remote.js', 'now - last >= REPROVISION_RETRY_MS'], ['snaphist/poller.js', 'now - lastTry.at < RETRY_MS'], ['storpath/collect.js', 'st.backoffUntil > now'],
      ['tags/collect.js', 'now >= prev.retryAt'], ['vcenter/updateSession.js', 'now < st.failUntil'], ['vcinfo/collect.js', 'now >= k.retryAt'],
      ['vmcfg/collect.js', 'st.cfgBackoffUntil > now'], ['vmcfg/collect.js', 'st.devBackoffUntil > now'], ['vmcfg/collect.js', 'st.osBackoffUntil > now'],
      ['agent/centralStatusOnly.js', 'now - cached.at < (cached.ok ? CAP_TTL_MS : CAP_FAIL_TTL_MS)'], ['dscfg/collect.js', '(byVc.get(vcId)?.get(ref)?.retryAt || 0) > now'], ['hostcfg/cache.js', '(f?.get(ref)?.retryAt || 0) > now'],
      ['hostcfg/collect.js', '(failOf(vcId, ref)?.retryAt || 0) > now'], ['routes/api/bmFolders.js', 'now - hit.at < (hit.ok ? TREND_OK_MS : TREND_FAIL_MS)'],
      ['storage/nodeLoadPoller.js', 'now - cur.at < (cur.map ? NODE_MAP_TTL_MS : NODE_MAP_RETRY_MS)'],
      ['bmusage/maint/deploy.js', 'now - (_autoPullAt.get(k) || 0) < AUTO_PULL_GAP_MS'], ['cvp/cfgbak/worker.js', 'DATE_NOW - _unsupportedAt < UNSUPPORTED_HOLD_MS'],
      ['cvp/flow/worker.js', 'DATE_NOW - _unsupportedAt < UNSUPPORTED_HOLD_MS'], ['cvp/l3/push.js', 'DATE_NOW - _unsupportedAt < UNSUPPORTED_HOLD_MS'],
      ['cvp/flow/worker.js', 'now - _lastStatusAt >= STATUS_EVERY_MS'], ['cvp/flow/worker.js', 'now - _lastStatusAt >= (s.enabled ? STATUS_EVERY_MS : 60 * 60_000)']]
      .map(([f, e]) => [f, e, NET]),
    ...[['bmusage/perfAlerts.js', 'now >= p.retryAt'], ['isidu/mailRules.js', 'now - t >= FAIL_ALERT_MIN_MS']]
      .map(([f, e]) => [f, e, '알림 · 발송 · 사람 동작 간격(읽기 재시도 아님)']),
    ...[['auth/ad.js', 'DATE_NOW - _plainWarnAt > 3_600_000'], ['bmstor/poller.js', 'DATE_NOW - _ioLogAt > 10 * 60_000', 2], ['collector/denyLog.js', 'now - (_denyLogAt.get(key) || 0) < DENY_LOG_WINDOW_MS'],
      ['diskbad/edge.js', 'DATE_NOW - _missingWarnAt > 3_600_000'], ['partfault/poller.js', 'now - _overflowWarnAt > 60_000'], ['proxy/deploy.js', 'now - (_refusalWarnAt.get(key) ?? -Infinity) < REFUSAL_WARN_MS'],
      ['rack/db.js', 'DATE_NOW - _matOverWarnAt >= 10 * 60_000'], ['rack/db.js', 'DATE_NOW - _matShortWarnAt >= 10 * 60_000'], ['storage/store.js', 'now - _warnedAt >= WARN_REPEAT_MS']]
      .map(([f, e, n]) => [f, e, WARN, n]),
    ...[['collector/denyLog.js', 'now - _denyLogSweptAt >= 1_000'], ['idrac/poller.js', 'DATE_NOW - _sensorPathPruneAt >= INVENTORY_MAX_AGE_MS'], ['publicapi/keys.js', 'DATE_NOW - _dirtyAt > 60_000'],
      ['rma/jobs.js', 'now - _hbSweptAt < 60_000'], ['xferspeed/poller.js', 'now - _lastPruneAt < PRUNE_EVERY_MS']]
      .map(([f, e]) => [f, e, HOUSE]),
    ['security/loginFails.js', 'now - inc.fullAt < LOGIN_FAIL_FULL_EVERY_MS', '로그인 실패 증분 집계의 전체 재계산 주기(6시간 — 반증 11f N1 사유 정정 · 역행 때 증분만 본다 — 영향 추정)'],
    ['xferspeed/poller.js', '_lastRunAt > now + CLOCK_TOL_MS', '시계 역행 감지 자신'],
    ['bareos/digest.js', 'now - _bootAt < FIRST_POLL_WAIT_MS', '기동 직후 첫 수집 대기 표시(첫 수집이 돌면 풀린다)'],
    ['central/svcmonEdge.js', 'now - _startedAt >= grace', '기동 유예(표시)'],
    ['hostaccess/service.js', 'now - firstFailedAt >= revertRetryWindowMs', '저장된 시한(되돌림 자동 재시도 포기 — 읽기 재시도 아님)'],
    ['partfault/escalation.js', 'now < _stateErrUntil', '손상 안내를 보이는 기간(표시 — 다시 읽기는 inRetryWindow)'],
    ['bmusage/monthMigrate.js', 'now - (st.failedAt || 0) < MIGRATE_EXHAUSTED_RETRY_MS', '저장된 월 이관 실패 시각 — 이관 재시도 대기(읽기 재시도 아님 · DB 값이라 역행이 재시작으로도 안 풀린다 — 반증 11f R5 · 타협)'],
    ['bmusage/monthMigrate.js', 'now - (st.failedAt || 0) < MIGRATE_RETRY_MS', '위와 같다'],
    ['central/agentTokens.js', 'now - (_claimTried.get(k) || 0) < CLAIM_RETRY_MS', '토큰 사용 표시 쓰기 시도 간격(읽기 재시도 아님)'],
    ['util/walCheckpointer.js', 'now - _errSince > _stallMs', 'WAL 정체 감시(진단 — 읽기 재시도 아님)'],
    ['mock/demo/storage.js', 'now - t < spec.fail * HOUR', '데모 데이터 생성'],
    ['invarchive/service.js', 'now - downAt >= FAIL_CONFIRM_MS', '장애 직전 확정 대기(끊김이 이어진 시간 — 읽기 재시도 아님 · 미래 끊김 시각은 저장 때 지금으로 바로잡는다 · 반증 3회차 N2)'],
    ['focusmon/store.js', 'now - x.at >= EDGE_RETRY_TTL_MS', '사람이 누른 ‘다시 연결’ 요청을 엣지에 실을 시한(5분 — 읽기 재시도 아님) — 역행은 같은 함수(edgeRetryExpired)의 앞 줄이 그 시각으로 당겨 다시 센다(더 묵지도 버리지도 않는다 · focusMonLogin31221 이 두 갈래 모두 고정)'],
    ['ossec/acctGate.js', 'now - rec.at >= SOFT_RETRY_AFTER_MS', '게스트 계정 soft 기록의 자동 한 번 다시(계정 잠금 쪽 · 읽기 재시도 아님) — 시계가 뒤로 가면 다시 시도하지 않는다(멈춘 채 · 수동 회복 그대로 · 10회차 결정 11 · ossecDbg10R 이 고정)'],
  ];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
  const seen = new Map();   // 'file\0expr' → 개수
  for (const f of walk(SRC)) {
    const rel = path.relative(SRC, f).split(path.sep).join('/');
    for (const expr of scan(stripComments(realRead(f, 'utf8')))) { const k = `${rel}\0${expr}`; seen.set(k, (seen.get(k) || 0) + 1); }
  }
  const want = new Map();
  for (const [f, e, , n = 1] of ALLOW) { const k = `${f}\0${e}`; assert.ok(!want.has(k), `예외 목록 중복: ${f}: ${e}`); want.set(k, n); }
  const show = (k) => k.replace('\0', ': ');
  const bad = [...seen].filter(([k]) => !want.has(k)).map(([k, n]) => `${show(k)}${n > 1 ? ` (×${n})` : ''}`);
  assert.deepEqual(bad, [], `벽시계 한쪽 비교가 남았다(읽기 재시도 · 파일 기억 캐시면 공용 inRetryWindow · 아니면 사유를 달아 예외에 — 식 전체 글자):\n${bad.join('\n')}`);
  const count = [...want].filter(([k, n]) => (seen.get(k) || 0) !== n).map(([k, n]) => `${show(k)} — 예외 ${n}개 · 소스 ${seen.get(k) || 0}개`);
  assert.deepEqual(count, [], `예외 개수가 소스와 다르다(0 이면 지울 것 · 많으면 같은 식이 새로 생겼다 — 사유를 다시 볼 것): ${count.join(', ')}`);
  // 11d · 11e · 11f 에 고친 곳은 공용 판정을 쓴다(훑기가 놓치는 다른 모양으로 바꿔도 걸리게 — 양쪽 확인)
  for (const f of ['servicemap/store.js', 'bmfolders/store.js', 'rack/db.js', 'inventory/osStore.js', 'serverinfo/store.js', 'partfault/escalation.js', 'focusmon/alerts.js',
    'sshaccess/usage.js', 'inventory/osDb.js', 'agent/osScanPush.js', 'ipam/scanDatacenterSource.js',
    'security/securitySettings.js', 'security/secretVault.js', 'auth/ad.js', 'bmusage/settings.js', 'security/tlsTrust.js', 'bareos/install/bundle.js', 'rack/material.js', 'routes/api/bareosBackup.js',
    'util/snapCache.js', 'util/sshKeyStore.js', 'routes/central.js', 'rma/agent.js', 'security/secretScan.js',
    'routes/api/vcInfo.js', 'insights/serialLookup.js', 'bmusage/monthStore.js', 'svcstatus/service.js']) {
    assert.match(stripComments(realRead(path.join(SRC, f), 'utf8')), /inRetryWindow\(/, `${f}: 공용 판정(inRetryWindow)을 쓴다`);
  }
});

test('A1 내보내기 저장값(exportPrefs): 시계가 뒤로 가도 읽기 오류가 그 차만큼 굳지 않는다', () => quiet(async () => {
  const { createExportPrefs } = await import('../src/util/exportPrefs.js');
  const spec = { resolveCols: (c) => (Array.isArray(c) && c.length ? { ok: true, keys: c.map(String) } : { ok: false, reason: '항목 없음' }), knownKeys: (c) => ({ keys: Array.isArray(c) ? c : [], dropped: 0 }), normalizeOpts: () => ({ ok: true, value: {} }) };
  const name = 'leftover128-prefs.json';
  put(name, { v: 1, users: { 'u:kim': { def: { name: '기본값', cols: ['a', 'b'] }, slots: [null, null, null, null, null], at: '2026-11-01T00:00:00.000Z' } } });
  const P = createExportPrefs({ fileName: name, ...spec });
  clockBackCase({ name,
    failing: () => { assert.equal(P.getPrefs('kim').unreadable, true); },
    stillFailing: () => { assert.equal(P.prefsUnreadable(), true); assert.equal(P.setPref('lee', 1, { cols: ['x'] }).status, 503); },
    healed: () => { assert.deepEqual(P.getPrefs('kim').def?.cols, ['a', 'b'], '원본 값으로 풀린다'); assert.equal(P.setPref('lee', 1, { cols: ['x'] }).ok, true); },
  });
}));

test('A2 · A3 IP 관리 대역 용도 · vCenter 별 스캔 대역: 시계가 뒤로 가도 저장 거절이 그 차만큼 굳지 않는다', () => quiet(async () => {
  const N = await import('../src/ipam/subnetNotes.js');
  N._resetSubnetNotesForTest();
  assert.equal(N.setSubnetNote('10.9.8', { purpose: 'DB' }, 'adm').ok, true);
  N._resetSubnetNotesForTest();
  clockBackCase({ name: 'ipam-subnet-notes.json',
    failing: () => { assert.equal(N.subnetNotesLoadError()?.readError, true); },
    stillFailing: () => { assert.equal(N.setSubnetNote('10.9.9', { purpose: 'WEB' }, 'adm').code, 'settings-unreadable'); },
    healed: () => { assert.equal(N.subnetNotesLoadError(), null); assert.equal(N.getSubnetNote('10.9.8')?.purpose, 'DB'); assert.equal(N.setSubnetNote('10.9.9', { purpose: 'WEB' }, 'adm').ok, true); },
  });
  N._resetSubnetNotesForTest();

  const R = await import('../src/ipam/rangeStore.js');
  assert.equal(R.saveVcRanges('vcA', { ranges: ['10.1.0.0/24'] }).ok, true);
  const t = fs.statSync(F('ipam-vcenter-ranges.json')).mtime;
  fs.utimesSync(F('ipam-vcenter-ranges.json'), t, new Date(t.getTime() + 5_000));   // mtime 캐시를 비켜 다시 읽게
  clockBackCase({ name: 'ipam-vcenter-ranges.json',
    failing: () => { assert.equal(R.vcRangesLoadError()?.readError, true); },
    stillFailing: () => { assert.equal(R.saveVcRanges('vcB', { ranges: ['10.2.0.0/24'] }).code, 'settings-unreadable'); },
    healed: () => { assert.equal(R.vcRangesLoadError(), null); assert.equal(R.saveVcRanges('vcB', { ranges: ['10.2.0.0/24'] }).ok, true); },
  });
}));

test('A4 베어메탈 정비 창: 시계가 뒤로 가도 503(못 읽음)이 그 차만큼 굳지 않는다', () => quiet(async () => {
  put('maintenance-windows.json', { v: 1, seq: 0, items: [] });
  const M = await import('../src/bmusage/maint/store.js');
  M._resetMaintStoreForTest();
  clockBackCase({ name: 'maintenance-windows.json',
    failing: () => { assert.equal(M.maintLoadError()?.readError, true); },
    stillFailing: () => { assert.equal(M.windowsForJudge(NOW).localUnreadable, true); },
    healed: () => { assert.equal(M.maintLoadError(), null); assert.notEqual(M.windowsForJudge(NOW).localUnreadable, true); },
  });
  M._resetMaintStoreForTest();
}));

test('A5 긴급중단(닫는 쪽): 시계가 뒤로 가면 곧바로 다시 읽는다 — 읽히면 저장된 상태 · 여전히 못 읽으면 멈춘 채(안전측 그대로)', () => quiet(async () => {
  const es = await import('../src/security/emergencyStop.js');
  const name = 'emergency-stop.json';
  put(name, { active: false, by: [], at: NOW - HOUR });
  es._resetEmergencyStopForTest();
  // ① 여전히 못 읽는 동안: 시계가 뒤로 가든 앞으로 뛰든 멈춤 — 다시 읽기는 한 번씩만(핫패스가 디스크를 두드리지 않는다)
  eio.add(name); reads.delete(name);
  assert.equal(es.isStopped(), true);
  assert.equal(reads.get(name), 1);
  NOW -= BACK;
  for (let i = 0; i < 5; i += 1) assert.equal(es.isStopped(), true, '뒤로 간 시계 — 못 읽으면 멈춤');
  assert.equal(reads.get(name), 2, '뒤로 간 뒤 한 번만 다시 읽고 다시 간격을 건다');
  assert.equal(es.getEmergencyStatus().readError?.failClosed, true);
  NOW += BACK + 10 * HOUR;
  for (let i = 0; i < 5; i += 1) assert.equal(es.isStopped(), true, '앞으로 뛴 시계 — 못 읽으면 멈춤');
  assert.equal(reads.get(name), 3, '앞으로 뛴 뒤에도 한 번만');
  // ② 파일이 바로잡힌 뒤 시계가 뒤로: 예전에는 그 차(9시간) 동안 '못 읽음 = 멈춤' 이 이어졌다
  eio.delete(name);
  assert.equal(es.isStopped(), true, '간격 안 — 아직 다시 읽지 않는다');
  NOW -= BACK;
  assert.equal(es.isStopped(), false, '읽히는 순간 저장된 상태(꺼짐)');
  assert.equal(es.getEmergencyStatus().readError, undefined);
  // ③ 저장된 상태가 켜짐이면 다시 읽어도 멈춤(다시 읽기가 여는 쪽으로 기울지 않는다)
  put(name, { active: true, by: ['a', 'b'], at: NOW - HOUR });
  es._resetEmergencyStopForTest();
  eio.add(name); assert.equal(es.isStopped(), true); eio.delete(name);
  NOW -= BACK;
  assert.equal(es.isStopped(), true); assert.deepEqual(es.getEmergencyStatus().by, ['a', 'b']);
  es._resetEmergencyStopForTest();
  fs.rmSync(F(name), { force: true });
  NOW += 2 * BACK + HOUR;
}));

test('A6 · A7 로그인 실패 기록 · 로그인 기록: 시계가 뒤로 가도 읽기 오류가 그 차만큼 굳지 않는다(그동안 파일에 쓰지 않는 상태)', () => quiet(async () => {
  const t0 = NOW - 60_000;
  put('login-fails.ndjson', `${JSON.stringify({ ts: t0, source: 'portal', kind: 'portal', user: 'u1', ip: '10.0.0.1' })}\n`);
  const LS = await import('../src/security/loginStore.js');
  LS._resetLoginStoreForTest();
  clockBackCase({ name: 'login-fails.ndjson',
    failing: () => { assert.equal(LS.loginStoreReadError(), 'EIO'); },
    stillFailing: () => { assert.equal(LS.loginStoreReadError(), 'EIO'); },
    healed: () => { assert.equal(LS.loginStoreReadError(), null); assert.deepEqual(LS.getStoredFails(0).map((r) => r.user), ['u1']); },
  });
  LS._resetLoginStoreForTest();

  put('login-history.ndjson', `${JSON.stringify({ ts: t0, user: 'u1', ip: '10.0.0.1', role: 'admin', src: '' })}\n`);
  const LH = await import('../src/security/loginHistory.js');
  LH._resetLoginHistoryForTest();
  clockBackCase({ name: 'login-history.ndjson',
    failing: () => { assert.ok(LH.loginHistorySummary({ now: NOW }).loadError); },
    stillFailing: () => { assert.ok(LH.loginHistorySummary({ now: NOW }).loadError); },
    healed: () => { const s = LH.loginHistorySummary({ now: NOW + BACK }); assert.equal(s.loadError, null); assert.equal(s.records, 1, '원본 기록이 돌아온다'); },
  });
  LH._resetLoginHistoryForTest();
}));

const FP_A = `SHA256:${'A'.repeat(43)}`;
test('A8 장비 신뢰(닫는 쪽): 시계가 뒤로 가면 곧바로 다시 읽는다 — 읽히면 승인 목록이 돌아오고 · 여전히 못 읽으면 enforce 로 닫힌 채', () => quiet(async () => {
  const pt = await import('../src/security/peerTrust.js');
  const name = 'peer-trust.json';
  put('vcenters.json', { vcenters: [{ id: 'vc1' }] });
  const orig = put(name, { v: 1, policy: { ssh: 'observe', tls: 'observe' }, origin: {}, entries: [{ kind: 'ssh', host: '10.0.0.5', port: 22, trusted: { fp: FP_A, state: 'approved', at: 1 } }] });
  pt._resetPeerTrustForTest();
  eio.add(name); reads.delete(name);
  pt.initPeerTrust();
  assert.equal(pt.getPeerPolicy('ssh').mode, 'enforce');
  assert.equal(reads.get(name), 1);
  // ① 여전히 못 읽는 동안 시계가 뒤로 · 앞으로: 닫힌 채 — observe(원본 정책)로 열리지 않는다 · 다시 읽기는 한 번씩
  NOW -= BACK;
  for (let i = 0; i < 5; i += 1) assert.equal(pt.checkPeer('ssh', '10.0.0.5', 22, FP_A).reason, 'unknown', '뒤로 간 시계 — 못 읽으면 전부 거부');
  assert.equal(pt.getPeerPolicy('ssh').mode, 'enforce');
  assert.equal(reads.get(name), 2);
  NOW += BACK + 10 * HOUR;
  for (let i = 0; i < 5; i += 1) assert.equal(pt.checkPeer('ssh', '10.0.0.5', 22, FP_A).ok, false, '앞으로 뛴 시계 — 못 읽으면 전부 거부');
  assert.equal(reads.get(name), 3);
  assert.throws(() => pt.setPeerPolicy('ssh', 'observe'), (e) => e.status === 409, '그동안 관리 동작은 거절(예전과 같다)');
  // ② 파일이 바로잡힌 뒤 시계가 뒤로: 예전에는 9시간 동안 모든 장비 접속이 '승인되지 않은 지문' 으로 거부됐다
  eio.delete(name);
  assert.equal(pt.checkPeer('ssh', '10.0.0.5', 22, FP_A).ok, false, '간격 안 — 아직 다시 읽지 않는다');
  NOW -= BACK;
  assert.equal(pt.checkPeer('ssh', '10.0.0.5', 22, FP_A).reason, 'approved', '읽히면 승인 목록이 돌아온다');
  assert.equal(pt.peerTrustStatus().loadError, null);
  assert.equal(pt.getPeerPolicy('ssh').mode, 'observe', '파일의 정책 그대로');
  pt.flushPeerTrust();
  assert.equal(JSON.parse(realRead(F(name), 'utf8')).entries.length, JSON.parse(orig).entries.length);
  assert.deepEqual(corruptOf(name), []);
  pt._resetPeerTrustForTest();
  NOW += BACK + HOUR;
}));

test('A9 SSH 키 접속 상태(sshaccess/state — 닫는 쪽 · 실제 시계): 시계가 뒤로 가도 읽기 실패 잠금이 그 차만큼 굳지 않는다', () => quiet(async () => {
  const S = await import('../src/sshaccess/state.js');
  const name = 'ssh-access-state.json';
  put(name, { stops: {}, events: [] });
  S._resetSshAccessStateForTest();
  const realNow = Date.now;
  let shift = 0;
  Date.now = () => realNow() + shift;
  try {
    eio.add(name); reads.delete(name);
    assert.ok(S.stateLoadError(), '읽기 실패 = 잠금');
    assert.ok(S.stateLoadError()); assert.equal(reads.get(name), 1, '간격 안에는 다시 읽지 않는다');
    shift = -BACK;
    assert.ok(S.stateLoadError(), '뒤로 간 시계 — 여전히 못 읽으면 잠긴 채');
    assert.equal(reads.get(name), 2, '한 번만 다시 읽는다');
    assert.ok(S.stateLoadError()); assert.equal(reads.get(name), 2);
    eio.delete(name);
    assert.ok(S.stateLoadError(), '간격 안');
    shift = -2 * BACK;
    assert.equal(S.stateLoadError(), null, '파일이 읽히면 곧바로 풀린다(예전: 뒤로 간 만큼 잠김)');
  } finally { Date.now = realNow; S._resetSshAccessStateForTest(); }
}));

/** 자식 프로세스 — 모듈 로드 때 읽는 중앙 캐시(인벤토리 · 함대 · 스캔 결과). 지정한 파일의 읽기를 EACCES 로 막고 body 를 돌린다. */
function runChild(dir, deny, body, extraEnv = {}) {
  const script = `
    import fs from 'node:fs';
    const realRead = fs.readFileSync; const DENY = ${JSON.stringify(deny)};
    globalThis.__deny = true;
    fs.readFileSync = function (p, ...a) { if (globalThis.__deny && DENY.includes(String(p))) { const e = new Error('EACCES: permission denied'); e.code = 'EACCES'; throw e; } return realRead.call(this, p, ...a); };
    console.warn = () => {};
    const out = {};
    ${body}
    console.log('@@' + JSON.stringify(out));
    process.exit(0);
  `;
  const res = execFileSync(process.execPath, ['--experimental-sqlite', '--input-type=module', '-e', script], { env: { ...process.env, CONFIG_DIR: dir, DATA_DIR: dir, DATA_SOURCE: 'mock', AUTH_ENABLED: 'false', ...extraEnv }, encoding: 'utf8', timeout: 90_000 });
  return JSON.parse(res.split('\n').find((l) => l.startsWith('@@')).slice(2));
}

test('A10 중앙 캐시(인벤토리 · 함대 · 스캔 결과): 읽기 오류 뒤 시계가 뒤로 가도 저장이 그 차만큼 멈추지 않는다 · 간격 안에는 여전히 쓰지 않는다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leftover128-central-')); CHILD_DIRS.push(dir);
  const I = path.join(dir, 'central-inventory.json');
  const FL = path.join(dir, 'central-fleet.json');
  const R = path.join(dir, 'agent-results.json');
  const at = NOW - 60_000;
  const invOrig = JSON.stringify({ inventory: { 'vc-a': { at, agent: 'edge-a', data: { hosts: [{ id: 'h1' }], vms: [] } } } });
  const fleetOrig = JSON.stringify({ fleet: { 'edge-a': { at, generatedAt: null, baremetal: [{ fleetId: 'f1', name: 'bm1' }] } } });
  const resOrig = JSON.stringify({ 'edge-old': { at: 5, scanned: 3, foundCount: 0, found: [] } });
  fs.writeFileSync(I, invOrig); fs.writeFileSync(FL, fleetOrig); fs.writeFileSync(R, resOrig);
  const out = runChild(dir, [I, FL, R], `
    const inv = await import(${JSON.stringify(path.join(SRC, 'central/inventory.js'))});
    const fleet = await import(${JSON.stringify(path.join(SRC, 'central/fleet.js'))});
    const A = await import(${JSON.stringify(path.join(SRC, 'central/assignments.js'))});
    out.blocked = [inv.inventoryReadBlocked(), fleet.fleetReadBlocked()];
    inv.setInventory('vc-c', { vcenter: { id: 'vc-c', status: 'ok' }, hosts: [], vms: [] }, 'edge-c', null);
    fleet.setEdgeFleet('edge-n', [{ fleetId: 'f9', name: 'bm9' }], null, { verified: true });
    A.setResult('edge-new', { scanned: 1, foundCount: 0, found: [] });
    globalThis.__deny = false;                      // 파일은 바로잡혔다
    out.ownInWindow = inv.setInventoryOwner('vc-c', 'edge-c2').persisted;   // 간격 안 — 아직 쓰지 않는다
    fleet.flushEdgeFleetNow();
    out.sameInWindow = [realRead(${JSON.stringify(I)}, 'utf8') === ${JSON.stringify(invOrig)}, realRead(${JSON.stringify(FL)}, 'utf8') === ${JSON.stringify(fleetOrig)}];
    const realNow = Date.now; Date.now = () => realNow() - ${BACK};   // 시계가 9시간 뒤로
    out.own = inv.setInventoryOwner('vc-c', 'edge-c2').persisted;
    fleet.flushEdgeFleetNow();
    await new Promise((r) => setTimeout(r, 3_400));   // 스캔 결과 디바운스(3초)
    Date.now = realNow;
    out.blockedAfter = [inv.inventoryReadBlocked(), fleet.fleetReadBlocked()];
    out.invIds = Object.keys(JSON.parse(realRead(${JSON.stringify(I)}, 'utf8')).inventory).sort();
    out.fleetAgents = Object.keys(JSON.parse(realRead(${JSON.stringify(FL)}, 'utf8')).fleet).sort();
    out.resultKeys = Object.keys(JSON.parse(realRead(${JSON.stringify(R)}, 'utf8'))).sort();
  `, { CENTRAL_TOKEN: 'tok-128-test', CENTRAL_FLEET_TTL_MS: String(10 * 86_400_000) });
  assert.deepEqual(out.blocked, [true, true]);
  assert.equal(out.ownInWindow, false, '간격 안에는 다시 읽지 않고 저장도 하지 않는다(예전과 같다)');
  assert.deepEqual(out.sameInWindow, [true, true]);
  assert.equal(out.own, true, '시계가 뒤로 갔으면 곧바로 다시 읽어 합쳐 쓴다(예전: 9시간 동안 저장 안 함)');
  assert.deepEqual(out.blockedAfter, [false, false]);
  assert.deepEqual(out.invIds, ['vc-a', 'vc-c'], '파일에만 있던 것을 되살리고 메모리 것을 더한다');
  assert.deepEqual(out.fleetAgents, ['edge-a', 'edge-n']);
  assert.deepEqual(out.resultKeys, ['edge-new', 'edge-old'], '스캔 결과도 합쳐 쓴다');
});

/* ═══ B — 설정 화면 대조 잔여(112 · 123회차가 'out' 으로 남긴 등록부 · 설정) ═══════════════════════════════════════
 *  B1 등록부 조회에 표지가 없었다: SAN 스위치 · CVP 서버 · 베어메탈 스토리지 서버 · NSX Manager — 못 읽는 동안 빈 목록이 나가고 화면이
 *     ‘등록된 … 없습니다 · 추가하세요’ 라고 말했다(118회차 vCenter 관리 화면의 꼴 — 운영자가 전부 새로 등록하게 만든다).
 *  B2 설정 폼(전체 교체)에 표지가 없었다: 서버 성능 측정 설정(perf-monitor.json — 폼을 한 번만 채운다) · 패키지 저장소 설정(packages.json — 빈 칸 = 지정 해제).
 *     못 읽은 동안 받은 기본값 · 빈 폼을 다시 읽힌 뒤 저장하면 저장돼 있던 설정이 덮였다(서버의 409 는 읽기 오류가 이어지는 동안만 막는다).
 */
const pass = (ms = RD.READ_RETRY_MS + 1_000) => { NOW += ms; };
/** 원본을 옆에 비켜 두고 그 자리에 폴더를 둔다(실제 EISDIR) — restore() 가 원본을 되돌린다. */
function asDir(name) {
  const keep = F(`${name}.keep128`);
  if (fs.existsSync(F(name)) && !fs.statSync(F(name)).isDirectory()) fs.renameSync(F(name), keep);
  fs.mkdirSync(F(name), { recursive: true });
  return () => { fs.rmSync(F(name), { recursive: true, force: true }); if (fs.existsSync(keep)) fs.renameSync(keep, F(name)); };
}
/** 라우트 등록 함수에 가짜 라우터를 넘겨 마지막 핸들러(게이트 뒤)를 모은다 — 112회차 스윕과 같은 방식. */
function handlersOf(register) {
  const handlers = {};
  const reg = (m) => (p, ...h) => { handlers[`${m} ${p}`] = h.at(-1); };
  register({ get: reg('GET'), post: reg('POST'), put: reg('PUT'), delete: reg('DELETE'), patch: reg('PATCH'), use: () => {} });
  return async (key, req = {}) => {
    assert.ok(handlers[key], `핸들러 없음: ${key}`);
    let body = null; let code = 200;
    const res = {
      json: (b) => { body = b; return res; }, status: (c) => { code = c; return res; }, set: () => res, setHeader: () => res, getHeader: () => undefined, type: () => res,
      end: (b) => { if (b != null && body == null) { try { body = JSON.parse(String(b)); } catch { body = b; } } return res; }, send: (b) => res.end(b), headersSent: false,
    };
    const rq = { query: {}, body: {}, params: {}, headers: {}, get: () => undefined, user: { username: 'admin', role: 'admin' }, ...req };
    await handlers[key](rq, res, (e) => { if (e) throw e; });
    return { code, body };
  };
}
/** 표지 모양: 읽기 오류 · 사유 요약만 — 파일 경로 · 파일 이름 · 설정 폴더를 싣지 않는다. */
function isMark(le, label, fileName) {
  assert.ok(le && typeof le === 'object', `${label}: 못 읽은 동안의 조회는 표지를 실어야 화면이 ‘등록 없음’ 이라고 말하지 않는다`);
  assert.equal(le.readError, true, `${label}: 읽기 오류(다시 읽히면 풀림)임을 싣는다`);
  const text = JSON.stringify(le);
  assert.ok(!text.includes(TMP), `${label}: 표지에 설정 폴더 경로를 싣지 않는다`);
  if (fileName) assert.ok(!text.includes(fileName), `${label}: 표지에 파일 이름을 싣지 않는다`);
  assert.match(String(le.reason || ''), /읽지 못했습니다|읽기 오류/, label);
}

test('B registryMark: 등록부 로드 오류에서 조회 표지를 만든다 — 읽기 오류는 readError · 손상은 사유 요약만(파일 조각 · 경로 없음)', async () => {
  const { registryMark } = await import('../src/routes/settingsUnreadMark.js');
  assert.deepEqual(registryMark(null), {});
  assert.deepEqual(registryMark(undefined), {});
  const read = registryMark({ at: 1, reason: '읽기 오류(EACCES) — 손상이 아니라 원본은 그대로 둡니다', readError: true, code: 'EACCES' });
  assert.deepEqual(Object.keys(read), ['loadError']);
  assert.equal(read.loadError.readError, true); assert.equal(read.loadError.code, 'EACCES');
  assert.match(read.loadError.reason, /읽지 못했습니다\(EACCES\) — 읽기 오류이고 원본은 그대로 있습니다/);
  const corrupt = registryMark({ at: 1, reason: 'Unexpected token } in JSON at position 17 "password":"hunter2' });
  assert.equal(corrupt.loadError.readError, undefined, '손상은 읽기 오류가 아니다(저장이 새 등록부를 만드는 규약)');
  assert.match(corrupt.loadError.reason, /^등록부 파일을 읽지 못했습니다\(/);
  assert.ok(!corrupt.loadError.reason.includes('hunter2') && !corrupt.loadError.reason.includes('password'), '파일 조각을 싣지 않는다(요약만)');
  const only = registryMark({ at: 1, reason: '등록부 파일이 없고 손상 보존본(x.json.corrupt.1)만 남아 있습니다' });
  assert.ok(only.loadError && !only.loadError.reason.includes('x.json'), '보존본만 남은 경우도 표지 — 파일 이름 없이');
});

test('B1 등록부 조회 5곳(실제 핸들러): 못 읽은 동안 표지를 싣고 다시 읽히면 싣지 않는다 — 빈 목록이 ‘등록 없음’ 이 아니다', () => quiet(async () => {
  /** [이름, 파일, 씨앗, 등록 함수 얻기, 조회 키, 목록 길이] */
  const CASES = [
    ['SAN 스위치 등록부', 'sanswitch-devices.json', { version: 1, devices: [{ id: 'sw1', name: 'sw1', host: '10.0.0.11', type: 'brocade', collectMethod: 'ssh', username: 'admin', enabled: true }] },
      async () => (await import('../src/routes/api/sanSwitch.js')).registerSanSwitch, 'GET /tools/sanswitch', (b) => b.devices.length],
    ['CVP 서버 등록부(현황)', 'cvp-servers.json', { version: 1, servers: [{ id: 'cvp1', name: 'cvp1', host: '10.0.0.12', authMode: 'token', enabled: true }] },
      async () => (await import('../src/routes/api/cvp.js')).registerCvp, 'GET /tools/cvp', (b) => b.servers.length],
    ['CVP 서버 등록부(등록 목록)', 'cvp-servers.json', null,
      async () => { (await import('../src/cvp/registry.js'))._resetForTest(); return (await import('../src/routes/api/cvp.js')).registerCvp; }, 'GET /tools/cvp/servers', (b) => b.servers.length],
    ['베어메탈 스토리지 서버 등록부', 'bm-storage.json', { servers: [{ id: 'bm1', name: 'bm1', host: '10.0.0.13', port: 22, username: 'root', mounts: ['/'], groups: [], enabled: true }], settings: { intervalMinutes: 45 } },
      async () => (await import('../src/routes/api/bmstor.js')).registerBmStorage, 'GET /tools/bm-storage', (b) => b.config.length],
    ['NSX Manager 등록부', 'nsx.json', { managers: [{ id: 'nsx1', name: 'nsx1', host: 'https://10.0.0.14', username: 'admin', enabled: true, location: { region: '아시아' } }] },
      async () => (await import('../src/routes/admin/nsxImport.js')).registerNsxImport, 'GET /nsx/managers', (b) => b.managers.length],
  ];
  for (const [label, file, seed, getReg, key, count] of CASES) {
    if (seed) put(file, seed);
    const restore = asDir(file);   // 모듈이 처음 읽기 전에 읽기 오류로 둔다(같은 파일을 두 번 보는 CVP 는 getReg 가 캐시를 버린다)
    pass();                        // 앞 사례가 건 재읽기 간격을 지나게
    const call = handlersOf(await getReg());
    const bad = await call(key);
    assert.equal(bad.code, 200, `${label}: 조회 자체는 답한다`);
    assert.equal(count(bad.body), 0, `${label}: 못 읽은 동안 목록은 비어 나간다(전제 — 그래서 표지가 필요하다)`);
    isMark(bad.body.loadError, label, file);
    restore(); pass();
    const ok = await call(key);
    assert.equal(ok.body.loadError, undefined, `${label}: 다시 읽히면 표지가 없다`);
    assert.equal(count(ok.body), 1, `${label}: 다시 읽히면 저장된 목록`);
  }
  // 베어메탈 스토리지: 같은 파일의 수집 주기도 못 읽은 동안은 기본값이다(표지 하나가 함께 말한다) · 읽히면 저장값
  const bm = handlersOf((await import('../src/routes/api/bmstor.js')).registerBmStorage);
  assert.equal((await bm('GET /tools/bm-storage')).body.settings.intervalMinutes, 45);
}));

test('B1 등록부 손상(보존본으로 옮김): 표지는 싣되 readError 가 아니다 — 화면은 ‘등록이 없었던 것이 아니다’ 를 말한다', () => quiet(async () => {
  const REG = await import('../src/sanswitch/registry.js');
  put('sanswitch-devices.json', '{ broken');
  REG._resetForTest();
  const call = handlersOf((await import('../src/routes/api/sanSwitch.js')).registerSanSwitch);
  const r = await call('GET /tools/sanswitch');
  assert.equal(r.body.devices.length, 0);
  assert.ok(r.body.loadError && r.body.loadError.readError === undefined, JSON.stringify(r.body.loadError));
  assert.match(r.body.loadError.reason, /손상본은 설정 폴더에 보존돼 있습니다/);
  assert.ok(!r.body.loadError.reason.includes('sanswitch-devices.json'));
  for (const f of corruptOf('sanswitch-devices.json')) fs.rmSync(F(f), { force: true });
  REG._resetForTest();
}));

test('B2 서버 성능 측정 설정 조회: 못 읽은 동안 표지를 싣는다 — 그 기본값 폼의 저장은 다시 읽힌 뒤 서버가 막지 못한다(화면이 잠가야 한다)', () => quiet(async () => {
  const S = await import('../src/perf/settings.js');
  const saved = { enabled: false, slowRequestMs: 4321, retentionDays: 30 };
  put('perf-monitor.json', saved);
  S._resetPerfSettingsCache();
  const call = handlersOf((await import('../src/routes/admin/perfMonitor.js')).registerPerfMonitor);
  const ok = await call('GET /perf');
  assert.equal(ok.body.loadError, undefined);
  assert.equal(ok.body.settings.slowRequestMs, 4321);
  S._resetPerfSettingsCache();
  const restore = asDir('perf-monitor.json');
  const bad = await call('GET /perf');
  isMark(bad.body.loadError, '서버 성능 측정 설정', 'perf-monitor.json');
  assert.notEqual(bad.body.settings.slowRequestMs, 4321, '못 읽은 동안의 settings 는 저장된 값이 아니다');
  assert.equal(bad.body.settings.enabled, S.DEFAULTS.enabled);
  assert.equal((await call('PUT /perf/settings', { body: { enabled: true } })).code, 409, '읽기 오류가 이어지는 동안은 서버가 막는다');
  restore(); pass();
  const again = await call('GET /perf');
  assert.equal(again.body.loadError, undefined, '다시 읽히면 표지가 없다');
  assert.equal(again.body.settings.slowRequestMs, 4321);
  // 재현(수정 전 화면): 못 읽은 동안 한 번 채운 폼을 다시 읽힌 뒤 저장하면 꺼 둔 계측이 켜지고 임계가 기본값으로 돌아간다 — 서버는 그 저장을 받아들인다.
  const form = bad.body.settings;
  const wiped = await call('PUT /perf/settings', { body: { enabled: !!form.enabled, slowRequestMs: form.slowRequestMs, retentionDays: form.retentionDays } });
  assert.equal(wiped.code, 200);
  assert.equal(wiped.body.settings.slowRequestMs, S.DEFAULTS.slowRequestMs, '전체 저장 — 서버가 막지 못한다');
  assert.equal(wiped.body.settings.enabled, S.DEFAULTS.enabled);
  S._resetPerfSettingsCache();
}));

test('B2 패키지 저장소 설정: 못 읽은 동안은 ‘웹 지정 없음’ 으로 보이고 쓰기 거절이 선다 — 조회 라우트가 그 거절로 표지를 싣는다(소스) · 빈 폼 저장은 지정을 지운다', () => quiet(async () => {
  const P = await import('../src/upgrade/packageSettings.js');
  const { unreadMark } = await import('../src/routes/settingsUnreadMark.js');
  put('packages.json', { baseUrl: 'https://mirror.corp.example/vp/download', dir: '/data/pkgs' });
  P._resetPackageSettingsForTest();
  assert.deepEqual(P.getPackageSettings().overridden, { baseUrl: true, dir: true });
  assert.deepEqual(unreadMark(P.packageSettingsWriteRefusal()), {});
  P._resetPackageSettingsForTest();
  const restore = asDir('packages.json');
  assert.deepEqual(P.getPackageSettings().overridden, { baseUrl: false, dir: false }, '못 읽은 동안은 지정 없음으로 보인다(화면 폼 = 빈 칸 둘)');
  isMark(unreadMark(P.packageSettingsWriteRefusal()).loadError, '패키지 저장소 설정', 'packages.json');
  restore(); pass();
  assert.deepEqual(unreadMark(P.packageSettingsWriteRefusal()), {}, '다시 읽히면 표지가 없다');
  // 재현(수정 전 화면): 못 읽은 동안의 빈 폼에 저장 경로만 적어 저장 — 두 칸을 함께 보내므로(빈 칸 = 지정 해제) 사내 미러 주소가 지워진다.
  const after = P.savePackageSettings({ baseUrl: '', dir: '/data/pkgs2' });
  assert.equal(after.overridden.baseUrl, false, '서버는 그 저장을 받아들인다(그래서 화면이 잠가야 한다)');
  P._resetPackageSettingsForTest();
  const route = stripComments(realRead(path.join(SRC, 'routes/admin/deployLlm.js'), 'utf8'));
  assert.match(route, /settings: s, local: listLocalPackages\(\), remote, \.\.\.unreadMark\(packageSettingsWriteRefusal\(\)\)/, 'GET /packages 가 표지를 싣는다');
}));

test('B 화면 배선: 등록부 표지로 빈 목록 문구를 바꾸고 · 설정 폼은 읽기 오류 동안 저장을 잠근다(소스)', () => {
  const WEB = path.join(SRC, '..', '..', 'web', 'src');
  const web = (rel) => stripComments(realRead(path.join(WEB, rel), 'utf8'));
  for (const [file, what] of [['views/tools/SanSwitchTool.jsx', 'SAN 스위치 등록부'], ['views/tools/CvpTool.jsx', 'CVP 서버 등록부'], ['views/NsxAdmin.jsx', 'NSX Manager 등록부']]) {
    const t = web(file);
    assert.match(t, new RegExp(`<RegistryUnreadBanner le=\\{unreadMarkOf\\(data\\)\\} what="${what}"`), `${file}: 등록부 배너`);
    assert.match(t, new RegExp(`registryEmptyText\\(unreadMarkOf\\(data\\), '${what}'\\) \\|\\|`), `${file}: 빈 목록 문구는 표지가 먼저`);
  }
  const bm = web('views/tools/BmStorageTool.jsx');
  assert.match(bm, /<RegistryUnreadBanner le=\{unreadMarkOf\(data\)\} what="베어메탈 스토리지 서버 등록부"/);
  assert.match(bm, /registryEmptyText\(unreadMarkOf\(data\), '서버 등록부'\) \|\|/);
  assert.match(web('views/VeeamEmSettings.jsx'), /d\?\.registryError \? 'Enterprise Manager 등록부를 읽지 못했습니다/, 'EM: 배너 아래에서 ‘등록된 … 없습니다 — 추가하세요’ 를 말하지 않는다');
  assert.match(web('views/tools/PduTool.jsx'), /data\?\.loadErrors\?\.registry \? 'PDU 등록부를 읽지 못했습니다/);
  const pm = web('views/PerfMonitor.jsx');
  assert.ok(!/if \(!inited\.current\) \{ inited\.current = true; setForm/.test(pm), '처음 받은 값을 끝까지 들고 있지 않는다');
  assert.match(pm, /if \(seedKind\.current === null \|\| shouldReseed\(seedKind\.current, le\)\) \{ seedKind\.current = unreadKind\(le\); setForm\(\{ \.\.\.r\.settings \}\); \}/);
  assert.match(pm, /const saveLocked = saveLockedByUnread\(unread\);\s*const save = async \(\) => \{\s*if \(saveLocked\) return;/);
  assert.match(pm, /disabled=\{busy !== '' \|\| saveLocked\} onClick=\{save\}/);
  const ad = web('views/AgentDeploy.jsx');
  assert.match(ad, /const pkgSaveLocked = saveLockedByUnread\(pkgUnread\);\s*const savePkgCfg = async \(\) => \{\s*if \(pkgSaveLocked\) return;/);
  assert.match(ad, /disabled=\{pkgSaveLocked\} onClick=\{savePkgCfg\}/);
  assert.match(ad, /<SettingsUnreadBanner le=\{pkgUnread\} what="패키지 저장소 설정" save="저장" onRecheck=\{loadPkg\}/, '‘다시 확인’ 이 폼을 다시 채운다(loadPkg 는 조회마다 폼을 채운다)');
  // 123회차가 추정으로 남긴 것: 배너는 잠근다고 말하는데 버튼이 열려 있었다
  const net = web('views/tools/IpamNet.jsx');
  assert.match(net, /disabled=\{saveLockedByUnread\(unreadMarkOf\(data\)\)\}[^>]*onClick=\{\(\) => setEdit\(\{ __new: true/, '‘＋ 새 정책’ 을 읽기 오류 동안 잠근다');
  assert.match(net, /unreadKind\(unreadMarkOf\(data\)\) \? '대역 정책 파일을 읽지 못했습니다/, '배너 아래에서 ‘등록된 대역 정책이 없습니다’ 를 말하지 않는다');
  // 123회차가 남긴 ‘손상본 보존’ 문구: 서버가 표지에 readError 를 싣는 화면은 사유별 조치를 가른다(읽기 오류면 보존본이 없다)
  for (const f of ['views/FeatureUsage.jsx', 'views/tools/SanStorageCheck.jsx', 'views/tools/IsiduSettings.jsx', 'views/tools/IsiduDigestSettings.jsx', 'views/tools/IsilonDirUsageTool.jsx']) {
    assert.match(web(f), /unreadFixText\(/, `${f}: 조치 문구는 공용 판정(loadErrorText.js unreadFixText)`);
  }
  assert.equal((web('views/tools/SanStorageCheck.jsx').match(/unreadFixText\(got\.loadError,/g) || []).length, 2, '알림 설정 · 보고서 메일 설정 둘');
  assert.ok(!/String\(data\.settingsLoadError\)\}/.test(web('views/tools/IsilonDirUsageTool.jsx')), '표지 객체를 글자로 바꿔 [object Object] 로 그리지 않는다');
});

/* ═══ C — 웹 postJson 은 409 본문을 던지지 않고 돌려준다(112회차가 '전수 대조하지 못했다' 고 남긴 호출부) ═══════════════════ */
test('C 서버: 그 라우트들이 실제로 409 + 본문을 준다(등록부 읽기 오류) — 화면이 그 본문을 성공으로 읽던 전제', () => quiet(async () => {
  // SAN 스위치 등록(POST) — 등록부 읽기 오류 409
  const REG = await import('../src/sanswitch/registry.js');
  put('sanswitch-devices.json', { version: 1, devices: [] });
  REG._resetForTest();
  const san = handlersOf((await import('../src/routes/api/sanSwitch.js')).registerSanSwitch);
  let restore = asDir('sanswitch-devices.json'); pass();
  const r1 = await san('POST /tools/sanswitch/devices', { body: { name: 'sw9', host: '10.0.0.99', type: 'brocade', username: 'admin', password: 'x' } });
  assert.equal(r1.code, 409); assert.equal(r1.body.ok, false); assert.equal(r1.body.readError, true); assert.match(r1.body.reason, /읽지 못한 상태라 저장하지 않았습니다/);
  restore(); pass(); REG._resetForTest();
  // CVP 서버 등록(POST) · 수정(PUT) — 등록부 읽기 오류 409
  const CR = await import('../src/cvp/registry.js');
  CR._resetForTest();
  const cvp = handlersOf((await import('../src/routes/api/cvp.js')).registerCvp);
  restore = asDir('cvp-servers.json'); pass();
  for (const key of ['POST /tools/cvp/servers', 'PUT /tools/cvp/servers/:id']) {
    const r = await cvp(key, { params: key.startsWith('PUT') ? { id: 'cvp1' } : {}, body: { name: 'c', host: '10.0.0.98', authMode: 'token', token: 't' } });
    assert.equal(r.code, 409, key); assert.equal(r.body.ok, false, key);
  }
  restore(); pass(); CR._resetForTest();
  // CVP 서버 수정(PUT)의 입력 거절은 400 + 본문이다 — 웹 putJson 은 400 도 던지지 않아 ‘저장했습니다.’ 가 떴다(등록부가 멀쩡해도 생기는 경로)
  const bad = await cvp('PUT /tools/cvp/servers/:id', { params: { id: 'cvp1' }, body: { name: 'c', host: '', authMode: 'token' } });
  assert.equal(bad.code, 400, JSON.stringify(bad.body)); assert.equal(bad.body.ok, false); assert.ok(String(bad.body.reason || '').length > 0);
}));

test('C 웹 호출부: 409 본문(ok:false · error)을 성공으로 읽지 않는다 — requireChanged 또는 ok 판정(소스)', () => {
  const WEB = path.join(SRC, '..', '..', 'web', 'src');
  const web = (rel) => stripComments(realRead(path.join(WEB, rel), 'utf8'));
  const must = [
    ['views/tools/SanSwitchTool.jsx', /const r = requireChanged\(await postJson\('\/tools\/sanswitch\/devices', form\)\);/, 'SAN 스위치 등록 — 409 에 ‘저장되었습니다.’'],
    ['views/tools/CvpTool.jsx', /const r = requireChanged\(isNew \? await postJson\('\/tools\/cvp\/servers', body\) : await putJson\(/, 'CVP 서버 등록 · 수정 — 409 · 400 에 ‘저장했습니다.’'],
    ['views/tools/PduTool.jsx', /requireChanged\(await postJson\('\/tools\/pdu\/thresholds', \{ enabled, \.\.\.vals \}\)\);/, 'PDU 임계치 — 409 에 ‘저장했습니다.’'],
    ['views/tools/PduTool.jsx', /r\?\.ok === false && !Array\.isArray\(r\.failed\) \? \{ \.\.\.r, failed: \[r\.reason/, 'PDU CSV 가져오기 — 409 사유가 ‘추가 0 · 수정 0’ 에 묻혔다'],
    ['views/tools/BareosLiveTab.jsx', /const out = requireChanged\(await postJson\(`\/tools\/bareos-backup\/jobs\/\$\{encodeURIComponent\(r\.id\)\}\/cancel`/, 'Bareos 실행 취소 — 409 에 ‘취소를 보냈습니다’'],
    ['views/tools/BareosLiveTab.jsx', /const out = requireChanged\(await postJson\(`\/tools\/bareos-backup\/groups\/\$\{encodeURIComponent\(g\.id\)\}\/cancel`, body\)\);/, 'Bareos 그룹 회차 중단 — 409 에 ‘중단을 시작했습니다’'],
    ['views/svcmon/TestWizard.jsx', /else requireChanged\(await postJson\(`\/svcmon\/targets\/\$\{wiz\.targetId\}\/tests`, body\)\);/, '서비스 점검 추가 — 409 에 창이 닫혔다'],
    ['views/GuestAccount.jsx', /setRes\(requireChanged\(r\)\);/, '게스트 계정 추가 — 409 사유가 빈 결과 카드에 묻혔다'],
    ['views/tools/DiskBadTool.jsx', /\.then\(\(r\) => \{ requireChanged\(r\); if \(r\?\.job\) setJobs\(/, '디스크 점검 작업 멈춤 · 다시 보내기 — 409 본문으로 목록에 undefined'],
    ['views/tools/bmFolders/EdgeView.jsx', /const r = requireChanged\(await postJson\('\/tools\/bm-folders\/edge\/pull', \{\}\)\);/, '사본 지금 받기'],
    ['views/tools/FocusMonTool.jsx', /if \(r\?\.ok === false \|\| !r\?\.job\) return \{ ok: false, reason: r\?\.reason/, '연결 시험 일괄 — 409 사유'],
    ['views/tools/FocusMonBulk.jsx', /if \(b\?\.ok === false \|\| !b\?\.job\) return \{ ok: false, reason:/, '가져오기 뒤 연결 시험 — 409 사유'],
  ];
  for (const [file, re, why] of must) assert.match(web(file), re, `${file}: ${why}`);
  const sm = web('views/SvcMonitor.jsx');
  assert.equal((sm.match(/requireChanged\(await postJson\('\/svcmon\/folders(?:\/move)?',/g) || []).length, 3, '서비스 모니터 폴더 만들기 · 옮기기 셋 — 409 본문을 삼키지 않는다');
  assert.ok(!/[^(]await postJson\('\/svcmon\/folders/.test(sm), '판정 없이 부르는 폴더 호출이 남지 않았다');
});
