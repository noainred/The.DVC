/**
 * keyvault/importPlan.js — 키볼트 계정 가져오기의 **판정**(시안 Import ③ · 설계 docs/design/key-vault/README.md §12). 쓰지 않고 · 로그인하지 않는다. 파일 읽기는 importFile.js, 저장은 importApply.js.
 *
 *  · 넣을 수 있는가는 화면의 저장과 **같은 함수**로 묻는다: 대상 한 개짜리 행 = 바탕의 묶음 쓰기 판정(ops.bulkOwn · adapters/*.bulk 의 judge), 구분 전체 · 묶음 행 = saveKindAccount · saveGroupAccount 의 dryRun. 여기서 규칙을 흉내 내지 않는다.
 *  · 판정은 넷이다 — new(새로 넣음) · same(그대로) · confirm(사람이 체크해야 들어감) · skip(건너뜀). 까닭은 글로 싣는다. 지금 있는 계정의 값을 바꾸는 행은 `replaces` 와 글로 말한다(저장된 값과 같은지는 말하지 않는다).
 *  · **어느 대상인지 모르면 넣지 않는다**: 이름이 같은 것과 주소가 같은 것을 합쳐 서로 다른 대상이 둘 이상이면 건너뛴다. 적은 포트가 등록된 포트와 다르면 그 주소의 서버로 보지 않는다. 아직 목록을 받지 못한 곳이 있으면 ‘등록되지 않았다’ 고 단정하지 않는다.
 *  · 돌려주는 행에는 비밀이 든 `item` 이 있다. 응답에는 **publicRow** 만 싣는다: 값 칸은 있음 · 없음 · 종류 · 앞뒤 공백뿐이고, SSH 키 칸은 저장된 키를 찾았을 때만 그 이름을 보인다(칸을 잘못 채운 비밀번호가 되돌아가지 않게).
 *    **칸이 밀렸을 수 있는 행**(넘친 칸 · 이름 없는 열의 값 · 줄바꿈 · 병합 · 값 칸이 빔 · 인증 방식이나 범위를 모름)은 계정 칸을 되돌리지 않고, 대상 · 묶음 · 법인 · 구분도 등록부에서 찾은 것만 보인다 — 거기 든 것이 비밀번호일 수 있다. 사유는 칸의 이름만 말한다(인용하는 것은 법인 · 구분뿐 — 밀리지 않은 행에서만).
 *    ‘저장된 값과 같다’ 고도 말하지 않는다 — 본인 OTP 없이 비밀번호를 맞혀 보는 길이 된다.
 *  · **머리글보다 칸이 적은 줄이 있는 CSV**(plan.shape)는 파일에 한 번 묻는다: 사람이 ‘끝의 빈 칸을 생략한 것’ 이라고 답하기(options.shapeOk) 전에는 넣을 수 있는 행이 모두 ‘확인 필요’(코드 shape — 행의 체크로 풀리지 않는다)이고, 모든 행의 글자를 칸이 밀린 행처럼 가린다.
 *    판정 지문은 답과 무관하게 같다(물음이 있었는지는 들어간다) — 답한 뒤 미리보기를 다시 읽든 바로 적용하든 어긋나지 않는다.
 *  · **한 대 먼저**(row.first): 대상 한 개짜리 행이라도 도메인 계정이거나 같은 계정 · 같은 비밀번호를 네트워크 장비 여럿에 넣는 행이면 바로 쓰지 않는다 — 그 계정 하나를 접속 시험이 한 대에서 확인한 뒤에 저장한다(importApply). 바로 저장하면 틀린 비밀번호를 대상 수만큼 주기 수집이 보내 도메인 계정이 잠긴다.
 *    같은 계정 · 같은 비밀번호의 행들(묶음)에 이 포탈이 붙을 대상이 하나라도 있으면 'check', 하나도 없으면 'direct'(확인할 길이 없어 바로 저장한다 — 누르기 전에 그렇게 말한다). 판정 지문에는 행마다의 켜짐이 아니라 묶음의 이 답만 든다: 켜고 끄는 것마다 적용을 거절하지 않되, 확인 없이 저장하는 것으로 바뀌면 다시 읽게 한다.
 *    서버 · VM · iDRAC 의 자기 계정은 한 대가 거부하면 그 한 대만 멈춘다 — 바로 저장한다. 표기 없는 중앙 인증 계정(AD 에 넣은 Linux 의 짧은 이름)은 알아볼 수 없다.
 *  · 같은 자리를 적은 행이 둘이면 둘 다 넣지 않는다(어느 것이 맞는지 모른다). 두 묶음이 **같은 공통 계정**을 쓰면 그 두 행도 같은 자리다.
 *  · 판정 지문(planSig)에는 넣을 행이 **무엇을 무엇 위에 넣는지**(대상 · 접속처 · 지금 값의 지문)가 들어간다 — 미리보기 뒤에 누가 그 계정을 고쳤으면 적용하지 않는다. 수집이 바꾸는 값(마지막 접속 시각 · 상태)은 넣지 않는다.
 */
import crypto from 'node:crypto';
import * as KS from '../bmusage/onboard/keyStore.js';
import * as A from './accounts.js';
import * as O from './ops.js';
import { FEATURE_CATALOG } from '../sshaccess/service.js';
import { adapterOf, importRows, parseRef } from './view.js';
import { saveGroupAccount, groupChoices } from './targets.js';
import { NO_CORP, SIG } from './adapters/common.js';
import { isDefaultCred } from './defaultCreds.js';
import { datacentersLoadError } from '../datacenter/store.js';
import { corpNames, readBack } from './corpNames.js';
import { attemptKey, packKey } from './attemptKey.js';
import { isSealed, SEALED_INPUT_REASON } from '../security/secretVault.js';
import { createYielder } from '../util/timeSlice.js';
import { parseVaultFile, COLUMNS, COLUMN_KEYS } from './importFile.js';

const LABEL = Object.freeze(Object.fromEntries(COLUMNS)); const AUTH = Object.freeze({ password: '비밀번호', 'ssh-key': 'SSH 키', domain: '도메인 계정', token: 'API 토큰' });
const VALUE_COL = Object.freeze({ password: 'password', domain: 'password', 'ssh-key': 'key', token: 'token' });
const VALUES = Object.freeze(['password', 'key', 'token']);
const IDENT = Object.freeze(['corp', 'kind', 'target', 'group', 'username', 'domain']);
const no = (code, reason, status = 409) => ({ ok: false, code, reason, status });
const lc = (v) => String(v ?? '').toLowerCase(); const norm = (v) => lc(v).replace(/[\s_·-]/g, ''); const q = (v) => `‘${String(v ?? '').slice(0, 60)}’`;
const AUTH_BY = new Map([...Object.entries(AUTH).flatMap(([k, v]) => [[norm(k), k], [norm(v), k]]), ['sshkey', 'ssh-key'], ['key', 'ssh-key'], ['도메인', 'domain'], ['토큰', 'token'], ['키', 'ssh-key']]);
const SCOPE_BY = new Map([['all', 'all'], ['구분전체', 'all'], ['전체', 'all'], ['group', 'group'], ['묶음', 'group'], ['target', 'target'], ['대상', 'target']]);
const CELL = Object.freeze({ number: 'Excel 숫자 칸 — 앞자리 0 이 사라졌거나 지수 표기로 바뀌었을 수 있어 받지 않습니다. 텍스트 칸으로 바꿔 주세요', date: 'Excel 날짜 칸 — 적은 글자가 날짜로 바뀌었을 수 있어 받지 않습니다. 텍스트 칸으로 바꿔 주세요', bool: 'Excel 참/거짓 칸이라 받지 않습니다. 텍스트 칸으로 바꿔 주세요', formula: 'Excel 수식 칸이라 받지 않습니다(수식을 계산하지 않습니다). 값을 텍스트로 적어 주세요', error: 'Excel 오류 칸이라 받지 않습니다. 값을 텍스트로 적어 주세요' });
const HIDDEN = '(표시하지 않음)'; const NO_CORP_NAME = '법인에 넣지 않은 대상'; const NO_CORP_TEXT = `${NO_CORP_NAME}은 가져오기로 받지 않습니다 — 법인을 먼저 정해 주세요`; const REPLACES = '지금 있는 계정의 값을 바꿉니다';
const add = (m, k, v) => { const xs = m.get(k); if (xs) xs.push(v); else m.set(k, [v]); };
/** 여러 개일 수 있는 이름표 → 하나 · 없음 · 여럿. */
const one = (m, k) => { const xs = m.get(k); return !xs ? null : xs.length === 1 ? xs[0] : { many: xs }; };

/* ── 파일이 가리키는 것 찾기 ─────────────────────────────────── */

/** 주소 글 → { host, port }. 등록 주소와 파일의 글을 같은 함수로 읽는다: http(s):// 와 끝의 / 를 떼고, 주소:포트 면 나눈다(포트가 없으면 빈 글자). */
export function hostPort(text) {
  let s = lc(text).trim().slice(0, 300); s = s.startsWith('https://') ? s.slice(8) : s.startsWith('http://') ? s.slice(7) : s; while (s.endsWith('/')) s = s.slice(0, -1);
  const m = /^\[([^\]]{1,64})\](?::(\d{1,5}))?$/.exec(s) || /^([^:]{1,253}):(\d{1,5})$/.exec(s); return m ? { host: m[1], port: m[2] ? String(Number(m[2])) : '' } : { host: s, port: '' };
}
/**
 * 키볼트의 줄 하나를 대상에 더한다(한 대상이 두 줄이어도 하나 — 전용 계정이 있는지는 어느 줄에든 있으면 있다).
 *   reach — 이 포탈이 붙을 수 있는가: now 지금 · later 지금만 못 붙음 · never 여기서는 못 붙음(엣지 수집 · 꺼 둠). 어댑터가 말하지 않으면 canTest 로 갈음한다. 못 읽은 대상인지는 저장하는 쪽(importApply factOf)이 그때의 줄로 다시 본다.
 */
export function takeRow(byRef, r) {
  if (!r.expectAddr) return; let x = byRef.get(r.ref);
  if (!x) { const a = hostPort(r.addr); byRef.set(r.ref, x = { ref: r.ref, name: r.name, addr: r.addr || '', host: a.host, port: a.port, corp: r.corp, base: r.base, kind: r.kind, group: r.group || '', groupId: r.groupId || '', edge: r.edge || '', expectAddr: r.expectAddr, expectKey: r.expectKey || '', family: parseRef(r.ref)?.family || '', own: false, has: false, sig: '', features: null, level: '', canTest: r.canTest !== false, reach: r.reach || (r.canTest === false ? 'never' : 'now'), testWhy: r.testWhy || '', os: r.os || '', lastOkAt: 0 }); }
  x.lastOkAt = Math.max(x.lastOkAt, Number(r.lastOkAt) || 0);
  if (r.level === 'target') Object.assign(x, { own: true, has: true, sig: r[SIG] || '', features: Array.isArray(r.features) && r.features.length ? [...r.features] : null }); else { x.level = r.level || ''; if (r.state === 'unknown' && !r.level) x.own = true; }   // 못 읽어 모르는 것은 ‘없음’ 으로 보지 않는다 — 덮지 않게
}
/** 법인 × 이름 · 주소 → 대상. */
export async function targetIndex() {
  const { rows, errors } = await importRows(); const pause = createYielder(); const byRef = new Map(); for (const r of rows) { await pause(); takeRow(byRef, r); }
  const at = new Map(); const any = new Map(); const groups = new Set();
  for (const x of byRef.values()) { for (const k of [`n\n${lc(x.name).trim()}`, ...(x.host ? [`a\n${x.host}`] : [])]) { add(at, `${x.corp}\n${k}`, x); add(any, k, x); } if (x.group) groups.add(lc(x.group).trim()); if (x.groupId) groups.add(lc(x.groupId)); await pause(); }
  const gaps = new Map();
  /** 그 법인 · 구분에서 아직 목록을 받지 못한 곳(없으면 빈 글자) — 0대가 아니라 모름이다. */
  const gapOf = (family, corp, base) => {
    if (!gaps.has(family)) { let xs = []; try { xs = adapterOf(family)?.gaps?.() || []; } catch (e) { console.warn(`[키볼트] 가져오기 — ${family} 의 빠진 곳을 세지 못했습니다: ${String(e?.code || e?.name || 'Error').slice(0, 60)}`); } gaps.set(family, xs); }
    const why = [...new Set(gaps.get(family).filter((g) => g.corp === corp && g.kinds.includes(base)).map((g) => g.why))]; return why.length > 2 ? `${why.slice(0, 2).join(' · ')} 외 ${why.length - 2}곳` : why.join(' · ');
  };
  return { at, any, errors, byRef, list: [...byRef.values()], groups, gapOf };
}
/** 그 법인 · 바탕에서 이 글(이름 또는 주소)이 가리키는 대상들 — 이름으로 맞은 것과 주소로 맞은 것을 따로. 적은 포트와 등록된 포트가 다르면 주소로 맞은 것이 아니다(등록 주소에 포트가 없으면 호스트로 견준다). */
function lookup(T, corp, base, text) {
  const v = lc(text).trim(); const a = hostPort(v); const of = (k) => (T.at.get(`${corp}\n${k}`) || []).filter((x) => x.base === base);
  const names = of(`n\n${v}`); const hosts = a.host ? of(`a\n${a.host}`) : []; const addrs = a.port ? hosts.filter((x) => !x.port || x.port === a.port) : hosts;
  return { names, addrs, all: [...new Set([...names, ...addrs])], ports: addrs.length ? [] : [...new Set(hosts.map((x) => x.port))] };
}
const inGroup = (x, g) => lc(x.group).trim() === g || lc(x.groupId) === g || lc(x.groupId).split('|', 1)[0] === g;
/** 양식의 대상 칸에 적을 글 — 가져오기가 읽은 모양(readBack)으로 **같은 대상 하나**를 찾는 것을 고른다: 이름, 안 되면 주소(베어메탈은 주소:포트), 그래도 이름과 겹치면 https:// 를 붙인 주소. */
export function targetText(T, ref) {
  const x = T.byRef.get(ref); if (!x) return '';
  const g = x.family === 'vm' ? lc(x.group).trim() : ''; const hit = (text) => { const xs = lookup(T, x.corp, x.base, readBack(text)).all.filter((y) => !g || inGroup(y, g)); return xs.length === 1 && xs[0] === x; };
  return [x.name, x.addr, x.addr && !/^https?:/i.test(x.addr) ? `https://${x.addr}` : ''].find((v) => v && hit(v)) || x.addr || x.name;
}
/** 양식의 묶음 칸에 적을 글(VM 의 vCenter) — 이름이 읽은 뒤에 다른 글자가 되면 vCenter 의 id. */
export const groupText = (x) => (readBack(x.group) === String(x.group || '').trim() ? x.group : String(x.groupId || '').split('|', 1)[0]);
function catalog() {
  const corps = corpNames(); const corpName = new Map([[NO_CORP, NO_CORP_NAME], ...corps.names]);
  const kinds = new Map(); const list = A.listKinds(); for (const k of list) kinds.set(lc(k.key), k); const named = new Map(); for (const k of list) add(named, norm(k.name), k);
  const keys = new Map(); if (!KS.keyStoreLoadError()) for (const k of KS.listKeysRaw()) if (k.status === 'active') { add(keys, lc(k.name).trim(), k); if (lc(k.id) !== lc(k.name)) add(keys, lc(k.id), k); }
  return { corpOf: corps.corpOf, corpName, kindOf: (v) => kinds.get(lc(v).trim()) || one(named, norm(v)), kindName: (key) => list.find((k) => k.key === key)?.name || key, keys, kvUnread: A.kvState().mode === 'unreadable', groups: new Map() };
}
/** 허용 기능 칸 → 기능 id. 기능 · 기능 묶음을 id 와 이름으로 받는다(쉼표 · 공백으로 나눔 — 이름에 빈칸이 있는 묶음은 쉼표로). */
/** 전용 계정이 쓰는 기능의 표식 — 나누지 않은 것(null)과 전부를 적은 것은 같다(저장이 그렇게 맞춘다 — ops.js). 미리보기 → 적용(onto)과 기다림 → 저장(importApply.liveRows)이 이것 하나로 견준다. */
export const featOf = (list) => { const xs = new Set(list || []); return !xs.size || O.BM_FEATURES.every((f) => xs.has(f.id)) ? '' : [...xs].sort().join(); };
/** 기능의 이름 — 가져오기 파일에 적을 수 없는 기능(디스크 점검 설치 등)도 서버 접속 화면에서는 공통 계정에 켤 수 있다. 어느 목록에도 없는 것만 ‘모르는 기능’ 이다. */
const NAMES = new Map([...FEATURE_CATALOG.map((f) => [f.id, f.label]), ...O.BM_FEATURES.map((f) => [f.id, f.short])]);
const featNames = (list) => { const xs = new Set(list); const known = [...NAMES.keys()].filter((id) => xs.has(id)); if (known.length === xs.size && xs.size === O.BM_FEATURES.length && !featOf(list)) return '모든 기능'; return [...known.map((id) => NAMES.get(id)), ...(xs.size > known.length ? [`모르는 기능 ${xs.size - known.length}개`] : [])].join(' · ') || '없음'; };
/**
 * 여러 대에 걸리는 계정(묶음 · 구분 전체)의 허용 기능 표식 — 전용 계정과 뜻이 다르다(placement.featureBlocked): 정하지 않은 것(옛 공통 계정)은 ‘직접 켜야 하는 것’ 만 빼고 전부 · **빈 목록은 ‘어느 기능도 못 씀’**(전부로 보면 사람이 모두 끈 계정이 말없이 다시 켜진다 — 재현).
 */
const UNSET = Object.freeze(O.BM_FEATURES.filter((f) => !f.explicit).map((f) => f.id)); const sharedFeats = (list) => (Array.isArray(list) ? list : UNSET);
export const sharedOf = (list) => [...new Set(sharedFeats(list))].sort().join() || '-';
/** 묶음에 지금 걸린 계정의 표식 — 자격의 지문 + 허용 기능(베어메탈). 미리보기 → 적용과 기다림 → 저장(importApply)이 이것 하나로 견준다: 지문만 견주면 사람이 끈 ‘서버 명령 실행’ 이 여러 대에서 말없이 되살아났다(재현). */
export const groupSigOf = (g, family) => (g ? `${g[SIG] || ''}${family === 'bm' ? `|${sharedOf(g.features)}` : ''}` : '');
/** 있던 계정이 쓰는 기능까지 바꾸는 행 — 말하지 않으면 사람이 꺼 둔 기능이 다시 켜지는 것을 미리보기에서 알 수 없다. 여러 대에 걸리는 행은 기능을 적지 않았으면 있던 것을 잇는다. */
export const featNote = ({ family, scope, x, g, seen, input }) => {
  if (family !== 'bm' || (scope === 'target' ? !x : !input.features)) return []; const own = scope === 'target'; const all = (list) => (featOf(list) ? list : O.BM_FEATURES.map((f) => f.id));
  const lost = scope === 'group' && !!g.featuresUnknown; const [was, next] = own ? [all(x.features), all(input.features)] : [sharedFeats(scope === 'group' ? g.features : seen?.features), input.features]; return !lost && sharedOf(was) === sharedOf(next) ? [] : [`허용 기능도 바꿉니다(${lost ? '모름' : featNames(was)} → ${featNames(next)})`];
};
const FEATURE_OF = new Map([...O.BM_FEATURES.flatMap((f) => [f.id, f.label, f.short].map((n) => [norm(n), [f.id]])), ...O.FEATURE_SETS.flatMap((s) => [s.id, s.label].map((n) => [norm(n), [...s.features]]))]);
export function featuresOf(text) {
  const out = new Set(); let n = 0; let bad = null;   // n — 앞에서부터 센 이름의 순서(모르는 이름은 순서로만 말한다: 칸이 밀리면 비밀번호 조각이 든다)
  const take = (word) => { n += 1; const hit = FEATURE_OF.get(norm(word)); if (hit) hit.forEach((f) => out.add(f)); else bad ??= { bad: word, at: n }; };
  for (const part of String(text ?? '').split(/[,;]/)) { const s = part.trim(); if (!s) continue; if (FEATURE_OF.has(norm(s))) take(s); else for (const w of s.split(/\s/)) if (w) take(w); }
  return bad ? { ok: false, ...bad } : { ok: true, list: O.BM_FEATURES.map((f) => f.id).filter((f) => out.has(f)) };
}

/* ── 행 하나 ─────────────────────────────────────────────────── */

const filledOf = (r) => VALUES.filter((c) => (r.v[c] ?? '').trim() !== '' || !!r.k[c]); const authIn = (r) => AUTH_BY.get(norm(r.v.auth)) || '';
/** 인증 방식 — 적은 것이 먼저, 비었으면 채워진 값 칸으로. 다른 방식의 값 칸이 함께 차 있으면 어느 것이 맞는지 모른다. */
function authOf(r, kind) {
  const filled = filledOf(r); let auth = '';
  if (r.v.auth) { auth = authIn(r); if (!auth) return no('bad-auth', '인증 방식 칸의 글자를 알 수 없습니다 — password · ssh-key · domain · token 가운데 하나를 적어 주세요'); }
  else {
    if (filled.length > 1) return no('many-values', `값 칸이 둘 이상 차 있습니다(${filled.map((c) => LABEL[c]).join(' · ')}) — 하나만 남기거나 auth 칸을 적어 주세요`);
    if (!filled.length) return no('no-value', '값 칸(비밀번호 · SSH 키 · 토큰)이 모두 비어 있음');
    auth = filled[0] === 'key' ? 'ssh-key' : filled[0] === 'token' ? 'token' : (r.v.domain || /[\\@]/.test(r.v.username || '')) && kind.auths.includes('domain') ? 'domain' : 'password';
  }
  if (!kind.auths.includes(auth)) return { ...no('bad-auth', auth === 'ssh-key' && kind.os === 'windows' ? '이 구분은 SSH 키를 받지 않습니다(WinRM) — 비밀번호 또는 도메인 계정으로' : `이 구분은 ${AUTH[auth]} 방식을 받지 않습니다 — ${kind.auths.map((a) => AUTH[a]).join(' 또는 ')} 로`), auth };
  const col = VALUE_COL[auth]; const other = filled.filter((c) => c !== col);
  if (other.length) return { ...no('many-values', `${AUTH[auth]} 방식인데 다른 값 칸(${other.map((c) => LABEL[c]).join(' · ')})도 차 있습니다 — 하나만 남겨 주세요`), auth };
  if (r.k[col]) return { ...no('cell-type', CELL[r.k[col]] || CELL.error), auth };
  if (!filled.includes(col)) return { ...no('no-value', `이 인증 방식에 필요한 값 칸(${LABEL[col]})이 비어 있음`), auth };
  return { ok: true, auth, col };
}
/** 저장된 키를 이름으로 — 이름을 먼저 찾는다(‘ssh-prod’ 라는 이름의 키를 키 본문으로 보지 않게). 못 찾은 글자는 되돌리지 않는다. */
const KEY_BODY = /-----BEGIN|PuTTY-User-Key-File|^(?:ssh-[a-z0-9-]{1,40}|ecdsa-[a-z0-9-]{1,40}|sk-[a-z0-9@.-]{1,60})\s/i;
function keyOf(r, D) {
  const text = r.v.key; const k = one(D.keys, lc(text).trim());
  if (!k) return KEY_BODY.test(text) ? no('key-body', '키 본문은 파일로 받지 않습니다 — 키를 키볼트에 먼저 넣고 그 이름을 적어 주세요') : KS.keyStoreLoadError() ? no('store-unreadable', '키 저장소를 읽지 못해 키를 찾지 못했습니다') : no('key-missing', '저장된 SSH 키 가운데 그 이름이 없습니다 — SSH 키 탭의 이름을 적어 주세요');
  return k.many ? no('key-many', `같은 이름의 SSH 키가 ${k.many.length}개 있습니다 — 키볼트에서 이름을 다르게 바꾼 뒤 다시 올려 주세요`) : { ok: true, key: k };
}
/** 대상이 여럿인 까닭 — 무엇이 겹쳤는지에 따라 고치는 법이 다르다. */
function manyTargets(xs, { names, addrs }, kind, typedPort) {
  const byName = xs.filter((x) => names.includes(x)); const byAddr = xs.filter((x) => addrs.includes(x));
  if (byName.length > 1) { const places = new Set(byName.map((x) => x.groupId)).size; return kind.family === 'vm' && places > 1 ? `이름이 같은 VM 이 vCenter ${places === 2 ? '두' : places} 곳에 있습니다 — group 칸에 vCenter 이름을 적어 주세요` : byName.some((x) => !x.host) ? `이름이 같은 대상이 ${byName.length}대 있고 주소를 모르는 것이 있어 파일로는 가려낼 수 없습니다 — 키볼트 계정 화면에서 그 대상을 열어 넣어 주세요` : `이름이 같은 대상이 ${byName.length}대 있습니다 — target 칸에 주소를 적어 주세요`; }
  if (byName.length) return `적은 글자가 한 대상의 이름이면서 다른 대상의 주소입니다 — ${!typedPort && byAddr.every((x) => x.port) ? '주소:포트 로' : '주소 앞에 https:// 를 붙이거나 다른 이름으로'} 적어 주세요`;
  return !typedPort && byAddr.every((x) => x.port) ? `주소가 같은 대상이 ${byAddr.length}대 있습니다 — 주소:포트 로 적어 주세요` : `주소가 같은 대상이 ${byAddr.length}대 있습니다 — target 칸에 이름을 적어 주세요`;
}
/** 대상 찾기 — 그 법인 · 그 바탕 안에서 이름과 주소를 함께 본다. 하나로 정해지지 않으면 넣지 않는다. */
function findTarget(r, kind, corp, D, T) {
  const text = r.v.target; const v = lc(text).trim(); const base = kind.base || kind.key; const a = hostPort(v);
  const err = T.errors[kind.family]; if (err) return no('unreadable', `${err.reason} 대상을 찾지 못했습니다`);
  const f = lookup(T, corp, base, text); let xs = f.all; const gap = T.gapOf(kind.family, corp, base);
  if (!xs.length) {
    if (f.ports.length) return no('port-mismatch', `그 주소는 있지만 포트가 다릅니다(등록된 포트 ${f.ports.slice(0, 5).join(' · ')}) — 포트를 고치거나 그 서버를 먼저 등록해 주세요`);
    const named = (m, k) => (m.get(`${k}n\n${v}`) || []).concat(a.host ? (m.get(`${k}a\n${a.host}`) || []).filter((x) => !a.port || !x.port || x.port === a.port) : []);
    const here = named(T.at, `${corp}\n`)[0]; if (here) return no('kind-mismatch', `이 대상의 구분은 ${q(D.kindName(here.kind))} 입니다 — kind 칸을 고쳐 주세요`);
    if (gap) return no('target-gap', `${gap} — 받은 뒤 다시 올려 주세요(등록되지 않은 대상인지 아직 모릅니다)`);
    const other = named(T.any, '').find((x) => x.base === base); if (other?.corp === NO_CORP) return no('no-corp-target', NO_CORP_TEXT);
    return no('target-missing', other ? `이 법인에는 없는 대상입니다 — ${q(D.corpName.get(other.corp) || other.corp)} 에 있습니다` : '등록되지 않은 대상입니다 — 이름이나 주소를 확인해 주세요');
  }
  if (r.v.group) { const g = lc(r.v.group).trim(); const inG = xs.filter((x) => inGroup(x, g)); if (!inG.length) return no('group-mismatch', `이 대상은 group 칸에 적은 묶음에 있지 않습니다${xs.length === 1 && xs[0].group ? ` — ${q(xs[0].group)} 에 있습니다` : ''}`); xs = inG; }
  if (xs.length > 1) return no('many-targets', manyTargets(xs, f, kind, a.port));
  const x = xs[0];
  if (kind.custom && x.kind !== kind.key) return no('kind-mismatch', kind.family === 'bm' ? `이 대상은 지금 ${q(D.kindName(x.kind))} 구분입니다 — ${x.edge ? `엣지가 수집하는 서버는 사용자가 만든 구분에 넣을 수 없습니다. kind 칸을 ${q(D.kindName(x.kind))} 로` : '키볼트에서 대상의 구분을 먼저 바꾸거나 kind 칸을'} 고쳐 주세요` : `${q(kind.name)} 은 아직 대상을 넣을 수 없는 구분입니다 — kind 칸에 ${q(base)} 를 적어 주세요`);
  return { ok: true, x, gap: kind.family === 'vm' && !r.v.group ? gap : '' };
}
function findGroup(r, kind, corp, D) {
  if (kind.custom) return no('bad-kind', `묶음 계정은 기본 구분으로만 적습니다 — kind 칸에 ${q(kind.base)} 를 적어 주세요`); if (!r.v.group) return no('no-group', '범위가 group 인데 group 칸이 비어 있음');
  const k = `${corp}\n${kind.key}`; if (!D.groups.has(k)) { const c = groupChoices({ corp, kind: kind.key }); D.groups.set(k, { c, held: c.ok && c.groups.some((x) => x.has) ? adapterOf(kind.family).groups({ corp, base: kind.key }) || [] : [] }); } const { c, held } = D.groups.get(k); if (!c.ok) return no(c.code, c.reason);
  const g = lc(r.v.group).trim(); const xs = c.groups.filter((x) => lc(x.group).trim() === g || lc(x.groupId) === g); if (!xs.length) return no('bad-group', '이 법인에 group 칸에 적은 묶음이 없습니다 — 묶음(vCenter · 스캔 대역)의 이름을 확인해 주세요');
  if (xs.length > 1) return no('many-groups', `이름이 같은 묶음이 ${xs.length}개 있습니다 — 이름을 다르게 바꾼 뒤 다시 올려 주세요`);
  const cur = xs[0].has ? held.find((x) => x.groupId === xs[0].groupId) : null; return { ok: true, g: { ...xs[0], acct: cur?.acct || xs[0].acct || '', os: cur ? cur.os ?? null : null, features: cur?.features ?? null, ...(cur?.featuresUnknown ? { featuresUnknown: true } : {}) }, sig: groupSigOf(cur, kind.family) };
}
/** 칸이 밀렸을 수 있는 행인가 — 그런 행의 글자는 되돌리지 않는다(머리 주석). */
const shady = (r, scopeOk) => { const f = r.flags; const auth = r.v.auth ? authIn(r) : ''; const filled = filledOf(r); return !!(f.extra || f.unnamed || f.control || f.merged || f.tooLong) || !scopeOk || (!!r.v.auth && !auth) || !filled.length || (!!auth && !filled.includes(VALUE_COL[auth])) || Object.values(r.v).some((x) => isSealed(x.trimStart())); };
/** 칸의 모양이 어긋난 까닭(없으면 null) — 법인 · 구분을 찾기 전에 본다. */
function cellIssue(r, format) {
  const f = r.flags; const names = (xs) => xs.map((c) => LABEL[c]).join(' · ');
  if (f.control) return KEY_BODY.test(r.v.key || '') ? no('key-body', '키 본문은 파일로 받지 않습니다 — 키를 키볼트에 먼저 넣고 그 이름을 적어 주세요') : no('control-char', `${f.control.slice(0, 3).join(' · ')} 칸에 줄바꿈이나 제어 글자(탭 포함)가 들어 있습니다${format === 'csv' ? ' — 큰따옴표로 시작하는 값을 감싸지 않으면 다음 행까지 한 칸으로 읽힙니다' : ''}. 지우고 다시 올려 주세요`);
  if (f.tooLong) return no('too-long', `한 칸이 1,024자를 넘습니다(${names(f.tooLong)})`);
  if (f.extra) return no('extra-cells', '머리글보다 칸이 많습니다 — 쉼표가 든 값은 큰따옴표로 감싸고, 줄 끝에 남는 쉼표는 지워 주세요(그대로 넣으면 잘린 값이 저장됩니다)');
  if (f.unnamed) return no('unnamed-cells', '이름 없는 열에 값이 있습니다 — 쉼표가 든 값이 잘려 밀렸을 수 있습니다. 그 열에 이름을 적거나 값을 지워 주세요');
  if (f.merged) return no('merged', '병합된 셀에 걸친 행입니다 — 병합을 풀고 칸마다 값을 적어 주세요(법인 · 구분 칸의 세로 병합만 받습니다)');
  const bad = COLUMN_KEYS.find((c) => r.k[c] === 'error' || r.k[c] === 'formula-error'); return bad ? no('cell-error', `${LABEL[bad]} 칸이 오류 값입니다${r.k[bad] === 'formula-error' ? '(수식의 결과가 오류이거나 없음)' : ''} — 값을 텍스트로 적어 주세요`) : null;
}

/** 앞쪽 판정(저장소에 묻지 않는 것) — 어느 자리에 무엇을 넣는 행인가. 돌려주는 줄은 화면의 표 한 줄이 된다. */
function readRow(r, D, T, opts, now, { format, encoding }, veiled) {
  const out = { line: r.line, corp: '', corpName: r.v.corp || '', kind: '', kindName: r.v.kind || '', scope: '', name: r.v.target || '', group: r.v.group || '', auth: '', who: r.v.username || '', value: { state: 'none' }, verdict: 'skip', code: '', reason: '', notes: [], n: null };
  const skip = (x) => Object.assign(out, { verdict: 'skip', code: x.code, reason: x.reason });
  const found = D.corpOf(r.v.corp); const corp = found?.also ? found.id : found; const kind = r.v.kind ? D.kindOf(r.v.kind) : null; if (typeof corp === 'string') Object.assign(out, { corp, corpName: D.corpName.get(corp) }); if (kind?.key) Object.assign(out, { kind: kind.key, kindName: kind.name });
  const scope = r.v.scope ? SCOPE_BY.get(norm(r.v.scope)) || '' : r.v.target || r.k.target ? 'target' : r.v.group || r.k.group ? '' : 'all'; out.scope = scope;   // 못 읽은 칸(오류 · 결과 없는 수식)은 빈 칸이 아니다
  const a = kind?.key ? authOf(r, kind) : null; if (a?.auth) out.auth = a.auth; if (r.v.domain && a?.auth === 'domain' && !/[\\@]/.test(out.who)) out.who = `${r.v.domain}\\${out.who}`; if (a?.auth === 'token') out.who = '';
  const col = a?.auth ? VALUE_COL[a.auth] : filledOf(r)[0]; const val = col ? r.v[col] ?? '' : ''; if (col && (val.trim() !== '' || r.k[col])) out.value = { state: r.k[col] || 'given', ...(col !== 'key' && val !== val.trim() ? { spaces: true } : {}) };
  const odd = veiled || shady(r, !r.v.scope || !!scope); if (odd) { const known = (m, x) => m.has(`n\n${lc(x).trim()}`) || m.has(`a\n${hostPort(x).host}`); if (out.who) out.who = HIDDEN; if (out.name && !known(T.any, out.name)) out.name = HIDDEN; if (out.group && !T.groups.has(lc(out.group).trim())) out.group = HIDDEN; if (!out.corp && out.corpName) out.corpName = HIDDEN; if (!out.kind && out.kindName) out.kindName = HIDDEN; }
  const cell = cellIssue(r, format); if (cell) return skip(cell);
  if (!r.v.corp) { const xs = r.v.target ? T.any.get(`n\n${lc(r.v.target).trim()}`) || T.any.get(`a\n${hostPort(r.v.target).host}`) || [] : []; return skip(xs.length && xs.every((x) => x.corp === NO_CORP) ? no('no-corp-target', NO_CORP_TEXT) : no('no-corp', '법인 칸이 비어 있음')); }
  if (!corp) return skip(norm(r.v.corp) === norm(NO_CORP_NAME) ? no('no-corp-target', NO_CORP_TEXT) : no('bad-corp', odd ? '법인 칸의 글자가 목록에 없습니다' : `법인 ${q(r.v.corp)} 이 목록에 없습니다`)); if (corp.many) return skip(no('many-corps', `그 글자를 이름이나 키로 쓰는 법인이 ${corp.many.length}개 있습니다 — 법인의 키를 글자 그대로 적어 주세요`));
  if (!r.v.kind) return skip(no('no-kind', '구분 칸이 비어 있음'));
  if (!kind) return skip(D.kvUnread ? no('kv-unreadable', '키볼트 저장소를 읽지 못해 구분을 확인하지 못했습니다') : no('kind-missing', `${odd ? '구분 칸의 글자' : `구분 ${q(r.v.kind)} `}가 목록에 없습니다 — 설정 › 키볼트 › 구분 관리에서 먼저 추가`)); if (kind.many) return skip(no('many-kinds', `이름이 같은 구분이 ${kind.many.length}개 있습니다 — 구분의 키를 적어 주세요`));
  if (!scope) return skip(r.v.scope ? no('bad-scope', '범위 칸의 글자를 알 수 없습니다 — all · group · target 가운데 하나를 적어 주세요') : no('bad-scope', '묶음만 적혀 있습니다 — 묶음 계정이면 scope 칸에 group, 대상 한 개면 target 칸을 적어 주세요'));
  if (scope === 'all' && (r.v.target || r.v.group)) return skip(no('bad-scope', '범위가 구분 전체인데 대상이나 묶음도 적혀 있습니다 — 하나로 정해 주세요')); if (scope === 'group' && r.v.target) return skip(no('bad-scope', '범위가 묶음인데 대상도 적혀 있습니다 — 하나로 정해 주세요')); if (scope === 'target' && !r.v.target) return skip(no('no-target', '범위가 target 인데 target 칸이 비어 있음'));
  const typed = IDENT.find((c) => r.k[c] && r.k[c] !== 'formula'); if (typed) return skip(no('cell-type', `${LABEL[typed]} 칸이 ${CELL[r.k[typed]] || CELL.error}`));
  if (!a.ok) return skip(a);
  if (Object.values(r.v).some((x) => isSealed(x.trimStart()))) return skip(no('sealed-input', SEALED_INPUT_REASON));   // 앞 공백까지 본다(전역 가드와 같은 규칙) — 저장할 때 공백을 떼는 칸(토큰)으로 암호문이 들어갔다
  if (a.col !== 'key' && !O.secretGiven(val.trim())) return skip(no('masked-value', `${LABEL[a.col]} 칸이 가림 글자(********)입니다 — 화면이나 내보낸 파일에서 가린 표시이지 값이 아닙니다. 실제 값을 적어 주세요`));
  if (a.auth !== 'token' && !r.v.username) return skip(no('no-user', '계정 칸이 비어 있음'));
  let key = null; if (a.auth === 'ssh-key') { const k = keyOf(r, D); if (!k.ok) return skip(k); key = k.key; out.value.key = key.name; }
  const e = O.expiresInput(r.v.expires || null, now); if (!e.ok) return skip(r.v.expires && e.code === 'bad-date' ? no('bad-date', '만료일은 연-월-일(예: 2027-03-01)로 적어 주세요') : e); if (e.at) out.value.expires = new Date(e.at).toISOString().slice(0, 10); if (r.v.note) out.value.note = true;
  const place = scope === 'all' ? { id: `k:${corp}|${kind.key}` } : scope === 'group' ? findGroup(r, kind, corp, D) : findTarget(r, kind, corp, D, T); if (place.ok === false) return skip(place);
  if (place.g) { out.group = place.g.group; place.id = A.groupPlace(kind.family, corp, kind.key, place.g.groupId, place.g.os); } if (place.x) { out.name = place.x.name; out.group = place.x.group; if (place.x.addr) out.addr = place.x.addr; place.id = A.targetPlace(place.x.ref); }
  // 허용 기능 — 파일의 칸 → 올릴 때 고른 기본값 → 지금 값(기능을 나눠 둔 전용 계정을 덮을 때. 비우면 저장 함수는 ‘모든 기능’ 으로 읽어, 비밀번호만 바꾸려던 행이 물려받던 계정을 밀어냈다)
  //   keep — 파일도 기본값도 기능을 정하지 않은 대상 행이다: 기다리는 동안 사람이 기능을 고쳤으면 저장할 때의 것을 쓴다(여기서 읽은 것으로 되돌리지 않는다 — importApply.releaseMany)
  let features; let keep = false; if (kind.family === 'bm') {
    if (r.v.features) { const f = featuresOf(r.v.features); if (!f.ok) return skip(no('bad-features', `${f.at}번째 기능 이름을 알 수 없습니다 — 기능이나 기능 묶음의 이름을 적어 주세요`)); features = f.list; }
    else if (opts.features) { features = scope === 'target' || !Array.isArray(kind.features) ? [...opts.features] : opts.features.filter((x) => kind.features.includes(x)); if (!features.length) return skip(no('bad-features', '올릴 때 고른 기본 기능 가운데 이 구분이 쓰는 것이 없습니다 — features 칸을 적어 주세요')); }
    else { keep = !!place.x; if (place.x?.features) features = [...place.x.features]; }
  }
  const note = r.v.note || ''; if (note.length > 200) out.notes.push('메모가 200자를 넘어 앞 200자만 넣습니다'); const token = a.auth === 'token'; if (token && val !== val.trim()) out.notes.push('토큰의 앞뒤 공백은 떼고 넣습니다');
  const input = { auth: a.auth, ...(token ? {} : { username: r.v.username }), ...(a.auth === 'domain' ? { domain: r.v.domain || '' } : r.v.domain ? { domain: r.v.domain } : {}), ...(token ? { token: val.trim() } : key ? { keyRef: key.id } : { password: val }), ...(features ? { features } : {}), ackPassword: true };
  return Object.assign(out, { verdict: 'new', gap: place.gap || '', corpAlso: (found.also || []).map((x) => D.corpName.get(x) || x), csv: format === 'csv', guessed: encoding === 'euc-kr', sig: place.x?.sig || place.sig || '', item: { place: place.id, scope, corp, kind: kind.key, base: kind.base || kind.key, family: kind.family, x: place.x || null, g: place.g || null, input, keep, expires: e.at, note: note.slice(0, 200).trim() } });
}

/* ── 전체 ────────────────────────────────────────────────────── */

/** 올릴 때의 선택. 기능은 고른 그대로 둔다 — 네 개를 다 고른 것을 ‘고르지 않음’ 으로 바꾸면 ‘서버 명령 실행’ 이 말없이 빠진다. 빈 목록만 고르지 않음이다. shapeOk — 머리글보다 짧은 줄은 끝의 빈 칸을 생략한 것이라고 사람이 답했다. */
export const parseOptions = (o = {}) => { const f = Array.isArray(o.features) ? O.BM_FEATURES.map((x) => x.id).filter((x) => o.features.includes(x)) : []; return { overwrite: o.overwrite === true, shared: o.shared === true, features: f.length ? f : null, shapeOk: o.shapeOk === true }; };
/** 여러 대상에 걸리는 행의 말 — own: 그 대상 가운데 같은 파일이 전용 계정을 넣는 대수(모든 기능에 쓰는 것이면 적용할 때 이 계정에서 빠진다) · direct: 붙어 볼 대상이 없어 저장 함수가 확인을 요구하지 않는다. */
const manyText = (n, own, direct) => (n === 0 ? '지금 걸리는 대상은 없습니다 — 맞으면 체크해서 넣기. 확인할 대상이 없어 바로 저장합니다'
  : `${n === null ? '몇 대에 걸리는지 지금은 셀 수 없습니다' : `이 한 줄이 대상 ${n}대에 걸립니다${own ? `(같은 파일의 전용 계정 ${own}대 포함)` : ''}`} — 맞으면 체크해서 넣기. ${direct ? '지금 붙어 볼 수 있는 대상이 없어 확인하지 않고 바로 저장합니다' : '적용 뒤 한 대 먼저 확인합니다'}`);
/** 엑셀이 긴 숫자를 바꿔 적은 꼴(4.11E+15) — CSV 에는 칸 종류가 없어 글자로만 짐작한다. */
const EXPONENT = /^\d(?:\.\d{1,20})?E[+-]\d{2,3}$/i;
/** 눈에 보이지 않는 글자 — 복사하며 따라온다. */
const INVISIBLE = /[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/;
/** 화면에 묻는 말 — 여러 대상에 걸림 · 다른 묶음도 쓰는 계정 · 아직 못 받은 vCenter · 앞뒤 공백 · 보이지 않는 글자 · 짐작한 인코딩 · 지수 표기 · 제조사 기본값. */
function asks(row, own) {
  const { input, scope, family } = row.item; const out = []; const pw = input.password ?? ''; const ask = (code, text) => out.push({ code, text });
  if (scope !== 'target') ask('many', manyText(row.n, own, row.wait === 'direct'));
  if (row.elsewhere) ask('shared-elsewhere', `${row.n === 0 ? row.elsewhere.replace(/\.$/, '') : `${row.elsewhere} 먼저 붙어 보는 것은 모두 합쳐 한 대뿐입니다`} — 맞으면 체크해서 넣기`);
  if (row.corpAlso.length) ask('corp-name', `법인 칸의 글자가 이 법인의 키이면서 다른 법인의 이름이기도 합니다(이 행은 키로 읽어 ${q(row.corpName)} 로 봅니다) — 맞으면 체크해서 넣기`);
  if (row.gap) ask('gap', `${row.gap} — 거기에도 이름이 같은 VM 이 있는지 모릅니다. 맞으면 체크해서 넣기`);
  if (pw !== pw.trim()) ask('spaces', `비밀번호 ${pw === pw.trimStart() ? '끝' : pw === pw.trimEnd() ? '앞' : '앞뒤'}에 공백이 있습니다 — 맞으면 체크해서 넣기`);
  const unseen = [['username', input.username], ['domain', input.domain], ['password', pw.trim()], ['token', input.token]].filter(([, v]) => v && INVISIBLE.test(v)).map(([c]) => LABEL[c]); if (unseen.length) ask('invisible', `${unseen.join(' · ')} 칸에 눈에 보이지 않는 글자가 들어 있습니다(복사할 때 따라온 것일 수 있음) — 맞으면 체크해서 넣기`);
  if (row.guessed && /[^\u0000-\u007f]/.test(input.token ?? pw)) ask('encoding', `이 파일을 한국어 인코딩(EUC-KR)으로 읽었는데 ${input.token !== undefined ? '토큰' : '비밀번호'}에 영문 밖의 글자가 있습니다 — 다른 인코딩으로 저장한 파일이면 값이 달라집니다. 맞으면 체크해서 넣기`);   // 다른 인코딩의 두 글자가 우연히 한글 한 글자로 풀리는 것은 가려낼 수 없다
  if (row.csv && EXPONENT.test(input.token ?? pw)) ask('exponent', `${input.token !== undefined ? '토큰이' : '비밀번호가'} 지수 표기 꼴입니다(예: 1.23E+15) — Excel 이 긴 숫자를 바꿔 적은 것일 수 있습니다. 맞으면 체크해서 넣기`);
  if (input.password && isDefaultCred(family, input.username, input.password)) ask('default', '제조사 기본값과 같은 계정 · 비밀번호 조합입니다 — 넣을 수는 있지만 바꾸기를 권합니다');
  return out;
}
/** 저장 함수가 ‘확인한 뒤에’ 라고 답하는 코드 — 붙어 볼 한 대를 고르라 · 지금은 못 붙는다 · 걸릴 대상이 모두 다른 대기를 기다린다. */
const WAITS = new Set(['need-verify', 'not-now', 'only-others']);
/** 구분 전체 · 묶음 행 — 화면의 저장을 dryRun 으로 묻는다. 확인한 뒤에 저장한다는 답(WAITS)은 ‘넣을 수 있다’ 이다(적용 뒤 한 대 먼저). 적용이 묻는 것과 같게 묻는다(importApply.save): tryPending — 승인을 기다리는 서버만 있어도 그 한 대에 먼저 붙는다 · wait — 지금만 못 붙으면(vCenter 불통) 확인 없이 저장하지 않는다.
 *   mine — 이 계정에 걸린 대상 가운데 같은 파일이 전용 계정을 넣는 행(ref → 행): 적용은 그것을 먼저 하므로 이 계정에서 빠질 것(leaves)은 확인할 후보에서 뺀다. 빼지 않으면 ‘한 대 먼저 확인합니다’ 라고 한 행이 확인 없이 저장됐다(재현). 남은 것이 모두 그 행들이면, 그 가운데 확인을 기다리는 것이 있을 때만 함께 기다린다. */
async function judgeShared(row, opts, mine) {
  const { item } = row; const out = [...mine].filter(([, x]) => leaves(x)); const skip = new Set(out.map(([ref]) => ref)); const free = (r) => (r.code === 'only-others' && !out.some(([, x]) => x.first === 'check') ? { ...r, ok: true } : r);
  if (item.scope === 'all') {
    const cur = item.family === 'bm' ? A.acctFor(item.corp, item.kind) : null; if (cur?.unreadable) return no('kv-unreadable', '키볼트 저장소를 읽지 못했습니다'); if (cur && !opts.overwrite) return { same: true };
    item.seen = cur ? { id: cur.id, updatedAt: cur.updatedAt, features: cur.features ?? null } : null; const r = await O.saveKindAccount({ input: sharedInput(item), dryRun: true, tryPending: true, skip }); return settle(free(r), item);
  }
  if (item.g.has && !opts.overwrite) return { same: true }; item.seen = { acct: item.g.acct };
  return settle(free(await saveGroupAccount({ corp: item.corp, kind: item.kind, groupId: item.g.groupId, acct: item.g.acct, input: item.input, dryRun: true, tryPending: true, wait: true, skip })), item);
}
/** 구분 전체 계정의 저장 함수가 받는 모양(만료일 · 메모는 계정 줄에 함께 든다). 메모 칸이 비었으면 싣지 않는다 — 있던 메모를 잇는다(대상 · 묶음 행과 같은 규칙). 만료일은 새 값의 것이라 비었으면 없앤다. */
export const sharedInput = (item) => ({ ...item.input, corp: item.corp, kind: item.kind, ...(item.seen?.id ? { id: item.seen.id, updatedAt: item.seen.updatedAt } : {}), expires: item.expires ? new Date(item.expires).toISOString().slice(0, 10) : null, ...(item.note ? { note: item.note } : {}) });
/** dryRun 의 답 → 판정. 저장이 묶음 밖에도 미치면(베어메탈의 공통 계정) elsewhere 로 묻고, 그 밖의 안내(VM 전용 계정은 그대로 · 저장되는 곳)는 메모로 싣는다. */
export const settle = (r, item) => {
  if (!r.ok && !WAITS.has(r.code)) return r; const e = r.effect || {}; const away = item.family === 'bm' && item.scope === 'group' ? e.note || '' : ''; const notes = [...new Set([r.ok ? r.note || '' : '', away ? '' : e.note || ''].filter(Boolean))];
  return { ok: true, direct: r.ok === true, n: e.uses === null || e.uses === undefined ? null : e.uses + (e.pending || 0), note: notes.join(' · '), elsewhere: away };
};
const SAME = '이미 있는 계정 — ‘값도 바꿉니다’ 가 꺼져 있음';

/** 물려받은 계정이 걸리는 대상인가 — 전용 계정을 일부 기능에만 쓰는 서버(베어메탈)의 나머지 기능은 물려받은 계정이다. 통째로 빼면 ‘한 대 먼저 확인합니다’ 라고 한 행이 확인할 서버를 찾지 못해 로그인 없이 저장됐다(재현). */
const inherits = (x) => !x.own || (x.family === 'bm' && !!x.features);
/** 같은 파일의 이 대상 행이 그 대상을 여러 대상에 걸리는 계정에서 빼는가 — 기다리는 행은 끝날 때까지 예외로 두고(othersOf), 일부 기능에만 쓰는 행은 나머지 기능이 그대로 물려받는다. */
const leaves = (r) => r.item.family !== 'bm' || !(r.item.input.features?.length < O.BM_FEATURES.length);
/** 이 구분 전체 · 묶음 계정이 지금 걸리는 대상인가 — 같은 파일이 그 대상에 전용 계정을 넣으면 이 계정에서 빠진다(순서는 쓰이는 계정의 순서: 전용 → 사용자 구분 → 묶음 → 기본). */
const covers = (it, x) => inherits(x) && x.family === it.family && x.corp === it.corp && !(x.family === 'bm' && x.edge) && (it.scope === 'group' ? x.groupId === it.g.groupId && x.base === it.base && (x.family !== 'idrac' || x.level === 'group') && x.level !== 'kind' : it.kind !== it.base ? x.kind === it.kind : x.base === it.kind && x.level !== 'group' && x.level !== 'kind');
const PROVED = '접속 시험이 한 대에서 확인한 뒤에 쓰입니다'; const BLIND = '이 포탈이 붙을 수 있는 대상이 없어 확인하지 않고 바로 저장합니다';
/** 확인 없이 저장하는 묶음의 까닭 — 틀린 값이면 누가 언제 몇 대에 보내는가. */
const blindText = ({ edge, off }) => `${BLIND} — ${!edge ? `꺼져 있거나 꺼 둔 대상이라, 틀린 값이면 다시 켰을 때의 수집이 ${off}대에` : `틀린 값이면 엣지의 다음 수집이 ${edge}대에${off ? `, 다시 켰을 때의 수집이 ${off}대에` : ''}`} 보냅니다`;
/** ‘한 대 먼저’ 로 넣을 대상 한 개짜리 행(머리 주석) — 네트워크 장비는 이 파일에서 같은 계정 · 같은 비밀번호인 행이 둘 이상일 때. 체크하지 않은 ‘확인 필요’ 행도 센다(미리보기와 적용이 같게). */
export function markFirst(rows) {
  const xs = []; for (const r of rows) { const k = r.item?.scope === 'target' ? attemptKey(r.item.input) : null; if (k) xs.push({ r, k, id: packKey(k), net: r.item.family === 'network' && r.item.input.password !== undefined }); }
  const nets = new Map(); for (const x of xs) if (x.net) nets.set(x.id, (nets.get(x.id) || 0) + 1); const go = xs.filter((x) => x.k.domain || (x.net && nets.get(x.id) > 1));
  const packs = new Map(); for (const { r, id } of go) { const p = packs.get(id) || { near: false, edge: 0, off: 0 }; packs.set(id, p); const x = r.item.x; if (x.reach !== 'never') p.near = true; else p[x.edge ? 'edge' : 'off'] += 1; }
  for (const { r, k, id } of go) { const p = packs.get(id); r.first = p.near ? 'check' : 'direct'; r.pack = id; r.reason = [r.reason, `${k.domain ? '도메인 계정' : `같은 계정을 쓰는 장비 ${nets.get(id)}대`} — ${p.near ? PROVED : blindText(p)}`].filter(Boolean).join(' · '); }
}
/** 이 행의 값이 어떻게 저장되는가 — 'check' 접속 시험이 한 대에서 확인한 뒤 · 'direct' 확인할 대상이 없어 바로 · '' 그 대상의 자기 계정이라 바로. 구분 전체 · 묶음 행은 저장 함수의 답(wait)이다. */
const firstOf = (r) => r.first || r.wait || '';
/** 넣을 행이 저장소의 대기 자리를 몇 개 쓰는가 — 확인을 기다리는 계정마다 하나 · 구분 전체 · 묶음 행마다 하나(바로 저장할 것도 적용하는 동안 자리를 쓴다 — importApply.js). 확인 없이 저장하는 대상 행은 자리를 쓰지 않는다. */
const holdsOf = (rows) => { const go = rows.filter((r) => r.verdict === 'new'); return new Set(go.filter((r) => r.first === 'check').map((r) => r.pack)).size + go.filter((r) => r.item.scope !== 'target').length; };
export const SHAPE = '머리글보다 칸이 적은 줄이 있는 파일입니다 — 끝의 빈 칸을 생략한 것인지 먼저 답해 주세요. 가운데 칸이 빠진 것이면 값이 앞 칸으로 밀려 있습니다';
/** 같은 자리를 적은 행 — 수와 앞의 6개만(5,000행이 모두 같은 자리면 행마다 5,000개를 훑었다). */
const put = (m, k, line) => { const x = m.get(k); if (!x) m.set(k, { n: 1, lines: [line] }); else { x.n += 1; if (x.lines.length < 6) x.lines.push(line); } };
const othersOf = (x, line) => x.lines.filter((l) => l !== line).slice(0, 5).join(', ');

/**
 * 파일 하나의 판정.
 * @param {{buf:Buffer, fileName?:string, options?:{overwrite?:boolean, shared?:boolean, features?:string[]|null, shapeOk?:boolean}, ack?:number[], now?:number}} o ack — 사람이 체크한 ‘확인 필요’ 행의 번호
 * @returns {Promise<{ok:true, format, encoding, sheet, commented, shape, unknownColumns, rows:object[], counts:{new,same,confirm,skip,first,direct,memo}, holdsNeeded:number, replaces:number, replacesAsk:number, kinds:{key,name,n}[], options, planSig:string}|{ok:false,code,reason,status}>}
 *   sheet — 읽은 시트(xlsx 만) · commented — 머리글 아래에서 # 로 시작해 읽지 않은 행 · replaces(replacesAsk) — ‘새로 넣음’(‘확인 필요’) 가운데 지금 있는 계정의 값을 바꾸는 행 수.
 *   shape — 머리글보다 칸이 적은 줄(importFile.js · 답한 뒤에도 그대로 준다) · counts.first · direct — ‘새로 넣음’ 가운데 확인한 뒤 · 확인 없이 바로 저장할 행 · counts.memo — ‘새로 넣음’ 과 ‘확인 필요’ 가운데 메모가 있는 행 · holdsNeeded — ‘새로 넣음’ 이 쓸 대기 자리.
 */
export async function planImport({ buf, fileName = '', options = {}, ack = [], now = Date.now() } = {}) {
  const f = await parseVaultFile(buf, { fileName }); if (!f.ok) return { ...f, status: 400 };
  if (datacentersLoadError()) return no('dc-unreadable', '법인 목록(datacenters.json)을 읽지 못해 판정하지 못했습니다.', 503);
  await O.readyBusy(); A.readySig();   // 지금 값의 지문을 셀 열쇠 — 없으면 모두 빈 글자라 ‘그 사이 비밀번호가 바뀌었는지’ 를 모른다(처음 쓰는 설치). 봉인할 수 없으면 적용이 막힌다
  const opts = parseOptions(options); const acked = new Set((Array.isArray(ack) ? ack : []).map(Number)); const D = catalog(); const T = await targetIndex(); const pause = createYielder(); const rows = [];
  const veiled = !!f.shape && !opts.shapeOk; for (const r of f.rows) { rows.push(readRow(r, D, T, opts, now, f, veiled)); await pause(); }
  const at = new Map(); const byAcct = new Map(); for (const r of rows) if (r.item) { put(at, r.item.place, r.line); if (r.item.family === 'bm' && r.item.scope === 'group' && r.item.g.has && r.item.g.acct) put(byAcct, r.item.g.acct, r.line); }
  const bulks = {}; const bulkOf = (fam) => (bulks[fam] ||= fam === 'bm' ? O.bulkOwn() : adapterOf(fam).bulk());
  const judge = async (row) => {
    const { item } = row; const shared = item.scope !== 'target'; const skip = (x) => { Object.assign(row, { verdict: 'skip', code: x.code, reason: x.reason, item: undefined }); };
    const twins = at.get(item.place); if (twins.n > 1) return skip(no('duplicate', `같은 자리를 적은 행이 또 있습니다(${othersOf(twins, row.line)}행${twins.n > 6 ? ' 등' : ''}) — 한 줄만 남겨 주세요`));
    if (shared && !opts.shared) return skip(no('shared-off', '구분 전체 · 묶음 행입니다 — 받으려면 위의 ‘구분 전체 · 묶음 행도 받습니다’ 를 켜고 다시 읽어 주세요'));
    const same = shared && opts.overwrite ? byAcct.get(item.g?.has ? item.g.acct : '') : null; if (same?.n > 1) return skip(no('shared-acct', `두 묶음이 같은 공통 계정을 씁니다(${othersOf(same, row.line)}행) — 서버 접속에서 계정을 나눈 뒤 다시 올려 주세요`));
    const mine = shared ? new Map(rows.filter((x) => x.item?.x && covers(item, x.item.x)).map((x) => [x.item.x.ref, x])) : null;   // 체크하지 않은 ‘확인 필요’ 도 센다(판정 지문이 체크와 무관하게)
    let j; if (shared) j = await judgeShared(row, opts, mine); else if (item.x.own && !opts.overwrite) j = { same: true }; else { const b = bulkOf(item.family); j = b.ok ? b.judge({ id: parseRef(item.x.ref).id, expectAddr: item.x.expectAddr, input: item.input }) : b; }
    if (j.code === 'bad-domain') row.who = HIDDEN;   // 도메인 칸의 글자가 도메인이 아니다 — 칸이 밀린 비밀번호일 수 있다
    if (j.same) { Object.assign(row, { verdict: 'same', code: 'exists', reason: SAME, item: undefined }); return; } if (!j.ok) return skip(j);
    if (shared) { row.n = j.n; row.elsewhere = j.elsewhere; row.wait = j.direct ? 'direct' : 'check'; } if (shared ? item.seen?.id || item.g?.has : item.x.has) { row.replaces = true; row.notes.unshift(REPLACES, ...featNote(item)); } if (j.note) row.notes.push(j.note);
    const own = shared && row.n ? Math.min(row.n, mine.size) : 0; const ask = asks(row, own); row.asks = ask.map((x) => x.code); row.reason = [...ask.map((x) => x.text), ...row.notes].join(' · ');
    if (ask.length && !acked.has(row.line)) row.verdict = 'confirm'; else if (ask.length) row.acked = true;
  };
  // 대상 한 개짜리 행을 먼저 — 여러 대상에 걸리는 행은 ‘같은 파일의 전용 계정 N대’ 를 세어 말한다
  for (const shared of [false, true]) { for (const row of rows) { await pause(); if (row.item && (row.item.scope !== 'target') === shared) await judge(row); } if (!shared) markFirst(rows); }
  for (const row of rows) { const it = row.item; if (!it || it.scope === 'target' || it.family !== 'bm') continue; await pause(); it.servers = T.list.filter((x) => x.family === 'bm' && x.corp === it.corp && !x.edge && inherits(x) && (it.scope === 'all' ? x.kind === it.kind || x.base === it.kind : x.groupId === it.g.groupId && x.base === it.base)).map((x) => [parseRef(x.ref).id, x.expectKey]); }
  await pause(); const planSig = sigOf(buf, opts, rows, f.shape); const holdsNeeded = holdsOf(rows); await pause();   // 지문과 자리는 아래에서 가리기 전의 판정으로 — 답하면 그대로 넣는 것이다
  if (veiled) for (const r of rows) if (r.verdict === 'new' || r.verdict === 'confirm') Object.assign(r, { verdict: 'confirm', code: 'shape', asks: ['shape'], reason: SHAPE });
  const counts = { new: 0, same: 0, confirm: 0, skip: 0, first: 0, direct: 0, memo: 0 }; const kinds = new Map(); for (const r of rows) { counts[r.verdict] += 1; const w = r.verdict === 'new' ? firstOf(r) : ''; if (w) counts[w === 'direct' ? 'direct' : 'first'] += 1; if (r.item && r.value.note) counts.memo += 1; const k = r.kind || ''; const x = kinds.get(k) || { key: k, name: k ? r.kindName : '알 수 없는 구분', n: 0 }; x.n += 1; kinds.set(k, x); }
  const replaces = (v) => rows.filter((r) => r.replaces && r.verdict === v).length; await pause();
  return { ok: true, format: f.format, encoding: f.encoding, sheet: f.sheet, commented: f.commented, shape: f.shape, columns: f.columns.length, unknownColumns: f.unknownColumns.slice(0, 20), rows, counts, holdsNeeded, replaces: replaces('new'), replacesAsk: replaces('confirm'), kinds: [...kinds.values()], options: opts, planSig };
}

/**
 * 미리보기와 적용이 같은 파일 · 같은 판정인가 — 이 프로세스의 난수 열쇠로 만든 표식이라 파일 내용을 알아볼 수 없다(포탈이 다시 시작하면 미리보기부터 다시). 체크한 행은 넣지 않는다.
 * 넣을 행(새로 넣음 · 확인 필요)은 **무엇 위에 넣는지**까지 담는다: 자리 · 접속처 · 지금 값의 지문 · 지금의 허용 기능(파일이 기능을 정한 행도 — 미리보기 뒤 사람이 끈 ‘서버 명령 실행’ 이 말없이 되살아났다 · 재현) · 구분 전체 계정의 id 와 고친 때 · 묶음에 걸린 계정. 그대로 · 건너뜀 행의 것은 담지 않는다(상관없는 변경으로 거절하지 않게).
 */
const KEY = crypto.randomBytes(32); const mac = (x) => crypto.createHmac('sha256', KEY).update(x).digest('base64url').slice(0, 24);
const onto = ({ item: it, sig }) => (it ? [it.place, it.x?.expectAddr || '', it.x?.expectKey || '', sig, it.seen?.id || '', it.seen?.updatedAt ?? '', it.seen?.acct || '', it.input.features || null, it.x && it.family === 'bm' ? featOf(it.x.features) : null] : null);
const sigOf = (buf, { shapeOk: _s, ...opts }, rows, shape) => `${mac(buf)}.${mac(JSON.stringify([opts, shape, rows.map((r) => [r.line, r.verdict === 'confirm' || r.acked ? 'ask' : r.verdict, r.code, r.asks || null, r.n, firstOf(r), onto(r)])]))}`;
/** @returns {''|'file'|'plan'} 무엇이 다른가 */
export function sigDiff(a, b) { const [f1 = '', p1 = ''] = String(a || '').split('.'); const [f2 = '', p2 = ''] = String(b || '').split('.'); return f1 !== f2 ? 'file' : p1 !== p2 ? 'plan' : ''; }

/** 응답에 싣는 한 줄 — 비밀이 없다. 아는 칸만 고른다(새 칸이 저절로 새지 않게). */
export const publicRow = (r) => ({ line: r.line, corp: r.corp, corpName: String(r.corpName || '').slice(0, 80), kind: r.kind, kindName: String(r.kindName || '').slice(0, 80), scope: r.scope, name: String(r.name || '').slice(0, 256), group: String(r.group || '').slice(0, 200), ...(r.addr ? { addr: String(r.addr).slice(0, 256) } : {}), auth: r.auth, who: String(r.who || '').slice(0, 256), value: { state: r.value.state, ...(r.value.spaces ? { spaces: true } : {}), ...(r.value.key ? { key: r.value.key } : {}), ...(r.value.expires ? { expires: r.value.expires } : {}), ...(r.value.note ? { note: true } : {}) }, verdict: r.verdict, ...(firstOf(r) ? { first: firstOf(r) } : {}), ...(r.replaces ? { replaces: true } : {}), reason: r.reason, code: r.code, n: r.n });
