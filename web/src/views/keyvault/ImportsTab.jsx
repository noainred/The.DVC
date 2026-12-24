/**
 * keyvault/ImportsTab.jsx — 키볼트 › 가져오기 이력(시안 ② ‘나머지 탭’: 언제 · 누가 · 파일 이름 · 구분별 넣은 건수 · 건너뛴 건수, 값은 남기지 않음). 가져오기 자체는 ImportPage.jsx.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { canCsv, fetchJson } from '../../api.js';
import { ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import { dateTime } from '../sshAccessText.js';
import { Warn } from './kvParts.jsx';
import { num } from './kvText.js';
import { IMPORT_HREF, heldText, kindsText } from './importView.js';
import './kv-kinds.css';

const added = (r, k) => (r.kinds || []).reduce((a, x) => a + (x[k] || 0), 0);

export default function ImportsTab({ kv }) {
  const [st, setSt] = useState({ resp: null, err: null }); const gen = useRef(0);
  const load = useCallback(async () => { const g = ++gen.current; try { const r = await fetchJson('/settings/key-vault/import', {}, undefined, { timeoutMs: 60_000 }); if (g === gen.current) setSt({ resp: r, err: null }); } catch (e) { if (g === gen.current) setSt((p) => ({ resp: p.resp, err: e })); } }, []);
  useEffect(() => { load(); return () => { gen.current += 1; }; }, [load, kv.rev]);
  const { noteJob } = kv; useEffect(() => { if (st.resp) noteJob(st.resp.job || null); }, [st.resp, noteJob]);   // 같은 응답에 접속 시험의 상태도 있다 — 끝났으면 키볼트의 숫자를 다시 읽는다
  const r = st.resp; const xs = r?.history || [];
  return (
    <section className="kv-k-sec">
      <h4>가져오기 이력</h4>
      <p className="ssa-note">가져올 때마다 한 줄씩 남습니다 — 값(비밀번호 · 키 · 토큰)과 대상 이름은 남기지 않습니다. {canCsv() && <a href={IMPORT_HREF}>가져오기(CSV · Excel) 열기</a>}</p>
      {st.err && <ErrorBox error={st.err} />}
      {r?.historyUnreadable && <Warn>키볼트 저장소를 읽지 못해 이력을 보이지 못합니다 — 가져온 적이 없다는 뜻이 아닙니다.</Warn>}
      {!r && !st.err && <p className="ssa-note">읽는 중…</p>}
      {r && !r.historyUnreadable && !xs.length && <p className="ssa-note">아직 가져온 적이 없습니다.</p>}
      {xs.length > 0 && (
        <div className="kv-k-tw">
          <STable minWidth={860} className="kv-k-table">
            <thead><tr><th>언제</th><th>누가</th><th>파일 이름</th><th>넣은 건수</th><th>건너뛴 건수</th><th>그대로</th></tr></thead>
            <tbody>{xs.map((x) => <tr key={x.id}><td className="kv-k-nowrap" data-sort={x.at}>{dateTime(x.at)}</td><td>{x.by || '—'}</td><td>{x.file || '—'}</td><td data-sort={added(x, 'added')}><b>{num(added(x, 'added'))}</b>{heldText(x) && <span className="ssa-sub"> ({heldText(x)})</span>}<span className="ssa-sub kv-k-under">{kindsText(x.kinds, 'added')}</span></td><td data-sort={added(x, 'skipped')}><b>{num(added(x, 'skipped'))}</b><span className="ssa-sub kv-k-under">{kindsText(x.kinds, 'skipped')}</span></td><td>{num(added(x, 'same'))}</td></tr>)}</tbody>
          </STable>
        </div>)}
      {r?.historyMore && xs.length > 0 && <p className="ssa-note">최근 {num(xs.length)}건만 보입니다 — 그 앞의 이력도 있습니다.</p>}
    </section>
  );
}
