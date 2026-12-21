import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getTransactionIndex, getEnvelopeMonthKey } from '../../utils/transactionIndex';
import type { Envelope, Transaction, Category, IncomeSource, EnvelopeAllocation } from '../../models/types';

const {
  mockUpdateBalance,
  mockUpdateTransaction,
  mockDeleteTransaction,
  mockGetTransactionsByEnvelope,
  mockSubscribeEnvelopes,
  mockSubscribeTxByMonth,
  mockSubscribeCategories,
  mockSubscribeSettings,
  mockSubscribeMonthlyBudget,
  mockGetEnvelopes,
  mockGetCategories,
  mockGetMonthData,
  mockGetTxByMonth,
} = vi.hoisted(() => ({
  mockUpdateBalance: vi.fn().mockResolvedValue(undefined),
  mockUpdateTransaction: vi.fn().mockResolvedValue(undefined),
  mockDeleteTransaction: vi.fn().mockResolvedValue(undefined),
  mockGetTransactionsByEnvelope: vi.fn().mockResolvedValue([]),
  mockSubscribeEnvelopes: vi.fn(),
  mockSubscribeTxByMonth: vi.fn(),
  mockSubscribeCategories: vi.fn(),
  mockSubscribeSettings: vi.fn(),
  mockSubscribeMonthlyBudget: vi.fn(),
  mockGetEnvelopes: vi.fn().mockResolvedValue([]),
  mockGetCategories: vi.fn().mockResolvedValue([]),
  mockGetMonthData: vi.fn().mockResolvedValue({ incomeSources: [], allocations: [] }),
  mockGetTxByMonth: vi.fn().mockResolvedValue([]),
}));

vi.mock('../../services/budgetService', () => ({
  BudgetService: {
    getInstance: () => ({
      updateTransaction: mockUpdateTransaction,
      deleteTransaction: mockDeleteTransaction,
      getTransactionsByEnvelope: mockGetTransactionsByEnvelope,
      getEnvelopes: mockGetEnvelopes,
      getMonthData: mockGetMonthData,
      getTransactionsByMonth: mockGetTxByMonth,
      subscribeToMonthlyBudget: mockSubscribeMonthlyBudget,
    }),
  },
  budgetService: {
    subscribeToMonthlyBudget: mockSubscribeMonthlyBudget,
  },
}));

vi.mock('../../services/EnvelopeService', () => ({
  EnvelopeService: {
    updateBalance: (...args: unknown[]) => mockUpdateBalance(...args),
    subscribeToEnvelopes: (...args: unknown[]) => mockSubscribeEnvelopes(...args),
  },
}));

vi.mock('../../services/TransactionService', () => ({
  TransactionService: {
    subscribeToTransactionsByMonth: (...args: unknown[]) => mockSubscribeTxByMonth(...args),
  },
}));

vi.mock('../../services/CategoryService', () => ({
  CategoryService: {
    getInstance: () => ({
      getCategories: mockGetCategories,
      subscribeToCategories: (...args: unknown[]) => mockSubscribeCategories(...args),
    }),
  },
}));

vi.mock('../../services/AppSettingsService', () => ({
  AppSettingsService: {
    subscribeToAppSettings: (...args: unknown[]) => mockSubscribeSettings(...args),
  },
}));

vi.mock('../authStore', () => ({
  useAuthStore: {
    getState: () => ({
      currentUser: { id: 'user-1', email: 'test@example.com' },
      isAuthenticated: true,
    }),
  },
}));

import { createTransactionSlice } from '../budgetStoreTransactions';
import { createDataSlice } from '../budgetStoreData';
import { setupRealtimeSubscriptions, cleanupRealtimeSubscriptions } from '../envelopeStoreRealtime';
import type { BudgetState } from '../budgetStoreTypes';

function createSliceStore(initial: Partial<BudgetState>) {
  let state: BudgetState = {
    envelopes: [],
    transactions: [],
    categories: [],
    appSettings: null,
    incomeSources: {},
    allocations: {},
    loadedTransactionMonths: ['2026-12'],
    loadedPiggybankIds: [],
    areAllTransactionsLoaded: false,
    currentMonth: '2026-12',
    isOnline: true,
    isOnboardingActive: false,
    isOnboardingCompleted: false,
    guidedTutorialStep: null,
    guidedTutorialCompleted: false,
    isLoading: false,
    error: null,
    ...initial,
  } as BudgetState;

  const set = (partial: Partial<BudgetState> | ((s: BudgetState) => Partial<BudgetState>)) => {
    const patch = typeof partial === 'function' ? partial(state) : partial;
    state = { ...state, ...patch };
  };
  const get = () => state;

  state = {
    ...state,
    ...createDataSlice({ set, get }),
    ...createTransactionSlice({ set, get }),
  };

  return { get, set };
}

describe('Phase 1 & Phase 2 scaling guarantees', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('indexes transactions in a single O(T) pass and caches by array reference', () => {
    const txs: Transaction[] = [
      { id: '1', userId: 'u', envelopeId: 'e1', amount: 50, date: '2026-12-01T12:00:00Z', month: '2026-12', description: 'a', type: 'Expense', reconciled: false },
      { id: '2', userId: 'u', envelopeId: 'e1', amount: 25, date: '2026-11-01T12:00:00Z', month: '2026-11', description: 'b', type: 'Expense', reconciled: false },
      { id: '3', userId: 'u', envelopeId: 'e2', amount: 100, date: '2026-12-05T12:00:00Z', month: '2026-12', description: 'c', type: 'Income', reconciled: false },
    ];

    const idx1 = getTransactionIndex(txs);
    const idx2 = getTransactionIndex(txs);
    expect(idx1).toBe(idx2); // WeakMap cache hit
    expect(idx1.byEnvelopeAndMonth.get(getEnvelopeMonthKey('e1', '2026-12'))).toHaveLength(1);
    expect(idx1.byEnvelope.get('e1')).toHaveLength(2);
    expect(idx1.byMonth.get('2026-12')).toHaveLength(2);
  });

  it('uses denormalized piggybank currentBalance on cold start without historical transactions loaded', () => {
    const pb: Envelope = {
      id: 'pb-car',
      name: 'Car Fund',
      currentBalance: 4250,
      lastUpdated: '2026-12-01T00:00:00Z',
      isActive: true,
      orderIndex: 0,
      isPiggybank: true,
      piggybankConfig: {
        monthlyContribution: 250,
        startMonth: '2024-01',
        paused: false,
      },
    };

    const store = createSliceStore({
      envelopes: [pb],
      // Only currentMonth transaction is in memory on cold start
      transactions: [
        { id: 't-dec', userId: 'user-1', envelopeId: 'pb-car', amount: 250, date: '2026-12-01T12:00:00Z', month: '2026-12', description: 'Piggybank Contribution', type: 'Income', reconciled: false },
      ],
      loadedPiggybankIds: [],
      currentMonth: '2026-12',
    });

    expect(store.get().getEnvelopeBalance('pb-car', '2026-12')).toBe(4250);
  });

  it('updates piggybank currentBalance when editing or deleting a paginated historical tx not in store', async () => {
    const pb: Envelope = {
      id: 'pb-car',
      name: 'Car Fund',
      currentBalance: 4250,
      lastUpdated: '2026-12-01T00:00:00Z',
      isActive: true,
      orderIndex: 0,
      isPiggybank: true,
      piggybankConfig: { monthlyContribution: 250, startMonth: '2024-01', paused: false },
    };

    const historicalTx: Transaction = {
      id: 'tx-old-2025',
      userId: 'user-1',
      envelopeId: 'pb-car',
      amount: 100,
      date: '2025-05-10T12:00:00Z',
      month: '2025-05',
      description: 'Oil change',
      type: 'Expense',
      reconciled: false,
    };

    const store = createSliceStore({
      envelopes: [pb],
      transactions: [], // Historical tx lives only in TransactionHistoryView's paginated state
    });

    // Edit historical expense from $100 -> $150 (delta = -50)
    await store.get().updateTransaction({ ...historicalTx, amount: 150 }, historicalTx);
    expect(store.get().envelopes[0].currentBalance).toBe(4200);
    expect(mockUpdateBalance).toHaveBeenCalledWith('user-1', 'pb-car', 4200);

    // Delete historical $150 expense (delta = +150)
    await store.get().deleteTransaction('tx-old-2025', { ...historicalTx, amount: 150 });
    expect(store.get().envelopes[0].currentBalance).toBe(4350);
    expect(mockUpdateBalance).toHaveBeenCalledWith('user-1', 'pb-car', 4350);
  });

  it('recalculatePiggybankBalance recomputes from Firestore history and persists currentBalance', async () => {
    mockGetTransactionsByEnvelope.mockResolvedValueOnce([
      { id: 't1', userId: 'user-1', envelopeId: 'pb-car', amount: 1000, date: '2025-01-01T12:00:00Z', month: '2025-01', description: 'Init', type: 'Income', reconciled: false },
      { id: 't2', userId: 'user-1', envelopeId: 'pb-car', amount: 250, date: '2026-12-01T12:00:00Z', month: '2026-12', description: 'Contrib', type: 'Income', reconciled: false },
      { id: 't3', userId: 'user-1', envelopeId: 'pb-car', amount: 120.5, date: '2026-12-10T12:00:00Z', month: '2026-12', description: 'Repair', type: 'Expense', reconciled: false },
    ]);

    const pb: Envelope = {
      id: 'pb-car',
      name: 'Car Fund',
      currentBalance: 999, // Corrupted balance
      lastUpdated: '2026-12-01T00:00:00Z',
      isActive: true,
      orderIndex: 0,
      isPiggybank: true,
      piggybankConfig: { monthlyContribution: 250, startMonth: '2025-01', paused: false },
    };

    const store = createSliceStore({ envelopes: [pb], transactions: [] });
    const recomputed = await store.get().recalculatePiggybankBalance('pb-car');

    expect(recomputed).toBe(1129.5);
    expect(store.get().envelopes[0].currentBalance).toBe(1129.5);
    expect(store.get().loadedPiggybankIds).toContain('pb-car');
    expect(mockUpdateBalance).toHaveBeenCalledWith('user-1', 'pb-car', 1129.5);
  });

  it('maintains flat cold-start reads (1-month vs 36-month), bounded listeners (<=2), and flat localStorage size', async () => {
    // Provide minimal window shim for Node test runner
    const prevWindow = (globalThis as any).window;
    (globalThis as any).window = {};

    const generateMonths = (count: number) => {
      const months: string[] = [];
      let y = 2026;
      let m = 12;
      for (let i = 0; i < count; i++) {
        months.unshift(`${y}-${String(m).padStart(2, '0')}`);
        m--;
        if (m < 1) { m = 12; y--; }
      }
      return months;
    };

    const runParityScenario = async (monthCount: number) => {
      vi.clearAllMocks();
      cleanupRealtimeSubscriptions();

      const months = generateMonths(monthCount);
      const startMonth = months[0];
      const currentMonth = months[months.length - 1];

      const envelopes: Envelope[] = Array.from({ length: 30 }, (_, i) => ({
        id: `env-${i}`,
        name: i < 3 ? `Piggybank ${i}` : `Envelope ${i}`,
        currentBalance: i < 3 ? monthCount * 100 : 200,
        lastUpdated: '2026-12-01T00:00:00Z',
        isActive: true,
        orderIndex: i,
        isPiggybank: i < 3,
        categoryId: `cat-${i % 10}`,
        ...(i < 3 ? { piggybankConfig: { monthlyContribution: 100, startMonth, paused: false } } : {}),
      }));

      const categories: Category[] = Array.from({ length: 10 }, (_, i) => ({
        id: `cat-${i}`,
        userId: 'user-1',
        name: `Category ${i}`,
        orderIndex: i,
        createdAt: '2024-01-01T00:00:00Z',
        updatedAt: '2024-01-01T00:00:00Z',
      }));

      const txByMonth = new Map<string, Transaction[]>();
      const budgetByMonth = new Map<string, { incomeSources: IncomeSource[]; allocations: EnvelopeAllocation[] }>();

      for (const month of months) {
        txByMonth.set(
          month,
          Array.from({ length: 100 }, (_, t) => ({
            id: `tx-${month}-${t}`,
            userId: 'user-1',
            envelopeId: `env-${t % 30}`,
            amount: 25,
            date: `${month}-${String((t % 28) + 1).padStart(2, '0')}T12:00:00Z`,
            month,
            description: `Purchase ${t}`,
            type: t < 3 ? 'Income' : 'Expense',
            reconciled: false,
          }))
        );
        budgetByMonth.set(month, {
          incomeSources: [{ id: `inc-${month}`, name: 'Paycheck', amount: 5000 } as IncomeSource],
          allocations: envelopes.map((e) => ({
            id: e.id,
            userId: 'user-1',
            envelopeId: e.id,
            month,
            budgetedAmount: 100,
            createdAt: '2024-01-01T00:00:00Z',
            updatedAt: '2024-01-01T00:00:00Z',
          })),
        });
      }

      let totalDocsRead = 0;

      mockSubscribeEnvelopes.mockImplementation((_uid: string, cb: (envs: Envelope[]) => void) => {
        totalDocsRead += envelopes.length;
        cb(envelopes);
        return vi.fn();
      });
      mockSubscribeCategories.mockImplementation((_uid: string, cb: (cats: Category[]) => void) => {
        totalDocsRead += categories.length;
        cb(categories);
        return vi.fn();
      });
      mockSubscribeSettings.mockImplementation((_uid: string, cb: (s: any) => void) => {
        totalDocsRead += 1;
        cb({ id: 'default', theme: 'dark', fontSize: 'medium', paymentSources: [] });
        return vi.fn();
      });
      mockSubscribeMonthlyBudget.mockImplementation((_uid: string, m: string, cb: (d: any) => void) => {
        totalDocsRead += 1;
        cb(budgetByMonth.get(m) ?? { incomeSources: [], allocations: [] });
        return vi.fn();
      });
      mockSubscribeTxByMonth.mockImplementation((_uid: string, m: string, cb: (txs: Transaction[]) => void) => {
        const docs = txByMonth.get(m) ?? [];
        totalDocsRead += docs.length;
        cb(docs);
        return vi.fn();
      });

      const store = createSliceStore({ currentMonth, isLoading: true });
      const dataSlice = createDataSlice({ set: store.set, get: store.get });
      Object.assign(store.get(), dataSlice);

      const budgetStoreAdapter = {
        getState: store.get,
        setState: store.set,
      };

      // 1. Cold start: realtime subscriptions + init() (deduplicated)
      setupRealtimeSubscriptions(budgetStoreAdapter, 'user-1');
      await store.get().init();

      const coldStartReads = totalDocsRead;
      const coldStartPiggybankBalance = store.get().getEnvelopeBalance('env-0', currentMonth);
      const duplicateOneShotCalls =
        mockGetEnvelopes.mock.calls.length +
        mockGetCategories.mock.calls.length +
        mockGetMonthData.mock.calls.length +
        mockGetTxByMonth.mock.calls.length;

      // 2. Measure serialized localStorage size using exact budgetStore partialize shape
      const s = store.get();
      const persistedPayload = {
        envelopes: s.envelopes,
        categories: s.categories,
        appSettings: s.appSettings,
        currentMonth: s.currentMonth,
        isOnline: s.isOnline,
        incomeSources: s.incomeSources[s.currentMonth] ? { [s.currentMonth]: s.incomeSources[s.currentMonth] } : {},
        allocations: s.allocations[s.currentMonth] ? { [s.currentMonth]: s.allocations[s.currentMonth] } : {},
      };
      const localStorageBytes = new TextEncoder().encode(JSON.stringify(persistedPayload)).length;

      // 3. Switch across 12 months and confirm active transactionMonths listeners stay <= 2
      const unsubs = (globalThis as any).window.__firebaseUnsubscribers;
      let maxActiveTxListeners = Object.keys(unsubs.transactionMonths).length;
      for (const m of generateMonths(12)) {
        unsubs.setupTransactionSubscription(m, m);
        maxActiveTxListeners = Math.max(maxActiveTxListeners, Object.keys(unsubs.transactionMonths).length);
      }

      // 4. Sign out cleanup
      cleanupRealtimeSubscriptions();
      const hasListenersAfterSignOut = Boolean((globalThis as any).window.__firebaseUnsubscribers);

      return {
        coldStartReads,
        duplicateOneShotCalls,
        localStorageBytes,
        maxActiveTxListeners,
        hasListenersAfterSignOut,
        coldStartPiggybankBalance,
      };
    };

    try {
      const res1m = await runParityScenario(1);
      const res36m = await runParityScenario(36);

      console.log('📊 SCALING PARITY RESULTS:', JSON.stringify({ res1m, res36m }, null, 2));

      // Flat cold-start reads: 30 envs + 10 cats + 1 settings + 1 monthlyBudget + 100 currentMonth txs = 142
      expect(res1m.coldStartReads).toBe(142);
      expect(res36m.coldStartReads).toBe(142);
      expect(res1m.duplicateOneShotCalls).toBe(0);
      expect(res36m.duplicateOneShotCalls).toBe(0);

      // Flat localStorage size (does not grow with 36 months of transactions)
      expect(Math.abs(res36m.localStorageBytes - res1m.localStorageBytes)).toBeLessThan(200);
      expect(res36m.localStorageBytes).toBeLessThan(20_000);

      // Bounded listeners across 12 month switches + full cleanup on sign-out
      expect(res36m.maxActiveTxListeners).toBeLessThanOrEqual(2);
      expect(res36m.hasListenersAfterSignOut).toBe(false);

      // On 36-month cold start, piggybank uses denormalized currentBalance (3600) without fetching 35 prior months
      expect(res36m.coldStartPiggybankBalance).toBe(3600);
    } finally {
      (globalThis as any).window = prevWindow;
    }
  });

  it('fetchMonthData loads historical month transactions in one shot and merges concurrent calls safely', async () => {
    mockGetMonthData.mockImplementation(async (_uid: string, month: string) => ({
      incomeSources: [{ id: `inc-${month}`, name: 'Pay', amount: 5000, month }],
      allocations: [],
    }));
    mockGetTxByMonth.mockImplementation(async (_uid: string, month: string) => [
      {
        id: `tx-${month}-1`,
        userId: 'user-1',
        envelopeId: 'env-1',
        amount: 75,
        date: `${month}-10T12:00:00Z`,
        month,
        description: `Groceries ${month}`,
        type: 'Expense',
        reconciled: false,
      },
    ]);

    const store = createSliceStore({
      currentMonth: '2026-12',
      loadedTransactionMonths: ['2026-12'],
      transactions: [
        {
          id: 'tx-2026-12-1',
          userId: 'user-1',
          envelopeId: 'env-1',
          amount: 50,
          date: '2026-12-05T12:00:00Z',
          month: '2026-12',
          description: 'Groceries Dec',
          type: 'Expense',
          reconciled: false,
        },
      ],
    });

    // Simulate AnalyticsView fetching multiple historical months in parallel
    await Promise.all([
      store.get().fetchMonthData('2026-11'),
      store.get().fetchMonthData('2026-10'),
    ]);

    expect(mockGetTxByMonth).toHaveBeenCalledWith('user-1', '2026-11');
    expect(mockGetTxByMonth).toHaveBeenCalledWith('user-1', '2026-10');
    expect(store.get().loadedTransactionMonths).toEqual(
      expect.arrayContaining(['2026-12', '2026-11', '2026-10'])
    );
    expect(store.get().transactions.map((t) => t.id)).toEqual(
      expect.arrayContaining(['tx-2026-12-1', 'tx-2026-11-1', 'tx-2026-10-1'])
    );
    expect(store.get().incomeSources['2026-11']).toHaveLength(1);
    expect(store.get().incomeSources['2026-10']).toHaveLength(1);

    // Calling fetchMonthData again for an already-loaded month should not re-fetch transactions
    mockGetTxByMonth.mockClear();
    await store.get().fetchMonthData('2026-11');
    expect(mockGetTxByMonth).not.toHaveBeenCalled();
  });
});
