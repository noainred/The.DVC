import { csvCell } from '../../util/csv.js';
/**
 * views/tools/bmUsageText.js — 베어메탈 사용률 화면의 **판정과 문구**(순수, v2.550).
 *
 * 사용자 요청(2026-09-17): "여기에 분류된 서버들만 CPU memory disk Network HBA 사용율을 수집하고 싶어".
 * 선택: iDRAC + OS SSH 둘 다 · 법인 단위로 켠다 · 5분·원시 90일+일롤업 5년 · Linux + Windows.
 *
 * ── 이 화면이 만들 수 있는 거짓 6가지 — 전부 여기서 막는다 ────────────────────
 *  ① **`null` 을 0 으로 그리지 않는다.** `CPU 0%` 는 '부하 없음' 이라는 뜻이고, 못 읽은 것과
 *     완전히 다르다. 값이 없으면 `—` 다.
 *  ② **첫 주기가 비는 것은 이상이 아니다.** Linux 는 누적 카운터의 차이가 필요해 CPU·디스크·
 *     네트워크·HBA 가 첫 주기에 `null` 이다(메모리·디스크 사용공간은 순간값이라 바로 나온다).
 *     Windows 는 `Win32_PerfFormattedData_*` 가 순간값이라 첫 주기부터 나온다 — **그 차이를 말한다.**
 *  ③ **'대상이 아니다' 를 한 문구로 덮지 않는다** — 법인 미선택·엣지 위임·iDRAC 없음·OS 계정 없음은
 *     조치가 전부 다르다(v2.517 `perfDiagText` 와 같은 판단).
 *  ④ **속도를 모르는 회선의 사용률(%)을 지어내지 않는다** — 처리량만 보여주고 그 사실을 적는다.
 *  ⑤ **'없는 것' 과 '못 읽은 것' 을 구분한다** — FC HBA 가 없는 서버를 '확인 불가' 로 세면
 *     사용자가 멀쩡한 서버의 드라이버를 의심한다.
 *  ⑥ **어느 경로에서 온 값인지 밝힌다** — 같은 서버의 CPU 를 OS 와 iDRAC 이 다르게 말할 수 있다.
 *
 * ⚠ 주기·보존 **숫자를 문구에 박지 말 것** — 서버가 주는 `settings`·`status` 값만 쓴다.
 */

import { agoText as _ago, elapsedText as _elapsed } from './relTime.js';
import { EDGE_PULL_FAIL_LABEL } from './tokenCheckText.js'; // 다음 작업 재확인 — 당김 실패 kind 낱말 하나(원문 kind 를 보이지 않게)
import { numOrNull } from '../../numOrNull.js';
import { toneVar } from './toneVar.js';
const t = (v) => String(v ?? '').trim();
/** ⚠ `v == null` 을 **먼저** 본다 — `Number(null)===0`·`Number('')===0` 이라 결측이 0 으로 둔갑한다. */
const n = numOrNull;   // v2.576: 사본 금지 — 코어는 하나다(사본은 Number([])===0 을 막지 못했다)

/** 엣지 당김 실패 kind → 짧은 낱말(공용 표 EDGE_PULL_FAIL_LABEL — 모르는 kind 는 그대로 · 없으면 ‘실패’). */
export const pullKindLabel = (k) => EDGE_PULL_FAIL_LABEL[String(k || '')] || String(k || '') || '실패';

/** 퍼센트 표시. 값이 없으면 단위를 붙이지 않는다(`— %` 는 0% 처럼 읽힌다 — v2.534 규약). */
export function pctText(v) {
  const x = n(v);
  return x == null ? '—' : `${Math.round(x * 10) / 10}%`;
}

/** 처리량 — 크기에 따라 단위를 고른다(TB 로 굳히면 작은 값이 0.00 으로 보인다 — v2.540 규약). */
export function bpsText(v) {
  const x = n(v);
  if (x == null) return '—';
  if (x < 1024) return `${Math.round(x)} B/s`;
  if (x < 1024 ** 2) return `${(x / 1024).toFixed(1)} KB/s`;
  if (x < 1024 ** 3) return `${(x / 1024 ** 2).toFixed(1)} MB/s`;
  return `${(x / 1024 ** 3).toFixed(2)} GB/s`;
}

/**
 * ⚠ v2.574 IMP-03 — 문구는 **공용 코어 `relTime.js`** 가 소유한다. 아래는 호출부 호환을 위한
 *   위임 껍데기다. v2.573 까지 9벌이 각자 구현이었고 **실제로 갈라져 있었다**
 *   (90초 → `2분 전` 7벌 vs `1분 전` 2벌 · 결측 `—` 6벌 / `null` 2벌 / `없음` 1벌).
 *   ⚠ 새 상대시각 문구를 만들지 말 것 — `agoText`(타임스탬프)·`elapsedText`(경과 ms) 를 쓴다.
 */
export const ageText = (ts, now = Date.now()) => _ago(ts, now, { subMinute: 'seconds' });

/**
 * 임계 색 — 기본은 사용률 공통 기준(75/90, V4 규약과 같은 값 — 법인별 서버 사용량 CorpUsage 가 이 기본을 쓴다). 값이 없으면 회색이다(빨강 아니다).
 * 점검 반복 2회차 E4: 베어메탈 화면은 `th`(서버 응답 perfThresholds 의 utilWarn · utilBad — bmUtilThresholds)를 넘긴다 —
 *   같은 값이 USE 매트릭스(서버 판정 · 설정값)와 사용률 표(예전 75/90 고정)에서 다른 색이던 결함.
 * @param {number|null} v
 * @param {{warn?:number, bad?:number}|null} [th]  없거나 칸이 수가 아니면 기본값(75 · 90)
 */
export function usageTone(v, th = null) {
  const x = n(v);
  if (x == null) return 'idle';
  const bad = n(th?.bad) ?? 90;
  const warn = n(th?.warn) ?? 75;
  if (x >= bad) return 'bad';
  if (x >= warn) return 'warn';
  return 'ok';
}
/**
 * 점검 반복 2회차 E4: 베어메탈 사용률 색 기준 — 주 조회 응답의 perfThresholds(이 노드 설정 utilWarn · utilBad · USE 판정과 같은 값),
 *   없으면 perfDefaults. 둘 다 없으면 null(usageTone 기본값 — 지어내지 않는다).
 */
export function bmUtilThresholds(data) {
  for (const src of [data?.perfThresholds, data?.perfDefaults]) {
    const warn = n(src?.utilWarn); const bad = n(src?.utilBad);
    if (warn != null && bad != null) return { warn, bad };
  }
  return null;
}
// v2.613 DEPS2613-11: 톤 → 색 변수는 공용 toneVar.js 하나다(예전 사본은 정의되지 않은 --ok/--warn/--bad 에 hex 폴백).
export { toneVar };

/** 값의 출처 표지 — 짧게. 행마다 긴 문장을 넣으면 셀이 세로로 길어진다(v2.509 규약). */
export const SRC_MARK = Object.freeze({
  os: 'OS', idrac: 'iDRAC', 'idrac+os': 'OS·iDRAC', 'os+idrac': 'OS·iDRAC',
  // v2.554 — Enterprise 대체 경로. **텔레메트리와 구분해 표시한다**(측정 방식이 다르다).
  'idrac-ent': 'iDRAC(대체)', 'idrac-ent+os': 'OS·iDRAC(대체)', 'idrac+idrac-ent': 'iDRAC·대체',
});
export function srcMark(src) {
  const s = t(src);
  if (!s) return '';
  return SRC_MARK[s] || s.split('+').map((x) => SRC_MARK[x] || x).join('·');
}

/**
 * 빈 화면 판정. ⚠ **행동이 정반대인 상황을 한 문구로 덮지 않는다**(v2.517 규약).
 * @returns {{kind:string, text:string, waiting:boolean}} `waiting` = '기다리면 채워지는가'
 */
export function emptyDiag(d = {}, { now = Date.now() } = {}) {
  const st = d.status || {};
  const counts = d.counts || {};
  const corps = Object.keys((d.settings || {}).corps || {}).length;
  // v2.709: 데모(mock) 모드는 설정 파일을 바꾸지 않고 켜진 것처럼 수집한다(mock/demo/flags.js demoOn) — 저장된 설정(꺼짐·법인 없음)으로
  //   판정하면 데이터가 있는 화면 위에 '꺼져 있습니다·법인을 고르지 않았습니다' 가 뜬다(v2.709 데모 재조사에서 발견).
  if (d.demo && (d.rows || []).length) {
    return { kind: 'demo', waiting: false, text: '**데모(mock) 데이터**입니다 — 저장된 설정과 무관하게 합성 서버 전체를 수집한 것처럼 보입니다. 실제 수집은 데이터 소스를 LIVE 로 바꾸고 아래 설정에서 법인을 켜야 시작됩니다.' };
  }
  if (!d.enabled) {
    return { kind: 'off', waiting: false, text: '베어메탈 사용률 수집이 **꺼져 있습니다**. 아래 설정에서 켜고 수집할 법인을 고르세요 — 켜야 쌓이기 시작합니다.' };
  }
  if (!corps && !(d.settings || {}).includeUnassigned) {
    return { kind: 'no-corp', waiting: false, text: '수집할 **법인을 아직 고르지 않았습니다**. 법인을 하나 이상 켜야 대상이 생깁니다(기본은 전부 꺼짐 — 한꺼번에 켜면 주기마다 세션이 수백 개 열립니다).' };
  }
  if (!(d.targets || []).length) {
    const by = d.skippedCounts || {};
    const parts = [];
    if (by['edge-delegated']) parts.push(`엣지가 맡는 서버 **${by['edge-delegated']}대**(그 엣지 화면에서 보입니다 — OS 등록 엣지 지정 서버는 그 엣지에 OS 등록이 있어야 수집)`);   // 재확인 N1: 단정하지 않는다
    if (by['corp-off']) parts.push(`켜지 않은 법인 **${by['corp-off']}대**`);
    if (by.unassigned) parts.push(`법인 귀속이 없는 서버 **${by.unassigned}대**`);
    if (by['no-idrac']) parts.push(`iDRAC 등록이 없는 서버 **${by['no-idrac']}대**`);
    if (by['no-os-cred']) parts.push(`OS 계정이 없는 서버 **${by['no-os-cred']}대**`);
    if (by['no-idrac-cred']) parts.push(`iDRAC 계정이 없는 서버 **${by['no-idrac-cred']}대**`);
    if (by['os-ambiguous']) parts.push(`OS 등록을 하나로 못 정한 서버 **${by['os-ambiguous']}대**`);   // 2차 재확인 G3
    if (by['os-foreign']) parts.push(`OS 등록이 다른 법인 것인 서버 **${by['os-foreign']}대**`);
    if (by['remote-collector-unknown']) parts.push(`원격 수집 서버를 모르는 서버 **${by['remote-collector-unknown']}대**`);   // v2.961
    // 1회차 점검 D3 · D4: 사람이 끈 등록 · 엣지 지정 OS 등록
    if (by['idrac-disabled']) parts.push(`iDRAC 등록이 ‘사용 안 함’ 인 서버 **${by['idrac-disabled']}대**`);
    if (by['os-disabled']) parts.push(`OS 등록이 ‘사용 안 함’ 인 서버 **${by['os-disabled']}대**`);
    if (by['os-edge']) parts.push(`OS 등록이 엣지 수집으로 지정된 서버 **${by['os-edge']}대**`);
    return {
      kind: 'no-target', waiting: false,
      text: parts.length
        ? `수집할 수 있는 서버가 없습니다 — ${parts.join(' · ')}. 아래 '대상이 아닌 서버' 를 펼쳐 사유별로 확인하세요.`
        : '베어메탈로 분류된 서버가 없습니다(Physical Server › 구분 › Baremetal 과 같은 기준입니다).',
    };
  }
  if (d.db && d.db.available === false) {
    return { kind: 'no-db', waiting: false, text: '이 서버의 Node 가 **SQLite 를 지원하지 않아** 추이를 저장할 수 없습니다. 최신값은 보이지만 이력은 쌓이지 않습니다.' };
  }
  if (!(d.rows || []).length) {
    const last = n(st.last?.at);
    if (!last) return { kind: 'first', waiting: true, text: '아직 한 번도 수집하지 않았습니다 — 첫 주기를 **기다리면** 채워집니다. 지금 보려면 \'지금 수집\' 을 누르세요.' };
    if (st.last?.error) return { kind: 'failed', waiting: false, text: `마지막 수집이 실패했습니다 — ${t(st.last.error)}` };
    return { kind: 'no-value', waiting: true, text: `${ageText(last, now)} 수집했지만 저장된 값이 없습니다 — 아래 작업 로그에서 서버별 사유를 보세요.` };
  }
  // 값은 있는데 자동 수집이 오래 멈춰 있으면 초록 '정상' 을 두지 않는다(v2.548 `stale-check` 규약).
  const last = n(st.last?.at);
  if (last && n(st.intervalMs) && now - last > n(st.intervalMs) * 3) {
    return { kind: 'stale', waiting: false, text: `마지막 수집이 **${ageText(last, now)}** 입니다 — 주기의 3배를 넘겼습니다. 아래 작업 로그를 확인하세요.` };
  }
  return { kind: 'ok', waiting: false, text: '' };
}

/** 첫 주기 안내 — Linux 와 Windows 의 차이를 말한다. 해당 없으면 빈 문자열. */
export function firstSampleNote(rows = []) {
  const blanks = rows.filter((r) => n(r.cpu_pct) == null && n(r.mem_pct) != null).length;
  if (!blanks) return '';
  return `**${blanks}대**는 메모리만 값이 있고 CPU·디스크·네트워크·HBA 가 비어 있습니다 — Linux 는 누적 카운터의 **차이**가 필요해 **첫 주기에는 나오지 않습니다**(다음 주기부터 채워집니다). Windows 는 순간값이라 첫 주기부터 나옵니다.`;
}

/**
 * 행에 붙이는 **짧은** 누락 표지. ⚠ 행마다 긴 문장을 넣으면 셀이 세로로 길어지고 같은 문단이
 * 화면을 덮는다(v2.509 규약) — 조치는 `missingFootnotes` 가 표 아래에서 **한 번만** 말한다.
 */
export const MISSING_MARK = Object.freeze({
  'no-os-cred': 'OS 계정 없음',
  'no-idrac': 'iDRAC 등록 없음',
  'no-idrac-cred': 'iDRAC 계정 없음',
  'os-ambiguous': 'OS 등록 모호',      // 2차 재확인 G3 — 법인으로 하나를 못 정함
  'os-foreign': 'OS 등록 다른 법인',
  // 1회차 점검 D3 · D4
  'idrac-disabled': 'iDRAC 등록 꺼짐',
  'os-disabled': 'OS 등록 꺼짐',
  'os-edge': 'OS 등록 엣지 지정',
});
export function missingMark(list = []) {
  const parts = (list || []).map((k) => MISSING_MARK[k] || k);
  return parts.length ? parts.join(' · ') : '';
}

/**
 * 표 아래 각주 — **표에 실제로 있는 누락 종류만** 한 번씩. 없으면 빈 배열이다.
 * 이것이 없으면 전부 `—` 인 행을 보고 사용자가 '수집이 고장났다' 고 읽는다.
 */
export function missingFootnotes(rows = []) {
  const kinds = new Set();
  for (const r of rows) for (const k of shownMissing(r)) kinds.add(k);
  const out = [];
  if (kinds.has('no-os-cred')) out.push('**OS 계정 없음** — 그 서버는 CPU·메모리만(iDRAC 텔레메트리) 읽습니다. 디스크·네트워크·HBA 를 보려면 설정 › 베어메탈 스토리지에 그 호스트를 등록하세요(같은 계정을 두 번 등록하지 않도록 그 등록부를 재사용합니다).');
  if (kinds.has('no-idrac')) out.push('**iDRAC 등록 없음** — 수동 태그로 베어메탈이 된 ESXi 호스트일 수 있습니다. OS 계정만 있으면 다섯 지표를 모두 읽습니다.');
  if (kinds.has('no-idrac-cred')) out.push('**iDRAC 계정 없음** — 설정 › iDRAC 등록에서 계정·비밀번호를 채우세요.');
  if (kinds.has('os-ambiguous')) out.push('**OS 등록 모호** — 같은 이름 · 주소의 OS 등록이 여럿(주소가 다름)이거나, ‘수집에 추가’ 한 서버에 법인이 지정되지 않은 등록뿐입니다. 어느 장비인지 몰라 OS 로 접속하지 않습니다 — 설정 › 베어메탈 스토리지에서 그 등록에 법인을 지정하세요.');
  if (kinds.has('os-foreign')) out.push('**OS 등록 다른 법인** — 이름 · 주소가 맞는 OS 등록이 다른 법인으로 지정돼 있어 쓰지 않습니다(다른 법인 서버의 주소 · 계정으로 접속하지 않게).');
  if (kinds.has('idrac-disabled')) out.push('**iDRAC 등록 꺼짐** — 그 iDRAC 등록이 ‘사용 안 함’ 이라 그 계정으로 로그인하지 않습니다. 설정 › iDRAC 등록에서 켜면 다음 주기부터 읽습니다.');
  if (kinds.has('os-disabled')) out.push('**OS 등록 꺼짐** — 그 OS 계정 등록이 ‘사용 안 함’ 이라 SSH 하지 않습니다. 설정 › 베어메탈 스토리지에서 켜면 다음 주기부터 디스크·네트워크·HBA 까지 읽습니다.');
  if (kinds.has('os-edge')) out.push('**OS 등록 엣지 지정** — 그 OS 계정 등록은 엣지 지정이라 이 노드에서는 그 주소 · 계정으로 접속하지 않습니다. 그 엣지 포탈에 이 서버의 OS 등록이 있어야 디스크·네트워크·HBA 를 수집합니다.');
  return out;
}

/** 대상이 아닌 서버 — 사유 code → 짧은 이름(모르는 code 는 그대로). */
export const SKIP_LABEL = Object.freeze({
  'edge-delegated': '엣지 수집', 'corp-off': '법인 미선택', unassigned: '법인 귀속 없음', 'no-idrac': 'iDRAC 등록 없음', 'no-idrac-cred': 'iDRAC 계정 없음',
  'no-os-cred': 'OS 계정 없음', 'both-off': '두 경로 모두 꺼짐', 'key-conflict': '키 충돌', 'os-ambiguous': 'OS 등록 모호', 'os-foreign': 'OS 등록 다른 법인',
  'remote-collector-unknown': '수집 서버 모름',   // v2.961 — 원격 수집 서버가 맡은 서버인데 그 수집 서버를 등록부에서 못 찾음(못 읽음 · 삭제)
  'idrac-disabled': 'iDRAC 등록 꺼짐', 'os-disabled': 'OS 등록 꺼짐', 'os-edge': 'OS 등록 엣지 지정',   // 1회차 점검 D3 · D4
});
/** 대상이 아닌 서버 — 사유마다 조치가 다르므로 **있는 사유만** 한 번씩 적는다. */
export function skippedNotes(counts = {}, reasons = {}) {
  const out = [];
  for (const [kind, cnt] of Object.entries(counts)) {
    if (!cnt) continue;
    out.push(`**${SKIP_LABEL[kind] || kind} ${cnt}대** — ${t(reasons[kind]) || '사유 미상'}`);
  }
  return out;
}

/**
 * v2.961 — '엣지 수집' 서버를 **엣지별로** 센다(순수). 사용자 보고: 엣지 iDRAC 스캔이 자동 등록한 서버가 중앙에서 'iDRAC 등록 없음' 으로 보였다 —
 *   이제 서버가 그 서버를 '엣지 수집 — 그 엣지' 로 판정하므로, 화면은 어느 엣지가 몇 대를 맡는지와 그 엣지의 상태(엣지 보관분 표와 같은 판정)를 보여 준다.
 *   센 것은 **응답에 실린 제외 목록**이다 — 범위 계정은 서버가 이미 범위 안 행만 준다(이 함수가 범위를 다시 판정하지 않는다).
 *   이름이 빈 행은 '' 한 묶음(이름 모름). stateOf(agent) → 엣지 표의 상태({ state, label, tone }) 또는 null(표에 그 엣지가 없음).
 * @returns {{ agent:string, count:number, state:object|null }[]}  대수 내림차순 · 같으면 이름순
 */
/** 재확인 R1 — 이름이 겹친 엣지 칸의 상태(엣지 표 줄을 이름으로 가릴 수 없다 — 지어내지 않는다). */
export const EDGE_NAME_CLASH_STATE = Object.freeze({ state: 'name-clash', label: '이름이 다른 수집 서버와 겹침 — 엣지 표에서 직접 확인', tone: 'warn',
  why: '이 엣지의 이름이 다른 수집 서버의 id · 이름과 같아, 엣지 표의 같은 이름 줄(그 줄의 가져오기 · 중앙에서 켜기 포함)이 다른 수집 서버로 갈 수 있습니다. 설정 › 엣지·원격 › 수집 서버(원격)에서 이름을 서로 다르게 바꾸세요.' });
export function edgeDelegatedByAgent(skipped = [], { stateOf = null } = {}) {
  const by = new Map();
  for (const s of Array.isArray(skipped) ? skipped : []) {
    if (!s || typeof s !== 'object' || s.reason !== 'edge-delegated') continue;
    const a = t(s.agent);
    const k = a.toLowerCase();
    const cur = by.get(k);
    // 재확인 N1: OS 등록 엣지 지정으로 넘긴 서버(delegatedBy 'os-registry')는 따로 센다 — 엣지가 그 계정을 갖지 않을 수 있다(칩 · 안내가 단정하지 않게).
    const os = s.delegatedBy === 'os-registry' ? 1 : 0;
    if (cur) { cur.count += 1; cur.osReg += os; if (s.agentClash) cur.clash = true; } else by.set(k, { agent: a, count: 1, osReg: os, clash: !!s.agentClash });
  }
  const out = [...by.values()].map((x) => {
    // 재확인 R1: 서버가 '이 이름은 다른 수집 서버의 id · 이름과 겹친다(agentClash)' 고 하면 엣지 표의 같은 이름 줄이 다른 수집 서버일 수 있다 — 그 줄의 상태를 붙이지 않는다.
    if (x.clash) return { ...x, state: { ...EDGE_NAME_CLASH_STATE } };
    // 재확인 N1: OS 등록 엣지 지정으로만 넘긴 묶음에는 엣지 표 상태(테두리 색 · 툴팁 포함)를 붙이지 않는다 — ‘정상’ 초록이 ‘그 엣지가 수집 중’ 으로 읽힌다.
    if (x.osReg && x.osReg >= x.count) return { ...x, state: null };
    let state = null;
    if (x.agent && typeof stateOf === 'function') { try { state = stateOf(x.agent) || null; } catch { state = null; } }
    return { ...x, state };
  });
  return out.sort((a, b) => b.count - a.count || a.agent.localeCompare(b.agent));
}

/**
 * 반증 의심 2(v2.961): '수집 서버 모름' 의 갈래(서버 collectorIssue)를 사실대로 — 등록부를 못 읽음 · 등록부에 없음(삭제) · 이름이 빈 등록.
 *   응답 제외 목록에서 센다(범위 계정은 범위 안 행만). 해당 행이 없으면 ''. 모르는 갈래 값은 '사유 미상' 으로 센다(지어내지 않는다).
 */
export const COLLECTOR_ISSUE_TEXT = Object.freeze({ unread: '수집 서버 등록부를 읽지 못함', 'not-found': '등록부에 없는 수집 서버(삭제됨)', 'no-name': '이름이 빈 수집 서버 등록' });
export function remoteUnknownNote(skipped = []) {
  const by = new Map();
  for (const s of Array.isArray(skipped) ? skipped : []) {
    if (!s || typeof s !== 'object' || s.reason !== 'remote-collector-unknown') continue;
    const k = COLLECTOR_ISSUE_TEXT[t(s.collectorIssue)] ? t(s.collectorIssue) : '';
    by.set(k, (by.get(k) || 0) + 1);
  }
  if (!by.size) return '';
  const parts = [...by].map(([k, cnt]) => `${k ? COLLECTOR_ISSUE_TEXT[k] : '사유 미상'} **${cnt}대**`);
  const fix = by.has('no-name') ? ' — 이름이 빈 등록은 설정 › 엣지·원격 › 수집 서버(원격)에서 이름을 채우면 다음 조회부터 그 엣지로 보입니다.' : '';
  return `수집 서버 모름 — ${parts.join(' · ')}${fix}`;
}

/** v2.961 — 엣지별 한 칸의 문구(엣지 이름 · 대수 · 상태). 이름이 비면 '이름 모름'. 상태를 모르면 그 사실을 말한다(지어내지 않는다). */
export function edgeDelegatedChip(x = {}) {
  const name = t(x.agent) ? `‘${t(x.agent)}’` : '이름 모름';
  const cnt = Number(x.count) || 0; const os = Number(x.osReg) || 0;
  // 재확인 N1: OS 등록 엣지 지정으로만 넘긴 묶음에 엣지 표 상태(‘정상’ 등)를 붙이면 그 엣지가 수집 중인 것처럼 읽힌다 — 붙이지 않고 확인할 것을 말한다.
  if (os && os >= cnt) return `${name} ${cnt}대 · OS 등록 엣지 지정(그 엣지에 OS 등록 확인 필요)`;
  const st = x.state && t(x.state.label) ? t(x.state.label) : (t(x.agent) ? '엣지 보관분 표에 없음' : '');
  return `${name} ${cnt}대${st ? ` · ${st}` : ''}${os ? ` · 그중 ${os}대는 OS 등록 엣지 지정(그 엣지에 OS 등록 확인 필요)` : ''}`;
}

/** v2.961 — 엣지별 묶음 아래 안내 한 줄(조치). 표에 없는 엣지가 있으면 그 이유 후보를 함께 말한다. */
export function edgeDelegatedGuide(list = []) {
  if (!Array.isArray(list) || !list.length) return '';
  const clash = list.some((x) => x.clash);
  const missing = list.some((x) => !t(x.agent) || (!x.state && !((Number(x.osReg) || 0) >= (Number(x.count) || 0))));   // OS 등록 지정만인 묶음은 일부러 상태를 비웠다(표에 없음이 아니다)
  const off = list.some((x) => x.state && x.state.state === 'off-edge');
  // 재확인 N1: OS 등록 엣지 지정 서버만 있는 묶음이면 ‘그 엣지가 수집합니다’ 를 말하지 않는다(엣지가 그 계정을 갖지 않을 수 있다).
  const osAny = list.some((x) => (Number(x.osReg) || 0) > 0);
  const osAll = list.every((x) => (Number(x.osReg) || 0) >= (Number(x.count) || 0));
  return [
    osAll ? '' : '이 서버들은 **그 엣지가 수집**합니다(계정이 엣지에만 있어 중앙은 접속하지 않습니다). 아래 ‘엣지 보관분’ 표에서 그 엣지의 상태를 확인하세요 — ',
    osAll ? '' : (off ? '**엣지에서 꺼짐**' : '‘엣지에서 꺼짐’'),
    osAll ? '' : ' 이면 그 줄의 ‘중앙에서 켜기’ 로 켭니다(버튼은 전체 범위 관리자에게만 보입니다).',
    osAny ? `${osAll ? '' : ' '}**OS 등록 엣지 지정** 서버는 중앙 OS 계정 등록에 엣지가 지정돼 있어 중앙이 접속하지 않을 뿐입니다 — 그 엣지 포탈에 이 서버의 OS 등록이 있어야 수집합니다(엣지 보관분에 그 서버 값이 없으면 아무도 수집하지 않는 것입니다 · 중앙 등록은 디스크 용량 측정 위임용).` : '',
    !osAll && missing ? ' 표에 없는 엣지는 수집 서버 등록부에 그 이름이 없거나(엣지가 보고한 이름), 이 계정에 보이는 대상이 없는 엣지이거나, 엣지 표를 아직 불러오지 못한 경우입니다.' : '',
    clash ? ' **이름이 겹친 엣지**는 엣지 표의 같은 이름 줄이 다른 수집 서버일 수 있어 상태를 붙이지 않았습니다 — 수집 서버 이름을 서로 다르게 바꾸세요.' : '',
  ].join('');
}

/**
 * v2.744(최종 검토 RV-1·RV-2): FC 행 목록 → 서버 대표 사용률(서버 parse/fcRate.js fcRepresentative 의 사본 — 번들 경계라 두 벌이고
 *   서버 테스트·웹 테스트가 같은 입력으로 대조한다). 데이터율 기준으로 **크게** 넘어 비운 포트가 있으면 대표값을 비운다(overBlank).
 */
function fcRepOf(rows) {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
  if (list.some((x) => x.pctOver && x.pctBasis !== 'nominal' && n(x.pct) == null)) return { pct: null, overBlank: true };
  let best = null;
  for (const x of list) { const v = n(x.pct); if (v != null && (best == null || v > best)) best = v; }
  return { pct: best, overBlank: false };
}

/**
 * v2.744(최종 검토 RV-1·RV-2): 명목 초과 포트가 있는 OS 행에서 서버 대표값이 **실제로** 어떻게 정해졌나 — 서버
 *   parse/fcRate.js `fcNominalRestKind` 와 같은 규칙(웹 테스트가 같은 입력으로 대조한다). OS 행이 대표값을 못 정했으면 iDRAC 행이
 *   빈 칸을 채운다(서버 usage.js '빈 칸만 채운다') — 그 결과를 본다. 예전 웹 문구는 이 분기 없이 언제나 '나머지 포트 기준 · 알림 초과
 *   아님' 이라 같은 서버의 '데이터율을 크게 넘어 대표값을 비웠다 · 알림 초과' 줄과 모순됐다.
 * @returns {'other-blank'|'rest'|'fallback-value'|'fallback-over'|'hold'}
 */
export function fcNominalRestKind(fcRows, idracFc = null) {
  const rep = fcRepOf(fcRows);
  if (rep.overBlank) return 'other-blank';
  if (rep.pct != null) return 'rest';
  const ri = Array.isArray(idracFc) && idracFc.length ? fcRepOf(idracFc) : null;
  if (ri && ri.pct != null) return 'fallback-value';
  if (ri && ri.overBlank) return 'fallback-over';
  return 'hold';
}

const FC_NOMINAL_REST_TEXT = Object.freeze({
  'other-blank': '서버 대표 HBA 사용률은 데이터율을 크게 넘은 다른 포트 때문에 비웠습니다(이 포트 때문에 초과로 보지는 않습니다).',
  rest: '서버 대표 HBA 사용률은 나머지 포트 기준이고 임계 알림은 초과로 보지 않습니다.',
  'fallback-value': '나머지 포트에 사용률이 없어 서버 대표 HBA 사용률은 iDRAC 측정으로 정했습니다(이 포트는 임계 알림에서 초과로 보지 않습니다).',
  'fallback-over': '나머지 포트에 사용률이 없었고, 서버 대표 HBA 사용률은 iDRAC 측정에서 데이터율을 크게 넘은 포트 때문에 비웠습니다(임계 알림은 그 포트 때문에 초과로 봅니다 — 이 포트 때문이 아닙니다).',
  hold: '나머지 포트에 사용률이 없어 서버 대표 HBA 사용률은 비웠습니다(판정 보류 — 임계 알림은 초과로 보지 않습니다).',
});

/**
 * 한 서버의 상세 안내 — '무엇을 읽었고 무엇을 못 읽었나'.
 * v2.744(최종 수정분 검토 RV2744F-WEB-03): 입력은 상세 조회 응답의 `usageDetail`(서버 poller.slimUsageDetail — 장치 이름 없이 판정 필드·개수만)이다.
 *   예전에는 어떤 응답도 상세를 싣지 않아 이 문구가 화면에 한 번도 나오지 않았다. 서버 상세에 `notes`(buildUsage 의 노트 — FC 대표값을
 *   실제로 정한 경로까지 아는 fcRateNotes 문구 · 첫 표본 · 간격 초과 · 카운터 이상)가 배열로 오면 그것을 끝에 그대로 싣고, 같은 내용을
 *   말하는 웹 줄(링크 속도 없는 인터페이스 · FC 데이터율 초과 3종)은 양보한다 — 두 번 말하지 않고, 서버 문구가 128행 상한 전 전체 행으로
 *   센 것이다. notes 가 없는 입력(옛 테스트·옛 응답)은 예전과 같다.
 */
export function detailNotes(detail = {}) {
  const out = [];
  const serverNotes = Array.isArray(detail.notes) ? detail.notes.filter((x) => typeof x === 'string' && t(x)) : null;
  // v2.744(VE 검토 R1): 양보는 서버 노트가 **같은 말을 실제로 했을 때만**이다 — 노트 배열은 비어 있어도 실린다(Windows 경로는
  //   '링크 속도를 읽지 못한 인터페이스' 노트를 내지 않고, OS FC 노트는 Linux 경로에서만 나온다). 배열이 있다는 것만으로 숨기면 그 안내가 사라진다.
  const serverSays = (s) => !!serverNotes && serverNotes.some((x) => x.includes(s));
  const serverFc = serverSays('FC 표준 데이터율') || serverSays('명목 속도(Gbit)');
  const kind = t(detail.osKind);
  if (kind) out.push(`OS 경로: **${kind === 'windows' ? 'Windows(PowerShell)' : 'Linux(/proc)'}** · 읽음 ${(detail.osRead || []).join('·') || '없음'}`);
  if ((detail.osMissing || []).length) out.push(`**읽지 못한 항목**: ${detail.osMissing.join('·')} — 권한이나 명령 부재일 수 있습니다.`);
  // ⚠ '없는 것' 을 '못 읽은 것' 이라 말하지 않는다. 다만 원인을 단정하지도 않는다.
  if ((detail.osAbsent || []).length) {
    const has = (x) => detail.osAbsent.includes(x);
    if (has('hba')) out.push('**FC HBA 가 없습니다**(또는 드라이버가 올라오지 않았습니다) — 이상이 아니라 그 서버에 해당 항목이 없는 것입니다.');
    if (has('diskspace')) out.push('디스크 **사용 공간**은 측정할 마운트를 등록해야 나옵니다(설정 › 베어메탈 스토리지).');
  }
  if (t(detail.osError)) out.push(`OS 수집 실패: ${t(detail.osError)}`);
  // 응답 id 개수 — 서버 상세는 목록 대신 개수(idracSeenIdCount)를 싣는다(id 목록은 화면이 개수만 쓴다).
  const seenIdCount = n(detail.idracSeenIdCount) ?? (Array.isArray(detail.idracSeenIds) ? detail.idracSeenIds.length : 0);
  if (t(detail.idracKind)) {
    const k = t(detail.idracKind);
    out.push(k === 'no-telemetry' ? telemetryMissingText(detail)
      : k === 'auth' ? 'iDRAC 계정·비밀번호를 확인하세요(반복 시도해도 결과는 같습니다).'
        // v2.591(감사 R-BM2): 403 은 자격증명 거부가 아니다 — 로그인은 됐고 그 리포트가 허락되지 않았다.
        : k === 'forbidden' ? 'iDRAC 이 텔레메트리 조회를 **거부했습니다(403)** — 라이선스(Datacenter)나 계정 권한 문제일 수 있습니다. 비밀번호 문제가 아니므로 주기 수집을 멈추지 않습니다.'
        : k === 'empty-report' ? 'iDRAC 텔레메트리 리포트가 비어 있습니다 — 텔레메트리가 켜져 있지 않을 수 있습니다.'
          : k === 'ids-unmatched' ? `iDRAC 응답에서 **아는 메트릭 id 를 찾지 못했습니다** — 이 환경의 id 를 확인해야 합니다${seenIdCount ? `(응답 id ${seenIdCount}개)` : ''}.`
            : `iDRAC 수집 실패: ${t(detail.idracError)}`);
  }
  // ⚠ '__' 로 시작하는 내부 키(전수 모드의 usedIds.__seenMetricIds — 배열)와 글자·숫자가 아닌 값은 id 가 아니다 — 'k=a,b,c…' 긴 줄이 되지 않게 뺀다.
  const usedIds = detail.idracUsedIds && typeof detail.idracUsedIds === 'object' && !Array.isArray(detail.idracUsedIds)
    ? Object.entries(detail.idracUsedIds).filter(([k, v]) => !String(k).startsWith('__') && (typeof v === 'string' || typeof v === 'number'))
    : [];
  if (usedIds.length) {
    out.push(`iDRAC 이 쓴 메트릭 id: ${usedIds.map(([k, v]) => `${k}=${v}`).join(' · ')} — **이 id 는 이 환경에서 확인한 값입니다**(추정이 아닙니다).`);
  }
  // 가상 인터페이스는 보고 속도가 링크 속도가 아니라 사용률에서 뺀 것이다(서버 usage.js 와 같은 규칙) — '속도를 못 읽음' 으로 세지 않는다.
  const noSpeed = (detail.interfaces || []).filter((x) => x && !x.virtual && n(x.bps ?? x.bytesPerSec) != null && n(x.bitsPerSec) == null);
  if (noSpeed.length && !serverSays('링크 속도를 읽지 못한 인터페이스')) out.push(`**링크 속도를 읽지 못한 인터페이스 ${noSpeed.length}개** — 그 회선의 사용률(%)은 내지 않고 처리량만 보여줍니다.`);
  // v2.743(DEV-03): 사용률 0% 는 '속도를 못 읽음' 이 아니다(예전 `!n(x.pct)` 는 0 을 거기에 셌다) · 데이터율을 넘어 비운 포트는 따로 말한다.
  const fcRows = detail.fc || [];
  const fcNoSpeed = fcRows.filter((x) => n(x.bps) != null && n(x.pct) == null && !x.pctOver);
  if (fcNoSpeed.length) out.push(`**속도를 읽지 못한 FC 포트 ${fcNoSpeed.length}개** — 사용률(%) 대신 처리량만 보여줍니다.`);
  // v2.744(감사 RECENT-02): 데이터율을 **조금** 넘은 포트(110% 까지)는 100% 로 표시하고, **크게** 넘은 포트만 비운다 — 둘을 나눠 말한다.
  const fcClamped = fcRows.filter((x) => x && x.pctOver && n(x.pct) != null);
  // v2.744(회귀 검토 GB-R1): '크게 넘어 비움'(대표값도 비우고 알림 초과)은 **데이터율 기준** 포트만이다 — 명목 기준 100% 초과는 따로 말한다
  //   (데이터율로 판정한 적이 없다 · 대표값은 나머지 포트 · 알림 초과 아님 — 서버 parse/fcRate.js fcRepresentative 와 같은 규칙).
  const fcBlanked = fcRows.filter((x) => x && x.pctOver && n(x.pct) == null && x.pctBasis !== 'nominal');
  const fcNominalOver = fcRows.filter((x) => x && x.pctOver && n(x.pct) == null && x.pctBasis === 'nominal');
  // 서버 노트는 끝에 그대로 싣는다. 서버가 FC 데이터율 노트(fcRateNotes — 대표값을 실제로 정한 경로까지 안다)를 냈으면 FC 초과 3종은 그 문구가 말하고,
  //   내지 않았으면(Windows 경로 · 노트 상한에 잘림) 아래 웹 줄이 말한다. fcNoSpeed 는 서버 노트에 없어 언제나 남긴다.
  if (serverNotes) {
    for (const x of serverNotes) out.push(x);
    if (serverFc) return out;
  }
  if (fcClamped.length) out.push(`**FC 표준 데이터율을 조금 넘은 포트 ${fcClamped.length}개** — 사용률을 100% 로 표시했습니다(카운터가 프레임 헤더까지 세는 측정 정의 차이입니다 — 처리량은 그대로입니다).`);
  if (fcBlanked.length) out.push(`**FC 표준 데이터율을 넘는 처리량이 크게 나온 포트 ${fcBlanked.length}개** — 그 포트의 사용률(%)과 서버 대표 HBA 사용률을 비웠습니다(다른 포트의 낮은 값으로 대표하지 않습니다 — 임계 알림은 초과로 봅니다).`);
  // v2.744(최종 검토 RV-2): 대표값이 어떻게 정해졌는지는 고정 문장이 아니라 판정(fcNominalRestKind — 서버와 같은 규칙)으로 말한다.
  if (fcNominalOver.length) out.push(`**명목 속도(Gbit)를 넘는 처리량이 나온 포트 ${fcNominalOver.length}개** — 표준 데이터율 표에 없는 속도라 명목 속도로 나눴는데 100% 를 넘어 그 포트의 사용률(%)을 비웠습니다(보고된 링크 속도가 실제와 다를 수 있습니다 — 속도 보고를 확인하세요). ${FC_NOMINAL_REST_TEXT[fcNominalRestKind(fcRows, detail.idracFc)]}`);
  return out;
}

/**
 * v2.744(최종 검토 RV-1): 각주의 명목 초과 조각 — 서버마다 기록된 최종 대표값(`hbaBasis.rep` — value·over·none)으로 말한다.
 *   예전 고정 문장('나머지 포트 기준이고 알림은 초과로 보지 않습니다')은 같은 서버가 데이터율 크게 초과로 대표값을 비우고 알림을 초과로
 *   보거나(over), 나머지 포트에 값이 없어 비웠을 때(none) 그대로 거짓이었다. rep 가 없는 옛 기록은 overBlank 로만 가르고, 그것도
 *   없으면 언제나 참인 말('이 포트 값은 쓰지 않았다 · 알림 초과 아님')만 한다.
 */
const NOMINAL_REP_TEXT = Object.freeze({
  value: '서버 HBA 사용률은 나머지 포트 기준이고 알림은 초과로 보지 않습니다',
  over: '그 서버의 HBA 사용률은 데이터율을 크게 넘은 다른 포트 때문에 비웠고 알림 초과는 그 포트 때문입니다',
  none: '나머지 포트에 사용률이 없어 서버 HBA 사용률은 비웠고 판정 보류라 알림은 초과로 보지 않습니다',
  unknown: '이 포트 값은 서버 HBA 사용률에 쓰지 않았고 알림은 초과로 보지 않습니다',
});
function nominalRepKind(b) {
  const r = t(b?.rep);
  if (r === 'value' || r === 'over' || r === 'none') return r;
  return b?.overBlank ? 'over' : 'unknown';
}

/**
 * v2.744(감사 LEFT-08 ②): HBA 사용률(%)의 **분모 근거** — 표 아래 각주 1회(v2.509 규약 — 행마다 반복하지 않는다).
 * 서버 행의 `hbaBasis`(폴러가 수집할 때 센 포트 수 — targets.publicTarget)를 합산한다. 근거가 하나도 없으면 문구를 만들지 않는다
 * (재시작 직후·HBA 없는 현장 — 지어내지 않는다). 개수는 **보이는 행** 기준이다(필터·범위로 빠진 서버는 세지 않는다).
 * @returns {string} BoldText 용 문장(없으면 '')
 */
export function hbaBasisFootnote(rows = []) {
  const sum = { ports: 0, dataRate: 0, nominal: 0, noSpeed: 0, clamped: 0, blanked: 0, nominalOver: 0, unread: 0, servers: 0 };
  // v2.744(최종 검토 RV-1): 명목 초과 포트를 그 서버의 최종 대표값 모양별로 · iDRAC 포트로 센 서버 · OS 에 값이 없어 iDRAC 이 정한 서버.
  const nomBy = { value: 0, over: 0, none: 0, unknown: 0 };
  let idracServers = 0; let fbServers = 0; let fbNominalOver = 0;
  let clampMax = null;
  for (const r of Array.isArray(rows) ? rows : []) {
    const b = r && typeof r === 'object' ? r.hbaBasis : null;
    if (!b || typeof b !== 'object' || !(n(b.ports) > 0)) continue;
    sum.servers += 1;
    for (const k of ['ports', 'dataRate', 'nominal', 'noSpeed', 'clamped', 'blanked', 'nominalOver', 'unread']) sum[k] += n(b[k]) ?? 0;
    if (n(b.nominalOver) > 0) nomBy[nominalRepKind(b)] += n(b.nominalOver);
    if (b.src === 'idrac') {
      idracServers += 1;
      const fb = b.osFallback && typeof b.osFallback === 'object' ? b.osFallback : null;
      if (fb && n(fb.ports) > 0) { fbServers += 1; fbNominalOver += n(fb.nominalOver) ?? 0; }
    }
    if (n(b.clampMaxPct) != null) clampMax = n(b.clampMaxPct);
  }
  if (!sum.ports) return '';
  const parts = [`HBA 사용률(%)의 분모는 **FC 표준 데이터율**입니다(16GFC 1,600MB/s 등 — 명목 Gbit 가 아닙니다) · 서버 ${sum.servers}대 · 포트 ${sum.ports}개 중 데이터율 기준 ${sum.dataRate}개`];
  if (sum.nominal) parts.push(`표에 없는 속도라 **명목 속도**로 나눈 포트 ${sum.nominal}개`);
  if (sum.noSpeed) parts.push(`속도를 읽지 못해 사용률을 내지 않은 포트 ${sum.noSpeed}개`);
  if (sum.clamped) parts.push(`데이터율을 조금 넘어(${clampMax ?? 110}% 까지) **100% 로 표시한** 포트 ${sum.clamped}개(카운터가 프레임 헤더까지 세는 측정 정의 차이)`);
  if (sum.blanked) parts.push(`크게 넘어 사용률을 **비운** 포트 ${sum.blanked}개(그 서버의 HBA 사용률도 비웠습니다 — 임계 알림은 초과로 봅니다)`);
  // v2.744(회귀 검토 GB-R1): 명목 기준 100% 초과는 데이터율 초과와 규칙이 다르다(그 포트 값은 대표값·알림에 쓰지 않는다 — 서버 hbaBasis.nominalOver).
  // v2.744(최종 검토 RV-1): 대표값이 어떻게 정해졌는지는 서버마다 기록된 최종 모양(rep)으로 말한다 — 고정 문장은 over·none 에서 거짓이었다.
  if (sum.nominalOver) {
    const kinds = ['value', 'over', 'none', 'unknown'].filter((k) => nomBy[k] > 0);
    const tail = kinds.length === 1 ? NOMINAL_REP_TEXT[kinds[0]]
      : kinds.map((k) => `포트 ${nomBy[k]}개: ${NOMINAL_REP_TEXT[k]}`).join('; ');
    parts.push(`**명목 속도**를 넘어 사용률을 비운 포트 ${sum.nominalOver}개(보고된 링크 속도를 확인하세요 — ${tail})`);
  }
  if (sum.unread) parts.push(`통계 카운터를 읽지 못한 포트 ${sum.unread}개('-1' 표지 — 처리량을 비웠습니다)`);
  // v2.744(최종 검토 RV-1): 위 개수가 어느 경로의 포트인지 — iDRAC 포트로 센 서버를 밝히고, OS 포트에 사용률이 없어 iDRAC 측정으로 판정한
  //   서버의 OS 쪽 명목 초과(속도 보고 확인)는 버리지 않고 말한다(그 포트는 위 개수에 없다).
  if (idracServers) {
    const fbText = fbServers
      ? ` — 그중 ${fbServers}대는 OS 측정 HBA 에 사용률이 없어 iDRAC 측정으로 판정했습니다${fbNominalOver ? `(OS 쪽 명목 속도를 넘어 사용률을 비운 포트 ${fbNominalOver}개: 보고된 링크 속도를 확인하세요)` : ''}`
      : '';
    parts.push(`iDRAC 측정 포트로 센 서버 ${idracServers}대${fbText}`);
  }
  return `${parts.join(' · ')}.`;
}

/**
 * 인증 실패로 **주기 수집이 정지된** 대상 안내. ⚠ 이것이 없으면 '조용한 정지' 가 된다 —
 * 사용자는 수집되는 줄 알고 값이 낡아 가는 것을 못 본다(v2.528 규약: "말없이 멈추면 사용자는
 * '수집되는 줄' 안다 — 이 기능이 만들 수 있는 최악의 거짓이다").
 * 정지 대상이 없으면 **문구를 만들지 않는다**.
 */
export function authStopNote(stops = [], { now = Date.now() } = {}) {
  const list = Array.isArray(stops) ? stops : [];
  if (!list.length) return '';
  const names = list.slice(0, 4).map((x) => t(x.name) || t(x.key)).filter(Boolean);
  const more = list.length > names.length ? ` 외 ${list.length - names.length}대` : '';
  const oldest = list.map((x) => n(x.since)).filter((v) => v != null).sort((a, b) => a - b)[0];
  return `**${list.length}대는 인증 실패로 주기 수집이 정지됐습니다**(${names.join(' · ')}${more})`
    + `${oldest ? ` — 가장 오래된 정지는 ${ageText(oldest, now)}입니다` : ''}.`
    + ' 반복 시도는 결과가 같고 **계정만 잠급니다** — 비밀번호를 고치면 자동으로 재개합니다.'
    + " '지금 수집' 은 정지와 무관하게 동작하니 고친 뒤 눌러 확인하세요 — 같은 계정으로 성공하면 정지가 풀립니다(iDRAC 은 주 전력 수집의 정지도 함께 풀립니다).";
}

/**
 * 호스트를 아직 읽지 못한 vCenter 때문에 **이번에 대상에서 뺀 베어메탈** 안내(v2.605 LEFT2605-05).
 * ESXi 를 받치는 iDRAC 이 베어메탈로 잘못 잡히지 않게 서버가 잠시 빼는데, 말하지 않으면 그 서버들이
 * 원래 없는 것처럼 보인다(조용한 제외). 보류 시한이 지난 vCenter 는 다시 수집한다는 사실도 함께 말한다.
 * 뺀 것도 시한 초과도 없으면 **문구를 만들지 않는다**.
 */
export function hostsUnreadNote(h = null) {
  if (!h || typeof h !== 'object') return '';
  const withheld = Array.isArray(h.withheld) ? h.withheld : (Array.isArray(h.vcenters) ? h.vcenters : []);
  const expired = Array.isArray(h.expired) ? h.expired : [];
  const dropped = n(h.dropped);
  const hours = n(h.withholdMaxMs) != null ? `${Math.round(n(h.withholdMaxMs) / 3_600_000)}시간` : '보류 시한';
  const parts = [];
  // 디버깅 4회차: 등록부를 읽지 못했으면(손상 · 읽기 오류) vCenter 하나하나의 사정이 아니다 — 원인을 등록부로 말한다.
  if (h.registry) {
    const why = t(h.registry.text);
    if (h.registry.held && dropped) {
      parts.push(`**vCenter 등록부를 읽지 못했습니다**${why ? `(${why})` : ''} — 어느 iDRAC 이 ESXi 호스트인지 판정할 수 없어 **베어메탈 ${dropped}대를 이번에는 대상에서 뺐습니다**.`
        + ' 등록부가 다시 읽히면 대상이 됩니다(설정 › 인프라 등록 › vCenter 등록·관리).');
    } else if (!h.registry.held) {
      parts.push(`vCenter 등록부를 ${hours} 넘게 읽지 못해${why ? `(${why})` : ''} **보류를 끝내고 다시 수집합니다** — ESXi 호스트의 iDRAC 이 베어메탈로 섞여 보일 수 있습니다.`);
    }
    return parts.join(' ');
  }
  if (withheld.length && dropped) {
    const names = withheld.slice(0, 4).join(' · ');
    const more = withheld.length > 4 ? ` 외 ${withheld.length - 4}개` : '';
    parts.push(`**호스트를 아직 읽지 못한 vCenter ${withheld.length}개**(${names}${more}) — ESXi 를 받치는 iDRAC 이 베어메탈로 잘못 잡히지 않도록 **베어메탈 ${dropped}대를 이번에는 대상에서 뺐습니다**.`
      + ' 그 vCenter 의 수집이 복구되면 다시 대상이 됩니다(수집 상태는 vCenter 화면에서 보세요).');
  }
  if (expired.length) {
    parts.push(`vCenter ${expired.length}개(${expired.slice(0, 4).join(' · ')})는 ${hours} 넘게 호스트를 읽지 못해 **보류를 끝내고 다시 수집합니다** — 그 vCenter 의 ESXi 호스트 iDRAC 이 베어메탈로 섞여 보일 수 있습니다.`);
  }
  return parts.join(' ');
}

/**
 * **키 충돌** 안내(v2.550.3). ⚠ 조용히 두면 안 되는 종류다 — DB 기본키가 `(agent, key, ts)` 라
 * 두 서버가 같은 키를 쓰면 **한쪽의 사용률이 다른 서버 값으로 보이고 오류는 나지 않는다**
 * (v2.548 F2 와 같은 유형). 대상에서 빼지 않는 이유도 함께 말한다(어느 쪽을 버릴지 알 수 없다).
 * 충돌이 없으면 **문구를 만들지 않는다**.
 */
export function keyConflictNote(list = []) {
  const arr = Array.isArray(list) ? list : [];
  if (!arr.length) return '';
  // 서버마다 한 줄(서버 keyConflicts — 다음 점검 ①) — 같은 키끼리 묶어 ‘키(이름 · 이름)’ 로 보인다(범위 계정에는 자기 법인 서버만 온다).
  const byKey = new Map();
  for (const x of arr) { const k = t(x?.key); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(...(Array.isArray(x?.names) ? x.names : [])); }
  const keys = [...byKey.keys()];
  const shown = keys.slice(0, 3).map((k) => `${k}(${byKey.get(k).join(' · ')})`);
  const more = keys.length > shown.length ? ` 외 ${keys.length - shown.length}건` : '';
  return `**식별 키가 겹치는 서버 ${arr.length}대**(키 ${keys.length}건)가 있습니다 — ${shown.join(' / ')}${more}.`
    + ' 같은 키를 쓰면 **한 서버의 값이 다른 서버 것으로 보이고**(추이 · 최신값 · 인증 정지가 섞입니다) 오류도 나지 않아,'
    + ' 이 서버들은 **수집하지 않습니다**(대상이 아닌 서버 › 키 충돌). 서비스태그가 비어 이름·내부 id·IP 로 키가 정해진 경우가 대부분이니'
    + ' 설정 › iDRAC 등록에서 **서비스태그를 채우면** 키가 갈려 다음 주기부터 수집합니다. 이미 쌓인 값은 섞여 있을 수 있습니다(지우지 않았습니다).';
}

/** 보존·행 수 안내 — 서버가 준 값으로만 만든다(숫자를 박지 않는다). */
export function retentionNote(settings = {}, db = {}) {
  const raw = n(settings.rawRetentionDays);
  const daily = n(settings.dailyRetentionDays);
  if (raw == null || daily == null) return '';
  const years = Math.round((daily / 365) * 10) / 10;
  const rows = n(db.rawRows);
  // 42회차 R3: 못 연 파일이 있으면 행 수는 하한('최소') · 장치 1시간 롤업 누락은 따로 밝힌다(못 읽음을 숨기지 않는다).
  const rowsText = rows != null ? ` 현재 원시 ${db.rawRowsPartial ? '최소 ' : ''}${rows.toLocaleString()}행${db.rawRowsPartial ? `(파일 ${n(db.rawUnread) ?? '일부'}개 못 읽음)` : ''}.` : '';
  const devMiss = n(db.devRollupMissed?.rows);
  return `원시 표본은 **${raw}일**, 하루 단위 롤업은 **${years}년** 보관합니다(롤업은 평균과 **최대**를 함께 둡니다 — 평균만 두면 피크가 사라집니다).${rowsText}${devMiss ? ` 장치 1시간 롤업에서 빠진 표본 ${devMiss.toLocaleString()}건(이 포탈이 시작된 뒤 롤업 파일 쓰기 실패 — 원시에는 있음).` : ''}`;   // 43회차 R5: 메모리 값이라 재시작하면 0 부터
}

/** 엣지 노드에서 본 화면 — 자기 것만 수집한다는 사실을 말한다. */
export function edgeNote(isEdge) {
  if (!isEdge) return '';
  return '이 포탈은 **엣지**입니다 — 자기 법인의 베어메탈만 수집하고, 중앙은 중앙이 직접 닿는 서버만 수집합니다(같은 서버를 두 곳에서 찌르지 않습니다).';
}

/* ══════════════ v2.551 개선 — 집계·상위 N·CSV ══════════════════════════════ */

/**
 * `deviceFacets.facetState` 가 읽는 축(`datacenterId`·`type`)을 베어메탈 행에 붙인다.
 * ⚠ **공용 모듈을 고치지 않는다** — 그 모듈은 스토리지·증가량 화면이 함께 쓰므로(v2.533
 *   '코어는 하나다') 축 이름을 바꾸면 그쪽이 깨진다. 이 쪽에서 맞춰 준다.
 * 종류 축은 **수집 경로**다 — 'OS 계정이 있는 서버만 보기' 가 되어 실제로 쓸모가 있다.
 */
export function facetRows(rows = []) {
  return (rows || []).map((r) => {
    const p = shownPaths(r);
    return { ...r, datacenterId: t(r.vcenterId) || '', type: p.includes('os') ? (p.length > 1 ? 'idrac+os' : 'os') : 'idrac' };
  });
}
/**
 * 다음 작업 ④(2026-11-19): 화면에 그리는 수집 경로 · 누락 — 서버가 표시 값(pathsShown · missingShown — 데모(mock) 대상의 합성 OS 표지)을 주면 그것을,
 *   아니면 등록 값(paths · missing)을 그대로 쓴다. 판정이 아니다(서버 값을 고르기만 — 판정은 서버 mock/demo/baremetal.js demoDisplayTargets 하나).
 *   KPI(서버 counts — 같은 표지로 센다) · 장비 종류 칩 · 사용률 표 · CSV · 각주가 이 둘을 읽는다.
 */
export const shownPaths = (r) => (Array.isArray(r?.pathsShown) ? r.pathsShown : (Array.isArray(r?.paths) ? r.paths : []));
export const shownMissing = (r) => (Array.isArray(r?.missingShown) ? r.missingShown : (Array.isArray(r?.missing) ? r.missing : []));
/** 경로 칸 글자(표 · CSV) — ‘OS’ · ‘iDRAC’ 를 sep 로 잇는다. */
export const pathsText = (r, sep = '·') => shownPaths(r).map((p) => (p === 'os' ? 'OS' : 'iDRAC')).join(sep);
export const PATH_LABEL = Object.freeze({ 'idrac+os': 'iDRAC·OS', os: 'OS 만', idrac: 'iDRAC 만' });
export function pathTypeLabel(x) { return PATH_LABEL[t(x)] || t(x) || '미상'; }

/**
 * **가장 바쁜 서버 상위 N**. ⚠ 값이 없는 서버를 0 으로 세어 목록 끝에 넣지 않는다 —
 * 아예 **제외하고 개수를 밝힌다**(0% 로 줄 세우면 '한가한 서버' 라는 거짓이 된다).
 * @returns {{list:Array, excluded:number, metric:string}}
 */
export function topBusiest(rows = [], { metric = 'cpu_pct', limit = 5 } = {}) {
  const withVal = [];
  let excluded = 0;
  for (const r of rows || []) {
    const v = n(r[metric]);
    if (v == null) { excluded += 1; continue; }
    withVal.push({ ...r, _v: v });
  }
  withVal.sort((a, b) => b._v - a._v || String(a.name).localeCompare(String(b.name), 'ko'));
  return { list: withVal.slice(0, Math.max(1, limit)), excluded, metric };
}

/**
 * 법인별 집계. ⚠ **`null` 을 분모에 넣지 않는다** — 넣으면 '못 읽은 서버' 가 평균을 끌어내린다
 * (v2.550 DB 롤업과 같은 규칙). 읽은 대수(`n`)를 함께 내 화면이 '몇 대 기준' 인지 말할 수 있게 한다.
 */
export function corpSummary(rows = [], { metric = 'cpu_pct', bad = 90 } = {}) {
  // 점검 반복 2회차 E4: ‘초과’ 대수의 기준은 색과 같은 값(bmUtilThresholds().bad — 서버 utilBad) · 기본 90.
  const lim = n(bad) ?? 90;
  const by = new Map();
  for (const r of rows || []) {
    const k = t(r.vcenterId) || '(귀속 없음)';
    const cur = by.get(k) || { vcenterId: k, servers: 0, n: 0, sum: 0, max: null, overBad: 0 };
    cur.servers += 1;
    const v = n(r[metric]);
    if (v != null) {
      cur.n += 1; cur.sum += v;
      if (cur.max == null || v > cur.max) cur.max = v;
      if (v >= lim) cur.overBad += 1;
    }
    by.set(k, cur);
  }
  return [...by.values()].map((x) => ({
    ...x,
    // ⚠ 읽은 대수가 0 이면 평균은 **null** 이다(0 이 아니다).
    avg: x.n > 0 ? Math.round((x.sum / x.n) * 10) / 10 : null,
    unread: x.servers - x.n,
  })).sort((a, b) => (b.max ?? -1) - (a.max ?? -1) || a.vcenterId.localeCompare(b.vcenterId, 'ko'));
}

/** CSV 열 — 화면 표와 **같은 순서**를 쓴다(내보낸 파일이 화면과 달라 보이면 안 된다). */
export const CSV_COLS = Object.freeze([
  ['server', '서버'], ['serviceTag', '서비스태그'], ['vcenterId', '법인'], ['model', '모델'],
  ['paths', '수집경로'], ['src', '값출처'],
  ['cpu_pct', 'CPU(%)'], ['mem_pct', '메모리(%)'], ['disk_busy_pct', '디스크I/O(%)'],
  ['disk_used_pct', '디스크공간(%)'], ['net_pct', '네트워크(%)'], ['net_bps', '네트워크(B/s)'],
  ['hba_pct', 'HBA(%)'], ['hba_bps', 'HBA(B/s)'], ['io_pct', 'iDRAC_IO(%)'],
  ['collectedAt', '수집시각(KST)'], ['missing', '누락'],
]);

/**
 * CSV 본문. ⚠ **값이 없으면 빈 칸이다 — 0 을 쓰지 않는다**(엑셀에서 0 은 '부하 없음' 으로 읽힌다).
 * ⚠ 자격증명·호스트 주소는 담지 않는다(응답에 이미 없지만 열 정의에서도 배제한다).
 */
export function csvOf(rows = []) {
  // v2.596(감사 SECWEB-01): 공용 csvCell(수식 가드 포함)을 쓴다 — 서버 이름이 '=' 로 시작하면 엑셀에서 수식이 됐다. 빈 값은 그대로 빈 칸.
  const esc = (v) => (v == null ? '' : csvCell(v));
  const cell = (r, key) => {
    if (key === 'server') return t(r.name);
    if (key === 'paths') return pathsText(r, '+');
    if (key === 'src') return t(r.src);
    if (key === 'missing') return shownMissing(r).join('+');
    if (key === 'collectedAt') {
      const ts = n(r.ts);
      if (ts == null) return '';
      const d = new Date(ts + 9 * 3_600_000);
      return d.toISOString().slice(0, 19).replace('T', ' ');
    }
    const v = r[key];
    return v == null || v === '' ? '' : String(v);
  };
  const head = CSV_COLS.map(([, label]) => esc(label)).join(',');
  const body = (rows || []).map((r) => CSV_COLS.map(([k]) => esc(cell(r, k))).join(',')).join('\n');
  return `${head}\n${body}`;
}

/**
 * iDRAC 텔레메트리 전수 모드 안내(v2.551). 장비가 **무엇을 지원하는지** 말한다(사용자 선택).
 * 충족 조건이 없으면 문구를 만들지 않는다.
 */
export function telemetryNote(detail = {}) {
  const used = detail.idracReports || [];
  const seen = detail.idracSeenReports || [];
  // v2.744(RV2744F-WEB-03): 서버 상세는 목록을 100개로 자르고 전체 개수(idracSeenReportCount)를 따로 싣는다 — 개수는 그것이 먼저다.
  const seenN = n(detail.idracSeenReportCount) ?? seen.length;
  if (!seenN && !used.length) return '';
  const absent = detail.idracAbsent || [];
  const parts = [];
  parts.push(`iDRAC 이 가진 텔레메트리 리포트 **${seenN}종** 중 **${used.length}종**을 읽었습니다`
    + `${used.length ? `(${used.slice(0, 5).join(' · ')}${used.length > 5 ? ' 외' : ''})` : ''}.`);
  const missKind = [];
  if (absent.includes('net')) missKind.push('네트워크');
  if (absent.includes('hba')) missKind.push('HBA');
  if (absent.includes('disk')) missKind.push('디스크');
  if (missKind.length) {
    parts.push(`**${missKind.join('·')} 통계 리포트가 없습니다** — iDRAC Datacenter 라이선스나 펌웨어에 따라 다릅니다.`
      + ' OS 계정을 등록하면 그 지표는 OS 경로로 읽습니다.');
  }
  if (absent.includes('diskbusy') && !absent.includes('disk')) {
    parts.push('디스크 **사용률(busy%)** 은 iDRAC 텔레메트리에 없습니다(용량·상태 계열만 있습니다) — 그 값은 OS 경로만 줍니다.');
  }
  return parts.join(' ');
}


/* ══════════════ v2.554 — iDRAC 라이선스 인식 · Enterprise 대체 수집 ══════════ */

/**
 * ⚠⚠ **'텔레메트리가 왜 비었나' 를 추측으로 말하지 않는다**(v2.554).
 *
 * v2.550~2.551 은 `Datacenter 라이선스가 필요할 수 있습니다` 라고 **추측**했다. 그런데 라이선스
 * 목록은 iDRAC 인벤토리에 이미 있다(`redfish.js:653` → `invCache`) — 그래서 등급을 읽었으면
 * **단정**하고, 못 읽었으면 그 사실을 말한다. 근거가 있으면 말해야 하고, 없으면 말하지 않는다.
 *
 * ⚠ '텔레메트리 = Datacenter' 의 근거는 **사용자 확인**이다(2026-09-17 신고 원문). Dell 의 기능
 *   매트릭스 원문은 이 환경에서 읽지 못했다 — 그래서 문구가 '확인된 것은' 형태다.
 */
export function telemetryMissingText(detail = {}) {
  const lic = detail.license || null;
  const tier = t(lic?.tier);
  const base = 'iDRAC 텔레메트리 리포트가 없습니다';
  /*
   * ⚠ **꼬리 문장을 지우지 말 것**(v2.550 부터의 규약): 이 경로가 없어도 OS 계정이 있으면 다섯
   *   지표를 전부 읽는다 — 그 사실을 말하지 않으면 사용자가 라이선스를 사야 한다고 읽는다.
   */
  const tail = ' 이 경로가 없어도 **OS 계정**이 등록돼 있으면 디스크·네트워크·HBA 까지 전부 읽습니다.';
  if (tier && tier !== 'unknown' && tier !== 'datacenter') {
    return `${base} — 이 iDRAC 의 라이선스는 **${t(lic.label) || tier}** 입니다.`
      + ' 텔레메트리(SystemUsage)는 **Datacenter 등급**에서만 제공됩니다.'
      + ' 아래 **Enterprise 대체 수집**을 켜면 표준 Redfish 센서와 iDRAC SSH(racadm)로 CPU·메모리를 읽습니다.'
      + tail;
  }
  if (tier === 'datacenter') {
    return `${base} — 라이선스는 **Datacenter** 로 읽혔으므로 등급 문제가 아닙니다.`
      + ' iDRAC 에서 **텔레메트리가 꺼져 있거나** 펌웨어가 오래되었을 수 있습니다.'
      + tail;
  }
  return `${base} — **이 iDRAC 의 라이선스 등급을 읽지 못했습니다**(인벤토리가 아직 수집되지 않았을 수 있습니다).`
    + ' Datacenter 등급이 필요한 기능이라 등급 문제일 가능성이 있지만 **단정할 수 없습니다**.'
    + tail;
}

/** 표 행에 붙이는 **짧은** 라이선스 표지. 값이 없으면 빈 문자열(행마다 긴 문장 금지 — v2.509). */
export function licenseMark(license = null) {
  const tier = t(license?.tier);
  if (!tier || tier === 'unknown') return '';
  return t(license.label) || tier;
}

/**
 * 라이선스 상세 한 줄. ⚠ **언제 본 값인지 밝힌다** — 라이선스를 추가 설치했는데 화면이 옛 등급으로
 * 말하면 사용자가 '기능이 고장났다' 고 읽는다. 인벤토리는 느린 주기(기본 30분)로 갱신된다.
 */
export function licenseNote(license = null, { now = Date.now() } = {}) {
  if (!license) return '';
  const tier = t(license.tier);
  if (!tier || tier === 'unknown') {
    if (!license.count) return 'iDRAC 라이선스 목록을 읽지 못했습니다(인벤토리 미수집 또는 이 iDRAC 이 목록을 주지 않음) — **등급 미상**입니다.';
    return `iDRAC 라이선스 **${license.count}건**을 읽었지만 등급 단어(Datacenter·Enterprise·Express)를 찾지 못했습니다 — **등급 미상**입니다.`
      + (license.expired ? ` 만료된 항목 ${license.expired}건이 있습니다.` : '');
  }
  const parts = [`iDRAC 라이선스 **${t(license.label) || tier}**`];
  if (license.at) parts.push(`(인벤토리 ${ageText(license.at, now)} 기준)`);
  if (license.evaluation) parts.push('· **평가판(Evaluation)** 항목이 포함돼 있습니다');
  if (license.expired) parts.push(`· 만료 항목 ${license.expired}건은 등급 판정에서 제외했습니다`);
  return `${parts.join(' ')}.`;
}

/**
 * Enterprise 대체 수집 **동의 고지**(사용자 지시: "시스템에 부하는 있겠지만, 사용할것이냐고
 * 물어보고 사용하겠다고 하면 기능을 구현한다").
 * ⚠ **부하를 축소해 말하지 않는다** — 관리자가 무엇에 동의하는지 알아야 동의가 의미를 갖는다.
 */
export function enterpriseConsentNote() {
  return '⚠ **이 경로는 장비에 부하를 더합니다.** 주기마다 그 서버의 iDRAC 에 **표준 Redfish 센서 GET 4회**가 붙고,'
    + ' 센서로 읽지 못하면 **iDRAC SSH 세션 1개**를 열어 racadm 을 실행합니다. BMC 는 약한 프로세서라 이 부하가 작지 않습니다.'
    + ' 그래서 **켜려면 아래 동의가 필요합니다** — 동의 없이는 저장되지 않습니다.'
    + ' 대신 텔레메트리가 **정상인 서버에는 붙지 않습니다**(Datacenter 등급이고 값이 나오면 건너뜁니다).';
}

/**
 * Enterprise 대체 수집 현재 상태. ⚠ **'켰는데 왜 값이 없나' 를 말한다** — 주기당 예산으로 미룬
 * 대수, 어느 경로로 읽었는지, 형식을 못 읽은 대수까지. 조건이 없으면 빈 문자열이다.
 */
export function enterpriseStatusNote(status = {}) {
  if (!status || status.enterpriseActive !== true) return '';
  const last = status.last?.ent || null;
  const parts = [`Enterprise 대체 수집이 **켜져 있습니다**(모드 ${t(status.enterpriseMode) || 'auto'}).`];
  if (!last) { parts.push('아직 이 경로로 수집한 주기가 없습니다 — 다음 주기를 기다리거나 ‘지금 수집’ 을 누르세요.'); return parts.join(' '); }
  parts.push(`마지막 주기에 **${n(last.tried) ?? 0}대**를 시도해 **${n(last.ok) ?? 0}대**에서 값을 읽었습니다`
    + `(Redfish 센서 ${n(last.viaApi) ?? 0}대 · racadm ${n(last.viaSsh) ?? 0}대).`);
  if (n(last.deferred)) {
    parts.push(`**${last.deferred}대는 이번 주기 예산을 넘겨 미뤘습니다** — 다음 주기에 시도합니다(장비 부하를 평탄화하기 위한 상한입니다).`);
  }
  if (n(last.unparsed)) {
    parts.push(`**${last.unparsed}대는 racadm 출력 형식을 읽지 못했습니다** — 그 서버를 눌러 상세의 원문을 확인해 주세요(이 현장 출력 형식을 아직 확인하지 못했습니다).`);
  }
  return parts.join(' ');
}

/**
 * Enterprise 대체 경로의 서버별 상세. ⚠ **원문을 보여주는 것이 이 기능의 정직성 장치**다 —
 * 파싱이 빗나가도 사용자가 실제 출력을 보고 알려줄 수 있어야 한다(v2.542 규약).
 */
export function entDetailNotes(detail = {}) {
  const out = [];
  const tried = detail.entTried || [];
  if (!tried.length) return out;
  // v2.744(RV2744F-WEB-03): 서버 상세는 경로·센서 이름 대신 개수(entUsedPathCount·entSeenSensorCount)를 싣는다 — 개수는 그것이 먼저다.
  const usedPathN = n(detail.entUsedPathCount) ?? Object.keys(detail.entUsedPaths || {}).length;
  const seenSensorN = n(detail.entSeenSensorCount) ?? (Array.isArray(detail.entSeenSensors) ? detail.entSeenSensors.length : 0);
  const via = t(detail.entVia);
  if (via) {
    const how = [];
    if (via.includes('api')) how.push(`표준 Redfish 센서(${usedPathN}개)`);
    if (via.includes('ssh')) how.push(`iDRAC SSH — ${t(detail.entUsedCmd) || 'racadm'}`);
    out.push(`대체 경로로 읽었습니다: **${how.join(' + ')}**.`);
    const stat = detail.entUsedStat || {};
    const peak = Object.entries(stat).filter(([, v]) => v === 'peak' || v === 'avg');
    if (peak.length) {
      out.push(`⚠ **${peak.length}개 지표는 현재값이 아니라 ${peak.some(([, v]) => v === 'peak') ? '최고치' : '평균'} 열을 읽었습니다** — 그 값은 지금 부하가 아닙니다.`);
    }
  }
  const kind = t(detail.entKind);
  if (kind) {
    out.push(kind === 'auth' ? '대체 경로: iDRAC 계정·비밀번호가 거부됐습니다(401) — **반복 시도하지 않습니다**(계정이 잠깁니다).'
      // v2.591(감사 R-BM2): 403 은 로그인은 됐고 그 자원이 허락되지 않은 것 — 잠금 경로가 아니다.
      : kind === 'forbidden' ? '대체 경로: iDRAC 이 센서 조회를 **거부했습니다(403)** — 계정 권한 문제일 수 있습니다. 비밀번호 문제가 아니므로 수집을 멈추지 않습니다.'
      : kind === 'ssh-auth' ? '대체 경로: iDRAC **SSH 로그인**이 거부됐습니다 — 반복 시도하지 않습니다(계정이 잠깁니다).'
        : kind === 'auth-stopped' ? `대체 경로가 **인증 실패로 정지**됐습니다 — ${t(detail.entError)}`
          : kind === 'unparsed' ? '대체 경로: **racadm 출력 형식을 읽지 못했습니다** — 아래 원문을 보고 알려 주시면 파서를 맞추겠습니다(이 현장 출력을 확인한 적이 없습니다).'
            : kind === 'timeout' ? '대체 경로: 시한을 넘겨 중단했습니다(다음 주기에 다시 시도합니다).'
              : kind === 'absent' ? '대체 경로: 이 iDRAC 에 표준 Redfish 사용률 센서가 없습니다 — racadm 경로로 넘어갑니다.'
                : kind.startsWith('not-eligible') ? '' : `대체 경로 실패: ${t(detail.entError) || kind}`);
  }
  for (const sk of (detail.entSkipped || [])) {
    if (t(sk.reason)) out.push(`대체 경로 생략: ${t(sk.reason)}`);
  }
  if (seenSensorN && !usedPathN) {
    out.push(`이 iDRAC 의 센서 **${seenSensorN}개** 중 사용률 이름이 맞는 것이 없었습니다 — 센서 이름을 알려 주시면 패턴을 맞추겠습니다.`);
  }
  // 원문은 관리자에게만 싣는다(배너·호스트명이 섞일 수 있다 — 서버 routes/api/bmUsage.js maskUsageDetail). 빼면서 그 사실을 말한다.
  if (detail.entRawHidden) out.push('racadm **원문은 관리자에게만** 보입니다(장비 배너·호스트명이 섞일 수 있어 이 계정에는 싣지 않았습니다).');
  return out.filter(Boolean);
}

/**
 * v2.744(최종 수정분 검토 RV2744F-WEB-03): 상세 조회 응답의 수집 상세 상태 한 줄 — 서버 poller.usageDetailFor 의 state 를 그대로 말한다.
 *   · 'ok' → 언제 수집한 상세인지(실패한 주기면 그 사실도) — 낡은 상세를 지금 값인 척하지 않는다.
 *   · 'none' → 이 포탈 프로세스가 시작한 뒤 아직 그 서버를 수집하지 않았다(상세는 메모리에만 있어 재시작하면 다음 수집까지 빈다).
 *     **'읽은 것이 없다' 고 말하지 않는다** — 모르는 것이다. 수집이 꺼져 있으면 그 사실을 말한다.
 *   · 'demo' → 데모 대상이라 장치별 상세가 없다.
 *   · 응답에 상태가 없으면(옛 서버) 빈 문자열 — 지어내지 않는다.
 * @param {{usageDetail?:object|null, usageDetailState?:string, usageDetailSince?:number|null, usageDetailAt?:number}} resp
 * @param {{enabled?:boolean, now?:number}} [o]
 */
export function usageDetailNote(resp, { enabled, now = Date.now() } = {}) {
  if (!resp || typeof resp !== 'object') return '';
  const st = t(resp.usageDetailState);
  if (st === 'demo') return '데모 대상이라 장치별 수집 상세(무엇을 읽었는지)가 없습니다 — 사용률은 합성 값입니다.';
  if (st === 'none') {
    const since = n(resp.usageDetailSince);
    const head = enabled === false
      ? '수집이 꺼져 있어 이 서버의 수집 상세(무엇을 읽었고 무엇을 못 읽었는지)가 없습니다'
      : `이 포탈이 ${since != null ? `${ageText(since, now)} ` : ''}시작한 뒤 이 서버를 아직 수집하지 않아 수집 상세(무엇을 읽었고 무엇을 못 읽었는지)가 없습니다`;
    return `${head} — 상세는 메모리에만 두므로 재시작하면 다음 수집 뒤에 다시 나옵니다. 아래 추이는 저장된 값입니다.`;
  }
  if (st === 'ok') {
    const d = resp.usageDetail && typeof resp.usageDetail === 'object' ? resp.usageDetail : null;
    const at = n(d?.at);
    const when = at != null ? `${ageText(at, now)} 수집` : '수집 시각 미상';
    // v2.744(VE 검토 R2): 수집이 꺼져 있으면 마지막 상세가 그대로 남는다(폴러가 정리하지 않는다) — '다음 수집 때 바뀝니다' 는 거짓이다.
    const tail = enabled === false ? '수집이 꺼져 있어 바뀌지 않습니다' : '다음 수집 때 바뀝니다';
    return d && d.ok === false
      ? `아래 수집 상세는 **${when}에서 값을 읽지 못한 주기**의 것입니다(그 주기의 실패 사유입니다 · ${tail}).`
      : `아래 수집 상세는 **${when}** 기준입니다(${tail}).`;
  }
  return '';
}

/**
 * **'법인 귀속 없음' 의 원인과 조치**(v2.554 — 사용자 지시 "네 — 원인까지 조사").
 *
 * 이 현장은 이 사유로 500대가 제외돼 표가 통째로 비어 있었다. '귀속 없음' 만 말하면 사용자가
 * 무엇을 고쳐야 하는지 알 수 없다 — 원인마다 **조치가 다르다**.
 * ⚠ 자동 귀속을 제안하지 않는다 — 어느 서버가 어느 법인인지 포탈은 알지 못하고, 틀리게 귀속하면
 *   그 법인의 부하 통계가 거짓이 된다.
 * @returns {{head:string, items:string[], how:string}|null}
 */
export function unassignedNote(info = null) {
  if (!info || !n(info.total)) return null;
  const by = info.byCause || {};
  const items = [];
  if (by['registry-no-vc']) {
    items.push(`**iDRAC 등록에 법인이 비어 있음 ${by['registry-no-vc']}대** — 설정 › iDRAC 등록에서 각 서버의 법인을 고르거나, Physical Server › 통합 인벤토리에서 **일괄 지정**하세요.`);
  }
  if (by['assign-ghost']) {
    items.push(`**지금 없는 법인을 가리킴 ${by['assign-ghost']}대** — 수동 귀속이 삭제된 vCenter 를 가리킵니다. 다시 지정하면 해결됩니다.`);
  }
  if (by['edge-no-vc']) {
    items.push(`**엣지가 보고했지만 법인이 없음 ${by['edge-no-vc']}대** — 그 법인 포탈의 iDRAC 등록에서 지정해야 합니다(중앙에서는 바꿀 수 없습니다).`);
  }
  if (by['no-registry-match']) {
    items.push(`**등록부에서 찾지 못함 ${by['no-registry-match']}대** — iDRAC 등록이 없거나 **서비스태그가 비어 키가 맞지 않습니다**. 둘 중 어느 것인지는 여기서 구분할 수 없습니다.`);
  }
  if (info.error) items.push(`⚠ 원인을 판정하지 못했습니다: ${t(info.error)}`);
  return {
    head: `**법인 귀속이 없어 ${info.total}대가 수집 대상에서 빠졌습니다.** 어느 법인의 부하인지 알 수 없어 기본 제외입니다 — 이것은 이상이 아니라 **등록 데이터가 비어 있는 것**입니다.`,
    items,
    how: '지금 바로 보려면 설정에서 **‘법인 귀속 없는 서버도 포함’** 을 켤 수 있습니다.'
      + ' 다만 그 서버들의 사용률은 **법인별 집계에 들어가지 않습니다**(귀속 없음으로 묶입니다) —'
      + ' 법인별로 보려면 귀속을 지정하는 것이 맞습니다.',
  };
}

/**
 * 엣지 보관분 한 줄의 상태(v2.554). ⚠⚠ **값이 없는 것을 '정상' 으로 칠하지 않는다** —
 * 이 표 최악의 거짓이다. 이유를 **순서대로** 말한다(v2.552 `rowState` 와 같은 규약).
 * @returns {{state:string, label:string, why:string, tone:string}}
 */
export function edgePullState(row = {}, { minEdgeVersion = '', staleMs = 30 * 60_000, now = Date.now(), canEnableCentral = false, offWhy = '' } = {}) {
  const at = n(row.snapAt);
  const att = row.lastAttempt || null;
  if (row.enabled === false) return { state: 'off-central', label: '중앙에서 비활성', why: '중앙에서 이 수집 서버를 비활성으로 두었습니다 — 켜야 가져올 수 있습니다.', tone: 'idle' };
  if (!row.hasUrl) return { state: 'no-url', label: 'URL 없음', why: '설정 › 엣지·원격 › 수집 서버(원격)에 이 엣지의 URL 이 없습니다.', tone: 'bad' };
  if (!at) {
    if (!att) return { state: 'never', label: '가져온 적 없음', why: '아직 한 번도 가져오지 않았습니다 — 이 기능은 **누를 때만** 나가므로 이상이 아닙니다.', tone: 'idle' };
    return {
      state: 'failed', label: '실패', tone: 'bad',
      why: att.kind === 'old-version' ? `이 엣지에 해당 경로가 없습니다 — v${minEdgeVersion} 이상으로 업그레이드해야 합니다(다시 눌러도 같습니다).`
        : att.kind === 'auth' ? '수집 서버 토큰이 맞지 않습니다 — 중앙 등록값과 그 엣지의 설정을 대조하세요(다시 눌러도 같습니다).'
          : att.kind === 'disabled' ? '그 엣지에서 수집 서버 토큰이 설정돼 있지 않습니다.'
            : `${pullKindLabel(att.kind)}: ${t(att.reason)}`,
    };
  }
  if (row.enabledOnEdge === false) {
    /*
     * v2.927 정정: v2.627 부터 중앙이 엣지 설정을 내려줄 수 있고, v2.927 '중앙에서 켜기' 로 한 엣지만 켤 수 있다 — 예전 문구 '중앙에서는 켤 수
     *   없습니다' 는 사실과 달랐다. 버튼을 쓸 수 있는 사람(전체 범위 관리자 · 중앙 · 그 엣지가 전체 배포·제외에 묶이지 않음)에게만 버튼을 말한다.
     */
    // 반증 F7: 그 노드가 엣지가 아니면(중앙·단독 — 배포 인출 워커가 없다) 중앙 켜기는 닿지 않는다 — 노드 역할은 서버가 보관분에서 판정해 준다(nodeRole).
    if (row.nodeRole === 'central') return { state: 'off-edge', label: '그 노드에서 꺼짐', tone: 'warn', why: '그 노드에서 베어메탈 사용률 수집이 꺼져 있습니다 — 이 노드는 엣지가 아닙니다(중앙·단독 — 배포를 받지 않습니다). 그 포탈의 베어메탈 사용률 설정에서 직접 켜세요.' };
    const base = '그 엣지에서 베어메탈 사용률 수집이 꺼져 있습니다 — ';
    return { state: 'off-edge', label: '엣지에서 꺼짐', tone: 'warn',
      // offWhy — 관리자 화면이 배포 현황으로 아는 더 정확한 사유(중앙 켜기 저장됨 · 전체 배포가 끔 — bmUsageDistText.edgeOnView). 완결된 문장이다.
      why: offWhy ? String(offWhy)
        : canEnableCentral
          ? `${base}**중앙에서 켜기** 버튼으로 켤 수 있습니다(그 법인 포탈에서 켜도 됩니다).`
          : row.nodeRole === 'edge' || row.nodeRole == null
            ? `${base}관리자가 중앙에서 켜거나 그 법인 포탈에서 켭니다.`
            : `${base}이 노드의 역할을 확인할 수 없어 중앙 켜기를 제공하지 않습니다 — 그 법인 포탈에서 켭니다(보관분에 노드 역할이 없습니다).` };
  }
  const old = now - at > staleMs;
  if (att && !att.ok) {
    return { state: 'stale-failed', label: '마지막 시도 실패', tone: 'warn', why: `아래 값은 ${ageText(at, now)} 가져온 것이고, **가장 최근 시도는 실패**했습니다 — ${pullKindLabel(att.kind)}: ${t(att.reason)}` };
  }
  if (old) return { state: 'stale', label: '낡음', tone: 'warn', why: `${ageText(at, now)} 가져온 값입니다 — 지금 값을 보려면 다시 가져오세요.` };
  return { state: 'ok', label: '보관분 있음', tone: 'ok', why: `${ageText(at, now)} 가져온 값입니다.` };
}

/**
 * 엣지 패널 머리말. ⚠ **'push 가 없다' 는 사실을 말한다** — 값이 낡은 것이 장애가 아니라 설계다
 * (사용자 선택: "중앙으로 전달은 중앙에서 조회할때만").
 */
/**
 * v2.945.1(사용자 보고 — 엣지 보관분 안내가 같은 이름으로 십여 줄 반복): 안내 줄은 **이름별 한 줄**. 같은 이름(대소문자 무시 · 앞뒤 공백 무시)이
 *   여러 행이면 첫 행만 쓰고 그 수(dup)를 밝힌다 — 조용히 합치지 않는다(화면이 '등록부에 n개' 를 말한다). 표는 행을 그대로 둔다. 순수.
 * @returns {{r:object, dup:number}[]}
 */
export function edgeNoteRows(rows = []) {
  const out = [];
  const at = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r !== 'object') continue;
    const k = String(r.agent ?? '').trim().toLowerCase();
    if (at.has(k)) { out[at.get(k)].dup += 1; continue; }
    at.set(k, out.length);
    out.push({ r, dup: 1 });
  }
  return out;
}
export function edgePullNote(rows = []) {
  const arr = Array.isArray(rows) ? rows : [];
  const have = arr.filter((r) => n(r.snapAt)).length;
  return `엣지는 자기 법인 베어메탈을 **스스로 수집·종합**하고, 중앙은 **누를 때만** 그 결과를 가져옵니다(상시 전송 없음).`
    + ` 등록된 엣지 **${arr.length}곳** 중 **${have}곳**의 보관분이 있습니다.`
    + (have < arr.length ? ' 보관분이 없는 곳은 아직 가져오지 않은 것이며 이상이 아닙니다.' : '');
}

/**
 * 숫자 설정 칸의 입력 해석(v2.583 감사 #36, 순수). 비었거나 숫자가 아니면 **null** — 저장하지 않는다.
 * ⚠ `Number('') === 0` 이라 그대로 PUT 하면 서버가 0 을 하한으로 올려 보존일이 7일·30일로 줄고,
 *   다음 prune 이 그 차이만큼 이력을 지운다(되돌릴 수 없다). 0 자체가 유효한 칸(지속 0분)은 0 을 돌려준다.
 */
export function blurNumber(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
export const BLANK_KEPT_TEXT = '빈 칸은 저장하지 않았습니다 — 이전 값으로 되돌렸습니다.';

/**
 * 'ESXi 호스트도 iDRAC 로 수집' 스위치 안내(v2.625). 켜면 선택한 법인의 가상화 호스트(서버 분석 › 구분 › 가상화)도
 * **iDRAC 경로로만** 읽는다 — ESXi 에 OS SSH 를 걸지 않는다. 부하를 축소하지 않고 말한다.
 */
export function esxiCollectNote(form = {}) {
  if (!form || !form.includeVirtualization) {
    return '**ESXi 호스트도 iDRAC 로 수집** 은 꺼져 있습니다 — 법인별 서버 사용량 화면은 가상화 호스트를 **vCenter 값**으로 채우고 출처를 밝힙니다. 켜면 선택한 법인의 ESXi 호스트도 주기마다 iDRAC 에 접속합니다(호스트 수만큼 세션이 늘어납니다).';
  }
  const off = !form.idracTelemetry ? ' ⚠ 위의 **iDRAC 텔레메트리가 꺼져 있어** ESXi 호스트는 읽지 않습니다.' : '';
  return '**ESXi 호스트도 iDRAC 로 수집** 이 켜져 있습니다 — 선택한 법인의 가상화 호스트를 **iDRAC 로만** 읽습니다(OS SSH 는 걸지 않습니다). 받치는 iDRAC 등록이 없는 호스트는 제외 목록에 **iDRAC 등록 없음** 으로 남고, 법인별 서버 사용량 화면은 그 호스트를 vCenter 값으로 채웁니다.' + off;
}

/* ══════════════ v2.629 A6-06 — 입력 실패·보존 정리 표시 ══════════════════════════ */
const SOURCE_LABEL = { classify: '대상 분류(서버 인벤토리)', 'idrac-registry': 'iDRAC 등록부', 'os-registry': 'OS 계정 등록부', prune: '보존 정리' };
/**
 * 이번 주기에 읽지 못한 입력(status.last.sourceErrors[{source,error}]) — 등록부를 못 읽은 주기에는 대상 서버가
 * no-idrac·no-os-cred 같은 **틀린 사유**로 보인다. 표가 있으면 예전에는 아무 안내가 없었다. 없으면 null.
 * 반환 { head, items[] } — items 는 입력마다 한 줄(원문 오류 포함, 최대 8개 — 폴러가 자른다).
 */
export function sourceErrorsNote(last) {
  const list = Array.isArray(last?.sourceErrors) ? last.sourceErrors.filter((x) => x && typeof x === 'object') : [];
  if (!list.length) return null;
  return {
    head: `이번 주기 입력 **${list.length}개**를 읽지 못했습니다 — 일부 서버의 제외 사유(iDRAC 없음·OS 계정 없음 등)가 틀릴 수 있습니다.`,
    items: list.map((x) => `${SOURCE_LABEL[x.source] || String(x.source || '입력')}: ${String(x.error || '사유 미상')}`),
  };
}

/**
 * 마지막 보존 정리(status.lastPrune = { at, ok, rawDeleted, dailyDeleted, done, skipped, reason, error }) 한 줄.
 * 기동 후 아직 정리하지 않았으면 그 사실을 말한다(정리 주기는 폴러 틱 N회마다 — 숫자를 박지 않는다).
 */
export function lastPruneNote(lp, now = Date.now()) {
  if (!lp || typeof lp !== 'object' || !(n(lp.at) > 0)) return '마지막 정리: 이 프로세스가 시작된 뒤 아직 보존 정리를 하지 않았습니다.';
  const when = _ago(lp.at, now);
  if (lp.ok === false) return `마지막 정리 ${when}: **실패** — ${String(lp.error || '사유 미상')}`;
  if (lp.skipped) return `마지막 정리 ${when}: 건너뜀${lp.reason === 'no-db' ? '(수집이 꺼져 있고 DB 파일이 없습니다)' : ''}`;
  const raw = n(lp.rawDeleted), daily = n(lp.dailyDeleted);
  const del = raw == null && daily == null ? '' : ` — 원시 ${raw == null ? '—' : raw.toLocaleString()}행 · 롤업 ${daily == null ? '—' : daily.toLocaleString()}행 삭제`;
  // 82회차 F2: 보존 기간을 정하는 설정 파일을 못 읽은 동안 서버는 그 정리를 멈춘다(held) — ‘정리했다’ 로 읽히지 않게 무엇을 멈췄는지 말한다.
  const HELD = { settings: '사용률 설정(원시 · 시간 · 일 · 장치 · 프로세스 상위)', 'perf-rules': '알림 규칙(집중 · 변경 이벤트 · 로그 · 프로세스 상위)' };
  const held = Array.isArray(lp.held) ? lp.held.filter((x) => HELD[x]) : [];
  // 83회차: 멈춤에 끝이 없으면 무상한 증가라 서버는 그동안 설정이 허용하는 가장 긴 보존으로만 지운다(heldMax) — 그 사실도 말한다.
  const heldText = held.length ? ` — **보존 정리 멈춤**: ${held.map((x) => HELD[x]).join(' · ')} 파일을 읽지 못해 그 보존 기간으로는 지우지 않았습니다${lp.heldMax ? '(그동안은 설정이 허용하는 가장 긴 보존보다 오래된 것만 지웁니다)' : ''} — 서비스 점검에서 확정하거나 파일을 되돌리면 설정값으로 다시 정리합니다` : '';
  return `마지막 정리 ${when}${del}${lp.done === false ? ' (다음 정리에서 이어서 지웁니다)' : ''}${heldText}`;
}

/**
 * 점검 반복 5회차 D2 · D3 — 마지막 주기 알림 한 줄. 서버는 발송을 대기열에 넣고 주기를 기다리지 않는다(last.alerts.queued = 넣은 수) ·
 *   보냄 · 실패 · 정책상 안 보냄 · 보내는 중 · 재시도 예약은 결과가 온 뒤 alertState.delivery 가 센다(받은 채널 기준 — 실패를 ‘발송’ 으로 세지 않는다).
 *   옛 서버(queued 없음 · sent 만)는 예전 문구. 값이 없으면 말하지 않는다(null).
 */
export function alertCycleText(last = null, delivery = null) {
  if (!last) return null;
  const capped = Number(last.capped) > 0 ? ` (상한으로 ${last.capped}건 생략)` : '';
  if (last.queued == null) return Number(last.sent) > 0 || Number(last.over) > 0 ? `알림 ${Number(last.sent) || 0}건 발송${capped}` : null;
  if (!(Number(last.queued) > 0) && !(Number(last.over) > 0)) return null;
  const d = delivery && typeof delivery === 'object' ? delivery : null;
  const parts = [];
  if (d) {
    parts.push(`보냄 ${Number(d.sent) || 0}`);
    if (Number(d.failed) > 0) parts.push(`실패 ${d.failed}${Number(d.retry) > 0 ? `(재시도 예약 ${d.retry})` : ''}`);
    if (Number(d.skipped) > 0) parts.push(`안 보냄 ${d.skipped}(억제 · 채널 꺼짐 등)`);
    if (Number(d.pending) > 0) parts.push(`보내는 중 ${d.pending}`);
  }
  return `알림 ${Number(last.queued) || 0}건${parts.length ? ` — ${parts.join(' · ')}` : ''}${capped}`;
}
/**
 * 점검 반복 5회차 D1 — 엣지 보관분이 엣지 상한에서 잘렸는가(봉투 truncated — 서버가 범위 계정에는 수 대신 true 만 준다).
 *   관리자 · 전체 범위: ‘n대 중 m대만 가져옴’ · 범위 계정: ‘일부만 가져옴’(다른 법인 대수를 말하지 않는다). 잘리지 않았으면 null.
 */
export function edgeTruncatedText(row = {}) {
  const tr = row?.truncated;
  if (tr === true) return '엣지 상한으로 일부만 가져옴';
  const n = Number(tr);
  if (!Number.isFinite(n) || n <= 0) return null;
  const m = Array.isArray(row?.targets) ? row.targets.length : 0;
  return `${(m + n).toLocaleString('ko-KR')}대 중 ${m.toLocaleString('ko-KR')}대만 가져옴(엣지 상한)`;
}
/**
 * 2026-12-17(11-20 의심) — 중앙이 엣지 보관분을 정제하며 버린 것(서버 row.sanitized — 전체 범위에만 실린다). 없으면 null.
 *   unknown = 이 중앙이 모르는 칸 수(엣지가 더 새 판이거나 형식이 다름) · dropped = 객체가 아니거나 상한을 넘어 뺀 원소 수.
 */
export function edgeSanitizedText(row = {}) {
  const s = row?.sanitized;
  if (!s || typeof s !== 'object') return null;
  const u = Number(s.unknown); const d = Number(s.dropped);
  const parts = [];
  if (Number.isFinite(u) && u > 0) parts.push(`모르는 칸 ${u.toLocaleString('ko-KR')}`);
  if (Number.isFinite(d) && d > 0) parts.push(`형식 밖 ${d.toLocaleString('ko-KR')}`);
  if (!parts.length) return null;
  return `중앙 정제로 버림 — ${parts.join(' · ')}`;
}
/** 위 줄의 풀이(마우스를 올리면 — 칸 폭을 넓히지 않게 화면 글은 짧게 두고 설명은 여기에). */
export const EDGE_SANITIZED_TITLE = '중앙이 엣지 보관분을 받으며 버린 것입니다. 모르는 칸 = 이 중앙의 표에 없는 칸(엣지가 더 새 판이거나 형식이 다름) · 형식 밖 = 객체가 아니거나 개수 상한을 넘어 뺀 항목.';
