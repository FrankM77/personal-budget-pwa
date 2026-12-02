import { describe, it, expect } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import {
  fromFirestore,
  toFirestore,
  transactionUpdatesToFirestore,
} from '../transaction';
import type { Transaction } from '../../models/types';

describe('transaction mapper', () => {
  it('converts Firestore document with string amount and Timestamp to clean Transaction', () => {
    const date = new Date('2026-03-15T12:00:00.000Z');
    const result = fromFirestore({
      id: 'tx-1',
      userId: 'user-1',
      envelopeId: 'env-1',
      amount: '42.50',
      date: Timestamp.fromDate(date),
      description: 'Groceries',
      merchant: 'Trader Joes',
      type: 'expense',
      reconciled: true,
      paymentMethod: {
        id: 'pm-1',
        name: 'Cash Wallet',
        network: 'Cash',
        color: '#22c55e',
      },
    });

    expect(result.id).toBe('tx-1');
    expect(result.amount).toBe(42.5);
    expect(result.type).toBe('Expense');
    expect(result.month).toBe('2026-03');
    expect(result.merchant).toBe('Trader Joes');
    expect(result.paymentMethod?.network).toBe('Cash');
  });

  it('handles NaN/invalid amounts safely as 0', () => {
    const result = fromFirestore({
      id: 'tx-2',
      userId: 'user-1',
      envelopeId: 'env-1',
      amount: 'not-a-number',
      date: '2026-04-15T12:00:00.000Z',
      type: 'income',
    });

    expect(result.amount).toBe(0);
    expect(result.type).toBe('Income');
    expect(result.month).toBe('2026-04');
  });

  it('converts App Transaction to Firestore shape with normalized type and month', () => {
    const result = toFirestore(
      {
        envelopeId: 'env-1',
        amount: 125.75,
        date: '2026-05-10T15:30:00.000Z',
        description: 'Electric Bill',
        type: 'Expense',
      },
      'user-1'
    );

    expect(result.userId).toBe('user-1');
    expect(result.amount).toBe(125.75);
    expect(result.type).toBe('expense');
    expect(result.month).toBe('2026-05');
    expect(result.merchant).toBeNull();
    expect(result.transferId).toBeNull();
    expect(result.date).toBeInstanceOf(Timestamp);
  });

  it('includes month in transactionUpdatesToFirestore when updating a transaction', () => {
    const tx: Transaction = {
      id: 'tx-3',
      userId: 'user-1',
      envelopeId: 'env-2',
      amount: 80,
      date: '2026-06-20T10:00:00.000Z',
      month: '2026-06',
      description: 'Dinner',
      merchant: 'Bistro',
      type: 'Expense',
      reconciled: false,
      paymentMethod: {
        id: 'pm-2',
        name: 'Venmo',
        network: 'Venmo',
        color: '#3b82f6',
      },
    };

    const updates = transactionUpdatesToFirestore(tx);
    expect(updates.month).toBe('2026-06');
    expect(updates.type).toBe('expense');
    expect(updates.amount).toBe(80);
    expect(updates.paymentMethod).toEqual(tx.paymentMethod);
  });
});
