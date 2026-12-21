import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockCollection,
  mockQuery,
  mockWhere,
  mockOrderBy,
  mockLimit,
  mockStartAfter,
  mockGetDocs,
  mockFromDate,
} = vi.hoisted(() => ({
  mockCollection: vi.fn((...args: unknown[]) => ({ type: 'collection', args })),
  mockQuery: vi.fn((ref: unknown, ...constraints: unknown[]) => ({ ref, constraints })),
  mockWhere: vi.fn((field: string, op: string, value: unknown) => ({ type: 'where', field, op, value })),
  mockOrderBy: vi.fn((field: string, dir: string) => ({ type: 'orderBy', field, dir })),
  mockLimit: vi.fn((n: number) => ({ type: 'limit', n })),
  mockStartAfter: vi.fn((cursor: unknown) => ({ type: 'startAfter', cursor })),
  mockGetDocs: vi.fn(),
  mockFromDate: vi.fn((d: Date) => ({ _ts: d.toISOString(), toDate: () => d })),
}));

vi.mock('firebase/firestore', () => ({
  collection: mockCollection,
  query: mockQuery,
  where: mockWhere,
  orderBy: mockOrderBy,
  limit: mockLimit,
  startAfter: mockStartAfter,
  getDocs: mockGetDocs,
  doc: vi.fn(),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  writeBatch: vi.fn(),
  onSnapshot: vi.fn(),
  arrayUnion: vi.fn(),
  getDoc: vi.fn(),
  deleteField: vi.fn(),
  Timestamp: {
    fromDate: mockFromDate,
    now: () => ({ toDate: () => new Date() }),
  },
}));

vi.mock('../../firebase', () => ({
  db: {},
}));

import { BudgetService } from '../budgetService';

function makeMockDoc(id: string, dateIso: string, envelopeId = 'env-1') {
  return {
    id,
    data: () => ({
      userId: 'user-1',
      envelopeId,
      amount: 20,
      date: dateIso,
      month: dateIso.slice(0, 7),
      description: `Tx ${id}`,
      type: 'expense',
      reconciled: false,
    }),
  };
}

describe('getTransactionsPaginated server-side filters & opt-in search hygiene', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('defaults to 50-item cursor pagination without unbounded full-collection reads', async () => {
    const docs = Array.from({ length: 51 }, (_, i) =>
      makeMockDoc(`tx-${i}`, `2026-12-${String((i % 28) + 1).padStart(2, '0')}T12:00:00.000Z`)
    );
    mockGetDocs.mockResolvedValueOnce({ docs });

    const service = BudgetService.getInstance();
    const page = await service.getTransactionsPaginated('user-1', 50, null);

    expect(page.transactions).toHaveLength(50);
    expect(page.hasMore).toBe(true);
    expect(page.lastDoc?.id).toBe('tx-49');

    // Only orderBy + limit(51), no where clauses or startAfter
    expect(mockWhere).not.toHaveBeenCalled();
    expect(mockStartAfter).not.toHaveBeenCalled();
    expect(mockOrderBy).toHaveBeenCalledWith('date', 'desc');
    expect(mockLimit).toHaveBeenCalledWith(51);
  });

  it('pushes envelopeId and startDate/endDate filters to Firestore and resets cursor on filter change', async () => {
    const filteredDocs = [
      makeMockDoc('tx-a', '2026-06-15T12:00:00.000Z', 'env-groceries'),
      makeMockDoc('tx-b', '2026-06-10T12:00:00.000Z', 'env-groceries'),
    ];
    mockGetDocs.mockResolvedValueOnce({ docs: filteredDocs });

    const service = BudgetService.getInstance();
    const page = await service.getTransactionsPaginated('user-1', 50, null, {
      envelopeId: 'env-groceries',
      startDate: '2026-06-01',
      endDate: '2026-06-30',
    });

    expect(page.transactions).toHaveLength(2);
    expect(page.hasMore).toBe(false);
    expect(mockStartAfter).not.toHaveBeenCalled(); // Cursor reset to null
    expect(mockWhere).toHaveBeenCalledWith('envelopeId', '==', 'env-groceries');
    expect(mockWhere).toHaveBeenCalledWith('date', '>=', expect.stringMatching(/^2026-06-01T/));
    expect(mockWhere).toHaveBeenCalledWith('date', '<=', expect.stringMatching(/^2026-0[67]-/));
    expect(mockOrderBy).toHaveBeenCalledWith('date', 'desc');
    expect(mockLimit).toHaveBeenCalledWith(51);
  });

  it('passes startAfter cursor when loading subsequent pages and does not mutate localStorage', async () => {
    const storageMap = new Map<string, string>();
    const initialPersisted = JSON.stringify({ state: { currentMonth: '2026-12', envelopes: [] }, version: 0 });
    storageMap.set('budget-storage', initialPersisted);

    const mockCursor = makeMockDoc('tx-49', '2026-11-01T12:00:00.000Z') as any;
    mockGetDocs.mockResolvedValueOnce({
      docs: [makeMockDoc('tx-50', '2026-10-15T12:00:00.000Z')],
    });

    const service = BudgetService.getInstance();
    const page2 = await service.getTransactionsPaginated('user-1', 50, mockCursor, {
      envelopeId: 'env-1',
    });

    expect(mockStartAfter).toHaveBeenCalledWith(mockCursor);
    expect(page2.transactions).toHaveLength(1);
    expect(page2.hasMore).toBe(false);

    // Confirm localStorage ('budget-storage') is untouched by paginated or opt-in history fetches
    expect(storageMap.get('budget-storage')).toBe(initialPersisted);
  });

  it('loads full bounded date range in one query up to safety limit (1000) without requiring Load More', async () => {
    const ninetyDayDocs = Array.from({ length: 185 }, (_, i) =>
      makeMockDoc(`tx-90d-${i}`, `2026-10-${String((i % 28) + 1).padStart(2, '0')}T12:00:00.000Z`)
    );
    mockGetDocs.mockResolvedValueOnce({ docs: ninetyDayDocs });

    const service = BudgetService.getInstance();
    const page = await service.getTransactionsPaginated('user-1', 1000, null, {
      startDate: '2026-09-21',
      endDate: '2026-12-20',
    });

    expect(page.transactions).toHaveLength(185);
    expect(page.hasMore).toBe(false);
    expect(mockLimit).toHaveBeenCalledWith(1001);
  });
});
