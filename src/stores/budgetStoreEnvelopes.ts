import { BudgetService } from '../services/budgetService';
import { requireAuth } from '../utils/requireAuth';
import { toMonthKey } from '../utils/dateUtils';
import logger from '../utils/logger';
import type { Envelope } from '../models/types';
import type { SliceParams } from './budgetStoreTypes';

const budgetService = BudgetService.getInstance();

export const createEnvelopeSlice = ({ set, get }: SliceParams) => ({
    addEnvelope: async (envelope: Omit<Envelope, 'id'>): Promise<string> => {
        try {
            set({ isLoading: true, error: null });
            
            const currentUser = requireAuth();
            
            logger.debug('🔍 [DEBUG] budgetStoreEnvelopes.addEnvelope called:', {
                envelopeName: envelope.name,
                envelopeCategoryId: envelope.categoryId,
                currentEnvelopesCount: get().envelopes.length
            });
            
            // Create envelope with userId
            const envelopeWithUser = { ...envelope, userId: currentUser.id };
            const createdEnvelope = await budgetService.createEnvelope(envelopeWithUser);
            
            // Update local state - Check for duplicates first
            set(state => {
                const exists = state.envelopes.some(e => e.id === createdEnvelope.id);
                if (exists) return { isLoading: false };
                return {
                    envelopes: [...state.envelopes, createdEnvelope],
                    isLoading: false
                };
            });
            
            logger.log('✅ Added envelope:', createdEnvelope.id);
            return createdEnvelope.id;
            
        } catch (error) {
            logger.error('❌ addEnvelope failed:', error);
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to add envelope' 
            });
            throw error;
        }
    },

    updateEnvelope: async (envelope: Envelope): Promise<void> => {
        try {
            set({ isLoading: true, error: null });
            
            const currentUser = requireAuth();
            
            // Update in backend
            await budgetService.updateEnvelope(currentUser.id, envelope);
            
            // Update local state
            set(state => ({
                envelopes: state.envelopes.map(env => 
                    env.id === envelope.id ? envelope : env
                ),
                isLoading: false
            }));
            
            logger.log('✅ Updated envelope:', envelope.id);
            
        } catch (error) {
            logger.error('❌ updateEnvelope failed:', error);
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to update envelope' 
            });
            throw error;
        }
    },

    deleteEnvelope: async (envelopeId: string): Promise<void> => {
        try {
            set({ isLoading: true, error: null });
            
            const currentUser = requireAuth();
            
            // Update local state FIRST (optimistic)
            set(state => ({
                envelopes: state.envelopes.filter(env => env.id !== envelopeId),
                isLoading: false
            }));
            
            // Hard-delete from backend (fire-and-forget to avoid real-time listener cascade)
            budgetService.deleteEnvelope(currentUser.id, envelopeId)
                .catch(err => logger.error('❌ Backend hard-delete failed:', err));
            
            logger.log('✅ Hard-deleted envelope:', envelopeId);
            
        } catch (error) {
            logger.error('❌ deleteEnvelope failed:', error);
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to delete envelope' 
            });
            throw error;
        }
    },

    reorderEnvelopes: async (orderedIds: string[]): Promise<void> => {
        try {
            set({ isLoading: true, error: null });
            
            const state = get();
            const orderMap = new Map<string, number>();
            orderedIds.forEach((id, index) => {
                orderMap.set(id, index);
            });

            const updatedEnvelopes = state.envelopes.map((env) => {
                if (!orderMap.has(env.id)) return env;
                const nextOrder = orderMap.get(env.id)!;
                if (env.orderIndex === nextOrder) return env;
                return {
                    ...env,
                    orderIndex: nextOrder,
                };
            });

            const changedEnvelopes = updatedEnvelopes.filter((env, index) => env !== state.envelopes[index]);

            if (!changedEnvelopes.length) {
                set({ isLoading: false });
                return;
            }

            const currentUser = requireAuth();
            
            // Update in backend
            await budgetService.reorderEnvelopes(currentUser.id, changedEnvelopes);
            
            // Update local state
            set({
                envelopes: updatedEnvelopes,
                isLoading: false
            });
            
            logger.log('✅ Reordered envelopes');
            
        } catch (error) {
            logger.error('❌ reorderEnvelopes failed:', error);
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to reorder envelopes' 
            });
            throw error;
        }
    },

    renameEnvelope: async (envelopeId: string, newName: string): Promise<void> => {
        try {
            set({ isLoading: true, error: null });
            
            const state = get();
            const envelope = state.envelopes.find(env => env.id === envelopeId);
            if (!envelope) {
                throw new Error('Envelope not found');
            }
            
            // Update local state immediately
            set(state => ({
                envelopes: state.envelopes.map(env =>
                    env.id === envelopeId ? { ...env, name: newName } : env
                ),
                isLoading: true
            }));

            const currentUser = requireAuth();
            
            const updatedEnvelope = { ...envelope, name: newName };
            await budgetService.updateEnvelope(currentUser.id, updatedEnvelope);
            
            set({ isLoading: false });
            logger.log('✅ Renamed envelope:', envelopeId);
            
        } catch (error) {
            logger.error('❌ renameEnvelope failed:', error);
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to rename envelope' 
            });
            throw error;
        }
    },

    removeEnvelopeFromMonth: async (envelopeId: string, month: string) => {
        try {
            set({ isLoading: true, error: null });
            logger.log(`🗑️ Removing envelope ${envelopeId} from month ${month}`);

            const state = get();
            
            // 1. Delete Allocation for this month
            const allocation = state.allocations[month]?.find(a => a.envelopeId === envelopeId);
            if (allocation) {
                await get().deleteEnvelopeAllocation(allocation.id, month);
            } else {
                logger.log(`⚠️ No allocation found for envelope ${envelopeId} in ${month}`);
            }

            // 2. Delete Transactions for this month
            const transactionsToDelete = state.transactions.filter(t => 
                t.envelopeId === envelopeId && 
                (t.month === month || t.date.startsWith(month))
            );

            if (transactionsToDelete.length > 0) {
                logger.log(`🗑️ Deleting ${transactionsToDelete.length} transactions for envelope ${envelopeId} in ${month}`);
                
                // Execute deletions in parallel
                await Promise.all(transactionsToDelete.map(tx => get().deleteTransaction(tx.id)));
            }

            // 3. DO NOT delete the global envelope definition
            // The envelope remains in 'state.envelopes' but will be hidden from the month view
            // because it no longer has an allocation or transactions in this month.

            set({ isLoading: false });
            logger.log(`✅ Removed envelope ${envelopeId} from month ${month}`);

        } catch (error) {
            logger.error(`❌ removeEnvelopeFromMonth failed:`, error);
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to remove envelope from month' 
            });
            throw error;
        }
    },

    updatePiggybankContribution: async (envelopeId: string, newAmount: number): Promise<void> => {
        try {
            set({ isLoading: true, error: null });
            
            logger.log('🔧 Updating piggybank contribution:', { envelopeId, newAmount });
            
            const currentUser = requireAuth();
            
            // Find the piggybank envelope
            const piggybank = get().envelopes.find(env => env.id === envelopeId && env.isPiggybank);
            if (!piggybank) {
                throw new Error('Piggybank not found');
            }
            
            // Update the envelope with the new contribution amount
            const updatedEnvelope: Envelope = {
                ...piggybank,
                lastUpdated: new Date().toISOString(),
                piggybankConfig: {
                    monthlyContribution: newAmount,
                    targetAmount: piggybank.piggybankConfig?.targetAmount,
                    color: piggybank.piggybankConfig?.color,
                    icon: piggybank.piggybankConfig?.icon,
                    paused: piggybank.piggybankConfig?.paused ?? false, // Ensure boolean, not undefined
                    ...(piggybank.piggybankConfig?.startMonth
                        ? { startMonth: piggybank.piggybankConfig.startMonth }
                        : {}),
                },
            };
            
            logger.log('📤 Updating envelope in Firestore:', updatedEnvelope);
            await budgetService.updateEnvelope(currentUser.id, updatedEnvelope);
            logger.log('✅ Envelope updated successfully');
            
            // Update local state
            set(state => ({
                envelopes: state.envelopes.map(env => 
                    env.id === envelopeId ? updatedEnvelope : env
                ),
                isLoading: false
            }));
            
            // Update the piggybank contribution (this creates the allocation transaction)
            if (!piggybank.piggybankConfig?.paused) {
                try {
                    await get().setEnvelopeAllocation(envelopeId, newAmount);
                    
                    // Check if transaction was created
                    setTimeout(() => {
                        const allocationTx = get().transactions.find(tx => 
                            tx.envelopeId === envelopeId && 
                            (tx.description === 'Monthly Allocation' || tx.description === 'Piggybank Contribution')
                        );
                        if (!allocationTx) {
                            logger.warn('⚠️ Piggybank contribution transaction not found after update');
                        }
                    }, 1000);
                } catch (error) {
                    logger.error('❌ Failed to update piggybank contribution:', error);
                }
            }
            
            logger.log('✅ Piggybank contribution updated successfully');
            
        } catch (error) {
            logger.error('❌ updatePiggybankContribution failed:', error);
            set({ 
                isLoading: false, 
                error: error instanceof Error ? error.message : 'Failed to update piggybank contribution' 
            });
            throw error;
        }
    },

    convertEnvelopeToPiggybank: async (
        envelopeId: string,
        config: {
            name?: string;
            monthlyContribution: number;
            targetAmount?: number;
            color?: string;
            icon?: string;
            paused?: boolean;
            includeHistory: boolean;
        }
    ): Promise<void> => {
        try {
            set({ isLoading: true, error: null });

            const currentUser = requireAuth();
            const state = get();
            const envelope = state.envelopes.find(env => env.id === envelopeId);
            if (!envelope) {
                throw new Error('Envelope not found');
            }
            if (envelope.isPiggybank) {
                throw new Error('Envelope is already a piggybank');
            }

            const currentMonth = state.currentMonth;
            const paused = config.paused ?? false;
            const monthlyContribution = config.monthlyContribution;
            const startMonth = config.includeHistory ? undefined : currentMonth;

            // If including full history, ensure all transactions for this envelope are loaded first
            if (config.includeHistory) {
                await get().fetchTransactionsForEnvelope(envelopeId);
            }

            // Convert any existing regular "Budgeted" transaction in currentMonth in-place
            // so setEnvelopeAllocation never creates a duplicate "Piggybank Contribution" transaction
            const existingBudgetTx = get().transactions.find(tx =>
                tx.envelopeId === envelopeId &&
                tx.month === currentMonth &&
                (tx.description === 'Budgeted' || tx.description === 'Monthly Budget Allocation')
            );

            if (existingBudgetTx) {
                if (paused || monthlyContribution <= 0) {
                    await get().deleteTransaction(existingBudgetTx.id);
                } else {
                    await get().updateTransaction({
                        ...existingBudgetTx,
                        description: 'Piggybank Contribution',
                        amount: monthlyContribution,
                        isAutomatic: true,
                    });
                }
            }

            // Compute next piggybank orderIndex so it appends cleanly to the Piggybanks section
            const existingPiggybanks = get().envelopes.filter(e => e.isPiggybank && e.isActive !== false);
            const maxPiggybankOrder = existingPiggybanks.reduce(
                (max, pb) => Math.max(max, pb.orderIndex ?? 0),
                -1
            );

            // Compute piggybank balance from applicable transactions
            const applicableTxs = get().transactions.filter(t => {
                if (t.envelopeId !== envelopeId) return false;
                const txMonth = t.month || toMonthKey(t.date);
                if (startMonth && txMonth < startMonth) return false;
                if (txMonth > currentMonth) return false;
                return true;
            });
            const computedBalance = applicableTxs.reduce(
                (acc, t) => acc + (t.type === 'Income' ? (t.amount || 0) : -(t.amount || 0)),
                0
            );

            const piggybankConfig: NonNullable<Envelope['piggybankConfig']> = {
                monthlyContribution,
                color: config.color || '#3B82F6',
                icon: config.icon || 'piggy-bank',
                paused,
            };
            if (config.targetAmount && config.targetAmount > 0) {
                piggybankConfig.targetAmount = config.targetAmount;
            }
            if (startMonth) {
                piggybankConfig.startMonth = startMonth;
            }

            const updatedEnvelope: Envelope = {
                ...envelope,
                name: config.name?.trim() || envelope.name,
                isPiggybank: true,
                piggybankConfig,
                currentBalance: computedBalance,
                orderIndex: maxPiggybankOrder + 1,
                lastUpdated: new Date().toISOString(),
            };

            await budgetService.updateEnvelope(currentUser.id, updatedEnvelope);

            set(s => ({
                envelopes: s.envelopes.map(env =>
                    env.id === envelopeId ? updatedEnvelope : env
                ),
                isLoading: false,
            }));

            // Sync current month's allocation (updates Available to Budget & creates Piggybank Contribution if none existed)
            await get().setEnvelopeAllocation(envelopeId, paused ? 0 : monthlyContribution, currentMonth);

            logger.log('✅ Converted envelope to piggybank:', envelopeId);
        } catch (error) {
            logger.error('❌ convertEnvelopeToPiggybank failed:', error);
            set({
                isLoading: false,
                error: error instanceof Error ? error.message : 'Failed to convert envelope to piggybank',
            });
            throw error;
        }
    },
});
