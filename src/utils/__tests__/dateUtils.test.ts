import { describe, it, expect } from 'vitest';
import {
  parseLocalDateInput,
  getMonthKeyFromDateInput,
  getLocalDateInputValue,
  toMonthKey,
} from '../dateUtils';

describe('dateUtils timezone safety', () => {
  it('parses Dec 1 (YYYY-MM-DD) as Dec 1 in local time, never shifting to Nov 30', () => {
    const parsed = parseLocalDateInput('2026-12-01');
    expect(parsed.getFullYear()).toBe(2026);
    expect(parsed.getMonth()).toBe(11); // 0-indexed December
    expect(parsed.getDate()).toBe(1);
    expect(parsed.getHours()).toBe(12);
  });

  it('extracts 2026-12 month key from 2026-12-01 without budget mismatch', () => {
    expect(getMonthKeyFromDateInput('2026-12-01')).toBe('2026-12');
    expect(toMonthKey('2026-12-01')).toBe('2026-12');
    expect(toMonthKey(parseLocalDateInput('2026-12-01').toISOString())).toBe('2026-12');
  });

  it('round-trips a local noon ISO string back to the exact same YYYY-MM-DD input value', () => {
    const iso = parseLocalDateInput('2026-12-01').toISOString();
    expect(getLocalDateInputValue(iso)).toBe('2026-12-01');
  });
});
