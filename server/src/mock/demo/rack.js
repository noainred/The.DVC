/**
 * mock/demo/rack.js — 데모(DATA_SOURCE=mock) 랙 실장도 원장(2026-12-03 사용자 요청 'mock 데이터 빠졌는데 추가해줘' · 선택 '시연 규모 전부').
 *
 * 예전 데모에서는 랙 실장도(#/tools/rack)가 통째로 비어 있었다(원장 0 — 법인 목록만 보였다). 여기서 **원장을 한 번도 쓰지 않은 설치본에만** 한 번
 * 시연 규모(법인 30곳 · 물리 서버 1,200대 — ESXi 650 + 베어메탈 550)의 원장을 넣는다:
 *   · 법인마다 데이터센터 1~2곳(서버 60대 이상이면 본센터 · 백업센터) · 데이터센터마다 전산실 1~2곳(서버 48대 넘으면 둘).
 *   · 서버 랙(42U · AI/HPC 센터는 48U): 맨 위 패치 패널(뒤) + 케이블 정리대(앞) · ToR 스위치 2대 · OOB 스위치 1대 · 그 아래 서버(이름 순 —
 *     역할끼리 모인다). 랙 하나에 운전 전력 12kW · 서버 칸 36U(48U 랙은 42U)까지 — 넘으면 다음 랙.
 *   · 서버는 **iDRAC 등록부의 데모 서버(`mock-`)를 서비스 태그로** 놓는다 — 랙 화면이 그 서버의 상태 · 전원 · 부품을 잇는다(연결됨).
 *     법인 판정은 랙 조회와 같은 함수(`rack/layout.js serverCorpOf`) · 태그 판정도 같다(`rack/material.js cleanTag` · `usableTag`).
 *   · 네트워크 랙(전산실마다): 스파인 2 · OOB 집선 · 콘솔 서버, 본 전산실에는 경계 섀시(추가 시리얼 = 슈퍼바이저 · 라인 카드) · 코어 · 방화벽 2.
 *   · 스토리지 랙(본 전산실): 데모 스토리지 장비와 **같은 이름**(`storage.js demoStorageRackSpecs`) — 아이실론은 4노드 섀시마다 추가 시리얼(노드) ·
 *     Unity · PowerStore 는 본체 + 확장 선반. SAN 스위치는 SAN 데모와 같은 이름 · 시리얼(`sanswitch.js planSanDemo`) — vCenter 없는 법인은 팹 A/B 두 대.
 *   · 일부러 남기는 것(화면의 각 상태가 보이게): 서버 약 3% 미배치 · 법인마다 반납 대기 서버 1대(등록부에 없는 시리얼 — '미연결') ·
 *     짝수 법인에 시리얼 미기재 서버 1대 · 큰 전산실에 빈 예비 랙 · 운전 전력 · 무게를 비운 장비 몇 대('몇 대 중 몇 대') ·
 *     관리자 전용 메모 몇 건 · 법인마다 iDRAC 주소를 이름에 적은 서버 1대(조회 계정에는 가려 보인다 — 가림 시연).
 *   · ⚠ U 높이는 근사다 — 블레이드(MX760c) · 슬레드(C6620)는 원장에 섀시 슬롯 모델이 없어 1U 로 놓는다.
 *
 * 규칙(flags.js 머리말 · svcinv.js 와 같다): mock 모드에서만 · **원장이 한 번도 쓰이지 않았을 때만**(데이터센터 · 판 · 이력 · 랙 종류가 모두 없다) ·
 *   한 번 끝나면 다시 넣지 않는다(관리자가 지운 데모 원장을 되살리지 않는다 — rack_meta demoSeed) · 장비에 접속하지 않는다 · 결정적(demoHash).
 *   넣기는 법인마다 트랜잭션 하나 + 사이 양보(`rack/db.js demoSeedCorp` — 장비마다 쓰면 판이 수천 개 쌓인다). 중단되면 남은 법인을 이어서 넣는다.
 *   준비(스냅샷 · 법인 할당 · 등록부의 데모 서버)가 아직이면 아무것도 표시하지 않고 다음 호출이 다시 본다(기동 감시 `startRackDemoWatch` · 랙 조회).
 *   실서비스(mock 아님)로 바뀌면 **사람 손이 닿지 않은 법인만** 걷어 낸다(`purgeRackDemoIfLive` — 저장된 데이터 소스를 모르면 지우지 않는다 · 감사).
 *   사람 손이 닿아 남긴 법인은 남은 데모 장비 대수를 목록 응답(`demoLeft` — `rack/db.js demoLeftByCorp`)으로 화면에 알린다(반증 D5 — 사람 자료를 지우지 않고 섞임을 밝힌다).
 */
import { isMockMode, demoHash } from './flags.js';
import { dataSourceUnread } from '../../runtime-settings.js';
import { logAudit } from '../../audit.js';
import { cleanPlaceInput, cleanRackInput, placementIssue, serialKeyOf, serverCorpOf } from '../../rack/layout.js';
import { cleanTag, usableTag } from '../../rack/material.js';
import * as R from '../../rack/db.js';
import { config } from '../../config.js';
import { fileMissing } from '../../util/fileMissing.js';
import { yieldTurn } from '../../util/timeSlice.js';

const pad2 = (n) => String(n).padStart(2, '0');
/** 등록부 주소('https://10.1.2.3' · '10.1.2.3:443')에서 호스트만 — 이름에 적는 iDRAC 주소(가림 시연)가 스킴 · 포트 없이 보이게. 못 읽으면 ''. */
const hostOnly = (h) => { const t = String(h || '').trim(); if (!t) return ''; try { return new URL(t.includes('://') ? t : `https://${t}`).hostname; } catch { return ''; } };
const yieldNow = () => yieldTurn();

/** 랙 종류(전 법인 공용 — 이름으로 찾는다). */
export const DEMO_RACK_TYPES = Object.freeze([
  { name: '42U 표준 랙(600×1200)', heightU: 42, widthMm: 600, depthMm: 1200 },
  { name: '48U 고밀도 랙(800×1200)', heightU: 48, widthMm: 800, depthMm: 1200 },
  { name: '42U 네트워크 랙(800×1000)', heightU: 42, widthMm: 800, depthMm: 1000 },
]);
const T42 = DEMO_RACK_TYPES[0].name;
const T48 = DEMO_RACK_TYPES[1].name;
const TNET = DEMO_RACK_TYPES[2].name;

/**
 * 모델 → U · 정격 · 운전 전력(W) · 무게(kg). 값은 시연용 근사(제조사 표의 대략적인 크기)다 — 블레이드 · 슬레드는 1U 로 둔다(머리말).
 * 모르는 모델은 2U 로 둔다(데모가 아는 모델만 쓰므로 실제로는 걸리지 않는다 — 시험이 고정).
 */
const MODEL = {
  'PowerEdge R650': [1, 1100, 380, 21], 'PowerEdge R650xs': [1, 800, 300, 19], 'PowerEdge R660': [1, 1100, 410, 21],
  'PowerEdge R6625': [1, 1400, 560, 22], 'PowerEdge MX760c': [1, 1600, 620, 9], 'PowerEdge C6620': [1, 900, 520, 8],
  'PowerEdge R750': [2, 1400, 520, 28], 'PowerEdge R750xa': [2, 2400, 1350, 30], 'PowerEdge R760': [2, 1400, 560, 28],
  'PowerEdge R740': [2, 1100, 470, 28], 'PowerEdge R7625': [2, 1800, 640, 29], 'PowerEdge R550': [2, 800, 280, 24],
  'PowerEdge R760xd2': [2, 1400, 450, 33], 'PowerEdge R740xd2': [2, 1100, 420, 34],
  'PowerEdge R960': [4, 2800, 1300, 45], 'PowerEdge XE9680': [6, 10200, 5600, 107], 'PowerEdge R730': [2, 1100, 400, 27],
};
const modelSpec = (m) => MODEL[m] || [2, null, null, null];

/** 서버 랙 한 대에 넣는 운전 전력 상한(W) — 넘으면 다음 랙(GPU 서버가 한 랙에 몰리지 않게). */
export const RACK_POWER_BUDGET_W = 12_000;
/** 미배치로 남기는 비율(%) — 서버마다 해시로 고른다. */
const UNPLACED_PCT = 3;

/** 서버 칸 위의 기본 장비(위에서부터) — 높이 h 인 랙. */
function topGear(h, code, rackName, salt) {
  const tag = `${code}-${rackName}`;
  return [
    { face: 'rear', uStart: h, uSize: 1, kind: 'other', label: `${tag}-PP`, model: 'Cat6A 24포트 패치 패널', serial: '', ratedW: 0, opW: 0, weightKg: 1.5 },
    { face: 'front', uStart: h, uSize: 1, kind: 'other', label: '케이블 정리대', model: '1U 수평 케이블 관리대', serial: '', weightKg: 1 },
    { face: 'full', uStart: h - 1, uSize: 1, kind: 'network', label: `${tag}-TOR-A`, model: 'Arista DCS-7050SX3-48YC8', serial: aristaSerial(`${salt}|tor-a`), ratedW: 500, opW: 260, weightKg: 9.5 },
    { face: 'full', uStart: h - 2, uSize: 1, kind: 'network', label: `${tag}-TOR-B`, model: 'Arista DCS-7050SX3-48YC8', serial: aristaSerial(`${salt}|tor-b`), ratedW: 500, opW: 255, weightKg: 9.5 },
    { face: 'full', uStart: h - 3, uSize: 1, kind: 'network', label: `${tag}-OOB`, model: 'Arista CCS-720XP-48ZC2', serial: aristaSerial(`${salt}|oob`), ratedW: 920, opW: 120, weightKg: 7 },
  ];
}
const aristaSerial = (seed) => `JPE${String(demoHash(`rack-sw|${seed}`) % 1e8).padStart(8, '0')}`;
const dellSerial = (seed) => {
  const A = 'BCDFGHJKLMNPQRSTVWXZ0123456789';
  let h = demoHash(`rack-old|${seed}`); let s = '';
  for (let i = 0; i < 7; i++) { s += A[h % A.length]; h = Math.floor(h / A.length) || demoHash(`${seed}|${i}`); }
  return s;
};

/** 스토리지 장비 → 랙에 놓을 덩어리들(아래에서 위로). */
function storageParts(dev) {
  const n = Math.max(1, Number(dev.nodes) || 2);
  const sn = (k) => `${dev.name.replace(/[^A-Z0-9]/gi, '').slice(0, 6).toUpperCase()}${String(demoHash(`rack-st|${dev.id}|${k}`) % 1e6).padStart(6, '0')}`;
  switch (dev.type) {
    case 'isilon': {
      const chassis = Math.ceil(n / 4);
      return Array.from({ length: chassis }, (_, c) => {
        const nodes = Math.min(4, n - c * 4);
        return { uSize: 4, label: `${dev.name} 섀시${c + 1}`, model: `PowerScale H700(4노드 섀시 · 노드 ${nodes})`, serial: sn(`ch${c}`),
          extraSerials: Array.from({ length: nodes }, (_, k) => sn(`ch${c}n${k}`)), ratedW: 2400, opW: 1100 + nodes * 80, weightKg: 98 };
      });
    }
    case 'unity480': return [
      { uSize: 2, label: `${dev.name} DPE`, model: 'Unity XT 480 DPE', serial: sn('dpe'), ratedW: 1200, opW: 690, weightKg: 32 },
      { uSize: 2, label: `${dev.name} DAE-1`, model: 'Unity 25드라이브 DAE', serial: sn('dae1'), ratedW: 400, opW: 240, weightKg: 22 },
      { uSize: 2, label: `${dev.name} DAE-2`, model: 'Unity 25드라이브 DAE', serial: sn('dae2'), ratedW: 400, opW: 230, weightKg: 22 },
    ];
    case 'powerstore': return [
      ...Array.from({ length: Math.max(1, Math.round(n / 2)) }, (_, k) => ({ uSize: 2, label: `${dev.name} 어플라이언스${k + 1}`, model: 'PowerStore 1200T', serial: sn(`app${k}`), ratedW: 2000, opW: 900, weightKg: 39 })),
      { uSize: 2, label: `${dev.name} ENS24`, model: 'PowerStore ENS24 확장 선반', serial: sn('ens'), ratedW: 500, opW: 260, weightKg: 26 },
    ];
    case 'powermax': return Array.from({ length: Math.max(1, Math.round(n / 2)) }, (_, k) => ({ uSize: 4, label: `${dev.name} 엔진${k + 1}`, model: 'PowerMax 2500 엔진', serial: sn(`eng${k}`), ratedW: 3500, opW: 1900, weightKg: 70 }));
    case 'vmax': return Array.from({ length: Math.max(1, Math.round(n / 2)) }, (_, k) => ({ uSize: 4, label: `${dev.name} V-Brick${k + 1}`, model: 'VMAX 250F V-Brick', serial: sn(`vb${k}`), ratedW: 3000, opW: 1700, weightKg: 68 }));
    case 'xtremio': return [{ uSize: 4, label: `${dev.name} X-Brick`, model: 'XtremIO X2 X-Brick', serial: sn('xb'), ratedW: 2000, opW: 1150, weightKg: 60 }];
    case 'vplex': return Array.from({ length: Math.max(1, Math.round(n / 2)) }, (_, k) => ({ uSize: 2, label: `${dev.name} 엔진${k + 1}`, model: 'VPLEX VS6 엔진', serial: sn(`eng${k}`), ratedW: 1100, opW: 520, weightKg: 30 }));
    case 'metronode': return Array.from({ length: Math.max(1, n) }, (_, k) => ({ uSize: 1, label: `${dev.name} 노드${k + 1}`, model: 'Metro node mn114', serial: sn(`n${k}`), ratedW: 750, opW: 330, weightKg: 18 }));
    default: return [{ uSize: 2, label: dev.name, model: String(dev.type || ''), serial: sn('x'), ratedW: null, opW: null, weightKg: null }];
  }
}

const NOTES = [
  '2025-09 메모리 증설 — 보증 기간 확인 필요',
  '보증 만료 2026-03 — 교체 검토 중',
  'PSU 1 교체 이력(2025-11)',
  '이중 전원 중 B 피드 점검 예정',
  '임시 이설 — 다음 정비 창에 제자리로',
];

/**
 * 법인 하나의 계획(순수 · 결정적). 입력 몸은 화면 쓰기와 같은 정리(`cleanRackInput` · `cleanPlaceInput`)를 거쳐 돌려준다 —
 * 어긋나면 던진다(데모 계획의 결함 — 시험이 잡는다).
 * @param {{id:string,name:string,code:string,role?:string}} corp
 * @param {Array<{id:string,name:string,tag:string,model:string,host:string,esxi:boolean}>} servers 그 법인의 데모 서버
 * @param {Array<object>} storage 그 법인의 데모 스토리지(`demoStorageRackSpecs`)
 * @param {Array<{name:string,model:string,serial:string}>} san 그 법인의 SAN 스위치
 * @param {{unknownTag?:(serial:string)=>boolean}} [opt] unknownTag = 그 시리얼이 등록부 어디에도 없는가(반납 대기 서버 — '미연결' 시연)
 */
export function planRackCorp(corp, servers, storage = [], san = [], { unknownTag = () => true } = {}) {
  const code = String(corp.code || 'DC').toUpperCase();
  const city = String(corp.name || corp.id).replace(/\s*법인$/, '').trim() || code;
  const tall = /AI\/HPC/.test(String(corp.role || ''));
  const sorted = [...servers].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const keys = new Set();
  const take = (serial) => { const k = serialKeyOf(serial); if (!k) return true; if (keys.has(k)) return false; keys.add(k); return true; };
  // 미배치: 해시로 약 3% + 태그가 앞 서버와 겹치는 서버(같은 시리얼을 두 자리에 둘 수 없다 — 원장 규칙)
  const unplaced = [];
  const placeable = [];
  for (const s of sorted) (demoHash(`rack-unplaced|${s.id}`) % 100 < UNPLACED_PCT || !take(s.tag) ? unplaced : placeable).push(s);
  const twoSites = placeable.length >= 60;
  const siteLists = twoSites
    ? [placeable.filter((s) => demoHash(`rack-site|${s.id}`) % 10 >= 3), placeable.filter((s) => demoHash(`rack-site|${s.id}`) % 10 < 3)]
    : [placeable];
  const siteNames = twoSites ? [`${city} 본센터`, `${city} 백업센터`] : [`${city} 데이터센터`];
  const uniq = (mk) => { for (let i = 0; i < 50; i++) { const v = mk(i); if (take(v)) return v; } throw new Error(`데모 시리얼을 고르지 못했습니다(${corp.id})`); };
  let noteNo = 0;
  const noteFor = (seed) => (demoHash(`rack-note|${seed}`) % 9 === 0 ? NOTES[(noteNo++) % NOTES.length] : '');
  const corpSeed = demoHash(`rack-corp|${corp.id}`);
  let maskShown = false;   // 법인마다 iDRAC 주소를 이름에 적은 서버 1대(가림 시연)
  let oldServer = false;   // 법인마다 반납 대기 서버 1대(등록부에 없는 시리얼 — '미연결')
  let noSerial = corpSeed % 2 === 1;   // 짝수(해시) 법인에 시리얼 미기재 서버 1대
  // 등록부 어디에도 없는 시리얼(데모 태그와 겹치면 다음 후보) — 반납 대기 서버('미연결')
  const oldSerial = uniq((k) => { const v = dellSerial(`${corp.id}|old|${k}`); return unknownTag(v) ? v : `${v}-${k}`; });
  const oldPlace = (u) => { oldServer = true; return { face: 'full', uStart: u, uSize: 2, kind: 'server', label: `${code.toLowerCase()}-old-esx07(반납 대기)`, model: 'PowerEdge R730', serial: oldSerial, ratedW: 1100, opW: 0, weightKg: 27, note: '반납 대기 — 전원 차단 · 등록부에서 지움' }; };
  const noSerialPlace = (u) => { noSerial = true; return { face: 'full', uStart: u, uSize: 1, kind: 'server', label: '시리얼 미기재 서버', model: 'PowerEdge R650', serial: '', ratedW: 1100, opW: null, weightKg: 21, note: '현장 확인 필요 — 서비스 태그를 적어 주세요' }; };

  const sites = siteLists.map((list, si) => {
    const floor = 2 + ((corpSeed >>> (si * 3)) % 4);
    const roomLists = list.length > 48 ? [list.slice(0, Math.ceil(list.length / 2)), list.slice(Math.ceil(list.length / 2))] : [list];
    const rooms = roomLists.map((rl, ri) => {
      const main = si === 0 && ri === 0;
      const racks = [];
      // ── 서버 랙 ──
      const h = tall ? 48 : 42;
      const serverTop = h - 6;   // 위 4U(패치 · ToR · OOB) + 빈 2U
      let row = 0; let col = 0;
      const nextRackName = () => { col += 1; if (col > 10) { row += 1; col = 1; } return { row: String.fromCharCode(65 + row), name: `${String.fromCharCode(65 + row)}${pad2(col)}` }; };
      let i = 0;
      while (i < rl.length) {
        const { row: rowName, name } = nextRackName();
        const salt = `${corp.id}|${si}|${ri}|${name}`;
        const places = topGear(h, code, name, salt).map((p) => ({ ...p, serial: p.serial ? uniq((x) => (x ? `${p.serial}${x}` : p.serial)) : '' }));
        let u = 1; let watts = 0; const inRack = [];
        while (i < rl.length) {
          const s = rl[i];
          const [uSize, ratedW, opW, kg] = modelSpec(s.model);
          if (u + uSize - 1 > serverTop || (inRack.length && opW != null && watts + opW > RACK_POWER_BUDGET_W)) break;
          const blank = demoHash(`rack-blank|${s.id}`) % 13 === 0;   // 운전 전력 · 무게를 비운 장비('몇 대 중 몇 대')
          let label = s.name;
          if (!maskShown && s.host) { label = `${s.name} (iDRAC ${s.host})`; maskShown = true; }
          places.push({ face: 'full', uStart: u, uSize, kind: 'server', label, model: s.model, serial: s.tag, ratedW, opW: blank ? null : opW, weightKg: blank ? null : kg, note: noteFor(s.id) });
          inRack.push(s); u += uSize; if (opW != null) watts += opW; i += 1;
        }
        if (!inRack.length) throw new Error(`데모 서버가 빈 랙에도 들어가지 않습니다(${corp.id} · ${rl[i]?.model})`);
        // 반납 대기(미연결) · 시리얼 미기재 서버 — 서버 랙의 남은 칸에(자리가 없으면 그 전산실 네트워크 랙의 빈 칸에)
        if (!oldServer && u + 1 <= serverTop) { places.push(oldPlace(u)); u += 2; }
        if (!noSerial && u <= serverTop) { places.push(noSerialPlace(u)); u += 1; }
        const gpu = inRack.some((s) => /XE9680|R750xa/.test(s.model));
        const esx = inRack.filter((s) => s.esxi).length;
        racks.push({ typeName: tall ? T48 : T42, body: { name, row: rowName, heightU: h, role: gpu ? 'GPU 서버' : esx * 2 >= inRack.length ? '가상화(ESXi)' : '베어메탈', pduA: 2, pduB: 2 }, places });
      }
      // 큰 전산실에는 빈 예비 랙 하나(빈 U · 빈 랙 화면)
      if (rl.length >= 30) {
        const { row: rowName, name } = nextRackName();
        racks.push({ typeName: tall ? T48 : T42, body: { name, row: rowName, heightU: h, role: '예비(증설 대기)', pduA: 2, pduB: 2 }, places: [] });
      }
      // ── 네트워크 랙 ──
      {
        const name = 'N01'; const salt = `${corp.id}|${si}|${ri}|net`;
        const places = [
          { face: 'rear', uStart: 42, uSize: 1, kind: 'other', label: `${code}-N01-PP1`, model: 'LC 광 패치 패널 48포트', serial: '', ratedW: 0, opW: 0, weightKg: 2 },
          { face: 'rear', uStart: 41, uSize: 1, kind: 'other', label: `${code}-N01-PP2`, model: 'Cat6A 48포트 패치 패널', serial: '', ratedW: 0, opW: 0, weightKg: 2 },
          { face: 'full', uStart: 38, uSize: 1, kind: 'network', label: `${code}-SPINE-${si + 1}${ri + 1}A`, model: 'Arista DCS-7280SR3-48YC8', serial: uniq((k) => aristaSerial(`${salt}|spa|${k}`)), ratedW: 1100, opW: 430, weightKg: 11 },
          { face: 'full', uStart: 37, uSize: 1, kind: 'network', label: `${code}-SPINE-${si + 1}${ri + 1}B`, model: 'Arista DCS-7280SR3-48YC8', serial: uniq((k) => aristaSerial(`${salt}|spb|${k}`)), ratedW: 1100, opW: 425, weightKg: 11 },
          { face: 'full', uStart: 35, uSize: 1, kind: 'network', label: `${code}-OOB-AGG-${si + 1}${ri + 1}`, model: 'Arista CCS-720XP-48ZC2', serial: uniq((k) => aristaSerial(`${salt}|oob|${k}`)), ratedW: 920, opW: 140, weightKg: 7 },
          { face: 'front', uStart: 33, uSize: 1, kind: 'other', label: `${code}-CON-${si + 1}${ri + 1}`, model: 'Opengear CM8148 콘솔 서버', serial: uniq((k) => `CM8${String(demoHash(`${salt}|con|${k}`) % 1e7).padStart(7, '0')}`), ratedW: 40, opW: 18, weightKg: 4 },
        ];
        if (main) {
          places.push(
            { face: 'full', uStart: 1, uSize: 7, kind: 'network', label: `${code}-BORDER-01`, model: 'Arista DCS-7504N(섀시)', serial: uniq((k) => aristaSerial(`${salt}|border|${k}`)),
              extraSerials: [0, 1, 2, 3, 4, 5].map((x) => uniq((k) => aristaSerial(`${salt}|border-card${x}|${k}`))), ratedW: 6000, opW: 2300, weightKg: 98, note: noteFor(`${salt}|border`) },
            { face: 'full', uStart: 9, uSize: 1, kind: 'network', label: `${code}-CORE-01`, model: 'Arista DCS-7060CX2-32S', serial: uniq((k) => aristaSerial(`${salt}|core|${k}`)), ratedW: 1100, opW: 380, weightKg: 10 },
            { face: 'full', uStart: 12, uSize: 2, kind: 'network', label: `${code}-FW-01`, model: 'FortiGate 1800F', serial: uniq((k) => `FG18FT${String(demoHash(`${salt}|fw1|${k}`) % 1e8).padStart(8, '0')}`), ratedW: 1000, opW: 420, weightKg: 17 },
            { face: 'full', uStart: 15, uSize: 2, kind: 'network', label: `${code}-FW-02`, model: 'FortiGate 1800F', serial: uniq((k) => `FG18FT${String(demoHash(`${salt}|fw2|${k}`) % 1e8).padStart(8, '0')}`), ratedW: 1000, opW: null, weightKg: 17 },
          );
        }
        if (!oldServer) places.push(oldPlace(20));        // U20–21(네트워크 랙의 빈 칸 U17–32)
        if (!noSerial) places.push(noSerialPlace(23));
        racks.push({ typeName: TNET, body: { name, row: 'N', heightU: 42, role: '네트워크', pduA: 1, pduB: 1 }, places });
      }
      // ── 스토리지 랙(본 전산실) — 장비가 많으면 S02 · S03 …
      if (main && (storage.length || san.length)) {
        const parts = [];
        for (const dev of storage) for (const p of storageParts(dev)) parts.push({ ...p, kind: 'storage' });
        const sanParts = san.map((sw) => ({ uSize: /G630/.test(sw.model) ? 2 : 1, kind: 'san', label: sw.name, model: `Brocade ${sw.model}`, serial: sw.serial,
          ratedW: /G630/.test(sw.model) ? 650 : 250, opW: /G630/.test(sw.model) ? 330 : 140, weightKg: /G630/.test(sw.model) ? 18 : 9 }));
        let k = 0; let cur = null; let u = 1;
        const open = () => { k += 1; cur = { typeName: T42, body: { name: `S${pad2(k)}`, row: 'S', heightU: 42, role: '스토리지 · SAN', pduA: 2, pduB: 2 }, places: [] }; racks.push(cur); u = 1; };
        const top = 40;   // 맨 위 2U 는 비운다(공기 흐름 · 증설)
        for (const p of [...parts, ...sanParts]) {
          if (!cur || u + p.uSize - 1 > top) open();
          const serial = p.serial ? uniq((x) => (x ? `${p.serial}${x}` : p.serial)) : '';
          const extraSerials = (p.extraSerials || []).map((s) => uniq((x) => (x ? `${s}${x}` : s)));
          cur.places.push({ face: 'full', uStart: u, ...p, serial, extraSerials, note: noteFor(`${corp.id}|${p.label}`) });
          u += p.uSize;
        }
      }
      return { name: list.length > 48 ? `${floor}층 전산실 ${String.fromCharCode(65 + ri)}` : `${floor}층 전산실`, racks };
    });
    return { name: siteNames[si], rooms };
  });

  // 정리 · 원장 규칙 확인(화면 쓰기와 같은 함수) — 어긋나면 던진다
  const out = { corpId: corp.id, detail: `데모(mock) 원장 — 시연용 합성 자료(서버 ${placeable.length}대 배치 · ${unplaced.length}대 미배치)`, sites: [] };
  let placed = 0;
  for (const s of sites) {
    const so = { name: s.name, rooms: [] };
    for (const m of s.rooms) {
      const mo = { name: m.name, racks: [] };
      for (const k of m.racks) {
        const rc = cleanRackInput({ ...k.body, typeId: '' });
        if (rc.error) throw new Error(`데모 랙 입력 오류(${corp.id} · ${k.body.name}): ${rc.error}`);
        const rack = { heightU: rc.value.heightU };
        const ps = [];
        for (const p of k.places) {
          const c = cleanPlaceInput(p);
          if (c.error) throw new Error(`데모 장비 입력 오류(${corp.id} · ${p.label}): ${c.error}`);
          const issue = placementIssue(rack, ps, c.value);
          if (issue) throw new Error(`데모 배치 겹침(${corp.id} · ${k.body.name} · ${p.label}): ${issue.reason}`);
          ps.push(c.value);
          if (c.value.kind === 'server' && c.value.serial) placed += 1;
        }
        mo.racks.push({ typeName: k.typeName, input: rc.value, places: ps });
      }
      so.rooms.push(mo);
    }
    out.sites.push(so);
  }
  out.unplaced = unplaced.map((s) => s.id);
  out.placedServers = placed;
  return out;
}

/**
 * 전 법인 계획(순수에 가깝게 — 입력은 모은 값). 서버는 등록부의 데모 항목 중 쓸 수 있는 태그가 있는 것만(랙 조회의 연결 키와 같은 판정).
 * @param {{corps:Array<{id,name,code,role?}>, registry:object[], assign:Object<string,string>, models:Map<string,string>, storage:object[], san:Array<{corpId,name,model,serial}>}} input
 */
export function planRackDemo(input = {}) {
  const g = groupRackDemo(input);
  const plans = [];
  for (const c of g.corps) { const p = planRackDemoCorp(g, c); if (p) plans.push(p); }
  return { types: DEMO_RACK_TYPES, plans };
}
/** 계획 준비(법인별 서버 묶기 · 미연결 판정) — 넣기가 법인마다 양보하며 `planRackDemoCorp` 를 부를 수 있게 나눴다(반증 D4 — 전 법인 계획이 한 덩어리 약 30ms). */
function groupRackDemo({ corps = [], registry = [], assign = {}, models = new Map(), storage = [], san = [] } = {}) {
  const allTags = new Set();
  const byCorp = new Map();
  for (const s of registry) {
    if (!String(s?.id || '').startsWith('mock-')) continue;
    const tag = cleanTag(String(s.serviceTag || ''));
    if (usableTag(tag)) allTags.add(serialKeyOf(tag));
    if (!usableTag(tag)) continue;
    const corpId = serverCorpOf(s, assign);
    if (!corpId) continue;
    if (!byCorp.has(corpId)) byCorp.set(corpId, []);
    byCorp.get(corpId).push({ id: String(s.id), name: String(s.name || s.id), tag, model: models.get(String(s.id)) || String(s.model || ''), host: hostOnly(s.host), esxi: String(s.id).startsWith('mock-idrac-') });
  }
  const unknownTag = (serial) => !allTags.has(serialKeyOf(serial));
  return { corps, byCorp, storage, san, unknownTag };
}
/** 법인 하나의 계획(데모 서버가 없는 법인 — 사람이 만든 법인 — 은 null 로 비워 둔다). */
function planRackDemoCorp({ byCorp, storage, san, unknownTag }, c) {
  const servers = byCorp.get(String(c.id)) || [];
  if (!servers.length) return null;
  return planRackCorp(c, servers, storage.filter((d) => d.datacenterId === c.id), san.filter((x) => x.corpId === c.id), { unknownTag });
}

/* ───────────────────────── 모으기 · 넣기 ───────────────────────── */

let _done = false;
let _last = null;
let _inflight = null;
let _fails = 0;
/** 넣기 실패가 이어지면 이 횟수에서 멈춘다(계획 결함처럼 되풀이되는 실패로 조회마다 재료를 다시 모으고 경고를 찍지 않게 — 다음 기동에 다시). */
export const RACK_DEMO_MAX_FAILS = 3;
/** 시험 전용. */
export function _resetRackDemoForTest() { _done = false; _last = null; _inflight = null; _fails = 0; _purgeClean = false; _lastPurge = null; }
export const rackDemoStatus = () => _last;

/**
 * 준비 확인(값싼 것만 — 원장을 열기 전에): 목 vCenter 스냅샷 · 그 vCenter 전부의 법인 할당 · 등록부의 데모 ESXi · 베어메탈 서버.
 * 아직이면 { pending: 사유 }(표시하지 않고 다음 호출이 다시 본다 — 가짜 스냅샷을 쓰는 시험은 여기서 끝난다).
 */
async function precheck(snapshot) {
  const { isMockVcenter } = await import('../generator.js');
  const vcs = (snapshot?.vcenters || []).filter((v) => v?.id && isMockVcenter(v));
  if (!vcs.length) return { pending: 'snapshot' };
  const dcs = await import('../../datacenter/store.js');
  if (dcs.datacentersLoadError?.()) return { pending: 'datacenters-unreadable' };
  const assign = dcs.getDatacenterAssign() || {};
  if (!vcs.every((v) => assign[String(v.id)])) return { pending: 'corps' };
  const reg = await import('../../idrac/registry.js');
  if (reg.registryLoadError?.()) return { pending: 'registry-unreadable' };
  const registry = reg.loadRegistry().filter((s) => String(s?.id || '').startsWith('mock-'));
  const { BM_PREFIX } = await import('./idrac.js');
  if (!registry.some((s) => String(s.id).startsWith('mock-idrac-')) || !registry.some((s) => String(s.id).startsWith(BM_PREFIX))) return { pending: 'registry' };
  return { dcs, assign, registry };
}

/** 넣을 재료를 모은다(준비 확인 뒤 — 법인 코드 · 모델 · 스토리지 · SAN 스위치). */
async function gather(snapshot, { dcs, assign, registry }) {
  // 반증 D4: 조각 사이마다 양보한다(모으기 전체가 한 덩어리 약 60ms — 그중 SAN 배치 약 55ms 는 머리만 쓰는 경로로 줄였다).
  const { BM_ONLY_SITES } = await import('../generator.js');
  const { demoBareMetalSpecs } = await import('./idrac.js');
  const { withCodes } = await import('./pdu.js');
  const roleOf = new Map(BM_ONLY_SITES.map((s) => [`dc-${s.slug}`, s.role]));
  const corps = withCodes(dcs.listDatacenters()).map((c) => ({ ...c, role: roleOf.get(c.id) || '' }));
  // 모델: 베어메탈은 사양 표 · ESXi 는 스냅샷 호스트(등록부 항목에는 모델이 없다)
  const models = new Map(demoBareMetalSpecs(snapshot).map((s) => [s.id, s.model]));
  await yieldNow();
  const hostModel = new Map((snapshot?.hosts || []).map((h) => [`${h.vcenterId}|${String(h.name).toLowerCase()}`, String(h.model || '')]));
  for (const s of registry) {
    if (models.has(String(s.id))) continue;
    const m = hostModel.get(`${s.vcenterId}|${String((s.hostNames || [])[0] || s.name).toLowerCase()}`);
    if (m) models.set(String(s.id), m);
  }
  await yieldNow();
  const { demoStorageRackSpecs } = await import('./storage.js');
  const storage = demoStorageRackSpecs((vc) => assign[String(vc)] || '');
  await yieldNow();
  const { planSanHeads } = await import('./sanswitch.js');
  const san = planSanHeads(snapshot).map((sw) => ({ corpId: assign[String(sw.vcId)] || '', name: sw.name, model: sw.model, serial: sw.serial })).filter((x) => x.corpId);
  // vCenter 없는 법인 — 팹 A/B 두 대(SAN 데모는 vCenter 단위라 없다)
  for (const c of corps) {
    if (!roleOf.has(c.id) || san.some((x) => x.corpId === c.id)) continue;
    for (const fab of ['A', 'B']) san.push({ corpId: c.id, name: `${c.code}-SAN-${fab}01`, model: 'G620', serial: `GEP${String(demoHash(`rack-san|${c.id}|${fab}`) % 1e7).padStart(7, '0')}` });
  }
  return { corps, registry, assign, models, storage, san };
}

// 반증 D3: 넣는 중에 데이터 소스가 실서비스로 바뀌면(설정 화면 — 같은 프로세스) 거기서 멈춘다 — 실서비스 원장에 데모를 쓰지 않는다.
//   이미 넣은 법인은 실서비스 정리(`purgeRackDemoIfLive` — 진행 중인 넣기를 기다린 뒤)가 걷어 낸다 · 다시 mock 이면 이어 넣는다(상태 1).
const NOT_MOCK = Object.freeze({ pending: 'not-mock' });
async function seedOnce(snapshot) {
  const pre = await precheck(snapshot);
  if (pre.pending) return pre;
  await yieldNow();
  if (!isMockMode()) return NOT_MOCK;   // 원장을 열기 전에도(실서비스로 바뀌었으면 원장 파일을 만들지 않는다)
  const st = await R.demoSeedState();
  if (st.flag === 2) return { skipped: 'done' };
  if (st.flag !== 1 && !st.untouched) return { skipped: 'not-empty' };
  await yieldNow();
  const g = groupRackDemo(await gather(snapshot, pre));
  const t0 = Date.now();
  await yieldNow();
  if (!isMockMode()) return NOT_MOCK;
  const begin = await R.demoSeedBegin({ types: DEMO_RACK_TYPES });
  if (begin.skipped) return { skipped: begin.skipped };
  _purgeClean = false;   // 원장에 데모 표시가 생겼다(넣다 멈춰도 — 실서비스 정리가 다시 보게)
  const sum = { corps: 0, sites: 0, rooms: 0, racks: 0, places: 0, servers: 0, unplaced: 0, skippedCorps: 0 };
  for (const c of g.corps) {
    await yieldNow();   // 법인 사이마다 양보(이벤트 루프를 길게 잡지 않는다 — 계획도 법인 하나씩)
    const p = planRackDemoCorp(g, c);
    if (!p) continue;
    await yieldNow();
    if (!isMockMode()) return { ...NOT_MOCK, partial: sum };
    const plan = { ...p, sites: p.sites.map((s) => ({ ...s, rooms: s.rooms.map((m) => ({ ...m, racks: m.racks.map((k) => ({ input: { ...k.input, typeId: begin.typeIds[k.typeName] || '' }, places: k.places })) })) })) };
    const r = await R.demoSeedCorp(plan);
    if (r.skipped) { sum.skippedCorps += 1; continue; }
    sum.corps += 1; sum.sites += r.sites; sum.rooms += r.rooms; sum.racks += r.racks; sum.places += r.places;
    sum.servers += p.placedServers; sum.unplaced += p.unplaced.length;
  }
  await R.demoSeedFinish();
  console.log(`[mock] 랙 실장도 데모 원장: 법인 ${sum.corps}곳 · 데이터센터 ${sum.sites} · 전산실 ${sum.rooms} · 랙 ${sum.racks} · 장비 ${sum.places}대(서버 ${sum.servers}대 · 미배치 ${sum.unplaced}대) · ${Date.now() - t0}ms`);
  return { seeded: true, ...sum, ms: Date.now() - t0 };
}

/**
 * 데모 원장을 넣는다(mock 모드 · 원장을 한 번도 쓰지 않았을 때만 · 진행 중인 넣기는 함께 기다린다).
 * @returns {Promise<null|object>} null = mock 아님 · { pending } = 준비 전(다음 호출이 다시) · { skipped } · { seeded, … }
 */
export function ensureRackDemo({ snapshot = null } = {}) {
  // 원장은 중앙 한 곳(엣지에는 넣지 않는다) — 엣지 판정은 EDGE_ALL 과 CENTRAL_URL 둘 다(반증 D7 · `bareos/service.js isEdgeNode` · `edgelog/collect.js` 와 같은 뜻)
  if (!isMockMode() || config.edgeAll || config.agent?.centralUrl) return Promise.resolve(null);
  if (_done) return Promise.resolve(_last);
  if (_inflight) return _inflight;
  _inflight = (async () => {
    try {
      const snap = snapshot || (await import('../../store.js')).store.get();
      const r = await seedOnce(snap);
      if (!r?.pending) _done = true;
      _fails = 0;
      _last = r;
      return r;
    } catch (e) {
      // 계획 결함(던짐) · 원장 쓰기 실패 — 다음 호출이 다시 본다(넣은 법인은 트랜잭션마다 확정 · 나머지는 이어서). 이어서 RACK_DEMO_MAX_FAILS 번이면 멈춘다.
      _fails += 1;
      if (_fails >= RACK_DEMO_MAX_FAILS) _done = true;
      _last = { error: String(e?.message || e).slice(0, 300), fails: _fails };
      console.warn(`[mock] 랙 실장도 데모 원장을 넣지 못했습니다(${_fails}/${RACK_DEMO_MAX_FAILS}${_done ? ' — 이번 기동에서는 더 시도하지 않습니다' : ''}): ${_last.error}`);
      return _last;
    } finally { _inflight = null; }
  })();
  return _inflight;
}

let _purgeClean = false;   // 이 프로세스에서 데모 표시가 없음을 이미 봤다(조회마다 한 행 질의도 하지 않게 — 넣기가 다시 거짓으로)
let _lastPurge = null;
/**
 * 실서비스(mock 아님)에서 데모 원장을 걷어 낸다 — 사람 손이 닿은 법인은 그대로(`rack/db.js demoPurge`). 저장된 데이터 소스를 모르면 지우지 않는다(svcinv.js G2 와 같다).
 * @returns {Promise<null|object>}
 */
export async function purgeRackDemoIfLive({ mock = null, sourceUnread = dataSourceUnread } = {}) {
  const isMock = () => (mock == null ? isMockMode() : !!mock);   // 시험은 mock 을 넘겨 고정한다 · 넘기지 않으면 볼 때마다 지금 값
  if (isMock()) return null;
  // 반증 D3: 진행 중인 넣기(mock 일 때 시작)를 먼저 기다린다 — 넣기는 법인마다 데이터 소스를 다시 보고 멈추며, 기다리지 않으면 넣기가 끝에 '끝남' 을
  //   덮어써(정리가 푼 표시를) 다시 mock 으로 돌아와도 넣지 않았고, 정리가 넣기보다 먼저 끝나 그 뒤에 넣은 법인이 실서비스 원장에 남았다.
  if (_inflight) {
    try { await _inflight; } catch { /* 넣기 실패는 넣기가 기록한다 */ }
    // 반증 2차 N2(재현): 기다리는 동안 다시 mock 으로 돌아오면 넣기는 끝까지 가는데, 부를 때 본 'live' 로 방금 넣은 원장을 다 지우고 감사에 사실과 다른 사유를 남겼다.
    if (isMock()) return null;
  }
  if (_purgeClean) return null;
  try { if (sourceUnread()) return null; } catch { return null; }
  if (fileMissing(R.rackDbFile())) { _purgeClean = true; return null; }   // 원장 파일이 없으면 열지 않는다(엣지 · 랙을 쓰지 않는 설치본에 빈 원장을 만들지 않게)
  if (!(await R.demoRowsLeft())) { _purgeClean = true; return null; }
  const out = await R.demoPurge();
  _purgeClean = true;
  if (!out) return null;
  _lastPurge = out;
  _done = false;   // 다시 mock 으로 돌아오면 상태를 새로 본다
  const text = `법인 ${out.corps}곳(데이터센터 ${out.sites} · 전산실 ${out.rooms} · 랙 ${out.racks} · 장비 ${out.places}대) · 랙 종류 ${out.types}${out.skippedCorps ? ` · 사람 손이 닿아 남긴 법인 ${out.skippedCorps}곳` : ''}`;
  console.warn(`[rack] 데이터 소스가 mock 이 아니라 랙 실장도 데모 원장을 걷어 냈습니다 — ${text}`);
  try { logAudit({ user: 'system', action: 'rack.demo-purge', target: '', detail: `데이터 소스가 mock 이 아니라 데모(시드) 원장을 걷어 냄 — ${text}` }); } catch { /* 감사 기록 실패는 정리 결과를 바꾸지 않는다 */ }
  return out;
}
export const rackDemoPurgeStatus = () => _lastPurge;

/**
 * 기동 감시(mock 모드) — 준비(스냅샷 · 법인 할당 · 등록부의 데모 서버)가 되면 넣는다. 20초 간격 · 30분까지(넣었거나 건너뛰면 멈춘다).
 * mock 이 아니면 한 번 실서비스 정리만 본다. 타이머는 unref(프로세스 종료를 막지 않는다).
 */
export function startRackDemoWatch({ intervalMs = 20_000, maxMs = 30 * 60_000 } = {}) {
  const t0 = Date.now();
  let timer = null;
  const tick = async () => {
    timer = null;
    try {
      if (!isMockMode()) { await purgeRackDemoIfLive(); return; }
      const r = await ensureRackDemo();
      if (r && !r.pending && (!r.error || _done)) return;   // 넣었거나 건너뛰었거나 실패 상한에 닿았으면 멈춘다
    } catch (e) { console.warn(`[mock] 랙 실장도 데모 감시 오류: ${e?.message || e}`); }
    if (Date.now() - t0 < maxMs) { timer = setTimeout(tick, intervalMs); timer.unref?.(); }
  };
  timer = setTimeout(tick, 5_000); timer.unref?.();
  return () => { if (timer) clearTimeout(timer); };
}
