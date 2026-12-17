/**
 * storage/intervals.js — 스토리지 수집 주기(중앙에서 엣지 설정, v2.409).
 *
 * 왜: 주기는 지금까지 **엣지 장비의 portal.env 상수**였다(모듈 로드 시 1회 읽음). 주기를 줄이려면
 * 각 엣지에 SSH 로 붙어 portal.env 를 고치고 재시작해야 했는데, 엣지가 28개 법인에 흩어져 있어
 * 사실상 조정 불가였다. 이 모듈은 주기를 **중앙이 배포하는 값**으로 바꾼다.
 *
 * 경로(기존 아웃바운드 pull 축 재사용 — 중앙은 엣지에 명령을 밀어넣을 수 없다):
 *   중앙 UI(설정 › 스토리지 수집 주기) → storage-intervals.json
 *     → GET /api/central/storage-config 응답의 `intervals`
 *       → 엣지 agent/storageConfigPull.js 가 applyCentralIntervals()
 *         → 폴러/푸셔가 다음 틱부터 새 주기로 재무장(onIntervalsChange 로 즉시 재무장)
 *
 * 우선순위: **중앙 지정값 > 엣지 portal.env > 기본값**.
 *   - 중앙이 값을 안 주면(빈 객체) 엣지는 자기 env/기본값으로 되돌아간다(중앙 '미설정' = 로컬 유지).
 *   - 엣지에서 `STORAGE_INTERVALS_LOCAL=1` 이면 중앙 값을 무시한다(현장 고정 탈출구 —
 *     회선이 좁은 법인에서 중앙 실수로 주기가 확 줄어드는 사고를 막는 안전핀).
 *
 * 한계(정직 표기):
 *   - 설정 pull 주기 자체를 늘려 두면(예 60분) 그 값을 줄이라는 지시도 최대 그만큼 늦게 도착한다
 *     (구조상 불가피 — 엣지가 물어보러 와야 알 수 있다). 기본 5분에서는 문제되지 않는다.
 *   - 하한(60초·영역수집 10분)은 서버에서 강제한다. 28개 vCenter·고RTT 환경에서 그 밑으로 내리면
 *     수집이 끝나기 전에 다음 주기가 오고 재진입 가드에 막혀 '설정만 바뀌고 실효 없음'이 된다.
 */

import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync, preserveCorrupt } from '../util/atomicWrite.js';
import { startAdaptiveTimer as baseAdaptiveTimer } from '../util/adaptiveTimer.js';
import { agentValueOf } from '../util/agentKey.js';
import { makeSettingsLoadError } from '../util/settingsLoadError.js';
import { makeJsonFileReader, READ_RETRY_MS } from '../util/jsonFileRead.js';   // 105회차 A5: 읽기 오류 ≠ 손상
import { ISI_CMD_TIMEOUT_DEF_MS, ISI_CMD_TIMEOUT_MIN_MS, ISI_CMD_TIMEOUT_MAX_MS, ISI_CMD_TIMEOUT_PRESETS, ISI_SESSION_EXTRA_MS } from './isiTimeouts.js';

/** 조정 가능한 주기 항목. min/def 는 서버가 단일 소스 — UI 가 이 표를 받아 폼을 그린다. */
export const INTERVAL_SPEC = [
  // v2.531 기본값 10분 → **1시간**(사용자 지시 "폴링을 기본 1시간으로 변경"). 용량은 완만히
  // 변하는 값이라 10분 해상도가 필요 없고, Unity 처럼 한 주기에 수십 개 SSH 명령을 도는 수집기가
  // 늘어 장비·회선 점유가 커졌다. 증가량 분석은 **일 단위 롤업**(db.js capacity_daily)이 맡는다.
  // ⚠ 이것은 **기본값**이다 — 이미 중앙 설정이나 portal.env 로 값을 잡아 둔 곳은 그 값이 그대로다
  //   (`runtimeIntervalSource` 가 'central'/'env'/'default' 중 무엇인지 화면에 밝힌다).
  // v3.90.0(사용자 요청 2026-12-15 "수집은 10분마다") **1시간 → 10분**. 장비가 살아 있는지는 이 주기가 아니라 포탈 서비스 상태 모니터링(svcstatus — 기본 1분 TCP ·
  //   연속 3회 끊김 · 메일)이 본다 — 스토리지 현황이 그 판정을 함께 보인다(routes/api/storageMon.js `link`). ⚠ Unity SSH 처럼 한 번에 명령 수십 개를 도는 수집기는
  //   점유가 6배가 된다(v2.531 이 1시간으로 올린 이유) — 부담이 큰 법인은 엣지별 값으로 늘린다(설정 › 스토리지 수집 주기). 중앙 · env 로 값을 정해 둔 곳은 그대로다.
  { key: 'pollMs', env: 'STORAGE_POLL_MS', def: 10 * 60_000, min: 60_000,
    label: '장비 수집 주기', hint: '스토리지 장비에 접속해 용량·노드 상태를 읽는 간격. 짧을수록 화면이 최신이지만 장비/회선 부하가 는다.' },
  { key: 'pushMs', env: 'STORAGE_PUSH_MS', def: 5 * 60_000, min: 60_000,
    label: '중앙 전송(push) 주기', hint: '엣지가 수집한 결과를 중앙으로 올리는 간격. 중앙 화면 반영 지연 = 수집 주기 + 이 값.' },
  { key: 'configPullMs', env: 'STORAGE_CONFIG_PULL_MS', def: 5 * 60_000, min: 60_000,
    label: '중앙 설정 수신(pull) 주기', hint: '장비 목록·이 주기 설정·수집 요청을 중앙에서 받아오는 간격. 중앙 "수집" 버튼의 반응 속도이기도 하다.' },
  { key: 'areasMs', env: 'STORAGE_AREAS_MS', def: 60 * 60_000, min: 10 * 60_000,
    label: '영역(쿼터/공유) 전수 수집 주기', hint: 'PowerScale 쿼터·SMB/NFS 등 무거운 전수 조회 간격. 장비 부하가 커 기본이 길다.' },
  // v2.932(2차 ⑨): 노드 부하 표본 — 수집 주기와 따로 도는 가벼운 폴러(storage/nodeLoadPoller.js — 아이실론만 · 장비 토글 nodeLoadEnabled 기본 켬).
  //   상한 60분(`max`) — 수집 주기보다 길게 두면 표본은 수집 주기(1시간 스냅샷)마다만 남는다. 하한 1분은 다른 항목과 같다.
  { key: 'nodeLoadMs', env: 'STORAGE_NODELOAD_MS', def: 5 * 60_000, min: 60_000, max: 60 * 60_000,
    label: '노드 부하 표본 주기', hint: '아이실론 노드별 부하·클라이언트·프로토콜 표본을 읽는 간격(수집 주기와 따로 돕니다 — 장비 편집의 ‘노드 부하 표본 수집’ 이 켜진 장비만). SSH 장비는 이 간격마다 로그인이 생겨 장비 감사 로그가 늘어납니다.' },
  // v3.39.0(사용자 요청 — "isi 명령어 처리에 오래 걸려서 timeout · 설정에 timeout 메뉴 · 최대 5분 · 기본 3분"): **주기가 아니라 시한**이다.
  //   · `timer: false` — 값이 바뀌어도 폴러·push·pull 타이머를 다시 잡지 않는다(주기가 아니다 — applyCentralIntervals).
  //   · `max`·`presets` — 화면은 이 사양으로 선택지를 그린다(숫자를 화면에 박지 않는다 · 주기 선택지 10분…24시간은 이 항목에 맞지 않는다).
  //   · 같은 배포 경로(storage-config `intervals`)를 탄다 — 구버전 엣지는 모르는 키를 버린다(normalizeIntervals).
  //   · 세션 예산·장비 시한은 이 값에서 계산한다(`storage/isiTimeouts.js` — 사람이 세 값을 맞추게 두지 않는다).
  { key: 'isiCmdTimeoutMs', env: 'STORAGE_ISI_CMD_TIMEOUT_MS', def: ISI_CMD_TIMEOUT_DEF_MS, min: ISI_CMD_TIMEOUT_MIN_MS, max: ISI_CMD_TIMEOUT_MAX_MS,
    timer: false, presets: ISI_CMD_TIMEOUT_PRESETS,
    // v3.41.1(점검 1회차): 예전에는 isi 명령이 SSH exec 기본 시한(`SSH_EXEC_TIMEOUT_MS`)을 썼다 — 그 값을 3분보다 길게 잡아 느린 클러스터를
    //   넘기던 엣지는 업그레이드 뒤 대기가 3분으로 **줄어든다**. 이 항목의 env 가 없을 때 그 옛 env 가 기본값보다 길면 그것을 로컬 값으로 쓴다
    //   (올리기만 한다 — 줄이지 않는다 · 상한 5분). 중앙 지정 · 이 항목의 env 가 있으면 그것이 우선이다.
    legacyEnv: 'SSH_EXEC_TIMEOUT_MS',
    label: 'PowerScale SSH 명령 대기',
    hint: `주기가 아니라 시한 — PowerScale(Isilon) SSH 수집에서 isi 명령 하나의 응답을 기다리는 최대 시간. 응답이 느린 클러스터가 시간 초과로 수집에 실패하면 늘린다. 장비 한 대의 전체 수집 시한은 이 값 + ${Math.round(ISI_SESSION_EXTRA_MS / 60_000)}분으로 함께 늘어난다.` },
];
const SPEC_BY_KEY = new Map(INTERVAL_SPEC.map((s) => [s.key, s]));
const MAX_MS = 24 * 60 * 60_000; // 상한 24시간 — 그 이상은 사실상 '끔'이라 오설정으로 본다.
/** 타이머를 움직이는 항목(주기)인가 — `timer: false` 는 시한이라 재무장 대상이 아니다(v3.39.0). */
const isTimerKey = (spec) => spec.timer !== false;

/**
 * 입력 정규화(순수). 아는 키만 남기고 하한/상한으로 clamp 한다.
 * 값이 숫자가 아니거나 비어 있으면 그 키를 **버린다**(0/NaN 이 하한으로 승격되어 의도치 않게
 * 최소 주기로 도는 사고 방지 — '미입력'과 '최소값 지정'은 다른 뜻이다).
 * @returns { values, issues } issues 는 사람이 읽는 경고 문자열 배열(저장은 진행).
 */
export function normalizeIntervals(input = {}) {
  const values = {};
  const issues = [];
  for (const [k, raw] of Object.entries(input || {})) {
    const spec = SPEC_BY_KEY.get(k);
    if (!spec) { issues.push(`알 수 없는 항목 무시: ${k}`); continue; }
    if (raw === null || raw === undefined || raw === '') continue; // 미설정 = 엣지 로컬 유지
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) { issues.push(`${spec.label}: 숫자가 아니어서 무시(${raw})`); continue; }
    let v = Math.round(n);
    if (v < spec.min) { issues.push(`${spec.label}: 하한 ${Math.round(spec.min / 1000)}초로 올림(요청 ${Math.round(v / 1000)}초)`); v = spec.min; }
    const max = spec.max || MAX_MS; // v2.932: 항목별 상한(nodeLoadMs 60분) — 없으면 공통 24시간
    if (v > max) { issues.push(`${spec.label}: 상한 ${max === MAX_MS ? '24시간' : `${Math.round(max / 60_000)}분`}으로 내림`); v = max; }
    values[k] = v;
  }
  return { values, issues };
}

/** 이 노드의 로컬 기본값 = portal.env(없으면 코드 기본). 항상 전 키를 채운다. */
export function envIntervals() {
  const out = {};
  for (const s of INTERVAL_SPEC) {
    const n = Number(process.env[s.env]);
    out[s.key] = Number.isFinite(n) && n > 0 ? Math.min(s.max || MAX_MS, Math.max(s.min, Math.round(n))) : (legacyEnvMs(s) ?? s.def);
  }
  return out;
}

/**
 * 옛 env 가 이 항목의 로컬 기본값을 **올리는** 값(없으면 null). 사양의 `legacyEnv` 가 있고 · 그 값이 기본값보다 길 때만.
 * 줄이는 방향으로는 쓰지 않는다(옛 env 의 기본 60초가 새 기본 3분을 깎으면 안 된다).
 * 큰 값도 버리지 않고 이 항목의 상한으로 자른다 — `proxy/sshExec.js` 가 그 env 를 버리지 않고 30분으로 잘라 썼으므로(예전에 실제로 길게 기다렸다),
 *   여기서만 버리면 그런 엣지의 대기가 업그레이드로 줄어든다(점검 2회차 N4 — 1회차는 30분 초과를 '단위 착오' 로 보고 무시했다).
 */
function legacyEnvMs(spec) {
  if (!spec?.legacyEnv) return null;
  const raw = process.env[spec.legacyEnv];
  const l = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(l) || l <= spec.def) return null;
  return Math.min(spec.max || MAX_MS, Math.round(l));
}

// ── 런타임(이 노드에서 실제로 쓰이는 값) ───────────────────────────────────────
let _override = {};        // 중앙이 지정한 값(부분 — 지정한 키만)
let _overrideAt = 0;
const _listeners = new Set();

/** 현장 고정 핀 — 켜면 중앙 배포를 무시한다(엣지 portal.env). */
export const localPinned = () => String(process.env.STORAGE_INTERVALS_LOCAL || '') === '1';

/** 지금 이 노드가 쓸 실효 주기(전 키). 폴러가 매 틱 이 값을 읽는다. */
export function runtimeIntervals() {
  return localPinned() ? envIntervals() : { ...envIntervals(), ..._override };
}

/** 어느 키가 중앙 지정인지(UI/상태 표시용 — '왜 이 값인가'를 화면에서 설명할 수 있게). */
export function runtimeIntervalSource() {
  const env = envIntervals();
  const eff = runtimeIntervals();
  return INTERVAL_SPEC.map((s) => ({
    key: s.key, label: s.label, ms: eff[s.key],
    from: !localPinned() && _override[s.key] ? 'central' : (process.env[s.env] || legacyEnvMs(s) != null ? 'env' : 'default'),
  }));
}

/**
 * 중앙 배포값 적용(엣지 — storageConfigPull 이 호출). 값이 바뀌면 리스너(폴러 타이머)에
 * 알려 **즉시 재무장**한다. 알리지 않으면 이미 무장된 타이머가 만료될 때까지(최악 60분)
 * 새 주기가 안 먹어 '설정했는데 안 바뀐다'가 된다.
 */
export function applyCentralIntervals(input = {}) {
  if (localPinned()) return { applied: false, reason: 'STORAGE_INTERVALS_LOCAL=1 — 현장 고정(중앙 값 무시)' };
  const { values } = normalizeIntervals(input);
  const before = JSON.stringify(_override);
  if (before === JSON.stringify(values)) return { applied: false, unchanged: true, values };
  // v2.743(감사 TIMING-01): 리스너는 **실효 주기가 바뀔 때만** 부른다. _override 는 메모리에만 있어 엣지 재시작 직후에는 {} 이고,
  //   중앙이 키를 하나라도 지정했으면 첫 pull 이 늘 '바뀜' 이 되어 폴러·push·pull 타이머를 전부 재무장시켰다(첫 실행 전이면
  //   firstDelay 가 사라졌다 — util/adaptiveTimer.js 같은 번호 주석). 지정 값이 env·기본값과 같으면 출처 표시만 바뀐다.
  const effBefore = runtimeIntervals();
  _override = values;
  _overrideAt = Date.now();
  const eff = runtimeIntervals();
  const effectiveChanged = INTERVAL_SPEC.some((s) => eff[s.key] !== effBefore[s.key]);
  // v3.39.0: 타이머는 **주기 항목이 바뀔 때만** 다시 잡는다 — 시한(`timer: false` · PowerScale SSH 명령 대기)만 바뀌었으면 값은 다음
  //   수집부터 그대로 먹고(수집기가 매번 runtimeIntervals 를 읽는다), 타이머를 건드릴 이유가 없다(재무장하면 첫 실행 전의 firstDelay 가 사라진다).
  const timersChanged = INTERVAL_SPEC.some((s) => isTimerKey(s) && eff[s.key] !== effBefore[s.key]);
  console.log('[storage-intervals] 중앙 지정 주기 적용: '
    + INTERVAL_SPEC.map((s) => `${s.key}=${Math.round(eff[s.key] / 1000)}s`).join(' ')
    + (timersChanged ? '' : effectiveChanged ? ' (주기는 그대로 — 타이머를 다시 잡지 않습니다)' : ' (실효 주기는 그대로 — 타이머를 다시 잡지 않습니다)'));
  if (timersChanged) for (const cb of _listeners) { try { cb(eff); } catch { /* 리스너 하나가 나머지를 막지 않게 */ } }
  return { applied: true, values, effective: eff, effectiveChanged, timersChanged };
}

export function onIntervalsChange(cb) { _listeners.add(cb); return () => _listeners.delete(cb); }
export function centralIntervalsInfo() { return { override: { ..._override }, at: _overrideAt, pinned: localPinned() }; }

/**
 * 주기를 스스로 다시 잡는 타이머 — 구현은 `util/adaptiveTimer.js`(SAN 스위치 폴러와 공유).
 * 여기서는 '주기 변경 알림(onIntervalsChange)' 을 엮어 준다: 중앙이 값을 바꾸면 이미 무장된
 * 타이머가 **즉시 재무장**된다(없으면 60분 주기에서 최대 1시간 뒤에야 적용).
 */
export function startAdaptiveTimer(getMs, fn, opts = {}) {
  return baseAdaptiveTimer(getMs, fn, { ...opts, subscribe: onIntervalsChange });
}

// ── 중앙 저장소(중앙 노드에서만 사용) ─────────────────────────────────────────
// 자격증명이 아니므로 vault 봉인 대상은 아니지만, 손상 시 조용히 빈 값을 저장해 설정이
// 사라지지 않게 원자적 쓰기 + preserveCorrupt 규칙은 동일하게 따른다(server/CLAUDE.md).
const FILE = path.join(config.configDir, 'storage-intervals.json');
const MAX_AGENTS = 200;
let _db = null;

/*
 * v2.632(감사 EDGE2632-03): 로드 오류 상태. 손상 → 보존 → 빈 설정이면 storage-config 가 `intervals: {}` 를 내려 엣지가 중앙 지정
 *   주기를 버리고 로컬(portal.env/기본)로 돌아갔다(예: 영역수집 60분 지정이 풀려 장비 부하 증가). 오류면 라우트가
 *   intervals 를 싣지 않고(`intervalsUnreadable`) — 이 기능을 모르는 구버전 엣지에는 503 — 엣지는 직전 값을 유지한다.
 */
const _loadErr = makeSettingsLoadError(() => FILE, { label: '스토리지 수집 주기', confirm: () => saveIntervalConfig({}) });
/** 설정 파일을 못 읽었으면 { at, reason }, 읽었으면 null. */
export function storageIntervalsLoadError() { load(); return _loadErr.get(); }

/*
 * 105회차 A5(103 남긴 것 — cvp/settings F20 과 같은 최소 수정): 예전 catch 하나는 **읽기 오류**(EACCES · EIO · EISDIR)도 손상으로 보고 원본을 `.corrupt.*` 로 옮겼다 —
 *   재시작 뒤 '보존본만 있음' 이 되고, 관리자 저장(전체 교체 · 오류 검사 없음)이 빈 설정 위에 쓴 값으로 엣지별 주기를 잃었다.
 *   이제 원본을 두고 · 캐시하지 않고(30초 간격 재읽기 — 읽히면 재시작 · 확정 없이 풀림) · 표지 readError(배포에 intervals 를 싣지 않음은 그대로 · 확정 불가) · 저장 409.
 */
const _reader = makeJsonFileReader(() => FILE, { parse: (t) => t, preserve: false, tag: 'storage-intervals' });
/** 105회차 A5: 읽기 오류 중 저장 거절 사유(라우트 409), 아니면 null. */
export function storageIntervalsWriteRefusal() {
  const le = storageIntervalsLoadError();
  return le?.readError ? { ok: false, status: 409, code: 'settings-unreadable', readError: true, reason: '스토리지 수집 주기 파일(storage-intervals.json)을 읽지 못한 상태라 저장하지 않았습니다 — 읽기 오류이고 원본은 그대로 있습니다. 파일 권한 · 소유자 · 디스크를 확인하세요(30초마다 다시 읽고, 읽히면 저장이 다시 열립니다).' } : null;
}
function load() {
  if (_db) return _db;
  const rr = _reader.read();
  if (rr.kind === 'read-error') { _loadErr.readError(rr.error, { retryMs: READ_RETRY_MS }); return { global: {}, agents: {} }; }   // 캐시하지 않는다 — 저장은 409
  try {
    if (rr.kind === 'ok') {
      const p = JSON.parse(rr.value);
      if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('객체가 아닌 JSON 값');
      _db = {
        global: normalizeIntervals(p.global || {}).values,
        agents: Object.fromEntries(Object.entries(p.agents || {}).slice(0, MAX_AGENTS)
          .map(([a, v]) => [String(a), normalizeIntervals(v || {}).values])),
      };
      _loadErr.ok();
      return _db;
    }
    _loadErr.missing();
  } catch (e) { _loadErr.corrupt(e); preserveCorrupt(FILE, e?.message); }
  _db = { global: {}, agents: {} };
  return _db;
}

/** 저장된 설정 전체(UI 조회용). */
export function loadIntervalConfig() { const d = load(); return { global: { ...d.global }, agents: { ...d.agents } }; }

/**
 * 전체 교체 저장. `agents` 의 키는 엣지 이름이며 **빈 문자열 키는 중앙 자신**(직접 수집 장비)이다
 * — registry.js 의 agent '' 규약과 같다.
 */
export function saveIntervalConfig({ global = {}, agents = {} } = {}) {
  { const ref = storageIntervalsWriteRefusal(); if (ref) throw Object.assign(new Error(ref.reason), { status: 409, code: ref.code, readError: true }); }   // 105회차 A5
  const issues = [];
  const g = normalizeIntervals(global);
  issues.push(...g.issues);
  const a = {};
  for (const [name, v] of Object.entries(agents).slice(0, MAX_AGENTS)) {
    const r = normalizeIntervals(v || {});
    issues.push(...r.issues.map((s) => `[${name || '중앙'}] ${s}`));
    if (Object.keys(r.values).length) a[String(name)] = r.values; // 빈 항목은 저장하지 않는다(파일이 유령 키로 붇지 않게)
  }
  // v2.732(점검 2회차 B5-03): 캐시는 **디스크 쓰기 성공 뒤에만** 바꾼다 — 예전에는 먼저 바꿔, 쓰기 실패(라우트 400) 뒤에도
  //   메모리는 새 주기로 배포·적용하고 재시작하면 옛 값으로 돌아갔다.
  const next = { global: g.values, agents: a };
  atomicWriteFileSync(FILE, JSON.stringify({ version: 1, ...next }, null, 2), { mode: 0o600 });
  _db = next;
  _loadErr.ok();
  return { ok: true, config: loadIntervalConfig(), issues };
}

/**
 * 이 엣지에 배포할 값(부분 — 지정한 키만). 전역 위에 엣지별 값을 덮는다.
 * ⚠ 기본값을 채워 보내지 않는다 — 중앙이 지정하지 않은 항목까지 내려보내면 엣지가
 * portal.env 로 잡아 둔 현장 설정을 통째로 덮어쓴다('미설정 = 로컬 유지' 계약).
 */
export function intervalsForAgent(agent) {
  const d = load();
  // 106회차(재현 — v2.597 회귀): 빈 이름('' = 중앙 자신 — 위 저장 계약)은 공용 조회(agentValueOf)가 '이름 없음' 으로 보아 값을 주지 않는다 —
  //   화면의 ‘중앙(직접 수집)’ 칸에 적은 주기가 저장만 되고 중앙 자신에게 한 번도 적용되지 않았다(전역 칸만 먹었다). '' 키는 글자 그대로 찾는다.
  const own = String(agent ?? '').trim() === '' ? (Object.hasOwn(d.agents, '') ? d.agents[''] : undefined) : agentValueOf(d.agents, agent);
  return { ...d.global, ...(own || {}) };
}

/**
 * 저장된 설정(전역 + 모든 엣지) 중 그 항목의 가장 큰 값. 지정한 곳이 없으면 0.
 * v3.39.0: 중앙이 '엣지가 장비 한 대를 수집하는 데 길어야 얼마나 걸리는가' 를 어림할 때 쓴다(`collectRequests.js perItemMs`).
 */
export function maxConfiguredIntervalMs(key) {
  const d = load();
  let m = Number(d.global?.[key]) || 0;
  for (const v of Object.values(d.agents || {})) m = Math.max(m, Number(v?.[key]) || 0);
  return m;
}

let _ownRetry = null;   // 106회차: 읽기 오류로 미룬 자기 주기 재적용 타이머
/**
 * 중앙 노드가 **자기 자신**(직접 수집 장비 = registry 의 agent '')에 지정한 주기를 적용한다.
 * 엣지는 이 경로를 타지 않는다 — 엣지 값은 config pull 로 온다(파일이 엣지엔 없다).
 * 기동 시 1회 + 설정 저장 직후 호출해, 중앙 자신도 재시작 없이 주기가 바뀌게 한다.
 */
export function applyOwnIntervals() {
  if (config.agent.centralUrl && config.agent.centralToken) {
    return { applied: false, reason: '엣지 노드 — 주기는 중앙 설정 pull 로 적용된다' };
  }
  // 106회차(105회차 A5 남긴 것 — 재현): 기동 때 주기 파일이 읽기 오류면 빈 지정({})을 적용했고, 파일이 다시 읽혀도(표지는 풀리고 화면은 저장된 주기를 보인다)
  //   이 함수를 다시 부르는 길이 없어 중앙 자신은 저장 · 재시작 전까지 env · 기본 주기로 돌았다(backup/settings 105회차 A1 과 같은 꼴).
  //   읽기 오류 동안은 적용하지 않고(못 읽은 값은 '지정 없음' 이 아니다) 재읽기 간격마다 다시 본다 — 읽히면 그 지정으로 적용한다.
  if (_ownRetry) { clearTimeout(_ownRetry); _ownRetry = null; }
  if (storageIntervalsLoadError()?.readError) {
    _ownRetry = setTimeout(() => { _ownRetry = null; try { applyOwnIntervals(); } catch { /* 다음 저장 · 재시작이 적용한다 */ } }, READ_RETRY_MS + 1_000);
    _ownRetry.unref?.();
    return { applied: false, held: true, reason: '수집 주기 파일을 읽지 못했습니다(읽기 오류) — 다시 읽히면 적용합니다' };
  }
  return applyCentralIntervals(intervalsForAgent(''));
}
/** 테스트 전용(106회차) — 읽기 오류로 미룬 자기 주기 재적용이 걸려 있는가. */
export function _ownRetryPendingForTest() { return !!_ownRetry; }

export function _resetForTest() { _db = null; _override = {}; _overrideAt = 0; _loadErr.ok(); _reader.reset(); if (_ownRetry) { clearTimeout(_ownRetry); _ownRetry = null; } }
