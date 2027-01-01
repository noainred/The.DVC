/**
 * sshaccess/service.js — **SSH 공용 접속** 본체(v3.9.0 · 설계 docs/design/ssh-access · 시안 Ssh · SshKeys · SshPick · SshUse · SshSec).
 *
 * 새 저장소를 만들지 않는다 — 7b SSH 키 저장소(`bmusage/onboard/keyStore.js` · ssh-keys.json: 키 + 법인 공통 계정)와 OS 계정 등록부
 * (`bmstor/registry.js` · bm-storage.json: 서버마다 keyRef · credRef)가 원본이고, 이 모듈은 그 위에 ‘법인 › 공통 / 서버별’ 폴더 · 서버별 키 고르기 ·
 * 서버에 들어 있는 키 읽기 · 키 점검 · 받는 곳(inbox) · 법인 사용 중지 · 사용 기록을 얹는다.
 *
 * 불변조건(sshaccess/CLAUDE.md — 요약):
 *  · 라우트(`routes/api/sshAccess.js`)는 이 모듈만 부른다 — 접속 자격 원본(`resolveOsAuth` · `keyMaterial` · `listKeysRaw`)을 라우트가 만지지 않는다(7b 소스 스윕 ⑩ 과 같은 규칙).
 *  · 응답에는 지문 · 공개키 · 이름 · 사용처만. 개인키 · passphrase · 비밀번호 · 1회 비밀번호는 응답 · 감사 · 상태 파일 어디에도 싣지 않는다.
 *  · 접속 주소는 **저장값**(요청 host 를 받지 않는다 — v2.480). 한 번 · 짧은 시한 · 자동 재시도 없음(계정 잠금).
 *  · 서버 키 고르기 = 폴더 규칙(`refs.keyPlacementIssue`) → 등록부 `setBmServerKeyRef`(같은 접속처 · 키만) → 연결 확인 → 실패면 **이전 설정으로 되돌린다**
 *    (그 사이 접속처가 바뀌었으면 되돌리지 않는다 — 옛 키를 새 주소에 묶지 않게).
 */
import { store } from '../store.js';
import { config } from '../config.js';
import * as KS from '../bmusage/onboard/keyStore.js';
import * as REFS from '../bmusage/onboard/refs.js';
import { addrKey } from '../bmusage/onboard/bindRule.js';
import { RSA_MIN_BITS } from '../bmusage/onboard/keyParse.js';
import { listBmServersRaw, bmServerRawOf, registryLoadError as bmRegistryLoadError, setBmServerKeyRef, restoreBmServerKeyRef,
  setBmServerInherit, setBmServersInherit, setBmServerCredRef, restoreBmServerAccess, setBmServersOs, dropBmServerSplit, inheritActive, inheritKeyOf, hasOwnCred, isSplitOwn, SERVER_OS } from '../bmstor/registry.js';
import { datacenterOfVcenter, datacenterOfServer, listDatacenters } from '../datacenter/store.js';
import { loadSecretsPolicy } from '../security/secretVault.js';
import * as ST from './state.js';
import * as INS from './installed.js';
import * as INB from './inbox.js';
import { keyUsageView, flushKeyUsage, lastUseByFingerprint, keyUsageLoadFailed, accountUseFingerprint } from './usage.js';
import { noteCredOutcome, noteCredUse, outcomeText, hereOf } from './outcome.js';
import { pwUnprovenLogin, noPwLoginText, pwUnsentWhy, NO_PW_LOGIN } from './loginMark.js';   // 비밀번호를 받기 전에 받아 준 로그인 — 비밀번호의 판정이 아니다
import { loginStart, noteOk, noteLineOk, sendsShared, lineIsShared, wake, stopOf as accountStopNow } from './accountTrust.js';
import { loginOnce as tryLogin, loginTimeoutMs, failedLogin } from './loginOnce.js';
import { buildKeyCheck, checkKeyDrift } from './check.js';
import { READ_COMMAND, parseReadOutput } from './authorizedKeys.js';
import { osKindOf } from '../bmusage/collectors/osSsh.js';   // v3.24: 수집이 알아낸 OS(메모리) — OS 종류 제안에만(저절로 바꾸지 않는다)

const t = (v, max = 256) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max).trim();
const lc = (v) => t(v).toLowerCase();
export const SCAN_EVERY_MS = 10 * 60_000;
const COLLECT = ['bm-usage', 'bm-storage'];

/** 기능 목록(화면 · 키의 ‘쓸 수 있는 기능’). id 는 keyStore.KEY_FEATURES 와 같다(테스트가 대조). ready:false = 아직 이 접속으로 붙는 곳이 없다(화면이 그렇게 말한다). */
export const FEATURE_CATALOG = Object.freeze([
  Object.freeze({ id: 'bm-usage', label: '베어메탈 사용률', tool: 'bm-usage', ready: true, note: 'CPU · 메모리 · 디스크 · 네트워크 · HBA 수집(집중 모니터링 · 저활용 포함)' }),
  Object.freeze({ id: 'bm-storage', label: '베어메탈 스토리지', tool: 'bm-storage', ready: true, note: '마운트 용량(df) 수집' }),
  Object.freeze({ id: 'disk-audit', label: '디스크 오류 이력 점검', tool: 'disk-audit', ready: false, note: '로그 · SMART · RAID 기록에서 매체 오류 흔적 찾기(읽기 전용) — 다음 단계에서 붙습니다' }),
  // v3.17.0 — 서버 집중 모니터링 › 디스크 점검의 자동 설치(대상 서버에 root 로 한 번). 직접 켠 키만 쓴다(기능 목록이 없는 예전 키는 쓰지 않는다).
  Object.freeze({ id: 'disk-audit-install', label: '디스크 점검 프로그램 설치(root)', tool: 'focus-mon', ready: true, note: '서버 집중 모니터링 › 디스크 점검의 자동 설치 — 이 기능을 직접 켠 키만 · 비밀번호 없는 sudo 또는 root 계정이어야 합니다' }),
  // v3.18.0 — 서버 집중 모니터링 › 대상 · 키의 접속 자동 준비(수집 계정 · 공개키를 root 로 한 번). 직접 켠 키만(예전 키 제외) · '설치' 와 따로 켠다.
  Object.freeze({ id: 'focus-mon-prep', label: '집중 모니터링 접속 준비(root)', tool: 'focus-mon', ready: true, note: '서버 집중 모니터링 › 대상 · 키의 접속 자동 준비 — 수집 계정을 만들고 공개키를 넣습니다 · 이 기능을 직접 켠 키만 · 비밀번호 없는 sudo 또는 root 계정이어야 합니다' }),
  // v3.25 — 특수 기능 ‘서버 정보’(서버 접속 2단계): 기본 구성 + 디스크를 누를 때만 읽기 전용으로(sudo 없음). 기능 목록이 있는 키 · 계정은 이 기능을 켜야 쓴다.
  Object.freeze({ id: 'server-info', label: '서버 정보', tool: 'server-info', ready: true, note: 'OS · 하드웨어 · CPU · 메모리 · 디스크 · 파일시스템을 누를 때만 읽기 전용 명령으로(sudo 없음 — 권한이 필요한 칸은 ‘못 읽음 · 권한’)' }),
  // v3.30 — 특수 기능 ‘서버 명령 실행’: 정해 둔 확인 명령(프리셋)을 누를 때만 · 출력이 화면에 나온다 · **직접 켠 계정 · 키만**(목록 없는 예전 항목은 쓰지 않는다).
  Object.freeze({ id: 'server-cmd', label: '서버 명령 실행', tool: 'server-cmd', ready: true, note: '정해 둔 확인 명령(가동 시간 · 디스크 · 프로세스 · 네트워크 · 서비스 상태 · 로그)을 누를 때만 · 읽기 전용 · sudo 없음 · 출력이 화면에 보인다 — 직접 켠 계정 · 키만 쓴다' }),
]);
/**
 * 허용 기능 묶음(키볼트 시안 E4) — 여러 기능을 한 번에 고르는 이름이다. **저장은 늘 기능 목록으로 한다**: 묶음의 이름을 저장하면 나중에 묶음에 기능을 더하는 것만으로 이미 정해 둔 계정이 넓어진다.
 *   가져오기 파일의 features 칸도 이 이름(id · 화면 이름)을 받는다.
 */
export const FEATURE_SETS = Object.freeze([
  Object.freeze({ id: 'collect', label: '수집 전용', features: Object.freeze([...COLLECT]) }),
  Object.freeze({ id: 'check', label: '점검', features: Object.freeze(['server-info', 'server-cmd']) }),
]);

/** 이 노드가 아는 법인(vCenter) — id · 이름 · DataCenter 이름. */
export async function corpList() {
  const snap = store.get();
  let dcName = new Map(); let dcOf = () => '';
  try {
    dcName = new Map((listDatacenters() || []).map((d) => [String(d.id), String(d.name || d.id)]));
    dcOf = (id) => { try { return datacenterOfVcenter(id) || ''; } catch { return ''; } };
  } catch { /* 법인 이름 없이 */ }
  return (snap?.vcenters || []).filter((v) => v && v.id).map((v) => ({ id: String(v.id), name: String(v.name || v.id), dc: dcName.get(String(dcOf(v.id))) || '' }));
}

/** 계정 찾기(id → 비밀 포함 원본) — 공통 계정과 키볼트의 구분 전체 계정(`kv_`)을 같은 꼴로. 화면 · 판정 한 번 동안 같은 답을 준다. */
export function accountLookup(list = KS.keyStoreLoadError() ? [] : KS.listAccountsRaw()) {
  const m = new Map(list.map((a) => [a.id, a]));
  return { get: (id) => { if (!m.has(id) && KS.isKvAccId(id)) m.set(id, KS.accountById(id)); return m.get(id) || null; } };
}
/**
 * 서버의 효력 공통 계정 — 자기 credRef 또는 (v3.24) 계층 지정을 물려받은 계정(refs.effectiveAccountOf 하나).
 * @returns {{acc:object|null, ea:object}}
 */
function effAccount(s, accById) {
  const ea = REFS.effectiveAccountOf(s);
  const inh = REFS.isInherited(ea.source);
  const acc = ea.accountId && (ea.source === 'own' || inh) ? (accById.get(ea.accountId) || null) : null;
  return { acc, ea };
}
/** 서버의 효력 키 id(서버 keyRef → 공통 계정(자기 · 물려받음) 기본 키, 비밀번호 고정이면 없음) — 화면의 전용 쪽 표시. ‘이 키를 쓰는 서버인가’ 는 두 쪽을 보는 usesKey 로 묻는다. */
const effectiveKeyId = (s, accById) => REFS.keyOfSide(s, { shared: false, ef: REFS.effectiveAccountOf(s) }, accById.get);
const usesKey = (s, keyId, accById) => REFS.usesKey(s, keyId, accById.get);
/** 접속 계정 — resolveOsAuth 와 같은 규칙(공통 계정이 있으면 그 계정의 로그인 이름, 없으면 서버 칸 · root). */
const usernameOf = (s, acc) => (acc ? KS.loginNameOf(acc) : (t(s.username) || 'root'));
/**
 * 그 공통 계정으로 붙으면 **이 서버만의 비밀번호**를 쓰는가(등록부 splits — 키로 붙으면 아니다). 그런 서버로는 공통 비밀번호를 확인하지 않는다:
 *   그 서버의 비밀번호가 아니라 거부되고, 그 거부로 계정의 확인이 헛돌거나 그 계정을 쓰는 서버 전부가 멈춘다(재현 — 한 대 먼저 확인 · 다시 확인).
 */
/** 그 계정의 이름에 이 서버만의 비밀번호를 쓰는가 — 'own' | 'missing'(줄은 있는데 값이 없거나 풀지 못한다) | ''. 키를 골라 두어 그 줄이 잠들어 있어도 말한다. */
const ownLineOf = (s, accId) => { const line = REFS.splitOfAccount(s, accId); return !line ? '' : line.password && !line.issue ? 'own' : 'missing'; };
export const usesOwnLine = (s, acc, o) => !!REFS.splitOfAccount(s, acc?.id) && !byKey(acc, o);
/** 그 계정으로 붙을 때 키를 쓰는가(resolveOsAuth 와 같은 규칙 — 비밀번호 고정 · WinRM 은 비밀번호). */
const byKey = (acc, { auth = '', via = '' } = {}) => !!t(acc?.keyRef) && auth !== 'password' && via !== 'winrm';
/**
 * 먼저 확인할 수 있는 서버만 — 그 판정(ef)대로 붙으면 그 계정의 비밀번호 · 키가 나가는 서버. acc — 아직 저장하지 않은 계정으로 물을 때 그 계정(없으면 저장된 것).
 *   계층 지정 · 승인 · 계정 저장 · 구분 전체 계정(keyvault/ops.js · groupOps.js)이 모두 이 하나로 고른다.
 */
export const probeable = (list, acc = null) => list.filter(({ s, ef }) => { const a = acc && (!ef.accountId || ef.accountId === acc.id) ? acc : KS.accountById(ef.accountId); return !a || !usesOwnLine(s, a, { auth: REFS.authOf(s, ef), via: ef.via || '' }); });
/** 그 계정으로 옮기면 이 서버만의 비밀번호가 잠들고 같은 이름으로 그 계정의 공통 비밀번호가 나가는 서버인가(refs.splitOfOther — 키로 붙으면 아니다). */
const leavesLine = (s, acc, o) => REFS.splitOfOther(s, acc) && !byKey(acc, o);
const SPLIT_OTHER_NAMES = 10;
/**
 * 그런 서버의 수와 이름(상한) — 지정 바꾸기 · 승인 · 계정 고르기의 응답에 싣는다(화면이 **저장 전에** 말한다). 없으면 칸을 싣지 않는다.
 *   막지는 않는다: 서버의 비밀번호를 그 계정의 것으로 맞춘 뒤 옮기는 것은 정상 길이고, 통하는지는 로그인해 봐야 안다.
 */
export const splitOtherOf = (servers) => (servers.length ? { splitOther: { n: servers.length, names: servers.slice(0, SPLIT_OTHER_NAMES).map((s) => s.name || s.host) } } : {});
/** 바뀐 뒤의 판정({ s, ef } — probeGroups 와 같은 꼴)에서 그런 서버만. acc — 아직 저장하지 않은 계정으로 물을 때 그 계정(probeable 과 같은 뜻). */
export const leaving = (list, acc = null) => list.filter(({ s, ef }) => leavesLine(s, acc && (!ef.accountId || ef.accountId === acc.id) ? acc : KS.accountById(ef.accountId), ef)).map(({ s }) => s);
/** 이 서버가 그 계정의 지금 비밀번호를 거부해 멈춰 있는가. 키로 붙는 서버는 비밀번호를 보내지 않으므로 해당이 없다 — 부르는 쪽이 접속 방식을 안다(byKey). */
const refusedAt = (s, acc) => ST.accountRefusedAt(acc.id, KS.accountSecretVersion(acc), s)?.at > 0;
/** 바뀐 뒤의 판정({ s, ef })대로 붙으면 쓰게 될 계정을 이 서버가 이미 거부했는가. */
const refusesNext = ({ s, ef }, accById) => { const a = ef.accountId ? accById.get(ef.accountId) : null; return !!a && !byKey(a, { auth: REFS.authOf(s, ef), via: ef.via }) && refusedAt(s, a); };
/** 먼저 확인할 서버의 후보 — 자기 비밀번호가 잠드는 서버(others) · 그 계정을 거부한 서버는 뒤로 보내고 표시한다(자르기 전에). 빼면 안 된다: 후보가 0대가 되면 ‘지금 쓰는 서버가 없다’ 로 읽혀 확인 없이 저장된다. */
export const candidatesOf = (list, others = leaving(list)) => {
  const on = new Set(others.map((s) => s.id)); const accById = accountLookup();
  return list.map((x) => ({ s: x.s, r: refusesNext(x, accById) ? 2 : on.has(x.s.id) ? 1 : 0 })).sort((a, b) => a.r - b.r).slice(0, 50)
    .map(({ s, r }) => ({ id: s.id, name: s.name || s.host, ...(on.has(s.id) ? { splitOther: true } : {}), ...(r === 2 ? { refused: true } : {}) }));
};
/** 승인하면 쓸 계정을 물을 사본 — 승인 칸만 세운다(지금 주소 · 법인으로). clearOwn 이면 서버 자기 자격을 뗀 뒤의 것이다. */
const approvedCopy = (s, clearOwn) => ({ ...s, ...(clearOwn ? { keyRef: '', credRef: '', osAuth: '', password: '', vaultIssue: '', ownFeatures: undefined } : {}), inherit: { key: inheritKeyOf(s), dc: dcOf(s) } });
/**
 * 서버 목록의 `lineOther` — 화면이 저장 전에 말할 재료(판정은 여기 하나). pick = 직접 고르면 위와 같이 되는 공통 계정들 · inherit = 물려받기를 승인하면 그렇게 되는가. 해당이 없으면 칸을 싣지 않는다.
 */
function lineOtherOf(s, { accById, byLogin }) {
  if (!s.split || t(s.agent)) return {};
  const pick = (byLogin.get(lc(s.split.login)) || []).filter((a) => leavesLine(s, a)).map((a) => a.id);
  const ef = REFS.effectiveAccountOf(approvedCopy(s, true), { shared: true }); const inherit = REFS.isInherited(ef.source) && leavesLine(s, accById.get(ef.accountId), ef);
  return pick.length || inherit ? { lineOther: { pick, inherit } } : {};
}
/**
 * 일괄 비밀번호 변경이 지금 바꾸는 중인 서버의 계정은 바꾸지 않는다 — 지금은 옛 비밀번호가 통해도 곧 바뀌고, 그 뒤의 거부는 그 서버(확인할 다른 서버가 없으면 그 계정을 쓰는 서버 전부)를 멈춘다. 접속하기 전과 확인 로그인 뒤 **쓰기 직전에** 두 번 본다.
 * @returns {Promise<(servers:object[], what?:string) => null|object>} what = 사람이 고른 것이 아니라 그 저장으로 계정이 바뀌는 서버들의 이름 · 동기 판정 — 판정과 쓰기 사이에 끼어들 틈이 없게 모듈은 미리 읽어 둔다
 */
export async function busyGate() {
  const { splitBusy } = await import('../pwrotate/splitShared.js');
  return (_gate ||= (servers, what = '') => {
    const on = servers.filter((s) => splitBusy(s.id)); if (!on.length) return null;
    const who = !what && servers.length === 1 ? '이 서버' : `${what || '고른 서버'} 가운데 ${on.length}대(${on.slice(0, 5).map((s) => s.name || s.host).join(' · ')}${on.length > 5 ? ' …' : ''})`;
    return { ok: false, code: 'busy', status: 409, reason: `일괄 비밀번호 변경이 지금 ${who}의 비밀번호를 바꾸는 중입니다 — 끝난 뒤 다시 누르세요.` };
 });
}
let _gate = null;
/** 이미 읽어 둔 판정 — 판정과 쓰기 사이에 await 를 둘 수 없는 묶음 쓰기(키볼트 가져오기)가 쓴다. 먼저 busyGate 를 기다리지 않았으면 던진다(모르는 채로 쓰지 않는다). */
export function busyLoaded() { if (!_gate) throw Object.assign(new Error('busyGate 를 먼저 부르세요'), { code: 'busy-gate' }); return _gate; }
/** busyGate 의 what — 지정 · 구분 전체 계정 · 묶음 계정을 저장하면 계정이 바뀌는 서버. */
export const CHANGING = '이 저장으로 계정이 바뀌는 서버';
/** 등록부 setBmServerKeyRef 의 expectAddr 와 같은 글자(서버 칸 username 기준 — 등록부가 그렇게 비교한다). */
const regAddrOf = (s) => addrKey(s.host, s.port, s.username);

/** 서버 목록의 `refusedInherit` — 물려받기를 승인하면 쓰게 될 계정을 이 서버가 이미 거부했다(승인 때 이 서버로는 먼저 확인하지 않는다 — 화면이 고르기 전에 표시한다). 해당이 없으면 칸을 싣지 않는다. */
function refusedNextOf(s, { accById, refusedIds }) {
  if (!refusedIds.has(s.id) || t(s.agent)) return {};
  const ef = REFS.effectiveAccountOf(approvedCopy(s, true), { shared: true });
  return REFS.isInherited(ef.source) && refusesNext({ s, ef }, accById) ? { refusedInherit: true } : {};
}
/**
 * 한 쪽이 쓰는 계정을 말하는 칸들 — 전용 계정을 일부 기능에만 쓰는 서버는 두 번 부른다(전용 · 물려받은). 칸 이름이 같아 화면이 두 쪽을 같은 함수로 읽는다(web serverAccessText.js serverSides).
 * @param {object} s 그 쪽의 서버 — 물려받은 쪽은 refs.serverForFeature 로 전용 계정을 뗀 사본
 */
function accountFields(s, { accById, keyById }) {
  const effKey = effectiveKeyId(s, accById);
  const key = effKey ? keyById.get(effKey) : null;
  const { acc, ea } = effAccount(s, accById);
  const line = acc && s.split && REFS.splitUse(s) === 'used' ? REFS.splitOfAccount(s, acc.id) : null;   // 이 서버만의 비밀번호로 붙는다 — 그 줄이 이 쪽의 계정에 둔 것일 때만
  const placement = key ? REFS.keyPlacementIssue(key, s, 'conn-test') : null;
  return {
    username: line?.login || usernameOf(s, acc), accountName: acc ? acc.name : '',
    refused: !!acc && refusedAt(s, acc) && sendsShared(s, acc.id),   // 이 공통 계정의 지금 비밀번호를 거부해 이 서버만 멈췄다(자기 비밀번호가 아직 공통 비밀번호와 같은 서버 · WinRM 으로 붙는 서버도)
    split: line ? (line.password && !line.issue ? 'own' : 'missing') : '',   // 공통 계정의 이름에 이 서버만의 비밀번호('own' · 값이 없거나 못 읽으면 'missing' — 붙지 않는다)
    ...(line && accountStopNow(acc.id, String(KS.accountSecretVersion(acc))) && lineIsShared(s, acc.id) ? { heldByAccount: true } : {}),   // 이 서버만의 비밀번호가 아직 공통 비밀번호와 같은 값이라 공통 계정의 정지로 함께 접속하지 않는다
    accountMissing: !!ea.accountId && (ea.source === 'own' || REFS.isInherited(ea.source)) && !acc,
    keyMode: t(s.keyRef) ? 'pinned' : (effKey ? 'corp-default' : (s.osAuth === 'password' || s.password || s.vaultIssue || line || (acc && acc.password) ? 'password' : 'none')),
    // v3.24 계층: source(own 따로 정함 · os/corp 물려받음 · none) · pending(지정은 있는데 승인 없음/주소 바뀜) · mismatch(법인 단계 계정 OS 다름)
    source: ea.source, level: ea.level || '', pending: !!ea.pending, mismatch: !!ea.mismatch,
    via: ea.via === 'winrm' ? 'winrm' : 'ssh', viaPort: ea.via === 'winrm' ? (ea.port || null) : null,   // v3.25(3단계) — 물려받은 Windows 단계 지정의 접속 방식
    // 로그인 이름은 실제로 보내는 이름 — 이 서버만의 비밀번호는 그 비밀번호를 둘 때의 이름과 함께 간다. 공통 계정의 이름이 그 뒤 바뀌었으면 따로 싣는다(화면이 까닭을 말한다)
    accountId: acc ? acc.id : '', loginName: line?.login || (acc ? KS.loginNameOf(acc) : ''), ...(line?.login && line.login !== KS.loginNameOf(acc) ? { accountLogin: KS.loginNameOf(acc) } : {}),
    keyId: effKey || '', keyName: key ? key.name : '', keyFingerprint: key ? key.fingerprint : '', keyMissing: !!effKey && !key,
    keyStatus: key ? key.status : '', keyFeatures: key ? (Array.isArray(key.features) ? [...key.features] : null) : null, placementIssue: placement || '',
    access: REFS.accessOf(s),   // 지금 붙을 수 있는가(구분 전체 계정까지 — 화면이 등록부 칸으로 짐작하면 ‘미설정’ 이라고 했다)
  };
}
function publicServer(s, { accById, keyById, byLogin, refusedIds }) {
  const mine = accountFields(s, { accById, keyById });
  const inst = INS.installedOf(s.id);
  return {
    id: s.id, name: s.name || s.host, host: s.host, port: Number(s.port) || 22, vcenterId: t(s.vcenterId), agent: t(s.agent), enabled: s.enabled !== false,
    ...mine,
    // 전용 계정을 일부 기능에만 쓰는 서버 — 위의 칸은 전용 쪽이고, 그 밖의 기능이 쓰는 물려받은 쪽은 여기 따로 싣는다. 위의 칸만 싣던 판은 공통 계정의 ‘쓰는 서버’ · 다시 확인할 서버 · 거부한 서버에서 이 서버가 빠졌다(재현)
    ...(isSplitOwn(s) && !t(s.agent) ? { sharedSide: accountFields(REFS.serverForFeature(s, '', { shared: true }), { accById, keyById }) } : {}),
    // os(서버 OS 종류) · inherit(승인 상태)
    os: SERVER_OS.includes(s.os) ? s.os : '',
    inheritApproved: inheritActive(s), inheritStale: !!s.inherit && !inheritActive(s) && !t(s.agent), inheritAt: s.inherit?.at || null, inheritBy: s.inherit ? t(s.inherit.by, 64) : '',
    ownCred: hasOwnCred(s),
    ...lineOtherOf(s, { accById, byLogin }), ...refusedNextOf(s, { accById, refusedIds }),
    detectedOs: detectedOsOf(s),
    hasPassword: !!s.password || !!s.vaultIssue, passwordPinned: s.osAuth === 'password',
    vaultIssue: s.vaultIssue || '',   // 키볼트: 저장된 비밀번호를 못 읽음(비밀 아닌 코드) — 접속하지 않는다
    // 화면이 키 고르기 때 그대로 돌려보낸다(낡은 화면에서 고른 키를 바뀐 접속처에 묶지 않게 — 점검 A-8).
    addr: regAddrOf(s),
    inheritKey: inheritKeyOf(s),   // v3.24 반증 F8: 승인 때 화면이 돌려보낸다(주소 · 포트 · OS · 법인 — 본 뒤 바뀌었으면 409)
    installed: inst ? { at: inst.at, by: inst.by, present: !inst.error, error: inst.error || '', count: inst.keys.length,
      hasKey: !!(mine.keyFingerprint && inst.keys.some((k) => k.fingerprint === mine.keyFingerprint)), stale: inst.host !== s.host || inst.port !== (Number(s.port) || 22) } : null,
  };
}
/** 그 서버의 쪽들 — 화면 셈용(두 쪽 가운데 하나라도 해당하면 그 서버로 센다). */
const sidesOf = (x) => (x.sharedSide ? [x, x.sharedSide] : [x]);

/** 화면 한 번에 필요한 것(비밀 없음). 등록부 · 저장소를 못 읽으면 그 칸에 unreadable 표지(빈 목록을 지어내지 않는다). */
export async function buildView({ now = Date.now() } = {}) {
  const corps = await corpList();
  const storeErr = KS.keyStoreLoadError();
  const regErr = bmRegistryLoadError();
  const keysRaw = storeErr ? [] : KS.listKeysRaw();
  const accRaw = storeErr ? [] : KS.listAccountsRaw();
  const keyById = new Map(keysRaw.map((k) => [k.id, k]));
  const accById = accountLookup(accRaw);
  const byLogin = Map.groupBy(accRaw.filter((a) => a.kind === 'os'), (a) => lc(KS.loginNameOf(a)));   // 서버마다 계정 전부를 돌지 않게
  const servers = regErr ? [] : listBmServersRaw(); const serverById = new Map(servers.map((s) => [s.id, s]));
  const usage = REFS.refUsage();
  const lastUse = lastUseByFingerprint();
  let edgeRows = [];
  try { edgeRows = (await import('../bmusage/onboard/edgeDeploy.js')).allEdgeRows().map((r) => ({ agent: r.agent, name: t(r.name, 128), corp: t(r.corp, 128), osHost: t(r.osHost, 256), osCred: t(r.osCred, 64), osKey: t(r.osKey, 64), osUser: t(r.osUser, 128) })); } catch { edgeRows = []; }
  let policyMode = '';
  try { policyMode = loadSecretsPolicy()?.mode || ''; } catch { policyMode = ''; }
  const inbox = await INB.scanInbox({ corps, servers: servers.map((s) => ({ id: s.id, name: s.name || s.host, vcenterId: t(s.vcenterId) })) });
  const corpName = (id) => corps.find((c) => c.id === id)?.name || id || '전 법인';
  const splitN = new Map();   // 계정마다 — 그 이름에 자기 비밀번호를 쓰는 서버 수(공통 비밀번호를 바꿔도 바뀌지 않는다)
  // v3.24: ‘주소만’ 등록(계정 없음)도 싣는다 — 계층 지정을 물려받을 첫 후보다(표지 addrOnly · 기존 서버 표는 화면이 거른다).
  const refusedIds = new Set(ST.refusedAccountIds().flatMap((id) => { const a = accById.get(id); return a ? (ST.listAccountRefused(id, KS.accountSecretVersion(a)) || []).map((x) => x.sid) : []; }));   // 구분 전체 계정도 든다
  const pubServers = servers.map((s) => ({ ...publicServer(s, { accById, keyById, byLogin, refusedIds }), ...(s.addrOnly ? { addrOnly: true } : {}), inboxPath: t(s.vcenterId) ? INB.inboxPathOf(s.vcenterId, s.name || s.host) : '' }));
  for (const s of pubServers) for (const x of sidesOf(s)) if (x.split && x.accountId) splitN.set(x.accountId, (splitN.get(x.accountId) || 0) + 1);
  // 키 점검 ‘서버’ 칸 — 키를 쓰는데 폴더 · 기능 규칙 때문에 주기 수집이 막힌 서버, 법인이 없어 폴더 키를 못 쓰는 서버(엣지 위임 서버는 그 엣지가 본다).
  const keyed = pubServers.filter((s) => sidesOf(s).some((x) => x.keyId) && !s.agent && !s.addrOnly);
  const collects = (s, i) => { const own = serverById.get(s.id)?.ownFeatures; return Array.isArray(own) ? COLLECT.filter((f) => own.includes(f) === (i === 0)) : COLLECT; };   // 그 쪽이 맡은 수집 — 전용 계정을 명령에만 쓰는 서버의 전용 키에 수집 기능이 없는 것은 막힌 것이 아니다
  const serverSummary = regErr ? null : {
    blocked: keyed.filter((s) => sidesOf(s).some((x, i) => { const need = collects(s, i); return x.keyId && (x.placementIssue || (Array.isArray(x.keyFeatures) && need.length && !need.some((f) => x.keyFeatures.includes(f)))); })).map((s) => s.name),
    noCorp: keyed.filter((s) => !s.vcenterId).map((s) => s.name),
  };
  const drift = storeErr ? null : checkKeyDrift({ now });
  return {
    at: now,
    isEdge: !!config.agent?.centralUrl,
    policyMode,
    scanEveryMinutes: Math.round(SCAN_EVERY_MS / 60_000), rsaMinBits: RSA_MIN_BITS,
    storeUnreadable: !!storeErr, registryUnreadable: !!regErr, stateUnreadable: !!ST.stateLoadError(),
    usageLoadFailed: keyUsageLoadFailed(), installedLoadFailed: INS.installedLoadFailed(),
    corps: corps.map((c) => ({ ...c, inboxPath: INB.inboxPathOf(c.id), stop: ST.stopFor(c.id) })),
    accounts: accRaw.filter((a) => a.kind === 'os').map((a) => ({ ...KS.publicAccountView(a, { usage: usage.account(a.id), now }),
      lastUse: lastUse.get(accountUseFingerprint(a.id)) || null, stop: accountStopView(a), refused: refusedView(a, (sid) => serverById.get(sid)), splitN: splitN.get(a.id) || 0 })),
    // v3.24 계층 지정(법인 › OS 종류) — 못 읽으면 null(모름 — 화면이 ‘상태 파일을 읽지 못함’ 으로 말한다)
    assign: ST.listAssign(),
    assignLevels: ST.ASSIGN_LEVELS,
    keys: keysRaw.map((k) => ({ ...KS.publicKeyView(k, { usage: usage.key(k.id), now }), lastUse: lastUse.get(k.fingerprint) || null,
      inboxPath: k.folderCorp ? INB.inboxPathOf(k.folderCorp, k.folderServer) : '' })),
    usageKnown: usage.known,
    servers: pubServers,
    edgeRows,
    // v3.30: explicit — 기능 목록이 없는 예전 키 · 계정이 쓰지 못하는 기능(직접 켜야 — placement.EXPLICIT_FEATURES 하나 · 화면이 ‘예전 방식’ 문구에서 뺀다)
    // 점검 2회차 W2-2: 키로만 · 직접 켠 키만 쓰는 설치 · 준비 기능(placement.KEY_EXPLICIT_FEATURES)도 ‘직접 켜야’ 로 표시한다(판정은 installCred)
    features: FEATURE_CATALOG.map((f) => ({ ...f, explicit: REFS.EXPLICIT_FEATURES.includes(f.id) || REFS.KEY_EXPLICIT_FEATURES.includes(f.id) })),
    inbox: { dir: inbox.dir, exists: inbox.exists, items: inbox.items, unknownFolders: inbox.unknownFolders, unknownTotal: inbox.unknownTotal, truncated: inbox.truncated, rootIsLink: inbox.rootIsLink },
    check: buildKeyCheck({ now, policyMode, inbox, drift, servers: serverSummary, corpName }),
    stops: ST.listStops(),
    events: ST.listEvents({ limit: 50 }),
    tampered: KS.tamperedKeyIds(),
  };
}

/* ── 서버의 키 고르기(시안 ⑥ SshPick) ─────────────────────────────────── */

/**
 * @param {{serverId:string, keyId:string, expectAddr?:string, by:string}} o  keyId 빈 값 = 법인 기본 키(공통 계정)를 따름 · expectAddr = 화면이 본 접속처(publicServer.addr)
 * @returns {Promise<object>} { ok, test, previous? } — 실패면 code · reason · status · reverted · revertError
 */
export async function chooseServerKey({ serverId, keyId, expectAddr = null, by = '' } = {}) {
  if (KS.keyStoreLoadError()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'SSH 키 저장소를 읽지 못해 바꾸지 않았습니다.' };
  if (bmRegistryLoadError()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못해 바꾸지 않았습니다.' };
  const s = listBmServersRaw().find((x) => x.id === t(serverId, 64));
  if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다.' };
  if (t(s.agent)) return { ok: false, code: 'edge-delegated', status: 409, reason: '엣지가 수집하는 서버입니다 — 키는 그 엣지 포탈의 SSH 공용 접속에서 고릅니다(키는 법인 밖으로 나가지 않습니다).' };
  // 화면이 본 접속처를 반드시 돌려받는다(빼고 부르면 확인을 건너뛰던 구멍 — 반증 D11).
  if (typeof expectAddr !== 'string' || !expectAddr) return { ok: false, code: 'need-addr', status: 400, reason: '화면에서 본 서버 접속처가 없습니다 — 화면을 다시 읽은 뒤 고르세요.' };
  const kid = t(keyId, 32);
  if (kid) {
    const k = KS.keyById(kid);
    if (!k) return { ok: false, code: 'key-missing', status: 404, reason: '키를 찾을 수 없습니다.' };
    if (k.status !== 'active') return { ok: false, code: 'key-retired', reason: '퇴역한 키는 고를 수 없습니다.' };
    if (KS.tamperedKeyIds().includes(k.id)) return { ok: false, code: 'key-tampered', status: 409, reason: REFS.AUTH_ERROR['key-tampered'] };
    const pi = REFS.keyPlacementIssue(k, s, 'conn-test');
    if (pi) return { ok: false, code: pi, status: 409, reason: REFS.AUTH_ERROR[pi] };
  } else if (!t(s.credRef)) {
    return { ok: false, code: 'no-account', status: 409, reason: '이 서버는 법인 공통 계정을 쓰지 않아 ‘법인 기본 키를 따름’ 을 고를 수 없습니다 — 키를 이름으로 고르세요.' };
  }
  const accId = REFS.effectiveAccountOf(s).accountId; const here = hereOf(s, accId);   // 되돌리면 바꾸기 전 그대로다 — 그때 그 계정의 비밀번호로 붙던 서버만 멈춘다
  const w = setBmServerKeyRef(s.id, kid, { expectAddr });
  if (!w.ok) return w;
  const after = listBmServersRaw().find((x) => x.id === s.id);
  const test = after ? await testServer(after, { by, here }) : { ok: false, kind: 'gone', reason: '서버가 그 사이 지워졌습니다.' };
  if (test.ok) return { ok: true, test, previous: w.previous };
  const back = restoreBmServerKeyRef(s.id, w.previous);
  // 되돌렸다고 말하지 않는다 — 못 되돌렸으면 그대로 밝힌다(점검 E-M5).
  return back.ok
    ? { ok: false, code: 'test-failed', status: 409, reason: `고른 키로 확인하지 못해 이전 설정으로 되돌렸습니다 — ${test.reason || test.kind}`, test, reverted: true }
    : { ok: false, code: 'test-failed', status: 409, reason: `고른 키로 확인하지 못했고 이전 설정으로 되돌리지도 못했습니다 — ${test.reason || test.kind}${stays(s.id, accId, test, here.uses, back)}`, test, reverted: false, revertError: back.reason };
}

/** 되돌리지 못했으면 그 서버는 방금 거부한 계정에 남는다 — 멈춘 것이 없는 것처럼 끝내지 않는다. 남아 있는지는 등록부를 다시 읽어 정한다: 그 사이 서버를 지웠거나 주소를 바꿨으면 남아 있지 않다(그때는 되돌리지 못한 까닭을 말한다). */
const stays = (sid, accId, test, uses, back) => (test.refusedHere && !uses && sendsShared(bmServerRawOf(sid), accId) ? ' 이 서버는 그 공통 계정에 남아 있어 접속하지 않습니다 — 계정을 다시 고르세요.' : back.reason ? ` 되돌리지 못한 까닭: ${back.reason}` : '');
/** 저장된 항목으로 한 번 연결 시험(7b connTest 와 같은 본체) + 키 사용 기록. */
async function testServer(s, { by = '', shared = false, here = null, maySend = null } = {}) {
  const { testSavedOs } = await import('../bmusage/onboard/connTest.js');
  // 키 · 공통 계정 사용 기록 + 로그인 거부면 계정 단위 정지는 testSavedOs 안에서 한 번(반증 F7 — 온보딩 연결 시험도 같은 본체).
  return testSavedOs(s, { by, shared, here, names: true, maySend });   // names — 이 파일의 화면은 모두 설정 소유자의 것이다(전 법인을 본다)
}

/**
 * 키 고르기 창의 후보 — 판정은 서버 하나(`refs.keyPlacementIssue` — 화면이 따로 판정하지 않는다).
 * 각 키: 고를 수 있는가(issue 없음 · 활성) · 폴더 종류(공통 / 서버별 / 미분류) · 이 서버에 들어 있는가(마지막으로 읽은 authorized_keys 기준 — 모르면 null).
 */
export function serverKeyCandidates(serverId) {
  if (KS.keyStoreLoadError()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'SSH 키 저장소를 읽지 못했습니다.' };
  if (bmRegistryLoadError()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못했습니다.' };
  const s = listBmServersRaw().find((x) => x.id === t(serverId, 64));
  if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다.' };
  const accById = accountLookup();
  const acc = t(s.credRef) ? accById.get(t(s.credRef)) : null;
  const inst = INS.installedOf(s.id);
  const instFps = inst && !inst.error && inst.host === s.host ? new Set(inst.keys.map((k) => k.fingerprint)) : null;
  const effKey = effectiveKeyId(s, accById);
  const keysRaw = KS.listKeysRaw();
  const byFp = new Map(keysRaw.map((k) => [k.fingerprint, k]));
  const tampered = new Set(KS.tamperedKeyIds());
  const keys = keysRaw.map((k) => {
    const issue = k.status !== 'active' ? 'key-retired' : (tampered.has(k.id) ? 'key-tampered' : (REFS.keyPlacementIssue(k, s, 'conn-test') || ''));
    return { id: k.id, name: k.name, algo: k.algo, bits: k.bits, fingerprint: k.fingerprint, status: k.status,
      folder: !k.folderCorp ? 'none' : (k.folderServer ? 'server' : 'common'), folderCorp: k.folderCorp, folderServer: k.folderServer,
      features: Array.isArray(k.features) ? [...k.features] : null, selectable: !issue, issue, current: k.id === effKey,
      installed: instFps ? instFps.has(k.fingerprint) : null };
  }).filter((k) => k.selectable || k.current || (k.folderCorp && k.folderCorp === t(s.vcenterId)));
  const order = { server: 0, common: 1, none: 2 };
  keys.sort((a, b) => (order[a.folder] - order[b.folder]) || a.name.localeCompare(b.name));
  return {
    ok: true,
    server: { id: s.id, name: s.name || s.host, host: s.host, port: Number(s.port) || 22, vcenterId: t(s.vcenterId), addr: regAddrOf(s), keyMode: t(s.keyRef) ? 'pinned' : (effKey ? 'corp-default' : 'other') },
    corpDefault: acc && acc.kind === 'os' ? { accountName: acc.name, username: acc.username, keyId: acc.keyRef || '', keyName: acc.keyRef ? (KS.keyById(acc.keyRef)?.name || '') : '', ownLine: ownLineOf(s, acc.id) } : null,
    keys,
    installed: inst ? { at: inst.at, by: inst.by, file: inst.file, error: inst.error || '', stale: inst.host !== s.host,
      keys: inst.keys.map((k) => { const m = byFp.get(k.fingerprint); return { ...k, keyId: m ? m.id : '', keyName: m ? m.name : '' }; }) } : null,
  };
}

/* ── 서버에 들어 있는 키 읽기 ─────────────────────────────────────────── */

/**
 * 서버 계정의 authorized_keys 를 읽어 지문을 저장소의 키와 맞춘다. 접속은 저장된 자격(키 · 공통 계정 · 서버 비밀번호) 또는 이번 한 번만 쓰는 비밀번호.
 * 1회 비밀번호는 어디에도 저장하지 않는다.
 */
export async function readInstalledKeys({ serverId, oncePassword = '', by = '' } = {}) {
  if (bmRegistryLoadError()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못했습니다.' };
  const s = listBmServersRaw().find((x) => x.id === t(serverId, 64));
  if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다.' };
  if (t(s.agent)) return { ok: false, code: 'edge-delegated', status: 409, reason: '엣지가 수집하는 서버입니다 — 그 엣지 포탈에서 읽습니다.' };
  const once = typeof oncePassword === 'string' ? oncePassword : '';
  if (once.length > 1024) return { ok: false, code: 'bad-password', reason: '비밀번호가 너무 깁니다.' };
  let auth;
  if (once) {
    const r0 = REFS.onceLoginOf(s);   // 저장된 비밀번호는 쓰지 않는다 — 못 읽어도(키볼트) 이 서버에 정한 계정 이름으로
    if (!r0.ok) return { ok: false, code: r0.code, status: 409, reason: r0.error };
    auth = { username: r0.username, password: once, authKind: 'password-once' };
  } else {
    const r0 = REFS.resolveOsAuth(s, { feature: 'conn-test' });
    if (!r0.ok) return { ok: false, code: r0.code, status: 409, reason: r0.error };
    if (r0.authKind === 'none') return { ok: false, code: 'no-secret', status: 409, reason: '저장된 인증 수단이 없습니다 — 이번 한 번만 쓸 비밀번호를 넣으세요(저장하지 않습니다).' };
    auth = r0;
  }
  const { withSsh } = await import('../proxy/sshExec.js');
  const { isAuthFailureText, isPeerRejectText } = await import('../util/authGuard.js');
  // 저장 자격으로 읽었으면 키 · 공통 계정 사용 기록 + 로그인 거부면 계정 단위 정지(반증 F7 — outcome 하나). 1회 비밀번호(저장 안 함)는 기록하지 않는다.
  const noteStoredUse = async (ok, kind, { passwordSent = false, loggedIn = false, unsent = false } = {}) => {
    if (!auth.keyFingerprint && !auth.accountId) return null;
    return noteCredOutcome({ ...s, keyFingerprint: auth.keyFingerprint, keyName: auth.keyName, credAccountId: auth.accountId, credAccountName: auth.accountName, ...(auth.secretVersion != null ? { credVersion: auth.secretVersion } : {}) },
      { ok, rejected: !ok && kind === 'auth-rejected', code: kind, feature: 'conn-test', trigger: 'manual', by, started, passwordSent, loggedIn, unsent,
        moved: !ok && REFS.leftAccount({ id: s.id, keyFingerprint: auth.keyFingerprint, credAccountId: auth.accountId, credSource: auth.source }) });   // 읽는 사이 이 서버의 비밀번호만 바뀌었다(일괄 변경) — 그 거부로 공통 계정을 멈추지 않는다
  };
  let rec; let logged = false; let sent = false; let keySent = false; let unproven = false; const started = loginStart();   // keySent — 키를 실제로 냈다(19회차 PN-L8)
  try {
    const out = await withSsh({ host: String(s.host), port: Number(s.port) || 22, username: auth.username, password: auth.password || '', privateKey: auth.privateKey, passphrase: auth.passphrase, readyTimeout: loginTimeoutMs(), singlePasswordAttempt: true, onPasswordSent: () => { sent = true; }, onKeySent: () => { keySent = true; } },
      async ({ exec }) => { logged = true; unproven = pwUnprovenLogin({ privateKey: auth.privateKey, sent, keySent }); return exec(READ_COMMAND, 15_000); });
    const p = parseReadOutput(out?.stdout || '');
    if (!p.ok) rec = { host: s.host, port: Number(s.port) || 22, username: auth.username, file: '~/.ssh/authorized_keys', keys: [], error: p.reason };
    else rec = { host: s.host, port: Number(s.port) || 22, username: auth.username, file: '~/.ssh/authorized_keys', keys: p.keys, truncated: p.truncated, error: p.present ? '' : '파일이 없습니다(키가 하나도 없음).', bad: p.bad };
  } catch (e) {
    const msg = String(e?.message || e);
    const denied = !logged && isAuthFailureText(msg); const how = { denied, privateKey: auth.privateKey, sent }; const noPw = noPwLoginText(e, how); const why = pwUnsentWhy(e, how);   // v3.141: 비밀번호를 보내지 않은 채 끝났다 — 비밀번호 로그인을 받지 않는 서버면 거부가 아니고, 나머지는 그 값의 거부가 아니다(unsent)
    const kind = isPeerRejectText(msg) ? 'hostkey' : noPw ? NO_PW_LOGIN : denied ? 'auth-rejected' : 'connect';
    const reason = noPw || (kind === 'hostkey' ? '호스트키를 신뢰하지 않아 끊었습니다 — 설정 › 보안 › 장비 신뢰에서 지문을 확인 · 승인하세요.'
      : kind === 'auth-rejected' ? `인증이 거부됐습니다(다시 시도하지 않습니다 — 계정 잠금 방지).${why ? ` ${why}` : ''}` : `${logged ? '로그인은 됐지만 명령을 실행하지 못했습니다' : '접속하지 못했습니다'}(${msg.replace(/\s+/g, ' ').slice(0, 100)})`);
    // 19회차 PN-L1(재현): 묻지 않고 받아 준 로그인 **뒤 명령이 실패한** 길도 '로그인 통함'(loggedIn → outcome noteOk — 그 서버의 거부 기록 · 성공 없이 이어진 답 없음 셈을 지움)이 아니다 —
    //   성공 길(아래)과 같은 꼴(사용 기록 pw-unasked · 계정 판정은 닿지 못함 noteMiss)로 적는다.
    const n = await noteStoredUse(false, unproven ? 'pw-unasked' : kind, { passwordSent: sent && !logged && kind === 'connect', loggedIn: logged && !unproven, unsent: !!why });
    return { ok: false, code: kind, status: 502, reason: `${reason}${outcomeText(n, { names: true, ...hereOf(bmServerRawOf(s.id), auth.accountId) })}`, ...(unproven ? { pwUnproven: true } : {}) };
  }
  // 서버가 비밀번호를 받기 전에 로그인을 받아 줬다(loginMark.js) — 읽은 키 목록은 사실이지만 저장한 비밀번호가 맞다는 근거가 아니다: 사용 기록 · 계정 판정에 '통함' 으로 넣지 않는다(닿지 못함 꼴 — outcome noteMiss)
  await noteStoredUse(!unproven, unproven ? 'pw-unasked' : 'ok');
  const saved = INS.noteInstalled(s.id, { ...rec, by: t(by, 64) });
  const byFp = new Map(KS.listKeysRaw().map((k) => [k.fingerprint, k]));
  return {
    ok: true, saved: !!saved.ok, file: rec.file, username: rec.username, error: rec.error || '', truncated: rec.truncated || 0, bad: rec.bad || 0, via: auth.authKind, ...(unproven ? { pwUnproven: true } : {}),
    keys: rec.keys.map((k) => { const m = byFp.get(k.fingerprint); return { ...k, keyId: m ? m.id : '', keyName: m ? m.name : '', keyStatus: m ? m.status : '' }; }),
  };
}

/* ── 키 폴더 · 허용 기능 ──────────────────────────────────────────────── */

/** 폴더(법인 · 서버)가 이 노드에 있는 것인가 — 법인은 vCenter id, 서버는 그 법인 소속 OS 등록 서버 이름. */
function folderTargetIssue(folderCorp, folderServer) {
  const c = t(folderCorp, 128); const sv = t(folderServer, 128);
  if (!c) return sv ? '서버별 폴더는 법인을 먼저 골라야 합니다.' : null;
  if (!(store.get()?.vcenters || []).some((v) => v && String(v.id) === c)) return '그런 법인(vCenter)이 없습니다.';
  if (!sv) return null;
  if (bmRegistryLoadError()) return 'OS 계정 등록부를 읽지 못해 서버 폴더를 확인하지 못했습니다.';
  if (!listBmServersRaw().some((x) => t(x.vcenterId) === c && lc(x.name || x.host) === lc(sv))) return '그 법인에 그런 이름의 서버가 없습니다(OS 등록부 기준).';
  return null;
}

/** 키 등록(폴더 · 허용 기능과 함께). 원문 판정 · 암호화 정책 · 봉인은 keyStore.addKey 그대로. */
export function addKeyInFolder(body = {}, { by = '', dryRun = false } = {}) {
  const fi = folderTargetIssue(body.folderCorp, body.folderServer);
  if (fi) return { ok: false, code: 'bad-folder', reason: fi };
  return KS.addKey({ name: body.name, privateKey: body.privateKey, passphrase: body.passphrase, rotateAt: body.rotateAt,
    folderCorp: t(body.folderCorp, 128), folderServer: t(body.folderServer, 128), features: body.features === undefined ? [] : body.features }, { by, dryRun });
}

/** 저장 항목 연결 시험(한 번). */
export async function testSavedServer({ serverId, by = '', shared = false, maySend = null } = {}) {
  if (bmRegistryLoadError()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못했습니다.' };
  const s = listBmServersRaw().find((x) => x.id === t(serverId, 64));
  if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다.' };
  if (t(s.agent)) return { ok: false, code: 'edge-delegated', status: 409, reason: '엣지가 수집하는 서버입니다 — 그 엣지 포탈에서 시험합니다.' };
  return testServer(s, { by, shared, maySend });
}

/**
 * 폴더를 바꾸기 전에 지금 쓰는 곳이 새 폴더 밖이 되지 않는지 본다(밖이 되면 409 + 목록 — 수집이 조용히 끊기지 않게).
 * @param {{keyId:string, folderCorp?:string, folderServer?:string, features?:string[]|null}} o
 */
export function setKeyPlacement({ keyId, folderCorp, folderServer, features } = {}) {
  if (KS.keyStoreLoadError()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'SSH 키 저장소를 읽지 못했습니다.' };
  const k = KS.keyById(t(keyId, 32));
  if (!k) return { ok: false, code: 'not-found', status: 404, reason: '키를 찾을 수 없습니다.' };
  const nextCorp = folderCorp !== undefined ? t(folderCorp, 128) : k.folderCorp;
  const nextServer = folderServer !== undefined ? t(folderServer, 128) : (folderCorp !== undefined ? '' : k.folderServer);
  const accById = accountLookup();
  if (folderCorp !== undefined || folderServer !== undefined) {
    const fi = folderTargetIssue(nextCorp, nextServer); if (fi) return { ok: false, code: 'bad-folder', reason: fi };
    // 충돌 판정은 refs.placementConflicts 하나(키 회전과 같은 함수 — 판정을 두 벌 두지 않는다).
    const conflicts = REFS.placementConflicts({ folderCorp: nextCorp, folderServer: nextServer }, { serversUsing: (s) => usesKey(s, k.id, accById), accountsUsing: (a) => a.keyRef === k.id });
    if (conflicts === null) return { ok: false, code: 'usage-unknown', status: 503, reason: 'OS 계정 등록부나 서버가 물려받는 계정을 읽지 못해 이 키를 쓰는 서버를 모릅니다 — 폴더를 바꾸지 않았습니다.' };
    if (conflicts.length) return { ok: false, code: 'folder-conflict', status: 409, reason: `이 키를 쓰는 곳 ${conflicts.length}개가 새 폴더 밖이 됩니다 — 그 서버 · 공통 계정의 키를 먼저 바꾸세요(서버별 폴더 키는 공통 계정의 기본 키가 될 수 없습니다).`, conflicts: conflicts.slice(0, 50) };
  }
  // 기능을 바꾸면 그 키를 쓰는 서버 수를 함께 돌려준다(화면이 ‘그 서버들의 그 기능 수집이 멈춘다’ 고 말한다 — 점검 E-M2).
  const users = features !== undefined && !bmRegistryLoadError() ? listBmServersRaw().map((s) => usesKey(s, k.id, accById)) : null; const affectedServers = users && !users.includes(null) ? users.filter(Boolean).length : null;   // 모르는 서버가 있으면 수를 말하지 않는다
  const r = KS.updateKeyPlacement(k.id, {
    ...(folderCorp !== undefined ? { folderCorp: nextCorp } : {}), ...(folderServer !== undefined || folderCorp !== undefined ? { folderServer: nextServer } : {}),
    ...(features !== undefined ? { features } : {}),
  });
  return r.ok && affectedServers != null ? { ...r, affectedServers } : r;
}

/** 키를 새로 받을 수 있는가(저장 방식) — 라우트가 OTP 를 쓰기 전에 본다(점검 B-5). null = 받을 수 있음. */
export function keyVaultIssue() { return KS.keyVaultIssue(); }

/* ── 받는 곳(inbox) ───────────────────────────────────────────────────── */

/**
 * 폴더 이름 → 법인 · 서버. **정확히 하나**일 때만(두 법인 · 두 서버가 같은 폴더 이름이면 모호로 거절 — 점검 C-13 · A-5).
 * 폴더는 파일이 놓인 자리에서 정한다(요청 본문이 아니다).
 */
async function folderOwner(slugs) {
  const corps = (await corpList()).filter((c) => INB.folderSlug(c.id) === slugs.corpSlug);
  if (corps.length !== 1) return corps.length
    ? { ok: false, code: 'ambiguous-folder', status: 409, reason: '두 법인이 같은 폴더 이름을 씁니다 — 승인하지 않았습니다.' }
    : { ok: false, code: 'unknown-folder', status: 409, reason: '폴더 이름이 지금 있는 법인과 맞지 않습니다.' };
  const corp = corps[0];
  if (!slugs.serverSlug) return { ok: true, corp, server: '' };
  if (bmRegistryLoadError()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못했습니다.' };
  const srv = listBmServersRaw().filter((x) => t(x.vcenterId) === corp.id && INB.serverSlug(x.name || x.host) === slugs.serverSlug);
  if (srv.length !== 1) return srv.length
    ? { ok: false, code: 'ambiguous-folder', status: 409, reason: '그 법인의 두 서버가 같은 폴더 이름을 씁니다 — 승인하지 않았습니다.' }
    : { ok: false, code: 'unknown-folder', status: 409, reason: '폴더 이름이 그 법인의 서버와 맞지 않습니다.' };
  return { ok: true, corp, server: srv[0].name || srv[0].host };
}

/** 승인 — 다시 읽어 **사람이 본 파일(sha) · 지문과 같을 때만** 저장소에 넣고 평문 파일을 지운다(지울 때도 같은 파일인지 다시 본다). */
export async function approveInbox({ relPath, fingerprint = '', sha = '', name, passphrase = '', features, by = '' } = {}) {
  const slugs = INB.slugsOf(relPath);
  if (!slugs) return { ok: false, code: 'bad-path', status: 400, reason: '받는 곳 안의 파일 경로가 아닙니다.' };
  const owner = await folderOwner(slugs);
  if (!owner.ok) return owner;
  const rd = INB.readForApproval(relPath, { expectSha: t(sha, 80), expectFingerprint: t(fingerprint, 80), passphrase });
  if (!rd.ok) return rd;
  const r = KS.addKey({ name, privateKey: rd.pem, passphrase, folderCorp: owner.corp.id, folderServer: owner.server, features: features === undefined ? [] : features }, { by });
  if (!r.ok) return r;
  const rm = INB.removeInboxFile(relPath, { expectSha: rd.sha });
  ST.addEvent({ kind: 'inbox-approved', corp: owner.corp.id, target: r.key.name, by, detail: `${r.key.fingerprint}${rm.ok ? '' : ' · 평문 파일 삭제 실패'}` });
  return { ok: true, key: r.key, ...(r.restored ? { restored: true } : {}), plaintextRemoved: !!rm.ok, ...(rm.ok ? {} : { plaintextLeft: true, removeError: rm.reason }) };
}

/** 지우기 — 사람이 본 파일(sha)과 같을 때만(그 사이 바뀐 파일을 보지 않고 지우지 않게 — 점검 C-6). */
export function discardInbox({ relPath, sha = '', by = '' } = {}) {
  const slugs = INB.slugsOf(relPath);
  if (!slugs) return { ok: false, code: 'bad-path', status: 400, reason: '받는 곳 안의 파일 경로가 아닙니다.' };
  const r = INB.removeInboxFile(relPath, { expectSha: t(sha, 80) });
  if (r.ok) ST.addEvent({ kind: 'inbox-discarded', target: t(relPath, 120), by });
  return r;
}

/* ── 법인 사용 중지 ───────────────────────────────────────────────────── */

/**
 * 사용 중지 — 지금 그 법인 서버의 id · 접속처를 함께 적는다(서버의 법인 칸을 비워 빠져나가지 못하게 — 점검 A-4 · B-1).
 * 등록부를 못 읽으면 법인만으로 건다(멈추는 쪽은 막지 않는다 — 응답이 그 사실을 밝힌다).
 */
export function stopCorp(corp, { by = '', reason = '' } = {}) {
  const c = t(corp, 128);
  const accById = accountLookup();
  const regErr = bmRegistryLoadError();
  const corpServers = regErr ? [] : listBmServersRaw().filter((s) => t(s.vcenterId) === c);
  const servers = corpServers.map((s) => ({ id: s.id, addr: addrKey(s.host, s.port, usernameOf(s, effAccount(s, accById).acc)) }));
  const r = ST.setCorpStop(c, { by, reason, servers });
  // 엣지가 수집하는 서버는 그 엣지의 키로 접속한다 — 이 노드의 중지는 거기에 닿지 않는다(사실대로 따로 센다).
  const edgeServers = corpServers.filter((s) => t(s.agent)).length;
  return r.ok ? { ...r, servers: servers.length - edgeServers, edgeServers, ...(regErr ? { registryUnreadable: true } : {}) } : r;
}
export function resumeCorp(corp, { by = '' } = {}) { return ST.clearCorpStop(t(corp, 128), { by }); }

/* ── 손상 · 포탈 밖 변경 뒤 다시 읽기(설정 소유자 + OTP) ───────────────── */
export function reloadState({ by = '' } = {}) { return ST.reloadSshAccessState({ by }); }
/** 키 저장소 파일을 새 기준으로 — 바꿔치기 표지를 풀고 첫 사용 대조를 다시 하게 한다. */
export function reloadKeyStore({ by = '' } = {}) {
  const r = KS.reloadKeyStoreFromDisk();
  REFS._resetVerifiedForTest();
  _seenDrift = null;
  if (r.ok) ST.addEvent({ kind: 'keystore-reloaded', by, detail: `키 ${r.keys}개` });
  return r;
}

/* ── 사용 기록 ────────────────────────────────────────────────────────── */
export function usageView({ fingerprint = '', limit = 200 } = {}) { return keyUsageView({ fingerprint, limit }); }

/* ── 주기 점검(기동 뒤 · 10분마다) ────────────────────────────────────── */
let _timer = null;
let _seenInbox = null;
let _seenDrift = null;
let _running = false;

/** 한 번 — 키 저장소 파일 대조 · 받는 곳의 새 파일 · 지워진 서버의 읽은 결과 정리 · 사용 기록 쓰기. 사건은 모아 한 번만 쓴다(점검 D-2 · C-7). */
export async function runSshAccessScan({ now = Date.now() } = {}) {
  if (_running) return { skipped: true };
  _running = true;
  try {
    const events = [];
    const drift = checkKeyDrift({ now });
    if (!_seenDrift) _seenDrift = new Set();
    // ‘본 표지’ 는 사건을 실제로 쓴 뒤에만 세운다(쓰기에 실패하면 다음 점검에서 다시 낸다 — 반증 D10).
    const seenDrift = []; const seenInbox = [];
    for (const id of drift.changed || []) {
      if (_seenDrift.has(`c:${id}`)) continue;
      seenDrift.push(`c:${id}`);
      const k = KS.keyById(id);
      events.push({ kind: 'key-changed-outside', corp: k?.folderCorp || '', target: k?.name || id, detail: k?.fingerprint || '' });
    }
    for (const a of drift.added || []) {
      if (_seenDrift.has(`a:${a.id}`)) continue;
      seenDrift.push(`a:${a.id}`);
      events.push({ kind: 'key-added-outside', target: a.name || a.id, detail: a.fingerprint || '' });
    }
    for (const id of drift.accountsChanged || []) {
      if (_seenDrift.has(`u:${id}`)) continue;
      seenDrift.push(`u:${id}`);
      const a = KS.accountById(id);
      events.push({ kind: 'account-changed-outside', corp: a?.corp || '', target: a?.name || id });
    }
    const corps = await corpList();
    const regErr = bmRegistryLoadError();
    const servers = regErr ? [] : listBmServersRaw();
    const ib = await INB.scanInbox({ corps, servers: servers.map((s) => ({ id: s.id, name: s.name || s.host, vcenterId: t(s.vcenterId) })) });
    if (!_seenInbox) _seenInbox = new Set(ST.listEvents({ limit: 300 }).filter((e) => e.kind === 'inbox-new').flatMap((e) => String(e.detail || '').split('\n')));
    const fresh = [];
    for (const it of ib.items) {
      if (it.code !== 'ready' && !it.needPassphrase) continue;
      const sig = `${it.relPath}|${it.sha || it.size}`;
      if (_seenInbox.has(sig)) continue;
      seenInbox.push(sig);
      fresh.push({ it, sig });
    }
    // 새 파일은 사건 하나로(파일마다 상태 파일을 다시 쓰지 않는다 — 점검 D-2). detail = 본 표지(재시작 뒤 다시 세지 않게).
    if (fresh.length) events.push({ kind: 'inbox-new', corp: fresh.length === 1 ? fresh[0].it.corp : '',
      target: `${fresh.length}개 — ${fresh.slice(0, 3).map((x) => x.it.relPath).join(' · ')}`, detail: fresh.map((x) => x.sig).join('\n') });
    const wrote = events.length ? ST.addEvents(events, { now }).ok : true;
    if (wrote) { for (const x of seenDrift) _seenDrift.add(x); for (const x of seenInbox) _seenInbox.add(x); }
    if (!regErr) INS.pruneInstalled(new Set(servers.map((s) => s.id)));
    flushKeyUsage({ now });
    return { ok: true, drift, inbox: ib.items.length, events: events.length };
  } finally { _running = false; }
}
/** 라우트용 — 점검을 시작만 하고 기다리지 않는다(요청을 오래 붙잡지 않게 — 점검 D-1). */
export function startSshAccessScanNow() {
  if (_running) return { ok: false, code: 'busy', status: 409, reason: '점검이 이미 진행 중입니다.' };
  runSshAccessScan().catch((e) => console.warn(`[ssh-access] 점검 실패: ${String(e?.message || e).slice(0, 160)}`));
  return { ok: true, started: true };
}

/** 기동 시 한 번 등록(index.js). 첫 실행은 firstDelayMs 뒤(기동 직후 부하를 피한다 — 키 원문 대조는 첫 사용 때 refs 가 따로 한다). */
export function startSshAccessScheduler({ firstDelayMs = 90_000 } = {}) {
  if (_timer) return;
  const run = () => { runSshAccessScan().catch((e) => console.warn(`[ssh-access] 주기 점검 실패: ${String(e?.message || e).slice(0, 160)}`)); };
  const first = setTimeout(() => { run(); _timer = setInterval(run, SCAN_EVERY_MS); _timer.unref?.(); }, firstDelayMs);
  first.unref?.();
  _timer = first;
}
export function _resetSshAccessServiceForTest() { if (_timer) { clearTimeout(_timer); clearInterval(_timer); } _timer = null; _seenInbox = null; _seenDrift = null; _running = false; }

/* ── v3.24 서버 접속 — 계층 지정(법인 › OS 종류 › 서버) · 공통 계정 · 한 대 먼저 확인(설계 docs/design/server-access §4.4 · §4.6) ── */

/** 그 계정으로 붙는 서버들(엣지가 수집하는 서버 제외). 전용 계정을 일부 기능에만 쓰는 서버는 물려받은 쪽도 본다. ef — 그 계정을 쓰는 쪽의 판정. */
export function serversUsing(accountId, servers = listBmServersRaw()) {
  const hit = (ef) => ef.accountId === accountId && (ef.source === 'own' || REFS.isInherited(ef.source));
  const out = [];
  for (const s of servers) {
    if (t(s.agent)) continue;
    const ef = REFS.accountSides(s).map((x) => x.ef).find(hit);
    if (ef) out.push({ s, ef });
  }
  return out;
}
/** 새 비밀번호를 먼저 확인할 서버의 차례 — 키를 고정한 서버는 뒤로: 공통 비밀번호를 평소에 쓰지 않아 맞는 새 비밀번호도 통하지 않을 수 있다(K-R4V-1). 물려받은 쪽으로 이 계정을 쓰는 서버의 키는 전용 계정의 것이라 보지 않는다. @param {Array<{s:object, ef:object}>} uses */
export function pinnedLast(uses) { const pinned = (x) => x.ef.source === 'own' && !!t(x.s.keyRef); return [...uses.filter((x) => !pinned(x)), ...uses.filter(pinned)]; }
/** 수집이 알아낸 OS(메모리 — 제안용). 모르면 ''. */
function detectedOsOf(s) { const k = osKindOf(s?.host); return k === 'linux' || k === 'windows' ? k : ''; }
/** 계정 단위 정지 — 화면용(current = 지금 비밀번호 판의 정지인가 · 아니면 비밀번호를 바꿔 이미 풀린 기록). */
function accountStopView(a) {
  const st = ST.accountStopFor(a.id);
  if (!st) return null;
  if (st.unreadable) return { unreadable: true };
  return { at: st.at, server: st.server, feature: st.feature, current: st.version === KS.accountSecretVersion(a), ...(st.cause === 'timeout' ? { cause: 'timeout' } : {}), ...(st.first ? { first: st.first } : {}) };   // first = 먼저 거부한 서버(server 는 확인하러 간 서버) · 3회차 F2: 정지 사유(거부 · 판정 시한)
}
/** 이 계정을 거부한 서버 — 화면용(없으면 null). */
function refusedView(a, serverOf) {
  const list = refusedOf(a, serverOf); if (!list.length) return null;
  return { n: list.length, names: list.slice(0, 5).map((x) => x.name || x.addr), at: list[0].at };
}
const LEVEL_TEXT = Object.freeze({ all: '법인', linux: 'Linux', windows: 'Windows' });
export const storesIssue = (what) => {
  if (KS.keyStoreLoadError()) return { ok: false, code: 'registry-unreadable', status: 503, reason: `SSH 키 저장소를 읽지 못해 ${what}` };
  if (bmRegistryLoadError()) return { ok: false, code: 'registry-unreadable', status: 503, reason: `OS 계정 등록부를 읽지 못해 ${what}` };
  if (ST.stateLoadError()) return { ok: false, code: 'state-unreadable', status: 503, reason: `서버 접속 상태 파일을 읽지 못해 ${what}` };
  return null;
};

/** 한 번 로그인해 보고 결과에 시작 번호(started)를 싣는다 — 거부보다 늦게 시작한 성공만 근거로 친다(accountTrust.js). 이 서버가 공통 계정을 거부한 기록은 넘는다: 사람이 이 서버를 골라 한 번 눌렀다. */
export async function loginOnce(s, o) { const started = loginStart(); return { ...(await tryLogin(s, o)), started }; }
/** 저장하기 **전에** 통한 로그인(loginOnce 의 결과 r)을 저장한 뒤 그 계정의 근거로 적는다 — 다음에 한 서버가 거부하면 이 서버로 확인한다. 키로 통한 것은 비밀번호의 근거가 아니다. */
export function noteAccountOk(s, accountId, r, via = '') {
  const a = KS.accountById(accountId); const v = KS.accountSecretVersion(a);
  if (a && v && r?.authKind === 'password') noteOk({ ...s, credAccountName: a.name }, a.id, String(v), r.started, via);
}

/**
 * 대상 전용 계정을 저장하기 **전에** 로그인해 본 결과를 저장한 뒤에 적는다(키볼트) — 접속 때와 같은 해석(withResolvedAuth)의 지문으로 적어 ‘마지막 성공’ 이 이어지고,
 *   앞선 비밀번호의 거부로 멈춰 있던 주기 수집은 자격 지문이 달라 스스로 풀린다(authGuard).
 */
export function noteOwnVerified(serverId, { by = '' } = {}) {
  const s = listBmServersRaw().find((x) => x.id === t(serverId, 64)); if (!s) return { recorded: false };
  const [r] = REFS.withResolvedAuth([{ ...s, inherit: undefined, ownFeatures: undefined }], { feature: 'conn-test' });
  return noteCredUse(r, { ok: true, feature: 'conn-test', trigger: 'manual', by });
}

/**
 * 바뀐 뒤 그 계정을 쓰게 되는 서버들 → 계정(+ 로그인 방식)마다 한 묶음. 저장 전에 **묶음마다 한 대씩** 로그인해 본다(지정 · 구분 전체 계정 · 구분 바꾸기 · 승인이 같은 규칙).
 * @param {Array<{s:object, ef:object}>} list ef — 바뀐 뒤의 판정(refs.effectiveAccountOf 의 sim)
 */
export function probeGroups(list) {
  const g = new Map();
  for (const x of list) { const k = `${x.ef.accountId}|${REFS.authOf(x.s, x.ef)}|${x.ef.via || ''}|${x.ef.port || ''}`; if (!g.has(k)) g.set(k, []); g.get(k).push(x); }
  return [...g.values()];
}
/**
 * 한 묶음에서 먼저 로그인해 볼 서버 — 사람이 고른 서버, 없으면 이 서버만의 비밀번호가 잠드는 서버보다 다른 서버로 먼저.
 *   그 계정을 **거부한 서버로는 저절로 확인하지 않는다**(누를 때마다 같은 서버에 거부될 비밀번호가 나갔다) — 그런 서버뿐이면 없다(stuckProbes 가 사람에게 묻는다).
 */
const pickProbe = (xs, vid, accById) => { const free = xs.filter((x) => !refusesNext(x, accById)); return xs.find((x) => x.s.id === vid) || free.find((x) => !leavesLine(x.s, accById.get(x.ef.accountId), x.ef)) || free[0]; };
/** 고를 서버가 그 계정을 거부한 서버뿐인 묶음이 있으면 ‘먼저 확인할 서버를 고르세요’ 의 까닭과 후보(없으면 null). OTP 를 쓰기 전에 묻는다. @param {string} who 그 서버들을 부르는 이름 */
export function stuckProbes(groups, vid, who) {
  const accById = accountLookup(); const xs = groups.filter((g) => !pickProbe(g, vid, accById)).flat(); if (!xs.length) return null;
  return { reason: `${who} 서버 ${xs.length}대는 모두 쓰게 될 공통 계정을 거부한 서버입니다(${xs.slice(0, 5).map((x) => x.s.name || x.s.host).join(' · ')}) — 서버 쪽을 고쳤으면 그중 한 대를 골라 먼저 로그인해 보세요.`, candidates: candidatesOf(xs) };
}
/**
 * 한 묶음에서 고른 서버(pickProbe)로 한 번 로그인하고 결과를 적는다(사용 기록 · 거부의 판정 · 성공이면 확인 기록 + 그 판의 정지 풀기).
 * @returns {Promise<{ok:boolean, server:string, account:string, r:object, tell:string}>} tell — 거부를 어떻게 처리했는지(실패 글 뒤에 붙인다 — outcome.outcomeText)
 */
export async function probeOne(xs, { accById, verifyServerId = '', by = '', why = '저장 전 확인 성공', mark = true, maySend = null } = {}) {
  const { s, ef } = pickProbe(xs, t(verifyServerId, 64), accById) || xs[0];
  const acc = accById.get(ef.accountId); const server = s.name || s.host;
  if (!acc) return { ok: false, server, account: '', tell: '', r: { ok: false, kind: 'account-missing', reason: REFS.AUTH_ERROR['account-missing'] } };
  const split = () => { const x = bmServerRawOf(s.id); return !!x && !!REFS.splitOfAccount(x, acc.id) && !lineIsShared(x, acc.id); }; const had = split();   // 일괄 변경은 바꾸기 전에 공통 비밀번호와 같은 값의 줄을 먼저 둔다 — 그때의 거부는 공통 비밀번호가 틀린 것이다
  const r = await loginOnce(s, { accountId: acc.id, auth: REFS.authOf(s, ef), via: ef.via || '', port: ef.port || null, maySend }); if (r.withheld) return { ok: false, withheld: true, server, account: acc.name, r, tell: '' };   // 보내지 않았다 — 적을 것이 없다
  const moved = !r.ok && !had && split();   // 로그인하는 사이 일괄 변경이 이 서버만의 비밀번호를 두었다 — 그 거부로 공통 계정을 멈추지 않는다(아직 이 계정을 쓰지 않는 서버도 시험하므로 leftAccount 로 묻지 않는다)
  const n = await noteCredOutcome({ ...s, credAccountId: acc.id, credAccountName: acc.name, ...(r.secretVersion != null ? { credVersion: r.secretVersion } : {}), keyFingerprint: r.keyFingerprint || '' },
    { ok: !!r.ok, rejected: !r.ok && r.kind === 'auth-rejected', code: r.kind, notSent: r.notSent, feature: 'conn-test', trigger: 'manual', by, started: r.started, via: ef.via, passwordSent: r.passwordSent === true, loggedIn: r.loggedIn === true, unsent: r.pwState === 'unsent', moved });
  if (r.ok && mark && (r.secretVersion || KS.isKvAccId(acc.id))) {
    KS.markAccountVerified(acc.id, { serverName: server, secretVersion: r.secretVersion || '' });
    if (r.secretVersion && n.latest) ST.clearAccountStop(acc.id, { by, accountName: acc.name, why, version: r.secretVersion });   // 2회차 Q3: 확인한 판의 정지만 · latest: 확인하는 사이 다른 서버가 거부해 걸린 정지는 풀지 않는다
  }
  return { ok: !!r.ok, server, account: acc.name, r, refusedHere: n.refusedHere === true, tell: r.ok ? '' : moved && r.kind === 'auth-rejected' ? ' 그 사이 일괄 변경이 이 서버의 비밀번호를 바꿔 이 거부는 세지 않았습니다 — 계정은 멈추지 않았습니다.' : outcomeText(n, { names: true, ...hereOf(bmServerRawOf(s.id), acc.id) }) };
}

/**
 * 계층 지정 쓰기(설정 소유자 등급 + 본인 OTP 라우트 뒤). accountId 빈 값 = 지우기.
 *  · 계정: OS 공통 계정 · 바꿔치기 아님 · 법인이 같거나 전 법인 · OS 단계면 OS 계열이 같다.
 *  · 이 지정을 지금 물려받게 되는 승인된 서버가 있으면 **그중 한 대(verifyServerId)로 먼저 로그인**해 본다 — 실패하면 저장하지 않는다.
 * @returns {Promise<object>} { ok, affected, verified? }
 */
export async function setAssignment({ corp, level, accountId = '', auth = '', via = '', port = null, verifyServerId = '', by = '', dryRun = false, still = () => null } = {}) {   // still — 저장 직전에 부른다: 부른 쪽이 본 것이 그 사이 바뀌었으면 거절
  const si = storesIssue('바꾸지 않았습니다'); if (si) return si;
  const c = t(corp, 128);
  if (!(await corpList()).some((x) => x.id === c)) return { ok: false, code: 'bad-corp', status: 404, reason: '그런 법인(vCenter)이 없습니다.' };
  if (!ST.ASSIGN_LEVELS.includes(level)) return { ok: false, code: 'bad-level', reason: '단계는 법인 · Linux · Windows 중 하나입니다.' };
  const aid = t(accountId, 32);
  const accById = accountLookup();
  let acc = null;
  if (aid) {
    acc = KS.isKvAccId(aid) ? null : accById.get(aid);   // 구분 전체 계정은 묶음에 지정하지 않는다(그 법인 × 구분에 걸린다)
    if (!acc || acc.kind !== 'os') return { ok: false, code: 'account-missing', status: 404, reason: 'OS 공통 계정을 찾을 수 없습니다.' };
    if (KS.isAccountTampered(acc.id)) return { ok: false, code: 'account-tampered', status: 409, reason: REFS.AUTH_ERROR['account-tampered'] };
    if (acc.corp && acc.corp !== c) return { ok: false, code: 'account-other-corp', status: 409, reason: '다른 법인의 공통 계정은 이 법인에 지정할 수 없습니다(전 법인 공용 계정 또는 이 법인 계정만).' };
    if (level !== 'all' && KS.accountFamily(acc) !== level) return { ok: false, code: 'account-os', status: 409, reason: `${LEVEL_TEXT[level]} 단계에는 ${LEVEL_TEXT[level]} 계정만 지정할 수 있습니다.` };
    if (!acc.password && !acc.keyRef) return { ok: false, code: 'no-secret', status: 409, reason: '키도 비밀번호도 없는 계정입니다.' };
    if (via === 'winrm' && level !== 'windows') return { ok: false, code: 'bad-via', status: 400, reason: 'WinRM 은 Windows 단계에만 정할 수 있습니다.' };
    if (via === 'winrm' && !acc.password) return { ok: false, code: 'winrm-needs-password', status: 409, reason: REFS.AUTH_ERROR['winrm-needs-password'] };
  }
  const now = {};
  for (const lv of ST.ASSIGN_LEVELS) { const x = ST.assignFor(c, lv); if (x && !x.unreadable) now[lv] = x; }
  const after = { ...now };
  if (acc) after[level] = { account: acc.id, auth: auth === 'password' ? 'password' : '', via: level === 'windows' ? via : '', port }; else delete after[level];
  // 지정을 바꾼 뒤 승인된 서버가 무엇을 쓰게 되는가 — 접속 판정과 같은 함수(sim). 단계를 따로 흉내 내면 사용자 구분 · 기본 구분처럼 새 단계가 생길 때 어긋난다.
  const useOf = (s, levels) => { const ef = REFS.effectiveAccountOf(s, { shared: true, sim: { assign: { corp: c, levels } } }); return { s, ef, lv: REFS.isInherited(ef.source) ? ef.level : '' }; };
  const rows = listBmServersRaw().filter((s) => t(s.vcenterId) === c && !t(s.agent) && inheritActive(s)).map((s) => ({ was: useOf(s, now), x: useOf(s, after) })).filter(({ was, x }) => was.lv === level || x.lv === level);
  const willUse = rows.filter(({ x }) => x.lv === level).map(({ x }) => x);
  // 다른 단계로 옮겨 가는 서버(지우기 · OS 계열이 다른 계정으로 바꾸기) — 점검 1회차 S2: 그 단계의 계정을 한 번도 대 보지 않은 서버들로 다음 주기에 한꺼번에 비밀번호가 가지 않게 여기서도 한 대씩 확인한다.
  const movers = rows.filter(({ x }) => x.lv && x.lv !== level).map(({ x }) => x);
  const probes = probeable([...willUse, ...movers]);   // 이 서버만의 비밀번호로 붙을 서버로는 확인하지 않는다(그런 서버뿐이면 지금 쓰는 서버가 없는 것과 같다)
  const others = leaving([...willUse, ...movers]); const say = splitOtherOf(others);   // 옮기면 이 서버만의 비밀번호가 잠드는 서버 — 막지 않고 말하고, 후보에서 뒤로 보낸다
  // 계정이 바뀌는 서버를 일괄 비밀번호 변경이 지금 바꾸는 중이면 하지 않는다(승인과 같은 규칙 — 접속하기 전과 쓰기 직전)
  const changing = rows.filter(({ was, x }) => was.ef.accountId !== x.ef.accountId).map(({ x }) => x.s); const busy = await busyGate(); const b0 = busy(changing, CHANGING); if (b0) return b0;
  const upText = [...new Set(movers.map((x) => `${x.lv === 'all' ? '위 단계' : '기본 구분'} 계정(${accById.get(x.ef.accountId)?.name || '—'})`))].join(' · ');
  let verified = null;
  if (probes.length) {
    const vid = t(verifyServerId, 64);
    if (!probes.some((x) => x.s.id === vid)) {
      const w = probeable(willUse); const list = w.length ? w : probeable(movers);
      return { ok: false, code: 'need-verify', status: 409, candidates: candidatesOf(list, others), ...say,
        reason: w.length ? `이 지정을 지금 물려받는 서버 ${w.length}대 중 한 대를 골라 먼저 로그인해 보세요(저장 전 확인).`
          : `이 지정을 ${acc ? '바꾸면' : '지우면'} 서버 ${movers.length}대가 ${upText}으로 옮겨 갑니다 — 그중 한 대를 골라 먼저 로그인해 보세요(저장 전 확인).` };
    }
    const groups = probeGroups(probes); const stuck = stuckProbes(groups, vid, '이 지정으로 계정이 바뀌는'); if (stuck) return { ok: false, code: 'need-verify', status: 409, ...stuck, ...say };
    if (dryRun) return { ok: true, dry: true };
    const done = [];
    for (const xs of groups.sort((a, b) => Number(b.some((x) => x.s.id === vid)) - Number(a.some((x) => x.s.id === vid)))) {
      const p = await probeOne(xs, { accById, verifyServerId: vid, by, why: '계층 지정 저장 전 확인 성공' }); const moving = xs[0].lv !== level;
      if (!p.ok) return { ok: false, code: 'verify-failed', status: 409, reason: `${p.server} 에서 ${moving ? `${xs[0].lv === 'all' ? '위 단계' : '기본 구분'} 계정(${p.account})으로 ` : ''}확인하지 못해 지정을 ${acc ? '저장하지' : '지우지'} 않았습니다 — ${p.r.reason || p.r.kind}${p.tell}`, verified: { server: p.server, ok: false, kind: p.r.kind }, ...say };
      done.push({ server: p.server, ok: true, kind: p.r.kind, ...(moving ? { account: p.account } : {}) });
    }
    verified = { ...done[0], server: done.map((x) => x.server).join(' · ') };
  }
  if (dryRun) return { ok: true, dry: true };
  const b1 = busy(changing, CHANGING); if (b1) return { ...b1, ...(verified ? { verified } : {}) };
  if (verified && ST.ASSIGN_LEVELS.some((lv) => { const x = ST.assignFor(c, lv); return x?.unreadable || (x?.account || '') !== (now[lv]?.account || ''); })) return { ok: false, code: 'moved', status: 409, reason: '확인하는 사이 이 법인의 지정이 바뀌었습니다 — 바꾸지 않았습니다. 화면을 다시 읽으세요.', verified };
  const mv = still(); if (mv) return { ...mv, ...(verified ? { verified } : {}) };
  const w = ST.setAssign(c, level, acc ? { account: acc.id, auth, via: level === 'windows' && via === 'winrm' ? 'winrm' : '', port: level === 'windows' && via === 'winrm' ? port : null } : null, { by });
  if (!w.ok) return w;
  return { ok: true, affected: rows.length, willUse: willUse.length, ...(verified ? { verified } : {}), ...say };
}

/**
 * 물려받기 승인(서버 여러 대) — 설정 소유자 등급 + 본인 OTP 라우트 뒤. clearOwn = ‘물려받기로 되돌리기’(서버 자기 자격을 떼면서).
 *  · 화면이 본 접속처(expectAddrs[id])를 서버마다 돌려받는다(낡은 화면 — setBmServerKeyRef 와 같은 규칙).
 *  · 화면이 본 승인 키(expectKeys[id] — 주소 · 포트 · OS · 법인)도 돌려받는다(반증 F8 — 본 뒤 OS · 법인이 바뀌면 다른 단계를 승인하게 된다).
 *  · 승인으로 지금 계정을 쓰게 되는 서버가 있으면 **계정(+ 로그인 방식)마다 한 대씩 먼저 로그인**해 본다(verifyServerId 가 그 묶음에 있으면 그 서버) —
 *    하나라도 실패하면 아무것도 승인하지 않는다(반증 F6 — Linux · Windows 를 함께 고르면 둘째 계정이 확인 없이 승인됐다). 계정이 4개를 넘으면 나눠 승인하게 한다.
 */
const APPROVE_MAX_ACCOUNTS = 4;
/** 승인에 함께 적는 법인 — 구분 전체 계정은 승인할 때의 법인이 지금과 같아야 물려받는다(vCenter 를 다른 법인으로 옮기는 일은 OTP 없이 된다). */
export const dcOf = datacenterOfServer;
/** 무엇으로 붙게 되는가의 지문 — 계정 · 비밀번호 판 · 방식. 확인 로그인(길면 30초) 앞뒤를 견줘, 그 사이 바뀐 계정을 ‘확인했다’ 고 승인하지 않게. */
export const useSig = (ef) => (REFS.isInherited(ef?.source) ? JSON.stringify([ef.source, ef.accountId, KS.accountSecretVersion(KS.accountById(ef.accountId)) || '', KS.accountById(ef.accountId)?.keyRef || '', ef.auth || '', ef.via || '', ef.port ?? null]) : `none:${ef?.issue || ''}`);
/** still — 로그인하고 돌아와 승인을 적기 바로 앞에서 부른다: 거절할 까닭(그대로 답이 된다)이거나 null(키볼트 가져오기의 접속 시험만 넘긴다). */
export async function approveInherit({ ids = [], expectAddrs = {}, expectKeys = {}, clearOwn = false, verifyServerId = '', by = '', dryRun = false, still = () => null, maySend = null } = {}) {   // maySend — 가져오기만 넘긴다: 확인 로그인의 비밀을 보내기 바로 앞에서 묻는다(util/sendGuard.js)
  const si = storesIssue('승인하지 않았습니다'); if (si) return si;
  const list = [...new Set((Array.isArray(ids) ? ids : []).map((x) => t(x, 64)).filter(Boolean))].slice(0, 1000);
  if (!list.length) return { ok: false, code: 'no-servers', reason: '서버를 고르세요.' };
  const byId = new Map(listBmServersRaw().map((s) => [s.id, s]));
  const accById = accountLookup();
  const targets = [];
  for (const id of list) {
    const s = byId.get(id);
    if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다(그 사이 지워짐).' };
    if (t(s.agent)) return { ok: false, code: 'edge-delegated', status: 409, reason: `${s.name || s.host} 는 엣지가 수집하는 서버입니다 — 그 엣지 포탈에서 정합니다.` };
    const ea = typeof expectAddrs === 'object' && expectAddrs ? expectAddrs[id] : null;
    if (typeof ea !== 'string' || ea !== regAddrOf(s)) return { ok: false, code: 'moved', status: 409, reason: `${s.name || s.host} 의 주소 · 포트 · 계정이 화면과 다릅니다 — 화면을 다시 읽으세요.` };
    const ek = typeof expectKeys === 'object' && expectKeys ? expectKeys[id] : null;
    if (typeof ek !== 'string' || ek !== inheritKeyOf(s)) return { ok: false, code: 'moved', status: 409, reason: `${s.name || s.host} 의 OS 종류 · 법인이 화면과 다릅니다 — 화면을 다시 읽으세요.` };
    if (!clearOwn && hasOwnCred(s) && !isSplitOwn(s)) return { ok: false, code: 'has-own', status: 409, reason: `${s.name || s.host} 는 따로 정한 계정이 있습니다 — ‘물려받기로 되돌리기’ 로 승인하세요.` };
    // 승인 뒤 쓸 계정(시뮬레이션 — 승인 칸만 세운 사본으로 같은 판정)
    const sim = approvedCopy(s, clearOwn);
    const ef = REFS.effectiveAccountOf(sim, { shared: true });
    // 키볼트: 구분을 모르거나 저장소 · 법인 목록을 못 읽어 무엇을 쓰게 될지 모르면 승인하지 않는다(모름은 ‘계정 없음’ 이 아니다)
    if (ef.issue || ef.unreadable) return { ok: false, code: ef.issue || 'state-unreadable', status: ef.issue?.endsWith('unreadable') || ef.unreadable ? 503 : 409, reason: `${s.name || s.host} — 승인하지 않았습니다. ${REFS.AUTH_ERROR[ef.issue || 'account-state-unreadable']}` };
    // 확인 로그인의 방식은 **승인 뒤의 서버**로 정한다 — 되돌리기는 인증 고정(osAuth)도 떼므로, 떼기 전의 줄로 물으면 키로 붙게 될 서버에 공통 비밀번호를 보내고 그 결과로 승인했다
    targets.push({ s: { ...s, osAuth: sim.osAuth }, ef, sim, sig: useSig(ef) });
  }
  const busy = await busyGate(); const b0 = busy(targets.map((x) => x.s)); if (b0) return b0;
  const using = targets.filter((x) => REFS.isInherited(x.ef.source));
  const others = leaving(using); const say = splitOtherOf(others);
  const probing = probeable(using);   // 먼저 확인할 수 있는 서버 — 그 계정의 이름에 이 서버만의 비밀번호를 쓰는 서버는 뺀다
  const groups = probeGroups(probing);   // 계정(+ 로그인 방식)마다 그 계정을 쓰게 되는 서버들
  if (groups.length > APPROVE_MAX_ACCOUNTS) return { ok: false, code: 'too-many-accounts', status: 409, reason: `고른 서버들이 쓰게 될 공통 계정이 ${groups.length}개입니다 — ${APPROVE_MAX_ACCOUNTS}개 이하로 나눠 승인하세요(계정마다 한 대씩 먼저 확인합니다).` };
  // 점검 2회차 W2-1(Chromium 재현): 고른 확인 서버가 승인으로 계정을 쓰게 되는 서버가 아니면 조용히 첫 대로 바꾸지 않는다 — 후보를 돌려준다(빈 값 = ‘고른 서버의 첫 대’)
  const vid = t(verifyServerId, 64);
  if (vid && probing.length && !probing.some((x) => x.s.id === vid)) {
    return { ok: false, code: 'need-verify', status: 409, reason: `먼저 확인할 서버는 승인으로 공통 계정을 쓰게 되는 서버 ${probing.length}대 중에서 고르세요(계정마다 한 대).`, candidates: candidatesOf(probing, others), ...say };
  }
  // 고르지 않은 묶음 — 그 계정을 거부한 서버로는 저절로 확인하지 않는다. 그런 서버뿐이면 사람이 고르게 한다(OTP 를 쓰기 전에).
  const stuck = stuckProbes(groups, vid, '고른'); if (stuck) return { ok: false, code: 'need-verify', status: 409, ...stuck, ...say };
  if (dryRun) return { ok: true, dry: true };
  const verifiedAll = [];
  for (const xs of groups) {
    const p = await probeOne(xs, { accById, verifyServerId, by, mark: false, maySend }); if (p.withheld) return { ok: false, code: 'slipped', status: 409, withheld: true, reason: p.r.reason };
    if (p.r.kind === 'account-missing') return { ok: false, code: 'account-missing', status: 409, reason: REFS.AUTH_ERROR['account-missing'] };
    if (!p.ok) return { ok: false, code: 'verify-failed', status: 409, reason: `${p.server}(${p.account}) 에서 확인하지 못해 아무것도 승인하지 않았습니다 — ${p.r.reason || p.r.kind}${p.tell}`, verified: { server: p.server, account: p.account, ok: false, kind: p.r.kind, ...(p.r.passwordSent ? { passwordSent: true } : {}) }, verifiedAll, ...say };
    verifiedAll.push({ server: p.server, account: p.account, ok: true, kind: p.r.kind });
  }
  const verified = verifiedAll.length ? { ...verifiedAll[0], server: verifiedAll.map((v) => v.server).join(' · ') } : null;
  const b1 = busy(targets.map((x) => x.s)); if (b1) return { ...b1, ...(verified ? { verified, verifiedAll } : {}) };   // 확인하는 사이 시작했다 — 한 대도 승인하지 않는다
  if (verified && targets.some((x) => useSig(REFS.effectiveAccountOf({ ...x.sim, inherit: { key: inheritKeyOf(x.s), dc: dcOf(x.s) } }, { shared: true })) !== x.sig)) return { ok: false, code: 'moved', status: 409, reason: '확인하는 사이 계정이 바뀌었습니다 — 아무것도 승인하지 않았습니다. 화면을 다시 읽으세요.', verified, verifiedAll };
  const mv = still(); if (mv) return { ...mv, ...(verified ? { verified, verifiedAll } : {}) };
  // 점검 2회차 Q2: 승인 여러 대는 등록부 한 번 쓰기(서버마다 persist 하면 666대에 이벤트 루프 1.7~3.6초 정지 — 재현)
  const w = setBmServersInherit(targets.map(({ s }) => ({ id: s.id, expectAddr: regAddrOf(s), expectKey: inheritKeyOf(s), dc: dcOf(s) })), { clearOwn: !!clearOwn, by });
  if (!w.done.length && w.code) return { ok: false, code: w.code, status: w.status || 503, reason: w.reason, ...(verified ? { verified, verifiedAll } : {}) };
  const nameOf = new Map(targets.map(({ s }) => [s.id, s.name || s.host]));
  const done = w.done; const failed = w.failed.map((f) => ({ ...f, name: nameOf.get(f.id) || f.id }));
  return { ok: failed.length === 0, approved: done.length, ...(failed.length ? { code: 'partial', status: 409, reason: `${failed.length}대는 승인하지 못했습니다.`, failed } : {}), ...(verified ? { verified, verifiedAll } : {}), using: using.length, ...say };
}

/** 승인 거두기(서버 하나) — 그 서버는 계층 지정을 쓰지 않는다(따로 정한 계정이 없으면 ‘미설정’). */
export function revokeInherit({ serverId, expectAddr = null, by = '' } = {}) {
  if (bmRegistryLoadError()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못했습니다.' };
  const s = listBmServersRaw().find((x) => x.id === t(serverId, 64));
  if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다.' };
  if (typeof expectAddr !== 'string' || !expectAddr) return { ok: false, code: 'need-addr', status: 400, reason: '화면에서 본 서버 접속처가 없습니다 — 화면을 다시 읽으세요.' };
  const w = setBmServerInherit(s.id, { on: false, expectAddr, by });
  return w.ok ? { ok: true } : w;
}

/** ‘따로 정하기 — 다른 공통 계정’(chooseServerKey 와 같은 꼴): 같은 주소에 계정만 바꾸고 한 번 접속해 본 뒤 실패하면 되돌린다. 일괄 비밀번호 변경이 바꾸는 중인 서버면 하지 않는다(busyGate). */
export async function chooseServerAccount({ serverId, accountId, expectAddr = null, by = '' } = {}) {
  const si = storesIssue('바꾸지 않았습니다'); if (si) return si;
  const s = listBmServersRaw().find((x) => x.id === t(serverId, 64));
  if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다.' };
  if (t(s.agent)) return { ok: false, code: 'edge-delegated', status: 409, reason: '엣지가 수집하는 서버입니다 — 계정은 그 엣지 포탈에서 고릅니다.' };
  if (typeof expectAddr !== 'string' || !expectAddr) return { ok: false, code: 'need-addr', status: 400, reason: '화면에서 본 서버 접속처가 없습니다 — 화면을 다시 읽은 뒤 고르세요.' };
  const acc = KS.isKvAccId(accountId) ? null : KS.accountById(t(accountId, 32));   // 구분 전체 계정은 서버에 직접 묶지 않는다(법인 × 구분으로만 걸린다)
  if (!acc || acc.kind !== 'os') return { ok: false, code: 'account-missing', status: 404, reason: 'OS 공통 계정을 찾을 수 없습니다.' };
  if (KS.isAccountTampered(acc.id)) return { ok: false, code: 'account-tampered', status: 409, reason: REFS.AUTH_ERROR['account-tampered'] };
  if (acc.corp && t(s.vcenterId) && acc.corp !== t(s.vcenterId)) return { ok: false, code: 'account-other-corp', status: 409, reason: '다른 법인의 공통 계정입니다.' };
  if ((s.os === 'linux' || s.os === 'windows') && KS.accountFamily(acc) !== s.os) return { ok: false, code: 'account-os', status: 409, reason: REFS.AUTH_ERROR['account-os'] };
  const say = splitOtherOf(leavesLine(s, acc) ? [s] : []);
  const busy = await busyGate(); const b0 = busy([s]); if (b0) return b0;
  const here = hereOf(s, acc.id);   // 되돌리면 바꾸기 전 그대로다 — 이미 이 계정의 비밀번호로 붙던 서버면 거부가 그 서버를 멈춘다
  const w = setBmServerCredRef(s.id, acc.id, { expectAddr });
  if (!w.ok) return w;
  const after = listBmServersRaw().find((x) => x.id === s.id);
  const test = after ? await testServer(after, { by, here }) : { ok: false, kind: 'gone', reason: '서버가 그 사이 지워졌습니다.' };
  const b1 = busy([s]);
  if (test.ok && !b1) return { ok: true, test, ...say };
  // 바꾸는 중으로 드러나면 이번 지정만 거둔다 — 그 회차가 이 서버에 둔 줄(이 서버만의 비밀번호)은 건드리지 않는다(바뀐 비밀번호를 가진 유일한 자리가 된다)
  const back = restoreBmServerAccess(s.id, w.previous);
  if (b1) return { ...b1, test, reverted: back.ok, ...(back.ok ? { reason: `확인하는 사이 일괄 비밀번호 변경이 이 서버를 바꾸기 시작해 이전 설정으로 되돌렸습니다 — 끝난 뒤 다시 누르세요.` } : { reason: `확인하는 사이 일괄 비밀번호 변경이 이 서버를 바꾸기 시작했고, 이전 설정으로 되돌리지도 못했습니다 — ${back.reason}`, revertError: back.reason }) };
  return back.ok
    ? { ok: false, code: 'test-failed', status: 409, reason: `고른 계정으로 확인하지 못해 이전 설정으로 되돌렸습니다 — ${test.reason || test.kind}`, test, reverted: true, ...say }
    : { ok: false, code: 'test-failed', status: 409, reason: `고른 계정으로 확인하지 못했고 이전 설정으로 되돌리지도 못했습니다 — ${test.reason || test.kind}${stays(s.id, acc.id, test, here.uses, back)}`, test, reverted: false, revertError: back.reason, ...say };
}

/**
 * ‘공통 비밀번호로 되돌리기’ — 이 서버만의 비밀번호(등록부 splits)를 지워 다시 공통 계정의 비밀번호로 붙게 한다(설정 소유자 등급 + 본인 OTP 라우트 뒤).
 *  · 지우기 **전에** 공통 비밀번호로 그 서버에 한 번 로그인해 본다 — 통했을 때만 지운다(먼저 지우면 다음 수집이 틀린 비밀번호를 보내 거부된다 — 확인할 다른 서버가 없으면 같은 계정의 서버 전부가 멈춘다). 다시 시도하지 않는다.
 *  · 거부돼도 공통 계정을 멈추지 않는다(moved — 그 서버의 비밀번호가 다른 것뿐이다). 공통 계정이 이미 정지 중이면 보내지 않는다.
 *  · 일괄 비밀번호 변경이 이 서버를 바꾸는 중이면 하지 않는다(지금은 공통 비밀번호가 통해도 곧 바뀐다).
 *  · 확인하는 사이 공통 계정의 비밀번호나 이 서버의 계정이 바뀌었으면 지우지 않는다(`changed`).
 * @returns {Promise<object>} { ok, test } — 실패면 code · reason · status · test
 */
export async function useSharedPassword({ serverId, expectAddr = null, by = '', dryRun = false } = {}) {
  const si = storesIssue('바꾸지 않았습니다'); if (si) return si;
  const s = listBmServersRaw().find((x) => x.id === t(serverId, 64));
  if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다.' };
  if (t(s.agent)) return { ok: false, code: 'edge-delegated', status: 409, reason: '엣지가 수집하는 서버입니다 — 그 엣지 포탈에서 되돌립니다.' };
  if (typeof expectAddr !== 'string' || !expectAddr) return { ok: false, code: 'need-addr', status: 400, reason: '화면에서 본 서버 접속처가 없습니다 — 화면을 다시 읽으세요.' };
  if (expectAddr !== regAddrOf(s)) return { ok: false, code: 'moved', status: 409, reason: '이 서버의 주소 · 포트 · 계정이 화면과 다릅니다 — 화면을 다시 읽으세요.' };
  // 전용 계정을 일부 기능에만 쓰는 서버(키볼트)는 줄이 물려받은 쪽에 걸려 있을 수 있다 — 줄이 걸린 쪽의 계정으로 보고, 확인한 뒤에도 같은 쪽을 다시 본다
  const side = REFS.accountSides(s).map(({ shared, ef }) => ({ shared, ea: ef, acc: KS.accountById(t(ef.accountId, 32)) })).find((x) => x.acc && REFS.splitOfAccount(s, x.acc.id));
  if (!s.split || !side) return { ok: false, code: 'not-split', status: 409, reason: '이 서버는 지금 이 서버만의 비밀번호를 쓰지 않습니다 — 화면을 다시 읽으세요.' };
  const { ea, acc } = side;
  const busy = await busyGate(); const b0 = busy([s]); if (b0) return b0;
  if (dryRun) return { ok: true, dry: true };
  const r = await loginOnce(s, { accountId: acc.id, auth: 'password', via: ea.via || '', port: ea.port || null });
  await noteCredOutcome({ ...s, credAccountId: acc.id, credAccountName: acc.name, ...(r.secretVersion != null ? { credVersion: r.secretVersion } : {}), keyFingerprint: '' },
    { ok: !!r.ok, rejected: !r.ok && r.kind === 'auth-rejected', code: r.kind, notSent: r.notSent, feature: 'conn-test', trigger: 'manual', by, started: r.started, via: ea.via, moved: true });
  const test = { ok: !!r.ok, kind: r.kind, ...(r.reason ? { reason: r.reason } : {}) };
  if (!r.ok) return { ok: false, code: 'test-failed', status: 409, reason: `공통 비밀번호로 확인하지 못해 이 서버만의 비밀번호를 그대로 두었습니다 — ${r.reason || r.kind}`, test };
  const b1 = busy([s]); if (b1) return { ...b1, test };
  // 통한 것은 **그때의** 공통 비밀번호다 — 확인하는 사이 공통 계정의 비밀번호나 이 서버의 계정이 바뀌었으면, 지운 뒤 나가는 것은 그 서버가 받아들인 적 없는 값이다(로그인 이름을 바꾸면 비밀번호도 새 판이다).
  //   통한 판을 모르면(null) 같다고 치지 않는다 · 지워진 계정의 판은 빈 글자다. 여기서 지우기까지 await 를 두지 말 것(대조한 뒤 다시 바뀐다).
  const nowS = bmServerRawOf(s.id); const nowEa = nowS ? REFS.effectiveAccountOf(nowS, { shared: side.shared }) : { source: 'none' };
  const same = KS.accountSecretVersion(KS.accountById(acc.id)) === r.secretVersion && nowEa.source !== 'none' && nowEa.accountId === acc.id;
  if (nowS && !same) return { ok: false, code: 'changed', status: 409, reason: '확인하는 사이 공통 계정의 비밀번호나 이 서버의 계정이 바뀌었습니다 — 다시 누르세요.', test };
  const w = dropBmServerSplit(s.id, { expect: { acct: s.split.acct, at: s.split.at }, expectAddr });
  return w.ok ? { ok: true, test } : { ...w, test };
}

/**
 * 서버 OS 종류(여러 대 · 한 번 쓰기). os = 'linux' | 'windows' | ''(미지정) | 'detected'(수집이 알아낸 OS — OS 종류가 비어 있는 서버만 · 저절로 바꾸지 않는다).
 * OS 가 바뀌면 그 서버의 물려받기 승인은 효력을 잃는다(registry.inheritActive — 다시 승인해야 한다 · 응답 inheritLost 가 대수를 말한다).
 */
export function setServersOs({ ids = [], os = '' } = {}) {
  if (bmRegistryLoadError()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못했습니다.' };
  const want = new Set((Array.isArray(ids) ? ids : []).map((x) => t(x, 64)).filter(Boolean));
  if (!want.size) return { ok: false, code: 'no-servers', reason: '서버를 고르세요.' };
  const v = t(os, 16);
  if (v && v !== 'detected' && !SERVER_OS.includes(v)) return { ok: false, code: 'bad-os', reason: 'OS 는 Linux · Windows · 미지정 중 하나입니다.' };
  const list = listBmServersRaw().filter((s) => want.has(s.id));
  const map = {}; const clear = [];
  for (const s of list) {
    if (v === 'detected') { if (!s.os) { const d = detectedOsOf(s); if (d) map[s.id] = d; } }
    else if (v) { if (s.os !== v) map[s.id] = v; }
    else if (s.os) clear.push(s.id);
  }
  const lost = list.filter((s) => inheritActive(s) && (Object.hasOwn(map, s.id) || clear.includes(s.id))).length;
  let changed = 0;
  for (const id of clear) map[id] = '';   // 점검 2회차 Q2: 미지정으로도 한 번 쓰기(서버마다 persist 하지 않는다)
  if (Object.keys(map).length) { const w = setBmServersOs(map); if (!w.ok) return w; changed += w.changed; }
  return { ok: true, changed, skipped: list.length - changed, inheritLost: lost };
}

/**
 * 공통 계정 저장(서버 접속 화면 — 설정 소유자 등급 + 본인 OTP 뒤). 새 비밀번호를 넣고 그 계정을 쓰는 서버가 있으면
 * **그중 한 대(verifyServerId)로 저장 전에 로그인해 본다**(저장하지 않은 비밀번호로 — 실패하면 저장하지 않는다 · 다시 시도하지 않는다).
 * 판정(이름 · OS · 도메인 · 암호화 정책 · 쓰는 서버 · 계층 지정 충돌)은 keyStore.saveAccount(dryRun) · refs.accountUseIssue 그대로.
 */
export async function saveAccountChecked({ input = {}, verifyServerId = '', by = '', dryRun = false } = {}) {
  const si = storesIssue('저장하지 않았습니다'); if (si) return si;
  if (KS.isKvAccId(input.id)) return { ok: false, code: 'use-key-vault', status: 409, reason: '키볼트의 구분 전체 계정입니다 — 설정 › 보안 › 키볼트에서 고치세요.' };
  const dry = KS.saveAccount(input, { dryRun: true });
  if (!dry.ok) return dry;
  if (dry.next.kind !== 'os') return { ok: false, code: 'account-kind', reason: '서버 접속 화면은 OS 공통 계정만 다룹니다(iDRAC 계정은 베어메탈 사용률 › 계정에서).' };
  const before = input.id ? KS.accountById(t(input.id, 32)) : null;
  const use = REFS.accountUseIssue(before, dry.next);
  if (use) return use;
  const pw = input.password;
  const provided = typeof pw === 'string' && pw !== '' && pw !== '********';
  let verified = null;
  if (provided && before) {
    // 점검 1회차 T5: 확인 대상은 저장 뒤 계정 OS 와 같은 OS 의 서버만(OS 를 정하지 않은 서버는 그대로) — resolveOsAuth 의 account-os 와 같은 판정.
    //   예전에는 Linux 서버(자기 credRef 가 Windows AD 계정)가 후보로 나와 AD 로그인 이름 · 새 비밀번호가 Linux sshd 로 갔다(재현 r6).
    const famAfter = KS.accountFamily({ ...before, ...dry.next });
    const osOk = (s) => !(s.os === 'linux' || s.os === 'windows') || s.os === famAfter;
    //   이 계정의 이름에 자기 비밀번호를 쓰는 서버도 뺀다(새 공통 비밀번호는 그 서버의 비밀번호가 아니다 — 고르면 늘 거부돼 저장하지 못했다). 남는 서버가 없으면 쓰는 서버가 없는 것과 같다.
    const uses = serversUsing(before.id).filter(({ s }) => osOk(s) && !REFS.splitOfAccount(s, before.id)); const servers = uses.map(({ s }) => s);
    if (servers.length) {
      const target = servers.find((s) => s.id === t(verifyServerId, 64));
      if (!target) return { ok: false, code: 'need-verify', status: 409, reason: `이 계정을 쓰는 서버 ${servers.length}대 중 한 대를 골라 새 비밀번호로 먼저 로그인해 보세요(저장 전 확인).`, candidates: candidatesOf(pinnedLast(uses), []) };
      if (dryRun) return { ok: true, dry: true };
      const probe = { ...before, ...dry.next, username: t(input.username ?? before.username, 128), os: dry.next.os, logon: dry.next.logon, domain: dry.next.domain, kind: 'os' };
      const tef = uses.find((x) => x.s === target).ef;   // v3.25(3단계): 그 서버가 WinRM 으로 붙으면 새 비밀번호 확인도 WinRM 으로
      const r = await loginOnce(target, { candidate: { username: KS.loginNameOf(probe), password: pw, corps: [before.corp, dry.next.corp] }, via: tef.via || '', port: tef.port || null });
      if (!r.ok) return { ok: false, code: 'verify-failed', status: 409, reason: `${target.name || target.host} 에서 새 비밀번호로 확인하지 못해 저장하지 않았습니다 — ${r.reason || r.kind}`, verified: failedLogin(target.name || target.host, r) };
      verified = { server: target.name || target.host, ok: true, on: target, started: r.started, via: tef.via || '' };
    }
  }
  if (dryRun) return { ok: true, dry: true };
  const r = KS.saveAccount(input, { by });
  if (!r.ok) return r;
  if (verified) {
    const saved = KS.accountById(r.account.id); const { on, started, via, ...pub } = verified; verified = pub;
    KS.markAccountVerified(r.account.id, { serverName: verified.server, secretVersion: KS.accountSecretVersion(saved) });
    noteOk({ ...on, credAccountName: r.account.name }, r.account.id, String(KS.accountSecretVersion(saved)), started, via);   // 새 비밀번호가 통한 서버 — 다음에 한 서버가 거부하면 이 서버로 확인한다
    // 2회차 Q3(재현): 옛 판의 정지는 지우지 않는다 — 주기 시작 때 옛 판으로 해석해 둔 서버가 틀린 비밀번호를 한 번 더 보냈다(정지는 판에 묶여 새 판에는 듣지 않는다 · 화면은 ‘바꿔서 풀림’ 으로 보인다)
    ST.clearAccountStop(r.account.id, { by, accountName: r.account.name, why: '새 비밀번호 저장 전 확인 성공', version: KS.accountSecretVersion(saved) });
  }
  return { ...r, ...(verified ? { verified } : {}) };
}

/**
 * ‘한 대로 다시 확인’ 에서 **이 서버만의 비밀번호로 WinRM 에 붙는 서버**를 골랐을 때 — 그 비밀번호로 그 서버에 한 번 로그인해 보고, 통했을 때만 그 서버의 접속 정지(bmstor-auth-stops)를 푼다.
 *   사람이 누르는 다른 길(연결 시험 · 지금 수집)은 SSH 로만 붙는다: SSH 가 없는 서버는 권한을 고쳐도 비밀번호를 다른 값으로 바꾸기 전에는 풀 길이 없었다(재현). 키로 통한 SSH 는 그 비밀번호가 통했다는 뜻이 아니므로 연결 시험이 WinRM 의 정지를 풀게 하지 않는다.
 *   공통 비밀번호를 확인한 것이 아니다 — 계정의 확인 기록 · 계정 정지는 건드리지 않는다. 자동 재시도 없음 · 거부되면 정지를 다시 적는다 · 닿지 못한 실패는 정지를 바꾸지 않는다.
 */
async function verifyOwnLine(s0, acc, ea, { expectAddr = null, by = '' } = {}) {
  const no = (code, reason, more = {}) => ({ ok: false, code, status: 409, reason, ownPassword: true, ...more });
  if (typeof expectAddr !== 'string' || !expectAddr) return no('need-addr', '화면에서 본 서버 접속처가 없습니다 — 화면을 다시 읽으세요.', { status: 400 });
  const busy = await busyGate(); const { bmstorAuthStopFor, bmstorNoteManualAuth } = await import('../bmstor/poller.js'); const { isUnreadStop } = await import('../util/authGuard.js');
  const stopOf = (x) => { const st = bmstorAuthStopFor(x, 'conn-test'); return st && !isUnreadStop(st) ? st : null; };   // 기록 파일을 못 읽는 동안의 ‘모름’ 은 정지가 아니다 — 풀었다고 말하지 않는다
  const s = bmServerRawOf(s0.id);   // 모듈을 읽는 사이 바뀌었을 수 있다 — 여기서부터 보낼 때까지 이 값으로
  if (!s || expectAddr !== regAddrOf(s)) return no('moved', '이 서버의 주소 · 포트 · 계정이 화면과 다릅니다 — 화면을 다시 읽으세요.');
  const b0 = busy([s]); if (b0) return { ...b0, ownPassword: true };
  const see = (x) => REFS.withResolvedAuth([ea.source === 'own' ? x : REFS.serverForFeature(x, '', { shared: true })], { feature: 'conn-test', winrm: true, ignoreRefused: true })[0]; const srv = see(s);   // 전용 계정을 나눠 쓰는 서버는 물려받은 쪽으로 — 정지 자리도 그쪽 것이다
  if (srv.authErrorCode === 'account-stopped') return no('not-sent', '이 서버만의 비밀번호가 아직 공통 계정의 비밀번호와 같은 값이고, 그 공통 계정이 멈춰 있어 보내지 않았습니다 — 공통 비밀번호로 붙는 서버로 먼저 확인하거나, 서버 쪽을 고쳤다면 ‘정지 풀기’ 를 누른 뒤 다시 확인하세요.', { kind: srv.authErrorCode });
  if (srv.authErrorCode || !srv.credSplit || !srv.password) return no('not-sent', String(srv.authError || '이 서버만의 비밀번호로 붙지 않는 서버입니다 — 화면을 다시 읽으세요.').slice(0, 400), { kind: srv.authErrorCode || 'changed' });
  const was = stopOf(srv);
  const r = await loginOnce(s, { candidate: { username: srv.username, password: srv.password, corps: [acc.corp] }, via: ea.via, port: ea.port || null });
  const rejected = !r.ok && r.kind === 'auth-rejected';
  const rejoined = r.ok && noteLineOk(s, acc.id, r.started);
  bmstorNoteManualAuth(srv, { ok: !!r.ok, rejected, feature: 'conn-test' });   // 접속하는 사이 비밀번호가 바뀌었으면 기록하지 않는다(refs.guardCredOf isCurrent)
  const raw = bmServerRawOf(s0.id); const cur = raw ? see(raw) : null;
  if (cur && !!cur.credSplit === !!srv.credSplit && cur.username === srv.username && cur.password === srv.password) noteCredUse(srv, { ok: !!r.ok, rejected, code: r.kind, notSent: r.notSent, feature: 'conn-test', trigger: 'manual', by });   // 이 서버만의 비밀번호의 사용 기록(연결 시험과 같다 — 빠뜨리면 통한 뒤에도 키볼트가 ‘미확인’ 이다). 붙는 사이 바뀌었으면 적지 않는다: 옛 값의 결과가 보낸 적 없는 새 값의 ‘확인됨’ · ‘거부됨’ 이 됐다(재현 — SSH 는 connTest.ownPasswordChanged)
  const now = stopOf(srv);
  if (!r.ok) return no('verify-failed', `${r.reason || r.kind}${rejected && now ? ' 이 서버의 접속을 다시 멈췄습니다 — 서버 쪽을 고친 뒤 다시 확인하거나 비밀번호를 바꿔 넣으세요. 공통 계정은 멈추지 않았습니다.' : was ? ' 이 서버의 접속 정지는 그대로입니다.' : ''}`, { kind: r.kind });
  return { ok: true, server: s.name || s.host, ownPassword: true, resumed: !!was && !now, ...(rejoined ? { rejoined: true } : {}) };
}

/** ‘한 대로 다시 확인’ — 그 계정을 쓰는 서버 한 대로 지금 저장된 자격으로 한 번 로그인. 성공하면 계정 단위 정지를 풀고 확인 기록을 남긴다. expectAddr — 이 서버만의 비밀번호로 확인할 때만 본다(verifyOwnLine). */
export async function verifyAccount({ accountId, serverId, expectAddr = null, by = '' } = {}) {
  const si = storesIssue('확인하지 않았습니다'); if (si) return si;
  const acc = KS.accountById(t(accountId, 32));
  if (!acc || acc.kind !== 'os') return { ok: false, code: 'account-missing', status: 404, reason: 'OS 공통 계정을 찾을 수 없습니다.' };
  const s = listBmServersRaw().find((x) => x.id === t(serverId, 64));
  if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다.' };
  if (t(s.agent)) return { ok: false, code: 'edge-delegated', status: 409, reason: '엣지가 수집하는 서버입니다.' };
  const ea = serversUsing(acc.id, [s])[0]?.ef;
  if (!ea) return { ok: false, code: 'not-using', status: 409, reason: '이 서버는 이 계정을 쓰지 않습니다 — 이 계정을 쓰는 서버로 확인하세요.' };
  const auth = REFS.authOf(s, ea);
  if (ea.via === 'winrm' && usesOwnLine(s, acc, { auth, via: ea.via })) return verifyOwnLine(s, acc, ea, { expectAddr, by });
  if (usesOwnLine(s, acc, { auth, via: ea.via })) return { ok: false, code: 'own-password', status: 409, reason: '이 서버는 이 계정의 이름에 자기 비밀번호를 씁니다 — 공통 비밀번호로 붙는 서버로 확인하세요.' };
  const r = await loginOnce(s, { accountId: acc.id, auth, ignoreAccountStop: true, via: ea.via || '', port: ea.port || null });
  const wasRefused = refusedOf(acc).some((x) => x.sid === s.id);
  const noted = await noteCredOutcome({ ...s, credAccountId: acc.id, credAccountName: acc.name, ...(r.secretVersion != null ? { credVersion: r.secretVersion } : {}), keyFingerprint: r.keyFingerprint || '' },
    { ok: !!r.ok, rejected: !r.ok && r.kind === 'auth-rejected', code: r.kind, notSent: r.notSent, feature: 'conn-test', trigger: 'manual', by, started: r.started, via: ea.via, passwordSent: r.passwordSent === true, loggedIn: r.loggedIn === true, unsent: r.pwState === 'unsent',
      moved: !r.ok && REFS.leftAccount({ ...s, credAccountId: acc.id, keyFingerprint: r.keyFingerprint || '', anySide: true }) });   // 로그인하는 사이 이 서버의 비밀번호만 바뀌었다(일괄 변경) — 그 거부로 공통 계정을 멈추지 않는다
  // 비밀번호로 로그인했고 **그 비밀번호의** 정지가 서 있을 때만 — 키로 붙었거나(비밀번호를 보내지 않았다) 옛 비밀번호의 정지면 그렇게 말하지 않는다(반증 p1-4 — 믿고 ‘정지 풀기’ 를 누르면 틀린 비밀번호가 다시 나간다)
  const viaKey = !!r.keyFingerprint || r.secretVersion == null; const v0 = viaKey ? KS.accountSecretVersion(acc) : r.secretVersion; const held = r.loggedIn && v0 != null ? accountStopNow(acc.id, String(v0)) : null; const stuck = !!held && !held.unreadable;
  if (!r.ok) return { ok: false, code: 'verify-failed', status: 409, reason: `${r.reason || r.kind}${outcomeText(noted, { names: true, ...hereOf(bmServerRawOf(s.id), acc.id) })}${!stuck ? '' : viaKey ? ' 키로 로그인했습니다 — 계정 정지는 비밀번호에 걸려 있어 그대로입니다. 이 계정의 비밀번호로 붙는 서버로 다시 확인하세요.' : ' 비밀번호는 통했지만 확인을 끝내지 못해 계정 정지는 그대로입니다 — 그 계정이 명령을 실행할 수 있게 고친 뒤 다시 확인하거나 ‘정지 풀기’ 를 누르세요.'}`, kind: r.kind };
  if (r.secretVersion || KS.isKvAccId(acc.id)) KS.markAccountVerified(acc.id, { serverName: s.name || s.host, secretVersion: r.secretVersion || '' });
  // v3.31(점검 1회차 T2 — 재현): 정지는 **비밀번호 판**에 걸린다 — 키로 로그인한 성공은 그 비밀번호를 확인한 것이 아니다.
  //   지금 판의 정지가 있으면, 이 확인이 그 판의 비밀번호로 로그인했을 때만 푼다(키 서버로 눌러 풀면 다음 주기에 틀린 비밀번호가 다시 나갔다).
  const stop = ST.accountStopFor(acc.id);
  const curV = KS.accountSecretVersion(acc);
  if (stop && !stop.unreadable && curV != null && String(stop.version) === String(curV) && String(r.secretVersion ?? '') !== String(curV)) {
    return { ok: true, server: s.name || s.host, resumed: false, keptStop: true,
      reason: '키로 로그인했습니다 — 계정 정지는 비밀번호에 걸려 있어 풀지 않았습니다. 이 계정의 비밀번호로 붙는 서버로 다시 확인하세요.' };
  }
  // 이 로그인이 나가 있는 동안 다른 서버가 거부했다 — 이 성공은 그 뒤의 형편을 말해 주지 않는다(accountTrust.noteOk). 정지를 풀지 않는다.
  if (stop && !stop.unreadable && noted.latest === false) return { ok: true, server: s.name || s.host, resumed: false, keptStop: true, reason: '로그인하는 사이 다른 서버가 이 계정을 거부해 멈췄습니다 — 정지를 풀지 않았습니다. 서버 쪽을 확인한 뒤 다시 누르세요.' };
  //   키로 통한 것은 비밀번호를 확인한 것이 아니다 — 풀기 세대를 올리지 않는다(메모리에만 있는 정지가 풀린다).
  const byPw = curV == null || String(r.secretVersion ?? '') === String(curV);
  const c = ST.clearAccountStop(acc.id, { by, accountName: acc.name, why: `${s.name || s.host} 에서 다시 확인 성공`, ...(byPw ? {} : { version: stop?.version ?? '', keepEpoch: true }) });
  const more = wasRefused && noted.counted ? { rejoined: true } : {};
  if (!c.ok) return { ok: true, server: s.name || s.host, resumed: false, keptStop: true, reason: `로그인은 됐지만 계정 정지를 풀지 못했습니다(${c.reason || '상태 파일에 쓰지 못함'}) — 다시 누르세요.`, ...more };   // 풀었다고 말하지 않는다
  return { ok: true, server: s.name || s.host, resumed: !c.already && !c.kept, ...more };   // rejoined — 이 서버가 거부했던 기록이 지워졌다(다음 수집부터 다시 붙는다)
}

/** 이 계정의 지금 비밀번호를 거부한 서버들(그 서버만 멈춤) — 지웠거나 주소 · 계정이 바뀌었거나 다른 비밀번호를 넣어 이 비밀번호를 더는 보내지 않는 서버는 뺀다. 상태 파일을 못 읽으면 빈 목록 — 그때는 계정 전체가 멈춰 있고 화면이 그렇게 말한다. */
function refusedOf(a, serverOf = bmServerRawOf) { return (ST.listAccountRefused(a.id, KS.accountSecretVersion(a)) || []).filter((x) => { const s = serverOf(x.sid); return !!s && refusedAt(s, a) && sendsShared(s, a.id); }); }
/**
 * 거부한 서버들에 다시 시도하게 한다(기록만 지운다 — 여기서 로그인하지 않는다). 도메인 컨트롤러 · LDAP 장애처럼 비밀번호는 맞는데 여러 서버가 한꺼번에 거부한 뒤, 서버마다 한 대씩 확인하지 않게.
 *   다음 수집이 다시 보낸다. 또 거부하면 그때마다 최근에 로그인된 다른 서버로 확인한다 — 확인할 서버가 없거나 그 서버도 거부하면 계정 전체가 멈춘다(accountTrust.js).
 */
export function retryRefused({ accountId, by = '' } = {}) {
  const acc = KS.accountById(t(accountId, 32));
  if (!acc) return { ok: false, code: 'account-missing', status: 404, reason: '공통 계정을 찾을 수 없습니다.' };
  const held = refusedOf(acc); const n = held.length;   // 화면이 보인 대수로 답한다 — 기록에는 이미 이 계정을 쓰지 않는 서버의 것도 남아 있다(함께 지운다)
  const w = ST.clearAccountRefused(acc.id, { by, accountName: acc.name, why: '사람이 다시 시도하게 함' });
  if (w.ok) wake(acc.id, String(KS.accountSecretVersion(acc)), held.map((x) => x.sid));   // 거부한 뒤 눌러 본 로그인에 답이 없어 쉬던 서버도 — ‘다음 수집이 다시 로그인해 봅니다’ 라고 말한다
  return w.ok ? { ...w, cleared: Math.min(n, w.cleared || 0), stopped: !!accountStopView(acc)?.current } : w;   // stopped — 계정이 멈춰 있으면 다음 수집도 보내지 않는다
}

/** 계정 단위 정지를 사람이 푼다(비밀번호를 고치지 않고 — 서버 쪽 잠금을 푼 뒤 등). */
export function resumeAccount({ accountId, by = '' } = {}) {
  const acc = KS.accountById(t(accountId, 32));
  if (!acc) return { ok: false, code: 'account-missing', status: 404, reason: '공통 계정을 찾을 수 없습니다.' };
  return ST.clearAccountStop(acc.id, { by, accountName: acc.name, why: '사람이 풂' });
}
