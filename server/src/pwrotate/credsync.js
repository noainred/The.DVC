/**
 * pwrotate/credsync.js — 포탈이 수집에 쓰려고 **저장해 둔 계정**의 사용처 찾기 · 검증 뒤 자동 갱신(2026-12-16 사용자 결정 '자동 갱신').
 *
 *  · 갱신은 **검증된 뒤에만**, 그리고 저장된 계정 이름이 바꾼 계정과 **같을 때만** 한다(다른 계정의 저장 값을 건드리지 않는다).
 *  · VM: 게스트 수집 계정(gpu-guest). vCenter 공용 계정으로 쓰던 VM 이면 공용 값을 바꾸지 않고(다른 VM 이 아직 옛 값이다) **그 VM 전용 계정**으로 적는다.
 *  · 물리 Linux: 베어메탈 스토리지 등록부(bmstor). iDRAC: iDRAC 등록부. ESXi 로컬 계정은 포탈에 저장하는 곳이 없다.
 *  · 저장은 각 등록부의 기존 저장 함수로(원자적 쓰기 · 봉인 규약을 그대로 탄다). 실패는 던지지 않고 사유로 돌려준다 — 서버의 비밀번호는 이미 바뀌었고
 *    원장에 있다. 호출한 쪽이 '저장 계정 갱신 실패' 를 대상에 남겨 사람이 보게 한다.
 *  · 정직한 한계: 포탈 **밖**에서 그 계정을 쓰는 곳(백업 · 모니터링 · 스크립트)은 찾지 못한다.
 */
const lc = (v) => String(v ?? '').trim().toLowerCase();

/** 이 서버 · 계정을 포탈 어디가 저장해 쓰는가(값 없음). @returns {Promise<Array<{where:string, source:string}>>} */
export async function storedUses(row, account) {
  const out = [];
  try {
    if (row.key.startsWith('vm:')) {
      const { loadGpuGuestSettings, resolveVmCreds } = await import('../gpu/settings.js');
      const c = resolveVmCreds(loadGpuGuestSettings(), row.vcenterId, row.key.slice(3), row.family === 'windows');
      if (c && lc(c.username) === lc(account)) out.push({ where: 'gpu-guest', source: c.source });
    } else if (row.key.startsWith('bm:')) {
      const { listBmServersRaw } = await import('../bmstor/registry.js');
      const sv = listBmServersRaw().find((x) => `bm:${x.id}` === row.key);
      if (sv && lc(sv.username || 'root') === lc(account)) out.push({ where: 'bmstor', source: 'server' });
    } else if (row.key.startsWith('idrac:')) {
      const { loadRegistry } = await import('../idrac/registry.js');
      const sv = loadRegistry().find((x) => `idrac:${x.id}` === row.key);
      if (sv && lc(sv.username) === lc(account)) out.push({ where: 'idrac', source: 'server' });
    }
  } catch { /* 못 읽으면 '쓰는 곳 없음' 이 아니라 빈 목록 — 화면이 '확인 못 함' 을 따로 말하지 않는 대신 갱신 단계가 사유를 남긴다 */ }
  return out;
}

/**
 * 검증된 새 값을 포탈 저장 계정에 반영한다.
 * @returns {Promise<{updated:string[], failed:Array<{where:string, reason:string}>}>}
 */
export async function syncStored(row, account, newValue) {
  const updated = []; const failed = [];
  const fail = (where, e) => failed.push({ where, reason: String(e?.reason || e?.message || e || '').slice(0, 120) });
  if (row.key.startsWith('vm:')) {
    try {
      const { loadGpuGuestSettings, resolveVmCreds, saveGpuGuestSettings } = await import('../gpu/settings.js');
      const vmId = row.key.slice(3);
      const c = resolveVmCreds(loadGpuGuestSettings(), row.vcenterId, vmId, row.family === 'windows');
      if (c && lc(c.username) === lc(account)) { saveGpuGuestSettings({ vcenters: { [row.vcenterId]: { vms: { [vmId]: { username: c.username, password: newValue } } } } }); updated.push('gpu-guest'); }
    } catch (e) { fail('gpu-guest', e); }
  } else if (row.key.startsWith('bm:')) {
    try {
      const { listBmServersRaw, saveBmServer } = await import('../bmstor/registry.js');
      const sv = listBmServersRaw().find((x) => `bm:${x.id}` === row.key);
      if (sv && lc(sv.username || 'root') === lc(account)) { const r = saveBmServer({ ...sv, password: newValue }); if (r?.ok === false) fail('bmstor', r); else updated.push('bmstor'); }
    } catch (e) { fail('bmstor', e); }
  } else if (row.key.startsWith('idrac:')) {
    try {
      const { loadRegistry, updateServer } = await import('../idrac/registry.js');
      const sv = loadRegistry().find((x) => `idrac:${x.id}` === row.key);
      if (sv && lc(sv.username) === lc(account)) { const r = updateServer(sv.id, { password: newValue }); if (r?.ok === false) fail('idrac', r); else updated.push('idrac'); }
    } catch (e) { fail('idrac', e); }
  }
  return { updated, failed };
}
