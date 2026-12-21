# High-Level Audit & Improvement Roadmap

**Date:** December 6, 2026 *(Updated December 20, 2026)*  
**App Version Reviewed:** `v1.18.4` → Updated through `v1.18.18` (`b22e4c6`)  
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
- [x] **Siri Cold-Start Reliability** *(Completed in `v1.18.7` – `v1.18.11`)*
  - Replaced window events/`sessionStorage` with `localStorage`-backed `siriStore`, ignored stale `fromCache` snapshots in `SiriQueryHandler`, upgraded `parseTransaction` to `gemini-3.5-flash-lite`, and fixed payment-method/merchant history collisions.

---

## 2. Scalability & Long-Term Performance

- [x] **Eliminate Cold-Start Piggybank Month Scanning (`O(months)` → `O(1)`)** *(Completed in `v1.18.12`)*
  - Removed the `budgetStoreData.init()` month-by-month backfill loop and `missingDataMonths` cascade, deduplicated cold-start reads against real-time listeners (`142` flat reads across 1 vs. 36 months), trimmed Zustand `persist` `partialize` (`~11.8 KB` flat), bounded active `transactionMonths` listeners to `<= 2`, and added `WeakMap` transaction indexing.
  - *Remaining Optional Phase 3:* Pre-aggregated `monthlySummaries` (`mdFiles/DENORMALIZATION_PLAN.md`) for instant multi-year Analytics without fetching historical raw transactions.
- [x] **Transaction History Pagination & Server-Side Filters** *(Completed in `v1.18.13` – `v1.18.15`)*
  - Added 50-item cursor pagination, server-side `envelopeId` & ISO date-range filters, opt-in **"Search all history"** (component-local only), and single-query loading for bounded ranges (`7d`/`30d`/`90d` and custom `From`/`To` up to 1,000 docs).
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
- [x] **Targeted Zustand Selectors, Cached `Intl` Formatters & Memoized Rows** *(Completed in `v1.18.16` – `v1.18.17`)*
  - Converted all 40 unselectorized `useBudgetStore()` / `useToastStore()` / `useAuthStore()` calls to targeted selectors / `useShallow`, hoisted `Intl` formatters to singletons, wrapped `EnvelopeTransactionRow` and `PiggybankListItem` in `React.memo`, parallelized Analytics month loading, and lazy-loaded `moveable` in `CategorySettingsView`.
- [ ] **Clean Up Remaining ESLint Warnings** *(Low/Medium)*
  - Replace `any` types with proper interfaces, move `NavButton` outside render in `src/components/BottomNavigation.tsx`, and refactor synchronous `setState` in `useEffect` in `src/views/LoginView.tsx`.
- [ ] **Upgrade `firebase-functions` in `functions/`** *(Quick Win)*
  - Run `npm --prefix functions install firebase-functions@latest` to clear the outdated-SDK warning seen during Cloud Function deploys.
- [ ] **Repo Hygiene (Optional)** *(Low)*
  - Decide whether to prune stale `.claude/worktrees/` directories and unmerged branch `claude/blissful-lehmann`.

---

## 4. Reliability, Self-Healing & Testing

- [x] **Per-Piggybank "Recalculate Balance" Self-Heal** *(Completed in `v1.18.12`)*
  - Added `recalculatePiggybankBalance` + manual refresh button in `EnvelopeDetail.tsx`.
  - *Optional follow-up:* Expose a global **"Verify & Repair All Balances"** button in **Settings**.
- [ ] **Expand Automated Test Coverage** *(Medium)*
  - Current suite: 6 Vitest files (30 unit tests covering store math, scaling parity, pagination/filtering, dates, mappers, and Siri parsing).
  - Add component/E2E smoke tests (e.g., Playwright) for core flows: add/edit transaction, month navigation, piggybank conversion, and zero-based Available to Budget math.
- [ ] **User-Scoped Local Persistence (If Used on Shared Devices)** *(Low)*
  - Scope `budget-storage` in `src/stores/budgetStore.ts` by `uid` if the app is ever used across multiple accounts on the same browser.
