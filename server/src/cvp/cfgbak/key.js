/**
 * cvp/cfgbak/key.js — 설정 백업 비밀 줄 지문(HMAC) 키(v3.60 — 사용자 결정 2026-11-29 '중앙이 내려 줌').
 *
 * 중앙이 키를 하나 만들어 봉인 저장하고(secretVault — 정책이 암호화면 암호문), 엣지에는 cvp-config pull 로 내려보낸다(TLS · 엣지는 메모리에만 둔다).
 *  · 키 자체는 화면 · 로그 · 응답(엣지 pull 제외) 어디에도 싣지 않는다 — 세대(gen = 키의 해시 앞 12자)만 보인다.
 *  · 대가(사용자가 고른 것): 중앙이 키와 지문을 함께 가지므로, 중앙에서 짧은 비밀(SNMP 커뮤니티 등)을 맞혀 볼 수 있다.
 *  · 파일이 **없을 때만** 새로 만든다(fileMissing — ENOENT). 읽기 오류 · 손상 · 복호 실패는 만들지 않고 '키 없음'(지문 없이 받는다 —
 *    비밀 줄은 '비교할 수 없음'). 그렇지 않으면 키 파일을 못 읽은 재시작마다 세대가 바뀌어 비밀 줄 비교가 매번 끊긴다.
 *    손상 파일은 옮기지 않는다(옮기면 '없음' 이 되어 곧바로 새 세대가 생긴다) — 사람이 지우면 그때 만든다.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { atomicWriteFileSync } from '../../util/atomicWrite.js';
import { fileMissing } from '../../util/fileMissing.js';
import { sealSecret, openSecret } from '../../security/secretVault.js';
import { keyGenOf } from './core.js';

const FILE = () => path.join(config.configDir, 'cvp-cfgbak-key.json');
const KEY_BYTES = 32;
let _central = null;      // { key:Buffer, gen } | null
let _centralErr = null;   // 사유(키를 만들거나 읽지 못함)
let _edge = null;         // 엣지가 중앙에서 받은 키 { key, gen, at }

function readCentral() {
  if (_central) return _central;
  if (fileMissing(FILE())) return null;
  let raw;
  try { raw = fs.readFileSync(FILE(), 'utf8'); }
  catch (e) { _centralErr = `키 파일을 읽지 못했습니다(${e?.code || 'read-error'})`; return null; }
  let j;
  try { j = JSON.parse(raw); if (!j || typeof j !== 'object' || typeof j.key !== 'string') throw new Error('모양이 다릅니다'); }
  // 손상 파일은 옮기지 않는다 — 옮기면 '없음' 이 되어 다음 호출이 새 키(새 세대)를 만든다. 사람이 보고 지우면 그때 새로 만든다.
  catch { _centralErr = '키 파일이 손상됐습니다(cvp-cfgbak-key.json — 지우면 새 키를 만듭니다) — 지문 없이 받습니다'; return 'corrupt'; }
  const plain = openSecret(j.key);
  const buf = plain ? Buffer.from(plain, 'base64') : null;
  if (!buf || buf.length !== KEY_BYTES) { _centralErr = '키를 열지 못했습니다(비밀 보관 키를 확인하세요) — 지문 없이 받습니다'; return null; }
  _central = { key: buf, gen: keyGenOf(buf) };
  _centralErr = null;
  return _central;
}

/**
 * 중앙 키(없으면 만든다 — 파일이 없을 때만). 실패하면 null(사유는 cfgKeyStatus).
 * @returns {{key:Buffer, gen:string}|null}
 */
export function ensureCentralKey() {
  const got = readCentral();
  if (got && got !== 'corrupt') return got;
  if (got === 'corrupt') return null;              // 손상 — 새로 만들지 않는다(보존본을 사람이 본 뒤 지우면 그때 만든다)
  if (!fileMissing(FILE())) return null;           // 읽기 오류 · 복호 실패
  const buf = crypto.randomBytes(KEY_BYTES);
  let sealed;
  try { sealed = sealSecret(buf.toString('base64')); }
  catch (e) { _centralErr = `키를 봉인하지 못했습니다(${String(e?.message || e).slice(0, 120)}) — 지문 없이 받습니다`; return null; }
  try { atomicWriteFileSync(FILE(), JSON.stringify({ version: 1, gen: keyGenOf(buf), key: sealed, createdAt: new Date().toISOString() }, null, 2), { mode: 0o600 }); }
  catch (e) { _centralErr = `키를 저장하지 못했습니다(${e?.code || 'write-error'})`; return null; }
  _central = { key: buf, gen: keyGenOf(buf) };
  _centralErr = null;
  console.log(`[cvp-cfgbak] 비밀 줄 지문 키를 새로 만들었습니다(세대 ${_central.gen})`);
  return _central;
}

/** 엣지에 내려보내는 키(중앙 전용). 키가 없으면 null. */
export function keyForEdge() {
  const k = ensureCentralKey();
  return k ? { gen: k.gen, key: k.key.toString('base64') } : null;
}

/** 엣지: 중앙이 내려준 키를 받는다(모양 · 세대 대조). 맞지 않으면 버린다. */
export function setEdgeKey(v) {
  if (!v || typeof v !== 'object' || typeof v.key !== 'string' || typeof v.gen !== 'string') return false;
  const buf = Buffer.from(v.key, 'base64');
  if (buf.length !== KEY_BYTES || keyGenOf(buf) !== v.gen) return false;
  if (_edge && _edge.gen === v.gen) { _edge.at = Date.now(); return false; }
  _edge = { key: buf, gen: v.gen, at: Date.now() };
  return true;
}

/** 이 노드가 지문에 쓸 키 — 엣지는 받은 키, 중앙은 자기 키. 없으면 null. */
export function nodeKey() {
  if (config.agent?.centralUrl) return _edge ? { key: _edge.key, gen: _edge.gen } : null;
  return ensureCentralKey();
}

/** 상태(키 자체는 싣지 않는다). */
export function cfgKeyStatus() {
  if (config.agent?.centralUrl) return { role: 'edge', gen: _edge?.gen || null, receivedAt: _edge?.at || null };
  const k = readCentral();
  return { role: 'central', gen: k && k !== 'corrupt' ? k.gen : null, error: _centralErr };
}

export function _resetCfgKeyForTest() { _central = null; _centralErr = null; _edge = null; }
