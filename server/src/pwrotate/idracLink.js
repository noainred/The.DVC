/**
 * pwrotate/idracLink.js — 일괄 변경 **원장**과 **iDRAC 등록부**(idrac/registry.js)를 잇는 자리. 값은 이 프로세스 안에서 견주기만 한다(응답 · 로그 · 이력에 싣지 않는다).
 *
 *  · fillRotateMarks   — 표지(pwBy:'rotate')를 모르던 판이 바꾼 iDRAC 에 표지를 채운다. 표지가 없으면 서버 등록 · 스캔이 그 장비의 비밀번호를 공통 값으로 덮는다(registry.js ‘비밀번호의 출처’).
 *  · noteScanOverwrites — 대역 스캔이 **같은 계정의 다른 비밀번호**로 로그인에 성공해 등록부를 덮었다 → 원장의 값은 그 장비에서 더 이상 맞지 않는다. 지우지 않고 거부 표지만 남긴다(ledger_stale).
 *  · idracFacts        — 정책 준수 현황의 iDRAC 재료: 수집기가 원장 값으로 거부돼 멈췄는가 · 다른 값으로 붙고 있는가 · 엣지에만 등록된 대수.
 * 원장의 번호(기록 번호)는 등록 번호와 다를 수 있다 — 등록 줄이 다른 장비를 가리키게 되면 새 기록을 받는다(records.js). 두 번호는 기록 표(recs)와 대상 행(key · reg)으로 잇는다.
 * 원장은 중앙에만 있다 — 엣지에서 부르면 아무것도 하지 않고, 이 기능을 쓴 적 없는 설치본(DB 파일 없음)에는 DB 를 만들지 않는다.
 */
import { config } from '../config.js';
import { fileMissing } from '../util/fileMissing.js';
import { createYielder } from '../util/timeSlice.js';
import { pwDb, pwDbFile } from './db.js';
import { currentValue, markStale } from './ledger.js';
import { idracAddr, seatOfReg } from './seats.js';
import { loadTargets } from './targets.js';
import * as R from '../idrac/registry.js';

const noLedger = () => !!config.agent?.centralUrl || fileMissing(pwDbFile());
const lc = (v) => String(v ?? '').trim().toLowerCase();
const KEY = 'idrac:';

/** 원장의 현재 값(이 포탈이 바꾸고 확인한 값)이 등록부의 저장값과 같은 항목에 표지를 채운다. 이미 표지가 있는 항목은 열어 보지 않고, 지금 가리키는 장비의 기록만 견준다. @returns {Promise<number>} 채운 수 */
export async function fillRotateMarks() {
  if (noLedger() || R.registryWriteRefusal()) return 0;
  const bare = new Map(R.loadRegistryShared().filter((d) => d.type !== 'ome' && d.password && d.pwBy !== R.PW_BY_ROTATE).map((d) => [`${KEY}${d.id}`, d]));
  if (!bare.size) return 0;
  const pause = createYielder(); const ids = [];
  for (const l of (await pwDb()).all("SELECT l.key AS key, l.account AS account, COALESCE(r.reg, l.key) AS reg, r.spot AS spot FROM ledger l LEFT JOIN recs r ON r.key = l.key WHERE l.key >= 'idrac:' AND l.key < 'idrac;' AND l.changed_at IS NOT NULL AND l.cur IS NOT NULL")) {
    const d = bare.get(l.reg); if (!d || lc(d.username) !== lc(l.account) || (l.spot && l.spot !== seatOfReg(l.reg, d)?.spot)) continue;
    const v = await currentValue(l.key, l.account); if (v.ok && v.value === d.password) ids.push(d.id);
    await pause();
  }
  const n = ids.length ? R.markRotated(ids) : 0;
  if (n) console.log(`[pwrotate] iDRAC 등록부 ${n}대에 ‘일괄 변경으로 바꾼 비밀번호’ 표지를 채웠습니다.`);
  return n;
}

/**
 * 스캔이 덮은 장비의 원장 값에 거부 표지를 남긴다. 원장 값이 스캔의 값과 같으면(등록부만 낡아 있었다) 남기지 않는다.
 * @param {Array<{id?:string, ip:string, username:string}>} list registerScanned 의 overwrote — 엣지 회신이면 { ip, username } 뿐이다
 * @param {Array<{username?:string, password?:string}|null>} creds 그 스캔이 쓴 계정들(대역 iDRAC · iLO)
 * @param {{agent?:string, since?:(number|((ip:string)=>number))}} [o] agent = 이 엣지의 회신이다. 그 엣지가 맡은 대상만 본다(법인마다 사설 주소가 겹친다)
 *   since = 그 스캔이 시작된 때(또는 그보다 앞선 때 · 중앙 시계). **그 뒤에 바꾼 계정에는 표지를 남기지 않는다** — 대역 값으로 로그인된 것은 바꾸기 전의 일이고, 바꾼 뒤였다면 로그인이 되지 않았다.
 * 같은 장비가 두 번 등록돼 있으면(targets.js 의 dupOf) **그 줄들의 원장을 모두** 본다 — 스캔이 덮은 줄과 회차가 원장을 적은 줄이 다를 수 있다.
 * @returns {Promise<number>} 표지를 남긴 계정 수
 */
export async function noteScanOverwrites(list, creds, { agent = '', since = 0 } = {}) {
  if (!Array.isArray(list) || !list.length || noLedger()) return 0;
  const byIp = new Map(); const groups = new Map(); const groupOf = new Map(); const byReg = new Map();
  for (const r of (await loadTargets('idrac')).rows) {
    byReg.set(r.reg, r.key);
    const g = (r.dupClash ? '' : r.dupOf) || r.key; groupOf.set(r.key, g); const l = groups.get(g); if (l) l.push(r.key); else groups.set(g, [r.key]);
    const a = agent && lc(r.exec) === `edge:${lc(agent)}` ? idracAddr(r.ip) : null; if (a && a.port === 443) { const k = byIp.get(a.addr); if (k) k.push(r.key); else byIp.set(a.addr, [r.key]); }
  }
  const sameAs = (keys) => [...new Set(keys.flatMap((k) => groups.get(groupOf.get(k)) || [k]))];
  const db = await pwDb(); let n = 0;
  for (const x of list.slice(0, 2048)) {
    const reg = `${KEY}${x?.id}`; const keys = sameAs(agent ? byIp.get(lc(x?.ip)) || [] : [byReg.get(reg) || reg]); if (!keys.length) continue;
    const sent = (creds || []).filter((c) => c?.password && lc(c.username) === lc(x.username)).map((c) => c.password); if (!sent.length) continue;
    const from = Number(typeof since === 'function' ? since(x.ip) : since) || 0;   // 0 = 모른다(견주지 않는다)
    for (const key of keys) for (const l of db.all('SELECT account, changed_at FROM ledger WHERE key = ? AND cur IS NOT NULL', key)) {
      if (lc(l.account) !== lc(x.username) || (from && l.changed_at > from)) continue;
      const v = await currentValue(key, l.account);
      if (v.ok && !sent.includes(v.value) && await markStale(null, key, l.account)) n += 1;
    }
  }
  if (n) console.warn(`[idrac-scan] 일괄 변경으로 바꾼 iDRAC ${n}대가 대역 비밀번호로 접속됐습니다 — 원장의 값은 더 이상 맞지 않아 ‘거부됨’ 으로 표시했습니다${agent ? `(엣지 ${agent})` : ''}`);
  return n;
}

/** 까닭 문구(값 없음) — 화면 · CSV 가 그대로 보인다. */
export const IDRAC_WHY = Object.freeze({
  'auth-stop': '수집기가 이 비밀번호로 접속하다 거부돼 멈춰 있습니다',
  'other-value': '수집기는 원장과 다른 비밀번호로 접속하고 있습니다',
});

/**
 * 정책 준수 현황의 iDRAC 재료.
 * @returns {Promise<{ why:(key:string, l:{account:string, changedAt:number|null}, reg?:string)=>Promise<''|'auth-stop'|'other-value'>, edgeOnly:{ total:number, corps:Array<{corp:string, corpName:string, n:number}>, waiting:number } }>}
 *   why — 원장의 값이 지금 장비에 맞지 않는다는 **증거**가 있을 때만 말한다: 원장 값 = 등록부 값인데 그 값으로 거부돼 멈춤 · 원장과 다른 등록부 값으로 바꾼 뒤에 접속됨. 등록부의 값이 다르다는 것만으로는 말하지 않는다
 *     (저장 계정 갱신을 끈 회차는 등록부에 옛 값이 남는다 — 그때 멈춘 것은 옛 값이다).
 *   edgeOnly — 법인 엣지의 등록부에만 있어 이 포탈의 변경 대상이 아닌 iDRAC. waiting = 아직 목록을 받지 못한 엣지 수(재시작 직후 등 — 그만큼 대수가 적게 보인다).
 */
export async function idracFacts({ vcenters = [] } = {}) {
  const [{ storedRefused }, { getPollerStatus }, RI, DC, CR] = await Promise.all([import('../idrac/scanAuth.js'), import('../idrac/poller.js'), import('../collector/remoteInventory.js'), import('../datacenter/store.js').catch(() => null), import('../collector/registry.js')]);
  const reg = R.loadRegistryShared().filter((d) => d && d.type !== 'ome'); const byKey = new Map(reg.map((d) => [`${KEY}${d.id}`, d]));
  const run = getPollerStatus().lastRun; const readAt = Number(run?.startedAt) || 0; const good = new Set((run?.results || []).filter((x) => !x.error && !x.authStopped && !x.eventBusy && x.type !== 'ome').map((x) => String(x.id)));
  const why = async (key, l, at = key) => {   // key = 원장의 번호 · at = 등록 번호
    const d = byKey.get(at); if (!d || !d.password || lc(d.username) !== lc(l.account)) return '';
    const refused = storedRefused(d); if (!refused && (!good.has(String(d.id)) || readAt <= l.changedAt || d.pwBy === R.PW_BY_ROTATE)) return '';
    const v = await currentValue(key, l.account); if (!v.ok) return '';
    return refused ? (v.value === d.password ? 'auth-stop' : '') : (v.value === d.password ? '' : 'other-value');
  };
  return { why, edgeOnly: edgeOnly(reg, RI, vcenters, DC, CR) };
}

function edgeOnly(reg, RI, vcenters, DC, CR) {
  const at = (h) => { const a = idracAddr(h); return a ? `${a.addr}:${a.port}` : ''; };
  const here = new Map(); for (const d of reg) { const k = at(d.host); if (k) { const l = here.get(k); if (l) l.push(lc(d.serviceTag)); else here.set(k, [lc(d.serviceTag)]); } }
  const vcName = new Map(vcenters.map((v) => [String(v.id), v.name])); let dcName = new Map(); try { dcName = new Map((DC?.listDatacenters?.() || []).map((d) => [String(d.id), String(d.name || d.id)])); } catch { /* 이름을 못 읽으면 id 로 */ }
  const corps = new Map(); let total = 0;
  for (const s of RI.dedupRemoteServers(RI.allRemoteServers())) {
    if (!s || s.type === 'ome') continue;
    // 중앙에도 등록된 장비는 이미 셌다 — 주소가 같아도 서비스 태그가 둘 다 있고 다르면 다른 장비다(법인마다 사설 주소가 겹친다)
    const tag = lc(s.serviceTag); if ((here.get(at(s.host)) || []).some((t) => !t || !tag || t === tag)) continue;
    const vc = String(s.vcenterId || ''); const dc = String(s.datacenterId || '');
    const name = vcName.get(vc) || dcName.get(dc) || dc || String(s.collectorDatacenter || '') || `엣지 ${s.collectorId}`;
    total += 1; const c = corps.get(name); if (c) c.n += 1; else corps.set(name, { corp: vcName.has(vc) ? vc : '', corpName: name, n: 1 });
  }
  let waiting = 0; try { waiting = CR.listCollectors().filter((c) => c.enabled !== false && !RI.hasCollectorServers(c.id)).length; } catch { /* 등록부를 못 읽으면 말하지 않는다 */ }
  return { total, corps: [...corps.values()].sort((a, b) => a.corpName.localeCompare(b.corpName)), waiting };
}
