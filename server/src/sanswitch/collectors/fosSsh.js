/**
 * sanswitch/collectors/fosSsh.js — Brocade Fabric OS SSH CLI 수집기(v2.410).
 *
 * 왜 SSH 가 기본인가: FOS REST API 는 **8.2.1 이상에만 있다**. 현장에는 그보다 낮은 펌웨어가
 * 흔히 남아 있고, 그 장비에는 CLI 말고 경로가 없다. 그래서 SSH 를 기본 방식으로 둔다.
 *
 * 실행 명령(전부 읽기 전용 — 스위치 구성을 바꾸지 않는다):
 *   switchshow        포트 표(인덱스/슬롯·포트/속도/상태/타입/연결 WWN) ← 필수
 *   chassisshow       모델(Chassis Family)·시리얼
 *   firmwareshow      FOS 버전
 *   licenseshow       라이선스(POD 포함)
 *   porterrshow       포트별 누적 에러/프레임 카운터
 *   sfpshow -all      SFP 광레벨(Tx/Rx dBm)·온도·벤더
 *   switchstatusshow  스위치 종합 헬스
 *   fanshow / psshow  FRU 상태
 *   nsshow            네임서버(연결 장비 심볼릭 이름)
 *   cfgshow           조닝(활성 설정·zone 멤버·별칭) ← v2.511, 조닝 그림의 원천
 *
 * ⚠ cfgshow 출력은 대형 패브릭에서 수십~수백 KB 다(사용자 실장비에서 42KB 지점까지 확인).
 *   대화식 터미널에서는 FOS 가 `--More--(byte N)` 페이저를 붙이는데, 이 구현은 **비대화식 exec
 *   채널**이라 보통 붙지 않는다. 그래도 붙으면 파서가 그 흔적을 보고 `truncated` 로 밝힌다
 *   (조용히 일부만 보여주지 않는다). 출력 상한은 sshExec 의 4MB 를 그대로 쓴다.
 *
 * 부분 실패는 숨기지 않는다 — switchshow 만 성공해도 포트 현황은 보여주고, 실패한 섹션은
 * sections 에 사유를 남긴다(권한이 낮은 계정은 nsshow/licenseshow 가 막히는 경우가 있다).
 */

import { withSsh } from '../../proxy/sshExec.js';
import { reqTimeoutMs } from '../../agent/envTimeout.js';
import { emptySnapshot, summarizePorts, MAX_PORTS } from '../types.js';
import { applyRates, skipRates } from '../rates.js';
import * as P from './fosParse.js';
import { zoningFromText } from '../zoningCollect.js';
import { envPositive } from '../../util/envNumber.js'; // v3.17.6: 양수 env 는 하나로(음수 · Infinity 를 통과시키지 않는다)


/** porterrshow 열 이름 → 포트 행 필드(축약 표시용, v2.590 F3). */
const ERR_FIELD_OF = { crc_err: 'errCrc', enc_in: 'errEncIn', enc_out: 'errEncOut', link_fail: 'errLinkFail',
  loss_sync: 'errLossSync', loss_sig: 'errLossSig', disc_c3: 'discC3' };
function approxFields(approx) {
  if (!Array.isArray(approx) || !approx.length) return {};
  const errApprox = approx.map((k) => ERR_FIELD_OF[k]).filter(Boolean);
  const framesApprox = approx.includes('frames_rx') || approx.includes('frames_tx');
  return { ...(errApprox.length ? { errApprox } : {}), ...(framesApprox ? { framesApprox: true } : {}) };
}

const RAW_LIMIT = envPositive(process.env.SANSW_CLI_RAW_LIMIT, 4000);
export const CMD_TIMEOUT_MS = reqTimeoutMs(process.env.SANSW_CLI_TIMEOUT_MS, 45_000, { max: 1_800_000 });   // v2.606 TIM2606-03

/*
 * ── 세션 예산(v2.741 감사 DEV-02 — v2.528 Unity 와 같은 유형의 재발) ─────────────────────────────────
 * 이 세션은 18개 항목(후보 포함 최대 21회 exec)을 명령당 45초로 돌린다. 폴러의 장비 시한(`sanswitch/poller.js
 * DEVICE_TIMEOUT_MS`, 기본 120초)은 그 합보다 한참 작다 — 느린 명령 셋(고RTT 의 errshow 페이저·디렉터의
 * `sfpshow -all`·대형 패브릭 cfgshow)이 시한까지 가면 `withDeadline` 이 세션을 끊고, 폴러의 catch 가 빈 스냅샷으로
 * 바꿔 **이미 받은 switchshow·porterrshow 까지 통째로 버린다**(직전 정상 스냅샷도 덮인다). 그래서 세션이 스스로
 * 남은 시간을 보고, 모자라면 새 명령을 **시작하지 않고** 여기까지의 결과를 돌려준다(`storage/collectors/cliSsh.js
 * runCliSession` 과 같은 방식). 건너뛴 항목은 사유와 함께 `errors`(→ sections)·`extra.cliSkipped`(개수)·`cliSkippedKeys` 에 남긴다(조용한 생략 금지).
 *  · 필수 항목(switchshow)은 예산을 무시한다 — 그것이 없으면 스냅샷 자체가 무의미하다(그래서 맨 앞이다).
 *  · 월간 점검용 느린 명령(errdump/errshow·bottleneckmon)과 ISL·LSAN 은 맨 뒤다 — 예산이 모자라면 그것부터 빠진다.
 *  · 예산은 **장비 시한보다 반드시 작아야 한다**(같거나 크면 이 가드가 발동하기 전에 폴러가 먼저 던진다) —
 *    그래서 장비 시한 env 를 함께 읽어 `min(예산, 장비 시한 − 여유)` 로 묶는다(`test/audit2741f.test.js` 가 산수를 고정한다).
 */
/**
 * 장비 시한 — **여기가 하나뿐인 원천**이다(58회차 F3: 폴러 `sanswitch/poller.js` · 재수집 큐 `collectRequests.js` 가 이 값을 가져다 쓴다).
 * 빈 값·0·숫자 아님·무한대 → 120초, 그 밖은 하한 30초. 예전에는 폴러가 식을 따로 들고 있어 'Infinity' · '-Infinity' 에서 갈렸다.
 */
const envMsOrNull = (v) => { const n = Number(v); return Number.isFinite(n) && n !== 0 ? n : null; };
export const DEVICE_TIMEOUT_MS = Math.max(30_000, envMsOrNull(process.env.SANSW_DEVICE_TIMEOUT_MS) ?? 120_000);
/** 장비 시한과 예산 사이 여유 — 마지막 명령의 채널 열기 왕복(고RTT 800ms+)·세션 종료가 이 안에 들어간다. */
export const DEADLINE_MARGIN_MS = 15_000;
/** 남은 예산이 이보다 적으면 새 명령을 시작하지 않는다(시작해 놓고 잘리면 결과가 버려진다). 명령 시한이 짧게 설정된 현장에서도 비율을 지킨다. */
export const MIN_SLICE_MS = Math.min(5_000, Math.max(250, Math.floor(CMD_TIMEOUT_MS / 4)));
export const SESSION_BUDGET_MS = Math.max(MIN_SLICE_MS * 2, Math.min(
  reqTimeoutMs(process.env.SANSW_CLI_SESSION_BUDGET_MS ?? 100_000, 100_000, { min: 5_000, max: 1_800_000 }),
  DEVICE_TIMEOUT_MS - DEADLINE_MARGIN_MS));
/** 예산 때문에 시작하지 않은 항목의 사유 — Unity(cliSsh)와 같은 문구(같은 뜻을 두 갈래로 말하지 않는다). */
export const BUDGET_SKIP_REASON = '수집 시간 예산 초과로 이번 주기에는 실행하지 않았습니다(다음 주기에 시도).';

/**
 * 명령 명세. required 인 것이 실패하면 전체 수집 실패.
 * cmds 는 후보 목록 — 앞에서부터 시도해 쓸 만한 출력이 나오면 멈춘다(버전차 폴백).
 * ⚠ Virtual Fabrics 장비는 논리 스위치 컨텍스트를 먼저 바꿔야 한다. 다만 `setcontext` 는
 *   세션 상태를 바꾸는 명령이라, 각 exec 이 독립 채널인 이 구현에서는 유지되지 않는다.
 *   그래서 VF 는 **명령마다 앞에 붙여** 실행한다(`setcontext N; switchshow`).
 */
/**
 * 명령 가용성 조사(v2.412 — 실장비 진단으로 교정).
 *
 * v2.411 에서는 `switchstatusshow` 가 안 되자 '흔히 쓰이는 경로'를 **추측해서** 하나씩
 * 찔러봤다. 사용자가 실장비에서 확인해 준 결과 그 추측은 틀렸고, 더 중요하게는
 * **그 명령 자체가 이 스위치에 없었다**:
 *
 *   > which switchstatusshow
 *   which: no switchstatusshow in (/fabos/link_bin:/bin:/usr/bin:/sbin:/usr/sbin:
 *          /fabos/link_abin:/fabos/link_sbin:/fabos/link_rbin:/fabos/factory:/fabos/xtool)
 *   > ls /fabos/&#42;/switchstatusshow  →  No such file or directory
 *
 * 그래서 경로를 추측하지 않고 **장비에 직접 묻는다**: 세션 시작에 한 번 `echo $PATH` 로 실제
 * 검색 경로를 받고, 그 디렉터리들의 파일 목록으로 '이 스위치가 가진 명령 집합'을 만든다.
 * 이후에는 있는 명령만 실행하고, 없는 명령은 **시도조차 하지 않고** 사유를 남긴다.
 *
 * 얻는 것: ① 없는 명령에 6번씩 SSH 왕복하던 낭비 제거 ② '왜 안 되는지'가 추측이 아닌 사실로
 * 표시됨 ③ 모델·펌웨어마다 다른 명령 구성에 코드 변경 없이 적응.
 *
 * ⚠ root 계정은 raw 셸을 받지만 admin 계정의 로그인 셸은 FOS CLI 라, **계정에 따라 쓸 수 있는
 *   명령이 다르다**. 그래서 캐시 키에 계정을 포함한다.
 */
const CAPS_TTL_MS = Math.max(60_000, envPositive(process.env.SANSW_CAPS_TTL_MS, 6 * 3600_000));
const _caps = new Map(); // `${host}|${user}` → { at, has:Set<string>, path:string[] }
/** 명령 조사 캐시 키 — probeCommands 호출부와 pruneCaps 가 같은 규칙을 쓴다. */
export function capsKeyOf(device) { return `${device?.host}|${device?.username}`; }
/**
 * v2.689(C-06): 등록부에서 빠진 장비(또는 바뀐 계정)의 조사 결과를 지운다(예전엔 지우는 곳이 없었다).
 * 이번 주기 장비 키(liveKeys)는 절대 지우지 않는다. 등록부를 못 읽은 주기는 호출부가 부르지 않는다.
 */
export function pruneCaps(liveKeys, store = _caps) {
  const live = liveKeys instanceof Set ? liveKeys : new Set(liveKeys || []);
  let removed = 0;
  for (const k of [...store.keys()]) if (!live.has(k)) { store.delete(k); removed += 1; }
  return removed;
}
/** 테스트 전용 */
export function _peekCaps() { return _caps; }

/** 장비가 돌려준 경로 문자열 중 **안전한 절대경로만** 통과(셸 조립에 그대로 들어가므로). */
const SAFE_DIR = /^\/[A-Za-z0-9._/-]{1,200}$/;

export async function probeCommands(sh, key) {
  const cached = _caps.get(key);
  if (cached && Date.now() - cached.at < CAPS_TTL_MS) return cached;
  try {
    const pr = await sh.exec('echo $PATH', 15_000);
    const dirs = String(pr.stdout || '').trim().split(':').map((d) => d.trim())
      .filter((d) => SAFE_DIR.test(d)).slice(0, 20);
    if (!dirs.length) throw new Error('PATH 를 읽지 못했습니다');
    const ls = await sh.exec(`ls ${dirs.join(' ')} 2>/dev/null`, 25_000);
    const has = new Set(String(ls.stdout || '').split(/\s+/).map((x) => x.trim()).filter(Boolean));
    if (!has.size) throw new Error('명령 목록이 비었습니다');
    const rec = { at: Date.now(), has, path: dirs };
    _caps.set(key, rec);
    return rec;
  } catch (e) {
    // 조사 실패 시에는 '전부 있다'고 보고 그냥 실행한다 — 조사 실패가 수집 실패로 번지면 안 된다.
    const rec = { at: Date.now(), has: null, path: [], probeError: e.message };
    _caps.set(key, rec);
    return rec;
  }
}

/**
 * 실행할 명령 목록. `sfpshow` 처럼 옵션 유무가 버전마다 다른 것만 후보를 둔다
 * (경로 추측 후보는 없앴다 — 위 머리말 참조).
 */
/**
 * 수집 명령 정의 — 항목마다 **후보 명령을 순서대로** 시도한다(v2.522).
 *
 * 사용자 요청(2026-09-16): "실행되지 않는 명령어가 있는데, 결과가 비슷한 실행 가능한 명령어를
 * 찾아서 대체해줘". 현장 계정(`rbash`)에 `switchstatusshow`·`licenseshow`·`sensorshow`·
 * `errdump`·`bottleneckmon`·`fabricshow` 가 없다.
 *
 * ── v2.521 까지의 결함(이 구조 변경의 이유) ─────────────────────────────────────
 * 후보 목록(`cmds`)은 있었지만 **`bin` 이 항목당 하나**여서, 첫 후보의 실행 파일이 없으면
 * `probeCommands` 가 **항목 전체를 건너뛰었다**. 그래서 `errdump` 가 없는 이 스위치에서
 * 뒤 후보인 `errshow` 는 **한 번도 시도되지 않았다** — 실제로는 `errshow` 가 있는데 RASLog 가
 * 영영 '확인 불가' 였던 원인이다. 이제 후보마다 자기 `bin` 을 갖고, **후보 전부가 없을 때만**
 * 항목을 건너뛴다.
 *
 * ── 정직 규약 ────────────────────────────────────────────────────────────────
 *  · 어느 후보로 확인했는지(`usedCmds[key]`)를 스냅샷에 싣는다 — 화면·보고서가 '무엇으로
 *    확인했는가' 를 밝힌다. 대체 명령의 출력은 원 명령과 완전히 같지 않을 수 있기 때문이다.
 *  · `paged: true` 후보는 페이저 자동 응답 경로(`sh.execPaged`)로 실행한다. 일반 exec 으로
 *    부르면 시한까지 매달린 뒤 출력을 버린다(`errshow` 가 그 경우다).
 *  · 대체가 없는 항목은 그대로 '확인 불가' 로 남긴다 — 비슷한 다른 명령을 억지로 끼워 넣어
 *    **다른 것을 측정해 놓고 같은 것이라 말하지 않는다**.
 */
function specs(vfId) {
  const pre = vfId ? `setcontext ${vfId}; ` : '';
  const K = (cmd, bin, extra = {}) => ({ cmd: `${pre}${cmd}`, bin, label: cmd, ...extra });
  return [
    { key: 'switchshow', required: true, cmds: [K('switchshow', 'switchshow')] },
    { key: 'chassisshow', cmds: [K('chassisshow', 'chassisshow')] },
    { key: 'firmwareshow', cmds: [K('firmwareshow', 'firmwareshow')] },
    { key: 'licenseshow', cmds: [K('licenseshow', 'licenseshow')] },
    { key: 'porterrshow', cmds: [K('porterrshow', 'porterrshow')] },
    { key: 'sfpshow', cmds: [K('sfpshow -all', 'sfpshow'), K('sfpshow', 'sfpshow')] },
    { key: 'switchstatusshow', cmds: [K('switchstatusshow', 'switchstatusshow')] },
    { key: 'fanshow', cmds: [K('fanshow', 'fanshow')] },
    { key: 'psshow', cmds: [K('psshow', 'psshow')] },
    { key: 'nsshow', cmds: [K('nsshow', 'nsshow')] },
    { key: 'cfgshow', cmds: [K('cfgshow', 'cfgshow')] },
    /* ── 월간 점검(v2.519) + 대체 후보(v2.522) ─────────────────────────────────
     * 전부 **선택**이다 — 후보가 모두 없으면 시도조차 하지 않고 보고서가 '확인 불가(명령 없음)'
     * 로 표시한다.
     */
    // 온도·전압: sensorshow 가 없으면 tempshow(온도만). **전압은 못 본다** — 판정이 그 사실을 밝힌다.
    { key: 'sensorshow', cmds: [K('sensorshow', 'sensorshow'), K('tempshow', 'tempshow')] },
    /*
     * RASLog: `errdump`(비대화형)가 1순위, 없으면 `errshow`.
     * ⚠ v2.519~2.521 의 "errshow 를 쓰지 말 것" 은 **정정됐다**(v2.522). 근거: 사용자 스크린샷에서
     *   이 스위치는 errdump 가 없고 errshow 만 있으며, 출력이 `Type <CR> to continue, Q<CR> to
     *   stop:` 페이저로 멈춘다. 그래서 금지가 아니라 **페이저 자동 응답**(`proxy/sshExec.execPaged`
     *   — 응답 횟수 상한 + 시한 + 프롬프트 제거)으로 다룬다. 일반 exec 으로 되돌리지 말 것.
     */
    { key: 'errdump', cmds: [K('errdump', 'errdump'), K('errshow', 'errshow', { paged: true })] },
    { key: 'bottleneckmon', cmds: [K('bottleneckmon --show', 'bottleneckmon')] },
    // 패브릭: fabricshow 가 없으면 islshow 로 **구성원 도메인만** 유추한다(이름·principal 은 모른다).
    { key: 'fabricshow', cmds: [K('fabricshow', 'fabricshow')] },
    /* ── ISL 점검(v2.522, 사용자 요청 "isl 점검 기능 추가") ──────────────────── */
    { key: 'islshow', cmds: [K('islshow', 'islshow')] },
    { key: 'trunkshow', cmds: [K('trunkshow', 'trunkshow')] },
    // LSAN 은 FC 라우터를 쓰는 환경에서만 있다 — 없는 것이 정상이므로 정보로만 싣는다.
    { key: 'lsanshow', cmds: [K('lsan --show', 'lsan')] },
  ];
}

async function runSession(device, signal, { trace = null, verbose = false, budgetMs = SESSION_BUDGET_MS, maySend = null, log = null } = {}) {
  const creds = {
    host: device.host, port: Number(device.sshPort) || 22,
    username: device.username, password: device.password || '', signal,
    maySend, onPasswordSent: log?.sent,   // 비밀번호를 보내기 직전에 묻고, 보냈다고 적는다(연결 시험 — util/sendGuard.js)
    trace, verbose, // 연결 테스트 추적(v2.421) — 폴러는 넘기지 않는다(null)
    singlePasswordAttempt: device.singlePasswordAttempt === true,   // 키볼트 ‘먼저 확인’ — 비밀번호를 한 번만(두 방식을 광고하는 스위치에 같은 값을 두 번 보내지 않게)
  };
  // v2.741(DEV-02): 예산 시계는 **접속 전**에 시작한다 — 장비 시한도 핸드셰이크를 포함해 세기 때문이다(cliSsh 와 같다).
  const budget = Number.isFinite(Number(budgetMs)) && Number(budgetMs) > 0 ? Number(budgetMs) : SESSION_BUDGET_MS;
  const startedAt = Date.now();
  const leftMs = () => budget - (Date.now() - startedAt);
  return withSsh(creds, async (sh) => {
    log?.settled(); const out = {}; const raw = []; const errors = {}; let countersAt = null;
    const skipped = [];   // 예산이 모자라 **시작조차 하지 않은** 항목 — 반드시 밝힌다
    // 이 스위치가 실제로 가진 명령 집합을 먼저 조사한다(경로 추측 금지 — 위 머리말).
    trace?.('명령 가용성 조사(echo $PATH; ls) — 캐시 6시간');
    const caps = await probeCommands(sh, capsKeyOf(device));
    if (caps.probeError) trace?.(`명령 조사 실패(그대로 진행): ${caps.probeError}`, 'warn');
    else trace?.(`PATH ${caps.path.length}개 디렉터리 · 확인된 명령 ${caps.has.size}개`);
    if (caps.probeError) raw.push({ key: '_probe', cmd: 'echo $PATH; ls $PATH', ok: false, sample: `명령 조사 실패(그대로 실행합니다): ${caps.probeError}` });
    else raw.push({ key: '_probe', cmd: 'echo $PATH; ls $PATH', ok: true, sample: `PATH: ${caps.path.join(':')}\n확인된 명령 ${caps.has.size}개` });

    const usedCmds = {};
    for (const spec of specs(device.vfId)) {
      // 후보마다 자기 실행 파일을 갖는다 — **후보 전부가 없을 때만** 항목을 건너뛴다(v2.522).
      const avail = spec.cmds.filter((k) => !(caps.has && k.bin && !caps.has.has(k.bin)));
      if (!avail.length) {
        const bins = [...new Set(spec.cmds.map((k) => k.bin).filter(Boolean))];
        const why = `이 스위치에 ${bins.map((b) => `'${b}'`).join(' · ')} 명령이 없습니다(펌웨어/계정이 제공하지 않음)`;
        errors[spec.key] = why;
        raw.push({ key: spec.key, cmd: bins.join(' | '), ok: false, sample: `${why}\n확인 경로: ${caps.path.join(':')}` });
        if (spec.required) throw new Error(`${spec.key}: ${why}`);
        continue;
      }
      // ── 세션 예산(v2.741 DEV-02) — 필수가 아니면 남은 시간이 모자랄 때 시작하지 않는다 ──
      if (!spec.required && leftMs() < MIN_SLICE_MS) {
        skipped.push(spec.key);
        errors[spec.key] = BUDGET_SKIP_REASON;
        raw.push({ key: spec.key, cmd: avail.map((k) => k.cmd).join(' | '), ok: false, skipped: 'budget', sample: `${BUDGET_SKIP_REASON} — 세션 예산 ${Math.round(budget / 1000)}초` });
        trace?.(`${spec.key}: ${BUDGET_SKIP_REASON}`, 'warn');
        continue;
      }
      let lastErr = null; let done = false;
      for (const [ci, k] of avail.entries()) {
        // 후보를 넘어갈 때도 예산을 본다 — 앞 후보가 시한까지 매달렸으면 뒤 후보를 시작하지 않는다.
        if (ci > 0 && !spec.required && leftMs() < MIN_SLICE_MS) { lastErr = new Error(BUDGET_SKIP_REASON); break; }
        try {
          // 남은 예산 안에서만 기다린다(필수 항목은 제 시한 그대로) — 한 명령이 장비 시한을 넘겨 앞 결과까지 버려지지 않게.
          const slice = spec.required ? CMD_TIMEOUT_MS : Math.max(MIN_SLICE_MS, Math.min(CMD_TIMEOUT_MS, leftMs()));
          // 페이저로 멈추는 명령은 자동 응답 경로로(일반 exec 은 시한까지 매달린 뒤 출력을 버린다).
          const r = k.paged
            ? await sh.execPaged(k.cmd, { timeoutMs: slice })
            : await sh.exec(k.cmd, slice);
          const stdout = String(r.stdout || '');
          const stderr = String(r.stderr || '');
          // FOS 는 오류를 exit 0 + 본문/stderr 문구로 내는 경우가 흔하다. 'command not found' 는
          // 줄 중간에 나오므로(`sh: licenseshow: command not found`) 앵커 없이 본다 —
          // 앵커를 걸어 두면 실패를 '성공(빈 내용)'으로 오인해 대체 경로를 시도하지 않는다.
          const looksError = !stdout.trim()
            || /command not found|not recognized|no such file or directory/i.test(stdout)
            || /^\s*(invalid command|permission denied|not supported)/i.test(stdout)
            || /command not found|not recognized|no such file or directory/i.test(stderr);
          raw.push({ key: spec.key, cmd: k.cmd, ok: !looksError, paged: !!k.paged, pages: r.pages ?? null, truncated: !!r.truncated, sample: (stdout || stderr).slice(0, RAW_LIMIT) });
          if (looksError) { lastErr = new Error(firstLine(stdout || stderr) || '빈 출력'); continue; }
          out[spec.key] = stdout;
          if (spec.key === 'porterrshow') countersAt = Date.now();   // v2.602 COL-2602-02: 카운터를 받은 시각
          // **무엇으로 확인했는가** — 대체 명령의 출력은 원 명령과 같지 않을 수 있어 반드시 남긴다.
          usedCmds[spec.key] = { cmd: k.label, alt: k.bin !== spec.cmds[0].bin, paged: !!k.paged, truncated: !!r.truncated, pages: r.pages ?? null };
          done = true; break;
        } catch (e) {
          lastErr = e;
          raw.push({ key: spec.key, cmd: k.cmd, ok: false, sample: `실행 오류: ${e.message}`.slice(0, RAW_LIMIT) });
        }
      }
      if (!done) {
        errors[spec.key] = lastErr?.message || '명령 실패';
        if (spec.required) throw new Error(`${spec.key}: ${errors[spec.key]}`);
      }
    }
    return { out, raw, errors, usedCmds, countersAt, skipped, elapsedMs: Date.now() - startedAt, budgetMs: budget };
  });
}

const firstLine = (t) => String(t || '').split(/\r?\n/).find((l) => l.trim())?.trim().slice(0, 200) || '';

/**
 * 파싱 결과 합성(순수 — 테스트가 SSH 없이 이 함수만 검증한다).
 * @param out    { switchshow, chassisshow, ... } 각 명령의 stdout
 * @param errors { key: 사유 }
 */
// v2.602(감사 COL-2602-02): opts.countersAt = porterrshow 를 **받은 시각**. 처리량(f/s)의 분모는 두 주기의 '카운터 읽은
//   시각' 차이여야 한다 — 예전에는 조립 시각(뒤 명령 10여 개가 끝난 뒤)이라 뒤 단계 소요가 주기마다 흔들리면 오류 없이
//   틀린 값이 됐다. 값이 없으면 예전처럼 호출 시각(시험·단독 호출 호환). fosRest.js 와 같은 규칙.
// v2.770(점검 R5-E3-3): opts.noRates = 연결 테스트 — 처리량 기준값(rates._prev)을 덮지 않는다(rates.skipRates).
export function buildSnapshot(device, out = {}, errors = {}, usedCmds = {}, { countersAt = null, noRates = false } = {}) {
  const snap = emptySnapshot(device);
  const sw = P.parseSwitchShow(out.switchshow || '');
  const chassis = P.parseChassisShow(out.chassisshow || '');
  const errs = P.parsePortErrShow(out.porterrshow || '');
  const sfps = P.parseSfpShow(out.sfpshow || '');
  const ns = P.parseNsShow(out.nsshow || '');
  const status = P.parseSwitchStatusShow(out.switchstatusshow || '');
  const licenses = P.parseLicenseShow(out.licenseshow || '');

  snap.name = sw.header.switchName || device.name || device.host;
  snap.switchState = sw.header.switchState || '';
  snap.wwn = sw.header.switchWwn || '';
  snap.domainId = sw.header.switchDomain != null ? Number(sw.header.switchDomain) : null;
  snap.fabricOs = P.parseFirmwareShow(out.firmwareshow || '');
  // 모델은 chassisshow 의 'Chassis Family'. 그게 없으면 **추측하지 않고** switchshow 의
  // switchType 원값을 화면이 그대로 보여준다(extra.switchType) — 타입 코드→모델명 매핑표는
  // 확실하지 않아 만들지 않았다. 틀린 모델명을 보여주느니 원값이 낫다.
  snap.model = chassis.model || '';
  snap.serial = chassis.serial || '';
  // 조닝(v2.511) — switchshow 헤더의 활성 설정 **이름**에 더해, cfgshow 로 zone 멤버까지 읽는다.
  // v2.510 까지는 이름 한 줄뿐이고 `zones: 0` 은 하드코딩이었다(그래서 그림을 그릴 수 없었다).
  const headerCfg = (sw.header.zoning || '').replace(/^ON\s*\(?|\)?$/gi, '').trim();
  snap.zoning = zoningFromText(out.cfgshow || '', headerCfg);
  // 네임서버가 알려주는 FC4 역할(있을 때만) — 조닝 그림의 역할을 '추정' 이 아니라 '확정' 으로
  // 만든다. 없으면 빈 객체이고 그림은 구조 추론으로 떨어진다(fosParse.parseNsRoles 주석 참조).
  snap.nsRoles = P.parseNsRoles(out.nsshow || '');

  const list = sw.ports.slice(0, MAX_PORTS).map((p) => {
    const e = errs[p.index] || {};
    const s = (p.slot != null ? sfps[p.slotPort] : sfps[p.index]) || {};   // v2.595: 디렉터는 slot/port 키
    return {
      index: p.index, slot: p.slot, slotPort: p.slotPort, address: p.address,
      state: p.state, stateRaw: p.stateRaw, speed: p.speed, portType: p.portType,
      attached: p.attached, attachedName: ns[String(p.address || '').toLowerCase()] || '',
      comment: p.comment,
      // `enc_in`(프레임 **안**의 인코딩 오류)은 v2.521 에 추가했다 — 사용자 제공 해석표가
      // enc_in 을 '물리 Layer 문제' 신호로 따로 구분한다. 파서는 이미 읽고 있었고 옮기지만 않았다.
      errCrc: e.crc_err ?? null, errEncIn: e.enc_in ?? null, errEncOut: e.enc_out ?? null, errLinkFail: e.link_fail ?? null,
      errLossSync: e.loss_sync ?? null, errLossSig: e.loss_sig ?? null, discC3: e.disc_c3 ?? null,
      inFrames: e.frames_rx ?? null, outFrames: e.frames_tx ?? null,
      // v2.590 F3: k/m/g 로 축약된(반올림된) 카운터 — 판정이 증분(당월 신규·f/s)을 보류한다.
      ...approxFields(e._approx),
      inBytes: null, outBytes: null,   // SSH porterrshow 는 옥텟을 주지 않는다 → bps 대신 fps
      sfpTempC: s.tempC ?? null, sfpVoltageMv: s.voltageMv ?? null,
      txPowerDbm: s.txPowerDbm ?? null, rxPowerDbm: s.rxPowerDbm ?? null,
      sfpVendor: s.vendor || '', sfpSerial: s.serial || '', sfpPartNumber: s.partNumber || '',
    };
  });
  const rate = noRates ? skipRates(list) : applyRates(device.id, list, Number.isFinite(countersAt) ? countersAt : Date.now());
  snap.ports = { ...summarizePorts(list), truncated: sw.ports.length > MAX_PORTS };
  snap.licenses = licenses;
  // FRU 상태는 fanshow/psshow 가 우선(정상/장애 판정이 있다). 그 명령이 없는 장비에서는
  // chassisshow 의 유닛 개수로 대체한다 — 개수만 알 뿐 정상 여부는 모르므로 ok:null 로 두고
  // 화면이 '3개'처럼 개수만 표시하게 한다(모르는 것을 '정상'으로 칠하지 않는다).
  const fans = P.parseFruShow(out.fanshow || '') || (chassis.fans ? { ok: null, total: chassis.fans } : null);
  const psus = P.parseFruShow(out.psshow || '') || (chassis.psus.length ? { ok: null, total: chassis.psus.length } : null);
  snap.health = {
    status: status.status || (sw.header.switchState || ''),
    fans, psus, powerWatts: chassis.powerWatts, powerPartial: chassis.powerPartial, psuDetail: chassis.psus.slice(0, 8), // v2.601 COL-2601-06 — 부분 합 표식
    tempC: Math.max(...list.map((p) => p.sfpTempC ?? -Infinity)) > -Infinity
      ? Math.max(...list.map((p) => p.sfpTempC ?? -Infinity)) : null,
    // v2.590(감사 F6): **상태를 읽었을 때만 숫자**다. switchstatusshow 가 없거나(rbash) 형식을 못 읽어 모니터가
    // 0개면 `null`(확인 불가) — 0 으로 두면 화면이 측정 없이 '헬스 경보 없음' 이라 말한다(확인 불가를 정상으로 칠함).
    alerts: Object.keys(status.monitors || {}).length
      ? Object.values(status.monitors).filter((v) => v !== 'HEALTHY').length : null,
    monitors: status.monitors || {},
  };
  /**
   * 월간 점검 원천(v2.519). 스냅샷에 **파싱 결과만** 싣는다 — 원문(errdump 는 수천 줄)을 넣으면
   * `/central/inventory` push 와 응답 캐시에서 매 주기 직렬화된다(v2.505 규약과 같은 이유).
   * 각 항목은 `parsed` 를 들고 있어, 판정이 '형식 미인식' 과 '정상' 을 구분할 수 있다.
   */
  snap.extra = {
    ...(snap.extra || {}),
    // sensorshow 가 없으면 tempshow 로 대체된다 — **온도만** 나오고 전압은 알 수 없다.
    // 어느 명령이었는지는 `usedCmds.sensorshow` 가 알려주고 판정이 그 사실을 문구에 적는다.
    sensors: out.sensorshow
      ? (usedCmds.sensorshow?.cmd === 'tempshow' ? P.parseTempShow(out.sensorshow) : P.parseSensorShow(out.sensorshow))
      : null,
    raslog: out.errdump ? P.parseErrDump(out.errdump, 200) : null,
    bottleneck: out.bottleneckmon ? P.parseBottleneckMon(out.bottleneckmon) : null,
    fabricMembers: out.fabricshow ? P.parseFabricShow(out.fabricshow) : null,
    // ISL 점검(v2.522, 사용자 요청)
    isl: out.islshow ? P.parseIslShow(out.islshow) : null,
    trunk: out.trunkshow ? P.parseTrunkShow(out.trunkshow) : null,
    lsan: out.lsanshow ? P.parseLsanShow(out.lsanshow) : null,
  };
  snap.sections = {
    ports: 'ok',
    chassis: out.chassisshow ? 'ok' : (errors.chassisshow || 'skip'),
    firmware: out.firmwareshow ? 'ok' : (errors.firmwareshow || 'skip'),
    counters: out.porterrshow ? 'ok' : (errors.porterrshow || 'skip'),
    sfp: out.sfpshow ? 'ok' : (errors.sfpshow || 'skip'),
    health: out.switchstatusshow ? 'ok' : (errors.switchstatusshow || 'skip'),
    licenses: out.licenseshow ? 'ok' : (errors.licenseshow || 'skip'),
    nameserver: out.nsshow ? 'ok' : (errors.nsshow || 'skip'),
    zoning: out.cfgshow ? 'ok' : (errors.cfgshow || 'skip'),
    // ⚠ v2.522 추가 — 이 4개가 sections 에 없어서 화면이 실패 **사유**(예: `rbash: sensorshow:
    //   command not found`)를 못 보여주고 범용 문구로 퇴화했다(스크린샷에서 확인).
    sensors: out.sensorshow ? 'ok' : (errors.sensorshow || 'skip'),
    raslog: out.errdump ? 'ok' : (errors.errdump || 'skip'),
    bottleneck: out.bottleneckmon ? 'ok' : (errors.bottleneckmon || 'skip'),
    fabric: out.fabricshow ? 'ok' : (errors.fabricshow || 'skip'),
    isl: out.islshow ? 'ok' : (errors.islshow || 'skip'),
    trunk: out.trunkshow ? 'ok' : (errors.trunkshow || 'skip'),
    lsan: out.lsanshow ? 'ok' : (errors.lsanshow || 'skip'),
  };
  snap.extra = {
    // ⚠⚠ **`...snap.extra` 를 지우지 말 것**(v2.522 에 발견한 v2.519 결함): 이 대입이 위에서
    //   채운 월간 점검 원천(sensors·raslog·bottleneck·fabricMembers·isl·trunk·lsan)을 **통째로
    //   덮어쓰고 있었다.** 그래서 그 명령들이 성공해도 판정은 언제나 '확인 불가' 였다 —
    //   현장 스위치가 실제로 그 명령을 갖고 있지 않아 증상이 구분되지 않았고, v2.522 의 회귀
    //   테스트(`sanHealth2522.test.js` 스냅샷 조립)가 처음 잡아냈다.
    ...(snap.extra || {}),
    collectMethod: 'ssh',
    // **무엇으로 확인했는가**(v2.522) — 대체 명령의 출력은 원 명령과 같지 않을 수 있어
    // 화면·보고서가 이 값을 그대로 밝힌다(예: `sensorshow` 대신 `tempshow` → 전압은 미확인).
    usedCmds,
    // chassisshow 에서 얻은 섀시 식별·가동 정보(v2.411 — 실장비 출력에 'Chassis Family' 가
    // 없어 모델명을 못 읽는 대신, 실제로 들어 있는 값들을 그대로 노출한다).
    chassisPartNumber: chassis.partNumber || '', chassisId: chassis.chassisId || '',
    awakeDays: chassis.awakeDays, aliveDays: chassis.aliveDays,
    // 속도(처리량)는 두 번째 수집부터 나온다 — UI 가 '아직 계산 전'을 정직하게 안내하도록.
    rateReady: rate.computed, rateGapSec: rate.gapSec,
    rateUnit: 'fps', // SSH 는 옥텟 카운터가 없어 프레임/초만 계산된다
    switchType: sw.header.switchType || '', switchRole: sw.header.switchRole || '',
    fabricName: sw.header.FabricName || '',
  };
  snap.ok = true;
  return snap;
}

/**
 * 수집 진입점. raw(명령 원문)는 연결 테스트에서만 쓰고 스냅샷에는 넣지 않는다(대역폭).
 * `budgetMs` — 세션 예산(기본 `SESSION_BUDGET_MS`). 바깥 시한이 장비 시한보다 짧은 호출부(연결 테스트 60초)는
 *   그 시한보다 작은 값을 넘겨야 같은 보호를 받는다.
 */
export async function collect(device, { withRaw = false, signal, trace = null, verbose = false, budgetMs = SESSION_BUDGET_MS, noRates = false, maySend = null, log = null } = {}) {
  const r = await runSession(device, signal, { trace, verbose, budgetMs, maySend, log });
  trace?.(`출력 해석: 성공 섹션 ${Object.keys(r.out).length}개, 실패 ${Object.keys(r.errors).length}개${Object.keys(r.errors).length ? ` (${Object.keys(r.errors).join(', ')})` : ''}`);
  const snap = buildSnapshot(device, r.out, r.errors, r.usedCmds || {}, { countersAt: r.countersAt ?? null, noRates });
  // v2.741(DEV-02): 예산으로 건너뛴 항목은 '명령이 없는 장비' 와 조치가 다르다 — 개수·이름을 스냅샷에 싣는다.
  //   `cliSkipped` 는 스토리지 Unity(unitySsh)와 같은 뜻·같은 모양(개수)이고, 무엇을 뺐는지는 `cliSkippedKeys` 가 말한다.
  if (r.skipped?.length) snap.extra = { ...(snap.extra || {}), cliSkipped: r.skipped.length, cliSkippedKeys: r.skipped.slice(), cliBudgetMs: r.budgetMs };
  return withRaw ? { snap, raw: r.raw } : snap;
}
