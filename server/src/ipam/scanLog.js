/**
 * ipam/scanLog.js — IP 스캔 실행 로그(시작·종료·실패·건너뜀·엣지 보고·설정 변경 — 링버퍼, 손상이면 새로 시작).
 * v2.636 — 사용자 요청 "sub menu 에 scan 상태, 로그를 볼 수 있는 기능도 추가해줘", 선택 "스캔 실행 로그를 새로 기록".
 *
 * 왜 새로 두는가: 기존 `scanStore.recordRun` 은 **완료된 스캔의 개수**(에이전트·스캔 수·응답 수·소요)만 남긴다. 그래서
 * '왜 스캔이 안 돌았나'(비활성·대역 없음·이미 실행 중) · '어디서 실패했나'(오류 문구) · '누가 대역을 바꿨나' 는 어디에도
 * 없었다. 이 로그가 그 사건들을 시간순으로 남긴다.
 *
 * 기록하는 사건(`event`):
 *  · start / finish / fail — 이 포탈이 직접 도는 스캔(주기·수동). start 에는 대역 수와 앞 몇 개 대역 표본이 들어간다.
 *  · skip — 주기 틱에서 스캔하지 않은 이유(비활성·대역 없음). ⚠ 같은 사유가 연속되면 **새 줄을 만들지 않고** 그 줄의
 *    `count` 와 `at` 만 올린다 — 꺼진 채 두면 주기마다 같은 줄이 쌓여 상한을 비이벤트로 소진한다(v2.517 규약).
 *  · busy — '지금 스캔' 을 눌렀는데 이미 실행 중이었다.
 *  · report / reject — 엣지(에이전트)가 보낸 스캔 결과를 받았다 / 받지 않았다(배정 범위 없음 등). 엣지 **안에서** 돈
 *    스캔의 상세는 그 엣지에 있다 — 중앙은 받은 보고만 안다(화면이 그 사실을 말한다).
 *  · settings — 스캔 대역·주기 설정이 바뀌었다(누가, 어느 에이전트, 대역 수). CSV 가져오기도 여기로 온다.
 *
 * 규약:
 *  · 인메모리 링버퍼 + 파일 영속(0600, 원자 쓰기, 같은 틱 기록은 한 번에 — `util/activityLog.js` 와 같은 방식).
 *    v2.639(감사 S2): 손상 파일은 `.corrupt.<ts>` 로 **보존**하고 빈 버퍼로 시작한다 — 예전(v2.636)은 '재생성 가능한 기록' 이라며
 *    조용히 `[]` 로 넘겼는데, 이 로그는 재생성되지 않는다(과거 스캔의 시작·실패·설정 변경 사건은 다시 만들 수 없다). 다음 기록이
 *    손상 원본을 덮어쓰기 전에 옆으로 치운다(arch2582 ARCH-1 규약 — 예외 목록에서 뺐다).
 *  · 상한 `IPAM_SCAN_LOG_MAX`(기본 1000, 하한 100). 문구는 300자로 자른다. 비밀은 들어오지 않는다(대역·개수·사유뿐).
 *  · 수치 필드는 유한수가 아니면 **null**(0 과 '모름' 을 섞지 않는다).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { preserveCorrupt } from '../util/atomicWrite.js';
import { writeFileQueued, writeFileNowSync, flushQueuedSync } from '../util/queuedWrite.js';   // v3.80 3차: 주기 쓰기는 대기열 원자 쓰기(스레드 풀) — 종료 flush 만 동기
import { registerStateFile } from '../util/stateFiles.js';
import { registerExitFlush } from '../util/exitFlush.js';
import { numOrNull } from '../util/numOrNull.js';
import { isMockMode } from '../mock/demo/flags.js';   // v3.75.0: 데모 시드는 mock 에서만
import { isSeededDemoEdge } from '../mock/demo/edge.js';   // v3.76.0(재반증 N2)
import { pushAll } from '../util/pushAll.js';

export const SCAN_LOG_FILE_NAME = 'ipam-scan-log.json';
registerStateFile(SCAN_LOG_FILE_NAME);
const FILE = () => path.join(config.configDir, 'ipam-scan-log.json'); // 리터럴 — scripts/config-doc.mjs 가 이 형태만 읽는다(SCAN_LOG_FILE_NAME 과 같은 값)
// v2.737: interrupted(업그레이드·재시작으로 끝나지 못함 — 다음 기동이 기록) · resume(자동 재개로 다시 시작).
export const SCAN_LOG_EVENTS = Object.freeze(['start', 'finish', 'fail', 'skip', 'busy', 'report', 'reject', 'settings', 'interrupted', 'resume']);
const LEVEL_OF = Object.freeze({ start: 'info', finish: 'info', report: 'info', settings: 'info', resume: 'info', skip: 'warn', busy: 'warn', reject: 'warn', interrupted: 'warn', fail: 'error' });
// v2.639: 바깥 호출부 0건(listScanLog 응답의 `max` 로만 나간다) — 모듈 내부 상수(export 를 뗐다).
const SCAN_LOG_MAX = (() => {
  const n = numOrNull(process.env.IPAM_SCAN_LOG_MAX);
  return n != null && n > 0 ? Math.max(100, Math.floor(n)) : 1000;
})();

let buf = null;
let tickOpen = false;
let dirty = false;

function load() {
  if (buf) return buf;
  const file = FILE();
  if (!fs.existsSync(file)) { buf = []; return buf; }
  try {
    const a = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(a)) throw new Error('배열이 아닌 JSON 값');
    buf = a.slice(-SCAN_LOG_MAX);
  } catch (e) {
    // v2.639 S2: 조용한 `[]` 는 다음 기록이 손상 원본을 덮어쓰게 한다 — 보존 뒤 빈 버퍼(preserveCorrupt 가 경고를 낸다).
    preserveCorrupt(file, e?.message || String(e));
    buf = [];
  }
  return buf;
}
function writeNow({ sync = false } = {}) {
  if (!buf) return;
  dirty = false;
  const body = JSON.stringify(buf);
  if (sync) { try { writeFileNowSync(FILE(), body); } catch { dirty = true; } return; }
  writeFileQueued(FILE(), body, { tag: 'ipam/scan-log', onResult: (err) => { if (err) dirty = true; } });
}
function flush({ sync = false } = {}) { if (dirty) writeNow({ sync }); }
registerExitFlush(`ipam/${SCAN_LOG_FILE_NAME}`, () => flush({ sync: true }));

const str = (v, max = 300) => (v == null ? '' : String(v).slice(0, max));
const strList = (v, n = 8) => (Array.isArray(v) ? v.map((x) => str(x, 64)).filter(Boolean).slice(0, n) : []);

/** 기록 한 줄(정제 — recordScanLog · 데모 시드가 같이 쓴다). */
function entryOf(evt, event, at, agent, message) {
  return {
    at, event, level: LEVEL_OF[event], agent,
    trigger: evt.trigger === 'manual' ? 'manual' : evt.trigger === 'periodic' ? 'periodic' : evt.trigger ? str(evt.trigger, 32) : '',
    ranges: numOrNull(evt.ranges),
    rangesSample: strList(evt.rangesSample),
    scanned: numOrNull(evt.scanned),
    alive: numOrNull(evt.alive),
    durationMs: numOrNull(evt.durationMs),
    dropped: numOrNull(evt.dropped),
    user: str(evt.user, 64),
    message,
  };
}

/**
 * 사건 1건 기록. 모르는 event 는 기록하지 않는다(판정이 흩어지지 않게 — 목록은 SCAN_LOG_EVENTS 하나).
 * @returns {object|null} 기록된 줄(또는 연속 skip 으로 합쳐진 줄)
 */
export function recordScanLog(evt = {}) {
  const event = String(evt.event || '');
  if (!SCAN_LOG_EVENTS.includes(event)) return null;
  const b = load();
  const at = numOrNull(evt.at) ?? Date.now();
  const agent = str(evt.agent || '__local__', 120);
  const message = str(evt.message);
  // 같은 사유의 연속 skip·reject 는 한 줄로 합친다(비이벤트가 상한을 소진하지 않게).
  const last = b[b.length - 1];
  if ((event === 'skip' || event === 'reject') && last && last.event === event && last.agent === agent && last.message === message) {
    last.count = (numOrNull(last.count) ?? 1) + 1;
    last.lastAt = at;
    markDirty();
    return last;
  }
  const e = entryOf(evt, event, at, agent, message);
  b.push(e);
  if (b.length > SCAN_LOG_MAX) b.splice(0, b.length - SCAN_LOG_MAX);
  markDirty();
  return e;
}
function markDirty() {
  if (tickOpen) { dirty = true; return; }
  tickOpen = true;
  writeNow();
  queueMicrotask(() => { tickOpen = false; flush(); });
}

/**
 * 최근 기록 newest-first. 필터: agent(대소문자 무시)·level·event. 반환에 전체·걸러진 개수·상한을 싣는다(조용한 상한 금지).
 */
export function listScanLog({ limit = 200, agent = '', level = '', event = '' } = {}) {
  flush();
  const all = load();
  const ag = String(agent || '').trim().toLowerCase();
  const lv = String(level || '').trim();
  const ev = String(event || '').trim();
  const rows = [];
  for (let i = all.length - 1; i >= 0; i--) {
    const e = all[i];
    if (ag && String(e.agent || '').toLowerCase() !== ag) continue;
    if (lv && e.level !== lv) continue;
    if (ev && e.event !== ev) continue;
    rows.push(e);
  }
  const n = Math.max(1, Math.min(SCAN_LOG_MAX, Math.floor(numOrNull(limit) ?? 200)));
  return { entries: rows.slice(0, n), matched: rows.length, total: all.length, max: SCAN_LOG_MAX, truncated: rows.length > n };
}

/**
 * v3.75.0 데모(DATA_SOURCE=mock — mock/demo/ipscan.js): 데모 엣지(mock-)의 지난 스캔 사건을 시각 순서로 끼워 넣는다(한 번).
 *   recordScanLog 는 '지금' 끝에 붙이고 목록은 넣은 순서를 시각 순서로 본다 — 지난 시각을 그냥 붙이면 이미 있는 이 포탈의 '건너뜀' 줄 뒤에 섞인다.
 *   그래서 합친 뒤 시각으로 다시 줄 세운다(같은 시각은 넣은 순서 — 정렬은 안정). 이미 데모 엣지 줄이 있으면 넣지 않는다.
 *   부르는 쪽은 스캔 저장소 시드(seedDemoScan)가 실제로 넣었을 때만 부른다(파일 유무는 그쪽이 본다 — 이 파일은 이 포탈의 건너뜀 줄로 먼저 생길 수 있다).
 * @returns {number} 넣은 줄 수
 */
export function seedDemoScanLog(list = []) {
  if (!isMockMode()) return 0;
  const b = load();
  const isDemo = (a) => /^mock-/i.test(String(a || ''));
  if (b.some((e) => isDemo(e?.agent))) return 0;
  const add = [];
  for (const evt of Array.isArray(list) ? list : []) {
    const event = String(evt?.event || '');
    const at = numOrNull(evt?.at);
    if (!SCAN_LOG_EVENTS.includes(event) || at == null || !isDemo(evt.agent)) continue;
    add.push(entryOf(evt, event, at, str(evt.agent, 120), str(evt.message)));
  }
  if (!add.length) return 0;
  pushAll(b, add);   // 큰 배열은 펼쳐 붙이지 않는다(util/pushAll.js — 스윕 audit2603a)
  b.sort((x, y) => (numOrNull(x?.at) ?? 0) - (numOrNull(y?.at) ?? 0));
  if (b.length > SCAN_LOG_MAX) b.splice(0, b.length - SCAN_LOG_MAX);
  markDirty();
  return add.length;
}

/**
 * v3.76.0 데모 정리(mock/demo/purge.js 가 live 에서 부른다 — 반증 F1): 데모 엣지(mock-) 줄을 걷어 낸다. 이 포탈 · 실제 엣지 줄은 그대로.
 * @returns {number} 지운 줄 수
 */
export function purgeDemoScanLog({ isDemo = isSeededDemoEdge } = {}) {   // isDemo — 재반증 3차 C3(사람이 토큰으로 가져간 시드 이름은 뺀 판정)
  const b = load();
  const keep = b.filter((e) => !isDemo(e?.agent));   // 재반증 N2: 시드가 쓴 엣지 이름만
  const n = b.length - keep.length;
  if (!n) return 0;
  b.length = 0;
  pushAll(b, keep);
  markDirty();
  return n;
}

export function _resetScanLogForTest() { flushQueuedSync(FILE()); flush({ sync: true }); buf = null; tickOpen = false; dirty = false; }   // 다음 load 가 파일을 다시 읽는다 — 진행 중 쓰기를 무르고 동기로(늦은 스레드 풀 쓰기가 시험이 손으로 쓴 파일을 덮지 않게)
