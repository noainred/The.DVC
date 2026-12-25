/**
 * 게스트 계정 추가 오케스트레이션 — vCenter에 로그인해 선택된 VM들의 게스트 OS에 sudo 계정을
 * 추가한다. 게스트 인증은 root 게스트 자격증명 필요(요청에서 받거나 GPU 게스트 설정 폴백).
 * ⚠️ 강력한 권한 작업: 관리자 전용 + 감사 로그(라우트 레벨).
 */

import { loadVcenterConfig } from '../config.js';
import { morefOf } from '../vcenter/registry.js';   // v2.447: 콜론 포함 vcenterId 안전(감사 B1)
import { store } from '../store.js';
import { VimSoapClient, addGuestUser, guestManagerRefs, guestLogonAccepted } from '../gpu/guestops.js';
import { gpuAuthGuard, isGpuAuthError } from '../gpu/sshCollect.js';
// 14회차(반증 R14-M3 · 사용자 결정 '두 길도 장부에'): 포탈 전체 계정 장부 — 대상 준비 · 수동 실행 손잡이 · 건너뜀 글은 GPU 게스트 테스트와 같은 한 벌
import { isSystemVm, guestCredsOf, vmStopOf, ACCT_THRESHOLD, COOL_MIN } from '../ossec/acctGate.js';
import { createManualAcctRun, typedCredsFor, shuffleManual, manualBlockedText, NO_LINUX_ON_WINDOWS, SYSTEM_VM_TEXT, STOP_UNREAD_TEXT } from './acctManual.js';
import { loadGpuGuestSettings, resolveVmCreds } from '../gpu/settings.js';
import { onDemandVcBlock, onDemandBlockError, onDemandLoginError } from '../vcenter/dsBrowse.js';   // v2.742(VC-03): 주문형 vCenter 로그인 문
import { vcAuthStopOf } from '../vcenter/authStopGate.js';

export async function addUsersToVms({ vcenterId, vmIds = [], username, password, sudo = true, nopasswd = false, guestUser = '', guestPass = '' } = {}) {
  if (!vcenterId) throw new Error('vcenterId가 필요합니다.');
  if (!Array.isArray(vmIds) || !vmIds.length) throw new Error('대상 VM이 필요합니다.');
  if (!username || !password) throw new Error('새 계정의 사용자명/비밀번호가 필요합니다.');

  const vc = (loadVcenterConfig().vcenters || []).find((v) => v.id === vcenterId);
  if (!vc) throw new Error(`vCenter(${vcenterId}) 설정을 찾을 수 없습니다(live 모드 필요).`);
  /*
   * v2.742(감사 VC-03): 비활성·점검중·엣지 위임(site) vCenter 에는 로그인하지 않는다 — 예전에는 VM 확인보다 로그인이 먼저라
   *   관리자가 끈 vCenter 에도 로그인이 나갔다(판정은 collectTarget.js 하나 — dsBrowse.js onDemandVcBlock 이 묶는다).
   *   ⚠ 인증 정지(주 폴러가 자격증명 거부로 멈춘 vCenter)는 **막지 않는다** — 관리자가 누른 수동 작업이라 1회 시도한다
   *   (authGuard 규칙 3 · v2.741 심층 검색 게스트 탐침과 같은 판단). 대신 거부는 주 폴러와 같은 정지 기록에 올리고,
   *   실패 문구가 '이미 멈춰 있던 vCenter' 라는 사실을 말한다.
   */
  const block = onDemandVcBlock(vc, { allowAuthStopped: true });
  if (block) throw onDemandBlockError(block);
  const stoppedBefore = vcAuthStopOf(vc);   // 읽기 전용 — 막지 않는다. 실패 문구에만 쓴다.

  const snap = store.get();
  const hostByName = new Map();
  for (const h of snap.hosts || []) if (h.vcenterId === vcenterId) hostByName.set(h.name, h);
  const vmById = new Map();
  for (const v of snap.vms || []) if (v.vcenterId === vcenterId) vmById.set(v.id, v);
  const gset = loadGpuGuestSettings();

  const c = new VimSoapClient(vc);
  const results = [];
  const input = !!(guestUser && guestPass);
  // 14회차(반증 R14-M3 · 사용자 결정 '두 길도 장부에'): 포탈 전체 계정 장부(guest/acctManual.js — 심층 검색과 같은 꼴).
  //   누름 한 번이 수동 실행 하나 · 끊긴 계정은 식힘 안 0 · 그 뒤 누를 때마다 1 · 건너뛴 VM 은 결과에 사유(skipped — 실패 수에 넣지 않음) ·
  //   대상 준비 공용(vCLS 뺌 · Windows VM 에 Linux 공용 계정 금지 · 손으로 넣은 계정은 |input) · VM 단위 기록(vm|)은 그 VM 의 주기 도구가 쓰는 계정일 때만
  //   (그 기록이 있는 VM 은 설정 계정으로는 시도하지 않는다 — 심층 검색 · 실행기 수동 전체 회차의 기본과 같다).
  const auth = { acctSkipped: 0, vmStopped: 0, vmUnread: 0, vmAuthFailed: 0, systemSkipped: 0, cut: [], vcStopped: [], threshold: ACCT_THRESHOLD, coolMin: COOL_MIN };
  let made = null;
  try {
    try { await c.login(); }
    catch (e) {
      const le = onDemandLoginError(vc, e);   // 자격증명 거부만 기록한다(시한·연결 실패는 원래 오류 그대로 — authGuard 규칙 4)
      if (le === e) throw e;
      le.message = `vCenter 로그인 실패: ${e.message}${stoppedBefore ? ' — 인증 실패로 주기 수집이 이미 멈춰 있던 vCenter 입니다(수동 실행이라 1회 시도)' : ''} · 인증 실패 기록 ${le.authStopped?.attempts ?? '?'}회`;
      throw le;
    }
    // 1) 대상 준비(로그온 없음) — 계정 · 건너뜀 사유
    const plan = [];
    for (const vmId of vmIds) {
      const v = vmById.get(vmId);
      const moref = morefOf(vmId, v?.vcenterId || vcenterId);
      const name = v?.name || moref;
      const at = results.push(null) - 1;   // 결과 자리(요청 차례 그대로 — 섞은 차례로 돌아도)
      if (!v) { results[at] = { vmId, name, ok: false, error: '스냅샷에서 VM을 찾을 수 없음' }; continue; }
      if (isSystemVm(v)) { auth.systemSkipped += 1; results[at] = { vmId, name, ok: false, skipped: true, error: SYSTEM_VM_TEXT }; continue; }
      const isWindows = /windows/i.test(v.guestOS || '');
      // 게스트 인증 계정: 요청값 우선, 없으면 GPU 게스트 설정의 vCenter(OS별)/VM 계정 — Windows VM 에 Linux 공용 계정을 쓰지 않는다(guestCredsOf).
      const cfg = guestCredsOf(resolveVmCreds(gset, vcenterId, vmId, isWindows), isWindows);
      // 16회차(반증 R15-L2 = R14-L5): 입력한 계정이 이 vCenter 의 Linux 공용 계정과 같으면 Windows VM 에는 쓰지 않는다(설정 계정 규칙 — typedCredsFor)
      const tc = input ? typedCredsFor(cfg, { username: guestUser, password: guestPass }, { isWindows, vcShared: (gset.vcenters || {})[vcenterId] || null }) : { creds: cfg, isCfg: !!cfg, why: '' };
      const { creds, isCfg } = tc;
      if (!creds || !creds.username) {
        results[at] = { vmId, name, ok: false, error: tc.why || (resolveVmCreds(gset, vcenterId, vmId, isWindows)?.username ? `${NO_LINUX_ON_WINDOWS} — 또는 root 계정 입력` : '게스트 인증 계정 없음(root 계정 입력 또는 GPU 게스트 설정)') };
        continue;
      }
      if (isCfg) {
        const vs = vmStopOf(gpuAuthGuard, { id: `vm|${vcenterId}|${vmId}`, username: creds.username, password: creds.password });   // 심층 검색과 같다(못 읽는 동안 지문마다 한 대는 탐침)
        if (vs) {
          if (vs.unread) { auth.vmUnread += 1; results[at] = { vmId, name, ok: false, skipped: true, error: STOP_UNREAD_TEXT }; }
          else { auth.vmStopped += 1; results[at] = { vmId, name, ok: false, skipped: true, error: '그 VM 에서 이 게스트 인증 계정이 거부된 기록이 있어 시도하지 않았습니다(계정을 고치면 기록이 풀립니다 — 다른 root 계정을 입력해도 됩니다)' }; }
          continue;
        }
      }
      const h = hostByName.get(v.host);
      plan.push({ at, vmId, name, v, moref, isWindows, creds, isCfg, dlHosts: h ? [h.mgmtIp, h.name].filter(Boolean) : [] });
    }
    // 2) 장부(수동 실행 하나) — 예전처럼 한 대씩(동시 1) · 차례는 섞는다(다른 도구와 같은 대상 준비)
    const managers = plan.length ? await guestManagerRefs(c) : null;
    made = createManualAcctRun({ vcId: vcenterId, session: c, managers, concurrency: 1, targets: plan });
    const acct = made.run;
    for (const p of shuffleManual(plan)) {
      const { at, vmId, name, moref, isWindows, creds, isCfg, dlHosts } = p;
      const g = acct.gateOf(creds);
      acct.manualProbation(vcenterId, creds);
      const release = await acct.acquire(g, vcenterId);
      try {
        const bw = acct.blockedWhy(g, vcenterId, creds);
        if (bw) { auth.acctSkipped += 1; results[at] = { vmId, name, ok: false, skipped: true, error: manualBlockedText(bw) }; continue; }
        const dev = { id: `vm|${vcenterId}|${vmId}`, username: creds.username, password: creds.password };
        const gen0 = acct.begin(g, vcenterId, creds);
        try {
          const r = await addGuestUser(c, moref, creds, { username, password, sudo, nopasswd, isWindows, dlHosts });
          // 스크립트가 돌았다 = 게스트가 계정을 받아들였다(장부의 통함 — 확인 후보)
          acct.succeed(g, vcenterId, gen0, creds, { vcId: vcenterId, moref, creds, vmId });
          if (isCfg) gpuAuthGuard.clearAuthStop(dev.id, { dev });
          results[at] = { vmId, name, ok: r.ok, exitCode: r.exitCode, stdout: r.stdout, error: r.ok ? null : (r.stderr || `exitCode=${r.exitCode}`) };
        } catch (e) {
          if (isGpuAuthError(e)) {
            auth.vmAuthFailed += 1;
            if (isCfg) gpuAuthGuard.markAuthStopped(dev.id, dev, e.message);
            await acct.reject(g, vcenterId, e.message, vmId);
            results[at] = { vmId, name, ok: false, authFailed: true, error: `게스트 로그인 실패(게스트 인증 계정 거부)${isCfg ? ' — 그 VM 은 계정을 고칠 때까지 주기 수집에서 건너뜁니다' : ''}` };
          } else {
            if (guestLogonAccepted(e)) { acct.succeed(g, vcenterId, gen0, creds, { vcId: vcenterId, moref, creds, vmId }); if (isCfg) gpuAuthGuard.clearAuthStop(dev.id, { dev }); }
            results[at] = { vmId, name, ok: false, error: e.guestDiag ? e.message : String(e.message).slice(0, 200) };
          }
        } finally {
          try { await acct.end(g, vcenterId); } catch (e2) { console.warn('[guest/add-user] 계정 상태 끝 처리 실패:', e2?.message || e2); }
        }
      } finally { release(); }
    }
    auth.cut = made.out.cut; auth.vcStopped = made.out.vcStopped;
  } finally { try { made?.run.close(); } catch { /* */ } await c.logout().catch(() => {}); }
  const skipped = results.filter((r) => r?.skipped === true).length;
  // 실패 수에 건너뜀(로그온하지 않음 — 계정 판정 · vCLS · 정지 기록)은 넣지 않는다(따로 skipped)
  return { vcenterId, account: username, sudo, nopasswd, results, ok: results.filter((r) => r?.ok).length, fail: results.filter((r) => r && !r.ok && r.skipped !== true).length, skipped, auth };
}
