/**
 * test/authStopMoved.test.js — 자격증명 · 접속처를 고치면 인증 정지가 **풀리는가**(util/authGuard.js '지문 두 벌' · '접속처를 고치면').
 *
 * 두 결함을 고정한다(둘 다 재현):
 *   ⓐ 정지 기록의 지문이 16비트라 드물게 겹친다 — 비밀번호를 고쳐도 '바뀌지 않음' 으로 읽어 계속 멈췄다(아래 짝은 실제로 겹치는 값이다).
 *   ⓑ 스토리지 · SAN · PDU · CVP · vCenter · NSX · Horizon · 아이실론 · GPU 물리 서버는 접속처를 보지 않아, 틀린 주소에서 거부된 뒤 주소와 **같은 비밀번호**로 고치면 언제나 멈춘 채였다.
 * 반대쪽도 고정한다 — 업그레이드 · 재시작 · 이름이나 수집 방식 · 표기만 고침 · 같은 내용의 재저장 · 엣지의 되풀이 받기 · 등록부 손상 뒤 다시 채움으로는 **풀리지 않는다**(거부된 비밀번호가 다시 나가면 계정이 잠긴다).
 */
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

process.env.DATA_SOURCE = 'live'; process.env.SSRF_ALLOW_LOOPBACK = 'true';   // 닫힌 로컬 포트로 붙어 본다
const DIR = process.env.CONFIG_DIR;
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const AG = await import('../src/util/authGuard.js');
const { credFingerprintParts } = await import('../src/util/credFingerprint.js');
const { createAuthGuard, credHashOf, credKeyOf, authAddr, releaseMovedStops, MOVED_HOLD_MS } = AG;

// 짧은 지문이 겹치는 짝(지어낸 값 · 문서용 주소)
const P1 = 'Example#00662'; const P2 = 'Example#02000';
const A1 = '192.0.2.179|23'; const A2 = '203.0.113.2|24';
const short = (t) => credFingerprintParts('', t).hash;
const fileOf = (name) => path.join(DIR, name);
const readRec = (name, id) => JSON.parse(fs.readFileSync(fileOf(name), 'utf8'))[id];
const dev = (password, addr = '', extra = {}) => ({ id: 'd1', username: 'root', password, ...(addr ? { addr } : {}), ...extra });
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

test('전제 — 아래 짝은 짧은 지문이 실제로 겹친다(겹치지 않으면 이 파일의 시험이 뜻을 잃는다)', () => {
  assert.equal(credHashOf(dev(P1)), credHashOf(dev(P2))); assert.notEqual(credKeyOf(dev(P1)), credKeyOf(dev(P2)));
  assert.equal(short(A1), short(A2)); assert.equal(credKeyOf(dev(P1)), credKeyOf(dev(P1)));
});

test('① 짧은 지문이 겹치는 비밀번호 · 접속처로 고쳐도 풀린다 — 같은 값이면 그대로 · 횟수는 새로 센다', () => {
  const G = createAuthGuard({ file: 'mv1-auth-stops.json' });
  G.markAuthStopped('d1', dev(P1, A1), '거부'); G.markAuthStopped('d1', dev(P1, A1), '거부');
  assert.equal(G.authStopFor(dev(P1, A1)).attempts, 2);
  assert.equal(G.peekAuthStop(dev(P2, A1)), null, '비밀번호를 고쳤다(보기)'); assert.equal(G.peekAuthStop(dev(P1, A2)), null, '접속처를 고쳤다(보기)');
  assert.equal(G.authStopFor(dev(P1, A1)).attempts, 2, '보기는 기록을 지우지 않는다');
  assert.equal(G.markAuthStopped('d1', dev(P1, A2), '거부').attempts, 1, '새 접속처의 거부는 새로 센다');
  assert.equal(G.markAuthStopped('d1', dev(P2, A2), '거부').attempts, 1, '새 비밀번호의 거부는 새로 센다');
  assert.equal(G.authStopFor(dev(P1, A2)), null, '비밀번호를 고치면 풀린다'); assert.equal(G.authStopFor(dev(P2, A2)), null, '기록이 지워졌다');
  G.markAuthStopped('d1', dev(P1, A1), '거부'); assert.equal(G.authStopFor(dev(P1, A2)), null, '접속처를 고치면 풀린다');
});

test('② 넓은 지문은 파일에 쓰지 않는다 — 기록의 칸은 예전 그대로다(백업에 실린다)', () => {
  const G = createAuthGuard({ file: 'mv2-auth-stops.json' }); const rec = G.markAuthStopped('d1', dev(P1, A1), '거부');
  assert.deepEqual(Object.keys(readRec('mv2-auth-stops.json', 'd1')).sort(), ['addrHash', 'at', 'attempts', 'credHash', 'reason', 'since']);
  const text = fs.readFileSync(fileOf('mv2-auth-stops.json'), 'utf8') + JSON.stringify(rec) + JSON.stringify(G.authStopFor(dev(P1, A1)));
  for (const secret of [credKeyOf(dev(P1)), P1, A1]) assert.ok(!text.includes(secret));
});

test('③ 업그레이드 · 재시작만으로는 풀리지 않는다 — 예전 기록(접속처 없음)도 그대로 멈추고, 그 뒤에 고친 값은(지문이 겹쳐도) 풀린다', () => {
  // 가드마다 제 파일 — 같은 파일을 나눠 쓰면 앞 가드의 늦은 쓰기(200ms)가 다음 단계의 파일을 덮는다(부하에서 흔들렸다).
  const old = { credHash: credHashOf(dev(P1)), since: 5, at: 6, attempts: 3, reason: '거부' }; let n = 0; let name = '';
  const open = (rec = old) => { name = `mv3-${n++}-auth-stops.json`; fs.writeFileSync(fileOf(name), JSON.stringify({ d1: rec })); return createAuthGuard({ file: name }); };
  let G = open(); assert.equal(G.peekAuthStop(dev(P1, A1)).attempts, 3, '보기도 멈춤'); assert.deepEqual(G.authStopFor(dev(P1, A1)), { since: 5, at: 6, attempts: 3, reason: '거부' });
  assert.equal(G.authStopFor(dev(P1, A2)), null, '확인한 뒤 접속처를 고치면 풀린다(지문이 겹쳐도)');
  G = open(); assert.ok(G.authStopFor(dev(P1, A1))); assert.equal(G.authStopFor(dev(P2, A1)), null, '확인한 뒤 비밀번호를 고치면 풀린다(지문이 겹쳐도)');
  // 접속처를 몰랐던 기록에는 첫 확인이 접속처의 짧은 지문을 적는다 — 다음 재시작 뒤에 고쳐도 가른다.
  G = open(); assert.ok(G.authStopFor(dev(P1, A1))); G.flush(); assert.deepEqual(readRec(name, 'd1'), { ...old, addrHash: short(A1) }); G = open(readRec(name, 'd1'));
  assert.equal(G.peekAuthStop(dev(P1, '198.51.100.7|22')), null, '재시작 뒤에도 다른 접속처로 안다'); assert.ok(G.authStopFor(dev(P1, A1)), '같은 접속처는 그대로');
});

test('④ 접속처를 모르는 대상은 자격만 본다 · 보기는 기록을 채우지 않는다', () => {
  const name = 'mv4-auth-stops.json'; fs.writeFileSync(fileOf(name), JSON.stringify({ d1: { credHash: credHashOf(dev(P1)), since: 5, at: 6, attempts: 1, reason: '거부' } }));
  const G = createAuthGuard({ file: name }); assert.ok(G.peekAuthStop(dev(P2, A1)), '파일에서 읽은 기록은 짧은 지문뿐이라 겹치면 멈춤으로 읽는다(예전과 같다)');
  assert.ok(G.authStopFor(dev(P1)), '보기가 겹친 비밀번호를 이 기록의 것으로 채웠다면 여기서 풀린다'); assert.equal(G.authStopFor(dev(P2)), null);
  G.markAuthStopped('d1', dev(P1, A1), '거부'); assert.ok(G.authStopFor(dev(P1)), '접속처를 주지 않으면 자격만'); assert.ok(G.authStopFor(dev(P1, A1)));
});

test('⑤ 늦게 끝난 옛 결과(isCurrent 거짓)는 지문이 겹쳐도 새 자격의 기록을 풀거나 덮지 않는다', () => {
  const G = createAuthGuard({ file: 'mv5-auth-stops.json' }); const stale = dev(P1, A1, { isCurrent: () => false });
  G.markAuthStopped('d1', dev(P2, A1), '새 값 거부'); assert.equal(G.markAuthStopped('d1', stale, '옛 값 거부').reason, '새 값 거부');
  assert.equal(G.clearAuthStop('d1', { dev: stale }), false); assert.equal(G.authStopFor(stale), null); assert.ok(G.authStopFor(dev(P2, A1)), '새 값의 기록이 남아 있다');
  // 접속처만 고친 경우도 같다 — 옛 주소에서 늦게 온 성공 · 거부가 새 주소의 거부를 풀거나 덮지 않는다.
  G.markAuthStopped('d1', dev(P2, A2), '새 주소 거부'); const late = dev(P2, '198.51.100.7|22', { isCurrent: () => false });
  assert.equal(G.clearAuthStop('d1', { dev: late }), false); assert.equal(G.markAuthStopped('d1', late, '옛 주소 거부').reason, '새 주소 거부'); assert.ok(G.authStopFor(dev(P2, A2)));
});

test('⑥ 정지 기록 파일을 못 읽는 동안 — 지문이 겹친 다른 비밀번호의 거부를 따라 멈추지 않는다 · 읽힌 뒤에도 넓은 지문을 잇는다', async () => {
  const name = 'mv6-auth-stops.json'; const F = fileOf(name); fs.mkdirSync(F); const G = createAuthGuard({ file: name });   // 폴더라 읽기 오류(EISDIR) — root 로 돌아도 같다
  const a = { id: 'a', username: 'root', password: P1, addr: A1 }; const b = { id: 'b', username: 'root', password: P2, addr: A1 }; const c = { id: 'c', username: 'root', password: P1, addr: A1 };
  assert.equal(G.authStopFor(a), null, 'a 가 먼저 시도'); G.markAuthStopped('a', a, '거부'); assert.ok(G.unreadable());
  assert.ok(G.authStopFor(c), '같은 비밀번호는 a 의 거부를 따른다'); assert.equal(G.authStopFor(b), null, '다른 비밀번호는 따로 확인한다');
  assert.ok(G.clearAuthStop('a')); assert.equal(G.authStopFor(c), null, 'a 가 풀리면 그 비밀번호는 다시 모름 — 다음 대상이 확인한다'); G.markAuthStopped('a', a, '거부');
  fs.rmdirSync(F); fs.writeFileSync(F, JSON.stringify({ a: { credHash: credHashOf(a), addrHash: short(A1), since: 1, at: 2, attempts: 4, reason: '예전' } }));
  const { nowMs } = await import('../src/util/jsonFileRead.js'); assert.equal(typeof nowMs, 'function'); const real = Date.now; Date.now = () => real() + 31_000;   // 30초 간격으로 다시 읽는다
  try { assert.equal(G.unreadable(), null); assert.equal(G.peekAuthStop({ ...a, password: P2 }), null, '합친 기록도 넓은 지문을 안다(주인이 다시 채우기 전에)'); assert.deepEqual([G.authStopFor(a).attempts, G.authStopFor(a).since], [5, 1], '파일의 기록에 합쳤다'); } finally { Date.now = real; }
});

test('⑦ 한 실행의 회로 차단기 — 지문이 겹친 다른 비밀번호를 함께 끊지 않는다', () => {
  const B = AG.createAuthBreaker({ threshold: 2 }); B.fail(dev(P1)); B.fail(dev(P2)); assert.equal(B.isTripped(dev(P1)), false, '서로 다른 비밀번호의 거부를 더하지 않는다');
  assert.equal(B.fail(dev(P1)), true); assert.equal(B.allow(dev(P1)), false); assert.equal(B.allow(dev(P2)), true); assert.deepEqual(B.summary().tripped.map((t) => [t.user, t.fails]), [['root', 2]]);
});

test('⑧ 신원 모양 이관(rekeyAuthStop) — 지문이 겹친 다른 비밀번호의 기록은 옮기지 않는다 · 옮긴 뒤에도 고친 값을 가른다', () => {
  const G = createAuthGuard({ file: 'mv8-auth-stops.json' }); G.markAuthStopped('d1', dev(P1), '거부'); const to = (p) => ({ ...dev(p), username: 'root@new' });
  assert.equal(G.rekeyAuthStop(dev(P2), to(P2)), false); assert.equal(G.rekeyAuthStop(dev(P1), to(P1)), true); assert.ok(G.authStopFor(to(P1))); assert.equal(G.authStopFor(to(P2)), null);
});

test('⑨ 접속처 글자 — 스킴 · 끝 슬래시 · 대소문자 · 앞뒤 공백은 같은 곳 · 주소가 없으면 모름 · iDRAC 과 같은 하나', async () => {
  for (const h of ['HTTPS://VC1.example.com/', ' vc1.example.com ', 'http://vc1.example.com/sdk']) assert.equal(authAddr(h), 'vc1.example.com');
  assert.deepEqual([authAddr(''), authAddr(null, 22), authAddr('192.0.2.1', 22), authAddr('192.0.2.1', ' CORP ')], ['', '', '192.0.2.1|22', '192.0.2.1|corp']);
  const { idracAddrKey } = await import('../src/idrac/authDev.js'); assert.equal(idracAddrKey('https://192.0.2.1/x'), '192.0.2.1');
});

/* ── 접속처를 고친 저장(releaseMovedStops) — 공용 코어 ── */
const PW = 'Right#12345';
const at = (host, extra = {}) => ({ id: 'd1', username: 'root', password: PW, host, ...extra });
const hostMoved = (p, n) => p.host !== n.host || p.username !== n.username;
const placeGuard = (file) => createAuthGuard({ file, placeOf: (d) => authAddr(d.host, d.port || 22) });
const move = (G, from, to) => releaseMovedStops(G, [from], [to], hostMoved);
/** 벽시계를 t 만큼 옮긴 동안 fn 을 돈다. */
const shifted = (t, fn) => { const real = Date.now; Date.now = () => real() + t; try { return fn(); } finally { Date.now = real; } };

test('⑩ 접속처를 고친 저장은 정지를 한 번 푼다 — 이름만 · 같은 값 · 새 항목 · 같은 객체 · 겹친 항목은 풀지 않는다', () => {
  const G = placeGuard('mv10-auth-stops.json'); const [a, b] = [at('192.0.2.1'), at('192.0.2.2')]; const mark = () => G.markAuthStopped('d1', a, '거부');
  mark(); assert.equal(G.authStopFor(b).attempts, 1, '확인만으로는 풀리지 않는다 — 접속처가 달라 보여도(되풀이해 풀리면 계정이 잠긴다)'); assert.equal(G.peekAuthStop(b).attempts, 1);
  assert.deepEqual(move(G, a, { ...a, name: '이름만' }), []); assert.deepEqual(releaseMovedStops(G, [], [a], hostMoved).map((m) => [m.id, m.prev]), [['d1', []]], '새로 나타난 항목 — 알리되, 같은 접속처면(손상 뒤 다시 채운 등록부) 풀지 않는다'); assert.deepEqual(releaseMovedStops(G, [b], [b], () => true), [], '같은 객체 — 견줄 것이 없다');
  assert.deepEqual(releaseMovedStops(G, [a, b], [b], hostMoved), [], '같은 id 가 둘이던 목록 — 하나라도 같으면 바뀐 것이 아니다'); assert.deepEqual(releaseMovedStops(G, null, undefined, hostMoved), []); assert.deepEqual(releaseMovedStops(G, [null, {}, a], [null, {}, { ...a }], hostMoved), []);
  // 표기만 다르면 등록부가 '바뀌었다' 고 해도 같은 접속처다(거부된 비밀번호가 다시 나가지 않게).
  for (const same of [{ host: 'https://192.0.2.1/' }, { host: ' 192.0.2.1 ' }, { port: 22 }, { port: '' }, { port: null }]) assert.equal(move(G, a, { ...a, ...same }).length, a.host === same.host || !same.host ? 0 : 1, JSON.stringify(same));
  assert.equal(G.authStopFor(b).attempts, 1, '여기까지 풀린 적이 없다'); assert.equal(readRec('mv10-auth-stops.json', 'd1').addrHash, short('192.0.2.1|22'), '기록에 접속처가 있다');
  assert.deepEqual(move(G, a, b).map((m) => [m.id, m.prev, m.next]), [['d1', [a], b]]); assert.equal(G.authStopFor(b), null, '풀렸다'); assert.equal(readRec('mv10-auth-stops.json', 'd1'), undefined, '파일에서도 지워졌다');
  assert.equal(G.markAuthStopped('d1', b, '새 주소의 거부').attempts, 1); for (let i = 0; i < 3; i++) { move(G, a, b); assert.ok(G.authStopFor(b), '새 주소에서 거부되면 다시 멈춘다 — 같은 앞뒤 목록으로 또 불러도 그대로다'); }
  // 정지 기록의 처리가 실패해도 저장은 실패하지 않는다(쓰기는 이미 끝났다).
  const warn = console.warn; const said = []; console.warn = (m) => said.push(String(m)); try { assert.equal(releaseMovedStops({ placeSaved() { throw new Error('x'); } }, [a], [b], hostMoved).length, 1); } finally { console.warn = warn; } assert.equal(said.length, 1);
});

test('⑪ 저장할 때 돌고 있던 주기의 옛 사본 — 다시 로그인하지 않고 · 늦은 거부로 새 주소를 멈추지 않고 · 늦은 성공으로 새 주소의 기록을 풀지 않는다', () => {
  const name = 'mv11-auth-stops.json'; const G = placeGuard(name); const [a, b, c] = ['192.0.2.1', '192.0.2.2', '192.0.2.3'].map((h) => at(h));
  G.markAuthStopped('d1', a, '거부'); move(G, a, b);
  for (const look of [() => G.authStopFor(a), () => G.peekAuthStop(a)]) { const s = look(); assert.equal(s.attempts, 0, '차례가 온 옛 사본은 이번에는 건너뛴다'); assert.match(s.reason, /고치기 전 접속처/); assert.deepEqual([AG.isMovedStop(s), AG.isUnreadStop(s), AG.authStopView(s)], [true, false, null], '인증 정지로도 못 읽음으로도 싣지 않는다'); assert.equal(AG.authStopText(s, 'x'), s.reason); assert.doesNotMatch(AG.authStopLogText(s), /정지\(/); }
  { const s = G.markAuthStopped('d9', at('192.0.2.9', { id: 'd9' }), '거부'); assert.equal(AG.authStopLogText(s), '인증 실패로 주기 수집 정지(1회) — 비밀번호를 고치면 자동 재개합니다'); assert.match(AG.authStopLogText(s, '토큰을'), /토큰을 고치면/); assert.equal(AG.authStopView(s).attempts, 1); G.clearAuthStop('d9'); }
  for (let i = 0; i < 3; i++) assert.equal(G.markAuthStopped('d1', a, '늦은 거부').attempts, 0, '수집기가 여럿이면 늦은 거부도 여럿이다'); assert.equal(readRec(name, 'd1'), undefined); assert.equal(G.authStopFor(b), null, '새 주소는 멈추지 않았다');
  G.markAuthStopped('d1', b, '새 주소의 거부'); assert.equal(G.clearAuthStop('d1', { dev: a }), false, '옛 주소의 늦은 성공'); assert.equal(G.authStopFor(b).attempts, 1); assert.equal(G.clearAuthStop('d1', { dev: b }), true, '새 주소의 성공은 푼다');
  // 가 → 나 → 다: 가 · 나 둘 다 옛 접속처다. 가 → 나 → 가: 가는 지금 접속처다.
  move(G, b, c); for (const old of [a, b]) assert.equal(G.authStopFor(old)?.attempts, 0); assert.equal(G.authStopFor(c), null);
  move(G, c, a); assert.equal(G.authStopFor(a), null, '되돌린 접속처를 옛 것으로 보지 않는다'); assert.equal(G.markAuthStopped('d1', a, '거부').attempts, 1); assert.equal(G.authStopFor(a).attempts, 1);
});

test('⑫ 옛 접속처를 가리는 것은 10분뿐이다 — 시한이 지나면 보통 대상과 같다 · 시계가 뒤로 가면 지금부터 다시 센다 · 계정만 고친 저장 · 접속처를 모르는 사본은 가리지 않는다', () => {
  const G = placeGuard('mv12-auth-stops.json'); const [a, b] = [at('192.0.2.1'), at('192.0.2.2')]; assert.equal(MOVED_HOLD_MS, 600_000);
  move(G, a, b); assert.equal(shifted(MOVED_HOLD_MS - 2_000, () => G.authStopFor(a))?.attempts, 0, '시한 안'); assert.equal(shifted(MOVED_HOLD_MS + 1, () => G.authStopFor(a)), null, '시한이 지나면 풀린다'); assert.equal(G.authStopFor(a), null, '지난 것은 지워졌다');
  move(G, a, b); assert.equal(shifted(-3_600_000, () => G.authStopFor(a))?.attempts, 0, '시계가 1시간 뒤로 갔다 — 돌던 수집의 늦은 거부가 새 접속처를 멈추지 않게 계속 가린다'); assert.equal(shifted(-3_600_000 + MOVED_HOLD_MS + 1, () => G.authStopFor(a)), null, '그래도 10분이다');
  move(G, a, b); shifted(MOVED_HOLD_MS - 2_000, () => releaseMovedStops(G, [b], [{ ...b, name: 'x' }], hostMoved)); assert.equal(shifted(MOVED_HOLD_MS + 1, () => G.authStopFor(a)), null, '접속처와 무관한 저장이 시한을 늘리지 않는다');
  move(G, a, b); move(G, a, { ...a, username: 'other' }); assert.equal(G.authStopFor(a), null, '계정만 고쳤다 — 같은 접속처를 옛 것으로 보면 새 계정까지 10분 멈춘다');
  move(G, a, b); assert.equal(G.authStopFor({ id: 'd1', username: 'root', password: PW }), null, '접속처를 싣지 않은 사본은 예전과 같다'); assert.equal(G.authStopFor({ ...a, id: 'd2' }), null, '다른 대상');
});

test('⑬ 등록부에서 빠졌다가 돌아온 대상 — 다른 접속처면 풀리고, 같은 접속처면 그대로 멈춘다 · 빠진 사이의 늦은 거부는 적지 않는다', () => {
  const name = 'mv13-auth-stops.json'; const G = placeGuard(name); const [a, b] = [at('192.0.2.1'), at('192.0.2.2')]; const save = (x, y) => releaseMovedStops(G, x, y, hostMoved);
  G.markAuthStopped('d1', a, '거부'); save([a], []); assert.equal(G.markAuthStopped('d1', a, '늦은 거부').attempts, 0); assert.equal(readRec(name, 'd1').attempts, 1, '빠졌다고 지우지 않는다');
  save([], [a]); assert.equal(G.authStopFor(a).attempts, 1, '손상된 등록부를 다시 채웠다 — 멈춰 있던 대상이 한꺼번에 로그인하면 계정이 잠긴다');
  save([a], []); save([], [b]); assert.equal(G.authStopFor(b), null, '엣지에서 껐다가 주소를 고쳐 켰다 · 지우고 고쳐서 다시 등록했다'); assert.equal(readRec(name, 'd1'), undefined);
  // 멈춘 적 없는 대상을 뺐다 — 돌던 수집의 거부가 기록으로 남아 다시 등록한 대상을 멈추지 않는다.
  save([b], []); G.markAuthStopped('d1', b, '늦은 거부'); assert.equal(readRec(name, 'd1'), undefined); save([], [b]); assert.equal(G.authStopFor(b), null, '되돌린 접속처는 옛 것이 아니다');
  // 접속처를 적지 않은 옛 판의 기록은 새로 나타난 항목으로는 알 수 없어 풀지 않는다(고친 저장이면 푼다).
  const N2 = 'mv13b-auth-stops.json'; fs.writeFileSync(fileOf(N2), JSON.stringify({ d1: { credHash: credHashOf(a), since: 1, at: 2, attempts: 4, reason: '예전' } })); const H = placeGuard(N2); releaseMovedStops(H, [], [b], hostMoved); assert.equal(H.peekAuthStop(b).attempts, 4); move(H, a, b); assert.equal(H.authStopFor(b), null);
});

test('⑬-2 재시작 뒤 첫 확인 — 기록이 다른 접속처의 것이면 한 번 풀린다(등록부 코드를 지나지 않은 변경) · 그 뒤로는 확인으로 풀리지 않는다', () => {
  const [a, b, c] = ['192.0.2.1', '192.0.2.2', '192.0.2.3'].map((h) => at(h)); let n = 0; let name = '';
  const boot = (from) => { const prev = from || name; name = `mv13c-${n++}-auth-stops.json`; fs.writeFileSync(fileOf(name), fs.readFileSync(fileOf(prev))); return placeGuard(name); };
  let G = placeGuard((name = 'mv13c-0x-auth-stops.json')); G.markAuthStopped('d1', a, '거부'); G.markAuthStopped('d1', a, '거부');
  G = boot(); for (let i = 0; i < 2; i++) assert.equal(G.authStopFor(a).attempts, 2, '같은 접속처 — 재시작만으로는 풀리지 않는다'); assert.equal(G.authStopFor(b).attempts, 2, '이미 확인한 기록은 다시 견주지 않는다');
  G = boot(); assert.equal(G.peekAuthStop(b).attempts, 2, '보기는 풀지 않는다(주인만)'); assert.equal(G.authStopFor(b), null, '복원 · 배포로 접속처가 바뀌었다'); G.flush(); assert.equal(readRec(name, 'd1'), undefined);
  G.markAuthStopped('d1', b, '거부'); assert.equal(G.authStopFor(b).attempts, 1); for (const x of [c, a, b]) assert.equal(G.authStopFor(x).attempts, 1, '이 프로세스가 적은 기록은 확인으로 풀리지 않는다 — 풀리면 주기마다 로그인한다');
  G = boot(); assert.equal(G.authStopFor({ id: 'd1', username: 'root', password: PW }).attempts, 1, '접속처를 모르는 대상은 자격만 본다');
});

test('⑬-4 수집 방식만 다른 접속처 글자는 같은 곳이다 — 뺐다 다시 넣음 · 재시작 뒤 첫 확인에서 풀지 않고 파일의 글자를 맞춘다 · 주소가 다르면 푼다', async () => {
  const { sanAuthGuard: G } = await import('../src/sanswitch/authGuard.js'); const F = G._fileForTest(); const sw = (host, collectMethod = 'ssh', extra = {}) => ({ ...at(host), sshPort: 22, httpsPort: 443, collectMethod, ...extra });
  const a = sw('192.0.2.1'); const rest = sw('192.0.2.1', 'rest'); const start = () => { G._resetForTest(); G.markAuthStopped('d1', a, '거부'); }; const reboot = () => { G.flush(); const t = fs.readFileSync(F, 'utf8'); G._resetForTest(); fs.writeFileSync(F, t); };
  for (const [why, next, stays] of [['방식만', rest, true], ['그대로', a, true], ['주소', sw('192.0.2.2'), false], ['방식 · 주소', sw('192.0.2.2', 'rest'), false], ['SSH 포트', sw('192.0.2.1', 'ssh', { sshPort: 2222 }), false], ['방식 · 안 쓰게 된 포트', sw('192.0.2.1', 'rest', { sshPort: 2222 }), true], ['방식 · 두 포트', sw('192.0.2.1', 'rest', { sshPort: 2222, httpsPort: 8443 }), true]]) {
    start(); releaseMovedStops(G, [a], [], hostMoved); releaseMovedStops(G, [], [next], hostMoved); assert.equal(G.authStopFor(next)?.attempts ?? null, stays ? 1 : null, `뺐다 다시 넣음 — ${why}`);
    start(); reboot(); assert.equal(G.authStopFor(next)?.attempts ?? null, stays ? 1 : null, `재시작 뒤 첫 확인 — ${why}`);
  }
  // 파일의 글자를 지금 방식으로 맞춘다 — 다음에 그 방식의 포트만 고쳐도 가를 수 있게(첫 확인 · 저장 · 뺐다 다시 넣음)
  const want = [short('192.0.2.1|rest:443'), short('192.0.2.1'), 'rest']; const kept = () => { G.flush(); const r = JSON.parse(fs.readFileSync(F, 'utf8')).d1; return [r.addrHash, r.hostHash, r.method]; };
  const never = () => false;   // 등록부의 판정 — 방식만 바꾼 저장은 접속처를 고친 것이 아니다
  for (const [why, go] of [['첫 확인', () => { reboot(); G.authStopFor(rest); }], ['저장', () => releaseMovedStops(G, [a], [rest], never)], ['뺐다 다시 넣음', () => { releaseMovedStops(G, [a], [], never); releaseMovedStops(G, [], [rest], never); }]]) {
    start(); go(); assert.deepEqual(kept(), want, why); const back = sw('192.0.2.1', 'ssh', { sshPort: 2222 });
    releaseMovedStops(G, [rest], [back], never); assert.equal(G.authStopFor(back)?.attempts, 1, `${why} — 등록부가 같은 곳으로 본 저장은 풀지 않는다`); reboot(); assert.equal(G.authStopFor(back)?.attempts, 1, `${why} — 재시작해도`);
  }
  // 주소만의 짧은 지문이 겹쳐도(약 6만분의 1) 이 프로세스가 적은 기록은 넓은 지문으로 가른다
  const seen = new Map(); let pair = null; for (let i = 0; !pair; i++) { const h = `2001:db8::${i.toString(16)}`; const k = short(h); if (seen.has(k)) pair = [seen.get(k), h]; else seen.set(k, h); }
  const [p, q] = [sw(pair[0]), sw(pair[1], 'rest')]; G._resetForTest(); G.markAuthStopped('d1', p, '거부'); releaseMovedStops(G, [p], [], hostMoved); releaseMovedStops(G, [], [q], hostMoved); assert.equal(G.authStopFor(q), null, `주소와 방식을 함께 고쳤으면 풀린다 — ${pair}`); G._resetForTest();
});

test('⑬-3 접속처 글자의 모양 — 바꾸면 업그레이드 때 멈춰 있던 대상이 모두 한 번씩 로그인한다(바꾸지 말 것)', async () => {
  const L = { username: 'u', password: PW, host: '192.0.2.1' }; const S = [
    ['../src/storage/authGuard.js', 'storageAuthGuard', { ...L, type: 'isilon' }, '192.0.2.1|ssh:22'], ['../src/storage/authGuard.js', 'storageAuthGuard', { ...L, type: 'isilon', collectMethod: 'ssh', sshPort: '2222' }, '192.0.2.1|ssh:2222'], ['../src/storage/authGuard.js', 'storageAuthGuard', { ...L, type: 'powerstore', sshPort: 22 }, '192.0.2.1|'], ['../src/storage/authGuard.js', 'storageAuthGuard', { ...L, type: 'vmax', collectMethod: 'ssh' }, '192.0.2.1|'],
    ['../src/sanswitch/authGuard.js', 'sanAuthGuard', { ...L, collectMethod: 'rest' }, '192.0.2.1|rest:443'], ['../src/sanswitch/authGuard.js', 'sanAuthGuard', { ...L, sshPort: 2222 }, '192.0.2.1|ssh:2222'], ['../src/pdu/authGuard.js', 'pduAuthGuard', L, '192.0.2.1|22'], ['../src/cvp/authGuard.js', 'cvpAuthGuard', L, '192.0.2.1'],
    ['../src/vcenter/restClient.js', 'vcAuthGuard', { ...L, host: 'https://VC.example.com/' }, 'vc.example.com'], ['../src/nsx/client.js', 'nsxAuthGuard', { ...L, host: 'https://192.0.2.1' }, '192.0.2.1'], ['../src/horizon/authGuard.js', 'horizonAuthGuard', { ...L, domain: 'CORP' }, '192.0.2.1|corp'], ['../src/isidu/authGuard.js', 'authGuard', L, '192.0.2.1|22'], ['../src/gpu/sshCollect.js', 'gpuAuthGuard', { ...L, port: 2222 }, '192.0.2.1|2222'],
  ];
  for (const [f, k, d, want] of S) { const G = (await import(f))[k]; G._resetForTest(); G.markAuthStopped('shape', { id: 'shape', ...d }, '거부'); assert.equal(JSON.parse(fs.readFileSync(G._fileForTest(), 'utf8')).shape.addrHash, short(want), `${f} ${JSON.stringify(d)}`); G._resetForTest(); }
});

test('⑭ 정지 기록 파일을 못 읽는 동안 접속처를 고쳐도 풀린다 — 새 주소가 통하면 같은 계정의 다른 대상도 다시 수집한다 · 읽힌 뒤 파일의 기록도 지워진다', () => {
  const name = 'mv14-auth-stops.json'; const F = fileOf(name); fs.mkdirSync(F); const G = placeGuard(name); const [a, b] = [at('192.0.2.1'), at('192.0.2.2')]; const mate = { ...at('192.0.2.9'), id: 'd9' };
  assert.equal(G.authStopFor(a), null); G.markAuthStopped('d1', a, '거부'); assert.ok(G.authStopFor(mate), '같은 계정은 그 거부를 따른다');
  move(G, a, b); assert.ok(G.authStopFor(mate), '손대지 않은 대상은 고친 대상의 결과를 기다린다 — 거부된 비밀번호를 다시 보내지 않는다'); assert.equal(G.authStopFor(b), null, '고친 주소를 확인한다'); G.markAuthStopped('d1', a, '옛 주소의 늦은 거부'); assert.equal(G.authStopFor(b), null); assert.ok(G.authStopFor(mate));
  G.clearAuthStop('d1', { dev: b }); assert.equal(G.authStopFor(mate), null, '통했다 — 같은 계정이 다시 돈다');
  // 저장은 로그인이 통했다는 신호가 아니다 — 확인 중이던 대상의 접속처를 고쳐도 확인할 자리는 그 대상이 그대로 쥔다(나머지는 기다린다).
  const F2 = fileOf('mv14b-auth-stops.json'); fs.mkdirSync(F2); const G2 = placeGuard('mv14b-auth-stops.json'); assert.equal(G2.authStopFor(a), null); move(G2, a, b); assert.ok(G2.authStopFor(mate)); assert.equal(G2.authStopFor(b), null); fs.rmdirSync(F2);
  fs.rmdirSync(F); fs.writeFileSync(F, JSON.stringify({ d1: { credHash: credHashOf(a), since: 1, at: 2, attempts: 4, reason: '예전' }, d9: { credHash: credHashOf(mate), since: 1, at: 2, attempts: 7, reason: '예전' } }));
  shifted(31_000, () => { assert.equal(G.unreadable(), null); assert.equal(G.authStopFor(b), null, '읽힌 뒤 파일의 옛 기록이 되살아나지 않는다'); }); assert.equal(readRec(name, 'd1'), undefined);
});

test('⑭-2 못 읽는 동안 같은 계정의 대상 20대를 한꺼번에 고쳐도 로그인은 한 대뿐이다 — 거부되면 나머지는 따라 멈추고, 읽힌 뒤 고친 접속처의 거부만 남는다', () => {
  const name = 'mv14c-auth-stops.json'; const F = fileOf(name); fs.mkdirSync(F); const G = placeGuard(name); const N = 20; const at20 = (net) => Array.from({ length: N }, (_, i) => ({ ...at(`${net}.${i + 1}`), id: `m${i}` }));
  const old = at20('192.0.2'); const now = at20('198.51.100'); const login = (list) => { let n = 0; for (const d of list) if (!G.authStopFor(d)) { n += 1; G.markAuthStopped(d.id, d, '거부'); } return n; };
  assert.equal(login(old), 1, '전제 — 처음에도 한 대만'); assert.equal(login(old), 0); releaseMovedStops(G, old, now, hostMoved); assert.equal(login(now), 1, '고친 접속처의 확인도 한 대만'); assert.equal(login(now), 0); releaseMovedStops(G, old, now, hostMoved); assert.equal(login(now), 0, '같은 앞뒤 목록으로 또 불러도 그대로다');
  fs.rmdirSync(F); fs.writeFileSync(F, JSON.stringify(Object.fromEntries(old.map((d) => [d.id, { credHash: credHashOf(d), addrHash: short(`${d.host}|22`), since: 1, at: 2, attempts: 4, reason: '예전' }]))));
  shifted(31_000, () => { assert.equal(G.unreadable(), null); const left = JSON.parse(fs.readFileSync(F, 'utf8')); assert.equal(Object.keys(left).length, 1, '옛 접속처의 기록은 버린다'); assert.equal(Object.values(left)[0].attempts, 1); });
});

test('⑭-3 못 읽는 동안 한 대의 주소와 비밀번호를 함께 고쳐도, 손대지 않은 대상이 거부된 옛 비밀번호를 다시 보내지 않는다', () => {
  for (const known of [false, true]) {   // 새 비밀번호가 처음 보는 값 · 다른 대상에서 이미 통한 값
    const name = `mv14d-${known}-auth-stops.json`; const F = fileOf(name); fs.mkdirSync(F); const G = placeGuard(name); const a = at('192.0.2.1'); const mate = { ...at('192.0.2.9'), id: 'd9' }; const b = { ...at('192.0.2.2'), password: 'Other#77' }; const ok = { ...at('192.0.2.8'), id: 'd8', password: 'Other#77' };
    if (known) { assert.equal(G.authStopFor(ok), null); G.clearAuthStop('d8', { dev: ok }); }
    assert.equal(G.authStopFor(a), null); G.markAuthStopped('d1', a, '거부'); assert.ok(G.authStopFor(mate), '전제 — 같은 비밀번호는 따라 멈춘다');
    move(G, a, b); assert.ok(G.authStopFor(mate), '저장은 통했다는 신호가 아니다'); assert.equal(G.authStopFor(b), null, '고친 대상은 새 비밀번호로 확인한다'); assert.ok(G.authStopFor(mate));
    G.clearAuthStop('d1', { dev: b }); assert.ok(G.authStopFor(mate), '새 비밀번호가 통한 것이 옛 비밀번호를 열지 않는다'); assert.equal(G.authStopFor(b), null); fs.rmdirSync(F);
  }
});

test('⑭-5 못 읽는 동안 다른 비밀번호가 통한 것은 옛 비밀번호를 열지 않는다 — 확인 중이면 다음 한 대만, 거부됐으면 닫힌 채 · 비밀번호를 고친 대상은 확인할 자리를 바로 놓는다', () => {
  let n = 0; const locked = () => { const name = `mv14g${n++}-auth-stops.json`; fs.mkdirSync(fileOf(name)); return [placeGuard(name), () => fs.rmdirSync(fileOf(name))]; };
  const a = at('192.0.2.1'); const b = { ...a, password: 'Other#77' }; const mates = [2, 3, 4, 5].map((i) => ({ ...at(`192.0.2.${i}`), id: `d${i}` })); const asks = (G) => mates.filter((m) => !G.authStopFor(m)).length;   // 로그인하러 나가는 대상 수
  { const [G, done] = locked(); assert.equal(G.authStopFor(a), null); assert.equal(asks(G), 0, '전제 — 한 대가 확인하는 동안 나머지는 기다린다'); G.clearAuthStop('d1', { dev: b }); assert.equal(asks(G), 1, '수동 수집 · 연결 시험이 새 비밀번호로 통했다 — 옛 비밀번호는 아직 확인된 적이 없다'); done(); }
  { const [G, done] = locked(); assert.equal(G.authStopFor(a), null); assert.equal(G.authStopFor(b), null); assert.equal(asks(G), 1, '비밀번호를 고친 대상이 자리를 쥔 채면 나머지가 시한까지 기다린다'); done(); }
  for (const asked of [false, true]) { const [G, done] = locked(); assert.equal(G.authStopFor(a), null); G.markAuthStopped('d1', a, '거부'); if (asked) assert.equal(G.authStopFor(b), null); G.clearAuthStop('d1', { dev: b }); assert.equal(asks(G), 0, `거부된 비밀번호는 닫힌 채(주기로 확인 ${asked})`); done(); }
  // 고친 주소에서도 거부된 비밀번호는, 다른 비밀번호를 거쳐 되돌려도 다시 보내지 않는다(다시 확인할 권리는 한 번뿐이다)
  { const [G, done] = locked(); const moved = at('192.0.2.9'); const other = { ...moved, password: 'Other#77' }; assert.equal(G.authStopFor(a), null); G.markAuthStopped('d1', a, '거부'); move(G, a, moved); assert.equal(G.authStopFor(moved), null); G.markAuthStopped('d1', moved, '거부');
    assert.equal(G.authStopFor(other), null); G.markAuthStopped('d1', other, '거부'); assert.ok(G.authStopFor(moved), '되돌린 비밀번호'); assert.equal(asks(G), 0); done(); }
});

test('⑭-6 못 읽는 동안 주소를 고친 대상이 통하면 같은 계정의 나머지가 다시 돈다 — 한 대가 먼저 확인하고, 거부된 비밀번호는 어느 순서로도 한 대에만 나간다', () => {
  let n = 0; const old = at('192.0.2.1'); const moved = at('192.0.2.9'); const third = at('192.0.2.10'); const other = { ...old, password: 'Other#77' };
  const mates = [2, 3, 4, 5, 6].map((i) => ({ ...at(`198.51.100.${i}`), id: `d${i}` }));
  const asks = (G) => mates.filter((m) => !G.authStopFor(m));                                    // 이번 주기에 로그인하러 나가는 나머지
  const good = (G) => { const first = asks(G); assert.equal(first.length, 1, '한 대가 먼저 확인한다'); G.clearAuthStop(first[0].id, { dev: first[0] }); assert.equal(asks(G).length, 5, '그 한 대가 통하면 나머지가 모두 돈다'); };
  const bad = (G, max, why) => { let sent = 0; for (let r = 0; r < 3; r++) for (const m of asks(G)) { sent += 1; G.markAuthStopped(m.id, m, '거부'); } assert.ok(sent <= max, `${why}: 거부된 비밀번호로 나간 대상 ${sent} — 많아야 ${max}`); };
  const run = (fn, start = null) => { const name = `mv14h${n++}-auth-stops.json`; const F = fileOf(name); fs.mkdirSync(F); const G = placeGuard(name); assert.equal(G.authStopFor(old), null); if (start) start(G); else { G.markAuthStopped('d1', old, '거부'); assert.equal(asks(G).length, 0, '전제 — 같은 계정은 따라 멈춘다'); } fn(G); fs.rmdirSync(F); };
  const manual = (G, d) => G.clearAuthStop('d1', { dev: d });   // 수동 수집 · 저장 직후의 수집은 정지를 묻지 않고 붙는다
  const passes = [['주기 확인 먼저', (G, d) => { assert.equal(G.authStopFor(d), null); manual(G, d); }], ['저장 직후의 수집 먼저', (G, d) => manual(G, d)], ['연결 시험 먼저', (G, d) => { G.clearByTest(d, d); }]];
  for (const [why, pass] of passes) {
    for (const path of [[moved], [moved, third], [moved, old], [moved, third, moved]]) {
      const go = (G) => { let cur = old; for (const next of path) { move(G, cur, next); cur = next; } assert.equal(asks(G).length, 0, `${why}: 저장만으로는 열지 않는다`); pass(G, cur); return cur; };
      run((G) => { const cur = go(G); good(G); assert.equal(G.authStopFor(cur), null, why); });
      run((G) => { go(G); bad(G, 1, `${why} — 통한 뒤 계정의 비밀번호가 바뀌었다`); });
    }
  }
  // 거부보다 먼저 로그인한 세션의 늦은 성공(계정의 비밀번호가 그 사이 바뀌었다) — 여는 증거가 아니다. 접속처를 고친 적이 없으면 0대, 고쳤으면 확인 한 대까지.
  run((G) => { assert.equal(G.authStopFor(other), null); manual(G, old); bad(G, 0, '주기 확인이 새 비밀번호를 본 뒤'); });
  run((G) => { G.clearByTest(other, other); manual(G, old); bad(G, 0, '연결 시험이 새 비밀번호로 통한 뒤'); });
  run((G) => { G.markAuthStopped('d1', other, '새 비밀번호도 거부'); manual(G, old); bad(G, 0, '새 비밀번호도 거부된 뒤'); });
  run((G) => { move(G, old, moved); G.markAuthStopped('d1', moved, '새 주소도 거부'); G.authStopFor({ ...moved, password: 'Other#77' }); manual(G, moved); bad(G, 0, '새 주소에서도 거부된 뒤'); });
  run((G) => { move(G, old, moved); shifted(11 * 60_000, () => { manual(G, old); bad(G, 1, '옛 접속처를 가리는 시한(10분)이 지난 뒤 옛 접속처의 성공'); }); });
  run((G) => { move(G, old, moved); shifted(11 * 60_000, () => { move(G, moved, old); manual(G, old); bad(G, 1, '시한이 지난 뒤 되돌린 접속처의 성공'); }); });
  run((G) => { move(G, old, moved); G.markAuthStopped('d2', mates[0], '다른 대상도 거부'); manual(G, moved); bad(G, 1, '다른 대상이 거부된 뒤'); });
  run((G) => { move(G, old, third); G.markAuthStopped('d1', third, '거부'); move(G, third, old); manual(G, old); bad(G, 1, '성공해 돌던 접속처로 되돌린 뒤'); }, () => {});
  // 열지 않는 것: 성공이 아닌 정리 · 옛 주소의 늦은 성공 · 다른 비밀번호의 성공 · 새 주소에서도 거부 · 다른 대상의 성공(그 대상만 돈다 — d1 의 거부는 그대로다)
  run((G) => { move(G, old, moved); G.clearAuthStop('d1', { verified: false, dev: moved }); assert.equal(asks(G).length, 0, '정리'); G.clearAuthStop('d1', { dev: old }); assert.equal(asks(G).length, 0, '옛 주소의 늦은 성공'); manual(G, { ...moved, password: 'Other#77' }); assert.equal(asks(G).length, 0, '다른 비밀번호의 성공'); });
  run((G) => { move(G, old, moved); G.markAuthStopped('d1', moved, '새 주소에서도 거부'); assert.equal(asks(G).length, 0); assert.ok(G.authStopFor(moved)); });
  run((G) => { move(G, old, moved); G.clearAuthStop('d2', { dev: mates[0] }); assert.deepEqual(asks(G).map((m) => m.id), ['d2'], '다른 대상의 성공'); });
});

test('⑭-7 못 읽는 동안 한 번 거부된 비밀번호는, 나머지 가운데 하나가 통하기 전에는 한 주기에 한 대에만 나간다 — 무작위 순서 4,000가지', () => {
  // 순서마다 조건을 덧대 막던 판에서 새 틈이 세 번 났다(되돌린 접속처 · 지난 시한 · 다른 대상의 거부). 순서를 고르지 않고 규칙 자체를 확인한다. 씨앗은 고정 — 실패하면 같은 순서가 다시 나온다.
  let seed = 20261224; const rnd = (k) => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return (seed >>> 8) % k; };
  const PLACES = ['192.0.2.1', '192.0.2.9', '192.0.2.10']; const name = 'mv14p-auth-stops.json'; const F = fileOf(name); fs.mkdirSync(F);
  const mates = [2, 3, 4, 5].map((i) => ({ ...at(`198.51.100.${i}`), id: `d${i}` })); const { password: P1 } = mates[0]; const P2 = 'Other#77';
  let checked = 0; let resumed = 0; let now = 0;
  const STEPS = {
    '수동 수집': (x) => x.login(x.cur), '주기 수집': (x) => { if (!x.G.authStopFor(x.cur)) x.login(x.cur); }, '앞 세션이 끝남': (x) => { const d = x.live.shift(); if (d) x.G.clearAuthStop('d1', { dev: d }); }, '뒤 세션이 끝남': (x) => { const d = x.live.pop(); if (d) x.G.clearAuthStop('d1', { dev: d }); },
    '연결 시험': (x) => { if (x.valid(x.cur)) x.G.clearByTest({ ...x.cur }, x.cur); }, '접속처를 고침': (x) => { const next = { ...x.cur, host: PLACES[rnd(3)] }; if (next.host !== x.cur.host) { move(x.G, x.cur, next); x.cur = next; } }, '비밀번호를 고침': (x) => { x.cur = { ...x.cur, password: x.cur.password === P1 ? P2 : P1 }; },
    '계정의 비밀번호가 바뀜': (x) => { x.pw = P2; }, '6분이 지남': () => { now += 6 * 60_000; },
    '나머지의 주기': (x) => { const sent = mates.filter((m) => { if (x.G.authStopFor(m)) return false; if (x.pw === P1) { x.passed = true; x.G.clearAuthStop(m.id, { dev: m }); } else x.G.markAuthStopped(m.id, m, '거부'); return true; }).length; if (x.rejected && !x.wasPassed) { checked += 1; if (x.pw === P1) resumed += sent === mates.length ? 1 : 0; else assert.ok(sent <= 1, `거부된 비밀번호가 ${sent}대에 나갔다: ${x.log.join(' → ')}`); } x.wasPassed = x.passed; },
  };
  const names = Object.keys(STEPS);
  for (let i = 0; i < 4_000; i++) {
    const real = new Set(PLACES.filter(() => rnd(2))); const x = { G: placeGuard(name), cur: at(PLACES[0]), live: [], pw: P1, rejected: false, passed: false, wasPassed: false, log: [] };
    x.valid = (d) => d.password === x.pw && real.has(d.host);
    x.login = (d) => { if (x.valid(d)) { x.live.push({ ...d }); return; } x.G.markAuthStopped('d1', d, '거부'); if (d.password === P1) x.rejected = true; };
    // 첫 걸음은 거부 — 탐침이 통해 이미 열린 비밀번호(그 뒤의 거부는 그 대상만의 사정이다 — 127회차)는 이 규칙의 대상이 아니다
    shifted(now, () => { x.G.authStopFor(x.cur); x.G.markAuthStopped('d1', x.cur, '거부'); x.rejected = true; });
    for (let k = 4 + rnd(12); k > 0; k--) { const step = k === 1 ? '나머지의 주기' : names[rnd(names.length)]; x.log.push(step); shifted(now, () => STEPS[step](x)); }
  }
  fs.rmdirSync(F); assert.ok(checked > 1_000, `확인한 주기 ${checked}`); assert.ok(resumed > 100, `모두 다시 돈 주기 ${resumed}`);
});

test('⑭-4 연결 시험이 정지를 푸는 때 — 시험에 쓴 접속처 · 자격이 지금 등록부의 것일 때만', () => {
  const G = placeGuard('mv14e-auth-stops.json'); const a = at('192.0.2.1'); const on = () => G.peekAuthStop(a)?.attempts ?? null; G.markAuthStopped('d1', a, '거부');
  for (const [why, used, saved] of [['새로 입력한 비밀번호', { ...a, password: 'Other#77' }, a], ['바꿔 본 주소', at('192.0.2.2'), a], ['등록 전 시험', a, null], ['id 없는 시험', { ...a, id: undefined }, a], ['다른 장비', { ...a, id: 'd2' }, a], ['바꿔 본 장비 종류', { ...a, type: 'x' }, { ...a, type: 'y' }], ['시험하는 사이 등록부의 비밀번호를 고쳤다', a, { ...a, password: 'Other#77' }]]) { assert.equal(G.clearByTest(used, saved), false, why); assert.equal(on(), 1, why); }
  assert.equal(G.clearByTest({ ...a }, a), true, '저장값 그대로 통했다'); assert.equal(on(), null); assert.equal(G.clearByTest(a, a), false, '풀 것이 없다');
  // 못 읽는 동안에도 — 새 비밀번호로 통한 시험은 옛 비밀번호의 다른 대상을 열지 않고, 저장값으로 통한 시험은 연다
  const F = fileOf('mv14f-auth-stops.json'); fs.mkdirSync(F); const U = placeGuard('mv14f-auth-stops.json'); const mate = { ...at('192.0.2.9'), id: 'd9' }; assert.equal(U.authStopFor(a), null); U.markAuthStopped('d1', a, '거부');
  U.clearByTest({ ...a, password: 'Other#77' }, a); assert.ok(U.authStopFor(mate)); assert.ok(U.authStopFor(a)); U.clearByTest(a, a); assert.equal([a, mate].filter((d) => !U.authStopFor(d)).length > 0, true, '저장값으로 통했다 — 다시 돈다'); fs.rmdirSync(F);
});

/* ── 도구마다: 실제 등록부에 저장하고, 그 도구가 실제로 넘기는 대상으로 본다 ── */
const closedPort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const must = (r) => { assert.ok(r && r.ok !== false, JSON.stringify(r)); return r; };
const base = { username: 'admin', password: PW };

/**
 * save(id, 칸) → id · now(id) → 지금 등록부에서 그 도구가 넘기는 대상 · keep = 고쳐도 그대로 멈춰야 하는 것 · to = 고치면 풀려야 하는 것 · stopId = 정지 기록의 id.
 * loose = 접속처가 아니라 자격이 바뀌는 고침(옛 사본을 가릴 필요가 없다 — 지문이 다르다).
 */
const movedCase = (name, { guard, save, now, from, keep = [], to, loose = [], stopId = (id) => id }) => {
  guard._resetForTest(); const id = save(null, from); const sid = stopId(id); const dev = () => now(id); const mark = (d = dev()) => guard.markAuthStopped(sid, d, 'HTTP 401'); const stop = (d = dev()) => guard.authStopFor(d);
  mark(); assert.equal(stop()?.attempts, 1, `${name} 전제 — 멈췄다`);
  for (const k of [{ name: '이름만' }, {}, ...keep]) {
    for (let i = 0; i < 2; i++) { save(id, { ...from, ...k }); assert.equal(stop()?.attempts, 1, `${name} — ${JSON.stringify(k)} 로는 풀리지 않는다`); }
    // 재시작 뒤의 첫 확인에도(같은 파일을 읽는 새 가드 — 접속처 글자가 달라졌으면 기록도 함께 맞춰져 있어야 한다)
    guard.flush(); fs.copyFileSync(guard._fileForTest(), fileOf('mv-boot-auth-stops.json')); const G2 = createAuthGuard({ file: 'mv-boot-auth-stops.json', placeOf: guard._placeForTest }); assert.equal(G2.authStopFor(dev())?.attempts, 1, `${name} — ${JSON.stringify(k)} 뒤에 재시작해도`);
    save(id, from); assert.equal(stop()?.attempts, 1);
    // 정지 기록 파일을 못 읽는 동안 고쳐도(파일의 기록은 옛 글자 그대로다 — 다른 접속처로 읽으면 거부된 비밀번호가 고친 대수만큼 나간다). 한 번 고침 · 고쳤다 되돌림 · 되돌렸다 다시 고침
    const F = guard._fileForTest(); guard.flush(); const kept = fs.readFileSync(F); const boot = () => createAuthGuard({ file: 'mv-boot-auth-stops.json', placeOf: guard._placeForTest, byMethod: guard._byMethodForTest }).authStopFor(dev())?.attempts;
    const blind = (steps, then) => { guard._resetForTest(); fs.rmSync(F, { force: true }); fs.mkdirSync(F); assert.ok(guard.unreadable(), '전제 — 못 읽는다'); for (const x of steps) save(id, { ...from, ...x }); fs.rmdirSync(F); fs.writeFileSync(F, kept); then(); guard._resetForTest(); fs.writeFileSync(F, kept); save(id, from); assert.equal(stop()?.attempts, 1); };
    for (const path of [[k], [k, {}], [k, {}, k]]) blind(path, () => {
      const say = `${name} — 못 읽는 동안 ${JSON.stringify(path)} 로 고친 뒤`; fs.writeFileSync(fileOf('mv-boot-auth-stops.json'), kept); assert.equal(boot(), 1, `${say} 읽히기 전에 재시작해도 멈춘 채다`);
      shifted(31_000, () => { assert.equal(guard.unreadable(), null); assert.equal(stop()?.attempts, 1, `${say} 파일이 읽혀도 멈춘 채다`); }); guard.flush(); fs.copyFileSync(F, fileOf('mv-boot-auth-stops.json')); assert.equal(boot(), 1, `${say} 읽힌 뒤 재시작해도`);
    });
    for (const t of to) if (!loose.includes(t)) blind([k, { ...k, ...t }, t], () => shifted(31_000, () => { assert.equal(guard.unreadable(), null); assert.equal(stop(), null, `${name} — 못 읽는 동안 ${JSON.stringify(k)} 에 이어 접속처(${JSON.stringify(t)})를 고쳤으면 풀린다`); }));
  }
  for (const t of to) {
    guard._resetForTest(); save(id, from); mark(); const old = dev(); assert.ok(stop());
    save(id, { ...from, ...t }); const cur = dev(); const say = `${name} — 접속처(${JSON.stringify(t)})를 고치고 같은 비밀번호를 다시 넣으면`;
    if (loose.includes(t)) { assert.equal(stop(cur), null, `${say} 풀린다`); continue; }
    assert.equal(stop(old)?.attempts, 0, `${say} 돌던 주기의 옛 사본은 건너뛴다`); mark(old); assert.equal(stop(cur), null, `${say} 풀린다(옛 사본의 늦은 거부는 적지 않는다)`);
    mark(cur); assert.equal(guard.clearAuthStop(sid, { dev: old }), false, `${say} 옛 사본의 늦은 성공은 새 기록을 풀지 않는다`); save(id, { ...from, ...t }); assert.equal(stop(cur)?.attempts, 1, `${say} 새 주소에서 거부되면 다시 멈추고, 같은 내용의 재저장으로 풀리지 않는다`);
    guard._resetForTest();
  }
  return id;
};
const byList = (R) => (id, o) => { const r = must(R.saveDevice({ ...(id ? { id } : {}), name: 'n1', ...base, ...o })); return id || r.id || r.device?.id || R.listDevices().at(-1).id; };

test('⑮ 스토리지 · SAN 스위치 · PDU · CVP — 접속처를 고친 저장에서만 풀린다', async () => {
  const ST = await import('../src/storage/registry.js'); const { storageAuthGuard } = await import('../src/storage/authGuard.js');
  movedCase('스토리지(SSH)', { guard: storageAuthGuard, save: byList(ST), now: (id) => ST.devicesForThisNode().find((d) => d.id === id), from: { type: 'isilon', host: '192.0.2.10', collectMethod: 'ssh', sshPort: 22 },
    keep: [{ host: ' 192.0.2.10 ' }, { collectMethod: 'api' }, { collectMethod: 'api', sshPort: 2222 }, { sshPort: '' }, { sshPort: '22' }], to: [{ host: '192.0.2.20' }, { sshPort: 2222 }] });
  // 쓰기에 실패한 저장은 접속처를 고친 것이 아니다 — 등록부에는 옛 주소가 남아 있고 정지도 그대로다.
  storageAuthGuard._resetForTest(); const dev0 = byList(ST)(null, { type: 'isilon', host: '192.0.2.35' }); const cur = () => ST.getDeviceWithSecret(dev0); storageAuthGuard.markAuthStopped(dev0, cur(), 'HTTP 401'); const rename = fs.renameSync; fs.renameSync = () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); };
  try { assert.throws(() => byList(ST)(dev0, { type: 'isilon', host: '192.0.2.36' }), /ENOSPC/); } finally { fs.renameSync = rename; } assert.equal(cur().host, '192.0.2.35'); assert.equal(storageAuthGuard.authStopFor(cur())?.attempts, 1, '저장 실패로는 풀리지 않는다');
  const SW = await import('../src/sanswitch/registry.js'); const SA = await import('../src/sanswitch/authGuard.js'); assert.equal((await import('../src/sanswitch/poller.js')).sanAuthGuard, SA.sanAuthGuard);
  movedCase('SAN(SSH)', { guard: SA.sanAuthGuard, save: byList(SW), now: SW.getDeviceWithSecret, from: { type: 'brocade', host: '192.0.2.11', sshPort: 22 }, keep: [{ collectMethod: 'rest' }, { collectMethod: 'rest', sshPort: 2222 }, { collectMethod: 'rest', sshPort: 2222, httpsPort: 8443 }, { sshPort: '' }, { sshPort: '22' }], to: [{ host: '192.0.2.21' }, { sshPort: 2222 }] });
  movedCase('SAN(REST)', { guard: SA.sanAuthGuard, save: byList(SW), now: SW.getDeviceWithSecret, from: { type: 'brocade', host: '192.0.2.12', collectMethod: 'rest', httpsPort: 443 }, keep: [{ sshPort: 2222 }, { collectMethod: 'ssh' }, { collectMethod: 'ssh', httpsPort: 8443 }, { httpsPort: '' }], to: [{ host: '192.0.2.22' }, { httpsPort: 8443 }] });
  const PR = await import('../src/pdu/registry.js'); const { pduAuthGuard } = await import('../src/pdu/authGuard.js');
  movedCase('PDU', { guard: pduAuthGuard, save: byList(PR), now: PR.getDeviceWithSecret, from: { host: '192.0.2.15', sshPort: 22 }, keep: [{ sshPort: undefined }, { sshPort: '22' }], to: [{ host: '192.0.2.25' }, { sshPort: 2222 }] });
  const CR = await import('../src/cvp/registry.js'); const CP = await import('../src/cvp/poller.js');
  movedCase('CVP', { guard: CP.cvpAuthGuard, save: (id, o) => { const r = must(CR.saveServer({ ...(id ? { id } : {}), name: 'c1', authMode: 'password', ...base, ...o })); return id || r.id || r.server?.id || CR.listServers().at(-1).id; }, now: (id) => CP.credOf(CR.getServerWithSecret(id)), from: { host: '192.0.2.13' }, to: [{ host: '192.0.2.23' }] });
});

test('⑯ vCenter · NSX · Horizon · GPU 물리 서버 — 접속처를 고친 저장에서만 풀리고, 지우고 다시 등록하면 접속처가 다를 때만 풀린다', async () => {
  const again = (name, { guard, sid, remove, add, now, h1, h2 }) => {
    guard._resetForTest(); must(add(h1)); guard.markAuthStopped(sid, now(), 'HTTP 401'); const old = now(); must(remove()); assert.equal(guard.markAuthStopped(sid, old, 'HTTP 401').attempts, 0, `${name} — 지운 뒤의 늦은 거부`);
    must(add(h1)); assert.equal(guard.authStopFor(now())?.attempts, 1, `${name} — 같은 접속처로 다시 등록하면 그대로 멈춘다`); must(remove()); must(add(h2)); assert.equal(guard.authStopFor(now()), null, `${name} — 고친 접속처로 다시 등록하면 풀린다`); must(remove());
  };
  const VR = await import('../src/vcenter/registry.js'); const { vcAuthGuard } = await import('../src/vcenter/restClient.js'); const { loadVcenterConfig } = await import('../src/config.js');
  const vcB = (o) => ({ id: 'vc-mv', name: 'v1', ...base, location: { city: 'x', country: 'KR', lat: 1, lng: 1 }, ...o }); const vcNow = (id = 'vc-mv') => loadVcenterConfig().vcenters.find((v) => v.id === id); const vcFrom = { host: 'https://192.0.2.16' };
  movedCase('vCenter', { guard: vcAuthGuard, save: (id, o) => { must(id ? VR.updateVcenter(id, vcB(o)) : VR.addVcenter(vcB(o))); return 'vc-mv'; }, now: vcNow, from: vcFrom, keep: [{ host: 'https://192.0.2.16/' }], to: [{ host: 'https://192.0.2.26' }] });
  must(VR.removeVcenter('vc-mv')); again('vCenter', { guard: vcAuthGuard, sid: 'vc-mv', remove: () => VR.removeVcenter('vc-mv'), add: (host) => VR.addVcenter(vcB({ host })), now: vcNow, h1: vcFrom.host, h2: 'https://192.0.2.36' });
  const NR = await import('../src/nsx/registry.js'); const { nsxAuthGuard } = await import('../src/nsx/client.js'); const nB = (o) => ({ id: 'nsx-mv', name: 'n1', ...base, ...o }); const nNow = (id = 'nsx-mv') => NR.loadRegistry().find((m) => m.id === id);
  movedCase('NSX', { guard: nsxAuthGuard, save: (id, o) => { must(id ? NR.updateManager(id, nB(o)) : NR.addManager(nB(o))); return 'nsx-mv'; }, now: nNow, from: { host: 'https://192.0.2.14' }, to: [{ host: 'https://192.0.2.24' }] });
  must(NR.removeManager('nsx-mv')); again('NSX', { guard: nsxAuthGuard, sid: 'nsx-mv', remove: () => NR.removeManager('nsx-mv'), add: (host) => NR.addManager(nB({ host })), now: nNow, h1: 'https://192.0.2.14', h2: 'https://192.0.2.34' });
  const HZ = await import('../src/horizon/horizon.js'); const { horizonAuthGuard } = await import('../src/horizon/authGuard.js'); const hB = (o) => ({ id: 'hz-mv', name: 'h1', domain: 'corp', ...base, ...o }); const hNow = (id = 'hz-mv') => HZ.loadHorizon().find((s) => s.id === id);
  movedCase('Horizon', { guard: horizonAuthGuard, save: (id, o) => { must(HZ.upsertHorizon(hB(o))); return 'hz-mv'; }, now: hNow, from: { host: 'https://192.0.2.17' }, to: [{ host: 'https://192.0.2.27' }, { domain: 'corp2' }] });
  must(HZ.removeHorizon('hz-mv')); again('Horizon', { guard: horizonAuthGuard, sid: 'hz-mv', remove: () => HZ.removeHorizon('hz-mv'), add: (host) => HZ.upsertHorizon(hB({ host })), now: hNow, h1: 'https://192.0.2.17', h2: 'https://192.0.2.37' });
  const GR = await import('../src/gpu/physicalRegistry.js'); const { gpuAuthGuard } = await import('../src/gpu/sshCollect.js'); const gB = (o) => ({ id: 'g-mv', name: 'g1', ...base, ...o });
  const gNow = (id = 'g-mv') => { const s = GR.getPhysicalRaw(id); return { id: `phys|${id}`, username: s.username, password: s.password, host: s.host, port: s.port }; };
  movedCase('GPU 물리 서버', { guard: gpuAuthGuard, stopId: (id) => `phys|${id}`, save: (id, o) => { must(id ? GR.updatePhysical(id, gB({ port: 22, ...o })) : GR.addPhysical(gB(o))); return 'g-mv'; }, now: gNow, from: { host: '192.0.2.18', port: 22 }, keep: [{ port: '' }, { port: '22' }], to: [{ host: '192.0.2.28' }, { port: 2222 }] });
  must(GR.removePhysical('g-mv')); again('GPU 물리 서버', { guard: gpuAuthGuard, sid: 'phys|g-mv', remove: () => GR.removePhysical('g-mv'), add: (host) => GR.addPhysical(gB({ host, port: 22 })), now: gNow, h1: '192.0.2.18', h2: '192.0.2.38' });
});

/** 예전 판이 남긴 기록(넓은 지문 · 접속처 없음)을 두고 **실제 주기 실행**을 돌린다. run() → 이번 주기에 멈춰서 건너뛰었나. */
const pollCase = async (name, guard, { id, stopId = id, cred, save, run }) => {
  const p1 = await closedPort(); let p2 = await closedPort(); while (p2 === p1) p2 = await closedPort();   // 커널이 같은 포트를 다시 줄 수 있다
  save(p1); guard._resetForTest(); fs.writeFileSync(guard._fileForTest(), JSON.stringify({ [stopId]: { credHash: credHashOf(cred), since: 5, at: 6, attempts: 3, reason: '거부' } }));
  assert.equal(await run(), true, `${name} — 업그레이드 뒤 첫 주기에도 멈춰 있다(거부된 비밀번호를 다시 보내지 않는다)`);
  save(p1); assert.equal(await run(), true, `${name} — 그대로 저장하면 계속 멈춘다`);
  save(p2); assert.equal(await run(), false, `${name} — 접속처를 고치고 같은 비밀번호를 다시 넣으면 다음 주기에 붙는다`);
};

test('⑰ PDU · GPU 물리 서버 · Horizon — 주기 실행이 예전 기록으로 멈춰 있다가, 접속처를 고치면 다음 주기에 붙는다', async () => {
  const PR = await import('../src/pdu/registry.js'); const PP = await import('../src/pdu/poller.js'); let pid = null;
  const pdu = (port) => { const r = must(PR.saveDevice({ ...(pid ? { id: pid } : {}), name: 'p1', host: '127.0.0.1', sshPort: port, ...base })); pid ||= r.id || r.device?.id || PR.listDevices().at(-1).id; };
  pdu(1); await pollCase('PDU', (await import('../src/pdu/authGuard.js')).pduAuthGuard, { id: pid, cred: base, save: pdu, run: async () => { await PP.collectDeviceNow(pid, { periodic: true }); return !!PP.getLocalSnapshot(pid)?.authStopped; } });
  const GR = await import('../src/gpu/physicalRegistry.js'); const GP = await import('../src/gpu/physicalPoller.js'); const { getPhysicalGpu } = await import('../src/gpu/physicalStore.js');
  const gpu = (port) => must(GR.getPhysicalRaw('g1') ? GR.updatePhysical('g1', { host: '192.0.2.40', port, ...base }) : GR.addPhysical({ id: 'g1', name: 'g1', host: '192.0.2.40', port, ...base }));
  await pollCase('GPU 물리 서버', (await import('../src/gpu/sshCollect.js')).gpuAuthGuard, { id: 'g1', stopId: 'phys|g1', cred: base, save: gpu, run: async () => {
    // GPU 물리 서버는 루프백을 받지 않는다 — 문서용 주소로 붙는 시도를 여기서 바로 거절하고 센다(실제 망으로 나가지 않는다).
    const real = net.Socket.prototype.connect; let tries = 0;
    net.Socket.prototype.connect = function (...args) { if (!JSON.stringify(args.slice(0, 2)).includes('192.0.2.40')) return real.apply(this, args); tries += 1; process.nextTick(() => this.destroy(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))); return this; };
    try { await GP.pollPhysicalOnce(); } finally { net.Socket.prototype.connect = real; }
    const stopped = !!getPhysicalGpu('g1')?.authStopped; assert.equal(tries > 0, !stopped, `멈췄으면 접속하지 않는다(시도 ${tries}회)`); return stopped;
  } });
  const HZ = await import('../src/horizon/horizon.js'); const HP = await import('../src/horizon/sessionPoller.js'); (await import('../src/horizon/sessionSettings.js')).save({ enabled: true });
  const hz = (port) => must(HZ.upsertHorizon({ id: 'h1', name: 'h1', host: `https://127.0.0.1:${port}`, domain: 'corp', ...base }));
  const run = async () => { const r = await HP.runHzSessionsNow('schedule'); assert.ok(r.errors?.length, JSON.stringify(r).slice(0, 300)); return r.errors.some((e) => String(e.error).startsWith('인증 실패로 주기 수집을 멈췄습니다')); };
  await pollCase('Horizon', (await import('../src/horizon/authGuard.js')).horizonAuthGuard, { id: 'h1', cred: base, save: hz, run });
});

test('⑱ 엣지의 설정 받기 — 중앙에서 접속처를 고치면 한 번 풀린다 · 되풀이 받기로는 풀리지 않는다 · 엣지 이름을 바꿔도 같은 id 가 둘이 되지 않는다', async () => {
  const { config } = await import('../src/config.js'); const was = config.agent.name; const CP = await import('../src/cvp/poller.js');
  const KINDS = [
    ['스토리지', await import('../src/storage/registry.js'), (R, l) => R.applyPulledDevices(l), (R, id) => R.getDeviceWithSecret(id), (R) => R.listDevices(), (await import('../src/storage/authGuard.js')).storageAuthGuard, { type: 'isilon', collectMethod: 'ssh', sshPort: 22 }],
    ['SAN', await import('../src/sanswitch/registry.js'), (R, l) => R.applyPulledDevices(l), (R, id) => R.getDeviceWithSecret(id), (R) => R.listDevices(), (await import('../src/sanswitch/authGuard.js')).sanAuthGuard, { type: 'brocade', sshPort: 22 }],
    ['CVP', await import('../src/cvp/registry.js'), (R, l) => R.applyPulledServers(l), (R, id) => CP.credOf(R.getServerWithSecret(id)), (R) => R.listServers(), CP.cvpAuthGuard, { authMode: 'password' }],
  ];
  try {
    for (const [name, R, apply, now, list, guard, kind] of KINDS) {
      guard._resetForTest(); config.agent.name = 'edge-old'; const item = (o = {}) => ({ id: 'pull-1', name: 'x', host: '192.0.2.50', agent: 'edge-old', enabled: true, ...base, ...kind, ...o }); const count = () => list(R).filter((d) => d.id === 'pull-1').length;
      apply(R, [item()]); guard.markAuthStopped('pull-1', now(R, 'pull-1'), 'HTTP 401');
      for (let i = 0; i < 3; i++) { apply(R, [item()]); assert.equal(guard.authStopFor(now(R, 'pull-1'))?.attempts, 1, `${name} — 되풀이 받기`); }
      apply(R, [item({ host: '192.0.2.51' })]); assert.equal(guard.authStopFor(now(R, 'pull-1')), null, `${name} — 중앙에서 주소를 고쳤다`); guard.markAuthStopped('pull-1', now(R, 'pull-1'), 'HTTP 401');
      apply(R, [item({ host: '192.0.2.51' })]); assert.equal(guard.authStopFor(now(R, 'pull-1'))?.attempts, 1, `${name} — 새 주소의 거부는 되풀이 받기로 풀리지 않는다`);
      // 중앙에서 껐다가(받은 목록에서 빠진다) 다시 켰다 — 주소를 고쳤을 때만 풀린다.
      apply(R, []); apply(R, [item({ host: '192.0.2.51' })]); assert.equal(guard.authStopFor(now(R, 'pull-1'))?.attempts, 1, `${name} — 껐다가 그대로 켬`); apply(R, []); apply(R, [item({ host: '192.0.2.52' })]); assert.equal(guard.authStopFor(now(R, 'pull-1')), null, `${name} — 껐다가 주소를 고쳐 켬`); apply(R, [item({ host: '192.0.2.51' })]); guard.markAuthStopped('pull-1', now(R, 'pull-1'), 'HTTP 401');
      // 엣지 이름을 바꿨다 — 옛 이름의 항목이 남으면 판정은 새 항목으로 · 접속은 옛 항목으로 하게 된다(거부된 비밀번호가 주기마다 나갔다).
      config.agent.name = 'edge-new'; for (let i = 0; i < 2; i++) { apply(R, [item({ host: '192.0.2.51', agent: 'edge-new' })]); assert.equal(count(), 1, `${name} — 같은 id 는 하나`); assert.equal(guard.authStopFor(now(R, 'pull-1'))?.attempts, 1, `${name} — 담당 이름은 접속처가 아니다`); }
      config.agent.name = 'EDGE-new '; apply(R, [item({ host: '192.0.2.51', agent: 'edge-new' })]); assert.equal(count(), 1); apply(R, []); assert.equal(count(), 0, `${name} — 이름의 대소문자 · 공백이 달라도 제 몫이다(빠지면 지워진다)`);
    }
  } finally { config.agent.name = was; }
});

test('⑲ 이 노드에서 등록한 것 · 남의 몫은 받은 목록과 id 가 같지 않으면 남는다(splitForPull)', async () => {
  const { splitForPull } = await import('../src/util/registryCore.js'); const L = [{ id: 'a', agent: 'E1' }, { id: 'b', agent: '' }, { id: 'c', agent: 'e2' }, { id: 7, agent: 'old' }];
  const r = splitForPull(L, [{ id: 'a' }, { id: '7' }, null], ' e1 '); assert.deepEqual(r.keep.map((d) => d.id), ['b', 'c']); assert.deepEqual([...r.mine], ['a']); assert.deepEqual(splitForPull(L, null, 'e2').keep.map((d) => d.id), ['a', 'b', 7]);
});

test('⑳ 아이실론 디렉터리 — 대상 설정 · 스토리지 등록부의 장비 주소 · 엣지 사본의 고침에서 풀린다 · 이름만 고치거나 되풀이 받기로는 풀리지 않는다', async () => {
  const C = await import('../src/isidu/collect.js'); const S = await import('../src/isidu/settings.js'); const ST = await import('../src/storage/registry.js'); const { ssrfBlockReason } = await import('../src/util/ssrfBlock.js'); C.authGuard._resetForTest();
  const saveDev = (id, host, o = {}) => { const r = must(ST.saveDevice({ ...(id ? { id } : {}), name: 'iso', type: 'isilon', host, ...base, ...o })); return id || r.id || r.device?.id || ST.listDevices().find((d) => d.name === 'iso').id; }; const devId = saveDev(null, '192.0.2.30');
  const ctx = () => ({ devices: ST.listDevices(), agents: [], dcs: [], pickAgent: () => ({ value: '' }), pickDatacenter: () => ({ value: '' }), ssrfBlockReason });
  const T = { key: { id: 't-key', auth: 'key', host: '192.0.2.30', port: 22, username: 'mon', path: '/ifs/a' }, dev: { id: 't-dev', auth: 'device', deviceId: devId, port: 22, path: '/ifs/a' }, kdev: { id: 't-kdev', auth: 'key', deviceId: devId, port: 22, username: 'mon', path: '/ifs/b' } };
  const put = (o = {}) => must(S.saveSettings({ targets: Object.entries(T).map(([k, t]) => ({ ...t, ...(o[k] || {}) })) }, ctx()));
  const live = (id) => S.resolveTarget(S.loadSettings().targets.find((t) => t.id === id), { devices: ST.listDevices() }); const cred = async (id) => (await C.credsFor(live(id))).credId; const stop = async (id) => { const a = C.authGuard.authStopFor(await cred(id)); assert.deepEqual(await C.authStopOf(live(id)), a && (await C.authStopOf(live(id))), '화면도 같은 판정'); return a?.attempts ?? null; };
  const all = async () => { const out = {}; for (const [k, t] of Object.entries(T)) out[k] = await stop(t.id); return out; }; const reset = async () => { C.authGuard._resetForTest(); put(); saveDev(devId, '192.0.2.30'); C.authGuard._resetForTest(); for (const t of Object.values(T)) C.authGuard.markAuthStopped(t.id, await cred(t.id), '거부'); };
  put(); await reset(); assert.deepEqual(await all(), { key: 1, dev: 1, kdev: 1 }, '전제');
  put({ key: { label: '이름' }, dev: { label: '이름' }, kdev: { path: '/ifs/c' } }); saveDev(devId, '192.0.2.30', { note: '메모' }); assert.deepEqual(await all(), { key: 1, dev: 1, kdev: 1 }, '이름 · 경로 · 메모');
  put({ key: { host: '192.0.2.31' } }); assert.deepEqual(await all(), { key: null, dev: 1, kdev: 1 }, '직접 적은 주소를 고쳤다'); await reset(); const was = await cred('t-dev'); put({ dev: { port: 2222 } }); assert.deepEqual(await all(), { key: 1, dev: null, kdev: 1 }, '포트를 고쳤다'); assert.equal(C.authGuard.authStopFor(was).attempts, 0, '앞 포트를 쥔 옛 사본');
  await reset(); const old = await cred('t-dev'); saveDev(devId, '192.0.2.32'); assert.deepEqual(await all(), { key: 1, dev: null, kdev: null }, '스토리지 등록부에서 그 장비의 주소를 고쳤다'); assert.equal(C.authGuard.authStopFor(old).attempts, 0, '돌던 주기의 옛 사본');
  C.authGuard.markAuthStopped('t-dev', await cred('t-dev'), '새 주소의 거부'); saveDev(devId, '192.0.2.32', { username: 'admin2' }); C.authGuard.markAuthStopped('t-kdev', await cred('t-kdev'), '거부'); saveDev(devId, '192.0.2.32'); assert.equal((await all()).kdev, 1, '장비의 계정만 고친 것은 키로 붙는 대상과 무관하다');
  // 엣지: 중앙이 채워 보낸 사본 · 옛 사본에 없던 칸은 '바뀜' 이 아니다
  C.authGuard._resetForTest(); const e = (o = {}) => ({ id: 'e1', host: '192.0.2.60', port: 22, username: 'mon', auth: 'key', path: '/ifs/a', ...o }); const apply = (o) => { assert.equal(S.applyEdgeTargets([e(o)], 30).count, 1); return S.edgeTargets().targets[0]; };
  let t = apply(); C.authGuard.markAuthStopped('e1', (await C.credsFor(t)).credId, '거부'); for (let i = 0; i < 2; i++) { t = apply({ label: `이름${i}` }); assert.equal(C.authGuard.authStopFor((await C.credsFor(t)).credId)?.attempts, 1, '되풀이 받기'); }
  t = apply({ host: '192.0.2.61' }); assert.equal(C.authGuard.authStopFor((await C.credsFor(t)).credId), null, '중앙이 주소를 고쳤다');
  // 장비 계정으로 붙는 대상 — 스토리지 등록부의 고침과 대상 사본은 따로 받는다. 어느 쪽이 먼저 와도 새 주소는 풀리고 옛 주소의 늦은 거부는 적지 않는다.
  for (const first of ['device', 'target']) {
    C.authGuard._resetForTest(); saveDev(devId, '192.0.2.70'); const d = (host) => ({ id: 'e2', host, port: 22, username: 'admin', auth: 'device', deviceId: devId, path: '/ifs/a' }); const put2 = (host) => { S.applyEdgeTargets([d(host)], 30); return S.edgeTargets().targets.find((x) => x.id === 'e2'); }; const now = async () => (await C.credsFor(put2(ST.getDeviceWithSecret(devId).host))).credId;
    const oldCred = await now(); C.authGuard.markAuthStopped('e2', oldCred, '거부'); assert.equal(C.authGuard.authStopFor(oldCred)?.attempts, 1, '전제');
    if (first === 'device') { saveDev(devId, '192.0.2.71'); put2('192.0.2.71'); } else { put2('192.0.2.71'); saveDev(devId, '192.0.2.71'); put2('192.0.2.71'); }
    C.authGuard.markAuthStopped('e2', oldCred, '옛 주소의 늦은 거부'); assert.equal(C.authGuard.authStopFor(await now()), null, `${first} 가 먼저 와도 새 주소는 멈추지 않는다`);
  }
  assert.equal(S.targetAccessMoved({ auth: 'device', deviceId: 'x', host: '192.0.2.1', port: 22, username: 'a' }, { auth: 'device', deviceId: 'x', host: '192.0.2.2', port: 22, username: 'a' }), false, '장비 계정으로 붙는 대상의 주소는 스토리지 등록부의 저장에서 푼다(두 번 풀지 않게)');
});

test('㉑ Veeam — 작업이 도는 동안 접속처를 고쳤으면 늦은 거부로 고친 서버를 멈추지 않는다(중앙 실행 · 엣지 대행 · EM 상세)', async () => {
  const VR = await import('../src/veeam/registry.js'); const ER = await import('../src/veeam/em/registry.js'); const { authGuard: G } = await import('../src/veeam/poller.js'); const { dispatchOp } = await import('../src/veeam/run/dispatch.js'); const { runEdgeOp } = await import('../src/agent/veeamRunWorker.js'); const { config } = await import('../src/config.js');
  let n = 70; const v = (host, id) => must(VR.saveServer({ ...(id ? { id } : {}), name: 'v1', vcenterIds: ['vc-1'], host, ...base })); const refuse = (then = () => {}) => async () => { then(); return new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } }); };
  const RUN = [['중앙 실행', (id, f) => dispatchOp({ ...VR.getServerWithSecret(id) }, 'repos', {}, { fetchImpl: f })], ['엣지 대행', (id, f) => runEdgeOp({ kind: 'repos', serverId: id, ttlMs: 60_000, args: {} }, { fetchImpl: f, getServer: (x) => ({ ...VR.getServerWithSecret(x), pulled: true, agent: config.agent.name }) })]];
  for (const [name, run] of RUN) {
    const id = v(`192.0.2.${n++}`).id; const r = await run(id, refuse(() => v(`192.0.2.${n++}`, id))); assert.equal(r.authFailed, true, `${name} 전제 — ${JSON.stringify(r).slice(0, 200)}`); assert.equal(G.peekAuthStop(VR.getServerWithSecret(id)), null, `${name} — 도는 동안 고쳤다`);
    assert.equal((await run(id, refuse())).authFailed, true); assert.equal(G.peekAuthStop(VR.getServerWithSecret(id))?.attempts, 1, `${name} — 그대로면 멈춘다`);
  }
  const em = must(ER.saveEm({ name: 'e1', host: '192.0.2.90', ...base })); const old = { ...ER.getEmWithSecret(em.id) }; assert.equal(ER.isCurrentEmAccess(old), true); must(ER.saveEm({ id: em.id, name: 'e1', host: '192.0.2.91', ...base })); assert.equal(ER.isCurrentEmAccess(old), false); assert.equal(ER.isCurrentEmAccess(ER.getEmWithSecret(em.id)), true); assert.equal(ER.isCurrentEmAccess({ ...old, id: '없는 id' }), true, '등록부 밖의 원소는 견줄 것이 없다');
  assert.match(stripComments(fs.readFileSync(path.join(SRC, 'routes/api/veeam.js'), 'utf8')), /if \(e\?\.authFailed && isCurrentEmAccess\(em\)\) \{ emAuthGuard\.markAuthStopped/);
});

test('㉒ 게스트 조사 — 작업이 볼 vCenter 를 바꾸면 그 작업의 계정 정지만 풀린다(VM 단위 기록은 그 vCenter 의 것이라 남는다)', async () => {
  const { saveGuestScan, guestScanAuthGuard: G } = await import('../src/security/guestScanScheduler.js'); G._resetForTest(); const g = { guestUser: 'svc', guestPass: PW }; const j = saveGuestScan({ name: 'a', vcenterId: 'vc-1', ...g }); const k = saveGuestScan({ name: 'b', vcenterId: 'vc-1', ...g });
  const ids = [`gscan|${j.id}`, `gscan|${j.id}|vm-1`, `gscan|${k.id}`]; const cred = (id) => ({ id, username: 'svc', password: PW }); for (const id of ids) G.markAuthStopped(id, cred(id), '거부'); const left = () => ids.map((id) => !!G.authStopFor(cred(id)));
  saveGuestScan({ id: j.id, name: 'a2', vcenterId: 'vc-1' }); assert.deepEqual(left(), [true, true, true], '이름만'); saveGuestScan({ id: j.id, name: 'a2', vcenterId: 'vc-2', ...g }); assert.deepEqual(left(), [false, true, true]);
});

test('㉓ 등록부의 저장을 거치지 않은 vCenter 목록의 변경(수집 전용 프로세스의 배정 · 손 수정)도 다음 주기에 한 번 풀린다 · 같은 목록 · 이미 푼 것은 다시 풀지 않는다', async () => {
  const { store } = await import('../src/store.js'); const { vcAuthGuard: G } = await import('../src/vcenter/restClient.js'); const { config, loadVcenterConfig } = await import('../src/config.js'); const F = path.join(config.configDir, 'vcenters.json');
  const put = (...list) => { fs.writeFileSync(F, JSON.stringify({ vcenters: list })); const { vcenters } = loadVcenterConfig(); store._noteVcPlaces(vcenters); return vcenters[0]; }; const vc = (host, o = {}) => ({ id: 'vc-raw', name: 'v', host, ...base, ...o });
  G._resetForTest(); let cur = put(vc('https://192.0.2.70')); G.markAuthStopped('vc-raw', cur, 'HTTP 401'); cur = put(vc('https://192.0.2.70', { name: '이름만' })); assert.equal(G.authStopFor(cur)?.attempts, 1); cur = put(vc('192.0.2.70/')); assert.equal(G.authStopFor(cur)?.attempts, 1, '표기만');
  const old = cur; cur = put(vc('https://192.0.2.71')); assert.equal(G.authStopFor(cur), null, '고친 접속처'); assert.equal(AG.isMovedStop(G.authStopFor(old)), true, '돌던 주기의 옛 사본'); G.markAuthStopped('vc-raw', cur, 'HTTP 401'); store._noteVcPlaces(loadVcenterConfig().vcenters); assert.equal(G.authStopFor(cur)?.attempts, 1, '바뀌지 않은 목록');
  assert.ok(!JSON.stringify(store._vcPlaces).includes(PW), '비밀은 들고 있지 않는다'); fs.rmSync(F); loadVcenterConfig(); G._resetForTest();
});

test('㉔ 분류표 — 가드를 만드는 곳은 모두 접속처를 어떻게 다루는지 정해 여기 올린다 · 저장 때 푸는 등록부는 쓰기 함수에서 부른다', () => {
  const HOW = {
    // 등록부의 쓰기 함수가 releaseMovedStops 를 부른다(가드 자리 → 부르는 곳). 가드에는 옛 접속처의 사본을 가릴 placeOf 가 있다.
    onWrite: { 'storage/authGuard.js': ['storage/registry.js'], 'sanswitch/authGuard.js': ['sanswitch/registry.js'], 'pdu/authGuard.js': ['pdu/registry.js'], 'hyperv/authGuard.js': ['hyperv/registry.js'], 'cvp/authGuard.js': ['cvp/registry.js'], 'vcenter/restClient.js': ['vcenter/registry.js', 'store.js'], 'nsx/client.js': ['nsx/registry.js'], 'horizon/authGuard.js': ['horizon/horizon.js'], 'isidu/authGuard.js': ['isidu/settings.js', 'isidu/collect.js'], 'gpu/sshCollect.js': ['gpu/physicalRegistry.js'] },
    byAddr: ['bmstor/poller.js', 'bmusage/poller.js', 'diskbad/scan.js', 'idrac/poller.js'],   // 대상에 addr 을 실어 비교로 가른다(iDRAC 등록부를 함께 쓴다)
    inUser: ['bareos/service.js', 'focusmon/collector.js', 'mail/service.js', 'net/monitor.js'],   // 신원 글자에 주소 · 포트가 들어 있다
    onSave: ['veeam/em/poller.js', 'veeam/poller.js'],   // 저장 라우트가 접속처가 바뀐 서버의 기록을 지운다(routes/admin/veeam.js · veeamEm.js · agent/veeamConfigPull.js)
    byTarget: ['idrac/scanAuth.js', 'security/guestScanScheduler.js'],   // 기록 id 가 주소(대역 · IP)이거나 vCenter 의 게스트 계정이다
  };
  const walk = (dir, out = []) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.js')) out.push(p); } return out; };
  const code = new Map(walk(SRC).map((f) => [path.relative(SRC, f).split(path.sep).join('/'), stripComments(fs.readFileSync(f, 'utf8'))])); code.delete('util/authGuard.js');
  const made = [...code].filter(([, c]) => /createAuthGuard\(\{/.test(c)).map(([f]) => f).sort(); assert.deepEqual(made, [...Object.keys(HOW.onWrite), ...HOW.byAddr, ...HOW.inUser, ...HOW.onSave, ...HOW.byTarget].sort(), '새 가드는 접속처를 어떻게 다루는지 정해 이 표에 올린다');
  for (const f of made) assert.equal(/createAuthGuard\(\{[^\n]*placeOf/.test(code.get(f)), f in HOW.onWrite, `${f} — placeOf`);
  assert.deepEqual([...code].filter(([, c]) => /(?<!import \{[^}]*)\breleaseMovedStops\(/.test(c)).map(([f]) => f).sort(), Object.values(HOW.onWrite).flat().sort(), '저장 때 푸는 자리');
  // 수집이 통해서 푸는 자리는 그 수집이 쓴 장비 사본을 넘긴다(고치기 전 접속처의 늦은 성공이 새 접속처의 기록을 풀지 않게). 연결 시험은 시험에 쓴 것과 지금 등록부의 것이 같을 때만 푼다(clearByTest — 아래 표).
  const SUCCESS = { 'store.js': 1, 'nsx/store.js': 1, 'sanswitch/poller.js': 1, 'sanswitch/flowJobs.js': 1, 'storage/poller.js': 1, 'storage/inspect/runner.js': 1, 'storage/nodeLoadPoller.js': 1, 'cvp/poller.js': 2, 'horizon/sessionPoller.js': 1, 'isidu/collect.js': 2, 'pdu/poller.js': 1, 'hyperv/poller.js': 1, 'gpu/physicalPoller.js': 1 };
  for (const [f, n] of Object.entries(SUCCESS)) assert.equal((code.get(f).match(/clearAuthStop\([^;\n]*\{ dev(?::[^}]*)? \}\)/g) || []).length, n, `${f} — 성공으로 푸는 자리`);
  const BY_TEST = ['cvp/poller.js', 'horizon/horizon.js', 'nsx/registry.js', 'pdu/poller.js', 'sanswitch/poller.js', 'storage/poller.js', 'vcenter/registry.js'];
  assert.deepEqual([...code].filter(([, c]) => /\.clearByTest\(/.test(c)).map(([f]) => f).sort(), BY_TEST, '연결 시험이 정지를 푸는 자리');
  const addrs = [...code].filter(([f, c]) => /\baddr:\s*(?:authAddr|idracAddrKey)\(/.test(c)).map(([f]) => f).sort(); assert.deepEqual(addrs, ['bmusage/poller.js', 'idrac/authDev.js'], '확인마다 비교로 푸는 접속처(addr)는 iDRAC 등록부를 쓰는 네 도구만 싣는다 — 다른 도구가 실으면 확인과 기록이 어긋날 때마다 풀린다');
});
