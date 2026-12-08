/**
 * routes/svcmon/trial.js — 사용/중지 일괄 전환 · 시험 점검 후 사용(v2.960 쉬운 등록 A).
 *
 * 게이트(형제 쓰기 라우트와 같은 기준 — shared.js 머리말): 마운트가 `requirePerm('svcmon')` 아래 · 쓰기는 canEdit + fullScopeOnly
 *   (성능점검 대상 · 엣지 배정은 전 법인 공용이라 범위로 나눌 수 없다 — v2.602 AUTHZ-2602-01). 조회(GET /trial/:id)도 canEdit — 편집자 화면 전용.
 * 엣지 노드(CENTRAL_URL)는 쓰지 않는다(409) — 엣지의 대상은 중앙 배정 사본이라 다음 배정 당기기가 덮어쓴다.
 * 바뀐 대상의 담당 엣지는 byAgent 배정을 다시 굳힌다(central/svcmonAssignSync.js — 경로 기준 배정은 건너뜀으로 보고).
 */
import { logAudit } from '../../audit.js';
import { setEnabledMany, listTargets, getTarget, LIMITS, svcmonStoreWriteRefusal } from '../../svcmon/store.js';
import { executesHere } from '../../svcmon/poller.js';
import { startTrial, getTrial, cancelTrials, noteHumanEditMany, runOnceTest, TRIAL_MAX_IDS } from '../../svcmon/trial.js';
import { syncAvailableHere, requestDetect } from '../../svcmon/settingsSync.js';
import { syncByAgentAssignments, edgeOfTarget } from '../../central/svcmonAssignSync.js';
import { listAssignments, svcmonAssignLoadError } from '../../central/svcmonAssign.js';
import { canEdit, fullScopeOnly } from './shared.js';

const edgeNode = (res) => res.status(409).json({ ok: false, reason: 'edge-node', error: '엣지 노드에서는 대상을 켜고 끌 수 없습니다 — Monitoring 대상은 중앙에서 배정됩니다.' });
const MAX_IDS = Math.max(TRIAL_MAX_IDS, LIMITS.maxBulkRows || 0);
// 설정 연동 1회차 S2: 저장소를 못 읽는 동안의 쓰기는 409(settingsSync 라우트와 같은 판정 — svcmonStoreWriteRefusal 하나).
const storeUnreadable = (res) => { const r = svcmonStoreWriteRefusal(); if (!r) return false; res.status(409).json({ ok: false, error: r.reason, code: r.code, readError: true }); return true; };

export function registerTrial(svcmonRouter) {

/** 사용/중지 일괄 — 대상 id 목록 · (대상 id, 점검 id) 목록. 바뀐 대상의 담당 엣지(byAgent)는 배정을 다시 굳힌다. */
svcmonRouter.post('/targets/enabled', canEdit, fullScopeOnly, (req, res) => {
  if (!syncAvailableHere()) return edgeNode(res);
  if (storeUnreadable(res)) return;   // 설정 연동 1회차 S2(재현): 읽기 오류 중 200 ok 로 대상은 못 바꾸고 시험 대기만 지웠다
  const b = req.body || {};
  if (typeof b.enabled !== 'boolean') return res.status(400).json({ ok: false, error: 'enabled(true/false)가 필요합니다.' });
  const targets = Array.isArray(b.targets) ? b.targets : [];
  const tests = Array.isArray(b.tests) ? b.tests : [];
  if (!targets.length && !tests.length) return res.status(400).json({ ok: false, error: '바꿀 대상이나 점검을 고르세요.' });
  if (targets.length + tests.length > MAX_IDS) return res.status(400).json({ ok: false, error: `한 번에 ${MAX_IDS}개까지 바꿀 수 있습니다(요청 ${targets.length + tests.length}개).` });
  // 사람의 조작이 마지막이다 — 대상의 사용/중지를 고르면 그 대상의 시험 대기를 멈추고 사람이 고른 상태를 둔다(반증 M2: 대기 중 껐다 켠 대상을 시한이 지나자 system 이 껐다).
  //   고른 시각은 대상에도 남긴다(human:true → humanToggleAt — 대기 파일을 못 읽는 동안 · 재시작 뒤에도 판정 틱이 읽는다 · 반증 재확인 R2-N5~N7).
  const targetIds = targets.map((v) => String(v ?? '').trim()).filter(Boolean);
  // 반증 재확인 R2-N1(재현): 점검 하나의 사용/중지는 점검 정의(서명)를 바꾼다 — 대상 단위 취소(되돌림 없음)로 처리해 시험이 켠 대상이 검증 없이 켜진 채 남았다.
  //   트리 점검 수정(PUT)과 같이 수정 전 · 후 대상으로 trial.noteHumanEdit 가 정한다(점검 서명이 바뀌면 멈추고 시험 전처럼 중지).
  const testOnly = [...new Set(tests.map((x) => String(x?.targetId ?? '').trim()).filter(Boolean))].filter((id) => !targetIds.includes(id));
  const before = new Map(testOnly.map((id) => { const x = getTarget(id); return [id, x ? structuredClone(x) : null]; }));
  const user = req.user?.username || '';
  let cancelled = cancelTrials(targetIds);
  const r = setEnabledMany({ targets, tests, enabled: b.enabled, human: true });
  // 2회차 A2-2: 판정별로 묶어 한 번에(대상마다 부르면 대기 파일 · 배정을 대상 수만큼 다시 쓴다) · A1-1: 되돌림 감사에 조작한 사람.
  cancelled += noteHumanEditMany([...before].map(([id, bf]) => [bf, getTarget(id)]), { actor: user });
  const assign = r.agents.length ? syncByAgentAssignments(r.agents, user, { note: b.enabled ? '사용으로 전환' : '중지로 전환' }) : [];
  // 반증 L2: 담당 엣지가 없는 대상이라도 경로 기준 배정 엣지가 맡고 있으면 그 엣지는 다시 배포하기 전까지 예전대로 잰다 — 숨기지 않고 보고한다.
  if (r.changed && !svcmonAssignLoadError()) {
    let list = []; try { list = listAssignments(); } catch { list = []; }
    const byId = new Map(listTargets().map((x) => [x.id, x]));
    const seen = new Set(assign.map((a) => a.agent));
    for (const id of r.targetIds) {
      const tg = byId.get(id);
      if (!tg || String(tg.agent || '').trim()) continue;
      const e = edgeOfTarget(tg, list);
      if (e.mode === 'path' && !seen.has(e.agent)) { seen.add(e.agent); assign.push({ agent: e.agent, ok: false, skipped: true, reason: '경로 기준 배정 엣지가 맡는 대상입니다 — 엣지 배정 탭에서 다시 배포해야 엣지에 반영됩니다.' }); }
    }
  }
  if (r.changed || cancelled) {
    // 1회차 P5: 어느 대상인지 남긴다(예전에는 수만 — auditMiddleware 줄도 URL 뿐이었다).
    //   2회차 A1-2(재현): 점검만 바꾼 요청은 점검으로 적는다(대상은 그대로 사용 중인데 'svcmon.target.disable' 로 남았다) ·
    //   A1-3(재현): 바뀐 것이 없어도 시험을 멈췄으면 남긴다(시험이 켠 대상에 '사용' — 검증 없이 켜진 채 사람이 확정한 것).
    const testsOnly = !targetIds.length;
    const ids = r.targetIds.length ? r.targetIds : targetIds;
    const names = testsOnly
      ? tests.slice(0, 10).map((p) => { const tg = getTarget(String(p?.targetId ?? '').trim()); const x = tg?.tests.find((y) => y.id === String(p?.testId ?? '').trim()); return tg ? `${tg.name} › ${x?.name || p?.testId}` : String(p?.targetId ?? ''); })
      : ids.slice(0, 10).map((id) => getTarget(id)?.name || id);
    const more = (testsOnly ? tests.length : ids.length) - names.length;
    const kind = testsOnly ? 'test' : 'target';
    logAudit({ user, action: `svcmon.${kind}.${b.enabled ? 'enable' : 'disable'}`, target: names[0] || '', detail: `바뀜 ${r.changed} · 그대로 ${r.unchanged} · 없음 ${r.missing.length}${cancelled ? ` · 시험 멈춤 ${cancelled}` : ''}${assign.length ? ` · 배정 ${assign.filter((x) => x.ok).length}/${assign.length}` : ''} — ${names.join(', ')}${more > 0 ? ` 외 ${more}` : ''}`.slice(0, 900) });
    if (r.changed) requestDetect();   // 개요 '감시 범위' 카드(설정 연동 감지 값)를 곧바로 맞춘다
  }
  res.json({ ok: true, changed: r.changed, unchanged: r.unchanged, missing: r.missing.slice(0, 50), assign, ...(cancelled ? { trialsCancelled: cancelled } : {}) });
});

/** 시험 점검 후 사용 — 시작(직접 시험은 뒤에서 돈다 · 엣지 시험은 대기로). */
svcmonRouter.post('/trial', canEdit, fullScopeOnly, (req, res) => {
  if (!syncAvailableHere()) return edgeNode(res);
  if (storeUnreadable(res)) return;   // 1회차 S2: 대상을 켜고 끄는 작업이다
  const user = req.user?.username || '';
  const r = startTrial(req.body?.ids, { user });
  if (!r.ok) return res.status(r.busy ? 409 : 400).json({ ok: false, error: r.error });
  const c = r.job.counts || {};
  logAudit({ user, action: 'svcmon.trial.start', target: r.job.id, detail: `직접 ${r.job.items.filter((x) => x.where === 'local').length} · 엣지 대기 ${c.wait || 0} · 건너뜀 ${c.skip || 0} · 실패 ${c.fail || 0}` });
  r.done.then(() => requestDetect()).catch(() => {});
  res.status(202).json({ ok: true, job: r.job });
});

/**
 * v2.988 '지금 한 번 점검' — 이 포탈이 점검을 직접 실행하는 역할일 때만(중앙은 409 — 원격 대상을 중앙에서 찌르지 않는다 · poller EXECUTES 머리말).
 *   결과는 응답으로만(폴러 결과 · 알림에 넣지 않는다). 네트워크로 나가는 동작이라 감사 로그를 남긴다.
 */
svcmonRouter.post('/targets/:id/tests/:testId/run', canEdit, fullScopeOnly, async (req, res) => {
  if (!syncAvailableHere()) return edgeNode(res);
  if (!executesHere()) return res.status(409).json({ ok: false, reason: 'not-executing', error: '이 포탈은 점검을 직접 실행하지 않습니다 — 결과는 배정된 엣지가 보고합니다.' });
  const tg = getTarget(String(req.params.id || ''));
  const x = tg?.tests.find((y) => y.id === String(req.params.testId || ''));
  if (!x) return res.status(404).json({ ok: false, error: '점검을 찾을 수 없습니다.' });
  const r = await runOnceTest(tg, x);
  // v2.988(반증 R11): 실패(500)도 남긴다 — 점검이 일부 나갔을 수 있다. 바쁨(409)은 아무것도 실행하지 않았다.
  if (!r.busy) logAudit({ user: req.user?.username, action: 'svcmon.test.run', target: `${tg.name} › ${x.name}`, detail: r.ok ? `${r.result.status}${r.result.ms != null ? ` · ${r.result.ms}ms` : ''}` : `실패 — ${String(r.error || '').slice(0, 120)}` });
  if (!r.ok) return res.status(r.busy ? 409 : 500).json({ ok: false, error: r.error });
  res.json({ ok: true, result: r.result });
});

svcmonRouter.get('/trial/:id', canEdit, fullScopeOnly, (req, res) => {   // 반증 L3: 시작 계정명이 실린다 — 시작할 수 있는 계정만
  const job = getTrial(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: '시험 작업을 찾을 수 없습니다(재시작했거나 오래돼 지워졌을 수 있습니다).' });
  res.json({ ok: true, job });
});

}
