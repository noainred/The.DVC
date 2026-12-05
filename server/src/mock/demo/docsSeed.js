/**
 * mock/demo/docsSeed.js — 데모 위키 · 게시판 · 이슈 샘플의 **넣은 것 기록**(v3.76.0 — 반증 F2 · F3).
 *
 * 왜: 샘플(mock/demo/docs.js)은 사람이 쓰는 저장소에 들어간다. 작성자 이름(`demo-`)만으로 데모를 가르면 ① 실제 계정 이름이 우연히
 *   `demo-` 로 시작할 때 그 사람의 글까지 데모로 본다 ② live 로 바꾼 뒤 남은 샘플 이슈의 기한 · SLA · 멈춤 알림이 실제 팀 채팅으로 나갔다(F2) ·
 *   mock 에서도 'P0 → 팀 채팅' 자동화가 샘플 P0 를 보냈다(F3). 그래서 넣을 때 **넣은 레코드의 id 를 이 파일에 적고**,
 *   알림 · 정리는 이 기록으로 가른다(이름은 '손이 닿았는가' 를 볼 때만 쓴다).
 *
 *  · 파일: `demo-docs-seed.json`(설정 폴더 · 상태 파일 — 백업 '변경' 을 만들지 않는다) · 원자적 쓰기.
 *  · 읽기 오류(ENOENT 아님)면 `unreadable` — 정리는 하지 않고(무엇을 넣었는지 모른다), 알림 억제는 이름 판정으로 물러난다(`isSeedIssue`).
 *  · 이 모듈은 저장소 모듈을 가져오지 않는다(issues/notify.js · automation.js 가 가져다 쓴다 — 순환을 만들지 않게).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config.js';
import { atomicWriteFileSync } from '../../util/atomicWrite.js';
import { registerStateFile } from '../../util/stateFiles.js';

const FILE_NAME = 'demo-docs-seed.json';
registerStateFile(FILE_NAME);
export const docsSeedFile = () => path.join(config.configDir, FILE_NAME);
export const STORES = Object.freeze(['issues', 'wiki', 'board']);
const isDemoName = (v) => typeof v === 'string' && /^demo-/.test(v);
const ids = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.length <= 80).slice(0, 500) : []);

let _c = null; let _cFor = '';
/** 기록 — { issues: { ids, keys, purgedAt }, wiki: { ids, spaces, purgedAt }, board: { ids, purgedAt } } · 없으면 빈 기록 · 읽기 오류면 { unreadable }. */
export function readDocsSeed() {
  const f = docsSeedFile();
  if (_c && _cFor === f) return _c;
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) {
    if (e?.code !== 'ENOENT' && !(e instanceof SyntaxError)) return { unreadable: String(e?.code || 'read-error').slice(0, 32) };   // 캐시하지 않는다(다음에 다시 본다)
    raw = null;   // 없음 · 손상(넣은 것을 모른다 — 빈 기록)
  }
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const one = (k) => {
    const s = o[k] && typeof o[k] === 'object' ? o[k] : {};
    return { ids: ids(s.ids), ...(k === 'issues' ? { keys: ids(s.keys) } : {}), ...(k === 'wiki' ? { spaces: ids(s.spaces) } : {}),
      ...(Number.isFinite(s.seededAt) ? { seededAt: s.seededAt } : {}), ...(Number.isFinite(s.purgedAt) ? { purgedAt: s.purgedAt } : {}) };
  };
  _c = { issues: one('issues'), wiki: one('wiki'), board: one('board') };
  _cFor = f;
  return _c;
}

/** 한 저장소의 기록을 바꾼다(넣은 뒤 · 정리한 뒤). 쓰기에 실패하면 던진다(넣은 쪽이 콘솔에 남긴다). */
export function writeDocsSeed(store, patch) {
  if (!STORES.includes(store)) throw new Error(`모르는 저장소: ${store}`);
  const cur = readDocsSeed();
  if (cur.unreadable) throw new Error(`데모 샘플 기록(${FILE_NAME})을 읽지 못해(${cur.unreadable}) 고치지 않았습니다`);
  const next = { ...cur, [store]: { ...cur[store], ...patch } };
  atomicWriteFileSync(docsSeedFile(), JSON.stringify({ v: 1, ...next }), { mode: 0o600 });
  _c = next; _cFor = docsSeedFile();
  return next;
}

/**
 * 이 이슈가 **아직 데모 샘플인가**(알림을 보내지 않는다) — 넣은 기록에 있고 담당이 비었거나 데모 이름 그대로일 때.
 * 사람이 자기에게 다시 맡긴 샘플은 그 사람 일이다(알림을 되살린다). 기록을 읽지 못했으면 담당 · 보고자 모두 데모 이름일 때(물러난 판정).
 *  · 재반증 N6: **id 가 있으면 id 로만** 가른다(번호 키는 저장소가 새로 시작되면 다시 쓰인다 — 키만 같은 사람 이슈를 샘플로 봐 알림을 버렸다).
 *    알림 이벤트(issues/store evIssue)는 id 가 없어 키로 보되 **보고자도 데모 이름**일 때만(사람이 만든 이슈의 보고자는 사람이다).
 */
export function isSeedIssue(issue) {
  if (!issue || typeof issue !== 'object') return false;
  const r = readDocsSeed();
  if (r.unreadable) return isDemoName(issue.assignee) && isDemoName(issue.reporter);
  const inSeed = issue.id ? r.issues.ids.includes(issue.id) : Boolean(issue.key && r.issues.keys.includes(issue.key) && isDemoName(issue.reporter));
  return inSeed && (issue.assignee == null || issue.assignee === '' || isDemoName(issue.assignee));
}

/*
 * '사람 손이 닿았는가' — 레코드 안의 사람 칸이 하나라도 데모 이름(`demo-`)이 아니면 닿았다. 칸 이름은 세 저장소가 쓰는 것
 * (issues · wiki · bulletin store 의 by · createdBy · updatedBy · deletedBy · editedBy · resolvedBy · progressBy · author · reporter · assignee · user · who,
 *  목록 watchers · likes · owners). blockedBy · duplicatedBy 는 **이슈 키**라 사람 칸이 아니다.
 */
const ACTOR = new Set(['by', 'createdBy', 'updatedBy', 'deletedBy', 'editedBy', 'resolvedBy', 'progressBy', 'author', 'reporter', 'assignee', 'user', 'who']);
const ACTOR_LIST = new Set(['watchers', 'likes', 'owners']);
export function touchedByHuman(rec, depth = 0) {
  if (!rec || typeof rec !== 'object') return false;
  if (depth > 8) return true;   // 모르는 깊이 — 닿은 쪽(남긴다)
  if (Array.isArray(rec)) return rec.some((x) => touchedByHuman(x, depth + 1));
  for (const [k, v] of Object.entries(rec)) {
    if (ACTOR.has(k) && typeof v === 'string' && v && !isDemoName(v)) return true;
    if (ACTOR_LIST.has(k) && Array.isArray(v) && v.some((x) => typeof x === 'string' && x && !isDemoName(x))) return true;
    if (v && typeof v === 'object' && touchedByHuman(v, depth + 1)) return true;
  }
  return false;
}

/** 시험 전용. */
export function _resetDocsSeedCache() { _c = null; _cFor = ''; }
