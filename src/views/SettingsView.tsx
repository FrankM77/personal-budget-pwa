import React, { useMemo, useRef, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, Upload, Trash2, CheckCircle, ChevronRight, AlertTriangle, RefreshCw, LogOut, Sparkles } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../stores/budgetStore';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { useSiriStore } from '../stores/siriStore';
import { getTransactionIndex } from '../utils/transactionIndex';
import StartFreshConfirmModal from '../components/modals/StartFreshConfirmModal';
import LogViewer from '../components/ui/LogViewer';
import logger from '../utils/enhancedLogger';

export const SettingsView: React.FC = () => {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { 
    envelopes, 
    transactions, 
    categories,
    resetData, 
    importData, 
    getEnvelopeBalance, 
    appSettings, 
    updateAppSettings, 
    initializeAppSettings, 
    incomeSources, 
    allocations, 
    currentMonth,
    clearMonthData,
    handleUserLogout,
    resetOnboarding,
    resetGuidedTutorial
  } = useBudgetStore(
    useShallow((s) => ({
      envelopes: s.envelopes,
      transactions: s.transactions,
      categories: s.categories,
      resetData: s.resetData,
      importData: s.importData,
      getEnvelopeBalance: s.getEnvelopeBalance,
      appSettings: s.appSettings,
      updateAppSettings: s.updateAppSettings,
      initializeAppSettings: s.initializeAppSettings,
      incomeSources: s.incomeSources,
      allocations: s.allocations,
      currentMonth: s.currentMonth,
      clearMonthData: s.clearMonthData,
      handleUserLogout: s.handleUserLogout,
      resetOnboarding: s.resetOnboarding,
      resetGuidedTutorial: s.resetGuidedTutorial,
    }))
  );

  const { deleteAccount, currentUser, logout } = useAuthStore(
    useShallow((s) => ({
      deleteAccount: s.deleteAccount,
      currentUser: s.currentUser,
      logout: s.logout,
    }))
  );
  const siriDebugLog = useSiriStore((s) => s.debugLog);

  const currentMonthTxStats = useMemo(() => {
    const monthTxs = getTransactionIndex(transactions).byMonth.get(currentMonth) ?? [];
    let totalAmount = 0;
    for (let i = 0; i < monthTxs.length; i++) {
      totalAmount += monthTxs[i].amount || 0;
    }
    return { count: monthTxs.length, totalAmount };
  }, [transactions, currentMonth]);
  const showToast = useToastStore((s) => s.showToast);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [lastBackupDate, setLastBackupDate] = useState<string>(() => {
    return localStorage.getItem('lastBackupDate') || 'Never';
  });
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
    const [operationResult, setOperationResult] = useState<{ success: boolean; message: string; onRetry?: () => void } | null>(null);
    const [startFreshModalVisible, setStartFreshModalVisible] = useState(false);
  const [showLogViewer, setShowLogViewer] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreStatus, setRestoreStatus] = useState('');
  const [restoreProgress, setRestoreProgress] = useState(0);
  const [pendingRestore, setPendingRestore] = useState<{ parsed: any; envelopeCount: number; txCount: number; monthCount: number } | null>(null);
  const [versionPressTimer, setVersionPressTimer] = useState<number | null>(null);

  // Version press handlers for accessing logs
  const handleVersionMouseDown = () => {
    const timer = window.setTimeout(() => {
      setShowLogViewer(true);
      logger.info('Settings', 'Log viewer opened via long press');
    }, 500); // 500ms for long press
    setVersionPressTimer(timer);
  };

  const handleVersionMouseUp = () => {
    if (versionPressTimer) {
      clearTimeout(versionPressTimer);
      setVersionPressTimer(null);
    }
  };

  const handleVersionTouchStart = (e: React.TouchEvent) => {
    e.preventDefault(); // Prevent mouse events on mobile
    const timer = window.setTimeout(() => {
      setShowLogViewer(true);
      logger.info('Settings', 'Log viewer opened via long press (mobile)');
    }, 500); // 500ms for long press
    setVersionPressTimer(timer);
  };

  const handleVersionTouchEnd = (e: React.TouchEvent) => {
    e.preventDefault(); // Prevent mouse events on mobile
    if (versionPressTimer) {
      clearTimeout(versionPressTimer);
      setVersionPressTimer(null);
    }
  };

  const handleVersionDoubleClick = () => {
    setShowLogViewer(true);
    logger.info('Settings', 'Log viewer opened via double click');
  };

  // Dummy usage to satisfy TypeScript linter (operationResult IS used in JSX)

  const APPLE_EPOCH_OFFSET = 978307200;

  // Use appSettings theme, fallback to system
  const currentTheme = appSettings?.theme ?? 'system';
  const currentFontSize = appSettings?.fontSize ?? 'medium';

  // Initialize app settings if they don't exist
  useEffect(() => {
    if (!appSettings) {
      initializeAppSettings().catch((error: unknown) => {
        logger.error('Settings', 'Failed to initialize app settings', { error });
      });
    }
  }, [initializeAppSettings, appSettings]);

  const showStatus = (type: 'success' | 'error', text: string) => {
    setStatusMessage({ type, text });
    setTimeout(() => setStatusMessage(null), 3500);
  };

  const dataSummary = useMemo(() => {
    const envelopeCount = envelopes.length;
    const transactionCount = transactions.length;
    const currentAllocations = currentMonth ? allocations[currentMonth] || [] : [];

    const incomeSourceCount = Object.values(incomeSources).reduce((sum, sources) => sum + sources.length, 0);
    const allocationCount = currentAllocations.length;
    const totalBalance = envelopes.reduce((sum, env) => {
      const balance = env.isPiggybank
        ? getEnvelopeBalance(env.id!)
        : getEnvelopeBalance(env.id!, currentMonth);
      return sum + (typeof balance === 'number' ? balance : 0);
    }, 0);

    // New store doesn't have lastUpdated, so use latest transaction date
    const latestEnvelope = 0;

    const latestTransaction = transactions.reduce((max, tx) => {
      let ts = 0;
      if (typeof tx.date === 'string') {
        const parsed = Date.parse(tx.date);
        ts = Number.isNaN(parsed) ? 0 : parsed;
      } else if (typeof tx.date === 'number') {
        ts = tx.date < 2000000000 ? (tx.date + APPLE_EPOCH_OFFSET) * 1000 : tx.date;
      }
      return Math.max(max, ts);
    }, 0);

    const lastUpdated = 
      latestEnvelope || latestTransaction
        ? new Date(Math.max(latestEnvelope, latestTransaction)).toLocaleDateString('en-US', {
            month: 'long',
            day: 'numeric',
            year: 'numeric',
          })
        : 'Never';

    return {
      envelopeCount,
      transactionCount,
      incomeSourceCount,
      allocationCount,
      totalBalance,
      lastUpdated,
    };
  }, [envelopes, transactions, incomeSources, allocations, currentMonth]);

  const handleBackup = () => {
    try {
      logger.info('Settings', 'Creating backup...');
      const backupData = {
        appVersion: __APP_VERSION__,
        backupDate: Date.now(),
        appSettings: appSettings || {
          theme: 'system',
        },
        envelopes: envelopes.map(env => ({
          ...env,
          currentBalance: (() => {
            const balance = env.isPiggybank
              ? getEnvelopeBalance(env.id!)
              : getEnvelopeBalance(env.id!, currentMonth);
            return typeof balance === 'number' ? balance : 0;
          })(), // Use computed balance for backup compatibility
          lastUpdated: new Date().toISOString()
        })),
        transactions,
        categories,
        allocations,
        incomeSources,
      };

      const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `budgetBackup_${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      // Update last backup date
      const now = new Date().toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
      localStorage.setItem('lastBackupDate', now);
      setLastBackupDate(now);

      setOperationResult({ success: true, message: 'Backup downloaded successfully.' });
    } catch (error) {
      logger.error('Settings', 'Backup creation failed', { error });
      setOperationResult({
        success: false,
        message: 'Failed to create backup file.',
        onRetry: handleBackup
      });
    }
  };

  
  const handleRestoreClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const parsed = JSON.parse(e.target?.result as string);
        const envelopeCount = parsed.envelopes?.length ?? 0;
        const txCount = parsed.transactions?.length ?? 0;
        const monthCount = new Set([
          ...Object.keys(parsed.allocations || {}),
          ...Object.keys(parsed.incomeSources || {})
        ]).size;

        // Show confirmation before proceeding
        setPendingRestore({ parsed, envelopeCount, txCount, monthCount });
      } catch (error) {
        logger.error('Settings', 'Import failed', { error });
        showStatus('error', 'Invalid backup file. Please verify the JSON.');
      }
    };

    reader.readAsText(file);
    event.target.value = '';
  };

  const executeRestore = async () => {
    if (!pendingRestore) return;
    const { parsed, envelopeCount, txCount, monthCount } = pendingRestore;
    setPendingRestore(null);

    try {
      setIsRestoring(true);
      setRestoreProgress(0);
      setRestoreStatus('Reading backup file...');

      setRestoreProgress(20);
      setRestoreStatus('Clearing existing data...');
      await new Promise(r => setTimeout(r, 100));

      setRestoreProgress(40);
      setRestoreStatus(`Restoring ${envelopeCount} envelopes, ${txCount} transactions, ${monthCount} months...`);

      const result = await importData(parsed);

      if (!result.success) {
        setIsRestoring(false);
        showStatus('error', result.message);
        return;
      }

      setRestoreProgress(80);
      setRestoreStatus('Applying settings...');
      if (parsed.appSettings?.theme) {
        try {
          await updateAppSettings({ theme: parsed.appSettings.theme });
        } catch (error) {
          logger.error('Settings', 'Failed to update imported settings', { error });
        }
      }

      setRestoreProgress(100);
      setRestoreStatus('Done!');
      await new Promise(r => setTimeout(r, 400));

      setIsRestoring(false);
      showStatus(
        'success',
        `Restored ${envelopeCount} envelopes, ${txCount} transactions across ${monthCount} months.`
      );
    } catch (error) {
      setIsRestoring(false);
      logger.error('Settings', 'Import failed', { error });
      showStatus('error', 'Restore failed. Please try again.');
    }
  };

  const handleReset = async () => {
    if (
      window.confirm(
        'Are you sure? This will permanently delete all envelopes, transactions, budget allocations, income sources, and settings from the cloud. This action cannot be undone.'
      )
    ) {
      try {
        await resetData();
        showToast('All data has been permanently deleted.', 'success');
      } catch (error) {
        logger.error('Settings', 'Reset failed', { error });
        showToast('Failed to delete all data. Some data may remain.', 'error');
      }
    }
  };

  const handleDeleteAccount = async () => {
    if (!deletePassword.trim()) {
      showStatus('error', 'Please enter your password to confirm account deletion.');
      return;
    }

    setIsDeletingAccount(true);
    try {
      // First, reset all data
      await resetData();

      // Then delete the account
      const success = await deleteAccount(deletePassword);
      if (success) {
        showStatus('success', 'Your account has been permanently deleted.');
        // Navigate to login - this will happen automatically due to auth state change
      } else {
        showStatus('error', 'Failed to delete account. Please try again.');
      }
    } catch (error) {
      logger.error('Settings', 'Account deletion failed', { error });
      showStatus('error', 'Failed to delete account. Please try again.');
    } finally {
      setIsDeletingAccount(false);
      setShowDeleteDialog(false);
      setDeletePassword('');
    }
  };

  
  const handleStartFresh = () => {
    setStartFreshModalVisible(true);
  };

  const handleStartFreshConfirm = async () => {
    setStartFreshModalVisible(false);
    await clearMonthData(currentMonth);
    showStatus('success', 'Month data has been reset.');
  };

  const handleLogout = async () => {
    if (
      window.confirm(
        `Are you sure you want to log out? This will clear all your data from the app until you log back in.`
      )
    ) {
      try {
        handleUserLogout(); // Clear local data first
        logout(); // Clear auth state
        navigate('/');
      } catch (error) {
        logger.error('Settings', 'Logout failed', { error });
      }
    }
  };

  const userInitial = currentUser?.displayName?.charAt(0)?.toUpperCase() ||
                      currentUser?.email?.charAt(0)?.toUpperCase() ||
                      'U';

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-black transition-colors duration-200">
      {/* Restore Confirmation Modal */}
      {pendingRestore && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center">
          <div className="bg-white dark:bg-zinc-900 rounded-2xl shadow-xl p-6 mx-6 max-w-sm w-full">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">Restore Backup?</h3>
            <p className="text-sm text-gray-500 dark:text-zinc-400 mb-4">
              This will <strong className="text-red-500">replace all current data</strong> with:
            </p>
            <div className="bg-gray-50 dark:bg-zinc-800 rounded-lg p-3 mb-4 space-y-1">
              <p className="text-sm text-gray-700 dark:text-zinc-300">{pendingRestore.envelopeCount} envelopes</p>
              <p className="text-sm text-gray-700 dark:text-zinc-300">{pendingRestore.txCount} transactions</p>
              <p className="text-sm text-gray-700 dark:text-zinc-300">{pendingRestore.monthCount} months of budget data</p>
            </div>
            <p className="text-xs text-red-500 dark:text-red-400 mb-4">This action cannot be undone.</p>
            <div className="flex gap-3">
              <button
                onClick={() => setPendingRestore(null)}
                className="flex-1 py-2 px-4 bg-gray-200 dark:bg-zinc-700 text-gray-900 dark:text-white rounded-lg font-medium hover:bg-gray-300 dark:hover:bg-zinc-600 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={executeRestore}
                className="flex-1 py-2 px-4 bg-blue-500 text-white rounded-lg font-medium hover:bg-blue-600 transition-colors"
              >
                Restore
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore Progress Overlay */}
      {isRestoring && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center">
          <div className="bg-white dark:bg-zinc-900 rounded-2xl shadow-xl p-8 mx-6 max-w-sm w-full text-center">
            <div className="mx-auto mb-5 w-12 h-12 border-4 border-blue-200 dark:border-blue-800 border-t-blue-500 rounded-full animate-spin" />
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">Restoring Backup</h3>
            <p className="text-sm text-gray-500 dark:text-zinc-400 mb-4">{restoreStatus}</p>
            <div className="w-full bg-gray-200 dark:bg-zinc-700 rounded-full h-2 overflow-hidden">
              <div
                className="h-full bg-blue-500 rounded-full transition-all duration-500 ease-out"
                style={{ width: `${restoreProgress}%` }}
              />
            </div>
            <p className="text-xs text-gray-400 dark:text-zinc-500 mt-2">{restoreProgress}%</p>
          </div>
        </div>
      )}

      {/* Header */}
      <header className="bg-white dark:bg-black border-b dark:border-zinc-800 px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-3 sticky top-0 z-20 flex items-center justify-center shadow-sm relative">
        <button onClick={() => navigate(-1)} className="absolute left-4 text-blue-600 dark:text-blue-400 font-medium">
          Done
        </button>
        <h1 className="text-xl font-bold text-gray-900 dark:text-white">Settings</h1>
      </header>

      <div className="p-4 space-y-6 max-w-4xl mx-auto pb-[calc(8rem+env(safe-area-inset-bottom))]">

        {statusMessage && (
          <div
            className={`px-4 py-3 rounded-2xl text-sm font-medium flex items-center gap-2 ${ 
              statusMessage.type === 'success'
                ? 'bg-green-50 text-green-700 dark:bg-emerald-900/30 dark:text-emerald-200'
                : 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-200'
            }`}
          >
            {statusMessage.type === 'success' ? <CheckCircle size={18} /> : <Trash2 size={18} />}
            {statusMessage.text}
          </div>
        )}

        {/* User Profile */}
        <section>
          <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-100 dark:border-zinc-800 shadow-sm p-4 flex items-center gap-4">
             <div className="w-16 h-16 bg-blue-500 rounded-full flex items-center justify-center text-white text-2xl font-semibold shadow-md">
                {userInitial}
              </div>
              <div className="flex-1 min-w-0">
                <h2 className="text-lg font-bold text-gray-900 dark:text-white truncate">
                  {currentUser?.displayName || currentUser?.email?.split('@')[0] || 'User'}
                </h2>
                <p className="text-sm text-gray-500 dark:text-zinc-400 truncate">
                  {currentUser?.email}
                </p>
                <button 
                  onClick={handleLogout}
                  className="mt-2 text-sm text-red-600 dark:text-red-400 font-medium flex items-center gap-1 hover:underline"
                >
                  <LogOut size={14} /> Log Out
                </button>
              </div>
          </div>
        </section>

        {/* Backup hero */}
        <section>
          <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-100 dark:border-zinc-800 shadow-sm p-5 space-y-3">
            <div className="flex items-center gap-3">
              <Download className="text-blue-500" size={22} />
              <div>
                <p className="text-lg font-semibold text-gray-900 dark:text-white">Backup & Restore</p>
                <p className="text-sm text-gray-500 dark:text-zinc-400">
                  Create backups of all your data including envelopes, transactions, budget allocations, income sources, and settings.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2">
              <div className="text-center">
                <p className="text-xs uppercase tracking-wide text-gray-500 dark:text-zinc-500">Envelopes</p>
                <p className="text-xl font-semibold text-gray-900 dark:text-white">{dataSummary.envelopeCount}</p>
              </div>
              <div className="text-center">
                <p className="text-xs uppercase tracking-wide text-gray-500 dark:text-zinc-500">Transactions</p>
                <p className="text-xl font-semibold text-gray-900 dark:text-white">{dataSummary.transactionCount}</p>
              </div>
              <div className="text-center">
                <p className="text-xs uppercase tracking-wide text-gray-500 dark:text-zinc-500">Income Sources</p>
                <p className="text-xl font-semibold text-gray-900 dark:text-white">{dataSummary.incomeSourceCount}</p>
              </div>
              <div className="text-center">
                <p className="text-xs uppercase tracking-wide text-gray-500 dark:text-zinc-500">Allocations</p>
                <p className="text-xl font-semibold text-gray-900 dark:text-white">{dataSummary.allocationCount}</p>
              </div>
            </div>
          </div>
        </section>

        {/* Categories */}
        <section>
          <h2 className="text-xs font-bold text-gray-500 dark:text-zinc-500 uppercase mb-2 px-1">Categories</h2>
          <div className="bg-white dark:bg-zinc-900 rounded-2xl overflow-hidden border border-gray-100 dark:border-zinc-800 shadow-sm divide-y divide-gray-100 dark:divide-zinc-800">
            <button
              onClick={() => navigate('/settings/categories')}
              className="w-full p-4 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-zinc-800/50 transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className="text-xl">🏷️</span>
                <span className="text-gray-900 dark:text-white font-medium">Manage Categories</span>
              </div>
              <ChevronRight className="text-gray-400" size={18} />
            </button>
          </div>
        </section>

        {/* Appearance */}
        <section>
          <h2 className="text-xs font-bold text-gray-500 dark:text-zinc-500 uppercase mb-2 px-1">Appearance</h2>
          <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-100 dark:border-zinc-800 shadow-sm p-4 space-y-4">
            
            {/* Theme Selector */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-3">
                  {currentTheme === 'light' && <span className="text-orange-500 text-lg">☀️</span>}
                  {currentTheme === 'dark' && <span className="text-purple-500 text-lg">🌙</span>}
                  {currentTheme === 'system' && <span className="text-gray-500 text-lg">⚙️</span>}
                  <span className="text-gray-900 dark:text-white font-medium">Theme</span>
                </div>
                <span className="text-sm text-gray-500 dark:text-zinc-400 capitalize">{currentTheme}</span>
              </div>
              <div className="flex gap-2">
                {[ 
                  { label: 'Light', value: 'light' as const },
                  { label: 'Dark', value: 'dark' as const },
                  { label: 'System', value: 'system' as const }
                ].map((option) => (
                  <button
                    key={option.value}
                    onClick={async () => {
                      try {
                        await updateAppSettings({ theme: option.value });
                      } catch (error) {
                        logger.error('Settings', 'Failed to update theme setting', { error });
                      }
                    }}
                    className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${ 
                      currentTheme === option.value
                        ? 'bg-blue-50 dark:bg-blue-900/30 border-blue-500 text-blue-700 dark:text-blue-200'
                        : 'border-gray-200 dark:border-zinc-700 text-gray-600 dark:text-zinc-400 hover:border-gray-300 dark:hover:border-zinc-600'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="h-px bg-gray-100 dark:bg-zinc-800" />

            {/* Font Size Selector */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-3">
                  <span className="text-gray-500 text-lg">Aa</span>
                  <span className="text-gray-900 dark:text-white font-medium">Font Size</span>
                </div>
                <span className="text-sm text-gray-500 dark:text-zinc-400 capitalize">{currentFontSize}</span>
              </div>
              <div className="flex gap-2">
                {[ 
                  { label: 'A', value: 'extra-small' as const, sizeClass: 'text-[10px]' },
                  { label: 'A', value: 'small' as const, sizeClass: 'text-xs' },
                  { label: 'A', value: 'medium' as const, sizeClass: 'text-base' },
                  { label: 'A', value: 'large' as const, sizeClass: 'text-xl' },
                  { label: 'A', value: 'extra-large' as const, sizeClass: 'text-2xl' }
                ].map((option) => (
                  <button
                    key={option.value}
                    onClick={async () => {
                      try {
                        await updateAppSettings({ fontSize: option.value });
                      } catch (error) {
                        logger.error('Settings', 'Failed to update font size setting', { error });
                      }
                    }}
                    className={`flex-1 py-2 rounded-lg font-medium border transition-colors flex items-center justify-center ${ 
                      currentFontSize === option.value
                        ? 'bg-blue-50 dark:bg-blue-900/30 border-blue-500 text-blue-700 dark:text-blue-200'
                        : 'border-gray-200 dark:border-zinc-700 text-gray-600 dark:text-zinc-400 hover:border-gray-300 dark:hover:border-zinc-600'
                    }`}
                  >
                    <span className={option.sizeClass}>{option.label}</span>
                  </button>
                ))}
              </div>
            </div>

          </div>
        </section>

        {/* Help & Guide */}
        <section>
          <h2 className="text-xs font-bold text-gray-500 dark:text-zinc-500 uppercase mb-2 px-1">Help & Guide</h2>
          <div className="bg-white dark:bg-zinc-900 rounded-2xl overflow-hidden border border-gray-100 dark:border-zinc-800 shadow-sm divide-y divide-gray-100 dark:divide-zinc-800">
            <button
              onClick={() => {
                resetOnboarding();
                navigate('/');
              }}
              className="w-full p-4 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-zinc-800/50 transition-colors"
            >
              <div className="flex items-center gap-3">
                <Sparkles className="text-purple-500" size={20} />
                <div className="flex flex-col items-start">
                  <span className="text-gray-900 dark:text-white font-medium">Restart Onboarding Guide</span>
                  <span className="text-xs text-gray-500 dark:text-zinc-400">View the welcome tutorial again</span>
                </div>
              </div>
              <ChevronRight className="text-gray-400" size={18} />
            </button>
            <button
              onClick={() => {
                resetGuidedTutorial();
                navigate('/');
              }}
              className="w-full p-4 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-zinc-800/50 transition-colors"
            >
              <div className="flex items-center gap-3">
                <Sparkles className="text-blue-500" size={20} />
                <div className="flex flex-col items-start">
                  <span className="text-gray-900 dark:text-white font-medium">Restart Guided Tutorial</span>
                  <span className="text-xs text-gray-500 dark:text-zinc-400">Walk through the hands-on setup again</span>
                </div>
              </div>
              <ChevronRight className="text-gray-400" size={18} />
            </button>
          </div>
        </section>

        {/* Data Management */}
        <section>
          <h2 className="text-xs font-bold text-gray-500 dark:text-zinc-500 uppercase mb-2 px-1">Data Management</h2>
          <div className="bg-white dark:bg-zinc-900 rounded-2xl overflow-hidden border border-gray-100 dark:border-zinc-800 shadow-sm divide-y divide-gray-100 dark:divide-zinc-800">
            <button
              onClick={handleBackup}
              className="w-full p-4 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-zinc-800/50 transition-colors"
            >
              <div className="flex items-center gap-3">
                <Download className="text-blue-500" size={20} />
                <div className="flex flex-col items-start">
                  <span className="text-gray-900 dark:text-white font-medium">Create Backup</span>
                  <span className="text-xs text-gray-500 dark:text-zinc-400">Last backup: {lastBackupDate}</span>
                </div>
              </div>
              <ChevronRight className="text-gray-400" size={18} />
            </button>

            <button
              onClick={handleRestoreClick}
              className="w-full p-4 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-zinc-800/50 transition-colors"
            >
              <div className="flex items-center gap-3">
                <Upload className="text-blue-500" size={20} />
                <span className="text-gray-900 dark:text-white font-medium">Restore from Backup</span>
              </div>
              <ChevronRight className="text-gray-400" size={18} />
            </button>

            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              accept=".json"
              className="hidden"
            />
          </div>
        </section>

        {/* Danger Zone */}
        <section>
          <h2 className="text-xs font-bold text-gray-500 dark:text-zinc-500 uppercase mb-2 px-1">Danger Zone</h2>
          <div className="bg-white dark:bg-zinc-900 rounded-2xl overflow-hidden border border-gray-100 dark:border-zinc-800 shadow-sm">
            <button
              onClick={handleStartFresh}
              className="w-full p-4 flex items-center justify-between hover:bg-orange-50 dark:hover:bg-orange-900/20 transition-colors border-b border-gray-100 dark:border-zinc-800"
            >
              <div className="flex items-center gap-3">
                <RefreshCw className="text-orange-500" size={20} />
                <div className="flex flex-col items-start">
                  <span className="text-gray-900 dark:text-white font-medium">Start Fresh (This Month)</span>
                  <span className="text-xs text-gray-500 dark:text-zinc-400">Clear all allocations and data for the current month only</span>
                </div>
              </div>
              <ChevronRight className="text-gray-400" size={18} />
            </button>

            <button
              onClick={handleReset}
              className="w-full p-4 flex items-center justify-between hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors border-b border-gray-100 dark:border-zinc-800"
            >
              <div className="flex items-center gap-3">
                <Trash2 className="text-red-500" size={20} />
                <div className="flex flex-col items-start">
                  <span className="text-gray-900 dark:text-white font-medium">Reset All Data</span>
                  <span className="text-xs text-gray-500 dark:text-zinc-400">Permanently delete everything</span>
                </div>
              </div>
              <ChevronRight className="text-gray-400" size={18} />
            </button>

            <button
              onClick={() => setShowDeleteDialog(true)}
              className="w-full p-4 flex items-center justify-between hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
            >
              <div className="flex items-center gap-3">
                <AlertTriangle className="text-red-500" size={20} />
                <div className="flex flex-col items-start">
                  <span className="text-gray-900 dark:text-white font-medium">Delete Account</span>
                  <span className="text-xs text-gray-500 dark:text-zinc-400">Permanently delete your account and all data</span>
                </div>
              </div>
              <ChevronRight className="text-gray-400" size={18} />
            </button>
          </div>
        </section>

        {/* Siri Integration */}
        <section>
          <h2 className="text-xs font-semibold text-gray-500 dark:text-zinc-400 uppercase tracking-wider px-4 mb-2">Siri Integration</h2>
          <div className="bg-white dark:bg-zinc-900 rounded-2xl overflow-hidden border border-gray-200 dark:border-zinc-800">
            <div className="p-4">
              <p className="text-sm text-gray-600 dark:text-zinc-400 mb-3">
                Use this token in your Siri Shortcut to add transactions by voice.
              </p>
              {appSettings?.siriToken ? (
                <div className="flex items-center gap-2">
                  <code className="flex-1 bg-gray-100 dark:bg-zinc-800 px-3 py-2 rounded-lg text-sm font-mono text-gray-900 dark:text-white select-all">
                    {appSettings.siriToken}
                  </code>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(appSettings.siriToken!);
                      showStatus('success', 'Token copied to clipboard');
                    }}
                    className="p-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition-colors"
                    title="Copy token"
                  >
                    <div className="flex items-center gap-1">
                      <span className="text-sm font-medium">Copy</span>
                    </div>
                  </button>
                  <button
                    onClick={async () => {
                      if (confirm('Are you sure you want to regenerate your Siri token? You will need to update your Shortcut.')) {
                        const token = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
                        await updateAppSettings({ siriToken: token, siriTokenCreatedAt: new Date().toISOString() });
                        showStatus('success', 'Siri token regenerated');
                      }
                    }}
                    className="p-2 bg-gray-200 dark:bg-zinc-700 text-gray-700 dark:text-zinc-300 rounded-lg hover:bg-gray-300 dark:hover:bg-zinc-600 transition-colors"
                    title="Regenerate token"
                  >
                    <RefreshCw size={20} />
                  </button>
                </div>
              ) : (
                <button
                  onClick={async () => {
                    const token = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
                    await updateAppSettings({ siriToken: token, siriTokenCreatedAt: new Date().toISOString() });
                    showStatus('success', 'Siri token generated');
                  }}
                  className="w-full py-2 px-4 bg-purple-500 text-white rounded-lg font-medium hover:bg-purple-600 transition-colors"
                >
                  Generate Siri Token
                </button>
              )}

              {/* Collapsible Siri Cold-Start Diagnostics */}
              <details className="mt-3 pt-3 border-t border-gray-100 dark:border-zinc-800">
                <summary className="text-xs text-gray-500 dark:text-zinc-400 cursor-pointer select-none">
                  Siri Diagnostics ({siriDebugLog.length})
                </summary>
                <div className="mt-2 bg-gray-100 dark:bg-zinc-950 rounded-lg p-2 max-h-40 overflow-y-auto font-mono text-[11px] text-gray-700 dark:text-zinc-300 space-y-1">
                  {siriDebugLog.length === 0 ? (
                    <div className="text-gray-400 dark:text-zinc-500">No events recorded yet.</div>
                  ) : (
                    siriDebugLog.map((line, i) => (
                      <div key={i} className="break-all">{line}</div>
                    ))
                  )}
                </div>
              </details>
            </div>
          </div>
        </section>

        {/* App Version */}
        <div className="text-center py-4">
          <p 
            className="text-xs text-gray-400 dark:text-zinc-500 cursor-pointer select-none hover:text-gray-300 dark:hover:text-zinc-400 transition-colors"
            onMouseDown={handleVersionMouseDown}
            onMouseUp={handleVersionMouseUp}
            onMouseLeave={handleVersionMouseUp}
            onTouchStart={handleVersionTouchStart}
            onTouchEnd={handleVersionTouchEnd}
            onTouchCancel={handleVersionTouchEnd}
            onDoubleClick={handleVersionDoubleClick}
            title="Long press or double-click to view logs"
          >
            Version {__APP_VERSION__} (PWA)
          </p>
        </div>

        {/* Operation Result Modal */}
        {operationResult && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
            <div className="bg-white dark:bg-zinc-900 rounded-2xl p-6 max-w-sm w-full">
              <div className="flex items-center gap-3 mb-4">
                {operationResult.success ? (
                  <CheckCircle className="text-green-500" size={24} />
                ) : (
                  <AlertTriangle className="text-red-500" size={24} />
                )}
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                  {operationResult.success ? 'Success' : 'Error'}
                </h3>
              </div>
              <p className="text-gray-600 dark:text-zinc-300 mb-4">{operationResult.message}</p>
              <div className="flex gap-2">
                {operationResult.onRetry && (
                  <button
                    onClick={() => {
                      setOperationResult(null);
                      operationResult.onRetry?.();
                    }}
                    className="flex-1 py-2 px-4 bg-blue-500 text-white rounded-lg font-medium hover:bg-blue-600 transition-colors"
                  >
                    Retry
                  </button>
                )}
                <button
                  onClick={() => setOperationResult(null)}
                  className="flex-1 py-2 px-4 bg-gray-200 dark:bg-zinc-700 text-gray-900 dark:text-white rounded-lg font-medium hover:bg-gray-300 dark:hover:bg-zinc-600 transition-colors"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Start Fresh Confirmation Modal */}
        <StartFreshConfirmModal 
          isVisible={startFreshModalVisible} 
          onClose={() => setStartFreshModalVisible(false)} 
          onConfirm={handleStartFreshConfirm} 
          currentMonth={currentMonth} 
          incomeCount={(incomeSources[currentMonth] || []).length} 
          totalIncome={(incomeSources[currentMonth] || []).reduce((sum, s) => sum + s.amount, 0)} 
          allocationCount={(allocations[currentMonth] || []).filter(a => envelopes.some((env: any) => env.id === a.envelopeId)).length} 
          totalAllocated={(allocations[currentMonth] || []).filter(a => envelopes.some((env: any) => env.id === a.envelopeId)).reduce((sum, a) => sum + a.budgetedAmount, 0)}
          transactionCount={currentMonthTxStats.count}
          totalTransactionAmount={currentMonthTxStats.totalAmount}
        />

        {/* Delete Account Dialog */}
        {showDeleteDialog && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
            <div className="bg-white dark:bg-zinc-900 rounded-2xl p-6 max-w-sm w-full">
              <div className="flex items-center gap-3 mb-4">
                <AlertTriangle className="text-red-500" size={24} />
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Delete Account</h3>
              </div>
              <p className="text-gray-600 dark:text-zinc-300 mb-4">
                This action cannot be undone. This will permanently delete your account and remove all data from our servers.
              </p>
              <input
                type="password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full px-3 py-2 border border-gray-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-gray-900 dark:text-white placeholder-gray-500 dark:placeholder-zinc-400 mb-4"
              />
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    setShowDeleteDialog(false);
                    setDeletePassword('');
                  }}
                  className="flex-1 py-2 px-4 bg-gray-200 dark:bg-zinc-700 text-gray-900 dark:text-white rounded-lg font-medium hover:bg-gray-300 dark:hover:bg-zinc-600 transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleDeleteAccount}
                  disabled={isDeletingAccount || !deletePassword.trim()}
                  className="flex-1 py-2 px-4 bg-red-500 text-white rounded-lg font-medium hover:bg-red-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isDeletingAccount ? 'Deleting...' : 'Delete Account'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* LogViewer Modal */}
        <LogViewer 
          isOpen={showLogViewer} 
          onClose={() => setShowLogViewer(false)} 
        />

        
      </div>
    </div>
  );
};
