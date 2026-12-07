/**
 * ossec/client.js — **포탈 프로세스 쪽** 보안 서비스 호출(v3.78 안). 라우트 · 실행기는 이 파일만 부른다.
 *
 *  - **쓸 수 있는 길이 아니면(설치 필요 · 꺼짐) 아무 데도 연결하지 않고** `not-installed` 를 던진다(`mode.js ossecMode` — 매 호출 판정).
 *    운영은 install.sh 가 깐 격리 단위 하나뿐이다 — 데모(mock)가 아닌데 자식 프로세스 · 남이 만든 소켓에 말을 걸지 않는다(2026-12-04 사용자 결정 '격리 단위 하나').
 *  - 보안 서비스가 응답하지 않으면 `unavailable` 을 던진다. 라우트는 503 으로, 화면은 **값을 0 으로 바꾸지 않고**
 *    '보안 서비스 응답 없음' + 마지막 응답 시각으로 보인다(목업 ㉔).
 *  - 마지막 상태(`serviceStatus`)를 기억한다 — 상태 칸 · 알림이 쓴다.
 *  - 포탈 코드는 보안 서비스의 DB 를 직접 열지 않는다(이 파일을 거친다 — 시험이 소스를 본다).
 */
import fs from 'node:fs';
import { config } from '../config.js';
import { callService, socketPathFor, readToken } from './rpc.js';
import { ossecMode, ossecDirFor } from './mode.js';
import { readAppVersion } from './appVersion.js';

const APP = readAppVersion() || '';
export const UNAVAILABLE_CODES = Object.freeze(['unavailable', 'no-token', 'timeout', 'closed', 'version-mismatch', 'unauthorized', 'bad-frame']);
/** 쓸 수 있는 길이 아님(설치 필요 · 꺼짐) — '응답 없음' 과 다르다: 서비스가 죽은 것이 아니라 이 서버에 없다. */
export const NOT_INSTALLED = 'not-installed';
/** 회차가 시작 때의 길(expectMode)과 지금의 길이 다르다 — 데이터 원천이 회차 도중 바뀌었다(데모 결과가 운영 DB 로 · 실제 출력이 데모 자식으로 가지 않게). */
export const MODE_CHANGED = 'mode-changed';
const NOT_INSTALLED_TEXT = Object.freeze({
  'no-unit': '이 서버에는 보안 서비스가 설치되지 않았습니다 — 오프라인 설치 패키지의 install.sh 를 root 로 한 번 실행하세요.',
  windows: 'Windows 서버에서는 보안 서비스를 쓸 수 없습니다(이 판은 Linux 의 격리 단위만) — Linux 포탈에서 점검하세요.',
  'unit-env': '포탈 단위에 보안 서비스 줄이 반쪽만 있습니다(OSSEC_DIR 이 없거나 절대 경로가 아님) — 이 판의 install.sh 를 root 로 다시 실행하세요.',
  off: '보안 서비스를 꺼 두었습니다(OSSEC_SERVICE=off).',
});
export const notInstalledText = (reason) => NOT_INSTALLED_TEXT[reason] || NOT_INSTALLED_TEXT['no-unit'];
const TIMEOUTS = Object.freeze({ health: 5_000, run: 10_000, ingest: 30_000, query: 30_000, config: 10_000 });

// okSeq · failSeq — 끝난 순서 번호(3회차 R3-7: 실패와 성공이 같은 밀리초면 시각 비교(okAt > failAt)가 up=false 였다 — 살아 있음은 '마지막으로 끝난 것' 으로 본다)
const last = { okAt: null, failAt: null, error: null, code: null, health: null, okSeq: 0, failSeq: 0 };
let seq = 0;

/** 호출 하나. 실패는 code 가 붙은 Error — UNAVAILABLE_CODES 면 '보안 서비스 응답 없음'. */
export async function ossecCall(call, args = {}, { timeoutMs, configDir = config.configDir, expectMode = null, pinMode = null } = {}) {
  // pinMode — 회차가 시작한 서비스로만 보내는 호출(길이 바뀐 회차의 끝 기록). 시작한 길과 **지금의 길이 둘 다** 쓸 수 있는 길(systemd · child)일 때만 —
  // 지금이 설치 필요 · 꺼짐이면 어디에도 연결하지 않는다는 규칙을 pin 으로도 깨지 않는다(반증 3c-2 재현: 데모 → live(단위 없음) 뒤 데모 자식 폴더로 연결했다).
  const usable = (x) => x?.mode === 'systemd' || x?.mode === 'child';
  const cur = ossecMode();
  const m = pinMode && usable(pinMode) && usable(cur) ? pinMode : cur;
  if (!pinMode && expectMode && m.mode !== expectMode) throw Object.assign(new Error(`데이터 원천이 바뀌어 보안 서비스의 길이 달라졌습니다(${expectMode} → ${m.mode}) — 이 회차를 멈춥니다`), { code: MODE_CHANGED, mode: m.mode });
  const dir = ossecDirFor(m, configDir);
  if (!dir) throw Object.assign(new Error(notInstalledText(m.reason)), { code: NOT_INSTALLED, reason: m.reason, mode: m.mode });
  try {
    const r = await callService({ socketPath: socketPathFor(dir), token: readToken(dir), call, args, timeoutMs: timeoutMs ?? TIMEOUTS[call] ?? 10_000, app: APP });
    last.okAt = Date.now(); last.okSeq = ++seq; last.error = null; last.code = null;
    if (call === 'health') last.health = r;
    return r;
  } catch (e) {
    // 서비스가 봉인을 풀고 이 요청의 표지로 답한 오류(answered)는 장애가 아니다 — 살아 있다는 신호로 센다(후속 F-C: 포탈 쪽 요청 실수 · 시각 폭이 '응답 없음' 으로 기록됐다)
    if (e?.answered) { last.okAt = Date.now(); last.okSeq = ++seq; last.error = null; last.code = null; }
    else if (UNAVAILABLE_CODES.includes(e?.code)) { last.failAt = Date.now(); last.failSeq = ++seq; last.error = String(e.message || e).slice(0, 300); last.code = e.code; }
    throw e;
  }
}

/** 화면 · 알림용 마지막 상태(호출하지 않는다). */
export function serviceStatus() {
  return { okAt: last.okAt, failAt: last.failAt, error: last.error, code: last.code, health: last.health, up: last.okSeq > 0 && last.okSeq > last.failSeq };
}

/** 라우트용 — 보안 서비스 오류를 HTTP 로. 응답 없음은 503, 서비스가 정한 400 · 403 · 404 · 409 는 그대로. */
/**
 * 후속 F-C — 오류가 어디로 가는가(위에서부터 먼저 맞는 것):
 *  | 오류 | HTTP | error |
 *  | not-installed | 503 | ossec-not-installed |
 *  | 서비스가 답한(answered) unknown-call · bad-frame · unauthorized(시각 폭 · 되보내기) | 500 | ossec-request-error(code · 사유) |
 *  | 답하지 못함: unavailable · no-token · timeout · closed · version-mismatch · unauthorized(봉인 못 풂 · 다른 요청의 응답) · bad-frame(응답이 JSON 아님) | 503 | ossec-unavailable |
 *  | too-large(요청 쪽) | 400 | too-large |
 *  | 서비스가 정한 400 · 403 · 404 · 409 | 그대로 | code(403 은 forbidden) |
 *  | 그 밖 | 500 | code |
 */
export const REQUEST_ERROR_CODES = Object.freeze(['unknown-call', 'bad-frame', 'unauthorized']);
export function httpOf(e) {
  if (e?.code === NOT_INSTALLED) return { status: 503, body: { ok: false, error: 'ossec-not-installed', code: NOT_INSTALLED, reason: e.reason || 'no-unit', message: notInstalledText(e.reason) } };
  if (e?.answered && REQUEST_ERROR_CODES.includes(e?.code)) return { status: 500, body: { ok: false, error: 'ossec-request-error', code: e.code, message: `보안 서비스 요청 오류(${e.code}) — ${String(e?.message || '').slice(0, 160)}` } };
  if (UNAVAILABLE_CODES.includes(e?.code)) {
    const s = serviceStatus();
    return { status: 503, body: { ok: false, error: 'ossec-unavailable', code: e.code, message: e.code === 'version-mismatch' ? '포탈과 보안 서비스의 판이 다릅니다 — 둘 다 다시 시작하세요' : '보안 서비스가 응답하지 않습니다', lastOkAt: s.okAt } };
  }
  // 포탈 쪽에서 봉인한 요청이 통신 상한(1MB)을 넘음 — 서버 오류가 아니라 요청이 큰 것(점검 R5 — 예전에는 500 '처리 중 오류')
  if (e?.code === 'too-large' && e.request === true) return { status: 400, body: { ok: false, error: 'too-large', message: '요청이 너무 큽니다 — 고른 대상 수를 줄이세요' } };
  const status = [400, 403, 404, 409].includes(e?.status) ? e.status : 500;
  return { status, body: { ok: false, error: status === 403 ? 'forbidden' : (e?.code || 'error'), message: status === 500 ? '보안 서비스 처리 중 오류' : String(e?.message || '').slice(0, 300) } };
}

/** 시험 전용. */
export function _resetOssecClientForTest() { last.okAt = null; last.failAt = null; last.error = null; last.code = null; last.health = null; last.okSeq = 0; last.failSeq = 0; }
