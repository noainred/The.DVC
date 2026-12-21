/**
 * onefs/exec.js — OneFS 내장 메뉴의 실행부(v3.89.0). 중앙(직접 수집 장비)과 엣지(onefsOpWorker — 자기 법인 장비)가 같은 코드를 쓴다.
 *
 * 규칙(되돌리지 말 것):
 *  · 읽기는 등록 계정(조회용), 변경은 변경용 계정(device.opAccount)만 쓴다 — 변경용이 없으면 장비에 보내지 않는다(`no-write-account`).
 *    사용자 결정(2026-12-13 ④ '분리') — 조회용 계정으로 변경을 대신 시도하지 않는다.
 *  · 자동 재시도 없음 — 변경은 한 번만 보낸다(이중 실행 · 계정 잠금). 읽기는 후보 경로(버전 차이)만 차례로 시도하고, 401 이면 거기서 멈춘다.
 *  · 장비 응답 문구는 지어내지 않고 그대로 싣는다(onefs 오류 본문 → 'HTTP 404 — AEC_NOT_FOUND: …').
 *  · 응답은 상한(MAX_DATA_BYTES)까지 — 넘으면 목록을 잘라 truncated 로 밝힌다(조용히 자르지 않는다).
 */
import { apiRequest } from '../storage/collectors/isilon.js';
import { isCredReject } from '../storage/collectors/restCommon.js';
import { planRead } from './plan.js';
import { menuByKey, tabOf } from './menu.js';

export const MAX_DATA_BYTES = 3 * 1048576;
export const MAX_LIST = 2000;

/** 큰 응답 줄이기 — 탭의 목록 칸을 MAX_LIST 로, 그래도 크면 데이터를 버리고 truncated. */
export function capData(tab, data) {
  if (data === null || data === undefined) return { data: null, truncated: false };
  let truncated = false;
  let d = data;
  if (tab?.list && d && Array.isArray(d[tab.list]) && d[tab.list].length > MAX_LIST) {
    d = { ...d, [tab.list]: d[tab.list].slice(0, MAX_LIST) };
    truncated = true;
  }
  const size = JSON.stringify(d).length;
  if (size > MAX_DATA_BYTES) return { data: null, truncated: true, tooBig: size };
  return { data: d, truncated };
}

/**
 * 탭 하나 읽기. @returns {{ endpoint, data, truncated, tried:[{endpoint, error}] }} — 전부 실패면 던진다(마지막 오류 + tried).
 */
export async function runRead(device, menuKey, tabKey, opts = {}, { signal, request = apiRequest } = {}) {
  const plan = planRead(menuKey, tabKey, opts);
  const tab = tabOf(menuByKey(plan.menu), plan.tab);
  const tried = [];
  let lastErr = null;
  for (const url of plan.urls) {
    if (signal?.aborted) break;
    try {
      const r = await request(device, { method: 'GET', path: url, signal, account: 'read' });
      const c = capData(tab, r.data);
      return { endpoint: url, data: c.data, truncated: c.truncated || !!r.truncated, ...(c.tooBig ? { tooBig: c.tooBig } : {}), tried, ...(plan.path ? { path: plan.path } : {}) };
    } catch (e) {
      lastErr = e;
      tried.push({ endpoint: url, error: String(e?.message || e).slice(0, 400) });
      if (isCredReject(e)) break;                     // 계정 잠금 예방 — 다른 경로를 같은 계정으로 더 두드리지 않는다
      if (!(e?.status === 404 || e?.status === 400)) break; // 경로 차이(404 · 400)만 다음 후보로 — 연결 실패 · 5xx 는 거기서 멈춘다
    }
  }
  const e = new Error(lastErr ? String(lastErr.message || lastErr) : '요청이 시한으로 끊겼습니다.');
  e.code = lastErr && isCredReject(lastErr) ? 'auth' : (lastErr?.status ? `http-${lastErr.status}` : 'error');
  e.tried = tried;
  throw e;
}

/** 연결이 아예 안 된 전송 오류(장비에 닿지 않았다 — 보내지 않음). 그 밖의 전송 오류(시한 · 끊김)는 요청이 나갔을 수 있다. */
export const NOT_SENT_NET_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'ERR_TLS_CERT_ALTNAME_INVALID', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE']);

/**
 * 변경 1건(plan.js planChange 결과). @returns {{ status, data, truncated }}
 * v3.89.0 반증 C3: 요청을 보낸 뒤 시한 · 끊김이면 '실패' 가 아니라 **결과 모름**(code 'unknown')이다 — '실패' 로 알리면 운영자가 다시 실행해
 *   작업 시작 · 지금 실행 같은 동작이 두 번 돈다. 포탈은 다시 보내지 않는다.
 */
export async function runChange(device, plan, { signal, request = apiRequest } = {}) {
  try {
    const r = await request(device, { method: plan.method, path: plan.path, body: plan.body, headers: plan.headers, signal, account: 'write', maxBytes: 1048576 });
    return { status: r.status, data: r.data ?? null, truncated: !!r.truncated };
  } catch (e) {
    if (e?.transport && !NOT_SENT_NET_CODES.has(e.netCode)) {
      const u = new Error(`${String(e.message || e).slice(0, 600)} — 요청이 장비에 닿은 뒤 끊겼을 수 있어 반영됐는지 알 수 없습니다. 목록을 다시 읽어 확인하세요(포탈은 다시 보내지 않습니다).`);
      u.code = 'unknown';
      throw u;
    }
    throw e;
  }
}

/** 던진 오류 → 화면 봉투(비밀 없음 — 장비 문구 · 경로만). */
export function failEnvelope(e) {
  // v3.108.0 시안 ③ '거부 — 클러스터가 거절함': 장비가 HTTP 오류로 답한 변경은 'http-<상태>'(읽기 runRead 와 같은 모양) — 'error' 로 뭉치면 화면이 거부와 그 밖의 실패를 가르지 못한다.
  let code = typeof e?.code === 'string' ? e.code : (isCredReject(e) ? 'auth' : (Number.isInteger(e?.status) && e.status >= 400 && e.status <= 599 ? `http-${e.status}` : 'error'));
  if (isCredReject(e)) code = e?.account === 'write' ? 'auth-write' : 'auth';
  return { ok: false, code, ...(code === 'unknown' ? { unknown: true } : {}), reason: String(e?.message || e).slice(0, 1800), ...(Array.isArray(e?.tried) ? { tried: e.tried.slice(0, 10) } : {}), ...(e?.field ? { field: String(e.field).slice(0, 64) } : {}) };
}
