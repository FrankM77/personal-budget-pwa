import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Trash, AlertTriangle } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../../stores/budgetStore';
import { useToastStore } from '../../stores/toastStore';
import type { Transaction, Envelope, PaymentSource } from '../../models/types';
import logger from '../../utils/logger';
import {
  getLocalDateInputValue,
  getMonthKeyFromDateInput,
  parseLocalDateInput,
} from '../../utils/dateUtils';
import CardStack from '../ui/CardStack';
import { SplitTransactionHelper } from '../SplitTransactionHelper';
import '../../styles/CardStack.css';

interface Props {
  isVisible: boolean;
  onClose: () => void;
  mode: 'add' | 'spend' | 'edit';
  currentEnvelope: Envelope;
  initialTransaction?: Transaction | null;
  initialSplitTransactions?: Transaction[];
  envelopes?: Envelope[]; // Add envelopes prop for edit mode
}

const TransactionModal: React.FC<Props> = ({ isVisible, onClose, mode, currentEnvelope, initialTransaction, initialSplitTransactions, envelopes }) => {
  const { addTransaction, updateTransaction, deleteTransaction, currentMonth } = useBudgetStore(
    useShallow((s) => ({
      addTransaction: s.addTransaction,
      updateTransaction: s.updateTransaction,
      deleteTransaction: s.deleteTransaction,
      currentMonth: s.currentMonth,
    }))
  );
  const showToast = useToastStore((s) => s.showToast);
  
  const [amount, setAmount] = useState('');
  const [merchant, setMerchant] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(() => getLocalDateInputValue()); // Local YYYY-MM-DD for input
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<PaymentSource | null>(null);
  const [selectedEnvelope, setSelectedEnvelope] = useState<Envelope | null>(null);
  const [splitAmounts, setSplitAmounts] = useState<Record<string, number>>({});
  const [isSaving, setIsSaving] = useState(false);
  const isSubmittingRef = useRef(false);

  const sortedEnvelopes = envelopes ? [...envelopes]
    .filter(env => env.isActive !== false)
    .sort((a, b) => {
      const aOrder = a.orderIndex ?? 0;
      const bOrder = b.orderIndex ?? 0;
      if (aOrder !== bOrder) {
        return aOrder - bOrder;
      }
      return a.name.localeCompare(b.name);
    }) : [];

  const editTransactions = useMemo(() => 
    mode === 'edit'
      ? (initialSplitTransactions?.length ? initialSplitTransactions : initialTransaction ? [initialTransaction] : [])
      : []
  , [mode, initialSplitTransactions, initialTransaction]);

  const isEditingSplitGroup = useMemo(() => editTransactions.length > 1, [editTransactions]);
  
  const initialSelectedEnvelopeIds = useMemo(() => 
    editTransactions.map(tx => tx.envelopeId)
  , [editTransactions]);
  
  const initialSplitAmounts = useMemo(() => 
    editTransactions.reduce<Record<string, number>>((acc, tx) => {
      acc[tx.envelopeId] = (acc[tx.envelopeId] || 0) + tx.amount;
      return acc;
    }, {})
  , [editTransactions]);
  
  const initialTotalAmount = useMemo(() => 
    isEditingSplitGroup
      ? editTransactions.reduce((sum, tx) => sum + tx.amount, 0)
      : (initialTransaction?.amount ?? 0)
  , [isEditingSplitGroup, editTransactions, initialTransaction]);

  // Reset or Populate when opening
  useEffect(() => {
    if (!isVisible) {
      isSubmittingRef.current = false;
      setIsSaving(false);
      return;
    }

    isSubmittingRef.current = false;
    setIsSaving(false);

    if (mode === 'edit' && initialTransaction) {
      setAmount(initialTotalAmount.toFixed(2));
      setMerchant(initialTransaction.merchant || '');
      setNote(initialTransaction.description);
      setSelectedPaymentMethod(initialTransaction.paymentMethod || null);
      // Set selected envelope to the transaction's current envelope
      if (envelopes) {
        const transactionEnvelope = envelopes.find(e => e.id === initialSelectedEnvelopeIds[0] || e.id === initialTransaction.envelopeId);
        setSelectedEnvelope(transactionEnvelope || currentEnvelope);
        setSplitAmounts(
          isEditingSplitGroup
            ? initialSplitAmounts
            : { [initialTransaction.envelopeId]: initialTransaction.amount }
        );
      }
      setDate(getLocalDateInputValue(initialTransaction.date));
    } else {
      setAmount('');
      setMerchant('');
      setNote('');
      setDate(getLocalDateInputValue());
      setSelectedEnvelope(currentEnvelope); // For add/spend modes, use current envelope
      setSplitAmounts({}); // Reset split amounts for add/spend modes
    }
  }, [isVisible, mode, initialTransaction, currentEnvelope, envelopes, initialSplitAmounts, initialSelectedEnvelopeIds, initialTotalAmount, isEditingSplitGroup]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Prevent duplicate submissions from rapid taps or in-flight saves
    if (isSubmittingRef.current) return;
    
    const submitStartTime = Date.now();
    logger.log('[MODAL-DEBUG] handleSubmit called', { submitStartTime, mode });

    const numAmount = parseFloat(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      logger.log('[MODAL-DEBUG] Invalid amount, aborting', { amount });
      return;
    }

    const splitEntries = Object.entries(splitAmounts).filter(([_envelopeId, splitAmount]) => splitAmount > 0);
    const hasSplitTransactions = mode === 'edit' && splitEntries.length > 1;
    
    logger.log('[MODAL-DEBUG] Starting save operation', { 
      mode, 
      amount: numAmount, 
      note, 
      date, 
      splitAmounts, 
      paymentMethod: selectedPaymentMethod,
      submitStartTime 
    });

    // Validate date against current budget month using timezone-safe YYYY-MM extraction
    const selectedMonthStr = getMonthKeyFromDateInput(date);
    if (selectedMonthStr !== currentMonth) {
      const confirmMsg = `This transaction date (${selectedMonthStr}) does not match the current budget month (${currentMonth}). Are you sure you want to save it?`;
      if (!window.confirm(confirmMsg)) {
        return;
      }
    }

    const normalizedDateISO = parseLocalDateInput(date).toISOString();

    isSubmittingRef.current = true;
    setIsSaving(true);

    try {
      if (mode === 'add') {
        logger.log('[MODAL-DEBUG] Adding income transaction...');
        await addTransaction({
          amount: numAmount,
          description: note,
          merchant: merchant || undefined,
          date: normalizedDateISO,
          month: selectedMonthStr,
          envelopeId: (selectedEnvelope || currentEnvelope).id!,
          type: 'Income',
          reconciled: false,
          paymentMethod: selectedPaymentMethod || undefined
        });
      } else if (mode === 'spend') {
        logger.log('[MODAL-DEBUG] Adding expense transaction...');
        await addTransaction({
          amount: numAmount,
          description: note,
          merchant: merchant || undefined,
          date: normalizedDateISO,
          month: selectedMonthStr,
          envelopeId: (selectedEnvelope || currentEnvelope).id!,
          type: 'Expense',
          reconciled: false,
          paymentMethod: selectedPaymentMethod || undefined
        });
      } else if (mode === 'edit' && initialTransaction) {
        logger.log('[MODAL-DEBUG] Updating transaction...');
        if (hasSplitTransactions || isEditingSplitGroup) {
          const transactionsToReplace = editTransactions.length > 0 ? editTransactions : [initialTransaction];
          const splitGroupId = splitEntries.length > 1
            ? (initialTransaction.splitGroupId || crypto.randomUUID())
            : undefined;

          for (const tx of transactionsToReplace) {
            if (tx.id) {
              await deleteTransaction(tx.id);
            }
          }

          for (const [envelopeId, splitAmount] of splitEntries) {
            await addTransaction({
              amount: splitAmount,
              description: note,
              merchant: merchant || undefined,
              date: normalizedDateISO,
              month: selectedMonthStr,
              envelopeId,
              type: initialTransaction.type,
              reconciled: initialTransaction.reconciled,
              paymentMethod: selectedPaymentMethod || undefined,
              splitGroupId
            });
          }
        } else {
          // Normal single envelope update (pass initialTransaction as fallbackOldTx for paginated history edits)
          await updateTransaction({
            ...initialTransaction,
            amount: numAmount,
            description: note,
            merchant: merchant || undefined,
            date: normalizedDateISO,
            month: selectedMonthStr,
            envelopeId: (selectedEnvelope || currentEnvelope).id!,
            paymentMethod: selectedPaymentMethod || undefined
          }, initialTransaction);
        }
      }
      logger.log('[MODAL-DEBUG] Transaction saved successfully, calling onClose()', {
        elapsedMs: Date.now() - submitStartTime
      });
      onClose();
    } catch (error) {
      isSubmittingRef.current = false;
      setIsSaving(false);
      logger.error('[MODAL-DEBUG] Error saving transaction', {
        error,
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
        elapsedMs: Date.now() - submitStartTime
      });
      showToast(
        'Failed to save transaction: ' + (error instanceof Error ? error.message : 'Unknown error'),
        'error'
      );
    }
  };

  const handleDelete = () => {
    if (!initialTransaction || !initialTransaction.id) return;

    if (window.confirm('Are you sure you want to delete this transaction?')) {
      const transactionsToDelete = editTransactions.length > 0 ? editTransactions : [initialTransaction];
      for (const tx of transactionsToDelete) {
        if (tx.id) {
          deleteTransaction(tx.id);
        }
      }
      onClose();
    }
  };

  const title = mode === 'add' ? 'Add Money' : mode === 'spend' ? 'Spend Money' : 'Edit Transaction';
  const amountColor = mode === 'add' ? 'text-green-500' : 'text-red-500';

  return (
    <AnimatePresence>
      {isVisible && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/80 backdrop-blur-sm"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            transition={{ type: "spring", damping: 25, stiffness: 300 }}
            className="bg-white dark:bg-zinc-900 w-full max-w-md rounded-2xl border border-gray-200 dark:border-zinc-800 shadow-2xl overflow-hidden relative z-10 flex flex-col max-h-[90vh]"
          >
            {/* Header */}
            <div className="flex justify-between items-center p-4 border-b border-gray-200 dark:border-zinc-800">
              <button onClick={onClose} className="text-blue-600 hover:text-blue-500 dark:text-blue-400 dark:hover:text-blue-300 font-medium">Cancel</button>
              <h2 className="text-gray-900 dark:text-white font-semibold text-lg">{title}</h2>
              <button 
                onClick={handleSubmit} 
                className="text-blue-600 hover:text-blue-500 dark:text-blue-400 dark:hover:text-blue-300 font-bold disabled:opacity-50"
                disabled={isSaving || !amount || parseFloat(amount) <= 0 || initialTransaction?.isAutomatic}
              >
                {initialTransaction?.isAutomatic ? '' : isSaving ? 'Saving...' : 'Save'}
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleSubmit} className="p-6 space-y-6 flex-1 overflow-y-auto">
              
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
                    disabled={initialTransaction?.isAutomatic}
                    className={`bg-transparent text-4xl font-bold text-center w-40 focus:outline-none ${amountColor} placeholder-gray-700 ${initialTransaction?.isAutomatic ? 'cursor-not-allowed opacity-80' : ''}`}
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
                  disabled={initialTransaction?.isAutomatic}
                />
              </div>

              {/* Payment Method - Hide for automatic transactions */}
              {!initialTransaction?.isAutomatic && (
                <CardStack
                  selectedCard={selectedPaymentMethod}
                  onCardSelect={setSelectedPaymentMethod}
                />
              )}

              {/* Note Input */}
              <div className="bg-white dark:bg-zinc-900 rounded-lg p-3 border border-gray-200 dark:border-zinc-800 focus-within:border-blue-500 dark:focus-within:border-blue-400 transition-colors">
                <label className="block text-xs text-gray-500 dark:text-zinc-400 mb-1">Note</label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="What is this for?"
                  className="w-full bg-transparent text-gray-900 dark:text-white focus:outline-none"
                  disabled={initialTransaction?.isAutomatic}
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
                  onChange={(e) => {
                    logger.log('Date changed to:', e.target.value);
                    setDate(e.target.value);
                  }}
                  required
                  disabled={initialTransaction?.isAutomatic}
                  className="w-full bg-transparent text-gray-900 dark:text-white focus:outline-none [color-scheme:dark] disabled:opacity-80"
                />
              </div>

              {/* Envelope Selection with Split Support - Only show in edit mode */}
              {mode === 'edit' && envelopes && (
                <div className="bg-white dark:bg-zinc-900 rounded-lg p-3 border border-gray-200 dark:border-zinc-800 transition-colors">
                  <SplitTransactionHelper
                    envelopes={sortedEnvelopes}
                    transactionAmount={parseFloat(amount) || 0}
                    onSplitChange={setSplitAmounts}
                    initialSelectedEnvelopeId={initialTransaction?.envelopeId}
                    initialSelectedEnvelopeIds={isEditingSplitGroup ? initialSelectedEnvelopeIds : undefined}
                    initialSplitAmounts={isEditingSplitGroup ? initialSplitAmounts : undefined}
                  />
                </div>
              )}

              {/* Delete Button - Only show in edit mode and NOT for automatic transactions */}
              {mode === 'edit' && !initialTransaction?.isAutomatic && (
                <div className="pt-4 border-t border-gray-200 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="w-full py-3 px-4 rounded-lg bg-white dark:bg-zinc-900 text-red-600 dark:text-red-400 font-semibold hover:bg-gray-50 dark:hover:bg-zinc-800 transition duration-150 flex items-center justify-center border border-gray-200 dark:border-zinc-800"
                  >
                    <Trash className="w-5 h-5 mr-2" />
                    Delete Transaction
                  </button>
                </div>
              )}

            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export default TransactionModal;
