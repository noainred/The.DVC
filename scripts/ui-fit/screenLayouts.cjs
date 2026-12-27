#!/usr/bin/env node
// scripts/ui-fit/screenLayouts.cjs — 화면 배치 회귀(v3.136 · 개발 도구 — 포탈 동작과 무관). 시안 대조(2026-12-25)에서 찾은 배치 결함과 반증에서 나온 것을 Chromium 으로 잰다.
//
// 왜: 표 넘침 · 줄바꿈 · 고정 위치 메뉴는 jsdom/SSR 단위 시험이 재지 못한다. 특히 물리서버 폴더 표는 v3.3.0 · v3.50 에 열을 하나씩 줄여 맞췄다가 데이터
//   (폴더 경로 · 긴 이름)가 바뀌자 다시 넘쳤다(세 번째 재발). 그래서 빈 목 데이터가 아니라 현실 모양의 값(3단 한글 폴더 경로 · 엣지 받는 길 · 긴 OS 이름)을 넣고 잰다.
//   선택자는 이번에 더한 클래스가 아니라 머리글 글자 · aria-label 로 잡는다 — 수정 전 판에도 같은 검사가 돌아야 A/B 가 된다(수정 전 판 262개 중 55개 틀림).
//
// 재는 것(하나라도 어기면 종료 코드 1):
//   ① 물리서버 폴더(#/tools/bm-folders) — 1440(사이드바 펼침 · 접음) · 1920: 법인 · 폴더를 고를 때마다 본 표가 상자보다 넓지 않다 · 호스트 이름 · 폴더 경로 낱말이
//      두 줄에 걸치지 않는다 · 칸 밖으로 나간 글이 없다. 1440 펼침은 모든 법인 뿌리를 잰다(잰 수 확인). 가장 나쁜 값(24자 · 46자 FQDN · 구분 글자 없는 32자 호스트 이름 · 상한보다 긴 한 낱말 폴더)도 따로.
//      폴더는 목 서버에 실제로 만든다(쓰기 op — /api/health 의 source 가 mock 이 아니면 멈춘다 · 이미 있으면 409 무시). 응답에는 엣지 받는 길 · 긴 OS 이름을 끼워 넣는다.
//   ② Monitoring 설정 연동(#/tools/svcmon-config/sync) — 1440: 미리보기 표가 상자보다 넓지 않다(마지막 열 '점검 위치' 가 보인다) · 400: 선택 단추와 그 글이 상자 밖으로 나가지 않는다.
//   ③ 실제 설치 OS VM 목록(#/tools/guestos/actual) — 1440 · 1280 · 400: OS 칸 낱말(영문 이름)이 두 줄에 걸치지 않는다('SUSE Linux Enterpr' ⏎ 'ise' 부류).
//   ④ 스냅샷 보류(#/tools/snapshots · 400): 표 위 탭 세 칸이 한 줄 · 높이 44px 이상 · 보류 카드와 남은 기간 트랙의 배경색이 다르다(트랙이 보인다).
//   ⑤ Monitoring 트리 우클릭 메뉴(#/svcmon) — 창 높이 360 ~ 900 · 아래 끝 · 오른쪽 끝 · 구석: 가장 긴 폴더 메뉴('폴더 삭제' 포함)가 스크롤 막대를 뺀 화면 안에 있고, 마지막 항목까지 닿고, 열린 뒤 미끄러지지 않는다.
//   ⑥ CVP › 광신호 › 추세(#/tools/cvp/optics · 추세) — 1440 · 1920: 이미 주의 이하 행의 예상 글(장애 임계까지 약 N주 · 12개월 등 가장 긴 모양)로도 표가 상자 안.
//   모든 화면: 페이지 가로 넘침 없음 · 페이지 오류(pageerror) 없음.
//
// 쓰는 법(저장소 루트):
//   (cd web && npx vite build)
//   (cd server && mkdir -p tmp && CONFIG_DIR=tmp DATA_SOURCE=mock AUTH_ENABLED=false PORT=4797 node src/index.js &)   # 끝나면 PID 로 종료
//   node scripts/ui-fit/screenLayouts.cjs [포트=4797] [스크린샷 폴더]
// UI_FIT_ONLY='③' 처럼 주면 그 구역만 잰다 · UI_FIT_CSS='<css>' 는 모든 화면에 CSS 를 덧붙인다(변이 검증 — 고친 규칙을 되돌려 검사가 틀림을 내는지). Playwright · Chromium 찾는 순서는 realOsTables.cjs 와 같다(UI_FIT_PLAYWRIGHT → 클라우드 세션 전역 설치분 · UI_FIT_CHROMIUM → /opt/pw-browsers/chromium).
// CI(.github/workflows/ci.yml 'ui-fit' 작업)가 realOsTables.cjs 뒤에 돌린다.
'use strict';
const fs = require('fs');
const { createRequire } = require('module');
const pwFrom = process.env.UI_FIT_PLAYWRIGHT || '/opt/node22/lib/node_modules/playwright/package.json';
const { chromium } = createRequire(pwFrom)('playwright');
const CHROMIUM = process.env.UI_FIT_CHROMIUM || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const PORT = process.argv[2] || '4797';
const SHOTS = process.argv[3] || '';
const ONLY = process.env.UI_FIT_ONLY || '';   // 예 '③' — 한 구역만(개발 중 다시 재기)
const BASE = `http://127.0.0.1:${PORT}`;
const DAY = 86_400_000;

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? '맞음' : '틀림'}  ${name}${detail ? ` — ${detail}` : ''}`); };

async function api(path, body) {
  const r = await fetch(`${BASE}/api${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  return { status: r.status, j };
}

/** 페이지 공통 — 오류 수집 · 스크롤 막대 보임(기본 --hide-scrollbars 는 Windows 보다 15px 넓게 잰다 — realOsTables.cjs) */
async function open(b, w, h, hash, setup) {
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  p.errs = [];
  p.on('pageerror', (e) => p.errs.push(e.message));
  // 변이 검증용 — UI_FIT_CSS 의 CSS 를 모든 화면에 덧붙인다(고친 규칙을 되돌려 이 검사가 실제로 틀림을 내는지 본다)
  //   반증 2회차 L-c: 화면별 CSS 조각은 늦게 읽혀 head 끝에 붙는다 — 덧붙인 style 이 그 앞에 있으면 같은 선택자 규칙에 진다(조용한 '변이 생존').
  //   head 에 무엇이 붙을 때마다 이 style 을 맨 끝으로 다시 옮긴다(옮겨도 이미 끝이면 아무것도 안 함 — 되먹임 없음).
  if (process.env.UI_FIT_CSS) await p.addInitScript((css) => {
    const st = document.createElement('style'); st.textContent = css;
    const keepLast = () => { if (document.head && document.head.lastElementChild !== st) document.head.appendChild(st); };
    document.addEventListener('DOMContentLoaded', () => { keepLast(); new MutationObserver(keepLast).observe(document.head, { childList: true }); });
  }, process.env.UI_FIT_CSS);
  if (setup) await setup(p);
  await p.goto(`${BASE}/#${hash}`);
  return p;
}
async function finish(p, tag) {
  const o = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`${tag} 페이지 가로 넘침 없음`, o <= 0, `${o}px`);
  check(`${tag} 페이지 오류 없음`, !p.errs.length, p.errs.slice(0, 2).join(' / '));
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/${tag.replace(/[^\w가-힣-]+/g, '_')}.png`, fullPage: false }).catch(() => {});
  await p.close();
}

/** 낱말 가운데 줄바꿈 — 칸의 글 전체(여러 글 조각을 이어서)에서 낱말(공백 · 구분 글자 . - _ / : , › 로 나눈 마디)이 두 줄에 걸치면 그 낱말을 돌려준다.
 *  글자마다 위치를 잰다 — <wbr> 이 낱말을 두 글 조각으로 나누면('Enterpr' <wbr> 'ise') 조각 안만 보는 방식은 갈림을 못 본다(A/B 에서 옛 결함을 놓쳤다).
 *  head 가 있으면 표마다 그 머리글 열만(반증 L6: 첫 표의 열 번호를 모든 표에 쓰지 않는다) · 없으면 sel 요소 전체. */
const midWordBreaks = ({ sel, head, allow = [] }) => {
  const out = []; const ok = new Set(allow);   // allow: 칸 상한보다 긴 한 낱말(끊기는 것이 맞다 — 가장 나쁜 값 검사에서만)
  const clean = (t) => t.replace(/[↕↑↓]/g, '').replace(/\s+/g, ' ').trim();
  for (const root of document.querySelectorAll(sel)) {
    let cells = [root];
    if (head != null) {
      const ci = [...root.querySelectorAll('thead th')].findIndex((th) => clean(th.textContent) === head || clean(th.textContent).startsWith(head));
      if (ci < 0) continue;
      cells = [...root.querySelectorAll('tbody tr')].map((tr) => tr.children[ci]).filter(Boolean);
    }
    for (const cell of cells) {
      let txt = ''; const tops = []; let parent = null;
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const v = node.nodeValue || '';
        // 부모가 바뀌면(다른 줄 div · 표지 span) 낱말을 잇지 않는다 — 같은 부모의 형제 조각(<wbr> 로 나뉜 'Enterpr' · 'ise')은 이어 본다
        if (parent && node.parentElement !== parent) { txt += '\u0000'; tops.push(null); }
        parent = node.parentElement;
        for (let i = 0; i < v.length; i += 1) {
          const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 1);
          const rc = [...r.getClientRects()].find((x) => x.width > 0);
          txt += v[i]; tops.push(rc ? Math.round(rc.top) : null);
        }
      }
      const re = /[^\s.\-_/:,›\u0000]+[.\-_/:,]?/g;
      for (let m = re.exec(txt); m; m = re.exec(txt)) {
        if (m[0].length < 2 || ok.has(m[0].replace(/[.\-_/:,]$/, ''))) continue;
        const t = new Set(tops.slice(m.index, m.index + m[0].length).filter((x) => x != null));
        if (t.size > 1) out.push(m[0]);
      }
    }
  }
  return out;
};
/** 칸 밖으로 나간 글 — 표 칸마다 글 조각의 사각형이 칸 좌우를 1px 넘게 벗어나면 그 글(반증 M4: 상한 상자 안의 긴 낱말이 옆 칸을 덮었는데 표 폭 · 낱말 검사로는 안 보였다) */
const cellOverflow = ({ sel }) => {
  const out = [];
  for (const t of document.querySelectorAll(sel)) {
    for (const td of t.querySelectorAll('tbody td')) {
      const cr = td.getBoundingClientRect();
      const walker = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!(node.nodeValue || '').trim()) continue;
        const r = document.createRange(); r.selectNodeContents(node);
        if ([...r.getClientRects()].some((x) => x.width > 0 && (x.right > cr.right + 1 || x.left < cr.left - 1))) { out.push(node.nodeValue.trim().slice(0, 40)); break; }
      }
    }
  }
  return out;
};

// ── ① 물리서버 폴더 ──────────────────────────────────────────────────────────────
/** 지금 고른 노드의 본 표('전력' 머리글이 있는 bmf-t)를 잰다 — 표가 상자 안 · 이름(과 폴더 경로) 낱말 갈림 없음 · 칸 밖으로 나간 글 없음 */
async function measureBmMain(p, tag, { pathWords = true, allowNames = [] } = {}) {
  const m = await p.evaluate(() => {
    const t = [...document.querySelectorAll('table.bmf-t')].find((x) => [...x.querySelectorAll('thead th')].some((th) => th.textContent.includes('전력'))); if (!t) return null;   // 클래스가 아니라 머리글로 찾는다(A/B — 옛 판에도 같은 표)
    document.querySelectorAll('[data-fit-main]').forEach((x) => x.removeAttribute('data-fit-main')); t.setAttribute('data-fit-main', '1');
    let box = t.parentElement; while (box && getComputedStyle(box).overflowX === 'visible') box = box.parentElement;
    const last = t.querySelector('thead th:last-child'); const br = box.getBoundingClientRect();
    return { sw: box.scrollWidth, cw: box.clientWidth, lastR: Math.round(last.getBoundingClientRect().right), boxR: Math.round(br.right), rows: t.querySelectorAll('tbody tr').length };
  });
  if (!m) { check(`${tag} 표`, false, "'전력' 열이 있는 표 없음"); return; }
  check(`${tag} 표가 상자 안(전력 열 보임)`, m.rows > 0 && m.sw <= m.cw + 1 && m.lastR <= m.boxR + 1, `표 ${m.sw} / 상자 ${m.cw} · 행 ${m.rows}`);
  const names = await p.evaluate(midWordBreaks, { sel: '[data-fit-main]', head: '이름', allow: allowNames });
  check(`${tag} 호스트 이름 낱말 갈림 없음(구분 글자 뒤에서만)`, !names.length, names.slice(0, 4).join(', '));
  if (pathWords) {
    const mids = await p.evaluate(midWordBreaks, { sel: '[data-fit-main]', head: '폴더' });   // 폴더 열이 없는 보기(하위 미포함 폴더)는 잴 것이 없다
    check(`${tag} 폴더 경로 낱말 갈림 없음`, !mids.length, mids.slice(0, 4).join(', '));
  }
  const over = await p.evaluate(cellOverflow, { sel: '[data-fit-main]' });
  check(`${tag} 칸 밖으로 나간 글 없음`, !over.length, over.slice(0, 3).join(' / '));
}
async function openBm(p, collapsed) {
  await p.waitForSelector('.bmf-tree', { timeout: 60000 }); await p.waitForTimeout(1200);
  if (collapsed) { const c = p.getByText('접기', { exact: true }).first(); if (await c.count()) { await c.click(); await p.waitForTimeout(400); } else p.errs.push('사이드바 접기 단추 없음'); }
  for (const t of await p.$$('.bmf-tree .bmf-tw[aria-label="펼치기"]')) { await t.click(); await p.waitForTimeout(60); }
  return p.$$eval('.bmf-tree .svcinv-tn .nm', (xs) => xs.map((x) => x.textContent));
}
const treeLabel = (names, corpName) => names.find((n) => n === corpName || n === String(corpName).replace(/^vcenter-/, ''));   // 트리는 'vcenter-' 를 뺀 이름
async function clickNode(p, names, nm) { const i = names.indexOf(nm); if (i < 0) return false; await (await p.$$('.bmf-tree .svcinv-tn'))[i].click(); await p.waitForTimeout(500); return true; }

async function bmFolders(b) {
  const d0 = (await api('/tools/bm-folders')).j;
  const corps = [...(d0.corps || [])].sort((a, c) => (c.bm || 0) - (a.bm || 0));
  const corp = corps[0];
  if (!corp) { check('① 물리서버 폴더 법인 있음', false, '응답에 법인이 없습니다'); return; }
  const C = corp.vcenterId;
  const FOLDERS = ['서울 1센터', '서울 1센터\\웹 서비스', '서울 1센터\\웹 서비스\\결제 프론트엔드', '대전 AI 센터', '대전 AI 센터\\GPU 학습 클러스터'];
  for (const path of FOLDERS) {
    const r = await api('/tools/bm-folders/op', { op: 'folder.add', corp: C, path });
    if (!(r.status === 200 || r.status === 409)) check(`① 폴더 만들기 ${path}`, false, `${r.status} ${r.j.reason || ''}`);
  }
  const keys = (d0.servers || []).filter((s) => s.corp === C && s.kind === 'bm').map((s) => s.key);
  const parts = [[0, 20, FOLDERS[2]], [20, 35, FOLDERS[1]], [35, 50, FOLDERS[4]], [50, 60, FOLDERS[0]]];
  for (const [a, z, path] of parts) if (keys.slice(a, z).length) await api('/tools/bm-folders/op', { op: 'assign', keys: keys.slice(a, z), corp: C, path });
  const NOSEP_NAME = 'BMHANADBPRODSEOULCLUSTERNODE0001';   // 32자 · 구분 글자 없음
  // 엣지 받는 길 · 긴 OS 이름(위임 수집 법인의 현실 모양) — 응답만 바꾼다. long 이면 긴 호스트 이름 · 상한보다 긴 한 낱말 폴더도(반증 M3 · M4 — 가장 나쁜 값)
  const swapWith = (long) => async (p) => {
    p.swapped = 0;
    await p.route(/\/api\/tools\/bm-folders(\?.*)?$/, async (rt) => {
      if (rt.request().method() !== 'GET') return rt.fallback();
      const res = await rt.fetch(); const j = await res.json(); p.swapped++;
      (j.servers || []).forEach((s, i) => {
        if (s.corp !== C) return;
        if (i % 3 === 0) { s.src = 'edge'; s.agent = 'edge-kr-south-collector-01'; }
        if (i % 4 === 0 && s.hw) s.hw = { ...s.hw, os: { name: 'Red Hat Enterprise Linux Server release 8.10 (Ootpa)', ver: '8.10' } };
        if (long === 'nosep') { if (i % 5 === 3) s.name = NOSEP_NAME; return; }   // 반증 2회차 L-b: 구분 글자가 없는 긴 이름 — 접을 자리가 없어 이름 폭 상한(130px)에서 끊겨야 한다
        if (!long) return;
        if (i % 5 === 1) s.name = 'bm-ap-northeast-hanadb01';
        if (i % 5 === 2) s.name = 'bm-kr-south-oracle-rac-node01.corp.example.com';
        if (i % 7 === 3) { s.path = '서울 1센터\\PRODUCTION_ORACLE_RAC_CLUSTER_SEOUL01'; s.place = 'manual'; }
      });
      return rt.fulfill({ response: res, json: j });
    });
  };
  // 가. 실제로 만든 3단 폴더 — 법인 · 폴더마다
  for (const [w, collapsed] of [[1440, false], [1440, true], [1920, false]]) {
    const tag = `① 물리서버 폴더 ${w}${collapsed ? ' 사이드바 접음' : ''}`;
    const p = await open(b, w, 900, '/tools/bm-folders', swapWith(false));
    const names = await openBm(p, collapsed);
    check(`${tag} 응답 바꿔 끼움`, p.swapped > 0, `${p.swapped}회`);
    for (const nm of [treeLabel(names, corp.name) || corp.name, '서울 1센터', '웹 서비스', '결제 프론트엔드', '대전 AI 센터', 'GPU 학습 클러스터']) {
      if (!(await clickNode(p, names, nm))) { check(`${tag} 트리에 '${nm}'`, false, '노드 없음'); continue; }
      await measureBmMain(p, `${tag} [${nm}]`);
    }
    // 반증 M3: 법인 하나만 재면 그 법인 이름 길이에만 맞는다 — 1440 펼침(가장 좁은 기준)은 모든 법인 뿌리를 잰다
    if (w === 1440 && !collapsed) {
      let measured = 0; const miss = [];
      for (const c of corps.slice(1)) {
        const nm = treeLabel(names, c.name);
        if (!nm || !(await clickNode(p, names, nm))) { miss.push(c.name); continue; }
        measured += 1;
        await measureBmMain(p, `${tag} [${nm}]`);
      }
      // 반증 2회차 L-d: 트리 이름 규칙이 바뀌어 법인을 못 찾으면 조용히 건너뛰었다 — 잰 수를 확인한다
      check(`${tag} 모든 법인 뿌리를 쟀다`, measured === corps.length - 1, `${measured} / ${corps.length - 1}${miss.length ? ` · 못 찾음 ${miss.slice(0, 3).join(', ')}` : ''}`);
    }
    await finish(p, tag);
  }
  // 나. 가장 나쁜 값 — 긴 호스트 이름(24자 · FQDN 46자) · 상한보다 긴 한 낱말 폴더(긴 낱말은 상한에서 끊기는 것이 맞아 경로 낱말 검사는 뺀다)
  // 다. 구분 글자가 없는 32자 이름 — 실제로 만든 3단 폴더와 함께(이 이름만 낱말 끊김 허용).
  //   ⚠ 이 이름과 '상한보다 긴 한 낱말 폴더' 를 한 화면에 함께 두면 1440(사이드바 펼침)에서 표가 넘친다(864 / 807 — 이름 칸 159 + 폴더 칸 184).
  //   이름 상한을 72px 로 줄이면 맞지만 흔한 이름 마디(12자 'oraclerac01-')까지 낱말 가운데서 끊긴다 — 15자 이하 Windows 이름 · 흔한 마디를 지키는 쪽을 골랐다(타협 · docs/rules/idrac-server.md).
  for (const [mode, label, allowNames, pathWords] of [[true, '긴 이름', [], false], ['nosep', '구분 글자 없는 긴 이름', [NOSEP_NAME], true]]) {
    for (const w of [1440, 1920]) {
      const tag = `① 물리서버 폴더 ${label} ${w}`;
      const p = await open(b, w, 900, '/tools/bm-folders', swapWith(mode));
      const names = await openBm(p, false);
      check(`${tag} 응답 바꿔 끼움`, p.swapped > 0, `${p.swapped}회`);
      const nm = treeLabel(names, corp.name) || corp.name;
      if (await clickNode(p, names, nm)) await measureBmMain(p, `${tag} [${nm}]`, { pathWords, allowNames });
      else check(`${tag} 트리에 '${nm}'`, false, '노드 없음');
      await finish(p, tag);
    }
  }
}

// ── ② Monitoring 설정 연동 ───────────────────────────────────────────────────────
async function svcmonSync(b) {
  {
    const tag = '② 설정 연동 1440 미리보기';
    const p = await open(b, 1440, 900, '/tools/svcmon-config/sync');
    await p.waitForSelector('.tv-list-head button', { timeout: 60000 }); await p.waitForTimeout(1000);
    await p.locator('.tv-list-head button').first().click(); await p.waitForTimeout(300);
    await p.getByRole('button', { name: /^선택 \d+건 등록…$/ }).click(); await p.waitForTimeout(500);
    await p.getByRole('button', { name: '미리보기', exact: true }).click();
    await p.waitForFunction(() => [...document.querySelectorAll('table.tv-table')].some((t) => [...t.querySelectorAll('thead th')].some((th) => th.textContent.includes('점검 위치'))), null, { timeout: 60000 }); await p.waitForTimeout(500);
    const m = await p.evaluate(() => {
      const t = [...document.querySelectorAll('table.tv-table')].find((x) => [...x.querySelectorAll('thead th')].some((th) => th.textContent.includes('점검 위치')));   // 머리글로(A/B)
      let box = t.parentElement; while (box && getComputedStyle(box).overflowX === 'visible') box = box.parentElement;
      const last = t.querySelector('thead th:last-child');
      return { sw: box.scrollWidth, cw: box.clientWidth, lastR: Math.round(last.getBoundingClientRect().right), boxR: Math.round(box.getBoundingClientRect().right), head: last.textContent.trim(), rows: t.querySelectorAll('tbody tr').length };
    });
    check(`${tag} 표가 상자 안('${m.head}' 열 보임)`, m.sw <= m.cw + 1 && m.lastR <= m.boxR + 1, `표 ${m.sw} / 상자 ${m.cw} · 행 ${m.rows}`);
    check(`${tag} 행이 있다`, m.rows > 0, `${m.rows}행`);
    await finish(p, tag);
  }
  {
    const tag = '② 설정 연동 400 선택 단추';
    const p = await open(b, 400, 900, '/tools/svcmon-config/sync');
    await p.waitForSelector('.tv-list-head button', { timeout: 60000 }); await p.waitForTimeout(1000);
    const m = await p.locator('.tv-list-head button').first().evaluate((el) => {
      const box = el.closest('.tv-w').getBoundingClientRect(); const r = el.getBoundingClientRect();
      const rg = document.createRange(); rg.selectNodeContents(el); const tr = [...rg.getClientRects()].filter((x) => x.width > 0);
      return { r: Math.round(r.right), l: Math.round(r.left), boxR: Math.round(box.right), boxL: Math.round(box.left), text: el.textContent.slice(0, 30),
        textR: tr.length ? Math.round(Math.max(...tr.map((x) => x.right))) : null, sw: el.scrollWidth, cw: el.clientWidth };
    });
    check(`${tag}이 상자 안`, m.r <= m.boxR && m.l >= m.boxL, `단추 ${m.l}~${m.r} · 상자 ${m.boxL}~${m.boxR} · '${m.text}…'`);
    // 반증 2회차 N2: 단추는 max-width 에 막혀 상자 안에 남고 글만 밖으로 나갈 수 있다(white-space 만 되돌린 변이 — 글 오른쪽 399 / 상자 361) — 글 사각형도 본다
    check(`${tag} 글이 단추 · 상자 안(접힘)`, m.textR != null && m.textR <= Math.min(m.r, m.boxR) + 1 && m.sw <= m.cw + 1, `글 오른쪽 ${m.textR} · 단추 ${m.r} · 상자 ${m.boxR} · scrollWidth ${m.sw} / ${m.cw}`);
    await finish(p, tag);
  }
}

// ── ③ 실제 설치 OS VM 목록 ───────────────────────────────────────────────────────
async function guestOs(b) {
  const swap = async (p) => {
    p.swapped = 0;
    await p.route(/\/api\/tools\/guest-os\/actual-vms(\?.*)?$/, async (rt) => {
      const res = await rt.fetch(); const j = await res.json(); p.swapped++;
      // 목 데이터의 'SUSE Linux Enterprise Server 15 SP5' 는 그대로 둔다(옛 결함이 그 값에서 'Enterpr' ⏎ 'ise' 로 보였다 — 덮어쓰면 A/B 가 옛 결함을 놓친다).
      //   없으면 첫 행에 넣고, SUSE 가 아닌 행 몇 개에 긴 영문 이름을 더한다.
      const items = j.items || [];
      if (!items.some((r) => /SUSE/.test(r.os || ''))) { const r0 = items.find((r) => r.os); if (r0) Object.assign(r0, { os: 'SUSE Linux Enterprise Server', version: '15 SP5' }); }
      const names = ['SUSE Linux Enterprise Server for SAP Applications', 'Microsoft Windows Server 2022 Datacenter', 'Red Hat Enterprise Linux', 'Oracle Linux Server'];
      let k = 0;
      for (const r of items) { if (k >= names.length) break; if (r.os && !/SUSE/.test(r.os)) { r.os = names[k]; k += 1; } }
      return rt.fulfill({ response: res, json: j });
    });
  };
  for (const w of [1440, 1280, 400]) {   // 400: 표가 상자 안에서 가로로 밀리고 칸이 최소 폭 — 낱말 갈림이 가장 잘 드러나는 자리(1440 · 1280 은 데이터에 따라 칸이 넉넉해 옛 결함도 안 보였다 — A/B)
    const tag = `③ 실제 설치 OS ${w}`;
    const p = await open(b, w, 900, '/tools/guestos/actual', swap);
    await p.waitForSelector('table.v3-table tbody tr', { timeout: 60000 }); await p.waitForTimeout(800);
    check(`${tag} 응답 바꿔 끼움`, p.swapped > 0, `${p.swapped}회`);
    const ci = await p.evaluate(() => [...document.querySelectorAll('table.v3-table thead th')].findIndex((th) => th.textContent.includes('실제 OS')));
    check(`${tag} 'OS' 열 있음`, ci >= 0, `열 ${ci}`);
    if (ci >= 0) {
      const mids = await p.evaluate(midWordBreaks, { sel: 'table.v3-table', head: '실제 OS' });   // 표마다 그 머리글 열(반증 L6)
      check(`${tag} OS 칸 낱말 갈림 없음`, !mids.length, mids.slice(0, 4).join(', '));
    }
    await finish(p, tag);
  }
}

// ── ④ 스냅샷 보류 400 ────────────────────────────────────────────────────────────
function holdsFixture() {
  const now = Date.now();
  const row = (o) => ({ writable: true, why: null, cluster: null, snapshotCount: null, snapGB: null, days: null, heldName: o.vmName, ...o });
  const rows = [
    row({ vcenterId: 'vc-kr-south', vmId: 'vm-9001', vmName: 'erp-app-02', vcName: 'vcenter-kr-south-01', corpId: 'dc:kr', corpName: 'Seoul 법인', state: 'has', snapshotCount: 3, snapGB: 120, days: 41, reason: 'ERP 패치 롤백 대비', by: 'kim.ops', at: now - 20 * DAY, until: now + 40 * DAY }),
    row({ vcenterId: 'vc-kr-south', vmId: 'vm-9002', vmName: 'db-ap-0133', vcName: 'vcenter-kr-south-01', corpId: 'dc:kr', corpName: 'Seoul 법인', state: 'none', snapshotCount: 0, reason: '분기 결산 전 유지', by: 'park.sys', at: now - 12 * DAY, until: now + 4 * DAY }),
    row({ vcenterId: 'vc-eu-central', vmId: 'vm-9003', vmName: 'tmp-restore-eu-07', vcName: 'vcenter-eu-central-01', corpId: 'dc:de', corpName: 'Frankfurt 법인', state: 'gone', reason: '복원 검증용', by: 'lee.dba', at: now - 30 * DAY, until: now + 60 * DAY }),
  ];
  return { ok: true, holds: rows, unreadable: false, daysMax: 90, max: 2000, total: rows.length };
}
async function snapshots(b) {
  const tag = '④ 스냅샷 보류 400';
  const p = await open(b, 400, 900, '/tools/snapshots', async (pg) => {
    await pg.route('**/api/tools/snapshots/holds**', (rt) => (rt.request().method() === 'GET' ? rt.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(holdsFixture()) }) : rt.abort()));
  });
  const TABS = '[role="group"][aria-label="지금 있는 것 · 정리된 것 · 보류"]';   // 클래스가 아니라 aria-label 로(A/B)
  await p.waitForSelector(`${TABS} button`, { timeout: 60000 }); await p.waitForTimeout(800);
  await p.locator(`${TABS} button`, { hasText: '보류' }).first().click(); await p.waitForTimeout(800);
  const m = await p.evaluate((sel) => {
    const bs = [...document.querySelectorAll(`${sel} button`)].map((x) => x.getBoundingClientRect());
    const card = document.querySelector('.snp-hcard'); const track = card?.querySelector('.snp-track');
    return { n: bs.length, tops: [...new Set(bs.map((r) => Math.round(r.top)))], minH: Math.min(...bs.map((r) => r.height)), widths: bs.map((r) => Math.round(r.width)),
      cardBg: card ? getComputedStyle(card).backgroundColor : null, trackBg: track ? getComputedStyle(track).backgroundColor : null };
  }, TABS);
  check(`${tag} 탭 세 칸이 한 줄`, m.n === 3 && m.tops.length === 1, `탭 ${m.n} · 윗변 ${m.tops.join(',')} · 폭 ${m.widths.join(',')}`);
  check(`${tag} 탭 높이 44px 이상`, m.minH >= 44, `${Math.round(m.minH)}px`);
  check(`${tag} 남은 기간 트랙이 카드와 다른 색`, m.cardBg && m.trackBg && m.cardBg !== m.trackBg, `카드 ${m.cardBg} · 트랙 ${m.trackBg}`);
  await finish(p, tag);
}

// ── ⑤ Monitoring 트리 우클릭 메뉴 ────────────────────────────────────────────────
async function svcmonCtx(b) {
  // 아래 끝 · 오른쪽 끝(반증 L1: 오른쪽 끝에서 연 메뉴가 세로 스크롤 막대 아래로 들어갔다 — 화면 폭은 스크롤 막대를 뺀 clientWidth 로 잰다)
  for (const [w, h, edge] of [[1440, 900, 'bottom'], [1366, 768, 'bottom'], [1280, 600, 'bottom'], [1280, 360, 'bottom'], [1440, 900, 'right'], [1366, 768, 'corner']]) {   // 360: 메뉴가 창보다 크다 — 메뉴 안에서 스크롤
    const tag = `⑤ Monitoring 우클릭 메뉴 ${w}×${h} ${edge === 'bottom' ? '아래 끝' : edge === 'right' ? '오른쪽 끝' : '오른쪽 아래 구석'}`;
    const p = await open(b, w, h, '/svcmon');
    await p.waitForSelector('.pc-tree-row', { timeout: 60000 }); await p.waitForTimeout(800);
    // 폴더 줄(대상 줄이 아닌 것) — 메뉴가 가장 길다(폴더 이름 변경 · 삭제까지). 누른 자리를 화면 끝으로 준다(트리 길이와 무관하게 가장 나쁜 자리)
    const opened = await p.evaluate((ed) => {
      const rows = [...document.querySelectorAll('.pc-tree-row')].filter((r) => r.offsetParent && r.querySelector('.pc-tree-label') && !r.querySelector('.pc-tree-label.leaf'));   // 대상 줄은 .leaf
      const row = rows[rows.length - 1];   // 가장 깊은 폴더 — 최상위가 아니어야 '폴더 이름 변경 · 삭제' 까지 나온다
      if (!row) return false;
      const rc = row.getBoundingClientRect(); const de = document.documentElement;
      const x = ed === 'bottom' ? Math.round(rc.left + 40) : de.clientWidth - 4;
      const y = ed === 'right' ? Math.round(rc.top + 4) : de.clientHeight - 12;
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
      // 반증 2회차 L-a: 열린 직후(두 프레임 뒤) 자리 — 폭이 left 에 따라 바뀌면 메뉴가 몇 프레임 동안 미끄러진다
      return new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => {
        const el = document.querySelector('.pc-ctx'); const r = el && el.getBoundingClientRect();
        res(r ? { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width) } : { none: true });
      })));
    }, edge);
    check(`${tag} 폴더 줄에서 열림`, !!opened && !opened.none);
    await p.waitForTimeout(400);
    const m = await p.evaluate(() => {
      const el = document.querySelector('.pc-ctx'); if (!el) return null;
      const de = document.documentElement;
      const r = el.getBoundingClientRect(); const items = [...el.querySelectorAll('.pc-ctx-item')];
      const last = items[items.length - 1]; last?.scrollIntoView({ block: 'nearest' });
      const lr = last?.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), vh: de.clientHeight, vw: de.clientWidth,
        n: items.length, hasDel: items.some((x) => x.textContent.includes('폴더 삭제')), lastText: last?.textContent.trim().slice(0, 12),
        lastIn: !!lr && lr.top >= r.top - 1 && lr.bottom <= r.bottom + 1 && lr.bottom <= de.clientHeight };
    });
    if (!m) { check(`${tag} 메뉴`, false, '.pc-ctx 없음'); await finish(p, tag); continue; }
    // 반증 L6: 가장 긴 메뉴(폴더 이름 변경 · 삭제까지)를 연 것인지부터 — 짧은 메뉴로 재면 넘침이 안 보인다
    check(`${tag} 가장 긴 메뉴('폴더 삭제' 포함)`, m.hasDel, `항목 ${m.n}`);
    check(`${tag} 메뉴가 화면 안(스크롤 막대 제외)`, m.top >= 0 && m.bottom <= m.vh && m.left >= 0 && m.right <= m.vw, `위 ${m.top} · 아래 ${m.bottom} / ${m.vh} · 좌우 ${m.left}~${m.right} / ${m.vw}`);
    check(`${tag} 마지막 항목('${m.lastText}')까지 닿는다`, m.lastIn, `항목 ${m.n}`);
    check(`${tag} 열린 뒤 움직이지 않는다`, !!opened && Math.abs(opened.left - m.left) <= 1 && Math.abs(opened.top - m.top) <= 1 && Math.abs(opened.width - (m.right - m.left)) <= 1,
      `두 프레임 뒤 ${opened?.left}/${opened?.top} 폭 ${opened?.width} → 0.4초 뒤 ${m.left}/${m.top} 폭 ${m.right - m.left}`);
    await finish(p, tag);
  }
}

// ── ⑥ CVP › 광신호 › 추세 — 이미 주의 이하 행의 예상 글(반증 M1) ─────────────────────
async function cvpOptics(b) {
  const swap = async (p) => {
    p.swapped = 0;
    await p.route(/\/api\/tools\/cvp\/optics\/trend(\?.*)?$/, async (rt) => {
      const res = await rt.fetch(); const j = await res.json(); p.swapped++;
      const now = Date.now();
      // 목 데이터의 'already' 행은 far · short · flat 뿐이라 날짜가 붙는 글이 안 보였다 — 가장 긴 글이 되는 모양으로 바꿔 끼운다
      const al = (j.trend?.rows || []).filter((r) => r.state === 'already');
      const looks = [{ faultState: 'eta', faultEta: now + 19 * DAY }, { faultState: 'eta', faultEta: now + 364 * DAY }, { faultState: 'eta', faultEta: now + 3 * DAY },
        { faultState: 'flat' }, { faultState: 'nolimit', faultDbm: null, faultEta: null }, { faultState: 'far', faultEta: now + 900 * DAY }];
      al.forEach((r, i) => Object.assign(r, looks[i % looks.length], { perMonth: -2.1 }));
      p.already = al.length;
      return rt.fulfill({ response: res, json: j });
    });
  };
  // 1280 은 재지 않는다 — 이 표는 STable minWidth 1000 이라 1280(사이드바 펼침 · 상자 943)에서는 수정 전부터 넘친다(기준 판 1007 / 943 — 별건)
  for (const w of [1440, 1920]) {
    const tag = `⑥ 광신호 추세 ${w}`;
    const p = await open(b, w, 900, '/tools/cvp/optics', swap);
    await p.waitForSelector('[role="group"][aria-label="보기"] button', { timeout: 60000 });
    await p.locator('[role="group"][aria-label="보기"] button', { hasText: '추세' }).first().click();
    await p.waitForFunction(() => [...document.querySelectorAll('table')].some((t) => [...t.querySelectorAll('thead th')].some((th) => th.textContent.trim().startsWith('예상'))), null, { timeout: 90000 });
    await p.waitForTimeout(600);
    check(`${tag} 응답 바꿔 끼움(이미 주의 이하 ${p.already ?? 0}행)`, p.swapped > 0 && p.already > 0, `${p.swapped}회`);
    const m = await p.evaluate(() => {
      const t = [...document.querySelectorAll('table')].find((x) => [...x.querySelectorAll('thead th')].some((th) => th.textContent.trim().startsWith('예상')));
      let box = t.parentElement; while (box && getComputedStyle(box).overflowX === 'visible') box = box.parentElement;
      const last = t.querySelector('thead th:last-child');
      const pills = [...t.querySelectorAll('tbody tr')].map((tr) => tr.lastElementChild.textContent.trim()).filter((x) => x.startsWith('장애 임계까지') || x.startsWith('이미 주의'));
      return { sw: box.scrollWidth, cw: box.clientWidth, lastR: Math.round(last.getBoundingClientRect().right), boxR: Math.round(box.getBoundingClientRect().right), pills: [...new Set(pills)].slice(0, 6) };
    });
    check(`${tag} 표가 상자 안('예상' 열 보임)`, m.sw <= m.cw + 1 && m.lastR <= m.boxR + 1, `표 ${m.sw} / 상자 ${m.cw} · 글 ${m.pills.join(' | ')}`);
    await finish(p, tag);
  }
}

(async () => {
  // ① 은 목 서버에 폴더를 실제로 만든다(쓰기) — 목(mock) 서버가 아니면 아무것도 하지 않고 끝낸다(반증 L6)
  const h = await api('/health').catch(() => ({ status: 0, j: {} }));
  if (h.j.source !== 'mock') { console.error(`[ui-fit] ${BASE} 는 목(mock) 서버가 아닙니다(source=${h.j.source ?? h.status}) — 쓰기를 하므로 멈춥니다.`); process.exit(2); }
  const b = await chromium.launch({ ...(CHROMIUM ? { executablePath: CHROMIUM } : {}), args: ['--no-sandbox'], ignoreDefaultArgs: ['--hide-scrollbars'] });
  for (const [name, fn] of [['① 물리서버 폴더', bmFolders], ['② 설정 연동', svcmonSync], ['③ 실제 설치 OS', guestOs], ['④ 스냅샷 보류', snapshots], ['⑤ Monitoring 메뉴', svcmonCtx], ['⑥ 광신호 추세', cvpOptics]]) {
    if (ONLY && !name.includes(ONLY)) continue;
    try { await fn(b); } catch (e) { check(`${name} 실행`, false, String(e?.message || e).split('\n')[0]); }
  }
  await b.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n[ui-fit] 화면 배치 ${results.length}개 중 틀림 ${bad.length}`);
  process.exit(bad.length || !results.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
