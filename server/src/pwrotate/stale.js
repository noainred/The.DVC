/**
 * pwrotate/stale.js — 원장의 현재 값이 **다른 기록에서 바뀌어** 지금 그 서버의 값이 아니게 된 것을 적는 곳(v3.141). 부르는 자리는 셋이다:
 *  새 값을 확정할 때(`ledger.commitVerified`) · 회차를 만들며 짝을 처음 알았을 때(`ledger.doubtPairs`) · 앞 판이 확정해 둔 것을 되짚을 때(`oldRecs.js` — 저장소를 열 때 · VM 의 신원을 안 뒤).
 *
 *  · **지금도 같은 서버인 기록**(`records.relatedIn` 의 now) → 표지(`ledger_stale.why = 'elsewhere'`). 포탈은 그 값을 스스로 넣지 않고, 끝난 서버로 세지 않는다.
 *  · **전에 같은 서버였던 기록**(named 이지만 now 가 아님 — 주소를 옮겼거나 목록에서 사라졌다) → `ledger.doubt`(그것을 안 때) 한 칸. 사람에게 보이기만 하고 **흐름을 바꾸지 않는다**: 끝난 서버 판정 · 후보의 차례 ·
 *    재검증 · 저장 견주기가 이 칸을 보지 않는다. 다른 번호의 기록에 후보로 내주지만 않는다(`ledger.peerValue`).
 *    한때 이것에도 표지를 달았다(4차 반증 4B-1 재현): 이름과 주소를 물려받은 새 VM 을 바꾸면, 주소를 옮겨 남아 있는 앞 VM 의 **맞는 값**이 옛 값이 됐다 — 같은 작전에서 그 서버를 또 바꾸고, 다음 분기에는 바꾸지 못했다.
 */
import { openStrict } from './vault.js';
import { accountKey } from './classify.js';

/** `meta` 의 열쇠 — 이 판이 마지막으로 본 '검증됨' 이력의 번호. 이보다 뒤의 것은 앞 판이 적은 것이다(되돌린 동안 · 올리기 전). `commitVerified` 가 확정과 같은 트랜잭션에서 올린다. */
export const SEEN_MARK = 'verifiedSeen';
/** 질의 조각 — 바뀌었을 수 있다고 안 뒤로 새로 검증되지 않았다(별칭 a). 앞 판은 이 칸을 모르므로 검증 시각과 견준다. */
export const DOUBTED = (a = 'ledger') => `(${a}.doubt IS NOT NULL AND ${a}.doubt >= COALESCE(${a}.verified_at, 0))`;
/** 그 줄의 현재 값이 맞다고 마지막으로 안 때(앞 판의 자료를 되짚을 때만 — 이 판은 바뀌는 그때 적는다). 검증 시각이 없는 값은 결과를 모르는 변경 때 로그인에 쓴 값이다 — 그 이력의 때가 그것이다. */
const knownAt = (db, key, r) => Math.max(Number(r.verified_at) || 0, db.get("SELECT MAX(ts) AS ts FROM ledger_hist WHERE key = ? AND account = ? AND event IN ('check','verify-pending','cur-replaced')", key, r.account)?.ts || 0);
/** 두 암호문이 같은 값인가 — 하나라도 열지 못하면 아니라고 한다(견줄 수 없다: 부르는 쪽은 둘 다 남긴다). */
export const sameValue = (a, b) => { const x = openStrict(a); if (!x.ok) return false; const y = openStrict(b); return y.ok && x.value === y.value; };

/**
 * 다른 기록 `key` 가 들고 있는 이 계정의 현재 값은 이제 옛 값이다(트랜잭션 안) — 그 서버의 이 계정이 `value`(암호문)로 확인됐다. 값은 그대로 두고 표지만 남긴다. 같은 값이면(단일 비밀번호) 낡지 않았다.
 *  · 그 줄에 새 값이 예정돼 있거나 보낸 채여도 남긴다 — 예정을 거두는 순간 옛 값이 다시 '검증됨' 이 됐다(재현). 그 줄의 새 값이 검증되면 표지는 지워진다.
 *  · 거부 표지가 이미 있으면 까닭을 이것으로 바꾼다. 까닭을 모르는 채 두면 재검증이 누를 때마다 옛 값을 다시 넣고, 그 회차는 '확인 필요' 에서 벗어나지 못했다(재현). '다른 서버의 값' 표지는 그대로 둔다(더 센 말이다).
 * @param {{sure:boolean, at?:number, past?:boolean}} o sure = 지금도 같은 서버다 · at = 그것이 바뀐 때 · past = 지난 일을 되짚는다: 그 뒤에 맞다고 확인된 값은 옛 값이 아니다
 */
export function outdate(db, key, account, value, { sure, at = Date.now(), past = false }) {
  for (const r of db.all('SELECT account, kind, cur, doubt, verified_at FROM ledger WHERE key = ? AND cur IS NOT NULL', key)) {
    const id = (a) => accountKey(/windows$/.test(r.kind) ? 'windows' : '', a); if (id(r.account) !== id(account) || (past && knownAt(db, key, r) >= at)) continue;
    const had = db.get('SELECT why FROM ledger_stale WHERE key = ? AND account = ?', key, r.account);
    if (sameValue(r.cur, value)) {   // 다시 같은 값이 됐다
      if (sure) db.run("DELETE FROM ledger_stale WHERE key = ? AND account = ? AND why IN ('elsewhere','other-server')", key, r.account);
      if (r.doubt != null) db.run('UPDATE ledger SET doubt = NULL WHERE key = ? AND account = ?', key, r.account);
      continue;
    }
    const tell = (event) => db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', at, key, r.account, null, event, '');   // 회차 번호를 싣지 않는 까닭은 `recordAttempts` 와 같다
    if (!sure) {
      if (had || (r.doubt != null && r.doubt >= (Number(r.verified_at) || 0))) continue;   // 더 센 말이 있거나 이미 알린 것
      db.run('UPDATE ledger SET doubt = ? WHERE key = ? AND account = ?', at, key, r.account); tell('cur-doubt'); continue;
    }
    if (had?.why === 'other-server') continue;
    db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES (?,?,?,NULL,'elsewhere') ON CONFLICT(key, account) DO UPDATE SET ts = excluded.ts, why = excluded.why", key, r.account, at);
    if (had?.why !== 'elsewhere') tell('cur-elsewhere');
  }
}
