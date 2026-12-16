/**
 * mock/demo/pwrotate.js — 데모(mock) 모드의 '서버 관리자 비밀번호 일괄 변경' 가짜 통로.
 * 실제 접속을 하지 않는다. 서버마다 결과가 고정되게(같은 서버는 늘 같은 성질) 고유 번호의 해시로 정한다.
 * 데모에서 바꾼 '새 값' 은 이 프로세스 메모리에만 있다(검증이 그 값으로 통과하게) — 재시작하면 처음 상태로 돌아간다.
 */
import { demoHash } from './flags.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const _changed = new Map();   // key → { [account]: 새 값 }

function trait(key) {
  const h = demoHash(`pwrotate|${key}`) % 100;
  return { h, down: h < 3, never: h >= 3 && h < 8, viaAdmin: h % 5 === 0, noEsc: h % 25 === 0, policy: h >= 8 && h < 10, dc: h === 11 };
}

function channel(kind) {
  const open = async (t, account, password) => {
    const tr = trait(t.key);
    await sleep(120 + (tr.h % 5) * 40);
    if (tr.down) return { login: 'unreachable' };
    const mine = _changed.get(t.key) || {};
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
      async change(p) {
        await sleep(150);
        if (tr.policy) return { ok: false, code: 'policy-reject' };
        _changed.set(t.key, { ...(_changed.get(t.key) || {}), [p.account]: p.newValue });
        return { ok: true };
      },
      rekey() {}, async close() {},
    };
    return { login: 'ok', session };
  };
  return {
    kind, errorKinds: {}, open,
    async validate(t, account, password) { await sleep(80); const mine = _changed.get(t.key) || {}; return mine[account] == null ? 'unknown' : (mine[account] === password ? 'ok' : 'reject'); },
  };
}

export function createDemoChannels() {
  return { ssh: channel('ssh'), winrm: channel('winrm'), guest: channel('guest'), idrac: channel('idrac'), esxi: channel('esxi'), async close() {} };
}
export function _resetDemoPwRotateForTest() { _changed.clear(); }
