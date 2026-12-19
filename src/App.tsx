import { useState, useEffect, lazy, Suspense } from 'react';
import { applyActionCode } from 'firebase/auth';
import { HashRouter } from 'react-router-dom';
import { LoadingScreen } from './components/ui/LoadingScreen';
import { Toast } from './components/ui/Toast';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BottomNavigation } from './components/BottomNavigation';
import { AppRoutes } from './components/AppRoutes';
import { SiriQueryHandler } from './components/SiriQueryHandler';
import { useBudgetStore } from './stores/budgetStore';
import { useAuthStore } from './stores/authStore';
import { useToastStore } from './stores/toastStore';
import { auth } from './firebase';
import logger from './utils/logger';

// Lazy-load secondary/conditional views so returning authenticated users only load the main view
const LoginView = lazy(() => import('./views/LoginView').then(m => ({ default: m.LoginView })));
const ResetPasswordView = lazy(() => import('./views/ResetPasswordView').then(m => ({ default: m.ResetPasswordView })));
const EmailVerificationView = lazy(() => import('./views/EmailVerificationView').then(m => ({ default: m.EmailVerificationView })));
const AddTransactionView = lazy(() => import('./views/AddTransactionView').then(m => ({ default: m.AddTransactionView })));
const GuidedTutorialOverlay = lazy(() => import('./components/ui/guidedTutorialOverlay').then(m => ({ default: m.GuidedTutorialOverlay })));

function App() {
  const [showAddTransactionModal, setShowAddTransactionModal] = useState(false);
  const [resetPasswordCode, setResetPasswordCode] = useState<string | null>(null);
  const [renderTimestamp] = useState(() => Date.now());
  const appSettings = useBudgetStore((s) => s.appSettings);
  const isOnboardingActive = useBudgetStore((s) => s.isOnboardingActive);
  const guidedTutorialStep = useBudgetStore((s) => s.guidedTutorialStep);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isInitialized = useAuthStore((s) => s.isInitialized);
  const initializeAuth = useAuthStore((s) => s.initializeAuth);
  const lastAuthTime = useAuthStore((s) => s.lastAuthTime);
  const offlineGracePeriod = useAuthStore((s) => s.offlineGracePeriod);
  const currentUser = useAuthStore((s) => s.currentUser);
  const showToast = useToastStore((s) => s.showToast);

  // Dismiss launch screen immediately once auth is ready (max 2000ms fallback)
  const [launchTimedOut, setLaunchTimedOut] = useState(false);
  useEffect(() => {
    const maxTimer = setTimeout(() => {
      setLaunchTimedOut(true);
    }, 2000);
    return () => clearTimeout(maxTimer);
  }, []);

  // Capture any incoming Siri URL params or localStorage handoff immediately on boot
  // BEFORE auth redirects or route transitions can run. Never clear them here —
  // AddTransactionView clears them only after it mounts and hydrates the form.
  useEffect(() => {
    try {
      const searchParams = new URLSearchParams(window.location.search);
      let incomingQuery = searchParams.get('query');

      if (!incomingQuery && window.location.hash.includes('?')) {
        const hashQueryPart = window.location.hash.slice(window.location.hash.indexOf('?') + 1);
        incomingQuery = new URLSearchParams(hashQueryPart).get('query');
      }

      if (!incomingQuery) {
        const lsQuery = localStorage.getItem('siriQuery');
        const lsTs = Number(localStorage.getItem('siriQueryTimestamp') || '0');
        if (lsQuery && Date.now() - lsTs < 120000) {
          incomingQuery = lsQuery;
        }
      }

      if (incomingQuery && incomingQuery.trim().length > 0) {
        logger.log('🎙️ Siri: Captured cold-start query before auth/routing');
        sessionStorage.setItem('siriRawQuery', incomingQuery.trim());
        sessionStorage.setItem('siriPendingModal', '1');
      }
    } catch (error) {
      logger.error('🎙️ Siri: Failed to capture startup query:', error);
    }
  }, []);

  // Once auth + store initialization finish, open AddTransactionView if a Siri intent is pending
  useEffect(() => {
    if (!isInitialized || !isAuthenticated) return;
    const hasPendingSiri =
      sessionStorage.getItem('siriPendingModal') === '1' ||
      !!sessionStorage.getItem('siriParsedData') ||
      !!sessionStorage.getItem('siriRawQuery');
    if (hasPendingSiri) {
      setShowAddTransactionModal(true);
    }
  }, [isInitialized, isAuthenticated]);

  // Listen for Siri-triggered modal open event
  useEffect(() => {
    const handler = () => setShowAddTransactionModal(true);
    window.addEventListener('open-add-transaction-modal', handler);
    return () => window.removeEventListener('open-add-transaction-modal', handler);
  }, []);

  // Initialize Firebase Auth
  useEffect(() => {
    const unsubscribe = initializeAuth();
    return unsubscribe;
  }, [initializeAuth]);

  // Handle email verification and password reset from URL parameters
  useEffect(() => {
    const handleUrlActions = async () => {
      const urlParams = new URLSearchParams(window.location.search);
      const mode = urlParams.get('mode');
      const oobCode = urlParams.get('oobCode');

      if (mode === 'resetPassword' && oobCode) {
        logger.log('🔗 Processing password reset from URL');
        setResetPasswordCode(oobCode);
        return;
      }

      if (mode === 'verifyEmail' && oobCode) {
        logger.log('🔗 Processing email verification from URL');
        try {
          await applyActionCode(auth, oobCode);
          logger.log('✅ Email verification successful');

          // Clean up URL parameters
          const newUrl = window.location.pathname;
          window.history.replaceState({}, document.title, newUrl);

          // Force reload user to update verified status
          if (auth.currentUser) {
            await auth.currentUser.reload();
            logger.log('🔄 User reloaded after verification');
            
            // Trigger onboarding check manually after verification success
            const budgetStore = useBudgetStore.getState();
            logger.log('🔍 Triggering onboarding check after email verification...');
            await budgetStore.checkAndStartOnboarding();
            showToast('Email verified successfully!', 'success');
          } else {
            showToast('Email verified successfully! You can now sign in.', 'success');
          }

        } catch (error: unknown) {
          logger.error('❌ Email verification failed:', error);
          showToast('Email verification failed. The link may be expired or invalid.', 'error');
        }
      }
    };

    handleUrlActions();
  }, [showToast]);

  // Theme effect: toggle html.dark based on app settings theme preference
  useEffect(() => {
    const root = document.documentElement;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const activeTheme = appSettings?.theme ?? 'system';

    const applyTheme = () => {
      const systemPrefersDark = mediaQuery.matches;
      const isDark = activeTheme === 'dark' || (activeTheme === 'system' && systemPrefersDark);
      if (isDark) {
        root.classList.add('dark');
      } else {
        root.classList.remove('dark');
      }
    };

    applyTheme();

    if (activeTheme === 'system') {
      mediaQuery.addEventListener('change', applyTheme);
      return () => mediaQuery.removeEventListener('change', applyTheme);
    }

    return undefined;
  }, [appSettings?.theme]);

  // Font Size effect: Adjust root font size based on settings
  useEffect(() => {
    const root = document.documentElement;
    const size = appSettings?.fontSize ?? 'medium';
    
    switch (size) {
      case 'extra-small':
        root.style.fontSize = '75%'; // 12px
        break;
      case 'small':
        root.style.fontSize = '87.5%'; // 14px
        break;
      case 'large':
        root.style.fontSize = '112.5%'; // 18px
        break;
      case 'extra-large':
        root.style.fontSize = '125%'; // 20px
        break;
      default:
        root.style.fontSize = '100%'; // 16px
    }
  }, [appSettings?.fontSize]);

  // Splash Screen View - Show loading screen during initialization
  if (!isInitialized && !launchTimedOut) {
    return (
      <>
        <LoadingScreen message="Initializing Personal Budget..." />
        <Toast />
      </>
    );
  }

  // Reset Password View - Show when processing a password reset code
  if (resetPasswordCode) {
    return (
      <ErrorBoundary>
        <Suspense fallback={<LoadingScreen message="Loading..." />}>
          <ResetPasswordView 
            oobCode={resetPasswordCode}
            onSuccess={() => {
              setResetPasswordCode(null);
              // Clean up URL
              const newUrl = window.location.pathname;
              window.history.replaceState({}, document.title, newUrl);
            }}
            onCancel={() => {
              setResetPasswordCode(null);
              // Clean up URL
              const newUrl = window.location.pathname;
              window.history.replaceState({}, document.title, newUrl);
            }}
          />
        </Suspense>
        <Toast />
      </ErrorBoundary>
    );
  }

  // Login View - Show when not authenticated
  // Show verification screen if user is registered but not verified
  if (!isAuthenticated) {
    if (currentUser) {
      return (
        <ErrorBoundary>
          <Suspense fallback={<LoadingScreen message="Loading..." />}>
            <EmailVerificationView />
          </Suspense>
          <Toast />
        </ErrorBoundary>
      );
    }
    return (
      <ErrorBoundary>
        <Suspense fallback={<LoadingScreen message="Loading..." />}>
          <LoginView />
        </Suspense>
        <Toast />
      </ErrorBoundary>
    );
  }

  // Check if using offline grace period
  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
  const elapsedSinceAuth = lastAuthTime ? renderTimestamp - lastAuthTime : 0;
  const isUsingGracePeriod = isOffline && isAuthenticated && lastAuthTime &&
    elapsedSinceAuth < offlineGracePeriod;
  const graceDaysRemaining = Math.ceil((offlineGracePeriod - elapsedSinceAuth) / (24 * 60 * 60 * 1000));

  // Main App View
  return (
    <>
      {/* iOS Haptic Trigger - Invisible & Non-interactive */}
      <div className="fixed opacity-0 pointer-events-none -z-50">
        <label id="ios-haptic-trigger" htmlFor="ios-haptic-checkbox">
          {/* @ts-expect-error - 'switch' is a non-standard iOS attribute for system haptics */}
          <input type="checkbox" id="ios-haptic-checkbox" switch="true" />
        </label>
      </div>

      <ErrorBoundary>
        {/* Offline Grace Period Banner */}
        {isUsingGracePeriod && (
          <div className="bg-yellow-100 dark:bg-yellow-900 border-l-4 border-yellow-500 text-yellow-700 dark:text-yellow-200 p-4">
            <div className="flex">
              <div className="flex-shrink-0">
                <svg className="h-5 w-5 text-yellow-400" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
                </svg>
              </div>
              <div className="ml-3">
                <p className="text-sm">
                  <strong>Offline Access:</strong> You're using cached authentication. Expires in{' '}
                  {graceDaysRemaining}{' '}
                  days. Connect to internet to refresh.
                </p>
              </div>
            </div>
          </div>
        )}
        
        <HashRouter>
          <SiriQueryHandler />
          <AppRoutes />

          {showAddTransactionModal && (
            <div className="fixed inset-0 z-[60]">
              <div
                className="absolute inset-0 bg-black/40 backdrop-blur-sm"
                onClick={() => setShowAddTransactionModal(false)}
              />
              <div className="absolute inset-0">
                <Suspense fallback={<LoadingScreen message="Loading..." />}>
                  <AddTransactionView
                    onClose={() => setShowAddTransactionModal(false)}
                    onSaved={() => setShowAddTransactionModal(false)}
                  />
                </Suspense>
              </div>
            </div>
          )}

          {/* Guided Tutorial Overlay - only load when active */}
          {guidedTutorialStep !== null && (
            <Suspense fallback={null}>
              <GuidedTutorialOverlay />
            </Suspense>
          )}

          {/* Bottom Navigation - Only show on main app pages and when not onboarding */}
          {!isOnboardingActive && (
            <BottomNavigation onAddTransaction={() => setShowAddTransactionModal(true)} />
          )}
        </HashRouter>
        <Toast />
      </ErrorBoundary>
    </>
  );
}

export default App;