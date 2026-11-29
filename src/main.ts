import "./styles.css";
import {
  ACTOGRAM_LAYER_DEFS,
  cssVar,
  escapeHtml,
  formatHours,
  renderActogram,
  renderDualLineChart,
  renderExerciseChart,
  renderFeedIntervalChart,
  renderGrowthWhoChart,
  renderLongestStretchChart,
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
import type { AnalyticsResult, GrowthMetricKey } from "./types";

type TabId = "rhythm" | "sleep" | "feeding" | "growth" | "activities";
type RangeFilter = "all" | "30" | "14";

const savedStd = (localStorage.getItem("bd_growth_standard") || "uk-who-infant") as GrowthStandardId;
const savedCentileMode = (localStorage.getItem("bd_centile_mode") || "standard+deciles") as CentileDisplayMode;

const state: {
  data: AnalyticsResult | null;
  range: RangeFilter;
  activeTab: TabId;
  showMilestones: boolean;
  growthMetric: GrowthMetricKey;
  weightSource: WeightSourceFilter;
  growthStandard: GrowthStandardId;
  centileMode: CentileDisplayMode;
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

function renderSleepTab(): void {
  const data = state.data;
  if (!data) return;
  const sleepDaily = sliceByRange(data.sleep.daily);
  const milestoneDates = new Set(data.milestones_and_health.moments.map((m) => m.date));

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

function renderFeedingTab(): void {
  const data = state.data;
  if (!data) return;
  const { side_balance, efficiency_comparison, intervals_by_week } = data.feeding;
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

  const cmp = efficiency_comparison;
  getEl("feedingCompareCard").innerHTML = `
    <div class="stat-pair-grid">
      <div class="mini-stat">
        <div class="label">${escapeHtml(cmp.before_label)} (${cmp.before.days}d)</div>
        <div class="val">${cmp.before.avg_session_min} min/feed</div>
        <div class="label">${cmp.before.daily_min} min/day · ${cmp.before.sessions_per_day} feeds/day</div>
      </div>
      <div class="mini-stat">
        <div class="label">${escapeHtml(cmp.after_label)} (${cmp.after.days}d)</div>
        <div class="val" style="color:var(--accent)">${cmp.after.avg_session_min} min/feed</div>
        <div class="label">${cmp.after.daily_min} min/day · ${cmp.after.sessions_per_day} feeds/day</div>
      </div>
    </div>`;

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

async function init(): Promise<void> {
  bindUI();
  try {
    const res = await fetch("/dev-db/latest", { cache: "no-store" });
    if (res.ok) {
      const fileName = res.headers.get("X-Db-Filename") || "BabyDaybook.db";
      const buf = new Uint8Array(await res.arrayBuffer());
      await loadFromBytes(buf, fileName);
      return;
    }
  } catch {
    // No dev middleware (e.g. static build) — show dropzone
  }
  setText("metaSubtitle", "Drop a Baby Daybook .db backup to view analytics locally.");
  getEl("emptyDropzone").hidden = false;
}

init().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  setText("metaSubtitle", `Error: ${msg}`);
});
