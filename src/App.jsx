import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Routes, Route, useLocation, Navigate } from 'react-router-dom';
import Header from './components/common/Header';
import Footer from './components/common/Footer';
import FloatingBottomNav from './components/common/FloatingBottomNav';
import ErrorBoundary from './components/common/ErrorBoundary';
import HomePage from './pages/customer/HomePage';
import { FilterProvider } from './context/FilterContext';
import { AuthProvider } from './context/AuthContext';
import { PersistentCtaProvider } from './context/PersistentCtaContext';

/**
 * Wraps React.lazy with automatic single-shot recovery if an outdated cached deployment chunk fails to load.
 */
function lazyWithRetry(importer) {
  return lazy(async () => {
    const reloadFlagKey = 'nimufly_chunk_reload_attempted';
    try {
      const mod = await importer();
      try {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.removeItem(reloadFlagKey);
        }
      } catch {
        // ignore storage restrictions
      }
      return mod;
    } catch (err) {
      const msg = String(err?.message || '');
      const isChunkError =
        err?.name === 'ChunkLoadError' ||
        msg.includes('Failed to fetch dynamically imported module') ||
        msg.includes('Importing a module script failed') ||
        msg.includes('dynamically imported module');

      if (isChunkError && typeof window !== 'undefined') {
        let alreadyRetried = false;
        try {
          alreadyRetried = sessionStorage.getItem(reloadFlagKey) === '1';
          if (!alreadyRetried) {
            sessionStorage.setItem(reloadFlagKey, '1');
            window.location.reload();
            return new Promise(() => {});
          }
        } catch {
          // fall through to ErrorBoundary
        }
      }
      throw err;
    }
  });
}

// Route-level code splitting: non-homepage customer, auth, legal, and admin workspaces load strictly on demand
const VisaPage = lazyWithRetry(() => import('./pages/customer/VisaPage'));
const CountryDetailPage = lazyWithRetry(() => import('./pages/customer/CountryDetailPage'));
const VisaApplicationPage = lazyWithRetry(() => import('./pages/customer/VisaApplicationPage'));
const AboutPage = lazyWithRetry(() => import('./pages/customer/AboutPage'));
const ContactPage = lazyWithRetry(() => import('./pages/customer/ContactPage'));
const PrivacyPolicyPage = lazyWithRetry(() => import('./pages/customer/PrivacyPolicyPage'));
const TermsPage = lazyWithRetry(() => import('./pages/customer/TermsPage'));
const RefundPolicyPage = lazyWithRetry(() => import('./pages/customer/RefundPolicyPage'));
const DisclaimerPage = lazyWithRetry(() => import('./pages/customer/DisclaimerPage'));
const ImageCreditsPage = lazyWithRetry(() => import('./pages/customer/ImageCreditsPage'));
const AccountPage = lazyWithRetry(() => import('./pages/customer/AccountPage'));
const DocumentationPage = lazyWithRetry(() => import('./pages/customer/DocumentationPage'));
const DocumentationDetailPage = lazyWithRetry(() => import('./pages/customer/DocumentationDetailPage'));
const DocumentationApplyPlaceholderPage = lazyWithRetry(() => import('./pages/customer/DocumentationApplyPlaceholderPage'));
const DummyTicketsPage = lazyWithRetry(() => import('./pages/customer/DummyTicketsPage'));
const DummyTicketApplyPlaceholderPage = lazyWithRetry(() => import('./pages/customer/DummyTicketApplyPlaceholderPage'));

const LoginPage = lazyWithRetry(() => import('./pages/auth/LoginPage'));
const RegisterPage = lazyWithRetry(() => import('./pages/auth/RegisterPage'));
const ForgotPasswordPage = lazyWithRetry(() => import('./pages/auth/ForgotPasswordPage'));
const ResetPasswordPage = lazyWithRetry(() => import('./pages/auth/ResetPasswordPage'));
const VerifyEmailPage = lazyWithRetry(() => import('./pages/auth/VerifyEmailPage'));
const HostedTestingAccessPage = lazyWithRetry(() => import('./pages/auth/HostedTestingAccessPage'));

const AdminLayout = lazyWithRetry(() => import('./pages/admin/AdminLayout'));
const AdminApplicationsPage = lazyWithRetry(() => import('./pages/admin/AdminApplicationsPage'));
const AdminVisasPage = lazyWithRetry(() => import('./pages/admin/AdminVisasPage'));
const AdminDocumentationPage = lazyWithRetry(() => import('./pages/admin/AdminDocumentationPage'));
const AdminDummyTicketsPage = lazyWithRetry(() => import('./pages/admin/AdminDummyTicketsPage'));
const AdminHotelPage = lazyWithRetry(() => import('./pages/admin/AdminHotelPage'));
const AdminSupportPage = lazyWithRetry(() => import('./pages/admin/AdminSupportPage'));
const AdminNotificationsPage = lazyWithRetry(() => import('./pages/admin/AdminNotificationsPage'));
const AdminSettingsPage = lazyWithRetry(() => import('./pages/admin/AdminSettingsPage'));

function RoutePageFallback() {
  return (
    <div className="min-h-[65vh] bg-white px-6 lg:px-12 py-10 max-w-[1360px] mx-auto animate-pulse" role="status" aria-label="Loading page">
      <div className="h-7 w-56 bg-slate-100 rounded-xl mb-4" />
      <div className="h-4 w-80 max-w-full bg-slate-100 rounded-lg mb-8" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="h-44 bg-slate-100 rounded-2xl" />
        <div className="h-44 bg-slate-100 rounded-2xl" />
        <div className="h-44 bg-slate-100 rounded-2xl" />
      </div>
    </div>
  );
}

function ScrollToTop() {
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return null;
}

function AppContent() {
  const location = useLocation();
  const isApplyPage = location.pathname.includes('/apply');
  const isAdminPage = location.pathname.startsWith('/admin');
  const hideCustomerChrome = isApplyPage || isAdminPage;

  return (
    <div className="min-h-screen bg-white text-[#0B2A63] flex flex-col font-sans selection:bg-[#1479F5]/15 selection:text-[#0B2A63]">
      {/* Global Header (Hidden on dedicated visa application checkout workspace and admin) */}
      {!hideCustomerChrome && <Header />}

      {/* Dynamic Routes */}
      <main className="flex-grow">
        <ErrorBoundary>
          <Suspense fallback={<RoutePageFallback />}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/visa" element={<VisaPage />} />
              <Route path="/visas" element={<Navigate to="/visa" replace />} />
              <Route path="/visa/apply" element={<VisaApplicationPage />} />
              <Route path="/visa/:country" element={<CountryDetailPage />} />
              <Route path="/visa/:country/:visaId" element={<CountryDetailPage />} />
              <Route path="/visa/:country/apply" element={<VisaApplicationPage />} />
              <Route path="/visa/:country/:visaId/apply" element={<VisaApplicationPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/verify-email" element={<VerifyEmailPage />} />
              <Route path="/testing-access" element={<HostedTestingAccessPage />} />
              <Route path="/account" element={<AccountPage defaultTab="overview" />} />
              <Route path="/account/profile" element={<AccountPage defaultTab="profile" />} />
              <Route path="/account/applications" element={<AccountPage defaultTab="visas" />} />
              <Route path="/my-account" element={<Navigate to="/account" replace />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/contact" element={<ContactPage />} />
              <Route path="/travel-support" element={<ContactPage />} />
              <Route path="/privacy" element={<PrivacyPolicyPage />} />
              <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
              <Route path="/terms" element={<TermsPage />} />
              <Route path="/terms-and-conditions" element={<TermsPage />} />
              <Route path="/terms-of-service" element={<TermsPage />} />
              <Route path="/refund-policy" element={<RefundPolicyPage />} />
              <Route path="/cancellation-policy" element={<RefundPolicyPage />} />
              <Route path="/disclaimer" element={<DisclaimerPage />} />
              <Route path="/image-credits" element={<ImageCreditsPage />} />

              {/* Documentation Routes */}
              <Route path="/documentation" element={<DocumentationPage />} />
              <Route path="/documentation/:slug" element={<DocumentationDetailPage />} />
              <Route path="/documentation/:slug/apply" element={<DocumentationApplyPlaceholderPage />} />

              {/* Dummy Ticket Routes (supporting both singular and plural) */}
              <Route path="/dummy-tickets" element={<DummyTicketsPage />} />
              <Route path="/dummy-tickets/apply" element={<DummyTicketApplyPlaceholderPage />} />
              <Route path="/dummy-tickets/:slug/apply" element={<DummyTicketApplyPlaceholderPage />} />
              <Route path="/dummy-ticket" element={<DummyTicketsPage />} />
              <Route path="/dummy-ticket/apply" element={<DummyTicketApplyPlaceholderPage />} />
              <Route path="/dummy-ticket/:slug/apply" element={<DummyTicketApplyPlaceholderPage />} />

              {/* Admin Routes */}
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<Navigate to="/admin/applications" replace />} />
                <Route path="applications" element={<AdminApplicationsPage />} />
                <Route path="visas" element={<AdminVisasPage />} />
                <Route path="countries" element={<Navigate to="/admin/visas" replace />} />
                <Route path="documentation" element={<AdminDocumentationPage />} />
                <Route path="dummy-tickets" element={<AdminDummyTicketsPage />} />
                <Route path="hotel" element={<AdminHotelPage />} />
                <Route path="support" element={<AdminSupportPage />} />
                <Route path="notifications" element={<AdminNotificationsPage />} />
                <Route path="settings" element={<AdminSettingsPage />} />
              </Route>

              {/* Fallback to Home */}
              <Route path="*" element={<HomePage />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </main>

      {/* Global Footer (Hidden on dedicated visa application checkout workspace and admin) */}
      {!hideCustomerChrome && <Footer />}

      {/* Minimal Floating Navigation Bar Across All Pages */}
      {!hideCustomerChrome && <FloatingBottomNav />}
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ErrorBoundary>
        <AuthProvider>
          <FilterProvider>
            <PersistentCtaProvider>
              <ScrollToTop />
              <AppContent />
            </PersistentCtaProvider>
          </FilterProvider>
        </AuthProvider>
      </ErrorBoundary>
    </BrowserRouter>
  );
}
