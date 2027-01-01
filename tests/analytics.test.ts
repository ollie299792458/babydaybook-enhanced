import fs from "node:fs";
import path from "node:path";
import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import {
  buildNapSettingAdvisor,
  classifyWeightSource,
  computeActionDurationMs,
  computeAnalyticsFromDb,
  computeFeedingEfficiencyComparison,
  computeWeightedSlopeGPerDay,
  consolidateDayNaps,
  DEFAULT_NAP_CONSOLIDATION_RULES,
  estimateWeightMaxStretchH,
  summarizeBreastPreference,
  summarizeNightTrainer,
} from "../src/analytics";
import type { BreastPreferenceDaily, BreastPreferenceSession } from "../src/types";
import { localTimeMs, splitIntervalByLocalDay } from "../src/time";
import { estimateWhoPercentile, WHO_BOYS_WEIGHT_KG, whoCurvesSeries } from "../src/who";
import { buildStandardCurves, estimatePercentileForStandard } from "../src/growthStandards";

const ROOT = path.resolve(__dirname, "..");

describe("time & DST splitting", () => {
  it("splits interval across midnight accurately", () => {
    const start = localTimeMs(2026, 9, 20, 22, 30, "Europe/London");
    const end = localTimeMs(2026, 9, 21, 1, 30, "Europe/London");
    const segs = splitIntervalByLocalDay(start, end, "Europe/London");

    expect(segs).toHaveLength(2);
    expect(segs[0].date).toBe("2026-09-20");
    expect(segs[0].dur_min).toBeCloseTo(90, 2);
    expect(segs[0].start_h).toBeCloseTo(22.5, 2);
    expect(segs[0].end_h).toBeCloseTo(24, 2);

    expect(segs[1].date).toBe("2026-09-21");
    expect(segs[1].dur_min).toBeCloseTo(90, 2);
    expect(segs[1].start_h).toBeCloseTo(0, 2);
    expect(segs[1].end_h).toBeCloseTo(1.5, 2);
  });

  it("handles UK DST fallback (25-hour day on 2026-10-25)", () => {
    // 00:30 BST (UTC+1, 23:30Z Oct 24) to 02:30 GMT (UTC+0, 02:30Z Oct 25) = 180 min
    const start = localTimeMs(2026, 10, 25, 0, 30, "Europe/London");
    const end = localTimeMs(2026, 10, 25, 2, 30, "Europe/London");
    const segs = splitIntervalByLocalDay(start, end, "Europe/London");

    expect(segs).toHaveLength(1);
    expect(segs[0].date).toBe("2026-10-25");
    expect(segs[0].dur_min).toBeCloseTo(180, 2);
    expect(segs[0].start_h).toBeGreaterThanOrEqual(0);
    expect(segs[0].end_h).toBeLessThanOrEqual(24);
  });
});

describe("action durations & WHO percentiles", () => {
  it("falls back to left_duration + right_duration for breastfeeding", () => {
    const ms = computeActionDurationMs({
      type: "breastfeeding",
      duration: 0,
      left_duration: 600_000,
      right_duration: 300_000,
      start_millis: 1000,
      end_millis: 2000,
    });
    expect(ms).toBe(900_000);
  });

  it("estimates WHO percentile ~50th for 3.3 kg boy at birth and monotonic 10% curves", () => {
    const pct = estimateWhoPercentile(3.3, 0, WHO_BOYS_WEIGHT_KG);
    expect(pct).toBeCloseTo(50, 1);

    const curves = whoCurvesSeries(12, WHO_BOYS_WEIGHT_KG);
    const w8 = curves.find((c) => c.week === 8)!;
    expect(w8.p3).toBeLessThan(w8.p10);
    expect(w8.p10).toBeLessThan(w8.p20);
    expect(w8.p20).toBeLessThan(w8.p30);
    expect(w8.p30).toBeLessThan(w8.p40);
    expect(w8.p40).toBeLessThan(w8.p50);
    expect(w8.p50).toBeLessThan(w8.p60);
    expect(w8.p60).toBeLessThan(w8.p70);
    expect(w8.p70).toBeLessThan(w8.p80);
    expect(w8.p80).toBeLessThan(w8.p90);
    expect(w8.p90).toBeLessThan(w8.p97);
    expect(estimateWhoPercentile(w8.p30, 8, WHO_BOYS_WEIGHT_KG)).toBeCloseTo(30, 0);
  });

  it("classifies weigh-in sources and downweights high-error home outliers", () => {
    expect(classifyWeightSource("Health Visitor & GP")).toEqual({
      source: "health_visitor",
      error_kg: 0.02,
    });
    expect(classifyWeightSource("Midwife")).toEqual({
      source: "clinical",
      error_kg: 0.02,
    });
    expect(classifyWeightSource("Semi accurate ")).toEqual({
      source: "uncertain",
      error_kg: 0.25,
    });
    expect(classifyWeightSource("")).toEqual({
      source: "home",
      error_kg: 0.15,
    });

    // Two clinical points at 30 g/day (0d -> 20d = +0.600 kg) + noisy home outlier
    const slope = computeWeightedSlopeGPerDay([
      { age_days: 0, value: 4.0, error_kg: 0.02 },
      { age_days: 10, value: 4.55, error_kg: 0.15 },
      { age_days: 20, value: 4.6, error_kg: 0.02 },
    ]);
    expect(slope).not.toBeNull();
    expect(slope!.g_per_day).toBeCloseTo(30, 0);
    expect(slope!.error_g_per_day).toBeLessThan(2);
  });

  it("supports UK-WHO, WHO, CDC 2000, and specialized Newborn curves", () => {
    // CDC 2000 boys at birth: median 3.53 kg, p3 2.36 kg, p97 4.45 kg
    expect(estimatePercentileForStandard(3.53, 0, "weight", "cdc-infant")).toBeCloseTo(50, 0);
    expect(estimatePercentileForStandard(2.36, 0, "weight", "cdc-infant")).toBeCloseTo(3, 0);
    expect(estimatePercentileForStandard(4.45, 0, "weight", "cdc-infant")).toBeCloseTo(97, 0);

    // UK-WHO has 0-2w gap + UK90 birth reference + 9 RCPCH centiles (0.4..99.6)
    const uk = buildStandardCurves(12, "weight", "uk-who-infant", "standard");
    expect(uk.meta.hasBirthGap).toBe(true);
    expect(uk.birthRefPoints.length).toBe(9);
    expect(uk.lines.map((l) => l.pct)).toEqual([0.4, 2, 9, 25, 50, 75, 91, 98, 99.6]);
    expect(uk.lines[0].points[0].week).toBeGreaterThanOrEqual(2);

    // Newborn view zooms to <= 4.5w
    const ukNb = buildStandardCurves(12, "weight", "uk-who-newborn", "standard+deciles");
    expect(ukNb.meta.isNewbornView).toBe(true);
    expect(ukNb.xMaxWeeks).toBeLessThanOrEqual(5);

    // Strict monotonicity across standards at end of 13w curve
    for (const std of ["uk-who-infant", "who-infant", "cdc-infant"] as const) {
      const built = buildStandardCurves(13, "weight", std, "standard+deciles");
      for (let i = 1; i < built.lines.length; i++) {
        const prev = built.lines[i - 1].points.at(-1)!.value;
        const cur = built.lines[i].points.at(-1)!.value;
        expect(cur).toBeGreaterThan(prev);
      }
    }
  });

  it("consolidates close split naps, micro-dozes, and bedtime-onset sleeps", () => {
    const t0 = Date.UTC(2026, 10, 28, 10, 0);
    const episodes = [
      // Cluster 1: 16m + 5m gap + 57m -> 1 nap (73m sleep)
      { start_ms: t0, end_ms: t0 + 16 * 60_000, start_h: 10.0, end_h: 10.27, dur_min: 16 },
      { start_ms: t0 + 21 * 60_000, end_ms: t0 + 78 * 60_000, start_h: 10.35, end_h: 11.3, dur_min: 57 },
      // Isolated micro-nap: 10m (dropped when min_nap_min=15)
      { start_ms: t0 + 150 * 60_000, end_ms: t0 + 160 * 60_000, start_h: 12.5, end_h: 12.67, dur_min: 10 },
      // Two micro fragments close together whose merged sleep >= 15m -> 1 consolidated nap
      { start_ms: t0 + 240 * 60_000, end_ms: t0 + 250 * 60_000, start_h: 14.0, end_h: 14.17, dur_min: 10 },
      { start_ms: t0 + 260 * 60_000, end_ms: t0 + 272 * 60_000, start_h: 14.33, end_h: 14.53, dur_min: 12 },
      // Late evening sleep crossing bedtime (20:42 for 157m -> midpoint ~22:00 >= 21.0)
      { start_ms: t0 + 642 * 60_000, end_ms: t0 + 799 * 60_000, start_h: 20.7, end_h: 23.32, dur_min: 157 },
    ];

    const smart = consolidateDayNaps(episodes, DEFAULT_NAP_CONSOLIDATION_RULES, 21);
    expect(smart.raw_count).toBe(6);
    expect(smart.merged_fragments).toBe(2);
    expect(smart.dropped_micro).toBe(1);
    expect(smart.dropped_bedtime).toBe(1);
    expect(smart.consolidated_count).toBe(2);

    const noMergeKeepBedtime = consolidateDayNaps(
      episodes,
      {
        night_continuation_gap_min: 0,
        merge_gap_min: 0,
        min_nap_min: 0,
        exclude_bedtime_onset: false,
      },
      21
    );
    expect(noMergeKeepBedtime.consolidated_count).toBe(6);
    expect(noMergeKeepBedtime.dropped_night_continuation).toBe(0);
    expect(noMergeKeepBedtime.merged_fragments).toBe(0);
    expect(noMergeKeepBedtime.dropped_micro).toBe(0);
    expect(noMergeKeepBedtime.dropped_bedtime).toBe(0);

    // Chained morning night-sleep continuations after prevNightEndMs (08:22)
    const nightEnd = Date.UTC(2026, 11, 23, 8, 22);
    const morningEpisodes = [
      // 08:43-09:41 (21m after 08:22 night sleep end) -> night continuation
      { start_ms: nightEnd + 21 * 60_000, end_ms: nightEnd + 79 * 60_000, start_h: 8.72, end_h: 9.68, dur_min: 58 },
      // 09:49-10:19 (8m after previous night continuation end) -> chained night continuation
      { start_ms: nightEnd + 87 * 60_000, end_ms: nightEnd + 117 * 60_000, start_h: 9.82, end_h: 10.32, dur_min: 30 },
      // 11:43-12:27 (84m wake window) -> real daytime nap
      { start_ms: nightEnd + 201 * 60_000, end_ms: nightEnd + 245 * 60_000, start_h: 11.72, end_h: 12.45, dur_min: 44 },
    ];
    const withNightRule = consolidateDayNaps(
      morningEpisodes,
      DEFAULT_NAP_CONSOLIDATION_RULES,
      21,
      nightEnd,
      8.37
    );
    expect(withNightRule.dropped_night_continuation).toBe(2);
    expect(withNightRule.consolidated_count).toBe(1);
    expect(withNightRule.actual_wake_h).toBeCloseTo(10.32, 2);

    const withoutNightRule = consolidateDayNaps(
      morningEpisodes,
      { ...DEFAULT_NAP_CONSOLIDATION_RULES, night_continuation_gap_min: 0 },
      21,
      nightEnd
    );
    expect(withoutNightRule.dropped_night_continuation).toBe(0);
    expect(withoutNightRule.consolidated_count).toBe(2); // first two merge under 20m gap
  });

  it("caps night stretch duration based on estimated weight", () => {
    expect(estimateWeightMaxStretchH(5.0)).toBe(5.0);
    expect(estimateWeightMaxStretchH(6.0)).toBe(7.0);
    expect(estimateWeightMaxStretchH(6.2)).toBe(7.5);
    expect(estimateWeightMaxStretchH(8.0)).toBe(10.0);
    expect(estimateWeightMaxStretchH(null)).toBe(6.0);
  });

  it("anchors Night Sleep Trainer to actual bedtime onset and excludes pre-bed feeds", async () => {
    const wasmPath = path.join(ROOT, "node_modules", "sql.js", "dist", "sql-wasm.wasm");
    const SQL = await initSqlJs({ locateFile: () => wasmPath });
    const db = new SQL.Database();
    try {
      const birthMs = localTimeMs(2026, 9, 1, 8, 0, "Europe/London");
      db.run(`CREATE TABLE babies (name TEXT, gender TEXT, birthday INTEGER, daytime_range TEXT, sleep_prediction_nap_count INTEGER);`);
      db.run(`INSERT INTO babies VALUES ('Baby', 'boy', ?, '08:00-21:00', 4);`, [birthMs]);
      db.run(`CREATE TABLE da_types (uid TEXT, title TEXT, color TEXT);`);
      db.run(`CREATE TABLE groups (uid TEXT, title TEXT);`);
      db.run(`CREATE TABLE growth (date_millis INTEGER, weight REAL, height REAL, head_size REAL, notes TEXT);`);
      db.run(`INSERT INTO growth VALUES (?, 5.5, 58, 39, 'Health Visitor');`, [birthMs]);
      db.run(`CREATE TABLE moments (date_millis INTEGER, description TEXT);`);
      db.run(`CREATE TABLE daily_actions (
        type TEXT, start_millis INTEGER, end_millis INTEGER, duration INTEGER,
        left_duration INTEGER, right_duration INTEGER, side TEXT,
        pee INTEGER, poo INTEGER, temperature REAL, volume REAL,
        group_uid TEXT, notes TEXT, user_uid TEXT
      );`);

      const ts = (m: number, d: number, hh: number, mm: number) =>
        localTimeMs(2026, m, d, hh, mm, "Europe/London");
      const ins = (type: string, s: number, e: number, dur = 0) =>
        db.run(
          `INSERT INTO daily_actions VALUES (?, ?, ?, ?, 0, 0, '', 0, 0, 0, 0, '', '', 'u1');`,
          [type, s, e, dur]
        );

      // Evening sleep 20:20-22:10 (ends before 22:30 cutoff, NOT bedtime)
      ins("breastfeeding", ts(12, 31, 20, 15), ts(12, 31, 20, 20), 300_000);
      ins("sleeping", ts(12, 31, 20, 20), ts(12, 31, 22, 10));
      // Awake pre-bedtime feeds at 22:30 and 00:02
      ins("breastfeeding", ts(12, 31, 22, 30), ts(12, 31, 22, 50), 1_200_000);
      ins("breastfeeding", localTimeMs(2027, 1, 1, 0, 2, "Europe/London"), localTimeMs(2027, 1, 1, 0, 8, "Europe/London"), 360_000);
      // Actual bedtime sleep 00:20-01:06 + feed + 01:11-05:58 + feed
      ins("sleeping", localTimeMs(2027, 1, 1, 0, 20, "Europe/London"), localTimeMs(2027, 1, 1, 1, 6, "Europe/London"));
      ins("breastfeeding", localTimeMs(2027, 1, 1, 1, 6, "Europe/London"), localTimeMs(2027, 1, 1, 1, 11, "Europe/London"), 300_000);
      ins("sleeping", localTimeMs(2027, 1, 1, 1, 11, "Europe/London"), localTimeMs(2027, 1, 1, 5, 58, "Europe/London"));
      ins("breastfeeding", localTimeMs(2027, 1, 1, 5, 58, "Europe/London"), localTimeMs(2027, 1, 1, 6, 6, "Europe/London"), 480_000);

      const res = computeAnalyticsFromDb(db, "late-bed.db", "Europe/London");
      const night = res.sleep.night_trainer.nights.find((n) => n.night_date === "2026-12-31");
      expect(night).toBeDefined();
      expect(night!.bedtime_time).toBe("00:20");
      expect(night!.bedtime_h).toBeCloseTo(24.33, 1);
      expect(night!.pre_bed_feeds_count).toBe(2);
      expect(night!.feeds).toHaveLength(2);
      expect(night!.feeds[0].time).toBe("01:06");
      expect(night!.feeds[0].is_first_stretch).toBe(true);
      expect(night!.feeds[1].time).toBe("05:58");

      const summary = summarizeNightTrainer(res.sleep.night_trainer, [night!], {
        scope: "whole_night",
      });
      expect(summary.latest_min_gap_h).toBeCloseTo(1.07, 1);
      expect(summary.latest_max_gap_h).toBeCloseTo(4.87, 1);
    } finally {
      db.close();
    }
  });

  it("compares breastfeeding efficiency in early vs recent and custom date modes", () => {
    const sessions = [
      { date: "2025-01-01", dur_min: 20 },
      { date: "2025-01-02", dur_min: 24 },
      { date: "2025-01-10", dur_min: 18 },
      { date: "2025-02-05", dur_min: 12 },
      { date: "2025-02-06", dur_min: 10 },
    ];
    const auto = computeFeedingEfficiencyComparison(sessions);
    expect(auto.mode).toBe("early_vs_recent");
    expect(auto.before_label).toBe("Early");
    expect(auto.after_label).toBe("Recent");
    expect(auto.before.avg_session_min).toBeCloseTo(20.7, 1);
    expect(auto.after.avg_session_min).toBeCloseTo(11.0, 1);

    const custom = computeFeedingEfficiencyComparison(sessions, "2025-01-10");
    expect(custom.mode).toBe("custom_date");
    expect(custom.before_label).toBe("Before 2025-01-10");
    expect(custom.after_label).toBe("After 2025-01-10");
    expect(custom.before.sessions).toBe(2);
    expect(custom.before.avg_session_min).toBeCloseTo(22.0, 1);
    expect(custom.after.sessions).toBe(2);
    expect(custom.after.avg_session_min).toBeCloseTo(11.0, 1);
  });

  it("summarizes worsening and improving breast preference trends accurately", () => {
    const makeDay = (
      dayNum: number,
      leftMin: number,
      rightMin: number,
      leftOnly: number,
      rightOnly: number,
      both: number
    ): BreastPreferenceDaily => {
      const tot = leftMin + rightMin;
      return {
        date: `2026-10-${String(dayNum).padStart(2, "0")}`,
        day_num: dayNum,
        left_min: leftMin,
        right_min: rightMin,
        total_min: tot,
        right_share_pct: tot > 0 ? Math.round((rightMin / tot) * 1000) / 10 : null,
        rolling7_right_share_pct: null,
        left_only_count: leftOnly,
        right_only_count: rightOnly,
        both_count: both,
        left_latches: leftOnly + both,
        right_latches: rightOnly + both,
        short_left_count: 0,
        short_right_count: 0,
        avg_left_latch_min: null,
        avg_right_latch_min: null,
        pump_left_ml: 20,
        pump_right_ml: 10,
        pump_both_ml: 0,
        pump_left_sessions: 1,
        pump_right_sessions: 1,
        pump_both_sessions: 0,
      };
    };

    // 15 days (14 full days + 1 partial day at end): prior 7d ~52% R, recent 7d ~68% R
    const worseningDaily: BreastPreferenceDaily[] = [
      ...Array.from({ length: 7 }, (_, i) => makeDay(i + 1, 48, 52, 1, 1, 2)),
      ...Array.from({ length: 7 }, (_, i) => makeDay(i + 8, 32, 68, 0, 3, 1)),
      makeDay(15, 5, 25, 0, 1, 0),
    ];

    const sessions: BreastPreferenceSession[] = [
      {
        date: "2026-10-10",
        hour: 9,
        period: "morning",
        left_min: 2,
        right_min: 14,
        feed_type: "both",
        short_left_latch: true,
        short_right_latch: false,
      },
      {
        date: "2026-10-10",
        hour: 14,
        period: "afternoon",
        left_min: 0,
        right_min: 16,
        feed_type: "right_only",
        short_left_latch: false,
        short_right_latch: false,
      },
      {
        date: "2026-10-10",
        hour: 23,
        period: "night",
        left_min: 10,
        right_min: 10,
        feed_type: "both",
        short_left_latch: false,
        short_right_latch: false,
      },
    ];

    const worsening = summarizeBreastPreference(worseningDaily, sessions, worseningDaily);
    expect(worsening.recent7_right_share_pct).toBeCloseTo(68, 1);
    expect(worsening.prior7_right_share_pct).toBeCloseTo(52, 1);
    expect(worsening.delta_7d_pts).toBeCloseTo(16, 1);
    expect(worsening.slope_14d_pts_per_week).toBeGreaterThan(0);
    expect(worsening.dominant_side).toBe("right");
    expect(worsening.severity).toBe("moderate");
    expect(worsening.trend).toBe("worsening");
    expect(worsening.avg_left_latch_min).toBeCloseTo(6, 1);
    expect(worsening.avg_right_latch_min).toBeCloseTo(13.3, 1);
    expect(worsening.short_left_count).toBe(1);
    expect(worsening.short_left_pct).toBeCloseTo(50, 1);
    expect(worsening.periods.find((p) => p.period === "afternoon")?.right_share_pct).toBe(100);
    expect(worsening.periods.find((p) => p.period === "night")?.right_share_pct).toBe(50);
    expect(worsening.pumping.has_side_data).toBe(true);
    expect(worsening.pumping.left_ml).toBe(300);
    expect(worsening.pumping.right_ml).toBe(150);

    // Improving scenario: prior 7d ~68% R -> recent 7d ~56% R
    const improvingDaily: BreastPreferenceDaily[] = [
      ...Array.from({ length: 7 }, (_, i) => makeDay(i + 1, 32, 68, 0, 3, 1)),
      ...Array.from({ length: 7 }, (_, i) => makeDay(i + 8, 44, 56, 1, 1, 2)),
      makeDay(15, 10, 10, 0, 0, 1),
    ];
    const improving = summarizeBreastPreference(improvingDaily, sessions, improvingDaily);
    expect(improving.delta_7d_pts).toBeCloseTo(-12, 1);
    expect(improving.trend).toBe("improving");

    // Left-preference recovery into balanced: prior 7d 42% R -> recent 7d 49% R
    const leftRecoveryDaily: BreastPreferenceDaily[] = [
      ...Array.from({ length: 7 }, (_, i) => makeDay(i + 1, 58, 42, 3, 0, 1)),
      ...Array.from({ length: 7 }, (_, i) => makeDay(i + 8, 51, 49, 1, 1, 2)),
      makeDay(15, 10, 10, 0, 0, 1),
    ];
    const leftRecovery = summarizeBreastPreference(leftRecoveryDaily, sessions, leftRecoveryDaily);
    expect(leftRecovery.dominant_side).toBe("balanced");
    expect(leftRecovery.trend).toBe("improving");

    // Left-preference worsening: prior 7d 48% R -> recent 7d 34% R
    const leftWorseningDaily: BreastPreferenceDaily[] = [
      ...Array.from({ length: 7 }, (_, i) => makeDay(i + 1, 52, 48, 1, 1, 2)),
      ...Array.from({ length: 7 }, (_, i) => makeDay(i + 8, 66, 34, 3, 0, 1)),
      makeDay(15, 10, 10, 0, 0, 1),
    ];
    const leftWorsening = summarizeBreastPreference(leftWorseningDaily, sessions, leftWorseningDaily);
    expect(leftWorsening.dominant_side).toBe("left");
    expect(leftWorsening.trend).toBe("worsening");

    // Complete last day (lastDateIsPartial = false) includes final day in recent7
    const fullDayCheck = summarizeBreastPreference(worseningDaily, sessions, worseningDaily, false);
    expect(fullDayCheck.recent7_right_share_pct).not.toBe(worsening.recent7_right_share_pct);
  });
});

describe("synthetic sql.js breast preference integration", () => {
  it("tracks breastfeeding preference and side-by-side pumping via side and left/right_volume", async () => {
    const wasmPath = path.join(ROOT, "node_modules", "sql.js", "dist", "sql-wasm.wasm");
    const SQL = await initSqlJs({ locateFile: () => wasmPath });

    const seedCommon = (db: import("sql.js").Database, includeSplitVolCols: boolean) => {
      const birthMs = localTimeMs(2026, 9, 1, 8, 0, "Europe/London");
      db.run(`CREATE TABLE babies (name TEXT, gender TEXT, birthday INTEGER, daytime_range TEXT, sleep_prediction_nap_count INTEGER);`);
      db.run(`INSERT INTO babies VALUES ('Baby', 'boy', ?, '08:00-21:00', 4);`, [birthMs]);
      db.run(`CREATE TABLE da_types (uid TEXT, title TEXT, color TEXT);`);
      db.run(`CREATE TABLE groups (uid TEXT, title TEXT);`);
      db.run(`CREATE TABLE growth (date_millis INTEGER, weight REAL, height REAL, head_size REAL, notes TEXT);`);
      db.run(`INSERT INTO growth VALUES (?, 3.5, 50, 35, 'Midwife');`, [birthMs]);
      db.run(`CREATE TABLE moments (date_millis INTEGER, description TEXT);`);
      db.run(
        `CREATE TABLE daily_actions (
          type TEXT, start_millis INTEGER, end_millis INTEGER, duration INTEGER,
          left_duration INTEGER, right_duration INTEGER, side TEXT,
          pee INTEGER, poo INTEGER, temperature REAL, volume REAL
          ${includeSplitVolCols ? ", left_volume REAL, right_volume REAL" : ""},
          group_uid TEXT, notes TEXT, user_uid TEXT
        );`
      );

      // 15 days of feeds shifting from 50% R (days 1-7) to 70% R (days 8-14) + partial day 15
      for (let d = 1; d <= 15; d++) {
        const dayStart = localTimeMs(2026, 9, d, 9, 0, "Europe/London");
        const isLate = d >= 8;
        const lMs = (isLate ? 6 : 10) * 60_000;
        const rMs = (isLate ? 14 : 10) * 60_000;
        if (includeSplitVolCols) {
          db.run(
            `INSERT INTO daily_actions VALUES ('breastfeeding', ?, ?, 0, ?, ?, 'right', 0, 0, 0, 0, 0, 0, '', '', 'u1');`,
            [dayStart, dayStart + lMs + rMs, lMs, rMs]
          );
          if (d % 2 === 0) {
            db.run(
              `INSERT INTO daily_actions VALUES ('breastfeeding', ?, ?, 0, 0, ?, 'right', 0, 0, 0, 0, 0, 0, '', '', 'u1');`,
              [dayStart + 3 * 3_600_000, dayStart + 3 * 3_600_000 + 12 * 60_000, 12 * 60_000]
            );
          }
          db.run(
            `INSERT INTO daily_actions VALUES ('pump', ?, ?, 600000, 0, 0, '', 0, 0, 0, 90, 60, 30, '', '', 'u1');`,
            [dayStart + 5 * 3_600_000, dayStart + 5 * 3_600_000 + 600_000]
          );
        } else {
          db.run(
            `INSERT INTO daily_actions VALUES ('breastfeeding', ?, ?, 0, ?, ?, 'right', 0, 0, 0, 0, '', '', 'u1');`,
            [dayStart, dayStart + lMs + rMs, lMs, rMs]
          );
          db.run(
            `INSERT INTO daily_actions VALUES ('pump', ?, ?, 300000, 0, 0, 'left', 0, 0, 0, 50, '', '', 'u1');`,
            [dayStart + 4 * 3_600_000, dayStart + 4 * 3_600_000 + 300_000]
          );
          db.run(
            `INSERT INTO daily_actions VALUES ('pump', ?, ?, 300000, 0, 0, 'right', 0, 0, 0, 30, '', '', 'u1');`,
            [dayStart + 5 * 3_600_000, dayStart + 5 * 3_600_000 + 300_000]
          );
        }
      }
    };

    // Case 1: pumping logged with side='left' / 'right' plus 'both' and untimed side-less bf
    const dbSide = new SQL.Database();
    try {
      seedCommon(dbSide, false);
      const extraMs = localTimeMs(2026, 9, 10, 18, 0, "Europe/London");
      dbSide.run(
        `INSERT INTO daily_actions VALUES ('pump', ?, ?, 300000, 0, 0, 'both', 0, 0, 0, 120, '', '', 'u1');`,
        [extraMs, extraMs + 300_000]
      );
      dbSide.run(
        `INSERT INTO daily_actions VALUES ('breastfeeding', ?, ?, 0, 0, 0, '', 0, 0, 0, 0, '', '', 'u1');`,
        [extraMs + 600_000, extraMs + 900_000]
      );
      const res = computeAnalyticsFromDb(dbSide, "synthetic-side.db", "Europe/London");
      const bp = res.feeding.breast_preference;
      expect(bp.daily.length).toBe(15);
      expect(bp.weekly.length).toBe(3);
      expect(bp.sessions.length).toBe(15);
      expect(bp.summary.trend).toBe("worsening");
      expect(bp.summary.pumping.has_side_data).toBe(true);
      expect(bp.summary.pumping.left_ml).toBe(750);
      expect(bp.summary.pumping.right_ml).toBe(450);
      expect(bp.summary.pumping.both_sessions).toBe(1);
      expect(bp.summary.pumping.both_ml).toBe(120);
      expect(res.insights.some((i) => i.title === "Breast Preference")).toBe(true);
      expect(Number.isNaN(bp.summary.recent7_right_share_pct ?? 0)).toBe(false);
    } finally {
      dbSide.close();
    }

    // Case 2: pumping logged with left_volume / right_volume columns
    const dbSplit = new SQL.Database();
    try {
      seedCommon(dbSplit, true);
      const res = computeAnalyticsFromDb(dbSplit, "synthetic-split.db", "Europe/London");
      const bp = res.feeding.breast_preference;
      expect(bp.summary.pumping.has_side_data).toBe(true);
      expect(bp.summary.pumping.left_ml).toBe(900);
      expect(bp.summary.pumping.right_ml).toBe(450);
      expect(bp.summary.right_only_count).toBeGreaterThan(0);
    } finally {
      dbSplit.close();
    }
  });
});

function createSyntheticDb(SQL: Awaited<ReturnType<typeof initSqlJs>>) {
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE babies (
      name TEXT,
      gender TEXT,
      birthday INTEGER,
      daytime_range TEXT
    );
    CREATE TABLE da_types (
      uid TEXT,
      title TEXT,
      color TEXT
    );
    CREATE TABLE groups (
      uid TEXT,
      title TEXT
    );
    CREATE TABLE daily_actions (
      type TEXT,
      start_millis INTEGER,
      end_millis INTEGER,
      duration INTEGER,
      left_duration INTEGER,
      right_duration INTEGER,
      side TEXT,
      pee INTEGER,
      poo INTEGER,
      temperature REAL,
      volume REAL,
      group_uid TEXT,
      notes TEXT,
      user_uid TEXT
    );
    CREATE TABLE growth (
      date_millis INTEGER,
      weight REAL,
      height REAL,
      head_size REAL,
      notes TEXT
    );
    CREATE TABLE moments (
      date_millis INTEGER,
      description TEXT
    );
  `);

  const birthMs = Date.UTC(2025, 0, 1, 9, 0);
  db.run(`INSERT INTO babies VALUES ('Sample Baby', 'boy', ${birthMs}, '08:00-21:00')`);
  db.run(`INSERT INTO da_types VALUES ('custom_exercise_uid', 'Exercises', '#C51162')`);
  db.run(`INSERT INTO groups VALUES ('g_bm', 'Breast milk'), ('g_form', 'Formula'), ('g_sling', 'Sling'), ('g_awake', 'Awake'), ('g_vitd', 'Vitamin D'), ('g_swim', 'Swimming')`);

  const insertAction = db.prepare(
    `INSERT INTO daily_actions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (let d = 0; d < 32; d++) {
    const dayBase = Date.UTC(2025, 0, 1 + d, 0, 0);
    // Overnight sleep (00:00 -> 07:30), morning continuation (08:00 -> 08:40), split daytime nap, and bedtime onset
    insertAction.run(["sleeping", dayBase, dayBase + 7.5 * 3_600_000, 7.5 * 3_600_000, 0, 0, "", 0, 0, 0, 0, "", "", "u1"]);
    insertAction.run(["sleeping", dayBase + 8 * 3_600_000, dayBase + (8 + 40 / 60) * 3_600_000, 40 * 60_000, 0, 0, "", 0, 0, 0, 0, "", "", "u1"]);
    insertAction.run(["sleeping", dayBase + 10.5 * 3_600_000, dayBase + 11 * 3_600_000, 30 * 60_000, 0, 0, "", 0, 0, 0, 0, "", "", "u1"]);
    insertAction.run(["sleeping", dayBase + (11 + 10 / 60) * 3_600_000, dayBase + 12 * 3_600_000, 50 * 60_000, 0, 0, "", 0, 0, 0, 0, "", "", "u1"]);
    insertAction.run(["sleeping", dayBase + 21.25 * 3_600_000, dayBase + 23.75 * 3_600_000, 2.5 * 3_600_000, 0, 0, "", 0, 0, 0, 0, "", "", "u1"]);
    // Breastfeeding with duration=0 relying on left+right (includes pre-22:00 tank-up and overnight feeds)
    const bfMin = d < 16 ? 24 : 14;
    insertAction.run(["breastfeeding", dayBase + 1.5 * 3_600_000, 0, 0, (bfMin / 2) * 60_000, (bfMin / 2) * 60_000, "left", 0, 0, 0, 0, "", "", "u1"]);
    insertAction.run(["breastfeeding", dayBase + 4.75 * 3_600_000, 0, 0, (bfMin / 2) * 60_000, (bfMin / 2) * 60_000, "right", 0, 0, 0, 0, "", "", "u1"]);
    insertAction.run(["breastfeeding", dayBase + 8.8 * 3_600_000, 0, 0, (bfMin / 2) * 60_000, (bfMin / 2) * 60_000, "left", 0, 0, 0, 0, "", "", "u1"]);
    insertAction.run(["breastfeeding", dayBase + 14 * 3_600_000, 0, 0, (bfMin / 2) * 60_000, (bfMin / 2) * 60_000, "right", 0, 0, 0, 0, "", "", "u1"]);
    insertAction.run(["breastfeeding", dayBase + 21.0 * 3_600_000, 0, 0, (bfMin / 2) * 60_000, (bfMin / 2) * 60_000, "left", 0, 0, 0, 0, "", "", "u1"]);
    // Bottle, diaper, walk, tummy time, vitamin D
    insertAction.run(["bottle", dayBase + 17 * 3_600_000, 0, 0, 0, 0, "", 0, 0, 0, d < 16 ? 20 : 50, "g_bm", "", "u2"]);
    insertAction.run(["diaper_change", dayBase + 9 * 3_600_000, 0, 0, 0, 0, "", 1, d % 2, 0, 0, "", "", "u2"]);
    insertAction.run(["walking_outside", dayBase + 12 * 3_600_000, dayBase + 12.5 * 3_600_000, 30 * 60_000, 0, 0, "", 0, 0, 0, 0, "g_sling", "", "u1"]);
    insertAction.run(["tummy_time", dayBase + 15 * 3_600_000, dayBase + 15.2 * 3_600_000, 12 * 60_000, 0, 0, "", 0, 0, 0, 0, "g_awake", "", "u1"]);
    insertAction.run(["medicine", dayBase + 9.5 * 3_600_000, 0, 0, 0, 0, "", 0, 0, 0, 0, "g_vitd", "", "u1"]);
    if (d % 7 === 0) {
      insertAction.run(["custom_exercise_uid", dayBase + 16 * 3_600_000, 0, 0, 0, 0, "", 0, 0, 0, 0, "g_swim", "", "u1"]);
    }
  }
  insertAction.free();

  db.run(`INSERT INTO growth VALUES
    (${birthMs}, 3.5, 50.0, 35.0, 'Birth'),
    (${birthMs + 10 * 86_400_000}, 3.7, 0.0, 0.0, 'Health Visitor'),
    (${birthMs + 20 * 86_400_000}, 4.02, 0.0, 0.0, 'Home'),
    (${birthMs + 30 * 86_400_000}, 4.2, 54.0, 37.2, 'Health Visitor')
  `);
  db.run(`INSERT INTO moments VALUES (${birthMs + 14 * 86_400_000}, 'First smile')`);
  return db;
}

describe("sql.js integration", () => {
  it("computes analytics cleanly on a synthetic BabyDaybook database", async () => {
    const wasmPath = path.join(ROOT, "node_modules", "sql.js", "dist", "sql-wasm.wasm");
    const SQL = await initSqlJs({ locateFile: () => wasmPath });
    const db = createSyntheticDb(SQL);
    try {
      const res = computeAnalyticsFromDb(db, "sample.db", "UTC");
      expect(res.meta.baby_name).toBe("Sample Baby");
      expect(res.kpis.total_actions).toBeGreaterThan(200);
      expect(res.growth.weight).toHaveLength(4);
      expect(res.growth.length).toHaveLength(2);
      expect(res.growth.head).toHaveLength(2);
      expect(res.milestones_and_health.moments).toHaveLength(1);

      const wa = res.growth.weight_assessment;
      expect(wa.hv_intervals).toHaveLength(1);
      expect(wa.latest_hv_gain!.g_per_day).toBeCloseTo(25, 0);
      expect(wa.home_residuals).toHaveLength(1);
      expect(wa.home_residuals[0].within_margin).toBe(true);

      expect(res.feeding.efficiency_comparison.mode).toBe("early_vs_recent");
      expect(res.feeding.efficiency_comparison.before.avg_session_min).toBeGreaterThan(
        res.feeding.efficiency_comparison.after.avg_session_min
      );
      expect(res.activities_and_diapers.exercise_breakdown).toEqual([
        { group: "Swimming", count: 5 },
      ]);

      expect(res.feeding.day_night_daily).toHaveLength(32);
      expect(res.feeding.day_night_weekly.length).toBeGreaterThanOrEqual(5);
      expect(res.feeding.breast_preference.daily).toHaveLength(32);
      expect(Number.isNaN(res.feeding.breast_preference.summary.right_share_pct)).toBe(false);
      expect(Number.isNaN(res.feeding.breast_preference.summary.left_share_pct)).toBe(false);
      expect(res.feeding.bottle_attempts).toHaveLength(32);
      for (const b of res.feeding.bottle_attempts) {
        expect(Number.isNaN(b.rolling5_ml)).toBe(false);
        expect(["taste", "partial", "good", "full"]).toContain(b.tier);
        expect(["morning", "afternoon", "evening", "night"]).toContain(b.period);
      }

      const adv = res.sleep.nap_advisor;
      expect(adv.recommended_nap_count).toBeGreaterThanOrEqual(1);
      expect(adv.recommended_nap_count).toBeLessThanOrEqual(10);
      expect(adv.daytime_range.length).toBeGreaterThan(0);
      expect(adv.raw_recommended_nap_count).toBeGreaterThanOrEqual(adv.recommended_nap_count);
      expect(adv.daytime_window_stats.wake_median_h).not.toBeNull();
      expect(adv.daytime_window_stats.wake_median_h!).toBeGreaterThan(6);
      expect(adv.daytime_window_stats.wake_median_h!).toBeLessThan(11);
      expect(adv.daytime_window_stats.bed_median_h).not.toBeNull();
      expect(adv.daytime_window_stats.bed_median_h!).toBeGreaterThan(19);
      expect(adv.daytime_window_stats.bed_median_h!).toBeLessThan(25);
      expect(adv.daytime_window_stats.suggested_range).toMatch(/^\d{2}:\d{2}-\d{2}:\d{2}$/);
      expect(adv.distribution.reduce((s, b) => s + b.probability, 0)).toBeCloseTo(1, 2);
      expect(adv.total_dropped_night_continuation).toBeGreaterThan(0);
      expect(adv.total_merged_fragments).toBeGreaterThan(0);

      const expectedAction = (rec: number, cfg: number | null) =>
        cfg === null ? "set" : rec > cfg ? "raise" : rec < cfg ? "lower" : "keep";

      const adv14Smart = buildNapSettingAdvisor(res.sleep.daily.slice(-14), {
        configuredAppNapCount: adv.configured_app_nap_count,
        dayStartHour: adv.day_start_hour,
        dayEndHour: adv.day_end_hour,
        lastDate: adv.last_date,
        lastDateIsPartial: adv.last_date_is_partial,
        rules: DEFAULT_NAP_CONSOLIDATION_RULES,
      });
      expect(adv14Smart.window_days).toBeLessThan(adv.window_days);
      expect(adv14Smart.total_dropped_night_continuation).toBeGreaterThan(0);
      expect(adv14Smart.action).toBe(
        expectedAction(adv14Smart.recommended_nap_count, adv14Smart.configured_app_nap_count)
      );

      const adv14NoNightRule = buildNapSettingAdvisor(res.sleep.daily.slice(-14), {
        configuredAppNapCount: adv.configured_app_nap_count,
        dayStartHour: adv.day_start_hour,
        dayEndHour: adv.day_end_hour,
        lastDate: adv.last_date,
        lastDateIsPartial: adv.last_date_is_partial,
        rules: { ...DEFAULT_NAP_CONSOLIDATION_RULES, night_continuation_gap_min: 0 },
      });
      expect(adv14Smart.consolidated_avg).toBeLessThan(adv14NoNightRule.consolidated_avg);

      const adv14Raw = buildNapSettingAdvisor(res.sleep.daily.slice(-14), {
        configuredAppNapCount: adv.configured_app_nap_count,
        dayStartHour: adv.day_start_hour,
        dayEndHour: adv.day_end_hour,
        lastDate: adv.last_date,
        lastDateIsPartial: adv.last_date_is_partial,
        rules: {
          night_continuation_gap_min: 0,
          merge_gap_min: 0,
          min_nap_min: 0,
          exclude_bedtime_onset: false,
        },
      });
      expect(adv14Smart.consolidated_avg).toBeLessThanOrEqual(adv14Raw.consolidated_avg);
      expect(adv14Raw.action).toBe(
        expectedAction(adv14Raw.recommended_nap_count, adv14Raw.configured_app_nap_count)
      );

      const nt = res.sleep.night_trainer;
      expect(nt.nights.length).toBeGreaterThan(0);
      expect(nt.est_weight_kg).not.toBeNull();
      expect(nt.nights.some((n) => n.had_tank_up)).toBe(true);

      const sumWhole = summarizeNightTrainer(nt, nt.nights.slice(-14), {
        scope: "whole_night",
        dayNightDailySlice: res.feeding.day_night_daily.slice(-14),
      });
      const sumFirst = summarizeNightTrainer(nt, nt.nights.slice(-14), {
        scope: "first_stretch",
        dayNightDailySlice: res.feeding.day_night_daily.slice(-14),
      });
      expect(sumWhole.recommended_min_h).toBeLessThanOrEqual(sumWhole.weight_max_stretch_h);
      expect(sumWhole.projection).toHaveLength(21);
      for (const p of sumWhole.projection) {
        expect(p.projected_min_h).toBeLessThanOrEqual(p.weight_cap_h);
      }
      expect(sumFirst.total_feeds).toBeLessThan(sumWhole.total_feeds);

      const json = JSON.stringify(res);
      expect(json.length).toBeGreaterThan(1_000);
    } finally {
      db.close();
    }
  });

  it("parses optional local backup in data/ cleanly", async () => {
    const dataDir = path.join(ROOT, "data");
    const dbFiles = fs.existsSync(dataDir)
      ? fs.readdirSync(dataDir).filter((f) => f.endsWith(".db")).sort()
      : [];
    if (!dbFiles.length) {
      return;
    }

    const latestName = dbFiles[dbFiles.length - 1];
    const dbPath = path.join(dataDir, latestName);
    const wasmPath = path.join(ROOT, "node_modules", "sql.js", "dist", "sql-wasm.wasm");
    const SQL = await initSqlJs({
      locateFile: () => wasmPath,
    });

    const bytes = new Uint8Array(fs.readFileSync(dbPath));
    const db = new SQL.Database(bytes);
    try {
      const res = computeAnalyticsFromDb(db, latestName);
      expect(res.kpis.total_actions).toBeGreaterThan(0);
      expect(Number.isNaN(res.kpis.avg7_sleep_h)).toBe(false);
      expect(JSON.stringify(res).length).toBeGreaterThan(1_000);
    } finally {
      db.close();
    }
  });
});
