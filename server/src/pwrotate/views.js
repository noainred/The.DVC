/**
 * pwrotate/views.js — 화면용 조회(값 없음): 로그인 정보 종합 · 대상 목록에 원장 · 회차 상태 붙이기 · 추가 대상(사람이 넣은 물리 서버) · 사람이 지정한 종류.
 * 응답에 비밀번호 · 지문을 싣지 않는다.
 */
import { ssrfBlockReason } from '../util/ssrfBlock.js';
import crypto from 'node:crypto';
import { pwDb, jparse } from './db.js';
import { SURVEY_LABEL, ESCALATION_LABEL, reasonText } from './classify.js';
import { loadTargets, KIND_LABEL } from './targets.js';
import { endpointOfRow, endpointChange, sameServer } from './endpoint.js';
import { twinView } from './ops.js';

const s = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const opError = (status, reason) => Object.assign(new Error(reason), { status, expose: true });
const HOST_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,253}[A-Za-z0-9])?$/;

/**
 * 화면이 보이는 '통로 없음' 사유 가운데 `classify.REASONS` 에 아직 없는 것(v3.116 — 대상 목록이 새로 내는 사유. 사유 표에 들어가면 그쪽이 먼저다).
 *   모르는 코드를 영문 그대로 보이지 않게 — 웹 `pwText.js REASON_EXTRA` 와 같은 표(두 벌 · 시험이 대조).
 */
export const VIEW_REASONS = Object.freeze({ 'idrac-plain-http': 'iDRAC 주소가 http:// 로 등록돼 있습니다 — 평문으로는 보내지 않습니다' });
const noChannelTextOf = (code) => { if (!code) return ''; const t = reasonText(code); return t && t !== code ? t : (VIEW_REASONS[code] || t || ''); };

/**
 * 법인 값이 등록부에 있는 vCenter id 인가 — 아니면 400(v3.116 점검 D11: 없는 법인으로 추가 대상 · AD 연결이 저장됐다).
 * 등록부를 못 읽으면 `loadTargets` 가 503 을 던진다(모르는 것을 '없는 법인' 으로 단정하지 않는다).
 */
export async function assertCorp(corp, { _vcenters = null } = {}) {
  const id = s(corp, 128);
  const vcenters = _vcenters || (await loadTargets('esxi')).vcenters;
  if (!id || !vcenters.some((v) => String(v.id) === id)) throw opError(400, '등록부에 없는 법인(vCenter)입니다 — 저장하지 않았습니다');
  return id;
}

/**
 * 법인 값 여럿이 등록부에 있는 vCenter id 인가(v3.118 — 설정의 법인별 시간대에 새로 넣는 법인). 등록부는 한 번만 읽는다. 못 읽으면 `loadTargets` 의 503.
 * 등록부를 읽는 검사라 라우트는 **OTP 확인 뒤**에 부른다(OTP 없이 '이 법인이 있는가' 를 캐묻는 통로를 만들지 않는다).
 */
export async function assertCorps(corps, { _vcenters = null } = {}) {
  const ids = [...new Set((Array.isArray(corps) ? corps : []).map((c) => s(c, 128)))];
  if (!ids.length) return;
  const vcenters = _vcenters || (await loadTargets('esxi')).vcenters;
  const known = new Set(vcenters.map((v) => String(v.id)));
  if (ids.some((id) => !id || !known.has(id))) throw opError(400, '등록부에 없는 법인(vCenter)입니다 — 저장하지 않았습니다');
}

/** 법인(vCenter) id → 표시 이름. 등록부를 못 읽어도 표는 보여 준다(이름만 id 로 남는다). */
export async function corpNames() {
  const names = new Map();
  try { const { vcenters } = await loadTargets('esxi'); for (const v of vcenters) names.set(v.id, v.name); } catch { /* 이름 없이 id 로 */ }
  return names;
}

/** 로그인 정보 종합 — 서버마다 마지막 사전 점검 결과. */
export async function surveyRows() {
  const db = await pwDb();
  const names = await corpNames();
  return db.all('SELECT * FROM survey ORDER BY corp, name').map((r) => {
    const a = jparse(r.accounts, {});
    return {
      key: r.key, ts: r.ts, corp: r.corp || '', corpName: names.get(r.corp) || r.corp || '법인 미지정', kind: r.kind || '', type: r.kind || '', name: r.name || '', ip: r.ip || '', family: r.family || '',
      login: r.login || 'unknown', account: r.account || '', escalation: r.escalation || '', escalationLabel: ESCALATION_LABEL[r.escalation] || '', cls: r.cls || 'unknown', clsLabel: SURVEY_LABEL[r.cls] || SURVEY_LABEL.unknown || '모름',
      isAdmin: r.is_admin == null ? null : r.is_admin === 1, isDc: r.is_dc == null ? null : r.is_dc === 1, builtinAdmin: r.builtin_admin || '', domain: typeof a.domain === 'boolean' ? a.domain : (a.domain || null),
      change: Array.isArray(a.change) ? a.change : [], skipped: Array.isArray(a.skipped) ? a.skipped.map((x) => ({ account: x.account, why: reasonText(x.why) || x.why })) : [],
      isLocal: a.isLocal || {}, uses: a.uses || {}, reason: r.reason || '', reasonText: reasonText(r.reason), opId: r.op_id || '',
    };
  });
}

const csvCell = (v) => { let t = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
/** 로그인 정보 종합 CSV(비밀 없음 · 수식 주입 방지). */
export function surveyCsv(rows) {
  const head = ['법인', '서버', '주소', '종류', '로그인', '로그인 계정', '분류', '승격', '관리자', '도메인 컨트롤러', '바꿀 계정', '건너뛴 계정', '사유', '점검 시각'];
  const yn = (v) => (v == null ? '모름' : v ? '예' : '아니오');
  const lines = [head.map(csvCell).join(',')];
  for (const r of rows) lines.push([r.corpName, r.name, r.ip, KIND_LABEL[r.kind] || r.kind, r.login === 'ok' ? '됨' : r.login === 'reject' ? '안 됨(거부)' : '확인 못 함', r.account, r.clsLabel, r.escalationLabel, r.family === 'windows' ? yn(r.isAdmin) : '', r.family === 'windows' ? yn(r.isDc) : '', r.change.join(' '), r.skipped.map((x) => `${x.account}(${x.why})`).join(' '), r.reasonText, new Date(r.ts).toISOString()].map(csvCell).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}

/** 대상 목록 + 원장 상태 + 진행 중인 회차 상태(화면: 대상 · VM 폴더). */
export async function targetsWithStatus(kind = 'os') {
  const { rows, vcenters } = await loadTargets(kind);
  const db = await pwDb();
  const led = new Map();
  const eps = new Map();   // key → 현재 값을 확인한 접속처들(글자) — 계정마다 다를 수 있다
  for (const l of db.all('SELECT key, account, phase, campaign, changed_at, verified_at, cur_ep FROM ledger')) {
    if (l.cur_ep) { if (!eps.has(l.key)) eps.set(l.key, new Set()); eps.get(l.key).add(l.cur_ep); }
    const cur = led.get(l.key);
    // 서버 한 대에 계정이 여럿이면 가장 주의가 필요한 단계를 보인다
    const rank = { sent: 5, check: 4, planned: 3, verified: 2, none: 1 };
    if (!cur || (rank[l.phase] || 0) > (rank[cur.phase] || 0)) led.set(l.key, { phase: l.phase, campaign: l.campaign || '', changedAt: l.changed_at ?? null, verifiedAt: l.verified_at ?? null, accounts: (cur?.accounts || 0) + 1 });
    else cur.accounts += 1;
  }
  // 사람이 지정한 종류(v3.116 D7) — 화면이 '사람 지정' 을 표시하고 풀 수 있게. 대상 수만큼 묻지 않는다(한 문장)
  const marked = new Map(db.all("SELECT key, kind FROM marks WHERE kind IN ('linux','windows')").map((m) => [m.key, m.kind]));
  const live = new Map();
  for (const t of db.all("SELECT t.key, t.op_id, t.state, t.pre_state, t.reason, t.pre_reason, o.campaign FROM op_targets t JOIN ops o ON o.id = t.op_id WHERE o.status IN ('idle','running','paused')")) {
    const st = t.state === 'pending' && t.pre_state && t.pre_state !== 'pending' ? t.pre_state : t.state;
    live.set(t.key, { opId: t.op_id, campaign: t.campaign, state: st, reason: (t.state === 'pending' ? t.pre_reason : t.reason) || '' });
  }
  // 72회차 R72S-2: 값을 확인한 접속처가 지금 서버와 다르면 '변경 · 검증됨' 이 아니다 — 화면이 그렇게 말하지 않게 표시한다(계정 하나라도 · 접속처 자체는 싣지 않는다).
  //   moved = 'addr'(주소가 바뀜) | 'device'(주소는 그대로인데 다른 장비 — 73회차 R73S-1)
  const ledOf = (r) => {
    const l = led.get(r.key); if (!l) return null;
    const here = endpointOfRow(r);
    const by = [...(eps.get(r.key) || [])].map((x) => { const ep = jparse(x, null); return r.split && ep?.u && !r.split.includes(ep.u) ? 'device' : sameServer(ep, here) ? '' : endpointChange(ep, here); }).filter(Boolean);   // 말이 갈리는 iDRAC(77회차) — 확인한 장비가 그 말들에 없으면 다른 장비다
    return by.length ? { ...l, moved: by.includes('addr') ? 'addr' : 'device' } : l;
  };
  return {
    vcenters,
    rows: rows.map((r) => ({
      key: r.key, kind: r.kind, type: r.kind, family: r.family, channel: r.channel, noChannel: r.noChannel, noChannelText: noChannelTextOf(r.noChannel), name: r.name, ip: r.ip, corp: r.corp, corpName: r.corpName, vcenterId: r.vcenterId, datacenterId: r.datacenterId,
      exec: r.exec, ad: r.ad, adDc: r.adDc, laps: r.laps, folderPath: r.folderPath, vmFolder: r.vmFolder, power: r.power, tools: r.tools, source: r.source || '', alt: r.alt || '', twin: twinView(r.twin), marked: marked.get(r.key) || null,
      ledger: ledOf(r), op: live.get(r.key) || null,
    })),
  };
}

/* ── 추가 대상(물리 서버를 사람이 넣는다) ──────────────────────────────── */

export async function listExtra() { const db = await pwDb(); return db.all('SELECT id, corp, kind, name, host, port, agent, note, created_at FROM extra_targets ORDER BY corp, name'); }

/**
 * 추가 대상 요청의 **형식 검사**(순수 — DB · 등록부를 읽지 않는다. v3.118: 라우트가 OTP 확인 앞에서도 부른다 — 판정은 이 함수 하나).
 * 줄: { corp(vCenter id), kind:'bm-linux'|'bm-windows', name, host, port?, agent? }. 틀리면 400(첫 사유 + errors 20건까지), 맞으면 정리한 줄 목록(id 는 저장할 때 붙인다).
 */
export function parseExtra(list = []) {
  if (!Array.isArray(list) || !list.length) throw opError(400, '넣을 서버가 없습니다');
  if (list.length > 5000) throw opError(400, '한 번에 5,000대까지 넣을 수 있습니다');
  const clean = []; const errors = [];
  list.forEach((x, i) => {
    const host = s(x?.host, 255); const name = s(x?.name || x?.host, 120); const kind = x?.kind === 'bm-windows' ? 'bm-windows' : x?.kind === 'bm-linux' ? 'bm-linux' : null;
    // 물리 Windows 의 통로는 WinRM 이고 포트는 설정값이다(`targets.js` — 여기 적은 포트는 쓰이지 않는다). 22 로 적어 두면 화면이 '주소:22' 로 보였다(v3.116 D10) → 0(없음)
    const port = kind === 'bm-windows' ? 0 : (x?.port == null || x.port === '' ? 22 : Math.floor(Number(x.port)));
    if (!HOST_RE.test(host)) { errors.push(`${i + 1}번째 줄: 주소 형식이 아닙니다`); return; }
    { const why = ssrfBlockReason(`https://${host.includes(':') ? `[${host}]` : host}`); if (why) { errors.push(`${i + 1}번째 줄: 쓸 수 없는 주소입니다 — ${why}`); return; } }   // v3.93 점검 ④-5: 후보 비밀번호를 루프백 · 링크 로컬 · 메타데이터 주소로 보내지 않는다
    if (!kind) { errors.push(`${i + 1}번째 줄: 종류는 bm-linux 또는 bm-windows 입니다`); return; }
    if (kind !== 'bm-windows' && !(port >= 1 && port <= 65535)) { errors.push(`${i + 1}번째 줄: 포트가 범위 밖입니다`); return; }
    clean.push({ corp: s(x?.corp, 128), kind, name, host, port, agent: s(x?.agent, 64), note: s(x?.note, 200) });
  });
  // v3.116 D11: 한 요청 안의 같은 주소 · 포트 · 종류는 받지 않는다(뒤의 것이 '중복 주소 제외' 로만 남았다) · 법인은 등록부에 있는 id 만(빈 값 = 법인 미지정 — 중앙에서 실행 — 은 그대로)
  if (!errors.length) {
    const seen = new Map();
    clean.forEach((c, i) => { const k = `${c.kind}|${c.host.toLowerCase()}|${c.port}`; if (seen.has(k)) errors.push(`${i + 1}번째 줄: ${seen.get(k) + 1}번째 줄과 같은 주소입니다`); else seen.set(k, i); });
  }
  if (errors.length) throw Object.assign(opError(400, errors[0]), { errors: errors.slice(0, 20) });
  return clean;
}

/** 한꺼번에 넣기 — 형식은 `parseExtra`, 법인이 등록부에 있는지는 여기서(등록부를 읽는다). */
export async function addExtra(list = [], { _vcenters = null } = {}) {
  const clean = parseExtra(list).map((c) => ({ id: crypto.randomBytes(8).toString('hex'), ...c }));
  const corps = [...new Set(clean.map((c) => c.corp).filter(Boolean))];
  if (corps.length) {
    const vcenters = _vcenters || (await loadTargets('esxi')).vcenters;
    const known = new Set(vcenters.map((v) => String(v.id)));
    const unknown = corps.filter((c) => !known.has(c));
    if (unknown.length) throw opError(400, '등록부에 없는 법인(vCenter)이 있습니다 — 넣지 않았습니다');
  }
  const db = await pwDb();
  db.tx(() => { for (const c of clean) db.run('INSERT INTO extra_targets (id, corp, kind, name, host, port, agent, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)', c.id, c.corp, c.kind, c.name, c.host, c.port, c.agent, c.note, Date.now()); });
  return { added: clean.length };
}
export async function removeExtra(id) { const db = await pwDb(); return { removed: db.run('DELETE FROM extra_targets WHERE id = ?', String(id)).changes }; }

/**
 * 종류 지정 요청의 **형식 검사**(순수 — v3.118: 라우트가 OTP 확인 앞에서도 부른다). 대상 번호 꼴 · 종류 값.
 * 모르는 종류 값은 '지움' 으로 읽지 않고 거절한다(예전에는 `kind:'solaris'` 가 말없이 지정을 지웠다 — 요청한 것과 다른 동작).
 */
export function markFormat(key, { kind = '', laps = null } = {}) {
  const k = typeof key === 'string' ? s(key, 300) : '';
  if (!/^[A-Za-z]{1,8}:[^\s]{1,280}$/.test(k)) throw opError(400, '대상 번호 형식이 아닙니다');
  if (!(kind == null || kind === '' || kind === 'linux' || kind === 'windows')) throw opError(400, '종류는 linux · windows 또는 빈 값(지정 풀기)입니다 — 바꾸지 않았습니다');
  if (!(laps == null || typeof laps === 'boolean')) throw opError(400, 'LAPS 표지는 참 · 거짓 또는 빈 값입니다 — 바꾸지 않았습니다');
  return { k, kd: kind === 'linux' || kind === 'windows' ? kind : null, lp: laps === true ? 1 : laps === false ? 0 : null };
}

/** 사람이 지정한 종류 · LAPS 표지(게스트 OS 를 못 읽은 서버 · AD 로 알 수 없는 서버). kind: 'linux'|'windows'|''(지움) */
export async function setMark(key, { kind = '', laps = null, by = '', _targets = null } = {}) {
  const { k, kd, lp } = markFormat(key, { kind, laps });
  const db = await pwDb();
  // 지우기는 대상 목록에 없어도 받는다(인벤토리에서 사라진 서버의 지정을 치울 수 있게). 지운 것이 없으면 그렇게 답한다.
  if (!kd && lp == null) { const n = db.run('DELETE FROM marks WHERE key = ?', k).changes; return { ok: true, cleared: n > 0 }; }
  // v3.116 점검 D7(재현): 없는 키에도 200 이었다 — 지정은 지금 대상 목록(서버 OS)에 있는 서버에만. 목록을 못 읽으면 loadTargets 가 503.
  const rows = _targets || (await loadTargets('os')).rows;
  if (!rows.some((r) => r.key === k)) throw opError(404, '대상 목록에 없는 서버입니다 — 지정하지 않았습니다');
  db.run('INSERT INTO marks (key, kind, laps, by, at) VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET kind = excluded.kind, laps = excluded.laps, by = excluded.by, at = excluded.at', k, kd, lp, s(by, 64), Date.now());
  return { ok: true };
}
