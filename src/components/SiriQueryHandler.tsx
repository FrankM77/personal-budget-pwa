import { useEffect, useRef } from 'react';
import { doc, deleteDoc, getDoc, getDocFromServer, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useBudgetStore } from '../stores/budgetStore';
import { useAuthStore } from '../stores/authStore';
import { useSiriStore } from '../stores/siriStore';
import { parseSiriQuery } from '../services/SiriService';
import logger from '../utils/logger';

/**
 * Checks Firestore for a pending Siri query (stored by the Cloud Function
 * when the Siri Shortcut calls "Get Contents of URL").
 *
 * Writes the pending intent directly into Zustand state (`useSiriStore`,
 * persisted to localStorage) instead of relying on window event timing.
 * Defers deleting the Firestore intent doc until AddTransactionView has
 * actually mounted and hydrated the form.
 */
export const SiriQueryHandler: React.FC = () => {
  const envelopes = useBudgetStore((s) => s.envelopes);
  const transactions = useBudgetStore((s) => s.transactions);
  const appSettings = useBudgetStore((s) => s.appSettings);
  const isInitialized = useAuthStore((s) => s.isInitialized);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  const isProcessing = useRef(false);
  const processedTimestamps = useRef<Set<number>>(new Set());

  // Use refs to avoid re-subscribing on every store update
  const envelopesRef = useRef(envelopes);
  envelopesRef.current = envelopes;
  const transactionsRef = useRef(transactions);
  transactionsRef.current = transactions;

  const siriToken = appSettings?.siriToken;

  useEffect(() => {
    const logDebug = useSiriStore.getState().addDebugEvent;

    if (!siriToken || !isInitialized || !isAuthenticated) {
      logDebug(
        `waiting: token=${siriToken ? 'yes' : 'no'} init=${isInitialized} auth=${isAuthenticated}`
      );
      return;
    }

    let isCancelled = false;
    let foundQueryThisMount = false;
    let unsubscribeSnapshot: (() => void) | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempts = 0;
    const retryTimers: ReturnType<typeof setTimeout>[] = [];

    const docRef = doc(db, 'siriQueries', siriToken);

    logDebug(`ready: online=${typeof navigator !== 'undefined' ? navigator.onLine : true}, envs=${envelopesRef.current.length}`);

    const processQueryData = async (
      data: { query?: string; timestamp?: number; consumed?: boolean },
      sourceLabel: string
    ) => {
      if (!data?.query || data.consumed || isProcessing.current) return;

      const ts = data.timestamp || 0;
      if (ts && processedTimestamps.current.has(ts)) return;

      // Check if the query is fresh (less than 2 minutes old)
      const age = Date.now() - ts;
      if (age > 120000) {
        logDebug(`${sourceLabel}: stale (${Math.round(age / 1000)}s old), deleting`);
        try {
          await deleteDoc(docRef);
        } catch (err) {
          logger.error('Failed to cleanup stale Siri query', err);
        }
        return;
      }

      foundQueryThisMount = true;
      isProcessing.current = true;
      if (ts) processedTimestamps.current.add(ts);

      logDebug(`${sourceLabel}: received "${data.query.slice(0, 32)}" (${Math.round(age / 1000)}s old)`);

      const intentId = `fs-${ts || Date.now()}-${data.query}`;
      const setPendingIntent = useSiriStore.getState().setPendingIntent;

      // Immediately publish pending intent so App.tsx opens AddTransactionView right away
      // (showing the "Parsing voice input..." banner instead of leaving the user on the home screen).
      setPendingIntent({
        id: intentId,
        rawQuery: data.query,
        pendingDocToken: siriToken,
        source: 'firestore',
        isParsing: true,
        timestamp: ts || Date.now(),
      });

      try {
        // Wait for envelopes to load if needed before parsing
        if (envelopesRef.current.length === 0) {
          for (let i = 0; i < 20; i++) {
            await new Promise(r => setTimeout(r, 250));
            if (envelopesRef.current.length > 0) break;
          }
        }

        const result = await parseSiriQuery(data.query, envelopesRef.current, transactionsRef.current);

        logDebug(`parsed: amt=${result.amount ?? 'null'} merch=${result.merchant ?? 'null'}`);

        // Publish parsed payload into Zustand state + localStorage.
        // AddTransactionView hydrates reactively from this state and deletes the Firestore doc on Save/Cancel.
        setPendingIntent({
          id: intentId,
          rawQuery: data.query,
          parsedData: result,
          pendingDocToken: siriToken,
          source: 'firestore',
          isParsing: false,
          timestamp: ts || Date.now(),
        });
      } catch (error) {
        if (ts) processedTimestamps.current.delete(ts);
        const msg = error instanceof Error ? error.message : String(error);
        logDebug(`parse error: ${msg}`);
        logger.error('🎙️ Siri: Error processing query:', error);
        // Clear parsing flag so AddTransactionView isn't stuck on the loading banner
        setPendingIntent({
          id: intentId,
          rawQuery: data.query,
          pendingDocToken: siriToken,
          source: 'firestore',
          isParsing: false,
          timestamp: ts || Date.now(),
        });
      } finally {
        isProcessing.current = false;
      }
    };

    // 1. Direct server check (for cold starts & app resume — bypasses potentially empty local cache)
    const checkImmediately = async (label = 'check') => {
      if (isCancelled) return;
      try {
        let snapshot;
        try {
          snapshot = await getDocFromServer(docRef);
        } catch (serverErr) {
          const msg = serverErr instanceof Error ? serverErr.message : String(serverErr);
          logDebug(`${label}: server err (${msg.slice(0, 48)}), trying cache`);
          snapshot = await getDoc(docRef);
        }
        if (snapshot.exists()) {
          await processQueryData(snapshot.data(), label);
        } else {
          logDebug(`${label}: doc not found`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logDebug(`${label}: failed (${msg.slice(0, 56)})`);
        logger.error('🎙️ Siri: Initial check failed:', err);
      }
    };

    // 2. Real-time listener with automatic reconnect if cold-start auth/App Check causes a transient error
    const attachSnapshotListener = () => {
      if (isCancelled) return;
      unsubscribeSnapshot?.();
      unsubscribeSnapshot = onSnapshot(
        docRef,
        async (snapshot) => {
          reconnectAttempts = 0;
          if (!snapshot.exists()) return;
          await processQueryData(snapshot.data(), 'snapshot');
        },
        (error) => {
          const msg = error instanceof Error ? error.message : String(error);
          logDebug(`snapshot err: ${msg.slice(0, 56)}`);
          logger.error('🎙️ Siri: Error listening for queries:', error);

          if (!isCancelled && reconnectAttempts < 3) {
            reconnectAttempts += 1;
            const delay = reconnectAttempts * 1500;
            reconnectTimer = setTimeout(() => {
              logDebug(`snapshot reconnect #${reconnectAttempts}`);
              attachSnapshotListener();
              void checkImmediately(`retry-${reconnectAttempts}`);
            }, delay);
          }
        }
      );
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void checkImmediately('resume');
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    attachSnapshotListener();
    void checkImmediately('boot');

    // Cold-start safety retries in case iOS networking, auth token, or Shortcut HTTP write
    // finishes slightly after initial mount.
    [1200, 3000].forEach((delayMs, idx) => {
      const t = setTimeout(() => {
        if (!isCancelled && !foundQueryThisMount && !isProcessing.current) {
          void checkImmediately(`boot+${delayMs}ms-${idx + 1}`);
        }
      }, delayMs);
      retryTimers.push(t);
    });

    return () => {
      isCancelled = true;
      unsubscribeSnapshot?.();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      retryTimers.forEach(clearTimeout);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [siriToken, isInitialized, isAuthenticated]);

  return null;
};
