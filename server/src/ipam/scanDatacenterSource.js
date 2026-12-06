/**
 * ipam/scanDatacenterSource.js — 스캔 결과 데이터센터 귀속의 입력을 모은다(v2.638). 판정은 scanDatacenter.js(순수).
 *
 * 대장(ledger.js)은 30초마다 다시 만들어지고 요청마다도 불리므로, 등록부 파일(vcenters.json·collectors.json·datacenters.json)을
 * 매번 읽지 않도록 **10초** 메모한다(내용은 등록 변경 때만 바뀐다 — 스캔 설정 저장·DataCenter 할당 저장은 invalidate 로 즉시 버린다).
 * 순환을 피하려고 store.js 를 import 하지 않는다 — 스냅샷의 vCenter 목록은 호출부가 넘긴다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config, loadVcenterConfig } from '../config.js';
import { listCollectors, registryLoadError } from '../collector/registry.js';
import { listDatacenters, getDatacenterAssign, datacentersLoadError } from '../datacenter/store.js';
import { summarizeRegistryError } from '../util/registryCore.js';
import { registryLoadError as vcRegistryLoadError } from '../vcenter/registry.js';   // 반증 11e N1: vcenters.json 손상(형식 오류)도 입력 오류로
import { inRetryWindow } from '../util/jsonFileRead.js';   // 반증 11e S2: memo 시한도 공용 판정(시계가 뒤로 가면 곧바로 다시 만든다)
import { listScanAgents, scanResultAgents, scanRev, scanSettingsLoadError, LOCAL } from './scanStore.js';
import { resolveAgentDatacenters, datacenterMapSig, agentVcenterIds } from './scanDatacenter.js';

const TTL_MS = 10_000;
let _memo = null; // { at, snapKey, map, sig, inputs, tok }

/*
 * v2.639(감사 I2): TTL(10초)이 지나도 **입력이 그대로면 다시 만들지 않는다.** 예전에는 10초마다 vcenters.json(복호 포함)·
 *   collectors.json(복호)·datacenters.json 을 다시 읽고 스캔 결과 전체(최대 262,144개)를 **정렬**해 에이전트 집합을 모았다 —
 *   대장이 30초마다·요청마다 부르므로 그 비용이 상시였다(실측은 test/ipamStore2639.test.js 머리말과 보고서에).
 *   입력 토큰 = 등록부 파일 3개 + 스캔 설정 파일의 (mtime,size) + 스캔 결과 리비전(scanRev — 새 IP·에이전트 변경은 전부 리비전을
 *   올린다: mergeScanResults 의 `!prev`·`prev.agent !== agent` 가 changed 를 세운다). 토큰이 같으면 `at` 만 앞당긴다.
 *   ⚠ vcenter/registry·collector/registry 에는 리비전이 없어 파일 stat 으로 본다(datacenter/store 가 이미 같은 방식이다).
 *   invalidateScanDatacenters() 는 그대로 즉시 버린다(스캔 설정·DataCenter 할당 저장 직후).
 */
const _statTok = (file) => { try { const st = fs.statSync(file); return `${st.mtimeMs}:${st.size}`; } catch { return ''; } };
const CFG_FILES = ['collectors.json', 'datacenters.json', 'ipam-scan.json'].map((n) => path.join(config.configDir, n));
let _vcFile = null; // loadVcenterConfig 가 마지막으로 읽은 파일(후보 경로 중 하나) — 없으면 CONFIG_DIR/vcenters.json
/*
 * 화면 반증 11c S11c-1(재현 — 파일이 그대로인 읽기 오류 · EACCES 흉내): 스캔 설정을 읽지 못한 동안(scanStore 가 빈 설정을 돌려준다) 만든 판정이 이 memo 에 남았다 —
 *   회복해도 파일 mtime · size 가 그대로라 토큰이 같아, 수동 데이터센터를 정한 에이전트의 귀속이 표지 없이 '없음' 으로 입력이 바뀔 때까지(1시간 뒤에도) 남았다.
 *   토큰에 스캔 설정의 **읽기 오류 비트**를 넣는다(못 읽음 → 읽음이면 토큰이 바뀌어 다시 만든다). 비트를 읽는 scanSettingsLoadError 는 적재를 먼저 한다(정상이면 stat 캐시).
 */
const cfgReadBit = () => { try { return scanSettingsLoadError()?.readError ? 1 : 0; } catch { return 1; } };
function inputsToken() {
  const vcFile = _vcFile || path.join(config.configDir, 'vcenters.json');
  return `${_statTok(vcFile)}|${CFG_FILES.map(_statTok).join('|')}|n${scanRev()}|e${cfgReadBit()}`;
}

/** 등록부 입력(스냅샷 제외). 읽기 실패는 그 입력만 빈 값이고 사유를 싣는다. v2.639: 바깥 호출부 0건 — 내부 함수. */
function scanDatacenterInputs() {
  const errors = {};
  const safe = (k, fn, def) => { try { return fn(); } catch (e) { errors[k] = String(e?.message || e).slice(0, 200); return def; } };
  // 화면 반증 11d S11d-2(재현): 등록부 셋도 읽기 오류에 던지지 않는다(vCenter 는 마지막 원문 + readError · 수집 서버 · DataCenter 는 빈 값/표지) — 못 읽음을 입력 오류로 싣는다.
  //   입력 오류가 하나라도 있는 판은 아래 currentScanDatacenters 가 토큰으로 연장하지 않는다(파일 stat 이 그대로인 회복을 놓치지 않게).
  const vcenters = safe('vcenters', () => {
    const r = loadVcenterConfig(); if (r?.file) _vcFile = r.file;
    if (r?.readError) errors.vcenters = `vCenter 등록부를 읽지 못했습니다(${String(r.readError).slice(0, 32)})${r.file ? ' — 마지막으로 읽은 목록으로 판정' : ''}`;
    return r.vcenters || [];
  }, []);
  // 반증 11e N1(재현): loadVcenterConfig 는 손상(형식 오류)에 콘솔만 찍고 빈 목록을 낸다(readError 없음) — 등록부의 공용 판정으로 손상 · 손상 보존본만 남음도 싣는다.
  if (!errors.vcenters) { const le = safe('vcenters', () => vcRegistryLoadError(), null); if (le) errors.vcenters = String(summarizeRegistryError(le)?.label || 'vCenter 등록부를 읽지 못했습니다').slice(0, 200); }
  const collectors = safe('collectors', () => listCollectors(), []);
  if (!errors.collectors) { const le = safe('collectors', () => registryLoadError({ skipLoad: true }), null); if (le) errors.collectors = String(summarizeRegistryError(le)?.label || '수집 서버 등록부를 읽지 못했습니다').slice(0, 200); }
  const datacenters = safe('datacenters', () => listDatacenters(), []);
  if (!errors.datacenters) { const le = safe('datacenters', () => datacentersLoadError(), null); if (le) errors.datacenters = String(le.reason || 'DataCenter(법인) 목록을 읽지 못했습니다').slice(0, 200); }
  const assign = safe('assign', () => getDatacenterAssign(), {});
  const agentsCfg = safe('scanSettings', () => listScanAgents(), []);
  // 화면 반증 11c S11c-1: listScanAgents 는 읽기 오류에도 던지지 않고 빈 목록을 낸다 — 못 읽음을 입력 오류로 싣는다(중앙 IP 관리 화면 inputErrors).
  if (!errors.scanSettings) { const le = safe('scanSettings', () => scanSettingsLoadError(), null); if (le?.readError) errors.scanSettings = String(le.reason || '스캔 설정 파일을 읽지 못했습니다').slice(0, 200); }
  const settings = {};
  for (const a of agentsCfg) settings[a.name] = { datacenterId: a.datacenterId || '' };
  return { vcenters, collectors, datacenters, assign, settings, errors };
}

/** 스캔 결과에 나오는 에이전트 이름 집합 — scanStore 가 적재 시점에 유지하는 목록(O(에이전트 수)). 예전 scanResultList 는 26만 개를 IP 순으로 정렬했다. */
function resultAgents(into) {
  try { for (const a of scanResultAgents()) if (a) into.add(a); } catch { /* 결과 목록 실패는 설정 에이전트만 판정 */ }
  return into;
}

/**
 * 지금의 에이전트 → 데이터센터 판정. `snapVcenters` 는 스냅샷의 vcenters(엣지가 올린 vCenter 의 collectedBy 판정용).
 * 결과를 판정할 에이전트 = 스캔 설정이 있는 에이전트 + 스캔 결과에 나오는 에이전트 + 이 포탈.
 */
export function currentScanDatacenters(snapVcenters = [], { now = Date.now() } = {}) {
  const snapKey = (Array.isArray(snapVcenters) ? snapVcenters : []).map((v) => `${v?.id}:${v?.collectedBy || ''}:${v?.collectSource || ''}`).join('|');
  if (_memo && _memo.snapKey === snapKey) {
    // 반증 11e S2(재현): 한쪽 비교(now - at < TTL)는 시계가 뒤로 가면 그 차만큼 참이라 오류 판(degraded)을 다시 만들지 않았다 — 아래 회복 장치가 꺼졌다.
    if (inRetryWindow(now, _memo.at + TTL_MS, TTL_MS)) return _memo;
    // 화면 반증 11d S11d-2: 입력 하나라도 못 읽은 채 만든 판(degraded)은 토큰이 같아도 연장하지 않는다 — TTL 마다 다시 만든다.
    //   토큰(파일 stat)은 '파일이 바뀌었나' 만 답한다. 권한 복구 · 일시 EIO 처럼 파일이 그대로인 회복은 stat 이 같다(11c 의 비트는 스캔 설정 하나만 덮었다).
    const degraded = Object.keys(_memo.inputs?.errors || {}).length > 0;
    const tok = inputsToken();
    if (!degraded && tok === _memo.tok) { _memo.at = now; return _memo; } // 입력 그대로 — stat 4회 + 리비전 비교만
  }
  const tok = inputsToken(); // 읽기 **전에** 찍는다 — 읽는 도중 바뀐 파일은 다음 호출이 토큰 불일치로 다시 읽게
  const inputs = scanDatacenterInputs();
  const agents = resultAgents(new Set([LOCAL, ...Object.keys(inputs.settings)]));
  const map = resolveAgentDatacenters({ ...inputs, agents: [...agents], snapVcenters });
  _memo = { at: now, snapKey, map, sig: datacenterMapSig(map), inputs, tok };
  return _memo;
}

/** 한 에이전트의 판정 — 아직 설정·결과가 없는 이름(화면에서 새로 입력한 에이전트)도 그 자리에서 판정한다. */
export function scanDatacenterOf(agent, snapVcenters = []) {
  const m = currentScanDatacenters(snapVcenters);
  const key = String(agent || LOCAL).toLowerCase();
  if (m.map.has(key)) return m.map.get(key);
  return resolveAgentDatacenters({ ...m.inputs, agents: [String(agent || LOCAL)], snapVcenters }).get(key) || null;
}

/**
 * 에이전트 → 그 에이전트가 수집하는 vCenter(법인) 집합 — IP 스캔 데이터센터 귀속과 같은 판정. 입력을 못 읽으면 null.
 * v2.996: routes/admin/bmOsSuggest.js 에서 옮겼다 — 물리서버 폴더 엣지 묶음(routes/api/bmFolders.js)도 쓰는데, 라우트끼리 서로 import 하면
 *   import 순환(SCC)이 생긴다(archCheck2614 ⑤-b 상한). 판정은 도메인 모듈 하나에 둔다.
 */
export function corpsOfFactory(snap) {
  let inputs = null;
  try { inputs = currentScanDatacenters(snap?.vcenters).inputs; } catch { inputs = null; }
  if (!inputs) return null;
  return (ag) => new Set(agentVcenterIds(ag || '', { vcenters: inputs.vcenters, snapVcenters: snap?.vcenters, collectors: inputs.collectors }));
}

/** 스캔 설정·DataCenter 할당을 바꾼 뒤 부른다(다음 판정이 새 값을 읽게). */
export function invalidateScanDatacenters() { _memo = null; }
