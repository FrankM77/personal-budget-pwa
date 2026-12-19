import { describe, it, expect } from 'vitest';
import {
  buildMerchantEnvelopeHistory,
  parseTransactionText,
} from '../smartTransactionParser';
import type { Envelope, Transaction } from '../../models/types';

const sampleEnvelopes: Envelope[] = [
  {
    id: 'env-groc',
    name: 'Groceries',
    currentBalance: 500,
    lastUpdated: '2026-12-01T00:00:00.000Z',
    isActive: true,
    orderIndex: 0,
  },
  {
    id: 'env-gas',
    name: 'Gas',
    currentBalance: 150,
    lastUpdated: '2026-12-01T00:00:00.000Z',
    isActive: true,
    orderIndex: 1,
  },
  {
    id: 'env-fun',
    name: 'Fun Money',
    currentBalance: 300,
    lastUpdated: '2026-12-01T00:00:00.000Z',
    isActive: true,
    orderIndex: 2,
  },
];

const sampleTransactions: Transaction[] = [
  {
    id: 't1',
    envelopeId: 'env-groc',
    amount: 120,
    date: '2026-11-10T12:00:00.000Z',
    description: '',
    merchant: "Sam's Club",
    type: 'Expense',
    reconciled: false,
  },
  {
    id: 't2',
    envelopeId: 'env-groc',
    amount: 95,
    date: '2026-11-20T12:00:00.000Z',
    description: '',
    merchant: "Sam's Club",
    type: 'Expense',
    reconciled: false,
  },
  {
    id: 't3',
    envelopeId: 'env-gas',
    amount: 42,
    date: '2026-11-22T12:00:00.000Z',
    description: '',
    merchant: "Sam's Club Gas",
    type: 'Expense',
    reconciled: false,
  },
  {
    id: 't-auto',
    envelopeId: 'env-groc',
    amount: 500,
    date: '2026-12-01T12:00:00.000Z',
    description: 'Budgeted',
    merchant: 'Should Ignore',
    type: 'Income',
    reconciled: false,
    isAutomatic: true,
  },
];

describe('smartTransactionParser & merchant history', () => {
  it('builds merchant -> envelope history ranked by frequency and ignores automatic transactions', () => {
    const history = buildMerchantEnvelopeHistory(sampleTransactions, sampleEnvelopes);
    expect(history).toEqual([
      { merchant: "Sam's Club", envelope: 'Groceries' },
      { merchant: "Sam's Club Gas", envelope: 'Gas' },
    ]);
  });

  it('does not echo raw Siri phrase into description and matches Sam\'s Club to Groceries via history', () => {
    const history = buildMerchantEnvelopeHistory(sampleTransactions, sampleEnvelopes);
    const parsed = parseTransactionText(
      "I spent 24.52 at Sam's Club using AA credit union",
      sampleEnvelopes,
      history
    );

    expect(parsed.amount).toBe(24.52);
    expect(parsed.merchant).toBe("Sam's Club");
    expect(parsed.envelope).toBe('Groceries');
    expect(parsed.envelopeId).toBe('env-groc');
    expect(parsed.paymentMethodName).toBe('AA credit union');
    expect(parsed.description).toBeNull();
  });

  it('disambiguates Sam\'s Club Gas to Gas rather than Groceries', () => {
    const history = buildMerchantEnvelopeHistory(sampleTransactions, sampleEnvelopes);
    const parsed = parseTransactionText(
      "Spent $45.00 at Sam's Club Gas with Apple Card",
      sampleEnvelopes,
      history
    );

    expect(parsed.amount).toBe(45);
    expect(parsed.envelope).toBe('Gas');
    expect(parsed.envelopeId).toBe('env-gas');
    expect(parsed.paymentMethodName).toBe('Apple Card');
    expect(parsed.description).toBeNull();
  });

  it('extracts an explicit reason into description when user says "for <item>"', () => {
    const parsed = parseTransactionText(
      'Spent $28.50 at Target for birthday gift using Chase',
      sampleEnvelopes,
      []
    );

    expect(parsed.amount).toBe(28.5);
    expect(parsed.merchant).toBe('Target');
    expect(parsed.description).toBe('birthday gift');
    expect(parsed.paymentMethodName).toBe('Chase');
  });

  it('does not let payment method "using apple" collide with Apple -> Subscriptions merchant history', () => {
    const envelopesWithHealth: Envelope[] = [
      ...sampleEnvelopes,
      {
        id: 'env-subs',
        name: 'Subscriptions',
        currentBalance: 100,
        lastUpdated: '2026-12-01T00:00:00.000Z',
        isActive: true,
        orderIndex: 3,
      },
      {
        id: 'env-health',
        name: 'Health Maintenance',
        currentBalance: 100,
        lastUpdated: '2026-12-01T00:00:00.000Z',
        isActive: true,
        orderIndex: 4,
      },
    ];
    const historyWithApple = [{ merchant: 'Apple', envelope: 'Subscriptions' }];
    const parsed = parseTransactionText(
      'spent $23.45 on health products at Walgreens using apple',
      envelopesWithHealth,
      historyWithApple
    );

    expect(parsed.amount).toBe(23.45);
    expect(parsed.envelope).toBe('Health Maintenance');
    expect(parsed.envelopeId).toBe('env-health');
  });
});
