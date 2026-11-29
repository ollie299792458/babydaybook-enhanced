import fs from "node:fs";
import path from "node:path";
import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import {
  classifyWeightSource,
  computeActionDurationMs,
  computeAnalyticsFromDb,
  computeWeightedSlopeGPerDay,
} from "../src/analytics";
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
    // Overnight sleep (00:00 -> 07:00) and daytime nap (10:00 -> 11:30)
    insertAction.run(["sleeping", dayBase, dayBase + 7 * 3_600_000, 7 * 3_600_000, 0, 0, "", 0, 0, 0, 0, "", "", "u1"]);
    insertAction.run(["sleeping", dayBase + 10 * 3_600_000, dayBase + 11.5 * 3_600_000, 1.5 * 3_600_000, 0, 0, "", 0, 0, 0, 0, "", "", "u1"]);
    // Breastfeeding with duration=0 relying on left+right
    const bfMin = d < 16 ? 24 : 14;
    insertAction.run(["breastfeeding", dayBase + 8 * 3_600_000, 0, 0, (bfMin / 2) * 60_000, (bfMin / 2) * 60_000, "left", 0, 0, 0, 0, "", "", "u1"]);
    insertAction.run(["breastfeeding", dayBase + 14 * 3_600_000, 0, 0, (bfMin / 2) * 60_000, (bfMin / 2) * 60_000, "right", 0, 0, 0, 0, "", "", "u1"]);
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
