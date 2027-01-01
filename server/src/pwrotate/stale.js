/**
 * pwrotate/stale.js — 원장의 현재 값이 **다른 기록에서 바뀌어** 지금 그 서버의 값이 아니게 된 것을 적는 곳(v3.141). 부르는 자리는 넷이다:
 *  새 값을 확정할 때(`ledger.commitVerified`) · 다른 값으로 들어갔을 때(`ledger.noteLogin` — 사람이 서버에서 바꾼 것) · 회차를 만들며 짝을 처음 알았을 때(`ledger.doubtPairs`) · 앞 판이 확정해 둔 것을 되짚을 때(`oldRecs.js` — 저장소를 열 때 · VM 의 신원을 안 뒤).
 *
 *  · **지금도 같은 서버이고 이름까지 같은 기록**(`records.kinship` 의 sure) → 표지(`ledger_stale.why = 'elsewhere'`). 포탈은 그 값을 스스로 넣지 않고, 끝난 서버로 세지 않는다. 바꾼 것이 아니라 다른 값으로 **들어간 것**이 근거면 여기까지만이고(`noteLogin` — 아래의 maybe 에는 적지 않는다) 그렇다고 적는다(`login`): 사람이 그 뒤에 되돌렸을 수 있어, 사람이 누른 재검증은 그 값을 한 번 넣어 보고 통하면 표지를 거둔다.
 *    `login` 에는 그것을 안 때를 `ts` 와 같게 적는다. 거부는 어느 판이든 `ts` 만 앞으로 옮기므로(되돌린 v3.140.0 은 이 칸을 모른다) **둘이 다르면 그 뒤에 거부된 값이다** — 계정 하나만 바뀐 서버의 재검증은 더 보내지 않는다(`ledger.SURE`). 1 만 적던 판은 누를 때마다 틀린 값을 다시 보냈다(8차 재현).
 *  · **같은 서버일 수 있는 기록**(maybe — 전에 같은 서버였는데 주소를 옮겼거나 목록에서 사라졌다 · 주소는 같은데 이름 · 포트 · 담당 엣지가 다르다 · vCenter 만 다른 같은 VM — `records.maybeIn`) → `ledger.doubt`(그것을 안 때) 한 칸. 사람에게 보이기만 하고 **흐름을 바꾸지 않는다**: 끝난 서버 판정 · 후보의 차례 ·
 *    재검증이 이 칸을 보지 않는다. 전에 같은 서버였던 기록이 근거일 때만(`ledger.doubt_near` 가 비었다) 그 값을 다른 번호의 기록에 후보로 내주지 않고(`ledger.peerValue`) 저장된 값과 견주지 않는다(unsaved.js).
 *    같은 서버일 수 있을 뿐인 기록(near)이 근거이면 이 둘도 막지 않는다 — 막던 판은 맞는 앞 비밀번호를 내주지 않아 다음 점검이 불일치로 끝났고, 저장된 옛 값도 알리지 않았다(8차 재현).
 *    한때 이것에도 표지를 달았다(4차 반증 4B-1 재현): 이름과 주소를 물려받은 새 VM 을 바꾸면, 주소를 옮겨 남아 있는 앞 VM 의 **맞는 값**이 옛 값이 됐다 — 같은 작전에서 그 서버를 또 바꾸고, 다음 분기에는 바꾸지 못했다.
 *    주소만 같은 다른 서버를 바꾼 때도 같았다(6차 반증 L-1 재현 — 이름이 다른 짝에도 표지를 달던 때).
 */
import { openStrict } from './vault.js';
import { accountKey } from './classify.js';

/** `meta` 의 열쇠 — 이 판이 마지막으로 본 '검증됨' 이력의 번호. 이보다 뒤의 것은 앞 판이 적은 것이다(되돌린 동안 · 올리기 전). `commitVerified` 가 확정과 같은 트랜잭션에서 올린다. */
export const SEEN_MARK = 'verifiedSeen';
/** 질의 조각 — 바뀌었을 수 있다고 안 뒤로 새로 검증되지 않았다(별칭 a). 앞 판은 이 칸을 모르므로 검증 시각과 견준다. */
export const DOUBTED = (a = 'ledger') => `(${a}.doubt IS NOT NULL AND ${a}.doubt >= COALESCE(${a}.verified_at, 0))`;
/** 질의 조각 — 그 의심이 **이어진 기록**에서 왔다(`ledger.doubt_near` 가 비었다). 값을 내줄지 · 저장된 값과 견줄지는 이것만 본다: 같은 서버일 수 있을 뿐인 기록(near)의 말은 보이기만 한다. */
export const DOUBTED_KIN = (a = 'ledger') => `(${DOUBTED(a)} AND ${a}.doubt_near IS NULL)`;
/** 그 줄의 현재 값이 맞다고 마지막으로 안 때(앞 판의 자료를 되짚을 때만 — 이 판은 바뀌는 그때 적는다). 검증 시각이 없는 값은 결과를 모르는 변경 때 로그인에 쓴 값이다 — 그 이력의 때가 그것이다. */
const knownAt = (db, key, r) => Math.max(Number(r.verified_at) || 0, db.get("SELECT MAX(ts) AS ts FROM ledger_hist WHERE key = ? AND account = ? AND event IN ('check','verify-pending','cur-replaced')", key, r.account)?.ts || 0);
/** 두 암호문이 같은 값인가 — 하나라도 열지 못하면 아니라고 한다(견줄 수 없다: 부르는 쪽은 둘 다 남긴다). */
export const sameValue = (a, b) => { const x = openStrict(a); if (!x.ok) return false; const y = openStrict(b); return y.ok && x.value === y.value; };

/**
 * 다른 기록 `key` 가 들고 있는 이 계정의 현재 값은 이제 옛 값이다(트랜잭션 안) — 그 서버의 이 계정이 `value`(암호문)로 확인됐다. 값은 그대로 두고 표지만 남긴다. 같은 값이면(단일 비밀번호) 낡지 않았다.
 *  · 그 줄에 새 값이 예정돼 있거나 보낸 채여도 남긴다 — 예정을 거두는 순간 옛 값이 다시 '검증됨' 이 됐다(재현). 그 줄의 새 값이 검증되면 표지는 지워진다.
 *  · 거부 표지가 이미 있으면 까닭을 이것으로 바꾼다. 까닭을 모르는 채 두면 재검증이 누를 때마다 옛 값을 다시 넣고, 그 회차는 '확인 필요' 에서 벗어나지 못했다(재현). '다른 서버의 값' 표지는 그대로 둔다(더 센 말이다).
 * @param {{sure:boolean, at?:number, past?:boolean, login?:boolean, near?:boolean}} o sure = 지금도 같은 서버다(`kinship`) · at = 그것이 바뀐 때 · past = 지난 일을 되짚는다: 그 뒤에 맞다고 확인된 값은 옛 값이 아니다 ·
 *   near = 같은 서버일 수 있을 뿐인 기록이 알렸다(`records.maybeIn` 의 near — 위의 `doubt_near`) ·
 *   login = 바꾼 것이 아니라 그 값으로 **들어간 것**이 근거다: 이 포탈이 확인해 둔 값에만 단다. 확인한 적 없는 값(로그인에만 쓴 줄 · 바꾸지 못한 줄)은 어느 쪽이 나중인지 말할 수 없고, 열지 못하는 값은 견줄 수 없고, 이미 거부된 값은 사람이 바꾼 것을 그 표지가 말하고 있다
 */
export function outdate(db, key, account, value, { sure, at = Date.now(), past = false, login = false, near = false }) {
  for (const r of db.all('SELECT account, kind, cur, doubt, doubt_near, verified_at FROM ledger WHERE key = ? AND cur IS NOT NULL', key)) {
    const id = (a) => accountKey(/windows$/.test(r.kind) ? 'windows' : '', a); if (id(r.account) !== id(account) || (past && knownAt(db, key, r) >= at)) continue;
    const had = db.get('SELECT why FROM ledger_stale WHERE key = ? AND account = ?', key, r.account);
    if (sameValue(r.cur, value)) {   // 다시 같은 값이 됐다
      if (sure) db.run("DELETE FROM ledger_stale WHERE key = ? AND account = ? AND why IN ('elsewhere','other-server')", key, r.account);
      if (r.doubt != null && !(near && r.doubt_near == null)) db.run('UPDATE ledger SET doubt = NULL WHERE key = ? AND account = ?', key, r.account);   // 이어진 기록이 알린 것은 같은 서버일 수 있을 뿐인 기록의 말로 거두지 않는다
      continue;
    }
    if (login && had?.why === 'elsewhere') db.run('UPDATE ledger_stale SET login = CASE WHEN login = ts THEN ? ELSE login END, ts = ? WHERE key = ? AND account = ? AND ts < ?', at, at, key, r.account, at);   // 이미 아는 일이다 — 때만 고친다(그 사이 이 값이 통했어도, 지금은 다시 옛 값이다). 거부된 적이 있으면(두 때가 다르다) 그대로 다르게 둔다
    if (login && (had || r.verified_at == null || !openStrict(r.cur).ok)) continue;
    const tell = (event) => db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,?,?,?)', at, key, r.account, null, event, '');   // 회차 번호를 싣지 않는 까닭은 `recordAttempts` 와 같다
    if (!sure) {
      const told = r.doubt != null && r.doubt >= (Number(r.verified_at) || 0); if (had || (told && (near || r.doubt_near == null))) continue;   // 더 센 말이 있거나 이미 알린 것
      db.run('UPDATE ledger SET doubt = ?, doubt_near = ? WHERE key = ? AND account = ?', at, near ? 1 : null, key, r.account); if (!told) tell('cur-doubt'); continue;
    }
    if (had?.why === 'other-server') continue;
    db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why, login) VALUES (?,?,?,NULL,'elsewhere',?) ON CONFLICT(key, account) DO UPDATE SET ts = excluded.ts, why = excluded.why, login = excluded.login", key, r.account, at, login ? at : null);
    if (had?.why !== 'elsewhere') tell('cur-elsewhere');
  }
}
