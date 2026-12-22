/**
 * pwrotate/unsaved.js — '새 비밀번호를 포탈에 저장하지 못한 서버' 를 아는 자리는 **대상 행의 `unsaved` 칸 하나**다(랙 73회차 R73W-3 · R73W-4).
 *
 * 왜: 72회차는 대상 메모(글자)에서 '저장 계정 갱신 실패' 를 찾아 대수를 셌다. 메모는 다시 변경하면 통째로 새로 써지고(대수가 말없이 사라졌다) 뒤늦은 검증 · 재검증은 뒤에
 *   이어 붙이기만 해(풀린 뒤에도 영영 1대로 남았다) 상태를 담을 자리가 아니었다. 이제 계정마다 [저장처, 까닭] 을 칸에 두고, 메모의 그 조각과 회차의 대수는 **여기서 만든다**.
 *  · 칸의 꼴: `[[계정, [[저장처, 까닭 코드 | '']]], …]`(JSON · 값 없음). 없으면 null. 저장 결과가 새로 나올 때마다 그 계정의 것만 바꾼다(다른 계정의 것은 그대로).
 *  · 저장할 까닭이 없는 것(다른 계정 · 공통 계정 · SSH 키 · 계층 지정 · 주소만)은 넣지 않는다. 다시 지은 VM(uuid 가 다르다)도 — 그 번호의 저장 계정은 이제 새 VM 의 것이다.
 *  · `recheck` 가 등록부의 **지금 값**을 다시 본다 — 사람이 원장의 값으로 고쳤거나 · 항목을 지웠거나 · 공통 계정으로 바꿨으면 뺀다(값은 이 함수 안에서만 견준다).
 */
import { jparse } from './db.js';
import { SHARED_TEXT, ownEntryCode } from './ownEntry.js';
import * as L from './ledger.js';
import { createYielder } from '../util/timeSlice.js';

/** 저장 계정이 있는 곳의 이름(메모는 화면에 그대로 나온다 — 72회차 R72W-4). */
export const WHERE_TEXT = Object.freeze({ idrac: 'iDRAC 계정', bmstor: 'OS 계정(서버 등록)', 'gpu-guest': 'GPU 게스트 계정' });
export const whereText = (x) => WHERE_TEXT[x] || x;
const HEAD = '새 비밀번호를 포탈에 저장하지 못한 서버';
const listOf = (text) => { const l = jparse(text, []); return (Array.isArray(l) ? l : []).filter((x) => Array.isArray(x) && typeof x[0] === 'string' && Array.isArray(x[1])); };
const textOf = (list) => (list.length ? JSON.stringify(list) : null);

/** 저장 결과 하나가 '저장하지 못함' 인가 — 메모(`runner.syncNotes`)는 이것을 빼고 적는다. */
export const isUnsaved = (skip) => skip?.code === 'endpoint-moved' && skip.where !== 'gpu-guest';
/** 그 계정의 저장 결과(`credsync.syncStored`)로 칸을 고친 새 글자(순수). */
export function putUnsaved(text, account, s) {
  const bad = [...(s?.failed || []).map((f) => [String(f.where), '']), ...(s?.skipped || []).filter(isUnsaved).map((k) => [String(k.where), k.code])];
  return textOf([...listOf(text).filter(([a]) => a !== account), ...(bad.length ? [[account, bad]] : [])]);
}
/** 화면에 보이는 조각들(순수) — 같은 글은 한 번. */
export const unsavedNotes = (text) => [...new Set(listOf(text).flatMap(([, list]) => list.map(([w, code]) => (code ? `저장 계정 갱신 안 함(${whereText(w)} — ${SHARED_TEXT[code] || code})` : `저장 계정 갱신 실패(${whereText(w)})`))))];

/** 등록부의 지금 값을 묻는 창구 — 저장처마다 한 번만 읽어 번호로 찾는다(74회차 R74L-4: 저장하지 못한 서버마다 등록부 전체를 복사해 500대에 0.3초를 막았다). */
async function storedIndex() {
  const [B, I, H] = await Promise.all([import('../bmstor/registry.js'), import('../idrac/registry.js'), import('../bmusage/onboard/moveHold.js')]);
  const read = (side, reg, list) => { if (reg.registryLoadError() || H.holdLoadError()) return null; const m = new Map(); for (const e of [...list(), ...H.heldEntries(side)]) if (!m.has(String(e.id))) m.set(String(e.id), e); return m; };
  const made = new Map(); const once = (k, make) => { if (!made.has(k)) made.set(k, make()); return made.get(k); };
  return {
    bmstor: { prefix: 'bm', own: { inheritActive: B.inheritActive, defaultUser: 'root' }, map: () => once('bm', () => read('os', B, B.listBmServersShared)) },
    idrac: { prefix: 'idrac', own: { shared: false }, map: () => once('idrac', () => read('idrac', I, I.loadRegistryShared)) },
  };
}
/** 그 항목이 아직 저장하지 못한 채인가 — 등록부의 지금 값으로. 읽지 못하면(손상 포함 — 74회차 R74S-2) 그대로 둔다(true). */
async function stillUnsaved(index, key, account, where) {
  const side = Object.hasOwn(index, where) ? index[where] : null; const map = side?.map(); if (!map) return true;
  const e = String(key).startsWith(`${side.prefix}:`) ? map.get(String(key).slice(side.prefix.length + 1)) : null;
  const code = ownEntryCode(e || null, account, side.own);
  if (code && code !== 'no-password') return false;
  const v = await L.currentValue(key, account);
  return !(v.ok && v.value !== '' && v.value === e.password);
}
/** 이 회차의 칸을 등록부의 지금 값으로 다시 본다(풀린 것을 뺀다). 저장하지 못한 행만 · 시간 기준으로 양보한다(양보한 사이 바뀐 등록부는 다음에 다시 본다). */
export async function recheckUnsaved(db, opId) {
  const rows = db.all('SELECT key, unsaved FROM op_targets WHERE op_id = ? AND unsaved IS NOT NULL', opId); if (!rows.length) return;
  const index = await storedIndex(); const pause = createYielder();
  for (const r of rows) {
    const next = [];
    for (const [a, list] of listOf(r.unsaved)) { const left = []; for (const x of list) if (await stillUnsaved(index, r.key, a, x[0])) left.push(x); if (left.length) next.push([a, left]); }
    const text = textOf(next); if (text !== r.unsaved) db.run('UPDATE op_targets SET unsaved = ? WHERE op_id = ? AND key = ? AND unsaved = ?', text, opId, r.key, r.unsaved);
    await pause();
  }
}
/** 회차 메모의 대수(없으면 ''). 풀린 것을 먼저 뺀다. */
export async function unsavedCount(db, opId) {
  await recheckUnsaved(db, opId);
  const n = db.get('SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND unsaved IS NOT NULL', opId).n;
  return n ? `${HEAD} ${n}대(‘사유’ 칸)` : '';
}
/** 회차 메모에서 다른 메모의 글을 뺀다(순수) — 점검 · 검증이 남긴 글은 다음 점검 · 검증이 거둔다(`runner.background`). */
export const noteWithout = (note, other) => { const drop = new Set(String(other || '').split(' · ')); return String(note || '').split(' · ').filter((x) => x && !drop.has(x)).join(' · '); };
/** 회차 메모에 지금 대수를 얹는다(순수) — 앞 대수는 빼고 · 같은 글은 한 번. */
export const noteWithCount = (note, count) => [...new Set([...String(note || '').split(' · ').filter((x) => x && !x.startsWith(HEAD)), count])].filter(Boolean).join(' · ');
