/**
 * v3.91.1 — 로컬 수집 프로세스는 **중앙 서버 전용**(법인 엣지에서는 새로 넘기지 못한다 · 되돌리기만).
 *
 * 왜(2026-12-16 설계 조사 중 발견 — v3.91.0 결함): 엣지에서 vCenter 를 로컬 수집 프로세스에 넘기면 스냅샷에서 collectSource 'site' 가 되고
 *   엣지의 중앙 전송은 'site' 를 건너뛴다(agent/inventoryPush.js) — 그 vCenter 가 중앙에서 조용히 오래됨이 된다. 또 설치 스크립트가 엣지 portal.env 에
 *   CENTRAL_TOKEN 을 만들어 넣으면 보내는 토큰 순서(AGENT_CENTRAL_TOKEN || CENTRAL_TOKEN || EDGE_TOKEN)에서 EDGE_TOKEN 을 가린다.
 *
 * 고정하는 것:
 *  - 판정은 '위로 올리는 중앙이 있는가'(config.agent.centralUrl) 하나 — 공백은 없음.
 *  - 엣지: 새로 넘기는 요청은 **아무것도 바꾸기 전에** 409(같은 요청의 되돌리기도 하지 않는다) · 되돌리기만 담긴 요청은 통과.
 *  - 엣지 + 설치 안 됨: '설치하세요' 가 아니라 엣지 사유. 사유 글에 중앙 주소를 싣지 않는다.
 *  - 상태 응답의 edge · edgeReason · 라우트가 409 와 사유를 그대로 내보낸다(실제 핸들러 호출).
 *  - 전제가 살아 있는가: 엣지 전송이 'site' 를 건너뛴다(이 줄이 사라지면 가드의 근거가 바뀐 것 — 가드를 다시 볼 것).
 *  - 설치 스크립트: enable 은 엣지 판정을 CENTRAL_TOKEN 생성 · 폴더 생성 · 포탈 재시작보다 먼저 하고, 판정 함수는 주석 · 빈 값 · 따옴표를 바르게 읽는다.
 *  - (반증 1회차 — 재현) 스크립트는 portal.env 에 키 줄이 없어도 죽지 않는다(v3.91.0 은 메시지 없이 exit 1) · status 는 수집 프로세스가 응답하지 않아도
 *    끝까지 간다 · 엣지 안내(edge_note)는 엣지에서만, 스크립트가 넣었던 CENTRAL_TOKEN 표지가 있으면 지우는 길을 말한다 · disable 거절도 안내부터.
 *  - (반증 1회차) 엣지의 부분 되돌리기 통과 · 설정 폴더가 없으면 '되돌리기만 됩니다' 가 아니라 못 되돌리는 이유와 다른 길.
 */
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lc3911-'));
const central = path.join(root, 'etc');
fs.mkdirSync(central);
process.env.CONFIG_DIR = central;
delete process.env.CENTRAL_URL;            // 상위 셸 값이 '엣지' 로 만들지 않게(이 시험이 스스로 바꾼다)
delete process.env.LOCAL_COLLECTOR_DIR;
const COL = `${central}-collector`;

const { config } = await import('../src/config.js');
const reg = await import('../src/vcenter/registry.js');
const lc = await import('../src/localCollector/assign.js');
const { registerLocalCollector } = await import('../src/routes/admin/localCollector.js');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const UPSTREAM = 'https://central.corp.example:4000';

const mkCollector = () => {
  fs.rmSync(COL, { recursive: true, force: true });
  fs.mkdirSync(COL);
  fs.writeFileSync(path.join(COL, 'portal.env'), 'LOCAL_COLLECTOR=1\nAGENT_NAME=local-collector\nPORT=4100\n');
};
const colIds = () => JSON.parse(fs.readFileSync(path.join(COL, 'vcenters.json'), 'utf8')).vcenters.map((v) => v.id);
const mode = (id) => reg.loadRegistry().find((v) => v.id === id)?.collectMode;
const asEdge = (url = UPSTREAM) => { config.agent.centralUrl = url; };
const asCentral = () => { config.agent.centralUrl = ''; };

test('준비 — 등록부에 vCenter 둘 · 중앙(올릴 곳 없음)에서는 예전처럼 넘겨진다', () => {
  for (const id of ['vc-a', 'vc-b']) assert.equal(reg.addVcenter({ id, name: id, host: `https://${id}.corp`, username: 'svc', password: `pw-${id}` }).ok, true);
  mkCollector();
  asCentral();
  assert.equal(lc.hasUpstreamCentral(), false);
  const s0 = lc.localCollectorStatus();
  assert.deepEqual({ edge: s0.edge, edgeReason: s0.edgeReason }, { edge: false, edgeReason: null });
  const r = lc.setLocalCollectorVcenters(['vc-a']);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(mode('vc-a'), 'site');
  assert.deepEqual(colIds(), ['vc-a']);
});

test('판정 — 올릴 중앙이 있으면 엣지 · 공백뿐이면 아니다', () => {
  asEdge('   ');
  assert.equal(lc.hasUpstreamCentral(), false);
  asEdge();
  assert.equal(lc.hasUpstreamCentral(), true);
});

test('엣지 — 상태가 edge 와 사유를 싣고, 이미 넘긴 것은 그대로 보인다(되돌릴 수 있게)', () => {
  asEdge();
  const s = lc.localCollectorStatus();
  assert.equal(s.edge, true);
  assert.equal(s.edgeReason, lc.EDGE_REFUSAL);
  assert.equal(s.configured, true);
  assert.equal(s.vcenters.find((v) => v.id === 'vc-a').assigned, true);
  assert.ok(!JSON.stringify(s).includes('central.corp.example'), '상태 응답에 중앙 주소를 싣지 않는다');
});

test('엣지 — 새로 넘기기는 409, 아무것도 바뀌지 않는다', () => {
  asEdge();
  const r = lc.setLocalCollectorVcenters(['vc-a', 'vc-b']);
  assert.deepEqual({ ok: r.ok, status: r.status, reason: r.reason }, { ok: false, status: 409, reason: lc.EDGE_REFUSAL });
  assert.ok(!r.reason.includes('central.corp.example'), '사유 글에 중앙 주소를 싣지 않는다');
  assert.deepEqual(colIds(), ['vc-a']);
  assert.equal(mode('vc-b'), 'direct');
  assert.equal(mode('vc-a'), 'site');
});

test('엣지 — 되돌리기와 새로 넘기기가 섞인 요청은 통째로 거절(부분 적용 없음)', () => {
  asEdge();
  const r = lc.setLocalCollectorVcenters(['vc-b']);          // vc-a 되돌림 + vc-b 새로
  assert.equal(r.status, 409);
  assert.equal(mode('vc-a'), 'site', '거절된 요청이 vc-a 를 먼저 direct 로 되돌리면 안 된다');
  assert.deepEqual(colIds(), ['vc-a']);
  assert.equal(mode('vc-b'), 'direct');
});

test('엣지 — 되돌리기만 담긴 요청은 통과한다(이미 넘긴 것을 풀 수 있어야 한다)', () => {
  asEdge();
  const r = lc.setLocalCollectorVcenters([]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.removed, ['vc-a']);
  assert.equal(mode('vc-a'), 'direct');
  assert.deepEqual(colIds(), []);
  assert.equal(lc.setLocalCollectorVcenters(['vc-a']).status, 409, '되돌린 뒤 다시 넘기기도 거절');
  assert.equal(mode('vc-a'), 'direct');
});

test('엣지 — 부분 되돌리기도 통과한다(둘 중 하나만 풀기)', () => {
  asCentral();
  assert.equal(lc.setLocalCollectorVcenters(['vc-a', 'vc-b']).ok, true);
  asEdge();
  const r = lc.setLocalCollectorVcenters(['vc-a']);            // vc-b 만 되돌림 — 새로 넘기는 것 없음
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.removed, ['vc-b']);
  assert.deepEqual({ a: mode('vc-a'), b: mode('vc-b') }, { a: 'site', b: 'direct' });
  assert.deepEqual(colIds(), ['vc-a']);
  assert.equal(lc.setLocalCollectorVcenters([]).ok, true);
});

test('엣지 + 설치 안 됨 — 설치하라고 안내하지 않고 엣지 사유를 말한다', () => {
  asEdge();
  fs.rmSync(COL, { recursive: true, force: true });
  const r = lc.setLocalCollectorVcenters(['vc-a']);
  assert.deepEqual({ status: r.status, reason: r.reason }, { status: 409, reason: lc.EDGE_REFUSAL });
  // 되돌리기만 담긴 요청(빈 목록): 폴더가 없으면 무엇을 넘겼는지 모른다 — '되돌리기만 됩니다' 라고 하지 않고 못 되돌리는 이유와 다른 길을 말한다.
  const back = lc.setLocalCollectorVcenters([]);
  assert.deepEqual({ ok: back.ok, status: back.status, reason: back.reason }, { ok: false, status: 409, reason: lc.EDGE_REVERT_NO_DIR });
  assert.match(lc.EDGE_REVERT_NO_DIR, /vCenter 등록·관리/);
  assert.ok(!lc.EDGE_REVERT_NO_DIR.includes('`'));
  const s = lc.localCollectorStatus();
  assert.deepEqual({ edge: s.edge, configured: s.configured }, { edge: true, configured: false });
  asCentral();
  assert.match(lc.setLocalCollectorVcenters(['vc-a']).reason, /local-collector\.sh enable/, '중앙에서는 예전 안내 그대로');
});

test('라우트 — 실제 PUT 핸들러가 엣지에서 409 와 사유를 내보내고, GET 이 edge 를 싣는다', async () => {
  mkCollector();
  const handlers = {};
  const router = { get: (p, ...h) => { handlers[`GET ${p}`] = h.at(-1); }, put: (p, ...h) => { handlers[`PUT ${p}`] = h.at(-1); } };
  registerLocalCollector(router);
  const call = async (key, body) => {
    const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await handlers[key]({ body, user: { username: 'owner' }, ip: '127.0.0.1' }, res);
    return res;
  };
  asEdge();
  const put = await call('PUT /local-collector/vcenters', { vcenterIds: ['vc-a'] });
  assert.equal(put.code, 409);
  assert.deepEqual({ ok: put.body.ok, reason: put.body.reason }, { ok: false, reason: lc.EDGE_REFUSAL });
  assert.equal(mode('vc-a'), 'direct');
  const get = await call('GET /local-collector', undefined);
  assert.equal(get.body.edge, true);
  assert.equal(get.body.edgeReason, lc.EDGE_REFUSAL);
  asCentral();
});

test('전제 — 엣지의 중앙 전송은 위임(site) vCenter 를 건너뛴다(이 줄이 바뀌면 가드의 근거를 다시 볼 것)', () => {
  const src = fs.readFileSync(path.resolve(HERE, '../src/agent/inventoryPush.js'), 'utf8');
  assert.match(src, /vc\.collectSource === 'site'\) continue;/);
});

test('설치 스크립트 — enable 은 엣지 판정을 토큰 생성 · 폴더 생성 · 재시작보다 먼저 한다', () => {
  const sh = fs.readFileSync(path.join(REPO, 'packaging/offline/local-collector.sh'), 'utf8');
  assert.equal(spawnSync('bash', ['-n', path.join(REPO, 'packaging/offline/local-collector.sh')]).status, 0);
  const gm = /^is_edge && die /m.exec(sh);                    // 줄 머리 — 주석 처리된 줄(#is_edge …)은 거절이 아니다
  assert.ok(gm, 'enable 에 엣지 거절이 있어야 한다(주석이 아닌 줄)');
  const guard = gm.index;
  for (const later of ["CENTRAL_TOKEN=%s", 'install -d -m 0750', '-eq 1 ]] && systemctl restart vmware-portal', 'systemctl daemon-reload']) {
    const at = sh.indexOf(later);
    assert.ok(at > guard, `엣지 거절은 '${later}' 보다 먼저여야 한다`);
  }
  // status · disable 분기는 거절보다 앞에서 끝난다(엣지에서도 상태를 보고 끌 수 있어야 한다) — 그리고 되돌리는 길을 안내한다.
  assert.ok(sh.indexOf('if [[ "$cmd" == status ]]') < guard && sh.indexOf('if [[ "$cmd" == disable ]]') < guard);
  assert.equal(sh.split('\n').filter((l) => /^\s*edge_note\s*$/.test(l)).length, 3, 'status · disable(거절할 때 · 끈 뒤)이 엣지 안내를 부른다');
  // disable 이 넘긴 것 때문에 거절할 때도 엣지 안내가 die 보다 먼저 나온다.
  const dis = sh.slice(sh.indexOf('if [[ "$cmd" == disable ]]'), guard);
  assert.ok(dis.indexOf('edge_note') > 0 && dis.indexOf('edge_note') < dis.indexOf('die "넘긴 vCenter'), 'disable 거절 전에 엣지 안내');
});

// 스크립트에서 함수 정의를 떼어 같은 옵션(set -euo pipefail)으로 돌린다 — root · systemd 없이 동작을 본다.
const SH = fs.readFileSync(path.join(REPO, 'packaging/offline/local-collector.sh'), 'utf8');
const oneLine = (name) => { const l = SH.split('\n').find((x) => x.startsWith(`${name}() {`)); assert.ok(l, `${name} 정의`); return l; };
const block = (name) => { const a = SH.indexOf(`\n${name}() {\n`); assert.ok(a >= 0, `${name} 정의`); const b = SH.indexOf('\n}\n', a); return SH.slice(a + 1, b + 2); };
const runSh = (body, args = []) => spawnSync('bash', ['-c', `set -euo pipefail\n${body}`, 'x', ...args], { encoding: 'utf8' });
const envFile = (text) => { const f = path.join(root, `penv-${Math.random().toString(36).slice(2)}`); fs.writeFileSync(f, text); return f; };

test('설치 스크립트 — portal.env 에 키 줄이 없어도 대입이 스크립트를 끝내지 않는다(v3.91.0: 메시지 없이 exit 1)', () => {
  const f = envFile('PORT=4000\n');
  const r = runSh(`${oneLine('envget')}\nA="$(envget CENTRAL_TOKEN "$1")"\nB="$(envget SECRETS_KEY "$1")"\nC="$(envget PORT "$1")"\nD="$(envget PORT /nonexistent/x)"\necho "A=[$A] B=[$B] C=[$C] D=[$D]"`, [f]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'A=[] B=[] C=[4000] D=[]');
  // 스크립트 안의 모든 `$(envget …)` 대입이 이 함수에 기댄다 — 다른 grep 파이프로 값을 읽는 대입을 새로 만들지 않았는지.
  const risky = SH.split('\n').filter((l) => /="\$\(grep /.test(l) && !/\|\| true\)"/.test(l));
  assert.deepEqual(risky, [], 'set -euo pipefail 아래 grep 대입은 || true 로 받는다');
});

test('설치 스크립트 — status 는 수집 프로세스가 응답하지 않아도 끝까지 가고 엣지 안내를 낸다', () => {
  const pre = `CENV="$1"; COL_DIR="$2"; PORT=4100; UNIT=vmware-portal-collector\nsystemctl() { return 3; }\ncurl() { return 7; }\n${oneLine('envget')}\n${oneLine('is_edge')}\n${block('edge_note')}\n${block('status')}\nstatus`;
  const col = path.join(root, 'nocol');
  const edge = runSh(pre, [envFile('CENTRAL_URL=http://central:4000\n'), col]);
  assert.equal(edge.status, 0, edge.stderr);
  assert.match(edge.stdout, /\(응답 없음\)/);
  assert.match(edge.stdout, /== 넘긴 vCenter/);
  assert.match(edge.stdout, /이 서버는 법인 엣지입니다/);
  const cen = runSh(pre, [envFile('PORT=4000\n'), col]);
  assert.equal(cen.status, 0, cen.stderr);
  assert.match(cen.stdout, /== 넘긴 vCenter/);
  assert.ok(!cen.stdout.includes('법인 엣지'), '중앙에서는 엣지 안내가 없다');
});

test('설치 스크립트 — 엣지 안내는 스크립트가 넣었던 CENTRAL_TOKEN 표지가 있으면 지우는 길을 말한다', () => {
  // 표지 글자는 스크립트가 실제로 써 넣는 줄에서 가져온다(안내의 grep 문구와 어긋나면 이 시험이 잡는다).
  const wrote = /printf '\\n(# [^\\]*local-collector\.sh: [^\\]*)\\nCENTRAL_TOKEN=%s\\n'/.exec(SH);
  assert.ok(wrote, '스크립트가 CENTRAL_TOKEN 을 넣을 때 쓰는 주석 줄');
  const pre = `CENV="$1"\n${oneLine('envget')}\n${oneLine('is_edge')}\n${block('edge_note')}\nedge_note`;
  const withMark = runSh(pre, [envFile(`CENTRAL_URL=http://central:4000\nEDGE_TOKEN=e\n\n${wrote[1]}\nCENTRAL_TOKEN=abc\n`)]);
  assert.equal(withMark.status, 0, withMark.stderr);
  assert.match(withMark.stdout, /CENTRAL_TOKEN 이 남아 있습니다/);
  const noMark = runSh(pre, [envFile('CENTRAL_URL=http://central:4000\nEDGE_TOKEN=e\n')]);
  assert.match(noMark.stdout, /이 서버는 법인 엣지입니다/);
  assert.ok(!noMark.stdout.includes('CENTRAL_TOKEN 이 남아'));
  const central = runSh(pre, [envFile(`PORT=4000\n\n${wrote[1]}\nCENTRAL_TOKEN=abc\n`)]);
  assert.equal(central.status, 0);
  assert.equal(central.stdout, '', '중앙에서는 아무 안내도 없다(표지가 있어도 — 중앙의 CENTRAL_TOKEN 은 정상이다)');
});

test('설치 스크립트 — 엣지 판정 함수가 portal.env 를 바르게 읽는다(주석 · 빈 값 · 따옴표 · 마지막 줄 우선)', () => {
  const sh = fs.readFileSync(path.join(REPO, 'packaging/offline/local-collector.sh'), 'utf8');
  const envget = sh.split('\n').find((l) => l.startsWith('envget() {'));
  const isEdge = sh.split('\n').find((l) => l.startsWith('is_edge() {'));
  assert.ok(envget && isEdge);
  const judge = (envText) => {
    const f = path.join(root, `env-${Math.random().toString(36).slice(2)}`);
    fs.writeFileSync(f, envText);
    const r = spawnSync('bash', ['-c', `set -euo pipefail\nCENV="$1"\n${envget}\n${isEdge}\nif is_edge; then echo edge; else echo central; fi`, 'x', f], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  assert.equal(judge('PORT=4000\nCENTRAL_TOKEN=abc\n'), 'central');
  assert.equal(judge('EDGE_MODE=all\nCENTRAL_URL=http://central:4000\nEDGE_TOKEN=x\n'), 'edge');
  assert.equal(judge('CENTRAL_URL="https://central.corp"\n'), 'edge');
  assert.equal(judge('# CENTRAL_URL=http://old\nPORT=4000\n'), 'central', '주석 줄은 값이 아니다');
  assert.equal(judge('CENTRAL_URL=\n'), 'central', '빈 값은 없음');
  assert.equal(judge('CENTRAL_URL=http://old\nCENTRAL_URL=\n'), 'central', '마지막 줄 우선(systemd EnvironmentFile 과 같은 해석)');
  assert.equal(judge(''), 'central');
});

test('정리', () => { fs.rmSync(root, { recursive: true, force: true }); });
