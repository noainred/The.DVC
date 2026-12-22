/**
 * bareos/groups.js — Bareos 백업 그룹 원장(v2.830 · 사용자 요청 'VM 을 골라 그룹으로 — 이름·스케줄·스토리지 지정, 나중에 수정').
 * 파일: CONFIG_DIR/bareos-groups.json (자격증명 없음 · 원자적 쓰기 · 손상 보존 — 못 읽으면 쓰기를 거부한다).
 *
 * group = {
 *   id, name, vcenterId, directorId,        // 법인 = vCenter 1개 = Director 1개(루트 CLAUDE.md 1:1:1). directorId 는 만든 때의 매핑(표시용 — 실행은 잡의 Director 로)
 *   vmIds: string[],                        // 그룹 VM(인벤토리 id). VM 하나는 **그룹 하나에만**(두 그룹이면 같은 VM 이 두 번 돈다)
 *   schedule: { enabled, days, time, level, fullDays },   // groupSchedule.normSchedule
 *   storage, pool,                          // '' = 잡 기본값(등록 때 매핑 값). 값이 있으면 실행 때 `run … storage= pool=` 로 지정
 *   anchorAt,                               // 스케줄을 만들거나 바꾼 시각 — 그 앞의 회차는 돌리지 않는다
 *   lastKey,                                // 마지막으로 처리한 회차 열쇠(돌렸거나 놓침) — 같은 회차를 두 번 돌리지 않는다(**보내기 전에** 기록)
 *   lastFire: { key, at, trigger, by, level, total, started, skipped, failed, unknown, halted?, canceled?, items[] } | null,
 *     v2.867 canceled = { at, by, phase:'queued'|'sending'|'running', scope:'fire'|'all', canceled, finished, cleared, failed, unknown, busy, halted, extra, startUnknown? } — 회차 중단
 *     items[].state 에 'canceled'(취소를 보냄) · 'halted'(중단으로 보내지 않음)
 *   missed: { key, at, reason } | null,     // 돌리지 않은 회차 — reason 'down'(포탈이 꺼져 있어 따라잡는 범위를 넘김) · 'held'(7회차 N7-3 — 파일을 못 읽어 예약을 보류하던 중 범위를 넘김) · 'edited'(돌 차례에 스케줄을 고침) · 'skipped'(v2.867 중단 때 건너뛰기로 고름)
 *   skipKey: string,                        // v2.867 회차 중단 때 고른 '다음 회차 1회 건너뛰기' — 그 회차 열쇠(돌 차례에 'skipped' 로 남기고 지운다)
 *   sending: { key, at, trigger } | null,   // 보내는 중 표지(차지할 때 함께 쓴다) — 실행 기록(lastFire)이 쓰이면 지운다. 남아 있으면 보내는 도중 재시작한 것
 *   keep: number|null,                      // v2.831 보관 개수 — VM 마다 최근 N개의 성공 백업을 남기고 오래된 실행을 카탈로그에서 지운다(groupRetention). null = 제한 없음(v2.830 그룹)
 *   fires: { key, at, trigger, by, level, total, started, skipped, notSent, failed, unknown, error? }[],   // v2.831 실행 이력(최신 먼저 · FIRES_KEEP 개 · 항목 없음)
 *   lastPrune: { at, fireAt, jobs, deleted, failed, notDeleted, noBase, keptMin, keptMax, baseMin, baseMax, errors[] } | null,   // v2.831 마지막 정리 결과
 *   createdBy, createdAt, updatedBy, updatedAt,
 * }
 */
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileSync, preserveCorrupt, safeLoadText } from '../util/atomicWrite.js';
import { makeLoadError, unreadableNote } from '../util/registryCore.js';
import { isResourceName } from './names.js';
import { normSchedule, decideFire, CATCHUP_MS } from './groupSchedule.js';
import { heldFromNow, missReasonOf } from './groupHold.js';   // 9회차 N9-3: 보류 중 놓친 회차는 'held'(틱과 같은 판정)
import { normKeep } from './groupRetention.js';
import { registerExitFlush } from '../util/exitFlush.js';

export const FILE_NAME = 'bareos-groups.json';
const FILE = () => path.join(config.configDir, 'bareos-groups.json'); // 문자열 그대로 — scripts/config-doc.mjs 가 이 모양으로 파일을 찾는다
export const MAX_GROUPS = 500;
/** 그룹 하나의 VM 상한 — 일괄 등록 한 번(MAX_BULK)과 같은 값(새 VM 은 저장 때 한 번에 등록한다). */
export const MAX_MEMBERS = 200;
export const NAME_MAX = 60;
export const FIRE_ITEMS_KEEP = 200;
/** v2.831 실행 이력 칸 수(그룹 상세 '실행 이력'). */
export const FIRES_KEEP = 30;

let _db = null;
const _loadErr = makeLoadError({ label: 'Bareos 백업 그룹', file: FILE });   // 결정 D1(2026-12-17 · 사용자 선택 '표시만 추가'): 서비스 점검 '등록부·설정 파일' 행(표시 전용)
let _rev = 0;
// 화면 반증 10회차 N10-1(재현): 읽기 오류 동안은 _db 를 만들지 않아(30초 간격 재읽기) 회복해 처음 적재해도 세대가 0 그대로였다 — 세대를 열쇠로 쓰는
//   응답 캐시(Summary 일정 · Detail · 정책 · 보존 · 진행 현황 등)가 회복 뒤에도 '그룹 못 읽음' 판을 TTL 동안 내보냈다. 읽기 오류를 본 뒤 적재가 끝나면 세대를 올린다.
let _readErrSeen = false;
const settled = () => { if (_readErrSeen) { _readErrSeen = false; _rev += 1; } };

const fail = (code, msg) => Object.assign(new Error(msg), { code });

function load() {
  if (_db) return _db;
  // 97회차 F4: 읽기 단계는 등록부 공용 읽기(util/registryCore.js read)다 — 읽기 오류(EACCES · EIO · EISDIR)는 손상이 아니라 원본을 옮기지 않고 ·
  //   캐시하지 않고(30초 간격 재읽기) · 오류(readError)를 세워 쓰기를 거절한다(persist 의 assertWritable). parse · 형식 실패만 아래 catch(예전과 같다 — 보존본).
  const rr = _loadErr.read(FILE(), (t) => t);
  if (rr.kind === 'read-error') { _readErrSeen = true; return { groups: [] }; }
  try {
    if (rr.kind === 'ok') {
      const p = JSON.parse(rr.value);
      if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('형식 오류');
      _db = { groups: (Array.isArray(p.groups) ? p.groups : []).filter((g) => g && typeof g === 'object' && typeof g.id === 'string' && Array.isArray(g.vmIds)) };
      _loadErr.clear();
      settled();
      return _db;
    }
  } catch (e) {
    preserveCorrupt(FILE(), e?.message);
    _loadErr.set(e);
    console.warn(`[bareos] 백업 그룹 원장을 읽지 못했습니다(${safeLoadText(e) || '사유 미상'}) — 손상본을 보존했습니다(그룹 저장·예약 실행을 멈춥니다).`);
  }
  _db = { groups: [] };
  _loadErr.checkCorruptOnly(FILE());
  settled();
  return _db;
}

export function groupsLoadError() { load(); return _loadErr.get(); }
/** 세대 — 캐시 열쇠가 부른다. 적재를 먼저 해 읽기 오류에서 회복한 것을 열쇠가 바로 본다(N10-1 — 적재돼 있으면 바로 돌아오고, 읽기 오류 중엔 30초 간격으로만 디스크를 본다). */
export function groupsRev() { load(); return _rev; }

let _writes = 0;
/** 테스트 — 원장 파일 쓰기 횟수(한 틱의 회차 차지가 쓰기 한 번인지 — 검토 M1). */
export const _groupsWritesForTest = () => _writes;
function persist() {
  _writes += 1;
  const db = load();
  _loadErr.assertWritable('백업 그룹 원장(bareos-groups.json)'); // 97회차 F4: 마지막 방어선 — 읽기 오류 중에는 원본을 덮지 않는다(던진다 — status 409)
  atomicWriteFileSync(FILE(), JSON.stringify({ version: 1, groups: db.groups }), { mode: 0o600 });
  _rev += 1;
}
/** 바꾸기 → 쓰기. 쓰기가 실패하면 메모리도 되돌린다(화면은 '저장됨', 재시작하면 사라지는 일이 없게 — registry.addJob 과 같은 규칙). */
function mutate(fn) {
  const db = load();
  { const le = _loadErr.get(); if (le) throw fail('unavailable', `백업 그룹 원장을 읽지 못한 상태라 바꾸지 않습니다(${unreadableNote(le, { short: true })} — 서비스 점검에서 확인).`); }
  const before = JSON.stringify(db.groups);
  try {
    const out = fn(db);
    persist();
    return out;
  } catch (e) {
    db.groups = JSON.parse(before);
    throw e;
  }
}

const copy = (g) => (g ? JSON.parse(JSON.stringify(g)) : null);
export function listGroups() { return load().groups.map(copy); }
export function getGroup(id) { return copy(load().groups.find((g) => g.id === id)); }
/** 이 VM 이 든 그룹(같은 vCenter) — 없으면 null. */
export function groupOfVm(vcenterId, vmId) { return copy(load().groups.find((g) => g.vcenterId === vcenterId && g.vmIds.includes(vmId))); }

// 제어문자·앞뒤 공백 제거
// eslint-disable-next-line no-control-regex
const cleanName = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, NAME_MAX * 2).trim().slice(0, NAME_MAX);

/**
 * 입력 판정(순수에 가까움 — 지금 원장만 본다). 이름·VM·스케줄·스토리지 형식과 '이름 중복 · VM 은 그룹 하나에만' 을 본다.
 * @param {object} input { name, vcenterId, vmIds, schedule, storage, pool, keep? }
 * @param {{ selfId?: string }} [o] 수정이면 자기 자신은 빼고 본다
 * @returns {{ name, vmIds, schedule, storage, pool, keep }}  keep: undefined = 보내지 않음(수정이면 그대로 둔다 — 보관 개수를 조용히 '제한 없음' 으로 바꾸지 않게)
 */
export function checkGroupInput(input, { selfId = '' } = {}) {
  const b = input && typeof input === 'object' ? input : {};
  const vcenterId = String(b.vcenterId || '');
  const name = cleanName(b.name);
  if (!name) throw fail('invalid', '그룹 이름을 적으세요.');
  if (!Array.isArray(b.vmIds)) throw fail('invalid', 'vmIds(배열)를 보내세요.');
  const vmIds = [...new Set(b.vmIds.filter((x) => typeof x === 'string' && x && x.length <= 300))];
  if (!vmIds.length) throw fail('invalid', '그룹에 넣을 VM 을 하나 이상 고르세요.');
  if (vmIds.length > MAX_MEMBERS) throw fail('invalid', `그룹 하나에는 VM 을 ${MAX_MEMBERS}대까지 넣을 수 있습니다(${vmIds.length}대를 골랐습니다).`);
  const storage = String(b.storage ?? '').trim();
  const pool = String(b.pool ?? '').trim();
  if (storage && !isResourceName(storage)) throw fail('invalid', '스토리지 이름이 올바르지 않습니다(영문·숫자·. _ - 만).');
  if (pool && !isResourceName(pool)) throw fail('invalid', '풀 이름이 올바르지 않습니다(영문·숫자·. _ - 만).');
  const schedule = normSchedule(b.schedule);
  const keep = b.keep === undefined ? undefined : normKeep(b.keep);   // JSON 에 undefined 는 없다 — 보내지 않은 것
  const others = load().groups.filter((g) => g.vcenterId === vcenterId && g.id !== selfId);
  const low = name.toLowerCase();
  if (others.some((g) => String(g.name).toLowerCase() === low)) throw fail('conflict', `같은 법인에 ‘${name}’ 그룹이 이미 있습니다 — 다른 이름을 쓰세요.`);
  const taken = new Map();
  for (const g of others) for (const id of g.vmIds) taken.set(id, g.name);
  const dup = vmIds.filter((id) => taken.has(id));
  if (dup.length) {
    const groups = [...new Set(dup.map((id) => taken.get(id)))].slice(0, 5).join(', ');
    throw fail('conflict', `VM ${dup.length}대가 이미 다른 그룹(${groups})에 있습니다 — VM 하나는 그룹 하나에만 넣을 수 있습니다(두 그룹이면 같은 VM 이 두 번 백업됩니다).`);
  }
  return { name, vmIds, schedule, storage, pool, keep };
}

/** 새 그룹. checkGroupInput 을 **저장하는 순간** 다시 본다(그사이 다른 저장이 같은 VM 을 가져갔을 수 있다). */
export function addGroup(input, { by = '', directorId = '', now = Date.now() } = {}) {
  return mutate((db) => {
    if (db.groups.length >= MAX_GROUPS) throw fail('invalid', `백업 그룹은 ${MAX_GROUPS}개까지 만들 수 있습니다.`);
    const v = checkGroupInput(input);
    const g = {
      id: `bg_${now.toString(36)}${crypto.randomBytes(3).toString('hex')}`,
      name: v.name, vcenterId: String(input.vcenterId), directorId: String(directorId || ''),
      vmIds: v.vmIds, schedule: v.schedule, storage: v.storage, pool: v.pool, keep: v.keep ?? null,
      anchorAt: now, lastKey: '', lastFire: null, missed: null, fires: [], lastPrune: null,
      createdBy: String(by), createdAt: now, updatedBy: String(by), updatedAt: now,
    };
    db.groups.push(g);
    return copy(g);
  });
}

/**
 * 고치기 — 이름·VM·스케줄·스토리지·풀·보관 개수. 스케줄이 바뀌면 anchorAt 을 지금으로(그 앞 회차는 새 스케줄의 회차가 아니다).
 * @returns {object|null} 없으면 null
 */
export function updateGroup(id, input, { by = '', now = Date.now(), expectUpdatedAt = null, check = null } = {}) {
  return mutate((db) => {
    const g = db.groups.find((x) => x.id === id);
    if (!g) return null;
    // v2.830 검토 M2: 편집 창은 열 때의 값 전체를 보낸다 — 그사이 다른 화면이 고쳤으면 덮어쓰지 않는다(그쪽에서 넣은 VM 이 조용히 빠졌다)
    if (expectUpdatedAt != null && g.updatedAt !== expectUpdatedAt) {
      throw fail('conflict', `그사이 다른 화면에서 ‘${g.name}’ 그룹을 고쳤습니다(${g.updatedBy || '?'}) — 새로 고친 뒤 다시 저장하세요(그대로 덮어쓰면 그쪽에서 넣은 VM 이 빠질 수 있습니다).`);
    }
    const v = checkGroupInput({ ...input, vcenterId: g.vcenterId }, { selfId: id });
    // v2.831.1: 라우트가 저장 전 그룹으로 본 판정(본인 OTP 필요 여부)을 **쓰는 순간의** 그룹으로 다시 본다 — 그사이 다른 화면이 보관 개수를 늘렸으면
    //   OTP 없이 줄이는 저장이 되지 않게(check 가 문자열을 돌려주면 그 사유로 거부)
    const why = typeof check === 'function' ? check(copy(g), v) : '';
    if (why) throw fail('conflict', why);
    const schedChanged = JSON.stringify(v.schedule) !== JSON.stringify(g.schedule);
    if (schedChanged) {
      g.skipKey = '';   // v2.867 건너뛰기는 옛 스케줄의 회차였다 — 새 스케줄에 옮기지 않는다
      // v2.830 검토 M4: 옛 스케줄로 지금 돌 차례였던 회차(틱이 아직 처리하지 않음)를 조용히 버리지 않는다 — 돌리지 않았다고 남긴다
      //   화면 반증 9회차 N9-3(재현): 놓침 사유를 늘 'down'(포탈이 꺼져 있었음)으로 적어, 예약 보류(설정 · 원장 · 그룹 파일 못 읽음) 중 범위를 넘긴 회차도 'down' 이었다 —
      //   틱과 같은 판정(groupHold.missReasonOf · 지금 보류의 시작)으로 적는다.
      const d = decideFire(g, now, CATCHUP_MS);
      if (d.action === 'fire' || d.action === 'miss') { g.lastKey = d.slot.key; g.missed = { key: d.slot.key, at: d.slot.at, reason: d.action === 'fire' ? 'edited' : missReasonOf(d.reason, d.slot.at, heldFromNow(), CATCHUP_MS) }; }
      else g.missed = null;
      g.anchorAt = now;
      // v2.901: 기준 시계가 바뀌면 회차 열쇠의 뜻이 바뀐다 — 옛 시계 열쇠와 글자로 비교하면 하루를 건너뛰거나(시계가 뒤로) 놓친다. 지우고 anchorAt 으로만 막는다.
      if ((v.schedule?.clock || 'server') !== (g.schedule?.clock || 'server')) g.lastKey = '';
    }
    Object.assign(g, { name: v.name, vmIds: v.vmIds, schedule: v.schedule, storage: v.storage, pool: v.pool, updatedBy: String(by), updatedAt: now });
    if (v.keep !== undefined) g.keep = v.keep;
    return copy(g);
  });
}

export function deleteGroup(id) {
  return mutate((db) => {
    const i = db.groups.findIndex((g) => g.id === id);
    if (i < 0) return false;
    db.groups.splice(i, 1);
    return true;
  });
}

/**
 * 이번 틱에 돌릴 회차들을 **한 번의 쓰기로** 차지한다 — 실행을 보내기 전에 파일에 남긴다(보낸 뒤 쓰기 전에 포탈이 죽어도 같은 회차를 다시 보내지 않게 — 한 번 이하).
 * v2.830 검토 M1(실측): 그룹마다 쓰면 같은 분에 300그룹이 몰릴 때 원장(691KB) 동기 쓰기 300번 = 약 3초 이벤트 루프 정지였다.
 * 이미 그 회차(또는 더 뒤)면·그룹이 없으면 건너뛴다. 쓰지 못하면 [] — 그때는 아무것도 보내지 않는다.
 * @param {{ id, key, trigger? }[]} list
 * @returns {string[]} 차지한 그룹 id
 */
export function claimSlots(list, now = Date.now()) {
  const db = load();
  const want = (Array.isArray(list) ? list : []).filter((c) => { const g = db.groups.find((x) => x.id === c.id); return g && !(g.lastKey && c.key <= g.lastKey); });
  if (!want.length) return [];
  try {
    return mutate((d) => {
      const got = [];
      for (const c of want) {
        const g = d.groups.find((x) => x.id === c.id);
        if (!g || (g.lastKey && c.key <= g.lastKey)) continue;
        g.lastKey = c.key;
        g.sending = { key: c.key, at: now, trigger: c.trigger || 'timer' };
        if (g.skipKey && g.skipKey <= c.key) g.skipKey = '';   // v2.867 지난 건너뛰기 표지
        if (g.missed && g.missed.key < c.key) g.missed = null;   // 버그 점검 W7: 뒤 회차가 돌면 '돌리지 않은 회차' 안내는 지난 일이다
        got.push(g.id);
      }
      return got;
    });
  } catch (e) {
    console.warn(`[bareos] 백업 그룹 회차 기록 실패 — 이번 회차는 보내지 않습니다: ${String(e?.message || e).slice(0, 200)}`);
    return [];
  }
}
/** 한 그룹 회차 차지(호환 — claimSlots 한 줄). */
export function claimSlot(id, key) { return claimSlots([{ id, key }]).includes(id); }

/** 돌리지 않은 회차들(포탈이 꺼져 따라잡는 범위를 넘김) — 한 번의 쓰기로. lastKey 도 그 회차로(틱마다 다시 보지 않게). @returns {string[]} 기록한 id */
export function recordMisses(list) {
  const db = load();
  const want = (Array.isArray(list) ? list : []).filter((c) => { const g = db.groups.find((x) => x.id === c.id); return g && !(g.lastKey && c.slot.key <= g.lastKey); });
  if (!want.length) return [];
  try {
    return mutate((d) => {
      const got = [];
      for (const c of want) {
        const g = d.groups.find((x) => x.id === c.id);
        if (!g || (g.lastKey && c.slot.key <= g.lastKey)) continue;
        g.lastKey = c.slot.key;
        g.missed = { key: c.slot.key, at: c.slot.at, reason: c.reason || 'down' };
        if (g.skipKey && g.skipKey <= c.slot.key) g.skipKey = '';   // v2.867 건너뛴(또는 지난) 회차의 표지
        got.push(g.id);
      }
      return got;
    });
  } catch { return []; }
}
export function recordMiss(id, slot) { return recordMisses([{ id, slot }]).includes(id); }

/** 수동 실행 시작 표지(보내는 도중 재시작하면 남는다). 쓰지 못해도 실행은 한다(흔적일 뿐 — 실패는 콘솔에). */
export function markSending(id, sending) {
  try {
    return mutate((db) => { const g = db.groups.find((x) => x.id === id); if (!g) return false; g.sending = { ...sending }; return true; });
  } catch (e) { console.warn(`[bareos] 백업 그룹 실행 표지를 쓰지 못했습니다: ${String(e?.message || e).slice(0, 200)}`); return false; }
}

/**
 * 실행 결과(예약·수동) — 항목은 FIRE_ITEMS_KEEP 개까지. 메모리에 바로 반영하고 파일은 FIRE_FLUSH_MS 뒤 한 번에 쓴다
 * (v2.830 검토 M1 — 같은 분에 끝나는 그룹 수백 개가 각자 원장 전체를 동기로 쓰지 않게). 보내는 중 표지(sending)를 지운다.
 * 실행은 이미 보냈다 — 원장 잡의 pending 이 진실이고, 이 기록은 화면용이다(쓰기 실패는 콘솔에).
 */
export const FIRE_FLUSH_MS = 1000;
let _fireTimer = null;
function flushFires() {
  _fireTimer = null;
  try { if (_db && !_loadErr.get()) persist(); } catch (e) { console.warn(`[bareos] 백업 그룹 실행 결과를 기록하지 못했습니다: ${String(e?.message || e).slice(0, 200)}`); }
}
export function recordFire(id, fire) {
  const db = load();
  if (_loadErr.get()) return false;
  const g = db.groups.find((x) => x.id === id);
  if (!g) return false;
  g.lastFire = { ...fire, items: (Array.isArray(fire.items) ? fire.items : []).slice(0, FIRE_ITEMS_KEEP) };
  const summary = { ...fire };
  delete summary.items;   // 이력에는 VM 항목을 싣지 않는다(원장 크기 — 항목은 lastFire 에만)
  g.fires = [summary, ...(Array.isArray(g.fires) ? g.fires : [])].slice(0, FIRES_KEEP);
  g.sending = null;
  touchLater();
  return true;
}
function touchLater() {
  _rev += 1;
  if (!_fireTimer) { _fireTimer = setTimeout(flushFires, FIRE_FLUSH_MS); _fireTimer.unref?.(); }
}
/**
 * v2.867 다음 회차 1회 건너뛰기(회차 중단 때 고름) — 그 회차 열쇠를 남긴다(돌 차례에 decideFire 가 'skipped' 로 넘긴다). 쓰기 실패는 던진다(화면이 알린다).
 * @returns {string} 남긴 열쇠('' = 없음 — 스케줄 꺼짐)
 */
export function setSkipKey(id, key) {
  return mutate((db) => { const g = db.groups.find((x) => x.id === id); if (!g) return ''; g.skipKey = String(key || ''); return g.skipKey; });
}

/**
 * v2.867 회차 중단 결과를 **이미 기록한** 마지막 실행(lastFire)에 덧붙인다(보낸 뒤 Director 에서 도는 실행을 멈춘 경우 — 러너는 이미 끝났다).
 * fireAt 이 지금 lastFire 와 다르면(그사이 새 회차) 바꾸지 않는다. 항목 상태는 vmId 로 맞춘다. recordFire 와 같은 지연 쓰기.
 * @param {{ [vmId: string]: { state?: string, reason?: string } }} itemPatch
 */
export function recordFireCancel(id, fireAt, canceled, itemPatch = {}) {
  const db = load();
  if (_loadErr.get()) return false;
  const g = db.groups.find((x) => x.id === id);
  if (!g?.lastFire || g.lastFire.at !== fireAt) return false;
  g.lastFire.canceled = { ...canceled };
  if (Array.isArray(g.lastFire.items)) g.lastFire.items = g.lastFire.items.map((it) => (itemPatch[it.vmId] ? { ...it, ...itemPatch[it.vmId] } : it));
  if (Array.isArray(g.fires) && g.fires[0]?.at === fireAt) g.fires[0] = { ...g.fires[0], canceled: { ...canceled } };
  touchLater();
  return true;
}

/** v2.831 보관 개수 정리 결과 — recordFire 와 같은 지연 쓰기(화면용 기록 · 실제로 지운 것은 Director 카탈로그가 진실). */
export function recordPrune(id, prune) {
  const db = load();
  if (_loadErr.get()) return false;
  const g = db.groups.find((x) => x.id === id);
  if (!g) return false;
  g.lastPrune = { ...prune, errors: (Array.isArray(prune.errors) ? prune.errors : []).slice(0, 20) };
  touchLater();
  return true;
}
export function _flushGroupsForTest() { if (_fireTimer) { clearTimeout(_fireTimer); flushFires(); } }
// 버그 점검 S5: 지연 쓰기는 종료 flush 에 등록한다(util/exitFlush.js 규약 — 실행이 끝나고 1초 안에 재시작하면 기록을 잃고 '재시작' 경고가 남았다)
registerExitFlush('bareos-groups', () => { if (_fireTimer) { clearTimeout(_fireTimer); flushFires(); } });

export function _resetGroupsForTest() { if (_fireTimer) { clearTimeout(_fireTimer); _fireTimer = null; } _db = null; _loadErr.clear(); _rev = 0; _readErrSeen = false; }
