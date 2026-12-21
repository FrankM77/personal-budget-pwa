import { BudgetService } from '../services/budgetService';
import { EnvelopeService } from '../services/EnvelopeService';
import { useAuthStore } from './authStore';
import { requireAuth } from '../utils/requireAuth';
import { toMonthKey } from '../utils/dateUtils';
import { getTransactionIndex, getEnvelopeMonthKey } from '../utils/transactionIndex';
import logger from '../utils/logger';
import type { Transaction } from '../models/types';
import type { SliceParams } from './budgetStoreTypes';

const budgetService = BudgetService.getInstance();

// Track IDs of transactions that have been optimistically deleted
// so the real-time listener doesn't add them back before the backend write propagates
export const pendingTransactionDeletions = new Set<string>();

export const createTransactionSlice = ({ set, get }: SliceParams) => {
  // Updates a piggybank envelope's currentBalance by a delta, both locally and in Firestore.
  // Fire-and-forget on the Firestore write; the real-time envelope listener confirms the value.
  const updatePiggybankBalance = (envelopeId: string, delta: number) => {
    const { currentUser } = useAuthStore.getState();
    if (!currentUser) return;
    const envelope = get().envelopes.find(e => e.id === envelopeId);
    if (!envelope?.isPiggybank) return;

    const newBalance = (envelope.currentBalance ?? 0) + delta;

    set(state => ({
      envelopes: state.envelopes.map(e =>
        e.id === envelopeId ? { ...e, currentBalance: newBalance } : e
      )
    }));

    EnvelopeService.updateBalance(currentUser.id, envelopeId, newBalance)
      .catch(err => logger.error(`❌ Failed to update piggybank balance for ${envelopeId}:`, err));
  };

  return {
    addTransaction: async (transaction: Omit<Transaction, 'id' | 'userId'>): Promise<void> => {
        try {
            set({ isLoading: true, error: null });
            
            const currentUser = requireAuth();
            
            // Ensure month is set
            const txDate = new Date(transaction.date);
            const month = transaction.month || `${txDate.getFullYear()}-${String(txDate.getMonth() + 1).padStart(2, '0')}`;

            // Create transaction with userId and month
            const transactionWithUser = { 
                ...transaction, 
                userId: currentUser.id,
                month 
            };
            const createdTransaction = await budgetService.createTransaction(transactionWithUser);
            
            // Update local state - Check for duplicates first
            set(state => {
                const exists = state.transactions.some(t => t.id === createdTransaction.id);
                if (exists) return { isLoading: false };
                return {
                    transactions: [...state.transactions, createdTransaction],
                    isLoading: false
                };
            });

            // Update piggybank balance incrementally if applicable
            const delta = createdTransaction.type === 'Income' ? createdTransaction.amount : -createdTransaction.amount;
            updatePiggybankBalance(createdTransaction.envelopeId, delta);

            logger.log('✅ Added transaction:', createdTransaction.id);
            
        } catch (error) {
            logger.error('❌ addTransaction failed:', error);
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to add transaction' 
            });
            throw error;
        }
    },

    updateTransaction: async (transaction: Transaction, fallbackOldTx?: Transaction): Promise<void> => {
        try {
            set({ isLoading: true, error: null });

            const currentUser = requireAuth();

            // Capture old transaction before update to compute piggybank balance delta
            // (fallbackOldTx handles paginated historical transactions not held in the store)
            const oldTx = get().transactions.find(tx => tx.id === transaction.id) ?? fallbackOldTx;

            // Ensure month is set
            const txDate = new Date(transaction.date);
            const month = transaction.month || `${txDate.getFullYear()}-${String(txDate.getMonth() + 1).padStart(2, '0')}`;

            const updatedTransaction = { ...transaction, month };

            // Update in backend
            await budgetService.updateTransaction(currentUser.id, updatedTransaction);
            
            // Update local state
            set(state => ({
                transactions: state.transactions.map(tx =>
                    tx.id === transaction.id ? updatedTransaction : tx
                ),
                isLoading: false
            }));

            // Update piggybank balance incrementally based on the delta
            if (oldTx) {
                const oldEffect = oldTx.type === 'Income' ? oldTx.amount : -oldTx.amount;
                const newEffect = updatedTransaction.type === 'Income' ? updatedTransaction.amount : -updatedTransaction.amount;
                if (oldTx.envelopeId !== updatedTransaction.envelopeId) {
                    // Transaction moved between envelopes: reverse old envelope and apply to new envelope
                    updatePiggybankBalance(oldTx.envelopeId, -oldEffect);
                    updatePiggybankBalance(updatedTransaction.envelopeId, newEffect);
                } else {
                    updatePiggybankBalance(updatedTransaction.envelopeId, newEffect - oldEffect);
                }
            }

            logger.log('✅ Updated transaction:', transaction.id);
            
        } catch (error) {
            logger.error('❌ updateTransaction failed:', error);
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to update transaction' 
            });
            throw error;
        }
    },

    deleteTransaction: async (transactionId: string, fallbackTx?: Transaction): Promise<void> => {
        try {
            set({ isLoading: true, error: null });

            const currentUser = requireAuth();

            // Capture transaction before removing it to update piggybank balance
            // (fallbackTx handles paginated historical transactions not held in the store)
            const tx = get().transactions.find(t => t.id === transactionId) ?? fallbackTx;

            // Track this deletion so real-time listener doesn't re-add it
            pendingTransactionDeletions.add(transactionId);

            // Update local state FIRST (optimistic)
            set(state => ({
                transactions: state.transactions.filter(t => t.id !== transactionId),
                isLoading: false
            }));

            // Reverse the transaction's effect on the piggybank balance
            if (tx) {
                const reversal = tx.type === 'Income' ? -tx.amount : tx.amount;
                updatePiggybankBalance(tx.envelopeId, reversal);
            }

            // Hard-delete from backend (fire-and-forget to avoid real-time listener cascade)
            budgetService.deleteTransaction(currentUser.id, transactionId)
                .catch(err => logger.error('❌ Backend hard-delete transaction failed:', err));

            logger.log('✅ BudgetStoreTransactions: Hard-deleted transaction:', transactionId);
            
        } catch (error) {
            logger.error('❌ deleteTransaction failed:', error);
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to delete transaction' 
            });
            throw error;
        }
    },

    transferFunds: async (fromEnvelopeId: string, toEnvelopeId: string, amount: number, _note: string, date?: Date | string): Promise<void> => {
        try {
            const transactionDate = date
                ? typeof date === 'string' ? date : date.toISOString()
                : new Date().toISOString();

            const transferId = `transfer-${Date.now()}-${Math.random()}`;

            // Create expense transaction from source envelope
            await get().addTransaction({
                description: `Transfer to ${get().envelopes.find(e => e.id === toEnvelopeId)?.name || 'envelope'}`,
                amount: amount,
                envelopeId: fromEnvelopeId,
                date: transactionDate,
                type: 'Expense',
                transferId,
                reconciled: false
            } as any);

            // Create income transaction to destination envelope
            await get().addTransaction({
                description: `Transfer from ${get().envelopes.find(e => e.id === fromEnvelopeId)?.name || 'envelope'}`,
                amount: amount,
                envelopeId: toEnvelopeId,
                date: transactionDate,
                type: 'Income',
                transferId,
                reconciled: false
            } as any);

            logger.log('✅ Transfer completed');
            
        } catch (error) {
            logger.error('❌ transferFunds failed:', error);
            throw error;
        }
    },

    fetchTransactionsForMonth: async (month: string) => {
        const state = get();
        if (state.areAllTransactionsLoaded || state.loadedTransactionMonths.includes(month)) {
            return; // Already loaded or loading
        }

        try {
            const { currentUser } = useAuthStore.getState();
            if (!currentUser) return;

            // Mark as loaded/loading immediately to prevent double-fetch during async gap
            set(state => ({
                loadedTransactionMonths: [...state.loadedTransactionMonths, month]
            }));

            // Set loading state quietly
            logger.log(`📥 Fetching transactions for month: ${month}`);
            
            const newTransactions = await budgetService.getTransactionsByMonth(currentUser.id, month);
            
            set(state => ({
                transactions: [
                    ...state.transactions.filter(t => t.month !== month), 
                    ...newTransactions
                ]
            }));
            
            logger.log(`✅ Loaded ${newTransactions.length} transactions for ${month}`);
        } catch (error) {
            logger.error(`❌ Failed to fetch transactions for ${month}:`, error);
            // Remove from loaded months so we can try again
            set(state => ({
                loadedTransactionMonths: state.loadedTransactionMonths.filter(m => m !== month)
            }));
        }
    },

    fetchTransactionsForEnvelope: async (envelopeId: string) => {
        const state = get();
        if (state.areAllTransactionsLoaded || state.loadedPiggybankIds?.includes(envelopeId)) return;

        try {
            const { currentUser } = useAuthStore.getState();
            if (!currentUser) return;

            const envelope = state.envelopes.find(e => e.id === envelopeId);
            const startMonth = envelope?.isPiggybank ? envelope.piggybankConfig?.startMonth : undefined;

            logger.log(`📥 Fetching transactions for envelope: ${envelopeId}${startMonth ? ` (from ${startMonth})` : ''}`);
            const envTransactions = await budgetService.getTransactionsByEnvelope(currentUser.id, envelopeId, startMonth);
            
            set(state => {
                const existingTxMap = new Map(state.transactions.map(t => [t.id, t]));
                envTransactions.forEach(t => {
                    existingTxMap.set(t.id, t);
                });

                const loadedPiggybankIds = state.loadedPiggybankIds || [];
                const nextLoadedPiggybankIds = loadedPiggybankIds.includes(envelopeId)
                    ? loadedPiggybankIds
                    : [...loadedPiggybankIds, envelopeId];

                return {
                    transactions: Array.from(existingTxMap.values()),
                    loadedPiggybankIds: nextLoadedPiggybankIds,
                };
            });
            
            logger.log(`✅ Loaded ${envTransactions.length} transactions for envelope ${envelopeId}`);
        } catch (error) {
            logger.error(`❌ Failed to fetch transactions for envelope ${envelopeId}:`, error);
        }
    },

    recalculatePiggybankBalance: async (envelopeId: string): Promise<number> => {
        const currentUser = requireAuth();
        const state = get();
        const envelope = state.envelopes.find(e => e.id === envelopeId);
        if (!envelope?.isPiggybank) return 0;

        const startMonth = envelope.piggybankConfig?.startMonth;
        const envTransactions = await budgetService.getTransactionsByEnvelope(currentUser.id, envelopeId, startMonth);

        const filteredTxs = envTransactions.filter(t => {
            const txMonth = t.month || toMonthKey(t.date);
            if (startMonth && txMonth < startMonth) return false;
            return true;
        });

        let totalIncome = 0;
        let totalSpent = 0;
        for (const t of filteredTxs) {
            if (t.type === 'Income') totalIncome += t.amount || 0;
            else if (t.type === 'Expense') totalSpent += t.amount || 0;
        }
        const computedBalance = Math.round((totalIncome - totalSpent) * 100) / 100;

        set(s => {
            const existingTxMap = new Map(s.transactions.map(t => [t.id, t]));
            envTransactions.forEach(t => existingTxMap.set(t.id, t));
            const loadedIds = s.loadedPiggybankIds || [];
            return {
                transactions: Array.from(existingTxMap.values()),
                loadedPiggybankIds: loadedIds.includes(envelopeId) ? loadedIds : [...loadedIds, envelopeId],
                envelopes: s.envelopes.map(e =>
                    e.id === envelopeId
                        ? { ...e, currentBalance: computedBalance, lastUpdated: new Date().toISOString() }
                        : e
                ),
            };
        });

        await EnvelopeService.updateBalance(currentUser.id, envelopeId, computedBalance);
        logger.log(`🐷 Recalculated piggybank ${envelopeId} balance: ${computedBalance}`);
        return computedBalance;
    },

    fetchAllTransactions: async () => {
        const state = get();
        if (state.areAllTransactionsLoaded) return;

        try {
            set({ isLoading: true });
            const { currentUser } = useAuthStore.getState();
            if (!currentUser) {
                set({ isLoading: false });
                return;
            }

            logger.log('📥 Fetching ALL transactions history...');
            const allTransactions = await budgetService.getTransactions(currentUser.id);
            
            set({
                transactions: allTransactions,
                areAllTransactionsLoaded: true,
                // We can also assume all months are loaded, but we don't necessarily know *which* months exist without parsing.
                // But since areAllTransactionsLoaded is true, fetchTransactionsForMonth will return early anyway.
                isLoading: false
            });
            
            logger.log(`✅ Loaded complete history: ${allTransactions.length} transactions`);
        } catch (error) {
            logger.error('❌ Failed to fetch all transactions:', error);
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to fetch transaction history' 
            });
        }
    },

    getEnvelopeBalance: (envelopeId: string, month?: string): number => {
        const state = get();
        const envelope = state.envelopes.find(e => e.id === envelopeId);
        if (!envelope) {
            logger.log(`❌ getEnvelopeBalance: Envelope ${envelopeId} not found`);
            return 0;
        }

        const txIndex = getTransactionIndex(state.transactions);

        // For Piggybanks:
        // - On cold start (when only currentMonth transactions are loaded), use the maintained
        //   denormalized `envelope.currentBalance` checkpoint for O(1) zero-read boot.
        // - Once full history is loaded in memory (or when viewing a historical month / startMonth === currentMonth),
        //   compute cumulatively from indexed transactions.
        if (envelope.isPiggybank) {
            const startMonth = envelope.piggybankConfig?.startMonth || undefined;
            const allPiggybankTxs = txIndex.byEnvelope.get(envelopeId) ?? [];

            const hasPriorHistoryInMemory =
                state.areAllTransactionsLoaded ||
                (state.loadedPiggybankIds?.includes(envelopeId) ?? false) ||
                startMonth === state.currentMonth ||
                allPiggybankTxs.some(t => (t.month || toMonthKey(t.date)) < state.currentMonth);

            if (!hasPriorHistoryInMemory && (!month || month === state.currentMonth) && typeof envelope.currentBalance === 'number') {
                return envelope.currentBalance;
            }

            let totalIncome = 0;
            let totalSpent = 0;
            for (let i = 0; i < allPiggybankTxs.length; i++) {
                const t = allPiggybankTxs[i];
                const txMonth = t.month || toMonthKey(t.date);
                if (startMonth && txMonth < startMonth) continue;
                if (month && txMonth > month) continue;
                if (t.type === 'Income') totalIncome += t.amount || 0;
                else if (t.type === 'Expense') totalSpent += t.amount || 0;
            }

            return totalIncome - totalSpent;
        }

        // For regular spending envelopes, calculate monthly balance if month is provided
        if (month) {
            if (month === state.currentMonth && !state.loadedTransactionMonths.includes(month)) {
                queueMicrotask(() => {
                    const latest = get();
                    if (!latest.loadedTransactionMonths.includes(month) && !latest.areAllTransactionsLoaded) {
                        latest.fetchTransactionsForMonth(month);
                    }
                });
            }

            const envelopeTransactions = txIndex.byEnvelopeAndMonth.get(getEnvelopeMonthKey(envelopeId, month)) ?? [];

            let totalSpent = 0;
            let totalIncome = 0;
            for (let i = 0; i < envelopeTransactions.length; i++) {
                const t = envelopeTransactions[i];
                if (t.type === 'Expense') totalSpent += t.amount || 0;
                else if (t.type === 'Income') totalIncome += t.amount || 0;
            }

            return totalIncome - totalSpent;
        }

        // Fallback for regular envelopes if month is not provided (shouldn't happen if called correctly)
        logger.warn(`⚠️ getEnvelopeBalance: Month not provided for non-piggybank envelope ${envelopeId}. Returning 0.`);
        return 0;
    },
  };
};
