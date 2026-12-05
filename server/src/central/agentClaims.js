/**
 * central/agentClaims.js — v3.76.0(재반증 5차 — 구조 재설계): **실제 엣지가 개별 토큰으로 인증한 적이 있는 시드 이름**(데모 엣지 이름 — mock/demo/edge.js)의 판정.
 *
 * 왜: 데모 정리(mock/demo/purge.js)는 시드가 쓴 엣지 이름(mock-Edge-Seoul …)의 IP 스캔 자료를 지운다. 사람이 그 이름으로 개별 토큰을 발급해 실제 엣지가 보고를 시작했으면
 *   그 이름의 자료에는 사람 것이 섞였다 — 지우면 안 되고, '스캔 보고 끊김' 알림도 데모로 빼면 안 된다(alerts.js). 예전(4차)에는 토큰 항목의 lastUsedAt 으로 갈랐는데
 *   ① 회전(재발급)이 lastUsedAt 을 비워 새 토큰으로 처음 인증하기 전까지 그 엣지가 '데모' 로 돌아갔고 ② lastUsedAt 은 이름 바인딩 검사 **전에** 찍혀
 *   다른 이름의 엣지에 잘못 넣은 토큰의 403 요청도 '사람 것' 이 됐다(5차 추정 — 코드 판독).
 *   이제 토큰 파일(central-agent-tokens.json)에 `claimed`(소문자 이름 목록)를 따로 두고, central 게이트가 **바인딩 검사를 통과한 요청**에서만 더한다
 *   (agentTokens.noteAgentClaim). 회전 · 회수에도 남는다 — 한 번 실제로 보고한 이름의 자료는 사람 것이 섞였다.
 *
 * 옛 파일(`claimed` 칸 없음 — v3.75 이전 판이 쓴 것)은 그때의 증거로 읽는다: 데모 표지 없는 항목 중 시드 이름 ∧ lastUsedAt 있음(그 판에는 이름 바인딩 전 사용 시각이
 *   있었지만 시드 이름으로 사람이 토큰을 발급할 일이 없었다). 다음 저장이 `claimed` 를 쓰므로 이 추정은 한 번뿐이다. 순수(파일 · 시계를 보지 않는다).
 *
 * ⚠ **아무것도 싣지 않는 leaf** 다 — 백업 복원 적용(backup/stagedRestore.js)이 config 보다 먼저 돌며 이 판정을 쓴다(restoreSweep114 '기동 순서' 가 고정).
 *   시드 이름 판정(mock/demo/edge.js — flags → runtime-settings → config 를 싣는다)은 부르는 쪽이 넘긴다: 토큰 모듈은 isSeededDemoEdge 로 거르고,
 *   복원 병합은 거르지 않고 합친다(읽을 때 토큰 모듈이 다시 거른다).
 */

export const normAgentName = (a) => String(a ?? '').trim().toLowerCase();

/**
 * 파싱한 토큰 파일 객체에서 '인증한 이름' 집합(소문자). 모양이 틀리면 빈 집합.
 * @param {object|null} file `{ tokens:[…], claimed?:string[] }`
 * @param {(name:string)=>boolean} [isSeeded] 시드 이름 판정(토큰 모듈은 isSeededDemoEdge — 기본은 거르지 않음)
 * @returns {Set<string>}
 */
export function claimedNamesOfFile(file, isSeeded = () => true) {
  const out = new Set();
  if (!file || typeof file !== 'object' || Array.isArray(file)) return out;
  const seeded = (n) => { try { return isSeeded(n) === true; } catch { return false; } };
  if (Array.isArray(file.claimed)) {
    for (const n of file.claimed) if (typeof n === 'string' && normAgentName(n) && seeded(n)) out.add(normAgentName(n));
    return out;
  }
  for (const e of Array.isArray(file.tokens) ? file.tokens : []) {
    if (!e || typeof e !== 'object' || e.demo === true || typeof e.agent !== 'string' || !normAgentName(e.agent) || !seeded(e.agent)) continue;
    const used = Number(e.lastUsedAt);
    if (Number.isFinite(used) && used > 0) out.add(normAgentName(e.agent));
  }
  return out;
}
