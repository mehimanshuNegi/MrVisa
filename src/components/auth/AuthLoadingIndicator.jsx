import React, { useEffect, useState } from 'react';

/**
 * Lightweight pure-CSS circular loading spinner for authentication buttons.
 * Respects `prefers-reduced-motion` via Tailwind `motion-reduce:animate-none`.
 */
export function AuthButtonSpinner({ className = 'w-4 h-4', tone = 'light' }) {
  const colorClasses =
    tone === 'brand'
      ? 'border-[#2563EB]/25 border-t-[#2563EB]'
      : 'border-white/35 border-t-white';

  return (
    <span
      aria-hidden="true"
      className={`inline-block rounded-full border-2 flex-shrink-0 animate-spin motion-reduce:animate-none ${colorClasses} ${className}`}
    />
  );
}

/**
 * Tracks whether an active async request has exceeded `delayMs` (default 3 seconds).
 * Resets immediately when `isActive` becomes false.
 */
export function useSlowRequestNotice(isActive, delayMs = 3000) {
  const [isSlow, setIsSlow] = useState(false);

  useEffect(() => {
    if (!isActive) {
      setIsSlow(false);
      return undefined;
    }
    const timer = setTimeout(() => {
      setIsSlow(true);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [isActive, delayMs]);

  return isActive && isSlow;
}

/**
 * Subtle non-intrusive notice shown only when an auth request exceeds 3 seconds.
 */
export function SlowRequestNotice({ show, className = '' }) {
  if (!show) return null;
  return (
    <p
      role="status"
      aria-live="polite"
      className={`text-[11px] font-medium text-slate-500 text-center mt-2 ${className}`}
    >
      This is taking a little longer than usual.
    </p>
  );
}
