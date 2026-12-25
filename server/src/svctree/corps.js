/**
 * svctree/corps.js — 서비스 트리의 **법인 묶음**(순수). 시안 docs/design/svc-inventory-vcenter-tree/README.md 12절(2026-12-22 컨펌 — 결정 47 ~ 60).
 *   어느 vCenter 가 어느 법인인가는 datacenter/store.js 하나가 정한다 — 여기서는 그 값을 받아 묶고 더하기만 한다(id 비교도 받은 sameCorp 로).
 *   · 법인의 순서 = 포탈의 법인 표시 순서 · 어느 법인에도 없는 vCenter(목록에 없는 id 가 남은 것도)는 '법인 미지정' 으로 맨 뒤.
 *   · 법인 소계 = 그 vCenter 들이 **전체 합계에 넣은 몫**(forest.js x.sum)의 합 한 벌 — 더하면 늘 전체다. 화면이 따로 더하지 않는다.
 *   · 목록을 못 읽은 것(unread)은 '법인이 없는 포탈' 이 아니다 — 빈 묶음으로 보내지 않고 따로 말한다.
 *   범위 계정에는 **보이는 vCenter 만으로** 묶는다 — 같은 법인에 다른 vCenter 가 더 있는지, vCenter 가 없는 법인이 몇 곳인지 알리지 않는다.
 */
import { emptyStat, mergeStat } from './build.js';
import { devicesUnder, packStat } from './view.js';
import { deviceState } from './forest.js';

/** '법인 미지정' 묶음의 id — 등록되는 법인 id(영문 · 숫자 · . _ -)와 겹치지 않는 글자다. */
export const NO_CORP = '*none';
export const NO_CORP_TEXT = '법인 미지정';
/** 화면 · 표에 적는 법인 이름 — 등록된 이름 뒤에 '법인'(이미 그렇게 끝나면 그대로). 웹 svcSetText.js corpName 과 같은 규칙(시험이 대조). */
export const corpLabel = (name) => { const n = String(name ?? '').trim(); return n.endsWith('법인') ? n : `${n} 법인`; };

/**
 * @param {{id:string}[]} list 보이는 vCenter(숲의 순서) @param {{ assign, choices:{id,name}[], unread:boolean, same:(a,b)=>boolean }} o
 * @returns {{ unread:boolean, defined:boolean, empty:number, groups:{ id, name, label, none?, xs:object[] }[] }} defined = 이 포탈에 법인이 하나라도 있다(CSV 의 '법인' 칸) · empty = 보이는 vCenter 가 없는 법인 수
 */
export function corpGroups(list, { assign = {}, choices = [], unread = false, same = (a, b) => a === b } = {}) {
  if (unread) return { unread: true, defined: true, empty: 0, groups: [] };
  const left = new Set(list); const groups = []; let empty = 0;
  for (const c of choices) {
    if (!c?.id) continue;   // 손으로 고친 등록부의 빈 줄
    const xs = list.filter((x) => left.has(x) && same(assign[x.id], c.id)); if (!xs.length) { empty += 1; continue; }
    for (const x of xs) left.delete(x);
    const name = String(c.name || c.id); groups.push({ id: String(c.id), name, label: corpLabel(name), xs });
  }
  if (left.size) groups.push({ id: NO_CORP, name: '', label: NO_CORP_TEXT, none: true, xs: list.filter((x) => left.has(x)) });
  return { unread: false, defined: choices.length > 0, empty, groups };
}
/** 본 화면 응답의 corps — full = 전체 범위 계정(vCenter 가 없는 법인 수를 알려도 되는가). */
export function corpsView(c, { extra, faultOf, full = false } = {}) {
  if (c.unread) return { unread: true, list: [] };
  return {
    list: c.groups.map((g) => ({ id: g.id, name: g.name, label: g.label, ...(g.none ? { none: true } : {}), vcs: g.xs.map((x) => x.id), s: packStat(g.xs.reduce((a, x) => mergeStat(a, x.sum), emptyStat()), extra, faultOf) })),
    ...(full && c.empty ? { empty: c.empty } : {}),
  };
}
/** 법인 소계에 든 장비 — [{ d, k, x }](x = 놓인 vCenter). 소계와 같은 판정: 뺀 폴더 제외 · 그 장비의 원래 vCenter 를 읽은 것만. */
export function devicesOfCorp(byId, g) {
  const out = []; for (const x of g.xs) for (const { d, k } of devicesUnder(x, '') || []) if (deviceState(byId, d, x) === 'ok') out.push({ d, k, x });
  return out;
}
/** 내려받는 파일 이름에 넣을 글 — 빈칸과 파일 이름에 못 쓰는 글자를 뺀다(짝 없는 서로게이트도 — encodeURIComponent 가 던진다). */
export const fileWord = (s) => [...String(s ?? '').slice(0, 200)].filter((c) => !/[\s\\/:*?"<>|\p{C}]/u.test(c)).slice(0, 60).join('');
