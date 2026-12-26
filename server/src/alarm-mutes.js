/**
 * Alarm mute rules — "ignore this kind of alarm from now on". A rule matches by
 * entity type + a message template (digits normalized to '#') so e.g. clicking
 * "Datastore usage at 97%" mutes all "Datastore usage at NN%". Optionally scoped
 * to one vCenter. Stored in CONFIG_DIR/alarm-mutes.json.
 *
 * 연동 키(공개 API 쓰기 — publicapi/actionRun.js)가 건 규칙은 `until`(기한 — 지나면 스스로 풀린다)과 `keyId` · `by` 를 갖고 **따로 된 줄**이다:
 *   사람이 건 같은 규칙과 합치지 않는다 — 합치면 키의 1일짜리 요청이 사람이 건 기한 없는 규칙을 끝내거나, 사람이 푼 규칙이 키의 것까지 지웠다.
 */

import fs from 'node:fs';
import { atomicWriteFileSync, preserveCorrupt, safeLoadText } from './util/atomicWrite.js';
import { makeJsonFileReader } from './util/jsonFileRead.js';   // 103회차 F13: 읽기 오류 ≠ 손상
import path from 'node:path';
import { createHash } from 'node:crypto';
import { config } from './config.js';

const FILE = path.join(config.configDir, 'alarm-mutes.json');

/** Normalize an alarm message into a template (numbers → #). */
export function alarmTemplate(message) {
  return String(message || '').replace(/\d+/g, '#').trim();
}

/*
 * 103회차 F13(재현 — EISDIR): 예전 catch 하나는 **읽기 오류**도 손상으로 보고 원본(뮤트 규칙)을 `.corrupt.*` 로 옮겼다 — 호출마다 읽는 파일이라 다음 호출부터
 *   빈 목록(모든 뮤트 풀림 — 무시하기로 한 알람이 다시 쏟아짐)이었고, 다음 추가가 규칙 1개짜리 파일로 원본 자리를 채웠다.
 *   읽기 단계는 공용 읽기(util/jsonFileRead.js — 30초 간격 재읽기): 읽기 오류는 원본을 두고 · **마지막으로 읽은 규칙**을 그대로 적용하고 ·
 *   추가 · 삭제를 409 로 거절한다. parse 실패는 예전과 같다(보존본 + 빈 목록).
 */
const _reader = makeJsonFileReader(() => FILE, { parse: (t) => t, preserve: false, tag: 'alarm-mutes' });
let _readErr = null;   // { at, code }
let _lastGood = [];    // 마지막으로 읽은 규칙(읽기 오류 동안 이 규칙으로 가린다)
const refusal = () => ({ ok: false, status: 409, code: 'settings-unreadable', readError: true,
  reason: `알람 음소거 규칙 파일(alarm-mutes.json)을 읽지 못한 상태라 저장하지 않았습니다 — 읽기 오류(${_readErr?.code || 'read-error'})이고 원본은 그대로 있습니다. 파일 권한 · 소유자 · 디스크를 확인하세요(30초마다 다시 읽고, 읽히면 저장이 다시 열립니다).` });
/** 103회차 F13: 뮤트 규칙 파일 읽기 오류(원본은 그대로)면 `{ at, code }`, 아니면 null. */
export function mutesReadError() { loadMutes(); return _readErr ? { ..._readErr } : null; }
/** 테스트 전용. */
export function _resetMutesForTest() { _readErr = null; _lastGood = []; _reader.reset(); }
export function loadMutes() {
  const rr = _reader.read();
  if (rr.kind === 'read-error') {
    if (!_readErr) _readErr = { at: Date.now(), code: String(rr.error?.code || 'read-error').slice(0, 32) };
    return _lastGood.map((m) => ({ ...m }));
  }
  _readErr = null;
  if (rr.kind === 'missing') { _lastGood = []; return []; }
  try {
    const p = JSON.parse(rr.value);
    const list = Array.isArray(p?.mutes) ? p.mutes : [];
    _lastGood = list.map((m) => ({ ...m }));
    return list;
  } catch (e) {
    // v2.447(감사 B4): 조용히 [] 를 돌려주면 **모든 뮤트가 풀려** 무시하기로 한 알람이 다시 쏟아지고,
    // 다음 save() 가 규칙 1개짜리 파일로 덮어써 기존 규칙이 영구 유실된다. 원본을 보존하고 경고를 남긴다.
    preserveCorrupt(FILE, e.message);
    console.warn(`[alarm-mutes] 파일이 손상돼 뮤트 규칙을 읽지 못했습니다 — 원본을 보존했습니다: ${safeLoadText(e) || '사유 미상'}`);
    return [];
  }
}

function save(list) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  // v2.447(감사 B4): 원자적 쓰기 — 쓰기 도중 크래시/정전으로 잘린 JSON 이 남으면 위 loadMutes 가
  // 빈 목록으로 폴백해 뮤트가 전부 풀린다(다른 설정 파일들은 전부 atomicWriteFileSync 를 쓴다).
  atomicWriteFileSync(FILE, JSON.stringify({ mutes: list }, null, 2), { mode: 0o600 });
}

/** Add a mute rule derived from an alarm. Body: { entityType, message, vcenterId?, scope } */
export function addMute(body) {
  const message = String(body.message || '').trim();
  if (!message) return { ok: false, reason: '메시지가 필요합니다.' };
  const entityType = String(body.entityType || '').trim();
  const template = alarmTemplate(message);
  // scope: 'all' (every vCenter) or 'vcenter' (only the originating vCenter)
  const vcenterId = body.scope === 'vcenter' ? (body.vcenterId || '') : '';
  const list = loadMutes();
  if (_readErr) return refusal();   // 103회차 F13
  const id = `${entityType}|${template}|${vcenterId}`;
  if (list.some((m) => m.id === id)) return { ok: true, already: true, mute: list.find((m) => m.id === id) };
  const mute = { id, entityType, template, sample: message, vcenterId, createdAt: Date.now() };
  list.push(mute);
  save(list);
  return { ok: true, mute };
}

/** 키 하나가 동시에 걸어 둘 수 있는 규칙 수 — 규칙은 매 수집마다 전 알람과 대조되고 파일을 통째로 쓴다. */
export const KEY_MUTE_MAX = 200;
const DAY = 86_400_000;
const alive = (m, now = Date.now()) => m.until == null || now < m.until;

/**
 * 연동 키가 거는 기한 있는 규칙. 같은 키가 같은 규칙을 다시 걸면 기한만 새로 잡는다.
 * @param {{entityType:string, message:string, vcenterId:string, days:number, keyId:string, by:string}} m  vcenterId '' = 전 vCenter(호출부가 자격을 판정했다)
 * @returns {{ok:boolean, mute?:object, renewed?:boolean, status?:number, code?:string, reason?:string}}
 */
export function addKeyMute({ entityType, message, vcenterId, days, keyId, by, dryRun = false }, now = Date.now()) {
  const list = loadMutes();
  if (_readErr) return refusal();
  const template = alarmTemplate(message);
  const id = `mute_${createHash('sha256').update(JSON.stringify([keyId, entityType, template, vcenterId])).digest('hex').slice(0, 24)}`;
  const next = list.filter((m) => alive(m, now) && m.id !== id);
  const renewed = list.some((m) => m.id === id && alive(m, now));
  if (next.filter((m) => m.keyId === keyId).length >= KEY_MUTE_MAX) return { ok: false, status: 409, code: 'limit', reason: `이 키가 걸어 둔 음소거가 ${KEY_MUTE_MAX}개입니다 — 쓰지 않는 것을 풀어야 더 걸 수 있습니다.` };
  const mute = { id, entityType, template, sample: message, vcenterId, createdAt: now, until: now + days * DAY, keyId, by };
  if (dryRun) return { ok: true, mute, renewed };
  next.push(mute);
  save(next);
  return { ok: true, mute, renewed };
}

export function removeMute(id) {
  const list = loadMutes();
  if (_readErr) return refusal();   // 103회차 F13
  const next = list.filter((m) => m.id !== id);
  if (next.length === list.length) return { ok: false, reason: '없는 규칙' };
  save(next);
  return { ok: true };
}

/** 지금 살아 있는 규칙(기한이 지난 것은 없는 것이다 — 파일에서는 다음 저장 때 빠진다). */
export function listMutes(now = Date.now()) {
  return loadMutes().filter((m) => alive(m, now));
}

/* ── 범위(scope) 판정 — 순수. 라우트가 auth/scope.js 의 Set(제한 없으면 null)을 넘긴다. ──
 *
 * v2.500(감사 M-1): 음소거는 '알람을 안 보이게 만드는' 상태변경이다. 규칙에 vcenterId 가 없으면
 * **전 vCenter** 에 적용되므로, 범위 제한 계정이 만들면 자기 범위 밖 사이트의 장애까지 가린다.
 * 조회 역시 규칙의 sample(알람 원문)·entityType 이 범위 밖 사이트의 자원명을 담을 수 있다.
 */

/** 생성 허용 판정. 반환: null(허용) 또는 거부 사유. allowed=null 이면 제한 없음. */
export function muteCreateIssue({ scope, vcenterId } = {}, allowed = null) {
  if (!allowed) return null;                                   // 전체 범위 계정 — 기존 동작 유지
  if (scope !== 'vcenter' || !vcenterId) return '범위가 제한된 계정은 특정 vCenter 규칙만 만들 수 있습니다(전 vCenter 음소거는 전체 범위 계정 전용).';
  if (!allowed.has(vcenterId)) return '수정 범위 밖의 vCenter 입니다.';
  return null;
}

/** 삭제 허용 판정. 전 vCenter 규칙(vcenterId 없음)은 전체 범위 계정만 지울 수 있다. */
export function muteDeleteIssue(mute, allowed = null) {
  if (!allowed) return null;
  if (!mute) return null;                                      // 없는 규칙 — 호출부가 404 로 처리
  if (!mute.vcenterId) return '전 vCenter 규칙은 전체 범위 계정만 삭제할 수 있습니다.';
  if (!allowed.has(mute.vcenterId)) return '수정 범위 밖의 vCenter 규칙입니다.';
  return null;
}

/**
 * 목록 가시성. 전 vCenter 규칙은 **그 사용자의 화면에도 실제로 적용되므로** 숨기지 않는다
 * (숨기면 "알람이 왜 안 보이지?" 를 설명할 수 없다). 범위 밖 특정 vCenter 규칙만 가린다.
 */
export function visibleMutes(mutes = [], allowed = null) {
  if (!allowed) return mutes;
  return mutes.filter((m) => !m.vcenterId || allowed.has(m.vcenterId));
}

/**
 * 응답 모양 — 연동 키의 내부 id 는 싣지 않고(화면은 '키가 걸었는가' 만 쓴다) 키 이름은 관리자에게만. 이 목록은 viewer · 데모 계정도 읽는데 키 목록은 관리자 전용이다.
 */
export function muteViews(mutes, admin = false) {
  return mutes.map(({ keyId, by, ...m }) => (keyId ? { ...m, viaKey: true, ...(admin && by ? { by } : {}) } : m));
}

/** Does any rule mute this alarm? */
export function isMuted(alarm, mutes = listMutes()) {
  if (!mutes.length) return false;
  const tpl = alarmTemplate(alarm.message);
  return mutes.some((m) =>
    m.template === tpl &&
    (!m.entityType || m.entityType === alarm.entityType) &&
    (!m.vcenterId || m.vcenterId === alarm.vcenterId));
}

/** Remove muted alarms from a list. */
export function applyMutes(alarms) {
  const mutes = listMutes();   // 기한이 지난 규칙은 없는 것이다 — loadMutes() 를 쓰면 화면 목록에 없는 규칙이 알람을 계속 가린다
  if (!mutes.length) return alarms;
  return alarms.filter((a) => !isMuted(a, mutes));
}
