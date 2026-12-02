#!/usr/bin/env node
// scripts/ui-fit/realOsTables.cjs — '실제 OS 확인' 점검 카드(#/tools/real-os)의 표 폭 측정(v3.63.1 · 개발 도구 — 포탈 동작과 무관).
//
// 왜: 표 가로 넘침은 jsdom/SSR 이 재지 못한다(web realOsTableFit.test.jsx 는 구조만 고정). 그리고 Playwright 의 Chromium 은 기본으로
//   --hide-scrollbars 라 Windows 세로 스크롤 막대(15px)가 빠진 폭으로 잰다 — v3.63.1 1차 수정이 그 함정으로 '1280 맞음' 이라 했다가 반증에서 넘쳤다.
//   이 스크립트는 막대를 보이게 하고, 데모 데이터 · 현실 모양(FQDN 이름 · 못 읽음 · 부분 읽기 · 실제 커널) · 극단값(모든 수 다섯 자리 · 공백 없는 긴 글 · 구분 글자 없는 긴 판 · 긴 커널)을 응답에 끼워 넣어
//   폭 · 사이드바 상태마다 카드 안 표 10장의 '최소 내용 폭'(줄을 최대로 바꿨을 때의 폭)과 표 자리를 잰다.
//
// 쓰는 법(저장소 루트):
//   (cd web && npx vite build)
//   (cd server && mkdir -p tmp && CONFIG_DIR=tmp DATA_SOURCE=mock AUTH_ENABLED=false PORT=4797 node src/index.js &)   # 끝나면 PID 로 종료
//   node scripts/ui-fit/realOsTables.cjs [포트=4797] [폭 목록=1280,1300,1366,1369,1440,1548,1719,1920,400] [스크린샷 폴더]
// 결과: 줄마다 '데이터_폭(_col=사이드바 접음)' · 넘친 표 · 칸 밖으로 넘친 글 수 · 낱말 가운데 줄바꿈 수(예) · 표별 최소 내용 폭(여유) · 오류 수. 1280 이상에서 표가 넘치거나 데모 값의 낱말이 가운데서 갈리거나
//   어느 폭에서든 페이지가 가로로 넘치면 종료 코드 1. 400 같은 좁은 폭은 표 안 가로 스크롤이 정상이다(표 자리보다 넓어도 실패가 아니다).
// Playwright: 환경 변수 UI_FIT_PLAYWRIGHT(playwright 의 package.json 경로 — CI) → 클라우드 세션 전역 설치분(/opt/node22/lib/node_modules/playwright) 순.
//   Chromium: UI_FIT_CHROMIUM → /opt/pw-browsers/chromium(있으면) → Playwright 가 설치한 것. 모드는 UI_FIT_MODES(쉼표 — demo,real,extreme,extreme13).
//   UI_FIT_EXPECT_FONTS(쉼표 — 예 'Inter,WenQuanYi Zen Hei'): 그려진 글꼴에 그 이름이 없으면 실패(CI 가 준다). 세 번째 인자(스크린샷 폴더)에는 오류가 난 화면도 남긴다.
//   CI(.github/workflows/ci.yml 'ui-fit' 작업)가 v3.64.2 부터 이 스크립트를 돌린다 — 글꼴은 Inter · WQY 정흑(클라우드 세션과 같은 짝)을 깔고 잰다.
'use strict';
const fs = require('fs');
const { createRequire } = require('module');
const pwFrom = process.env.UI_FIT_PLAYWRIGHT || '/opt/node22/lib/node_modules/playwright/package.json';
const { chromium } = createRequire(pwFrom)('playwright');
const CHROMIUM = process.env.UI_FIT_CHROMIUM || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const MODES = (process.env.UI_FIT_MODES || 'demo,real,extreme,extreme13').split(',').map((x) => x.trim()).filter(Boolean);
// 반증 8회차 (C): 잘 모르는 모드 · 빈 목록은 아무것도 재지 않고 통과했다 — 멈춘다.
const KNOWN_MODES = new Set(['demo', 'real', 'extreme', 'extreme13']);
if (!MODES.length || MODES.some((m) => !KNOWN_MODES.has(m))) { console.error(`[ui-fit] UI_FIT_MODES 가 비었거나 모르는 모드가 있습니다: '${process.env.UI_FIT_MODES ?? ''}' — demo · real · extreme · extreme13 중에서 고르세요.`); process.exit(2); }
// 그려진 글꼴 확인(반증 8회차 (C) — 한글이 어느 글꼴로 그려졌는지 보지 않았다): 'Inter,WenQuanYi Zen Hei' 처럼 주면 첫 화면에서 라틴 · 한글 칸의 실제 글꼴(Chromium
//   CSS.getPlatformFontsForNode)에 그 이름이 있어야 한다. 주지 않으면 쓰인 글꼴을 출력만 한다.
const EXPECT_FONTS = (process.env.UI_FIT_EXPECT_FONTS || '').split(',').map((x) => x.trim()).filter(Boolean);
/** 카드에 있어야 하는 표(첫 머리글) — 응답이 비거나 표가 그려지지 않으면 '넘친 표 없음' 으로 통과하던 빈틈(반증 8회차 (C)). */
const MUST_HEADS = ['vCenter', '종류', '보고된 이름', '제품'];   // 수집 현황 · 분류 · 분류하지 못한 이름과 보고 그대로(둘 다 '보고된 이름') · 어플라이언스
const MIN_TABLES = 10;   // 원인 미상 분해 5 + 위 5(데모 응답 기준 — 이 스크립트는 목 서버만 잰다)

const PORT = process.argv[2] || '4797';
const WIDTHS = (process.argv[3] || '1280,1300,1366,1369,1440,1548,1719,1920,400').split(',').map(Number);
const SHOTS = process.argv[4] || '';

/** 극단값 — 출처별로 넣을 수 있는 최댓값. 게스트가 보낸 글자(표본 이름 · 배포판 · 판 · 커널 · 미분류 이름 · 판)와 OVF 제품 정보는 병적인 값까지(공백 · 구분 글자 없는 긴 글),
 *  vCenter API 판 · 판정 규칙이 만든 분류 판은 현실의 가장 긴 모양까지만(반증 4회차: 'V'×40 같은 도달할 수 없는 vCenter 판으로 재면 예산이 엉뚱한 칸에 묶인다).
 *  모든 수는 다섯 자리. 값의 근거는 docs/rules/vcenter.md v3.63.1. */
function extreme(j) {
  j.samples = (j.samples || []).map((r, i) => ({ ...r, count: 99999 - i, poweredOn: 99998 - i, vcenters: 30,
    ...(i === 0 ? { prettyName: 'openSUSE-Tumbleweed-Snapshot-20261130-Build-Very-Long-Token-Without-Spaces', architecture: 'Some Vendor Specific Architecture Name', bitness: 64 } : {}),
    ...(i === 1 ? { distroName: 'SUSELinuxEnterpriseServerForSAPApplicationsWithoutSpaces', familyName: null, distroVersion: '15.6.20261130.1234', architecture: `X86_64_${'x'.repeat(60)}` } : {}),
    ...(i === 2 ? { kernels: [{ value: '6.4.0-150600.23.25-default-very-long-kernel-string-without-breaks', count: 3 }, { value: 'x'.repeat(120), count: 99999 }], kernelsOmitted: 4, buildNumber: [{ value: '9'.repeat(40), count: 99999 }] } : {}),
    ...(i === 3 ? { distroVersion: '0x1A2B3C4D5E6F7A8B' } : {}), ...(i === 4 ? { distroVersion: '2'.repeat(120) } : {}), ...(i === 5 ? { distroVersion: '24.05.20240603.1234567' } : {}),
    ...(i === 6 ? { distroVersion: 'W'.repeat(40), kernels: [{ value: '6.8.0-45-lowlatency', count: 12 }, { value: '6.6.47-grsecurity-hardened', count: 3 }] } : {}), ...(i === 7 ? { distroVersion: '가'.repeat(40) } : {}) }));
  j.vcenters = (j.vcenters || []).map((v, i) => ({ ...v, name: i === 0 ? 'vcsa-very-long-fqdn-name-01.corp.subsidiary.example.com' : v.name,
    version: i === 1 ? '8.0.3.00300' : i === 2 ? '8.0.3.00500' : v.version,
    vms: 99000, templates: 999, poweredOn: 99996, toolsRunning: 99996, toolsUnread: 99995, tools112: 99994, detailed: 99993, vapp: 99992, cfgRead: 99000, managed: 99991 }));
  for (const k of j.classify?.kinds || []) {
    if (k.kind === 'ubuntu') k.name = 'Ubuntu Linux Long Kind Name For Testing';
    for (const v of k.versions || []) Object.assign(v, { count: 99999, poweredOn: 99998, appliance: 99997, configDiff: 99996, configUnread: 99995, version: k.kind === 'windows-server' ? 'LTSC 2021' : v.version });
  }
  if (j.classify?.unclassified) j.classify.unclassified = j.classify.unclassified.map((u) => ({ ...u, count: 99999, poweredOn: 99998, appliance: 99997, version: '7'.repeat(50), name: 'Kylin-Linux-Advanced-Server-Without-Spaces-Long' }));
  if (j.appliances) j.appliances = j.appliances.map((a, i) => ({ ...a, count: 99999, version: i === 0 ? '8.0.3.00300.123456' : 'Z'.repeat(70), name: i === 0 ? 'VeryLongApplianceProductNameWithoutAnySpacesAtAll' : a.name }));
  for (const d of ['vcenter', 'esxi', 'tools', 'hw', 'configFamily']) {
    if (Array.isArray(j.otherBreakdown?.[d])) j.otherBreakdown[d] = j.otherBreakdown[d].map((e, i) => ({ ...e, missing: 99999, reported: 99998, value: i === 0 && d !== 'vcenter' ? 'VeryLongDimensionValueWithoutSpaces-0123456789' : e.value }));
  }
  return j;
}

// 빌드가 소스보다 오래되면 옛 화면을 잰다 — 경고하고 멈춘다(반증 4회차 (d))
{
  const path = require('path');
  const root = path.resolve(__dirname, '../..');
  const dist = path.join(root, 'web/dist/index.html');
  const newest = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((m, e) => Math.max(m, e.isDirectory() ? newest(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).mtimeMs), 0);
  let built = 0;
  try { built = fs.statSync(dist).mtimeMs; } catch { /* 없으면 0 */ }
  const src = Math.max(newest(path.join(root, 'web/src')), ...['web/index.html', 'web/vite.config.js'].map((f) => { try { return fs.statSync(path.join(root, f)).mtimeMs; } catch { return 0; } }),
    (() => { try { return newest(path.join(root, 'web/public')); } catch { return 0; } })());
  if (!(built >= src)) { console.error('[ui-fit] web/dist 가 web 소스(src · index.html · vite.config.js · public)보다 오래됐습니다 — (cd web && npx vite build) 뒤에 다시 재세요.'); process.exit(2); }
}

/** 현실 모양 — 데모에 없는 운영의 모양(FQDN 이름 · Tools 못 읽음 · 구성 부분 읽기 · 실제 커널 이름)을 넣는다. 실패 조건은 데모와 같다(넘침 · 낱말 갈림 — 반증 5 · 6회차). */
function realistic(j) {
  const sites = ['kr-seoul', 'pl-warsaw', 'us-east', 'cn-shanghai', 'de-frankfurt'];
  j.vcenters = (j.vcenters || []).map((v, i) => ({ ...v, name: `vcsa0${i % 9}.${sites[i % sites.length]}.corp.example.com`,
    ...(i % 3 === 0 ? { toolsUnread: [3, 13, 120][i % 3 === 0 ? (i / 3) % 3 : 0] } : {}), ...(i % 4 === 0 && typeof v.cfgRead === 'number' ? { cfgRead: Math.max(1, v.cfgRead - 37) } : {}) }));
  const kernels = ['6.8.0-45-lowlatency', '5.14.0-427.13.1.el9_4.x86_64', '5.15.0-1068-azure', '6.6.47-grsecurity-hardened', '5.4.17-2136.330.7.1.el8uek.x86_64', '14.1-RELEASE-p5'];
  j.samples = (j.samples || []).map((r, i) => ({ ...r, kernels: [{ value: kernels[i % kernels.length], count: 12 + i }, ...(r.kernels || []).slice(0, 1)] }));
  return j;
}

let fontsChecked = false;
/** 실제로 그려진 글꼴 — 라틴 칸(vCenter 표 첫 칸)과 한글 칸(카드 제목)의 플랫폼 글꼴 이름(글리프 수 순). */
async function usedFonts(p) {
  const cdp = await p.context().newCDPSession(p);
  try {
    await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
    await p.evaluate(() => {
      const card = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes('VMware Tools 보고 수집 점검'));
      const ko = [...(card?.querySelectorAll('*') || [])].find((e) => e.children.length === 0 && /[가-힣]{3}/.test(e.textContent || ''));
      const vt = [...(card?.querySelectorAll('table') || [])].find((t) => (t.querySelector('thead th')?.textContent || '').trim().startsWith('vCenter'));
      const latin = vt?.querySelector('tbody td');
      ko?.setAttribute('data-uifit', 'ko'); latin?.setAttribute('data-uifit', 'latin');
    });
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    const out = {};
    for (const k of ['ko', 'latin']) {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `[data-uifit="${k}"]` });
      if (!nodeId) { out[k] = []; continue; }
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      out[k] = (fonts || []).sort((a, b) => b.glyphCount - a.glyphCount).map((f) => f.familyName);
    }
    return out;
  } finally { await cdp.detach().catch(() => {}); }
}

(async () => {
  // ⚠ 스크롤 막대를 보이게 — 기본(--hide-scrollbars)은 Windows 보다 15px 넓게 잰다
  const b = await chromium.launch({ ...(CHROMIUM ? { executablePath: CHROMIUM } : {}), args: ['--no-sandbox'], ignoreDefaultArgs: ['--hide-scrollbars'] });
  let fail = false;
  // extreme13: 극단값 + 브라우저 최소 글자 크기 13px(표 글자 11 ~ 12px 가 13px 로 커진다 — 반증 4회차)
  for (const mode of MODES) for (const w of WIDTHS) for (const collapsed of (w < 1200 ? [false] : [false, true])) {
    const p = await b.newPage({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 });
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    let swapped = 0;   // 응답을 바꿔 끼운 횟수 — real · extreme 인데 0 이면 데모 값을 잰 것이다(API 경로가 바뀌면 조용히 통과하던 빈틈 — 반증 8회차 (C))
    if (mode !== 'demo') await p.route('**/api/admin/os-scan/probe*', async (route) => { const r = await route.fetch(); const j = await r.json(); swapped++; await route.fulfill({ response: r, json: mode === 'real' ? realistic(j) : extreme(j) }); });
    await p.goto(`http://127.0.0.1:${PORT}/#/tools/real-os`);
    await p.waitForSelector('text=보고 그대로', { timeout: 60000 });
    await p.waitForTimeout(800);
    if (mode === 'extreme13') await p.addStyleTag({ content: '.card td, .card th, .card td * { font-size: max(13px, 1em) !important; }' });
    if (collapsed) {
      const cardW = () => p.evaluate(() => ([...document.querySelectorAll('.card')].find((c) => c.textContent.includes('VMware Tools 보고 수집 점검'))?.clientWidth || 0));
      const seat0 = await cardW();
      const c = p.getByText('접기', { exact: true }).first();
      if (await c.count()) { await c.click(); await p.waitForTimeout(400); } else errs.push('사이드바 접기 단추 없음');
      const seat1 = await cardW();
      if (!(seat1 > seat0)) errs.push(`사이드바가 접히지 않음(카드 폭 ${seat0} → ${seat1})`);
    }
    for (let k = 0; k < 8; k++) { const bt = p.locator('button:has-text("모두 보기")').first(); if (!(await bt.count())) break; await bt.click(); await p.waitForTimeout(150); }
    const r = await p.evaluate(() => {
      const card = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes('VMware Tools 보고 수집 점검'));
      const tables = [...card.querySelectorAll('table')].map((t) => {
        const wr = t.parentElement;
        const head = [...t.querySelectorAll('thead th')].map((h) => h.textContent.replace(/[↕↑↓]/g, '').trim())[0];
        let spill = 0;
        for (const td of t.querySelectorAll('tbody td')) if (td.scrollWidth > td.clientWidth + 1) spill++;
        // 낱말 가운데 줄바꿈 — 글 조각(텍스트 노드)의 낱말(공백 · 구분 글자 . - _ / : , 로 나눈 마디)이 두 줄에 걸치면 센다(반증 2 ~ 5회차의 '8.0.3.0030' ⏎ '0' · 'exampl' ⏎ 'e.com' 부류)
        const mid = [];
        const walker = document.createTreeWalker(t.querySelector('tbody') || t, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const txt = node.nodeValue || '';
          const re = /\(?[^\s.\-_/:,(]+[.\-_/:,]?/g;   // 구분 글자 뒤와 여는 괄호 앞은 줄바꿈 자리로 친다
          for (let m = re.exec(txt); m; m = re.exec(txt)) {
            if (m[0].length < 2) continue;
            const r = document.createRange();
            r.setStart(node, m.index); r.setEnd(node, m.index + m[0].length);
            const tops = new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top)));
            if (tops.size > 1) mid.push(m[0]);
          }
        }
        const sw0 = t.style.width, mw0 = t.style.minWidth;
        t.style.minWidth = '0px'; t.style.width = '1px';
        const minc = t.offsetWidth;   // 줄을 최대로 바꿨을 때의 폭
        t.style.width = sw0; t.style.minWidth = mw0;
        // 설명 줄(수 칸 둘째 줄 '못 읽음 N' · '읽은 N대 중')이 다시 갈렸는지 — 높이로 줄 수를 센다(반증 6 · 7회차: 낱말 갈림 검사는 공백에서의 갈림을 못 본다)
        let descWrap = 0;
        for (const d of t.querySelectorAll('td.right div.muted')) {
          const lh = parseFloat(getComputedStyle(d).lineHeight) || parseFloat(getComputedStyle(d).fontSize) * 1.4;
          if (Math.round(d.getBoundingClientRect().height / lh) > 1) descWrap++;
        }
        return { head, over: t.scrollWidth - wr.clientWidth, seat: wr.clientWidth, minc, spill, mid, descWrap };
      });
      const txt = document.body.innerText;
      return { tables, docSW: document.documentElement.scrollWidth, docCW: document.documentElement.clientWidth, bad: ['undefined', 'NaN', '[object'].filter((k) => txt.includes(k)) };
    });
    const tag = `${mode}_${w}${collapsed ? '_col' : ''}`;
    if (mode !== 'demo' && !swapped) errs.push('응답을 바꿔 끼우지 못했습니다(점검 API 경로 확인) — 데모 값을 잰 것입니다');
    const heads = r.tables.map((t) => t.head);
    if (r.tables.length < MIN_TABLES) errs.push(`표가 ${r.tables.length}장뿐입니다(${MIN_TABLES}장 이상이어야 한다 — 응답이 비었거나 그려지지 않음)`);
    for (const h of MUST_HEADS) if (!heads.includes(h)) errs.push(`'${h}' 머리글로 시작하는 표가 없습니다`);
    if (EXPECT_FONTS.length || !fontsChecked) {
      const used = await usedFonts(p);
      if (!fontsChecked) console.log('[ui-fit] 그려진 글꼴', JSON.stringify(used));
      fontsChecked = true;
      for (const f of EXPECT_FONTS) if (!Object.values(used).some((arr) => arr.includes(f))) errs.push(`그려진 글꼴에 '${f}' 가 없습니다(${JSON.stringify(used)})`);
    }
    const over = r.tables.filter((t) => t.over > 0);
    const spill = r.tables.reduce((a, t) => a + t.spill, 0);
    const mids = r.tables.flatMap((t) => t.mid);
    const descWrap = r.tables.reduce((a, t) => a + t.descWrap, 0);
    // 데모 · 현실 모양 값은 1280 이상에서 낱말 가운데 줄바꿈이 없어야 한다 — 극단값은 현실에 없는 긴 낱말이라 세기만 한다
    if ((mode === 'demo' || mode === 'real') && w >= 1280 && mids.length) fail = true;
    // 설명 줄('못 읽음 N' · '읽은 N대 중')은 데모 · 현실 모양 값(세 자리까지)에서 1280 이상이면 한 줄이어야 한다(반증 8회차 (C) — 세기만 하고 실패로 치지 않았다)
    if ((mode === 'demo' || mode === 'real') && w >= 1280 && descWrap) fail = true;
    if (r.docSW > r.docCW || errs.length || r.bad.length || (w >= 1280 && over.length)) fail = true;
    console.log(tag.padEnd(18), '문서', `${r.docSW}/${r.docCW}`, '넘친 표', over.length ? over.map((t) => `${t.head}:+${t.over}`).join(' ') : '없음', '칸 밖 글', spill, '낱말 갈림', mids.length ? `${mids.length}(${[...new Set(mids)].slice(0, 4).join(' ')})` : 0, '설명 줄 갈림', descWrap,
      '최소 내용 폭(여유)', r.tables.map((t, i) => `${i < 5 ? `분해${i}` : t.head}:${t.minc}(${t.seat - t.minc})`).join(' '), '오류', errs.length, r.bad.join(','));
    if (errs.length) console.log('   오류:', errs.slice(0, 5).join(' / '));
    if (SHOTS && ((w === 1280 || w === 1440 || w === 400) && !collapsed || errs.length)) await p.screenshot({ path: `${SHOTS}/${tag}.png`, fullPage: true });
    await p.close();
  }
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
