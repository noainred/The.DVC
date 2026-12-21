/**
 * vcenter/updateSession.js — 인벤토리 속성을 '바뀐 것만' 받는다(v2.705 — B1, WaitForUpdatesEx). **기본 꺼짐**(`VC_WAIT_UPDATES=true` 로 켠다).
 *
 * 왜: 주기 수집은 매 주기 전체 인벤토리 속성(수천 VM × 수십 경로)을 다시 받는다. vSphere PropertyCollector 의 필터 + 버전으로
 *     직전 버전 이후 바뀐 속성만 받으면 회선·vCenter 부하가 줄어든다(30초 주기에서 대부분의 VM 은 그대로다).
 *
 * 설계(정직 기록 — 실장비 vCenter 로 확인하지 못했다. 가짜 vCenter 로 enter/modify/leave·잘림·세션 만료·폴백을 확인했다):
 *  · vCenter 마다 **오래 사는 세션 하나**(주 수집 세션과 별도)를 둔다 — 주 수집은 매 주기 로그인·로그아웃하므로 필터를 들고 있을 수 없다.
 *    켜면 vCenter 마다 세션이 하나 더 열려 있다(그 대가를 문서·설정 설명이 말한다).
 *  · 전용 PropertyCollector(CreatePropertyCollector)에 필터를 만든다 — 같은 세션의 기본 수집기를 다른 코드가 쓰더라도 섞이지 않게.
 *  · WaitForUpdatesEx(maxWaitSeconds=0) — 기다리지 않는다(주기 수집 안에서 부른다). 첫 호출(버전 '')은 전체가 enter 로 온다.
 *  · 바뀐 속성 이름이 **요청한 경로와 정확히 같을 때만** 그 값을 바꾼다. 더 깊은 경로(`config.hardware.device[4000].backing` 처럼)나
 *    배열 원소 추가(op add)로 오면 그 객체를 '다시 읽음' 으로 표시하고 그 주기에 그 객체만 RetrieveProperties 로 다시 읽는다
 *    — 부분 변경을 직접 합치다 틀리면 **오류 없이 틀린 값**이 된다.
 *  · 실패(세션 만료·필터 소실·버전 오류·잘림 상한·그 밖)는 상태를 버리고 **던진다** — 호출자가 그 주기를 예전 전체 조회로 받는다.
 *    로그인 실패는 `failUntil` 동안 다시 시도하지 않는다(같은 계정으로 실패 로그인을 쌓지 않는다 — v2.541 규약).
 *  · 드리프트 방지: `VC_WAIT_UPDATES_FULL_MS`(기본 6시간)마다 상태를 버리고 처음부터 받는다. 쓰지 않은 세션은 15분 뒤 정리한다.
 */
import { parseObjectContent, xmlUnescape } from './soapParse.js';
import { config } from '../config.js';
import { credHashOf } from '../util/authGuard.js';

// 접속처 + 자격증명 지문 — 둘 중 하나가 바뀌면 세션을 버린다(옛 세션이 옛 주소·계정으로 남지 않게).
const accessKey = (vc) => `${vc?.host || ''}|${credHashOf(vc)}`;

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const IDLE_MS = 15 * 60_000;
const FAIL_BACKOFF_MS = 30 * 60_000;
// v2.720(감사 S1-02): 인증 외 실패(시한·SOAP fault·응답 형식·재조회 실패)도 연속이면 쉰다 — 예전에는 failUntil 이 로그인
//   거부에만 붙어, 지속 실패하면 30초 주기마다 새 로그인·수집기·필터·첫 전체 enter 를 다시 보내고(고RTT 에서 폴백 전체 조회의
//   데드라인까지 먹었다) 다시 실패했다. 2회 연속부터 5분 → 10분 → … 30분(상한). 수집 중단(abort)은 세지 않는다.
const SOFT_FAIL_AFTER = 2;
const SOFT_BACKOFF_BASE_MS = 5 * 60_000;
export function softBackoffMs(failCount) {
  if (!(failCount >= SOFT_FAIL_AFTER)) return 0;
  return Math.min(FAIL_BACKOFF_MS, SOFT_BACKOFF_BASE_MS * 2 ** (failCount - SOFT_FAIL_AFTER));
}

/** @type {Map<string, any>} vc.id → 세션 상태 */
const sessions = new Map();

const specKeyOf = (types, specs) => JSON.stringify([types, specs.map((s) => [s.type, s.paths])]);

/** UpdateSet XML → { version, truncated, objects:[{kind, type, ref, changes:[{name, op, val, hasVal}]}] } — 순수. 결과가 없으면 null. */
export function parseUpdateSet(xml) {
  if (typeof xml !== 'string') return null;
  const a = xml.indexOf('<returnval>');
  if (a < 0) return null;
  const b = xml.lastIndexOf('</returnval>');
  const body = b > a ? xml.slice(a + 11, b) : xml.slice(a + 11);
  const version = /^\s*<version>([^<]{0,512})<\/version>/.exec(body)?.[1] ?? null;
  const objects = [];
  let i = 0;
  for (;;) {
    const s = body.indexOf('<objectSet>', i);
    if (s < 0) break;
    const e = body.indexOf('</objectSet>', s);
    if (e < 0) break;
    const blk = body.slice(s + 11, e);
    i = e + 12;
    const kind = /<kind>([a-z]{1,16})<\/kind>/.exec(blk)?.[1] || '';
    const objM = /<obj type="([^"]{1,128})">([^<]{1,256})<\/obj>/.exec(blk);
    if (!objM) continue;
    const changes = [];
    const csRe = /<changeSet>\s*<name>([^<]{1,512})<\/name>\s*<op>([A-Za-z]{1,16})<\/op>(?:\s*<val(?:\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/val>))?\s*<\/changeSet>/g;
    let m;
    while ((m = csRe.exec(blk))) {
      const hasVal = m[0].includes('<val');
      const raw = m[3] ?? '';
      changes.push({ name: m[1], op: m[2], hasVal, val: raw.indexOf('<') === -1 ? xmlUnescape(raw) : raw });
    }
    objects.push({ kind, type: objM[1], ref: objM[2], changes });
  }
  // 잘림 표지는 objectSet 뒤에 온다(UpdateSet: version, filterSet*, truncated)
  const truncated = /<truncated>true<\/truncated>/.test(body.slice(i));
  return { version, truncated, objects };
}

/** 한 객체에 변경을 적용한다(순수 — 객체를 바꾼다). @returns {boolean} 다시 읽어야 하면 true */
export function applyChanges(obj, changes, paths) {
  let dirty = false;
  for (const c of changes) {
    if (paths.has(c.name)) {
      if (c.op === 'assign') { if (c.hasVal) obj.props[c.name] = c.val; else delete obj.props[c.name]; }
      else if (c.op === 'remove' || c.op === 'indirectRemove') delete obj.props[c.name];
      else dirty = true;            // add — 배열 원소 단위 변경은 다시 읽는다
    } else dirty = true;            // 요청 경로보다 깊은(또는 모르는) 이름 — 직접 합치지 않는다
  }
  return dirty;
}

async function destroy(st) {
  if (!st) return;
  try { if (st.collector) await st.client.callRaw(`<DestroyPropertyCollector xmlns="urn:vim25"><_this type="PropertyCollector">${esc(st.collector)}</_this></DestroyPropertyCollector>`, { ignoreExternal: true }); } catch { /* best effort */ }
  try { await st.client.logout(); } catch { /* best effort */ }
}

/**
 * 쓰지 않은 세션 정리. 89회차 F3: 정리(DestroyPropertyCollector · Logout)를 **기다리지 않는다** — sweep 은 어느 vCenter 의 수집 안에서 불리는데,
 *   예전 `await destroy(st)` 는 **다른** vCenter(점검중 · 위임 전환 · 인증 정지로 수집이 멈춘 곳 — 응답이 느리거나 없을 수 있다)의 정리 왕복
 *   (그 vCenter 의 건별 시한 × 2, 최대 20분)을 이 vCenter 의 수집 데드라인 안에서 기다렸다(느린 1곳이 다른 곳 수집을 막는다 — 운영 환경 규약).
 *   맵에서는 먼저 지우므로 같은 세션을 두 번 정리하지 않는다.
 */
async function sweep(now) {
  for (const [id, st] of sessions) {
    if (!st.busy && st.client && now - st.lastUsed > IDLE_MS) { sessions.delete(id); destroy(st).catch(() => {}); }
  }
}

/*
 * 91회차 ⓑ(89회차가 남긴 추정 — 재현): 세션을 여는 동안(로그인 · 수집기 · 뷰 · 필터 — 왕복 넷)은 ① 수집 데드라인 신호를 몰랐고(client.signal 이
 *   열린 뒤에야 붙었다 — 데드라인을 넘겨도 건별 시한까지 계속 열었다) ② 맵에 없어 다음 주기가 같은 vCenter 에 세션을 하나 더 열었다. 늦게 끝난
 *   옛 열기가 새 세션 자리를 덮어쓰고, 데드라인으로 실패한 옛 호출의 catch 가 맵의 **새** 세션을 지워 그 세션은 로그아웃 없이 vCenter 유휴 만료까지
 *   남았다(closeAllUpdateSessions 도 모른다). 이제 신호를 로그인부터 싣고, 여는 동안 맵에 '여는 중' 표지를 두며, 맵 자리가 자기 것일 때만 바꾼다.
 *   로그인 뒤 수집기 생성이 실패해도 로그아웃한다(예전에는 그 왕복이 던지면 로그인한 세션이 남았다).
 */
async function openSession(vc, types, specs, now, makeClient, signal = null) {
  const client = makeClient(vc);
  client.signal = signal;
  await client.login();
  const pc = client.sc.propertyCollector;
  let cx;
  try { cx = await client.callRaw(`<CreatePropertyCollector xmlns="urn:vim25"><_this type="PropertyCollector">${esc(pc)}</_this></CreatePropertyCollector>`); }
  catch (err) { await client.logout(); throw err; }
  const collector = /<returnval type="PropertyCollector">([^<]+)<\/returnval>/.exec(cx)?.[1];
  if (!collector) { await client.logout(); throw new Error('CreatePropertyCollector 응답을 읽지 못했습니다'); }
  const st = { client, collector: xmlUnescape(collector), version: '', objs: new Map(), specKey: specKeyOf(types, specs), credHash: accessKey(vc),
    pathsByType: new Map(specs.map((s) => [s.type, new Set(s.paths)])), createdAt: now, lastFullAt: now, lastUsed: now, busy: false, stats: {} };
  try {
    const typeXml = types.map((t) => `<type>${esc(t)}</type>`).join('');
    const vx = await client.callRaw(`<CreateContainerView xmlns="urn:vim25"><_this type="ViewManager">${esc(client.sc.viewManager)}</_this>`
      + `<container type="Folder">${esc(client.sc.rootFolder)}</container>${typeXml}<recursive>true</recursive></CreateContainerView>`);
    const view = /<returnval type="ContainerView">([^<]+)<\/returnval>/.exec(vx)?.[1];
    if (!view) throw new Error('CreateContainerView 응답을 읽지 못했습니다');
    const propSets = specs.map((s) => `<propSet><type>${esc(s.type)}</type>${s.paths.map((p) => `<pathSet>${esc(p)}</pathSet>`).join('')}</propSet>`).join('');
    const fx = await client.callRaw(`<CreateFilter xmlns="urn:vim25"><_this type="PropertyCollector">${esc(st.collector)}</_this><spec>${propSets}`
      + `<objectSet><obj type="ContainerView">${view}</obj><skip>true</skip>`
      + `<selectSet xsi:type="TraversalSpec"><name>view</name><type>ContainerView</type><path>view</path><skip>false</skip></selectSet>`
      + `</objectSet></spec><partialUpdates>false</partialUpdates></CreateFilter>`);
    if (!/<returnval type="PropertyFilter">/.test(fx)) throw new Error('CreateFilter 응답을 읽지 못했습니다');
  } catch (err) { await destroy(st); throw err; }
  return st;
}

/**
 * 인벤토리 객체를 증분으로 받는다. 반환 모양은 retrieveProperties 와 같다(`[{type, ref, props}]` — 사본).
 * 실패하면 던진다(호출자가 전체 조회로 받는다).
 */
export async function inventoryViaUpdates(vc, types, specs, { makeClient, signal = null, now = Date.now() } = {}) {
  if (typeof makeClient !== 'function') throw new Error('makeClient 가 필요합니다');   // soapClient 를 import 하지 않는다(순환 방지)
  await sweep(now);
  let st = sessions.get(vc.id);
  if (st?.failUntil && now < st.failUntil && st.credHash === accessKey(vc)) throw new Error(st.lastError || '증분 수집 세션을 잠시 쉽니다');
  if (st?.busy) throw new Error('증분 수집 세션이 사용 중입니다');
  if (st?.opening) throw new Error('증분 수집 세션을 여는 중입니다');   // 91회차 ⓑ: 앞 주기의 열기가 아직 끝나지 않았다 — 이 주기는 전체 조회
  // v2.720(S1-02): 직전 실패 기록에서 연속 실패를 이어 센다(아래에서 실패 기록을 지우기 전에 읽는다). 접속처·계정이 바뀌면 처음부터.
  const prevFailCount = st && st.credHash === accessKey(vc) ? (st.failCount || 0) : 0;
  const key = specKeyOf(types, specs);
  if (st && (!st.client || st.specKey !== key || st.credHash !== accessKey(vc) || now - st.lastFullAt > config.vcWaitUpdatesFullMs)) {
    sessions.delete(vc.id); await destroy(st); st = null;
  }
  if (!st) {
    const failCount = prevFailCount;
    const opening = { opening: true, credHash: accessKey(vc), lastUsed: now, failCount };   // 91회차 ⓑ: 여는 동안 자리를 잡는다
    sessions.set(vc.id, opening);
    try { st = await openSession(vc, types, specs, now, makeClient, signal); }
    catch (err) {
      // 수집 데드라인으로 끊긴 열기는 이 세션의 실패로 세지 않는다(아래 주 catch 와 같은 규칙). 자리가 바뀌었으면(정리 · 종료) 건드리지 않는다.
      const aborted = !!signal?.aborted;
      if (sessions.get(vc.id) === opening) {
        sessions.set(vc.id, { ...(aborted ? {} : { failUntil: now + FAIL_BACKOFF_MS }), lastError: String(err?.message || err).slice(0, 300), credHash: accessKey(vc), lastUsed: now, failCount: failCount + (aborted ? 0 : 1) });
      }
      throw err;
    }
    if (sessions.get(vc.id) !== opening) { destroy(st).catch(() => {}); throw new Error('증분 수집 세션 자리가 그 사이 바뀌었습니다'); }
    st.failCount = failCount;
    sessions.set(vc.id, st);
  }
  st.busy = true; st.lastUsed = now; st.client.signal = signal;
  const initial = st.version === '';
  let changed = 0; let pages = 0;
  try {
    const dirty = new Map();   // ref → type
    for (;;) {
      if (++pages > config.vcPropsMaxPages) throw new Error(`증분 조회 페이지가 ${config.vcPropsMaxPages}개를 넘었습니다`);
      const xml = await st.client.callRaw(`<WaitForUpdatesEx xmlns="urn:vim25"><_this type="PropertyCollector">${esc(st.collector)}</_this>`
        + `<version>${esc(st.version)}</version><options><maxWaitSeconds>0</maxWaitSeconds><maxObjectUpdates>${config.vcPropsPageSize}</maxObjectUpdates></options></WaitForUpdatesEx>`);
      const up = parseUpdateSet(xml);
      if (!up) break;                                    // 바뀐 것 없음
      if (up.version == null) throw new Error('WaitForUpdatesEx 응답에 version 이 없습니다');
      for (const o of up.objects) {
        changed += 1;
        if (o.kind === 'leave') { st.objs.delete(o.ref); dirty.delete(o.ref); continue; }
        let cur = st.objs.get(o.ref);
        if (o.kind === 'enter' || !cur) { cur = { type: o.type, ref: o.ref, props: {} }; st.objs.set(o.ref, cur); }
        const paths = st.pathsByType.get(o.type) || new Set();
        if (applyChanges(cur, o.changes, paths)) dirty.set(o.ref, o.type);
      }
      st.version = up.version;
      if (!up.truncated) break;
    }
    // 부분 변경이 온 객체는 그 객체만 다시 읽는다(타입별로 묶어서)
    const byType = new Map();
    for (const [ref, type] of dirty) { if (!byType.has(type)) byType.set(type, []); byType.get(type).push(ref); }
    let refetched = 0;
    for (const [type, refs] of byType) {
      const paths = [...(st.pathsByType.get(type) || [])];
      if (!paths.length) continue;
      const fresh = await st.client.retrieveManyObjectProps(type, refs, paths);
      const seen = new Set();
      for (const f of fresh) { seen.add(f.ref); st.objs.set(f.ref, { type: f.type, ref: f.ref, props: f.props }); refetched += 1; }
      for (const r of refs) if (!seen.has(r)) st.objs.delete(r);   // 그 사이 사라진 객체
    }
    st.stats = { at: now, mode: initial ? 'initial' : 'incremental', changed, refetched, objects: st.objs.size, pages };
    st.lastError = null; st.failCount = 0;
    // 반증 4회차(8차 보강 C2): 증분 경로는 읽지 못한 속성(missingSet)을 싣지 않는다 — 소비처가 '못 읽음' 을 '값 없음' 으로 단정하지 않게 표지(missingUnknown)를 단다
    return [...st.objs.values()].map((o) => ({ type: o.type, ref: o.ref, props: { ...o.props }, missingUnknown: true }));
  } catch (err) {
    const mine = sessions.get(vc.id) === st;   // 91회차 ⓑ: 맵 자리가 이 세션일 때만 바꾼다(다른 세션을 지우지 않는다)
    const aborted = !!signal?.aborted;   // 수집 데드라인으로 끊겼다 — 이 세션의 실패로 세지 않는다
    const failCount = (st.failCount || 0) + (aborted ? 0 : 1);
    const e = { lastError: String(err?.message || err).slice(0, 300), lastUsed: now, credHash: st.credHash, failCount };
    if (err?.authFailed) e.failUntil = now + FAIL_BACKOFF_MS;   // 세션 로그인이 거부됐으면 쉬기
    else if (!aborted && softBackoffMs(failCount)) e.failUntil = now + softBackoffMs(failCount);   // v2.720(S1-02)
    if (mine) sessions.set(vc.id, e);
    await destroy(st);
    throw err;
  } finally {
    st.busy = false; st.client.signal = null;
  }
}

/** 화면·진단용 — 비밀 없음. */
export function updateSessionStatus() {
  const out = {};
  for (const [id, st] of sessions) {
    out[id] = { active: !!st.client, version: st.client ? (st.version ? 'set' : 'none') : null, objects: st.objs?.size ?? null,
      stats: st.stats || null, lastError: st.lastError || null, failUntil: st.failUntil || null,
      // v2.720(S1-02): 연속 실패 횟수 · 다음 시도 시각(쉬는 중이 아니면 null)
      failCount: st.failCount || 0, nextTryAt: st.failUntil || null };
  }
  return { enabled: !!config.vcWaitUpdates, sessions: out };
}

/**
 * 한 vCenter 의 증분 세션을 닫는다(수집 작업자 1단계 점검 P-D2 — 그 vCenter 의 수집을 작업자에 넘긴 뒤 포탈의 세션이 남지 않게). 쓰는 중(busy)이면 두고 false —
 * 넘긴 뒤에는 포탈이 그 세션을 쓰지 않으므로 다음 확인 때 닫힌다.
 */
export async function closeUpdateSession(vcId) {
  const st = sessions.get(vcId);
  if (!st || st.busy) return false;
  sessions.delete(vcId);
  if (st.client) await destroy(st);
  return true;
}
/** 테스트·종료용(수집 작업자는 끝날 때 부른다 — collectWorker/tasks/vcenterCollect.js). */
export async function closeAllUpdateSessions() {
  const all = [...sessions.values()]; sessions.clear();
  // 한꺼번에 닫는다(서로 다른 vCenter 다) — 하나씩 닫으면 고지연 법인(왕복 800ms+) 하나가 작업자의 종료 시한(800ms)을 다 써 나머지는 닫지 못했다(재점검 동시성 추정).
  await Promise.allSettled(all.filter((st) => st.client).map((st) => destroy(st)));
}
