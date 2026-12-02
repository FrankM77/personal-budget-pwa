import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockUpdateBalance,
  mockCreateTransaction,
  mockUpdateTransaction,
  mockDeleteTransaction,
  mockCreateAllocation,
  mockUpdateAllocation,
  mockDeleteAllocation,
  mockUpdateEnvelope,
  mockGetTransactionsByEnvelope,
} = vi.hoisted(() => ({
  mockUpdateBalance: vi.fn().mockResolvedValue(undefined),
  mockCreateTransaction: vi.fn().mockImplementation(async (tx: Record<string, unknown>) => ({
    ...tx,
    id: 'tx-created',
  })),
  mockUpdateTransaction: vi.fn().mockResolvedValue(undefined),
  mockDeleteTransaction: vi.fn().mockResolvedValue(undefined),
  mockCreateAllocation: vi.fn(),
  mockUpdateAllocation: vi.fn().mockResolvedValue(undefined),
  mockDeleteAllocation: vi.fn().mockResolvedValue(undefined),
  mockUpdateEnvelope: vi.fn().mockResolvedValue(undefined),
  mockGetTransactionsByEnvelope: vi.fn().mockResolvedValue([]),
}));

vi.mock('../../services/budgetService', () => ({
  BudgetService: {
    getInstance: () => ({
      createTransaction: mockCreateTransaction,
      updateTransaction: mockUpdateTransaction,
      deleteTransaction: mockDeleteTransaction,
      createEnvelopeAllocation: mockCreateAllocation,
      updateEnvelopeAllocation: mockUpdateAllocation,
      deleteEnvelopeAllocation: mockDeleteAllocation,
      updateEnvelope: mockUpdateEnvelope,
      getTransactionsByEnvelope: mockGetTransactionsByEnvelope,
    }),
  },
}));

vi.mock('../../services/EnvelopeService', () => ({
  EnvelopeService: {
    updateBalance: (...args: unknown[]) => mockUpdateBalance(...args),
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
import { createAllocationSlice } from '../budgetStoreAllocations';
import { createEnvelopeSlice } from '../budgetStoreEnvelopes';
import type { BudgetState } from '../budgetStoreTypes';

function createTestStore(initial: Partial<BudgetState>) {
  let state: BudgetState = {
    envelopes: [],
    transactions: [],
    categories: [],
    appSettings: null,
    incomeSources: {},
    allocations: {},
    loadedTransactionMonths: ['2026-03'],
    areAllTransactionsLoaded: false,
    currentMonth: '2026-03',
    isOnline: true,
    isOnboardingActive: false,
    isOnboardingCompleted: false,
    guidedTutorialStep: null,
    guidedTutorialCompleted: false,
    isLoading: false,
    error: null,
    ...initial,
  } as BudgetState;

  const set = (
    partial: Partial<BudgetState> | ((s: BudgetState) => Partial<BudgetState>)
  ) => {
    const patch = typeof partial === 'function' ? partial(state) : partial;
    state = { ...state, ...patch };
  };
  const get = () => state;

  state = {
    ...state,
    ...createTransactionSlice({ set, get }),
    ...createAllocationSlice({ set, get }),
    ...createEnvelopeSlice({ set, get }),
  };

  return { get, set };
}

describe('budgetStore transaction & allocation regression tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('computes piggybank balance cumulatively up to the requested month', () => {
    const store = createTestStore({
      envelopes: [
        {
          id: 'pb-1',
          name: 'Vacation',
          currentBalance: 0,
          lastUpdated: '2026-03-01T00:00:00.000Z',
          isActive: true,
          orderIndex: 0,
          isPiggybank: true,
        },
      ],
      transactions: [
        {
          id: 't1',
          userId: 'user-1',
          envelopeId: 'pb-1',
          amount: 200,
          date: '2026-01-01T00:00:00.000Z',
          month: '2026-01',
          description: 'Piggybank Contribution',
          type: 'Income',
          reconciled: false,
        },
        {
          id: 't2',
          userId: 'user-1',
          envelopeId: 'pb-1',
          amount: 150,
          date: '2026-02-01T00:00:00.000Z',
          month: '2026-02',
          description: 'Piggybank Contribution',
          type: 'Income',
          reconciled: false,
        },
        {
          id: 't3',
          userId: 'user-1',
          envelopeId: 'pb-1',
          amount: 50,
          date: '2026-03-05T00:00:00.000Z',
          month: '2026-03',
          description: 'Flight deposit',
          type: 'Expense',
          reconciled: false,
        },
      ],
    });

    expect(store.get().getEnvelopeBalance('pb-1', '2026-01')).toBe(200);
    expect(store.get().getEnvelopeBalance('pb-1', '2026-02')).toBe(350);
    expect(store.get().getEnvelopeBalance('pb-1', '2026-03')).toBe(300);
    expect(store.get().getEnvelopeBalance('pb-1')).toBe(300);
  });

  it('updates both old and new piggybank balances when moving a transaction between envelopes', async () => {
    const store = createTestStore({
      envelopes: [
        {
          id: 'pb-a',
          name: 'Emergency Fund',
          currentBalance: 500,
          lastUpdated: '2026-03-01T00:00:00.000Z',
          isActive: true,
          orderIndex: 0,
          isPiggybank: true,
        },
        {
          id: 'pb-b',
          name: 'Car Fund',
          currentBalance: 100,
          lastUpdated: '2026-03-01T00:00:00.000Z',
          isActive: true,
          orderIndex: 1,
          isPiggybank: true,
        },
      ],
      transactions: [
        {
          id: 'tx-move',
          userId: 'user-1',
          envelopeId: 'pb-a',
          amount: 75,
          date: '2026-03-10T00:00:00.000Z',
          month: '2026-03',
          description: 'Bonus',
          type: 'Income',
          reconciled: false,
        },
      ],
    });

    await store.get().updateTransaction({
      id: 'tx-move',
      userId: 'user-1',
      envelopeId: 'pb-b',
      amount: 75,
      date: '2026-03-10T00:00:00.000Z',
      month: '2026-03',
      description: 'Bonus',
      type: 'Income',
      reconciled: false,
    });

    const pbA = store.get().envelopes.find((e) => e.id === 'pb-a');
    const pbB = store.get().envelopes.find((e) => e.id === 'pb-b');
    expect(pbA?.currentBalance).toBe(425);
    expect(pbB?.currentBalance).toBe(175);
  });

  it('does not write the Budgeted transaction twice when updating an existing allocation via setEnvelopeAllocation', async () => {
    const store = createTestStore({
      envelopes: [
        {
          id: 'env-1',
          name: 'Groceries',
          currentBalance: 0,
          lastUpdated: '2026-03-01T00:00:00.000Z',
          isActive: true,
          orderIndex: 0,
          isPiggybank: false,
        },
      ],
      allocations: {
        '2026-03': [
          {
            id: 'env-1',
            userId: 'user-1',
            envelopeId: 'env-1',
            month: '2026-03',
            budgetedAmount: 300,
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
          },
        ],
      },
      transactions: [
        {
          id: 'tx-budget',
          userId: 'user-1',
          envelopeId: 'env-1',
          amount: 300,
          date: '2026-03-01T00:00:00',
          month: '2026-03',
          description: 'Budgeted',
          type: 'Income',
          reconciled: false,
          isAutomatic: true,
        },
      ],
    });

    await store.get().setEnvelopeAllocation('env-1', 450);

    expect(mockUpdateAllocation).toHaveBeenCalledTimes(1);
    expect(mockUpdateTransaction).toHaveBeenCalledTimes(1);
    expect(store.get().transactions[0].amount).toBe(450);
  });

  it('converts a regular envelope to a piggybank starting from currentMonth without double-counting Budgeted tx', async () => {
    const store = createTestStore({
      currentMonth: '2026-03',
      envelopes: [
        {
          id: 'env-car',
          name: 'Car Maintenance',
          currentBalance: 0,
          lastUpdated: '2026-03-01T00:00:00.000Z',
          isActive: true,
          orderIndex: 2,
          isPiggybank: false,
        },
      ],
      allocations: {
        '2026-03': [
          {
            id: 'env-car',
            userId: 'user-1',
            envelopeId: 'env-car',
            month: '2026-03',
            budgetedAmount: 100,
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
          },
        ],
      },
      transactions: [
        // Prior month surplus that should NOT be included when includeHistory=false
        {
          id: 'tx-feb',
          userId: 'user-1',
          envelopeId: 'env-car',
          amount: 200,
          date: '2026-02-01T12:00:00.000Z',
          month: '2026-02',
          description: 'Budgeted',
          type: 'Income',
          reconciled: false,
          isAutomatic: true,
        },
        // Current month budgeted tx
        {
          id: 'tx-mar-budget',
          userId: 'user-1',
          envelopeId: 'env-car',
          amount: 100,
          date: '2026-03-01T12:00:00.000Z',
          month: '2026-03',
          description: 'Budgeted',
          type: 'Income',
          reconciled: false,
          isAutomatic: true,
        },
        // Current month expense
        {
          id: 'tx-mar-spend',
          userId: 'user-1',
          envelopeId: 'env-car',
          amount: 40,
          date: '2026-03-10T12:00:00.000Z',
          month: '2026-03',
          description: 'Oil change',
          type: 'Expense',
          reconciled: false,
        },
      ],
    });

    await store.get().convertEnvelopeToPiggybank('env-car', {
      monthlyContribution: 150,
      targetAmount: 1000,
      color: '#10B981',
      includeHistory: false,
    });

    const converted = store.get().envelopes.find((e) => e.id === 'env-car');
    expect(converted?.isPiggybank).toBe(true);
    expect(converted?.piggybankConfig?.startMonth).toBe('2026-03');
    expect(converted?.piggybankConfig?.monthlyContribution).toBe(150);
    expect(converted?.piggybankConfig?.targetAmount).toBe(1000);

    // Budgeted tx was renamed in-place to Piggybank Contribution (no duplicate created)
    const marTxs = store.get().transactions.filter((t) => t.month === '2026-03');
    expect(marTxs).toHaveLength(2);
    expect(marTxs.find((t) => t.id === 'tx-mar-budget')?.description).toBe('Piggybank Contribution');
    expect(marTxs.find((t) => t.id === 'tx-mar-budget')?.amount).toBe(150);

    // Balance excludes Feb ($200) and equals Mar contribution ($150) - Mar spend ($40) = $110
    expect(store.get().getEnvelopeBalance('env-car', '2026-03')).toBe(110);
  });

  it('converts a regular envelope to a piggybank including full history when includeHistory=true', async () => {
    const febTx = {
      id: 'tx-feb',
      userId: 'user-1',
      envelopeId: 'env-vac',
      amount: 200,
      date: '2026-02-01T12:00:00.000Z',
      month: '2026-02',
      description: 'Budgeted',
      type: 'Income' as const,
      reconciled: false,
      isAutomatic: true,
    };
    const marTx = {
      id: 'tx-mar',
      userId: 'user-1',
      envelopeId: 'env-vac',
      amount: 100,
      date: '2026-03-01T12:00:00.000Z',
      month: '2026-03',
      description: 'Budgeted',
      type: 'Income' as const,
      reconciled: false,
      isAutomatic: true,
    };
    mockGetTransactionsByEnvelope.mockResolvedValueOnce([febTx, marTx]);

    const store = createTestStore({
      currentMonth: '2026-03',
      envelopes: [
        {
          id: 'env-vac',
          name: 'Vacation',
          currentBalance: 0,
          lastUpdated: '2026-03-01T00:00:00.000Z',
          isActive: true,
          orderIndex: 1,
          isPiggybank: false,
        },
      ],
      allocations: {
        '2026-03': [
          {
            id: 'env-vac',
            userId: 'user-1',
            envelopeId: 'env-vac',
            month: '2026-03',
            budgetedAmount: 100,
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
          },
        ],
      },
      transactions: [marTx],
    });

    await store.get().convertEnvelopeToPiggybank('env-vac', {
      monthlyContribution: 100,
      includeHistory: true,
    });

    const converted = store.get().envelopes.find((e) => e.id === 'env-vac');
    expect(converted?.isPiggybank).toBe(true);
    expect(converted?.piggybankConfig?.startMonth).toBeUndefined();
    // Includes Feb ($200) + Mar ($100) = $300
    expect(store.get().getEnvelopeBalance('env-vac', '2026-03')).toBe(300);
  });

  it('excludes legacy transactions without a month field when startMonth is set, and preserves startMonth on contribution update', async () => {
    const store = createTestStore({
      currentMonth: '2026-12',
      envelopes: [
        {
          id: 'pb-subs',
          name: 'Subscriptions',
          currentBalance: 50,
          lastUpdated: '2026-12-01T00:00:00.000Z',
          isActive: true,
          orderIndex: 0,
          isPiggybank: true,
          piggybankConfig: {
            monthlyContribution: 100,
            startMonth: '2026-12',
          },
        },
      ],
      allocations: {
        '2026-12': [
          {
            id: 'pb-subs',
            userId: 'user-1',
            envelopeId: 'pb-subs',
            month: '2026-12',
            budgetedAmount: 100,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      },
      transactions: [
        // Legacy transaction from prior month with NO `month` field (only `date`)
        {
          id: 'tx-legacy-nov',
          userId: 'user-1',
          envelopeId: 'pb-subs',
          amount: 500,
          date: '2026-11-15T12:00:00.000Z',
          description: 'Old surplus',
          type: 'Income',
          reconciled: false,
        },
        {
          id: 'tx-dec-contrib',
          userId: 'user-1',
          envelopeId: 'pb-subs',
          amount: 100,
          date: '2026-12-01T12:00:00.000Z',
          month: '2026-12',
          description: 'Piggybank Contribution',
          type: 'Income',
          reconciled: false,
          isAutomatic: true,
        },
        {
          id: 'tx-dec-spend',
          userId: 'user-1',
          envelopeId: 'pb-subs',
          amount: 25,
          date: '2026-12-02T12:00:00.000Z',
          month: '2026-12',
          description: 'Netflix',
          type: 'Expense',
          reconciled: false,
        },
      ],
    });

    // Legacy Nov transaction ($500) MUST be excluded -> $100 - $25 = $75
    expect(store.get().getEnvelopeBalance('pb-subs', '2026-12')).toBe(75);

    // Updating monthly contribution must preserve startMonth='2026-12'
    await store.get().updatePiggybankContribution('pb-subs', 120);
    const updated = store.get().envelopes.find((e) => e.id === 'pb-subs');
    expect(updated?.piggybankConfig?.startMonth).toBe('2026-12');
    expect(store.get().getEnvelopeBalance('pb-subs', '2026-12')).toBe(95);
    expect(store.get().allocations['2026-12'][0].budgetedAmount).toBe(120);
  });

  it('updates Available to Budget when a piggybank contribution changes', async () => {
    const store = createTestStore({
      currentMonth: '2026-12',
      incomeSources: {
        '2026-12': [
          {
            id: 'inc-1',
            userId: 'user-1',
            month: '2026-12',
            name: 'Paycheck',
            amount: 1000,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      },
      envelopes: [
        {
          id: 'pb-1',
          name: 'Subscriptions',
          currentBalance: 100,
          lastUpdated: '2026-12-01T00:00:00.000Z',
          isActive: true,
          orderIndex: 0,
          isPiggybank: true,
          piggybankConfig: { monthlyContribution: 100, paused: false },
        },
      ],
      allocations: {
        '2026-12': [
          {
            id: 'pb-1',
            userId: 'user-1',
            envelopeId: 'pb-1',
            month: '2026-12',
            budgetedAmount: 1000,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      },
      transactions: [],
    });

    // Starts balanced ($1000 income - $1000 allocated = $0)
    expect(await store.get().refreshAvailableToBudget()).toBe(0);

    // Lowering piggybank contribution to $250 frees up $750 Available to Budget
    await store.get().updatePiggybankContribution('pb-1', 250);
    expect(await store.get().refreshAvailableToBudget()).toBe(750);
  });

  it('deduplicates hidden automatic Budgeted + Piggybank Contribution transactions in the same month', async () => {
    const store = createTestStore({
      currentMonth: '2026-12',
      envelopes: [
        {
          id: 'pb-subs',
          name: 'Subscriptions',
          currentBalance: 252,
          lastUpdated: '2026-12-01T00:00:00.000Z',
          isActive: true,
          orderIndex: 0,
          isPiggybank: true,
          piggybankConfig: {
            monthlyContribution: 220,
            startMonth: '2026-12',
            paused: false,
          },
        },
      ],
      allocations: {
        '2026-12': [
          {
            id: 'pb-subs',
            userId: 'user-1',
            envelopeId: 'pb-subs',
            month: '2026-12',
            budgetedAmount: 220,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      },
      transactions: [
        {
          id: 'tx-dup-1',
          userId: 'user-1',
          envelopeId: 'pb-subs',
          amount: 220,
          date: '2026-12-01T00:00:00',
          month: '2026-12',
          description: 'Budgeted',
          type: 'Income',
          reconciled: false,
          isAutomatic: true,
        },
        {
          id: 'tx-dup-2',
          userId: 'user-1',
          envelopeId: 'pb-subs',
          amount: 220,
          date: '2026-12-01T00:00:00',
          month: '2026-12',
          description: 'Piggybank Contribution',
          type: 'Income',
          reconciled: false,
          isAutomatic: true,
        },
        {
          id: 'tx-g1-spend',
          userId: 'user-1',
          envelopeId: 'pb-subs',
          amount: 199.99,
          date: '2026-12-01T12:00:00.000Z',
          month: '2026-12',
          description: 'Google one annual',
          type: 'Expense',
          reconciled: false,
        },
        {
          id: 'tx-g1-refund',
          userId: 'user-1',
          envelopeId: 'pb-subs',
          amount: 11.99,
          date: '2026-12-01T12:00:00.000Z',
          month: '2026-12',
          description: 'Google one',
          type: 'Income',
          reconciled: false,
        },
      ],
    });

    // Before self-healing: duplicate $220 makes balance $252.00
    expect(store.get().getEnvelopeBalance('pb-subs', '2026-12')).toBeCloseTo(252, 2);

    // Updating allocation removes the duplicate and fixes balance to $32.00
    await store.get().setEnvelopeAllocation('pb-subs', 220, '2026-12');
    expect(store.get().getEnvelopeBalance('pb-subs', '2026-12')).toBeCloseTo(32, 2);
    expect(
      store.get().transactions.filter(
        (t) => t.description === 'Budgeted' || t.description === 'Piggybank Contribution'
      )
    ).toHaveLength(1);
  });
});
