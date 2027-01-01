/**
 * test/_pwBox.js — 서버 관리자 비밀번호 일괄 변경 시험의 가짜 서버 묶음 · 가짜 통로 · 가짜 엣지(서버에 접속하지 않는다).
 *
 * 부르는 시험 파일은 **첫 import** 로 `./_isolateConfig.js` 를 부른 뒤 `const box = await pwBox('꼬리표')` 를 한 번만 한다(설정 폴더를 정하고 모듈을 불러온다).
 * 가짜 서버 한 대: { acc:{계정:값} · noDirect:[계정](직접 로그인 막힘) · dir:[계정](디렉터리 계정) · sudo · suBroken · down(닿지 못함 — 글자면 통로가 말하는 까닭: 'other-vcenter' 등) · probeFail(점검이 실패) · family,
 *   probe(점검 결과에 덮을 칸 — sudoAsk · su · uid …) · su:(계정, 값, 이름을 적는 함수) => su 의 답 · hash(true 면 해시 대조가 된다 · 글자면 그 답 — 'unknown' = 대조할 도구가 없음) ·
 *   change: 'ok'(기본) | 'lost'(바꾸고 결과를 못 받음) | 'lost-same'(바꾸지 않고 결과를 못 받음) | 'policy'(거절) | 'error'(명령 오류 — 바꾸지 않음) | 함수 }. `log` = 보낸 인증 열(통로:계정/값 번호) · `changed` = 변경 명령을 받은 계정.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** 시험의 기존 값 후보(번호로 기록한다 — 1부터). */
export const CANDS = ['Cand-One-0001!', 'Cand-Two-0002!', 'Cand-Three-0003!', 'Cand-Four-0004!', 'Cand-Five-0005!'];
export const HOUR = 3_700_000;

/** @param {{source?:'live'}} [o] source = 데이터 소스(주지 않으면 기본값 mock — 저장소는 데모 것이다: pwrotate/demoMode.js). 등록부 · 대상 목록을 실제로 읽는 시험은 live */
export async function pwBox(tag, { source = '' } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `${tag}-`));
  process.env.CONFIG_DIR = tmp;
  if (source) process.env.DATA_SOURCE = source; else delete process.env.DATA_SOURCE;
  delete process.env.SSRF_ALLOW_LOOPBACK;
  for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
  const O = await import('../src/pwrotate/ops.js');
  const R = await import('../src/pwrotate/runner.js');
  const X = await import('../src/pwrotate/exec.js');
  const E = await import('../src/pwrotate/edgeOps.js');
  const V = await import('../src/pwrotate/views.js');
  const L = await import('../src/pwrotate/ledger.js');
  const St = await import('../src/pwrotate/settings.js');
  const { openStrict } = await import('../src/pwrotate/vault.js');
  const db = await (await import('../src/pwrotate/db.js')).pwDb();

  const servers = new Map();   // 주소 → 가짜 서버
  const num = (pw) => { const i = CANDS.indexOf(pw); return i < 0 ? '?' : String(i + 1); };
  const srvOf = (t) => servers.get(t.host);
  const shut = (sv) => ({ login: 'unreachable', sent: false, ...(typeof sv?.down === 'string' ? { code: sv.down } : {}) });
  const chan = (kind) => ({ kind, errorKinds: {},
    async open(t, account, password) {
      const sv = srvOf(t); if (!sv || sv.down) return shut(sv);
      (sv.log ||= []).push(`${kind}:${account}/${num(password)}`);
      if (sv.acc[account] !== password || sv.noDirect?.includes(account)) return { login: 'reject' };
      // 게스트 · WinRM 통로는 명령마다 로그인한다(chGuest.js · chWinrm.js) — 연 뒤에 다른 통로가 비밀번호를 바꾸면 그 뒤의 명령은 거부된다
      const keeps = kind !== 'guest' && kind !== 'winrm'; let cred = password; const refused = () => { if (keeps || sv.acc[account] === cred) return false; sv.log.push(`${kind}:${account}/거부`); return true; };
      return { login: 'ok', session: { persistent: keeps, family: t.family,
        async probe(accts) {
          if (sv.probeFail || refused()) throw new Error('점검 실패(시험)');
          const o = {}; for (const a of accts) o[a] = sv.dir?.includes(a) ? 'directory' : sv.acc[a] != null ? 'local' : 'missing';
          if (t.family === 'windows') return { isAdmin: true, isDc: false, builtinAdmin: 'Administrator', domain: false, accounts: o };
          if (t.family === 'device') return { accounts: o, deviceAccounts: 2 };
          return { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : 'none', accounts: o, uses: {}, askCost: false, ...(sv.probe || {}) };
        },
        async trySudo() { return sv.sudo || 'not-allowed'; },
        async trySu(a, pw) { if (sv.suBroken) return 'error'; sv.log.push(`${kind}:su ${a}/${num(pw)}`); return sv.su ? sv.su(a, pw) : sv.acc[a] === pw ? 'ok' : 'reject'; },
        async trySuDropped(a, pw) { sv.log.push(`${kind}:sud ${a}/${num(pw)}`); return sv.su ? sv.su(a, pw) : sv.acc[a] === pw ? 'ok' : 'reject'; },
        ...(sv.hash ? { async verifyHash(p) { sv.log.push(`${kind}:hash ${p.account}`); return sv.hash !== true ? sv.hash : sv.acc[p.account] === p.value ? 'ok' : 'reject'; } } : {}),
        async change(p) {
          if (refused()) return { ok: false, code: 'auth-reject', atLogin: true };
          (sv.changed ||= []).push(p.account);
          const how = await (typeof sv.change === 'function' ? sv.change(p) : sv.change || 'ok');
          if (how === 'policy') return { ok: false, code: 'policy-reject' };
          if (how === 'error') return { ok: false, code: 'change-error' };
          if (how !== 'lost-same') sv.acc[p.account] = p.newValue;
          return how === 'ok' ? { ok: true } : { ok: false, unknown: true };
        },
        rekey(v) { cred = v; }, async close() {} } };
    },
    async validate(t, a, pw) { const sv = srvOf(t); if (!sv || sv.down) return shut(sv); return sv.acc[a] === pw ? 'ok' : 'unknown'; },
  });

  let seq = 0;
  const ipOf = (net) => { seq += 1; return `10.${net}.${Math.floor(seq / 250)}.${(seq % 250) + 1}`; };
  const row0 = { noChannel: '', port: 0, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', twin: null };
  const lin = (id, o = {}) => ({ ...row0, key: `vm:vc1:${id}`, kind: 'vm-linux', family: 'linux', channel: 'guest', name: id, hostName: id, ip: ipOf(93), moref: id, ...o });
  const win = (id, o = {}) => ({ ...row0, key: `vm:vc1:${id}`, kind: 'vm-windows', family: 'windows', channel: 'guest', name: id, hostName: id, ip: ipOf(95), moref: id, ...o });
  const idr = (id, account, o = {}) => ({ ...row0, key: `idrac:${id}`, kind: 'idrac', family: 'device', channel: 'idrac', name: id, hostName: id, ip: `https://${ipOf(94)}`, account, ...o });
  const put = (t, sv) => { servers.set(t.ip, sv); return sv; };

  /** 전부 처음으로 — 설정은 '2인 승인 끔 · 한 단계(100%) · 재검증 없음 · 저장 계정 갱신 없음' 에서 시작한다. */
  const reset = async (o = {}) => {
    servers.clear();
    X._setChannelsForTest(() => ({ ssh: chan('ssh'), guest: chan('guest'), winrm: chan('winrm'), idrac: chan('idrac') }));
    E._resetForTest(); R._resetRunnerForTest();
    await St.saveSettings({ ...St.DEFAULTS, twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, credSync: false, ...o });
  };
  const mk = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: CANDS, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } });
  const row = (opId, key) => db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', opId, key?.key || key);
  const st = (opId, key) => { const r = row(opId, key); return [r.state, r.reason || '']; };
  const pre = (opId, key) => { const r = row(opId, key); return [r.pre_state, r.pre_reason]; };
  const led = (key, account) => db.get('SELECT * FROM ledger WHERE key = ? AND account = ?', key?.key || key, account);
  /** 원장 칸의 값(시험에서만 연다). */
  const val = async (key, account, field = 'cur') => { const r = led(key, account); if (!r?.[field]) return null; return openStrict(r[field]).value; };
  /** 시간이 흐른 것처럼 — 시도 기록 · 보류(답을 받지 못한 시도) · 원장 이력을 함께 옛날로 옮긴다(이력을 두고 가면 거부가 '보내기 전' 의 것이 된다 — `runner.verifyInput`). */
  const age = (ms) => { for (const t of ['attempts', 'attempt_holds', 'ledger_hist', 'ledger_stale', 'reverify_sent']) db.run(`UPDATE ${t} SET ts = ts - ?`, ms); db.run('UPDATE attempt_holds SET put_at = put_at - ? WHERE put_at IS NOT NULL', ms); db.run('UPDATE ledger_stale SET login = login - ? WHERE login IS NOT NULL', ms); db.run('UPDATE ledger SET verified_at = verified_at - ? WHERE verified_at IS NOT NULL', ms); };   // 확정한 시각도 함께 — 거부와 확정의 앞뒤를 견주는 규칙이 있다(ledger.attemptState)
  const precheck = async (id, o = {}) => { const r = await R.startPrecheck(id, o); await r.done; return r; };
  const plan = (id, secrets = {}) => R.makePlan(id, secrets, { by: 'alice' });
  const wave = async (id, o = {}) => { const r = await R.startWave(id, { by: 'alice', ...o }); await r.done; return r; };
  const verify = async (id, o = {}) => { const r = await R.startVerify(id, o); await r.done; return r; };
  const op = (id) => O.opRow(id);

  /**
   * 가짜 엣지가 묶음 하나를 돈다: 인출 → 시작 확인 → (make 가 있으면 그 답 · 없으면 같은 실행기로 실제 실행) → 회신.
   * @param {(job:object, targets:object[]) => any} [make] 회신을 지어낸다(undefined 를 돌려주면 회신하지 않는다)
   * @param {{lose?:boolean}} [o] lose = 회신하지 않고 그 묶음의 회신 시한을 곧바로 지나게 한다('결과를 보내지 않음' — 몇 분을 기다리지 않는다)
   */
  const edgeTurn = async (agent, make = null, { startAck = true, tries = 400, lose = false } = {}) => {
    let job = null; let late = null;
    const real = globalThis.setTimeout;
    const catching = (fn) => { globalThis.setTimeout = (cb, ...a) => { late = cb; return real(cb, ...a); }; try { return fn(); } finally { globalThis.setTimeout = real; } };   // 회신 시한은 승인(옛 엣지는 인출) 때 걸린다
    for (let i = 0; i < tries && !job; i += 1) { job = catching(() => E.takeEdgeJobs(agent, { startAck, tls: true, enc: true })[0] || null); if (!job) await new Promise((r) => { real(r, 5); }); }
    if (!job) throw new Error(`엣지 ${agent} 가 가져갈 묶음이 없습니다(시험)`);
    if (job.needStart) { const go = catching(() => E.startEdgeJob(job.id, agent)); if (!go.go) return { job, refused: go }; }
    const targets = job.args.targets.map((t) => ({ ...t, ...(job.secretArgs?.targets?.[t.key] || {}) }));
    const result = make ? await make(job, targets) : { ok: true, results: await X.runBatch({ mode: job.kind, targets }, { concurrency: 4 }) };
    if (lose) late(); else if (result !== undefined) E.completeEdgeJob(job.id, agent, result);
    return { job, targets, result };
  };

  return { O, R, X, E, V, L, St, db, C: CANDS, HOUR, tmp, servers, chan, lin, win, idr, put, reset, mk, row, st, pre, led, val, age, precheck, plan, wave, verify, op, edgeTurn };
}
