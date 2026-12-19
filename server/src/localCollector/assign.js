/**
 * localCollector/assign.js — 로컬 수집 프로세스(설계 `docs/design/cpu-stability` R3-B — 사용자 선택 2026-12-16).
 *
 * 왜: 포탈은 HTTP · 인증 · 폴러 약 100개 · vCenter 수집이 **한 Node 프로세스의 메인 스레드 하나**를 나눠 쓴다. 사용자 신고
 *   'node 한 프로세스 CPU 가 상시 높다' 에 대한 격리안 B 로, vCenter 수집을 **같은 서버의 두 번째 프로세스**로 옮긴다.
 *   새 수집 경로를 만들지 않고 이미 검증된 위임 수집(엣지 · `collectMode: 'site'`)을 재사용한다:
 *     [중앙 :4000] ◀── 루프백 push(/api/central/inventory 등) ── [로컬 수집 프로세스 127.0.0.1:4100, EDGE_MODE=all · LOCAL_COLLECTOR=1]
 *   중앙은 넘긴 vCenter 를 직접 폴링하지 않고(site), 수집 프로세스가 보낸 조각을 병합만 한다.
 *
 * 이 모듈은 **중앙에서** 돈다 — 관리자가 고른 vCenter 를
 *   ① 수집 프로세스의 `vcenters.json` 에 쓰고(그 프로세스가 매 주기 파일을 다시 읽는다 — vcenter/registry.js loadRegistry)
 *   ② 중앙 등록부의 collectMode 를 site 로 바꾼다. 해제는 반대 순서(중앙을 먼저 direct 로 되돌려 수집 공백을 줄인다).
 *
 * 보안 · 정합(되돌리지 말 것):
 *  - 대상 디렉터리는 env `LOCAL_COLLECTOR_DIR`(기본 `<CONFIG_DIR>-collector`) **하나뿐**이다. 요청이 경로를 고르지 않는다.
 *    심볼릭 링크 · 디렉터리 아님 · portal.env 에 `LOCAL_COLLECTOR=1` 표지 없음이면 쓰지 않는다(설치 스크립트가 만든 곳만).
 *  - 자격증명은 중앙 등록부에서 복호한 값을 **중앙의 봉인 규칙(sealSecretsDeep)으로 봉인**해 쓴다 — 중앙이 암호화 정책이면 파일도 암호문이다.
 *    수집 프로세스가 풀 수 있게 봉인 키 · 정책 파일(`secrets-key` · `secrets-policy.json` · `secrets-policy.trusted.json`)을 같은 내용으로
 *    맞춘다. 같은 서버 · 같은 서비스 계정 · 0600 이라 신뢰 경계가 늘지 않는다(키가 API · 응답 · 로그로 나가지 않는다).
 *    `SECRETS_KEY` env 를 쓰는 설치는 설치 스크립트가 같은 줄을 수집 프로세스 portal.env 에 넣는다.
 *  - 수집 프로세스의 `vcenters.json` 은 **이 함수가 통째로 관리**한다(목록 = 지금 넘긴 vCenter). 못 읽으면(손상) 덮어쓰지 않고 실패한다.
 *  - 쓰기 · 봉인이 실패하면 중앙 collectMode 를 바꾸지 않는다(넘기기는 '파일 먼저, 중앙 나중').
 *  - v3.91.1: **중앙 서버 전용이다** — 위로 올리는 중앙이 있는 노드(법인 엣지 · `config.agent.centralUrl`)에서는 새로 넘기지 못한다(되돌리기만).
 *    넘긴 vCenter 는 스냅샷에서 collectSource 'site' 가 되고(store.js), 엣지의 중앙 전송은 'site' 를 건너뛴다(agent/inventoryPush.js '위임받은 건 재전송 안 함' ·
 *    guestDiskPush.js · invLivePush.js · fleetPush.js 도 같다) — 그 vCenter 가 중앙에서 조용히 오래됨이 된다. v3.91.0 은 이 가드가 없었다(2026-12-16 설계 조사 중 발견).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { loadRegistry, updateVcenter } from '../vcenter/registry.js';
import { sealSecretsDeep } from '../security/secretVault.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { listInventory } from '../central/inventory.js';
import { readJsonFile } from '../util/jsonFileRead.js';   // 읽기 오류 ≠ 손상 ≠ 없음(existsSync 로 가르지 않는다 — 97 · 134회차 규약)

const MARKER = /^\s*LOCAL_COLLECTOR\s*=\s*["']?(1|true)["']?\s*$/m;
// 수집 프로세스의 portal.env 는 **읽기만** 한다(쓰는 것은 설치 스크립트 — root 소유 0640). 상수로 두는 이유: 설정 파일 문서 생성기가
//   'path.join(dir, \'portal.env\')' 꼴을 이 모듈이 그 파일을 원자적으로 쓰는 것으로 읽는다(scripts/config-doc.mjs).
const ENV_NAME = 'portal.env';
const VAULT_FILES = ['secrets-key', 'secrets-policy.json', 'secrets-policy.trusted.json'];

/** v3.91.1: 이 노드가 위로 올리는 중앙을 가졌는가(법인 엣지 · 로컬 수집 프로세스 자신도 여기 든다). 이름이 아니라 올릴 곳이 있는지로 가린다. */
export const hasUpstreamCentral = () => String(config.agent?.centralUrl ?? '').trim() !== '';
/** 엣지에서 넘기기를 거절하는 사유(화면이 그대로 보인다 — 서버 주소는 싣지 않는다). */
export const EDGE_REFUSAL = '이 서버는 중앙으로 올리는 법인 엣지입니다 — 로컬 수집 프로세스에 넘긴 vCenter 는 중앙으로 가는 전송에서 빠져 중앙 화면에서 오래됨이 됩니다. 엣지에서는 새로 넘길 수 없고, 이미 넘긴 것은 되돌리기만 됩니다.';

/** 엣지에서 설정 폴더가 없을 때의 되돌리기 요청 — '되돌리기만 됩니다' 라고 말하고 실제로는 못 되돌리던 것(반증 3)을 사실대로 말한다. */
export const EDGE_REVERT_NO_DIR = '로컬 수집 프로세스의 설정 폴더를 쓸 수 없어(없음 · 표지 없음 등) 여기서는 되돌릴 수 없습니다 — 넘겼던 vCenter 가 있으면 설정 › vCenter 등록·관리 에서 그 vCenter 의 수집 방식을 ‘중앙 직접 수집’ 으로 바꾸세요.';

export const collectorDir = () => process.env.LOCAL_COLLECTOR_DIR || `${String(config.configDir).replace(/\/+$/, '')}-collector`;

/** 수집 프로세스 디렉터리 상태 — 설치 스크립트가 만든 곳인지. */
// 사유 글에는 경로를 싣지 않는다(설정 폴더 경로는 서버 정보 — 화면 · 데모 응답에 내보내지 않는다 · secResidual1127 데모 카나리). 경로는 서버 로그 · 설치 스크립트가 말한다.
export function collectorDirState(dir = collectorDir()) {
  let st;
  try { st = fs.lstatSync(dir); } catch (e) {
    if (e?.code === 'ENOENT') return { ok: false, none: true, dir, reason: '로컬 수집 프로세스가 설치되지 않았습니다(설정 폴더 없음) — 서버에서 local-collector.sh enable 을 먼저 실행하세요' };
    return { ok: false, dir, reason: `로컬 수집 프로세스 설정 폴더를 확인하지 못했습니다(${String(e?.code || 'stat 오류').slice(0, 32)})` };
  }
  if (st.isSymbolicLink() || !st.isDirectory()) return { ok: false, dir, reason: '로컬 수집 프로세스 설정 폴더가 디렉터리가 아닙니다(심볼릭 링크는 쓰지 않습니다)' };
  let env = '';
  try { env = fs.readFileSync(path.join(dir, ENV_NAME), 'utf8'); } catch (e) { return { ok: false, ...(e?.code === 'ENOENT' ? { none: true } : {}), dir, reason: `로컬 수집 프로세스의 portal.env 를 읽지 못했습니다(${String(e?.code || '오류').slice(0, 32)})` }; }
  if (!MARKER.test(env)) return { ok: false, none: true, dir, reason: '로컬 수집 프로세스의 portal.env 에 LOCAL_COLLECTOR=1 표지가 없습니다 — 설치 스크립트로 만든 폴더만 씁니다' };
  const agent = (/^\s*AGENT_NAME\s*=\s*["']?([^"'\n]+)["']?\s*$/m.exec(env)?.[1] || 'local-collector').trim().slice(0, 64);
  const port = Number(/^\s*PORT\s*=\s*["']?(\d+)/m.exec(env)?.[1]) || null;
  return { ok: true, dir, agent, port };
}

/** 수집 프로세스 vcenters.json 의 id 목록. 파일이 없으면 []. 손상이면 던진다(덮어쓰지 않게). */
export function collectorVcenterIds(dir) {
  const r = readJsonFile(path.join(dir, 'vcenters.json'), { preserve: false });
  if (r.kind === 'missing') return [];
  if (r.kind === 'read-error') throw new Error(`로컬 수집 프로세스의 vcenters.json 을 읽지 못했습니다(${String(r.error?.code || '읽기 오류').slice(0, 32)}) — 덮어쓰지 않습니다`);
  if (r.kind === 'corrupt') throw new Error('로컬 수집 프로세스의 vcenters.json 이 손상입니다 — 덮어쓰지 않습니다. 파일을 확인하거나 옮긴 뒤 다시 시도하세요');
  return (Array.isArray(r.value?.vcenters) ? r.value.vcenters : []).map((v) => String(v?.id ?? '')).filter(Boolean);
}

/**
 * 봉인 키 · 정책 파일을 중앙과 같게 맞춘다(있는 것만). '없음'(ENOENT)만 건너뛰고 **읽기 오류는 던진다** — 못 읽은 키를 '없음' 으로 보고
 * 건너뛰면 수집 프로세스가 풀지 못하는 암호문만 받는다(인증 실패로 수집 정지). 던지면 호출부가 중앙 수집 방식을 바꾸지 않는다.
 */
function syncVault(dir) {
  const copied = [];
  for (const name of VAULT_FILES) {
    let buf;
    try { buf = fs.readFileSync(path.join(config.configDir, name)); } catch (e) {
      if (e?.code === 'ENOENT') continue;
      throw new Error(`봉인 키 · 정책 파일(${name})을 읽지 못했습니다(${String(e?.code || '읽기 오류').slice(0, 32)})`);
    }
    atomicWriteFileSync(path.join(dir, name), buf, { mode: 0o600 });
    copied.push(name);
  }
  return copied;
}

/**
 * 넘길 vCenter 목록을 통째로 정한다(빈 배열 = 전부 중앙으로 되돌리기).
 * @returns {{ ok:boolean, status?:number, reason?:string, assigned?:string[], added?:string[], removed?:string[], agent?:string }}
 */
export function setLocalCollectorVcenters(ids) {
  if (!Array.isArray(ids) || ids.length > 500 || ids.some((x) => typeof x !== 'string' || !x || x.length > 128)) {
    return { ok: false, status: 400, reason: 'vcenterIds 는 128자 이하 글자 배열(최대 500개)이어야 합니다' };
  }
  const edge = hasUpstreamCentral();
  const st = collectorDirState();
  // 엣지인데 설치도 안 됐으면 '먼저 설치하세요' 가 아니라 엣지 사유를 말한다(설치하라고 안내하지 않는다).
  //   되돌리기만 담긴 요청(빈 목록)이면 '되돌리기만 됩니다' 가 아니라 여기서 못 되돌리는 이유와 다른 길을 말한다(무엇을 넘겼는지는 그 폴더의 파일만 안다).
  if (!st.ok) return { ok: false, status: 409, reason: edge ? (ids.length === 0 ? EDGE_REVERT_NO_DIR : EDGE_REFUSAL) : st.reason };
  const want = new Set(ids);
  const reg = loadRegistry();
  const byId = new Map(reg.map((v) => [v.id, v]));
  const unknown = [...want].filter((id) => !byId.has(id));
  if (unknown.length) return { ok: false, status: 400, reason: `등록되지 않은 vCenter: ${unknown.slice(0, 5).join(', ')}` };
  // v3.108: 법인 관리 항목은 중앙에 계정 · 비밀번호가 없다(결정 D3) — 로컬 수집 프로세스로 넘길 자격이 없고, 넘기면 중앙 수집 방식을 direct 로 바꾼다.
  const corp = [...want].filter((id) => byId.get(id)?.managedBy === 'corp');
  if (corp.length) return { ok: false, status: 409, reason: `법인 관리 vCenter 는 로컬 수집 프로세스로 넘길 수 없습니다(수집은 법인 엣지가 합니다): ${corp.slice(0, 5).join(', ')}` };
  let prev;
  // 못 읽음 · 손상은 다시 시도해도 같다(사람이 파일을 고쳐야 풀린다) — 지속 503 표지(util/persistent503.js · 'Unreadable' 로 끝나는 code).
  try { prev = new Set(collectorVcenterIds(st.dir)); } catch (e) { return { ok: false, status: 503, code: 'localCollectorUnreadable', reason: e.message }; }
  const removed = [...prev].filter((id) => !want.has(id));
  const added = [...want].filter((id) => !prev.has(id));
  // v3.91.1: 엣지에서는 새로 넘기지 않는다 — **아무것도 바꾸기 전에** 거절한다(같은 요청의 되돌리기도 하지 않는다 · 부분 적용 없음).
  //   되돌리기만 담긴 요청(added 0)은 통과한다 — v3.91.0 으로 엣지에서 이미 넘긴 것을 화면에서 풀 수 있어야 한다.
  if (edge && added.length) return { ok: false, status: 409, reason: EDGE_REFUSAL };
  // ① 되돌릴 것은 중앙을 먼저 direct 로 — 수집 공백을 줄인다(수집 프로세스가 한 번 더 보내도 중앙이 direct 라 403 으로 버린다).
  for (const id of removed) if (byId.get(id)?.collectMode === 'site') updateVcenter(id, { collectMode: 'direct' });
  // ② 수집 프로세스 파일(봉인 키 · 정책 먼저) — 실패하면 중앙을 site 로 바꾸지 않는다.
  const entries = reg.filter((v) => want.has(v.id)).map((v) => ({ ...v, collectMode: 'direct' }));
  try {
    syncVault(st.dir);
    atomicWriteFileSync(path.join(st.dir, 'vcenters.json'), JSON.stringify(sealSecretsDeep({ vcenters: entries }), null, 2), { mode: 0o600 });
  } catch (e) {
    return { ok: false, status: 500, reason: `로컬 수집 프로세스 설정을 쓰지 못했습니다 — 중앙 수집 방식은 바꾸지 않았습니다: ${String(e?.message || e).slice(0, 200)}`, removed };
  }
  // ③ 넘긴 것은 중앙을 site 로.
  for (const v of entries) if (byId.get(v.id)?.collectMode !== 'site') updateVcenter(v.id, { collectMode: 'site' });
  return { ok: true, assigned: [...want], added, removed, agent: st.agent };
}

/** 화면용 상태. 수집 프로세스 응답 여부는 probe 로(비동기 — 라우트가 붙인다). 비밀은 싣지 않는다. */
export function localCollectorStatus() {
  const st = collectorDirState();
  const reg = loadRegistry();
  let assigned = new Set(); let assignedError = null;
  if (st.ok) { try { assigned = new Set(collectorVcenterIds(st.dir)); } catch (e) { assignedError = e.message; } }
  const inv = new Map(listInventory().map((x) => [String(x.vcenterId), x]));
  const edge = hasUpstreamCentral();
  return {
    // v3.91.1: 엣지면 화면이 넘기기를 잠그고 사유를 보인다(이미 넘긴 것이 있으면 되돌리라고 말한다 — 개수는 vcenters 의 assigned 로 센다).
    edge, edgeReason: edge ? EDGE_REFUSAL : null,
    configured: st.ok, reason: st.ok ? null : st.reason, agent: st.agent || null, port: st.port || null, assignedError,
    vcenters: reg.map((v) => {
      const i = inv.get(String(v.id));
      return {
        id: v.id, name: v.name, enabled: v.enabled !== false, collectMode: v.collectMode === 'site' ? 'site' : 'direct',
        assigned: assigned.has(v.id),
        pushAgent: i?.agent || null, pushAt: i?.pushAt || i?.at || null, hosts: i?.hosts ?? null, vms: i?.vms ?? null,
      };
    }),
  };
}

/**
 * 수집 프로세스가 응답하는지(루프백 · 2초).
 * v3.91.1(반증 2회차 — 재현): 예전에는 `/api/health` 를 불렀는데 그 경로는 **로그인 뒤** 라우트다(index.js `app.use('/api', authMiddleware, …)`) —
 *   인증이 켜진 설치(운영 기본)에서는 살아 있는 수집 프로세스가 늘 401 이라 화면이 '응답 없음' 이었다(v3.91 확인은 인증을 끈 구성에서만 했다).
 *   로그인 화면이 쓰는 **인증 전** 경로 `/api/auth/config` 로 본다 — 200 이고 포탈의 응답 모양(authEnabled 불리언)일 때만 '응답함'.
 *   그 응답에는 버전 · 수집 수가 없다(인증 전 응답 — 싣지 않는 것이 맞다). 수집 수는 이 포탈이 받은 것(상태의 vcenters[].hosts/vms)이 말한다.
 */
export const PROBE_PATH = '/api/auth/config';
export async function probeLocalCollector(port, { fetchImpl = globalThis.fetch } = {}) {
  if (!port) return { ok: false, reason: '포트를 모릅니다' };
  try {
    const r = await fetchImpl(`http://127.0.0.1:${port}${PROBE_PATH}`, { signal: AbortSignal.timeout(2_000) });
    if (!r.ok) return { ok: false, reason: `HTTP ${r.status}` };
    const j = await r.json().catch(() => null);
    // 같은 포트에 다른 프로그램이 떠 있어도 200 을 줄 수 있다 — 포탈의 응답 모양일 때만 살아 있다고 본다.
    if (!j || typeof j !== 'object' || typeof j.authEnabled !== 'boolean') return { ok: false, reason: '포탈의 응답이 아닙니다' };
    return { ok: true };
  } catch (e) { return { ok: false, reason: String(e?.name === 'TimeoutError' ? '2초 안에 응답 없음' : e?.message || e).slice(0, 120) }; }
}
