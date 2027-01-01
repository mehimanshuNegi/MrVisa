import React, { useEffect, useRef, useState } from 'react';
import { Loader2, AlertCircle, RefreshCw } from 'lucide-react';

// Module-level GSI singleton guard so google.accounts.id.initialize() runs AT MOST ONCE per clientId
// across re-renders, input changes, OTP countdown ticks, StrictMode double-mounts, and route switches.
let gsiInitializedClientId = '';
let activeGsiCallbacks = {
  owner: null,
  onSuccess: null,
  onError: null
};

function handleGlobalGsiCredential(response) {
  if (!response || !response.credential) {
    activeGsiCallbacks.onError?.(new Error('No Google credential returned. Sign-in cancelled.'));
    return;
  }
  activeGsiCallbacks.onSuccess?.(response.credential);
}

function GoogleSignInButton({
  onSuccess,
  onError,
  isLoading = false,
  disabled = false,
  text = 'continue_with', // 'signin_with' | 'signup_with' | 'continue_with'
  showDivider = true,
  dividerText = 'or continue with email'
}) {
  const containerRef = useRef(null);
  const instanceIdRef = useRef(Symbol('gsi-instance'));
  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);
  const [scriptLoaded, setScriptLoaded] = useState(() => Boolean(window.google?.accounts?.id));
  const [loadError, setLoadError] = useState(null);

  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
  const isDummyClient = !clientId || clientId.includes('your-google-oauth-client-id');
  const isConfigured = !isDummyClient;

  // Keep latest callbacks bound strictly to the currently mounted instance without re-initializing GSI
  useEffect(() => {
    const owner = instanceIdRef.current;
    onSuccessRef.current = onSuccess;
    onErrorRef.current = onError;
    activeGsiCallbacks.owner = owner;
    activeGsiCallbacks.onSuccess = (cred) => onSuccessRef.current?.(cred);
    activeGsiCallbacks.onError = (err) => onErrorRef.current?.(err);
    return () => {
      if (activeGsiCallbacks.owner === owner) {
        activeGsiCallbacks = { owner: null, onSuccess: null, onError: null };
      }
    };
  }, [onSuccess, onError]);

  // Load official Google Identity Services script once with proper listener cleanup
  useEffect(() => {
    if (isDummyClient) return undefined;

    if (window.google?.accounts?.id) {
      setScriptLoaded(true);
      return undefined;
    }

    const handleLoad = () => setScriptLoaded(true);
    const handleError = () => {
      setLoadError('Failed to load Google Identity Services. Check network connectivity or ad blocker.');
    };

    const existingScript = document.getElementById('google-gsi-script');
    if (existingScript) {
      existingScript.addEventListener('load', handleLoad);
      existingScript.addEventListener('error', handleError);
      return () => {
        existingScript.removeEventListener('load', handleLoad);
        existingScript.removeEventListener('error', handleError);
      };
    }

    const script = document.createElement('script');
    script.id = 'google-gsi-script';
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.addEventListener('load', handleLoad);
    script.addEventListener('error', handleError);
    document.head.appendChild(script);

    return () => {
      script.removeEventListener('load', handleLoad);
      script.removeEventListener('error', handleError);
    };
  }, [isDummyClient]);

  // Initialize GSI once per clientId, then render official button only when script/variant changes
  useEffect(() => {
    if (!scriptLoaded || !containerRef.current || isDummyClient || !window.google?.accounts?.id) return;

    try {
      if (gsiInitializedClientId !== clientId) {
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: handleGlobalGsiCredential,
          auto_select: false,
          cancel_on_tap_outside: true
        });
        gsiInitializedClientId = clientId;
      }

      containerRef.current.innerHTML = '';
      window.google.accounts.id.renderButton(containerRef.current, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text,
        shape: 'rectangular',
        logo_alignment: 'left',
        width: 360
      });
    } catch (err) {
      console.warn('Google Identity Services render error:', err);
      setLoadError('Unable to render Google Sign-In button: ' + err.message);
    }
  }, [scriptLoaded, clientId, text, isDummyClient]);

  return (
    <div className="w-full space-y-4">
      {/* 1. Unconfigured Environment Warning */}
      {!isConfigured && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-900 shadow-sm">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={16} className="mt-0.5 flex-shrink-0 text-amber-600" />
            <div className="space-y-1">
              <p className="font-bold">Google Sign-In Configuration Required</p>
              <p className="text-[11px] leading-relaxed text-amber-800">
                To enable Google authentication, configure <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-amber-900 font-bold">VITE_GOOGLE_CLIENT_ID</code> in your frontend <code className="font-mono">.env</code> file.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 2. Script Load Error Alert */}
      {loadError && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle size={15} className="text-red-600 flex-shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="flex items-center gap-1 font-bold text-red-700 hover:text-red-900 text-[11px] underline cursor-pointer"
          >
            <RefreshCw size={12} />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* 3. Official Google Button or Branded Loading Placeholder */}
      {isConfigured && !loadError && (
        <div className="relative w-full">
          <div
            ref={containerRef}
            className={`w-full flex justify-center min-h-[44px] transition-opacity duration-150 ${
              isLoading || disabled || !scriptLoaded ? 'pointer-events-none opacity-50' : 'opacity-100'
            }`}
          />

          {(isLoading || !scriptLoaded) && (
            <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-white/95 border border-slate-200 py-2.5 px-4 shadow-sm text-xs font-bold text-[#082B61]">
              <div className="flex items-center gap-2.5">
                <Loader2 size={16} className="animate-spin text-[#2563EB]" />
                <span>
                  {isLoading ? 'Authenticating with Google...' : 'Loading Google Identity...'}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. Divider */}
      {showDivider && (
        <div className="relative my-3">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-slate-200" />
          </div>
          <div className="relative flex justify-center text-xs">
            <span className="bg-white px-3 text-slate-400 font-medium tracking-wide">
              {dividerText}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export default React.memo(GoogleSignInButton);
