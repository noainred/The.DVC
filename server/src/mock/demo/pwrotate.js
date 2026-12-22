/**
 * mock/demo/pwrotate.js — 데모(mock) 모드의 '서버 관리자 비밀번호 일괄 변경' 가짜 통로.
 * 실제 접속을 하지 않는다. 서버마다 결과가 고정되게(같은 서버는 늘 같은 성질) 고유 번호의 해시로 정한다.
 * 데모에서 바꾼 '새 값' 은 이 프로세스 메모리에만 있다(검증이 그 값으로 통과하게) — 재시작하면 처음 상태로 돌아간다.
 */
import { demoHash } from './flags.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const _changed = new Map();   // 서버 → { [account]: 새 값 }
/**
 * 같은 서버의 두 통로(v3.118 데모) — 데모 짝 대상(`x:demo-twin-…`)은 **그 VM 과 같은 서버**다: 두 key 가 한 서버의 값 · 성질을 함께 본다
 *   (VM 통로에서 바꾼 값이 등록 서버 통로에서도 통한다 — 실제 서버처럼). 짝이 아닌 대상은 예전 그대로 key 마다 따로다.
 */
const _alias = new Map();     // 데모 짝 대상 key → 그 VM 대상 key
const idOf = (t) => _alias.get(t?.key) || t?.key;
export const DEMO_TWIN_PREFIX = 'demo-twin-';
/**
 * 데모 짝 alias 를 **실행 경로에서도 보장**한다(v3.118 2차 R8 — 재현: alias 는 대상 목록을 읽을 때(`demoTwinExtras`)만 생겨서, 재시작한 뒤 대상 탭을 열기 전에 회차를 돌리면
 *   짝 대상이 VM 과 다른 서버처럼 굴었다 — '다른 통로에서 이미 변경됨' 이 나오지 않았다). 데모 짝 key 인데 alias 가 없으면 대상 목록을 한 번 읽어 만든다(읽는 길이 `demoTwinExtras` 를 부른다 —
 *   같은 스냅샷이면 같은 VM 을 고른다). 겹친 요청은 한 번의 읽기를 함께 기다리고, 실패하면 예전처럼 key 마다 따로(던지지 않는다 · 다음 접속에서 다시 본다). mock 전용.
 */
const isDemoTwinKey = (key) => typeof key === 'string' && key.startsWith(`x:${DEMO_TWIN_PREFIX}`);
let _aliasLoad = null;
let _loadTargets = null;   // 시험용 주입(없으면 pwrotate/targets.js 를 동적으로 읽는다 — 이 파일은 그 모듈을 정적으로 읽지 않는다)
async function ensureAlias(t) {
  if (!isDemoTwinKey(t?.key) || _alias.has(t.key)) return;
  if (!_aliasLoad) {
    _aliasLoad = (async () => { const load = _loadTargets || (await import('../../pwrotate/targets.js')).loadTargets; await load('os'); })()
      .catch(() => { /* 대상 목록을 못 읽음 — alias 없이(예전 동작) */ }).finally(() => { _aliasLoad = null; });
  }
  await _aliasLoad;
}
export function _setDemoTargetsLoaderForTest(fn) { _loadTargets = typeof fn === 'function' ? fn : null; _aliasLoad = null; }

/**
 * 데모 대상 목록에 넣을 '서버 등록부 쪽' 줄(추가 대상 꼴 — `targets.composeTargets` 의 extra). 중앙이 실행하는(local) 법인의 켜진 Linux VM 하나를 골라
 * **같은 주소 · SSH** 로 한 줄 더 둔다 → 대상 탭에 '같은 서버' 짝이 한 쌍 보이고, 그 둘을 한 회차로 돌리면 뒤쪽이 '다른 통로에서 이미 변경됨' 으로 닫힌다.
 * 고르는 VM 은 데모 성질이 평범한 것(닿음 · 후보가 맞음 · 정책 거절 아님)만 — 없으면 빈 목록(짝을 지어내지 않는다). DB 에 쓰지 않는다(메모리 · 재시작하면 같은 VM 을 다시 고른다).
 * @param {object[]} vms 수집 스냅샷의 VM @param {Map<string, {where?:string}>} execMap vCenter → 실행 위치
 * @returns {Array<{id:string, corp:string, kind:'bm-linux', name:string, host:string, port:number, agent:string}>}
 */
export function demoTwinExtras(vms = [], execMap = new Map()) {
  const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
  const seen = new Map();
  for (const v of Array.isArray(vms) ? vms : []) { const ip = String(v?.ipAddress || ''); if (IPV4.test(ip)) seen.set(ip, (seen.get(ip) || 0) + 1); }
  for (const vm of Array.isArray(vms) ? vms : []) {
    if (!vm?.id || vm.vcenterId == null || vm.template || vm.powerState !== 'POWERED_ON' || vm.toolsStatus !== 'RUNNING') continue;
    const ip = String(vm.ipAddress || '');
    if (!IPV4.test(ip) || seen.get(ip) !== 1) continue;                        // 같은 주소의 VM 이 둘이면 짝이 되지 않는다(셋 이상)
    if (!/linux|rocky|rhel|centos|ubuntu|debian|suse|oracle/i.test(String(vm.guestOS || ''))) continue;
    if (execMap.get(String(vm.vcenterId))?.where !== 'local') continue;         // 등록 서버 쪽은 중앙 실행 — 실행 위치가 같아야 같은 서버다
    const key = `vm:${vm.id}`;
    const tr = trait(key);
    if (tr.down || tr.never || tr.policy || tr.noEsc || tr.viaAdmin) continue;
    const id = `${DEMO_TWIN_PREFIX}1`;
    _alias.clear(); _alias.set(`x:${id}`, key);
    return [{ id, corp: String(vm.vcenterId), kind: 'bm-linux', name: `${String(vm.name || 'server').slice(0, 60)}(등록 서버 · 데모)`, host: ip, port: 22, agent: '' }];
  }
  return [];
}

function trait(key) {
  const h = demoHash(`pwrotate|${key}`) % 100;
  return { h, down: h < 3, never: h >= 3 && h < 8, viaAdmin: h % 5 === 0, noEsc: h % 25 === 0, policy: h >= 8 && h < 10, dc: h === 11 };
}

function channel(kind) {
  const open = async (t, account, password) => {
    await ensureAlias(t);
    const tr = trait(idOf(t));
    await sleep(120 + (tr.h % 5) * 40);
    if (tr.down) return { login: 'unreachable' };
    const mine = _changed.get(idOf(t)) || {};
    const want = t.family === 'windows' ? 'Administrator' : t.family === 'device' ? account : (tr.viaAdmin ? 'admin' : 'root');
    if (mine[account] != null) { if (mine[account] !== password) return { login: 'reject' }; }
    else if (tr.never || account !== want) return { login: 'reject' };
    const local = (a) => (a === 'root' || a === want || a === 'Administrator' || mine[a] != null ? 'local' : 'missing');
    const session = {
      persistent: kind !== 'guest' && kind !== 'winrm', family: t.family, viaManager: kind === 'esxi',
      async probe(accounts) {
        const out = {}; for (const a of accounts) out[a] = local(a);
        if (t.family === 'windows') return { isAdmin: true, isDc: tr.dc, domain: tr.h % 2 ? 'CORP' : null, builtinAdmin: 'Administrator', accounts: out };
        return { uid: account === 'root' ? 0 : 1000, user: account, escalation: account === 'root' ? 'root' : 'none', accounts: out, uses: {} };
      },
      async trySudo() { return tr.noEsc ? 'not-allowed' : (tr.h % 2 ? 'ok' : 'not-allowed'); },
      async trySu(a, pw) { if (tr.noEsc) return 'reject'; return mine[a] != null ? (mine[a] === pw ? 'ok' : 'reject') : 'ok'; },
      async trySuDropped(a, pw) { return mine[a] != null ? (mine[a] === pw ? 'ok' : 'reject') : 'ok'; },
      // 거부를 분명히 말하는 확인(실제 `chSsh` · `chGuest` 의 Linux 세션과 같은 서명 · 반환 — 'ok' | 'reject' | 그 밖). 엔진의 짝 값 변경 전 확인은 이 칸이 있는 세션에서만 한다:
      //   없으면 데모의 짝 서버가 확인 없이 다시 바꾼 것으로 보인다(v3.118 2차). Windows · 장비 · ESXi 세션에는 실제 통로처럼 두지 않는다.
      ...(t.family === 'linux' && kind !== 'esxi' ? { confirmStrict(a, pw, { root = false } = {}) { return root ? this.trySuDropped(a, pw) : this.trySu(a, pw); } } : {}),
      async change(p) {
        await sleep(150);
        if (tr.policy) return { ok: false, code: 'policy-reject' };
        _changed.set(idOf(t), { ...(_changed.get(idOf(t)) || {}), [p.account]: p.newValue });
        return { ok: true };
      },
      rekey() {}, async close() {},
    };
    return { login: 'ok', session };
  };
  return {
    kind, errorKinds: {}, open,
    async validate(t, account, password) { await ensureAlias(t); await sleep(80); const mine = _changed.get(idOf(t)) || {}; return mine[account] == null ? 'unknown' : (mine[account] === password ? 'ok' : 'reject'); },
  };
}

export function createDemoChannels() {
  return { ssh: channel('ssh'), winrm: channel('winrm'), guest: channel('guest'), idrac: channel('idrac'), esxi: channel('esxi'), async close() {} };
}
export function _resetDemoPwRotateForTest() { _changed.clear(); _alias.clear(); _aliasLoad = null; }
