/**
 * routes/admin/collectWorkers.js — 수집 작업자(설계 docs/design/multi-process 1단계 · 화면 '설정 › 수집 주기 · 임계 › 수집 작업자').
 *
 * 권한: 조회는 관리자 · 전체 범위(전 법인 vCenter 의 이름 · 수량 · 수집 상태가 실린다). 켜고 끄기 · 작업자 수 · 고정 · 다시 배정 · 다시 시도는 **설정 소유자 등급** —
 *   전 법인 vCenter 수집을 맡는 프로세스 구성을 바꾼다. 쓰기는 감사에 남긴다. 응답에 vCenter 주소 · 계정 · 설정 폴더 경로를 싣지 않는다.
 * 적용 시점: 저장은 파일에 쓰고, 실제 작업자 · 배정은 **다음 수집 주기**에 맞춰진다(store.refresh → syncVcenterWorkers) — 저장 직후 한 번 수집을 당겨 준다.
 *   끄기는 작업자가 끝난 것을 확인한 뒤에 포탈이 직접 수집한다(같은 vCenter 를 둘이 수집하지 않는다 — vcenterDispatch.js).
 */
import os from 'node:os';
import { logAudit } from '../../audit.js';
import { store } from '../../store.js';
import { config, loadVcenterConfig, vcenterRegistryUnknown } from '../../config.js';
import { adminOnly, fullScopeOnlyWith, requireSettingsOwner } from './shared.js';
import { unreadMark } from '../settingsUnreadMark.js';
import { vcenterWorkerStatus, requestVcenterRebalance, resumeVcenterWorker, versionHaltReason, PROBATION_MS } from '../../collectWorker/vcenterDispatch.js';
import { WORKER_HEAP_MB } from '../../collectWorker/supervisor.js';
import { collectWorkerSettingsWriteRefusal, saveCollectWorkerSettings, loadCollectWorkerSettings, COUNT_MAX, COLLECT_WORKERS_LOCKED_REASON } from '../../collectWorker/settings.js';
import { buildVcenterWorkerView } from '../../collectWorker/statusView.js';
import { maxVcWorkerCount } from '../../collectWorker/assign.js';
import { lastLoopWindowOf } from '../../perf/monitor.js';
import { pickCpu } from '../../perf/cpuProfile.js';
import { memAvailableBytes } from '../../util/memAvailable.js';

const fullScopeOnly = fullScopeOnlyWith('수집 작업자는 전 법인 vCenter 수집에 걸친 설정이라 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다.');
const WORKER_NAME = /^vc-(?:[1-9]|1[0-6])$/;

/**
 * vCenter 등록부에서 화면에 쓸 칸만 꺼낸다(자격증명 · 주소는 이 함수 밖으로 나가지 않는다). 못 읽었으면 `unread` — 빈 목록을 '등록 없음' 으로 말하지 않게.
 * @returns {{list:Array<{id:string,name:string,location:object|null,collectMode:string|undefined,enabled:boolean|undefined,maintenance:boolean,pollIntervalSec:number|null}>, unread:boolean}}
 */
function registryList() {
  try {
    const r = loadVcenterConfig();
    const list = (Array.isArray(r?.vcenters) ? r.vcenters : []).filter((vc) => vc && typeof vc.id === 'string' && vc.id)
      .map((vc) => ({ id: vc.id, name: vc.name, location: vc.location && typeof vc.location === 'object' ? { city: vc.location.city, country: vc.location.country } : null,
        collectMode: vc.collectMode, enabled: vc.enabled, maintenance: !!vc.maintenance,
        // vCenter 별 수집 주기(고지연 vCenter 는 길게 잡는다) — '오래됨' 판정이 이 주기로 한다(전역 주기로 보면 정상인 vCenter 가 늦은 것으로 보인다).
        pollIntervalSec: Number.isFinite(Number(vc.pollIntervalSec)) && Number(vc.pollIntervalSec) > 0 ? Number(vc.pollIntervalSec) : null }));
    return { list, unread: !!r?.readError || !!vcenterRegistryUnknown(r) };   // 손상된 등록부도 '등록 없음' 이 아니다(공용 판정)
  } catch { return { list: [], unread: true }; }
}

function view() {
  let snapshot = null;
  try { snapshot = store.get(); } catch { snapshot = null; }
  const reg = registryList();
  const win = lastLoopWindowOf();
  return buildVcenterWorkerView({
    status: vcenterWorkerStatus(), registry: reg.list, snapshot,
    env: { registryUnread: reg.unread, lockedReason: COLLECT_WORKERS_LOCKED_REASON, intervalMs: config.pollIntervalMs, probationMs: PROBATION_MS, heapMb: WORKER_HEAP_MB, memAvailable: memAvailableBytes(), memTotal: os.totalmem(),
      portalRss: process.memoryUsage.rss(), portalCpu: pickCpu(win), portalCpuWindowMs: Number.isFinite(win?.windowMs) ? win.windowMs : null, countMax: COUNT_MAX,
      // 끈 상태가 파일에 저장되지 않았다(설정 폴더에 쓸 수 없음) — 재시작하면 다시 켜진다(settings.js). 화면이 그동안 계속 말한다.
      unsaved: loadCollectWorkerSettings().unsaved === true },
  });
}
/** 끄기는 됐지만 파일에 저장하지 못했을 때의 안내(응답 · 감사). */
const UNSAVED_WARNING = '껐습니다 — 다만 설정 파일에 저장하지 못했습니다(설정 폴더의 권한 · 디스크 확인). 포탈이 재시작하면 다시 켜집니다. 저장이 될 때까지 꺼 두려면 환경 변수 COLLECT_WORKERS_DISABLE=1 을 넣고 재시작하세요.';
const refused = (res, r) => res.status(r.status || 409).json({ ok: false, code: r.code, reason: r.reason, ...(r.readError ? { readError: true } : {}) });
const audit = (req, action, detail) => logAudit({ user: req.user?.username, action, target: '수집 작업자(vCenter)', detail: String(detail || '').slice(0, 300), ip: req.ip || '' });
let _kick = () => { store.refresh().catch(() => {}); };   // 다음 주기를 기다리지 않고 한 번 맞춘다(진행 중이면 그 주기가 끝난 뒤의 주기에 반영된다)
const kick = () => _kick();
/** 시험용 — 뒤에서 걸어 두는 갱신을 바꾼다(실제 store.refresh 가 시험의 배분 상태와 겹쳐 돌지 않게 — 점검 C10: 그 갱신이 등록부 0곳으로 맞추며 작업자 목록을 비워 시험이 흔들렸다). null 이면 원래대로. */
export function _setCollectWorkersKickForTest(fn = null) { _kick = typeof fn === 'function' ? fn : () => { store.refresh().catch(() => {}); }; }

export function registerCollectWorkers(adminRouter) {
  adminRouter.get('/collect-workers', adminOnly, fullScopeOnly, (_req, res) => {
    res.json({ ok: true, vcenter: view(), ...unreadMark(collectWorkerSettingsWriteRefusal()) });
  });

  /** 켜기 · 끄기 · 작업자 수(0 = 자동). 보낸 칸만 바꾼다(고정 목록은 이 요청으로 바꾸지 않는다 — /pin). */
  adminRouter.put('/collect-workers/vcenter', adminOnly, requireSettingsOwner, (req, res) => {
    const no = collectWorkerSettingsWriteRefusal();
    if (no) return refused(res, no);
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const patch = {};
    if (b.enabled !== undefined) {
      if (typeof b.enabled !== 'boolean') return res.status(400).json({ ok: false, reason: 'enabled 는 true · false 여야 합니다.' });
      patch.enabled = b.enabled;
    }
    if (b.count !== undefined) {
      const n = typeof b.count === 'number' ? b.count : NaN;   // 글자 · 빈 값은 받지 않는다(Number('') === 0 이 '자동' 으로 저장되지 않게)
      if (!Number.isInteger(n) || n < 0 || n > COUNT_MAX) return res.status(400).json({ ok: false, reason: `작업자 수는 0(자동)에서 ${COUNT_MAX} 사이의 정수여야 합니다.` });
      // 코어에서 정한 상한(코어의 절반 — assign.js maxVcWorkerCount): 작업자가 포탈 · 서로와 코어를 다투지 않게. 코어가 모자라 켤 수 없는 서버(상한 0)는 켜기에서 막는다.
      const cores = vcenterWorkerStatus().cores;
      const cap = maxVcWorkerCount(cores);
      if (cap > 0 && n > cap) return res.status(400).json({ ok: false, code: 'count-over-cores', reason: `이 서버의 코어(${cores}개)에서는 작업자를 ${cap}개까지 둘 수 있습니다(코어의 절반).` });
      patch.count = n;
    }
    if (!Object.keys(patch).length) return res.status(400).json({ ok: false, reason: '바꿀 값이 없습니다.' });
    const before = loadCollectWorkerSettings().vcenter;
    // 켜는 요청은 '켤 수 있는가' 를 먼저 본다(코어 · 메모리 · 대상 — 화면의 '켤 수 없음' 과 같은 판정). 끄기는 언제나 된다.
    if (patch.enabled === true && before.enabled !== true) {
      const v = view();
      if (v.cannot) { audit(req, '수집 작업자 켜기 거절', v.cannot.reason); return res.status(409).json({ ok: false, code: `cannot-${v.cannot.code}`, reason: v.cannot.reason }); }
    }
    let next;
    let unsaved = false;
    try { const saved = saveCollectWorkerSettings({ vcenter: patch }); next = saved.vcenter; unsaved = saved.unsaved === true; } catch (e) {
      return res.status(e?.status || 500).json({ ok: false, code: e?.code, reason: e?.status === 409 ? String(e.message) : '수집 작업자 설정을 저장하지 못했습니다 — 설정 폴더의 권한 · 디스크를 확인하세요(서버 로그에 사유가 남습니다).' });
    }
    audit(req, next.enabled ? (before.enabled ? '수집 작업자 설정 변경' : '수집 작업자 켜기') : (before.enabled ? '수집 작업자 끄기' : '수집 작업자 설정 변경'),
      `켜짐 ${before.enabled}→${next.enabled} · 작업자 수 ${before.count || '자동'}→${next.count || '자동'}${unsaved ? ' · 파일에 저장하지 못함(재시작하면 다시 켜짐)' : ''}`);
    kick();
    res.json({ ok: true, vcenter: view(), ...(unsaved ? { unsaved: true, warning: UNSAVED_WARNING } : {}) });
  });

  /** vCenter 하나를 작업자에 고정 · 고정 풀기(worker: null). 고정은 다음 주기에 적용된다(그 vCenter 만 옮긴다). */
  adminRouter.post('/collect-workers/vcenter/pin', adminOnly, requireSettingsOwner, (req, res) => {
    const no = collectWorkerSettingsWriteRefusal();
    if (no) return refused(res, no);
    const id = typeof req.body?.id === 'string' ? req.body.id.slice(0, 128) : '';
    const worker = req.body?.worker ?? null;
    const reg = registryList();
    // 등록부를 못 읽었으면 '없는 vCenter' 로 답하지 않는다(아래에서 없어진 고정을 치우는데 — 못 읽은 목록으로 치우면 고정이 전부 사라진다).
    if (reg.unread) return res.status(503).json({ ok: false, code: 'registryUnreadable', reason: 'vCenter 등록부를 읽지 못해 고정을 바꾸지 않았습니다 — 파일 권한 · 디스크를 확인하세요.' });
    const registry = reg.list;
    if (!id || !registry.some((vc) => vc.id === id)) return res.status(404).json({ ok: false, reason: '그 vCenter 가 등록부에 없습니다.' });
    if (worker !== null && (typeof worker !== 'string' || !WORKER_NAME.test(worker))) return res.status(400).json({ ok: false, reason: '작업자 이름이 올바르지 않습니다.' });
    const cur = loadCollectWorkerSettings().vcenter;
    const pins = { ...cur.pins };
    // 없어진 vCenter 의 고정은 이때 함께 치운다(등록부에 없는 id 가 쌓이지 않게).
    for (const k of Object.keys(pins)) if (!registry.some((vc) => vc.id === k)) delete pins[k];
    if (worker === null) delete pins[id]; else pins[id] = worker;
    try { saveCollectWorkerSettings({ vcenter: { pins } }); } catch (e) {
      return res.status(e?.status || 500).json({ ok: false, code: e?.code, reason: e?.status === 409 ? String(e.message) : '수집 작업자 설정을 저장하지 못했습니다 — 설정 폴더의 권한 · 디스크를 확인하세요(서버 로그에 사유가 남습니다).' });
    }
    audit(req, worker === null ? '수집 작업자 고정 풀기' : '수집 작업자 고정', `${id} → ${worker ?? '자동'}`);
    kick();
    res.json({ ok: true, vcenter: view() });
  });

  /** 배정을 처음부터 다시 계산한다(고정은 지킨다) — 포탈에 둔 vCenter(확인 실패)도 다시 시도한다. */
  adminRouter.post('/collect-workers/vcenter/rebalance', adminOnly, requireSettingsOwner, (req, res) => {
    const st = vcenterWorkerStatus();
    if (!st.enabled) return res.status(409).json({ ok: false, reason: '수집 작업자가 켜져 있지 않습니다.' });
    requestVcenterRebalance();
    audit(req, '수집 작업자 다시 배정', `작업자 ${st.workers.length}개 · vCenter ${st.assign.length}곳`);
    kick();
    res.json({ ok: true, vcenter: view() });
  });

  /** 멈춘(계속 죽어 포탈이 되가져온) 작업자를 다시 띄운다. */
  adminRouter.post('/collect-workers/vcenter/resume', adminOnly, requireSettingsOwner, (req, res) => {
    const name = typeof req.body?.worker === 'string' ? req.body.worker : '';
    const st = vcenterWorkerStatus();
    const w = WORKER_NAME.test(name) ? st.workers.find((x) => x.name === name) : null;
    if (!w) return res.status(404).json({ ok: false, reason: '그 작업자가 없습니다.' });
    if (w.state !== 'halted') return res.status(409).json({ ok: false, reason: '멈춘 작업자만 다시 시도할 수 있습니다(다른 상태는 포탈이 스스로 다시 띄웁니다).' });
    if (!resumeVcenterWorker(name)) return res.status(409).json({ ok: false, reason: '작업자를 다시 띄우지 못했습니다(포탈이 종료 중이거나 작업자 구성이 바뀌었습니다).' });
    // 판이 달라 멈춘 작업자는 다시 시도해도 곧바로 다시 멈춘다(포탈 재시작으로만 풀린다) — '요청했습니다' 로 답하지 않는다(재확인 운영: 200 ok 만 돌려주고 다시 멈췄다).
    const still = versionHaltReason(name);
    if (still != null) return res.status(409).json({ ok: false, code: 'needs-restart', reason: `다시 띄우지 못했습니다 — ${still.slice(0, 300)}` });
    audit(req, '수집 작업자 다시 시도', `${name} — 멈춘 사유: ${String(w.haltReason || '').slice(0, 200)}`);
    res.json({ ok: true, vcenter: view() });
  });
}
