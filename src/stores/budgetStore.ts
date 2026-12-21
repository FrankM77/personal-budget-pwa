import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import { useAuthStore } from './authStore';
import { setupEnvelopeStoreRealtime } from './envelopeStoreRealtime';
import type { BudgetState } from './budgetStoreTypes';
import { createTransactionSlice } from './budgetStoreTransactions';
import { createEnvelopeSlice } from './budgetStoreEnvelopes';
import { createAllocationSlice } from './budgetStoreAllocations';
import { createCategorySlice } from './budgetStoreCategories';
import { createOnboardingSlice } from './budgetStoreOnboarding';
import { createSettingsSlice } from './budgetStoreSettings';
import { createDataSlice } from './budgetStoreData';

// Re-export the BudgetState type for consumers
export type { BudgetState } from './budgetStoreTypes';

// Helper function to get current user ID
const getCurrentUserId = () => {
  const authStore = useAuthStore.getState();
  return authStore.currentUser?.id || '';
};

export const useBudgetStore = create<BudgetState>()(
  devtools(
    persist(
      (set, get) => ({
        // Initial State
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
        isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
        isOnboardingActive: false,
        isOnboardingCompleted: false, // Will be set per-user in checkAndStartOnboarding
        guidedTutorialStep: null,
        guidedTutorialCompleted: false,
        isLoading: false,
        error: null,

        // Compose all action slices
        ...createTransactionSlice({ set, get }),
        ...createEnvelopeSlice({ set, get }),
        ...createAllocationSlice({ set, get }),
        ...createCategorySlice({ set, get }),
        ...createOnboardingSlice({ set, get }),
        ...createSettingsSlice({ set, get }),
        ...createDataSlice({ set, get }),
      }),
      {
        name: 'budget-storage',
        partialize: (state) => {
          const activeMonth = state.currentMonth;
          return {
            // Keep localStorage flat O(E + C): never persist multi-month or full transactions arrays.
            // Firestore persistentLocalCache (IndexedDB) holds offline transaction docs.
            envelopes: state.envelopes,
            categories: state.categories,
            appSettings: state.appSettings,
            currentMonth: activeMonth,
            isOnline: state.isOnline,
            incomeSources: activeMonth && state.incomeSources[activeMonth]
              ? { [activeMonth]: state.incomeSources[activeMonth] }
              : {},
            allocations: activeMonth && state.allocations[activeMonth]
              ? { [activeMonth]: state.allocations[activeMonth] }
              : {},
          };
        },
      }
    )
  )
);

// Setup real-time Firebase subscriptions and online/offline detection
// NOTE: Real-time listeners are now compatible with the new slice architecture
setupEnvelopeStoreRealtime({
  useBudgetStore: useBudgetStore as any,
  useAuthStore: useAuthStore as any,
  getCurrentUserId: getCurrentUserId,
});
