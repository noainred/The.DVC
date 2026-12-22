/**
 * focusmon/audit/settings.js — 디스크 점검 **설치 디렉터리 설정**(v3.17.0 — 사용자 "설치 디렉터리를 사전에 사용자가 지정하는 기능 추가" · 시안 ⑱ §21 · 컨펌 ⑤ 포탈 전체에 하나).
 *
 *  · 파일 `focusmon-audit-settings.json` { v:1, dir } — '' = 기본 경로(/usr/local 두 곳). 원자 쓰기 · 손상 보존 · 손상이면 **쓰기 거절**(빈 값으로 덮지 않는다) ·
 *    손상 뒤 재시작해 보존본만 남아도 계속 '읽지 못함'(`checkCorruptOnly` — 설치 디렉터리를 조용히 기본 경로로 되돌리지 않게).
 *  · 값은 `bundle.dirIssue` 를 지난 것만 저장하고, 읽을 때도 다시 본다(손으로 고친 파일 — 규칙 밖이면 '읽지 못함').
 *  · 비밀이 없다. 엣지는 이 파일을 쓰지 않는다 — 작업마다 중앙이 디렉터리를 실어 보낸다(엣지가 다시 검사).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config.js';
import { atomicWriteFileSync, preserveCorrupt } from '../../util/atomicWrite.js';
import { makeLoadError, unreadableNote } from '../../util/registryCore.js';
import { dirIssue } from './bundle.js';

export const SETTINGS_FILE = 'focusmon-audit-settings.json';
const file = () => path.join(config.configDir, SETTINGS_FILE);
const loadErr = makeLoadError({ label: '집중 모니터링 디스크 점검 설치 디렉터리', file: file });   // 결정 D1(2026-12-17 · 사용자 선택 '표시만 추가'): 서비스 점검 '등록부·설정 파일' 행(표시 전용)
let cache = null;

function load() {
  if (cache) return cache;
  loadErr.clear();
  let raw;
  try { raw = fs.readFileSync(file(), 'utf8'); } catch (e) {
    if (e?.code !== 'ENOENT') Object.assign(loadErr.set(e), { readError: true }); else loadErr.checkCorruptOnly(file());   // 읽기 오류 — 원본은 그대로(조치가 다르다 · 랙 17회차 F1)
    cache = { dir: '' };
    return cache;
  }
  try {
    const j = JSON.parse(raw);
    // 통합 반증 2차 new 8: 저장기가 쓴 꼴({v, dir:글자})이 아니면(dir 없음 · 글자 아님 · 배열 · null) 기본 경로로 읽지 않는다 — 규칙 밖 값과 같은 '모름'(손으로 고친 파일의 지정 위치가 조용히 기본 경로로 바뀌었다)
    if (!j || typeof j !== 'object' || Array.isArray(j) || typeof j.dir !== 'string') { Object.assign(loadErr.set(new Error('설치 디렉터리 값이 없거나 글자가 아닙니다')), { invalid: true }); cache = { dir: '' }; return cache; }
    const dir = j.dir;
    if (dirIssue(dir)) { Object.assign(loadErr.set(new Error('설치 디렉터리 값이 규칙에 맞지 않습니다')), { invalid: true }); cache = { dir: '' }; return cache; }   // 파일은 읽혔다 — 보존본 없음(통합 반증 integ-3)
    cache = { dir, at: Number(j?.at) || null, by: typeof j?.by === 'string' ? j.by.slice(0, 64) : '' };
  } catch (e) { preserveCorrupt(file()); loadErr.set(e); cache = { dir: '' }; }
  return cache;
}
/** 읽지 못했으면 { at, reason } — 설치 · 설치 파일 받기를 막는다(503). 값이 규칙 밖(invalid)이면 저장은 연다(다시 저장이 고치는 길). */
export function installSettingsError() { load(); return loadErr.get(); }
/**
 * 못 읽은 까닭별 조치 한 줄(통합 반증 integ-3 — 규칙 밖 값에 '손상 보존본을 확인하세요' 라고 했다: 파일은 읽혔고 보존본은 없다).
 *  읽기 오류 · 손상은 공용 `unreadableNote` 그대로.
 */
export function installSettingsNote(le = installSettingsError()) {
  if (le && le.invalid) return `파일(${SETTINGS_FILE})은 읽혔지만 디렉터리 값이 규칙에 맞지 않습니다(파일은 그대로 · 손상 아님) — 화면에서 설치 디렉터리를 다시 저장하세요`;
  return unreadableNote(le, { file: SETTINGS_FILE });
}
/** 거절 문구의 앞머리(통합 반증 2차 new 7 — 규칙 밖 값에 '읽지 못했습니다' 라 하고 뒤에서 '읽혔지만' 이라 했다). */
export const installSettingsHead = (le = installSettingsError()) => (le && le.invalid ? '설치 디렉터리 설정 값을 쓸 수 없습니다' : '설치 디렉터리 설정을 읽지 못했습니다');
/** 지금 설치 디렉터리('' = 기본 경로). 읽지 못했으면 null(모름 — 기본 경로로 지어내지 않는다). */
export function installDir() { load(); return loadErr.get() ? null : cache.dir; }
export function installSettingsView() { load(); return { dir: loadErr.get() ? null : cache.dir, at: cache.at || null, by: cache.by || '', error: loadErr.get() ? String(loadErr.get().reason || '손상') : null, errorRead: !!loadErr.get()?.readError, errorInvalid: !!loadErr.get()?.invalid }; }   // errorRead: 화면이 보존본 대신 읽기 오류 조치를(랙 17회차 F1)
/** 저장 — 규칙 밖이면 { ok:false, code } · 파일을 못 읽은 상태면 거절(보존본을 확인하기 전에 덮지 않는다). */
export function saveInstallDir(dir, { by = '', now = Date.now() } = {}) {
  load();
  { const le = loadErr.get(); if (le && !le.invalid) return { ok: false, code: 'settings-unreadable', reason: `설치 디렉터리 설정(${SETTINGS_FILE})을 읽지 못해 저장하지 않았습니다 — ${unreadableNote(le, { file: SETTINGS_FILE })}.` }; }   // 규칙 밖 값은 덮어 고친다(읽힌 파일 · 지킬 원문 없음)
  const d = typeof dir === 'string' ? dir : null;
  if (d === null) return { ok: false, code: 'not-string', reason: '디렉터리는 글자여야 합니다.' };
  const issue = dirIssue(d);
  if (issue) return { ok: false, code: issue };
  const prev = loadErr.get()?.invalid ? null : cache.dir;   // 규칙 밖 값을 고친 저장은 이전 값을 '기본 경로' 라 적지 않는다
  atomicWriteFileSync(file(), `${JSON.stringify({ v: 1, dir: d, at: now, by: String(by).slice(0, 64) })}\n`);
  cache = { dir: d, at: now, by: String(by).slice(0, 64) };
  loadErr.clear();
  return { ok: true, dir: d, prev };
}
export function _resetForTest() { cache = null; loadErr.clear(); }
