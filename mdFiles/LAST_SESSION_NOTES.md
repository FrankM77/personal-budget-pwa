# Last Session Notes — December 2, 2026

**Key Achievement:** Full Project Audit & Security Lockdown + Transaction Bug Fixes + Convert Envelope to Piggybank + Siri Parsing Improvements  
**App Version:** v1.18.4 (Tagged & Deployed — GitHub Pages + Firebase Cloud Function `parseTransaction`)  
**Status:** ✅ All code, tests, CI, GitHub Pages PWA, Firestore Rules, and `parseTransaction(us-central1)` Cloud Function deployed. Now in a ~2-week real-world testing period.

---

## 🚀 Accomplishments

### 1. Security Lockdown, Sync/Offline Fixes & Codebase Modernization (v1.17.21)
*   **Firebase Security Lockdown:** Removed unauthenticated admin Cloud Functions (`investigateUsers`, `safeCleanupUsers`) and legacy `functions/src/investigateUsers.js`, made `checkRateLimit` transactional, hardened `siriStoreQuery` / `parseTransaction`, and tightened `firestore.rules` (blocking `list`/`write` on `siriQueries` and all client access to `rateLimits`). Updated live Firestore Rules and verified Cloud Functions in Firebase Console.
*   **Dec 1 "Budget Mismatch" Fix:** Added timezone-safe helpers (`parseLocalDateInput`, `getMonthKeyFromDateInput`, `getLocalDateInputValue`) in `src/utils/dateUtils.ts` and updated `TransactionModal` + `AddTransactionView` so `YYYY-MM-DD` dates parse at local noon instead of UTC midnight.
*   **Modal Hang & Duplicate Save Fix:** Made `BudgetService.createTransaction` optimistic (non-blocking offline) and added synchronous `isSubmittingRef` + `isSaving` guards in `TransactionModal` and `AddTransactionView`.
*   **Real-Time Sync & Store Integrity:** Fixed cross-device envelope sync, stuck `monthlyBudget` listener on month revisits, piggybank deletion resurrection, `pendingTransactionDeletions` leak, cross-envelope piggybank moves, `{ merge: true }` race conditions on new months, and complete logout state cleanup.
*   **Bundle, Hygiene, Tests & CI:** Added Vite `manualChunks` (main bundle reduced from 1,334 kB → 707 kB), fixed PWA base/icon paths, tracked `src/firebase.ts`, added `firestore.indexes.json`, achieved 0 ESLint errors, added Vitest (`npm test`) and GitHub Actions CI (`.github/workflows/ci.yml`).

### 2. New Feature: Convert Regular Envelope to Piggybank (v1.18.0 – v1.18.3)
*   **v1.18.0 — Core Conversion Flow:** Added **"Convert to Piggybank"** inside `EnvelopeDetail`, extended `PiggybankModal` with `mode="convert"`, added `convertEnvelopeToPiggybank` store action, and introduced optional `piggybankConfig.startMonth` so users can choose between starting from the current month's balance (default) or rolling up all past history.
*   **v1.18.1 — `startMonth` Enforcement & Edit Control:** Derived `txMonth = t.month || toMonthKey(t.date)` so legacy transactions without `t.month` are excluded before `startMonth`, filtered `EnvelopeDetail` Transaction History by `startMonth`, preserved `startMonth` in `updatePiggybankContribution`, and added a **Balance Start Month** control in Edit Piggybank.
*   **v1.18.2 — Available to Budget Sync:** Updated `handleSavePiggybank` in `EnvelopeDetail` and `updatePiggybankContribution` so editing a piggybank's monthly contribution or pause toggle immediately syncs `allocations[currentMonth]` and recalculates **Available to Budget** on the main screen.
*   **v1.18.3 — Auto-Deduplicate Hidden Allocation Transactions:** Consolidated automatic allocation transaction syncing into `syncAllocationTransaction` in `budgetStoreAllocations.ts` so saving any allocation automatically detects and hard-deletes duplicate hidden `'Budgeted'` / `'Piggybank Contribution'` transactions in the same month.

### 3. Siri Query Parsing Improvements (v1.18.4)
*   **No More Echoed Notes:** Updated `parseTransaction` Gemini prompt (`functions/src/index.ts`), `SiriService.ts`, and `smartTransactionParser.ts` so `description` (`Note`) stays blank unless a specific item/reason is stated.
*   **Merchant-History Envelope Matching:** Added `buildMerchantEnvelopeHistory` & `matchEnvelopeFromHistory` to pass the user's top 50 `merchant → envelope` mappings from past transactions to Gemini and the local fallback parser, with specific disambiguation (e.g., `"Sam's Club"` → **Groceries** vs. `"Sam's Club Gas"` → **Gas**).
*   **Backend Deployed:** Deployed `functions:parseTransaction(us-central1)` to Firebase (`personal-budget-pwa-5defb`) so live Gemini AI uses the new prompt and `merchantHistory`.

---

## 🧪 Real-World Testing Window (Next ~2 Weeks)
Items to monitor in day-to-day usage before the next dev session:
*   **Transaction entry:** Verify Dec 1 / 1st-of-month dates no longer show `"Budget Mismatch"` and that the modal always closes promptly without duplicate transactions.
*   **Piggybanks & conversions:** Verify converted envelopes (like **Subscriptions**) carry over cleanly into next month, keep `Balance Start Month` accurate, and keep **Available to Budget** in sync when editing contributions or pausing.
*   **Siri Shortcuts:** Verify **Note** stays blank unless a specific item/reason is spoken, and check envelope auto-matching (e.g. `"Sam's Club"` vs. `"Sam's Club Gas"`).

---

## 🛠️ Technical Debt & Removals Documented
*   **Removed dead/legacy files:** `functions/src/investigateUsers.js`, `functions/firebase-debug.log`, `src/stores/envelopeStoreConverters.ts`, `src/stores/envelopeStoreSettings.ts`, `src/stores/envelopeStoreTemplates.ts`, `src/services/DistributionTemplateService.ts` (and its no-op listener), `src/components/DebugOverlay.tsx`, and stray root file `tatus -b`.
*   **Removed unused dependencies:** `dotenv`, `uuid`, `@types/uuid` from `package.json`.

---

## 📋 Next Session Planning
*   **Startup Scalability — Piggybank Cold-Start Bottleneck (High Priority as History Grows):**
    *   *Problem:* `init()` in `src/stores/budgetStoreData.ts` currently fetches **every month of transactions** back to the oldest piggybank's `createdAt` and discards non-piggybank transactions. As multi-year history grows, cold-start reads and load times will scale linearly.
    *   *Phase 1 (Quick Win):* Query only piggybank transactions directly by `envelopeId` (using the existing `transactions: envelopeId ASC, date DESC` composite index in `firestore.indexes.json`) instead of scanning every calendar month.
    *   *Phase 2 (Long-Term):* Implement `mdFiles/DENORMALIZATION_PLAN.md` (`cachedBalance` / monthly summaries) so startup reads stay constant `O(1)` regardless of years of transaction history.
*   **Siri Cold-Start Fix (Hash-Based):** Move Siri Shortcut from `?query=` params to `#siri/...` hash fragments (iOS strips query params on cold starts).
*   **Repo Cleanup (Optional):** Decide whether to prune stale `.claude/worktrees/` folders and unmerged branch `claude/blissful-lehmann`.

---
**Verification Commands:** `npm test` (4 files, 19/19 passed) · `npm run lint` (0 errors) · `npm run build` (Passed)  
**GitHub Tags:** `v1.17.21`, `v1.18.0`, `v1.18.1`, `v1.18.2`, `v1.18.3`, `v1.18.4`  
**Production URL:** https://FrankM77.github.io/personal-budget-pwa/
