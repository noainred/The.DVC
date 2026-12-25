/** 시안의 선 그림(24 칸) — 폴더 그림은 채움. 이름은 쓰임 그대로. */
import React from 'react';

const PATHS = {
  down: <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>,
  find: <><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></>,
  layers: <path d="m12 3 9 5-9 5-9-5 9-5zM3 13l9 5 9-5" />,
  chev: <path d="m6 9 6 6 6-6" />,
  chevR: <path d="m9 6 6 6-6 6" />,
  chevU: <path d="m6 15 6-6 6 6" />,
  eyeOff: <path d="M3 3l18 18M10.6 6.2A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a15 15 0 0 1-2.6 3.1M6.5 7.7A15 15 0 0 0 3 12s4 6 9 6a9.6 9.6 0 0 0 3.6-.7M9.9 9.9a3 3 0 0 0 4.2 4.2" />,
  server: <><rect x="3" y="4" width="18" height="7" rx="2" /><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M7 7.5h.01M7 16.5h.01" /></>,
  vm: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5h.01" /></>,
  corp: <path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M2 21h20M8 7h4M8 11h4M8 15h4" />,
  check: <path d="m5 12 5 5 9-10" />,
  move: <path d="M5 12h14M13 6l6 6-6 6" />,
  net: <><rect x="3" y="4" width="18" height="6" rx="1.5" /><rect x="3" y="14" width="18" height="6" rx="1.5" /><path d="M7 7h.01M7 17h.01" /></>,
  // 좌우로 나눈 본 화면의 그림(시안 Split*.dc.html) — 같은 이름의 위 그림과 선이 조금 다르다
  folderL: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  vm2: <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8M12 17v4" /></>,
  server2: <><rect x="3" y="3" width="18" height="7" rx="1.5" /><rect x="3" y="14" width="18" height="7" rx="1.5" /><path d="M7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6" /></>,
  find2: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  gear2: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" /></>,
};
/** 선 그림 하나 — n 이름 · s 크기 · w 선 굵기. */
export function Ic({ n, s = 14, w = 2, style }) {
  return <svg aria-hidden="true" width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none', ...style }}>{PATHS[n]}</svg>;
}
export function FolderIc({ s = 16 }) {
  return <svg aria-hidden="true" width={s} height={s} viewBox="0 0 24 24" style={{ flex: 'none', fill: '#f5b544' }}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>;
}
/** 설정 화면의 폴더 그림(시안 화면 3 · 5 — 본 화면과 모양이 다르다). */
export function FolderIc2({ s = 16 }) {
  return <svg aria-hidden="true" width={s} height={s} viewBox="0 0 16 16" style={{ flex: 'none', fill: '#f5b544' }}><path d="M1.5 4.3c0-.7.5-1.3 1.2-1.3h3l1.4 1.5h6.2c.7 0 1.2.6 1.2 1.3v6.4c0 .7-.5 1.3-1.2 1.3H2.7c-.7 0-1.2-.6-1.2-1.3z" /></svg>;
}
/** 칸 제목 단추 — 누를 때마다 오름차순 → 내림차순 → 해제(공용 STable 과 같은 순서). 추가 자료 칸(x.*)만 큰 값이 먼저다(시안 화면 6 주석 ⑤ — 가장 바쁜 장비를 위로). 지금 방향은 화살표 한쪽을 흐리게 해서 보인다. */
export function SortBtn({ k, label, sort, onSort, size = 10, icon = true, title }) {
  const on = sort?.k === k; const dir = on ? sort.dir : '';
  return (
    <button type="button" className={`svt-hb${on ? ' on' : ''}`} onClick={() => onSort(nextSort(sort, k))} title={title}
      aria-label={`${label} 정렬${on ? (dir === 'asc' ? ' — 지금 오름차순' : ' — 지금 내림차순') : ''}`}>
      {label}
      {icon || on ? (
        <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}>
          <path className={dir === 'desc' ? 'off' : ''} d="m7 10 5-5 5 5" /><path className={dir === 'asc' ? 'off' : ''} d="M7 14l5 5 5-5" />
        </svg>
      ) : null}
    </button>
  );
}
export function nextSort(cur, k) { const first = k.startsWith('x.') ? 'desc' : 'asc'; return !cur || cur.k !== k ? { k, dir: first } : cur.dir === first ? { k, dir: first === 'asc' ? 'desc' : 'asc' } : null; }
