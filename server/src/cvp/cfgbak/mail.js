/**
 * cvp/cfgbak/mail.js — CVP 설정 백업 하루 한 번 변경 메일 요약(v3.60 — 사용자 결정 '하루 한 번 메일 요약'). **중앙만**.
 *
 *  - 정한 시각(mailAt · 중앙 시각)에 하루 한 번. 지난 24시간에 바뀐 장비(판 수 · 더함 · 뺌 · 비밀 줄 · 바뀐 구획 종류)와 받지 못한 장비를 법인별로.
 *  - **설정 줄은 메일에 싣지 않는다**(가린 판이라도 메일은 포탈 밖으로 나간다 — 수와 구획 종류만). 자세한 차이는 화면에서.
 *  - 바뀐 것 · 받지 못한 것이 없으면 보내지 않는다. 데모(합성) 판뿐이면 보내지 않는다.
 *  - 메일 종류 'cvp-config'(mail/kinds.js) — 받는 사람은 공용 메일 설정의 종류별 · 기본 받는 사람.
 */
import { config } from '../../config.js';
import { startAdaptiveTimer } from '../../util/adaptiveTimer.js';
import { sendPortalMail } from '../../mail/service.js';
import { listServers } from '../registry.js';
import { rowOwnerOf, corpResolver } from '../overview.js';
import { listDatacenters } from '../../datacenter/store.js';
import { loadCfgSettings } from './settings.js';
import { cfgState, saveCfgState, localDayOf, localMinuteOf } from './worker.js';
import * as store from './store.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KIND_LABEL = { intf: 'interface', route: '라우팅', mgmt: '관리', acl: 'ACL', etc: '그 밖' };
const DAY = 86_400_000;
let _busy = false;
let _last = null;

/** 요약 만들기(순수에 가깝다 — 입력은 판 · 상태 · 등록부). 보낼 것이 없으면 null. */
export function buildCfgDigest({ changes, states, servers, datacenters, now = Date.now() }) {
  const own = rowOwnerOf(servers);
  const corpOf = corpResolver(servers, datacenters);
  const nameOf = new Map(servers.map((s) => [String(s.id), s.name || s.id]));
  const hostOf = new Map(states.map((s) => [`${s.agent}\u0000${s.cvpId}\u0000${s.key}`, s.hostname]));
  const ch = changes.filter((c) => own(c) && !c.demo);
  const byDev = new Map();
  for (const c of ch) {
    const k = `${c.agent}\u0000${c.cvpId}\u0000${c.key}`;
    const cur = byDev.get(k) || { cvpId: c.cvpId, key: c.key, hostname: hostOf.get(k) || c.key, n: 0, add: 0, del: 0, sec: 0, kinds: new Set() };
    cur.n += 1; cur.add += c.add; cur.del += c.del; cur.sec += c.sec;
    for (const kd of c.kinds || []) cur.kinds.add(kd);
    byDev.set(k, cur);
  }
  // 받지 못함: 실패 기록이 있고 하루 넘게 성공이 없는 장비 + 실패 기록 없이 이틀 넘게 성공이 없는 장비(반증 C8 — 엣지 무소식)
  const isFailed = (s) => {
    if (!own(s) || !s.key || s.latest?.demo) return false;
    if (s.errKind && (s.lastOkAt == null || now - s.lastOkAt > DAY)) return true;
    return s.latestId != null && s.lastOkAt != null && now - s.lastOkAt > 50 * 3600_000;
  };
  const failed = states.filter(isFailed);
  if (!byDev.size && !failed.length) return null;
  const corps = new Map();
  const corpRow = (cvpId) => { const c = corpOf(cvpId); const k = c.corpId || ''; if (!corps.has(k)) corps.set(k, { name: c.corpName || '법인 미지정', changed: [], failed: [] }); return corps.get(k); };
  for (const d of byDev.values()) corpRow(d.cvpId).changed.push({ ...d, cvp: nameOf.get(String(d.cvpId)) || d.cvpId, kinds: [...d.kinds] });
  for (const s of failed) corpRow(s.cvpId).failed.push({ hostname: s.hostname || s.key, cvp: nameOf.get(String(s.cvpId)) || s.cvpId, err: s.err || s.errKind, lastOkAt: s.lastOkAt });
  const list = [...corps.values()].sort((a, b) => a.name.localeCompare(b.name));
  const changedN = byDev.size; const failedN = failed.length;
  const subject = `[CVP 설정 백업] 지난 24시간 — 바뀐 장비 ${changedN}대${failedN ? ` · 받지 못한 장비 ${failedN}대` : ''}`;
  const t = (ms) => (ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : '—');
  const textLines = [subject, ''];
  let html = `<p>${esc(subject)}</p><p style="color:#555">설정 줄은 싣지 않습니다(수와 바뀐 구획만). 차이는 포탈 › 네트워크 › Arista CVP › 설정 백업에서 봅니다. 하루 한 번 받으므로 시각은 ‘바뀐 것을 처음 본 판’ 의 시각입니다.</p>`;
  for (const c of list) {
    textLines.push(`■ ${c.name}`);
    html += `<h3 style="margin:14px 0 6px">${esc(c.name)}</h3>`;
    if (c.changed.length) {
      html += '<table cellpadding="4" style="border-collapse:collapse;font-size:13px"><tr><th align="left">장비</th><th align="left">CVP</th><th align="right">판</th><th align="right">더함</th><th align="right">뺌</th><th align="right">비밀 줄</th><th align="left">바뀐 구획</th></tr>';
      for (const d of c.changed.sort((a, b) => a.hostname.localeCompare(b.hostname))) {
        const kinds = d.kinds.map((k) => KIND_LABEL[k] || k).join(' · ');
        textLines.push(`  ${d.hostname} (${d.cvp}) — 판 ${d.n} · +${d.add} −${d.del}${d.sec ? ` · 비밀 ${d.sec}` : ''}${kinds ? ` · ${kinds}` : ''}`);
        html += `<tr><td>${esc(d.hostname)}</td><td>${esc(d.cvp)}</td><td align="right">${d.n}</td><td align="right">${d.add}</td><td align="right">${d.del}</td><td align="right">${d.sec || ''}</td><td>${esc(kinds)}</td></tr>`;
      }
      html += '</table>';
    }
    if (c.failed.length) {
      html += `<p style="margin:8px 0 4px"><b>받지 못한 장비 ${c.failed.length}대</b>(같음으로 세지 않습니다)</p><ul style="margin:0">`;
      for (const f of c.failed) {
        textLines.push(`  받지 못함: ${f.hostname} (${f.cvp}) — ${f.err} · 마지막으로 받은 때 ${t(f.lastOkAt)}`);
        html += `<li>${esc(f.hostname)} (${esc(f.cvp)}) — ${esc(f.err)} · 마지막으로 받은 때 ${esc(t(f.lastOkAt))}</li>`;
      }
      html += '</ul>';
    }
  }
  return { subject, html, text: textLines.join('\n'), changed: changedN, failed: failedN };
}

/** 지금 보낼 때인가(순수). */
export function mailDue({ now, mailAt, lastMailDay }) {
  const [h, m] = String(mailAt || '09:10').split(':').map(Number);
  return lastMailDay !== localDayOf(now) && localMinuteOf(now) >= (h || 0) * 60 + (m || 0);
}

export async function sendCfgDigestNow({ now = Date.now(), by = 'system' } = {}) {
  if (_busy) return { ok: false, busy: true };
  _busy = true;
  try {
    const servers = listServers();
    const [ch, st] = await Promise.all([store.changesSince(now - DAY), store.listStates()]);
    if (ch.unavailable || st.unavailable) return { ok: false, reason: '설정 백업 DB 를 열지 못했습니다' };
    let dcs = [];
    try { dcs = listDatacenters().map((d) => ({ id: String(d.id), name: String(d.name || d.id) })); } catch { dcs = []; }
    const d = buildCfgDigest({ changes: ch.rows, states: st.rows, servers, datacenters: dcs, now });
    if (!d) { _last = { at: Date.now(), sent: false, reason: '바뀐 장비 · 받지 못한 장비 없음' }; return { ok: true, sent: false, reason: _last.reason }; }
    const r = await sendPortalMail({ kind: 'cvp-config', subject: d.subject, html: d.html, text: d.text, by });
    _last = { at: Date.now(), sent: !!r.ok, reason: r.ok ? null : r.reason, changed: d.changed, failed: d.failed };
    return { ok: !!r.ok, sent: !!r.ok, reason: r.reason || null };
  } finally { _busy = false; }
}

async function tick() {
  if (config.agent?.centralUrl) return;   // 엣지는 보내지 않는다(중앙이 모은 것을 보낸다)
  const s = loadCfgSettings();
  if (!s.mailDaily) return;
  const now = Date.now();
  if (!mailDue({ now, mailAt: s.mailAt, lastMailDay: cfgState().lastMailDay })) return;
  saveCfgState({ lastMailDay: localDayOf(now) });   // 먼저 적는다(실패해도 같은 날 여러 번 보내지 않게 — 결과는 _last 가 말한다)
  const r = await sendCfgDigestNow({ now });
  if (!r.ok && r.reason) console.warn(`[cvp-cfgbak] 변경 메일 요약을 보내지 못했습니다: ${r.reason}`);
}
let _timer = null;
export function startCfgMail() {
  if (_timer || config.agent?.centralUrl) return;
  _timer = startAdaptiveTimer(() => 2 * 60_000, () => tick(), { firstDelayMs: 120_000, name: 'CVP 설정 백업 메일' });
}
/** 마지막 요약 메일 결과(화면용 — 중앙 전용 · edgelog 대상 아님이라 *Status 이름을 쓰지 않는다). */
export function cfgMailLast() { return _last; }
