import { Timestamp } from 'firebase/firestore';

const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parses a YYYY-MM-DD date input string as local noon to avoid UTC midnight
 * shifting the calendar date backward in negative UTC offsets (e.g. EST/PST).
 */
export const parseLocalDateInput = (dateStr: string): Date => {
  const match = DATE_ONLY_REGEX.exec(dateStr.trim());
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    return new Date(year, month - 1, day, 12, 0, 0);
  }
  return new Date(dateStr);
};

/**
 * Extracts YYYY-MM directly from a YYYY-MM-DD input string without timezone conversion.
 */
export const getMonthKeyFromDateInput = (dateStr: string): string => {
  const match = DATE_ONLY_REGEX.exec(dateStr.trim());
  if (match) {
    return `${match[1]}-${match[2]}`;
  }
  return toMonthKey(dateStr);
};

/**
 * Universal date converter.
 * Handles strings, numbers, Dates, and Firestore Timestamps safely.
 */
export const toDate = (value: string | number | Timestamp | Date | null | undefined): Date => {
  if (!value) return new Date();
  if (value instanceof Date) return value;
  if (typeof value === 'string') {
    if (DATE_ONLY_REGEX.test(value.trim())) {
      return parseLocalDateInput(value);
    }
    return new Date(value);
  }
  if (typeof value === 'number') return new Date(value);
  
  // Check for Firestore Timestamp (duck typing to avoid heavy import dependency if possible)
  if ((value as { toDate?: () => Date })?.toDate && typeof (value as { toDate?: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate();
  }
  return new Date();
};

/**
 * Formats a date (or today if omitted) as a local YYYY-MM-DD string for <input type="date">.
 */
export const getLocalDateInputValue = (
  value?: string | number | Timestamp | Date | null
): string => {
  if (typeof value === 'string' && DATE_ONLY_REGEX.test(value.trim())) {
    return value.trim();
  }
  const d = value ? toDate(value) : new Date();
  if (isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const toISOString = (value: string | Timestamp | Date): string => {
  return toDate(value).toISOString();
};

/**
 * Returns YYYY-MM string for grouping
 */
export const toMonthKey = (value: string | Timestamp | Date): string => {
  if (typeof value === 'string') {
    const match = DATE_ONLY_REGEX.exec(value.trim());
    if (match) {
      return `${match[1]}-${match[2]}`;
    }
  }
  const date = toDate(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
};

/**
 * Formats date for display (e.g. "Jan 1, 2025")
 */
export const formatDisplayDate = (value: string | Timestamp | Date): string => {
  return toDate(value).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
};
