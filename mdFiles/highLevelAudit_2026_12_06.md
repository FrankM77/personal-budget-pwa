# High-Level Audit & Improvement Roadmap

**Date:** December 6, 2026  
**App Version Reviewed:** `v1.18.4` (`191a309`)  
**Purpose:** Track prioritized product, performance, architecture, and reliability improvements for future sessions.

---

## 1. Product & Everyday UX

- [ ] **Recurring Bills & Income Templates** *(High Impact)*
  - Add reusable templates for recurring monthly bills/income (mortgage, gym, subscriptions, paychecks) with a one-tap *"Due This Month"* / *"Mark as Paid"* flow so recurring transactions don't have to be re-entered manually each month.
- [ ] **CSV Bank Import + Auto-Categorization** *(High Impact)*
  - Add a lightweight CSV import flow that reuses `buildMerchantEnvelopeHistory()` (`src/utils/smartTransactionParser.ts`) to auto-suggest envelopes and flag potential duplicates during reconciliation.
- [ ] **PWA Update Available Banner** *(Quick Win)*
  - Wire `onNeedRefresh()` in `src/main.tsx` to display a subtle *"New version available — Tap to refresh"* toast/banner so deploys activate predictably instead of waiting silently in the background.
- [ ] **Replace Remaining Native Browser Dialogs** *(Quick Win)*
  - Replace `prompt()` (envelope rename) and `confirm()` (envelope delete/remove) in `src/views/EnvelopeDetail.tsx` with Zinc-styled in-app modals for a consistent native iOS feel.
- [ ] **Siri Cold-Start Hash Routing** *(Medium)*
  - Move Siri Shortcut deep links from `?query=` to `#siri/...` hash fragments so iOS doesn't strip query params on cold PWA launches.

---

## 2. Scalability & Long-Term Performance

- [ ] **Eliminate Cold-Start Piggybank Month Scanning (`O(months)` → `O(1)`)** *(High Priority as History Grows)*
  - *Current behavior:* `init()` in `src/stores/budgetStoreData.ts` fetches every calendar month of transactions back to the oldest piggybank's `createdAt` and discards non-piggybank transactions.
  - *Phase 1 (Quick Win):* Query only piggybank transactions directly by `envelopeId` using the existing `transactions: envelopeId ASC, date DESC` composite index (`firestore.indexes.json`).
  - *Phase 2 (Long-Term):* Implement `mdFiles/DENORMALIZATION_PLAN.md` (`cachedBalance` / monthly summaries) so startup reads stay constant regardless of years of history.
- [ ] **Transaction History Virtualization / Pagination** *(Medium)*
  - Add pagination or list windowing in `src/views/TransactionHistoryView.tsx` so scrolling stays smooth once history exceeds ~2,000+ transactions.
- [x] **Bring Main JS Bundle Under 500 kB** *(Completed in `v1.18.5`)*
  - Reduced main chunk from ~709 kB (`208 kB` gzip) to **333 kB (`100 kB` gzip)** by dynamically importing `moveable` and lazy-loading secondary routes and conditional modals.

---

## 3. Architecture & Code Maintainability

- [ ] **Retire Duplicate `MonthlyBudgetService.ts`** *(Quick Win)*
  - Move `clearMonthData` from `src/services/MonthlyBudgetService.ts` (395 lines) into `src/services/budgetService.ts` and delete `MonthlyBudgetService.ts`.
- [ ] **Break Up Oversized Files** *(Medium)*
  - Extract focused subcomponents/modules from the largest files to align with the lightweight MVVM target:
    - `src/services/budgetService.ts` (1,006 lines)
    - `src/views/SettingsView.tsx` (906 lines)
    - `src/views/EnvelopeListView.tsx` (852 lines)
    - `src/views/AnalyticsView.tsx` (637 lines)
    - `src/views/TransactionHistoryView.tsx` (590 lines)
    - `src/views/EnvelopeDetail.tsx` (564 lines)
- [ ] **Clean Up Remaining 164 ESLint Warnings** *(Low/Medium)*
  - Replace `any` types with proper interfaces, move `NavButton` outside render in `src/components/BottomNavigation.tsx`, refactor synchronous `setState` in `useEffect` in `src/views/LoginView.tsx`, and use targeted Zustand selectors in `src/hooks/useEnvelopeList.ts` (currently calls `useBudgetStore()` twice without selectors).
- [ ] **Upgrade `firebase-functions` in `functions/`** *(Quick Win)*
  - Run `npm --prefix functions install firebase-functions@latest` to clear the outdated-SDK warning seen during Cloud Function deploys.
- [ ] **Repo Hygiene (Optional)** *(Low)*
  - Decide whether to prune stale `.claude/worktrees/` directories and unmerged branch `claude/blissful-lehmann`.

---

## 4. Reliability, Self-Healing & Testing

- [ ] **On-Demand "Verify & Repair Balances" Tool in Settings** *(Medium)*
  - Revisit the commented-out `verifyPiggybankBalances` in `src/stores/budgetStoreData.ts` and expose it as a manual button in **Settings** (alongside checking for any duplicate hidden allocation transactions) so balance integrity can be audited on demand without risking startup loops.
- [ ] **Expand Automated Test Coverage** *(Medium)*
  - Current suite: 4 Vitest files (19 unit tests covering store math, dates, mappers, and Siri parsing).
  - Add component/E2E smoke tests (e.g., Playwright) for core flows: add/edit transaction, month navigation, piggybank conversion, and zero-based Available to Budget math.
- [ ] **User-Scoped Local Persistence (If Used on Shared Devices)** *(Low)*
  - Scope `budget-storage` in `src/stores/budgetStore.ts` by `uid` if the app is ever used across multiple accounts on the same browser.
