import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { VertexAI } from '@google-cloud/vertexai';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

initializeApp();

// Rate limiting: Track calls per key per minute
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute in milliseconds
const RATE_LIMIT_MAX_CALLS = 30; // Max 30 calls per minute per authenticated user
const SIRI_RATE_LIMIT_MAX_CALLS = 20; // Max 20 calls per minute per device token

const DEVICE_TOKEN_REGEX = /^[a-zA-Z0-9_-]{16,128}$/;

interface RateLimitEntry {
  timestamp: number;
}

async function checkRateLimit(
  rateLimitKey: string,
  maxCalls: number = RATE_LIMIT_MAX_CALLS
): Promise<void> {
  const db = getFirestore();
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW;
  const callsRef = db.collection('rateLimits').doc(rateLimitKey);

  await db.runTransaction(async (tx) => {
    const doc = await tx.get(callsRef);
    const data = doc.data();
    const existingCalls: RateLimitEntry[] = Array.isArray(data?.calls) ? data.calls : [];
    const recentCalls = existingCalls.filter(
      (call) => typeof call?.timestamp === 'number' && call.timestamp > windowStart
    );

    if (recentCalls.length >= maxCalls) {
      throw new HttpsError(
        'resource-exhausted',
        `Rate limit exceeded. Maximum ${maxCalls} calls per ${RATE_LIMIT_WINDOW / 1000} seconds.`
      );
    }

    tx.set(
      callsRef,
      {
        calls: [...recentCalls, { timestamp: now }],
        lastReset: now,
      },
      { merge: true }
    );
  });
}

function sanitizePromptValue(value: string, maxLength: number): string {
  return value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[`"\\]/g, '')
    .trim()
    .slice(0, maxLength);
}

const vertexAI = new VertexAI({
  project: process.env.GCLOUD_PROJECT || 'your-project-id',
  location: 'global',
  apiEndpoint: 'aiplatform.googleapis.com',
});

const model = vertexAI.getGenerativeModel({
  model: 'gemini-3.5-flash-lite',
});

/**
 * HTTP endpoint for Siri Shortcuts to store a transaction query.
 * Called via "Get Contents of URL" action (no auth required).
 * Stores the query in Firestore with a device token for the PWA to retrieve.
 */
export const siriStoreQuery = onRequest({ cors: true }, async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).send('Method not allowed');
    return;
  }

  const rawQuery = (req.query.query as string) || (req.body && req.body.query);
  const rawToken = (req.query.token as string) || (req.body && req.body.token);

  if (typeof rawQuery !== 'string' || typeof rawToken !== 'string' || !rawQuery.trim() || !rawToken.trim()) {
    res.status(400).json({
      error: 'Missing query or token parameter',
      receivedQuery: typeof rawQuery === 'string' && rawQuery.trim().length > 0,
      receivedToken: typeof rawToken === 'string' && rawToken.trim().length > 0,
    });
    return;
  }

  const query = rawQuery.trim();
  const deviceToken = rawToken.trim();

  if (!DEVICE_TOKEN_REGEX.test(deviceToken)) {
    res.status(400).json({ error: 'Invalid token format' });
    return;
  }

  if (query.length > 500) {
    res.status(400).json({ error: 'Query too long' });
    return;
  }

  try {
    await checkRateLimit(`siri_${deviceToken}`, SIRI_RATE_LIMIT_MAX_CALLS);

    const db = getFirestore();
    await db.collection('siriQueries').doc(deviceToken).set({
      query,
      timestamp: Date.now(),
      consumed: false,
    });

    res.status(200).json({ success: true });
  } catch (error: unknown) {
    if (error instanceof HttpsError && error.code === 'resource-exhausted') {
      res.status(429).json({ error: error.message });
      return;
    }
    console.error('siriStoreQuery error:', error);
    res.status(500).json({ error: 'Failed to store query' });
  }
});

export const parseTransaction = onCall(
  {
    enforceAppCheck: true, // Reject requests with missing or invalid App Check tokens.
  },
  async (request) => {
    // Require authentication
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Must be logged in to parse transactions.');
    }

    // Check rate limiting
    await checkRateLimit(request.auth.uid);

    const { text, userEnvelopes, merchantHistory } = request.data as {
      text?: unknown;
      userEnvelopes?: unknown;
      merchantHistory?: unknown;
    };

    if (!text || typeof text !== 'string') {
      throw new HttpsError('invalid-argument', 'Missing or invalid "text" field.');
    }

    if (text.length > 500) {
      throw new HttpsError('invalid-argument', 'Text input too long. Maximum 500 characters allowed.');
    }

    if (!userEnvelopes || !Array.isArray(userEnvelopes)) {
      throw new HttpsError('invalid-argument', 'Missing or invalid "userEnvelopes" field.');
    }

    const sanitizedText = sanitizePromptValue(text, 500);
    const sanitizedEnvelopes = userEnvelopes
      .filter((env): env is string => typeof env === 'string')
      .map((env) => sanitizePromptValue(env, 80))
      .filter((env) => env.length > 0)
      .slice(0, 100);

    const sanitizedHistory = Array.isArray(merchantHistory)
      ? merchantHistory
          .filter(
            (item): item is { merchant: string; envelope: string } =>
              typeof item === 'object' &&
              item !== null &&
              typeof (item as Record<string, unknown>).merchant === 'string' &&
              typeof (item as Record<string, unknown>).envelope === 'string'
          )
          .map((item) => ({
            merchant: sanitizePromptValue(item.merchant, 80),
            envelope: sanitizePromptValue(item.envelope, 80),
          }))
          .filter((item) => item.merchant.length > 0 && item.envelope.length > 0)
          .slice(0, 50)
      : [];

    const historySection =
      sanitizedHistory.length > 0
        ? `\nUser's past merchant → envelope history (prefer exact/more-specific matches):\n${sanitizedHistory
            .map((h) => `- ${h.merchant} → ${h.envelope}`)
            .join('\n')}\n`
        : '';

    try {
      const prompt = `You are a transaction parser for a budgeting app. Parse the following natural language input into structured transaction data.

Input: "${sanitizedText}"

Available budget envelopes: ${sanitizedEnvelopes.join(', ')}
${historySection}
ENVELOPE MATCHING RULES:
1. If the user explicitly states a category, purpose, or item type (e.g. "on health products" → "Health Maintenance", "groceries" → "Groceries", "gas"/"fuel" → "Gas"), prioritize matching that envelope.
2. Check the user's past merchant → envelope history ONLY against the extracted store/merchant name—NEVER against the payment method phrase after "using", "with", or "on my" (for example, "using apple" means Apple Card payment method, NOT merchant Apple → Subscriptions; "using Chase Amazon" is a payment method, NOT merchant Amazon). Prefer more specific merchant matches over general ones (e.g., "Sam's Club Gas" matches "Gas", whereas "Sam's Club" without gas/fuel matches "Groceries").
3. Use fuzzy matching and common synonyms for envelope names:
   - "Grocery" or "Groceries" → "Groceries"
   - "Restaurant" or "Restaurants" → "Restaurants"
   - "Gas", "Fuel", "Gas Station" → "Gas"
   - "Health", "Health products", "Pharmacy", "Medicine" → "Health Maintenance"
   - "Gym" → "Gym Membership"
4. The returned "envelope" MUST exactly match one of the available budget envelopes above, or be null if no envelope fits well.

NOTE ("description") RULES:
- Return null for "description" UNLESS the user explicitly states a specific item, purpose, or reason (e.g. "birthday cake", "oil change", "unused monthly refund").
- NEVER echo or paraphrase the raw input sentence, merchant name, dollar amount, payment method, or envelope name into "description".

Return ONLY a valid JSON object with these fields:
- "merchant": string or null (the store/vendor name)
- "amount": number or null (the dollar amount)
- "envelope": string or null (must be one of the available envelopes above, or null if no match)
- "description": string or null (ONLY a specific item/reason if stated; otherwise null)
- "paymentMethodName": string or null (the payment method name, e.g. "Chase Amazon" or "AA credit union"; often follows "with" or "using")
- "type": "Income" or "Expense" (default to "Expense" unless the input clearly indicates income like "paycheck", "salary", "refund", etc.)

Examples:
- "I spent 24.52 at Sam's Club using AA credit union" → {"merchant":"Sam's Club","amount":24.52,"envelope":"Groceries","description":null,"paymentMethodName":"AA credit union","type":"Expense"}
- "Spent $45.00 at Sam's Club Gas with Apple Card" → {"merchant":"Sam's Club Gas","amount":45,"envelope":"Gas","description":null,"paymentMethodName":"Apple Card","type":"Expense"}
- "Grocery transaction at Walmart for $33.28 using Chase Amazon" → {"merchant":"Walmart","amount":33.28,"envelope":"Groceries","description":null,"paymentMethodName":"Chase Amazon","type":"Expense"}
- "Spent $28.50 at Target for birthday gift using Chase" → {"merchant":"Target","amount":28.5,"envelope":null,"description":"Birthday gift","paymentMethodName":"Chase","type":"Expense"}
- "Got paid 2500 paycheck" → {"merchant":null,"amount":2500,"envelope":null,"description":"Paycheck","paymentMethodName":null,"type":"Income"}

Respond with ONLY the JSON object, no markdown, no explanation.`;

      const result = await model.generateContent(prompt);
      const response = result.response;
      const responseText = response.candidates?.[0]?.content?.parts?.[0]?.text;

      if (!responseText) {
        throw new Error('Empty response from Gemini');
      }

      // Clean up response (remove markdown code fences if present)
      const cleaned = responseText.replace(/```json\n?|\n?```/g, '').trim();
      const parsed = JSON.parse(cleaned) as Record<string, unknown>;

      return {
        merchant: typeof parsed.merchant === 'string' ? parsed.merchant : null,
        amount: typeof parsed.amount === 'number' ? parsed.amount : null,
        envelope: typeof parsed.envelope === 'string' ? parsed.envelope : null,
        description: typeof parsed.description === 'string' ? parsed.description : null,
        paymentMethodName: typeof parsed.paymentMethodName === 'string' ? parsed.paymentMethodName : null,
        type: parsed.type === 'Income' ? 'Income' : 'Expense',
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      console.error('parseTransaction error:', error);
      throw new HttpsError('internal', 'Failed to parse transaction: ' + message);
    }
  }
);
