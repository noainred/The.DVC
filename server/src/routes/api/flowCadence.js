/**
 * routes/api/flowCadence.js — 중앙 설정이 정하는 경로 주기를 데이터 흐름 판정(`dataflow/cadence.js`)에 넘긴다.
 *
 * 돌려주는 함수의 약속(cadence.js periodFor): **수** = 그 주기(ms) · **null** = 지금은 정기가 아니다(기능이 꺼짐 → 판정 안 함) · **undefined** = 모른다(기본 주기).
 *  ⚠ 설정 파일을 못 읽은 것은 '꺼짐' 도 '기본 주기' 도 아니다 — 로더들은 그때 기본값(대개 꺼짐 · 5분)을 돌려주므로 그대로 쓰면 판정이 조용히 사라지거나, 2시간으로
 *    늘려 둔 경로가 전 엣지에서 거짓 '낡음' 이 된다(v3.138.0 반증 — 재현). 이 프로세스가 마지막으로 읽은 값으로 판정하고, 한 번도 못 읽었으면 undefined(기본 주기)로 두되
 *    그 사실을 `unread()` 로 밝힌다(라우트가 응답의 sourceErrors 에 싣는다).
 *  ⚠ 응답 한 번에 같은 설정을 연결마다 다시 읽지 않는다 — 함수를 만들 때마다(= 조립 한 번) 값을 기억한다.
 * 장비 · 엣지 왕복 0(중앙 설정 파일 · 캐시만 읽는다).
 */
import { config, loadVcenterConfig } from '../../config.js';
import { loadLinkCheckSettings, linkCheckSettingsLoadError } from '../../linkcheck/settings.js';
import { loadSvcStatusSettings, svcStatusSettingsLoadError } from '../../svcstatus/settings.js';
import { intervalsForEdge, pduIntervalsLoadError } from '../../pdu/intervals.js';
import { intervalsForAgent, storageIntervalsLoadError } from '../../storage/intervals.js';
import { loadPerfSettings, perfSettingsLoadError } from '../../sanswitch/perfSettings.js';
import { loadVmSeriesSettings, vmSeriesSettingsLoadError } from '../../vmseries/settings.js';
import { load as loadCurUserSettings, curUserSettingsLoadError } from '../../curuser/settings.js';
import { settingsForAgent, partFaultSettingsLoadError } from '../../partfault/settings.js';
import { loadFlowSettings, flowSettingsLoadError } from '../../cvp/flow/settings.js';
import { STATUS_EVERY_MS } from '../../cvp/flow/worker.js';
import { vcenterSelected } from '../../vmseries/scope.js';
import { edgeVcenterSets } from '../central.js';

const ms = (v) => { const n = typeof v === 'number' ? v : NaN; return Number.isFinite(n) && n > 0 ? n : undefined; };
/**
 * 엣지별 설정을 찾을 이름 — **기록에 온 이름**(엣지가 인증한 그 이름)이 먼저다. 중앙이 설정을 내려줄 때 쓰는 이름이 그것이다(`routes/central/*` 의 agent).
 *   수집 서버의 id · 표시 이름과 엣지 이름이 다르면(id 로 찾으면) 저장된 엣지별 값을 못 찾아, 30분 주기로 바꾼 엣지가 '낡음' · 꺼 둔 엣지도 '낡음' 이 됐다(5축 점검).
 *   이름이 없는 입력(거부 기록만 있음)은 등록된 엣지면 id, 기록에만 있는 엣지면 그 이름.
 */
const nameOf = (edge, agent) => String(agent || (edge?.registered === false ? edge?.name : edge?.id) || '');
/**
 * 대상 범위로 켜고 끄는 기능 — 이 엣지가 맡은 vCenter 가 **하나도** 대상이 아니면 보내지 않는다(null = 판정 안 함).
 * 맡은 vCenter 를 모르면(빈 집합 — 인벤토리를 아직 못 받음) 범위를 알 수 없으므로 주기대로 판정한다.
 */
const scoped = (mine, periodMs, selected) => (mine.size && ![...mine].some(selected) ? null : periodMs);

const NONE = new Set();

const RESOLVERS = {
  'collector.pull': () => { const v = config.collector.pullIntervalMs; return v === 0 ? null : ms(v); },   // 0 = 주기 당김 끔
  linkCheck: () => ms(loadLinkCheckSettings().intervalMs),
  svcStatus: () => ms(loadSvcStatusSettings().intervalMs),
  'pdu.push': () => ms(intervalsForEdge()?.pushMs),
  'pdu.configPull': () => ms(intervalsForEdge()?.configPullMs),
  'sanswitch.perf': () => ms(loadPerfSettings().intervalMs),
  // 켜지면 5분 · 꺼지면 1시간(기본 선언)마다 상태를 보낸다 — 꺼져 있어도 정기다
  'cvp.flow': () => (loadFlowSettings().enabled ? STATUS_EVERY_MS : undefined),
};
const PER_EDGE = {
  vmseries: (name, mineOf, once) => {
    const s = once('vmseries', loadVmSeriesSettings);
    return s.enabled ? scoped(mineOf(name), ms(Number(s.intervalMin) * 60_000), (id) => vcenterSelected(s, id)) : null;
  },
  curuser: (name, mineOf, once) => {
    const s = once('curuser', loadCurUserSettings);
    return s.enabled ? scoped(mineOf(name), ms(s.intervalMs), (id) => { const c = s.vcenters?.[id]; return c?.enabled === true && (c.folders || []).length > 0; }) : null;
  },
  'storage.push': (name) => ms(intervalsForAgent(name)?.pushMs),
  'storage.configPull': (name) => ms(intervalsForAgent(name)?.configPullMs),
  partFault: (name) => (settingsForAgent(name).enabled ? undefined : null),
};
/** 설정 파일마다 — 담긴 주기 열쇠 · 못 읽었는지 묻는 함수 · 화면이 부르는 이름. */
const FILES = [
  { keys: ['linkCheck'], err: linkCheckSettingsLoadError, name: '통신 점검' },
  { keys: ['svcStatus'], err: svcStatusSettingsLoadError, name: '포탈 서비스 상태' },
  { keys: ['pdu.push', 'pdu.configPull'], err: pduIntervalsLoadError, name: 'PDU 수집 주기' },
  { keys: ['storage.push', 'storage.configPull'], err: storageIntervalsLoadError, name: '스토리지 수집 주기' },
  { keys: ['sanswitch.perf'], err: perfSettingsLoadError, name: 'SAN 스위치 사용량' },
  { keys: ['cvp.flow'], err: flowSettingsLoadError, name: '네트워크 흐름 수집' },
  { keys: ['vmseries'], err: vmSeriesSettingsLoadError, name: '실시간 스파이크' },
  { keys: ['curuser'], err: curUserSettingsLoadError, name: '현재 사용자' },
  { keys: ['partFault'], err: partFaultSettingsLoadError, name: '파트 장애' },
];
const fileOf = new Map(FILES.flatMap((f) => f.keys.map((k) => [k, f])));
/** 마지막으로 읽은 주기(설정 · 엣지마다) — 설정을 못 읽는 동안 쓴다. 엣지 이름이 바뀌며 쌓이지 않게 상한을 둔다. */
const lastRead = new Map();
const LAST_MAX = 5000;
export const _resetFlowCadenceForTest = () => lastRead.clear();
export const _cadenceFilesForTest = FILES;

/** 조립 한 번 동안 쓸 주기 조회 함수. 던지지 않는다(설정 하나를 못 읽어도 지도는 그려진다). */
export function makeSettingPeriods() {
  const memo = new Map();
  // 엣지마다 묻는 설정도 파일은 조립 한 번에 한 번만 읽는다 — 엣지 수(이름 상한 500)만큼 되풀이해 읽으면 큰 설정 파일이 이벤트 루프를 붙잡는다(5축 점검).
  const files = new Map();
  const once = (k, read) => { if (!files.has(k)) files.set(k, read()); return files.get(k); };
  // vCenter 등록부를 못 읽었고 읽어 둔 것도 없으면 맡은 vCenter 를 알 수 없다 — 캐시에 남은 일부만 보고 '대상 아님' 이라 하지 않는다.
  const owners = () => { const c = loadVcenterConfig(); return c.readError && !c.file ? new Map() : edgeVcenterSets(); };
  const mineOf = (name) => once('owners', owners).get(name.trim().toLowerCase()) || NONE;
  const unread = new Set(); // 못 읽었고 마지막 값도 없어 기본 주기로 판정한 설정
  const failed = (f) => !!f && once(f, () => { try { return !!f.err(); } catch { return true; } });
  const periodOf = (setting, edge, agent = '') => {
    const per = Object.hasOwn(PER_EDGE, setting) ? PER_EDGE[setting] : null;
    const name = per ? nameOf(edge, agent) : '';
    const k = per ? `${setting}\u0001${name}` : setting;
    if (memo.has(k)) return memo.get(k);
    const file = fileOf.get(setting);
    let v;
    if (failed(file)) {
      if (lastRead.has(k)) v = lastRead.get(k); else unread.add(file.name);
    } else {
      try { v = per ? per(name, mineOf, once) : (Object.hasOwn(RESOLVERS, setting) ? RESOLVERS[setting]() : undefined); } catch { v = undefined; }
      if (file) { if (lastRead.size >= LAST_MAX) lastRead.clear(); lastRead.set(k, v); }
    }
    memo.set(k, v);
    return v;
  };
  /** 못 읽어 기본 주기로 판정한 설정 이름들 — 판정을 마친 뒤에 묻는다. */
  periodOf.unread = () => [...unread];
  return periodOf;
}

/** 못 읽은 설정을 응답의 sourceErrors 에 싣는다(판정을 마친 뒤 · 데모 계정은 settingPeriod 가 없다). */
export function pushCadenceErrors(settingPeriod, sourceErrors) {
  const names = settingPeriod?.unread?.() || [];
  if (names.length) sourceErrors.push({ source: '주기 설정', code: 'settings-unreadable', error: `${names.join(' · ')} 설정을 읽지 못해 기본 주기로 낡음을 판정했습니다. 주기를 늘려 둔 곳은 정상이어도 ‘낡음’ 으로 보일 수 있습니다.` });
}

/** 이 모듈이 아는 설정 열쇠 — 선언표(`cadence.js` 의 `setting`)와 맞는지 시험이 대조한다. */
export const CADENCE_SETTINGS = Object.freeze([...Object.keys(RESOLVERS), ...Object.keys(PER_EDGE)]);
