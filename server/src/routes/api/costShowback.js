/**
 * routes/api/costShowback.js — 특수 기능 '비용 배분(쇼백)'(도구 키 `cost-showback`, v2.707 — C11) API.
 * 할당량 × 설정 단가(cost-rates.json). 단가가 비면 할당량만. vCenter 왕복 0.
 * 권한: 조회 tools + toolGate + vCenter 범위 · 단가 저장 admin + 전체 범위(전 법인 공통 설정) + 감사 · CSV data.csv + 감사.
 */
import { requireRole, requirePerm } from '../../auth/auth.js';
import { logAudit } from '../../audit.js';
import { store } from '../../store.js';
import { scopeSlice, memoJson, scopeKey } from './shared.js';
import { scopedVcenterIds } from '../../auth/scope.js';
import { fullScopeOnlyWith } from '../admin/shared.js';
import { capStr } from '../../util/capStr.js';
import { csvLine, CSV_BOM } from '../../util/csv.js';
import { fileStamp } from '../../util/dayKey.js';
import { analyzeCost, tagCategories, GROUP_KINDS } from '../../cost/analyze.js';
import { notReadVcentersOf, notReadPartialOf, notReadCsvLines } from '../../corelicense/analyze.js'; // v2.744(감사 VC-03): 읽지 못한 vCenter 판정 한 벌
import { loadCostSettings, saveCostSettings } from '../../cost/settings.js';

const toolsPerm = requirePerm('tools');
const csvPerm = requirePerm('data.csv');
const adminOnly = requireRole('admin');
const fleetOnly = fullScopeOnlyWith('비용 단가 저장은 전체 범위(vCenter 제한 없는) 계정만 할 수 있습니다 — 단가는 전 법인 공통 설정입니다.');
const qStr = (v, n) => (typeof v === 'string' ? capStr(v.trim(), n) : '');

function run(req, snap) {
  const scoped = scopeSlice(snap, req.user, qStr(req.query.vcenterId, 128) || undefined);
  const vcName = new Map((scoped.vcenters || []).map((v) => [v.id, v.name || v.id]));
  const by = GROUP_KINDS.includes(req.query.by) ? req.query.by : 'vcenter';
  const cs = loadCostSettings();
  const r = analyzeCost(scoped, cs, { by, category: qStr(req.query.category, 128), q: qStr(req.query.q, 128), vcName });
  // v2.744(감사 VC-03): 첫 수집 중·불통(직전 값 없음)·점검중(캐시 없음) vCenter 의 VM 은 합계에 없다 — 0 으로 섞은 부분 합을 전체라 말하지
  //   않게 그 vCenter 목록(범위 안만)과 partial 을 싣는다. 화면이 '읽지 못한 vCenter N곳 제외 — 하한' 을 말한다.
  const notReadVcenters = notReadVcentersOf(scoped);
  // 71회차(69회차 F4 반증): 단가 파일을 읽지 못했으면(unreadable) '단가 미설정' 이 아니다 — 화면이 다시 입력하라고 하지 않게 밝힌다(저장은 거절된다).
  return { ...r, categories: tagCategories(scoped.vcenters), notReadVcenters, partial: notReadPartialOf(notReadVcenters), settingsUnreadable: cs.unreadable === true, ...(cs.demo === true ? { ratesDemo: true } : {}) };   // v3.75.0 데모 단가
}

export function registerCostShowback(api) {
  api.get('/tools/cost-showback', toolsPerm, (req, res) => memoJson(req, res, 'cost-showback', (snap) => ({
    ...run(req, snap), initial: snap.initial === true, generatedAt: snap.generatedAt || null,
  }), { extraKey: `${scopeKey(req.user, store.get())}|${loadCostSettings().rev}` }));

  // v2.732(점검 2회차 B3-07): updatedBy 는 계정명이다 — 범위 계정에는 null(형제 vm-hygiene v2.721 B2-02 와 같은 규칙).
  //   저장은 어차피 전체 범위 전용이다. 전체 범위 응답은 그대로(v2.721 결정 — 전체 범위 operator 에게까지 가릴지는 정책 판단).
  api.get('/tools/cost-showback/settings', toolsPerm, (req, res) => {
    const s = loadCostSettings();
    res.json({ ok: true, settings: scopedVcenterIds(req.user, store.get()) ? { ...s, updatedBy: null } : s });
  });

  api.put('/tools/cost-showback/settings', adminOnly, fleetOnly, (req, res) => {
    try {
      const before = loadCostSettings();
      const s = saveCostSettings(req.body || {}, req.user?.username);
      logAudit({ user: req.user?.username, action: 'cost-showback.settings', target: 'cost-rates.json', detail: `rev ${before.rev} → ${s.rev}`, ip: req.ip });
      res.json({ ok: true, settings: s });
    } catch (e) {
      res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) });
    }
  });

  api.get('/tools/cost-showback.csv', csvPerm, toolsPerm, (req, res) => {
    try {
      const r = run(req, store.get());
      const n = (x) => (x == null ? '' : String(x));
      const lines = [CSV_BOM + csvLine([`그룹(${r.by})`, 'vCenter', 'VM', '켜진 VM', 'vCPU', '메모리(GB)', '스토리지(GB)', '스토리지 모름', `vCPU 비용(${r.currency})`, `메모리 비용(${r.currency})`, `스토리지 비용(${r.currency})`, `합계(${r.currency})`, '비중(%)'])];
      for (const g of r.groups) lines.push(csvLine([g.label, n(g.vcenterName), g.vms, g.on, g.vcpu, g.ramGB, g.storageGB, g.storageUnknown, n(g.cpu), n(g.ram), n(g.storage), n(g.total), n(g.share)]));
      // v2.744(감사 VC-03): 읽지 못한 vCenter 는 합계에 없다 — 파일만 받은 사람도 알 수 있게 마지막 줄에 밝힌다.
      //   v2.744(회귀 검토 GF-R2): 읽지 못한 것(합계는 하한)과 비활성(수집하지 않음)을 나눠 적고 사유는 한글 — 화면 partial 과 같은 기준.
      for (const l of notReadCsvLines(r.notReadVcenters, { what: '그 vCenter 의 VM 은 합계에 없음' })) lines.push(csvLine([l]));
      // 전체 점검 32회차 E2: 그룹 상한으로 잘렸으면 밝힌다(형제 CSV 와 같은 모양).
      if (r.groupsOmitted) { lines.push(csvLine([`(상한으로 ${r.groupsOmitted}개 그룹 생략)`])); res.setHeader('X-Omitted-Rows', String(r.groupsOmitted)); }
      logAudit({ user: req.user?.username, action: 'cost-showback.csv', target: 'cost-showback', detail: `${lines.length - 1} rows · by ${r.by}`, ip: req.ip });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="cost-showback-${fileStamp()}.csv"`);
      res.send(lines.join('\r\n'));
    } catch (e) {
      if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) });
    }
  });
}
