import { BudgetService } from '../services/budgetService';
import { CategoryService } from '../services/CategoryService';
import { EnvelopeService } from '../services/EnvelopeService';
import { useAuthStore } from './authStore';
import { requireAuth } from '../utils/requireAuth';
import logger from '../utils/logger';
import type { SliceParams } from './budgetStoreTypes';

const budgetService = BudgetService.getInstance();
const categoryService = CategoryService.getInstance();

export const createDataSlice = ({ set, get }: SliceParams) => ({
    setMonth: async (month: string) => {
        set({ currentMonth: month });
        
        const state = get();
        
        // Ensure month is in loadedTransactionMonths so real-time listener starts
        if (!state.loadedTransactionMonths.includes(month)) {
            set(state => ({
                loadedTransactionMonths: [...state.loadedTransactionMonths, month]
            }));
        }

        // Fix: Fetch transactions for the new month to ensure envelope balances work correctly
        // This fixes the issue where envelope balances show 0 when switching months
        const hasTransactionsForMonth = state.transactions.some(t => t.month === month);
        if (!hasTransactionsForMonth) {
            logger.log(`📥 setMonth: Fetching transactions for new month ${month}`);
            const monthTransactions = await budgetService.getTransactionsByMonth(useAuthStore.getState().currentUser?.id || '', month);
            
            // Add the new transactions to the existing ones
            set(state => ({
                transactions: [
                    ...state.transactions.filter(t => t.month !== month), // Remove old transactions for this month
                    ...monthTransactions // Add new transactions for this month
                ]
            }));
            logger.log(`✅ setMonth: Loaded ${monthTransactions.length} transactions for ${month}`);
        }

        // Check if we have transactions for this month but no income sources/allocations
        // This can happen when switching to a month that has transactions but hasn't been lazy-loaded yet
        const missingMonthData = 
            state.incomeSources[month] === undefined || 
            state.allocations[month] === undefined;
        
        // Check if we need to fetch budget data for this month
        if (missingMonthData) {
            logger.log(`Month ${month} budget data missing in store, fetching...`);
            set({ isLoading: true });
            await get().fetchMonthData(month);
            set({ isLoading: false });
        }
    },

    init: async () => {
        const initStartTime = Date.now();
        logger.debug('[LOADING-DEBUG] BudgetStore.init() started', { initStartTime });
        const state = get();
        
        try {
            const { currentUser } = useAuthStore.getState();
            
            if (!currentUser) {
                logger.debug('[LOADING-DEBUG] No user logged in, setting isLoading = false');
                set({ isLoading: false });
                return;
            }

            // Deduplicate cold-start reads: if realtime onSnapshot listeners are already active,
            // wait for their initial (cached or live) snapshots instead of firing redundant getDocs() calls.
            const realtime = typeof window !== 'undefined' ? (window as any).__firebaseUnsubscribers : null;
            if (realtime?.readyPromise) {
                if (state.envelopes.length === 0) {
                    set({ isLoading: true, error: null });
                }
                await Promise.race([
                    realtime.readyPromise,
                    new Promise<void>((resolve) => setTimeout(resolve, 10000)),
                ]);
                set({ isLoading: false, error: null });
                logger.debug('[LOADING-DEBUG] BudgetStore.init() satisfied by realtime listeners', {
                    elapsedMs: Date.now() - initStartTime,
                });
                return;
            }

            // Fallback path (non-realtime / test environments): fetch ONLY current-month data (flat O(1) with history).
            logger.debug('[LOADING-DEBUG] Setting isLoading = true');
            set({ isLoading: true, error: null });
            
            const withTimeout = <T>(promise: Promise<T>, timeoutMs: number, name: string): Promise<T> => {
                return Promise.race([
                    promise,
                    new Promise<T>((_, reject) => 
                        setTimeout(() => {
                            logger.error(`🔍 ${name} fetch timed out after ${timeoutMs}ms`);
                            reject(new Error(`${name} fetch timeout`));
                        }, timeoutMs)
                    )
                ]);
            };
            
            const [envelopes, categoriesResult, monthData, currentMonthTransactions] = await Promise.all([
                withTimeout(budgetService.getEnvelopes(currentUser.id), 10000, 'Envelopes')
                    .catch(err => {
                        logger.error('⚠️ Failed to load envelopes:', err);
                        return [];
                    }),
                withTimeout(categoryService.getCategories(currentUser.id), 10000, 'Categories')
                    .catch(err => {
                        logger.error('⚠️ Failed to load categories:', err);
                        return [];
                    }),
                withTimeout(budgetService.getMonthData(currentUser.id, state.currentMonth), 10000, 'MonthData')
                    .catch(err => {
                        logger.error('⚠️ Failed to load month data:', err);
                        return { incomeSources: [], allocations: [] };
                    }),
                withTimeout(budgetService.getTransactionsByMonth(currentUser.id, state.currentMonth), 10000, 'CurrentMonthTransactions')
                    .catch(err => {
                        logger.error('⚠️ Failed to load current month transactions:', err);
                        return [];
                    }),
            ]);

            // Deduplicate categories by ID
            let uniqueCategories = Array.from(new Map(categoriesResult.map(c => [c.id, c])).values());

            // If there are duplicate category names in Firestore, clean them up
            const nameSet = new Set<string>();
            let hasDuplicateNames = false;
            for (const cat of uniqueCategories) {
                const key = cat.name.toLowerCase().trim();
                if (nameSet.has(key)) { hasDuplicateNames = true; break; }
                nameSet.add(key);
            }
            if (hasDuplicateNames && currentUser) {
                logger.log('🧹 Duplicate category names detected, running Firestore cleanup...');
                const removed = await categoryService.deduplicateCategories(currentUser.id);
                if (removed > 0) {
                    const freshCategories = await categoryService.getCategories(currentUser.id);
                    uniqueCategories = freshCategories;
                }
            }

            set({
                envelopes,
                transactions: currentMonthTransactions,
                loadedTransactionMonths: [state.currentMonth],
                loadedPiggybankIds: [],
                areAllTransactionsLoaded: false,
                categories: uniqueCategories,
                incomeSources: {
                    ...state.incomeSources,
                    [state.currentMonth]: monthData.incomeSources
                },
                allocations: {
                    ...state.allocations,
                    [state.currentMonth]: monthData.allocations
                },
                isLoading: false,
                error: null
            });
            
            logger.debug('[LOADING-DEBUG] Store state updated successfully', {
                elapsedMs: Date.now() - initStartTime,
                envelopesCount: envelopes.length,
                currentMonth: state.currentMonth
            });
        } catch (error) {
            logger.error('[LOADING-DEBUG] BudgetStore.init() FAILED', {
                error,
                errorMessage: error instanceof Error ? error.message : 'Unknown error',
                elapsedMs: Date.now() - initStartTime
            });
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to initialize budget data' 
            });
        }
    },

    fetchData: async () => {
        // Simply call init() to fetch all data
        await get().init();
    },

    // Fetches all transactions for each piggybank, computes the correct cumulative balance,
    // and writes it to Firestore if it differs from the stored value.
    // Called on every fresh session (via init()) and every cached session (via useEnvelopeList)
    // to self-heal any balance corruption caused by operations that bypass deleteTransaction
    // (e.g. clearMonthData's hard deletes) or any other inconsistency.
    // TODO: Fix Firestore composite index for getTransactionsByEnvelope query
    // TEMPORARILY DISABLED due to Firestore index issue causing infinite loop
    // verifyPiggybankBalances: async () => {
    //     const { currentUser } = useAuthStore.getState();
    //     if (!currentUser) return;

    //     const piggybankEnvelopes = get().envelopes.filter(e => e.isPiggybank && e.isActive);
    //     if (piggybankEnvelopes.length === 0) return;

    //     logger.log(`🐷 Verifying balances for ${piggybankEnvelopes.length} piggybanks`);

    //     for (const pb of piggybankEnvelopes) {
    //         try {
    //             const allTxs = await budgetService.getTransactionsByEnvelope(currentUser.id, pb.id);
    //             const income = allTxs.filter(t => t.type === 'Income').reduce((s, t) => s + t.amount, 0);
    //             const expense = allTxs.filter(t => t.type === 'Expense').reduce((s, t) => s + t.amount, 0);
    //             const correctBalance = parseFloat((income - expense).toFixed(2));
    //             const storedBalance = parseFloat((pb.currentBalance ?? 0).toFixed(2));

    //             if (Math.abs(storedBalance - correctBalance) > 0.001) {
    //                 logger.log(`🔧 Correcting ${pb.name}: stored=${storedBalance}, correct=${correctBalance}`);
    //                 await EnvelopeService.updateBalance(currentUser.id, pb.id, correctBalance);
    //                 set(state => ({
    //                     envelopes: state.envelopes.map(e =>
    //                         e.id === pb.id ? { ...e, currentBalance: correctBalance } : e
    //                     )
    //                 }));
    //             } else {
    //             }
    //         }
    //     }
    // },

    // TEMPORARILY DISABLED due to Firestore index issue causing infinite loop
    verifyPiggybankBalances: async () => {
        logger.log('🐷 verifyPiggybankBalances disabled due to Firestore index issue');
    },

    fetchMonthData: async (month: string) => {
        try {
            const { currentUser } = useAuthStore.getState();
            
            if (!currentUser) {
                logger.log("No user logged in, skipping month data fetch");
                return;
            }

            logger.log(`Fetching month data for: ${month}`);
            
            const needsTransactions = !get().loadedTransactionMonths.includes(month);

            // Fetch budget data and (if not yet loaded) one-shot historical transactions in parallel.
            // Real-time listeners remain bounded to currentMonth (no listener fan-out).
            const [monthData, monthTransactions] = await Promise.all([
                budgetService.getMonthData(currentUser.id, month),
                needsTransactions
                    ? budgetService.getTransactionsByMonth(currentUser.id, month)
                    : Promise.resolve(null)
            ]);
            
            // Use functional state update so concurrent fetchMonthData calls never overwrite each other
            set(state => {
                let nextTransactions = state.transactions;
                if (monthTransactions && monthTransactions.length > 0) {
                    const mergedMap = new Map(state.transactions.map(t => [t.id, t]));
                    for (const tx of monthTransactions) {
                        mergedMap.set(tx.id, tx);
                    }
                    nextTransactions = Array.from(mergedMap.values());
                }

                const nextLoadedMonths = state.loadedTransactionMonths.includes(month)
                    ? state.loadedTransactionMonths
                    : [...state.loadedTransactionMonths, month];

                return {
                    incomeSources: {
                        ...state.incomeSources,
                        [month]: monthData.incomeSources
                    },
                    allocations: {
                        ...state.allocations,
                        [month]: monthData.allocations
                    },
                    transactions: nextTransactions,
                    loadedTransactionMonths: nextLoadedMonths,
                };
            });
            logger.log(`✅ Fetched budget data for ${month}${monthTransactions ? ` (${monthTransactions.length} transactions)` : ''}`);

            // --- Self-Healing: Verify Allocations vs Transactions ---
            // Only run for the current month to avoid creating spurious transactions
            // during analytics bulk pre-fetching of historical months
            if (month === get().currentMonth) {
                const verifyAndRepairAllocations = async () => {
                    try {
                        const currentState = get();
                        const monthAllocations = currentState.allocations[month] || [];
                        const monthTransactions = currentState.transactions.filter(t => t.month === month);
                        
                        let repairs = 0;

                        for (const alloc of monthAllocations) {
                            // Skip if envelope is a piggybank (handled differently)
                            const envelope = currentState.envelopes.find(e => e.id === alloc.envelopeId);
                            if (envelope?.isPiggybank) continue;

                            const matchingTx = monthTransactions.find(t => 
                                t.envelopeId === alloc.envelopeId && 
                                (t.description === 'Monthly Budget Allocation' || 
                                 t.description === 'Monthly Allocation' ||
                                 t.description === 'Budgeted' ||
                                 t.description === 'Piggybank Contribution')
                            );

                            if (!matchingTx) {
                                if (alloc.budgetedAmount > 0) {
                                    logger.log(`🔧 Repairing missing transaction for envelope ${envelope?.name || alloc.envelopeId}`);
                                    await currentState.addTransaction({
                                        description: 'Budgeted',
                                        amount: alloc.budgetedAmount,
                                        envelopeId: alloc.envelopeId,
                                        type: 'Income',
                                        month: month,
                                        date: `${month}-01T00:00:00`,
                                        reconciled: false,
                                        isAutomatic: true
                                    });
                                    repairs++;
                                }
                            } else if (matchingTx.amount !== alloc.budgetedAmount) {
                                logger.log(`🔧 Repairing mismatch for envelope ${envelope?.name || alloc.envelopeId}: Alloc ${alloc.budgetedAmount} vs Tx ${matchingTx.amount}`);
                                await currentState.updateTransaction({
                                    ...matchingTx,
                                    amount: alloc.budgetedAmount
                                });
                                repairs++;
                            }
                        }
                        if (repairs > 0) logger.log(`✅ Repaired ${repairs} allocation discrepancies for ${month}`);
                    } catch (error) {
                        logger.error(`❌ Verification failed for ${month}:`, error);
                        // Don't throw - verification failures shouldn't break the main fetch
                    }
                };

                // Run verification with delay to avoid conflicts with rapid switching
                setTimeout(() => {
                    verifyAndRepairAllocations().catch(err => logger.error('Verification failed:', err));
                }, 1000); // 1 second delay
            }

        } catch (error) {
            logger.error(`❌ Failed to fetch month data for ${month}:`, error);
        }
    },

    clearMonthData: async (month: string) => {
        try {
            set({ isLoading: true, error: null });
            logger.log(`🗑️ Clearing all data for month: ${month}`);

            const currentUser = requireAuth();

            // Capture piggybank transactions for this month BEFORE deleting them.
            // MonthlyBudgetService uses deleteDoc (hard delete) which bypasses the
            // deleteTransaction store action — and therefore never calls updatePiggybankBalance.
            // We compute the net balance reversal per piggybank and apply it explicitly.
            const state = get();
            const netDeltas: Record<string, number> = {};
            state.transactions
                .filter(t => t.month === month && state.envelopes.find(e => e.id === t.envelopeId)?.isPiggybank)
                .forEach(tx => {
                    const reversal = tx.type === 'Income' ? -tx.amount : tx.amount;
                    netDeltas[tx.envelopeId] = (netDeltas[tx.envelopeId] ?? 0) + reversal;
                });

            const { monthlyBudgetService } = await import('../services/MonthlyBudgetService');
            await monthlyBudgetService.clearMonthData(currentUser.id, month);

            // Apply balance reversals now that transactions are deleted
            for (const [envelopeId, delta] of Object.entries(netDeltas)) {
                const envelope = get().envelopes.find(e => e.id === envelopeId);
                if (!envelope?.isPiggybank) continue;
                const newBalance = (envelope.currentBalance ?? 0) + delta;
                set(state => ({
                    envelopes: state.envelopes.map(e =>
                        e.id === envelopeId ? { ...e, currentBalance: newBalance } : e
                    )
                }));
                EnvelopeService.updateBalance(currentUser.id, envelopeId, newBalance)
                    .catch(err => logger.error(`❌ Failed to update piggybank balance after clearMonthData:`, err));
                logger.log(`🐷 Reversed piggybank ${envelope.name} balance by ${delta}: new balance = ${newBalance}`);
            }

            // Refresh data to reflect changes
            await get().init();

            logger.log(`✅ Cleared month data for ${month}`);
            set({ isLoading: false });

        } catch (error) {
            logger.error(`❌ clearMonthData failed:`, error);
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to clear month data' 
            });
            throw error;
        }
    },

    resetData: async () => {
        logger.log('🔄 Resetting all data');
        set({ isLoading: true });
        
        try {
            const { currentUser } = useAuthStore.getState();
            
            if (currentUser) {
                logger.log('🔥 Deleting all data from Firestore for user:', currentUser.id);
                await budgetService.deleteAllUserData(currentUser.id);
            } else {
                logger.warn('⚠️ No user logged in, only clearing local state');
            }

            set({
                envelopes: [],
                transactions: [],
                categories: [],
                appSettings: null,
                incomeSources: {},
                allocations: {},
                loadedTransactionMonths: [],
                loadedPiggybankIds: [],
                areAllTransactionsLoaded: false,
                isLoading: false,
                error: null
            });
            logger.log('✅ Reset data complete');
        } catch (error) {
            logger.error('❌ resetData failed:', error);
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to reset data' 
            });
            throw error;
        }
    },

    importData: async (data: any): Promise<{ success: boolean; message: string }> => {
        try {
            set({ isLoading: true, error: null });
            
            // Basic validation
            if (!data || typeof data !== 'object') {
                throw new Error('Invalid data format');
            }

            const currentUser = requireAuth();

            logger.log('🔄 Starting Time Machine Restore for user:', currentUser.id);
            
            // Perform the cloud restore
            await budgetService.restoreUserData(currentUser.id, data);
            
            // Re-initialize the app with the new cloud data
            logger.log('🔄 Reloading app state from cloud...');
            await get().init();
            
            set({ isLoading: false });
            return { success: true, message: 'Data restored successfully from backup.' };
            
        } catch (error) {
            logger.error('❌ importData failed:', error);
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to import data' 
            });
            return { success: false, message: error instanceof Error ? error.message : 'Import failed' };
        }
    },

    handleUserLogout: () => {
        logger.log('🧹 Clearing user data on logout');
        // Reset all user-scoped state so nothing leaks across accounts on shared devices
        set({
            envelopes: [],
            transactions: [],
            categories: [],
            appSettings: null,
            incomeSources: {},
            allocations: {},
            loadedTransactionMonths: [],
            loadedPiggybankIds: [],
            areAllTransactionsLoaded: false,
            currentMonth: new Date().toISOString().slice(0, 7),
            isOnboardingActive: false,
            isOnboardingCompleted: false,
            isLoading: false,
            error: null
        });
    },
});
