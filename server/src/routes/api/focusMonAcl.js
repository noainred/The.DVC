/**
 * routes/api/focusMonAcl.js — 서버 집중 모니터링 **그룹별 쓰기 권한**의 라우트 쪽 연결(v3.59.0 묶음 C ⑨). 판정은 `focusmon/groupAcl.js groupWriteIssue` 하나.
 *  · 등록부 쓰기 함수에는 `aclGate(req)` 를 넘긴다 — 등록부는 **무엇이 바뀌는지(전 → 후)** 만 정하고(노드 옮기기 · CSV 의 고르기 규칙을 두 벌 두지 않는다),
 *    같은 서버(별칭) · 빼는 쓰기 판정은 이 문이 한다.
 *  · 등록부를 바꾸지 않는 서버 조작(수집 시작 · 더하기 · 빼기 · 끝 · 연장 · 연결 시험 · 다시 연결 · 일괄 시험 · 사건 적기/지우기 · 디스크 점검 실행)은 `aclDenied` 로 먼저 본다.
 *  · 설정 소유자 등급(`settingsOwnerGradeDenial` — 소유자 ∧ 전체 범위)은 늘 통과한다(목록을 고치는 쪽 · 모두 잠기는 사고의 복구 길).
 *  · 반증 2차 다시 설계(acl2-1 · 2 · 4 · 5): 같은 서버는 집중 모니터링의 같은 서버 코어 하나(`audit/sameMachine.machineIndex` — 디스크 점검 자동 설치 · 준비와 같은 색인 ·
 *    `machineFor`)로 · 주소 근거는 같은 노드일 때만 · 색인은 문 하나에 한 번(화면 잠금 목록도 O(대상 + VM)) · 제한 그룹이 없으면 묻지 않는다 · 데모(mock) 대상도 같은 목록.
 */
import * as registry from '../../focusmon/registry.js';
import * as fstore from '../../focusmon/store.js';
import { groupWriteIssue, entryOf, ACL_BASIS } from '../../focusmon/groupAcl.js';
import { machineIndex } from '../../focusmon/audit/sameMachine.js';
import { corpResolver } from '../../focusmon/audit/corp.js';
import { allTargets } from '../../focusmon/service.js';
import { store } from '../../store.js';
import { settingsOwnerGradeDenial } from '../admin/shared.js';

export const isOwnerTierReq = (req) => !settingsOwnerGradeDenial(req);

/**
 * v3.54.0 ⑤: 같은 서버 색인(요청마다 한 번) — 등록부 전부 · 중앙 스냅샷 VM(그 VM 의 IP 목록) · 그 서버가 알려 준 호스트 이름(수집 hello · 연결 시험 hello).
 *   스냅샷을 못 읽으면 인벤토리 근거 없이(주소 · 호스트 이름만) — 좁아질 뿐 넓어지지 않는다. 디스크 점검 자동 설치 · 준비(focusMonAudit.js)와 그룹 쓰기 권한이 같이 쓴다.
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

const TMP = '\u0000acl';   // 후보(아직 등록부에 없는 '후' 모습) 표지 — 등록부 id 글자에는 나오지 않는다
const baseId = (id) => String(id ?? '').split(TMP)[0];
const nodeOf = (t) => String(t?.agent || '').toLowerCase();
/** 색인을 만든 횟수(시험용 — 제한 그룹이 없으면 만들지 않는다 · 문 하나에 한 번: 반증 acl2-5 의 O(대상²) 회귀를 시험이 본다). */
export const _aclStats = { builds: 0 };
/** 목록의 같은 서버 색인 → '이 항목과 같은 서버로 보이는 다른 항목들의 그룹'(자기 자신의 전/후 모습 제외 · 주소 근거는 같은 노드만). */
function aliasOf(list) {
  _aclStats.builds += 1;
  const idx = machineFor(list);
  const byId = new Map(list.map((t) => [t.id, t]));
  return (t) => {
    const out = new Set();
    for (const p of idx.peersOf(t.id)) {
      if (!ACL_BASIS.includes(p.basis) || baseId(p.id) === baseId(t.id)) continue;
      const x = byId.get(p.id);
      if (!x || !x.group) continue;
      if (p.basis === 'addr' && nodeOf(x) !== nodeOf(t)) continue;   // 법인끼리 사설 IP 가 겹친다 — 주소만으로는 같은 노드일 때만
      out.add(x.group);
    }
    return [...out];
  };
}

/** 이 요청의 판정 함수 — q = { changes:[{before, after}] | targets:[대상], removeGroup? } → 막는 사유 | null. */
export function aclGate(req) {
  const username = String(req?.user?.username || '');
  if (isOwnerTierReq(req)) return () => null;
  const acl = registry.groupAcl();
  if (!Object.keys(acl).length) return () => null;   // 제한 그룹이 없으면 묻지 않는다(반증 acl2-5 — 폴링마다 색인을 만들지 않게)
  let baseAlias = null;
  return (q = {}) => {
    const changes = Array.isArray(q.changes) ? q.changes : (Array.isArray(q.targets) ? q.targets : []).filter(Boolean).map((t) => ({ before: t, after: t }));
    const cands = [];
    const prepared = changes.map((c, i) => {
      const b = c?.before || null; const a = c?.after || null;
      const a2 = a && a !== b ? { ...a, id: `${a.id || 'new'}${TMP}${i}` } : a;   // 바뀐 '후' 모습은 다른 id 로 색인에 넣는다
      if (a2 && a2 !== b) cands.push(a2);
      return { before: b, after: a2 };
    });
    let alias;
    if (cands.length) alias = aliasOf([...allTargets(), ...cands]);
    else { if (!baseAlias) baseAlias = aliasOf(allTargets()); alias = baseAlias; }
    const entries = prepared.map((c) => entryOf(c, alias));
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
