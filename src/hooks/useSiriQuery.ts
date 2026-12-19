import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useBudgetStore } from '../stores/budgetStore';
import { useAuthStore } from '../stores/authStore';
import { parseSiriQuery } from '../services/SiriService';
import type { ParsedTransaction } from '../utils/smartTransactionParser';
import logger from '../utils/logger';

/**
 * Hook that detects a `?query=` search parameter in the URL,
 * parses it using the Siri service (AI + regex fallback),
 * and returns pre-filled transaction data.
 *
 * Waits for auth initialization and envelope hydration before parsing,
 * and only clears the URL `?query=` parameter once AddTransactionView calls
 * `markQueryHydrated()` after pre-filling the form.
 */
export function useSiriQuery() {
  const [searchParams, setSearchParams] = useSearchParams();
  const envelopes = useBudgetStore((s) => s.envelopes);
  const transactions = useBudgetStore((s) => s.transactions);
  const isLoading = useBudgetStore((s) => s.isLoading);
  const isInitialized = useAuthStore((s) => s.isInitialized);

  const [parsedData, setParsedData] = useState<ParsedTransaction | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [siriQuery, setSiriQuery] = useState<string | null>(null);

  const processedQueryRef = useRef<string | null>(null);

  const query = searchParams.get('query');

  useEffect(() => {
    if (!query || query.trim().length === 0 || query === processedQueryRef.current) {
      return;
    }

    // Wait for auth + envelopes to be hydrated before parsing
    if (!isInitialized || isLoading || envelopes.length === 0) {
      return;
    }

    processedQueryRef.current = query;
    setSiriQuery(query);
    setIsParsing(true);

    parseSiriQuery(query, envelopes, transactions)
      .then((result) => {
        setParsedData(result);
      })
      .catch((error) => {
        logger.error('🎙️ Siri: Parse failed:', error);
        setParsedData(null);
      })
      .finally(() => {
        setIsParsing(false);
      });
  }, [query, envelopes, transactions, isLoading, isInitialized]);

  // Clear `?query=` from URL ONLY after AddTransactionView has hydrated the form
  const markQueryHydrated = useCallback(() => {
    if (searchParams.has('query')) {
      const newParams = new URLSearchParams(searchParams);
      newParams.delete('query');
      setSearchParams(newParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const clearParsedData = useCallback(() => {
    setParsedData(null);
    setSiriQuery(null);
    markQueryHydrated();
  }, [markQueryHydrated]);

  return {
    parsedData,
    isParsing,
    siriQuery,
    clearParsedData,
    markQueryHydrated,
  };
}
