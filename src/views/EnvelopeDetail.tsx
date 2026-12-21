import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../stores/budgetStore';
import { useToastStore } from '../stores/toastStore';
import { toDate, toMonthKey } from '../utils/dateUtils';
import type { Transaction, Envelope } from '../models/types';
import { Trash, ArrowUpCircle, ArrowDownCircle, ArrowRightLeft, PiggyBank, RefreshCw } from 'lucide-react';
import TransactionModal from '../components/modals/TransactionModal';
import TransferModal from '../components/modals/TransferModal';
import { PiggybankModal, type ConvertPiggybankPayload } from '../components/modals/PiggybankModal';
import EnvelopeTransactionRow from '../components/EnvelopeTransactionRow';
import { SwipeableRow } from '../components/ui/SwipeableRow';
import { AnimatePresence, motion } from 'framer-motion';
import { formatCurrency } from '../utils/formatters';
import logger from '../utils/logger';

// Removed unused formatDate function

const EnvelopeDetail: React.FC = () => {
    // Rule #4: Get the ID from the route params
    const { id } = useParams<{ id: string }>();
    // Rule #2: Map @ObservedObject (viewModel) to Zustand store
    const { 
        envelopes, 
        transactions, 
        fetchData, 
        isLoading, 
        deleteEnvelope, 
        removeEnvelopeFromMonth,
        renameEnvelope, 
        updateTransaction, 
        deleteTransaction, 
        getEnvelopeBalance, 
        currentMonth,
        allocations,
        incomeSources,
        setEnvelopeAllocation,
        updatePiggybankContribution,
        convertEnvelopeToPiggybank,
        updateEnvelope,
        fetchTransactionsForEnvelope,
        recalculatePiggybankBalance
    } = useBudgetStore(
      useShallow((s) => ({
        envelopes: s.envelopes,
        transactions: s.transactions,
        fetchData: s.fetchData,
        isLoading: s.isLoading,
        deleteEnvelope: s.deleteEnvelope,
        removeEnvelopeFromMonth: s.removeEnvelopeFromMonth,
        renameEnvelope: s.renameEnvelope,
        updateTransaction: s.updateTransaction,
        deleteTransaction: s.deleteTransaction,
        getEnvelopeBalance: s.getEnvelopeBalance,
        currentMonth: s.currentMonth,
        allocations: s.allocations,
        incomeSources: s.incomeSources,
        setEnvelopeAllocation: s.setEnvelopeAllocation,
        updatePiggybankContribution: s.updatePiggybankContribution,
        convertEnvelopeToPiggybank: s.convertEnvelopeToPiggybank,
        updateEnvelope: s.updateEnvelope,
        fetchTransactionsForEnvelope: s.fetchTransactionsForEnvelope,
        recalculatePiggybankBalance: s.recalculatePiggybankBalance,
      }))
    );
    const showToast = useToastStore((s) => s.showToast);

    // Rule #2: Map @State (envelope, showingAddMoney, etc.) to useState
    const navigate = useNavigate();
    const location = useLocation();
    const [showingAddMoney, setShowingAddMoney] = useState(false);
    const [showingSpendMoney, setShowingSpendMoney] = useState(false);
    const [showingTransfer, setShowingTransfer] = useState(false);
    const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
    const [isPiggybankModalOpen, setIsPiggybankModalOpen] = useState(false);
    const [isRecalculating, setIsRecalculating] = useState(false);
    
    // Budget Editing State
    const [isEditingBudget, setIsEditingBudget] = useState(false);
    const [budgetInput, setBudgetInput] = useState('');
    const budgetInputRef = useRef<HTMLInputElement>(null);
    const isSavingRef = useRef(false);

    // Load data from Firebase on mount (only if no data exists)
    useEffect(() => {
      if (envelopes.length === 0) {
        fetchData();
      }
    }, []); // Empty dependency array - only run once on mount

    const currentEnvelope = envelopes.find(e => e.id === id);

    // Fetch historical transactions for Piggybank only if it spans earlier months
    useEffect(() => {
        const startMonth = currentEnvelope?.piggybankConfig?.startMonth;
        if (currentEnvelope?.isPiggybank && currentEnvelope.id && startMonth !== currentMonth) {
            fetchTransactionsForEnvelope(currentEnvelope.id);
        }
    }, [currentEnvelope?.isPiggybank, currentEnvelope?.id, currentEnvelope?.piggybankConfig?.startMonth, currentMonth, fetchTransactionsForEnvelope]);

    const handleSavePiggybank = async (piggybankData: Partial<Envelope>) => {
        if (!currentEnvelope) return;
        try {
            // Merge the existing piggybank with the updated data
            const updatedEnvelope: Envelope = {
                ...currentEnvelope,
                ...piggybankData,
                id: currentEnvelope.id!,
                userId: currentEnvelope.userId,
                currentBalance: currentEnvelope.currentBalance,
                lastUpdated: new Date().toISOString(),
                isActive: currentEnvelope.isActive,
                orderIndex: currentEnvelope.orderIndex
            };
            
            await updateEnvelope(updatedEnvelope);

            // Sync current month's allocation & Piggybank Contribution transaction so
            // Available to Budget on the main screen reflects the new contribution or pause state
            if (updatedEnvelope.isPiggybank) {
                const effectiveAllocation = updatedEnvelope.piggybankConfig?.paused
                    ? 0
                    : (updatedEnvelope.piggybankConfig?.monthlyContribution ?? 0);
                await setEnvelopeAllocation(currentEnvelope.id!, effectiveAllocation, currentMonth);
            }

            showToast('Piggybank updated successfully', 'success');
            setIsPiggybankModalOpen(false);
        } catch (error) {
            logger.error('Failed to update piggybank:', error);
            showToast('Failed to update piggybank', 'error');
        }
    };

    const handleConvertToPiggybank = async (config: ConvertPiggybankPayload) => {
        if (!currentEnvelope?.id) return;
        await convertEnvelopeToPiggybank(currentEnvelope.id, config);
        showToast(`Converted "${config.name}" to a Piggybank`, 'success');
        setIsPiggybankModalOpen(false);
    };

    // Determine Budgeted Amount
    const budgetedAmount = currentEnvelope?.isPiggybank 
        ? (currentEnvelope.piggybankConfig?.monthlyContribution || 0)
        : (allocations[currentMonth]?.find(a => a.envelopeId === id)?.budgetedAmount || 0);

    // Initialize budget input when opening edit mode
    useEffect(() => {
        if (isEditingBudget) {
            setBudgetInput(budgetedAmount.toString());
            // Focus input after render
            setTimeout(() => {
                budgetInputRef.current?.focus();
                budgetInputRef.current?.select();
            }, 50);
        }
    }, [isEditingBudget, budgetedAmount]);

    // Calculate Available to Budget
    const calculateAvailableToBudget = (projectedAmount?: number) => {
        const monthIncome = (incomeSources[currentMonth] || []).reduce((sum, s) => sum + s.amount, 0);
        const monthAllocations = (allocations[currentMonth] || []);
        
        // Filter allocations for active envelopes only
        // AND map to use projected amount for current envelope if provided
        const activeAllocations = monthAllocations.map(alloc => {
            // Check if this allocation belongs to the current envelope
            if (currentEnvelope && alloc.envelopeId === currentEnvelope.id && projectedAmount !== undefined) {
                return { ...alloc, budgetedAmount: projectedAmount };
            }
            return alloc;
        }).filter(alloc => {
            // If we are projecting a NEW allocation for this envelope (it didn't exist before)
            // we need to make sure we don't double count or miss it.
            // Actually, if it didn't exist, it won't be in monthAllocations to be mapped.
            // So we need to handle "new allocation" case separately.
            
            const env = envelopes.find(e => e.id === alloc.envelopeId);
            if (!env) return false;
            return env.isActive !== false;
        });

        // Calculate total from existing (potentially modified) allocations
        let totalAllocated = activeAllocations.reduce((sum, a) => sum + a.budgetedAmount, 0);

        // If we are editing, and the current envelope didn't have an allocation in the list yet
        // (e.g. it was 0 or just created), we need to add the projected amount to the total
        if (projectedAmount !== undefined && currentEnvelope) {
            const hasExistingAllocation = monthAllocations.some(a => a.envelopeId === currentEnvelope.id);
            if (!hasExistingAllocation) {
                totalAllocated += projectedAmount;
            }
        }

        return monthIncome - totalAllocated;
    };

    // Use projected amount if editing, otherwise use stored data
    const projectedAvailableToBudget = isEditingBudget 
        ? calculateAvailableToBudget(parseFloat(budgetInput) || 0)
        : calculateAvailableToBudget();

    const availableToBudget = projectedAvailableToBudget;

    const handleBudgetSave = async () => {
        if (!currentEnvelope || isSavingRef.current) return;
        
        const newAmount = parseFloat(budgetInput);
        if (isNaN(newAmount) || newAmount < 0) {
            showToast("Please enter a valid positive number", "error");
            return;
        }

        isSavingRef.current = true;
        try {
            if (currentEnvelope.isPiggybank) {
                await updatePiggybankContribution(currentEnvelope.id, newAmount);
            } else {
                await setEnvelopeAllocation(currentEnvelope.id, newAmount);
            }
            setIsEditingBudget(false);
        } catch (error) {
            logger.error("Failed to save budget:", error);
            showToast("Failed to update budget", "error");
        } finally {
            isSavingRef.current = false;
        }
    };


    // Handle case where envelope is not found (404 equivalent)
    if (!currentEnvelope) {
        if (isLoading) {
            return (
                <div className="flex justify-center items-center h-screen bg-white dark:bg-black text-gray-900 dark:text-white">
                    <p>Loading envelope...</p>
                </div>
            );
        } else {
            return (
                <div className="flex justify-center items-center h-screen bg-white dark:bg-black text-gray-900 dark:text-white">
                    <p>Envelope not found.</p>
                </div>
            );
        }
    }

    const envelopeTransactions = transactions
        .filter(t => t.envelopeId === currentEnvelope.id)
        .filter(t => {
            // Filter out internal allocation transactions to declutter UI
            if (t.description === 'Budgeted' || t.description === 'Piggybank Contribution') {
                return false;
            }

            // If it's a piggybank, respect startMonth when set; otherwise fall back to createdAt
            if (currentEnvelope.isPiggybank) {
                const startMonth = currentEnvelope.piggybankConfig?.startMonth || undefined;
                if (startMonth) {
                    const txMonth = t.month || toMonthKey(t.date);
                    return txMonth >= startMonth && txMonth <= currentMonth;
                }
                if (!currentEnvelope.createdAt) return true; // Legacy piggybanks with no creation date
                
                // Use the safe toDate parser to avoid "Invalid Time Value"
                const createdDateStr = toDate(currentEnvelope.createdAt).toISOString().split('T')[0];
                const transactionDateStr = toDate(t.date).toISOString().split('T')[0];
                
                return transactionDateStr >= createdDateStr;
            }
            // For regular envelopes, filter by current month
            return t.month === currentMonth || !t.month;
        })
        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    // Rule #2: @Environment(\.dismiss) maps to navigate(-1)
    const handleDone = () => {
        // If user came from global FAB flow, navigate to home instead of back
        if (location.state?.fromGlobalFAB) {
            navigate('/');
        } else {
            navigate(-1);
        }
    };
    
    const handleDeleteEnvelope = () => {
        if (!id || !currentEnvelope) return;

        const envelopeName = currentEnvelope.name || 'Envelope';

        if (currentEnvelope.isPiggybank) {
            const envelopeToRestore = { ...currentEnvelope };
            deleteEnvelope(id);
            showToast(
                `Deleted "${envelopeName}"`,
                'neutral',
                () => useBudgetStore.getState().updateEnvelope(envelopeToRestore)
            );
        } else {
            // Capture data needed for undo BEFORE removing
            const allocationToRestore = allocations[currentMonth]?.find(a => a.envelopeId === id);
            const transactionsToRestore = transactions.filter(t =>
                t.envelopeId === id &&
                (t.month === currentMonth || t.date.startsWith(currentMonth))
            );

            removeEnvelopeFromMonth(id, currentMonth);

            showToast(
                `Removed "${envelopeName}"`,
                'neutral',
                async () => {
                    try {
                        const store = useBudgetStore.getState();

                        // Restore allocation if it existed
                        if (allocationToRestore) {
                            await store.setEnvelopeAllocation(id, allocationToRestore.budgetedAmount);
                        }

                        // Re-insert transactions
                        await Promise.all(
                            transactionsToRestore.map(tx => store.addTransaction(tx))
                        );

                        showToast(`Restored "${envelopeName}"`, 'success');
                    } catch (error) {
                        logger.error('❌ Failed to restore envelope from month:', error);
                        showToast('Failed to restore', 'error');
                    }
                }
            );
        }
        navigate(-1);
    };

    const handleReconcile = (transaction: Transaction) => {
        // Toggle reconciled status
        const updatedTx = {
            ...transaction,
            reconciled: !transaction.reconciled,
        };
        updateTransaction(updatedTx);
    }; 

    // Translate SwiftUI 'List' structure to Tailwind/Flexbox (Rule #1)
    return (
        <div className="min-h-screen bg-white dark:bg-black text-gray-900 dark:text-white p-4 pb-[calc(8rem+env(safe-area-inset-bottom))] max-w-4xl mx-auto">
            
            {/* --- Navigation Bar / Toolbar (Rule #4 / #1) --- */}
            <header className="flex justify-between items-center pt-[calc(env(safe-area-inset-top)+6px)] pb-2 sticky top-0 bg-white dark:bg-black z-10 border-b border-gray-100 dark:border-zinc-800">
                <button 
                    onClick={() => { 
                        if (currentEnvelope.isPiggybank) {
                            setIsPiggybankModalOpen(true);
                        } else {
                            const newName = prompt('Rename envelope:', currentEnvelope.name);
                            if (newName && newName.trim() && id) {
                                renameEnvelope(id, newName);
                            }
                        }
                    }} 
                    className="text-blue-600 dark:text-blue-400 font-medium"
                >
                    {currentEnvelope.isPiggybank ? 'Edit' : 'Rename'}
                </button>
                <h1 className="text-xl font-semibold text-gray-900 dark:text-white">{currentEnvelope.name}</h1>
                <button 
                    onClick={handleDone} 
                    className="text-blue-600 dark:text-blue-400 font-bold"
                >
                    Done
                </button>
            </header>

            {/* --- List Section 1: Balance Details (Rule #1: HStack/VStack -> Flexbox) --- */}
            <section className="mt-4 bg-white dark:bg-zinc-900 rounded-lg p-4 shadow-lg mb-4 border border-gray-100 dark:border-zinc-800">
                <div className="flex justify-between items-center mb-2">
                    <div className="flex items-center gap-2">
                        <span className="text-lg font-headline text-gray-900 dark:text-white">Current Balance</span>
                        {currentEnvelope.isPiggybank && (
                            <button
                                type="button"
                                disabled={isRecalculating}
                                onClick={async () => {
                                    if (!currentEnvelope.id || isRecalculating) return;
                                    setIsRecalculating(true);
                                    try {
                                        const recomputed = await recalculatePiggybankBalance(currentEnvelope.id);
                                        showToast(`Balance recalculated: ${formatCurrency(recomputed)}`, 'success');
                                    } catch (err) {
                                        logger.error('Failed to recalculate piggybank balance:', err);
                                        showToast('Failed to recalculate balance', 'error');
                                    } finally {
                                        setIsRecalculating(false);
                                    }
                                }}
                                title="Recalculate piggybank balance from Firestore history"
                                className="p-1 rounded-full text-gray-400 hover:text-blue-500 hover:bg-gray-100 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50"
                            >
                                <RefreshCw size={14} className={isRecalculating ? 'animate-spin' : ''} />
                            </button>
                        )}
                    </div>
                    {(() => {
                      const balance = getEnvelopeBalance(currentEnvelope.id!, currentMonth);
                      return (
                        <span
                          className={`text-xl font-bold ${
                            balance < 0
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-green-600 dark:text-green-400'
                          }`}
                        >
                            {formatCurrency(balance)}
                        </span>
                      );
                    })()}
                </div>
                
                {/* --- Budgeted Amount & Available Banner (New Requirement) --- */}
                <div className="mt-4 pt-4 border-t border-gray-100 dark:border-zinc-800">
                    <div className="flex justify-between items-center">
                        <span className="text-sm font-medium text-gray-500 dark:text-zinc-400">
                            {currentEnvelope.isPiggybank ? 'Monthly Contribution' : 'Budgeted This Month'}
                        </span>
                        
                        {isEditingBudget ? (
                            <form 
                                onSubmit={(e) => { e.preventDefault(); handleBudgetSave(); }}
                                className="flex items-center gap-2"
                            >
                                <input
                                    ref={budgetInputRef}
                                    type="number"
                                    step="0.01"
                                    value={budgetInput}
                                    onChange={(e) => setBudgetInput(e.target.value)}
                                    onBlur={handleBudgetSave}
                                    className="w-24 px-2 py-1 text-right font-semibold bg-gray-100 dark:bg-zinc-800 rounded border border-blue-500 focus:outline-none"
                                />
                            </form>
                        ) : (
                            <div 
                                onClick={() => setIsEditingBudget(true)}
                                className="px-2 py-1 -mr-2 rounded hover:bg-gray-100 dark:hover:bg-zinc-800 cursor-pointer transition-colors"
                            >
                                <span className="text-lg font-semibold text-gray-900 dark:text-white">
                                    {formatCurrency(budgetedAmount)}
                                </span>
                            </div>
                        )}
                    </div>
                    
                    {/* Left to Budget Banner */}
                    <div className={`mt-3 py-1.5 px-3 rounded-md flex justify-between items-center text-xs font-medium transition-colors ${
                        availableToBudget < 0 
                            ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300' 
                            : availableToBudget === 0
                                ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300'
                                : 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'
                    }`}>
                        <span>Left to Budget:</span>
                        <span>{formatCurrency(availableToBudget)}</span>
                    </div>
                </div>
            </section>

            {/* --- List Section 2: Action Buttons (Rule #1: Section -> Grouped Div) --- */}
            <section className="bg-white dark:bg-zinc-900 rounded-lg shadow-lg mb-4 divide-y divide-gray-100 dark:divide-zinc-800 border border-gray-100 dark:border-zinc-800">
                <button
                    className="flex items-center w-full p-4 text-left text-green-600 dark:text-green-400 hover:bg-gray-100 dark:hover:bg-zinc-800 transition duration-150"
                    onClick={() => setShowingAddMoney(true)}
                >
                    <ArrowUpCircle className="w-5 h-5 mr-3" />
                    Add Money
                </button>
                <button
                    className="flex items-center w-full p-4 text-left text-red-600 dark:text-red-400 hover:bg-gray-100 dark:hover:bg-zinc-800 transition duration-150"
                    onClick={() => setShowingSpendMoney(true)}
                >
                    <ArrowDownCircle className="w-5 h-5 mr-3" />
                    Spend Money
                </button>
                <button 
                    className="flex items-center w-full p-4 text-left text-blue-600 dark:text-blue-400 hover:bg-gray-100 dark:hover:bg-zinc-800 transition duration-150"
                    onClick={() => setShowingTransfer(true)}
                >
                    <ArrowRightLeft className="w-5 h-5 mr-3" />
                    Transfer Money
                </button>
            </section>

            {/* --- List Section 3: Transaction History --- */}
            <section className="mt-6">
                <h2 className="text-sm font-semibold uppercase text-gray-500 dark:text-zinc-400 mb-2 px-2">Transaction History</h2>
                <div className="bg-white dark:bg-zinc-900 rounded-lg shadow-lg divide-y divide-gray-100 dark:divide-zinc-800 border border-gray-100 dark:border-zinc-800">
                    {envelopeTransactions.length === 0 ? (
                        <p className="p-4 text-center text-gray-500 dark:text-zinc-400">
                            No transactions yet for this envelope.
                        </p>
                    ) : (
                        <AnimatePresence initial={false} mode="popLayout">
                            {envelopeTransactions.map(transaction => (
                                <motion.div
                                    key={transaction.id}
                                    layout
                                    initial={{ opacity: 0, height: 0 }}
                                    animate={{ opacity: 1, height: "auto" }}
                                    exit={{ opacity: 0, height: 0 }}
                                    transition={{ duration: 0.2 }}
                                >
                                    <SwipeableRow 
                                      disabled={transaction.isAutomatic}
                                      onDelete={async () => {
                                        if (!transaction.id) return;
                                        const transactionToRestore = { ...transaction };
                                        await deleteTransaction(transaction.id);
                                        showToast(
                                          'Transaction deleted',
                                          'neutral',
                                          () => useBudgetStore.getState().addTransaction(transactionToRestore)
                                        );
                                      }}
                                    >
                                        <EnvelopeTransactionRow
                                            transaction={transaction}
                                            onReconcile={() => handleReconcile(transaction)}
                                            onEdit={() => {
                                              if (transaction.isAutomatic) return;
                                              setEditingTransaction(transaction);
                                            }}
                                        />
                                    </SwipeableRow>
                                </motion.div>
                            ))}
                        </AnimatePresence>
                    )}
                </div>
            </section>

            {/* --- List Section 4: Convert & Delete Actions --- */}
            <div className="mt-8 space-y-3">
                {!currentEnvelope.isPiggybank && (
                    <button
                        className="w-full py-3 px-4 rounded-lg bg-white dark:bg-zinc-900 text-blue-600 dark:text-blue-400 font-semibold hover:bg-gray-100 dark:hover:bg-zinc-800 transition duration-150 flex items-center justify-center border border-gray-100 dark:border-zinc-800"
                        onClick={() => setIsPiggybankModalOpen(true)}
                    >
                        <PiggyBank className="w-5 h-5 mr-2" />
                        Convert to Piggybank
                    </button>
                )}
                <button 
                    className="w-full py-3 px-4 rounded-lg bg-white dark:bg-zinc-900 text-red-600 dark:text-red-400 font-semibold hover:bg-gray-100 dark:hover:bg-zinc-800 transition duration-150 flex items-center justify-center border border-gray-100 dark:border-zinc-800"
                    onClick={() => {
                        const message = currentEnvelope.isPiggybank 
                            ? `Are you sure you want to delete "${currentEnvelope.name}"? This will delete the piggybank and all its history.`
                            : `Are you sure you want to remove "${currentEnvelope.name}" from ${currentMonth}? This will delete all transactions for this month only.`;
                        
                        if (confirm(message)) {
                            handleDeleteEnvelope();
                        }
                    }}
                >
                    <Trash className="w-5 h-5 mr-2" />
                    Delete Envelope
                </button>
            </div>

            {/* Transaction Modal (for Add, Spend, and Edit) */}
            <TransactionModal
                isVisible={showingAddMoney || showingSpendMoney || !!editingTransaction}
                onClose={() => {
                    setShowingAddMoney(false);
                    setShowingSpendMoney(false);
                    setEditingTransaction(null);
                }}
                mode={showingAddMoney ? 'add' : showingSpendMoney ? 'spend' : 'edit'}
                currentEnvelope={currentEnvelope}
                initialTransaction={editingTransaction}
            />

            {/* Transfer Modal */}
            <TransferModal
                isVisible={showingTransfer}
                onClose={() => setShowingTransfer(false)}
                sourceEnvelope={currentEnvelope as any}
            />

            {/* Piggybank Edit / Convert Modal */}
            <PiggybankModal
                isOpen={isPiggybankModalOpen}
                onClose={() => setIsPiggybankModalOpen(false)}
                onSave={handleSavePiggybank}
                onConvert={handleConvertToPiggybank}
                existingPiggybank={currentEnvelope}
                mode={currentEnvelope.isPiggybank ? 'edit' : 'convert'}
                initialMonthlyContribution={budgetedAmount}
                currentMonthBalance={getEnvelopeBalance(currentEnvelope.id!, currentMonth)}
                currentMonth={currentMonth}
            />
        </div>
    );
};

export default EnvelopeDetail;
