import { create } from 'zustand';
import type { ParsedTransaction } from '../utils/smartTransactionParser';
import logger from '../utils/logger';

export interface PendingSiriIntent {
  id: string;
  rawQuery?: string;
  parsedData?: ParsedTransaction;
  pendingDocToken?: string;
  source: 'firestore' | 'url' | 'localStorage';
  isParsing?: boolean;
  timestamp: number;
}

const STORAGE_KEY = 'pendingSiriIntent';
const LEGACY_QUERY_KEY = 'siriQuery';
const LEGACY_TIMESTAMP_KEY = 'siriQueryTimestamp';
const INTENT_TTL_MS = 120000; // 2 minutes

function readStoredIntent(): PendingSiriIntent | null {
  if (typeof window === 'undefined') return null;

  try {
    // 1. Check structured pendingSiriIntent in localStorage
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PendingSiriIntent;
      if (parsed && typeof parsed.timestamp === 'number' && Date.now() - parsed.timestamp < INTENT_TTL_MS) {
        return parsed;
      }
      localStorage.removeItem(STORAGE_KEY);
    }

    // 2. Check legacy siriQuery written by public/siri.html
    const legacyQuery = localStorage.getItem(LEGACY_QUERY_KEY);
    const legacyTs = Number(localStorage.getItem(LEGACY_TIMESTAMP_KEY) || '0');
    if (legacyQuery && legacyQuery.trim().length > 0 && Date.now() - legacyTs < INTENT_TTL_MS) {
      return {
        id: `ls-${legacyTs}-${legacyQuery.trim()}`,
        rawQuery: legacyQuery.trim(),
        source: 'localStorage',
        isParsing: false,
        timestamp: legacyTs || Date.now(),
      };
    }
  } catch (error) {
    logger.error('🎙️ Siri: Failed to read pending intent from localStorage:', error);
  }

  return null;
}

function readUrlQuery(): string | null {
  if (typeof window === 'undefined') return null;

  try {
    const searchParams = new URLSearchParams(window.location.search);
    const fromSearch = searchParams.get('query');
    if (fromSearch && fromSearch.trim().length > 0) {
      return fromSearch.trim();
    }

    if (window.location.hash.includes('?')) {
      const hashQueryPart = window.location.hash.slice(window.location.hash.indexOf('?') + 1);
      const fromHash = new URLSearchParams(hashQueryPart).get('query');
      if (fromHash && fromHash.trim().length > 0) {
        return fromHash.trim();
      }
    }
  } catch (error) {
    logger.error('🎙️ Siri: Failed to read URL query param:', error);
  }

  return null;
}

function persistIntent(intent: PendingSiriIntent | null) {
  if (typeof window === 'undefined') return;
  try {
    if (intent) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(intent));
    } else {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(LEGACY_QUERY_KEY);
      localStorage.removeItem(LEGACY_TIMESTAMP_KEY);
    }
  } catch (error) {
    logger.error('🎙️ Siri: Failed to persist pending intent:', error);
  }
}

function buildInitialIntent(): PendingSiriIntent | null {
  const urlQuery = readUrlQuery();
  if (urlQuery) {
    const now = Date.now();
    const intent: PendingSiriIntent = {
      id: `url-${now}-${urlQuery}`,
      rawQuery: urlQuery,
      source: 'url',
      isParsing: false,
      timestamp: now,
    };
    persistIntent(intent);
    return intent;
  }

  return readStoredIntent();
}

interface SiriStoreState {
  pendingIntent: PendingSiriIntent | null;
  debugLog: string[];
  setPendingIntent: (intent: PendingSiriIntent) => void;
  captureIncomingIntent: () => void;
  clearPendingIntent: () => void;
  addDebugEvent: (message: string) => void;
  clearDebugLog: () => void;
}

export const useSiriStore = create<SiriStoreState>((set, get) => ({
  // Synchronously capture URL ?query= or localStorage handoff before any auth redirect or route transition runs
  pendingIntent: buildInitialIntent(),
  debugLog: [],

  addDebugEvent: (message) => {
    const time = new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const entry = `[${time}] ${message}`;
    set((state) => ({
      debugLog: [...state.debugLog.slice(-14), entry],
    }));
  },

  clearDebugLog: () => set({ debugLog: [] }),

  setPendingIntent: (intent) => {
    persistIntent(intent);
    set({ pendingIntent: intent });
  },

  captureIncomingIntent: () => {
    const urlQuery = readUrlQuery();
    if (urlQuery) {
      const existing = get().pendingIntent;
      if (existing?.rawQuery === urlQuery) return;
      const now = Date.now();
      const intent: PendingSiriIntent = {
        id: `url-${now}-${urlQuery}`,
        rawQuery: urlQuery,
        source: 'url',
        isParsing: false,
        timestamp: now,
      };
      persistIntent(intent);
      set({ pendingIntent: intent });
      return;
    }

    const stored = readStoredIntent();
    if (stored) {
      const existing = get().pendingIntent;
      if (existing?.id === stored.id && existing?.parsedData === stored.parsedData) return;
      persistIntent(stored);
      set({ pendingIntent: stored });
    }
  },

  clearPendingIntent: () => {
    persistIntent(null);
    // Also clean up any legacy sessionStorage keys from prior versions
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.removeItem('siriParsedData');
        sessionStorage.removeItem('siriQuery');
        sessionStorage.removeItem('siriRawQuery');
        sessionStorage.removeItem('siriPendingModal');
        sessionStorage.removeItem('siriPendingDocToken');
      } catch {
        // Ignore storage cleanup errors
      }
    }
    set({ pendingIntent: null });
  },
}));
