/**
 * pwrotate/exec.js — 묶음(≤10대) 하나를 **이 노드에서** 돈다. 중앙(직접 수집 법인)과 법인 엣지(agent/pwrotateWorker.js)가 같은 함수를 쓴다.
 *
 *  · 입력의 비밀(기존 후보 값 · 새 값)은 이 호출의 메모리에서만 쓴다 — 저장 · 로그 · 반환값에 싣지 않는다.
 *  · 대상마다 시한이 있다. 변경을 보낸 뒤 시한에 걸리면 '변경 보냄 · 결과 모름' 이다(미변경이라고 하지 않는다).
 *  · vCenter 접속은 묶음 안에서 vCenter 마다 하나를 돌려 쓰고 끝나면 로그아웃한다. 관리자가 끈 · 인증이 멈춘 vCenter 에는 로그인하지 않는다.
 *  · **대상 시한은 게스트 · ESXi 호출도 실제로 끊는다**(v3.94 — `sessionView`): 세션(쿠키)은 묶음이 하나를 돌려 쓰되, 대상마다 그 대상의 시한 신호에 묶인
 *    클라이언트를 내준다. 예전에는 묶음의 클라이언트가 대상 시한을 몰라, 시한이 지나도 남은 호출(건당 최대 30초)을 계속 보냈다(협조식).
 *  · 데모(mock)에서는 실제 접속을 하지 않는다(mock/demo/pwrotate.js 의 가짜 통로).
 */
import { runTarget, verifyTarget, sendLog, verifyResult } from './engine.js';
import { withDeadline } from '../util/deadline.js';
import { poolRun } from '../util/pool.js';
import { demoNow, noteTestChannels } from './demoMode.js';
import { TARGET_MS, BATCH_MAX } from './budget.js';

export { TARGET_MS, BATCH_MAX, batchBudgetMs } from './budget.js';

/** 입력 순서대로 결과를 담는다 — 풀 스캐폴드는 util/pool.js 하나(v2.575). fn 은 스스로 catch 한다. */
async function pool(items, n, fn) {
  const out = new Array(items.length);
  await poolRun(items, n, async (it, k) => { out[k] = await fn(it, k); });
  return out;
}

/**
 * 로그인된 클라이언트의 **세션을 함께 쓰는** 클라이언트 — 호출은 `signal`(대상 시한)에 묶인다. 새로 로그인하지 않는다(쿠키 · 서비스 참조를 원본에서 읽고 쓴다).
 * 정리 호출의 '로그아웃 전에 끝내기'(holdLogout)는 원본에 맡긴다 — 로그아웃은 원본이 한다. 이 클라이언트로 logout 을 부르지 말 것(묶음의 세션이 끊긴다).
 * @param {object} base 로그인된 VimSoapClient @param {AbortSignal} [signal] @param {Function} Client VimSoapClient
 */
export function sessionView(base, signal, Client) {
  if (!signal) return base;
  const v = new Client(base.vc, { signal });
  Object.defineProperty(v, 'cookie', { get: () => base.cookie, set: (x) => { base.cookie = x; }, enumerable: true, configurable: true });
  Object.defineProperty(v, 'sc', { get: () => base.sc, set: (x) => { base.sc = x; }, enumerable: true, configurable: true });
  v.holdLogout = (p) => base.holdLogout(p);
  v.logout = async () => {};
  return v;
}

let _testChannels = null;
/** 테스트 전용 — 통로 묶음을 만드는 함수를 바꿔 끼운다(null 이면 원래대로). */
export function _setChannelsForTest(fn) { _testChannels = fn; noteTestChannels(!!fn); }

/** 이 노드의 통로 묶음. */
async function localChannels(signal) {
  if (_testChannels) return _testChannels();
  if (demoNow()) { const { createDemoChannels } = await import('../mock/demo/pwrotate.js'); return createDemoChannels({ loadTargets: async (kind) => (await import('./targets.js')).loadTargets(kind) }); }
  const clients = new Map();   // vcenterId → Promise<{c, dlHostsOf}>
  const clientFor = async (vcenterId, targetSignal = null) => {
    const { VimSoapClient } = await import('../vcenter/soapClient.js');
    const got = await baseFor(vcenterId);
    return { ...got, c: sessionView(got.c, targetSignal, VimSoapClient) };
  };
  const baseFor = (vcenterId) => {
    const id = String(vcenterId || '');
    if (!clients.has(id)) clients.set(id, (async () => {
      const [{ loadVcenterConfig }, { VimSoapClient }, G, { store }] = await Promise.all([import('../config.js'), import('../vcenter/soapClient.js'), import('../vcenter/dsBrowse.js'), import('../store.js')]);
      const vc = (loadVcenterConfig().vcenters || []).find((v) => String(v.id) === id);
      if (!vc) throw new Error('이 노드에 그 vCenter 등록이 없습니다');
      const block = G.onDemandVcBlock(vc);
      if (block) throw G.onDemandBlockError(block);
      const c = new VimSoapClient(vc, { signal });
      try { await c.login(); } catch (e) { throw G.onDemandLoginError(vc, e); }
      const hosts = new Map(((store.get() || {}).hosts || []).filter((h) => String(h.vcenterId) === id).map((h) => [h.name, h]));
      return { c, dlHostsOf: (t) => { const h = hosts.get(t.esxHost); return h ? [h.mgmtIp, h.name].filter(Boolean) : []; } };
    })());
    return clients.get(id);
  };
  const [{ createSshChannel }, { createGuestChannel }, { createIdracChannel }, { createEsxiChannel }, { createWinrmChannel }] = await Promise.all([import('./chSsh.js'), import('./chGuest.js'), import('./chIdrac.js'), import('./chEsxi.js'), import('./chWinrm.js')]);
  const directLogin = async (t, account, password, sig, onAsk) => {
    const { VimSoapClient } = await import('../vcenter/soapClient.js');
    const c = new VimSoapClient({ id: `esxi-direct:${t.key}`, host: `https://${t.host}`, username: account, password, timeoutMs: 20_000 }, { signal: sig });
    await c.login({ onAsk });   // onAsk = 비밀번호를 싣기 직전 — 앞의 서비스 정보 조회에서 실패하면 부르지 않는다(시도로 세지 않는다)
    await c.logout({ timeoutMs: 5_000 }).catch(() => {});
  };
  return {
    ssh: createSshChannel(), winrm: createWinrmChannel(), guest: createGuestChannel({ clientFor }), idrac: createIdracChannel(), esxi: createEsxiChannel({ clientFor, directLogin }),
    async close() { for (const p of clients.values()) { try { const { c } = await p; await c.logout({ timeoutMs: 5_000 }); } catch { /* 로그인에 실패한 접속 */ } } clients.clear(); },
  };
}

/**
 * @param {{mode:'precheck'|'change'|'verify', targets:object[]}} batch
 * @param {{signal?:AbortSignal, onSent?:(key:string, account:string)=>any, onOpen?:(key:string)=>any, onClose?:(key:string, result:object)=>any, concurrency?:number, _channels?:object, pass?:string|null, periodic?:boolean}} [o] pass = 회차의 실행 한 번 표지(러너 background · 엣지 일꾼 args.pass — 19회차 R18-M1) · periodic = 주기 재검증(20회차 R20-L5)
 *   onOpen · onClose = 대상 하나를 시작하기 직전 · 끝낸 직후(앞의 것이 던지면 그 대상에는 접속하지 않는다)
 * @returns {Promise<object[]>} 대상별 결과(값 없음)
 */
export async function runBatch(batch, o = {}) {
  const mode = ['precheck', 'change', 'verify'].includes(batch?.mode) ? batch.mode : null;
  const targets = Array.isArray(batch?.targets) ? batch.targets.slice(0, BATCH_MAX) : [];
  if (!mode) return targets.map((t) => ({ key: t.key, state: 'failed', reason: 'internal' }));
  const chs = o._channels || await localChannels(o.signal); const { loginStart } = await import('../sshaccess/accountTrust.js');
  const one = async (t) => {
    const ch = chs[t.channel];
    if (!ch) return { ...(mode === 'verify' ? verifyResult(t, sendLog(t)) : {}), key: t.key, state: mode === 'verify' ? 'verify-pending' : 'excluded', reason: 'no-channel' };
    if (mode === 'verify') {
      const log = sendLog(t); let r;
      try { await o.onOpen?.(t.key); r = await withDeadline(TARGET_MS.verify, (signal) => verifyTarget(ch, t, { signal: o.signal ? AbortSignal.any([signal, o.signal]) : signal, log, loginNo: loginStart, pass: o.pass ?? null, periodic: o.periodic === true }), '대상 시한'); }
      catch { r = verifyResult(t, log); }   // 시한 · 예기치 못한 오류 — 그때까지의 판정과 무엇을 보냈는지는 남긴다
      await forgetRotated(mode, t, r);   // 17회차 R16-M2 ①(병합 — v3.130 이 검증 갈래를 따로 떼어 이 줄이 빠졌었다): 검증된 VM 계정도 옛 키 후보에서 뺀다
      try { await o.onClose?.(t.key, r); } catch { /* 못 지운 기록은 ‘보냈는데 확인하지 못함’ 으로 남는다(안전한 쪽) */ }
      return r;
    }
    const sent = []; const attempts = []; let unmarked = false;   // unmarked = '보냄' 을 원장에 적지 못해 보내지 않았다(DB 오류)
    let r;
    try {
      try { await o.onOpen?.(t.key); } catch (e) { unmarked = true; throw e; }
      r = await withDeadline(TARGET_MS[mode], async (signal) => {
        const sig = o.signal ? AbortSignal.any([signal, o.signal]) : signal;
        return runTarget(ch, t, mode, { signal: sig, attempts, loginNo: loginStart, pass: o.pass ?? null, periodic: o.periodic === true, onSent: async (account) => { try { await o.onSent?.(t.key, account); } catch (e) { unmarked = true; throw e; } sent.push(account); } });
      }, '대상 시한');
    } catch {
      // 시한 · 예기치 못한 오류 — 변경을 보낸 뒤면 '결과 모름', 그 전이면 닿지 못함(미변경)
      const reason = unmarked ? 'internal' : 'timeout';   // 포탈이 기록하지 못한 것을 서버의 시한 초과로 적지 않는다(v3.141)
      return sent.length ? { key: t.key, state: 'sent', reason, sentAccounts: sent, attempts } : { key: t.key, state: 'unreachable', reason, attempts };
    }
    await forgetRotated(mode, t, r);   // 대상 시한 밖에서(정리는 결과를 늦추지 않게 짧다 — 메모리 · 설정 기억 한 번)
    try { await o.onClose?.(t.key, r); } catch { /* 못 지운 기록은 ‘답을 받지 못함’ 으로 남는다(안전한 쪽) */ }
    return r;
  };
  /** 끊겨서 지우지 못한 값 파일(게스트 통로)이 남았는가 — 대상이 어떻게 끝났든 싣는다. */
  const withLeft = (t, r) => { const left = chs[t.channel]?.fileLeft?.(t); return typeof left === 'boolean' ? { ...r, fileLeft: left } : r; };
  try { return await pool(targets, Math.max(1, Math.min(8, Number(o.concurrency) || 4)), async (t) => withLeft(t, await one(t))); }
  finally { try { await chs.close?.(); } catch { /* 정리 실패는 결과에 영향 없음 */ } }
}

/**
 * 17회차(반증 R16-M2 ① — 메인 결정): 이 노드(중앙 · 법인 엣지)의 게스트 계정 장부에서, 값이 바뀐 것이 **검증된** VM 계정을 옛 키 확인 후보에서 뺀다
 * (credsync.forgetRotatedVm — 그 VM 의 저장 계정 키 + 이 묶음이 가진 그 계정의 옛 후보 값). 저장 계정 자동 갱신이 꺼져 있어도 · 엣지에서도 닿게 여기서 한다.
 * 결과 모름 · 검증 대기 · 확인 필요 · 되돌림은 보지 않는다(값이 바뀌었는지 모른다 — 맞는 후보를 버리지 않는다). 던지지 않는다 · 값은 이 메모리에서만.
 */
async function forgetRotated(mode, t, r) {
  try {
    if (mode === 'precheck' || !t || typeof t.key !== 'string' || !t.key.startsWith('vm:') || !r || !Array.isArray(r.accounts)) return;
    for (const a of r.accounts) {
      if (!a || a.state !== 'changed' || typeof a.account !== 'string') continue;
      const nv = mode === 'change' ? t.plan?.[a.account] : (Array.isArray(t.verify) ? t.verify.find((x) => x && x.account === a.account)?.value : null);
      if (typeof nv !== 'string' || !nv) continue;
      const olds = [...(Array.isArray(t.tries) ? t.tries : []).filter((x) => x && x.account === a.account).map((x) => ({ username: x.account, password: x.value })),
        ...(a.account === 'root' && Array.isArray(t.rootTries) ? t.rootTries.map((x) => ({ username: 'root', password: x?.value })) : [])];
      const { forgetRotatedVm } = await import('./credsync.js');
      await forgetRotatedVm(t, a.account, nv, { olds });
    }
  } catch { /* 장부 정리 실패는 결과에 영향 없음 */ }
}
