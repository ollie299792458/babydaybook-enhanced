import type { GrowthMetricKey } from "./types";
import {
  WHO_BOYS_HEAD_CM,
  WHO_BOYS_LENGTH_CM,
  WHO_BOYS_WEIGHT_KG,
  type WhoTable,
} from "./who";

export type GrowthStandardId =
  | "uk-who-infant"
  | "uk-who-newborn"
  | "who-infant"
  | "who-newborn"
  | "cdc-infant";

export type CentileDisplayMode = "standard+deciles" | "standard" | "deciles";

export interface StandardMeta {
  id: GrowthStandardId;
  shortLabel: string;
  title: string;
  description: string;
  isNewbornView: boolean;
  hasBirthGap: boolean;
}

export interface StandardCurveLine {
  pct: number;
  label: string;
  kind: "median" | "standard" | "decile" | "bound";
  points: Array<{ week: number; value: number }>;
}

export interface StandardCurvesResult {
  meta: StandardMeta;
  xMaxWeeks: number;
  birthRefPoints: Array<{ pct: number; label: string; value: number }>;
  outerBand: { lowPct: number; highPct: number; points: Array<{ week: number; low: number; high: number }> };
  innerBand: { lowPct: number; highPct: number; points: Array<{ week: number; low: number; high: number }> };
  lines: StandardCurveLine[];
}

export const GROWTH_STANDARDS: Record<GrowthStandardId, StandardMeta> = {
  "uk-who-infant": {
    id: "uk-who-infant",
    shortLabel: "UK-WHO",
    title: "UK-WHO Infant (0–6m · RCPCH Red Book)",
    description:
      "UK90 birth reference at W0, deliberate 0–2w postnatal weight-loss gap, and WHO 2006 centiles (0.4th, 2nd, 9th, 25th, 50th, 75th, 91st, 98th, 99.6th) from W2+.",
    isNewbornView: false,
    hasBirthGap: true,
  },
  "uk-who-newborn": {
    id: "uk-who-newborn",
    shortLabel: "UK-WHO Newborn",
    title: "UK-WHO Newborn (0–4w · Postnatal Loss & Regain)",
    description:
      "Zoomed newborn view (Days 0–31) with UK90 birth centiles, -7% to -10% physiological loss band over Days 0–14, and UK-WHO centiles from Day 14.",
    isNewbornView: true,
    hasBirthGap: true,
  },
  "who-infant": {
    id: "who-infant",
    shortLabel: "WHO 2006",
    title: "WHO 2006 Infant (0–6m · Global)",
    description:
      "WHO Child Growth Standards from birth with standard 3rd, 15th, 50th, 85th, 97th centiles.",
    isNewbornView: false,
    hasBirthGap: false,
  },
  "who-newborn": {
    id: "who-newborn",
    shortLabel: "WHO Newborn",
    title: "WHO 2006 Newborn (0–4w · Early Infancy)",
    description:
      "Zoomed newborn view (Days 0–31) on WHO 2006 curves with -7% to -10% physiological weight-loss reference band.",
    isNewbornView: true,
    hasBirthGap: false,
  },
  "cdc-infant": {
    id: "cdc-infant",
    shortLabel: "CDC 2000",
    title: "CDC 2000 Infant (0–6m · US)",
    description:
      "US CDC 2000 LMS reference (wtageinf / lenageinf / hcageinf) with 3rd, 5th, 10th, 25th, 50th, 75th, 90th, 95th, 97th centiles.",
    isNewbornView: false,
    hasBirthGap: false,
  },
};

// British 1990 (UK90) 40-week term birth LMS approximations for boys
interface LmsEntry {
  ageWeeks: number;
  L: number;
  M: number;
  S: number;
}

const UK90_BIRTH_BOYS: Record<GrowthMetricKey, { L: number; M: number; S: number }> = {
  // UK90 term 40w boys: median ~3.50 kg, length ~50.5 cm, head ~35.0 cm
  weight: { L: 0.72, M: 3.5, S: 0.128 },
  length: { L: 1.0, M: 50.5, S: 0.04 },
  head: { L: 1.0, M: 35.0, S: 0.036 },
};

// CDC 2000 Boys 0–6.5 months LMS (1 month = 4.34524 weeks)
const DAYS_PER_MONTH = 30.4375;
const mToW = (months: number): number => (months * DAYS_PER_MONTH) / 7;

const CDC_BOYS_WEIGHT_LMS: LmsEntry[] = [
  { ageWeeks: mToW(0), L: 1.815151, M: 3.530203, S: 0.152385 },
  { ageWeeks: mToW(0.5), L: 1.555896, M: 4.003106, S: 0.145778 },
  { ageWeeks: mToW(1.5), L: 1.088862, M: 4.879525, S: 0.136588 },
  { ageWeeks: mToW(2.5), L: 0.693152, M: 5.672889, S: 0.129963 },
  { ageWeeks: mToW(3.5), L: 0.438981, M: 6.391392, S: 0.124705 },
  { ageWeeks: mToW(4.5), L: 0.211883, M: 7.041836, S: 0.120714 },
  { ageWeeks: mToW(5.5), L: 0.074136, M: 7.630425, S: 0.118039 },
  { ageWeeks: mToW(6.5), L: -0.01, M: 8.162951, S: 0.116235 },
];

// CDC 2000 Boys Length & Head (derived directly from published p3, p50, p97 values)
const CDC_BOYS_LENGTH_LMS: LmsEntry[] = [
  { ageWeeks: mToW(0), L: 1, M: 49.9, S: 0.0405 },
  { ageWeeks: mToW(1), L: 1, M: 54.7, S: 0.0379 },
  { ageWeeks: mToW(2), L: 1, M: 58.4, S: 0.0364 },
  { ageWeeks: mToW(3), L: 1, M: 61.4, S: 0.0355 },
  { ageWeeks: mToW(4), L: 1, M: 63.9, S: 0.0345 },
  { ageWeeks: mToW(5), L: 1, M: 65.9, S: 0.0339 },
  { ageWeeks: mToW(6), L: 1, M: 67.6, S: 0.0338 },
];

const CDC_BOYS_HEAD_LMS: LmsEntry[] = [
  { ageWeeks: mToW(0), L: 1, M: 34.5, S: 0.037 },
  { ageWeeks: mToW(1), L: 1, M: 37.3, S: 0.0314 },
  { ageWeeks: mToW(2), L: 1, M: 39.1, S: 0.0299 },
  { ageWeeks: mToW(3), L: 1, M: 40.5, S: 0.0289 },
  { ageWeeks: mToW(4), L: 1, M: 41.6, S: 0.0287 },
  { ageWeeks: mToW(5), L: 1, M: 42.6, S: 0.028 },
  { ageWeeks: mToW(6), L: 1, M: 43.3, S: 0.0282 },
];

const WHO_Z_BREAKS = [-1.88079, -1.03643, 0, 1.03643, 1.88079] as const;

function erf(x: number): number {
  const sign = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

export function normCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

// Peter John Acklam inverse normal CDF approximation (error < 1.15e-9)
export function invNormCdf(p: number): number {
  const clamped = Math.min(0.9999, Math.max(0.0001, p));
  const a = [
    -3.969683028665376e1,
    2.209460984245205e2,
    -2.759285104469687e2,
    1.38357751867269e2,
    -3.066479806614716e1,
    2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1,
    1.615858368580409e2,
    -1.556989798598866e2,
    6.680131188771972e1,
    -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3,
    -3.223964580411365e-1,
    -2.400758277161838,
    -2.549732539343734,
    4.374664141464968,
    2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3,
    3.224671290700398e-1,
    2.445134137142996,
    3.754408661907416,
  ];
  const plow = 0.02425;
  const phigh = 1 - plow;

  if (clamped < plow) {
    const q = Math.sqrt(-2 * Math.log(clamped));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (clamped > phigh) {
    const q = Math.sqrt(-2 * Math.log(1 - clamped));
    return -(
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  const q = clamped - 0.5;
  const r = q * q;
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  );
}

function zFromLms(x: number, L: number, M: number, S: number): number {
  if (x <= 0 || M <= 0 || S <= 0) return 0;
  if (Math.abs(L) < 1e-5) {
    return Math.log(x / M) / S;
  }
  return (Math.pow(x / M, L) - 1) / (L * S);
}

function xFromLms(z: number, L: number, M: number, S: number): number {
  if (Math.abs(L) < 1e-5) {
    return M * Math.exp(S * z);
  }
  const inner = 1 + L * S * z;
  return M * Math.pow(Math.max(0.05, inner), 1 / L);
}

function getWhoTable(metric: GrowthMetricKey): WhoTable {
  if (metric === "weight") return WHO_BOYS_WEIGHT_KG;
  if (metric === "length") return WHO_BOYS_LENGTH_CM;
  return WHO_BOYS_HEAD_CM;
}

function getCdcTable(metric: GrowthMetricKey): LmsEntry[] {
  if (metric === "weight") return CDC_BOYS_WEIGHT_LMS;
  if (metric === "length") return CDC_BOYS_LENGTH_LMS;
  return CDC_BOYS_HEAD_LMS;
}

function interpWhoRow(table: WhoTable, ageWeeks: number): readonly [number, number, number, number, number] {
  const keys = Object.keys(table).map(Number).sort((a, b) => a - b);
  if (ageWeeks <= keys[0]) return table[keys[0]];
  if (ageWeeks >= keys[keys.length - 1]) return table[keys[keys.length - 1]];
  for (let i = 0; i < keys.length - 1; i++) {
    const w0 = keys[i];
    const w1 = keys[i + 1];
    if (ageWeeks >= w0 && ageWeeks <= w1) {
      const t = (ageWeeks - w0) / (w1 - w0);
      const r0 = table[w0];
      const r1 = table[w1];
      return [
        r0[0] + t * (r1[0] - r0[0]),
        r0[1] + t * (r1[1] - r0[1]),
        r0[2] + t * (r1[2] - r0[2]),
        r0[3] + t * (r1[3] - r0[3]),
        r0[4] + t * (r1[4] - r0[4]),
      ];
    }
  }
  return table[keys[keys.length - 1]];
}

function whoValueAtAgePct(table: WhoTable, ageWeeks: number, pct: number): number {
  const row = interpWhoRow(table, ageWeeks);
  const z = invNormCdf(pct / 100);
  if (z <= WHO_Z_BREAKS[0]) {
    const slope = (row[1] - row[0]) / (WHO_Z_BREAKS[1] - WHO_Z_BREAKS[0]);
    return row[0] + (z - WHO_Z_BREAKS[0]) * slope;
  }
  if (z >= WHO_Z_BREAKS[4]) {
    const slope = (row[4] - row[3]) / (WHO_Z_BREAKS[4] - WHO_Z_BREAKS[3]);
    return row[4] + (z - WHO_Z_BREAKS[4]) * slope;
  }
  for (let i = 0; i < 4; i++) {
    if (z >= WHO_Z_BREAKS[i] && z <= WHO_Z_BREAKS[i + 1]) {
      const frac = (z - WHO_Z_BREAKS[i]) / (WHO_Z_BREAKS[i + 1] - WHO_Z_BREAKS[i]);
      return row[i] + frac * (row[i + 1] - row[i]);
    }
  }
  return row[2];
}

function interpCdcLms(entries: LmsEntry[], ageWeeks: number): LmsEntry {
  if (ageWeeks <= entries[0].ageWeeks) return entries[0];
  if (ageWeeks >= entries[entries.length - 1].ageWeeks) return entries[entries.length - 1];
  for (let i = 0; i < entries.length - 1; i++) {
    const a = entries[i];
    const b = entries[i + 1];
    if (ageWeeks >= a.ageWeeks && ageWeeks <= b.ageWeeks) {
      const t = (ageWeeks - a.ageWeeks) / (b.ageWeeks - a.ageWeeks);
      return {
        ageWeeks,
        L: a.L + t * (b.L - a.L),
        M: a.M + t * (b.M - a.M),
        S: a.S + t * (b.S - a.S),
      };
    }
  }
  return entries[entries.length - 1];
}

export function estimatePercentileForStandard(
  value: number,
  ageWeeks: number,
  metric: GrowthMetricKey,
  standardId: GrowthStandardId
): number {
  let z = 0;

  if (standardId === "cdc-infant") {
    const lms = interpCdcLms(getCdcTable(metric), ageWeeks);
    z = zFromLms(value, lms.L, lms.M, lms.S);
  } else if (
    (standardId === "uk-who-infant" || standardId === "uk-who-newborn") &&
    ageWeeks < 0.7
  ) {
    // At birth (W0), UK-WHO uses British 1990 (UK90) term birth reference
    const b = UK90_BIRTH_BOYS[metric];
    z = zFromLms(value, b.L, b.M, b.S);
  } else {
    const table = getWhoTable(metric);
    const row = interpWhoRow(table, ageWeeks);
    if (value <= row[0]) {
      const slope = (WHO_Z_BREAKS[1] - WHO_Z_BREAKS[0]) / Math.max(row[1] - row[0], 1e-6);
      z = WHO_Z_BREAKS[0] + (value - row[0]) * slope;
    } else if (value >= row[4]) {
      const slope = (WHO_Z_BREAKS[4] - WHO_Z_BREAKS[3]) / Math.max(row[4] - row[3], 1e-6);
      z = WHO_Z_BREAKS[4] + (value - row[4]) * slope;
    } else {
      for (let i = 0; i < 4; i++) {
        if (value >= row[i] && value <= row[i + 1]) {
          const span = Math.max(row[i + 1] - row[i], 1e-6);
          const frac = (value - row[i]) / span;
          z = WHO_Z_BREAKS[i] + frac * (WHO_Z_BREAKS[i + 1] - WHO_Z_BREAKS[i]);
          break;
        }
      }
    }
  }

  const pct = normCdf(z) * 100;
  return Math.round(Math.min(99.8, Math.max(0.2, pct)) * 10) / 10;
}

function formatCentileLabel(pct: number): string {
  if (pct === 0.4) return "0.4th";
  if (pct === 99.6) return "99.6th";
  const rounded = Math.round(pct);
  const mod100 = rounded % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${rounded}th`;
  const mod10 = rounded % 10;
  if (mod10 === 1) return `${rounded}st`;
  if (mod10 === 2) return `${rounded}nd`;
  if (mod10 === 3) return `${rounded}rd`;
  return `${rounded}th`;
}

export function buildStandardCurves(
  maxAgeWeeks: number,
  metric: GrowthMetricKey,
  standardId: GrowthStandardId,
  mode: CentileDisplayMode
): StandardCurvesResult {
  const meta = GROWTH_STANDARDS[standardId];
  const xMaxWeeks = meta.isNewbornView ? 4.5 : Math.max(13, Math.ceil(maxAgeWeeks) + 1);
  const curveStartW = meta.hasBirthGap ? 2 : 0;

  // Build smooth age grid
  const sampleWeeks: number[] = [];
  if (meta.isNewbornView) {
    for (let w = curveStartW; w <= xMaxWeeks + 0.01; w += 0.25) {
      sampleWeeks.push(Math.round(w * 100) / 100);
    }
  } else {
    for (let w = curveStartW; w <= xMaxWeeks; w += 0.5) {
      if (w <= 13 || Number.isInteger(w)) sampleWeeks.push(w);
    }
    if (sampleWeeks[sampleWeeks.length - 1] < xMaxWeeks) {
      sampleWeeks.push(xMaxWeeks);
    }
  }

  const valueAt = (week: number, pct: number): number => {
    if (standardId === "cdc-infant") {
      const lms = interpCdcLms(getCdcTable(metric), week);
      return Math.round(xFromLms(invNormCdf(pct / 100), lms.L, lms.M, lms.S) * 1000) / 1000;
    }
    return Math.round(whoValueAtAgePct(getWhoTable(metric), week, pct) * 1000) / 1000;
  };

  // Official standard centiles per chart family
  const officialCentiles =
    standardId === "uk-who-infant" || standardId === "uk-who-newborn"
      ? [0.4, 2, 9, 25, 50, 75, 91, 98, 99.6]
      : standardId === "cdc-infant"
      ? [3, 5, 10, 25, 50, 75, 90, 95, 97]
      : [3, 15, 50, 85, 97];

  const deciles = [10, 20, 30, 40, 50, 60, 70, 80, 90];

  const pctSet = new Map<number, "median" | "standard" | "decile" | "bound">();
  if (mode === "standard" || mode === "standard+deciles") {
    for (const p of officialCentiles) {
      if (p === 50) pctSet.set(p, "median");
      else if (p === 0.4 || p === 99.6 || p === 3 || p === 97) pctSet.set(p, "bound");
      else pctSet.set(p, "standard");
    }
  }
  if (mode === "deciles" || mode === "standard+deciles") {
    for (const p of deciles) {
      if (!pctSet.has(p)) pctSet.set(p, p === 50 ? "median" : "decile");
    }
  }

  const sortedPcts = [...pctSet.keys()].sort((a, b) => a - b);
  const lines: StandardCurveLine[] = sortedPcts.map((pct) => ({
    pct,
    label: formatCentileLabel(pct),
    kind: pctSet.get(pct)!,
    points: sampleWeeks.map((w) => ({ week: w, value: valueAt(w, pct) })),
  }));

  const [outerLow, outerHigh] =
    standardId === "uk-who-infant" || standardId === "uk-who-newborn" ? [2, 98] : [3, 97];
  const [innerLow, innerHigh] =
    standardId === "uk-who-infant" || standardId === "uk-who-newborn"
      ? [25, 75]
      : standardId === "cdc-infant"
      ? [25, 75]
      : [15, 85];

  const outerBand = {
    lowPct: outerLow,
    highPct: outerHigh,
    points: sampleWeeks.map((w) => ({
      week: w,
      low: valueAt(w, outerLow),
      high: valueAt(w, outerHigh),
    })),
  };

  const innerBand = {
    lowPct: innerLow,
    highPct: innerHigh,
    points: sampleWeeks.map((w) => ({
      week: w,
      low: valueAt(w, innerLow),
      high: valueAt(w, innerHigh),
    })),
  };

  // UK90 Birth centile reference dots at W0
  const birthRefPoints: Array<{ pct: number; label: string; value: number }> = [];
  if (meta.hasBirthGap) {
    const bLms = UK90_BIRTH_BOYS[metric];
    for (const pct of [0.4, 2, 9, 25, 50, 75, 91, 98, 99.6]) {
      birthRefPoints.push({
        pct,
        label: formatCentileLabel(pct),
        value: Math.round(xFromLms(invNormCdf(pct / 100), bLms.L, bLms.M, bLms.S) * 1000) / 1000,
      });
    }
  }

  return {
    meta,
    xMaxWeeks,
    birthRefPoints,
    outerBand,
    innerBand,
    lines,
  };
}
