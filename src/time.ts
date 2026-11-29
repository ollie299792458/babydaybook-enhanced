export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateStr: string;
  timeStr: string;
}

export interface DaySegment {
  date: string;
  start_h: number;
  end_h: number;
  dur_min: number;
  start_ms: number;
  end_ms: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

export function getDefaultTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function getFormatter(tzName: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(tzName);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: tzName,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatterCache.set(tzName, fmt);
  }
  return fmt;
}

export function getLocalParts(ms: number, tzName: string): LocalParts {
  const parts = getFormatter(tzName).formatToParts(new Date(ms));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const p of parts) {
    if (p.type === "year") year = Number(p.value);
    else if (p.type === "month") month = Number(p.value);
    else if (p.type === "day") day = Number(p.value);
    else if (p.type === "hour") hour = Number(p.value) % 24;
    else if (p.type === "minute") minute = Number(p.value);
    else if (p.type === "second") second = Number(p.value);
  }

  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  const hh = String(hour).padStart(2, "0");
  const mi = String(minute).padStart(2, "0");

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateStr: `${year}-${mm}-${dd}`,
    timeStr: `${hh}:${mi}`,
  };
}

function getTzOffsetMs(utcMs: number, tzName: string): number {
  const lp = getLocalParts(utcMs, tzName);
  const asUtc = Date.UTC(lp.year, lp.month - 1, lp.day, lp.hour, lp.minute, lp.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Convert a local wall-clock date+time in `tzName` to exact UTC epoch milliseconds. */
export function localTimeMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tzName: string
): number {
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = targetUtc - getTzOffsetMs(targetUtc, tzName);
  const off2 = getTzOffsetMs(guess, tzName);
  guess = targetUtc - off2;
  return guess;
}

export function localMidnightMs(dateStr: string, tzName: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return localTimeMs(y, m, d, 0, 0, tzName);
}

export function addCalendarDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function diffCalendarDays(startDateStr: string, endDateStr: string): number {
  const [y1, m1, d1] = startDateStr.split("-").map(Number);
  const [y2, m2, d2] = endDateStr.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

export function parseDaytimeRange(rangeStr: string): {
  startH: number;
  startM: number;
  endH: number;
  endM: number;
} {
  try {
    const [s, e] = rangeStr.split("-");
    const [sh, sm] = s.split(":").map(Number);
    const [eh, em] = e.split(":").map(Number);
    if ([sh, sm, eh, em].every((n) => Number.isFinite(n))) {
      return { startH: sh, startM: sm, endH: eh, endM: em };
    }
  } catch {
    // fallback below
  }
  return { startH: 8, startM: 0, endH: 21, endM: 30 };
}

export function isInDaytimeWindow(
  hour: number,
  minute: number,
  win: { startH: number; startM: number; endH: number; endM: number }
): boolean {
  const cur = hour * 60 + minute;
  const lo = win.startH * 60 + win.startM;
  const hi = win.endH * 60 + win.endM;
  return cur >= lo && cur < hi;
}

/** Split an epoch-ms interval across local calendar days with exact DST duration handling. */
export function splitIntervalByLocalDay(
  startMs: number,
  endMs: number,
  tzName: string
): DaySegment[] {
  if (endMs <= startMs) return [];

  const startDate = getLocalParts(startMs, tzName).dateStr;
  const endDate = getLocalParts(endMs, tzName).dateStr;

  const segments: DaySegment[] = [];
  let curDate = startDate;

  while (curDate <= endDate) {
    const nextDate = addCalendarDays(curDate, 1);
    const dayStartMs = localMidnightMs(curDate, tzName);
    const nextDayStartMs = localMidnightMs(nextDate, tzName);

    const segStartMs = Math.max(startMs, dayStartMs);
    const segEndMs = Math.min(endMs, nextDayStartMs);
    const durMs = segEndMs - segStartMs;

    if (durMs > 0) {
      const dayLenH = (nextDayStartMs - dayStartMs) / 3_600_000;
      const startH = (segStartMs - dayStartMs) / 3_600_000;
      const endH = (segEndMs - dayStartMs) / 3_600_000;
      const scale = dayLenH > 0 ? 24 / dayLenH : 1;

      segments.push({
        date: curDate,
        start_h: Math.round(Math.max(0, Math.min(24, startH * scale)) * 10000) / 10000,
        end_h: Math.round(Math.max(0, Math.min(24, endH * scale)) * 10000) / 10000,
        dur_min: durMs / 60_000,
        start_ms: segStartMs,
        end_ms: segEndMs,
      });
    }

    curDate = nextDate;
  }

  return segments;
}
