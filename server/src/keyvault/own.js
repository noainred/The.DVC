/**
 * keyvault/own.js — **대상 전용 계정의 비밀 값**(설계 docs/design/key-vault/README.md §4 · D2 · D9 · D10 · D13). 구분마다 하나씩 만든다(`createOwnVault({ prefix })`).
 *
 * 등록부(베어메탈이면 bmstor/registry.js)는 주소 · 포트 · 계정 이름을 그대로 갖고, **비밀 값만** 여기서 받아 간다.
 *
 * 두 곳에 같은 값을 두는 기간(2026-12-22 재컨펌 — 옛 칸은 사용자가 확인한 뒤의 릴리스에서 지운다):
 *   · 쓰기는 한 번에 — `BEGIN IMMEDIATE → 달라진 줄만 봉인해 적용 → 등록부 파일 쓰기 → COMMIT`. 어느 쪽이 실패해도 둘 다 예전 값이다.
 *   · 읽기는 **여기서만**(D9 ‘옛 칸은 읽지 않음’). 저장소를 못 읽으면 옛 칸으로 넘어가지 않고 붙지 않는다(§4 ‘바꾸지 않는 규칙’).
 *   · 열 때마다 등록부와 맞춘다 — 다르면(백업 복원 · 이전 판에서 바꿈 · 커밋 직전에 꺼짐) **등록부 값을 다시 받는다**(등록부 파일이 백업 · 되돌리기의 원본이므로).
 *     등록부의 봉인을 열지 못한 값(password === null)은 ‘지워짐’ 이 아니다 — 여기 값을 그대로 두고, 여기 값이 열리면 등록부 쪽을 고친다(heal).
 *       단 **접속처(주소 · 포트 · 계정)가 같을 때만** — 값마다 접속처(`addr`)를 함께 적는다. 키 교체 전 백업을 복원하면 옛 주소의 서버에 지금 비밀번호가 붙어 나갔다(재현).
 *   · **지우기만 하는 저장**(서버 삭제 · 주소 바꿈)은 저장소에 쓰지 못해도 된다 — 등록부 파일이 원본이고 남은 줄은 다음 쓰기 · 기동이 지운다. 새 값을 넣는 저장만 거절한다.
 *
 * ★ 저장소를 고치는 길은 **하나**다(`settle`): 저장소의 줄을 읽고 → ‘있어야 할 것’(등록부 + 메모리)과의 차이를 구하고(`diff`) → 한 트랜잭션으로 쓴다. 처음 맞추기 · 미뤄 둔 것 다시 쓰기 · 저장이 모두 이 길을 탄다.
 *   셋이 따로 계산하던 때에는 한쪽만 아는 사정(무엇을 사람이 지웠는가 · 키가 같은가 · 모르는 줄인가)이 다른 쪽에서 빠져 고칠 때마다 다른 갈래가 틀렸다(반증 세 번 모두).
 *
 * 등록부에 없는 줄: 이 프로세스가 등록부에서 **본 적이 있는 대상**(`known`)이면 사람이 지운 것 → 함께 지운다(D13). 그 밖은 **스스로 지우지 않는다** — 접속에 쓰지 않고 건수만 화면에 보인다(`orphans`).
 *   왜 없는지 포탈은 모른다(등록부 손상 · 백업으로 되돌림 · 이전 판에서 지움). ‘등록부가 온전한가’ 를 짐작해 지우거나 기한을 두던 판은 세 번 모두 남겨야 할 값을 지웠다 — 설정 저장 한 번 뒤 재시작 ·
 *   표지를 못 적은 채 재시작 · 시계가 틀렸다 맞춰짐 · 보관 중에 뜬 사본(모두 재현). 지우는 것은 사람이 한다(고아 점검). 그 서버가 등록부에 돌아오면 다시 이어진다.
 *
 * 상태: 'off'(저장 방식이 평문 — 지금 방식 그대로 · D10) · 'on' · 'unreadable'(파일은 있는데 못 엶 — 접속하지 않는다).
 *   'on' 이면서 pending — 값은 메모리에 있고 저장소 파일에는 못 썼다(디스크 가득 · 잠금 · 손상 · 파일을 옮김). 접속은 이어지고 1분마다 · 다음 저장 때 다시 쓴다.
 *
 * ⚠ 비밀은 이 모듈의 메모리 · 등록부 메모리에만 있다. status · hist · 콘솔 · 감사에는 값도 지문도 없다.
 */
import { secretsPolicyCached, secretsKeyStatus, secretsKeyMissing, keyLostConfirmed, sealedTally } from '../security/secretVault.js';
import { sealAlways, openStrict, assertSealed, keyReady } from '../pwrotate/vault.js';
export { openStrict };   // 등록부가 남겨 둔 원래 암호문을 여는 데 쓴다(bmstor/registry.js sealedWas) — 봉인을 여는 함수는 하나다
import { inRetryWindow } from '../util/jsonFileRead.js';
import { logAudit } from '../audit.js';
import { openVaultDb, dropVaultDb, vaultGen, isCorruptError, isReadonlyError, probeWrite, dbFileState, HIST_MAX } from './db.js';
import { isSqliteLockError } from '../util/sqliteOpen.js';

/** 서로 다른 salt(= 봉인한 프로세스 수)가 이보다 많으면 한 번에 다시 봉인한다 — 열 때 salt 마다 scrypt 약 0.1초(동기). users.json 의 RECORD_SALT_CAP 과 같은 규칙. */
export const SALT_CAP = 4;
const RETRY_MS = 60_000;
/** 저장소가 **잠겨** 쓰지 못한 뒤 이 시간 동안은 쓰기가 잠금을 기다리지 않는다 — 시도마다 3초(동기)를 기다려, 여러 대를 넣는 가져오기가 행 수 × 3초 포탈을 멈췄다(재현). */
const BLOCK_MS = 30_000;
/** 접속하지 않는 이유(비밀 아님) — 문구는 bmusage/onboard/refs.js AUTH_ERROR 한 곳. */
export const ISSUE = Object.freeze({ store: 'vault-unreadable', value: 'vault-value-lost' });

/** 비밀을 저장하지 못했다 — 라우트는 503 으로 답한다. 문구에 값이 없다. */
export class KeyvaultError extends Error {
  constructor(code, message) { super(message); this.code = code; this.status = 503; }
}

const NO_ORPHANS = Object.freeze({ n: 0, lost: 0 });
const NO_OTHERS = Object.freeze({ opened: 0, lost: 0 });
const isStr = (v) => typeof v === 'string' && v !== '';
const KEY_CHECK_TEXT = 'keyvault-key-check-v1';
/** 다시 만드는 길(화면 · 서버 로그 공용 문구) — 두 곳에 같은 값을 두는 기간에는 등록부가 원본이라 저장소를 치우면 다시 만들어진다. */
export const REBUILD_GUIDE = '계속 읽지 못하면 keyvault.db · keyvault.db-wal · keyvault.db-shm 을 함께(지우지 말고) 다른 곳으로 옮기세요 — 1분 안에 저장소를 새로 만듭니다. 서버마다의 비밀번호는 서버 등록부의 값으로 다시 채워집니다. 사용자 구분과 구분 전체 계정은 이 파일에만 있어, 따로 보관한 keyvault.db 가 없으면 다시 넣어야 합니다(지금 실행 중인 포탈이 읽어 둔 것은 다시 씁니다).';
export const saltOf = (sealed) => String(sealed).split('$', 5)[4] || '';

/* ── 열쇠 판정(accounts.js 와 함께 쓴다) ───────────────────────────── */

export const NOT_SAVED = '비밀번호를 저장하지 않았습니다';
export const keyMissingText = () => String(secretsKeyMissing() || '자격증명 암호화 키를 읽지 못했습니다.').slice(0, 1200);
/** 열쇠를 쓸 수 있고 재시작 뒤에도 남는가 — 메모리 임시 키로 봉인한 값은 재시작 뒤 열 수 없다(있던 값을 덮으면 영구 손실). @returns {{status:503, code:string, reason:string}|null} */
export function keyIssue() {
  try { if (secretsKeyStatus().durable) return null; } catch { return { status: 503, code: 'SECRETS_KEY_MISSING', reason: `${NOT_SAVED} — ${keyMissingText()}` }; }
  return { status: 503, code: 'key-ephemeral', reason: '암호화 키를 디스크에 저장하지 못해 메모리 임시 키로 동작 중입니다 — 이 상태로 저장한 비밀번호는 재시작 뒤 열 수 없어 저장하지 않았습니다(설정 폴더의 여유 · 권한을 확인하고 재시작하세요).' };
}
/** 저장소의 키 확인 값(고정 글자의 봉인)이 지금 키로 열리는가 — 'none'(아직 없음) · 'same' · 'other'. 확인 값은 **마지막으로 봉인해 쓴 키**의 것이다. */
export function keyCheckOf(db) { const v = db.get('SELECT v FROM meta WHERE k = ?', 'keyCheck')?.v; if (!v) return 'none'; const o = openStrict(v); return o.ok && o.value === KEY_CHECK_TEXT ? 'same' : 'other'; }
export const writeKeyCheck = (db) => db.run('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'keyCheck', assertSealed(sealAlways(KEY_CHECK_TEXT)));
/**
 * 지금 키가 **이 설치의 키가 아니라고 볼 것인가**(참이면 새 값을 섞지 않는다). 못 푼 값이 있고 확인 값이 같지 않을 때, 아래 근거 중 하나라도 있으면 같은 키다 —
 *   ① 등록부의 서버 값이 못 푼 것보다 많이 열린다(목록에 없는 줄만 못 여는 것은 다른 호스트 · 예전 키의 찌꺼기다 — 전부 셌더니 서버가 다 열리는 설치가 막혔다 · 재현)
 *   ② 목록에 없는 줄까지 합치면 많이 열린다  ③ 확인 값이 아직 없고(처음 옮김 · 파일을 옮긴 뒤) 하나라도 열린다
 *   ④ 이 설치의 등록부 파일 전체(iDRAC · vCenter · … · 이 등록부도)에 든 봉인 값이 많이 열린다(③처럼 확인 값이 없으면 반반도 — 예전에 잃은 비밀번호 한 건만 남은 설치가 판올림 뒤 새 비밀번호를 하나도 못 넣었다 — 재현)
 *   셈이 ‘많이’ 인 까닭: 잘못된 키로 잠깐 돌며 하나를 넣은 뒤에는 어느 키로도 하나는 열린다(‘하나라도’ 로 줄이면 바른 키가 막히거나 그 반대 — 재현).
 *   opened 는 **봉인을 실제로 연 값**만 센다 — 파일에 평문으로 있던 값은 키의 근거가 아니다(틀린 키에서 통과해 원래 암호문을 덮었다 — 재현).
 * @param {{check:string, opened:number, lost:number, rest?:{opened:number, lost:number}, wide?:()=>{opened:number, lost:number}}} o  rest — 등록부에 없는 줄 · wide — 필요할 때만 부른다(salt 마다 scrypt)
 */
export function isOtherKey({ check, opened, lost, rest = { opened: 0, lost: 0 }, wide = wideTally }) {
  if (!(lost + rest.lost > 0) || check === 'same' || keyLostConfirmed()) return false;
  if (opened > lost || opened + rest.opened > lost + rest.lost) return false;
  if (check === 'none' && opened + rest.opened > 0) return false;
  const w = wide();
  return !(w.opened > w.lost || (check === 'none' && w.opened > 0 && w.opened === w.lost));   // 확인 값이 없으면 ‘키가 바뀌었다’ 는 근거도 없다 — 반반이면 막지 않는다
}
/** 설치 전체의 셈 — 막혀 있는 동안 화면 · 저장마다 파일 40여 개를 다시 읽지 않게 잠깐 기억한다. */
let _wide = null;
function wideTally(now = Date.now()) {
  if (!_wide || !inRetryWindow(now, _wide.at + WIDE_MS, WIDE_MS)) _wide = { at: now, v: sealedTally() };
  return _wide.v;
}
const WIDE_MS = 30_000;
/**
 * 비밀번호 여럿을 봉인해 한 파일에 두는 등록부(iDRAC · 게스트 설정 · 엣지 배포 사본)에 지금 새 비밀번호를 적으면 **안 되는** 이유(없으면 null) — 저장 방식을 못 읽음 · 키 없음 · 임시 키 · 그 파일의 봉인이 다른 키의 것.
 *   다른 키로 저장한 새 비밀번호는 원래 키를 되돌리면 열 수 없다(그 파일의 다른 비밀번호는 저장이 지키지만 — security/keepSealed.js — 새 값까지 지켜 주지는 못한다). 키가 없으면 봉인된 값이 남은 파일은 **평문 포탈에서도** 저장이 거절돼 장비만 바뀐 뒤 저장이 실패했다(재현).
 *   이 판정이 틀려도 있던 값은 잃지 않는다 — 다른 키로 저장된 값이 많아지면 같은 키라고 답한다(재현 — 엣지가 중앙 설정을 한 번 내려받은 뒤).
 * @param {string} name 설정 폴더의 파일 이름(SECRET_FILES) @param {string} what 문구에 쓸 이름
 */
export function fileSealRefusal(name, what) {
  let pol = null; try { pol = secretsPolicyCached(); } catch { pol = null; }
  if (secretsKeyMissing()) return { status: 503, code: 'SECRETS_KEY_MISSING', reason: `${what}(${name})에 비밀번호를 저장할 수 없습니다 — ${keyMissingText()}` };
  if (pol?.mode === 'plain') return null;
  if (pol?.mode !== 'encrypted') return { status: 503, code: 'SECRETS_POLICY_UNAVAILABLE', reason: `자격증명 저장 방식(secrets-policy.json)을 읽지 못해 ${what}에 비밀번호를 저장할 수 없습니다 — 설정 › 보안 › 자격증명 저장 방식에서 다시 저장하세요.` };
  const k = keyIssue(); if (k) return k;
  if (!isOtherKey({ check: 'other', ...sealedTally({ only: name }) })) return null;   // 확인 값이 없는 파일이다 — ‘하나라도 열리면’ 이 아니라 ‘많이 열리면’ 으로 본다(다른 키로 한 건 저장한 뒤에는 하나는 열린다)
  return { status: 503, code: 'key-changed', reason: `암호화 키가 ${what}(${name})의 비밀번호를 저장할 때의 키와 다릅니다 — 지금 키로 저장한 비밀번호는 원래 키를 되돌리면 열 수 없습니다. 원래 키(secrets-key 또는 SECRETS_KEY)를 되돌리고 재시작하거나, 키를 정말 잃었으면 SECRETS_KEY_LOST=true 로 재시작하세요.` };
}
/** 이 저장소의 봉인 값이 지금 키로 몇 개 열리는가 — 열쇠 판정은 저장소 **전체**로 한다(한 표만 보면, 못 푸는 비밀번호만 남은 저장소에 구분 계정 하나를 넣은 것이 확인 값을 지금 키로 바꿔 섞임 방지를 끈다). skip — 이미 메모리로 센 접두. */
export function storeTally(db, skip = '') {
  const n = { opened: 0, lost: 0 }; const add = (s) => { n[openStrict(s).ok ? 'opened' : 'lost'] += 1; };
  for (const r of db.all('SELECT target, sealed FROM own_cred')) if (!skip || !r.target.startsWith(skip)) add(r.sealed);
  for (const r of db.all('SELECT sealed FROM kv_acct')) add(r.sealed);
  for (const r of db.all('SELECT sealed FROM kv_hold')) add(r.sealed);
  return n;
}

export function failOf(e) {
  const code = String(e?.code || 'write-failed').slice(0, 40);
  if (e instanceof KeyvaultError || code.startsWith('PW_')) return { code, reason: String(e.message).slice(0, 1400) };
  if (code === 'SECRETS_KEY_MISSING') return { code, reason: keyMissingText() };
  if (isCorruptError(e)) return { code: 'db-corrupt', reason: `키볼트 저장소(keyvault.db)가 손상돼 쓰지 못했습니다. ${REBUILD_GUIDE}` };
  if (isReadonlyError(e)) return { code: 'db-readonly', reason: '키볼트 저장소(keyvault.db)가 읽기 전용이라 쓰지 못했습니다(파일의 소유자 · 권한이 포탈을 돌리는 계정의 것인지 확인하세요 — 고치면 재시작 없이 이어집니다).' };
  if (isSqliteLockError(e)) return { code: 'locked', reason: '키볼트 저장소(keyvault.db)가 잠겨 있어 쓰지 못했습니다(다른 프로그램이 열고 있는지 확인하세요).' };
  return { code, reason: '키볼트 저장소에 쓰지 못했습니다(디스크 여유 · 폴더 권한을 확인하세요).' };
}
/** 못 연 사유 — 있는데 열리지 않는 파일이면 할 일(옮기기)을 함께 말한다. 등록부 값이 메모리에 있어 상태는 ‘켜짐’ 이라 화면이 따로 덧붙이지 않는다(안내가 다음 시도에서 사라졌다 — 재현). */
export const REBUILD_CODES = new Set(['open-failed', 'read-failed']);
export const openFail = (o) => ({ code: o.code, reason: o.state === 'unreadable' && REBUILD_CODES.has(o.code) ? `${o.reason} ${REBUILD_GUIDE}` : o.reason });
/** 지운 대상 기억의 상한(등록부 상한 1,000대의 두 배 — 저장소를 오래 못 쓰는 동안에도 파일이 끝없이 늘지 않게). */
const DROP_MAX = 2000;
/** 새 비밀번호의 출처(호출부가 정한다) — 직접 입력 · 일괄 변경 · 가져오기. 옮김(moved) · 등록부에 맞춤(resync)은 settle 이 스스로 적는다. */
const SRC = new Set(['set', 'rotate', 'import']);
const isSqliteError = (e) => typeof e?.errcode === 'number' || String(e?.code || '') === 'ERR_SQLITE_ERROR';

/* 전용 계정 저장소들(접두마다 마지막에 만든 것) — 구분 전체 계정의 저장이 그 판정을 함께 본다: 등록부에만 있는 못 푼 값은 저장소 표에 없어, 확인 값이 아직 없을 때 계정 하나를 넣으면 지금 키로 굳는다. */
const vaults = new Map();
export const ownOtherKey = () => [...vaults.values()].some((v) => v());
const BY_PERSON = new Set(['set', 'changed', 'cleared']); let _actor = '';
/** 이 안에서 일어난 저장의 이력에 사람을 적는다. ⚠ fn 은 동기여야 한다 — 등록부의 저장은 한 틱에 끝나므로 다른 사람의 저장이 끼지 않는다. */
export function asActor(by, fn) { const was = _actor; _actor = String(by || '').slice(0, 64); try { return fn(); } finally { _actor = was; } }

/** @param {{prefix:string, what?:string, addrOf:(item:object)=>string, opened?:(item:object)=>boolean}} o  addrOf — 접속처 토큰(주소 · 포트 · 계정 · bindRule.addrKey 같은 정규화) · opened — 등록부가 이 값을 봉인에서 열었는가(평문이면 거짓 — 키의 근거가 아니다) */
export function createOwnVault({ prefix, what = '계정', addrOf, opened: fromSeal = () => true }) {
  let mode = 'off';
  let issue = null;            // unreadable 의 { code, reason }
  let mem = new Map();         // 등록부 id → { value: string|null, src, movedAt, changedAt, addr, proof: 봉인을 실제로 연 값인가 }
  let pending = null;          // { code, reason } — 메모리에는 있고 디스크에는 아직 없음
  let base = null;             // unreadable 동안의 등록부 비밀번호(저장이 비밀을 바꾸는지 가른다)
  let others = NO_OTHERS;      // 이 접두 밖의 봉인 값(다른 구분 · 구분 전체 계정) — 확인 값이 지금 키의 것이 아닐 때만 센다
  let check = 'none';          // 저장소의 키 확인 값(마지막으로 읽었을 때) — otherKey() 의 재료
  let tryAt = 0; let last = null;
  let gen = 0;                 // 메모리와 맞춰 둔 저장소 파일의 번호(db.js) — 다르면(사람이 파일을 옮김 · 바꿈) 다시 맞춘다
  const known = new Set();     // 등록부에서 본 대상 + 사람이 지웠는데 저장소에서는 아직 못 지운 대상(등록부 파일이 이어 준다 — dropList) — 등록부에 없으면 사람이 지운 것이다
  let orphans = NO_ORPHANS;    // 등록부에 없어 남겨 둔 줄 — { n, lost: 그중 지금 키로 못 여는 것 }
  let opened = new Map();      // 봉인문 → 연 값(줄이 그대로면 저장마다 다시 풀지 않는다). 못 연 것은 두지 않는다(키가 돌아오면 다시 연다)
  let failAt = 0;              // 저장소가 잠겨 쓰지 못한 때(BLOCK_MS) — 이 동안은 잠금을 기다리지 않는다
  let plainBase = null;        // 저장 방식이 평문인 동안의 등록부 비밀번호 — 그동안 바뀐 서버의 저장소 줄은 낡았다(outdate)
  const stale = new Set();       // 낡았지만 저장소에 아직 표시하지 못한 대상
  const owed = new Map();        // id → 그 줄을 바꾼 사람. 저장소에 적을 때 지운다 — 잠겨 미룬 것을 뒤에 다른 사람의 저장이 함께 적으면 그 사람이 한 일로 남았다(재현)
  let broken = false;          // 잠금이 아닌 이유로 쓰지 못했다(읽기 전용 · 디스크 가득 …) — **실제로 다시 써질 때까지** ‘쓸 수 없음’ 이다
  const T = (id) => prefix + id;

  function want() {
    let pol = null;
    try { pol = secretsPolicyCached(); } catch { pol = null; }
    if (pol?.mode === 'plain') return 'off';
    if (pol?.mode === 'encrypted') return 'on';
    // 정책을 못 읽음(잠금) — 새로 만들지 않는다. 이미 쓰던 저장소는 그대로 읽는다(열쇠가 있으면 열린다 · 새 값 봉인은 sealAlways 가 거절).
    return mode !== 'off' || dbFileState() === 'present' ? 'read' : 'off';
  }
  function off() { owed.clear(); mode = 'off'; issue = null; mem = new Map(); pending = null; base = null; check = 'none'; others = NO_OTHERS; tryAt = 0; last = null; gen = 0; failAt = 0; broken = false; orphans = NO_ORPHANS; opened = new Map(); }   // known 은 남긴다 — 평문인 동안 지운 서버의 줄을 다시 켰을 때 지운다
  const snapshot = (items) => new Map(items.map((s) => [String(s.id), s.password]));
  let learned = false;
  const learn = (items) => { for (const s of items) known.add(String(s.id)); learned = true; };
  /**
   * 평문으로 쓰는 동안 비밀번호가 바뀐 서버의 줄은 **낡았다** — 접속처 표지를 비워, 등록부 값과 다시 맞추기 전에는 못 푼 값을 되살리는 데 쓰지 않는다. 표시하지 않았더니 다시 암호화로 바꿀 때
   *   이미 바뀐 옛 비밀번호가 서버로 나갔다(재현). 줄은 지우지 않는다. 표시하지 못했으면(잠금) 이 프로세스가 기억하고 다음 저장 때 다시 한다.
   */
  function outdate(items) {
    const was = plainBase; plainBase = snapshot(items); if (!was) return;
    for (const [id, v] of plainBase) if ((was.get(id) ?? '') !== (v ?? '')) stale.add(id);
    if (!stale.size) return;
    if (dbFileState() === 'absent') { stale.clear(); return; }
    try { const o = openVaultDb({ now: Date.now(), quiet: true }); if (o.ok) { o.db.tx(() => markStale(o.db), { wait: false }); stale.clear(); } } catch { /* 다음 저장 · 다시 켤 때 */ }
  }
  const markStale = (db) => { for (const id of stale) db.run("UPDATE own_cred SET addr = '' WHERE target = ?", T(id)); };
  const lostCount = (m = mem) => { let c = 0; for (const r of m.values()) if (r.value === null) c += 1; return c; };
  const provedCount = (m) => { let c = 0; for (const r of m.values()) if (r.value !== null && r.proof) c += 1; return c; };
  // 등록부에 없는 줄도 따로 센다 — 등록부가 손상돼 빈 목록으로 시작한 채 키까지 다르면, 남아 있는 값이 안 열리는 것이 유일한 단서다(세지 않으면 새 서버의 비밀번호를 틀린 키로 받는다 — 재현)
  const otherKey = (m = mem, k = orphans) => isOtherKey({ check, lost: lostCount(m), opened: provedCount(m), rest: { opened: k.n - k.lost + others.opened, lost: k.lost + others.lost } });
  const readCheck = (db) => { check = keyCheckOf(db); others = check === 'same' ? NO_OTHERS : storeTally(db, prefix); };
  /**
   * 사람이 지웠는데 저장소의 줄은 아직 지우지 못했을 수 있는 대상 — 등록부 파일에 **같은 쓰기로** 적어 둔다. 프로세스의 기억만 믿으면 저장소가 잠긴 · 못 읽는 · 평문인 동안 지우고
   *   재시작했거나 저장 도중 꺼졌을 때, 지운 서버의 비밀번호가 영영 남았다(재현). 저장소 파일이 없으면 지울 줄도 없다.
   */
  function dropList(items) {
    if (!known.size) return [];
    const listed = new Set(items.map((s) => String(s.id)));
    const out = [...known].filter((id) => !listed.has(id));
    return out.length && dbFileState() !== 'absent' ? out.slice(-DROP_MAX) : [];
  }
  const goneBefore = (ids) => { for (const id of Array.isArray(ids) ? ids : []) if (typeof id === 'string' && id && id.length <= 64) known.add(id); };

  /**
   * 지금 새 비밀번호를 저장할 수 없는 이유(없으면 null) — 라우트가 **OTP 를 쓰기 전에** 묻고, 저장(commit)이 같은 판정으로 던진다.
   * @param {{peek?:boolean}} [o] peek — 화면: 잠긴 저장소를 기다리지 않는다(잠깐의 잠금은 저장이 기다려 지나가므로 거절로 보이지 않는다)
   * @returns {{status:503, code:string, reason:string}|null}
   */
  function writeRefusal(now = Date.now(), { peek = false } = {}) {
    if (mode === 'off' && (want() === 'on' || plainConfirmed())) return null;   // 평문(예전 그대로) · 아직 등록부를 읽지 못함(등록부 쪽 거절이 말한다)
    if (mode === 'unreadable') return { status: 503, code: 'keyvault-unreadable', reason: `${issue?.reason || '키볼트 저장소를 읽지 못했습니다.'} ${NOT_SAVED}.` };
    if (want() !== 'on') return { status: 503, code: 'SECRETS_POLICY_UNAVAILABLE', reason: '자격증명 저장 방식(secrets-policy.json)을 읽지 못해 비밀번호를 저장하지 않았습니다 — 설정 › 보안 › 자격증명 저장 방식에서 다시 저장하세요.' };
    const k = keyIssue(); if (k) return k;
    if (otherKey()) { const o = openVaultDb({ now }); if (o.ok) { try { readCheck(o.db); } catch { /* 앞서 읽은 것으로 */ } } }   // 못 푸는 구분 계정을 지웠을 수 있다
    if (otherKey()) return { status: 503, code: 'key-changed', reason: `${check === 'none' ? '저장된 비밀번호를 지금 암호화 키로 하나도 풀지 못했습니다(키가 바뀌었거나, 예전에 키를 잃은 뒤 남은 값입니다)' : '암호화 키가 저장된 비밀번호를 만들 때의 키와 다릅니다'} — 두 키의 값이 섞이지 않게 새 비밀번호를 저장하지 않았습니다. 원래 키(secrets-key 또는 SECRETS_KEY)를 되돌리고 재시작하거나, 키를 정말 잃었으면 SECRETS_KEY_LOST=true 로 재시작하세요.${check === 'none' ? ' 키는 맞는데 그 값만 깨진 것이면 그 서버를 지우고 다시 등록하세요.' : ''}` };
    const why = blocked(now, peek);
    return why ? { status: 503, code: 'keyvault-write-failed', reason: `${why} ${NOT_SAVED} — 잠시 뒤에 다시 하세요.` } : null;
  }
  const refusalError = (r) => new KeyvaultError(r?.code || 'keyvault-write-failed', r?.reason || '키볼트에 저장하지 못했습니다.');
  /** 방금(30초 안) 잠겨서 못 썼는가 — 이 동안의 쓰기는 잠금을 기다리지 않는다. */
  const hurry = (now) => !!failAt && inRetryWindow(now, failAt + BLOCK_MS, BLOCK_MS);
  /**
   * 지금 새 값을 쓸 수 없는 저장소인가 — 이유(없으면 ''). ① 있는데 열리지 않는다(도는 중에 손상 · 권한): 접속은 메모리 값으로 이어져 상태가 ‘켜짐’ 이라, 묻지 않으면 OTP 를 쓴 뒤 · 장비의 비밀번호를 바꾼 뒤에야 안다
   *   ② 열리지만 쓰이지 않는다 — 언제나 **써 보고** 답한다(probeWrite). 실패한 적이 있을 때만 물었더니, 읽기 전용이 된 저장소 · 처음부터 잠긴 저장소에서 일괄 변경이 시작돼 장비의 비밀번호만 바뀌었다(재현).
   *      잠금은 저장과 같은 만큼 기다린다. 방금 잠겨서 못 썼으면 기다리지 않는다 — 시간만 보고 거절하지는 않는다(4초짜리 잠금 하나에 저장이 30초치 전부 실패했다 — 재현).
   */
  function blocked(now, peek) {
    const o = openVaultDb({ now });
    if (!o.ok) {
      if (o.state === 'absent') return '';   // 없으면 새로 만들면 된다
      const f = openFail(o); if (!pending) noteFail(new KeyvaultError(f.code, f.reason), now);   // 화면도 안다(상태는 ‘켜짐’ 이라 정상으로 보였다)
      return f.reason;
    }
    try { probeWrite(o.db, { wait: !peek && !hurry(now), keep: broken }); broken = false; return ''; }
    catch (e) {
      const rush = hurry(now);
      if (isSqliteLockError(e) && (rush || peek)) return rush ? pending?.reason || failOf(e).reason : '';   // 확인만 한 것이 30초 · 1분의 때를 뒤로 밀지 않는다(묻는 동안 다시 맞추지 못한다)
      noteFail(e, now); return pending.reason;
    }
  }

  /* ── 저장소의 줄 · 있어야 할 것 · 차이 ─────────────────────────────── */

  function readRows(db) {
    const rows = new Map(); const seen = new Map();
    for (const r of db.all('SELECT target, sealed, src, moved_at, changed_at, addr FROM own_cred WHERE target >= ? AND target < ?', prefix, `${prefix}\uffff`)) {
      let value = opened.get(r.sealed) ?? null;
      if (value === null) { const o = openStrict(r.sealed); value = o.ok ? o.value : null; }
      if (value !== null) seen.set(r.sealed, value);
      rows.set(String(r.target).slice(prefix.length), { value, sealed: r.sealed, src: r.src, movedAt: r.moved_at ?? null, changedAt: r.changed_at ?? null, addr: String(r.addr) });
    }
    opened = seen;
    return rows;
  }
  /**
   * 등록부를 읽었을 때 있어야 할 것 — 등록부 값이 있으면 그것이 이긴다 · 못 연 값(null)은 저장소의 값을 쓴다(접속처가 같을 때만).
   * @returns {{next:Map, why:Map<string,string>, heal:Array<{id:string, value:string}>}}  why — 이력에 적을 이름
   */
  function fromLoad(items, rows, now) {
    const next = new Map(); const why = new Map(); const heal = []; const seen = new Set();
    for (const s of items) {
      const id = String(s.id); if (seen.has(id)) continue;   // 손으로 고친 등록부의 같은 id — 앞의 것만(뒤 서버는 take 가 접속처로 가른다)
      seen.add(id);
      const row = rows.get(id); const v = s.password; const addr = addrOf(s);
      if (isStr(v)) {
        const proof = fromSeal(s) || !!(row && row.value !== null);
        if (row && row.value === v) { next.set(id, { value: v, src: row.src, movedAt: row.movedAt, changedAt: row.changedAt, addr, proof }); continue; }
        // 새로 받음: 언제 정한 값인지는 등록부가 모른다(값 나이 ‘모름’ — changedAt null · 옮긴 때만 적는다).
        next.set(id, { value: v, src: row ? 'resync' : 'moved', movedAt: now, changedAt: null, addr, proof }); why.set(id, row ? 'resynced' : 'moved');
      } else if (v === null) {
        const same = row && row.addr === addr && !stale.has(id);   // 다른 접속처에 정한 값은 이 서버의 비밀번호가 아니다
        next.set(id, { value: same ? row.value : null, src: row?.src || 'moved', movedAt: same ? row.movedAt : null, changedAt: same ? row.changedAt : null, addr, proof: true });
        if (same && row.value !== null) heal.push({ id, value: row.value });
      }
    }
    return { next, why, heal };
  }
  /**
   * 저장할 때 있어야 할 것. fresh — 새 비밀번호가 있는 저장 · changed — 저장소에 쓸 것이 있는 저장(이름 · 주기만이면 거짓).
   * ages — 되돌리는 저장(id → ageOf 가 준 예전 것): 값을 넣은 때 · 옮긴 때 · 출처도 예전으로 돌려놓는다. 지금으로 적으면 되돌린 것뿐인데 ‘확인됨’ · ‘거부됨’ 이 모두 ‘미확인’ 이 됐다(재현).
   */
  function fromSave(items, now, src = 'set', ages = null) {
    const next = new Map(); const why = new Map(); let fresh = false; let changed = false;
    for (const s of items) {
      const id = String(s.id); if (next.has(id) || why.has(id)) continue;
      const v = s.password; const cur = mem.get(id); const addr = addrOf(s);
      if (isStr(v)) {
        if (cur && cur.value === v) { next.set(id, cur.addr === addr ? cur : { ...cur, addr }); if (cur.addr !== addr) changed = true; continue; }
        next.set(id, { value: v, src, movedAt: cur?.movedAt ?? null, changedAt: now, ...(ages?.get(id) || {}), addr, proof: false }); why.set(id, cur ? 'changed' : 'set'); fresh = true; changed = true;
      } else if (v === null && cur?.value != null && ages?.has(id)) {   // 못 풀던 값으로 되돌린다 — 그 사이 넣은 값이 저장소와 메모리에 남아 접속에 쓰이지 않게 줄을 지운다(원래 암호문은 등록부 파일에 있다)
        next.set(id, { src, movedAt: null, changedAt: null, ...(ages.get(id) || {}), value: null, addr, proof: true, gone: true }); changed = true;
      } else if (v === null && cur) next.set(id, cur.addr === addr ? cur : { ...cur, value: null, addr });
      else why.set(id, '');   // 비밀번호 없음(비움) — 있던 것이면 아래에서 ‘바뀐 저장’ 이 된다
    }
    for (const id of mem.keys()) if (!next.has(id)) changed = true;
    return { next, why, fresh, changed };
  }
  /** 저장소의 줄과 ‘있어야 할 것’ 의 차이(쓰지 않는다). 못 푼 값(null)의 줄은 그대로 둔다 — 원래 키가 돌아오면 열린다. */
  function diff(rows, items, want1, { why, reseal }) {
    const plan = { set: [], del: [], orphans: { ...NO_ORPHANS } };
    const listed = new Set(items.map((s) => String(s.id)));
    // 봉인한 프로세스가 쌓였으면 열린 줄 전부를 지금 세션 키로 다시 봉인한다(값 · 기록은 그대로 — 이력에 적지 않는다)
    const again = reseal && new Set([...rows.values()].map((r) => saltOf(r.sealed))).size > SALT_CAP;
    for (const [id, rec] of want1) {
      const row = rows.get(id);
      if (rec.value === null) { if (rec.gone && row) plan.del.push({ id, event: 'cleared' }); continue; }
      if (row && row.value === rec.value && row.addr === rec.addr && !again && !stale.has(id)) continue;   // 낡았다고 적을 줄(stale)은 값이 같아도 다시 쓴다 — 아래에서 표지를 비우므로, 건너뛰면 빈 채 남아 되살릴 수 없었다(재현)
      plan.set.push({ id, rec, event: why?.get(id) || (!row ? 'moved' : row.value === rec.value ? '' : 'changed') });
    }
    for (const [id, row] of rows) {
      if (want1.has(id)) continue;
      if (listed.has(id)) plan.del.push({ id, event: 'cleared' });
      else if (known.has(id)) plan.del.push({ id, event: 'removed' });
      else { plan.orphans.n += 1; if (row.value === null) plan.orphans.lost += 1; }
    }
    return plan;
  }

  /* ── 쓰기(하나뿐인 길) ─────────────────────────────────────────── */

  /** 이력 한 줄. 누가 — 사람이 시킨 저장이 바꾼 줄만(asActor → owed). 옮겨 오거나 맞춘 것은 저장소가 스스로 한 일이다. */
  function note(db, id, event, now) { if (db.histBy) db.run('INSERT INTO hist (ts, target, event, by) VALUES (?, ?, ?, ?)', now, T(id), event, BY_PERSON.has(event) ? owed.get(id) || '' : ''); else db.run('INSERT INTO hist (ts, target, event) VALUES (?, ?, ?)', now, T(id), event); }
  function apply(db, plan, now) {
    for (const p of plan.set) {
      db.run('INSERT INTO own_cred (target, sealed, src, moved_at, changed_at, updated_at, addr) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(target) DO UPDATE SET sealed = excluded.sealed, src = excluded.src, moved_at = excluded.moved_at, changed_at = excluded.changed_at, updated_at = excluded.updated_at, addr = excluded.addr',
        T(p.id), assertSealed(p.sealed), p.rec.src, p.rec.movedAt, p.rec.changedAt, now, p.rec.addr);
      if (p.event) note(db, p.id, p.event, now);
    }
    for (const p of plan.del) { db.run('DELETE FROM own_cred WHERE target = ?', T(p.id)); note(db, p.id, p.event, now); }
    db.run('DELETE FROM hist WHERE id <= (SELECT MAX(id) FROM hist) - ?', HIST_MAX);
  }
  /**
   * 저장소를 ‘있어야 할 것’ 에 맞춘다. 봉인은 쓰기 전에 전부 — 하나라도 못 하면 아무것도 쓰지 않는다(던진다 · 문구에 값이 없다). 던지면 저장소는 예전 그대로다.
   * @param {{db:object, gen:number}} o 연 저장소
   * @param {{now:number, why?:Map, rows?:Map, reseal?:boolean, wait?:boolean, before?:()=>void, inside?:()=>void}} a  inside — 같은 트랜잭션 안에서 할 일(등록부 파일)
   */
  function settle(o, items, next, { now, why = null, rows = readRows(o.db), reseal = false, wait = true, before = null, inside = null }) {
    const db = o.db; const on = want() === 'on';
    readCheck(db);
    const plan = diff(rows, items, next, { why, reseal });
    const other = otherKey(next, plan.orphans);
    if (other) plan.set = [];   // 다른 키의 저장소에는 새로 쓰지 않는다(지금 연 값은 메모리에 있어 접속은 된다 · 키가 돌아오면 맞춘다)
    const firstKey = `${prefix}first`; const hasFirst = !!db.get('SELECT v FROM meta WHERE k = ?', firstKey);
    const moved = plan.set.filter((p) => p.event === 'moved').length; const lost = lostCount(next);
    if (plan.set.length) {
      const k = keyIssue(); if (k) throw refusalError(k);   // 처음 옮길 때만이 아니라 다시 시도 · 저장 모두(재현 — 1분 뒤 다시 시도가 임시 키로 썼다)
      if (!hasFirst && moved) { const r = keyReady(); if (!r.ok) throw new KeyvaultError(r.code, r.reason); }   // 처음 옮길 때는 왕복까지 확인한다
      try { for (const p of plan.set) p.sealed = sealAlways(p.rec.value); } catch (e) {
        // 켜진 채로 정책을 못 읽게 된 상태(잠금) — ‘암호화가 아님’ 이 아니라 ‘저장 방식을 모름’ 이라고 말한다(다른 저장 경로와 같은 code)
        const r = on ? null : writeRefusal(now); if (r) throw refusalError(r);
        throw new KeyvaultError(String(e?.code || 'seal-failed').slice(0, 40), `${failOf(e).reason} 저장하지 않았습니다.`);
      }
    }
    // 확인 값은 봉인해 쓸 때 함께 적는다(= 마지막으로 쓴 키). 지금 키가 이 설치의 키로 판정됐는데 확인 값만 다르면 고쳐 적는다. 아무 값도 못 연 기동은 적지 않는다
    const mark = on && !other && check !== 'same' && (plan.set.length > 0 || (check === 'other' && (next.size > lost || others.opened > 0) && !keyIssue()));
    // 처음 맞춘 결과 — 옮긴 것이 있거나, 옮길 것이 없었을 때. 하나도 못 연 기동(잘못된 키)은 결과가 아니다
    const first = on && !hasFirst && (moved > 0 || lost === 0);
    const writes = plan.set.length + plan.del.length; const old = stale.size > 0;
    if (writes || mark || first || old || inside) {
      before?.();
      db.tx(() => {
        if (old) markStale(db);   // 새 값을 적기 전에 — 맞춘 줄은 아래에서 지금 접속처를 다시 받는다
        if (writes) apply(db, plan, now);
        if (mark) writeKeyCheck(db);
        if (first) db.run('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', firstKey, JSON.stringify({ at: now, moved, lost }));
        inside?.();
      }, { wait });
      if (mark) check = 'same';
    }
    stale.clear(); owed.clear();
    const wrote = !!(writes || mark || first || old || inside); if (wrote) broken = false;
    orphans = plan.orphans; gen = o.gen; pending = null; failAt = 0;
    known.clear(); learn(items);   // 지운 대상의 줄은 방금 지웠다 — 더 기억하지 않는다
    const count = (ev) => plan.del.filter((p) => p.event === ev).length;
    return { hasFirst, moved, resynced: plan.set.filter((p) => p.event === 'resynced').length, cleared: count('cleared'), removed: count('removed'), sets: plan.set.length, wrote };
  }
  /** 저장소에 쓰지 못했다 — 화면이 알 수 있게 사유를 남기고 1분 뒤 다시 맞춘다. 손상 · 읽기 전용이면 손잡이를 놓는다(파일을 옮기거나 권한을 고치면 다시 열게). */
  function noteFail(e, now) {
    if (isCorruptError(e) || isReadonlyError(e)) dropVaultDb();
    pending = failOf(e); failAt = pending.code === 'locked' ? now : 0; if (isSqliteError(e) && !failAt) broken = true; tryAt = now;
  }

  /** 다시 맞추기 — 1분에 한 번 · 잠겨 있어도 기다리지 않는다(읽는 길이다). 실패는 사유만 갱신한다. */
  function flush(items, now) {
    if (inRetryWindow(now, tryAt + RETRY_MS, RETRY_MS)) return;
    tryAt = now;
    const o = openVaultDb({ create: want() === 'on', now });
    if (!o.ok) { pending = openFail(o); return; }
    try {
      const r = settle(o, items, mem, { now, wait: false });
      if (!r.wrote) { probeWrite(o.db, { keep: true }); broken = false; }   // 맞출 것이 없어도 써진다는 것은 확인한다 — 아니면 못 쓰는 저장소가 1분 뒤 ‘정상’ 으로 보였다(재현)
      if (r.sets || r.cleared || r.removed) { last = { at: now, ...r, lost: lostCount() }; report(r, { lost: 0, late: true }); }
    } catch (e) { noteFail(e, now); }
  }

  /**
   * 등록부를 읽을 때마다 부른다(이미 맞춘 뒤에는 싸다 — 메모리만 본다).
   * @param {Array<{id:string, password:string|null}>} items 등록부 메모리(비밀 포함)
   * @returns {{mode:string, heal:Array<{id:string, value:string}>}}
   */
  function ensure(items, { now = Date.now() } = {}) {
    const w = want();
    if (w === 'off') { if (mode !== 'off') off(); if (!learned) learn(items); plainBase ??= snapshot(items); return { mode: 'off', heal: [] }; }
    if (mode === 'on') {
      if (!pending && gen && vaultGen() !== gen) { pending = { code: 'file-changed', reason: '키볼트 저장소 파일이 옮겨졌거나 바뀌어 전부 다시 씁니다.' }; tryAt = 0; }
      if (pending) flush(items, now);
      return { mode, heal: [] };
    }
    if (mode === 'unreadable' && inRetryWindow(now, tryAt + RETRY_MS, RETRY_MS)) return { mode, heal: [] };
    tryAt = now; learn(items);
    const unreadable = (code, reason) => {
      if (mode !== 'unreadable') { base = snapshot(items); console.warn(`[keyvault] ${what}: 저장소를 읽지 못해 여기 든 비밀번호로는 접속하지 않습니다(${code})`); }
      mode = 'unreadable'; issue = { code, reason }; mem = new Map(); pending = null; orphans = NO_ORPHANS;
      return { mode, heal: [] };
    };
    const o = openVaultDb({ create: w === 'on', now });
    if (!o.ok && o.state === 'unreadable') return unreadable(o.code, o.reason);
    let rows = new Map();
    if (o.ok) {
      try { rows = readRows(o.db); readCheck(o.db); }
      catch { dropVaultDb(); return unreadable('read-failed', '키볼트 저장소(keyvault.db)를 읽지 못했습니다(손상 · 디스크 오류).'); }   // 손잡이를 놓는다 — 쥐고 있으면 파일을 옮겨도 옛 파일을 계속 읽는다
    }
    const r = fromLoad(items, rows, now); plainBase = null;
    mem = r.next; mode = 'on'; issue = null; base = null; pending = null; failAt = 0; gen = o.ok ? o.gen : 0;
    const n = (ev) => [...r.why.values()].filter((x) => x === ev).length;
    let done = { hasFirst: rows.size > 0, moved: n('moved'), resynced: n('resynced'), cleared: 0, removed: 0 };
    if (!o.ok) pending = { code: o.code, reason: o.reason };
    else { try { done = settle(o, items, mem, { now, why: r.why, rows, reseal: true }); } catch (e) { noteFail(e, now); } }
    const lost = lostCount();
    last = { at: now, moved: done.moved, resynced: done.resynced, lost, cleared: done.cleared, removed: done.removed };
    report(done, { lost });
    return { mode, heal: r.heal };
  }
  function report(n, { lost, late = false }) {
    const text = [n.moved ? `옮김 ${n.moved}` : '', n.resynced ? `등록부 값을 다시 받음 ${n.resynced}` : '', n.cleared ? `등록부에서 비워져 함께 지움 ${n.cleared}` : '', n.removed ? `지운 서버의 것을 함께 지움 ${n.removed}` : '',
      lost ? `암호를 풀지 못함 ${lost}` : '', late && n.sets && !n.moved && !n.resynced ? `다시 씀 ${n.sets}` : ''].filter(Boolean).join(' · ');
    if (!text) return;
    console.log(`[keyvault] ${what}: ${late ? '미뤄 둔 것을 저장소에 썼습니다 — ' : ''}${text}${pending ? ' (저장소에는 아직 쓰지 못함 — 다시 시도합니다)' : ''}`);
    const move = n.moved > 0 && !n.hasFirst;
    try { logAudit({ user: 'system', action: move ? '키볼트로 계정 이전' : '키볼트 · 등록부 맞춤', target: what, detail: `${text}${pending ? ' · 저장소에는 아직 쓰지 못함' : ''}` }); } catch { /* 기록 실패는 결과를 바꾸지 않는다 */ }
  }

  /**
   * 등록부 저장 한 번 — 비밀이 달라진 줄만 저장소에 쓰고, **같은 트랜잭션 안에서** 등록부 파일을 쓴다.
   * @param {Array<{id:string, password:string|null}>} items 저장할 등록부 메모리
   * @param {{write:()=>void, keep:()=>(()=>void), src?:string, ages?:Map}} file ages 는 되돌리는 저장만(fromSave) · keep 은 지금 파일의 바이트를 잡아 두고 되돌리는 함수를 준다(커밋이 실패하면 부른다)
   */
  function commit(items, { write, keep, src = 'set', ages = null }, { now = Date.now() } = {}) {
    if (mode === 'off') { write(); learn(items); outdate(items); return; }
    if (mode === 'unreadable') {
      const nextBase = snapshot(items);
      // 비밀이 바뀌지 않는 저장(이름 · 주기 · 삭제)은 막지 않는다 — 다시 열리면 등록부와 맞춘다. 비밀이 바뀌면 거절한다(저장했는데 못 붙는 상태를 만들지 않게).
      for (const [id, v] of nextBase) if (isStr(v) && (base?.get(id) ?? '') !== v) throw refusalError(writeRefusal(now));
      write(); learn(items); base = nextBase; return;
    }
    const { next, why, fresh, changed } = fromSave(items, now, SRC.has(src) ? src : 'set', ages);
    if (!changed) { write(); mem = next; learn(items); return; }   // 비밀이 달라지지 않는 저장(이름 · 주기) — 저장소를 건드리지 않는다(미뤄 둔 것은 flush 가 옮긴다)
    if (fresh) { const r = writeRefusal(now); if (r) throw refusalError(r); }
    const mine = [...new Set([...mem.keys(), ...next.keys()])].filter((id) => mem.get(id)?.value !== next.get(id)?.value); const was = mine.map((id) => [id, owed.get(id)]); for (const id of mine) owed.set(id, _actor);   // 이번 저장이 바꾼 줄만 — 밀려 있던 줄은 그때의 사람 그대로
    const accept = () => { mem = next; learn(items); }; const disown = () => { for (const [id, v] of was) { if (v === undefined) owed.delete(id); else owed.set(id, v); } };   // 저장하지 않았으면 그 사람이 한 일도 아니다
    const o = openVaultDb({ create: want() === 'on', now });
    if (!o.ok) {
      // 아직 만든 적이 없으면(absent) 새 비밀번호도 등록부에 저장하고 계속 다시 시도한다 · 있는데 못 여는 것이면 새 비밀번호는 위(writeRefusal)에서 거절됐다
      write(); accept(); pending = openFail(o); return;
    }
    let undo = null; let wrote = false; let fileErr = null;
    const inside = () => { try { write(); wrote = true; } catch (e) { fileErr = e; throw e; } };
    try {
      settle(o, items, next, { now, why, wait: !hurry(now), before: () => { undo = keep(); }, inside });
      accept();
    } catch (e) {
      if (fileErr) { disown(); throw fileErr; }                          // 등록부 파일을 못 썼다 — 저장소는 되돌려졌다(예전과 같은 오류)
      const why1 = failOf(e);
      if (isSqliteError(e) || !fresh) noteFail(e, now);
      if (!fresh) { if (!wrote) write(); accept(); return; }   // 새 비밀번호가 없는 저장 — 등록부에만 쓰고 저장소에는 다음에 맞춘다
      if (wrote) {
        try { undo(); } catch (e2) {
          // 등록부 파일에는 새 값이 이미 있다 — ‘저장하지 않았습니다’ 라고 하면 거짓이다. 등록부가 원본이므로 저장된 것으로 받고 저장소는 다음에 맞춘다.
          console.error(`[keyvault] ${what}: 저장소 커밋 실패 뒤 등록부 파일을 되돌리지 못했습니다(${String(e2?.code || 'error').slice(0, 32)}) — 등록부의 새 값을 쓰고 저장소를 다시 맞춥니다`);
          accept(); return;
        }
      }
      disown(); throw e instanceof KeyvaultError ? e : new KeyvaultError('keyvault-write-failed', `${why1.reason} 저장하지 않았습니다.`);
    }
  }

  /**
   * 이 대상의 비밀 — 접속 직전에만 부른다. 적어 둔 접속처와 다르면 주지 않는다(같은 id 가 둘인 등록부에서 앞 서버에 뒤 서버의 비밀번호가 나갔다 — 재현). @returns {{value?:string, issue?:string}|null} null = 꺼짐(등록부 값을 쓴다)
   */
  function take(s) {
    if (mode === 'off') return null;
    const id = String(s.id);
    if (mode === 'unreadable') return isStr(s.password) || s.password === null ? { issue: ISSUE.store } : { value: '' };
    const r = mem.get(id);
    if (!r) return isStr(s.password) ? { issue: ISSUE.value } : { value: '' };
    return r.value === null || r.addr !== addrOf(s) ? { issue: ISSUE.value } : { value: r.value };
  }

  /** 화면용 상태(비밀 없음). items 는 등록부 메모리 — 이름을 붙이는 것은 부르는 쪽. */
  function status(items) {
    if (mode === 'off') return { mode: 'off', targets: items.length };
    const lost = []; let held = 0;
    for (const s of items) { const t = take(s); if (t.issue) lost.push(String(s.id)); else if (t.value) held += 1; }   // held — 읽을 수 있는 것만(못 푼 것은 lost 로 따로)
    let firstMeta = null; let changes = null;
    if (mode === 'on') {
      const o = openVaultDb();
      if (o.ok) {
        try {
          const f = o.db.get('SELECT v FROM meta WHERE k = ?', `${prefix}first`); firstMeta = f?.v ? JSON.parse(f.v) : null;
          changes = o.db.get('SELECT COUNT(*) AS n FROM hist WHERE target >= ? AND target < ?', prefix, `${prefix}\uffff`)?.n ?? null;
        } catch (e) { firstMeta = null; changes = null; if (isCorruptError(e)) noteFail(e, Date.now()); }   // 읽다가 손상을 봤다 — 정상으로 보이지 않게
      }
    }
    return { mode, targets: items.length, held, lost, otherKey: otherKey(), keyCheck: check, orphans: { ...orphans }, pending: pending ? { ...pending } : null, issue: issue ? { ...issue } : null, first: firstMeta, last: last ? { ...last } : null, changes };
  }
  /* ── 등록부에 없는 줄(고아 점검 E1) — 보이고, 사람이 고른 것만 지운다 ── */

  const orphanRows = (db, items) => { const listed = new Set(items.map((s) => String(s.id))); return [...readRows(db)].filter(([id]) => !listed.has(id) && !known.has(id)); };
  /** 등록부에 없는 줄의 목록(비밀 없음). null = 저장소를 읽지 못함(‘없음’ 이 아니다) · 꺼짐 · 아직 만든 적 없음은 []. @returns {Array<{id:string, addr:string, at:number|null, lost:boolean}>|null} */
  function orphanList(items) {
    if (mode === 'off') return [];
    if (mode === 'unreadable') return null;
    const o = openVaultDb(); if (!o.ok) return o.state === 'absent' ? [] : null;
    try { return orphanRows(o.db, items).map(([id, r]) => ({ id, addr: r.addr, at: r.changedAt ?? r.movedAt ?? null, lost: r.value === null })); }
    catch (e) { if (isCorruptError(e)) noteFail(e, Date.now()); return null; }
  }
  /**
   * 사람이 고른 줄만 지운다. 지금 등록부에 있거나(그 사이 돌아옴) 이미 없는 줄은 건드리지 않고 건수로 말한다.
   *   키가 다르다고 판정된 동안에는 지우지 않는다 — 못 여는 까닭이 키라서, 원래 키를 되돌리면 열릴 값이다(남은 줄이 그 판정의 근거이기도 하다). 키 분실을 선언하면(SECRETS_KEY_LOST) 지울 수 있다.
   * @returns {{ok:true, removed:number, kept:number, left:{n:number, lost:number}}|{ok:false, code:string, reason:string, status:number}}
   */
  function dropOrphans(items, ids, { now = Date.now(), dryRun = false } = {}) {
    const no = (code, reason, status) => ({ ok: false, code, reason, status });
    if (mode !== 'on') return no(mode === 'off' ? 'keyvault-off' : 'keyvault-unreadable', mode === 'off' ? '키볼트를 쓰지 않는 저장 방식입니다.' : `${issue?.reason || '키볼트 저장소를 읽지 못했습니다.'} 지우지 않았습니다.`, mode === 'off' ? 409 : 503);
    if (otherKey()) return no('key-changed', '암호화 키가 저장된 비밀번호를 만들 때의 키와 다릅니다 — 원래 키를 되돌리면 열릴 수 있는 값이라 지우지 않았습니다.', 409);
    const o = openVaultDb({ now }); if (!o.ok) return no(o.state === 'absent' ? 'not-found' : 'keyvault-unreadable', o.state === 'absent' ? '지울 것이 없습니다.' : `${openFail(o).reason} 지우지 않았습니다.`, o.state === 'absent' ? 404 : 503);
    const pick = new Set((Array.isArray(ids) ? ids : []).map(String));
    try {
      let removed = 0; const left = { ...NO_ORPHANS };
      const run = () => {
        removed = 0; Object.assign(left, NO_ORPHANS);
        for (const [id, r] of orphanRows(o.db, items)) {
          if (pick.has(id)) { removed += 1; if (!dryRun) { o.db.run('DELETE FROM own_cred WHERE target = ?', T(id)); note(o.db, id, 'purged', now); } } else { left.n += 1; if (r.value === null) left.lost += 1; }
        }
      };
      if (dryRun) run(); else o.db.tx(run);
      if (!removed) return no('not-found', '고른 줄이 이미 없거나 그 사이 서버가 등록부에 돌아왔습니다 — 화면을 다시 읽으세요.', 404);
      if (!dryRun) orphans = left;
      return { ok: true, removed, kept: pick.size - removed, left };
    } catch (e) { if (isSqliteError(e)) noteFail(e, now); return no('keyvault-write-failed', `${failOf(e).reason} 지우지 않았습니다.`, 503); }
  }

  /** 값 나이 재료(비밀 없음) — { changedAt, movedAt, src } 또는 null. */
  function ageOf(id) { const r = mode === 'on' ? mem.get(String(id)) : null; return r ? { changedAt: r.changedAt, movedAt: r.movedAt, src: r.src } : null; }

  /** 저장 방식이 평문이라고 **확인됐는가** — 못 읽은 것(잠금)은 평문이 아니다. */
  function plainConfirmed() { try { return secretsPolicyCached()?.mode === 'plain'; } catch { return false; } }

  vaults.set(prefix, () => mode === 'on' && otherKey());
  return { ensure, commit, take, status, ageOf, orphanList, dropOrphans, writeRefusal, plainConfirmed, dropList, goneBefore, modeNow: () => mode, _reset: () => { off(); known.clear(); stale.clear(); plainBase = null; learned = false; _wide = null; } };
}
