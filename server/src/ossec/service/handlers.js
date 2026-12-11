/**
 * ossec/service/handlers.js — 보안 서비스의 호출 다섯 가지(health · run · ingest · query · config).
 *
 * 1차 구성(설계 §5-14 '나' · 결정 42): 포탈 프로세스가 인벤토리 · 계정을 가지고 대상에서 **고정 스크립트**를 돌린 뒤,
 * 출력 원문을 이 서비스에 넘긴다(`ingest`). **해석 · 판정 · 저장 · 집계는 여기서만** 한다 — 포탈은 출력을 해석하지 않는다.
 * 목업 ㉔ 은 '보안 → 포탈: 고정 스크립트 실행 요청' 을 그렸으나, 1차는 실행 시점을 포탈의 스케줄러가 정한다(인벤토리 · 계정 · 정지 기록이
 * 포탈에 있다). 계정이 보안 서비스로 오지 않는다는 성질은 같다 — README §5-14 '1차 구현에서 달라진 것'.
 *
 * 범위: 포탈이 사용자의 범위(scope.vcenters — null 이면 전체)와 관리자 판본 여부(detail)를 붙여 묻는다. 이 서비스는 그 범위로
 * 자르고, detail 이 아니면 대상 이름이 든 목록을 내지 않는다(결정 3 — 이름 · 읽은 값은 관리자만).
 */
import { parseOutput, classifyNoOutput, runAsAdmin, cleanValue, cleanTextMax } from '../parse.js';
import { judgeTarget, summarize, applyExceptions, rejudgeLifecycle, lifeRejudgable, LIFE_CHECKS, SCORE_MIN_RATIO } from '../judge.js';
import { CHECKS, checkById, AREAS } from '../catalog.js';
import { normalizeConfig, applyConfigOp, configScopeOf, TARGET_ID_RE, VC_ID_RE, MAX_DAYS, LIMITS, EXCEPTION_EXPIRED_KEEP_DAYS, CATCHUP_MS } from '../config.js';
import { NONCE_RE } from '../script.js';
import { normLifecycleTable, lifecycleSourceOf, lifeBasisText } from '../lifecycle.js';
import { pruneHistory, pruneGone, HISTORY_KEEP_DAYS } from './db.js';
import { createHash } from 'node:crypto';
import { pushAll } from '../../util/pushAll.js';

const RUN_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const FAILING_MAX = 500;        // 항목 상세의 실패 대상 목록 상한
const TARGETS_PAGE_MAX = 500;   // 대상별 목록 한 쪽 상한
/** 수명 항목 다시 판정 간격(사용자 결정 2026-12-12 '매일') — main.js 가 LIFE_REJUDGE_CHECK_MS 마다 maybeDailyRejudge 를 부른다. 화면(LIMITS_VIEW.lifeRejudgeHours)도 이 값에서. */
export const LIFE_REJUDGE_MS = 24 * 3_600_000;
/** 화면이 글로 쓰는 상수 — 화면에 숫자를 박지 않는다(루트 CLAUDE.md · 5축 4-3). */
const LIMITS_VIEW = Object.freeze({ checks: CHECKS.length, scoreMinRatio: SCORE_MIN_RATIO, targetsPageMax: TARGETS_PAGE_MAX, failingMax: FAILING_MAX, maxDays: MAX_DAYS, reasonMax: LIMITS.reason,
  exceptionKeepDays: EXCEPTION_EXPIRED_KEEP_DAYS, lifeRejudgeHours: LIFE_REJUDGE_MS / 3_600_000 });
export const TRIGGERS = Object.freeze(['manual', 'schedule']);
/**
 * 회차 노트 상한(글자) — 8회차: 300 → 1000. 반증 7회차 관찰(수동 회차에 새 정지 · 두 식힘 · 끊김 · 상한이 겹치면 311자 · 끝의 '회차를 끊음(…)' 이 잘림)을
 * 실제 회차로 재 보니 이름이 긴 vCenter 둘이면 그보다 길었다(ossecDbg5R '노트 길이'). 노트는 포탈 실행기가 만드는 글이고 최악 길이(모든 노트 · 이름 60자 셋 ·
 * 수 7자리 · 끝의 덧붙임)를 시험이 runner.runNote 로 재어 이 상한 안임을 고정한다 — 잘라서 조용히 잃지 않게.
 * 10회차: 1000 → 1600 — 실행기의 10회차 노트(세션 끊김 · 실행 실패 갈래 · 정지 기록 못 읽음 · 정지 VM 건너뜀)를 더한 최악 길이가 1,245자(R 그룹 실측)라
 * 1000 이면 끝이 조용히 잘렸다. 최악 길이보다 넉넉히(약 1.3배).
 */
export const RUN_NOTE_MAX = 1600;
/** 포탈 쪽 실행기가 보내는 실패 코드 → 화면 글. 모르는 코드는 '실행 실패'. */
export const FAILURE_TEXT = Object.freeze({
  'no-creds': '게스트 계정 없음',
  'guest-auth': '게스트 계정 인증 실패',
  'auth-stopped': '게스트 계정 인증 실패 — 재시도 멈춤(계정을 고친 뒤 지금 점검)',
  breaker: '같은 계정의 거부가 이어져 이번 회차에서 건너뜀',
  // 5회차 R4-L8: 그 vCenter 만의 '근거 없음' 정지 — 계정이 틀렸다고 단정하지 않는다(그 vCenter 에서 먼저 시도한 VM 들만 거부했을 수 있다)
  // 10회차(결정 11 — R 그룹 acctGate periodicVerdict): 멈춘 지 30분 뒤 첫 주기 점검이 **한 번** 다시 확인한다 · 그때도 거부면 그 뒤는 수동 회복(지금 점검)
  'vc-nobasis': '이 vCenter 에서 먼저 시도한 VM 들이 게스트 계정을 거부하고 통한 VM 이 없어 이 vCenter 의 점검을 멈춤 — 다른 VM 은 계정이 맞을 수 있습니다 · 멈춘 지 30분 뒤 첫 주기 점검이 한 번 다시 확인합니다(그때도 거부되면 지금 점검으로 직접 확인 · 멈춘 지 30분 뒤면 지금 점검 한 번으로도 확인할 수 있습니다)',
  // 6회차 R5-L3: 판정 못 함(계정 거부가 이어졌는데 통했던 VM 으로 확인하지 못함 — 일시 오류일 수도) — '계정을 고친 뒤' 가 아니다
  'acct-unconfirmed': '같은 게스트 계정의 거부가 이어졌는데 통했던 VM 으로 확인하지 못해(일시 오류일 수 있음) 이 vCenter 의 주기 점검을 멈춤 — 멈춘 지 30분 뒤 첫 주기 점검이 한 번 다시 확인합니다(그때도 거부되면 지금 점검으로 직접 확인 · 멈춘 지 30분 뒤면 지금 점검 한 번으로도 확인할 수 있습니다)',
  // 11회차 계약 C6(R-L6): 위 두 기록에 '다시 시도해도 거부'(acctGate RETRY_SPENT_MARK)가 붙으면 R 그룹 실행기가 이 코드를 고른다 — 한 번 다시는 이미 썼다(사실대로 · 같은 갈래: '실행 실패' 가 아님)
  'vc-nobasis-spent': '이 vCenter 에서 먼저 시도한 VM 들이 게스트 계정을 거부하고 통한 VM 이 없어 점검을 멈췄고, 멈춘 지 30분 뒤 첫 주기 점검의 한 번 다시 확인도 거부됨 — 주기 점검은 더 시도하지 않습니다(계정을 고친 뒤 멈춘 지 30분이 지나면 지금 점검으로 확인)',
  'acct-unconfirmed-spent': '같은 게스트 계정의 거부가 이어졌는데 통했던 VM 으로 확인하지 못해 주기 점검을 멈췄고, 멈춘 지 30분 뒤 첫 주기 점검의 한 번 다시 확인도 거부됨 — 주기 점검은 더 시도하지 않습니다(계정을 고친 뒤 멈춘 지 30분이 지나면 지금 점검으로 확인)',
  // 10회차 R 그룹 L2 · C4 — 실행기의 새 실패 코드(글은 R 보고의 기본 글 · 화면 규칙: 백틱 없음 · 값 인용은 ‘ ’)
  'guest-perm': '게스트 작업 권한 없음(vCenter 역할의 게스트 작업 권한 · 게스트 안 권한 확인)',
  'guest-xfer': '포탈 ↔ ESXi 파일 전송 실패(443 · 인증서 · 프록시 확인)',
  'vm-stopped': '게스트 계정 거부로 멈춘 VM — 이 수동 회차에서 건너뜀(‘정지 대상도 다시 시도’ 를 고르면 시도)',
  tools: 'VMware Tools 응답 없음',
  timeout: '시한 초과',
  'vc-login': 'vCenter 로그인 실패',
  'vc-auth-stopped': 'vCenter 인증 실패로 정지 중',
  'out-blocked': '출력 폴더 자리를 다른 계정이 먼저 차지함(게스트 임시 폴더 확인)',
  error: '실행 실패',
});
const PARSE_TEXT = Object.freeze({
  'execution-policy': 'Windows 실행 정책이 점검 스크립트를 막음',
  empty: '출력 없음',
  'missing-shell': '셸 · 파워셸을 찾지 못함',
  permission: '실행 권한 거부',
  unknown: '출력을 해석하지 못함',
  // 표준 출력에 글이 있는데 머리 줄이 없다 — '출력 없음' 이 아니다(dbg1 f1-11)
  'no-header': '출력을 해석하지 못함(점검 머리 줄 없음)',
  'nonce-mismatch': '다른 회차의 출력(버림)',
  'os-mismatch': 'OS 가 인벤토리와 다름',
});
const bad = (msg, status = 400, code = 'invalid') => Object.assign(new Error(msg), { status, code });
/** 코드 → 글 — 표의 **자기 칸만**(반증 11회차 S11-5: FAILURE_TEXT['constructor'] 가 Object 함수라 저장이 던졌다 · 모르는 코드는 fallback). */
const textOf = (table, key, fallback) => (Object.hasOwn(table, String(key)) ? table[String(key)] : fallback);
const intOrNull = (v) => (Number.isSafeInteger(v) ? v : null);
// 판정 직후 항목(result)과 저장된 항목(r — 짧은 키)은 모양이 다르다 — 둘을 섞어 쓰면 '지난번 실패' 가 늘 비어 '새로 실패' 가 거짓이 된다(시험 ④ 가 잡음).
const failsOf = (items) => items.filter((i) => i.result === 'fail').map((i) => i.id).join(',');
const storedFailsOf = (items) => items.filter((i) => i.r === 'fail').map((i) => i.id).join(',');
const parseItems = (s) => { try { const a = JSON.parse(s); return Array.isArray(a) ? a : []; } catch { return []; } };
const DAY_MS = 86_400_000;
/** 이력 · 범위 밖 정리 — 적재 N건마다(기동 첫 틱 아님) 또는 마지막 정리 뒤 하루가 지났고 프로세스가 뜬 지 10분이 지났으면(dbg1 a13 · f1-4). */
export const PRUNE_EVERY_INGESTS = 500;
export const PRUNE_MIN_UPTIME_MS = 10 * 60_000;
const PRUNE_KV = 'prunedAt';
/** 조회 캐시 키 — 범위 · 인자 전체를 해시(dbg1 a3: '범위 없음' 의 '*' 와 범위 {'*'} 가 같은 키였다 · a4: 400자에서 잘라 다른 요청이 같은 키였다). */
const memoKey = (view, scope, params) => `${view}|${createHash('sha256').update(JSON.stringify([scope ? [...scope].sort() : null, params ?? null])).digest('hex')}`;
/**
 * 판정 항목 → 저장 모양(짧은 키). v3.79: 수명 항목은 읽은 칸(f — 표가 바뀌면 다시 판정)과 어느 표로 판정했는지(ls · lh)를 함께 둔다(점검 A5-02).
 * 읽은 칸은 OS ID · 판 · 빌드 · 제품 종류뿐이다(이미 읽은 값 o 에 보이는 것과 같은 종류 — 이름 · 계정 · 비밀 없음).
 */
const storeItem = (i) => ({ id: i.id, r: i.result, o: i.observed ?? null, ...(i.reason ? { why: i.reason } : {}),
  ...(i.fields && Object.hasOwn(LIFE_CHECKS, i.id) ? { f: i.fields } : {}), ...(i.life ? { ls: i.life.src ?? null, lh: i.life.hash ?? null } : {}) });
const isPlain = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
/**
 * 수명 표를 바꾼 뒤 다시 판정 — 한 조각의 예산(ms · **커밋 포함**)과 조각당 행 상한. 조각 사이에 이벤트 루프를 내준다(health 가 시한을 넘기지 않게).
 * 이 DB 는 openSqlite 로 열어 WAL · synchronous=NORMAL 이다(반증 3회차 V5 — 예전 주석의 '기본 저널 · FULL · 커밋마다 fsync' 는 틀렸다) — 그래도 커밋은 WAL 에 쓰고 자동 체크포인트 크기를 넘긴 조각에는
 * 체크포인트(그때 fsync)가 붙는다. 반증 O1 실측: 예산 15ms 에 커밋이 더해져 루프 지연 28~34ms. 그래서 다음 조각의 작업 예산 = 예산 − 직전 커밋 시간(최소 REJUDGE_MIN_WORK_MS) · 행 상한으로 커밋 크기를 묶는다.
 */
const REJUDGE_SLICE_MS = 15;
const REJUDGE_MIN_WORK_MS = 2;
const REJUDGE_MAX_ROWS = 400;
/**
 * 끊긴 회차의 끝 기록(계약 C2 · 반증 10회차 S10-2 · R-D3). 끝 시각은 그 회차의 **마지막으로 받은 결과 시각**(없으면 시작 시각 — 지어낸 시각을 넣지 않는다) ·
 * 한 수는 보안 서비스가 받은 결과 수 · cut = 1(주기 확인이 그 슬롯을 한 번 더 돌지 본다 — config.js scheduleDue).
 */
export const CUT_NOTE = '포탈 재시작 · 업그레이드로 멈춤 — 끝 기록 없음(끝 시각은 마지막으로 받은 결과 · 한 수는 받은 결과 수)';
/**
 * 주기 확인(last-schedule · runningId)이 끊김으로 닫지 않는 갓 시작한 회차의 나이 — 확인 요청이 늦게 닿아 막 시작한 회차(begin 이 먼저 처리됨)를 닫지 않게.
 * 포탈은 다시 뜬 뒤 첫 주기 확인을 5분 뒤에 하므로 끊긴 회차는 늘 이보다 늙었다.
 */
export const CUT_MIN_AGE_MS = 60_000;
/**
 * 범위 알림 나눠 보내기(계약 C3 · 반증 10회차 S10-10) — 같은 (회차 · vCenter) 의 조각(more: true)을 모았다가 마지막 조각에서만 범위 밖 표시를 한다.
 * 보류에는 시한(PRESENT_HOLD_MS — 마지막 조각을 받은 뒤부터)과 상한(열쇠 수 · 대상 수) — 마지막 조각이 오지 않으면(포탈 재시작) 버린다(모르는 것을 범위 밖으로 만들지 않음).
 * 조각 번호 part(0 부터 · 선택 칸 — 실는 것을 권함): 있으면 차례대로 왔는지 본다. 앞 조각을 잃은 마지막 조각(보류가 시한으로 버려짐 · 보안 서비스가 그 사이 다시 뜸)은
 * 범위 밖 표시를 하지 않는다 — 마지막 조각의 대상만 범위 안으로 보고 나머지를 범위 밖으로 만들지 않게. part 가 없으면 예전 계약(마지막 조각 = 그 vCenter 의 전부가 아닐 수 있음을 모른다).
 */
export const PRESENT_HOLD_MS = 10 * 60_000;
export const LIFE_REJUDGE_CHECK_MS = 10 * 60_000;
export const PRESENT_KEYS_MAX = LIMITS.vcenters;
/**
 * 같은 슬롯 한 번 더(반증 11회차 S11-1 · 사용자 결정 2026-12-12 '(a) 끊긴 회차는 지난 판정 기준에서 뺌'): 주기 회차가 시작할 때 바로 앞 주기 회차가
 * **끊겼고(cut)** 그 시작이 이 시각 안이면 그 회차를 잇는 회차(runs.resume_of)로 적는다. 실행기의 규칙(config.js scheduleDue — 슬롯의 주기 회차가 끊긴 하나뿐이고
 * 슬롯에서 따라잡기 창 CATCHUP_MS 안일 때만 한 번 더)과 같은 창이다: 끊긴 회차는 슬롯 뒤에 시작했고 한 번 더는 슬롯 + 창 안에 시작하므로 둘의 시작 차는 창 이하 ·
 * 주기는 주 단위라 다른 슬롯의 회차가 창 안에 들어오지 않는다(요일 · 시각을 바꾼 직후만 예외 — 그때도 견주는 기준이 끊긴 회차 앞의 온전한 판정일 뿐이다).
 * 보안 서비스는 포탈 시각(슬롯의 시간대)을 모른다 — 슬롯을 다시 셈하지 않고 회차 기록으로 가린다(실행기 계약을 바꾸지 않음).
 */
export const RESUME_WINDOW_MS = CATCHUP_MS;
export const PRESENT_IDS_MAX = 200_000;

function validTarget(t) {
  if (!t || typeof t !== 'object') throw bad('대상이 없습니다');
  const id = String(t.id ?? '');
  if (!TARGET_ID_RE.test(id)) throw bad('대상 id 형식이 아닙니다');
  const vcenterId = String(t.vcenterId ?? '');
  if (!VC_ID_RE.test(vcenterId)) throw bad('vCenter id 형식이 아닙니다');
  if (!['linux', 'windows'].includes(t.os)) throw bad('OS 는 linux · windows 뿐입니다');
  if (!['vm', 'bm'].includes(t.kind)) throw bad('종류는 vm · bm 뿐입니다');
  return { id, vcenterId, os: t.os, kind: t.kind, name: cleanValue(t.name).slice(0, 200) || id, guestOS: cleanValue(t.guestOS).slice(0, 120), idStable: t.idStable !== false };
}
function scopeOf(s) {
  if (s == null || s.vcenters == null) return null;
  if (!Array.isArray(s.vcenters) || s.vcenters.length > 1000) throw bad('범위 형식이 아닙니다');
  return new Set(s.vcenters.filter((v) => typeof v === 'string' && VC_ID_RE.test(v)));
}

/**
 * @param {{ diag?: { note: (where: string, e: unknown) => void, view: () => object } | null }} o  diag — 서비스 진단(service/main.js):
 *   뜻밖의 오류(정리 · 다시 판정 실패)를 세고 health 에 연결 · 오류 수를 싣는다(반증 10회차 S10-3 — 정리 실패가 무음이었다). 없으면 세지 않는다(시험).
 */
export function createHandlers({ db, now = () => Date.now(), app = '', startedAt = Date.now(), dbBytes = () => null, diag = null }) {
  const st = {
    getCfg: db.prepare("SELECT v FROM kv WHERE k = 'config'"),
    putCfg: db.prepare("INSERT INTO kv (k, v, at) VALUES ('config', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, at = excluded.at"),
    // v3.79 보안 자료 꾸러미의 수명 표(config 호출 op 'lifecycle') — 지우지 않고 바꾼다(빈 표 = { table: null } · 내장 표로)
    getLife: db.prepare("SELECT v FROM kv WHERE k = 'lifecycle'"),
    // 다시 판정은 범위 밖(gone_at) · 설정 범위 밖 행도 — 범위 알림(clearGone) · 설정 변경만으로 적재 없이 범위 안으로 돌아오고, 대상 상세는 범위 밖 행도 보인다(병합 v3.79)
    okIds: db.prepare("SELECT target_id FROM latest WHERE state = 'ok'"),
    rejudgeUp: db.prepare(`UPDATE latest SET items = ?, score = ?, score_state = ?, pass = ?, fail = ?, na = ?, unread = ?, exception = ?, high_fail = ?
        WHERE target_id = ? AND at = ? AND state = 'ok'`),
    putLife: db.prepare("INSERT INTO kv (k, v, at) VALUES ('lifecycle', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, at = excluded.at"),
    prev: db.prepare('SELECT run_id, score, at, items, state, admin, prev_score, prev_at, prev_fails, prev_items FROM latest WHERE target_id = ?'),
    upLatest: db.prepare(`INSERT INTO latest (target_id, vcenter_id, name, os, kind, guest_os, id_stable, run_id, at, ms, state, reason, admin, score, score_state,
        pass, fail, na, unread, exception, high_fail, items, prev_score, prev_at, prev_fails, ignored, prev_items, gone_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(target_id) DO UPDATE SET vcenter_id = excluded.vcenter_id, name = excluded.name, os = excluded.os, kind = excluded.kind, guest_os = excluded.guest_os,
        id_stable = excluded.id_stable, run_id = excluded.run_id, at = excluded.at, ms = excluded.ms, state = excluded.state, reason = excluded.reason, admin = excluded.admin,
        score = excluded.score, score_state = excluded.score_state, pass = excluded.pass, fail = excluded.fail, na = excluded.na, unread = excluded.unread,
        exception = excluded.exception, high_fail = excluded.high_fail, items = excluded.items, prev_score = excluded.prev_score, prev_at = excluded.prev_at,
        prev_fails = excluded.prev_fails, ignored = excluded.ignored, prev_items = excluded.prev_items, gone_at = NULL`),
    hist: db.prepare('INSERT INTO history (target_id, at, run_id, state, score, pass, fail, high_fail, fails, score_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    idsOfVc: db.prepare('SELECT target_id, gone_at FROM latest WHERE vcenter_id = ?'),
    vcIds: db.prepare('SELECT DISTINCT vcenter_id FROM latest'),
    setGone: db.prepare('UPDATE latest SET gone_at = ? WHERE target_id = ? AND gone_at IS NULL'),
    clearGone: db.prepare('UPDATE latest SET gone_at = NULL WHERE target_id = ? AND gone_at IS NOT NULL'),
    runBegin: db.prepare('INSERT INTO runs (id, started, trigger, actor, planned, skipped, resume_of) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    // 바로 앞 주기 회차(이 회차 밖 · 새것 하나) — 같은 슬롯 한 번 더인지 가린다(S11-1) · 회차의 resume_of · cut(기본 키)
    prevSched: db.prepare("SELECT id, started, cut FROM runs WHERE trigger = 'schedule' AND id <> ? ORDER BY started DESC LIMIT 1"),
    resumeOfRun: db.prepare('SELECT resume_of FROM runs WHERE id = ?'),
    cutOfRun: db.prepare('SELECT cut FROM runs WHERE id = ?'),
    // 회차는 한 번에 하나(포탈 실행기의 가드) — 새 회차가 시작될 때 · 실행기가 '지금 도는 회차' 를 알릴 때(last-schedule runningId) 끝 기록이 없는
    // 다른 회차는 중간에 멈춘 것이다(포탈 재시작 · 업그레이드). 끝 기록을 적는다(closeOpenRuns — 반증 10회차 S10-2: 예전에는 노트만 다음 회차 시작 때 적혔다).
    runOpen: db.prepare('SELECT id, started FROM runs WHERE finished IS NULL AND id <> ?'),
    // 그 회차가 받은 결과 수 · 마지막 결과 시각 — 이력의 시각 색인(idx_hist_at)으로 그 회차 시작 뒤만 본다(집계 함수는 한 문장에 하나)
    runGot: db.prepare('SELECT COUNT(*) AS n FROM history WHERE at >= ? AND run_id = ?'),
    runLastAt: db.prepare('SELECT MAX(at) AS t FROM history WHERE at >= ? AND run_id = ?'),
    runCut: db.prepare('UPDATE runs SET finished = ?, done = ?, note = ?, cut = 1 WHERE id = ? AND finished IS NULL'),
    // 끝 기록은 한 번만(실행기는 pinMode 로 두 번 보낼 수 있다 — 먼저 온 것을 덮지 않는다)
    runEnd: db.prepare('UPDATE runs SET finished = ?, done = ?, note = ?, cut = ? WHERE id = ? AND finished IS NULL'),
    runOne: db.prepare('SELECT * FROM runs WHERE id = ?'),
    runs: db.prepare('SELECT * FROM runs ORDER BY started DESC LIMIT 20'),
    lastSched: db.prepare("SELECT started FROM runs WHERE trigger = 'schedule' ORDER BY started DESC LIMIT 1"),
    // 주기 회차 최근 2개(새것 먼저) — 끊긴 회차를 한 슬롯에 한 번 더 돌지 정한다(config.js scheduleDue · SLOT_RUNS_MAX)
    recentSched: db.prepare("SELECT id, started, finished, cut FROM runs WHERE trigger = 'schedule' ORDER BY started DESC LIMIT 2"),
    latestGoneAll: db.prepare('SELECT * FROM latest WHERE gone_at IS NOT NULL'),
    liveOfVc: db.prepare('SELECT * FROM latest WHERE gone_at IS NULL AND vcenter_id = ?'),
    // 범위 안 행의 id 만(항목 JSON 없이 — idx_latest_gone 이 덮는다) — health 의 점검한 대상 수
    liveIds: db.prepare('SELECT target_id, vcenter_id FROM latest WHERE gone_at IS NULL'),
    // 범위 안 행만(dbg1 f1-3 — 범위 밖 행이 쌓여도 조회가 그 항목 JSON 을 읽지 않게 · idx_latest_gone) · 범위 밖은 이름 없이 수만 센다
    latestLive: db.prepare('SELECT * FROM latest WHERE gone_at IS NULL'),
    goneIds: db.prepare('SELECT target_id, vcenter_id FROM latest WHERE gone_at IS NOT NULL'),
    osOf: db.prepare('SELECT os FROM latest WHERE target_id = ?'),
    getKv: db.prepare('SELECT v FROM kv WHERE k = ?'),
    putKv: db.prepare('INSERT INTO kv (k, v, at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, at = excluded.at'),
    latestOne: db.prepare('SELECT * FROM latest WHERE target_id = ?'),
    histOf: db.prepare('SELECT at, run_id, state, score, pass, fail, high_fail, score_state FROM history WHERE target_id = ? ORDER BY at DESC LIMIT 12'),
    // 집계 함수는 한 문장에 하나(루트 CLAUDE.md 성능 규칙 — MIN · MAX 단독은 색인 한 번).
    lastAt: db.prepare('SELECT MAX(at) AS last FROM latest'),
  };
  let lastIngestAt = null;
  let ingestTick = 0;
  /*
   * 조회 캐시(반증 4ⓒ — 6천 대면 현황 · 항목별 한 번에 70ms 안팎 · 뷰어가 잇달아 부르면 health 가 시한을 넘겨 감시가 자식을 끝냈다).
   * 세대(gen)가 바뀌면(결과 · 회차 · 설정 · 범위 알림) 버린다 · 예외 만료처럼 시각만으로 바뀌는 것은 MEMO_MS 로 따라간다.
   */
  const MEMO_MS = 10_000;
  let gen = 0;
  const memo = new Map();
  const bump = () => { gen += 1; memo.clear(); };
  const memoized = (key, fn) => {
    const t = now(); const m = memo.get(key);
    if (m && m.gen === gen && t - m.at >= 0 && t - m.at < MEMO_MS) return m.v;
    const v = fn();
    if (memo.size > 200) memo.clear();
    memo.set(key, { v, gen, at: t });
    return v;
  };

  const loadCfg = () => { const r = st.getCfg.get(); let d = null; try { d = r ? JSON.parse(r.v) : null; } catch { d = null; } return normalizeConfig(d); };
  const inScope = (scope) => (r) => !scope || scope.has(r.vcenter_id);
  /** 범위 안(gone_at 없음) 행 — 집계 · 항목별 · 기본 목록. */
  const rowsLive = (scope) => st.latestLive.all().filter(inScope(scope));
  /*
   * 범위 밖 · 뺀 대상 목록 거르기 — 범위 안 행 전부를 읽지 않는다(반증 R7: 모든 행을 읽어 범위 밖 3만에서 488ms).
   *  · 'gone'    : DB 범위 밖 행 **전부**(gone_at — SQL · 항목 JSON 째) + 설정이 범위를 좁힌 vCenter(끔 · 고른 대상만)의 범위 안 행(vCenter 로 SQL).
   *                고른 대상 · 뺀 대상 판정은 부르는 쪽(eff). 남긴 것(반증 2회차 T1): 범위 밖 행이 많으면 여전히 무겁다 — 3만 행에서 약 0.4초(373ms ·
   *                쪽 · 검색어마다 캐시 밖). 관리자 판본 전용 · 드문 조회라 남겼다. 고친다면 정렬 · 쪽에 필요한 칸만 먼저 읽고 그 쪽의 행만 전체를 읽는다.
   *  · 'excluded': 설정의 뺀 대상 id 로 한 행씩(기본 키 · 최대 LIMITS.exclusions).
   * 어느 쪽이든 부르는 쪽이 eff 로 같은 판정(gone · excluded)을 다시 걸러 — 결과는 모든 행을 읽고 거르는 것과 같다(시험이 무작위로 대조).
   * 붙이기는 pushAll(범위 안 행은 인벤토리 규모 — 펼쳐 넣으면 인자 수 상한에서 던진다 · audit2603a 스윕).
   */
  function rowsFor(stateF, scope, c) {
    if (stateF === 'gone') {
      const out = st.latestGoneAll.all();
      for (const [vc, row] of Object.entries(c.cfg.vcenters)) if (row && row.mode !== 'all') pushAll(out, st.liveOfVc.all(vc));
      return out.filter(inScope(scope));
    }
    const out = [];
    for (const id of c.excl) { const r = st.latestOne.get(id); if (r) out.push(r); }
    return out.filter(inScope(scope));
  }
  /*
   * v3.79 꾸러미 수명 표 — 저장된 값도 읽을 때 다시 검사한다(손으로 고친 DB · 옛 판 형식이 판정에 들어가지 않게 — 틀리면 내장 표).
   * 판정(ingest)마다 DB 를 읽지 않게 기억한다 — 바꾸는 길은 config op 'lifecycle' 하나라 그때 갈아 끼운다.
   */
  const loadLife = () => {
    const r = st.getLife.get(); let d = null;
    try { d = r ? JSON.parse(r.v) : null; } catch { d = null; }
    if (!d || d.table == null) return null;
    const n = normLifecycleTable(d.table, d.meta);
    return n.ok ? n : null;
  };
  let life = loadLife();

  /*
   * ── 수명 항목 다시 판정(v3.79 점검 A5-02 · 사용자 결정 2026-12-12 '수명 항목 매일 다시 판정') ───────────────────────────
   * 저장된 수명 항목(L-PT-02 · W-PT-02)에 읽은 칸(f)이 있으면 지금 표 · **지금 시각**으로 다시 판정하고 요약 칸을 고친다(judge.js rejudgeLifecycle — 판정 코어 하나).
   * 언제: ① 수명 표가 바뀔 때 ② 서비스가 뜰 때 ③ 마지막 다시 판정 뒤 하루(maybeDailyRejudge — main.js 가 10분마다 묻는다). 대상에 접속하지 않는다(저장된 칸으로).
   * 기준 시각은 한 차례에 하나(passNow — 그 차례를 시작한 시각) — 예전에는 행의 수집 시각이었다(반증 10회차 남긴 것 2: 주기 점검이 꺼져 있으면 '지난 종료일 + 통과' 가 무기한 남았다).
   * 단 **행의 수집 시각보다 이른 기준으로는 판정하지 않는다**(max(passNow, 수집 시각) — 반증 11회차 S11-2: 차례가 도는 사이(첫 조각은 다음 틱 · 3만 행이면 약 2초)
   * 들어온 더 새 수집 결과를 차례 시작 시각으로 다시 판정해 방금 '지남(실패)' 으로 들어온 결과를 '통과' 로 되돌렸다 · 시계가 뒤로 간 채 뜬 기동 차례도 같았다).
   * 그 행은 적재 때 자기 수집 시각 · 지금 표로 판정됐으므로 다시 판정해도 같아 쓰지 않는다 — 화면의 판정 기준 시각(lifeBasisOf = max(수집 시각, 차례 시각))과도 같다.
   * 끝난 차례의 기준 시각은 kv(LIFE_KV)에 남긴다 — 조회가 항목마다 '판정 기준 시각'(lifeBasisAt = max(수집 시각, 그 시각))을 싣는다(화면이 '점검 시각 기준' 을 밝힌다).
   * 90일 패치 항목(L-PT-01 · W-PT-01)은 대상 시계가 필요해 다시 판정하지 않는다. 기록(history) · 지난 판정(prev_*)은 고치지 않는다 · 읽은 칸이 없는 옛 저장분은 다음 점검 때.
   * 시간 조각(REJUDGE_SLICE_MS — 커밋 포함 · 행 상한)마다 트랜잭션 하나 + setImmediate 양보 — 6천 대여도 health 가 막히지 않게. 조각 안에서 행을 새로 읽고 바로 쓰므로(동기)
   * 그 사이 들어온 수집 결과를 덮지 않는다(at 도 대조). 결과 · 읽은 값 · 표 근거가 같은 행은 쓰지 않는다(쓰기 증폭 없음). 새 표가 오면 도는 일을 버리고 처음부터(세대).
   */
  const LIFE_KV = 'lifeRejudgedAt';
  const kvInt = (k) => { let v = null; try { v = Number(st.getKv.get(k)?.v); } catch { v = null; } return Number.isSafeInteger(v) && v > 0 ? v : null; };
  let lifeBasisAt = kvInt(LIFE_KV);
  const rejudge = { state: 'idle', gen: 0, total: 0, done: 0, changed: 0, at: null, error: null, kind: null };
  function scheduleRejudge(kind = 'table') {
    const g = ++rejudge.gen;
    const passNow = now();
    let ids;
    try { ids = st.okIds.all().map((r) => r.target_id); } catch (e) { Object.assign(rejudge, { state: 'failed', error: String(e?.code || 'error').slice(0, 40) }); diag?.note('rejudge', e); return; }
    Object.assign(rejudge, { state: ids.length ? 'running' : 'idle', total: ids.length, done: 0, changed: 0, at: passNow, error: null, kind });
    const finish = () => {
      rejudge.state = 'idle';
      try { st.putKv.run(LIFE_KV, String(passNow), passNow); lifeBasisAt = passNow; bump(); } catch (e) { diag?.note('rejudge', e); }
    };
    if (!ids.length) { finish(); return; }
    let i = 0; let commitMs = REJUDGE_SLICE_MS / 2;   // 첫 조각은 커밋 시간을 모른다 — 예산의 절반으로 어림하고 재서 고친다
    const step = () => {
      if (g !== rejudge.gen) return;   // 더 새 표가 왔다 — 그쪽이 처음부터 돈다
      const t0 = performance.now();
      const budget = Math.max(REJUDGE_MIN_WORK_MS, REJUDGE_SLICE_MS - commitMs);
      let wrote = 0; let n = 0;
      try {
        db.exec('BEGIN');
        try {
          while (i < ids.length && n < REJUDGE_MAX_ROWS && performance.now() - t0 < budget) {
            const r = st.latestOne.get(ids[i]); i += 1; n += 1;
            if (!r || r.state !== 'ok') continue;
            const res = rejudgeLifecycle(toRaw(r.items), { now: Number.isSafeInteger(r.at) && r.at > passNow ? r.at : passNow, lifecycle: life });
            if (!res.changed) continue;
            const sum = summarize(res.items, { admin: r.admin == null ? null : !!r.admin });
            wrote += Number(st.rejudgeUp.run(JSON.stringify(res.items.map(storeItem)), sum.score ?? null, sum.scoreState, sum.pass, sum.fail, sum.na, sum.unread, sum.exception, sum.highFail, r.target_id, r.at).changes || 0);
          }
          const c0 = performance.now();
          db.exec('COMMIT');
          commitMs = wrote ? performance.now() - c0 : 0;   // 쓴 것이 없으면 커밋에 드는 일(WAL 쓰기 · 체크포인트)도 없다
        } catch (e) { try { db.exec('ROLLBACK'); } catch { /* 이미 끝남 */ } throw e; }
      } catch (e) {
        Object.assign(rejudge, { state: 'failed', error: String(e?.code || 'error').slice(0, 40) });
        diag?.note('rejudge', e);
        return;
      }
      rejudge.done = i; rejudge.changed += wrote;
      if (wrote) bump();
      if (i < ids.length) setImmediate(step);
      else finish();
    };
    setImmediate(step);
  }
  /** 하루 한 번(마지막으로 끝난 다시 판정 뒤 LIFE_REJUDGE_MS) — 도는 중이면 두고 · 시계가 거꾸로 갔으면 다시. 시작했으면 true. */
  function maybeDailyRejudge() {
    if (rejudge.state === 'running') return false;
    const t = now();
    if (lifeBasisAt != null && t >= lifeBasisAt && t - lifeBasisAt < LIFE_REJUDGE_MS) return false;
    scheduleRejudge('daily');
    return true;
  }
  /** 항목의 수명 판정 기준 시각 — 다시 판정할 수 있는 항목이면 max(수집 시각, 마지막 다시 판정 시각) · 아니면 수집 시각. 수명 항목이 아니면 null. */
  const lifeBasisOf = (it, rowAt) => {
    if (!Object.hasOwn(LIFE_CHECKS, it.id)) return null;
    return lifeRejudgable(it) && lifeBasisAt != null ? Math.max(rowAt, lifeBasisAt) : rowAt;
  };


  /*
   * ── 조회 때의 판정(5축 점검 1-1 · 1-7 · 1-8 · 1-9) ──────────────────────────────────────────────
   * 저장은 **원래 결과**(예외를 얹기 전)다. 조회마다 지금 설정의 예외를 지금 시각으로 얹는다(judge.js applyExceptions — 코어 하나).
   * 예외가 없는 대상은 저장된 요약 칸을 그대로 쓰고(대부분), 예외가 걸린 대상만 항목을 풀어 다시 센다.
   * 뺀 대상(설정 exclusions — 기한이 지나도 계속 뺌) · 점검 범위 밖(gone_at — 인벤토리에 없음 · 끈 · 위임 vCenter)은 집계에 넣지 않고 따로 센다.
   */
  const toRaw = (json) => parseItems(json).map((it) => ({ id: it.id, result: it.u || it.r, observed: it.o ?? null, ...(it.why ? { reason: it.why } : {}),
    ...(isPlain(it.f) ? { fields: it.f } : {}), ...(Object.hasOwn(it, 'ls') || Object.hasOwn(it, 'lh') ? { life: { src: it.ls ?? null, hash: it.lh ?? null } } : {}) }));
  function viewCtx() {
    const cfg = loadCfg();
    const ex = new Map();
    for (const e of cfg.exceptions) { if (!ex.has(e.targetId)) ex.set(e.targetId, new Map()); ex.get(e.targetId).set(e.checkId, { until: e.until, reason: e.reason }); }
    // 설정이 정한 범위(끈 vCenter · 고른 대상만에서 고르지 않은 대상)도 조회 때 지금 설정으로(dbg1 f8) — DB 의 gone_at 은 건드리지 않는다
    return { cfg, ex, excl: new Set(cfg.exclusions.map((x) => x.targetId)), outOf: configScopeOf(cfg), now: now() };
  }
  /** 행 하나의 지금 판정 — 요약 칸 · 지난 판정 대비를 예외를 얹어 다시 낸다. */
  function eff(r, c) {
    const exm = c.ex.get(r.target_id);
    const why = Number.isSafeInteger(r.gone_at) ? 'inventory' : c.outOf(r.vcenter_id, r.target_id);
    const out = { ...r, excluded: c.excl.has(r.target_id), gone: !!why, gone_reason: why || null };
    // 'none'(판정 0건)으로 저장된 옛 행도 지금 규칙으로 다시 센다(dbg1 f1-8 — 해당 항목이 있는데 판정 0건이면 '판정 부족')
    if (r.state === 'ok' && (exm || r.exception > 0 || r.score_state === 'none')) {
      const s = summarize(itemsOf(r, c), { admin: r.admin == null ? null : !!r.admin });
      Object.assign(out, { score: s.score, score_state: s.scoreState, pass: s.pass, fail: s.fail, na: s.na, unread: s.unread, exception: s.exception, high_fail: s.highFail });
    }
    // 지난 점수는 **저장된 지난 점수가 있을 때만** 예외를 얹어 다시 센다 · 없으면 null 그대로(dbg1 a2 · 반증 R2).
    // 이번 회차의 관리자 여부로 다시 세면 관리자 아님이던 지난 회차에 점수가 생겼다. 예외는 원래 결과가 통과 · 실패인 항목에만 얹히고
    // 판정 비율에서 판정으로 세므로(judge.js summarize) 판정 부족 · 관리자 아님 · 판정 없음을 점수로 바꾸지 못한다 — 저장된 지난 점수가
    // 없던 회차는 예외를 얹어도 점수가 없다. 그래서 그 회차의 관리자 여부를 따로 적어 둘 필요가 없다(칸을 두면 옛 판으로 내려 깔았다
    // 다시 올릴 때 낡은 값이 남아 같은 증상이 났다). 저장된 지난 점수가 있으면 그 회차는 관리자 아님이 아니었다(admin 모름으로 셈).
    if (exm && r.prev_items && r.prev_items !== '[]' && Number.isSafeInteger(r.prev_score)) {
      const ps = summarize(prevItemsOf(r, c), { admin: null });
      out.prev_score = ps.scoreState === 'ok' ? ps.score : null;
    }
    return out;
  }
  /*
   * 지금 판정 · 지난 판정의 항목에 지금 예외를 얹는 곳은 이 둘뿐(판정 코어 하나 — 반증 11회차 S11-1 결정 때 모음: 현황 · 항목별 · 항목 상세 · 대상 상세 ·
   * 못 읽은 대상의 지난 판정이 같은 함수). 지난 판정 자체(prev_*)는 적재 때 prevBasisOf 하나가 정한다.
   */
  const itemsOf = (r, c) => applyExceptions(toRaw(r.items), c.ex.get(r.target_id), c.now);
  const prevItemsOf = (r, c) => applyExceptions(toRaw(r.prev_items), c.ex.get(r.target_id), c.now);
  /** 지난 판정의 항목별 결과(예외를 같은 기준으로 얹어) — '새로 실패' 는 지난번 **통과** 였던 항목만(5축 1-9). */
  const prevResOf = (r, c) => new Map(prevItemsOf(r, c).map((i) => [i.id, i.result]));
  const counted = (r) => !r.excluded && !r.gone;

  /*
   * 점검한 대상 수(health.latestCount — 화면 '보안 서비스' 탭의 '점검한 대상 N대') — 현황 totals.targets(범위 없음)와 **같은 뜻**:
   * DB 범위 안(gone_at 없음) · 설정 범위 안(끈 vCenter · 고르지 않은 대상 아님) · 뺀 대상 아님. 전 법인 수라 범위 계정에는 라우트가 가린다.
   * (반증 R8: 주석은 '범위 안만' 인데 설정으로 범위 밖인 대상 · 뺀 대상까지 셌다.) id 두 칸만 읽고(항목 JSON 없음) 조회 캐시를 쓴다.
   */
  const targetCount = () => memoized('health-count', () => {
    const c = viewCtx();
    let n = 0;
    for (const r of st.liveIds.all()) if (!c.excl.has(r.target_id) && !c.outOf(r.vcenter_id, r.target_id)) n += 1;
    return n;
  });
  function health() {
    const la = st.lastAt.get();
    let bytes = null;
    try { bytes = dbBytes(); } catch { bytes = null; }
    const cfg = loadCfg();
    const lr = st.runs.all()[0] || null;
    return { app, pid: process.pid, startedAt, uptimeMs: now() - startedAt, latestCount: targetCount(), lastIngestAt: lastIngestAt ?? intOrNull(la?.last), dbBytes: Number.isSafeInteger(bytes) ? bytes : null,
      historyDays: HISTORY_KEEP_DAYS, configRev: cfg.rev, enabled: cfg.enabled, lastRun: lr ? runView(lr) : null, lifecycle: lifecycleSourceOf(life),
      // 다시 판정의 상태만(수 · 진행률은 싣지 않는다 — 전 법인 대상 수라 범위 계정 화면(routes forViewer)에 새면 안 된다)
      lifecycleRejudge: { state: rejudge.state, at: rejudge.at, error: rejudge.error },
      // 수명 항목의 마지막 다시 판정 기준 시각(사용자 결정 2026-12-12 — 화면 '점검 시각 기준' 의 근거) · 없으면 null
      lifecycleBasisAt: lifeBasisAt,
      // 연결 · 뜻밖의 오류 수(반증 10회차 S10-1 · S10-3) — 운영 단서라 관리자 판본만(routes forViewer 가 pid 와 같이 가린다)
      ...(diag ? diag.view() : {}) };
  }
  function runView(r) {
    let skipped = {}; try { skipped = JSON.parse(r.skipped); } catch { skipped = {}; }
    return { id: r.id, started: r.started, finished: r.finished ?? null, trigger: r.trigger, actor: r.actor, planned: r.planned, done: r.done, skipped, note: r.note, cut: !!r.cut, resumeOf: r.resume_of ?? null };
  }
  /** 트랜잭션 하나로(대량 · 여러 행 쓰기 — 루트 CLAUDE.md). */
  const tx = (fn) => {
    db.exec('BEGIN');
    try { const v = fn(); db.exec('COMMIT'); return v; } catch (e) { try { db.exec('ROLLBACK'); } catch { /* 이미 끝남 */ } throw e; }
  };
  /**
   * 끝 기록이 없는 다른 회차(exceptId 밖)를 끊김으로 닫는다 — 트랜잭션 **안에서** 부른다. minAgeMs 보다 갓 시작한 회차는 두지 않는다(늦게 닿은 확인).
   * @returns {number} 닫은 수
   */
  function closeOpenRunsIn(exceptId, minAgeMs = 0) {
    const t = now();
    let n = 0;
    for (const r of st.runOpen.all(String(exceptId ?? ''))) {
      if (minAgeMs > 0 && t - r.started < minAgeMs) continue;
      const got = Number(st.runGot.get(r.started, r.id)?.n) || 0;
      const lastAt = intOrNull(st.runLastAt.get(r.started, r.id)?.t);
      n += Number(st.runCut.run(lastAt ?? r.started, got, CUT_NOTE, r.id).changes || 0);
    }
    return n;
  }

  /*
   * 회차 → 잇는 끊긴 회차(resume_of) — 적재마다 기본 키를 읽지 않게 기억한다(회차 시작 때 넣고 · 다시 뜬 서비스는 처음 적재 때 한 번 읽음 · 작게).
   */
  const resumeMemo = new Map();
  const resumeOfRun = (runId) => {
    if (resumeMemo.has(runId)) return resumeMemo.get(runId);
    let v = null;
    try { v = st.resumeOfRun.get(runId)?.resume_of ?? null; } catch { v = null; }
    if (resumeMemo.size > 64) resumeMemo.clear();
    resumeMemo.set(runId, typeof v === 'string' && v ? v : null);
    return resumeMemo.get(runId);
  };
  /**
   * '지난 판정'(지난 점검 대비 · 새로 실패 · 못 읽은 대상의 알려진 실패가 견주는 기준) — **판정 코어 하나**(적재만 정하고 저장 · 조회는 저장된 prev_* 를 읽는다:
   * 전체 현황 delta · 항목별 · 항목 상세 · 대상 상세가 같은 기준).
   *  · 직전 결과가 판정됐으면(ok) 그것 — 못 읽은 회차가 끼면 그 회차가 들고 있던 지난 판정을 잇는다(비교 기준이 사라지지 않게).
   *  · 직전 결과가 **이 회차가 잇는 끊긴 회차(skipRunId — 같은 슬롯 한 번 더)의 것**이면 그 결과도 건너뛰고 그 결과가 들고 있던 지난 판정을 잇는다
   *    (반증 11회차 S11-1 · 사용자 결정: 끊긴 회차가 이미 점검한 대상의 '새로 실패 · 지난 대비' 가 20분 전 자기 결과와 견주어 0 이 되던 것).
   *    끊긴 회차의 결과 자체(최신 판정 · 이력)는 그대로 둔다 — 한 번 더가 닿지 못한 대상은 그 결과가 최신이고, 다음 주 회차는 그것과 견준다.
   * 수동 회차 · 다음 주 회차는 건너뛰지 않는다(사람이 다시 돌린 것 · 끊긴 회차의 대상 결과도 그 대상의 온전한 판정이다).
   * @returns {{ score: number|null, at: number|null, fails: string, items: string }}
   */
  function prevBasisOf(prev, skipRunId = null) {
    if (!prev) return { score: null, at: null, fails: '', items: '[]' };
    if (prev.state === 'ok' && !(skipRunId != null && prev.run_id === skipRunId)) {
      // 저장 모양은 이번 결과와 같은 함수(storeItem) — 수명 항목의 읽은 칸(f) · 표 근거(ls · lh)도 함께 옮긴다(병합 v3.79 — 지난 판정은 다시 판정하지 않는다)
      return { score: prev.score ?? null, at: prev.at ?? null, fails: storedFailsOf(parseItems(prev.items)), items: JSON.stringify(toRaw(prev.items).map(storeItem)) };
    }
    return { score: prev.prev_score ?? null, at: prev.prev_at ?? null, fails: prev.prev_fails || '', items: prev.prev_items || '[]' };
  }

  function run(a) {
    const id = String(a.id ?? '');
    if (!RUN_ID_RE.test(id)) throw bad('회차 id 형식이 아닙니다');
    if (a.phase === 'begin') {
      if (!TRIGGERS.includes(a.trigger)) throw bad('회차 종류가 틀렸습니다');
      const planned = Number.isSafeInteger(a.planned) && a.planned >= 0 ? a.planned : 0;
      const skipped = a.skipped && typeof a.skipped === 'object' ? Object.fromEntries(Object.entries(a.skipped).filter(([k, v]) => /^[a-zA-Z]{1,24}$/.test(k) && Number.isSafeInteger(v)).slice(0, 20)) : {};
      let resumeOf = null;
      tx(() => {
        closeOpenRunsIn(id);
        const t = now();
        // 같은 슬롯 한 번 더(S11-1) — 주기 회차만 · 바로 앞 주기 회차가 끊겼고(위에서 닫힌 것 포함) 그 시작이 RESUME_WINDOW_MS 안
        if (a.trigger === 'schedule') {
          const p = st.prevSched.get(id);
          if (p && Number(p.cut) === 1 && Number.isSafeInteger(p.started) && t - p.started >= 0 && t - p.started <= RESUME_WINDOW_MS) resumeOf = p.id;
        }
        st.runBegin.run(id, t, a.trigger, cleanValue(a.actor).slice(0, 80), planned, JSON.stringify(skipped), resumeOf);
      });
      resumeMemo.set(id, resumeOf);
      bump();
      return { ok: true };
    }
    if (a.phase === 'end') {
      // halted — 실행기가 회차를 멈췄다고 알림(응답 없음 · 길 바뀜 — 선택 칸): 끊긴 회차로 세어 주기 확인이 그 슬롯을 한 번 더 돌 수 있게
      st.runEnd.run(now(), Number.isSafeInteger(a.done) ? a.done : 0, cleanTextMax(a.note, RUN_NOTE_MAX), a.halted === true ? 1 : 0, id);
      bump();
      const r = st.runOne.get(id);
      return r ? runView(r) : null;
    }
    if (a.phase === 'last-schedule') {
      // runningId(계약 C2) — 실행기가 지금 도는 회차 id(없으면 null). 오면 끝 기록이 없는 다른 회차를 끊김으로 닫는다(포탈 재시작 · 업그레이드로 끊긴 회차).
      // 칸이 없으면(화면의 다음 예정 보기 · 옛 실행기) 닫지 않는다.
      let closed = 0;
      if (Object.hasOwn(a, 'runningId')) {
        const rid = a.runningId;
        if (rid !== null && !(typeof rid === 'string' && RUN_ID_RE.test(rid))) throw bad('도는 회차 id 형식이 아닙니다');
        closed = tx(() => closeOpenRunsIn(rid ?? '', CUT_MIN_AGE_MS));
        if (closed) bump();
      }
      const recent = st.recentSched.all().map((r) => ({ id: r.id, started: r.started, finished: r.finished ?? null, cut: !!r.cut }));
      return { started: intOrNull(st.lastSched.get()?.started), recent, closed };
    }
    if (a.phase === 'present') return present(a);
    throw bad('회차 단계가 틀렸습니다');
  }

  /**
   * 점검 범위 표시(5축 1-7) — 지우지 않는다(지우기 호출 없음). 포탈이 회차 끝에 알린다:
   *  · { vcenterId, ids } — 그 vCenter 를 지금 직접 점검하며 인벤토리가 온전할 때의 대상 전부. 그 vCenter 의 행 중 목록에 없는 것은 '범위 밖'(gone_at), 있으면 푼다.
   *    끈 · 위임된 vCenter 는 ids 가 빈 목록(전부 범위 밖). 수집이 실패 · 오래된 vCenter 는 포탈이 보내지 않는다(모르는 것을 지우지 않게).
   *  · { known } — 등록부에 있는 vCenter 전부. 그 밖 vCenter 의 행은 범위 밖(등록부에서 지운 vCenter).
   * 다시 점검 결과가 들어오면(ingest) 범위 밖 표시는 풀린다.
   */
  const presentHold = new Map();   // `${회차 id}\u0000${vCenter id}` → { ids: Set, at }
  function present(a) {
    const at = now();
    let marked = 0; let cleared = 0;
    // 시한이 지난 조각 버리기(보류에는 시한 — 마지막 조각이 오지 않은 것) · 시계가 거꾸로 가면 그것도 버린다
    for (const [k, v] of presentHold) if (at - v.at > PRESENT_HOLD_MS || at < v.at) presentHold.delete(k);
    let chunkIds = null;
    if (!Array.isArray(a.known)) {
      const vc0 = String(a.vcenterId ?? '');
      if (!VC_ID_RE.test(vc0)) throw bad('vCenter id 형식이 아닙니다');
      if (!Array.isArray(a.ids) || a.ids.length > LIMITS.selected || !a.ids.every((x) => typeof x === 'string' && TARGET_ID_RE.test(x))) throw bad('대상 목록 형식이 아닙니다');
      const key = `${String(a.id)}\u0000${vc0}`;
      if (a.part != null && !(Number.isSafeInteger(a.part) && a.part >= 0)) throw bad('조각 번호 형식이 아닙니다');
      const part = a.part ?? null;
      let h = presentHold.get(key) || null;
      // 조각 번호가 있으면 차례 대조 — 첫 조각(0)이 오면 앞의 남은 보류를 버리고 새로 · 앞 조각을 잃었으면 이 vCenter 는 이번에 표시하지 않는다
      if (part === 0 && h) { presentHold.delete(key); h = null; }
      const lost = part != null && part !== (h ? h.next : 0);
      if (lost) { presentHold.delete(key); return { marked: 0, cleared: 0, incomplete: true }; }
      if (a.more === true) {
        if (!h) {
          if (presentHold.size >= PRESENT_KEYS_MAX) throw bad('범위 알림 조각이 너무 많습니다(마지막 조각이 오지 않은 것이 쌓임)');
          h = { ids: new Set(), at, next: 0 };
          presentHold.set(key, h);
        }
        for (const x of a.ids) h.ids.add(x);
        h.at = at; h.next += 1;
        if (h.ids.size > PRESENT_IDS_MAX) { presentHold.delete(key); throw bad(`범위 알림의 대상이 너무 많습니다(${PRESENT_IDS_MAX}대 초과)`); }
        return { marked: 0, cleared: 0, held: h.ids.size };
      }
      presentHold.delete(key);
      chunkIds = h ? h.ids : new Set();
      for (const x of a.ids) chunkIds.add(x);
      if (chunkIds.size > PRESENT_IDS_MAX) throw bad(`범위 알림의 대상이 너무 많습니다(${PRESENT_IDS_MAX}대 초과)`);
    }
    db.exec('BEGIN');
    try {
      if (Array.isArray(a.known)) {
        if (a.known.length > LIMITS.vcenters * 5 || !a.known.every((v) => typeof v === 'string' && VC_ID_RE.test(v))) throw bad('vCenter 목록 형식이 아닙니다');
        const known = new Set(a.known);
        for (const { vcenter_id: vc } of st.vcIds.all()) {
          if (known.has(vc)) continue;
          for (const r of st.idsOfVc.all(vc)) if (r.gone_at == null) { st.setGone.run(at, r.target_id); marked += 1; }
        }
      } else {
        const vc = String(a.vcenterId ?? '');
        const ids = chunkIds;
        for (const r of st.idsOfVc.all(vc)) {
          if (ids.has(r.target_id)) { if (r.gone_at != null) { st.clearGone.run(r.target_id); cleared += 1; } }
          else if (r.gone_at == null) { st.setGone.run(at, r.target_id); marked += 1; }
        }
      }
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch { /* 이미 끝남 */ } throw e; }
    if (marked || cleared) bump();
    return { marked, cleared };
  }

  function ingest(a) {
    const t = validTarget(a.target);
    const runId = String(a.runId ?? '');
    if (!RUN_ID_RE.test(runId)) throw bad('회차 id 형식이 아닙니다');
    const at = now();
    const prev = st.prev.get(t.id) || null;
    const ms = Number.isSafeInteger(a.output?.ms) && a.output.ms >= 0 ? a.output.ms : null;
    let state = 'unread'; let reason = ''; let admin = null; let items = []; let sum = null; let ignored = 0;
    if (a.failure) {
      reason = textOf(FAILURE_TEXT, a.failure.code, FAILURE_TEXT.error);
    } else {
      if (!NONCE_RE.test(String(a.nonce ?? ''))) throw bad('회차 표지 형식이 아닙니다');
      const p = parseOutput(String(a.output?.stdout ?? ''), { os: t.os, nonce: a.nonce });
      ignored = p.ignored;
      if (!p.ok) {
        if (p.reason === 'busy') { state = 'busy'; reason = '점검이 이미 돌고 있음(겹치지 않게 건너뜀)'; }
        else if (p.reason === 'no-header') {
          // 머리 줄이 없다 — 오류 출력으로 이유를 가르되, 오류 출력이 비었는데 표준 출력에 글이 있으면 '출력 없음' 이 아니다(dbg1 f1-11)
          const cls = classifyNoOutput(a.output?.stderr);
          const hasOut = /\S/.test(String(a.output?.stdout ?? '').slice(0, 64_000).replace(/\uFEFF/g, ''));
          reason = cls === 'empty' && hasOut ? PARSE_TEXT['no-header'] : textOf(PARSE_TEXT, cls, PARSE_TEXT.unknown);
        } else reason = textOf(PARSE_TEXT, p.reason, PARSE_TEXT.unknown);
      } else {
        admin = runAsAdmin(p.header);
        items = judgeTarget(p, { os: t.os, now: at, lifecycle: life });   // 원래 결과 — 예외는 조회 때 얹는다(5축 1-1) · v3.79 꾸러미 수명 표가 있으면 먼저
        sum = summarize(items, { admin });
        state = 'ok';
        if (!p.end) reason = p.truncated ? '출력이 길어 잘림(일부 항목 못 읽음)' : '출력이 중간에 끊김(일부 항목 못 읽음)';
      }
    }
    // '지난 점검 대비' 는 지난 **판정된** 회차와 견준다 — 못 읽은 회차 · 이 회차가 잇는 끊긴 회차(같은 슬롯 한 번 더)가 끼어도 비교 기준이 사라지지 않게(prevBasisOf 하나)
    // 지난 판정의 항목(원래 결과) — '새로 실패' · 예외를 얹은 지난 점수 · 못 읽은 대상의 지난 판정(5축 1-8)에 쓴다
    const basis = prevBasisOf(prev, prev ? resumeOfRun(runId) : null);
    const prevScore = basis.score; const prevAt = basis.at; const prevFails = basis.fails; const prevItems = basis.items;
    const itemsJson = JSON.stringify(items.map(storeItem));
    db.exec('BEGIN');
    try {
      st.upLatest.run(t.id, t.vcenterId, t.name, t.os, t.kind, t.guestOS, t.idStable ? 1 : 0, runId, at, ms, state, reason, admin == null ? null : (admin ? 1 : 0),
        sum?.score ?? null, sum?.scoreState ?? 'none', sum?.pass ?? null, sum?.fail ?? null, sum?.na ?? null, sum?.unread ?? null, sum?.exception ?? null, sum?.highFail ?? null,
        itemsJson, prevScore, prevAt, prevFails, ignored, prevItems);
      st.hist.run(t.id, at, runId, state, sum?.score ?? null, sum?.pass ?? null, sum?.fail ?? null, sum?.highFail ?? null, failsOf(items), sum?.scoreState ?? '');
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch { /* 이미 끝남 */ } throw e; }
    lastIngestAt = at;
    bump();
    maybePrune(at);
    return { state, reason, score: sum?.score ?? null, scoreState: sum?.scoreState ?? 'none', highFail: sum?.highFail ?? 0 };
  }

  /*
   * 정리(dbg1 a13 · f1-4 · f1-3): 적재 횟수 스로틀은 프로세스 안 수라 다시 시작이 잦은(업그레이드마다 스스로 끝난다) 작은 설치본에서는 돌지 않았다.
   * 마지막 정리 시각을 DB(kv)에 남기고, '적재 500건마다' 에 더해 '마지막 정리 뒤 하루 · 뜬 지 10분' 이면 정리한다(기동 첫 틱에는 돌지 않는다).
   * 한 번에 조각(5000행)씩 — 다 지우지 못했으면 정리 시각을 남기지 않아 다음 적재가 이어 지운다.
   */
  let prunedAt;   // undefined = 아직 DB 에서 읽지 않음
  function maybePrune(at) {
    const byTick = (++ingestTick % PRUNE_EVERY_INGESTS) === 0;
    let byTime = false;
    if (!byTick && at - startedAt >= PRUNE_MIN_UPTIME_MS) {
      if (prunedAt === undefined) { const v = Number(st.getKv.get(PRUNE_KV)?.v); prunedAt = Number.isSafeInteger(v) && v > 0 ? v : null; }
      byTime = prunedAt == null || at - prunedAt >= DAY_MS || prunedAt > at;
    }
    if (!byTick && !byTime) return;
    try {
      const limit = 5000;
      const nh = pruneHistory(db, at, { limit });
      const ng = pruneGone(db, at, { limit });
      if (ng) bump();
      if (nh < limit && ng < limit) { st.putKv.run(PRUNE_KV, String(at), at); prunedAt = at; }
    } catch (e) { diag?.note('prune', e); /* 다음 차례에 다시 — 무음으로 두지 않는다(반증 10회차 S10-3 · health.errors) */ }
  }

  /* ── 조회 ───────────────────────────────────────────────────────────────────────── */
  function overview(scope) {
    const c = viewCtx();
    const all = rowsLive(scope).map((r) => eff(r, c));
    const by = new Map();
    // 읽은 대상(ok)은 점수 · 판정 부족 · 관리자 아님 · 점수 없음 넷 중 하나로만 센다 — ok = scored + insufficient + noAdmin + noScore(반증 R3 · 시험이 등식을 본다)
    const tot = { targets: 0, ok: 0, unread: 0, busy: 0, scored: 0, insufficient: 0, noAdmin: 0, noScore: 0, highFail: 0, highFailTargets: 0, excluded: 0, gone: 0, unreadKnownHighFail: 0 };
    const reasons = {};
    const avg = { all: [0, 0], linux: [0, 0], windows: [0, 0] };
    const delta = [0, 0];
    for (const r of all) {
      // 뺀 대상 · 점검 범위 밖은 어느 판정에도 넣지 않고 따로 센다(화면 글 '빼면 어느 판정에도 넣지 않고 따로 셉니다' 와 같은 규칙 — 5축 1-7)
      if (r.excluded) { tot.excluded += 1; continue; }
      if (r.gone) { tot.gone += 1; continue; }
      const v = by.get(r.vcenter_id) || { vcenterId: r.vcenter_id, targets: 0, ok: 0, unread: 0, busy: 0, scored: 0, insufficient: 0, noScore: 0, sum: 0, highFail: 0, highFailTargets: 0 };
      by.set(r.vcenter_id, v);
      tot.targets += 1; v.targets += 1;
      // vCenter 별로도 겹침을 센다 — 대상 = 점검함 + 못 읽음 + 겹침(반증 10회차 S10-9: 겹침은 전체 합에만 있어 vCenter 표의 수가 맞지 않았다)
      if (r.state === 'ok') { tot.ok += 1; v.ok += 1; }
      else if (r.state === 'busy') { tot.busy += 1; v.busy += 1; }
      else { tot.unread += 1; v.unread += 1; reasons[r.reason || '모름'] = (reasons[r.reason || '모름'] || 0) + 1; }
      // 못 읽은 · 겹친 회차가 지난 판정의 높음 실패를 가리지 않게 — 따로 센다(5축 1-8 · 재확인 N10: 겹침도)
      if (r.state !== 'ok' && r.prev_items && r.prev_items !== '[]' && [...prevResOf(r, c)].some(([id, res]) => res === 'fail' && checkById.get(id)?.severity === 'high')) tot.unreadKnownHighFail += 1;
      if (r.state === 'ok' && r.score_state === 'ok' && Number.isSafeInteger(r.score)) {
        tot.scored += 1; v.scored += 1; v.sum += r.score;
        avg.all[0] += r.score; avg.all[1] += 1; avg[r.os][0] += r.score; avg[r.os][1] += 1;
        if (Number.isSafeInteger(r.prev_score)) { delta[0] += r.score - r.prev_score; delta[1] += 1; }
      }
      if (r.state === 'ok' && r.score_state === 'insufficient') { tot.insufficient += 1; v.insufficient += 1; }
      if (r.state === 'ok' && r.score_state === 'noadmin') { tot.noAdmin += 1; v.insufficient += 1; }
      // 점수 없음 — 판정할 항목이 없다(전부 해당 없음 · 판정한 항목이 전부 예외). 어느 칸에도 세어지지 않던 것(반증 R3)
      if (r.state === 'ok' && r.score_state === 'none') { tot.noScore += 1; v.noScore += 1; }
      if (r.state === 'ok' && r.high_fail > 0) { tot.highFail += r.high_fail; tot.highFailTargets += 1; v.highFail += r.high_fail; v.highFailTargets += 1; }
    }
    // 범위 밖 행 — 항목 JSON 없이 수만(뺀 대상이면 뺀 대상으로 — 예전과 같은 순서)
    for (const g of st.goneIds.all()) {
      if (scope && !scope.has(g.vcenter_id)) continue;
      if (c.excl.has(g.target_id)) tot.excluded += 1; else tot.gone += 1;
    }
    const mean = ([sum, n]) => (n ? Math.round(sum / n) : null);
    return {
      totals: tot,
      unreadReasons: Object.entries(reasons).sort((x, y) => y[1] - x[1]).slice(0, 20).map(([reason, n]) => ({ reason, n })),
      avg: { all: mean(avg.all), linux: mean(avg.linux), windows: mean(avg.windows), linuxN: avg.linux[1], windowsN: avg.windows[1] },
      delta: delta[1] ? Math.round((delta[0] / delta[1]) * 10) / 10 : null,
      byVcenter: [...by.values()].map((v) => ({ vcenterId: v.vcenterId, targets: v.targets, ok: v.ok, unread: v.unread, busy: v.busy, scored: v.scored, insufficient: v.insufficient, noScore: v.noScore,
        avg: v.scored ? Math.round(v.sum / v.scored) : null, highFail: v.highFail, highFailTargets: v.highFailTargets }))
        .sort((x, y) => (x.avg ?? 101) - (y.avg ?? 101) || x.vcenterId.localeCompare(y.vcenterId)),
      lastRun: (() => { const r = st.runs.all()[0]; return r ? runView(r) : null; })(),
      lifecycle: lifecycleSourceOf(life),
      lifecycleBasisAt: lifeBasisAt,
      limits: LIMITS_VIEW,
      generatedAt: c.now,
    };
  }
  function checks(scope) {
    const c = viewCtx();
    const rows = rowsLive(scope).map((r) => eff(r, c)).filter((r) => r.state === 'ok' && counted(r));
    const agg = new Map(CHECKS.map((k) => [k.id, { pass: 0, fail: 0, na: 0, unread: 0, exception: 0, newFail: 0 }]));
    for (const r of rows) {
      const prev = prevResOf(r, c);
      for (const it of itemsOf(r, c)) {
        const x = agg.get(it.id);
        if (!x || !Object.hasOwn(x, it.result)) continue;
        x[it.result] += 1;
        if (it.result === 'fail' && prev.get(it.id) === 'pass') x.newFail += 1;
      }
    }
    return { checks: CHECKS.map((k) => ({ id: k.id, os: k.os, area: k.area, areaLabel: AREAS[k.area], severity: k.severity, title: k.title, ...agg.get(k.id) })), targets: rows.length };
  }
  function catalogOf(id) {
    const k = checkById.get(id);
    return k ? { id: k.id, os: k.os, area: k.area, areaLabel: AREAS[k.area], severity: k.severity, title: k.title, expected: k.expected, why: k.why, fix: k.fix, readHow: k.readHow, basis: k.basis } : null;
  }
  /** 수명 항목의 '읽는 방법' 끝에 표 출처를 붙인다 — 화면이 이미 보이는 칸(점검 A5-01 · A5-02). */
  const readHowFor = (cat, it) => {
    if (!cat || !Object.hasOwn(LIFE_CHECKS, cat.id)) return cat?.readHow;
    if (!it) return `${cat.readHow} 지금 표: ${lifecycleSourceOf(life).label}.`;
    // 표로 판정한 항목만(통과 · 실패 · 예외 · 표 때문에 못 읽음) — 출력에 없음 · 권한 부족 같은 못 읽음에는 붙이지 않는다
    const judged = it.life || it.result === 'pass' || it.result === 'fail' || it.result === 'exception';
    return judged ? `${cat.readHow} ${lifeBasisText(it.life || null, life, { hasFields: !!it.fields })}.` : cat.readHow;
  };
  function check(scope, id) {
    const cat0 = catalogOf(id);
    if (!cat0) throw bad('모르는 항목입니다', 404, 'not-found');
    const cat = { ...cat0, readHow: readHowFor(cat0, null) };
    const c = viewCtx();
    const failing = []; const byVc = new Map(); const observed = new Map();
    let failN = 0;
    for (const r0 of rowsLive(scope)) {
      if (r0.state !== 'ok') continue;
      const r = eff(r0, c);
      if (!counted(r)) continue;
      const it = itemsOf(r, c).find((x) => x.id === id);
      if (!it || it.result !== 'fail') continue;
      const v = byVc.get(r.vcenter_id) || { vcenterId: r.vcenter_id, fail: 0 };
      v.fail += 1; byVc.set(r.vcenter_id, v); failN += 1;
      const o = String(it.observed ?? '').slice(0, 120);
      observed.set(o, (observed.get(o) || 0) + 1);
      if (failing.length < FAILING_MAX) failing.push({ targetId: r.target_id, name: r.name, vcenterId: r.vcenter_id, observed: it.observed ?? null, newFail: prevResOf(r, c).get(id) === 'pass', at: r.at, lifeBasisAt: lifeBasisOf(it, r.at) });
    }
    return { check: cat, byVcenter: [...byVc.values()].sort((x, y) => y.fail - x.fail), observedTop: [...observed.entries()].sort((x, y) => y[1] - x[1]).slice(0, 10).map(([value, n]) => ({ value, n })), failing, failingTruncated: failN > failing.length };
  }
  function targets(scope, p = {}) {
    const c = viewCtx();
    const vc = p.vcenterId ? String(p.vcenterId) : null;
    const q = p.q ? cleanValue(p.q).slice(0, 80).toLowerCase() : '';
    // 모르는 state 값은 거르지 않는다(전체 목록 — 옛 화면 · 북마크 호환. 오류로 바꾸지 않는다).
    const stateF = ['ok', 'unread', 'busy', 'highfail', 'insufficient', 'noadmin', 'noscore', 'excluded', 'gone'].includes(p.state) ? p.state : null;
    let rows = stateF === 'excluded' || stateF === 'gone' ? rowsFor(stateF, scope, c) : rowsLive(scope);
    if (vc) rows = rows.filter((r) => r.vcenter_id === vc);
    if (q) rows = rows.filter((r) => r.name.toLowerCase().includes(q));
    rows = rows.map((r) => eff(r, c));
    if (stateF === 'excluded') rows = rows.filter((r) => r.excluded);
    else if (stateF === 'gone') rows = rows.filter((r) => r.gone && !r.excluded);
    else {
      rows = rows.filter(counted);   // 기본 목록은 집계와 같은 대상(뺀 대상 · 범위 밖은 그 거르기로 본다)
      if (stateF === 'highfail') rows = rows.filter((r) => r.state === 'ok' && r.high_fail > 0);
      else if (stateF === 'insufficient') rows = rows.filter((r) => r.state === 'ok' && r.score_state === 'insufficient');
      else if (stateF === 'noadmin') rows = rows.filter((r) => r.state === 'ok' && r.score_state === 'noadmin');
      // 점수 없음 — 읽었지만 판정할 항목이 없음(해당 없음뿐 · 판정이 전부 예외). 현황 noScore 와 같은 판정(반증 2회차 T6)
      else if (stateF === 'noscore') rows = rows.filter((r) => r.state === 'ok' && r.score_state === 'none');
      else if (stateF) rows = rows.filter((r) => r.state === stateF);
    }
    rows.sort((x, y) => (x.score ?? 1000) - (y.score ?? 1000) || x.name.localeCompare(y.name));
    // 1 이상 정수가 아니면 기본값(dbg1 f1-12 — 0 을 1 로 만들어 한 줄만 나왔다)
    const limit = Number.isSafeInteger(p.limit) && p.limit >= 1 ? Math.min(TARGETS_PAGE_MAX, p.limit) : 200;
    const offset = Math.max(0, Number.isSafeInteger(p.offset) ? p.offset : 0);
    return { total: rows.length, offset, limit, rows: rows.slice(offset, offset + limit).map(rowView) };
  }
  function rowView(r) {
    return { targetId: r.target_id, name: r.name, vcenterId: r.vcenter_id, os: r.os, kind: r.kind, guestOS: r.guest_os, idStable: !!r.id_stable,
      at: r.at, ms: r.ms, state: r.state, reason: r.reason, admin: r.admin == null ? null : !!r.admin, score: r.score, scoreState: r.score_state,
      pass: r.pass, fail: r.fail, na: r.na, unread: r.unread, exception: r.exception, highFail: r.high_fail, prevScore: r.prev_score, prevAt: Number.isSafeInteger(r.prev_at) ? r.prev_at : null,
      excluded: !!r.excluded, gone: !!r.gone, goneAt: Number.isSafeInteger(r.gone_at) ? r.gone_at : null,
      // 범위 밖 까닭 — 'inventory'(인벤토리에 없음 · 위임 · 등록부에서 지움 — goneAt 있음) · 'off'(설정에서 끈 vCenter) · 'notSelected'(고른 대상만에서 고르지 않음) · null
      goneReason: r.gone_reason ?? (Number.isSafeInteger(r.gone_at) ? 'inventory' : null) };
  }
  function target(scope, id) {
    const r0 = st.latestOne.get(String(id ?? ''));
    if (!r0 || (scope && !scope.has(r0.vcenter_id))) throw bad('대상이 없습니다', 404, 'not-found');
    const c = viewCtx();
    const r = eff(r0, c);
    const prev = prevResOf(r, c);
    const rawById = new Map(toRaw(r.items).map((i) => [i.id, i]));   // 예외를 얹기 전 항목(읽은 칸 — 판정 기준 시각)
    const items = itemsOf(r, c).map((it) => ({ ...catalogOf(it.id), readHow: readHowFor(catalogOf(it.id), it), result: it.result, observed: it.observed ?? null, reason: it.reason || null, underlying: it.underlying || null,
      exceptionUntil: it.exceptionUntil || null, newFail: it.result === 'fail' && prev.get(it.id) === 'pass',
      // 수명 항목의 판정 기준 시각(지원 종료일과 견준 시각 — 매일 다시 판정) · 그 밖 항목은 null(점검 시각 = at)
      lifeBasisAt: lifeBasisOf(rawById.get(it.id) || it, r.at) }));
    // 못 읽은 · 겹친 회차면 지난 판정을 함께 — 알려진 실패가 '못 읽음' 뒤로 숨지 않게(5축 1-8)
    const lastJudged = r.state !== 'ok' && r.prev_items && r.prev_items !== '[]'
      ? { at: r.prev_at ?? null, items: prevItemsOf(r, c).filter((i) => i.result === 'fail').map((i) => ({ id: i.id, title: checkById.get(i.id)?.title || i.id, severity: checkById.get(i.id)?.severity || null, observed: i.observed ?? null })) }
      : null;
    return { ...rowView(r), items, ignored: r.ignored, lastJudged, rev: c.cfg.rev,
      exceptions: c.cfg.exceptions.filter((e) => e.targetId === r.target_id), exclusion: c.cfg.exclusions.find((e) => e.targetId === r.target_id) || null,
      // 이력 — 그 회차가 끊겼는가(cut) · 지금의 '지난 판정'(prevScore · 새로 실패가 견주는 것)이 이 줄인가(basis — 같은 시각) · S11-1: 같은 슬롯 한 번 더 뒤에는 끊긴 회차의 줄이 basis 가 아니다
      history: (() => { const cuts = new Map(); const cutOf = (rid) => { if (!cuts.has(rid)) cuts.set(rid, Number(st.cutOfRun.get(rid)?.cut) === 1); return cuts.get(rid); };
        return st.histOf.all(r.target_id).map((h) => ({ at: h.at, state: h.state, score: h.score, scoreState: h.score_state || null, pass: h.pass, fail: h.fail, highFail: h.high_fail,
          cut: cutOf(h.run_id), basis: Number.isSafeInteger(r.prev_at) && h.at === r.prev_at })); })() };
  }

  function query(a) {
    const scope = scopeOf(a.scope);
    const detail = a.detail === true;
    const needDetail = () => { if (!detail) throw bad('관리자만 볼 수 있는 내용입니다', 403, 'forbidden'); };
    switch (a.view) {
      case 'overview': return memoized(memoKey('ov', scope), () => overview(scope));
      case 'checks': return memoized(memoKey('ck', scope), () => checks(scope));
      // 관리자 보기도 캐시(반증 2차 — check 100ms · targets 52ms 를 잇달아 부르면 health 가 시한을 넘겼다) · 키에 범위 · 인자
      case 'check': needDetail(); return memoized(memoKey('c1', scope, String(a.params?.id ?? '')), () => check(scope, a.params?.id));
      case 'targets': needDetail(); return memoized(memoKey('tl', scope, a.params || {}), () => targets(scope, a.params || {}));
      case 'target': needDetail(); return target(scope, a.params?.id);
      case 'runs': return { runs: st.runs.all().map(runView) };
      default: throw bad('모르는 보기입니다');
    }
  }

  let idSeq = 0;
  function config(a) {
    if (a.op === 'get') return loadCfg();
    if (a.op === 'set') {
      const cur = loadCfg();
      // 예외는 그 대상의 OS 항목에만(dbg1 d1) — 대상의 OS 는 최신 결과에서(없으면 검사하지 않는다: 얹힐 결과가 없다)
      const osOf = (tid) => { const o = st.osOf.get(String(tid ?? ''))?.os; return o === 'linux' || o === 'windows' ? o : null; };
      const stats = {};
      const next = applyConfigOp(cur, a.req, { now: now(), actor: String(a.actor || ''), newId: () => `x${now().toString(36)}${(++idSeq).toString(36)}`, osOf, stats });
      st.putCfg.run(JSON.stringify(next), now());
      bump();
      // 지운 지난 예외 수(사용자 결정 2026-12-12 — 포탈이 감사 로그에 남긴다) — 설정 문서 칸이 아니다(저장하지 않는다)
      return Number.isSafeInteger(stats.prunedExceptions) && stats.prunedExceptions > 0 ? { ...next, prunedExceptions: stats.prunedExceptions } : next;
    }
    /*
     * v3.79 보안 자료 꾸러미의 수명 표 — 포탈이 서명 · 해시 · 형식을 확인한 꾸러미에서 뽑아 넘긴다. **여기서 다시 검사**한다(아는 칸 · 상한 · 타입 —
     * 하나라도 틀리면 거부하고 지금 표를 그대로 둔다). table 이 null 이면 내장 표로 돌아간다(꾸러미를 되돌렸거나 없을 때). 보안 기록을 지우지 않는다.
     * 표가 바뀌면 저장된 수명 판정을 지금 표로 **다시 판정**한다(scheduleRejudge — 조각 · 양보 · 기록은 그대로 · 점검 A5-02).
     * 예전(v3.79 점검 전)에는 '다음 점검부터' 였다 — 주기 점검은 기본 꺼짐이라 화면은 새 표를 말하는데 저장된 판정은 예전 표인 채로 무기한 남았다.
     */
    if (a.op === 'lifecycle') {
      if (!Object.hasOwn(a, 'table')) throw bad('수명 표(table)가 없습니다 — 내장 표로 돌릴 때는 table: null 을 보냅니다');
      const before = life?.ok ? life.tableHash : null;   // 다시 판정은 표 해시로(판 · 라벨만 바뀌면 행을 다시 쓰지 않는다 — 반증 O1)
      if (a.table === null) {
        st.putLife.run(JSON.stringify({ table: null }), now());
        life = null;
      } else {
        const n = normLifecycleTable(a.table, a.meta);
        if (!n.ok) throw bad(`수명 표를 받지 않았습니다 — ${n.reason}`);
        st.putLife.run(JSON.stringify({ table: n.table, meta: n.meta }), now());
        life = n;
      }
      bump();
      if ((life?.ok ? life.tableHash : null) !== before) scheduleRejudge();
      return { lifecycle: lifecycleSourceOf(life) };
    }
    throw bad('설정 연산이 틀렸습니다');
  }

  // 기동 때 한 번 — 지금 표 · 지금 시각으로(지난 실행이 다시 판정하다 멈췄거나 업그레이드로 내장 표가 바뀌었을 수 있다 · 같은 결과인 행은 쓰지 않는다) · 첫 조각은 다음 틱
  scheduleRejudge('start');
  return { health, run, ingest, query, config, maybeDailyRejudge };
}
