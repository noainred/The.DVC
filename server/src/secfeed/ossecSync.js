/**
 * secfeed/ossecSync.js — 꾸러미의 수명 표를 **OS 보안 점검(보안 서비스)** 에 넘긴다(v3.79 · 사용자 결정 2026-12-04 '기존 config 호출에 싣기').
 *
 * - 길: 보안 서비스 호출 다섯 가지 그대로 — `config` 호출의 op 'lifecycle'(ossec/service/handlers.js). 보안 서비스가 lifecycle.js normLifecycleTable 로 **다시 검사**한다.
 * - 무엇을: 포탈이 **서명 · 해시 · 형식을 확인한** 지금 판의 endoflife.date 값 중 판정에 쓸 수 있는 것만 —
 *   Linux: os-release ID 로 바꿀 수 있는 배포판(아래 LINUX_IDS)의 주 번호 판(Ubuntu 는 'YY.MM') · Windows Server: latest 의 빌드 번호.
 *   SLES 는 빼었다 — 서비스 팩마다 수명이 다른데 판정 함수가 주 번호로만 찾는다(잘못된 판정보다 내장 표 · '수명 표에 없음' 이 낫다).
 *   날짜가 아닌 종료(참/거짓)는 쓰지 않는다 · 같은 빌드가 두 판에 있으면 둘 다 뺀다(모호).
 * - 언제: 지금 판이 바뀔 때(받기 · 가져오기 · 앞 판으로 · 기동) + 5분마다 대조(보안 서비스가 다시 시작했거나 그때 응답이 없었을 때). health 의 lifecycle.hash 와
 *   보낼 값의 해시가 같으면 보내지 않는다. 판이 없으면 table: null(내장 표로).
 * - 보안 서비스가 없거나(설치 필요 · 꺼짐) 응답하지 않으면 **아무 데도 연결하지 않거나 실패로 기록**하고 꾸러미 쪽 동작은 그대로다(점검 화면이 '내장 표' 를 밝힌다).
 */
import { ossecCall } from '../ossec/client.js';
import { ossecMode } from '../ossec/mode.js';
import { normLifecycleTable } from '../ossec/lifecycle.js';

/** endoflife.date 제품 → os-release ID. */
export const LINUX_IDS = Object.freeze({ rhel: 'rhel', centos: 'centos', 'rocky-linux': 'rocky', almalinux: 'almalinux', 'oracle-linux': 'ol', ubuntu: 'ubuntu', debian: 'debian' });

/** 꾸러미 문서 → 보안 서비스에 보낼 수명 표(normLifecycleTable 결과) · 쓸 값이 없으면 null(내장 표). 순수. */
export function lifecycleForOssec(doc) {
  if (!doc || !Array.isArray(doc.eol)) return null;
  const linux = {}; const win = new Map(); const dup = new Set();
  for (const e of doc.eol) {
    if (typeof e.eol !== 'string') continue;
    const id = Object.hasOwn(LINUX_IDS, e.product) ? LINUX_IDS[e.product] : null;
    if (id) {
      const ok = id === 'ubuntu' ? /^\d{2}\.\d{2}$/.test(e.cycle) : /^\d{1,3}$/.test(e.cycle);
      if (ok) { if (!linux[id]) linux[id] = {}; linux[id][e.cycle] = e.eol; }
      continue;
    }
    if (e.product === 'windows-server') {
      const m = /^\d{1,2}\.\d{1,2}\.(\d{3,6})(?:\.\d{1,6})?$/.exec(String(e.latest || ''));
      if (!m) continue;
      if (win.has(m[1])) { dup.add(m[1]); continue; }
      win.set(m[1], [String(e.label || `Windows Server ${e.cycle}`).slice(0, 80), e.eol]);
    }
  }
  for (const b of dup) win.delete(b);
  if (!Object.keys(linux).length && !win.size) return null;
  const n = normLifecycleTable({ linux, windows: Object.fromEntries(win) }, { version: doc.version, builtAt: doc.builtAt, label: `보안 자료 꾸러미 ${doc.version}(endoflife.date)` });
  return n.ok ? n : null;
}

let last = { at: null, ok: null, code: null, reason: null, hash: null };
let inflight = null;
let _call = ossecCall; let _mode = ossecMode;
/** 시험 전용. */
export function _setOssecSyncForTest({ call = ossecCall, mode = ossecMode } = {}) { _call = call; _mode = mode; last = { at: null, ok: null, code: null, reason: null, hash: null }; inflight = null; }
export const ossecSyncStatus = () => ({ ...last });

/**
 * 지금 판(doc — 없으면 null)의 수명 표를 보안 서비스와 맞춘다. 동시에 하나(진행 중이면 그 결과를 같이 기다린다 — 다음 대조가 바뀐 판을 따라간다).
 * @returns {Promise<{ at, ok, code, reason, hash }>}
 */
export function syncOssecLifecycle(doc) {
  if (inflight) return inflight;
  inflight = (async () => {
    const want = lifecycleForOssec(doc);
    const wantHash = want ? want.hash : null;
    const rec = (ok, code, reason = null) => { last = { at: Date.now(), ok, code, reason: reason ? String(reason).slice(0, 300) : null, hash: wantHash }; return { ...last }; };
    const m = _mode();
    if (m?.mode !== 'systemd' && m?.mode !== 'child') return rec(null, 'not-installed', '보안 서비스가 이 서버에 없습니다 — OS 보안 점검은 내장 수명 표를 씁니다');
    let h;
    try { h = await _call('health'); } catch (e) { return rec(false, 'unavailable', `보안 서비스 응답 없음(${e?.code || '오류'})`); }
    if ((h?.lifecycle?.hash ?? null) === wantHash) return rec(true, 'in-sync');
    try {
      await _call('config', { op: 'lifecycle', table: want ? want.table : null, meta: want ? want.meta : null });
      return rec(true, want ? 'pushed' : 'cleared');
    } catch (e) { return rec(false, 'push-failed', `수명 표를 넘기지 못했습니다(${e?.code || '오류'}: ${String(e?.message || '').slice(0, 160)})`); }
  })().finally(() => { inflight = null; });
  return inflight;
}
