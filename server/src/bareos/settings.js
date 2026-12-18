/**
 * bareos/settings.js — Bareos 연동 설정(v2.820 · v2.823 법인별 Director). 파일: CONFIG_DIR/bareos.json (0600 · 원자적 쓰기 · 비밀 봉인).
 *
 * v2.823(사용자 요청 '법인별로 bareos 를 설치 — 법인의 vCenter 가 법인에 설치된 bareos 에 연결해서 백업'):
 * {
 *   version: 2,
 *   directors: [ { id, name, host, port, consoleName, password, timeoutMs, tlsMax, agent } ],   // 법인마다 Director 하나(비밀번호 봉인 — SECRET_FILES)
 *                                                            // v2.824 agent: '' = 중앙이 직접 · '<엣지명>' = 그 법인 엣지가 대행(bareos/edgeOps.js)
 *   defaults: { jobDefs, fileSet, restoreJob, level, pollIntervalSec, pluginName, policy },      // 전 Director 공통
 *     v2.839 policy: { enabled, time:'HH:MM'(포탈 시각), optional:{ schedules, jobdefs, filesets }, off:[directorId] } — Director 정책 수집(하루 1회 · bareos/policy.js)
 *   sites: [ { vcenterId, directorId, vcserver, client, storage, pool, schedule, configFile } ],   // vCenter → 그 법인 Director·FD·SD
 *   director: { …directors[0] 사본… },   // 구버전 호환 — 되돌린 구버전이 첫 Director 는 계속 쓴다(새 코드는 읽지 않는다).
 *                                        //   한계(검토 C4): 구버전에서 **저장**하면 나머지 Director·법인 묶음이 사라진다 — 그 잡은 원장에서만 정리(라우트 orphanOf).
 * }
 *
 * 규칙(server/CLAUDE.md · bareos/CLAUDE.md):
 *  - vCenter 하나 → Director 하나. Director 하나 → vCenter 여러 개. Director id 는 만들 때 난수로 정하고 바꾸지 않는다(원장 잡이 그 id 를 가리킨다).
 *  - v1(director 하나) 파일은 **읽을 때만** v2 로 바꾼다(id 'dir_default') — 로드는 파일을 다시 쓰지 않는다(다음 저장 때 v2 로 쓴다).
 *  - 매핑(site)은 Director 에 묶는 것이 먼저고, FD·스토리지·풀·INI 칸은 비어 있어도 된다(자동 설정 5단계 '매핑 채움' 이 채운다).
 *    등록 가능 여부는 service.eligibility 가 빈 칸을 사유로 밝힌다. 칸에 값이 있으면 지금처럼 화이트리스트로 검사한다.
 *  - 로드 손상 → preserveCorrupt + 빈 설정(원본은 옆에 보존) · 로드 오류는 기억해 화면이 밝힌다.
 *  - 접속처(host·port·consoleName)가 바뀌면 **그 Director 의** 저장 비밀번호를 승계하지 않는다(util/secretCarry.js).
 *  - 주소는 IP 리터럴 차단 대역(ipBlockReason)을 저장 때도 거부한다(접속 때는 ssrfLookup 이 다시 본다).
 *  - 응답에는 비밀번호를 싣지 않는다(hasPassword 만) · vCenter 자격증명은 여기에 없다(사이트 FD 의 INI 가 갖는다).
 *  - 백업 대상이 있는 vCenter 의 Director 를 바꾸거나 매핑을 지우지 않는다(잡은 옛 Director 의 conf 에 있다) · 매핑·대상이 있는 Director 는 지우지 않는다.
 */
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileSync, preserveCorrupt, safeLoadText } from '../util/atomicWrite.js';
import { openSecretsDeep, sealSecret, sealSecretsDeep } from '../security/secretVault.js';
import { accessMoved, dropCarriedSecrets, secretProvided } from '../util/secretCarry.js';
import { ipBlockReason } from '../util/ssrfBlock.js';
import { makeLoadError } from '../util/registryCore.js';
import { isResourceName, normLevel, pluginValueIssue } from './names.js';

export const FILE_NAME = 'bareos.json';
const FILE = () => path.join(config.configDir, 'bareos.json'); // 문자열 그대로 — scripts/config-doc.mjs 가 이 모양으로 파일을 찾는다
export const MAX_SITES = 200;
export const MAX_DIRECTORS = 64;
/** v1 파일을 읽을 때 그 Director 에 주는 id(원장의 옛 잡·인증 정지 기록이 이 id 로 이어진다). */
export const DEFAULT_DIRECTOR_ID = 'dir_default';
export const LIMITS = Object.freeze({
  timeoutMs: { min: 3_000, max: 120_000, def: 15_000 },
  pollIntervalSec: { min: 30, max: 3_600, def: 60 },
});
const HOST_RE = /^[A-Za-z0-9.:-]{1,253}$/;
const CONSOLE_NAME_RE = /^[A-Za-z0-9 ._:*-]{1,127}$/;
const FD_PATH_RE = /^\/[A-Za-z0-9._/-]{1,250}$/;
export const DIRECTOR_ID_RE = /^dir_[a-z0-9_]{1,40}$/;
/** 법인 이름 — 화면·메일·감사에 쓴다(메일은 esc). 제어문자·꺾쇠·따옴표·백틱 금지. */
const DIRECTOR_NAME_RE = /^[^\u0000-\u001f\u007f<>"'`]{1,64}$/;

/** v2.839 Director 정책 수집 기본값 — 켬 · 06:10(포탈 시각) · show 계열 선택 명령 켬(Profile 에 show 가 없으면 '권한 없음' 으로 남는다) · 끈 Director 없음. */
export const POLICY_DEFAULTS = Object.freeze({ enabled: true, time: '06:10', optional: Object.freeze({ schedules: true, jobdefs: true, filesets: true, clients: true }), off: Object.freeze([]) });
const POLICY_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** 정책 수집 설정 정규화(순수) — 모르는 값은 기본값(전체를 받는다 — 화면이 묶음째 보낸다). off 는 Director id 모양만(상한 64). */
export function normPolicySettings(p) {
  const x = p && typeof p === 'object' && !Array.isArray(p) ? p : {};
  const opt = x.optional && typeof x.optional === 'object' ? x.optional : {};
  return {
    enabled: x.enabled === undefined ? POLICY_DEFAULTS.enabled : x.enabled === true,
    time: typeof x.time === 'string' && POLICY_TIME_RE.test(x.time) ? x.time : POLICY_DEFAULTS.time,
    optional: Object.fromEntries(Object.keys(POLICY_DEFAULTS.optional).map((k) => [k, opt[k] === undefined ? POLICY_DEFAULTS.optional[k] : opt[k] === true])),
    off: [...new Set((Array.isArray(x.off) ? x.off : []).map((v) => String(v)).filter((v) => DIRECTOR_ID_RE.test(v)))].slice(0, MAX_DIRECTORS),
  };
}

export const DEFAULTS = Object.freeze({
  director: Object.freeze({ name: '', host: '', port: 9101, consoleName: '', timeoutMs: LIMITS.timeoutMs.def, tlsMax: 'TLSv1.3', agent: '' }),
  defaults: Object.freeze({ jobDefs: 'PortalVmwareDefaults', fileSet: 'PortalVmwareGeneric', restoreJob: 'PortalVmwareRestore', level: 'Incremental', pollIntervalSec: LIMITS.pollIntervalSec.def, pluginName: 'python3', policy: POLICY_DEFAULTS }),
});

const clampInt = (v, { min, max, def }) => { const n = Math.round(Number(v)); return Number.isFinite(n) && v !== '' && v !== null ? Math.min(max, Math.max(min, n)) : def; };
const str = (v, max = 256) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const fail = (code, message) => Object.assign(new Error(message), { code });

let _cache = null;
let _rev = 0;
const _loadErr = makeLoadError({ label: 'Bareos 설정', file: FILE });   // 결정 D1(2026-12-17 · 사용자 선택 '표시만 추가'): 서비스 점검 '등록부·설정 파일' 행(표시 전용)
const _listeners = new Set();

function emptySettings() {
  return { version: 2, directors: [], defaults: { ...DEFAULTS.defaults }, sites: [] };
}

/*
 * 보안 잔여 11-27 화면 반증 11b(구조 — 같은 부류 전수): 읽기 오류 동안 loadSettings() 는 빈 설정을 캐시하지 않고 돌려주는데 세대는 저장에서만 올랐다 —
 *   회복을 열쇠에 싣는 것은 화면마다 단 못 읽음 비트(bu · u — 화면 반증 6 · 7회차)뿐이라 비트가 없는 열쇠(진행 liveGen 의 s · 카탈로그 memo · 관리 서비스 memo)는 회복을 세대로 알 길이 없었다.
 *   이제 읽기 오류를 본 뒤 적재가 끝나면 세대를 한 번 올리고 settingsRev() 가 적재를 먼저 한다(registry.js · groups.js 와 같은 규칙 — 전수 표 test/revRecoverySweep11b.test.js).
 */
let _readErrSeen = false;
const settled = () => { if (_readErrSeen) { _readErrSeen = false; _rev += 1; } };
/** 설정 세대 — 저장할 때마다 · 읽기 오류에서 회복할 때 오른다(카탈로그 memo 같은 '설정에서 나온 값' 의 키). 적재를 먼저 한다. */
export const settingsRev = () => { loadSettings(); return _rev; };

/** 파일·엣지 사본에서 읽은 Director 원소 → 내부 레코드(모양 정리 — 판정은 directorIssue). 엣지 사본(bareos/edgeStore.js)도 쓴다. */
export function readDirectorRecord(d, id) {
  if (!d || typeof d !== 'object') return null;
  const out = { ...DEFAULTS.director, ...pickDirector(d), id };
  if (typeof d.password === 'string' && d.password) out.password = d.password;
  if (!out.name) out.name = id === DEFAULT_DIRECTOR_ID ? '기본 Director' : (out.host || id);
  return out;
}

/** 내부 전용(비밀번호 포함). 화면·응답에는 publicSettings 를 쓴다. */
export function loadSettings() {
  if (_cache) return _cache;
  // 97회차 F4: 읽기 단계는 등록부 공용 읽기(util/registryCore.js read)다 — 읽기 오류(EACCES · EIO · EISDIR)는 손상이 아니라 원본을 옮기지 않고 ·
  //   캐시하지 않고(30초 간격 재읽기) · 오류(readError)를 세워 쓰기를 거절한다(persist 의 assertWritable). parse · 형식 실패만 아래 catch(예전과 같다 — 보존본).
  const rr = _loadErr.read(FILE(), (t) => t);
  if (rr.kind === 'read-error') { _readErrSeen = true; return emptySettings(); }
  try {
    if (rr.kind === 'ok') {
      const raw = JSON.parse(rr.value);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('형식 오류');
      const p = openSecretsDeep(raw);
      const base = emptySettings();
      let directors = [];
      const legacy = !Array.isArray(p.directors);
      if (!legacy) {
        const seen = new Set();
        for (const d of p.directors) {
          const id = typeof d?.id === 'string' ? d.id : '';
          if (!DIRECTOR_ID_RE.test(id) || seen.has(id)) continue;
          seen.add(id);
          const rec = readDirectorRecord(d, id);
          if (rec) directors.push(rec);
          if (directors.length >= MAX_DIRECTORS) break;
        }
      } else {
        // v1 → v2(읽을 때만). 접속값이나 매핑이 하나라도 있으면 그 Director 를 'dir_default' 로 둔다(옛 매핑·원장 잡이 그 id 를 가리킨다).
        const d = p.director && typeof p.director === 'object' ? p.director : {};
        const hasAny = ['host', 'consoleName', 'password'].some((k) => typeof d[k] === 'string' && d[k]) || (Array.isArray(p.sites) && p.sites.length > 0);
        if (hasAny) directors = [readDirectorRecord(d, DEFAULT_DIRECTOR_ID)];
      }
      const ids = new Set(directors.map((d) => d.id));
      const sites = [];
      for (const s of (Array.isArray(p.sites) ? p.sites : [])) {
        const withDir = legacy && s && typeof s === 'object' && !s.directorId ? { ...s, directorId: DEFAULT_DIRECTOR_ID } : s;
        const r = normalizeSite(withDir);
        if (!r.site) continue;
        // 없는 Director 를 가리키는 매핑(손으로 고친 파일) — 쓸 수 없으니 뺀다(경고). deleteDirector 는 매핑이 있으면 지우지 않는다.
        if (!ids.has(r.site.directorId)) { console.warn(`[bareos] 설정의 vCenter ‘${r.site.vcenterId}’ 매핑이 없는 Director 를 가리켜 뺐습니다.`); continue; }
        sites.push(r.site);
        if (sites.length >= MAX_SITES) break;
      }
      _cache = { version: 2, directors, defaults: { ...base.defaults, ...pickDefaults(p.defaults || {}) }, sites };
      _loadErr.clear();
      settled();
      return _cache;
    }
  } catch (e) {
    preserveCorrupt(FILE(), e?.message);
    _loadErr.set(e);
    console.warn(`[bareos] 설정 파일을 읽지 못했습니다(${safeLoadText(e) || '사유 미상'}) — 손상본을 보존하고 빈 설정으로 시작합니다.`);
  }
  _loadErr.checkCorruptOnly(FILE()); // 파일은 없고 손상 보존본만 남았으면 그 사실을 오류로 세운다
  _cache = emptySettings();
  settled();
  return _cache;
}

export function settingsLoadError() { loadSettings(); return _loadErr.get(); }

function pickDirector(d) {
  const out = {};
  if (typeof d.name === 'string') out.name = d.name.trim().slice(0, 64);
  if (typeof d.host === 'string') out.host = d.host.trim();
  if (d.port !== undefined) out.port = Number(d.port);
  if (typeof d.consoleName === 'string') out.consoleName = d.consoleName.trim();
  if (d.timeoutMs !== undefined) out.timeoutMs = clampInt(d.timeoutMs, LIMITS.timeoutMs);
  if (d.tlsMax !== undefined) out.tlsMax = d.tlsMax === 'TLSv1.2' ? 'TLSv1.2' : 'TLSv1.3';
  // v2.824 담당 엣지 — 여기서는 모양만(문자열 64자). 엣지 목록에 있는 이름인지는 라우트가 pickAgent(knownAgentNames)로 본다.
  //   담당만 바뀌면 비밀번호는 승계한다(같은 서버 — Veeam registry 규칙과 같다. accessMoved 는 host·port·consoleName 만 본다).
  if (typeof d.agent === 'string') out.agent = d.agent.trim().slice(0, 64);
  return out;
}
function pickDefaults(d) {
  const out = {};
  for (const k of ['jobDefs', 'fileSet', 'restoreJob']) if (typeof d[k] === 'string' && (d[k] === '' || isResourceName(d[k]))) out[k] = d[k];
  if (d.level !== undefined) out.level = normLevel(d.level);
  if (d.pollIntervalSec !== undefined) out.pollIntervalSec = clampInt(d.pollIntervalSec, LIMITS.pollIntervalSec);
  if (d.pluginName === 'python' || d.pluginName === 'python3') out.pluginName = d.pluginName;
  if (d.policy !== undefined) out.policy = normPolicySettings(d.policy);   // v2.839
  return out;
}

/** 매핑에서 등록에 꼭 있어야 하는 칸 → 화면 이름. */
export const SITE_REQUIRED = Object.freeze([['vcserver', 'vcserver'], ['client', 'FD 클라이언트'], ['storage', '스토리지'], ['pool', '풀'], ['configFile', 'INI 경로']]);

/** 매핑의 빈 칸(등록에 필요한 것) — 화면 이름 목록. 다 찼으면 []. */
export function siteMissing(site) {
  return SITE_REQUIRED.filter(([k]) => !site?.[k]).map(([, label]) => label);
}

/**
 * 사이트 매핑 1개 정규화(순수). vcenterId·directorId 는 필수, 나머지는 비어 있어도 된다(채운 칸은 검사한다).
 * @returns {{ site?: object, issue?: string }}
 */
export function normalizeSite(s = {}) {
  if (!s || typeof s !== 'object') return { issue: '사이트 매핑 형식이 올바르지 않습니다.' };
  const vcenterId = str(s.vcenterId, 128);
  if (!vcenterId) return { issue: 'vCenter 를 지정하세요.' };
  const directorId = str(s.directorId, 44);
  if (!DIRECTOR_ID_RE.test(directorId)) return { issue: `‘${vcenterId}’: 이 vCenter 를 묶을 법인 Director 를 고르세요.` };
  const vcserver = str(s.vcserver, 253);
  if (vcserver) {
    if (!HOST_RE.test(vcserver)) return { issue: `‘${vcenterId}’: FD 가 접속할 vCenter 주소(vcserver)는 호스트 이름 또는 IP 만 적습니다(스킴·경로 없이).` };
    const vi = pluginValueIssue(vcserver, 'vCenter 주소');
    if (vi) return { issue: `‘${vcenterId}’: ${vi}` };
  }
  for (const k of ['client', 'storage', 'pool']) {
    const v = str(s[k], 64);
    if (v && !isResourceName(v)) return { issue: `‘${vcenterId}’: ${k === 'client' ? 'FD 클라이언트' : k === 'storage' ? '스토리지' : '풀'} 이름을 Director 목록에서 고르세요.` };
  }
  const schedule = str(s.schedule, 64);
  if (schedule && !isResourceName(schedule)) return { issue: `‘${vcenterId}’: 스케줄 이름이 Bareos 리소스 규칙에 맞지 않습니다.` };
  const configFile = str(s.configFile, 251);
  if (configFile && (!FD_PATH_RE.test(configFile) || /(^|\/)\.\.(\/|$)/.test(configFile))) return { issue: `‘${vcenterId}’: FD 자격증명 파일 경로는 절대 경로(영문·숫자·._-/)로 적습니다.` };
  return { site: { vcenterId, directorId, vcserver, client: str(s.client, 64), storage: str(s.storage, 64), pool: str(s.pool, 64), schedule, configFile } };
}

/** 저장 전 Director 접속값 검증(순수). @returns {string} 사유('' 통과) */
export function directorIssue(d) {
  if (d.name !== undefined && d.name !== '' && !DIRECTOR_NAME_RE.test(d.name)) return '법인 이름에 쓸 수 없는 글자가 있습니다(꺾쇠·따옴표·백틱·제어문자 금지, 64자 이하).';
  if (!d.host) return '';
  if (!HOST_RE.test(d.host)) return 'Director 주소는 호스트 이름 또는 IP 만 적습니다(스킴·경로 없이).';
  const block = ipBlockReason(d.host);
  if (block) return `Director 주소를 쓸 수 없습니다: ${block}`;
  if (!Number.isInteger(d.port) || d.port < 1 || d.port > 65535) return 'Director 포트가 올바르지 않습니다(1~65535).';
  if (d.consoleName && !CONSOLE_NAME_RE.test(d.consoleName)) return '콘솔 이름이 올바르지 않습니다(영문·숫자·공백·._:*- 127자 이하).';
  return '';
}

/** 다른 Director 와 겹치는가 — 같은 이름(대소문자 무시) · 같은 주소:포트/콘솔(두 항목이 한 콘솔을 나눠 쓰면 원장이 둘로 갈린다). */
function clashIssue(list, d) {
  const lc = (x) => String(x || '').trim().toLowerCase();
  for (const o of list) {
    if (o.id === d.id) continue;
    if (lc(o.name) && lc(o.name) === lc(d.name)) return `‘${d.name}’ 이름의 Director 가 이미 있습니다.`;
    if (d.host && d.consoleName && lc(o.host) === lc(d.host) && Number(o.port) === Number(d.port) && o.consoleName === d.consoleName) {
      return `같은 Director 콘솔(${d.host}:${d.port} · ${d.consoleName})이 ‘${o.name}’ 로 이미 등록돼 있습니다.`;
    }
  }
  return '';
}

/**
 * 보안 잔여 11-27 화면 반증 7회차 S7-1(재현): 설정이 **손상**(보존본으로 옮김 — 읽기 오류 아님)인 동안의 저장은 명시 확정(`resetCorrupt:true`)일 때만 —
 *   예전에는 손상 뒤 화면이 '등록한 Director 가 없습니다 — + Director 추가' 를 보였고, 그 추가 한 번(또는 공통 기본값 저장 · 설치 작업의 등록)이 빈 설정 위에
 *   새 파일을 써 오류 표지를 지웠다 → 관문(bareosGate) · 고아 판정의 둘째 잠금(orphanOf)이 풀리고 원장의 기존 대상이 모두 '모르는 Director' 를 가리키는
 *   고아가 됐다(그 대상 삭제는 Director 를 끄지 않고 원장에서만 지운다). 베어메탈 설정(83회차 confirmLoadError)과 같은 규약이다.
 *   내부 호출(설치 작업 · 자동 설정)은 확정을 넘기지 않는다 — 손상을 조용히 풀 수 있는 길은 사람이 확정한 라우트 저장 하나다.
 *   읽기 오류는 확정해도 덮지 않는다(assertWritable — 원본이 제자리에 있다).
 */
export const CORRUPT_CONFIRM_CODE = 'settings-corrupt-confirm';
function corruptConfirmIssue(resetCorrupt) {
  const le = _loadErr.get();
  // 판정(손상 · 읽기 오류 아님 · 확정 없음)과 손상 갈래 글을 한 줄에 둔다 — 문구 훑기(unreadNote1202)가 조건과 글을 함께 대조한다
  return le && !le.readError && resetCorrupt !== true ? Object.assign(new Error('Bareos 설정 파일(bareos.json)이 손상돼 보존본(bareos.json.corrupt.*)으로 옮긴 상태라 저장하지 않았습니다 — 지금 저장하면 빈 설정에서 새로 시작하고 원장의 기존 백업 대상은 아는 Director 가 없는 대상이 됩니다(Bareos 서버의 잡은 그대로). 먼저 설정 백업에서 복원하거나 보존본을 고쳐 되돌린 뒤 포탈을 재시작하세요. 새로 시작하기로 했으면 확인 후 다시 저장하세요.'), { code: CORRUPT_CONFIRM_CODE, status: 409, corrupt: true }) : null;
}

function persist(next, { resetCorrupt = false } = {}) {
  const first = next.directors[0];
  const mirror = first ? (({ id, name, ...rest }) => rest)(first) : undefined;   // 구버전 호환 사본(이름·id 없이 접속값만)
  _loadErr.assertWritable('Bareos 설정(bareos.json)'); // 97회차 F4: 마지막 방어선 — 읽기 오류 중에는 원본을 덮지 않는다(던진다 — status 409)
  { const ce = corruptConfirmIssue(resetCorrupt); if (ce) throw ce; }   // 화면 반증 7회차 S7-1: 손상 중에는 명시 확정 저장만
  atomicWriteFileSync(FILE(), JSON.stringify(sealSecretsDeep({ ...next, version: 2, ...(mirror ? { director: mirror } : {}) }), null, 2), { mode: 0o600 });
  _cache = next;
  _rev += 1;
  _loadErr.clear();
  for (const cb of _listeners) { try { cb(); } catch { /* 리스너 실패가 저장을 막지 않는다 */ } }
}

const cloneSettings = (cur) => ({ version: 2, directors: cur.directors.map((d) => ({ ...d })), defaults: { ...cur.defaults }, sites: cur.sites.map((s) => ({ ...s })) });

/**
 * 공통 기본값·매핑 저장. body 의 defaults·sites 중 준 것만 바꾼다. sites 는 **통째로** 바꾼다(화면이 표 전체를 보낸다).
 * Director 접속값은 여기서 바꾸지 않는다(addDirector·updateDirector — 비밀번호 폐기 판정이 Director 마다다).
 * @param {{ jobDirs?: Map<string, Set<string>> }} [o] 백업 대상이 있는 vCenter → 그 대상들의 Director id(`jobDirectorId` 로 푼 값) —
 *   그 vCenter 는 다른 Director 로 묶거나 매핑을 지우지 않는다. v2.823 검토(S3·C2·I2 — 재현): 예전에는 '지금 매핑' 과만 비교해, v1 시절 매핑을
 *   지운 vCenter 의 옛 잡(directorId 없음 → dir_default 로 풀림)이 있는데 그 vCenter 를 다른 법인 Director 에 **새로** 묶으면 검사를 건너뛰고
 *   옛 잡의 실행·폴러·삭제가 엉뚱한 Director 로 갔다. 이제 잡이 실제로 가리키는 Director 와 비교한다.
 *   resetCorrupt — 손상 설정을 빈 설정에서 새로 시작하기로 사람이 확정했다(라우트만 넘긴다 — 화면 반증 7회차 S7-1 · 아니면 손상 중 409 settings-corrupt-confirm).
 * @returns {{ settings: object, droppedSecrets: string[] }}  settings 는 publicSettings 모양
 * @throws Error(message = 사람이 읽는 사유, code invalid|conflict)
 */
/* ───────── 같은 서버 · 같은 Director 판정(101회차 F1 · 104회차 D1 — 판정 하나: install/targets.js 는 여기서 가져다 쓴다) ───────── */
const lcHost = (s) => String(s ?? '').trim().toLowerCase().replace(/\.$/, '');
const ipLike = (s) => /^[0-9.]+$/.test(s) || s.includes(':');
const shortName = (s) => (ipLike(s) ? s : s.split('.')[0]);
// 루프백 이름 · 주소는 '어느 서버' 인지 말하지 않는다(설치 직후 Rocky 의 호스트 이름 localhost.localdomain) — 대조에서 빼고, 루프백으로 등록된 Director 는 담당 엣지로 대조한다
const loopback = (s) => s === 'localhost' || s.startsWith('localhost.') || /^127\./.test(s) || s === '::1';
/** v2.876 resetTarget 의 넓은 대조(거부 쪽)도 같은 글자를 쓴다 — 사본을 두지 않는다. */
export const hostMatch = Object.freeze({ lcHost, ipLike, shortName, loopback });

/**
 * 101회차 F1(재현): 재설치의 0단계(초기화)와 전부 되돌리기는 **그 서버의 Bareos 전체**(설정 · 카탈로그 · 패키지)를 지운다 — 같은 서버를 가리키는
 *   Director 등록이 둘 이상이면(같은 주소 · 다른 콘솔 이름 — 52회차 D1 '같은 Director 에 둘째 vCenter 거부' 뒤 둘째 서비스를 같은 서버의 새 등록으로 묶은 경우)
 *   다른 등록에 묶인 vCenter 의 잡 설정 · 실행 기록도 함께 지워진다. 예전에는 함께 쓰는 vCenter 확인(53회차 N4) · 대상 수 · M4 가 **그 Director id 하나**만 세어
 *   확인 없이 지웠다. 이 판정으로 같은 서버의 Director 를 모두 센다.
 *   주소는 정확히 같을 때(대소문자 · 끝 점 무시) · 한쪽이 점 없는 짧은 이름이면 다른 쪽의 첫 마디와 같을 때만 — resetTarget 의 거부 쪽 대조(짧은 이름끼리 늘 비교)보다 좁다
 *   (다른 법인의 'bareos.pl.corp' 를 'bareos.kr.corp' 와 같은 서버로 보면 되돌리기가 남의 대상 때문에 막힌다). 루프백으로 등록된 Director 는 담당 엣지가 같을 때.
 *   104회차(반증 — 재현): 담당 엣지가 **서로 다른** Director 의 주소는 그 엣지의 법인 망에서 읽는 값이다 — 법인마다 같은 사설 주소(192.168.x · 10.x)를 쓰면
 *   다른 법인의 Director 를 같은 서버로 봐 되돌리기가 남의 법인 대상 때문에 막히고, 재설치 확인이 남의 법인 vCenter 를 '함께 지워짐' 으로 물었다(러너가 읽은
 *   서버의 모든 주소 ids 에 사설 주소가 든다). 서버 쪽 담당 엣지와 Director 담당 엣지가 **둘 다 있고 다르면** 같은 서버로 보지 않는다(중앙 직접 '' 은 그대로 대조).
 * @param {{ sshHost?: string, agent?: string, ids?: string[] }} server ids = 러너 · 사전 점검이 읽은 서버 주소 · 이름 · 모든 주소
 * @returns {(d: object) => boolean}
 */
export function sameServerDirector({ sshHost = '', agent = '', ids = [] } = {}) {
  const names = [sshHost, ...(Array.isArray(ids) ? ids : [])].map(lcHost).filter((x) => x && !loopback(x));
  const full = new Set(names);
  const words = names.filter((x) => !ipLike(x));
  const shortOf = new Set(words.map(shortName));
  const bare = new Set(words.filter((x) => !x.includes('.')));
  const a = lcHost(agent);
  return (d) => {
    const h = lcHost(d?.host);
    if (!h) return false;
    if (loopback(h)) return !!a && !!d?.agent && lcHost(d.agent) === a;
    if (a && d?.agent && lcHost(d.agent) !== a) return false;   // 104회차: 다른 엣지의 법인 망 주소
    if (full.has(h)) return true;
    if (ipLike(h)) return false;
    return h.includes('.') ? bare.has(shortName(h)) : shortOf.has(h);
  };
}

/**
 * 104회차 D1 우회(사용자 결정 '권장 사항으로 진행' — 2026-11-17): 두 Director 등록이 **같은 Director**(같은 서버의 같은 포트)를 가리키는가.
 *   주소 판정은 sameServerDirector 와 같은 글자(정확한 주소 · 한쪽 짧은 이름) + **포트가 같고** + 담당 엣지가 같을 때(중앙 직접끼리 포함 —
 *   주소는 접속하는 쪽의 망에서 읽는 값이라 담당이 다르면 같은 Director 라고 단정하지 않는다). 루프백끼리는 담당이 같을 때만(그 엣지 · 중앙 서버).
 *   대칭이다(a, b 를 바꿔도 같다 — 시험이 대조).
 */
export function sameDirectorEndpoint(a, b) {
  if (!a || !b) return false;
  if ((Number(a.port) || 9101) !== (Number(b.port) || 9101)) return false;
  if (lcHost(a.agent) !== lcHost(b.agent)) return false;
  const ha = lcHost(a.host); const hb = lcHost(b.host);
  if (!ha || !hb) return false;
  if (loopback(ha) || loopback(hb)) return loopback(ha) && loopback(hb);
  return sameServerDirector({ sshHost: ha })({ host: hb });
}

/** 104회차: Director id → 같은 Director 를 가리키는 다른 등록 id 들(없으면 키 없음 · 화면 · directorBindIssue 가 같은 판정을 쓴다). */
export function directorEndpointPeers(directors = []) {
  const list = Array.isArray(directors) ? directors : [];
  const out = new Map();
  for (const d of list) for (const o of list) {
    if (o === d || o.id === d.id || !sameDirectorEndpoint(d, o)) continue;
    const a = out.get(d.id) || []; a.push(o.id); out.set(d.id, a);
  }
  return out;
}

/**
 * 105회차(104회차 D1 반증 — 재현): Director 접속값 바꾸기(주소 · 포트 · 담당)로 **같은 Director 를 새로 가리키게 되는** 경우.
 *   104 D1 은 매핑 저장(saveSettings)에서만 묶음을 봐, vCenter 가 묶인 등록 B 의 주소를 vCenter 가 묶인 등록 A 의 주소:포트로 바꾸면(PUT Director · 자동 설정)
 *   그대로 통과했고 · 그 뒤의 매핑 저장은 두 짝을 '이미 묶여 있던 짝'(grandfather — 묶음을 **바뀐** 등록으로 센다)으로 보아 'Director 하나에 vCenter 하나' 를 우회했다.
 *   바꾸기 전에는 같은 Director 가 아니던 등록(added) 중에, 이 등록에 묶인 vCenter 와 **다른** vCenter 가 묶인 것이 있으면 거부한다.
 *   이 등록에 묶인 vCenter 가 없으면 새 묶음이 아니다(같은 Director 에 콘솔 등록 하나 더 — 104 와 같다). 이미 같은 Director 이던 짝은 그대로(grandfather).
 * @returns {string} 사유 · 없으면 ''
 */
export function directorMoveBindIssue(id, curDirectors = [], nextDirectors = [], sites = []) {
  const before = new Set(directorEndpointPeers(curDirectors).get(id) || []);
  const added = new Set((directorEndpointPeers(nextDirectors).get(id) || []).filter((o) => !before.has(o)));
  if (!added.size) return '';
  const list = Array.isArray(sites) ? sites : [];
  const mine = new Set(list.filter((s) => s?.directorId === id).map((s) => String(s.vcenterId)));
  if (!mine.size) return '';
  const theirs = list.filter((s) => added.has(s?.directorId) && !mine.has(String(s.vcenterId)));
  if (!theirs.length) return '';
  const nameOf = (x) => (nextDirectors || []).find((d) => d.id === x)?.name || x;
  const peerNames = [...new Set(theirs.map((s) => nameOf(s.directorId)))].slice(0, 3).map((n) => `‘${n}’`).join(', ');
  return `Director ‘${nameOf(id)}’ 의 주소 · 포트 · 담당을 이렇게 바꾸면 ${peerNames} 와 같은 Director(같은 주소 · 포트 · 담당)를 가리키게 되는데, 두 등록에 서로 다른 vCenter(‘${[...mine].slice(0, 3).join(', ')}’ · ‘${theirs.slice(0, 3).map((s) => s.vcenterId).join(', ')}’)가 묶여 있습니다 — 서비스 하나 = vCenter 하나 + Bareos 하나입니다. 한쪽 vCenter 의 매핑을 먼저 자기 서비스의 Director 로 옮기세요.`;
}

/**
 * 52회차 D1(사용자 결정 — 2026-11-17 '권장 사항으로 진행'): 서비스 1 = vCenter 1 + Bareos 1 — Director 하나에 vCenter 하나.
 * **새로** 같은 Director 에 둘째 vCenter 를 묶는 저장은 거부한다. 이미 함께 묶여 있던 짝(이전 설정 · 옛 1:1:1 정리 전)은 그대로 둔다
 * (막으면 운영 중인 법인이 깨진다 — 화면이 경고만 한다 · `sharedDirectorsOf`). 판정은 이 함수 하나(설정 저장 · 완전 설치 시작 · 7단계 매핑).
 * 104회차(101회차 결정 필요 — 사용자 '권장 사항으로 진행'): 같은 주소:포트를 가리키는 다른 Director 등록(콘솔 이름만 다름)은 **같은 Director** 다 —
 *   예전에는 Director **id** 로만 묶음을 봐, 같은 주소:포트에 등록을 하나 더 만들어 둘째 vCenter 를 묶으면 이 규칙을 그대로 우회했다(재현).
 *   같은 Director 를 가리키는 등록들(sameDirectorEndpoint)을 한 묶음으로 세고, 이미 묶여 있던 짝은 그대로 둔다(grandfather — 경고만).
 * @returns {string} 사유 · 없으면 ''
 */
export function directorBindIssue(nextSites = [], curSites = [], directors = []) {
  const peers = directorEndpointPeers(directors);
  const nameOf = (id) => directors.find((d) => d.id === id)?.name || id;
  // 새로 묶는 vCenter(그 Director 묶음에 저장돼 있지 않던 것)마다 — 묶음은 그 Director + 같은 Director 를 가리키는 등록(별 모양 · 비추이 짧은 이름 대조를 사슬로 넓히지 않는다)
  for (const x of nextSites) {
    const dir = x?.directorId;
    if (!dir) continue;
    const group = new Set([dir, ...(peers.get(dir) || [])]);
    const vc = String(x.vcenterId);
    if (curSites.some((c) => c?.directorId && group.has(c.directorId) && String(c.vcenterId) === vc)) continue;   // 이미 묶여 있던 짝(grandfather)
    const others = nextSites.filter((o) => o !== x && o?.directorId && group.has(o.directorId) && String(o.vcenterId) !== vc);
    if (!others.length) continue;
    const viaPeer = others.filter((o) => o.directorId !== dir);
    if (!viaPeer.length) {
      return `Director ‘${nameOf(dir)}’ 에는 이미 vCenter ‘${others.map((o) => o.vcenterId).join(', ')}’ 가 묶여 있습니다 — 서비스 하나 = vCenter 하나 + Bareos 하나입니다. ‘${vc}’ 는 그 서비스의 Director 에 묶으세요(같은 Director 에 새 vCenter 를 더 묶지 않습니다).`;
    }
    const peerNames = [...new Set(viaPeer.map((o) => nameOf(o.directorId)))].slice(0, 3).map((n) => `‘${n}’`).join(', ');
    return `Director ‘${nameOf(dir)}’ 는 ${peerNames} 와 같은 Director(같은 주소 · 포트 · 담당)를 가리키는 등록이고, 그 Director 에는 이미 vCenter ‘${others.map((o) => o.vcenterId).join(', ')}’ 가 묶여 있습니다 — 서비스 하나 = vCenter 하나 + Bareos 하나입니다. ‘${vc}’ 는 그 서비스의 Director 에 묶으세요(콘솔 이름만 다른 등록으로 같은 Director 에 새 vCenter 를 더 묶지 않습니다).`;
  }
  return '';
}

/** 52회차 D1: 이미 vCenter 둘 이상이 묶인 Director(경고용 — 저장은 막지 않는다). */
export function sharedDirectorsOf(s = loadSettings()) {
  const byDir = new Map();
  for (const x of s.sites || []) { const a = byDir.get(x.directorId) || []; a.push(x.vcenterId); byDir.set(x.directorId, a); }
  return [...byDir.entries()].filter(([, vcs]) => vcs.length > 1).map(([id, vcs]) => ({ directorId: id, name: (s.directors || []).find((d) => d.id === id)?.name || id, vcenterIds: vcs }));
}

export function saveSettings(body = {}, { jobDirs = new Map(), resetCorrupt = false } = {}) {
  if (body.director !== undefined) throw fail('invalid', 'Director 접속값은 법인별 Director 화면(설정 › 백업 › Bareos 백업 서버 › Director)에서 저장합니다.');
  const cur = loadSettings();
  const next = cloneSettings(cur);
  if (body.defaults && typeof body.defaults === 'object') {
    for (const k of ['jobDefs', 'fileSet', 'restoreJob']) {
      if (body.defaults[k] !== undefined && body.defaults[k] !== '' && !isResourceName(body.defaults[k])) throw fail('invalid', `${k} 이름이 Bareos 리소스 규칙에 맞지 않습니다.`);
    }
    Object.assign(next.defaults, pickDefaults(body.defaults));
  }
  if (body.sites !== undefined) {
    if (!Array.isArray(body.sites)) throw fail('invalid', '사이트 매핑 형식이 올바르지 않습니다.');
    if (body.sites.length > MAX_SITES) throw fail('invalid', `사이트 매핑은 ${MAX_SITES}개까지입니다.`);
    const ids = new Set(next.directors.map((d) => d.id));
    const seen = new Set(); const sites = [];
    for (const s of body.sites) {
      const r = normalizeSite(s);
      if (r.issue) throw fail('invalid', r.issue);
      if (seen.has(r.site.vcenterId)) throw fail('invalid', `‘${r.site.vcenterId}’ 매핑이 두 번 있습니다.`);
      if (!ids.has(r.site.directorId)) throw fail('invalid', `‘${r.site.vcenterId}’: 없는 Director 에 묶으려 했습니다.`);
      seen.add(r.site.vcenterId); sites.push(r.site);
    }
    for (const [vc, dirs] of jobDirs) {
      const was = cur.sites.find((x) => x.vcenterId === vc);
      const now = sites.find((x) => x.vcenterId === vc);
      if (!now) {
        if (was) throw fail('conflict', `‘${vc}’ 에 백업 대상이 있어 매핑을 지울 수 없습니다 — 그 vCenter 의 백업 대상을 먼저 지우세요.`);
        continue;   // 원래 매핑이 없었다(옛 잡) — 그대로 둔다
      }
      if ([...dirs].some((id) => id !== now.directorId)) throw fail('conflict', `‘${vc}’ 에 백업 대상이 있어 다른 Director 로 옮길 수 없습니다 — 잡은 지금 Director 의 설정에 있습니다. 백업 대상을 먼저 지우세요.`);
    }
    // 52회차 D1: Director 하나에 vCenter 하나 — 백업 대상 이동 409(더 구체적인 사유)를 먼저 본 뒤
    { const why = directorBindIssue(sites, cur.sites, next.directors); if (why) throw fail('invalid', why); }
    next.sites = sites;
  }
  persist(next, { resetCorrupt });
  return { settings: publicSettings(), droppedSecrets: [] };
}

/**
 * Director 추가. @returns {{ director: object(public), droppedSecrets: [] }}
 * @param {{ resetCorrupt?: boolean }} [o] 손상 설정을 빈 설정에서 새로 시작하기로 사람이 확정했다(라우트만 넘긴다 — 화면 반증 7회차 S7-1)
 * @throws Error(code invalid | settings-corrupt-confirm)
 */
export function addDirector(body = {}, { resetCorrupt = false } = {}) {
  const cur = loadSettings();
  if (cur.directors.length >= MAX_DIRECTORS) throw fail('invalid', `Director 는 ${MAX_DIRECTORS}개까지 등록할 수 있습니다.`);
  const next = cloneSettings(cur);
  const d = { ...DEFAULTS.director, ...pickDirector(body), id: `dir_${crypto.randomBytes(5).toString('hex')}` };
  if (!d.name) d.name = d.host || '새 Director';
  if (secretProvided(body.password)) d.password = String(body.password).slice(0, 512);
  const issue = directorIssue(d) || clashIssue(next.directors, d);
  if (issue) throw fail('invalid', issue);
  next.directors.push(d);
  persist(next, { resetCorrupt });
  return { director: publicDirector(d), droppedSecrets: [] };
}

/**
 * Director 접속값 바꾸기 — 준 칸만. 주소·포트·콘솔 이름이 바뀌면 **이 Director 의** 저장 비밀번호를 승계하지 않는다(새 비밀번호를 같이 주면 그것).
 * @returns {{ director: object(public), droppedSecrets: string[] }}
 * @throws Error(code invalid|not-found)
 */
export function updateDirector(id, body = {}, { bindCheck = true } = {}) {
  const { next, d, droppedSecrets } = prepareDirectorUpdate(id, body, { bindCheck });
  persist(next);
  return { director: publicDirector(d), droppedSecrets };
}

/**
 * @param {{ bindCheck?: boolean }} [o] 105회차: false = 같은 Director 새 묶음(directorMoveBindIssue)을 보지 않는다 — 완전 설치 4단계 재등록만
 *   (러너가 읽은 서버 주소로 고쳐 적는다 · 같은 서버의 다른 등록은 사전 점검이 '함께 쓰는 vCenter' 로 이미 확인받았다 — 0단계 초기화 뒤 4단계에서 멈추지 않게).
 */
function prepareDirectorUpdate(id, body, { bindCheck = true } = {}) {
  const cur = loadSettings();
  const next = cloneSettings(cur);
  const d = next.directors.find((x) => x.id === id);
  if (!d) throw fail('not-found', 'Director 를 찾을 수 없습니다.');
  const before = { ...d };
  const moved = accessMoved(before, body, ['host', 'port', 'consoleName']);
  Object.assign(d, pickDirector(body));
  if (!d.name) d.name = before.name;
  if (secretProvided(body.password)) d.password = String(body.password).slice(0, 512);
  let droppedSecrets = [];
  if (moved) droppedSecrets = dropCarriedSecrets(d, body, ['password']);
  const issue = directorIssue(d) || clashIssue(next.directors, d) || (bindCheck ? directorMoveBindIssue(id, cur.directors, next.directors, cur.sites) : '');   // 105회차: 접속값 바꾸기로 D1 우회
  if (issue) throw fail('invalid', issue);
  return { next, d, droppedSecrets };
}

/**
 * updateDirector 를 저장 없이 미리 판정한다(v2.824 검토 S3 — 엣지 대행 자동 설정은 원격을 바꾼 **뒤에** 중앙이 저장하므로,
 * 바꾸기 전에 저장이 될지 먼저 본다: 항목 판정·같은 콘솔 충돌·비밀 정책 잠금). 통과해도 그사이 다른 저장이 끼면 실패할 수 있다.
 * @throws Error(code not-found|invalid|SECRETS_POLICY_UNAVAILABLE …)
 */
export function checkDirectorUpdate(id, body = {}) {
  const { d } = prepareDirectorUpdate(id, body);
  sealSecret(d.password || 'probe');   // 정책이 잠겨 새 비밀을 봉인할 수 없으면 여기서 던진다(SECRETS_POLICY_UNAVAILABLE) — 결과는 버린다
}

/**
 * Director 지우기 — 매핑(vCenter)이나 백업 대상이 가리키면 지우지 않는다(잡은 그 Director 의 conf 에 있다).
 * @param {{ inUseByJobs?: number }} [o] 이 Director 의 백업 대상 수(라우트가 원장에서 센다)
 * @throws Error(code not-found|conflict)
 */
export function deleteDirector(id, { inUseByJobs = 0 } = {}) {
  const cur = loadSettings();
  const d = cur.directors.find((x) => x.id === id);
  if (!d) throw fail('not-found', 'Director 를 찾을 수 없습니다.');
  const mapped = cur.sites.filter((s) => s.directorId === id).map((s) => s.vcenterId);
  if (mapped.length) throw fail('conflict', `이 Director 에 묶인 vCenter 가 있습니다(${mapped.slice(0, 5).join(', ')}${mapped.length > 5 ? ` 외 ${mapped.length - 5}` : ''}) — 매핑을 먼저 풀거나 다른 Director 로 옮기세요.`);
  if (inUseByJobs > 0) throw fail('conflict', `이 Director 의 백업 대상이 ${inUseByJobs}개 있습니다 — 대상을 먼저 지우세요.`);
  const next = cloneSettings(cur);
  next.directors = next.directors.filter((x) => x.id !== id);
  persist(next);
  return { ok: true, name: d.name };
}

/** 화면·응답용 Director(비밀번호 없음). */
export function publicDirector(d) {
  if (!d) return null;
  const { password, ...rest } = d;
  return { ...rest, password: '', hasPassword: !!password };
}

/** 화면·응답용(비밀번호 없음). */
export function publicSettings() {
  const s = loadSettings();
  return { directors: s.directors.map(publicDirector), defaults: { ...s.defaults }, sites: s.sites.map((x) => ({ ...x })) };
}

export const directorById = (id, s = loadSettings()) => s.directors.find((d) => d.id === String(id || '')) || null;
export const siteFor = (vcenterId, s = loadSettings()) => s.sites.find((x) => x.vcenterId === String(vcenterId)) || null;
export const directorForVcenter = (vcenterId, s = loadSettings()) => { const site = siteFor(vcenterId, s); return site ? directorById(site.directorId, s) : null; };

/**
 * 원장 잡의 Director id — 등록 때 고정한 값. v2.823 이전 잡(값 없음)은 그 vCenter 매핑의 Director, 그것도 없으면 'dir_default'.
 * (백업 대상이 있는 vCenter 는 그 잡들이 가리키는 Director 와 다른 곳에 묶을 수 없으므로 옛 잡의 풀이가 흔들리지 않는다 — saveSettings 의 jobDirs.)
 */
export function jobDirectorId(job, s = loadSettings()) {
  return (typeof job?.directorId === 'string' && job.directorId) || siteFor(job?.vcenterId, s)?.directorId || DEFAULT_DIRECTOR_ID;
}

/** 콘솔 접속 옵션(console.js openConsole) — Director 하나. 덜 됐으면 { missing } 사유. */
export function directorConn(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d.directors)) return { missing: ['Director'] };
  const missing = [];
  if (!d.host) missing.push('Director 주소');
  if (!d.consoleName) missing.push('콘솔 이름');
  if (!d.password) missing.push('콘솔 비밀번호');
  if (missing.length) return { missing };
  return { conn: { host: d.host, port: d.port, name: d.consoleName, password: d.password, timeoutMs: d.timeoutMs, tlsMaxVersion: d.tlsMax } };
}

/** 접속할 수 있는 Director 가 하나라도 있나. */
export const anyDirectorConfigured = (s = loadSettings()) => s.directors.some((d) => !!directorConn(d).conn);

/**
 * 인증 정지 기록용 신원(util/authGuard.js) — 주소·콘솔 이름·비밀번호가 바뀌면 자동 재개된다.
 * 'dir_default'(v1 에서 넘어온 Director)는 예전 id('director')를 그대로 써서 올리기 전의 정지 기록을 잇는다(올렸다고 한 번 더 붙지 않게).
 */
export function directorCred(d) {
  // v2.824 검토(S6·I10): 엣지 대행 사본(edgeStore — edgeCopy)은 따로 센다 — 엣지 자기 Director 와 둘 다 dir_default 면 같은 키('director')를 써서
  //   대행 성공이 엣지 자기 Director 의 인증 정지를 지웠다(틀린 자격으로 다시 붙는다 — 자동 재시도 금지 위반).
  const id = d?.edgeCopy ? `edge-director:${d?.id || ''}` : d?.id === DEFAULT_DIRECTOR_ID ? 'director' : `director:${d?.id || ''}`;
  // v2.846 버그 점검(E-2): TLS 최대 판도 신원에 넣는다 — 'tls' 실패(TLS-PSK 협상 — 비밀번호가 틀려도 이렇게 보인다)로 멈춘 뒤 사람이 TLS 판을 바꾸면
  //   주소·비밀번호를 바꾼 것과 같이 **한 번** 다시 시도한다(또 실패하면 새 값으로 다시 멈춘다 — 사람의 변경 한 번에 시도 한 번).
  //   기본값(TLSv1.3)은 붙이지 않는다 — 올리기 전 정지 기록이 업그레이드만으로 풀려 다시 로그인하지 않게. 시한(timeoutMs)은
  //   인증 정지와 무관해(timeout 은 정지 사유가 아니다) 넣지 않는다.
  //   ⚠ v2.847 정정(S2-1): '올리기 전에는 모두 기본값' 이 아니었다(tlsMax 는 v2.845 에도 있었다) — TLSv1.2 Director 의 옛 모양 정지는 service.js migrateTls12Stops 가
  //   기동 뒤 한 번 새 신원으로 옮긴다. 이 신원 모양을 다시 바꾸지 말 것(바꾸면 그 판으로 올릴 때 또 1회 재시도가 생긴다).
  const tls = d?.tlsMax === 'TLSv1.2' ? '#tls1.2' : '';
  return { id, username: `${d?.host || ''}:${d?.port || ''}/${d?.consoleName || ''}${tls}`, password: d?.password || '' };
}

const _connSigKey = crypto.randomBytes(32);
/**
 * v2.824 검토(I1 — 재현): 엣지 대행 작업과 엣지 사본이 **같은 접속값**(주소·포트·콘솔 이름·비밀번호)인지 대조하는 표지.
 * 프로세스 키 HMAC 앞 16자 — 비밀번호를 거꾸로 풀 수 없고 재시작하면 바뀐다(엣지는 다르면 배정을 다시 받아 맞춘다). 로그·화면에 싣지 않는다.
 */
export function directorConnSig(d) {
  if (!d || typeof d !== 'object') return '';
  // v2.846 버그 점검(E-2 — 재현): TLS 최대 판·시한도 접속값이다 — 빠져 있으면 저장 직후 '연결 시험' 을 엣지가 **옛 TLS 판·옛 시한**으로 돌려
  //   다시 실패하고(tls = 인증 정지 기록) 관리자는 '1.2 로도 안 된다' 는 거짓 결론을 얻었다. 바꾸면 표지가 달라져 엣지가 배정을 즉시 다시 받는다.
  const key = `${String(d.host ?? '').trim().toLowerCase()}\n${Number(d.port) || 0}\n${String(d.consoleName ?? '')}\n${String(d.password ?? '')}\n${String(d.tlsMax ?? '')}\n${Number(d.timeoutMs) || 0}`;
  return crypto.createHmac('sha256', _connSigKey).update(key).digest('hex').slice(0, 16);
}

export function onSettingsChange(cb) { _listeners.add(cb); return () => _listeners.delete(cb); }
export function _resetForTest() { _cache = null; _loadErr.clear(); _readErrSeen = false; }
/**
 * 시험 전용 — 52회차 D1 이전의 옛 설정(Director 하나에 vCenter 여럿)을 **이미 저장된 파일** 로 놓는다(저장 판정을 거치지 않는다).
 * 업그레이드 전 설치본의 bareos.json 이 이 모양이고, 그 짝은 이후 저장에서도 그대로 둔다(directorBindIssue). 한 Director 로 여러 vCenter 흐름을 보는 시험의 준비용.
 */
export function _seedLegacySitesForTest(sites) {
  const next = cloneSettings(loadSettings());
  next.sites = (Array.isArray(sites) ? sites : []).map((x) => { const r = normalizeSite(x); if (r.issue) throw new Error(`시험 준비 매핑 오류: ${r.issue}`); return r.site; });   // 반증 C3b: 조용히 버리지 않는다
  persist(next);
}
