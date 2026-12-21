import React, { useState, useEffect, useRef } from 'react';
import { AlertTriangle, Mic } from 'lucide-react';
import { doc, deleteDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../stores/budgetStore';
import { useToastStore } from '../stores/toastStore';
import { useSiriStore, type PendingSiriIntent } from '../stores/siriStore';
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
  pendingSiriIntent?: PendingSiriIntent | null;
  onClose?: () => void;
  onSaved?: () => void;
}

export const AddTransactionView: React.FC<AddTransactionViewProps> = ({
  pendingSiriIntent,
  onClose,
  onSaved,
}) => {
  const { envelopes, transactions, addTransaction, currentMonth, appSettings } = useBudgetStore(
    useShallow((s) => ({
      envelopes: s.envelopes,
      transactions: s.transactions,
      addTransaction: s.addTransaction,
      currentMonth: s.currentMonth,
      appSettings: s.appSettings,
    }))
  );
  const showToast = useToastStore((s) => s.showToast);
  const storePendingIntent = useSiriStore((s) => s.pendingIntent);
  const clearPendingIntent = useSiriStore((s) => s.clearPendingIntent);
  const activeSiriIntent = pendingSiriIntent ?? storePendingIntent;

  const { parsedData, isParsing, siriQuery, clearParsedData, markQueryHydrated } = useSiriQuery();
  const isParsingStoredRef = useRef(false);
  const hydratedIntentIdRef = useRef<string | null>(null);
  const pendingDocTokenRef = useRef<string | null>(null);
  const [isParsingIntent, setIsParsingIntent] = useState(false);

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

  // Clean up local pending Siri state (Zustand store, localStorage, URL param) after hydration,
  // but keep pendingDocTokenRef so Firestore deletion only happens when the user saves (preventing
  // an open PC browser tab from deleting the doc before a cold-starting mobile device reads it).
  const finalizePendingSiriIntent = (pendingDocToken?: string) => {
    if (pendingDocToken) {
      pendingDocTokenRef.current = pendingDocToken;
    }
    clearPendingIntent();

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
  };

  const deleteFirestoreSiriDoc = () => {
    const token = pendingDocTokenRef.current;
    if (!token) return;
    pendingDocTokenRef.current = null;
    deleteDoc(doc(db, 'siriQueries', token)).catch(err =>
      logger.error('🎙️ Siri: Failed to delete saved siriQueries doc:', err)
    );
  };

  const applyParsedSiriData = (data: any, queryText: string) => {
    if (data.amount !== null && data.amount !== undefined) {
      setAmount(Number(data.amount).toFixed(2));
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

  // Hydrate directly from pendingSiriIntent prop / Zustand store on mount or when it updates.
  // No window custom events required.
  useEffect(() => {
    if (!activeSiriIntent) return;
    if (hydratedIntentIdRef.current === activeSiriIntent.id) return;

    // Wait while SiriQueryHandler is actively parsing the Firestore query
    if (activeSiriIntent.isParsing) {
      return;
    }

    // 1. Pre-parsed intent (e.g. from SiriQueryHandler)
    if (activeSiriIntent.parsedData) {
      hydratedIntentIdRef.current = activeSiriIntent.id;
      logger.log('🎙️ Siri: Hydrating form directly from pending intent:', activeSiriIntent.parsedData);
      applyParsedSiriData(activeSiriIntent.parsedData, activeSiriIntent.rawQuery || '');
      finalizePendingSiriIntent(activeSiriIntent.pendingDocToken);
      return;
    }

    // 2. Raw query intent (e.g. from URL ?query= or public/siri.html localStorage handoff)
    if (activeSiriIntent.rawQuery && !isParsingStoredRef.current) {
      if (envelopes.length === 0) {
        logger.log('🎙️ Siri: Waiting for envelopes before parsing raw pending intent');
        return;
      }

      isParsingStoredRef.current = true;
      setIsParsingIntent(true);
      const intentId = activeSiriIntent.id;
      const rawQuery = activeSiriIntent.rawQuery;
      const pendingDocToken = activeSiriIntent.pendingDocToken;

      parseSiriQuery(rawQuery, envelopes, transactions)
        .then((data) => {
          hydratedIntentIdRef.current = intentId;
          applyParsedSiriData(data, rawQuery);
          finalizePendingSiriIntent(pendingDocToken);
        })
        .catch((error) => {
          logger.error('🎙️ Siri: Failed to parse raw pending intent:', error);
        })
        .finally(() => {
          isParsingStoredRef.current = false;
          setIsParsingIntent(false);
        });
    }
  }, [activeSiriIntent, envelopes, transactions, appSettings?.paymentSources]);

  // Fallback: Pre-fill form when Siri parsed data arrives directly via useSiriQuery URL hook
  useEffect(() => {
    if (!parsedData || siriPrefilled) return;
    applyParsedSiriData(parsedData, siriQuery || storedSiriQueryText || '');
    finalizePendingSiriIntent();
    logger.log('🎙️ Siri: Pre-filled form with parsed data from URL hook:', parsedData);
  }, [parsedData, siriPrefilled, appSettings?.paymentSources]);

  const handleClose = () => {
    deleteFirestoreSiriDoc();
    clearPendingIntent();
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

      // Delete the Firestore Siri intent doc now that the user actually saved the transaction
      deleteFirestoreSiriDoc();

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
      {(isParsing || isParsingIntent || activeSiriIntent?.isParsing) && (
        <div className="mx-4 mt-3 p-3 bg-purple-50 dark:bg-purple-900/30 border border-purple-200 dark:border-purple-800 rounded-xl flex items-center gap-3">
          <Mic size={18} className="text-purple-500 animate-pulse" />
          <span className="text-sm text-purple-700 dark:text-purple-300">Parsing voice input...</span>
        </div>
      )}
      {siriPrefilled && !isParsing && !isParsingIntent && !activeSiriIntent?.isParsing && (siriQuery || storedSiriQueryText) && (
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
