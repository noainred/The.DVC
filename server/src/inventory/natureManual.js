/**
 * inventory/natureManual.js — VM 성격 수동 지정 저장(v3.80 · 설계 docs/design/real-os-nature · 사용자 컨펌 2026-12-06 '모두 제안대로').
 * CONFIG_DIR/vm-nature-manual.json — 사람이 정하는 설정(비밀 없음 · 포탈 백업 · 복원 대상 — 결정 ④).
 *   os-inventory.db 에 두지 않는다: 그 파일은 다시 모을 수 있는 수집 데이터라 백업(backup/service.js ALLOW_EXT — *.json · *.env)에 없고,
 *   지정은 다시 모을 수 없는 사람의 결정이다(복원 · 이전 때 사라지면 안 된다).
 *
 *   · 항목 = { vcenterId, uuid(instanceUuid — vmNature.natureUuidOf), nature('appliance'|'general'), product, reason, by, at, reviewedAt, reviewedBy, rev, vmId, vmName,
 *     seenOs, seenOsSrc, seenAuto }.
 *     seenOs(판정 열쇠) · seenOsSrc('tools'|'guest') — 지정 · 다시 확인할 때 화면이 보인 OS(확실한 판정일 때만) · seenAuto — 지정할 때의 자동 판정(제품 정보를 읽었을 때만).
 *       '지정한 뒤 OS 가 바뀜' 은 이것과 지금 OS 를 견준다(디버깅 3회차: 변경 이력만으로는 확인 출처가 바뀌거나 관측이 늦게 들어오거나 저장소가 새로 만들어지면 바뀐 VM 이 '정상' 이었다).
 *       없으면(옛 항목 · 그때 OS 를 몰랐음) 변경 이력으로 본다. 판정은 natureView.osChangeOf 하나.
 *     at · reviewedAt 은 **실제 시각**(화면 날짜 · 기한 · OS 바뀜 판정), rev 는 쓰기마다 오르는 **판**(화면이 본 판과 다르면 409 'nature-changed').
 *     둘을 나눈 까닭 — 반증 E 2회차 N3: 한 칸이던 때 파일의 lastRev 가 미래면 새 지정의 시각이 하루 미래로 적혔다. 같은 밀리초에 두 번 쓰여도 판은 겹치지 않는다.
 *   · 기한이 없다(결정 ③) — 성격은 사실 기록이라 기한이 지나 저절로 풀리면 같은 경고가 되살아나 재지정만 반복된다. 대신 낡았을 수 있는 지정을
 *     '다시 확인' 으로 알린다(natureView.js — 지정 뒤 OS 종류 · 주 버전이 바뀜 · 1년 넘음). 루트 규칙 '보류에는 시한' 과의 관계는 docs/rules/vcenter.md v3.80 절.
 *   · 읽기 · 세대 · 쓰기 규칙은 util/watchedJsonFile.js 하나(스냅샷 보류와 같은 판정) — 못 읽은 파일은 **지정 없음이 아니다**(직전 목록을 이어 쓰고 쓰기는 503).
 *   · 여러 건 쓰기는 하나라도 걸리면 **아무것도 바꾸지 않는다**(일부만 지정된 상태를 만들지 않는다) — 범위 판정(조회 밖 404 → 쓰기 밖 403)은 라우트가 먼저 한다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { makeWatchedJsonFile } from '../util/watchedJsonFile.js';
import { numOrNull } from '../util/numOrNull.js';
import { MANUAL_NATURES, natureKey, natureRevOf, natureRevNum, NATURE_REV_MAX, SEEN_OS_MAX } from './vmNature.js';
import { hasVisibleText, hasControlChar, cleanLine } from '../util/visibleText.js';
import { osOnEdge } from './osRecorder.js';   // 법인 엣지 판정 한 벌(지정은 중앙에서만 — 엣지의 지정 파일은 판정에 쓰지 않는다)

export const NATURE_FILE_NAME = 'vm-nature-manual.json';
const FILE = () => path.join(config.configDir, NATURE_FILE_NAME);
export const NATURE_MAX = 3000;
export const NATURE_REASON_MAX = 200;
export const NATURE_PRODUCT_MAX = 100;
/** 한 번에 바꾸는 VM 수 상한(요청 본문 · 감사 줄 수). */
export const NATURE_BATCH_MAX = 500;
const UUID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const txt = (s, max) => (typeof s === 'string' ? s.trim().slice(0, max) : '');
/** 길이를 넘으면 자른다 — 짝을 이루는 글자(이모지 등)의 앞쪽만 남기지 않게. */
const cut = (s, max) => { if (s.length <= max) return s; const c = s.slice(0, max); return (/[\uD800-\uDBFF]$/.test(c) ? c.slice(0, -1) : c).trimEnd(); };
/** 사람이 읽는 글 칸 하나 — 한 줄 글로 정리(util/visibleText.cleanLine)하고 길이를 맞춘다. 지정 파일 · 감사 · 화면이 같은 글을 쓴다. */
export const natureField = (v, max) => cut(cleanLine(v), max);
/** VM 이름 상한(지정 파일 · 감사). */
export const NATURE_NAME_MAX = 200;
// 적힌 값과 읽은 값이 다른가 — 자름 · 제어 문자 지움 · 글자가 아닌 값(디버깅 3회차: 제어 문자 · 수로 적은 사유가 표지 없이 빈칸이 되거나 바뀌었다). 앞뒤 빈칸만 다른 것은 같다고 본다
const textAltered = (raw, v) => !(raw == null || raw === '' ? v === '' : typeof raw === 'string' && raw.trim() === v);
/** 지정할 때 본 OS 의 판정 열쇠 모양 — '종류|버전|에디션'(osIdentity.labelOfIdentity). */
const SEEN_OS_RE = /^[^|]{1,200}\|[^|]{0,100}\|/;
const SEEN_SRC = Object.freeze(['tools', 'guest']);
// 시각도 판 상한 아래만 — 손으로 적은 거대한 at 이 판(판 없는 항목은 시각이 판)을 상한 밖으로 끌고 가지 않게(반증 E 3회차 R-1)
const tms = (v) => { const n = numOrNull(v); return n != null && n > 0 && n < NATURE_REV_MAX ? Math.trunc(n) : null; };
export const natureRev = natureRevOf;   // 판 규칙은 vmNature.js 하나

/** 한 항목 정리(순수) — 모르는 키 · 모양이 틀린 항목은 버린다(null). */
export function normNature(raw) { return normNatureDetail(raw).entry; }

const NATURE_KEYS = new Set(['vcenterId', 'uuid', 'nature', 'product', 'reason', 'by', 'at', 'reviewedAt', 'reviewedBy', 'rev', 'vmId', 'vmName', 'seenOs', 'seenOsSrc', 'seenAuto']);
/**
 * 한 항목 정리 + 값을 바꿨는지(반증 E 5회차 T-1: 손으로 고친 항목이 다음 아무 쓰기에서 경고 없이 바뀌었다).
 *   entry null = 읽을 수 없음(필수 칸이 틀림) — **열쇠 칸(vcenterId · uuid)은 자르지 않는다**: 잘라 맞추면 다른 VM 의 열쇠가 된다(64자 넘는 uuid 가 잘려 열쇠가 바뀌었다).
 *   altered = 읽기는 했지만 값을 버리거나 바꿨다(긴 글 · 제어 문자 · 글자가 아닌 값 · 지정보다 앞선 확인 시각 · 모르는 칸 · 판으로 받지 않은 rev · 일반 VM 의 제품 이름 ·
 *     모양이 틀린 seenOs · seenAuto) — 쓰기는 막지 않고 알린다. 포탈이 쓴 항목은 다시 읽어도 바뀌지 않는다(시험이 고정한다).
 */
function normNatureDetail(raw) {
  if (!isObj(raw)) return { entry: null, altered: false };
  const vcRaw = typeof raw.vcenterId === 'string' ? raw.vcenterId.trim() : '';
  const uuid = typeof raw.uuid === 'string' ? raw.uuid.trim() : '';
  const at = tms(raw.at);
  if (!vcRaw || vcRaw.length > 200 || uuid.length > 64 || !UUID_RE.test(uuid) || uuid.startsWith('vm:') || !MANUAL_NATURES.includes(raw.nature) || at == null) return { entry: null, altered: false };
  const reviewedAt = tms(raw.reviewedAt);
  const reviewOk = reviewedAt != null && reviewedAt >= at;
  let altered = Object.keys(raw).some((k) => !NATURE_KEYS.has(k));
  const text = (v, max) => { const c = natureField(v, max); if (textAltered(v, c)) altered = true; return c; };
  const product = text(raw.product, NATURE_PRODUCT_MAX); const reviewer = text(raw.reviewedBy, 128);
  const vmId = txt(raw.vmId, 200) || null;   // id 는 글이 아니다 — 바꾸지 않는다(앞뒤 빈칸만)
  if (raw.vmId != null && raw.vmId !== '' && (typeof raw.vmId !== 'string' || raw.vmId.trim() !== vmId)) altered = true;
  const entry = {
    vcenterId: vcRaw, uuid, nature: raw.nature,
    product: raw.nature === 'appliance' ? (product || null) : null,
    reason: text(raw.reason, NATURE_REASON_MAX), by: text(raw.by, 128) || null, at,
    reviewedAt: reviewOk ? reviewedAt : null, reviewedBy: reviewOk ? (reviewer || null) : null,
    rev: natureRevNum(raw.rev),   // 판(없으면 null — 손으로 적은 항목은 기준 시각이 판 · vmNature.natureRevOf)
    vmId, vmName: text(raw.vmName, NATURE_NAME_MAX),
  };
  // 지정할 때 본 OS · 자동 판정 — 모양이 맞을 때만(없는 것은 칸을 두지 않는다 — 옛 항목과 같다)
  const osOk = typeof raw.seenOs === 'string' && raw.seenOs.length <= SEEN_OS_MAX && SEEN_OS_RE.test(raw.seenOs) && cleanLine(raw.seenOs) === raw.seenOs && SEEN_SRC.includes(raw.seenOsSrc);
  if (osOk) { entry.seenOs = raw.seenOs; entry.seenOsSrc = raw.seenOsSrc; } else if (raw.seenOs != null || raw.seenOsSrc != null) altered = true;
  if (MANUAL_NATURES.includes(raw.seenAuto)) entry.seenAuto = raw.seenAuto; else if (raw.seenAuto != null) altered = true;
  if ((raw.nature !== 'appliance' && product !== '')
    || (raw.reviewedAt != null && raw.reviewedAt !== '' && !reviewOk)
    || (raw.rev != null && raw.rev !== '' && entry.rev == null)) altered = true;
  return { entry, altered };
}

/**
 * 같은 열쇠가 두 번 있으면 앞의 것(파일에 먼저 적힌 것)만 — 손으로 고친 파일이 같은 VM 을 두 번 적어도 판정이 번갈아 바뀌지 않게.
 * 상한(NATURE_MAX)을 넘는 항목이 있으면 그 수를 _overLimit 에 적는다 — 그동안 쓰기를 거절한다(반증 E B3: 잘린 목록으로 쓰면 넘친 지정이 파일에서 지워졌다).
 * 파일의 lastRev(이 포탈이 마지막으로 낸 판)를 읽어 둔다 — 재시작 뒤에도 새 판이 앞 판과 겹치지 않게(반증 E B4).
 */
// _dropped — 읽을 수 없는 항목(모양 · 시각 상한 밖) · 같은 열쇠 두 번째 항목 수. 상한 넘침과 같이 그동안 쓰기를 거절한다 — 저장하면 그 항목이 파일에서 지워진다
//   (반증 E 4회차 S-4: 손으로 적은 항목이 경고 없이 빠지고 다음 아무 쓰기에서 소실됐다)
// _altered — 읽기는 했지만 값을 버리거나 자른 항목 수(쓰기는 막지 않는다 — 다음 저장 때 파일도 그렇게 바뀌므로 알린다 · 반증 E 5회차 T-1)
// _issues — 문제 항목마다 { kind:'dropped'|'over'|'altered', vc } (vc 는 그 항목의 vCenter id — 읽을 수 없는 항목은 모를 수 있어 null).
//   범위 계정에는 범위 안 수만 싣고, 범위 밖 · 귀속 모름의 **저장을 막는** 문제는 '다른 범위' 표지로만(디버깅 1회차: 범위 밖 항목의 수 · '파일을 고치세요' 가 범위 관리자에게 나갔다)
let _overLimit = 0; let _dropped = 0; let _altered = 0; let _fileLastRev = 0; let _lastWarnKey = '0|0|0'; let _issues = [];
// 이 프로세스가 낸 마지막 판(issueRev — 아래). 읽기(normalizeList)가 지금 파일에 맞춰 내리므로 저장소(_file)보다 먼저 둔다.
let _lastIssued = 0;
// 이 프로세스가 낸 판 가운데 '보통' 판(시각 크기 — 2^51 아래)의 최대. 손으로 적은 거대한 판에 이어 낸 판은 넣지 않는다(그것은 회복 때 버려도 겹칠 일이 없다)
let _lastNormalIssued = 0;
const vcOfRaw = (raw) => (isObj(raw) && typeof raw.vcenterId === 'string' && raw.vcenterId.trim() ? raw.vcenterId.trim() : null);
function normalizeList(v) {
  _overLimit = 0; _dropped = 0; _altered = 0; _issues = [];
  _fileLastRev = (v && natureRevNum(v.lastRev)) || 0;
  // 없음 · 손상 — 같은 문제로 돌아오면 다시 알린다(반증 E 7회차 V-1). 판도 아래와 같은 규칙으로 내린다(디버깅 3회차: 손으로 적은 큰 판에 한 번 쓴 뒤 파일을 **지우면** 내려오지 않아 저장이 계속 막혔다)
  if (!v) { _lastWarnKey = '0|0|0'; if (_lastIssued > _lastNormalIssued) _lastIssued = _lastNormalIssued; return []; }
  const seen = new Set(); const out = []; const where = [];   // where — 문제 항목의 자리(수가 같아도 다른 항목이면 다시 알린다)
  let maxRev = _fileLastRev;
  for (let i = 0; i < v.items.length; i += 1) {
    const raw = v.items[i];
    const d = normNatureDetail(raw); const e = d.entry;
    if (!e) { _dropped += 1; _issues.push({ kind: 'dropped', vc: vcOfRaw(raw) }); if (where.length < 50) where.push(`d${i}`); continue; }
    const k = natureKey(e.vcenterId, e.uuid); if (seen.has(k)) { _dropped += 1; _issues.push({ kind: 'dropped', vc: e.vcenterId }); if (where.length < 50) where.push(`d${i}`); continue; }
    seen.add(k);
    if (out.length >= NATURE_MAX) { _overLimit += 1; _issues.push({ kind: 'over', vc: e.vcenterId }); continue; }
    if (d.altered) { _altered += 1; _issues.push({ kind: 'altered', vc: e.vcenterId }); if (where.length < 50) where.push(`a${i}`); }
    const r = natureRevOf(e); if (r != null && r > maxRev) maxRev = r;
    out.push(e);
  }
  // 이 프로세스가 낸 마지막 판을 지금 파일에 맞춘다 — 손으로 적은 큰 판에 한 번 쓴 뒤 파일을 바로잡아도 재시작 전까지 모든 쓰기가 '판 상한' 으로 막혔다(디버깅 1회차).
  //   내리되 이 프로세스가 낸 **보통 판**(_lastNormalIssued — 시각 크기의 판) 아래로는 내리지 않는다: 실행 중 파일이 옛 사본으로 되돌려져도
  //   같은 밀리초 · 시계 되감김에서 앞서 낸 판을 다시 내지 않는다(디버깅 2회차: 바닥 없이 내려 판 재사용 — 옛 화면의 확인이 다른 지정에 통과).
  if (_lastIssued > maxRev) _lastIssued = Math.max(maxRev, _lastNormalIssued);
  // 경고는 상태가 바뀔 때만(반증 E 6회차 U-2: 같은 파일을 30초 재확인마다 다시 읽어 같은 줄을 계속 찍었다)
  const warnKey = `${_overLimit}|${_dropped}|${_altered}${where.length ? `|${where.join(',')}` : ''}`;
  if (warnKey === _lastWarnKey) return out;
  _lastWarnKey = warnKey;
  if (_overLimit) console.warn(`[vm-nature] 지정 파일에 상한(${NATURE_MAX}건)보다 많은 지정이 있습니다 — 앞의 ${NATURE_MAX}건만 쓰고 저장은 거절합니다(넘친 ${_overLimit}건을 지우지 않게)`);
  if (_altered) console.warn(`[vm-nature] 지정 파일의 항목 ${_altered}건을 규칙에 맞게 고쳐 읽었습니다(긴 글 자름 · 보이지 않는 제어 문자 지움 · 글자가 아닌 값 · 지정보다 앞선 확인 시각 · 모르는 칸) — 다음 저장 때 파일도 그렇게 바뀝니다`);
  if (_dropped) console.warn(`[vm-nature] 지정 파일에 읽을 수 없거나 같은 VM 을 두 번 적은 항목 ${_dropped}건이 있습니다 — 판정에서 빼고 저장은 거절합니다(그 항목이 지워지지 않게)`);
  return out;
}

const _file = makeWatchedJsonFile(FILE, {
  // 앞의 BOM(U+FEFF)은 벗긴다 — Windows 메모장 · PowerShell 5 가 붙이는 보이지 않는 글자 하나로 지정 전부가 '손상' 으로 옮겨졌다(디버깅 2회차)
  parse: (t) => { const p = JSON.parse(String(t).replace(/^\uFEFF/, '')); if (!isObj(p) || !Array.isArray(p.items)) throw new Error('items 배열이 아닙니다'); return p; },
  normalize: normalizeList,
  tag: 'vm-nature',
  corruptSibling: true,   // 보존 파일이 남아 있는 동안 손상 표지 · 이름 · 시각(재시작 · 저장 뒤에도 · 지우면 풀림 — 반증 E 2회차 N2 · 3회차 R-3 · 디버깅 1회차)
  racyParse: true,        // 막 바뀐 파일의 파싱 실패는 손상으로 옮기지 않고 창이 지난 뒤 다시 본다(제자리에서 쓰는 중 — 디버깅 1회차)
});

/** 세대 — 응답 캐시 열쇠(genKey)에 넣는다(저장 즉시 반영 · 파일이 밖에서 바뀐 것도 따라간다 — util/watchedJsonFile.js). */
export function natureGeneration() { return _file.generation(); }
/** 파일 상태만(목록 없이) — 응답에 목록과 함께 싣는 곳은 natureState 를 쓴다(같은 읽기). */
export function natureFileState() { const { map: _m, ...rest } = natureState(); void _m; return rest; }
/**
 * 응답 캐시 세대 조각 — 지정 세대 + 못 읽음(5축 M1: 읽힘 ↔ 못 읽음 전이는 세대를 올리지 않아 표지가 캐시에 남았다). 세대를 먼저 물어야 못 읽음이 지금 상태다.
 */
export function natureGenKey() {
  if (osOnEdge()) return `e${edgeSig()}`;   // 엣지 — 지정 파일의 있음 · 건수만(감시기를 타지 않는다)
  const g = _file.generation();
  // 손상 — **어느** 보존 파일인지도(디버깅 4회차: 손상 → 또 손상은 내용이 둘 다 '없음' 이라 세대가 그대로다. 화면들이 첫 보존 파일의 이름을 다음 스냅샷까지 말해 옛 파일을 고치게 했다)
  const c = _file.corrupt() ? `c${String(_file.corruptFile()?.name || '').split('.').pop()}` : '';
  return `n${g}${_file.unreadable() ? 'u' : ''}${c}${_file.corruptInPlace() ? 'p' : ''}`;
}

let _map = null; let _mapGen = -1; let _mapUnreadable = false;
/**
 * 판정용 Map(natureKey → 항목) + 파일 상태를 **한 번에**(반증 E 3회차 R-2: 목록과 상태를 따로 물으면 그 사이 재읽기가 끼어 '못 읽음 표지 없음 + 빈 목록으로 센 수' 가 한 응답에 나갔다).
 *   세대가 같으면 만든 Map 을 다시 쓴다(요청마다 3천 건을 다시 묶지 않게). 못 읽는 동안에도 직전 목록으로(지정 없음이 아니다).
 *   neverRead — 기동 뒤 한 번도 내용을 적용하지 못함(못 읽음일 때만 뜻이 있다 — 그때 지정 수는 모른다) · corruptFile — 가장 새 보존 파일 { name, at } ·
 *   corruptInPlace — 손상된 원본을 옮기지 못해 그 자리에 있음(보존 파일이 없다 — 저장을 거절한다).
 * @returns {{ map: Map<string, object>, gen: number, unreadable: boolean, neverRead: boolean, corrupt: boolean, corruptFile: {name:string, at:number}|null, corruptInPlace: boolean, overLimit: number }}
 */
export function natureState() {
  if (osOnEdge()) { const f = edgeFileInfo(); return { ...EDGE_STATE_BASE, edgeFile: f.present ? f : null, edgeIgnored: f.present && f.count > 0 ? f.count : 0 }; }
  const g = _file.generation();
  if (!_map || g !== _mapGen || _file.unreadable() !== _mapUnreadable) {
    const r = _file.load();   // 목록과 세대를 같은 읽기에서(r3770q R2 — 따로 물으면 옛 목록 · 새 세대가 짝이 될 수 있다)
    _map = new Map(r.value.map((e) => [natureKey(e.vcenterId, e.uuid), e]));
    _mapGen = r.gen; _mapUnreadable = r.unreadable;
  }
  // 아래 값은 모두 방금 본(또는 그대로인) 같은 읽기의 상태다 — 이 함수 안에서는 다시 읽지 않는다
  return { map: _map, gen: _mapGen, unreadable: _mapUnreadable, neverRead: _mapUnreadable && !_file.everRead(), corrupt: _file.corrupt(), corruptFile: _file.corruptFile(), corruptInPlace: _file.corruptInPlace(),
    overLimit: _overLimit, dropped: _dropped, altered: _altered, issues: _issues, edgeIgnored: 0, lastRev: _fileLastRev || null };
}
const EMPTY_MAP = Object.freeze(new Map());

// ── 법인 엣지 — 지정은 중앙에서만 받는다(설계 §6). 엣지에 남은 지정 파일은 **판정 경로(감시기)에 올리지 않는다**: 있는지 · 몇 건인지만 읽는다(옮기지 않음 · 쓰지 않음).
//   디버깅 2회차: 1회차는 목록만 비우고 감시기는 그대로 돌려, 엣지가 쓰지도 않는 파일의 못 읽음 · 손상(보존 파일로 옮김) · 항목 문제 배너가
//   '판정에서 빠졌다 · 파일을 고치세요 · 다시 지정하세요 · 마지막 지정으로 판정합니다' 를 말했고 '판정에 쓰지 않습니다' 와 한 화면에서 어긋났다.
let _edgeMemo = null;   // { sig, info } — 서명이 같으면 다시 읽지 않는다
function edgeSig() { try { const st = fs.statSync(FILE()); return `${st.mtimeMs}:${st.ctimeMs}:${st.size}:${st.ino}`; } catch (e) { return e?.code === 'ENOENT' ? 'none' : 'err'; } }
/** 엣지의 지정 파일 — { present, count }(count null = 있지만 읽을 수 없는 파일). */
function edgeFileInfo() {
  const sig = edgeSig();
  if (_edgeMemo && _edgeMemo.sig === sig) return _edgeMemo.info;
  let info;
  if (sig === 'none') info = { present: false, count: 0 };
  else {
    let count = null;
    try { const p = JSON.parse(String(fs.readFileSync(FILE(), 'utf8')).replace(/^\uFEFF/, '')); if (isObj(p) && Array.isArray(p.items)) count = p.items.length; } catch { count = null; }
    info = { present: true, count };
  }
  _edgeMemo = { sig, info };
  return info;
}
/** 엣지 상태 — 판정에 쓰는 지정 0건(아는 수) · 파일 문제 표지 없음. */
const EDGE_STATE_BASE = Object.freeze({ edge: true, map: EMPTY_MAP, gen: 0, unreadable: false, neverRead: false, corrupt: false, corruptFile: null, corruptInPlace: false, overLimit: 0, dropped: 0, altered: 0, issues: Object.freeze([]) });
/**
 * 응답 표지 한 벌(Summary · VM 목록 · 점검 카드 — 라우트마다 복제하지 않는다). natureState 의 같은 읽기에서 만든다.
 *   기동 뒤 한 번도 못 읽음(natureNeverRead)이면 부르는 쪽이 지정 수를 싣지 않는다(모른다 — 0 이 아니다).
 */
export function natureFlagsOf(st, allowed = null) {
  // 엣지 — 쓰지 않는 파일이 있다는 것만(건수 · 읽을 수 없음). 판정 · 저장에 영향이 있다는 표지는 싣지 않는다(디버깅 2회차)
  if (st?.edge) return st.edgeFile ? { ...(st.edgeFile.count > 0 ? { natureEdgeIgnored: st.edgeFile.count } : {}), ...(st.edgeFile.count == null ? { natureEdgeFileUnreadable: true } : {}) } : {};
  const c = issueCountsOf(st, allowed); const now = corruptNowOf(st, allowed);
  return {
    ...(st.unreadable ? { natureUnreadable: true, ...(st.neverRead ? { natureNeverRead: true } : {}) } : {}),
    // 손상 — 그 뒤에 새로 정한 지정도 싣는다: 보존 파일의 이름을 되돌리면 지금 파일을 덮어 그 지정이 사라진다(디버깅 3회차)
    ...(st.corrupt ? { natureCorrupt: true, ...(st.corruptFile ? { natureCorruptFile: st.corruptFile } : {}), ...(st.corruptInPlace ? { natureCorruptInPlace: true } : {}),
      ...(now ? { natureCorruptNow: now } : {}), ...(allowed ? { natureCorruptShared: true } : {}) } : {}),
    ...(c.over ? { natureOverLimit: c.over } : {}),
    ...(c.dropped ? { natureDropped: c.dropped } : {}),
    ...(c.altered ? { natureAltered: c.altered } : {}),
    ...(c.elsewhere ? { natureIssueElsewhere: true } : {}),
  };
}
/** 지금 적용한 지정 수 — 범위 계정(allowed: Set)에는 범위 안만. */
export function natureCountOf(st, allowed = null) {
  if (!(st?.map instanceof Map)) return 0;
  if (!allowed) return st.map.size;
  let n = 0; for (const e of st.map.values()) if (allowed.has(e.vcenterId)) n += 1;
  return n;
}
/**
 * 손상 뒤 지금 파일에 새로 정한 지정 수 — 범위 계정에는 범위 안만. 손상이 아니면 0.
 *   디버깅 4회차(재현): 새 지정이 다른 범위에만 있으면 범위 관리자에게 '보존 파일을 되돌리면 지정이 돌아온다' 고만 했다 — 그대로 하면 그 지정이 덮인다. 그래서 범위 계정에는 이 수와 상관없이
 *   **늘** 공유 표지(natureCorruptShared · 지정 목록은 corruptShared — '이 파일은 모든 범위의 지정을 함께 담는다')를 준다. '범위 밖에 새 지정이 있을 때만' 켜면 그 표지로 다른 법인에 지정이 있는지가 드러난다.
 */
export function corruptNowOf(st, allowed = null) { return st?.corrupt ? natureCountOf(st, allowed) : 0; }
/**
 * 지정이 바뀌었는지 알아보는 번호(점검 카드 — '몇 번째 지정까지 반영한 수' ). 전체 범위에는 파일의 마지막 판, 범위 계정에는 **범위 안 지정의 가장 큰 판**만
 *   (디버깅 3회차: 파일의 마지막 판은 범위 밖 지정이 바뀔 때마다 올라 다른 법인의 움직임이 보였다). 모르면 null(엣지 · 한 번도 못 읽음 · 지정 없음).
 */
export function natureScopeRev(st, allowed = null) {
  if (!st || st.edge || st.neverRead) return null;
  if (!allowed) return st.lastRev ?? null;
  let max = null;
  for (const e of st.map.values()) { if (!allowed.has(e.vcenterId)) continue; const r = natureRevOf(e); if (r != null && (max == null || r > max)) max = r; }
  return max;
}
/**
 * 항목 문제 수 — 범위 계정(allowed: Set)에는 범위 안 항목만 센다. 저장을 막는 문제(읽을 수 없음 · 겹침 · 상한 넘침)가 범위 밖 · 귀속 모름에 있으면 elsewhere
 *   (그 계정은 고칠 수 없지만 저장이 막혀 있다 — 이유는 알려야 한다). 바꿔 읽은 항목(altered)은 저장을 막지 않으므로 범위 밖은 말하지 않는다.
 */
export function issueCountsOf(st, allowed = null) {
  const list = Array.isArray(st?.issues) ? st.issues : [];
  if (!allowed) return { over: st?.overLimit || 0, dropped: st?.dropped || 0, altered: st?.altered || 0, elsewhere: false };
  const out = { over: 0, dropped: 0, altered: 0, elsewhere: false };
  for (const it of list) {
    const inside = it.vc != null && allowed.has(it.vc);
    if (inside) out[it.kind] += 1;
    else if (it.kind !== 'altered') out.elsewhere = true;
  }
  return out;
}
/** 판정용 Map 만(미리 보기 · 대상 해석) — natureState 와 같은 읽기. */
export function natureLookup() { const st = natureState(); return { map: st.map, gen: st.gen, unreadable: st.unreadable }; }

const UNREADABLE = Object.freeze({ ok: false, status: 503, code: 'natureUnreadable', reason: '성격 지정 파일을 읽지 못해 저장하지 않습니다 — 파일을 확인한 뒤 다시 시도하세요.' });
/** 손상된 원본이 아직 그 자리에 있다(옮기지 못함) — 쓰면 보존본 없이 덮인다. 못 읽음과 같은 code(다시 시도해도 같은 503). */
const CORRUPT_IN_PLACE = Object.freeze({ ok: false, status: 503, code: 'natureUnreadable', reason: '성격 지정 파일이 손상됐고 다른 이름으로 옮기지 못해 저장하지 않습니다(저장하면 손상된 원본이 덮입니다) — 파일을 복사해 두고 설정 폴더의 권한을 확인한 뒤 다시 시도하세요.' });
const FULL = Object.freeze({ ok: false, status: 400, code: 'nature-full', reason: `성격 지정은 ${NATURE_MAX}건까지입니다.` });
const OVER_LIMIT = () => ({ ok: false, status: 409, code: 'nature-over-limit', reason: `지정 파일에 상한(${NATURE_MAX}건)보다 많은 지정이 있어 저장하지 않습니다(넘친 ${_overLimit}건이 지워지지 않게) — 파일을 줄인 뒤 다시 시도하세요.` });
const DROPPED = () => ({ ok: false, status: 409, code: 'nature-dropped-items', reason: `지정 파일에 읽을 수 없거나 같은 VM 을 두 번 적은 항목 ${_dropped}건이 있어 저장하지 않습니다(저장하면 그 항목이 지워지므로) — 파일을 고치세요.` });
const CHANGED = (n) => ({ ok: false, status: 409, code: 'nature-changed', reason: `그 사이 ${n}대의 지정이 바뀌었습니다 — 목록을 다시 받은 뒤 다시 시도하세요.` });   // 누가 바꿨는지 단정하지 않는다(응답을 잃은 자기 저장과도 부딪친다 · 디버깅 4회차)
// 판으로 받을 수 있는 값만(vmNature.natureRevNum — 0 · 소수 · 2^52 이상은 어떤 판과도 맞을 수 없어 '그 사이 다른 사람이 바꿨습니다' 라는 거짓 충돌로 답했다 · 디버깅 1회차)
const isRevLike = (v) => v === null || natureRevNum(v) != null;
/**
 * 이 쓰기의 판(시각이 아니다 — 지정 시각은 늘 지금). 판이 겹치면 옛 화면의 판 전제가 새 지정을 통과한다(같은 밀리초에 지우고 다시 지정 — ABA) — 그래서
 *   ① 이 프로세스가 마지막으로 낸 판보다 크게(같은 밀리초 두 번 · 벽시계가 뒤로 감) ② 파일의 lastRev 보다 크게(재시작 뒤 — 반증 E B4)
 *   ③ 대상 VM 의 지금 판보다 크게(손으로 고친 파일의 앞선 값). 판은 화면 · 기한에 쓰지 않으므로 lastRev 가 미래여도 그 값을 그대로 잇는다(반증 E 2회차 N3 — 시각과 나눔).
 *   판은 2^52 미만만 받으므로(natureRevNum) 손으로 적은 큰 값에서도 +1 이 같은 수가 되지 않는다.
 */
const NORMAL_REV_MAX = 2 ** 51;
function issueRev(now, prevRevs) {
  let rev = Math.max(Math.trunc(now), _lastIssued + 1, _fileLastRev + 1);
  for (const r of prevRevs) if (r != null && r >= rev) rev = r + 1;
  // 상한에 닿으면 쓰지 않는다(반증 E 3회차 R-1: 2^52 를 내면 다시 읽을 때 판으로 받지 않아 시각 판으로 떨어지고 ABA 가 다시 통과했다) — 자연히는 닿지 않는다(손으로 적은 값)
  if (!(rev < NATURE_REV_MAX)) return null;
  _lastIssued = rev;
  if (rev < NORMAL_REV_MAX && rev > _lastNormalIssued) _lastNormalIssued = rev;
  return rev;
}
const REV_EXHAUSTED = Object.freeze({ ok: false, status: 409, code: 'nature-rev-exhausted', reason: '지정 파일의 판 번호(lastRev · rev)가 상한에 닿아 저장하지 않습니다 — 손으로 고친 값을 확인하세요.' });

/**
 * 파일 쓰기 — 실패하면(설정 폴더 권한 · 디스크) 아무것도 바뀌지 않았다는 거절(503 natureWriteFailed)로 돌려준다. 원자적 쓰기는 임시 파일 · 이름 바꾸기 전에 던지고
 *   감시기는 쓰기가 끝난 뒤에만 메모리를 바꾸므로 파일 · 목록 · 판이 그대로다(디버깅 2회차: 500 'internal error' 로 나가 화면이 '서버가 처리했을 수 있다' 고 말했고 저널에 원인이 없었다).
 *   경고는 원인이 바뀔 때만 한 줄(같은 원인으로 매번 찍지 않는다).
 */
let _lastWriteWarn = '';
function commitOrFail(list, rev) {
  try {
    _file.commit(JSON.stringify({ items: list, lastRev: rev }, null, 2), list);
  } catch (e) {
    const why = String(e?.code || e?.name || 'Error').slice(0, 40);
    if (why !== _lastWriteWarn) { _lastWriteWarn = why; console.warn(`[vm-nature] 지정 파일을 쓰지 못했습니다(${why}) — 저장하지 않았습니다. 설정 폴더의 권한 · 디스크를 확인하세요`); }
    return WRITE_FAILED;
  }
  _lastWriteWarn = '';
  _fileLastRev = rev;
  return null;
}
const WRITE_FAILED = Object.freeze({ ok: false, status: 503, code: 'natureWriteFailed', reason: '지정 파일을 쓰지 못해 저장하지 않았습니다(아무것도 바뀌지 않았습니다) — 설정 폴더의 권한 · 디스크를 확인하세요.' });

/** 대상 묶음 모양(순수 — 라우트가 범위 판정 전에 부른다). 같은 VM 이 두 번이면 400(어느 판을 믿을지 모른다). */
export function natureTargetsIssue(targets) {
  if (!Array.isArray(targets) || !targets.length) return '바꿀 VM 을 고르세요.';
  if (targets.length > NATURE_BATCH_MAX) return `한 번에 ${NATURE_BATCH_MAX}대까지 바꿀 수 있습니다.`;
  const seen = new Set();
  for (const t of targets) {
    if (!isObj(t) || typeof t.vcenterId !== 'string' || !t.vcenterId || typeof t.uuid !== 'string' || !UUID_RE.test(t.uuid) || t.uuid.startsWith('vm:')) return 'VM 을 알 수 없습니다.';
    if (!isRevLike(t.expectRev)) return '‘expectRev’ 는 화면이 본 판(양의 정수) 또는 null 이어야 합니다.';
    const k = natureKey(t.vcenterId, t.uuid); if (seen.has(k)) return '같은 VM 이 두 번 들어 있습니다.';
    seen.add(k);
  }
  return null;
}

/** 지정 항목에 적는 '지정할 때 본 OS' — 확실한 판정이 있을 때만(없으면 칸을 두지 않는다). */
const seenOsOf = (seen) => (seen?.label ? { seenOs: seen.label, seenOsSrc: seen.src } : {});

/** 판 전제 — 화면이 본 판(없었으면 null)과 지금 판이 다른 대상 수. */
function changedCount(byKey, targets) {
  let n = 0;
  for (const t of targets) { const cur = byKey.get(natureKey(t.vcenterId, t.uuid)); if ((cur ? natureRev(cur) : null) !== t.expectRev) n += 1; }
  return n;
}

/**
 * 여러 VM 의 성격을 한 번에 정하거나(appliance · general) 지운다(auto — 자동 판정으로 되돌리기). 파일은 한 번만 쓴다.
 * @param {{vcenterId:string, uuid:string, vmId?:string|null, vmName?:string, expectRev:number|null, seen?:{auto:string|null, label:string|null, src:string|null}|null}[]} targets
 *   범위 판정을 마친 대상(라우트) · seen — 지금 화면이 보이는 그 VM(osActual.seenOf — 지정할 때 본 OS · 자동 판정으로 적는다)
 * @param {{ nature:string, product?:string, reason?:string }} what
 * @returns {{ok:true, changed:{key:string, before:object|null, after:object|null, target:object}[]} | {ok:false, status:number, code?:string, reason:string}}
 */
export function setNatures(targets, what, user, now = Date.now()) {
  const issue = natureTargetsIssue(targets);
  if (issue) return { ok: false, status: 400, reason: issue };
  const nature = what?.nature;
  if (nature !== 'auto' && !MANUAL_NATURES.includes(nature)) return { ok: false, status: 400, reason: '성격은 어플라이언스 · 일반 VM · 자동 판정 중 하나입니다.' };
  // 길이를 넘으면 자르지 않고 거절한다(디버깅 2026-12-08: API 로 250자를 보내면 200 으로 받고 200자로 잘라 저장 · 감사 기록에도 잘린 사유가 남았다 — 화면은 입력 칸 상한이 있다)
  if (nature !== 'auto' && typeof what?.reason === 'string' && what.reason.trim().length > NATURE_REASON_MAX) return { ok: false, status: 400, reason: `사유는 ${NATURE_REASON_MAX}자까지입니다.`, field: 'reason' };
  if (nature === 'appliance' && typeof what?.product === 'string' && what.product.trim().length > NATURE_PRODUCT_MAX) return { ok: false, status: 400, reason: `제품 이름은 ${NATURE_PRODUCT_MAX}자까지입니다.`, field: 'product' };
  // 보이는 글자가 있어야 사유다 · 줄바꿈 · 제어 문자는 받지 않는다(감사 한 줄 · CSV 한 칸 — 디버깅 1회차: 0폭 문자 · NUL · 결합 문자만으로 된 사유가 200 으로 저장돼 빈칸으로 보였다)
  if (nature !== 'auto' && hasControlChar(what?.reason)) return { ok: false, status: 400, reason: '사유에 줄바꿈 · 제어 문자를 넣을 수 없습니다.', field: 'reason' };
  if (nature === 'appliance' && hasControlChar(what?.product)) return { ok: false, status: 400, reason: '제품 이름에 줄바꿈 · 제어 문자를 넣을 수 없습니다.', field: 'product' };
  if (nature === 'appliance' && typeof what?.product === 'string' && what.product.trim() && !hasVisibleText(what.product)) return { ok: false, status: 400, reason: '제품 이름에 보이는 글자가 없습니다 — 비우거나 이름을 적어 주세요.', field: 'product' };
  const reason = txt(what?.reason, NATURE_REASON_MAX);
  if (nature !== 'auto' && !hasVisibleText(reason)) return { ok: false, status: 400, reason: '지정 사유를 적어 주세요(감사 기록에 남습니다).', field: 'reason' };
  const cur = _file.load();
  if (cur.unreadable) return UNREADABLE;
  if (_file.corruptInPlace()) return CORRUPT_IN_PLACE;
  if (_overLimit) return OVER_LIMIT();
  if (_dropped) return DROPPED();
  const byKey = new Map(cur.value.map((e) => [natureKey(e.vcenterId, e.uuid), e]));
  const n = changedCount(byKey, targets);
  if (n) return CHANGED(n);
  const rev = issueRev(now, targets.map((t) => natureRev(byKey.get(natureKey(t.vcenterId, t.uuid)))));
  if (rev == null) return REV_EXHAUSTED;
  const at = Math.trunc(now);   // 지정 시각 = 지금(판과 나눔 — 반증 E 2회차 N3)
  const changed = [];
  for (const t of targets) {
    const key = natureKey(t.vcenterId, t.uuid);
    const before = byKey.get(key) || null;
    let after = null;
    if (nature !== 'auto') {
      after = normNature({ vcenterId: t.vcenterId, uuid: t.uuid, nature, product: what?.product, reason, by: user || null, at, rev, vmId: t.vmId || null, vmName: t.vmName || '', ...seenOsOf(t.seen), ...(t.seen?.auto ? { seenAuto: t.seen.auto } : {}) });
      if (!after) return { ok: false, status: 400, reason: 'VM 을 알 수 없습니다.' };
      byKey.set(key, after);
    } else if (before) byKey.delete(key);
    if (before || after) changed.push({ key, before, after, target: t });
  }
  if (byKey.size > NATURE_MAX) return FULL;
  if (!changed.length) return { ok: true, changed };
  // 순서: 지금 목록 순서를 지키고 새 항목은 끝에(손으로 읽는 파일 · 같은 열쇠 두 번이면 앞의 것 — normalizeList)
  const list = [];
  for (const e of cur.value) { const k = natureKey(e.vcenterId, e.uuid); if (byKey.has(k)) list.push(byKey.get(k)); byKey.delete(k); }
  for (const e of byKey.values()) list.push(e);
  const wf = commitOrFail(list, rev);
  if (wf) return wf;
  return { ok: true, changed };
}

/**
 * '다시 확인함' — 지정은 그대로 두고 확인 날짜(reviewedAt · reviewedBy)만 새로 적는다(감사 기록은 라우트). 대상이 지금 목록에 없으면 409(그 사이 되돌려졌다).
 * @param {{vcenterId:string, uuid:string, expectRev:number}[]} targets
 */
export function reviewNatures(targets, user, now = Date.now()) {
  const issue = natureTargetsIssue(targets);
  if (issue) return { ok: false, status: 400, reason: issue };
  const cur = _file.load();
  if (cur.unreadable) return UNREADABLE;
  if (_file.corruptInPlace()) return CORRUPT_IN_PLACE;
  if (_overLimit) return OVER_LIMIT();
  if (_dropped) return DROPPED();
  const byKey = new Map(cur.value.map((e) => [natureKey(e.vcenterId, e.uuid), e]));
  // 지금 목록에 없거나(그 사이 되돌려짐) 판이 다르면 거절 — '없음' 을 본 화면(expectRev null)의 확인도 거절이다(확인할 지정이 없다)
  const n = targets.filter((t) => { const cur0 = byKey.get(natureKey(t.vcenterId, t.uuid)); return !cur0 || natureRev(cur0) !== t.expectRev; }).length;
  if (n) return CHANGED(n);
  const rev = issueRev(now, targets.map((t) => natureRev(byKey.get(natureKey(t.vcenterId, t.uuid)))));
  if (rev == null) return REV_EXHAUSTED;
  const changed = [];
  for (const t of targets) {
    const key = natureKey(t.vcenterId, t.uuid);
    const before = byKey.get(key);
    // 확인 시각 = 지금 — 벽시계가 지정 시각보다 뒤면 지정 시각(확인이 지정보다 앞설 수 없다 · normNature 가 버린다).
    //   지정과 같은 정규화를 거친다(반증 E 6회차 U-1: 확인자 이름을 자르지 않고 써서 다음 읽기에 '고쳐 읽음' 거짓 표지가 났다)
    // VM id · 이름은 지금 인벤토리 값으로(라우트가 대상에 싣는다) — 다시 확인 뒤에도 지정 때 이름이 남아 감사 · 목록이 두 이름으로 갈렸다(디버깅 1회차)
    //   겹친 고유 ID(t.dup)는 어느 VM 의 지정인지 모른다 — 적힌 VM id · 이름을 그대로 둔다(디버깅 2회차: 스냅샷의 첫 VM — 다른 VM — 의 이름으로 덮었다).
    //   지정 시각이 지금보다 미래인 항목은 바로잡지 않는다(3·4회차 ⑤ — 벽시계가 되감긴 것과 가를 수 없다). 지정 목록이 '시각이 미래' 로 따로 알린다(natureView futureAt)
    //   본 OS 는 지금 것으로 바꾼다 — 지금 OS 를 모르면(VM 이 없음 · 못 읽음) 앞서 본 것을 둔다(그 뒤 다른 OS 로 나타나면 알린다). 지정할 때의 자동 판정(seenAuto)은 그대로
    const after = normNature({ ...before, ...(t.vmId && !t.dup ? { vmId: t.vmId } : {}), ...(t.vmName && !t.dup ? { vmName: t.vmName } : {}), ...(t.dup ? {} : seenOsOf(t.seen)), rev, reviewedAt: Math.max(Math.trunc(now), Number(before.at) || 0), reviewedBy: user || null });
    if (!after) return { ok: false, status: 400, reason: 'VM 을 알 수 없습니다.' };
    byKey.set(key, after); changed.push({ key, before, after, target: t });
  }
  const list = cur.value.map((e) => byKey.get(natureKey(e.vcenterId, e.uuid)));
  const wf = commitOrFail(list, rev);
  if (wf) return wf;
  return { ok: true, changed };
}

export function _resetNaturesForTest() { _file._reset(); _map = null; _mapGen = -1; _mapUnreadable = false; _lastIssued = 0; _lastNormalIssued = 0; _edgeMemo = null; _overLimit = 0; _dropped = 0; _altered = 0; _issues = []; _lastWarnKey = '0|0|0'; _lastWriteWarn = ''; _fileLastRev = 0; }
export function _setNaturesRacyMsForTest(ms) { _file._setRacyMs(ms); }
/** 시험 — 다시 읽기 간격의 단조 시계(인자 없으면 performance.now). */
export function _setNaturesClockForTest(fn) { _file._setClock(fn); }
