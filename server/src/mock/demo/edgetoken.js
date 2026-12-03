/**
 * mock/demo/edgetoken.js — 데모(DATA_SOURCE=mock) **엣지 토큰 맞추기** 이력(v3.75.0 — 하위 탭 순회에서 찾은 빈 곳).
 *
 * 그전에는 #/tools/edge-tokens 의 '자동 적용 작업 기록' 이 '아직 자동 적용 작업이 없습니다' 였고, 데모 엣지 5대가 모두 공유 토큰이었다.
 * 데모에서만 지난 몇 주의 이야기를 넣는다(엣지 접속 · 실제 발급 없음 — 기록과 표만):
 *   · 서울 · 싱가포르 — 수집 토큰 통로로 적용 완료(개별 토큰).
 *   · 프랑크푸르트 — 옛 판(2.775.0)이라 첫 시도는 '통로 없음 — 발급하지 않음'(hint upgrade) → '엣지 업그레이드 뒤 자동 적용' 으로 성공.
 *   · 상하이 — 고RTT 회선에서 엣지 응답 시간 초과 · 배포 기록 없음 → 발급 취소(공유 토큰 그대로) — 실패가 어떻게 남는지 시연.
 *   · 버지니아 — 아직 공유 토큰(화면의 '자동 적용' 버튼이 보이는 행).
 * 개별 토큰 항목은 central/agentTokens.js `seedDemoAgentTokens` 가 **난수의 해시만** 넣는다(평문 없음 — 그 토큰으로 인증되는 요청은 없다).
 * 마지막 사용 시각은 데모 틱이 `touchDemoAgentTokens` 로 올린다(데모 엣지의 합성 pull 과 같은 뜻).
 * 기록의 지문은 합성 값이다(실제 토큰의 지문이 아니다 — 데모 표지 `demo: true`).
 */
import crypto from 'node:crypto';
import { isMockMode } from './flags.js';
import { DEMO_EDGES, DEMO_EDGE_VERSION_FALLBACK } from './edge.js';
import { STEP_LABEL as LABEL, MIN_EDGE_API_VERSION as MIN_API } from '../../central/tokenApplyJob.js';

const SEC = 1000;
const MIN = 60_000;
const DAY = 86_400_000;
const OLD_VER = '2.775.0';
const fpOf = (s) => crypto.createHash('sha256').update(`demo-fp|${s}`).digest('hex').slice(0, 8);
const edgeOf = (slug) => DEMO_EDGES.find((e) => e.slug === slug);
const colUrl = (e) => `https://${e.slug}.demo.invalid:4000`;
const hostOf = (e) => `${e.slug}.corp.example`;

/** 단계 목록 — [key, state, 걸린 초, detail] 을 시각을 이어 붙여 만든다. */
function stepsFrom(start, list) {
  let t = start;
  return list.map(([key, state, secs, detail]) => {
    const at = t; t += Math.max(1, secs) * SEC;
    return { key, label: LABEL[key] || key, state, at, endAt: t, detail };
  });
}
const endOf = (steps, start) => (steps.length ? steps[steps.length - 1].endAt : start);

function okJob(e, start, { by, version, upgradeFirst = false, n }) {
  const fp = fpOf(`${e.id}|${start}`);
  const pre = `수집 서버 ${colUrl(e)} · 엣지 판 ${upgradeFirst ? `${OLD_VER}(수집 토큰 통로는 ${MIN_API} 이상 — 이 판에는 없습니다 · 방금 다시 당겨 확인)` : version} · 보고 이름 ${e.id} · 보고 호스트 ${hostOf(e)} · 배포 기록 없음(SSH 통로 불가)`;
  const steps = stepsFrom(start, [
    ['precheck', 'ok', 2, pre],
    ...(upgradeFirst ? [['upgrade', 'ok', 214, `번들 push(수집 토큰 통로) · 엣지 재시작 / ✓ 엣지 판 ${version} 확인(12회 당김)`]] : []),
    ['issue', 'ok', 1, `발급 · 지문 ${fp}`],
    ['edge-api', 'ok', Math.max(2, Math.round(e.rttMs / 100)), `엣지 적용·확인 성공 · 받은 장비 호스트 ${hostOf(e)}(보고값과 같음) — ✓ 형식 확인 · 지문 ${fp} / ✓ 중앙 확인 성공 — 개별 토큰 · 이름 ${e.id} · ${e.rttMs * 2}ms / ✓ /opt/vmware-portal/portal.env 에 CENTRAL_TOKEN 기록 · 메모리 반영(재시작 없음)`],
    ['verify', 'ok', 38, ''],
    ['deploy-record', 'skip', 1, '배포 기록이 없습니다.'],
  ]);
  const v = steps.find((s) => s.key === 'verify');
  v.detail = `중앙이 새 토큰의 요청을 받아들였습니다(${new Date(v.endAt - 2 * SEC).toISOString()})`;
  return {
    id: `tok_mock-${n}`, agent: e.id, by, startedAt: start, endedAt: endOf(steps, start), state: 'ok', path: 'edge-api', fp,
    edgeHost: hostOf(e), edgeVersion: upgradeFirst ? OLD_VER : version, hint: '', upgradeFirst,
    summary: '개별 토큰 적용 완료(수집 토큰 통로) — Veeam 진행 상태에서 개별 토큰·배정 받기 단계가 바뀌는지 확인하세요.', steps,
  };
}

/** 프랑크푸르트 첫 시도 — 옛 판 · 배포 기록 없음 → 발급하지 않음(hint upgrade). */
function oldVersionJob(e, start, { by, n }) {
  const steps = stepsFrom(start, [
    ['precheck', 'bad', 3, `수집 서버 ${colUrl(e)} · 엣지 판 ${OLD_VER}(수집 토큰 통로는 ${MIN_API} 이상 — 이 판에는 없습니다 · 방금 다시 당겨 확인) · 보고 이름 ${e.id} · 보고 호스트 ${hostOf(e)} · 배포 기록 없음(SSH 통로 불가) — 토큰을 전달할 통로가 없어 발급하지 않았습니다.`],
  ]);
  return {
    id: `tok_mock-${n}`, agent: e.id, by, startedAt: start, endedAt: endOf(steps, start), state: 'failed', path: null, fp: '',
    edgeHost: hostOf(e), edgeVersion: OLD_VER, hint: 'upgrade', upgradeFirst: false,
    summary: `엣지 판 ${OLD_VER} 에는 수집 토큰 통로(${MIN_API} 이상)가 없고 배포 기록(SSH 계정)도 없어 토큰을 전달할 수 없습니다(발급하지 않음). '엣지 업그레이드 뒤 자동 적용' 으로 엣지를 중앙 판으로 올린 뒤 적용하거나(엣지 포탈이 재시작됩니다), 설정 › 엣지·원격 › 원격 법인(DC)에 Edge 노드 포탈 설치에 이 엣지를 등록해 SSH 통로를 여세요.`,
    steps,
  };
}

/** 상하이 — 엣지 응답 시간 초과 · 배포 기록 없음 → 발급 취소(공유 토큰 그대로). */
function timeoutJob(e, start, { by, version, n }) {
  const fp = fpOf(`${e.id}|${start}`);
  const steps = stepsFrom(start, [
    ['precheck', 'ok', 3, `수집 서버 ${colUrl(e)} · 엣지 판 ${version} · 보고 이름 ${e.id} · 보고 호스트 ${hostOf(e)} · 배포 기록 없음(SSH 통로 불가)`],
    ['issue', 'ok', 1, `발급 · 지문 ${fp}`],
    ['edge-api', 'bad', 30, '엣지 응답을 받지 못했습니다(시간 초과 30초) — 새 토큰의 요청도 중앙에 오지 않았습니다'],
    ['ssh', 'skip', 1, '배포 기록(SSH 계정)이 없어 SSH 로 적용할 수 없습니다 — 설정 › 엣지·원격 › 원격 법인(DC)에 Edge 노드 포탈 설치에 이 엣지를 등록하세요.'],
    ['cleanup', 'ok', 1, '발급을 취소했습니다(엣지 전달 실패) — 엣지는 예전처럼 공유 토큰으로 동작합니다.'],
  ]);
  return {
    id: `tok_mock-${n}`, agent: e.id, by, startedAt: start, endedAt: endOf(steps, start), state: 'failed', path: null, fp,
    edgeHost: hostOf(e), edgeVersion: version, hint: '', upgradeFirst: false,
    summary: '엣지에 전달하지 못했습니다: 엣지 응답을 받지 못했습니다(시간 초과 30초)', steps,
  };
}

/**
 * 계획(순수) — { tokens, jobs }. 기록은 최신이 앞(서버 기록과 같은 순서). 데모 엣지가 바뀌면(시험의 가짜 목록) 아는 slug 만 쓴다.
 * @param {{ now?:number, version?:string }} o  version = 중앙 판(데모 엣지가 보고하는 판과 같다)
 */
export function planEdgeTokenDemo({ now = Date.now(), version = DEMO_EDGE_VERSION_FALLBACK } = {}) {
  const at = (days, hour, min = 0) => { const d = new Date(now - days * DAY); d.setHours(hour, min, 0, 0); return Math.min(d.getTime(), now - 5 * MIN); };
  const seoul = edgeOf('edge-seoul'); const sgp = edgeOf('edge-singapore'); const fra = edgeOf('edge-frankfurt'); const sha = edgeOf('edge-shanghai');
  const jobs = []; const tokens = [];
  let n = 0;
  const push = (j) => { jobs.push(j); return j; };
  if (seoul) { const j = push(okJob(seoul, at(26, 10, 12), { by: 'admin', version, n: ++n })); tokens.push({ agent: seoul.id, createdAt: j.steps.find((s) => s.key === 'issue').endAt }); }
  if (sgp) { const j = push(okJob(sgp, at(19, 14, 40), { by: 'admin', version, n: ++n })); tokens.push({ agent: sgp.id, createdAt: j.steps.find((s) => s.key === 'issue').endAt }); }
  if (fra) {
    push(oldVersionJob(fra, at(12, 16, 5), { by: 'admin', n: ++n }));
    const j = push(okJob(fra, at(12, 16, 31), { by: 'admin', version, upgradeFirst: true, n: ++n }));
    tokens.push({ agent: fra.id, createdAt: j.steps.find((s) => s.key === 'issue').endAt });
  }
  if (sha) push(timeoutJob(sha, at(5, 11, 3), { by: 'admin', version, n: ++n }));
  jobs.sort((a, b) => b.startedAt - a.startedAt);
  for (const t of tokens) { t.lastUsedAt = now; t.note = '데모 — 평문 없음(난수의 해시만 · 이 항목으로 인증되는 요청은 없다)'; }
  return { tokens, jobs };
}

let _state = null;   // null | 'done'
/**
 * 개별 토큰(파일이 없을 때만) → 작업 기록(파일이 없을 때만)을 넣는다(mock · 한 번). 데모 틱(idrac.js)이 부른다.
 * 기록과 토큰 표가 어긋나지 않게: 토큰을 넣지 못했고(이미 파일이 있음) 지금 목록에 '완료' 엣지의 토큰이 없으면 기록도 넣지 않는다.
 * @param deps 시험용 주입 { seedTokens(list,{now}), seedJobs(list), listTokens(), version() }
 */
export async function ensureEdgeTokenDemo({ now = Date.now(), deps = null } = {}) {
  if (!isMockMode()) return { skipped: 'not-mock' };
  if (_state) return { skipped: _state };
  _state = 'done';
  const d = deps || await defaultDeps();
  let version = DEMO_EDGE_VERSION_FALLBACK; try { version = d.version() || version; } catch { /* 폴백 */ }
  const plan = planEdgeTokenDemo({ now, version });
  const tokens = d.seedTokens(plan.tokens, { now });
  const have = new Set((d.listTokens() || []).map((t) => String(t.agent || '').toLowerCase()));
  const okAgents = plan.jobs.filter((j) => j.state === 'ok').map((j) => j.agent.toLowerCase());
  const consistent = okAgents.every((a) => have.has(a));
  const jobs = consistent ? d.seedJobs(plan.jobs) : 0;
  if (tokens || jobs) console.log(`[mock] 엣지 토큰 데모: 개별 토큰 ${tokens}개(평문 없음) · 자동 적용 기록 ${jobs}건(엣지 접속 0)`);
  return { tokens, jobs, ...(consistent ? {} : { jobsSkipped: 'tokens-mismatch' }) };
}
async function defaultDeps() {
  const [at, tj, cfg] = await Promise.all([import('../../central/agentTokens.js'), import('../../central/tokenApplyJob.js'), import('../../config.js')]);
  return { seedTokens: at.seedDemoAgentTokens, seedJobs: tj.seedDemoTokenJobs, listTokens: at.listAgentTokens, version: () => cfg.currentVersion() };
}
/** 데모 틱마다 — 데모 개별 토큰의 마지막 사용 시각(합성 pull). mock 에서만. */
export async function touchEdgeTokenDemo(now = Date.now()) {
  if (!isMockMode()) return 0;
  const at = await import('../../central/agentTokens.js');
  return at.touchDemoAgentTokens(now);
}
/** 시험 전용. */
export function _resetEdgeTokenDemoForTest() { _state = null; }
