/**
 * bmusage/onboard/onboardRun.js — 서버 등록(온보딩) 분석 → 적용(7b단계 · 설계 PROFILES §18 '연결 시험 → 적용 → 엣지 배포').
 *
 *  · 분석 문맥(buildOnboardCtx)은 **지금 원천**(스냅샷 법인 · 두 등록부 · 키 · 공통 계정 · 엣지 매핑 · RTT)으로 만든다. 공통 계정은 **보이는 모양**(비밀 없음)만 넘긴다.
 *  · 적용(applyOnboard)은 클라이언트가 본 분석을 믿지 않는다 — 라우트가 같은 파일을 **다시 분석**하고 서명(analysisSig)이 같을 때만 부른다.
 *  · 직렬 큐(serialOnboard) — 동시에 두 적용이 같은 등록부를 읽기-수정-쓰기 하지 않게(한 번에 하나 · 순서대로).
 *  · 쓰기 전에 **직전 등록부 스냅샷 1벌**(CONFIG_DIR/onboard-prev/ — 0700 폴더 · 0600 파일 · 원본 바이트 그대로 = 봉인 그대로)을 남긴다.
 *  · 파일마다 원자적 한 번 쓰기(OS 등록부 · iDRAC 등록부 · 분류 태그 · 엣지 배포 목록). 등록부를 못 읽었거나 자격증명 정책이 잠겼으면 **아무것도 쓰지 않는다**.
 *    파일 사이 원자성은 없다 — 중간 실패면 무엇을 썼는지(`applied`)와 스냅샷 위치를 돌려준다(조용히 반쪽을 숨기지 않는다).
 *  · 비밀번호 일괄 변경이 바꾼 iDRAC(등록부의 표지 pwBy — idrac/registry.js ‘비밀번호의 출처’)은 공통 계정의 비밀번호로 덮지 않는다 — 분석이 그 행에 경고하고, 적용은 몇 대를 그대로 두었는지 센다(applied.idracKept).
 *  · iDRAC 공통 계정은 적용 때 그 항목에 **계정 · 비밀번호를 복사**한다(iDRAC 등록부는 참조 칸이 없다 — 공통 계정 비밀번호를 바꾸면 다시 적용해야 한다: 정직 기록).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { analyzeOnboardRows, analysisSig, edgeRowFromPlan, osWriteOf } from './importAnalyze.js';
import { atomicWriteFileSync } from '../../util/atomicWrite.js';
import { fileMissing } from '../../util/fileMissing.js';   // 134회차: '정말 없는가'(ENOENT 만 — existsSync 는 stat 실패도 false)
import { parseOnboardFile } from './importParse.js';
import { keyShape, effectiveKeyOf } from './placement.js';


let _chain = Promise.resolve();
/** 한 번에 하나 · 들어온 순서대로. 앞 작업이 실패해도 뒤 작업은 돈다. */
export function serialOnboard(fn) {
  const p = _chain.then(fn, fn);
  _chain = p.then(() => {}, () => {});
  return p;
}

/** 기본 의존(실제 모듈). 테스트는 일부를 바꿔 끼운다. */
export async function defaultOnboardDeps() {
  const [BM, IDR, KS, MNT, PROF, CAT, FT, ED, VAULT, REFS] = await Promise.all([
    import('../../bmstor/registry.js'), import('../../idrac/registry.js'), import('./keyStore.js'), import('../../bmstor/collect.js'),
    import('../profiles/index.js'), import('../tuning/catalog.js'), import('../../insights/fleetTags.js'), import('./edgeDeploy.js'),
    import('../../security/secretVault.js'), import('./refs.js'),
  ]);
  return { BM, IDR, KS, MNT, PROF, CAT, FT, ED, VAULT, REFS };
}

/**
 * 분석 문맥.
 * @param {object} p
 * @param {object} p.D  defaultOnboardDeps()
 * @param {{id:string,name:string,dc?:string}[]} p.corps
 * @param {(vc:string)=>boolean} p.canView @param {(vc:string)=>boolean} p.canWrite @param {boolean} p.fullScope
 * @param {boolean} p.isEdge @param {string[]} [p.myCorps]
 * @param {(vc:string)=>({agent,online}|null)} [p.edgeOf] @param {(vc:string)=>object|null} [p.rttOf]
 */
export function buildOnboardCtx({ D, corps = [], canView, canWrite, fullScope = false, isEdge = false, myCorps = [], edgeOf = null, rttOf = null, ownerTier = false, tagTarget = null, fleetHas = null, canUpdateExisting = null, createdIdrac = null, edgeHasIdrac = null, edgeIdracRotated = null, edgeOsRotated = null }) {
  const unread = [];
  if (D.BM.registryLoadError()) unread.push('bm-storage.json');
  if (D.IDR.registryLoadError()) unread.push('idrac.json');
  if (D.KS.keyStoreLoadError()) unread.push('ssh-keys.json');
  if (!isEdge && D.ED.edgeDeployLoadError()) unread.push('bm-onboard-edge.json');
  const pubAcc = (a) => (a ? { id: a.id, name: a.name, kind: a.kind, corp: a.corp, username: a.username, keyRef: a.keyRef, hasPassword: !!a.password } : null);
  const accs = D.KS.listAccountsRaw();
  const copyName = new Map();
  for (const a of accs) if (a.kind === 'idrac') for (const id of a.copies || []) copyName.set(String(id), a.name);
  const ctx = {
    corps, canView, canWrite, fullScope, isEdge, myCorps, edgeOf, rttOf, ownerTier, tagTarget, fleetHas, canUpdateExisting, createdIdrac, edgeHasIdrac, edgeIdracRotated, edgeOsRotated,
    accountNameById: (id) => accs.find((a) => a.id === id)?.name || '',
    keyNameById: (id) => (id ? D.KS.keyById(id)?.name || '' : ''),
    idracCopyName: (id) => copyName.get(String(id)) || '',
    edgePending: isEdge ? [] : (typeof D.ED.allPendingRemovals === 'function' ? D.ED.allPendingRemovals() : []),
    // 반증 F12: 등록부 세대(파일 mtime · 크기) — 분석과 적용 사이에 다른 쓰기가 끼면 서명이 달라져 409.
    regGen: regGenOf(['bm-storage.json', 'idrac.json', 'ssh-keys.json', 'bm-onboard-edge.json', 'fleet-tags.json']),
    idracRegistry: D.IDR.loadRegistry().map(({ password, ...rest }) => ({ ...rest, hasPassword: !!password })),   // 비밀 없이 — 있는가만
    osRegistry: D.BM.listBmServers(),
    edgeRows: isEdge ? [] : D.ED.allEdgeRows(),
    accountByName: (kind, name) => pubAcc(D.KS.accountByName(kind, name)),
    // 4회차 점검 D1: 키 폴더(법인 · 서버) · 허용 기능도 넘긴다(비밀 없음) — 분석이 접속 때와 같은 판정(placement.keyPlacementIssue)을 쓰기 전에 건다.
    keyByName: (name) => keyShape(D.KS.keyByName(name)),
    /** 쓰기 뒤 효력 키(서버 키 → 공통 계정 기본 키 · 비밀번호 고정이면 없음) — 참조 id 토큰(bindRule)으로. */
    effectiveKeyOf: (refs) => effectiveKeyOf(refs, { keyById: D.KS.keyById, accountById: D.KS.accountById }),
    osIssue: D.BM.bmServerInputIssue,
    idracIssue: D.IDR.idracInputIssue,
    idracKeepsRotated: D.IDR.keepsRotatedPassword, idracDropsPassword: D.IDR.dropsSavedPassword, idracSameHost: D.IDR.sameHostAs, idracEndpoint: D.IDR.endpointKey,
    osSplitUsed: (s) => !!s?.split && (typeof D.REFS?.splitUse !== 'function' || D.REFS.splitUse(s) === 'used'),   // 이 서버만의 비밀번호로 접속하는가(판정은 refs 하나 — 없으면 쓰는 것으로 본다: 말하는 쪽)
    osSplitOther: (s, accId) => !!s?.split && typeof D.REFS?.splitOfOther === 'function' && D.REFS.splitOfOther(s, D.KS.accountById(accId)),   // 로그인 이름이 같은 다른 계정의 줄인가(판정은 refs 하나 — 서버 접속 화면과 같다)
    osSplitDrops: (s, at) => !!s?.split && typeof D.BM.bmSplitDrops === 'function' && D.BM.bmSplitDrops(s.id, at),   // 이 접속처로 고치면(null = 엣지로 옮겨 중앙에서 뺀다) 이 서버만의 비밀번호가 지워지는가(판정은 저장하는 등록부 하나)
    // 이 서버만의 비밀번호가 일괄 변경으로 바꾼 값인가 — 근거는 키볼트가 적은 출처 하나(원장은 열지 않는다 · 평문으로 저장하는 포탈에는 출처가 없다). 무엇으로 붙는가의 판정은 refs 하나 — 없으면 쓰는 것으로 본다(말하는 쪽)
    osOwnRotated: (s) => {
      if (!s?.hasPassword || typeof D.BM.bmOwnPwAge !== 'function') return '';
      const src = D.BM.bmOwnPwAge(s.id)?.src; const unread = !src && D.BM.bmServerRawOf(s.id)?.vaultIssue === 'vault-unreadable'; if (src !== 'rotate' && !unread) return '';
      const used = typeof D.REFS?.ownPasswordUse !== 'function' || D.REFS.ownPasswordUse(s) === 'used'; return `${used ? (unread ? '' : 'used') : `idle${unread ? '-' : ''}`}${unread ? 'unknown' : ''}`;
    },
    osSamePassword: (s, accId) => { const pw = D.BM.bmServerRawOf(s.id)?.password; return !!pw && pw === D.KS.accountById(accId)?.password; },   // 값은 이 안에서만 본다 — 못 읽은 값은 같다고 하지 않는다
    osInherits: (s) => typeof D.BM.inheritActive === 'function' && D.BM.inheritActive(s), osVault: typeof D.BM.bmVaultOn !== 'function' || D.BM.bmVaultOn(),   // 물려받는 계정이 있는가 · 키볼트가 켜졌는가(꺼지면 비밀번호를 넣는 자리가 다르다)
    sanitizeMounts: D.MNT.sanitizeMounts,
    knownApps: [...D.PROF.APP_IDS], knownRoles: [...D.CAT.ROLES],
  };
  return { ctx, unread };
}

export function regGenOf(files = []) {
  return files.map((f) => { try { const st = fs.statSync(path.join(config.configDir, f)); return `${f}:${st.mtimeMs}:${st.size}`; } catch { return `${f}:-`; } }).join('|');
}

/** 파일 → 파싱 → 분석. 결과에 비밀 없음. 반증 F12: 파싱(비동기 — xlsx)을 먼저 끝낸 뒤 문맥을 잡도록 parsed 를 따로 받을 수 있다. */
export async function analyzeUpload(buf, { fileName = '', ctx, parsed: pre = null }) {
  const parsed = pre || await parseOnboardFile(buf, { fileName });
  if (!parsed.ok) return { ok: false, code: parsed.code, reason: parsed.reason };
  return analyzeParsed(buf, parsed, ctx);
}
/** 파싱 결과 → 분석(동기 — 문맥을 잡은 뒤 await 없이 적용까지 이어 갈 수 있다). */
export function analyzeParsed(buf, parsed, ctx) {
  const a = analyzeOnboardRows(parsed.rows, ctx);
  const fileSha = crypto.createHash('sha256').update(buf).digest('hex');
  return {
    ok: true, format: parsed.format, encoding: parsed.encoding, columns: parsed.columns, fileWarnings: parsed.fileWarnings,
    rows: a.rows, summary: a.summary, sig: analysisSig(a.rows, ctx.regGen), fileSha,
  };
}

/** 결과 CSV(판정 열 · 수식 주입 차단은 csvLine 의 guardCell). 비밀 칸 값은 처음부터 싣지 않는다(분석 결과에 없다). */
export async function resultCsv(rows = []) {
  const { csvLine, CSV_BOM } = await import('../../util/csv.js');
  const ACTION = { new: '신규', update: '갱신', unchanged: '변화 없음', reject: '거부' };
  const lines = [csvLine(['행', 'name', 'corp', '수집 경로', '엣지', '판정', '사유', '경고', '바뀌는 칸', '공통 계정', 'SSH 키'])];
  for (const r of rows) {
    lines.push(csvLine([r.line, r.name, r.corpName || r.corp, r.via, r.agent, ACTION[r.action] || r.action, r.reason,
      (r.warnings || []).map((w) => w.text).join(' / '), (r.changes || []).join(' '), r.cred, r.key]));
  }
  return `${CSV_BOM}${lines.join('\r\n')}\r\n`;
}

/** 직전 등록부 스냅샷 1벌(원본 바이트 — 봉인 그대로). 덮어쓴다. */
export function snapshotRegistries({ files = ['bm-storage.json', 'idrac.json', 'fleet-tags.json', 'bm-onboard-edge.json'], by = '', now = Date.now(), fileSha = '' } = {}) {
  const dir = path.join(config.configDir, 'onboard-prev');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch { /* 윈도 */ }
  const saved = [];
  for (const f of files) {
    const src = path.join(config.configDir, f);
    const dst = path.join(dir, f);
    // 감사 L-4 · Q5: 원자적 쓰기(반쪽 스냅샷 없음) · 0600. bm-storage · idrac 사본은 SECRET_FILES(onboard-prev/…)로 봉인 이전 · 평문 점검 대상.
    if (!fileMissing(src)) { atomicWriteFileSync(dst, fs.readFileSync(src), { mode: 0o600 }); saved.push(f); }   // 134회차: 확인하지 못한 원본(stat 실패)을 '그때 없던 파일' 로 보고 직전 스냅샷을 지우지 않는다 — 읽기가 던져 적용 전에 멈춘다
    else if (fs.existsSync(dst)) fs.rmSync(dst);   // 그때 없던 파일은 스냅샷에도 없다(되돌리면 없는 것이 맞다)
  }
  const metaFile = `${dir}${path.sep}meta.json`;
  atomicWriteFileSync(metaFile, JSON.stringify({ at: now, by: String(by).slice(0, 64), files: saved, fileSha: String(fileSha).slice(0, 64) }, null, 2), { mode: 0o600 });
  return { dir: 'onboard-prev', files: saved, at: now };
}

/**
 * 적용 전후를 견줘 저장된 비밀번호를 잃은 iDRAC 을 센다(값은 이 안에서만 본다) — idracDropped = 있던 비밀번호가 지워짐(접속처가 바뀌었고 새로 주지 않음) · idracReplaced = 일괄 변경으로 바꾼 값을 공통 계정의 값으로 덮음.
 *   못 연 암호문은 비어 보여도 난수 표지가 있으면 있던 값이다. 0 이면 칸을 싣지 않는다.
 */
function lostIdracPasswords(incoming, before, afterList) {
  const after = new Map(afterList.map((x) => [String(x.id), x])); const n = { idracDropped: 0, idracReplaced: 0 };
  for (const { id } of incoming) {
    const b = before.get(String(id)); const a = after.get(String(id)); if (!b || !a) continue; const rot = b.pwBy === 'rotate';
    if (!a.password) { if ((b.password || rot) && a.pwBy !== 'rotate') n.idracDropped += 1; } else if (rot && a.password !== b.password) n.idracReplaced += 1;
  }
  return Object.fromEntries(Object.entries(n).filter(([, v]) => v));
}

/** 사람이 그 행을 따로 확인해야 적용하는 행인데(분석 needConfirm — 이 서버만의 비밀번호가 있는 서버를 엣지로 · 일괄 변경으로 바꾼 서버를 공통 계정으로 · 바꾼 값을 지우는 행) 확인하지 않았는가. */
const unconfirmed = (r, confirmed) => r?.needConfirm === true && !confirmed.has(r.line);
/** 확인을 받는 행이 하는 일 — 확인을 받는다고 말한 경고마다 하나(한 행에 둘일 수 있다). 화면(bmOnboardText.unconfirmedText)도 이 글을 그대로 쓴다. */
const HELD = [
  [/^os-split-edge$/, '이 서버만의 비밀번호로 접속하는 서버를 엣지로 옮기는 행'],
  [/^os-rotated-/, '이 서버만의 비밀번호 대신 공통 계정의 비밀번호로 접속하게 바꾸는 행', { toShared: true }],
  [/^os-(cred-dropped|split-moved)/, '이 서버에 저장된 비밀번호를 지우는 행'],
  [/^os-edge-rotated-/, '접속처나 담당 엣지가 바뀌어 엣지에 저장된 이 서버만의 비밀번호를 잇지 않을 수 있는 행'],
];
const whyHeld = (r) => {
  const hit = HELD.filter(([re]) => (r.warnings || []).some((w) => re.test(w.code))); const what = hit.length ? hit.map(([, x]) => x) : ['따로 확인해야 적용하는 행'];
  return { reason: `${what.join('이고 ')}입니다 — 분석 표에서 그 행을 확인한 뒤 다시 적용하세요.`, what, ...Object.assign({}, ...hit.map(([, , more]) => more)) };
};
const GAVE_REASON = '이 행이 내준 기존 등록을 쓸 행을 확인하지 않아 함께 넣지 않았습니다 — 분석 표에서 그 행을 확인한 뒤 다시 적용하세요.';
/**
 * 적용할 행을 가른다 — go(넣는 행) · held(확인을 기다리는 행) · blocked(범위 밖 항목과 겹친 행 수 — 분석은 ‘없는 것’ 꼴로 보였다. 어느 행인지는 말하지 않는다 · 감사 L-1 · 반증 F18). 라우트가 OTP 를 물을지도 이 답으로 정한다.
 *   넣지 않는 행에 기존 등록을 내준 행(plan.gaveTo)도 함께 넣지 않는다 — 그 행만 들어가면 옛 등록이 옛 이름으로 남아 같은 이름의 등록이 둘이 됐다(재현).
 */
export function pickRows(rows = [], confirmed = new Set()) {
  const all = rows.filter((r) => (r.action === 'new' || r.action === 'update') && r.plan);
  const givers = new Map(); for (const r of all) for (const l of r.plan.gaveTo || []) givers.set(l, [...(givers.get(l) || []), r.line]);
  const withGivers = (from, is) => { const s = new Set(from.filter(is).map((r) => r.line)); for (const l of s) for (const g of givers.get(l) || []) s.add(g); return s; };   // 돌면서 더한 줄도 돈다(내준 행에 내준 행까지)
  const hid = withGivers(all, (r) => r.plan.hidden); const shown = all.filter((r) => !hid.has(r.line)); const wait = withGivers(shown, (r) => unconfirmed(r, confirmed));
  return { go: shown.filter((r) => !wait.has(r.line)), held: shown.filter((r) => wait.has(r.line)), blocked: hid.size };
}

/**
 * 적용 — 분석 행(new · update)만. 반환 { ok, applied:{os,idrac,tags,edge,removed,unconfirmed?}, unconfirmedRows?, snapshot, partial? }.
 * @param {object[]} rows  analyzeUpload(...).rows — 라우트가 서명 대조 뒤 넘긴다
 * @param {object} o  confirmed: Set<행 번호> — 사람이 따로 확인한 행(needConfirm). 없으면 그 행만 건너뛰고 까닭을 돌려준다
 */
export function applyOnboard(rows = [], { D, by = '', now = Date.now(), isEdge = false, fileSha = '', confirmed = new Set() } = {}) {
  const { go, held, blocked } = pickRows(rows, confirmed);
  const heldN = held.length ? { unconfirmed: held.length } : {}; const heldRows = held.length ? { unconfirmedRows: held.slice(0, 200).map((r) => ({ line: r.line, name: r.name, ...(unconfirmed(r, confirmed) ? whyHeld(r) : { reason: GAVE_REASON, gave: true }) })) } : {};
  if (!go.length) return { ok: true, applied: { os: 0, idrac: 0, tags: 0, edge: 0, removed: 0, blocked, ...heldN }, ...heldRows, nothing: true };
  // 정책 잠금 · 등록부 못 읽음 → 쓰지 않는다
  const pol = D.VAULT.loadSecretsPolicy();
  if (pol && (pol.locked || (pol.mode !== 'plain' && pol.mode !== 'encrypted'))) return { ok: false, code: 'SECRETS_POLICY_UNAVAILABLE', status: 503, reason: '자격증명 저장 방식(secrets-policy.json)을 읽지 못해 적용하지 않았습니다 — 평문으로 저장하지 않기 위해서입니다.' };
  const unread = [];
  if (D.BM.registryLoadError()) unread.push('bm-storage.json');
  if (D.IDR.registryLoadError()) unread.push('idrac.json');
  if (!isEdge && D.ED.edgeDeployLoadError()) unread.push('bm-onboard-edge.json');
  if (unread.length) return { ok: false, code: 'registry-unreadable', status: 503, reason: `등록부를 읽지 못해 적용하지 않았습니다(${unread.join(', ')}).` };

  const osRaw = new Map(D.BM.listBmServersRaw().map((s) => [s.id, s]));
  const idrNow = new Map(D.IDR.loadRegistry().map((x) => [String(x.id), x])); let idrKept = 0;
  const idrIdsNow = new Set(idrNow.keys());
  const newIdrId = (want) => {   // 반증 F16 · 감사 M-1: 새 항목 id 가 지금 있는 id 와 겹치면 merge 가 덮어쓴다 → 겹치지 않는 id
    if (want && !idrIdsNow.has(String(want))) { idrIdsNow.add(String(want)); return want; }
    let id; do { id = `onb_${crypto.randomBytes(5).toString('hex')}`; } while (idrIdsNow.has(id));
    idrIdsNow.add(id); return id;
  };
  const copies = new Map();   // 공통 계정 id → 이번에 비밀번호를 복사한 iDRAC 항목 id
  const osInputs = []; const osRemove = [];
  const idrIncoming = []; const idrRemove = [];
  const tagItems = []; const edgeUpserts = [];
  for (const r of go) {
    const p = r.plan;
    if (p.where === 'edge') {
      edgeUpserts.push({ agent: p.agent, row: edgeRowFromPlan({ name: p.name, vc: p.vc, tag: p.tag, idracHost: p.idrac?.host, osHost: p.os?.host, osPort: p.os?.port,
        mounts: p.os?.mounts || [], enabled: p.enabled !== false, note: p.note, cls: p.cls, apps: p.apps, role: p.role, ...p.edgeNames,
        // r3(R-N1): 묶음 행은 라우트가 소유자 등급 + OTP 를 통과시킨 뒤에만 여기 온다(plan.binds) — 그 승인을 행에 싣는다. 묶음 칸이 그대로인 행은 앞 승인을 잇는다.
        bindOk: p.binds === true || p.edgeBindKeep === true }, p.agent) });
      if (p.moveToEdge) { if (p.os?.id) osRemove.push(p.os.id); if (p.idrac?.existing && p.idrac.id) idrRemove.push(p.idrac.id); }
      continue;
    }
    if (p.os) {
      const ex = p.os.id ? osRaw.get(p.os.id) : null;
      osInputs.push({
        ...(ex ? { id: ex.id } : {}), name: p.name, ...osWriteOf(p.os, ex), mounts: p.os.mounts,
        agent: ex ? ex.agent || '' : '', dispatch: ex ? ex.dispatch : undefined,
        enabled: p.enabled === null ? (ex ? ex.enabled !== false : true) : p.enabled,
        // r3(R-N1): 등록부 choke point 는 bindApproved 가 있을 때만 묶는다 — 묶음 행(plan.binds)은 라우트가 소유자 등급 + OTP 를 통과시킨 뒤에만
        //   여기 온다(엣지 적용은 중앙이 승인한 행 bindOk 만 plan.binds 가 된다). 판정이 '묶음 아님' 이면 세우지 않는다.
        bindApproved: p.binds === true,
        vcenterId: p.vc, collectVia: isEdge ? 'edge' : p.via, ...(p.note ? { note: p.note } : {}), onboardAt: now,
      });
    }
    if (p.idrac) {
      const acc = p.idrac.accountId ? D.KS.accountById(p.idrac.accountId) : null;   // 원본(비밀 포함) — 등록부에 봉인 저장
      const id = p.idrac.existing ? p.idrac.id : newIdrId(p.idrac.id);
      if (acc) copies.set(acc.id, [...(copies.get(acc.id) || []), id]);
      // 일괄 변경으로 바꾼 값은 덮지 않는다(분석의 idrac-rotated-kept 와 같은 판정). 주소도 저장된 표기를 쓴다 — 같은 장비의 다른 표기(기본 포트를 적은 꼴)를 넣으면 접속처가 바뀐 것으로 읽혀 비밀번호가 버려진다
      const ex = p.idrac.existing ? idrNow.get(String(id)) : null; const kept = !!acc && !!ex && typeof D.IDR.keepsRotatedPassword === 'function' && D.IDR.keepsRotatedPassword(ex, { host: p.idrac.host, username: acc.username });
      if (kept) idrKept += 1;
      idrIncoming.push({
        id, name: p.name, host: kept ? ex.host : p.idrac.host, vcenterId: p.vc,
        ...(p.tag ? { serviceTag: p.tag } : {}),   // 빈 칸은 싣지 않는다 — 등록부가 저장된 태그를 이어받는다(등록부 CSV 와 같은 규칙). 예전에는 태그를 적지 않은 행이 말없이 지웠고, 다음 파일은 그 서버를 태그로 찾지 못했다(재현)
        ...(acc && !kept ? { username: acc.username, password: acc.password } : {}),
        ...(p.enabled === null ? {} : { enabled: p.enabled }),
      });
    }
    // 2차 재확인 G1: 분류(class)는 서비스 태그 키 그대로(전 법인 설정 — 전체 범위만) · 용도 · 역할은 분석이 정한 저장 키(purposeKey — 상세 화면과 같은 규칙).
    if (p.tag && p.cls) tagItems.push({ key: p.tag, tag: p.cls });
    if (p.tag && (p.apps.length || p.role)) {
      tagItems.push({ key: p.purposeKey || p.tag, purpose: { apps: p.apps, role: p.role } });
      if (p.purposeClearPair) tagItems.push({ key: p.purposeClearPair, purposeClear: true });
    }
  }
  const snapshot = snapshotRegistries({ by, now, fileSha });
  const applied = { os: 0, idrac: 0, tags: 0, edge: 0, removed: 0, blocked, ...heldN };
  const fail = (step, reason, code = 'write-failed') => ({ ok: false, code, status: 500, partial: true, step, reason, applied, snapshot });
  try {
    // 반증 F6: 중앙 → 엣지 이동은 **엣지 배포 목록을 먼저** 쓴다 — 실패하면 중앙 항목을 하나도 지우지 않는다(어디에도 없는 서버를 만들지 않는다).
    //   둘 사이에 멈추면 '두 곳에 있음'(엣지가 아직 인출 전 — 다음 적용이 정리) 쪽이 안전하다.
    if (edgeUpserts.length) {
      const r = D.ED.applyEdgeChanges({ upserts: edgeUpserts }, { by, now });
      if (!r.ok) return fail('edge', r.reason);
      applied.edge = edgeUpserts.length;
    }
    if (osInputs.length || osRemove.length) {
      const r = D.BM.applyBmServerBatch(osInputs, { now, removeIds: osRemove });
      if (!r.ok) return fail('os', r.reason, r.code || 'os-failed');
      applied.os = r.results.length; applied.removed += (r.removed || []).length;
      const lost = r.results.filter((x) => (x.droppedSecrets || []).some((k) => k === 'password' || k === 'split')).length; if (lost) applied.osDropped = lost;   // 접속처가 바뀌어 저장된 비밀번호를 지운 대수(엣지로 옮긴 서버는 removed 가 센다)
    }
    if (idrIncoming.length) {
      const r = D.IDR.importServers(idrIncoming, 'merge');
      if (!r.ok) return fail('idrac', r.reason);
      applied.idrac = r.added + r.updated;
      if (r.skipped?.length) applied.idracSkipped = r.skipped.length;
      if (idrKept) applied.idracKept = idrKept;   // 일괄 변경으로 바꾼 비밀번호를 그대로 둔 대수
      Object.assign(applied, lostIdracPasswords(idrIncoming, idrNow, D.IDR.loadRegistry()));
      // 반증 F15 · 감사 L-8: 비밀번호 사본을 둔 항목을 공통 계정 사용처로 남긴다(삭제 · 비밀번호 변경 때 '다시 적용할 대상' 이 보이게).
      for (const [accId, ids] of copies) { try { D.KS.noteAccountCopies(accId, ids, { now }); } catch { /* 사용처 기록 실패는 적용을 되돌리지 않는다 */ } }
    }
    if (idrRemove.length) {   // 감사 L-6: 한 번 쓰기
      const r = typeof D.IDR.removeServersBatch === 'function' ? D.IDR.removeServersBatch(idrRemove) : { ok: false, reason: 'removeServersBatch 없음' };
      if (!r.ok) return fail('idrac-remove', r.reason);
      applied.removed += (r.removed || []).length;
    }
    if (tagItems.length) {
      const r = D.FT.setFleetTagsBatch(tagItems, { by, knownApps: [...D.PROF.APP_IDS], knownRoles: [...D.CAT.ROLES] });
      if (!r.ok) return fail('tags', r.reason);
      applied.tags = tagItems.length;
    }
  } catch (e) {
    if (e?.code === 'SECRETS_POLICY_UNAVAILABLE') return fail('seal', e.message, 'SECRETS_POLICY_UNAVAILABLE');
    return fail('write', String(e?.message || e).slice(0, 200));
  }
  return { ok: true, applied, ...heldRows, snapshot };
}

