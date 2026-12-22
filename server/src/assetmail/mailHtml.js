/**
 * assetmail/mailHtml.js — 인프라 자산 주간 메일 본문(순수 — 파일 · DB · 발송 없음).
 *   ① 법인 메일(법인 담당자 + 전체 법인 담당자 — 그 법인 압축 파일 첨부)  ② 전 법인 요약(전체 법인 담당자 — 첨부 없음).
 * 모양은 승인 시안 ②(https://claude.ai/artifact/5BhKqQnrtCzQEioFS73KmT — 메일 본문)를 메일 클라이언트에서 깨지지 않게 옮긴 것이다:
 *  · 레이아웃은 표(table) · 스타일은 인라인(메일 클라이언트는 <style> · flex 를 버리는 경우가 많다 — isidu/mailHtml.js 와 같은 판단).
 *  · 값이 없으면 '—'(0 이 아니다). 못 읽은 자료는 따로 적는다 — 0 으로 채우거나 지난주 값을 대신 넣지 않는다.
 *  · 포탈 주소를 설정에서 알 수 없어 링크 대신 메뉴 경로를 글로 적는다(지어낸 주소 금지). 모든 값은 이스케이프한다(VM 이름 · 장비 이름은 외부 문자열).
 */
import { esc } from '../isidu/mailHtml.js';
import { slotLabel, daysLabel } from '../isidu/digestRules.js';
import { localStamp } from '../util/dayKey.js';
import { numOrNull } from '../util/numOrNull.js';
import { FILES, EDITION_TEXT, VIEW_PATH } from './rules.js';

const FONT = "'Malgun Gothic','맑은 고딕','Apple SD Gothic Neo','Noto Sans KR',sans-serif";
const C = Object.freeze({ ink: '#0F172A', dim: '#475569', line: '#E5E9F0', border: '#D5DBE5', head: '#F1F5F9', page: '#E9EDF3',
  okFg: '#15803D', warnBg: '#FFF8E6', warnFg: '#6B4A00', warnLine: '#F0C36D', badFg: '#991B1B' });

export const STATE_TEXT = Object.freeze({
  ok: '정상', partial: '일부 못 읽음', unread: '못 읽음', off: '설정에서 끔', none: '해당 없음', oversize: '크기 때문에 뺌', stale: '오래된 값',
});
const STATE_COLOR = Object.freeze({ ok: C.okFg, partial: C.warnFg, unread: C.badFg, off: C.dim, none: C.dim, oversize: C.badFg, stale: C.warnFg });
/** '못 읽었거나 뺀 자료' 에 드는 상태(build.js BAD_STATES 와 같다 — build 가 이 파일을 불러 순환을 피해 두 벌 · 시험이 대조). */
export const BAD_STATES = Object.freeze(['unread', 'partial', 'oversize', 'stale']);
const STALE_WHY = Object.freeze({ maintenance: '점검 중', unreachable: '수집 실패 — 마지막 정상 값', stale: '엣지 보고 끊김 — 마지막으로 받은 값' });

const nText = (v) => { const n = numOrNull(v); return n == null ? '—' : n.toLocaleString('en-US'); };
const th = (t, w = '') => `<th style="text-align:left;padding:7px 10px;background:${C.head};color:#334155;font-size:12px;white-space:nowrap;border-bottom:1px solid ${C.border};${w}">${esc(t)}</th>`;
const td = (t, s = '') => `<td style="padding:7px 10px;border-bottom:1px solid ${C.line};font-size:12.5px;color:${C.ink};${s}">${t}</td>`;
const wrap = (inner) => `<!doctype html><html lang="ko"><body style="margin:0;padding:0;background:${C.page};">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${C.page};font-family:${FONT};"><tr><td style="padding:20px 10px;">
<table role="presentation" width="720" cellspacing="0" cellpadding="0" style="max-width:720px;width:100%;margin:0 auto;background:#fff;border:1px solid ${C.border};border-radius:8px;">
<tr><td style="padding:22px 24px;">${inner}</td></tr></table></td></tr></table></body></html>`;

/** 법인 메일 제목. */
export function corpSubject(m) {
  const part = m.parts > 1 ? ` (${m.part}/${m.parts})` : '';
  return `[포탈] 인프라 자산 주간 목록 — ${m.corpName}${m.edition === 'admin' ? ' · 관리자 판본' : ''}${part} · ${m.dateLabel}`;
}

/**
 * 법인 메일 본문.
 * @param {{ corpName:string, vcNames?:string[], edition:'admin'|'normal', at:number, dateLabel:string, part:number, parts:number,
 *   zipName:string, zipBytes:number, inZip:string[], files: Array<{key,name,state,rows?,note?,readAt?}>, kpis: object,
 *   changes: object|null, schedule: object, manual?:boolean }} m
 */
export function renderCorpMail(m) {
  const files = Array.isArray(m.files) ? m.files : [];
  const inZip = new Set(m.inZip || []);
  const k = m.kpis || {};
  // 못 읽은 vCenter 가 있으면 VM · 호스트는 읽은 것만의 수다 — '≥' 로 밝힌다(부분 합). 물리 서버 전체는 관리자 판본만.
  const ge = (v) => (k.partial && numOrNull(v) != null ? `≥ ${nText(v)}` : nText(v));
  const kp = [['VM', ge(k.vms)], ['가상화 호스트', ge(k.hosts)], ['베어메탈', nText(k.bareMetal)], ...(m.edition === 'admin' ? [['물리 서버 전체', nText(k.physical)]] : []), ['IP 스캔 응답', nText(k.scanUp)], ['IP 대장', nText(k.ledger)]];
  // 칸은 inline-block(폭 31% · 최소 100px) — 좁은 화면에서 줄바꿈된다(표 칸이면 6칸이 한 줄에 눌린다 — 400px 렌더 확인).
  const kpiHtml = kp.map(([l, v]) => `<div style="display:inline-block;vertical-align:top;box-sizing:border-box;width:31%;min-width:100px;margin:0 1.5% 8px 0;padding:8px 10px;border:1px solid ${C.border};border-radius:6px;"><div style="font-size:11.5px;color:${C.dim};white-space:nowrap;">${esc(l)}</div><div style="font-size:19px;font-weight:700;color:${C.ink};">${esc(v)}</div></div>`).join('');
  const rowsHtml = files.map((f) => {
    const zipped = inZip.has(f.fileKey || f.key) ? '' : ['ok', 'partial', 'stale'].includes(f.state) ? ' · 다른 조각' : '';
    return `<tr>${td(esc(f.name))}${td(esc(nText(f.rows)), 'text-align:right;')}${td(`<span style="color:${STATE_COLOR[f.state] || C.dim};font-weight:600;white-space:nowrap;">${esc(STATE_TEXT[f.state] || f.state)}</span>${esc(zipped)}`)}${td(esc(f.note || ''), `color:${C.dim};`)}</tr>`;
  }).join('');
  const bad = files.filter((f) => BAD_STATES.includes(f.state));
  const staleVcs = Array.isArray(k.staleVcs) ? k.staleVcs : [];
  const disabledVcs = Array.isArray(k.disabledVcs) ? k.disabledVcs : [];
  const ch = m.changes;
  const changeRows = ch ? [
    ['새 VM', ch.vmAdded], ['없어진 VM', ch.vmRemoved], ['새 호스트', ch.hostAdded], ['없어진 호스트', ch.hostRemoved],
  ].map(([l, list]) => `<tr>${td(`${esc(l)} ${esc(String((list || []).length))}`)}${td(esc((list || []).slice(0, 15).join(' · ') + ((list || []).length > 15 ? ` 외 ${list.length - 15}` : '')) || '—')}</tr>`).join('') : '';
  const inner = `
<div style="font-size:19px;font-weight:700;color:${C.ink};">${esc(m.corpName)} 법인 인프라 자산 목록${m.parts > 1 ? ` <span style="font-size:14px;color:${C.dim};">(${m.part}/${m.parts})</span>` : ''}</div>
<div style="color:${C.dim};font-size:12.5px;margin-top:4px;line-height:1.6;">기준 ${esc(localStamp(m.at))} (포탈 시각) · ${(m.vcNames || []).length ? `vCenter ${esc(m.vcNames.join(' · '))}` : 'vCenter 없음'} · ${esc(EDITION_TEXT[m.edition] || '')}${m.manual ? ' · 관리자가 보낸 수동 발송' : ''}<br>
첨부 ${esc(m.zipName)} (${(m.zipBytes / 1048576).toFixed(1)} MB · 엑셀 ${inZip.size}개). 먼저 00_README_요약.xlsx 를 여십시오.${k.partial ? `<br><span style="color:${C.warnFg};">인벤토리를 못 읽은 vCenter(${esc((k.unreadVcs || []).join(' · '))})는 이번 목록에 없습니다 — 0 이 아닙니다.</span>` : ''}${staleVcs.length ? `<br><span style="color:${C.warnFg};">오래된 값의 vCenter: ${esc(staleVcs.map((v) => `${v.name}(${STALE_WHY[v.reason] || v.reason}${v.since ? ` · ${localStamp(v.since)}` : ''})`).join(' · '))} — 그 vCenter 의 값은 그때의 값입니다.</span>` : ''}${disabledVcs.length ? `<br>비활성 vCenter(${esc(disabledVcs.join(' · '))})는 넣지 않았습니다.` : ''}</div>
<div style="margin-top:14px;font-size:0;">${kpiHtml}</div>
${ch ? `<div style="font-size:14px;font-weight:700;margin:16px 0 6px;color:${C.ink};">지난 발송(${esc(localStamp(ch.since))})과 달라진 것</div>
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid ${C.border};">${changeRows}</table>` : `<div style="color:${C.dim};font-size:12.5px;margin-top:14px;">지난 발송 기록이 없어 달라진 것은 다음 회차부터 적습니다.</div>`}
<div style="font-size:14px;font-weight:700;margin:16px 0 6px;color:${C.ink};">압축 파일 안의 엑셀</div>
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid ${C.border};"><tr>${th('파일')}${th('줄 수')}${th('상태')}${th('비고')}</tr>${rowsHtml}</table>
${bad.length ? `<div style="margin-top:14px;border:1px solid ${C.warnLine};background:${C.warnBg};border-radius:8px;padding:10px 12px;color:${C.warnFg};font-size:12.5px;line-height:1.6;"><b>못 읽었거나 뺀 자료가 있습니다.</b> 0 으로 채우거나 지난주 값을 대신 넣지 않았습니다.<br>${bad.map((f) => `· ${esc(f.name)} — ${esc(STATE_TEXT[f.state])}${f.note ? `: ${esc(f.note)}` : ''}`).join('<br>')}</div>` : ''}
<div style="margin-top:18px;border-top:1px solid ${C.line};padding-top:10px;color:${C.dim};font-size:12px;line-height:1.6;">이 메일은 포탈이 ${esc(scheduleText(m.schedule))} 에 보냅니다. 각 파일의 ‘읽는 법’ 시트에 포탈에서 같은 값을 보는 메뉴가 적혀 있습니다.<br>
받는 사람 변경은 포탈 관리자에게 요청하십시오(${esc(VIEW_PATH)}). 이 목록은 사내용입니다.</div>`;
  const text = [
    `${m.corpName} 법인 인프라 자산 목록${m.parts > 1 ? ` (${m.part}/${m.parts})` : ''}`,
    `기준 ${localStamp(m.at)} · ${EDITION_TEXT[m.edition] || ''} · 첨부 ${m.zipName}`,
    ...(k.partial ? [`인벤토리를 못 읽은 vCenter(${(k.unreadVcs || []).join(' · ')})는 이번 목록에 없습니다 — 0 이 아닙니다.`] : []),
    ...(staleVcs.length ? [`오래된 값의 vCenter: ${staleVcs.map((v) => `${v.name}(${STALE_WHY[v.reason] || v.reason}${v.since ? ` · ${localStamp(v.since)}` : ''})`).join(' · ')}`] : []),
    ...(disabledVcs.length ? [`비활성 vCenter(${disabledVcs.join(' · ')})는 넣지 않았습니다.`] : []),
    '',
    ...kp.map(([l, v]) => `${l}: ${v}`),
    '',
    '압축 파일 안의 엑셀:',
    ...files.map((f) => `- ${f.name} — ${nText(f.rows)}줄 · ${STATE_TEXT[f.state] || f.state}${f.note ? ` (${f.note})` : ''}`),
    '',
    `설정: ${VIEW_PATH}`,
  ].join('\n');
  return { subject: corpSubject(m), html: wrap(inner), text };
}

/** 일정 글 — '매주 월 08:00'. */
export function scheduleText(s) {
  if (!s || !s.enabled) return '관리자가 누를 때';
  return `매주 ${daysLabel(s.days)} ${s.time}`;
}

/**
 * 전 법인 요약(전체 법인 담당자 — 첨부 없음).
 * @param {{ at:number, dateLabel:string, slot?:number, corps: Array<{name, vms?, hosts?, files: Array<{key,state}>, mails:number, failed:number, skipped?:string}>, schedule:object, manual?:boolean }} m
 */
export function renderSummaryMail(m) {
  const corps = Array.isArray(m.corps) ? m.corps : [];
  const cnt = (c, st) => (c.files || []).filter((f) => f.state === st).length;
  // 반증 3회차 D5: 만든 파일 = 정상 · 일부 · 오래된 값 / 못 읽었거나 뺀 자료 = BAD_STATES(법인 메일 · README 와 같은 집합)
  const made = (c) => cnt(c, 'ok') + cnt(c, 'partial') + cnt(c, 'stale');
  const badN = (c) => BAD_STATES.reduce((n, st) => n + cnt(c, st), 0);
  const rows = corps.map((c) => `<tr>${td(esc(c.name), 'font-weight:600;')}${td(esc(nText(c.vms)), 'text-align:right;')}${td(esc(nText(c.hosts)), 'text-align:right;')}${td(esc(String(made(c))), 'text-align:right;')}${td(badN(c) ? `<span style="color:${C.warnFg};font-weight:600;">${badN(c)}</span>` : '0', 'text-align:right;')}${td(c.skipped ? `<span style="color:${C.dim};">${esc(c.skipped)}</span>` : c.failed ? `<span style="color:${C.badFg};font-weight:600;">${esc(`${c.mails}통 보냄 · ${c.failed}통 실패`)}</span>` : esc(`${c.mails}통 보냄`))}</tr>`).join('');
  const inner = `
<div style="font-size:19px;font-weight:700;color:${C.ink};">인프라 자산 주간 메일 — 전 법인 요약</div>
<div style="color:${C.dim};font-size:12.5px;margin-top:4px;">기준 ${esc(localStamp(m.at))} (포탈 시각) · 법인 ${corps.length}곳${m.manual ? ' · 관리자가 보낸 수동 발송' : ''} · 법인별 압축 파일은 각각 다른 메일로 보냈습니다.</div>
<table width="100%" cellspacing="0" cellpadding="0" style="margin-top:14px;border-collapse:collapse;border:1px solid ${C.border};"><tr>${th('법인')}${th('VM')}${th('호스트')}${th('만든 파일')}${th('못 읽음 · 뺌 · 오래된 값')}${th('메일')}</tr>${rows}</table>
<div style="margin-top:18px;border-top:1px solid ${C.line};padding-top:10px;color:${C.dim};font-size:12px;line-height:1.6;">이 메일은 포탈이 ${esc(scheduleText(m.schedule))} 에 보냅니다. 설정: ${esc(VIEW_PATH)}.</div>`;
  const text = [
    '인프라 자산 주간 메일 — 전 법인 요약', `기준 ${localStamp(m.at)} · 법인 ${corps.length}곳`, '',
    ...corps.map((c) => `- ${c.name}: VM ${nText(c.vms)} · 호스트 ${nText(c.hosts)} · 파일 ${made(c)} · 못 읽었거나 뺀 자료 · 오래된 값 ${badN(c)} · ${c.skipped || `${c.mails}통 보냄${c.failed ? ` · ${c.failed}통 실패` : ''}`}`),
  ].join('\n');
  return { subject: `[포탈] 인프라 자산 주간 메일 — 전 법인 요약 · ${m.dateLabel}`, html: wrap(inner), text };
}

export { slotLabel, FILES };
