/**
 * perf/settings.js — 서버 성능 측정 설정(`perf-monitor.json`, v2.498, 사용자 요청 "설정에 서버 성능
 * 측정 메뉴 만들고, hang 현상이 발생할 때 로그를 찍어 나중에 튜닝할 때 쓰게 하자").
 * 다른 설정 스토어와 같이 원자적 쓰기 + preserveCorrupt + 모듈 캐시.
 */
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync, safeLoadText } from '../util/atomicWrite.js';
import { makeJsonFileReader } from '../util/jsonFileRead.js';   // 96회차 ⓑ: 읽기 오류 ≠ 손상(결정 G2 공용 판정 — 객체가 아닌 JSON 은 기본 parse(parseJsonObject)가 손상으로)

const FILE = path.join(config.configDir, 'perf-monitor.json');

export const LIMITS = Object.freeze({
  slowRequestMs: { min: 200, max: 120_000 },   // 이 이상 걸린 요청을 '느린 요청' 으로 기록
  hangLagMs: { min: 100, max: 30_000 },        // 이벤트 루프 창 max 가 이 이상이면 hang 이벤트
  clientStuckMs: { min: 10_000, max: 600_000 },// 화면이 이 이상 '불러오는 중' 이면 브라우저가 보고
  clientDetailMs: { min: 1_000, max: 60_000 }, // 화면이 이 이상 기다리면 '무슨 작업을 기다리는지' 표시(v2.501)
  keep: { min: 50, max: 5_000 },               // 느린 요청·hang 링 보관 건수
  retentionDays: { min: 1, max: 90 },          // hang 로그 파일 보존일
  // CPU 프로파일 자동 채취(설계 docs/design/cpu-stability R1 — 사용자 신고 'node 한 프로세스 CPU 가 높다', 2026-12-16)
  cpuAutoPct: { min: 50, max: 100 },           // 메인 스레드가 이 % 이상(한 코어 기준) 바쁜 30초 창이
  cpuAutoWindows: { min: 2, max: 20 },         //   이만큼 이어지면 1회 채취
  cpuAutoCooldownMin: { min: 5, max: 1_440 },  // 자동 채취 사이 최소 간격(분)
  cpuAutoPerDay: { min: 1, max: 48 },          // 하루(포탈 날짜) 자동 채취 상한
  cpuProfileSeconds: { min: 5, max: 60 },      // 자동 채취 길이(초) — 직접 실행은 화면에서 고른다
});

export const DEFAULTS = Object.freeze({
  enabled: true,
  slowRequestMs: 3_000,
  hangLagMs: 1_000,
  clientStuckMs: 60_000,
  // 사용자 요구(v2.501): "대기가 3초 이상이면 구체적으로 어떤 작업을 하는지 보여줄 것".
  clientDetailMs: 3_000,
  keepSlow: 500,
  keepHangs: 500,
  retentionDays: 14,
  cpuAutoProfile: true,
  cpuAutoPct: 85,
  cpuAutoWindows: 4,          // 30초 창 4개 = 2분 연속
  cpuAutoCooldownMin: 30,
  cpuAutoPerDay: 6,
  cpuProfileSeconds: 20,
});

const CPU_NUMERIC = ['cpuAutoPct', 'cpuAutoWindows', 'cpuAutoCooldownMin', 'cpuAutoPerDay', 'cpuProfileSeconds'];

const clamp = (v, lim, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(lim.max, Math.max(lim.min, Math.round(n))) : dflt;
};
/**
 * 값이 '지정됐는지' 판정. **빈 문자열은 미지정으로 버린다** — Number('') === 0 은 유한값이라
 * clamp 를 타고 **최소값으로 승격**된다. 그러면 관리자가 숫자 칸을 비운 채 저장하는 순간
 * 보존일이 1일이 되고, 같은 요청의 정리에서 hang 기록이 즉시 지워진다(적대적 리뷰 지적).
 * 루트 CLAUDE.md 의 '빈 값·0 은 하한으로 승격하지 않고 미지정으로 버린다'(스토리지 주기 배포 계약)와 같은 규칙.
 */
const given = (v) => v != null && String(v).trim() !== '';

let cache = null;
/*
 * 96회차 ⓑ(92회차 남긴 것 ③ — 결정 G2 의 형제): 예전 catch 하나는 **읽기 오류**(EACCES · EIO · EISDIR)도 손상으로 보고 원본을 `.corrupt` 로 옮긴 뒤
 *   기본값(hang 로그 보존 14일)을 프로세스 수명 동안 캐시했다 — 관리자가 길게(최대 90일) 잡은 hang 로그를 다음 정리가 14일로 지웠고, 다음 저장이
 *   한 칸만 든 새 파일을 썼다. 이제 공용 판정: 손상만 옮기고, 읽기 오류면 원본을 두고 캐시하지 않으며(30초마다 다시 읽음) 그동안 보존일은
 *   **허용 최장(LIMITS.retentionDays.max)** 으로 둔다(83회차 R1 규칙 — 관리자가 둘 수 있는 어떤 값보다 길어 되돌릴 수 없는 삭제가 없고 크기는 상한에서 멈춘다) ·
 *   저장은 거절(perfSettingsWriteRefusal — 라우트 409).
 */
const _reader = makeJsonFileReader(() => FILE, { tag: 'perf-settings' });
let _readError = false;
/** 96회차 ⓑ: 읽기 오류 중의 저장 거절 본문(409) 또는 null. */
export function perfSettingsWriteRefusal() {
  loadPerfSettings();
  if (!_readError) return null;
  return { ok: false, status: 409, code: 'settings-unreadable', readError: true, reason: `서버 성능 측정 설정 파일(${path.basename(FILE)})을 읽지 못해 저장하지 않았습니다 — 읽기 오류이고 원본은 그대로 있습니다. 파일 권한 · 소유자 · 디스크를 확인하세요(30초마다 다시 읽고, 읽히면 저장이 다시 열립니다).` };
}

export function loadPerfSettings() {
  if (cache) return cache;
  const out = { ...DEFAULTS };
  const r = _reader.read();
  if (r.kind === 'read-error') { _readError = true; return { ...out, retentionDays: LIMITS.retentionDays.max, readError: true }; }   // 캐시하지 않는다 — 자리 표시
  _readError = false;
  try {
    if (r.kind === 'corrupt') throw r.error || new Error('손상');
    if (r.kind === 'ok') {
      const p = r.value;
      if (typeof p.enabled === 'boolean') out.enabled = p.enabled;
      if (given(p.slowRequestMs)) out.slowRequestMs = clamp(p.slowRequestMs, LIMITS.slowRequestMs, DEFAULTS.slowRequestMs);
      if (given(p.hangLagMs)) out.hangLagMs = clamp(p.hangLagMs, LIMITS.hangLagMs, DEFAULTS.hangLagMs);
      if (given(p.clientStuckMs)) out.clientStuckMs = clamp(p.clientStuckMs, LIMITS.clientStuckMs, DEFAULTS.clientStuckMs);
      if (given(p.clientDetailMs)) out.clientDetailMs = clamp(p.clientDetailMs, LIMITS.clientDetailMs, DEFAULTS.clientDetailMs);
      if (given(p.keepSlow)) out.keepSlow = clamp(p.keepSlow, LIMITS.keep, DEFAULTS.keepSlow);
      if (given(p.keepHangs)) out.keepHangs = clamp(p.keepHangs, LIMITS.keep, DEFAULTS.keepHangs);
      if (given(p.retentionDays)) out.retentionDays = clamp(p.retentionDays, LIMITS.retentionDays, DEFAULTS.retentionDays);
      if (typeof p.cpuAutoProfile === 'boolean') out.cpuAutoProfile = p.cpuAutoProfile;
      for (const k of CPU_NUMERIC) if (given(p[k])) out[k] = clamp(p[k], LIMITS[k], DEFAULTS[k]);
    }
  } catch (e) {
    // 손상 보존(preserveCorrupt)은 공용 판정이 이미 했다 — 경고만(예전 문구 그대로).
    console.warn(`[perf] 설정 로드 실패 — 원본을 .corrupt 로 보존하고 기본값으로 시작합니다: ${safeLoadText(e) || '사유 미상'}`);
  }
  cache = out;
  return cache;
}

export function savePerfSettings(body = {}) {
  const no = perfSettingsWriteRefusal();
  if (no) throw Object.assign(new Error(no.reason), { status: 409, code: no.code });   // 96회차 ⓑ: 마지막 방어선(라우트가 먼저 409)
  const next = { ...loadPerfSettings() };
  if (typeof body.enabled === 'boolean') next.enabled = body.enabled;
  if (given(body.slowRequestMs)) next.slowRequestMs = clamp(body.slowRequestMs, LIMITS.slowRequestMs, next.slowRequestMs);
  if (given(body.hangLagMs)) next.hangLagMs = clamp(body.hangLagMs, LIMITS.hangLagMs, next.hangLagMs);
  if (given(body.clientStuckMs)) next.clientStuckMs = clamp(body.clientStuckMs, LIMITS.clientStuckMs, next.clientStuckMs);
  if (given(body.clientDetailMs)) next.clientDetailMs = clamp(body.clientDetailMs, LIMITS.clientDetailMs, next.clientDetailMs);
  if (given(body.keepSlow)) next.keepSlow = clamp(body.keepSlow, LIMITS.keep, next.keepSlow);
  if (given(body.keepHangs)) next.keepHangs = clamp(body.keepHangs, LIMITS.keep, next.keepHangs);
  if (given(body.retentionDays)) next.retentionDays = clamp(body.retentionDays, LIMITS.retentionDays, next.retentionDays);
  if (typeof body.cpuAutoProfile === 'boolean') next.cpuAutoProfile = body.cpuAutoProfile;
  for (const k of CPU_NUMERIC) if (given(body[k])) next[k] = clamp(body[k], LIMITS[k], next[k]);
  atomicWriteFileSync(FILE, JSON.stringify(next, null, 2), { mode: 0o600 });
  cache = next;
  return next;
}

export function _resetPerfSettingsCache() { cache = null; _readError = false; _reader.reset(); }
