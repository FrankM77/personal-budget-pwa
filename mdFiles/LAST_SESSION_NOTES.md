# Last Session Notes — December 20, 2026

**Key Achievement:** Initial-Load Optimization + Siri Cold-Start & Gemini 3.5 Flash-Lite Upgrade + Phase 1 & 2 Scaling Overhaul + Runtime Render Optimizations + Charts/Reports/Budget Breakdown Fixes  
**App Version:** v1.18.18 (`b22e4c6` — Tagged & Deployed to GitHub Pages + Firebase Cloud Function `parseTransaction` + Firestore Indexes)  
**Status:** ✅ All code, tests (`6 files, 30/30 passed`), lint (`0 errors`), build, GitHub Pages PWA, `firestore.indexes.json`, and `parseTransaction(us-central1)` Cloud Function deployed and verified live.

---

## 🚀 Accomplishments Since v1.18.4

### 1. Initial-Load & Asset Optimization (v1.18.5 – v1.18.6)
*   **Code-Splitting & Bundle Reduction:** Dynamically imported `moveable` and lazy-loaded secondary routes and conditional modals, cutting the main JS chunk from ~709 kB (`208 kB` gzip) to ~341 kB (`102 kB` gzip).
*   **PWA Icon Compression:** Compressed `public/icon-512.png` to under 60 KB while keeping 512×512 PNG with transparency intact for Workbox precaching.

### 2. Siri Cold-Start Reliability & Gemini AI Upgrade (v1.18.7 – v1.18.11)
*   **Race-Free Cold-Start Intent Handling:** Replaced window custom events and `sessionStorage` with a `localStorage`-backed Zustand store (`src/stores/siriStore.ts`) so `App.tsx` reactively opens `AddTransactionView` once `isInitialized && isAuthenticated && pendingSiriIntent`.
*   **Cache & Multi-Tab Hardening:** Ignored stale `snapshot.metadata.fromCache` snapshots in `SiriQueryHandler.tsx` so cached reads never delete fresh server docs, deferred `siriQueries` doc deletion until Save/Cancel, and added collapsible **Siri Diagnostics** in `SettingsView`.
*   **Vertex AI Model Upgrade:** Upgraded `parseTransaction(us-central1)` in `functions/src/index.ts` from retired `gemini-2.0-flash-001` / `gemini-2.5-flash` to `gemini-3.5-flash-lite` on Vertex AI's `global` endpoint (`apiEndpoint: 'aiplatform.googleapis.com'`).
*   **Payment-Method Disambiguation:** Prevented payment-method clauses (e.g., `"using apple"`, `"using Chase Amazon"`) from colliding with merchant history (`Apple → Subscriptions`) in `functions/src/index.ts`, `src/services/SiriService.ts`, and `src/utils/smartTransactionParser.ts`.

### 3. Phase 1 & Phase 2 Scaling Fixes (v1.18.12)
*   **Flat `O(1)` Cold-Start Reads Across Years of History:** Eliminated the `budgetStoreData.init()` piggybank month-by-month backfill loop and `missingDataMonths` cascade, and deduplicated cold-start reads against `envelopeStoreRealtime` `onSnapshot` listeners (36-month cold start dropped from ~3,784+ reads to **142 flat reads**, verified via `src/stores/__tests__/scalingBehavior.test.ts`).
*   **Trimmed `localStorage` Persistence:** Excluded `transactions` and multi-month `incomeSources`/`allocations` from Zustand `persist` `partialize`, keeping `budget-storage` flat at **~11.8 KB** regardless of years of history (offline data lives in Firestore `persistentLocalCache` / IndexedDB).
*   **Bounded Real-Time Listeners:** Capped active `transactionMonths` Firestore listeners to at most **2** months (LRU eviction on month switch, full cleanup on sign-out) and removed dead `TransactionService.subscribeToTransactions()`.
*   **`O(T)` Indexed Lookups:** Added `WeakMap`-cached `getTransactionIndex()` (`src/utils/transactionIndex.ts`) replacing repeated `.filter()` scans in `EnvelopeListView`, `budgetStoreTransactions`, `useAnalyticsData`, and `SettingsView`.
*   **Piggybank Checkpoints & Self-Heal:** Cold starts read `envelope.currentBalance` directly without scanning historical months; added a manual **Recalculate Balance** button in `EnvelopeDetail` and `fallbackOldTx`/`fallbackTx` support for paginated edits/deletes.
*   **Firestore Index Deployed:** Added and deployed composite index `(envelopeId ASC, month ASC, date DESC)` in `firestore.indexes.json`.

### 4. Transaction History Pagination, Server-Side Filters & Bounded Date Ranges (v1.18.13 – v1.18.15)
*   **Cursor Pagination & Opt-In "Search All History":** Kept **All Time** browsing fast at `50` items/page with **Load More** and an explicit opt-in **"Search all history"** banner (never auto-fetching on keystroke and never persisting historical archives to `localStorage`).
*   **Server-Side Filters & ISO Date Query Fix:** Pushed `envelopeId` and `startDate`/`endDate` filters down to `budgetService.getTransactionsPaginated()` using ISO-8601 string comparisons (matching how `createTransaction` stores `date`) and local-timezone date inputs (`getLocalDateInputValue`).
*   **Full Bounded Date-Range Loading:** Selecting `7d`, `30d`, `90d`, or a custom `From`/`To` date range loads all matching transactions in a single query (up to a `1,000`-doc safety limit) without repeated **Load More** clicks, while unfiltered **All Time** and **Envelope-only** All Time stay paginated at `50`/page.

### 5. Runtime Render Performance & Charts/Reports/Breakdown Fixes (v1.18.16 – v1.18.18)
*   **Zero Unselectorized Zustand Subscriptions:** Converted all 40 unselectorized `useBudgetStore()`, `useToastStore()`, and `useAuthStore()` calls across hooks, views, and modals to targeted selectors / `useShallow`, eliminating store-wide and toast-triggered re-render cascades.
*   **Cached `Intl` Formatters & Memoized Rows:** Hoisted `Intl.NumberFormat` and `Intl.DateTimeFormat` to module-level singletons in `formatters.ts` and `EnvelopeTransactionRow.tsx` (reused in `EnvelopeDetail.tsx`), and wrapped `EnvelopeTransactionRow` and `PiggybankListItem` in `React.memo`.
*   **Lazy-Loaded `moveable` in `CategorySettingsView`:** Dynamically imported `moveable` (`246 kB`) after mount so Category Settings opens instantaneously.
*   **Fixed Charts, Reports & Budget Breakdown (v1.18.18):**
    *   `fetchMonthData(month)` now runs a one-shot `budgetService.getTransactionsByMonth()` in parallel with `getMonthData()` using concurrency-safe functional state updates; `AnalyticsView` fetches missing months in parallel batches of 4 with a `"Loading history…"` indicator.
    *   `ExportModal` fetches missing months in the selected time frame on-demand into a local export array so multi-month CSV/PDF exports are complete.
    *   `BudgetBreakdownView` uses `parseLocalDateInput(`${currentMonth}-01`)` so `"2026-12"` renders **`December 2026`** instead of shifting back to November via UTC midnight.

### 6. Reusable Blueprint Skill Extracted
*   Created global `pwa-blueprint` skill (moved to `~/.gemini/config/skills/pwa-blueprint` alongside `extract-project-skill`) capturing this repo's MVVM architecture, Firebase/Zustand patterns, Vite PWA setup, and lessons learned.

---

## 📋 Next Session Priorities
1. **Quick UX Wins:**
   *   Wire `onNeedRefresh()` in `src/main.tsx` for a subtle *"New version available — Tap to refresh"* PWA update toast.
   *   Replace remaining native `prompt()` / `confirm()` dialogs in `src/views/EnvelopeDetail.tsx` with Zinc-styled in-app modals.
2. **High-Impact Product Features:**
   *   **Recurring Bills & Income Templates** (*"Due This Month"* / *"Mark as Paid"* one-tap flow).
   *   **CSV Bank Import + Auto-Categorization** reusing `buildMerchantEnvelopeHistory()`.
3. **Optional Phase 3 Maintenance:**
   *   Pre-aggregated `monthlySummaries` for instant multi-year Analytics without fetching raw historical transactions.
   *   Retire duplicate `src/services/MonthlyBudgetService.ts` and upgrade `firebase-functions` in `functions/`.

---
**Verification Commands:** `npm test` (6 files, 30/30 passed) · `npm run lint` (0 errors) · `npm run build` (Passed)  
**GitHub Tags:** `v1.18.5` – `v1.18.18`  
**Production URL:** https://FrankM77.github.io/personal-budget-pwa/
