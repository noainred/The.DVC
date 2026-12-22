/**
 * onefs/demoData.js — 데모(mock) 장비의 OneFS 메뉴 응답 견본(v3.108.0 · 시안 대조 재구현).
 *
 * v3.89.0 의 합성기는 칸 이름만 보고 값을 만들어 '상태' 칸마다 HEALTHY · OK · running · L3 가 돌고 '데모 값 N' 이 찍혔다
 * (사용자 지적 2026-12-19 — 시안과 화면이 달라 보인 원인 중 하나). 이 파일은 탭마다 OneFS 응답 모양의 견본을 만든다.
 *
 * ⚠ 정직 기록: 칸 이름 · 값의 모양은 OneFS 9.x Platform API 에 대한 기억이다(menu.js 와 같은 처지 — 실장비 미확인).
 *   수치는 데모 스토리지 스냅샷(같은 장비의 노드 수 · 장애 노드 · 미해결 알림 수)에 맞춰 화면 사이가 어긋나지 않게 한다.
 * 견본이 없는 탭은 undefined — demo.js 의 일반 합성으로 넘어간다.
 */
const TiB = 1024 ** 4;
const GiB = 1024 ** 3;
const DAY = 86400;

/** ctx: { name, nodes, badIds:Set<number>, alerts:number|null, now:number(초), zone:string } */
export function demoFixture(menu, tab, ctx) {
  const k = `${menu}.${tab}`;
  const f = FIX[k];
  return f ? f(ctx) : undefined;
}

const lnns = (ctx) => Array.from({ length: Math.max(1, ctx.nodes || 4) }, (_, i) => i + 1);
const serial = (ctx, n) => `DEMOSN${String(ctx.name || 'X').replace(/[^A-Z0-9]/gi, '').slice(-4).toUpperCase()}${String(n).padStart(3, '0')}`;
const MODEL = 'H500-4U-Single-128GB-2x25GE SFP+-120TB-3200GB SSD';

const EVENTS = [
  ['critical', (ctx, n) => `Drive in bay 7 location Bay 7 of node ${n} is in state REPLACE`],
  ['warning', () => "Quota on /ifs/data/qa/logs has reached its hard threshold"],
  ['warning', () => "SyncIQ policy 'design-dr' failed: target cluster unreachable"],
  ['warning', () => 'NTP server 10.20.0.53 is unreachable from 1 or more nodes'],
  ['information', () => 'Job SmartPools[118838] completed with no errors'],
];

const FIX = {
  // ── 대시보드 ────────────────────────────────────────────
  'overview.clients': (ctx) => ({
    stats: lnns(ctx).flatMap((n) => [
      { devid: n, key: 'node.clientstats.connected.smb', value: 40 + ((n * 37) % 23), time: ctx.now, error: null },
      { devid: n, key: 'node.clientstats.connected.nfs', value: 9 + ((n * 13) % 7), time: ctx.now, error: null },
    ]),
  }),
  'overview.nodes': (ctx) => ({
    nodes: lnns(ctx).map((n) => ({ lnn: n, id: n, status: { batterystatus: { status: 'Good' } }, hardware: { model: MODEL, serial_number: serial(ctx, n) }, state: { readonly: { status: 'false' } } })),
  }),
  'overview.statfs': (ctx) => ({ f_bsize: 8192, f_blocks: Math.round((ctx.nodes || 4) * 108 * TiB / 8192), f_bfree: Math.round((ctx.nodes || 4) * 32 * TiB / 8192), f_bavail: Math.round((ctx.nodes || 4) * 31 * TiB / 8192), f_files: 2147483648, f_ffree: 1932735283 }),
  'overview.config': (ctx) => ({ name: ctx.name, guid: '0050569a8f3c2d6e4f5a1b2c3d4e5f6a7b8c', onefs_version: { release: '9.5.0.4', build: 'B_9_5_0_004(RELEASE)', type: 'Isilon OneFS' }, timezone: { name: 'Asia/Seoul', abbreviation: 'KST' }, encoding: 'utf-8', join_mode: 'Manual', local_lnn: 1, local_devid: 1 }),
  'events.open': (ctx) => {
    const bad = [...ctx.badIds];
    const n = ctx.alerts ?? 4;
    const out = [];
    for (let i = 0; i < n; i++) {
      const [sev, msg] = i === 0 && bad.length ? EVENTS[0] : EVENTS[1 + ((i - (bad.length ? 1 : 0)) % 3)];
      out.push({ id: `3.${4410 + i}`, severity: sev, message: msg(ctx, bad[0] || 1), time_noticed: ctx.now - (i * 5 + 1) * 3600, events: 1 + (i % 3), ignore: false, resolved: false });
    }
    return { eventgroups: out, total: out.length };
  },
  'events.history': (ctx) => ({
    eventgroups: Array.from({ length: 6 }, (_, i) => ({ id: `3.${4300 + i}`, severity: ['warning', 'information', 'critical', 'warning', 'information', 'warning'][i],
      message: ['Node 2 external network link ext-2 flapped', 'Job MediaScan[118501] completed', 'Cluster time differs from NTP by more than 5 minutes', "Snapshot schedule 'daily_design' skipped one run", 'Upgrade health check passed', 'SMB share scan$ path not found'][i],
      time_noticed: ctx.now - (i + 2) * DAY, resolve_time: ctx.now - (i + 2) * DAY + 5400, events: 1 + (i % 2), resolved: true })),
  }),
  'events.channels': () => ({ channels: [
    { name: 'ops-mail', type: 'smtp', enabled: true, allowed_nodes: [], parameters: { address: ['storage-ops@example.com'], smtp_host: 'smtp.example.com', smtp_port: 25 } },
    { name: 'nms-snmp', type: 'snmp', enabled: true, allowed_nodes: [], parameters: { host: '10.20.0.40', community: '(가림)' } },
    { name: 'SupportAssist', type: 'connectemc', enabled: false, allowed_nodes: [] },
  ] }),
  'events.alerts': () => ({ alert_conditions: [
    { name: 'critical-to-mail', condition: 'NEW', categories: ['all'], channels: ['ops-mail'] },
    { name: 'all-to-nms', condition: 'NEW EVENTS', categories: ['all'], channels: ['nms-snmp'] },
  ] }),
  'events.settings': () => ({ settings: { retention_days: 90, storage_limit: 250, heartbeat_interval: 'daily', maintenance: { start: 0, duration: 0 } } }),
  // ── 클러스터 관리 ─────────────────────────────────────
  'hardware.nodes': (ctx) => ({ nodes: lnns(ctx).map((n) => ({ lnn: n, id: n, hardware: { model: MODEL, serial_number: serial(ctx, n), ram: 128 * GiB } })) }),
  'hardware.drives': (ctx) => ({ nodes: lnns(ctx).map((n) => ({ lnn: n, drives: Array.from({ length: 20 }, (_, b) => ({
    baynum: b + 1, lnum: b + 1, devname: `da${b + 1}`,
    ui_state: ctx.badIds.has(n) && b === 6 ? 'REPLACE' : 'HEALTHY',
    media_type: b < 2 ? 'SSD' : 'HDD', model: b < 2 ? 'KPM5XVUG3T20' : 'ST12000NM0027', serial: `ZJV${String(n).padStart(2, '0')}${String(b + 1).padStart(3, '0')}K`,
    firmware: { current_firmware: b < 2 ? '0102' : 'SN05' } })) })) }),
  'network.groupnets': () => ({ groupnets: [{ name: 'groupnet0', dns_servers: ['10.20.0.10', '10.20.0.11'], dns_search: ['corp.example.com'] }] }),
  'network.subnets': () => ({ subnets: [
    { id: 'groupnet0.subnet0', groupnet: 'groupnet0', name: 'subnet0', prefixlen: 24, gateway: '10.20.10.1', mtu: 1500 },
    { id: 'groupnet0.subnet1', groupnet: 'groupnet0', name: 'subnet1', prefixlen: 24, gateway: '10.20.11.1', mtu: 9000 },
  ] }),
  'network.pools': (ctx) => ({ pools: [
    { id: 'groupnet0.subnet0.pool0', groupnet: 'groupnet0', subnet: 'subnet0', name: 'pool0', ranges: [{ low: '10.20.10.21', high: '10.20.10.40' }], sc_dns_zone: `${String(ctx.name).toLowerCase()}.corp.example.com`, access_zone: 'System', ifaces: lnns(ctx).map((n) => ({ iface: 'ext-1', lnn: n })) },
    { id: 'groupnet0.subnet1.research', groupnet: 'groupnet0', subnet: 'subnet1', name: 'research', ranges: [{ low: '10.20.11.21', high: '10.20.11.30' }], sc_dns_zone: 'research.corp.example.com', access_zone: 'research', ifaces: lnns(ctx).map((n) => ({ iface: 'ext-2', lnn: n })) },
  ] }),
  'network.interfaces': (ctx) => ({ interfaces: lnns(ctx).flatMap((n) => ['ext-1', 'ext-2', 'int-a'].map((nm, j) => ({ id: `${n}:${nm}`, lnn: n, name: nm, status: 'up', type: j === 2 ? 'infiniband' : '25gige', ip_addrs: j === 2 ? [`128.221.252.${n}`] : [`10.20.${10 + j}.${20 + n}`] }))) }),
  'network.dns': () => ({ settings: { cache_entry_limit: 65536, cache_size: 16777216, testping_delta: 30, eager_refresh: 0 } }),
  'network.external': () => ({ settings: { sbr: false, sc_rebalance_delay: 0, tcp_ports: [2049, 445, 80, 443, 21] } }),
  'jobs.jobs': (ctx) => ({ jobs: [
    { id: 118838, type: 'SmartPools', state: 'running', priority: 6, policy: 'LOW', start_time: ctx.now - 2.5 * 3600, progress: 'Phase 1: 32% (412,331 LINs)' },
    { id: 118901, type: 'MediaScan', state: 'paused', priority: 8, policy: 'LOW', start_time: ctx.now - 26 * 3600, progress: 'Phase 3/7' },
    { id: 118904, type: 'FSAnalyze', state: 'waiting', priority: 1, policy: 'LOW', start_time: null, progress: '' },
  ] }),
  'jobs.types': () => ({ types: [
    ['AutoBalance', true, 4, 'LOW', ''], ['Collect', true, 4, 'LOW', ''], ['Dedupe', true, 4, 'LOW', 'every Sunday at 22:00'], ['FlexProtect', true, 1, 'MEDIUM', ''],
    ['FSAnalyze', true, 1, 'LOW', 'every day at 22:00'], ['MediaScan', true, 8, 'LOW', 'the 1st Saturday of every month at 12:00'], ['MultiScan', true, 4, 'LOW', ''],
    ['SmartPools', true, 6, 'LOW', 'every day at 22:00'], ['SnapshotDelete', true, 2, 'MEDIUM', ''], ['TreeDelete', true, 4, 'MEDIUM', ''],
  ].map(([id, enabled, priority, policy, schedule]) => ({ id, enabled, priority, policy, schedule })) }),
  'jobs.policies': () => ({ policies: [
    { id: 'HIGH', name: 'HIGH', description: 'Isilon template: high impact at all times', system: true },
    { id: 'LOW', name: 'LOW', description: 'Isilon template: low impact at all times', system: true },
    { id: 'MEDIUM', name: 'MEDIUM', description: 'Isilon template: medium impact at all times', system: true },
    { id: 'OFF_HOURS', name: 'OFF_HOURS', description: 'Isilon template: paused M-F 9-5, low impact otherwise', system: true },
  ] }),
  'jobs.reports': (ctx) => ({ reports: [118830, 118812, 118790].map((id, i) => ({ id: `${id}-1`, job_id: id, job_type: ['SmartPools', 'SnapshotDelete', 'FSAnalyze'][i], phase: 1, time: ctx.now - (i + 1) * DAY })) }),
  'license.licenses': (ctx) => ({ licenses: [
    ['SmartQuotas', 'Licensed', ctx.now + 400 * DAY], ['SnapshotIQ', 'Licensed', ctx.now + 400 * DAY], ['SyncIQ', 'Licensed', ctx.now + 400 * DAY], ['SmartConnect Advanced', 'Licensed', ctx.now + 400 * DAY],
    ['SmartPools', 'Licensed', ctx.now + 400 * DAY], ['SmartDedupe', 'Evaluation', ctx.now + 21 * DAY], ['CloudPools', 'Expired', ctx.now - 30 * DAY], ['SmartLock', 'Unlicensed', null],
  ].map(([name, status, exp]) => ({ name, status, expiration: exp ? new Date(exp * 1000).toISOString().slice(0, 10) : null, duration: exp ? Math.round((exp - ctx.now) / DAY) : null, tiers: [] })) }),
  'upgrade.cluster': (ctx) => ({ cluster_overview: { cluster_state: 'committed', current_version: '9.5.0.4', upgrade_type: null, last_upgrade: ctx.now - 120 * DAY, patch_count: 1 } }),
  'upgrade.nodes': (ctx) => ({ nodes: lnns(ctx).map((n) => ({ lnn: n, node_state: 'committed', onefs_version: '9.5.0.4', upgrade_status: 'completed' })) }),
  'upgrade.patches': () => ({ patches: [{ id: 'UGA-PATCH-INFRA_9.5.0.4_UGA-PATCH-INFRA', name: 'UGA-PATCH-INFRA', status: 'installed', description: 'Upgrade framework patch' }] }),
  'healthcheck.checklists': () => ({ checklists: [
    { id: 'basic', description: 'Basic health checks' }, { id: 'pre-upgrade', description: 'Checks to run before an upgrade' }, { id: 'drives', description: 'Drive and journal checks' },
  ] }),
  'healthcheck.evaluations': (ctx) => ({ evaluations: [
    { id: '20261219T0300', checklist_id: 'basic', run_status: 'COMPLETED', overall_status: ctx.badIds.size ? 'WARNING' : 'OK', start_time: ctx.now - 9 * 3600 },
    { id: '20261218T0300', checklist_id: 'basic', run_status: 'COMPLETED', overall_status: 'OK', start_time: ctx.now - 33 * 3600 },
    { id: '20261201T1000', checklist_id: 'pre-upgrade', run_status: 'COMPLETED', overall_status: 'OK', start_time: ctx.now - 18 * DAY },
  ] }),
  'healthcheck.schedules': () => ({ schedules: [{ id: 'daily-basic', name: 'daily-basic', checklist: ['basic'], schedule: 'every day at 03:00', enabled: true }] }),
  'general.identity': (ctx) => ({ name: ctx.name, description: `${ctx.name} — 데모 클러스터`, logon: { motd_header: 'Authorized use only', motd: '이 장비는 감사 대상입니다.' } }),
  'general.time': (ctx) => ({ time: ctx.now }),
  'general.timezone': () => ({ settings: { path: 'Asia/Seoul', abbreviation: 'KST', custom: '', dst_reset: false } }),
  'general.ntp': () => ({ servers: [{ id: '10.20.0.53', name: '10.20.0.53', key: null }, { id: 'time.corp.example.com', name: 'time.corp.example.com', key: null }] }),
  'general.ntpset': () => ({ settings: { chimers: 3, excluded: [], key_file: '' } }),
  'general.email': () => ({ settings: { mail_relay: 'smtp.example.com', mail_sender: 'isilon@example.com', mail_subject: 'Isilon cluster event', smtp_port: 25, use_smtp_auth: false } }),
  'general.snmp': () => ({ settings: { service: true, snmp_v1_v2c_access: true, snmp_v3_access: false, system_contact: 'storage-ops@example.com', system_location: 'DC-A Hall 2' } }),
  'audit.global': () => ({ settings: { protocol_auditing_enabled: true, config_auditing_enabled: true, audited_zones: ['System'], cee_server_uris: ['http://10.20.0.70:12228/cee'], hostname: '' } }),
  'audit.topics': () => ({ topics: [{ id: 'protocol', name: 'protocol', max_cached_messages: 2048 }, { id: 'config', name: 'config', max_cached_messages: 2048 }] }),
  'certs.server': (ctx) => ({ certificates: [{ id: 'a1f3c9', name: 'default', status: 'valid', not_after: ctx.now + 190 * DAY, subject: `CN=${String(ctx.name).toLowerCase()}.corp.example.com`, issuer: 'CN=Corp Issuing CA 2' }] }),
  'certs.authority': (ctx) => ({ certificates: [{ id: 'c0a1', name: 'Corp Root CA', not_after: ctx.now + 2900 * DAY, subject: 'CN=Corp Root CA' }] }),
  'certs.kmip': () => ({ servers: [] }),
  'certs.kmset': () => ({ settings: { kmip_enabled: false, key_rotation_days: 0 } }),
  'hardening.state': () => ({ state: { profile: null, state: 'not applied', message: 'No hardening profile has been applied' } }),
  'hardening.reports': () => ({ reports: [] }),
  'hardening.ipmi': () => ({ settings: { enabled: true, allocation_type: 'static', power_control: true, sol: false } }),
  'hardening.ipmicfg': () => ({ settings: { gateway: '10.20.99.1', prefixlen: 24, ranges: [{ low: '10.20.99.21', high: '10.20.99.40' }] } }),
  'pools.nodepools': (ctx) => ({ nodepools: [{ id: 1, name: 'h500_120tb_3.2tb-ssd_128gb', lnns: lnns(ctx), protection_policy: '+2d:1n', usage: { used: Math.round((ctx.nodes || 4) * 76 * TiB), total: Math.round((ctx.nodes || 4) * 108 * TiB) } }] }),
  'pools.tiers': (ctx) => ({ tiers: [{ id: 1, name: 'tier-h500', children: ['h500_120tb_3.2tb-ssd_128gb'], usage: { used: Math.round((ctx.nodes || 4) * 76 * TiB), total: Math.round((ctx.nodes || 4) * 108 * TiB) } }] }),
  'pools.filepool': () => ({ policies: [
    { name: 'archive-old', description: '180일 넘게 안 쓴 파일을 아카이브 티어로', apply_order: 1, state: 'OK' },
    { name: 'scan-cache', description: '스캔 폴더 SSD 우선', apply_order: 2, state: 'OK' },
  ] }),
  'pools.default': () => ({ 'default-policy': { action: { data_storage_target: 'anywhere', data_ssd_strategy: 'metadata', protection: 'default' } } }),
  'pools.spsettings': () => ({ settings: { global_namespace_acceleration_enabled: false, spillover_enabled: true, ssd_l3_cache_default_enabled: true, virtual_hot_spare_limit_percent: 10 } }),
  'pools.cloud': () => ({ pools: [] }),
  'pools.cloudacc': () => ({ accounts: [] }),
  // ── 파일 시스템 ───────────────────────────────────────
  'quotas.quotas': () => ({ quotas: [
    { id: 'q-design', type: 'directory', path: '/ifs/data/design', usage: { fslogical: 46.2 * TiB, logical: 46.9 * TiB }, thresholds: { hard: 50 * TiB, soft: null, advisory: 45 * TiB, hard_exceeded: false, advisory_exceeded: true, soft_exceeded: false }, enforced: true },
    { id: 'q-qa-logs', type: 'directory', path: '/ifs/data/qa/logs', usage: { fslogical: 10 * TiB, logical: 10.1 * TiB }, thresholds: { hard: 10 * TiB, soft: null, advisory: null, hard_exceeded: true, advisory_exceeded: false, soft_exceeded: false }, enforced: true },
    { id: 'q-home-kim', type: 'user', path: '/ifs/home', persona: { name: 'DOM\\kim.j', type: 'user' }, usage: { fslogical: 182 * GiB, logical: 185 * GiB }, thresholds: { hard: 500 * GiB, soft: 450 * GiB, advisory: null, hard_exceeded: false, advisory_exceeded: false, soft_exceeded: false }, enforced: true },
    { id: 'q-scan', type: 'directory', path: '/ifs/data/scan', usage: { fslogical: 0.8 * TiB, logical: 0.82 * TiB }, thresholds: { hard: null, soft: null, advisory: null, hard_exceeded: false, advisory_exceeded: false, soft_exceeded: false }, enforced: false },
    { id: 'q-projects', type: 'directory', path: '/ifs/data/projects', usage: { fslogical: 21.4 * TiB, logical: 21.6 * TiB }, thresholds: { hard: 40 * TiB, soft: 35 * TiB, advisory: 30 * TiB, hard_exceeded: false, advisory_exceeded: false, soft_exceeded: false }, enforced: true },
    { id: 'q-home-default', type: 'default-user', path: '/ifs/home', usage: { fslogical: 0, logical: 0 }, thresholds: { hard: 500 * GiB, soft: 450 * GiB, advisory: null, hard_exceeded: false, advisory_exceeded: false, soft_exceeded: false }, enforced: true },
  ] }),
  'quotas.reports': (ctx) => ({ reports: [1, 2, 3].map((i) => ({ id: `scheduled_${ctx.now - i * DAY}`, type: 'summary', time: ctx.now - i * DAY, generated: 'scheduled' })) }),
  'quotas.notify': () => ({ notifications: [
    { id: 'n-hard', condition: 'exceeded', threshold: 'hard', action_email_owner: true },
    { id: 'n-adv', condition: 'exceeded', threshold: 'advisory', action_email_owner: true },
  ] }),
  'quotas.settings': () => ({ settings: { schedule: 'every day at 01:00', live_dir: '/ifs/.isilon/smartquotas/reports', live_retain: 5, scheduled_dir: '/ifs/.isilon/smartquotas/reports', scheduled_retain: 30 } }),
  'dedupe.settings': () => ({ settings: { paths: ['/ifs/data/projects', '/ifs/data/archive'], assess_paths: [], dedupe_schedule: 'every Sunday at 22:00' } }),
  'dedupe.summary': () => ({ summary: { block_size: 8192, estimated_physical_blocks: 412000000, estimated_saved_blocks: 61800000, logical_blocks: 473800000, saved_logical_blocks: 61800000, total_blocks: 0, used_blocks: 0 } }),
  'dedupe.reports': (ctx) => ({ reports: [1, 2].map((i) => ({ id: `d-${i}`, job_id: 118700 + i, start: ctx.now - i * 7 * DAY, end: ctx.now - i * 7 * DAY + 4 * 3600, summary: `${(1.6 + i * 0.3).toFixed(1)} TiB 절감` })) }),
  'fssettings.settings': () => ({ settings: { enabled: false, precision: 86400 } }),
  'fssettings.encoding': () => ({ settings: { current_encoding: 'UTF-8', encodings: ['UTF-8', 'EUC-KR', 'ISO-8859-1'] } }),
  'fssettings.fsa': () => ({ settings: { default_template: 'default', disk_usage_depth: 32, max_age: 2592000, max_count: 30, squash_depth: 32, top_n_max: 1000 } }),
  // ── 데이터 보호 ───────────────────────────────────────
  'snapshots.snapshots': (ctx) => {
    const day0 = Math.floor(ctx.now / DAY) * DAY - 9 * 3600 + 3600;   // 오늘 01:00 KST
    const rows = [];
    const sched = [['daily_design', '/ifs/data/design', 14, 205], ['daily_projects', '/ifs/data/projects', 14, 88], ['hourly_home', '/ifs/home', 2, 6]];
    let id = 9000;
    for (const [nm, p, keep, gib] of sched) {
      for (let d = 0; d < (nm.startsWith('hourly') ? 12 : 10); d++) {
        const created = nm.startsWith('hourly') ? Math.floor(ctx.now / 3600) * 3600 - d * 3600 : day0 - d * DAY;
        const stamp = new Date((created + 9 * 3600) * 1000).toISOString();
        const label = nm.startsWith('hourly') ? `${stamp.slice(0, 10)}_${stamp.slice(11, 13)}00` : stamp.slice(0, 10);
        rows.push({ id: id++, name: `${nm}_${label}`, path: p, created, expires: created + keep * DAY, size: Math.round((gib + ((d * 7) % 13)) * GiB), state: 'active', schedule: nm });
      }
    }
    rows.push({ id: id++, name: 'before-migration', path: '/ifs/data/qa', created: ctx.now - 47 * DAY, expires: null, size: Math.round(1.9 * TiB), state: 'active', schedule: '' });
    rows.push({ id: id++, name: 'pre-upgrade-9.5', path: '/ifs', created: ctx.now - 120 * DAY, expires: null, size: Math.round(0.6 * TiB), state: 'active', schedule: '' });
    rows.push({ id: id++, name: 'manual-design-review', path: '/ifs/data/design', created: ctx.now - 3 * DAY, expires: ctx.now + 4 * DAY, size: 31 * GiB, state: 'active', schedule: '' });
    return { snapshots: rows, total: rows.length };
  },
  'snapshots.schedules': () => ({ schedules: [
    { id: 1, name: 'daily_design', path: '/ifs/data/design', schedule: 'every day at 01:00', pattern: 'daily_design_%Y-%m-%d', duration: 14 * DAY },
    { id: 2, name: 'daily_projects', path: '/ifs/data/projects', schedule: 'every day at 01:00', pattern: 'daily_projects_%Y-%m-%d', duration: 14 * DAY },
    { id: 3, name: 'hourly_home', path: '/ifs/home', schedule: 'every 1 hours', pattern: 'hourly_home_%Y-%m-%d_%H%M', duration: 2 * DAY },
  ] }),
  'snapshots.aliases': () => ({ aliases: [{ id: 1, name: 'design-latest', target_name: 'daily_design' }] }),
  'snapshots.summary': () => ({ summary: { count: 33, active_count: 33, active_size: 2.7 * TiB, aliases_count: 1, size: 2.7 * TiB } }),
  'snapshots.settings': () => ({ settings: { service: true, autocreate: true, autodelete: true, reserve: 0, global_visible_accessible: true, nfs_root_visible: true, cifs_root_visible: true } }),
  'synciq.policies': (ctx) => ({ policies: [
    { id: 'p1', name: 'design-dr', enabled: true, source_root_path: '/ifs/data/design', target_host: 'dr-isilon.corp.example.com', target_path: '/ifs/dr/design', schedule: 'every day at 02:00', last_job_state: 'failed', last_success: ctx.now - 2 * DAY },
    { id: 'p2', name: 'projects-dr', enabled: true, source_root_path: '/ifs/data/projects', target_host: 'dr-isilon.corp.example.com', target_path: '/ifs/dr/projects', schedule: 'every day at 03:00', last_job_state: 'finished', last_success: ctx.now - 20 * 3600 },
  ] }),
  'synciq.jobs': () => ({ jobs: [] }),
  'synciq.reports': (ctx) => ({ reports: [
    { id: 'r1', policy_name: 'design-dr', state: 'failed', start_time: ctx.now - 22 * 3600, end_time: ctx.now - 22 * 3600 + 180, total_files: 0, total_network_bytes: 0 },
    { id: 'r2', policy_name: 'projects-dr', state: 'finished', start_time: ctx.now - 21 * 3600, end_time: ctx.now - 21 * 3600 + 2700, total_files: 18342, total_network_bytes: 212 * GiB },
  ] }),
  'synciq.targets': () => ({ policies: [] }),
  'synciq.settings': () => ({ settings: { service: 'on', report_max_age: 31536000, report_max_count: 2000, restrict_target_network: false } }),
  'ndmp.sessions': () => ({ sessions: [] }),
  'ndmp.devices': () => ({ contexts: [] }),
  'ndmp.settings': () => ({ global: { service: false, dma: 'generic', port: 10000 } }),
  'ndmp.users': () => ({ users: [{ name: 'ndmp-backup', id: 'ndmp-backup' }] }),
  'antivirus.settings': () => ({ settings: { service: true, scan_on_open: false, scan_on_close: true, quarantine: true, repair: false, fail_open: true } }),
  'antivirus.servers': () => ({ servers: [{ id: 'av1', url: 'icap://10.20.0.81', enabled: true, description: 'ICAP 검사 서버 1' }] }),
  'antivirus.policies': () => ({ policies: [{ name: 'weekly-full', enabled: true, paths: ['/ifs/data'], schedule: 'every Saturday at 23:00' }] }),
  'antivirus.quarantine': () => ({ reports: [] }),
  'smartlock.domains': () => ({ domains: [] }),
  'smartlock.settings': () => ({ settings: { cdate: null, compliance_clock: 'not set' } }),
  // ── 액세스 ────────────────────────────────────────────
  'zones.zones': () => ({ zones: [
    { name: 'System', zone_id: 1, id: 'System', path: '/ifs', auth_providers: ['lsa-activedirectory-provider:CORP.EXAMPLE.COM', 'lsa-local-provider:System', 'lsa-file-provider:System'], groupnet: 'groupnet0', system: true },
    { name: 'research', zone_id: 2, id: 'research', path: '/ifs/research', auth_providers: ['lsa-ldap-provider:research-ldap', 'lsa-local-provider:research'], groupnet: 'groupnet0', system: false },
  ] }),
  'authp.summary': () => ({ provider_instances: [
    { name: 'CORP.EXAMPLE.COM', type: 'ads', status: 'online', active_server: 'dc01.corp.example.com', zone_name: 'System' },
    { name: 'research-ldap', type: 'ldap', status: 'online', active_server: 'ldap://10.20.0.90', zone_name: 'research' },
    { name: 'System', type: 'local', status: 'active', active_server: '', zone_name: 'System' },
    { name: 'System', type: 'file', status: 'active', active_server: '', zone_name: 'System' },
  ] }),
  'authp.ads': () => ({ ads: [{ id: 'CORP.EXAMPLE.COM', name: 'CORP.EXAMPLE.COM', status: 'online', machine_account: 'ISILON01$', site: 'Seoul-DC' }] }),
  'authp.ldap': () => ({ ldap: [{ id: 'research-ldap', name: 'research-ldap', server_uris: ['ldap://10.20.0.90'], base_dn: 'dc=research,dc=example,dc=com', status: 'online' }] }),
  'authp.local': () => ({ local: [{ id: 'System', name: 'System', zone_name: 'System' }, { id: 'research', name: 'research', zone_name: 'research' }] }),
  'authp.file': () => ({ file: [{ id: 'System', name: 'System', status: 'active', password_file: '/etc/spwd.db', group_file: '/etc/group' }] }),
  'authp.global': () => ({ settings: { send_ntlmv2: false, space_replacement: ' ', workgroup: 'WORKGROUP', on_disk_identity: 'native' } }),
  'users.users': () => ({ users: [
    { name: 'admin', uid: { id: 'UID:10' }, enabled: true, email: '', home_directory: '/ifs/home/admin', primary_group_sid: { name: 'admin' } },
    { name: 'svc-scan', uid: { id: 'UID:2001' }, enabled: true, email: 'scan@example.com', home_directory: '/ifs/home/svc-scan', primary_group_sid: { name: 'Isilon Users' } },
    { name: 'monitor', uid: { id: 'UID:2002' }, enabled: true, email: '', home_directory: '/ifs/home/monitor', primary_group_sid: { name: 'Isilon Users' } },
  ] }),
  'users.groups': () => ({ groups: [
    { name: 'admin', gid: { id: 'GID:10' }, sid: { id: 'SID:S-1-22-2-10' } }, { name: 'Isilon Users', gid: { id: 'GID:1800' }, sid: { id: 'SID:S-1-22-2-1800' } },
  ] }),
  'users.roles': () => ({ roles: [
    { id: 'SystemAdmin', name: 'SystemAdmin', description: 'Administer all aspects of OneFS', members: [{ name: 'admin', type: 'user' }, { name: 'CORP\\storage-admins', type: 'group' }] },
    { id: 'AuditAdmin', name: 'AuditAdmin', description: 'View all system configuration settings', members: [{ name: 'monitor', type: 'user' }] },
    { id: 'BackupAdmin', name: 'BackupAdmin', description: 'Allow backup and restore', members: [] },
  ] }),
  // ── 프로토콜 ──────────────────────────────────────────
  'smb.shares': (ctx) => (ctx.zone && ctx.zone !== 'System' ? { shares: [
    { id: 'research-data', name: 'research-data', path: '/ifs/research/data', description: '연구소 공용', permissions: [{ permission: 'change', permission_type: 'allow', trustee: { name: 'RESEARCH\\lab', type: 'group' } }], access_based_enumeration: true, browsable: true },
  ] } : { shares: [
    { id: 'design', name: 'design', path: '/ifs/data/design', description: '설계 도면', permissions: [{ permission: 'full', permission_type: 'allow', trustee: { name: 'DOM\\design-rw', type: 'group' } }, { permission: 'read', permission_type: 'allow', trustee: { name: 'Everyone', type: 'wellknown' } }], access_based_enumeration: false, browsable: true, host_acl: [], directory_create_mask: 448, oplocks: true },
    { id: 'home', name: 'home', path: '/ifs/home/%U', description: '개인 폴더', permissions: [{ permission: 'full', permission_type: 'allow', trustee: { name: 'Creator Owner', type: 'wellknown' } }], access_based_enumeration: true, browsable: false, host_acl: [], directory_create_mask: 448, oplocks: true },
    { id: 'qa-logs', name: 'qa-logs', path: '/ifs/data/qa/logs', description: '', permissions: [{ permission: 'change', permission_type: 'allow', trustee: { name: 'DOM\\qa', type: 'group' } }], access_based_enumeration: false, browsable: true, host_acl: [], directory_create_mask: 448, oplocks: true },
    { id: 'scan$', name: 'scan$', path: '/ifs/data/scan', description: '복합기 스캔', permissions: [{ permission: 'change', permission_type: 'allow', trustee: { name: 'svc-scan', type: 'user' } }], access_based_enumeration: false, browsable: false, host_acl: ['allow:10.20.30.0/24', 'deny:ALL'], directory_create_mask: 448, oplocks: false },
  ] }),
  'smb.global': () => ({ settings: { service: true, server_string: 'Isilon Server', support_smb2: true, support_smb3_encryption: true, require_signing: false, audit_fileshare: 'none' } }),
  'smb.sessions': (ctx) => ({ sessions: Array.from({ length: 6 }, (_, i) => ({ computer: `10.20.30.${41 + i}`, user: ['DOM\\kim.j', 'DOM\\lee.s', 'svc-scan', 'DOM\\park.h', 'DOM\\choi.m', 'DOM\\jung.y'][i], client_type: i === 2 ? 'SMB2' : 'SMB3', active_time: 600 + i * 1730, openfiles: [3, 1, 0, 7, 2, 1][i], session_id: 100 + i, lnn: (i % Math.max(1, ctx.nodes || 4)) + 1 })) }),
  'smb.openfiles': () => ({ openfiles: [
    { id: 9011, file: 'C:\\ifs\\data\\design\\2026\\plant-a\\layout.dwg', user: 'DOM\\kim.j', permissions: ['read', 'write'], locks: 1 },
    { id: 9012, file: 'C:\\ifs\\data\\design\\2026\\plant-a\\notes.docx', user: 'DOM\\kim.j', permissions: ['read'], locks: 0 },
    { id: 9013, file: 'C:\\ifs\\data\\design\\std\\symbols.dwg', user: 'DOM\\park.h', permissions: ['read'], locks: 0 },
    { id: 9014, file: 'C:\\ifs\\data\\qa\\logs\\run-1219.log', user: 'DOM\\lee.s', permissions: ['read', 'write'], locks: 1 },
  ] }),
  'smb.defaults': () => ({ settings: { access_based_enumeration: false, browsable: true, directory_create_mask: 448, file_create_mask: 448, oplocks: true, strict_locking: false } }),
  'nfs.exports': (ctx) => ({ exports: (ctx.zone && ctx.zone !== 'System') ? [
    { id: 11, paths: ['/ifs/research/hpc'], description: 'HPC 스크래치', clients: ['10.40.0.0/16'], read_only_clients: [], root_clients: ['10.40.0.10'], read_only: false },
  ] : [
    { id: 1, paths: ['/ifs/data/projects'], description: '빌드 서버', clients: ['10.20.40.0/24'], read_only_clients: [], root_clients: ['10.20.40.11'], read_only: false },
    { id: 2, paths: ['/ifs/data/archive'], description: '보관 — 읽기 전용', clients: [], read_only_clients: ['10.20.0.0/16'], root_clients: [], read_only: true },
    { id: 3, paths: ['/ifs/data/vmware'], description: 'ESXi 데이터스토어', clients: ['10.20.50.0/24'], read_only_clients: [], root_clients: ['10.20.50.0/24'], read_only: false },
  ] }),
  'nfs.aliases': () => ({ aliases: [{ id: '/projects', name: '/projects', path: '/ifs/data/projects', health: 'good' }] }),
  'nfs.global': () => ({ settings: { service: true, nfsv3_enabled: true, nfsv4_enabled: true, nfsv41_enabled: false, rpc_maxthreads: 16 } }),
  'nfs.defaults': () => ({ settings: { all_dirs: false, block_size: 8192, map_root: { enabled: true, user: { id: 'USER:nobody' } }, security_flavors: ['unix'], write_datasync_action: 'DATASYNC' } }),
  's3.buckets': () => ({ buckets: [{ id: 'media-archive', name: 'media-archive', path: '/ifs/data/s3/media-archive', owner: 'svc-s3', object_acl_policy: 'replace' }] }),
  's3.global': () => ({ settings: { service: true, https_only: true, port: 9020, https_port: 9021 } }),
  's3.zone': () => ({ settings: { base_domain: 's3.corp.example.com', bucket_directory_create_mode: 493, object_acl_policy: 'replace', root_path: '/ifs/data/s3' } }),
  'hdfs.settings': () => ({ settings: { service: false, default_block_size: 134217728, default_checksum_type: 'none', root_directory: '/ifs/hadoop', webhdfs_enabled: true } }),
  'hdfs.racks': () => ({ racks: [] }),
  'hdfs.proxyusers': () => ({ proxyusers: [] }),
  'ftphttp.ftp': () => ({ settings: { service: false, allow_anon_access: false, allow_local_access: true, accept_timeout: 60, server_to_server: false } }),
  'ftphttp.http': () => ({ settings: { service: 'enabled', dav: false, enable_access_log: true, server_root: '/ifs' } }),
};
