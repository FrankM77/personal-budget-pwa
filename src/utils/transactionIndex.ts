import type { Transaction } from '../models/types';
import { toMonthKey } from './dateUtils';

export interface TransactionIndex {
  byEnvelopeAndMonth: Map<string, Transaction[]>;
  byEnvelope: Map<string, Transaction[]>;
  byMonth: Map<string, Transaction[]>;
}

const indexCache = new WeakMap<Transaction[], TransactionIndex>();

export const getEnvelopeMonthKey = (envelopeId: string, month: string): string =>
  `${envelopeId}::${month}`;

/**
 * Builds (and WeakMap-caches) O(1) lookup maps for a transactions array in a single O(T) pass.
 * Automatically garbage-collected whenever the transactions array reference changes.
 */
export function getTransactionIndex(transactions: Transaction[]): TransactionIndex {
  const cached = indexCache.get(transactions);
  if (cached) return cached;

  const byEnvelopeAndMonth = new Map<string, Transaction[]>();
  const byEnvelope = new Map<string, Transaction[]>();
  const byMonth = new Map<string, Transaction[]>();

  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];
    if (!tx) continue;

    const month = tx.month || toMonthKey(tx.date);

    if (tx.envelopeId) {
      let envList = byEnvelope.get(tx.envelopeId);
      if (!envList) {
        envList = [];
        byEnvelope.set(tx.envelopeId, envList);
      }
      envList.push(tx);

      if (month) {
        const emKey = getEnvelopeMonthKey(tx.envelopeId, month);
        let emList = byEnvelopeAndMonth.get(emKey);
        if (!emList) {
          emList = [];
          byEnvelopeAndMonth.set(emKey, emList);
        }
        emList.push(tx);
      }
    }

    if (month) {
      let monthList = byMonth.get(month);
      if (!monthList) {
        monthList = [];
        byMonth.set(month, monthList);
      }
      monthList.push(tx);
    }
  }

  const index: TransactionIndex = { byEnvelopeAndMonth, byEnvelope, byMonth };
  indexCache.set(transactions, index);
  return index;
}
