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
    if (!siriToken || !isInitialized || !isAuthenticated) return;

    const docRef = doc(db, 'siriQueries', siriToken);

    const processQueryData = async (data: { query?: string; timestamp?: number; consumed?: boolean }) => {
      if (!data?.query || data.consumed || isProcessing.current) return;

      const ts = data.timestamp || 0;
      if (ts && processedTimestamps.current.has(ts)) return;

      // Check if the query is fresh (less than 2 minutes old)
      const age = Date.now() - ts;
      if (age > 120000) {
        try {
          await deleteDoc(docRef);
        } catch (err) {
          logger.error('Failed to cleanup stale Siri query', err);
        }
        return;
      }

      isProcessing.current = true;
      if (ts) processedTimestamps.current.add(ts);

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

        // Publish parsed payload into Zustand state + localStorage.
        // AddTransactionView hydrates reactively from this state and then deletes the Firestore doc.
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
    const checkImmediately = async () => {
      try {
        let snapshot;
        try {
          snapshot = await getDocFromServer(docRef);
        } catch {
          snapshot = await getDoc(docRef);
        }
        if (snapshot.exists()) {
          await processQueryData(snapshot.data());
        }
      } catch (err) {
        logger.error('🎙️ Siri: Initial check failed:', err);
      }
    };

    // 2. Real-time listener (for warm starts while app is open)
    const unsubscribe = onSnapshot(
      docRef,
      async (snapshot) => {
        if (!snapshot.exists()) return;
        await processQueryData(snapshot.data());
      },
      (error) => {
        logger.error('🎙️ Siri: Error listening for queries:', error);
      }
    );

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void checkImmediately();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    void checkImmediately();

    return () => {
      unsubscribe();
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [siriToken, isInitialized, isAuthenticated]);

  return null;
};
