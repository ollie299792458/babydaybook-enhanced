import "./styles.css";
import {
  buildNapSettingAdvisor,
  computeFeedingEfficiencyComparison,
  DEFAULT_NAP_CONSOLIDATION_RULES,
  formatHourClock,
  summarizeBreastPreference,
  summarizeNightTrainer,
} from "./analytics";
import {
  ACTOGRAM_LAYER_DEFS,
  cssVar,
  escapeHtml,
  formatHours,
  renderActogram,
  renderBedtimeTrendChart,
  renderBottleUptakeChart,
  renderBreastPreferenceMixChart,
  renderBreastPreferenceTrendChart,
  renderDualLineChart,
  renderExerciseChart,
  renderFeedIntervalChart,
  renderGrowthWhoChart,
  renderLatchDurationChart,
  renderLongestStretchChart,
  renderNapCountTrendChart,
  renderNapSettingDistChart,
  renderNightTrainerChart,
  renderStackedBarChart,
  renderWeightVelocityChart,
  setTooltipElement,
  type WeightSourceFilter,
} from "./charts";
import { analyzeSqliteBytes } from "./dbLoader";
import {
  estimatePercentileForStandard,
  GROWTH_STANDARDS,
  type CentileDisplayMode,
  type GrowthStandardId,
} from "./growthStandards";
import type {
  AnalyticsResult,
  GrowthMetricKey,
  NapConsolidationRules,
  NapSettingAdvisorData,
  NightTrainerScope,
} from "./types";

type TabId = "rhythm" | "sleep" | "feeding" | "growth" | "activities";
type RangeFilter = "all" | "30" | "14";
type DayNightMetric = "count" | "duration";

const savedStd = (localStorage.getItem("bd_growth_standard") || "uk-who-infant") as GrowthStandardId;
const savedCentileMode = (localStorage.getItem("bd_centile_mode") || "standard+deciles") as CentileDisplayMode;
const savedBfCompareDate = localStorage.getItem("bd_bf_compare_date") || null;

const state: {
  data: AnalyticsResult | null;
  range: RangeFilter;
  activeTab: TabId;
  showMilestones: boolean;
  growthMetric: GrowthMetricKey;
  weightSource: WeightSourceFilter;
  growthStandard: GrowthStandardId;
  centileMode: CentileDisplayMode;
  dayNightMetric: DayNightMetric;
  napRules: NapConsolidationRules;
  bfCompareDate: string | null;
  nightScope: NightTrainerScope;
  nightTargetOverrideH: number | null;
  bedtimeTargetH: number;
  actogramLayers: Set<string>;
} = {
  data: null,
  range: "all",
  activeTab: "rhythm",
  showMilestones: true,
  growthMetric: "weight",
  weightSource: "all",
  growthStandard: GROWTH_STANDARDS[savedStd] ? savedStd : "uk-who-infant",
  centileMode: ["standard+deciles", "standard", "deciles"].includes(savedCentileMode)
    ? savedCentileMode
    : "standard+deciles",
  dayNightMetric: "count",
  napRules: { ...DEFAULT_NAP_CONSOLIDATION_RULES },
  bfCompareDate: savedBfCompareDate && /^\d{4}-\d{2}-\d{2}$/.test(savedBfCompareDate) ? savedBfCompareDate : null,
  nightScope: "whole_night",
  nightTargetOverrideH: null,
  bedtimeTargetH: 22,
  actogramLayers: new Set([
    "sleeping",
    "breastfeeding",
    "bottle",
    "diaper_change",
    "walking_outside",
    "tummy_time",
  ]),
};

function sliceByRange<T>(arr: T[]): T[] {
  if (state.range === "all") return arr;
  return arr.slice(-Number(state.range));
}

function setText(id: string, text: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function getEl(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Element #${id} not found`);
  return el;
}

function renderHeaderAndSummary(): void {
  const data = state.data;
  if (!data) return;
  const { meta, kpis, insights } = data;

  setText("babyName", meta.baby_name);
  setText("avatarBadge", (meta.baby_name || "B").slice(0, 1));
  setText("ageBadge", `${meta.age_days} days (${meta.age_weeks} wks)`);
  setText(
    "metaSubtitle",
    `${meta.first_date} → ${meta.last_date} · ${kpis.total_actions.toLocaleString()} logged events · Source: ${meta.db_file}`
  );
  const [dStart, dEnd] = meta.daytime_range.split("-");
  setText("nightWindowLabel", `${dEnd}–${dStart}`);

  const longestH = (kpis.longest_sleep_ever.dur_min / 60).toFixed(1);
  const cards = [
    {
      label: "Current Weight",
      value: kpis.latest_weight_kg ? `${kpis.latest_weight_kg} kg` : "—",
      sub: kpis.latest_weight_pct
        ? `WHO p${kpis.latest_weight_pct} · +${kpis.weight_gain_from_birth_kg} kg since birth`
        : "No weight entries",
    },
    {
      label: "Calibrated Gain Rate",
      value:
        kpis.recent_gain_g_day != null
          ? kpis.recent_gain_error_g_day != null
            ? `${kpis.recent_gain_g_day} ± ${kpis.recent_gain_error_g_day} g/d`
            : `${kpis.recent_gain_g_day} g/day`
          : "—",
      sub: kpis.recent_gain_label || "Health Visitor trend",
    },
    {
      label: "7-Day Avg Sleep",
      value: `${kpis.avg7_sleep_h} h/day`,
      sub: `7d avg longest stretch: ${kpis.avg7_longest_stretch_h} h`,
    },
    {
      label: "Record Sleep Stretch",
      value: `${longestH} h`,
      sub: kpis.longest_sleep_ever.date || "—",
    },
    {
      label: "7-Day Avg Feeds",
      value: `${kpis.avg7_feeds_day} /day`,
      sub: "Breastfeeding + bottle sessions",
    },
    {
      label: "Vitamin D Adherence",
      value: `${kpis.vitd_adherence_pct}%`,
      sub: `${kpis.vitd_days}/${kpis.days_tracked} days · Streak: ${kpis.vitd_streak}d`,
    },
  ];

  getEl("kpiGrid").innerHTML = cards
    .map(
      (c) => `
    <div class="kpi-card">
      <div class="kpi-label">${escapeHtml(c.label)}</div>
      <div class="kpi-value">${escapeHtml(c.value)}</div>
      <div class="kpi-sub">${escapeHtml(c.sub)}</div>
    </div>`
    )
    .join("");

  getEl("insightsStrip").innerHTML = insights
    .map(
      (ins) => `
    <div class="insight-card">
      <div class="insight-head">
        <span class="insight-title">${escapeHtml(ins.title)}</span>
        <span class="insight-badge">${escapeHtml(ins.badge)}</span>
      </div>
      <p class="insight-text">${escapeHtml(ins.text)}</p>
    </div>`
    )
    .join("");
}

function renderActogramLayerPills(): void {
  const container = getEl("actogramLayers");
  container.innerHTML = ACTOGRAM_LAYER_DEFS.map((d) => {
    const active = state.actogramLayers.has(d.key) ? "active" : "";
    return `<button type="button" class="layer-pill ${active}" data-layer="${d.key}" style="color:${active ? d.color : ""}">
      <i class="dot" style="background:${d.color}"></i>${escapeHtml(d.label)}
    </button>`;
  }).join("");

  container.querySelectorAll<HTMLButtonElement>(".layer-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.layer;
      if (!k || !state.data) return;
      if (state.actogramLayers.has(k)) state.actogramLayers.delete(k);
      else state.actogramLayers.add(k);
      renderActogramLayerPills();
      renderActogram(
        "actogramCanvas",
        sliceByRange(state.data.actogram),
        state.data.meta.daytime_range,
        state.actogramLayers,
        state.showMilestones
      );
    });
  });
}

function syncNapRuleControls(): void {
  const nightSel = getEl("napNightContGap") as HTMLSelectElement;
  const gapSel = getEl("napMergeGap") as HTMLSelectElement;
  const minSel = getEl("napMinDur") as HTMLSelectElement;
  const exclChk = getEl("napExclBedtime") as HTMLInputElement;
  nightSel.value = String(state.napRules.night_continuation_gap_min);
  gapSel.value = String(state.napRules.merge_gap_min);
  minSel.value = String(state.napRules.min_nap_min);
  exclChk.checked = state.napRules.exclude_bedtime_onset;

  const isSmart =
    state.napRules.night_continuation_gap_min ===
      DEFAULT_NAP_CONSOLIDATION_RULES.night_continuation_gap_min &&
    state.napRules.merge_gap_min === DEFAULT_NAP_CONSOLIDATION_RULES.merge_gap_min &&
    state.napRules.min_nap_min === DEFAULT_NAP_CONSOLIDATION_RULES.min_nap_min &&
    state.napRules.exclude_bedtime_onset === DEFAULT_NAP_CONSOLIDATION_RULES.exclude_bedtime_onset;
  const isRaw =
    state.napRules.night_continuation_gap_min === 0 &&
    state.napRules.merge_gap_min === 0 &&
    state.napRules.min_nap_min === 0 &&
    !state.napRules.exclude_bedtime_onset;

  getEl("napPresetSmart").classList.toggle("active", isSmart);
  getEl("napPresetRaw").classList.toggle("active", isRaw);
}

function getActiveNapAdvisor(): NapSettingAdvisorData | null {
  const data = state.data;
  if (!data) return null;
  const base = data.sleep.nap_advisor;
  const rulesMatchDefault =
    state.napRules.night_continuation_gap_min === base.rules.night_continuation_gap_min &&
    state.napRules.merge_gap_min === base.rules.merge_gap_min &&
    state.napRules.min_nap_min === base.rules.min_nap_min &&
    state.napRules.exclude_bedtime_onset === base.rules.exclude_bedtime_onset;
  if (state.range === "all" && rulesMatchDefault) {
    return base;
  }
  return buildNapSettingAdvisor(sliceByRange(data.sleep.daily), {
    configuredAppNapCount: base.configured_app_nap_count,
    daytimeRange: base.daytime_range,
    dayStartHour: base.day_start_hour,
    dayEndHour: base.day_end_hour,
    lastDate: base.last_date,
    lastDateIsPartial: base.last_date_is_partial,
    rules: state.napRules,
  });
}

function formatNapActionHeadline(
  rec: number,
  configured: number | null,
  action: NapSettingAdvisorData["action"]
): string {
  if (configured === null) return `Set Nap Count to ${rec}`;
  if (action === "keep") return `Keep at ${rec}`;
  if (action === "raise") return `Raise: ${configured} → ${rec}`;
  return `Lower: ${configured} → ${rec}`;
}

function renderNapAdvisorOnly(): void {
  const adv = getActiveNapAdvisor();
  if (!adv) return;

  const appCfg = adv.configured_app_nap_count;
  const rec = adv.recommended_nap_count;
  const rawRec = adv.raw_recommended_nap_count;
  const isTrueChange = adv.action === "raise" || adv.action === "lower";
  const isRawChange = adv.raw_action === "raise" || adv.raw_action === "lower";

  const dayStartStr = formatHourClock(adv.day_start_hour);
  const dayEndStr = formatHourClock(adv.day_end_hour);
  setText("napExclBedtimeLabel", `Exclude bedtime onset (≥${dayEndStr})`);

  const trueHeadline = formatNapActionHeadline(rec, appCfg, adv.action);
  const rawHeadline = formatNapActionHeadline(rawRec, appCfg, adv.raw_action);

  let trendBadge = "Stable schedule";
  if (adv.trend_delta !== null) {
    if (adv.trend_delta <= -0.4) {
      trendBadge = `Consolidating (${adv.trend_delta} vs prior 7d)`;
    } else if (adv.trend_delta >= 0.4) {
      trendBadge = `Upward shift (+${adv.trend_delta} vs prior 7d)`;
    } else {
      trendBadge = `Steady (7d avg ${adv.recent7_avg} vs ${adv.prior7_avg})`;
    }
  }

  const rangeLabel =
    state.range === "14" ? "Last 14d" : state.range === "30" ? "Last 30d" : "All Time";
  const hasRules =
    adv.rules.night_continuation_gap_min > 0 ||
    adv.rules.merge_gap_min > 0 ||
    adv.rules.min_nap_min > 0 ||
    adv.rules.exclude_bedtime_onset;
  const rulePhrases: string[] = [];
  if (adv.rules.night_continuation_gap_min > 0) {
    rulePhrases.push(
      `excluding post-${dayStartStr} night continuations (≤${adv.rules.night_continuation_gap_min}m wake)`
    );
  }
  if (adv.rules.merge_gap_min > 0) {
    rulePhrases.push(`merging sleeps ≤${adv.rules.merge_gap_min}m apart`);
  }
  if (adv.rules.min_nap_min > 0) {
    rulePhrases.push(`filtering <${adv.rules.min_nap_min}m micro-dozes`);
  }
  if (adv.rules.exclude_bedtime_onset) {
    rulePhrases.push(`excluding bedtime onset (≥${dayEndStr})`);
  }
  const trueReason = hasRules
    ? `${rangeLabel} (${adv.window_days}d): ${adv.consolidated_avg}/day (median ${adv.consolidated_median}, mode ${adv.consolidated_mode}) after ${rulePhrases.join(", ")}.`
    : `${rangeLabel} (${adv.window_days}d): ${adv.consolidated_avg}/day (median ${adv.consolidated_median}, mode ${adv.consolidated_mode}) with no cleanup rules applied.`;

  const rawDiff = Math.round((adv.raw_avg - adv.consolidated_avg) * 10) / 10;
  const diffLabel = rawDiff > 0 ? `+${rawDiff}/day vs True` : "Same as True";
  const rawReason = `${rangeLabel} (${adv.window_days}d): ${adv.raw_avg}/day (median ${adv.raw_median}, mode ${adv.raw_mode}) logged inside app daytime range ${adv.daytime_range}.`;

  getEl("napSettingBanner").innerHTML = `
    <div class="nap-banner ${isTrueChange ? "nap-banner-change" : ""}">
      <div class="nap-banner-head">
        <div>
          <div class="nap-banner-kicker">True Naps (Consolidated)</div>
          <div class="nap-banner-title">${escapeHtml(trueHeadline)}</div>
        </div>
        <span class="insight-badge">${escapeHtml(trendBadge)}</span>
      </div>
      <p class="nap-banner-reason">${escapeHtml(trueReason)}</p>
    </div>
    <div class="nap-banner ${isRawChange ? "nap-banner-change" : ""}">
      <div class="nap-banner-head">
        <div>
          <div class="nap-banner-kicker">Raw / App-Counted Naps</div>
          <div class="nap-banner-title">${escapeHtml(rawHeadline)}</div>
        </div>
        <span class="insight-badge">${escapeHtml(diffLabel)}</span>
      </div>
      <p class="nap-banner-reason">${escapeHtml(rawReason)}</p>
    </div>`;

  const dws = adv.daytime_window_stats;
  const wakeMedStr = dws.wake_median_h !== null ? formatHourClock(dws.wake_median_h) : "—";
  const bedMedStr = dws.bed_median_h !== null ? formatHourClock(dws.bed_median_h) : "—";
  const actualRangeVal =
    dws.wake_median_h !== null && dws.bed_median_h !== null
      ? `${wakeMedStr}–${bedMedStr}`
      : adv.daytime_range;
  const suggestedStr = dws.suggested_range;
  const rangeSub =
    suggestedStr && suggestedStr !== adv.daytime_range
      ? `App: ${adv.daytime_range} · Try ${suggestedStr}`
      : `Matches app (${adv.daytime_range})`;

  getEl("napHelpPopover").innerHTML = `
    <h4>Which setting should I use?</h4>
    <ul>
      <li><strong>True Naps (${rec}):</strong> Best for accurate <em>wake-window spacing</em>. Stops split naps, short micro-dozes, and post-${escapeHtml(dayStartStr)} morning resettles from shrinking predicted wake windows.</li>
      <li><strong>Raw / App-Counted (${rawRec}):</strong> Matches Baby Daybook's on-screen <em>&ldquo;Nap X of N&rdquo;</em> counter, which ticks up for every sleep starting inside <code>${escapeHtml(adv.daytime_range)}</code>.</li>
      <li><strong>Daytime Range (${escapeHtml(adv.daytime_range)} vs actual ${escapeHtml(actualRangeVal)}):</strong>${
        suggestedStr && suggestedStr !== adv.daytime_range
          ? ` Shifting the app's daytime range toward <code>${escapeHtml(suggestedStr)}</code> stops morning resettles from being counted as Nap 1 — without inflating Nap count.`
          : ` Your app's daytime range already aligns closely with actual wake/bedtime median.`
      }</li>
    </ul>
    <p class="nap-pop-note"><strong>Note:</strong> Baby Daybook exports only the current <code>daytime_range</code> and <code>sleep_prediction_nap_count</code> in each <code>.db</code> backup (no setting history log inside a single file), so actual wake/bedtimes above are inferred directly from logged sleeps in the selected range.</p>`;

  const typicalRangeTitle = `${rangeLabel} Typical Range (${adv.window_days}d)`;
  const cleanupCount =
    adv.total_dropped_night_continuation +
    adv.total_merged_fragments +
    adv.total_dropped_micro +
    adv.total_dropped_bedtime;

  getEl("napPredictorKpis").innerHTML = `
    <div class="mini-stat">
      <div class="label">Daytime Range (App vs Actual)</div>
      <div class="val" style="color:${suggestedStr && suggestedStr !== adv.daytime_range ? "#d97706" : "var(--accent)"}">${escapeHtml(actualRangeVal)}</div>
      <div class="label">${escapeHtml(rangeSub)}</div>
    </div>
    <div class="mini-stat">
      <div class="label">True vs Raw Avg</div>
      <div class="val">${adv.consolidated_avg} / day</div>
      <div class="label">Raw logged: ${adv.raw_avg} / day</div>
    </div>
    <div class="mini-stat">
      <div class="label">${escapeHtml(typicalRangeTitle)}</div>
      <div class="val">${Math.round(adv.consolidated_p25)}–${Math.round(adv.consolidated_p75)} naps</div>
      <div class="label">True med ${adv.consolidated_median} · Raw med ${adv.raw_median}</div>
    </div>
    <div class="mini-stat">
      <div class="label">Naps Cleaned Up</div>
      <div class="val">${cleanupCount}</div>
      <div class="label">${adv.total_dropped_night_continuation} night cont. · ${adv.total_merged_fragments} merged · ${adv.total_dropped_micro} micro · ${adv.total_dropped_bedtime} bedtime</div>
    </div>`;

  renderNapSettingDistChart("napProbCanvas", adv.distribution, appCfg, rec);
  renderNapCountTrendChart("napTrendCanvas", adv.daily, appCfg, rec);

  const cleanupWrap = getEl("napCleanupWrap");
  if (!adv.recent_cleanup_examples.length) {
    cleanupWrap.hidden = true;
  } else {
    cleanupWrap.hidden = false;
    const rowsHtml = adv.recent_cleanup_examples
      .map(
        (d) => `
          <tr>
            <td>${escapeHtml(d.date)}</td>
            <td><strong>${d.raw_count} → ${d.consolidated_count}</strong></td>
            <td>${escapeHtml(d.notes.join(" · "))}</td>
          </tr>`
      )
      .join("");
    getEl("napCleanupTable").innerHTML = `
      <table class="assessment-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Raw → True Naps</th>
            <th>Consolidation Details</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>`;
  }
}

function fmtMinDurH(h: number): string {
  const hrs = Math.floor(h);
  const mins = Math.round((h - hrs) * 60);
  if (mins === 60) return `${hrs + 1}h 00m`;
  return `${hrs}h ${String(mins).padStart(2, "0")}m`;
}

function renderNightTrainerOnly(): void {
  const data = state.data;
  if (!data) return;
  const nt = data.sleep.night_trainer;
  const nightsSlice = sliceByRange(nt.nights);
  const dnSlice = sliceByRange(data.feeding.day_night_daily);
  const summary = summarizeNightTrainer(nt, nightsSlice, {
    scope: state.nightScope,
    targetOverrideH: state.nightTargetOverrideH,
    dayNightDailySlice: dnSlice,
  });

  const bannerEl = getEl("nightTrainerBanner");
  const isStepUp = summary.readiness === "step_up";
  const isEase = summary.readiness === "ease";
  bannerEl.classList.toggle("nap-banner-change", isEase);

  const scopeLabel =
    state.nightScope === "first_stretch" ? "First Stretch (after bedtime)" : "Whole Night (bedtime–08:00)";
  const badgeText = isStepUp
    ? "Ready to Step Up"
    : isEase
      ? "Ease / Hold"
      : "Hold Steady";
  const overrideNote =
    state.nightTargetOverrideH !== null
      ? ` (testing ${fmtMinDurH(state.nightTargetOverrideH)} override)`
      : "";
  const wText =
    summary.est_weight_kg !== null
      ? `Est. weight ~${summary.est_weight_kg} kg (+${summary.weight_gain_g_day} g/d) caps max unbroken stretch at ~${summary.weight_max_stretch_h}h.`
      : `Max stretch cap defaulted to ~${summary.weight_max_stretch_h}h.`;

  bannerEl.innerHTML = `
    <div class="nap-banner-head">
      <div>
        <div class="nap-banner-kicker">${escapeHtml(scopeLabel)}${escapeHtml(overrideNote)}</div>
        <div class="nap-banner-title">Recommended Min Time: ${fmtMinDurH(summary.recommended_min_h)}</div>
      </div>
      <span class="insight-badge">${escapeHtml(badgeText)}</span>
    </div>
    <p class="nap-banner-reason">${escapeHtml(summary.readiness_reason)} ${escapeHtml(wText)}</p>`;

  const wb = summary.wake_buckets;
  const medWakeStr =
    summary.median_pre_feed_wake_min !== null ? `${summary.median_pre_feed_wake_min}m` : "—";
  const tankSub = `${summary.tank_up_nights}/${summary.total_nights} nights had tank-up`;

  const paceLabel =
    summary.readiness === "step_up"
      ? `+30m every ${summary.projection_step_days}d`
      : `+15m every ${summary.projection_step_days}d`;

  const latestStretchSub =
    summary.latest_min_gap_h !== null && summary.latest_max_gap_h !== null
      ? `Latest: min ${fmtMinDurH(summary.latest_min_gap_h)} · best ${fmtMinDurH(summary.latest_max_gap_h)}`
      : `${summary.compliant_feeds}/${summary.total_feeds} feeds ≥ target`;

  getEl("nightTrainerKpis").innerHTML = `
    <div class="mini-stat">
      <div class="label">Active Min Target</div>
      <div class="val" style="color:${isStepUp ? "var(--accent)" : isEase ? "#d97706" : "var(--text)"}">${fmtMinDurH(summary.target_min_h)}</div>
      <div class="label">Recommended: ${fmtMinDurH(summary.recommended_min_h)} · ${escapeHtml(paceLabel)}</div>
    </div>
    <div class="mini-stat">
      <div class="label">Night Compliance</div>
      <div class="val">${summary.compliance_pct}%</div>
      <div class="label">${summary.compliant_feeds}/${summary.total_feeds} feeds &ge; target · ${escapeHtml(latestStretchSub)}</div>
    </div>
    <div class="mini-stat">
      <div class="label">Pre-Feed Wake Effort</div>
      <div class="val">Med ${medWakeStr}</div>
      <div class="night-wake-row">
        <span class="night-wake-pill">0–5m: ${wb.calm_0_5m}</span>
        <span class="night-wake-pill">6–20m: ${wb.soothed_6_20m}</span>
        <span class="night-wake-pill">&gt;20m: ${wb.long_over_20m}</span>
        <span class="night-wake-pill">Early: ${wb.early_under_target}</span>
      </div>
    </div>
    <div class="mini-stat">
      <div class="label">Weight Cap &amp; Tank-Up</div>
      <div class="val">Max ~${summary.weight_max_stretch_h}h</div>
      <div class="label">Pre-22:00 tank-up: ${summary.tank_up_pct}% (${escapeHtml(tankSub)})</div>
    </div>`;

  renderNightTrainerChart("nightTrainerCanvas", nightsSlice, summary);

  // Lower-priority Daytime <=2h Impact card
  const di = summary.daytime_impact;
  const fmtPair = (feeds: number | null, gapH: number | null, count: number) =>
    count === 0
      ? `<div class="nc-val">—</div><div class="nc-sub">0 nights</div>`
      : `<div class="nc-val">${feeds ?? "—"} feeds</div><div class="nc-sub">Avg min gap ${gapH !== null ? fmtMinDurH(gapH) : "—"} (${count} nights)</div>`;

  getEl("nightDayImpactCard").innerHTML = `
    <h4>Daytime &le;2h Feeding &rarr; Night Impact</h4>
    <p>Average daytime (08:00–22:00) gaps &le;2h: <strong>${summary.day_under_2h_avg_pct ?? "—"}%</strong> across selected nights.</p>
    <div class="night-compare-grid">
      <div class="night-compare-box">
        <div class="nc-label">High Day (&ge;75% &le;2h)</div>
        ${fmtPair(di.high_day_avg_night_feeds, di.high_day_avg_min_gap_h, di.high_day_nights)}
      </div>
      <div class="night-compare-box">
        <div class="nc-label">Lower Day (&lt;75% &le;2h)</div>
        ${fmtPair(di.low_day_avg_night_feeds, di.low_day_avg_min_gap_h, di.low_day_nights)}
      </div>
    </div>`;

  // Compact Day vs Night preview + link to Feeding tab
  const dnp = summary.day_night_preview;
  getEl("nightDayPreviewCard").innerHTML = `
    <h4>Day vs Night Feed Balance (${dnp.days}d preview)</h4>
    <p>Full breakdown by feed count, duration, and weekly shift lives on the Feeding &amp; Pumping tab.</p>
    <div class="night-compare-grid">
      <div class="night-compare-box">
        <div class="nc-label">Day Share</div>
        <div class="nc-val" style="color:var(--accent)">${dnp.day_share_pct}%</div>
        <div class="nc-sub">${dnp.day_feeds_avg} feeds/day</div>
      </div>
      <div class="night-compare-box">
        <div class="nc-label">Night Share</div>
        <div class="nc-val">${(100 - dnp.day_share_pct).toFixed(1)}%</div>
        <div class="nc-sub">${dnp.night_feeds_avg} feeds/night</div>
      </div>
    </div>
    <button type="button" class="night-jump-btn" id="jumpToFeedingBtn">Open Feeding &amp; Pumping Tab &rarr;</button>`;

  const jumpBtn = document.getElementById("jumpToFeedingBtn");
  if (jumpBtn) {
    jumpBtn.addEventListener("click", () => {
      state.activeTab = "feeding";
      document
        .querySelectorAll("#tabNav .tab-btn")
        .forEach((b) => b.classList.toggle("active", (b as HTMLButtonElement).dataset.tab === "feeding"));
      document
        .querySelectorAll(".tab-panel")
        .forEach((p) => p.classList.toggle("active", p.id === "panel-feeding"));
      requestAnimationFrame(() => {
        renderActiveTab();
        document.getElementById("dayNightCanvas")?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });
  }
}

function renderBedtimeTrackerOnly(): void {
  const data = state.data;
  if (!data) return;
  const nightsSlice = sliceByRange(data.sleep.night_trainer.nights);
  const withBed = nightsSlice.filter(
    (n): n is typeof n & { bedtime_h: number } => n.bedtime_h !== null
  );
  const targetH = state.bedtimeTargetH;
  const fmtClock = (h: number): string => formatHourClock(h);

  const onTimeCount = withBed.filter((n) => n.bedtime_h <= targetH + 1e-6).length;
  const onTimePct = withBed.length ? ((onTimeCount / withBed.length) * 100).toFixed(0) : "—";

  const sortedH = withBed.map((n) => n.bedtime_h).sort((a, b) => a - b);
  const qVal = (q: number): number | null => {
    if (!sortedH.length) return null;
    const pos = (sortedH.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.min(sortedH.length - 1, lo + 1);
    return sortedH[lo] * (1 - (pos - lo)) + sortedH[hi] * (pos - lo);
  };
  const medBed = qVal(0.5);
  const p25Bed = qVal(0.25);
  const p75Bed = qVal(0.75);

  const latest = withBed.length ? withBed[withBed.length - 1] : null;
  const latestDiffMin = latest ? Math.round((latest.bedtime_h - targetH) * 60) : null;
  const fmtDiff = (m: number): string => {
    if (m <= 0) return m === 0 ? "On time" : `${Math.abs(m)}m early`;
    return m >= 60 ? `+${Math.floor(m / 60)}h ${m % 60}m late` : `+${m}m late`;
  };

  const lateDiffs = withBed
    .map((n) => (n.bedtime_h - targetH) * 60)
    .filter((d) => d > 0);
  const avgLateMin = lateDiffs.length
    ? Math.round(lateDiffs.reduce((s, x) => s + x, 0) / lateDiffs.length)
    : 0;
  const avgLateStr =
    lateDiffs.length === 0
      ? "0m"
      : avgLateMin >= 60
        ? `${Math.floor(avgLateMin / 60)}h ${avgLateMin % 60}m`
        : `${avgLateMin}m`;

  getEl("bedtimeKpiGrid").innerHTML = `
    <div class="mini-stat">
      <div class="label">On-Time Bedtimes</div>
      <div class="val">${withBed.length ? `${onTimePct}%` : "—"}</div>
      <div class="label">${onTimeCount}/${withBed.length} nights &le; ${fmtClock(targetH)}</div>
    </div>
    <div class="mini-stat">
      <div class="label">Median Bedtime</div>
      <div class="val">${medBed !== null ? fmtClock(medBed) : "—"}</div>
      <div class="label">${p25Bed !== null && p75Bed !== null ? `IQR: ${fmtClock(p25Bed)}–${fmtClock(p75Bed)}` : "Needs more nights"}</div>
    </div>
    <div class="mini-stat">
      <div class="label">Latest Night (${latest ? escapeHtml(latest.night_date.slice(5)) : "—"})</div>
      <div class="val" style="color:${latestDiffMin !== null && latestDiffMin > 30 ? "#e11d48" : latestDiffMin !== null && latestDiffMin > 0 ? "#d97706" : "var(--accent)"}">${latest?.bedtime_time ?? "—"}</div>
      <div class="label">${latestDiffMin !== null ? fmtDiff(latestDiffMin) : "No data"}${latest && latest.pre_bed_feeds_count > 0 ? ` · ${latest.pre_bed_feeds_count} pre-bed feed${latest.pre_bed_feeds_count > 1 ? "s" : ""}` : ""}</div>
    </div>
    <div class="mini-stat">
      <div class="label">Avg Late Offset</div>
      <div class="val">${avgLateStr}</div>
      <div class="label">${lateDiffs.length} late night${lateDiffs.length === 1 ? "" : "s"} past ${fmtClock(targetH)}</div>
    </div>`;

  renderBedtimeTrendChart("bedtimeTrendCanvas", nightsSlice, targetH);
}

function renderSleepTab(): void {
  const data = state.data;
  if (!data) return;
  const sleepDaily = sliceByRange(data.sleep.daily);
  const milestoneDates = new Set(data.milestones_and_health.moments.map((m) => m.date));

  renderNightTrainerOnly();
  renderBedtimeTrackerOnly();
  renderNapAdvisorOnly();

  renderStackedBarChart(
    "sleepDailyCanvas",
    sleepDaily as unknown as Array<Record<string, unknown>>,
    [
      { key: "night_min", label: "Night", color: "#38598B" },
      { key: "day_min", label: "Daytime", color: "#75B753" },
    ],
    {
      lineKey: "rolling7_total_min",
      lineColor: "#D97706",
      lineLabel: "7d Avg Total",
      milestoneDates,
      showMilestones: state.showMilestones,
      formatY: (v) => `${(v / 60).toFixed(0)}h`,
      formatTooltipVal: (v) => formatHours(v / 60),
      formatLineVal: (v) => formatHours(v / 60),
    }
  );

  renderLongestStretchChart("sleepLongestCanvas", sleepDaily);

  renderStackedBarChart(
    "sleepWeeklyCanvas",
    data.sleep.weekly as unknown as Array<Record<string, unknown>>,
    [{ key: "avg_naps", label: "Avg Naps/day", color: "#75B753" }],
    {
      rightLine: { key: "avg_wake_window_min", color: "#D97706" },
      lineLabel: "Avg Wake Window",
      formatY: (v) => v.toFixed(1),
      formatTooltipVal: (v) => `${v} naps/day`,
      formatLineVal: (v) => `${v} min`,
    }
  );
}

function renderFeedingEfficiencyCard(): void {
  const data = state.data;
  if (!data) return;
  const cmp = state.bfCompareDate
    ? computeFeedingEfficiencyComparison(data.feeding.bf_sessions, state.bfCompareDate)
    : data.feeding.efficiency_comparison;
  const desc =
    cmp.mode === "custom_date" && cmp.split_date
      ? `Comparing breastfeeding efficiency before vs after ${cmp.split_date}.`
      : "Comparing early vs recent breastfeeding efficiency. Pick an optional date to compare before vs after a milestone.";
  setText("feedingCompareDesc", desc);

  const dateInput = getEl("bfCompareDate") as HTMLInputElement;
  dateInput.value = state.bfCompareDate || "";
  getEl("bfCompareClearBtn").hidden = !state.bfCompareDate;

  getEl("feedingCompareCard").innerHTML = `
    <div class="stat-pair-grid">
      <div class="mini-stat">
        <div class="label">${escapeHtml(cmp.before_label)} (${cmp.before.days}d)</div>
        <div class="val">${cmp.before.sessions ? `${cmp.before.avg_session_min} min/feed` : "—"}</div>
        <div class="label">${cmp.before.sessions ? `${cmp.before.daily_min} min/day · ${cmp.before.sessions_per_day} feeds/day` : "No feeds in period"}</div>
      </div>
      <div class="mini-stat">
        <div class="label">${escapeHtml(cmp.after_label)} (${cmp.after.days}d)</div>
        <div class="val" style="color:var(--accent)">${cmp.after.sessions ? `${cmp.after.avg_session_min} min/feed` : "—"}</div>
        <div class="label">${cmp.after.sessions ? `${cmp.after.daily_min} min/day · ${cmp.after.sessions_per_day} feeds/day` : "No feeds in period"}</div>
      </div>
    </div>`;
}

function renderBreastPreferenceSection(): void {
  const data = state.data;
  if (!data) return;

  const bp = data.feeding.breast_preference;
  const slicedDaily = sliceByRange(bp.daily);
  const cutoffDate = slicedDaily.length ? slicedDaily[0].date : "";
  const slicedSessions =
    state.range === "all" || !cutoffDate
      ? bp.sessions
      : bp.sessions.filter((s) => s.date >= cutoffDate);
  const summary = summarizeBreastPreference(
    slicedDaily,
    slicedSessions,
    bp.daily,
    bp.last_date_is_partial
  );
  const milestoneDates = new Set(data.milestones_and_health.moments.map((m) => m.date));

  // Status banner
  const bannerEl = getEl("bpStatusBanner");
  const sevLabel =
    summary.severity === "balanced"
      ? "Balanced"
      : summary.severity === "mild"
      ? "Mild"
      : summary.severity === "moderate"
      ? "Moderate"
      : "Strong";
  const sideLabel =
    summary.dominant_side === "right"
      ? "Right Preference"
      : summary.dominant_side === "left"
      ? "Left Preference"
      : "Side Balance";
  const trendLabel =
    summary.trend === "worsening"
      ? "Worsening"
      : summary.trend === "improving"
      ? "Improving"
      : summary.trend === "stable"
      ? "Stable"
      : "Gathering data";

  bannerEl.className = "nap-banner";
  let badgeClass = "bp-badge-neutral";
  if (summary.trend === "worsening" || summary.severity === "strong") {
    bannerEl.classList.add("bp-banner-warn");
    badgeClass = "bp-badge-warn";
  } else if (summary.trend === "improving" || summary.severity === "balanced") {
    bannerEl.classList.add("bp-banner-good");
    badgeClass = "bp-badge-good";
  }

  const isLeftDom = summary.dominant_side === "left";
  const domWord = isLeftDom ? "left" : "right";
  const domWordCap = isLeftDom ? "Left" : "Right";
  const domRecentPct =
    summary.recent7_right_share_pct !== null
      ? isLeftDom
        ? 100 - summary.recent7_right_share_pct
        : summary.recent7_right_share_pct
      : null;
  const domPriorPct =
    summary.prior7_right_share_pct !== null
      ? isLeftDom
        ? 100 - summary.prior7_right_share_pct
        : summary.prior7_right_share_pct
      : null;
  const domRangePct = isLeftDom ? summary.left_share_pct : summary.right_share_pct;
  const domDeltaPts =
    summary.delta_7d_pts !== null
      ? isLeftDom
        ? -summary.delta_7d_pts
        : summary.delta_7d_pts
      : null;
  const domSlope =
    summary.slope_14d_pts_per_week !== null
      ? isLeftDom
        ? -summary.slope_14d_pts_per_week
        : summary.slope_14d_pts_per_week
      : null;

  const recentTxt =
    domRecentPct !== null
      ? `${domRecentPct.toFixed(1)}% ${domWord}`
      : `${domRangePct.toFixed(1)}% ${domWord}`;
  const deltaTxt =
    domDeltaPts !== null
      ? ` · ${domDeltaPts > 0 ? "+" : ""}${domDeltaPts.toFixed(1)} pts vs prior 7 full days (${domPriorPct?.toFixed(1)}%)`
      : "";
  const slopeTxt =
    domSlope !== null
      ? ` · 14d slope: ${domSlope > 0 ? "+" : ""}${domSlope.toFixed(1)} pts/wk`
      : "";

  bannerEl.innerHTML = `
    <div class="nap-banner-head">
      <div class="nap-banner-title">${sevLabel === "Balanced" ? "Balanced nursing" : `${sevLabel} ${sideLabel}`} (${recentTxt})</div>
      <span class="pill ${badgeClass}">${trendLabel}</span>
    </div>
    <p class="nap-banner-reason">Last 7 full days averaged ${recentTxt}${deltaTxt}${slopeTxt}.</p>`;

  // Selected-range balance bar
  const totalMin = summary.left_min + summary.right_min;
  const leftPct = totalMin > 0 ? summary.left_share_pct.toFixed(1) : "50.0";
  const rightPct = totalMin > 0 ? summary.right_share_pct.toFixed(1) : "50.0";
  getEl("bpBalanceBar").innerHTML = `
    <div class="balance-bar">
      <div class="balance-left" style="width:${leftPct}%">Left ${leftPct}%</div>
      <div class="balance-right" style="width:${rightPct}%">Right ${rightPct}%</div>
    </div>`;

  // KPI grid
  const deltaKpiVal =
    domDeltaPts !== null
      ? `${domDeltaPts > 0 ? "+" : ""}${domDeltaPts.toFixed(1)} pts`
      : "—";
  const slopeSub =
    domSlope !== null
      ? `14d trend ${domSlope > 0 ? "+" : ""}${domSlope.toFixed(1)} pts/wk`
      : "Needs ≥4d for slope";
  const avgLatchText =
    summary.avg_left_latch_min !== null || summary.avg_right_latch_min !== null
      ? `${summary.avg_left_latch_min !== null ? `${summary.avg_left_latch_min}m` : "—"} L vs ${summary.avg_right_latch_min !== null ? `${summary.avg_right_latch_min}m` : "—"} R`
      : "—";
  const domOnlyPct = isLeftDom ? summary.left_only_pct : summary.right_only_pct;
  const shortWeakLabel = isLeftDom
    ? `${summary.short_right_count} short R (&lt;${bp.short_latch_threshold_min}m, ${summary.short_right_pct}%)`
    : `${summary.short_left_count} short L (&lt;${bp.short_latch_threshold_min}m, ${summary.short_left_pct}%)`;

  getEl("bpKpiGrid").innerHTML = `
    <div class="mini-stat">
      <div class="label">Last 7d ${domWordCap} Share</div>
      <div class="val">${domRecentPct !== null ? `${domRecentPct.toFixed(1)}%` : "—"}</div>
      <div class="label">${domPriorPct !== null ? `Prior 7d: ${domPriorPct.toFixed(1)}%` : "Range: " + domRangePct.toFixed(1) + "%"}</div>
    </div>
    <div class="mini-stat">
      <div class="label">7d Change vs Prior</div>
      <div class="val" style="color:${summary.trend === "worsening" ? "#d9467a" : summary.trend === "improving" ? "var(--accent)" : "var(--text)"}">${deltaKpiVal}</div>
      <div class="label">${slopeSub}</div>
    </div>
    <div class="mini-stat">
      <div class="label">${domWordCap}-Only Feeds</div>
      <div class="val">${domOnlyPct.toFixed(1)}%</div>
      <div class="label">${summary.right_only_count} R-only · ${summary.both_count} Both · ${summary.left_only_count} L-only</div>
    </div>
    <div class="mini-stat">
      <div class="label">Avg Latch Duration</div>
      <div class="val">${avgLatchText}</div>
      <div class="label">${summary.left_sessions} L / ${summary.right_sessions} R latches · ${shortWeakLabel}</div>
    </div>`;

  // Daily trend chart
  renderBreastPreferenceTrendChart("bpShareTrendCanvas", slicedDaily, {
    milestoneDates,
    showMilestones: state.showMilestones,
  });

  // Weekly charts (slice to weeks overlapping selected range)
  const visibleWeeks =
    state.range === "all" || !cutoffDate
      ? bp.weekly
      : bp.weekly.filter((w) => w.end_date >= cutoffDate);
  renderBreastPreferenceMixChart("bpWeeklyMixCanvas", visibleWeeks);
  renderLatchDurationChart("bpLatchDurCanvas", visibleWeeks);

  // Time of day cards
  getEl("bpPeriodGrid").innerHTML = summary.periods
    .map((p) => {
      const rShare = p.right_share_pct ?? 50;
      const lShare = 100 - rShare;
      const shareTxt = p.right_share_pct !== null ? `${p.right_share_pct.toFixed(1)}% R` : "No data";
      const latchTxt =
        p.avg_left_latch_min !== null || p.avg_right_latch_min !== null
          ? `${p.avg_left_latch_min !== null ? `${p.avg_left_latch_min}m` : "—"} L / ${p.avg_right_latch_min !== null ? `${p.avg_right_latch_min}m` : "—"} R`
          : "No timed latches";
      return `
        <div class="period-card">
          <div class="p-title">${escapeHtml(p.label)}</div>
          <div class="p-stat">${shareTxt}</div>
          <div class="mini-balance-bar">
            <div class="mini-balance-left" style="width:${p.feeds ? lShare : 50}%"></div>
            <div class="mini-balance-right" style="width:${p.feeds ? rShare : 50}%"></div>
          </div>
          <div class="p-sub">${p.feeds} feeds · ${isLeftDom ? `${p.left_only_pct}% L-only · ${p.short_right_count} short R` : `${p.right_only_pct}% R-only · ${p.short_left_count} short L`}</div>
          <div class="p-sub">Avg latch: ${latchTxt}</div>
        </div>`;
    })
    .join("");

  // Side-by-side pumping balance
  const p = summary.pumping;
  const pumpEl = getEl("bpPumpCard");
  if (!p.has_side_data) {
    const bothNote =
      p.both_sessions > 0
        ? ` ${p.both_sessions} pumping sessions (${Math.round(p.both_ml)} mL) in this range were logged as Both/untagged.`
        : "";
    pumpEl.innerHTML = `
      <div class="bp-pump-note">
        No side-tagged pumping sessions found in the selected range.${bothNote} Once pumping entries include a side (Left/Right) or side-by-side volumes/durations, left vs right output and compensation vs nursing share will appear here.
      </div>`;
  } else {
    const pLeftPct = (p.left_share_pct ?? 50).toFixed(1);
    const pRightPct = (p.right_share_pct ?? 50).toFixed(1);
    const diffPts =
      p.left_share_pct !== null ? (p.left_share_pct - summary.left_share_pct).toFixed(1) : null;
    const compNote =
      diffPts !== null
        ? `Left share is ${Number(diffPts) >= 0 ? "+" : ""}${diffPts} pts vs nursed Left share (${summary.left_share_pct.toFixed(1)}%).`
        : "";
    const excludedNote =
      p.both_sessions > 0
        ? ` Based on ${p.left_sessions + p.right_sessions} side-tagged sessions (${p.both_sessions} logged as Both / ${Math.round(p.both_ml)} mL excluded).`
        : "";
    pumpEl.innerHTML = `
      <div class="balance-bar" style="margin-top:0">
        <div class="balance-left" style="width:${pLeftPct}%">Left ${pLeftPct}%</div>
        <div class="balance-right" style="width:${pRightPct}%">Right ${pRightPct}%</div>
      </div>
      <div class="stat-pair-grid">
        <div class="mini-stat">
          <div class="label">Left Pumped</div>
          <div class="val">${Math.round(p.left_ml)} mL</div>
          <div class="label">${p.left_sessions} sessions · ${p.avg_left_ml !== null ? `${p.avg_left_ml} mL/avg` : "—"}</div>
        </div>
        <div class="mini-stat">
          <div class="label">Right Pumped</div>
          <div class="val">${Math.round(p.right_ml)} mL</div>
          <div class="label">${p.right_sessions} sessions · ${p.avg_right_ml !== null ? `${p.avg_right_ml} mL/avg` : "—"}</div>
        </div>
      </div>
      ${compNote || excludedNote ? `<p class="card-desc" style="margin-top:8px">${compNote}${excludedNote}</p>` : ""}`;
  }
}

function renderFeedingTab(): void {
  const data = state.data;
  if (!data) return;
  const { intervals_by_week } = data.feeding;

  renderBreastPreferenceSection();
  renderFeedingEfficiencyCard();

  const feedDaily = sliceByRange(data.feeding.daily).map((d) => ({
    ...d,
    total_feeds: d.bf_count + d.bottle_count,
  }));
  const milestoneDates = new Set(data.milestones_and_health.moments.map((m) => m.date));

  renderStackedBarChart(
    "bfDailyCanvas",
    feedDaily as unknown as Array<Record<string, unknown>>,
    [
      { key: "bf_left_min", label: "Left (min)", color: "#D9467A" },
      { key: "bf_right_min", label: "Right (min)", color: "#F48FB1" },
    ],
    {
      rightLine: { key: "total_feeds", color: cssVar("--text") },
      lineLabel: "Total Feeds",
      milestoneDates,
      showMilestones: state.showMilestones,
      formatY: (v) => `${Math.round(v)}m`,
      formatTooltipVal: (v) => `${v.toFixed(1)} min`,
      formatLineVal: (v) => `${v} feeds`,
    }
  );

  renderStackedBarChart(
    "bottlePumpCanvas",
    feedDaily as unknown as Array<Record<string, unknown>>,
    [
      { key: "bottle_bm_ml", label: "Bottle (Breast milk)", color: "#1E88E5" },
      { key: "bottle_formula_ml", label: "Bottle (Formula)", color: "#64B5F6" },
    ],
    {
      rightLine: { key: "pump_ml", color: "#7E57C2" },
      lineLabel: "Pumped",
      formatY: (v) => `${Math.round(v)}mL`,
      formatTooltipVal: (v) => `${Math.round(v)} mL`,
      formatLineVal: (v) => `${Math.round(v)} mL`,
    }
  );

  renderFeedIntervalChart("feedIntervalCanvas", intervals_by_week);
  renderDayNightAndBottles();
}

function renderDayNightAndBottles(): void {
  const data = state.data;
  if (!data) return;

  setText("dayFeedWindowLabel", data.meta.daytime_range.replace("-", "–"));
  const dnDaily = sliceByRange(data.feeding.day_night_daily);
  const cutoffDate = dnDaily.length ? dnDaily[0].date : "";
  const attempts =
    state.range === "all" || !cutoffDate
      ? data.feeding.bottle_attempts
      : data.feeding.bottle_attempts.filter((b) => b.date >= cutoffDate);

  // Day vs Night summary KPIs (use latest 7 full days in range, or range if <= 7)
  const fullDn = dnDaily.length > 7 ? dnDaily.slice(0, -1) : dnDaily;
  const recent7 = fullDn.slice(-7);
  const sumDay = recent7.reduce((s, r) => s + r.day_feeds, 0);
  const sumNight = recent7.reduce((s, r) => s + r.night_feeds, 0);
  const tot7 = sumDay + sumNight;
  const dayShare7 = tot7 > 0 ? ((sumDay / tot7) * 100).toFixed(1) : "0.0";
  const dayPerDay = recent7.length ? (sumDay / recent7.length).toFixed(1) : "0.0";
  const nightPerDay = recent7.length ? (sumNight / recent7.length).toFixed(1) : "0.0";
  const dayBf7 = recent7.reduce((s, r) => s + r.day_bf_min, 0);
  const nightBf7 = recent7.reduce((s, r) => s + r.night_bf_min, 0);
  const bfShare7 = dayBf7 + nightBf7 > 0 ? ((dayBf7 / (dayBf7 + nightBf7)) * 100).toFixed(1) : "0.0";

  const wStart = data.feeding.day_night_weekly[0];
  const wEnd = data.feeding.day_night_weekly[data.feeding.day_night_weekly.length - 1];

  getEl("dayNightKpis").innerHTML = `
    <div class="mini-stat">
      <div class="label">7-Day Daytime Share</div>
      <div class="val" style="color:var(--accent)">${dayShare7}%</div>
      <div class="label">${wStart && wEnd ? `W1 ${wStart.day_share_pct}% → ${wEnd.label} ${wEnd.day_share_pct}%` : ""}</div>
    </div>
    <div class="mini-stat">
      <div class="label">7-Day Daytime Feeds</div>
      <div class="val">${dayPerDay} /day</div>
      <div class="label">${sumDay} feeds in last ${recent7.length}d</div>
    </div>
    <div class="mini-stat">
      <div class="label">7-Day Nighttime Feeds</div>
      <div class="val">${nightPerDay} /day</div>
      <div class="label">${sumNight} overnight feeds</div>
    </div>
    <div class="mini-stat">
      <div class="label">Daytime BF Duration Share</div>
      <div class="val">${bfShare7}%</div>
      <div class="label">${Math.round(dayBf7)}m day vs ${Math.round(nightBf7)}m night</div>
    </div>`;

  const isDur = state.dayNightMetric === "duration";

  renderStackedBarChart(
    "dayNightDailyCanvas",
    dnDaily as unknown as Array<Record<string, unknown>>,
    isDur
      ? [
          { key: "day_bf_min", label: "Daytime (min)", color: "#F59E0B" },
          { key: "night_bf_min", label: "Nighttime (min)", color: "#38598B" },
        ]
      : [
          { key: "day_feeds", label: "Daytime Feeds", color: "#F59E0B" },
          { key: "night_feeds", label: "Nighttime Feeds", color: "#38598B" },
        ],
    {
      rightLine: {
        key: isDur ? "rolling7_day_bf_share_pct" : "rolling7_day_share_pct",
        color: "#2F6F5E",
      },
      lineLabel: isDur ? "7d Day Duration Share" : "7d Day Feed Share",
      formatY: (v) => (isDur ? `${Math.round(v)}m` : String(Math.round(v))),
      formatTooltipVal: (v) => (isDur ? `${v.toFixed(1)} min` : `${v} feeds`),
      formatLineVal: (v) => `${v}% day`,
    }
  );

  renderStackedBarChart(
    "dayNightWeeklyCanvas",
    data.feeding.day_night_weekly as unknown as Array<Record<string, unknown>>,
    isDur
      ? [
          { key: "day_bf_min_per_day", label: "Daytime min/day", color: "#F59E0B" },
          { key: "night_bf_min_per_day", label: "Nighttime min/day", color: "#38598B" },
        ]
      : [
          { key: "day_feeds_per_day", label: "Daytime /day", color: "#F59E0B" },
          { key: "night_feeds_per_day", label: "Nighttime /day", color: "#38598B" },
        ],
    {
      rightLine: {
        key: isDur ? "day_bf_share_pct" : "day_share_pct",
        color: "#2F6F5E",
      },
      lineLabel: isDur ? "Day Duration Share" : "Day Feed Share",
      formatY: (v) => (isDur ? `${Math.round(v)}m` : v.toFixed(1)),
      formatTooltipVal: (v) => (isDur ? `${v.toFixed(1)} min/day` : `${v} /day`),
      formatLineVal: (v) => `${v}% day`,
    }
  );

  // Bottle uptake summary
  const avgMl = attempts.length
    ? (attempts.reduce((s, a) => s + a.volume_ml, 0) / attempts.length).toFixed(1)
    : "—";
  const maxMl = attempts.length
    ? Math.max(...attempts.map((a) => a.volume_ml)).toFixed(0)
    : "—";
  const goodCount = attempts.filter((a) => a.volume_ml >= 30).length;
  const goodPct = attempts.length ? ((goodCount / attempts.length) * 100).toFixed(0) : "0";
  const tasteCount = attempts.filter((a) => a.volume_ml <= 10).length;

  const periodDefs: Array<{ key: "morning" | "afternoon" | "evening" | "night"; title: string; hours: string }> = [
    { key: "morning", title: "Morning", hours: "08:00–11:59" },
    { key: "afternoon", title: "Afternoon", hours: "12:00–16:59" },
    { key: "evening", title: "Evening", hours: "17:00–20:59" },
    { key: "night", title: "Night", hours: "21:00–07:59" },
  ];

  const periodStats = periodDefs.map((pd) => {
    const sub = attempts.filter((a) => a.period === pd.key);
    const avg = sub.length ? sub.reduce((s, x) => s + x.volume_ml, 0) / sub.length : 0;
    const mx = sub.length ? Math.max(...sub.map((x) => x.volume_ml)) : 0;
    const good = sub.filter((x) => x.volume_ml >= 30).length;
    return { ...pd, count: sub.length, avg, max: mx, good };
  });
  const bestPeriod = [...periodStats]
    .filter((p) => p.count > 0)
    .sort((a, b) => b.avg - a.avg)[0];

  getEl("bottleUptakeKpis").innerHTML = `
    <div class="mini-stat">
      <div class="label">Bottle Attempts</div>
      <div class="val">${attempts.length}</div>
      <div class="label">${tasteCount} tiny/refused (≤10 mL)</div>
    </div>
    <div class="mini-stat">
      <div class="label">Average Uptake</div>
      <div class="val">${avgMl === "—" ? "—" : `${avgMl} mL`}</div>
      <div class="label">Best in range: ${maxMl === "—" ? "—" : `${maxMl} mL`}</div>
    </div>
    <div class="mini-stat">
      <div class="label">Good Uptake (≥30 mL)</div>
      <div class="val" style="color:var(--accent)">${goodPct}%</div>
      <div class="label">${goodCount} of ${attempts.length} attempts</div>
    </div>
    <div class="mini-stat">
      <div class="label">Best Window</div>
      <div class="val">${bestPeriod ? bestPeriod.title : "—"}</div>
      <div class="label">${bestPeriod ? `Avg ${bestPeriod.avg.toFixed(1)} mL (${bestPeriod.hours})` : "No attempts"}</div>
    </div>`;

  renderBottleUptakeChart("bottleUptakeCanvas", attempts);

  getEl("bottlePeriodGrid").innerHTML = periodStats
    .map(
      (ps) => `
    <div class="period-card">
      <div class="p-title">${escapeHtml(ps.title)} <span class="p-sub">(${ps.hours})</span></div>
      <div class="p-stat">${ps.count ? `${ps.avg.toFixed(1)} mL` : "—"}</div>
      <div class="p-sub">${ps.count} attempts · ${ps.good} ≥30 mL · max ${ps.max} mL</div>
    </div>`
    )
    .join("");

  const tierText: Record<string, string> = {
    taste: "Taste",
    partial: "Partial",
    good: "Good",
    full: "Full",
  };
  const recentAttempts = [...attempts].reverse().slice(0, 20);
  getEl("bottleLogTable").innerHTML = recentAttempts.length
    ? recentAttempts
        .map(
          (b) => `
      <div class="timeline-item">
        <span class="timeline-date">${escapeHtml(b.date)} ${escapeHtml(b.time)}</span>
        <span class="timeline-tag tier-${b.tier}">${escapeHtml(tierText[b.tier])}</span>
        <span><strong>${b.volume_ml} mL</strong> (${escapeHtml(b.milk_type)})${b.notes ? ` — ${escapeHtml(b.notes)}` : ""}</span>
      </div>`
        )
        .join("")
    : `<div class="timeline-item">No bottle attempts in this date range.</div>`;
}

function renderGrowthTab(): void {
  const data = state.data;
  if (!data) return;
  const unitMap: Record<GrowthMetricKey, string> = { weight: "kg", length: "cm", head: "cm" };
  const wa = data.growth.weight_assessment;
  const stdMeta = GROWTH_STANDARDS[state.growthStandard];

  getEl("weightSourceSelector").hidden = state.growthMetric !== "weight";
  getEl("growthLegend").hidden = state.growthMetric !== "weight";
  setText("growthChartTitle", `Growth Curve — ${stdMeta.title}`);
  setText("growthChartDesc", stdMeta.description);

  const newbornBanner = getEl("newbornBanner");
  if (stdMeta.isNewbornView && state.growthMetric === "weight" && data.growth.weight.length >= 2) {
    const wPts = data.growth.weight;
    const birth = wPts[0];
    const first2w = wPts.filter((p) => p.age_days <= 14.5);
    const nadir = first2w.reduce((min, p) => (p.value < min.value ? p : min), birth);
    const lossPct = (((nadir.value - birth.value) / birth.value) * 100).toFixed(1);
    const regainPt = wPts.find((p) => p.age_days > nadir.age_days && p.value >= birth.value);
    const birthPct = estimatePercentileForStandard(birth.value, birth.age_weeks, "weight", state.growthStandard);
    newbornBanner.hidden = false;
    newbornBanner.innerHTML = `<strong>Newborn Check (${escapeHtml(stdMeta.shortLabel)}):</strong> Birth ${birth.value} kg (p${birthPct}) → Nadir ${nadir.value} kg on Day ${Math.round(nadir.age_days)} (${lossPct}%) ${
      regainPt
        ? `→ Back above birth weight by <strong>Day ${Math.round(regainPt.age_days)}</strong> (${regainPt.value} kg, typical target ≤14d).`
        : ""
    }`;
  } else {
    newbornBanner.hidden = true;
  }

  renderGrowthWhoChart(
    "growthWhoCanvas",
    data.growth[state.growthMetric],
    state.growthMetric,
    unitMap[state.growthMetric],
    state.weightSource,
    state.growthStandard,
    state.centileMode
  );

  const velIntervals =
    state.weightSource === "hv"
      ? wa.hv_intervals
      : state.weightSource === "clinical"
      ? wa.clinical_intervals
      : wa.all_intervals;
  renderWeightVelocityChart("weightVelocityCanvas", velIntervals);

  const latestHv = wa.latest_hv_gain;
  const overallHv = wa.overall_hv_gain;
  const ma = wa.margin_assumptions;

  getEl("hvAssessmentPanel").innerHTML = `
    <div class="hv-summary-grid">
      <div class="mini-stat">
        <div class="label">Latest HV → HV Gain</div>
        <div class="val" style="color:var(--accent)">${
          latestHv ? `${latestHv.g_per_day} ± ${latestHv.error_g_per_day} g/day` : "—"
        }</div>
        <div class="label">${
          latestHv
            ? `${latestHv.g_per_week} g/wk · ${latestHv.from_date.slice(5)} → ${latestHv.to_date.slice(5)}`
            : "Need ≥2 HV checks"
        }</div>
      </div>
      <div class="mini-stat">
        <div class="label">Overall HV Span</div>
        <div class="val">${
          overallHv ? `${overallHv.g_per_day} ± ${overallHv.error_g_per_day} g/day` : "—"
        }</div>
        <div class="label">${
          overallHv
            ? `+${overallHv.delta_g}g over ${overallHv.days}d (${overallHv.g_per_week} g/wk)`
            : "—"
        }</div>
      </div>
      <div class="mini-stat">
        <div class="label">Error-Weighted Trend</div>
        <div class="val">${
          wa.weighted_recent_g_day != null
            ? `${wa.weighted_recent_g_day} ± ${wa.weighted_recent_error_g_day} g/day`
            : "—"
        }</div>
        <div class="label">Inverse-variance fit (w = 1/σ²)</div>
      </div>
      <div class="mini-stat">
        <div class="label">Assumed Scale Margins</div>
        <div class="val">±${ma.health_visitor_g}g vs ±${ma.home_g}g</div>
        <div class="label">HV/Clinical ±${ma.health_visitor_g}g · Home ±${ma.home_g}g · Semi ±${ma.uncertain_g}g</div>
      </div>
    </div>
    <div class="hv-tables-grid">
      <div>
        <h3 style="margin-bottom:8px">Health Visitor Intervals</h3>
        <table class="assessment-table">
          <thead>
            <tr><th>Period</th><th>Weight</th><th>Gain</th><th>Rate</th><th>${escapeHtml(stdMeta.shortLabel)} Pct</th></tr>
          </thead>
          <tbody>
            ${
              wa.hv_intervals.length
                ? wa.hv_intervals
                    .map((iv) => {
                      const fromPct = estimatePercentileForStandard(
                        iv.from_kg,
                        iv.from_age_days / 7,
                        "weight",
                        state.growthStandard
                      );
                      const toPct = estimatePercentileForStandard(
                        iv.to_kg,
                        iv.to_age_days / 7,
                        "weight",
                        state.growthStandard
                      );
                      return `<tr>
                    <td>${escapeHtml(iv.from_date.slice(5))} → ${escapeHtml(iv.to_date.slice(5))} (${iv.days}d)</td>
                    <td>${iv.from_kg} → ${iv.to_kg} kg</td>
                    <td>+${iv.delta_g}g</td>
                    <td><strong>${iv.g_per_day} ± ${iv.error_g_per_day}</strong> g/d (${iv.g_per_week}/wk)</td>
                    <td>p${fromPct} → p${toPct}</td>
                  </tr>`;
                    })
                    .join("")
                : `<tr><td colspan="5">Fewer than 2 Health Visitor weigh-ins</td></tr>`
            }
          </tbody>
        </table>
      </div>
      <div>
        <h3 style="margin-bottom:8px">Home Weigh-Ins vs Clinical Curve</h3>
        <table class="assessment-table">
          <thead>
            <tr><th>Date</th><th>Measured</th><th>Clinical Est.</th><th>Diff</th><th>Status</th></tr>
          </thead>
          <tbody>
            ${
              wa.home_residuals.length
                ? wa.home_residuals
                    .map(
                      (r) => `<tr>
                    <td>${escapeHtml(r.date.slice(5))}${r.notes ? ` (${escapeHtml(r.notes)})` : ""}</td>
                    <td>${r.measured_kg} kg</td>
                    <td>${r.clinical_interp_kg} kg</td>
                    <td>${r.residual_g >= 0 ? "+" : ""}${r.residual_g}g</td>
                    <td><span class="pill ${r.within_margin ? "badge-ok" : "badge-warn"}">${
                        r.within_margin ? `Within ±${Math.round(r.error_kg * 1000)}g` : "Outside margin"
                      }</span></td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="5">No home weigh-ins between clinical checks</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>`;

  const mh = data.milestones_and_health;
  const events = [
    ...mh.moments.map((m) => ({ date: m.date, tag: "Moment", cls: "tag-moment", text: m.description })),
    ...mh.vaccinations.map((v) => ({ date: v.date, tag: "Vaccine", cls: "tag-vaccine", text: `${v.title} (${v.time})` })),
    ...mh.doctor_visits.map((d) => ({
      date: d.date,
      tag: "Doctor",
      cls: "tag-doctor",
      text: `${d.category}${d.notes ? ` — ${d.notes}` : ""}`,
    })),
    ...mh.temperatures.map((t) => ({ date: t.date, tag: "Temp", cls: "tag-temp", text: `${t.temp_c} °C (${t.time})` })),
    ...mh.symptoms.map((s) => ({ date: s.date, tag: "Symptom", cls: "tag-symptom", text: `${s.symptom} (${s.time})` })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  getEl("timelineList").innerHTML = events
    .map(
      (ev) => `
    <div class="timeline-item">
      <span class="timeline-date">${escapeHtml(ev.date)}</span>
      <span class="timeline-tag ${ev.cls}">${escapeHtml(ev.tag)}</span>
      <span>${escapeHtml(ev.text)}</span>
    </div>`
    )
    .join("");
}

function renderActivitiesTab(): void {
  const data = state.data;
  if (!data) return;
  const act = data.activities_and_diapers;

  renderStackedBarChart(
    "diapersCanvas",
    sliceByRange(act.diapers_daily) as unknown as Array<Record<string, unknown>>,
    [
      { key: "pee_only", label: "Pee only", color: "#4DB6AC" },
      { key: "both", label: "Pee + Poo", color: "#26A69A" },
      { key: "poo_only", label: "Poo only", color: "#8D6E63" },
    ],
    {
      formatY: (v) => String(Math.round(v)),
      formatTooltipVal: (v) => `${v} changes`,
    }
  );

  const walks = sliceByRange(act.walks_daily);
  const tummy = sliceByRange(act.tummy_daily);
  const merged = walks.map((w, i) => ({
    date: w.date,
    walk_min: w.sling_min + w.bassinet_min + w.other_min,
    tummy_min: (tummy[i]?.awake_min || 0) + (tummy[i]?.sleep_min || 0) + (tummy[i]?.other_min || 0),
  }));

  renderStackedBarChart(
    "walksTummyCanvas",
    merged as unknown as Array<Record<string, unknown>>,
    [
      { key: "walk_min", label: "Walks Outside (min)", color: "#458B88" },
      { key: "tummy_min", label: "Tummy Time (min)", color: "#E6A100" },
    ],
    {
      formatY: (v) => `${Math.round(v)}m`,
      formatTooltipVal: (v) => `${v.toFixed(0)} min`,
    }
  );

  const { kpis } = data;
  setText(
    "vitdSummaryDesc",
    `${kpis.vitd_days}/${kpis.days_tracked} days (${kpis.vitd_adherence_pct}%) · Current streak: ${kpis.vitd_streak} days`
  );
  getEl("vitdHeatmap").innerHTML = act.vitamin_d_calendar
    .map((d) => {
      const cls = d.count > 1 ? "multi" : d.taken ? "taken" : "";
      return `<div class="heat-cell ${cls}" title="${d.date}: ${d.count} dose(s)">${d.date.slice(8)}</div>`;
    })
    .join("");

  renderExerciseChart("exerciseCanvas", act.exercise_breakdown);

  const savedNames = JSON.parse(localStorage.getItem("bd_caregiver_names") || "{}") as Record<string, string>;
  getEl("caregiverGrid").innerHTML = act.caregivers
    .map((cg) => {
      const name = savedNames[cg.id] || cg.default_name;
      const dayPct = ((cg.day_count / Math.max(1, cg.total)) * 100).toFixed(0);
      const nightPct = (100 - Number(dayPct)).toFixed(0);
      return `
      <div class="caregiver-card">
        <div class="caregiver-header">
          <input class="caregiver-name-input" data-cg-id="${escapeHtml(cg.id)}" value="${escapeHtml(name)}" aria-label="Caregiver name" />
          <span class="pill accent-pill">${cg.total.toLocaleString()} logs (${cg.share_pct}%)</span>
        </div>
        <div class="label" style="font-size:0.78rem;color:var(--muted)">
          Daytime: ${cg.day_count} (${dayPct}%) · Nighttime: ${cg.night_count} (${nightPct}%)
        </div>
        <div class="dn-bar">
          <div class="dn-day" style="width:${dayPct}%"></div>
          <div class="dn-night" style="width:${nightPct}%"></div>
        </div>
        <div class="top-actions-list">
          ${cg.top_types
            .map((t) => `<span class="action-chip">${escapeHtml(t.label)}: <strong>${t.count}</strong></span>`)
            .join("")}
        </div>
      </div>`;
    })
    .join("");

  document.querySelectorAll<HTMLInputElement>(".caregiver-name-input").forEach((inp) => {
    inp.addEventListener("change", () => {
      const id = inp.dataset.cgId;
      if (!id) return;
      const names = JSON.parse(localStorage.getItem("bd_caregiver_names") || "{}") as Record<string, string>;
      names[id] = inp.value.trim() || inp.defaultValue;
      localStorage.setItem("bd_caregiver_names", JSON.stringify(names));
    });
  });
}

function renderActiveTab(): void {
  const data = state.data;
  if (!data) return;

  if (state.activeTab === "rhythm") {
    renderActogramLayerPills();
    renderActogram(
      "actogramCanvas",
      sliceByRange(data.actogram),
      data.meta.daytime_range,
      state.actogramLayers,
      state.showMilestones
    );
    renderDualLineChart("circadianSleepCanvas", data.circadian.early, data.circadian.recent, {
      labelA: "Weeks 1–2",
      labelB: "Latest 2 Weeks",
      colorA: "#94a3b8",
      colorB: "#5B8E3A",
      val: (p) => p.sleep_pct,
      formatY: (v) => `${v.toFixed(0)}%`,
      minMax: 80,
    });
    renderDualLineChart("circadianFeedCanvas", data.circadian.early, data.circadian.recent, {
      labelA: "Weeks 1–2",
      labelB: "Latest 2 Weeks",
      colorA: "#94a3b8",
      colorB: "#D9467A",
      val: (p) => p.feed_per_day,
      formatY: (v) => v.toFixed(2),
      minMax: 1.0,
    });
  } else if (state.activeTab === "sleep") {
    renderSleepTab();
  } else if (state.activeTab === "feeding") {
    renderFeedingTab();
  } else if (state.activeTab === "growth") {
    renderGrowthTab();
  } else if (state.activeTab === "activities") {
    renderActivitiesTab();
  }
}

async function loadFromBytes(bytes: Uint8Array, fileName: string): Promise<void> {
  setText("metaSubtitle", `Parsing ${fileName} in browser WASM SQLite…`);
  state.data = await analyzeSqliteBytes(bytes, fileName);
  syncNapRuleControls();
  getEl("emptyDropzone").hidden = true;
  getEl("dashboardContent").hidden = false;
  renderHeaderAndSummary();
  requestAnimationFrame(renderActiveTab);
}

function bindUI(): void {
  setTooltipElement(getEl("chartTooltip"));

  document.querySelectorAll<HTMLButtonElement>("#tabNav .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab as TabId | undefined;
      if (!tab) return;
      state.activeTab = tab;
      document.querySelectorAll("#tabNav .tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `panel-${tab}`));
      requestAnimationFrame(renderActiveTab);
    });
  });

  document.querySelectorAll<HTMLButtonElement>("#rangeSelector .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const r = btn.dataset.range as RangeFilter | undefined;
      if (!r) return;
      state.range = r;
      document.querySelectorAll("#rangeSelector .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderActiveTab();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("#dayNightMetricSelector .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dn = btn.dataset.dn as DayNightMetric | undefined;
      if (!dn) return;
      state.dayNightMetric = dn;
      document
        .querySelectorAll("#dayNightMetricSelector .seg-btn")
        .forEach((b) => b.classList.toggle("active", b === btn));
      renderDayNightAndBottles();
    });
  });

  const bfCompareInput = getEl("bfCompareDate") as HTMLInputElement;
  const bfCompareClearBtn = getEl("bfCompareClearBtn");
  bfCompareInput.addEventListener("change", () => {
    const val = bfCompareInput.value.trim();
    state.bfCompareDate = /^\d{4}-\d{2}-\d{2}$/.test(val) ? val : null;
    if (state.bfCompareDate) localStorage.setItem("bd_bf_compare_date", state.bfCompareDate);
    else localStorage.removeItem("bd_bf_compare_date");
    renderFeedingEfficiencyCard();
  });
  bfCompareClearBtn.addEventListener("click", () => {
    state.bfCompareDate = null;
    localStorage.removeItem("bd_bf_compare_date");
    renderFeedingEfficiencyCard();
  });

  document.querySelectorAll<HTMLButtonElement>("#nightScopeSelector .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sc = btn.dataset.scope as NightTrainerScope | undefined;
      if (!sc) return;
      state.nightScope = sc;
      document
        .querySelectorAll("#nightScopeSelector .seg-btn")
        .forEach((b) => b.classList.toggle("active", b === btn));
      renderNightTrainerOnly();
    });
  });

  const nightTargetSel = getEl("nightTargetSelect") as HTMLSelectElement;
  nightTargetSel.addEventListener("change", () => {
    state.nightTargetOverrideH =
      nightTargetSel.value === "auto" ? null : Number(nightTargetSel.value);
    renderNightTrainerOnly();
  });

  const bedtimeTargetSel = getEl("bedtimeTargetSelect") as HTMLSelectElement;
  bedtimeTargetSel.value = String(state.bedtimeTargetH);
  bedtimeTargetSel.addEventListener("change", () => {
    state.bedtimeTargetH = Number(bedtimeTargetSel.value);
    renderBedtimeTrackerOnly();
  });

  const napNightSel = getEl("napNightContGap") as HTMLSelectElement;
  const napGapSel = getEl("napMergeGap") as HTMLSelectElement;
  const napMinSel = getEl("napMinDur") as HTMLSelectElement;
  const napExclChk = getEl("napExclBedtime") as HTMLInputElement;

  const updateNapRulesFromDom = () => {
    state.napRules = {
      night_continuation_gap_min: Number(napNightSel.value) || 0,
      merge_gap_min: Number(napGapSel.value) || 0,
      min_nap_min: Number(napMinSel.value) || 0,
      exclude_bedtime_onset: napExclChk.checked,
    };
    syncNapRuleControls();
    renderNapAdvisorOnly();
  };

  napNightSel.addEventListener("change", updateNapRulesFromDom);
  napGapSel.addEventListener("change", updateNapRulesFromDom);
  napMinSel.addEventListener("change", updateNapRulesFromDom);
  napExclChk.addEventListener("change", updateNapRulesFromDom);

  getEl("napPresetSmart").addEventListener("click", () => {
    state.napRules = { ...DEFAULT_NAP_CONSOLIDATION_RULES };
    syncNapRuleControls();
    renderNapAdvisorOnly();
  });
  getEl("napPresetRaw").addEventListener("click", () => {
    state.napRules = {
      night_continuation_gap_min: 0,
      merge_gap_min: 0,
      min_nap_min: 0,
      exclude_bedtime_onset: false,
    };
    syncNapRuleControls();
    renderNapAdvisorOnly();
  });

  document.querySelectorAll<HTMLButtonElement>("#growthMetricSelector .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = btn.dataset.metric as GrowthMetricKey | undefined;
      if (!m) return;
      state.growthMetric = m;
      document
        .querySelectorAll("#growthMetricSelector .seg-btn")
        .forEach((b) => b.classList.toggle("active", b === btn));
      renderGrowthTab();
    });
  });

  const stdSelect = getEl("growthStandardSelect") as HTMLSelectElement;
  stdSelect.value = state.growthStandard;
  stdSelect.addEventListener("change", () => {
    state.growthStandard = stdSelect.value as GrowthStandardId;
    localStorage.setItem("bd_growth_standard", state.growthStandard);
    renderGrowthTab();
  });

  const centileSelect = getEl("centileModeSelect") as HTMLSelectElement;
  centileSelect.value = state.centileMode;
  centileSelect.addEventListener("change", () => {
    state.centileMode = centileSelect.value as CentileDisplayMode;
    localStorage.setItem("bd_centile_mode", state.centileMode);
    renderGrowthTab();
  });

  document.querySelectorAll<HTMLButtonElement>("#weightSourceSelector .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const s = btn.dataset.source as WeightSourceFilter | undefined;
      if (!s) return;
      state.weightSource = s;
      document
        .querySelectorAll("#weightSourceSelector .seg-btn")
        .forEach((b) => b.classList.toggle("active", b === btn));
      renderGrowthTab();
    });
  });

  const mBtn = getEl("milestoneToggle");
  mBtn.addEventListener("click", () => {
    state.showMilestones = !state.showMilestones;
    mBtn.classList.toggle("active", state.showMilestones);
    renderActiveTab();
  });

  const tBtn = getEl("themeToggle");
  const savedTheme = localStorage.getItem("bd_theme") || "light";
  document.documentElement.setAttribute("data-theme", savedTheme);
  tBtn.textContent = savedTheme === "dark" ? "☀️ Light" : "🌙 Dark";
  tBtn.addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("bd_theme", next);
    tBtn.textContent = next === "dark" ? "☀️ Light" : "🌙 Dark";
    renderActiveTab();
  });

  const fileInput = getEl("dbFileInput") as HTMLInputElement;
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    await loadFromBytes(buf, file.name);
  });

  const refreshBtn = getEl("refreshDevDbBtn") as HTMLButtonElement;
  refreshBtn.addEventListener("click", async () => {
    refreshBtn.disabled = true;
    const prev = refreshBtn.textContent;
    refreshBtn.textContent = "⏳ Syncing…";
    try {
      await loadLatestDevDb();
    } finally {
      refreshBtn.disabled = false;
      refreshBtn.textContent = prev || "🔄 Refresh Data";
    }
  });

  const dragOverlay = getEl("dragOverlay");
  let dragDepth = 0;
  window.addEventListener("dragenter", (ev) => {
    ev.preventDefault();
    dragDepth += 1;
    dragOverlay.hidden = false;
  });
  window.addEventListener("dragover", (ev) => {
    ev.preventDefault();
  });
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dragOverlay.hidden = true;
  });
  window.addEventListener("drop", async (ev) => {
    ev.preventDefault();
    dragDepth = 0;
    dragOverlay.hidden = true;
    const file = ev.dataTransfer?.files?.[0];
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    await loadFromBytes(buf, file.name);
  });

  window.addEventListener("resize", () => requestAnimationFrame(renderActiveTab));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void checkForNewerDevDb();
    }
  });
  window.addEventListener("focus", () => {
    void checkForNewerDevDb();
  });
  window.setInterval(() => {
    if (document.visibilityState === "visible") {
      void checkForNewerDevDb();
    }
  }, 15_000);
}

let devDbEnabled = false;
let devDbSignature: string | null = null;
let devDbSyncInFlight = false;
let lastDevMetaCheckMs = 0;
let syncFlashTimer: number | null = null;

async function checkForNewerDevDb(): Promise<void> {
  if (!devDbEnabled || devDbSyncInFlight || Date.now() - lastDevMetaCheckMs < 1_500) {
    return;
  }
  lastDevMetaCheckMs = Date.now();
  try {
    const res = await fetch("/dev-db/meta", { cache: "no-store" });
    if (!res.ok) return;
    const meta = (await res.json()) as { file?: string; size?: number; mtimeMs?: number };
    if (!meta.file || typeof meta.size !== "number" || typeof meta.mtimeMs !== "number") return;
    const sig = `${meta.file}:${meta.size}:${Math.round(meta.mtimeMs)}`;
    if (sig !== devDbSignature) {
      const ok = await loadLatestDevDb();
      if (ok) {
        const refreshBtn = getEl("refreshDevDbBtn") as HTMLButtonElement;
        if (syncFlashTimer !== null) {
          window.clearTimeout(syncFlashTimer);
        }
        refreshBtn.textContent = `✓ Synced ${meta.file}`;
        syncFlashTimer = window.setTimeout(() => {
          refreshBtn.textContent = "🔄 Refresh Data";
          syncFlashTimer = null;
        }, 3_500);
      }
    }
  } catch {
    // Ignore transient network errors during auto-refresh check
  }
}

async function loadLatestDevDb(): Promise<boolean> {
  if (devDbSyncInFlight) return false;
  devDbSyncInFlight = true;
  try {
    const res = await fetch("/dev-db/latest", { cache: "no-store" });
    if (res.ok) {
      const fileName = res.headers.get("X-Db-Filename") || "BabyDaybook.db";
      const sig = res.headers.get("X-Db-Signature") || fileName;
      const buf = new Uint8Array(await res.arrayBuffer());
      await loadFromBytes(buf, fileName);
      devDbEnabled = true;
      devDbSignature = sig;
      lastDevMetaCheckMs = Date.now();
      getEl("refreshDevDbBtn").hidden = false;
      return true;
    }
  } catch {
    // No dev middleware (e.g. static build)
  } finally {
    devDbSyncInFlight = false;
  }
  return false;
}

async function init(): Promise<void> {
  bindUI();
  const loaded = await loadLatestDevDb();
  if (loaded) return;
  setText("metaSubtitle", "Drop a Baby Daybook .db backup to view analytics locally.");
  getEl("emptyDropzone").hidden = false;
}

init().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  setText("metaSubtitle", `Error: ${msg}`);
});
