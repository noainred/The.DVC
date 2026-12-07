/**
 * health/powerEvidence.js — 서비스 점검 '전력 수집(iDRAC/OME)' 행의 **판정 증거**(v3.74.1 반증 4회차 재설계).
 *
 * 왜 스냅샷에서 모으나: 그 행은 '기대한 출처에서 물리 전력 값이 들어오는가' 를 본다. 값(measuredPower.physical)은 스냅샷 시점인데,
 *   예전에는 기대 출처(폴 대상 · 수집기 상태)를 요청 시점에 읽어 두 시각이 어긋났다 — 재시작 직후 첫 pull 이 끝난 뒤 다음 스냅샷까지
 *   '보낸다는 수집기는 있는데 값이 0' 으로 잠깐 주의(반증 3회차 E1 · 4회차 A1), OME 첫 폴 전 주의(4회차 B). 그리고 수집기 상태는 메모리뿐이라
 *   재시작 뒤 처음부터 끊긴 엣지가 출처에서 사라졌다(4회차 F — 원격만이면 '꺼짐', 로컬 값이 있으면 '정상').
 *   이제 store.overlayIdracPower 가 **값을 읽기 전에** capturePowerEvidence() 로 증거를 찍고, 값을 읽은 뒤 settlePowerEvidence() 로 셈을 끝내
 *   measuredPower.evidence 에 둔다 — 행은 그 스냅샷 하나만 보는 순수 함수다(요청마다 등록부를 읽지 않는다 — 4회차 (c) 비용도 사라진다).
 *
 * 같은 시점 규칙(왜 '먼저' 인가):
 *   · pull 은 원격 값을 쓴 **뒤** 상태(hosts)를 쓴다(puller pullOne → setCollectorStatus). 그러니 먼저 찍은 상태가 '보냄' 이면 그 값은 뒤의 읽기에 들어 있다.
 *     값을 읽는 사이에 새 pull 이 끝난 수집기(상태 at 이 바뀜)는 이번 판정에서 신선도를 묻지 않는다(어느 순서든 좁은 경합이 남으므로 둘 다 막는다).
 *   · iDRAC · OME 주기는 값을 쓴 **뒤** 끝난다(poller → pollCycle.noteIdracPollCycle). 먼저 찍은 '이 기동에서 폴한 대상' 의 값은 뒤의 읽기에 들어 있다.
 *
 * 기대 출처(판정 함수는 수집기와 하나 — 반증 3회차 R1 · R4 · E2):
 *   · 로컬 = iDRAC 폴러가 켜져 있고(IDRAC_ENABLED) 폴 대상(idrac/registry.isIdracPollTarget)이며 **이 기동에서 폴한**(pollCycle) iDRAC 서버 · OME 연결.
 *     대상이 있는데 아직 폴하지 않았으면 기대하지 않고 '확인 중'(모름)이다.
 *   · 원격 = pull 대상(collector/pullTarget.isPullTarget) 가운데 '전력을 보내는' 수집기 — 이 기동의 정상 pull 이 받은 전력 호스트 수(state.js hosts)가
 *     있으면 그것, 없으면(재시작 뒤 아직 받지 못함 · 처음부터 실패) 재시작 전 기록(powerSenders.js — 파일). 둘 다 없으면 모름.
 *     보내던 곳이 실패 중이면 주의 · 실패 중인데 보내는지 기록이 없으면 판정 보류(unrecorded) · 아직 받지 못했으면 확인 중 ·
 *     주기 pull 이 꺼졌으면 신선한 값이 있을 때만 정상 · 없으면 출처 아님(pullOff) · 정상 pull 인데 그 수집기의 신선한 값이 0 이면 주의(오래됨).
 *
 * 등록부를 못 읽으면 그 부분은 null(모름) — loadRegistry · loadCollectors 는 읽기 오류 때 빈 목록을 주므로 오류 표지를 먼저 본다(반증 3회차 R2).
 * 증거 수집이 던져도 전력 집계(Overview 합계)를 깨지 않는다 — 호출부(store)가 이 결과만 버린다.
 */
import { config } from '../config.js';
import { loadRegistry as loadIdracRegistry, registryLoadError as idracRegistryLoadError, isIdracPollTarget } from '../idrac/registry.js';
import { lastIdracPollCycle } from '../idrac/pollCycle.js';
import { loadCollectors, registryLoadError as collectorRegistryLoadError } from '../collector/registry.js';
import { isPullTarget } from '../collector/pullTarget.js';
import { getCollectorStatus } from '../collector/state.js';
import { powerSenderOf } from '../collector/powerSenders.js';
import { isMockMode } from '../mock/demo/flags.js';

/** 값을 읽기 **전에** 부른다. 반환값은 settlePowerEvidence 에만 넘긴다(스냅샷에 그대로 싣지 않는다 — 수집기 id 가 들어 있다). */
export function capturePowerEvidence() {
  const cycle = lastIdracPollCycle();
  let local = null;
  let idracErr = null;
  try { idracErr = idracRegistryLoadError(); } catch (e) { idracErr = e || true; }
  if (!idracErr) {
    local = { idrac: 0, ome: 0, attempted: 0, cycleDone: !!cycle, stopped: !!cycle?.stopped };
    for (const s of loadIdracRegistry()) {
      if (!isIdracPollTarget(s)) continue;
      local[s.type === 'ome' ? 'ome' : 'idrac'] += 1;
      if (cycle?.ids?.has(String(s.id))) local.attempted += 1;
    }
  }
  let collectors = null;
  let list = null; let colErr = null;
  try { list = loadCollectors(); colErr = collectorRegistryLoadError({ skipLoad: true }); } catch (e) { colErr = e || true; }
  if (!colErr && Array.isArray(list)) {
    collectors = [];
    for (const c of list) {
      if (!isPullTarget(c)) continue;
      const st = getCollectorStatus(c.id);
      collectors.push({
        id: String(c.id),                              // 신선 수(remoteFresh) 키 — service.js 가 String(collectorId) 로 센다
        key: c.id,                                     // 상태 맵 키(원래 꼴 — 손으로 적은 숫자 id 는 수로 들어 있다 · 반증 5회차 결함 1)
        at: st ? (st.at ?? null) : undefined,          // undefined = 상태 없음(이 기동에서 한 번도 시도하지 않음)
        has: !!st,
        ok: st ? st.ok : undefined,
        hosts: st && Number.isFinite(st.hosts) ? st.hosts : null,   // 이 기동의 정상 pull 이 받은 전력 호스트 수(실패해도 유지 · 없으면 null)
        persisted: powerSenderOf(c.id),                // 재시작 전 기록(true · false · null)
      });
    }
  }
  return {
    pollerOn: config.idrac?.enabled !== false,
    pullerOn: Number(config.collector?.pullIntervalMs) > 0,   // 반증 5회차 결함 2: 주기 pull 꺼짐(COLLECTOR_PULL_INTERVAL_MS=0) — 로컬 pollerOn 과 대칭
    demo: isMockMode() === true, local, collectors,
  };
}

/**
 * 값을 읽은 **뒤** 부른다 — 수집기별 셈을 끝내 스냅샷에 둘 모양(수만 — id 없음)으로 돌려준다.
 * @param {ReturnType<typeof capturePowerEvidence>} ev
 * @param {Map<string, number>|null} remoteFresh 수집 서버 id → 신선한 원격 항목 수(allMeasuredPower physicalOut.remoteFresh)
 */
export function settlePowerEvidence(ev, remoteFresh) {
  if (!ev || typeof ev !== 'object') return null;
  let remote = null;
  if (Array.isArray(ev.collectors)) {
    remote = { targets: ev.collectors.length, live: 0, stale: 0, failing: 0, waiting: 0, unrecorded: 0, pullOff: 0, pullOffStale: 0 };
    for (const c of ev.collectors) {
      const sends = c.hosts != null ? c.hosts > 0 : c.persisted;   // true · false · null(모름)
      if (sends === false) continue;                                // 전력을 보내지 않는 수집기(SAN · 스토리지 전용 등) — 출처가 아니다
      // 주기 pull 이 꺼져 있으면 원격은 기대 출처가 아니다(반증 5회차 결함 2 · 6회차 A): 신선한 값이 있으면 정상, 없으면 출처 아님(pullOff).
      //   상태 꼴(자기등록 · 업그레이드 표지 · 미검증 표지 · 즉시 당김 한 번)로 갈래를 나누지 않는다 — 6회차 A: '상태 없음' 에 기대던 판정이
      //   그 표지들 때문에 영구 '확인 중' · '실패 중' · (즉시 당김 뒤 신선도 경계를 넘으면) '오래됨' 이 됐다. 기다려도 다음 pull 은 오지 않는다.
      if (ev.pullerOn === false) {
        const fresh = remoteFresh instanceof Map ? (Number(remoteFresh.get(c.id)) || 0) : 0;
        if (fresh > 0) remote.live += 1;
        else {
          remote.pullOff += 1;
          // 이 기동에 전력을 받았던 곳(즉시 당김 등)인데 지금 신선한 값이 없다 — 주의로 올리지는 않되(pull 꺼짐 운영에서 늘 생긴다 — 6회차 A-c) 수로 적는다(7회차 1)
          if (c.hosts != null && c.hosts > 0) remote.pullOffStale += 1;
        }
        continue;
      }
      if (c.has && c.ok === false) {
        if (sends === true) remote.failing += 1;
        else remote.unrecorded += 1;   // 실패 중인데 보내는지 기록이 없다(업그레이드 첫 기동 · 새 등록 — 결함 4) — '확인 중' 이 아니라 판정 보류
        continue;
      }
      if (!c.has || c.hosts == null) { remote.waiting += 1; continue; }   // 이 기동에서 아직 정상 pull 을 받지 못했다(자기등록 표지만 있는 상태 포함 · 보내던 곳이어도 확인 중)
      // 이 기동의 정상 pull 이 전력 호스트를 받았다(저하 — 직전 값 유지 — 도 여기). 값을 읽는 사이 새 pull 이 끝났으면 이번에는 판정하지 않는다
      //   (확인 중 — 결함 1: 예전에는 정상으로 세어, 상태를 다른 키로 읽으면 '오래된 표본뿐인데 정상' 이었다). 상태는 capture 와 같은 키(원래 꼴)로 읽는다.
      const changed = (getCollectorStatus(c.key ?? c.id)?.at ?? null) !== c.at;
      if (changed) { remote.waiting += 1; continue; }
      const fresh = remoteFresh instanceof Map ? (Number(remoteFresh.get(c.id)) || 0) : 0;
      if (fresh === 0) remote.stale += 1; else remote.live += 1;
    }
  }
  return { pollerOn: ev.pollerOn !== false, pullerOn: ev.pullerOn !== false, demo: ev.demo === true, local: ev.local ? { ...ev.local } : null, remote };
}
