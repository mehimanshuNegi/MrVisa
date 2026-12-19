import React, { useMemo, useState } from 'react';
import { X, Eye, CheckCircle2, FileText } from 'lucide-react';
import {
  normalizeDocumentationField,
  buildFieldLookupMap,
  isFieldVisible,
  isFieldRequired
} from '../../utils/documentationEngine';
import DynamicFieldRenderer from '../documentation/DynamicFieldRenderer';

export default function CustomerFormPreviewModal({
  isOpen,
  onClose,
  serviceTitle = 'Documentation Service',
  requirements = [],
  sections = []
}) {
  const [previewDetails, setPreviewDetails] = useState({});
  const [activeTab, setActiveTab] = useState('step1');

  const normalizedFields = useMemo(
    () =>
      (Array.isArray(requirements) ? requirements : [])
        .map((r, i) => normalizeDocumentationField(r, i))
        .filter((f) => f.isActive !== false)
        .sort((a, b) => (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0)),
    [requirements]
  );

  const fieldMap = useMemo(() => buildFieldLookupMap(normalizedFields), [normalizedFields]);

  const { visibleDetails, visibleDocs, requiredMap } = useMemo(() => {
    const det = [];
    const docs = [];
    const reqs = {};
    for (const f of normalizedFields) {
      if (!isFieldVisible(f, previewDetails, fieldMap)) continue;
      reqs[f.fieldId] = isFieldRequired(f, previewDetails, fieldMap);
      if (f.inputType === 'file') {
        docs.push(f);
      } else if (f.inputType === 'text-or-file') {
        det.push(f);
        docs.push(f);
      } else {
        det.push(f);
      }
    }
    return { visibleDetails: det, visibleDocs: docs, requiredMap: reqs };
  }, [normalizedFields, previewDetails, fieldMap]);

  if (!isOpen) return null;

  const grouped = new Map();
  const orderMap = new Map((sections || []).map((s, idx) => [s.name, s.order ?? idx + 1]));
  for (const f of visibleDetails) {
    const sec = f.section || f.category || 'Application Details';
    if (!grouped.has(sec)) grouped.set(sec, []);
    grouped.get(sec).push(f);
  }
  const orderedGroups = Array.from(grouped.entries()).sort(
    (a, b) => (orderMap.get(a[0]) ?? 999) - (orderMap.get(b[0]) ?? 999)
  );

  return (
    <div className="fixed inset-0 z-[70] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col shadow-2xl border border-slate-200">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-blue-100 text-[#2563EB] flex items-center justify-center">
              <Eye size={16} />
            </div>
            <div>
              <h3 className="text-sm font-black text-[#082B61]">Interactive Customer Form Preview</h3>
              <p className="text-[11px] text-slate-500">
                {serviceTitle} • Test conditional fields & required indicators before publishing
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-6 pt-3 pb-2 border-b border-slate-100 flex items-center gap-2 bg-white">
          <button
            type="button"
            onClick={() => setActiveTab('step1')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
              activeTab === 'step1' ? 'bg-[#082B61] text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            Step 1: Application Details ({visibleDetails.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('step2')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
              activeTab === 'step2' ? 'bg-[#082B61] text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            Step 2: Supporting Documents ({visibleDocs.length})
          </button>
          <button
            type="button"
            onClick={() => setPreviewDetails({})}
            className="ml-auto text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
          >
            Reset Inputs
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6 flex-1 bg-[#F8FAFC]">
          {activeTab === 'step1' ? (
            orderedGroups.length === 0 ? (
              <p className="text-center text-xs text-slate-500 py-8">No active detail fields visible.</p>
            ) : (
              orderedGroups.map(([sec, fields]) => (
                <div key={sec} className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 border-b border-slate-100 pb-1.5">
                    {sec}
                  </h4>
                  {fields.map((f) => (
                    <DynamicFieldRenderer
                      key={f.fieldId}
                      field={f}
                      value={previewDetails[f.fieldId]}
                      onChange={(val) => setPreviewDetails((prev) => ({ ...prev, [f.fieldId]: val }))}
                      requiredNow={Boolean(requiredMap[f.fieldId])}
                      allDetails={previewDetails}
                    />
                  ))}
                </div>
              ))
            )
          ) : visibleDocs.length === 0 ? (
            <p className="text-center text-xs text-slate-500 py-8">No supporting documents visible for the current selections.</p>
          ) : (
            <div className="space-y-2.5">
              {visibleDocs.map((doc) => (
                <div
                  key={doc.fieldId}
                  className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-2.5">
                    <FileText size={16} className="text-[#2563EB] mt-0.5 shrink-0" />
                    <div>
                      <p className="text-sm font-bold text-[#082B61]">
                        {doc.title}
                        {requiredMap[doc.fieldId] && <span className="text-red-500 ml-0.5">*</span>}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {(doc.acceptedFormats || ['PDF', 'JPG', 'PNG']).join(', ')} • Max {doc.maxSizeMb || 25} MB
                      </p>
                    </div>
                  </div>
                  <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-100 text-slate-600">
                    {requiredMap[doc.fieldId] ? 'Required' : 'Optional'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 bg-white flex items-center justify-between text-xs text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 size={14} className="text-emerald-600" />
            <span>Dynamic rule engine active — change selections in Step 1 to see conditional updates</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-[#082B61] text-white font-bold cursor-pointer"
          >
            Close Preview
          </button>
        </div>
      </div>
    </div>
  );
}
