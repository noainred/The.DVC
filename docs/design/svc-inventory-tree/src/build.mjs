// 시안 빌드 — 공용 틀(body.html · style.css · logic.js · data.json) 하나에서 아트보드를 만든다(A안 넷 · B안 · 상태 · 400px 둘) + 지금 화면 캡처 3장 + canvas.json.
// 쓰는 법: node src/build.mjs <출력 폴더> <만든 시각 ISO>
import fs from 'node:fs';
import { bodyHtml, cssSrc, logicFor } from './tpl.mjs';
import { pathToFileURL } from 'node:url';
const OUT = import.meta.url === pathToFileURL(process.argv[1]).href ? process.argv[2] : null; // 다른 스크립트가 BOARDS 만 가져다 쓸 때는 쓰지 않는다
const css = cssSrc(); const body = bodyHtml();
const FONT = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&family=Noto+Sans+KR:wght@400;500;700;800&family=JetBrains+Mono:wght@400;500&display=swap';
const VER = 'v3.115.0';
const K = 'vc-ap-northeast';
// 상태를 보이려고 법인 두 곳에만 가상 상태를 입힌다(조회 전용 · 등록 해제) — 그 밖의 값은 목 서버가 준 그대로다.
const FLAGS = { 'vc-br-sao': 'ro', 'vc-me-uae': 'orphan' };
const openA = { g: false, c: true, ['c:' + K]: true, ['f:' + K + ':업무']: true, ['f:' + K + ':인프라']: true };
const openB = { ['c:' + K]: true, ['f:' + K + ':업무']: true, ['f:' + K + ':인프라']: true };
const st = (o) => ({ sel: 'c:' + K, view: 'svc', axis: 'corp', open: openA, q: '', mine: false, nav: false, gtab: 'matrix', mfold: false, ...o });
const A = (tag, narrow) => ({ variant: 'A', narrow: !!narrow, mode: 'app', tag, flags: FLAGS });
export const BOARDS = [
  { file: 'Main.dc.html', title: 'A안 — 탐색 전체를 한 트리로 (1440)', w: 1440, h: 1680, fill: true, cfg: A('A안 · 탐색 전체를 한 트리로'), init: st(), tweak: true },
  { file: 'OptionB.dc.html', title: 'B안 — 지금 구조 유지 · 트리 모양만 (1440)', w: 1440, h: 1600, fill: true, cfg: { variant: 'B', narrow: false, mode: 'app', tag: 'B안 · 지금 구조 유지 · 트리 모양만', flags: FLAGS }, init: st({ open: openB }) },
  { file: 'MainSvc.dc.html', title: 'A안 — ‘서비스(전 법인)’ 을 골랐을 때 (1440)', w: 1440, h: 1620, fill: true, cfg: A('A안 · 서비스(전 법인)'), init: st({ sel: 'g', open: { ...openA, g: true, ['c:' + K]: false } }) },
  { file: 'MainTodo.dc.html', title: 'A안 — 법인의 ‘정리할 것’ 을 골랐을 때 (1440)', w: 1440, h: 1460, fill: true, cfg: A('A안 · 정리할 것'), init: st({ sel: 't:' + K, open: { g: false, c: true, ['c:' + K]: true } }) },
  { file: 'States.dc.html', title: 'A안 트리 — 상태 · 선택 제안', w: 1440, h: 1860, fill: true, cfg: { variant: 'A', narrow: false, mode: 'states', tag: '상태 · 선택 제안', flags: { 'vc-au-east': 'ro', 'vc-br-sao': 'ro', 'vc-cn-south': 'orphan', 'vc-me-uae': 'unread' } }, init: st({ sel: '', open: {} }) },
  { file: 'NarrowA.dc.html', title: 'A안 400px — 트리 대신 고르기 상자(지금 방식 그대로)', w: 400, h: 1780, cfg: A('A안 · 400px', true), init: st() },
  { file: 'NarrowAOpen.dc.html', title: 'A안 400px — 고르기 상자를 연 모습', w: 400, h: 2210, cfg: A('A안 · 400px · 상자 열림', true), init: st({ nav: true }) },
];
// 지금 화면 캡처 3장(목 서버 v3.115.0 · DATA_SOURCE=mock) — 그림 한 장짜리 아트보드
export const SHOTS = [
  { file: 'Current.dc.html', title: `⓪ 지금 화면 — 법인별 인프라 (${VER} · 1440)`, w: 1440, h: 1613, src: '__BLOB_CORP__', alt: '지금의 서비스 인벤토리 화면 — 법인별 인프라 축. KPI 카드 3장, 왼쪽에 이모지 아이콘 트리(서비스 이름이 서너 글자에서 잘림), 오른쪽에 탭 두 개와 서비스 표.' },
  { file: 'CurrentSvc.dc.html', title: `⓪ 지금 화면 — 서비스별(전 법인) (${VER} · 1440)`, w: 1440, h: 1019, src: '__BLOB_SVC__', alt: '지금의 서비스 인벤토리 화면 — 서비스별 축. 왼쪽 트리 없이 커버리지 매트릭스가 화면 폭 전체를 쓴다.' },
  { file: 'CurrentNarrow.dc.html', title: `⓪ 지금 화면 — 법인별 인프라 (${VER} · 400)`, w: 400, h: 2075, src: '__BLOB_NARROW__', alt: '지금의 서비스 인벤토리 화면을 400px 폭으로 본 모습. 트리 대신 법인 · 폴더 고르기 상자가 있고 표가 아래로 이어진다.' },
];
if (OUT) {
  let blobs = {}; try { blobs = JSON.parse(fs.readFileSync(new URL('./blobs.json', import.meta.url), 'utf8')); } catch { /* 올리기 전 */ }
  for (const b of BOARDS) {
    const props = { $preview: { width: b.w, height: b.h } };
    if (b.tweak) props.region = { editor: 'boolean', default: false };
    const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<title>${b.title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link rel="stylesheet" href="${FONT}">
<style>
${css}
</style>
</helmet>
${body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='${JSON.stringify(props)}'>
${logicFor(b.init, b.cfg)}
</script>
</body>
</html>
`;
    fs.writeFileSync(OUT + '/' + b.file, html);
  }
  for (const b of SHOTS) {
    const src = blobs[b.src] || b.src;
    fs.writeFileSync(OUT + '/' + b.file, `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<title>${b.title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;background:#0a0e17}
</style>
</helmet>
<div style="width: ${b.w}px; height: ${b.h}px; overflow: hidden">
<img src="${src}" alt="${b.alt}" style="display: block; width: ${b.w}px; height: ${b.h}px">
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='${JSON.stringify({ $preview: { width: b.w, height: b.h } })}'>
class Component extends DCLogic {
renderVals() {
return {};
}
}
</script>
</body>
</html>
`);
  }
  // 캔버스 — 1행: 지금 | A안 | B안 · 2행: 지금(서비스 축) | A안(서비스) | A안(정리할 것) · 3행: 400px 셋 | 상태
  const Y2 = 1840; const Y3 = 3620;
  const pos = { 'Current.dc.html': [0, 0], 'Main.dc.html': [1520, 0], 'OptionB.dc.html': [3040, 0],
    'CurrentSvc.dc.html': [0, Y2], 'MainSvc.dc.html': [1520, Y2], 'MainTodo.dc.html': [3040, Y2],
    'CurrentNarrow.dc.html': [0, Y3], 'NarrowA.dc.html': [480, Y3], 'NarrowAOpen.dc.html': [960, Y3], 'States.dc.html': [1520, Y3] };
  const boards = {};
  for (const b of [...BOARDS, ...SHOTS]) { const [x, y] = pos[b.file]; boards[b.file] = { x, y, w: b.w, h: b.h, title: b.title }; if (b.fill) boards[b.file].expand = 'fill'; if (b.cfg && b.cfg.mode === 'app') boards[b.file].is_interactive = true; }
  const canvas = { v: 3, createdOnFiles: { v: 1, at: process.argv[3] }, title: '서비스 인벤토리 — 폴더 트리 탐색 시안', launch: { view: 'canvas' }, pages: [], boards,
    order: ['Main.dc.html', 'OptionB.dc.html', 'MainSvc.dc.html', 'MainTodo.dc.html', 'States.dc.html', 'NarrowA.dc.html', 'NarrowAOpen.dc.html', 'Current.dc.html', 'CurrentSvc.dc.html', 'CurrentNarrow.dc.html'],
    notes: {
      head: { x: 0, y: -300, text: `서비스 인벤토리 — 폴더 트리 탐색 시안 (지금 ${VER} · A안 · B안)`, kind: 'title1', maxW: 4480 },
      how: { x: -620, y: 0, w: 520, size: 'm', fill: 'blue', text: `보는 법\n\n· 첫 줄: 왼쪽부터 지금 화면(${VER}) → A안 → B안. 세 장 모두 같은 법인(ap-northeast-01)을 고르고 같은 폴더 둘을 펼친 모습입니다.\n· 둘째 줄: 서비스 축의 지금 화면 → A안에서 ‘서비스(전 법인)’ 을 고른 모습 → A안에서 법인의 ‘정리할 것’ 을 고른 모습.\n· 셋째 줄: 400px(지금 · A안 닫힘 · A안 열림) → A안 트리의 상태 6가지.\n· A안 · B안 · 400px 은 눌러 볼 수 있습니다(재생). 트리 노드를 누르면 오른쪽 내용이 바뀌고, 같은 노드를 다시 누르면 접힙니다. 찾기 칸 · ‘내 쓰기 범위만’ · 매트릭스/목록 탭 · 지역 접기도 동작합니다.\n· A안 아트보드의 조정(Tweaks)에 ‘지역으로 묶기’ 스위치가 있습니다.\n· 법인 · 서비스 · 숫자는 지금 화면 캡처와 같은 목(mock) 서버 데모 데이터입니다. 상태를 보이려고 br-sao-01(조회 전용) · me-uae-01(등록 해제) 두 곳에만 가상 상태를 입혔습니다.\n· 오른쪽 본문(표 · 카드)은 지금 화면을 간추려 그린 것입니다 — 두 안 모두 본문은 바꾸지 않습니다.` },
      ask: { x: -620, y: 1100, w: 520, size: 'm', fill: 'orange', text: '결정이 필요한 것\n\n① A안(탐색 전체를 한 트리로)과 B안(지금 구조 유지 · 트리 모양만) 중 어느 쪽으로 갈지\n② (A안) 법인 아래 ‘(미지정) 6’ 자리를 ‘정리할 것 8’ 로 바꿔도 되는지 — 미지정 대수 대신 그 법인의 정리할 건수 전체가 트리에 보입니다\n③ ‘내 쓰기 범위만’ 토글을 넣을지(첨부하신 화면의 My Teams 자리)\n④ 법인을 ‘지역으로 묶기’ 를 넣을지 — 넣는다면 기본이 켬인지 끔인지\n⑤ 법인 배지 ‘조회 전용’ · ‘못 읽음’ 을 새로 붙일지(‘해제’ 는 지금도 있음)\n⑥ (A안) ‘서비스(전 법인)’ 매트릭스가 트리 폭만큼 좁아집니다(1440 에서 보이는 법인 열이 13개쯤에서 8개쯤으로 — 시안으로 잰 추정) — 그대로 받아들일지, 트리를 접는 단추를 더할지(더한다면 그려서 다시 컨펌받겠습니다)\n⑦ 물리서버 폴더 화면의 트리도 같은 모양으로 바꿀지(같은 CSS 를 씁니다)\n\n두 안 모두 새 API 는 필요하지 않습니다(서버가 이미 주는 값).' },
    }, designSystems: [] };
  fs.writeFileSync(OUT + '/canvas.json', JSON.stringify(canvas, null, 1));
  fs.writeFileSync(OUT + '/boards.json', JSON.stringify(BOARDS.map(({ file, title, w, h, cfg }) => ({ file, title, w, h, interactive: cfg.mode === 'app' })), null, 1));
  console.log('built', [...BOARDS, ...SHOTS].map((b) => b.file).join(' '));
}
