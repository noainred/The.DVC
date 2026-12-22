/** 서버 상세 창의 iDRAC 접속 주소 — 제목 배지 · 표 칸 · 표 아래 까닭 한 줄. 링크를 만들지 못하는 주소면 '링크 없음' 과 까닭을 말한다(판정은 idracHostView 하나). 70회차 R70W-9: 창 안의 즉석 함수라 그려 보는 시험이 없었다. */
import { idracHostView } from './idracHostView.js';

const MONO = { fontFamily: 'ui-monospace, monospace' };

export function IdracAddrBadge({ host }) {
  const { text: h, web, note } = idracHostView(host);
  if (!h) return null;
  if (!web) return <span className="badge amber" style={{ fontSize: 12, ...MONO, whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'anywhere' }} title={note || undefined}>iDRAC 주소: {h}{note ? ' — 링크 없음' : ''}</span>;
  return (
    <a className="badge blue" href={web} target="_blank" rel="noreferrer"
      style={{ fontSize: 12, ...MONO, textDecoration: 'none' }}
      title="iDRAC 웹 화면을 새 탭으로 엽니다 (자체서명 인증서 경고가 나올 수 있음)">
      🔗 iDRAC 접속: {h}
    </a>
  );
}

export function IdracAddrCell({ host }) {
  const { text: h, web, note } = idracHostView(host);
  if (!h) return '—';
  if (!web) return <span title={note || undefined}><span style={{ ...MONO, overflowWrap: 'anywhere' }}>{h}</span>{note && <span className="muted"> (링크 없음)</span>}</span>;
  return <a href={web} target="_blank" rel="noreferrer" style={MONO} title="iDRAC 웹 화면 새 탭">{h}</a>;
}

/** 까닭은 표 아래 한 줄로 — 칸 안에 넣으면 그 줄 전체가 높아져 다른 칸이 비어 보인다(69회차 화면 확인). */
export function IdracAddrNote({ host }) {
  const { note } = idracHostView(host);
  return note ? <div className="muted" style={{ fontSize: 12, whiteSpace: 'normal', margin: '-6px 0 14px' }}>iDRAC 접속(IP): {note}</div> : null;
}
