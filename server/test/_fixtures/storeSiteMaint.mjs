// 실제 OS 점검 33 · 34회차 회귀 — 실제 store.refresh 병합으로 '위임 vCenter + 점검 중' 의 스냅샷 모양을 낸다(별도 프로세스 · 임시 CONFIG_DIR).
// realOs354.test.js 가 spawn 으로 돌리고 마지막 줄 JSON 을 읽는다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'realos-sitemaint-'));
process.env.CONFIG_DIR = DIR;
process.env.DATA_SOURCE = 'live';
process.env.AUTH_ENABLED = 'false';
fs.writeFileSync(path.join(DIR, 'runtime.json'), JSON.stringify({ dataSource: 'live' }));
const vcFile = path.join(DIR, 'vcenters.json');
const reg = (list) => fs.writeFileSync(vcFile, JSON.stringify({ vcenters: list }));
const vc = (id, maintenance) => ({ id, name: id, host: 'https://127.0.0.1:1', username: 'u', password: 'p', collectMode: 'site', maintenance, location: { region: 'EU' } });

const { store } = await import('../../src/store.js');
const { setInventory } = await import('../../src/central/inventory.js');
const now = Date.now();
reg([vc('edge-vc', false), vc('no-push', false)]);
setInventory('edge-vc', {
  vcenter: { id: 'edge-vc', name: 'edge-vc', status: 'connected' },
  hosts: [{ id: 'edge-vc:host-1', vcenterId: 'edge-vc', name: 'esx1', connectionState: 'CONNECTED' }],
  vms: [{ id: 'edge-vc:vm-1', vcenterId: 'edge-vc', name: 'vm1', powerState: 'POWERED_ON' }],
  datastores: [], networks: [], alarms: [],
}, 'edgeA', new Date(now).toISOString());
store._merged = true;
const pick = (s, id) => {
  const v = s.vcenters.find((x) => x.id === id) || {};
  return { hosts: s.hosts.filter((h) => h.vcenterId === id).length, vms: s.vms.filter((x) => x.vcenterId === id).length, status: v.status, cs: v.collectSource ?? null, by: v.collectedBy ?? null, old: s.hosts.some((h) => h.id === `${id}:host-OLD`) };
};
await store.refresh();
const normal = pick(store.get(), 'edge-vc');
// 직접 수집하던 때의 3주 전 캐시가 메모리에 남아 있다고 가정(33회차 결함의 입력).
store.vcCache.set('edge-vc', { ok: true, data: { vcenter: { id: 'edge-vc', name: 'edge-vc', status: 'connected' }, hosts: [{ id: 'edge-vc:host-OLD', vcenterId: 'edge-vc' }], vms: [], datastores: [], networks: [], alarms: [] }, at: now - 21 * 86_400_000 });
reg([vc('edge-vc', true), vc('no-push', true)]);
await store.refresh();
const s = store.get();
const m = pick(s, 'edge-vc');
const np = pick(s, 'no-push');
const out = {
  normal: { hosts: normal.hosts, vms: normal.vms, status: normal.status, cs: normal.cs, by: normal.by },
  maint: { hosts: m.hosts, vms: m.vms, status: m.status, cs: m.cs, by: m.by, old: m.old },
  maintNoPush: { hosts: np.hosts, status: np.status, cs: np.cs },
};
try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 임시 폴더 */ }
console.log(JSON.stringify(out));
process.exit(0);
