/**
 * 순수(사이드이펙트 없음) SOAP 응답 파서 — worker_threads 워커에서도 재사용하기 위해
 * soapClient.js에서 분리했다. 여기에는 config/DB/네트워크 등 부수효과 있는 import를 절대
 * 추가하지 말 것(워커가 로드할 때 부수효과가 워커 스레드에서 실행되면 안 됨).
 */
import { fsTypeOf } from '../util/fsType.js';   // v2.798 파일 시스템 종류(순수 — 부수효과 없음)

const XML_ENT_RE = /&(amp|lt|gt|quot|apos|#(\d+)|#x([0-9a-fA-F]+));/g;
const XML_ENT_MAP = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function xmlUnescape(s) {
  if (!s || s.indexOf('&') === -1) return s;
  return s.replace(XML_ENT_RE, (whole, name, dec, hex) => {
    if (dec) return String.fromCodePoint(Number(dec));
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    return XML_ENT_MAP[name] ?? whole;
  });
}

// 스냅샷 체인 파일 판정(snapshotInfo) — layoutEx.file 의 type 과 델타 디스크 이름 형식.
const SNAP_FILE_TYPES = new Set(['snapshotData', 'snapshotMemory', 'snapshotList']);
const SNAP_DELTA_RE = /-\d{6}(?:-(?:delta|sesparse))?\.vmdk$/i;

// v2.741(감사 VC-01): 'layoutEx.file' 속성의 값은 ArrayOfVirtualMachineFileLayoutExFileInfo 이고, vim25 직렬화에서 배열 원소
//   이름은 **타입 이름**(<VirtualMachineFileLayoutExFileInfo>)이다 — 이 저장소의 다른 배열 파서(<HostGraphicsInfo>·<Extension>·
//   <LicenseManagerLicenseInfo>)가 이미 따르는 규칙이다. 예전 split('<file>') 은 그 원소를 하나도 찾지 못해 스냅샷 크기 0 ·
//   유령 스냅샷 0(모름이 아니라 '없음') · 고아 VMDK 소유 집합 0(살아 있는 VM 의 디스크가 후보로 나온다)이었다(재현).
//   'layoutEx' 객체 전체를 받으면 원소가 속성 이름(<file>)으로 오므로 둘 다 받는다(parseServiceTag 의 이중 수용과 같은 판단 —
//   호환을 깨지 않는다). 세 소비처(snapshotInfo 두 루프 · parseLayoutFilePaths)가 이 함수 하나를 쓴다(경계 판정을 복제하지 말 것).
//   ⚠ 실 vCenter 응답 캡처로 확인하지는 못했다(정직 기록) — 두 모양을 다 받으므로 어느 쪽이 와도 읽는다.
const LAYOUT_FILE_SPLIT_RE = /<(?:VirtualMachineFileLayoutExFileInfo|file)(?=[\s>])/;
/** layoutEx.file XML → 파일 블록 문자열 배열(블록마다 <name>·<type>·<size>·<uniqueSize> 를 담는다). */
export function layoutFileBlocks(xml) {
  if (!xml) return [];
  return String(xml).split(LAYOUT_FILE_SPLIT_RE).slice(1);
}

/**
 * VM 'snapshot'(VirtualMachineSnapshotInfo) + 'layoutEx.file' XML → 스냅샷 요약.
 * 개수·근사 크기에 더해 생성일(가장 오래된/최신)과 이름 목록을 파싱한다 — 커뮤니티 표준
 * 점검 항목인 "N일 이상 된 스냅샷" 탐지에 필요(추가 SOAP 왕복 없음, 이미 수집된 XML 재사용).
 * 반환: { snapshotCount, snapshotSizeGB, snapshotOldestTs, snapshotNewestTs, snapshotNames, [veeamSnaps, veeamSnapTs] }.
 */
/** Veeam 백업 임시 스냅샷 이름(Veeam KB1790 — 'VEEAM BACKUP TEMPORARY SNAPSHOT'). 대문자 비교. */
export const VEEAM_SNAP_NAME = 'VEEAM BACKUP TEMPORARY SNAPSHOT';

export function snapshotInfo(snapXml, layoutXml) {
  let snapshotCount = 0;
  if (snapXml) snapshotCount = (snapXml.match(/<snapshot type="VirtualMachineSnapshot">/g) || []).length
    || (snapXml.match(/<VirtualMachineSnapshotTree>/g) || []).length;
  let bytes = 0;
  if (snapshotCount > 0 && layoutXml) {
    // 스냅샷 체인이 차지하는 파일 크기 합(v2.598 VC2598-01 — 예전에는 .vmsn 과 `-000001.vmdk`
    // **디스크립터**(수백 바이트)만 더해, 실제 용량인 델타 익스텐트(-000001-sesparse.vmdk ·
    // -000001-delta.vmdk)와 메모리(.vmem)가 빠졌다 → 스냅샷 크기가 거의 0 으로 보였다).
    // 판정: layoutEx.file 의 type 이 스냅샷 계열(snapshotData=.vmsn · snapshotMemory=.vmem ·
    // snapshotList=.vmsd)이거나, 파일 이름이 델타 체인 형식(`-NNNNNN.vmdk` · `-NNNNNN-delta.vmdk` ·
    // `-NNNNNN-sesparse.vmdk`)이면 더한다. 크기는 uniqueSize(다른 VM 과 공유하지 않는 바이트)가 있으면
    // 그것을 쓴다 — 링크드 클론이 공유하는 부모 체인을 이 VM 의 회수 가능 용량으로 세지 않게.
    for (const blk of layoutFileBlocks(layoutXml)) {
      const type = /<type>([^<]+)<\/type>/.exec(blk)?.[1];
      const name = /<name>([^<]*)<\/name>/.exec(blk)?.[1] || '';
      const unique = /<uniqueSize>(\d+)<\/uniqueSize>/.exec(blk)?.[1];
      const size = Number(unique ?? /<size>(\d+)<\/size>/.exec(blk)?.[1] ?? 0);
      if (SNAP_FILE_TYPES.has(type) || SNAP_DELTA_RE.test(name)) bytes += size;
    }
  }
  // 트리 내 모든 <createTime>(중첩 child 포함)에서 가장 오래된/최신 생성일을 뽑는다.
  let oldest = null; let newest = null;
  const names = [];
  let veeamSnaps = 0; let veeamSnapTs = null;
  if (snapshotCount > 0 && snapXml) {
    const ctRe = /<createTime>([^<]+)<\/createTime>/g;
    let m;
    while ((m = ctRe.exec(snapXml))) {
      const ts = Date.parse(m[1]);
      if (!Number.isFinite(ts)) continue;
      if (oldest == null || ts < oldest) oldest = ts;
      if (newest == null || ts > newest) newest = ts;
    }
    // 스냅샷 이름 — currentSnapshot 참조 등에는 <name>이 없고 트리 노드에만 있다.
    const nameRe = /<name>([^<]*)<\/name>/g;
    while ((m = nameRe.exec(snapXml))) {
      const n = xmlUnescape(m[1]).trim();
      if (n && names.length < 5) names.push(n);
      // v2.753: Veeam 이 백업하는 동안 만드는 임시 스냅샷(이름 고정 — Veeam KB1790). 생성 시각은 트리 노드에서 이름 뒤의
      //   첫 <createTime> 이다(VirtualMachineSnapshotTree 원소 순서: name → description → id → createTime → … → childSnapshotList).
      //   이름 목록(5개 상한)과 따로 끝까지 본다 — 6번째 이후에 있어도 놓치지 않게.
      if (n.toUpperCase() === VEEAM_SNAP_NAME) {
        const ctRe2 = /<createTime>([^<]+)<\/createTime>/g;
        ctRe2.lastIndex = nameRe.lastIndex;
        const c = ctRe2.exec(snapXml);
        const ts = c ? Date.parse(c[1]) : NaN;
        veeamSnaps++;
        if (Number.isFinite(ts) && (veeamSnapTs == null || ts < veeamSnapTs)) veeamSnapTs = ts;
      }
    }
  }
  // v2.698(A3): 스냅샷이 0개인데 델타 체인 파일(-NNNNNN.vmdk · -delta · -sesparse)이 남아 있으면 '유령 스냅샷' 후보다
  // (Snapshot Manager 에 보이지 않는데 디스크는 델타로 쓰이는 상태 — 통합 실패·백업 잔재). 파일 목록이 없으면 null(모름).
  let orphanDeltaBytes = null;
  if (snapshotCount === 0 && layoutXml) {
    orphanDeltaBytes = 0;
    for (const blk of layoutFileBlocks(layoutXml)) {
      const name = /<name>([^<]*)<\/name>/.exec(blk)?.[1] || '';
      if (!SNAP_DELTA_RE.test(name)) continue;
      const unique = /<uniqueSize>(\d+)<\/uniqueSize>/.exec(blk)?.[1];
      orphanDeltaBytes += Number(unique ?? /<size>(\d+)<\/size>/.exec(blk)?.[1] ?? 0);
    }
  }
  return {
    snapshotCount,
    orphanDeltaGB: orphanDeltaBytes == null ? null : Math.round(orphanDeltaBytes / 1024 ** 3 * 10) / 10,
    snapshotSizeGB: Math.round(bytes / 1024 ** 3 * 10) / 10,
    snapshotOldestTs: oldest,
    snapshotNewestTs: newest,
    snapshotNames: names,
    // Veeam 임시 스냅샷이 있을 때만 싣는다(없는 VM 의 응답 모양은 예전 그대로). 시각을 못 읽었으면 veeamSnapTs 는 null.
    ...(veeamSnaps ? { veeamSnaps, veeamSnapTs } : {}),
    // v2.898: 스냅샷 트리(부모 관계 · 설명 · 생성 시각 · 현재 위치) — 스냅샷이 있는 VM 에만 싣는다(없는 VM 의 모양은 예전 그대로).
    ...(snapshotCount > 0 && snapXml ? { snapshotTree: snapshotTreeNodes(snapXml) } : {}),
  };
}

/** 스냅샷 트리 상한 — 화면 한 장에 그리는 만큼(넘치면 snapshotCount 와 비교해 '일부' 로 말한다). */
export const SNAP_TREE_MAX = 64;
const SNAP_TREE_XML_MAX = 1_000_000;
const SNAP_TREE_TEXT = { name: 80, desc: 200 };
// 한 번의 선형 훑기로 읽는 토큰 — 목록 원소 열고 닫기 · 노드 ref · 노드 필드 · currentSnapshot. 반복은 전부 '[^<]*'(다음 '<' 에서 멈춘다)
// 또는 길이 상한이 있는 '[^>]{0,256}' 이다(닫는 '>' 가 없는 입력에서 끝까지 되짚지 않게 — 정규식 규칙).
const SNAP_TOKEN_RE = /<(\/?)(rootSnapshotList|childSnapshotList)(?=[\s>])[^>]{0,256}>|<snapshot type="VirtualMachineSnapshot">([^<]*)<\/snapshot>|<(name|description|createTime|state|quiesced)>([^<]*)<\/\4>|<currentSnapshot[^>]{0,256}>([^<]*)<\/currentSnapshot>/g;

/**
 * VM 'snapshot'(VirtualMachineSnapshotInfo) XML → 트리를 전위 순서로 편 목록 [{d, name, desc, ts, state, quiesced, current}] (순수).
 *   d = 깊이(루트 0). 노드는 '<snapshot type="VirtualMachineSnapshot">' 하나로 시작하고(currentSnapshot 은 태그가 달라 섞이지 않는다),
 *   깊이는 그때 열려 있는 rootSnapshotList · childSnapshotList 수 - 1 이다. 원소 묶음(<VirtualMachineSnapshotTree>)이 있어도 없어도 같다.
 *   필드는 그 노드의 깊이에서 처음 나온 값만 받는다(자식 목록 뒤에 다시 나온 값으로 덮지 않는다). 못 읽은 값은 null.
 *   ref(snapshot-NN)는 싣지 않는다 — 화면은 '현재 위치' 만 알면 되고, 동작(되돌리기 · 삭제)은 두지 않는다.
 */
export function snapshotTreeNodes(snapXml) {
  const out = [];
  if (!snapXml) return out;
  const s = String(snapXml).slice(0, SNAP_TREE_XML_MAX);
  const re = new RegExp(SNAP_TOKEN_RE.source, 'g');
  let depth = 0; let cur = null; let currentRef = null; let curRef = null;
  const refs = [];
  let m;
  while ((m = re.exec(s))) {
    if (m[2]) { depth = Math.max(0, depth + (m[1] ? -1 : 1)); continue; }
    if (m[6] != null) { currentRef = m[6].trim() || null; continue; }
    if (m[3] != null) {
      curRef = m[3].trim();
      if (out.length >= SNAP_TREE_MAX) { cur = null; continue; }
      cur = { d: Math.max(0, depth - 1), name: null, desc: null, ts: null, state: null, quiesced: null, current: false };
      out.push(cur); refs.push(curRef);
      continue;
    }
    if (!cur || cur.d !== Math.max(0, depth - 1)) continue;
    const f = m[4]; const raw = xmlUnescape(m[5]).trim();
    if (f === 'name' && cur.name == null) cur.name = raw ? raw.slice(0, SNAP_TREE_TEXT.name) : null;
    else if (f === 'description' && cur.desc == null) cur.desc = raw ? raw.slice(0, SNAP_TREE_TEXT.desc) : null;
    else if (f === 'createTime' && cur.ts == null) { const t = Date.parse(raw); cur.ts = Number.isFinite(t) ? t : null; }
    else if (f === 'state' && cur.state == null) cur.state = /^(poweredOn|poweredOff|suspended)$/.test(raw) ? raw : null;
    else if (f === 'quiesced' && cur.quiesced == null) cur.quiesced = raw === 'true' ? true : raw === 'false' ? false : null;
  }
  if (currentRef) { const i = refs.indexOf(currentRef); if (i >= 0) out[i].current = true; }
  return out;
}

/** 엣지가 보낸 vm.snapshotTree → 같은 모양으로 다시 좁힌다(배열이 아니면 null = 모름). 모르는 키는 싣지 않는다. */
export function sanitizeSnapTree(v) {
  if (!Array.isArray(v)) return null;
  const txt = (x, n) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, n) : null);
  const out = [];
  for (const x of v.slice(0, SNAP_TREE_MAX)) {
    if (x == null || typeof x !== 'object' || Array.isArray(x)) continue;
    const d = typeof x.d === 'number' && Number.isInteger(x.d) && x.d >= 0 && x.d < SNAP_TREE_MAX ? x.d : 0;
    out.push({
      d,
      name: txt(x.name, SNAP_TREE_TEXT.name),
      desc: txt(x.desc, SNAP_TREE_TEXT.desc),
      ts: typeof x.ts === 'number' && Number.isFinite(x.ts) && x.ts > 0 ? x.ts : null,
      state: typeof x.state === 'string' && /^(poweredOn|poweredOff|suspended)$/.test(x.state) ? x.state : null,
      quiesced: x.quiesced === true || x.quiesced === false ? x.quiesced : null,
      current: x.current === true,
    });
  }
  return out;
}

/** 객체 하나에서 받는 missingSet(vCenter 가 읽지 못했다고 알린 속성) 상한 — 이만큼 찼으면 더 있었을 수 있다(묻는 속성이 이보다 많다 — 읽는 쪽이 '없음' 으로 단정하지 말 것). */
export const MISSING_MAX = 16;
/** Parse RetrieveProperties response into [{type, ref, props:{path:value}}]. */
export function parseObjectContent(xml) {
  const out = [];
  // 89회차 F2: 객체 경계는 선형(exactTagBodies — `/<returnval>([\s\S]*?)<\/returnval>/g` 와 같은 결과). 닫히지 않은 `<returnval>` 반복에 2차였다.
  for (const block of exactTagBodies(xml, '<returnval>', '</returnval>')) {
    const objM = /<obj type="([^"]+)">([^<]+)<\/obj>/.exec(block);
    if (!objM) continue;
    const props = {};
    // v2.598 VC2598-10: 빈 속성은 자기닫힘 `<val xsi:type="ArrayOfX"/>` 으로 올 수 있다. 예전 `<val[^>]*>`
    // 은 그 `/>` 까지 여는 태그로 읽고 **다음 propSet 의 `</val>` 까지** 삼켜, 그 속성에 옆 속성의 XML 이
    // 들어가고 옆 속성은 사라졌다. 자기닫힘을 먼저 따로 받는다(값은 빈 문자열).
    const psRe = /<propSet>\s*<name>([^<]+)<\/name>\s*<val(?:\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/val>)\s*<\/propSet>/g;
    let p;
    while ((p = psRe.exec(block))) {
      const raw = p[2] ?? '';
      // 스칼라 텍스트 값만 엔티티 복원(중첩 XML은 이후 내부 파서가 다루므로 원형 유지).
      props[p[1]] = raw.indexOf('<') === -1 ? xmlUnescape(raw) : raw;
    }
    // 실제 OS 점검 14회차: vCenter 가 읽지 못한 속성(권한 · 속성 오류)은 missingSet 으로 알린다 — 예전에는 버려 '값 없음' 과 같아졌다.
    //   반환 모양은 그대로 두고 **있을 때만** missing 칸을 덧붙인다(상한 MISSING_MAX · 조각 4KB — 다른 소비처는 이 칸을 읽지 않는다).
    let missing = null;
    for (const ms of exactTagBodies(block, '<missingSet>', '</missingSet>', MISSING_MAX)) {
      const m = ms.length > 4096 ? ms.slice(0, 4096) : ms;
      const pm = /<path>([^<]{1,256})<\/path>/.exec(m);
      if (!pm) continue;
      const fm = /<fault\b[^>]{0,256}?\bxsi:type="([A-Za-z0-9_.]{1,64})"/.exec(m);
      (missing ||= []).push({ path: xmlUnescape(pm[1]), fault: fm ? fm[1] : null });
    }
    out.push(missing ? { type: objM[1], ref: objM[2], props, missing } : { type: objM[1], ref: objM[2], props });
  }
  return out;
}

/* ------------------- VM 전체 정보 CSV export 용 파서 (v2.275) ------------------- */

// NIC 로 취급하는 VirtualDevice 구체 타입(xsi:type) — VirtualEthernetCard 하위 전부.
// v2.898: vmcfg/parse.js(개체 보기 어댑터 표)도 이 판정 하나를 쓴다 — 'NIC 인가' 를 두 벌로 두지 않는다.
export const NIC_TYPE_RE = /^Virtual(E1000e?|Vmxnet\d?|Vmxnet3Vrdma|PCNet32|SriovEthernetCard)$/i;

/**
 * VM 'config.hardware.device'(ArrayOfVirtualDevice) XML → NIC/디스크 상세.
 * RetrieveProperties 직렬화에서 배열 원소는 <VirtualDevice xsi:type="구체타입">…
 * (HostGraphicsInfo 파서와 동일 규칙). 반환:
 *   nics:  [{ label, type, mac, network, connected }]
 *   disks: [{ label, capacityGB, thin, rdm, mode, datastore, fileName }]
 */
export function parseVmDevices(deviceXml) {
  const nics = [];
  const disks = [];
  if (!deviceXml) return { nics, disks };
  for (const blk of deviceXml.split(/<VirtualDevice(?=[ >])/).slice(1)) {
    const xsiType = /^[^>]*xsi:type="([^"]+)"/.exec(blk)?.[1] || '';
    const label = xmlUnescape(/<label>([^<]*)<\/label>/.exec(blk)?.[1] || '');
    if (NIC_TYPE_RE.test(xsiType)) {
      // 네트워크 이름: 표준 백킹은 <backing><deviceName>, DVS 포트 백킹은 이름이 없어
      // deviceInfo.summary(예: "DVSwitch: …")를 폴백으로 쓴다(추가 왕복 없이 최선).
      const deviceName = xmlUnescape(/<backing[^>]*>[\s\S]*?<deviceName>([^<]*)<\/deviceName>/.exec(blk)?.[1] || '');
      const summary = xmlUnescape(/<summary>([^<]*)<\/summary>/.exec(blk)?.[1] || '');
      nics.push({
        label,
        type: xsiType.replace(/^Virtual/, ''),
        mac: /<macAddress>([^<]*)<\/macAddress>/.exec(blk)?.[1] || '',
        network: deviceName || summary,
        connected: /<connectable>[\s\S]*?<connected>true<\/connected>/.test(blk),
      });
    } else if (xsiType === 'VirtualDisk') {
      const fileName = xmlUnescape(/<fileName>([^<]*)<\/fileName>/.exec(blk)?.[1] || '');
      const capKB = Number(/<capacityInKB>(\d+)<\/capacityInKB>/.exec(blk)?.[1] || 0);
      const backingType = /<backing xsi:type="([^"]+)"/.exec(blk)?.[1] || '';
      disks.push({
        label,
        capacityGB: Math.round((capKB / 1024 / 1024) * 10) / 10,
        thin: /<thinProvisioned>true<\/thinProvisioned>/.test(blk),
        rdm: /RawDiskMapping/i.test(backingType),
        mode: /<diskMode>([^<]*)<\/diskMode>/.exec(blk)?.[1] || '',
        datastore: /^\[([^\]]+)\]/.exec(fileName)?.[1] || '',
        fileName,
      });
    }
  }
  return { nics, disks };
}

/**
 * VM 'guest.disk'(ArrayOfGuestDiskInfo) XML → 게스트 내부 파티션 사용량.
 * 반환: [{ path, capacityGB, freeGB, usedGB }] (VMware Tools 실행 중일 때만 값이 온다).
 */
export function parseGuestDisks(guestDiskXml) {
  const out = [];
  if (!guestDiskXml) return out;
  for (const blk of guestDiskXml.split(/<GuestDiskInfo(?=[ >])/).slice(1)) {
    const path = xmlUnescape(/<diskPath>([^<]*)<\/diskPath>/.exec(blk)?.[1] || '');
    const cap = Number(/<capacity>(\d+)<\/capacity>/.exec(blk)?.[1] || 0);
    const freeM = /<freeSpace>(\d+)<\/freeSpace>/.exec(blk);
    if (!path && !cap) continue;
    const gb = (n) => Math.round((n / 1024 ** 3) * 10) / 10;
    // v2.798 파일 시스템 종류(GuestDiskInfo.filesystemType — vSphere 7.0 이상이 준다고 **추정**, 실물 미확인). 없거나 형식이 아니면 넣지 않는다(모름).
    const fs = fsTypeOf(xmlUnescape(/<filesystemType>([^<]{0,64})<\/filesystemType>/.exec(blk)?.[1] || ''));
    const fsOf = fs ? { fs } : {};
    // v2.600(감사 LO2600-07): freeSpace 가 없으면 예전에는 여유 0 · 사용 = 용량(100%)으로 읽혔다(지어낸 값).
    //   여유·사용은 **모른다**(null)이고 `freeUnknown` 으로 밝힌다. 소비처(guestdisk/analyze.vmSummary·
    //   sanitizeGuestDiskVms · vmExport)는 이 파티션을 할당·사용 합계 **양쪽에서** 빼고 개수를 밝힌다 —
    //   한쪽(사용)만 빼면 '전부 비었다'(회수 후보 과대)가 된다.
    if (!freeM) { out.push({ path, capacityGB: gb(cap), freeGB: null, usedGB: null, freeUnknown: true, ...fsOf }); continue; }
    const free = Number(freeM[1]);
    out.push({ path, capacityGB: gb(cap), freeGB: gb(free), usedGB: gb(Math.max(0, cap - free)), ...fsOf });
  }
  return out;
}

/* --------------- 데이터스토어 브라우즈(파일·할당 VM) 용 파서 (v2.276) --------------- */

/** ArrayOfManagedObjectReference XML → 지정 타입의 ref 문자열 목록. */
export function parseMorefs(xml, type) {
  const out = [];
  if (!xml) return out;
  const re = new RegExp(`<ManagedObjectReference[^>]*type="${type}"[^>]*>([^<]+)<`, 'g');
  let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}

/**
 * SearchDatastoreSubFolders 태스크의 info.result
 * (ArrayOfHostDatastoreBrowserSearchResults) XML → 평탄화된 파일 목록.
 * 반환: [{ folder, name, type, sizeBytes, modified }] — type 은 xsi:type 에서
 * 'FileInfo' 접미사를 뗀 값(VmDisk/VmConfig/VmLog/Folder/IsoImage/…, 미상은 'File').
 */
export function parseDsSearchResults(xml, cap = Infinity) {
  const out = [];
  if (!xml) return { files: out, truncated: false };
  let truncated = false;
  for (const blk of xml.split(/<HostDatastoreBrowserSearchResults(?=[ >])/).slice(1)) {
    const folder = xmlUnescape(/<folderPath>([^<]*)<\/folderPath>/.exec(blk)?.[1] || '');
    for (const fb of blk.split(/<file(?=[ >])/).slice(1)) {
      if (out.length >= cap) { truncated = true; return { files: out, truncated }; }
      const xsiType = /^[^>]*xsi:type="([^"]+)"/.exec(fb)?.[1] || 'FileInfo';
      const name = xmlUnescape(/<path>([^<]*)<\/path>/.exec(fb)?.[1] || '');
      if (!name) continue;
      out.push({
        folder,
        name,
        type: xsiType.replace(/FileInfo$/, '') || 'File',
        sizeBytes: Number(/<fileSize>(\d+)<\/fileSize>/.exec(fb)?.[1] || 0),
        modified: /<modification>([^<]+)<\/modification>/.exec(fb)?.[1] || '',
      });
    }
  }
  return { files: out, truncated };
}

/**
 * `layoutEx.file`(ArrayOfVirtualMachineFileLayoutExFileInfo) XML → 그 VM 이 소유한 **전 파일 경로**.
 *
 * v2.505 고아 VMDK 탐지의 소유 집합 소스다. 파일 원소(`<VirtualMachineFileLayoutExFileInfo>` — 옛 `<file>` 모양도 받는다,
 * v2.741 VC-01 · layoutFileBlocks)의 `<name>` 이 `[ds] folder/file` 형태로
 * vmx·vmdk 디스크립터·flat/delta 익스텐트·vswp·vmsn·nvram·로그를 **전부** 담는다.
 * 소유 집합은 크게 잡는 쪽이 안전하므로 유형을 가리지 않고 전부 넣는다 — 빠뜨리면 쓰고 있는
 * 디스크가 고아로 보고된다(그 판정으로 사람이 파일을 지운다).
 */
export function parseLayoutFilePaths(xml) {
  const out = [];
  if (!xml) return out;
  for (const blk of layoutFileBlocks(xml)) {
    const name = /<name>([^<]*)<\/name>/.exec(blk)?.[1];
    if (name) out.push(xmlUnescape(name));
  }
  return out;
}

/* ------------------- 요청 시한 정규화 (v2.598 T2598-03) ------------------- */

// vCenter·NSX·Horizon 등록의 요청 시한(timeoutMs) 범위. ⚠ 상한이 없으면 사고가 두 가지다 —
// ① AbortSignal.timeout / setTimeout 은 2^31−1ms(24.8일)를 넘으면 **1ms** 로 바뀌어(v2.591 L2 와 같은
//    함정) 모든 요청이 즉시 abort 된다 ② store 의 수집 데드라인은 timeoutMs×3 이라 715,827,883ms 부터
//    그 곱이 2^31 을 넘어 **데드라인이 즉시 발화**한다. 10분이면 800ms+ RTT 회선의 대형 RetrieveProperties
//    에도 충분하다. 이 파일에 두는 이유: 부수효과 없는 leaf 모듈이라 soapClient·registry·store 가 순환 없이
//    함께 쓸 수 있다(vcenter/registry.js 는 restClient 를 import 하고 restClient 는 soapClient 를 동적
//    import 하므로, soapClient 가 registry 를 import 하면 순환이 생긴다).
export const REQUEST_TIMEOUT_MIN_MS = 1_000;
export const REQUEST_TIMEOUT_MAX_MS = 600_000;

/**
 * 등록 저장용 — 빈 값·0·음수·숫자 아님은 0(= 기본값 규약), 그 밖은 [1초, 10분] 으로 자른다.
 * `Number('') === 0` 함정은 빈 값을 먼저 걸러 피한다(빈 칸 = 기본값이 이 등록부의 기존 규약이다).
 */
export function normRequestTimeoutMs(raw) {
  if (raw == null || raw === '' || typeof raw === 'boolean' || Array.isArray(raw)) return 0;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(REQUEST_TIMEOUT_MIN_MS, Math.min(REQUEST_TIMEOUT_MAX_MS, n));
}

/** 실행 시점 방어선 — 저장 파일에 남은 옛 큰 값(정규화 이전 저장분)도 상한으로 자른다. 0/없음은 dflt. */
export function effectiveRequestTimeoutMs(ms, dflt) {
  const n = normRequestTimeoutMs(ms);
  return n > 0 ? n : dflt;
}

/**
 * v2.704(B2): RetrievePropertiesEx / ContinueRetrievePropertiesEx 응답 → { xml, token }.
 * 응답은 `<returnval><token>T</token><objects>…</objects><objects>…</objects></returnval>` 이고(RetrieveResult — token 이 objects 앞),
 * 기존 RetrieveProperties 는 객체마다 `<returnval>…</returnval>` 이다. objects 를 returnval 로 바꿔 **같은 파서**(parseObjectContent)를
 * 그대로 쓴다 — 파서를 두 벌 두면 v2.598 자기닫힘 같은 수정이 한쪽에만 들어간다. 선형(indexOf) — 정규식으로 큰 응답을 훑지 않는다.
 *  · token 은 첫 `<objects>` 앞에 있을 때만 읽는다(속성 값 안의 같은 이름 태그를 토큰으로 읽지 않는다).
 *  · 결과가 없으면(vCenter 가 빈 RetrieveResult 를 주거나 returnval 이 없다) xml 은 '' 이고 token 은 null.
 */
export function retrieveResultToObjectXml(xml) {
  if (typeof xml !== 'string') return { xml: '', token: null };
  const a = xml.indexOf('<returnval>');
  if (a < 0) return { xml: '', token: null };
  const b = xml.lastIndexOf('</returnval>');
  const body = b > a ? xml.slice(a + 11, b) : xml.slice(a + 11);
  const firstObj = body.indexOf('<objects>');
  const head = firstObj < 0 ? body : body.slice(0, firstObj);
  const tm = /<token>([^<]{1,512})<\/token>/.exec(head);
  // RetrieveProperties 모양(objects 없이 returnval 안에 바로 obj)으로 답하는 서버·프록시도 읽는다 — 버리면 인벤토리가 통째로 빈다.
  if (firstObj < 0) return body.includes('<obj ') ? { xml: xml.slice(a), token: null } : { xml: '', token: tm ? tm[1] : null };
  const parts = [];
  let i = firstObj;
  for (;;) {
    const s = body.indexOf('<objects>', i);
    if (s < 0) break;
    const e = body.indexOf('</objects>', s);
    if (e < 0) break;
    parts.push('<returnval>', body.slice(s + 9, e), '</returnval>');
    i = e + 10;
  }
  // 토큰은 앞에 오는 것이 WSDL 순서지만, 뒤에 붙는 구현도 대비해 마지막 objects 뒤도 본다.
  const tail = body.slice(i);
  const tm2 = tm || /<token>([^<]{1,512})<\/token>/.exec(tail);
  return { xml: parts.join(''), token: tm2 ? tm2[1] : null };
}

/*
 * 75회차(74회차 F4 반증 — 형제 경로 측정): QueryPerf 응답의 `<returnval…>…</returnval>` · `<id>…</id>` 를 게으른 정규식 `[\s\S]*?` 로 찾으면
 *   닫는 태그가 없는 여는 태그가 반복될 때 시작 위치마다 끝까지 다시 훑어 O(n²) 였다(실측: 닫히지 않은 `<id>` 100KB 0.30~0.36초 ·
 *   `<returnval>` 220KB 0.49~0.53초 — perfBatch · nicPerf · soapClient parsePerfMultiXml, 정상 응답 350KB 3~6ms). 같은 뜻(여는 태그 다음의
 *   '가장 가까운' 닫는 태그 · 짝 없는 여는 태그부터는 뒤에도 닫는 태그가 없으니 더 찾지 않는다)을 indexOf 로 한 번에 훑는다.
 *   contention/parse.js(74회차 F4)의 판을 여기로 옮겨 한 벌로 쓴다 — 경계 판정을 복제하지 말 것.
 */
const isWordCh = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;   // 정규식 \w
/**
 * `<returnval…>본문</returnval>` 의 본문들(선형) — `/<returnval[^>]*>([\s\S]*?)<\/returnval>/g` 와 같은 결과.
 * wordBoundary:true 면 `/<returnval\b[^>]*>…/` 와 같다(태그 이름 바로 뒤가 단어 글자면 다른 태그). max 개에서 멈춘다(첫 하나만 쓰는 호출).
 */
export function returnvalBodies(xml, { wordBoundary = false, max = Infinity } = {}) {
  return returnvalBlocks(xml, { wordBoundary, max }).map((b) => b.body);
}
/**
 * 89회차 F2: returnvalBodies 와 같은 경계 판정으로 `{ attrs, body }` 를 준다 — attrs 는 `<returnval` 과 `>` 사이(정규식 `<returnval\b([^>]*)>` 의 1번 묶음).
 *   parseEventsXml 이 xsi:type 을 속성에서 읽는다.
 */
export function returnvalBlocks(xml, { wordBoundary = false, max = Infinity } = {}) {
  const s = typeof xml === 'string' ? xml : String(xml ?? '');
  const out = [];
  const OPEN = '<returnval'; const CLOSE = '</returnval>';
  let i = 0;
  while (out.length < max) {
    const at = s.indexOf(OPEN, i);
    if (at < 0) break;
    if (wordBoundary && isWordCh(s.charCodeAt(at + OPEN.length))) { i = at + 1; continue; }
    const gt = s.indexOf('>', at + OPEN.length);
    if (gt < 0) break;
    const e = s.indexOf(CLOSE, gt + 1);
    if (e < 0) break;
    out.push({ attrs: s.slice(at + OPEN.length, gt), body: s.slice(gt + 1, e) });
    i = e + CLOSE.length;
  }
  return out;
}

/*
 * 89회차 F2(75회차 R6 이 남긴 형제 — 측정): soapClient · soapParse 의 다른 게으른 정규식도 닫는 태그가 없는 여는 태그가 반복되면 시작마다 끝까지
 *   다시 훑었다(실측 200KB: QueryPerf `<returnval…>` 1.2초 · 이벤트 `<key` 2.2초 · 인벤토리 parseObjectContent 1.0초 · `<ipRoute>` 1.4초 ·
 *   SOAP 오류 `<detail>` 1.1초 · `<about>` 1.4초 / 100KB 의 약 4배 = 2차). 같은 뜻을 indexOf 로 한 번에 훑는다 — 경계 판정은 아래 셋 하나씩.
 */
/** 정확한 여는 태그 문자열 `open` 부터 가장 가까운 `close` 까지의 본문들 — `/open([\s\S]*?)close/g` 와 같은 결과(선형). */
export function exactTagBodies(xml, open, close, max = Infinity) {
  const s = typeof xml === 'string' ? xml : String(xml ?? '');
  const out = [];
  let i = 0;
  while (out.length < max) {
    const at = s.indexOf(open, i);
    if (at < 0) break;
    const e = s.indexOf(close, at + open.length);
    if (e < 0) break;   // 이 여는 태그 뒤에 닫는 태그가 없으면 그 뒤 여는 태그에도 없다
    out.push(s.slice(at + open.length, e));
    i = e + close.length;
  }
  return out;
}
/**
 * 문자열 `open` 이 처음 나온 뒤에서 `re` 의 첫 일치 — `/open[\s\S]*?(re)/.exec(s)` 와 같은 결과(선형). 없으면 null.
 *   첫 open 뒤에 re 가 없으면 그 뒤 open 뒤에도 없다(일치 위치 집합이 줄기만 한다). re 는 g · y · 뒷보기 없이.
 */
export function execAfter(s, open, re) {
  const str = typeof s === 'string' ? s : String(s ?? '');
  const at = str.indexOf(open);
  return at < 0 ? null : re.exec(str.slice(at + open.length));
}
/** 첫 `<tag…>본문</tag>` 의 본문 — `new RegExp('<tag\\b[^>]*>([\\s\\S]*?)</tag>').exec(s)?.[1]` 과 같은 결과(선형). 없으면 undefined. */
export function firstTagInner(s, tag) {
  const str = typeof s === 'string' ? s : String(s ?? '');
  const open = `<${tag}`; const close = `</${tag}>`;
  let i = 0;
  for (;;) {
    const at = str.indexOf(open, i);
    if (at < 0) return undefined;
    if (isWordCh(str.charCodeAt(at + open.length))) { i = at + 1; continue; }   // `<keyX` 는 다른 태그(\b)
    const gt = str.indexOf('>', at + open.length);
    if (gt < 0) return undefined;
    const e = str.indexOf(close, gt + 1);
    return e < 0 ? undefined : str.slice(gt + 1, e);
  }
}
/** 본문 안의 `<id>…</id>` 표지들(선형) — `[...blk.matchAll(/<id>([\s\S]*?)<\/id>/g)]` 와 같은 결과. { inner, start(여는 태그 위치), end(닫는 태그 뒤) }. */
export function perfIdMarks(blk) {
  const s = typeof blk === 'string' ? blk : String(blk ?? '');
  const out = [];
  let i = 0;
  for (;;) {
    const at = s.indexOf('<id>', i);
    if (at < 0) break;
    const e = s.indexOf('</id>', at + 4);
    if (e < 0) break;
    out.push({ inner: s.slice(at + 4, e), start: at, end: e + 5 });
    i = e + 5;
  }
  return out;
}
