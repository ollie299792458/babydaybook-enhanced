import {
  buildStandardCurves,
  estimatePercentileForStandard,
  type CentileDisplayMode,
  type GrowthStandardId,
} from "./growthStandards";
import type {
  ActogramDay,
  BottleAttempt,
  BreastPreferenceDaily,
  BreastPreferenceWeekly,
  ConsolidatedNapDay,
  FeedIntervalWeek,
  GrowthMetricKey,
  GrowthPoint,
  NapCountBucket,
  NightTrainerNight,
  NightTrainerSummary,
  SleepDaily,
  WeightGainInterval,
} from "./types";

export type WeightSourceFilter = "all" | "hv" | "clinical";

export const ACTOGRAM_LAYER_DEFS = [
  { key: "sleeping", label: "Sleep", color: "#5B8E3A" },
  { key: "breastfeeding", label: "Breastfeeding", color: "#D9467A" },
  { key: "bottle", label: "Bottle", color: "#1E88E5" },
  { key: "diaper_change", label: "Diaper", color: "#26A69A" },
  { key: "walking_outside", label: "Walk", color: "#458B88" },
  { key: "tummy_time", label: "Tummy Time", color: "#E6A100" },
  { key: "bath", label: "Bath", color: "#2962FF" },
  { key: "medicine", label: "Medicine", color: "#E53935" },
] as const;

type HoverFn = (mx: number, my: number) => string | null;
const hoverRegistries = new WeakMap<HTMLCanvasElement, HoverFn>();
let tooltipNode: HTMLElement | null = null;

export function setTooltipElement(el: HTMLElement): void {
  tooltipNode = el;
}

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function escapeHtml(str: unknown): string {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function formatHours(h: number): string {
  const hrs = Math.floor(h);
  const mins = Math.round((h - hrs) * 60);
  return `${hrs}h ${String(mins).padStart(2, "0")}m`;
}

export function formatClock(h: number): string {
  const totalMin = Math.round(h * 60) % 1440;
  const hh = Math.floor(totalMin / 60);
  const mm = totalMin % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function showTooltip(clientX: number, clientY: number, html: string): void {
  if (!tooltipNode) return;
  tooltipNode.innerHTML = html;
  tooltipNode.hidden = false;
  const pad = 14;
  const rect = tooltipNode.getBoundingClientRect();
  let left = clientX + pad;
  let top = clientY + pad;
  if (left + rect.width > window.innerWidth - 10) {
    left = Math.max(10, clientX - rect.width - pad);
  }
  if (top + rect.height > window.innerHeight - 10) {
    top = Math.max(10, clientY - rect.height - pad);
  }
  tooltipNode.style.left = `${left}px`;
  tooltipNode.style.top = `${top}px`;
}

function hideTooltip(): void {
  if (tooltipNode) tooltipNode.hidden = true;
}

function getCanvas(id: string): HTMLCanvasElement {
  const el = document.getElementById(id);
  if (!(el instanceof HTMLCanvasElement)) {
    throw new Error(`Canvas element #${id} not found`);
  }
  return el;
}

function setupCanvas(canvas: HTMLCanvasElement): {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
} {
  const parent = canvas.parentElement;
  const rect = parent ? parent.getBoundingClientRect() : canvas.getBoundingClientRect();
  const w = Math.max(300, Math.floor(rect.width));
  const h = Math.max(200, Math.floor(rect.height));
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function attachHover(canvas: HTMLCanvasElement, onHover: HoverFn): void {
  hoverRegistries.set(canvas, onHover);
  if (canvas.dataset.hoverBound) return;
  canvas.dataset.hoverBound = "1";
  canvas.addEventListener("mousemove", (ev) => {
    const fn = hoverRegistries.get(canvas);
    if (!fn) return;
    const rect = canvas.getBoundingClientRect();
    const html = fn(ev.clientX - rect.left, ev.clientY - rect.top);
    if (html) showTooltip(ev.clientX, ev.clientY, html);
    else hideTooltip();
  });
  canvas.addEventListener("mouseleave", hideTooltip);
}

function parseDaytimeHours(rangeStr: string): [number, number] {
  const parts = (rangeStr || "08:00-21:30").split("-");
  const toH = (s: string) => {
    const [hh, mm] = s.split(":").map(Number);
    return hh + (mm || 0) / 60;
  };
  return [toH(parts[0]), toH(parts[1])];
}

export function renderActogram(
  canvasId: string,
  rows: ActogramDay[],
  daytimeRange: string,
  activeLayers: Set<string>,
  showMilestones: boolean
): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);
  if (!rows.length) return;

  const pad = { left: 78, right: showMilestones ? 140 : 20, top: 24, bottom: 28 };
  const plotW = Math.max(100, w - pad.left - pad.right);
  const plotH = Math.max(100, h - pad.top - pad.bottom);
  const rowH = plotH / rows.length;
  const [dayStartH, dayEndH] = parseDaytimeHours(daytimeRange);

  ctx.fillStyle = cssVar("--night-band");
  ctx.fillRect(pad.left, pad.top, (dayStartH / 24) * plotW, plotH);
  ctx.fillRect(pad.left + (dayEndH / 24) * plotW, pad.top, ((24 - dayEndH) / 24) * plotW, plotH);

  ctx.strokeStyle = cssVar("--grid-line");
  ctx.lineWidth = 1;
  ctx.font = "11px sans-serif";
  ctx.fillStyle = cssVar("--muted");
  ctx.textAlign = "center";
  for (let hr = 0; hr <= 24; hr += 2) {
    const x = pad.left + (hr / 24) * plotW;
    ctx.beginPath();
    ctx.moveTo(x, pad.top);
    ctx.lineTo(x, pad.top + plotH);
    ctx.stroke();
    ctx.fillText(`${String(hr).padStart(2, "0")}:00`, x, pad.top + plotH + 16);
  }

  const colorMap: Record<string, string> = {};
  for (const d of ACTOGRAM_LAYER_DEFS) colorMap[d.key] = d.color;
  const labelStep = rows.length > 45 ? 7 : rows.length > 20 ? 3 : 1;

  rows.forEach((row, idx) => {
    const y = pad.top + idx * rowH;

    if (row.week_num % 2 === 0) {
      ctx.fillStyle = "rgba(128,128,128,0.03)";
      ctx.fillRect(pad.left, y, plotW, rowH);
    }

    if (idx % labelStep === 0 || idx === rows.length - 1) {
      ctx.fillStyle = cssVar("--muted");
      ctx.textAlign = "right";
      ctx.font = "10.5px sans-serif";
      ctx.fillText(`D${row.day_num} · ${row.date.slice(5)}`, pad.left - 8, y + Math.min(rowH * 0.72, 11));
    }

    const barH = Math.max(2, rowH * 0.76);
    const barY = y + (rowH - barH) / 2;

    for (const ev of row.events) {
      if (!activeLayers.has(ev.type)) continue;
      ctx.fillStyle = colorMap[ev.type] || "#888";
      const x1 = pad.left + (ev.start_h / 24) * plotW;
      const x2 = pad.left + (ev.end_h / 24) * plotW;
      if (ev.type === "sleeping") {
        ctx.globalAlpha = 0.78;
        ctx.fillRect(x1, barY, Math.max(1.8, x2 - x1), barH);
      } else if (ev.type === "breastfeeding" || ev.type === "walking_outside" || ev.type === "tummy_time") {
        ctx.globalAlpha = 0.92;
        ctx.fillRect(x1, barY + barH * 0.15, Math.max(2.2, x2 - x1), Math.max(2, barH * 0.7));
      } else {
        ctx.globalAlpha = 0.95;
        const r = Math.min(3.5, Math.max(1.8, rowH * 0.34));
        ctx.beginPath();
        ctx.arc(x1, y + rowH / 2, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    if (showMilestones && row.milestones.length) {
      ctx.strokeStyle = "#d97706";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, y + rowH / 2);
      ctx.lineTo(pad.left + plotW, y + rowH / 2);
      ctx.stroke();

      ctx.fillStyle = "#d97706";
      ctx.textAlign = "left";
      ctx.font = "bold 10px sans-serif";
      const txt = `★ ${row.milestones[0]}`.slice(0, 22);
      ctx.fillText(txt, pad.left + plotW + 6, y + Math.min(rowH * 0.75, 11));
    }
  });

  attachHover(canvas, (mx, my) => {
    if (mx < pad.left || mx > pad.left + plotW || my < pad.top || my > pad.top + plotH) return null;
    const rowIdx = Math.min(rows.length - 1, Math.max(0, Math.floor((my - pad.top) / rowH)));
    const row = rows[rowIdx];
    const hour = ((mx - pad.left) / plotW) * 24;
    const near = row.events.filter(
      (ev) => activeLayers.has(ev.type) && hour >= ev.start_h - 0.35 && hour <= ev.end_h + 0.35
    );
    const lines = [`<strong>Day ${row.day_num} (${row.date}) · ${formatClock(hour)}</strong>`];
    if (row.milestones.length) {
      lines.push(`<div style="color:#fbbf24">★ ${escapeHtml(row.milestones.join(" | "))}</div>`);
    }
    if (!near.length) {
      lines.push(`<div style="opacity:.75">Awake / no active layer event</div>`);
    } else {
      for (const ev of near.slice(0, 6)) {
        const meta = ACTOGRAM_LAYER_DEFS.find((d) => d.key === ev.type);
        const dur = ev.dur_min > 0 ? ` (${Math.round(ev.dur_min)} min)` : ev.volume ? ` (${ev.volume} mL)` : "";
        const grp = ev.group ? ` [${ev.group}]` : "";
        lines.push(`<div>• ${escapeHtml(meta?.label || ev.type)}: ${formatClock(ev.start_h)}–${formatClock(ev.end_h)}${dur}${escapeHtml(grp)}</div>`);
      }
    }
    return lines.join("");
  });
}

export function renderDualLineChart<T>(
  canvasId: string,
  seriesA: T[],
  seriesB: T[],
  opts: {
    labelA: string;
    labelB: string;
    colorA: string;
    colorB: string;
    val: (p: T) => number;
    formatY: (v: number) => string;
    minMax?: number;
  }
): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);
  const pad = { left: 48, right: 18, top: 24, bottom: 32 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const maxVal = Math.max(opts.minMax || 1, ...seriesA.map(opts.val), ...seriesB.map(opts.val)) * 1.12;

  ctx.strokeStyle = cssVar("--grid-line");
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  for (let i = 0; i <= 4; i++) {
    const v = (maxVal / 4) * i;
    const y = pad.top + plotH - (v / maxVal) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(opts.formatY(v), pad.left - 6, y + 4);
  }

  ctx.textAlign = "center";
  for (let hr = 0; hr < 24; hr += 3) {
    const x = pad.left + (hr / 23) * plotW;
    ctx.fillText(`${String(hr).padStart(2, "0")}h`, x, pad.top + plotH + 18);
  }

  const drawSeries = (pts: T[], color: string, dashed: boolean) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    if (dashed) ctx.setLineDash([5, 4]);
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = pad.left + (idx / 23) * plotW;
      const y = pad.top + plotH - (opts.val(p) / maxVal) * plotH;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();
  };

  drawSeries(seriesA, opts.colorA, true);
  drawSeries(seriesB, opts.colorB, false);

  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  ctx.fillStyle = opts.colorA;
  ctx.fillText(`-- ${opts.labelA}`, pad.left + plotW - 125, pad.top - 8);
  ctx.fillStyle = opts.colorB;
  ctx.fillText(`— ${opts.labelB}`, pad.left + plotW, pad.top - 8);

  attachHover(canvas, (mx) => {
    if (mx < pad.left || mx > pad.left + plotW) return null;
    const hr = Math.min(23, Math.max(0, Math.round(((mx - pad.left) / plotW) * 23)));
    return `<strong>${String(hr).padStart(2, "0")}:00–${String(hr).padStart(2, "0")}:59</strong>
      <div>${escapeHtml(opts.labelA)}: ${opts.formatY(opts.val(seriesA[hr]))}</div>
      <div>${escapeHtml(opts.labelB)}: ${opts.formatY(opts.val(seriesB[hr]))}</div>`;
  });
}

export interface StackedSeriesDef {
  key: string;
  label: string;
  color: string;
}

export function renderStackedBarChart(
  canvasId: string,
  rows: Array<Record<string, unknown>>,
  seriesDefs: StackedSeriesDef[],
  opts: {
    lineKey?: string;
    lineColor?: string;
    rightLine?: { key: string; color: string };
    lineLabel?: string;
    milestoneDates?: Set<string>;
    showMilestones?: boolean;
    formatY?: (v: number) => string;
    formatTooltipVal?: (v: number) => string;
    formatLineVal?: (v: number) => string;
  } = {}
): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);
  if (!rows.length) return;

  const pad = { left: 48, right: opts.rightLine ? 44 : 18, top: 20, bottom: 32 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const numAt = (r: Record<string, unknown>, key: string): number => Number(r[key] ?? 0);
  const totals = rows.map((r) => seriesDefs.reduce((acc, s) => acc + numAt(r, s.key), 0));
  const lineVals = opts.lineKey ? rows.map((r) => numAt(r, opts.lineKey!)) : [];
  const maxY = Math.max(1, ...totals, ...(opts.rightLine ? [] : lineVals)) * 1.12;
  const maxRight = opts.rightLine
    ? Math.max(1, ...rows.map((r) => numAt(r, opts.rightLine!.key))) * 1.15
    : 1;

  ctx.strokeStyle = cssVar("--grid-line");
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  for (let i = 0; i <= 4; i++) {
    const v = (maxY / 4) * i;
    const y = pad.top + plotH - (v / maxY) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(opts.formatY ? opts.formatY(v) : v.toFixed(0), pad.left - 6, y + 4);
  }

  const slotW = plotW / rows.length;
  const barW = Math.max(2, slotW * 0.72);
  const labelEvery = Math.max(1, Math.ceil(rows.length / 8));

  rows.forEach((r, idx) => {
    const x = pad.left + idx * slotW + (slotW - barW) / 2;
    let curY = pad.top + plotH;
    for (const s of seriesDefs) {
      const val = numAt(r, s.key);
      if (val <= 0) continue;
      const segH = (val / maxY) * plotH;
      ctx.fillStyle = s.color;
      ctx.fillRect(x, curY - segH, barW, segH);
      curY -= segH;
    }

    const dStr = String(r.date ?? "");
    if (opts.showMilestones && opts.milestoneDates?.has(dStr)) {
      ctx.fillStyle = "#d97706";
      ctx.font = "11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("★", x + barW / 2, pad.top + 10);
    }

    if (idx % labelEvery === 0 || idx === rows.length - 1) {
      ctx.fillStyle = cssVar("--muted");
      ctx.font = "10.5px sans-serif";
      ctx.textAlign = "center";
      const lbl = String(r.label ?? r.date ?? "");
      ctx.fillText(lbl.slice(-5), x + barW / 2, pad.top + plotH + 17);
    }
  });

  const lineSpec = opts.rightLine || (opts.lineKey ? { key: opts.lineKey, color: opts.lineColor || "#d97706" } : null);
  if (lineSpec) {
    const denom = opts.rightLine ? maxRight : maxY;
    ctx.strokeStyle = lineSpec.color;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    rows.forEach((r, idx) => {
      const x = pad.left + idx * slotW + slotW / 2;
      const y = pad.top + plotH - (numAt(r, lineSpec.key) / denom) * plotH;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    if (opts.rightLine) {
      ctx.fillStyle = lineSpec.color;
      ctx.font = "11px sans-serif";
      ctx.textAlign = "left";
      for (let i = 0; i <= 4; i++) {
        const v = (maxRight / 4) * i;
        const y = pad.top + plotH - (v / maxRight) * plotH;
        ctx.fillText(v.toFixed(0), pad.left + plotW + 6, y + 4);
      }
    }
  }

  attachHover(canvas, (mx) => {
    if (mx < pad.left || mx > pad.left + plotW) return null;
    const idx = Math.min(rows.length - 1, Math.max(0, Math.floor((mx - pad.left) / slotW)));
    const r = rows[idx];
    const parts = [`<strong>${escapeHtml(r.date || r.label)}</strong>`];
    for (const s of seriesDefs) {
      const val = numAt(r, s.key);
      parts.push(`<div>• ${escapeHtml(s.label)}: ${opts.formatTooltipVal ? opts.formatTooltipVal(val) : val}</div>`);
    }
    if (lineSpec) {
      const lv = numAt(r, lineSpec.key);
      parts.push(`<div>• ${escapeHtml(opts.lineLabel || "Trend")}: ${opts.formatLineVal ? opts.formatLineVal(lv) : lv}</div>`);
    }
    return parts.join("");
  });
}

export function renderLongestStretchChart(canvasId: string, rows: SleepDaily[]): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);
  if (!rows.length) return;

  const pad = { left: 44, right: 16, top: 20, bottom: 32 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const maxH = Math.max(4, ...rows.map((r) => r.longest_stretch_min / 60)) * 1.15;

  ctx.strokeStyle = cssVar("--grid-line");
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  for (let i = 0; i <= 4; i++) {
    const v = (maxH / 4) * i;
    const y = pad.top + plotH - (v / maxH) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(`${v.toFixed(1)}h`, pad.left - 6, y + 4);
  }

  ctx.beginPath();
  rows.forEach((r, idx) => {
    const x = pad.left + (idx / Math.max(1, rows.length - 1)) * plotW;
    const y = pad.top + plotH - (r.longest_stretch_min / 60 / maxH) * plotH;
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = "#38598B";
  ctx.lineWidth = 2.2;
  ctx.stroke();

  rows.forEach((r, idx) => {
    const x = pad.left + (idx / Math.max(1, rows.length - 1)) * plotW;
    const y = pad.top + plotH - (r.longest_stretch_min / 60 / maxH) * plotH;
    ctx.fillStyle = r.longest_stretch_min >= 240 ? "#d97706" : "#38598B";
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fill();
    if (idx % Math.max(1, Math.ceil(rows.length / 7)) === 0 || idx === rows.length - 1) {
      ctx.fillStyle = cssVar("--muted");
      ctx.textAlign = "center";
      ctx.fillText(r.date.slice(5), x, pad.top + plotH + 17);
    }
  });

  attachHover(canvas, (mx) => {
    if (mx < pad.left || mx > pad.left + plotW) return null;
    const idx = Math.min(rows.length - 1, Math.max(0, Math.round(((mx - pad.left) / plotW) * (rows.length - 1))));
    const r = rows[idx];
    return `<strong>${r.date}</strong><div>Longest stretch: ${formatHours(r.longest_stretch_min / 60)}</div>`;
  });
}

export function renderFeedIntervalChart(canvasId: string, rows: FeedIntervalWeek[]): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);
  if (!rows.length) return;

  const pad = { left: 46, right: 16, top: 24, bottom: 32 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const maxY = Math.max(3, ...rows.map((r) => Math.max(r.avg_h, r.median_h))) * 1.15;

  ctx.strokeStyle = cssVar("--grid-line");
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  for (let i = 0; i <= 4; i++) {
    const v = (maxY / 4) * i;
    const y = pad.top + plotH - (v / maxY) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(`${v.toFixed(1)}h`, pad.left - 6, y + 4);
  }

  const drawCurve = (key: "avg_h" | "median_h", color: string, dashed: boolean) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    if (dashed) ctx.setLineDash([4, 4]);
    ctx.beginPath();
    rows.forEach((r, idx) => {
      const x = pad.left + (idx / Math.max(1, rows.length - 1)) * plotW;
      const y = pad.top + plotH - (r[key] / maxY) * plotH;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();
  };

  drawCurve("avg_h", "#94a3b8", true);
  drawCurve("median_h", "#D9467A", false);

  rows.forEach((r, idx) => {
    const x = pad.left + (idx / Math.max(1, rows.length - 1)) * plotW;
    ctx.fillStyle = cssVar("--muted");
    ctx.textAlign = "center";
    ctx.fillText(r.label, x, pad.top + plotH + 17);
  });

  ctx.textAlign = "right";
  ctx.fillStyle = "#D9467A";
  ctx.fillText("— Median (h)", pad.left + plotW, pad.top - 8);
  ctx.fillStyle = "#94a3b8";
  ctx.fillText("-- Mean (h)", pad.left + plotW - 95, pad.top - 8);

  attachHover(canvas, (mx) => {
    if (mx < pad.left || mx > pad.left + plotW) return null;
    const idx = Math.min(rows.length - 1, Math.max(0, Math.round(((mx - pad.left) / plotW) * (rows.length - 1))));
    const r = rows[idx];
    return `<strong>${r.label} (${r.count} intervals)</strong>
      <div>Median: ${r.median_h} h</div>
      <div>Mean: ${r.avg_h} h</div>`;
  });
}

export function renderGrowthWhoChart(
  canvasId: string,
  pts: GrowthPoint[],
  metric: GrowthMetricKey,
  unit: string,
  sourceFilter: WeightSourceFilter = "all",
  standardId: GrowthStandardId = "uk-who-infant",
  centileMode: CentileDisplayMode = "standard+deciles"
): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);
  const pad = { left: 52, right: 48, top: 22, bottom: 34 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const isWeight = metric === "weight";
  const maxAgeWeeks = Math.max(0, ...pts.map((p) => p.age_weeks));
  const stdCurves = buildStandardCurves(maxAgeWeeks, metric, standardId, centileMode);
  const maxW = stdCurves.meta.isNewbornView
    ? stdCurves.xMaxWeeks
    : Math.max(stdCurves.xMaxWeeks, maxAgeWeeks);

  const visiblePts = pts.filter((p) => {
    if (stdCurves.meta.isNewbornView && p.age_weeks > maxW) return false;
    if (!isWeight) return true;
    if (sourceFilter === "hv") return p.source === "health_visitor";
    if (sourceFilter === "clinical") {
      return p.source === "health_visitor" || p.source === "clinical";
    }
    return true;
  });

  const allVals = [
    ...stdCurves.outerBand.points.flatMap((b) => [b.low, b.high]),
    ...stdCurves.lines.flatMap((l) => l.points.map((p) => p.value)),
    ...stdCurves.birthRefPoints.map((b) => b.value),
    ...visiblePts.map((p) => p.value),
  ];
  const minV = Math.floor(Math.min(...allVals) * 0.94 * 10) / 10;
  const maxV = Math.ceil(Math.max(...allVals) * 1.04 * 10) / 10;

  const xOf = (wk: number) => pad.left + (wk / maxW) * plotW;
  const yOf = (val: number) => pad.top + plotH - ((val - minV) / Math.max(0.1, maxV - minV)) * plotH;

  // Grid & Y labels
  ctx.strokeStyle = cssVar("--grid-line");
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  for (let i = 0; i <= 5; i++) {
    const v = minV + ((maxV - minV) / 5) * i;
    const y = yOf(v);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(`${v.toFixed(1)} ${unit}`, pad.left - 6, y + 4);
  }

  // X labels (days in Newborn view, weeks in Infant view)
  ctx.textAlign = "center";
  if (stdCurves.meta.isNewbornView) {
    for (let day = 0; day <= 28; day += 7) {
      const x = xOf(day / 7);
      ctx.fillText(`D${day}`, x, pad.top + plotH + 18);
    }
  } else {
    for (let wk = 0; wk <= Math.floor(maxW); wk += 2) {
      ctx.fillText(`W${wk}`, xOf(wk), pad.top + plotH + 18);
    }
  }

  // Subtle 0-2w postnatal transition shading for UK-WHO
  if (stdCurves.meta.hasBirthGap) {
    const gapW = xOf(2) - xOf(0);
    ctx.fillStyle = "rgba(148, 163, 184, 0.08)";
    ctx.fillRect(xOf(0), pad.top, gapW, plotH);
    ctx.fillStyle = "rgba(148, 163, 184, 0.72)";
    ctx.font = "9.5px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("0–2w loss/regain", xOf(1), pad.top + 13);
  }

  // Newborn physiological weight-loss reference band (-7% to -10% across D0..D14)
  const birthPt = isWeight ? pts[0] : undefined;
  if (stdCurves.meta.isNewbornView && isWeight && birthPt) {
    const bw = birthPt.value;
    const y7 = yOf(bw * 0.93);
    const y10 = yOf(bw * 0.9);
    ctx.fillStyle = "rgba(217, 119, 6, 0.13)";
    ctx.fillRect(xOf(0), y7, xOf(2) - xOf(0), Math.max(2, y10 - y7));

    ctx.save();
    ctx.strokeStyle = "rgba(217, 119, 6, 0.7)";
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(xOf(0), yOf(bw));
    ctx.lineTo(xOf(2), yOf(bw));
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = "#d97706";
    ctx.font = "9.5px sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("-7% to -10% typical loss", xOf(0.15), y10 + 11);
  }

  // Shaded outer & inner bands
  const fillBand = (ptsBand: Array<{ week: number; low: number; high: number }>, fillStyle: string) => {
    if (!ptsBand.length) return;
    ctx.fillStyle = fillStyle;
    ctx.beginPath();
    ptsBand.forEach((b, idx) => {
      const x = xOf(b.week);
      const y = yOf(b.high);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    for (let i = ptsBand.length - 1; i >= 0; i--) {
      ctx.lineTo(xOf(ptsBand[i].week), yOf(ptsBand[i].low));
    }
    ctx.closePath();
    ctx.fill();
  };

  fillBand(stdCurves.outerBand.points, "rgba(47, 111, 94, 0.08)");
  fillBand(stdCurves.innerBand.points, "rgba(47, 111, 94, 0.14)");

  // UK90 Birth centile markers at W0
  if (stdCurves.birthRefPoints.length) {
    for (const br of stdCurves.birthRefPoints) {
      const y = yOf(br.value);
      ctx.strokeStyle =
        br.pct === 50 ? "rgba(47, 111, 94, 0.9)" : "rgba(110, 145, 132, 0.65)";
      ctx.lineWidth = br.pct === 50 ? 2 : 1.2;
      ctx.beginPath();
      ctx.moveTo(xOf(0) - 3, y);
      ctx.lineTo(xOf(0) + 4, y);
      ctx.stroke();
    }
  }

  // Draw all centile curves
  for (const line of stdCurves.lines) {
    ctx.save();
    if (line.kind === "median") {
      ctx.strokeStyle = "rgba(47, 111, 94, 0.92)";
      ctx.setLineDash([6, 3]);
      ctx.lineWidth = 1.65;
    } else if (line.kind === "standard") {
      ctx.strokeStyle = "rgba(47, 111, 94, 0.56)";
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.05;
    } else if (line.kind === "bound") {
      ctx.strokeStyle = "rgba(47, 111, 94, 0.34)";
      ctx.setLineDash([2, 3]);
      ctx.lineWidth = 0.85;
    } else {
      ctx.strokeStyle = "rgba(47, 111, 94, 0.34)";
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 0.85;
    }

    ctx.beginPath();
    line.points.forEach((pt, idx) => {
      const x = xOf(pt.week);
      const y = yOf(pt.value);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();
  }

  // Right-margin labels prioritizing 50th, then standard centiles, then deciles/bounds
  const priorityRank = (kind: string): number =>
    kind === "median" ? 0 : kind === "standard" ? 1 : kind === "bound" ? 2 : 3;
  const labelOrder = [...stdCurves.lines].sort(
    (a, b) => priorityRank(a.kind) - priorityRank(b.kind)
  );
  const placedLabelYs: number[] = [];
  for (const line of labelOrder) {
    const lastPt = line.points[line.points.length - 1];
    if (!lastPt) continue;
    const ly = yOf(lastPt.value);
    if (placedLabelYs.every((prevY) => Math.abs(prevY - ly) >= 8.5)) {
      placedLabelYs.push(ly);
      ctx.fillStyle =
        line.kind === "median"
          ? "rgba(47, 111, 94, 0.98)"
          : line.kind === "standard"
          ? "rgba(95, 145, 128, 0.9)"
          : "rgba(110, 145, 132, 0.78)";
      ctx.font = line.kind === "median" ? "bold 10.5px sans-serif" : "9px sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(line.label, xOf(lastPt.week) + 5, ly + 3);
    }
  }

  // Connect calibrated clinical points (or HV-only if filtered to HV)
  const linePts = isWeight
    ? visiblePts.filter((p) =>
        sourceFilter === "hv"
          ? p.source === "health_visitor"
          : p.source === "health_visitor" || p.source === "clinical"
      )
    : visiblePts;

  if (linePts.length >= 2) {
    ctx.strokeStyle = isWeight ? "#0F766E" : "#d9467a";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    linePts.forEach((p, idx) => {
      const x = xOf(p.age_weeks);
      const y = yOf(p.value);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  for (const p of visiblePts) {
    const x = xOf(p.age_weeks);
    const y = yOf(p.value);
    const errKg = p.error_kg ?? 0;

    if (isWeight && errKg > 0) {
      const yTop = yOf(p.value + errKg);
      const yBot = yOf(p.value - errKg);
      ctx.strokeStyle =
        p.source === "health_visitor" || p.source === "clinical"
          ? "rgba(20, 184, 166, 0.85)"
          : "rgba(148, 163, 184, 0.88)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x, yTop);
      ctx.lineTo(x, yBot);
      ctx.moveTo(x - 3.5, yTop);
      ctx.lineTo(x + 3.5, yTop);
      ctx.moveTo(x - 3.5, yBot);
      ctx.lineTo(x + 3.5, yBot);
      ctx.stroke();
    }

    if (isWeight && p.source === "health_visitor") {
      ctx.fillStyle = "#0F766E";
      ctx.beginPath();
      ctx.moveTo(x, y - 3.8);
      ctx.lineTo(x + 3.8, y);
      ctx.lineTo(x, y + 3.8);
      ctx.lineTo(x - 3.8, y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (!isWeight || p.source === "clinical") {
      ctx.fillStyle = "#d9467a";
      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillStyle = cssVar("--surface");
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#64748b";
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }
  }

  const sourceLabels: Record<string, string> = {
    health_visitor: "Health Visitor (calibrated)",
    clinical: "Clinical / Midwife / Birth",
    home: "Home weigh-in",
    uncertain: "Home weigh-in (semi-accurate)",
  };

  attachHover(canvas, (mx, my) => {
    let best: GrowthPoint | null = null;
    let bestDist = 24;
    for (const p of visiblePts) {
      const dist = Math.hypot(mx - xOf(p.age_weeks), my - yOf(p.value));
      if (dist < bestDist) {
        bestDist = dist;
        best = p;
      }
    }
    if (!best) return null;
    const pct = estimatePercentileForStandard(best.value, best.age_weeks, metric, standardId);
    const errLine =
      isWeight && best.error_kg != null
        ? `<div>${escapeHtml(sourceLabels[best.source || "home"])} (±${Math.round(best.error_kg * 1000)}g)</div>`
        : "";
    const resLine =
      isWeight && best.clinical_residual_kg != null
        ? `<div>vs clinical curve: ${best.clinical_residual_kg >= 0 ? "+" : ""}${Math.round(best.clinical_residual_kg * 1000)}g</div>`
        : "";
    return `<strong>${best.date} (Day ${Math.round(best.age_days)} · W${best.age_weeks})</strong>
      <div>${best.value} ${unit} · ${escapeHtml(stdCurves.meta.shortLabel)} p${pct}</div>
      ${errLine}${resLine}
      ${best.notes ? `<div style="opacity:.8">${escapeHtml(best.notes)}</div>` : ""}`;
  });
}

export function renderWeightVelocityChart(
  canvasId: string,
  intervals: WeightGainInterval[]
): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);
  if (!intervals.length) return;

  const pad = { left: 48, right: 16, top: 20, bottom: 32 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const lows = intervals.map((iv) => iv.g_per_day - iv.error_g_per_day);
  const highs = intervals.map((iv) => iv.g_per_day + iv.error_g_per_day);
  const minG = Math.min(0, ...lows) * 1.15;
  const maxG = Math.max(40, ...highs) * 1.12;
  const yOf = (g: number) => pad.top + plotH - ((g - minG) / (maxG - minG)) * plotH;
  const zeroY = yOf(0);

  // Typical 0–3m target band (20–30 g/day)
  const y30 = yOf(30);
  const y20 = yOf(20);
  ctx.fillStyle = "rgba(15, 118, 110, 0.09)";
  ctx.fillRect(pad.left, y30, plotW, Math.max(2, y20 - y30));

  ctx.strokeStyle = cssVar("--grid-line");
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  [minG, 0, 20, 30, maxG].forEach((v) => {
    const y = yOf(v);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(`${Math.round(v)}g`, pad.left - 6, y + 4);
  });

  const slotW = plotW / intervals.length;
  const barW = Math.max(6, Math.min(48, slotW * 0.64));
  intervals.forEach((iv, idx) => {
    const x = pad.left + idx * slotW + (slotW - barW) / 2;
    const cx = x + barW / 2;
    const y = yOf(iv.g_per_day);
    const isCalibrated =
      (iv.from_source === "health_visitor" || iv.from_source === "clinical") &&
      (iv.to_source === "health_visitor" || iv.to_source === "clinical");

    ctx.fillStyle = iv.g_per_day < 0 ? "#e53935" : isCalibrated ? "#0F766E" : "#94a3b8";
    ctx.fillRect(x, Math.min(y, zeroY), barW, Math.max(2, Math.abs(zeroY - y)));

    // Uncertainty whisker (±error_g_per_day)
    const yHi = yOf(iv.g_per_day + iv.error_g_per_day);
    const yLo = yOf(iv.g_per_day - iv.error_g_per_day);
    ctx.strokeStyle = cssVar("--text");
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx, yHi);
    ctx.lineTo(cx, yLo);
    ctx.moveTo(cx - 4, yHi);
    ctx.lineTo(cx + 4, yHi);
    ctx.moveTo(cx - 4, yLo);
    ctx.lineTo(cx + 4, yLo);
    ctx.stroke();

    if (idx % Math.max(1, Math.ceil(intervals.length / 6)) === 0 || idx === intervals.length - 1) {
      ctx.fillStyle = cssVar("--muted");
      ctx.textAlign = "center";
      ctx.fillText(iv.to_date.slice(5), cx, pad.top + plotH + 17);
    }
  });

  attachHover(canvas, (mx) => {
    if (mx < pad.left || mx > pad.left + plotW) return null;
    const idx = Math.min(intervals.length - 1, Math.max(0, Math.floor((mx - pad.left) / slotW)));
    const iv = intervals[idx];
    return `<strong>${iv.from_date} → ${iv.to_date} (${iv.days}d)</strong>
      <div>${iv.from_kg} kg → ${iv.to_kg} kg (${iv.delta_g >= 0 ? "+" : ""}${iv.delta_g}g)</div>
      <div>Rate: ${iv.g_per_day} ± ${iv.error_g_per_day} g/day (${iv.g_per_week} g/wk)</div>`;
  });
}

export function renderExerciseChart(
  canvasId: string,
  items: Array<{ group: string; count: number }>
): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);
  if (!items.length) return;

  const pad = { left: 110, right: 32, top: 14, bottom: 20 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const maxC = Math.max(1, ...items.map((x) => x.count));
  const rowH = plotH / items.length;

  items.forEach((it, idx) => {
    const y = pad.top + idx * rowH + rowH * 0.2;
    const bh = Math.max(12, rowH * 0.6);
    const bw = (it.count / maxC) * plotW;

    ctx.fillStyle = cssVar("--text");
    ctx.font = "12px sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(it.group, pad.left - 10, y + bh * 0.72);

    ctx.fillStyle = "#C51162";
    ctx.fillRect(pad.left, y, bw, bh);

    ctx.fillStyle = cssVar("--muted");
    ctx.textAlign = "left";
    ctx.fillText(String(it.count), pad.left + bw + 8, y + bh * 0.72);
  });
}

export function renderBottleUptakeChart(canvasId: string, attempts: BottleAttempt[]): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);

  if (!attempts.length) {
    ctx.fillStyle = cssVar("--muted");
    ctx.font = "13px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("No bottle attempts in selected date range", w / 2, h / 2);
    attachHover(canvas, () => null);
    return;
  }

  const pad = { left: 48, right: 20, top: 22, bottom: 32 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const maxMl = Math.max(70, ...attempts.map((a) => a.volume_ml)) * 1.12;
  const yOf = (ml: number) => pad.top + plotH - (ml / maxMl) * plotH;

  // Grid & Y labels
  ctx.strokeStyle = cssVar("--grid-line");
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  for (let i = 0; i <= 4; i++) {
    const v = (maxMl / 4) * i;
    const y = yOf(v);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(`${Math.round(v)} mL`, pad.left - 6, y + 4);
  }

  // Reference thresholds: 30 mL (Good uptake) & 60 mL (Full feed)
  const drawThreshold = (ml: number, label: string, color: string) => {
    if (ml > maxMl) return;
    const y = yOf(ml);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = color;
    ctx.font = "10px sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(label, pad.left + 6, y - 4);
  };
  drawThreshold(30, "30 mL (Good uptake)", "rgba(30, 136, 229, 0.7)");
  drawThreshold(60, "60 mL (Full feed)", "rgba(47, 111, 94, 0.7)");

  const tierColors: Record<BottleAttempt["tier"], string> = {
    taste: "#94a3b8",
    partial: "#64B5F6",
    good: "#1E88E5",
    full: "#2F6F5E",
  };
  const tierLabels: Record<BottleAttempt["tier"], string> = {
    taste: "Taste / refused (≤10 mL)",
    partial: "Partial (11–29 mL)",
    good: "Good uptake (30–59 mL)",
    full: "Full feed (≥60 mL)",
  };

  const slotW = plotW / attempts.length;
  const xAt = (idx: number) =>
    attempts.length === 1
      ? pad.left + plotW / 2
      : pad.left + idx * slotW + slotW / 2;

  // Lollipop stems & dots
  const baseY = yOf(0);
  const labelEvery = Math.max(1, Math.ceil(attempts.length / 8));
  attempts.forEach((a, idx) => {
    const x = xAt(idx);
    const y = yOf(a.volume_ml);
    const col = tierColors[a.tier];

    ctx.strokeStyle = col;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = Math.min(3, Math.max(1.2, slotW * 0.28));
    ctx.beginPath();
    ctx.moveTo(x, baseY);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(x, y, attempts.length > 50 ? 2.8 : 4, 0, Math.PI * 2);
    ctx.fill();

    if (idx % labelEvery === 0 || idx === attempts.length - 1) {
      ctx.fillStyle = cssVar("--muted");
      ctx.font = "10.5px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(a.date.slice(5), x, pad.top + plotH + 17);
    }
  });

  // 5-attempt rolling average line
  if (attempts.length >= 2) {
    ctx.strokeStyle = "#D97706";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    attempts.forEach((a, idx) => {
      const x = xAt(idx);
      const y = yOf(a.rolling5_ml);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  attachHover(canvas, (mx) => {
    if (mx < pad.left || mx > pad.left + plotW) return null;
    const idx = Math.min(attempts.length - 1, Math.max(0, Math.floor((mx - pad.left) / slotW)));
    const a = attempts[idx];
    return `<strong>${a.date} · ${a.time} (${escapeHtml(a.period)})</strong>
      <div>${a.volume_ml} mL (${escapeHtml(a.milk_type)})</div>
      <div>${escapeHtml(tierLabels[a.tier])}</div>
      <div>5-attempt avg: ${a.rolling5_ml} mL</div>
      ${a.notes ? `<div style="opacity:.8">${escapeHtml(a.notes)}</div>` : ""}`;
  });
}

export function renderNapSettingDistChart(
  canvasId: string,
  buckets: NapCountBucket[],
  configuredCount: number | null,
  recommendedCount: number
): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);

  if (!buckets.length) {
    ctx.fillStyle = cssVar("--muted");
    ctx.font = "13px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("No daytime nap history available", w / 2, h / 2);
    attachHover(canvas, () => null);
    return;
  }

  const counts = buckets.map((b) => b.nap_count);
  let minN = Math.min(...counts, recommendedCount);
  let maxN = Math.max(...counts, recommendedCount);
  if (configuredCount !== null && configuredCount >= minN - 1 && configuredCount <= maxN + 1) {
    minN = Math.min(minN, configuredCount);
    maxN = Math.max(maxN, configuredCount);
  }

  const bucketMap = new Map<number, NapCountBucket>();
  for (const b of buckets) {
    bucketMap.set(b.nap_count, b);
  }
  const displayBuckets: NapCountBucket[] = [];
  for (let n = minN; n <= maxN; n++) {
    displayBuckets.push(bucketMap.get(n) || { nap_count: n, probability: 0, days: 0 });
  }
  const totalDays = buckets.reduce((s, b) => s + (b.days || 0), 0);

  const pad = { left: 44, right: 16, top: 26, bottom: 38 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const maxPctRaw = Math.max(20, ...displayBuckets.map((b) => b.probability * 100));
  const maxPct = Math.min(100, Math.ceil(maxPctRaw / 10) * 10);
  const yOf = (pct: number) => pad.top + plotH - (pct / maxPct) * plotH;

  ctx.strokeStyle = cssVar("--grid-line");
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const v = (maxPct / ticks) * i;
    const y = yOf(v);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(`${Math.round(v)}%`, pad.left - 6, y + 4);
  }

  const slotW = plotW / displayBuckets.length;
  const barW = Math.min(54, Math.max(16, slotW * 0.58));

  displayBuckets.forEach((b, idx) => {
    const pct = b.probability * 100;
    const cx = pad.left + idx * slotW + slotW / 2;
    const x = cx - barW / 2;
    const y = yOf(pct);
    const barH = pad.top + plotH - y;
    const isRec = b.nap_count === recommendedCount;
    const isApp = configuredCount !== null && b.nap_count === configuredCount;

    ctx.fillStyle = isRec ? "#2E9E6B" : "rgba(117, 183, 83, 0.42)";
    if (barH > 0) {
      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, [6, 6, 0, 0]);
      ctx.fill();
    }

    if (isApp) {
      ctx.save();
      ctx.strokeStyle = "#D97706";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 2]);
      ctx.strokeRect(x - 1, Math.min(y, pad.top + plotH - 4), barW + 2, Math.max(4, barH));
      ctx.restore();
    }

    ctx.fillStyle = isRec ? cssVar("--text") : cssVar("--muted");
    ctx.font = isRec ? "bold 11.5px sans-serif" : "11px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`${Math.round(pct)}%`, cx, Math.max(pad.top + 10, y - 6));
    ctx.fillText(`${b.nap_count}`, cx, pad.top + plotH + 15);

    if (isApp) {
      ctx.fillStyle = "#D97706";
      ctx.font = "bold 9.5px sans-serif";
      ctx.fillText(`App: ${configuredCount}`, cx, pad.top + plotH + 28);
    }
  });

  attachHover(canvas, (mx) => {
    if (mx < pad.left || mx > pad.left + plotW) return null;
    const idx = Math.min(displayBuckets.length - 1, Math.max(0, Math.floor((mx - pad.left) / slotW)));
    const b = displayBuckets[idx];
    const tags: string[] = [];
    if (b.nap_count === recommendedCount) tags.push("Recommended setting");
    if (configuredCount !== null && b.nap_count === configuredCount) tags.push("Current Baby Daybook setting");
    const dayStr = totalDays > 0 ? ` (${b.days || 0} of ${totalDays} full days)` : "";
    return `<strong>${b.nap_count} consolidated naps</strong>
      <div>Share: ${(b.probability * 100).toFixed(1)}%${dayStr}</div>
      ${tags.length ? `<div style="opacity:.85">${tags.join(" · ")}</div>` : ""}`;
  });
}

export function renderNapCountTrendChart(
  canvasId: string,
  rows: ConsolidatedNapDay[],
  configuredCount: number | null,
  recommendedCount: number
): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);

  if (!rows.length) {
    ctx.fillStyle = cssVar("--muted");
    ctx.font = "13px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("No daytime nap data in selected range", w / 2, h / 2);
    attachHover(canvas, () => null);
    return;
  }

  const pad = { left: 38, right: 16, top: 24, bottom: 32 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const maxNaps = Math.max(
    6,
    configuredCount || 0,
    recommendedCount || 0,
    ...rows.map((r) => Math.max(r.consolidated_count, r.raw_count)),
    ...rows.map((r) => r.rolling7_consolidated)
  );
  const maxY = Math.ceil(maxNaps + 1);
  const yOf = (val: number) => pad.top + plotH - (val / maxY) * plotH;

  ctx.strokeStyle = cssVar("--grid-line");
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  const stepY = maxY <= 8 ? 2 : Math.ceil(maxY / 4);
  for (let v = 0; v <= maxY; v += stepY) {
    const y = yOf(v);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(`${v}`, pad.left - 6, y + 4);
  }

  const slotW = plotW / rows.length;
  const barW = Math.max(2, slotW * 0.65);
  const labelEvery = Math.max(1, Math.ceil(rows.length / 7));

  rows.forEach((r, idx) => {
    const x = pad.left + idx * slotW + (slotW - barW) / 2;
    const cx = x + barW / 2;
    const yCons = yOf(r.consolidated_count);
    const barH = pad.top + plotH - yCons;
    if (barH > 0) {
      ctx.fillStyle = "rgba(46, 158, 107, 0.42)";
      ctx.fillRect(x, yCons, barW, barH);
    }

    // Raw count dot + faint stem whenever raw differs from consolidated
    if (r.raw_count > r.consolidated_count) {
      const yRaw = yOf(r.raw_count);
      ctx.save();
      ctx.strokeStyle = "rgba(100, 116, 139, 0.45)";
      ctx.lineWidth = 1.2;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(cx, yCons);
      ctx.lineTo(cx, yRaw);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = "#64748B";
      ctx.beginPath();
      ctx.arc(cx, yRaw, Math.min(3.2, Math.max(2, slotW * 0.18)), 0, Math.PI * 2);
      ctx.fill();
    }

    if (idx % labelEvery === 0 || idx === rows.length - 1) {
      ctx.fillStyle = cssVar("--muted");
      ctx.font = "10.5px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(r.date.slice(5), cx, pad.top + plotH + 17);
    }
  });

  // Current Baby Daybook app setting reference line
  if (configuredCount !== null && configuredCount <= maxY) {
    const yApp = yOf(configuredCount);
    ctx.save();
    ctx.strokeStyle = "#64748B";
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(pad.left, yApp);
    ctx.lineTo(pad.left + plotW, yApp);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = "#64748B";
    ctx.font = "10.5px sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(`App setting (${configuredCount})`, pad.left + plotW - 4, yApp - 5);
  }

  // 7-day rolling average line (consolidated)
  ctx.strokeStyle = "#D97706";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  rows.forEach((r, idx) => {
    const x = pad.left + idx * slotW + slotW / 2;
    const y = yOf(r.rolling7_consolidated);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  attachHover(canvas, (mx) => {
    if (mx < pad.left || mx > pad.left + plotW) return null;
    const idx = Math.min(rows.length - 1, Math.max(0, Math.floor((mx - pad.left) / slotW)));
    const r = rows[idx];
    const diffParts: string[] = [];
    if (r.dropped_night_continuation) diffParts.push(`${r.dropped_night_continuation} night cont.`);
    if (r.merged_fragments) diffParts.push(`${r.merged_fragments} merged`);
    if (r.dropped_micro) diffParts.push(`${r.dropped_micro} micro`);
    if (r.dropped_bedtime) diffParts.push(`${r.dropped_bedtime} bedtime`);
    return `<strong>${r.date}</strong>
      <div>Consolidated naps: ${r.consolidated_count}</div>
      <div>Raw logged sleeps: ${r.raw_count}${diffParts.length ? ` (${diffParts.join(", ")})` : ""}</div>
      <div>7-day consolidated avg: ${r.rolling7_consolidated.toFixed(1)} naps/day</div>`;
  });
}

function fmtHoursMin(h: number): string {
  const hrs = Math.floor(h);
  const mins = Math.round((h - hrs) * 60);
  if (mins === 60) return `${hrs + 1}h 00m`;
  return `${hrs}h ${String(mins).padStart(2, "0")}m`;
}

export function renderNightTrainerChart(
  canvasId: string,
  nights: NightTrainerNight[],
  summary: NightTrainerSummary
): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);

  const scoped = nights
    .map((n) => {
      const feeds =
        summary.scope === "first_stretch" ? n.feeds.filter((f) => f.is_first_stretch) : n.feeds;
      if (!feeds.length) return null;
      const gaps = feeds.map((f) => f.gap_h).sort((a, b) => a - b);
      const mid = Math.floor(gaps.length / 2);
      const medGap = gaps.length % 2 !== 0 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
      const wakes = feeds
        .map((f) => f.pre_feed_wake_min)
        .filter((x): x is number => x !== null);
      return {
        night: n,
        feeds,
        minGap: gaps[0],
        maxGap: gaps[gaps.length - 1],
        medGap,
        maxWake: wakes.length ? Math.max(...wakes) : null,
        wakes,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (!scoped.length) {
    ctx.fillStyle = cssVar("--muted");
    ctx.font = "13px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("No night feed data in selected date range", w / 2, h / 2);
    attachHover(canvas, () => null);
    return;
  }

  const proj = summary.projection;
  const pad = { left: 46, right: 18, top: 26, bottom: 36 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const histShare = 0.68;
  const histW = plotW * histShare;
  const projX0 = pad.left + histW;
  const projW = plotW - histW;

  const maxVal = Math.max(
    summary.weight_max_stretch_h,
    summary.target_min_h,
    ...scoped.map((x) => Math.max(x.minGap, x.maxGap, x.medGap)),
    ...proj.map((p) => Math.max(p.projected_min_h, p.weight_cap_h))
  );
  const maxY = Math.ceil(maxVal + 0.75);
  const yOf = (val: number) => pad.top + plotH - (val / maxY) * plotH;

  // Grid & Y labels
  ctx.strokeStyle = cssVar("--grid-line");
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  const stepY = maxY <= 6 ? 1 : 2;
  for (let v = 0; v <= maxY; v += stepY) {
    const y = yOf(v);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(`${v}h`, pad.left - 6, y + 4);
  }

  // Subtle shaded projection region
  ctx.fillStyle = "rgba(46, 158, 107, 0.06)";
  ctx.fillRect(projX0, pad.top, projW, plotH);

  // Target horizontal dashed line
  const yTarget = yOf(summary.target_min_h);
  ctx.save();
  ctx.strokeStyle = "#2E9E6B";
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(pad.left, yTarget);
  ctx.lineTo(projX0, yTarget);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = "#2E9E6B";
  ctx.font = "10.5px sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(`Target ${fmtHoursMin(summary.target_min_h)}`, pad.left + 6, yTarget - 5);

  // Historical bars (min gap) & median gap line
  const histSlotW = histW / scoped.length;
  const barW = Math.max(2, Math.min(18, histSlotW * 0.58));
  const labelEvery = Math.max(1, Math.ceil(scoped.length / 6));

  scoped.forEach((s, idx) => {
    const cx = pad.left + idx * histSlotW + histSlotW / 2;
    const x = cx - barW / 2;
    const yMin = yOf(s.minGap);
    const barH = pad.top + plotH - yMin;
    const meets = s.minGap >= summary.target_min_h - 1e-6;

    ctx.fillStyle = meets ? "rgba(46, 158, 107, 0.62)" : "rgba(217, 119, 6, 0.58)";
    if (barH > 0) {
      ctx.beginPath();
      ctx.roundRect(x, yMin, barW, barH, [3, 3, 0, 0]);
      ctx.fill();
    }

    // Best (longest) stretch marker above min-gap bar
    if (s.maxGap > s.minGap + 0.05) {
      const yMax = yOf(s.maxGap);
      ctx.strokeStyle = "rgba(124, 58, 237, 0.55)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx, yMin);
      ctx.lineTo(cx, yMax);
      ctx.stroke();

      ctx.fillStyle = "#7C3AED";
      ctx.beginPath();
      ctx.arc(cx, yMax, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Small marker below axis for missed pre-22:00 tank-up
    if (!s.night.had_tank_up) {
      ctx.fillStyle = "#ef4444";
      ctx.beginPath();
      ctx.arc(cx, pad.top + plotH + 4, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    if (idx % labelEvery === 0 || idx === scoped.length - 1) {
      ctx.fillStyle = cssVar("--muted");
      ctx.font = "10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(s.night.night_date.slice(5), cx, pad.top + plotH + 19);
    }
  });

  // Historical median gap line
  ctx.strokeStyle = "#3B82F6";
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  scoped.forEach((s, idx) => {
    const cx = pad.left + idx * histSlotW + histSlotW / 2;
    const yMed = yOf(s.medGap);
    if (idx === 0) ctx.moveTo(cx, yMed);
    else ctx.lineTo(cx, yMed);
  });
  ctx.stroke();

  // Today divider
  ctx.save();
  ctx.strokeStyle = cssVar("--border");
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(projX0, pad.top);
  ctx.lineTo(projX0, pad.top + plotH);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "10px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Today → +21d", projX0, pad.top - 7);

  // Forward projection line & weight cap line
  const projSlotW = projW / Math.max(1, proj.length);
  if (proj.length > 0) {
    // Weight cap ceiling
    ctx.save();
    ctx.strokeStyle = "#64748B";
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    proj.forEach((p, idx) => {
      const px = projX0 + idx * projSlotW + projSlotW / 2;
      const py = yOf(p.weight_cap_h);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.restore();
    const lastProj = proj[proj.length - 1];
    ctx.fillStyle = "#64748B";
    ctx.font = "10px sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(`Weight cap (~${lastProj.weight_cap_h}h)`, pad.left + plotW - 2, yOf(lastProj.weight_cap_h) - 5);

    // Projected min target
    ctx.save();
    ctx.strokeStyle = "#2E9E6B";
    ctx.setLineDash([6, 3]);
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(projX0, yTarget);
    proj.forEach((p, idx) => {
      const px = projX0 + idx * projSlotW + projSlotW / 2;
      const py = yOf(p.projected_min_h);
      ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.restore();

    // End dot + X labels
    const endX = projX0 + (proj.length - 1) * projSlotW + projSlotW / 2;
    const endY = yOf(lastProj.projected_min_h);
    ctx.fillStyle = "#2E9E6B";
    ctx.beginPath();
    ctx.arc(endX, endY, 3.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = cssVar("--muted");
    ctx.font = "10px sans-serif";
    ctx.textAlign = "center";
    const midIdx = Math.floor(proj.length / 2);
    ctx.fillText(proj[midIdx].date.slice(5), projX0 + midIdx * projSlotW + projSlotW / 2, pad.top + plotH + 19);
    ctx.fillText(lastProj.date.slice(5), endX, pad.top + plotH + 19);
  }

  attachHover(canvas, (mx) => {
    if (mx < pad.left || mx > pad.left + plotW) return null;
    if (mx < projX0) {
      const idx = Math.min(scoped.length - 1, Math.max(0, Math.floor((mx - pad.left) / histSlotW)));
      const s = scoped[idx];
      const wakeStr = s.wakes.length ? s.wakes.map((x) => `${x}m`).join(", ") : "—";
      const tankStr = s.night.had_tank_up
        ? `Yes (${s.night.tank_up_time})`
        : "Missed pre-22:00 tank-up";
      const dayStr =
        s.night.day_under_2h_pct !== null ? `${s.night.day_under_2h_pct}%` : "—";
      const preBedStr =
        s.night.pre_bed_feeds_count > 0
          ? ` (${s.night.pre_bed_feeds_count} pre-bed feed${s.night.pre_bed_feeds_count > 1 ? "s" : ""} excluded)`
          : "";
      return `<strong>Night of ${s.night.night_date}</strong>
        <div>Min gap: ${fmtHoursMin(s.minGap)} · Best: ${fmtHoursMin(s.maxGap)} · Median: ${fmtHoursMin(s.medGap)}</div>
        <div>Bedtime: ${escapeHtml(s.night.bedtime_time ?? "—")}${escapeHtml(preBedStr)}</div>
        <div>Feeds (${summary.scope === "first_stretch" ? "first stretch" : "whole night"}): ${s.feeds.length}</div>
        <div>Pre-feed wakes: ${wakeStr}</div>
        <div>Tank-up (20:00–bedtime): ${escapeHtml(tankStr)}</div>
        <div>Prior day ≤2h gaps: ${dayStr}</div>`;
    } else {
      if (!proj.length) return null;
      const idx = Math.min(proj.length - 1, Math.max(0, Math.floor((mx - projX0) / projSlotW)));
      const p = proj[idx];
      return `<strong>Projected: ${p.date} (+${p.day_offset}d)</strong>
        <div>Target min interval: ${fmtHoursMin(p.projected_min_h)}</div>
        <div>Est. weight: ~${p.est_weight_kg} kg (cap ${p.weight_cap_h}h)</div>`;
    }
  });
}

function fmtEveningClock(h: number): string {
  const norm = ((h % 24) + 24) % 24;
  const totalMin = Math.round(norm * 60) % 1440;
  const hh = Math.floor(totalMin / 60);
  const mm = totalMin % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export function renderBedtimeTrendChart(
  canvasId: string,
  nights: NightTrainerNight[],
  targetBedtimeH: number
): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);
  const pts = nights.filter(
    (n): n is NightTrainerNight & { bedtime_h: number } => n.bedtime_h !== null
  );

  if (!pts.length) {
    attachHover(canvas, () => null);
    ctx.fillStyle = cssVar("--muted");
    ctx.font = "12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("No bedtime data in selected range", w / 2, h / 2);
    return;
  }

  const pad = { left: 48, right: 18, top: 22, bottom: 32 };
  const plotW = Math.max(100, w - pad.left - pad.right);
  const plotH = Math.max(100, h - pad.top - pad.bottom);

  const vals = pts.map((p) => p.bedtime_h);
  const minY = Math.floor(Math.min(20.5, targetBedtimeH - 1, ...vals));
  const maxY = Math.ceil(Math.max(23.5, targetBedtimeH + 1.5, ...vals));
  const spanY = Math.max(1, maxY - minY);
  const yOf = (val: number) => pad.top + plotH - ((val - minY) / spanY) * plotH;

  // Grid & clock-time Y labels
  ctx.strokeStyle = cssVar("--grid-line");
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  for (let tick = minY; tick <= maxY; tick += 1) {
    const y = yOf(tick);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(fmtEveningClock(tick), pad.left - 6, y + 4);
  }

  // Target bedtime line
  const yTarget = yOf(targetBedtimeH);
  ctx.save();
  ctx.strokeStyle = "#2E9E6B";
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(pad.left, yTarget);
  ctx.lineTo(pad.left + plotW, yTarget);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = "#2E9E6B";
  ctx.font = "10.5px sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(`Target ${fmtEveningClock(targetBedtimeH)}`, pad.left + 6, yTarget - 5);

  const slotW = plotW / pts.length;
  const xOf = (idx: number) => pad.left + idx * slotW + slotW / 2;
  const labelEvery = Math.max(1, Math.ceil(pts.length / 8));

  // Subtle connecting line
  ctx.strokeStyle = "rgba(100, 116, 139, 0.35)";
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  pts.forEach((p, idx) => {
    const x = xOf(idx);
    const y = yOf(p.bedtime_h);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // 7-night rolling average bedtime line
  ctx.strokeStyle = "#3B82F6";
  ctx.lineWidth = 2;
  ctx.beginPath();
  pts.forEach((_, idx) => {
    const start = Math.max(0, idx - 6);
    const win = pts.slice(start, idx + 1);
    const avg = win.reduce((s, x) => s + x.bedtime_h, 0) / win.length;
    const x = xOf(idx);
    const y = yOf(avg);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Per-night dots colored by target adherence
  pts.forEach((p, idx) => {
    const x = xOf(idx);
    const y = yOf(p.bedtime_h);
    const delta = p.bedtime_h - targetBedtimeH;
    ctx.fillStyle = delta <= 0 ? "#2E9E6B" : delta <= 0.5 ? "#D97706" : "#E11D48";
    ctx.beginPath();
    ctx.arc(x, y, 3.8, 0, Math.PI * 2);
    ctx.fill();

    if (idx % labelEvery === 0 || idx === pts.length - 1) {
      ctx.fillStyle = cssVar("--muted");
      ctx.font = "10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(p.night_date.slice(5), x, pad.top + plotH + 17);
    }
  });

  attachHover(canvas, (mx) => {
    if (mx < pad.left || mx > pad.left + plotW) return null;
    const idx = Math.min(pts.length - 1, Math.max(0, Math.floor((mx - pad.left) / slotW)));
    const p = pts[idx];
    const diffMin = Math.round((p.bedtime_h - targetBedtimeH) * 60);
    const deltaStr =
      diffMin <= 0
        ? diffMin === 0
          ? "on time"
          : `${Math.abs(diffMin)}m early`
        : diffMin >= 60
          ? `+${Math.floor(diffMin / 60)}h ${diffMin % 60}m late`
          : `+${diffMin}m late`;
    const parts = [
      `<strong>Night of ${escapeHtml(p.night_date)}</strong>`,
      `<div>• Bedtime: <strong>${escapeHtml(p.bedtime_time ?? fmtEveningClock(p.bedtime_h))}</strong> (${escapeHtml(deltaStr)})</div>`,
    ];
    if (p.pre_bed_feeds_count > 0) {
      parts.push(`<div>• Late pre-bed feeds: ${p.pre_bed_feeds_count}</div>`);
    }
    if (p.feeds.length > 0) {
      const best = Math.max(...p.feeds.map((f) => f.gap_h));
      parts.push(`<div>• Best overnight stretch: ${fmtHoursMin(best)}</div>`);
    }
    return parts.join("");
  });
}

export function renderBreastPreferenceTrendChart(
  canvasId: string,
  rows: BreastPreferenceDaily[],
  opts: {
    milestoneDates?: Set<string>;
    showMilestones?: boolean;
  } = {}
): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);
  if (!rows.length) {
    attachHover(canvas, () => null);
    ctx.fillStyle = cssVar("--muted");
    ctx.font = "12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("No breastfeeding sessions in selected range", w / 2, h / 2);
    return;
  }

  const pad = { left: 46, right: 20, top: 22, bottom: 32 };
  const plotW = Math.max(100, w - pad.left - pad.right);
  const plotH = Math.max(100, h - pad.top - pad.bottom);
  const yOf = (pct: number) => pad.top + plotH - (Math.max(0, Math.min(100, pct)) / 100) * plotH;

  // Balanced band (45%–55%)
  ctx.fillStyle = "rgba(47, 111, 94, 0.08)";
  ctx.fillRect(pad.left, yOf(55), plotW, yOf(45) - yOf(55));

  // Grid lines 0, 25, 50, 75, 100
  ctx.strokeStyle = cssVar("--grid-line");
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  for (const tick of [0, 25, 50, 75, 100]) {
    const y = yOf(tick);
    ctx.save();
    if (tick === 50) {
      ctx.strokeStyle = "#2F6F5E";
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.2;
    } else {
      ctx.lineWidth = 1;
    }
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.restore();
    ctx.fillText(`${tick}%`, pad.left - 6, y + 4);
  }

  const slotW = plotW / rows.length;
  const barW = Math.max(2, Math.min(18, slotW * 0.68));
  const labelEvery = Math.max(1, Math.ceil(rows.length / 8));
  const yMid = yOf(50);

  rows.forEach((r, idx) => {
    const cx = pad.left + idx * slotW + slotW / 2;
    const x = cx - barW / 2;

    if (r.right_share_pct !== null) {
      const yVal = yOf(r.right_share_pct);
      const isRightLeaning = r.right_share_pct >= 50;
      ctx.fillStyle = isRightLeaning ? "#F48FB1" : "#D9467A";
      const top = Math.min(yMid, yVal);
      const barH = Math.max(1.5, Math.abs(yVal - yMid));
      ctx.globalAlpha = 0.85;
      ctx.fillRect(x, top, barW, barH);
      ctx.globalAlpha = 1;
    }

    if (opts.showMilestones && opts.milestoneDates?.has(r.date)) {
      ctx.fillStyle = "#d97706";
      ctx.font = "11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("★", cx, pad.top + 10);
    }

    if (idx % labelEvery === 0 || idx === rows.length - 1) {
      ctx.fillStyle = cssVar("--muted");
      ctx.font = "10.5px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(r.date.slice(-5), cx, pad.top + plotH + 17);
    }
  });

  // 7-day rolling Right % line
  ctx.strokeStyle = "#D97706";
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  let penDown = false;
  rows.forEach((r, idx) => {
    if (r.rolling7_right_share_pct === null) {
      penDown = false;
      return;
    }
    const cx = pad.left + idx * slotW + slotW / 2;
    const y = yOf(r.rolling7_right_share_pct);
    if (!penDown) {
      ctx.moveTo(cx, y);
      penDown = true;
    } else {
      ctx.lineTo(cx, y);
    }
  });
  ctx.stroke();

  attachHover(canvas, (mx) => {
    if (mx < pad.left || mx > pad.left + plotW) return null;
    const idx = Math.min(rows.length - 1, Math.max(0, Math.floor((mx - pad.left) / slotW)));
    const r = rows[idx];
    const parts = [`<strong>${escapeHtml(r.date)} (D${r.day_num})</strong>`];
    if (r.right_share_pct !== null) {
      const leftPct = (100 - r.right_share_pct).toFixed(1);
      parts.push(`<div>• Right share: <strong>${r.right_share_pct.toFixed(1)}%</strong> (${leftPct}% Left)</div>`);
    } else {
      parts.push(`<div>• No timed breastfeeding recorded</div>`);
    }
    if (r.rolling7_right_share_pct !== null) {
      parts.push(`<div>• 7d rolling Right %: ${r.rolling7_right_share_pct.toFixed(1)}%</div>`);
    }
    parts.push(`<div>• Duration: ${r.left_min.toFixed(1)}m L / ${r.right_min.toFixed(1)}m R</div>`);
    parts.push(`<div>• Feeds: ${r.left_only_count} L-only · ${r.both_count} Both · ${r.right_only_count} R-only</div>`);
    if (r.pump_left_ml + r.pump_right_ml > 0) {
      parts.push(`<div>• Pumped: ${Math.round(r.pump_left_ml)} mL L / ${Math.round(r.pump_right_ml)} mL R</div>`);
    }
    return parts.join("");
  });
}

export function renderBreastPreferenceMixChart(
  canvasId: string,
  rows: BreastPreferenceWeekly[]
): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);
  if (!rows.length) {
    attachHover(canvas, () => null);
    ctx.fillStyle = cssVar("--muted");
    ctx.font = "12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("No weekly feed mix data", w / 2, h / 2);
    return;
  }

  const pad = { left: 46, right: 16, top: 20, bottom: 32 };
  const plotW = Math.max(100, w - pad.left - pad.right);
  const plotH = Math.max(100, h - pad.top - pad.bottom);
  const yOf = (pct: number) => pad.top + plotH - (Math.max(0, Math.min(100, pct)) / 100) * plotH;

  ctx.strokeStyle = cssVar("--grid-line");
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  for (const tick of [0, 25, 50, 75, 100]) {
    const y = yOf(tick);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(`${tick}%`, pad.left - 6, y + 4);
  }

  const slotW = plotW / rows.length;
  const barW = Math.max(4, Math.min(36, slotW * 0.68));
  const labelEvery = Math.max(1, Math.ceil(rows.length / 10));

  rows.forEach((r, idx) => {
    const x = pad.left + idx * slotW + (slotW - barW) / 2;
    if (r.feeds_total > 0) {
      let curY = pad.top + plotH;
      const segs = [
        { pct: r.left_only_pct, color: "#D9467A" },
        { pct: r.both_pct, color: "#2F6F5E" },
        { pct: r.right_only_pct, color: "#F48FB1" },
      ];
      for (const s of segs) {
        if (s.pct <= 0) continue;
        const segH = (s.pct / 100) * plotH;
        ctx.fillStyle = s.color;
        ctx.fillRect(x, curY - segH, barW, segH);
        curY -= segH;
      }
    }

    if (idx % labelEvery === 0 || idx === rows.length - 1) {
      ctx.fillStyle = cssVar("--muted");
      ctx.font = "10.5px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(r.label, x + barW / 2, pad.top + plotH + 17);
    }
  });

  attachHover(canvas, (mx) => {
    if (mx < pad.left || mx > pad.left + plotW) return null;
    const idx = Math.min(rows.length - 1, Math.max(0, Math.floor((mx - pad.left) / slotW)));
    const r = rows[idx];
    return `<strong>${escapeHtml(r.label)} (${escapeHtml(r.start_date)} → ${escapeHtml(r.end_date)})</strong>
      <div>• Total feeds: ${r.feeds_total}</div>
      <div>• Right-only: ${r.right_only_count} (${r.right_only_pct.toFixed(1)}%)</div>
      <div>• Both sides: ${r.both_count} (${r.both_pct.toFixed(1)}%)</div>
      <div>• Left-only: ${r.left_only_count} (${r.left_only_pct.toFixed(1)}%)</div>`;
  });
}

export function renderLatchDurationChart(
  canvasId: string,
  rows: BreastPreferenceWeekly[]
): void {
  const canvas = getCanvas(canvasId);
  const { ctx, w, h } = setupCanvas(canvas);
  const vals: number[] = [];
  for (const r of rows) {
    if (r.avg_left_latch_min !== null) vals.push(r.avg_left_latch_min);
    if (r.avg_right_latch_min !== null) vals.push(r.avg_right_latch_min);
  }
  if (!rows.length || !vals.length) {
    attachHover(canvas, () => null);
    ctx.fillStyle = cssVar("--muted");
    ctx.font = "12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("No timed latch duration data", w / 2, h / 2);
    return;
  }

  const pad = { left: 46, right: 16, top: 20, bottom: 32 };
  const plotW = Math.max(100, w - pad.left - pad.right);
  const plotH = Math.max(100, h - pad.top - pad.bottom);
  const maxY = Math.max(5, ...vals) * 1.15;
  const slotW = plotW / rows.length;
  const xOf = (idx: number) => pad.left + idx * slotW + slotW / 2;
  const yOf = (v: number) => pad.top + plotH - (v / maxY) * plotH;

  ctx.strokeStyle = cssVar("--grid-line");
  ctx.fillStyle = cssVar("--muted");
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  for (let i = 0; i <= 4; i++) {
    const v = (maxY / 4) * i;
    const y = yOf(v);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.fillText(`${v.toFixed(0)}m`, pad.left - 6, y + 4);
  }

  const labelEvery = Math.max(1, Math.ceil(rows.length / 10));
  rows.forEach((r, idx) => {
    if (idx % labelEvery === 0 || idx === rows.length - 1) {
      ctx.fillStyle = cssVar("--muted");
      ctx.font = "10.5px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(r.label, xOf(idx), pad.top + plotH + 17);
    }
  });

  const drawSide = (key: "avg_left_latch_min" | "avg_right_latch_min", color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    let penDown = false;
    rows.forEach((r, idx) => {
      const v = r[key];
      if (v === null) {
        penDown = false;
        return;
      }
      const x = xOf(idx);
      const y = yOf(v);
      if (!penDown) {
        ctx.moveTo(x, y);
        penDown = true;
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();

    ctx.fillStyle = color;
    rows.forEach((r, idx) => {
      const v = r[key];
      if (v === null) return;
      ctx.beginPath();
      ctx.arc(xOf(idx), yOf(v), 3.2, 0, Math.PI * 2);
      ctx.fill();
    });
  };

  drawSide("avg_left_latch_min", "#D9467A");
  drawSide("avg_right_latch_min", "#EA580C");

  attachHover(canvas, (mx) => {
    if (mx < pad.left || mx > pad.left + plotW) return null;
    const idx = Math.min(rows.length - 1, Math.max(0, Math.floor((mx - pad.left) / slotW)));
    const r = rows[idx];
    return `<strong>${escapeHtml(r.label)} (${escapeHtml(r.start_date)} → ${escapeHtml(r.end_date)})</strong>
      <div>• Left avg latch: ${r.avg_left_latch_min !== null ? `${r.avg_left_latch_min.toFixed(1)} min` : "—"}</div>
      <div>• Right avg latch: ${r.avg_right_latch_min !== null ? `${r.avg_right_latch_min.toFixed(1)} min` : "—"}</div>
      <div>• Short latches (&lt;3m): ${r.short_left_count} L (${r.short_left_pct.toFixed(1)}%) · ${r.short_right_count} R (${r.short_right_pct.toFixed(1)}%)</div>`;
  });
}
