import React, { useState, useEffect } from 'react';
import { Building2, Plus, AlertCircle, CheckCircle2, Loader2, Save, Trash2 } from 'lucide-react';
import { hotelService } from '../../services';
import DeleteConfirmationModal from '../../components/admin/DeleteConfirmationModal';

export default function AdminHotelPage() {
  const [packages, setPackages] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState('');
  const [editing, setEditing] = useState(null);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [formData, setFormData] = useState({
    title: '',
    shortDescription: '',
    price: '',
    additionalCharges: 0,
    pricingUnit: 'PER_BOOKING',
    maxGuests: 6,
    maxRooms: 4,
    maxNights: 30,
    processingTime: '2–4 Hours',
    limitations: '',
    isConfigured: false,
    status: 'INACTIVE'
  });

  const loadPackages = async () => {
    setIsLoading(true);
    setError('');
    try {
      const list = await hotelService.getAllServices({}, { authContext: 'admin' });
      setPackages(Array.isArray(list) ? list : []);
    } catch (err) {
      setError(err?.message || 'Failed to load hotel reservation packages.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadPackages();
  }, []);

  const openEdit = (pkg) => {
    setEditing(pkg);
    setFormData({
      title: pkg.title || '',
      shortDescription: pkg.shortDescription || '',
      price: pkg.price ?? '',
      additionalCharges: pkg.additionalCharges ?? 0,
      pricingUnit: pkg.pricingUnit || 'PER_BOOKING',
      maxGuests: pkg.maxGuests ?? 6,
      maxRooms: pkg.maxRooms ?? 4,
      maxNights: pkg.maxNights ?? 30,
      processingTime: pkg.processingTime || '2–4 Hours',
      limitations: pkg.limitations || '',
      isConfigured: Boolean(pkg.isConfigured),
      status: pkg.isActive ? 'ACTIVE' : 'INACTIVE'
    });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setIsSaving(true);
    setError('');
    try {
      const payload = {
        ...formData,
        price: formData.price === '' ? undefined : Number(formData.price),
        additionalCharges: Number(formData.additionalCharges) || 0,
        maxGuests: Number(formData.maxGuests) || 6,
        maxRooms: Number(formData.maxRooms) || 4,
        maxNights: Number(formData.maxNights) || 30,
        isConfigured: formData.price !== '' && Boolean(formData.pricingUnit)
      };
      if (editing) {
        const updated = await hotelService.updateService(editing._id || editing.id, payload, { authContext: 'admin' });
        setPackages((prev) => prev.map((p) => ((p._id || p.id) === (updated._id || updated.id) ? updated : p)));
        setEditing(null);
        setBanner('Hotel package updated (changes apply to future orders only).');
      } else {
        const created = await hotelService.createService(payload, { authContext: 'admin' });
        setPackages((prev) => [created, ...prev]);
        setIsAddOpen(false);
        setBanner('Hotel package created.');
      }
    } catch (err) {
      setError(err?.message || 'Unable to save hotel service configuration.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setIsSaving(true);
    try {
      const id = deleteTarget._id || deleteTarget.id;
      await hotelService.deleteService(id, { authContext: 'admin' });
      setPackages((prev) => prev.filter((p) => (p._id || p.id) !== id));
      setDeleteTarget(null);
      setBanner('Hotel package deleted.');
    } catch (err) {
      setError(err?.message || 'Unable to delete package.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-[#082B61]">Hotel Reservation Packages</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Hotel reservation checkout remains disabled until a package is explicitly configured with price, pricing unit, and activated.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditing(null);
            setFormData({
              title: '',
              shortDescription: '',
              price: '',
              additionalCharges: 0,
              pricingUnit: 'PER_BOOKING',
              maxGuests: 6,
              maxRooms: 4,
              maxNights: 30,
              processingTime: '2–4 Hours',
              limitations: '',
              isConfigured: false,
              status: 'INACTIVE'
            });
            setIsAddOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer self-start"
        >
          <Plus size={14} />
          <span>Add Hotel Package</span>
        </button>
      </div>

      {banner && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
          <CheckCircle2 size={15} />
          <span>{banner}</span>
        </div>
      )}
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
      ) : packages.length === 0 ? (
        <div className="p-10 text-center bg-white rounded-2xl border border-slate-200 space-y-2">
          <Building2 size={30} className="text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-[#082B61]">No Hotel Reservation Packages Configured</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            By design, hotel reservation checkout is disabled until business pricing and limits are configured here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {packages.map((pkg) => (
            <div key={pkg._id || pkg.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-2xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-[#082B61]">{pkg.title}</h3>
                  <span className="text-[11px] font-mono text-slate-400">/{pkg.slug}</span>
                </div>
                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                  pkg.isConfigured && pkg.isActive
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}>
                  {pkg.isConfigured && pkg.isActive ? 'ACTIVE' : pkg.isConfigured ? 'INACTIVE' : 'UNCONFIGURED'}
                </span>
              </div>
              <div className="text-xs text-slate-600 grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                <div>Price: <strong className="text-[#082B61]">{pkg.price !== null && pkg.price !== undefined ? `₹${pkg.price}` : 'Not set'}</strong></div>
                <div>Unit: <strong className="text-[#082B61]">{pkg.pricingUnit || 'Unconfigured'}</strong></div>
                <div>Limits: {pkg.maxGuests}G / {pkg.maxRooms}R / {pkg.maxNights}N</div>
                <div>Processing: {pkg.processingTime}</div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => openEdit(pkg)}
                  className="px-3 py-1.5 rounded-lg bg-blue-50 text-[#2563EB] text-xs font-bold cursor-pointer"
                >
                  Configure
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(pkg)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {(editing || isAddOpen) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 px-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl border border-slate-200">
            <h2 className="text-base font-extrabold text-[#082B61]">
              {editing ? 'Configure Hotel Package' : 'New Hotel Package'}
            </h2>
            <form onSubmit={handleSave} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Package Title *</label>
                <input
                  type="text"
                  required
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Base Price (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={formData.price}
                    onChange={(e) => setFormData({ ...formData, price: e.target.value })}
                    placeholder="Leave blank until approved"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Pricing Unit</label>
                  <select
                    value={formData.pricingUnit}
                    onChange={(e) => setFormData({ ...formData, pricingUnit: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200"
                  >
                    <option value="PER_BOOKING">PER_BOOKING</option>
                    <option value="PER_GUEST">PER_GUEST</option>
                    <option value="PER_NIGHT">PER_NIGHT</option>
                    <option value="PER_ROOM">PER_ROOM</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Max Guests</label>
                  <input type="number" min="1" value={formData.maxGuests} onChange={(e) => setFormData({ ...formData, maxGuests: Number(e.target.value) })} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Max Rooms</label>
                  <input type="number" min="1" value={formData.maxRooms} onChange={(e) => setFormData({ ...formData, maxRooms: Number(e.target.value) })} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Max Nights</label>
                  <input type="number" min="1" value={formData.maxNights} onChange={(e) => setFormData({ ...formData, maxNights: Number(e.target.value) })} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Status</label>
                  <select value={formData.status} onChange={(e) => setFormData({ ...formData, status: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200">
                    <option value="INACTIVE">INACTIVE</option>
                    <option value="ACTIVE">ACTIVE</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Processing Time</label>
                  <input type="text" value={formData.processingTime} onChange={(e) => setFormData({ ...formData, processingTime: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
                </div>
              </div>
              <p className="text-[11px] text-slate-500">Changes apply to future orders only.</p>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => { setEditing(null); setIsAddOpen(false); }} className="px-4 py-2 rounded-lg bg-slate-100 font-bold">Cancel</button>
                <button type="submit" disabled={isSaving} className="px-4 py-2 rounded-lg bg-[#2563EB] text-white font-bold inline-flex items-center gap-1.5">
                  <Save size={13} />
                  <span>{isSaving ? 'Saving...' : 'Save Configuration'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <DeleteConfirmationModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        entityName={deleteTarget?.title || ''}
        entityType="Hotel Package"
        isDeleting={isSaving}
      />
    </div>
  );
}
