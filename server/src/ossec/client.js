/**
 * ossec/client.js — **포탈 프로세스 쪽** 보안 서비스 호출(v3.78 안). 라우트 · 실행기는 이 파일만 부른다.
 *
 *  - 보안 서비스가 없거나(설치 전 · 꺼짐) 응답하지 않으면 `unavailable` 을 던진다. 라우트는 503 으로, 화면은 **값을 0 으로 바꾸지 않고**
 *    '보안 서비스 응답 없음' + 마지막 응답 시각으로 보인다(목업 ㉔).
 *  - 마지막 상태(`serviceStatus`)를 기억한다 — 상태 칸 · 알림이 쓴다.
 *  - 포탈 코드는 보안 서비스의 DB 를 직접 열지 않는다(이 파일을 거친다 — 시험이 소스를 본다).
 */
import fs from 'node:fs';
import { config } from '../config.js';
import { callService, socketPathFor, readToken, ossecDirOf } from './rpc.js';

const APP = (() => { try { return JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version || ''; } catch { return ''; } })();
export const UNAVAILABLE_CODES = Object.freeze(['unavailable', 'no-token', 'timeout', 'closed', 'version-mismatch', 'unauthorized', 'bad-frame']);
const TIMEOUTS = Object.freeze({ health: 5_000, run: 10_000, ingest: 30_000, query: 30_000, config: 10_000 });

const last = { okAt: null, failAt: null, error: null, code: null, health: null };

/** 호출 하나. 실패는 code 가 붙은 Error — UNAVAILABLE_CODES 면 '보안 서비스 응답 없음'. */
export async function ossecCall(call, args = {}, { timeoutMs, configDir = config.configDir } = {}) {
  try {
    const dir = ossecDirOf(configDir);
    const r = await callService({ socketPath: socketPathFor(dir), token: readToken(dir), call, args, timeoutMs: timeoutMs ?? TIMEOUTS[call] ?? 10_000, app: APP });
    last.okAt = Date.now(); last.error = null; last.code = null;
    if (call === 'health') last.health = r;
    return r;
  } catch (e) {
    if (UNAVAILABLE_CODES.includes(e?.code)) { last.failAt = Date.now(); last.error = String(e.message || e).slice(0, 300); last.code = e.code; }
    throw e;
  }
}

/** 화면 · 알림용 마지막 상태(호출하지 않는다). */
export function serviceStatus() {
  return { okAt: last.okAt, failAt: last.failAt, error: last.error, code: last.code, health: last.health, up: last.okAt != null && (last.failAt == null || last.okAt > last.failAt) };
}

/** 라우트용 — 보안 서비스 오류를 HTTP 로. 응답 없음은 503, 서비스가 정한 400 · 403 · 404 · 409 는 그대로. */
export function httpOf(e) {
  if (UNAVAILABLE_CODES.includes(e?.code)) {
    const s = serviceStatus();
    return { status: 503, body: { ok: false, error: 'ossec-unavailable', code: e.code, message: e.code === 'version-mismatch' ? '포탈과 보안 서비스의 판이 다릅니다 — 둘 다 다시 시작하세요' : '보안 서비스가 응답하지 않습니다', lastOkAt: s.okAt } };
  }
  const status = [400, 403, 404, 409].includes(e?.status) ? e.status : 500;
  return { status, body: { ok: false, error: status === 403 ? 'forbidden' : (e?.code || 'error'), message: status === 500 ? '보안 서비스 처리 중 오류' : String(e?.message || '').slice(0, 300) } };
}

/** 시험 전용. */
export function _resetOssecClientForTest() { last.okAt = null; last.failAt = null; last.error = null; last.code = null; last.health = null; }
