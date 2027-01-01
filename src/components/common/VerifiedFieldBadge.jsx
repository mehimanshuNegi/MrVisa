import React, { useState, useEffect, useRef } from 'react';
import { Check, CheckCircle2, ShieldCheck, X, AlertCircle } from 'lucide-react';
import { authService } from '../../services';
import { AuthButtonSpinner, SlowRequestNotice, useSlowRequestNotice } from '../auth/AuthLoadingIndicator';

function VerifiedFieldBadge({
  target = '',
  type = 'EMAIL',
  purpose = 'PROFILE_VERIFY',
  isVerified = false,
  onVerified,
  onInvalidate,
  disabled = false,
  className = ''
}) {
  const [showModal, setShowModal] = useState(false);
  const [otp, setOtp] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const inFlightRef = useRef(false);
  const isSlowRequest = useSlowRequestNotice(isSending || isVerifying, 3000);

  // Format validation
  const isValidFormat = React.useMemo(() => {
    if (!target || !target.trim()) return false;
    if (type === 'EMAIL') {
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target.trim());
    }
    const digits = target.replace(/\D/g, '');
    return digits.length >= 8 && digits.length <= 15;
  }, [target, type]);

  // Invalidate previous verification whenever the target value is modified
  const prevTargetRef = React.useRef(target);
  useEffect(() => {
    if (prevTargetRef.current !== target) {
      prevTargetRef.current = target;
      if (isVerified && typeof onInvalidate === 'function') {
        onInvalidate();
      }
    }
  }, [target, isVerified, onInvalidate]);

  // Cooldown timer tick
  useEffect(() => {
    if (cooldown <= 0) return;
    const interval = setInterval(() => {
      setCooldown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [cooldown]);

  const handleSendOtp = async () => {
    if (!isValidFormat || disabled || inFlightRef.current) return;
    inFlightRef.current = true;
    setIsSending(true);
    setErrorMsg('');
    setSuccessMsg('');
    // Show immediate modal feedback instead of leaving the user waiting on the inline badge
    setShowModal(true);

    try {
      const res = await authService.sendVerificationOtp({
        target: target.trim(),
        type,
        purpose
      });
      setSuccessMsg(res.message || 'Verification code sent!');
      setCooldown(res.cooldownSeconds || 60);
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        err?.data?.message ||
        err?.message ||
        'Failed to send verification code. Please try again.';
      setErrorMsg(msg);
    } finally {
      inFlightRef.current = false;
      setIsSending(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    if (e) e.preventDefault();
    if (inFlightRef.current) return;
    const cleanOtp = otp.replace(/\D/g, '').trim();
    if (cleanOtp.length !== 6) {
      setErrorMsg('Please enter the 6-digit verification code.');
      return;
    }

    inFlightRef.current = true;
    setIsVerifying(true);
    setErrorMsg('');

    try {
      const res = await authService.verifyOtp({
        target: target.trim(),
        type,
        purpose,
        code: cleanOtp
      });

      if (res.isVerified) {
        setShowModal(false);
        setOtp('');
        if (typeof onVerified === 'function') {
          onVerified({
            target: target.trim(),
            verificationToken: res.verificationToken
          });
        }
      }
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        err?.data?.message ||
        err?.message ||
        'Verification failed. Please check the code.';
      setErrorMsg(msg);
    } finally {
      inFlightRef.current = false;
      setIsVerifying(false);
    }
  };

  // If already verified, show green checkmark
  if (isVerified && isValidFormat) {
    return (
      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold shadow-2xs ${className}`}>
        <Check size={12} strokeWidth={3} className="text-emerald-600" />
        <span>Verified</span>
      </span>
    );
  }

  // If invalid or empty, don't show verify trigger
  if (!isValidFormat) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        aria-busy={isSending}
        disabled={disabled || isSending}
        onClick={handleSendOtp}
        className={`inline-flex items-center justify-center gap-1 min-w-[78px] px-2.5 py-0.5 rounded-full border text-[11px] font-bold transition-colors ${
          isSending
            ? 'bg-[#2563EB] text-white border-[#2563EB] cursor-wait'
            : 'bg-blue-50 hover:bg-blue-100 text-[#2563EB] border-blue-200/80 cursor-pointer disabled:opacity-50'
        } ${className}`}
        title={`Verify ${type === 'EMAIL' ? 'Email' : 'Phone'}`}
      >
        {isSending ? (
          <>
            <AuthButtonSpinner className="w-3 h-3" />
            <span>Sending code...</span>
          </>
        ) : (
          <>
            <ShieldCheck size={12} />
            <span>Verify</span>
          </>
        )}
      </button>

      {/* Verification OTP Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-slate-200 relative text-left">
            <button
              type="button"
              onClick={() => {
                setShowModal(false);
                setErrorMsg('');
              }}
              className="absolute right-4 top-4 p-1 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition cursor-pointer"
            >
              <X size={16} />
            </button>

            <div className="w-10 h-10 rounded-2xl bg-blue-50 text-[#2563EB] flex items-center justify-center mb-3">
              <ShieldCheck size={22} />
            </div>

            <h3 className="text-lg font-black text-[#082B61] tracking-tight">
              Verify {type === 'EMAIL' ? 'Email Address' : 'Phone Number'}
            </h3>
            <p className="text-xs text-slate-500 font-medium mt-1">
              Enter the 6-digit code sent to <strong className="text-[#082B61]">{target}</strong>.
            </p>

            {isSending && !errorMsg && (
              <div className="mt-3 p-2.5 rounded-xl bg-blue-50 text-[#2563EB] text-xs font-semibold border border-blue-100 flex items-center gap-2">
                <AuthButtonSpinner className="w-3.5 h-3.5" tone="brand" />
                <span>Sending code...</span>
              </div>
            )}

            {!isSending && successMsg && !errorMsg && (
              <div className="mt-3 p-2.5 rounded-xl bg-blue-50 text-blue-700 text-xs font-semibold border border-blue-100 flex items-center gap-2">
                <CheckCircle2 size={14} className="flex-shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            {errorMsg && (
              <div className="mt-3 p-2.5 rounded-xl bg-red-50 text-red-700 text-xs font-semibold border border-red-200 flex items-start gap-2">
                <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
                <span className="leading-snug">{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleVerifyOtp} className="mt-4 space-y-4">
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  6-Digit Verification Code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  disabled={isVerifying}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  autoFocus
                  className="w-full h-12 text-center text-xl font-black tracking-widest bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:border-[#2563EB] focus:ring-2 focus:ring-blue-100 outline-none text-[#082B61] transition-colors disabled:opacity-60"
                />
              </div>

              <div className="flex items-center justify-between text-xs">
                {cooldown > 0 ? (
                  <span className="text-slate-400 font-medium">Resend code in {cooldown}s</span>
                ) : (
                  <button
                    type="button"
                    onClick={handleSendOtp}
                    disabled={isSending}
                    className="text-[#2563EB] hover:underline font-bold cursor-pointer"
                  >
                    Resend Code
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={isVerifying}
                  onClick={() => setShowModal(false)}
                  className="flex-1 min-h-[38px] py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  aria-busy={isVerifying}
                  disabled={isVerifying || isSending || otp.length !== 6}
                  className={`flex-1 min-h-[38px] py-2.5 rounded-xl bg-[#2563EB] text-white text-xs font-bold transition-colors flex items-center justify-center gap-1.5 shadow-sm ${
                    isVerifying
                      ? 'cursor-wait'
                      : 'hover:bg-[#1D4ED8] disabled:opacity-50 cursor-pointer'
                  }`}
                >
                  {isVerifying ? (
                    <>
                      <AuthButtonSpinner className="w-3.5 h-3.5" />
                      <span>Verifying email...</span>
                    </>
                  ) : (
                    <span>Confirm & Verify</span>
                  )}
                </button>
              </div>
              <SlowRequestNotice show={isSlowRequest} />
            </form>
          </div>
        </div>
      )}
    </>
  );
}

export default React.memo(VerifiedFieldBadge);
