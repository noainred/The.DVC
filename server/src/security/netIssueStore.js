/**
 * 게스트 네트워크 이슈 저장소 — 스캔마다 직전 카운터와 비교해 '증가분(델타)'을 산출하고,
 * 임계 이상 드롭/에러 발생 시 이슈로 기록한다. 상태(직전 카운터)와 이슈 이력을 보관.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js'; // v2.582 ARCH-3: 상태 파일도 원자 쓰기(절단본 → 로드 실패 → 다음 저장이 빈 값으로 덮어쓰는 왕복 손상 차단)
import { registerExitFlush } from '../util/exitFlush.js'; // v2.582 ARCH-4: 디바운스 저장은 종료 시 동기 flush 를 등록한다
import { isMockMode } from '../mock/demo/flags.js';
import { demoNetIssues } from '../mock/demo/users.js'; // v2.708 데모(mock 에서만)
import { store } from '../store.js';

const STATE = path.join(config.configDir, 'net-issues-state.json');
const FILE = path.join(config.configDir, 'net-issues.ndjson');
const MAX = 50_000;
const RETAIN_MS = 90 * 86_400_000;

let last = null;   // key(vm|iface) -> { rxDrop,txDrop,rxErr,txErr,rxPkts,txPkts, ts }
let issues = null; // ndjson ring

function load() {
  if (!last) { try { last = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { last = {}; } }
  if (!issues) { issues = []; try { for (const l of fs.readFileSync(FILE, 'utf8').split('\n')) if (l.trim()) issues.push(JSON.parse(l)); } catch { issues = []; } }
}
let t1 = null, t2 = null;
function persistState() { if (t1) return; t1 = setTimeout(() => { t1 = null; try { atomicWriteFileSync(STATE, JSON.stringify(last), { mode: 0o600 }); } catch { /* */ } }, 3000); t1.unref?.(); }
function persistIssues() { if (t2) return; t2 = setTimeout(() => { t2 = null; const cut = Date.now() - RETAIN_MS; issues = issues.filter((r) => r.ts >= cut).slice(-MAX); try { atomicWriteFileSync(FILE, issues.map((r) => JSON.stringify(r)).join('\n') + '\n', { mode: 0o600 }); } catch { /* */ } }, 3000); t2.unref?.(); }
registerExitFlush('security/netIssueStore', () => {
  if (t1) { clearTimeout(t1); t1 = null; try { atomicWriteFileSync(STATE, JSON.stringify(last), { mode: 0o600 }); } catch { /* */ } }
  if (t2) { clearTimeout(t2); t2 = null; try { atomicWriteFileSync(FILE, issues.map((r) => JSON.stringify(r)).join('\n') + '\n', { mode: 0o600 }); } catch { /* */ } }
});

/** 한 VM 스캔 결과를 반영 → 새 이슈 배열 반환. threshold: 인터벌 내 신규 드롭+에러 합. */
export function recordNetScan({ vcenterId = '', vm = '', os = '' } = {}, ifaces = [], { threshold = 1 } = {}) {
  load();
  const now = Date.now();
  const found = [];
  for (const f of ifaces) {
    const key = `${vcenterId}|${vm}|${f.iface}`;
    const prev = last[key];
    // pts(v3.88) = 직전 스캔 시각 — 이슈는 직전 값과의 차이로만 생기므로 직전이 없던 스캔(첫 스캔)은 이슈를 낼 수 없다. 통신 경로 점검이 '비교했나' 를 가른다.
    const cur = { rxDrop: f.rxDrop || 0, txDrop: f.txDrop || 0, rxErr: f.rxErr || 0, txErr: f.txErr || 0, rxPkts: f.rxPkts || 0, txPkts: f.txPkts || 0, ts: now, pts: prev ? (Number(prev.ts) || null) : null };
    if (prev) {
      const d = (a, b) => Math.max(0, (a || 0) - (b || 0)); // 카운터 리셋(재부팅) 시 음수 방지
      const newDrop = d(cur.rxDrop, prev.rxDrop) + d(cur.txDrop, prev.txDrop);
      const newErr = d(cur.rxErr, prev.rxErr) + d(cur.txErr, prev.txErr);
      const newPkts = d(cur.rxPkts, prev.rxPkts) + d(cur.txPkts, prev.txPkts);
      if (newDrop + newErr >= threshold) {
        const rec = { ts: now, vcenterId, vm, os, iface: f.iface, newDrop, newErr, newPkts, dropRate: newPkts ? Number(((newDrop / newPkts) * 100).toFixed(3)) : null };
        issues.push(rec); found.push(rec);
      }
    }
    last[key] = cur;
  }
  if (found.length) persistIssues();
  persistState();
  return found;
}

export function getNetIssues(sinceTs = 0) { load(); return issues.filter((r) => r.ts >= sinceTs); }

/**
 * v3.88(통신 경로 점검): 이 VM 의 게스트 NIC 를 스캔한 적이 있나 — 직전 카운터 표의 키(`vcenterId|vm|iface`)에서 인터페이스 수 · 마지막 시각 · 비교 여부.
 *   이슈가 없다는 것과 스캔을 안 했다는 것을 가르려고 쓴다(이슈 기록만으로는 둘이 같아 보인다). 못 찾으면 null.
 *   키 끝(iface)에 '|' 가 있으면 다른 VM 이름의 일부로 본다(VM 'db09|old' 의 키가 'db09' 접두에 걸렸다 — v3.88 반증 R2-3b. 이 키 모양으로는 둘을 완전히 가를 수 없어 '안 걸림' 쪽으로).
 *   compared: 마지막 스캔의 **모든** 인터페이스가 직전 값과 비교됐나(true · false = 첫 스캔만인 NIC 가 있다 · null = 이 판 전에 쓴 기록이 섞여 모름 · legacyIfaces).
 *     NIC 하나만 비교돼도 true 로 보면 새 NIC(첫 스캔뿐)까지 '늘지 않았다' 가 됐다(반증 2회차 R2-3) — comparedIfaces(비교된 NIC 수)를 따로 싣는다.
 *   prevTs = 비교 구간 시작(가장 늦은 pts).
 * @returns {{ ifaces:number, lastTs:number|null, compared:boolean|null, comparedIfaces:number, prevTs:number|null }|null}
 */
export function netScanSeen(vcenterId = '', vm = '') {
  load();
  const pre = `${vcenterId}|${vm}|`;
  // 반증 3회차 N3: **마지막 스캔에 있던 인터페이스만** 센다 — 키는 지우지 않으므로 스캔마다 이름이 바뀌는 veth · 사라진 NIC 가 영원히 '첫 스캔뿐' 으로
  //   남아 compared 가 끝내 true 가 되지 않았다. 한 스캔의 인터페이스는 같은 ts(recordNetScan 의 now)를 갖는다.
  const mine = [];
  let lastTs = 0;
  for (const [k, v] of Object.entries(last || {})) {
    if (!k.startsWith(pre) || k.slice(pre.length).includes('|')) continue;
    const ts = Number(v?.ts);
    mine.push([v, Number.isFinite(ts) ? ts : null]);
    if (Number.isFinite(ts) && ts > lastTs) lastTs = ts;
  }
  if (!mine.length) return null;
  let ifaces = 0; let prevTs = 0; let cmp = 0; let legacy = 0;
  for (const [v, ts] of mine) {
    if (lastTs && ts !== lastTs) continue;   // 이전 스캔에만 있던 인터페이스(지금은 없다) — 세지 않는다
    ifaces++;
    if (!v || !Object.hasOwn(v, 'pts')) { legacy++; continue; }
    const p = Number(v.pts);
    if (v.pts != null && Number.isFinite(p) && p > 0) { cmp++; if (p > prevTs) prevTs = p; }
  }
  // 모두 비교 → true · 비교된 NIC 가 하나도 없고 옛 기록도 없음 → false · 옛 기록이 섞임(비교된 것 + 옛 기록뿐) → null(모름) · 일부만 비교 → false(+ comparedIfaces)
  const compared = cmp === ifaces ? true : cmp + legacy === ifaces && legacy ? null : false;
  return { ifaces, lastTs: lastTs || null, compared, comparedIfaces: cmp, prevTs: prevTs || null, ...(legacy ? { legacyIfaces: legacy } : {}) };
}

/*
 * v2.708 데모(mock) — 게스트 스캔 없이 화면을 채우는 합성 이슈. **저장소(issues·파일)에는 넣지 않는다** —
 * 분석 시점에만 섞으므로 live 로 바꾸면 그대로 사라진다. 10분 단위로 다시 만든다(시간이 흐르면 새 이슈가 보이게).
 */
let _demo = { at: 0, rows: [] };
function demoRows(now) {
  if (!isMockMode()) return [];
  if (now - _demo.at > 10 * 60_000) _demo = { at: now, rows: demoNetIssues(store.get(), { now, days: 30 }) };
  return _demo.rows;
}

export function analyzeNetIssues({ vcenterId = '', days = 7 } = {}) {
  load();
  const now = Date.now();
  const since = now - Math.max(1, days) * 86_400_000;
  const demo = demoRows(now);
  const rows = (demo.length ? [...issues, ...demo] : issues).filter((r) => r.ts >= since && (!vcenterId || r.vcenterId === vcenterId));
  const byVm = new Map(); const byIface = new Map();
  for (const r of rows) {
    const vk = `${r.vcenterId}/${r.vm}`;
    const v = byVm.get(vk) || { key: vk, vm: r.vm, vcenterId: r.vcenterId, os: r.os, drop: 0, err: 0, events: 0, maxRate: 0 };
    v.drop += r.newDrop; v.err += r.newErr; v.events++; v.maxRate = Math.max(v.maxRate, r.dropRate || 0); byVm.set(vk, v);
    byIface.set(r.iface, (byIface.get(r.iface) || 0) + r.newDrop + r.newErr);
  }
  const hourly = new Map();
  for (const r of rows) { const h = Math.floor(r.ts / 3_600_000) * 3_600_000; const g = hourly.get(h) || { ts: h, drop: 0, err: 0 }; g.drop += r.newDrop; g.err += r.newErr; hourly.set(h, g); }
  const top = [...byVm.values()].sort((a, b) => (b.drop + b.err) - (a.drop + a.err));
  return {
    config: { days, vcenterId: vcenterId || '' },
    ...(demo.length ? { demo: true } : {}),
    summary: { total: rows.length, vms: byVm.size, drops: rows.reduce((a, r) => a + r.newDrop, 0), errors: rows.reduce((a, r) => a + r.newErr, 0) },
    topVms: top.slice(0, 50),
    byIface: [...byIface.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([key, count]) => ({ key, count })),
    timeline: [...hourly.values()].sort((a, b) => a.ts - b.ts).slice(-Math.min(days * 24, 336)),
    recent: rows.sort((a, b) => b.ts - a.ts).slice(0, 100),
    generatedAt: Date.now(),
  };
}
