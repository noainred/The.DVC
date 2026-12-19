/** collectWorker/testTasks.js — 시험 전용 일(COLLECT_WORKER_TEST_TASKS=1 일 때만 tasks.js 가 싣는다). 운영 경로에서 불리지 않는다. */
let cancelled = 0;
let started = 0;    // test.sleep 이 시작한 수 — 중단이 일을 시작하기 전에 오면 늘지 않는다(child.js run 의 가드)
let finished = 0;   // test.sleep 이 끝까지 잔 수 — 중단된 일은 늘리지 않는다
let abortSeen = false;
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const stop = () => { cancelled += 1; reject(Object.assign(new Error('중단됨'), { name: 'AbortError' })); };
  // 이미 끊긴 신호도 본다(2026-12-19) — 'abort' 이벤트는 한 번만 나서, 끊긴 뒤에 단 listener 는 영영 듣지 못한다(운영의 fetch 도 끊긴 신호에 곧바로 실패한다).
  if (signal?.aborted) { stop(); return; }
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); stop(); }, { once: true });
});
export const TEST_TASKS = {
  'test.echo': async (args) => args,
  'test.sleep': async (args, { signal }) => { started += 1; await sleep(Number(args?.ms) || 0, signal); finished += 1; return { slept: Number(args?.ms) || 0, tag: args?.tag ?? null }; },
  'test.fail': async (args) => { throw Object.assign(new Error(args?.message || '실패'), { code: args?.code, status: args?.status, secret: 'never-sent', cause: args?.cause ? Object.assign(new Error('원인'), { code: 'ECONNRESET' }) : undefined }); },
  'test.crash': async (args) => { if (args?.how === 'abort') process.abort(); process.exit(Number(args?.code) || 7); },
  'test.hang': async () => { for (;;) { /* 메인 스레드를 붙잡는다 — 감시가 끝내야 한다 */ } },   // eslint-disable-line no-constant-condition
  'test.stats': async () => ({ cancelled, started, finished, pid: process.pid }),
  'test.env': async (args) => Object.fromEntries((args?.keys || []).map((k) => [k, process.env[k] ?? null])),
  // 쓰기 금지 시험 — 작업자 안에서 쓰기 경로를 하나씩 시도하고 무엇이 어떻게 막혔는지 돌려준다(dir 은 시험의 임시 폴더).
  'test.write': async (args) => {
    const fs = await import('node:fs'); const path = await import('node:path'); const cp = await import('node:child_process');
    const aw = await import('../util/atomicWrite.js'); const sq = await import('../util/sqliteOpen.js');
    const out = {}; const f = (n) => path.join(String(args?.dir), n);
    const tri = async (k, fn) => { try { const v = await fn(); out[k] = v === undefined ? 'ALLOWED' : v; } catch (e) { out[k] = e?.code || String(e?.message || e).slice(0, 80); } };
    await tri('atomicSync', () => aw.atomicWriteFileSync(f('a.dat'), '{}'));
    await tri('atomicAsync', async () => { await aw.atomicWriteFileAsync(f('b.dat'), '{}'); });
    await tri('preserve', () => String(aw.preserveCorrupt(f('corrupt.dat'), 'x')));
    await tri('sweep', () => String(aw.sweepStaleAsyncTmp(f('swept.dat'))));
    await tri('rawWrite', () => fs.writeFileSync(f('raw.txt'), 'x'));
    await tri('rawAppend', () => fs.appendFileSync(f('raw2.txt'), 'x'));
    await tri('mkdir', () => fs.mkdirSync(f('d')));
    await tri('rename', () => fs.renameSync(f('corrupt.dat'), f('moved.dat')));
    await tri('unlink', () => fs.unlinkSync(f('corrupt.dat')));
    await tri('spawn', () => { const r = cp.spawnSync(process.execPath, ['-e', '0']); if (r.error) throw r.error; });
    // 핸들은 가짜다(닫혔는지만 본다) — 작업자에서는 PRAGMA 전에 닫고 던져야 한다. 진짜 핸들을 여기서 만들면 그 생성이 이미 파일을 만든다(스윕이 작업자 모듈의 생성을 막는다).
    const fakeDb = { closed: false, close() { this.closed = true; }, exec() { throw new Error('PRAGMA 가 실행됐다'); } };
    await tri('sqlite', () => { try { sq.openSqlite(fakeDb); } catch (e) { return `${e?.code}${fakeDb.closed ? '+closed' : ''}`; } return 'ALLOWED'; });
    await tri('peerTrust', async () => { const pt = await import('../security/peerTrust.js'); pt.checkPeer('tls', '10.0.0.1', 443, 'AA'.repeat(32)); });
    await tri('peerList', async () => { const pt = await import('../security/peerTrust.js'); pt.listPeers(); });
    out.read = fs.readFileSync(f('corrupt.dat'), 'utf8');
    out.permission = process.permission ? { fsWrite: process.permission.has('fs.write'), fsRead: process.permission.has('fs.read'), child: process.permission.has('child') } : null;
    out.execArgv = process.execArgv;
    return out;
  },
  // 작업자 안의 감사 줄 — 통로로 포탈에 간다(직접 쓰지 않는다).
  'test.audit': async (args) => { const a = await import('../audit.js'); a.logAudit({ user: 'system', action: args?.action, target: 't', detail: 'd' }); a.logAuditMany([{ action: `${args?.action}-2` }, { action: `${args?.action}-3` }]); return true; },
  // 장비 TLS 연결 함수로 한 번 요청한다(작업자의 인증서 판정 경로 — 포탈에 묻는다). 돌려주는 것: 상태 코드 또는 오류의 아는 칸.
  'test.tlsFetch': async (args) => {
    const { Agent } = await import('undici'); const T = await import('../security/tlsTrust.js'); const { withSsrfLookup } = await import('../util/ssrfLookup.js');
    const agent = new Agent({ connect: T.deviceTlsConnect({ subsystem: args?.subsystem || 'storage', mode: args?.mode || 'verify', tls: withSsrfLookup({}) }) });   // 운영 수집기와 같은 꼴(lookup: ssrfLookup — 시험은 SSRF_ALLOW_LOOPBACK 으로 루프백을 연다)
    try {
      const r = await fetch(args.url, { dispatcher: agent, method: 'POST', headers: { authorization: 'Basic c2VjcmV0' }, body: 'x', signal: AbortSignal.timeout(Number(args?.timeoutMs) || 15_000) });
      await r.arrayBuffer();
      return { ok: true, status: r.status };
    } catch (e) {
      const p = T.tlsPeerErrorOf(e);
      return { ok: false, code: p?.code || e?.cause?.code || e?.code || null, reason: p?.tlsPeer?.reason || null, workerFault: p?.workerFault || null, message: String(p?.message || e?.cause?.message || e?.message).slice(0, 600) };
    } finally { await agent.close().catch(() => {}); }
  },
  // 포탈에 묻는다(시한 · 거절 시험).
  'test.ask': async (args) => { const wm = await import('../util/workerMode.js'); try { return { ok: true, value: await wm.workerAsk(args?.kind, args?.payload, { timeoutMs: Number(args?.timeoutMs) || 10_000 }) }; } catch (e) { return { ok: false, code: e?.code || null, askFail: e?.askFail || null, message: String(e?.message || e).slice(0, 200) }; } },
  // 1단계 점검 수정의 시험용: 복제할 수 없는 결과 · 일이 끝난 뒤 신호가 끊겼는가 · 콘솔 줄 · 알림 쏟아내기
  'test.badResult': async () => ({ fn() { return 1; } }),
  'test.jsonOdd': async () => ({ nan: NaN, inf: Infinity, list: [1, undefined, 3], gone: undefined, keep: 0 }),
  'test.abortSeen': async (args, { signal }) => {
    if (args?.mode === 'read') return { seen: abortSeen };
    abortSeen = false;
    signal.addEventListener('abort', () => { abortSeen = true; }, { once: true });
    if (args?.mode === 'fail') throw Object.assign(new Error('일부러 실패'), { code: 'ETEST' });
    return { armed: true };
  },
  'test.log': async (args) => { console.log(args?.out || 'out-line'); console.warn(args?.warn || '[collect] 경고 줄'); console.error(args?.err || '[collect] vc-x 연결 실패: 시험'); if (args?.long) console.log('L'.repeat(Number(args.long))); return true; },
  'test.spam': async (args) => { const wm = await import('../util/workerMode.js'); let n = 0; for (let i = 0; i < (Number(args?.n) || 0); i++) if (wm.workerNote('tls-count', { subsystem: 'zz', key: 'plain' })) n += 1; return { n }; },
  'test.burn': async (args) => { const until = Date.now() + (Number(args?.ms) || 50); let n = 0; while (Date.now() < until) n += 1; return { n }; },
};
