/**
 * serverinfo/service.js — 기능 ‘서버 정보’(설계 docs/design/server-access §4.1 안 C — 별도 기능 · 공통 코어를 불러 쓴다 · §4.5 · D3).
 *
 * 하는 일: 등록된 서버(bm-storage 등록부 — 서버 접속 화면과 같은 목록)에서 **기본 구성 + 디스크**를 읽어 보관하고 보여 준다.
 *  · 읽기는 사람이 누를 때만(한 번에 최대 READ_BATCH_MAX 대 · 동시 READ_CONCURRENCY 대 · **일괄은 하나씩** — 반증 F3) — 주기 수집은 하지 않는다(다음 단계에서 정한다).
 *    일괄은 시작만 하고 돌려준다(라우트 202 — 응답 없는 서버가 섞이면 수 분이 걸린다 · 반증 F4). 진행은 화면 조회(job)로 본다.
 *    서버 단독 비밀번호는 일괄 문(sshaccess/credGate.js makeCredGate — readServer 가 다시 내보낸다)을 지난다 — 같은 계정명 · 비밀번호의 N대가 틀린 비밀번호를 N번 보내지 않게(반증 F2).
 *  · 접속 · 계정 · 비밀은 코어(`sshaccess/readServer.js`)가 한다 — 이 모듈은 명령 묶음(profiles)과 해석 · 보관 · 화면 모양만.
 *  · 엣지가 수집하는 서버는 중앙에서 읽지 않는다(그 엣지 포탈의 같은 화면 — 비밀은 법인 밖으로 나가지 않는다).
 *  · 데모(mock) 서버(mock- id)는 합성 값(데모 화면이 비지 않게) — 사람이 등록한 서버는 mock 모드에서도 실제로 읽는다(bm-storage 와 같은 규칙).
 */
import { listBmServersRaw, registryLoadError, bmVaultOn } from '../bmstor/registry.js';
import { effectiveAccountOf, accessOf } from '../bmusage/onboard/refs.js';
import { readServer } from '../sshaccess/readServer.js';
import { createServerBatch } from '../sshaccess/batch.js';   // v3.30 — 일괄 틀은 서버 명령 실행과 같이 쓴다
import { SERVER_INFO_PLAN, parseFor } from './profiles.js';
import * as SI from './store.js';
import { isMockMode, isDemoId } from '../mock/demo/storage.js';
import { demoServerInfo } from './demo.js';

export const FEATURE = 'server-info';
export const READ_BATCH_MAX = 50;
export const READ_CONCURRENCY = 4;
const t = (v, n = 256) => String(v ?? '').trim().slice(0, n);
/** 일괄(하나씩 · 시작만 하고 돌려준다 · 일괄 문) — 틀은 sshaccess/batch.js 하나. */
const BATCH = createServerBatch({ max: READ_BATCH_MAX, concurrency: READ_CONCURRENCY, text: {
  busy: '다른 읽기가 진행 중입니다', tooMany: `한 번에 ${READ_BATCH_MAX}대까지 읽습니다.`, registry: 'OS 계정 등록부(bm-storage.json)를 읽지 못해 읽지 않았습니다.' } });

/** 화면 한 번에 필요한 것(비밀 없음). */
export function buildView() {
  const regErr = registryLoadError();
  if (regErr) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부(bm-storage.json)를 읽지 못했습니다.' };
  const servers = listBmServersRaw();
  SI.pruneTo(servers.map((s) => s.id));
  const rows = servers.map((s) => {
    const ef = effectiveAccountOf(s, { feature: 'server-info' });   // 읽기가 쓰는 쪽(servercmd 와 같은 규칙)
    const r = SI.getResult(s.id) || demoResultOf(s);
    return {
      id: s.id, name: s.name || s.host, host: s.host, port: Number(s.port) || 22, corp: t(s.vcenterId, 128), os: s.os === 'windows' ? 'windows' : (s.os === 'linux' ? 'linux' : ''),
      agent: t(s.agent, 64), enabled: s.enabled !== false, demo: isDemoId(s.id), reading: BATCH.has(s.id),
      account: { source: ef.source, pending: !!ef.pending, unreadable: !!ef.unreadable, access: accessOf(s, 'server-info') },
      result: r || null,
    };
  });
  return { ok: true, servers: rows, limits: { batch: READ_BATCH_MAX, concurrency: READ_CONCURRENCY }, storeError: SI.storeLoadError() || '', keyvault: bmVaultOn(),   // 계정 문제인 줄에 키볼트로 가는 링크를 단다
    job: BATCH.view() };
}

/**
 * v3.75.0 데모(mock) 서버의 '읽은 적 없음' 대신 보이는 합성 결과 — 그전에는 데모 설치본이 '아직 안 읽음 24' 로 비었고, 데모 계정은 관리자 게이트에 막혀
 * 읽기 단추를 누를 수도 없었다. 값은 읽기(readOne)가 넣는 것과 같은 합성(demoServerInfo)이고 **보관하지 않는다**(GET 이 파일을 쓰지 않게) —
 * 사람이 읽기를 누르면 그 결과가 보관돼 이것을 대신한다. 읽은 때는 프로세스 시작 시각에서 서버마다 조금씩 앞(누를 때마다 바뀌지 않게).
 */
const DEMO_READ_BASE = Date.now();
function demoResultOf(s) {
  if (!isMockMode() || !isDemoId(s.id)) return null;
  const back = (parseInt(String(s.id).replace(/[^0-9a-f]/gi, '').slice(-4) || '0', 16) % 360) * 60_000;
  return { ...demoServerInfo(s), at: DEMO_READ_BASE - back, by: 'demo' };
}

/** 한 대 읽고 보관한다(결과 행을 돌려준다 — 비밀 · 원문 없음). */
async function readOne(s, { by, credGate }) {
  const at = Date.now();
  if (isMockMode() && isDemoId(s.id)) {
    const row = { ...demoServerInfo(s), at, by: t(by, 64) };
    SI.putResult(s.id, row);
    return row;
  }
  const r = await readServer(s.id, { feature: FEATURE, plan: SERVER_INFO_PLAN, by, trigger: 'manual', credGate });
  let row;
  if (!r.ok && !r.partial) row = { ok: false, at, by: t(by, 64), code: r.code, credCode: r.credCode || '', reason: t(r.reason, 300), os: r.os || '', via: r.via || '', auth: r.auth || null, ms: r.ms ?? null };
  else if (r.partial) {
    // 로그인은 됐는데 명령이 시한 · 상한에 걸렸다 — 받은 칸만(끝 표지가 없으니 잘림) · 실패 행이지만 base 를 함께 둔다(화면이 ‘일부만 읽음’ 으로 보인다)
    const p = parseFor(r.os, r.stdout, r.stderr);
    row = { ok: false, partial: true, at, by: t(by, 64), code: r.code, reason: t(r.reason, 300), os: r.os, via: r.via, auth: r.auth, ms: r.ms, base: p.base, disks: p.disks, fs: p.fs, failed: p.failed || [] };
  } else {
    const p = parseFor(r.os, r.stdout, r.stderr);
    const partial = p.truncated;
    row = { ok: !partial, partial, at, by: t(by, 64), code: partial ? (p.hint === 'maybe-windows' ? 'maybe-windows' : 'unparsed') : 'ok', os: r.os, via: r.via, auth: r.auth, ms: r.ms, exit: r.exit, failed: p.failed || [],
      reason: partial ? (p.hint === 'maybe-windows' ? '명령이 Windows 셸에서 돈 것 같습니다 — 서버 접속 › 계정 계층에서 이 서버의 OS 종류를 Windows 로 정하세요(저절로 바꾸지 않습니다).' : '출력이 끝까지 오지 않았거나 형식을 알아보지 못했습니다 — 읽은 칸만 보입니다.') : '',
      base: p.base, disks: p.disks, fs: p.fs };
  }
  if (r.pwUnproven === true) row.pwUnproven = true;   // 19회차 PN-L5: 서버가 비밀번호(키)를 묻지 않고 로그인을 받아 줬다 — 읽은 값은 사실 · 인증 정지 · 계정 판정은 풀지 않았다(화면이 한 줄로 말한다)
  SI.putResult(s.id, row);
  return row;
}

/**
 * 고른 서버 읽기(사람이 누름) — **시작만 하고 돌려준다**(`done` 은 끝나는 Promise — 라우트는 기다리지 않는다 · 시험이 기다린다).
 * 일괄은 하나씩(진행 중이면 429 — 같은 서버를 두 번 동시에 읽지 않게 · 동시 세션이 상한을 넘지 않게). 수집을 끈 · 엣지 서버는 코어가 거절 사유로 남긴다.
 * @returns {{ok:true, started:true, total:number, done:Promise<object>} | {ok:false, code, status, reason}}
 */
export function startRead(ids = [], { by = '' } = {}) {
  const r = BATCH.start(ids, (s, { credGate }) => readOne(s, { by, credGate }), { by });
  if (!r.ok) return r;
  // 결과 칸 이름은 예전 그대로(read — 라우트 감사 · 시험)
  return { ...r, done: r.done.then((d) => (d.ok ? { ok: true, results: d.results, read: d.okCount, failed: d.failed } : d)) };
}
/** 시험 · 내부용 — 끝날 때까지 기다린 결과. */
export async function readMany(ids = [], { by = '' } = {}) {
  const r = startRead(ids, { by });
  return r.ok ? r.done : r;
}
