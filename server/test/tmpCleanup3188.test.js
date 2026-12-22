/**
 * v3.18.8 — 시험 임시 폴더 누수 재발 방지(소스 스윕 · 목록 고정).
 *
 * 서버 시험 다수가 `fs.mkdtempSync(path.join(os.tmpdir(), …))` 로 만든 폴더를 지우지 않아 전량 실행마다 /tmp 에 쌓였다
 * (컨테이너 실측 12.4GB · 25,171개 — 디스크 여유가 5% 아래로 내려가 focusmon 기록기 시험이 실패한 원인). 이 회차에 고친 561개 파일이
 * 그중 9.9GB · 17,632개의 출처였다(접두 기준 실측). 고친 파일은 아래 FIXED 에 고정한다. 전 파일 강제는 하지 않는다(아직 고치지 않은 파일이 남아 있다 — 다음 점검 후보).
 *
 * 고정하는 것:
 *  ① FIXED 의 파일이 mkdtempSync 를 쓰면 같은 파일(주석 제외)에 rmSync( 가 있다.
 *  ② 공용 꼴(TMP_DIRS · rmTmpDirs)을 쓰는 파일은 정리 훅이 after 에 실제로 걸려 있다.
 *  ③ 시험 등록 뒤에 최상위 await 가 있는 파일은 정리 훅 등록이 그 await 보다 뒤다 — node 22 는 최상위 await 동안 앞 시험이
 *     끝나면 루트 after 를 먼저 돌려 뒤 시험이 쓸 폴더를 지운다(audit2590 이 그렇게 깨졌다 — 실측).
 *     판정은 0열에서 시작하는 줄 기준(최상위 문장)이고, 문자열·템플릿 안은 먼저 지운다 — 자식 스크립트 문자열의 0열 await 를
 *     최상위로 오판하지 않게(veeam2762b 실측). 템플릿 안에 템플릿이 겹치면 판정이 어긋날 수 있다(그때는 이 시험이 시끄럽게 깨진다).
 *  ⑤ 전 파일: 정리 훅(after · t.after) 안의 폴더 지우기는 try 로 감싼다(던지는 정리 0) — 공용 꼴을 쓰지 않는 파일까지(v3.120).
 *  ⑥ 전 파일: 임시 폴더(mkdtemp 로 만든 것)를 지우는 자리는 본문 · finally · 도우미 어디서든 try 로 감싼다 — 되돌리기 · 초기화 · '없을 때' 시험은 맨 채 둔다(2026-12-22).
 *  ③ 은 2026-12-22 부터 전 파일 · 모든 루트 after 훅 · 함수 밖 await 전부(0열이 아니어도)를 본다(FIXED 의 공용 꼴 · 0열 줄만 보던 것 — 같은 꼴 30개 파일 + 폴더를 지우지 않는 훅 6곳이 남아 있었다).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// 이 회차에 고친 파일(목록 고정 — 파일을 지우거나 이름을 바꾸면 여기서도 고칠 것).
const FIXED = `
activityLog2516.test.js adRoleMatch.test.js arch2580.test.js arch2581.test.js arch2582.test.js atRest2538.test.js audit2478.test.js
audit2479.test.js audit2480.test.js audit2503.test.js audit2506.test.js audit2586.test.js audit2590.test.js audit2591.test.js
audit2593.test.js audit2594.test.js audit2595.test.js audit2596.test.js audit2597.test.js audit2598c.test.js audit2598e.test.js
audit2598f.test.js audit2599a.test.js audit2599b.test.js audit2599c.test.js audit2599d.test.js audit2599e.test.js audit2599f.test.js
audit2600a.test.js audit2600b.test.js audit2600c.test.js audit2600e.test.js audit2601a.test.js audit2601b.test.js audit2601c.test.js
audit2601d.test.js audit2601e.test.js audit2601f.test.js audit2602a.test.js audit2602d.test.js audit2602e.test.js audit2602f.test.js
audit2603a.test.js audit2603b.test.js audit2603c.test.js audit2603d.test.js audit2603e.test.js audit2603f.test.js audit2604a.test.js
audit2604b.test.js audit2604c.test.js audit2604d.test.js audit2604e.test.js audit2604f.test.js audit2605a.test.js audit2605b.test.js
audit2605c.test.js audit2605d.test.js audit2605e.test.js audit2605f.test.js audit2606a.test.js audit2606b.test.js audit2606c.test.js
audit2606d.test.js audit2606f.test.js audit2606g.test.js audit2607a.test.js audit2607b.test.js audit2607c.test.js audit2607d.test.js
audit2607e.test.js audit2607g.test.js audit2607h.test.js audit2611b.test.js audit2611c.test.js audit2611e.test.js audit2612b.test.js
audit2612d.test.js audit2613a.test.js audit2613e.test.js audit2613h.test.js audit2618.test.js audit2620a.test.js audit2620b.test.js
audit2620c.test.js audit2621a.test.js audit2621b.test.js audit2621d.test.js audit2622b.test.js audit2622c.test.js audit2622d.test.js
audit2629c.test.js audit2629d.test.js audit2630b.test.js audit2630c.test.js audit2630d.test.js audit2630lead.test.js audit2631a.test.js
audit2631b.test.js audit2631c.test.js audit2632d.test.js audit2632e.test.js audit2633.test.js audit2680e.test.js audit2680f.test.js
audit2681a.test.js audit2681c.test.js audit2681e.test.js audit2682a.test.js audit2682c.test.js audit2682d.test.js audit2719a1.test.js
audit2719a2.test.js audit2719b.test.js audit2719c.test.js audit2719e.test.js audit2720g2.test.js audit2720g3.test.js audit2720g4.test.js
audit2721b.test.js audit2721e.test.js audit2727b.test.js audit2731g2a.test.js audit2731g3b_cpuspan.test.js audit2731g3b_health.test.js
audit2731g4a_changeContract.test.js audit2731g4a_remoteClose.test.js audit2731g4b.test.js audit2731g5b.test.js audit2731g5b_san.test.js
audit2732a.test.js audit2732c_routes.test.js audit2732f_bmspan.test.js audit2732g_sanPortsMask.test.js audit2732h.test.js
audit2732i1_writeFirst.test.js audit2732lead.test.js audit2733b_scanHold.test.js audit2733d.test.js audit2733e_growthSpan.test.js
audit2733h_hangsDelete.test.js audit2733h_writeFirst.test.js audit2733j_ipamSubnets.test.js audit2733j_scanInfo.test.js
audit2733j_vmperfMeta.test.js audit2740b.test.js audit2740c.test.js audit2741b.test.js audit2742c.test.js audit2742g.test.js
audit2742j.test.js audit2742m.test.js audit2743a.test.js audit2743d.test.js audit2743e.test.js audit2743lead.test.js audit2744a.test.js
audit2744d.test.js audit2744e.test.js audit2744fd.test.js audit2744flead.test.js audit2744g.test.js audit2744ra.test.js audit2744rd.test.js
audit2744rf.test.js audit2744ve.test.js audit2760b.test.js audit2762c.test.js audit2766a.test.js audit2767a.test.js audit2768a.test.js
audit2768b.test.js audit2768c.test.js audit2769c.test.js audit2770a.test.js audit2770b.test.js audit2771a.test.js audit2771b.test.js
audit2771c.test.js audit2771e.test.js audit2771f.test.js audit2781c.test.js audit2782b.test.js audit2782c.test.js audit2782d.test.js
audit2782e.test.js audit2783b.test.js audit2783e.test.js audit2783f.test.js audit2785a.test.js audit2785b.test.js audit2785c.test.js
audit2785e.test.js auditMiscall2569.test.js authStop2590.test.js authStop2591.test.js authzGates2536.test.js backupMarks2784.test.js
backupMenu2779.test.js backupOpts2780.test.js backupPriority2787.test.js bareosAutoSetup2841.test.js bareosBugs2847b.test.js
bareosCancel2867.test.js bareosFix2822.test.js bareosFullAudit1.test.js bareosGroups2830.test.js bareosHealth2892.test.js
bareosInstall2844.test.js bareosInstallBugs2846.test.js bareosInstallJob2844.test.js bareosInstallResetUnreg2876.test.js
bareosInstallRunner2844.test.js bareosLate2938.test.js bareosLinkTarget2879.test.js bareosLocal2843.test.js bareosMailCause2885.test.js
bareosNotify2822.test.js bareosResetScript2876.test.js bareosRunDetail2858.test.js bareosSetupOtp2842.test.js biz2707.test.js
bmFolders2984.test.js bmFolders2987.test.js bmFolders2989.test.js bmFolders2993.test.js bmFolders2994.test.js bmFolders2995.test.js
bmHw330.test.js bmOsSuggest2991.test.js bmPerf2921CvpRecv.test.js bmUsageEdgeOn2927.test.js bmUsageEnterprise2554.test.js
bmUsageLoop4.test.js
bugfix2427.test.js bulkDeploy2432.test.js bulletin2722.test.js bulletin2723.test.js capForecast2672.test.js capacityAdvisor.test.js
centralAgentTokens.test.js centralSplit2954.test.js collectorDenyLog.test.js collectorIdentity2424.test.js
collectorSetPasswordGuard.test.js collectorSync2434.test.js commonRound19_3179.test.js contentApiAudit67.test.js corpUsage2625.test.js
credentials.test.js csvlogPrune.test.js cvp2608a.test.js cvp2608b.test.js cvp2641.test.js cvp2642.test.js cvp2644.test.js
cvpDropUi2923.test.js cvpEndpoint2935.test.js cvpFaults2640.test.js cvpPreview2640.test.js dataFlow2587.test.js demo2708edge.test.js
demo2708idrac.test.js demo2708pducvp.test.js demo2708san.test.js demo2708storage.test.js demo2708users.test.js demo2709.test.js
demo2710.test.js demo2711.test.js demoData2716.test.js demoGuest2716.test.js demoSession.test.js demoUser.test.js
deployTargetGpuGuest.test.js disableTotpGuard.test.js dnsConfirm320.test.js edgeAutoUpgrade2859.test.js edgeAutoUpgrade2865.test.js
edgeSweep2574.test.js edgeSyncNoEffect2870.test.js edgeSyncPersist2938.test.js emergencyStop.test.js fieldCheck2938.test.js
fieldCheckOnefs2954.test.js finops.test.js focusMon2976.test.js focusMonAlerts3160.test.js focusMonAlertsFix3160.test.js
focusMonApi2976.test.js focusMonApps3140.test.js focusMonAudit3110.test.js focusMonAvg2979.test.js focusMonBulk2978.test.js
focusMonCard2992.test.js focusMonEdit2980.test.js focusMonGroup2982.test.js focusMonHistory3130.test.js focusMonInstall3170.test.js
focusMonLoad2983.test.js focusMonMetrics3120.test.js focusMonPrep3180.test.js focusMonProc2981.test.js focusMonSess2979.test.js
focusMonSessMerge2980.test.js forecastScope.test.js fullAudit45.test.js g2Backup2689.test.js g3Audit2689.test.js g4CacheGc2689.test.js
gpuMemTemp2650.test.js gpuPasswordless.test.js graphIncidentsScope.test.js guestDiskAudit68.test.js guestPart2749.test.js
horizon2686.test.js horizonLicense2685.test.js hostAccess2485.test.js idracInv2728.test.js idracLink2676.test.js idracPollHook2583.test.js
idracRouteOrder.test.js idracScanJobs.test.js idracScanPush.test.js idracTempSeries2504.test.js idracTrend2660.test.js
idracTrend2661.test.js idracTrend2687.test.js idracTrendGpu2668.test.js idracTrendPerf2729.test.js improvements2417.test.js
ipScanAgentDelete2694.test.js ipScanDc2638.test.js ipScanHostname2991.test.js ipScanMac2999.test.js ipScanRanges2692.test.js
ipScanUnify2691.test.js ipamChanges310.test.js ipamScanStore.test.js ipamScope.test.js ipamSubmenu2636.test.js ipms2637.test.js
ipms2639.test.js isidu2736.test.js issues2864.test.js issues2871.test.js issues2882.test.js issuesAutoCreate2880.test.js
issuesFix2929.test.js issuesR4_2908.test.js knownAgents.test.js leftoverC56.test.js linkCheck2552.test.js logAnalysis2583.test.js
logSearchMailAudit73.test.js loginFails2673.test.js loginHistory2912.test.js loginPolicy.test.js loginPolicyUsers.test.js
loginStore.test.js loginStoreLines2674.test.js maskedOrder2990.test.js mockSeed.test.js netIssueStore.test.js nsxRemoteScope.test.js
numOrNull2561.test.js ops2706.test.js opsAccessAudit64.test.js osInventory.test.js otpPolicy.test.js overviewTrend2670.test.js
partFault2548.test.js partFaultDb2548.test.js perfMonitor2498.test.js permissions.test.js physicalGpu.test.js portalDbForecast2674.test.js
powerBreakdown.test.js powerOff2483.test.js powerOff2484.test.js powerScopeLeak.test.js powerTotal2664.test.js progressDetail2501.test.js
provCfgAudit74.test.js provisionScope.test.js psInspect2965.test.js psInspectReview2965.test.js publicApi2562.test.js
pullCollectorByAgent.test.js rbacHardening.test.js rebut66.test.js rebut71.test.js rebut75.test.js relayCheck2430.test.js
relayTopo2431.test.js remoteInventory.test.js requestId2583.test.js rmaCentral.test.js rmaTests.test.js rvB_vmPaging.test.js
rvC_onefsAreas.test.js rvC_onefsAreasCentral.test.js rvD_bulletinPersist.test.js rvF_adTransport.test.js rvH_remoteSession.test.js
rvI_tlsClients.test.js rvI_tlsTrust.test.js rvJ_s09Transport.test.js rvK_releaseSigning.test.js rvK_releaseSigning2.test.js
rvK_versionsMeta.test.js rvLead_envPin.test.js sanAttrib2920.test.js sanCvpRest2940.test.js sanDemoPerf2715.test.js sanFlow2935.test.js
sanFullAudit58.test.js sanHealthCheck2519.test.js sanPerf2728.test.js sanPerfEdge2517.test.js sanPerfPush2566.test.js
sanPortUsage2748.test.js sanStorPath2935.test.js sanStorage2952.test.js sanSwitch.test.js sanSwitchPerf2420.test.js
sanSwitchPerfRelay2423.test.js sanSwitchTest2421.test.js sanTraffic2669.test.js scanRangeResult2441.test.js scanResume2737.test.js
scopeLeak2574.test.js scopeStatus2583.test.js secOutbound2583.test.js secretScan.test.js secretVault.test.js secretsPolicyS07.test.js
security2026-09-12.test.js securityAudit2026-08-17.test.js securityAudit2026-09-13.test.js securityFix2026-09-01.test.js
securityFix2435.test.js securityFullAudit19.test.js securityFullAudit20.test.js securityH1RegisterCollector.test.js
securityScopeM1M2.test.js securitySettings.test.js serialLookup.test.js serverSensors2659.test.js serverTempSpark2556.test.js
settingsCheck2553.test.js settingsOwnerGates.test.js settingsOwnersFile.test.js singleSession.test.js ssrfAgents2537.test.js
stall2675.test.js stall2693.test.js stall2713.test.js storageActivityLog.test.js storageFault2615.test.js storageIntervals.test.js
storageMon.test.js storagePowerstoreUnity.test.js storageUsage2789.test.js storageUsage2791.test.js superAdmin2643.test.js
svcInventory2887.test.js svcInventoryReview5.test.js svcInventoryReview5b.test.js svcInventoryReview5c.test.js svcInventoryReview5d.test.js
svcInventoryReview6.test.js svcInventoryReview6b.test.js svcInventoryReview7.test.js svcmon.test.js svcmonAgentField.test.js
svcmonAnalyze.test.js svcmonBatches.test.js svcmonCentralReplace.test.js svcmonCsv.test.js svcmonEdge.test.js svcmonFormats.test.js
svcmonFullAudit26.test.js svcmonGenspec.test.js svcmonMoveFolder.test.js svcmonRenameTarget.test.js svcmonReorder.test.js
svcmonRouteOrder.test.js svcmonSettingsSync2915.test.js svcmonTemplates.test.js svcmonTplCsv.test.js sweep2932Bm.test.js
sweep2932Usage.test.js topoMapAudit63.test.js topologyFix2428.test.js totpRebindGuard.test.js unsupportedServers2495.test.js
upgradeAuto2736_2.test.js upgradeCheckTimeout2736_3.test.js upgradeDownload2651.test.js upgradeSigLog2736_1.test.js
upgradeSigOverride2809.test.js upgradeWatchManifest2809.test.js userAdmin2723.test.js userTools2555.test.js vcMiscAudit69.test.js
vcRangeImport2690.test.js vcenterTop2938.test.js veeam2751.test.js veeam2754.test.js veeam2755.test.js veeam2761a.test.js
veeam2761b.test.js veeam2762a.test.js veeam2762b.test.js veeam2763a.test.js veeam2763b.test.js veeam2778.test.js veeamEm2788.test.js
veeamEm27881.test.js veeamEmLinks2817.test.js veeamEmVm2795.test.js veeamManage2819.test.js veeamRun2818.test.js veeamRunBugs28201.test.js
veeamRunDetail28221.test.js vmChanges2702.test.js vmChanges2932.test.js vmClone.test.js vmCloneCenter2793.test.js
vmCloneFeatures2794.test.js vmCloneRun2795.test.js vmCloneSafety2794.test.js vmDist2746.test.js vmDns2696.test.js vmDrawerSig2963.test.js
vmExcel2801.test.js vmExportSlots.test.js vmHub2909.test.js vmHygiene2698.test.js vmListCsv2792.test.js vmListXlsx2792.test.js
vmNameSearch2671.test.js vmPartitions2750.test.js vmTags2703.test.js vmperfDb.test.js vmperfSettings.test.js vmseriesDb2510.test.js
vmtrackDb.test.js vmtrackRerun.test.js wiki2881.test.js wikiIssues2883.test.js wikiIssues2885.test.js wikiIssues2886.test.js
wikiIssues2904.test.js wikiIssues2907.test.js wikiMention2907.test.js xferLatency2735_2.test.js xferReview2735_3.test.js
xferSchedule2735.test.js xferSpeed2735.test.js xferWindow2735_3.test.js xlsxSheetPr2799.test.js
`.split(/\s+/).filter(Boolean);

const code = (f) => stripComments(fs.readFileSync(path.join(HERE, f), 'utf8'));

const REGEX_OK_BEFORE = /[([{;,:=!&|?+\-*%~^<>]$/;
/** 문자열·템플릿·정규식 안의 글자를 공백으로 바꾼다(개행은 남긴다 — 줄 번호 보존). 주석은 먼저 지운 소스를 받는다. */
export function blankStrings(s) {
  let out = ''; let i = 0; let prev = '';
  while (i < s.length) {
    const c = s[i];
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < s.length && s[j] !== c) j += s[j] === '\\' ? 2 : 1;
      out += c + s.slice(i + 1, j).replace(/[^\n]/g, ' ') + (j < s.length ? c : '');
      i = j + 1; prev = c; continue;
    }
    if (c === '/' && REGEX_OK_BEFORE.test(prev)) {   // 정규식 리터럴(한 줄) — 안의 따옴표·백틱을 문자열로 보지 않게
      let j = i + 1; let cls = false;
      while (j < s.length && s[j] !== '\n') {
        if (s[j] === '\\') { j += 2; continue; }
        if (s[j] === '[') cls = true; else if (s[j] === ']') cls = false; else if (s[j] === '/' && !cls) break;
        j += 1;
      }
      if (s[j] === '/') { out += '/' + ' '.repeat(j - i - 1) + '/'; i = j + 1; prev = '/'; continue; }
    }
    out += c; if (!/\s/.test(c)) prev = c; i += 1;
  }
  return out;
}

/**
 * 함수 밖(최상위)의 await 가 있는 줄(0부터 · 오름차순). 0열이 아니어도 본다 — `x = await …` · 여러 줄 문장 안 · 시험 옵션 안(`{ skip: await … }`).
 * 함수 몸통({ … }) 과 식 하나짜리 화살표 몸통(`=> await f()` — 그 식이 끝나는 `,` `;` 닫는 괄호까지) 안은 뺀다. if · for · try 블록은 함수가 아니다.
 * (2026-12-22 — 0열 줄만 보던 판정이 `bareosPolicy2839`(선언 없는 대입) · `audit2629d`(시험 옵션 안)를 놓쳤다.)
 */
export function topLevelAwaitLines(src) {
  const c = codeOnly(src); const NOTFN = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'await']);
  const braces = []; const parens = []; let fn = 0; let arrowEnd = -1; let lastParenName = ''; let lastParenEnd = -2; let line = 0; let prevAt = -1; const out = [];
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (ch === '\n') { line++; continue; }
    if (ch === ' ' || ch === '\t' || ch === '\r') continue;
    if (ch === '(') { const m = /([\w$]+)\s*$/.exec(c.slice(Math.max(0, i - 40), i)); parens.push(m ? m[1] : ''); }
    else if (ch === ')') { lastParenName = parens.pop() ?? ''; lastParenEnd = i; }
    else if (ch === '{') {
      const isFn = (c[prevAt] === '>' && c[prevAt - 1] === '=') || (prevAt === lastParenEnd && !NOTFN.has(lastParenName));
      braces.push(isFn); if (isFn) fn++;
    } else if (ch === '}') { if (braces.pop()) fn--; }
    else if (ch === '=' && c[i + 1] === '>') {
      let j = i + 2; while (j < c.length && /\s/.test(c[j])) j++;
      if (c[j] !== '{') {   // 식 하나짜리 몸통 — 그 식의 끝을 찾는다
        let d = 0; let k = j;
        for (; k < c.length; k++) { const x = c[k]; if ('([{'.includes(x)) d++; else if (')]}'.includes(x)) { if (d === 0) break; d--; } else if ((x === ';' || x === ',') && d === 0) break; }
        if (k > arrowEnd) arrowEnd = k;
      }
      prevAt = i + 1; i += 1; continue;
    } else if (ch === 'a' && fn === 0 && i >= arrowEnd && c.startsWith('await', i) && !/[\w$.]/.test(c[i - 1] || ' ') && !/[\w$]/.test(c[i + 5] || ' ')) {
      if (out[out.length - 1] !== line) out.push(line);
    }
    prevAt = i;
  }
  return out;
}

/** ③ 판정 — 첫 최상위 시험 등록 줄 뒤에 최상위(함수 밖) await 가 있으면 그 마지막 줄 번호(0부터), 없으면 -1. */
export function lastTopAwaitAfterFirstTest(src) {
  const lines = codeOnly(src).split('\n');
  const first = lines.findIndex((l) => /^(?:await\s+)?(?:test|describe|it|suite)(?:\.\w+)?\(/.test(l) && !/^(?:test|describe)\.(?:after|before|afterEach|beforeEach)\(/.test(l));
  if (first < 0) return -1;
  let last = -1;
  for (const n of topLevelAwaitLines(src)) if (n > first) last = n;
  return last;
}

test('목록이 비지 않았고 전부 실제 시험 파일이다', () => {
  assert.ok(FIXED.length >= 100, `목록이 너무 짧다(${FIXED.length}) — 파싱 실패`);
  assert.equal(new Set(FIXED).size, FIXED.length, '목록에 중복이 있다');
  const missing = FIXED.filter((f) => !fs.existsSync(path.join(HERE, f)));
  assert.deepEqual(missing, [], `없는 파일(지웠거나 이름이 바뀌었다면 목록도 고칠 것): ${missing.join(', ')}`);
});

test('① mkdtempSync 를 쓰는 고친 파일은 같은 파일에 rmSync( 가 있다(주석 제외)', () => {
  const bad = FIXED.filter((f) => { const s = code(f); return s.includes('mkdtempSync') && !s.includes('rmSync('); });
  assert.deepEqual(bad, [], `임시 폴더를 만들고 지우지 않는다: ${bad.join(', ')}`);
});

test('② 공용 꼴(TMP_DIRS)을 쓰는 파일은 정리 훅이 after 에 걸려 있다', () => {
  const bad = [];
  for (const f of FIXED) {
    const s = code(f);
    if (!s.includes('TMP_DIRS')) continue;
    if (!/^(?:test\.)?after\(\(\) => \{[^\n]*(?:rmTmpDirs\(\)|TMP_DIRS)/m.test(s)) bad.push(f);
  }
  assert.deepEqual(bad, [], `TMP_DIRS 를 모으고 after 에서 지우지 않는다: ${bad.join(', ')}`);
});

// v3.18.13 CI 실측(audit2681a — 로컬에서도 부하 16병렬 중 1회 재현): 정리 훅의 rmSync 가 늦게 flush 되는 기록기(idrac-sensor-cache.json 의 지연 쓰기 등)와
//   겹쳐 ENOTEMPTY 를 던졌고, 던진 after 훅은 **뒤의 after 훅(LDAP 흉내 서버 닫기 등)을 건너뛰게** 해 파일 전체가 120초 시한까지 멈췄다(node 22 실측).
//   공용 꼴의 정리는 던지지 않고(try) ENOTEMPTY 를 재시도한다(maxRetries) — 정리 실패는 시험 결과가 아니다(exit 에서 한 번 더 지운다).
test('④ 공용 정리(rmTmpDirs)는 던지지 않고 ENOTEMPTY 를 재시도한다 — 던지면 뒤 after 훅이 건너뛰어져 파일이 시한까지 멈춘다', () => {
  const bad = [];
  for (const f of fs.readdirSync(HERE).filter((x) => x.endsWith('.test.js'))) {
    const s = code(f);
    const m = s.match(/^const rmTmpDirs = \(\) => \{([^\n]*)\};$/m);
    if (!m) continue;
    if (!/try \{/.test(m[1]) || !/maxRetries/.test(m[1])) bad.push(f);
  }
  assert.deepEqual(bad, [], `정리가 던질 수 있다(try · maxRetries 없음): ${bad.join(', ')}`);
});

/** ⑤ 판정 — after 훅 안에서 catch 있는 try 로 감싸지 않은 폴더 지우기(rmSync(…recursive…))의 줄 번호(1부터). */
export function bareRmInAfter(src) {
  const s = blankStrings(stripComments(src)); const out = [];
  const hook = /(?:^|[^\w.])(?:\w+\.)?after\(/g; let m;
  while ((m = hook.exec(s))) {
    const stack = []; const found = [];   // stack: 여는 자리마다 그 블록이 try 인가 · found: [지우는 자리, 감싼 try 블록들]
    let i = hook.lastIndex; let par = 1;
    for (; i < s.length && par > 0; i++) {
      const c = s[i];
      if (c === '(') par++; else if (c === ')') par--;
      else if (c === '{') stack.push({ tr: /\btry\s*$/.test(s.slice(Math.max(0, i - 12), i)), ok: false });
      else if (c === '}') { const b = stack.pop(); if (b?.tr) b.ok = /^\s*catch\b/.test(s.slice(i + 1, i + 40)); }
      else if (c === 'r' && s.startsWith('rmSync(', i)) {   // 옵션은 이 호출의 닫는 괄호까지만 본다(뒤따르는 mkdirSync(…, { recursive }) 를 이 호출의 것으로 읽지 않게)
        let d = 0; let j = i + 6; for (; j < s.length; j++) { if (s[j] === '(') d++; else if (s[j] === ')' && --d === 0) break; }
        if (/recursive/.test(s.slice(i, j))) found.push([i, stack.filter((b) => b.tr)]);
      }
    }
    for (const [at, trys] of found) if (!trys.some((b) => b.ok)) out.push(s.slice(0, at).split('\n').length);
  }
  return out;
}

// 2026-12-22 전량 실측(bmUsageLoop4): 맨 정리 `test.after(() => fs.rmSync(DIR, …))` 가 부하에서 ENOTEMPTY 로 파일 전체를 실패시켰다. 같은 꼴이 236개 파일 · 255곳이었다.
//   늦게 쓰는 쪽으로 **추정**하는 것: WAL 체크포인트 워커 스레드(util/walCheckpointerWorker.js) — DB 를 연 직후 떠서 '파일 있음' 을 본 뒤 열기까지의 틈에 정리가 파일을 지우면
//   여는 쪽이 빈 *.db 를 다시 만든다(따로 만든 재현: 그 순간을 겨냥해 1,400번 지워 4번 · 남은 것은 *.db). bmUsageLoop4 에서는 재현하지 못했다(20병렬 160회 · 스레드를 20~140ms 늦춰 241회 모두 통과) —
//   그 시험 폴더로 가는 주 스레드의 비동기 쓰기가 없다는 것까지만 확인했다.
//   판정의 사각(2026-12-22 반증 — 지금 server/test 에는 0건): 이름으로 넘긴 훅 · 훅이 부르는 도우미 안 · afterEach · fs.promises.rm · rmSync 별칭 · 옵션을 변수로 준 호출.
//   남긴 것(2026-12-22 정리함 — 아래 ⑥): 시험 본문 · finally 의 맨 폴더 지우기. '약 460곳' 이라 적었던 것은 전수로 세니 504곳 · 231개 파일이었다(도우미 안 · 최상위 포함).
//   ⚠ 막아 주는 것은 maxRetries 가 아니라 **try 와 종료 때 한 번 더 지우기**다: node 22.23 의 rmSync 는 지우는 동안 새 파일이 생겨 난 ENOTEMPTY 를 재시도로 풀지 못한다
//   (쓰는 스레드가 60ms 만 쓰고 끝나도 750ms 를 다 기다린 뒤 40번 중 36번 던졌다 · 잡아서 다시 부르면 40번 중 0번).
test('⑤ 전 파일 — 정리 훅(after)의 폴더 지우기는 던지지 않는다(try · catch 로 감싼다)', () => {
  const bad = [];
  for (const f of fs.readdirSync(HERE).filter((x) => x.endsWith('.test.js'))) {
    const src = fs.readFileSync(path.join(HERE, f), 'utf8');
    if (!src.includes('rmSync(')) continue;
    for (const ln of bareRmInAfter(src)) bad.push(`${f}:${ln}`);
  }
  assert.deepEqual(bad, [], `정리가 던질 수 있다 — try { fs.rmSync(…) } catch 로 감쌀 것: ${bad.join(', ')}`);
});

test('⑤ 판정 자체 — 맨 것 · finally 뿐인 것 · 앞 try 가 닫힌 뒤의 것은 잡고, 감싼 것 · 훅 밖 · 한 파일 지우기는 보지 않는다', () => {
  const n = (s) => bareRmInAfter(s).length; const RM = 'fs.rmSync(D, { recursive: true, force: true })';
  assert.equal(n(`test.after(() => ${RM});\n`), 1);
  assert.equal(n(`after(async () => {\n  await c();\n  for (const d of L) ${RM};\n});\n`), 1);
  assert.equal(n(`test('x', (t) => { t.after(() => ${RM}); });\n`), 1);
  assert.equal(n(`after(() => { try { s.close(); } catch { /* */ } ${RM}; });\n`), 1);
  assert.equal(n(`after(() => { try { ${RM}; } finally { x(); } });\n`), 1);
  assert.equal(n(`after(() => { try { ${RM}; } catch { /* */ } });\n`), 0);
  assert.equal(n(`after(() => { for (const d of L) { try { ${RM}; } catch { /* */ } } });\n`), 0);
  assert.equal(n(`test('x', () => { ${RM}; });\nafter(() => { fs.rmSync(f, { force: true }); });\n`), 0);
  assert.equal(n(`// after(() => ${RM});\nconst s = "after(() => ${RM.replace(/"/g, '')})";\n`), 0);
  assert.equal(n(`after(() => { fs.rmSync(f); fs.mkdirSync(D, { recursive: true }); });\n`), 0, '뒤따르는 호출의 옵션을 읽지 않는다');
  assert.equal(n(`after(() => {\n  fs.rmSync(D, {\n    recursive: true,\n  });\n});\n`), 1, '옵션이 다음 줄이어도 잡는다');
});

// ───────────────────────── ⑥ 임시 폴더 지우기는 어디서든 감싼다(2026-12-22) ─────────────────────────
// ⑤ 가 남긴 것(시험 본문 · finally · 도우미의 맨 폴더 지우기 504곳 · 231개 파일)을 **지우는 대상**으로 갈랐다:
//   · 임시 폴더(mkdtemp 로 만든 것)를 버리는 자리 227곳 · 113개 파일 → try · catch 로 감쌌다(던지면 그 시험이 실패했다 — 지우기는 시험하려던 것이 아니다).
//     그 뒤 4곳을 더 감쌌다(그날 main 에 들어온 focusMonBench3121 1곳 · 반증이 짚은 isMainModule 도우미 1곳 · ossecDbg2R 2곳) — 모두 231곳 · 115개 파일.
//   · 나머지 274곳은 **그대로 맨 채 둔다** — 설정 파일을 폴더로 바꿔 놓았다가 되돌리기 · 다음 시험을 위한 초기화 · '없을 때' 를 시험하려고 지우는 자리다.
//     지운 결과에 뒤 코드가 기대므로, 못 지웠으면 그 자리에서 실패해야 한다(감싸면 뒤 시험이 엉뚱한 이유로 깨진다).
//   위치(finally 인가 · 시험의 끝인가)로 가르지 않는다 — 맨 finally 199곳 가운데 60곳이 되돌리기 · 초기화였다(2026-12-22 전수 · 처음 적은 '198곳 가운데 75곳' 은 틀렸다 — 반증이 다시 세어 정정).
// 판정: 대상이 **이름 하나**이고, 그 이름이 보이는 범위의 가장 가까운 묶기(선언 · 대입)가 mkdtempSync(…) 이거나 '임시 폴더를 만들어 돌려주는 그 파일의 함수'(몸통에
//   mkdtempSync 가 있거나 그런 함수를 부르는 함수)의 호출이면 임시 폴더다. 지운 뒤 같은 함수 안에서 그 이름을 **또 쓰면**(다시 만들기 · 없음을 확인) 시나리오로 보고 넘긴다.
//   '같은 함수' 는 몸통이 식 하나인 화살표면 그 식까지이고(한 줄짜리 훅 `afterEach(() => fs.rmSync(dir, …))` 은 뒤 시험이 dir 을 써도 정리다), 그 이름을 묶은 블록을 넘지 않는다(형제 블록의 같은 이름은 다른 변수).
//   나중에 불리는 화살표 안의 지우기는 바깥 try 가 감싼 것이 아니다(`try { process.once('exit', () => fs.rmSync(d, …)); } catch {}` — 등록만 감싼다). 셋 다 2026-12-22 반증이 찾은 사각이다.
//   반대로 **그 자리에서 불리는 콜백**(forEach · map · new Promise … = IN_PLACE · 기다리는 식의 then · catch · finally = AWAITED)은 함수 경계가 아니고, 지우기가 던지는지를 시험하는 자리(assert.throws · doesNotThrow · rejects · doesNotReject 에 넘긴 콜백의 첫 문장)는 넘긴다(재반증이 찾은 오탐 · 그 완화가 만든 구멍은 3차 반증이 찾아 다시 좁혔다).
//   그 밖에 바로 불리는 콜백(`withDir(() => fs.rmSync(d, …))` · `await t.test('…', () => …)`)과 이름 붙인 도우미(`const wipe = () => …; wipe(); 단언`)는 나중에 불리는 것으로 본다 — 지운 결과를 시험하면 `// 시나리오:` 를 단다.
//   그 밖의 시나리오(지운 결과를 이름 없이 시험하는 자리)는 그 줄에 `// 시나리오: …` 주석을 단다.
// 이 판정이 보지 않는 것(감싸는 것이 맞지만 강제하지 못한다 — 이번에 손으로 감싼 17곳): 대상이 이름 하나가 아닌 것(e.base · path.join(dir, 'x') · 템플릿) ·
//   for-of 로 도는 목록(for (const p of [dir, side]) …) · 조건식으로 만든 것(c ? mkdtempSync(…) : null) · 다른 파일에서 가져온 만드는 함수 · rmSync 별칭 · fs.promises.rm ·
//   옵션을 변수로 준 호출 · 구조 분해는 `const { a, b } = 만드는함수()` 꼴만 · 인자로 받은 폴더를 지우는 도우미(`(d) => fs.rmSync(d, …)` — 무엇인지 모른다) · `dir ??= mkdtempSync(…)` · 메서드 · 함수식으로 쓴 만드는 함수.
//   IN_PLACE 와 이름만 같은 메서드(`cron.every(1000, () => 지우기)` · 지연 반복자의 `[d].values().map(…)`).
// 넓게 보는 것(잘못 잡을 수 있다 — 지금 잘못 감싼 자리는 0): '만드는 함수' 는 몸통에 mkdtempSync 가 있기만 하면 그렇게 본다(폴더를 돌려주지 않는 함수 포함). 잘못 잡혀도 감싸거나 `// 시나리오:` 를 달면 된다.
// 글자 읽기의 한계(전 파일에서 어긋난 곳 0 — '⑥ codeOnly' 가 괄호 짝으로 지킨다): 나눗셈과 정규식을 앞 글자로 가르므로 `n++ / 2, s = '/'` · 줄 머리의 정규식 · `if (ok) /…/.test(s)` 뒤를 잘못 읽을 수 있다.
// 상자 밖(공유 임시 폴더 · /dev/shm)에 만드는 임시 폴더는 지우기가 실패하면 남는다(전과 같다 — 전에는 시험도 실패했다). 상자 안(os.tmpdir())은 _isolateConfig 가 종료 때 통째로 지운다.
const CTL = new Set(['if', 'for', 'while', 'switch', 'with', 'catch']);
const MK = /^(?:await\s+)?(?:(?:[\w$]+\.)*realpathSync(?:\.native)?\(\s*)?(?:await\s+)?(?:[\w$]+\.)*mkdtemp(?:Sync)?\(/;   // fs.realpathSync(fs.mkdtempSync(…)) · await fsp.mkdtemp(…) 도
const ID = /^[\w$]+$/;
const matchEnd = (s, i, open, close) => { let d = 0; for (let j = i; j < s.length; j++) { if (s[j] === open) d++; else if (s[j] === close && --d === 0) return j; } return s.length; };

/** 그 파일의 '임시 폴더를 만들어 돌려주는 함수' 이름들 — 몸통에 mkdtempSync( 가 있거나, 그런 함수를 부르는 함수(되풀이). */
export function tmpMakers(s) {
  const bodies = new Map();
  const def = /(?<![\w$.])(?:(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:\((?:[^()]|\([^()]*\))*\)|[\w$]+)\s*=>\s*|(?:async\s+)?function\s+([\w$]+)\s*\((?:[^()]|\([^()]*\))*\)\s*(?=\{))/g; let m;
  while ((m = def.exec(s))) {
    const at = def.lastIndex; let end;
    if (s[at] === '{') end = matchEnd(s, at, '{', '}');
    else { let d = 0; end = at; for (; end < s.length; end++) { const c = s[end]; if ('([{'.includes(c)) d++; else if (')]}'.includes(c)) { if (d === 0) break; d--; } else if ((c === ';' || c === '\n') && d === 0) break; } }
    bodies.set(m[1] || m[2], s.slice(at, end));
  }
  const out = new Set(); let grew = true;
  while (grew) { grew = false; for (const [n, b] of bodies) { if (out.has(n)) continue; if (/mkdtemp(?:Sync)?\(/.test(b) || [...out].some((k) => new RegExp(`(?<![\\w$.])${k.replace(/\$/g, '\\$')}\\(`).test(b))) { out.add(n); grew = true; } } }
  return out;
}
const RX_WORD = /(?:^|[^\w$.])(?:return|typeof|case|do|else|in|of|void|throw|new|delete|await|yield)$/;
/** 코드만 남긴다 — 주석 · 문자열 · 템플릿(겹친 것 포함) · 정규식 리터럴 안의 글자를 공백으로(개행 · 길이 · 여닫는 따옴표는 그대로). 한 번에 훑는다:
 *  주석 지우기와 문자열 지우기를 따로 돌리면 겹친 템플릿 안의 글자를 코드로 읽어 그 뒤 괄호 짝이 어긋난다(2026-12-22 실측 — 9개 파일). */
export function codeOnly(src) {
  const s = String(src ?? ''); let out = ''; let i = 0; let prev = ''; let word = '';
  const blank = (a, b) => s.slice(a, b).replace(/[^\n]/g, ' ');
  const strEnd = (j, q) => { while (j < s.length && s[j] !== q && s[j] !== '\n') j += s[j] === '\\' ? 2 : 1; return Math.min(s.length, j + 1); };
  const tplEnd = (j) => { while (j < s.length) { const c = s[j]; if (c === '\\') { j += 2; continue; } if (c === '`') return j + 1; if (c === '$' && s[j + 1] === '{') { j = exprEnd(j + 2); continue; } j += 1; } return s.length; };
  /** i 에서 시작하는 주석 · 문자열 · 템플릿 · 정규식의 끝(다음 자리). 그런 것이 아니면 -1. */
  const tokEnd = (j, pv, wd) => {
    const c = s[j]; const d = s[j + 1];
    if (c === '/' && d === '*') { const e = s.indexOf('*/', j + 2); return e < 0 ? s.length : e + 2; }
    if (c === '/' && d === '/') { const e = s.indexOf('\n', j); return e < 0 ? s.length : e; }
    if (c === '"' || c === "'") return strEnd(j + 1, c);
    if (c === '`') return tplEnd(j + 1);
    if (c === '/' && (pv === '' || REGEX_OK_BEFORE.test(pv) || RX_WORD.test(wd.trimEnd()))) {   // 정규식 리터럴(한 줄)
      let k = j + 1; let cls = false;
      while (k < s.length && s[k] !== '\n') { if (s[k] === '\\') { k += 2; continue; } if (s[k] === '[') cls = true; else if (s[k] === ']') cls = false; else if (s[k] === '/' && !cls) return k + 1; k += 1; }
    }
    return -1;
  };
  const isComment = (j) => s[j] === '/' && (s[j + 1] === '*' || s[j + 1] === '/');
  /** 템플릿의 ${ 다음 자리에서 시작해 짝이 맞는 } 다음 자리를 돌려준다 — 안의 문자열 · 템플릿 · 정규식 · 주석을 건너뛴다. */
  function exprEnd(j) {
    let d = 1; let pv = ''; let wd = '';
    while (j < s.length) {
      const e = tokEnd(j, pv, wd);
      if (e >= 0) { if (!isComment(j)) { pv = s[j]; wd = ''; } j = e; continue; }
      const c = s[j];
      if (c === '{') d += 1; else if (c === '}' && --d === 0) return j + 1;
      if (!/\s/.test(c)) { pv = c; wd = (wd + c).slice(-12); } else wd += ' ';
      j += 1;
    }
    return s.length;
  }
  while (i < s.length) {
    const e = tokEnd(i, prev, word); const c = s[i];
    if (e >= 0) {
      if (isComment(i)) out += blank(i, e);
      else { const closed = e - 1 > i && s[e - 1] === c; out += c + blank(i + 1, closed ? e - 1 : e) + (closed ? c : ''); prev = c; word = ''; }
      i = e; continue;
    }
    out += c; if (!/\s/.test(c)) { prev = c; word = (word + c).slice(-12); } else word += ' '; i += 1;
  }
  return out;
}

const IN_PLACE = new Set(['forEach', 'map', 'flatMap', 'filter', 'some', 'every', 'find', 'reduce', 'Promise']);   // 콜백을 그 자리에서 부른다(이름만 본다)
const AWAITED = new Set(['then', 'catch', 'finally']);   // 기다리는 식 안에서만 바깥 try 가 감싼다 — `try { run().then(() => 지우기) } catch {}` 는 등록만 감싼다
/** 지우기가 던지는지를 시험하는 자리(감싸면 뜻을 잃는다) — 단언에 넘긴 콜백의 **첫 문장**이 그 지우기일 때만. 콜백 안의 finally · 나중에 불리는 훅 · 다른 일 뒤의 지우기는 정리다. */
const TESTS_IT = /(?<![\w$.])(?:t\.)?assert(?:\.strict)?\.(?:throws|doesNotThrow|rejects|doesNotReject)\(\s*(?:async\s*)?\(\)\s*=>\s*\{?\s*(?:return\s+)?(?:[\w$]+\.)*$/;
export function rmSites(src) {
  const raw = String(src).split('\n'); const s = codeOnly(src);
  const makers = tmpMakers(s);
  const kindOf = (rhs) => { if (MK.test(rhs)) return 'tmp'; const c = /^(?:await\s+)?([\w$]+)\(/.exec(rhs); return c && makers.has(c[1]) ? 'tmp' : 'other'; };
  // 이름 묶기(선언 · 대입 · for-of) — 자리별로 미리 모은다
  const binds = new Map(); let m;
  const asg = /(?<![\w$.])(?:(const|let|var)\s+)?(?:([\w$]+)|\{([^{}]*)\})\s*=(?![=>])\s*/g;
  while ((m = asg.exec(s))) {
    if (!m[1] && m[3] !== undefined) continue;   // 선언 없는 { … } = 는 다루지 않는다
    const names = m[2] ? [m[2]] : m[3].split(',').map((x) => x.split(':').pop().split('=')[0].trim()).filter((x) => ID.test(x));
    binds.set(m.index, { names, decl: !!m[1], kind: kindOf(s.slice(asg.lastIndex, asg.lastIndex + 80)) });
  }
  const loop = /(?<![\w$.])for\s*(?:await\s*)?\(\s*(?:const|let|var)\s+([\w$]+)\s+(?:of|in)\b/g;
  while ((m = loop.exec(s))) binds.set(m.index, { names: [m[1]], decl: true, kind: 'other' });

  const root = { t: '{', kind: 'root', vars: new Map(), at: -1, end: s.length };
  const st = [root]; const out = []; let lastParen = null; let lastParenEnd = -1;
  const braces = () => st.filter((f) => f.t === '{');
  // 몸통이 식 하나인 화살표(=> 뒤가 { 가 아니다) — 그 식이 끝나는 자리(같은 깊이의 , · ; · 바깥 괄호가 닫히는 자리 · 문장이 끝나는 개행)까지가 그 함수다
  const inPlaceArg = () => { const p = st[st.length - 1]; if (p.t !== '(') return false; const n = (p.name || '').split('.').pop(); return IN_PLACE.has(n) || (AWAITED.has(n) && /(?<![\w$.])await\s[^;{}]*$/.test(s.slice(Math.max(0, p.at - 300), p.at))); };   // 지금 자리가 그런 호출의 인자인가
  const arrows = []; let sq = 0;   // sq = 대괄호 깊이(배열 안의 쉼표는 식의 끝이 아니다)
  const closeArrows = (i, c) => { while (arrows.length && arrows[arrows.length - 1].depth === st.length && (c === ']' ? sq < arrows[arrows.length - 1].sq : sq <= arrows[arrows.length - 1].sq)) arrows.pop().end = i; };
  const stmtEndsAt = (i) => { const a = arrows[arrows.length - 1]; return /\S/.test(s.slice(a.at + 2, i)) && !/^\s*[.?:&|+\-*/%<>=,)\]}([]/.test(s.slice(i + 1, i + 200)) && !/(?:=>|[,(\[{?:&|+\-*/%<>=!])\s*$/.test(s.slice(Math.max(0, i - 80), i)); };
  for (let i = 0; i < s.length; i++) {
    const b = binds.get(i);
    if (b) { const fr = braces(); for (const n of b.names) { const own = b.decl ? fr[fr.length - 1] : ([...fr].reverse().find((f) => f.vars.has(n)) || root); own.vars.set(n, b.kind); } }
    const c = s[i];
    if (c === 'r' && s.startsWith('rmSync(', i) && !/[\w$]/.test(s[i - 1] || ' ')) {
      const j = matchEnd(s, i + 6, '(', ')'); const call = s.slice(i, j + 1);
      if (/recursive/.test(call)) {
        let d = 0; let k = i + 7; for (; k < j; k++) { const ch = s[k]; if ('([{'.includes(ch)) d++; else if (')]}'.includes(ch)) d--; else if (ch === ',' && d === 0) break; }
        const target = s.slice(i + 7, k).trim(); const fr = braces(); let fn = null; let trys = [];
        for (let q = fr.length - 1; q >= 1 && !fn; q--) { if (fr[q].kind === 'try') trys.push(fr[q]); if (fr[q].kind === 'fn' && !fr[q].inPlace) fn = fr[q]; }
        const tested = TESTS_IT.test(s.slice(Math.max(0, i - 200), i));
        const af = arrows.findLast((a) => !a.inPlace) || null;   // 그 자리에서 불리는 콜백은 함수 경계가 아니다(바깥 try 가 감싸고 · 뒤 코드가 그 결과를 쓴다)
        if (af && af.at > (fn ? fn.at : -1)) { fn = af; trys = trys.filter((t) => t.at > af.at); }   // 식 하나짜리 화살표 안 — 바깥 try 는 그 함수의 것이 아니다(나중에 불린다)
        let kind = 'expr'; let own = null;
        if (ID.test(target)) {
          own = [...fr].reverse().find((f) => f.vars.has(target)); kind = own ? own.vars.get(target) : 'unknown';
          // 몸통이 식 하나인 화살표 함수의 인자 — (d) => fs.rmSync(d, …)
          let a = i; while (a > 0 && /[\w$.]/.test(s[a - 1])) a--;
          const ar = /(?:\(([^()]*)\)|([\w$]+))\s*=>\s*$/.exec(s.slice(Math.max(0, a - 200), a));
          if (ar && (ar[1] ?? ar[2]).split(',').map((x) => x.split('=')[0].trim()).includes(target)) kind = 'param';
        }
        out.push({ at: i, end: j, line: s.slice(0, i).split('\n').length, target, kind, trys, fn, own, tested });
      }
    }
    if (c === '[') sq += 1; else if (c === ']') sq -= 1;
    if (arrows.length && (c === ',' || c === ';' || c === ')' || c === '}' || c === ']' || (c === '\n' && arrows[arrows.length - 1].depth === st.length && sq <= arrows[arrows.length - 1].sq && stmtEndsAt(i)))) closeArrows(i, c);
    if (c === '=' && s[i + 1] === '>' && !/^\s*\{/.test(s.slice(i + 2, i + 200))) arrows.push({ kind: 'fn', at: i, end: s.length, depth: st.length, sq, inPlace: inPlaceArg() });
    if (c === '(') { const mm = /([\w$.]+)\s*$/.exec(s.slice(Math.max(0, i - 60), i)); st.push({ t: '(', name: mm ? mm[1] : '', at: i }); }
    else if (c === ')') { if (st.length > 1 && st[st.length - 1].t === '(') { lastParen = st.pop(); lastParenEnd = i; } }
    else if (c === '{') {
      const before = s.slice(Math.max(0, i - 40), i); let kind = 'other'; let params = '';
      if (/\btry\s*$/.test(before)) kind = 'try'; else if (/\bfinally\s*$/.test(before)) kind = 'finally';
      else if (/=>\s*$/.test(before)) { kind = 'fn'; const pm = /(?:\(((?:[^()]|\([^()]*\))*)\)|([\w$]+))\s*=>\s*$/.exec(s.slice(Math.max(0, i - 300), i)); params = pm ? (pm[1] ?? pm[2]) : ''; }
      else if (/\)\s*$/.test(before) && lastParen && /^\s*$/.test(s.slice(lastParenEnd + 1, i))) { const nm = (lastParen.name || '').split('.').pop(); if (CTL.has(nm)) kind = nm === 'catch' ? 'catch' : 'ctl'; else { kind = 'fn'; params = s.slice(lastParen.at + 1, lastParenEnd); } }
      const f = { t: '{', kind, vars: new Map(), at: i, end: s.length, ok: false, inPlace: kind === 'fn' && inPlaceArg() };
      for (const p of params.split(',').map((x) => x.replace(/^[\s.{[]+/, '').split(/[\s=:}\]]/)[0]).filter((x) => ID.test(x))) f.vars.set(p, 'param');
      st.push(f);
    } else if (c === '}') {
      if (st.length > 1 && st[st.length - 1].t === '{') { const f = st.pop(); f.end = i; if (f.kind === 'try') f.ok = /^\s*catch\b/.test(s.slice(i + 1, i + 40)); }
    }
  }
  const balanced = st.length === 1;
  return out.map((o) => {
    // '또 쓴다' 는 그 함수(식 하나짜리 화살표면 그 식) 안에서만, 그리고 그 이름을 묶은 블록 안에서만 본다 — 형제 블록의 같은 이름은 다른 변수다
    const stop = Math.min(o.fn ? o.fn.end : s.length, o.own ? o.own.end : s.length);
    const again = ID.test(o.target) && new RegExp(`(?<![\\w$.])${o.target.replace(/\$/g, '\\$')}(?![\\w$])`).test(s.slice(o.end + 1, stop));
    return { line: o.line, target: o.target, kind: o.kind, wrapped: o.trys.some((t) => t.ok), again, marked: o.tested || /\/[/*].*시나리오/.test(raw[o.line - 1] || ''), balanced };
  });
}

test('⑥ 전 파일 — 임시 폴더(mkdtemp 로 만든 것)를 지우는 자리는 try · catch 로 감싼다(시나리오는 예외)', () => {
  const bad = []; const odd = [];
  for (const f of fs.readdirSync(HERE).filter((x) => x.endsWith('.js'))) {
    const sites = rmSites(fs.readFileSync(path.join(HERE, f), 'utf8'));
    if (sites.length && !sites[0].balanced) odd.push(f);
    for (const o of sites) if (o.kind === 'tmp' && !o.wrapped && !o.again && !o.marked) bad.push(`${f}:${o.line}(${o.target})`);
  }
  assert.deepEqual(odd, [], `괄호 짝이 맞지 않아 판정을 믿을 수 없다(codeOnly 가 못 읽는 꼴): ${odd.join(', ')}`);
  assert.deepEqual(bad, [], `임시 폴더를 맨 채 지운다 — try { fs.rmSync(…); } catch { /* 정리 실패는 시험 결과가 아니다 */ } 로 감쌀 것(지운 결과를 시험하는 자리면 그 줄에 '// 시나리오: …'): ${bad.join(', ')}`);
});

test('⑥ 판정 자체 — 임시 폴더만 잡는다(설정 파일 · 인자 · 또 쓰는 이름 · 표시한 줄은 넘긴다) · 범위를 따진다', () => {
  const RM = (x) => `fs.rmSync(${x}, { recursive: true, force: true })`;
  const bad = (s) => rmSites(s).filter((o) => o.kind === 'tmp' && !o.wrapped && !o.again && !o.marked).map((o) => o.line);
  const MK = "fs.mkdtempSync(path.join(os.tmpdir(), 'x-'))";
  // 잡는다 — 본문 끝 · finally · 뒤에 단언이 남은 자리 · 도우미 · 만드는 함수가 돌려준 것 · 구조 분해 · 나중 대입
  assert.deepEqual(bad(`test('t', () => {\n  const dir = ${MK};\n  run(dir);\n  ${RM('dir')};\n});\n`), [4]);
  assert.deepEqual(bad(`test('t', () => {\n  const dir = ${MK};\n  try { run(dir); } finally { ${RM('dir')}; }\n});\n`), [3]);
  assert.deepEqual(bad(`test('t', () => {\n  const dir = ${MK};\n  const r = run(dir);\n  ${RM('dir')};\n  assert.equal(r.status, 0);\n});\n`), [4]);
  assert.deepEqual(bad(`const sh = (x) => {\n  const d = ${MK};\n  const r = go(d, x);\n  ${RM('d')};\n  return r.stdout;\n};\n`), [4]);
  assert.deepEqual(bad(`const tmp = () => ${MK};\ntest('t', () => {\n  const d = tmp();\n  ${RM('d')};\n});\n`), [4]);
  assert.deepEqual(bad(`function mk() { const d = ${MK}; fs.chmodSync(d, 0o700); return d; }\nconst root = () => mk();\ntest('t', () => { const r = root(); ${RM('r')}; });\n`), [3], '만드는 함수를 부르는 함수도 만드는 함수다');
  assert.deepEqual(bad(`function run(x) { const mp = ${MK}; return { out: go(mp, x), mp }; }\ntest('t', () => {\n  const { out, mp } = run(1);\n  try { use(out); } finally { ${RM('mp')}; }\n});\n`), [4]);
  assert.deepEqual(bad(`let dir;\ntest.before(() => { dir = ${MK}; });\ntest('t', () => { ${RM('dir')}; });\n`), [3]);
  assert.deepEqual(bad(`const dir = ${MK};\nconst rm = () => ${RM('dir')};\n`), [2]);
  // 넘긴다 — 감싼 것 · 설정 파일 · 지운 뒤 또 쓰는 이름 · 표시한 줄 · 인자 · 한 파일 지우기
  assert.deepEqual(bad(`test('t', () => {\n  const dir = ${MK};\n  try { ${RM('dir')}; } catch { /* */ }\n});\n`), []);
  assert.deepEqual(bad(`test('t', () => {\n  const f = path.join(CFG, 'a.json');\n  try { go(); } finally { ${RM('f')}; reset(); }\n});\n`), []);
  assert.deepEqual(bad(`test('t', () => {\n  const dir = ${MK};\n  ${RM('dir')}; fs.mkdirSync(dir);\n});\n`), [], '지운 뒤 다시 만든다 — 시나리오');
  assert.deepEqual(bad(`test('t', () => {\n  const dir = ${MK};\n  ${RM('dir')};   // 시나리오: 폴더가 없을 때\n  assert.equal(state().ok, false);\n});\n`), []);
  assert.deepEqual(bad(`const dir = ${MK};\nconst rm = (d) => ${RM('d')};\nfunction gone(dir) { ${RM('dir')}; }\n`), [], '인자는 무엇인지 모른다');
  assert.deepEqual(bad(`test('t', () => { const dir = ${MK}; fs.rmSync(path.join(dir, 'a.json'), { force: true }); fs.rmSync(dir + '/b', { recursive: true }); });\n`), []);
  // 범위 — 같은 이름이 다른 시험에서는 설정 파일이다 · 안쪽 묶기가 바깥을 가린다
  assert.deepEqual(bad(`test('a', () => { const f = ${MK}; try { go(f); } catch { /* */ } });\ntest('b', () => {\n  const f = path.join(CFG, 'x.json');\n  try { go(); } finally { ${RM('f')}; }\n});\n`), []);
  assert.deepEqual(bad(`const dir = path.join(CFG, 'store');\ntest('t', () => {\n  const dir = ${MK};\n  ${RM('dir')};\n});\ntest('u', () => { try { go(); } finally { ${RM('dir')}; } });\n`), [4]);
  assert.deepEqual(bad(`const dir = ${MK};\nconst rm = (dir) => ${RM('dir')};\nconst rm2 = dir => ${RM('dir')};\n`), [], '식 하나짜리 화살표의 인자가 바깥의 같은 이름을 가린다');
  assert.deepEqual(bad(`const dir = ${MK};\ntest('t', () => {\n  for (const dir of others()) { ${RM('dir')}; }\n});\n`), [], 'for-of 변수가 바깥의 같은 이름을 가린다(목록의 원소는 무엇인지 모른다)');
  // '또 쓴다' 의 범위(2026-12-22 반증) — 식 하나짜리 화살표는 그 식까지 · 형제 블록의 같은 이름은 다른 변수 · 나중에 불리는 화살표는 바깥 try 가 감싸지 않는다
  assert.deepEqual(bad(`const dir = ${MK};\nafterEach(() => ${RM('dir')});\ntest('t', () => { use(dir); });\n`), [2], '뒤 시험이 그 이름을 써도 한 줄짜리 훅의 지우기는 정리다');
  assert.deepEqual(bad(`const DIR = ${MK};\nconst rmTmp = () => ${RM('DIR')};\nafter(rmTmp);\ntest('t', () => { use(DIR); });\n`), [2]);
  assert.deepEqual(bad(`test('t', () => {\n  { const d = ${MK}; go(d); ${RM('d')}; }\n  { const d = ${MK}; go(d); try { ${RM('d')}; } catch { /* */ } }\n});\n`), [2], '형제 블록의 같은 이름');
  assert.deepEqual(bad(`const d = ${MK};\ntry { process.once('exit', () => ${RM('d')}); } catch { /* */ }\ntest('t', () => { use(d); });\n`), [2], '종료 때 불리는 화살표 — 바깥 try 는 등록만 감싼다');
  assert.deepEqual(bad(`const DIR = ${MK};\nconst reset = () => (${RM('DIR')}, fs.mkdirSync(DIR));\nconst wipe = () => [${RM('DIR')}, fs.mkdirSync(DIR)];\n`), [], '식 안에서 다시 만든다 — 시나리오');
  assert.deepEqual(bad(`const DIR = ${MK};\n${RM('DIR')};\nfs.mkdirSync(DIR);\n`), [], '함수 밖 문장 — 파일 끝까지 본다');
  assert.deepEqual(bad(`const dir = ${MK}\nconst rm = () => ${RM('dir')}\nafter(rm)\ntest('t', () => { use(dir) })\n`), [2], '세미콜론 없는 꼴 — 문장이 끝나는 개행까지');
  assert.deepEqual(bad(`const dir = ${MK};\nconst rm = () =>\n  ok()\n    .then(() => ${RM('dir')});\ntest('t', () => { use(dir); });\n`), [4], '여러 줄 식');
  assert.deepEqual(bad(`const dir = ${MK};\nconst rm = () => ok()\n  && ${RM('dir')};\nconst rm2 = () => ok() &&\n  ${RM('dir')};\ntest('t', () => { use(dir); });\n`), [3, 5], '여러 줄 식 — 다음 줄 머리 · 앞줄 끝의 연산자로 이어진다');
  assert.deepEqual(bad(`const d = fs.realpathSync(${MK});\nconst e = await fsp.mkdtemp(p);\ntest('t', () => { ${RM('d')}; });\ntest('u', () => { ${RM('e')}; });\n`), [3, 4], 'realpathSync 로 감싼 것 · fsp.mkdtemp 도 임시 폴더다');
  assert.deepEqual(bad(`const dir = ${MK};\nconst H = { wipe: () => ${RM('dir')}, where: () => dir };\n`), [2], '식은 쉼표에서 끝난다 — 다음 속성이 그 이름을 써도 정리다');
  assert.deepEqual(bad(`const d = ${MK};\ntry { process.once('exit', () => list[0] && ${RM('d')}); } catch { /* */ }\n`), [2], '식 안의 대괄호가 닫혀도 식은 끝나지 않는다');
  assert.deepEqual(bad(`const d = fs.realpathSync(await fsp.mkdtemp(p));\ntest('t', () => { ${RM('d')}; });\n`), [2], 'realpathSync(await fsp.mkdtemp(…))');
  // 그 자리에서 불리는 콜백은 함수 경계가 아니다 — 바깥 try 가 감싸고, 뒤 코드가 그 결과를 쓴다(2026-12-22 재반증: 화살표를 전부 경계로 봐서 생긴 오탐)
  assert.deepEqual(bad(`const d = ${MK};\ntry { [0].forEach(() => ${RM('d')}); } catch { /* */ }\ntry { [0].forEach(() => { ${RM('d')}; }); } catch { /* */ }\n`), [], '바로 불린다 — 바깥 try 가 감싼다');
  assert.deepEqual(bad(`test('t', async () => {\n  const d = ${MK};\n  try { await new Promise((r) => r(${RM('d')})); } catch { /* */ }\n});\n`), []);
  assert.deepEqual(bad(`test('t', async () => {\n  const d = ${MK};\n  await go(d).then(() => ${RM('d')});\n  assert.equal(fs.existsSync(d), false);\n});\n`), [], '뒤 코드가 지운 결과를 본다');
  assert.deepEqual(bad(`test('t', () => {\n  const d = ${MK};\n  [0].forEach(() => ${RM('d')});\n  [0].forEach(() => { ${RM('d')}; });\n});\n`), [4], '그 자리에서 불려도 감싸지 않은 마지막 정리는 잡는다(3행은 뒤에서 또 쓴다)');
  // 지우기가 던지는지를 시험하는 자리 — 감싸면 시험이 뜻을 잃는다
  assert.deepEqual(bad(`test('t', async () => {\n  const d = ${MK};\n  assert.doesNotThrow(() => ${RM('d')});\n});\ntest('u', async () => {\n  const d = ${MK};\n  assert.throws(() => { ${RM('d')}; }, /EBUSY/);\n  await assert.rejects(async () => ${RM('d')});\n});\n`), []);
  // 그 완화가 구멍이 되지 않게(3차 반증) — 기다리지 않는 then · catch · finally 는 바깥 try 가 감싸지 않고, 단언 콜백 안이라도 정리는 정리다
  for (const go of ['run(d).then(() => X)', 'return run(d).finally(() => X)', 'run(d).catch(() => { X; })', 'await a(); run(d).then(() => X)']) assert.deepEqual(bad(`test('t', async () => {\n  const d = ${MK};\n  try { ${go.replace('X', RM('d'))}; } catch { /* */ }\n});\n`), [3], go);
  assert.deepEqual(bad(`test('t', async () => {\n  const d = ${MK};\n  try { await run(d)\n    .then(() => ${RM('d')}); } catch { /* */ }\n});\n`), [], '기다리는 then 은 바깥 try 가 감싼다');
  assert.deepEqual(bad(`test('t', async () => {\n  await assert.rejects(async () => {\n    const d = ${MK};\n    try { await run(d); } finally { ${RM('d')}; }\n  }, /boom/);\n  const e = ${MK};\n  assert.doesNotThrow(() => { t.after(() => ${RM('e')}); });\n  const g = ${MK};\n  assert.throws(() => { run(g); ${RM('g')}; }, /boom/);\n});\n`), [4, 7, 9], '단언 콜백 안의 finally · 훅 · 다른 일 뒤');
  assert.deepEqual(bad(`test('t', () => {\n  const d = ${MK};\n  assert.equal(f(() => ${RM('d')}), 1);\n});\n`), [3], '던지는지를 시험하는 단언만 넘긴다');
  // 바깥 try 는 그 함수의 것이 아니다 · catch 없는 try 는 감싼 것이 아니다
  assert.deepEqual(bad(`const dir = ${MK};\ntry {\n  test('t', () => { ${RM('dir')}; });\n} catch { /* */ }\n`), [3]);
  assert.deepEqual(bad(`test('t', () => {\n  const dir = ${MK};\n  try { ${RM('dir')}; } finally { x(); }\n});\n`), [3]);
  // 주석 · 문자열 · 겹친 템플릿 · 정규식 안의 글자는 코드가 아니다
  assert.deepEqual(bad(`const dir = ${MK};\n// ${RM('dir')};\nconst s = \`\${a ? \`x \${b}) {\` : ''} ${RM('dir').replace(/'/g, '')}\`;\nconst q = (v) => \`"\${v.replace(/"/g, '""')}"\`;\nconst ok = (v) => { return /[",\\n\\r]/.test(v) ? 1 : 0; };\n`), []);
});

test('⑥ codeOnly — 길이 · 개행을 보존하고 괄호 짝이 맞는다(전 파일)', () => {
  const src = "const a = `x ${b ? `y ${c}` : 'z'} {`; // 주석 )\nconst r = /[`'\"]{/.test(a); /* } */ const s = 'it\\'s (';\n";
  const out = codeOnly(src);
  assert.equal(out.length, src.length); assert.equal(out.split('\n').length, src.split('\n').length);
  assert.equal(out.replace(/[^(){}]/g, ''), '()', `코드의 괄호만 남는다: ${JSON.stringify(out)}`);
  const odd = [];
  for (const f of fs.readdirSync(HERE).filter((x) => x.endsWith('.js'))) {
    const s = fs.readFileSync(path.join(HERE, f), 'utf8'); const c = codeOnly(s); const st = [];
    if (c.length !== s.length) { odd.push(`${f}(길이)`); continue; }
    for (const ch of c) { if ('([{'.includes(ch)) st.push(ch); else if (')]}'.includes(ch)) { if (st.pop() !== { ')': '(', ']': '[', '}': '{' }[ch]) { st.push('!'); break; } } }
    if (st.length) odd.push(f);
  }
  assert.deepEqual(odd, [], `괄호 짝이 맞지 않는다: ${odd.join(', ')}`);
});

/** ③ 판정(전 파일) — 늦은 최상위 await 가 있으면 { await: 그 줄(1부터), early: 그보다 앞에 등록된 루트 after 훅의 줄들, testsAfter: 그 뒤에 등록된 최상위 시험 수 }, 없으면 null. */
export function lateAwaitHooks(src) {
  const la = lastTopAwaitAfterFirstTest(src); if (la < 0) return null;
  const lines = codeOnly(src).split('\n'); const early = [];
  lines.forEach((l, i) => { if (i < la && /^(?:test\.)?after\(/.test(l)) early.push(i + 1); });
  const hooks = lines.filter((l) => /^(?:test\.)?after\(/.test(l)).length;
  const testsAfter = lines.slice(la + 1).filter((l) => /^(?:await\s+)?(?:test|describe|it|suite)(?:\.(?:skip|only|todo))?\(/.test(l)).length;
  return { await: la + 1, early, hooks, testsAfter };
}

/** ③ 판정(열린 서버) — 마지막 늦은 최상위 await 보다 **앞 문장**에서 연 파일 수명 서버 가운데 unref() 하지 않은 문장의 줄(1부터).
 *  파일 수명 서버 = 최상위 문장의 `.listen(`(루트 before 훅 포함). 도우미 함수 정의 · 시험 등록 · after 훅은 뺀다(그 안의 서버는 부른 시험이 닫는다).
 *  여는 문장이 곧 마지막 늦은 await 이면(`const srv = await new Promise(… listen …)`) 앞이 아니다 — 그 뒤에는 던질 await 가 없다. */
export function openBeforeLateAwait(src) {
  const la = lastTopAwaitAfterFirstTest(src); if (la < 0) return [];
  const lines = codeOnly(src).split('\n'); const out = [];
  // 정의(부를 때 연다) — 함수 · 화살표(인자가 여러 줄이거나 괄호를 담아도) · 함수식 · 클래스 · 시험 등록 · 시험마다 도는 훅
  const SKIP = /^(?:export\s+)?(?:async\s+)?(?:function|class)\b|^(?:export\s+)?(?:const|let|var)\s+[\w$]+\s*=\s*(?:(?:async\s*)?(?:\((?:[^()]|\([^()]*\))*\)|[\w$]+)\s*=>|(?:async\s+)?(?:function|class)\b(?![\s\S]*\}\s*\([^()]*\)\s*;?\s*$))|^(?:await\s+)?(?:test|it|describe|suite)(?:\.(?:skip|only|todo))?\(|^(?:test\.)?(?:after|afterEach|beforeEach)\(/;
  const LISTEN = /\.listen(?:\?\.)?\(/;
  for (let i = 0; i < la; i++) {
    if (!lines[i].trim()) continue;   // 최상위 문장 전부 — 문장 끝까지 한 번에 넘기므로 함수 안의 줄은 여기 오지 않는다
    let d = 0; let e = i;
    for (; e < lines.length; e++) { for (const ch of lines[e]) { if ('([{'.includes(ch)) d++; else if (')]}'.includes(ch)) d--; } if (d <= 0 && !/^[ \t]+\S/.test(lines[e + 1] || '')) break; }   // 들여 쓴 다음 줄은 같은 문장이 이어지는 것이다
    const text = lines.slice(i, e + 1).join('\n').trimStart();
    if (e < la && !SKIP.test(text) && LISTEN.test(text)) {
      const next = /^([\w$]+)(?:\.[\w$]+)*\.unref\(\)/.exec(lines[e + 1] || '');   // 다음 줄의 unref 는 **그 문장에 나온 이름**의 것이어야 한다
      const own = next && new RegExp(`(?<![\\w$.])${next[1].replace(/\$/g, '\\$')}(?![\\w$])`).test(text);
      if (!/\.unref\(\)/.test(text) && !own) out.push(i + 1);
    }
    i = e;
  }
  return out;
}

// 2026-12-22 작은 재현(node 22.23.5): 루트 after 훅은 '등록된 시험이 처음 모두 끝났을 때' **한 번** 돈다.
//   · 훅이 늦은 최상위 await 앞이면 — await 동안 앞 시험이 끝나 훅이 먼저 돈다(뒤 시험은 지워진 폴더 · 닫힌 서버를 만난다). 두 await 사이에 둬도 같다(마지막 await 뒤여야 한다).
//   · 훅을 마지막 await 뒤로 옮겼는데 **그 뒤에 시험이 없으면** — 훅이 돌지 않는다(서버를 닫는 훅이면 프로세스가 끝나지 않는다).
//   · 앞 시험이 await 보다 오래 돌면 드러나지 않는다 — 그래서 폴더 정리 훅 30개 파일(0열 await 28 + 0열이 아닌 await 2)이 그 꼴인 채로 통과하고 있었다(타이밍에 달린 흔들림).
//     폴더를 지우지 않는 훅(서버 닫기 · 시계 되돌리기) 6곳도 같은 꼴이었다 — 14개 파일은 await 를 첫 시험 앞으로 올리고, 훅 22개(21개 파일)는 마지막 늦은 await 뒤로 옮겼다.
//   이 판정의 한계(전 파일에서 어긋난 곳 0): 훅 · 시험 등록은 0열 줄만 본다(`if (…) { after(…) }` · for 안에서 등록 · 별칭은 못 본다) · 세미콜론 없는 꼴 · `c ? () => 1 : await g()` 의 await 는 놓칠 수 있다.
//   그래서 전 파일에 고정한다: 늦은 최상위 await 가 있는 파일의 루트 after 훅은 **모두** 마지막 늦은 await 뒤에 등록하고, 그 뒤에 시험이 하나 이상 있다.
// 2026-12-22 반증(같은 날): 훅을 await 뒤로 옮기기만 하면 **다른 실패 꼴**이 생긴다 — **시험이 하나라도 등록된 뒤** 최상위 await 가 던지면 node:test 가 그 거부를 루트 진단으로만 남기고 프로세스를 끝내지 않는데,
//   닫는 훅은 아직 등록 전이라 앞에서 연 서버가 이벤트 루프를 붙잡는다: 파일이 시한(120초)까지 멈추고 원인 오류 문구가 `test timed out` 에 묻힌다(13개 파일 실측 — 기준판은 0~11초 + 오류 문구).
//   첫 시험 **앞**의 await 가 던지면 그렇지 않다 — 등록된 시험이 없어 프로세스가 오류 문구와 함께 바로 끝난다(훅은 돌지 않는다 · 작은 재현 0.1초).
//   고치는 순서: ① 늦은 await 를 **첫 시험 앞으로 올린다**(import · 가짜 서버 준비 — 14개 파일. 그러면 늦은 await 가 없어 훅을 자원 만든 자리 바로 뒤에 둘 수 있고 두 실패 꼴이 모두 사라진다)
//   ② 올리지 않으면 훅은 마지막 늦은 await 뒤에 두고(훅 22개 · 21개 파일), 그 앞에서 연 서버는 여는 자리에서 `unref()` 한다 ③ 여는 것과 기다리는 것은 한 문장으로(rackR32fix1208).
//   '올릴 수 없다' 고 적기 전에 실제로 올려 돌려 볼 것 — 처음에 2개 파일(audit2742c · audit2744l)을 그렇게 적고 unref 로 때웠는데, 재반증이 올려 보니 그대로 통과했다.
//   전 파일 확인(변이): 늦은 await 가 남은 파일의 늦은 await **전부**(중간 것 포함) 앞에 `await Promise.reject(…)` 를 한 줄씩 넣어 '오류 문구와 함께 실패' 하는지 본다(멈춘 파일 0 · 느린 2개 파일은 긴 시한으로).
//   아래 '열린 서버' 검사가 보는 것은 최상위 문장(루트 before 훅 포함)에서 연 서버뿐이다. 못 보는 것: 도우미가 열고 루트 훅이 닫는 꼴(closers) · 시험 몸통에서 열고 루트 훅이 닫는 서버 ·
//   서버가 아닌 핸들(setInterval · dgram) · 같은 문장 안 타이머의 unref · unref 뒤 다시 ref — 위 변이로만 확인된다. 다음 줄 unref 의 이름이 그 문장에 나오기만 하면(서버가 아니어도) 통과한다.
//   잘못 잡을 수 있는 것(지금 전 파일에서 0): 객체 메서드 정의 · 열고 같은 문장에서 닫는 빈 포트 찾기 · 여는 중괄호를 다음 줄에 쓴 함수 · `export default function` · 기본값에 괄호가 두 겹인 화살표 · 맨 블록이나 for 안에서 등록한 시험 · 들여 쓰지 않은 사슬(`.listen(0)` 다음 줄의 `.unref()`).
test('③ 전 파일 — 늦은 최상위 await 가 있으면 루트 after 훅은 마지막 await 뒤에 등록하고, 그 뒤에 시험이 있다', () => {
  const early = []; const dead = [];
  for (const f of fs.readdirSync(HERE).filter((x) => x.endsWith('.test.js'))) {
    const r = lateAwaitHooks(fs.readFileSync(path.join(HERE, f), 'utf8'));
    if (!r || !r.hooks) continue;
    if (r.early.length) early.push(`${f}(훅 ${r.early.join(',')}행 < await ${r.await}행)`);
    if (!r.testsAfter) dead.push(`${f}(await ${r.await}행)`);
  }
  assert.deepEqual(early, [], `루트 after 훅이 늦은 최상위 await 보다 앞이다(앞 시험이 끝나면 훅이 먼저 돈다) — 늦은 await 를 첫 시험 앞으로 올릴 것(권장). 올리지 않으면 훅을 마지막 늦은 await 바로 뒤로 옮기고 그 앞에서 연 서버는 unref(): ${early.join(', ')}`);
  assert.deepEqual(dead, [], `마지막 늦은 최상위 await 뒤에 시험이 없다(그 뒤에 등록한 훅은 돌지 않고, 앞에 두면 먼저 돈다 — await 를 시험 앞으로 올릴 것): ${dead.join(', ')}`);
});

test('③ 전 파일 — 늦은 최상위 await 앞에서 연 서버는 unref 한다(그 await 가 던지면 닫는 훅이 등록 전이라 파일이 시한까지 멈춘다)', () => {
  const open = [];
  for (const f of fs.readdirSync(HERE).filter((x) => x.endsWith('.test.js'))) {
    const o = openBeforeLateAwait(fs.readFileSync(path.join(HERE, f), 'utf8'));
    if (o.length) open.push(`${f}(${o.join(',')}행)`);
  }
  assert.deepEqual(open, [], `늦은 최상위 await 앞에서 연 서버를 unref 하지 않았다 — 늦은 await 를 첫 시험 앞으로 올리거나(권장 · 닫는 훅은 여는 자리 바로 뒤에), 여는 문장 다음 줄에 srv.unref(): ${open.join(', ')}`);
});

test('③ 열린 서버 판정 자체 — 최상위 문장 · 루트 before 훅에서 연 서버를 잡고, 도우미 · 시험 몸통 · unref 한 것 · 여는 문장이 곧 마지막 await 인 것은 넘긴다', () => {
  const T1 = "test('a', () => {});\n"; const AW = "const m = await import('x');\n"; const HK = "after(() => srv.close());\n";
  const L1 = "const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });\n";
  assert.deepEqual(openBeforeLateAwait(`${L1}${T1}${AW}${HK}${T1}`), [1], '첫 시험 앞에서 열고 늦은 await 뒤에 훅');
  assert.deepEqual(openBeforeLateAwait(`const srv = app.listen(0, '127.0.0.1');\n${T1}${AW}${T1}`), [1], 'await 없이 연 것');
  assert.deepEqual(openBeforeLateAwait(`const srv = await new Promise((r) => {\n  const s = app.listen(0, () => r(s));\n});\n${T1}${AW}${T1}`), [1], '여러 줄 문장');
  assert.deepEqual(openBeforeLateAwait(`let srv;\nbefore(async () => {\n  srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });\n});\n${T1}${AW}${HK}${T1}`), [2], '루트 before 훅');
  assert.deepEqual(openBeforeLateAwait(`${T1}${L1}${AW}${HK}${T1}`), [2], '늦게 열었어도 그 뒤에 await 가 또 있다');
  assert.deepEqual(openBeforeLateAwait(`const srv = http.createServer(app)\n  .listen(0, '127.0.0.1');\n${T1}${AW}${T1}`), [1], '들여 쓴 다음 줄로 이어지는 문장');
  assert.deepEqual(openBeforeLateAwait(`${L1}keepAlive.unref();\n${T1}${AW}${T1}`), [1], '다음 줄이 다른 객체의 unref');
  assert.deepEqual(openBeforeLateAwait(`{\n  srv = http.createServer().listen(0);\n}\n(async () => {\n  s2 = app.listen(0);\n})();\n[a, b] = [app.listen(0), 1];\n${T1}${AW}${T1}`), [1, 4, 7], '맨 블록 · 즉시 실행 함수 · 구조 분해 대입 — 여는 문장의 첫 줄');
  assert.deepEqual(openBeforeLateAwait(`const srv = http.createServer();\nsrv.listen?.(0);\n${T1}${AW}${T1}`), [2], '선택 호출');
  assert.deepEqual(openBeforeLateAwait(`const srv = http.createServer();\n\n  srv.listen(0);\n;(() => { s2.listen(0); })();\n!function () { s3.listen(0); }();\n\n  function mk() { return app.listen(0); }\n${T1}${AW}${T1}`), [3, 4, 5], '빈 줄 뒤 들여 쓴 줄 · 세미콜론 · 느낌표로 시작하는 문장(들여 쓴 정의는 아니다)');
  assert.deepEqual(openBeforeLateAwait(`const srv = function () { return app.listen(0); }();\nconst s2 = (() => { return app.listen(0); })();\n${T1}${AW}${T1}`), [1, 2], '그 자리에서 부른 함수식');
  // 넘긴다
  assert.deepEqual(openBeforeLateAwait(`const start = async function () {\n  return app.listen(0);\n};\nconst go = async (port = Number(process.env.P)) => app.listen(port);\nconst go2 = (\n  a,\n  b,\n) => a.listen(b);\nconst K = class {\n  open() { this.s = app.listen(0); }\n};\n${T1}${AW}${T1}`), [], '정의만 한다 — 함수식 · 인자에 괄호 · 인자가 여러 줄 · 클래스 식');
  assert.deepEqual(openBeforeLateAwait(`${L1}srv.unref();   // 설명\n${T1}${AW}${HK}${T1}`), [], '다음 줄에서 unref');
  assert.deepEqual(openBeforeLateAwait(`const srv = app.listen(0).unref();\n${T1}${AW}${T1}`), [], '같은 문장에서 unref');
  assert.deepEqual(openBeforeLateAwait(`${AW}${L1}${HK}${T1}${T1}`), [], '늦은 await 가 없다(첫 시험 앞으로 올린 꼴)');
  assert.deepEqual(openBeforeLateAwait(`${T1}${AW}${L1}${HK}${T1}`), [], '여는 문장이 곧 마지막 늦은 await');
  assert.deepEqual(openBeforeLateAwait(`${T1}${AW}const srv =\n  await new Promise((r) => { const s = app.listen(0, () => r(s)); });\n${HK}${T1}`), [], '여는 문장이 곧 마지막 늦은 await — await 가 둘째 줄');
  assert.deepEqual(openBeforeLateAwait(`const mk = async () => { const s = http.createServer(); await new Promise((r) => s.listen(0, r)); return s; };\nasync function mk2() {\n  const s = app.listen(0);\n  return s;\n}\n${T1}${AW}${T1}`), [], '도우미 정의');
  assert.deepEqual(openBeforeLateAwait(`test('a', async () => {\n  const s = app.listen(0);\n  s.close();\n});\n${AW}${T1}`), [], '시험 몸통');
  assert.deepEqual(openBeforeLateAwait(`// app.listen(0);\nconst s = 'x.listen(';\n${T1}${AW}${T1}`), [], '주석 · 문자열');
});

test('③ 전 파일 판정 자체 — 앞선 훅 · 두 await 사이의 훅 · 뒤에 시험이 없는 꼴을 잡는다', () => {
  const T1 = "test('a', () => {});\n"; const AW = "const m = await import('x');\n"; const HK = "after(() => { rm(); });\n";
  assert.equal(lateAwaitHooks(`${HK}${AW}${T1}`), null, '첫 시험 앞의 await 는 늦은 await 가 아니다');
  assert.deepEqual(lateAwaitHooks(`${HK}${T1}${AW}${T1}`), { await: 3, early: [1], hooks: 1, testsAfter: 1 });
  assert.deepEqual(lateAwaitHooks(`${T1}${AW}test.${HK}${T1}${AW}${T1}`), { await: 5, early: [3], hooks: 1, testsAfter: 1 }, '두 await 사이');
  assert.deepEqual(lateAwaitHooks(`${T1}${AW}${HK}${T1}`), { await: 2, early: [], hooks: 1, testsAfter: 1 });
  assert.deepEqual(lateAwaitHooks(`${T1}${AW}${HK}`), { await: 2, early: [], hooks: 1, testsAfter: 0 }, '뒤에 시험이 없다');
  assert.deepEqual(lateAwaitHooks(`${T1}${AW}test('t', (t) => {\n  t.after(() => {});\n});\n`), { await: 2, early: [], hooks: 0, testsAfter: 1 }, '시험 안의 훅은 루트 훅이 아니다');
  assert.deepEqual(lateAwaitHooks(`// after(() => {});\nconst s = \`\nafter(() => {});\n\`;\n${T1}${AW}${T1}`).early, [], '주석 · 템플릿 안의 0열 글자는 훅이 아니다');
});

test('③ 판정 자체 — 함수 밖의 늦은 await 를 잡고(0열이 아니어도), 함수 안 · 첫 시험 앞의 await 는 보지 않는다', () => {
  assert.equal(lastTopAwaitAfterFirstTest("const a = await import('x');\ntest('t', () => {});\n"), -1);
  assert.equal(lastTopAwaitAfterFirstTest("test('t', () => {});\nasync function f() {\n  const b = await g();\n}\n"), -1, '함수 안');
  assert.equal(lastTopAwaitAfterFirstTest("test('t', async () => {\n  if (x) { await g(); }\n});\n"), -1, '시험 몸통 안');
  assert.equal(lastTopAwaitAfterFirstTest("test('t', () => {});\nconst f = async (o = {}) => g({ a: 1 }, await h(o));\nconst p = xs.map(async (x) =>\n  await f(x));\nclass A { async m() { await z(); } }\n"), -1, '식 하나짜리 화살표 · 메서드 안');
  // 0열이 아니어도 함수 밖이면 최상위다(2026-12-22 — bareosPolicy2839 · audit2629d 가 이 꼴로 빠져 있었다)
  assert.equal(lastTopAwaitAfterFirstTest("test('t', () => {});\nlet m = null;\nm = await import('x');\n"), 2, '선언 없는 대입');
  assert.equal(lastTopAwaitAfterFirstTest("test('t', () => {});\ntest('u', { skip: await probe() }, () => {});\n"), 1, '시험 옵션 안');
  assert.equal(lastTopAwaitAfterFirstTest("test('t', () => {});\nconst cfg = {\n  a: await f(),\n};\n"), 2, '여러 줄 문장 안');
  assert.equal(lastTopAwaitAfterFirstTest("test('t', () => {});\nif (ok) {\n  try { await f(); } catch { /* */ }\n}\n"), 2, 'if · try 블록은 함수가 아니다');
  assert.equal(lastTopAwaitAfterFirstTest("test('t', () => {});\nfor await (const x of y) {\n  await z(x);\n}\n"), 2, 'for await 블록은 함수가 아니다');
  assert.equal(lastTopAwaitAfterFirstTest("test('t', () => {});\nconst f = () => 1,\n  g = await h();\n"), 2, '식 하나짜리 화살표는 쉼표에서 끝난다');
  assert.equal(lastTopAwaitAfterFirstTest("test('t', () => {});\nconst f = async () => 1;\nawait f();\n"), 2, '끝난 화살표 식 뒤');
  assert.equal(lastTopAwaitAfterFirstTest("test('t', () => {});\nconst backup = await import('y');\ntest('u', () => {});\n"), 1);
  assert.equal(lastTopAwaitAfterFirstTest("test('t', () => {});\nawait new Promise((r) => setTimeout(r, 1));\n"), 1);
  assert.equal(lastTopAwaitAfterFirstTest("test.after(() => {});\nconst c = await g();\ntest('t', () => {});\n"), -1);
  // 자식 스크립트 템플릿 안의 0열 await 는 최상위가 아니다(veeam2762b 실측 오탐) · 정규식 안의 백틱이 템플릿을 열지 않는다
  assert.equal(lastTopAwaitAfterFirstTest("test('t', () => {\n  const s = `\nconst P = await import(R);\n`;\n});\n"), -1);
  assert.equal(lastTopAwaitAfterFirstTest("test('t', () => { assert.match(x, /[`]/); });\nconst d = await h();\n"), 1);
  // 주석 안의 await 는 보지 않는다
  assert.equal(lastTopAwaitAfterFirstTest("test('t', () => {});\n// await 는 여기 없다\n"), -1);
});
