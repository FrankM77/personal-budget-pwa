import { TransactionService } from '../services/TransactionService';
import { pendingTransactionDeletions } from './budgetStoreTransactions';
import { EnvelopeService } from '../services/EnvelopeService';
import { AppSettingsService } from '../services/AppSettingsService';
import { CategoryService } from '../services/CategoryService';
import { budgetService } from '../services/budgetService';
import type { Envelope, AppSettings, Category } from '../models/types';
import logger from '../utils/logger';

type BudgetStoreLike = {
  getState: () => {
    isOnline: boolean;
    updateOnlineStatus: () => Promise<void>;
    handleUserLogout: () => void;
    currentMonth: string;
    incomeSources: Record<string, any[]>;
    allocations: Record<string, any[]>;
    categories: Category[];
    isAuthenticated?: boolean;
  };
  setState: (partial: any) => void;
  subscribe: (listener: (state: any) => void) => () => void;
};

type AuthStoreLike = {
  getState: () => { isAuthenticated: boolean; currentUser: { id: string } | null };
  subscribe: (listener: (state: any) => void) => () => void;
};

// Helper functions for real-time sync data conversion
// Note: convertFirebaseTransaction no longer needed since TransactionService returns Transaction[] directly

const convertFirebaseEnvelope = (firebaseEnv: any): Envelope => ({
  id: firebaseEnv.id,
  name: firebaseEnv.name || '',
  currentBalance: firebaseEnv.currentBalance || 0,
  lastUpdated: firebaseEnv.lastUpdated?.toDate?.() ? firebaseEnv.lastUpdated.toDate().toISOString() : firebaseEnv.lastUpdated,
  isActive: firebaseEnv.isActive ?? true,
  orderIndex: firebaseEnv.orderIndex ?? 0,
  userId: firebaseEnv.userId || undefined,
  createdAt: firebaseEnv.createdAt?.toDate?.() ? firebaseEnv.createdAt.toDate().toISOString() : firebaseEnv.createdAt,
  isPiggybank: firebaseEnv.isPiggybank,
  piggybankConfig: firebaseEnv.piggybankConfig,
  categoryId: firebaseEnv.categoryId
});

const convertFirebaseCategory = (firebaseCat: any): Category => ({
  id: firebaseCat.id,
  userId: firebaseCat.userId,
  name: firebaseCat.name,
  orderIndex: firebaseCat.orderIndex,
  isArchived: firebaseCat.isArchived,
  isDefault: firebaseCat.isDefault,
  createdAt: firebaseCat.createdAt?.toDate?.() ? firebaseCat.createdAt.toDate().toISOString() : firebaseCat.createdAt,
  updatedAt: firebaseCat.updatedAt?.toDate?.() ? firebaseCat.updatedAt.toDate().toISOString() : firebaseCat.updatedAt,
});

// Setup real-time Firebase subscriptions for cross-tab/device sync
const setupRealtimeSubscriptions = (budgetStore: any, userId: string) => {
  const setupStartTime = Date.now();
  
  // Prevent duplicate subscriptions
  if ((window as any).__firebaseUnsubscribers) {
    logger.debug('[LOADING-DEBUG] Real-time subscriptions already active, skipping setup');
    return;
  }

  logger.debug('[LOADING-DEBUG] Setting up real-time Firebase subscriptions...', { setupStartTime });

  // Get current month for income sources and allocations
  const currentMonth = budgetStore.getState().currentMonth;
  logger.log('📅 Current month for subscriptions:', currentMonth);

  // Subscribe to envelopes
  const unsubscribeEnvelopes = EnvelopeService.subscribeToEnvelopes(userId, (firebaseEnvelopes) => {
    logger.log('🔄 Real-time sync: Envelopes updated', firebaseEnvelopes.length);
    const envelopes = firebaseEnvelopes.map(convertFirebaseEnvelope);
    budgetStore.setState({ envelopes });
  });

  // Transaction unsubscribers map (managed per month)
  const transactionUnsubscribers: Record<string, () => void> = {};

  const setupTransactionSubscription = (month: string) => {
    if (transactionUnsubscribers[month]) return;

    transactionUnsubscribers[month] = TransactionService.subscribeToTransactionsByMonth(userId, month, (firebaseTransactions) => {
      logger.log(`🔄 Real-time sync: Transactions updated for ${month}`, firebaseTransactions.length);
      
      const currentState = budgetStore.getState();
      const firebaseTxIds = new Set(firebaseTransactions.map((tx: any) => tx.id));

      // Prune pending deletions that Firestore has already removed
      for (const deletedId of Array.from(pendingTransactionDeletions)) {
        if (!firebaseTxIds.has(deletedId)) {
          pendingTransactionDeletions.delete(deletedId);
        }
      }
      
      // Filter out transactions that have been optimistically deleted locally
      // but may not yet be reflected in Firestore's snapshot
      const filteredFirebaseTransactions = firebaseTransactions.filter((tx: any) => {
        return !pendingTransactionDeletions.has(tx.id);
      });
      
      const otherMonthsTransactions = currentState.transactions.filter((tx: any) => tx.month !== month);

      // Merge: other months + fresh Firebase txs for this month (deduped)
      const mergedMap = new Map<string, any>();
      [...otherMonthsTransactions, ...filteredFirebaseTransactions]
        .forEach((tx: any) => mergedMap.set(tx.id, tx));
      const updatedTransactions = Array.from(mergedMap.values());

      budgetStore.setState({ transactions: updatedTransactions });
    });
  };

  // Initial subscription for current month and any already loaded months
  const initialMonths = [
    budgetStore.getState().currentMonth,
    ...(budgetStore.getState().loadedTransactionMonths || [])
  ];
  
  // Remove duplicates and subscribe
  Array.from(new Set(initialMonths)).forEach(month => {
    if (month) setupTransactionSubscription(month);
  });

  // Subscribe to categories
  const categoryService = CategoryService.getInstance();
  const unsubscribeCategories = categoryService.subscribeToCategories(userId, (firebaseCategories: any[]) => {
    logger.log('🔄 Real-time sync: Categories updated', firebaseCategories.length);
    const categories = firebaseCategories.map(convertFirebaseCategory);
    
    // Deduplicate categories by ID to prevent UI glitches
    const uniqueCategories = Array.from(new Map(categories.map(c => [c.id, c])).values());
    
    if (uniqueCategories.length !== categories.length) {
      logger.warn('⚠️ Duplicate categories detected in real-time update, deduplicating...');
    }
    
    budgetStore.setState({ categories: uniqueCategories });
  });

  // Subscribe to app settings
  const unsubscribeSettings = AppSettingsService.subscribeToAppSettings(userId, (firebaseSettings: AppSettings | null) => {
    logger.log('🔄 Real-time sync: Settings updated', firebaseSettings ? 'found' : 'null');
    
    // Get current state to preserve local changes
    const currentState = budgetStore.getState();
    
    if (firebaseSettings) {
      // Merge Firebase settings with current local state
      // This preserves any local changes that haven't synced yet
      const mergedSettings: AppSettings = {
        ...currentState.appSettings,
        ...firebaseSettings,
        // Preserve paymentSources from local state if Firebase doesn't have them
        paymentSources: firebaseSettings.paymentSources ?? currentState.appSettings?.paymentSources ?? []
      };
      
      budgetStore.setState({ appSettings: mergedSettings });
    } else {
      // If Firebase settings are null, keep current local state
      // This prevents losing local data during sync issues
      logger.log('⚠️ Firebase settings null, preserving local state');
    }
  });

  // Subscribe to monthly budget (Income Sources & Allocations)
  const unsubscribeMonthlyBudget = budgetService.subscribeToMonthlyBudget(userId, currentMonth, (data) => {
      logger.log(`🔄 Real-time sync: Monthly budget updated (${data.incomeSources.length} sources, ${data.allocations.length} allocations)`);
      const currentState = budgetStore.getState();
      budgetStore.setState({ 
        incomeSources: {
          ...currentState.incomeSources,
          [currentMonth]: data.incomeSources
        },
        allocations: {
          ...currentState.allocations,
          [currentMonth]: data.allocations
        }
      });
  });

  // Store unsubscribe functions for cleanup if needed
  (window as any).__firebaseUnsubscribers = {
    envelopes: unsubscribeEnvelopes,
    transactionMonths: transactionUnsubscribers,
    categories: unsubscribeCategories,
    settings: unsubscribeSettings,
    monthlyBudget: unsubscribeMonthlyBudget,
    setupTransactionSubscription // Expose this so it can be called when loadedTransactionMonths changes
  };

  logger.debug('[LOADING-DEBUG] Real-time subscriptions setup complete', {
    elapsedMs: Date.now() - setupStartTime
  });
};

export const setupEnvelopeStoreRealtime = (params: {
  useBudgetStore: BudgetStoreLike;
  useAuthStore: AuthStoreLike;
  getCurrentUserId: () => string;
}) => {
  const { useBudgetStore, useAuthStore, getCurrentUserId } = params;

  // Setup online/offline detection and real-time sync after store creation
  if (typeof window === 'undefined') return;

  // Listen to browser online/offline events
  window.addEventListener('online', async () => {
    logger.log('📡 Browser online event detected');
    useBudgetStore.setState({ isOnline: true });
  });

  window.addEventListener('offline', () => {
    logger.log('📴 Browser offline event detected');
    useBudgetStore.setState({ isOnline: false });
  });

  // Initial status check
  useBudgetStore.setState({ isOnline: navigator.onLine });

  // Check if user is already authenticated on app load
  const initialAuthState = useAuthStore.getState();
  if (initialAuthState.isAuthenticated && initialAuthState.currentUser) {
    logger.log('✅ User already authenticated on app load, setting up real-time subscriptions');
    setupRealtimeSubscriptions(useBudgetStore, getCurrentUserId());
  }

  // Track subscribed months and active monthlyBudget month
  let lastProcessedMonths: string[] = [];
  let lastSubscribedCurrentMonth: string | null = useBudgetStore.getState().currentMonth || null;

  // Listen for authentication changes
  useAuthStore.subscribe((state) => {
    if (state.isAuthenticated && state.currentUser) {
      // User has logged in, set up real-time subscriptions
      logger.log('✅ User authenticated, setting up real-time subscriptions');
      lastSubscribedCurrentMonth = useBudgetStore.getState().currentMonth || null;
      setupRealtimeSubscriptions(useBudgetStore, getCurrentUserId());
    } else if (!state.isAuthenticated && !state.isLoading) {
      // User has logged out, clear their data and unsubscribe
      logger.log('👋 User logged out, clearing data and unsubscribing');

      // Clean up Firebase subscriptions
      if ((window as any).__firebaseUnsubscribers) {
        const unsubscribers = (window as any).__firebaseUnsubscribers;
        if (unsubscribers.envelopes) unsubscribers.envelopes();
        
        // Clean up all transaction month listeners
        if (unsubscribers.transactionMonths) {
          Object.values(unsubscribers.transactionMonths).forEach((unsub: any) => unsub());
        }

        if (unsubscribers.categories) unsubscribers.categories();
        if (unsubscribers.settings) unsubscribers.settings();
        if (unsubscribers.monthlyBudget) unsubscribers.monthlyBudget();
        delete (window as any).__firebaseUnsubscribers;
        logger.log('🧹 Cleaned up Firebase subscriptions');
      }

      lastProcessedMonths = [];
      lastSubscribedCurrentMonth = null;
      pendingTransactionDeletions.clear();
      useBudgetStore.getState().handleUserLogout();
    }
  });

  // Listen for month changes and new lazy-loaded months
  useBudgetStore.subscribe((state) => {
    // Check auth state from the auth store (not budget store which doesn't have isAuthenticated)
    const authState = useAuthStore.getState();
    if (!authState.isAuthenticated || !(window as any).__firebaseUnsubscribers) return;

    const unsubscribers = (window as any).__firebaseUnsubscribers;

    const currentMonths = Array.from(new Set([
      state.currentMonth,
      ...(state.loadedTransactionMonths || [])
    ])).filter(Boolean).sort();

    // Subscribe to any newly loaded transaction months
    const hasNewMonths = currentMonths.some(m => !lastProcessedMonths.includes(m));
    if (hasNewMonths) {
      const setupTxSub = unsubscribers.setupTransactionSubscription;
      if (setupTxSub) {
        currentMonths.forEach(month => {
          if (!lastProcessedMonths.includes(month)) {
            setupTxSub(month);
          }
        });
      }
      lastProcessedMonths = currentMonths;
    }

    // Always re-subscribe monthlyBudget whenever currentMonth changes (even when revisiting an earlier month)
    if (state.currentMonth && state.currentMonth !== lastSubscribedCurrentMonth) {
      const userId = getCurrentUserId();
      const targetMonth = state.currentMonth;
      if (userId) {
        if (unsubscribers.monthlyBudget) {
          unsubscribers.monthlyBudget();
        }
        lastSubscribedCurrentMonth = targetMonth;
        unsubscribers.monthlyBudget = budgetService.subscribeToMonthlyBudget(userId, targetMonth, (data) => {
          logger.log(`🔄 Real-time sync: Monthly budget updated for ${targetMonth}`);
          const currentState = useBudgetStore.getState();
          useBudgetStore.setState({ 
            incomeSources: {
              ...currentState.incomeSources,
              [targetMonth]: data.incomeSources
            },
            allocations: {
              ...currentState.allocations,
              [targetMonth]: data.allocations
            }
          });
        });
      }
    }
  });
};