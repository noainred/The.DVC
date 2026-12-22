/**
 * onefs/demo.js — 데모(mock) 장비의 OneFS 메뉴 합성 응답(v3.89.0).
 *
 * mock 모드 + 데모 장비(`mock-` id — storage/poller.js useDemoSynth) 일 때만 쓴다. 장비 · 엣지에 닿지 않는다.
 * 값은 카탈로그(menu.js)의 열 정의에서 만든 결정적 예시이고, 변경 작업은 이 프로세스 메모리에만 반영한다(재시작하면 처음 값으로 돌아간다).
 * 화면은 응답의 `synthesized:true` 로 '데모 — 장비에 보내지 않음' 을 밝힌다.
 */
import { menuByKey, tabOf, MENUS } from './menu.js';
import { planRead } from './plan.js';
import { demoFixture } from './demoData.js';
import { localSnapshots } from '../storage/store.js';
import { healthWord } from '../storage/healthWord.js';

const _store = new Map();   // `${deviceId}|${menu}|${tab}` → data
const BASE_T = 1765584000;  // 2025-12-13 00:00 UTC(epoch 초) — 결정적 예시

function sample(f, i) {
  const last = f.split('.').pop();
  if (f === '@lnn' || last === 'lnn') return (i % 4) + 1;
  if (last === 'id' || last === 'zone_id') return i + 1;
  if (last === 'baynum' || last === 'lnum') return i + 1;
  if (/^(enabled|browsable|enforced|read_only|system|ignore|access_based_enumeration|hard_exceeded)$/.test(last)) return i % 3 !== 2;
  if (/(time|created|expires|not_after|start|end|last_success|time_noticed)$/.test(last)) return BASE_T - i * 86400;
  if (/(size|used|total|hard|soft|advisory|fslogical|logical|ram|bytes)$/.test(last)) return (i + 1) * 3 * 1024 ** 4;
  if (last === 'path' || last === 'source_root_path' || last === 'target_path' || last === 'home_directory') return `/ifs/data/demo${i + 1}`;
  if (last === 'paths') return [`/ifs/data/demo${i + 1}`];
  if (last === 'clients' || last === 'root_clients' || last === 'read_only_clients') return i ? [`10.10.${i}.0/24`] : [];
  if (last === 'status' || last === 'state' || last === 'ui_state') return ['HEALTHY', 'OK', 'running', 'L3'][i % 4];
  if (last === 'severity') return ['critical', 'warning', 'warning', 'information'][i % 4];
  if (last === 'type') return ['directory', 'user', 'group'][i % 3];
  if (last === 'name' || last === 'computer' || last === 'user') return `demo-${last}-${i + 1}`;
  if (last === 'permissions') return [{ permission: 'full', permission_type: 'allow', trustee: { name: 'Everyone', type: 'wellknown' } }];
  if (last === 'members') return [{ name: `demo-user-${i + 1}`, type: 'user' }];
  if (last === 'ranges') return [{ low: `10.20.${i}.10`, high: `10.20.${i}.20` }];
  if (last === 'ifaces') return [{ iface: 'ext-1', lnn: i + 1 }];
  return `데모 값 ${i + 1}`;
}
function setDeep(obj, dotted, value) {
  const ks = dotted.split('.');
  let o = obj;
  for (let i = 0; i < ks.length - 1; i++) { if (!o[ks[i]] || typeof o[ks[i]] !== 'object') o[ks[i]] = {}; o = o[ks[i]]; }
  o[ks[ks.length - 1]] = value;
}

/** 같은 장비의 데모 스토리지 스냅샷(노드 수 · 장애 노드 · 미해결 알림) — 화면 사이 수치가 어긋나지 않게(v3.108.0). */
function demoCtx(deviceId, zone) {
  let snap = null;
  try { snap = localSnapshots().find((x) => x && x.deviceId === deviceId) || null; } catch { snap = null; }
  const list = Array.isArray(snap?.nodes?.list) ? snap.nodes.list : [];
  return {
    name: snap?.name || String(deviceId).replace(/^mock-/, '').toUpperCase(),
    nodes: Number.isInteger(snap?.nodes?.count) && snap.nodes.count > 0 ? snap.nodes.count : 4,
    badIds: new Set(list.filter((n) => healthWord(n.health) === 'bad').map((n) => Number(n.id))),
    alerts: Number.isInteger(snap?.alerts?.unresolved) ? snap.alerts.unresolved : null,
    now: Math.floor(Date.now() / 3600_000) * 3600,
    zone: zone || 'System',
  };
}

function initial(menu, tab, path, ctx) {
  if (ctx && !tab.ask) {
    const fx = demoFixture(menu.key, tab.key, ctx);
    if (fx !== undefined) return fx;
  }
  if (tab.ask === 'path') {
    const p = path || '/ifs';
    if (tab.list) return { children: ['data', 'home', 'archive'].map((n, i) => ({ name: n, type: i === 2 ? 'object' : 'container', size: (i + 1) * 4096, owner: 'root', group: 'wheel', mode: '0755', last_modified: 'Sat, 13 Dec 2025 01:00:00 GMT' })), path: p };
    return { owner: { name: 'root', type: 'user' }, group: { name: 'wheel', type: 'group' }, mode: '0755', authoritative: 'mode', acl: [] };
  }
  if (tab.list) {
    const rows = [];
    for (let i = 0; i < 4; i++) {
      const r = {};
      for (const c of tab.columns || [{ f: 'id' }, { f: 'name' }]) if (!c.f.startsWith('@')) setDeep(r, c.f, sample(c.f, i));
      if (r.id === undefined) r.id = i + 1;
      if (tab.id && r[tab.id] === undefined) r[tab.id] = sample(tab.id, i);
      rows.push(r);
    }
    if (tab.flatten) return { [tab.list]: [1, 2].map((lnn) => ({ lnn, [tab.flatten]: rows.map((r, i) => ({ ...r, baynum: i + 1 })) })) };
    return { [tab.list]: rows, total: rows.length };
  }
  if (menu.key === 'overview' && tab.key === 'statfs') return { f_blocks: 2.1e11, f_bfree: 6.7e10, f_bsize: 8192 };
  return { settings: { enabled: true, service: true, description: `데모 ${menu.label} · ${tab.label}`, max_connections: 1000, log_level: 'info' } };
}

/** 데모 읽기 — exec.runRead 와 같은 모양. */
export function demoRead(deviceId, menuKey, tabKey, { path, zone } = {}) {
  const menu = menuByKey(menuKey);
  const tab = tabOf(menu, tabKey);
  const z = tab?.zone ? (zone || 'System') : '';
  const k = `${deviceId}|${menuKey}|${tabKey}|${tab?.ask ? path || '/ifs' : ''}|${z}`;
  if (!_store.has(k)) _store.set(k, initial(menu, tab, path, demoCtx(deviceId, z)));
  const plan = planRead(menuKey, tabKey, { path, zone });   // 화면이 보는 경로는 채운 실제 모양(틀 '{path}' 를 그대로 보이지 않게)
  return { endpoint: plan.urls[0], ...(plan.path ? { path: plan.path } : {}), data: JSON.parse(JSON.stringify(_store.get(k))), truncated: false, tried: [], synthesized: true };
}

/** 데모 변경 — 메모리 사본에만 반영한다(장비 · 엣지에 보내지 않는다). */
export function demoChange(deviceId, plan, { row, zone } = {}) {
  const menu = menuByKey(plan.menu);
  const a = menu.actions.find((x) => x.key === plan.action);
  const tab = tabOf(menu, a.tab);
  const z = tab.zone ? (zone || 'System') : '';
  const k = `${deviceId}|${menu.key}|${tab.key}|${tab.ask ? row?.['@path'] || '/ifs' : ''}|${z}`;
  if (!_store.has(k)) _store.set(k, initial(menu, tab, row?.['@path'], demoCtx(deviceId, z)));
  const data = _store.get(k);
  // 비밀 칸(비밀번호 · 키)은 메모리 사본에도 넣지 않는다 — 넣으면 다음 읽기 응답에 그대로 실린다
  const body = plan.body && typeof plan.body === 'object' ? { ...plan.body } : null;
  for (const sk of plan.secretKeys || []) if (body) delete body[sk];
  plan = { ...plan, body };
  const idKey = tab.id || 'id';
  const list = tab.list ? data[tab.list] : null;
  if (list && !tab.flatten) {
    const at = row ? list.findIndex((r) => String(r[idKey]) === String(row[idKey])) : -1;
    if (plan.kind === 'create' && plan.body) {
      // v3.108.0: 같은 이름 · id 가 이미 있으면 실제 클러스터처럼 거절한다(시안 ③ '거부 — 같은 이름의 공유가 이미 있음') — 예전 데모는 조용히 한 줄 더 넣었다
      const nid = plan.body[idKey] ?? plan.body.name;
      if (nid !== undefined && list.some((r) => String(r[idKey] ?? r.name) === String(nid))) {
        const e = new Error(`데모 — 같은 이름(${String(nid).slice(0, 80)})이 이미 있습니다. 실제 장비라면 클러스터가 이 요청을 거절합니다.`);
        e.status = 409;
        throw e;
      }
    }
    if (plan.kind === 'create' && plan.body) list.push({ [idKey]: plan.body[idKey] ?? plan.body.name ?? list.length + 1, ...plan.body, ...(zone ? { zone } : {}) });
    else if (plan.kind === 'delete' && at >= 0) list.splice(at, 1);
    else if ((plan.kind === 'edit' || plan.kind === 'command') && at >= 0 && plan.body) Object.assign(list[at], plan.body);
  } else if (!tab.list && plan.kind === 'settings' && plan.body) {
    Object.assign(data.settings || data, plan.body);
  }
  return { status: plan.kind === 'create' ? 201 : 204, data: null, truncated: false, synthesized: true };
}

export function _resetDemoForTest() { _store.clear(); }
export const _DEMO_MENU_COUNT = MENUS.length;
