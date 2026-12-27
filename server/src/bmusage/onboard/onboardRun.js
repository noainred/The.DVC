/**
 * bmusage/onboard/onboardRun.js — 서버 등록(온보딩) 분석 → 적용(7b단계 · 설계 PROFILES §18 '연결 시험 → 적용 → 엣지 배포').
 *
 *  · 분석 문맥(buildOnboardCtx)은 **지금 원천**(스냅샷 법인 · 두 등록부 · 키 · 공통 계정 · 엣지 매핑 · RTT)으로 만든다. 공통 계정은 **보이는 모양**(비밀 없음)만 넘긴다.
 *  · 적용(applyOnboard)은 클라이언트가 본 분석을 믿지 않는다 — 라우트가 같은 파일을 **다시 분석**하고 서명(analysisSig)이 같을 때만 부른다.
 *  · 직렬 큐(serialOnboard) — 동시에 두 적용이 같은 등록부를 읽기-수정-쓰기 하지 않게(한 번에 하나 · 순서대로).
 *  · 쓰기 전에 **직전 등록부 스냅샷 1벌**(CONFIG_DIR/onboard-prev/ — 0700 폴더 · 0600 파일 · 원본 바이트 그대로 = 봉인 그대로)을 남긴다.
 *  · 파일마다 원자적 한 번 쓰기(OS 등록부 · iDRAC 등록부 · 분류 태그 · 엣지 배포 목록). 등록부를 못 읽었거나 자격증명 정책이 잠겼으면 **아무것도 쓰지 않는다**.
 *    파일 사이 원자성은 없다 — 중간 실패면 무엇을 썼는지(`applied`)와 스냅샷 위치를 돌려준다(조용히 반쪽을 숨기지 않는다).
 *  · iDRAC 공통 계정은 적용 때 그 항목에 **계정 · 비밀번호를 복사**한다(iDRAC 등록부는 참조 칸이 없다 — 공통 계정 비밀번호를 바꾸면 다시 적용해야 한다: 정직 기록).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { analyzeOnboardRows, analysisSig, osWriteOf } from './importAnalyze.js';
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
  const [BM, IDR, KS, MNT, PROF, CAT, FT, ED, VAULT, HOLD] = await Promise.all([
    import('../../bmstor/registry.js'), import('../../idrac/registry.js'), import('./keyStore.js'), import('../../bmstor/collect.js'),
    import('../profiles/index.js'), import('../tuning/catalog.js'), import('../../insights/fleetTags.js'), import('./edgeDeploy.js'),
    import('../../security/secretVault.js'), import('./moveHold.js'),
  ]);
  return { BM, IDR, KS, MNT, PROF, CAT, FT, ED, VAULT, HOLD };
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
export function buildOnboardCtx({ D, corps = [], canView, canWrite, fullScope = false, isEdge = false, myCorps = [], edgeOf = null, rttOf = null, ownerTier = false, tagTarget = null, fleetHas = null, canUpdateExisting = null }) {
  const unread = [];
  if (D.BM.registryLoadError()) unread.push('bm-storage.json');
  if (D.IDR.registryLoadError()) unread.push('idrac.json');
  if (D.KS.keyStoreLoadError()) unread.push('ssh-keys.json');
  if (!isEdge && D.ED.edgeDeployLoadError()) unread.push('bm-onboard-edge.json');
  const pubAcc = (a) => (a ? { id: a.id, name: a.name, kind: a.kind, corp: a.corp, username: a.username, keyRef: a.keyRef, hasPassword: !!a.password } : null);
  const accs = D.KS.listAccountsRaw();
  const copyName = new Map();
  for (const a of accs) if (a.kind === 'idrac') for (const id of a.copies || []) copyName.set(String(id), a.name);
  const others = isEdge ? new Set() : D.IDR.idsOfOtherServer(D.HOLD.heldEntries('idrac'));   // 73회차: 보관 중인 서버와 id 만 같은 다른 서버 — 그 id 의 사본 기록은 이 서버 것이 아니다(refs.js copiesOf 와 같은 기준)
  // 69회차 R69S-1: 등록부를 한 번 읽어 화면 · 분석용(비밀 없이)과 입력 판정용(저장 항목 그대로 — 결과는 사유 · 꼴 · 버림 표시뿐)을 같은 사본에서 만든다.
  const idrRaw = D.IDR.loadRegistry();
  const idrSavedById = new Map(idrRaw.map((x) => [String(x.id), x]));
  const ctx = {
    corps, canView, canWrite, fullScope, isEdge, myCorps, edgeOf, rttOf, ownerTier, tagTarget, fleetHas, canUpdateExisting,
    accountNameById: (id) => accs.find((a) => a.id === id)?.name || '',
    accountById: (id) => pubAcc(accs.find((a) => a.id === id)),   // 이 행이 적지 않았는데 이어지는 공통 계정(법인 · 비밀번호 유무 — 비밀 없음)
    /** 지금 분류 · 용도 · 역할(일괄 저장과 같은 자리). */
    tagsNow: ({ tag, key, pair }) => ({ cls: D.FT.loadFleetTags()[String(tag).toLowerCase()], ...D.FT.fleetPurposeNow(key, pair) }),
    keyNameById: (id) => (id ? D.KS.keyById(id)?.name || '' : ''),
    idracCopyName: (id) => copyName.get(String(id)) || '',
    /** 저장된 iDRAC 항목의 사본 상태('fresh' · 'stale' · 'own' — keyStore.idracCopyStateOf). 값은 내보내지 않는다. 소유자 등급 행에만 묻는다(importAnalyze). */
    idracCopyState: (id, accId) => {
      const x = idrSavedById.get(String(id)); const acc = accs.find((a) => a.id === accId);
      return x && acc ? D.KS.idracCopyStateOf(acc, x, copyName.get(String(id)) === acc.name && !others.has(String(id))) : 'stale';
    },
    edgePending: isEdge ? [] : (typeof D.ED.allPendingRemovals === 'function' ? D.ED.allPendingRemovals() : []),
    // 반증 F12: 등록부 세대(파일 mtime · 크기) — 분석과 적용 사이에 다른 쓰기가 끼면 서명이 달라져 409.
    regGen: regGenOf(['bm-storage.json', 'idrac.json', 'ssh-keys.json', 'bm-onboard-edge.json', 'fleet-tags.json']),
    idracRegistry: idrRaw.map(({ password, ...rest }) => { void password; return rest; }),   // 비밀 없이
    osRegistry: D.BM.listBmServers(), osCap: D.BM.MAX_BM_SERVERS,
    edgeRows: isEdge ? [] : D.ED.allEdgeRows(),
    edgeHeld: isEdge ? [] : D.HOLD.heldAddrs(),   // 옮기는 중인 중앙 항목(보관)의 이름 · 법인 · 태그 · 주소 — 다른 이름으로 같은 서버를 올리는지 본다
    accountByName: (kind, name) => pubAcc(D.KS.accountByName(kind, name)),
    // 4회차 점검 D1: 키 폴더(법인 · 서버) · 허용 기능도 넘긴다(비밀 없음) — 분석이 접속 때와 같은 판정(placement.keyPlacementIssue)을 쓰기 전에 건다.
    keyByName: (name) => keyShape(D.KS.keyByName(name)),
    /** 쓰기 뒤 효력 키(서버 키 → 공통 계정 기본 키 · 비밀번호 고정이면 없음) — 참조 id 토큰(bindRule)으로. */
    effectiveKeyOf: (refs) => effectiveKeyOf(refs, { keyById: D.KS.keyById, accountById: D.KS.accountById }),
    osIssue: D.BM.bmServerInputIssue,
    // 69회차 R69S-1(메인 재현 · 68회차 R68W-2 가 만든 것): 분석이 넘기는 기존 항목은 비밀 없는 사본이라, 저장과 같은 판정이 '버릴 비밀번호가 있는가' 를 보지 못했다
    //   (예전에는 공용 판정이 빈 값도 '버렸다' 고 해 주소만 옮기면 늘 'idrac-cred-dropped' — 비밀번호 없는 항목에도). 판정에는 같은 id 의 저장 항목을 넘긴다(돌아오는 것에 비밀 없음).
    idracIssue: (body, ex) => D.IDR.idracInputIssue(body, ex ? (idrSavedById.get(String(ex.id)) || ex) : ex),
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
 * 적용 — 분석 행(new · update)만. 반환 { ok, applied:{os,idrac,tags,edge,removed}, snapshot, partial? }.
 * @param {object[]} rows  analyzeUpload(...).rows — 라우트가 서명 대조 뒤 넘긴다
 * @param {boolean} [o.snap]  직전 등록부 스냅샷을 남길지 — 한 배포를 여러 번에 나눠 쓰는 엣지는 첫 번째에만(70회차 — 되돌릴 상태가 중간 상태로 덮였다)
 */
export function applyOnboard(rows = [], { D, by = '', now = Date.now(), isEdge = false, fileSha = '', snap = true } = {}) {
  const go0 = rows.filter((r) => (r.action === 'new' || r.action === 'update') && r.plan);
  // 감사 L-1 · 반증 F18: 범위 밖 항목과 겹친 행(분석은 '없는 것' 꼴로 보였다)은 여기서 막는다 — 어느 행인지는 말하지 않고 수만.
  const go = go0.filter((r) => !r.plan.hidden);
  const blocked = go0.length - go.length;
  if (!go.length) return { ok: true, applied: { os: 0, idrac: 0, tags: 0, edge: 0, removed: 0, blocked }, nothing: true };
  // 정책 잠금 · 등록부 못 읽음 → 쓰지 않는다
  const pol = D.VAULT.loadSecretsPolicy();
  if (pol && (pol.locked || (pol.mode !== 'plain' && pol.mode !== 'encrypted'))) return { ok: false, code: 'SECRETS_POLICY_UNAVAILABLE', status: 503, reason: '자격증명 저장 방식(secrets-policy.json)을 읽지 못해 적용하지 않았습니다 — 평문으로 저장하지 않기 위해서입니다.' };
  const unread = [];
  if (D.BM.registryLoadError()) unread.push('bm-storage.json');
  if (D.IDR.registryLoadError()) unread.push('idrac.json');
  if (!isEdge && D.ED.edgeDeployLoadError()) unread.push('bm-onboard-edge.json');
  if (go.some((r) => r.plan.where === 'edge' && r.plan.moveToEdge) && D.HOLD.holdLoadError()) unread.push('bm-onboard-hold.json');   // 69회차: 보관하지 못하면 옮기지 않는다
  if (unread.length) return { ok: false, code: 'registry-unreadable', status: 503, reason: `등록부를 읽지 못해 적용하지 않았습니다(${unread.join(', ')}).` };

  const osRaw = new Map(D.BM.listBmServersRaw().map((s) => [s.id, s]));
  const idrRaw = new Map(D.IDR.loadRegistry().map((x) => [String(x.id), x]));
  const idrIdsNow = new Set(idrRaw.keys());
  const newIdrId = (want) => {   // 반증 F16 · 감사 M-1: 새 항목 id 가 지금 있는 id 와 겹치면 merge 가 덮어쓴다 → 겹치지 않는 id
    if (want && !idrIdsNow.has(String(want))) { idrIdsNow.add(String(want)); return want; }
    let id; do { id = `onb_${crypto.randomBytes(5).toString('hex')}`; } while (idrIdsNow.has(id));
    idrIdsNow.add(id); return id;
  };
  const copies = new Map();   // 공통 계정 id → 이번에 비밀번호를 복사한 iDRAC 항목 id
  const osInputs = []; const osRemove = [];
  const idrIncoming = []; const idrRemove = []; let skippedNames = [];   // iDRAC 등록부가 받지 않은 행 이름 — 엣지 적용이 거부로 적는다(edgeApply)
  const tagItems = []; const edgeUpserts = []; const edgeRemoves = []; const holds = [];
  for (const r of go) {
    const p = r.plan;
    if (p.where === 'edge') {
      edgeUpserts.push({ agent: p.agent, row: p.edgeRow });   // 분석이 만든 행 그대로(비교에 쓴 것과 같은 값 · 승인 bindOk 포함 — 새 묶음(plan.binds)은 라우트가 소유자 등급 + OTP 를 통과시킨 뒤에만 여기 온다)
      if (p.moveFromEdge) edgeRemoves.push({ agent: p.moveFromEdge, name: p.name });   // 69회차: 엣지 → 다른 엣지 — 예전에는 앞 엣지 배포에 행이 남아 두 엣지가 같은 서버를 열었다
      const os = p.os?.id ? osRaw.get(p.os.id) || null : null; const idrac = p.idrac?.existing && p.idrac.id ? idrRaw.get(String(p.idrac.id)) || null : null;
      if (os) osRemove.push(p.os.id);
      if (idrac) idrRemove.push(p.idrac.id);
      if (os || idrac) holds.push({ name: p.name, corp: p.vc, agent: p.agent, os, idrac });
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
      idrIncoming.push({
        id, name: p.name, host: p.idrac.host, ...(p.tag ? { serviceTag: p.tag } : {}), vcenterId: p.vc,   // 69회차 R69M-1: 빈 service_tag 는 저장값 그대로(예전에는 지웠다 — 랙 실장도 연결은 서비스 태그로만 잇는다)
        ...(acc ? { username: acc.username, password: acc.password, [D.IDR.CRED_COPY]: acc.id } : {}),
        ...(p.enabled === null ? {} : { enabled: p.enabled }),
      });
    }
    // 2차 재확인 G1: 분류(class)는 서비스 태그 키 그대로(전 법인 설정 — 전체 범위만) · 용도 · 역할은 분석이 정한 저장 키(purposeKey — 상세 화면과 같은 규칙).
    if (p.tag && p.cls) tagItems.push({ key: p.tag, tag: p.cls });
    if (p.tag && (p.apps.length || p.role)) {
      tagItems.push({ key: p.purposeKey || p.tag, purpose: { apps: p.apps, role: p.role }, ...(p.purposeClearPair ? { purposePair: p.purposeClearPair } : {}) });
      if (p.purposeClearPair) tagItems.push({ key: p.purposeClearPair, purposeClear: true });
    }
  }
  // 72회차 R72L-7: 상한은 **쓰기 전에** 본다(분석이 거부하지만 한 번 더) — 배포 목록을 쓴 뒤 OS 등록에서 멈추면 옮기던 서버를 두 곳이 연다
  const osAfter = osRaw.size - new Set(osRemove).size + osInputs.filter((x) => !x.id).length;
  if (osAfter > osRaw.size && osAfter > D.BM.MAX_BM_SERVERS) return { ok: false, code: 'os-full', status: 409, reason: `OS 계정 등록부는 ${D.BM.MAX_BM_SERVERS.toLocaleString('en-US')}대까지입니다 — 적용하면 ${osAfter.toLocaleString('en-US')}대가 되어 아무것도 바꾸지 않았습니다.` };
  const snapshot = snap ? snapshotRegistries({ by, now, fileSha }) : null;
  const applied = { os: 0, idrac: 0, tags: 0, edge: 0, removed: 0, blocked };
  let copyFail = null;
  const fail = (step, reason, code = 'write-failed') => ({ ok: false, code, status: 500, partial: true, step, reason, applied, snapshot });
  try {
    // 반증 F6: 중앙 → 엣지 이동은 **엣지 배포 목록을 먼저** 쓴다 — 실패하면 중앙 항목을 하나도 지우지 않는다(어디에도 없는 서버를 만들지 않는다).
    //   둘 사이에 멈추면 '두 곳에 있음'(엣지가 아직 인출 전 — 다음 적용이 정리) 쪽이 안전하다.
    //   69회차 R69W-1: 그보다 먼저 중앙 항목(비밀번호 포함)을 **보관**한다(moveHold.js) — 엣지가 거부 0건으로 반영했다고 알린 뒤에만 지운다.
    if (edgeUpserts.length) {
      const h = holds.length ? D.HOLD.addHold(holds, { by, now }) : null;
      if (h && !h.ok) return fail('hold', h.reason, h.code);
      const r = D.ED.applyEdgeChanges({ upserts: edgeUpserts, removes: edgeRemoves }, { by, now });
      if (!r.ok) { h?.undo(); return fail('edge', r.reason); }
      h?.done(D.IDR);
      applied.edge = edgeUpserts.length;
      if (h?.added) applied.held = h.added;
    }
    if (osInputs.length || osRemove.length) {
      const r = D.BM.applyBmServerBatch(osInputs, { now, removeIds: osRemove });
      if (!r.ok) return fail('os', r.reason, r.code || 'os-failed');
      applied.os = r.results.length; applied.removed += (r.removed || []).length;
      // 69회차 R69W-2: 접속처가 바뀌어 저장 비밀을 버렸고 이 행이 다른 인증을 고르지도 않은 OS 항목 수(iDRAC 쪽 idracCredDropped 와 같은 뜻 — 예전에는 화면이 '적용했습니다' 만 말했다)
      const osDropped = r.results.filter((x) => (x.droppedSecrets || []).length && !x.server.hasPassword && !x.server.keyRef && !x.server.credRef).length;
      if (osDropped) applied.osCredDropped = osDropped;
    }
    if (idrIncoming.length) {
      const r = D.IDR.importServers(idrIncoming, 'merge');
      if (!r.ok) return fail('idrac', r.reason);
      applied.idrac = r.added + r.updated;
      if (r.skipped?.length) { applied.idracSkipped = r.skipped.length; const ids = new Set(r.skipped.map((x) => String(x?.id))); skippedNames = idrIncoming.filter((x) => ids.has(String(x.id))).map((x) => x.name); }
      // 68회차 R68W-2: 접속처가 바뀌어 저장 비밀번호를 버린 항목 수 — 예전에는 버려 화면이 '적용했습니다' 만 말했다(폴러는 '비밀번호 미저장' 으로 조용히 뺀다).
      const credDropped = (r.droppedSecrets || []).filter((d) => Array.isArray(d?.keys) && d.keys.includes('password')).length;
      if (credDropped) applied.idracCredDropped = credDropped;
      // 반증 F15 · 감사 L-8: 비밀번호 사본을 둔 항목을 공통 계정 사용처로 남긴다(삭제 · 비밀번호 변경 때 '다시 적용할 대상' 이 보이게).
      //   71회차 R71L-5: 실패를 삼키면 — 적용은 '성공' 이고, 그 서버의 비밀번호를 따로 바꾼 뒤 같은 파일을 올리면 사본인 줄 몰라 공통 계정 값으로 덮었다. 나머지 단계는 마저 하고 끝에서 실패로 말한다(같은 파일을 다시 적용하면 기록된다).
      if (copies.size) { const c = D.KS.noteCopies([...copies], { now }); if (!c.ok) copyFail = c; }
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
  if (copyFail) return fail('idrac-copies', `등록은 저장했지만 공통 iDRAC 계정의 사용처 기록을 쓰지 못했습니다 — 같은 파일을 다시 적용하세요. ${copyFail.reason}`.slice(0, 400), copyFail.code);
  return { ok: true, applied, snapshot, ...(skippedNames.length ? { skippedNames } : {}) };
}

