/**
 * 설정 › 연동 키 — 외부 포탈용 API 키 관리 라우트 (v2.562).
 *
 * ⚠⚠ **게이트는 `adminOnly + requireSettingsOwner` 다.** 이 키는 전 함대의 조회 데이터에
 * **상시** 접근 권한을 주는 자격증명이므로, 백업 아카이브·중앙 토큰 배달 경로와 같은 등급으로
 * 다룬다(`server/CLAUDE.md` — 백업 라우트 전부에 `requireSettingsOwner`, v2.210 · H3).
 * adminOnly 만 두면 소유자가 아닌 admin 이 스스로 키를 발급해 범위 경계를 우회할 수 있다.
 *
 * ⚠⚠ **평문 키는 발급 응답에만 실린다.** 목록·단건·수정 응답에는 절대 없다(`publicKey()` 가
 * `hash` 를 빼고 돌려준다). 화면이 그 사실을 먼저 말하고, 잃으면 재발급뿐이다.
 *
 * ⚠ 전부 `logAudit` 한다 — **키 값은 남기지 않고** 이름과 앞 8자 지문만(v2.419 규약).
 */

import express from 'express';
import { adminOnly, requireSettingsOwner, fullScopeOnlyWith } from './shared.js';
import { logAudit } from '../../audit.js';
import { auditChangeFields } from '../../auditChange.js';
import {
  issueApiKey, revokeApiKey, deleteApiKey, updateApiKey, listApiKeys, apiKeysLoadError, DEFAULT_RPM, KEY_PREFIX, WRITE_LIMITS,
} from '../../publicapi/keys.js';
import { GROUPS, ENDPOINTS, ACTIONS, writeOn } from '../../publicapi/allowlist.js';
import { actionDb, listPending, listLog, todayCounts, getRequest } from '../../publicapi/actionDb.js';
import { approve, reject, settleRequests } from '../../publicapi/actionRun.js';
import { ownOtpGate } from '../api/reauth.js';
import { scopedVcenterIds, inUserScope, inUserWriteScope } from '../../auth/scope.js';
import { store } from '../../store.js';
import { dayIndex, dayStartMs } from '../../util/dayKey.js';
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400

export function registerApiKeys(adminRouter) {
  // v2.611 AUTHZ2611-04: 연동 키는 전 함대 조회 자격증명이다(v2.562 '백업·토큰과 같은 등급'). 범위 제한 계정(설정 소유자여도)이
  //   `vcenters:[]`(= 전체) 키를 발급해 자기 범위를 넘는 것을 막는다 — 가장 단순한 규칙: 발급·수정·폐기·삭제는 전체 범위 계정만.
  const fleetOnly = fullScopeOnlyWith('연동 키는 전 함대를 조회하는 자격증명이라 전체 범위(vCenter 제한 없는) 계정만 발급·수정·폐기할 수 있습니다.');
  const owner = [adminOnly, fleetOnly, requireSettingsOwner];
  // 쓰기 동작을 켜거나 늘리는 저장만 본인 OTP(시안 원칙 2) — 줄이기 · 끄기 · 폐기에는 묻지 않는다. 늘어나는지는 keys.writeGrowth 하나가 판정한다.
  const otpGate = ownOtpGate('연동 키의 쓰기 동작 켜기 · 늘리기');
  /** 늘어나면 OTP 를 확인한 뒤 fn, 아니면 바로 fn. 입력 검사는 이미 끝났다(틀린 입력이 1회용 코드를 태우지 않게). */
  const withOtp = (req, res, growth, fn) => (growth.length ? otpGate(req, res, fn) : fn());
  const writeNote = (k) => (writeOn(k) ? ` · 쓰기=${k.writeActions.join('|')} · 쓰기 범위=${k.writeVcenters.length} · 쓰기 rpm=${k.writeRpm} · 출처=${k.sourceIps.join(',')} · 만료=${new Date(k.expiresAt).toISOString().slice(0, 10)}` : '');

  /**
   * 목록 + 카탈로그. 화면이 분류 라벨·설명·엔드포인트를 **서버에서 받아** 쓴다 —
   * 문구를 웹에 복제하면 분류를 늘린 날 화면만 낡는다(CLAUDE.md '코어는 하나다').
   */
  // v2.629 AUTHZ2629-08: 목록도 전체 범위만 — 키의 vcenters 에 범위 밖 vCenter id·발급자가 실린다.
  adminRouter.get('/api-keys', adminOnly, fleetOnly, (_req, res) => {
    const keys = listApiKeys();
    res.json({
      ok: true,
      keys,
      loadError: apiKeysLoadError(),   // 97회차 F1: 키 파일 읽기 오류(원본은 그대로) — 빈 목록을 '키 없음' 으로 읽지 않게
      groups: GROUPS,
      endpoints: ENDPOINTS.map((e) => ({
        path: e.path, method: e.method, group: e.group, summary: e.summary,
        fields: e.fields, requiresFullScope: !!e.requiresFullScope, scoped: !!e.scoped,
      })),
      defaults: { rpm: DEFAULT_RPM, prefix: KEY_PREFIX },
      actions: ACTIONS.map((a) => ({ key: a.key, label: a.label, desc: a.desc, method: a.method, path: a.path, mode: a.mode, fleet: !!a.fleet })),
      writeLimits: WRITE_LIMITS,
      /*
       * 화면이 '지금 무슨 상태인가' 를 세는 근거 — 겹치지 않게 나눈다(v2.553 KPI 규약).
       * ⚠ `합계 = 사용중 + 폐기 + 만료 + 분류없음` 이 성립해야 한다.
       */
      counts: (() => {
        const now = Date.now();
        let live = 0; let revoked = 0; let expired = 0; let noGroups = 0;
        for (const k of keys) {
          if (k.revokedAt) { revoked += 1; continue; }
          if (k.expiresAt != null && now > k.expiresAt) { expired += 1; continue; }
          if (!(k.groups || []).length && !writeOn(k)) { noGroups += 1; continue; }
          live += 1;
        }
        return { total: keys.length, live, revoked, expired, noGroups };
      })(),
    });
  });

  /**
   * 발급. **평문은 이 응답에만** 있다.
   * ⚠ 응답의 `plaintext` 를 로그·감사에 남기지 말 것.
   */
  adminRouter.post('/api-keys', owner, textFields('name', 'note'), (req, res) => {
    const by = req.user?.username || '';
    const plan = issueApiKey(req.body || {}, by, { dryRun: true });
    // 97회차 F1: 키 파일 읽기 오류면 409(settings-unreadable — 원본을 덮지 않으려고 거절)
    if (!plan.ok) return res.status(plan.status || 400).json({ ok: false, reason: plan.issues[0] || '발급할 수 없습니다.', issues: plan.issues, ...(plan.code ? { code: plan.code } : {}) });
    return withOtp(req, res, plan.growth, () => {
      const { key, plaintext, issues, status, code } = issueApiKey(req.body || {}, by);
      if (!key) return res.status(status || 400).json({ ok: false, reason: issues[0] || '발급할 수 없습니다.', issues, ...(code ? { code } : {}) });
      logAudit({
        user: req.user?.username || 'unknown',
        action: 'apikey.issue',
        target: key.name,
        // ⚠ 지문만 — 평문을 남기면 발급의 의미가 없다.
        detail: `${key.fp} · groups=${key.groups.join('|') || '(없음)'} · vcenters=${key.vcenters.length || '전체'} · rpm=${key.rpm}${writeNote(key)}`,
      });
      return res.json({
        ok: true, key, plaintext, issues,
        warning: '이 값은 지금 한 번만 보입니다 — 서버는 해시만 보관합니다. 잃으면 재발급해야 합니다.',
      });
    });
  });

  /** 수정 — 허용 분류·범위·만료·상한만. 키 값은 바뀌지 않는다. */
  adminRouter.patch('/api-keys/:id', owner, (req, res) => {
    const fail = (r) => res.status(r.status || 400).json({ ok: false, reason: r.reason, issues: r.issues || [], ...(r.code ? { code: r.code } : {}) });
    const plan = updateApiKey(req.params.id, req.body || {}, { dryRun: true });
    if (!plan.ok) return fail(plan);
    return withOtp(req, res, plan.growth, () => {
      const r = updateApiKey(req.params.id, req.body || {});
      if (!r.ok) return fail(r);
      logAudit({
        user: req.user?.username || 'unknown', action: 'apikey.update', target: r.key.name,
        detail: `${r.key.fp} · groups=${r.key.groups.join('|') || '(없음)'} · vcenters=${r.key.vcenters.length || '전체'}${writeNote(r.key) || (writeOn(plan.key) ? ' · 쓰기 끔' : '')}${plan.growth.length ? ` · 늘림(OTP 확인): ${plan.growth.join(' · ')}` : ''}`,
      });
      return res.json({ ok: true, key: r.key, issues: r.issues || [] });
    });
  });

  /** 폐기 — 행은 남기고 `revokedAt` 을 찍는다(감사 흔적). 같은 값은 다시 살아나지 않는다. */
  adminRouter.post('/api-keys/:id/revoke', owner, (req, res) => {
    const r = revokeApiKey(req.params.id, req.user?.username || '');
    if (!r.ok) return res.status(r.status || 400).json({ ok: false, reason: r.reason, ...(r.code ? { code: r.code } : {}) });
    logAudit({ user: req.user?.username || 'unknown', action: 'apikey.revoke', target: r.key.name, detail: r.key.fp });
    res.json({ ok: true, key: r.key });
  });

  /** 완전 삭제 — 폐기된 것만(산 키를 실수로 지우지 못하게). */
  adminRouter.delete('/api-keys/:id', owner, (req, res) => {
    const before = listApiKeys().find((k) => k.id === req.params.id);
    const r = deleteApiKey(req.params.id);
    if (!r.ok) return res.status(r.status || 400).json({ ok: false, reason: r.reason, ...(r.code ? { code: r.code } : {}) });
    logAudit({ user: req.user?.username || 'unknown', action: 'apikey.delete', target: before?.name || req.params.id, detail: before?.fp || '' });
    res.json({ ok: true });
  });

  /* ── 승인 대기 · 쓰기 기록(시안 ③) ─────────────────────────────────────────
   * 소유자 등급이 아니다: 승인은 그 vCenter 가 쓰기 범위에 있는 admin 이 한다(백업 · 복제 '지금 실행' 의 게이트와 같다). 조회 밖 404 → 쓰기 밖 403. */
  const unavailable = (res, e) => res.status(e?.status === 503 ? 503 : 500).json({ ok: false, reason: e?.status === 503 ? e.message : '쓰기 요청을 읽는 중 오류가 났습니다.', ...(e?.code ? { code: e.code } : {}) });

  adminRouter.get('/api-keys/requests', adminOnly, async (req, res) => {
    try {
      await settleRequests();
      const db = await actionDb();
      const snap = store.get();
      const vcenters = scopedVcenterIds(req.user, snap);   // null = 전체
      const now = Date.now();
      const seen = (vc) => !vcenters || vcenters.has(String(vc));
      const pending = listPending(db).filter((r) => seen(r.vcenter_id)).map((r) => ({
        id: r.id, at: r.created_at, expiresAt: r.expires_at, keyName: r.key_name, fp: r.fp, ip: r.ip, action: r.action, vcenterId: r.vcenter_id, vmName: r.vm_name, jobName: r.job_name,
        precheck: r.precheck?.items || [], blocked: !!r.precheck?.block, precheckAt: r.precheck_at, changed: r.changed, canDecide: inUserWriteScope(req.user, snap, r.vcenter_id),
      }));
      const log = listLog(db, { vcenters }).map((l) => ({
        id: l.id, at: l.at, keyName: l.key_name, fp: l.fp, ip: l.ip, action: l.action, vcenterId: l.vcenter_id, target: l.target, status: l.status, outcome: l.outcome, code: l.code, note: l.n > 1 ? `1분 안의 같은 거절 ${l.n}건을 합침` : l.note,
        ...(l.req_id && l.req_state ? { request: { state: l.req_state, decidedAt: l.decided_at, decidedBy: l.decided_by, finishedAt: l.finished_at, detail: l.req_detail, unknown: !!l.req_unknown } } : {}),
      }));
      const keys = vcenters ? null : listApiKeys();
      res.json({ ok: true, now, actions: ACTIONS.map(({ key, label }) => ({ key, label })), pending, log, today: todayCounts(db, dayStartMs(dayIndex(now)), { vcenters }), keys: keys && { total: keys.length, writeOn: keys.filter((k) => writeOn(k) && !k.revokedAt && !(k.expiresAt != null && now > k.expiresAt)).length } });
    } catch (e) { unavailable(res, e); }
  });

  /** 요청을 찾고 범위를 판정한다 — 막히면 응답을 보내고 null. */
  async function requestFor(req, res) {
    const r = getRequest(await actionDb(), req.params.id);
    const snap = store.get();
    if (!r || !inUserScope(req.user, snap, r.vcenter_id)) { res.status(404).json({ ok: false, reason: '요청을 찾을 수 없습니다.' }); return null; }
    if (!inUserWriteScope(req.user, snap, r.vcenter_id)) { res.status(403).json({ ok: false, reason: '조회 전용 범위 — 이 vCenter 의 요청은 승인하거나 거절할 수 없습니다.' }); return null; }
    return r;
  }
  const auditDecision = (req, r, what, detail, to) => logAudit({ user: req.user?.username || 'unknown', action: `apikey.request.${what}`, target: `${r.vcenter_id}/${r.vm_name}`, detail: `${ACTIONS.find((a) => a.key === r.action)?.label || r.action} · 요청 ${r.id} · 키 ${r.key_name} ${r.fp}${detail ? ` · ${detail}` : ''}`, ...auditChangeFields({ state: r.state }, { state: to || r.state }) });

  adminRouter.post('/api-keys/requests/:id/approve', adminOnly, async (req, res) => {
    try {
      const r = await requestFor(req, res); if (!r) return;
      const out = await approve(r.id, { by: req.user?.username || '', seenAt: req.body?.precheckAt, ip: req.ip || '' });
      auditDecision(req, r, 'approve', out.status === 200 ? (out.body.reason || '실행을 보냄') : `실행하지 않음 — ${out.body.reason}`, out.status === 200 && out.body.state);
      res.status(out.status).json(out.body);
    } catch (e) { unavailable(res, e); }
  });
  adminRouter.post('/api-keys/requests/:id/reject', adminOnly, async (req, res) => {
    try {
      const r = await requestFor(req, res); if (!r) return;
      const out = await reject(r.id, { by: req.user?.username || '' });
      if (out.status === 200) auditDecision(req, r, 'reject', '', 'rejected');
      res.status(out.status).json(out.body);
    } catch (e) { unavailable(res, e); }
  });
}

export default registerApiKeys;
