/**
 * assetmail/service.js — 인프라 자산 주간 메일의 설정 · 상태 · 예약 틱 · 발송(파일 · 타이머 · SMTP 가 있는 쪽). 규칙은 rules.js(순수),
 * 엑셀은 build.js, 본문은 mailHtml.js.
 *
 * ── 지키는 것(스토리지 사용량 메일 storage/usageMail.js · 아이실론 종합 메일과 같은 틀) ─────────────────────────────
 *  · **중앙만 보낸다** — 엣지는 틱을 돌지 않는다(메일 주소를 엣지에 퍼뜨리지 않는다).
 *  · 회차는 한 번만 — 처리한 회차(lastSlot)를 **만들기 전에** 상태 파일에 남긴다(보내는 중 재시작해도 두 번 보내지 않는다 —
 *    대신 그 회차는 일부만 보냈을 수 있다. 기록에 '중단' 으로 남는다). 놓친 회차는 몰아서 보내지 않는다(놓침으로 기록).
 *  · 설정 파일(asset-mail.json)을 못 읽으면 저장을 거절하고(409) 정기 발송도 하지 않는다 — 손상본 위에 기본값을 덮어 담당자 목록이
 *    조용히 사라지지 않게(손상본은 `.corrupt.<시각>` 로 보존).
 *  · 기록(상태 파일 · 화면)에는 주소를 남기지 않는다 — 개수만. 주소는 설정 조회(관리자 · 전체 범위)에만 있다.
 *  · 한 회차는 메일이 많다(법인 × 판본 × 조각 + 요약). 공용 메일의 시간당 한도(mail/settings rateLimitPerHour)를 넘으면 공용 서비스가
 *    건너뛰므로, 보내기 전에 한도 여유를 보고 **기다렸다 보낸다**(RATE_RESERVE 통은 알림 몫으로 남긴다 · 최대 RATE_WAIT_MAX_MS). 그래도 자리가
 *    안 나면 그 메일은 'rate-limit' 으로 기록한다(조용히 버리지 않는다).
 *  · 회차 하나는 한 번에 하나(_running) — 예약 틱 · '지금 보내기' 가 겹치면 뒤의 것은 '이미 진행 중' 으로 돌려준다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { store } from '../store.js';
import { atomicWriteFileSync, preserveCorrupt, safeLoadText } from '../util/atomicWrite.js';
import { registerStateFile } from '../util/stateFiles.js';
import { zipManyAsync } from '../util/zip.js';
import { fileStamp } from '../util/dayKey.js';
import { sendPortalMail, mailStatus } from '../mail/service.js';
import { load as loadMailCfg } from '../mail/settings.js';
import { planDigestTick, nextDigestSlots, slotLabel } from '../isidu/digestRules.js';
import { settingsOf, normalizeSettings, planDeliveries, plannedMailCount, packParts, zipNameOf, scheduleOf, corpsOf, MAIL_KIND, HISTORY_MAX, PART_MAX_BYTES, EDITIONS } from './rules.js';
import { corpContext, buildCorpFiles, noteText } from './build.js';
import { renderCorpMail, renderSummaryMail } from './mailHtml.js';

registerStateFile('asset-mail-state.json');
const FILE = () => path.join(config.configDir, 'asset-mail.json');               // ⚠ 리터럴 형태 유지 — scripts/config-doc.mjs 가 이 모양으로 찾는다
const STATE_FILE = () => path.join(config.configDir, 'asset-mail-state.json');   // ⚠ 리터럴 형태 유지
const BOOT_AT = Date.now();
export const TICK_MS = 30_000;
export const RATE_RESERVE = 10;
export const RATE_WAIT_MAX_MS = 75 * 60_000;
const RATE_POLL_MS = 30_000;
const ZIP_MIME = 'application/zip';

const isEdge = () => !!(config.agent?.centralUrl && config.agent?.centralToken);
const errText = (e) => noteText(e);
const MISSED_TEXT = {
  down: '포탈이 꺼져 있던 동안의 회차라 보내지 않았습니다(몰아서 보내지 않습니다).',
  late: '정한 시각보다 30분 넘게 늦게 확인해 보내지 않았습니다(몰아서 보내지 않습니다).',
  clock: '서버 시계가 뒤로 가 처리 기록을 지금으로 다시 잡았습니다.',
};

/* ── 설정 ───────────────────────────────────────────────────────────── */
let _cfg = null;
let _loadErr = null;
export function loadAssetMailSettings() {
  if (_cfg) return _cfg;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('형식 오류');
    _cfg = settingsOf(raw); _loadErr = null;
  } catch (e) {
    if (e?.code === 'ENOENT') { _cfg = settingsOf(null); _loadErr = null; return _cfg; }
    // 반증 F12: 손상(형식 오류)만 손상본으로 옮기고 굳힌다. 읽기 오류(EACCES · EIO …)는 멀쩡한 파일일 수 있어 옮기지 않고,
    //   기억하지 않아 다음 조회에 다시 읽는다 — 그동안 저장 · 발송은 409 · 건너뜀(빈 담당자로 덮어쓰지 않는다).
    const corrupt = e instanceof SyntaxError || e?.message === '형식 오류';
    if (corrupt) preserveCorrupt(FILE(), e?.message);
    _loadErr = { at: Date.now(), reason: safeLoadText(e) || '사유 미상', transient: !corrupt };
    console.warn(`[asset-mail] 설정 파일을 읽지 못했습니다(${corrupt ? '손상본 보존 — ' : '읽기 오류 — 다시 시도 · '}저장 · 정기 발송 중지): ${_loadErr.reason}`);
    if (!corrupt) return settingsOf(null);
    _cfg = settingsOf(null);
  }
  return _cfg;
}
export const assetMailLoadError = () => { if (_loadErr?.transient) { _loadErr = null; _cfg = null; } loadAssetMailSettings(); return _loadErr; };

/** 지금 있는 법인(DataCenter 마다 + DataCenter 지정 없는 vCenter 마다 — rules.corpsOf). 등록부를 못 읽으면 vCenter 마다 하나(빠뜨리지 않는다). */
export async function corpListAsync(snap = store.get()) {
  let dcs = []; let assign = {};
  try { const D = await import('../datacenter/store.js'); dcs = D.listDatacenters() || []; assign = D.getDatacenterAssign() || {}; } catch { dcs = []; assign = {}; }
  return { corps: corpsOf(snap?.vcenters || [], dcs, assign), assign };
}
let _dcMod = null;
import('../datacenter/store.js').then((m) => { _dcMod = m; }).catch(() => {});
/** 동기판(라우트 · 상태) — 모듈이 아직 안 올라왔으면 DataCenter 없이(vCenter 마다). */
export function corpList(snap = store.get()) {
  let dcs = []; let assign = {};
  try { if (_dcMod) { dcs = _dcMod.listDatacenters() || []; assign = _dcMod.getDatacenterAssign() || {}; } } catch { dcs = []; assign = {}; }
  return corpsOf(snap?.vcenters || [], dcs, assign);
}

/** 저장(관리자). @returns {{ok:true, settings}|{ok:false, status, error, field?}} */
export function saveAssetMailSettings(input, now = Date.now()) {
  loadAssetMailSettings();
  if (_loadErr) return { ok: false, status: 409, error: '설정 파일을 읽지 못해 저장하지 않았습니다 — 손상본(asset-mail.json.corrupt.*)을 확인하세요.' };
  const r = normalizeSettings(input, _cfg, now, { knownCorpIds: new Set(corpList().map((c) => c.id)) });
  if (r.error) return { ok: false, status: 400, error: r.error, field: r.field };
  atomicWriteFileSync(FILE(), JSON.stringify(r.settings, null, 2), { mode: 0o600 });
  _cfg = r.settings;
  return { ok: true, settings: r.settings };
}

/* ── 상태(회차 · 기록 · 지난 발송 표식) ────────────────────────────────── */
let _state = null;
function state() {
  if (_state) return _state;
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('형식 오류');
    const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
    _state = { lastSlot: num(raw.lastSlot), lastSentAt: num(raw.lastSentAt),
      history: (Array.isArray(raw.history) ? raw.history : []).filter((h) => h && typeof h === 'object').slice(0, HISTORY_MAX),
      marks: raw.marks && typeof raw.marks === 'object' && !Array.isArray(raw.marks) ? raw.marks : {},
      counts: raw.counts && typeof raw.counts === 'object' && !Array.isArray(raw.counts) ? raw.counts : {} };
  } catch (e) {
    if (e?.code !== 'ENOENT') { preserveCorrupt(STATE_FILE(), e?.message); console.warn(`[asset-mail] 상태 파일을 읽지 못해 새로 시작합니다: ${safeLoadText(e) || '사유 미상'}`); }
    _state = { lastSlot: null, lastSentAt: null, history: [], marks: {}, counts: {} };
  }
  return _state;
}
function saveState() {
  try { atomicWriteFileSync(STATE_FILE(), JSON.stringify(state()), { mode: 0o600 }); }
  catch (e) { console.warn(`[asset-mail] 상태 파일을 저장하지 못했습니다(메모리로 계속 — 재시작하면 같은 회차를 한 번 더 볼 수 있습니다): ${e.message}`); }
}
function record(entry) {
  const st = state();
  const e = { at: Date.now(), ...entry };
  if (e.reason) e.reason = String(e.reason).slice(0, 400);
  st.history.unshift(e);
  st.history.length = Math.min(st.history.length, HISTORY_MAX);
  saveState();
  return e;
}

/* ── 한도를 지키며 보내기 ──────────────────────────────────────────── */
const defaultSleep = (ms, signal) => new Promise((r) => {
  const t = setTimeout(done, ms); t.unref?.();
  function done() { clearTimeout(t); signal?.removeEventListener?.('abort', done); r(); }
  signal?.addEventListener?.('abort', done, { once: true });
});
let _sleep = defaultSleep;
/** 시간당 한도에 자리가 날 때까지 기다린다. 자리가 나면 true, 시한을 넘기면 false. 한도 0(제한 없음)이면 바로 true. */
export async function waitForMailSlot({ manual = false, maxMs = RATE_WAIT_MAX_MS, now = () => Date.now(), status = mailStatus, signal = null } = {}) {
  const start = now();
  for (;;) {
    let st = null;
    try { st = status(); } catch { return true; }
    const lim = Number(st?.rateLimitPerHour);
    if (!Number.isFinite(lim) || lim <= 0) return true;
    const reserve = manual ? 0 : Math.min(RATE_RESERVE, Math.floor(lim / 3));
    if ((Number(st.attemptsLastHour) || 0) < lim - reserve) { if (_run) _run.waiting = null; return true; }
    if (signal?.aborted || now() - start >= maxMs) { if (_run) _run.waiting = null; return false; }
    if (_run) _run.waiting = { since: start, limit: lim };
    await _sleep(RATE_POLL_MS, signal);
  }
}

/* ── 한 회차 ───────────────────────────────────────────────────────── */
let _run = null;          // 진행 중인 회차(화면 진행 표시)
let _dl = false;          // 내려받기(압축 파일 만들기) 중 — 회차와 겹치지 않게(반증 F10)
let _lastRun = null;      // 마지막으로 끝난 회차 요약
let _timer = null;
let _lastTick = null;
let _lastError = null;
let _abort = null;

const adminTo = () => { try { return loadMailCfg().defaultTo || []; } catch { return []; } };
/** 첫 수집 전(기동 직후 빈 스냅샷 · 골격)인가 — store.beforeFirstCollection 이 없으면 initial 표지로. */
const firstCollectionPending = () => { try { return typeof store.beforeFirstCollection === 'function' ? store.beforeFirstCollection() : store.get()?.initial === true; } catch { return false; } };

/**
 * 법인 하나의 압축 파일 조각(판본 하나).
 * @returns {Promise<{ parts: Array<{ name:string, buffer:Buffer, keys:string[] }>, oversize:string[], files:object[] }>}
 */
export async function packCorp(corp, edition, files, { ymd, limit = PART_MAX_BYTES } = {}) {
  const made = files.filter((f) => f.buffer);
  const kOf = (f) => f.fileKey || f.key;
  const { parts, oversize } = packParts(made.map((f) => ({ key: kOf(f), name: f.name, bytes: f.buffer.length })), limit);
  const byKey = new Map(made.map((f) => [kOf(f), f]));
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const keys = parts[i];
    const buffer = await zipManyAsync(keys.map((k) => ({ name: byKey.get(k).name, data: byKey.get(k).buffer })));
    out.push({ name: zipNameOf(corp, ymd, { edition, part: i + 1, parts: parts.length }), buffer, keys });
  }
  const fileList = files.map((f) => (oversize.includes(kOf(f)) ? { ...f, state: 'oversize', note: `파일 하나가 메일 첨부 상한(${Math.round(limit / 1048576)}MB)보다 큽니다(${(f.buffer.length / 1048576).toFixed(1)}MB) — 포탈 화면에서 내려받으십시오.` } : f));
  return { parts: out, oversize, files: fileList };
}

/** 회차 공유 기억(스캔 목록 · 함대 인벤토리 · 전력 합계 — 법인마다 다시 읽지 않는다 · 반증 F6). */
function sharedMemo() {
  const memo = new Map();
  return { once: (k, fn) => { if (!memo.has(k)) memo.set(k, Promise.resolve().then(fn)); return memo.get(k); } };
}
const dateLabelOf = (ymd) => ymd.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');

/**
 * 회차 하나 — 법인(DataCenter)마다 파일을 만들고(필요한 판본만) 보낸다. 던지지 않는다.
 * @param {{ slot:number, manual?:boolean, by?:string, corpId?:string|null, now?:number }} o corpId = 한 법인만(지금 보내기)
 */
export async function runAssetMail({ slot, manual = false, by = 'system', corpId = null, now = Date.now() } = {}) {
  if (_run || _dl) return { ok: false, state: 'busy', reason: _dl ? '압축 파일 내려받기가 진행 중입니다.' : '이미 진행 중인 회차가 있습니다.' };
  const kind = manual ? 'manual' : 'schedule';
  if (isEdge()) return { ok: false, state: 'edge', reason: '엣지는 이 메일을 보내지 않습니다(메인만 보냅니다).' };
  if (assetMailLoadError()) return { ok: false, state: 'skipped', ...record({ slot, kind, state: 'skipped', code: 'unreadable', reason: '설정 파일을 읽지 못해 보내지 않았습니다.' }) };
  if (firstCollectionPending()) return { ok: false, state: 'skipped', ...record({ slot, kind, state: 'skipped', code: 'initial', reason: '포탈이 막 시작해 첫 수집이 끝나지 않았습니다 — 빈 목록을 보내지 않았습니다.' }) };
  // 동기 구간에서 잠근다(await 전에) — 틱 · 지금 보내기 · 내려받기가 겹치지 않게.
  const ac = new AbortController(); _abort = ac;
  _run = { startedAt: Date.now(), kind, by: manual ? by : 'system', total: 0, done: 0, current: null, step: null, waiting: null, sent: 0, failed: 0 };
  let sent = 0; let failed = 0; let skippedRate = 0; let builtFailed = 0; let oversize = 0; let stopCode = null; let stopReason = '';
  const summary = [];
  try {
    const s = loadAssetMailSettings();
    const snap = store.get();
    const { corps: all, assign } = await corpListAsync(snap);
    const plan = planDeliveries(s, all, adminTo());
    const targets = corpId ? plan.corps.filter((c) => c.id === corpId) : plan.corps;
    if (!targets.length) {
      const code = all.length ? 'no-recipients' : 'no-corps';
      return { ok: false, state: 'skipped', ...record({ slot, kind, by: manual ? by : undefined, state: 'skipped', code,
        reason: code === 'no-corps' ? '법인(DataCenter · vCenter)이 없습니다.' : corpId ? '그 법인에 받는 사람이 없습니다.' : '받는 사람이 없습니다 — 담당자를 추가하거나 통합 관리자를 포함하세요.' }) };
    }
    _run.total = targets.length;
    const corpById = new Map(all.map((c) => [c.id, c]));
    const shared = sharedMemo();
    const ymd = fileStamp(now).replace(/[^0-9]/g, '').slice(0, 8);
    for (const t of targets) {
      if (ac.signal.aborted || stopCode) break;
      const corp = corpById.get(t.id);
      _run.current = t.name; _run.step = null;
      const editions = EDITIONS.filter((e) => t[e].length);
      const row = { id: t.id, name: t.name, vms: null, hosts: null, files: [], mails: 0, failed: 0 };
      summary.push(row);
      let built; let ctx;
      try {
        ctx = await corpContext(corp, { snap, now, settings: s, shared, assign });
        built = await buildCorpFiles(ctx, editions, { signal: ac.signal, prevMarks: state().marks?.[t.id] || null, prevCounts: state().counts?.[t.id] || null, onStep: (k) => { if (_run) _run.step = k; } });
      } catch (e) {
        if (ac.signal.aborted) break;
        builtFailed++; row.skipped = `파일을 만들지 못함: ${errText(e)}`;
        console.warn(`[asset-mail] ${t.name} 파일을 만들지 못했습니다: ${errText(e)}`);
        continue;
      }
      row.vms = built.kpis[editions[0]]?.vms ?? null; row.hosts = built.kpis[editions[0]]?.hosts ?? null;
      for (const ed of editions) {
        if (ac.signal.aborted || stopCode) break;
        const pk = await packCorp({ id: t.id, name: t.name }, ed, built.editions[ed], { ymd });
        if (pk.oversize.length) oversize += pk.oversize.length;
        row.files = pk.files.filter((f) => f.key !== 'readme').map((f) => ({ key: f.fileKey || f.key, state: f.state }));
        for (let i = 0; i < pk.parts.length; i++) {
          if (ac.signal.aborted || stopCode) break;
          const part = pk.parts[i];
          const body = renderCorpMail({ corpName: t.name, vcNames: ctx.vcs.map((v) => v.name || v.id), edition: ed, at: now, dateLabel: dateLabelOf(ymd), part: i + 1, parts: pk.parts.length,
            zipName: part.name, zipBytes: part.buffer.length, inZip: part.keys, files: pk.files.filter((f) => f.key !== 'readme'), kpis: built.kpis[ed], changes: built.changes,
            schedule: scheduleOf(s), manual });
          if (!(await waitForMailSlot({ manual, signal: ac.signal }))) { if (ac.signal.aborted) break; skippedRate++; row.failed++; continue; }
          const r = await sendPortalMail({ kind: MAIL_KIND, subject: body.subject, html: body.html, text: body.text, to: t[ed], by: manual ? (by || 'admin') : 'system',
            attachments: [{ filename: part.name, contentType: ZIP_MIME, content: part.buffer }] });
          if (r.ok) { sent++; row.mails++; }
          else {
            failed++; row.failed++;
            // 반증 F4: 인증 거부 · 메일 꺼짐이면 그 뒤 메일도 같은 결과다 — 회차를 멈춘다(수동 발송은 정지 기록을 우회하므로 메일마다 로그인해 계정이 잠길 수 있다).
            //   판정은 메일 모듈이 돌려준 authStopped 하나(사유 글자로 짐작하지 않는다 — 'auth' 가 든 다른 실패를 정지로 오인).
            if (r.authStopped) { stopCode = 'auth-stopped'; stopReason = 'SMTP 인증이 거부돼 회차를 멈췄습니다(계정 잠금 방지) — 설정 › 메일 발송에서 계정을 고치십시오.'; }
            else if (r.skipped) { stopCode = 'mail-off'; stopReason = `메일을 보내지 않는 상태라 회차를 멈췄습니다: ${String(r.reason || '').slice(0, 160)}`; }
          }
          if (_run) { _run.sent = sent; _run.failed = failed + skippedRate; }
        }
      }
      // 다음 회차 비교 기준 — 한 통이라도 나갔고 전 법인 회차일 때만 옮긴다(못 보낸 회차 · 한 법인 수동 발송이 '지난 발송' 이 되지 않게).
      if (row.mails > 0 && !corpId) { state().marks[t.id] = built.marks; state().counts[t.id] = built.counts; }
      if (_run) _run.done++;
    }
    if (!corpId && plan.summaryTo.length && !ac.signal.aborted && !stopCode) {
      const body = renderSummaryMail({ at: now, dateLabel: dateLabelOf(ymd), corps: summary, schedule: scheduleOf(s), manual });
      if (await waitForMailSlot({ manual, signal: ac.signal })) {
        const r = await sendPortalMail({ kind: MAIL_KIND, subject: body.subject, html: body.html, text: body.text, to: plan.summaryTo, by: manual ? (by || 'admin') : 'system' });
        if (r.ok) sent++; else failed++;
      } else if (!ac.signal.aborted) skippedRate++;
    }
    const aborted = ac.signal.aborted;
    const problems = failed + skippedRate + builtFailed + oversize;
    const stateText = aborted ? 'aborted' : stopCode ? (sent ? 'partial' : 'failed') : sent && !problems ? 'sent' : sent ? 'partial' : 'failed';
    if (sent) state().lastSentAt = Date.now();
    const reason = [aborted ? '관리자가 멈췄습니다' : '', stopReason, skippedRate ? `시간당 메일 한도로 ${skippedRate}통을 보내지 못함` : '', builtFailed ? `${builtFailed}개 법인의 파일을 만들지 못함` : '',
      oversize ? `첨부 상한보다 큰 파일 ${oversize}개를 뺌(포탈에서 내려받기)` : '', failed && !stopCode ? `${failed}통 실패(메일 기록 참고)` : ''].filter(Boolean).join(' · ');
    const code = stopCode || (skippedRate ? 'rate-limit' : builtFailed ? 'build-failed' : oversize ? 'oversize' : undefined);
    const entry = record({ slot, kind, by: manual ? by : undefined, state: stateText, corps: targets.length, mails: sent, failed: failed + skippedRate,
      ...(code ? { code } : {}), reason,
      perCorp: summary.map((c) => ({ name: c.name, mails: c.mails, failed: c.failed, bad: c.files.filter((f) => ['unread', 'partial', 'oversize'].includes(f.state)).length, ...(c.skipped ? { skipped: c.skipped } : {}) })).slice(0, 60) });
    _lastRun = { ...entry, plannedMails: plannedMailCount(plan) };
    return { ok: sent > 0 && !stopCode, state: stateText, ...entry };
  } catch (e) {
    _lastError = { at: Date.now(), message: errText(e) };
    console.warn(`[asset-mail] 회차 실패: ${errText(e)}`);
    return { ok: false, state: 'failed', ...record({ slot, kind, state: 'failed', reason: `회차 실패: ${errText(e)}`, mails: sent }) };
  } finally { saveState(); _run = null; _abort = null; }
}

/** 진행 중인 회차 멈추기(관리자). 이미 보낸 메일은 되돌릴 수 없다. */
export function abortAssetMail() { if (!_abort) return false; _abort.abort(); return true; }

/** 지금 보내기(사람이 누름) — 회차 기록(lastSlot)은 건드리지 않는다. 오래 걸리므로 기다리지 않고 시작만 한다. */
export function startAssetMailNow(by = 'admin', { corpId = null, now = Date.now() } = {}) {
  if (_run || _dl) return { ok: false, state: 'busy', reason: _dl ? '압축 파일 내려받기가 진행 중입니다.' : '이미 진행 중인 회차가 있습니다.' };
  const p = runAssetMail({ slot: now, manual: true, by, corpId, now });
  p.catch(() => {});
  return { ok: true, state: 'started' };
}

/**
 * 한 법인 · 한 판본의 압축 파일 하나(내려받기 — 첨부 상한 없이 파일 전부). 보내지 않는다. 회차와 겹치지 않는다(반증 F10).
 * @returns {Promise<{ok:true, name:string, buffer:Buffer, files:object[]}|{ok:false, status:number, error:string}>}
 */
export async function buildCorpZip(corpId, edition, { now = Date.now(), signal = null } = {}) {
  if (_run || _dl) return { ok: false, status: 409, error: _run ? '메일 회차가 진행 중입니다 — 끝난 뒤에 받으십시오.' : '다른 내려받기가 진행 중입니다.' };
  if (firstCollectionPending()) return { ok: false, status: 409, error: '포탈이 막 시작해 첫 수집이 끝나지 않았습니다 — 잠시 뒤에 받으십시오.' };
  _dl = true;
  try {
    const snap = store.get();
    const { corps, assign } = await corpListAsync(snap);
    const corp = corps.find((c) => c.id === String(corpId));
    if (!corp) return { ok: false, status: 404, error: '법인을 찾을 수 없습니다.' };
    const s = loadAssetMailSettings();
    const ctx = await corpContext(corp, { snap, now, settings: s, assign });
    const built = await buildCorpFiles(ctx, [edition], { signal, prevMarks: state().marks?.[corp.id] || null, prevCounts: state().counts?.[corp.id] || null });
    const files = built.editions[edition];
    const made = files.filter((f) => f.buffer);
    const buffer = await zipManyAsync(made.map((f) => ({ name: f.name, data: f.buffer })));
    const ymd = fileStamp(now).replace(/[^0-9]/g, '').slice(0, 8);
    return { ok: true, name: zipNameOf(corp, ymd, { edition }), buffer, files: files.map(({ buffer: b, ...f }) => ({ ...f, bytes: b ? b.length : null })) };
  } finally { _dl = false; }
}

/* ── 예약 틱 ───────────────────────────────────────────────────────── */
let _ticking = false;
export async function assetMailTick(now = Date.now()) {
  if (isEdge()) return { action: 'edge' };
  if (_ticking || _run || _dl) return { action: 'busy' };
  _ticking = true;
  try {
    if (assetMailLoadError()) return { action: 'unreadable' };
    const s = loadAssetMailSettings();
    const st = state();
    const plan = planDigestTick({ digest: scheduleOf(s), state: st, now, bootAt: BOOT_AT });
    _lastTick = { at: now, action: plan.action };
    if (plan.action === 'rebase') { st.lastSlot = plan.lastSlot; saveState(); console.warn(`[asset-mail] ${MISSED_TEXT.clock}`); return plan; }
    if (plan.action === 'missed') {
      st.lastSlot = plan.slot;
      record({ slot: plan.slot, kind: 'schedule', state: 'missed', code: plan.reason, count: plan.count,
        reason: `${MISSED_TEXT[plan.reason] || '보내지 않았습니다.'}${plan.count > 1 ? ` (놓친 회차 ${plan.count}번 — 마지막 ${slotLabel(plan.slot)})` : ''}` });
      return plan;
    }
    if (plan.action === 'send') {
      // 기동 직후(첫 수집 전 빈 스냅샷)면 회차를 쓰지 않고 기다린다 — 빈 목록을 '자산 0' 으로 보내지 않는다. 회차 유예(30분) 안에 첫 수집이 끝나면 그때 보낸다.
      if (firstCollectionPending()) { _lastTick = { at: now, action: 'wait-initial' }; return { action: 'wait-initial', slot: plan.slot }; }
      st.lastSlot = plan.slot; saveState();   // 만들기 전에 남긴다 — 도중 재시작해도 같은 회차를 두 번 보내지 않는다
      const result = await runAssetMail({ slot: plan.slot, now });
      if (!result.ok) console.warn(`[asset-mail] 회차(${slotLabel(plan.slot)})를 보내지 못했습니다: ${result.reason || result.state}`);
      return { ...plan, result };
    }
    return plan;
  } catch (e) {
    _lastError = { at: Date.now(), message: errText(e) };
    console.warn(`[asset-mail] 틱 실패: ${errText(e)}`);
    return { action: 'error', error: _lastError.message };
  } finally { _ticking = false; }
}

/** 화면용 상태(주소 없음 — 개수만). */
export function assetMailStatus(now = Date.now()) {
  const s = loadAssetMailSettings();
  const st = state();
  const corps = corpList();
  const plan = planDeliveries(s, corps, adminTo());
  const reachable = corps.filter((c) => c.vcIds.length > 0).length;
  let mail = null;
  try { const m = mailStatus(); mail = { enabled: m.enabled, configured: m.configured, rateLimitPerHour: m.rateLimitPerHour, attemptsLastHour: m.attemptsLastHour, authStopped: !!m.authStopped }; } catch { mail = null; }
  return {
    enabled: s.enabled, next: nextDigestSlots(scheduleOf(s), now, 3), lastSlot: st.lastSlot, lastSentAt: st.lastSentAt,
    history: st.history.map((h) => ({ ...h })), running: _run ? { ...(_run) } : null, lastRun: _lastRun, lastTick: _lastTick, lastError: _lastError, edge: isEdge(),
    loadError: _loadErr ? { at: _loadErr.at } : null,
    downloading: _dl,
    plan: { corps: plan.corps.length, corpsTotal: corps.length, corpsWithVc: reachable, summaryTo: plan.summaryTo.length, mails: plannedMailCount(plan), unknownCorpContacts: plan.unknownCorpContacts,
      disabled: plan.disabled, blockedDomain: plan.blockedDomain, corpsWithoutOwn: plan.corpsWithoutOwn.length,
      perCorp: plan.corps.map((c) => ({ id: c.id, admin: c.admin.length, normal: c.normal.length })) },
    mail,
  };
}

export function startAssetMail() {
  if (_timer || isEdge()) return;
  _timer = setInterval(() => { assetMailTick().catch(() => {}); }, TICK_MS);
  _timer.unref?.();
}

export function _resetForTest() { _cfg = null; _loadErr = null; _state = null; _run = null; _dl = false; _lastRun = null; _lastTick = null; _lastError = null; _ticking = false; if (_timer) { clearInterval(_timer); _timer = null; } }
export function _setSleepForTest(fn) { _sleep = fn || defaultSleep; }
export const _bootAtForTest = () => BOOT_AT;
