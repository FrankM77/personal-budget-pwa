import React, { useState, useEffect, useRef } from 'react';
import { AlertTriangle, Mic } from 'lucide-react';
import { doc, deleteDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useBudgetStore } from '../stores/budgetStore';
import { useToastStore } from '../stores/toastStore';
import { SplitTransactionHelper } from '../components/SplitTransactionHelper';
import CardStack from '../components/ui/CardStack';
import { useSiriQuery } from '../hooks/useSiriQuery';
import { parseSiriQuery } from '../services/SiriService';
import type { PaymentSource } from '../models/types';
import {
  getLocalDateInputValue,
  getMonthKeyFromDateInput,
  parseLocalDateInput,
} from '../utils/dateUtils';
import '../styles/CardStack.css';
import logger from '../utils/logger';

interface AddTransactionViewProps {
  onClose?: () => void;
  onSaved?: () => void;
}

export const AddTransactionView: React.FC<AddTransactionViewProps> = ({ onClose, onSaved }) => {
  const { envelopes, transactions, addTransaction, currentMonth, appSettings } = useBudgetStore();
  const { showToast } = useToastStore();
  const { parsedData, isParsing, siriQuery, clearParsedData, markQueryHydrated } = useSiriQuery();
  const isParsingStoredRef = useRef(false);

  // Clean up all pending Siri state (sessionStorage, localStorage, URL param, Firestore doc)
  // ONLY after AddTransactionView has actually hydrated the form.
  const clearPendingSiriIntent = () => {
    const pendingToken = sessionStorage.getItem('siriPendingDocToken');
    sessionStorage.removeItem('siriParsedData');
    sessionStorage.removeItem('siriQuery');
    sessionStorage.removeItem('siriRawQuery');
    sessionStorage.removeItem('siriPendingModal');
    sessionStorage.removeItem('siriPendingDocToken');
    localStorage.removeItem('siriQuery');
    localStorage.removeItem('siriQueryTimestamp');

    // Clean any ?query= param from window.location.search or hash
    markQueryHydrated();
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('query')) {
        url.searchParams.delete('query');
        window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
      }
    } catch {
      // Ignore URL cleanup errors
    }

    if (pendingToken) {
      deleteDoc(doc(db, 'siriQueries', pendingToken)).catch(err =>
        logger.error('🎙️ Siri: Failed to delete hydrated siriQueries doc:', err)
      );
    }
  };

  const applyParsedSiriData = (data: any, queryText: string) => {
    if (data.amount !== null) {
      setAmount(data.amount.toFixed(2));
    }
    if (data.merchant) {
      setMerchant(data.merchant);
    }
    if (data.description) {
      setNote(data.description);
    } else {
      setNote('');
    }
    if (data.type) {
      setTransactionType(data.type === 'Income' ? 'income' : 'expense');
    }
    if (data.envelopeId) {
      setSiriEnvelopeId(data.envelopeId);
    }

    if (data.paymentMethodName && appSettings?.paymentSources?.length) {
      const normalized = data.paymentMethodName.toLowerCase();
      const matched = appSettings.paymentSources.find((p: PaymentSource) => {
        const name = p.name.toLowerCase();
        return name === normalized || name.includes(normalized) || normalized.includes(name);
      });

      if (matched) {
        setSelectedPaymentMethod(matched);
        setHasUserSelectedPayment(false);
      }
    }

    setSiriPrefilled(true);
    setStoredSiriQueryText(queryText);
  };

  // Helper to load Siri data from sessionStorage and pre-fill the form
  const loadSiriFromSessionStorage = async () => {
    const storedSiriData = sessionStorage.getItem('siriParsedData');
    const storedSiriQuery = sessionStorage.getItem('siriQuery');
    const storedRawSiriQuery = sessionStorage.getItem('siriRawQuery');
    
    if (storedSiriData && storedSiriQuery) {
      try {
        const data = JSON.parse(storedSiriData);
        logger.log('🎙️ Siri: Loaded stored data from sessionStorage:', data);
        applyParsedSiriData(data, storedSiriQuery);
        logger.log('🎙️ Siri: Pre-filled form from sessionStorage');
        
        // Clear pending Siri intent only AFTER form hydration succeeds
        clearPendingSiriIntent();
      } catch (error) {
        logger.error('🎙️ Siri: Failed to parse stored data:', error);
      }
      return;
    }

    if (storedRawSiriQuery && !isParsingStoredRef.current) {
      if (envelopes.length === 0) {
        logger.log('🎙️ Siri: Waiting for envelopes before parsing raw startup query');
        return;
      }
      isParsingStoredRef.current = true;
      try {
        logger.log('🎙️ Siri: Parsing raw query from sessionStorage:', storedRawSiriQuery);
        const data = await parseSiriQuery(storedRawSiriQuery, envelopes, transactions);
        applyParsedSiriData(data, storedRawSiriQuery);
        clearPendingSiriIntent();
      } catch (error) {
        logger.error('🎙️ Siri: Failed to parse raw stored query:', error);
      } finally {
        isParsingStoredRef.current = false;
      }
    }
  };

  // Check for Siri data from sessionStorage on mount (for webapp URL scheme handling)
  useEffect(() => {
    if (!parsedData && !siriQuery) {
      void loadSiriFromSessionStorage();
    }
  }, [parsedData, siriQuery, appSettings?.paymentSources, envelopes]);

  // Listen for real-time Siri queries dispatched by SiriQueryHandler
  // (handles the case where the app is already open and in view)
  useEffect(() => {
    const handleSiriReady = () => {
      logger.log('🎙️ Siri: Received siri-query-ready event');
      void loadSiriFromSessionStorage();
    };

    window.addEventListener('siri-query-ready', handleSiriReady);
    return () => window.removeEventListener('siri-query-ready', handleSiriReady);
  }, [appSettings?.paymentSources, envelopes]);

  // Form state
  const [amount, setAmount] = useState('');
  const [merchant, setMerchant] = useState('');
  const [note, setNote] = useState('');
  const [siriPrefilled, setSiriPrefilled] = useState(false);
  const [storedSiriQueryText, setStoredSiriQueryText] = useState<string | null>(null);
  // Initialize with LOCAL date string to ensure "today" is actually today for the user
  const [date, setDate] = useState(() => getLocalDateInputValue());
  const [transactionType, setTransactionType] = useState<'income' | 'expense'>('expense');
  const [splitAmounts, setSplitAmounts] = useState<Record<string, number>>({});
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<PaymentSource | null>(null);
  const [hasUserSelectedPayment, setHasUserSelectedPayment] = useState(false);
  const [siriEnvelopeId, setSiriEnvelopeId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const isSubmittingRef = useRef(false);

  // Pre-fill form when Siri parsed data arrives via URL ?query= hook
  useEffect(() => {
    if (!parsedData || siriPrefilled) return;
    applyParsedSiriData(parsedData, siriQuery || storedSiriQueryText || '');
    clearPendingSiriIntent();
    logger.log('🎙️ Siri: Pre-filled form with parsed data:', parsedData);
  }, [parsedData, siriPrefilled, appSettings?.paymentSources]);

  const handleClose = () => {
    sessionStorage.removeItem('siriPendingModal');
    if (onClose) {
      onClose();
      return;
    }
    // Fallback for routed page (non-modal)
    window.location.hash = '#/';
  };

  const handlePaymentMethodSelect = (card: PaymentSource) => {
    setSelectedPaymentMethod(card);
    // Only mark as user selected if we already have a payment method (meaning this is a manual change)
    if (selectedPaymentMethod) {
      setHasUserSelectedPayment(true);
    }
  };

  // Form validation
  const hasSplits = Object.keys(splitAmounts).length > 0;
  const totalSplit = Object.values(splitAmounts).reduce((sum, amt) => sum + (amt || 0), 0);
  const isSplitValid = Math.abs(totalSplit - parseFloat(amount || '0')) < 0.01;
  const isFormValid = amount && parseFloat(amount) > 0 && hasSplits && isSplitValid;

  // Form submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isFormValid || isSubmittingRef.current) return;
    
    // Properly handle the date as local noon to avoid timezone issues
    const transactionDate = parseLocalDateInput(date);
    const selectedMonthStr = getMonthKeyFromDateInput(date);
    
    logger.log('📅 Selected date:', date);
    logger.log('📅 Parsed date:', transactionDate.toISOString());

    if (selectedMonthStr !== currentMonth) {
      const confirmMsg = `This transaction date (${selectedMonthStr}) does not match the current budget month (${currentMonth}). Are you sure you want to save it?`;
      if (!window.confirm(confirmMsg)) {
        return;
      }
    }

    isSubmittingRef.current = true;
    setIsSaving(true);

    try {
      // Create a transaction for each split
      const splitEntries = Object.entries(splitAmounts).filter(([_key, amt]) => amt > 0);
      
      // Generate a shared splitGroupId if splitting across multiple envelopes
      const splitGroupId = splitEntries.length > 1 ? crypto.randomUUID() : undefined;

      // Fire-and-forget: Create transactions in background
      // The optimistic updates will show them immediately
      Promise.all(
        splitEntries.map(([envelopeId, splitAmount]) =>
          addTransaction({
            amount: splitAmount,
            description: note,
            merchant: merchant || undefined,
            date: transactionDate.toISOString(),
            month: selectedMonthStr,
            envelopeId,
            type: transactionType === 'income' ? 'Income' : 'Expense',
            reconciled: false,
            paymentMethod: selectedPaymentMethod || undefined,
            splitGroupId
          }).catch(err => logger.error('Failed to create transaction:', err))
        )
      ).catch(err => logger.error('Failed to create transactions:', err));

      // Navigate/close immediately - don't wait for Firebase
      if (onSaved) {
        onSaved();
      }
      if (onClose) {
        onClose();
      } else {
        // Routed page: force hash navigation to bypass AnimatePresence exit stall
        window.location.hash = '#/';
      }
    } catch (error) {
      isSubmittingRef.current = false;
      setIsSaving(false);
      logger.error('Error saving transaction:', error);
      showToast(
        'Failed to save transaction: ' + (error instanceof Error ? error.message : 'Unknown error'),
        'error'
      );
    }
  };

  // Sort envelopes by orderIndex (creation order) with name as fallback
  // Only show active envelopes (filter out deleted ones)
  const sortedEnvelopes = [...envelopes]
    .filter(env => env.isActive !== false)
    .sort((a, b) => {
      const aOrder = a.orderIndex ?? 0;
      const bOrder = b.orderIndex ?? 0;
      if (aOrder !== bOrder) {
        return aOrder - bOrder;
      }
      return a.name.localeCompare(b.name);
    });

  const amountColor = transactionType === 'income' ? 'text-green-500' : 'text-red-500';

  return (
    <div className="h-screen overflow-y-auto bg-gray-50 dark:bg-black overscroll-contain">
      {/* Header */}
      <header className="bg-white dark:bg-black border-b border-gray-200 dark:border-zinc-800 px-4 pt-[calc(env(safe-area-inset-top)+6px)] pb-2 sticky top-0 z-20 flex items-center justify-between">
        <button
          onClick={handleClose}
          className="text-blue-600 dark:text-blue-400 font-medium"
        >
          Cancel
        </button>
        <h1 className="text-lg font-semibold text-gray-900 dark:text-white">New Transaction</h1>
        <button
          onClick={handleSubmit}
          disabled={!isFormValid || isSaving}
          className="text-blue-600 dark:text-blue-400 font-bold disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isSaving ? 'Saving...' : 'Save'}
        </button>
      </header>

      {/* Siri Parsing Banner */}
      {isParsing && (
        <div className="mx-4 mt-3 p-3 bg-purple-50 dark:bg-purple-900/30 border border-purple-200 dark:border-purple-800 rounded-xl flex items-center gap-3">
          <Mic size={18} className="text-purple-500 animate-pulse" />
          <span className="text-sm text-purple-700 dark:text-purple-300">Parsing voice input...</span>
        </div>
      )}
      {siriPrefilled && !isParsing && (siriQuery || storedSiriQueryText) && (
        <div className="mx-4 mt-3 p-3 bg-purple-50 dark:bg-purple-900/30 border border-purple-200 dark:border-purple-800 rounded-xl">
          <div className="flex items-center gap-2 mb-1">
            <Mic size={14} className="text-purple-500" />
            <span className="text-xs font-semibold text-purple-700 dark:text-purple-300">Siri Shortcut</span>
            {parsedData && (
              <span className="ml-auto text-[10px] text-purple-500 dark:text-purple-400">
                {Math.round(parsedData.confidence * 100)}% confidence
              </span>
            )}
          </div>
          <p className="text-xs text-purple-600 dark:text-purple-400 italic truncate">"{siriQuery || storedSiriQueryText}"</p>
          <button
            type="button"
            onClick={() => { clearParsedData(); setSiriPrefilled(false); setStoredSiriQueryText(null); }}
            className="text-[10px] text-purple-500 dark:text-purple-400 underline mt-1"
          >
            Clear pre-filled data
          </button>
        </div>
      )}

      <div className="p-4 max-w-4xl mx-auto pb-[calc(8rem+env(safe-area-inset-bottom))]">
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Transaction Type Toggle */}
          <div className="bg-white dark:bg-zinc-900 rounded-xl border border-gray-200 dark:border-zinc-800 overflow-hidden">
            <div className="flex">
              <button
                type="button"
                onClick={() => setTransactionType('expense')}
                className={`flex-1 px-4 py-3 text-center font-medium transition-colors ${
                  transactionType === 'expense'
                    ? 'bg-red-500 text-white'
                    : 'text-gray-600 dark:text-zinc-400 hover:bg-gray-50 dark:hover:bg-zinc-800'
                }`}
              >
                Expense
              </button>
              <button
                type="button"
                onClick={() => setTransactionType('income')}
                className={`flex-1 px-4 py-3 text-center font-medium transition-colors ${
                  transactionType === 'income'
                    ? 'bg-green-500 text-white'
                    : 'text-gray-600 dark:text-zinc-400 hover:bg-gray-50 dark:hover:bg-zinc-800'
                }`}
              >
                Income
              </button>
            </div>
          </div>

          {/* Amount Input */}
          <div className="text-center">
            <label className="block text-sm text-gray-600 dark:text-zinc-400 mb-1">Amount</label>
            <div className="relative inline-block">
              <span className={`absolute left-0 top-1/2 -translate-y-1/2 -translate-x-full pr-2 text-2xl ${amountColor}`}>$</span>
              <input
                type="text"
                inputMode="numeric"
                value={amount}
                onChange={(e) => {
                  const rawValue = e.target.value.replace(/\D/g, ''); // Strip non-digits
                  if (!rawValue) {
                    setAmount('');
                    return;
                  }
                  const cents = parseInt(rawValue, 10);
                  const dollars = (cents / 100).toFixed(2);
                  setAmount(dollars);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'e' || e.key === 'E' || e.key === '+' || e.key === '-') {
                    e.preventDefault();
                  }
                }}
                placeholder="0.00"
                autoFocus
                className={`bg-transparent text-4xl font-bold text-center w-40 focus:outline-none ${amountColor} placeholder-gray-700`}
              />
            </div>
          </div>

          {/* Merchant Input */}
          <div className="bg-white dark:bg-zinc-900 rounded-lg p-3 border border-gray-200 dark:border-zinc-800 focus-within:border-blue-500 dark:focus-within:border-blue-400 transition-colors">
            <label className="block text-xs text-gray-500 dark:text-zinc-400 mb-1">Merchant</label>
            <input
              type="text"
              value={merchant}
              onChange={(e) => setMerchant(e.target.value)}
              placeholder="Where did you make this transaction?"
              className="w-full bg-transparent text-gray-900 dark:text-white focus:outline-none"
            />
          </div>

          {/* Payment Method */}
          <CardStack
            selectedCard={selectedPaymentMethod}
            onCardSelect={handlePaymentMethodSelect}
            isUserSelected={hasUserSelectedPayment}
          />

          {/* Note Input */}
          <div className="bg-white dark:bg-zinc-900 rounded-lg p-3 border border-gray-200 dark:border-zinc-800 focus-within:border-blue-500 dark:focus-within:border-blue-400 transition-colors">
            <label className="block text-xs text-gray-500 dark:text-zinc-400 mb-1">Note</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What is this for?"
              className="w-full bg-transparent text-gray-900 dark:text-white focus:outline-none"
            />
          </div>

          {/* Date Input */}
          <div className="bg-white dark:bg-zinc-900 rounded-lg p-3 border border-gray-200 dark:border-zinc-800 focus-within:border-blue-500 dark:focus-within:border-blue-400 transition-colors">
            <div className="flex justify-between items-center mb-1">
              <label className="block text-xs text-gray-500 dark:text-zinc-400">Date</label>
              {(() => {
                const selectedMonthStr = getMonthKeyFromDateInput(date);
                if (selectedMonthStr !== currentMonth) {
                  return (
                    <div className="flex items-center text-amber-500 gap-1" title="Date is outside current budget month">
                      <AlertTriangle size={14} />
                      <span className="text-[10px] font-bold uppercase">Budget Mismatch</span>
                    </div>
                  );
                }
                return null;
              })()}
            </div>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full bg-transparent text-gray-900 dark:text-white focus:outline-none [color-scheme:dark]"
            />
          </div>

          {/* Envelope Selection with Split Support */}
          <div className="bg-white dark:bg-zinc-900 rounded-lg p-3 border border-gray-200 dark:border-zinc-800 transition-colors">
            <SplitTransactionHelper
              envelopes={sortedEnvelopes}
              transactionAmount={parseFloat(amount) || 0}
              onSplitChange={setSplitAmounts}
              initialSelectedEnvelopeId={siriEnvelopeId}
            />
          </div>
        </form>
      </div>
    </div>
  );
};
