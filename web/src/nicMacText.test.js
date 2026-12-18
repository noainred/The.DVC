import { describe, it, expect } from 'vitest';
import { nicMacCell, MAC_HIDDEN_TEXT } from './nicMacText.js';
import { locRows } from './views/vcd/vmCvpLocText.js';
import { vmNicRows } from './views/vcd/objTabs.js';

// v3.65(사용자 2026-12-02 "그 세 곳도 MAC 가려줘"): 서버가 비관리자 판본에서 NIC MAC 을 지우고 macHidden 을 단다 — '가림' 과 '못 읽음(—)' 을 섞지 않는다.
describe('NIC MAC 칸', () => {
  it('값 · 가림 · 못 읽음', () => {
    expect(nicMacCell({ mac: '00:50:56:11:22:33' })).toEqual({ text: '00:50:56:11:22:33', hidden: false });
    expect(nicMacCell({ mac: null, macHidden: true })).toEqual({ text: MAC_HIDDEN_TEXT, hidden: true });
    expect(nicMacCell({ mac: '' })).toEqual({ text: '—', hidden: false });
    expect(nicMacCell(null)).toEqual({ text: '—', hidden: false });
  });
  it('VM 상세 어댑터 표가 macHidden 을 넘긴다', () => {
    const rows = vmNicRows({ vcenterId: 'vc', dev: { nics: [{ label: 'Network adapter 1', mac: null, macHidden: true }] } }, []);
    expect(nicMacCell(rows[0]).text).toBe(MAC_HIDDEN_TEXT);
  });
  it('VM 네트워크 위치 — MAC 이 없으면 행 열쇠가 겹치지 않고 MAC 칸은 (가림)', () => {
    const r = locRows({ macHidden: true, rows: [{ label: 'Network adapter 1', mac: null, verdict: 'match', locations: [] }, { label: 'Network adapter 2', mac: null, verdict: 'none', locations: [] }] });
    expect(new Set(r.map((x) => x.key)).size).toBe(2);
    expect(r[0].mac).toBe(MAC_HIDDEN_TEXT);
    expect(r[0].macHidden).toBe(true);
    const a = locRows({ rows: [{ label: 'n1', mac: '0050569a0b0c', verdict: 'match', locations: [] }] });
    expect(a[0].mac).toBe('00:50:56:9a:0b:0c');
    expect(a[0].key).toBe('0050569a0b0c');
  });
});
