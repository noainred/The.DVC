/**
 * focusmon/bench/mock.js — 데모(mock) 대상의 디스크 속도 측정 출력. 실제 실행 파일 · fio · 자체 프로그램의 글자 꼴 그대로 만들어 해석 · 비교 · 화면이 실데이터와 같은 길을 탄다.
 * 값은 가상이다(화면이 데모라고 밝힌다). 장비에 닿지 않는다.
 */
import { WRAPPER_PATH, PROGRAM_PATH, shas, DIRS } from './bundle.js';
import { DEMO_TARGETS } from '../mock.js';

const nameOf = (id) => DEMO_TARGETS.find((t) => t.id === id)?.name || '';
const NVME = { model: 'Dell Ent NVMe P5600 MU', size: 1_600_321_314_816, rota: 0, tran: 'nvme' };
const HDD = { dev: 'sda', model: 'PERC H740P Mini', size: 2_199_023_255_552, rota: 1, tran: '', raid: ['RAID10', 'SAS HDD'] };
const SSD = { dev: 'sdb', model: 'PERC H740P Mini', size: 479_559_942_144, rota: 0, tran: '', raid: ['RAID1', 'SATA SSD'], os: true };
const LUN = { dev: 'sdc', model: 'VRAID', size: 4_398_046_511_104, rota: 1, tran: 'fc', skip: 'san' };
const DB = [HDD, SSD, { dev: 'nvme0n1', ...NVME }, { dev: 'nvme1n1', ...NVME }];
const VM = [{ dev: 'sda', model: 'Virtual disk', size: 107_374_182_400, rota: 0, tran: '', os: true }];
/** 서버별 상태 — self(fio 없음) · slow(한 디스크가 느림) · nosudo · version · busy */
const STATE = { 'kr-was-01': 'self', 'pl-db-01': 'slow', 'us-was-02': 'nosudo', 'pl-file-01': 'version', 'kr-bak-01': 'busy' };
const disksOf = (name) => { const r = name.split('-')[1]; if (r === 'db') return name === 'kr-db-01' ? [...DB, LUN] : DB; if (r === 'bak' || r === 'nfs' || r === 'file') return [{ ...HDD, size: 48_000_000_000_000 }, SSD]; return VM; };
const wdirsOf = (name) => (name.split('-')[1] === 'db' ? [['/data', 'sda', 2_000_000_000_000, 1_400_000_000_000], ['/nvme', 'nvme0n1', 1_500_000_000_000, 890_000_000_000]] : []);
function seed(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } return h; }
const lsblk = (d) => `NAME="${d.dev}" MODEL="${d.model}" SIZE="${d.size}" ROTA="${d.rota}" TRAN="${d.tran}"`;

/** 준비 확인 줄. installed = 방금 자동 설치한 뒤. */
export function demoReady(id, installed = false) {
  const name = nameOf(id); const st = STATE[name]; const D = disksOf(name); const S = shas();
  const no = st === 'nosudo' && !installed; const old = st === 'version' && !installed;
  return ['##BR 1', '##BR os Linux', '##BR py 3.6.8', `##BR fio ${st === 'self' ? '-' : 'fio-3.7'}`,
    no ? `##BR file ${WRAPPER_PATH} - -` : `##BR file ${WRAPPER_PATH} ${old ? 'a'.repeat(64) : S.wrapper} 0:0:755`, no ? `##BR file ${PROGRAM_PATH} - -` : `##BR file ${PROGRAM_PATH} ${S.program} 0:0:644`,
    ...DIRS.all.map((d) => `##BR dir ${d} 0:0:755`), ...['quick', 'read', 'write'].map((p) => `##BR sudo ${p} ${no ? 'no' : 'ok'}`), '##BR running no', '##BR conf ok', '##BR wsize 4',
    ...wdirsOf(name).flatMap((w) => [`##BR wdir ${w[0]} ok ${w[1]} ${w[2]} ${w[3]}`, `##BR left ${w[0]} 0`]), ...D.map(lsblk), ...D.map((d) => `##BR disk ${d.dev}${d.skip ? ` ${d.skip}` : ''}`), ...D.filter((d) => d.os).map((d) => `##BR osdisk ${d.dev}`),
    ...D.filter((d) => !d.skip).map((d) => `##BR busy ${d.dev} ${st === 'busy' ? 64 : 2 + (seed(name + d.dev) % 6)}`), '##BR end'];
}
/** 디스크 기준값: 순차 읽기 B/s · QD1 IOPS · QD32 · 순차 쓰기 · 랜덤 쓰기 */
const SPEED = { hdd: [1.18e9, 310, 2450, 0.94e9, 2900], ssd: [0.48e9, 7900, 61_000, 0.41e9, 7000], nvme: [2.95e9, 11_800, 410_000, 1.9e9, 38_000], vm: [0.62e9, 2100, 21_000, 0.4e9, 1500] };
const kindOf = (d) => (d.dev.startsWith('nvme') ? 'nvme' : d.model === 'Virtual disk' ? 'vm' : d.rota ? 'hdd' : 'ssd');
/**
 * 실행 출력. force = 시작 문턱과 무관하게 끝까지 잰 지난 회차(데모 화면을 비워 두지 않으려고) · variant = 회차마다 조금 다른 값.
 */
export function demoRun(id, mode, { force = false, variant = 0 } = {}) {
  const name = nameOf(id); const st = STATE[name]; const D = disksOf(name); const use = D.filter((d) => !d.skip);
  const N = (seed(name + mode + variant).toString(16) + seed(`${variant}${name}`).toString(16)).padStart(16, '0').slice(0, 16);
  const L = [`##DB BEGIN 1 ${N} ${mode === 'clean' ? 'write' : mode}`]; const say = (s) => L.push(`##DB ${N} ${s}`);
  if (mode === 'clean') { say('CLEAN 0'); say('END 0'); return L; }
  const self = st === 'self';
  say(self ? 'TOOL self 3.6.8' : 'TOOL fio fio-3.7'); say('DISKS'); for (const d of D) L.push(lsblk(d));
  for (const d of D) if (d.skip) say(`SKIP ${d.dev} ${d.skip}`);
  for (const d of D) if (d.os) say(`OSDISK ${d.dev}`);
  if (use.some((d) => d.raid)) { say('RAID'); use.filter((d) => d.raid).forEach((d, i) => L.push(`/c0/v${i} :`, `${i}/${i}   ${d.raid[0]} Optl  RW     Yes     RWBD  -   ON  2.182 TB`, `32:${i}     ${i} Onln   ${i} 1.090 TB ${d.raid[1]} N   N  512B MODEL U  -`, `OS Drive Name = /dev/${d.dev}`)); }
  if (st === 'busy' && !force) { say('BUSY 64 sda'); say('STOP busy 64 sda'); say('CLEAN 0'); say('END 75'); return L; }
  say(`BUSY ${2 + (seed(name) % 6)} sda`);
  const wd = mode === 'write' ? wdirsOf(name) : [];
  for (const w of wd) say(`WDIR ${w[0]} ok ${w[1]} ${w[2]} ${w[3]}`);
  say('WSIZE 4294967296');
  const items = (d) => ['rseq', ...(mode === 'quick' ? [] : ['rr1', ...(self ? [] : ['rr32'])]), ...(wd.some((w) => w[1] === d.dev) ? ['wseq', 'wr1'] : [])];
  for (const d of use) say(`PLAN ${d.dev} ${items(d).join(' ')}`);
  for (const d of use) {
    const base = SPEED[kindOf(d)];
    items(d).forEach((it) => {
      for (let z = 0; z < (it === 'rseq' ? 5 : 1); z++) {
        const jit = 1 + ((seed(`${name}${d.dev}${it}${z}${variant}`) % 41) - 20) / 1000;
        const slow = st === 'slow' && d.dev === 'nvme0n1' && variant === 0 ? 0.61 : 1;
        const s = it === 'rseq' ? 3 : 15; const bs = it.endsWith('seq') ? 1048576 : 4096;
        const rate = it === 'rseq' ? base[0] * slow : it === 'rr1' ? base[1] * bs : it === 'rr32' ? base[2] * bs : it === 'wseq' ? base[3] : base[4] * bs;
        const ios = Math.round(rate * jit * s / bs); const mean = it === 'rr32' ? 32e9 / (ios / s) : 1e9 * s / ios;
        say(`STEP ${d.dev} ${it}`);
        const side = { io_bytes: ios * bs, total_ios: ios, runtime: s * 1000, clat_ns: { mean, percentile: { '99.000000': Math.round(mean * 2.4) } } };
        say(`OUT ${JSON.stringify(self ? { bytes: ios * bs, ios, ns: s * 1e9, lat_mean_ns: Math.round(mean), lat_p99_ns: Math.round(mean * 2.4) } : { jobs: [{ error: 0, read: it[0] === 'r' ? side : {}, write: it[0] === 'w' ? side : {} }] })}`);
        say('RC 0');
      }
    });
  }
  say('CLEAN 0'); say('END 0');
  return L;
}
/** 지난 회차가 있는 것으로 그리는 데모 서버(몇 대는 '측정한 적 없음' 으로 남긴다). */
export const demoHasPast = (id) => { const n = nameOf(id); return !!n && n !== 'us-db-01' && STATE[n] !== 'nosudo' && !/-(web|mon|mes)-/.test(n); };
export const demoPastMode = (id) => (nameOf(id).split('-')[1] === 'db' ? 'write' : 'read');
