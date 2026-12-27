/**
 * keyvault/adapters/vm.js — VM(게스트 OS)의 대상과 쓰이는 계정. 모양은 common.js · 설계 docs/design/key-vault/README.md §11.
 *
 *  · **대상** = 인벤토리 스냅숏의 VM(템플릿 · vCLS 제외). OS 판정은 게스트 계정을 쓰는 다른 도구와 같은 식이다(pwrotate/credsync.js · ossec/runner.js — guestOS 에 windows 가 있으면 Windows).
 *    guestOS 를 모르는 VM 은 그 도구들이 Linux 로 붙으므로 여기서도 VM Linux 에 두고 ‘게스트 OS 모름’ 이라고 말한다.
 *  · **무엇이 쓰이는가**는 gpu/settings.js resolveVmCreds + acctGate.js guestCredsOf 가 정한다(VM 전용 → vCenter 공용 · Windows VM 에 Linux 공용 계정은 쓰지 않는다) — 순서를 여기서 흉내 내지 않는다.
 *  · **저장처가 둘이다**: 중앙 설정(gpu-guest.json)과 엣지별 배포 사본(central-agent-gpu-guest.json — 엣지가 받아 자기 설정에 덮는다).
 *      쓰이는 값 — 중앙이 직접 수집하는 vCenter 는 중앙 설정, 엣지가 수집하는 vCenter 는 그 엣지의 사본(사본이 그 vCenter 를 담고 있을 때만 — 없으면 그 엣지 포탈이 정한다 = ‘엣지에서 정함’).
 *      저장 — 쓰이는 저장처와(엣지가 수집하면) 중앙 설정에만. **지금 그 vCenter 를 맡지 않은 엣지의 사본에는 새 비밀번호를 보내지 않는다** — 남아 있다는 것만 말한다. 지우기는 모든 사본에서. 엣지 사본이나 사본 안의 vCenter 를 새로 만들지는 않는다
 *      (사본의 수집 켜짐 · 주기 · VM 계정 목록이 통째로 엣지에 내려가 엣지의 설정을 끄고 지운다 — gpu/settings.js mergePulledGpuGuestSettings).
 *  · **확인 로그인**은 지금 있는 길 그대로다: 주문형 vCenter 로그인(dsBrowse.js) → 포탈 전체 계정 장부의 수동 실행(guest/acctManual.js) → ValidateCredentialsInGuest 한 번(게스트에 아무것도 실행하지 않는다).
 *  · 못 읽은 저장처를 쓰는 VM 은 ‘모름’ 이다. 응답 · 콘솔 · 오류 문구에 비밀이 없다(저장소 객체를 펼쳐 싣지 않는다).
 *  · 게스트 조사 작업(guest-scans.json)이 작업마다 따로 갖는 계정은 다루지 않는다 — 대상을 열면 그 사실을 말한다.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config, loadVcenterConfig } from '../../config.js';
import { store } from '../../store.js';
import { datacenterOfVcenter } from '../../datacenter/store.js';
import { loadGpuGuestSettings, guestSettingsUndoPoint, saveGpuGuestSettings, resolveVmCreds } from '../../gpu/settings.js';
import { listAssignedGpuGuestAgents, getAssignedGpuGuest, setAssignedGpuGuest, assignedGpuGuestUndoPoint, gpuGuestConfigLoadError } from '../../central/agentGpuGuestConfig.js';
import { VimSoapClient, validateGuestCreds, guestManagerRefs, guestErrorKind, guestLogonAccepted } from '../../gpu/guestops.js';
import { gpuAuthGuard, guestAccountStopDev, isGpuAuthError } from '../../gpu/sshCollect.js';
import { isSystemVm, guestCredsOf, vmStopOf, peekAcctStop, acctStopKind } from '../../ossec/acctGate.js';
import { createManualAcctRun, cfgOrInput, sharedCredsOf, manualBlockedText } from '../../guest/acctManual.js';
import { onDemandLogin } from '../../vcenter/dsBrowse.js';
import { vcSkipOf, vcAuthStopOf } from '../../vcenter/authStopGate.js';
import { morefOf } from '../../vcenter/registry.js';
import { flushGuestCopies } from '../../pwrotate/credsync.js';
import { isSealed, SEALED_INPUT_REASON } from '../../security/secretVault.js';
import { listSettingsLoadErrors } from '../../util/settingsLoadError.js';
import { createYielder } from '../../util/timeSlice.js';
import { passwordInput, nameInput, secretGiven, sameUser, failedLogin } from '../ops.js';
import { fileSealRefusal } from '../own.js';
import { refOf, SIG, IDENT, identOf, reachOf, OTHERS_WAIT, HELD_BACK } from './common.js';
import { isWithheld, secretLog, sendGate } from '../../util/sendGuard.js';
import { neverSent } from '../../util/notSent.js';
import { attemptKey } from '../attemptKey.js';
import { credSig } from '../accounts.js';
import { SEEN, markOf } from '../seen.js';

export const family = 'vm';
export const kinds = Object.freeze(['vm-linux', 'vm-windows']);

const t = (v, max = 256) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max).trim();
const lc = (v) => t(v).toLowerCase();
const no = (code, reason, status = 409, extra = {}) => ({ ok: false, code, reason, status, ...extra });
const say = (...xs) => xs.filter(Boolean).join(' · ');
const NONE = Object.freeze({ level: '', who: '', acct: '', auth: '', keyName: '', features: null, lastOkAt: 0, setAt: null, why: '' });
const CANDIDATES_MAX = 50;

/* ── 대상 ────────────────────────────────────────────────────── */

const isWin = (v) => /windows/i.test(String(v?.guestOS || '').slice(0, 200));
const osUnknown = (v) => { const s = lc(v?.guestOS); return !s || s === 'unknown'; };
const isTarget = (v) => !!v?.id && v.template !== true && !isSystemVm(v);
const kindOfWin = (win) => (win ? 'vm-windows' : 'vm-linux');
const groupIdOf = (vcId, win) => `${vcId}|${win ? 'win' : 'linux'}`;
const parseGroup = (id) => { const s = String(id ?? ''); const m = s.endsWith('|linux') ? 'linux' : s.endsWith('|win') ? 'win' : ''; return m ? { vcId: s.slice(0, -(m.length + 1)), win: m === 'win' } : null; };
const ownAcct = (vmId) => `vmown:${vmId}`;   // ‘own:’ 으로 시작하면 화면이 베어메탈 사용 기록에서 찾는다(view.js idleCount) — 다른 머리말을 쓴다
const sharedAcct = (vcId, win) => `gpuvc:${groupIdOf(vcId, win)}`;
const OS_UNKNOWN = '게스트 OS 모름(Linux 로 보고 붙습니다)';
const LINUX_ONLY = 'Windows VM 에는 Linux 공용 계정을 쓰지 않습니다';
const EMPTY_PW = '저장된 비밀번호가 비어 있습니다(넣은 적이 없거나 풀지 못했습니다)';
const NO_PW_ACCT = '비밀번호 없는 계정';
const SCAN_NOTE = '게스트 조사 작업이 따로 가진 계정은 여기 보이지 않습니다.';

/* ── 저장처 둘 읽기 ──────────────────────────────────────────── */

const LOCAL_FILE = 'gpu-guest.json'; const COPY_FILE = 'central-agent-gpu-guest.json';
const MEMO_MS = 3_000;
let _memo = null; let _memoTimer = null;
const forget = () => { _memo = null; if (_memoTimer) { clearTimeout(_memoTimer); _memoTimer = null; } };
const readText = (e, what) => ({ code: 'settings-unreadable', reason: `${what}을 읽지 못했습니다(${e?.readError ? '읽기 오류' : '손상'}).` });
/**
 * 중앙 설정 — 부를 때마다 파일 전체를 읽고 복호하므로(VM 전용 계정 수에 비례) 파일이 그대로면 잠깐 함께 쓴다. 오류도 두 번 읽지 않고 방금 읽은 결과의 표지로 안다.
 * @returns {{settings: object|null, err: null|{code:string, reason:string}}}
 */
function readLocal(fresh) {
  let key = null;
  try { const st = fs.statSync(path.join(config.configDir, LOCAL_FILE)); key = `${st.ino}:${st.mtimeMs}:${st.size}`; } catch (e) { key = e?.code === 'ENOENT' ? 'none' : null; }
  if (!fresh && key && _memo?.key === key) return _memo.value;
  const settings = loadGpuGuestSettings();
  const e = listSettingsLoadErrors().find((x) => x.file === LOCAL_FILE);
  if (e) { forget(); return { settings: null, err: readText(e, '게스트 계정 설정(gpu-guest.json)') }; }
  const value = { settings, err: null };
  if (key) { forget(); _memo = { key, value }; _memoTimer = setTimeout(forget, MEMO_MS); _memoTimer.unref?.(); }   // 평문 계정을 오래 들고 있지 않는다
  return value;
}
/** 엣지 배포 사본 — vCenter 마다 그것을 담은 사본. @returns {{byVc: Map<string, {agent:string, settings:object}[]>, err: null|object}} */
function readCopies() {
  const e = gpuGuestConfigLoadError(); const byVc = new Map();
  if (e) return { byVc, err: readText(e, '엣지 배포 계정(central-agent-gpu-guest.json)') };
  for (const { agent } of listAssignedGpuGuestAgents()) {
    const settings = getAssignedGpuGuest(agent);
    for (const vcId of Object.keys(settings?.vcenters || {})) { if (!settings.vcenters[vcId]) continue; const xs = byVc.get(vcId); if (xs) xs.push({ agent, settings }); else byVc.set(vcId, [{ agent, settings }]); }
  }
  return { byVc, err: null };
}

/** 못 읽음 — 두 저장처를 모두 못 읽었거나 아직 인벤토리가 없다(0대가 아니다). 한쪽만 못 읽으면 그 저장처를 쓰는 VM 만 ‘모름’ 이다. */
export function loadError() {
  if (store.beforeFirstCollection()) return { code: 'inventory-pending', reason: '첫 수집이 끝나지 않아 VM 목록이 아직 없습니다.' };
  if (!gpuGuestConfigLoadError()) return null;
  const { err } = readLocal(false);
  return err ? { code: 'settings-unreadable', reason: '게스트 계정 설정(gpu-guest.json)과 엣지 배포 계정(central-agent-gpu-guest.json)을 모두 읽지 못했습니다.' } : null;
}

/* ── 한 번 만들 때 쓰는 것(vCenter 마다 한 번만 판정) ─────────── */

const BAD_STATUS = new Set(['unreachable', 'maintenance', 'pending', 'disabled']);
function ctxOf({ fresh = false } = {}) {
  const snap = store.get() || {}; const local = readLocal(fresh); const copies = readCopies();
  let reg = new Map(); let regOk = false;
  try { const r = loadVcenterConfig(); regOk = !(r.readError && !r.file); reg = new Map((r.vcenters || []).filter((v) => v?.id).map((v) => [String(v.id), v])); } catch { regOk = false; }
  const seen = new Map((snap.vcenters || []).filter((v) => v?.id).map((v) => [String(v.id), v]));
  const vcs = new Map();
  /** vCenter 하나 — 누가 수집하고, 어느 저장처의 값이 쓰이고, 이 포탈이 직접 붙을 수 있는가. */
  const vcOf = (id) => {
    const key = String(id ?? ''); const had = vcs.get(key); if (had) return had;
    const s = seen.get(key) || null; const r = reg.get(key) || null;
    const site = r ? r.collectMode === 'site' : s?.collectSource === 'site';
    const agent = site ? t(s?.collectedBy, 128) || t(r?.remoteAgent, 128) : ''; const held = copies.byVc.get(key) || [];
    let eff = null; let issue = ''; let issueText = '';
    if (!site) { if (local.err) { issue = 'unreadable'; issueText = local.err.reason; } else eff = { kind: 'local', agent: '', settings: local.settings }; }
    else if (copies.err) { issue = 'unreadable'; issueText = copies.err.reason; }
    else {
      const mine = agent ? held.find((h) => lc(h.agent) === lc(agent)) : held.length === 1 ? held[0] : null;
      if (mine) eff = { kind: 'edge', agent: mine.agent, settings: mine.settings };
      else if (!agent && held.length > 1) { issue = 'ambiguous'; issueText = '이 vCenter 를 수집하는 엣지를 알 수 없습니다(배포 사본이 여럿)'; }
      else { issue = 'edge'; issueText = '그 엣지 포탈이 자기 계정으로 붙습니다'; }
    }
    const vc = { id: key, name: t(s?.name || r?.name, 256) || key, site, agent: agent || eff?.agent || '', reg: r, held, eff, issue, issueText, corp: datacenterOfVcenter(key) || '', trusted: !!s && !BAD_STATUS.has(s.status) && s.stale !== true, off: s?.status === 'disabled' || r?.enabled === false };
    const b = blockOf(vc, { snap, s, regOk }); vc.block = b.why; vc.later = b.later; vcs.set(key, vc);
    return vc;
  };
  for (const id of seen.keys()) vcOf(id);
  return { snap, local, copies, vcOf, vcs, regOk, regIds: [...reg.keys()], stops: new Map() };
}
/** 이 포탈이 그 vCenter 의 게스트에 직접 붙을 수 없는 까닭(없으면 '') — later 면 지금만 그렇다(닿으면 다시 붙어 볼 수 있다). */
function blockOf(vc, { snap, s, regOk }) {
  const never = (why) => ({ why, later: false }); const later = (why) => ({ why, later: true });
  if (snap.source === 'mock') return never('데모 데이터라 접속하지 않습니다');
  if (vc.site) return never('엣지가 수집하는 vCenter 라 이 포탈이 직접 붙지 않습니다');
  if (!vc.reg) return regOk ? never('등록된 vCenter 가 아닙니다') : later('vCenter 등록부를 읽지 못했습니다');
  const skip = vcSkipOf(vc.reg); if (skip) return { why: skip.reason, later: skip.skipReason === 'maintenance' };
  if (vcAuthStopOf(vc.reg)) return later('vCenter 로그인이 멈춰 있습니다(vCenter 계정부터 확인하세요)');   // 덤으로 하는 로그인이라 vCenter 정지를 넘지 않는다(잠금)
  if (!s || s.status === 'unreachable') return later('지금 vCenter 에 닿지 않습니다');
  return never('');
}
/** 그 VM 에 직접 확인할 수 없는 까닭(없으면 '')과 지금만 그런가 — Row.reach · 저장 전 확인 · 접속 시험이 함께 쓴다. 꺼진 VM 은 언제 켜질지 이 포탈이 모른다(기다리지 않는다). */
function blockAt(vc, v) {
  if (vc.block) return { why: vc.block, later: vc.later };
  if (v.powerState !== 'POWERED_ON') return v.powerState ? { why: '꺼진 VM 입니다', later: false } : { why: 'VM 전원 상태를 모릅니다', later: true };
  return { why: v.toolsStatus === 'RUNNING' ? '' : 'VMware Tools 가 돌지 않습니다', later: false };
}
const testBlock = (vc, v) => blockAt(vc, v).why;

/* ── 쓰이는 계정과 상태 ──────────────────────────────────────── */

const credsIn = (settings, vc, v, win) => { const raw = resolveVmCreds(settings, vc.id, v.id, win); return { raw, creds: guestCredsOf(raw, win) }; };
/** 이 VM 에 지금 쓰이는 계정(비밀 포함 — 이 파일 밖으로 내보내지 않는다). */
function useOf(vc, v) {
  const win = isWin(v); if (!vc.eff) return { win, raw: null, creds: null, own: false, bare: false };
  const { raw, creds } = credsIn(vc.eff.settings, vc, v, win); const own = creds?.source === 'vm';
  return { win, raw, creds, own, bare: own && vc.eff.settings.vcenters[vc.id].vms[v.id].passwordless === true };
}
/** vCenter 공용 계정 칸 하나(그 OS 쪽 · 없으면 null). */
const sharedIn = (settings, vc, win) => sharedCredsOf(settings?.vcenters?.[vc.id] || null, win).creds;

/* 키볼트에서 확인한 로그인 — 저장소에는 ‘언제 통했나’ 가 없으므로 이 프로세스의 메모리에만 둔다(재시작하면 다시 ‘미확인’). 값은 일회용 열쇠로 만든 지문뿐이다. */
const FP_KEY = crypto.randomBytes(32); const PROVED_MAX = 20_000; const proved = new Map();
const fpOf = (c) => crypto.createHmac('sha256', FP_KEY).update(`${c.username}\u0000${c.password}`).digest('base64');
function prove(key, creds, on = '') { proved.delete(key); proved.set(key, { fp: fpOf(creds), at: Date.now(), on }); if (proved.size > PROVED_MAX) proved.delete(proved.keys().next().value); }
const provedAt = (key, creds) => { const p = proved.get(key); return p && p.fp === fpOf(creds) ? p : null; };
/** 시험 전용. */
export function _resetVmAdapterForTest() { proved.clear(); forget(); busy.clear(); }

const unreadStop = { state: 'unknown', why: '정지 기록 파일을 읽지 못했습니다' };
const stopLine = (rec) => (rec.unread === true || rec.attempts === 0 ? unreadStop
  : { state: 'stopped', why: acctStopKind(rec) === 'account' ? '이 계정이 여러 VM 에서 거부돼 멈췄습니다' : '이 vCenter 에서 이 계정이 이어서 거부돼 멈췄습니다', stoppedAt: Number(rec.at) || null });
/** 계정 단위 정지(그 vCenter · 그 계정) — 공용 계정은 vCenter 마다 한 번만 본다(보기만 — 기록을 풀지 않는다). */
function acctStop(ctx, vc, creds) {
  const key = creds.source === 'vm' ? '' : `${vc.id}\n${creds.source}`;
  if (key && ctx.stops.has(key)) return ctx.stops.get(key);
  const rec = peekAcctStop(gpuAuthGuard, guestAccountStopDev, vc.id, creds); const out = rec ? stopLine(rec) : null;
  if (key) ctx.stops.set(key, out);
  return out;
}
const vmDev = (vc, v, creds) => ({ id: `vm|${vc.id}|${v.id}`, username: creds.username, password: creds.password });
function stateOf(ctx, vc, v, u) {
  if (!u.creds.password && !u.bare) return { state: 'unknown', why: EMPTY_PW };
  if (!vc.site) {   // 엣지가 붙는 VM 의 정지 기록은 그 엣지에 있다 — 중앙 기록으로 말하지 않는다
    const a = acctStop(ctx, vc, u.creds); if (a) return a;
    const s = vmStopOf(gpuAuthGuard, vmDev(vc, v, u.creds), { grant: false });
    if (s) return s.unread ? unreadStop : { state: 'rejected', why: '이 VM 이 로그인을 거부했습니다', stoppedAt: Number(s.rec.at) || null };
    const p = provedAt(v.id, u.creds); if (p) return { state: 'ok', lastOkAt: p.at };
  }
  return { state: 'unverified' };
}
/** 줄의 계정 칸. */
function lineOf(ctx, vc, v, u) {
  const os = osUnknown(v) ? OS_UNKNOWN : '';
  if (vc.issue) return { ...NONE, state: vc.issue === 'edge' ? 'edge' : 'unknown', why: say(vc.issueText, os) };
  if (!u.creds) return { ...NONE, state: 'none', why: say(u.raw ? LINUX_ONLY : '', os) };
  const st = stateOf(ctx, vc, v, u);
  return { ...NONE, level: u.own ? 'target' : 'group', who: u.creds.username, acct: u.own ? ownAcct(v.id) : sharedAcct(vc.id, u.win), auth: u.bare ? '' : 'password', ...st, why: say(st.why, u.bare ? NO_PW_ACCT : '', os) };
}
/** 화면이 본 것과 지금이 같은가 — VM · OS 갈래 · 누가 수집하는가 · 지금 쓰이는 계정(수준 · 이름). IP 는 넣지 않는다(DHCP 로 바뀌어도 같은 VM 이다). */
const expectOf = (vc, v, u) => [v.id, t(v.name), u.win ? 'windows' : 'linux', vc.site ? `edge:${lc(vc.agent)}` : 'direct', u.creds ? (u.own ? 'target' : 'group') : '', u.creds?.username || ''].join('|');
function rowOf(ctx, v) {
  const vc = ctx.vcOf(v.vcenterId); const u = useOf(vc, v); const base = kindOfWin(u.win); const b = blockAt(vc, v);
  return { ref: refOf(family, v.id), name: t(v.name) || String(v.id), addr: t(v.ipAddress || (Array.isArray(v.ipAddresses) ? v.ipAddresses[0] : ''), 64), os: osUnknown(v) ? '' : u.win ? 'windows' : 'linux', corp: vc.corp, groupId: groupIdOf(vc.id, u.win), group: vc.name, kind: base, base,
    edge: vc.site ? vc.agent || '담당 엣지 모름' : '', expectAddr: expectOf(vc, v, u), ...reachOf(!b.why, b.later), ...lineOf(ctx, vc, v, u), [SIG]: u.own ? credSig(credKey(u.creds)) : '', [IDENT]: identOf(v.id, t(v.name), u.win ? 'windows' : 'linux', vc.site ? `edge:${lc(vc.agent)}` : 'direct') };
}

/** only — 이 id 들만(가져오기의 대기 하나를 다시 볼 때 전 VM 의 줄을 만들지 않게). */
export async function rows({ only = null } = {}) {
  if (loadError()) return [];
  const ctx = ctxOf(); const pause = createYielder(); const out = [];
  for (const v of ctx.snap.vms || []) { if (only && !only.has(String(v?.id))) continue; if (isTarget(v)) out.push(rowOf(ctx, v)); await pause(); }
  return out;
}
/** 목록에 없는 VM 가운데 정말 없어진 것이 아니라 그 vCenter 의 목록을 받지 못한 것 — id → 까닭. 못 받은 것을 없어진 것으로 읽으면 기다리던 계정을 버린다(재현). */
export function missing(ids) {
  const out = new Map(); if (loadError()) return out; const ctx = ctxOf();
  for (const id of ids) { const vc = ctx.vcOf(String(id).slice(0, Math.max(0, String(id).lastIndexOf(':')))); if (vc.trusted || vc.off || (!vc.reg && ctx.regOk && !vc.site)) continue; out.set(String(id), `vCenter ‘${vc.name}’ 의 VM 목록을 아직 받지 못했습니다`); }
  return out;
}
/** 그 VM 에 지금 쓰이는 자격(전용이든 공용이든)의 열쇠 — attemptKey 라 비밀이 없다. */
export function storedKey(id) { if (loadError()) return null; const ctx = ctxOf(); const v = findVm(ctx, id); const u = v ? useOf(ctx.vcOf(v.vcenterId), v) : null; return u?.creds?.password ? attemptKey({ auth: 'password', username: u.creds.username, password: u.creds.password }) : null; }

/** VM 목록을 아직 받지 못한 vCenter — 그 법인의 VM 칸을 ‘대상 없음’ 으로 읽지 않게 한다. 수집을 꺼 둔 vCenter 는 사람이 뺀 것이라 말하지 않는다. */
export function gaps() {
  if (loadError()) return []; const ctx = ctxOf(); const n = new Map(); for (const v of ctx.snap.vms || []) { const k = String(v?.vcenterId); n.set(k, (n.get(k) || 0) + 1); }
  for (const id of ctx.regIds) ctx.vcOf(id);
  return [...ctx.vcs.values()].filter((vc) => !vc.off && !vc.trusted && !n.get(vc.id)).map((vc) => ({ corp: vc.corp, kinds: [...kinds], why: `vCenter ‘${vc.name}’ 의 VM 목록을 아직 받지 못했습니다` }));
}

/* ── 묶음(vCenter 공용 계정 — OS 마다 하나) ──────────────────── */

/** vCenter 마다 그 OS 쪽 VM. 인벤토리를 믿을 수 없는 vCenter 는 수를 말하지 않는다(credsync.js countable 과 같은 규칙 — 닿지 않음 · 점검 · 오래됨 · VM 0). */
function vmsIn(ctx, vcId, win) { const xs = []; let all = 0; for (const v of ctx.snap.vms || []) if (String(v.vcenterId) === vcId && isTarget(v)) { all += 1; if (isWin(v) === win) xs.push(v); } return { xs, countable: ctx.vcOf(vcId).trusted && all > 0 }; }
function countAll(ctx, win) { const n = new Map(); const all = new Map(); for (const v of ctx.snap.vms || []) if (isTarget(v)) { const k = String(v.vcenterId); all.set(k, (all.get(k) || 0) + 1); if (isWin(v) === win) n.set(k, (n.get(k) || 0) + 1); } return (vc) => (vc.trusted && all.get(vc.id) ? n.get(vc.id) || 0 : null); }
const mineOf = (ctx, corp) => [...ctx.vcs.values()].filter((vc) => vc.corp === corp);
const baseWin = (base) => (base === 'vm-windows' ? true : base === 'vm-linux' ? false : null);
function groupState(ctx, vc, win, creds) {
  if (!creds.password) return { state: 'unknown', why: EMPTY_PW };
  const a = vc.site ? null : acctStop(ctx, vc, creds); if (a) return a;
  const p = vc.site ? null : provedAt(groupIdOf(vc.id, win), creds);
  return p ? { state: 'ok', why: '', verifiedAt: p.at, verifiedOn: p.on } : { state: 'unverified', why: '' };
}
export function groups({ corp, base }) {
  const ctx = ctxOf(); const win = baseWin(base); const out = []; if (win === null) return out;
  for (const vc of mineOf(ctx, corp)) {
    if (vc.issue === 'unreadable') return null;
    const creds = vc.eff ? sharedIn(vc.eff.settings, vc, win) : null; if (!creds) continue;
    out.push({ groupId: groupIdOf(vc.id, win), group: vc.name, os: '', acct: sharedAcct(vc.id, win), who: creds.username, name: '', auth: 'password', keyName: '', features: null, setAt: null, edge: vc.site ? vc.agent : '', ...groupState(ctx, vc, win, creds), [SIG]: credSig(credKey(creds)), [SEEN]: markOf(credKey(creds)) });
  }
  return out;
}
export function groupChoices({ corp, base }) {
  const ctx = ctxOf(); const win = baseWin(base); const out = []; if (win === null) return out;
  const countOf = countAll(ctx, win);
  for (const vc of mineOf(ctx, corp)) {
    if (vc.issue === 'unreadable') return null;
    const creds = vc.eff ? sharedIn(vc.eff.settings, vc, win) : null; const targets = countOf(vc);
    const edge = !vc.site ? '' : vc.issue === 'edge' ? `엣지 ${vc.agent || '(담당 모름)'} 이 수집 — 배포 사본이 없어 그 엣지 포탈에서 정합니다` : vc.issue ? vc.issueText : `엣지 ${vc.agent} 이 수집 — 저장하면 다음 수신 때 반영됩니다`;
    out.push({ groupId: groupIdOf(vc.id, win), group: vc.name, who: creds?.username || '', has: !!creds, targets, note: say(edge, targets === null ? 'VM 수를 셀 수 없습니다(연결 안 됨 · 수집 전)' : '') });
  }
  return out;
}

/* ── 대상 하나 ───────────────────────────────────────────────── */

const findVm = (ctx, id) => { const key = String(id ?? '').slice(0, 512); return key ? (ctx.snap.vms || []).find((v) => String(v?.id) === key && isTarget(v)) || null : null; };
/** 같은 vCenter 를 담은 저장처들이 이 VM · 이 칸에 다른 값을 갖고 있는가 — 쓰이는 것은 하나다. */
function driftNote(ctx, vc, read) {
  if (!vc.eff) return vc.site && ctx.local.settings && read(ctx.local.settings) ? '중앙 설정에도 계정이 있지만 엣지가 수집하는 vCenter 라 쓰이지 않습니다.' : '';
  const now = credKey(read(vc.eff.settings)); const others = storesOf(ctx, vc).slice(1).filter((s) => credKey(read(s.settings)) !== now);
  const left = leftNote(leftOf(vc).filter((s) => read(s.settings)));
  return [others.length ? `저장처마다 값이 다릅니다 — 지금 쓰이는 것은 ${where(vc.eff)} 의 값이고, ${others.map(where).join(' · ')} 의 값은 다릅니다. 여기서 저장하면 같은 값으로 맞춥니다.` : '', left && `${left}.`].filter(Boolean).join(' ');
}
/** 대상 전용 자리의 서명(seen.js) — 쓰이는 저장처의 이 VM 칸. 없는 VM 은 null. */
const seenMark = (vc, v) => markOf(vc.eff ? credKey(ownIn(vc.eff.settings, vc, v)) : vc.issue);
export function seen(id) { const ctx = ctxOf(); const v = findVm(ctx, id); return v ? { ref: refOf(family, v.id), mark: seenMark(ctx.vcOf(v.vcenterId), v) } : null; }
export async function target(id) {
  const ctx = ctxOf(); const v = findVm(ctx, id); if (!v) return null;
  const vc = ctx.vcOf(v.vcenterId); const u = useOf(vc, v); const row = rowOf(ctx, v); const steps = [];
  const cell = (x) => ({ who: x.who, acct: x.acct, auth: x.auth, state: x.state, why: x.why });
  const dead = { who: '', use: vc.issue === 'edge' ? 'none' : 'issue', why: vc.issueText };
  if (vc.issue) steps.push({ n: 1, level: 'target', label: '', ...dead }, { n: 3, level: 'group', label: vc.name, ...dead });
  else {
    steps.push(u.own ? { n: 1, level: 'target', label: '', ...cell(row), use: 'used' } : { n: 1, level: 'target', label: '', who: '', use: 'none', why: '' });
    const sh = sharedIn(vc.eff.settings, vc, u.win);
    if (!sh) steps.push({ n: 3, level: 'group', label: vc.name, who: '', use: 'none', why: u.win && sharedIn(vc.eff.settings, vc, false) ? LINUX_ONLY : '' });
    else if (u.own) steps.push({ n: 3, level: 'group', label: vc.name, who: sh.username, acct: sharedAcct(vc.id, u.win), auth: 'password', state: '', use: 'hidden', why: '' });
    else steps.push({ n: 3, level: 'group', label: vc.name, ...cell(row), use: 'used' });
  }
  const pull = vc.eff?.kind === 'edge' ? `엣지 ${vc.eff.agent} 이 수집합니다 — 여기서 저장한 계정은 그 엣지가 다음에 설정을 받을 때 쓰입니다.` : '';
  return { ...row, approved: true, split: false, lines: [row], steps, auths: ['password'], [SEEN]: seenMark(vc, v), testWhy: testBlock(vc, v), note: [pull, driftNote(ctx, vc, (s) => credsIn(s, vc, v, u.win).creds), SCAN_NOTE].filter(Boolean).join(' ') };
}

/* ── 확인 로그인(한 번) ──────────────────────────────────────── */

const busy = new Set();
const ERROR_TEXT = Object.freeze({ 'guest-perm': '게스트 작업 권한이 없습니다(vCenter 계정 또는 게스트 안의 권한)', tools: 'VMware Tools 가 응답하지 않습니다', 'vc-session': 'vCenter 세션이 끊겼습니다', timeout: '제한 시간 안에 응답이 없었습니다', unsupported: '이 vCenter 는 게스트 계정 확인을 받지 않습니다', error: '게스트 계정을 확인하지 못했습니다' });
/** 게스트에 넘긴 뒤 답을 듣지 못한 것인가 — 붙은 뒤의 끊김 · vCenter 앞의 중계가 답한 것(오류 이름 없는 502 · 503 · 504 — vcenter/soapClient.js). vCenter 가 까닭을 말한 것 · 연결조차 서지 않은 것은 아니다. */
const isCut = (e) => !e?.fault && !e?.authFailed && !neverSent(e) && guestErrorKind(e) === 'error' && !/^SOAP (?!408|429|50[234])\d/.test(String(e?.message || '').slice(0, 40));
const isTimeout = (e) => e?.name === 'TimeoutError' || e?.name === 'AbortError' || /timeout|timed out/i.test(String(e?.message || '').slice(0, 300));
/**
 * 이 VM 에 이 계정으로 한 번 — 게스트에 아무것도 실행하지 않는다. 순서는 게스트 계정 추가(guest/accountService.js) · 게스트 테스트 라우트와 같다(포탈 전체 계정 장부 · 끊긴 계정은 식힘 안에 시도하지 않는다).
 *   VM 단위 정지 기록은 **지금 저장돼 쓰이는 계정일 때만** 쓰고 지운다(아직 저장하지 않은 계정이 주기 수집의 기록을 바꾸지 않게).
 * @returns {Promise<{ok:boolean, kind:string, reason:string}>} 원격 오류의 원문은 싣지 않는다
 */
async function loginOnce(vc, v, creds0, { cfg = null, maySend = null } = {}) {
  if (busy.has(v.id)) return { ok: false, kind: 'busy', reason: '이 VM 은 지금 확인하고 있습니다 — 잠시 뒤 다시 하세요' };
  busy.add(v.id); const { creds, isCfg } = cfgOrInput(cfg, creds0, { typed: true }); const c = new VimSoapClient(vc.reg); let run = null;
  try {
    try { await onDemandLogin(c, vc.reg); } catch (e) { return { ok: false, kind: 'vcenter', reason: e?.status === 409 ? 'vCenter 가 로그인을 거부했거나 멈춰 있습니다(vCenter 계정부터 확인하세요)' : `vCenter 에 로그인하지 못했습니다(${isTimeout(e) ? '제한 시간 초과' : '연결 실패'})` }; }
    const moref = morefOf(v.id, v.vcenterId); const managers = await guestManagerRefs(c);
    run = createManualAcctRun({ vcId: vc.id, session: c, managers, concurrency: 1, targets: [{ creds }] }).run;
    const g = run.gateOf(creds); run.manualProbation(vc.id, creds); const release = await run.acquire(g, vc.id);
    try {
      const bw = run.blockedWhy(g, vc.id, creds); if (bw) return { ok: false, kind: 'blocked', reason: manualBlockedText(bw) };
      const dev = vmDev(vc, v, creds); const gen0 = run.begin(g, vc.id, creds);
      const passed = () => { run.succeed(g, vc.id, gen0, creds, { vcId: vc.id, moref, creds, vmId: v.id }); if (isCfg) gpuAuthGuard.clearAuthStop(dev.id, { dev }); };
      const log = secretLog(); const gate = sendGate(maySend, { onSent: log.sent });
      try { await validateGuestCreds(c, moref, creds, { authManager: managers?.authManager || null, onAsk: () => gate.ask() }); passed(); return { ok: true, kind: 'ok', reason: '' }; }
      catch (e) {
        if (isWithheld(e)) return { ok: false, kind: 'withheld', withheld: true, reason: e.message };
        if (isGpuAuthError(e)) { if (isCfg) gpuAuthGuard.markAuthStopped(dev.id, dev, '게스트 로그인 실패 — 계정/비밀번호 확인'); await run.reject(g, vc.id, '게스트 로그인 실패', v.id); return { ok: false, kind: 'auth', reason: 'VM 이 로그인을 거부했습니다(계정 이름 · 비밀번호를 확인하세요)' }; }
        if (guestLogonAccepted(e)) passed();
        const kind = e?.unsupported ? 'unsupported' : isTimeout(e) ? 'timeout' : guestErrorKind(e); return { ok: false, kind, reason: ERROR_TEXT[kind] || ERROR_TEXT.error, ...(kind === 'timeout' || isCut(e) ? log.mark() : {}) };   // 게스트에 넘긴 뒤 답이 없다(시한 · 끊김) — 거부였을 수 있다
      } finally { try { await run.end(g, vc.id); } catch (e) { console.warn(`[키볼트] 게스트 계정 상태를 정리하지 못했습니다: ${String(e?.code || e?.name || 'Error').slice(0, 60)}`); } }
    } finally { release(); }
  } catch (e) { return { ok: false, kind: 'error', reason: isTimeout(e) ? ERROR_TEXT.timeout : ERROR_TEXT.error }; }
  finally { try { run?.close(); } catch { /* 장부에서 떨어지기만 한다 */ } await c.logout().catch(() => {}); busy.delete(v.id); }
}
/** 확인에 성공한 자격을 기억한다 — 이 VM · (공용 계정이면) 그 묶음. */
const noteProved = (vc, v, win, creds, shared) => { prove(v.id, creds); if (shared) prove(groupIdOf(vc.id, win), creds, t(v.name)); };

export async function test(id, { by = '', maySend = null } = {}) {
  void by; const le = loadError(); if (le) return no(le.code, le.reason, 503);
  const ctx = ctxOf({ fresh: true }); const v = findVm(ctx, id); if (!v) return no('not-found', 'VM 을 찾을 수 없습니다.', 404);
  const vc = ctx.vcOf(v.vcenterId); if (vc.issue === 'unreadable') return no('settings-unreadable', vc.issueText, 503);
  const block = blockAt(vc, v); if (block.why) return no('cannot-verify', `${block.why} — 접속을 확인할 수 없습니다.`, 409, block.later ? { later: true } : {});
  const u = useOf(vc, v); if (!u.creds) return no('no-account', u.raw ? `${LINUX_ONLY} — 이 VM 에 쓰이는 계정이 없습니다.` : '이 VM 에 쓰이는 계정이 없습니다.');
  if (!u.creds.password && !u.bare) return no('cannot-verify', `${EMPTY_PW} — 비밀번호를 다시 넣으세요.`);
  const r = await loginOnce(vc, v, u.creds, { cfg: u.creds, maySend }); if (r.withheld) return r; if (r.ok) noteProved(vc, v, u.win, u.creds, !u.own);
  return { ok: r.ok, kind: r.kind, reason: r.reason, account: u.creds.username, who: u.creds.username, ...(r.passwordSent ? { passwordSent: true } : {}) };
}

/* ── 저장 ────────────────────────────────────────────────────── */

const credKey = (c) => (c?.username ? JSON.stringify([c.username, c.password || '', c.passwordless === true]) : '');
const where = (s) => (s.kind === 'local' ? '중앙' : `엣지 ${s.agent}`);
const labelOf = (s) => (s.kind === 'local' ? '중앙' : `엣지 ${s.agent}(다음 수신 때 반영)`);
/** 이 vCenter 의 계정을 적을 저장처 — 쓰이는 곳이 먼저, 그다음 중앙 설정. 지금 맡지 않은 엣지의 사본(leftOf)은 지울 때만 든다. 직접 수집이면 중앙에는 아직 없어도 적는다(그 도구의 저장 규칙 — 새 항목의 수집은 꺼진 채). */
function storesOf(ctx, vc) {
  if (!vc.eff) return [];
  const out = [{ kind: vc.eff.kind, agent: vc.eff.agent, settings: vc.eff.settings }];
  if (vc.site && ctx.local.settings?.vcenters?.[vc.id]) out.push({ kind: 'local', agent: '', settings: ctx.local.settings });
  return out;
}
/** 지금 이 vCenter 를 맡지 않은 엣지의 배포 사본 — 담당을 옮긴 뒤 지우지 않은 것이다. */
const leftOf = (vc) => (vc.eff ? vc.held.filter((h) => !(vc.eff.kind === 'edge' && h.agent === vc.eff.agent)).map((h) => ({ kind: 'edge', agent: h.agent, settings: h.settings })) : []);
const leftNote = (left) => (left.length ? `${left.map(where).join(' · ')} 의 배포 사본에 이 vCenter 의 예전 계정이 남아 있습니다 — 지금 맡은 곳이 아니라 새 값을 보내지 않습니다(GPU 게스트 설정의 엣지 배포에서 지우세요)` : '');
const writeStore = (s, vcId, patch) => (s.kind === 'local' ? saveGpuGuestSettings({ vcenters: { [vcId]: patch } }) : setAssignedGpuGuest(s.agent, { vcenters: { [vcId]: patch } }));
/**
 * 저장처마다 한 번에 — 쓰이는 저장처에 못 쓰면 아무것도 바꾸지 않고 거절하고, 그 뒤의 저장처에 못 쓰면 숨기지 않고 말한다.
 *   엣지 사본의 저장 함수는 디스크에 쓰지 못해도 **메모리에는 새 값이 남는다**(재현 — ‘저장하지 않았다’ 고 답한 값이 엣지에 내려가고, 다시 저장하면 ‘이미 같다’ 로 읽힌다). 같은 함수로 예전 값을 되넣는다(undo — 저장처마다 자기 예전 값).
 */
function commit(vc, stores, patch, undo, tail) {
  const done = []; const failed = [];
  for (const s of stores) {
    try { writeStore(s, vc.id, patch); done.push(labelOf(s)); }
    catch (e) {
      if (s.kind === 'edge') for (const p of undo(s)) { try { writeStore(s, vc.id, p); } catch { /* 디스크는 여전히 못 쓴다 — 메모리는 되돌아온다 */ } }
      const code = String(e?.code || 'save-failed').slice(0, 60); console.warn(`[키볼트] 게스트 계정을 ${where(s)} 저장처에 쓰지 못했습니다: ${code}`);
      if (!done.length) { forget(); return code === 'settings-unreadable' ? no(code, `게스트 계정 저장처(${where(s)})를 읽지 못한 상태라 ${tail}`, 503) : no('save-failed', `게스트 계정 저장처(${where(s)})에 쓰지 못해 ${tail}`, Number(e?.status) >= 400 ? Number(e.status) : 500); }
      failed.push(where(s));
    }
  }
  forget();
  return { ok: true, stores: done, ...(failed.length ? { failedStores: failed, note: `${failed.join(' · ')} 에는 쓰지 못했습니다 — 저장처마다 값이 다릅니다. 다시 저장하세요.` } : {}) };
}
/** 그 저장처에 지금 키로 새 비밀번호를 적어도 되는가 — 판정은 own.js 하나다. 못 연 다른 비밀번호의 암호문은 저장이 지킨다(security/keepSealed.js). */
function sealBlock(stores, tail) {
  for (const [kind, name, what] of [['local', LOCAL_FILE, '게스트 계정 설정'], ['edge', COPY_FILE, '엣지 배포 계정']]) { if (!stores.some((s) => s.kind === kind)) continue; const r = fileSealRefusal(name, what); if (r) return no(r.code, `${r.reason} ${tail}`, r.status); }
  return null;
}
/** 저장하기 전에 볼 것 — 두 저장처를 모두 읽을 수 있어야 하고(못 읽은 쪽에 그 vCenter 가 있는지 모른 채 한쪽만 고치지 않는다). 지금 키로 적어도 되는가는 sealBlock 이 저장할 때만 본다(지우기는 막지 않는다). */
function openForWrite(tail, dryRun) {
  const le = loadError(); if (le) return no(le.code, `${le.reason.replace(/\.$/, '')} — ${tail}`, 503);
  if (!dryRun) flushGuestCopies();   // 일괄 비밀번호 변경이 모아 둔 쓰기를 먼저 비운다 — 뒤늦게 써져 지금 넣는 값을 덮지 않게(credsync.js)
  const ctx = ctxOf({ fresh: true }); const err = ctx.local.err || ctx.copies.err;
  if (err) return no(err.code, `${err.reason.replace(/\.$/, '')} — ${tail}`, 503);
  return { ok: true, ctx };
}
const issueNo = (vc, tail) => (vc.issue === 'unreadable' ? no('settings-unreadable', `${vc.issueText.replace(/\.$/, '')} — ${tail}`, 503) : vc.issue === 'ambiguous' ? no('edge-unknown', `${vc.issueText} — ${tail}`)
  : no('edge-delegated', `엣지 ${vc.agent || '(담당 모름)'} 이 수집하는 vCenter 이고 이 포탈에 배포 사본이 없습니다 — 계정은 그 엣지 포탈에서 정합니다. ${tail}`));
const MOVED = '대상의 주소나 계정이 화면과 다릅니다 — 화면을 다시 읽으세요.';
const DOMAIN_TEXT = 'VM Windows 는 아직 도메인 계정을 받지 않습니다 — 그 VM 의 로컬 계정 이름을 넣으세요.';
/** 자격 칸 판정 — before 는 지금 저장된 같은 칸(없으면 null). @returns {{ok:true, username, password, changed}|object} 비밀이 들어 있다 — 응답에 싣지 않는다 */
function credInput(input, { win, before }) {
  const auth = t(input.auth, 16) || 'password'; if (auth !== 'password') return no('bad-auth', 'VM 게스트 계정은 비밀번호 방식만 받습니다.', 400);
  const typed = t(input.username); const same = !!before?.username && sameUser(typed, before.username, win ? 'windows' : 'linux'); let username = typed;
  if (same && typed === before.username) { if (t(input.domain)) return no('bad-domain', DOMAIN_TEXT, 400); }   // 이미 저장돼 쓰이는 이름은 모양을 다시 따지지 않는다(예전에 넣은 도메인 표기의 비밀번호만 바꿀 수 있게)
  else { const n = nameInput({ auth, os: win ? 'windows' : 'linux', username: input.username, domain: input.domain }); if (!n.ok) return win && (t(input.domain) || /[\\@]/.test(typed)) ? no(n.code, DOMAIN_TEXT, 400) : n; username = n.username; }
  const given = secretGiven(input.password);
  if (given) { if (isSealed(input.password)) return no('sealed-input', SEALED_INPUT_REASON, 400); const p = passwordInput(input.password, { username, family, ack: input.ackPassword }); if (!p.ok) return p; }
  else if (!same) return no('need-secret', '비밀번호를 넣으세요(계정 이름이 바뀌면 다시 넣어야 합니다).', 400);
  else if (!before.password) return no('need-secret', before.passwordless ? '지금은 비밀번호 없는 계정입니다 — 빈 비밀번호로는 저장하지 않습니다. 비밀번호를 넣으세요.' : `${EMPTY_PW} — 새 비밀번호를 넣으세요.`, 400);
  const password = given ? input.password : before.password;
  // 비밀번호를 넣었으면 언제나 바뀐 것으로 본다(iDRAC · 네트워크와 같게) — 저장된 값과 견주면 답(need-verify · 확인할 수 없음 · OTP 필요)이 맞음과 틀림에 따라 갈려, OTP 없이 저장된 비밀번호를 맞혀 볼 수 있다(반증 SECV-6 · SEC-2 재현)
  return { ok: true, username, password, changed: given || !before || before.username !== username || before.passwordless === true };
}
const ownIn = (settings, vc, v) => { const x = settings?.vcenters?.[vc.id]?.vms?.[v.id]; return x?.username ? { username: String(x.username), password: String(x.password || ''), passwordless: x.passwordless === true } : null; };
/** 되돌리기 — 먼저 비우고 예전 값을 넣는다(같은 이름에 빈 비밀번호를 주면 병합이 새 비밀번호를 이어받는다). undo 는 부르기 전의 값으로 만든다. */
const undoOwn = (vc, v, stores) => { const was = new Map(stores.map((s) => [s, ownIn(s.settings, vc, v)])); return (s) => { const b = was.get(s); return [{ vms: { [v.id]: null } }, ...(b ? [{ vms: { [v.id]: b.passwordless ? { username: b.username, passwordless: true } : { username: b.username, password: b.password } } }] : [])]; }; };
const undoShared = (vc, win, stores) => { const was = new Map(stores.map((s) => [s, sharedIn(s.settings, vc, win)])); return (s) => { const b = was.get(s); return [slot(win, ''), ...(b ? [slot(win, b.username, b.password)] : [])]; }; };
const storeNote = (stores) => { const e = stores.filter((s) => s.kind === 'edge'); return e.length ? `${e.map(where).join(' · ')} 의 배포 사본에${e.length < stores.length ? '도 같은 값을' : ''} 적습니다(다음 수신 때 반영)` : ''; };

/** 대상 하나를 바꾸기 전 — 있는가 · 여기서 정하는가 · 화면이 본 그대로인가. */
function openTarget(id, expectAddr, tail, dryRun) { const w = openForWrite(tail, dryRun); return w.ok ? targetIn(w.ctx, findVm(w.ctx, id), expectAddr, tail) : w; }
function targetIn(ctx, v, expectAddr, tail) {
  if (!v) return no('not-found', 'VM 을 찾을 수 없습니다.', 404);
  const vc = ctx.vcOf(v.vcenterId); if (vc.issue) return issueNo(vc, tail);
  const u = useOf(vc, v); if (typeof expectAddr !== 'string' || expectAddr !== expectOf(vc, v, u)) return no('moved', MOVED);
  return { ok: true, ctx, v, vc, u, before: ownIn(vc.eff.settings, vc, v), stores: storesOf(ctx, vc), left: leftOf(vc).filter((x) => ownIn(x.settings, vc, v)) };
}
/**
 * VM 전용 계정 저장. verify !== false 면 자격이 바뀔 때 저장 전에 그 VM 에 한 번 로그인하고, 실패하면 저장하지 않는다. 직접 붙을 수 없는 VM 은 까닭을 말하고 거절한다(끄면 ‘미확인’ 으로 저장).
 */
export async function saveOwn({ id, expectAddr = null, input = {}, verify = true, by = '', dryRun = false, probe = false, still = () => null, maySend = null } = {}) {
  void by; const tail = '저장하지 않았습니다.'; const g = openTarget(id, expectAddr, tail, dryRun); if (!g.ok) return g;
  const c = credInput(input || {}, { win: g.u.win, before: g.before }); if (!c.ok) return c;
  const name = t(g.v.name) || g.v.id; const check = c.changed && verify !== false; const block = check ? testBlock(g.vc, g.v) : '';
  if (block) return no('cannot-verify', `${block} — 저장 전에 확인할 수 없습니다. 확인 없이 저장하려면 ‘한 대 먼저 확인’ 을 끄세요.`);
  const sb = c.changed ? sealBlock(g.stores, tail) : null; if (sb) return sb;
  const about = say(storeNote(g.stores), leftNote(g.left)); if (dryRun) return { ok: true, dry: true, effect: { uses: 1, ...(about ? { note: about } : {}) } };
  let verified = null; let at = g;
  if (check) {
    const r = await loginOnce(g.vc, g.v, { username: c.username, password: c.password }, { cfg: g.u.creds, maySend }); if (r.withheld) return { ...HELD_BACK };
    if (!r.ok) return no(r.kind === 'busy' ? 'busy' : 'verify-failed', `${name} 에 이 계정으로 확인하지 못해 저장하지 않았습니다 — ${r.reason}`, 409, { verified: failedLogin(name, r) });
    verified = { server: name, ok: true };
    at = openTarget(id, expectAddr, tail, false); if (!at.ok) return { ...at, verified };   // 확인하는 사이 VM 이 사라졌거나 누가 고쳤으면 덮지 않는다
    if (credKey(at.before) !== credKey(g.before)) return no('moved', '확인하는 사이 이 VM 의 계정이 바뀌었습니다 — 화면을 다시 읽으세요.', 409, { verified });
    if (probe) return { ok: true, probed: true, verified, seen: () => noteProved(at.vc, at.v, at.u.win, { username: c.username, password: c.password }, false) };
    const mv = still(); if (mv) return { ...mv, verified };
  }
  const want = credKey({ username: c.username, password: c.password }); const todo = at.stores.filter((s) => credKey(ownIn(s.settings, at.vc, at.v)) !== want);
  const w = todo.length ? commit(at.vc, todo, { vms: { [at.v.id]: { username: c.username, password: c.password } } }, undoOwn(at.vc, at.v, todo), tail) : { ok: true };
  if (!w.ok) return w;
  if (verified) noteProved(at.vc, at.v, at.u.win, { username: c.username, password: c.password }, false);
  return { ok: true, effect: { uses: 1, ...(about ? { note: about } : {}) }, stores: storeResult(at.stores, w), ...rest(w), ...(todo.length ? {} : { unchanged: true }), ...(verified ? { verified } : c.changed ? { unverified: true } : {}) };
}
/**
 * 여러 VM 을 한 번에(키볼트 가져오기) — 판정은 saveOwn 과 같은 함수이고(먼저 로그인하지 않는다), 저장처마다 **한 번만** 쓴다(VM 8,000대 설정의 저장 한 번이 0.2~0.5초라 행마다 쓰면 몇십 분이다).
 *   한 저장처에 못 쓰면 앞서 쓴 저장처를 되돌리고 거절한다 — 화면의 저장과 달리 ‘일부만’ 을 남기지 않는다(전부 넣거나 전부 안 넣거나).
 * @returns {{ok:true, judge:(it:{id,expectAddr,input}) => object, commit:(items:object[]) => object}|object}
 */
export function bulk({ dryRun = true } = {}) {
  const tail = '저장하지 않았습니다.'; const w = openForWrite(tail, dryRun); if (!w.ok) return w; const { ctx } = w; const byId = new Map(); const seals = new Map();
  for (const v of ctx.snap.vms || []) if (isTarget(v)) byId.set(String(v.id), v);
  const at = ({ id, expectAddr, input }) => {
    const g = targetIn(ctx, byId.get(String(id)), expectAddr, tail); if (!g.ok) return g;
    const c = credInput(input || {}, { win: g.u.win, before: g.before }); if (!c.ok) return c;
    const kinds = [...new Set(g.stores.map((s) => s.kind))].join(); if (!seals.has(kinds)) seals.set(kinds, sealBlock(g.stores, tail)); const sb = c.changed ? seals.get(kinds) : null; return sb || { ok: true, g, c };
  };
  return { ok: true, judge: (it) => { const j = at(it); return j.ok ? { ok: true, note: leftNote(j.g.left) } : j; }, commit: (items) => commitMany(items, at) };
}
function commitMany(items, at) {
  const todo = new Map();   // 저장처 → { s, put: {vcId: {vmId: 자격}} }
  for (const it of items) {
    const j = at(it); if (!j.ok) return { ...j, id: it.id }; const { g, c } = j; const want = credKey({ username: c.username, password: c.password });
    for (const s of g.stores) {
      if (credKey(ownIn(s.settings, g.vc, g.v)) === want) continue; const k = `${s.kind}|${s.agent}`; if (!todo.has(k)) todo.set(k, { s, put: {} });
      (todo.get(k).put[g.vc.id] ||= {})[g.v.id] = { username: c.username, password: c.password };
    }
  }
  const undos = [];
  /** 되돌리지 못한 저장처의 이름을 돌려준다(left) — 파일 바이트가 예전과 같으면 되돌린 것이다(util/fileUndo.js). */
  const undo = () => { let bad = ''; const left = []; for (const [name, f] of [...undos].reverse()) { try { f(); } catch (e) { bad = String(e?.code || e?.name || 'Error').slice(0, 40); left.push(name); } } forget(); return bad ? no('undo-failed', `게스트 계정 저장처를 되돌리지 못했습니다(${bad})`, 503, { left }) : { ok: true }; };
  let at0 = null;
  try {
    const has = (kind) => [...todo.values()].some((x) => x.s.kind === kind);
    if (has('local')) undos.push(['게스트 계정 설정(중앙)', guestSettingsUndoPoint()]); if (has('edge')) undos.push(['엣지 배포 계정', assignedGpuGuestUndoPoint()]);
    for (const { s, put } of todo.values()) { at0 = s; const patch = { vcenters: Object.fromEntries(Object.entries(put).map(([vc, vms]) => [vc, { vms }])) }; if (s.kind === 'local') saveGpuGuestSettings(patch); else setAssignedGpuGuest(s.agent, patch); }
  } catch (e) {
    const code = String(e?.code || 'save-failed').slice(0, 60); const at1 = at0 ? where(at0) : '읽기'; console.warn(`[키볼트] 게스트 계정을 ${at1} 저장처에 쓰지 못했습니다: ${code}`); const u = undo();
    return no(code === 'settings-unreadable' ? code : 'save-failed', `게스트 계정 저장처(${at1})에 쓰지 못${u.ok ? '해 저장하지 않았습니다' : '했습니다'}.`, 503, u.ok ? {} : { left: u.left });
  }
  forget(); return { ok: true, undo };
}
/** 이미 같은 값이던 저장처도 ‘같은 값을 담은 곳’ 이다 — 쓰지 못한 곳만 뺀다. */
const storeResult = (stores, w) => stores.filter((s) => !(w.failedStores || []).includes(where(s))).map(labelOf);
const rest = (w) => (w.failedStores ? { failedStores: w.failedStores, note: w.note } : {});

/** VM 전용 계정 지우기 — 그 뒤에는 vCenter 공용 계정을 쓴다(없으면 계정 없음). 담고 있는 저장처 모두에서 지운다. */
export async function removeOwn({ id, expectAddr = null, by = '', dryRun = false } = {}) {
  void by; const tail = '지우지 않았습니다.'; const g = openTarget(id, expectAddr, tail, dryRun); if (!g.ok) return g;
  if (!g.before) return no('no-own', '이 VM 에는 전용 계정이 없습니다.', 404);
  const next = sharedIn(g.vc.eff.settings, g.vc, g.u.win); const effect = { uses: 1, after: next ? 'group' : 'none', note: say(next ? `지우면 이 VM 은 vCenter 공용 계정(${next.username})으로 붙습니다` : '지우면 이 VM 에는 계정이 없습니다', g.left.length ? `${g.left.map(where).join(' · ')} 의 배포 사본에서도 지웁니다` : '') };
  if (dryRun) return { ok: true, dry: true, effect };
  const todo = [...g.stores, ...g.left].filter((s) => s.settings?.vcenters?.[g.vc.id]?.vms?.[g.v.id]); const w = commit(g.vc, todo, { vms: { [g.v.id]: null } }, undoOwn(g.vc, g.v, todo), tail); if (!w.ok) return w;
  proved.delete(g.v.id);
  return { ok: true, effect, stores: storeResult(todo, w), ...rest(w) };
}

/** 묶음 하나를 바꾸기 전. users — 이 공용 계정을 쓰게 될 VM(전용 계정이 없는 것) · uses 는 인벤토리를 믿을 수 있을 때만. */
function openGroup(groupId, base, tail, dryRun) {
  const w = openForWrite(tail, dryRun); if (!w.ok) return w; const { ctx } = w; const p = parseGroup(groupId); const win = base == null || base === '' ? p?.win : baseWin(base);
  if (!p || win !== p.win) return no('bad-group', '묶음(vCenter)을 고르세요.', 400);
  if (!ctx.vcs.has(p.vcId)) return no('not-found', 'vCenter 를 찾을 수 없습니다.', 404);
  const vc = ctx.vcOf(p.vcId); if (vc.issue) return issueNo(vc, tail);
  const { xs, countable } = vmsIn(ctx, vc.id, win); const users = xs.filter((v) => !ownIn(vc.eff.settings, vc, v)); const own = xs.length - users.length;
  return { ok: true, ctx, vc, win, users, uses: countable ? users.length : null, own, before: sharedIn(vc.eff.settings, vc, win), stores: storesOf(ctx, vc), left: leftOf(vc).filter((x) => sharedIn(x.settings, vc, win)) };
}
const slot = (win, username, password) => (win ? { winUsername: username, ...(password === undefined ? {} : { winPassword: password }) } : { username, ...(password === undefined ? {} : { password }) });
const byName = (a, b) => t(a.name).localeCompare(t(b.name), 'ko', { numeric: true });
/**
 * skip · wait — 가져오기만 넘긴다: skip = 다른 대기가 기다리는 대상(확인할 후보에서 뺀다) · wait = 확인할 길이 나중에 생기면 확인 없이 저장하지 않는다.
 * vCenter 공용 계정 저장(OS 마다 하나). 자격이 바뀌고 직접 붙을 수 있는 VM 이 있으면 그중 한 대(verifyId)에 먼저 로그인한다 — 고르지 않았으면 후보를 돌려준다. 하나도 없으면 까닭과 함께 ‘미확인’ 으로 저장한다.
 */
export async function saveGroup({ groupId, base = '', input = {}, verifyId = '', by = '', dryRun = false, still = () => null, maySend = null, skip = null, wait = false } = {}) {
  void by; const tail = '저장하지 않았습니다.'; const g = openGroup(groupId, base, tail, dryRun); if (!g.ok) return g;
  const c = credInput(input || {}, { win: g.win, before: g.before }); if (!c.ok) return c;
  const about = say(g.own ? `VM 전용 계정이 있는 ${g.own}대는 그대로 자기 계정을 씁니다` : '', storeNote(g.stores), leftNote(g.left)); const effect = { uses: g.uses, ...(about ? { note: about } : {}) };
  const sb = c.changed ? sealBlock(g.stores, tail) : null; if (sb) return sb;
  const near = c.changed ? g.users.filter((v) => !testBlock(g.vc, v)).sort(byName) : []; const able = near.filter((v) => !skip?.has(refOf(family, v.id))); let pick = null;
  if (wait && c.changed && !able.length) {
    if (near.length) return no('only-others', OTHERS_WAIT, 409, { effect });
    if (g.vc.later || (!g.vc.block && !g.vc.trusted) || g.users.some((v) => blockAt(g.vc, v).later)) return no('not-now', `${g.vc.block || 'VM 목록이나 전원 상태를 아직 받지 못했습니다'} — 닿으면 다시 시험하세요. 그때까지 이 계정은 쓰이지 않습니다.`, 409, { effect });
  }
  if (able.length) {
    pick = able.find((v) => refOf(family, v.id) === String(verifyId || '')) || null;
    if (!pick) return no('need-verify', verifyId ? '고른 VM 은 이 계정을 쓰지 않거나 지금 붙을 수 없습니다 — 아래에서 다시 고르세요.' : `이 계정을 쓰는 VM 한 대를 골라 먼저 로그인해 보세요(${g.vc.name}).`, 409, { candidates: able.slice(0, CANDIDATES_MAX).map((v) => ({ id: refOf(family, v.id), name: t(v.name) || String(v.id) })), effect });
  }
  const why = c.changed && !pick ? g.vc.block || (g.users.length ? '이 계정을 쓰는 VM 가운데 켜져 있고 VMware Tools 가 도는 것이 없습니다' : '지금 이 계정을 쓰는 VM 이 없습니다') : ''; const blind = why ? `확인하지 않고 저장했습니다 — ${why}.` : '';
  if (dryRun) return { ok: true, dry: true, effect, ...(why ? { unverified: true, note: `저장 전에 확인할 수 없습니다 — ${why}.` } : {}) };
  let verified = null; let at = g;
  if (pick) {
    const name = t(pick.name) || pick.id; const r = await loginOnce(g.vc, pick, { username: c.username, password: c.password }, { cfg: useOf(g.vc, pick).creds, maySend }); if (r.withheld) return { ...HELD_BACK };
    if (!r.ok) return no(r.kind === 'busy' ? 'busy' : 'verify-failed', `${name} 에 이 계정으로 확인하지 못해 저장하지 않았습니다 — ${r.reason}`, 409, { verified: failedLogin(name, r) });
    verified = { server: name, ok: true };
    at = openGroup(groupId, base, tail, false); if (!at.ok) return at;
    if (credKey(at.before) !== credKey(g.before)) return no('moved', '확인하는 사이 이 vCenter 의 공용 계정이 바뀌었습니다 — 화면을 다시 읽으세요.');
  }
  const mv = still(); if (mv) return { ...mv, ...(verified ? { verified } : {}) };
  const creds = { username: c.username, password: c.password }; const todo = at.stores.filter((s) => credKey(sharedIn(s.settings, at.vc, at.win)) !== credKey(creds));
  const w = todo.length ? commit(at.vc, todo, slot(at.win, c.username, c.password), undoShared(at.vc, at.win, todo), tail) : { ok: true }; if (!w.ok) return w;
  if (verified) noteProved(at.vc, pick, at.win, creds, true);
  return { ok: true, effect, stores: storeResult(at.stores, w), ...(todo.length ? {} : { unchanged: true }), ...(verified ? { verified } : c.changed ? { unverified: true } : {}), ...(blind || w.note ? { note: [blind, w.note].filter(Boolean).join(' ') } : {}), ...(w.failedStores ? { failedStores: w.failedStores } : {}) };
}
/** 그 vCenter 의 공용 계정이 모든 저장처에서 이 값 그대로인가(서버 안에서만 — targets.groupHolds). */
export function groupHolds({ groupId, base = '', input = {} } = {}) { const g = openGroup(groupId, base, '', true); const want = credKey({ username: t(input.username), password: input.password }); return g.ok && input.password && g.stores.length && g.stores.every((s) => credKey(sharedIn(s.settings, g.vc, g.win)) === want) ? { id: '' } : null; }
/** vCenter 공용 계정 지우기 — 이 계정을 쓰던 VM(losing)은 ‘계정 없음’ 이 된다. VM 전용 계정 · 다른 OS 의 공용 계정 · 수집 켜짐은 그대로다. */
export async function removeGroup({ groupId, base = '', by = '', dryRun = false } = {}) {
  void by; const tail = '지우지 않았습니다.'; const g = openGroup(groupId, base, tail, dryRun); if (!g.ok) return g;
  if (!g.before) return no('no-account', '이 vCenter 에는 그 공용 계정이 없습니다.', 404);
  const effect = { uses: 0, losing: g.uses, note: say(g.uses === null ? '이 계정을 쓰던 VM 수를 셀 수 없습니다' : `이 계정을 쓰던 VM ${g.uses}대가 ‘계정 없음’ 이 됩니다`, g.left.length ? `${g.left.map(where).join(' · ')} 의 배포 사본에서도 지웁니다` : '') };
  if (dryRun) return { ok: true, dry: true, effect };
  const todo = [...g.stores, ...g.left].filter((s) => sharedIn(s.settings, g.vc, g.win)); const w = commit(g.vc, todo, slot(g.win, ''), undoShared(g.vc, g.win, todo), tail); if (!w.ok) return w;
  proved.delete(groupIdOf(g.vc.id, g.win));
  return { ok: true, effect, stores: storeResult(todo, w), ...rest(w) };
}
