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
import { drainGenerator, drainGeneratorSliced, nextLoopTurn } from '../../util/timeSlice.js';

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
  'vc-nobasis': '이 vCenter 에서 먼저 시도한 VM 들이 게스트 계정을 거부하고 그 계정 이름으로 통한 VM 이 없어 이 vCenter 에서 그 이름을 쓰는 점검을 멈춤 — 다른 VM 은 계정이 맞을 수 있습니다 · 멈춘 지 30분 뒤 첫 주기 점검이 한 번 다시 확인합니다(그때도 거부되면 지금 점검으로 직접 확인 · 멈춘 지 30분 뒤면 지금 점검 한 번으로도 확인할 수 있습니다)',
  // 6회차 R5-L3: 판정 못 함(계정 거부가 이어졌는데 통했던 VM 으로 확인하지 못함 — 일시 오류일 수도) — '계정을 고친 뒤' 가 아니다
  'acct-unconfirmed': '같은 게스트 계정의 거부가 이어졌는데 통했던 VM 으로 확인하지 못해(일시 오류일 수 있음) 이 vCenter 의 주기 점검을 멈춤 — 멈춘 지 30분 뒤 첫 주기 점검이 한 번 다시 확인합니다(그때도 거부되면 지금 점검으로 직접 확인 · 멈춘 지 30분 뒤면 지금 점검 한 번으로도 확인할 수 있습니다)',
  // 11회차 계약 C6(R-L6): 위 두 기록에 '다시 시도해도 거부'(acctGate RETRY_SPENT_MARK)가 붙으면 R 그룹 실행기가 이 코드를 고른다 — 한 번 다시는 이미 썼다(사실대로 · 같은 갈래: '실행 실패' 가 아님)
  // 12회차 R12-L3: 표지는 주기의 한 번 다시만이 아니라 **멈춘 지 30분 뒤 수동 회차(지금 점검)가 다시 멈춘 때**에도 붙는다(acctGate spentOf — 수동 probation) —
  //   '첫 주기 점검의 한 번 다시 확인도 거부됨' 이라고만 쓰면 주기는 한 번도 다시 시도하지 않은 기록에 틀린 글이었다. 이 글은 수동 · 주기 회차 어느 쪽 대상에도 실린다.
  'vc-nobasis-spent': '이 vCenter 에서 먼저 시도한 VM 들이 게스트 계정을 거부하고 그 계정 이름으로 통한 VM 이 없어 점검을 멈췄고, 멈춘 지 30분 뒤의 다시 시도(첫 주기 점검의 한 번 또는 지금 점검)도 거부됨 — 주기 점검은 더 시도하지 않습니다(계정을 고친 뒤 멈춘 지 30분이 지나면 지금 점검으로 확인)',
  'acct-unconfirmed-spent': '같은 게스트 계정의 거부가 이어졌는데 통했던 VM 으로 확인하지 못해 주기 점검을 멈췄고, 멈춘 지 30분 뒤의 다시 시도(첫 주기 점검의 한 번 또는 지금 점검)도 거부됨 — 주기 점검은 더 시도하지 않습니다(계정을 고친 뒤 멈춘 지 30분이 지나면 지금 점검으로 확인)',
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
/** 잇는 고리의 상한(S12-2) — 끊긴 회차는 슬롯 + 창 안이고 한 슬롯은 최대 두 번이라 실제 고리는 2~3 이다. 되돌아오는 손상 기록에 헛돌지 않게. */
export const RESUME_CHAIN_MAX = 16;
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

/** 깊게 얼린다(일반 객체 · 배열 · 원형 없는 객체 — 설정 문서 모양) — 나눠 쓰는 기억 값을 고치면 조용히 더럽히지 않고 던지게(ESM 은 엄격 모드). */
function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
}
/**
 * 큰 조회(현황 · 항목별 · 항목 상세 · 대상 목록)의 양보 판이 한 번에 쥐는 시간(ms) — 넘으면 공용 차례 줄로 루프를 내준다(루트 CLAUDE.md '요청 경로의 큰 집계는 조각 + 시간 기준 양보').
 */
export const QUERY_SLICE_MS = 15;
/**
 * 쪽 나눔 정렬 — 안정 병합 정렬(아래에서 위로) · 비교 1024번마다 yield. 비교 함수가 일관되면(전순서) 결과는 Array.prototype.sort(안정)와 같다.
 * 대상 목록 3만 행 · 한글 이름이면 localeCompare 정렬 한 번이 약 50ms 였다(한 덩어리).
 */
function* stableSortGen(arr, cmp) {
  const n = arr.length;
  let a = arr.slice(); let b = new Array(n); let ops = 0;
  for (let w = 1; w < n; w *= 2) {
    for (let lo = 0; lo < n; lo += 2 * w) {
      const mid = Math.min(lo + w, n); const hi = Math.min(lo + 2 * w, n);
      let i = lo; let j = mid; let k = lo;
      while (i < mid && j < hi) {
        b[k++] = cmp(a[j], a[i]) < 0 ? a[j++] : a[i++];   // 같으면 왼쪽(앞) 먼저 — 안정
        if ((++ops & 1023) === 0) yield;
      }
      while (i < mid) b[k++] = a[i++];
      while (j < hi) b[k++] = a[j++];
    }
    [a, b] = [b, a];
  }
  return a;
}

/**
 * @param {{ diag?: { note: (where: string, e: unknown) => void, view: () => object } | null, readDb?: object|null, sliceMs?: number }} o  diag — 서비스 진단(service/main.js):
 *   뜻밖의 오류(정리 · 다시 판정 실패)를 세고 health 에 연결 · 오류 수를 싣는다(반증 10회차 S10-3 — 정리 실패가 무음이었다). 없으면 세지 않는다(시험).
 *   readDb — 큰 조회의 양보 판이 읽기 트랜잭션(스냅샷)을 여는 **둘째 연결**(같은 DB 파일 · 읽기 전용 — db.js openOssecReadDb). 없으면 양보 판도 한 덩어리(동기 판과 같다).
 *   sliceMs — 양보 판의 시간 조각(시험이 줄여 양보를 강제한다).
 */
export function createHandlers({ db, readDb = null, now = () => Date.now(), app = '', startedAt = Date.now(), dbBytes = () => null, diag = null, sliceMs = QUERY_SLICE_MS }) {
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
    prev: db.prepare('SELECT run_id, score, at, items, state, admin, prev_score, prev_at, prev_fails, prev_items, prev_run, prev_base FROM latest WHERE target_id = ?'),
    upLatest: db.prepare(`INSERT INTO latest (target_id, vcenter_id, name, os, kind, guest_os, id_stable, run_id, at, ms, state, reason, admin, score, score_state,
        pass, fail, na, unread, exception, high_fail, items, prev_score, prev_at, prev_fails, ignored, prev_items, prev_run, prev_base, gone_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(target_id) DO UPDATE SET vcenter_id = excluded.vcenter_id, name = excluded.name, os = excluded.os, kind = excluded.kind, guest_os = excluded.guest_os,
        id_stable = excluded.id_stable, run_id = excluded.run_id, at = excluded.at, ms = excluded.ms, state = excluded.state, reason = excluded.reason, admin = excluded.admin,
        score = excluded.score, score_state = excluded.score_state, pass = excluded.pass, fail = excluded.fail, na = excluded.na, unread = excluded.unread,
        exception = excluded.exception, high_fail = excluded.high_fail, items = excluded.items, prev_score = excluded.prev_score, prev_at = excluded.prev_at,
        prev_fails = excluded.prev_fails, ignored = excluded.ignored, prev_items = excluded.prev_items, prev_run = excluded.prev_run, prev_base = excluded.prev_base, gone_at = NULL`),
    hist: db.prepare('INSERT INTO history (target_id, at, run_id, state, score, pass, fail, high_fail, fails, score_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    idsOfVc: db.prepare('SELECT target_id, gone_at FROM latest WHERE vcenter_id = ?'),
    vcIds: db.prepare('SELECT DISTINCT vcenter_id FROM latest'),
    setGone: db.prepare('UPDATE latest SET gone_at = ? WHERE target_id = ? AND gone_at IS NULL'),
    clearGone: db.prepare('UPDATE latest SET gone_at = NULL WHERE target_id = ? AND gone_at IS NOT NULL'),
    runBegin: db.prepare('INSERT INTO runs (id, started, trigger, actor, planned, skipped, resume_of, retry_stopped) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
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
    // health 의 점검한 대상 수 — vCenter 별 범위 안 행 수(idx_latest_gone 이 덮는다 · 집계 함수 하나) · 설정이 좁힌 vCenter 의 id · 뺀 대상 한 행(기본 키)
    liveCountByVc: db.prepare('SELECT vcenter_id, COUNT(*) AS n FROM latest WHERE gone_at IS NULL GROUP BY vcenter_id'),
    liveIdsOfVc: db.prepare('SELECT target_id FROM latest WHERE gone_at IS NULL AND vcenter_id = ?'),
    liveVcOf: db.prepare('SELECT vcenter_id FROM latest WHERE target_id = ? AND gone_at IS NULL'),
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

  const cfgOf = (r) => { let d = null; try { d = r ? JSON.parse(r.v) : null; } catch { d = null; } return normalizeConfig(d); };
  /** 설정 연산(get · set)의 설정 — 언제나 새로 해석한다(부르는 쪽이 고칠 수 있는 값 · 아래 기억과 나누지 않는다). */
  const loadCfg = () => cfgOf(st.getCfg.get());
  /*
   * 읽기 전용 설정 문맥 기억(반증 13회차 관찰 1 — 설정이 상한 근처(예외 · 뺀 대상 5,000 · 약 1MB)면 health 한 번 · 조회 한 번마다 문서를 통째로 해석했다:
   * 3만 행 실측 health 한 번 20 ~ 48ms — 양보 조회의 조각(QUERY_SLICE_MS)보다 길었다). 같은 원문이면 결과가 같다 — normalizeConfig · configScopeOf 는 **원문만의 함수**(시각 · 바깥 상태를 읽지 않는다 ·
   * 기한 지난 예외는 판정 때 c.now 로 거른다). 그래서 원문이 같으면 해석 · 예외 표 · 뺀 대상 집합을 다시 만들지 않는다.
   * 무엇이 지우나: 원문이 바뀌면(설정 저장 · 손으로 고친 DB · 스냅샷이 다른 원천) 다음 읽기가 새로 만든다 — 세대와 무관하다(적재가 세대를 올려도 설정 원문은 그대로).
   * 나눠 쓰는 값이라 설정은 깊게 얼린다 — 고치려는 코드는 기억을 조용히 더럽히지 않고 던진다(시험이 본다). health · 조회 문맥(viewCtx)만 쓴다.
   */
  let cfgCtxMemo = null;   // { raw, base: { cfg, ex, excl, outOf } }
  const cfgCtxOf = (r) => {
    const raw = typeof r?.v === 'string' ? r.v : null;
    if (raw !== null && cfgCtxMemo !== null && cfgCtxMemo.raw === raw) return cfgCtxMemo.base;
    const cfg = deepFreeze(cfgOf(r));
    const ex = new Map();
    for (const e of cfg.exceptions) { if (!ex.has(e.targetId)) ex.set(e.targetId, new Map()); ex.get(e.targetId).set(e.checkId, { until: e.until, reason: e.reason }); }
    // 설정이 정한 범위(끈 vCenter · 고른 대상만에서 고르지 않은 대상)도 조회 때 지금 설정으로(dbg1 f8) — DB 의 gone_at 은 건드리지 않는다
    const base = { cfg, ex, excl: new Set(cfg.exclusions.map((x) => x.targetId)), outOf: configScopeOf(cfg) };
    cfgCtxMemo = raw === null ? null : { raw, base };
    return base;
  };

  /*
   * ── 조회 원천(반증 12회차 S12-4 · 사용자 결정 2026-12-13 '3만 대상 조회는 조각 + 시간 양보') ─────────────────────────────
   * 현황 · 항목별 · 항목 상세 · 대상 목록은 **생성기 코어 하나**를 두 판이 함께 쓴다(util/timeSlice.js drainGenerator · drainGeneratorSliced — 판정 복제 금지):
   *  · 동기 판(query — 시험 · 작은 입력): 주 연결에서 그대로 끝까지(사이에 아무것도 끼지 않는다).
   *  · 양보 판(queryAsync — 서비스 호출): **읽기 전용 둘째 연결(readDb)의 읽기 트랜잭션 하나** 안에서 쪽(PAGE_ROWS)마다 읽고, 시간 조각(QUERY_SLICE_MS)마다
   *    이벤트 루프를 내준다(공용 차례 줄). 그 사이 주 연결의 적재 · 다시 판정 · 설정 쓰기가 커밋해도 이 조회는 **시작한 순간의 스냅샷**(WAL)만 본다 —
   *    결과는 그 한 시점의 DB 와 같다(쪽 사이에 행이 옮겨 가 두 번 · 0번 세지 않는다). 설정 · 수명 표 · 마지막 다시 판정 시각도 그 순간에 잡는다.
   *    예전 판은 한 덩어리 동기였다 — 3만 대상에서 캐시 밖 조회 한 번이 0.66 ~ 1.03초 루프를 잡아 health 가 5초 시한을 넘겼다(S12-4 재현).
   * 행 순서는 예전 조회(idx_latest_gone 을 타는 'gone_at IS NULL' — vCenter id · 대상 id 순)와 같다(쪽 열쇠 (vcenter_id, target_id) · 같은 색인) —
   * 항목 상세의 실패 대상 상한 · 정렬의 같은 값 순서가 예전과 같다(시험이 예전 결과와 대조). 범위 밖 목록은 예전처럼 rowid 순 + vCenter 별 대상 id 순.
   * 현황 · 대상 목록은 요약 칸만 읽는다(항목 JSON 은 필요한 행만 같은 원천 · 같은 스냅샷에서 기본 키로 — jsonCol).
   * 붙이기는 pushAll(인벤토리 규모 — audit2603a 스윕).
   */
  const PAGE_ROWS = 500;
  // 요약 칸 — 항목 JSON(items · prev_items · prev_base)을 뺀 latest 칸
  const SUM_COLS = 'target_id, vcenter_id, name, os, kind, guest_os, id_stable, run_id, at, ms, state, reason, admin, score, score_state, pass, fail, na, unread, exception, high_fail, prev_score, prev_at, prev_fails, ignored, gone_at, prev_run';
  const makeSource = (conn) => ({
    cfg: conn.prepare("SELECT v FROM kv WHERE k = 'config'"),
    liveFull: conn.prepare(`SELECT * FROM latest WHERE gone_at IS NULL AND (vcenter_id, target_id) > (?, ?) ORDER BY vcenter_id, target_id LIMIT ${PAGE_ROWS}`),
    liveSum: conn.prepare(`SELECT ${SUM_COLS} FROM latest WHERE gone_at IS NULL AND (vcenter_id, target_id) > (?, ?) ORDER BY vcenter_id, target_id LIMIT ${PAGE_ROWS}`),
    // 범위 밖 행(gone_at) — 예전 'SELECT * … gone_at IS NOT NULL' 은 표를 rowid 순으로 훑었다(같은 순서)
    goneSum: conn.prepare(`SELECT rowid AS rid_, ${SUM_COLS} FROM latest WHERE gone_at IS NOT NULL AND rowid > ? ORDER BY rowid LIMIT ${PAGE_ROWS}`),
    goneIds: conn.prepare(`SELECT rowid AS rid_, target_id, vcenter_id FROM latest WHERE gone_at IS NOT NULL AND rowid > ? ORDER BY rowid LIMIT ${PAGE_ROWS * 4}`),
    vcLiveSum: conn.prepare(`SELECT ${SUM_COLS} FROM latest WHERE gone_at IS NULL AND vcenter_id = ? AND target_id > ? ORDER BY target_id LIMIT ${PAGE_ROWS}`),
    json: conn.prepare('SELECT items, prev_items FROM latest WHERE target_id = ?'),
    // 뺀 대상 목록의 한 행(기본 키) — 요약 칸만(항목 JSON 은 필요한 행만 jsonCol 이 같은 원천에서 · 반증 13회차 S13-1)
    oneSum: conn.prepare(`SELECT ${SUM_COLS} FROM latest WHERE target_id = ?`),
    lastRun: conn.prepare('SELECT * FROM runs ORDER BY started DESC LIMIT 1'),
  });
  const mainSrc = makeSource(db);
  const readSrc = readDb ? makeSource(readDb) : null;
  /** 범위 안(gone_at 없음) 행 — (vcenter_id, target_id) 열쇠로 쪽마다. 범위 계정이면 그 vCenter 의 행만 넘긴다(예전 rowsLive 와 같은 거르기). */
  function* livePages(stmt, scope) {
    let vc = ''; let id = '';
    for (;;) {
      const rows = stmt.all(vc, id);
      if (!rows.length) return;
      yield scope ? rows.filter((r) => scope.has(r.vcenter_id)) : rows;
      if (rows.length < PAGE_ROWS) return;
      vc = rows[rows.length - 1].vcenter_id; id = rows[rows.length - 1].target_id;
    }
  }
  /** rowid 열쇠 쪽(범위 밖 행). rid_ 칸은 지우고 넘긴다(응답 모양이 예전과 같게). */
  function* ridPages(stmt, size) {
    let k = 0;
    for (;;) {
      const rows = stmt.all(k);
      if (!rows.length) return;
      k = rows[rows.length - 1].rid_;
      for (const r of rows) delete r.rid_;
      yield rows;
      if (rows.length < size) return;
    }
  }
  /** 한 vCenter 의 범위 안 행 — 대상 id 순 쪽(예전 liveOfVc 와 같은 순서). */
  function* vcPages(stmt, vc) {
    let id = '';
    for (;;) {
      const rows = stmt.all(vc, id);
      if (!rows.length) return;
      yield rows;
      if (rows.length < PAGE_ROWS) return;
      id = rows[rows.length - 1].target_id;
    }
  }
  /**
   * 주어진 id 차례대로 기본 키로 한 행씩 — **id PAGE_ROWS 개마다** 한 쪽(DB 에 없는 id 도 센다: 없는 id 가 많아도 한 쪽이 커지지 않게).
   * 뺀 대상 목록(설정의 뺀 대상 id — 최대 LIMITS.exclusions)이 쓴다(반증 13회차 S13-1 — 예전에는 5,000 id 를 yield 없이 한 덩어리로 읽어 약 90ms 루프를 쥐었다).
   */
  function* idPages(stmt, ids) {
    const list = [...ids];
    for (let i = 0; i < list.length; i += PAGE_ROWS) {
      const rows = [];
      for (let j = i; j < Math.min(i + PAGE_ROWS, list.length); j++) { const r = stmt.get(list[j]); if (r) rows.push(r); }
      yield rows;
    }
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
  /**
   * 항목의 수명 판정 기준 시각 — 다시 판정할 수 있는 항목이면 max(수집 시각, 마지막 다시 판정 시각) · 아니면 수집 시각. 수명 항목이 아니면 null.
   * lb — 마지막 다시 판정 시각(양보 판 조회는 시작 순간에 잡은 값을 넘긴다 · 기본은 지금 값).
   */
  const lifeBasisOf = (it, rowAt, lb = lifeBasisAt) => {
    if (!Object.hasOwn(LIFE_CHECKS, it.id)) return null;
    return lifeRejudgable(it) && lb != null ? Math.max(rowAt, lb) : rowAt;
  };


  /*
   * ── 조회 때의 판정(5축 점검 1-1 · 1-7 · 1-8 · 1-9) ──────────────────────────────────────────────
   * 저장은 **원래 결과**(예외를 얹기 전)다. 조회마다 지금 설정의 예외를 지금 시각으로 얹는다(judge.js applyExceptions — 코어 하나).
   * 예외가 없는 대상은 저장된 요약 칸을 그대로 쓰고(대부분), 예외가 걸린 대상만 항목을 풀어 다시 센다.
   * 뺀 대상(설정 exclusions — 기한이 지나도 계속 뺌) · 점검 범위 밖(gone_at — 인벤토리에 없음 · 끈 · 위임 vCenter)은 집계에 넣지 않고 따로 센다.
   */
  const toRaw = (json) => parseItems(json).map((it) => ({ id: it.id, result: it.u || it.r, observed: it.o ?? null, ...(it.why ? { reason: it.why } : {}),
    ...(isPlain(it.f) ? { fields: it.f } : {}), ...(Object.hasOwn(it, 'ls') || Object.hasOwn(it, 'lh') ? { life: { src: it.ls ?? null, hash: it.lh ?? null } } : {}) }));
  /**
   * 조회 한 번의 문맥 — 설정(예외 · 뺀 대상 · 설정 범위) · 시각 · 항목 JSON 을 더 읽을 원천. src 는 조회 원천(양보 판은 읽기 트랜잭션 안의 둘째 연결 — 같은 스냅샷).
   * 수명 표 · 마지막 다시 판정 시각(메모리 값)도 이 순간의 것을 잡는다(양보하는 사이 바뀌어도 한 조회는 한 시점).
   */
  function viewCtx(src = mainSrc) {
    const { cfg, ex, excl, outOf } = cfgCtxOf(src.cfg.get());   // 원문이 같으면 기억한 문맥(위 cfgCtxOf — 원문만의 함수)
    return { cfg, ex, excl, outOf, now: now(), life, lifeBasisAt, json: (id) => src.json.get(id) };
  }
  /** 행의 항목 JSON(items · prev_items) — 요약 칸만 읽은 행이면 같은 원천에서 기본 키로 한 번 더 읽어 둔다(대부분의 행은 항목이 필요 없다). */
  const jsonCol = (r, c, k) => {
    if (r[k] === undefined) { const j = c.json(r.target_id); r.items = j?.items ?? '[]'; r.prev_items = j?.prev_items ?? '[]'; }
    return r[k];
  };
  const hasItems = (s) => !!s && s !== '[]';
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
    if (exm && Number.isSafeInteger(r.prev_score) && hasItems(jsonCol(r, c, 'prev_items'))) {
      const ps = summarize(prevItemsOf(r, c), { admin: null });
      out.prev_score = ps.scoreState === 'ok' ? ps.score : null;
    }
    return out;
  }
  /*
   * 지금 판정 · 지난 판정의 항목에 지금 예외를 얹는 곳은 이 둘뿐(판정 코어 하나 — 반증 11회차 S11-1 결정 때 모음: 현황 · 항목별 · 항목 상세 · 대상 상세 ·
   * 못 읽은 대상의 지난 판정이 같은 함수). 지난 판정 자체(prev_*)는 적재 때 prevBasisOf 하나가 정한다.
   */
  const itemsOf = (r, c) => applyExceptions(toRaw(jsonCol(r, c, 'items')), c.ex.get(r.target_id), c.now);
  const prevItemsOf = (r, c) => applyExceptions(toRaw(jsonCol(r, c, 'prev_items')), c.ex.get(r.target_id), c.now);
  /** 지난 판정의 항목별 결과(예외를 같은 기준으로 얹어) — '새로 실패' 는 지난번 **통과** 였던 항목만(5축 1-9). */
  const prevResOf = (r, c) => new Map(prevItemsOf(r, c).map((i) => [i.id, i.result]));
  const counted = (r) => !r.excluded && !r.gone;

  /*
   * 점검한 대상 수(health.latestCount — 화면 '보안 서비스' 탭의 '점검한 대상 N대') — 현황 totals.targets(범위 없음)와 **같은 뜻**:
   * DB 범위 안(gone_at 없음) · 설정 범위 안(끈 vCenter · 고르지 않은 대상 아님) · 뺀 대상 아님. 전 법인 수라 범위 계정에는 라우트가 가린다.
   * (반증 R8: 주석은 '범위 안만' 인데 설정으로 범위 밖인 대상 · 뺀 대상까지 셌다.) 조회 캐시를 쓴다.
   * 반증 12회차 S12-4: 적재마다 캐시가 비워져 health 한 번이 3만 행의 id 를 읽고 걸렀다(약 21ms — 양보 판 조회의 조각보다 길었다). 이제 vCenter 별 수(색인 한 번)를 더하고,
   * 설정이 그 vCenter 를 좁힌 때(끔 · 고른 대상만)만 그 vCenter 의 id 를 설정 범위(configScopeOf — 같은 판정)로 보고, 뺀 대상은 한 행씩 빼 준다 — 셈은 예전과 같다(시험이 무작위로 대조).
   */
  const targetCount = () => memoized('health-count', () => {
    const c = viewCtx();
    let n = 0;
    for (const { vcenter_id: vc, n: k } of st.liveCountByVc.all()) {
      const mode = Object.hasOwn(c.cfg.vcenters, vc) ? c.cfg.vcenters[vc]?.mode : null;
      if (!mode || mode === 'all') { n += Number(k) || 0; continue; }   // 그 vCenter 는 설정 범위 안 전부(configScopeOf 가 null 을 주는 갈래)
      for (const r of st.liveIdsOfVc.all(vc)) if (!c.outOf(vc, r.target_id)) n += 1;
    }
    for (const id of c.excl) { const r = st.liveVcOf.get(id); if (r && !c.outOf(r.vcenter_id, id)) n -= 1; }
    return n;
  });
  function health() {
    const la = st.lastAt.get();
    let bytes = null;
    try { bytes = dbBytes(); } catch { bytes = null; }
    const { cfg } = cfgCtxOf(st.getCfg.get());   // 읽기만(rev · enabled) — 기억한 해석(관찰 1)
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
    // retryStopped(계약 C11) — 그 회차에 '정지 대상도 시도' 가 실렸나(회차 목록 · 현황 lastRun · health lastRun — 라우트 허용 목록이 모든 판본에 넘긴다)
    return { id: r.id, started: r.started, finished: r.finished ?? null, trigger: r.trigger, actor: r.actor, planned: r.planned, done: r.done, skipped, note: r.note, cut: !!r.cut, resumeOf: r.resume_of ?? null,
      retryStopped: Number(r.retry_stopped) === 1 };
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
   * resume_of 는 회차 시작 때 정해지고 바뀌지 않는다 — 기억이 낡지 않는다.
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
   * 이 회차가 잇는 끊긴 회차 **고리 전체**(반증 12회차 S12-2 — 예전에는 바로 앞 하나만 봐서, 두 번 끊긴 뒤 세 번째 회차는 첫 끊긴 회차의 결과와 견주었다).
   * resume_of 를 따라 올라간다(끊긴 회차는 슬롯 + 따라잡기 창 안이라 고리는 몇 개를 넘지 않는다 · 상한 RESUME_CHAIN_MAX · 되돌아오면 멈춤). 회차마다 한 번 셈.
   */
  const chainMemo = new Map();
  const resumeChainOf = (runId) => {
    const hit = chainMemo.get(runId);
    if (hit) return hit;
    const set = new Set();
    for (let cur = resumeOfRun(runId); cur && cur !== runId && !set.has(cur) && set.size < RESUME_CHAIN_MAX; cur = resumeOfRun(cur)) set.add(cur);
    if (chainMemo.size > 64) chainMemo.clear();
    chainMemo.set(runId, set);
    return set;
  };
  /*
   * 지난 판정 한 벌(basis) — 점수 · 시각 · 실패 목록 · 항목(저장 모양) · 그 판정을 낸 회차(run — 모르면 null). 저장 칸: prev_score · prev_at · prev_fails · prev_items · prev_run,
   * 못 읽은 행의 '그 지난 판정이 견준 판정' 은 prev_base(JSON 한 칸 — 적재만 읽는다).
   */
  const EMPTY_BASIS = Object.freeze({ score: null, at: null, fails: '', items: '[]', run: null });
  const NO_SKIP = new Set();
  /** 판정된 행 자기 결과 — 저장 모양은 이번 결과와 같은 함수(storeItem) · 수명 항목의 읽은 칸(f) · 표 근거(ls · lh)도 함께 옮긴다(병합 v3.79 — 지난 판정은 다시 판정하지 않는다). */
  const ownBasisOf = (p) => ({ score: p.score ?? null, at: p.at ?? null, fails: storedFailsOf(parseItems(p.items)), items: JSON.stringify(toRaw(p.items).map(storeItem)), run: p.run_id ?? null });
  /** 행이 들고 있는 지난 판정(prev_*). */
  const storedBasisOf = (prev) => ({ score: prev.prev_score ?? null, at: prev.prev_at ?? null, fails: prev.prev_fails || '', items: prev.prev_items || '[]', run: typeof prev.prev_run === 'string' && prev.prev_run ? prev.prev_run : null });
  /** 못 읽은 행의 prev_base(JSON) — 손으로 고친 DB · 옛 행(빈 칸)은 빈 판정. */
  const baseBasisOf = (p) => {
    let o = null;
    try { o = p.prev_base ? JSON.parse(p.prev_base) : null; } catch { o = null; }
    if (!isPlain(o)) return EMPTY_BASIS;
    return { score: intOrNull(o.score), at: intOrNull(o.at), fails: typeof o.fails === 'string' ? o.fails : '', items: typeof o.items === 'string' ? o.items : '[]',
      run: typeof o.run === 'string' && RUN_ID_RE.test(o.run) ? o.run : null };
  };
  const basisJson = (b) => (!b || (b.score == null && b.at == null && b.items === '[]' && !b.fails) ? '' : JSON.stringify({ score: b.score, at: b.at, fails: b.fails, items: b.items, run: b.run }));
  /**
   * '지난 판정'(지난 점검 대비 · 새로 실패 · 못 읽은 대상의 알려진 실패가 견주는 기준) — **판정 코어 하나**(적재만 정하고 저장 · 조회는 저장된 prev_* 를 읽는다:
   * 전체 현황 delta · 항목별 · 항목 상세 · 대상 상세 · 못 읽은 대상의 지난 판정이 같은 기준).
   *
   * 규칙(반증 11회차 S11-1 · 사용자 결정 '(a) 끊긴 회차는 지난 판정 기준에서 뺌' + 12회차 S12-1 · S12-2) — 대상 하나 · 이번 결과 X(회차 R)에 대해
   *  · J = X 앞의 가장 새 판정(어느 회차든) · J 의 기준 = J 가 견준 판정(J 를 넣을 때 이 규칙으로 정한 것).
   *  · X 가 판정됨(ok): R 이 잇는 끊긴 회차 고리(skip — 같은 슬롯 한 번 더)가 J 를 냈으면 J 의 기준 · 아니면 J.
   *    (끊긴 회차가 이미 점검한 대상의 '새로 실패 · 지난 대비' 가 20분 전 자기 결과와 견주어 0 이 되던 것 — S11-1. 고리 전체 — S12-2.)
   *  · X 가 못 읽음 · 겹침: J(가장 새 판정 — 못 읽음이 알려진 실패를 가리지 않게 · 5축 1-8) — 그리고 J 의 기준을 prev_base 에 함께 둔다.
   *    (S12-1: 예전에는 여기서도 끊긴 회차의 J 를 건너뛰어, 끊긴 회차가 방금 판정한 높음 실패가 '알려진 실패' 에서 사라지고 다음 주 회차가 지난주와 견주었다.)
   * 직전 행(prev)에서 J · J 의 기준을 읽는다: 판정된 행이면 J = 그 결과 · 기준 = 그 행의 prev_* / 못 읽은 행이면 J = 그 행의 prev_* · 기준 = prev_base.
   * 그래서 끊긴 회차 고리 사이에 못 읽음이 끼어도(고리 안 회차의 못 읽음 · 사이에 낀 수동 회차의 못 읽음) 그 앞의 온전한 판정을 잃지 않는다.
   * 끊긴 회차의 결과 자체(최신 판정 · 이력)는 그대로 둔다 — 한 번 더가 닿지 못한 대상은 그 결과가 최신이고, 다음 주 회차는 그것과 견준다.
   * 수동 회차 · 다음 주 회차는 건너뛰지 않는다(skip 이 빈 집합 — 사람이 다시 돌린 것 · 끊긴 회차의 대상 결과도 그 대상의 온전한 판정이다).
   * 옛 행(prev_run 이 없음)은 출처를 모르니 건너뛰지 않는다(예전 동작).
   * @param {object|null} prev 직전 행
   * @param {Set<string>} skip 이번 회차가 잇는 끊긴 회차 고리(resumeChainOf)
   * @param {boolean} judged 이번 결과가 판정됐는가(state === 'ok')
   * @returns {{ basis: { score: number|null, at: number|null, fails: string, items: string, run: string|null }, base: object|null }} base — 못 읽은 결과만(prev_base 로 저장)
   */
  function prevBasisOf(prev, skip = NO_SKIP, judged = true) {
    if (!prev) return { basis: EMPTY_BASIS, base: null };
    const ok = prev.state === 'ok';
    const newest = ok ? ownBasisOf(prev) : storedBasisOf(prev);
    const under = () => (ok ? storedBasisOf(prev) : baseBasisOf(prev));
    if (!judged) return { basis: newest, base: under() };
    return { basis: newest.run != null && skip.has(newest.run) ? under() : newest, base: null };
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
        // retryStopped(계약 C11) — 실행기가 정한 선택을 그대로 적는다(정확히 true 일 때만 1 · 문자열 'true' · 1 · 없음은 0). 뜻(수동 전체 회차에만)은 실행기가 정한다.
        st.runBegin.run(id, t, a.trigger, cleanValue(a.actor).slice(0, 80), planned, JSON.stringify(skipped), resumeOf, a.retryStopped === true ? 1 : 0);
      });
      resumeMemo.set(id, resumeOf);
      chainMemo.delete(id);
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
    // '지난 점검 대비' 는 지난 **판정된** 회차와 견준다 — 못 읽은 회차 · 이 회차가 잇는 끊긴 회차 고리(같은 슬롯 한 번 더)가 끼어도 비교 기준이 사라지지 않게(prevBasisOf 하나)
    // 지난 판정의 항목(원래 결과) — '새로 실패' · 예외를 얹은 지난 점수 · 못 읽은 대상의 지난 판정(5축 1-8)에 쓴다.
    // 끊긴 회차를 건너뛰는 것은 이번 결과가 판정됐을 때만(S12-1) — 고리는 그때만 센다
    const judged = state === 'ok';
    const { basis, base } = prevBasisOf(prev, prev && judged ? resumeChainOf(runId) : NO_SKIP, judged);
    const prevScore = basis.score; const prevAt = basis.at; const prevFails = basis.fails; const prevItems = basis.items;
    const itemsJson = JSON.stringify(items.map(storeItem));
    db.exec('BEGIN');
    try {
      st.upLatest.run(t.id, t.vcenterId, t.name, t.os, t.kind, t.guestOS, t.idStable ? 1 : 0, runId, at, ms, state, reason, admin == null ? null : (admin ? 1 : 0),
        sum?.score ?? null, sum?.scoreState ?? 'none', sum?.pass ?? null, sum?.fail ?? null, sum?.na ?? null, sum?.unread ?? null, sum?.exception ?? null, sum?.highFail ?? null,
        itemsJson, prevScore, prevAt, prevFails, ignored, prevItems, basis.run, basisJson(base));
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
  /*
   * 아래 넷(현황 · 항목별 · 항목 상세 · 대상 목록)은 생성기 코어 — 쪽 사이 · 긴 반복 사이에 `yield` 를 둔다(양보 판만 실제로 양보한다 · 동기 판은 그대로 잇는다).
   * 코어는 처음에 문맥(c — 설정 · 시각 · 수명 표 · 원천)을 잡고 그 뒤로 바깥 상태(life · lifeBasisAt · 설정)를 읽지 않는다(양보 중 바뀔 수 있다 · timeSlice 규약).
   */
  function* overviewGen(src, scope) {
    const c = viewCtx(src);
    const by = new Map();
    // 읽은 대상(ok)은 점수 · 판정 부족 · 관리자 아님 · 점수 없음 넷 중 하나로만 센다 — ok = scored + insufficient + noAdmin + noScore(반증 R3 · 시험이 등식을 본다)
    const tot = { targets: 0, ok: 0, unread: 0, busy: 0, scored: 0, insufficient: 0, noAdmin: 0, noScore: 0, highFail: 0, highFailTargets: 0, excluded: 0, gone: 0, unreadKnownHighFail: 0 };
    const reasons = {};
    const avg = { all: [0, 0], linux: [0, 0], windows: [0, 0] };
    const delta = [0, 0];
    for (const page of livePages(src.liveSum, scope)) {
      for (const r0 of page) {
        const r = eff(r0, c);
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
        if (r.state !== 'ok' && hasItems(jsonCol(r, c, 'prev_items')) && [...prevResOf(r, c)].some(([id, res]) => res === 'fail' && checkById.get(id)?.severity === 'high')) tot.unreadKnownHighFail += 1;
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
      yield;
    }
    // 범위 밖 행 — 항목 JSON 없이 수만(뺀 대상이면 뺀 대상으로 — 예전과 같은 순서)
    for (const page of ridPages(src.goneIds, PAGE_ROWS * 4)) {
      for (const g of page) {
        if (scope && !scope.has(g.vcenter_id)) continue;
        if (c.excl.has(g.target_id)) tot.excluded += 1; else tot.gone += 1;
      }
      yield;
    }
    const mean = ([sum, n]) => (n ? Math.round(sum / n) : null);
    const lr = src.lastRun.get();
    return {
      totals: tot,
      unreadReasons: Object.entries(reasons).sort((x, y) => y[1] - x[1]).slice(0, 20).map(([reason, n]) => ({ reason, n })),
      avg: { all: mean(avg.all), linux: mean(avg.linux), windows: mean(avg.windows), linuxN: avg.linux[1], windowsN: avg.windows[1] },
      delta: delta[1] ? Math.round((delta[0] / delta[1]) * 10) / 10 : null,
      byVcenter: [...by.values()].map((v) => ({ vcenterId: v.vcenterId, targets: v.targets, ok: v.ok, unread: v.unread, busy: v.busy, scored: v.scored, insufficient: v.insufficient, noScore: v.noScore,
        avg: v.scored ? Math.round(v.sum / v.scored) : null, highFail: v.highFail, highFailTargets: v.highFailTargets }))
        .sort((x, y) => (x.avg ?? 101) - (y.avg ?? 101) || x.vcenterId.localeCompare(y.vcenterId)),
      lastRun: lr ? runView(lr) : null,
      lifecycle: lifecycleSourceOf(c.life),
      lifecycleBasisAt: c.lifeBasisAt,
      limits: LIMITS_VIEW,
      generatedAt: c.now,
    };
  }
  function* checksGen(src, scope) {
    const c = viewCtx(src);
    const agg = new Map(CHECKS.map((k) => [k.id, { pass: 0, fail: 0, na: 0, unread: 0, exception: 0, newFail: 0 }]));
    let n = 0;
    for (const page of livePages(src.liveFull, scope)) {
      for (const r0 of page) {
        const r = eff(r0, c);
        if (r.state !== 'ok' || !counted(r)) continue;
        n += 1;
        // 지난 판정은 실패 항목이 있을 때만 푼다(결과는 같다 — '새로 실패' 는 지금 실패인 항목만 본다)
        let prev = null;
        for (const it of itemsOf(r, c)) {
          const x = agg.get(it.id);
          if (!x || !Object.hasOwn(x, it.result)) continue;
          x[it.result] += 1;
          if (it.result === 'fail') { prev ??= prevResOf(r, c); if (prev.get(it.id) === 'pass') x.newFail += 1; }
        }
      }
      yield;
    }
    return { checks: CHECKS.map((k) => ({ id: k.id, os: k.os, area: k.area, areaLabel: AREAS[k.area], severity: k.severity, title: k.title, ...agg.get(k.id) })), targets: n };
  }
  function catalogOf(id) {
    const k = checkById.get(id);
    return k ? { id: k.id, os: k.os, area: k.area, areaLabel: AREAS[k.area], severity: k.severity, title: k.title, expected: k.expected, why: k.why, fix: k.fix, readHow: k.readHow, basis: k.basis } : null;
  }
  /** 수명 항목의 '읽는 방법' 끝에 표 출처를 붙인다 — 화면이 이미 보이는 칸(점검 A5-01 · A5-02). lf — 그 조회가 잡은 수명 표. */
  const readHowFor = (cat, it, lf = life) => {
    if (!cat || !Object.hasOwn(LIFE_CHECKS, cat.id)) return cat?.readHow;
    if (!it) return `${cat.readHow} 지금 표: ${lifecycleSourceOf(lf).label}.`;
    // 표로 판정한 항목만(통과 · 실패 · 예외 · 표 때문에 못 읽음) — 출력에 없음 · 권한 부족 같은 못 읽음에는 붙이지 않는다
    const judged = it.life || it.result === 'pass' || it.result === 'fail' || it.result === 'exception';
    return judged ? `${cat.readHow} ${lifeBasisText(it.life || null, lf, { hasFields: !!it.fields })}.` : cat.readHow;
  };
  function* checkGen(src, scope, cat0) {
    const c = viewCtx(src);
    const id = cat0.id;
    const cat = { ...cat0, readHow: readHowFor(cat0, null, c.life) };
    const failing = []; const byVc = new Map(); const observed = new Map();
    let failN = 0;
    for (const page of livePages(src.liveFull, scope)) {
      for (const r0 of page) {
        if (r0.state !== 'ok') continue;
        const r = eff(r0, c);
        if (!counted(r)) continue;
        const it = itemsOf(r, c).find((x) => x.id === id);
        if (!it || it.result !== 'fail') continue;
        const v = byVc.get(r.vcenter_id) || { vcenterId: r.vcenter_id, fail: 0 };
        v.fail += 1; byVc.set(r.vcenter_id, v); failN += 1;
        const o = String(it.observed ?? '').slice(0, 120);
        observed.set(o, (observed.get(o) || 0) + 1);
        if (failing.length < FAILING_MAX) failing.push({ targetId: r.target_id, name: r.name, vcenterId: r.vcenter_id, observed: it.observed ?? null, newFail: prevResOf(r, c).get(id) === 'pass', at: r.at, lifeBasisAt: lifeBasisOf(it, r.at, c.lifeBasisAt) });
      }
      yield;
    }
    return { check: cat, byVcenter: [...byVc.values()].sort((x, y) => y.fail - x.fail), observedTop: [...observed.entries()].sort((x, y) => y[1] - x[1]).slice(0, 10).map(([value, n]) => ({ value, n })), failing, failingTruncated: failN > failing.length };
  }
  /*
   * 대상 목록 — 범위 밖 · 뺀 대상 목록은 범위 안 행 전부를 읽지 않는다(반증 R7: 모든 행을 읽어 범위 밖 3만에서 488ms):
   *  · 'gone'    : DB 범위 밖 행 **전부**(gone_at — rowid 쪽) + 설정이 범위를 좁힌 vCenter(끔 · 고른 대상만)의 범위 안 행(vCenter 로 · 대상 id 쪽).
   *  · 'excluded': 설정의 뺀 대상 id 로 한 행씩(기본 키 · 요약 칸 · 최대 LIMITS.exclusions — id PAGE_ROWS 개 쪽마다 yield · 반증 13회차 S13-1).
   * 어느 쪽이든 eff 로 같은 판정(gone · excluded)을 다시 걸러 — 결과는 모든 행을 읽고 거르는 것과 같다(시험이 무작위로 대조). 3만 행의 범위 밖 · 뺀 대상 목록도 조각 · 양보
   * (세 갈래 모두 한 조각에 읽는 행은 쪽 하나 — ossecDbg13S 가 조각마다 읽은 행 수를 잰다).
   */
  function* targetsGen(src, scope, p) {
    const c = viewCtx(src);
    const vc = p.vcenterId ? String(p.vcenterId) : null;
    const q = p.q ? cleanValue(p.q).slice(0, 80).toLowerCase() : '';
    // 모르는 state 값은 거르지 않는다(전체 목록 — 옛 화면 · 북마크 호환. 오류로 바꾸지 않는다).
    const stateF = ['ok', 'unread', 'busy', 'highfail', 'insufficient', 'noadmin', 'noscore', 'excluded', 'gone'].includes(p.state) ? p.state : null;
    const keep = (r) => {
      if (stateF === 'excluded') return r.excluded;
      if (stateF === 'gone') return r.gone && !r.excluded;
      if (!counted(r)) return false;   // 기본 목록은 집계와 같은 대상(뺀 대상 · 범위 밖은 그 거르기로 본다)
      if (stateF === 'highfail') return r.state === 'ok' && r.high_fail > 0;
      if (stateF === 'insufficient') return r.state === 'ok' && r.score_state === 'insufficient';
      if (stateF === 'noadmin') return r.state === 'ok' && r.score_state === 'noadmin';
      // 점수 없음 — 읽었지만 판정할 항목이 없음(해당 없음뿐 · 판정이 전부 예외). 현황 noScore 와 같은 판정(반증 2회차 T6)
      if (stateF === 'noscore') return r.state === 'ok' && r.score_state === 'none';
      if (stateF) return r.state === stateF;
      return true;
    };
    const rows = [];
    const take = (page) => {
      const out = [];
      for (const r0 of page) {
        if (scope && !scope.has(r0.vcenter_id)) continue;
        if (vc && r0.vcenter_id !== vc) continue;
        if (q && !r0.name.toLowerCase().includes(q)) continue;
        const r = eff(r0, c);
        if (keep(r)) out.push(r);
      }
      pushAll(rows, out);
    };
    if (stateF === 'gone') {
      for (const page of ridPages(src.goneSum, PAGE_ROWS)) { take(page); yield; }
      for (const [v, row] of Object.entries(c.cfg.vcenters)) {
        if (!row || row.mode === 'all') continue;
        for (const page of vcPages(src.vcLiveSum, v)) { take(page); yield; }
      }
    } else if (stateF === 'excluded') {
      // 뺀 대상 id 를 쪽마다(설정 순서 그대로 — 같은 값의 정렬 순서가 예전과 같다) · 쪽 사이 yield(S13-1 — 다른 갈래와 같은 꼴)
      for (const page of idPages(src.oneSum, c.excl)) { take(page); yield; }
    } else {
      for (const page of livePages(src.liveSum, scope)) { take(page); yield; }
    }
    const sorted = yield* stableSortGen(rows, (x, y) => (x.score ?? 1000) - (y.score ?? 1000) || x.name.localeCompare(y.name));
    // 1 이상 정수가 아니면 기본값(dbg1 f1-12 — 0 을 1 로 만들어 한 줄만 나왔다)
    const limit = Number.isSafeInteger(p.limit) && p.limit >= 1 ? Math.min(TARGETS_PAGE_MAX, p.limit) : 200;
    const offset = Math.max(0, Number.isSafeInteger(p.offset) ? p.offset : 0);
    return { total: sorted.length, offset, limit, rows: sorted.slice(offset, offset + limit).map(rowView) };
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

  /**
   * 조회 계획 — 검증(범위 · 관리자 판본 · 모르는 항목)은 여기서 바로 던진다(줄에 서기 전). 큰 집계는 { key, mk }(캐시 열쇠 · 생성기 코어), 작은 조회는 { direct }.
   */
  function planOf(a) {
    const scope = scopeOf(a.scope);
    const detail = a.detail === true;
    const needDetail = () => { if (!detail) throw bad('관리자만 볼 수 있는 내용입니다', 403, 'forbidden'); };
    switch (a.view) {
      case 'overview': return { key: memoKey('ov', scope), mk: (src) => overviewGen(src, scope) };
      case 'checks': return { key: memoKey('ck', scope), mk: (src) => checksGen(src, scope) };
      // 관리자 보기도 캐시(반증 2차 — check 100ms · targets 52ms 를 잇달아 부르면 health 가 시한을 넘겼다) · 키에 범위 · 인자
      case 'check': {
        needDetail();
        const cat0 = catalogOf(a.params?.id);
        if (!cat0) throw bad('모르는 항목입니다', 404, 'not-found');
        return { key: memoKey('c1', scope, String(a.params?.id ?? '')), mk: (src) => checkGen(src, scope, cat0) };
      }
      case 'targets': { needDetail(); const p = a.params || {}; return { key: memoKey('tl', scope, p), mk: (src) => targetsGen(src, scope, p) }; }
      case 'target': needDetail(); return { direct: () => target(scope, a.params?.id) };
      case 'runs': return { direct: () => ({ runs: st.runs.all().map(runView) }) };
      default: throw bad('모르는 보기입니다');
    }
  }
  /** 동기 판 — 주 연결에서 끝까지(시험 · 작은 입력). 서비스 호출은 queryAsync. */
  function query(a) {
    const pl = planOf(a);
    if (pl.direct) return pl.direct();
    return memoized(pl.key, () => drainGenerator(pl.mk(mainSrc)));
  }
  /*
   * 양보 판(S12-4) — 서비스 호출(main.js)이 쓴다. 캐시 · 세대 규칙:
   *  · 캐시는 같은 세대 · MEMO_MS 안이면 그 값(동기 판과 같은 캐시 — 같은 코어 · 같은 세대면 같은 값).
   *  · 같은 열쇠의 계산이 이미 줄에 있으면(아직 시작 전) 그것에 합류한다 — 시작할 때 잡는 스냅샷은 지금보다 새롭다. 이미 시작했으면 **그 뒤로 세대가 그대로일 때만** 합류한다
   *    (설정을 바꾼 직후의 조회가 바꾸기 전 스냅샷을 받지 않게).
   *  · 계산 중 세대가 바뀌면(적재 · 설정 · 다시 판정) 끝난 값은 돌려주되 캐시에 남기지 않는다(그 값의 세대는 이미 지났다).
   *  · 읽기 연결 하나에 트랜잭션은 하나 — 계산은 한 번에 하나씩 줄을 선다(합류 덕에 줄은 열쇠 수를 넘지 않는다). health · 적재는 이 줄과 무관하게 조각 사이에 돈다.
   *  · 계산과 계산 사이에는 루프 한 바퀴(nextLoopTurn — 새 I/O 차례)를 둔다: 읽기 트랜잭션이 열려 있는 동안은 WAL 을 처음부터 다시 쓰지 못한다(체크포인트가
   *    읽는 쪽의 스냅샷 너머를 옮기지 못함). 조회가 쉼 없이 이어지면(일부러 만든 최악 — 조회 고리 8개) 읽는 쪽 없는 커밋이 끼지 않아 WAL 이 15초에 255MB 까지
   *    컸다(실측). 사이 한 바퀴에 들어온 적재 커밋이 읽는 쪽 없이 체크포인트한다. 커진 WAL 파일은 db.js 의 journal_size_limit 이 다시 시작할 때 자른다.
   *  · 읽기 연결이 없으면(시험의 옛 부르는 쪽) 동기 판과 같다(한 덩어리 — 스냅샷 없이 양보하지 않는다).
   */
  const inflight = new Map();   // 열쇠 → { started, gen, at, p }
  let readTail = Promise.resolve();
  const withRead = (fn) => { const p = readTail.then(fn); readTail = p.then(nextLoopTurn, nextLoopTurn); return p; };
  const memoHit = (key) => { const t = now(); const m = memo.get(key); return m && m.gen === gen && t - m.at >= 0 && t - m.at < MEMO_MS ? m : null; };
  const memoPut = (key, v, g, at) => { if (g !== gen) return; if (memo.size > 200) memo.clear(); memo.set(key, { v, gen: g, at }); };
  function queryAsync(a) {
    let pl;
    try { pl = planOf(a); } catch (e) { return Promise.reject(e); }
    if (pl.direct) { try { return Promise.resolve(pl.direct()); } catch (e) { return Promise.reject(e); } }
    const hit = memoHit(pl.key);
    if (hit) return Promise.resolve(hit.v);
    const f = inflight.get(pl.key);
    if (f && (!f.started || f.gen === gen)) return f.p;
    const ent = { started: false, gen: -1, at: 0, p: null };
    ent.p = withRead(async () => {
      const again = memoHit(pl.key);   // 줄에서 기다리는 사이 같은 세대의 값이 들어왔다
      if (again) return again.v;
      if (!readSrc) { ent.started = true; ent.gen = gen; ent.at = now(); const v = drainGenerator(pl.mk(mainSrc)); memoPut(pl.key, v, ent.gen, ent.at); return v; }
      // 이 연결은 읽기만 하고 트랜잭션은 이 줄에서만 연다 — 앞 계산이 닫지 못한 것이 남았으면(COMMIT · ROLLBACK 이 둘 다 던진 드문 경우) 되돌리고 연다(이후 조회가 영영 실패하지 않게)
      if (readDb.isTransaction === true) { try { readDb.exec('ROLLBACK'); } catch { /* 이미 끝남 */ } }
      readDb.exec('BEGIN');
      try {
        // 같은 동기 구간에서 세대 · 시각을 잡고 코어의 첫 조각(설정 · 첫 쪽 읽기 — 이 읽기가 스냅샷을 연다)을 돈다. 주 연결의 쓰기는 같은 루프의 동기 구간이라 그 사이에 끼지 않는다.
        ent.started = true; ent.gen = gen; ent.at = now();
        const v = await drainGeneratorSliced(pl.mk(readSrc), sliceMs);
        memoPut(pl.key, v, ent.gen, ent.at);
        return v;
      } finally {
        try { readDb.exec('COMMIT'); } catch { try { readDb.exec('ROLLBACK'); } catch { /* 이미 끝남 */ } }
      }
    }).finally(() => { if (inflight.get(pl.key) === ent) inflight.delete(pl.key); });
    inflight.set(pl.key, ent);
    return ent.p;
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
  return { health, run, ingest, query, queryAsync, config, maybeDailyRejudge };
}
