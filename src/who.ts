import type { WhoCurvePoint } from "./types";

export type WhoRow = readonly [number, number, number, number, number];
export type WhoTable = Record<number, WhoRow>;

// WHO Child Growth Standards (Boys, 0–26 weeks) — week: [p3, p15, p50, p85, p97]
export const WHO_BOYS_WEIGHT_KG: WhoTable = {
  0: [2.5, 2.9, 3.3, 3.8, 4.3],
  1: [2.7, 3.1, 3.5, 4.0, 4.5],
  2: [2.9, 3.3, 3.8, 4.3, 4.9],
  3: [3.1, 3.6, 4.1, 4.6, 5.2],
  4: [3.4, 3.8, 4.4, 4.9, 5.6],
  5: [3.6, 4.1, 4.7, 5.3, 5.9],
  6: [3.8, 4.3, 4.9, 5.6, 6.2],
  7: [4.0, 4.6, 5.2, 5.8, 6.5],
  8: [4.2, 4.8, 5.4, 6.1, 6.8],
  9: [4.4, 5.0, 5.6, 6.3, 7.1],
  10: [4.6, 5.2, 5.8, 6.6, 7.3],
  11: [4.7, 5.3, 6.0, 6.8, 7.5],
  12: [4.9, 5.5, 6.2, 7.0, 7.8],
  13: [5.0, 5.7, 6.4, 7.2, 8.0],
  17: [5.6, 6.2, 7.0, 7.8, 8.7],
  21: [6.0, 6.7, 7.5, 8.4, 9.3],
  26: [6.4, 7.1, 7.9, 8.8, 9.8],
};

export const WHO_BOYS_LENGTH_CM: WhoTable = {
  0: [46.3, 47.9, 49.9, 51.8, 53.4],
  1: [47.4, 49.0, 50.9, 52.8, 54.4],
  2: [48.5, 50.1, 52.1, 54.0, 55.6],
  3: [49.5, 51.2, 53.2, 55.1, 56.8],
  4: [50.5, 52.2, 54.2, 56.2, 57.9],
  5: [51.4, 53.1, 55.2, 57.2, 58.9],
  6: [52.3, 54.0, 56.1, 58.1, 59.9],
  7: [53.1, 54.8, 56.9, 59.0, 60.8],
  8: [53.8, 55.6, 57.7, 59.8, 61.6],
  9: [54.5, 56.3, 58.4, 60.5, 62.4],
  10: [55.2, 57.0, 59.1, 61.2, 63.1],
  11: [55.8, 57.6, 59.8, 61.9, 63.8],
  12: [56.4, 58.2, 60.4, 62.5, 64.5],
  13: [57.0, 58.8, 61.0, 63.2, 65.1],
  17: [59.7, 61.5, 63.9, 66.2, 68.0],
  21: [61.7, 63.6, 65.9, 68.2, 70.1],
  26: [63.3, 65.2, 67.6, 70.0, 71.9],
};

export const WHO_BOYS_HEAD_CM: WhoTable = {
  0: [32.1, 33.1, 34.5, 35.8, 36.9],
  1: [32.8, 33.9, 35.2, 36.4, 37.5],
  2: [33.6, 34.7, 35.9, 37.2, 38.2],
  3: [34.3, 35.4, 36.6, 37.9, 38.9],
  4: [35.0, 36.0, 37.3, 38.5, 39.6],
  5: [35.6, 36.6, 37.9, 39.1, 40.2],
  6: [36.1, 37.1, 38.4, 39.6, 40.7],
  7: [36.6, 37.6, 38.9, 40.1, 41.2],
  8: [37.0, 38.0, 39.3, 40.5, 41.6],
  9: [37.4, 38.4, 39.7, 40.9, 42.0],
  10: [37.7, 38.8, 40.1, 41.3, 42.4],
  11: [38.1, 39.1, 40.4, 41.6, 42.7],
  12: [38.4, 39.4, 40.7, 42.0, 43.1],
  13: [38.7, 39.7, 41.0, 42.3, 43.4],
  17: [39.7, 40.7, 42.0, 43.4, 44.5],
  21: [40.5, 41.5, 42.8, 44.2, 45.4],
  26: [41.0, 42.0, 43.3, 44.6, 45.8],
};

const WHO_Z_SCORES = [-1.88079, -1.03643, 0.0, 1.03643, 1.88079] as const;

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

function normCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

function interpWhoRow(table: WhoTable, ageWeeks: number): WhoRow {
  const keys = Object.keys(table)
    .map(Number)
    .sort((a, b) => a - b);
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

export function estimateWhoPercentile(
  value: number,
  ageWeeks: number,
  table: WhoTable
): number {
  const row = interpWhoRow(table, ageWeeks);
  let z = 0;
  if (value <= row[0]) {
    const slope = (WHO_Z_SCORES[1] - WHO_Z_SCORES[0]) / Math.max(row[1] - row[0], 1e-6);
    z = WHO_Z_SCORES[0] + (value - row[0]) * slope;
  } else if (value >= row[4]) {
    const slope = (WHO_Z_SCORES[4] - WHO_Z_SCORES[3]) / Math.max(row[4] - row[3], 1e-6);
    z = WHO_Z_SCORES[4] + (value - row[4]) * slope;
  } else {
    for (let i = 0; i < 4; i++) {
      if (value >= row[i] && value <= row[i + 1]) {
        const span = Math.max(row[i + 1] - row[i], 1e-6);
        const frac = (value - row[i]) / span;
        z = WHO_Z_SCORES[i] + frac * (WHO_Z_SCORES[i + 1] - WHO_Z_SCORES[i]);
        break;
      }
    }
  }
  const pct = normCdf(z) * 100;
  return Math.round(Math.min(99.5, Math.max(0.5, pct)) * 10) / 10;
}

function valueAtZ(row: WhoRow, z: number): number {
  if (z <= WHO_Z_SCORES[0]) {
    const slope = (row[1] - row[0]) / (WHO_Z_SCORES[1] - WHO_Z_SCORES[0]);
    return row[0] + (z - WHO_Z_SCORES[0]) * slope;
  }
  if (z >= WHO_Z_SCORES[4]) {
    const slope = (row[4] - row[3]) / (WHO_Z_SCORES[4] - WHO_Z_SCORES[3]);
    return row[4] + (z - WHO_Z_SCORES[4]) * slope;
  }
  for (let i = 0; i < 4; i++) {
    if (z >= WHO_Z_SCORES[i] && z <= WHO_Z_SCORES[i + 1]) {
      const frac = (z - WHO_Z_SCORES[i]) / (WHO_Z_SCORES[i + 1] - WHO_Z_SCORES[i]);
      return row[i] + frac * (row[i + 1] - row[i]);
    }
  }
  return row[2];
}

export function whoCurvesSeries(maxWeeks: number, table: WhoTable): WhoCurvePoint[] {
  const limit = Math.max(13, Math.ceil(maxWeeks) + 1);
  const keys = Object.keys(table)
    .map(Number)
    .sort((a, b) => a - b);
  const rows: WhoCurvePoint[] = [];
  for (const w of keys) {
    if (w <= limit || (rows.length > 0 && rows[rows.length - 1].week < limit)) {
      const row = table[w];
      const [p3, p15, p50, p85, p97] = row;
      rows.push({
        week: w,
        day: w * 7,
        p3,
        p10: Math.round(valueAtZ(row, -1.28155) * 1000) / 1000,
        p15,
        p20: Math.round(valueAtZ(row, -0.84162) * 1000) / 1000,
        p30: Math.round(valueAtZ(row, -0.52440) * 1000) / 1000,
        p40: Math.round(valueAtZ(row, -0.25335) * 1000) / 1000,
        p50,
        p60: Math.round(valueAtZ(row, 0.25335) * 1000) / 1000,
        p70: Math.round(valueAtZ(row, 0.52440) * 1000) / 1000,
        p80: Math.round(valueAtZ(row, 0.84162) * 1000) / 1000,
        p85,
        p90: Math.round(valueAtZ(row, 1.28155) * 1000) / 1000,
        p97,
      });
    }
  }
  return rows;
}
