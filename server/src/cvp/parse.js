/**
 * cvp/parse.js — Arista CloudVision(CVP) 응답 파서(순수 함수, v2.608).
 *
 * ⚠⚠ 정직 기록 — **실장비 CVP 응답을 본 적이 없다.** 경로·필드명은 공개 문서·관용 형태에서 추정했다(docs/CVP.md).
 *   그래서 파서는 형식에 관용적이다:
 *     · Resource API 스트림 — 줄마다 `{"result":{"value":{...}}}`(NDJSON) · JSON 배열 · 이어 붙인 JSON 객체
 *     · Telemetry REST — `{"notifications":[{"path":"…","updates":{"k":{"key":"k","value":…}}}]}`
 *     · 평범한 JSON 배열/맵
 *   **못 읽으면 null 이다 — 0 을 지어내지 않는다**(CLAUDE.md '못 읽은 값은 null'). 빈 배열(= 읽었고 0개)과 구분한다.
 *
 * 상태 판정: 부품은 partfault 와 같은 다섯 이름(ok/warn/fault/unknown/absent). 상태 단어는 storage/healthWord.js 하나.
 */
import { healthWord } from '../storage/healthWord.js';
import { rxLimitsOf } from './opticstrend.js';   // v3.47 수정 검토 V6 — Rx 낮은 쪽 기준은 추세 · 링크 품질과 같은 함수
import { numOrNull } from '../util/numOrNull.js';
import { capStr } from '../util/capStr.js';
import { pushAll } from '../util/pushAll.js';   // v2.924(반증 L-4)

export const DEVICE_MAX = 2000;
export const PORT_MAX = 1024;
export const PEER_MAX = 512;
export const PART_MAX = 512;
/** v2.612 SEC2612-01: 개체 하나에 합칠 필드 수 상한(넘친 개수는 entitiesOf().droppedFields). */
export const ENTITY_FIELD_MAX = 400;
const STR = 256;

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (v, n = STR) => capStr(v, n);

/**
 * 텍스트 → JSON 값 목록. 한 덩어리 JSON(배열이면 원소를 펼친다) → 실패하면 줄 단위(NDJSON) → 실패하면
 * 이어 붙인 객체(`}{`)를 중괄호 깊이로 나눈다. 못 읽은 조각 수를 돌려준다(조용히 버리지 않는다).
 * @returns {{ values: any[], bad: number }}
 */
export function splitJsonStream(text) {
  const t = typeof text === 'string' ? text.trim() : '';
  if (!t) return { values: [], bad: 0 };
  try {
    const v = JSON.parse(t);
    return { values: Array.isArray(v) ? v : [v], bad: 0 };
  } catch { /* 스트림 형태 */ }
  const values = []; let bad = 0;
  // 중괄호 깊이로 최상위 객체를 자른다(문자열 안의 괄호·이스케이프는 건너뛴다). 선형 — 정규식 없음.
  let depth = 0; let start = -1; let inStr = false; let esc = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === '{' || c === '[') { if (depth === 0) start = i; depth++; continue; }
    if (c === '}' || c === ']') {
      depth--;
      if (depth === 0 && start >= 0) {
        try { values.push(JSON.parse(t.slice(start, i + 1))); } catch { bad++; }
        start = -1;
      }
      if (depth < 0) { depth = 0; bad++; }
    }
  }
  if (depth !== 0) bad++;
  return { values, bad };
}

/** `{Name,Value}`·`{value:…}`·`{key,value}` 로 감싼 값을 벗긴다(깊이 4). */
export function unwrap(v, depth = 0) {
  if (!isObj(v) || depth > 4) return v;
  if (Object.hasOwn(v, 'Name') && typeof v.Name === 'string') return v.Name;
  const keys = Object.keys(v);
  if (keys.length === 1 && Object.hasOwn(v, 'value')) return unwrap(v.value, depth + 1);
  if (keys.length === 2 && Object.hasOwn(v, 'key') && Object.hasOwn(v, 'value')) return unwrap(v.value, depth + 1);
  if (keys.length === 1 && Object.hasOwn(v, 'Value')) return unwrap(v.Value, depth + 1);
  // v2.642: 실장비 CVP 2023.1.1 텔레메트리 REST 는 값을 형식 표지로 감싼다 — `{"int":4056276992}`·`{"float":…}`·`{"bool":…}`.
  //   벗기지 않으면 meminfo 의 모든 값이 '.int' 필드가 되어 memTotal 을 못 찾았다(사용자 캡처로 확인).
  if (keys.length === 1 && TYPED_KEYS.has(keys[0]) && !isObj(v[keys[0]])) return v[keys[0]];
  return v;
}
const TYPED_KEYS = new Set(['int', 'uint', 'float', 'double', 'bool', 'str', 'string']);

/**
 * v2.642: 텔레메트리 포인터 → 경로 조각 배열(없으면 null). 실장비 CVP 2023.1.1 은 `{"ptr":["Sysdb","interface",…,"Ethernet1"]}`
 *   (**배열**)을 준다(사용자 캡처로 확인). v2.641 은 `{"_ptr":"/…"}`(문자열)만 알아서 포인터를 한 번도 따라가지 못했다 — 그래서
 *   포트·BGP·CPU 가 전부 '형식을 읽지 못했습니다' 였다. 문자열 형태도 계속 받는다.
 */
export function ptrSegs(val) {
  if (!isObj(val)) return null;
  if (Array.isArray(val.ptr) && val.ptr.length && val.ptr.every((x) => typeof x === 'string' || typeof x === 'number')) return val.ptr.map((x) => String(x));
  const sp = typeof val._ptr === 'string' ? val._ptr : typeof val.ptr === 'string' ? val.ptr : null;
  if (sp) { const segs = sp.split('/').filter(Boolean); return segs.length ? segs : null; }
  return null;
}

/** v2.642: update 의 키 → 문자열. 키가 객체(`{"key":{"int":1}}`)면 첫 스칼라를 쓴다(예전에는 update 맵 키로 떨어졌다). */
export function updKey(u, k) {
  if (!isObj(u)) return k;
  if (typeof u.key === 'string' || typeof u.key === 'number') return String(u.key);
  if (isObj(u.key)) {
    const f = flatten(u.key);
    const first = Object.values(f).find((x) => (typeof x === 'string' && x) || typeof x === 'number');
    if (first != null) return String(first);
  }
  return k;
}

/** 같은 경로의 notification 을 시각 순으로(나중 값이 앞 값을 덮게). 시각은 ns 문자열이라 길이·사전순으로 비교한다. */
function byTimestamp(list) {
  const t = (n) => { const x = isObj(n) ? n.timestamp : null; return typeof x === 'string' ? x : typeof x === 'number' ? String(x) : ''; };
  return [...list].sort((a, b) => { const x = t(a), y = t(b); return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0); });
}

/** 중첩 객체를 `a.b.c` 평면 필드로(깊이 4 · 필드 200개 상한). 값은 벗긴 스칼라만. */
export function flatten(obj, prefix = '', out = {}, depth = 0) {
  if (!isObj(obj) || depth > 4) return out;
  for (const [k, raw] of Object.entries(obj)) {
    if (Object.keys(out).length >= 200) break;
    const v = unwrap(raw);
    const key = prefix ? `${prefix}.${k}` : k;
    if (isObj(v)) flatten(v, key, out, depth + 1);
    else if (v == null || typeof v !== 'object') out[key] = v;
  }
  return out;
}

/** 평면 필드에서 이름 후보(대소문자 무시, 마지막 조각 기준)로 값 하나. */
export function pick(flat, names) {
  if (!isObj(flat)) return undefined;
  const want = names.map((n) => n.toLowerCase());
  for (const w of want) {
    for (const [k, v] of Object.entries(flat)) {
      const last = k.split('.').pop().toLowerCase();
      if (last === w && v != null && v !== '') return v;
    }
  }
  return undefined;
}

/**
 * Telemetry REST·일반 JSON → 개체 맵 { name → 평면 필드 }. 개체 이름은 notification 경로의 마지막 조각,
 * 와일드카드(`…/all`) 응답이면 updates 의 키가 개체다(값이 객체일 때).
 * @returns {{ entities: Map<string, object>, format: string|null, keys: string[] }}
 */
export function entitiesOf(text) {
  const { values } = splitJsonStream(text);
  const entities = new Map();
  const keys = new Set();
  let format = null;
  let droppedFields = 0;
  /*
   * v2.612 SEC2612-01: 같은 개체 이름으로 온 update 를 **제자리에서** 합친다. 예전 `{ ...prev, ...fields }` 는 put 마다
   *   누적 필드 전체를 복사해 O(n²) 였다(같은 개체 8천 update = 11.7초). 개체당 필드는 ENTITY_FIELD_MAX 로 자르고
   *   버린 개수를 droppedFields 로 밝힌다. `__proto__` 같은 키는 defineProperty 로 자기 속성에만 넣는다(프로토타입을 바꾸지 않게).
   */
  const put = (name, fields) => {
    const n = str(name, 128);
    if (!n) return;
    let cur = entities.get(n);
    if (!cur) {
      if (entities.size >= 4096) return;
      cur = {}; entities.set(n, cur);
    }
    let size = Object.keys(cur).length;
    for (const k of Object.keys(fields)) {
      const has = Object.hasOwn(cur, k);
      if (!has && size >= ENTITY_FIELD_MAX) { droppedFields++; continue; }
      Object.defineProperty(cur, k, { value: fields[k], enumerable: true, writable: true, configurable: true });
      if (!has) size++;
      if (keys.size < 40) keys.add(k.split('.').pop());
    }
  };
  for (const v of values) {
    if (isObj(v) && Array.isArray(v.notifications)) {
      format = 'notifications';
      for (const n of byTimestamp(v.notifications)) {
        if (!isObj(n) || !isObj(n.updates)) continue;
        // v2.641: 경로는 `path`(문자열) 또는 `path_elements`(배열) — Arista 텔레메트리 판본마다 다르다(둘 다 받는다).
        const segs = typeof n.path === 'string' ? n.path.split('/').filter(Boolean)
          : Array.isArray(n.path_elements) ? n.path_elements.filter((x) => typeof x === 'string' && x) : [];
        const tail = segs.length ? decodeSeg(segs[segs.length - 1]) : '';
        const ups = Object.entries(n.updates);
        // v2.641: 포인터(`{_ptr}`)는 필드가 아니다 — 개체 값으로 세면 포인터 목록이 '읽은 개체' 가 된다(없는 포트를 지어낸다).
        const isPtr = (u) => { const x = isObj(u) && Object.hasOwn(u, 'value') ? u.value : u; return ptrSegs(x) != null; };
        const objUps = ups.filter(([, u]) => !isPtr(u) && isObj(unwrap(isObj(u) && Object.hasOwn(u, 'value') ? u.value : u)));
        // 와일드카드 응답: 대부분의 update 값이 객체면 update 키가 개체 이름이다.
        if (tail === 'all' || (ups.length && objUps.length === ups.length && ups.length > 1)) {
          for (const [k, u] of ups) {
            if (isPtr(u)) continue;
            const val = unwrap(isObj(u) && Object.hasOwn(u, 'value') ? u.value : u);
            const name = updKey(u, k);
            if (isObj(val)) put(name, flatten(val));
          }
        } else {
          const fields = {};
          for (const [k, u] of ups) if (!isPtr(u)) fields[updKey(u, k)] = unwrap(isObj(u) && Object.hasOwn(u, 'value') ? u.value : u);
          if (Object.keys(fields).length) put(tail || '(root)', flatten(fields));
        }
      }
    } else if (isObj(v) && isObj(v.result) && isObj(v.result.value)) {
      format = format || 'resource';
      const val = v.result.value;
      const name = nameOf(val) || String(entities.size);
      put(name, flatten(val));
    } else if (Array.isArray(v)) {
      format = format || 'array';
      for (const x of v) if (isObj(x)) put(nameOf(x) || String(entities.size), flatten(x));
    } else if (isObj(v) && Object.keys(v).length) {
      // 평범한 맵 { name: {…} } 또는 개체 하나
      const ents = Object.entries(v).filter(([, x]) => isObj(x));
      if (ents.length && ents.length === Object.keys(v).length) {
        format = format || 'map';
        for (const [k, x] of ents) put(nameOf(x) || k, flatten(x));
      } else {
        format = format || 'object';
        put(nameOf(v) || '(root)', flatten(v));
      }
    }
  }
  return { entities, format, keys: [...keys], droppedFields };
}

/**
 * v2.641 — 텔레메트리 REST 응답의 '모양' 을 본다(순수). 실장비 CVP 2023.1.1 에서 확인한 사실(사용자 캡처):
 *   ① 경로는 열려 있지만 그 노드에 값이 없으면 HTTP 200 + `{"notifications":[]}`(21 바이트)가 온다. v2.640 까지 파서는 이것을
 *      '읽었고 0개' 로 세 화면이 초록 `0/0`·'피어 없음' 이라 말했다 — **빈 응답은 읽은 것이 아니다**(경로에 데이터 없음).
 *   ② 컬렉션 노드는 하위 개체를 포인터로 준다 — 실장비는 `{"ptr":["Sysdb",…,"Ethernet1"]}` 배열(v2.642 확인), 문자열 `_ptr` 도 받는다.
 *      BGP '응답은 왔지만 형식을 읽지 못했습니다' 9대가 이 경우였을 가능성이 높다(포인터 하나를 필드로 읽어 인식 필드 0).
 * @returns {{ format:'notifications'|null, empty:boolean, updates:number, ptrs:Array<{key:string, ptr:string}>, pathOf:string }}
 */
export const PTR_MAX = 256;
export function telemetryShape(text) {
  const { values } = splitJsonStream(text);
  let format = null; let updates = 0; const ptrs = []; let pathOf = '';
  for (const v of values) {
    if (!isObj(v) || !Array.isArray(v.notifications)) continue;
    format = 'notifications';
    for (const n of v.notifications) {
      if (!isObj(n)) continue;
      if (!pathOf) pathOf = typeof n.path === 'string' ? n.path : Array.isArray(n.path_elements) ? '/' + n.path_elements.map((x) => (typeof x === 'string' ? x : '')).join('/') : '';
      if (!isObj(n.updates)) continue;
      for (const [k, u] of Object.entries(n.updates)) {
        updates++;
        const val = isObj(u) && Object.hasOwn(u, 'value') ? u.value : u;
        const segs = ptrSegs(val);
        if (segs && ptrs.length < PTR_MAX) {
          const key = updKey(u, k);
          // ptr 는 '/' 로 이은 문자열(표시·비교용), segs 는 조각 배열(URL 조립용 — 'Ethernet3/1' 같은 조각을 지킨다).
          // 문자열 포인터(`_ptr`)는 조각 경계를 알 수 없으므로 segs 를 싣지 않는다(childPath 가 부모+키 규칙으로 이름을 지킨다).
          const arr = Array.isArray(val.ptr);
          ptrs.push(arr ? { key: str(key, 128), ptr: str('/' + segs.join('/'), 512), segs: segs.slice(0, 32).map((x) => str(x, 128)) }
            : { key: str(key, 128), ptr: str('/' + segs.join('/'), 512) });
        }
      }
    }
  }
  return { format, empty: format === 'notifications' && updates === 0, updates, ptrs, pathOf: str(pathOf, 512) };
}

/**
 * v2.641: 텔레메트리 응답에서 개체를 하나도 못 만들었으면(빈 응답·포인터만) '읽음 0개' 가 아니라 **못 읽음** 이다.
 *   평범한 JSON 빈 배열(`[]`)은 형식이 분명하므로 0개로 둔다 — 이 규칙은 notifications 형식에만 적용한다.
 */
const notRead = (format, entities) => !format || (format === 'notifications' && entities.size === 0);

function decodeSeg(s) { try { return decodeURIComponent(s); } catch { return s; } }
function nameOf(o) {
  if (!isObj(o)) return '';
  for (const k of ['name', 'intfId', 'interface', 'intf', 'peerAddress', 'peer', 'serialNumber', 'deviceId', 'hostname', 'label']) {
    const v = unwrap(o[k]);
    if (typeof v === 'string' && v) return v;
    if (isObj(v) && typeof v.deviceId === 'string') return v.deviceId;
  }
  if (isObj(o.key)) { const f = flatten(o.key); const first = Object.values(f).find((x) => typeof x === 'string' && x); if (first) return first; }
  return '';
}

/* ── 인벤토리 ──────────────────────────────────────────────────────────── */

/** streamingStatus → true/false/null(모름). */
export function streamingOf(v) {
  if (v === true || v === false) return v;
  const s = String(v ?? '').toLowerCase();
  if (!s) return null;
  if (/inactive|not_streaming|disconnected|stopped/.test(s)) return false;
  if (/active|streaming|connected/.test(s)) return true;
  return null;
}

/**
 * 장비 인벤토리 파서. 레코드마다 { key, hostname, model, serial, mgmtIp, eosVersion, streaming }.
 * 장비 키는 serial → systemMac → hostname(없으면 그 레코드를 버리고 센다).
 * @returns {{ devices: object[]|null, truncated: number, dropped: number, keys: string[] }}  읽은 레코드가 0이고 형식도 모르면 devices=null
 */
export function parseInventory(text, { max = DEVICE_MAX } = {}) {
  const { values, bad } = splitJsonStream(text);
  const recs = [];
  const keys = new Set();
  let recognized = false;
  const visit = (o) => {
    if (!isObj(o)) return;
    if (isObj(o.result) && isObj(o.result.value)) { recognized = true; recs.push(o.result.value); return; }
    if (Array.isArray(o.value)) { o.value.forEach(visit); return; }
    if (Array.isArray(o.data)) { recognized = true; o.data.forEach(visit); return; }
    if (Array.isArray(o.netElementList)) { recognized = true; o.netElementList.forEach(visit); return; }
    if (o.serialNumber != null || o.hostname != null || o.fqdn != null || isObj(o.key) || o.systemMacAddress != null) { recognized = true; recs.push(o); }
  };
  for (const v of values) { if (Array.isArray(v)) v.forEach(visit); else visit(v); }
  if (!recognized) return { devices: values.length || bad ? null : [], truncated: 0, dropped: 0, keys: [], badChunks: bad };
  const out = []; const seen = new Set(); let dropped = 0; let truncated = 0;
  for (const r of recs) {
    const f = flatten(r);
    for (const k of Object.keys(f)) if (keys.size < 40) keys.add(k.split('.').pop());
    const serial = str(pick(f, ['serialNumber', 'serial', 'deviceId']));
    const mac = str(pick(f, ['systemMacAddress', 'systemMac']));
    const hostname = str(pick(f, ['hostname', 'fqdn', 'name']));
    const key = serial || mac || hostname;
    if (!key || seen.has(key)) { dropped++; continue; }
    if (out.length >= max) { truncated++; continue; }
    seen.add(key);
    out.push({
      key,
      hostname: hostname || '',
      model: str(pick(f, ['modelName', 'model', 'hardwareModel'])) || '',
      serial: serial || '',
      mgmtIp: str(pick(f, ['ipAddress', 'managementIp', 'mgmtIp', 'ip'])) || '',
      eosVersion: str(pick(f, ['softwareVersion', 'version', 'eosVersion'])) || '',
      streaming: streamingOf(pick(f, ['streamingStatus', 'streaming', 'streamingState'])),
      // v2.641: 장비 개요용(실장비 Resource API 에서 확인한 이름 — systemMacAddress·fqdn·hardwareRevision·bootTime).
      mac: str(mac || '', 32), fqdn: str(pick(f, ['fqdn']) ?? '', 256), hwRevision: str(pick(f, ['hardwareRevision']) ?? '', 64),
      bootAt: tsOf(pick(f, ['bootTime', 'bootupTimestamp', 'bootupTimeStamp'])),
    });
  }
  return { devices: out, truncated, dropped, keys: [...keys], badChunks: bad };
}

/* ── 부품 ──────────────────────────────────────────────────────────────── */

export const PART_STATES = Object.freeze(['ok', 'warn', 'fault', 'unknown', 'absent']);
// v2.612 COL2612-03: 부품 '이상' 으로 읽을 명시 단어(단어 경계 없이 — EOS 열거형은 붙여 쓴다: powerLoss·hwStatusFailed).
const CVP_BAD = /fail|fault|error|critical|broken|loss|lost|shutdown|overheat|notok|not[\s_-]*ok|unhealthy|down|offline|alarm|bad/;

/**
 * 부품 상태 판정(순수). 순서가 계약이다: ① 빈 슬롯(absent) ② 경보 플래그 ③ 경고 단어 ④ healthWord.
 * 상태 필드가 하나도 없으면 unknown(정상이라 말하지 않는다).
 */
export function partState(flat) {
  if (!isObj(flat)) return 'unknown';
  const stateRaw = unwrap(pick(flat, ['state', 'status', 'health', 'operStatus', 'powerSupplyState', 'fanState', 'hwStatus']));
  const presenceRaw = unwrap(pick(flat, ['xcvrPresence', 'presence']));
  const statusRaw = stateRaw ?? presenceRaw;
  const s = String(statusRaw ?? '').toLowerCase();
  if (/not\s*_?inserted|notinserted|absent|not\s*_?present|notpresent|\bempty\b|xcvrnotpresent|removed/.test(s)) return 'absent';
  const alert = pick(flat, ['alertRaised', 'alarm', 'overheat', 'critical']);
  if (alert === true || String(alert).toLowerCase() === 'true') return 'fault';
  const alertFalse = alert === false || String(alert).toLowerCase() === 'false';
  if (statusRaw == null || s === '') {
    // 상태 필드 없이 경보 플래그만 있고 그것이 false 면 정상
    if (alertFalse) return 'ok';
    return 'unknown';
  }
  /*
   * v2.611(COL2611-04): 장착 여부(xcvrPresent·present·inserted)는 '빈 슬롯이 아니다' 만 말한다 — 건강 상태가 아니다.
   *   예전에는 이 값이 healthWord 에서 모르는 단어 → fault 로 떨어져 **꽂혀 있는 트랜시버가 전부 장애**가 됐다(재현).
   *   다른 상태 필드가 없으면 unknown(경보 플래그가 false 로 명시돼 있을 때만 ok) — 정상으로 칠하지 않는다.
   */
  if (stateRaw == null) return alertFalse ? 'ok' : 'unknown';
  if (/warn|minor|degrad|attention/.test(s)) return 'warn';
  /*
   * v2.612 COL2612-03: EOS 열거형 접두(hwStatusOk·powerSupplyOk…)를 떼고 판정한다 — 예전에는 'hwstatus' 를 떼지 않아
   *   hwStatusOk 가 모르는 단어 → fault 였다. healthWord 는 모르는 단어를 bad 로 보지만(스토리지 규약), CVP 는 형식을 본 적이
   *   없으므로 **명시적 이상 단어만** fault 이고 그 밖의 모르는 단어는 unknown 이다(없는 장애를 만들지 않는다).
   */
  const core = s.replace(/^(hwstatus|powersupply|fanstatus|fan|xcvr|intfoper)[\s_:-]*/, '');
  if (!core) return 'unknown';
  const w = healthWord(core);
  if (w === 'ok') return 'ok';
  if (w === 'unknown') return 'unknown';
  return CVP_BAD.test(core) ? 'fault' : 'unknown';
}

/**
 * 부품 목록 파서. kind 는 'psu'|'fan'|'temp'|'xcvr'. 못 읽으면 null.
 * @returns {{ parts: Array<{kind,name,state,detail}>|null, keys: string[], truncated: number }}
 */
export function parseParts(text, kind, { max = PART_MAX } = {}) {
  const { entities: raw0, format, keys, droppedFields } = entitiesOf(text);
  if (notRead(format, raw0)) return { parts: null, keys, truncated: 0 };
  const entities = kind === 'xcvr' ? mergeXcvrDom(raw0) : raw0;
  const parts = []; let truncated = 0; let unrecognized = 0;
  for (const [name, f] of entities) {
    if (pick(f, ['state', 'status', 'health', 'operStatus', 'powerSupplyState', 'fanState', 'hwStatus', 'xcvrPresence', 'presence', 'alertRaised', 'alarm', 'overheat', 'critical', 'temperature', 'currentTemperature', ...(kind === 'xcvr' ? DOM_FIELDS.map((d) => d.key) : []), ...(kind === 'psu' ? PSU_POWER_KEYS : [])]) === undefined) { unrecognized++; continue; }
    if (parts.length >= max) { truncated++; continue; }
    const st = partState(f);
    const detailBits = [];
    const raw = pick(f, ['state', 'status', 'health', 'operStatus']);
    if (raw != null) detailBits.push(String(raw));
    const t = numOrNull(pick(f, ['temperature', 'currentTemperature', 'value']));
    if (kind === 'temp' && t != null) detailBits.push(`${Math.round(t * 10) / 10}℃`); // v2.643: 25.329440000034℃ 같은 부동소수 꼬리를 자른다
    // v2.647: PSU 전력(W) — `show environment power` 의 입력·출력 전력. ⚠ 필드 이름은 실장비 미확인 추정(후보로 읽는다 — PSU_POWER_FIELDS).
    const pw = kind === 'psu' ? psuPower(f) : null;
    if (pw) detailBits.push([pw.inW != null ? `입력 ${Math.round(pw.inW)}W` : '', pw.outW != null ? `출력 ${Math.round(pw.outW)}W` : ''].filter(Boolean).join(' · '));
    let dom = null; let domJudge = null; let media = null;
    if (kind === 'xcvr') {
      const x = xcvrDom(f);
      dom = x.values;
      if (raw == null && st !== 'absent') {
        const pres = unwrap(pick(f, ['xcvrPresence', 'presence']));
        if (pres != null) detailBits.push(`장착(${String(pres)})`);
      }
      if (x.text) detailBits.push(x.text);
      // 최종 판정(광량 포함)은 judgeOptics 가 포트 링크 상태를 보고 한다 — 여기서는 재료만 싣는다.
      // v3.47(결정 D-7): Rx **낮은 쪽** 장비 임계(LowWarn · LowAlarm)도 싣는다 — GBIC 추세 · 링크 품질이 실시간 판정과 같은 기준을 쓰게(opticstrend.rxLimitsOf).
      // 수정 검토 V6: 추세 · 엣지 정제와 같은 dBm 범위(-60 ~ +15) — 범위 밖 임계는 실시간도 쓰지 않는다(예전: 실시간만 -61 을 장비 임계로 써서 추세와 어긋났다)
      const dbm = (v) => { const n = numOrNull(v); return n != null && n >= -60 && n <= 15 ? n : null; };
      const lw = x.rxThresholds ? dbm(x.rxThresholds.loW) : null; const la = x.rxThresholds ? dbm(x.rxThresholds.loA) : null;
      if (dom) domJudge = { otherState: x.otherState, envState: x.envState, rxDevice: x.rxDevice, rxHigh: x.rxHigh ?? null, ...(lw != null || la != null ? { rxLow: { warnDbm: lw, faultDbm: la } } : {}) };
      media = xcvrTypeText(unwrap(pick(f, ['mediaTypeString', 'mediaType', 'xcvrMediaType', 'media', 'xcvrType', 'transceiverType'])));
    }
    parts.push({ kind, name: str(name, 128), state: st, detail: str(detailBits.join(' · '), 200), ...(dom ? { dom, domJudge } : {}), ...(pw ? { power: pw } : {}), ...(media ? { media } : {}) });
  }
  if (!parts.length && unrecognized) return { parts: null, keys, truncated: 0 };
  return { parts, keys, truncated, droppedFields };
}

/*
 * v2.646 — 트랜시버 DOM(`show interfaces transceiver` 의 값). ⚠ 필드 이름·단위는 실장비로 확인하지 못했다(추정) — 후보 이름으로 읽고,
 *   단위는 붙이지 않고 장비가 준 수 그대로 보인다(dBm 인지 mW 인지 모르는 값에 단위를 지어 붙이지 않는다). 판정은 **장비가 준 임계**
 *   (<지표>HighAlarm·LowAlarm·HighWarn·LowWarn)가 있을 때만 한다 — 임계가 없으면 상태는 바꾸지 않는다(정상이라 말하지 않는다).
 */
export const DOM_FIELDS = Object.freeze([
  { key: 'rxPower', label: 'Rx' }, { key: 'txPower', label: 'Tx' }, { key: 'temperature', label: '온도' },
  { key: 'voltage', label: '전압' }, { key: 'txBias', label: '바이어스' },
]);
/** 이름이 `<트랜시버> › …dom…` 인 개체를 그 트랜시버 개체에 합친다(DOM 하위 노드는 따로 온다 — client XCVR_DOM_KEY). */
export function mergeXcvrDom(entities) {
  const out = new Map();
  const doms = [];
  for (const [name, f] of entities) {
    const segs = String(name).split(' › ');
    const i = segs.findIndex((x, j) => j > 0 && /dom/i.test(x));
    if (i > 0) doms.push([segs.slice(0, i).join(' › '), f]);
    else out.set(name, { ...f });
  }
  for (const [parent, f] of doms) {
    const cur = out.get(parent) || {};
    for (const [k, v] of Object.entries(f)) if (!Object.hasOwn(cur, k)) Object.defineProperty(cur, k, { value: v, enumerable: true, writable: true, configurable: true });
    out.set(parent, cur);
  }
  return out;
}
const r2 = (n) => Math.round(n * 100) / 100;
/**
 * v2.656: 링크가 내려간 포트에서도 판정하는 DOM 지표(온도·전압). Tx·바이어스는 링크 상태에 따라 레이저를 끄거나 낮추는 장비가 있어
 *   링크가 없으면 판정하지 않는다(Rx 와 같은 규약 — 사용자 승인). 모듈 수준 상수라 xcvrDom 보다 위에 둔다.
 */
const ENV_KEYS = new Set(['temperature', 'voltage']);
const RANK = { ok: 0, warn: 1, fault: 2 };
const worse = (a, b) => (a == null ? b : b == null ? a : (RANK[b] > RANK[a] ? b : a));
function judgeVal(v, { hiA, loA, hiW, loW }) {
  if ((hiA != null && v >= hiA) || (loA != null && v <= loA)) return 'fault';
  if ((hiW != null && v >= hiW) || (loW != null && v <= loW)) return 'warn';
  return 'ok';
}
/**
 * DOM 값·임계 → { values, text, otherState, rxDevice }. otherState = Rx 를 뺀 지표를 **장비 임계**로 판정한 결과(임계 없으면 null) ·
 * rxDevice = Rx 를 장비 임계로 판정한 결과(null 이면 장비 임계 없음). Rx 는 링크 상태를 알아야 판정할 수 있어 judgeOptics 가 마무리한다.
 */
export function xcvrDom(flat) {
  const values = {}; const bits = []; let otherState = null; let envState = null; let rxDevice = null; let rxHigh = null; const rxTh = {};
  for (const { key, label } of DOM_FIELDS) {
    const v = numOrNull(unwrap(pick(flat, [key, `${key}Dbm`, `${key}Value`])));
    if (v == null) continue;
    values[key] = v;
    bits.push(`${label} ${r2(v)}`);
    const th = (suf) => numOrNull(unwrap(pick(flat, [`${key}${suf}`])));
    const t = { hiA: th('HighAlarm'), loA: th('LowAlarm'), hiW: th('HighWarn'), loW: th('LowWarn') };
    const has = Object.values(t).some((x) => x != null);
    if (key === 'rxPower') { if (has) { rxDevice = judgeVal(v, t); rxHigh = judgeVal(v, { hiA: t.hiA, hiW: t.hiW }); Object.assign(rxTh, t); } continue; }
    if (has) {
      otherState = worse(otherState, judgeVal(v, t));
      if (ENV_KEYS.has(key)) envState = worse(envState, judgeVal(v, t));
    }
  }
  return { values: bits.length ? values : null, text: bits.join(' · '), otherState, envState, rxDevice, rxHigh, rxThresholds: Object.keys(rxTh).length ? rxTh : null };
}

/** 부품 이름(`all › Ethernet49 › domInfo` 등)에서 인터페이스 이름을 뽑는다. */
export function xcvrIntfOf(name) {
  return String(name || '').split(' › ').find((seg) => /^(ethernet|et|management)[\d/]+$/i.test(seg.trim())) || null;
}

/**
 * v2.646 — GBIC 광신호(Rx) 판정(사용자 요청 '신호가 약하면 장애로 판정'). 순수.
 *  · **링크가 올라온 포트만** 판정한다 — 링크가 없으면 상대가 빛을 보내지 않으므로 Rx 가 바닥인 것이 정상이다(v2.521 SAN 규약).
 *    그런 트랜시버는 `optic.judged=false` 로 밝히고 상태를 바꾸지 않는다.
 *  · 임계는 **장비가 준 임계가 먼저**, 없으면 포탈 설정(warnDbm·faultDbm — CVP 설정 화면에서 바꾼다)이다. 어느 쪽인지 `optic.basis`.
 *  · ⚠ 단위는 dBm 으로 본다 — `show interfaces transceiver` 가 dBm 이고 텔레메트리도 같다고 **추정**했다(실장비 미확인 — docs/CVP.md §13).
 *  · 포트 목록을 못 읽었으면(null) 판정하지 않는다(링크를 모른다).
 *  · v2.656: 링크가 내려간 것을 **확인한** 포트는 Tx·바이어스도 판정하지 않는다(온도·전압만 장비 임계로). 포트 상태를 모르면 예전 판정 그대로.
 */
export function judgeOptics(parts, ports, { warnDbm = -10, faultDbm = -14 } = {}) {
  if (!Array.isArray(parts)) return parts;
  const list = (Array.isArray(ports) ? ports : []).filter((p) => p && typeof p === 'object');
  const byName = new Map(list.map((p) => [String(p.name), p]));
  // v3.42(버그 점검 1회차 A1-03): QSFP 는 트랜시버 이름이 칸(Ethernet49)이고 포트는 레인(Ethernet49/1 · /2 …)이다 — 칸 이름으로만 찾아
  //   100G 업링크 광모듈이 늘 '링크 없음' 이 되어 광량 판정 · 일 최저 기록 · 재고(예비로 셈)가 모두 틀렸다. 칸 이름 포트가 없으면 레인으로 본다(하나라도 up 이면 링크 있음).
  const lanesOf = new Map();
  for (const p of list) { const m = /^(.{1,60})\/\d{1,3}$/.exec(String(p.name)); if (m) { if (!lanesOf.has(m[1])) lanesOf.set(m[1], []); lanesOf.get(m[1]).push(p); } }
  const portsKnown = Array.isArray(ports);
  return parts.map((p) => {
    if (!p || p.kind !== 'xcvr' || !p.dom) return p;
    const intf = xcvrIntfOf(p.name);
    const port = intf ? byName.get(intf) || null : null;
    const lanes = intf && !port ? (lanesOf.get(intf) || []) : [];
    const known = !!port || lanes.length > 0;
    const rx = numOrNull(p.dom.rxPower);
    /*
     * 레인으로 링크를 보는 규칙(v3.42 — 2회차 A1-E1 → 3회차 A1-F2 로 고침):
     *  · 레인 행이 하나거나 모두 올라옴 → 링크 있음.
     *  · **첫 레인(/1)만 올라왔고 그 속도가 40G 이상이거나 모름** → 단일 포트 모드(40G/100G — /2~/4 는 비활성 레인) → 링크 있음.
     *    2회차는 '모든 레인이 올라와야 링크' 라서 이 흔한 구성이 전부 '레인 일부' 가 되어 Rx 판정 · 일 기록이 사라졌다(1회차 C3 무효).
     *  · 그 밖에 일부만 올라옴(브레이크아웃 — 첫 레인 속도 25G 이하 · 다른 레인이 올라옴) → lanesPartial: 칸 단위 DOM 값이 어두운 레인의 값일 수 있어
     *    Rx 를 판정하지 않는다(실장비 미확인 — 안전한 쪽). 링크 없음도 아니다(재고는 '링크 있음').
     */
    const upLanes = lanes.filter((l) => l.oper === 'up');
    const first = lanes.find((l) => /\/1$/.test(String(l.name))) || null;
    const firstSpeed = first ? numOrNull(first.speedBps) : null;
    const singleMode = upLanes.length === 1 && upLanes[0] === first && (firstSpeed == null || firstSpeed >= 40e9);
    const linked = port ? port.oper === 'up' : lanes.length > 0 && (upLanes.length === lanes.length || singleMode);
    const lanesPartial = !port && lanes.length > 1 && !linked && upLanes.length > 0;
    // v2.656: 링크가 내려간 것을 '확인한' 포트 — Rx 에 더해 Tx·바이어스도 판정하지 않는다(온도·전압만). 포트 상태를 모르면 예전 판정 그대로.
    const linkDown = portsKnown && known && !linked && !lanesPartial;
    const other = linkDown ? (p.domJudge?.envState ?? null) : (p.domJudge?.otherState ?? null);
    // 5회차 A1-6: 장비가 Rx **높은 쪽** 임계만 주면 낮은 쪽은 포탈 임계로 본다(예전: basis 'device' 로 낮은 Rx 를 '정상' 이라 했다 — 추세 · 링크 품질은 포탈 기준으로 장애였다).
    //   낮은 쪽 장비 임계(rxLow)가 있으면 예전 그대로 장비 판정. 기준은 opticstrend.rxLimitsOf 와 같은 순서.
    //   수정 검토 V6: 낮은 쪽은 **추세 · 링크 품질과 같은 함수**(opticstrend.rxLimitsOf — dBm 범위 · 뒤집힘 처리까지 같다), 높은 쪽은 장비 임계(rxHigh)로 — 판정 코어 하나.
    const lim = rxLimitsOf(p.domJudge?.rxLow ? { devWarnDbm: p.domJudge.rxLow.warnDbm, devFaultDbm: p.domJudge.rxLow.faultDbm } : null, { warnDbm, faultDbm });
    const basis = lim.basis;
    let rxState = null;
    if (rx != null && linked) {
      const low = lim.faultDbm != null && rx <= lim.faultDbm ? 'fault' : lim.warnDbm != null && rx <= lim.warnDbm ? 'warn' : 'ok';
      rxState = worse(p.domJudge?.rxHigh ?? null, low) || low;
    }
    const judged = rxState != null || other != null;
    let state = p.state;
    if (p.state !== 'absent' && judged) state = worse(other, rxState) || p.state;
    const optic = {
      intf, rx, tx: numOrNull(p.dom.txPower), linked, ...(lanesPartial ? { lanesPartial: true } : {}), portKnown: portsKnown && known, judged: rxState != null, rxState, basis: rxState != null ? basis : null,
      ...(basis === 'portal' && rxState != null ? { warnDbm, faultDbm } : {}),
      // v3.47(D-7): 장비가 준 Rx 낮은 쪽 임계(링크 상태와 무관 — 추세는 링크가 내려간 날에도 그 광모듈의 기준을 안다). 엣지 정제 화이트리스트에도.
      ...(p.domJudge?.rxLow?.warnDbm != null ? { devWarnDbm: p.domJudge.rxLow.warnDbm } : {}), ...(p.domJudge?.rxLow?.faultDbm != null ? { devFaultDbm: p.domJudge.rxLow.faultDbm } : {}),
    };
    let detail = p.detail || '';
    if (linkDown) detail = `${detail}${detail ? ' · ' : ''}링크 없음 — 광량·Tx·바이어스 판정 안 함`;
    else if (lanesPartial) detail = `${detail}${detail ? ' · ' : ''}브레이크아웃 레인 일부만 링크 — 광량 판정 안 함(칸 단위 값이 어느 레인 것인지 모름)`;
    else if (rx != null && !linked) detail = `${detail}${detail ? ' · ' : ''}포트 상태 모름 — 광량 판정 안 함`;
    if (rxState === 'fault' || rxState === 'warn') detail = `${detail}${detail ? ' · ' : ''}수신 광량 ${rxState === 'fault' ? '약함(장애)' : '낮음(주의)'}`;
    const { domJudge, ...rest } = p; // 내부 판정 재료는 저장하지 않는다
    return { ...rest, state, detail: str(detail, 200), optic };
  });
}

/*
 * v2.647 — PSU 전력(사용자 요청 '전체 네트워크 장비의 소비전력'). ⚠ 필드 이름은 **실장비로 확인하지 못한 추정**이다 — EOS
 *   `show environment power` 의 열(입력 전력·출력 전력·용량)에 대응하는 후보로 읽는다. 음수·비숫자는 버린다(0 을 지어내지 않는다).
 */
export const PSU_POWER_FIELDS = Object.freeze({
  inW: ['inputPower', 'powerIn', 'inPower', 'inputPowerWatts'],
  outW: ['outputPower', 'powerOut', 'outPower', 'outputPowerWatts', 'power'],
  capW: ['capacity', 'maxPower', 'powerCapacity', 'ratedPower'],
});
const PSU_POWER_KEYS = [...PSU_POWER_FIELDS.inW, ...PSU_POWER_FIELDS.outW];
/** PSU 한 대 전력 값의 유효 범위(W) — 파서·엣지 수신 정제(central/cvpEdge.js)·장비 합산이 같은 경계를 쓴다. 밖이면 못 읽은 값이다. */
export const PSU_W_MAX = 100_000;
const psuW = (v) => { const n = numOrNull(v); return n != null && n >= 0 && n < PSU_W_MAX ? n : null; };
export function psuPower(flat) {
  const out = {};
  for (const [k, names] of Object.entries(PSU_POWER_FIELDS)) {
    const v = psuW(unwrap(pick(flat, names)));
    if (v != null) out[k] = v;
  }
  return out.inW != null || out.outW != null ? { inW: out.inW ?? null, outW: out.outW ?? null, capW: out.capW ?? null } : null;
}

/**
 * v2.741(감사 DEV-03): 슬롯 전원 항목인가 — v2.648 judgeSlotPower 가 role 'slot-power' 를 붙이는 바로 그 항목(이름에 Linecard·Fabric·
 *   Supervisor N 조각이 있는 psu)이다. faultKey 를 지키려고 kind 는 psu 그대로 두었으므로 **전력 합산은 이 판정으로 뺀다**. role 이 없는
 *   옛 저장값(v2.648 이전 수집)도 이름으로 가른다 — 화면이 '슬롯 전원(카드)' 으로 표시하는 집합과 같다(slotOfPart).
 */
export function isSlotPowerPart(p) {
  return !!(p && p.kind === 'psu' && (p.role === 'slot-power' || slotOfPart(p)));
}
/** 소비전력에 세는 PSU — 장착됨(absent 아님) + 슬롯 전원이 아님. CVP 전력 탭의 '못 읽음' 사유 분류도 이 목록을 써야 같은 기준이다. */
export function powerSupplies(parts) {
  return (Array.isArray(parts) ? parts : []).filter((p) => p && p.kind === 'psu' && p.state !== 'absent' && !isSlotPowerPart(p));
}

/**
 * 장비 한 대의 소비전력(W) — 장착된 PSU 의 입력 전력 합(입력을 모르면 출력으로 대신하고 basis 로 밝힌다).
 * PSU 를 못 읽었으면 null · 전력 값이 있는 PSU 가 하나도 없으면 null(0W 가 아니다) · 일부 PSU 만 값이 있으면 partial.
 * v2.741(감사 LEFT-05): **장비 전력 계산은 이 함수 한 벌**이다 — CVP 전력 탭(routes/api/cvp.js)과 Overview·특수 기능 '전체 소비 전력'
 *   (power/total.js cvpDevicePower)이 같은 함수를 쓴다. 반올림하지 않는다(합계를 먼저 더하고 표시 단계에서만 반올림 — 장비마다 반올림해
 *   더하면 두 화면의 합계가 갈라진다). 값의 유효 범위는 PSU_W_MAX(파서·엣지 정제와 같은 경계).
 * v2.741(감사 DEV-03): 슬롯 전원 항목(isSlotPowerPart)은 PSU 로 세지 않는다 — 예전에는 모듈형 섀시가 정상 PSU 를 다 읽어도 늘 partial
 *   이었고, 슬롯 항목에 power 값이 있으면 카드 전력을 PSU 입력 합에 또 더했다(이중 계수). 뺀 개수는 `slotEntries`(0 이면 필드 없음 —
 *   예전 응답 모양 그대로).
 */
export function devicePower(parts) {
  if (!Array.isArray(parts)) return null;
  const psus = powerSupplies(parts);
  const slots = parts.filter((p) => p && p.state !== 'absent' && isSlotPowerPart(p)).length;
  if (!psus.length) return null;
  let sum = 0; let n = 0; let usedOut = 0; let cap = 0; let capN = 0;
  for (const p of psus) {
    const pw = p.power && typeof p.power === 'object' ? p.power : null;
    const inW = psuW(pw?.inW); const outW = psuW(pw?.outW);
    if (inW != null) { sum += inW; n++; } else if (outW != null) { sum += outW; n++; usedOut++; }
    const c = psuW(pw?.capW); if (c != null) { cap += c; capN++; }
  }
  if (!n) return null;
  return { watts: sum, psus: psus.length, read: n, partial: n < psus.length, basis: usedOut === 0 ? 'input' : usedOut === n ? 'output' : 'mixed', capW: capN === psus.length ? cap : null, ...(slots ? { slotEntries: slots } : {}) };
}

/*
 * v2.648 — 슬롯 전원(카드 전원) 확인 루틴(사용자 신고: 7504N 에서 `ecb › Linecard4` 가 PSU 장애 'failed' 인데 서비스는 정상).
 *   `/Sysdb/environment/power/status` 아래에는 PSU 뿐 아니라 **카드 슬롯별 전원 차단기(ecb — Electronic Circuit Breaker 로 추정)** 항목이
 *   있다. 그 슬롯에 ① 카드가 없어 전원이 안 들어간 것인지 ② 카드는 있는데 전원이 안 들어간 것인지는 항목 하나로는 알 수 없다.
 *   장비 로그인 없이 CVP 가 이미 가진 다른 근거로 가른다: 그 슬롯 번호의 인터페이스 슬라이스·포트 링크·센서·트랜시버.
 *   ⚠ '슬라이스 번호 = 라인카드 슬롯 번호' 는 추정이다(실장비 미확인 — docs/CVP.md §15). 근거를 전부 detail·slotCheck 에 싣는다.
 *   **faultKey 는 바꾸지 않는다**(kind 는 psu 그대로 — 바꾸면 이미 열린 장애가 '관측 누락' 으로 영원히 보류된다). 화면 표시만 '슬롯 전원'.
 */
const SLOT_SEG = /^(linecard|fabric|supervisor)(\d+)$/i;
/** 부품 이름에서 카드 슬롯(없으면 null). */
export function slotOfPart(p) {
  if (!p || p.kind !== 'psu') return null;
  const segs = String(p.name || '').split(' › ').map((x) => x.trim());
  for (const seg of segs) {
    const m = SLOT_SEG.exec(seg);
    if (m) return { role: m[1].toLowerCase(), slot: Number(m[2]) };
  }
  return null;
}
/** 확인 루틴 대상 — 라인카드 슬롯 전원 항목 중 정상이 아닌 것의 슬롯 번호(중복 제거). */
export function slotsToCheck(parts) {
  const out = new Set();
  for (const p of Array.isArray(parts) ? parts : []) {
    const s = slotOfPart(p);
    if (s && s.role === 'linecard' && p.state !== 'ok' && p.state !== 'absent') out.add(s.slot);
  }
  return [...out].sort((a, b) => a - b);
}
/**
 * 슬롯 전원 판정(순수). evidence = { slicesRead:boolean, sliceKeys:string[], slices: { [N]: { intfs:number|null, sampled:number, up:number } } }.
 *  · card-running: 그 슬롯에 인터페이스가 있고 표본 포트 중 링크 up 이 있다 → 카드는 전원을 받아 동작 중. 장애(fault)를 **주의(warn)** 로 낮춘다
 *    (전원 경로 하나의 이상·보고 오류 가능 — 장비 원문 값은 그대로 detail 에 남긴다).
 *  · card-present: 인터페이스는 있는데 up 포트를 못 봤다(표본 없음·전부 down) → 카드는 있다. 상태를 바꾸지 않는다(카드 전원 이상 가능성 — 높은 심각도).
 *  · slot-empty: 슬라이스 목록을 읽었고 **다른 라인카드 슬라이스는 있는데** 이 번호만 없고, 이 슬롯의 센서·트랜시버도 없다 → 빈 슬롯으로 판단(absent).
 *  · unknown: 그 밖(근거 부족) — 상태를 바꾸지 않고 '확인 불가' 를 적는다.
 */
export function judgeSlotPower(parts, evidence = {}) {
  if (!Array.isArray(parts)) return parts;
  const ev = evidence && typeof evidence === 'object' ? evidence : {};
  const sliceKeys = new Set((Array.isArray(ev.sliceKeys) ? ev.sliceKeys : []).map(String));
  const numericSlices = [...sliceKeys].filter((k) => /^\d+$/.test(k));
  const sensorsOf = (n) => parts.filter((p) => p && p.kind !== 'psu' && String(p.name || '').split(' › ').some((seg) => seg.trim().toLowerCase() === `linecard${n}`)).length;
  const xcvrsOf = (n) => parts.filter((p) => p && p.kind === 'xcvr' && p.state !== 'absent' && new RegExp(`(^| › )Ethernet${n}/`, 'i').test(String(p.name || ''))).length;
  return parts.map((p) => {
    const s = slotOfPart(p);
    if (!s || s.role !== 'linecard' || p.state === 'ok' || p.state === 'absent') return s ? { ...p, role: 'slot-power' } : p;
    const n = s.slot;
    const sl = ev.slices && typeof ev.slices === 'object' ? ev.slices[n] || ev.slices[String(n)] : null;
    const intfs = sl && Number.isFinite(sl.intfs) ? sl.intfs : null;
    const up = sl && Number.isFinite(sl.up) ? sl.up : 0;
    const sampled = sl && Number.isFinite(sl.sampled) ? sl.sampled : 0;
    const sensors = sensorsOf(n); const xcvrs = xcvrsOf(n);
    let verdict = 'unknown';
    if ((intfs != null && intfs > 0 && up > 0)) verdict = 'card-running';
    else if ((intfs != null && intfs > 0) || sensors > 0 || xcvrs > 0) verdict = 'card-present';
    else if (ev.slicesRead === true && numericSlices.some((k) => k !== String(n)) && !sliceKeys.has(String(n))) verdict = 'slot-empty';
    const bits = [];
    if (ev.slicesRead === true) bits.push(sliceKeys.has(String(n)) ? `인터페이스 ${intfs ?? '?'}개` : '인터페이스 슬라이스 없음');
    else bits.push('인터페이스 슬라이스 못 읽음');
    if (sampled) bits.push(`표본 포트 up ${up}/${sampled}`);
    bits.push(`카드 센서 ${sensors}`, `트랜시버 ${xcvrs}`);
    const why = bits.join(' · ');
    const text = verdict === 'card-running' ? `카드 동작 중(${why}) — 카드는 전원을 받고 있습니다. 전원 경로 하나의 이상 또는 보고 오류일 수 있어 주의로 낮췄습니다`
      : verdict === 'card-present' ? `카드 있음(${why}) — 카드 전원 이상일 수 있습니다`
        : verdict === 'slot-empty' ? `빈 슬롯으로 판단(${why}) — 장비 원문 값은 이상이지만 꽂힌 카드가 없어 장애로 세지 않습니다`
          : `빈 슬롯인지 카드 전원 이상인지 확인 불가(${why})`;
    let state = p.state;
    if (verdict === 'card-running' && state === 'fault') state = 'warn';
    if (verdict === 'slot-empty') state = 'absent';
    return {
      ...p, role: 'slot-power', state, detail: str(`${p.detail ? `${p.detail} · ` : ''}${text}`, 200),
      slotCheck: { slot: n, verdict, intfs, up, sampled, sensors, xcvrs, slicesRead: ev.slicesRead === true, rawState: p.state },
    };
  });
}

/** 부품 목록 → 상태별 개수(null 이면 null). */
export function partsSummary(parts) {
  if (!Array.isArray(parts)) return null;
  const s = { ok: 0, warn: 0, fault: 0, unknown: 0, absent: 0 };
  for (const p of parts) if (p && Object.hasOwn(s, p.state)) s[p.state]++;
  return s;
}

/* ── 인터페이스·카운터 ─────────────────────────────────────────────────── */

// v2.611(COL2611-07): EOS 열거형은 소수를 'p' 로 쓴다(speed2p5Gbps = 2.5G) — 예전 식은 이것을 null 로 버렸다.
const SPEED_ENUM = /speed(\d+)(?:p(\d+))?(g|m|k)?bps/i;
/**
 * 속도 → bps(모르면 null). 숫자(bps) · 'speed100Gbps' · 'speed2p5Gbps'(2.5G) · '100G' · '10000'.
 * 단위 없는 수는 **bps 로 본다**(Mbps 로 추정해 곱하지 않는다 — 예전 주석은 반대로 적혀 있었다). 그 결과 사용률이 100% 를 넘으면
 * portDelta 가 null 로 버린다(지어낸 속도로 사용률을 만들지 않는다).
 */
export function speedBps(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null;
  const s = String(v);
  const e = SPEED_ENUM.exec(s);
  // v2.612 COL2612-05: '100Gbps'·'1000Mbps'·'10 Gbps' 도 받는다(예전 식은 \b 때문에 'g' 뒤에 'bps' 가 붙으면 놓쳤다).
  const m = e ? [e[0], e[2] != null ? `${e[1]}.${e[2]}` : e[1], e[3]] : /^(\d+(?:\.\d+)?)\s*(g|m|k)(?:b(?:ps|it\/s)?|bits?\/s)?$/i.exec(s.trim());
  if (m) {
    const n = Number(m[1]); const u = String(m[2] || '').toLowerCase();
    const mult = u === 'g' ? 1e9 : u === 'm' ? 1e6 : u === 'k' ? 1e3 : 1;
    const r = n * mult;
    return Number.isFinite(r) && r > 0 ? r : null;
  }
  const n = numOrNull(s);
  return n != null && n > 0 ? n : null;
}

/**
 * v2.612 COL2612-05: 속도 후보를 차례로 본다 — 첫 후보가 'speedUnknown' 처럼 읽히지 않으면 다음 후보(bandwidth)로 넘어간다.
 *   예전 pick 은 비어 있지 않은 첫 값을 골라 그것이 읽히지 않아도 null 로 끝났다.
 */
export function firstSpeed(flat) {
  for (const k of ['speed', 'bandwidth', 'speedEnum']) {
    const r = speedBps(unwrap(pick(flat, [k])));
    if (r != null) return r;
  }
  return speedFromAnyField(flat);
}
/*
 * v3.41(사용자 실장비 캡처 — DCS-7280SR-48C6 · EOS 4.27.4M 의 포트 표 '속도' 칸이 전부 '—'): 위 세 이름에 값이 없으면 이름에 'speed' 또는
 *   'linkmode' 가 든 다른 필드에서 단위가 붙은 값('speed100Gbps' · 'linkModeForced100GbpsFull' · '100G')만 찾는다. 단위 없는 숫자는 여기서 쓰지 않는다
 *   (어떤 단위인지 모르는 수를 bps 로 단정하지 않게 — 'speed' 이름의 정확한 필드만 위에서 수를 받는다). ⚠ 실장비 필드 이름은 아직 미확인(추정).
 */
const SPEED_IN_TEXT = /(\d{1,4})(?:p(\d{1,2}))?\s?(g|m)(?:bps|bit)/i;
const SPEED_FIELD_RE = /speed|linkmode/i;
const SPEED_FIELD_SKIP = /autoneg|duplex|advert|capab|supported|config|desired|lanes|max|min|default/i;   // 반증 E7: 최대 · 기본 속도는 지금 속도가 아니다
function speedFromAnyField(flat) {
  if (!isObj(flat)) return null;
  for (const [k, v0] of Object.entries(flat)) {
    const last = k.split('.').pop();
    if (!SPEED_FIELD_RE.test(last) || SPEED_FIELD_SKIP.test(k)) continue;
    const v = unwrap(v0);
    if (typeof v !== 'string') continue;
    const m = SPEED_IN_TEXT.exec(v.slice(0, 64));
    if (!m) continue;
    const n = Number(m[2] != null ? `${m[1]}.${m[2]}` : m[1]) * (m[3].toLowerCase() === 'g' ? 1e9 : 1e6);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

/**
 * oper/admin 상태 → 'up'|'down'|'nolink'|'unknown'.
 * v2.630(감사 A2-02): EOS 인터페이스 기본값은 no shutdown(enabled)이라 케이블 없는 포트는 'notconnect', 트랜시버 없는
 *   포트는 'notPresent' 로 보고된다. 그것을 'down' 으로 번역하면 'admin up 인데 oper down' 판정(portsSummary)이 **쓰지 않는
 *   포트 전부**를 다운 포트로 세 정상 장비가 수십 개의 down 을 가진 것처럼 보였다. 링크가 한 번도 없었을 수 있는 상태
 *   (notconnect·notPresent·disconnected)는 'nolink' 로 따로 두고, down 은 linkDown·errdisabled·lowerLayerDown 처럼
 *   '링크가 있어야 하는데 내려간' 상태로 좁힌다. ⚠ 실장비 CVP 응답을 본 적이 없다 — 단어 목록은 EOS CLI 관용 표기 기준이다.
 */
export function linkWord(v) {
  if (v === true) return 'up';
  if (v === false) return 'down';
  const s = String(v ?? '').toLowerCase();
  if (!s) return 'unknown';
  if (/notconnect|notpresent/.test(s)) return 'nolink'; // v2.630 A2-02: EOS 의 미연결·트랜시버 없음만 — 'disconnected' 는 v2.612 판정대로 down
  // v2.612 COL2612-02: 'disconnected' 가 'connected' 를 품어 up 으로 읽혔다 — 끊김 단어를 down 에 넣고 up 은 단어 경계로 본다.
  if (/disconnect|down|disabled|errdisabled|shutdown|linkdown|intfoperdown|lowerlayerdown/.test(s)) return 'down';
  if (/\bup\b|linkup|intfoperup|\bconnected\b|\benabled\b/.test(s)) return 'up';
  return 'unknown';
}

/**
 * 인터페이스 상태 파서 → [{name, desc, speedBps, oper, admin, vlan, lag}] 또는 null.
 */
export function parseInterfaces(text, { max = PORT_MAX } = {}) {
  const { entities, format, keys, droppedFields } = entitiesOf(text);
  if (notRead(format, entities)) return { ports: null, keys, truncated: 0 };
  const ports = []; let truncated = 0; let unrecognized = 0;
  for (const [name, f] of entities) {
    // 인터페이스 필드가 하나도 없는 개체(오류 본문 등)는 포트로 세지 않는다 — 없는 포트를 지어내지 않게.
    if (pick(f, ['operStatus', 'linkStatus', 'oper', 'operState', 'adminStatus', 'enabledState', 'adminEnabled', 'speed', 'bandwidth', 'description']) === undefined) { unrecognized++; continue; }
    if (ports.length >= max) { truncated++; continue; }
    const lagRaw = pick(f, ['lag', 'portChannel', 'lagId', 'membership']);
    const vlanRaw = pick(f, ['vlan', 'accessVlan', 'nativeVlan', 'vlanId']);
    // v2.649: 설명은 상태 노드에 없을 수 있다(설정 노드 intfConfig — mergeIntfConfig). 필드가 없으면 null('못 읽음' — '' 은 '설명 없음').
    const descRaw = unwrap(pick(f, ['description', 'desc']));
    const operRaw = unwrap(pick(f, ['linkStatus', 'operStatus', 'oper', 'operState']));
    ports.push({
      name: str(name, 64),
      desc: descRaw == null ? null : str(descRaw, 200),
      speedBps: firstSpeed(f),
      oper: linkWord(pick(f, ['operStatus', 'linkStatus', 'oper', 'operState'])),
      admin: linkWord(pick(f, ['adminStatus', 'enabledState', 'adminEnabled', 'admin', 'enabled'])),
      vlan: vlanRaw == null ? '' : str(vlanRaw, 32),
      lag: lagRaw == null ? '' : str(lagRaw, 64),
      ...intfDetailOf(f, operRaw),
    });
  }
  if (!ports.length && unrecognized) return { ports: null, keys, truncated: 0 };
  return { ports, keys, truncated, droppedFields };
}

/* ── v3.41 VLAN(스위치포트) · 포트 채널 소속 · MLAG 상태 — 부품 주기에 읽는 별도 경로(⚠ 경로 · 필드 이름은 EOS Sysdb 관용 추정, 실장비 미확인) ──
 * 사용자 실장비 캡처에서 포트 표의 VLAN · LAG 칸이 전부 비어 있었다. 인터페이스 상태 노드(intfStatus)에는 VLAN · 채널 소속 필드가 없어서
 *   parseInterfaces 의 pick(vlan · lag)은 실장비에서 늘 비었던 것으로 본다(추정 — 데모만 값을 채웠다). 그래서 따로 읽는다.
 */
/**
 * v3.41: 포트 목록에 VLAN · 채널 소속을 얹는다(순수). 읽은 맵에 그 포트가 있으면 그 값, 채널 맵을 읽었는데 없으면 ''(소속 없음),
 *   맵을 못 읽었으면(null) 포트 값을 그대로 둔다(intfStatus 에서 읽은 값 — 대개 ''). 새 배열을 돌려준다.
 */
export function mergeL2Cfg(ports, { vlans = null, members = null, partial = {} } = {}) {
  if (!Array.isArray(ports)) return ports;
  return ports.map((p) => {
    if (!p || typeof p !== 'object') return p;
    const out = { ...p };
    if (vlans instanceof Map && vlans.has(p.name)) out.vlan = vlans.get(p.name);
    if (members instanceof Map) {
      if (members.has(p.name)) out.lag = members.get(p.name);
      // 반증 F1: 일부만 읽은 맵이면 맵에 없는 포트를 '소속 없음' 으로 비우지 않는다(모른다).
      else if (!partial.lag) out.lag = p.lag && /port-?channel/i.test(p.lag) ? p.lag : '';
    }
    return out;
  });
}
/** 스위치포트 설정(…/bridging/switchIntfConfig/switchIntfConfig) → { vlans: Map(포트 → 'routed' | '100' | 'trunk' | 'trunk · native 10') | null, keys }. */
export function parseSwitchport(text) {
  const { entities, format, keys } = entitiesOf(text);
  if (notRead(format, entities)) return { vlans: null, keys };
  const vlans = new Map();
  for (const [name, f] of entities) {
    const mode = String(unwrap(pick(f, ['switchportMode', 'mode', 'portMode'])) ?? '').toLowerCase();
    const enabled = unwrap(pick(f, ['enabled', 'switchportEnabled']));
    const access = numOrNull(unwrap(pick(f, ['accessVlan', 'accessVlanId'])));
    const native = numOrNull(unwrap(pick(f, ['trunkNativeVlan', 'nativeVlan'])));
    if (!mode && enabled === undefined && access == null) continue;   // 스위치포트 필드가 없는 개체
    let v;
    if (enabled === false || /routed/.test(mode)) v = 'routed';
    else if (/trunk/.test(mode)) v = native != null && native > 0 && native <= 4094 ? `trunk · native ${native}` : 'trunk';
    else if (/dot1q|tunnel/.test(mode)) v = mode.replace(/^switchportmode/, '').slice(0, 24) || 'tunnel';
    else v = access != null && access > 0 && access <= 4094 ? String(access) : (mode ? mode.replace(/^switchportmode/, '').slice(0, 24) : '');
    if (v) vlans.set(str(name, 64), v);
  }
  if (!vlans.size && entities.size) return { vlans: null, keys };
  return { vlans, keys };
}
const PO_RE = /port-?channel\s?(\d{1,5})/i;
/** 값(문자열 · 포인터 배열 · 객체)에서 'Port-ChannelN' 을 찾는다(길이를 먼저 자른다 — 선형). */
function poNameOf(v) {
  const x = unwrap(v);
  let t = '';
  if (typeof x === 'string') t = x;
  else if (Array.isArray(x)) t = x.slice(0, 16).map((y) => (typeof y === 'string' ? y : '')).join('/');
  else if (isObj(x)) { try { t = JSON.stringify(x); } catch { t = ''; } }
  const m = PO_RE.exec(String(t).slice(0, 512));
  return m ? `Port-Channel${m[1]}` : null;
}
/** 포트 채널 소속(…/lag/input/config/cli/phyIntf 등) → { members: Map(물리 포트 → 'Port-ChannelN') | null, keys }. 소속 없는 포트는 넣지 않는다. */
export function parseLagMembers(text) {
  const { entities, format, keys } = entitiesOf(text);
  // 포인터만 든 응답(포트 노드 하나 — `lag: {ptr}`)은 entitiesOf 가 개체로 세지 않는다 — 그때도 아래 훑기로 본다.
  if (notRead(format, entities)) { const raw = rawLagScan(text); return raw.seen ? { members: raw.members, keys } : { members: null, keys }; }
  const members = new Map(); let seen = 0;
  for (const [name, f] of entities) {
    if (!/^(ethernet|et)\d/i.test(String(name))) continue;
    // 반증 E1: 채널 소속 표(lag/…/phyIntf)에 포트 개체가 있으면 그 표는 읽은 것이다 — 소속 칸이 없는 포트는 '채널 없음'(null 로 두면 연속 실패 차단이 그 CVP 의 소속 읽기를 멈췄다).
    seen++;
    let po = null; let hasField = false;
    // 평면화된 키(포인터는 'lag.ptr.3' 처럼 펼쳐진다)의 **어느 조각이든** lag · channel 이면 그 값을 본다.
    for (const [k, v] of Object.entries(isObj(f) ? f : {})) {
      if (!/(^|\.)(lag|lagintf|lagid|portchannel|channelgroup|channel)(\.|$)/i.test(k.slice(0, 128))) continue;
      hasField = true;
      po = poNameOf(v);
      if (po) break;
    }
    if (po) members.set(str(name, 64), po);
  }
  // entitiesOf 는 포인터 값을 필드로 세지 않는다(없는 개체를 지어내지 않게) — 소속이 포인터(`{ptr:[…,'Port-Channel10']}`)로 오면 위에서 못 본다.
  //   그래서 알림을 한 번 더 훑어 '포트 이름 개체의 lag·channel 갱신' 값만 본다(값은 512자로 잘라 정규식 — 선형).
  const raw = rawLagScan(text);
  for (const [port, po] of raw.members) if (!members.has(port)) members.set(port, po);
  if (!seen && !raw.seen) return { members: null, keys };
  return { members, keys };
}
const PORT_NAME_RE = /^(ethernet|et)\d[\d/]*$/i;
const LAG_FIELD_RE = /^(lag|lagintf|lagid|portchannel|channelgroup|channel)$/i;   // 반증 E6: 칸 이름 전체 일치('flags' 가 'lag' 에 맞지 않게)
function rawLagScan(text) {
  const members = new Map(); let seen = 0;
  let values = [];
  try { values = splitJsonStream(text).values; } catch { return { members, seen }; }
  for (const v of values) {
    if (!isObj(v) || !Array.isArray(v.notifications)) continue;
    for (const n of v.notifications.slice(0, 20_000)) {
      if (!isObj(n) || !isObj(n.updates)) continue;
      const segs = typeof n.path === 'string' ? n.path.split('/').filter(Boolean) : Array.isArray(n.path_elements) ? n.path_elements.filter((x) => typeof x === 'string') : [];
      const tail = segs.length ? decodeSeg(segs[segs.length - 1]) : '';
      for (const [k, u] of Object.entries(n.updates)) {
        const val = isObj(u) && Object.hasOwn(u, 'value') ? u.value : u;
        let port = null; let po = null;
        if (PORT_NAME_RE.test(tail) && LAG_FIELD_RE.test(String(k))) { port = tail; po = poNameOf(isObj(val) && val.ptr ? val.ptr : val); }
        // 컬렉션의 포트별 포인터(`Ethernet1: {ptr:[…/phyIntf/Ethernet1]}`)는 소속 값이 아니다 — 세지 않는다(세면 빈 맵으로 '읽음' 이 되어 포인터를 따라가지 않는다).
        else if (PORT_NAME_RE.test(String(k)) && isObj(val) && ptrSegs(val) == null) {
          let t = ''; try { t = JSON.stringify(val).slice(0, 512); } catch { t = ''; }
          if (/"(lag|lagIntf|lagId|portChannel|channelGroup|channel)"/i.test(t)) { port = String(k); po = poNameOf(t); }
        }
        if (port) { seen++; if (po && members.size < 4096) members.set(str(port, 64), po); }
      }
    }
  }
  return { members, seen };
}
const MLAG_PREFIX = /^(mlagstate|mlagnegotiationstatus|negotiationstatus|negstatus|linkstate|mlaglinkstatus|peerlinkstatus|intfoper|link)/i;
const mlagWord = (v) => { const x = unwrap(v); if (x == null || x === '' || (typeof x !== 'string' && typeof x !== 'boolean')) return null; const s0 = String(x).trim(); const c = s0.replace(MLAG_PREFIX, '').replace(/^[\s_:-]+/, ''); return (c || s0).slice(0, 32).toLowerCase(); };
/**
 * MLAG 상태(…/Sysdb/mlag/status) → { status: { state, negotiation, peerLink, peerLinkState, domain, localIntf } | null, keys }.
 *   필드가 하나도 없으면 null('못 읽음'). 'disabled' 는 MLAG 를 쓰지 않는 장비다(문제가 아니다 — 판정은 cvp/redundancy.js).
 */
export function parseMlag(text) {
  const { entities, format, keys } = entitiesOf(text);
  if (notRead(format, entities)) return { status: null, keys };
  const f = {};
  for (const [, x] of entities) Object.assign(f, isObj(x) ? x : {});
  const out = {
    state: mlagWord(pick(f, ['mlagState', 'state', 'operState'])),
    negotiation: mlagWord(pick(f, ['negotiationStatus', 'negStatus', 'mlagNegotiationStatus'])),
    peerLink: (() => { const v = unwrap(pick(f, ['peerLink', 'peerLinkIntf', 'peerLinkName'])); return typeof v === 'string' ? str(v, 64) : poNameOf(v); })(),
    peerLinkState: mlagWord(pick(f, ['peerLinkStatus', 'peerLinkState', 'mlagLinkStatus'])),
    domain: (() => { const v = unwrap(pick(f, ['domainId', 'domain'])); return typeof v === 'string' || typeof v === 'number' ? str(String(v), 64) : null; })(),
    localIntf: (() => { const v = unwrap(pick(f, ['localInterface', 'localIntf', 'localIntfId'])); return typeof v === 'string' ? str(v, 64) : null; })(),
  };
  // v3.42(A2-F9): 엣지 정제(cvpEdge.cleanInfo)와 같은 조건 — 상태 · 협상 · 피어 링크 중 하나도 없으면 '못 읽음'(도메인만 있는 응답이 로컬에서는 '확인 불가', 중앙에서는 '못 읽음' 으로 갈렸다).
  if (!out.state && !out.negotiation && !out.peerLinkState && !out.peerLink) return { status: null, keys };
  return { status: out, keys };
}

/*
 * v2.649 — 인터페이스 세부 정보(CVP 'Interfaces › Ethernet' 화면의 열: Duplex · Forwarding Model · Burned-in MAC · MTU · 원래 상태 문자열).
 *   ⚠ 필드 이름(duplex·forwardingModel·burnedInAddr·mtu)은 EOS Sysdb intfStatus 의 관용 이름으로 **추정**했다(실장비 미확인 — docs/CVP.md §16).
 *   못 읽은 값은 null 이다(빈 칸을 'Full' 같은 값으로 지어내지 않는다). 열거형 접두(duplexFull·intfForwardingModelBridged)는 떼어 사람이 읽는 말로.
 */
const ENUM_PREFIX = /^(duplex|intfforwardingmodel|forwardingmodel|link|intfoper)/i;
/** 'duplexFull' → 'full' · 'intfForwardingModelBridged' → 'bridged' · 모르면 원문(소문자) · 없으면 null. */
export function enumWord(v) {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).trim();
  if (!s) return null;
  const core = s.replace(ENUM_PREFIX, '').replace(/^[\s_:-]+/, '');
  return (core || s).slice(0, 48).toLowerCase();
}
const MAC_RE = /^[0-9a-f]{1,2}([:.-][0-9a-f]{1,4}){2,5}$/i;
export function intfDetailOf(f, operRaw) {
  const mac = unwrap(pick(f, ['burnedInAddr', 'burnedInAddress', 'hardwareAddr', 'addr', 'macAddr', 'macAddress']));
  const mtu = numOrNull(unwrap(pick(f, ['mtu', 'l3Mtu', 'maxMtu'])));
  return {
    duplex: enumWord(unwrap(pick(f, ['duplex', 'duplexMode']))),
    fwdModel: enumWord(unwrap(pick(f, ['forwardingModel', 'fwdModel']))),
    mac: typeof mac === 'string' && MAC_RE.test(mac.trim()) ? mac.trim().toLowerCase() : null,
    mtu: mtu != null && mtu > 0 && mtu < 100_000 ? Math.round(mtu) : null,
    operRaw: operRaw == null || (typeof operRaw !== 'string' && typeof operRaw !== 'number') ? null : str(String(operRaw), 48),
  };
}

/**
 * v2.649 — 인터페이스 설정 노드(`…/intfConfig/<포트>`)에서 설명을 읽는다(순수). 반환 Map(name → 설명 문자열) 또는 null(못 읽음).
 *   설명 필드가 있는 개체만 센다 — 빈 문자열은 '설명 없음' 으로 그대로 담는다(못 읽은 것과 구분).
 */
export function parseIntfConfig(text) {
  const { entities, format, keys } = entitiesOf(text);
  if (notRead(format, entities)) return { descs: null, keys };
  const descs = new Map();
  for (const [name, f] of entities) {
    // pick 은 빈 문자열을 건너뛴다 — 여기서는 '' 이 '설명 없음' 이라는 값이므로 키를 직접 찾는다.
    const k = Object.keys(isObj(f) ? f : {}).find((x) => /^(description|desc)$/i.test(x.split('.').pop()));
    if (k === undefined) continue;
    const d = unwrap(f[k]);
    if (d !== null && d !== undefined && typeof d !== 'string' && typeof d !== 'number') continue;
    descs.set(str(name, 64), d == null ? '' : str(String(d), 200));
  }
  if (!descs.size) return { descs: null, keys };
  return { descs, keys };
}

/** 포트 목록에 설명을 입힌다(순수) — 설정에서 읽은 값이 먼저, 없으면 상태 노드 값. 둘 다 없으면 null(못 읽음). */
export function mergeIntfConfig(ports, descs) {
  if (!Array.isArray(ports)) return ports;
  if (!(descs instanceof Map)) return ports;
  return ports.map((p) => (descs.has(p.name) ? { ...p, desc: descs.get(p.name) } : p));
}

/**
 * v2.649 — 트랜시버 종류(CVP 'Transceiver Type' 열). 'xcvr1000BaseT' → '1000BASE-T' · 'xcvr25GBaseSr' → '25GBASE-SR'.
 *   ⚠ 필드 이름(mediaType 등)과 열거형 표기는 추정이다. 모르는 형태는 원문 그대로(지어내지 않는다).
 */
export function xcvrTypeText(v) {
  if (v == null || (typeof v !== 'string' && typeof v !== 'number')) return null;
  const raw = String(v).trim();
  if (!raw) return null;
  const core = raw.replace(/^(xcvrmediatype|xcvrmedia|mediatype|xcvr)[\s_:-]*/i, '');
  if (!core || /^(unknown|none)$/i.test(core)) return null;
  const up = core.replace(/[\s_]+/g, '').toUpperCase();
  const m = /^(\d+(?:\.\d+)?[GM]?)BASE-?([A-Z0-9]+)$/.exec(up);
  return m ? `${m[1]}BASE-${m[2]}` : raw.slice(0, 48);
}

/**
 * 누적 카운터 파서 → Map(name → {inOctets,outOctets,inErrors,outErrors}) 또는 null.
 * 값이 없는 필드는 null 이다(0 을 지어내지 않는다).
 */
export function parseCounters(text) {
  const { entities, format, keys, droppedFields } = entitiesOf(text);
  if (notRead(format, entities)) return { counters: null, keys };
  const counters = new Map();
  for (const [name, f] of entities) {
    const c = {
      inOctets: numOrNull(pick(f, ['inOctets', 'inBytes', 'ifInOctets', 'ifHCInOctets'])),
      outOctets: numOrNull(pick(f, ['outOctets', 'outBytes', 'ifOutOctets', 'ifHCOutOctets'])),
      inErrors: numOrNull(pick(f, ['inErrors', 'inErrorsTotal', 'ifInErrors', 'inTotalErrors'])),
      outErrors: numOrNull(pick(f, ['outErrors', 'outErrorsTotal', 'ifOutErrors', 'outTotalErrors'])),
      // v2.922(3a): 포트 드롭(discards) — 필드 이름은 **추정**(Arista 공식 경로 미확인 · 설계 PROFILES §10 정직 기록). 못 읽으면 null(0 아님).
      inDiscards: numOrNull(pick(f, ['inDiscards', 'inDiscardsTotal', 'ifInDiscards', 'inTotalDiscards', 'inDroppedPkts'])),
      outDiscards: numOrNull(pick(f, ['outDiscards', 'outDiscardsTotal', 'ifOutDiscards', 'outTotalDiscards', 'outDroppedPkts'])),
    };
    if (Object.values(c).every((x) => x == null)) continue; // 카운터 필드가 없는 개체는 세지 않는다
    counters.set(str(name, 64), c);
  }
  if (!counters.size && entities.size) return { counters: null, keys };
  return { counters, keys, droppedFields };
}

/**
 * 두 표본 시각의 간격이 누적 카운터 차이에 쓸 만한가 — 0 초과이고 (주기 × 3 + 직전 실행 소요) 이하.
 * portDelta(포트)와 cpuPctFromCounters(CPU)가 **같은 한계**를 쓴다(v2.731 A2-04 — 한 장비 안에서 CPU 만 긴 공백 평균을 내지 않게).
 * 시각을 못 읽었으면 false.
 */
export function counterGapOk(prevAt, curAt, intervalMs, slackMs = 0) {
  if (prevAt == null || curAt == null) return false;
  const gapMs = Number(curAt) - Number(prevAt);
  const slack = Number(slackMs);
  const lim = Math.max(1, Number(intervalMs) || 0) * 3 + (Number.isFinite(slack) && slack > 0 ? slack : 0);
  return Number.isFinite(gapMs) && gapMs > 0 && gapMs <= lim;
}

/**
 * 표본 한 행이 덮는 시간(ms) 정제(v3.88 — 덮음 재설계 A). 정수 1ms ~ SPAN_MS_MAX 만 · 아니면 null(모름 — 0 이 아니다).
 *   로컬 저장 · 엣지 push 정제(central/cvpEdge.js) · 적재(db.insertSample)가 같은 판정을 쓴다. 상한 4일 = 간격 한계(주기 × 3 + 실행 소요)를 주기 상한(24시간)에서도
 *   넘는다(점검 B4-9: 하루였을 때 주기를 24시간으로 두면 새 표본도 '추정' 이 됐다). 읽는 쪽(portWindowSums)이 더 오래된 저장 행까지의 간격으로 다시 자른다.
 */
export const SPAN_MS_MAX = 4 * 86_400_000;
export function sampleSpanMs(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 1 && n <= SPAN_MS_MAX ? Math.round(n) : null;
}

/**
 * 두 표본 사이 델타(순수 — 테스트 고정).
 *  · 첫 표본(prev 없음) → null  · 음수 델타(카운터 리셋) → null  · 간격이 0 이하거나 주기의 3배 초과 → null
 *  · 사용률은 **방향별** — in_bps / speed, out_bps / speed(rx+tx 합을 한 방향 속도로 나누지 않는다 — v2.590 F9).
 *    속도를 모르면 null. 100% 를 넘으면(카운터·속도 불일치) null(클램프하지 않는다 — v2.578).
 * @param {{at:number, c:{inOctets,outOctets,inErrors,outErrors}}|null} prev
 * @param {{at:number, c:object}} cur
 * @param {number|null} speed  bps
 * @param {number} intervalMs  설정 주기(간격 비정상 판정 기준)
 * @param {number} [slackMs]    간격 한계에 더할 직전 실행 소요(v2.611 COL2611-08 — 표본 간격 = 주기 + 실행 시간)
 *  · spanMs(v3.88 통신 경로 점검 — 덮음 재설계): 이 차이가 덮는 실제 시간(직전 표본 → 이번 표본 ms). 간격이 쓸 만할 때만 — 첫 표본 · 공백이면 null.
 *    표본 행에 함께 저장해 '표본이 기간을 얼마나 덮었나' 를 설정 주기로 추정하지 않고 잰다(실제 간격 = 주기 + 실행 시간 · 주기 변경 — 점검 A R3-1).
 */
export function portDelta(prev, cur, speed, intervalMs, slackMs = 0) {
  const out = { inBps: null, outBps: null, inUtil: null, outUtil: null, inErr: null, outErr: null, inDrop: null, outDrop: null, spanMs: null, reason: null };
  if (!prev || !prev.c) { out.reason = 'first'; return out; }
  if (!counterGapOk(prev.at, cur?.at, intervalMs, slackMs)) { out.reason = 'gap'; return out; }
  const gapMs = Number(cur.at) - Number(prev.at);
  out.spanMs = Math.round(gapMs);
  const sec = gapMs / 1000;
  const d = (a, b) => (a == null || b == null ? null : (b - a < 0 ? null : b - a));
  const inO = d(prev.c.inOctets, cur.c.inOctets);
  const outO = d(prev.c.outOctets, cur.c.outOctets);
  if ((prev.c.inOctets != null && cur.c.inOctets != null && inO == null) || (prev.c.outOctets != null && cur.c.outOctets != null && outO == null)) out.reason = 'reset';
  out.inBps = inO == null ? null : Math.round((inO * 8) / sec);
  out.outBps = outO == null ? null : Math.round((outO * 8) / sec);
  out.inErr = d(prev.c.inErrors, cur.c.inErrors);
  out.outErr = d(prev.c.outErrors, cur.c.outErrors);
  out.inDrop = d(prev.c.inDiscards, cur.c.inDiscards);   // v2.922 — 못 읽은 카운터는 null(드롭 0 이 아니다)
  out.outDrop = d(prev.c.outDiscards, cur.c.outDiscards);
  const sp = Number(speed);
  const util = (bps) => {
    if (bps == null || !Number.isFinite(sp) || sp <= 0) return null;
    const p = (bps / sp) * 100;
    return p > 100 ? null : Math.round(p * 100) / 100;
  };
  out.inUtil = util(out.inBps);
  out.outUtil = util(out.outBps);
  return out;
}

/* ── BGP ───────────────────────────────────────────────────────────────── */

/**
 * BGP 피어 파서 → { peers:[{peer,asn,vrf,state,prefixes}]|null, summary:{peers,established,down,prefixes}|null }.
 * prefixes 합계는 **읽은 피어가 하나라도 있을 때만**(전부 모르면 null). 전체 RIB 는 수집하지 않는다(docs/CVP.md).
 */
export function parseBgp(text, { max = PEER_MAX } = {}) {
  const { entities, format, keys, droppedFields } = entitiesOf(text);
  if (notRead(format, entities)) return { peers: null, summary: null, keys, truncated: 0 };
  const peers = []; let truncated = 0; let unrecognized = 0;
  for (const [name, f] of entities) {
    const stateRaw = pick(f, ['bgpPeerState', 'peerState', 'state', 'bgpState', 'sessionState', 'peerSessionState']);
    // v2.644: 실장비의 `vrfBgpPeerAfiSafiStateTable` 은 VRF → 피어 → 값 구조이고 피어 값에 세션 상태·AS 가 없을 수 있다(추정 —
    //   필드명은 아직 보지 못했다). 피어 키 아래 **VRF 이름 외의 필드가 하나라도 있으면** 피어로 센다 — 상태는 모름(unknown)으로 남는다.
    //   VRF 이름만 있는 개체(포인터만 가진 중간 단계)는 세지 않는다.
    const ownFields = Object.keys(f).filter((k) => !['vrfName', 'vrf', 'name'].includes(k));
    const peerTable = typeof stateRaw === 'undefined' && pick(f, ['bgpPeerAs', 'peerAs', 'remoteAs', 'peerAddress', 'bgpPeerAddr']) === undefined;
    if (peerTable && !(Object.hasOwn(f, 'vrfName') && ownFields.length)) { unrecognized++; continue; }
    if (peers.length >= max) { truncated++; continue; }
    const state = str(stateRaw ?? '', 32);
    peers.push({
      peer: str(pick(f, ['peerAddress', 'bgpPeerAddr', 'peer']) ?? name, 64),
      asn: str(pick(f, ['bgpPeerAs', 'peerAs', 'asn', 'remoteAs']) ?? '', 16),
      vrf: str(pick(f, ['vrf', 'vrfName']) ?? '', 64),
      state,
      prefixes: numOrNull(pick(f, ['bgpPeerPrefixesReceived', 'prefixesReceived', 'prefixReceived', 'prefixAccepted', 'bgpPeerPrefixAccepted', 'prefixesAccepted', 'acceptedPrefixes', 'numPrefixes', 'prefixCount'])),
    });
  }
  if (!peers.length && unrecognized) return { peers: null, summary: null, keys, truncated: 0 };
  return { peers, summary: bgpSummary(peers), keys, truncated, droppedFields };
}

/**
 * BGP 피어 상태 → 'established'|'down'|'unknown'(v2.630 감사 A2-03).
 * 예전에는 'established' 가 아닌 비어 있지 않은 값을 전부 down 으로 셌다 — BGP4-MIB 이름(bgpPeerState)으로 오는 값은
 * **정수**(6=established)라 정상 피어가 전부 down 이 되고, 'unknown'·'n/a' 도 down 이었다(확인 불가를 장애로).
 * down 은 FSM 의 비-established 상태(idle·connect·active·opensent·openconfirm, 숫자 1~5)만이고 나머지는 unknown 이다
 * (linkWord 와 같은 원칙). ⚠ 실장비 CVP 응답 형식은 확인하지 못했다 — 관용 표기와 MIB 숫자를 둘 다 받는다.
 */
export function bgpStateWord(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return 'unknown';
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (n === 6) return 'established';
    if (n >= 1 && n <= 5) return 'down';
    return 'unknown';
  }
  if (/established/.test(s)) return 'established';
  if (/^(bgp[_-]?)?(state[_-]?)?(idle|connect|active|open[_\s-]?sent|open[_\s-]?confirm)\b/.test(s)) return 'down';
  return 'unknown';
}

export function bgpSummary(peers) {
  if (!Array.isArray(peers)) return null;
  let established = 0; let down = 0; let unknown = 0; let pSum = 0; let pKnown = 0;
  for (const p of peers) {
    const w = bgpStateWord(p?.state);
    if (w === 'established') established++;
    else if (w === 'down') down++;
    else unknown++;
    if (p?.prefixes != null) { pSum += p.prefixes; pKnown++; }
  }
  // v2.612 COL2612-04: prefix 수를 모르는 피어 수를 함께 준다 — 있으면 prefixes 는 '최소' 값이다(부분 합을 전체라 말하지 않는다).
  // v2.630 A2-03: 상태를 알 수 없는 피어는 established 에도 down 에도 넣지 않고 따로 센다(stateUnknown).
  return { peers: peers.length, established, down, ...(unknown ? { stateUnknown: unknown } : {}), prefixes: pKnown ? pSum : null, prefixesUnknown: peers.length - pKnown };
}

/**
 * 포트 목록 → {total, up, down}(null 이면 null). **down 은 '관리상 켜져 있는데 링크가 내려간' 포트만**이다 —
 * 쓰지 않는(admin down·미연결) 포트까지 세면 정상 장비가 수십 개의 'down' 을 가진 것처럼 보인다. admin 을 모르면 세지 않는다.
 */
export function portsSummary(ports) {
  if (!Array.isArray(ports)) return null;
  let up = 0; let down = 0; let noLink = 0;
  for (const p of ports) {
    if (p?.oper === 'up') up++;
    else if (p?.oper === 'down' && p?.admin === 'up') down++;
    else if (p?.oper === 'nolink') noLink++;   // v2.630 A2-02: 미연결·트랜시버 없음 — down 이 아니다(개수는 밝힌다)
  }
  return { total: ports.length, up, down, ...(noLink ? { noLink } : {}) };   // 없으면 필드 자체를 싣지 않는다(기존 모양 호환)
}

/* ── v2.641: CPU·메모리 ─────────────────────────────────────────────────── */

/**
 * CPU 사용률 파서(순수). ⚠ 경로·필드는 추정이다(TerminAttr 가 올리는 Linux /proc 관용 이름 — user·system·idle·iowait…).
 *   값이 **퍼센트**(합 90~110)면 바로 `pct = 100 − (idle + iowait)` 이고(iowait 를 busy 로 세면 디스크 대기 중인 장비가 100% 로
 *   보인다 — v2.550 규약), **누적 카운터**(합이 더 크다)면 `counters:{busy,total}` 만 주고 두 표본의 차이는 호출자(폴러)가 계산한다.
 *   필드가 없으면 null(0% 를 지어내지 않는다).
 * @returns {{ pct:number|null, counters:{busy:number,total:number}|null, keys:string[] }}
 */
export function parseCpu(text) {
  const { entities, format, keys } = entitiesOf(text);
  if (notRead(format, entities)) return { pct: null, counters: null, keys };
  // 첫 개체(보통 'total') 또는 이름에 total 이 들어간 개체.
  let f = null;
  for (const [name, x] of entities) { if (/total|^cpu$|\(root\)|leaf/.test(String(name).toLowerCase()) || !f) f = x; if (/total/i.test(name)) break; }
  if (!f) return { pct: null, counters: null, keys };
  const NAMES = ['user', 'nice', 'system', 'idle', 'iowait', 'irq', 'softirq', 'steal'];
  const v = {};
  for (const n of NAMES) { const x = numOrNull(pick(f, [n])); if (x != null && x >= 0) v[n] = x; }
  const util = numOrNull(pick(f, ['utilization', 'cpuUtilization', 'busy', 'usage']));
  if (v.idle == null) {
    if (util != null && util >= 0 && util <= 100) return { pct: Math.round(util * 10) / 10, counters: null, keys };
    return { pct: null, counters: null, keys };
  }
  const total = Object.values(v).reduce((a, b) => a + b, 0);
  const idle = v.idle + (v.iowait || 0);
  if (!(total > 0)) return { pct: null, counters: null, keys };
  if (total >= 90 && total <= 110) {
    const pct = Math.max(0, Math.min(100, (1 - idle / total) * 100));
    return { pct: Math.round(pct * 10) / 10, counters: null, keys };
  }
  return { pct: null, counters: { busy: total - idle, total }, keys };
}

/**
 * 누적 CPU 카운터 두 개 → 사용률(첫 표본·리셋·간격 0 이면 null — rates.js 규약).
 * ⚠ v2.731 A2-04: 표본 시각을 가진 호출부(poller.applySys)는 **`{ intervalMs, slackMs }` 와 prev.at·cur.at** 을 넘긴다 —
 *   간격이 portDelta 와 같은 한계(주기 × 3 + 직전 실행 소요)를 넘으면 null. 스트리밍이 끊겼다 돌아온 장비의 첫 표본이
 *   '몇 시간 평균' 을 지금 값처럼 적재하던 것(같은 장비의 포트 처리량은 같은 주기에 null)을 막는다.
 *   opts.intervalMs 를 넘기지 않는 호출(단위 테스트)만 간격 판정을 하지 않는다.
 * @param {{busy:number,total:number,at?:number}|null} prev
 * @param {{busy:number,total:number,at?:number}|null} cur
 * @param {{intervalMs?:number, slackMs?:number}} [opts]
 */
export function cpuPctFromCounters(prev, cur, opts = {}) {
  if (!prev || !cur) return null;
  if (opts && opts.intervalMs != null && !counterGapOk(prev.at, cur.at, opts.intervalMs, opts.slackMs)) return null;
  const dt = cur.total - prev.total; const db = cur.busy - prev.busy;
  if (!(dt > 0) || db < 0) return null;
  const p = (db / dt) * 100;
  return p > 100 ? null : Math.round(p * 10) / 10;
}

/**
 * 메모리 파서(순수) — /proc/meminfo 관용 이름. 사용률 = (total − available)/total, available 이 없으면 (total − free − buffers − cached)/total.
 * 단위는 확인하지 못했다(/proc/meminfo 는 kB) — 비율만 단정하고 total 은 원값을 그대로 싣는다(`unit` 은 추정 표시용).
 * @returns {{ pct:number|null, total:number|null, keys:string[] }}
 */
export function parseMemory(text) {
  const { entities, format, keys } = entitiesOf(text);
  if (notRead(format, entities)) return { pct: null, total: null, keys };
  let f = null;
  for (const [, x] of entities) if (pick(x, ['memTotal', 'MemTotal', 'total']) != null) { f = x; break; }
  if (!f) return { pct: null, total: null, keys };
  const total = numOrNull(pick(f, ['memTotal', 'MemTotal', 'total']));
  if (!(total > 0)) return { pct: null, total: null, keys };
  const avail = numOrNull(pick(f, ['memAvailable', 'MemAvailable', 'available']));
  let used = null;
  if (avail != null && avail >= 0 && avail <= total) used = total - avail;
  else {
    const free = numOrNull(pick(f, ['memFree', 'MemFree', 'free']));
    if (free == null) return { pct: null, total, keys };
    const bc = (numOrNull(pick(f, ['buffers', 'Buffers'])) || 0) + (numOrNull(pick(f, ['cached', 'Cached'])) || 0);
    used = total - free - bc;
    if (used < 0) return { pct: null, total, keys };
  }
  return { pct: Math.round((used / total) * 1000) / 10, total, keys };
}

/* ── v2.641: 장비 개요(레거시 인벤토리·수명주기·버그 노출) · 이벤트 ─────────────── */

/** 시각 → epoch ms. ISO 문자열·초·밀리초를 받는다. **1970 년(0 이하)·말이 안 되는 값은 null**(실장비 Resource API 의 bootTime 이
 *  '1970-01-01T00:00:00Z' 였다 — 그것을 믿으면 업타임 56년이 된다). 숫자 문자열은 Date.parse 에 넘기지 않는다(v2.562). */
export function tsOf(v) {
  if (v == null || v === '') return null;
  let ms = null;
  if (typeof v === 'number' || (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim()))) {
    const n = Number(v);
    ms = n > 1e14 ? Math.floor(n / 1e6) : n > 1e11 ? n : n * 1000; // ns · ms · s
  } else if (typeof v === 'string') { const t = Date.parse(v); ms = Number.isFinite(t) ? t : null; }
  else if (isObj(v) && (v.seconds != null)) ms = Number(v.seconds) * 1000;
  if (!Number.isFinite(ms) || ms <= 86_400_000 * 365) return null; // 1971 이전은 '값 없음'
  return Math.round(ms);
}

/**
 * 레거시 인벤토리(`/cvpservice/inventory/devices`) → Map(serial → {mgmtIp, status, complianceCode, complianceIndication,
 *   bootAt, container, ztpMode, mlag}). 필드 이름은 Arista cvprac(get_inventory)이 쓰는 이름이다.
 */
export function parseLegacyInventory(text) {
  const { values } = splitJsonStream(text);
  const out = new Map(); const keys = new Set();
  const visit = (o) => {
    if (!isObj(o)) return;
    const serial = str(o.serialNumber || '', 128);
    if (!serial) return;
    for (const k of Object.keys(o)) if (keys.size < 40) keys.add(k);
    const code = o.complianceCode == null ? '' : str(o.complianceCode, 32);
    out.set(serial, {
      mgmtIp: str(o.ipAddress || '', 64),
      status: str(o.status || '', 32),
      complianceCode: code,
      complianceIndication: str(o.complianceIndication || '', 32),
      bootAt: tsOf(o.bootupTimestamp ?? o.bootupTimeStamp),
      container: str(o.containerName || o.parentContainerName || '', 128),
      ztpMode: o.ztpMode === true || o.ztpMode === 'true' ? true : o.ztpMode === false || o.ztpMode === 'false' ? false : null,
      mlag: o.mlagEnabled === true ? true : o.mlagEnabled === false ? false : null,
      internalVersion: str(o.internalVersion || '', 64),
    });
  };
  for (const v of values) {
    if (Array.isArray(v)) v.forEach(visit);
    else if (isObj(v) && Array.isArray(v.netElementList)) v.netElementList.forEach(visit);
    else visit(v);
  }
  return { map: values.length ? out : null, keys: [...keys] };
}

/** Resource API 스트림(`{"result":{"value":…}}`) → value 목록. 못 읽으면 null. */
function resourceValues(text) {
  const { values } = splitJsonStream(text);
  const out = []; let recognized = false;
  for (const v of values) {
    const list = Array.isArray(v) ? v : [v];
    for (const x of list) if (isObj(x) && isObj(x.result) && isObj(x.result.value)) { recognized = true; out.push(x.result.value); }
  }
  return recognized ? out : (values.length === 0 ? [] : null);
}
const devIdOf = (v) => (isObj(v?.key) ? str(v.key.deviceId || '', 128) : '');

/** 수명주기(lifecycle.v1 DeviceLifecycleSummary) → Map(deviceId → {swEol:{version,endOfSupport}, hwEol, hwEos, hwEoTac, hwEoRma}). */
export function parseLifecycle(text) {
  const vals = resourceValues(text);
  if (vals == null) return { map: null, keys: [] };
  const out = new Map(); const keys = new Set();
  for (const v of vals) {
    const id = devIdOf(v); if (!id) continue;
    for (const k of Object.keys(v)) if (keys.size < 40) keys.add(k);
    const sw = isObj(v.softwareEol) ? v.softwareEol : {};
    const hw = isObj(v.hardwareLifecycleSummary) ? v.hardwareLifecycleSummary : {};
    const d = (x) => (isObj(x) ? tsOf(x.date) : null);
    out.set(id, {
      swEolVersion: str(sw.version || '', 64), swEndOfSupport: tsOf(sw.endOfSupport),
      hwEndOfLife: d(hw.endOfLife), hwEndOfSale: d(hw.endOfSale), hwEndOfTacSupport: d(hw.endOfTacSupport), hwEndOfRma: d(hw.endOfHardwareRmaRequests),
    });
  }
  return { map: out, keys: [...keys] };
}

const EXPOSURE = { HIGHEST_EXPOSURE_NONE: 'none', HIGHEST_EXPOSURE_LOW: 'low', HIGHEST_EXPOSURE_HIGH: 'high' };
/** 버그 노출(bugexposure.v1) → Map(deviceId → {bugCount, cveCount, highestBug, highestCve}). **확인하지 않은(UNACKNOWLEDGED) 것**을 우선한다. */
export function parseBugExposure(text) {
  const vals = resourceValues(text);
  if (vals == null) return { map: null, keys: [] };
  const out = new Map(); const keys = new Set();
  for (const v of vals) {
    const id = devIdOf(v); if (!id) continue;
    for (const k of Object.keys(v)) if (keys.size < 40) keys.add(k);
    const ack = String(v.key?.acknowledgement || '');
    const rec = {
      bugCount: numOrNull(v.bugCount), cveCount: numOrNull(v.cveCount),
      highestBug: EXPOSURE[v.highestBugExposure] || null, highestCve: EXPOSURE[v.highestCveExposure] || null,
      acknowledged: ack === 'ACKNOWLEDGEMENT_ACKNOWLEDGED',
    };
    const prev = out.get(id);
    if (!prev || (prev.acknowledged && !rec.acknowledged)) out.set(id, rec);
  }
  return { map: out, keys: [...keys] };
}

export const EVENT_SEVERITIES = Object.freeze(['critical', 'error', 'warning', 'info', 'debug', 'unknown']);
const SEV = { EVENT_SEVERITY_CRITICAL: 'critical', EVENT_SEVERITY_ERROR: 'error', EVENT_SEVERITY_WARNING: 'warning', EVENT_SEVERITY_INFO: 'info', EVENT_SEVERITY_DEBUG: 'debug' };
export const EVENT_MAX = 2000;

/**
 * 이벤트(event.v1 Event) → { events:[{key, ts, severity, title, desc, type, devices[], ack, updatedAt, deleted}] (최신 순, 상한 EVENT_MAX),
 *   bySeverity, total, truncated }. 필드 이름은 cloudvision-apis event.proto 기준(camelCase JSON). 대상 장비는 components 의
 *   `deviceId` 값에서 뽑는다(없으면 빈 목록 — 지어내지 않는다). **'진행 중(Active)' 여부는 판정하지 않는다** — 스키마에 종료 시각
 *   필드가 없다(delete_time 은 삭제다). 못 읽으면 events=null.
 */
export function parseEvents(text, { max = EVENT_MAX } = {}) {
  const vals = resourceValues(text);
  if (vals == null) return { events: null, bySeverity: null, total: 0, truncated: 0, keys: [] };
  const keys = new Set(); const all = [];
  for (const v of vals) {
    if (!isObj(v?.key)) continue;
    for (const k of Object.keys(v)) if (keys.size < 40) keys.add(k);
    const ts = tsOf(v.key.timestamp);
    const devs = [];
    const comps = Array.isArray(v.components?.components) ? v.components.components : [];
    for (const c of comps) {
      const m = isObj(c?.components) ? c.components : {};
      const id = m.deviceId || m.device || m.serialNumber;
      if (typeof id === 'string' && id && devs.length < 32 && !devs.includes(id)) devs.push(str(id, 128));
    }
    all.push({
      key: str(v.key.key || '', 256), ts,
      severity: SEV[v.severity] || 'unknown',
      title: str(v.title || '', 256), desc: str(v.description || '', 1000), type: str(v.eventType || '', 128),
      devices: devs, ack: v.ack?.ack === true, updatedAt: tsOf(v.lastUpdatedTime), deleted: tsOf(v.deleteTime) != null,
    });
  }
  all.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const bySeverity = Object.fromEntries(EVENT_SEVERITIES.map((k) => [k, 0]));
  for (const e of all) bySeverity[e.severity]++;
  return { events: all.slice(0, max), bySeverity, total: all.length, truncated: Math.max(0, all.length - max), keys: [...keys] };
}

/* ── v2.924(SAN·CVP 설계 B-②) — LLDP 이웃 · MAC 테이블(FDB) ─────────────────────────────────────────────────────────────
 * 호스트 업링크 매칭의 근거를 '포트 설명 일치(보통)' 에서 'LLDP 이웃(확정)' · 'MAC 테이블 학습(높음)' 으로 올린다(cvp/hostMatch.js).
 * ⚠ 경로(`/Sysdb/l2discovery/lldp/status/local/1/portStatus` · `/Smash/bridging/status/smashFdbStatus`)와 필드 이름은 EOS Sysdb/Smash 관용으로
 *   **추정**했다 — 실장비로 확인하지 못했다(다른 텔레메트리와 같은 처지 — 후보 체인 · 원문 표본 · 경로 탐색 표본으로 확인한다).
 *   못 읽으면 null 이고 화면은 '수집 전/못 읽음' 으로 말한다(매칭을 지어내지 않는다).
 */
/** 개체 경로 구분자 — client.js PART_PATH_SEP 와 같은 글자(followPtrs 가 포인터 키를 이 글자로 이어 개체 이름을 짓는다 — 테스트가 대조). */
export const ENTITY_PATH_SEP = ' › ';
export const LLDP_MAX = 512;        // 장비당 이웃 상한
export const FDB_MAX = 4096;        // 장비당 MAC 항목 상한(엣지 push · 중앙 정제가 같은 값)
export const FDB_PORT_MAX = 512;    // 포트당 MAC 상한 — 넘는 포트는 스위치 사이 트렁크로 보고 버린다(개수는 portsOverCap 으로 밝힌다)
/** MAC 정규화 — 콜론·하이픈·점·붙임 어느 표기든 12자 소문자 16진. 아니면 null. */
export const normMac = (v) => { const h = String(v ?? '').slice(0, 64).toLowerCase().replace(/[^0-9a-f]/g, ''); return h.length === 12 ? h : null; };
const MAC_IN_TEXT = /(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}|(?:[0-9a-f]{4}\.){2}[0-9a-f]{4}/i;
const INTF_NAME = /^(ethernet|management|port-channel|vlan|loopback|et|ma|po)[\d/.:]*/i;

/**
 * LLDP 이웃 → { neighbors:[{port, idx, sysName, portId, portDesc, chassisId}] | null, keys, truncated }.
 * 개체 이름은 followPtrs 가 '포트 › remoteSystem › 번호' 로 짓는다 — 첫 조각이 로컬 포트다. 이름에서 포트를 못 찾으면 필드(localPort·intf)를 본다.
 * 이웃 식별 필드(sysName·portId·chassisId)가 하나도 없는 개체는 세지 않는다(컨테이너 · 빈 슬롯).
 */
export function parseLldp(text) {
  const { entities, format, keys } = entitiesOf(text);
  if (notRead(format, entities)) return { neighbors: null, keys };
  const out = [];
  for (const [name, f] of entities) {
    const sysName = str(pick(f, ['sysName', 'systemName']) ?? '', 255);
    const portId = str(pick(f, ['portId']) ?? '', 128);
    const chassisId = str(pick(f, ['chassisId']) ?? '', 128);
    if (!sysName && !portId && !chassisId) continue;
    const segs = String(name).split(ENTITY_PATH_SEP);
    let port = INTF_NAME.test(segs[0]) ? segs[0] : '';
    if (!port) { const p = pick(f, ['localPort', 'localIntf', 'intf', 'interface', 'portName']); port = p == null ? '' : str(p, 64); }
    if (!port) continue;
    out.push({ port: str(port, 64), idx: str(segs.slice(1).join('/') || '0', 64), sysName, portId, portDesc: str(pick(f, ['portDescription', 'portDesc']) ?? '', 200), chassisId });
  }
  if (!out.length && entities.size) return { neighbors: null, keys };
  return { neighbors: out.slice(0, LLDP_MAX), keys, truncated: Math.max(0, out.length - LLDP_MAX) };
}

/**
 * MAC 테이블(FDB) → { entries:[{mac, vlan, port}] | null, keys, truncated, portsOverCap:[{port, macs}], total }.
 * ⚠ entitiesOf 를 쓰지 않는다 — FDB 항목의 키는 `{fid, addr}` 같은 **복합 객체**라 updKey(첫 스칼라 = VLAN)로 이름을 지으면 같은 VLAN 의 MAC 이
 *   전부 한 개체로 합쳐진다. update 마다 값 + 키 객체를 함께 펼쳐 읽는다. 알림 형식이 아니면 entitiesOf 로 떨어진다.
 * 포트당 MAC 이 FDB_PORT_MAX 를 넘는 포트(스위치 사이 트렁크)는 버리고 portsOverCap 으로 밝힌다 — 그 포트는 모든 호스트의 MAC 을 배워 매칭 근거가 아니다.
 */
export function parseFdb(text) {
  const all = [];
  const keysSeen = new Set();
  const take = (name, f) => {
    for (const k of Object.keys(f)) if (keysSeen.size < 40) keysSeen.add(k.split('.').pop());
    let mac = normMac(pick(f, ['addr', 'macAddr', 'macAddress', 'mac', 'address', 'ethAddr']));
    if (!mac) { const m = MAC_IN_TEXT.exec(String(name).slice(0, 128)); mac = m ? normMac(m[0]) : null; }
    const pv = pick(f, ['intf', 'interface', 'intfId', 'port']);
    const port = pv == null ? '' : str(pv, 64);
    if (!mac || !port) return;
    const vl = numOrNull(pick(f, ['fid', 'vlanId', 'vlan', 'vid']));
    all.push({ mac, vlan: vl != null && vl >= 0 && vl <= 4095 ? Math.trunc(vl) : null, port });
  };
  const { values } = splitJsonStream(text);
  let format = null; let updates = 0;
  // v2.924(반증 L-4): 알림을 시각 순으로 적용하고 같은 update 키는 **마지막 값**으로, deletes 는 지운다(entitiesOf 와 같은 규칙) —
  //   예전에는 첫 값을 남겨 다른 포트로 옮긴 MAC 이 옛 포트에, 지워진 MAC 이 그대로 남았다(재현).
  const latest = new Map();   // update 키 → [name, fields]
  const notes = [];
  for (const v of values) if (isObj(v) && Array.isArray(v.notifications)) { format = 'notifications'; pushAll(notes, v.notifications); }
  for (const n of byTimestamp(notes)) {
    if (!isObj(n)) continue;
    // deletes 는 키 배열 또는 updates 와 같은 모양의 맵(키 → {key}) 둘 다 받는다(판본마다 다를 수 있다 — 추정).
    const dels = Array.isArray(n.deletes) ? n.deletes : isObj(n.deletes) ? Object.keys(n.deletes) : [];
    for (const d of dels) if (typeof d === 'string' || typeof d === 'number') latest.delete(String(d));
    if (!isObj(n.updates)) continue;
    for (const [k, u] of Object.entries(n.updates)) {
      updates++;
      const raw = isObj(u) && Object.hasOwn(u, 'value') ? u.value : u;
      if (ptrSegs(raw) != null) continue;
      const val = unwrap(raw);
      if (!isObj(val)) continue;
      const kf = isObj(u) && isObj(u.key) ? flatten(u.key, 'key') : {};
      if (!latest.has(k) && latest.size > FDB_MAX * 4) continue;   // 상한의 4배를 넘으면 새 키는 더 받지 않는다(포트당 상한 판정에 충분)
      latest.set(k, [k, { ...kf, ...flatten(val) }]);
    }
  }
  for (const [name, f] of latest.values()) take(name, f);
  if (!format) {
    const r = entitiesOf(text);
    if (notRead(r.format, r.entities)) return { entries: null, keys: r.keys };
    format = r.format;
    for (const [name, f] of r.entities) take(name, f);
  } else if (!updates) return { entries: null, keys: [] };
  if (!all.length) return { entries: null, keys: [...keysSeen] };
  const perPort = new Map();
  for (const e of all) perPort.set(e.port, (perPort.get(e.port) || 0) + 1);
  const overCap = [...perPort].filter(([, n]) => n > FDB_PORT_MAX).map(([port, macs]) => ({ port, macs }));
  const over = new Set(overCap.map((x) => x.port));
  const kept = all.filter((e) => !over.has(e.port));
  return { entries: kept.slice(0, FDB_MAX), keys: [...keysSeen], truncated: Math.max(0, kept.length - FDB_MAX), portsOverCap: overCap.slice(0, 64), total: all.length };
}
