/**
 * pwrotate/oldRefs.js — 앞 판(3.129 까지)이 만든 회차의 대상에 없는 칸을 채운다: VM 의 겹침 표지(`ref.sameIp`)와 물리 Windows 의 등록 SSH 포트(`ref.sshPort`).
 *
 *  · 회차의 대상은 만들 때 굳는다. 그 칸을 모르던 판의 회차를 ‘겹치지 않는다’ 로 읽던 판은, 준비만 해 둔 회차를 업그레이드 뒤에 시작하거나 재검증하면 복제본의 새 비밀번호로 운영 서버의 저장 값을 덮었다(실제 3.123 코드로 재현).
 *  · 회차를 처음 만질 때(실행 시작 · 저장 판정) 한 번 채워 파일에 적는다. **계산할 수 없는 동안은 적지 않는다** — 재시작 직후의 빈 목록으로 ‘겹치지 않는다’ 고 적으면 되돌릴 길이 없다. 그동안은 모름(`?` — storeEntry.js sameIpOf)이라 적지 않고 말한다.
 *  · 채울 것이 없으면 회차마다 조회 한 번으로 끝난다(이 프로세스에서 다시 보지 않는다). 채우지 못한 회차는 사이를 늘려 가며(30초 → 10분) 다시 본다 — 화면은 몇 초마다 묻고, 목록을 만드는 일은 VM 전체를 훑는다. 실행을 시작할 때(force)는 바로 본다.
 */
import { pwDb, jparse } from './db.js';
import { loadTargets, movedVms, sameIpIndex, vcWaits } from './targets.js';
import { normHost } from './storeEntry.js';
import { createYielder } from '../util/timeSlice.js';

const PAGE = 400; const LIST_MS = 30_000; const WAIT_MS = [30_000, 60_000, 120_000, 300_000, 600_000];
const LACK = `SELECT key, exec, ref FROM op_targets WHERE op_id = ? AND key > ? AND channel <> 'none' AND ((key LIKE 'vm:%' AND ref NOT LIKE '%"sameIp":%') OR (key LIKE 'bm:%' AND channel = 'winrm' AND ref NOT LIKE '%"sshPort":%')) ORDER BY key LIMIT ${PAGE}`;
const _state = new Map();   // 회차 → { done } | { at, tries, waits } | { p }(도는 중) — waits = 못 채운 VM 이 도는 곳 가운데 vCenter 의 첫 수집을 기다리는 실행 위치
let _list = null;           // 여러 회차가 잇달아 물을 때 나눠 쓰는 목록

/** 지금의 목록에서 답을 낸다 — 모르면 null. */
async function build() {
  const { rows, vcState, waiting, dc } = await loadTargets('os'); const byKey = new Map(rows.map((r) => [r.key, r])); const overlap = sameIpIndex(rows, { ...dc, waiting });
  return { waiting, of: (key, ref) => {
    const now = byKey.get(key); if (!now) return null;
    if (key.startsWith('bm:')) return now.sshPort && normHost(now.ip) === normHost(ref.host) ? { sshPort: now.sshPort } : null;
    const st = vcState.get(String(ref.vcenterId || '')); if (st?.status !== 'connected' || st.stale) return null;   // 끊겼거나 오래된 목록으로는 겹치는지 모른다
    const v = overlap({ key, exec: now.exec, family: ref.family, host: ref.host, vcenterId: String(ref.vcenterId || '') }); return v === '?' ? null : { sameIp: v };   // 이 회차가 로그인하는 주소로 본다(지금 주소가 아니다)
  } };
}
function listNow(force) {
  if (!_list || force || Date.now() >= _list.until) { const e = { until: Date.now() + LIST_MS, p: build() }; _list = e; const drop = () => { if (_list === e) _list = null; }; e.p.catch(drop); setTimeout(drop, LIST_MS).unref?.(); }
  return _list.p;
}

/** @returns {Promise<{done:boolean, waits?:Set<string>}>} done = 더 볼 것이 없다(VM 을 모두 채웠다) */
async function fill(opId, force) {
  const db = await pwDb(); const pause = createYielder(); let last = ''; let left = 0; let answer = null; const waits = new Set();
  for (;;) {
    const rows = db.all(LACK, opId, last); if (!rows.length) return { done: left === 0, waits };
    answer ||= await listNow(force); last = rows.at(-1).key;
    db.tx(() => {
      for (const { key, exec } of rows) {
        const ref = jparse(db.get('SELECT ref FROM op_targets WHERE op_id = ? AND key = ?', opId, key)?.ref, null); const add = ref && answer.of(key, ref);
        if (add) db.run('UPDATE op_targets SET ref = ? WHERE op_id = ? AND key = ?', JSON.stringify({ ...ref, ...add }), opId, key); else if (key.startsWith('vm:')) { left += 1; if (answer.waiting.has(exec)) waits.add(exec); }   // 지운 등록 서버의 포트는 끝내 모른다 — 모르는 채로 두는 것이 안전한 쪽이다(‘port’)
      }
    });
    await pause();
  }
}

/** 회차의 빠진 칸을 채운다 — 던지지 않는다(못 채운 칸은 모름으로 남는다). @param {{force?:boolean}} [o] force = 실행을 시작한다(기다림 없이 지금 목록으로) */
export async function fillOldRefs(opId, { force = false } = {}) {
  const id = String(opId); const s = _state.get(id) || {}; if (s.done) return; if (s.p) return s.p;
  if (!force && s.at && Date.now() >= s.at && Date.now() - s.at < WAIT_MS[Math.min(s.tries, WAIT_MS.length) - 1]) return;
  if (_state.size > 5_000) _state.clear();
  const p = fill(id, force).catch((e) => { console.warn(`[pwrotate] 앞 판 회차의 대상 정보를 채우지 못했습니다(${id}): ${String(e?.code || e?.message || e).slice(0, 120)}`); return {}; })
    .then(({ done, waits }) => { _state.set(id, done ? { done: true } : { at: Date.now(), tries: (s.tries || 0) + 1, waits }); });
  _state.set(id, { ...s, p }); return p;
}
/**
 * 조금 기다리면 풀릴 모름이 남아 있는 실행 위치 — 재시작 뒤 vCenter 의 첫 수집이 끝나지 않았다(targets.js waiting — 기다림에 끝이 있다). 주기 재검증은 그동안 미루고, 시작 전 안내는 ‘잠시 뒤 시작하세요’ 라고 한다.
 *   미루지 않던 판은 업그레이드 뒤 첫 재검증이 모르는 채로 돌아 옛 비밀번호를 그대로 두고 ‘재검증함’ 으로 적었다 — 주기 재검증은 한 번뿐이라 사람이 누를 때까지 수집이 거부됐다(재현).
 *   앞 판의 회차만이 아니다: 재시작한 직후에는 어느 회차의 VM 이든 지금 주소를 아직 모를 수 있다(6차 재현) — 기다리는 vCenter 가 있을 때만, 그 곳에서 도는 이 회차의 VM 가운데 **지금 모르는 것이 있는지** 본다. 다 아는 회차까지 미루지 않는다.
 */
export async function refWaits(opId) {
  await fillOldRefs(opId); const id = String(opId); const out = new Set(_state.get(id)?.waits || []); const w = await vcWaits(); if (!w.at.size) return out;
  const db = await pwDb(); const moved = await movedVms(); const pause = createYielder(); let last = '';
  for (;;) {
    const rows = db.all(`SELECT key, corp, exec, ref FROM op_targets WHERE op_id = ? AND key > ? AND key LIKE 'vm:%' AND channel <> 'none' ORDER BY key LIMIT ${PAGE}`, id, last); if (!rows.length) return out;
    last = rows.at(-1).key;
    for (const r of rows) { if (out.has(r.exec) || !(w.at.has(r.exec) || w.vcs.has(r.corp))) continue; const ref = jparse(r.ref, {}); const now = moved(ref.reg || r.key, ref.host, ref.family); if (now?.sameIp === '?' && !now.mute) out.add(r.exec); }
    await pause();
  }
}
export function _resetOldRefsForTest() { _state.clear(); _list = null; }
