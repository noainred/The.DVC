/**
 * 게스트 조회 실제 OS 저장소 — VM별 1행, vmId 키로 upsert. 게스트에서 읽은 실제 OS와 ESXi 보고 guestOS의 불일치 여부 보관.
 *
 * v3.69(실제 OS 3단계): 원본을 `os-inventory.db` 의 `vm_os_guest` 표로 옮겼다(inventory/osDb.js). 바뀐 행만 트랜잭션 하나로 쓴다(2초 묶음 · 종료 직전 동기 저장).
 *   - `os-inventory.json` 은 **DB 의 내보내기본**으로 계속 갱신한다(바뀐 뒤 30초 묶음 · 종료 직전) — 포탈 백업(CONFIG_DIR 의 JSON)에 최신 결과가 실리고,
 *     이전 판으로 되돌려도 그 판이 최신 값을 읽는다(5축 점검 F6 · 반증 A-3: 들여온 시점에 멈춘 JSON 을 되돌린 판이 읽고 쓰면 다시 올렸을 때 옛 OS 로 돌아갔다).
 *   - 들여오기(importOsJson): 기동 · DB 로 옮길 때. 파일 **내용**(sha256)이 마지막으로 쓰거나 들여온 그대로면 읽을 것이 없다(v3.76.1 — 수정 시각 · inode 관문은
 *     바뀐 파일을 건너뛰었다). 다르면 마지막 표지(`json_imported_at` · `json_export_sq`) · 그 VM 의 삭제 표지 **뒤에 쓰인 레코드만**
 *     (그 전 레코드는 이미 DB 에 있다 — DB 에서 지운 행이 되살아나지 않게) · 칸 묶음별로 합친다(mergeStored — 시도 칸은 레코드 표지가, OS 칸은 OS 칸 표지가
 *     나중인 쪽). 읽기 오류는 '들여옴' 으로 적지 않고, 깨진 파일은 보존본으로 옮긴다(107회차 '읽기 오류 ≠ 손상').
 *   - v3.76.1 쓰기 순서 표지: 레코드마다 { wt, sq }(쓴 순서 — DB 칸 wt · sq · JSON 칸 wt · sq)와 OS 칸 표지(OS 칸을 마지막으로 정한 쓰기 — ok_wt · ok_sq · JSON owt · osq).
 *     API · 엣지 push 의 레코드 모양에는 싣지 않는다. '뒤에 쓰였나' · 저장소끼리 병합은 시각이 아니라 이 표지로 본다 — 같은 밀리초에 쓴 레코드(main CI realOs369 S27) ·
 *     엣지가 보낸 레코드(시도 시각은 예전)를 건너뛰지 않고, 벽시계가 뒤로 가도(NTP 정정) 새 결과가 옛 결과에 지지 않게(반증 H3). 표지가 없는 옛 레코드는 at(OS 칸은 okAt) · 순번 0.
 *     **표지는 순서만 말한다** — 관측 시각(at · okAt · errorAt)은 벽시계 그대로 찍는다(반증 4회차 K1: 표지 바닥을 시각에도 쓰자 미래 값 하나가 모든 조회 시각을 밀었다).
 *     이 프로세스가 쓴 것은 나중에 읽어 들인 다른 프로세스의 기록보다 나중이다(한 설정 폴더에 기록자는 하나) — DB 로 옮길 때 · 미룬 들여오기 · 다시 읽기에서
 *     바닥을 그 기록 위로 올리고 이 프로세스의 표지를 다시 매긴다(반증 4회차 K2). 내보내기 표지는 DB 가 흡수한 파일의 가장 큰 레코드 표지로 **정한다**(내보낼 때 · 들여올 때 ·
 *     **DB 저장이 성공할 때** — 반증 H2 · 늘기만 하게 두지 않는다 — 반증 5회차 L1). 읽지 못한 파일이 있는 동안 쓴 것은 미룬 표시(행 pa · po · 그 파일 식별 pend_file ·
 *     삭제 표지의 pd)로 DB 에 남기고(그 파일이 다시 읽혀 들여올 때 이긴다 — 재시작 뒤에도 · 반증 5회차 L5) 그 파일을 다 들여오면 내린다. 들여오기의 상태는 트랜잭션이
 *     커밋된 뒤에만 바꾼다(L2). 삭제 표지 자체는 **늘** 남긴다(표지가 내려간 뒤 옛 사본을 되돌려도 지운 VM 을 되살리지 않게 — 반증 6회차 N2 · 보관 400일).
 *     기동 들여오기의 트랜잭션이 실패하면 JSON 모드로 떨어지지 않고 DB 로 돌며 미룬다(6회차 N3-c).
 *   - DB 를 못 열면(node:sqlite 없음 · 손상 · 권한 · 잠금) 예전처럼 JSON 으로 돈다. 읽기 · 저장 때 DB 로 옮길 때인지 다시 보고(trySwitch — 실패하면 30초부터 두 배씩 10분 간격),
 *     옮길 때 JSON 에서 바꾼 것은 DB 행과 합쳐 쓰고 지운 것은 DB 에서도 지운다(switchToDb — 읽지 못한 파일이 있어도 옮긴다 · 그 파일은 덮지 않는다).
 *     DB 저장이 실패하면 JSON 에 남기고 다시 시도한다. 한 설정 폴더(CONFIG_DIR)를 두 포탈이 함께 쓰는 구성은 지원하지 않는다(반증 5회차 L4).
 *   - 조회 성공이 직전 OS 와 다르면 변경 이력(`vm_os_change` · src 'guest')에 1행(DB 일 때만 — guestOsChanged).
 * API(upsertOs · getOsResults · getScanInfo · osSummary · pruneMissing)와 레코드 모양은 그대로다. 엣지 push(guestRecordsAll)에만 그 결과를 낸 VM 의 고유 ID(uuid)를 덧붙인다 — 중앙이 같은 VM 인지 견준다.
 */

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { config, loadVcenterConfig, vcenterRegistryUnknown } from '../config.js';
import { identifyGuest, guestKindName, configKindOf, configDiffers, confidentId, differentOs } from './osIdentity.js';   // v3.73(실제 OS 5단계): 옛 osDetect.classifyOs(계열 글자 비교)를 판정 코어 한 벌로 합쳤다
import { atomicWriteFileSync, corruptBackupPath } from '../util/atomicWrite.js'; // v2.582 ARCH-3: 상태 파일도 원자 쓰기 · 손상본 보존 경로
import { registerExitFlush } from '../util/exitFlush.js'; // v2.582 ARCH-4: 디바운스 저장은 종료 시 동기 flush 를 등록한다
import { unreadVcenterReasons } from '../metrics/unreadVcenters.js'; // v2.742(VC-04): '지금 읽히지 않는 vCenter' 판정은 샘플러와 한 벌(잎 모듈)
import { inRetryWindow } from '../util/jsonFileRead.js';   // 11d: 재시도 간격 판정은 공용 하나(시계 역행 — 125회차 F2)
import { osDb, osDbError, inTx, metaGet, metaSet, osKeyOf, t } from './osDb.js';

const FILE = () => path.join(config.configDir, 'os-inventory.json');
/**
 * v3.76.1 바닥 옆 파일(R11 · 반증 10회차 U2) — `<쓴 순서>:<순번>` 한 줄(이 프로세스가 준 · 아는 가장 큰 표지 이상). JSON 맵 **밖**이라 옛 판이 모른다
 *   (v3.68.0 이하는 맵의 모든 키를 VM 으로 읽는다 — 반증 9회차 U1). 레코드가 하나도 없는 파일(모든 VM 을 지운 뒤 — 첫 레코드 칸 ff 를 실을 곳이 없다 · U2)과
 *   옛 판이 JSON 을 다시 쓴 뒤(ff 가 사라진다)에도 남는다. JSON 보다 **먼저** 쓴다(그 사이 종료하면 옆 파일이 앞선다 — 바닥은 올리기만 한다).
 *   백업 대상이 아니다(.json 이 아니다 — 되돌린 옛 JSON 옆에도 이 기계가 아는 바닥이 남는다).
 */
const SIDE = () => `${FILE()}.floor`;   // JSON 모드 적재(readJson)와 DB 를 열 때(loadFromDb — 반증 11회차 V1) 읽는다
/** DB 일 때 JSON 내보내기 묶음 간격. */
const EXPORT_DELAY_MS = 30_000;
/** 평소 삭제 표지 보관 기간(R7) — 그보다 오래 전에 떠 둔 JSON 사본을 되돌리면 그때 이미 지운 VM 이 다음 정리까지 보일 수 있다(남긴 것 · 1년 넘게 — 연 단위 백업 하나를 덮게). */
const TOMB_KEEP_MS = 400 * 86_400_000;

let map = null;          // vmId -> record
let mode = null;         // 'db' | 'json'
let wt = null;           // DB 저장 타이머
let et = null;           // JSON 내보내기 타이머(DB 일 때)
const keyOf = new Map(); // vmId -> VM 열쇠(osKeyOf — instanceUuid 또는 'vm:<vmId>'). 레코드 모양을 바꾸지 않으려고 따로 둔다.
const stamps = new Map(); // v3.76.1 vmId -> 쓰기 순서 표지 { wt, sq }(머리 주석). 레코드 모양(API · 엣지 push)을 바꾸지 않으려고 따로 둔다.
const ostamps = new Map(); // v3.76.1 vmId -> OS 칸 표지(OS 칸을 마지막으로 정한 쓰기의 표지). OS 를 읽은 적이 없으면 없다.
/** v3.76.1 이 프로세스가 JSON 모드에서 쓴 VM(시도 칸 · OS 칸) — 나중에 읽어 들인 다른 프로세스의 기록보다 나중이다(DB 로 옮김 · 다시 읽기 — 반증 4회차 K2). */
const ownAtt = new Set();
const ownOs = new Set();
/*
 * v3.76.1 미룬 동안 쓴 것(반증 5회차 L5 — 메모리에만 두면 재시작이 잃었다). JSON 을 읽지 못한 동안(importPending) 쓴 시도 칸 · OS 칸은 그 파일의 어느 기록보다 나중이다 —
 *   그 동안 그 파일은 아무도 쓰지 않는다(writeJson 이 막는다 · 기록자는 하나). DB 칸 pa · po 에 남기고(rowArgs · 기동 때 읽음) 그 동안 지운 것의 삭제 표지에 pd 를 단다.
 *   믿을 때(trustPending — 이 프로세스의 미룸이면 늘 · 앞 프로세스의 것은 그 미룸이 시작된 파일 식별 pend_file 이 이 프로세스의 미룸이나 지금 파일과 같을 때)
 *   들여오기에서 표지와 무관하게 이긴다. 식별이 다르면(그 사이 다른 프로세스가 JSON 모드로 다시 썼을 수 있다) 표지로 가른다. 들여오기가 끝나면 표시를 내린다.
 *   R7(반증 6회차 N3-a · N3-d): 이 프로세스의 미룸은 첫 쓰기 트랜잭션에서 DB 의 표시에 잇거나(같은 파일) 앞 것을 내리고 새로 적는다(notePending) — 예전에는 옛 식별을
 *   그대로 두어 이 프로세스의 쓰기까지 믿지 못했고('?' 로 시작 · 지우기가 실패해 남은 식별), '?' 는 같은 프로세스에서도 믿지 못했다.
 */
const pendAtt = new Set();
const pendOs = new Set();
/** 앞 프로세스가 남긴 미룬 표시(DB) — 이 프로세스의 미룸이 그것을 잇기(같은 파일) 전에는 따로 둔다(다른 파일이면 표지로 가르게 내린다 — 반증 6회차 N3-d · R7). */
const prevAtt = new Set();
const prevOs = new Set();
let pendSession = null;   // 이 프로세스의 미룸이 시작될 때 그 파일의 식별(fileIdOf — 모르면 '?' · 나중에 상태가 읽히면 그것으로) · 미룸이 아니면 null
let pendMine = false;     // DB 의 미룬 표시가 이 프로세스의 지금 미룸을 담는다(notePending 이 잇거나 새로 시작했다) — 미룸이 끝나면 내린다
/*
 * R7(반증 6회차 N3-c): 들여오기 트랜잭션이 실패하면(디스크 가득 · 잠금) 계산한 병합을 메모리에 얹고 '저장하지 않은 변경' 으로 둔다(adoptRedo — 보통 저장 · 실패 폴백이 맡는다).
 *   예전에는 JSON 모드로 떨어져 그 파일의 옛 값 · 지운 VM 을 보였고, 그 사이 쓴 것이 파일 식별을 바꿔 앞 미룸의 표시를 믿지 못했다. 메모리가 그 파일을 다 담으므로 실패 폴백이 JSON 을
 *   다시 써도 잃는 것이 없다 — 얹은 것뿐(그 뒤 바뀐 것 없음)이면 다시 쓰지 않는다(redoOnly). 그 저장이 성공하면 그 파일을 흡수했다고 적고 미룬 표시를 내린다(redoMark).
 */
const redoIds = new Set();
const redoOnly = new Set();
let redoMark = null;           // { hash, fmax, stale } — 얹은 파일(그 저장이 성공하면 markFile · 그 사이 폴백이 파일을 다시 썼으면 stale — 표지는 새 파일의 것)
let fileMax = null;            // v3.76.1 디스크의 JSON(마지막으로 쓰거나 다 흡수한 그 내용)의 가장 큰 레코드 표지 — 내보내기 표지가 이것이 된다(setMark)
const dirty = new Set();
const removed = new Set();
const goneAt = new Map();      // v3.76.1 vmId -> 지운 때의 쓰기 순서 표지 — 읽지 못한 파일이 있는 동안(importPending) 지우면 DB 의 삭제 표지(vm_os_guest_gone)로 간다
const pendingChanges = [];
let jsonDirty = false;          // JSON 모드에서 바뀐 것이 아직 파일에 없다
let importPending = false;      // 읽기 오류로 들여오기를 미뤘다 — 들여오기 전에는 내보내기로 원본을 덮지 않는다(5축 2회차 N4)
let foreignSeen = false;        // 우리가 쓰지 않은 JSON(다른 판 · 백업 복원 · 손상)을 처리했다 — DB 로 돈 뒤 다시 내보낸다(N5)
let lastError = '';             // 상태(osScanStatus)에 싣는 마지막 저장 오류
/*
 * 저장(flushNow)이 잇달아 실패한 횟수 — DB 를 다시 시도하는 간격을 10 · 20 · 40 · 80초로 늘린다(R7). 기동 들여오기가 실패해 얹은 것(VM 3만)을 디스크 가득 동안 10초마다 다시 쓰면
 *   한 번에 약 250ms(실측 · 6천은 약 55ms)씩 이벤트 루프를 멈췄다. 성공하면 0 — 그 뒤 첫 실패는 다시 10초.
 *   간격 안에 새로 바뀐 것은 DB 를 건너뛰고 폴백 JSON 에만 곧바로 쓴다(반증 7회차 — 간격만 늘리면 새 결과가 최대 80초 동안 메모리에만 있어 비정상 종료에 잃었다 · main 은 10초).
 */
let persistFails = 0;
let rt = null;                 // DB 다시 시도 타이머(늘린 간격) — 이것이 울릴 때만 DB 를 다시 시도한다(묶음 · 내보내기 타이머는 폴백만 · 종료 직전 저장은 예외).
                               //   벽시계로 가르지 않는다(시계가 뒤로 가면 다시 시도가 그만큼 밀렸다)
let fbGen = -1;                // 마지막으로 폴백 JSON 을 쓴 때의 gen — 그 뒤 바뀐 것이 없으면 다시 쓰지 않는다
/*
 * 폴백 JSON 쓰기는 FALLBACK_GAP 에 한 번까지(반증 7회차 S1 — 간격 안의 새 결과마다(묶음 2초) VM 3만(12MB)을 통째로 다시 써 120초에 60회 · main 은 실패마다 = 10초에 한 번).
 *   쓴 뒤 그 간격 동안 바뀐 것은 간격 끝에 한 번 쓴다(새 결과는 늦어도 간격 + 묶음 안에 디스크에 — R36). 쓰기가 실패해도(디스크 가득) 간격은 같다. 종료 직전 저장은 기다리지 않는다.
 */
let ft = null;
let fbWant = false;
const FALLBACK_GAP = 10_000;
const PERSIST_RETRY_MIN = 10_000;
const PERSIST_RETRY_MAX = 80_000;
let gen = 0;                    // v3.73(5단계): 레코드가 바뀔 때마다 1 — 엣지 push(agent/osScanPush.js)가 '바뀐 것이 있는가' 를 본다
/** DB 로 옮기기 재시도 간격 — 열렸는데 옮기기(들여오기 · 지우기)가 실패하면 30초부터 두 배씩 10분까지(반증 2회차 N4: 간격 없이 읽기마다 JSON 3MB 를 다시 썼다). */
const SWITCH_BACKOFF_MIN = 30_000;
const SWITCH_BACKOFF_MAX = 600_000;
let switchRetryAt = 0;
let switchWait = 0;   // 그 간격의 길이(switchBackoff 는 건 직후 두 배가 되므로 따로 둔다 — inRetryWindow)
let switchBackoff = SWITCH_BACKOFF_MIN;

const str = (v, n = 256) => (typeof v === 'string' ? (v.length > n ? v.slice(0, n) : v) : '');
// 안전한 정수만 — 2^53 을 넘는 값을 INTEGER 칸에 넣으면 다음 읽기(guestAll)가 ERR_OUT_OF_RANGE 로 던져 DB 모드가 영구히 막혔다(v3.76.1 반증 F3 — 파일의 at · wt · sq).
const num = (v) => { if (typeof v !== 'number' || !Number.isFinite(v)) return null; const n = Math.trunc(v); return Number.isSafeInteger(n) ? n : null; };
/** 관측 시각 — 안전한 정수이고 Date 범위(±8.64e15) 안. 밖이면 null(화면 · CSV 의 new Date(at).toISOString() 이 RangeError 로 던지지 않게 · 반증 4회차). */
const tnum = (v) => { const n = num(v); return n != null && Math.abs(n) <= 8.64e15 ? n : null; };

/*
 * v3.76.1 쓰기 순서 표지 — { wt: 쓴 순서(ms 눈금), sq: 같은 눈금 안 순번 }. 순서는 (wt, sq) 사전식. **순서만 말한다** — 관측 시각(at · okAt · errorAt)은 벽시계 그대로다
 *   (반증 4회차 K1: 바닥을 시각에도 쓰자 미래 값 하나가 그 뒤 모든 조회 시각을 미래로 밀었다 — 화면 · 재조회 선정 · 엣지 반영 · 이력 · 재시작해도 그대로).
 *   wt = max(지금, 바닥). 바닥은 적재한 표지 · 행 · 레코드 · 삭제 표지(+1)와 JSON 모드의 파일 수정 시각(+1초) — 벽시계가 뒤로 가도(NTP 정정) 새 표지가 앞선 것보다
 *   나중이게(반증 H3). 바닥 근거는 **지금과 견주어 버리지 않는다**(반증 5회차 L1: 지금 + 하루를 넘는 근거를 버리자 미래에 멈춘 내보내기 표지 아래로 JSON 모드의
 *   쓰기가 모두 걸렀다 — 표지는 순서만이라 앞서 있어도 해가 없다). 바닥 근거는 시도 칸 표지와 OS 칸 표지 **둘 다**다(R7 — OS 칸 표지가 앞서 있으면 옮기기 · 미룬
 *   들여오기에서 다시 매긴 OS 칸이 그것에 졌다). 한도는 STAMP_LIM(Date 범위 — 읽기 · 바닥 · 새 표지 모두 이하 · 2^53 에 닿지 않게).
 *   sq 는 이 프로세스 동안 늘기만 한다(시험의 _resetOsStore 는 순번 · 바닥을 0 으로 — 재시작 흉내 · 새 프로세스의 표지는 바닥이 가른다).
 *   근거가 한도에 있으면 쓴 순서는 한도에서 멈추고 **순번을 그 근거의 순번 위로** 올린다(반증 6회차 N1 — 새 프로세스는 순번이 1 부터라 한도의 레코드 하나가
 *   그 뒤 쓰기를 영구히 이겼다). 그 순번이 SQ_FOLLOW 를 넘으면(손상 · 손으로 고친 파일) 따라가지 않는다(다음 순번이 안전한 정수를 넘지 않게 — 남긴 것).
 *   표지가 없는 옛 레코드(옛 판이 쓴 JSON · 옛 행)는 시도 시각(at)을, OS 칸은 성공 시각(okAt)을 순번 0 으로 본다 — 예전 규칙과 같다.
 */
const STAMP_LIM = 8.64e15;
/** 바닥이 따라 올리는 순번의 한도 — 그 위의 순번은 따라가지 않는다(머리 주석 · 2^52 + 이 프로세스의 쓰기 수가 2^53 아래). */
const SQ_FOLLOW = 2 ** 52;
/** 표지의 쓴 순서 칸 — 0 이상 STAMP_LIM 이하의 정수만(그 밖은 없는 것 — 옛 규칙으로 시각을 본다). */
const wnum = (v) => { const n = num(v); return n != null && n >= 0 && n <= STAMP_LIM ? n : null; };
let sqNext = 0;
let floorWt = 0;
/** 시각 근거(JSON 모드의 파일 수정 시각 + 1초)의 가장 큰 값 — 한도에서는 순번이 시계라 이것도 순번 바닥이다(반증 8회차 T2: 쓴 순서 칸에만 걸어 한도에서는 듣지 않았다). */
let floorMs = 0;
const stampNow = (now = Date.now()) => {
  const w = Math.min(Math.max(num(now) ?? 0, floorWt), STAMP_LIM);
  floorWt = w;
  // 한도에 멈췄으면 쓴 순서가 더 늘지 않는다 — 순번이 시계 노릇을 한다(지금(ms)보다 작은 순번을 주지 않는다 · 반증 7회차 S4: 다른 프로세스가 내보낸 뒤 DB 에만 쓴 행(한도 · 더 큰 순번)을
  //   JSON 모드 프로세스는 모른다 — 파일의 최대 순번만 따라 올리면 그 뒤 쓴 것이 졌다. 이제 한도 밖과 같이 벽시계가 가른다(시계가 뒤로 가면 같은 남은 위험)).
  if (w >= STAMP_LIM) { const c = Math.max(num(now) ?? 0, floorMs); if (c > sqNext && c <= SQ_FOLLOW) sqNext = c; }
  return { wt: w, sq: ++sqNext };
};
/**
 * 이보다 작은 쓴 순서를 주지 않는다 — 다른 프로세스(재시작 전 · 다른 판)가 남긴 표지보다 **엄격히** 뒤에 쓰도록 적재한 것의 +1 과 그 순번(sq)을 준다.
 * +1 이 한도를 넘으면(근거가 한도에 있다) 쓴 순서는 한도에 두고 순번을 그 근거의 순번 위로 — 다음 표지가 (한도, 그 순번 + 1) 이상이다(반증 6회차 N1).
 */
const raiseFloor = (w, sq = 0) => {
  const n = num(w);
  if (n == null) return;
  if (n > STAMP_LIM) {
    floorWt = STAMP_LIM;
    const q = num(sq);
    if (q != null && q > sqNext && q <= SQ_FOLLOW) sqNext = q;
    return;
  }
  if (n > floorWt) floorWt = n;
};
/** 그 표지보다 엄격히 나중에 쓰도록 바닥을 올린다(없으면 그대로). */
const floorAfter = (s) => { if (s) raiseFloor(s.wt + 1, s.sq); };
const stampFrom = (wt, sq, at) => ({ wt: wnum(wt) ?? (wnum(at) ?? 0), sq: Math.max(0, num(sq) ?? 0) });
/** OS 칸 표지 — 저장된 칸(JSON owt · osq · DB ok_wt · ok_sq), 없으면 옛 레코드의 성공 시각(okAt · 순번 0), 그것도 없으면 null(OS 칸이 없다 — 있는 쪽이 이긴다). */
const ostFrom = (owt, osq, okAt) => (wnum(owt) != null ? { wt: wnum(owt), sq: Math.max(0, num(osq) ?? 0) } : (wnum(okAt) != null ? { wt: wnum(okAt), sq: 0 } : null));
/** b 가 a 보다 나중에 쓰였는가(같은 표지는 아니다). */
const laterStamp = (a, b) => b.wt > a.wt || (b.wt === a.wt && b.sq > a.sq);
const laterOf = (a, b) => (a && b ? (laterStamp(a, b) ? b : a) : (b || a || null));
const setOst = (id, o) => { if (o) ostamps.set(id, o); else ostamps.delete(id); };
const base = () => path.basename(FILE());
// ENOTREG 는 errno 가 아니다(readRegular 가 붙인다) — 무엇이 그 자리에 있는지 글로 보인다(반증 12회차 D2)
const errText = (e) => String(e?.code === 'ENOTREG' ? `ENOTREG — ${e.message}` : (e?.code || e?.message || e)).slice(0, 120);

/** DB 행 → 레코드(예전 JSON 레코드와 같은 모양). */
/**
 * 읽은 레코드의 계열 · 불일치를 지금 판정 코어로 다시 정한다(v3.73 — 저장된 칸은 옛 판정(classifyOs 'Rocky' · 계열 글자 비교)일 수 있다. Tools 로 확인된 VM 은
 * 다시 조회하지 않으므로 옛 값이 영영 남지 않게 읽을 때 맞춘다). 못 읽은 레코드(빈 OS)는 그대로.
 */
function normalized(rec) {
  if (!rec.os) return rec;
  rec.family = guestKindName(rec) || rec.family;
  rec.mismatch = computeMismatch(rec.esxiGuestOS, rec);
  return rec;
}

function recOfRow(r) {
  return normalized({
    vmId: r.vm_id, vmName: r.vm_name || '', vcenterId: r.vc || '', host: r.host || '', cluster: r.cluster || '',
    esxiGuestOS: r.esxi_guest_os || '',
    os: r.os || '', osId: r.os_id || '', osVersion: r.os_version || '', family: r.family || '',
    kernel: r.kernel || '', mismatch: r.mismatch === 1, error: r.error || '', at: tnum(r.at) ?? 0,
    okAt: tnum(r.ok_at),
    ...(tnum(r.error_at) != null ? { errorAt: tnum(r.error_at) } : {}),
  });
}

/** JSON 레코드(파일에서 읽은 것 — 형식을 믿지 않는다) → 정리한 레코드 또는 null. */
function recOfJson(id, v) {
  if (typeof id !== 'string' || !id || id.length > 300 || !v || typeof v !== 'object' || Array.isArray(v)) return null;
  return normalized({
    vmId: id, vmName: str(v.vmName, 200), vcenterId: str(v.vcenterId, 200), host: str(v.host, 200), cluster: str(v.cluster, 200),
    esxiGuestOS: str(v.esxiGuestOS), os: str(v.os), osId: str(v.osId, 64), osVersion: str(v.osVersion, 64), family: str(v.family, 64),
    kernel: str(v.kernel), mismatch: v.mismatch === true, error: str(v.error, 500), at: tnum(v.at) ?? 0,
    okAt: tnum(v.okAt),
    ...(tnum(v.errorAt) != null ? { errorAt: tnum(v.errorAt) } : {}),
  });
}

function rowArgs(rec, vkey = null, stamp = null, ostamp = undefined) {
  const id = rec.vmId;
  const s = stamp || stamps.get(id) || null;
  const o = ostamp === undefined ? (ostamps.get(id) || null) : ostamp;
  return [id, t(rec.vcenterId, 200), keyOf.get(id) || vkey || `vm:${id}`, t(rec.vmName, 200), t(rec.host, 200), t(rec.cluster, 200), t(rec.esxiGuestOS),
    t(rec.os), t(rec.osId, 64), t(rec.osVersion, 64), t(rec.family, 64), t(rec.kernel), rec.mismatch ? 1 : 0, t(rec.error, 500),
    num(rec.at), num(rec.okAt), num(rec.errorAt), num(s?.wt), num(s?.sq), num(o?.wt), num(o?.sq),
    pendAtt.has(id) ? 1 : null, pendOs.has(id) ? 1 : null];
}

/**
 * 두 레코드(같은 VM)를 칸 묶음별로 합친다 — OS 칸(os · osId · osVersion · family · kernel · okAt)은 **마지막 성공 시각(okAt)이 더 새로운 쪽**,
 * 시도 칸(이름 · 위치 · 설정값 · 오류 · at · errorAt)은 **마지막 시도 시각(at)이 더 새로운 쪽**. 불일치는 합친 값으로 다시 판정한다.
 * (반증 A-3: at 만 비교하면 옛 OS 를 남긴 채 at 만 새로운 실패 기록이 DB 의 새 OS 를 덮었다.)
 * v3.76.1: 두 시각이 **같으면** 쓰기 순서 표지(sa · sb)가 나중인 쪽 — 표지를 모르면(엣지 · 옛 판) 예전처럼 a. 같은 밀리초에 찍힌 두 쓰기를 늘 a 로 정하면
 *   JSON 모드에서 나중에 쓴 실패 기록(오류)이 DB 의 앞선 행에 묻혔다(main CI realOs369 S27 — 같은 ms 재현 20/20).
 */
function timeSources(a, b, sa, sb) {
  const bLater = !!(sa && sb && laterStamp(sa, sb));
  const okA = a.okAt ?? -1; const okB = b.okAt ?? -1;
  const atA = a.at || 0; const atB = b.at || 0;
  // 성공 시각이 둘 다 없으면(옛 레코드 — okAt 이전 판) 표지로 가르지 않는다: 옛 OS 를 가진 a 를 OS 없는 b 의 나중 쓰기가 지우지 않게(예전처럼 a).
  return { osB: okB > okA || (okB === okA && okA >= 0 && bLater), tB: atB > atA || (atB === atA && bLater) };
}
export function mergeGuest(a, b, sa = null, sb = null) {
  const { osB, tB } = timeSources(a, b, sa, sb);
  const osSrc = osB ? b : a;
  const tSrc = tB ? b : a;
  const out = {
    vmId: a.vmId, vmName: tSrc.vmName, vcenterId: tSrc.vcenterId || a.vcenterId, host: tSrc.host, cluster: tSrc.cluster, esxiGuestOS: tSrc.esxiGuestOS,
    os: osSrc.os, osId: osSrc.osId, osVersion: osSrc.osVersion, family: osSrc.family, kernel: osSrc.kernel,
    mismatch: false, error: tSrc.error, at: Math.max(a.at || 0, b.at || 0), okAt: osSrc.okAt ?? null,
    ...(tSrc.errorAt != null ? { errorAt: tSrc.errorAt } : {}),
  };
  out.mismatch = out.os ? computeMismatch(out.esxiGuestOS, out) : false;
  return out;
}
/**
 * v3.76.1 저장소끼리의 병합(DB 행 · 파일 레코드 · 메모리 — 같은 VM 의 두 기록) — 칸 묶음별로 **나중에 쓴 쪽**: 시도 칸은 레코드 표지(st), OS 칸은 OS 칸 표지(ost —
 *   OS 를 마지막으로 정한 쓰기). 관측 시각(at · okAt)으로 가르지 않는다 — 벽시계가 뒤로 가면 새 결과의 시각이 옛 결과보다 작다(반증 H3 · 4회차 K1 · K2).
 *   **관측끼리** 견주는 곳(엣지 결과)은 mergeGuest(시각)를 쓴다. 표지가 없는 쪽은 진다 · 둘 다 없으면 a.
 * @returns {{ rec: object, st: object|null, ost: object|null }}
 */
function mergeStored(a, b, A, B) {
  const tB = !!(B.st && (!A.st || laterStamp(A.st, B.st)));
  const osB = !!(B.ost && (!A.ost || laterStamp(A.ost, B.ost)));
  const tSrc = tB ? b : a; const osSrc = osB ? b : a;
  const rec = {
    vmId: a.vmId, vmName: tSrc.vmName, vcenterId: tSrc.vcenterId || a.vcenterId, host: tSrc.host, cluster: tSrc.cluster, esxiGuestOS: tSrc.esxiGuestOS,
    os: osSrc.os, osId: osSrc.osId, osVersion: osSrc.osVersion, family: osSrc.family, kernel: osSrc.kernel,
    mismatch: false, error: tSrc.error, at: tSrc.at || 0, okAt: osSrc.okAt ?? null,
    ...(tSrc.errorAt != null ? { errorAt: tSrc.errorAt } : {}),
  };
  rec.mismatch = rec.os ? computeMismatch(rec.esxiGuestOS, rec) : false;
  return { rec, st: tB ? B.st : (A.st || null), ost: osB ? B.ost : (A.ost || null) };
}
const sameRec = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** JSON 파일 바이트 — { kind:'none' } · { kind:'read-error', error } · { kind:'ok', buf }. */
const O_NONBLOCK = fs.constants.O_NONBLOCK || 0;
/**
 * 일반 파일만 막힘 없이 읽는다(max 바이트까지 · 0 이면 끝까지) — 그 자리가 FIFO · 장치면 O_NONBLOCK 없이 열거나 읽을 때 이벤트 루프가 멈춘다
 *   (반증 11회차 V2 — 옆 파일 · JSON 둘 다. JSON 자리는 main 부터 같았다). 일반 파일이 아니면 던진다(폴더는 EISDIR — 예전 readFileSync 와 같은 갈래). 선례 sshaccess/inbox.js.
 */
function readRegular(file, max = 0) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | O_NONBLOCK);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) {
      // 소켓은 여기 오지 않는다(열기가 ENXIO — 반증 13회차 F3)
      const what = st.isDirectory() ? '폴더' : st.isFIFO() ? '이름 있는 파이프' : st.isCharacterDevice() ? '문자 장치' : st.isBlockDevice() ? '블록 장치' : '알 수 없는 종류';
      throw Object.assign(new Error(`일반 파일이 아님: ${what}`), { code: st.isDirectory() ? 'EISDIR' : 'ENOTREG' });
    }
    if (!max) return fs.readFileSync(fd);
    const b = Buffer.alloc(max); const n = fs.readSync(fd, b, 0, max, 0);
    return b.subarray(0, n);
  } finally { try { fs.closeSync(fd); } catch { /* */ } }
}
function readJsonBuf() {
  try { return { kind: 'ok', buf: readRegular(FILE()) }; } catch (e) { return e?.code === 'ENOENT' ? { kind: 'none' } : { kind: 'read-error', error: e }; }
}
/** 바이트 → { kind:'corrupt', error } · { kind:'ok', obj }. */
function parseJsonBuf(buf) {
  let o;
  try { o = JSON.parse(buf.toString('utf8')); } catch (e) { return { kind: 'corrupt', error: e }; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { kind: 'corrupt', error: new Error('객체가 아님') };
  return { kind: 'ok', obj: o };
}
/** JSON 파일 읽기 — { kind:'none' } · { kind:'read-error', error } · { kind:'corrupt', error } · { kind:'ok', obj }. */
function readJsonFile() {
  const r = readJsonBuf();
  return r.kind === 'ok' ? parseJsonBuf(r.buf) : r;
}
/** 파일 내용의 동일성(sha256) — '우리가 마지막으로 쓰거나 들여온 그 내용인가'. 3만 VM(12.9MB) 약 10ms(실측 — 파싱은 약 30ms + 레코드 거르기). */
const hashOf = (data) => crypto.createHash('sha256').update(data).digest('hex');
/**
 * 파일 식별 — 미룬 표시를 믿을지 가른다(trustPending): 크기 · 수정 시각(ns). 권한만 고친 것(ctime)은 같은 파일이다(읽지 못한 원인 — 권한 · 소유자).
 * 장치 · inode 는 넣지 않는다(R7 — 다시 마운트(NFS · overlay · LVM 스냅숏)하면 바뀌어 같은 파일을 못 믿었다 · 내용을 바꾼 쓰기는 수정 시각이 바뀐다 · 시험 ㊿).
 * 상태를 못 읽으면 '?'(앞 프로세스가 남긴 것이면 못 믿는다). 내용(sha256)으로 가를 수 없다 — 읽지 못하는 동안 정한다.
 */
function fileIdOf(st = null) {
  try {
    const s = st || fs.statSync(FILE(), { bigint: true });
    return `${s.size}:${s.mtimeNs ?? Math.round(Number(s.mtimeMs) * 1e6)}`;
  } catch { return '?'; }
}
/**
 * 파일 수정 시각 + 1초를 바닥으로 — 내보내기는 쓰기 바로 뒤에 표지를 남기므로 이것이 그 표지를 덮는다(JSON 모드는 DB 의 표지를 읽을 수 없다 · 반증 H3).
 * 읽지 못하거나 깨진 파일도 — 레코드 표지를 모르니 이것만(다시 읽힐 때 이 프로세스가 그 사이 쓴 것이 그 파일의 레코드보다 나중이게 · 시험 ㉕).
 */
function raiseFloorFromMtime() {
  let t;
  try { t = Math.ceil(fs.statSync(FILE()).mtimeMs) + 1000; } catch { return; /* 없음 · 상태도 못 읽음 */ }
  raiseFloor(t);
  if (num(t) != null && t > floorMs) floorMs = t;   // 한도에서는 순번 바닥(stampNow · 반증 8회차 T2)
}
/** 옆 파일의 바닥(R11 — 위 SIDE). 없음 · 못 읽음 · 일반 파일 아님 · 형식이 틀림은 없는 것(첫 레코드 칸 · 수정 시각 바닥만 — R10 과 같다). 64바이트만 읽는다. */
function raiseFloorFromSide() {
  try { floorAfter(floorOf(readRegular(SIDE(), 64).toString('utf8'))); } catch { /* 없음 · 폴더 · FIFO · 못 읽음 */ }
}
let warnedSide = false;
/** 옆 파일 쓰기 — 실패해도 JSON 은 쓴다(결과가 바닥보다 중요하다 · 바닥은 첫 레코드 칸 · 수정 시각만 — R10 과 같다). 경고는 성공할 때까지 한 번. */
function writeSide() {
  try {
    atomicWriteFileSync(SIDE(), `${floorWt}:${sqNext}`, { mode: 0o600 });
    warnedSide = false;
  } catch (e) {
    if (!warnedSide) { warnedSide = true; console.warn(`[osStore] ${path.basename(SIDE())} 저장 실패(바닥은 파일 칸 · 수정 시각만): ${errText(e)}`); }
  }
}
/**
 * 파일의 바닥 칸 — 그 파일을 쓴 프로세스가 아는 가장 큰 표지(쓴 것 · 적재한 근거 — 삭제 표지 포함)를 **첫 레코드의 칸** `ff: "<쓴 순서>:<순번>"` 으로 싣는다(반증 8회차 T1).
 *   지운 레코드의 표지는 파일에 남지 않는다 — 그것이 바닥 근거의 전부였으면(한도 · 미래 표지) DB 를 못 연 다음 프로세스의 바닥이 DB 에만 있는 삭제 표지 아래였고,
 *   그 VM 을 다시 조회한 결과를 다음 기동이 걸렀다(시계가 뒤로 가지 않아도).
 *   레코드 밖(빈 이름 키)에 두지 않는다(반증 9회차 U1 — v3.68.0 이하는 이 파일이 저장소라 모든 키를 검증 없이 VM 으로 넣어 요약 수 · 목록에 가짜 행이 섰다).
 *   레코드의 모르는 칸은 옛 판이 모두 버리거나(recOfJson — v3.69~) 그대로 둔다(v3.68.0 이하 — 보이지 않는다). 레코드가 없으면 실을 곳이 없다 — 옆 파일(SIDE · R11)이 맡는다. 이 칸은 옆 파일을 쓰지 못했을 때의 대비다.
 */
function floorOf(v) {
  if (typeof v !== 'string' || v.length > 40 || !/^\d{1,16}:\d{1,16}$/.test(v)) return null;
  const i = v.indexOf(':');
  const w = wnum(Number(v.slice(0, i))); const q = num(Number(v.slice(i + 1)));
  return w != null && q != null ? { wt: w, sq: q } : null;
}
/** 파일의 가장 큰 표지 — 레코드의 시도 칸 · OS 칸 둘 다와 바닥 칸(바닥 근거 · 머리 주석 · 내보내기 표지가 아니다 — 그것은 레코드만). */
function fileTop(obj) {
  let mx = null;
  for (const v of Object.values(obj)) if (v && typeof v === 'object') mx = laterOf(laterOf(laterOf(mx, stampFrom(v.wt, v.sq, num(v.at) ?? 0)), ostFrom(v.owt, v.osq, num(v.okAt))), floorOf(v.ff));
  return mx;
}
/** JSON 모드 적재 — 파일의 레코드 표지(+1) · 수정 시각으로 바닥을 올린다. */
function raiseFloorFromFile(obj) {
  floorAfter(fileTop(obj));
  raiseFloorFromMtime();
}

/** JSON 모드에서 쓰는 읽기 — 못 읽으면 빈 맵. 읽기 오류면 importPending 을 세워 그 원본을 덮지 않는다(손상은 예전처럼 빈 목록 — 다음 저장이 덮는다). */
function readJson() {
  const out = new Map();
  stamps.clear(); ostamps.clear();
  raiseFloorFromSide();   // 파일이 없거나 · 읽지 못하거나 · 레코드가 없어도(R11 · U2)
  const r = readJsonFile();
  if (r.kind === 'read-error') { enterPending(fileIdOf()); raiseFloorFromMtime(); console.warn(`[osStore] ${base()} 를 읽지 못했습니다(${errText(r.error)}) — 원본을 덮지 않고 다시 읽어 봅니다`); return out; }
  if (r.kind !== 'ok') { if (r.kind !== 'none') { raiseFloorFromMtime(); console.warn(`[osStore] ${base()} 형식이 깨져 빈 목록으로 시작합니다`); } return out; }
  for (const [k, v] of Object.entries(r.obj)) {
    const rec = recOfJson(k, v);
    if (rec) { out.set(k, rec); stamps.set(k, stampFrom(v.wt, v.sq, rec.at)); setOst(k, ostFrom(v.owt, v.osq, rec.okAt)); }
  }
  raiseFloorFromFile(r.obj);
  return out;
}

let warnedPending = false;
function writeJson() {
  // 읽지 못한 원본을 덮지 않는다(5축 2회차 N4 · 반증 4회차 S2 · S5 — 내보내기뿐 아니라 DB 실패 폴백 · JSON 모드 저장도). 이번 변경은 메모리에 남고 다음 저장 때 다시 본다.
  if (importPending) {
    if (!warnedPending) { warnedPending = true; console.warn(`[osStore] ${base()} 를 아직 읽지 못해 이 파일을 덮지 않습니다(원본 그대로) — 읽히면 합쳐서 씁니다`); }
    return false;
  }
  writeSide();   // 바닥을 먼저(R11 — 위 SIDE)
  // 레코드마다 쓰기 순서 표지(wt · sq) · OS 칸 표지(owt · osq)를 함께 쓴다 — 옛 판은 모르는 칸이라 읽을 때 버린다(recOfJson 은 아는 칸만).
  const out = {};
  let mx = null; let ff = `${floorWt}:${sqNext}`;   // 바닥 칸(floorOf — 이 프로세스가 준 · 아는 가장 큰 표지 이상) — 첫 레코드에만
  for (const [k, r] of (map || new Map())) {
    const s = stamps.get(k); const o = ostamps.get(k);
    out[k] = s || ff ? { ...r, ...(s ? { wt: s.wt, sq: s.sq, ...(o ? { owt: o.wt, osq: o.sq } : {}) } : {}), ...(ff ? { ff } : {}) } : r;
    ff = null;
    mx = laterOf(mx, s || stampFrom(null, null, r.at));
  }
  try {
    const buf = Buffer.from(JSON.stringify(out, null, 0), 'utf8');
    fs.mkdirSync(path.dirname(FILE()), { recursive: true }); atomicWriteFileSync(FILE(), buf, { mode: 0o600 });
    fileMax = mx;   // 디스크의 파일이 이것이 됐다 — DB 저장이 성공하면 내보내기 표지가 이것이 된다(setMark)
    if (redoMark) redoMark.stale = true;   // 얹은 파일은 이제 디스크에 없다 — 그 해시 · 표지를 적지 않는다
    return hashOf(buf);   // 쓴 내용의 동일성 — 내보내기가 표지와 함께 적는다(다음 기동이 그대로면 읽지 않는다)
  } catch (e) {
    console.warn(`[osStore] ${base()} 저장 실패: ${errText(e)}`);
    return false;
  }
}

/** DB 의 내보내기본으로 JSON 을 쓰고, 그 수정 시각 · 시각을 기록한다(우리가 쓴 것은 다시 들여오지 않게). */
function exportJson() {
  if (et) { clearTimeout(et); et = null; }
  if (mode !== 'db' || !map) return;
  // 쌓인 저장을 먼저 쓴다 — 조회가 이어져도 내보내기가 미뤄지지 않게(5축 2회차 N8). 그래도 남으면(저장 실패) 기다린다(내보내기 시각이 그것을 '이미 DB 에 있음' 으로 만들지 않게).
  //   저장이 실패해 다시 시도를 기다리는 중이면 flushNow 가 그 간격을 따른다(DB 는 건너뛰고 폴백만 — R7 · 이 타이머가 30초마다 DB 를 다시 시도하지 않게).
  if ((dirty.size || removed.size || pendingChanges.length) && flushNow() === 'marked') return;   // 지우는 저장이 방금 이 파일을 쓰고 흡수했다고 적었다(S3)
  if (et) { clearTimeout(et); et = null; }
  if (dirty.size || removed.size) { exportSoon(); return; }
  const x = osDb();
  if (!x) return;
  // 읽기 오류로 미룬 들여오기가 있으면 먼저 — 아직 읽지 못한 원본(예: 이전 판의 게스트 결과)을 내보내기로 덮지 않는다(N4).
  //   그 들여오기 트랜잭션이 실패하면 기동과 같이 얹는다(저장이 늘린 간격으로 다시 쓴다 — 반증 7회차 S6: 예전에는 30초마다 통째로 다시 들여왔다 · VM 3만이면 한 번 약 1초).
  if (importPending) {
    let redo = null;
    try { importOsJson(x, { force: true }); } catch (e) { lastError = String(e?.message || e).slice(0, 200); if (e?.osImport) redo = e.osImport; }
    if (importPending && !redo) { exportSoon(); return; }
    try { loadFromDb(x, null, redo); } catch (e) { lastError = String(e?.message || e).slice(0, 200); return; }
    adoptRedo();
    if (dirty.size) { exportSoon(); return; }   // 얹은 것이 아직 DB 에 없다 — 저장이 먼저(그 전에 내보내 적으면 다음 기동이 그 파일을 흡수했다고 본다)
  }
  const h = writeJson();
  if (!h) return;
  try { inTx(x, () => markFile(x, h, fileMax)); } catch (e) { console.warn(`[osStore] 내보내기 기록 실패: ${errText(e)}`); }
}
/**
 * 내보내기 표지 — '파일에서 이 표지 이하로 쓰인 레코드는 DB 에 다 있다(또는 일부러 지웠다)'. 들여오기는 이 표지보다 **나중에 쓰인** 레코드만 본다(importOsJson).
 *   순번을 함께 적지 않으면 같은 밀리초에 쓴 레코드를 '이미 있음' 으로 건너뛰었다. 값은 **디스크에 있는(DB 가 흡수한) 파일의 가장 큰 레코드 표지**로 정한다 —
 *   내보낼 때 · 들여올 때 · 폴백 뒤 **DB 저장이 성공할 때**(flushNow — 반증 H2: 폴백이 파일에 쓴 레코드는 이때 모두 DB 에 있다).
 *   지금 표지까지 올리지 않고 늘기만 하게도 두지 않는다 — DB 를 못 연 다음 프로세스는 그 파일의 레코드(+1)로만 바닥을 안다: 표지가 그 파일보다 앞서 있으면
 *   그 프로세스가 JSON 모드로 쓴 것을 그 다음 기동이 '이미 있음' 으로 걸렀다(반증 4회차 — 지금 표지 · 5회차 L1 — 미래에 멈춘 표지 · 맨 위 레코드를 지운 뒤 시계가 뒤로 감).
 *   같으면 쓰지 않는다(저장마다 부른다).
 */
function setMark(x, max) {
  if (!max) return;
  const cur = { wt: Number(metaGet(x, 'json_imported_at') || 0), sq: Math.max(0, Number(metaGet(x, 'json_export_sq') || 0)) };
  if (cur.wt === max.wt && cur.sq === max.sq) return;
  metaSet(x, 'json_imported_at', max.wt);
  metaSet(x, 'json_export_sq', max.sq);
}
/** 내보냈거나 들여온 파일 — 그 내용(sha256)을 적고 표지를 정한다. 다음 기동이 같은 내용이면 읽지 않는다(반증 H1 · H5 — 기동을 읽기 전용으로 · 3만 VM 파싱을 건너뛴다). */
function markFile(x, hash, max) {
  metaSet(x, 'json_hash', hash);
  setMark(x, max);
}
function exportSoon() {
  if (et) return;
  et = setTimeout(() => { et = null; exportJson(); }, EXPORT_DELAY_MS);
  et.unref?.();
}

/** 미룸이 시작된다(읽기 오류 · 상태 오류 · 파일 아님 · 들여오기 트랜잭션 실패) — 이미 미룬 중이면 그 시작의 식별을 그대로 둔다(그 뒤 파일이 바뀌어도 이 프로세스가 쓴 것은 그보다 나중이다). */
function enterPending(id) {
  if (!importPending) pendSession = id || '?';
  importPending = true;
}
/**
 * 이 프로세스의 미룸이 시작된 그 파일의 식별 — 시작 때 상태를 못 읽었으면('?') 지금 읽어 본다(R7 · 반증 6회차 N3-a: '?' 는 같은 프로세스에서도 못 믿었다).
 * 그 사이 그 파일은 아무도 쓰지 않았다(미룬 동안 이 프로세스는 덮지 않는다 · 기록자는 하나) — 지금 식별이 곧 시작 때 식별이다.
 */
function pendId(st = null) {
  if (pendSession === '?') { const id = fileIdOf(st); if (id !== '?') pendSession = id; }
  return pendSession;
}
/** 미룸이 끝났다(메모리) — 들여오기가 커밋된 뒤 · 다시 읽기가 성공한 뒤에만 부른다(반증 5회차 L2). DB 의 표시를 지우지 못했어도 이 미룸은 끝났다(pendMine 을 내린다). */
function donePending() {
  importPending = false; warnedPending = false;
  pendAtt.clear(); pendOs.clear(); prevAtt.clear(); prevOs.clear(); pendSession = null; pendMine = false;
}
/** 미룬 동안 쓴 것이 DB 에 있다(표시 · 미룬 동안의 삭제 표지 · 그 파일 식별) — 지울 것이 있을 때만 쓰려고(기동을 읽기 전용으로 · 반증 H1). */
function pendingLeft(x) {
  return pendAtt.size > 0 || pendOs.size > 0 || prevAtt.size > 0 || prevOs.size > 0 || !!metaGet(x, 'pend_file') || !!x.st.gonePendAny?.get();
}
/** 미룬 동안 쓴 것을 지운다(트랜잭션 안에서 부른다) — 그 파일을 다 흡수했다(또는 견줄 파일이 없다). 삭제 표지는 남기고 '미룬 동안' 만 내린다(R7 — 옛 사본을 되돌려도 되살리지 않게). */
function clearPendingRows(x) {
  x.st.flagClear?.run();
  x.st.gonePendClear?.run();
  metaSet(x, 'pend_file', '');
}
/**
 * 미룬 동안 쓰는 트랜잭션에서(표시보다 먼저 — 표시와 같은 트랜잭션) 이 프로세스의 미룸을 DB 의 미룬 표시에 잇는다(R7 · 반증 6회차 N3-d):
 *   ① 이미 이었다 — 시작 때 '?' 로 적었으면 지금 알게 된 식별로 고친다(다음 프로세스가 같은 파일이면 믿게 — N3-a)
 *   ② DB 의 표시가 같은 파일로 시작했다(앞 프로세스의 미룸 · 그 뒤 아무도 쓰지 않았다) — 그대로 잇는다(그 표시도 믿는다)
 *   ③ 없거나 · 다른 파일 · 모름 — 앞 미룸의 표시는 '표지로 가를 것' 으로 내리고(표시 · 미룬 동안의 삭제 표지를 지운다 — 삭제 표지 자체는 남는다)
 *      이 프로세스의 식별로 새로 적는다(예전에는 옛 식별을 그대로 두어 이 프로세스가 쓴 것까지 믿지 못했다 — 지우기가 실패해 남은 식별 · 다른 파일로 시작한 미룸).
 */
function notePending(x) {
  const id = pendId() || '?';
  const stored = String(metaGet(x, 'pend_file') || '');
  if (pendMine) { if (stored === '?' && id !== '?') metaSet(x, 'pend_file', id); return; }
  if (stored && stored !== '?' && stored === id) {
    for (const k of prevAtt) pendAtt.add(k);
    for (const k of prevOs) pendOs.add(k);
  } else {
    if (stored) { x.st.flagClear?.run(); x.st.gonePendClear?.run(); }
    metaSet(x, 'pend_file', id);
  }
  prevAtt.clear(); prevOs.clear();
  pendMine = true;
}
/**
 * 미룬 표시를 믿는가 — 이 프로세스의 미룸이면(pendMine — 그 동안 그 파일은 아무도 쓰지 않았다) 늘, 앞 프로세스의 것이면 그 표시가 가리키는 파일(pend_file)이
 * 이 프로세스의 미룸이 시작된 그 파일이거나 지금 읽는 파일과 같을 때. 다르면 그 사이 그 파일을 누가 다시 썼을 수 있다(다른 프로세스가 JSON 모드로 —
 * 그 쓰기는 표시보다 나중일 수 있다) — 표지로 가른다.
 */
function trustPending(x, curId) {
  const stored = String(metaGet(x, 'pend_file') || '');
  if (!stored) return false;
  if (pendMine) return true;
  return stored !== '?' && (stored === pendId() || stored === curId);
}
const flagAtt = (k) => pendAtt.has(k) || prevAtt.has(k);
const flagOs = (k) => pendOs.has(k) || prevOs.has(k);
/**
 * 미룸을 끝낸다 — 파일 없음 · 같은 내용 · 손상 · 들여올 것 없음. 미룬 동안 쓴 것이 있으면 지우고(hash · max 를 주면 그 내용을 흡수했다고 함께 적는다).
 * 지우지 못해도 미룸은 끝낸다 — 남은 표시는 그 파일 식별이 같을 때만 믿고(같은 파일이면 다음에도 같은 결정이다) 다음 끝에서 다시 지운다.
 */
function finishPending(x, { hash = null, max = null } = {}) {
  if (hash || pendingLeft(x)) {
    try { inTx(x, () => { if (hash) markFile(x, hash, max); if (pendingLeft(x)) clearPendingRows(x); }); } catch (e) { console.warn(`[osStore] 들여오기 끝 기록 실패(다음에 다시): ${errText(e)}`); }
  }
  donePending();
  return 0;
}

/**
 * JSON → DB 들여오기(머리 주석). 기동 · DB 로 옮길 때 · 미룬 들여오기(내보내기 전).
 *   ① 파일 내용(sha256)이 마지막으로 쓰거나 들여온 그대로면 읽을 것이 없다 — 그때 적은 표지가 그 레코드를 모두 덮는다. 읽기만 하고 끝낸다
 *      (반증 H1: 들여올 것이 없어도 표지를 다시 쓰면 거의 가득 찬 디스크에서 기동이 JSON 모드로 떨어졌다 · H5: 3만 VM 파싱을 건너뛴다).
 *      수정 시각 · inode 는 쓰지 않는다(v3.76.1 반증 F1 · G1 — 거친 파일 시스템 시계 · 원자 쓰기 두 번이면 되돌아오는 inode 로 바뀐 파일을 통째로 건너뛰었다).
 *   ② 다르면 **레코드마다** 가른다 — 마지막 내보내기 표지보다 나중에 쓰였고, 그 VM 의 삭제 표지보다 나중에 쓰인 것만. 표지 비교는 원본(JSON 값)에서 먼저 한다
 *      (걸러질 레코드를 판정 코어(recOfJson → normalized)에 넣지 않게). 미룬 동안 쓴 것은 믿으면(trustPending) 표지와 무관하게 이긴다(반증 5회차 L5).
 *      들여온 것이 있으면 행 · 내용 · 표지 · 미룬 것 지우기를 한 트랜잭션으로 쓰고 **커밋된 뒤에만** 상태(미룸 · 흡수한 파일)를 바꾼다(반증 5회차 L2 — 먼저 바꾸면
 *      트랜잭션이 실패한 뒤 내보내기가 아직 들여오지 못한 원본을 덮었다). 실패는 던진다(부른 쪽이 다시 한다).
 * @param {{ force?: boolean, skip?: Set<string>|null }} [opt] force = 미룬 들여오기(읽기 오류 뒤) · skip = 방금 DB 에 쓴 VM(옮기기 — 같은 파일을 다시 견주지 않게 · 반증 5회차 L3)
 * @returns {number} 들여온(바꾼) 행 수
 */
export function importOsJson(x, { force = false, skip = null } = {}) {
  let st = null;
  try { st = fs.statSync(FILE(), { bigint: true }); } catch (e) {
    if (e?.code === 'ENOENT') return finishPending(x);   // 파일이 없다 — 견줄 것이 없다
    if (!importPending) console.warn(`[osStore] ${base()} 상태를 읽지 못해 들여오지 않았습니다(${errText(e)}) — 다음에 다시 봅니다`);
    enterPending('?');
    return 0;
  }
  if (importPending) pendId(st);   // 시작 때 상태를 못 읽었으면 지금 식별로(R7 — N3-a)
  if (!st.isFile()) { if (!importPending) console.warn(`[osStore] ${base()} 가 파일이 아니라 들여오지 않았습니다`); enterPending(fileIdOf(st)); return 0; }   // 그것의 수정 시각은 레코드와 무관 — 바닥으로 쓰지 않는다
  const b = readJsonBuf();
  if (b.kind === 'none') return finishPending(x);
  if (b.kind === 'read-error') {   // 읽기 오류 ≠ 손상 — 들여옴으로 적지 않는다(다음에 다시 · 그 전에는 내보내기가 덮지 않는다)
    const again = importPending;
    enterPending(fileIdOf(st));
    raiseFloorFromMtime();   // 그 파일의 레코드를 모른다 — 다시 읽혀 합칠 때 그 사이 쓴 것이 나중이게(미룬 표시를 믿지 못할 때의 대비)
    if (!again) console.warn(`[osStore] ${base()} 를 읽지 못해 들여오지 않았습니다(${errText(b.error)}) — 원본은 그대로이고 다음에 다시 봅니다`);
    return 0;
  }
  const hash = hashOf(b.buf);
  if (metaGet(x, 'json_hash') === hash) return finishPending(x);   // ① 그 내용 그대로 — 읽을 것이 없다
  const r = parseJsonBuf(b.buf);
  if (r.kind === 'corrupt') {      // 손상 — 보존본으로 옮기고(다음 내보내기가 덮지 않게) 같은 내용으로 매번 경고하지 않게 적는다
    let bak = null;
    try { bak = corruptBackupPath(FILE()); fs.renameSync(FILE(), bak); } catch { bak = null; }
    console.warn(`[osStore] ${base()} 형식이 깨져 들여오지 않았습니다 — ${bak ? `${path.basename(bak)} 로 보존했습니다` : '보존본을 만들지 못했습니다(원본 그대로)'}`);
    finishPending(x, { hash });   // 적지 못해도 기동은 계속 — 다음에 다시 경고할 뿐
    foreignSeen = true; fileMax = null;
    return 0;
  }
  const since = Number(metaGet(x, 'json_imported_at') || 0);
  const mark = { wt: since, sq: Math.max(0, Number(metaGet(x, 'json_export_sq') || 0)) };   // 옛 판 DB 는 순번이 없다 — 0(예전 규칙)
  const gone = new Map();   // 삭제 표지(지운 VM — pd 는 미룬 동안 지운 것 · 칸 없는 옛 파일이면 없음)
  if (x.st.goneAll) for (const g of x.st.goneAll.all()) gone.set(g.vm_id, { ...stampFrom(g.wt, g.sq, 0), pd: g.pd != null });   // 바닥은 loadFromDb 가 먼저 올렸다(raiseFloorFromMeta)
  // 파일의 가장 큰 표지 — 시도 칸(다 흡수하면 내보내기 표지가 된다) · 두 칸 묶음 모두로 바닥을 먼저 올린다(아래에서 미룬 동안 쓴 행의 표지를 다시 매길 때 그보다 나중이게).
  let fmax = null;
  for (const v of Object.values(r.obj)) if (v && typeof v === 'object') fmax = laterOf(fmax, stampFrom(v.wt, v.sq, num(v.at) ?? 0));
  floorAfter(fileTop(r.obj));
  const trust = trustPending(x, fileIdOf(st));
  const puts = [];   // { rec, vkey, st, ost } — 트랜잭션이 실패하면 부른 쪽(loadFromDb)이 메모리에 얹는다
  for (const [k, v] of Object.entries(r.obj)) {
    if (skip?.has(k)) continue;   // 방금 이 프로세스가 DB 에 쓴 VM(옮기기 — 그 행이 이 파일의 그 레코드보다 나중이다)
    if (!v || typeof v !== 'object') continue;
    // 마지막 표지 **뒤에 쓰인** 레코드만(그 전 레코드는 이미 DB 에 있다 — 지운 행이 되살아나지 않게). v3.76.1: 시도 시각(at)이 아니라 쓰기 순서 표지로 —
    //   ① 같은 밀리초에 쓴 레코드를 '이미 있음' 으로 건너뛰지 않는다 ② 엣지가 보낸 레코드(시도 시각은 예전 · 쓴 것은 지금)를 건너뛰지 않는다. 표지가 없는 옛 레코드는 at.
    const s = stampFrom(v.wt, v.sq, num(v.at) ?? 0);
    if (since && !laterStamp(mark, s)) continue;
    const g = gone.get(k);
    if (g && ((trust && g.pd) || !laterStamp(g, s))) continue;   // 지운 뒤에 쓰인 것이 아니다 — 되살리지 않는다(미룬 동안 지운 것은 믿으면 늘 — 그 동안 그 파일은 아무도 쓰지 않았다)
    const rec = recOfJson(k, v);
    if (!rec) continue;
    const so = ostFrom(v.owt, v.osq, rec.okAt);
    const cur = x.st.guestOf.get(rec.vmId);
    const curRec = cur ? recOfRow(cur) : null;
    let cs = cur ? stampFrom(cur.wt, cur.sq, cur.at) : null;
    let co = cur ? ostFrom(cur.ok_wt, cur.ok_sq, curRec.okAt) : null;
    // 미룬 동안 쓴 묶음은 이 파일의 기록보다 나중이다(믿을 때) — 파일 쪽이 나중으로 보이면(시계가 뒤로 간 뒤 · 복사 · 복원한 파일) 표지를 다시 매긴다
    //   (바닥은 위에서 이 파일 위로 올렸다 · 다시 매긴 표지는 행에 남는다).
    let restamped = false;
    if (curRec && trust) {
      const needT = flagAtt(k) && !laterStamp(s, cs);
      const needO = flagOs(k) && !!so && (!co || !laterStamp(so, co));
      if (needT || needO) { const f = stampNow(); if (needT) cs = f; if (needO) co = f; restamped = true; }
    }
    const m = curRec ? mergeStored(curRec, rec, { st: cs, ost: co }, { st: s, ost: so }) : { rec, st: s, ost: so };
    if (curRec && !restamped && sameRec(m.rec, curRec)) continue;
    puts.push({ rec: m.rec, vkey: cur?.vkey || null, st: m.st, ost: m.ost });
  }
  if (!puts.length) {
    // 들여올 것이 없다 — 미룬 동안 쓴 것이 없으면 쓰지 않는다(기동을 읽기 전용으로 · 반증 H1). 있으면 지우며 이 파일을 흡수했다고 적는다(같은 결정을 다음에 다시 하지 않게).
    if (pendingLeft(x)) finishPending(x, { hash, max: fmax }); else donePending();
    foreignSeen = true;   // 우리가 마지막으로 쓰거나 들여온 그 내용이 아니다 — DB 로 돈 뒤 다시 내보낸다(내용 · 표지는 그 내보내기가 적는다)
    fileMax = fmax;       // 이 파일을 다 흡수했다(걸렀거나 · 같거나) — 저장이 성공하면 내보내기 표지가 이것이 된다
    return 0;
  }
  try {
    inTx(x, () => {
      for (const a of puts) x.st.guestUpsert.run(...rowArgs(a.rec, a.vkey, a.st, a.ost));
      markFile(x, hash, fmax);
      if (pendingLeft(x)) clearPendingRows(x);
    });
  } catch (e) { if (e && typeof e === 'object') e.osImport = { puts, hash, fmax }; throw e; }
  // 커밋됐다 — 이제 상태를 바꾼다(반증 5회차 L2)
  donePending();
  foreignSeen = true;
  fileMax = fmax;
  gen += 1;   // 화면 반증 11d S11d-3: DB 에 들여온 행도 '바뀐 것'(기동 · 옮기기 · 읽기 오류로 미룬 들여오기 모두) — 세대가 그대로면 엣지 push 가 한 시간 전체 전송까지 회복분을 보내지 않았다
  console.log(`[osStore] ${base()} 의 게스트 조회 결과 ${puts.length}행을 DB(os-inventory.db)에 반영했습니다 — 파일은 DB 의 내보내기본으로 계속 씁니다`);
  return puts.length;
}

/**
 * @param {Set<string>|null} [skip] 방금 DB 에 쓴 VM(옮기기 — 들여오기가 같은 파일의 그 레코드를 다시 견주지 않게 · 반증 5회차 L3)
 * @param {object|null} [redo0] 부른 쪽이 방금 한 들여오기가 트랜잭션에서 실패했다(e.osImport) — 다시 들여오지 않고 그것을 얹는다(내보내기의 미룬 들여오기 · 반증 7회차 S6)
 */
function loadFromDb(x, skip = null, redo0 = null) {
  raiseFloorFromMeta(x);
  raiseFloorFromSide();   // DB 모드도(반증 11회차 V1 — 바닥 근거가 옆 파일에만 있을 수 있다: 시계가 앞선 JSON 모드 프로세스가 모두 지운 빈 파일 · JSON 을 읽지 못하는 기동)
  // 미룬 동안 쓴 묶음 — 들여오기가 견주기 전에(보통 0행). 이 프로세스의 미룸이 이었으면 모두 그 미룸의 것(메모리와 합친다), 아니면 앞 프로세스의 것(따로 — notePending 이 잇거나 내린다).
  if (x.st.guestFlagged) {
    if (!pendMine) { prevAtt.clear(); prevOs.clear(); }
    const a = pendMine ? pendAtt : prevAtt; const o2 = pendMine ? pendOs : prevOs;
    for (const r of x.st.guestFlagged.all()) { if (r.pa != null) a.add(r.vm_id); if (r.po != null) o2.add(r.vm_id); }
  }
  let redo = redo0;
  if (!redo) try { importOsJson(x, { skip }); } catch (e) {
    if (!e?.osImport) throw e;   // 들여오기 트랜잭션이 아닌 실패(DB 읽기 등) — 부른 쪽이 정한다(기동: JSON 모드 · 옮기기: 다시)
    // 들여오기 트랜잭션이 실패했다(디스크 가득 · 잠금) — 계산한 병합을 메모리에 얹고 저장이 맡는다(R7 · 위 redoIds 주석)
    redo = e.osImport;
    lastError = String(e?.message || e).slice(0, 200);
    console.warn(`[osStore] ${base()} 의 ${redo.puts.length}행을 DB 에 들여오지 못했습니다(${errText(e)}) — 결과는 보이고, 저장을 다시 시도합니다`);
  }
  const m = new Map(); const k = new Map(); const s = new Map(); const o = new Map();
  let top = null;
  for (const r of x.st.guestAll.all()) {
    if (typeof r.vm_id !== 'string' || !r.vm_id) continue;
    const rec = recOfRow(r);
    m.set(r.vm_id, rec);
    const st = stampFrom(r.wt, r.sq, r.at);
    s.set(r.vm_id, st);
    const ot = ostFrom(r.ok_wt, r.ok_sq, rec.okAt);
    if (ot) o.set(r.vm_id, ot);
    top = laterOf(laterOf(top, st), ot);
    if (r.vkey) k.set(r.vm_id, r.vkey);
  }
  if (redo) {
    for (const a of redo.puts) {
      const id = a.rec.vmId;
      m.set(id, a.rec); s.set(id, a.st);
      if (a.ost) o.set(id, a.ost); else o.delete(id);
      if (a.vkey && !k.has(id)) k.set(id, a.vkey);
      top = laterOf(laterOf(top, a.st), a.ost);
      redoIds.add(id);
    }
  }
  floorAfter(top);   // 이 뒤의 표지가 DB 의 어느 행(두 칸 묶음)보다도 나중이게(반증 H3 · 한도면 순번 — N1)
  map = m; keyOf.clear(); for (const [a, b] of k) keyOf.set(a, b);
  stamps.clear(); for (const [a, b] of s) stamps.set(a, b);
  ostamps.clear(); for (const [a, b] of o) ostamps.set(a, b);
  if (redo) {
    redoMark = { hash: redo.hash, fmax: redo.fmax, stale: false };
    fileMax = redo.fmax; foreignSeen = true; gen += 1;
    if (importPending) donePending();   // 그 파일을 다 읽어 메모리에 담았다 — 덮어도 잃지 않는다(미룬 동안 쓴 것은 위 병합이 믿음대로 다시 매겼다)
  }
}
/** 들여오기가 실패해 얹은 것을 저장할 변경으로(부른 쪽이 dirty 를 정리한 뒤에). */
function adoptRedo() {
  if (!redoIds.size) return;
  for (const id of redoIds) { dirty.add(id); redoOnly.add(id); }
  redoIds.clear();
  persistSoon();
}

/**
 * DB 의 표지(내보내기 표지 · 삭제 표지)로 바닥을 올린다 — DB 를 열 때마다(loadFromDb) **파일이 있든 없든 · 읽히든 아니든**. 이 뒤에 쓰는 것은 그 표지들보다 나중이어야 한다
 * (재시작 · 벽시계가 뒤로 감 — 반증 H3: 그보다 앞선 표지로 쓴 레코드는 다음 들여오기가 거른다 · 내보내기 표지 위의 행을 정리로 다 지웠어도 — 시험 ㉙).
 */
function raiseFloorFromMeta(x) {
  const mw = num(Number(metaGet(x, 'json_imported_at') || 0));
  if (mw != null) raiseFloor(mw + 1, num(Number(metaGet(x, 'json_export_sq') || 0)) ?? 0);
  floorFromMax(x.st.goneMaxWt, x.st.goneMaxSqAt);
}
/** 가장 큰 쓴 순서(집계 하나)로 바닥을 올린다 — 그것이 한도면 그 한도의 가장 큰 순번도(그때만 · 반증 6회차 N1). */
function floorFromMax(maxQ, sqAtQ) {
  if (!maxQ) return;
  const w = num(maxQ.get()?.w);
  if (w == null) return;
  raiseFloor(w + 1, w >= STAMP_LIM ? (num(sqAtQ?.get(w)?.s) ?? 0) : 0);
}
/** DB 행의 가장 큰 표지(시도 칸 · OS 칸 — 옛 행은 시도 · 성공 시각)로 바닥을 올린다 — 옮길 때 다시 매기는 표지가 DB 의 어느 행보다도 나중이게(병합이 견주는 것은 행이다 · 표지들은 이어지는 loadFromDb). */
function raiseFloorFromRows(x) {
  floorFromMax(x.st.guestMaxWt, x.st.guestMaxSqAt);
  floorFromMax(x.st.guestMaxOk, x.st.guestMaxOkSqAt);
}
/**
 * JSON 모드 → DB: 이 프로세스가 JSON 모드에서 바꾼 것(dirty)은 DB 의 어느 행보다 나중이다(그동안 DB 에 쓰지 못했다 · 기록자는 하나) — 바닥을 DB 위로 올려
 * 표지를 다시 매기고(OS 를 이 프로세스가 읽은 VM 은 OS 칸 표지도) DB 행과 칸 묶음별로 합쳐 바로 쓴다(반증 4회차 K2: 시각 · 옛 표지로 가르면 벽시계가 10초만 뒤로 가도
 * 새 결과가 DB 의 앞선 행에 졌다). 지운 것은 DB 에서도 지운다. 파일에 남은 다른 프로세스의 쓰기는 들여오기가(표지로) 맡는다.
 * JSON 에 아직 안 쓴 변경이 있으면 먼저 쓰고, 그 쓰기가 실패하면 옮기지 않는다(바꾼 것이 들여오기에 실리지 않은 채 버려지지 않게).
 * 그 파일을 읽지 못한 채면(미룸) 덮지 않고 옮긴다 — 그동안 쓴 것은 미룬 표시 · 삭제 표지와 함께 DB 로 가고(그 파일이 읽히면 들여오기가 그것을 이기게),
 * 예전처럼 그 파일이 읽힐 때까지 메모리에만 갇히지 않는다(main 은 옮기지 못해 종료하면 잃었다).
 */
function switchToDb(x) {
  if (jsonDirty && !importPending) { if (!writeJson()) throw new Error(`${base()} 저장 실패 — 옮기지 않습니다`); jsonDirty = false; }
  // 방금 쓴 VM 은 들여오기가 다시 견주지 않는다(L3 — 그 행이 그 파일의 레코드보다 나중이다). 미룬 동안은 아니다 — 이 프로세스는 그 파일을 읽지 못했으니 그 레코드의
  //   다른 칸 묶음(예: 앞 프로세스의 OS 성공)은 이 쓰기보다 나중일 수 있다 · 미룬 표시가 이 쓰기의 묶음을 이기게 한다(반증 7회차 S2 — 건너뛰자 그 파일의 OS 를 잃었다).
  const skip = importPending ? null : new Set([...dirty, ...removed]);
  if (removed.size || dirty.size) {
    raiseFloorFromRows(x);
    inTx(x, () => {
      if (importPending) notePending(x);
      for (const id of removed) delGuest(x, id);
      for (const id of dirty) {
        const rec = map.get(id);
        if (!rec) continue;
        const s = stampNow();
        stamps.set(id, s);
        if (ownOs.has(id)) ostamps.set(id, s);
        const so = ostamps.get(id) || null;
        const row = x.st.guestOf.get(id);
        // DB 의 행이 그 id 를 앞서 가졌던 다른 VM 의 것이면 합치지 않는다. 이 프로세스가 직접 읽지 않은 OS 도 남기지 않는다 — JSON 에는 VM 열쇠가 없어 앞 VM 의 것을 이어 들었을 수 있다(다음 조회가 채운다)
        const other = !!row && otherVmKey(row.vkey, keyOf.get(id));
        const cur = other ? null : row;
        const curRec = cur ? recOfRow(cur) : null;
        const drop = other && !ownOs.has(id);
        const m = curRec
          ? mergeStored(curRec, rec, { st: stampFrom(cur.wt, cur.sq, cur.at), ost: ostFrom(cur.ok_wt, cur.ok_sq, curRec.okAt) }, { st: s, ost: so })
          : { rec: drop ? { ...rec, os: '', osId: '', osVersion: '', family: '', kernel: '', mismatch: false, okAt: null } : rec, st: s, ost: drop ? null : so };
        x.st.guestUpsert.run(...rowArgs(m.rec, cur?.vkey || null, m.st, m.ost));
      }
    });
  }
  loadFromDb(x, skip);
  mode = 'db'; foreignSeen = false; if (!redoIds.size) lastError = ''; jsonDirty = false;
  gen += 1;   // 화면 반증 11d R3: 맵을 DB 행으로 다시 만들었다(그 사이 다른 기록자가 DB 에 쓴 행이 섞일 수 있다) — 세대를 올려 소비처가 다시 보게
  dirty.clear(); removed.clear(); goneAt.clear(); pendingChanges.length = 0;
  adoptRedo();
  exportSoon();
}

/** 옮기기를 시도할 때인가 · 시도하고 결과로 간격을 정한다. 옮겼으면 true. */
function trySwitch() {
  if (inRetryWindow(Date.now(), switchRetryAt, switchWait)) return false;
  const x = osDb();
  if (!x) return false;   // 열기 실패 — osDb 가 잠금 30초 간격 · 래치를 쥔다
  try {
    switchToDb(x);
    switchRetryAt = 0; switchBackoff = SWITCH_BACKOFF_MIN;
    return true;
  } catch (e) {
    switchRetryAt = Date.now() + switchBackoff; switchWait = switchBackoff;
    lastError = String(e?.message || e).slice(0, 200);
    console.warn(`[osStore] DB 로 옮기지 못했습니다(JSON 으로 계속 · ${Math.round(switchBackoff / 1000)}초 뒤 다시): ${String(e?.message || e).slice(0, 200)}`);
    switchBackoff = Math.min(SWITCH_BACKOFF_MAX, switchBackoff * 2);
    return false;
  }
}

function load() {
  if (map) return map;
  const x = osDb();
  if (x) {
    try { loadFromDb(x); mode = 'db'; adoptRedo(); if (foreignSeen || importPending) { foreignSeen = false; exportSoon(); } return map; } catch (e) {   // 미뤘으면 내보내기가 다시 들여온다(R7)
      donePending();   // DB 쪽 미룸 상태를 버린다 — JSON 모드는 그 파일을 스스로 다시 읽어 정한다(readJson)
      lastError = String(e?.message || e).slice(0, 200);
      console.warn(`[osStore] DB 에서 읽지 못해 JSON 으로 돕니다(${Math.round(switchBackoff / 1000)}초 뒤 다시): ${String(e?.message || e).slice(0, 200)}`);
      switchRetryAt = Date.now() + switchBackoff; switchWait = switchBackoff;
      switchBackoff = Math.min(SWITCH_BACKOFF_MAX, switchBackoff * 2);
    }
  }
  map = readJson(); keyOf.clear();
  mode = 'json';
  return map;
}

/** 읽기 · 쓰기 입구 — JSON 모드면 DB 로 옮길 때인지 본다(trySwitch — 열기 · 옮기기 실패 모두 간격이 있다). */
function ready() {
  load();
  if (mode === 'json') {
    if (importPending) retryJsonRead();
    trySwitch();
  }
  return map;
}

/**
 * JSON 모드에서 읽지 못한 원본을 다시 읽어 메모리와 합친다(칸 묶음별 — mergeStored). 읽히면 importPending 을 내린다.
 * 메모리에서 이 프로세스가 쓴 레코드는 그 파일의 기록보다 나중이다(읽지 못한 채 빈 목록으로 시작했다) — 바닥을 그 파일 위로 먼저 올리고, 파일 쪽이 나중으로 보이면
 * 표지를 다시 매긴다(반증 4회차 · 시험 ⑩ ㉕).
 */
function retryJsonRead() {
  const r = readJsonFile();
  if (r.kind === 'read-error') return;
  donePending();   // 메모리로 합친다(아래) — 미룬 동안 쓴 것은 ownAtt · ownOs 로 이긴다(JSON 모드는 DB 가 없다 · 그 뒤 쓰는 파일에 함께 실린다)
  if (r.kind !== 'ok') return;
  raiseFloorFromFile(r.obj);
  for (const [k, v] of Object.entries(r.obj)) {
    if (removed.has(k)) continue;   // 그 사이 정리로 지운 VM 을 옛 파일 값으로 되살리지 않는다(반증 5회차 M1)
    const rec = recOfJson(k, v); if (!rec) continue;
    const fs0 = stampFrom(v.wt, v.sq, rec.at); const fo = ostFrom(v.owt, v.osq, rec.okAt);
    const cur = map.get(k);
    if (!cur) { map.set(k, rec); stamps.set(k, fs0); setOst(k, fo); continue; }
    let cs = stamps.get(k) || null; let co = ostamps.get(k) || null;
    if (ownAtt.has(k)) {
      const needT = !cs || !laterStamp(fs0, cs);
      const needO = ownOs.has(k) && !!fo && (!co || !laterStamp(fo, co));
      if (needT || needO) { const f = stampNow(); if (needT) cs = f; if (needO) co = f; }
    }
    const m = mergeStored(rec, cur, { st: fs0, ost: fo }, { st: cs, ost: co });
    map.set(k, m.rec); stamps.set(k, m.st); setOst(k, m.ost);
  }
  jsonDirty = true;
  gen += 1;   // 화면 반증 11c: 읽기 오류에서 회복해 합친 레코드도 '바뀐 것' — 세대가 그대로면 엣지 push 가 한 시간 전체 전송까지 회복분을 보내지 않았다
}

/**
 * 행을 지운다(v3.76.1 — 반증 F2 · G2 · H2). 실패 폴백이 JSON 에 쓴 레코드는 표지가 마지막 내보내기보다 나중이라, 지운 뒤 비정상 종료하면 다음 기동이
 *   그 JSON 에서 되살렸다. '언제 지웠나'(삭제 표지)를 **늘** DB 에 남겨 들여오기가 그보다 앞서 쓰인 그 VM 의 레코드를 되살리지 않는다(importOsJson).
 *   R7(반증 6회차 N2): 미룬 동안만 남기던 때는 내보내기 표지가 내려간 뒤(맨 위 표지의 VM 을 지움 — setMark 는 디스크 파일에 맞춘다) 그 전에 떠 둔 사본을 되돌리면
 *   지운 VM 이 되살아났다. 미룬 동안 지운 것(pd)은 그 미룸을 믿으면 표지와 무관하게 이긴다. 평소 것은 보관 기간(TOMB_KEEP_MS)이 지나면 지운다(flushNow).
 */
function delGuest(x, id) {
  x.st.guestDel.run(id);
  const g = goneAt.get(id);
  if (g && x.st.goneSet) x.st.goneSet.run(id, g.wt, g.sq, importPending ? 1 : null);
}

/** 쌓인 변경을 지금 쓴다(동기 — 종료 직전 저장 · 묶음 타이머 공용). */
function flushNow({ exiting = false } = {}) {
  if (wt) { clearTimeout(wt); wt = null; }
  if (!map) return;
  if (mode === 'json') {
    if (trySwitch()) return;
    if (jsonDirty && writeJson()) jsonDirty = false;
    pendingChanges.length = 0;   // JSON 에는 이력 표가 없다 — dirty · removed 는 DB 로 옮길 때 쓰려고 둔다
    return;
  }
  const x = osDb();
  if (!x) { writeJson(); if (!exiting) persistSoon(30_000); return; }
  if (persistFails && rt && !exiting && !importPending) {
    // 늘린 간격 안 — DB 는 다시 시도하지 않고 그 뒤 바뀐 것만 폴백 JSON 에(다음 기동이 들여온다) · DB 는 rt 가 울릴 때.
    //   미룬 동안은 폴백이 없다(읽지 못한 원본을 덮지 않는다) — 늘린 간격을 쓰지 않고 저장마다 DB 를 시도한다(반증 7회차 S5 — 디스크가 풀린 뒤에도 최대 80초 동안 메모리에만 있었다)
    fallbackJson();
    return;
  }
  // 지우는 저장은 파일을 먼저 쓰고 같은 트랜잭션에 그 파일을 흡수했다고 적는다(반증 7회차 S3) — 지운 뒤 내보내기 전에(30초) 비정상 종료하면 디스크의 파일은 지우기 전 것이라
  //   다음 프로세스가 JSON 모드로 돌 때 바닥(그 파일의 수정 시각 · 레코드)이 DB 에만 있는 삭제 표지 아래였다 — 시계가 뒤로 간 채 그 VM 을 다시 조회하면 다음 기동이 그 결과를 걸렀다.
  //   트랜잭션이 실패하면 이 파일이 곧 폴백이다(fbGen). 미룬 동안은 쓰지 않는다(읽지 못한 원본을 덮지 않는다 — 그 동안 지운 것은 미룬 삭제 표지가 맡는다).
  let pre = null;
  if (removed.size && !importPending) { pre = writeJson() || null; if (pre) fbGen = gen; }
  try {
    inTx(x, () => {
      if (importPending && (removed.size || dirty.size)) notePending(x);   // 미룬 동안 쓴 것 — 그 파일 식별을 표시와 같은 트랜잭션에
      for (const id of removed) delGuest(x, id);
      if (removed.size) x.st.goneExpire?.run(Date.now() - TOMB_KEEP_MS);   // 지우는 저장에서만 — 보관 기간이 지난 평소 삭제 표지(그보다 오래된 사본은 되살릴 수 있다 · 다음 정리가 다시 지운다)
      for (const id of dirty) { const r = map.get(id); if (r) x.st.guestUpsert.run(...rowArgs(r)); }
      for (const c of pendingChanges) x.st.changeIns.run(...c);
      // 이제 메모리의 모든 레코드가 DB 에 있다 — 폴백이 파일에 쓴 레코드(모두 그 파일의 가장 큰 표지 이하)를 다음 기동이 되살리지 않게 표지를 올린다
      //   (반증 H2 — 표지 칸 없이 연 옛 파일에서도). 읽지 못한 파일이 있으면 올리지 않는다 — 그 파일의 레코드는 아직 DB 에 없을 수 있다(그 동안 지운 것은 삭제 표지 — delGuest).
      if (pre) markFile(x, pre, fileMax); else if (!importPending) setMark(x, fileMax);
      // 들여오기가 실패해 얹은 것이 이제 DB 에 있다 — 그 파일을 흡수했다고 적고 미룬 표시를 내린다(그 들여오기 트랜잭션이 하려던 것 · 미룬 중이면 그 미룸의 것이라 두고 다음 들여오기가)
      if (redoMark && !importPending) { if (!redoMark.stale) markFile(x, redoMark.hash, redoMark.fmax); if (pendingLeft(x)) clearPendingRows(x); }
    });
    if (redoMark && !importPending) { prevAtt.clear(); prevOs.clear(); }
    redoMark = null; redoOnly.clear(); persistFails = 0; if (rt) { clearTimeout(rt); rt = null; } clearFallbackTimer();
    dirty.clear(); removed.clear(); goneAt.clear(); pendingChanges.length = 0; lastError = '';
    if (pre) { if (et) { clearTimeout(et); et = null; } return 'marked'; }   // 지우는 저장은 방금 그 파일을 썼고 흡수했다고 적었다 — 내보낼 것이 없다(걸려 있던 내보내기도 — 반증 8회차 T3)
    exportSoon();
  } catch (e) {
    // DB 에 못 썼다(디스크 가득 · 잠금) — JSON 에라도 남기고(다음 기동이 '들여온 뒤 바뀐 레코드' 로 들여온다) 다시 시도한다(반증 G3).
    lastError = String(e?.message || e).slice(0, 200);
    console.warn(`[osStore] DB 저장 실패 — JSON 에 남기고 다시 시도합니다: ${lastError}`);
    fallbackJson({ now: exiting });
    persistFails += 1;
    if (!exiting) retrySoon(Math.min(PERSIST_RETRY_MIN * 2 ** Math.min(persistFails - 1, 3), PERSIST_RETRY_MAX));
  }
}

/**
 * DB 저장이 실패한 동안의 폴백 — 메모리를 JSON 에 쓴다(다음 기동이 '들여온 뒤 바뀐 레코드' 로 들여온다 · 반증 G3).
 *   들여오기가 실패해 얹은 것뿐이면(그 내용은 이미 그 파일에 있다) · 지난 폴백 뒤 바뀐 것이 없으면 쓰지 않는다(재시도마다 통째로 다시 쓰지 않게).
 *   쓰기는 FALLBACK_GAP 에 한 번까지 — 그 사이 부르면 간격 끝에 쓴다(반증 7회차 S1). now = 종료 직전(기다리지 않는다).
 */
function fallbackJson({ now = false } = {}) {
  if (ft && !now) { fbWant = true; return; }
  if (!fallbackWrite()) return;
  if (ft) clearTimeout(ft);
  fbWant = false;
  ft = setTimeout(() => { ft = null; if (fbWant) { fbWant = false; fallbackJson(); } }, FALLBACK_GAP);
  ft.unref?.();
}
/** 폴백을 쓸 것이 있으면 쓴다 — 쓰기를 시도했으면 true(성공하면 그 gen 을 적는다). */
function fallbackWrite() {
  if (gen === fbGen) return false;
  if (!removed.size && ![...dirty].some((id) => !redoOnly.has(id))) return false;
  if (writeJson()) fbGen = gen;
  return true;
}
function clearFallbackTimer() { if (ft) { clearTimeout(ft); ft = null; } fbWant = false; }
function persistSoon(delay = 2000) {
  if (wt) return;
  wt = setTimeout(() => { wt = null; flushNow(); }, delay);
  wt.unref?.();
}
function retrySoon(delay) {
  if (rt) clearTimeout(rt);
  rt = setTimeout(() => { rt = null; flushNow(); }, delay);
  rt.unref?.();
}
registerExitFlush('inventory/osStore', () => {
  if (wt || dirty.size || removed.size || pendingChanges.length) flushNow({ exiting: true });
  // 저장이 실패했으면(잠금 · 디스크) 내보내기 안의 저장을 다시 하지 않는다 — busy_timeout 을 두 번 기다리지 않게(반증 4회차 X1). JSON 은 실패 폴백이 이미 썼다.
  if (et && !dirty.size && !removed.size) exportJson();
});

/** 시험용 — 메모리 사본을 비운다(다음 호출이 DB · JSON 에서 다시 읽는다). 쌓인 변경은 버린다. */
export function _resetOsStore() { gen = 0; floorWt = 0; sqNext = 0; floorMs = 0; warnedSide = false; fileMax = null; ostamps.clear(); ownAtt.clear(); ownOs.clear(); pendAtt.clear(); pendOs.clear(); prevAtt.clear(); prevOs.clear(); pendSession = null; pendMine = false; redoIds.clear(); redoOnly.clear(); redoMark = null; persistFails = 0; fbGen = -1; if (rt) { clearTimeout(rt); rt = null; } clearFallbackTimer(); if (wt) { clearTimeout(wt); wt = null; } if (et) { clearTimeout(et); et = null; } map = null; mode = null; keyOf.clear(); stamps.clear(); dirty.clear(); removed.clear(); goneAt.clear(); pendingChanges.length = 0; jsonDirty = false; switchRetryAt = 0; switchBackoff = SWITCH_BACKOFF_MIN; importPending = false; foreignSeen = false; lastError = ''; warnedPending = false; }
/** 상태 — 저장 방식 · DB 오류 · 마지막 저장 오류 · 미룬 들여오기(osScanStatus 가 싣는다 — JSON 모드에 갇힌 것이 콘솔에만 보이던 빈틈 · 5축 2회차). */
export function osStoreStatus() {
  return { mode, dbError: osDbError() || null, lastError: lastError || null, importPending, ...(switchRetryAt ? { retryAt: switchRetryAt } : {}) };
}
/** 시험용 — DB 로 옮기기 재시도 간격을 지금 끝낸다(시간이 지난 것과 같다). */
export function _osStoreRetryNow() { switchRetryAt = 0; }
/** 시험 · 상태용 — 지금 저장 방식('db' | 'json' | null = 아직 읽지 않음). */
export function osStoreMode() { return mode; }
/** 시험용 — 묶음을 기다리지 않고 지금 쓴다(DB 저장 + JSON 내보내기 · 저장 실패 뒤 늘린 간격도 무시한다 — 간격 자체는 시험 61 · 62 · 65 가 본다). */
export function _flushOsStore() { if (rt) { clearTimeout(rt); rt = null; } flushNow(); if (mode === 'db') exportJson(); }

/**
 * 게스트 조회 결과가 직전에 읽은 OS 와 **다른 OS** 인가(변경 이력 1행) — v3.73(실제 OS 5단계): 판정 코어(osIdentity)로 판정한다(Tools 보고 기록기와 한 벌).
 *   둘 다 확실한 판정이면 differentOs(종류 · 버전 행 · 에디션 — 포인트 판 · 누적 업데이트는 변경이 아니다: Ubuntu 22.04.4 → 22.04.5 · 'Build 17763.1879' → .2931).
 *   한쪽이라도 확실하지 않으면 확실한 근거만 본다: 종류가 둘 다 있고 다르다 · Windows 빌드(패치 아님)가 둘 다 있고 다르다(ver 폴백 'Windows (build 10.0.17763)' 은
 *   서버 · 클라이언트를 가를 이름이 없어 확실하지 않지만, 17763 → 20348 은 기능 업데이트 · 판 올림이다 — 5축 F10 · 반증 A-4 의 기대를 지킨다).
 *   못 읽은 쪽(빈 OS — 옛 레코드 · 실패)은 비교하지 않는다.
 */
export function guestOsChanged(a, b) {
  const ia = identifyGuest(a);
  const ib = identifyGuest(b);
  if (!ia || !ib) return false;
  if (confidentId(ia) && confidentId(ib)) return differentOs(ia, ib);
  if (ia.kind && ib.kind && ia.kind !== ib.kind) return true;
  return ia.family === 'windows' && ib.family === 'windows' && ia.build != null && ib.build != null && ia.build !== ib.build;
}

/**
 * vCenter 설정값(guestOS — guestFullName)과 게스트에서 읽은 실제 OS 의 불일치 — v3.73(실제 OS 5단계): 판정 코어의 configDiffers 한 벌(Summary '설정값과 다름' 과 같은 판정).
 *   예전 판정(계열 글자 · 첫 숫자 비교)은 'Other 4.x or later Linux' 의 4 를 주 버전으로 읽고, Rocky · Alma 를 'Other' 로 뭉쳤다.
 *   설정값을 못 읽었거나 실제 OS 의 종류를 모르거나 버전을 비교할 수 없으면 불일치가 아니다(단정하지 않는다 — configDiffers 가 null).
 */
const _mmMemo = new Map();   // 판정 입력(설정값 + 게스트 결과 칸) → 불일치 — 읽을 때 VM 마다 다시 판정해도 같은 입력은 한 번만(상한 5,000 — 넘으면 비운다)
export function computeMismatch(esxiGuestOS, detected) {
  if (!detected || !detected.os) return false;
  const k = JSON.stringify([esxiGuestOS || '', detected.os, detected.osId || '', detected.osVersion || '', detected.family || '', detected.kernel || '']);
  let v = _mmMemo.get(k);
  if (v === undefined) {
    if (_mmMemo.size >= 5000) _mmMemo.clear();
    v = configDiffers(identifyGuest(detected), configKindOf(esxiGuestOS)) === true;
    _mmMemo.set(k, v);
  }
  return v;
}

/**
 * 지금 스냅샷의 VM 칸(이름 · 위치 · 설정값)으로 맞춘 레코드 사본(v3.73 5축 M1): 5단계부터 Tools 로 확인된 VM 은 다시 조회하지 않으므로 저장된 설정값 · 이름이
 * 예전 그대로 남는다 — 그대로 보이면 vCenter 설정값을 고친 VM 이 '불일치' 를 영원히 말한다. 스냅샷에 그 VM 이 없으면(지워짐 · 이 포탈이 모름) 저장값 그대로.
 */
function withLiveMeta(r, vmMap) {
  const vm = vmMap ? vmMap.get(r.vmId) : null;
  if (!vm || String(vm.vcenterId ?? '') !== String(r.vcenterId ?? '')) return r;
  const g = typeof vm.guestOS === 'string' ? vm.guestOS : r.esxiGuestOS;
  return { ...r, vmName: vm.name || r.vmName, host: vm.host || r.host, cluster: vm.cluster || r.cluster, esxiGuestOS: g, mismatch: r.os ? computeMismatch(g, r) : false };
}
function vmMapOf(snap) {
  if (!snap || !Array.isArray(snap.vms)) return null;
  const m = new Map();
  for (const v of snap.vms) if (v && v.id != null) m.set(v.id, v);
  return m;
}

/*
 * 그 VM id 의 결과가 **지금 이 VM** 의 것인가 — VM id(vCenter 등록 id + moref)는 같은 주소로 vCenter 를 다시 세우면 다른 VM 이 다시 받는다.
 *   두 열쇠가 모두 instanceUuid 인데 다르면 다른 VM 이다. 한쪽이 uuid 를 모르면(옛 레코드 · 잠시 못 읽음 · JSON 모드로 다시 뜬 뒤 — JSON 에는 열쇠가 없다) 막지 않는다(osDb.osKeyOf 와 같은 너그러움).
 *   읽기(guestOsOf)만 막고 쓰기는 VM id 로만 찾던 때 — 새 VM 의 조회가 실패하면 앞 VM 의 OS 를 남긴 채 열쇠를 새 것으로 바꿔 그 OS 가 새 VM 에 붙었고(지원 종료로 셈),
 *   성공하면 앞 VM 과 견준 거짓 'OS 변경' 이 이력에 남았다(실제 OS 디버깅 3회차). 읽기 · 쓰기 · 엣지 결과 · 목록 · 다시 조회할 대상이 모두 이 판정 하나를 쓴다.
 */
const isUuidKey = (k) => typeof k === 'string' && k !== '' && !k.startsWith('vm:');
/** 두 VM 열쇠가 서로 다른 VM 인가(둘 다 instanceUuid 일 때만 안다). */
export const otherVmKey = (a, b) => isUuidKey(a) && isUuidKey(b) && a !== b;
/** 그 VM 의 저장된 결과(오류만 있어도) — 없거나 다른 VM 의 것이면 null. */
function recordOf(vm) {
  const r = map.get(vm.id);
  if (!r) return null;
  if (r.vcenterId && vm.vcenterId != null && String(r.vcenterId) !== String(vm.vcenterId)) return null;
  return otherVmKey(keyOf.get(vm.id), osKeyOf(vm)) ? null : r;
}
/** 열쇠를 적는다 — 아는 instanceUuid 를 'vm:' 자리표시로 내리지 않는다(uuid 를 한 번 못 읽은 사이에 '모름' 이 되면 다른 VM 인지 다시 가를 수 없다). */
function noteKey(vm) {
  const k = osKeyOf(vm);
  if (k && (isUuidKey(k) || !isUuidKey(keyOf.get(vm.id)))) keyOf.set(vm.id, k);
}
/** 목록 · 요약의 행 — 스냅샷을 주면 지금 값으로 맞추고, 그 id 를 다시 받은 다른 VM 의 옛 결과는 뺀다(지금 VM 의 이름으로 앞 VM 의 OS 를 보이지 않게). */
function rowsOf(snap) {
  const vms = vmMapOf(snap);
  if (!vms) return [...map.values()];
  const out = [];
  for (const r of map.values()) {
    const vm = vms.get(r.vmId);
    if (vm && String(vm.vcenterId ?? '') === String(r.vcenterId ?? '') && otherVmKey(keyOf.get(r.vmId), osKeyOf(vm))) continue;
    out.push(withLiveMeta(r, vms));
  }
  return out;
}

/**
 * 탐지 결과 upsert. vm: {id,name,vcenterId,host,cluster,guestOS}. detected: osDetect 결과 또는 null(+error).
 *
 * v2.742(감사 VC-04): **실패는 직전에 탐지한 OS 를 지우지 않는다.** 예전에는 실패(detected=null)가 os·mismatch 를 ''·false 로
 *   덮어써, 게스트 계정 잠금·Tools 일시 미응답·시한 초과 한 번으로 그 VM 의 실제 OS 와 '불일치' 판정이 사라졌다(다시 얻으려면 게스트
 *   로그인이 필요하다). 이제 실패는 error·errorAt·at(마지막 시도)만 갱신하고 os 계열 필드는 직전 값을 남긴다. 불일치는 남긴 OS 로
 *   지금 ESXi 보고값과 다시 계산한다(esxiGuestOS 가 지금 값이므로). okAt 은 마지막으로 OS 를 읽은 시각이다(옛 레코드는 at 으로 되돌린다
 *   — 실패 기록이 없던 레코드의 at 은 곧 성공 시각이었다). 성공은 error·errorAt 을 지운다.
 */
export function upsertOs(vm, detected, error = '') {
  ready();
  const stamp = stampNow();
  const now = Date.now();   // 관측 시각은 벽시계 그대로(반증 4회차 K1) — 순서(병합 · 들여오기)는 표지가 맡는다
  const prev = recordOf(vm);   // 그 id 를 다시 받은 다른 VM 의 결과는 직전 결과가 아니다
  const prevOst = prev ? (ostamps.get(vm.id) || null) : null;
  const keep = !detected && prev && prev.os ? prev : null;   // 실패 + 직전에 읽은 OS 가 있다 → 그 OS 를 남긴다
  const src = detected || keep || null;
  const mismatch = src ? computeMismatch(vm.guestOS, src) : false;
  const okAt = detected ? now : (keep ? (Number.isFinite(keep.okAt) ? keep.okAt : (Number.isFinite(keep.at) && !keep.error ? keep.at : null)) : null);
  const rec = normalized({
    vmId: vm.id, vmName: vm.name, vcenterId: vm.vcenterId, host: vm.host || '', cluster: vm.cluster || '',
    esxiGuestOS: vm.guestOS || '',
    os: src?.os || '', osId: src?.osId || '', osVersion: src?.osVersion || '', family: src?.family || '',
    kernel: src?.kernel || '', mismatch, error: detected ? '' : (error || ''), at: now,
    okAt,
    ...(!detected ? { errorAt: now } : {}),
  });
  map.set(vm.id, rec);
  stamps.set(vm.id, stamp);
  // OS 칸 표지 — 읽었으면 이 쓰기 · 실패가 남긴 OS 면 그 OS 를 정한 쓰기 그대로 · OS 가 없으면 없음
  if (detected) { ostamps.set(vm.id, stamp); ownOs.add(vm.id); } else if (keep) setOst(vm.id, prevOst); else { ostamps.delete(vm.id); ownOs.delete(vm.id); }
  ownAtt.add(vm.id);
  // 미룬 동안 쓴 묶음(행에 남는다 — 그 파일이 읽히면 이긴다). 실패가 남긴 OS 는 이 쓰기가 정한 것이 아니다(OS 칸 표시는 그대로).
  if (importPending) { pendAtt.add(vm.id); if (detected) pendOs.add(vm.id); else if (!keep) pendOs.delete(vm.id); }
  if (!prev) keyOf.delete(vm.id);   // 앞 결과가 이 VM 의 것이 아니면 그 열쇠를 잇지 않는다
  noteKey(vm);
  dirty.add(vm.id); redoOnly.delete(vm.id); removed.delete(vm.id); goneAt.delete(vm.id); gen += 1; if (mode === 'json') jsonDirty = true;
  // 3단계: 조회 성공이 직전에 읽은 OS 와 다르면 변경 이력 1행(DB 일 때만 — JSON 에는 이력 표가 없다).
  //   다름 = 둘 다 읽은 칸(계열 · os-release ID · 버전 번호) 중 하나가 다르다. 표시 이름(os — PRETTY_NAME · Windows 캡션)만 다른 것은 변경이 아니다
  //   (Ubuntu 22.04.4 → 22.04.5 · 표기 차이). 한쪽이 빈 칸(옛 레코드에 없던 칸)은 비교하지 않는다(들여온 옛 기록과 첫 재조회가 거짓 변경이 되지 않게).
  if (detected && prev && prev.os && mode === 'db' && guestOsChanged(prev, rec)) {
    const prevT = Number.isFinite(prev.okAt) ? prev.okAt : (Number.isFinite(prev.at) ? prev.at : null);
    const prevAt = prevT != null && prevT <= now ? prevT : null;   // 바뀐 때보다 뒤면 시계가 앞섰던 때의 것 — 언제 봤는지 모른다
    pendingChanges.push([t(rec.vcenterId, 200) || '', keyOf.get(vm.id) || `vm:${vm.id}`, 'guest', vm.id, t(rec.vmName, 200), now, prevAt,
      t(prev.os, 200), t(rec.os, 200), t(`${prev.family || ''}|${prev.osId || ''}|${prev.osVersion || ''}`, 300), t(`${rec.family || ''}|${rec.osId || ''}|${rec.osVersion || ''}`, 300)]);
  }
  persistSoon();
  return rec;
}

/** @param {{ vcenterId?:string, mismatch?:boolean, snap?:object }} [o] snap — 지금 스냅샷(주면 이름 · 위치 · 설정값 · 불일치를 그것으로 맞춘다 — withLiveMeta). */
export function getOsResults({ vcenterId = '', mismatch = false, snap = null } = {}) {
  ready();
  let rows = rowsOf(snap);
  if (vcenterId) rows = rows.filter((r) => r.vcenterId === vcenterId);
  if (mismatch) rows = rows.filter((r) => r.mismatch);
  return rows.sort((a, b) => (a.vcenterId === b.vcenterId
    ? String(a.vmName || '').localeCompare(String(b.vmName || ''))
    : String(a.vcenterId || '').localeCompare(String(b.vcenterId || ''))));
}

export function getScannedIds() { ready(); return new Set(map.keys()); }

/** v3.73(5단계): 레코드 세대(바뀔 때마다 1 — 프로세스 안에서만 뜻이 있다). */
// 화면 반증 11c: 읽지 못한 원본이 있으면 먼저 다시 읽어 본다(간격은 trySwitch · 재읽기 쪽) — 엣지 push 틱이 이 함수만 보고 '바뀐 것 없음' 으로 건너뛰었다
export function osStoreGen() { if (importPending) ready(); return gen; }
/**
 * v3.73(5단계): 전 레코드 사본(엣지 push — 중앙이 정제 · 소유 확인 · 칸 묶음별 병합). uuid — 그 결과를 낸 VM 의 고유 ID(알 때만 · 중앙이 같은 VM 인지 견준다).
 * 스냅샷을 주면 **지금 VM 의 것이 아닌** 결과를 뺀다 — ① 그 id 를 다시 받은 다른 VM 의 결과(rowsOf 와 같은 판정) ② 온전히 읽은 vCenter 에서 사라진 VM 의 결과(pruneMissing ② 와 같은 범위).
 *   디버깅 4회차(재현): 엣지가 이 둘을 주기마다 다시 보내 중앙 화면에 '중앙 인벤토리에 없는 VM N대' 가 풀리지 않았다 — 정리는 조회 한 바퀴의 끝에만 돌아 조회를 끈 엣지에는 돌지 않고,
 *   ① 은 정리 대상도 아니다. 보낼 때만 뺀다(저장소에서 지우면 앞 VM 의 열쇠가 사라져, 고유 ID 를 싣지 않는 옛 판 엣지가 다시 보낸 옛 결과가 새 VM 에 붙는다).
 * @param {object|null} [snap] 지금 스냅샷(store.get()) — 첫 병합 전 · 못 읽은 vCenter 의 결과는 빼지 않는다
 */
export function guestRecordsAll(snap = null) {
  ready();
  const vms = vmMapOf(snap);
  const complete = vms ? pruneScopeOf(snap)?.complete : null;
  const out = [];
  for (const r of map.values()) {
    const k = keyOf.get(r.vmId);
    const vm = vms ? vms.get(r.vmId) : null;
    if (vm ? otherVmKey(k, osKeyOf(vm)) : complete?.has(String(r.vcenterId ?? ''))) continue;
    out.push(isUuidKey(k) ? { ...r, uuid: k } : { ...r });
  }
  return out;
}

/**
 * v3.73(실제 OS 5단계): 엣지가 조회한 게스트 결과를 중앙 저장소에 합친다(central/osScanEdge.js 가 정제 · 소유 확인 뒤 부른다).
 *   VM 이름 · 위치 · 설정값은 **중앙 스냅샷의 VM** 이 정본(엣지 레코드의 칸을 믿지 않는다). OS 칸은 마지막 성공 시각(okAt), 시도 칸은 마지막 시도 시각(at)이
 *   더 새로운 쪽(mergeGuest — 중앙 조회 · 들여오기와 같은 규칙). 새것이 없으면 아무것도 하지 않는다(엣지는 같은 결과를 주기마다 다시 보낸다).
 *   OS 를 새로 읽었고 직전에 읽은 OS 와 다르면 변경 이력 1행(DB 일 때 — upsertOs 와 같다).
 *   rec.uuid(그 결과를 낸 VM 의 고유 ID — 싣는 판의 엣지만): 스냅샷이 이번에 고유 ID 를 못 읽었으면 이것이 열쇠다. 디버깅 4회차(재현): 받고도 쓰지 않아, 그 사이에 온 새 VM 의 결과가
 *   앞 VM 의 열쇠로 적혔다 — 거짓 'OS 변경' 이 남고, 고유 ID 가 읽힌 뒤에는 '앞 VM 의 것' 으로 가려져 같은 결과를 다시 받아도 '새것 없음' 이라 다시 조회할 때까지 '확인 안 됨' 이었다.
 * @returns {'new'|'same'}
 */
export function ingestEdgeGuest(vm, rec) {
  ready();
  const own = isUuidKey(rec.uuid) && !isUuidKey(osKeyOf(vm)) ? { ...vm, instanceUuid: rec.uuid } : vm;   // 열쇠 판정용 — 이름 · 위치는 vm
  const had = map.get(vm.id) || null;   // 그 id 로 가진 결과(앞 VM 의 것일 수 있다)
  const prev = recordOf(own);           // 이 VM 의 직전 결과
  const inc = {
    vmId: vm.id, vmName: vm.name || '', vcenterId: vm.vcenterId, host: vm.host || '', cluster: vm.cluster || '', esxiGuestOS: vm.guestOS || '',
    os: rec.os || '', osId: rec.osId || '', osVersion: rec.osVersion || '', family: '', kernel: rec.kernel || '', mismatch: false,
    error: rec.error || '', at: rec.at || 0, okAt: rec.okAt ?? null, ...(rec.errorAt != null ? { errorAt: rec.errorAt } : {}),
  };
  if (had && otherVmKey(keyOf.get(vm.id), rec.uuid)) {
    // 가진 것과 온 것이 확실히 다른 VM 의 결과다 — 시각으로 '새것 없음' 이라 하지 않는다(엣지 시계가 늦어도 받는다). 지금 VM 이 어느 쪽인지 중앙이 아직 모르면(own ≠ vm) 나중에 조회한 쪽만
    if (own !== vm && (had.at || 0) >= inc.at) return 'same';
  } else {
    // 가진 것보다 새것이 없다 — 가진 것이 앞 VM 의 결과여도 같다: 고유 ID 를 싣지 않는 옛 판 엣지가 그 옛 결과를 다시 보낸 것이다(받으면 앞 VM 의 OS 가 새 VM 에 붙는다)
    if (had && (had.at || 0) >= inc.at && (had.okAt ?? -1) >= (inc.okAt ?? -1)) return 'same';
    // 시도는 새것인데 OS 를 읽은 때가 앞 VM 의 결과보다 나중이 아니다 — 그 OS 는 앞 VM 의 것이다(옛 판 엣지는 새 VM 의 조회가 실패해도 앞 VM 의 OS 를 남겨 보낸다)
    if (had && !prev && inc.okAt != null && inc.okAt <= (had.okAt ?? -1)) Object.assign(inc, { os: '', osId: '', osVersion: '', kernel: '', okAt: null, error: inc.error || '결과 없음' });
  }
  // 쓰기 순서 표지는 **지금**(중앙이 쓴 때) — 시도 시각(엣지의 at)은 예전일 수 있다. JSON 모드에서 받은 것을 DB 가 돌아올 때 '이미 있음' 으로 건너뛰지 않게(v3.76.1).
  const st = stampNow();
  const osInc = !prev || timeSources(prev, inc, stamps.get(vm.id) || null, st).osB;   // OS 칸을 엣지 결과가 정했나(관측 시각끼리 — mergeGuest 와 같은 판정)
  const next = normalized(prev ? mergeGuest(prev, inc, stamps.get(vm.id) || null, st) : inc);
  // 이름 · 위치 · 설정값은 지금 스냅샷 값(합친 쪽이 옛 시도 칸이어도)
  Object.assign(next, { vmName: vm.name || '', vcenterId: vm.vcenterId, host: vm.host || '', cluster: vm.cluster || '', esxiGuestOS: vm.guestOS || '' });
  normalized(next);
  map.set(vm.id, next);
  stamps.set(vm.id, st);
  if (osInc) { if (next.os || next.okAt != null) { ostamps.set(vm.id, st); ownOs.add(vm.id); } else { ostamps.delete(vm.id); ownOs.delete(vm.id); } }
  ownAtt.add(vm.id);
  if (importPending) { pendAtt.add(vm.id); if (osInc) { if (next.os || next.okAt != null) pendOs.add(vm.id); else pendOs.delete(vm.id); } }
  if (!prev) keyOf.delete(vm.id);
  noteKey(own);
  dirty.add(vm.id); redoOnly.delete(vm.id); removed.delete(vm.id); goneAt.delete(vm.id); gen += 1; if (mode === 'json') jsonDirty = true;
  if (prev && prev.os && next.os && (next.okAt ?? -1) > (prev.okAt ?? -1) && mode === 'db' && guestOsChanged(prev, next)) {
    const prevAt = Number.isFinite(prev.okAt) ? prev.okAt : (Number.isFinite(prev.at) ? prev.at : null);
    pendingChanges.push([t(next.vcenterId, 200) || '', keyOf.get(vm.id) || `vm:${vm.id}`, 'guest', vm.id, t(next.vmName, 200), next.okAt, prevAt,
      t(prev.os, 200), t(next.os, 200), t(`${prev.family || ''}|${prev.osId || ''}|${prev.osVersion || ''}`, 300), t(`${next.family || ''}|${next.osId || ''}|${next.osVersion || ''}`, 300)]);
  }
  persistSoon();
  return 'new';
}
export function getScanInfo(vmId) { ready(); return map.get(vmId) || null; }
/** 스냅샷 VM 하나의 마지막 조회 결과(실패도) — 다시 조회할 때인지 볼 때 쓴다(그 id 를 다시 받은 다른 VM 의 결과면 null — 이 VM 은 아직 조회하지 않았다). */
export function scanInfoOf(vm) { if (!vm || vm.id == null) return null; ready(); return recordOf(vm); }

/**
 * 스냅샷 VM 하나의 게스트 조회 결과(OS 를 읽은 적이 있는 것만) — Summary 합계 · VM 목록의 보완 출처(osActual.pickVmOs guestOf · v3.73 실제 OS 5단계).
 *   같은 VM 의 결과인지는 recordOf 하나가 본다(moref 재사용 · 같은 주소로 vCenter 재구축이면 붙이지 않는다).
 */
export function guestOsOf(vm) {
  const r = scanInfoOf(vm);
  return r && r.os ? r : null;
}

/** @param {(r:object)=>boolean} [keep] 행 필터(v2.599 — 범위 계정 요약은 그 범위 행으로만 센다). */
export function osSummary(keep = null, snap = null) {
  ready();
  const all = rowsOf(snap);
  const rows = keep ? all.filter(keep) : all;
  const byFamily = {};
  for (const r of rows) { const f = r.family || '미상'; byFamily[f] = (byFamily[f] || 0) + 1; }
  return {
    scanned: rows.length,
    mismatches: rows.filter((r) => r.mismatch).length,
    errors: rows.filter((r) => r.error).length,
    byFamily: Object.entries(byFamily).map(([family, count]) => ({ family, count })).sort((a, b) => b.count - a.count),
    lastAt: rows.reduce((mx, r) => Math.max(mx, r.at || 0), 0) || null,
  };
}

/**
 * '지워졌다' 를 판정할 수 있는 범위 — 게스트 조회 기록(pruneMissing)과 Tools 보고 기록(osRecorder.js pruneLatest)이 같은 규칙을 쓴다(한 벌).
 *   known: 알려진 vCenter(등록부 ∪ 스냅샷 — status 무관) · registryKnown: 등록부를 읽었는가(null 이면 vCenter 단위 정리를 하지 않는다) ·
 *   complete: 지금 인벤토리를 **온전히 읽은** vCenter(status connected · 첫 병합 끝 · 읽히지 않는 사유 없음).
 * 스냅샷을 모르면 null(아무것도 지우지 않는다).
 * @param {object} snap
 * @param {{ registryIds?: Iterable<string>|null, unread?: Map<string,string> }} [opt] unread 를 주지 않으면 unreadVcenterReasons(snap).
 */
export function pruneScopeOf(snap, { registryIds = [], unread = null } = {}) {
  if (!snap || typeof snap !== 'object' || !Array.isArray(snap.vcenters)) return null;
  const registryKnown = registryIds !== null;
  const known = new Set([...(registryIds || [])].map((x) => String(x ?? '')).filter(Boolean));
  for (const vc of snap.vcenters) if (vc && vc.id != null) known.add(String(vc.id));
  const un = unread instanceof Map ? unread : unreadVcenterReasons(snap);
  const complete = new Set();
  if (snap.initial !== true) {
    for (const vc of snap.vcenters) {
      const id = vc && vc.id != null ? String(vc.id) : '';
      if (id && vc.status === 'connected' && !un.has(id)) complete.add(id);
    }
  }
  return { known, complete, registryKnown };
}

/**
 * 등록부의 vCenter id(정리의 '알려진 vCenter' — 스냅샷 vCenter 와 합친다). v3.69: osScanner.js 에서 옮겼다(기록기도 쓴다).
 * 등록부를 **못 읽었으면 null** — 그때는 vCenter 단위 정리를 하지 않고(손상 한 번이 전 vCenter 의 OS 기록을 지우지 않게) 성격 지정도 '등록에서 빠짐' 이라 하지 않는다. '못 읽음' 은 넷이다:
 *   읽기 오류 · 파싱 실패(파일이 그 자리에 있다) · **손상이라 옆으로 옮겨짐**(vcenter/registry.js 가 몇 초 안에 `vcenters.json.corrupt.<ms>` 로 옮긴다 — 그 뒤로는 '파일 없음' 이다) ·
 *   그 동안 다른 자리(옛 자리 · 예제)의 목록이 대신 답함. 디버깅 4회차(재현): 옮겨진 것을 '등록 0개' 로 읽어 10분 정리가 OS 기록 167행을 모두 지웠고, 등록부를 되돌려도 꺼진 VM 의 OS ·
 *   게스트 조회 결과는 돌아오지 않았다 · 성격 지정 25건이 모두 '정리 대상 — vCenter 가 등록에서 빠짐' 이었다.
 * 판정은 config.js vcenterRegistryUnknown 하나(같은 식이 여섯 곳에 갈라져 있었다). 파일도 보존본도 없으면(미구성 · 데모) 빈 목록이다. 관리자가 등록부를 새로 저장하면 그 목록이 등록부다(v2.612 규약).
 */
export function registryVcIds() {
  try {
    const r = loadVcenterConfig();
    if (vcenterRegistryUnknown(r)) return null;
    return (r.vcenters || []).map((v) => v?.id).filter(Boolean);
  } catch { return null; }
}

/**
 * 삭제된 VM·vCenter 의 레코드 정리.
 *
 * v2.742(감사 VC-04 — 재현): 예전에는 '스냅샷 VM 목록에 없는 레코드' 를 전부 지웠다. 그런데 스냅샷 VM 목록은 첫 수집 중(pending — VM 0개)·
 *   첫 병합 전 골격(initial)·연결 실패로 lastGood 가 만료됐거나 재시작 직후 인증 정지라 인벤토리가 빈 vCenter 에서 **비어 있다** —
 *   그 vCenter 의 OS 탐지 기록이 전부 지워졌고, 다시 얻으려면 VM 마다 게스트 로그인이 필요했다(대장의 '실제 OS'·'불일치' 가 사라짐).
 *   이제 지우는 것은 둘뿐이다(vmtrack/service.js '등록된 vCenter 기준' 규칙과 같은 판단 · 범위는 pruneScopeOf 한 벌):
 *   ① 알려진 vCenter(등록부 ∪ 스냅샷 — status 무관) 밖의 레코드 = 등록에서 지워진 vCenter
 *   ② 지금 인벤토리를 **온전히 읽은** vCenter(status connected · 첫 병합 끝 · 읽히지 않는 사유 없음 — metrics/unreadVcenters.js 한 벌)
 *      에서 사라진 VM
 *   스냅샷 자체가 없으면 아무것도 지우지 않고, 첫 병합 전(initial)이면 ② 를 하지 않으며, 등록부를 못 읽었으면(registryIds null) ① 을 하지 않는다.
 *
 * @param {object} snap 스냅샷(store.get())
 * @param {{ registryIds?: Iterable<string>|null }} [opt] 등록부의 vCenter id(데모·mock 은 비어 있을 수 있다 — 스냅샷 vCenter 와 합친다).
 *        null = 등록부를 못 읽음(① 생략).
 * @returns {{ removed: number, removedVcenter: number, removedVm: number, keptUnread: number }}
 */
export function pruneMissing(snap, { registryIds = [] } = {}) {
  ready();
  const out = { removed: 0, removedVcenter: 0, removedVm: 0, keptUnread: 0 };
  const scope = pruneScopeOf(snap, { registryIds });
  if (!scope) return out;   // 스냅샷을 모르면 지우지 않는다
  const present = new Set((snap.vms || []).map((v) => v?.id).filter((x) => x != null));
  const drop = (id) => { map.delete(id); keyOf.delete(id); stamps.delete(id); ostamps.delete(id); ownAtt.delete(id); ownOs.delete(id); pendAtt.delete(id); pendOs.delete(id); dirty.delete(id); redoOnly.delete(id); redoIds.delete(id); removed.add(id); goneAt.set(id, stampNow()); gen += 1; if (mode === 'json') jsonDirty = true; };
  for (const [id, r] of [...map.entries()]) {
    const vcId = String(r?.vcenterId ?? '');
    if (!scope.known.has(vcId)) {
      if (scope.registryKnown) { drop(id); out.removedVcenter += 1; } else out.keptUnread += 1;
      continue;
    }
    if (present.has(id)) continue;
    if (scope.complete.has(vcId)) { drop(id); out.removedVm += 1; continue; }
    out.keptUnread += 1;   // 지금 그 vCenter 의 VM 목록을 온전히 모른다 — 지우지 않는다
  }
  out.removed = out.removedVcenter + out.removedVm;
  if (out.removed) persistSoon();
  return out;
}
