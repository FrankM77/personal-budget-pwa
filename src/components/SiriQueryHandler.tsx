import { useEffect, useRef } from 'react';
import { doc, deleteDoc, getDoc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useBudgetStore } from '../stores/budgetStore';
import { useAuthStore } from '../stores/authStore';
import { parseSiriQuery } from '../services/SiriService';
import logger from '../utils/logger';

/**
 * Checks Firestore for a pending Siri query (stored by the Cloud Function
 * when the Siri Shortcut calls "Get Contents of URL").
 *
 * Waits for auth initialization, stores parsed data in sessionStorage, and
 * defers deleting the Firestore intent until AddTransactionView has actually
 * mounted and hydrated the form (preventing cold-start lazy-load race conditions).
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

      try {
        // Wait for envelopes to load if needed before parsing
        if (envelopesRef.current.length === 0) {
          for (let i = 0; i < 20; i++) {
            await new Promise(r => setTimeout(r, 250));
            if (envelopesRef.current.length > 0) break;
          }
        }

        const result = await parseSiriQuery(data.query, envelopesRef.current, transactionsRef.current);

        // Persist parsed payload + pending token in sessionStorage BEFORE opening lazy modal.
        // AddTransactionView will clear sessionStorage and delete the Firestore doc only AFTER
        // it mounts and hydrates the form.
        sessionStorage.setItem('siriParsedData', JSON.stringify(result));
        sessionStorage.setItem('siriQuery', data.query);
        sessionStorage.setItem('siriPendingModal', '1');
        sessionStorage.setItem('siriPendingDocToken', siriToken);

        window.dispatchEvent(new CustomEvent('open-add-transaction-modal'));
        window.dispatchEvent(new CustomEvent('siri-query-ready'));
      } catch (error) {
        if (ts) processedTimestamps.current.delete(ts);
        logger.error('🎙️ Siri: Error processing query:', error);
      } finally {
        isProcessing.current = false;
      }
    };

    // 1. Initial check (for cold starts)
    const checkImmediately = async () => {
      try {
        const snapshot = await getDoc(docRef);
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

    void checkImmediately();

    return () => {
      unsubscribe();
    };
  }, [siriToken, isInitialized, isAuthenticated]);

  return null;
};
