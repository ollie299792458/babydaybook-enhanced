import type { Database } from "sql.js";
import {
  addCalendarDays,
  diffCalendarDays,
  getDefaultTimeZone,
  getLocalParts,
  isInDaytimeWindow,
  localTimeMs,
  parseDaytimeRange,
  splitIntervalByLocalDay,
} from "./time";
import type {
  ActionMeta,
  ActogramDay,
  ActogramEvent,
  AnalyticsResult,
  BottleAttempt,
  BottleTimeOfDayPeriod,
  BottleUptakeTier,
  BreastPreferenceDaily,
  BreastPreferenceFeedType,
  BreastPreferencePeriodKey,
  BreastPreferencePeriodStat,
  BreastPreferenceSession,
  BreastPreferenceSeverity,
  BreastPreferenceSummary,
  BreastPreferenceTrend,
  BreastPreferenceWeekly,
  CaregiverSummary,
  CircadianHour,
  ConsolidatedNapDay,
  DayNightFeedDaily,
  DayNightFeedWeekly,
  DaytimeSleepEpisode,
  DiaperDaily,
  FeedingDaily,
  FeedingEfficiencyComparison,
  FeedingPeriodStats,
  FeedingSessionPoint,
  FeedIntervalWeek,
  GrowthPoint,
  HomeWeighInResidual,
  InsightItem,
  NapConsolidationRules,
  NapCountBucket,
  NapSettingAdvisorData,
  NapSettingRecommendationAction,
  NightFeedEvent,
  NightTrainerData,
  NightTrainerNight,
  NightTrainerProjectionPoint,
  NightTrainerScope,
  NightTrainerSummary,
  SleepDaily,
  SleepWeekly,
  TummyDaily,
  VitaminDDay,
  WalkDaily,
  WeightAssessment,
  WeightGainInterval,
  WeightSource,
} from "./types";
import {
  estimateWhoPercentile,
  WHO_BOYS_HEAD_CM,
  WHO_BOYS_LENGTH_CM,
  WHO_BOYS_WEIGHT_KG,
  whoCurvesSeries,
} from "./who";

export const ACTION_META: Record<string, ActionMeta> = {
  sleeping: { label: "Sleep", color: "#5B8E3A" },
  breastfeeding: { label: "Breastfeeding", color: "#D9467A" },
  bottle: { label: "Bottle", color: "#1E88E5" },
  pump: { label: "Pump", color: "#7E57C2" },
  diaper_change: { label: "Diaper", color: "#26A69A" },
  walking_outside: { label: "Walk", color: "#458B88" },
  tummy_time: { label: "Tummy Time", color: "#E6A100" },
  medicine: { label: "Medicine", color: "#E53935" },
  bath: { label: "Bath", color: "#2962FF" },
  doctor_visit: { label: "Doctor Visit", color: "#EC407A" },
  temperature: { label: "Temperature", color: "#B71C1C" },
  vaccination: { label: "Vaccination", color: "#9C27B0" },
  symptom: { label: "Symptom", color: "#FF7043" },
  playtime: { label: "Playtime", color: "#A1887F" },
  other: { label: "Other", color: "#78909C" },
};

export interface DailyActionRow {
  type: string;
  start_millis: number;
  end_millis: number;
  duration: number;
  left_duration: number;
  right_duration: number;
  side: string;
  pee: number;
  poo: number;
  temperature: number;
  volume: number;
  left_volume?: number;
  right_volume?: number;
  group_uid: string;
  notes: string;
  user_uid: string;
}

export const SHORT_LATCH_THRESHOLD_MIN = 3;

const BP_PERIOD_DEFS: ReadonlyArray<{ key: BreastPreferencePeriodKey; label: string }> = [
  { key: "morning", label: "Morning (08–12)" },
  { key: "afternoon", label: "Afternoon (12–17)" },
  { key: "evening", label: "Evening (17–21)" },
  { key: "night", label: "Night (21–08)" },
];

function computeWindowRightShare(rows: BreastPreferenceDaily[]): number | null {
  let l = 0;
  let r = 0;
  for (const row of rows) {
    l += row.left_min;
    r += row.right_min;
  }
  const tot = l + r;
  return tot > 0 ? round1((r / tot) * 100) : null;
}

function computeRightShareSlopePerWeek(rows: BreastPreferenceDaily[]): number | null {
  const pts: Array<{ x: number; y: number }> = [];
  rows.forEach((row, idx) => {
    if (row.right_share_pct !== null) {
      pts.push({ x: idx, y: row.right_share_pct });
    }
  });
  if (pts.length < 4) return null;
  const meanX = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const meanY = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  let num = 0;
  let den = 0;
  for (const p of pts) {
    const dx = p.x - meanX;
    num += dx * (p.y - meanY);
    den += dx * dx;
  }
  if (den <= 0) return null;
  return round1((num / den) * 7);
}

export function summarizeBreastPreference(
  daily: BreastPreferenceDaily[],
  sessions: BreastPreferenceSession[],
  trendSourceDaily?: BreastPreferenceDaily[],
  lastDateIsPartial = true
): BreastPreferenceSummary {
  let leftMin = 0;
  let rightMin = 0;
  let pumpLeftMl = 0;
  let pumpRightMl = 0;
  let pumpBothMl = 0;
  let pumpLeftSessions = 0;
  let pumpRightSessions = 0;
  let pumpBothSessions = 0;

  for (const d of daily) {
    leftMin += d.left_min;
    rightMin += d.right_min;
    pumpLeftMl += d.pump_left_ml;
    pumpRightMl += d.pump_right_ml;
    pumpBothMl += d.pump_both_ml;
    pumpLeftSessions += d.pump_left_sessions;
    pumpRightSessions += d.pump_right_sessions;
    pumpBothSessions += d.pump_both_sessions;
  }

  let leftSessions = 0;
  let rightSessions = 0;
  let leftLatchSum = 0;
  let rightLatchSum = 0;
  let leftOnlyCount = 0;
  let rightOnlyCount = 0;
  let bothCount = 0;
  let shortLeftCount = 0;
  let shortRightCount = 0;

  const periodBuckets = new Map<
    BreastPreferencePeriodKey,
    {
      feeds: number;
      leftMin: number;
      rightMin: number;
      leftOnly: number;
      rightOnly: number;
      both: number;
      leftLatches: number;
      rightLatches: number;
      shortLeft: number;
      shortRight: number;
    }
  >();
  for (const pd of BP_PERIOD_DEFS) {
    periodBuckets.set(pd.key, {
      feeds: 0,
      leftMin: 0,
      rightMin: 0,
      leftOnly: 0,
      rightOnly: 0,
      both: 0,
      leftLatches: 0,
      rightLatches: 0,
      shortLeft: 0,
      shortRight: 0,
    });
  }

  for (const s of sessions) {
    if (s.feed_type === "left_only") leftOnlyCount += 1;
    else if (s.feed_type === "right_only") rightOnlyCount += 1;
    else bothCount += 1;

    if (s.left_min > 0) {
      leftSessions += 1;
      leftLatchSum += s.left_min;
    }
    if (s.right_min > 0) {
      rightSessions += 1;
      rightLatchSum += s.right_min;
    }
    if (s.short_left_latch) shortLeftCount += 1;
    if (s.short_right_latch) shortRightCount += 1;

    const bucket = periodBuckets.get(s.period);
    if (bucket) {
      bucket.feeds += 1;
      bucket.leftMin += s.left_min;
      bucket.rightMin += s.right_min;
      if (s.feed_type === "left_only") bucket.leftOnly += 1;
      else if (s.feed_type === "right_only") bucket.rightOnly += 1;
      else bucket.both += 1;
      if (s.left_min > 0) bucket.leftLatches += 1;
      if (s.right_min > 0) bucket.rightLatches += 1;
      if (s.short_left_latch) bucket.shortLeft += 1;
      if (s.short_right_latch) bucket.shortRight += 1;
    }
  }

  const totalMin = leftMin + rightMin;
  const rightSharePct = totalMin > 0 ? round1((rightMin / totalMin) * 100) : 50;
  const leftSharePct = totalMin > 0 ? round1(100 - rightSharePct) : 50;
  const totalSessions = sessions.length;
  const leftOnlyPct = totalSessions > 0 ? round1((leftOnlyCount / totalSessions) * 100) : 0;
  const rightOnlyPct = totalSessions > 0 ? round1((rightOnlyCount / totalSessions) * 100) : 0;

  const source = trendSourceDaily ?? daily;
  const fullSource = lastDateIsPartial && source.length > 7 ? source.slice(0, -1) : source;
  const recent7Rows = fullSource.slice(-7);
  const prior7Rows = fullSource.length > 7 ? fullSource.slice(-14, -7) : [];
  const last14Rows = fullSource.slice(-14);

  const recent7RightPct = computeWindowRightShare(recent7Rows);
  const prior7RightPct = prior7Rows.length > 0 ? computeWindowRightShare(prior7Rows) : null;
  const delta7dPts =
    recent7RightPct !== null && prior7RightPct !== null
      ? round1(recent7RightPct - prior7RightPct)
      : null;
  const slope14dPtsPerWeek = computeRightShareSlopePerWeek(last14Rows);

  const basisPct = recent7RightPct ?? rightSharePct;
  const dominantSide: "right" | "left" | "balanced" =
    basisPct >= 55 ? "right" : basisPct <= 45 ? "left" : "balanced";
  const dominance = Math.max(basisPct, 100 - basisPct);
  const severity: BreastPreferenceSeverity =
    dominance < 55 ? "balanced" : dominance < 62 ? "mild" : dominance < 70 ? "moderate" : "strong";

  let trend: BreastPreferenceTrend = "insufficient";
  if (recent7RightPct !== null && prior7RightPct !== null) {
    const distDelta = round1(Math.abs(recent7RightPct - 50) - Math.abs(prior7RightPct - 50));
    trend = distDelta >= 2.5 ? "worsening" : distDelta <= -2.5 ? "improving" : "stable";
  }

  const periods: BreastPreferencePeriodStat[] = BP_PERIOD_DEFS.map((pd) => {
    const b = periodBuckets.get(pd.key)!;
    const pTot = b.leftMin + b.rightMin;
    return {
      period: pd.key,
      label: pd.label,
      feeds: b.feeds,
      left_min: round1(b.leftMin),
      right_min: round1(b.rightMin),
      right_share_pct: pTot > 0 ? round1((b.rightMin / pTot) * 100) : null,
      left_only_count: b.leftOnly,
      right_only_count: b.rightOnly,
      both_count: b.both,
      left_only_pct: b.feeds > 0 ? round1((b.leftOnly / b.feeds) * 100) : 0,
      right_only_pct: b.feeds > 0 ? round1((b.rightOnly / b.feeds) * 100) : 0,
      avg_left_latch_min: b.leftLatches > 0 ? round1(b.leftMin / b.leftLatches) : null,
      avg_right_latch_min: b.rightLatches > 0 ? round1(b.rightMin / b.rightLatches) : null,
      short_left_count: b.shortLeft,
      short_right_count: b.shortRight,
    };
  });

  const pumpTotalMl = pumpLeftMl + pumpRightMl;
  const hasPumpSideData = pumpTotalMl > 0 || pumpLeftSessions + pumpRightSessions > 0;
  const pumpLeftShare = pumpTotalMl > 0 ? round1((pumpLeftMl / pumpTotalMl) * 100) : null;
  const pumpRightShare = pumpLeftShare !== null ? round1(100 - pumpLeftShare) : null;

  return {
    window_days: daily.length,
    left_min: round1(leftMin),
    right_min: round1(rightMin),
    left_share_pct: leftSharePct,
    right_share_pct: rightSharePct,
    left_sessions: leftSessions,
    right_sessions: rightSessions,
    left_only_count: leftOnlyCount,
    right_only_count: rightOnlyCount,
    both_count: bothCount,
    left_only_pct: leftOnlyPct,
    right_only_pct: rightOnlyPct,
    avg_left_latch_min: leftSessions > 0 ? round1(leftLatchSum / leftSessions) : null,
    avg_right_latch_min: rightSessions > 0 ? round1(rightLatchSum / rightSessions) : null,
    short_left_count: shortLeftCount,
    short_left_pct: leftSessions > 0 ? round1((shortLeftCount / leftSessions) * 100) : 0,
    short_right_count: shortRightCount,
    short_right_pct: rightSessions > 0 ? round1((shortRightCount / rightSessions) * 100) : 0,
    dominant_side: dominantSide,
    severity,
    trend,
    recent7_right_share_pct: recent7RightPct,
    prior7_right_share_pct: prior7RightPct,
    delta_7d_pts: delta7dPts,
    slope_14d_pts_per_week: slope14dPtsPerWeek,
    periods,
    pumping: {
      has_side_data: hasPumpSideData,
      left_ml: round1(pumpLeftMl),
      right_ml: round1(pumpRightMl),
      both_ml: round1(pumpBothMl),
      left_sessions: pumpLeftSessions,
      right_sessions: pumpRightSessions,
      both_sessions: pumpBothSessions,
      left_share_pct: pumpLeftShare,
      right_share_pct: pumpRightShare,
      avg_left_ml: pumpLeftSessions > 0 ? round1(pumpLeftMl / pumpLeftSessions) : null,
      avg_right_ml: pumpRightSessions > 0 ? round1(pumpRightMl / pumpRightSessions) : null,
    },
  };
}

function queryObjects<T extends object>(db: Database, sql: string): T[] {
  const res = db.exec(sql);
  if (!res.length) return [];
  const { columns, values } = res[0];
  return values.map((row) => {
    const obj: Record<string, unknown> = {};
    columns.forEach((col, idx) => {
      obj[col] = row[idx];
    });
    return obj as T;
  });
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function quantile(sortedVals: number[], q: number): number {
  if (!sortedVals.length) return 0;
  const pos = (sortedVals.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.min(sortedVals.length - 1, lo + 1);
  const frac = pos - lo;
  return sortedVals[lo] * (1 - frac) + sortedVals[hi] * frac;
}

export const DEFAULT_NAP_CONSOLIDATION_RULES: NapConsolidationRules = {
  night_continuation_gap_min: 30,
  merge_gap_min: 20,
  min_nap_min: 15,
  exclude_bedtime_onset: true,
};

export function formatHourClock(hourDec: number): string {
  const normalized = ((hourDec % 24) + 24) % 24;
  const totMin = Math.round(normalized * 60) % 1440;
  const hh = Math.floor(totMin / 60);
  const mm = totMin % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export function consolidateDayNaps(
  episodes: DaytimeSleepEpisode[],
  rules: NapConsolidationRules,
  dayEndHour: number,
  prevNightEndMs: number | null = null,
  prevNightEndH: number | null = null
): {
  raw_count: number;
  consolidated_count: number;
  dropped_night_continuation: number;
  merged_fragments: number;
  dropped_micro: number;
  dropped_bedtime: number;
  actual_wake_h: number | null;
  notes: string[];
} {
  if (!episodes.length) {
    return {
      raw_count: 0,
      consolidated_count: 0,
      dropped_night_continuation: 0,
      merged_fragments: 0,
      dropped_micro: 0,
      dropped_bedtime: 0,
      actual_wake_h: prevNightEndH !== null ? round2(prevNightEndH) : null,
      notes: [],
    };
  }

  const sorted = [...episodes].sort((a, b) => a.start_ms - b.start_ms);
  const notes: string[] = [];

  // Pass 1: exclude morning continuations of overnight sleep
  let droppedNightContinuation = 0;
  let nightAnchorEndMs = prevNightEndMs;
  let actualWakeH = prevNightEndH;
  let inMorningChain = true;
  const daytimeEpisodes: DaytimeSleepEpisode[] = [];

  for (const ep of sorted) {
    if (
      inMorningChain &&
      rules.night_continuation_gap_min > 0 &&
      nightAnchorEndMs !== null
    ) {
      const gapMin = (ep.start_ms - nightAnchorEndMs) / 60_000;
      if (gapMin <= rules.night_continuation_gap_min) {
        droppedNightContinuation += 1;
        notes.push(
          `Night cont. ${formatHourClock(ep.start_h)} (${Math.round(ep.dur_min)}m, ${Math.max(0, Math.round(gapMin))}m wake)`
        );
        nightAnchorEndMs = Math.max(nightAnchorEndMs, ep.end_ms);
        if (ep.end_h < 13) {
          actualWakeH = actualWakeH !== null ? Math.max(actualWakeH, ep.end_h) : ep.end_h;
        }
        continue;
      }
    }
    inMorningChain = false;
    daytimeEpisodes.push(ep);
  }

  // Pass 2: merge split naps close together, then drop bedtime onset / micro-naps
  interface Cluster {
    start_ms: number;
    end_ms: number;
    start_h: number;
    sleepMin: number;
    durs: number[];
    gaps: number[];
  }

  const clusters: Cluster[] = [];
  let mergedFragments = 0;

  for (const ep of daytimeEpisodes) {
    const prev = clusters[clusters.length - 1];
    if (prev) {
      const gapMin = (ep.start_ms - prev.end_ms) / 60_000;
      if (gapMin <= rules.merge_gap_min) {
        prev.end_ms = Math.max(prev.end_ms, ep.end_ms);
        prev.sleepMin += ep.dur_min;
        prev.durs.push(Math.round(ep.dur_min));
        prev.gaps.push(Math.max(0, Math.round(gapMin)));
        mergedFragments += 1;
        continue;
      }
    }
    clusters.push({
      start_ms: ep.start_ms,
      end_ms: ep.end_ms,
      start_h: ep.start_h,
      sleepMin: ep.dur_min,
      durs: [Math.round(ep.dur_min)],
      gaps: [],
    });
  }

  for (const c of clusters) {
    if (c.durs.length === 2) {
      notes.push(`Merged ${c.durs[0]}m + ${c.durs[1]}m (${c.gaps[0]}m gap)`);
    } else if (c.durs.length > 2) {
      notes.push(`Merged ${c.durs.length} parts (${Math.round(c.sleepMin)}m sleep)`);
    }
  }

  let consolidatedCount = 0;
  let droppedMicro = 0;
  let droppedBedtime = 0;

  for (const c of clusters) {
    const spanHours = (c.end_ms - c.start_ms) / 3_600_000;
    const midpointH = c.start_h + spanHours / 2;
    if (rules.exclude_bedtime_onset && midpointH >= dayEndHour) {
      droppedBedtime += 1;
      notes.push(`Bedtime onset ${formatHourClock(c.start_h)} (${Math.round(c.sleepMin)}m)`);
      continue;
    }
    if (c.sleepMin < rules.min_nap_min) {
      droppedMicro += 1;
      notes.push(`${Math.round(c.sleepMin)}m micro-nap ignored`);
      continue;
    }
    consolidatedCount += 1;
  }

  return {
    raw_count: sorted.length,
    consolidated_count: consolidatedCount,
    dropped_night_continuation: droppedNightContinuation,
    merged_fragments: mergedFragments,
    dropped_micro: droppedMicro,
    dropped_bedtime: droppedBedtime,
    actual_wake_h: actualWakeH !== null ? round2(actualWakeH) : null,
    notes,
  };
}

function median(vals: number[]): number {
  if (!vals.length) return 0;
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function computeCountSummary(
  counts: number[],
  configured: number | null
): {
  avg: number;
  med: number;
  mode: number;
  p25: number;
  p75: number;
  rec: number;
  action: NapSettingRecommendationAction;
  distribution: NapCountBucket[];
} {
  const n = counts.length;
  const sorted = [...counts].sort((a, b) => a - b);
  const avg = n ? round1(counts.reduce((s, x) => s + x, 0) / n) : 0;
  const rawMed = n ? median(counts) : 0;
  const med = round1(rawMed);
  const p25 = sorted.length ? round1(quantile(sorted, 0.25)) : 0;
  const p75 = sorted.length ? round1(quantile(sorted, 0.75)) : 0;

  const freqMap = new Map<number, number>();
  for (const c of counts) {
    freqMap.set(c, (freqMap.get(c) || 0) + 1);
  }
  const distribution: NapCountBucket[] = [...freqMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([nap_count, days]) => ({
      nap_count,
      probability: n > 0 ? round4(days / n) : 0,
      days,
    }));

  let mode = n ? counts[0] : 0;
  let bestFreq = -1;
  for (const b of distribution) {
    if (
      b.days! > bestFreq ||
      (b.days === bestFreq && Math.abs(b.nap_count - avg) < Math.abs(mode - avg))
    ) {
      bestFreq = b.days!;
      mode = b.nap_count;
    }
  }

  let rec = configured ?? 0;
  if (n > 0) {
    const frac = rawMed - Math.floor(rawMed);
    if (Math.abs(frac - 0.5) < 1e-6) {
      const lo = Math.floor(rawMed);
      const hi = Math.ceil(rawMed);
      rec = Math.abs(avg - hi) < Math.abs(avg - lo) ? hi : lo;
    } else {
      rec = Math.round(rawMed);
    }
  }

  let action: NapSettingRecommendationAction = "keep";
  if (configured === null) action = "set";
  else if (rec > configured) action = "raise";
  else if (rec < configured) action = "lower";

  return { avg, med, mode, p25, p75, rec, action, distribution };
}

/**
 * Builds the App Nap Count Setting Advisor over `dailyRows`, consolidating
 * split/clustered naps, micro-dozes, and late bedtime sleeps, while comparing
 * both True (consolidated) and Raw (app-counted) nap counts against `daytime_range`.
 */
export function buildNapSettingAdvisor(
  dailyRows: SleepDaily[],
  opts: {
    configuredAppNapCount: number | null;
    daytimeRange?: string;
    dayStartHour: number;
    dayEndHour: number;
    lastDate: string;
    lastDateIsPartial: boolean;
    rules?: NapConsolidationRules;
  }
): NapSettingAdvisorData {
  const {
    configuredAppNapCount,
    dayStartHour,
    dayEndHour,
    lastDate,
    lastDateIsPartial,
  } = opts;
  const daytimeRange =
    opts.daytimeRange || `${formatHourClock(dayStartHour)}-${formatHourClock(dayEndHour)}`;
  const rules = opts.rules ?? DEFAULT_NAP_CONSOLIDATION_RULES;

  const baseDays = dailyRows.map((d) => ({
    date: d.date,
    actual_bed_h: d.actual_bed_h,
    ...consolidateDayNaps(
      d.daytime_sleeps,
      rules,
      dayEndHour,
      d.prev_night_end_ms,
      d.prev_night_end_h
    ),
  }));

  const consolidatedDaily: ConsolidatedNapDay[] = baseDays.map((row, idx) => {
    let winSum = 0;
    let winCnt = 0;
    for (let j = Math.max(0, idx - 6); j <= idx; j++) {
      winSum += baseDays[j].consolidated_count;
      winCnt += 1;
    }
    return {
      ...row,
      rolling7_consolidated: round1(winSum / winCnt),
    };
  });

  const fullDays = consolidatedDaily.filter(
    (d) => d.raw_count > 0 && !(lastDateIsPartial && d.date === lastDate)
  );
  const windowDays = fullDays.length;
  const consStats = computeCountSummary(
    fullDays.map((d) => d.consolidated_count),
    configuredAppNapCount
  );
  const rawStats = computeCountSummary(
    fullDays.map((d) => d.raw_count),
    configuredAppNapCount
  );

  const wakeSorted = fullDays
    .map((d) => d.actual_wake_h)
    .filter((x): x is number => x !== null)
    .sort((a, b) => a - b);
  const bedSorted = fullDays
    .map((d) => d.actual_bed_h)
    .filter((x): x is number => x !== null)
    .sort((a, b) => a - b);

  const wakeMed = wakeSorted.length ? round2(median(wakeSorted)) : null;
  const bedMed = bedSorted.length ? round2(median(bedSorted)) : null;
  const roundHalfHour = (h: number): string => formatHourClock(Math.round(h * 2) / 2);
  const suggestedRange =
    wakeMed !== null && bedMed !== null
      ? `${roundHalfHour(wakeMed)}-${roundHalfHour(bedMed)}`
      : null;

  let recent7Avg: number | null = null;
  let prior7Avg: number | null = null;
  let trendDelta: number | null = null;
  if (fullDays.length >= 10) {
    const r7 = fullDays.slice(-7);
    const p7 = fullDays.slice(Math.max(0, fullDays.length - 14), fullDays.length - 7);
    if (p7.length >= 3) {
      recent7Avg = round1(r7.reduce((s, x) => s + x.consolidated_count, 0) / r7.length);
      prior7Avg = round1(p7.reduce((s, x) => s + x.consolidated_count, 0) / p7.length);
      trendDelta = round1(recent7Avg - prior7Avg);
    }
  }

  let totalDroppedNightContinuation = 0;
  let totalMergedFragments = 0;
  let totalDroppedMicro = 0;
  let totalDroppedBedtime = 0;
  for (const d of fullDays) {
    totalDroppedNightContinuation += d.dropped_night_continuation;
    totalMergedFragments += d.merged_fragments;
    totalDroppedMicro += d.dropped_micro;
    totalDroppedBedtime += d.dropped_bedtime;
  }

  const recentCleanupExamples = [...fullDays]
    .reverse()
    .filter(
      (d) =>
        d.dropped_night_continuation + d.merged_fragments + d.dropped_micro + d.dropped_bedtime > 0
    )
    .slice(0, 6);

  return {
    rules: { ...rules },
    configured_app_nap_count: configuredAppNapCount,
    recommended_nap_count: consStats.rec,
    action: consStats.action,
    raw_recommended_nap_count: rawStats.rec,
    raw_action: rawStats.action,
    daytime_range: daytimeRange,
    day_start_hour: dayStartHour,
    day_end_hour: dayEndHour,
    last_date: lastDate,
    last_date_is_partial: lastDateIsPartial,
    window_days: windowDays,
    consolidated_avg: consStats.avg,
    consolidated_median: consStats.med,
    consolidated_mode: consStats.mode,
    consolidated_p25: consStats.p25,
    consolidated_p75: consStats.p75,
    raw_avg: rawStats.avg,
    raw_median: rawStats.med,
    raw_mode: rawStats.mode,
    daytime_window_stats: {
      wake_median_h: wakeMed,
      wake_p25_h: wakeSorted.length ? round2(quantile(wakeSorted, 0.25)) : null,
      wake_p75_h: wakeSorted.length ? round2(quantile(wakeSorted, 0.75)) : null,
      bed_median_h: bedMed,
      bed_p25_h: bedSorted.length ? round2(quantile(bedSorted, 0.25)) : null,
      bed_p75_h: bedSorted.length ? round2(quantile(bedSorted, 0.75)) : null,
      suggested_range: suggestedRange,
    },
    total_dropped_night_continuation: totalDroppedNightContinuation,
    total_merged_fragments: totalMergedFragments,
    total_dropped_micro: totalDroppedMicro,
    total_dropped_bedtime: totalDroppedBedtime,
    recent7_avg: recent7Avg,
    prior7_avg: prior7Avg,
    trend_delta: trendDelta,
    distribution: consStats.distribution,
    daily: consolidatedDaily,
    recent_cleanup_examples: recentCleanupExamples,
  };
}

function overlapMinutes(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  const lo = Math.max(aStart, bStart);
  const hi = Math.min(aEnd, bEnd);
  return Math.max(0, (hi - lo) / 60_000);
}

function roundToQuarterHour(h: number): number {
  return Math.round(h * 4) / 4;
}

/**
 * Heuristic upper limit on unbroken night stretch (hours) based on estimated weight (kg).
 * Roughly ~5h at 5.0 kg, scaling by +2h per kg (capped between 3h and 10h).
 */
export function estimateWeightMaxStretchH(weightKg: number | null): number {
  if (weightKg === null || !Number.isFinite(weightKg) || weightKg <= 0) return 6.0;
  const raw = 5.0 + (weightKg - 5.0) * 2.0;
  return roundToQuarterHour(Math.max(3.0, Math.min(10.0, raw)));
}

/**
 * Summarizes Night Sleep Trainer compliance, pre-feed wake effort, recommended
 * minimum night feed interval, daytime <=2h impact, and 21-day forward projection.
 */
export function summarizeNightTrainer(
  data: NightTrainerData,
  nightsSlice: NightTrainerNight[],
  opts: {
    scope: NightTrainerScope;
    targetOverrideH?: number | null;
    dayNightDailySlice?: DayNightFeedDaily[];
  }
): NightTrainerSummary {
  const { scope } = opts;
  const weightMaxStretchH = estimateWeightMaxStretchH(data.est_weight_kg);

  const scopedNights = nightsSlice
    .map((n) => {
      const feeds =
        scope === "first_stretch" ? n.feeds.filter((f) => f.is_first_stretch) : n.feeds;
      const minGapH = feeds.length ? Math.min(...feeds.map((f) => f.gap_h)) : null;
      const maxGapH = feeds.length ? Math.max(...feeds.map((f) => f.gap_h)) : null;
      return { night: n, feeds, minGapH, maxGapH };
    })
    .filter((x) => x.feeds.length > 0);

  const recent7 = scopedNights.slice(-7);
  const recent3 = scopedNights.slice(-3);

  const latest = scopedNights.length ? scopedNights[scopedNights.length - 1] : null;
  const recentMinGaps = recent7
    .map((x) => x.minGapH)
    .filter((g): g is number => g !== null);
  const recentMinSorted = [...recentMinGaps].sort((a, b) => a - b);
  const latestAchieved =
    latest && latest.minGapH !== null ? roundToQuarterHour(latest.minGapH) : 2.5;
  const recentP75 = recentMinSorted.length
    ? roundToQuarterHour(quantile(recentMinSorted, 0.75))
    : 2.5;
  const anchorH = Math.max(2.5, Math.min(weightMaxStretchH, Math.max(latestAchieved, recentP75)));

  const latestWakes = latest
    ? latest.feeds.map((f) => f.pre_feed_wake_min).filter((w): w is number => w !== null)
    : [];
  const fallbackWakes = recent3
    .flatMap((x) => x.feeds)
    .map((f) => f.pre_feed_wake_min)
    .filter((w): w is number => w !== null);
  const activeWakes = latestWakes.length ? latestWakes : fallbackWakes;
  const activeMaxWake = activeWakes.length ? Math.max(...activeWakes) : null;

  const fmtGapLabel = (h: number): string => {
    const hrs = Math.floor(h);
    const mins = Math.round((h - hrs) * 60);
    if (mins === 60) return `${hrs + 1}h 00m`;
    return `${hrs}h ${String(mins).padStart(2, "0")}m`;
  };

  let readiness: NightTrainerSummary["readiness"] = "hold";
  let readinessReason = `Holding at ${fmtGapLabel(anchorH)} while wakes settle.`;
  let recommendedMinH = anchorH;

  if (activeMaxWake === null || activeMaxWake <= 10) {
    if (anchorH + 0.25 <= weightMaxStretchH) {
      readiness = "step_up";
      recommendedMinH = roundToQuarterHour(Math.min(weightMaxStretchH, anchorH + 0.25));
      const latestText = latest && latest.minGapH !== null ? fmtGapLabel(latest.minGapH) : fmtGapLabel(anchorH);
      readinessReason = `Latest night hit ${latestText} with calm wakes (≤10m) — pushing to ${fmtGapLabel(recommendedMinH)}.`;
    } else {
      readiness = "hold";
      recommendedMinH = weightMaxStretchH;
      readinessReason = `Reached current estimated weight cap (~${weightMaxStretchH}h).`;
    }
  } else if (activeMaxWake <= 25) {
    readiness = "hold";
    recommendedMinH = anchorH;
    readinessReason = `Latest night needed ${activeMaxWake}m settling — holding at ${fmtGapLabel(recommendedMinH)} until wakes calm.`;
  } else {
    readiness = "ease";
    recommendedMinH = Math.max(2.5, roundToQuarterHour(anchorH - 0.25));
    readinessReason = `Long pre-feed settling (${activeMaxWake}m) on latest night — easing to ${fmtGapLabel(recommendedMinH)} until calm.`;
  }

  recommendedMinH = roundToQuarterHour(Math.max(2.5, Math.min(weightMaxStretchH, recommendedMinH)));
  const targetMinH =
    opts.targetOverrideH !== null && opts.targetOverrideH !== undefined
      ? opts.targetOverrideH
      : recommendedMinH;

  // Compliance & pre-feed wake breakdown over the entire selected slice
  const allFeeds = scopedNights.flatMap((x) => x.feeds);
  const totalFeeds = allFeeds.length;
  const compliantFeeds = allFeeds.filter((f) => f.gap_h >= targetMinH - 1e-6).length;
  const compliancePct = totalFeeds > 0 ? round1((compliantFeeds / totalFeeds) * 100) : 0;

  const allWakes = allFeeds
    .map((f) => f.pre_feed_wake_min)
    .filter((w): w is number => w !== null);
  const medianPreFeedWakeMin = allWakes.length ? Math.round(median(allWakes)) : null;

  let calm_0_5m = 0;
  let soothed_6_20m = 0;
  let long_over_20m = 0;
  let early_under_target = 0;
  for (const f of allFeeds) {
    if (f.gap_h < targetMinH - 1e-6) {
      early_under_target += 1;
    } else if (f.pre_feed_wake_min !== null) {
      if (f.pre_feed_wake_min <= 5) calm_0_5m += 1;
      else if (f.pre_feed_wake_min <= 20) soothed_6_20m += 1;
      else long_over_20m += 1;
    } else {
      calm_0_5m += 1;
    }
  }

  const tankUpNights = nightsSlice.filter((n) => n.had_tank_up).length;
  const totalNights = nightsSlice.length;
  const tankUpPct = totalNights > 0 ? round1((tankUpNights / totalNights) * 100) : 0;

  const allMinGaps = scopedNights
    .map((x) => x.minGapH)
    .filter((g): g is number => g !== null);
  const avgMinGapH = allMinGaps.length
    ? round2(allMinGaps.reduce((s, x) => s + x, 0) / allMinGaps.length)
    : null;
  const allMaxGaps = scopedNights
    .map((x) => x.maxGapH)
    .filter((g): g is number => g !== null);
  const avgMaxGapH = allMaxGaps.length
    ? round2(allMaxGaps.reduce((s, x) => s + x, 0) / allMaxGaps.length)
    : null;
  const latestMinGapH = latest?.minGapH ?? null;
  const latestMaxGapH = latest?.maxGapH ?? null;
  const avgNightFeeds = scopedNights.length
    ? round1(totalFeeds / scopedNights.length)
    : 0;

  // Daytime <=2h compliance -> Night impact comparison
  const highDay = scopedNights.filter(
    (x) => x.night.day_under_2h_pct !== null && x.night.day_under_2h_pct >= 75
  );
  const lowDay = scopedNights.filter(
    (x) => x.night.day_under_2h_pct !== null && x.night.day_under_2h_pct < 75
  );
  const avgOf = (arr: number[]): number | null =>
    arr.length ? round2(arr.reduce((s, x) => s + x, 0) / arr.length) : null;

  const dayPctVals = nightsSlice
    .map((n) => n.day_under_2h_pct)
    .filter((v): v is number => v !== null);
  const dayUnder2hAvgPct = dayPctVals.length
    ? round1(dayPctVals.reduce((s, x) => s + x, 0) / dayPctVals.length)
    : null;

  // Day vs Night feed share preview
  const dnSlice = opts.dayNightDailySlice || [];
  let dnDaySum = 0;
  let dnNightSum = 0;
  for (const d of dnSlice) {
    dnDaySum += d.day_feeds;
    dnNightSum += d.night_feeds;
  }
  const dnDays = dnSlice.length;
  const dnTot = dnDaySum + dnNightSum;
  const dayNightPreview = {
    days: dnDays,
    day_feeds_avg: dnDays ? round1(dnDaySum / dnDays) : 0,
    night_feeds_avg: dnDays ? round1(dnNightSum / dnDays) : 0,
    day_share_pct: dnTot > 0 ? round1((dnDaySum / dnTot) * 100) : 0,
  };

  // Forward 21-day live projection (aggressive pace when wakes are calm, capped by weight)
  let projectionStepDays = 2;
  let projectionStepH = 0.5;
  let initialHoldDays = 0;
  if (readiness === "hold") {
    projectionStepDays = 2;
    projectionStepH = 0.25;
    initialHoldDays = 1;
  } else if (readiness === "ease") {
    projectionStepDays = 4;
    projectionStepH = 0.25;
    initialHoldDays = 3;
  }

  const projection: NightTrainerProjectionPoint[] = [];
  const startWeight = data.est_weight_kg ?? 5.5;
  let projVal = targetMinH;
  let daysSinceStep = 0;

  for (let dayOffset = 1; dayOffset <= 21; dayOffset++) {
    const estW = round2(startWeight + (dayOffset * data.weight_gain_g_day) / 1000);
    const capH = estimateWeightMaxStretchH(estW);
    if (dayOffset > initialHoldDays) {
      daysSinceStep += 1;
      if (daysSinceStep >= projectionStepDays) {
        projVal = roundToQuarterHour(Math.min(capH, projVal + projectionStepH));
        daysSinceStep = 0;
      }
    }
    projection.push({
      date: addCalendarDays(data.last_date, dayOffset),
      day_offset: dayOffset,
      projected_min_h: Math.min(capH, projVal),
      est_weight_kg: estW,
      weight_cap_h: capH,
    });
  }

  return {
    scope,
    target_min_h: targetMinH,
    recommended_min_h: recommendedMinH,
    readiness,
    readiness_reason: readinessReason,
    est_weight_kg: data.est_weight_kg,
    weight_gain_g_day: data.weight_gain_g_day,
    weight_max_stretch_h: weightMaxStretchH,
    compliance_pct: compliancePct,
    compliant_feeds: compliantFeeds,
    total_feeds: totalFeeds,
    median_pre_feed_wake_min: medianPreFeedWakeMin,
    wake_buckets: {
      calm_0_5m,
      soothed_6_20m,
      long_over_20m,
      early_under_target,
    },
    tank_up_pct: tankUpPct,
    tank_up_nights: tankUpNights,
    total_nights: totalNights,
    avg_min_gap_h: avgMinGapH,
    avg_max_gap_h: avgMaxGapH,
    latest_min_gap_h: latestMinGapH,
    latest_max_gap_h: latestMaxGapH,
    avg_night_feeds: avgNightFeeds,
    daytime_impact: {
      high_day_nights: highDay.length,
      high_day_avg_night_feeds: avgOf(highDay.map((x) => x.feeds.length)),
      high_day_avg_min_gap_h: avgOf(
        highDay.map((x) => x.minGapH).filter((g): g is number => g !== null)
      ),
      low_day_nights: lowDay.length,
      low_day_avg_night_feeds: avgOf(lowDay.map((x) => x.feeds.length)),
      low_day_avg_min_gap_h: avgOf(
        lowDay.map((x) => x.minGapH).filter((g): g is number => g !== null)
      ),
    },
    day_under_2h_avg_pct: dayUnder2hAvgPct,
    day_night_preview: dayNightPreview,
    projection_step_days: projectionStepDays,
    projection,
  };
}

export const WEIGHT_ERROR_KG: Record<WeightSource, number> = {
  health_visitor: 0.02,
  clinical: 0.02,
  home: 0.15,
  uncertain: 0.25,
};

export function classifyWeightSource(notes: string): {
  source: WeightSource;
  error_kg: number;
} {
  const n = notes.trim();
  if (/health\s*visitor/i.test(n)) {
    return { source: "health_visitor", error_kg: WEIGHT_ERROR_KG.health_visitor };
  }
  if (/birth|midwife|lactation|gp|doctor|hospital|clinic/i.test(n)) {
    return { source: "clinical", error_kg: WEIGHT_ERROR_KG.clinical };
  }
  if (/semi|approx|rough|est/i.test(n)) {
    return { source: "uncertain", error_kg: WEIGHT_ERROR_KG.uncertain };
  }
  return { source: "home", error_kg: WEIGHT_ERROR_KG.home };
}

export function computeWeightedSlopeGPerDay(
  pts: Array<{ age_days: number; value: number; error_kg?: number }>
): { g_per_day: number; error_g_per_day: number } | null {
  if (pts.length < 2) return null;
  let sw = 0;
  let swt = 0;
  let swy = 0;
  for (const p of pts) {
    const sig = Math.max(0.005, p.error_kg ?? WEIGHT_ERROR_KG.home);
    const w = 1 / (sig * sig);
    sw += w;
    swt += w * p.age_days;
    swy += w * p.value;
  }
  const tBar = swt / sw;
  const yBar = swy / sw;
  let stt = 0;
  let sty = 0;
  for (const p of pts) {
    const sig = Math.max(0.005, p.error_kg ?? WEIGHT_ERROR_KG.home);
    const w = 1 / (sig * sig);
    const dt = p.age_days - tBar;
    stt += w * dt * dt;
    sty += w * dt * (p.value - yBar);
  }
  if (stt <= 1e-9) return null;
  const slopeKgDay = sty / stt;
  const seKgDay = 1 / Math.sqrt(stt);
  return {
    g_per_day: round1(slopeKgDay * 1000),
    error_g_per_day: round1(seKgDay * 1000),
  };
}

function makeGainInterval(a: GrowthPoint, b: GrowthPoint): WeightGainInterval | null {
  const days = b.age_days - a.age_days;
  if (days < 0.5) return null;
  const deltaKg = b.value - a.value;
  const errKg = Math.hypot(
    a.error_kg ?? WEIGHT_ERROR_KG.home,
    b.error_kg ?? WEIGHT_ERROR_KG.home
  );
  const gPerDay = (deltaKg * 1000) / days;
  return {
    from_date: a.date,
    to_date: b.date,
    from_age_days: a.age_days,
    to_age_days: b.age_days,
    days: round1(days),
    from_kg: a.value,
    to_kg: b.value,
    delta_g: Math.round(deltaKg * 1000),
    g_per_day: round1(gPerDay),
    g_per_week: Math.round(gPerDay * 7),
    error_g_per_day: round1((errKg * 1000) / days),
    from_pct: a.percentile,
    to_pct: b.percentile,
    from_source: a.source ?? "home",
    to_source: b.source ?? "home",
  };
}

function buildIntervals(pts: GrowthPoint[]): WeightGainInterval[] {
  const out: WeightGainInterval[] = [];
  for (let i = 1; i < pts.length; i++) {
    const iv = makeGainInterval(pts[i - 1], pts[i]);
    if (iv) out.push(iv);
  }
  return out;
}

function interpolateClinicalKg(clinicalPts: GrowthPoint[], ageDays: number): number | null {
  if (clinicalPts.length < 2) return null;
  if (ageDays < clinicalPts[0].age_days || ageDays > clinicalPts[clinicalPts.length - 1].age_days) {
    return null;
  }
  for (let i = 0; i < clinicalPts.length - 1; i++) {
    const a = clinicalPts[i];
    const b = clinicalPts[i + 1];
    if (ageDays >= a.age_days && ageDays <= b.age_days) {
      const span = b.age_days - a.age_days;
      if (span <= 0) return a.value;
      const frac = (ageDays - a.age_days) / span;
      return a.value + frac * (b.value - a.value);
    }
  }
  return null;
}

export function computeActionDurationMs(row: Pick<DailyActionRow, "type" | "duration" | "left_duration" | "right_duration" | "start_millis" | "end_millis">): number {
  if (row.type === "breastfeeding") {
    const lr = (Number(row.left_duration) || 0) + (Number(row.right_duration) || 0);
    if (lr > 0) return lr;
  }
  if ((Number(row.duration) || 0) > 0) return Number(row.duration);
  if ((Number(row.end_millis) || 0) > (Number(row.start_millis) || 0)) {
    return Number(row.end_millis) - Number(row.start_millis);
  }
  return 0;
}

export function computeFeedingEfficiencyComparison(
  sessions: FeedingSessionPoint[],
  splitDate?: string | null
): FeedingEfficiencyComparison {
  const summarize = (list: FeedingSessionPoint[]): FeedingPeriodStats => {
    const dates = [...new Set(list.map((s) => s.date))].sort();
    const days = Math.max(1, dates.length);
    const totalMin = list.reduce((s, x) => s + x.dur_min, 0);
    return {
      days: dates.length > 0 ? dates.length : 0,
      sessions: list.length,
      sessions_per_day: list.length > 0 ? round1(list.length / days) : 0,
      avg_session_min: list.length > 0 ? round1(totalMin / list.length) : 0,
      daily_min: list.length > 0 ? round1(totalMin / days) : 0,
      start_date: dates.length > 0 ? dates[0] : null,
      end_date: dates.length > 0 ? dates[dates.length - 1] : null,
    };
  };

  const trimmedSplit = (splitDate || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmedSplit)) {
    const before = sessions.filter((s) => s.date < trimmedSplit);
    const after = sessions.filter((s) => s.date > trimmedSplit);
    return {
      mode: "custom_date",
      split_date: trimmedSplit,
      before_label: `Before ${trimmedSplit}`,
      after_label: `After ${trimmedSplit}`,
      before: summarize(before),
      after: summarize(after),
    };
  }

  const allDates = [...new Set(sessions.map((s) => s.date))].sort();
  if (allDates.length === 0) {
    const empty = summarize([]);
    return {
      mode: "early_vs_recent",
      split_date: null,
      before_label: "Early",
      after_label: "Recent",
      before: empty,
      after: empty,
    };
  }

  const first = allDates[0];
  const last = allDates[allDates.length - 1];
  const spanDays = diffCalendarDays(first, last) + 1;
  let before: FeedingSessionPoint[];
  let after: FeedingSessionPoint[];
  if (spanDays >= 28) {
    const earlyEnd = addCalendarDays(first, 13);
    const recentStart = addCalendarDays(last, -13);
    before = sessions.filter((s) => s.date <= earlyEnd);
    after = sessions.filter((s) => s.date >= recentStart);
  } else {
    const midIdx = Math.ceil(allDates.length / 2);
    const earlyDates = new Set(allDates.slice(0, midIdx));
    before = sessions.filter((s) => earlyDates.has(s.date));
    after = sessions.filter((s) => !earlyDates.has(s.date));
  }

  return {
    mode: "early_vs_recent",
    split_date: null,
    before_label: "Early",
    after_label: "Recent",
    before: summarize(before),
    after: summarize(after),
  };
}

export function computeAnalyticsFromDb(
  db: Database,
  dbFileName: string,
  tzName = getDefaultTimeZone()
): AnalyticsResult {
  const babyCols = queryObjects<{ name: string }>(db, "PRAGMA table_info(babies)").map((c) => c.name);
  const hasNapPredCol = babyCols.includes("sleep_prediction_nap_count");

  const babyRows = queryObjects<{
    name: string;
    gender: string;
    birthday: number;
    daytime_range: string;
    sleep_prediction_nap_count?: number | null;
  }>(
    db,
    hasNapPredCol
      ? "SELECT name, gender, birthday, daytime_range, sleep_prediction_nap_count FROM babies LIMIT 1"
      : "SELECT name, gender, birthday, daytime_range FROM babies LIMIT 1"
  );

  if (!babyRows.length) {
    throw new Error("No baby record found in database.");
  }

  const baby = babyRows[0];
  const babyName = String(baby.name || "Baby");
  const gender = String(baby.gender || "boy");
  const birthdayMs = Number(baby.birthday);
  const birthDate = getLocalParts(birthdayMs, tzName).dateStr;
  const daytimeRange = String(baby.daytime_range || "08:00-21:30");
  const rawPredNaps = hasNapPredCol ? Number(baby.sleep_prediction_nap_count) : NaN;
  const configuredAppNapCount = Number.isFinite(rawPredNaps) && rawPredNaps > 0 ? Math.round(rawPredNaps) : null;
  const dayWin = parseDaytimeRange(daytimeRange);

  const daTypesRows = queryObjects<{
    uid: string;
    title: string;
    color: string;
  }>(db, "SELECT uid, title, color FROM da_types");
  const daTypes = new Map<string, ActionMeta>();
  for (const r of daTypesRows) {
    const fallback = ACTION_META[r.uid];
    daTypes.set(r.uid, {
      label: r.title || fallback?.label || r.uid,
      color: r.color || fallback?.color || "#78909C",
    });
  }

  const groupRows = queryObjects<{ uid: string; title: string }>(
    db,
    "SELECT uid, title FROM groups"
  );
  const groups = new Map<string, string>();
  for (const g of groupRows) {
    groups.set(g.uid, String(g.title || "").trim());
  }

  const actionCols = new Set(
    queryObjects<{ name: string }>(db, "PRAGMA table_info(daily_actions)").map((c) =>
      String(c.name || "").toLowerCase()
    )
  );
  const optionalVolCols = [
    actionCols.has("left_volume") ? "left_volume" : null,
    actionCols.has("right_volume") ? "right_volume" : null,
  ].filter((c): c is string => c !== null);
  const extraSelect = optionalVolCols.length ? `, ${optionalVolCols.join(", ")}` : "";

  const actions = queryObjects<DailyActionRow>(
    db,
    `SELECT type, start_millis, end_millis, duration, left_duration, right_duration,
            side, pee, poo, temperature, volume${extraSelect}, group_uid, notes, user_uid
     FROM daily_actions
     ORDER BY start_millis ASC`
  );
  if (!actions.length) {
    throw new Error("daily_actions table is empty.");
  }

  const growthRows = queryObjects<{
    date_millis: number;
    weight: number;
    height: number;
    head_size: number;
    notes: string;
  }>(db, "SELECT date_millis, weight, height, head_size, notes FROM growth ORDER BY date_millis ASC");

  const momentRows = queryObjects<{ date_millis: number; description: string }>(
    db,
    "SELECT date_millis, description FROM moments ORDER BY date_millis ASC"
  );

  let firstDate = birthDate;
  let lastDate = birthDate;
  for (const a of actions) {
    if (Number(a.start_millis) > 0) {
      const ds = getLocalParts(Number(a.start_millis), tzName).dateStr;
      if (ds < firstDate) firstDate = ds;
      if (ds > lastDate) lastDate = ds;
    }
  }

  const numDays = diffCalendarDays(firstDate, lastDate) + 1;
  const dateStrs: string[] = [];
  for (let i = 0; i < numDays; i++) {
    dateStrs.push(addCalendarDays(firstDate, i));
  }

  const resolveTypeLabel = (uid: string): string => {
    if (ACTION_META[uid]) return ACTION_META[uid].label;
    const custom = daTypes.get(uid);
    if (custom) return custom.label;
    return uid.replaceAll("_", " ");
  };

  // Per-day accumulators
  const sleepDayMin = new Map<string, number>();
  const sleepNightMin = new Map<string, number>();
  const sleepTotalMin = new Map<string, number>();
  const sleepNapCount = new Map<string, number>();
  const sleepNapDurs = new Map<string, number[]>();
  const sleepDaytimeEpisodes = new Map<string, DaytimeSleepEpisode[]>();
  const morningNightEndByDate = new Map<string, number>();
  const morningNightEndHByDate = new Map<string, number>();
  const eveningBedtimeByDate = new Map<string, number>();
  const sleepLongestByDate = new Map<string, number>();
  const sleepIntervals: Array<[number, number]> = [];

  const bfCount = new Map<string, number>();
  const bfLeftMin = new Map<string, number>();
  const bfRightMin = new Map<string, number>();
  const bfTotalMin = new Map<string, number>();
  const bfSessions: Array<{ date: string; dur_min: number; side: string }> = [];

  const bpSessions: BreastPreferenceSession[] = [];
  const bpLeftOnly = new Map<string, number>();
  const bpRightOnly = new Map<string, number>();
  const bpBoth = new Map<string, number>();
  const bpLeftLatches = new Map<string, number>();
  const bpRightLatches = new Map<string, number>();
  const bpShortLeft = new Map<string, number>();
  const bpShortRight = new Map<string, number>();

  const bottleCount = new Map<string, number>();
  const bottleBmMl = new Map<string, number>();
  const bottleFormulaMl = new Map<string, number>();
  const bottleOtherMl = new Map<string, number>();

  const pumpCount = new Map<string, number>();
  const pumpMl = new Map<string, number>();
  const pumpLeftMl = new Map<string, number>();
  const pumpRightMl = new Map<string, number>();
  const pumpBothMl = new Map<string, number>();
  const pumpLeftSessions = new Map<string, number>();
  const pumpRightSessions = new Map<string, number>();
  const pumpBothSessions = new Map<string, number>();

  const feedTimestamps: number[] = [];

  const diaperPeeOnly = new Map<string, number>();
  const diaperPooOnly = new Map<string, number>();
  const diaperBoth = new Map<string, number>();

  const walkSlingMin = new Map<string, number>();
  const walkBassinetMin = new Map<string, number>();
  const walkOtherMin = new Map<string, number>();

  const tummyAwakeMin = new Map<string, number>();
  const tummySleepMin = new Map<string, number>();
  const tummyOtherMin = new Map<string, number>();

  const vitdCount = new Map<string, number>();
  const paracetamolEvents: Array<{ date: string; time: string; notes: string }> = [];

  const exerciseByGroup = new Map<string, number>();
  const exerciseWeekly = new Map<number, Map<string, number>>();
  const actogramEvents = new Map<string, ActogramEvent[]>();

  const dayFeedsCount = new Map<string, number>();
  const nightFeedsCount = new Map<string, number>();
  const dayBfMin = new Map<string, number>();
  const nightBfMin = new Map<string, number>();
  const dayBottleMl = new Map<string, number>();
  const nightBottleMl = new Map<string, number>();
  const rawBottleAttempts: Array<Omit<BottleAttempt, "rolling5_ml">> = [];

  const earlyCutoff = addCalendarDays(firstDate, 13);
  const recentCutoff = addCalendarDays(lastDate, -13);
  const circadianDays = {
    all: numDays,
    early: Math.min(14, numDays),
    recent: Math.min(14, numDays),
  };
  const circadianSleep = {
    all: new Array<number>(24).fill(0),
    early: new Array<number>(24).fill(0),
    recent: new Array<number>(24).fill(0),
  };
  const circadianFeed = {
    all: new Array<number>(24).fill(0),
    early: new Array<number>(24).fill(0),
    recent: new Array<number>(24).fill(0),
  };

  const incMap = (m: Map<string, number>, k: string, v: number): void => {
    m.set(k, (m.get(k) || 0) + v);
  };

  const addActogramEvent = (d: string, ev: ActogramEvent): void => {
    const arr = actogramEvents.get(d);
    if (arr) arr.push(ev);
    else actogramEvents.set(d, [ev]);
  };

  const addCircadianSleep = (segStartMs: number, segEndMs: number, segDate: string): void => {
    let curMs = segStartMs;
    while (curMs < segEndMs) {
      const hr = getLocalParts(curMs, tzName).hour;
      const nextHrMs = (Math.floor(curMs / 3_600_000) + 1) * 3_600_000;
      const chunkEndMs = Math.min(segEndMs, nextHrMs);
      const mins = (chunkEndMs - curMs) / 60_000;
      circadianSleep.all[hr] += mins;
      if (segDate <= earlyCutoff) circadianSleep.early[hr] += mins;
      if (segDate >= recentCutoff) circadianSleep.recent[hr] += mins;
      curMs = chunkEndMs;
    }
  };

  const caregiverTotals = new Map<string, number>();
  const caregiverByType = new Map<string, Map<string, number>>();
  const caregiverDayNight = new Map<string, { day: number; night: number }>();
  const caregiverHourly = new Map<string, number[]>();

  const vaccinations: AnalyticsResult["milestones_and_health"]["vaccinations"] = [];
  const doctorVisits: AnalyticsResult["milestones_and_health"]["doctor_visits"] = [];
  const temperatures: AnalyticsResult["milestones_and_health"]["temperatures"] = [];
  const symptoms: AnalyticsResult["milestones_and_health"]["symptoms"] = [];

  let longestSleepEver = { dur_min: 0, date: "", start_iso: "", end_iso: "" };
  let lastDateMaxHour = -1;

  for (const a of actions) {
    const atype = String(a.type);
    const startMs = Number(a.start_millis);
    const endMs = Number(a.end_millis) || 0;
    const lp = getLocalParts(startMs, tzName);
    const dStr = lp.dateStr;
    if (dStr === lastDate) {
      lastDateMaxHour = Math.max(lastDateMaxHour, lp.hour + lp.minute / 60);
    }
    if (endMs > startMs) {
      const endActionLp = getLocalParts(endMs, tzName);
      if (endActionLp.dateStr === lastDate) {
        lastDateMaxHour = Math.max(lastDateMaxHour, endActionLp.hour + endActionLp.minute / 60);
      }
    }
    const weekIdx = Math.max(0, Math.floor(diffCalendarDays(firstDate, dStr) / 7));
    const grpTitle = groups.get(String(a.group_uid || "")) || "";
    const notes = String(a.notes || "").trim();
    const uid = String(a.user_uid || "unknown");

    // Caregiver stats
    caregiverTotals.set(uid, (caregiverTotals.get(uid) || 0) + 1);
    const typeLabel = resolveTypeLabel(atype);
    let cgTypeMap = caregiverByType.get(uid);
    if (!cgTypeMap) {
      cgTypeMap = new Map<string, number>();
      caregiverByType.set(uid, cgTypeMap);
    }
    cgTypeMap.set(typeLabel, (cgTypeMap.get(typeLabel) || 0) + 1);

    let cgHourly = caregiverHourly.get(uid);
    if (!cgHourly) {
      cgHourly = new Array<number>(24).fill(0);
      caregiverHourly.set(uid, cgHourly);
    }
    cgHourly[lp.hour] += 1;

    let cgDn = caregiverDayNight.get(uid);
    if (!cgDn) {
      cgDn = { day: 0, night: 0 };
      caregiverDayNight.set(uid, cgDn);
    }
    if (isInDaytimeWindow(lp.hour, lp.minute, dayWin)) cgDn.day += 1;
    else cgDn.night += 1;

    const durMs = computeActionDurationMs(a);
    const durMin = durMs / 60_000;

    if (atype === "sleeping") {
      const effEndMs = endMs > startMs ? endMs : startMs + durMs;
      if (effEndMs > startMs) {
        sleepIntervals.push([startMs, effEndMs]);
        const stretchMin = (effEndMs - startMs) / 60_000;
        const endLp = getLocalParts(effEndMs, tzName);
        const wakeDate = endLp.dateStr;

        if (stretchMin > (sleepLongestByDate.get(wakeDate) || 0)) {
          sleepLongestByDate.set(wakeDate, stretchMin);
        }
        if (stretchMin > longestSleepEver.dur_min) {
          longestSleepEver = {
            dur_min: round1(stretchMin),
            date: wakeDate,
            start_iso: `${lp.dateStr} ${lp.timeStr}`,
            end_iso: `${endLp.dateStr} ${endLp.timeStr}`,
          };
        }

        const sleepStartH = lp.hour + lp.minute / 60;
        const sleepMidH = sleepStartH + stretchMin / 60 / 2;
        const dayEndHDec = dayWin.endH + dayWin.endM / 60;
        if (
          sleepStartH >= dayEndHDec - 2 &&
          (sleepStartH >= dayEndHDec || sleepMidH >= dayEndHDec) &&
          !eveningBedtimeByDate.has(dStr)
        ) {
          eveningBedtimeByDate.set(dStr, round4(sleepStartH));
        } else if (sleepStartH < 3) {
          const prevD = addCalendarDays(dStr, -1);
          if (!eveningBedtimeByDate.has(prevD)) {
            eveningBedtimeByDate.set(prevD, round4(24 + sleepStartH));
          }
        }

        if (isInDaytimeWindow(lp.hour, lp.minute, dayWin)) {
          incMap(sleepNapCount, dStr, 1);
          const list = sleepNapDurs.get(dStr);
          if (list) list.push(stretchMin);
          else sleepNapDurs.set(dStr, [stretchMin]);
          const startHourDec = sleepStartH;
          const endHourDec = startHourDec + stretchMin / 60;
          const ep: DaytimeSleepEpisode = {
            start_ms: startMs,
            end_ms: effEndMs,
            start_h: round4(startHourDec),
            end_h: round4(endHourDec),
            dur_min: round1(stretchMin),
          };
          const epList = sleepDaytimeEpisodes.get(dStr);
          if (epList) epList.push(ep);
          else sleepDaytimeEpisodes.set(dStr, [ep]);
        } else if (endLp.hour < 12) {
          const prevEnd = morningNightEndByDate.get(wakeDate) || 0;
          if (effEndMs > prevEnd) {
            morningNightEndByDate.set(wakeDate, effEndMs);
            morningNightEndHByDate.set(wakeDate, round4(endLp.hour + endLp.minute / 60));
          }
        }

        for (const seg of splitIntervalByLocalDay(startMs, effEndMs, tzName)) {
          const [sy, sm, sd] = seg.date.split("-").map(Number);
          const dayWinStart = localTimeMs(sy, sm, sd, dayWin.startH, dayWin.startM, tzName);
          const dayWinEnd = localTimeMs(sy, sm, sd, dayWin.endH, dayWin.endM, tzName);
          const dMin = overlapMinutes(seg.start_ms, seg.end_ms, dayWinStart, dayWinEnd);
          const nMin = Math.max(0, seg.dur_min - dMin);

          incMap(sleepDayMin, seg.date, dMin);
          incMap(sleepNightMin, seg.date, nMin);
          incMap(sleepTotalMin, seg.date, seg.dur_min);
          addCircadianSleep(seg.start_ms, seg.end_ms, seg.date);
          addActogramEvent(seg.date, {
            type: "sleeping",
            start_h: seg.start_h,
            end_h: seg.end_h,
            dur_min: round1(seg.dur_min),
            group: grpTitle,
            notes,
          });
        }
      }
    } else if (atype === "breastfeeding") {
      const lMin = (Number(a.left_duration) || 0) / 60_000;
      const rMin = (Number(a.right_duration) || 0) / 60_000;
      const totMin = lMin + rMin > 0 ? lMin + rMin : durMin;
      const rawSide = String(a.side || "").trim().toLowerCase();

      incMap(bfCount, dStr, 1);
      incMap(bfLeftMin, dStr, lMin);
      incMap(bfRightMin, dStr, rMin);
      incMap(bfTotalMin, dStr, totMin);

      const feedType: BreastPreferenceFeedType | null =
        lMin > 0 && rMin > 0
          ? "both"
          : lMin > 0
          ? "left_only"
          : rMin > 0
          ? "right_only"
          : rawSide === "left" || rawSide === "l"
          ? "left_only"
          : rawSide === "right" || rawSide === "r"
          ? "right_only"
          : rawSide === "both"
          ? "both"
          : null;
      const period: BreastPreferencePeriodKey =
        lp.hour >= 8 && lp.hour < 12
          ? "morning"
          : lp.hour >= 12 && lp.hour < 17
          ? "afternoon"
          : lp.hour >= 17 && lp.hour < 21
          ? "evening"
          : "night";
      const shortLeft = lMin > 0 && lMin < SHORT_LATCH_THRESHOLD_MIN;
      const shortRight = rMin > 0 && rMin < SHORT_LATCH_THRESHOLD_MIN;

      if (feedType !== null) {
        if (feedType === "left_only") incMap(bpLeftOnly, dStr, 1);
        else if (feedType === "right_only") incMap(bpRightOnly, dStr, 1);
        else incMap(bpBoth, dStr, 1);
        if (lMin > 0) incMap(bpLeftLatches, dStr, 1);
        if (rMin > 0) incMap(bpRightLatches, dStr, 1);
        if (shortLeft) incMap(bpShortLeft, dStr, 1);
        if (shortRight) incMap(bpShortRight, dStr, 1);

        bpSessions.push({
          date: dStr,
          hour: lp.hour,
          period,
          left_min: round2(lMin),
          right_min: round2(rMin),
          feed_type: feedType,
          short_left_latch: shortLeft,
          short_right_latch: shortRight,
        });
      }

      if (isInDaytimeWindow(lp.hour, lp.minute, dayWin)) {
        incMap(dayFeedsCount, dStr, 1);
        incMap(dayBfMin, dStr, totMin);
      } else {
        incMap(nightFeedsCount, dStr, 1);
        incMap(nightBfMin, dStr, totMin);
      }
      feedTimestamps.push(startMs);
      bfSessions.push({ date: dStr, dur_min: totMin, side: String(a.side || "") });

      circadianFeed.all[lp.hour] += 1;
      if (dStr <= earlyCutoff) circadianFeed.early[lp.hour] += 1;
      if (dStr >= recentCutoff) circadianFeed.recent[lp.hour] += 1;

      const effEndMs = endMs > startMs ? endMs : startMs + Math.max(Math.round(totMin * 60_000), 60_000);
      for (const seg of splitIntervalByLocalDay(startMs, effEndMs, tzName)) {
        addActogramEvent(seg.date, {
          type: "breastfeeding",
          start_h: seg.start_h,
          end_h: seg.end_h,
          dur_min: round1(totMin),
          group: String(a.side || ""),
          notes,
        });
      }
    } else if (atype === "bottle") {
      const vol = Number(a.volume) || 0;
      incMap(bottleCount, dStr, 1);
      if (grpTitle === "Breast milk") incMap(bottleBmMl, dStr, vol);
      else if (grpTitle === "Formula") incMap(bottleFormulaMl, dStr, vol);
      else incMap(bottleOtherMl, dStr, vol);

      if (isInDaytimeWindow(lp.hour, lp.minute, dayWin)) {
        incMap(dayFeedsCount, dStr, 1);
        incMap(dayBottleMl, dStr, vol);
      } else {
        incMap(nightFeedsCount, dStr, 1);
        incMap(nightBottleMl, dStr, vol);
      }

      const period: BottleTimeOfDayPeriod =
        lp.hour >= 8 && lp.hour < 12
          ? "morning"
          : lp.hour >= 12 && lp.hour < 17
          ? "afternoon"
          : lp.hour >= 17 && lp.hour < 21
          ? "evening"
          : "night";
      const tier: BottleUptakeTier =
        vol <= 10 ? "taste" : vol < 30 ? "partial" : vol < 60 ? "good" : "full";
      rawBottleAttempts.push({
        date: dStr,
        time: lp.timeStr,
        hour: lp.hour,
        period,
        volume_ml: round1(vol),
        milk_type: grpTitle || "Bottle",
        tier,
        notes,
      });

      feedTimestamps.push(startMs);
      circadianFeed.all[lp.hour] += 1;
      if (dStr <= earlyCutoff) circadianFeed.early[lp.hour] += 1;
      if (dStr >= recentCutoff) circadianFeed.recent[lp.hour] += 1;

      const startH = round4(lp.hour + lp.minute / 60 + lp.second / 3600);
      addActogramEvent(dStr, {
        type: "bottle",
        start_h: startH,
        end_h: Math.min(24, round4(startH + 0.18)),
        dur_min: 0,
        volume: round1(vol),
        group: grpTitle,
        notes,
      });
    } else if (atype === "pump") {
      const vol = Number(a.volume) || 0;
      incMap(pumpCount, dStr, 1);
      incMap(pumpMl, dStr, vol);

      const leftVol = Number(a.left_volume) || 0;
      const rightVol = Number(a.right_volume) || 0;
      const pSide = String(a.side || "").trim().toLowerCase();
      const lDur = Number(a.left_duration) || 0;
      const rDur = Number(a.right_duration) || 0;

      if (leftVol > 0 || rightVol > 0) {
        if (leftVol > 0) {
          incMap(pumpLeftMl, dStr, leftVol);
          incMap(pumpLeftSessions, dStr, 1);
        }
        if (rightVol > 0) {
          incMap(pumpRightMl, dStr, rightVol);
          incMap(pumpRightSessions, dStr, 1);
        }
      } else if (pSide === "left" || pSide === "l") {
        incMap(pumpLeftMl, dStr, vol);
        incMap(pumpLeftSessions, dStr, 1);
      } else if (pSide === "right" || pSide === "r") {
        incMap(pumpRightMl, dStr, vol);
        incMap(pumpRightSessions, dStr, 1);
      } else if (lDur > 0 || rDur > 0) {
        const durSum = lDur + rDur;
        if (lDur > 0) {
          incMap(pumpLeftMl, dStr, (vol * lDur) / durSum);
          incMap(pumpLeftSessions, dStr, 1);
        }
        if (rDur > 0) {
          incMap(pumpRightMl, dStr, (vol * rDur) / durSum);
          incMap(pumpRightSessions, dStr, 1);
        }
      } else if (vol > 0 || pSide === "both") {
        incMap(pumpBothMl, dStr, vol);
        incMap(pumpBothSessions, dStr, 1);
      }
    } else if (atype === "diaper_change") {
      const pee = Number(a.pee) || 0;
      const poo = Number(a.poo) || 0;
      let dLabel = "Dry";
      if (pee && poo) {
        incMap(diaperBoth, dStr, 1);
        dLabel = "Pee + Poo";
      } else if (pee) {
        incMap(diaperPeeOnly, dStr, 1);
        dLabel = "Pee";
      } else if (poo) {
        incMap(diaperPooOnly, dStr, 1);
        dLabel = "Poo";
      }
      const startH = round4(lp.hour + lp.minute / 60);
      addActogramEvent(dStr, {
        type: "diaper_change",
        start_h: startH,
        end_h: Math.min(24, round4(startH + 0.12)),
        dur_min: 0,
        group: dLabel,
        notes,
      });
    } else if (atype === "walking_outside") {
      if (grpTitle === "Sling") incMap(walkSlingMin, dStr, durMin);
      else if (grpTitle === "Bassinet") incMap(walkBassinetMin, dStr, durMin);
      else incMap(walkOtherMin, dStr, durMin);

      const effEndMs = endMs > startMs ? endMs : startMs + durMs;
      for (const seg of splitIntervalByLocalDay(startMs, effEndMs, tzName)) {
        addActogramEvent(seg.date, {
          type: "walking_outside",
          start_h: seg.start_h,
          end_h: seg.end_h,
          dur_min: round1(seg.dur_min),
          group: grpTitle,
          notes,
        });
      }
    } else if (atype === "tummy_time") {
      if (grpTitle === "Awake") incMap(tummyAwakeMin, dStr, durMin);
      else if (grpTitle === "Sleep") incMap(tummySleepMin, dStr, durMin);
      else incMap(tummyOtherMin, dStr, durMin);

      const effEndMs = endMs > startMs ? endMs : startMs + durMs;
      for (const seg of splitIntervalByLocalDay(startMs, effEndMs, tzName)) {
        addActogramEvent(seg.date, {
          type: "tummy_time",
          start_h: seg.start_h,
          end_h: seg.end_h,
          dur_min: round1(seg.dur_min),
          group: grpTitle,
          notes,
        });
      }
    } else if (atype === "medicine") {
      if (grpTitle === "Vitamin D") incMap(vitdCount, dStr, 1);
      else if (grpTitle === "Paracetamol") {
        paracetamolEvents.push({ date: dStr, time: lp.timeStr, notes });
      }
      const startH = round4(lp.hour + lp.minute / 60);
      addActogramEvent(dStr, {
        type: "medicine",
        start_h: startH,
        end_h: Math.min(24, round4(startH + 0.12)),
        dur_min: 0,
        group: grpTitle,
        notes,
      });
    } else if (atype === "bath") {
      const startH = round4(lp.hour + lp.minute / 60);
      addActogramEvent(dStr, {
        type: "bath",
        start_h: startH,
        end_h: Math.min(24, round4(startH + 0.2)),
        dur_min: 0,
        group: grpTitle || "Bath",
        notes,
      });
    } else if (!ACTION_META[atype]) {
      const gname = grpTitle || resolveTypeLabel(atype);
      exerciseByGroup.set(gname, (exerciseByGroup.get(gname) || 0) + 1);
      let wkMap = exerciseWeekly.get(weekIdx);
      if (!wkMap) {
        wkMap = new Map<string, number>();
        exerciseWeekly.set(weekIdx, wkMap);
      }
      wkMap.set(gname, (wkMap.get(gname) || 0) + 1);
    } else if (atype === "vaccination") {
      vaccinations.push({ date: dStr, time: lp.timeStr, title: grpTitle || "Vaccination", notes });
    } else if (atype === "doctor_visit") {
      doctorVisits.push({ date: dStr, time: lp.timeStr, category: grpTitle || "Visit", notes });
    } else if (atype === "temperature") {
      temperatures.push({
        date: dStr,
        time: lp.timeStr,
        temp_c: round1(Number(a.temperature) || 0),
        notes,
      });
    } else if (atype === "symptom") {
      symptoms.push({ date: dStr, time: lp.timeStr, symptom: grpTitle || "Symptom", notes });
    }
  }

  // Daily sleep + 7-day rolling avg
  const sleepDaily: SleepDaily[] = dateStrs.map((dStr, idx) => {
    const tot = sleepTotalMin.get(dStr) || 0;
    let winSum = 0;
    let napWinSum = 0;
    let winCnt = 0;
    for (let j = Math.max(0, idx - 6); j <= idx; j++) {
      const dj = dateStrs[j];
      winSum += sleepTotalMin.get(dj) || 0;
      napWinSum += sleepNapCount.get(dj) || 0;
      winCnt += 1;
    }
    const naps = sleepNapDurs.get(dStr) || [];
    const avgNap = naps.length ? naps.reduce((s, x) => s + x, 0) / naps.length : 0;
    return {
      date: dStr,
      day_num: idx + 1,
      total_min: round1(tot),
      day_min: round1(sleepDayMin.get(dStr) || 0),
      night_min: round1(sleepNightMin.get(dStr) || 0),
      rolling7_total_min: round1(winSum / winCnt),
      nap_count: sleepNapCount.get(dStr) || 0,
      rolling7_nap_count: round1(napWinSum / winCnt),
      avg_nap_min: round1(avgNap),
      longest_stretch_min: round1(sleepLongestByDate.get(dStr) || 0),
      daytime_sleeps: [...(sleepDaytimeEpisodes.get(dStr) || [])].sort(
        (a, b) => a.start_ms - b.start_ms
      ),
      prev_night_end_ms: morningNightEndByDate.get(dStr) ?? null,
      prev_night_end_h: morningNightEndHByDate.get(dStr) ?? null,
      actual_bed_h: eveningBedtimeByDate.get(dStr) ?? null,
    };
  });

  // App Nap Count Setting Advisor (accounting for split/clustered naps & micro-naps)
  const dayStartHour = round2(dayWin.startH + dayWin.startM / 60);
  const dayEndHour = round2(dayWin.endH + dayWin.endM / 60);
  const effLastHour = lastDateMaxHour >= 0 ? lastDateMaxHour : dayStartHour;
  const lastDateIsPartial = effLastHour < dayEndHour - 0.5;
  const napAdvisor = buildNapSettingAdvisor(sleepDaily, {
    configuredAppNapCount,
    daytimeRange,
    dayStartHour,
    dayEndHour,
    lastDate,
    lastDateIsPartial,
    rules: DEFAULT_NAP_CONSOLIDATION_RULES,
  });

  // Wake windows & weekly sleep
  sleepIntervals.sort((a, b) => a[0] - b[0]);
  const wakeWindowsByWeek = new Map<number, number[]>();
  for (let i = 0; i < sleepIntervals.length - 1; i++) {
    const wakeStart = sleepIntervals[i][1];
    const wakeEnd = sleepIntervals[i + 1][0];
    const gapMin = (wakeEnd - wakeStart) / 60_000;
    const wLp = getLocalParts(wakeStart, tzName);
    if (gapMin >= 10 && gapMin <= 480 && isInDaytimeWindow(wLp.hour, wLp.minute, dayWin)) {
      const wIdx = Math.max(0, Math.floor(diffCalendarDays(firstDate, wLp.dateStr) / 7));
      const arr = wakeWindowsByWeek.get(wIdx);
      if (arr) arr.push(gapMin);
      else wakeWindowsByWeek.set(wIdx, [gapMin]);
    }
  }

  const numWeeks = Math.ceil(numDays / 7);
  const sleepWeekly: SleepWeekly[] = [];
  for (let w = 0; w < numWeeks; w++) {
    const chunk = sleepDaily.slice(w * 7, (w + 1) * 7);
    const avgTot = chunk.reduce((s, r) => s + r.total_min, 0) / chunk.length;
    const avgNight = chunk.reduce((s, r) => s + r.night_min, 0) / chunk.length;
    const avgDay = chunk.reduce((s, r) => s + r.day_min, 0) / chunk.length;
    const avgLongest = chunk.reduce((s, r) => s + r.longest_stretch_min, 0) / chunk.length;
    const maxLongest = Math.max(...chunk.map((r) => r.longest_stretch_min));
    const avgNaps = chunk.reduce((s, r) => s + r.nap_count, 0) / chunk.length;
    const ww = wakeWindowsByWeek.get(w) || [];

    sleepWeekly.push({
      week: w + 1,
      label: `W${w + 1}`,
      start_date: chunk[0].date,
      end_date: chunk[chunk.length - 1].date,
      avg_total_h: round2(avgTot / 60),
      avg_night_h: round2(avgNight / 60),
      avg_day_h: round2(avgDay / 60),
      night_pct: avgTot > 0 ? round1((avgNight / avgTot) * 100) : 0,
      avg_longest_h: round2(avgLongest / 60),
      max_longest_h: round2(maxLongest / 60),
      avg_naps: round1(avgNaps),
      avg_wake_window_min: ww.length ? round1(ww.reduce((s, x) => s + x, 0) / ww.length) : 0,
    });
  }

  // Daily feeding
  const feedingDaily: FeedingDaily[] = dateStrs.map((dStr, idx) => ({
    date: dStr,
    day_num: idx + 1,
    bf_count: bfCount.get(dStr) || 0,
    bf_total_min: round1(bfTotalMin.get(dStr) || 0),
    bf_left_min: round1(bfLeftMin.get(dStr) || 0),
    bf_right_min: round1(bfRightMin.get(dStr) || 0),
    bottle_count: bottleCount.get(dStr) || 0,
    bottle_bm_ml: round1(bottleBmMl.get(dStr) || 0),
    bottle_formula_ml: round1(bottleFormulaMl.get(dStr) || 0),
    bottle_other_ml: round1(bottleOtherMl.get(dStr) || 0),
    pump_count: pumpCount.get(dStr) || 0,
    pump_ml: round1(pumpMl.get(dStr) || 0),
  }));

  feedTimestamps.sort((a, b) => a - b);
  const feedGapsByWeek = new Map<number, number[]>();
  for (let i = 0; i < feedTimestamps.length - 1; i++) {
    const gapH = (feedTimestamps[i + 1] - feedTimestamps[i]) / 3_600_000;
    if (gapH >= 0.25 && gapH <= 12) {
      const fDate = getLocalParts(feedTimestamps[i], tzName).dateStr;
      const wIdx = Math.max(0, Math.floor(diffCalendarDays(firstDate, fDate) / 7));
      const arr = feedGapsByWeek.get(wIdx);
      if (arr) arr.push(gapH);
      else feedGapsByWeek.set(wIdx, [gapH]);
    }
  }

  const intervalsByWeek: FeedIntervalWeek[] = [];
  for (let w = 0; w < numWeeks; w++) {
    const gaps = feedGapsByWeek.get(w) || [];
    intervalsByWeek.push({
      week: w + 1,
      label: `W${w + 1}`,
      median_h: gaps.length ? round2(median(gaps)) : 0,
      avg_h: gaps.length ? round2(gaps.reduce((s, x) => s + x, 0) / gaps.length) : 0,
      count: gaps.length,
    });
  }

  // Day vs Night feeding daily & weekly
  const dayNightDaily: DayNightFeedDaily[] = dateStrs.map((dStr, idx) => {
    const dFeeds = dayFeedsCount.get(dStr) || 0;
    const nFeeds = nightFeedsCount.get(dStr) || 0;
    const totFeeds = dFeeds + nFeeds;
    const share = totFeeds > 0 ? (dFeeds / totFeeds) * 100 : 0;

    let winDay = 0;
    let winTot = 0;
    let winDayMin = 0;
    let winTotMin = 0;
    for (let j = Math.max(0, idx - 6); j <= idx; j++) {
      const dj = dateStrs[j];
      const df = dayFeedsCount.get(dj) || 0;
      const nf = nightFeedsCount.get(dj) || 0;
      winDay += df;
      winTot += df + nf;
      const dm = dayBfMin.get(dj) || 0;
      const nm = nightBfMin.get(dj) || 0;
      winDayMin += dm;
      winTotMin += dm + nm;
    }

    return {
      date: dStr,
      day_num: idx + 1,
      day_feeds: dFeeds,
      night_feeds: nFeeds,
      day_bf_min: round1(dayBfMin.get(dStr) || 0),
      night_bf_min: round1(nightBfMin.get(dStr) || 0),
      day_bottle_ml: round1(dayBottleMl.get(dStr) || 0),
      night_bottle_ml: round1(nightBottleMl.get(dStr) || 0),
      day_share_pct: round1(share),
      rolling7_day_share_pct: winTot > 0 ? round1((winDay / winTot) * 100) : 0,
      rolling7_day_bf_share_pct: winTotMin > 0 ? round1((winDayMin / winTotMin) * 100) : 0,
    };
  });

  const bottleAttempts: BottleAttempt[] = rawBottleAttempts.map((b, idx) => {
    const winStart = Math.max(0, idx - 4);
    const slice = rawBottleAttempts.slice(winStart, idx + 1);
    const avg5 = slice.reduce((s, x) => s + x.volume_ml, 0) / slice.length;
    return {
      ...b,
      rolling5_ml: round1(avg5),
    };
  });

  const dayNightWeekly: DayNightFeedWeekly[] = [];
  for (let w = 0; w < numWeeks; w++) {
    const chunk = dayNightDaily.slice(w * 7, (w + 1) * 7);
    const fChunk = feedingDaily.slice(w * 7, (w + 1) * 7);
    const dFeeds = chunk.reduce((s, r) => s + r.day_feeds, 0);
    const nFeeds = chunk.reduce((s, r) => s + r.night_feeds, 0);
    const totFeeds = dFeeds + nFeeds;
    const dMin = chunk.reduce((s, r) => s + r.day_bf_min, 0);
    const nMin = chunk.reduce((s, r) => s + r.night_bf_min, 0);
    const bCount = fChunk.reduce((s, r) => s + r.bottle_count, 0);
    const bMl = fChunk.reduce(
      (s, r) => s + r.bottle_bm_ml + r.bottle_formula_ml + r.bottle_other_ml,
      0
    );
    const daysInW = Math.max(1, chunk.length);
    dayNightWeekly.push({
      week: w + 1,
      label: `W${w + 1}`,
      start_date: chunk[0].date,
      end_date: chunk[chunk.length - 1].date,
      day_feeds: dFeeds,
      night_feeds: nFeeds,
      day_feeds_per_day: round1(dFeeds / daysInW),
      night_feeds_per_day: round1(nFeeds / daysInW),
      day_share_pct: totFeeds > 0 ? round1((dFeeds / totFeeds) * 100) : 0,
      day_bf_min_per_day: round1(dMin / daysInW),
      night_bf_min_per_day: round1(nMin / daysInW),
      day_bf_share_pct: dMin + nMin > 0 ? round1((dMin / (dMin + nMin)) * 100) : 0,
      bottle_count: bCount,
      bottle_avg_ml: bCount > 0 ? round1(bMl / bCount) : 0,
    });
  }

  // Early vs Recent breastfeeding efficiency comparison (custom date optional in UI)
  const bfSessionPoints: FeedingSessionPoint[] = bfSessions.map((s) => ({
    date: s.date,
    dur_min: round2(s.dur_min),
  }));
  const efficiencyComparison = computeFeedingEfficiencyComparison(bfSessionPoints);

  let totalLeftMin = 0;
  let totalRightMin = 0;
  for (const v of bfLeftMin.values()) totalLeftMin += v;
  for (const v of bfRightMin.values()) totalRightMin += v;

  const sideBalance = {
    left_min: round1(totalLeftMin),
    right_min: round1(totalRightMin),
    left_sessions: bfSessions.filter((s) => s.side === "left").length,
    right_sessions: bfSessions.filter((s) => s.side === "right").length,
  };

  // Breast preference daily, weekly & summary
  const breastPreferenceDaily: BreastPreferenceDaily[] = dateStrs.map((dStr, idx) => {
    const lMin = bfLeftMin.get(dStr) || 0;
    const rMin = bfRightMin.get(dStr) || 0;
    const totMin = lMin + rMin;
    const lLatches = bpLeftLatches.get(dStr) || 0;
    const rLatches = bpRightLatches.get(dStr) || 0;

    let winL = 0;
    let winR = 0;
    for (let j = Math.max(0, idx - 6); j <= idx; j++) {
      const dj = dateStrs[j];
      winL += bfLeftMin.get(dj) || 0;
      winR += bfRightMin.get(dj) || 0;
    }
    const winTot = winL + winR;

    return {
      date: dStr,
      day_num: idx + 1,
      left_min: round1(lMin),
      right_min: round1(rMin),
      total_min: round1(totMin),
      right_share_pct: totMin > 0 ? round1((rMin / totMin) * 100) : null,
      rolling7_right_share_pct: winTot > 0 ? round1((winR / winTot) * 100) : null,
      left_only_count: bpLeftOnly.get(dStr) || 0,
      right_only_count: bpRightOnly.get(dStr) || 0,
      both_count: bpBoth.get(dStr) || 0,
      left_latches: lLatches,
      right_latches: rLatches,
      short_left_count: bpShortLeft.get(dStr) || 0,
      short_right_count: bpShortRight.get(dStr) || 0,
      avg_left_latch_min: lLatches > 0 ? round1(lMin / lLatches) : null,
      avg_right_latch_min: rLatches > 0 ? round1(rMin / rLatches) : null,
      pump_left_ml: round1(pumpLeftMl.get(dStr) || 0),
      pump_right_ml: round1(pumpRightMl.get(dStr) || 0),
      pump_both_ml: round1(pumpBothMl.get(dStr) || 0),
      pump_left_sessions: pumpLeftSessions.get(dStr) || 0,
      pump_right_sessions: pumpRightSessions.get(dStr) || 0,
      pump_both_sessions: pumpBothSessions.get(dStr) || 0,
    };
  });

  const breastPreferenceWeekly: BreastPreferenceWeekly[] = [];
  for (let w = 0; w < numWeeks; w++) {
    const chunk = breastPreferenceDaily.slice(w * 7, (w + 1) * 7);
    if (!chunk.length) continue;
    let wLMin = 0;
    let wRMin = 0;
    let wLOnly = 0;
    let wBoth = 0;
    let wROnly = 0;
    let wLLatches = 0;
    let wRLatches = 0;
    let wShortL = 0;
    let wShortR = 0;
    let wPumpL = 0;
    let wPumpR = 0;
    for (const r of chunk) {
      wLMin += r.left_min;
      wRMin += r.right_min;
      wLOnly += r.left_only_count;
      wBoth += r.both_count;
      wROnly += r.right_only_count;
      wLLatches += r.left_latches;
      wRLatches += r.right_latches;
      wShortL += r.short_left_count;
      wShortR += r.short_right_count;
      wPumpL += r.pump_left_ml;
      wPumpR += r.pump_right_ml;
    }
    const wTotFeeds = wLOnly + wBoth + wROnly;
    const wTotMin = wLMin + wRMin;
    const lOnlyPct = wTotFeeds > 0 ? round1((wLOnly / wTotFeeds) * 100) : 0;
    const bothPct = wTotFeeds > 0 ? round1((wBoth / wTotFeeds) * 100) : 0;
    const rOnlyPct = wTotFeeds > 0 ? round1(Math.max(0, 100 - lOnlyPct - bothPct)) : 0;

    breastPreferenceWeekly.push({
      week: w + 1,
      label: `W${w + 1}`,
      start_date: chunk[0].date,
      end_date: chunk[chunk.length - 1].date,
      feeds_total: wTotFeeds,
      left_only_count: wLOnly,
      both_count: wBoth,
      right_only_count: wROnly,
      left_only_pct: lOnlyPct,
      both_pct: bothPct,
      right_only_pct: rOnlyPct,
      right_share_pct: wTotMin > 0 ? round1((wRMin / wTotMin) * 100) : null,
      avg_left_latch_min: wLLatches > 0 ? round1(wLMin / wLLatches) : null,
      avg_right_latch_min: wRLatches > 0 ? round1(wRMin / wRLatches) : null,
      short_left_count: wShortL,
      short_left_pct: wLLatches > 0 ? round1((wShortL / wLLatches) * 100) : 0,
      short_right_count: wShortR,
      short_right_pct: wRLatches > 0 ? round1((wShortR / wRLatches) * 100) : 0,
      pump_left_ml: round1(wPumpL),
      pump_right_ml: round1(wPumpR),
    });
  }

  const bpSummary = summarizeBreastPreference(
    breastPreferenceDaily,
    bpSessions,
    breastPreferenceDaily,
    lastDateIsPartial
  );

  // Growth
  const weightPts: GrowthPoint[] = [];
  const lengthPts: GrowthPoint[] = [];
  const headPts: GrowthPoint[] = [];
  let prevWeight: GrowthPoint | null = null;

  for (const g of growthRows) {
    const gMs = Number(g.date_millis);
    const ageDays = Math.max(0, (gMs - birthdayMs) / 86_400_000);
    const ageWeeks = ageDays / 7;
    const gDate = getLocalParts(gMs, tzName).dateStr;
    const gNotes = String(g.notes || "").trim();

    const wVal = Number(g.weight) || 0;
    if (wVal > 0) {
      const wKg = round3(wVal);
      const { source, error_kg } = classifyWeightSource(gNotes);
      let gainGDay: number | null = null;
      if (prevWeight) {
        const dtDays = ageDays - prevWeight.age_days;
        if (dtDays >= 0.5) {
          gainGDay = round1(((wKg - prevWeight.value) * 1000) / dtDays);
        }
      }
      const pt: GrowthPoint = {
        date: gDate,
        age_days: round1(ageDays),
        age_weeks: round2(ageWeeks),
        value: wKg,
        percentile: estimateWhoPercentile(wKg, ageWeeks, WHO_BOYS_WEIGHT_KG),
        gain_g_day: gainGDay,
        source,
        error_kg,
        clinical_residual_kg: null,
        notes: gNotes,
      };
      weightPts.push(pt);
      prevWeight = pt;
    }

    const hVal = Number(g.height) || 0;
    if (hVal > 0) {
      const hCm = round1(hVal);
      lengthPts.push({
        date: gDate,
        age_days: round1(ageDays),
        age_weeks: round2(ageWeeks),
        value: hCm,
        percentile: estimateWhoPercentile(hCm, ageWeeks, WHO_BOYS_LENGTH_CM),
        notes: gNotes,
      });
    }

    const hcVal = Number(g.head_size) || 0;
    if (hcVal > 0) {
      const hcCm = round1(hcVal);
      headPts.push({
        date: gDate,
        age_days: round1(ageDays),
        age_weeks: round2(ageWeeks),
        value: hcCm,
        percentile: estimateWhoPercentile(hcCm, ageWeeks, WHO_BOYS_HEAD_CM),
        notes: gNotes,
      });
    }
  }

  const maxAgeWeeks = diffCalendarDays(birthDate, lastDate) / 7;

  const moments = momentRows.map((m) => ({
    date: getLocalParts(Number(m.date_millis), tzName).dateStr,
    description: String(m.description || "").trim(),
  }));

  // Diapers, walks, tummy time, Vitamin D
  const diapersDaily: DiaperDaily[] = [];
  const walksDaily: WalkDaily[] = [];
  const tummyDaily: TummyDaily[] = [];
  const vitdCalendar: VitaminDDay[] = [];

  for (const dStr of dateStrs) {
    const pOnly = diaperPeeOnly.get(dStr) || 0;
    const poOnly = diaperPooOnly.get(dStr) || 0;
    const both = diaperBoth.get(dStr) || 0;
    diapersDaily.push({
      date: dStr,
      pee_only: pOnly,
      poo_only: poOnly,
      both,
      total: pOnly + poOnly + both,
      wet_total: pOnly + both,
      dirty_total: poOnly + both,
    });

    walksDaily.push({
      date: dStr,
      sling_min: round1(walkSlingMin.get(dStr) || 0),
      bassinet_min: round1(walkBassinetMin.get(dStr) || 0),
      other_min: round1(walkOtherMin.get(dStr) || 0),
    });

    tummyDaily.push({
      date: dStr,
      awake_min: round1(tummyAwakeMin.get(dStr) || 0),
      sleep_min: round1(tummySleepMin.get(dStr) || 0),
      other_min: round1(tummyOtherMin.get(dStr) || 0),
    });

    const vd = vitdCount.get(dStr) || 0;
    vitdCalendar.push({
      date: dStr,
      count: vd,
      taken: vd > 0,
    });
  }

  const vitdDays = vitdCalendar.filter((v) => v.taken).length;
  let vitdStreak = 0;
  for (let i = vitdCalendar.length - 1; i >= 0; i--) {
    const v = vitdCalendar[i];
    if (v.taken) vitdStreak += 1;
    else if (v.date === lastDate) continue;
    else break;
  }

  // Caregivers
  const caregivers: CaregiverSummary[] = [...caregiverTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([uid, total], idx) => {
      const topTypes = [...(caregiverByType.get(uid)?.entries() || [])]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([label, count]) => ({ label, count }));
      const dn = caregiverDayNight.get(uid) || { day: 0, night: 0 };
      return {
        id: uid,
        default_name: `Caregiver ${String.fromCharCode(65 + idx)}`,
        total,
        share_pct: round1((total / actions.length) * 100),
        day_count: dn.day,
        night_count: dn.night,
        top_types: topTypes,
        hourly: caregiverHourly.get(uid) || new Array<number>(24).fill(0),
      };
    });

  // Actogram
  const milestonesByDate = new Map<string, string[]>();
  for (const m of moments) {
    const arr = milestonesByDate.get(m.date);
    if (arr) arr.push(m.description);
    else milestonesByDate.set(m.date, [m.description]);
  }
  for (const v of vaccinations) {
    const arr = milestonesByDate.get(v.date);
    if (arr) arr.push(`Vaccine: ${v.title}`);
    else milestonesByDate.set(v.date, [`Vaccine: ${v.title}`]);
  }

  const actogram: ActogramDay[] = dateStrs.map((dStr, idx) => ({
    date: dStr,
    day_num: idx + 1,
    week_num: Math.floor(idx / 7) + 1,
    events: [...(actogramEvents.get(dStr) || [])].sort((a, b) => a.start_h - b.start_h),
    milestones: milestonesByDate.get(dStr) || [],
  }));

  const buildCircadian = (key: "all" | "early" | "recent"): CircadianHour[] => {
    const dCnt = Math.max(1, circadianDays[key]);
    const out: CircadianHour[] = [];
    for (let h = 0; h < 24; h++) {
      out.push({
        hour: h,
        sleep_pct: round1((circadianSleep[key][h] / (dCnt * 60)) * 100),
        feed_per_day: round2(circadianFeed[key][h] / dCnt),
      });
    }
    return out;
  };

  // Rolling 7d KPIs (exclude latest potentially partial day if > 7 days)
  const fullSleep = sleepDaily.length > 7 ? sleepDaily.slice(0, -1) : sleepDaily;
  const fullFeed = feedingDaily.length > 7 ? feedingDaily.slice(0, -1) : feedingDaily;
  const fullDiaper = diapersDaily.length > 7 ? diapersDaily.slice(0, -1) : diapersDaily;
  const last7Sleep = fullSleep.slice(-7);
  const last7Feed = fullFeed.slice(-7);
  const last7Diaper = fullDiaper.slice(-7);

  const avg7SleepH = round2(last7Sleep.reduce((s, r) => s + r.total_min, 0) / last7Sleep.length / 60);
  const avg7LongestH = round2(last7Sleep.reduce((s, r) => s + r.longest_stretch_min, 0) / last7Sleep.length / 60);
  const avg7FeedsDay = round1(last7Feed.reduce((s, r) => s + r.bf_count + r.bottle_count, 0) / last7Feed.length);
  const avg7DiapersDay = round1(last7Diaper.reduce((s, r) => s + r.total, 0) / last7Diaper.length);

  const hvPts = weightPts.filter((p) => p.source === "health_visitor");
  const clinicalPts = weightPts.filter((p) => p.source === "health_visitor" || p.source === "clinical");
  const hvIntervals = buildIntervals(hvPts);
  const clinicalIntervals = buildIntervals(clinicalPts);
  const allIntervals = buildIntervals(weightPts);

  const latestHvGain = hvIntervals.length ? hvIntervals[hvIntervals.length - 1] : null;
  const overallHvGain = hvPts.length >= 2 ? makeGainInterval(hvPts[0], hvPts[hvPts.length - 1]) : null;

  const homeResiduals: HomeWeighInResidual[] = [];
  for (const pt of weightPts) {
    if (pt.source === "home" || pt.source === "uncertain") {
      const interpKg = interpolateClinicalKg(clinicalPts, pt.age_days);
      if (interpKg !== null) {
        const resKg = pt.value - interpKg;
        const errKg = pt.error_kg ?? WEIGHT_ERROR_KG.home;
        pt.clinical_residual_kg = round3(resKg);
        homeResiduals.push({
          date: pt.date,
          age_weeks: pt.age_weeks,
          measured_kg: pt.value,
          clinical_interp_kg: round3(interpKg),
          residual_g: Math.round(resKg * 1000),
          error_kg: errKg,
          within_margin: Math.abs(resKg) <= errKg,
          notes: pt.notes,
        });
      }
    }
  }

  const slopeStartAge = hvPts.length ? hvPts[0].age_days : 0;
  const slopePts = weightPts.filter((p) => p.age_days >= slopeStartAge);
  const weightedSlope = computeWeightedSlopeGPerDay(slopePts);

  const weightAssessment: WeightAssessment = {
    hv_intervals: hvIntervals,
    clinical_intervals: clinicalIntervals,
    all_intervals: allIntervals,
    latest_hv_gain: latestHvGain,
    overall_hv_gain: overallHvGain,
    weighted_recent_g_day: weightedSlope ? weightedSlope.g_per_day : null,
    weighted_recent_error_g_day: weightedSlope ? weightedSlope.error_g_per_day : null,
    home_residuals: homeResiduals,
    margin_assumptions: {
      health_visitor_g: Math.round(WEIGHT_ERROR_KG.health_visitor * 1000),
      clinical_g: Math.round(WEIGHT_ERROR_KG.clinical * 1000),
      home_g: Math.round(WEIGHT_ERROR_KG.home * 1000),
      uncertain_g: Math.round(WEIGHT_ERROR_KG.uncertain * 1000),
    },
  };

  const latestWeight = weightPts.length ? weightPts[weightPts.length - 1] : null;
  const birthWeight = weightPts.length ? weightPts[0] : null;

  // Build Night Sleep Trainer raw history (22:00-08:00, NO cluster-feed merging)
  const rawGainGDay = weightAssessment.weighted_recent_g_day ?? 20;
  const nightGainGDay = round1(Math.max(10, Math.min(35, rawGainGDay)));
  let estWeightKg: number | null = null;
  if (latestWeight) {
    const daysSinceWeigh = Math.max(0, diffCalendarDays(latestWeight.date, lastDate));
    estWeightKg = round2(latestWeight.value + (daysSinceWeigh * nightGainGDay) / 1000);
  }

  const ntBedtimeMs = new Map<string, number>();
  const ntBedtimeH = new Map<string, number>();
  const ntBedtimeTime = new Map<string, string>();
  const ntPreBedFeeds = new Map<string, number>();

  for (const dStr of dateStrs) {
    const [y, m, d] = dStr.split("-").map(Number);
    const nextD = addCalendarDays(dStr, 1);
    const [ny, nm, nd] = nextD.split("-").map(Number);
    const winStartMs = localTimeMs(y, m, d, 20, 30, tzName);
    const cutoffEndMs = localTimeMs(y, m, d, 22, 30, tzName);
    const winEndMs = localTimeMs(ny, nm, nd, 3, 0, tzName);

    let firstMatch: [number, number] | null = null;
    let chosen: [number, number] | null = null;
    for (const s of sleepIntervals) {
      if (s[0] > winEndMs) break;
      if (s[0] < winStartMs || s[1] <= cutoffEndMs) continue;
      if (!firstMatch) firstMatch = s;
      if (s[1] - s[0] >= 30 * 60_000) {
        chosen = s;
        break;
      }
    }
    const bed = chosen ?? firstMatch;
    if (bed) {
      const lpBed = getLocalParts(bed[0], tzName);
      const bedH =
        lpBed.dateStr === dStr
          ? lpBed.hour + lpBed.minute / 60
          : 24 + lpBed.hour + lpBed.minute / 60;
      ntBedtimeMs.set(dStr, bed[0]);
      ntBedtimeH.set(dStr, round2(bedH));
      ntBedtimeTime.set(dStr, lpBed.timeStr);
    }
  }

  const ntNightFeeds = new Map<string, NightFeedEvent[]>();
  const ntTankUp = new Map<string, string>();
  const ntDayFeedsCount = new Map<string, number>();
  const ntDayGapsCount = new Map<string, number>();
  const ntDayUnder2hCount = new Map<string, number>();
  const ntDayMaxGapH = new Map<string, number>();
  let ntSleepIdx = 0;

  for (let i = 0; i < feedTimestamps.length; i++) {
    const curMs = feedTimestamps[i];
    const lp = getLocalParts(curMs, tzName);
    const dStr = lp.dateStr;
    const h = lp.hour + lp.minute / 60;

    // Pre-22:00 tank-up (20:00-22:00)
    if (h >= 20 && h < 22) {
      ntTankUp.set(dStr, lp.timeStr);
    }

    if (i === 0) continue;
    const prevMs = feedTimestamps[i - 1];
    const gapMin = (curMs - prevMs) / 60_000;
    if (gapMin <= 0 || gapMin > 720) continue;
    const gapH = round2(gapMin / 60);

    const prevLp = getLocalParts(prevMs, tzName);
    const prevH = prevLp.hour + prevLp.minute / 60;

    // Advance sleep pointer to latest sleep ending <= curMs
    while (
      ntSleepIdx + 1 < sleepIntervals.length &&
      sleepIntervals[ntSleepIdx + 1][1] <= curMs
    ) {
      ntSleepIdx += 1;
    }
    let preFeedWakeMin: number | null = null;
    if (sleepIntervals[ntSleepIdx] && sleepIntervals[ntSleepIdx][1] <= curMs) {
      const wakeMin = (curMs - sleepIntervals[ntSleepIdx][1]) / 60_000;
      if (wakeMin >= 0 && wakeMin <= 90) {
        preFeedWakeMin = Math.round(wakeMin);
      }
    }

    if (h >= 22 || h < 8) {
      const nightDate = h < 8 ? addCalendarDays(dStr, -1) : dStr;
      const bedMs = ntBedtimeMs.get(nightDate);

      if (bedMs !== undefined && curMs < bedMs) {
        // Still awake before actual night-sleep onset: treat as late bedtime tank-up
        ntTankUp.set(nightDate, lp.timeStr);
        incMap(ntPreBedFeeds, nightDate, 1);
        continue;
      }
      if (
        bedMs === undefined &&
        h >= 22 &&
        h <= 22.34 &&
        prevLp.dateStr === dStr &&
        prevH < 22
      ) {
        ntTankUp.set(dStr, lp.timeStr);
        continue;
      }

      let arr = ntNightFeeds.get(nightDate);
      if (!arr) {
        arr = [];
        ntNightFeeds.set(nightDate, arr);
      }
      const isFirstStretch = arr.length === 0;
      arr.push({
        time: lp.timeStr,
        hour: round2(h),
        gap_h: gapH,
        pre_feed_wake_min: preFeedWakeMin,
        is_first_stretch: isFirstStretch,
      });
    } else {
      incMap(ntDayFeedsCount, dStr, 1);
      incMap(ntDayGapsCount, dStr, 1);
      if (gapMin <= 125) incMap(ntDayUnder2hCount, dStr, 1);
      const prevMax = ntDayMaxGapH.get(dStr) || 0;
      if (gapH > prevMax) ntDayMaxGapH.set(dStr, gapH);
    }
  }

  const nightTrainerNights: NightTrainerNight[] = dateStrs
    .filter((d) => ntNightFeeds.has(d) || ntBedtimeH.has(d))
    .map((d) => {
      const dayGaps = ntDayGapsCount.get(d) || 0;
      const dayUnder2h = ntDayUnder2hCount.get(d) || 0;
      return {
        night_date: d,
        bedtime_h: ntBedtimeH.get(d) ?? null,
        bedtime_time: ntBedtimeTime.get(d) ?? null,
        pre_bed_feeds_count: ntPreBedFeeds.get(d) || 0,
        feeds: ntNightFeeds.get(d) || [],
        had_tank_up: ntTankUp.has(d),
        tank_up_time: ntTankUp.get(d) ?? null,
        day_feeds_count: ntDayFeedsCount.get(d) || 0,
        day_gaps_count: dayGaps,
        day_under_2h_pct: dayGaps > 0 ? round1((dayUnder2h / dayGaps) * 100) : null,
        day_max_gap_h: ntDayMaxGapH.has(d) ? round2(ntDayMaxGapH.get(d)!) : null,
      };
    });

  const nightTrainer: NightTrainerData = {
    night_start_hour: 22,
    night_end_hour: 8,
    est_weight_kg: estWeightKg,
    weight_gain_g_day: nightGainGDay,
    last_weight_date: latestWeight ? latestWeight.date : null,
    last_date: lastDate,
    nights: nightTrainerNights,
  };
  let recentGainGDay: number | null = null;
  let recentGainErrorGDay: number | null = null;
  let recentGainLabel = "Latest weigh-in trend";

  if (latestHvGain) {
    recentGainGDay = latestHvGain.g_per_day;
    recentGainErrorGDay = latestHvGain.error_g_per_day;
    recentGainLabel = `HV ${latestHvGain.from_date.slice(5)} → ${latestHvGain.to_date.slice(5)}`;
  } else if (clinicalIntervals.length) {
    const lc = clinicalIntervals[clinicalIntervals.length - 1];
    recentGainGDay = lc.g_per_day;
    recentGainErrorGDay = lc.error_g_per_day;
    recentGainLabel = `Clinical ${lc.from_date.slice(5)} → ${lc.to_date.slice(5)}`;
  } else if (allIntervals.length) {
    const la = allIntervals[allIntervals.length - 1];
    recentGainGDay = la.g_per_day;
    recentGainErrorGDay = la.error_g_per_day;
  }

  const kpis = {
    days_tracked: numDays,
    total_actions: actions.length,
    latest_weight_kg: latestWeight ? latestWeight.value : null,
    latest_weight_pct: latestWeight ? latestWeight.percentile : null,
    weight_gain_from_birth_kg:
      latestWeight && birthWeight ? round2(latestWeight.value - birthWeight.value) : null,
    recent_gain_g_day: recentGainGDay,
    recent_gain_error_g_day: recentGainErrorGDay,
    recent_gain_label: recentGainLabel,
    avg7_sleep_h: avg7SleepH,
    avg7_longest_stretch_h: avg7LongestH,
    longest_sleep_ever: longestSleepEver,
    avg7_feeds_day: avg7FeedsDay,
    avg7_diapers_day: avg7DiapersDay,
    vitd_adherence_pct: round1((vitdDays / numDays) * 100),
    vitd_days: vitdDays,
    vitd_streak: vitdStreak,
  };

  const insights: InsightItem[] = [];
  if (sleepWeekly.length >= 4) {
    const [dStart, dEnd] = daytimeRange.split("-");
    const earlyNightPct = round1((sleepWeekly[0].night_pct + sleepWeekly[1].night_pct) / 2);
    const recentNightPct = round1(
      (sleepWeekly[sleepWeekly.length - 2].night_pct + sleepWeekly[sleepWeekly.length - 1].night_pct) / 2
    );
    const earlyNightH = round1((sleepWeekly[0].avg_night_h + sleepWeekly[1].avg_night_h) / 2);
    const recentNightH = round1(
      (sleepWeekly[sleepWeekly.length - 2].avg_night_h + sleepWeekly[sleepWeekly.length - 1].avg_night_h) / 2
    );
    const earlyDayH = round1((sleepWeekly[0].avg_day_h + sleepWeekly[1].avg_day_h) / 2);
    const recentDayH = round1(
      (sleepWeekly[sleepWeekly.length - 2].avg_day_h + sleepWeekly[sleepWeekly.length - 1].avg_day_h) / 2
    );

    insights.push({
      title: "Circadian Maturation",
      badge: "Sleep Rhythm",
      text: `Night-window sleep (${dEnd}–${dStart}) rose from ${earlyNightPct}% (${earlyNightH}h) in Weeks 1–2 to ${recentNightPct}% (${recentNightH}h) in the latest 2 weeks, while daytime sleep shifted from ${earlyDayH}h to ${recentDayH}h.`,
    });
  }

  if (efficiencyComparison.before.sessions > 0 && efficiencyComparison.after.sessions > 0) {
    insights.push({
      title: "Feeding Efficiency Trend",
      badge: "Breastfeeding",
      text: `${efficiencyComparison.before_label} (${efficiencyComparison.before.days}d) averaged ${efficiencyComparison.before.avg_session_min} min/session (${efficiencyComparison.before.daily_min} min/day). ${efficiencyComparison.after_label} (${efficiencyComparison.after.days}d) averaged ${efficiencyComparison.after.avg_session_min} min/session (${efficiencyComparison.after.daily_min} min/day) across ${efficiencyComparison.after.sessions_per_day} feeds/day.`,
    });
  }

  if (
    bpSummary.recent7_right_share_pct !== null &&
    (Math.abs(bpSummary.recent7_right_share_pct - 50) >= 5 ||
      Math.abs(bpSummary.delta_7d_pts ?? 0) >= 2.5)
  ) {
    const sideLbl =
      bpSummary.dominant_side === "right"
        ? "Right"
        : bpSummary.dominant_side === "left"
        ? "Left"
        : "Side Balance";
    const trendLbl =
      bpSummary.trend === "worsening"
        ? "Worsening"
        : bpSummary.trend === "improving"
        ? "Improving"
        : bpSummary.trend === "stable"
        ? "Stable"
        : "Tracking";
    const isLeftDom = bpSummary.dominant_side === "left";
    const domShare = isLeftDom
      ? round1(100 - bpSummary.recent7_right_share_pct)
      : bpSummary.recent7_right_share_pct;
    const domDelta =
      bpSummary.delta_7d_pts !== null
        ? isLeftDom
          ? round1(-bpSummary.delta_7d_pts)
          : bpSummary.delta_7d_pts
        : null;
    const deltaPart =
      domDelta !== null
        ? ` (${domDelta > 0 ? "+" : ""}${domDelta} pts vs prior 7d)`
        : "";
    const latchPart =
      bpSummary.avg_left_latch_min !== null && bpSummary.avg_right_latch_min !== null
        ? ` Avg latch: ${bpSummary.avg_left_latch_min}m L vs ${bpSummary.avg_right_latch_min}m R.`
        : "";
    const sideWord = isLeftDom ? "left" : "right";
    const onlyPct = isLeftDom ? bpSummary.left_only_pct : bpSummary.right_only_pct;
    insights.push({
      title: "Breast Preference",
      badge: `${sideLbl} · ${trendLbl}`,
      text: `Last 7 full days averaged ${domShare}% ${sideWord}-side nursing${deltaPart}. ${onlyPct}% of tracked feeds were ${sideWord}-only.${latchPart}`,
    });
  }

  if (longestSleepEver.dur_min > 0) {
    insights.push({
      title: "Longest Sleep Stretch",
      badge: "Milestone",
      text: `Record unbroken sleep of ${round1(longestSleepEver.dur_min / 60)}h (${longestSleepEver.start_iso} → ${longestSleepEver.end_iso}).`,
    });
  }

  if (latestWeight && latestHvGain) {
    insights.push({
      title: "Health Visitor Weight Gain",
      badge: "Calibrated ±20g",
      text: `Between Health Visitor checks (${latestHvGain.from_date} → ${latestHvGain.to_date}), ${babyName} gained +${latestHvGain.delta_g}g over ${latestHvGain.days}d: ${latestHvGain.g_per_day} ± ${latestHvGain.error_g_per_day} g/day (${latestHvGain.g_per_week} g/wk), reaching ${latestWeight.value} kg (WHO p${latestWeight.percentile}).`,
    });
  } else if (latestWeight && recentGainGDay !== null) {
    insights.push({
      title: "Steady Growth Velocity",
      badge: "WHO Percentile",
      text: `Latest weight ${latestWeight.value} kg (${latestWeight.percentile} WHO percentile for boys) with a recent gain rate of ${recentGainGDay} g/day.`,
    });
  }

  const ageDaysTotal = diffCalendarDays(birthDate, lastDate);
  const exerciseBreakdown = [...exerciseByGroup.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([group, count]) => ({ group, count }));

  const exerciseWeeklyArr = Array.from({ length: numWeeks }, (_, w) => ({
    week: w + 1,
    label: `W${w + 1}`,
    counts: Object.fromEntries(exerciseWeekly.get(w)?.entries() || []),
  }));

  return {
    meta: {
      baby_name: babyName,
      gender,
      birthday: birthDate,
      age_days: ageDaysTotal,
      age_weeks: round1(ageDaysTotal / 7),
      first_date: firstDate,
      last_date: lastDate,
      daytime_range: daytimeRange,
      sleep_prediction_nap_count: configuredAppNapCount,
      timezone: tzName,
      db_file: dbFileName,
      generated_at: new Date().toISOString(),
      action_meta: ACTION_META,
    },
    kpis,
    insights,
    actogram,
    circadian: {
      all: buildCircadian("all"),
      early: buildCircadian("early"),
      recent: buildCircadian("recent"),
    },
    sleep: {
      daily: sleepDaily,
      weekly: sleepWeekly,
      nap_advisor: napAdvisor,
      night_trainer: nightTrainer,
    },
    feeding: {
      daily: feedingDaily,
      side_balance: sideBalance,
      breast_preference: {
        short_latch_threshold_min: SHORT_LATCH_THRESHOLD_MIN,
        last_date_is_partial: lastDateIsPartial,
        daily: breastPreferenceDaily,
        weekly: breastPreferenceWeekly,
        sessions: bpSessions,
        summary: bpSummary,
      },
      efficiency_comparison: efficiencyComparison,
      bf_sessions: bfSessionPoints,
      intervals_by_week: intervalsByWeek,
      day_night_daily: dayNightDaily,
      day_night_weekly: dayNightWeekly,
      bottle_attempts: bottleAttempts,
    },
    growth: {
      weight: weightPts,
      length: lengthPts,
      head: headPts,
      who_curves: {
        weight: whoCurvesSeries(maxAgeWeeks, WHO_BOYS_WEIGHT_KG),
        length: whoCurvesSeries(maxAgeWeeks, WHO_BOYS_LENGTH_CM),
        head: whoCurvesSeries(maxAgeWeeks, WHO_BOYS_HEAD_CM),
      },
      weight_assessment: weightAssessment,
    },
    milestones_and_health: {
      moments,
      vaccinations,
      doctor_visits: doctorVisits,
      temperatures,
      symptoms,
      paracetamol: paracetamolEvents,
    },
    activities_and_diapers: {
      diapers_daily: diapersDaily,
      walks_daily: walksDaily,
      tummy_daily: tummyDaily,
      exercise_breakdown: exerciseBreakdown,
      exercise_weekly: exerciseWeeklyArr,
      vitamin_d_calendar: vitdCalendar,
      caregivers,
    },
  };
}
