/**
 * central/linkCheckEdge.js — 엣지가 잰 링크 결과 **수신**(v2.552).
 *
 * 엣지→중앙·엣지→vCenter·엣지↔엣지는 **중앙에서 잴 수 없다**(중앙이 그 경로로 나가지 않는다).
 * 그래서 엣지가 재서 올리고, 진실의 원천은 여전히 중앙의 `link-check.db` 다(화면·이력이 한 곳).
 *
 * ⚠⚠ **agent 는 인증된 값으로 덮어쓴다**(v2.548 F5): 본문의 `agent` 를 믿으면 엣지 하나가 남의
 *   법인 링크 상태를 위조할 수 있다. 링크 id 의 측정 주체(`from`)도 그 agent 여야 한다 —
 *   아니면 **버리고 개수를 밝힌다**(`rejected`). 조용히 받으면 '정상' 이 위조된다.
 * ⚠⚠ **상한은 링크 수만이 아니라 본문 크기·단계 수**다(v2.548 S2): 한 보고가 링크 5만 개를
 *   실으면 전이·DB 가 통째로 막힌다. 잘린 것은 `omitted` 로 밝힌다.
 * ⚠ 본문의 null·문자열 원소를 그대로 순회하면 TypeError 가 나고, **express 4 는 async 핸들러의
 *   throw 를 잡지 않아 요청이 응답 없이 매달린다**(v2.548 S1) — 원소마다 형을 확인한다.
 */
import { envPositive } from '../util/envNumber.js';   // 99회차: env 수치는 공용 해석기로(Infinity · 음수 · 숫자 아님 → 기본값)
import { demoLinkInputs } from '../mock/demo/edge.js'; // v2.708 데모(mock) 링크 입력 보강
import { insertResults } from '../linkcheck/db.js';
import { PHASES } from '../linkcheck/phases.js';
import { KIND_KEYS, EDGE_KINDS, linkIdOf, buildLinks } from '../linkcheck/links.js';
import { loadCollectors, registryLoadError } from '../collector/registry.js';
import { listRegistry as listVcenters } from '../vcenter/registry.js';
import { loadLinkCheckSettings } from '../linkcheck/settings.js';
import { capTrim, capStr } from '../util/capStr.js';

/** 보고 1건당 링크 상한. 링크 140개 규모를 넉넉히 덮고 폭주는 막는다. */
export const REPORT_LINK_MAX = Math.max(50, envPositive(process.env.LINKCHECK_REPORT_LINK_MAX, 500));
/** 링크 id·대상 길이 상한(v2.606 CEN2606-01). 중앙이 계산하는 id 는 종류 + 엣지 이름 + vCenter id 라 이 안에 든다. */
export const LINK_ID_MAX = 256;
export const LINK_TO_MAX = 128;
/** 오래된 보고는 '지금 상태' 가 아니다(기본 3시간 — v2.548 규약과 같은 값). */
export const REPORT_STALE_MS = Math.max(600_000, envPositive(process.env.LINKCHECK_REPORT_STALE_MS, 3 * 3_600_000));
/** 주기 기반 낡음 경계의 여유(엣지 한 주기의 점검 소요·전송 지연을 덮는다). */
export const REPORT_STALE_SLACK_MS = 10 * 60_000;
/**
 * v2.770(점검 R5-E1-3): 엣지 보고 낡음 경계 = max(REPORT_STALE_MS, 주기 × 3 + 여유)(순수 — gpu/guestWhy.js edgeReportStaleMs 선례).
 *   엣지 워커는 주기마다 한 번 보고하고(agent/linkCheckWorker.js) 주기는 6시간까지 허용된다(linkcheck/settings.js MAX_INTERVAL_MS) —
 *   고정 3시간이면 주기 > 3h 인 정상 엣지의 링크가 매 주기 후반 '보고 오래됨'(no-data) 이었다. 주기를 모르면 고정값 그대로(넓히지 않는다).
 *   서버 `stale` 과 화면에 내려가는 `reportStaleMs` 는 **이 함수 하나**로 만든다(판정 복제 금지).
 */
export function reportStaleLimitMs(intervalMs) {
  const iv = (intervalMs == null || intervalMs === '') ? NaN : Number(intervalMs);
  return Math.max(REPORT_STALE_MS, Number.isFinite(iv) && iv > 0 ? iv * 3 + REPORT_STALE_SLACK_MS : 0);
}
/** 지금 설정의 점검 주기로 낡음 경계를 낸다. 설정을 못 읽으면 고정값(넓히지 않는다). */
export function currentReportStaleMs() {
  try { return reportStaleLimitMs(loadLinkCheckSettings()?.intervalMs); } catch { return REPORT_STALE_MS; }
}
/**
 * v2.770(점검 R5-E1-3): 엣지 결과 ts(엣지 시계)를 **수신 시각 기준**으로 환산한다(순수).
 *   예전에는 엣지 ts 를 그대로 적재하고 미래만 잘랐다 — 엣지 시계가 3×주기(기본 15분)보다 늦으면 갓 잰 정상 링크가
 *   늘 '오래된 측정' 이었다. 엣지가 보고 본문에 실은 자기 시각(`body.at`)과 측정 ts 의 차이(= 엣지 시계로 잰 측정 나이)는
 *   시계 차이에 흔들리지 않으므로, 중앙 수신 시각에서 그 나이를 뺀다. `body.at` 이 없으면(옛 본문) 예전 규칙(미래만 자름).
 * @param {*} rawTs  엣지가 보낸 측정 ts
 * @param {*} edgeAt 엣지가 보낸 보고 시각(엣지 시계)
 * @param {number} at 중앙 수신 시각
 */
export function edgeTsToCentral(rawTs, edgeAt, at) {
  const n = iOr(rawTs);
  if (!(n > 0)) return at;
  const ea = iOr(edgeAt);
  if (!(ea > 0)) return n <= at + 5 * 60_000 ? n : at;
  const ageOnEdge = Math.max(0, ea - n);            // 측정이 보고보다 뒤면(엣지 오류) 나이 0
  return Math.max(1, at - ageOnEdge);
}

const _reports = new Map();    // agent -> { at, version, links, ok, failed, skipped, rejected, omitted }
const t = (v) => String(v ?? '').trim();
function iOr(v) { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? Math.round(n) : null; }

/** 단계 객체를 **아는 키만** 남겨 담는다(엣지가 보낸 임의 필드를 DB·화면에 흘리지 않게). */
function sanitizeSteps(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const ph of PHASES) {
    const s = raw[ph];
    if (!s || typeof s !== 'object') continue;
    out[ph] = {
      ok: s.ok === true,
      ms: iOr(s.ms),
      ...(s.failKind ? { failKind: capTrim(s.failKind, 40) } : {}),
      ...(s.error ? { error: capTrim(s.error, 300) } : {}),
      ...(s.status != null ? { status: iOr(s.status) } : {}),
      ...(s.certDaysLeft != null ? { certDaysLeft: iOr(s.certDaysLeft) } : {}),
      ...(s.certStatus ? { certStatus: capTrim(s.certStatus, 20) } : {}),
      ...(s.subject ? { subject: capTrim(s.subject, 120) } : {}),
      ...(s.issuer ? { issuer: capTrim(s.issuer, 120) } : {}),
      ...(s.protocol ? { protocol: capTrim(s.protocol, 20) } : {}),
      ...(s.bodySnippet ? { bodySnippet: capTrim(s.bodySnippet, 400) } : {}),
      ...(Array.isArray(s.addrs) ? { addrs: s.addrs.filter((a) => typeof a === 'string').slice(0, 8).map((a) => capStr(a, 64)) } : {}),
    };
  }
  return out;
}

/**
 * 엣지 보고 수신.
 * @param {string} agent  **인증된** agent 이름(`req.centralAuth.agent`)
 * @param {object} body   `{ at, version, results:[{ link, verdict, steps, summary, skipped }] }`
 */
/**
 * v2.607(감사 LEFT2607-01 — 재현): 중앙이 **그 agent 에게 내려준 링크 id 집합**(link-check-config 와 같은 계산 —
 *   buildLinks 중 EDGE_KINDS · from === agent). id 재계산 대조(CEN2606-01)는 엣지가 준 `to` 로 다시 계산하므로 `to` 를
 *   바꾸면 임의 id 가 그대로 통과해 link_latest 에 행이 쌓였다. 등록부를 읽지 못하면 null(판정할 수 없음 — 결정(56~75) 65 ①:
 *   예전에는 null 이면 검사 없이 받았다. 이제 등록부 로드 오류의 null 은 putEdgeLinkReport 가 503 으로 보류한다). enabled 는 보지 않는다(끈 직후 도착한 보고).
 */
export function assignedEdgeLinkIds(agent, ctx = null) {
  const ag = String(agent || '').toLowerCase();
  try {
    const st = loadLinkCheckSettings();
    // 결정 G2 · G3 반증 후속 ⑤: 보고 1건에 등록부를 세 번 읽고 복호했다(여기 · 여기의 registryLoadError · 호출부의 registryLoadError) — 호출부가 한 번 읽은 것(ctx)을 쓴다.
    const cols = ctx ? ctx.cols : loadCollectors();
    // 결정(56~75 남긴 것) 65 ①(65회차 남긴 것): 등록부가 손상 · 못 읽음이면 loadCollectors 는 빈 목록이다 — 그것으로 계산하면 '배정 0'(전부 notAssigned 거절)이 된다.
    //   주석대로 null(판정할 수 없음)을 돌려주고, 호출부가 503 으로 보류시킨다(엣지는 다음 주기에 다시 보낸다).
    if (ctx ? ctx.regErr : registryLoadError({ skipLoad: true })) return null;
    const inp = demoLinkInputs({ vcenters: listVcenters(), pairs: st.pairs, collectors: cols }); // v2.708: mock 아니면 입력 그대로
    const { links } = buildLinks({ collectors: cols, vcenters: inp.vcenters, pairs: inp.pairs, settings: st });
    return new Set(links.filter((l) => EDGE_KINDS.includes(l.kind) && String(l.from || '').toLowerCase() === ag).map((l) => String(l.id).toLowerCase()));
  } catch { return null; }
}

export async function putEdgeLinkReport(agent, body = {}) {
  const ag = t(agent);
  if (!ag) return { ok: false, reason: 'agent 를 확인할 수 없습니다.' };
  // 후속 ⑤: 등록부는 이 보고 처리에서 한 번만 읽는다(읽기 · 판정 · 배정 계산이 같은 값을 본다).
  let reg;
  try { const cols = loadCollectors(); reg = { cols, regErr: registryLoadError({ skipLoad: true }) }; } catch (e) { reg = { cols: [], regErr: e || true }; }
  const assigned = assignedEdgeLinkIds(ag, reg);
  // 65 ①: 등록부를 못 읽어 배정을 판정할 수 없으면 받지 않는다(503 — 빈 배정으로 전부 거절하거나 검사 없이 받지 않는다). 엣지는 다음 주기에 다시 보낸다.
  if (assigned == null && reg.regErr) {
    return { ok: false, registryUnreadable: true, stored: 0, reason: 'registryUnreadable', detail: '중앙 수집 서버 등록부를 읽지 못해 이 엣지에 배정된 링크를 확인할 수 없습니다 — 보고를 받지 않았습니다(등록부를 고치면 다음 주기에 다시 받습니다).' };
  }
  let notAssigned = 0;
  const at = Date.now();
  const raw = Array.isArray(body?.results) ? body.results : [];
  const omitted = Math.max(0, raw.length - REPORT_LINK_MAX);
  const list = raw.slice(0, REPORT_LINK_MAX);

  const toSave = [];
  // 65회차 F2: 한 보고 안의 같은 링크 id 는 한 번만 받는다 — 엣지 워커는 링크마다 한 번만 싣는다. ts 만 다른 같은 id 가
  //   INSERT OR IGNORE 를 지나 표본 · 일 롤업(n · 실패 수)을 그만큼 부풀렸다. 두 번째부터는 rejected 로 센다(조용히 버리지 않는다).
  const seenIds = new Set();
  let rejected = 0; let skipped = 0;
  for (const r of list) {
    if (!r || typeof r !== 'object') { rejected += 1; continue; }
    const link = (r.link && typeof r.link === 'object') ? r.link : null;
    const id = t(link?.id);
    const kind = t(link?.kind);
    if (!id || !KIND_KEYS.includes(kind)) { rejected += 1; continue; }
    /*
     * ⚠ 엣지는 **자기가 재는 종류**(EDGE_KINDS)의, **자기가 주체인**(from === agent) 링크만 올릴 수
     *   있다. 이 두 검사를 지우면 엣지 하나가 중앙 측정분이나 남의 법인 링크를 덮어쓴다.
     */
    if (!EDGE_KINDS.includes(kind)) { rejected += 1; continue; }
    if (t(link.from).toLowerCase() !== ag.toLowerCase()) { rejected += 1; continue; }

    if (r.skipped) { skipped += 1; continue; }        // 점검하지 않은 것은 적재하지 않는다
    /*
     * ⚠⚠ v2.606(감사 CEN2606-01 — 재현): **id 도 대조한다.** id 는 DB 기본키인데 from 만 보고 받아서, 개별 토큰
     *   edgeA 가 `{id:'edge->central|edgeB|central', from:'edgeA'}` 를 보내면 **edgeB 의 push 링크 행이 edgeA 의 ok 로
     *   덮였다** — 죽은 엣지가 '정상' 으로 보인다(이 기능의 존재 이유를 가린다). 또 임의 id 500개가 push 마다
     *   link_latest 에 새 행으로 쌓였다. id 는 links.js linkIdOf(kind, from, to) 로 결정되므로 **재계산해 같을 때만**
     *   받는다. 비교는 대소문자 무시다 — from 검사가 대소문자 무시이고 중앙 등록부(remoteAgent) 표기가 엣지 이름과
     *   대소문자만 다를 수 있다(정상 보고를 거절하지 않게). 점검하지 않은(skipped) 항목은 적재하지 않으므로 이 대조 전에 센다.
     */
    const to = t(link.to);
    if (id.length > LINK_ID_MAX || to.length > LINK_TO_MAX) { rejected += 1; continue; }
    if (id.toLowerCase() !== linkIdOf(kind, link.from, to).toLowerCase()) { rejected += 1; continue; }
    if (assigned && !assigned.has(id.toLowerCase())) { rejected += 1; notAssigned += 1; continue; } // v2.607 LEFT2607-01
    const v = (r.verdict && typeof r.verdict === 'object') ? r.verdict : null;
    if (!v) { rejected += 1; continue; }
    if (seenIds.has(id.toLowerCase())) { rejected += 1; continue; }
    seenIds.add(id.toLowerCase());
    const steps = sanitizeSteps(r.steps);
    const safeLink = {
      id: capTrim(id, LINK_ID_MAX), kind, by: 'edge', from: ag, to: capTrim(to, LINK_TO_MAX),
      host: capTrim(link.host, 255), port: iOr(link.port),
    };
    toSave.push({
      link: safeLink,
      ts: edgeTsToCentral(r.ts, body?.at, at),       // v2.770(점검 R5-E1-3): 수신 시각 기준 — 원본 엣지 ts 는 detail.edgeTs
      verdict: {
        ok: v.ok === true,
        phase: capTrim(v.phase, 20), failKind: capTrim(v.failKind, 40),
        reached: capTrim(v.reached, 80), totalMs: iOr(v.totalMs),
      },
      steps,
      summary: capTrim(r.summary, 300),
      detail: { steps, link: safeLink, byEdge: ag, edgeTs: iOr(r.ts) },
      byNode: ag,
    });
  }

  const saved = await insertResults(toSave, { byNode: ag });
  const savedN = saved.ok === false ? Math.max(0, Math.trunc(Number(saved.committed)) || 0) : toSave.length;
  const failed = toSave.filter((x) => !x.verdict.ok).length;
  _reports.set(ag, {
    at, version: capTrim(body?.version, 40),
    /*
     * ⚠ v2.554 — **엣지가 '왜 0건인지' 를 말한다.** v2.552~2.553 은 0건이면 push 자체를 하지
     *   않아 중앙이 '첫 보고 대기' 라고만 말했다(기다려도 영원히 안 채워진다). 이제 엣지가
     *   사유(`note`)와 '중앙이 껐다'(`disabled`)를 실어 보내고 화면이 그대로 옮긴다.
     */
    note: capTrim(body?.note, 200), disabledOnCentral: body?.disabled === true,
    links: toSave.length + skipped, ok: toSave.length - failed, failed, skipped,
    rejected, omitted, notAssigned,
    dbOk: saved.ok !== false, dbError: saved.error || '',
    ...(saved.ok === false && savedN > 0 ? { dbSaved: savedN } : {}),   // v3.80 반증 3차 확정 1: 일부만 들어갔다
  });
  // v2.681(감사 R2F-03): DB 를 못 썼으면 '저장됨' 이라 답하지 않는다 — 예전에는 insertResults 가 {ok:false} 를 돌려줘도
  //   ok:true · stored:N 이라 엣지 상태가 매 주기 '저장 N건' 이었다(v2.611 'DB 불가는 200 이 아니라 503' 규약의 형제 누락).
  //   보고 상태(_reports — dbOk:false)는 위에서 그대로 남긴다(화면이 원인을 말한다). 라우트가 이 표지로 503 을 낸다.
  //   v3.80(반증 3차 확정 1 — 재현): 적재는 조각 트랜잭션이라 중간에 실패하면 앞 조각은 들어가 있다. stored 는 **실제로 들어간 결과 수**이고
  //   partial 이면 사유가 '일부만 저장' 을 말한다(예전에는 stored:0 · '쓸 수 없습니다' — 들어간 행이 있는데 엣지 · 화면이 '저장 안 됨' 이라 했다).
  //   상태 코드는 503 그대로다 — 이번 보고가 온전히 저장되지 않았다는 것은 같다.
  if (saved.ok === false) {
    const partial = savedN > 0;
    return {
      ok: false, dbUnavailable: true, stored: savedN, ...(partial ? { partial: true, total: toSave.length } : {}),
      reason: partial ? `중앙 통신 점검 DB 에 보고의 일부(${savedN}/${toSave.length}건)만 저장했습니다 — 나머지는 저장되지 않았습니다` : '중앙 통신 점검 DB 를 쓸 수 없습니다',
      ...(saved.error ? { dbError: capTrim(String(saved.error), 200) } : {}),
    };
  }
  return {
    ok: true, stored: toSave.length, events: saved.events || 0,
    skipped, rejected, omitted, ...(notAssigned ? { notAssigned } : {}),
    // ⚠ 엣지가 '중앙이 받았는가' 를 화면에 말할 수 있게 그대로 되돌려 준다(v2.548 H6).
    centralEnabled: true,
  };
}

/**
 * 그 엣지의 마지막 보고. `stale` 은 **모듈이 찍은 시각**으로 판정한다(v2.548 테스트 규약).
 * v2.770(점검 R5-E1-3): 경계는 reportStaleLimitMs(주기) — `staleMs` 를 넘기지 않으면 지금 설정의 주기로 낸다.
 */
export function edgeLinkReport(agent, { staleMs } = {}) {
  const r = _reports.get(t(agent));
  if (!r) return null;
  const limit = Number(staleMs) > 0 ? Number(staleMs) : currentReportStaleMs();
  const ageMs = Date.now() - r.at;
  return { ...r, stale: ageMs > limit, ageMs, staleMs: limit };
}

export function allEdgeLinkReports({ staleMs } = {}) {
  const limit = Number(staleMs) > 0 ? Number(staleMs) : currentReportStaleMs(); // 설정 파일은 한 번만 읽는다
  const out = {};
  for (const ag of _reports.keys()) out[ag] = edgeLinkReport(ag, { staleMs: limit });
  return out;
}

export function _resetEdgeLinkReportsForTest() { _reports.clear(); }
