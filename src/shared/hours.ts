/**
 * Opening hours in Kazakhstan time (UTC+5). A shift belongs to the day it opens: "18:00–03:00" on Friday
 * runs into Saturday night. Times offered to customers are on the half hour.
 */
export interface HoursLike {
  open: string;
  close: string;
  /** Monday first. */
  days: boolean[];
}

const KZ_OFFSET_MIN = 5 * 60;
const DAY = 24 * 60;
const STEP = 30;

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** Minutes since the epoch in Kazakhstan wall-clock time. */
const kzMinutes = (d: Date) => Math.floor(d.getTime() / 60_000) + KZ_OFFSET_MIN;

/** "2026-12-02T19:30" (Kazakhstan wall clock) for Kazakhstan minutes since the epoch. */
export function formatKz(minutes: number): string {
  return new Date(minutes * 60_000).toISOString().slice(0, 16);
}

/** Kazakhstan minutes since the epoch for "2026-12-02T19:30"; NaN when malformed. */
export function parseKz(local: string): number {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return Number.NaN;
  const t = Date.parse(`${local}:00Z`);
  return Number.isNaN(t) ? Number.NaN : t / 60_000;
}

/** Shifts (start, end in Kazakhstan minutes) that open from `fromDay` to `toDay` days after today. */
function shifts(h: HoursLike, now: Date, fromDay: number, toDay: number): [number, number][] {
  const today = Math.floor(kzMinutes(now) / DAY) * DAY;
  const open = toMin(h.open);
  let close = toMin(h.close);
  if (close <= open) close += DAY;
  const out: [number, number][] = [];
  for (let d = fromDay; d <= toDay; d++) {
    const dayStart = today + d * DAY;
    // 1970-01-01 was a Thursday: Monday-first index = (days since epoch + 3) mod 7.
    const weekday = (((Math.floor(dayStart / DAY) + 3) % 7) + 7) % 7;
    if (h.days[weekday]) out.push([dayStart + open, dayStart + close]);
  }
  return out;
}

export function isOpen(h: HoursLike, now: Date): boolean {
  const t = kzMinutes(now);
  return shifts(h, now, -1, 0).some(([a, b]) => t >= a && t < b);
}

/** When the next shift starts ("2026-12-03T10:00"), within a week; null when there are no working days. */
export function nextOpening(h: HoursLike, now: Date): string | null {
  const t = kzMinutes(now);
  const next = shifts(h, now, 0, 7).find(([a]) => a > t);
  return next ? formatKz(next[0]) : null;
}

/**
 * Times a customer can choose for a later order, today and tomorrow: on the half hour, no earlier than
 * `leadMinutes` from now and from the start of the shift, up to its end.
 */
export function slotsFor(h: HoursLike, now: Date, leadMinutes: number): string[] {
  const t = kzMinutes(now);
  const out: string[] = [];
  for (const [a, b] of shifts(h, now, -1, 1)) {
    const from = Math.max(a + leadMinutes, t + leadMinutes);
    for (let s = Math.ceil(from / STEP) * STEP; s <= b; s += STEP) out.push(formatKz(s));
  }
  return [...new Set(out)].sort();
}
