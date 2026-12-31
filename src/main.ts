import "./styles.css";
import {
  buildNapSettingAdvisor,
  computeFeedingEfficiencyComparison,
  DEFAULT_NAP_CONSOLIDATION_RULES,
} from "./analytics";
import {
  ACTOGRAM_LAYER_DEFS,
  cssVar,
  escapeHtml,
  formatHours,
  renderActogram,
  renderBottleUptakeChart,
  renderDualLineChart,
  renderExerciseChart,
  renderFeedIntervalChart,
  renderGrowthWhoChart,
  renderLongestStretchChart,
  renderNapCountTrendChart,
  renderNapSettingDistChart,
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
  const gapSel = getEl("napMergeGap") as HTMLSelectElement;
  const minSel = getEl("napMinDur") as HTMLSelectElement;
  const exclChk = getEl("napExclBedtime") as HTMLInputElement;
  gapSel.value = String(state.napRules.merge_gap_min);
  minSel.value = String(state.napRules.min_nap_min);
  exclChk.checked = state.napRules.exclude_bedtime_onset;

  const isSmart =
    state.napRules.merge_gap_min === DEFAULT_NAP_CONSOLIDATION_RULES.merge_gap_min &&
    state.napRules.min_nap_min === DEFAULT_NAP_CONSOLIDATION_RULES.min_nap_min &&
    state.napRules.exclude_bedtime_onset === DEFAULT_NAP_CONSOLIDATION_RULES.exclude_bedtime_onset;
  const isRaw =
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
    state.napRules.merge_gap_min === base.rules.merge_gap_min &&
    state.napRules.min_nap_min === base.rules.min_nap_min &&
    state.napRules.exclude_bedtime_onset === base.rules.exclude_bedtime_onset;
  if (state.range === "all" && rulesMatchDefault) {
    return base;
  }
  return buildNapSettingAdvisor(sliceByRange(data.sleep.daily), {
    configuredAppNapCount: base.configured_app_nap_count,
    dayStartHour: base.day_start_hour,
    dayEndHour: base.day_end_hour,
    lastDate: base.last_date,
    lastDateIsPartial: base.last_date_is_partial,
    rules: state.napRules,
  });
}

function renderNapAdvisorOnly(): void {
  const adv = getActiveNapAdvisor();
  if (!adv) return;

  const appCfg = adv.configured_app_nap_count;
  const rec = adv.recommended_nap_count;
  const isChange = adv.action === "raise" || adv.action === "lower";

  const bannerEl = getEl("napSettingBanner");
  bannerEl.classList.toggle("nap-banner-change", isChange);

  let headline = `Recommended App Nap Count: ${rec}`;
  if (appCfg !== null) {
    if (adv.action === "keep") {
      headline = `Keep App Nap Count at ${rec}`;
    } else if (adv.action === "raise") {
      headline = `Raise App Nap Count: ${appCfg} → ${rec}`;
    } else if (adv.action === "lower") {
      headline = `Lower App Nap Count: ${appCfg} → ${rec}`;
    }
  }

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
  const cleanupSummary =
    adv.rules.merge_gap_min > 0 || adv.rules.min_nap_min > 0 || adv.rules.exclude_bedtime_onset
      ? `After merging sleeps ≤${adv.rules.merge_gap_min}m apart${adv.rules.min_nap_min > 0 ? `, filtering <${adv.rules.min_nap_min}m micro-dozes` : ""}${adv.rules.exclude_bedtime_onset ? ", and excluding bedtime onset" : ""}, true naps average ${adv.consolidated_avg}/day (median ${adv.consolidated_median}, mode ${adv.consolidated_mode}) vs ${adv.raw_avg} raw logged entries.`
      : `Using raw unmerged sleep entries (${adv.raw_avg}/day, median ${adv.consolidated_median}, mode ${adv.consolidated_mode}) with no split-nap consolidation applied.`;

  bannerEl.innerHTML = `
    <div class="nap-banner-head">
      <div class="nap-banner-title">${escapeHtml(headline)}</div>
      <span class="insight-badge">${escapeHtml(trendBadge)}</span>
    </div>
    <p class="nap-banner-reason">${escapeHtml(rangeLabel)} (${adv.window_days} full days): ${escapeHtml(cleanupSummary)}</p>`;

  const appNote =
    appCfg === null
      ? "No app setting in DB"
      : adv.action === "keep"
        ? `Matches current app setting (${appCfg})`
        : `App currently set to ${appCfg}`;

  const typicalRangeTitle = `${rangeLabel} Typical Range (${adv.window_days}d)`;
  const cleanupCount =
    adv.total_merged_fragments + adv.total_dropped_micro + adv.total_dropped_bedtime;

  getEl("napPredictorKpis").innerHTML = `
    <div class="mini-stat">
      <div class="label">Recommended Setting</div>
      <div class="val" style="color:${isChange ? "#d97706" : "var(--accent)"}">${rec} naps</div>
      <div class="label">${escapeHtml(appNote)}</div>
    </div>
    <div class="mini-stat">
      <div class="label">Consolidated vs Raw</div>
      <div class="val">${adv.consolidated_avg} / day</div>
      <div class="label">Raw logged: ${adv.raw_avg} / day</div>
    </div>
    <div class="mini-stat">
      <div class="label">${escapeHtml(typicalRangeTitle)}</div>
      <div class="val">${Math.round(adv.consolidated_p25)}–${Math.round(adv.consolidated_p75)} naps</div>
      <div class="label">Median ${adv.consolidated_median} · Mode ${adv.consolidated_mode}</div>
    </div>
    <div class="mini-stat">
      <div class="label">Naps Cleaned Up</div>
      <div class="val">${cleanupCount}</div>
      <div class="label">${adv.total_merged_fragments} merged · ${adv.total_dropped_micro} micro · ${adv.total_dropped_bedtime} bedtime</div>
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

function renderSleepTab(): void {
  const data = state.data;
  if (!data) return;
  const sleepDaily = sliceByRange(data.sleep.daily);
  const milestoneDates = new Set(data.milestones_and_health.moments.map((m) => m.date));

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

function renderFeedingTab(): void {
  const data = state.data;
  if (!data) return;
  const { side_balance, intervals_by_week } = data.feeding;
  const totalMin = Math.max(1, side_balance.left_min + side_balance.right_min);
  const leftPct = ((side_balance.left_min / totalMin) * 100).toFixed(1);
  const rightPct = ((side_balance.right_min / totalMin) * 100).toFixed(1);

  getEl("sideBalanceCard").innerHTML = `
    <div class="balance-bar">
      <div class="balance-left" style="width:${leftPct}%">Left ${leftPct}%</div>
      <div class="balance-right" style="width:${rightPct}%">Right ${rightPct}%</div>
    </div>
    <div class="stat-pair-grid">
      <div class="mini-stat">
        <div class="label">Left Total</div>
        <div class="val">${(side_balance.left_min / 60).toFixed(1)} hrs</div>
        <div class="label">${side_balance.left_sessions} sessions started</div>
      </div>
      <div class="mini-stat">
        <div class="label">Right Total</div>
        <div class="val">${(side_balance.right_min / 60).toFixed(1)} hrs</div>
        <div class="label">${side_balance.right_sessions} sessions started</div>
      </div>
    </div>`;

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

  const napGapSel = getEl("napMergeGap") as HTMLSelectElement;
  const napMinSel = getEl("napMinDur") as HTMLSelectElement;
  const napExclChk = getEl("napExclBedtime") as HTMLInputElement;

  const updateNapRulesFromDom = () => {
    state.napRules = {
      merge_gap_min: Number(napGapSel.value) || 0,
      min_nap_min: Number(napMinSel.value) || 0,
      exclude_bedtime_onset: napExclChk.checked,
    };
    syncNapRuleControls();
    renderNapAdvisorOnly();
  };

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
}

async function loadLatestDevDb(): Promise<boolean> {
  try {
    const res = await fetch("/dev-db/latest", { cache: "no-store" });
    if (res.ok) {
      const fileName = res.headers.get("X-Db-Filename") || "BabyDaybook.db";
      const buf = new Uint8Array(await res.arrayBuffer());
      await loadFromBytes(buf, fileName);
      getEl("refreshDevDbBtn").hidden = false;
      return true;
    }
  } catch {
    // No dev middleware (e.g. static build)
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
