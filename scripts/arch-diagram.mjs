#!/usr/bin/env node
/**
 * scripts/arch-diagram.mjs — 서비스 구성도 · 시스템 구성도 SVG 두 장을 만든다(docs/diagrams/*.svg · docs/ARCHITECTURE.md 1절이 싣는다).
 *
 *   node scripts/arch-diagram.mjs           # SVG 다시 쓰기
 *   node scripts/arch-diagram.mjs --check   # 최신인지 확인만
 *
 * - SVG 를 직접 고치지 말 것 — 아래 SERVICE · SYSTEM 배열을 고치고 다시 만든다(server/test/archDiagram.test.js 가 둘을 대조한다).
 * - 왜 정적 SVG 인가: GitHub 는 Markdown 안의 HTML · 스크립트를 실행하지 않는다. 바깥 글꼴도 못 부르므로 시스템 글꼴만 쓰고,
 *   글꼴마다 폭이 달라 상자 안쪽에 여유를 둔다.
 * - 상자의 경로(보조 글자)는 실제로 있어야 한다 — 같은 테스트가 확인한다. 화살표의 뜻이 맞는지는 사람이 코드로 확인한다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../server/src/util/isMainModule.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../docs/diagrams');

/** 색 — 이름1 바탕(그룹) · 2 상자 위 · 3 테두리 · 4 상자 아래 · T 그룹 이름. */
const LIGHT = {
  bg: '#f0e7fd', ink: '#1d1630', line: '#856ca6',
  blue: '#d9e2fc', blue2: '#eef2ff', blue3: '#9db0ea', blue4: '#cfd9f7', blueT: '#3d56a8',
  peach: '#f6e7da', peach2: '#fdf4ee', peach3: '#d9b295', peach4: '#efdbcc', peachT: '#8f5a2c',
  green: '#d8e8e1', green2: '#edf6f2', green3: '#9dc2b3', green4: '#cfe2da', greenT: '#2c6b54',
  sky: '#d3e8f3', sky2: '#ecf7fc', sky3: '#94c1d8', sky4: '#cbe2ee', skyT: '#22627f',
  pink: '#f8dae4', pink2: '#fdeef3', pink3: '#dfa3b8', pink4: '#f2d2dd', pinkT: '#98304f',
  ext2: '#e3dcff', ext3: '#a99be6', ext4: '#cdc3f6',
};

// 좌표는 손으로 맞춘 것이다.
//   그룹 g: [x, y, 폭, 높이, 색, 이름, 이름 들여쓰기]   상자 n: [id, x, y, 폭, 색, 이름, 보조, 높이]   (보조가 없으면 원)
//   선   e: [출발, 도착, 점들, 글자(\n 줄바꿈), 글자 위치, 글자 바탕색, 점선]
const H = 58;
const trunk = (to, y) => ['routes', to, [[1315, 91], [1362, 91], [1362, y], [1340, y]]];

export const SERVICE = {
  file: 'service-map.svg', size: [1410, 1070], title: '서비스 구성도',
  desc: '포탈 화면의 요청이 로그인 확인을 거쳐 라우터로 들어가고, 라우터는 메모리 스냅샷과 각 모듈의 저장값을 읽거나 운영 작업을 실행한다. 수집 모듈은 vCenter, iDRAC, 스토리지, 서버 OS에서 값을 읽고, 엣지는 결과를 중앙으로 보낸다.',
  g: [[20, 20, 592, 226, 'blue', '포탈 화면'], [690, 20, 650, 216, 'peach', 'API · 인증'], [20, 350, 835, 410, 'green', '인벤토리 · 모니터링', 116], [880, 350, 221, 410, 'sky', '엣지 연계'], [1135, 350, 243, 605, 'pink', '운영 작업']],
  n: [
    ['op', 84, 135, 42, 'blue', '운영자'], ['app', 195, 106, 160, 'blue', '포탈 셸', 'App.jsx'], ['views', 440, 56, 152, 'blue', '모니터링 화면', 'views/·console/'], ['tools', 440, 152, 152, 'blue', '특수 기능 화면', 'views/tools/'],
    ['api', 712, 62, 140, 'peach', 'API 클라이언트', 'web/src/api.js'], ['auth', 940, 62, 130, 'peach', '인증 · 권한', 'auth/'], ['routes', 1190, 62, 125, 'peach', 'API 라우터', 'routes/'], ['con', 910, 152, 180, 'peach', '원격 콘솔 중계', 'proxy/sshGateway.js'],
    ['ins', 40, 395, 150, 'green', '분석 · 예측', 'insights/'], ['store', 290, 395, 270, 'green', '공유 인벤토리 저장소', 'store.js (메모리 스냅샷)'], ['dev', 640, 395, 200, 'green', '스토리지·SAN·CVP·PDU', 'storage/·sanswitch/ 등'],
    ['met', 40, 535, 150, 'green', '지표 시계열', 'metrics/'], ['ipam', 290, 535, 140, 'green', 'IP 관리', 'ipam/'], ['alerts', 480, 535, 142, 'green', '알림 · 메일', 'alerts.js·mail/'], ['logs', 642, 535, 130, 'green', '이벤트 로그', 'logs/'],
    ['idrac', 40, 675, 150, 'green', '서버 하드웨어', 'idrac/'], ['srv', 290, 675, 175, 'green', '서버 OS 수집', 'bmusage/·focusmon/'], ['vc', 642, 675, 130, 'green', 'vCenter 연결', 'vcenter/'],
    ['col', 893, 395, 196, 'sky', '엣지 등록 · 호출', 'collector/'], ['edge', 893, 535, 196, 'sky', '엣지 포탈', 'agent/ (다른 서버)'], ['cen', 893, 675, 196, 'sky', '중앙 수신 · 잡 큐', 'central/·routes/central'],
    ['upg', 1150, 395, 190, 'pink', '업그레이드', 'upgrade/'], ['sec', 1150, 500, 190, 'pink', '비밀번호 · OS 보안', 'pwrotate/·ossec/'], ['clone', 1150, 605, 190, 'pink', 'VM 백업 · 복제', 'vmclone/'], ['bar', 1150, 800, 190, 'pink', 'Bareos 백업', 'bareos/'], ['vee', 1150, 880, 190, 'pink', 'Veeam 연동', 'veeam/'],
    ['xi', 40, 850, 150, 'ext', 'iDRAC · OME', '전력·온도·부품'], ['xv', 560, 850, 165, 'ext', 'vCenter · ESXi', '인벤토리·이벤트'], ['xs', 745, 850, 155, 'ext', '스토리지·스위치', '용량·포트·전력'], ['xb', 925, 800, 160, 'ext', 'Bareos 서버', 'Director·FD·SD'], ['xr', 925, 880, 160, 'ext', 'Veeam B&R', '백업 상태·실행'], ['xo', 1150, 990, 190, 'ext', '서버 OS', 'SSH 22·WinRM 5986'],
  ],
  e: [
    ['op', 'app', [[126, 135], [195, 135]], '접속', [157, 135], 'blue'], ['app', 'views', [[355, 126], [398, 126], [398, 85], [440, 85]], '모니터링', [398, 106], 'blue'], ['app', 'tools', [[355, 144], [398, 144], [398, 181], [440, 181]], '특수 기능', [398, 164], 'blue'],
    ['views', 'api', [[592, 85], [712, 85]], '데이터 조회', [651, 85], 'bg'], ['tools', 'api', [[592, 181], [782, 181], [782, 120]], '조회·작업', [651, 181], 'bg'],
    ['app', 'con', [[275, 164], [275, 226], [880, 226], [880, 181], [910, 181]], 'WebSocket', [651, 226], 'bg', 1], ['routes', 'con', [[1210, 120], [1210, 181], [1090, 181]], '티켓 발급', [1150, 181], 'peach'],
    ['api', 'auth', [[852, 91], [940, 91]], '/api 호출', [892, 91], 'peach', 1], ['auth', 'routes', [[1070, 91], [1190, 91]], '세션·OTP 통과', [1126, 91], 'peach'],
    ['routes', 'ins', [[1235, 120], [1235, 266], [80, 266], [80, 395]], '분석 요청', [300, 266], 'bg'], ['routes', 'store', [[1260, 120], [1260, 294], [425, 294], [425, 395]], '스냅샷 조회', [560, 294], 'bg'], ['routes', 'dev', [[1285, 120], [1285, 322], [740, 322], [740, 395]], '저장값 조회', [900, 322], 'bg'],
    trunk('upg', 424), trunk('clone', 634), trunk('bar', 829), trunk('vee', 909), [...trunk('sec', 529), '작업 실행', [1362, 294], 'bg'],
    ['ins', 'store', [[190, 415], [290, 415]], '참조', [237, 415], 'green'], ['ins', 'met', [[115, 453], [115, 535]], '추세 조회', [115, 492], 'green'], ['met', 'store', [[190, 564], [222, 564], [222, 438], [290, 438]], '표본 수집', [217, 520], 'green'], ['met', 'idrac', [[115, 593], [115, 675]], '서버 온도 표본', [115, 632], 'green'],
    ['store', 'idrac', [[305, 453], [305, 492], [260, 492], [260, 692], [190, 692]], '전력 반영', [260, 632], 'green'], ['store', 'ipam', [[360, 453], [360, 535]], 'IP 대장 생성', [368, 505], 'green'], ['alerts', 'store', [[520, 535], [520, 453]], '판정', [520, 497], 'green'],
    ['store', 'vc', [[455, 453], [455, 648], [670, 648], [670, 675]], '30초마다 수집', [560, 648], 'green'], ['logs', 'vc', [[725, 593], [725, 675]], '이벤트 수집', [728, 625], 'green'], ['srv', 'idrac', [[290, 718], [190, 718]], '사용률', [240, 718], 'green'],
    ['store', 'cen', [[546, 453], [546, 500], [868, 500], [868, 704], [893, 704]], '위임 VC 병합', [700, 500], 'green'],
    ['col', 'edge', [[991, 453], [991, 535]], '60초 pull·번들', [991, 492], 'sky', 1], ['edge', 'cen', [[944, 593], [944, 675]], '결과 push\n잡 인출', [944, 632], 'sky', 1], ['cen', 'edge', [[1042, 675], [1042, 593]], '조회·명령', [1042, 632], 'sky', 1], ['upg', 'col', [[1150, 424], [1089, 424]], '번들', [1120, 424], 'bg'],
    ['upg', 'sec', [[1245, 453], [1245, 500]], '작업 끝까지 대기', [1245, 474], 'pink'], ['bar', 'clone', [[1290, 800], [1290, 663]], '복원 마무리', [1290, 750], 'pink'], ['cen', 'bar', [[1089, 704], [1205, 704], [1205, 800]], '위임 작업 큐', [1190, 704], 'pink'],
    ['clone', 'vc', [[1150, 634], [1114, 634], [1114, 780], [745, 780], [745, 733]], '스냅샷·게스트 명령', [985, 780], 'bg'], ['sec', 'vc', [[1150, 529], [1114, 529], [1114, 780], [745, 780], [745, 733]]],
    ['idrac', 'xi', [[115, 733], [115, 850]], 'HTTPS 443', [115, 806], 'bg'], ['vc', 'xv', [[675, 733], [675, 850]], 'SOAP 우선·REST', [660, 815], 'bg'], ['dev', 'xs', [[812, 453], [812, 850]], 'REST·SSH', [822, 815], 'bg'],
    ['bar', 'xb', [[1150, 829], [1085, 829]], '9101', [1120, 829], 'bg'], ['vee', 'xr', [[1150, 909], [1085, 909]], '9419', [1120, 909], 'bg'],
    ['srv', 'xo', [[375, 733], [375, 1019], [1150, 1019]], '사용률·성능 SSH', [720, 1019], 'bg'], ['sec', 'xo', [[1340, 546], [1393, 546], [1393, 1019], [1340, 1019]]],
  ],
};

const X = (i) => 40 + i * 159;                                             // 법인 장비 8칸(폭 145)
const dev = (id, i, l, x = X(i) + 72) => ['edge', id, [[670, 617], [670, 668], [x, 668], [x, 745]], l, [x, 708], 'green'];
const svc = (id, y, l) => ['cen', id, [[890, 272], [940, 272], [940, y], [1100, y]], l, [1012, y], 'bg'];

export const SYSTEM = {
  file: 'system-map.svg', size: [1355, 912], title: '시스템 구성도',
  desc: '한국의 운영자가 중앙 포탈에 접속하고, 각 법인의 엣지 포탈이 로컬 장비에 접속해 결과를 중앙으로 보낸다. 담당 엣지가 없는 장비는 중앙이 직접 접속한다. Bareos와 Veeam 백업은 법인 안에서 실행된다.',
  g: [[20, 20, 230, 216, 'blue', '접속'], [430, 20, 480, 310, 'peach', '중앙 포탈 서버 · Rocky Linux 9'], [1085, 20, 250, 460, 'pink', '연동 서비스'], [36, 516, 1299, 376, 'green', ''], [28, 508, 1299, 376, 'green', ''], [20, 500, 1299, 376, 'green', '법인 한 곳 (대표 구성)']],
  n: [
    ['ext', 45, 62, 180, 'blue', '외부 포탈', '공개 API 이용'], ['br', 45, 156, 180, 'blue', '운영자 브라우저', '한국에서 접속'], ['hub', 45, 330, 180, 'ext', '서비스 허브', 'pyportal (별도)'],
    ['db', 450, 62, 140, 'peach', '시계열 · 이력', 'SQLite'], ['cfg', 600, 62, 140, 'peach', '설정 · 비밀값', 'CONFIG_DIR'], ['sec', 750, 62, 140, 'peach', 'OS 보안 판정', '별도 서비스 (선택)'], ['cen', 450, 236, 440, 'peach', '중앙 포탈', 'node server/src/index.js', 72],
    ['ad', 1100, 56, 220, 'pink', 'AD · LDAP', '사용자 인증'], ['mail', 1100, 126, 220, 'pink', '메일 · Slack · Webhook', '알림 발송'], ['llm', 1100, 196, 220, 'pink', 'LLM (Ollama)', 'AI 검색·질의응답 (선택)'], ['hap', 1100, 266, 220, 'pink', 'HAProxy · guacd', 'SSH·RDP 원격 접속'], ['nsx', 1100, 336, 220, 'pink', 'NSX · Horizon', '엣지 위임 없음'], ['gh', 1100, 406, 220, 'pink', 'GitHub Releases', '업그레이드 번들'],
    ['edge', 450, 545, 440, 'sky', '엣지 포탈', '중앙과 같은 코드, 역할만 다름', 72], ['ldb', 1050, 552, 190, 'sky', '로컬 DB · 설정', 'SQLite·JSON'],
    ['vee', X(0), 745, 145, 'ext', 'Veeam B&R', '백업 서버'], ['vc', X(1), 745, 145, 'ext', 'vCenter · ESXi', 'VM·호스트'], ['bar', X(2), 745, 145, 'ext', 'Bareos 서버', 'Director·FD·SD'], ['idr', X(3), 745, 145, 'ext', 'iDRAC · OME', '전력·온도·부품'], ['sto', X(4), 745, 145, 'ext', '스토리지', '용량·성능'], ['san', X(5), 745, 145, 'ext', 'SAN·CVP', '스위치 포트·장애'], ['os', X(6), 745, 145, 'ext', '서버 OS', 'Linux·Windows'], ['pdu', X(7), 745, 145, 'ext', 'PDU', '랙 전력·센서'],
  ],
  e: [
    ['ext', 'cen', [[225, 91], [410, 91], [410, 254], [450, 254]], 'API 키 · 4000', [322, 91], 'bg'], ['br', 'cen', [[225, 185], [388, 185], [388, 272], [450, 272]], 'HTTP(S)·WS 4000', [315, 185], 'bg'], ['br', 'hub', [[135, 214], [135, 330]], 'HTTP 8095', [135, 284], 'bg'],
    ['cen', 'db', [[520, 236], [520, 120]], '기록·조회', [520, 182], 'peach'], ['cen', 'cfg', [[670, 236], [670, 120]], '읽기·저장', [670, 182], 'peach'], ['cen', 'sec', [[820, 236], [820, 120]], '유닉스 소켓', [820, 182], 'peach'],
    svc('ad', 85, 'LDAP(S) 389·636'), svc('mail', 155, 'SMTP · HTTPS'), svc('llm', 225, 'HTTP 11434'), svc('hap', 295, 'TCP 20000+\n4822·SSH 22'), svc('nsx', 365, 'HTTPS 443'), svc('gh', 435, 'HTTPS 443'),
    ['edge', 'cen', [[570, 545], [570, 308]], '결과 push 4000\n설정·잡·번들 인출', [570, 410], 'bg'], ['cen', 'edge', [[770, 308], [770, 545]], '60초 pull·명령·번들 4000\n설치 SSH 22', [770, 410], 'bg'], ['edge', 'ldb', [[890, 581], [1050, 581]], '기록·조회', [968, 581], 'green'],
    dev('vee', 0, 'REST 9419'), dev('vc', 1, 'SOAP·REST 443', X(1) + 40), dev('bar', 2, '9101·SSH 22'), dev('idr', 3, 'HTTPS 443'), dev('sto', 4, '22·443·8080·8443'), dev('san', 5, 'SSH 22·HTTPS 443'), dev('os', 6, 'SSH 22·WinRM 5986'), dev('pdu', 7, 'SSH 22'),
    ['cen', 'site', [[450, 290], [330, 290], [330, 500]], '담당 엣지가 없으면\n중앙이 직접 접속', [330, 420], 'bg', 1],
    ['vee', 'vc', [[X(0) + 72, 803], [X(0) + 72, 843], [X(1) + 48, 843], [X(1) + 48, 803]], 'VM 백업', [X(0) + 144, 843], 'green'], ['bar', 'vc', [[X(2) + 72, 803], [X(2) + 72, 843], [X(1) + 96, 843], [X(1) + 96, 803]], 'FD 443·902', [X(1) + 168, 843], 'green'],
  ],
};

const COLORS = ['blue', 'peach', 'green', 'sky', 'pink', 'ext'];
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
/** 꺾이는 곳을 둥글게(반지름 9 · 짧은 구간은 절반까지). */
const curve = (p) => p.map((q, i) => {
  if (!i) return `M${q}`;
  if (i === p.length - 1) return `L${q}`;
  const near = (o) => { const d = Math.hypot(o[0] - q[0], o[1] - q[1]); const r = Math.min(9, d / 2); return [q[0] + (o[0] - q[0]) * r / d, q[1] + (o[1] - q[1]) * r / d]; };
  return `L${near(p[i - 1])}Q${q} ${near(p[i + 1])}`;
}).join('');

/** SVG 안쪽 조각 — 색은 `var(--이름)` 으로 둔다(정적 파일은 LIGHT 값으로 바꿔 쓴다). */
export function body(D, id) {
  const grad = COLORS.map((c) => `<linearGradient id="${id}-${c}" x2="0" y2="1"><stop style="stop-color:var(--${c}2)"/><stop offset="1" style="stop-color:var(--${c}4)"/></linearGradient>`).join('');
  const groups = D.g.map(([x, y, w, h, c, t, dx = 16]) => `<rect class="g" x="${x}" y="${y}" width="${w}" height="${h}" rx="16" style="fill:var(--${c});stroke:var(--${c}3)"/>${t && `<text class="gl" x="${x + dx}" y="${y + 26}" style="fill:var(--${c}T)">${esc(t)}</text>`}`);
  // 선을 먼저 다 그리고 글자를 나중에 얹는다 — 뒤에 그린 선이 앞 글자를 덮지 않게.
  const lines = D.e.map(([a, b, p, , , , dash]) => `<g class="e${dash ? ' d' : ''}" data-a="${a}" data-b="${b}"><path d="${curve(p)}" marker-end="url(#${id}-m)"/></g>`);
  const labels = D.e.filter((e) => e[3]).map(([a, b, , text, [x, y], c]) => {
    const rows = text.replace(/ · /g, '·').split('\n');                     // 글자 사이 빈칸으로 선이 비치지 않게 붙인다
    return `<g class="e" data-a="${a}" data-b="${b}">${rows.map((r, i) => `<text x="${x}" y="${y + 5 + (i - (rows.length - 1) / 2) * 18}" style="stroke:var(--${c})">${esc(r)}</text>`).join('')}</g>`;
  });
  const nodes = D.n.map(([n, x, y, w, c, t, s, h = H]) => `<g class="n" data-id="${n}">${s
    ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" style="fill:url(#${id}-${c});stroke:var(--${c}3)"/><text class="t" x="${x + 13}" y="${y + h / 2 - 4}">${esc(t)}</text><text class="s" x="${x + 13}" y="${y + h / 2 + 15}">${esc(s)}</text>`
    : `<circle cx="${x}" cy="${y}" r="${w}" style="fill:url(#${id}-${c});stroke:var(--${c}3)"/><text class="t" x="${x}" y="${y + 5}" text-anchor="middle">${esc(t)}</text>`}</g>`);
  return `<defs><marker id="${id}-m" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10z"/></marker>${grad}</defs>\n${[...groups, ...lines, ...labels, ...nodes].join('\n')}`;
}

export const STYLE = `.g,.n rect,.n circle{stroke-width:1.2}.gl{font-size:15px;font-weight:600}
.n rect,.n circle{filter:drop-shadow(0 2px 2px rgba(60,30,110,.2))}
.n text{fill:var(--ink)}.t{font-size:15.5px;font-weight:600}.s{font:12px ui-monospace,Menlo,Consolas,"Apple SD Gothic Neo","Malgun Gothic",monospace;opacity:.78}
.e path{fill:none;stroke:var(--line);stroke-width:1.8}.d path{stroke-dasharray:5 4}marker path{fill:var(--line)}
.e text{font-size:13.5px;font-weight:500;fill:var(--ink);paint-order:stroke;stroke-width:12px;stroke-linejoin:round;text-anchor:middle}`;

export function render(D) {
  const [w, h] = D.size;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="t d" font-family="'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR','Noto Sans CJK KR',sans-serif">
<title id="t">${esc(D.title)}</title><desc id="d">${esc(D.desc)}</desc>
<!-- scripts/arch-diagram.mjs 가 만든 파일 — 직접 고치지 말 것 -->
<style>${STYLE}</style>
<rect width="100%" height="100%" fill="var(--bg)"/>
${body(D, 'm')}
</svg>
`;
  return svg.replace(/var\(--(\w+)\)/g, (_, k) => LIGHT[k]);                // CSS 변수를 모르는 뷰어(librsvg 등)에서도 색이 나오게
}

function main() {
  const check = process.argv.includes('--check');
  for (const D of [SERVICE, SYSTEM]) {
    const file = path.join(OUT, D.file);
    if (!check) { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(file, render(D)); console.log(`[arch-diagram] wrote docs/diagrams/${D.file}`); continue; }
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== render(D)) { console.error(`[arch-diagram] docs/diagrams/${D.file} 이 최신이 아닙니다 — 'node scripts/arch-diagram.mjs' 를 실행하세요.`); process.exitCode = 1; }
  }
}

if (isMainModule(import.meta)) main();
