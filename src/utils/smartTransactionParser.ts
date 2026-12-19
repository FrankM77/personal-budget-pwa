import type { Envelope, Transaction } from '../models/types';

export interface ParsedTransaction {
  amount: number | null;
  merchant: string | null;
  envelope: string | null;
  envelopeId: string | null;
  description: string | null;
  paymentMethodName: string | null;
  type: 'Income' | 'Expense';
  confidence: number; // 0-1 score of parsing confidence
}

export interface MerchantEnvelopeHint {
  merchant: string;
  envelope: string;
}

const AUTOMATIC_DESCRIPTIONS = new Set([
  'Budgeted',
  'Monthly Budget Allocation',
  'Monthly Allocation',
  'Piggybank Contribution',
]);

/**
 * Builds a compact list of the user's most frequent merchant → envelope mappings
 * from past transactions (ignoring automatic allocation transactions and inactive envelopes).
 */
export function buildMerchantEnvelopeHistory(
  transactions: Transaction[] | undefined,
  envelopes: Envelope[],
  maxEntries: number = 50
): MerchantEnvelopeHint[] {
  if (!transactions?.length || !envelopes.length) return [];

  const activeEnvelopeMap = new Map<string, string>();
  for (const env of envelopes) {
    if (env.isActive !== false && env.id && env.name) {
      activeEnvelopeMap.set(env.id, env.name);
    }
  }

  // Track merchant (lowercased) -> { displayName, countsByEnvelopeId, totalCount }
  const merchantStats = new Map<
    string,
    { displayName: string; counts: Map<string, number>; total: number }
  >();

  for (const tx of transactions) {
    if (tx.isAutomatic || AUTOMATIC_DESCRIPTIONS.has(tx.description)) continue;
    const rawMerchant = tx.merchant?.trim();
    if (!rawMerchant || rawMerchant.length < 2) continue;
    if (!activeEnvelopeMap.has(tx.envelopeId)) continue;

    const key = rawMerchant.toLowerCase();
    let entry = merchantStats.get(key);
    if (!entry) {
      entry = { displayName: rawMerchant, counts: new Map(), total: 0 };
      merchantStats.set(key, entry);
    }
    entry.total += 1;
    entry.counts.set(tx.envelopeId, (entry.counts.get(tx.envelopeId) || 0) + 1);
  }

  const ranked: Array<{ merchant: string; envelope: string; total: number }> = [];
  for (const entry of merchantStats.values()) {
    let bestEnvId = '';
    let bestCount = -1;
    for (const [envId, count] of entry.counts.entries()) {
      if (count > bestCount) {
        bestCount = count;
        bestEnvId = envId;
      }
    }
    const envName = activeEnvelopeMap.get(bestEnvId);
    if (envName) {
      ranked.push({ merchant: entry.displayName, envelope: envName, total: entry.total });
    }
  }

  // Sort by usage frequency descending, then longer/more-specific merchant names first
  ranked.sort((a, b) => b.total - a.total || b.merchant.length - a.merchant.length);

  return ranked.slice(0, maxEntries).map(({ merchant, envelope }) => ({ merchant, envelope }));
}

/**
 * Matches a merchant or raw query against merchant history using longest-match-first
 * so more specific entries (e.g. "Sam's Club Gas" -> Gas) win over general ones ("Sam's Club" -> Groceries).
 */
export function matchEnvelopeFromHistory(
  textOrMerchant: string,
  merchantHistory: MerchantEnvelopeHint[] | undefined,
  envelopes: Envelope[]
): Envelope | null {
  if (!textOrMerchant || !merchantHistory?.length) return null;

  const activeEnvelopes = envelopes.filter(e => e.isActive !== false);
  const needle = textOrMerchant.toLowerCase().trim();
  if (!needle) return null;

  // Check longest merchant names first for specific disambiguation (e.g., "Sam's Club Gas" before "Sam's Club")
  const sortedBySpecificity = [...merchantHistory].sort(
    (a, b) => b.merchant.length - a.merchant.length
  );

  for (const hint of sortedBySpecificity) {
    const hintMerchant = hint.merchant.toLowerCase();
    if (needle.includes(hintMerchant) || hintMerchant.includes(needle)) {
      const env = activeEnvelopes.find(
        e => e.name.toLowerCase() === hint.envelope.toLowerCase()
      );
      if (env) return env;
    }
  }

  return null;
}

/**
 * Regex-based "Smart Parser" for natural language transaction input.
 * Used as a fallback when the AI Cloud Function is unavailable or offline.
 */
export function parseTransactionText(
  text: string,
  envelopes: Envelope[],
  merchantHistory?: MerchantEnvelopeHint[]
): ParsedTransaction {
  const result: ParsedTransaction = {
    amount: null,
    merchant: null,
    envelope: null,
    envelopeId: null,
    description: null,
    paymentMethodName: null,
    type: 'Expense',
    confidence: 0,
  };

  if (!text || text.trim().length === 0) return result;

  const input = text.trim();
  let remaining = input;
  let matchCount = 0;

  // 0. Extract payment method (e.g., "with Chase Amazon" or "using AA credit union")
  const paymentMethodMatch = input.match(/\b(?:with|using)\s+(.+)$/i);
  if (paymentMethodMatch && paymentMethodMatch[1]) {
    const candidate = paymentMethodMatch[1].trim();
    if (candidate.length > 0 && candidate.length < 60) {
      result.paymentMethodName = candidate;
      remaining = remaining.replace(paymentMethodMatch[0], ' ').trim();
      matchCount++;
    }
  }

  // 1. Detect transaction type (income vs expense)
  const incomePatterns = /\b(income|earned|received|got paid|paycheck|salary|deposit|refund)\b/i;
  if (incomePatterns.test(input)) {
    result.type = 'Income';
    matchCount++;
  }

  // 2. Extract amount - look for dollar amounts or standalone numbers
  const amountPatterns = [
    /\$\s?(\d{1,}(?:,\d{3})*(?:\.\d{1,2})?)/,
    /(\d{1,}(?:,\d{3})*\.\d{1,2})\s*(?:dollars?)?/,
    /\b(\d{1,}(?:,\d{3})*)\s*(?:dollars?|bucks?)\b/i,
    /(?:for|of|spent|paid|cost|was)\s+\$?(\d{1,}(?:,\d{3})*(?:\.\d{1,2})?)/i,
  ];

  for (const pattern of amountPatterns) {
    const match = input.match(pattern);
    if (match) {
      const rawAmount = match[1].replace(/,/g, '');
      const parsed = parseFloat(rawAmount);
      if (!isNaN(parsed) && parsed > 0) {
        result.amount = parsed;
        remaining = remaining.replace(match[0], ' ').trim();
        matchCount++;
        break;
      }
    }
  }

  if (result.amount === null) {
    const fallbackMatch = input.match(/\b(\d{1,}(?:\.\d{1,2})?)\b/);
    if (fallbackMatch) {
      const parsed = parseFloat(fallbackMatch[1]);
      if (!isNaN(parsed) && parsed > 0 && parsed < 1000000) {
        result.amount = parsed;
        remaining = remaining.replace(fallbackMatch[0], ' ').trim();
        matchCount++;
      }
    }
  }

  // 3. Match envelope
  const activeEnvelopes = envelopes.filter(e => e.isActive !== false);
  const inputLower = input.toLowerCase();

  // 3a. Try explicit merchant history first (longest/most-specific merchant wins),
  // stripping trailing payment-method clauses ("using apple", "with Chase Amazon") so
  // payment methods never collide with merchants like "Apple" -> Subscriptions.
  const textWithoutPayment = remaining.replace(/\b(?:using|with|via|on my)\s+[^,.;]+$/i, '').trim();
  const historyMatch = matchEnvelopeFromHistory(textWithoutPayment, merchantHistory, activeEnvelopes);

  // 3b. Try direct / fuzzy envelope name match in input
  let bestEnvelopeMatch: { envelope: Envelope; score: number } | null = null;
  for (const envelope of activeEnvelopes) {
    const envName = envelope.name.toLowerCase();

    if (inputLower.includes(envName)) {
      const score = envName.length / inputLower.length;
      if (!bestEnvelopeMatch || score > bestEnvelopeMatch.score) {
        bestEnvelopeMatch = { envelope, score: Math.max(score, 0.8) };
      }
      continue;
    }

    const inputWords = inputLower.split(/\s+/);
    const envWords = envName.split(/\s+/);

    for (const envWord of envWords) {
      if (envWord.length < 3) continue;
      for (const inputWord of inputWords) {
        if (inputWord.length < 3) continue;
        if (inputWord.startsWith(envWord.slice(0, -1)) || envWord.startsWith(inputWord.slice(0, -1))) {
          const score = Math.min(inputWord.length, envWord.length) / Math.max(inputWord.length, envWord.length);
          if (score >= 0.6 && (!bestEnvelopeMatch || score > bestEnvelopeMatch.score)) {
            bestEnvelopeMatch = { envelope, score };
          }
        }
      }
    }
  }

  // Gas/fuel disambiguation: if input explicitly mentions gas/fuel and there's a Gas envelope, prefer it
  const hasGasKeyword = /\b(gas|fuel|diesel)\b/i.test(inputLower);
  const gasEnvelope = hasGasKeyword
    ? activeEnvelopes.find(e => /\b(gas|fuel)\b/i.test(e.name))
    : undefined;

  const chosenEnvelope = gasEnvelope || historyMatch || bestEnvelopeMatch?.envelope || null;

  if (chosenEnvelope) {
    result.envelope = chosenEnvelope.name;
    result.envelopeId = chosenEnvelope.id;
    matchCount++;
    // Only strip the envelope name from remaining text if it wasn't part of a matched merchant name
    if (!historyMatch) {
      const envNamePattern = new RegExp(
        `\\b${chosenEnvelope.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`,
        'i'
      );
      remaining = remaining.replace(envNamePattern, ' ').trim();
    }
  }

  // 4. Extract optional explicit note ("for <reason>" after merchant, excluding envelope name / dollar amounts)
  const forReasonMatch = remaining.match(/\bfor\s+([a-zA-Z][a-zA-Z0-9\s'-]{1,50})$/i);
  if (forReasonMatch && forReasonMatch[1]) {
    const candidateNote = forReasonMatch[1].trim();
    const isJustEnvelope =
      result.envelope && candidateNote.toLowerCase() === result.envelope.toLowerCase();
    if (!isJustEnvelope && candidateNote.length > 0) {
      result.description = candidateNote;
      remaining = remaining.replace(forReasonMatch[0], ' ').trim();
    }
  }

  // 5. Extract merchant - clean up remaining text
  const fillerWords = /\b(i|at|for|from|to|the|a|an|on|in|my|spent|paid|bought|got|transaction|purchase|payment|income|earned|received)\b/gi;
  let merchantText = remaining.replace(fillerWords, ' ').replace(/\s+/g, ' ').trim();
  merchantText = merchantText.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, '').trim();

  if (merchantText.length > 0 && merchantText.length < 100) {
    result.merchant = merchantText;
    matchCount++;
  }

  // 6. Leave description null unless an explicit reason/item was stated (do NOT echo raw phrase)

  // 7. Calculate confidence score
  result.confidence = 0;
  if (result.amount !== null) result.confidence += 0.35;
  if (result.envelopeId !== null) result.confidence += 0.3;
  if (result.merchant !== null) result.confidence += 0.2;
  if (result.paymentMethodName !== null) result.confidence += 0.1;
  if (matchCount > 0) result.confidence += 0.05;
  result.confidence = Math.min(result.confidence, 1);

  return result;
}
