/**
 * routes/api/focusMonAcl.js — 서버 집중 모니터링 **그룹별 쓰기 권한**의 라우트 쪽 연결(v3.82.0 묶음 C ⑨). 판정은 `focusmon/groupAcl.js groupWriteIssue` 하나.
 *  · 등록부 쓰기 함수에는 `aclGate(req)` 를 넘긴다 — 등록부는 **무엇이 바뀌는지(전 → 후)** 만 정하고(노드 옮기기 · CSV 의 고르기 규칙을 두 벌 두지 않는다),
 *    같은 서버(별칭) · 빼는 쓰기 판정은 이 문이 한다.
 *  · 등록부를 바꾸지 않는 서버 조작(수집 시작 · 더하기 · 빼기 · 끝 · 연장 · 연결 시험 · 다시 연결 · 일괄 시험 · 사건 적기/지우기 · 디스크 점검 실행)은 `aclDenied` 로 먼저 본다.
 *  · 설정 소유자 등급(`settingsOwnerGradeDenial` — 소유자 ∧ 전체 범위)은 늘 통과한다(목록을 고치는 쪽 · 모두 잠기는 사고의 복구 길).
 *  · 반증 3차 다시 설계(acl3-1 · 3-2 · 3-3 · 3-4 · 3-5): 같은 서버(별칭)는 **등록부의 주소 + 담당 노드(`groupAcl.machineKey`) 하나**로 본다 — 결정적 근거.
 *    2차가 쓰던 같은 서버 코어(`machineFor` — 같은 VM · 호스트 이름)는 추정이라 호스트 이름 근거는 표시 이름 항목 · 같은 요청의 후보로 끌 수 있고(3-1 · 3-2) ·
 *    호스트 이름(hello)과 VM 근거(중앙 스냅샷 — 첫 수집 전에는 빈 것)가 메모리라 재시작에 사라지고(3-5) · 다른 서버를 같은 서버로 보는 오탐(3-4)이 났다
 *    (반증 4차 acl4-2: VM 근거는 표시 이름으로 끌 수 없다 — 이름 묶음 상한은 이름 근거에만). machineFor 는 디스크 점검 자동 설치 · 준비(focusMonAudit.js)만 쓴다.
 *  · 주소 표(`aliasIndex`)는 **문 하나에 한 번**(처음 물을 때 · 제한 그룹이 있을 때만) — 화면 잠금 목록 · CSV 줄마다 묻기 · 점검 실행 대상마다 묻기가 모두 O(대상)
 *    (반증 3차 acl3-3: 2차는 후보가 있으면 묻을 때마다 VM 전부로 색인을 다시 만들어 CSV 499줄에 이벤트 루프가 3~4초 멈췄다). 데모(mock) 대상도 같은 목록.
 *    문은 요청 하나 안에서 쓰기 **전에** 묻는 데 쓴다(쓴 뒤 같은 문을 다시 쓰면 주소 표가 쓰기 전 등록부다).
 */
import * as registry from '../../focusmon/registry.js';
import * as fstore from '../../focusmon/store.js';
import { groupWriteIssue, entryOf, aliasIndex } from '../../focusmon/groupAcl.js';
import { machineIndex } from '../../focusmon/audit/sameMachine.js';
import { corpResolver } from '../../focusmon/audit/corp.js';
import { allTargets } from '../../focusmon/service.js';
import { store } from '../../store.js';
import { settingsOwnerGradeDenial } from '../admin/shared.js';

export const isOwnerTierReq = (req) => !settingsOwnerGradeDenial(req);

/**
 * v3.54.0 ⑤: 같은 서버 색인(요청마다 한 번) — 등록부 전부 · 중앙 스냅샷 VM(그 VM 의 IP 목록) · 그 서버가 알려 준 호스트 이름(수집 hello · 연결 시험 hello).
 *   스냅샷을 못 읽으면 인벤토리 근거 없이(주소 · 호스트 이름만) — 좁아질 뿐 넓어지지 않는다. 디스크 점검 자동 설치 · 준비(focusMonAudit.js)가 쓴다('넓게 잡는 쪽이 안전' —
 *   같다고 보면 자동 설치를 하지 않을 뿐). 반증 3차(acl3-1 · 3-4 · 3-5)부터 그룹 쓰기 권한은 이 색인을 쓰지 않는다 — 추정 근거라 권한 판정(결정적이어야 한다)에 맞지 않다(aclGate).
 */
export function machineFor(everyone, cr = corpResolver()) {
  let vms = []; let vcs = [];
  try { const s = store.get(); vms = s?.vms || []; vcs = Array.isArray(s?.vcenters) ? s.vcenters : []; } catch { vms = []; vcs = []; }
  const helloOf = (id) => fstore.helloOf(id) || fstore.testOf(id)?.result?.hello || null;
  // 반증 F1(same-machine): VM 은 그 VM 을 수집한 노드(사이트 vCenter 의 collectedBy 엣지 · 중앙 직접 '')의 대상하고만 — 스냅샷에 없는 vCenter 의 VM 은 근거로 쓰지 않는다
  const vcNode = new Map(vcs.filter((v) => v && v.id != null).map((v) => [String(v.id), String(v.collectedBy || '').toLowerCase()]));
  const vmNodeOf = (vm) => (vcNode.has(String(vm?.vcenterId)) ? vcNode.get(String(vm.vcenterId)) : null);
  // 반증 F2(same-machine): 중앙 직접 대상('' 노드)은 여러 법인이다 — 이름 근거는 법인으로 더 나눈다(법인을 모르면 null — 어느 법인과도 견준다: 넓게 잡는 쪽)
  const groupOf = (t) => (t.agent ? null : (cr.of(t)?.id || null));
  return machineIndex(everyone, { vms, helloOf, vmNodeOf, groupOf });
}

/** 주소 표를 만든 횟수(시험용 — 제한 그룹이 없으면 만들지 않는다 · 문 하나에 한 번: 반증 acl2-5 의 O(대상²) · acl3-3 의 CSV 줄마다 다시 만들기를 시험이 본다). */
export const _aclStats = { builds: 0 };

/**
 * 이 요청의 판정 함수 — q = { changes:[{before, after}] | targets:[대상], removeGroup?, rename? } → 막는 사유 | null.
 *  · rename = { from, to }(그룹 이름 바꾸기 — 등록부가 그 그룹 서버마다 전 → 후를 함께 넘긴다 · 반증 3차 acl3-6): 제한이 이름을 따라가므로(registry.renameGroup 이
 *    acl[새] = acl[옛]) 후의 새 이름을 옛 이름으로 본다 — 제한 그룹 밖으로 옮기기가 아니다. 그 서버들의 별칭 그룹은 그대로 본다.
 */
export function aclGate(req) {
  const username = String(req?.user?.username || '');
  if (isOwnerTierReq(req)) return () => null;
  const acl = registry.groupAcl();
  if (!Object.keys(acl).length) return () => null;   // 제한 그룹이 없으면 묻지 않는다(반증 acl2-5 — 폴링마다 주소 표를 만들지 않게)
  let index = null;
  const indexOf = () => { if (!index) { _aclStats.builds += 1; index = aliasIndex(allTargets()); } return index; };
  return (q = {}) => {
    const changes = Array.isArray(q.changes) ? q.changes : (Array.isArray(q.targets) ? q.targets : []).filter(Boolean).map((t) => ({ before: t, after: t }));
    const rn = q.rename && typeof q.rename === 'object' && typeof q.rename.from === 'string' && typeof q.rename.to === 'string' ? q.rename : null;
    const ix = changes.length ? indexOf() : null;
    const entries = changes.map((c) => {
      const b = c?.before || null; let a = c?.after || null;
      if (rn && a && a.group === rn.to) a = { ...a, group: rn.from };
      return entryOf({ before: b, after: a }, ix);
    });
    return groupWriteIssue({ username, ownerTier: false, acl, entries, removeGroup: q.removeGroup });
  };
}

/** 이 계정이 바꿀 수 없는 서버 id(화면 잠금 — 같은 서버 판정까지 서버가 한다). list = 그 화면에 보이는 대상(데모 포함). 소유자 등급 · 제한 없음이면 빈 목록. */
export function aclBlockedIds(req, list = null) {
  const gate = aclGate(req);
  const all = Array.isArray(list) ? list : allTargets();
  if (!Object.keys(registry.groupAcl()).length || isOwnerTierReq(req)) return [];
  return all.filter((t) => t && gate({ targets: [t] })).map((t) => t.id);
}

/** 대상들을 바꾸는 서버 조작을 막았으면 403 을 보내고 true. targets 는 등록부(보이는) 대상. */
export function aclDenied(req, res, targets) {
  const d = aclGate(req)({ targets: (Array.isArray(targets) ? targets : []).filter(Boolean) });
  if (!d) return false;
  res.status(d.status || 403).json(d);
  return true;
}
