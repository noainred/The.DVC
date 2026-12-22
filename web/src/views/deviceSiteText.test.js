import { describe, it, expect } from 'vitest';
import { dirtyEntries, deviceSiteRows, deviceSiteSaveText, saveDeviceSiteAfter, sitesByCorp, sitesOfCorp } from './deviceSiteText.js';

describe('장비 → 데이터센터 연결 판정(결정 D4 2단계)', () => {
  const data = { devices: [
    { kind: 'storage', id: 'a', key: 'storage:a', name: 'isi-kr', host: '10.0.0.1', corp: 'KR' },
    { kind: 'pdu', id: 'b', key: 'pdu:b', name: 'pdu-pl', host: '10.1.0.1', corp: 'pl' },
    { kind: 'sanswitch', id: 'c', key: 'sanswitch:c', name: 'san-x', host: '', corp: '' },
  ] };
  it('sitesOfCorp — 대소문자 무시 · 법인 없으면 없음', () => {
    const sites = [{ id: 's1', corpId: 'kr' }, { id: 's2', corpId: 'PL' }];
    expect(sitesOfCorp(sites, 'KR').map((x) => x.id)).toEqual(['s1']);
    expect(sitesOfCorp(sites, '')).toEqual([]);
    expect(sitesOfCorp(null, 'kr')).toEqual([]);
  });
  it('deviceSiteRows — 종류 · 법인(미지정 포함) · 찾기', () => {
    expect(deviceSiteRows(data).length).toBe(3);
    expect(deviceSiteRows(data, { kind: 'pdu' }).map((r) => r.id)).toEqual(['b']);
    expect(deviceSiteRows(data, { corp: 'kr' }).map((r) => r.id)).toEqual(['a']);
    expect(deviceSiteRows(data, { corp: '' }).map((r) => r.id)).toEqual(['c']);
    expect(deviceSiteRows(data, { q: '10.1' }).map((r) => r.id)).toEqual(['b']);
    expect(deviceSiteRows(data)[0].kindLabel).toBe('스토리지');
    expect(deviceSiteRows(null)).toEqual([]);
  });
  it('deviceSiteSaveText — 건너뛴 것 · 정리한 것을 밝힌다', () => {
    expect(deviceSiteSaveText({ ok: true, changed: 2, corpMismatch: 1, pruned: 3 })).toBe('2건 저장했습니다 · 건너뜀 — 다른 법인의 데이터센터 1 · 지워진 장비의 옛 연결 3건 정리.');
    expect(deviceSiteSaveText({ ok: false, reason: '원장 없음' })).toBe('저장하지 못했습니다: 원장 없음');
    expect(deviceSiteSaveText({ ok: true, changed: 0 })).toBe('0건 저장했습니다.');
  });
  it('dirtyEntries — 풀린 연결을 (미지정)으로 고르면 저장 대상(지우기)', () => {
    const d = { siteAssign: { 'storage:a': 's1' }, stale: { 'pdu:b': 's9' } };
    expect(dirtyEntries({ 'storage:a': 's1' }, d)).toEqual([]);
    expect(dirtyEntries({ 'storage:a': 's2' }, d)).toEqual([['storage:a', 's2']]);
    expect(dirtyEntries({ 'pdu:b': '' }, d)).toEqual([['pdu:b', '']]);
    expect(dirtyEntries({ 'pdu:c': '' }, d)).toEqual([]);
  });
  it('sitesByCorp — 법인별(대소문자 무시)', () => {
    const m = sitesByCorp([{ id: 's1', corpId: 'KR' }, { id: 's2', corpId: 'kr' }, { id: 's3', corpId: '' }]);
    expect(m.get('kr').map((x) => x.id)).toEqual(['s1', 's2']);
    expect(m.size).toBe(1);
  });
});

describe('발견 D5 — 등록 폼의 데이터센터 저장(saveDeviceSiteAfter)', () => {
  it('고르지 않았으면(null) 부르지 않고, id 가 없으면 부르지 않는다', async () => {
    let n = 0; const put = async () => { n += 1; return { ok: true }; };
    expect(await saveDeviceSiteAfter(put, 'storage', 'st-1', null)).toBe('');
    expect(await saveDeviceSiteAfter(put, 'storage', '', 's1')).toBe('');
    expect(n).toBe(0);
  });
  it('같은 서버 경로로 한 건만 보내고, 잘 되면 말하지 않는다 · 미지정(빈 값)도 보낸다', async () => {
    const calls = []; const put = async (url, body) => { calls.push([url, body]); return { ok: true, changed: 1 }; };
    expect(await saveDeviceSiteAfter(put, 'pdu', 'p-1', 'site-a')).toBe('');
    expect(await saveDeviceSiteAfter(put, 'pdu', 'p-1', '')).toBe('');
    expect(calls).toEqual([
      ['/admin/datacenters/device-site-assign', { entries: [{ kind: 'pdu', id: 'p-1', siteId: 'site-a' }] }],
      ['/admin/datacenters/device-site-assign', { entries: [{ kind: 'pdu', id: 'p-1', siteId: '' }] }],
    ]);
  });
  it('건너뜀 · 실패는 장비 저장은 끝났다는 말과 함께 숨기지 않는다', async () => {
    expect(await saveDeviceSiteAfter(async () => ({ ok: true, changed: 0, corpMismatch: 1 }), 'sanswitch', 's-1', 'x')).toMatch(/장비는 저장했습니다.*다른 법인의 데이터센터 1/);
    expect(await saveDeviceSiteAfter(async () => { throw new Error('HTTP 503'); }, 'sanswitch', 's-1', 'x')).toMatch(/저장하지 못했습니다: HTTP 503/);
  });
});
