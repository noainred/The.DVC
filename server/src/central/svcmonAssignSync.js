/**
 * central/svcmonAssignSync.js — 담당 엣지 배정 동기화(byAgent) 한 곳.
 *
 * v2.960(쉬운 등록): 설정 연동 적용(routes/svcmon/settingsSync.js) · 사용/중지 일괄 전환 · 시험 점검(svcmon/trial.js)이 같은 규칙으로
 *   엣지 배정을 다시 굳혀야 해서 라우트 파일 안의 함수를 이리로 옮겼다(사본 금지 — 판정이 갈라진다).
 *
 * 규칙(svcmon/CLAUDE.md '배정 동기화'): **byAgent 배정이거나 배정이 없는 엣지만** 다시 굳힌다. 경로 기준 배정을 byAgent 로 바꾸면
 *   그 엣지가 맡던 경로 대상이 통째로 빠진다(파괴적) — 그런 엣지는 '건너뜀' 으로 보고하고 엣지 배정 탭에서 사람이 고른다.
 *   배정은 대상 정의의 **스냅샷**이다(사용 여부 포함) — 중앙에서 대상을 켜고 꺼도 다시 굳히기 전에는 엣지가 모른다.
 */
import { listTargets, svcmonStoreReadError } from '../svcmon/store.js';
import { unreadableNote } from '../util/registryCore.js';
import { capStr } from '../util/capStr.js';
import { listAssignments, setAssignment, svcmonAssignLoadError, DEFAULT_EXCEPT_TYPES } from './svcmonAssign.js';

const t = (v) => String(v ?? '').trim();

/**
 * @param {string[]} agents
 * @param {string} user
 * @param {{note?:string}} [o]
 * @returns {{agent:string, ok:boolean, skipped?:boolean, reason?:string, targets?:number}[]}
 */
export function syncByAgentAssignments(agents, user = '', { note = '설정 연동 동기화' } = {}) {
  const out = [];
  // v2.960(반증 H1 — 재현): 배정 파일이 손상돼 못 읽은 동안(load 는 원본을 보존하고 **빈 목록**을 준다 — 던지지 않는다) 굳히면
  //   그 엣지 하나분으로 파일을 덮고(관리자 저장이 로드 오류를 해제) 다른 엣지는 assigned:false 를 받아 central:* 배포분을 전부 지운다(EDGE2632-01 사고).
  //   못 읽었으면 아무것도 쓰지 않는다 — 사람이 엣지 배정 탭에서 확인한다(v2.915 설정 연동 적용 경로도 같이 막힌다).
  const loadErr = svcmonAssignLoadError();
  if (loadErr) return [...new Set((agents || []).map(t).filter(Boolean))].map((agent) => ({ agent, ok: false, reason: `엣지 배정 파일을 읽지 못했습니다(${unreadableNote(loadErr, { short: true })}) — 엣지 배정 탭에서 확인하기 전에는 배정을 다시 굳히지 않습니다.` }));   // 18회차 F18-2: 조치는 오류 종류로
  // 103회차 F1: 감시 대상 파일을 읽지 못한 동안(읽기 오류 — 빈 목록)에 굳히면 그 엣지 배정이 0건이 되어 엣지가 중앙 배포 점검을 전부 지운다.
  if (svcmonStoreReadError()) return [...new Set((agents || []).map(t).filter(Boolean))].map((agent) => ({ agent, ok: false, reason: '서비스 감시 대상 파일(svcmon.json)을 읽지 못했습니다(읽기 오류 — 원본은 그대로) — 다시 읽힐 때까지 배정을 굳히지 않습니다.' }));
  let cur = [];
  try { cur = listAssignments(); } catch (e) { console.warn(`[svcmon] 엣지 배정 파일 읽기 실패: ${capStr(t(e?.message), 300)}`); return agents.map((agent) => ({ agent, ok: false, reason: `배정 파일을 읽지 못했습니다(${capStr(t(e?.code) || '오류', 20)}) — 자세한 내용은 포탈 로그` })); }   // 1회차 P4
  const byName = new Map(cur.map((a) => [a.agent, a]));
  for (const agent of [...new Set((agents || []).map(t).filter(Boolean))]) {
    const a = byName.get(agent);
    if (a && a.scope?.byAgent !== true) { out.push({ agent, ok: false, skipped: true, reason: '이 엣지는 경로 기준 배정입니다 — 엣지 배정 탭에서 범위를 확인하세요(자동으로 바꾸지 않습니다).' }); continue; }
    try {
      const picked = listTargets().filter((x) => t(x.agent) === agent).map((x) => ({ ...x, tests: x.tests.map((y) => ({ ...y })) }));
      const r = setAssignment(agent, { byAgent: true, exceptTypes: a?.exceptTypes || DEFAULT_EXCEPT_TYPES, note }, picked, { user });
      out.push({ agent, ok: true, targets: r?.counts?.targets ?? picked.length, sig: r?.sig || '' });
    } catch (e) {
      // 설정 연동 1회차 P4(재현): fs 오류 원문(설정 폴더 절대 경로)이 시험 표지 사유로 /state 의 viewer · 범위 계정에게 갔다 —
      //   사람이 읽는 고정 문구(409 · 400)만 그대로 두고 나머지는 코드만 싣는다(원문은 콘솔).
      const human = e?.status === 409 || e?.status === 400;
      if (!human) console.warn(`[svcmon] 엣지 배정(${agent}) 저장 실패: ${capStr(t(e?.message), 300)}`);
      out.push({ agent, ok: false, reason: human ? capStr(t(e?.message), 200) : `배정 저장 실패(${capStr(t(e?.code) || '오류', 20)}) — 자세한 내용은 포탈 로그` });
    }
  }
  return out;
}

/**
 * 대상 하나를 어느 엣지가 점검하는가 — 배정 기록으로 판정한다(엣지 배정 PUT 의 고르기 규칙과 같은 뜻 — routes/svcmon/edge.js).
 *   대상에 agent 가 있으면 그 엣지 전용: 그 엣지 배정이 byAgent 이거나 없으면 'byAgent'(다시 굳힐 수 있다), 경로 기준이면 'path'.
 *   agent 가 없으면 경로 기준 배정 중 그 경로를 덮는 엣지(다른 엣지 소유가 아님)를 찾는다 — 있으면 'path'.
 * @returns {{agent:string, mode:'byAgent'|'path'|''}}
 */
export function edgeOfTarget(target, assignments = null) {
  let list = assignments;
  if (!list) { try { list = listAssignments(); } catch { list = []; } }
  const owner = t(target?.agent);
  const covers = (sc) => {
    if (sc.kind && t(target?.kind || 'infra') !== sc.kind) return false;
    const p = t(target?.path);
    const sp = t(sc.path);
    return !sp || (sc.includeSub !== false ? (p === sp || p.startsWith(`${sp}\\`)) : p === sp);
  };
  if (owner) {
    const a = list.find((x) => x.agent === owner);
    if (!a || a.scope?.byAgent === true) return { agent: owner, mode: 'byAgent' };
    // 설정 연동 1회차 E4(재현): 담당 엣지가 경로 기준 배정인데 대상이 그 범위 밖이면 **아무도 재지 않는다** — 'path' 와 같은 모드로 두되(소비처 규칙 유지)
    //   범위 밖임을 함께 싣는다(시험 건너뜀 사유가 '다시 배포하면 된다' 로 틀렸다).
    return covers(a.scope || {}) ? { agent: owner, mode: 'path' } : { agent: owner, mode: 'path', outside: true };
  }
  for (const a of list) {
    const sc = a.scope || {};
    if (sc.byAgent === true) continue;
    if (covers(sc)) return { agent: a.agent, mode: 'path' };
  }
  return { agent: '', mode: '' };
}
