// 시안 빌드 — 공용 틀(body.html · style.css · logic.js) 하나에서 아트보드 5장을 만든다(A안 · B안 · 400px 둘 · 상태).
import fs from 'node:fs';
import { bodyHtml, cssSrc, logicSrc } from './tpl.mjs';
const SRC = new URL('.', import.meta.url).pathname; const OUT = process.argv[2];
const css = cssSrc(); const body = bodyHtml(); const logic = logicSrc();
const FONT = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&family=Noto+Sans+KR:wght@400;500;700;800&family=JetBrains+Mono:wght@400;500&display=swap';
const openA = { g: false, q: true, c: true, 'c:AE1': true, 'f:AE1:업무시스템': true };
const BOARDS = [
  { file: 'Main.dc.html', title: 'A안 — 탐색 전체를 한 트리로 (1440)', w: 1440, h: 1300, fill: true, cfg: { variant: 'A', narrow: false, mode: 'app', tag: 'A안 · 탐색 전체를 한 트리로' }, init: { sel: 'c:AE1', view: 'svc', axis: 'corp', open: openA, q: '', mine: false, nav: false }, tweak: true },
  { file: 'OptionB.dc.html', title: 'B안 — 지금 구조 유지 · 트리 모양만 (1440)', w: 1440, h: 1340, fill: true, cfg: { variant: 'B', narrow: false, mode: 'app', tag: 'B안 · 지금 구조 유지 · 트리 모양만' }, init: { sel: 'c:AE1', view: 'svc', axis: 'corp', open: { 'c:AE1': true, 'f:AE1:업무시스템': true }, q: '', mine: false, nav: false } },
  { file: 'States.dc.html', title: 'A안 트리 — 상태 · 선택 제안', w: 1440, h: 1930, fill: true, cfg: { variant: 'A', narrow: false, mode: 'states', tag: '상태 · 선택 제안' }, init: { sel: '', view: 'svc', axis: 'corp', open: {}, q: '', mine: false, nav: false } },
  { file: 'NarrowA.dc.html', title: 'A안 400px — 탐색은 접힌 막대', w: 400, h: 1650, cfg: { variant: 'A', narrow: true, mode: 'app', tag: 'A안 · 400px' }, init: { sel: 'c:AE1', view: 'svc', axis: 'corp', open: openA, q: '', mine: false, nav: false } },
  { file: 'NarrowAOpen.dc.html', title: 'A안 400px — 탐색을 펼친 모습', w: 400, h: 2220, cfg: { variant: 'A', narrow: true, mode: 'app', tag: 'A안 · 400px · 펼침' }, init: { sel: 'c:AE1', view: 'svc', axis: 'corp', open: openA, q: '', mine: false, nav: true } },
  { file: 'NarrowB.dc.html', title: 'B안 400px — 트리가 위에 쌓임(지금과 같음)', w: 400, h: 2230, cfg: { variant: 'B', narrow: true, mode: 'app', tag: 'B안 · 400px' }, init: { sel: 'c:AE1', view: 'svc', axis: 'corp', open: { 'c:AE1': true }, q: '', mine: false, nav: false } },
];
for (const b of BOARDS) {
  const props = { $preview: { width: b.w, height: b.h } };
  if (b.tweak) props.region = { editor: 'boolean', default: false };
  const js = logic.replace('__INIT__', JSON.stringify(b.init)).replace('__CFG__', JSON.stringify(b.cfg));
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
${js}
</script>
</body>
</html>
`;
  fs.writeFileSync(OUT + '/' + b.file, html);
}
// 지금 화면 캡처 3장(목 서버 시드 데이터) — 그림 한 장짜리 아트보드
const SHOTS = [
  { file: 'Current.dc.html', title: '⓪ 지금 화면 — 법인별 인프라 (v2.914.0 · 1440)', w: 1440, h: 1220, src: '/_blob/26fa6851744c38bf6d2a9e1a2e2d4757', alt: '지금의 서비스 인벤토리 화면 — 법인별 인프라 축. 왼쪽에 이모지 아이콘 트리, 오른쪽에 탭 다섯 개와 서비스 표.' },
  { file: 'CurrentSvc.dc.html', title: '⓪ 지금 화면 — 서비스별(전 법인) (1440)', w: 1440, h: 1045, src: '/_blob/a6151d83e0e9787e3dc704fce21d3967', alt: '지금의 서비스 인벤토리 화면 — 서비스별 축. 왼쪽에 전역 서비스 목록, 오른쪽에 커버리지 매트릭스.' },
  { file: 'CurrentNarrow.dc.html', title: '⓪ 지금 화면 — 법인별 인프라 (400)', w: 400, h: 2605, src: '/_blob/3f1c6d33880ac4a32c9ec4001c5f16ce', alt: '지금의 서비스 인벤토리 화면을 400px 폭으로 본 모습. 트리가 위에 쌓이고 표가 아래로 이어진다.' },
];
for (const b of SHOTS) {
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
<img src="${b.src}" alt="${b.alt}" style="display: block; width: ${b.w}px; height: ${b.h}px">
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
// 캔버스 색인 — 1행: 지금 | A안 | B안 · 2행: 지금(서비스 축) | 상태 | 400px 넷
const pos = { 'Current.dc.html': [0, 0], 'Main.dc.html': [1520, 0], 'OptionB.dc.html': [3040, 0],
  'CurrentSvc.dc.html': [0, 1460], 'States.dc.html': [1520, 1460], 'CurrentNarrow.dc.html': [3040, 1460], 'NarrowA.dc.html': [3520, 1460], 'NarrowAOpen.dc.html': [4000, 1460], 'NarrowB.dc.html': [4480, 1460] };
const boards = {};
for (const b of [...BOARDS, ...SHOTS]) { const [x, y] = pos[b.file]; boards[b.file] = { x, y, w: b.w, h: b.h, title: b.title }; if (b.fill) boards[b.file].expand = 'fill'; if (b.cfg && b.cfg.mode === 'app') boards[b.file].is_interactive = true; }
const canvas = { v: 3, createdOnFiles: { v: 1, at: process.argv[3] }, title: '서비스 인벤토리 — 폴더 트리 탐색 시안', launch: { view: 'canvas' }, pages: [], boards,
  order: ['Main.dc.html', 'OptionB.dc.html', 'States.dc.html', 'NarrowA.dc.html', 'NarrowAOpen.dc.html', 'NarrowB.dc.html', 'Current.dc.html', 'CurrentSvc.dc.html', 'CurrentNarrow.dc.html'],
  notes: {
    head: { x: 0, y: -300, text: '서비스 인벤토리 — 폴더 트리 탐색 시안 (지금 · A안 · B안)', kind: 'title1', maxW: 4480 },
    how: { x: -620, y: 0, w: 520, size: 'm', fill: 'blue', text: '보는 법\n\n· 왼쪽부터 지금 화면 → A안 → B안입니다. 아랫줄은 서비스 축의 지금 화면, A안 트리의 상태 6가지, 400px 폭 넷입니다.\n· A안 · B안 · 400px 은 눌러 볼 수 있습니다(재생). 트리 노드를 누르면 오른쪽 내용이 바뀌고, 같은 노드를 다시 누르면 접힙니다. 찾기 칸과 ‘내 쓰기 범위만’ 토글도 동작합니다.\n· A안 아트보드의 조정(Tweaks)에 ‘지역으로 묶기’ 스위치가 있습니다.\n· 법인 이름과 숫자는 전부 가상입니다. 지금 화면 캡처는 목(mock) 서버의 시드 데이터입니다.' },
    ask: { x: -620, y: 760, w: 520, size: 'm', fill: 'orange', text: '결정이 필요한 것\n\n① A안(탐색 전체를 한 트리로)과 B안(지금 구조 유지 · 트리 모양만) 중 어느 쪽으로 갈지\n② ‘내 쓰기 범위만’ 토글을 넣을지(스크린샷의 My Teams 자리)\n③ 법인 28곳을 ‘지역으로 묶기’ 를 넣을지 — 넣는다면 기본이 켬인지 끔인지\n\n본문(표 · 카드 · 큐)은 두 안 모두 지금 것 그대로이고, 새 API 는 필요하지 않습니다.' },
  }, designSystems: [] };
fs.writeFileSync(OUT + '/canvas.json', JSON.stringify(canvas, null, 1));
fs.writeFileSync(OUT + '/boards.json', JSON.stringify(BOARDS.map(({ file, title, w, h, cfg }) => ({ file, title, w, h, interactive: cfg.mode === 'app' })), null, 1));
console.log('built', [...BOARDS, ...SHOTS].map((b) => b.file).join(' '));
