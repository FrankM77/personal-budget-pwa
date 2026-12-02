import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockUpdateBalance,
  mockCreateTransaction,
  mockUpdateTransaction,
  mockDeleteTransaction,
  mockCreateAllocation,
  mockUpdateAllocation,
  mockDeleteAllocation,
} = vi.hoisted(() => ({
  mockUpdateBalance: vi.fn().mockResolvedValue(undefined),
  mockCreateTransaction: vi.fn(),
  mockUpdateTransaction: vi.fn().mockResolvedValue(undefined),
  mockDeleteTransaction: vi.fn().mockResolvedValue(undefined),
  mockCreateAllocation: vi.fn(),
  mockUpdateAllocation: vi.fn().mockResolvedValue(undefined),
  mockDeleteAllocation: vi.fn().mockResolvedValue(undefined),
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
});
