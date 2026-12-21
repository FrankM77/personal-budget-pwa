import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Filter, Search, X } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion'; 
import type { QueryDocumentSnapshot, DocumentData } from 'firebase/firestore';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../stores/budgetStore';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore'; 
import { budgetService, type TransactionPaginationFilters } from '../services/budgetService';
import { getLocalDateInputValue } from '../utils/dateUtils';
import { SwipeableRow } from '../components/ui/SwipeableRow'; 
import EnvelopeTransactionRow from '../components/EnvelopeTransactionRow';
import TransactionModal from '../components/modals/TransactionModal';
import type { Transaction } from '../models/types';
import logger from '../utils/logger';

export const TransactionHistoryView: React.FC = () => {
  const navigate = useNavigate();
  // Added deleteTransaction to the destructuring
  const { 
    transactions, 
    envelopes, 
    updateTransaction, 
    deleteTransaction, 
    currentMonth, 
    appSettings,
    isLoading 
  } = useBudgetStore(
    useShallow((s) => ({
      transactions: s.transactions,
      envelopes: s.envelopes,
      updateTransaction: s.updateTransaction,
      deleteTransaction: s.deleteTransaction,
      currentMonth: s.currentMonth,
      appSettings: s.appSettings,
      isLoading: s.isLoading,
    }))
  );
  const currentUser = useAuthStore((s) => s.currentUser);
  const showToast = useToastStore((s) => s.showToast);

  // Cursor-paginated "All Time" history kept in component-local state (never persisted to localStorage)
  const PAGE_SIZE = 50;
  const DATE_RANGE_SAFETY_LIMIT = 1000;
  const [paginatedTransactions, setPaginatedTransactions] = useState<Transaction[]>([]);
  const [paginationCursor, setPaginationCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMorePages, setHasMorePages] = useState(false);
  const [isLoadingPage, setIsLoadingPage] = useState(false);
  const [isSearchingAllHistory, setIsSearchingAllHistory] = useState(false);
  const [isFullHistoryLoaded, setIsFullHistoryLoaded] = useState(false);
  const activeQueryIdRef = useRef(0);

  // --- 1. Filter State (Matching Swift @State) ---
  const [showFilters, setShowFilters] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [selectedEnvelopeId, setSelectedEnvelopeId] = useState<string>('all');
  const [selectedType, setSelectedType] = useState<'All' | 'Income' | 'Expense' | 'Transfer'>('All');
  const [showReconciledOnly, setShowReconciledOnly] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState<string>('all'); 
  const [showAllTime, setShowAllTime] = useState(false);
  const [selectedPaymentMethodId, setSelectedPaymentMethodId] = useState<string>('all');
  const [isDateFilterActive, setIsDateFilterActive] = useState(false);
  // Default Dates: Start = 1 month ago, End = Today (local timezone)
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return getLocalDateInputValue(d);
  });
  const [endDate, setEndDate] = useState(() => getLocalDateInputValue());

  const activeServerFilters = useMemo<TransactionPaginationFilters>(() => {
    const filters: TransactionPaginationFilters = {};
    if (selectedEnvelopeId !== 'all') filters.envelopeId = selectedEnvelopeId;
    if (isDateFilterActive) {
      if (startDate) filters.startDate = startDate;
      if (endDate) filters.endDate = endDate;
    }
    return filters;
  }, [selectedEnvelopeId, isDateFilterActive, startDate, endDate]);

  const clearPaginatedBuffer = useCallback(() => {
    activeQueryIdRef.current += 1;
    setPaginatedTransactions([]);
    setPaginationCursor(null);
    setHasMorePages(false);
    setIsFullHistoryLoaded(false);
    setIsLoadingPage(false);
    setIsSearchingAllHistory(false);
  }, []);

  const loadTransactionPage = useCallback(async (reset = false) => {
    if (!currentUser) return;
    const queryId = ++activeQueryIdRef.current;
    setIsLoadingPage(true);
    try {
      const cursor = reset ? null : paginationCursor;
      // Bounded date ranges (7d/30d/90d or custom From/To) load the full range in one query
      // up to DATE_RANGE_SAFETY_LIMIT; unfiltered and envelope-only All Time stay at 50/page.
      const effectivePageSize = isDateFilterActive ? DATE_RANGE_SAFETY_LIMIT : PAGE_SIZE;
      const page = await budgetService.getTransactionsPaginated(
        currentUser.id,
        effectivePageSize,
        cursor,
        activeServerFilters
      );
      if (queryId !== activeQueryIdRef.current) return; // Stale response after filter/mode switch

      setPaginatedTransactions((prev) => {
        const merged = new Map<string, Transaction>();
        if (!reset) {
          prev.forEach((t) => merged.set(t.id, t));
        }
        page.transactions.forEach((t) => merged.set(t.id, t));
        return Array.from(merged.values());
      });
      setPaginationCursor(page.lastDoc);
      setHasMorePages(page.hasMore);
      if (reset) setIsFullHistoryLoaded(false);
    } catch (err) {
      if (queryId !== activeQueryIdRef.current) return;
      logger.error('Failed to load paginated transaction history:', err);
      showToast('Failed to load transaction history', 'error');
    } finally {
      if (queryId === activeQueryIdRef.current) {
        setIsLoadingPage(false);
      }
    }
  }, [currentUser, paginationCursor, activeServerFilters, isDateFilterActive, showToast]);

  // Explicit opt-in: fetch full history into component-local state ONLY when user taps "Search all history"
  const handleSearchAllHistory = useCallback(async () => {
    if (!currentUser || isSearchingAllHistory || isFullHistoryLoaded) return;
    const queryId = ++activeQueryIdRef.current;
    setIsSearchingAllHistory(true);
    try {
      const allTxs = await budgetService.getTransactions(currentUser.id);
      if (queryId !== activeQueryIdRef.current) return;
      setPaginatedTransactions(allTxs);
      setPaginationCursor(null);
      setHasMorePages(false);
      setIsFullHistoryLoaded(true);
    } catch (err) {
      if (queryId !== activeQueryIdRef.current) return;
      logger.error('Failed to load full transaction history for search:', err);
      showToast('Failed to load full history', 'error');
    } finally {
      if (queryId === activeQueryIdRef.current) {
        setIsSearchingAllHistory(false);
      }
    }
  }, [currentUser, isSearchingAllHistory, isFullHistoryLoaded, showToast]);

  // Re-query page 1 from Firestore whenever All Time is enabled or server-side filters change
  useEffect(() => {
    if (!showAllTime) {
      clearPaginatedBuffer();
      return;
    }
    void loadTransactionPage(true);
    // Intentionally exclude loadTransactionPage (cursor changes on Load More should not re-reset page 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAllTime, activeServerFilters, currentUser?.id]);

  // Discard in-flight/local archive state on unmount
  useEffect(() => {
    return () => {
      activeQueryIdRef.current += 1;
    };
  }, []);

  // --- 2. Editing State ---
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [editingSplitTransactions, setEditingSplitTransactions] = useState<Transaction[]>([]);

  // In All Time mode, render strictly the cursor-paginated pages (only overlaying live
  // Zustand edits for IDs already in those pages so older piggybank/cached txs don't bleed in).
  const sourceTransactions = useMemo(() => {
    if (!showAllTime) return transactions;
    const storeById = new Map<string, Transaction>();
    transactions.forEach((t) => storeById.set(t.id, t));
    return paginatedTransactions.map((t) => storeById.get(t.id) ?? t);
  }, [showAllTime, transactions, paginatedTransactions]);

  // Available YYYY-MM months derived from loaded transactions (for month filter dropdown)
  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    sourceTransactions.forEach(t => { if (t.month) months.add(t.month); });
    return Array.from(months).sort().reverse();
  }, [sourceTransactions]);

  // Count of active filters (drives badge on Filter button)
  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (searchText) count++;
    if (selectedEnvelopeId !== 'all') count++;
    if (selectedType !== 'All') count++;
    if (selectedPaymentMethodId !== 'all') count++;
    if (selectedMonth !== 'all') count++;
    if (isDateFilterActive) count++;
    if (showReconciledOnly) count++;
    return count;
  }, [searchText, selectedEnvelopeId, selectedType, selectedPaymentMethodId, selectedMonth, isDateFilterActive, showReconciledOnly]);

  const clearAllFilters = () => {
    setSearchText('');
    setSelectedEnvelopeId('all');
    setSelectedType('All');
    setShowReconciledOnly(false);
    setSelectedMonth('all');
    setSelectedPaymentMethodId('all');
    setIsDateFilterActive(false);
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    setStartDate(getLocalDateInputValue(d));
    setEndDate(getLocalDateInputValue());
  };

  // --- 3. The Filter Logic (Matching Swift Computed Property) ---
  const filteredTransactions = useMemo(() => {
    if (import.meta.env.DEV) {
      logger.log('🔍 Filtering transactions:', {
        totalTransactions: sourceTransactions.length,
        showAllTime,
        currentMonth
      });
    }
    
    // First filter by month if not showing all time
    let filteredByMonth = sourceTransactions;
    if (!showAllTime) {
      filteredByMonth = sourceTransactions.filter(t => t.month === currentMonth || !t.month);
    }
    
    // Sanitize transactions - ensure dates are valid strings, convert if needed
    const sanitizedTransactions = filteredByMonth.map(t => {
      if (!t) return null;

      let dateStr = t.date;
      if (typeof t.date === 'number') {
        // Convert numeric date (legacy data) to ISO string
        // Assume it's Apple timestamp (seconds since 2001)
        const APPLE_EPOCH_OFFSET = 978307200;
        const jsTimestamp = (t.date + APPLE_EPOCH_OFFSET) * 1000;
        dateStr = new Date(jsTimestamp).toISOString();
      } else if (!t.date || typeof t.date !== 'string') {
        return null; // Skip invalid transactions
      }

      return { ...t, date: dateStr };
    }).filter(Boolean) as Transaction[];

    return sanitizedTransactions
      .filter((t) => {
        // 0. Filter out internal allocation transactions to declutter UI
        if (t.description === 'Budgeted' || t.description === 'Piggybank Contribution') {
          return false;
        }

        // 1. Search Text (Description, Merchant, Envelope Name, or Amount)
        if (searchText) {
          const searchLower = searchText.toLowerCase();
          const envName = envelopes.find(e => e.id === t.envelopeId)?.name.toLowerCase() || '';
          const amountStr = t.amount.toFixed(2);
          
          const matches = 
            t.description?.toLowerCase().includes(searchLower) ||
            (t.merchant?.toLowerCase().includes(searchLower) ?? false) ||
            envName.includes(searchLower) ||
            amountStr.includes(searchLower);
            
          if (!matches) return false;
        }

        // 2. Envelope Filter
        if (selectedEnvelopeId !== 'all' && t.envelopeId !== selectedEnvelopeId) {
          return false;
        }

        // 3. Type Filter
        if (selectedType !== 'All' && t.type !== selectedType) {
          return false;
        }

        // 4. Payment Method Filter
        if (selectedPaymentMethodId !== 'all' && (!t.paymentMethod || t.paymentMethod.id !== selectedPaymentMethodId)) {
          return false;
        }

        // 5. Date Range (Inclusive, local date)
        if (!t.date || typeof t.date !== 'string') {
          return false; // Skip transactions with invalid dates
        }
        const tDate = getLocalDateInputValue(t.date);
        
        // Only filter by date if enabled by user
        if (isDateFilterActive) { 
          if (tDate < startDate || tDate > endDate) {
            return false;
          }
        }

        // 6. Month Filter (YYYY-MM exact match — only relevant in all-time view)
        if (selectedMonth !== 'all' && t.month !== selectedMonth) {
          return false;
        }

        // 7. Reconciled Filter
        if (showReconciledOnly && !t.reconciled) {
          return false;
        }

        return true;
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [sourceTransactions, envelopes, searchText, selectedEnvelopeId, selectedType, selectedPaymentMethodId, startDate, endDate, showReconciledOnly, showAllTime, currentMonth, isDateFilterActive, selectedMonth]);

  if (import.meta.env.DEV) {
    logger.log('✅ Final filtered transactions:', filteredTransactions.length);
  }

  // Group split transactions: transactions sharing a splitGroupId appear as one row
  // with the total amount and a comma-separated list of envelope names
  type DisplayRow = {
    key: string; // unique key for React
    transaction: Transaction; // primary transaction (first in group, used for display)
    totalAmount: number; // sum of all split parts
    envelopeNames: string; // comma-separated envelope names
    splitTransactions: Transaction[]; // all transactions in the group
    isSplitGroup: boolean;
  };

  const displayRows: DisplayRow[] = useMemo(() => {
    const rows: DisplayRow[] = [];
    const processedSplitGroups = new Set<string>();

    for (const tx of filteredTransactions) {
      // If this transaction has a splitGroupId and we haven't processed this group yet
      if (tx.splitGroupId && !processedSplitGroups.has(tx.splitGroupId)) {
        processedSplitGroups.add(tx.splitGroupId);

        // Find ALL transactions in this split group (from the full filtered list)
        const groupTxs = filteredTransactions.filter(t => t.splitGroupId === tx.splitGroupId);
        const totalAmount = groupTxs.reduce((sum, t) => sum + t.amount, 0);
        const envNames = groupTxs
          .map(t => envelopes.find(e => e.id === t.envelopeId)?.name || 'Unknown')
          .join(', ');

        rows.push({
          key: `split-${tx.splitGroupId}`,
          transaction: tx,
          totalAmount,
          envelopeNames: envNames,
          splitTransactions: groupTxs,
          isSplitGroup: true,
        });
      } else if (tx.splitGroupId && processedSplitGroups.has(tx.splitGroupId)) {
        // Skip — already grouped
        continue;
      } else {
        // Regular (non-split) transaction
        const envName = envelopes.find(e => e.id === tx.envelopeId)?.name || 'Unknown Envelope';
        rows.push({
          key: tx.id,
          transaction: tx,
          totalAmount: tx.amount,
          envelopeNames: envName,
          splitTransactions: [tx],
          isSplitGroup: false,
        });
      }
    }

    return rows;
  }, [filteredTransactions, envelopes]);

  // Helper for Modal
  const activeEnvelope = editingTransaction 
    ? envelopes.find(e => e.id === editingTransaction.envelopeId) 
    : null;

  const handleReconcile = (transaction: Transaction) => {
    const updatedTx = { ...transaction, reconciled: !transaction.reconciled };
    updateTransaction(updatedTx);
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-black pb-[calc(8rem+env(safe-area-inset-bottom))] transition-colors duration-200">
      {/* --- Header --- */}
      <header className="bg-white dark:bg-black border-b dark:border-zinc-800 px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-3 sticky top-0 z-20 flex items-center justify-between shadow-sm">
        <div className="flex items-center">
          <button 
            onClick={() => navigate(-1)} 
            className="mr-3 text-gray-600 hover:text-gray-900 dark:text-zinc-400 dark:hover:text-white transition-colors"
          >
            <ArrowLeft size={24} />
          </button>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">All Transactions</h1>
        </div>
        
        {/* Filter Toggle Button */}
        <button 
          onClick={() => setShowFilters(!showFilters)}
          className={`relative p-2 rounded-full transition-colors ${
            showFilters 
              ? 'bg-blue-100 text-blue-600 dark:bg-blue-900/40 dark:text-blue-400' 
              : 'text-gray-400 dark:text-zinc-600 hover:bg-gray-100 dark:hover:bg-zinc-800'
          }`}
        >
          <Filter size={20} className={showFilters ? 'fill-current' : ''} />
          {activeFilterCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-blue-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center">
              {activeFilterCount}
            </span>
          )}
        </button>
      </header>

      {/* --- Month Selector and All Time Toggle --- */}
      <div className="px-4 py-2 bg-white dark:bg-zinc-900 border-b dark:border-zinc-800 flex justify-between items-center">
        <div className="text-sm font-medium text-gray-700 dark:text-zinc-300">
          {showAllTime ? 'Viewing: All Time' : `Month: ${currentMonth}`}
        </div>
        <button 
          onClick={() => {
            const newValue = !showAllTime;
            setShowAllTime(newValue);
            if (!newValue) {
              setSelectedMonth('all');
            }
          }}
          disabled={isLoading || isLoadingPage || isSearchingAllHistory}
          className={`text-sm px-3 py-1 rounded-md transition-colors ${
            showAllTime 
              ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300' 
              : 'bg-gray-100 text-gray-800 dark:bg-zinc-800 dark:text-zinc-300'
          } ${isLoading || isLoadingPage || isSearchingAllHistory ? 'opacity-50 cursor-not-allowed' : ''}`}
        >
          {isLoading || isLoadingPage || isSearchingAllHistory ? 'Loading...' : (showAllTime ? 'All Time' : 'Current Month Only')}
        </button>
      </div>

      {/* --- Quick Search Box (Always visible) --- */}
      <div className="px-4 py-3 bg-white dark:bg-zinc-900 border-b dark:border-zinc-800">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
          <input
            type="text"
            placeholder="Search transactions..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-gray-100 dark:bg-zinc-800 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none dark:text-white"
          />
          {searchText && (
            <button onClick={() => setSearchText('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400">
              <X size={16} />
            </button>
          )}
        </div>
        {/* Opt-in "Search all history" banner when free-text searching loaded All Time pages */}
        {showAllTime && searchText.trim().length > 0 && hasMorePages && !isFullHistoryLoaded && (
          <div className="mt-2 flex items-center justify-between gap-2 text-xs text-gray-500 dark:text-zinc-400 bg-gray-50 dark:bg-zinc-800/70 px-3 py-1.5 rounded-lg">
            <span>Searching latest {paginatedTransactions.length} loaded</span>
            <button
              type="button"
              onClick={() => void handleSearchAllHistory()}
              disabled={isSearchingAllHistory}
              className="font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
            >
              {isSearchingAllHistory ? 'Searching all history...' : 'Search all history'}
            </button>
          </div>
        )}
        {activeFilterCount > 0 && (
          <p className="text-xs text-gray-400 dark:text-zinc-500 mt-2">
            {isSearchingAllHistory
              ? 'Searching all history...'
              : `${displayRows.length} result${displayRows.length !== 1 ? 's' : ''} · ${activeFilterCount} filter${activeFilterCount !== 1 ? 's' : ''} active${showAllTime && isFullHistoryLoaded ? ' (all history)' : ''}`}
          </p>
        )}
      </div>

      {/* --- Collapsible Filter Panel --- */}
      <div 
        className={`overflow-hidden transition-all duration-300 ease-in-out bg-white dark:bg-zinc-900 border-b dark:border-zinc-800 ${
          showFilters ? 'max-h-[600px] opacity-100' : 'max-h-0 opacity-0'
        }`}
      >
        <div className="p-4 space-y-4">
          {/* Filter Panel Header */}
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-gray-400 dark:text-zinc-500 uppercase tracking-wider">Filters</span>
            {activeFilterCount > 0 && (
              <button onClick={clearAllFilters} className="text-xs text-blue-500 font-medium hover:text-blue-600 transition-colors">
                Clear All ({activeFilterCount})
              </button>
            )}
          </div>
          
          {/* Payment Method Filter */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-gray-500 uppercase">Payment Method</label>
            <select
              value={selectedPaymentMethodId}
              onChange={(e) => setSelectedPaymentMethodId(e.target.value)}
              className="w-full p-2 rounded-lg bg-gray-100 dark:bg-zinc-800 border-r-8 border-transparent text-sm dark:text-white outline-none"
            >
              <option value="all">All Payment Methods</option>
              {appSettings?.paymentSources?.map(card => (
                <option key={card.id} value={card.id}>
                  {card.name}
                </option>
              ))}
            </select>
          </div>

          {/* Envelope Picker */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-gray-500 uppercase">Envelope</label>
            <select
              value={selectedEnvelopeId}
              onChange={(e) => setSelectedEnvelopeId(e.target.value)}
              className="w-full p-2 rounded-lg bg-gray-100 dark:bg-zinc-800 border-r-8 border-transparent text-sm dark:text-white outline-none"
            >
              <option value="all">All Envelopes</option>
              {envelopes
                .sort((a, b) => a.name.localeCompare(b.name))
                .map(env => (
                <option key={env.id} value={env.id}>{env.name}</option>
              ))}
            </select>
          </div>

          {/* Segmented Control (Type) */}
          <div className="bg-gray-100 dark:bg-zinc-800 p-1 rounded-lg flex">
            {(['All', 'Income', 'Expense', 'Transfer'] as const).map((type) => (
              <button
                key={type}
                onClick={() => setSelectedType(type)}
                className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-all ${
                  selectedType === type
                    ? 'bg-white dark:bg-zinc-700 text-gray-900 dark:text-white shadow-sm'
                    : 'text-gray-500 dark:text-zinc-500 hover:text-gray-700'
                }`}
              >
                {type}
              </button>
            ))}
          </div>

          {/* Month Picker — only useful in All Time view */}
          {showAllTime && (
            <div className="space-y-1">
              <label className="text-xs font-bold text-gray-500 uppercase">Month</label>
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="w-full p-2 rounded-lg bg-gray-100 dark:bg-zinc-800 border-r-8 border-transparent text-sm dark:text-white outline-none"
              >
                <option value="all">All Months</option>
                {availableMonths.map(m => (
                  <option key={m} value={m}>
                    {new Date(m + '-02').toLocaleString('default', { month: 'long', year: 'numeric' })}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Date Range */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-gray-500 uppercase">Date Range</span>
              <div className="flex items-center gap-2">
                 <label className="text-xs text-gray-600 dark:text-zinc-400">Enable</label>
                 <button
                    onClick={() => {
                      const next = !isDateFilterActive;
                      setIsDateFilterActive(next);
                      if (next && (!startDate.startsWith(currentMonth) || !endDate.startsWith(currentMonth))) {
                        setShowAllTime(true);
                      }
                    }}
                    className={`w-9 h-5 rounded-full transition-colors relative ${
                      isDateFilterActive ? 'bg-blue-500' : 'bg-gray-300 dark:bg-zinc-700'
                    }`}
                  >
                    <span className={`absolute top-1 left-1 w-3 h-3 bg-white rounded-full transition-transform ${
                      isDateFilterActive ? 'translate-x-4' : 'translate-x-0'
                    }`} />
                  </button>
              </div>
            </div>
            {/* Quick Presets */}
            <div className="flex gap-2">
              {[
                { label: '7d', days: 7 },
                { label: '30d', days: 30 },
                { label: '90d', days: 90 },
              ].map(({ label, days }) => (
                <button
                  key={label}
                  onClick={() => {
                    const end = new Date();
                    const start = new Date();
                    start.setDate(start.getDate() - days);
                    const startStr = getLocalDateInputValue(start);
                    const endStr = getLocalDateInputValue(end);
                    setStartDate(startStr);
                    setEndDate(endStr);
                    setIsDateFilterActive(true);
                    if (!startStr.startsWith(currentMonth) || !endStr.startsWith(currentMonth)) {
                      setShowAllTime(true);
                    }
                  }}
                  className="px-3 py-1 text-xs font-medium rounded-md bg-gray-100 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 hover:bg-blue-100 dark:hover:bg-blue-900/30 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                >
                  {label}
                </button>
              ))}
            </div>
            <div className={`grid grid-cols-2 gap-4 transition-opacity ${isDateFilterActive ? 'opacity-100' : 'opacity-50 pointer-events-none'}`}>
              <div className="space-y-1">
                <label className="text-[10px] font-medium text-gray-500 dark:text-zinc-500 uppercase">From</label>
                <div className="relative">
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full p-2 bg-gray-100 dark:bg-zinc-800 rounded-lg text-sm dark:text-white outline-none [color-scheme:light] dark:[color-scheme:dark]"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-medium text-gray-500 dark:text-zinc-500 uppercase">To</label>
                <div className="relative">
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full p-2 bg-gray-100 dark:bg-zinc-800 rounded-lg text-sm dark:text-white outline-none [color-scheme:light] dark:[color-scheme:dark]"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Reconciled Toggle */}
          <div className="flex items-center justify-between pt-2">
            <span className="text-sm font-medium text-gray-700 dark:text-zinc-300">Show only reconciled</span>
            <button
              onClick={() => setShowReconciledOnly(!showReconciledOnly)}
              className={`w-11 h-6 rounded-full transition-colors relative ${
                showReconciledOnly ? 'bg-green-500' : 'bg-gray-300 dark:bg-zinc-700'
              }`}
            >
              <span className={`absolute top-1 left-1 w-4 h-4 bg-white rounded-full transition-transform ${
                showReconciledOnly ? 'translate-x-5' : 'translate-x-0'
              }`} />
            </button>
          </div>

        </div>
      </div>

      {/* --- Transaction List --- */}
      <div className="p-4 max-w-4xl mx-auto">
        <div className="bg-white dark:bg-zinc-900 rounded-xl shadow-sm border border-gray-100 dark:border-zinc-800 overflow-hidden">
          {displayRows.length === 0 ? (
            <div className="p-8 text-center text-gray-500 dark:text-zinc-500">
              No transactions match your filters.
            </div>
          ) : (
            <AnimatePresence initial={false} mode="popLayout">
              {displayRows.map((row) => {
                const primaryTx = row.transaction;
                return (
                  <motion.div
                    key={row.key}
                    layout
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.2 }}
                  >
                    <SwipeableRow 
                      disabled={primaryTx.isAutomatic}
                      onDelete={async () => {
                        // Delete all transactions in the group (pass fallbackTx for paginated piggybank balance sync)
                        const txsToRestore = row.splitTransactions.map(t => ({ ...t }));
                        const deletedIds = new Set(row.splitTransactions.map(t => t.id));
                        setPaginatedTransactions(prev => prev.filter(t => !deletedIds.has(t.id)));
                        for (const tx of row.splitTransactions) {
                          if (tx.id) await deleteTransaction(tx.id, tx);
                        }
                        showToast(
                          row.isSplitGroup ? 'Split transaction deleted' : 'Transaction deleted',
                          'neutral',
                          () => {
                            const store = useBudgetStore.getState();
                            for (const tx of txsToRestore) {
                              store.addTransaction(tx);
                            }
                          }
                        );
                      }}
                    >
                      <EnvelopeTransactionRow
                        transaction={{ ...primaryTx, amount: row.totalAmount }}
                        envelopeName={row.envelopeNames}
                        onReconcile={() => {
                          // Reconcile all transactions in the group
                          for (const tx of row.splitTransactions) {
                            handleReconcile(tx);
                          }
                        }}
                        onEdit={() => {
                          if (primaryTx.isAutomatic) return;
                          const env = envelopes.find(e => e.id === primaryTx.envelopeId);
                          if (env) {
                            setEditingTransaction(primaryTx);
                            setEditingSplitTransactions(row.isSplitGroup ? row.splitTransactions : []);
                          } else {
                            showToast("Cannot edit: Envelope deleted.", "error");
                          }
                        }}
                      />
                    </SwipeableRow>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          )}
        </div>

        {/* Cursor-paginated Load More button for All Time view */}
        {showAllTime && hasMorePages && (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              onClick={() => void loadTransactionPage(false)}
              disabled={isLoadingPage}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-blue-600 dark:text-blue-400 hover:bg-gray-50 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50"
            >
              {isLoadingPage ? 'Loading more...' : 'Load More Transactions'}
            </button>
          </div>
        )}
      </div>

      {/* --- Edit Modal --- */}
      <TransactionModal
        isVisible={!!editingTransaction && !!activeEnvelope}
        onClose={() => {
          setEditingTransaction(null);
          setEditingSplitTransactions([]);
        }}
        mode="edit"
        currentEnvelope={activeEnvelope || {} as any}
        initialTransaction={editingTransaction}
        initialSplitTransactions={editingSplitTransactions}
        envelopes={envelopes}
      />
    </div>
  );
};
