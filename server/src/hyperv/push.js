/**
 * hyperv/push.js — 엣지 → 중앙 Hyper-V 스냅샷 push(v3.133).
 *
 * 따로 도는 타이머가 없다 — **수집 주기(pollOnce)가 끝날 때마다** 한 번 보낸다. 그래서 '일부 등록만 수집된 목록' 이 올라가지 않는다
 *   (PDU·스토리지 push 가 가진 '첫 주기 전 보류' 창이 여기에는 없다 — 보류가 없으니 보류 시한도 없다).
 *   중앙은 이 엣지의 목록을 통째로 바꾼다. 위임이 0건이면 빈 목록을 보내 중앙 보관분을 비운다(등록을 뺀 법인의 유령 방지).
 *
 * 등록부를 못 읽었으면 목록을 보내지 않는다(빈 목록 = '위임 0건' 이 아니다) — 상태만 올린다(무음 금지: `_last` + 콘솔 + 중앙 상태).
 * gzip + 중앙 `BIG_JSON`(index.js) + 413 로그는 다른 장비 push 와 같은 규약이다.
 */

import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { config } from '../config.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { readCentralReply, dropSummaryOf, dropText } from '../util/centralReply.js';
import { sendStatusOnly } from '../agent/centralStatusOnly.js';
import { agentNameHeader } from '../util/agentNameHeader.js';
import { createChangeLogger } from '../util/logThrottle.js';
import { summarizeRegistryError } from '../util/registryCore.js';
import { localSnapshots } from './snapStore.js';
import { devicesForThisNode, registryLoadError } from './registry.js';

const gzipAsync = promisify(zlib.gzip);
const ROUTE = '/api/central/hyperv-data';
let _last = { at: null, ok: false, count: 0, reason: '' };
// 재진입 가드 — 주기 push 와 설정 pull 뒤 push 가 겹치면 늦게 끝난 옛 본문이 새 본문을 덮는다. 진행 중에 온 요청은 끝난 뒤 한 번 더.
let _busy = null;
let _again = false;
const _regLog = createChangeLogger({ windowMs: 60 * 60_000 });
// 등록부 로드 오류는 요약만(원문 = 손상된 자격증명 파일 조각 — 콘솔·상태는 엣지 로그로 중앙에 당겨진다).
const regWhy = (err) => summarizeRegistryError(err)?.text || '사유 미상';

export async function pushHypervNow() {
  if (_busy) { _again = true; return _busy; }
  _busy = (async () => { let r; do { _again = false; r = await pushOnce(); } while (_again); return r; })().finally(() => { _busy = null; });
  return _busy;
}

async function pushOnce() {
  if (!config.agent.centralUrl || !config.agent.centralToken) return { ok: false, reason: 'push 비활성화(CENTRAL_URL/CENTRAL_TOKEN 미설정)' };
  const regErr = registryLoadError();
  if (regErr) {
    const why = regWhy(regErr);
    if (_regLog('registry', why)) console.warn(`[hyperv-push] 엣지 Hyper-V 등록부를 읽지 못해 보내지 않았습니다(${why}) — '위임 0건' 이 아닙니다. 중앙 설정 pull 이 등록부를 다시 쓰면 풀립니다`);
    const st = await sendStatusOnly(ROUTE, { reason: 'registry-unreadable', registered: null }, { snapshots: [] });
    if (!st.ok) console.warn(`[hyperv-push] 상태 보고 실패: ${st.reason}`);
    _last = { at: Date.now(), ok: true, count: 0, withheld: true, reason: '등록부를 읽지 못해 보내지 않았습니다', registryError: why, statusSent: st.ok };
    return { ok: true, count: 0, withheld: true };
  }
  // 지금 이 엣지에 위임된 등록의 스냅샷만(설정 pull 로 빠진 등록의 잔여분을 보내지 않는다)
  const mine = new Set(devicesForThisNode().map((d) => String(d.id)));
  const snapshots = localSnapshots().filter((s) => mine.has(String(s.id)));
  try {
    const json = JSON.stringify({ agent: config.agent.name, snapshots });
    const hdrs = { 'Content-Type': 'application/json', ...agentNameHeader(config.agent.name), 'X-Central-Token': config.agent.centralToken };
    let body = json;
    try { body = await gzipAsync(json); hdrs['Content-Encoding'] = 'gzip'; } catch { body = json; }
    const res = await resilientFetch(`${config.agent.centralUrl}${ROUTE}`, { method: 'POST', headers: hdrs, body, timeoutMs: 30_000, retries: 2 });
    // 413 은 재시도 대상이 아니다 — 조용히 버리면 그 법인 Hyper-V 가 통째로 사라진다. 크기와 함께 남긴다.
    if (res.status === 413) console.warn(`[hyperv-push] 중앙이 본문 크기를 거부(413). 등록 ${snapshots.length}건 · JSON ${Math.round(json.length / 1024)}KB — 중앙의 JSON_BODY_LIMIT 을 확인하세요.`);
    // 200 이어도 중앙이 일부를 뺐을 수 있다(소유권·형식) — 응답을 읽어 말한다.
    const ds = res.ok ? dropSummaryOf(await readCentralReply(res)) : null;
    if (ds?.rejected) console.warn(`[hyperv-push] 중앙이 Hyper-V 등록 ${ds.rejected}건을 받지 않았습니다(${dropText(ds.dropped)}) — 그 등록은 중앙 화면에 나오지 않습니다`);
    _last = { at: Date.now(), ok: res.ok, count: snapshots.length, registered: mine.size, bytes: json.length,
      reason: res.ok ? (mine.size ? '' : '위임 Hyper-V 0건 — 중앙 목록을 비웠습니다') : `HTTP ${res.status}`,
      ...(ds?.rejected ? { rejected: ds.rejected, dropped: ds.dropped } : {}) };
    if (!res.ok && res.status !== 413) console.warn(`[hyperv-push] 실패: HTTP ${res.status}`);
    return { ok: res.ok, count: snapshots.length };
  } catch (e) {
    _last = { at: Date.now(), ok: false, count: 0, reason: e.message };
    console.warn(`[hyperv-push] 실패: ${e.message}`);
    return { ok: false, reason: e.message };
  }
}

export function hypervPushStatus() { return { ..._last }; }
