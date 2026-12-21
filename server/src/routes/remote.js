/**
 * Remote-access API: manage HAProxy Data Plane config + per-target SSH/RDP
 * mappings, and serve connection artifacts (.rdp file; SSH uses the WS gateway).
 * Mounted behind authMiddleware; mutating/config endpoints require admin.
 */

import { Router } from 'express';
import { store } from '../store.js';
import { requireRole, requirePerm } from '../auth/auth.js';
import { scopedVcenterIds, writeScopedVcenterIds } from '../auth/scope.js';
import { mergeScopedList, denyFleetWrite } from '../auth/scopeMerge.js';   // v2.607 RECENT2607-03 · 전체 점검 2회차 V-1
import {
  getConfig, getConfigSafe, saveConfig,
  listMappings, listMappingsForUser, getMapping, addMapping, removeMapping, setMappingStatus, touchMapping, mappingPortOf,
  listProxies, listProxiesSafe, getProxyById, resolveProxy, saveProxy, removeProxy, mappingProxyOf, MAPPING_PROXY_GONE_TEXT, proxyInUseReason, registryReadError,
  DEPLOY_ID_KEYS, DP_ID_KEYS, portOrPrev,
} from '../proxy/registry.js';
import { accessMoved } from '../util/secretCarry.js';   // 98회차: 연결 시험의 비밀 승계 판정 — 저장 경로와 같은 판정 하나
import { testDataplane, applyMapping } from '../proxy/dataplane.js';
import { previewConfig, testDeploy, deployToProxy } from '../proxy/deploy.js';
import { provision, deprovision, deployMappingsFor, finishSshDeploy, TEARDOWN_PENDING, TEARDOWN_PENDING_TEXT } from '../proxy/provision.js';
import { isAdminDetailUser } from '../auth/demoGuest.js';   // 보안 잔여 11-27 M1: 관리자 판본 판정은 하나
import { withSsh } from '../proxy/sshExec.js';
import { issueRdpTicket, rdpCredsIssue } from '../proxy/rdpTicket.js';
import { issueWsTicket } from '../proxy/wsTicket.js';   // 132회차: WS 주소에 세션 토큰 대신 1회용 티켓
import { remoteTargetText } from '../proxy/remoteAudit.js';   // v3.111 A9: 티켓 발급 줄의 대상 글자(게이트웨이 기록과 같은 모양)
import { ssrfBlockReasonResolved, ipBlockReason } from '../collector/registry.js';

import { wrapAsyncRouter } from '../util/asyncRoute.js';
import { targetHostScopeIssue, resolveScopedTarget, mappingTargetScopeIssue } from '../proxy/targetHostScope.js'; // v2.579: 라우트와 게이트웨이가 같은 판정을 쓴다
import { textFields, rejectNonText } from '../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400
export const remoteRouter = Router();
// v2.574 BUG-03: express 4 는 async 핸들러의 throw 를 잡지 않아 그 요청이 **응답 없이
// 매달린다**(소켓 fd 가 잡힌다). 라우트를 등록하기 **전에** 감싸 전역 에러 핸들러로 보낸다.
// ⚠ 라우트 등록보다 아래로 옮기지 말 것 — 그 뒤에 등록된 것만 보호된다.
wrapAsyncRouter(remoteRouter);
const adminOnly = requireRole('admin');
const REDACT = '********'; // getConfigSafe 가 비밀을 가릴 때 쓰는 플레이스홀더(proxy/registry.js REDACT 와 동일)

// RDP 자격증명을 URL 쿼리스트링 대신 1회용 티켓으로 전달(감사 H18). 클라이언트는 접속 직전
// 이 엔드포인트로 자격증명을 보내 티켓 ID를 받고, WebSocket 쿼리엔 티켓 ID만 싣는다 →
// 비밀번호가 브라우저 히스토리/상위 프록시 액세스 로그에 남지 않는다. 터널과 동일 역할(admin/operator).
remoteRouter.post('/rdp-ticket', requirePerm('remote.access'), (req, res) => {
  const b = req.body || {};
  if (!b.username) return res.status(400).json({ ok: false, reason: '사용자명이 필요합니다.' });
  const creds = { username: b.username, password: b.password, domain: b.domain, security: b.security };
  const bad = rdpCredsIssue(creds); // v2.632 AX3-03: 필드 길이 상한(자르지 않고 거부)
  if (bad) return res.status(400).json({ ok: false, reason: bad });
  const ticket = issueRdpTicket(creds, { owner: req.user?.username || '' });
  // v3.111(A9): 감사 줄에 대상(매핑)과 원격 계정 이름을 싣는다(비밀번호 · 티켓은 싣지 않는다). 연결 수립 · 실패는 게이트웨이가 따로 남긴다(proxy/remoteAudit.js).
  res.locals.auditDetail = ticketAuditDetail(req, String(b.username).slice(0, 64));
  // 132회차: 같은 응답에 WS 티켓도 싣는다 — RDP 연결 쿼리의 `token=` 을 `wst=` 로 바꾼다(요청 한 번으로 끝난다).
  res.json({ ok: true, ticket, wst: issueWsTicketFor(req) });
});

/**
 * v3.111(A9 — 결정 D11 '원격 접속'): 티켓 발급 줄의 대상 — 화면이 본문에 싣는 매핑 id(선택)로 매핑을 찾아 '매핑 id → 대상 호스트:포트' 를 적는다.
 *   티켓은 매핑에 묶이지 않는다(게이트웨이가 연결 때 매핑 접근을 다시 판정한다) — 이 줄은 '무엇에 접속하려 했나' 의 기록이고 판정에 쓰지 않는다.
 *   매핑 id 를 보내지 않는 옛 화면이면 '대상 미기재'.
 */
function ticketAuditDetail(req, account = '') {
  const raw = req.body && typeof req.body === 'object' ? req.body.mappingId : undefined;
  const id = typeof raw === 'string' ? raw.slice(0, 64) : '';
  const m = id ? (getMapping(id) || null) : null;
  return [remoteTargetText(m, id) || '대상 미기재(옛 화면)', account ? `원격 계정 ${account}` : ''].filter(Boolean).join(' · ');
}

/**
 * 원격 콘솔 WS 용 1회용 티켓(전체 점검 132회차 — proxy/wsTicket.js). 브라우저는 WebSocket 에 Authorization 머리말을 실을 수 없어
 * 예전에는 세션 토큰을 주소 쿼리에 실었다(상위 프록시 액세스 로그 · 브라우저 기록에 남는다). 이제 **이 요청이 머리말로 실어 보낸 토큰**을
 * 티켓에 묶고 주소에는 티켓 ID 만 싣는다. 게이트는 rdp-ticket 과 같다(마운트의 authMiddleware · requireEnrolled + remote.access) —
 * 게이트웨이는 upgrade 에서 그 토큰으로 예전과 같은 판정을 다시 한다(티켓은 권한을 보관하지 않는다).
 * 응답 · 감사 · 로그에 토큰을 싣지 않는다. 인증이 꺼진 포탈은 토큰 없이 발급한다(게이트웨이가 익명 역할로 판정).
 */
function issueWsTicketFor(req) {
  const header = typeof req.headers?.authorization === 'string' ? req.headers.authorization : '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;   // authMiddleware 가 방금 검증한 그 토큰
  return issueWsTicket({ token, owner: req.user?.username || '' });
}
remoteRouter.post('/ws-ticket', requirePerm('remote.access'), (req, res) => {
  res.locals.auditDetail = ticketAuditDetail(req);   // v3.111 A9: 대상(매핑)을 기록에 싣는다
  res.json({ ok: true, wst: issueWsTicketFor(req) });
});

// Connection info for a mapping resolves through the mapping's assigned proxy.
const mappingProxy = (m) => getProxyById(m.proxyId);

// Public-ish (any authenticated user): list mappings + how to connect.
// v2.478(감사 S7): 목록도 remote.access 권한 게이트 — 비-admin 은 자기 소유 매핑만(listMappingsForUser).
remoteRouter.get('/mappings', requirePerm('remote.access'), (req, res) => {
  // v2.606 AUTHZ2606-03: 범위 제한 admin 에게는 **범위 안 대상**의 매핑만(전체 범위 admin 은 예전처럼 전부).
  const all = listMappingsForUser(req.user);
  const mine = all.filter((m) => !scopedAdminMappingIssue(req.user, m));
  const rre = registryReadError();   // 79회차: 읽기 오류 중의 빈 목록을 '등록된 대상 없음' 으로 보이지 않게
  res.json({
    ...(rre ? { registryReadError: rre.reason } : {}),
    ...(mine.length !== all.length ? { omittedOutOfScope: all.length - mine.length, scoped: true } : {}),
    mappings: mine.map(({ error, ...m }) => {
      // 76회차 F3: 중계가 지워진 매핑에 기본 프록시 주소를 보이지 않는다 — 기본 프록시:같은 공개 포트는 다른 매핑의 대상이다(수동 접속이 그리로 간다).
      const p = mappingProxyOf(m);
      if (!p) return { ...m, proxyName: '', proxyHost: '', proxyGone: true, guacdConfigured: false };
      return { ...m, proxyName: p.name, proxyHost: p.proxyHost, guacdConfigured: !!p.guacd?.host };
    }),
  });
});

// Reachability probe: from the assigned proxy, ping the target and check the
// TCP port. Used to colour the VM "원격 접속" button (blue=open, red=closed).
// 선행 '-'를 막아 ping/포트체크에 플래그(인자) 주입을 차단(첫 글자는 영숫자/IP만).
const SAFE_HOST = /^[A-Za-z0-9._:][A-Za-z0-9._:-]*$/;

// `targetHostScopeIssue` 는 v2.579 에 `proxy/targetHostScope.js` 로 옮겼다(ARCH-05). 테스트 호환 재수출.
export { targetHostScopeIssue };

/** vCenter → 그 vCenter 의 중계 프록시 id(배정 없으면 'default') — 범위 판정(resolveScopedTarget)이 같은 중계 경로의 충돌을 볼 때 쓴다. */
export const proxyIdOf = (vc) => resolveProxy(vc).id;

// v2.599(AUTHZ-2599-02): probe·quick-connect 는 body.vcenterId 로 중계 프록시를 고른다(resolveProxy). 그 값을 범위 검사
//   없이 쓰면 v2.598 이 /proxies 에서 숨긴 범위 밖 프록시의 이름·proxyHost 가 응답으로 새고, 그 중계에 매핑·SSH 탐침이
//   생긴다. 범위 계정이 범위 밖 vCenter 를 지정하면 404(존재 은닉 — scope 규칙). 비어 있으면 기본 프록시다(/proxies 도 보인다).
export function vcenterScopeIssue(allowed, vcenterId) {
  const id = vcenterId == null ? '' : String(vcenterId);
  if (!allowed || !id) return null;
  return allowed.has(id) ? null : 'vCenter 를 찾을 수 없습니다.';
}

/**
 * v2.606 AUTHZ2606-03: **범위 제한 admin** 의 매핑 범위 판정. admin 의 매핑 전권(소유 무관)은 문서화된 설계라 그대로
 *   두되(server/CLAUDE.md — mappingAccessIssue 'admin 은 전부'), 범위 admin(scopedVcenterIds 가 Set)에는 quick-connect 와
 *   같은 대상 범위를 건다 — 예전에는 quick-connect 가 403 인 범위 밖 VM 으로 POST /mappings 가 상시 터널을 만들었다.
 *   전체 범위 admin·비-admin 은 null(비-admin 은 기존 소유·범위 규칙이 따로 본다).
 */
export function scopedAdminMappingIssue(user, m) {
  if (user?.role !== 'admin') return null;
  const allowed = scopedVcenterIds(user, store.get());
  if (!allowed) return null;
  // v2.770(점검 R5-E5-1): 대상 문자열만이 아니라 (vcenterId, targetHost) 쌍과 매핑의 중계까지 본다(WS mappingAccessIssue 와 같은 판정).
  return targetHostScopeIssue(store.get(), allowed, m?.targetHost) || vcenterScopeIssue(allowed, m?.vcenterId)
    || mappingTargetScopeIssue(store.get(), allowed, m, { proxyIdOf });
}

// 프록시에서 SSH로 ping/포트체크를 대행 — 내부망 도달성 탐침이므로 admin/operator만(감사 H3/H7).
remoteRouter.post('/probe', requirePerm('remote.access'), textFields('targetHost', 'vcenterId', 'targetPort'), async (req, res) => {
  const { vcenterId, targetHost } = req.body || {};
  const targetPort = Math.min(65535, Math.max(1, Number((req.body || {}).targetPort) || 22));
  if (!targetHost || !SAFE_HOST.test(targetHost)) return res.status(400).json({ ok: false, reason: '대상 호스트가 올바르지 않습니다.' });
  {
    // v2.320 scope: 범위 계정의 내부망 도달성 스캔 차단(형식 검증만으로는 임의 IP 프로브 가능했음).
    const issue = targetHostScopeIssue(store.get(), scopedVcenterIds(req.user, store.get()), targetHost);
    if (issue) return res.status(403).json({ ok: false, reason: issue });
    const vcIssue = vcenterScopeIssue(scopedVcenterIds(req.user, store.get()), vcenterId);
    if (vcIssue) return res.status(404).json({ ok: false, reason: vcIssue });
  }
  // v2.770(점검 R5-E5-1): 범위 계정은 (vcenterId, targetHost) 쌍으로 — 비었으면 일치 객체에서 유일하게 유도한 vCenter 의 중계로 나간다.
  //   예전에는 vcenterId 를 비우면 기본 프록시(범위 밖 법인 망일 수 있다)로 같은 IP 를 ping·포트 점검했다. 전체 범위 계정은 그대로.
  const tgt = resolveScopedTarget(store.get(), scopedVcenterIds(req.user, store.get()), targetHost, vcenterId, { proxyIdOf });
  if (tgt.issue) return res.status(403).json({ ok: false, reason: tgt.issue });
  const proxy = resolveProxy(tgt.vcenterId);
  if (!proxy.deploy?.host || !proxy.deploy?.username) {
    return res.json({ ok: false, method: 'none', proxyName: proxy.name, reason: `프록시 '${proxy.name}'에 SSH(자동배포) 설정이 없어 사전 점검을 할 수 없습니다.` });
  }
  const creds = { host: proxy.deploy.host, port: proxy.deploy.port, username: proxy.deploy.username, password: proxy.deploy.password, privateKey: proxy.deploy.privateKey || undefined };
  try {
    const out = await withSsh(creds, async ({ exec }) => {
      const ping = await exec(`ping -c1 -W1 -- ${targetHost} 2>/dev/null | sed -n 's/.*time=\\([0-9.]*\\).*/\\1/p' | head -1`);
      const pingMs = parseFloat(ping.stdout.trim());
      const port = await exec(`timeout 2 bash -c '</dev/tcp/${targetHost}/${targetPort}' 2>/dev/null && echo OPEN || echo CLOSED`);
      return { pingOk: Number.isFinite(pingMs), pingMs: Number.isFinite(pingMs) ? pingMs : null, portOpen: port.stdout.includes('OPEN') };
    });
    res.json({ ok: true, method: 'ssh', proxyName: proxy.name, targetHost, targetPort, ...out });
  } catch (err) {
    res.json({ ok: false, method: 'ssh', proxyName: proxy.name, reason: err.message });
  }
});

// vCenter → proxy assignments (any authenticated user; secrets redacted for admin view).
remoteRouter.get('/proxies', requirePerm('remote.access'), (req, res) => { // v2.480(3차 감사): 중계 주소는 원격접속 권한자에게만
  const all = listProxies().map((p) => ({ id: p.id, name: p.name, proxyHost: p.proxyHost, vcenterIds: p.vcenterIds || [], guacdConfigured: !!p.guacd?.host }));
  // v2.598(감사 AUTHZ-2598-02): 범위 계정에는 **자기 vCenter 가 배정된 프록시**와 기본 프록시(배정 없음 —
  //   범위 안 vCenter 도 여기로 떨어진다)만 준다. vcenterIds 도 범위 안으로 자른다. 뺀 개수는 밝힌다.
  const allowed = scopedVcenterIds(req.user, store.get());
  if (!allowed) return res.json({ proxies: all });
  const proxies = [];
  for (const p of all) {
    const ids = p.vcenterIds.filter((v) => allowed.has(String(v)));
    if (p.id === 'default' || ids.length) proxies.push({ ...p, vcenterIds: ids });
  }
  res.json({ proxies, omittedOutOfScope: all.length - proxies.length, scoped: true });
});

// Candidate targets from vCenter: VMs that have at least one IP, with all IPs
// so the user can pick which address to map (multi-homed VMs). Optional ?q / ?vcenterId.
remoteRouter.get('/targets', requirePerm('remote.access'), (req, res) => {
  const snap = store.get();
  const q = String(req.query.q || '').toLowerCase();
  const allowed = scopedVcenterIds(req.user, snap); // 사용자 scope 밖 VM(이름·IP)은 노출 금지
  const targets = [];
  for (const vm of snap.vms) {
    if (allowed && !allowed.has(vm.vcenterId)) continue;
    if (req.query.vcenterId && vm.vcenterId !== req.query.vcenterId) continue;
    const ips = vm.ipAddresses?.length ? vm.ipAddresses : (vm.ipAddress ? [vm.ipAddress] : []);
    if (!ips.length) continue;
    if (q && !String(vm.name || '').toLowerCase().includes(q) && !ips.some((ip) => ip.includes(q))) continue;
    targets.push({ id: vm.id, name: vm.name, vcenterId: vm.vcenterId, guestOS: vm.guestOS, powerState: vm.powerState, ips });
  }
  targets.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  res.json({ targets: targets.slice(0, 500), total: targets.length });
});

remoteRouter.get('/config', adminOnly, (req, res) => {
  // v2.632 AX3-01: 범위 admin 에게는 /proxies/full(v2.606)과 같은 필터 — 기본 프록시 + 범위 안 vCenter 가 배정된
  //   프록시만, vcenterIds 도 범위 안으로 자른다. 403 으로 막지 않는 이유: 원격 접속 화면이 이 GET 의 성패로 관리자
  //   여부를 판정한다(RemoteAccess.jsx). 뺀 개수는 밝힌다(조용한 제외 금지).
  const config = getConfigSafe();
  const allowed = scopedVcenterIds(req.user, store.get());
  if (!allowed) return res.json({ config });
  const all = Array.isArray(config.proxies) ? config.proxies : [];
  const proxies = [];
  for (const p of all) {
    const ids = (p.vcenterIds || []).filter((v) => allowed.has(String(v)));
    if (p.id === 'default' || ids.length) proxies.push({ ...p, vcenterIds: ids });
  }
  res.json({ config: { ...config, proxies }, omittedOutOfScope: all.length - proxies.length, scoped: true });
});

remoteRouter.put('/config', adminOnly, (req, res) => {
  if (denyFleetWrite(req, res, '기본 중계 서버 설정은 전 법인 공용이라 전체 범위(vCenter 제한 없는) 계정만 바꿀 수 있습니다.')) return; // v2.607 RECENT2607-03 · 전체 점검 2회차 V-1(조회 ∧ 쓰기 전체)
  // v2.537: saveConfig 가 proxyHost 차단(루프백·링크로컬)을 throw 로 알린다 — 500 으로 흘리면 사용자는
  // '서버 오류' 로만 보고 무엇을 고칠지 모른다. 400 + reason 으로 돌려준다.
  try { res.json({ ok: true, config: saveConfig(req.body || {}) }); }
  catch (e) { res.status(400).json({ ok: false, reason: e.message }); }
});

// --- per-vCenter proxy CRUD (admin) ---
remoteRouter.get('/proxies/full', adminOnly, (req, res) => {
  // v2.606 AUTHZ2606-03: 범위 admin 에는 /proxies(v2.598)와 같은 필터 — 자기 vCenter 가 배정된 프록시 + 기본 프록시.
  const all = listProxiesSafe();
  const allowed = scopedVcenterIds(req.user, store.get());
  if (!allowed) return res.json({ proxies: all });
  const proxies = [];
  for (const p of all) {
    const ids = (p.vcenterIds || []).filter((v) => allowed.has(String(v)));
    if (p.id === 'default' || ids.length) proxies.push({ ...p, vcenterIds: ids });
  }
  res.json({ proxies, omittedOutOfScope: all.length - proxies.length, scoped: true });
});
/*
 * v2.607 RECENT2607-03 — /proxies/full(v2.606)이 범위 admin 에게 vcenterIds 를 범위로 잘라 주는데 저장은 통째로
 * 교체라, 범위 admin 이 이름·포트만 고쳐 저장해도 다른 법인 vCenter 가 그 프록시 배정에서 빠져 **기본 프록시로
 * 떨어졌다**(원격 접속·HAProxy 매핑 경로가 조용히 바뀐다). 범위 계정의 저장은:
 *   · vcenterIds 를 범위 밖은 직전 값 그대로, 범위 안은 요청대로 병합한다(mergeScopedList — 빈 배열 = '없음').
 *   · 범위 밖 vCenter 도 배정된 **공유 프록시**의 주소·포트·자동 구성(dataplane·deploy·guacd)·이름 변경과 삭제는 403
 *     (다른 법인의 접속 경로다). 범위 안 vCenter 가 하나도 없는 프록시는 존재를 숨긴다(404).
 *   · 기본 프록시는 전 법인 공용이라 범위 계정이 바꾸지 못한다(PUT /config 도 같다).
 */
function proxyScopeOf(allowed, id) {
  const prev = id ? listProxiesSafe().find((p) => p.id === String(id)) : null;
  const ids = prev ? (prev.vcenterIds || []).map(String) : [];
  return { prev, inScope: ids.filter((v) => allowed.has(v)), outScope: ids.filter((v) => !allowed.has(v)) };
}
function sameLoose(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a !== 'object' || typeof b !== 'object') return String(a) === String(b);
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}
function sharedProxyChanges(prev, body) {
  const changed = [];
  for (const k of ['name', 'proxyHost', 'publicPortBase']) if (body[k] !== undefined && !sameLoose(body[k], prev[k])) changed.push(k);
  for (const k of ['dataplane', 'deploy', 'guacd']) {
    const b = body[k];
    if (!b || typeof b !== 'object') continue;
    if (Object.entries(b).some(([kk, v]) => !sameLoose(v, (prev[k] || {})[kk]))) changed.push(k);
  }
  return changed;
}
/*
 * v2.621(감사 SEC-01): POST·DELETE /proxies 가 404 로 숨기는 프록시(범위 밖 vCenter 만 배정 — 범위 안 0개)에 형제 라우트
 *   (health·test·deploy/test·deploy)가 그대로 접속했다 — 숨긴 프록시의 SSH 주소가 오류 문구로 새고, /deploy 는 남의 법인
 *   중계 서버에 haproxy.cfg 를 밀고 reload 했다(재현). 같은 판정(proxyScopeOf)을 쓴다 — 전체 범위 admin 은 예전 그대로.
 *   공유 프록시(범위 안·밖 둘 다)와 기본 프록시는 숨기지 않는다 — 범위 안 매핑을 만들면 provision 이 이미 그 프록시에
 *   배포·reload 하므로(proxy/provision.js) 여기서 막으면 같은 동작을 경로에 따라 다르게 판정하게 된다.
 */
function proxyHiddenFor(allowed, id) {
  if (!allowed || !id) return false;
  const { prev, inScope, outScope } = proxyScopeOf(allowed, id);
  return !!(prev && !inScope.length && outScope.length);
}
const PROXY_NOT_FOUND = '프록시를 찾을 수 없습니다.';
const SHARED_PROXY_REASON = '이 중계 서버에는 범위 밖 법인의 vCenter 도 배정돼 있어 범위 제한 계정은 주소·포트·자동 구성·이름을 바꾸거나 삭제할 수 없습니다(다른 법인의 접속 경로입니다) — 자기 범위 vCenter 배정만 바꿀 수 있습니다.';
/** 전체 점검 7회차(2회차 반증 R-3): 중계 서버 쓰기는 쓰기 범위로 판정(조회 범위와의 교집합 — 둘 다 무제한이면 null · 던지면 빈 범위). */
function proxyWriteScope(req) {
  try { return writeScopedVcenterIds(req.user, store.get()); } catch { return new Set(); }
}
const PROXY_WRITE_DENIED = '조회 전용 범위 — 이 중계 서버에 배정된 vCenter 는 수정 권한이 없습니다.';
/** 중계 서버 동작(시험 · 상태 확인 · 배포 — 저장 비밀로 접속하거나 설정을 민다) 판정: 조회로 숨겨지면 404, 쓰기 범위의 vCenter 가 하나도 없으면 403, 아니면 0(전체 점검 7회차). */
function proxyActionDenied(req, id) {
  if (proxyHiddenFor(scopedVcenterIds(req.user, store.get()), id)) return 404;
  return proxyHiddenFor(proxyWriteScope(req), id) ? 403 : 0;
}
const sendProxyDenied = (res, code, extra = {}) => (code === 404 ? res.status(404).json({ ok: false, reason: PROXY_NOT_FOUND, ...extra }) : res.status(403).json({ ok: false, error: 'forbidden', reason: PROXY_WRITE_DENIED, ...extra }));
remoteRouter.post('/proxies', adminOnly, (req, res) => {
  const body = { ...(req.body || {}) };
  // 163회차: name · vcenterIds 를 모양 검사 없이 저장했다 — 객체 · 수 vcenterIds 가 저장되면 resolveProxy 의 includes 가 던져 **모든** 원격 접속(probe ·
  //   quick-connect · mappings)이 500 이었다(전 사용자 · 그 중계를 지울 때까지). 저장 전에 거절한다.
  if (rejectNonText(res, body, ['id', 'name', 'proxyHost'])) return undefined;
  if (body.vcenterIds != null && (!Array.isArray(body.vcenterIds) || body.vcenterIds.some((v) => typeof v !== 'string'))) {
    return res.status(400).json({ ok: false, reason: '‘vcenterIds’ 는 vCenter id(글자) 목록이어야 합니다.', field: 'vcenterIds', code: 'not-text' });
  }
  const read = scopedVcenterIds(req.user, store.get());
  const allowed = proxyWriteScope(req);   // 전체 점검 7회차: 쓰기 범위(조회만 보면 쓰기를 줄인 관리자가 범위 밖 법인의 중계 서버를 바꾸고 기본 중계 서버를 덮었다)
  let ignoredOutOfScope = 0;
  if (allowed) {
    if (String(body.id || '') === 'default') return res.status(403).json({ ok: false, error: 'forbidden', requiredOwner: true, reason: '기본 중계 서버는 전 법인 공용이라 전체 범위(vCenter 제한 없는) 계정만 바꿀 수 있습니다.' });
    const { prev, inScope, outScope } = proxyScopeOf(allowed, body.id);
    if (prev && !inScope.length && outScope.length) return proxyHiddenFor(read, body.id) ? res.status(404).json({ ok: false, reason: '프록시를 찾을 수 없습니다.' }) : res.status(403).json({ ok: false, error: 'forbidden', reason: PROXY_WRITE_DENIED });
    if (prev && outScope.length) {
      const changed = sharedProxyChanges(prev, body);
      if (changed.length) return res.status(403).json({ ok: false, error: 'forbidden', requiredOwner: true, reason: SHARED_PROXY_REASON, changedFields: changed });
    }
    if (body.vcenterIds !== undefined) {
      const m = mergeScopedList(prev ? prev.vcenterIds : [], body.vcenterIds, allowed);
      body.vcenterIds = m.merged; ignoredOutOfScope = m.ignored.length;
    }
  }
  const r = saveProxy(body);
  if (r.ok && read && r.proxy) r.proxy = { ...r.proxy, vcenterIds: (r.proxy.vcenterIds || []).filter((v) => read.has(String(v))) };   // 응답 가림은 조회 범위(보이는 것)
  res.status(r.ok ? 200 : 400).json({ ...r, ...(ignoredOutOfScope ? { ignoredOutOfScope } : {}) });
});
remoteRouter.delete('/proxies/:id', adminOnly, (req, res) => {
  const allowed = proxyWriteScope(req);   // 전체 점검 7회차: 쓰기 범위 — 조회 밖 404 → 쓰기 밖 403
  if (allowed) {
    const { prev, inScope, outScope } = proxyScopeOf(allowed, req.params.id);
    if (prev && !inScope.length && outScope.length) return proxyHiddenFor(scopedVcenterIds(req.user, store.get()), req.params.id) ? res.status(404).json({ ok: false, reason: '프록시를 찾을 수 없습니다.' }) : res.status(403).json({ ok: false, error: 'forbidden', reason: PROXY_WRITE_DENIED });
    if (prev && outScope.length) return res.status(403).json({ ok: false, error: 'forbidden', requiredOwner: true, reason: SHARED_PROXY_REASON });
  }
  const r = removeProxy(req.params.id);
  if (!r.ok && r.code === 'proxy-in-use') {
    // 79회차: 그 중계를 쓰는 매핑이 있으면 409 — 이름은 이 요청자에게 보이는 매핑만(범위 제한 admin 은 범위 밖 매핑 이름을 받지 않는다 · 개수는 전체)
    const ids = new Set((r.using || []).map((m) => m.id));
    const visible = listMappingsForUser(req.user).filter((m) => ids.has(m.id) && !scopedAdminMappingIssue(req.user, m));
    return res.status(409).json({ ok: false, code: 'proxy-in-use', inUse: r.inUse, mappings: visible.map((m) => ({ id: m.id, name: m.name })), reason: proxyInUseReason(visible.map((m) => m.name), r.inUse, { nsx: r.nsx }) });
  }
  res.status(r.ok ? 200 : 400).json(r);
});

// Health check for one proxy — auto-selects Data Plane API or SSH deploy based
// on what the proxy has enabled. Returns { ok, ms, reason, method }.
remoteRouter.post('/proxies/:id/health', adminOnly, async (req, res) => {
  { const d = proxyActionDenied(req, req.params.id); if (d) return sendProxyDenied(res, d, { method: 'none' }); }   // v2.621 SEC-01 · 전체 점검 7회차(쓰기 밖 403)
  const proxy = getProxyById(req.params.id);
  if (!proxy) return res.status(404).json({ ok: false, reason: '프록시를 찾을 수 없습니다.', method: 'none' });
  try {
    if (proxy.dataplane?.enabled && proxy.dataplane?.url) {
      const r = await testDataplane(proxy.dataplane);
      return res.json({ ...r, method: 'dataplane' });
    }
    if (proxy.deploy?.enabled && proxy.deploy?.host) {
      const r = await testDeploy(proxy.deploy);
      return res.json({ ...r, method: 'ssh' });
    }
    return res.json({ ok: false, reason: '자동 프로비저닝(Data Plane/SSH) 미설정 — 수동 구성 프록시', method: 'manual' });
  } catch (err) {
    res.json({ ok: false, reason: err.message, method: 'error' });
  }
});

// Test a proxy's Data Plane API (by proxyId, or the default).
// ⚠ 보안(H-2, 2026-09-12 — v2.480 "연결 테스트 시 host/url 저장값 고정" 규칙 적용): 저장된 비밀번호를
// 재사용(플레이스홀더 또는 미입력)하면 접속 URL 도 저장값으로 고정한다. 그러지 않으면 admin 이 요청
// url 만 공격자 호스트로 바꾸고 password:'********' 를 보내 저장된 Data Plane 비밀번호를 그 호스트로
// 평문(Basic) 전송시킬 수 있다. 새 URL 을 시험하려면 비밀번호를 새로 입력해야 한다.
remoteRouter.post('/test', adminOnly, async (req, res) => {
  { const d = proxyActionDenied(req, (req.body || {}).proxyId); if (d) return sendProxyDenied(res, d); }   // v2.621 SEC-01 · 전체 점검 7회차(쓰기 밖 403)
  const proxy = getProxyById((req.body || {}).proxyId);
  const body = (req.body || {}).dataplane || {};
  const dp = { ...proxy.dataplane, ...body };
  const reuseSecret = body.password === REDACT || body.password === undefined;
  if (body.password === REDACT) dp.password = proxy.dataplane.password;
  // 98회차: 저장 경로(DP_ID_KEYS — url · basePath · 계정)와 같은 판정 — 다른 계정명으로 저장 비밀번호를 Basic 전송하지 않는다(주소가 다르면 몰래 저장 주소로 바꿔 시험하지 않는다).
  if (reuseSecret && proxy.dataplane.password && accessMoved(proxy.dataplane, body, DP_ID_KEYS)) {
    return res.json({ ok: false, method: 'carry-refused', reason: '접속 주소나 계정이 저장값과 달라 저장된 비밀번호를 쓰지 않습니다 — 비밀번호를 입력해 주세요.' });
  }
  if (reuseSecret) { dp.url = proxy.dataplane.url; dp.basePath = proxy.dataplane.basePath; }
  const block = await ssrfBlockReasonResolved(dp.url);
  if (block) return res.json({ ok: false, reason: `대상 주소가 차단되었습니다: ${block}`, method: 'blocked' });
  res.json(await testDataplane(dp));
});

// --- SSH-based proxy auto-deploy (alternative to Data Plane API) ---
// ⚠ 보안(H-2): 저장된 비밀번호/개인키를 재사용하면 접속 host/port 도 저장값으로 고정한다 —
// dep.host 만 바꿔 저장된 root 비밀번호·SSH 개인키를 공격자 sshd 로 보내는 것을 막는다.
remoteRouter.post('/deploy/test', adminOnly, async (req, res) => {
  { const d = proxyActionDenied(req, (req.body || {}).proxyId); if (d) return sendProxyDenied(res, d); }   // v2.621 SEC-01 · 전체 점검 7회차(쓰기 밖 403)
  const proxy = getProxyById((req.body || {}).proxyId);
  const body = (req.body || {}).deploy || {};
  const dep = { ...proxy.deploy, ...body };
  const reusePw = body.password === REDACT || body.password === undefined;
  const reuseKey = body.privateKey === REDACT || body.privateKey === undefined;
  if (body.password === REDACT) dep.password = proxy.deploy.password;
  if (body.privateKey === REDACT) dep.privateKey = proxy.deploy.privateKey;
  if ((reusePw && proxy.deploy.password) || (reuseKey && proxy.deploy.privateKey)) {
    // 98회차(재현): 저장 경로(proxy/registry.js — host · port · username 이 바뀌면 저장 비밀을 버린다)와 같은 판정. 예전에는 host · port 만 저장값으로 고정하고
    //   username 은 요청값이라 **다른 계정명으로 저장된 root 비밀번호 · 개인키를 보냈고**, 주소가 다르면 몰래 저장 주소로 바꿔 시험해 입력한 주소의 결과처럼 보였다.
    const prevPort = Number(proxy.deploy.port) || 22;
    const probe = { ...body, port: portOrPrev(body.port, prevPort) };
    if (accessMoved({ ...proxy.deploy, port: prevPort }, probe, DEPLOY_ID_KEYS)) {
      return res.json({ ok: false, method: 'carry-refused', reason: '접속 주소 · 포트 · 계정이 저장값과 달라 저장된 비밀번호 · 개인키를 쓰지 않습니다 — 비밀번호(또는 개인키)를 입력해 주세요.' });
    }
    dep.host = proxy.deploy.host; dep.port = proxy.deploy.port;
    // 162회차(157 추정 P3 — 실행 확인): 이 중계 서버의 설정을 **바꿀 수 없는** 범위 계정(기본 · 공유 중계 서버 — POST /proxies · PUT /config 가 403)이 저장 비밀로 접속하면서
    //   경로만 바꿔 `test -r <임의 경로>` 의 결과(configReadable)로 그 서버의 파일 존재 · 읽기 여부를 알아냈다. 그 계정은 저장된 경로로만 시험한다(전체 범위 계정 · 자기 범위만 배정된 중계 서버는 예전 그대로).
    const wScope = proxyWriteScope(req);
    if (wScope && (proxy.id === 'default' || proxyScopeOf(wScope, proxy.id).outScope.length)) {
      // 글자가 아닌 값은 여기서 글자로 바꾸지 않는다(강제 변환 함정 — toString 이 던진다) — 아래 testDeploy 의 경로 판정이 거절한다.
      const pathOf = (v) => (typeof v === 'string' && v ? v : '/etc/haproxy/haproxy.cfg');
      const want = dep.haproxyConfigPath;
      if ((want == null || typeof want === 'string') && pathOf(want) !== pathOf(proxy.deploy.haproxyConfigPath)) {
        return res.json({ ok: false, method: 'carry-refused', reason: '범위 제한 계정은 이 중계 서버(기본 · 다른 법인과 공유)의 저장된 비밀번호 · 개인키로 다른 설정 파일 경로를 시험할 수 없습니다 — 저장된 경로로 시험해 주세요.' });
      }
    }
  }
  const block = ipBlockReason(dep.host);
  if (block) return res.json({ ok: false, reason: `대상 호스트가 차단되었습니다: ${block}`, method: 'blocked' });
  res.json(await testDeploy(dep));
});

// Push the generated HAProxy config for each proxy's mappings and reload.
remoteRouter.post('/deploy', adminOnly, async (req, res) => {
  const onlyId = (req.body || {}).proxyId;
  // v2.621(감사 SEC-01): 범위 admin 은 숨겨진 프록시(범위 밖 vCenter 만 배정)를 순회하지 않는다 — 지정했으면 404(존재 은닉),
  //   전체 배포면 건너뛰고 개수를 밝힌다(POST·DELETE /proxies 가 404 로 숨기는 것과 같은 기준).
  // 전체 점검 7회차: 배포는 설정을 미는 동작 — 순회 · 지정 판정은 쓰기 범위(조회로 숨겨진 지정은 404 그대로)
  const allowed = proxyWriteScope(req);
  if (onlyId) { const d = proxyActionDenied(req, onlyId); if (d) return sendProxyDenied(res, d); }
  let omittedOutOfScope = 0;
  const results = [];
  for (const proxy of listProxies()) {
    if (onlyId && proxy.id !== onlyId) continue;
    if (proxyHiddenFor(allowed, proxy.id)) { omittedOutOfScope += 1; continue; }
    if (!proxy.deploy?.enabled) continue;
    // 보안 잔여 11-27 M1: 철거 보류 매핑은 블록에서 뺀다(성공하면 finishSshDeploy 가 그것을 등록부에서 지운다 — 블록에 없었으니 닫혔다)
    const ms = deployMappingsFor(proxy.id);
    const r = await deployToProxy(proxy.deploy, ms, { bindAddress: proxy.dataplane?.bindAddress || '*' });
    if (r.ok) finishSshDeploy(proxy.id, ms); // v2.770(점검 R5-E5-4): 블록에서 건너뛴(형식이 깨진) 매핑은 active 가 아니라 error
    results.push({ proxy: proxy.name, ...r });
  }
  res.json({ ok: results.every((r) => r.ok), results, ...(allowed ? { scoped: true, omittedOutOfScope } : {}) });
});


// Create a mapping, then provision it on HAProxy. (admin-created = persistent)
remoteRouter.post('/mappings', adminOnly, textFields('targetHost', 'vcenterId', 'protocol', 'name', 'proxyId', 'targetPort'), async (req, res) => {
  {
    // v2.606 AUTHZ2606-03: 범위 제한 admin 은 quick-connect 와 같은 대상 범위(전체 범위 admin 은 예전 그대로).
    const allowed = scopedVcenterIds(req.user, store.get());
    const { targetHost, vcenterId } = req.body || {};
    const issue = targetHostScopeIssue(store.get(), allowed, targetHost);
    if (issue) return res.status(403).json({ ok: false, reason: issue });
    const vcIssue = vcenterScopeIssue(allowed, vcenterId);
    if (vcIssue) return res.status(404).json({ ok: false, reason: vcIssue });
  }
  // v2.770(점검 R5-E5-1): 범위 admin 은 (vcenterId, targetHost) 쌍 — 비었으면 유도한 vCenter 를 매핑에 저장하고 그 vCenter 의 중계로 만든다.
  //   중계(proxyId)를 직접 지정해 다른 법인 망으로 돌리는 것도 막는다(그 vCenter 의 배정 중계만). 전체 범위 admin 은 예전 그대로.
  const body = { ...(req.body || {}) };
  {
    const allowed = scopedVcenterIds(req.user, store.get());
    if (allowed) {
      const tgt = resolveScopedTarget(store.get(), allowed, body.targetHost, body.vcenterId, { proxyIdOf });
      if (tgt.issue) return res.status(403).json({ ok: false, reason: tgt.issue });
      if (body.proxyId && String(body.proxyId) !== proxyIdOf(tgt.vcenterId)) {
        return res.status(403).json({ ok: false, reason: '범위 제한 계정은 중계 서버를 직접 고를 수 없습니다 — 대상 vCenter 에 배정된 중계로 만들어집니다.' });
      }
      body.vcenterId = tgt.vcenterId;
      delete body.proxyId;
    }
  }
  const r = addMapping({ ...body, owner: req.user.username, ephemeral: false });
  if (!r.ok) return res.status(400).json(r);
  await provision(r.mapping);
  res.json({ ok: true, mapping: getMapping(r.mapping.id) });
});

/*
 * v2.770(점검 R5-E5-5): 재사용 매핑 재프로비저닝 간격 — 중계(proxyId)마다 마지막 시도 시각을 메모리에 둔다(재기동하면 비어 한 번 더 시도할 뿐이다).
 *   키를 매핑이 아니라 중계로 두는 이유: SSH 배포 모드는 매핑 하나를 고쳐도 그 프록시 전체를 다시 배포·reload 한다(여러 사용자의 error 매핑이
 *   한꺼번에 재시도해도 그 프록시 reload 는 간격당 한 번). 항목 수는 프록시 수로 묶인다.
 */
export const REPROVISION_RETRY_MS = 30_000;
const _provisionAt = new Map();
const provKey = (m) => String(m?.proxyId || 'default');
function noteProvisionAttempt(m, now = Date.now()) { _provisionAt.set(provKey(m), now); }
function provisionRetryDue(m, now = Date.now()) {
  const last = _provisionAt.get(provKey(m));
  return last == null || now - last >= REPROVISION_RETRY_MS;
}
/** 테스트 전용 — 재시도 간격 기록을 비운다. */
export function _resetProvisionRetryForTest() { _provisionAt.clear(); }

// One-click connect from a VM detail: reuse an existing mapping for the same
// target+port+protocol, else create+provision one. 매핑 생성=프록시 경유 터널 개통이므로
// admin/operator만(감사 H3/H7/H14 — viewer의 오픈릴레이/내부 피벗 차단; WS 게이트웨이 역할
// 검사와 일관). targetHost 형식은 addMapping(SAFE_TARGET_HOST)이 최종 검증한다.
remoteRouter.post('/quick-connect', requirePerm('remote.access'), textFields('targetHost', 'vcenterId', 'protocol', 'name', 'targetPort'), async (req, res) => {
  const { protocol = 'ssh', targetHost, vcenterId, name } = req.body || {};
  const proto = protocol === 'rdp' ? 'rdp' : 'ssh';
  // v2.770(점검 R5-E5-4): 포트는 정수 1~65535 만(빈 값 = 기본). 예전 'Number(x) || 기본' 은 70000·-1·1.5 를 매핑에 저장했다.
  const portIn = mappingPortOf((req.body || {}).targetPort);
  if (Number.isNaN(portIn)) return res.status(400).json({ ok: false, reason: '대상 포트는 1~65535 사이의 정수여야 합니다.' });
  const targetPort = portIn ?? (proto === 'rdp' ? 3389 : 22);
  if (!targetHost) return res.status(400).json({ ok: false, reason: '대상 IP가 필요합니다.' });
  {
    // v2.320 scope: 범위 계정은 범위 내 인벤토리 대상에만 터널 매핑 생성(범위 밖 피벗 준비 차단).
    const issue = targetHostScopeIssue(store.get(), scopedVcenterIds(req.user, store.get()), targetHost);
    if (issue) return res.status(403).json({ ok: false, reason: issue });
    const vcIssue = vcenterScopeIssue(scopedVcenterIds(req.user, store.get()), vcenterId);
    if (vcIssue) return res.status(404).json({ ok: false, reason: vcIssue });
  }

  // v2.770(점검 R5-E5-1): 범위 계정은 (vcenterId, targetHost) 쌍 — 비었으면 일치 객체에서 유일하게 유도하고, 그 vCenter 를 매핑에 저장해
  //   WS·/rdp/:id 재검사가 같은 쌍으로 본다. 전체 범위 계정은 요청 vcenterId 그대로(예전과 같다).
  const tgt = resolveScopedTarget(store.get(), scopedVcenterIds(req.user, store.get()), targetHost, vcenterId, { proxyIdOf });
  if (tgt.issue) return res.status(403).json({ ok: false, reason: tgt.issue });
  const vc = tgt.vcenterId;
  const pid = proxyIdOf(vc);

  // Reuse this user's existing mapping for the same target, else create an
  // ephemeral one owned by them (auto-removed 1 day after last use).
  // v2.770(점검 R5-E5-2): 같은 대상이라도 **같은 중계(proxyId)·같은 vCenter** 의 매핑만 재사용한다 — 예전에는 targetHost·포트·프로토콜만 봐서
  //   RFC1918 대역이 겹치는 다른 법인(폴란드 10.0.0.5)의 매핑을 미국 VM 접속에 돌려줘 다른 장비로 접속하고 비밀번호도 그쪽으로 갔다.
  //   소유자 없는(레거시) 매핑은 admin 에게만 — 비-admin 에게 돌려주면 WS(mappingAccessIssue)가 어차피 mapping-denied 로 닫는다.
  //   그 판정은 listMappingsForUser(비-admin = 자기 소유만, admin = 전부) 하나를 쓴다 — 역할 비교를 여기 복제하지 않는다.
  let m = listMappingsForUser(req.user).find((x) => x.targetHost === targetHost && Number(x.targetPort) === targetPort && x.protocol === proto
    && String(x.proxyId || 'default') === pid && String(x.vcenterId || '') === vc
    && (!x.owner || x.owner === req.user.username)
    && x.status !== TEARDOWN_PENDING);   // 보안 잔여 11-27 M1: 삭제 · 만료했지만 포트를 닫지 못한(철거 보류) 매핑은 되살리지 않는다
  if (!m) {
    const r = addMapping({ name: name || `${proto.toUpperCase()} ${targetHost}`, vcenterId: vc, protocol: proto, targetHost, targetPort, owner: req.user.username, ephemeral: true });
    if (!r.ok) return res.status(400).json(r);
    noteProvisionAttempt(r.mapping);
    await provision(r.mapping);
    m = getMapping(r.mapping.id);
  } else {
    touchMapping(m.id); m = getMapping(m.id);
    // v2.770(점검 R5-E5-5): 첫 프로비저닝이 실패한(error·pending) 매핑을 그대로 돌려주면 장애가 풀린 뒤에도 그 대상은 영영 포트가 안 열린
    //   매핑으로 간다. active·manual 이 아니면 다시 프로비저닝한다 — 단 중계마다 REPROVISION_RETRY_MS 에 한 번만(SSH 배포 모드는 매번
    //   그 프록시 전체를 다시 배포·reload 한다 — provision.js 가 직렬화하는 이유와 같은 reload 폭주 방지). manual 은 자동 구성이 없어 재시도하지 않는다.
    if (m && m.status !== 'active' && m.status !== 'manual' && provisionRetryDue(m)) {
      noteProvisionAttempt(m);
      await provision(m);
      m = getMapping(m.id);
    }
  }
  const p = mappingProxy(m);
  res.json({ ok: true, mapping: m, proxyName: p.name, proxyHost: p.proxyHost, guacdConfigured: !!p.guacd?.host });
});

// Re-apply (e.g. after fixing Data Plane settings).
remoteRouter.post('/mappings/:id/apply', adminOnly, async (req, res) => {
  const m = getMapping(req.params.id);
  if (!m || scopedAdminMappingIssue(req.user, m)) return res.status(404).json({ ok: false, reason: '매핑을 찾을 수 없습니다.' });
  // 보안 잔여 11-27 M1(반증 1회차 R-1 — 재현): 철거 보류 매핑은 다시 적용하지 않는다 — 예전에는 상태를 'error' 로 덮어 지운 매핑이 접속 · 재사용 · 다음 배포 블록으로 되살아났고,
  //   Data Plane 중계면 applyMapping 이 HAProxy 에 그 포트를 다시 만들었다. 상태 쓰기는 등록부(setMappingStatus)도 막지만 HAProxy 호출은 여기서 먼저 막는다.
  if (m.status === TEARDOWN_PENDING) return res.status(409).json({ ok: false, code: TEARDOWN_PENDING, reason: TEARDOWN_PENDING_TEXT, mapping: { id: m.id, status: TEARDOWN_PENDING } });
  try { await applyMapping(mappingProxy(m).dataplane, m); setMappingStatus(m.id, 'active', null); res.json({ ok: true, mapping: getMapping(m.id) }); }
  catch (err) { setMappingStatus(m.id, 'error', err.message); res.status(400).json({ ok: false, reason: err.message }); }
});

// v2.313 보안 감사 반영: 형제 라우트(apply=adminOnly, probe/quick-connect=requirePerm)와 달리
// RBAC 게이트가 없어 아무 인증 사용자나 도달했고, 소유자 검사도 `m.owner && ...` 단락 때문에
// **소유자 없는(레거시/시스템) 매핑**은 누구나 삭제(HAProxy 터널 강제 철거 — 가용성)할 수 있었다.
// (1) requirePerm('remote.access') 게이트 추가, (2) 소유자 없는 매핑은 admin 전용으로 보정.
remoteRouter.delete('/mappings/:id', requirePerm('remote.access'), async (req, res) => {
  const m = getMapping(req.params.id);
  // v2.606 AUTHZ2606-03: 범위 admin 에게 범위 밖 매핑은 없는 것(404 — 존재 은닉).
  if (!m || scopedAdminMappingIssue(req.user, m)) return res.status(404).json({ ok: false, reason: '매핑을 찾을 수 없습니다.' });
  // admin 은 전부, 그 외에는 **자기 소유** 매핑만. 소유자가 없는 매핑은 admin 만(단락 제거).
  if (req.user.role !== 'admin' && m.owner !== req.user.username) {
    return res.status(403).json({ ok: false, reason: '본인 접속 기록만 삭제할 수 있습니다(소유자 없는 매핑은 관리자만).' });
  }
  // 보안 잔여 11-27 M1(설계 반증 must): 철거가 거절되면(배포 명령이 허용 형식 밖) 등록부에서 지우지 않는다 — 지우면 열린 공개 포트가 화면에서 사라진다.
  //   매핑은 '철거 보류' 로 남고 만료 작업이 다시 철거한다. 사유의 구성 단서(env 이름 · 명령)는 관리자에게만.
  const d = await deprovision(m);
  if (d?.held) {
    const reason = isAdminDetailUser(req.user) ? d.reason : TEARDOWN_PENDING_TEXT;
    return res.status(409).json({ ok: false, code: TEARDOWN_PENDING, reason, mapping: { id: m.id, status: TEARDOWN_PENDING } });
  }
  if (!getMapping(req.params.id)) return res.json({ ok: true });   // 같은 중계의 다른 철거 · 배포가 이미 정리했다
  res.json(removeMapping(req.params.id));
});

// Download an .rdp file pointing at proxyHost:publicPort (client-side RDP).
// v2.478(감사 S8): 권한·소유자·scope 검사 없이 .rdp(중계 주소:포트)를 발급하던 경로. WS 게이트웨이와
// 같은 규칙(mappingAccessIssue 와 동일: 소유자 없는 매핑=admin 전용, 대상 호스트 scope)을 적용하고
// 위반은 404 로 존재를 숨긴다(조회 범위 밖 = 404 규약).
remoteRouter.get('/rdp/:id', requirePerm('remote.access'), (req, res) => {
  const m = getMapping(req.params.id);
  if (!m || m.protocol !== 'rdp') return res.status(404).end();
  if (scopedAdminMappingIssue(req.user, m)) return res.status(404).end(); // v2.606 AUTHZ2606-03
  if (req.user?.role !== 'admin') {
    if (m.owner !== req.user?.username) return res.status(404).end();
    // v2.770(점검 R5-E5-1): (vcenterId, targetHost) 쌍 + 매핑의 중계 — WS mappingAccessIssue 와 같은 판정.
    if (mappingTargetScopeIssue(store.get(), scopedVcenterIds(req.user, store.get()), m, { proxyIdOf })) return res.status(404).end();
  }
  // 보안 잔여 11-27 M1(반증 1회차 R-1 후속): 철거 보류 매핑은 지운 것과 같다 — 게이트웨이(mappingAccessIssue)처럼 아직 열린 공개 포트를 가리키는 .rdp 도 주지 않는다
  if (m.status === TEARDOWN_PENDING) return res.status(409).json({ ok: false, code: TEARDOWN_PENDING, reason: TEARDOWN_PENDING_TEXT });
  // 76회차 F3: 매핑의 중계가 지워졌으면 .rdp 를 만들지 않는다 — 기본 프록시 + 같은 공개 포트는 다른 매핑의 대상이다(게이트웨이와 같은 판정).
  const via = mappingProxyOf(m);
  if (!via) return res.status(409).json({ ok: false, reason: MAPPING_PROXY_GONE_TEXT });
  const proxyHost = via.proxyHost;
  const host = proxyHost || m.targetHost;
  const port = proxyHost ? m.publicPort : m.targetPort;
  const rdp = [
    `full address:s:${host}:${port}`,
    'prompt for credentials:i:1',
    'administrative session:i:0',
    'screen mode id:i:2',
    'redirectclipboard:i:1',
    `gatewayhostname:s:`,
  ].join('\r\n') + '\r\n';
  res.setHeader('Content-Type', 'application/x-rdp');
  res.setHeader('Content-Disposition', `attachment; filename="${m.name.replace(/[^\w.-]/g, '_')}.rdp"`);
  res.send(rdp);
});
