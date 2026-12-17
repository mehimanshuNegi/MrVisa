import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { authService, customerTokenStore } from '../services';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => customerTokenStore.getUser());
  const [isAuthenticated, setIsAuthenticated] = useState(() => authService.isAuthenticated());
  const [isLoading, setIsLoading] = useState(true);
  const [hostedTestingStatus, setHostedTestingStatus] = useState({
    hostedTestingEnabled: false,
    configured: false,
    unlocked: false
  });
  const initPromiseRef = useRef(null);

  const refreshHostedTestingStatus = useCallback(async () => {
    try {
      const status = await authService.getHostedTestingStatus();
      setHostedTestingStatus({
        hostedTestingEnabled: Boolean(status?.hostedTestingEnabled),
        configured: Boolean(status?.configured),
        unlocked: Boolean(status?.unlocked)
      });
      return status;
    } catch {
      return { hostedTestingEnabled: false, configured: false, unlocked: false };
    }
  }, []);

  // Initialize session on app load using secure HttpOnly cookie
  const initializeAuth = useCallback(async ({ manageLoading = true } = {}) => {
    if (initPromiseRef.current) {
      return initPromiseRef.current;
    }

    initPromiseRef.current = (async () => {
      // If client is an unauthenticated guest (no session indicator), do not attempt unauthenticated /auth/refresh calls
      if (!authService.hasSession()) {
        setUser(null);
        setIsAuthenticated(false);
        if (manageLoading) {
          setIsLoading(false);
        }
        return;
      }

      try {
        // Attempt silent session refresh via HttpOnly cookie
        const refreshed = customerTokenStore.getToken()
          ? true
          : await authService.refreshSession();
        if (refreshed) {
          const profile = await authService.getMe();
          setUser(profile);
          setIsAuthenticated(true);
        } else {
          setUser(null);
          setIsAuthenticated(false);
        }
      } catch {
        setUser(null);
        setIsAuthenticated(false);
      } finally {
        if (manageLoading) {
          setIsLoading(false);
        }
        initPromiseRef.current = null;
      }
    })();

    return initPromiseRef.current;
  }, []);

  useEffect(() => {
    let active = true;
    const bootAuthAndTesting = async () => {
      try {
        await Promise.allSettled([
          initializeAuth({ manageLoading: false }),
          refreshHostedTestingStatus()
        ]);
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    };
    bootAuthAndTesting();

    // Listen to 401 session expiration & automatic OTP session updates
    const handleAuthExpired = () => {
      setUser(null);
      setIsAuthenticated(false);
    };

    const handleSessionUpdated = (event) => {
      const nextUser = event?.detail?.user || customerTokenStore.getUser();
      if (nextUser) {
        setUser(nextUser);
        setIsAuthenticated(true);
        setIsLoading(false);
      }
    };

    const handleStorageSync = (event) => {
      if (event?.key !== 'nimufly_has_session') return;
      if (event.newValue !== 'true') {
        customerTokenStore.clearAuth();
        setUser(null);
        setIsAuthenticated(false);
      } else if (!customerTokenStore.getToken()) {
        initializeAuth();
      }
    };

    window.addEventListener('auth:expired', handleAuthExpired);
    window.addEventListener('auth:session-updated', handleSessionUpdated);
    window.addEventListener('storage', handleStorageSync);
    return () => {
      active = false;
      window.removeEventListener('auth:expired', handleAuthExpired);
      window.removeEventListener('auth:session-updated', handleSessionUpdated);
      window.removeEventListener('storage', handleStorageSync);
    };
  }, [initializeAuth, refreshHostedTestingStatus]);

  const login = async ({ email, password }) => {
    const res = await authService.login({ email, password });
    const loggedUser = res?.data?.user || res?.user;
    setUser(loggedUser);
    setIsAuthenticated(true);
    return res;
  };

  const loginWithGoogle = async ({ idToken, credential }) => {
    const res = await authService.loginWithGoogle({ idToken, credential });
    const loggedUser = res?.data?.user || res?.user;
    setUser(loggedUser);
    setIsAuthenticated(true);
    return res;
  };

  const linkGoogleAccount = async ({ idToken, credential }) => {
    const res = await authService.linkGoogleAccount({ idToken, credential });
    const updatedUser = res?.data?.user || res?.user;
    if (updatedUser) {
      setUser(updatedUser);
    }
    return res;
  };

  const register = async (formData) => {
    const res = await authService.register(formData);
    const registeredUser = res?.data?.user || res?.user;
    setUser(registeredUser);
    setIsAuthenticated(true);
    return res;
  };

  const logout = async () => {
    try {
      await authService.logout();
    } finally {
      setUser(null);
      setIsAuthenticated(false);
    }
  };

  const refreshProfile = async () => {
    try {
      const profile = await authService.getMe();
      setUser(profile);
      return profile;
    } catch (err) {
      console.warn('Failed to refresh customer profile:', err);
      return null;
    }
  };

  const claimApplication = async ({ referenceNumber, verificationKey }) => {
    return authService.claimApplication({ referenceNumber, verificationKey });
  };

  const requestLoginOtp = async (phone) => {
    return authService.requestLoginOtp(phone);
  };

  const verifyLoginOtp = async ({ phone, code }) => {
    const res = await authService.verifyLoginOtp({ phone, code });
    const loggedUser = res?.user || customerTokenStore.getUser();
    if (loggedUser) {
      setUser(loggedUser);
      setIsAuthenticated(true);
    }
    return res;
  };

  const value = {
    user,
    isAuthenticated,
    isLoading,
    login,
    loginWithGoogle,
    linkGoogleAccount,
    register,
    logout,
    refreshProfile,
    claimApplication,
    requestLoginOtp,
    verifyLoginOtp,
    hostedTestingStatus,
    refreshHostedTestingStatus
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

export default AuthContext;
