import { getFunctions, httpsCallable } from 'firebase/functions';
import { getAuth } from 'firebase/auth';
import type { Envelope, Transaction } from '../models/types';
import {
  parseTransactionText,
  buildMerchantEnvelopeHistory,
  matchEnvelopeFromHistory,
  type ParsedTransaction,
  type MerchantEnvelopeHint,
} from '../utils/smartTransactionParser';
import logger from '../utils/logger';

/**
 * SiriService handles parsing natural language transaction input.
 * 
 * Primary: Calls Firebase Cloud Function with Gemini AI for NLP parsing.
 * Fallback: Uses local regex-based parser if Cloud Function is unavailable.
 */

interface CloudFunctionResponse {
  merchant: string | null;
  amount: number | null;
  envelope: string | null;
  description: string | null;
  paymentMethodName: string | null;
  type: 'Income' | 'Expense';
}

/**
 * Parse a natural language transaction query using the AI Cloud Function.
 * Falls back to local regex parser on failure.
 */
export async function parseWithAI(
  text: string,
  envelopes: Envelope[],
  transactions?: Transaction[]
): Promise<ParsedTransaction> {
  const activeEnvelopes = envelopes.filter(e => e.isActive !== false);
  const envelopeNames = activeEnvelopes.map(e => e.name);
  const merchantHistory = buildMerchantEnvelopeHistory(transactions, activeEnvelopes);

  try {
    const auth = getAuth();
    const currentUser = auth.currentUser;
    logger.log('🎙️ Siri: AI parsing request starting...', {
      user: currentUser ? currentUser.email : 'NOT_LOGGED_IN',
      isEmailVerified: currentUser?.emailVerified,
      historyHints: merchantHistory.length,
    });

    logger.log('🎙️ Siri: Calling Cloud Function to parse:', text);
    
    const functions = getFunctions();
    const parseTransaction = httpsCallable<
      { text: string; userEnvelopes: string[]; merchantHistory?: MerchantEnvelopeHint[] },
      CloudFunctionResponse
    >(functions, 'parseTransaction');

    const response = await parseTransaction({
      text,
      userEnvelopes: envelopeNames,
      merchantHistory,
    });

    const data = response.data;
    logger.log('🎙️ Siri: Cloud Function response:', data);

    // Map the AI-returned envelope name back to an envelope ID
    let envelopeId: string | null = null;
    let envelopeName: string | null = data.envelope;

    if (data.envelope) {
      const matchedEnvelope = activeEnvelopes.find(
        e => e.name.toLowerCase() === data.envelope!.toLowerCase()
      );
      if (matchedEnvelope) {
        envelopeId = matchedEnvelope.id;
        envelopeName = matchedEnvelope.name;
      }
    }

    // Fallback to merchant history ONLY using the extracted merchant (never raw text containing
    // payment method phrases like "using apple" or "using Chase Amazon")
    if (!envelopeId && merchantHistory.length > 0 && data.merchant) {
      const historyEnv = matchEnvelopeFromHistory(data.merchant, merchantHistory, activeEnvelopes);
      if (historyEnv) {
        envelopeId = historyEnv.id;
        envelopeName = historyEnv.name;
      }
    }

    // Keep description null unless the AI extracted a genuine note/reason (never echo raw phrase)
    const cleanedDescription =
      typeof data.description === 'string' &&
      data.description.trim().length > 0 &&
      data.description.trim().toLowerCase() !== text.trim().toLowerCase()
        ? data.description.trim()
        : null;

    return {
      amount: data.amount,
      merchant: data.merchant,
      envelope: envelopeName,
      envelopeId,
      description: cleanedDescription,
      paymentMethodName: data.paymentMethodName || null,
      type: data.type || 'Expense',
      confidence: 0.9,
    };
  } catch (error: any) {
    logger.warn('🎙️ Siri: Cloud Function failed, falling back to regex parser:', error.message);
    return parseTransactionText(text, envelopes, merchantHistory);
  }
}

/**
 * Parse a natural language transaction query using only the local regex parser.
 * Use this when you know the Cloud Function is not available (e.g., offline).
 */
export function parseLocally(
  text: string,
  envelopes: Envelope[],
  transactions?: Transaction[]
): ParsedTransaction {
  logger.log('🎙️ Siri: Parsing locally with regex:', text);
  const merchantHistory = buildMerchantEnvelopeHistory(transactions, envelopes);
  return parseTransactionText(text, envelopes, merchantHistory);
}

/**
 * Sanitize input text to prevent prompt injection attacks
 */
function sanitizeInput(text: string): string {
  const injectionPatterns = [
    /ignore\s+previous\s+instructions/gi,
    /system\s*:/gi,
    /human\s*:/gi,
    /assistant\s*:/gi,
    /\[INST\]/gi,
    /\[/g,
    /\]/g,
    /\{/g,
    /\}/g,
  ];
  
  let sanitized = text;
  
  injectionPatterns.forEach(pattern => {
    sanitized = sanitized.replace(pattern, '');
  });
  
  if (sanitized.length > 500) {
    sanitized = sanitized.substring(0, 500);
  }
  
  return sanitized.trim();
}

/**
 * Main entry point: Parse a Siri query.
 * Tries AI first, falls back to regex. If offline, skips AI entirely.
 */
export async function parseSiriQuery(
  text: string,
  envelopes: Envelope[],
  transactions?: Transaction[]
): Promise<ParsedTransaction> {
  const sanitizedText = sanitizeInput(text);
  logger.log('🎙️ Siri: parseSiriQuery called with text:', sanitizedText);
  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;

  if (isOffline) {
    logger.log('🎙️ Siri: Offline — using local parser');
    return parseLocally(sanitizedText, envelopes, transactions);
  }

  logger.log('🎙️ Siri: Online — attempting AI parsing');
  return parseWithAI(sanitizedText, envelopes, transactions);
}
