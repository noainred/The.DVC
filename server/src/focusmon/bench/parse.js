/**
 * focusmon/bench/parse.js — 디스크 속도 측정의 원격 출력 해석(판정 코어 하나 — 노드의 진행 표시와 중앙의 결과가 같은 코드를 탄다).
 *  · 표지(`##DB <난수>`)가 붙은 줄만 읽는다 · 줄 · 글자 상한 · 선형. 못 읽은 값은 null(0 이 아니다).
 *  · 끝까지 돌지 않은 실행(중단 · 시한 · 끊김)은 `final` 이 아니다 — 서버 요약 · 같은 모델 대비에 쓰지 않는다.
 */
import { WHOLE_DISK_RE } from '../../bmstor/diskstats.js';
import { cleanLine } from '../audit/parse.js';
import { WRAPPER_PATH, PROGRAM_PATH, PROFILES, DIRS } from './bundle.js';

export const ITEMS = Object.freeze(['rseq', 'rr1', 'rr32', 'wseq', 'wr1']);
export const ZONES = 5; // 순차 읽기 구간 수(wrapper.sh 의 z 반복과 같다 — 시험 대조)
export const DISKS_MAX = 128;
export const WDIRS_MAX = 32;
export const SKIPS = Object.freeze(['san', 'conf', 'small']);
export const WDIR_STATES = Object.freeze(['ok', 'path', 'none', 'noread', 'owner', 'folder', 'nodev', 'multi', 'thin', 'space', 'dup', 'notmeasured']);
export const READY_STATES = Object.freeze(['ready', 'notlinux', 'nosudo', 'version', 'owner', 'conf', 'confread', 'skip', 'notool', 'bad-output']);
/** 끝 상태 — FINAL 만 요약 · 비교에 쓴다. NOT_STARTED 는 디스크에 부하를 걸기 전에 끝난 것. */
export const FINAL = Object.freeze(['done', 'errors']);
export const STOPS = Object.freeze(['busy', 'conf', 'tmp', 'notool', 'nodisk', 'nobusy', 'deadline', 'stuck', 'left', 'recent', 'skip']);
export const ERRS = Object.freeze(['args', 'nolock', 'running', 'nonce']);
export const OUTCOMES = Object.freeze([...FINAL, 'stopped', 'timeout', 'cut', 'busy', 'conf', 'tmp', 'notool', 'nodisk', 'nobusy', 'stuck', 'left', 'recent', 'skip', 'running', 'nolock', 'args', 'nonce', 'sudo-denied', 'sudo-tty', 'no-start']);

const devOk = (d) => typeof d === 'string' && d.length <= 31 && WHOLE_DISK_RE.test(d);
const intOf = (s) => (typeof s === 'string' && /^\d{1,18}$/.test(s) ? Number(s) : null);
const dirOk = (d) => typeof d === 'string' && d.length <= 200 && d[0] === '/';
const unesc = (s) => s.replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

/** lsblk -P 한 줄 → 디스크 | null */
export function parseLsblk(line) {
  const l = String(line || '').slice(0, 600);
  if (!l.startsWith('NAME="')) return null;
  const kv = Object.create(null);
  for (const m of l.matchAll(/([A-Z]{1,8})="([^"]{0,200})"/g)) kv[m[1]] = m[2];
  if (!devOk(kv.NAME)) return null;
  return { dev: kv.NAME, model: cleanLine(unesc(kv.MODEL || ''), 80).trim(), size: intOf(kv.SIZE), rota: kv.ROTA === '1' ? true : kv.ROTA === '0' ? false : null, tran: /^[a-z0-9_-]{1,12}$/.test(kv.TRAN || '') ? kv.TRAN : '' };
}
const own = (s) => { const m = /^(\d{1,10}):(\d{1,10}):([0-7]{3,4})$/.exec(s || ''); return m ? { uid: Number(m[1]), mode: parseInt(m[3], 8) } : null; };
const safeOwn = (o, file) => !!o && o.uid === 0 && (o.mode & 0o022) === 0 && (!file || (o.mode & 0o6000) === 0);
function wdirOf(p) { return p.length >= 5 && dirOk(p[0]) && WDIR_STATES.includes(p[1]) ? { dir: cleanLine(p[0], 200), state: p[1], disk: devOk(p[2]) ? p[2] : null, total: intOf(p[3]) || null, avail: p[3] === '0' ? null : intOf(p[4]) } : null; }

/** 준비 확인 출력 → 구조 */
export function parseReady(lines) {
  const r = { begun: false, ended: false, os: '', py: null, fio: null, files: Object.create(null), dirs: Object.create(null), sudo: Object.create(null), running: null, conf: null, cut: 0, wsizeGb: null, wdirs: [], disks: [], busy: Object.create(null) };
  const by = new Map(); const osd = new Set(); const left = new Map();
  for (const raw of (Array.isArray(lines) ? lines : []).slice(0, 1200)) {
    const l = cleanLine(raw, 600);
    if (l.startsWith('NAME="')) { const d = parseLsblk(l); if (d && !by.has(d.dev) && by.size < DISKS_MAX) by.set(d.dev, d); continue; }
    if (!l.startsWith('##BR ')) continue;
    const p = l.slice(5).trim().split(' ');
    const k = p.shift();
    if (k === '1') r.begun = true;
    else if (k === 'end') r.ended = true;
    else if (k === 'os') r.os = (p[0] || '').slice(0, 20);
    else if (k === 'py') { const m = /^(\d{1,2})\.(\d{1,3})\.\d{1,3}$/.exec(p[0] || ''); r.py = m ? { ver: p[0], ok: Number(m[1]) > 3 || (Number(m[1]) === 3 && Number(m[2]) >= 6) } : null; } else if (k === 'fio') r.fio = /^fio-[A-Za-z0-9._-]{1,36}$/.test(p[0] || '') ? p[0] : null;
    else if (k === 'file') r.files[p[0]] = p[1] === '-' ? { present: false } : { present: true, sha: /^[0-9a-f]{64}$/.test(p[1] || '') ? p[1] : null, own: own(p[2]) };
    else if (k === 'dir') r.dirs[p[0]] = own(p[1]);
    else if (k === 'sudo') { if (PROFILES.includes(p[0])) r.sudo[p[0]] = p[1] === 'ok'; } else if (k === 'running') r.running = p[0] === 'yes' ? true : p[0] === 'no' ? false : null;
    else if (k === 'conf') r.conf = ['ok', 'none', 'bad', 'skip', 'unreadable'].includes(p[0]) ? p[0] : null;
    else if (k === 'cut') r.cut = intOf(p[0]) || 0;
    else if (k === 'wsize') r.wsizeGb = intOf(p[0]);
    else if (k === 'wdir') { const w = wdirOf(p); if (w && r.wdirs.length < WDIRS_MAX) r.wdirs.push(w); } else if (k === 'left') { const n = intOf(p[1]); if (n != null) left.set(p[0], n); } else if (k === 'disk') { if (devOk(p[0]) && r.disks.length < DISKS_MAX) r.disks.push({ dev: p[0], skip: SKIPS.includes(p[1]) ? p[1] : null }); } else if (k === 'osdisk') osd.add(p[0]);
    else if (k === 'busy') { if (devOk(p[0])) r.busy[p[0]] = intOf(p[1]); }
  }
  r.disks = r.disks.map((d) => ({ model: '', size: null, rota: null, tran: '', ...(by.get(d.dev) || {}), ...d, os: osd.has(d.dev), busy: r.busy[d.dev] ?? null }));
  r.wdirs = r.wdirs.map((w) => ({ ...w, left: left.get(w.dir) ?? null }));
  return r;
}
/** 준비 판정(판정 코어 — 화면 · 실행 문이 이 값 하나를 쓴다). */
export function readyState(r, sha) {
  const no = (state, reason) => ({ state, reason });
  if (!r?.begun) return no('bad-output', '준비 확인 출력을 받지 못했습니다(셸이 sh 계열인지 확인하세요).');
  if (r.os && r.os !== 'Linux') return no('notlinux', '리눅스가 아니라서 지원하지 않습니다.');
  if (!r.ended) return no('bad-output', '준비 확인 출력을 끝까지 받지 못했습니다.');
  const w = r.files[WRAPPER_PATH]; const p = r.files[PROGRAM_PATH];
  if (!PROFILES.every((x) => r.sudo[x] === true)) return no('nosudo', w?.present ? '수집 계정이 측정 실행 파일을 root 로 실행할 권한(sudoers 세 줄)이 없습니다 — 다른 계정으로 설치했을 수 있습니다.' : '설치하지 않았습니다 — ‘대상 서버 준비’ 의 설치 묶음을 root 로 설치하세요.');
  if (!w?.present || !p?.present || !w.sha || w.sha !== sha.wrapper || p.sha !== sha.program) return no('version', '서버의 실행 파일 · 프로그램이 포탈 판본과 다릅니다 — 설치 묶음을 다시 설치해야 합니다.');
  if (!safeOwn(w.own, true) || !safeOwn(p.own, true) || DIRS.all.some((d) => r.dirs[d] && !safeOwn(r.dirs[d], false)) || DIRS.need.some((d) => !r.dirs[d])) return no('owner', '설치 파일이나 그 폴더가 root 소유가 아니거나 다른 계정이 쓸 수 있습니다 — 실행하지 않습니다.');
  if (r.conf === 'bad' || r.conf == null) return no('conf', '서버 설정 파일이나 그 폴더가 root 소유가 아니거나 다른 계정이 쓸 수 있습니다 — 실행하지 않습니다.');
  if (r.conf === 'unreadable') return no('confread', '수집 계정이 서버 설정 파일(/etc/dvc/disk-bench.conf)을 읽지 못합니다 — 쓰기 자리와 뺄 디스크를 확인할 수 없어 실행하지 않습니다. root 로 chmod 0755 /etc/dvc · chmod 0644 파일로 고치세요(비밀은 들어 있지 않습니다).');
  if (r.conf === 'skip') return no('skip', '서버 설정의 skip_devices 에 이 서버에 없는 디스크 이름이 있습니다 — 잘못 적으면 뺄 디스크를 재게 되므로 실행하지 않습니다.');
  if (!r.fio && !r.py?.ok) return no('notool', 'fio(3 이상 · libaio)도 python3(3.6 이상)도 없습니다 — 둘 중 하나를 설치하세요.');
  return no('ready', '');
}
/** 화면 · 시작 전 확인에 쓸 요약(준비 판정과 함께 상태 파일에 둔다). */
export function readyInfo(r) {
  // 남은 임시 파일 — 하나라도 못 봤으면 모름(null). 그래도 본 것 가운데 남은 것이 있으면 dirty(크기 모름)
  const seen = r.wdirs.map((w) => w.left).filter((v) => v != null); const sum = seen.reduce((a, v) => a + v, 0);
  const left = !['ok', 'none'].includes(r.conf) || seen.length < r.wdirs.length ? null : sum;
  const use = r.disks.filter((d) => !d.skip);
  const busyVals = use.map((d) => d.busy).filter((v) => v != null);
  return { tool: r.fio ? 'fio' : r.py?.ok ? 'self' : null, toolVer: r.fio ? r.fio.replace(/^fio-/, '') : r.py?.ver || null, running: r.running, cut: r.cut,
    disks: r.disks.map((d) => ({ dev: d.dev, model: d.model, size: d.size, skip: d.skip, os: d.os })), measurable: use.length,
    busy: busyVals.length && busyVals.length === use.length ? Math.max(...busyVals) : null, wsizeGb: r.wsizeGb, wdirs: r.wdirs, left, dirty: left == null && sum > 0 };
}

/* ── 실행 출력 ─────────────────────────────────────────────────────────── */
const pos = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
/** 자체 프로그램이 낸 까닭({"error":"io-5"}) → 글 | '' */
export function selfErr(text) {
  const m = /^\s{0,8}\{"error": ?"([a-z]{1,12}(?:-[a-z]{1,8})?)(?:-(\d{1,4}))?"\}/.exec(String(text || '').slice(0, 80)); if (!m) return '';
  const what = { open: '열지 못함', io: '읽기 · 쓰기 오류', short: '덜 읽히거나 덜 써짐', args: '실행 인자 거절' }[m[1]] || m[1];
  return `자체 프로그램: ${what}${m[2] ? `(errno ${m[2]})` : ''}`;
}
/** 측정 한 번의 JSON → {bytes, ios, ns, mean, p99} | null. 0 이거나 모양이 다르면 null(못 잼). */
export function stepValue(tool, item, text) {
  const s = String(text || ''); const a = s.indexOf('{'); const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  let j; try { j = JSON.parse(s.slice(a, b + 1)); } catch { return null; }
  if (tool === 'fio') {
    const job = Array.isArray(j.jobs) ? j.jobs[0] : null;
    if (!job || job.error !== 0) return null;
    const side = item[0] === 'w' ? job.write : job.read;
    const v = { bytes: pos(side?.io_bytes), ios: pos(side?.total_ios), ns: pos(side?.runtime) ? side.runtime * 1e6 : null };   // runtime 은 ms
    if (!v.bytes || !v.ios || !v.ns) return null;
    return { ...v, mean: pos(side.lat_ns?.mean) ?? pos(side.clat_ns?.mean), p99: pos(side.clat_ns?.percentile?.['99.000000']) };
  }
  const v = { bytes: pos(j?.bytes), ios: pos(j?.ios), ns: pos(j?.ns) };
  return v.bytes && v.ios && v.ns ? { ...v, mean: pos(j.lat_mean_ns), p99: pos(j.lat_p99_ns) } : null;
}

/** RAID 컨트롤러 · 가상 디스크가 내는 모델 이름(물리 디스크 모델이 아니다). */
const RAID_MODEL = /PERC|MegaRAID|AVAGO|\bLSI\b|\bMR[ -]?\d{3}|RAID|BOSS|NS204|LOGICAL|Smart ?Array|\bVD\b|\bVolume\b/i;
const VM_MODEL = /^(Virtual|VMware|VBOX|QEMU|Msft|Xen|Amazon Elastic|Google|Persistent ?Disk|Nutanix|BHYVE)/i;
const PHYS_TRAN = ['sata', 'sas', 'nvme', 'ata'];
/** 디스크 구성 — key 가 null 이면 같은 모델끼리 견주지 않는다. 모르는 것을 ‘단독’ 이라고 하지 않는다(전송 종류를 알 때만). RAID 는 물리 디스크 수 · 모델까지 같아야 같은 구성이다. */
export function confOf(d, raid) {
  const tran = d.tran || (/^nvme\d/.test(d.dev) ? 'nvme' : '');   // RHEL 7 의 lsblk 는 NVMe 의 TRAN 을 비워 둔다
  const rota = d.rota === true ? 'HDD' : d.rota === false ? 'SSD' : null; const media = d.dev.startsWith('nvme') ? 'NVMe' : rota;
  if (raid?.level) { const m = raid.media.length === 1 ? raid.media[0] : raid.media.length ? '매체 섞임' : rota; return { text: `${raid.level}${m ? ` · ${m}` : ''}`, key: raid.media.length === 1 && raid.models.length === 1 && raid.models[0] && raid.n > 0 ? `${raid.level}|${m}|${raid.n}x${raid.models[0]}` : null, vd: true }; }
  if (RAID_MODEL.test(d.model)) return { text: 'RAID 구성 모름', key: null, vd: true };
  if (VM_MODEL.test(d.model) || /^(xvd|vd)/.test(d.dev)) return { text: '가상 머신 디스크', key: null, vd: false };
  if (!d.model || !PHYS_TRAN.includes(tran)) return { text: `구성 모름${media ? ` · ${media}` : ''}`, key: null, vd: null };
  return { text: `단독${media ? ` · ${media}` : ''}`, key: media ? `one|${media}` : null, vd: false };
}

/** 실행 출력 해석기(줄마다 push — 노드 진행 표시 · 중앙 결과 공용). */
export function createRunParser() {
  const r = { begun: false, err: null, nonce: null, mode: null, tool: null, toolVer: null, skips: Object.create(null), osd: new Set(), busy: null, busyDev: null, wdirs: [], wsize: null, plan: [], cur: null, steps: 0, stop: null, stopArg: '', left: [], clean: null, alive: false, cut: 0, rc: null, ended: false };
  const disks = new Map(); const raid = new Map(); const acc = new Map(); const errs = new Map();
  let sect = null; let vd = null; let out = null; let note = ''; let first = true; let n = 0;
  const raidLine = (l) => {
    let m = /^\/c(\d{1,3})\/v(\d{1,4}) :/.exec(l); if (m) { vd = { level: null, media: new Set(), models: new Set(), n: 0 }; return; }
    if (!vd) return;
    m = /^\d{1,4}\/\d{1,4} +RAID(\d{1,2})\b/.exec(l); if (m) { vd.level = `RAID ${m[1]}`; return; }
    m = /\b(SAS|SATA|NVMe|PCIe) +(HDD|SSD)\b/.exec(l);
    if (m && /^ *\d{0,5}:\d/.test(l)) {   // EID:Slt DID State DG Size Intf Med SED PI SeSz Model… Sp [Type]
      const t = l.slice(m.index).trim().split(' ').filter(Boolean).slice(5); const e = t.findIndex((x) => /^[UD]$/.test(x));
      vd.media.add(m[1] === 'NVMe' || m[1] === 'PCIe' ? 'NVMe' : m[2]); vd.models.add(e > 0 ? t.slice(0, e).join(' ') : ''); vd.n += 1; return;
    }
    m = /^OS Drive Name = \/dev\/([a-z0-9]{1,31})\b/.exec(l); if (m && devOk(m[1]) && raid.size < DISKS_MAX) raid.set(m[1], { level: vd.level, media: [...vd.media], models: [...vd.models], n: vd.n });
  };
  return {
    push(raw) {
      if (r.ended || (n += 1) > 20_000) return;
      const line = String(raw ?? '').slice(0, 64 * 1024);
      if (first) {
        if (!line.trim()) return;
        first = false;
        const m = /^##DB BEGIN 1 ([0-9a-f]{16}) (quick|read|write)$/.exec(line);
        if (m) { r.begun = true; [, r.nonce, r.mode] = m; } else { const e = /^##DB ERR ([a-z]{1,12})$/.exec(line); if (e) r.err = ERRS.includes(e[1]) ? e[1] : 'args'; }
        return;
      }
      if (!r.nonce) return;
      const tag = `##DB ${r.nonce} `;
      if (!line.startsWith(tag)) {
        if (sect === 'DISKS') { const d = parseLsblk(cleanLine(line, 600)); if (d && !disks.has(d.dev) && disks.size < DISKS_MAX) disks.set(d.dev, d); } else if (sect === 'RAID') raidLine(cleanLine(line, 200));
        return;
      }
      const body = line.slice(tag.length); const sp = body.indexOf(' ');
      const k = sp < 0 ? body : body.slice(0, sp); const rest = sp < 0 ? '' : body.slice(sp + 1);
      if (k === '.') return;
      sect = k === 'DISKS' || k === 'RAID' ? k : null;
      const p = rest.slice(0, 600).split(' ');
      if (k === 'TOOL') { r.tool = p[0] === 'fio' ? 'fio' : p[0] === 'self' ? 'self' : null; r.toolVer = /^[A-Za-z0-9._-]{1,40}$/.test(p[1] || '') ? p[1].replace(/^fio-/, '') : null; } else if (k === 'SKIP') { if (devOk(p[0]) && SKIPS.includes(p[1])) r.skips[p[0]] = p[1]; } else if (k === 'OSDISK') { if (devOk(p[0])) r.osd.add(p[0]); } else if (k === 'BUSY') { r.busy = intOf(p[0]); r.busyDev = devOk(p[1]) ? p[1] : null; } else if (k === 'WSIZE') r.wsize = intOf(p[0]);
      else if (k === 'WDIR') { const w = wdirOf(p); if (w) { const i = r.wdirs.findIndex((x) => x.dir === w.dir); if (i >= 0) r.wdirs[i] = w; else if (r.wdirs.length < WDIRS_MAX) r.wdirs.push(w); } } else if (k === 'LEFT') { if (dirOk(p[0]) && r.left.length < WDIRS_MAX) r.left.push({ dir: cleanLine(p[0], 200), before: intOf(p[1]), after: intOf(p[2]) }); } else if (k === 'PLAN') { if (devOk(p[0]) && r.plan.length < DISKS_MAX && !r.plan.some((x) => x.dev === p[0])) r.plan.push({ dev: p[0], items: p.slice(1).filter((x) => ITEMS.includes(x)) }); } else if (k === 'STEP') { r.cur = devOk(p[0]) && ITEMS.includes(p[1]) ? { dev: p[0], item: p[1] } : null; r.steps += 1; out = null; note = ''; } else if (k === 'OUT') out = rest;
      else if (k === 'NOTE') note = cleanLine(rest, 200);
      else if (k === 'RC') {
        if (r.cur) {
          const key = `${r.cur.dev} ${r.cur.item}`; const v = p[0] === '0' && r.tool ? stepValue(r.tool, r.cur.item, out) : null;
          const a = acc.get(key) || []; if (a.length < 20) a.push(v); acc.set(key, a);
          if (!v && !errs.has(key)) errs.set(key, note || selfErr(out) || `끝난 값 ${cleanLine(p[0] || '', 5)}`);
        }
        out = null; note = ''; r.cur = null;
      } else if (k === 'STOP') { r.stop = STOPS.includes(p[0]) ? p[0] : 'tmp'; r.stopArg = cleanLine(p.slice(1).join(' '), 80); } else if (k === 'CLEAN') r.clean = p[0] === '0'; else if (k === 'ALIVE') r.alive = true; else if (k === 'CUT') r.cut = intOf(p[0]) || 0;
      else if (k === 'END') { r.ended = true; r.rc = intOf(p[0]); }
    },
    result() {
      const item = (dev, it) => {
        const a = acc.get(`${dev} ${it}`);
        if (!a || a.some((x) => !x) || a.length < (it === 'rseq' ? ZONES : 1)) return null;
        const bytes = a.reduce((s, x) => s + x.bytes, 0); const ios = a.reduce((s, x) => s + x.ios, 0); const ns = a.reduce((s, x) => s + x.ns, 0);
        return { bps: bytes * 1e9 / ns, iops: ios * 1e9 / ns, mean: a[0].mean, p99: a[0].p99 };
      };
      const devs = [...new Set([...r.plan.map((x) => x.dev), ...Object.keys(r.skips)])].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
      let failed = 0;
      const rows = devs.map((dev) => {
        const d = { model: '', size: null, rota: null, tran: '', ...(disks.get(dev) || {}), dev }; const c = confOf(d, raid.get(dev));
        const pl = r.plan.find((x) => x.dev === dev); const has = (it) => !!pl?.items.includes(it);
        const v = Object.fromEntries(ITEMS.map((it) => [it, has(it) ? item(dev, it) : null]));
        const bad = ITEMS.filter((it) => has(it) && errs.has(`${dev} ${it}`)); failed += bad.length;
        const w = r.wdirs.find((x) => x.disk === dev && x.state !== 'dup');
        return { dev, model: d.model, size: d.size, tran: d.tran, os: r.osd.has(dev), skip: r.skips[dev] || null, conf: c.text, confKey: c.key, vd: c.vd,
          seq: v.rseq?.bps ?? null, q1: v.rr1?.iops ?? null, lat: v.rr1?.mean ?? null, p99: v.rr1?.p99 ?? null, q32: v.rr32?.iops ?? null, wseq: v.wseq?.bps ?? null, wr1: v.wr1?.iops ?? null,
          wdir: w?.dir ?? null, wstate: r.mode === 'write' && pl ? (w ? w.state : 'nodir') : null, err: bad.length ? { items: bad, text: errs.get(`${dev} ${bad[0]}`) } : null };
      });
      return { ...r, osd: undefined, disks: rows, failed };
    },
    /** 진행 화면용(디스크마다 계획 · 지금까지 값). */
    progress() {
      const x = this.result();
      const planned = x.plan.flatMap((q) => q.items.map((it) => ({ dev: q.dev, it })));
      const doneItems = planned.filter((q) => { const a = acc.get(`${q.dev} ${q.it}`); return a && a.length >= (q.it === 'rseq' ? ZONES : 1); });
      return { tool: x.tool, toolVer: x.toolVer, busy: x.busy, cur: x.cur, plan: x.plan, done: doneItems.map((q) => `${q.dev} ${q.it}`), vals: x.disks.filter((d) => !d.skip).map((d) => ({ dev: d.dev, seq: d.seq, q1: d.q1, q32: d.q32, wseq: d.wseq, wr1: d.wr1 })) };
    },
  };
}
export function parseRun(lines) { const p = createRunParser(); for (const l of Array.isArray(lines) ? lines : []) p.push(l); return p.result(); }

/** 끝 상태(판정 코어). kind = 노드가 말한 접속 결과(stopped · timeout · unreachable · done). */
export function runOutcome(x, { kind = 'done', stderr = '' } = {}) {
  if (x.err) return x.err;
  if (x.begun && x.ended && x.stop) return x.stop === 'deadline' ? 'timeout' : x.stop;
  if (x.begun && x.ended && x.rc === 0 && x.plan.length) return x.failed || x.clean === false ? 'errors' : 'done';
  if (kind === 'stopped') return 'stopped';
  if (kind === 'timeout') return 'timeout';
  if (!x.begun) {
    if (/password is required|not allowed to execute|may not run sudo/i.test(stderr)) return 'sudo-denied';
    if (/must have a tty/i.test(stderr)) return 'sudo-tty';
    return 'no-start';
  }
  return 'cut';
}
export const isFinal = (outcome) => FINAL.includes(outcome);

/** 서버 요약 — 가장 빠른 값(못 잰 값은 빼고 · 하나도 없으면 null). 랜덤 읽기는 도구가 정한다: fio = QD32 · 자체 = QD1(QD32 를 못 쟀다고 QD1 로 바꿔 넣지 않는다 — 화면이 도구로 읽는다). */
export function bestOf(disks, tool) {
  const mx = (k) => { const v = (disks || []).map((d) => d[k]).filter((n) => Number.isFinite(n)); return v.length ? Math.max(...v) : null; };
  return { seq: mx('seq'), rnd: tool === 'self' ? mx('q1') : mx('q32'), rndQd: tool === 'self' ? 1 : 32, wseq: mx('wseq'), disks: (disks || []).filter((d) => !d.skip).length, wdisks: (disks || []).filter((d) => Number.isFinite(d.wseq)).length };
}
export const PEER_MIN = 3;
export const PEER_LOW_PCT = 70;
const median = (v) => { const s = [...v].sort((a, b) => a - b); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
/**
 * 같은 모델 대비 — 모델 · 구성 · 측정 도구가 같은 디스크끼리(서버마다 끝까지 잰 최근 회차 하나).
 * @param {Array<{tid:string, tool:string, disks:object[]}>} runs
 * @returns {(d:object, tool:string)=>{n:number, median:number|null, pct:number|null, low:boolean, why:string|null}}
 */
export function peerIndex(runs) {
  const g = new Map();
  const keyOf = (d, tool) => (d.confKey && d.model && tool && Number.isFinite(d.seq) ? JSON.stringify([d.model, d.confKey, tool]) : null);
  for (const r of runs) for (const d of r.disks || []) { const k = keyOf(d, r.tool); if (k) { if (!g.has(k)) g.set(k, []); g.get(k).push(d.seq); } }
  const med = new Map(); for (const [k, v] of g) if (v.length >= PEER_MIN) med.set(k, median(v));   // 묶음마다 한 번만 — 디스크를 물을 때마다 정렬하면 500대에서 이벤트 루프가 수 초 멈춘다
  return (d, tool) => {
    const k = keyOf(d, tool);
    if (!k) return { n: 0, median: null, pct: null, low: false, why: d.skip || !Number.isFinite(d.seq) ? null : 'unknown' };
    const v = g.get(k) || [];
    if (v.length < PEER_MIN) return { n: v.length, median: null, pct: null, low: false, why: 'few' };
    const m = med.get(k); const pct = Math.round(d.seq * 100 / m);
    return { n: v.length, median: m, pct, low: d.seq * 100 / m < PEER_LOW_PCT, why: null };
  };
}
