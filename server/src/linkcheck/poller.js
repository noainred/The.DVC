/**
 * linkcheck/poller.js — 통신 점검 폴러(v2.552).
 *
 * 규약(회귀 방지 — 루트 CLAUDE.md '적용된 성능 메커니즘'):
 *  · **재진입 가드**를 수동 실행('지금 점검')과 **공유**한다 — 연타가 점검 세션을 곱하지 않게.
 *  · **동시성 제한**(`concurrency`, 기본 6) — 링크가 140개까지 늘 수 있고 한꺼번에 열면 매 주기
 *    소켓 수백 개가 열린다. 고RTT(폴란드·미국동부 RTT 800ms↑) 환경에서는 그 자체가 지연이다.
 *  · `startAdaptiveTimer(getMs, fn, opts)` — `setInterval` 은 생성 시 간격에 묶여 중앙에서 주기를
 *    바꿔도 재시작해야 먹는다.
 *  · prune 스로틀 `(++tick % N) === 0` — `% N === 1` 이나 `tick++ % N === 0` 은 **기동 첫 틱에
 *    즉발**해 보존기간을 줄인 직후 재시작이 차액을 한 번에 지운다(v2.453).
 *
 * ⚠⚠ **중앙은 `by:'central'` 링크만 잰다.** 엣지가 재는 링크를 중앙에서 돌리면 '중앙에서 안
 *   닿는다' 를 그 링크 상태로 기록하는 거짓이 된다(엣지는 닿는다) — 그 값은 엣지 보고
 *   (`central/linkCheckEdge.js`)가 채운다.
 */
import { config, currentVersion } from '../config.js';
import { startAdaptiveTimer } from '../util/adaptiveTimer.js';
import { loadCollectors } from '../collector/registry.js';
import { listRegistry as listVcenters } from '../vcenter/registry.js';
import { buildLinks, CENTRAL_KINDS } from './links.js';
import { buildSettingsTargets } from './settingsLinks.js';
import { runSettingsTarget } from './settingsRun.js';
import { loadLinkCheckSettings, linkCheckEnabled, onLinkCheckSettingsChange, linkCheckSettingsLoadError } from './settings.js';
import { runLink } from './run.js';
import { insertResults, pruneLinkCheck, latestAll } from './db.js';
import { poolSettled } from '../util/pool.js'; // v2.579: 동시성 풀 단일 소스
import { judge, summaryText } from './phases.js';
import { isMockMode } from '../mock/demo/flags.js';
// v2.708: 데모(mock) 모드 — 접속하지 않고 합성 측정값을 적재한다(판정·DB 는 그대로). mock 이 아니면 아무것도 바꾸지 않는다.
import { demoLinkInputs, demoLinkResult, demoSettingsResult, isDemoCollector } from '../mock/demo/edge.js';
import { yieldTurn } from '../util/timeSlice.js';

/*
 * **측정자 이름은 지어내지 않는다.** 이 폴러는 중앙에서도 엣지에서도 돈다(중계 엣지는 자기
 * 하위 수집 서버를 갖는다). 엣지에서 돈 측정을 `byNode:'central'` 로 적으면 "중앙에서 쟀다" 는
 * 거짓이 되고, 나중에 로그를 보는 사람이 어느 노드에서 안 닿았는지를 잘못 판단한다.
 */
const selfNode = () => (config.agent?.centralUrl ? (String(config.agent?.name || '').trim() || 'edge') : 'central');

let running = false;          // 재진입 가드 — 수동 실행과 공유한다
let _last = null;             // 마지막 주기 요약(화면이 '언제 점검했나' 를 말한다)
let timer = null;
let tick = 0;
// 162회차(159 L1 반증): 정리를 건너뛴 사실이 **그 정리 틱의 last 에만** 실려 다음 주기에 사라졌다(12주기 가운데 1주기만 보임 · 콘솔 기록 없음).
//   설정을 못 읽는 상태가 이어지면 정리는 계속 건너뛴다 — 상태에 계속 싣고(설정이 읽히면 곧바로 내린다) 콘솔에 한 번 남긴다.
let _pruneSkipped = '';

export function linkCheckPollerStatus() {
  const s = loadLinkCheckSettings();
  return {
    enabled: linkCheckEnabled(), running,
    ...(isMockMode() ? { demo: true } : {}),
    intervalMs: s.intervalMs, concurrency: s.concurrency,
    ...(_pruneSkipped && linkCheckSettingsLoadError() ? { pruneSkipped: _pruneSkipped } : {}),
    last: _last,
  };
}

/** 지금 이 노드가 잴 수 있는 링크. 중앙/엣지 판정은 `config.agent.name` 이 아니라 역할로 한다. */
export function centralLinks() {
  const cols = loadCollectors();          // ⚠ 토큰이 필요하므로 redact 되지 않은 원본을 쓴다
  const s = loadLinkCheckSettings();
  const inp = demoLinkInputs({ vcenters: listVcenters(), pairs: s.pairs, collectors: cols }); // mock 아니면 입력 그대로
  const { links, counts, problems } = buildLinks({
    collectors: cols, vcenters: inp.vcenters, pairs: inp.pairs, settings: s,
  });
  return {
    all: links, counts, problems,
    mine: links.filter((l) => CENTRAL_KINDS.includes(l.kind) && l.enabled !== false),
    collectors: cols,
  };
}

// v2.579(ARCH-01): 풀 스캐폴드는 util/pool.js 하나다 — 항목별 결과 모양(예전 그대로)만 여기서 입힌다.
async function pool(items, limit, fn) {
  return (await poolSettled(items, limit, fn)).map((r) => (r.status === 'fulfilled' ? r.value : { error: String(r.reason?.message || r.reason) }));
}

/*
 * v2.769(점검 R4-D3-1): **항목 하나가 주기(= 재진입 가드)를 영원히 붙잡지 못하게** 항목 단위 하드 시한을 둔다.
 *   예전에는 stepSmtp 가 FIN 에 끝나지 않으면 poolSettled 가 끝나지 않고 running 이 영구 true 라, 그 뒤의 모든 주기와
 *   '지금 점검' 이 already-running 이었다(중앙 링크 측정까지 정지 · 엣지도 같은 폴러). 루트 CLAUDE.md '폴러 재진입 가드 —
 *   주기에 상한'. 단계 함수들은 이제 각자 실제 타이머로 소켓을 끊으므로(protocols.js) 이 시한은 **최후 방어선**이다 —
 *   단계 함수가 signal 을 받지 않아 여기서는 결과만 포기한다. 시한 = 모든 단계 시한의 합 + 여유(한 항목이 실제로 거치는
 *   단계의 합보다 항상 크다 — 정상 점검을 자르지 않는다). 시한에 걸린 항목은 조용히 버리지 않고 skipped 사유로 센다.
 */
export const ITEM_DEADLINE_SLACK_MS = 30_000;
export function itemDeadlineMs(timeouts = {}) {
  const keys = ['dnsMs', 'tcpMs', 'tlsMs', 'httpMs', 'sshMs', 'smtpMs'];
  const sum = keys.reduce((a, k) => a + (Number.isFinite(Number(timeouts[k])) && Number(timeouts[k]) > 0 ? Number(timeouts[k]) : 0), 0);
  return sum + ITEM_DEADLINE_SLACK_MS;
}
export async function runWithItemDeadline(fn, ms, onTimeout) {
  let timer = null;
  try {
    return await Promise.race([
      Promise.resolve().then(fn),
      new Promise((resolve) => { timer = setTimeout(() => resolve(onTimeout()), ms); }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
}
const deadlineSkip = (ms) => `항목 시한 초과(${Math.round(ms / 1000)}초) — 단계가 끝나지 않아 이번 주기 결과를 버렸습니다.`;

/**
 * 한 주기. `trigger:'manual'` 이어도 **같은 가드**를 쓴다.
 * @returns {{ok:boolean, skipped?:string, checked?:number, failed?:number, skippedLinks?:number}}
 */
export async function pollOnce({ trigger = 'timer' } = {}) {
  if (running) return { ok: false, skipped: 'already-running' };
  if (!linkCheckEnabled()) return { ok: false, skipped: 'disabled' };
  running = true;
  const startedAt = Date.now();
  try {
    const s = loadLinkCheckSettings();
    const { mine, counts, problems, collectors } = centralLinks();
    // 전체 점검 16회차(T-2 — 재현): 수집 서버는 **id 로** 찾는다 — 표시 이름 키 Map 은 같은 이름 항목 중 마지막만 남아, 다른 수집 서버의 토큰을
    //   엉뚱한 엣지 URL 로 보냈다(등록부는 id 만 유일). 이름 찾기는 그 이름이 하나뿐일 때만(옛 링크 · 화면 호환).
    const nameCount = new Map();
    for (const c of collectors) { const n = String(c.name || c.id); nameCount.set(n, (nameCount.get(n) || 0) + 1); }
    const ctx = {
      collectors: new Map(collectors.map((c) => [String(c.id || ''), c])),
      collectorsByName: new Map(collectors.filter((c) => nameCount.get(String(c.name || c.id)) === 1).map((c) => [String(c.name || c.id), c])),
      collectorIds: collectors.map((c) => String(c.id || '')),
    };
    const timeouts = { dnsMs: s.dnsTimeoutMs, tcpMs: s.tcpTimeoutMs, tlsMs: s.tlsTimeoutMs, httpMs: s.httpTimeoutMs, sshMs: s.sshTimeoutMs, smtpMs: s.smtpTimeoutMs };

    const itemMs = itemDeadlineMs(timeouts);
    const node = selfNode();
    const demo = isMockMode();
    if (demo) await demoBackfill({ mine, node });
    const results = demo
      ? mine.map((l) => demoLinkResult(l, { byNode: node, judge, summaryText }))
      : await pool(mine, s.concurrency, (l) => runWithItemDeadline(() => runLink(l, { timeouts, ctx, byNode: node }), itemMs,
        () => ({ link: l, ts: Date.now(), skipped: deadlineSkip(itemMs), byNode: node })));

    /*
     * ⚠⚠ **설정 전수 점검도 같은 주기·같은 가드·같은 DB 를 쓴다**(v2.553). 폴러를 하나 더 만들면
     *   재진입 가드가 둘이 되어 같은 장비에 동시에 두 세션이 열린다(CLAUDE.md 폴러 규약).
     *   대상 id 는 `set:<종류>|<ref>` 라 v2.552 링크 id 와 **이름공간이 겹치지 않는다**.
     */
    let setResults = [];
    let setProblems = [];
    let setSourceErrors = [];
    let setIds = [];
    if (s.settingsCheck !== false) {
      const built = await buildSettingsTargets();
      setProblems = built.problems;
      setSourceErrors = built.sourceErrors;
      setIds = built.targets.map((x) => x?.id).filter(Boolean);
      const doable = built.targets.filter((x) => x.enabled !== false && !x.bad
        // 엣지 위임 장비는 중앙에서 닿지 않는 것이 **정상**이다 — 점검해서 '실패' 로 적으면 거짓이다.
        && !(x.agent && node === 'central') && !(node !== 'central' && x.agent && x.agent !== node));
      setResults = demo
        ? doable.map((x) => demoSettingsResult(x, { judge, summaryText }))
        : await pool(doable, s.concurrency, (x) => runWithItemDeadline(() => runSettingsTarget(x, { timeouts, ctx }), itemMs,
          () => ({ target: x, ts: Date.now(), skipped: deadlineSkip(itemMs) })));
    }
    if (demo) await demoEdgeReports();

    const measured = [...results, ...setResults].filter((r) => r && r.verdict);
    const skippedLinks = [...results, ...setResults].filter((r) => r && r.skipped);

    const saved = await insertResults(measured, { byNode: node });
    // 159회차(재현 — audits.md 가 추정으로 남긴 것): 설정을 **못 읽은** 주기의 `s` 는 기본값이다(보존 90 · 30일 · 5년). env 로 강제 켜진 폴러(LINKCHECK_ENABLED=true)는
    //   그 주기에도 돌고, 정리 틱이 걸리면 사용자가 늘려 둔 보존일(예 365일) 대신 기본값으로 지웠다(200일 전 표본 삭제 실측 — 원본 설정 파일은 그 자리에 그대로).
    //   보존일을 모르는 주기에는 지우지 않는다(틱은 그대로 센다 — 다음 정리 틱에 읽히면 그때 지운다) · 건너뛴 사실은 고정 낱말로 남긴다.
    let pruneSkipped = '';
    // ⚠ 스로틀은 `(++tick % N) === 0` — 기동 첫 틱 즉발 금지(v2.453).
    if ((++tick % 12) === 0 && linkCheckSettingsLoadError()) {
      pruneSkipped = 'settings-unreadable';
      if (!_pruneSkipped) console.warn('[linkcheck] 설정 파일을 읽지 못한 상태라 보존 정리를 건너뜁니다 — 보존일을 모른 채 기본값으로 지우지 않습니다(설정이 읽히거나 저장되면 다시 정리합니다).');
      _pruneSkipped = pruneSkipped;
    } else if ((tick % 12) === 0) {
      _pruneSkipped = '';
      /*
       * v2.607(감사 LEFT2607-01): 고아 최신값 정리에 **현재 링크 집합**을 넘긴다 — 예전에는 currentIds 없이 불러
       *   pruneOrphanLatest 가 한 번도 돌지 않았다(엣지 삭제·vCenter 이관으로 사라진 링크가 보존일까지 남았다).
       *   현재 집합 = 중앙이 계산한 전 링크(엣지가 재는 것 포함) ∪ 설정 전수 대상(set:*). 설정 대상을 다 읽지 못한
       *   주기(sourceErrors)에는 그 대상의 행을 지우지 않도록 넘기지 않는다(판정 보류). 설정 점검이 꺼져 있으면 set:* 행은
       *   더 갱신되지 않는 낡은 값이므로 링크 집합만 넘긴다(1일 넘게 갱신되지 않은 것만 지워진다 — db.js LATEST_ORPHAN_MS).
       */
      const currentIds = (setSourceErrors && setSourceErrors.length) ? null : [...centralLinks().all.map((l) => l.id), ...setIds];
      await pruneLinkCheck({ sampleDays: s.sampleRetentionDays, eventDays: s.eventRetentionDays, dailyDays: s.dailyRetentionDays, force: true, currentIds });
    }

    const failed = measured.filter((r) => !r.verdict.ok).length;
    _last = {
      at: startedAt, ms: Date.now() - startedAt, trigger, node,
      links: counts.total, mine: mine.length,
      settingsTargets: setResults.length, settingsProblems: setProblems.length, settingsSourceErrors: setSourceErrors,
      checked: measured.length, failed, ok: measured.length - failed,
      skipped: skippedLinks.length,
      // ⚠ **건너뛴 사유를 조용히 버리지 않는다** — '점검했는데 정상' 과 구분해야 한다.
      // ⚠ 설정 대상은 `target`, v2.552 링크는 `link` 다 — 한쪽만 읽으면 사유가 빈 문자열이 된다.
      skippedReasons: skippedLinks.slice(0, 20).map((r) => ({ id: r.link?.id || r.target?.id || '', reason: r.skipped })),
      skippedTruncated: Math.max(0, skippedLinks.length - 20),
      problems: problems.length,
      dbOk: saved.ok !== false, dbError: saved.error || '',
      // v3.80(반증 3차 확정 1): 조각 적재가 중간에 실패하면 앞 조각은 들어가 있다 — 들어간 결과 수를 따로 실어 화면이 '일부만 기록' 이라 말하게 한다.
      ...(saved.ok === false && Number(saved.committed) > 0 ? { dbSaved: Math.trunc(Number(saved.committed)), dbTotal: measured.length } : {}),
      events: saved.events || 0,
      ...(pruneSkipped ? { pruneSkipped } : {}),
    };
    return { ok: true, checked: measured.length, failed, skippedLinks: skippedLinks.length };
  } catch (e) {
    _last = { at: startedAt, ms: Date.now() - startedAt, trigger, error: String(e?.message || e).slice(0, 300) };
    return { ok: false, error: String(e?.message || e) };
  } finally {
    running = false;
  }
}

/* ── v2.708 데모(mock) — 엣지 측정분 보고 + 첫 주기 과거 이력 백필(접속 없음) ── */
let _demoBackfilled = false;
async function demoEdgeReports({ ts = Date.now() } = {}) {
  const { putEdgeLinkReport } = await import('../central/linkCheckEdge.js');
  const { all } = centralLinks();
  const byFrom = new Map();
  for (const l of all) if (l.by === 'edge' && l.enabled !== false) { if (!byFrom.has(l.from)) byFrom.set(l.from, []); byFrom.get(l.from).push(l); }
  const ver = (() => { try { return currentVersion(); } catch { return ''; } })();
  for (const c of loadCollectors().filter(isDemoCollector)) {
    const name = String(c.name || c.id);
    const links = byFrom.get(name) || [];
    await putEdgeLinkReport(name, { version: ver, results: links.map((l) => demoLinkResult(l, { ts, byNode: name, judge, summaryText })), note: links.length ? '' : '잴 링크가 없습니다(데모)' });
    // v3.80(2026-12-05 7분 측정 p1 — 기동 95초 170ms 멈춤 귀속): 데모 엣지 보고는 DB 가 캐시라 await 가 마이크로태스크뿐이어서 엣지 수십 곳의
    //   합성 · 적재가 한 덩어리였다. 엣지마다 루프 한 바퀴 양보(운영 엣지 보고는 HTTP 로 따로 온다).
    await yieldTurn();
  }
}
async function demoBackfill({ mine, node }) {
  if (_demoBackfilled) return;
  _demoBackfilled = true;
  if ((await latestAll().catch(() => [])).length) return;     // 이미 이력이 있으면 덮지 않는다
  const { putEdgeLinkReport } = await import('../central/linkCheckEdge.js');
  const { all } = centralLinks();
  const now = Date.now(); const step = 15 * 60_000; const span = 3 * 24 * 3_600_000;
  for (let ts = now - span; ts < now; ts += step) {
    await insertResults(mine.map((l) => demoLinkResult(l, { ts, byNode: node, judge, summaryText })), { byNode: node });
    const byFrom = new Map();
    for (const l of all) if (l.by === 'edge' && l.enabled !== false) { if (!byFrom.has(l.from)) byFrom.set(l.from, []); byFrom.get(l.from).push(l); }
    for (const [from, links] of byFrom) await putEdgeLinkReport(from, { results: links.map((l) => demoLinkResult(l, { ts, byNode: from, judge, summaryText })) });
    await yieldTurn();   // 기동 1회 백필이 이벤트 루프를 오래 막지 않게 회차마다 양보
  }
  console.log(`[mock] 통신 점검 데모 이력 백필: ${Math.round(span / step)}회 × 링크 ${all.length}개`);
}

export function startLinkCheckPoller() {
  if (timer) return;
  // 기동 직후에 몰리지 않게 지연 시작(다른 폴러와 겹치면 첫 분에 CPU 가 튄다).
  timer = startAdaptiveTimer(
    () => loadLinkCheckSettings().intervalMs,
    () => pollOnce({ trigger: 'timer' }),
    { firstDelayMs: 45_000, name: 'linkcheck', subscribe: onLinkCheckSettingsChange },
  );
  return timer;
}

export function stopLinkCheckPoller() { timer?.stop?.(); timer = null; }

export function _resetPollerForTest() { running = false; _last = null; tick = 0; _pruneSkipped = ''; }
