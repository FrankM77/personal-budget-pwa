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

const MAX_ACTIVE_TRANSACTION_MONTHS = 2;

export const cleanupRealtimeSubscriptions = () => {
  if (typeof window === 'undefined' || !(window as any).__firebaseUnsubscribers) return;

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
};

// Setup real-time Firebase subscriptions for cross-tab/device sync
export const setupRealtimeSubscriptions = (budgetStore: any, userId: string) => {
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

  // Track initial snapshot readiness so init() doesn't issue duplicate one-shot getDocs() calls
  const readyFlags = {
    envelopes: false,
    categories: false,
    monthlyBudget: false,
    transactions: false,
  };
  let resolveReady: (() => void) | null = null;
  let isReadyResolved = false;
  const readyPromise = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  const markReady = (key: keyof typeof readyFlags) => {
    readyFlags[key] = true;
    if (
      !isReadyResolved &&
      readyFlags.envelopes &&
      readyFlags.categories &&
      readyFlags.monthlyBudget &&
      readyFlags.transactions
    ) {
      isReadyResolved = true;
      budgetStore.setState({ isLoading: false, error: null });
      resolveReady?.();
    }
  };

  // Subscribe to envelopes
  const unsubscribeEnvelopes = EnvelopeService.subscribeToEnvelopes(userId, (firebaseEnvelopes) => {
    logger.log('🔄 Real-time sync: Envelopes updated', firebaseEnvelopes.length);
    const envelopes = firebaseEnvelopes.map(convertFirebaseEnvelope);
    budgetStore.setState({ envelopes, isLoading: false });
    markReady('envelopes');
  });

  // Bounded transaction unsubscribers map (LRU order; max MAX_ACTIVE_TRANSACTION_MONTHS open at once)
  const transactionUnsubscribers: Record<string, () => void> = {};
  const subscribedMonthOrder: string[] = [];

  const evictOldTransactionListeners = (pinnedMonth?: string) => {
    while (subscribedMonthOrder.length > MAX_ACTIVE_TRANSACTION_MONTHS) {
      const oldestIdx = subscribedMonthOrder.findIndex((m) => m !== pinnedMonth);
      if (oldestIdx === -1) break;
      const [evictedMonth] = subscribedMonthOrder.splice(oldestIdx, 1);
      const unsub = transactionUnsubscribers[evictedMonth];
      if (unsub) {
        unsub();
        delete transactionUnsubscribers[evictedMonth];
        logger.log(`🧹 Unsubscribed stale transaction listener for ${evictedMonth}`);
      }
    }
  };

  const setupTransactionSubscription = (month: string, pinnedMonth?: string) => {
    if (!month) return;

    // If already subscribed, bump recency
    if (transactionUnsubscribers[month]) {
      const idx = subscribedMonthOrder.indexOf(month);
      if (idx !== -1) {
        subscribedMonthOrder.splice(idx, 1);
        subscribedMonthOrder.push(month);
      }
      evictOldTransactionListeners(pinnedMonth || month);
      return;
    }

    subscribedMonthOrder.push(month);
    evictOldTransactionListeners(pinnedMonth || month);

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

      const loadedMonths = currentState.loadedTransactionMonths || [];
      const nextLoadedMonths = loadedMonths.includes(month)
        ? loadedMonths
        : [...loadedMonths, month];

      budgetStore.setState({
        transactions: updatedTransactions,
        loadedTransactionMonths: nextLoadedMonths,
        isLoading: false,
      });

      if (month === currentMonth) {
        markReady('transactions');
      }
    });
  };

  // Subscribe ONLY to currentMonth on cold start (bounded — never fan out over historical months)
  if (currentMonth) {
    setupTransactionSubscription(currentMonth, currentMonth);
  } else {
    markReady('transactions');
  }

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
    markReady('categories');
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
      markReady('monthlyBudget');
  });

  // Store unsubscribe functions for cleanup if needed
  (window as any).__firebaseUnsubscribers = {
    envelopes: unsubscribeEnvelopes,
    transactionMonths: transactionUnsubscribers,
    categories: unsubscribeCategories,
    settings: unsubscribeSettings,
    monthlyBudget: unsubscribeMonthlyBudget,
    setupTransactionSubscription,
    readyPromise,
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

  // Track active subscribed month for both transactions and monthlyBudget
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
      cleanupRealtimeSubscriptions();
      lastSubscribedCurrentMonth = null;
      pendingTransactionDeletions.clear();
      useBudgetStore.getState().handleUserLogout();
    }
  });

  // Listen for currentMonth changes and swap bounded listeners
  useBudgetStore.subscribe((state) => {
    const authState = useAuthStore.getState();
    if (!authState.isAuthenticated || !(window as any).__firebaseUnsubscribers) return;

    const unsubscribers = (window as any).__firebaseUnsubscribers;

    // Whenever currentMonth changes, subscribe transactions (bounded to MAX_ACTIVE_TRANSACTION_MONTHS)
    // and swap the monthlyBudget listener to the new month.
    if (state.currentMonth && state.currentMonth !== lastSubscribedCurrentMonth) {
      const userId = getCurrentUserId();
      const targetMonth = state.currentMonth;
      if (userId) {
        lastSubscribedCurrentMonth = targetMonth;

        if (unsubscribers.setupTransactionSubscription) {
          unsubscribers.setupTransactionSubscription(targetMonth, targetMonth);
        }

        if (unsubscribers.monthlyBudget) {
          unsubscribers.monthlyBudget();
        }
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