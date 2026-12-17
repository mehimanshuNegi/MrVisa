import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { KeyRound, Lock, ShieldCheck, AlertCircle, CheckCircle2, ArrowRight, Loader2 } from 'lucide-react';
import { authService } from '../../services';
import { useAuth } from '../../context/AuthContext';

export default function HostedTestingAccessPage() {
  const { hostedTestingStatus, refreshHostedTestingStatus } = useAuth();
  const [accessKey, setAccessKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const enabled = Boolean(hostedTestingStatus?.hostedTestingEnabled);
  const configured = Boolean(hostedTestingStatus?.configured);
  const unlocked = Boolean(hostedTestingStatus?.unlocked);

  const handleUnlock = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!accessKey.trim()) {
      setError('Please enter the private testing access key.');
      return;
    }
    setSubmitting(true);
    try {
      await authService.unlockHostedTesting(accessKey.trim());
      setAccessKey('');
      await refreshHostedTestingStatus();
      setNotice('Hosted testing access activated for this browser session.');
    } catch (err) {
      setError(err?.message || 'Unable to verify testing access key.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLock = async () => {
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      await authService.lockHostedTesting();
      await refreshHostedTestingStatus();
      setNotice('Hosted testing session locked.');
    } catch (err) {
      setError(err?.message || 'Failed to clear testing session.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[75vh] bg-[#F8FAFC] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-blue-50 text-[#082B61] flex items-center justify-center">
            <KeyRound size={20} />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-[#082B61]">Hosted Testing Access</h1>
            <p className="text-xs text-slate-500">Private owner verification gate</p>
          </div>
        </div>

        {!enabled && (
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1.5">
            <p className="font-bold text-[#082B61]">Restricted Testing Inactive</p>
            <p>Private hosted testing mode is currently disabled on this server.</p>
          </div>
        )}

        {enabled && !configured && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-800 space-y-1">
            <p className="font-bold">Configuration Incomplete</p>
            <p>Hosted testing mode is enabled on the backend without full access credentials or phone allowlist.</p>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700 flex items-start gap-2">
            <AlertCircle size={15} className="mt-0.5 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-700 flex items-start gap-2">
            <CheckCircle2 size={15} className="mt-0.5 flex-shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {enabled && configured && (
          unlocked ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2.5">
                <ShieldCheck size={17} className="text-emerald-600 mt-0.5 flex-shrink-0" />
                <div>
                  <p className="font-bold">Testing Session Active</p>
                  <p className="mt-0.5">
                    Restricted test checkouts, draft saving, and allowlisted OTP simulation are enabled for this browser session.
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <Link
                  to="/visa"
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-[#082B61] hover:bg-[#0c397f] text-white text-xs font-bold transition-colors"
                >
                  <span>Open Visa Flow</span>
                  <ArrowRight size={14} />
                </Link>
                <button
                  type="button"
                  onClick={handleLock}
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                >
                  {submitting ? <Loader2 size={14} className="animate-spin" /> : <Lock size={14} />}
                  <span>Lock Session</span>
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleUnlock} className="space-y-4">
              <div>
                <label htmlFor="hosted-test-access-key" className="block text-xs font-bold text-[#082B61] mb-1.5">
                  Private Access Key
                </label>
                <input
                  id="hosted-test-access-key"
                  type="password"
                  autoComplete="off"
                  value={accessKey}
                  onChange={(e) => setAccessKey(e.target.value)}
                  placeholder="Enter server-configured testing key"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:border-[#2563EB] focus:outline-none text-sm text-[#082B61]"
                  disabled={submitting}
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-[#082B61] hover:bg-[#0c397f] text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
              >
                {submitting && <Loader2 size={14} className="animate-spin" />}
                <span>Activate Testing Session</span>
              </button>
            </form>
          )
        )}

        <div className="pt-2 border-t border-slate-100 text-center">
          <Link to="/" className="text-xs font-semibold text-slate-500 hover:text-[#082B61]">
            Return to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
