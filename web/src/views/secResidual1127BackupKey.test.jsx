/**
 * 보안 잔여 11-27 후속(반증 2회차 [11]) — 포탈 백업 화면의 '이 백업에는 비밀 키가 없다' 표지.
 * 백업(server/src/backup/service.js)은 .json · .env 만 담고(secrets-key · auth-secret 은 확장자가 없어 빠진다) .env 의 키 · 토큰 값은 가린다.
 * 예전 문서가 반대로 적어 운영자가 키를 따로 보관하지 않을 수 있었다 — 화면이 늘 같은 사실을 말한다(조건 없음: 사실은 늘 참이고, 권고가 '암호화이면' 을 스스로 말한다).
 * 실행기는 audit2733k · secResidual1127Installer 와 같은 아주 작은 훅 실행기다(node 환경 · DOM 없음 — 레이아웃은 Chromium 몫).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';

const H = vi.hoisted(() => {
  const H = { rt: null, api: {} };
  const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  const slot = (init) => {
    const rt = H.rt; const i = rt.i++;
    if (!(i in rt.slots)) rt.slots[i] = init();
    return [rt, i, rt.slots[i]];
  };
  const schedule = (rt) => {
    if (rt.queued || rt.dead) return;
    rt.queued = true;
    queueMicrotask(() => { rt.queued = false; H.render(rt); });
  };
  H.hooks = {
    useState(init) {
      const [rt, , s] = slot(() => ({ v: typeof init === 'function' ? init() : init }));
      if (!s.set) s.set = (u) => { const nv = typeof u === 'function' ? u(s.v) : u; if (Object.is(nv, s.v)) return; s.v = nv; schedule(rt); };
      return [s.v, s.set];
    },
    useRef(init) { const [, , s] = slot(() => ({ current: init })); return s; },
    useMemo(fn, deps) {
      const [, , s] = slot(() => ({ fresh: true }));
      if (s.fresh || !deps || !same(deps, s.deps)) { s.v = fn(); s.deps = deps; s.fresh = false; }
      return s.v;
    },
    useCallback(fn, deps) { return H.hooks.useMemo(() => fn, deps); },
    useEffect(fn, deps) {
      const [rt, i, s] = slot(() => ({ fresh: true }));
      if (s.fresh || !deps || !same(deps, s.deps)) { s.fresh = false; s.deps = deps; rt.pending.push({ i, fn }); }
    },
    useLayoutEffect(fn, deps) { return H.hooks.useEffect(fn, deps); },
    useContext(ctx) { return ctx?._currentValue; },
  };
  H.render = (rt) => {
    if (rt.dead) return;
    if (++rt.renders > 400) throw new Error('렌더가 끝나지 않는다(무한 갱신)');
    rt.i = 0; rt.pending = [];
    H.rt = rt;
    try { rt.out = rt.Comp(rt.props); } finally { H.rt = null; }
    for (const e of rt.pending) {
      const s = rt.slots[e.i];
      if (typeof s.cleanup === 'function') { try { s.cleanup(); } catch { /* 정리 실패는 시험 대상이 아니다 */ } }
      const c = e.fn();
      s.cleanup = typeof c === 'function' ? c : null;
    }
  };
  return H;
});

vi.mock('react', async (orig) => {
  const real = await orig();
  const base = real.default || real;
  const wrap = (name) => (...a) => (H.rt ? H.hooks[name](...a) : base[name](...a));
  const hooks = Object.fromEntries(['useState', 'useRef', 'useMemo', 'useCallback', 'useEffect', 'useLayoutEffect', 'useContext'].map((n) => [n, wrap(n)]));
  return { ...real, ...hooks, default: { ...base, ...hooks } };
});

vi.mock('../api.js', async (orig) => {
  const real = await orig();
  const call = (name) => (...a) => (H.api[name] ? H.api[name](...a) : real[name](...a));
  return { ...real, fetchJson: call('fetchJson'), postJson: call('postJson'), putJson: call('putJson'), delJson: call('delJson'), downloadFile: call('downloadFile') };
});

const { default: PortalBackup, BACKUP_KEY_NOTE } = await import('./PortalBackup.jsx');

function mount(Comp, props = {}) {
  const rt = { Comp, props, slots: [], i: 0, out: null, pending: [], queued: false, renders: 0, dead: false };
  H.render(rt);
  return rt;
}
function unmount(rt) {
  rt.dead = true;
  for (const s of rt.slots) if (s && typeof s.cleanup === 'function') { try { s.cleanup(); } catch { /* */ } }
}
const realSetImmediate = globalThis.setImmediate;
async function flush(n = 30) { for (let k = 0; k < n; k++) await new Promise((r) => realSetImmediate(r)); }
const isEl = (n) => !!n && typeof n === 'object' && '$$typeof' in n && 'props' in n;
const textOf = (n) => {
  if (n == null || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(textOf).join('');
  if (isEl(n)) return textOf(n.props?.children);
  return '';
};

const STATUS = {
  settings: { scheduleEnabled: false, every: 1, unit: 'day', retention: 7, autoOnChange: false },
  backups: [], edges: [], lastRun: null, restore: null, scheduleActive: false, watching: false,
};

beforeEach(() => {
  H.api = { fetchJson: (p) => (String(p).startsWith('/admin/backup/status') ? Promise.resolve(STATUS) : Promise.resolve({})) };
});

describe('포탈 백업 — 비밀 키 없음 표지', () => {
  it('문구는 사실(키 파일 · SECRETS_KEY 값이 없다)과 할 일(따로 보관 · 잃으면 재입력 · OTP 재등록)을 말한다', () => {
    expect(BACKUP_KEY_NOTE).toMatch(/secrets-key/);
    expect(BACKUP_KEY_NOTE).toMatch(/auth-secret/);
    expect(BACKUP_KEY_NOTE).toMatch(/SECRETS_KEY 값/);
    expect(BACKUP_KEY_NOTE).toMatch(/들어 있지 않습니다/);
    expect(BACKUP_KEY_NOTE).toMatch(/따로 보관/);
    expect(BACKUP_KEY_NOTE).toMatch(/OTP 를 다시 등록/);
    expect(BACKUP_KEY_NOTE).toMatch(/암호화이면/);   // 평문 설치에 키 보관을 강요하지 않는다 — 조건을 문구가 말한다
    // 화면 문구 규칙: BoldText 는 ** 만 해석 · 백틱 금지
    expect(BACKUP_KEY_NOTE).not.toMatch(/`/);
    expect(BACKUP_KEY_NOTE).not.toMatch(/\*\*/);
  });
  it('반증 3회차 should(4) — 키를 옮기면 되는 것과 키와 무관하게 다시 등록해야 하는 것(SSH 키 저장소 · 토큰)을 가른다', () => {
    expect(BACKUP_KEY_NOTE).toMatch(/키를 새 호스트에 먼저 두고 복원하면/);
    expect(BACKUP_KEY_NOTE).toMatch(/키와 무관하게/);
    expect(BACKUP_KEY_NOTE).toMatch(/SSH 키 저장소의 개인키 · passphrase · 공통 계정 비밀번호/);
    expect(BACKUP_KEY_NOTE).toMatch(/설정 › 보안 › 서버 접속\(SSH · Windows\)에서 다시 등록/);   // 반증 4회차 nit 2: 지금 메뉴 이름(옛 'SSH 공용 접속' 아님)
    expect(BACKUP_KEY_NOTE).not.toMatch(/SSH 공용 접속/);
    expect(BACKUP_KEY_NOTE).toMatch(/CENTRAL_TOKEN/);
  });

  it('실제 렌더 — 상태를 받은 뒤 화면에 표지가 보인다(정책 조회 없이 늘)', async () => {
    const rt = mount(PortalBackup);
    await flush();
    const txt = textOf(rt.out);
    expect(txt).toContain('포탈 백업');
    expect(txt).toContain(BACKUP_KEY_NOTE);
    // 반증 4회차 should(1): 상태 파일은 백업에 들어간다(변경 감시에서만 빠진다) — 소개 문단이 '상태 파일 제외' 라고 말하지 않는다
    // 운영 반증 7회차 nit 1: 이 화면은 엣지 포탈에도 뜨고 엣지 자신의 백업에는 엣지의 상태 파일이 들어간다 — 주어는 '이 포탈' ('중앙의' 로 좁히면 엣지 화면에서 틀린다)
    expect(txt).toContain('이 포탈의 폴러가 다시 쓰는 상태 파일(중앙이면 엣지 push 로 받은 엣지 수집본 포함)은 담지만');
    // 운영 반증 6회차 nit 1: 엣지는 push 때 상태 파일을 빼고 보내고 중앙 번들의 edges.<agent>.files 는 그 집합 그대로다 — 엣지 사본에 상태 파일이 있다고 말하지 않는다
    expect(txt).toContain('중앙 백업의 엣지별 사본은 엣지가 push 한 설정만이라 엣지 쪽 상태 파일은 없습니다');
    expect(txt).not.toMatch(/중앙의 폴러/);
    // 반증 5회차 should(S1): 엣지 수집본(central-fleet 등)은 상태 파일로 번들에 들어간다 — '엣지 수집본 … 제외' 라고 말하지 않는다
    expect(txt).not.toMatch(/엣지 수집본 · IP 스캔 결과\) · 대용량 DB/);
    expect(txt).toContain('큰 수집 파일 4개');
    expect(txt).not.toMatch(/상태 파일 · 대용량 DB/);
    // 표지는 소개 문단 바로 뒤 · '백업 정책' 카드 앞에 있다 — 스크롤하지 않고 보인다.
    expect(txt.indexOf('백업 정책')).toBeGreaterThan(0);
    expect(txt.indexOf(BACKUP_KEY_NOTE)).toBeLessThan(txt.indexOf('백업 정책'));
    // 반증 3회차 should(3): 소개는 '모든 설정을 통합' 이 아니라 무엇을 담는지(설정 폴더 맨 위의 .json · .env)를 말한다
    expect(txt).not.toContain('모든 설정을 통합');
    expect(txt).toContain('설정 폴더 맨 위의 .json · .env 파일');
    expect(txt.indexOf(BACKUP_KEY_NOTE)).toBeGreaterThan(txt.indexOf('설정 폴더 맨 위의 .json · .env 파일'));
    unmount(rt);
  });

  it('설정 메뉴의 포탈 백업 설명도 같은 사실 — "설정 폴더 전체와 DB" 가 아니라 설정 파일 · 비밀 키 제외', () => {
    const src = fs.readFileSync(new URL('./Settings.jsx', import.meta.url), 'utf8');
    const row = /\{ k: 'backup', [^\n]*\}/.exec(src)?.[0] || '';
    expect(row).toMatch(/label: '포탈 백업'/);
    expect(row).not.toMatch(/전체와 DB/);
    expect(row).toMatch(/비밀 키 파일은 제외/);
    expect(row).not.toMatch(/`/);
  });

  it('표지가 말하는 사실을 서버 코드가 지금도 지킨다 — 수집 확장자 .json · .env 만 · SECRETS_KEY · AUTH_SECRET 은 가림', () => {
    const svc = fs.readFileSync(new URL('../../../server/src/backup/service.js', import.meta.url), 'utf8');
    expect(svc).toMatch(/const ALLOW_EXT = new Set\(\['\.json', '\.env'\]\);/);
    const red = fs.readFileSync(new URL('../../../server/src/util/envRedact.js', import.meta.url), 'utf8');
    const m = /const SECRET_KEY_RE = (\/.*\/[a-z]*);/.exec(red);
    expect(m).toBeTruthy();
    const re = new Function(`return ${m[1]};`)();
    expect(re.test('SECRETS_KEY')).toBe(true);
    expect(re.test('AUTH_SECRET')).toBe(true);
  });
});
