import { describe, expect, it } from 'vitest';
import { isOpen, nextOpening, slotsFor } from '../src/shared/hours';

// Kazakhstan is UTC+5. 2026-12-02 is a Wednesday.
const kz = (local: string) => new Date(`${local}:00+05:00`);
const everyDay = [true, true, true, true, true, true, true];

describe('opening hours (Kazakhstan time)', () => {
  const day = { open: '10:00', close: '22:00', days: everyDay };

  it('is open between opening and closing time', () => {
    expect(isOpen(day, kz('2026-12-02T09:59'))).toBe(false);
    expect(isOpen(day, kz('2026-12-02T10:00'))).toBe(true);
    expect(isOpen(day, kz('2026-12-02T21:59'))).toBe(true);
    expect(isOpen(day, kz('2026-12-02T22:00'))).toBe(false);
  });

  it('handles work past midnight on the day it opened', () => {
    const night = { open: '18:00', close: '03:00', days: [true, true, true, true, true, false, false] };
    expect(isOpen(night, kz('2026-12-02T23:30'))).toBe(true); // Wednesday evening
    expect(isOpen(night, kz('2026-12-03T02:30'))).toBe(true); // Wednesday's shift goes on
    expect(isOpen(night, kz('2026-12-03T03:00'))).toBe(false);
    expect(isOpen(night, kz('2026-12-06T19:00'))).toBe(false); // Saturday off
    expect(isOpen(night, kz('2026-12-05T01:00'))).toBe(true); // Friday's shift spills into Saturday
  });

  it('is closed on days off and tells when it opens next', () => {
    const weekdays = { ...day, days: [true, true, true, true, true, false, false] };
    expect(isOpen(weekdays, kz('2026-12-05T12:00'))).toBe(false); // Saturday
    expect(nextOpening(weekdays, kz('2026-12-05T12:00'))).toBe('2026-12-07T10:00'); // Monday
    expect(nextOpening(day, kz('2026-12-02T23:00'))).toBe('2026-12-03T10:00');
    expect(nextOpening(day, kz('2026-12-02T08:00'))).toBe('2026-12-02T10:00');
    expect(nextOpening({ ...day, days: [false, false, false, false, false, false, false] }, kz('2026-12-02T08:00'))).toBeNull();
  });

  it('offers half-hour times from now plus cooking time up to closing, today and tomorrow', () => {
    const slots = slotsFor(day, kz('2026-12-02T19:10'), 60);
    expect(slots.slice(0, 4)).toEqual(['2026-12-02T20:30', '2026-12-02T21:00', '2026-12-02T21:30', '2026-12-02T22:00']);
    // Tomorrow starts once the kitchen has had the cooking time after opening.
    expect(slots[4]).toBe('2026-12-03T11:00');
    expect(slots.at(-1)).toBe('2026-12-03T22:00');
    expect(slots.every((s) => /T\d{2}:(00|30)$/.test(s))).toBe(true);
  });

  it('offers times after midnight for a night shift', () => {
    const night = { open: '18:00', close: '02:00', days: everyDay };
    const slots = slotsFor(night, kz('2026-12-02T23:40'), 30);
    expect(slots.slice(0, 4)).toEqual(['2026-12-03T00:30', '2026-12-03T01:00', '2026-12-03T01:30', '2026-12-03T02:00']);
    expect(slots).toContain('2026-12-03T18:30');
  });
});
