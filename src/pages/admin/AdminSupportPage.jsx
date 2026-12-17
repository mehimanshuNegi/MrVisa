import React, { useState, useEffect } from 'react';
import { MessageSquare, Search, CheckCircle2, AlertCircle, Loader2, Save, Mail } from 'lucide-react';
import { supportService } from '../../services';

const STATUS_OPTIONS = ['NEW', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'];

export default function AdminSupportPage() {
  const [requests, setRequests] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selected, setSelected] = useState(null);
  const [editStatus, setEditStatus] = useState('NEW');
  const [editNotes, setEditNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  const loadRequests = async () => {
    setIsLoading(true);
    setError('');
    try {
      const res = await supportService.getAllRequests({
        status: statusFilter,
        query: searchQuery.trim() || undefined
      }, { authContext: 'admin' });
      setRequests(Array.isArray(res?.items) ? res.items : []);
    } catch (err) {
      setError(err?.message || 'Failed to load support inquiries.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadRequests();
  }, [statusFilter]);

  const handleSaveUpdate = async (e) => {
    e.preventDefault();
    if (!selected) return;
    setIsSaving(true);
    setError('');
    try {
      const updated = await supportService.updateRequest(selected._id || selected.id, {
        status: editStatus,
        adminNotes: editNotes
      }, { authContext: 'admin' });
      setRequests((prev) => prev.map((r) => ((r._id || r.id) === (updated._id || updated.id) ? updated : r)));
      setSelected(null);
    } catch (err) {
      setError(err?.message || 'Failed to update support ticket.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-[#082B61]">Travel Support & Contact Inquiries</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Track customer questions, visa guidance requests, and order escalation notes.
          </p>
        </div>
      </div>

      <div className="bg-white p-3 rounded-xl border border-slate-200 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') loadRequests(); }}
            placeholder="Search SUP-ref, email, or subject..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 text-xs"
          />
        </div>
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-bold text-[#082B61]"
          >
            <option value="ALL">All Statuses</option>
            {STATUS_OPTIONS.map((st) => <option key={st} value={st}>{st}</option>)}
          </select>
          <button
            type="button"
            onClick={loadRequests}
            className="px-3 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-bold cursor-pointer"
          >
            Search
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
          <AlertCircle size={15} />
          <span>{error}</span>
        </div>
      )}

      {isLoading ? (
        <div className="p-12 text-center bg-white rounded-2xl border border-slate-200">
          <Loader2 size={24} className="animate-spin text-[#2563EB] mx-auto" />
        </div>
      ) : requests.length === 0 ? (
        <div className="p-10 text-center bg-white rounded-2xl border border-slate-200 space-y-2">
          <MessageSquare size={28} className="text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-[#082B61]">No Support Inquiries Found</h3>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-400">
                <th className="py-2.5 px-3.5">Reference</th>
                <th className="py-2.5 px-3.5">Customer</th>
                <th className="py-2.5 px-3.5">Topic / Ref</th>
                <th className="py-2.5 px-3.5">Email Notice</th>
                <th className="py-2.5 px-3.5">Status</th>
                <th className="py-2.5 px-3.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {requests.map((item) => (
                <tr key={item._id || item.id} className="hover:bg-slate-50">
                  <td className="py-3 px-3.5 font-mono font-bold text-[#2563EB]">{item.referenceNumber}</td>
                  <td className="py-3 px-3.5">
                    <div className="font-bold text-[#082B61]">{item.name}</div>
                    <div className="text-[11px] text-slate-500">{item.email} {item.phone ? `• ${item.phone}` : ''}</div>
                  </td>
                  <td className="py-3 px-3.5">
                    <div className="font-semibold text-[#082B61]">{item.category}</div>
                    {item.applicationRef && <span className="text-[10px] font-mono text-slate-500">{item.applicationRef}</span>}
                  </td>
                  <td className="py-3 px-3.5">
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                      <Mail size={11} /> {item.emailNotificationStatus || 'UNAVAILABLE'}
                    </span>
                  </td>
                  <td className="py-3 px-3.5">
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                      {item.status}
                    </span>
                  </td>
                  <td className="py-3 px-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setSelected(item);
                        setEditStatus(item.status || 'NEW');
                        setEditNotes(item.adminNotes || '');
                      }}
                      className="px-3 py-1 rounded-lg bg-blue-50 text-[#2563EB] font-bold cursor-pointer"
                    >
                      Review
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 px-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl border border-slate-200">
            <h2 className="text-base font-extrabold text-[#082B61]">{selected.referenceNumber} — Support Ticket</h2>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
              <div><strong>From:</strong> {selected.name} ({selected.email})</div>
              {selected.applicationRef && <div><strong>Order Ref:</strong> {selected.applicationRef}</div>}
              <p className="pt-1 text-slate-900 whitespace-pre-wrap">{selected.message}</p>
            </div>
            <form onSubmit={handleSaveUpdate} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Status</label>
                <select value={editStatus} onChange={(e) => setEditStatus(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 font-bold">
                  {STATUS_OPTIONS.map((st) => <option key={st} value={st}>{st}</option>)}
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Admin Resolution Notes</label>
                <textarea rows={3} value={editNotes} onChange={(e) => setEditNotes(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setSelected(null)} className="px-4 py-2 rounded-lg bg-slate-100 font-bold">Close</button>
                <button type="submit" disabled={isSaving} className="px-4 py-2 rounded-lg bg-[#2563EB] text-white font-bold inline-flex items-center gap-1.5">
                  <Save size={13} />
                  <span>{isSaving ? 'Saving...' : 'Update Ticket'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
