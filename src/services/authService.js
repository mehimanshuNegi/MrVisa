import {
  apiClient,
  customerTokenStore,
  AUTH_CONTEXTS,
  restoreCustomerSessionToken,
  hostedTestTokenStore,
  setHostedTestingHydrationPromise,
  markHostedTestingHydrated,
  registerHostedTestingHydrator
} from './apiClient.js';
import { isMockMode } from './apiConfig.js';

class AuthService {
  /**
   * Register a new customer account
   */
  async register({ name, email, phone, password, confirmPassword, nationality = 'Indian' }) {
    if (isMockMode()) {
      const mockUser = {
        id: `usr_${Date.now()}`,
        name,
        email,
        phone,
        nationality,
        isEmailVerified: false,
        role: 'CUSTOMER'
      };
      customerTokenStore.setAuth({
        accessToken: `mock_jwt_${Date.now()}`,
        user: mockUser
      });
      return { user: mockUser };
    }

    const res = await apiClient('/auth/register', {
      method: 'POST',
      body: { name, email, phone, password, confirmPassword, nationality }
    });

    const data = res.data || res;
    if (data.tokens?.accessToken) {
      customerTokenStore.setAuth({
        accessToken: data.tokens.accessToken,
        user: data.user
      });
      this.setSessionActive(true);
    }
    return data;
  }

  /**
   * Log in customer or admin
   */
  async login({ email, password }) {
    if (isMockMode()) {
      const mockUser = {
        id: 'usr_guest_01',
        name: 'Rahul Sharma',
        email,
        phone: '9876543210',
        nationality: 'Indian',
        isEmailVerified: true,
        role: 'CUSTOMER'
      };
      customerTokenStore.setAuth({
        accessToken: `mock_jwt_${Date.now()}`,
        user: mockUser
      });
      return { user: mockUser };
    }

    const res = await apiClient('/auth/login', {
      method: 'POST',
      body: { email, password },
      authContext: AUTH_CONTEXTS.NONE
    });

    const data = res.data || res;
    const receivedToken = data.tokens?.accessToken;
    const loggedUser = data.user;

    if (loggedUser && (loggedUser.role === 'ADMIN' || loggedUser.role === 'SUPER_ADMIN')) {
      throw new Error('Administrator accounts must sign in through the Admin Portal.');
    }

    if (receivedToken) {
      // Store strictly in customer in-memory store (isolated from adminTokenStore)
      customerTokenStore.setAuth({
        accessToken: receivedToken,
        user: loggedUser
      });
      this.setSessionActive(true);
    }

    return data;
  }

  /**
   * Log in or register customer via verified Google ID Token
   */
  async loginWithGoogle({ idToken, credential }) {
    const token = credential || idToken;
    if (isMockMode()) {
      const mockUser = {
        id: `usr_google_${Date.now()}`,
        name: 'Google Customer',
        email: 'google.customer@example.com',
        phone: '',
        nationality: 'Indian',
        isEmailVerified: true,
        role: 'CUSTOMER',
        authProvider: 'google'
      };
      customerTokenStore.setAuth({
        accessToken: `mock_jwt_google_${Date.now()}`,
        user: mockUser
      });
      return { user: mockUser };
    }

    const res = await apiClient('/auth/google', {
      method: 'POST',
      body: { idToken: token, credential: token }
    });

    const data = res.data || res;
    const receivedToken = data.tokens?.accessToken;
    const loggedUser = data.user;

    if (receivedToken) {
      customerTokenStore.setAuth({
        accessToken: receivedToken,
        user: loggedUser
      });
      this.setSessionActive(true);
    }

    return data;
  }

  /**
   * Explicitly link Google account to authenticated user
   */
  async linkGoogleAccount({ idToken, credential }) {
    const token = credential || idToken;
    if (isMockMode()) {
      const current = customerTokenStore.getUser() || {};
      const updated = { ...current, googleId: 'mock_google_id' };
      customerTokenStore.setUser(updated);
      return { linked: true, user: updated };
    }

    const res = await apiClient('/auth/google/link', {
      method: 'POST',
      body: { idToken: token, credential: token }
    });

    const data = res.data || res;
    if (data.user) {
      customerTokenStore.setUser(data.user);
    }
    return data;
  }

  /**
   * Fetch current authenticated user profile
   */
  async getMe() {
    if (isMockMode()) {
      return customerTokenStore.getUser() || {
        id: 'usr_guest_01',
        name: 'Rahul Sharma',
        email: 'rahul.sharma@example.com',
        phone: '9876543210',
        nationality: 'Indian',
        isEmailVerified: true,
        role: 'CUSTOMER'
      };
    }

    const res = await apiClient('/auth/me');
    const user = res.data || res;
    if (user) {
      customerTokenStore.setUser(user);
    }
    return user;
  }

  /**
   * Update profile details
   */
  async updateProfile(updates) {
    if (isMockMode()) {
      const current = customerTokenStore.getUser() || {};
      const updated = { ...current, ...updates };
      customerTokenStore.setUser(updated);
      return updated;
    }

    const res = await apiClient('/auth/me', {
      method: 'PATCH',
      body: updates
    });
    const user = res.data || res;
    if (user) {
      customerTokenStore.setUser(user);
    }
    return user;
  }

  /**
   * Refresh session tokens via secure HttpOnly cookie (cross-tab & in-tab single-flight locked)
   */
  async refreshSession() {
    if (isMockMode()) return true;

    if (this._pendingRefreshSession) {
      return this._pendingRefreshSession;
    }

    this._pendingRefreshSession = (async () => {
      try {
        const newToken = await restoreCustomerSessionToken();
        if (newToken) {
          this.setSessionActive(true);
          return true;
        }
        this.setSessionActive(false);
        return false;
      } catch {
        return false;
      } finally {
        this._pendingRefreshSession = null;
      }
    })();

    return this._pendingRefreshSession;
  }

  /**
   * Log out customer session
   */
  async logout() {
    try {
      if (!isMockMode()) {
        await apiClient('/auth/logout', {
          method: 'POST',
          body: {},
          authContext: AUTH_CONTEXTS.CUSTOMER
        });
      }
    } catch (err) {
      console.warn('Logout notification error:', err);
    } finally {
      customerTokenStore.clearAuth();
      this.setSessionActive(false);
      try {
        if (typeof sessionStorage !== 'undefined') {
          Object.keys(sessionStorage)
            .filter(
              (k) =>
                k.startsWith('nimufly_upload_session_token') ||
                k.startsWith('nimufly_checkout_session_')
            )
            .forEach((k) => sessionStorage.removeItem(k));
        }
      } catch {
        // ignore
      }
    }
  }

  /**
   * Request password reset instructions email
   */
  async forgotPassword({ email }) {
    if (isMockMode()) {
      return { message: 'Password reset link simulated.' };
    }

    const res = await apiClient('/auth/forgot-password', {
      method: 'POST',
      body: { email }
    });
    return res.data || res;
  }

  /**
   * Reset password with single-use token
   */
  async resetPassword({ token, newPassword, confirmPassword }) {
    if (isMockMode()) {
      return { message: 'Password reset simulated.' };
    }

    const res = await apiClient('/auth/reset-password', {
      method: 'POST',
      body: { token, newPassword, confirmPassword }
    });
    return res.data || res;
  }

  /**
   * Verify customer email address with single-use token
   */
  async verifyEmail({ token }) {
    if (isMockMode()) {
      return { emailVerified: true };
    }

    const res = await apiClient('/auth/verify-email', {
      method: 'POST',
      body: { token }
    });
    return res.data || res;
  }

  /**
   * Resend verification email
   */
  async resendVerification({ email }) {
    if (isMockMode()) {
      return { message: 'Verification email simulated.' };
    }

    const res = await apiClient('/auth/resend-verification', {
      method: 'POST',
      body: { email }
    });
    return res.data || res;
  }

  /**
   * Send Email or Phone Verification OTP Code
   */
  async sendVerificationOtp({ target, type, purpose = 'GENERAL', checkoutSessionId = '', serviceType = '' }) {
    const res = await apiClient('/auth/verification/send-otp', {
      method: 'POST',
      body: {
        target,
        type,
        purpose,
        ...(checkoutSessionId ? { checkoutSessionId } : {}),
        ...(serviceType ? { serviceType } : {})
      }
    });
    return res.data || res;
  }

  /**
   * Verify Email or Phone OTP Code
   * Automatically stores established customer session credentials when returned
   */
  async verifyOtp({
    target,
    type,
    code,
    purpose = 'GENERAL',
    checkoutSessionId = '',
    serviceType = '',
    applicantName = '',
    contactName = '',
    applicantEmail = '',
    isThirdPartyBooking = false
  }) {
    const res = await apiClient('/auth/verification/verify-otp', {
      method: 'POST',
      body: {
        target,
        type,
        code,
        purpose,
        ...(checkoutSessionId ? { checkoutSessionId } : {}),
        ...(serviceType ? { serviceType } : {}),
        ...(applicantName ? { applicantName } : {}),
        ...(contactName ? { contactName } : {}),
        ...(applicantEmail ? { applicantEmail } : {}),
        ...(isThirdPartyBooking ? { isThirdPartyBooking } : {})
      }
    });
    const data = res.data || res;
    const accessToken = data.tokens?.accessToken || data.accessToken;
    const user = data.user;

    if (accessToken && user) {
      customerTokenStore.setAuth({ accessToken, user });
      this.setSessionActive(true);
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('auth:session-updated', { detail: { user } }));
      }
    }

    return data;
  }

  /**
   * Request Mobile OTP for customer passwordless sign-in
   */
  async requestLoginOtp(phone) {
    return this.sendVerificationOtp({
      target: phone,
      type: 'PHONE',
      purpose: 'LOGIN_OTP'
    });
  }

  /**
   * Verify Mobile OTP for customer passwordless sign-in and establish session
   */
  async verifyLoginOtp({ phone, code }) {
    return this.verifyOtp({
      target: phone,
      type: 'PHONE',
      code,
      purpose: 'LOGIN_OTP'
    });
  }

  /**
   * Check verification status of an email or phone number
   */
  async checkVerificationStatus({ target, type, verificationToken = '' }) {
    try {
      const res = await apiClient('/auth/verification/status', {
        method: 'POST',
        body: { target, type, verificationToken }
      });
      return (res.data || res).isVerified === true;
    } catch {
      return false;
    }
  }

  /**
   * Claim an unclaimed guest application to the authenticated customer account
   */
  async claimApplication({ referenceNumber, verificationKey }) {
    const res = await apiClient('/applications/claim', {
      method: 'POST',
      body: { referenceNumber, verificationKey }
    });
    return res.data || res;
  }

  async getHostedTestingStatus() {
    if (isMockMode()) {
      markHostedTestingHydrated(true);
      return { hostedTestingEnabled: false, configured: false, unlocked: false, scopedTestToken: '' };
    }
    if (this._pendingHostedTestingStatus) {
      return this._pendingHostedTestingStatus;
    }
    markHostedTestingHydrated(true);
    const statusPromise = (async () => {
      try {
        const res = await apiClient('/auth/testing/status', {
          authContext: AUTH_CONTEXTS.NONE
        });
        const data = res?.data || res || {};
        if (data.unlocked && data.scopedTestToken) {
          hostedTestTokenStore.setToken(data.scopedTestToken);
        } else if (!data.unlocked) {
          hostedTestTokenStore.clearToken();
        }
        return data;
      } finally {
        this._pendingHostedTestingStatus = null;
        setHostedTestingHydrationPromise(null);
      }
    })();
    this._pendingHostedTestingStatus = statusPromise;
    setHostedTestingHydrationPromise(statusPromise);
    return statusPromise;
  }

  async unlockHostedTesting(accessKey) {
    markHostedTestingHydrated(true);
    const res = await apiClient('/auth/testing/unlock', {
      method: 'POST',
      body: { accessKey },
      authContext: AUTH_CONTEXTS.NONE
    });
    const data = res?.data || res || {};
    if (data.unlocked && data.scopedTestToken) {
      hostedTestTokenStore.setToken(data.scopedTestToken);
    }
    return data;
  }

  async lockHostedTesting() {
    markHostedTestingHydrated(true);
    try {
      const res = await apiClient('/auth/testing/lock', {
        method: 'POST',
        body: {},
        authContext: AUTH_CONTEXTS.NONE
      });
      return res?.data || res || {};
    } finally {
      hostedTestTokenStore.clearToken();
    }
  }

  /**
   * Check if user is currently authenticated
   */
  isAuthenticated() {
    return Boolean(customerTokenStore.getToken());
  }

  /**
   * Check if a registered session exists (prevents guest checkout from making futile /auth/refresh calls)
   */
  hasSession() {
    try {
      return localStorage.getItem('nimufly_has_session') === 'true' || Boolean(customerTokenStore.getToken());
    } catch {
      return Boolean(customerTokenStore.getToken());
    }
  }

  setSessionActive(isActive) {
    try {
      if (isActive) {
        localStorage.setItem('nimufly_has_session', 'true');
      } else {
        localStorage.removeItem('nimufly_has_session');
      }
    } catch {
      // ignore
    }
  }

  /**
   * Get cached in-memory user
   */
  getCurrentUser() {
    return customerTokenStore.getUser();
  }

  /**
   * Alias for getCurrentUser for API consistency
   */
  getUser() {
    return this.getCurrentUser();
  }
}

export const authService = new AuthService();
registerHostedTestingHydrator(() => authService.getHostedTestingStatus());
export default authService;
