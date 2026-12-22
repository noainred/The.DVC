// 랙 실장도 — 2026-12-22 70회차 W 축의 화면 쪽 회귀. R70W-1(넣지 않은 되살리기를 '되살렸습니다' 라고 말함) · R70W-9(되살리기 단추 · 거부 행 · 확인 물음 · 실패 문구 · 서버 상세 창의 '링크 없음' 을 빼도 시험이 통과했다).
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { edgeSyncText, edgeRemoveAsk, restoreHeldFlow, restoredText } from './bmOnboardText.js';
import { EdgeReceived, HeldList } from './BmOnboardPanel.jsx';
import { IdracAddrBadge, IdracAddrCell, IdracAddrNote } from '../idrac/IdracAddr.jsx';

const plain = (el) => renderToStaticMarkup(el).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
/** 함수 컴포넌트가 돌려준 트리에서 단추를 모은다(훅 없는 조각만). */
const buttons = (n, out = []) => { if (Array.isArray(n)) n.forEach((x) => buttons(x, out)); else if (n && typeof n === 'object') { if (n.type === 'button') out.push(n); buttons(n.props?.children, out); } return out; };

describe('보관 목록 · 되살리기', () => {
  const held = [{ name: 's1', agent: 'edge-a', at: Date.now(), os: true, idrac: true, onRow: true }, { name: 's2', agent: 'edge-a', at: Date.now(), os: false, idrac: true, onRow: false }];
  it('배포에서 뺀 서버에만 단추가 있고, 누르면 그 이름으로 부른다', () => {
    const onRestore = vi.fn(); const b = buttons(HeldList({ held, agents: [], onRestore }));
    expect(b).toHaveLength(1); b[0].props.onClick(); expect(onRestore).toHaveBeenCalledWith('s2'); expect(b[0].props.children).toBe('중앙으로 되살리기');
    const t = plain(<HeldList held={held} agents={[]} onRestore={onRestore} />); expect(t).toMatch(/s1\|edge-a\|iDRAC \+ OS\|/); expect(t).toMatch(/s2\|edge-a\|iDRAC\|/); expect(t).toMatch(/보관 중 2대/);
    expect(renderToStaticMarkup(<HeldList held={[]} />)).toBe('');
  });
  it('묻고 나서만 부르고, 실패를 되살렸다고 말하지 않는다', async () => {
    const post = vi.fn(async () => ({ ok: true, os: 1, idrac: 1 }));
    expect(await restoreHeldFlow('s2', { ask: () => false, post })).toBeNull(); expect(post).not.toHaveBeenCalled();
    let q = ''; expect(await restoreHeldFlow('s2', { ask: (x) => { q = x; return true; }, post })).toBe('되살렸습니다 — s2'); expect(q).toMatch(/s2 의 중앙 등록을 되살립니다.*두 곳이 같은 서버를 엽니다/); expect(post).toHaveBeenCalledWith('s2');
    const yes = { ask: () => true };
    expect(await restoreHeldFlow('s2', { ...yes, post: async () => ({ ok: false, reason: '디스크' }) })).toBe('되살리지 못했습니다(s2) — 디스크');
    expect(await restoreHeldFlow('s2', { ...yes, post: async () => ({ ok: false }) })).toBe('되살리지 못했습니다(s2) — 까닭을 받지 못했습니다');
    expect(await restoreHeldFlow('s2', { ...yes, post: async () => { throw Object.assign(new Error('409'), { body: { reason: '배포에서 먼저 빼 주세요' } }); } })).toBe('되살리지 못했습니다(s2) — 배포에서 먼저 빼 주세요');
  });
  it('하나도 넣지 않았으면 되살렸다고 하지 않는다 · 일부면 수를 말한다', () => {
    expect(restoredText('s1', { ok: true, os: 0, idrac: 0, skipped: 2 })).toMatch(/^넣지 않았습니다 — s1 은\(는\) 이미 중앙에 등록되어 있습니다/);
    expect(restoredText('s1', { ok: true, os: 1, idrac: 0, skipped: 1 })).toBe('되살렸습니다 — s1(이미 중앙에 등록된 1건은 넣지 않았습니다)');
  });
  it('배포에서 뺄 때 — 보관 중인 서버면 그 등록이 어떻게 되는지도 묻는 말에 있다', () => {
    expect(edgeRemoveAsk('edge-a', 'S1', held)).toMatch(/보관 중인 중앙 등록은 엣지가 반영한 뒤 되살립니다/); expect(edgeRemoveAsk('edge-a', 's9', held)).not.toMatch(/보관/); expect(edgeRemoveAsk('edge-a', 's9')).toMatch(/^edge-a 배포 목록에서 서버를 뺍니다\(s9\) — /);
  });
  it('대기가 풀리지 않을 때 볼 곳을 말한다(중앙은 엣지의 실패를 모른다)', () => {
    expect(edgeSyncText({ pulledAt: 1, inSync: false }, 2)).toMatchObject({ tone: 'warn' }); expect(edgeSyncText({ pulledAt: 1, inSync: false }, 2).text).toMatch(/엣지 포탈의 이 화면/);
  });
});

describe('엣지 포탈 — 거부한 행', () => {
  it('어느 행을 왜 거부했는지 그린다 · 못 읽음은 붉게', () => {
    const t = plain(<EdgeReceived r={{ at: Date.now() - 60e3, applied: 1, rejected: 1, removed: 0, rejects: [{ name: 's2', corp: 'vcE', reason: '이 엣지에 이미 있는 등록입니다' }] }} />);
    expect(t).toMatch(/s2\|vcE\|이 엣지에 이미 있는 등록입니다/); expect(t).toMatch(/1분 전/);
    expect(renderToStaticMarkup(<EdgeReceived r={{ unread: true }} />)).toMatch(/var\(--(red|bad)[^)]*\)[^>]*>받은 결과/);
  });
});

describe('서버 상세 창 — iDRAC 접속 주소', () => {
  it('링크를 만들 수 있으면 링크, 없으면 ‘링크 없음’ 과 까닭', () => {
    for (const C of [IdracAddrBadge, IdracAddrCell]) expect(renderToStaticMarkup(<C host="https://10.0.0.5" />)).toMatch(/href="https:\/\/10\.0\.0\.5\/?"/);
    expect(renderToStaticMarkup(<IdracAddrNote host="https://10.0.0.5" />)).toBe('');
    const odd = 'https://010.0.0.5';
    expect(plain(<IdracAddrBadge host={odd} />)).toMatch(/ — 링크 없음/); expect(plain(<IdracAddrCell host={odd} />)).toMatch(/\(링크 없음\)/); expect(plain(<IdracAddrNote host={odd} />)).toMatch(/iDRAC 접속\(IP\): .{8,}/);
    for (const C of [IdracAddrBadge, IdracAddrCell]) expect(renderToStaticMarkup(<C host={odd} />)).not.toMatch(/href=/);
    const long = `https://${'a'.repeat(60)}.${'b'.repeat(300)}`; for (const C of [IdracAddrBadge, IdracAddrCell]) expect(renderToStaticMarkup(<C host={long} />), '자른 주소로 링크를 만들지 않는다').not.toMatch(/href=/);
    expect(plain(<IdracAddrCell host={long} />).length).toBeLessThan(340); expect(plain(<IdracAddrNote host={long} />)).toMatch(/너무 길어/); expect(renderToStaticMarkup(<IdracAddrCell host={`https://${'a'.repeat(60)}.${'b'.repeat(60)}`} />)).toMatch(/href=/);
    expect(renderToStaticMarkup(<IdracAddrBadge host="" />)).toBe(''); expect(plain(<IdracAddrCell host="" />)).toBe('—');
  });
});
