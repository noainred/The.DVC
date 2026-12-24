/**
 * 물리서버 상세 드로어 — 글자 · 배치 계산(순수 · v3.44 · 시안 docs/design/bm-drawer).
 * 판정은 서버가 한다(부품 장애 건수 · 값 없음 사유 코드 · 전원 · 임시 키 — routes/api/bmFolders.js serverRow). 여기서는 **그 값을 줄로 옮길 뿐**이다
 *   (새 판정 없음 — 설계 §5 결정 3). 못 읽은 값은 0 이 아니다: '—' 로 쓰고 단위를 붙이지 않으며 정상에도 장애에도 넣지 않는다.
 * 하드웨어 글자는 hwText.js · 사유 글자는 whyText.js 를 그대로 쓴다(복제 금지).
 */
import { numOrNull } from '../../../numOrNull.js';
import { PLACE_LABEL, pathText } from '../bmFoldersText.js';
import { whyOf, whyShort } from './whyText.js';
import { chkSignals } from './checkText.js';
import { cpuText, memText, memSizeText, diskSizeText, nicSpeedParts, speedText } from './hwText.js';

/** 임시 키(서비스 태그를 아직 못 읽음) 설명 — 표의 '태그 없음' 배지와 드로어 신호가 같은 글자를 쓴다. */
export const TMPKEY_NOTE = '서비스 태그를 아직 읽지 못해 임시 키(이름 기반)로 다룹니다. 태그가 읽히면 폴더 등록이 태그 키로 저절로 옮겨 가고 위치는 그대로입니다. 이름이 바뀌면 임시 키도 바뀌어 등록이 ‘목록에 없는 등록’ 으로 보일 수 있습니다.';

/** CPU · 메모리 사용률이 둘 다 없는가(표 · 카드 · 드로어가 같은 기준). */
export const noUsage = (r) => r?.cpu == null && r?.mem == null;

/** 상태 점 색 — 표 행 · 좁은 화면 카드 · 드로어 머리가 같은 판정을 쓴다: 장애 > 사용률 못 읽음 > 꺼짐 > 정상. */
export function rowTone(r) {
  if (numOrNull(r?.faults) > 0) return 'red';
  if (noUsage(r)) return 'none';
  if (r?.powered === false) return 'gray';
  return 'green';
}

export const powerText = (r) => (r?.powered === true ? '켜짐' : r?.powered === false ? '꺼짐' : '모름');

/**
 * 머리 줄의 전원 배지(시안 ① — 경로 줄 맨 앞 ‘켜짐’ · ‘꺼짐’). 값이 없으면 null — 경로 줄에 두지 않고 위 배지 줄에 회색 ‘전원 모름’ 을 둔다
 *   (시안 A). ⚠ 그 배지는 **신호가 아니다**(신호 수에 세지 않는다 — 반증 A2): 값이 없다는 사실만 말한다.
 */
export function crumbPower(r) {
  if (r?.powered === true) return { text: '켜짐', tone: 'green' };
  if (r?.powered === false) return { text: '꺼짐', tone: 'gray' };
  return null;
}

/**
 * 부품 장애 타일 아래 글자(시안 ⑧ · 사용자 결정 2026-12-25 ‘구분해서 표시’) — 장애 수가 없을 때만 쓴다(있으면 null).
 *   서버의 장애 수는 **부품 장애 기능 상태 하나로** 비워진다(routes/api/svcInventory.js faultsOf — 행 종류와 무관): 기능 꺼짐(off) · 기록 없음(no-db)은
 *   값이 **없는** 것이고, DB 를 읽지 못함(unreadable)만 **못 읽은** 것이다. 상태를 모르면(목록 응답에 faultsMeta 없음) 못 읽었다고 단정하지 않는다.
 * @param meta 목록 응답의 faultsMeta({ available, reason })
 */
export function faultUnreadText(meta) {
  return meta && meta.available === false && meta.reason === 'unreadable' ? '못 읽음 — 0건이 아닙니다' : '값 없음 — 0건이 아닙니다';
}

/** 식별 · 배치 표의 ‘부품 장애 N건’ 줄(시안 ⑱ — 전체 배치에만 있다: 장애가 있을 때만 · 빨강). 0 · 못 읽음은 줄을 만들지 않는다(타일이 말한다). */
export function faultKv(r) {
  const f = numOrNull(r?.faults);
  return f != null && f > 0 ? { label: '부품 장애', value: `${f}건` } : null;
}

/** 백분율을 타일과 같은 반올림으로(범례 · 그림 설명 — 시안 ⑭ ‘CPU 37%’). 값이 없으면 단위 없이 ‘—’. */
export const pctRound = (v) => { const n = numOrNull(v); return n == null ? '—' : `${Math.round(n)}%`; };

/** 커널 글자 꼴(서버 · 엣지가 보낸 것을 한 번 더 — uname -r 꼴만 · 80자). 꼴이 아니면 ''(지어내지 않는다 · 잘라 쓰지 않는다). */
const KERNEL_RE = /^[A-Za-z0-9._+-]{1,80}$/;
export const kernelText = (k) => (typeof k === 'string' && KERNEL_RE.test(k.trim()) ? k.trim() : '');

/**
 * OS 줄(시안 ⑰ ‘Red Hat … 7.8 (Maipo) · Kernel 3.10.0-…’) — OS 이름은 iDRAC 인벤토리(iSM), 커널은 베어메탈 사용률의 OS(SSH) 수집(`uname -r`).
 *   둘은 **다른 출처 · 다른 시각**이다 — 설명(title)에 따로 적는다. 커널이 없으면 OS 이름만(예전 그대로) · OS 이름이 없고 커널만 있으면 ‘— · Kernel …’.
 * @param os      osText(...) 결과({ full })
 * @param kernel  /hw 응답의 kernel(없으면 '')
 * @param kernelAge 커널을 읽은 때의 나이 글자('3분 전' — 없으면 '')
 */
export function osLine(os, kernel = '', kernelAge = '') {
  const k = kernelText(kernel);
  const name = os?.full || '';
  if (!k) return { text: name || '—', dim: !name, kernel: '', title: name || '' };
  return { text: `${name || '—'} · Kernel ${k}`, dim: false, kernel: k,
    title: `${name ? `OS: ${name}(iDRAC 인벤토리) · ` : 'OS 이름: iDRAC 이 보고하지 않음 · '}커널: ${k}(OS(SSH) 수집${kernelAge ? ` · ${kernelAge} 읽음` : ''})` };
}

/**
 * 상태 점의 설명 글자(title · aria-label) — 색이 뜻하는 것을 **그 서버의 사실로** 쓴다. 색 이름표('켜짐 · 장애 없음')를 그대로 쓰면
 *   전원 · 부품 장애 값이 없는 서버(전원: ESXi 행 등 · 부품 장애: 기능 꺼짐 · 기록 없음 · DB 못 읽음 — faultUnreadText 참고)에서 없는 사실을 말하게 된다(반증 A5).
 */
export function rowDotTitle(r) {
  const f = numOrNull(r?.faults);
  return [`전원 ${powerText(r)}`, f == null ? '부품 장애 값 없음' : f > 0 ? `부품 장애 ${f}건` : '부품 장애 없음', noUsage(r) ? '사용률 값 없음' : ''].filter(Boolean).join(' · ');
}

/** 값이 없어 판단하지 않은 것 — 신호로 올리지 않고(봐야 할 것이 아니다) 따로 밝힌다. 정상으로 세지 않는다. */
export function bmUnknowns(r) {
  const out = [];
  if (numOrNull(r?.faults) == null) out.push('부품 장애');
  if (r?.powered !== true && r?.powered !== false) out.push('전원');
  return out;
}
/** 신호가 없을 때의 글자 — **실제로 본 것만** 나열한다(값이 없던 것을 '해당 없음' 이라 하지 않는다). */
export function noSignalText(r) {
  // v3.45 물리서버 점검: 판정이 선 것만 '본 것' 이다(보증 모름 · 펌웨어 기준 없음 · BIOS 미분류는 본 것이 아니다 — 그 구역이 따로 말한다)
  const c = r?.chk || {};
  const seen = [numOrNull(r?.faults) != null ? '부품 장애' : '', '사용률 값 없음(CPU · 메모리 둘 다)', r?.powered === true || r?.powered === false ? '전원 꺼짐' : '', '임시 키',
    c.w === 'ok' || c.w === 'soon' || c.w === 'expired' ? '보증 만료' : '', c.fw === 'ok' || c.fw === 'behind' ? '펌웨어 뒤처짐' : '', c.bios === 'ok' || c.bios === 'diff' ? 'BIOS 다름' : ''].filter(Boolean);
  return `신호 없음 — ${seen.join(' · ')}에 해당하는 것이 없습니다.`;
}

const WHY_TONE = { fail: 'crit', stale: 'warn', none: 'info', unknown: 'none' };
/** 신호 등급 → 머리 배지 색 · 줄 앞 점(색만으로 가르지 않는다 — 글자가 함께 간다). */
export const SIG_BADGE = Object.freeze({ crit: 'red', warn: 'amber', info: 'gray', none: 'gray' });
export const SIG_DOT = Object.freeze({ crit: 'var(--red)', warn: 'var(--amber)', info: 'var(--text-faint)', none: '' });

/**
 * 신호 줄 — 행에 이미 있는 값만 쓴다. [{ kind, tone:'crit'|'warn'|'info'|'none', badge, label, fact, desc?, link?:[href, 글자] }]
 *   ⚠ **값이 없는 것(부품 장애 · 전원)은 신호가 아니다**(반증 A2): 전원은 ESXi 행(서버가 null 고정) · 엣지가 수집한 베어메탈에서 구조적으로 비고,
 *   부품 장애는 그 기능이 꺼져 있어도 빈다 — '읽지 못했다' 고 단정할 수 없고 서버마다 뜨는 줄은 봐야 할 것을 가린다. 그런 값은 bmUnknowns 로 따로 밝힌다.
 */
export function bmSignalRows(r, now = Date.now()) {
  const out = [];
  const faults = numOrNull(r?.faults);
  if (faults != null && faults > 0) {
    out.push({ kind: 'fault', tone: 'crit', badge: `부품 장애 ${faults}건`, label: `부품 장애 ${faults}건`,
      fact: '이 서버에 열린 부품 장애가 있습니다 — 어느 부품인지는 물리 부품 장애 화면에서 봅니다.', link: ['#/tools/part-faults', '부품 장애'] });
  }
  const off = r?.powered === false;
  if (noUsage(r)) {
    const code = r?.why?.code || '';
    // 꺼진 서버의 '꺼져 있음' 사유는 아래 전원 줄이 말한다(같은 말을 두 줄로 쓰지 않는다)
    if (code && !(code === 'powered-off' && off)) {
      const w = whyOf(code);
      out.push({ kind: 'usage', tone: WHY_TONE[w.cls] || 'none', badge: `사용률 값 없음 · ${whyShort(r.why, now)}`, label: `사용률 값 없음 — ${w.s}`, fact: w.l, desc: w.a || '', link: ['#/tools/bm-usage', '사용률'] });
    } else if (!code) {
      out.push({ kind: 'usage', tone: 'none', badge: '사용률 값 없음', label: '사용률 값 없음', fact: '값이 없는 이유를 받지 못했습니다 — 원인을 단정하지 않습니다.', link: ['#/tools/bm-usage', '사용률'] });
    }
  }
  if (off) out.push({ kind: 'off', tone: 'info', badge: '전원 꺼짐', label: '전원 꺼짐', fact: '서버 전원이 꺼져 있습니다.' });
  if (r?.tmpKey) out.push({ kind: 'tmpkey', tone: 'info', badge: '태그 없음', label: '서비스 태그를 아직 읽지 못함', fact: TMPKEY_NOTE });
  // v3.45 물리서버 점검(보증 끝남 · 곧 끝남 · 펌웨어 뒤처짐 · BIOS 다름) — 목록 행의 chk 로(판정은 서버). 모름 · 못 읽음은 신호가 아니다(구역에서 따로 말한다)
  for (const s of chkSignals(r)) out.push(s);
  return out;
}

/**
 * ‹ › · ↑↓ 이웃 — rows 는 연 곳의 보이는 순서(행 객체 · key).
 * 목록에 없으면 index −1. 다만 **방금까지 있던 자리(lastIndex)** 를 알면 그 자리 앞뒤로 이어 간다(gone: true) — 미분류 · 폴더 보기에서
 *   넣기 · 옮기기 · 빼기를 하면 그 서버가 목록에서 빠지는데, 그때 ‹ › 가 둘 다 잠기면 닫고 다시 눌러야 했다(반증 A4).
 *   빠진 자리에는 다음 서버가 올라와 있으므로 '다음' = rows[lastIndex] · '이전' = rows[lastIndex − 1].
 */
export function neighborOfKey(rows, key, lastIndex = -1) {
  const list = Array.isArray(rows) ? rows : [];
  const i = list.findIndex((x) => x && x.key === key);
  if (i >= 0) return { prev: list[i - 1] || null, next: list[i + 1] || null, index: i, total: list.length, gone: false };
  const li = Number.isInteger(lastIndex) && lastIndex >= 0 ? Math.min(lastIndex, list.length) : -1;
  if (li < 0) return { prev: null, next: null, index: -1, total: list.length, gone: false };
  return { prev: list[li - 1] || null, next: list[li] || null, index: -1, total: list.length, gone: true };
}

/**
 * 드로어 안에 보일 쓰기 결과 알림 — 드로어를 연 뒤 · 서버를 넘긴 뒤에 **새로 온 것만**(seen = 그때 이미 있던 알림 객체).
 *   이전 서버의 '옮겼습니다' 를 다음 서버 것처럼 보이지 않게 하고, 글자가 없는 알림은 그리지 않는다.
 */
export const freshNote = (note, seen) => (note && note !== seen && note.text ? note : null);

/** 사용률 출처 표지 — 값이 있을 때만. 행이 '지표마다 다름(구분 모름)' 이면 mixed. */
const srcOf = (r, m, v) => (v == null ? '' : r?.usrc?.mixed ? 'mixed' : r?.usrc?.[m] || '');

/** 타일 4장의 값(그리기는 컴포넌트). 값이 없으면 pct · watts 가 null — '—' 로 그리고 단위를 붙이지 않는다. */
export function bmTiles(r) {
  const cpu = numOrNull(r?.cpu); const mem = numOrNull(r?.mem);
  // 용량: 행 값(사용률 쪽) 먼저 · 없으면 같은 행의 iDRAC 요약(같은 화면의 '하드웨어 요약' 이 32코어인데 타일만 '모름' 이 되지 않게 — 반증 A14)
  const cores = numOrNull(r?.cores) ?? numOrNull(r?.hw?.cpu?.cores);
  const memGB = numOrNull(r?.memGB);
  // 시안 D ‘1 TB’: 1024 GB 이상은 하드웨어 요약과 같은 글자 함수(memSizeText) — 그 아래는 받은 값 그대로(OS 가 보고한 251.6 GB 를 반올림하지 않는다)
  const memSub = memGB != null ? (memGB >= 1024 ? memSizeText(memGB) : `${memGB} GB`) : memText(r?.hw?.mem);
  const spec = cpuText(r?.hw?.cpu);
  const faults = numOrNull(r?.faults);
  const capText = [cores != null ? `${cores}코어` : '', memSub].filter(Boolean).join(' · ');
  return {
    cpu: { pct: cpu, src: srcOf(r, 'cpu', cpu), sub: [cores != null ? `${cores}코어` : '', spec && cores != null && spec !== `${cores}C` ? spec : ''].filter(Boolean).join(' · ') || '코어 수 모름' },
    mem: { pct: mem, src: srcOf(r, 'mem', mem), sub: memSub || '용량 모름' },
    usage: { cap: capText || '용량 모름' },
    power: { watts: numOrNull(r?.watts), sub: `전원 ${powerText(r)}` },
    fault: faults == null ? { state: 'unread', n: null } : { state: faults > 0 ? 'bad' : 'ok', n: faults },
  };
}

/**
 * 식별 · 배치 값 줄 — [{ label, value, mono?, full?, badge?, note?, src?, agent?, muted? }].
 *   서비스 태그는 범위 계정 판본에 없다(서버가 싣지 않는다 — scoped 면 줄 자체를 만들지 않는다).
 */
export function bmKvRows(r, { corpName = (x) => x, scoped = false } = {}) {
  const rows = [
    { label: '법인', value: r?.corp ? corpName(r.corp) : '(미지정)' },
    { label: '종류', value: r?.kind === 'esxi' ? 'ESXi 호스트' : '베어메탈' },
    { label: '폴더', full: true, value: r?.place ? pathText(r.path) : '(미분류)', badge: r?.place ? PLACE_LABEL[r.place] || '' : '',
      note: !r?.place ? (r?.corp ? '아직 폴더가 없습니다' : '법인을 몰라 폴더에 넣을 수 없습니다') : r.place === 'rule' ? '규칙이 넣은 자리입니다(옮기면 손 등록이 됩니다)' : '' },
    { label: '모델', value: r?.model || '—', muted: !r?.model },
  ];
  if (!scoped) rows.push({ label: '서비스 태그', value: r?.serviceTag || '—', mono: true, muted: !r?.serviceTag });
  rows.push({ label: '전원', value: powerText(r), muted: r?.powered == null });
  rows.push({ label: '받는 길', src: r?.src || '', agent: r?.agent || '' });
  return rows;
}

/**
 * 하드웨어 요약 5칸(CPU · 메모리 · 디스크 · NIC · FC HBA) — sum = iDRAC 요약(idrac/hwSummary.js), det = 부품 목록(있을 때만).
 *   요약이 없으면 null(화면이 사유를 말한다). 칸마다 못 읽은 값은 '—'(읽었고 0개인 것과 다르다 — '없음').
 */
export function specCells(sum, det = null) {
  if (!sum) return null;
  const cpu = sum.cpu || null; const mem = sum.mem || null; const disk = sum.disk || null; const nic = sum.nic || null; const hba = sum.hba || null;
  const cores = numOrNull(cpu?.cores); const threads = numOrNull(cpu?.threads);
  const dimms = numOrNull(mem?.dimms);
  const dn = numOrNull(disk?.n); const ssd = numOrNull(disk?.ssd) || 0; const hdd = numOrNull(disk?.hdd) || 0;
  const other = dn != null ? Math.max(0, dn - ssd - hdd) : 0;
  const hn = numOrNull(hba?.n); const hp = numOrNull(hba?.ports);
  // NIC: 값 칸에는 첫 속도 묶음만(칸 폭 — '25G×2 · 1G×2' 는 1440px 드로어의 5칸에서 잘렸다), 나머지 묶음은 아래 줄로. 속도를 못 읽었으면 포트 수.
  const ports = numOrNull(nic?.ports);
  const sp = nicSpeedParts(nic);
  const nicV = sp.length ? sp[0] : (ports != null ? `${ports}포트` : '');
  const nicSub = [sp.slice(1).join(' · '), Array.isArray(det?.nics) ? `어댑터 ${det.nics.length}` : (sp.length && ports != null ? `${ports}포트` : '')].filter(Boolean).join(' · ');
  return [
    { k: 'CPU', v: cpuText(cpu) || '—', s: cores != null ? `${cores}코어${threads != null ? ` / ${threads}스레드` : ''}` : '' },
    { k: '메모리', v: memText(mem) || '—', s: dimms != null ? `DIMM ${dimms}개` : '' },
    { k: '디스크', v: dn == null ? '—' : dn === 0 ? '없음' : (diskSizeText(disk.gb) || `${dn}개`), plain: dn === 0,
      s: dn == null ? '' : dn === 0 ? '읽었고 0개' : [ssd ? `SSD ${ssd}` : '', hdd ? `HDD ${hdd}` : '', other ? `기타 ${other}` : ''].filter(Boolean).join(' · ') },
    { k: 'NIC', v: nicV || '—', s: nicSub },
    { k: 'FC HBA', v: hn == null ? '—' : hn === 0 ? '없음' : `FC ${hn}`, plain: hn === 0, s: hn == null ? '' : hn === 0 ? '읽었고 0개' : (hp ? `${hp}포트` : '') },
  ];
}

/**
 * 부품 목록 — 종류마다 줄({ n: '2 ×' | '', m: 모델, x: 사양 }). rows 가 null 이면 그 종류를 못 읽음 · [] 이면 없음.
 *   글자는 예전 옆 패널(HwPanel)과 같은 값을 모델 칸과 사양 칸으로 나눴을 뿐이다. det 가 없으면 null.
 */
export function partGroups(det) {
  if (!det) return null;
  const nx = (x) => (numOrNull(x?.n) > 1 ? `${x.n} ×` : '');
  const join = (...xs) => xs.filter(Boolean).join(' · ');
  const g = (k, list, f) => ({ k, rows: Array.isArray(list) ? list.map(f) : null });
  return [
    g('CPU', det.cpus, (x) => ({ n: nx(x), m: x.model || '모델 모름', x: join(x.cores ? `${x.cores}코어${x.threads ? `/${x.threads}스레드` : ''}` : (x.threads ? `${x.threads}스레드` : ''), x.mhz ? `최대 ${(x.mhz / 1000).toFixed(1)}GHz` : '') })),
    g('메모리(DIMM)', det.dimms, (x) => ({ n: nx(x), m: [x.gb ? memSizeText(x.gb) : '크기 모름', x.type || '', x.mhz ? `${x.mhz}MHz` : ''].filter(Boolean).join(' '), x: x.maker || '' })),
    g('디스크', det.disks, (x) => ({ n: nx(x), m: x.model || '모델 모름', x: join(x.gb ? diskSizeText(x.gb) : '', x.media ? `${x.media}${x.proto ? `(${x.proto})` : ''}` : (x.proto || '')) })),
    g('스토리지 컨트롤러', det.ctrls, (x) => ({ n: nx(x), m: x.model || '모델 모름', x: x.fw ? `펌웨어 ${x.fw}` : '' })),
    g('NIC', det.nics, (x) => ({ n: '', m: x.model || '모델 모름', x: join(numOrNull(x.ports) != null ? `${x.ports}포트` : '', numOrNull(x.up) != null ? `링크 업 ${x.up}` : '', Array.isArray(x.speeds) && x.speeds.length ? x.speeds.map(speedText).filter(Boolean).join('/') : '') })),
    g('FC HBA', det.hbas, (x) => ({ n: '', m: x.model || '모델 모름', x: x.ports ? `${x.ports}포트` : '' })),
  ];
}

const pad2 = (n) => String(n).padStart(2, '0');
/** 추이 가로축 눈금 글자 — 첫 눈금은 날짜까지('11/25 18시'), 나머지는 시각만. 브라우저 지역 시각. */
export function tickText(ts, withDate = false) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return `${withDate ? `${d.getMonth() + 1}/${d.getDate()} ` : ''}${pad2(d.getHours())}시`;
}

const sameDay = (a, b) => { const x = new Date(a); const y = new Date(b); return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate(); };
const DAY_MS = 86_400_000;
/**
 * 눈금 글자(시안 ⑪ — ‘어제 18시 · 0시 · 6시 · 12시 · 지금’). 기준(ref = 오른쪽 끝)과 같은 날이면 ‘6시’, 하루 전이면 ‘어제 6시’,
 *   더 전이면 날짜(‘11/25 6시’). 시각은 0 을 채우지 않는다(시안 글자 그대로). 브라우저 지역 시각.
 */
export function clockTickText(ts, ref, withDay = false) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const h = `${d.getHours()}시`;
  if (!withDay || sameDay(ts, ref)) return h;
  // ‘어제’ = 달력 하루 전(지금 − 24시간이 아니다 — 서머타임 전환 다음 날에 그제를 어제로 · 어제를 날짜로 썼다: 반증 2 · 폴란드 시간대 재현)
  const y = new Date(Number(ref)); y.setDate(y.getDate() - 1);
  if (sameDay(ts, y.getTime())) return `어제 ${h}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${h}`;
}
/** 분까지 쓴 시각(‘15:50’ · ‘어제 15:50’ · ‘12/21 15:50’) — 정시 눈금이 하나도 없는 짧고 오래된 추이의 마지막 점(재반증 가-2). 날 붙이는 규칙은 clockTickText 와 같다. */
export function clockMinuteText(ts, ref) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (sameDay(ts, ref)) return hm;
  const y = new Date(Number(ref)); y.setDate(y.getDate() - 1);
  if (sameDay(ts, y.getTime())) return `어제 ${hm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}
/** ‘지금’ 이라 쓸 수 있는 오른쪽 끝의 늦음 — 마지막 점이 이보다 오래면 그 시각을 쓴다(수집이 멈춘 그림을 ‘지금’ 이라 하지 않는다). */
export const TREND_NOW_SLACK_MS = 30 * 60_000;
/** 눈금 글자 사이 최소 여백(px) — 이보다 가까우면 사이 눈금을 뺀다(글자 겹침). */
const TICK_PAD_PX = 10;

/**
 * 24시간 추이 그림 값 — rows [{ ts, cpu, mem }](서버가 240점으로 줄인 것). 못 읽은 점은 **선을 끊고**(0 으로 그리지 않는다),
 *   CPU · 메모리가 둘 다 없는 구간은 '못 읽음' 띠로 표시한다.
 * @returns {{ cpu:string, mem:string, gaps:{x:number,w:number}[], ticks:{x:number,text:string,anchor:string}[], lastCpu:number|null, lastMem:number|null, n:number }|null}
 */
/**
 * 추이 그림 틀(시안 Full 604×150 · Narrow 348×130) — 그림 칸 폭 W 로 좁은 화면을 가른다(480 미만).
 *   좁은 화면: 높이 130(값 칸 90) · 눈금 3개 · 못 읽은 띠 안 글자 없음(시안 Narrow 의 40px 띠에는 글자가 없다).
 *   넓은 화면: 높이 150(값 칸 110) · 띠가 40px 이상일 때만 ‘못 읽음’(좁은 띠에 넘치지 않게).
 */
export function trendBox(W, { edge = false } = {}) {
  const w = Number.isFinite(Number(W)) ? Number(W) : 0;
  const narrow = w < 480;
  // 엣지에서 받은 구간 평균(시안 B — ‘이 서버를 수집하는 엣지에서 받았습니다’)은 높이 110(위 10 · 값 칸 80 · 0% 선 90 · 눈금 106) — 폭과 무관.
  //   시안 B 는 넓은 폭만 그렸고, 좁은 폭에서도 Narrow 130 보다 낮은 110 을 쓴다(엣지 행만 높이가 다르다 · 2026-12-25 사용자가 맡긴 결정)
  //   눈금도 시안 B 대로 가운데 하나(‘어제 18시 · 6시 · 지금’ — Narrow 와 같은 고르기 · midTick)
  if (edge === true) return { narrow, midTick: true, H: 110, top: 10, h: 80, gapLabel: (gw) => !narrow && Number(gw) >= 40 };
  return { narrow, midTick: narrow, H: narrow ? 130 : 150, top: 20, h: narrow ? 90 : 110, gapLabel: (gw) => !narrow && Number(gw) >= 40 };
}

export function trendView(rows, { w = 560, top = 20, h = 110, now = Date.now(), narrow = false } = {}) {
  // 시각도 numOrNull 로(Number(null) · Number('') 은 0 = 1970년이 된다 — 반증 A13)
  const list = (Array.isArray(rows) ? rows : []).filter((p) => p && numOrNull(p.ts) > 0);
  if (!list.length) return null;
  const t0 = Number(list[0].ts); const t1 = Number(list[list.length - 1].ts);
  const span = Math.max(1, t1 - t0);
  const x = (ts) => (t1 === t0 ? w : ((Number(ts) - t0) / span) * w);   // 점 하나는 오른쪽 끝(눈금과 같은 자리)
  const y = (v) => top + (1 - Math.max(0, Math.min(100, v)) / 100) * h;
  const path = (k) => {
    let s = ''; let pen = false;
    for (const p of list) {
      const v = numOrNull(p[k]);
      if (v == null) { pen = false; continue; }
      s += `${pen ? 'L' : 'M'}${x(p.ts).toFixed(1)},${y(v).toFixed(1)} `; pen = true;
    }
    return s.trim();
  };
  // 앞뒤가 모두 빠진 홀로 읽힌 점 — 경로가 ‘M’ 하나라 아무것도 그려지지 않았다(재반증 문서-2 — 점 하나뿐인 추이 포함). 그 자리에 점으로 그린다
  const dots = (k) => list.flatMap((p, i) => {
    const v = numOrNull(p[k]);
    if (v == null) return [];
    const prev = i > 0 ? numOrNull(list[i - 1][k]) : null; const next = i < list.length - 1 ? numOrNull(list[i + 1][k]) : null;
    return prev == null && next == null ? [{ x: Number(x(p.ts).toFixed(1)), y: Number(y(v).toFixed(1)) }] : [];
  });
  const last = (k) => { for (let i = list.length - 1; i >= 0; i -= 1) { const v = numOrNull(list[i][k]); if (v != null) return v; } return null; };
  // 둘 다 없는 점이 이어진 구간 — 앞뒤 읽힌 점 사이(끝이면 가장자리까지)를 띠로
  const gaps = []; let start = null; let lastOkX = 0;
  for (const p of list) {
    const none = numOrNull(p.cpu) == null && numOrNull(p.mem) == null;
    const px = x(p.ts);
    if (none) { if (start == null) start = lastOkX; } else { if (start != null && px - start > 0.5) gaps.push({ x: start, w: px - start }); start = null; lastOkX = px; }
  }
  if (start != null && w - start > 0.5) gaps.push({ x: start, w: w - start });
  return { cpu: path('cpu'), mem: path('mem'), cpuDots: dots('cpu'), memDots: dots('mem'), gaps, ticks: trendTicks(t0, t1, { w, now, narrow }), lastCpu: last('cpu'), lastMem: last('mem'), n: list.length, y0: y(0), y50: y(50), y100: y(100), w };
}

/**
 * 가로축 눈금(시안 ⑪ — 1440 ‘어제 18시 · 0시 · 6시 · 12시 · 지금’ · 400 ‘어제 18시 · 6시 · 지금’).
 *   왼쪽 끝 = 첫 점 이후 첫 정시를 **그 자리**에(첫 점이 정시면 x=0) · 하루 전이면 ‘어제’, 더 전이면 날짜. 오른쪽 끝 = 마지막 점이 지금에서 30분 안이면
 *   ‘지금’, 아니면 마지막 점 이전 마지막 정시를 그 자리에(수집이 멈춘 그림을 ‘지금’ 이라 하지 않는다). 글자가 놓인 x 는 늘 그 시각이다(반증 3). 사이 = 시계에 맞춘 6시간 눈금(0 · 6 · 12 · 18시 — 날을 붙이지 않는다) ·
 *   좁은 폭은 가운데에 가장 가까운 하나. 글자 폭을 어림해 겹치는 사이 눈금은 뺀다. 예전 판본은 구간을 4등분한 임의 시각이었다(‘12/18 21시 · 03시 …’).
 *   왼쪽 글자가 오른쪽 반에 놓이면 끝 맞춤 · 끝 글자와 왼쪽 글자가 겹치면 끝 글자를 남긴다 · 정시가 하나도 없는 짧고 오래된 그림(점 하나 포함)은 마지막 점을 분까지(‘15:50’) ·
 *   왼쪽 반에 글자가 없으면 첫 점을 분까지 x=0 에(겹치지 않을 때만).
 * @returns {{x:number, text:string, anchor:'start'|'middle'|'end'}[]}
 */
export function trendTicks(t0, t1, { w = 560, now = Date.now(), narrow = false } = {}) {
  const a = Number(t0); const b = Number(t1);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return [];
  const span = Math.max(1, b - a);
  // 점이 하나뿐(구간 0)이면 그 점은 오른쪽 끝(가장 새 값 자리 — trendView 와 같다)
  const x = (ts) => (b === a ? w : ((ts - a) / span) * w);
  const HOUR = 3_600_000;
  const nowN = Number(now);
  const ref = Number.isFinite(nowN) ? nowN : b;
  const fresh = Number.isFinite(nowN) && Math.abs(nowN - b) <= TREND_NOW_SLACK_MS;
  // 끝 글자도 **그 시각이 놓인 자리**에(반증 3 — 첫 점 18:40 에 ‘어제 18시’ 를 x=0 에 쓰면 최대 59분 어긋나고 사이 눈금 간격이 고르지 않았다):
  //   왼쪽 = 첫 점 이후 첫 정시(첫 점이 정시면 그 자리 x=0 — 시안과 같다) · 오른쪽(오래된 끝) = 마지막 점 이전 마지막 정시. 정시가 없으면(1시간 안 구간) 그 끝 글자를 쓰지 않는다.
  const fl = (ts) => { const d = new Date(ts); d.setMinutes(0, 0, 0); return d.getTime(); };
  // 서머타임이 끝나는 날의 겹치는 1시간: setMinutes 는 같은 지역 시각 둘 중 **앞의 것**으로 풀어 s0 가 첫 점보다 앞(그림 밖)이 되고,
  //   e0 는 한 시간 앞의 정시가 된다(재반증 가-1 — Warsaw 두 번째 02:30 에서 x=-90). 절대 시각으로 한 시간씩 밀어 맞춘다(평소에는 한 번도 돌지 않는다).
  let s0 = fl(a) === a ? a : fl(a) + HOUR;
  while (s0 < a) s0 += HOUR;
  let e0 = fl(b);
  while (e0 + HOUR <= b) e0 += HOUR;
  // 오른쪽 반에 놓인 왼쪽 글자는 끝 맞춤(짧은 창에서 x≈w 에 시작 맞춤이면 오른쪽 여백을 넘어 잘렸다 — 재반증 가-3 덧붙임)
  const start = s0 <= b ? { x: x(s0), text: clockTickText(s0, ref, true), anchor: x(s0) > w / 2 ? 'end' : 'start' } : null;
  const end = fresh ? { x: w, text: '지금', anchor: 'end' } : (e0 >= a && (!start || e0 > s0) ? { x: x(e0), text: clockTickText(e0, ref, true), anchor: 'end' } : null);
  // 사이 후보 — 왼쪽 글자 다음 정시부터 시가 6 의 배수인 것(지역 시각 · 서머타임에도 시를 직접 본다) · 오래된 끝 글자의 정시보다 앞
  const marks = [];
  const lim = end && !fresh ? e0 : b;
  const m = new Date(s0 + HOUR);
  for (let i = 0; m.getTime() < lim && i < 24 * 8; i += 1, m.setTime(m.getTime() + HOUR)) if (m.getHours() % 6 === 0) marks.push(m.getTime());
  const mid = a + span / 2;
  const pick = narrow && marks.length ? [marks.reduce((p, c) => (Math.abs(c - mid) < Math.abs(p - mid) ? c : p))] : marks;
  const out = start ? [start] : [];
  const ext = (t) => { const tw = tickTextWidth(t.text); return t.anchor === 'start' ? [t.x, t.x + tw] : t.anchor === 'end' ? [t.x - tw, t.x] : [t.x - tw / 2, t.x + tw / 2]; };
  const clear = (t, o) => { const [l, r] = ext(t); const [ol, or] = ext(o); return r + TICK_PAD_PX <= ol || or + TICK_PAD_PX <= l; };
  for (const ts of pick) {
    const t = { x: x(ts), text: clockTickText(ts, ref, false), anchor: 'middle' };
    if ((!end || clear(t, end)) && out.every((o) => clear(t, o))) out.push(t);
  }
  // 끝 글자와 왼쪽 글자가 겹치면 **끝 글자를 남긴다** — ‘지금’ · 마지막 정시가 이 그림이 언제 값인지 알려 준다(재반증 가-3: 최신 그림에서 ‘지금’ 이 빠졌다)
  if (end) { if (start && out.length === 1 && !clear(end, start)) out[0] = end; else out.push(end); }
  // 정시가 하나도 없는 짧고 오래된 그림(점 하나 포함) — 마지막 점의 시각을 분까지 그 자리에(재반증 가-2: 글자가 하나도 없어 언제 값인지 알 수 없었다)
  // 오래된 그림에 끝 글자가 없으면(정시가 없거나 그 정시가 왼쪽 글자로 쓰였다) 마지막 점의 시각을 분까지 오른쪽 끝에 — 언제 멈춘 값인지 보이게(3차 반증 참고: 15:40~16:20 → ‘16시’ 하나뿐).
  //   다른 글자와 겹치면 넣지 않고, 글자가 하나도 없을 때는 늘 넣는다
  if (!fresh && !end) {
    const em = { x: w, text: clockMinuteText(b, ref), anchor: 'end' };
    if (!out.length || out.every((o) => clear(em, o))) out.push(em);
  }
  // 왼쪽 반에 글자가 하나도 없으면(정시가 없는 짧은 구간 · 끝 글자에 밀린 왼쪽 글자) 첫 점의 시각을 분까지 x=0 에 — 짧은 구간이 폭 전체로 늘어나 그려져도 어디서 시작했는지 보이게(재촬영 E3: ‘19:40’ 하나뿐이었다)
  if (b > a && !out.some((o) => o.x <= w / 2)) {
    const st = { x: 0, text: clockMinuteText(a, ref), anchor: 'start' };
    if (out.every((o) => clear(st, o))) out.unshift(st);
  }
  return out;
}
/** 눈금 글자 폭 어림(10px 글꼴 — 한글 10 · 그 밖 6). 겹침 판정에만 쓴다. */
export const tickTextWidth = (s) => [...String(s || '')].reduce((n, ch) => n + (/[가-힣]/.test(ch) ? 10 : 6), 0);

/** 표가 알려 준 보이는 순서(키 배열)로 행을 다시 놓는다 — 순서에 없는 행은 뺀다(상한으로 잘린 행). 순서를 모르면 rows 그대로. */
export function orderRows(rows, order) {
  const list = Array.isArray(rows) ? rows : [];
  if (!Array.isArray(order)) return list;
  const by = new Map(list.map((x) => [x.key, x]));
  return order.map((k) => by.get(k)).filter(Boolean);
}
