/**
 * keyvault/importTemplate.js — 키볼트 계정 가져오기의 **양식**(시안 Import ①). 열은 importFile.COLUMNS 하나를 쓴다(읽기 · 내보내기와 같은 이름).
 *
 *  · Excel 양식의 칸은 모두 **텍스트 서식**이다 — 앞자리 0 이 사라지거나 긴 숫자가 지수 표기로, 날짜처럼 생긴 글자가 날짜로 바뀌지 않는다.
 *  · 채운 양식 = 그 법인 · 구분에서 **쓸 계정이 없는** 대상마다 한 줄(법인 · 구분 · 범위 · 대상 · 묶음까지). 값은 없다.
 *    이름이 다른 대상의 이름이나 주소와 같으면 주소(베어메탈은 주소:포트)를 적고, VM 은 vCenter 이름을 함께 적는다 — 그대로 올리면 같은 대상을 찾는다: 무엇을 적을지는 **가져오기가 대상을 찾는 함수**에 묻는다(importPlan.targetText).
 */
import ExcelJS from 'exceljs';
import { csvLine, CSV_BOM, guardCell } from '../util/csv.js';
import * as A from './accounts.js';
import { buildScope } from './view.js';
import { listDatacenters } from '../datacenter/store.js';
import { COLUMN_KEYS } from './importFile.js';
import { groupText, targetIndex, targetText } from './importPlan.js';
import { corpNames } from './corpNames.js';
import { createYielder } from '../util/timeSlice.js';

const WIDTH = Object.freeze({ corp: 14, kind: 14, scope: 9, target: 28, group: 20, auth: 12, username: 20, domain: 16, password: 26, key: 22, token: 30, expires: 13, features: 26, note: 24 });

/** 채울 줄 — 계정 없는 대상. @returns {Promise<{ok:true, rows:string[][], corpName, kindName}|{ok:false,code,reason,status}>} */
export async function blankTargets({ corp = '', kind = '' } = {}) {
  const c = listDatacenters().find((d) => String(d.id) === corp); if (!c) return { ok: false, code: 'bad-corp', reason: '법인을 고르세요.', status: 400 };
  const k = A.kindByKey(kind); if (!k || k.unreadable) return { ok: false, code: 'kind-missing', reason: k ? '키볼트 저장소를 읽지 못해 구분을 확인하지 못했습니다.' : '구분을 고르세요.', status: k ? 503 : 400 };
  const s = await buildScope({ corp, kind }); if (s.error) return { ok: false, code: s.error.code, reason: `${s.error.reason} 계정 없는 대상을 셀 수 없습니다.`, status: 503 };
  const auth = k.auths.length === 1 ? k.auths[0] : ''; const T = await targetIndex(); const pause = createYielder(); const rows = []; const corpText = corpNames().textOf(corp);   // 이름이 다른 법인의 키나 이름과 같으면 키를 적는다
  for (const r of s.rows) {
    await pause(); if (r.state !== 'none' || !r.expectAddr || T.byRef.get(r.ref)?.own) continue;   // 전용 계정을 일부 기능에만 쓰는 서버의 나머지 쪽 — 채워 올려도 ‘이미 있는 계정’ 이다(화면에서 기능을 더한다)
    const v = { corp: corpText, kind: r.kind, scope: 'target', target: targetText(T, r.ref) || r.name, group: k.family === 'vm' ? groupText(r) : '', auth }; rows.push(COLUMN_KEYS.map((key) => v[key] || ''));
  }
  return { ok: true, rows, corpName: String(c.name || c.id), kindName: k.name };
}
export const templateCsv = (rows = []) => `${CSV_BOM}${[COLUMN_KEYS, ...rows].map(csvLine).join('\r\n')}\r\n`;
export async function templateXlsx(rows = []) {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('계정', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = COLUMN_KEYS.map((key) => ({ key, width: WIDTH[key], style: { numFmt: '@' } })); const head = ws.addRow([...COLUMN_KEYS]); head.font = { bold: true };
  for (const r of rows) { const row = ws.addRow(r.map((v) => guardCell(v))); row.eachCell({ includeEmpty: true }, (c) => { c.numFmt = '@'; }); }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
