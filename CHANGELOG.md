# Changelog

All notable changes to Personal Budget PWA will be documented in this file.

## [1.18.18] - 2026-12-20

### 🐛 **BUG FIXES**
- **Charts Multi-Month History (`AnalyticsView`)**: Fixed `fetchMonthData(month)` in `budgetStoreData.ts` to run a one-shot `budgetService.getTransactionsByMonth()` in parallel with `getMonthData()` for unloaded historical months (keeping real-time listeners bounded to `currentMonth` and `localStorage` flat), and added a subtle `"Loading history…"` indicator while historical months load.
- **Reports Multi-Month Export (`ExportModal`)**: Updated CSV/PDF export to fetch any missing months in the selected time frame on-demand into a local export array so `3m`/`6m`/`12m` and full-year exports include complete history.
- **Budget Breakdown Month Label (`BudgetBreakdownView`)**: Fixed `new Date(currentMonth + '-01')` UTC-midnight shift (which displayed `"November 2026"` for `"2026-12"` in US timezones) by using timezone-safe `parseLocalDateInput()`.

## [1.18.17] - 2026-12-20

### ⚡ **RUNTIME & NAVIGATION PERFORMANCE**
- **Eliminated Toast & Auth Re-Render Storms**: Converted all 18 remaining unselectorized `useToastStore()` and `useAuthStore()` calls across hooks, views, and modals to targeted selectors / `useShallow` so showing or dismissing a toast no longer re-renders mounted budget views and modals.
- **Parallelized Analytics Multi-Month Fetching**: Made `fetchMonthData` in `budgetStoreData.ts` concurrency-safe using functional state updates and updated `AnalyticsView` to load missing historical months in parallel batches of 4 (`Promise.allSettled`) instead of sequentially.
- **Lazy-Loaded `moveable` in Category Settings**: Switched `CategorySettingsView` to dynamically `import('moveable')` after mount so the view renders immediately without blocking on the `246 kB` drag chunk.

## [1.18.16] - 2026-12-20

### ⚡ **RUNTIME RENDER PERFORMANCE**
- **Targeted Zustand Store Selectors**: Replaced all 22 unselectorized `useBudgetStore()` calls across hooks, views, and modals with single-field selectors or `useShallow` (`zustand/react/shallow`), and unified `useEnvelopeList` into a single store subscription to eliminate unrelated re-render cascades.
- **Cached `Intl` Formatters**: Hoisted `Intl.NumberFormat` and `Intl.DateTimeFormat` instances to module-level singletons in `formatters.ts` and `EnvelopeTransactionRow.tsx` (and reused the shared formatter in `EnvelopeDetail.tsx`), avoiding expensive per-row formatter allocations in iOS Safari.
- **Memoized List Rows**: Wrapped `EnvelopeTransactionRow` and `PiggybankListItem` in `React.memo` so scrolling, searching, and modal toggles don't re-render unchanged rows.

## [1.18.15] - 2026-12-20

### ⚡ **SEARCH & PAGINATION IMPROVEMENTS**
- **Full Bounded Date-Range Loading**: In `TransactionHistoryView`, active date ranges (`7d`, `30d`, `90d`, and custom `From`/`To`) now load all matching transactions in a single query (up to a `1,000`-doc safety limit) without requiring repeated **Load More** clicks, while unfiltered **All Time** and **Envelope-only** All Time stay paginated at `50`/page.

## [1.18.14] - 2026-12-20

### 🐛 **BUG FIXES**
- **Date Range & 7d/30d/90d Filters in Transaction History**: Fixed `getTransactionsPaginated` querying Firestore `date` with `Timestamp` objects instead of ISO-8601 strings (matching how transactions are stored), switched preset/default dates to local timezone (`getLocalDateInputValue`), and auto-enabled **All Time** mode when a date range or preset spans outside the current month.

## [1.18.13] - 2026-12-20

### ⚡ **SEARCH & PAGINATION IMPROVEMENTS**
- **Strict 50-Item "All Time" Pagination**: Fixed `TransactionHistoryView` so **All Time** mode renders strictly the 50-item cursor-paginated pages (no bleed-in from in-memory piggybank history) and discards the local archive buffer when switching back to a single month or leaving the view.
- **Server-Side Structured Filters**: Extended `budgetService.getTransactionsPaginated()` to push `envelopeId` and `startDate`/`endDate` filters directly to Firestore (reusing the existing `(envelopeId ASC, date DESC)` composite index) and reset the cursor on filter changes.
- **Opt-In "Search All History"**: Free-text search filters loaded pages immediately without auto-fetching on keystroke, displaying an inline **"Search all history"** action that loads remaining history into component-local memory only (never `localStorage`).

## [1.18.12] - 2026-12-20

### ⚡ **PERFORMANCE & SCALING (PHASES 1 & 2)**
- **Flat `O(1)` Cold-Start Reads Across Years of History**: Eliminated the `budgetStoreData.init()` piggybank month-by-month backfill loop and `missingDataMonths` cascade, and deduplicated cold-start reads against `envelopeStoreRealtime` `onSnapshot` listeners (36-month cold start drops from ~3,784+ reads to 142 flat reads).
- **Trimmed `localStorage` Persistence**: Removed `transactions` and multi-month `incomeSources`/`allocations` from Zustand `persist` `partialize` (keeping `budget-storage` ~11.6 KB flat while relying on Firestore `persistentLocalCache`/IndexedDB for offline transactions).
- **Bounded Real-Time Listeners**: Capped active `transactionMonths` Firestore listeners to at most 2 months (LRU eviction on month switch) and removed dead full-collection `TransactionService.subscribeToTransactions()`.
- **`O(T)` Indexed Lookups**: Added `WeakMap`-cached `getTransactionIndex()` (`src/utils/transactionIndex.ts`) replacing per-row/per-month `transactions.filter(...)` scans across `EnvelopeListView`, `budgetStoreTransactions`, `useAnalyticsData`, and `SettingsView`.
- **Piggybank Checkpoint & Self-Heal**: Cold starts use the maintained `envelope.currentBalance` checkpoint without historical reads; added a manual **Recalculate Balance** button in `EnvelopeDetail` and `fallbackOldTx`/`fallbackTx` support for paginated edits/deletes.
- **Paginated "All Time" History & Index**: Added cursor-paginated `getTransactionsPaginated` (`limit(50)` + **Load More**) in `TransactionHistoryView` (kept out of `localStorage`) and added `(envelopeId ASC, month ASC, date DESC)` to `firestore.indexes.json`.
- **Verification Note**: 1-month vs. 36-month cold-start read parity (142 flat reads), `localStorage` size (~11.6 KB flat), and bounded listener cleanup (`<= 2` active, `0` after sign-out) were verified via `src/stores/__tests__/scalingBehavior.test.ts` (live Firestore Java Emulator was blocked locally by a missing JDK).

## [1.18.11] - 2026-12-19

### 🎙️ **SIRI PARSING IMPROVEMENTS**
- **Prevent Payment-Method Collisions with Merchant History**: Updated the `parseTransaction` Gemini prompt to prioritize explicit category/purpose hints (e.g., `"health products"` → **Health Maintenance**) and never match merchant history against payment-method clauses (`"using apple"`, `"using Chase Amazon"`). Updated `SiriService` and `smartTransactionParser` fallback matching to exclude payment-method clauses as well, with a regression unit test.

## [1.18.10] - 2026-12-19

### 🐛 **BUG FIXES**
- **Prevent Stale IndexedDB Cache from Deleting Fresh Siri Queries**: Ignored `snapshot.metadata.fromCache` in `SiriQueryHandler` and removed the `getDoc` cache fallback so a stale cached `siriQueries/{token}` doc on cold start can never trigger `deleteDoc()` and wipe out a newly written server query. Also cleaned up the Firestore doc when tapping **Cancel** in `AddTransactionView`.
- **AI Parsing Model Upgrade**: Upgraded `parseTransaction` in `functions/src/index.ts` to `gemini-3.5-flash-lite` on Vertex AI's `global` endpoint (`aiplatform.googleapis.com`) after `gemini-2.0-flash-001` and `gemini-2.5-flash` retirement.

## [1.18.9] - 2026-12-19

### 🐛 **BUG FIXES**
- **Siri Cold-Start Retries, Multi-Device Safety & Diagnostics**: Added cold-start safety retries (`+1.2 s`, `+3.0 s`) and automatic `onSnapshot` reconnect on transient cold-start errors in `SiriQueryHandler`, deferred Firestore `siriQueries/{token}` deletion until Save so an open desktop tab cannot steal/delete a query before mobile boots, and added a collapsible **Siri Diagnostics** log in Settings → Siri Integration.

## [1.18.8] - 2026-12-19

### 🐛 **BUG FIXES**
- **Event-Free Siri Cold-Start Hydration**: Replaced `open-add-transaction-modal` / `siri-query-ready` window events and `sessionStorage` handoffs with a dedicated `localStorage`-backed Zustand store (`useSiriStore`). `SiriQueryHandler` now uses `getDocFromServer` (bypassing empty local cache on cold start) plus visibility/focus re-checks, `App.tsx` opens `AddTransactionView` reactively when `isInitialized && isAuthenticated && pendingSiriIntent` is truthy and passes `pendingSiriIntent` directly as a prop, and `AddTransactionView` hydrates directly on mount/update before clearing the intent and deleting the Firestore doc.

## [1.18.7] - 2026-12-19

### 🐛 **BUG FIXES**
- **Siri Cold-Start Race Condition**: Fixed mobile cold-start Siri launches failing to open or pre-fill the lazy-loaded `AddTransactionView`. Incoming `?query=` URL params, `localStorage` handoffs, and Firestore `siriQueries` intents are now captured into `sessionStorage` immediately on boot, wait for auth and store hydration before opening `AddTransactionView` inside `<Suspense>`, and are only cleared (including deleting the Firestore doc and stripping `?query=`) after the form has hydrated.

## [1.18.6] - 2026-12-19

### ⚡ **PERFORMANCE — ASSET OPTIMIZATION**
- **Compressed PWA Icon**: Reduced `public/icon-512.png` from `420.0 KB` to `58.7 KB` (`-86%`), shrinking total Service Worker precache size from `2,445 KiB` to `2,084 KiB`.

## [1.18.5] - 2026-12-19

### ⚡ **PERFORMANCE — INITIAL LOAD OPTIMIZATION**
- **53% Smaller Main Bundle (`709 kB → 333 kB`, gzip `208 kB → 100 kB`)**: Dynamically imported `moveable` (`247 kB`) after first paint and lazy-loaded `EnvelopeDetail`, `AddTransactionView`, `LoginView`, `ResetPasswordView`, `EmailVerificationView`, `GuidedTutorialOverlay`, `NewUserOnboarding`, `IncomeSourceModal`, `MoveToCategoryModal`, and `CopyPreviousMonthPrompt`.
- **Zero Oversized Chunks**: Eliminated Vite's `>500 kB` chunk-size warning completely.
- **Faster Splash Dismiss**: Removed the artificial `150 ms` delay after Firebase Auth initializes in `App.tsx`.

## [1.18.4] - 2026-12-02

### 🎙️ **SIRI PARSING IMPROVEMENTS**
- **Cleaner Notes**: Updated `parseTransaction` (Gemini prompt), `SiriService`, and `smartTransactionParser` so `Note` stays blank unless the user explicitly states a specific item or reason (no longer echoing the raw spoken phrase).
- **Smarter Envelope Matching**: Added `buildMerchantEnvelopeHistory` and `matchEnvelopeFromHistory` (longest/most-specific match first) to pass the user's top 50 past `merchant → envelope` mappings to Gemini and the offline fallback parser, with disambiguation rules (e.g. `"Sam's Club"` → **Groceries** vs. `"Sam's Club Gas"` → **Gas**).

## [1.18.3] - 2026-12-02

### 🐛 **BUG FIXES**
- **Auto-Deduplicate Automatic Allocation Transactions**: Consolidated allocation transaction syncing in `budgetStoreAllocations` so saving any envelope/piggybank allocation automatically detects and removes duplicate hidden `'Budgeted'` / `'Piggybank Contribution'` transactions in the same month.

## [1.18.2] - 2026-12-02

### 🐛 **BUG FIXES**
- **Piggybank Contribution Budget Sync**: Fixed editing a piggybank's monthly contribution or pause toggle in `EnvelopeDetail` so it immediately updates `allocations[currentMonth]` and recalculates **Available to Budget** on the main screen.

## [1.18.1] - 2026-12-02

### 🐛 **BUG FIXES**
- **Piggybank `startMonth` Enforcement**: Fixed converted piggybanks including legacy transactions without a stored `month` field, filtered `EnvelopeDetail` transaction history by `startMonth`, and preserved `startMonth` when editing monthly contributions.
- **Edit Balance Start Month**: Added a **Balance Start Month** control (with quick **"Use {currentMonth}"** and **"All History"** toggles) to the Edit Piggybank modal.

## [1.18.0] - 2026-12-02

### 🐷 **NEW FEATURE: CONVERT ENVELOPE TO PIGGYBANK**
- **In-Place Envelope Conversion**: Added a **"Convert to Piggybank"** action inside `EnvelopeDetail` for any regular envelope.
- **Starting Balance Choice**: Users can start fresh from the current month's balance (via `piggybankConfig.startMonth`) or roll up all historical transactions into the piggybank balance.
- **Zero Double-Counting**: Converts any existing `'Budgeted'` transaction in the current month to `'Piggybank Contribution'` in place and keeps Available to Budget accurate.

## [1.17.21] - 2026-12-02

### 🐛 **BUG FIXES**
- **Dec 1 "Budget Mismatch" Fix**: Fixed UTC-midnight date parsing in `TransactionModal` and `dateUtils` so selecting the 1st of any month no longer shifts backward to the previous month in negative UTC timezones.
- **Transaction Modal Hang & Duplicate Saves**: Made `createTransaction` optimistic so offline/flaky connections close the modal immediately, and added synchronous submit guards + Save button disabling in `TransactionModal` and `AddTransactionView` to prevent duplicate transactions on repeated taps.
- **Sync, Piggybank & Allocation Fixes**: Fixed cross-device envelope sync, stuck monthly budget listener on month revisits, piggybank deletion resurrection, cross-envelope piggybank balance updates, duplicate allocation transaction writes, ignored `month` parameters, and full logout state cleanup.

### 🔒 **SECURITY & INFRASTRUCTURE**
- **Cloud Functions & Rules**: Removed unauthenticated `investigateUsers` / `safeCleanupUsers` endpoints, made rate limiting transactional, hardened `siriStoreQuery` / `parseTransaction`, and tightened `firestore.rules` for `siriQueries` and `rateLimits`.
- **Bundle & Quality**: Split vendor chunks (`manualChunks`) reducing the main bundle from 1,334 kB to 702 kB, fixed PWA base/icon paths, removed dead code & unused dependencies, achieved 0 ESLint errors, and added Vitest unit tests + GitHub Actions CI.

## [1.17.20] - 2026-04-03

### 🎙️ **SIRI STABILIZATION & CLEANUP**
- **Streamlined Siri Integration**: Finalized the Siri command handler with a clean, efficient architecture.
- **Removed Debug Logs**: Stripped all temporary "🎙️ Siri Debug" logging from the production build.
- **Improved Recovery**: Added a robust initial check on mount to ensure cold-start queries are captured immediately.

## [1.17.19] - 2026-04-03

### 🛡️ **STABILIZATION RELEASE**
- **Reverted Experimental Siri Logic**: Reverted to the stable Siri architecture from v1.17.12 to resolve regressions in cold-start behavior and polling loops.
- **Preserved Core Successes**: Maintained all major session wins, including the **Hard Delete + UI Undo** data optimization and the **integrated Toast notification system**.
- **Working State**: Siri commands are stable for "Warm Starts" (when app is open), while cold-start behavior is queued for future architectural planning.

## [1.17.12] - 2026-04-03

### 💄 **UX POLISH**
- **Removed Browser Native Alerts**: Replaced all remaining `alert()` pop-ups with the app's integrated Zinc-styled Toast notification system.
- **Consistent Feedback**: Standardized error reporting and validation messaging across `AddTransactionView`, `PiggybankModal`, `TransactionModal`, `CardStack`, and `TransactionHistoryView`.
- **Improved "Native" Feel**: Eliminated browser-level interruptions to preserve the immersive PWA experience.

## [1.17.11] - 2026-04-03

### 🐛 **BUG FIXES**
- **Improved Siri Reliability**: Fixed a race condition where Siri commands would fail to auto-populate the transaction modal on cold starts.
- **Wait for Data Logic**: The app now ensures all envelope data is fully loaded from Firebase before attempting to parse voice commands.
- **Processing Lock**: Prevented duplicate parsing of the same Siri query during UI re-renders.

## [1.17.10] - 2026-04-03

### 🚀 **DATA OPTIMIZATION**
- **Migrated to Hard Delete + UI Undo model**: Replaced complex soft-deletion logic with permanent hard deletions combined with a copy-and-reinsert "Undo" pattern.
- **Improved Performance**: Eliminated the `purgeExpiredSoftDeletes` background task, significantly reducing Firestore reads and startup latency.
- **Simplified Database Architecture**: Removed `deletedAt` fields and associated filters, resulting in cleaner queries and 100% reliability against missing index errors.
- **UI Cleanup**: Removed the "Recently Deleted" section from Settings as part of the architectural simplification.

## [1.17.9] - 2026-04-03

### 🐛 **BUG FIXES**
- **Development setup improvements**: Updated session notes and development environment configuration
- **Version maintenance**: Routine version bump for deployment pipeline

## [1.17.8] - 2026-04-03

### 🐛 **BUG FIXES**
- **Fixed piggybank balance single source of truth**: Ensured consistent balance calculations across all views
- **Root cause**: Multiple balance calculation methods were causing discrepancies
- **Solution**: Standardized on currentBalance field as the single source of truth
- **Impact**: Piggybank balances now show consistently in list and detail views

## [1.17.7] - 2026-04-03

### 🐛 **BUG FIXES**
- **Fixed piggybank balance mismatch between list and detail views**: Balances now match across all views
- **Root cause**: Different calculation methods in different components
- **Solution**: Unified balance calculation approach
- **Impact**: Consistent piggybank balance display throughout the app

## [1.17.6] - 2026-04-03

### 🐛 **BUG FIXES**
- **Fixed piggybank balance displaying incorrectly in historical month views**: Historical views now show correct balances
- **Root cause**: Historical balance calculation wasn't accounting for piggybank cumulative nature
- **Solution**: Updated historical balance calculation for piggybanks
- **Impact**: Accurate balance display when viewing past months

## [1.17.5] - 2026-04-02

### 🐛 **BUG FIXES** 
- **Fixed envelope balance loading regression**: Envelope balances now show correctly on initial load, navigation, and month switching
- **Root cause**: Lazy loading strategy for transactions wasn't fetching "Budgeted" transactions needed for balance calculations
- **Three-part fix**:
  1. **Initial load**: Explicitly fetch current month transactions during app initialization
  2. **View navigation**: Check for missing transactions when returning to envelope list and fetch if needed  
  3. **Month switching**: Fetch transactions when changing months in `setMonth` function
- **Impact**: No more $0 balances, no need to click "All Time" or refresh page
- **Addresses**: Regression where envelope balances showed 0 until manual intervention

## [1.17.4] - 2026-04-01

### 🐛 **BUG FIXES**
- **Fixed envelope deletion issue**: Envelopes deleted from a specific month (e.g., April 2026) now stay deleted after app restart
- **Root cause**: Real-time Firebase subscriptions were not properly filtering out soft-deleted transactions
- **Solution**: Added explicit `where('deletedAt', '==', null)` filters to all Firestore queries in TransactionService
- **Impact**: Month-specific envelope deletion now works correctly without envelopes reappearing on app restart

## [1.11.0] - 2026-02-15

### ✨ **NEW FEATURES**
- **CSV Export with Time Frame Selection**: Added modal interface for exporting transactions with flexible date ranges
  - Time frame presets: 1 month, 3 months, 6 months, 12 months, or by year (2024-2026)
  - Dynamic filenames with date range (e.g., `budgetTransactions_Dec2025-Feb2026.csv`)
  - Preview of selected months before exporting
  - Maintains split transaction grouping in exports
- **Updated Export Filenames**: Changed from `HouseBudget_*` to `budget*` for cleaner naming

### 🔄 **CHANGES**
- Replaced direct CSV export button with modal interface for better user experience
- Export now filters by transaction's month field for accurate date range filtering

## [1.10.4] - 2026-02-13

### 🔄 **CHANGES**
- Updated export filenames to use lowercase 'budget' prefix
  - CSV: `budgetTransactions_YYYY-MM-DD.csv`
  - JSON: `budgetBackup_YYYY-MM-DD.json`

## [1.10.3] - 2026-02-12

### 🐛 **BUG FIXES**
- Fixed Move to Category modal failing to update envelope category - envelope now properly moves to selected category and modal closes correctly

## [1.10.2] - 2026-02-12

### 🐛 **BUG FIXES**
- Fixed dock covering bottom of Move to Category modal - added proper bottom padding to clear the navigation dock on mobile devices

## [1.10.1] - 2026-02-12

### 🐛 **BUG FIXES**
- Fixed mobile scrolling issue in Move to Category modal - background page no longer scrolls when scrolling the category list on mobile devices

## [1.10.0] - 2026-02-12

### ✨ **NEW FEATURES**
- **Move Envelope Between Categories**: Added folder icon (📂) on envelope and piggybank items to move them between categories via a bottom sheet modal
- **Enhanced Category Management**: 
  - Delete category now always creates a fresh "Uncategorized" category for orphaned envelopes (not reuse renamed default)
  - Simplified delete confirmation message
- **Analytics Improvements**: All categories now appear in analytics charts, even those with $0 spending in the selected period

### 🐛 **BUG FIXES**
- Fixed analytics showing only categories with spending (now shows all 8 categories)
- Fixed delete category behavior when default category had been renamed
- Improved category reassignment logic for orphaned envelopes

### 📊 **UI/UX**
- Added move-to-category folder icon on both envelope and piggybank list items
- Bottom sheet modal for category selection with current category highlighted
- Analytics donut and stacked bar charts now include all categories

## [1.9.4] - 2026-02-10

### 🏗️ **ARCHITECTURE**
- **BudgetStore Refactoring**: Split the massive 1,920-line `budgetStore.ts` into 7 focused slice files:
  - `budgetStoreTypes.ts` - shared types and interfaces
  - `budgetStoreTransactions.ts` - transaction CRUD and fetch actions
  - `budgetStoreEnvelopes.ts` - envelope CRUD and piggybank management
  - `budgetStoreAllocations.ts` - allocation/income CRUD and copyPreviousMonth
  - `budgetStoreCategories.ts` - category CRUD and reorder
  - `budgetStoreOnboarding.ts` - onboarding logic
  - `budgetStoreSettings.ts` - app settings and online status
  - `budgetStoreData.ts` - init, fetchData, resetData, importData
- Main `budgetStore.ts` is now a ~75-line composition file
- Zero breaking changes - all 21 consumer files continue to import unchanged

### 🔒 **SECURITY**
- **Cloud Function Rate Limiting**: Added 30 calls/minute per user rate limiting to prevent Vertex AI cost abuse
- **Input Validation**: Added 500 character limit to Cloud Function inputs to prevent oversized requests

### 🧹 **CODE CLEANUP**
- **Dead Code Removal**: Removed 11 unused debug files and components
- **Console Logging**: Replaced 269 `console.log` statements with environment-aware logger
- **Duplicate Types**: Consolidated duplicate type definitions into canonical source
- **Dependencies**: Removed unused `decimal.js` dependency, reducing bundle size by 33KB

### ⚡ **PERFORMANCE**
- **Lazy Loading**: Only fetch current month transactions on initial load, with lazy loading for historical data
- **Auth Pattern**: Eliminated repeated dynamic imports and auth checking patterns
- **Bundle Size**: Optimized imports and removed dead code

## [1.9.3] - 2026-02-10

### ✨ **IMPROVEMENTS**
- **Transaction Editing**: Envelope selector now displays envelopes in the same order as the main budget view (sorted by orderIndex, then by name, and filtered to show only active envelopes).

## [1.9.2] - 2026-02-10

### 🐛 **BUG FIXES**
- **Transaction Modal**: Fixed scrolling issue where the background page would scroll instead of the modal content when the envelope selector expanded beyond the viewport height.

## [1.9.1] - 2026-02-10

### ✨ **IMPROVEMENTS**
- **Transaction Editing**: Replaced simple envelope dropdown with SplitTransactionHelper component for consistency with AddTransactionView. The envelope selector now appears in the same position (after date) and uses the same UI component across the app.

## [1.9.0] - 2026-02-10

### ✨ **NEW FEATURES**
- **Transaction Editing**: Added ability to change the envelope when editing a transaction. Users can now easily move transactions between envelopes if they accidentally categorize them incorrectly.

## [1.8.9] - 2026-02-10

### ✨ **NEW FEATURES**
- **Siri Integration**: Added comprehensive user documentation for Siri setup with step-by-step instructions, troubleshooting, and advanced tips.

## [1.8.8] - 2026-02-10

### ✨ **NEW FEATURES**
- **Siri Integration**: Added a "Regenerate Token" button in Settings to allow users to reset their Siri token if needed.

## [1.8.7] - 2026-02-10

### 🐛 **BUG FIXES**
- **Siri Shortcuts**: Fixed foreground interaction where Siri Shortcuts failed to pre-fill data when the app was already open and in view.
  - Added cache-busting query param to navigation (`/add-transaction?siri=${timestamp}`) to force route re-evaluation
  - Added custom DOM event (`siri-query-ready`) to notify AddTransactionView to re-read sessionStorage in real-time
  - Extracted sessionStorage reading logic into reusable helper function

## [1.8.6] - 2026-02-10

### 🐛 **BUG FIXES**
- **Siri Shortcuts**: Fixed issue where Siri Shortcuts deep links failed if the app was already open and in the foreground.
  - Updated `useSiriQuery` to react to URL parameter changes while mounted.
  - Updated `SiriQueryHandler` to use real-time Firestore listeners instead of polling, ensuring immediate detection of new queries even when the app is focused.

## [1.8.5] - 2026-02-10

### 🐛 **BUG FIXES**
- **Analytics Charts: Bar Highlight**: Removed the grey highlight behind bars by disabling the Recharts tooltip cursor in Spending Breakdown and Monthly Income
- **Analytics Charts: Focus Outline**: Removed the white focus outline rectangle that appeared when tapping chart areas

### 🧹 **MAINTENANCE**
- Removed accumulated Recharts CSS override rules from `src/index.css` and replaced with a minimal focus-outline fix

## [1.8.4] - 2026-02-10

### 🐛 **BUG FIXES**
- **Transaction Undo Functionality**: Fixed issue where deleted transactions didn't immediately reappear after tapping "Undo" in toast messages
- **UI State Synchronization**: Restored transactions now immediately update the UI without requiring navigation away and back
- **State Management**: Improved `restoreTransaction` to properly add deleted transactions back to the state array

### 🔧 **TECHNICAL IMPROVEMENTS**
- **Budget Store Enhancement**: Rewrote `restoreTransaction` to handle both existing and deleted transaction scenarios
- **Immediate Feedback**: Users now see instant visual confirmation that undo actions worked correctly
- **Consistent Experience**: Fix applies to all transaction views (Transaction History, Envelope Detail, etc.)

---

## [1.8.3] - 2026-02-10

### 🐛 **BUG FIXES**
- **Donut Chart Tooltip Z-Index**: Fixed tooltips appearing behind center label by adding proper z-index hierarchy
- **Blue Selection Box Removal**: Eliminated blue rectangular selection boxes when tapping donut chart segments
- **Mobile Status Bar Overlap**: Fixed Analytics header being hidden behind phone's system status bar
- **Tab Selector Layout**: Changed from horizontal scrolling to two-row wrap layout for better mobile fit

### 📱 **MOBILE IMPROVEMENTS**
- **Safe Area Support**: Added CSS utilities for proper mobile PWA safe area handling
- **Touch Interaction**: Improved touch feedback and removed unwanted visual artifacts
- **Responsive Layout**: Tab selector now wraps to two rows on smaller screens
- **Chart Interaction**: Clean tooltips without selection boxes on mobile devices

### 🎨 **UI/UX ENHANCEMENTS**
- **Clean Chart Experience**: Removed all visual selection artifacts from donut charts
- **Proper Layering**: Ensured tooltips and overlays display in correct visual hierarchy
- **Mobile-First**: Optimized Analytics view for mobile phone usage
- **Consistent Styling**: Maintained design consistency across all interaction states

---

## [1.8.2] - 2026-02-10

### 🆕 **NEW FEATURES**
- **Analytics Dashboard** - Complete analytics section with 4 interactive tabs:
  - **Spending Totals**: Donut chart showing total spent by category with percentage breakdown
  - **Spending Breakdown**: Stacked bar chart by month and category with average spending line
  - **Monthly Income**: Stacked bar chart showing income sources over time with average reference
  - **Savings Analysis**: 100% stacked bar chart showing savings vs spending percentage over time
- **Time Frame Selection**: Flexible time periods (1, 3, 6, 9, 12 months) or specific years (2024-2026)
- **Interactive Charts**: Tooltips, legends, and responsive design using Recharts library
- **Color-Coded Categories**: Consistent color mapping across all analytics views
- **Data Pre-fetching**: Automatically fetches monthly data for selected time frames

### 📊 **Analytics Features**
- **Donut Charts**: Center labels showing totals with category legends
- **Stacked Bar Charts**: Monthly comparisons with reference lines for averages
- **100% Stacked Charts**: Savings rate visualization with "pay yourself first" design
- **Empty States**: Helpful messages when no data is available for selected time period
- **Mobile Optimized**: Responsive design that works perfectly on phones and tablets

### 🛠 **Technical Implementation**
- **New Hook**: `useAnalyticsData` - Centralized data processing for all analytics
- **New View**: `AnalyticsView` - Main analytics component with segmented controls
- **Chart Library**: Integrated Recharts v3.6.0 for data visualization
- **Routing**: Added `/analytics` route accessible via bottom navigation
- **Performance**: Efficient data aggregation and memoization

### 📱 **User Experience**
- **Segmented Control**: Easy switching between analytics tabs
- **Time Frame Picker**: Horizontal scrollable selector for time periods
- **Consistent Styling**: Matches existing app design patterns
- **Dark Mode Support**: Full compatibility with app's dark theme
- **Loading States**: Smooth transitions while data loads

### 📚 **Documentation Updates**
- Updated README.md with Analytics Dashboard feature
- Updated Personal-Budget-PWA-Vision.md with completed analytics section
- Updated implementation priority to reflect v1.8.2 completion
- Added changelog for version tracking

---

## [1.8.1] - Previous Version

### Previous Features
- Zero-based budgeting with envelope allocation
- Monthly budget cycles with income sources
- Piggybanks (savings goals) with auto-contributions
- Split transactions across multiple envelopes
- Siri Shortcuts integration with AI parsing
- Payment method drag-and-drop reordering
- Offline-first PWA functionality
- Firebase sync and authentication

---

For full project documentation, see:
- [Personal Budget PWA Vision](mdFiles/personalBudgetPwaVision.md)
- [README.md](README.md)
