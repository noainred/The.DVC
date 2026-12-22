/**
 * bmusage/usage.js — 두 경로(iDRAC · OS)의 결과를 **하나의 사용률 행**으로 합친다(순수, v2.550).
 *
 * ── 어느 값을 쓰는가(우선순위와 그 이유) ─────────────────────────────────────
 *  · CPU·메모리 : **OS 우선**, 없으면 iDRAC. OS 는 커널이 세는 값이고 iDRAC 텔레메트리는
 *    BMC 가 샘플링한 집계다 — 같은 서버에서 두 값이 다를 수 있으므로 **어느 쪽을 썼는지 밝힌다**
 *    (`srcOf.cpu` · `srcOf.mem`). 조용히 고르면 사용자가 두 화면의 숫자가 다른 이유를 모른다.
 *  · 디스크·네트워크·HBA : **OS 뿐**이다(iDRAC 텔레메트리에 개별 사용률이 없다).
 *  · I/O(`io_pct`) : **iDRAC 뿐**이고 '집계' 라 디스크·네트워크와 같은 뜻이 아니다 — 참고값이다.
 *
 * ── 대표값을 어떻게 뽑는가 ───────────────────────────────────────────────────
 * 디스크가 6개, NIC 가 4개인 서버의 '사용률' 은 하나가 아니다. **최대값**을 쓴다 —
 * 평균을 쓰면 한 디스크가 100% 인 서버가 17% 로 보인다(병목은 최대에서 온다).
 * ⚠ 최대를 뽑을 때 **`null` 은 건너뛰고, 전부 `null` 이면 `null`** 이다(`rates.maxOrNull`).
 *   0 으로 채우면 '부하 없음' 이라는 거짓이 된다.
 *
 * ⚠⚠ **첫 주기는 CPU·디스크·네트워크·HBA 가 `null` 이다**(Linux 경로). 누적 카운터의 차이가
 *   필요하기 때문이고, 그것이 정상이다. 화면은 '첫 수집 — 다음 주기부터 값이 나옵니다' 라고
 *   말해야 한다(v2.517 규약: '기다리면 되는지' 를 말한다).
 *   Windows 경로는 `Win32_PerfFormattedData_*` 가 순간값이라 첫 주기부터 나온다 — 그 차이도 밝힌다.
 */
import { perSecond, cpuPctFromJiffies, busyPct, linkPct, maxOrNull, sumStrict, maxStrict, spanOk, spanLimitMs,
  deltaOrNull, cpuBreakdownPct, coreMaxPct, awaitMs, avgQueue, retransPct } from './rates.js';
import { PERF_COL_NAMES, JSON_COL_MAX, PEAK_COLS } from './perfCols.js';
import { peakSrcOf } from './peakWindow.js'; // v2.922: 피크 출처(A 창 · B 샘플러 · C PSI)
import { buildDeviceRows, buildMountRows } from './deviceRows.js'; // v2.922: 장치별 이력 행
import { numOrNull } from '../util/numOrNull.js';
import { fcUtilization, fcRateNotes, fcRowPctFields, fcRepresentative, fcPlausibleBps } from './parse/fcRate.js';

const n = numOrNull;   // v2.561: 공용 판정

/** 이전 표본에서 같은 이름의 항목을 찾는다(장치·인터페이스가 추가·제거될 수 있다). */
const findBy = (list, field, val) => (Array.isArray(list) ? list.find((x) => x[field] === val) : null) || null;
/** 이전 표본 시각 — OS·iDRAC 이 **같은 기준**을 쓴다(둘이 갈리면 span 이 그만큼 어긋난다 — v2.550.3). */
const pAtOf = (prev) => n(prev?.at);

/**
 * v2.732(B1-01): 간격을 사람이 읽는 글자로 — **한계보다 길다는 사실과 모순되지 않게** 쓴다.
 *   예전 `Math.round(분)` 은 60.2분 간격을 '60분 전이라(60분 초과)' 로 써서 문장이 스스로 모순됐다. 분 단위로 반올림한 값이
 *   한계(분, 내림) 이하가 되면 초까지(올림) 적는다 — 적은 값은 언제나 한계보다 크다.
 */
function gapText(gapMs, limMs) {
  const limMin = Math.floor(limMs / 60_000);
  const r = Math.round(gapMs / 60_000);
  if (r > limMin) return `${r}분`;
  const totalSec = Math.ceil(gapMs / 1000);
  const m = Math.floor(totalSec / 60); const sec = totalSec % 60;
  return sec ? `${m}분 ${sec}초` : `${m}분`;
}

/**
 * 1회차 점검 D1 — **직전 누적 표본이 같은 장비 · 같은 부팅의 것인가**(순수).
 *   _prev 는 대상 키 하나로 들고 다닌다(poller) — 같은 키의 OS 등록 주소가 다른 장비로 바뀌면 이전 장비의 누적 카운터와 새 장비의 누적 카운터를
 *   차분해 가짜 값(재현: 디스크 busy 100% · 네트워크 8.7 GB/s)을 원시 · 롤업 · 판정에 넣었다. 리셋 판정(rates.js)은 ‘음수 델타’ 뿐이라 더 큰 누적값은 거르지 못한다.
 *   식별은 **주 명령 출력에 이미 있는 값만**(새 SSH 호출 없음): 접속처(등록 host:port) · /proc/stat btime(##STAT) · uname 호스트 이름(##HOST).
 *   ⚠ btime 은 커널 · 시계 보정에 따라 몇 초 흔들릴 수 있어(추정 — 실장비 미확인) 허용 폭을 둔다. 잘못 갈리면 한 주기 첫 표본(값 없음)일 뿐이고 틀린 값은 아니다.
 *   직전 표본에 식별이 없으면(업그레이드 직후 · 예전 상태) 예전처럼 다룬다 — 모름을 ‘다른 장비’ 로 단정하지 않는다.
 */
export const BOOT_SKEW_S = 30;
export function osDeviceOf(target, os) {
  if (!os || !os.ok || os.osKind !== 'linux') return null;
  const h = String(target?.osHost?.host ?? '').trim().toLowerCase().slice(0, 256);
  return { ep: h ? `${h}:${Number(target?.osHost?.port) || 22}` : '', boot: n(os.counters?.btime), hn: String(os.hostname ?? '').trim().toLowerCase().slice(0, 253) };
}
/**
 * 바뀐 까닭 code('' = 같은 장비 · 모름) — 'endpoint'(접속처) · 'boot-time'(부팅 시각 btime) · 'hostname'(호스트 이름).
 *   재확인 N3: btime 은 재부팅뿐 아니라 시계 ‘단계’ 보정에서도 움직인다(커널이 지금 시각 − 가동 시간으로 낸다 — 일반 지식) — 재부팅이라 단정하지 않는다.
 */
export function osDeviceChange(prevDev, cur) {
  if (!prevDev || typeof prevDev !== 'object' || !cur) return '';
  if (prevDev.ep && cur.ep && prevDev.ep !== cur.ep) return 'endpoint';
  const pb = n(prevDev.boot);
  if (pb != null && cur.boot != null && Math.abs(cur.boot - pb) > BOOT_SKEW_S) return 'boot-time';
  if (prevDev.hn && cur.hn && prevDev.hn !== cur.hn) return 'hostname';
  return '';
}
/** iDRAC 쪽 — 등록 id · 주소(텔레메트리 NIC · FC 누적 바이트도 장비마다다). */
export function idracDeviceOf(target) {
  const i = target?.idrac;
  if (!i || typeof i !== 'object') return null;
  return { reg: String(i.regId ?? '').trim(), host: String(i.host ?? '').trim().toLowerCase().slice(0, 256) };
}
export function idracDeviceChanged(prevDev, cur) {
  if (!prevDev || typeof prevDev !== 'object' || !cur) return false;
  return String(prevDev.reg ?? '') !== cur.reg || String(prevDev.host ?? '') !== cur.host;
}
const OS_CHANGE_NOTE = Object.freeze({
  endpoint: '직전 표본과 OS 접속처(등록 주소 · 포트)가 달라 다른 장비의 누적 카운터와 차분하지 않았습니다 — CPU·디스크·네트워크·HBA 사용률은 다음 주기부터 나옵니다(첫 표본으로 다룹니다).',
  'boot-time': '직전 표본 뒤 부팅 시각(btime)이 바뀌어(재부팅 또는 시계 보정) 누적 카운터를 차분하지 않았습니다 — CPU·디스크·네트워크·HBA 사용률은 다음 주기부터 나옵니다.',
  hostname: '직전 표본과 서버 호스트 이름이 달라(같은 주소에 다른 장비가 응답했을 수 있습니다) 누적 카운터를 차분하지 않았습니다 — CPU·디스크·네트워크·HBA 사용률은 다음 주기부터 나옵니다.',
});

/**
 * 한 서버의 한 주기.
 * @param {object} p
 * @param {object} p.target      `targets.resolveTargets()` 의 항목
 * @param {object|null} p.idrac  `redfish.fetchUsage()` 결과
 * @param {object|null} p.os     `osSsh.collectOsUsage()` 결과
 * @param {object|null} p.ent    `collectors/idracEnterprise.collectEnterpriseUsage()` 결과(v2.554)
 * @param {object|null} p.prev   이전 주기의 `{ at, counters }`(같은 서버)
 * @param {number} p.now
 * @param {number|null} [p.intervalMs] 설정 수집 주기 — 누적 카운터 간격 한계(v2.732 B1-01 `rates.spanLimitMs`). 넘기지 않으면 예전 60분.
 * @param {number} [p.slackMs]   간격 한계에 더할 여유(직전 주기 실행 소요 + 이번 주기에서 이 서버가 읽히기까지 — poller.spanArgsFor)
 */
export function buildUsage({ target = {}, idrac = null, os = null, ent = null, prev = null, now = Date.now(), intervalMs = null, slackMs = 0, deviceMax = 32 } = {}) {
  const srcOf = {};
  const notes = [];
  /*
   * v2.744(최종 검토 RV-1): 서버 HBA 대표값(값 또는 '크게 초과로 비움' hba_over)을 **실제로 정한 경로** — 'os' | 'idrac' | null(아무도 못 정함).
   *   srcOf.hba 는 값이 있을 때만 세워지므로(row.src 계약 — 바꾸지 않는다) hba_over 를 세운 경로는 이것으로만 알 수 있다.
   *   노트(OS FC 노트의 대체 문구)와 각주 근거(hbaBasis.recordHbaBasis — 어느 경로의 포트를 셀지)가 이 값을 쓴다. DB 에는 넣지 않는다.
   */
  let hbaRepSrc = null;
  // v2.744(RV-1): OS FC 노트는 iDRAC 경로가 빈 대표값을 채운 **뒤에** 만든다(그 전에 만들면 '대표값은 비웠다' 는 거짓이 된다) — 자리만 잡아 둔다.
  let osFcRows = null; let osFcNotesAt = -1;
  /*
   * v2.732(감사 B1-01): 누적 카운터 간격 한계를 **한 번** 계산해 CPU·디스크 I/O·네트워크·HBA·iDRAC NIC/FC 가 **전부 같은 값**을 쓴다
   *   (v2.731 A2-04 '한 행 안에서 같은 경계' 원칙). 예전 60분 고정은 주기 60분 이상(설정 상한 6시간)에서 매 주기 값을 비웠다.
   */
  const lim = spanLimitMs(intervalMs, slackMs);
  const out = {
    key: target.key, name: target.name, vcenterId: target.vcenterId || '', ts: now,
    cpu_pct: null, mem_pct: null, disk_busy_pct: null, disk_used_pct: null,
    net_pct: null, net_bps: null, hba_pct: null, hba_bps: null, io_pct: null,
    // v2.919 리눅스 성능 1단계 — 새 열은 전부 null 로 시작한다(못 읽은 것은 0 이 아니다). 목록은 perfCols.js 하나.
    ...Object.fromEntries(PERF_COL_NAMES.map((c) => [c, null])),
    // 두 경로를 이번 주기에 읽은 시각(최신값 전용 — 커버리지·신선도 판정이 쓴다). 못 읽었으면 null.
    os_at: null, idrac_at: null,
    // v2.922: 피크(창 안 최대 · 시각) — 창이 없으면 null(0 이 아니다) · 출처 · 실제 창 길이 · 장치 상한 초과 수.
    ...Object.fromEntries(PEAK_COLS.flatMap((c) => [[`${c}_peak`, null], [`${c}_peak_at`, null]])),
    peak_src: 'none', peak_window_s: null, peak_n: null, dev_over: null,
  };
  let deviceRows = []; let mountRows = [];   // v2.922: 장치별 이력·마운트 일 롤업(행 밖 — 폴러가 insertUsage 에 함께 넘긴다)
  let perfOut = null;   // v2.919: 장치별·튜닝·연속 증가 — buildPerf 결과(아래 Linux 분기)

  // ── OS 경로 ────────────────────────────────────────────────────────────────
  const osOk = !!(os && os.ok);
  // 1회차 점검 D1: 직전 누적 표본과 같은 장비인가(OS · iDRAC 따로).
  const osDev = osDeviceOf(target, os);
  const osChange = osDeviceChange(prev?.osDev, osDev);
  const idracDev = idracDeviceOf(target);
  const idracChange = idracDeviceChanged(prev?.idracDev, idracDev);
  const winShape = osOk && os.osKind === 'windows';
  if (winShape) {
    if (n(os.cpuPct) != null) { out.cpu_pct = n(os.cpuPct); srcOf.cpu = 'os'; }
    if (n(os.mem?.usedPct) != null) { out.mem_pct = n(os.mem.usedPct); srcOf.mem = 'os'; }
    const busy = maxOrNull((os.disks || []).map((d) => d.busyPct));
    if (busy != null) { out.disk_busy_pct = busy; srcOf.diskBusy = 'os'; }
    if (n(os.busyOutOfRange) > 0) notes.push(`디스크 ${os.busyOutOfRange}개의 I/O 사용률이 0~100 범위를 벗어나 비웠습니다(보정하지 않았습니다).`);
    // v2.612 COL2612-01: 100% 를 넘는 NIC 사용률은 링크 속도 보고가 틀린 것이다 — 100 으로 자르지 않고 비운 사실을 말한다.
    if (n(os.nicPctOutOfRange) > 0) notes.push(`NIC ${os.nicPctOutOfRange}개의 사용률이 100% 를 넘어(링크 속도 보고가 실제와 다를 수 있습니다) 비웠습니다(처리량은 그대로입니다).`);
    const used = maxOrNull((os.disks || []).map((d) => d.usedPct));
    if (used != null) { out.disk_used_pct = used; srcOf.diskUsed = 'os'; }
    // 서버 전체 디스크 처리량 — 볼륨(고정 디스크)마다의 읽기 + 쓰기 합. 한 볼륨이라도 못 읽었으면 null(부분 합은 거짓이다).
    const wdb = sumStrict((os.disks || []).map((d) => d.bytesPerSec));
    if (wdb != null) out.disk_bps = Math.round(wdb);
    const np = maxOrNull((os.nics || []).map((x) => x.pct));
    if (np != null) { out.net_pct = np; srcOf.net = 'os'; }
    const nb = maxOrNull((os.nics || []).map((x) => x.bytesPerSec));
    if (nb != null) out.net_bps = nb;
    const hp = maxOrNull((os.hbas || []).map((x) => x.pct));
    if (hp != null) { out.hba_pct = hp; srcOf.hba = 'os'; hbaRepSrc = 'os'; }
    // ⚠ Windows FC 처리량 카운터는 표준이 아니다 — 없으면 없다고 둔다(0 을 만들지 않는다).
    if ((os.hbas || []).length && hp == null) notes.push('Windows 에서 HBA 사용률 카운터를 읽지 못했습니다(드라이버가 제공하지 않을 수 있습니다).');
  } else if (osOk && os.osKind === 'linux') {
    const c = os.counters || {};
    // 1회차 점검 D1: 직전 표본이 다른 장비 · 다른 부팅이면 그 누적값과 차분하지 않는다(첫 표본 — 0 이 아니라 null).
    const pc = osChange ? null : (prev?.counters || null);
    const pAt = osChange ? null : n(prev?.at);
    // CPU — jiffies 누적의 차이. v2.731 A2-04: 표본 간격도 넘긴다(디스크·네트워크와 같은 경계 — 긴 공백의 평균을 이번 주기 값으로 쓰지 않는다).
    const cpu = cpuPctFromJiffies(pc?.cpu, c.cpu, pAt, now, lim);
    if (cpu != null) { out.cpu_pct = cpu; srcOf.cpu = 'os'; }
    else if (osChange) notes.push(OS_CHANGE_NOTE[osChange]);
    else if (pc == null) notes.push('첫 수집이라 CPU·디스크·네트워크·HBA 사용률은 다음 주기부터 나옵니다(누적 카운터의 차이가 필요합니다).');
    if (pc != null && !spanOk(pAt, now, lim)) {
      // 조용히 비우지 않는다 — 왜 이번 주기 누적 카운터 값이 없는지 말한다(다음 주기부터 이 표본이 새 기준이다).
      // v2.732(B1-01): 한계는 주기에 비례하므로(주기 × 3 + 여유) 다음 주기 간격은 한계 안이다 — '다음 주기부터' 가 참이 된다.
      const gapMs = pAt != null ? now - pAt : null;
      const basis = n(intervalMs) != null && n(intervalMs) > 0 ? ' — 수집 주기의 3배 + 수집 소요, 최소 60분' : '';
      notes.push(gapMs != null && gapMs > lim
        ? `직전 표본이 ${gapText(gapMs, lim)} 전이라 허용 간격(${Math.floor(lim / 60_000)}분${basis})을 넘어 OS 누적 카운터 사용률(CPU·디스크 I/O·네트워크·HBA)은 이번 주기 비웠습니다(긴 공백의 평균을 지금 값으로 쓰지 않습니다 — 다음 주기부터 나옵니다).`
        : '직전 표본과의 간격이 비정상이라(시각 없음·역행·너무 짧음) OS 누적 카운터 사용률(CPU·디스크 I/O·네트워크·HBA)은 이번 주기 비웠습니다(다음 주기부터 나옵니다).');
    }
    // 메모리 — 순간값이라 첫 주기부터 나온다.
    if (n(os.mem?.usedPct) != null) { out.mem_pct = n(os.mem.usedPct); srcOf.mem = 'os'; }
    // 디스크 busy — io_ticks 증가 / 경과.
    // v2.922: 파티션(옵트인 · part)은 대표값에서 뺀다 — 디스크와 파티션을 함께 세면 같은 I/O 가 두 번 보인다.
    const busy = maxOrNull((c.disks || []).filter((d) => !d.part).map((d) => busyPct(findBy(pc?.disks, 'name', d.name)?.ioTicksMs, d.ioTicksMs, pAt, now, lim)));
    if (busy != null) { out.disk_busy_pct = busy; srcOf.diskBusy = 'os'; }
    // 디스크 사용 공간 — df(순간값).
    const used = maxOrNull((os.mounts || []).map((m) => m.usedPct));
    if (used != null) { out.disk_used_pct = used; srcOf.diskUsed = 'os'; }
    // 네트워크 — rx+tx 초당 바이트, 링크 속도를 아는 인터페이스만 퍼센트.
    const perIf = (c.nets || []).map((x) => {
      const p = findBy(pc?.nets, 'iface', x.iface);
      const rx = perSecond(p?.rxBytes, x.rxBytes, pAt, now, lim);
      const tx = perSecond(p?.txBytes, x.txBytes, pAt, now, lim);
      const bps = sumStrict([rx, tx]);
      return { iface: x.iface, bps, rxBps: rx, txBps: tx, pct: x.virtual ? null : linkPct(maxStrict([rx, tx]), x.bitsPerSec), state: x.state, bitsPerSec: x.virtual ? null : x.bitsPerSec, ...(x.virtual ? { virtual: true } : {}) };
    });
    const np = maxOrNull(perIf.map((x) => x.pct));
    if (np != null) { out.net_pct = np; srcOf.net = 'os'; }
    const nb = maxOrNull(perIf.map((x) => x.bps));
    if (nb != null) out.net_bps = nb;
    // v2.605(COL2605-01): 가상 인터페이스는 '속도를 못 읽은 것' 이 아니라 **판정 대상이 아닌 것**이다 — 따로 센다.
    const virtualIf = perIf.filter((x) => x.virtual).length;
    if (virtualIf) notes.push(`가상 인터페이스(tun/tap·bridge·veth 등) ${virtualIf}개는 보고 속도가 링크 속도가 아니라 사용률(%)에서 뺐습니다(처리량에는 포함).`);
    if (perIf.some((x) => !x.virtual && x.bps != null && x.bitsPerSec == null)) {
      notes.push('링크 속도를 읽지 못한 인터페이스가 있어 그 회선의 사용률(%)은 내지 않았습니다(처리량만).');
    }
    // HBA — tx/rx words(4바이트) 누적. 속도를 모르면 퍼센트 없음.
    // v2.743(감사 DEV-03): 분모는 명목 Gbit 가 아니라 **FC 표준 데이터율**(16GFC 1,600MB/s 등 — parse/fcRate.js)이다.
    //   명목으로 나누면 포화한 포트가 80% 에서 멈춰 기본 임계 90% 알림이 울리지 않았다. 표에 없는 속도는 명목 + 사유 표지.
    /*
     * v2.744(감사 DEV-01): ① 통계를 못 읽은 포트(-1 표지 — parseFcHosts 가 null + countersInvalid)는 처리량을 비운다(전후 어느 쪽이든).
     *   ② 한 방향 처리량이 회선의 **물리 상한**(fcRateCapBps — 데이터율 × 2, 속도 미상 1e12 B/s)을 넘으면 카운터 이상이다 — 값으로
     *   두면 491 PB/s 같은 수치가 원시 표본과 5년 일 롤업 최대(hba_bps_max)에 남는다. 비우고 사유를 센다(조용히 버리지 않는다).
     */
    let fcImplausible = 0;
    // v2.744(회귀 검토 GB-R2): 상한은 직전 표본 속도도 함께 본다(주기 중 재협상 — 큰 쪽) · 1 Gbit 미만 속도는 상한 근거가 아니다(fcRateCapBps).
    const fcCap = (v, bits, prevBits) => { const ok = fcPlausibleBps(v, bits, prevBits); if (v != null && ok == null) fcImplausible += 1; return ok; };
    const perFc = (c.hbas || []).map((x) => {
      const p = findBy(pc?.hbas, 'host', x.host);
      const rx = fcCap(perSecond(p?.rxBytes, x.rxBytes, pAt, now, lim), x.bitsPerSec, p?.bitsPerSec);
      const tx = fcCap(perSecond(p?.txBytes, x.txBytes, pAt, now, lim), x.bitsPerSec, p?.bitsPerSec);
      const bps = sumStrict([rx, tx]);
      const u = fcUtilization(maxStrict([rx, tx]), x.bitsPerSec);
      return { host: x.host, bps, ...fcRowPctFields(u), state: x.state, speedRaw: x.speedRaw, ...(x.countersInvalid ? { countersInvalid: true } : {}) };
    });
    // v2.744(감사 RECENT-02): 대표값은 fcRepresentative 하나 — 크게 넘어 비운 포트가 있으면 다른 포트 값으로 채우지 않는다.
    const rep = fcRepresentative(perFc);
    if (rep.pct != null) { out.hba_pct = rep.pct; srcOf.hba = 'os'; hbaRepSrc = 'os'; }
    if (rep.overBlank) { out.hba_over = true; hbaRepSrc = 'os'; }   // ⚠ DB 열이 아니다(insertUsage 는 열 목록만 읽는다) — 알림 판정(alertRules overFlag)용
    const hb = maxOrNull(perFc.map((x) => x.bps));
    if (hb != null) out.hba_bps = hb;
    // v2.744(최종 검토 RV-1): 노트는 아래 iDRAC 경로 뒤에 이 자리에 끼워 넣는다(순서는 예전 그대로).
    osFcRows = perFc; osFcNotesAt = notes.length;
    const fcUnread = (c.hbas || []).filter((x) => x && x.countersInvalid).length;
    if (fcUnread) notes.push(`FC HBA ${fcUnread}개는 통계 카운터를 읽지 못했습니다(드라이버가 '-1' 표지를 냈습니다 — 링크 다운·칩 재설정 중일 수 있습니다). 그 포트의 처리량·사용률은 비웠습니다(0 이 아닙니다).`);
    // 표지 → 정상 주기: 이번 값은 읽었지만 비교할 직전 값이 없다 — 조용히 비우지 않고 '다음 주기부터' 라고 말한다.
    const fcPrevUnread = (c.hbas || []).filter((x) => x && !x.countersInvalid && findBy(pc?.hbas, 'host', x.host)?.countersInvalid).length;
    if (fcPrevUnread) notes.push(`FC HBA ${fcPrevUnread}개는 직전 주기에 통계 카운터를 읽지 못해('-1' 표지) 이번 주기 처리량·사용률은 비웠습니다(다음 주기부터 나옵니다).`);
    if (fcImplausible) notes.push(`FC HBA 처리량 ${fcImplausible}건이 회선의 물리 상한을 넘어(카운터 이상) 비웠습니다 — 처리량·사용률로 저장하지 않았습니다.`);
    // ⚠ 화면 상세용이고 **DB 에는 넣지 않는다** — 폴러가 적재 직전에 뗀다(v2.550.3).
    out._perIf = perIf; out._perFc = perFc;
    // v2.919 리눅스 성능 1단계 — 새 열·장치별·튜닝(같은 간격 한계 lim · 같은 표본 시각).
    perfOut = buildPerf({ os, pc, pAt, now, lim, prevStreak: osChange ? null : (prev?.streak || null) });
    Object.assign(out, perfOut.cols);
    for (const x of perfOut.notes) notes.push(x);
    // v2.922 피크 — A 안(같은 세션 1초 창) · B 안(샘플러 — 해시가 검증된 파일만) · C(PSI 는 열에 이미 있다 — 출처 표기만).
    const pk = os.peak || null; const smp = os.sampler || null;
    const wS = Number(pk?.windowS) > 0 ? Number(pk.windowS) : 0;
    if (smp?.state === 'ok') {
      for (const c of PEAK_COLS) { const m = smp.metrics?.[c]; if (m) { out[`${c}_peak`] = n(m.peak); out[`${c}_peak_at`] = n(m.at); } }
      out.peak_window_s = n(smp.windowS);
    } else if (wS) {
      for (const c of PEAK_COLS) { const v = pk.server?.[c]; if (v && n(v.peak) != null) { out[`${c}_peak`] = n(v.peak); out[`${c}_peak_at`] = n(v.at); } }
      out.peak_window_s = wS; out.peak_n = wS + 1;
    } else out.peak_window_s = 0;
    out.peak_src = peakSrcOf({ windowS: wS, sampler: smp, psiRead: !!os.perf?.psi?.value });
    /*
     * v2.922(반증 D12): 노트는 **알게 된 사실만** 적는다 — 예산으로 줄인 것(계산) · 창을 돌렸는데 표본 구간이 모자란 것(원인 미확인) · 명령 실패를 따로.
     */
    if (pk?.cycle) notes.push(`이번 주기 피크 창을 ${pk.cycle.capS}초에서 ${pk.cycle.plannedS}초로 줄였습니다 — 대상 수 ÷ 동시성 × 서버당 소요로 계산한 예상 실행 시간이 주기 예산을 넘었습니다(추정 산수)${pk.cycle.plannedS ? '' : '. 피크는 비웠고 PSI(10초 평균)만 보조로 남습니다'}.`);
    const plannedS = Number(pk?.plannedS ?? pk?.wantS) || 0;
    if (pk?.reason === 'error') notes.push('피크 창 명령(1초 간격 읽기)이 실패해 이번 주기 피크는 비웠습니다(원인은 확인하지 못했습니다 — 0 이 아닙니다).');
    else if (pk?.wantS && pk.reason === 'budget' && plannedS < pk.wantS) notes.push(plannedS ? `남은 세션 예산으로 피크 창을 ${pk.wantS}초에서 ${plannedS}초로 줄였습니다(피크는 그 창 안의 최대입니다).` : '남은 세션 예산이 최소 창(2초)보다 짧아 이번 주기 피크 창을 열지 않았습니다(피크는 비웠습니다 — 0 이 아닙니다).');
    if (plannedS && (Number(pk?.shortBy) || 0) > 0) notes.push(`피크 창 ${plannedS}초 중 ${wS}초 구간만 표본을 얻었습니다(출력이 잘렸거나 시각을 읽지 못했을 수 있습니다 — 원인은 확인하지 못했습니다)${wS ? '' : ' — 피크는 비웠습니다'}.`);
    // 장치별 이력 행(물리 디스크·dm/md·물리 NIC·bond · 파티션은 옵트인) — 상한을 넘으면 뺀 수를 행에 적는다.
    const errOf = new Map((perfOut.nicDeltas || []).map((x) => [x.iface, x]));
    const devRes = buildDeviceRows({ key: target.key, ts: now, disks: perfOut.allDisks || [], deviceMax,
      nics: perIf.map((x) => ({ ...x, errDelta: errOf.get(x.iface)?.errDelta ?? null, dropDelta: errOf.get(x.iface)?.dropDelta ?? null })), peaks: pk?.devices || {} });
    deviceRows = devRes.rows; out.dev_over = devRes.over;
    if (devRes.over) notes.push(`장치가 ${devRes.total}개라 상한(${deviceMax})을 넘은 ${devRes.over}개는 장치별 이력에 남기지 않았습니다(대표값에는 포함).`);
    mountRows = buildMountRows({ key: target.key, ts: now, mounts: os.mounts || [], inodes: os.perf?.dfi?.value || [] });
  }
  if (osOk) out.os_at = now;

  // ── iDRAC 경로(빈 칸만 채운다) ─────────────────────────────────────────────
  let idracIf = null; let idracFc = null;
  let idracRep = null;   // v2.744(RV-1): iDRAC 행이 빈 대표값을 정했으면 그 fcRepresentative 결과(OS 노트의 대체 문구가 쓴다)
  if (idrac && idrac.ok) {
    if (out.cpu_pct == null && n(idrac.cpuPct) != null) { out.cpu_pct = n(idrac.cpuPct); srcOf.cpu = 'idrac'; }
    if (out.mem_pct == null && n(idrac.memPct) != null) { out.mem_pct = n(idrac.memPct); srcOf.mem = 'idrac'; }
    if (n(idrac.ioPct) != null) { out.io_pct = n(idrac.ioPct); srcOf.io = 'idrac'; }

    /*
     * ── 텔레메트리 전수 모드(v2.551) ─────────────────────────────────────────
     * iDRAC 의 NIC·FC 통계는 **부팅 이후 누적 바이트**라 OS 경로와 똑같이 두 주기의 차이가
     * 필요하다 — 환산은 `rates.js` 하나가 한다(코어는 하나다).
     * ⚠ **OS 값이 있으면 덮지 않는다**: 커널이 세는 값이 더 정확하고, 같은 서버에서 두 값이
     *   다를 수 있으므로 `srcOf` 로 어느 쪽을 썼는지 밝힌다.
     * ⚠ 첫 주기는 `null` 이다(누적 차이가 없다) — 0 으로 채우지 않는다.
     */
    // 1회차 점검 D1: iDRAC 등록(id · 주소)이 바뀌었으면 이전 장비의 NIC · FC 누적과 차분하지 않는다.
    const pIdrac = idracChange ? null : (prev?.idrac || null);
    if (idracChange && prev?.idrac) notes.push('직전 표본과 iDRAC 등록(id · 주소)이 달라 다른 장비의 NIC·FC 누적 카운터와 차분하지 않았습니다 — iDRAC 네트워크·HBA 값은 다음 주기부터 나옵니다.');
    /*
     * v2.598(감사 IDRAC-2598-03): 누적 카운터의 **분모는 리포트 표본 시각(`at`)의 차이**다. 폴러 시계(prev.at→now)로
     *   나누면, iDRAC 이 리포트를 아직 갱신하지 않아 **같은 카운터를 두 번 읽은 주기**가 0 B/s·0% 가 된다 —
     *   '트래픽 없음' 이라는 거짓이다. 이번 표본 시각이 이전과 같거나 이르면 그 장치는 **판정 보류(null)** 다.
     *   ⚠ 표본 시각이 없는 구버전 이전 상태·리포트는 예전처럼 폴러 시계를 쓴다(그때는 갱신 여부를 알 수 없다).
     */
    let idracStale = 0;
    const idracSpan = (p, x) => {
      const pa = n(p?.at); const ca = n(x?.at);
      if (pa != null && ca != null) {
        if (ca <= pa) { idracStale += 1; return null; }
        return [pa, ca];
      }
      return [idracChange ? null : pAtOf(prev), now];
    };
    const idracRow = (p, x) => {
      const sp = idracSpan(p, x);
      const rx = sp ? perSecond(p?.rxBytes, x.rxBytes, sp[0], sp[1], lim) : null;
      const tx = sp ? perSecond(p?.txBytes, x.txBytes, sp[0], sp[1], lim) : null;
      return { rx, tx };
    };
    if ((idrac.nics || []).length) {
      idracIf = idrac.nics.map((x) => {
        const p = findBy(pIdrac?.nics, 'iface', x.iface);
        const { rx, tx } = idracRow(p, x);
        const bps = sumStrict([rx, tx]);
        return { iface: x.iface, bps, pct: linkPct(maxStrict([rx, tx]), x.bitsPerSec), bitsPerSec: x.bitsPerSec, src: 'idrac' };
      });
      const np = maxOrNull(idracIf.map((x) => x.pct));
      if (out.net_pct == null && np != null) { out.net_pct = np; srcOf.net = 'idrac'; }
      const nb = maxOrNull(idracIf.map((x) => x.bps));
      if (out.net_bps == null && nb != null) out.net_bps = nb;
    }
    if ((idrac.fcs || []).length) {
      let idracImplausible = 0;
      const capI = (v, bits, prevBits) => { const ok = fcPlausibleBps(v, bits, prevBits); if (v != null && ok == null) idracImplausible += 1; return ok; };
      idracFc = idrac.fcs.map((x) => {
        const p = findBy(pIdrac?.fcs, 'host', x.host);
        const r0 = idracRow(p, x);
        // v2.744(DEV-01): OS 경로와 같은 물리 상한 — 카운터 이상을 처리량으로 두지 않는다(GB-R2: 직전 속도 함께 · 1 Gbit 미만 속도는 근거 아님).
        const rx = capI(r0.rx, x.bitsPerSec, p?.bitsPerSec); const tx = capI(r0.tx, x.bitsPerSec, p?.bitsPerSec);
        const bps = sumStrict([rx, tx]);
        // v2.743(DEV-03): OS 경로와 같은 분모(FC 표준 데이터율) — 판정은 parse/fcRate.js 하나.
        const u = fcUtilization(maxStrict([rx, tx]), x.bitsPerSec);
        return { host: x.host, bps, ...fcRowPctFields(u), bitsPerSec: x.bitsPerSec, src: 'idrac' };
      });
      // v2.744(RECENT-02): 대표값 판정은 OS 경로와 같은 fcRepresentative. OS 가 이미 '크게 초과로 비움'(hba_over)을 냈으면
      //   iDRAC 값으로 채우지 않는다(같은 HBA 의 다른 측정으로 가장 바쁜 포트를 덮지 않게 — 빈 칸만 채우는 규칙의 예외가 아니라 그 연장이다).
      const repI = fcRepresentative(idracFc);
      // v2.744(회귀 검토 GB-R4): iDRAC 행이 대표값을 정할 수 있었는가 — OS 가 이미 정했으면(값 또는 '크게 초과로 비움') 노트가 그렇게 말한다.
      const idracForRep = out.hba_pct == null && !out.hba_over;
      if (idracForRep) {
        if (repI.pct != null) { out.hba_pct = repI.pct; srcOf.hba = 'idrac'; }
        else if (repI.overBlank) out.hba_over = true;
        if (repI.pct != null || repI.overBlank) { hbaRepSrc = 'idrac'; idracRep = repI; }
      }
      const hb = maxOrNull(idracFc.map((x) => x.bps));
      if (out.hba_bps == null && hb != null) out.hba_bps = hb;
      for (const t of fcRateNotes(idracFc, 'iDRAC ', { usedForRep: idracForRep })) notes.push(t);
      if (idracImplausible) notes.push(`iDRAC FC 처리량 ${idracImplausible}건이 회선의 물리 상한을 넘어(카운터 이상) 비웠습니다.`);
    }
    if (idracStale) {
      notes.push(`iDRAC 텔레메트리 리포트가 이전 주기 이후 갱신되지 않은 장치 ${idracStale}개는 네트워크·HBA 사용률을 판정하지 않았습니다(같은 값을 두 번 읽어 0 으로 보이지 않게).`);
    }
    // 디스크 — iDRAC 텔레메트리에 busy% 에 해당하는 값이 **사실상 없다**(파서가 `absent` 로 밝힌다).
    //   용량 계열이 읽히면 사용 공간만 채운다.
    const du = maxOrNull((idrac.disks || []).map((d) => d.usedPct));
    if (out.disk_used_pct == null && du != null) { out.disk_used_pct = du; srcOf.diskUsed = 'idrac'; }
  }

  // v2.744(최종 검토 RV-1): OS FC 노트 — iDRAC 이 빈 대표값을 정했으면 그 결과를 넘긴다(노트가 최종 hba_pct·hba_over 와 같은 말을 하게).
  if (osFcRows) {
    const fallback = idracRep ? { label: 'iDRAC', pct: idracRep.pct, overBlank: idracRep.overBlank } : null;
    notes.splice(osFcNotesAt, 0, ...fcRateNotes(osFcRows, '', { fallback }));
  }

  /*
   * ── Enterprise 대체 경로(v2.554) — **빈 칸만** 채운다 ─────────────────────────
   * 사용자 신고: 텔레메트리(Datacenter 전용)가 없는 Enterprise 서버에서 CPU·메모리가 영원히 `—`.
   * ⚠ **OS·텔레메트리 값을 덮지 않는다** — 셋의 측정 방식이 달라 같은 서버에서 값이 다를 수 있다.
   *   어느 쪽을 썼는지 `srcOf`(`idrac-ent`)로 밝힌다. 조용히 고르면 두 화면의 숫자가 다른 이유를
   *   사용자가 알 수 없다(v2.550 `srcOf` 규약의 확장).
   * ⚠ **전력·온도를 사용률로 환산하지 않는다**(사용자 지시 "수집하지 않는다") — 여기서
   *   `watts`·`celsius` 로 무엇을 만들려 하지 말 것.
   * ⚠ `io_pct` 는 iDRAC 계열 값이므로 텔레메트리가 못 읽었을 때만 채운다.
   */
  if ((idrac && idrac.ok) || (ent && ent.ok)) out.idrac_at = now;
  // v2.919: 장치별·튜닝 현재값은 **최신값 전용 JSON 열**(이력 적재는 3단계). Linux 가 아니면 비운다(Windows 는 이번 단계 대상이 아니다).
  out.detail_json = perfOut ? jsonCol(perfOut.detail) : (osOk && winShape ? jsonCol({ osKind: 'windows' }) : null);
  out.tuning_json = perfOut ? tuningCol(perfOut.tuning) : null;
  if (ent && ent.ok) {
    if (out.cpu_pct == null && n(ent.cpuPct) != null) { out.cpu_pct = n(ent.cpuPct); srcOf.cpu = 'idrac-ent'; }
    if (out.mem_pct == null && n(ent.memPct) != null) { out.mem_pct = n(ent.memPct); srcOf.mem = 'idrac-ent'; }
    if (out.io_pct == null && n(ent.ioPct) != null) { out.io_pct = n(ent.ioPct); srcOf.io = 'idrac-ent'; }
  }

  const srcs = [...new Set(Object.values(srcOf))].sort();
  out.src = srcs.join('+');
  out.src_cm = srcCmOf(srcOf);   // v2.993: CPU · 메모리 지표별 출처(화면 출처 색) — 행 출처는 I/O 까지 합쳐 지표를 가르지 못한다
  return {
    row: out, srcOf, notes, devices: deviceRows, mounts: mountRows,
    // v2.929(5단계): 변경 이벤트 사실(해시 · 개수 · 짧은 값만 — 행에는 넣지 않는다: 폴러의 changes.js 가 이전 사실과 비교해 전이만 change_event 에 쓴다).
    changeFacts: perfOut?.changeFacts || null,
    // 6단계 수집 건강: 상태 9종 중 ‘정상인 빈 칸’ 두 가지(첫 주기 · PSI 없음)를 세는 비트 — detail_json 을 다시 파싱하지 않게(값이 아니라 수집 사실).
    perfFlags: perfOut ? { firstSample: !!perfOut.detail?.firstSample, psiAbsent: perfOut.detail?.sections?.psi === 'absent' } : null,
    // 화면 상세용 — DB 에는 넣지 않는다(장치 수 × 주기면 행이 폭주한다).
    detail: {
      osKind: osOk ? os.osKind : null,
      osRead: osOk ? (os.read || []) : [], osMissing: osOk ? (os.missing || []) : [], osAbsent: osOk ? (os.absent || []) : [],
      osError: os && !os.ok ? (os.error || '') : '',
      idracKind: idrac && !idrac.ok ? (idrac.kind || '') : '',
      idracError: idrac && !idrac.ok ? (idrac.error || '') : '',
      idracUsedIds: idrac?.usedIds || null, idracSeenIds: idrac?.seenIds || null,
      mounts: osOk ? (os.mounts || []) : [], mountsMissing: osOk ? (os.mountsMissing || []) : [],
      interfaces: out._perIf || (osOk && winShape ? (os.nics || []) : []) ,
      fc: out._perFc || (osOk && winShape ? (os.hbas || []) : []),
      // iDRAC 이 읽은 장치 목록 — OS 목록과 **나란히** 둔다(어느 경로의 값인지 알 수 있게).
      idracInterfaces: idracIf || [], idracFc: idracFc || [],
      // v2.744(최종 검토 RV-1): 서버 HBA 대표값을 정한 경로('os'|'idrac'|null) — 각주 근거가 그 경로의 포트를 센다(hbaBasis.recordHbaBasis).
      hbaRepSrc,
      idracReports: idrac?.usedReports || [], idracSeenReports: idrac?.seenReports || [],
      idracAbsent: idrac?.absent || [], idracRead: idrac?.read || [],
      idracFull: !!idrac?.full, idracFullTried: !!idrac?.fullTried,
      memDetail: osOk ? (os.mem || null) : null,
      /*
       * Enterprise 대체 경로 상세(v2.554). ⚠ `entRaw` 는 racadm **원문**이다 — 파싱이 빗나가도
       * 사용자가 실제 출력을 보고 알려줄 수 있어야 한다(v2.542 `cliRaw` 규약). 비밀번호는
       * 명령줄에 싣지 않으므로 원문에 없다.
       */
      license: target.license || null,
      entTried: ent ? (ent.tried || []) : [],
      entVia: ent?.via || '',
      entKind: ent && !ent.ok ? (ent.kind || '') : '',
      entError: ent && !ent.ok ? (ent.error || '') : '',
      entUsedPaths: ent?.usedPaths || null,
      entUsedCmd: ent?.usedCmd || '',
      entUsedStat: ent?.usedStat || null,
      entSeenSensors: ent?.seenSensors || [],
      entSkipped: ent?.skipped || [],
      entSshTried: ent?.sshTried || [],
      entRaw: ent?.raw || '',
      entMs: ent?.ms ?? null,
      firstSample: !!(osOk && os.osKind === 'linux' && (!prev || osChange)),
      // 1회차 점검 D1: 첫 표본으로 다룬 까닭(접속처 · 재부팅 · 호스트 이름) — 없으면 ''.
      osDeviceChange: osChange,
    },
    /*
     * 다음 주기용 — 누적값만 들고 간다(비밀·원문은 담지 않는다).
     * ⚠ **iDRAC 카운터도 담아야 한다**(v2.551): 안 담으면 iDRAC 경로가 매 주기 '첫 표본' 이 되어
     *   네트워크·HBA 가 영원히 `null` 이다. Windows 는 OS 누적값이 필요 없지만(순간값) iDRAC
     *   카운터는 OS 종류와 무관하게 필요하므로 **`next` 를 OS 조건에 묶지 않는다**.
     */
    next: (() => {
      const osCounters = osOk && os.osKind === 'linux' ? os.counters : null;
      const idracCounters = (idrac && idrac.ok && ((idrac.nics || []).length || (idrac.fcs || []).length))
        ? { nics: idrac.nics || [], fcs: idrac.fcs || [] } : null;
      if (!osCounters && !idracCounters) return null;
      // v2.919: 오류·드롭 '연속 증가 주기 수'(반복 → bad 판정의 근거) — 누적 카운터와 같은 수명(인메모리).
      // 1회차 점검 D1: 장비 식별을 함께 든다(다음 주기가 같은 장비 · 같은 부팅인지 본다 — 비밀 · 원문 없음).
      return { at: now, counters: osCounters, idrac: idracCounters, ...(osCounters && osDev ? { osDev } : {}), ...(idracCounters && idracDev ? { idracDev } : {}), ...(perfOut ? { streak: perfOut.streak } : {}) };
    })(),
  };
}


/* ════════════════════════════════════════════════════════════════════════════
 * v2.919 리눅스 성능 1단계 — 새 열 · 장치별 · 튜닝 현재값(순수).
 * ════════════════════════════════════════════════════════════════════════════ */

/** 장치별 행 상한 — detail_json 이 서버당 수 KB 를 넘지 않게(파티션·가상 장치는 이미 isWholeDisk·virtual 로 빠진다). */
export const PERF_DEVICE_MAX = 32;
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);

/** JSON 열 직렬화 — 상한을 넘으면 잘린 JSON 대신 `{truncated:true}` 를 둔다(읽는 쪽이 깨진 JSON 을 받지 않게). */
export function jsonCol(obj) {
  if (obj == null) return null;
  let sJson = '';
  try { sJson = JSON.stringify(obj); } catch { return null; }
  return sJson.length > JSON_COL_MAX ? JSON.stringify({ truncated: true, bytes: sJson.length }) : sJson;
}

/**
 * v2.923 — 튜닝 열은 감지 목록(프로세스 이름 · 유닛 · 포트)이 커서 상한을 넘을 수 있다. 넘으면 통째로 `{truncated}` 가 되어 **sysctl 까지 잃는다** —
 *   목록을 큰 것부터 빼고(빈 목록이 아니라 null + `trimmed` 로 밝힌다 — ‘없음’ 과 섞지 않는다) 다시 잰다. 그래도 넘으면 예전 규약(`{truncated}`).
 */
export function tuningCol(tuning) {
  let cur = tuning;
  const trimmed = [];
  for (const k of ['procs', 'units', 'ports', 'xfs', 'netq']) {
    const j = jsonCol(cur);
    if (j == null || !j.startsWith('{"truncated":true')) return j;
    if (cur && cur[k] != null) { cur = { ...cur, [k]: null, trimmed: [...trimmed, k] }; trimmed.push(k); }
  }
  return jsonCol(cur);
}

/** 구획 상태 한 글자 — 'ok' | 'absent' | 'missing'. */
const secState = (x) => (!x ? 'missing' : x.absent ? 'absent' : x.missing ? 'missing' : 'ok');

/**
 * 서버 전체 디스크 처리량(읽기 + 쓰기 bytes/s) — 서비스 인벤토리 '추가 자료'.
 *   ⚠ dm-*(LVM · 다중 경로) · md*(소프트 RAID) · PowerPath(emcpower*) · HDLM(sddlm*) · DRBD · bcache · ZFS 볼륨(zd*) · Open CAS(cas*) · Veritas(VxDMP* · VxVM*)는 **밑의 디스크와
 *     같은 I/O** 를 다시 센다 — 물리 장치만 더한다. 물리 장치가 하나도 없으면(이름을 못 가린 환경) 그 가운데 가장 큰 것 하나를 쓴다(더하면 층마다 겹친다). 한 장치라도 못 읽었으면 null(sumStrict — 부분 합은 거짓이다 · 첫 표본 · 새로 꽂은 디스크의 첫 주기).
 *   NVMe 다중 경로는 한 이름공간이 앞 장치(nvme0n1)와 경로 장치(nvme0c0n1 · nvme0c1n1)로 함께 나온다 — 커널에 따라 앞 장치의 카운터가 0 에 머물러(경로에만 쌓인다)
 *     앞 장치만 믿으면 바쁜 서버가 0 으로 보인다. 이름공간마다 '앞 장치' 와 '경로의 합' 가운데 큰 쪽을 쓴다.
 * @param {{name:string, rBps:number|null, wBps:number|null}[]} disks 파티션을 뺀 장치
 */
export function diskTotalBps(disks = []) {
  const one = (d) => sumStrict([d.rBps, d.wBps]);
  const name = (d) => String(d?.name || '').slice(0, 64);
  const layered = (d) => /^(?:(?:dm-|md|drbd|bcache|zd|cas)\d|md_|emcpower|sddlm[a-z]|Vx(?:DMP|VM)\d)/.test(name(d));
  const vals = []; const nvme = new Map();
  for (const d of disks) {
    if (layered(d)) continue;
    const m = /^nvme(\d+)(c\d+)?n(\d+)$/.exec(name(d)); if (!m) { vals.push(one(d)); continue; }
    const k = `${m[1]}n${m[3]}`; if (!nvme.has(k)) nvme.set(k, { head: [], path: [] }); nvme.get(k)[m[2] ? 'path' : 'head'].push(one(d));
  }
  for (const { head, path } of nvme.values()) {
    const both = [head, path].filter((l) => l.length).map(sumStrict);
    vals.push(both.includes(null) ? null : Math.max(...both));
  }
  return vals.length ? sumStrict(vals) : maxOrNull(disks.map(one));
}

/**
 * 한 서버 한 주기의 새 지표(순수). Linux OS 경로를 읽었을 때만 부른다.
 * @returns {{cols:object, detail:object, tuning:object, streak:object, notes:string[]}}
 */
export function buildPerf({ os, pc = null, pAt = null, now, lim, prevStreak = null } = {}) {
  const c = os?.counters || {};
  const perf = os?.perf || {};
  const notes = [];
  const cols = Object.fromEntries(PERF_COL_NAMES.map((k) => [k, null]));

  // ── CPU ────────────────────────────────────────────────────────────────────
  const br = cpuBreakdownPct(pc?.cpuExt, c.cpuExt, pAt, now, lim);
  cols.cpu_user_pct = br.user; cols.cpu_sys_pct = br.sys; cols.cpu_iowait_pct = br.iowait; cols.cpu_steal_pct = br.steal;
  cols.cpu_core_max_pct = coreMaxPct(pc?.cpuExt?.cores, c.cpuExt?.cores, pAt, now, lim);
  const st = perf.stat?.value || null;
  const cores = n(st?.coreCount);
  const ld = perf.load?.value || null;
  cols.load1 = n(ld?.load1); cols.load5 = n(ld?.load5); cols.load15 = n(ld?.load15);
  // 런큐/코어 = load1 ÷ 코어(설계 §4 ‘런큐 ÷ 코어’). 코어 수를 모르면 null(지어내지 않는다). ⚠ Linux load 는 D 상태도 센다 — 근거에 PSI 를 함께 싣는다.
  cols.runq_per_core = cols.load1 != null && cores != null && cores > 0 ? Math.round((cols.load1 / cores) * 100) / 100 : null;
  const ctxtPs = perSecond(pc?.ctxt, c.ctxt, pAt, now, lim);
  cols.ctxt_ps = ctxtPs == null ? null : Math.round(ctxtPs);
  cols.procs_blocked = n(st?.procsBlocked);
  const psi = perf.psi?.value || null;
  cols.psi_cpu_some10 = n(psi?.cpu?.some?.avg10); cols.psi_cpu_some60 = n(psi?.cpu?.some?.avg60);
  cols.psi_mem_full10 = n(psi?.memory?.full?.avg10); cols.psi_mem_full60 = n(psi?.memory?.full?.avg60);
  cols.psi_io_full10 = n(psi?.io?.full?.avg10); cols.psi_io_full60 = n(psi?.io?.full?.avg60);

  // ── 메모리 ─────────────────────────────────────────────────────────────────
  const vm = c.vm || null; const pvm = pc?.vm || null;
  const rate = (k) => { const v = perSecond(pvm?.[k], vm?.[k], pAt, now, lim); return v == null ? null : r1(v); };
  cols.swap_in_ps = rate('pswpin'); cols.swap_out_ps = rate('pswpout'); cols.pgmajfault_ps = rate('pgmajfault');
  cols.oom_kill_delta = deltaOrNull(pvm?.oomKill, vm?.oomKill, pAt, now, lim);

  // ── 디스크(장치별 → 대표값 최대) ────────────────────────────────────────────
  const findDisk = (name) => (Array.isArray(pc?.disks) ? pc.disks.find((d) => d.name === name) : null) || null;
  const allDisks = (c.disks || []).map((d) => {
    const p = findDisk(d.name);
    const dr = perSecond(p?.reads, d.reads, pAt, now, lim); const dw = perSecond(p?.writes, d.writes, pAt, now, lim);
    const iops = sumStrict([dr, dw]);
    const rb = perSecond(p?.readBytes, d.readBytes, pAt, now, lim); const wb = perSecond(p?.writeBytes, d.writeBytes, pAt, now, lim);
    return {
      name: String(d.name || '').slice(0, 64),
      // v2.922: 장치별 이력 열(읽기/쓰기 분리) · 파티션 표시(옵트인)
      rIops: dr == null ? null : r1(dr), wIops: dw == null ? null : r1(dw), rBps: rb == null ? null : Math.round(rb), wBps: wb == null ? null : Math.round(wb),
      ...(d.part ? { part: true } : {}),
      busyPct: busyPct(p?.ioTicksMs, d.ioTicksMs, pAt, now, lim),
      iops: iops == null ? null : r1(iops),
      awaitMs: awaitMs(p, d, pAt, now, lim),
      aqu: avgQueue(p?.weightedTicksMs, d.weightedTicksMs, pAt, now, lim),
      inFlight: n(d.inFlight),
    };
  });
  const disks = allDisks.filter((d) => !d.part).map(({ rIops: _a, wIops: _b, rBps: _c, wBps: _d, ...rest }) => rest);   // 대표값·detail 은 예전 모양(파티션 제외)
  cols.disk_iops = maxOrNull(disks.map((d) => d.iops));
  cols.disk_bps = diskTotalBps(allDisks.filter((d) => !d.part));
  cols.disk_await_ms = maxOrNull(disks.map((d) => d.awaitMs));
  cols.disk_aqu = maxOrNull(disks.map((d) => d.aqu));
  cols.disk_inflight = maxOrNull(disks.map((d) => d.inFlight));

  // ── 네트워크(물리 NIC 만 — 가상 인터페이스의 드롭은 브리지·veth 정책이라 회선 오류가 아니다) ──────────────
  const findNet = (iface) => (Array.isArray(pc?.nets) ? pc.nets.find((x) => x.iface === iface) : null) || null;
  const nics = (c.nets || []).filter((x) => !x.virtual).map((x) => {
    const p = findNet(x.iface);
    const d = (k) => deltaOrNull(p?.[k], x[k], pAt, now, lim);
    const rxE = d('rxErrs'); const txE = d('txErrs'); const rxD = d('rxDrop'); const txD = d('txDrop');
    return { iface: String(x.iface || '').slice(0, 64), errDelta: sumStrict([rxE, txE]), dropDelta: sumStrict([rxD, txD]), rxErrDelta: rxE, txErrDelta: txE, rxDropDelta: rxD, txDropDelta: txD, state: x.state || '' };
  });
  cols.net_err_delta = maxOrNull(nics.map((x) => x.errDelta));
  cols.net_drop_delta = maxOrNull(nics.map((x) => x.dropDelta));
  cols.tcp_retrans_pct = retransPct(pc?.tcp, c.tcp, pAt, now, lim);

  // ── 연속 증가(반복 → bad) — 이번 값이 null 이면 판정 보류: 직전 연속값을 그대로 둔다(끊지도 늘리지도 않는다 — alertRules 의 null 규약) ──
  const step = (prevN, v) => (v == null ? (n(prevN) ?? 0) : v > 0 ? (n(prevN) ?? 0) + 1 : 0);
  const streak = {
    netErr: step(prevStreak?.netErr, cols.net_err_delta),
    netDrop: step(prevStreak?.netDrop, cols.net_drop_delta),
    oom: step(prevStreak?.oom, cols.oom_kill_delta),
  };

  const sections = Object.fromEntries(Object.entries(perf).map(([k, v]) => [k, secState(v)]));
  if (sections.psi === 'absent') notes.push('이 커널에는 PSI(/proc/pressure)가 없습니다 — 커널 4.20 미만이거나 RHEL 8 계열에서 psi=1 부팅 옵션이 꺼져 있습니다. PSI 칸은 ‘없음’ 이고 못 읽은 것과 다릅니다.');
  if (os?.truncated) notes.push(`수집 출력이 상한에서 잘려 마지막 구획${(os.cutSections || []).length ? `(${os.cutSections.join('·')})` : ''}과 그 뒤를 받지 못했습니다 — 잘린 줄은 쓰지 않았고 그 칸은 ‘못 읽음’ 입니다(다음 주기는 첫 표본).`);
  if ((os?.linesCapped || []).length) notes.push(`줄 상한에 닿은 구획(${os.linesCapped.join('·')})은 앞쪽 장치만 읽었습니다 — 대표값(최대)은 읽은 장치 기준입니다.`);
  if (st?.coresTruncated) notes.push(`코어가 ${st.coreCount}개라 코어별 최고 사용률은 앞쪽 일부 코어로만 계산했습니다.`);

  const dfi = perf.dfi?.value || null;
  const detail = {
    v: 1, at: now, osKind: 'linux', firstSample: pc == null,
    cores, coresTruncated: !!st?.coresTruncated, procsRunning: n(st?.procsRunning), threads: n(ld?.threads),
    psi: psi ? {
      cpu: psi.cpu ? { some10: n(psi.cpu.some?.avg10), some60: n(psi.cpu.some?.avg60), some300: n(psi.cpu.some?.avg300) } : null,
      memory: psi.memory ? { some10: n(psi.memory.some?.avg10), full10: n(psi.memory.full?.avg10), full60: n(psi.memory.full?.avg60), full300: n(psi.memory.full?.avg300) } : null,
      io: psi.io ? { some10: n(psi.io.some?.avg10), full10: n(psi.io.full?.avg10), full60: n(psi.io.full?.avg60), full300: n(psi.io.full?.avg300) } : null,
    } : null,
    disks: disks.slice(0, PERF_DEVICE_MAX), disksTotal: disks.length,
    nics: nics.slice(0, PERF_DEVICE_MAX), nicsTotal: nics.length,
    inodes: dfi ? dfi.slice(0, 16) : null,
    streak, sections, truncated: !!os?.truncated,
    ...((os?.cutSections || []).length ? { cutSections: os.cutSections.slice(0, 4) } : {}),
    ...((os?.linesCapped || []).length ? { linesCapped: os.linesCapped.slice(0, 8) } : {}),
  };
  const sy = perf.sysctl?.value || null; const hp = perf.hugepages?.value || null;
  const bq = perf.blkq?.value || null; const irq = perf.irq?.value || null;
  const tuning = {
    v: 1, at: now,
    sysctl: sy, hugepages: hp,
    blkq: bq ? bq.slice(0, PERF_DEVICE_MAX) : null,
    // v2.922(D7): 상한(store.blkqMax)·물리 우선으로 자르기 전 장치 수 — 화면이 ‘n개 중 m개’ 를 말할 수 있게.
    blkqTotal: bq ? (Number(bq.total) || bq.length) : null,
    irq: irq ? { irqbalance: irq.irqbalance, nicIrqs: irq.nicIrqs, spreadMin: irq.spreadMin, spreadMax: irq.spreadMax, cpus: irq.cpus } : null,
    /*
     * v2.923(4단계 — 튜닝 탭 · 용도 프로파일): 감지 · 튜닝 사실(parse/linuxFacts.js). 판정은 하지 않는다 — 튜닝(tuning/judge.js) · 용도(profiles/match.js)가
     *   이 사실을 읽는다. ‘구획은 왔는데 0줄’(absent)은 ‘없음’ 의 양성 증거라 계정 · 커널 인자 · xfs 는 빈 목록으로, 못 읽음(missing)은 null 로 둔다.
     */
    os: perf.osrel?.value || null,
    // v2.923(반증 R7): systemctl 이 실패한 칸은 null(확인 불가) — running 목록 · 실패 수를 따로(한쪽만 읽혔을 수 있다).
    units: perf.units?.value ? { list: Array.isArray(perf.units.value.units) ? perf.units.value.units.slice(0, 256) : null, failed: n(perf.units.value.failed), capped: !!perf.units.value.capped } : null,
    ports: perf.ports?.value ? { list: perf.ports.value.ports.slice(0, 512), capped: !!perf.ports.value.capped } : null,
    procs: perf.procs?.value ? { list: perf.procs.value.names.slice(0, 512), capped: !!perf.procs.value.capped } : null,
    accounts: perf.acct?.value || (perf.acct?.absent ? [] : null),
    kargs: perf.kargs?.value || (perf.kargs?.absent ? {} : null),
    softnet: perf.softnet?.value || null,
    netq: perf.netq?.value || (perf.netq?.absent ? [] : null),
    xfs: perf.xfs?.value || (perf.xfs?.absent ? [] : null),
    memTotalKb: os?.mem?.totalBytes != null ? Math.round(os.mem.totalBytes / 1024) : null,
    cores,
    sections: {
      sysctl: sections.sysctl || 'missing', hugepages: sections.hugepages || 'missing', blkq: sections.blkq || 'missing', irq: sections.irq || 'missing',
      osrel: sections.osrel || 'missing', units: sections.units || 'missing', ports: sections.ports || 'missing', procs: sections.procs || 'missing', acct: sections.acct || 'missing',
      kargs: sections.kargs || 'missing', softnet: sections.softnet || 'missing', netq: sections.netq || 'missing', xfs: sections.xfs || 'missing',
    },
  };
  /*
   * v2.929(5단계 — 점검 소모품 · 변경 이벤트 · 설계 PROFILES §14): 소모품 사실(판정 전 — 판정은 폴러가 이 노드 설정 기준값으로 health.js 에서)과
   *   변경 감지 사실(해시 · 개수 · 짧은 값 — 설정 파일 내용 · dmesg 원문은 명령 단계에서 이미 없다). 못 읽은 구획은 null(지어내지 않는다).
   */
  const ch = perf.changes?.value || null;
  const dm = perf.dmesg?.value || null;
  detail.hfacts = {
    chrony: perf.chrony?.value || null,
    dmesg: dm ? (dm.failed ? { failed: true, rc: dm.rc ?? null } : { err: dm.err, warn: dm.warn, err24: dm.err24, warn24: dm.warn24 }) : null,
    upS: ch ? ch.upS : null, kernel: ch ? ch.kernel : null, needsRestart: ch ? ch.needsRestart : null, nrAbsent: !!ch?.nrAbsent, nrSkipped: !!ch?.nrSkipped,
    firewalld: ch ? ch.firewalld : null, fd: ch ? ch.fd : null, conntrack: ch ? ch.conntrack : null,
    oomTotal: n(vm?.oomKill),
    sections: { chrony: sections.chrony || 'missing', dmesg: sections.dmesg || 'missing', changes: sections.changes || 'missing' },
  };
  const changeFacts = ch ? {
    bootId: ch.bootId, upS: ch.upS, kernel: ch.kernel, needsRestart: ch.needsRestart, rpmdbAt: ch.rpmdbAt, dnf: ch.dnf,
    sysctlCrc: ch.sysctlCrc, sysctlFiles: ch.sysctlFiles, cronFiles: ch.cronFiles, spool: ch.spool, spoolPerm: ch.spoolPerm, firewalld: ch.firewalld,
    // 화이트리스트 sysctl 값(키 이름 · 값 — 숫자 · 짧은 값)과 TuneD · SELinux · 실패 유닛 수는 이미 읽은 구획에서(새 명령 없음).
    sysctl: sy ? Object.fromEntries(Object.entries(sy).filter(([k]) => k !== 'tuned.active_profile').slice(0, 64)) : null,
    tuned: sy && typeof sy['tuned.active_profile'] === 'string' ? sy['tuned.active_profile'] : null,
    selinux: perf.osrel?.value?.selinux ?? null,
    unitsFailed: perf.units?.value ? n(perf.units.value.failed) : null,
  } : null;
  return { cols, detail, tuning, streak, notes, allDisks, nicDeltas: nics, changeFacts };
}

/**
 * v2.993(출처 색 — 설계 bm-folders §13): CPU · 메모리 **지표별** 출처를 두 글자로(최신값 `src_cm` 칸).
 *   o = OS(SSH) · i = iDRAC 텔레메트리 · e = iDRAC 대체 수집(Enterprise) · - = 그 지표 값 없음. 순서는 CPU, 메모리.
 *   글자 하나로 둔 이유: 최신값 글자 칸은 16자에서 자른다(db.js TEXT_EXTRA) · 엣지 → 중앙 정제가 꼴(`SRC_CM_RE`)만 보고 받는다.
 */
const SRC_CODE = Object.freeze({ os: 'o', idrac: 'i', 'idrac-ent': 'e' });
export function srcCmOf(srcOf = {}) {
  const c = (v) => SRC_CODE[v] || '-';
  return `${c(srcOf?.cpu)}${c(srcOf?.mem)}`;
}

