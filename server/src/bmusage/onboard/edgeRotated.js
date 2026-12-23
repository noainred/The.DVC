/**
 * bmusage/onboard/edgeRotated.js — 엣지 배포 행의 서버가 **비밀번호 일괄 변경으로 비밀번호를 바꾼 서버**인가(중앙 · 읽기만).
 *
 * 배포에서 빼면 엣지가 그 항목과 함께 이 서버만의 비밀번호를 지운다. 그 뒤 공통 계정으로 다시 등록하면 공통 비밀번호가 나가 거부된다. 엣지에는 원장이 없고 중앙은 엣지의 등록부를 모르므로,
 *   말할 근거는 중앙의 원장 하나다 — 같은 법인 · 같은 주소의 OS 비밀번호를 바꾼 기록(변경 시각이 있는 줄). 값은 읽지 않는다.
 *  · 원장에 없으면 false(‘바꾼 기록이 없음’ — 바꾸지 않았다는 뜻이 아니다: 화면은 아무 말도 하지 않는다) · 원장을 못 읽으면 null(모름 — 화면이 모른다고 말한다).
 *  · rotatedIdracOf 는 iDRAC 의 같은 물음이다 — 배포 행의 주소를 옮기면 엣지가 그 장비의 비밀번호를 공통 계정의 값으로 덮는다(분석이 말한다). 접속처는 포트까지 본다 · 바꾼 뒤 새 회차의 예정이 ip 를 덮은 줄은 바꾼 곳(addr)으로 본다.
 *  · 이 기능을 쓴 적 없는 설치본(DB 파일 없음)에는 DB 를 만들지 않는다(pwrotate/idracLink.js 와 같다).
 */
import { fileMissing } from '../../util/fileMissing.js';
import { endpointKey } from '../../idrac/registry.js';
import { addrOf } from '../../pwrotate/ledger.js';
import { hostKeyOf } from './importAnalyze.js';

const OS_CHANGED = "SELECT DISTINCT corp, ip FROM ledger WHERE changed_at IS NOT NULL AND ip IS NOT NULL AND ip <> '' AND NOT (key >= 'idrac:' AND key < 'idrac;') AND NOT (key >= 'esxi:' AND key < 'esxi;')";
const IDRAC_CHANGED = "SELECT corp, ip, addr, changed_at FROM ledger WHERE changed_at IS NOT NULL AND key >= 'idrac:' AND key < 'idrac;'";
const readLedger = (sql) => async () => {
  const { pwDb, pwDbFile } = await import('../../pwrotate/db.js');
  return fileMissing(pwDbFile()) ? [] : (await pwDb()).all(sql);
};
const unread = (e) => console.warn(`[bm-onboard] 일괄 변경 원장을 읽지 못했습니다: ${String(e?.code || e?.message || e).slice(0, 120)}`);
/** @returns {Promise<(row:{corp?:string, osHost?:string})=>(true|false|null)>} */
export async function rotatedOf({ list = readLedger(OS_CHANGED) } = {}) {
  let rows;
  try { rows = await list(); } catch (e) { unread(e); return (row) => (row?.osHost ? null : false); }
  const at = new Set(rows.map((r) => `${String(r.corp || '')}|${hostKeyOf(r.ip)}`));
  return (row) => !!row?.osHost && at.has(`${String(row.corp || '')}|${hostKeyOf(row.osHost)}`);
}
/** @returns {Promise<(row:{corp?:string, idracHost?:string})=>(true|false|null)>} */
export async function rotatedIdracOf({ list = readLedger(IDRAC_CHANGED) } = {}) {
  let rows;
  try { rows = await list(); } catch (e) { unread(e); return (row) => (row?.idracHost ? null : false); }
  const at = new Set(); for (const r of rows) for (const h of [r.ip, addrOf(r.addr, r.changed_at)]) if (h && endpointKey(h)) at.add(`${String(r.corp || '')}|${endpointKey(h)}`);
  return (row) => !!row?.idracHost && at.has(`${String(row.corp || '')}|${endpointKey(row.idracHost)}`);
}
