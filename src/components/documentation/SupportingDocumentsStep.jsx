import React, { useRef, useState } from 'react';
import {
  Upload,
  Eye,
  Trash2,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  FileText
} from 'lucide-react';
import { documentService } from '../../services/documentService';
import { getSafePhotoUploadErrorMessage } from '../../utils/photoUploadError';

function formatBytes(bytes = 0) {
  const num = Number(bytes) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${Math.round(num / 1024)} KB`;
  return `${(num / (1024 * 1024)).toFixed(1)} MB`;
}

function getSafeUploadErrorMessage(err) {
  const status = typeof err?.status === 'number' ? err.status : null;
  const rawMsg = String(err?.data?.message || err?.message || '').trim();
  if (status === 413 || /exceeds.*limit|too large|max.*mb/i.test(rawMsg)) {
    return rawMsg && rawMsg.length < 160
      ? rawMsg
      : 'Selected file exceeds the maximum allowed size limit.';
  }
  if (status === 400 && /format|signature|corrupt|invalid|malicious|pdf|jpg|png/i.test(rawMsg)) {
    return rawMsg;
  }
  if (status === 503) {
    return 'Secure document storage is temporarily unavailable. Please retry.';
  }
  if (status === 0 || /failed to fetch|network/i.test(rawMsg)) {
    return 'Connection interrupted while uploading document. Please retry.';
  }
  return getSafePhotoUploadErrorMessage(err);
}

function DocumentUploadCard({
  field,
  requiredNow,
  uploadedDoc,
  textProvidedForHybrid,
  isUploading,
  error,
  onSelectFile,
  onPreview,
  onRemove
}) {
  const inputRef = useRef(null);
  const formats = Array.isArray(field.acceptedFormats) && field.acceptedFormats.length > 0
    ? field.acceptedFormats
    : ['PDF', 'JPG', 'JPEG', 'PNG'];
  const maxMb = Number(field.maxSizeMb) || 25;
  const acceptAttr = formats
    .map((f) => {
      const up = f.toUpperCase();
      if (up === 'PDF') return '.pdf,application/pdf';
      if (up === 'JPG' || up === 'JPEG') return '.jpg,.jpeg,image/jpeg';
      if (up === 'PNG') return '.png,image/png';
      if (up === 'WEBP') return '.webp,image/webp';
      if (up === 'DOCX' || up === 'DOC') return '.doc,.docx';
      return `.${f.toLowerCase()}`;
    })
    .join(',');

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) onSelectFile(field, file);
  };

  const isCompleted = Boolean(uploadedDoc && (uploadedDoc.storageKey || uploadedDoc.documentId));

  return (
    <div
      className={`p-4 sm:p-5 rounded-2xl border transition-colors bg-white ${
        error
          ? 'border-red-300 bg-red-50/20'
          : isCompleted
            ? 'border-emerald-200 bg-emerald-50/15'
            : 'border-slate-200'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14.5px] font-bold text-[#082B61]">
              {field.title}
              {requiredNow && !textProvidedForHybrid && (
                <span className="text-red-500 ml-0.5" aria-hidden="true">*</span>
              )}
            </h3>
            {isCompleted && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                <CheckCircle2 size={14} />
                <span>Uploaded</span>
              </span>
            )}
          </div>

          {(field.helpText || field.description) && (
            <p className="text-[12.5px] text-slate-500 mt-1 leading-relaxed">
              {field.helpText || field.description}
            </p>
          )}

          {field.inputType === 'text-or-file' && textProvidedForHybrid && !isCompleted && (
            <p className="text-[12px] text-[#2563EB] font-medium mt-1">
              Details entered in Step 1. File upload is optional unless you prefer attaching proof.
            </p>
          )}

          <p className="text-[11.5px] text-slate-400 mt-1.5">
            Accepted formats: {formats.join(', ')} • Max size: {maxMb} MB
          </p>

          {isCompleted && (
            <div className="mt-3 inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 max-w-full">
              <FileText size={14} className="text-[#2563EB] shrink-0" />
              <span className="truncate font-medium">
                {uploadedDoc.originalFilename || uploadedDoc.name || 'Uploaded document'}
              </span>
              {uploadedDoc.fileSize > 0 && (
                <span className="text-slate-400 shrink-0">({formatBytes(uploadedDoc.fileSize)})</span>
              )}
            </div>
          )}

          {error && (
            <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-red-600">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={inputRef}
            type="file"
            accept={acceptAttr}
            onChange={handleFileChange}
            className="hidden"
          />

          {isCompleted ? (
            <>
              <button
                type="button"
                onClick={() => onPreview(uploadedDoc)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:border-[#2563EB] text-xs font-bold text-[#082B61] cursor-pointer"
              >
                <Eye size={13} />
                <span>Preview</span>
              </button>
              <button
                type="button"
                disabled={isUploading}
                onClick={() => inputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:border-[#2563EB] text-xs font-bold text-[#082B61] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={13} className={isUploading ? 'animate-spin' : ''} />
                <span>{isUploading ? 'Replacing...' : 'Replace'}</span>
              </button>
              <button
                type="button"
                disabled={isUploading}
                onClick={() => onRemove(field, uploadedDoc)}
                aria-label={`Remove ${field.title}`}
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-slate-200 bg-white hover:border-red-300 hover:text-red-600 text-xs font-semibold text-slate-500 cursor-pointer disabled:opacity-50"
              >
                <Trash2 size={13} />
                <span>Remove</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={isUploading}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#082B61] hover:bg-[#123B7A] text-xs font-bold text-white transition-colors cursor-pointer disabled:opacity-60"
            >
              {isUploading ? (
                <>
                  <RefreshCw size={14} className="animate-spin" />
                  <span>Uploading...</span>
                </>
              ) : (
                <>
                  <Upload size={14} />
                  <span>Upload File</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function SupportingDocumentsStep({
  fileFields = [],
  hybridFields = [],
  requiredMap = {},
  uploadedDocs = {},
  details = {},
  checkoutSessionId,
  sensitiveDataNotice = '',
  stepError = '',
  onDocUploaded,
  onDocRemoved
}) {
  const [uploadingMap, setUploadingMap] = useState({});
  const [docErrors, setDocErrors] = useState({});
  const inFlightRef = useRef({});

  const allDocCards = [...fileFields, ...hybridFields];
  const requiredCards = allDocCards.filter((f) => {
    if (f.inputType === 'text-or-file') {
      const val = details?.[f.fieldId];
      const hasText = typeof val === 'object' ? Boolean(String(val?.text || '').trim()) : Boolean(String(val || '').trim());
      return Boolean(requiredMap[f.fieldId]) && !hasText;
    }
    return Boolean(requiredMap[f.fieldId]);
  });
  const optionalCards = allDocCards.filter((f) => !requiredCards.includes(f));

  const handleSelectFile = async (field, file) => {
    const key = field.fieldId;
    if (inFlightRef.current[key]) return;

    const maxMb = Number(field.maxSizeMb) || 25;
    if (file.size === 0) {
      setDocErrors((prev) => ({ ...prev, [key]: 'The selected file is empty. Please choose a valid document.' }));
      return;
    }
    if (file.size > maxMb * 1024 * 1024) {
      setDocErrors((prev) => ({ ...prev, [key]: `File exceeds the ${maxMb} MB maximum size limit.` }));
      return;
    }

    const allowedFormats = (field.acceptedFormats || ['PDF', 'JPG', 'JPEG', 'PNG']).map((f) => f.toUpperCase());
    const ext = String(file.name || '').split('.').pop()?.toUpperCase() || '';
    const mimeOk =
      (allowedFormats.includes('PDF') && file.type === 'application/pdf') ||
      ((allowedFormats.includes('JPG') || allowedFormats.includes('JPEG')) && file.type === 'image/jpeg') ||
      (allowedFormats.includes('PNG') && file.type === 'image/png') ||
      (allowedFormats.includes('WEBP') && file.type === 'image/webp');
    if (!allowedFormats.includes(ext) && !mimeOk) {
      setDocErrors((prev) => ({
        ...prev,
        [key]: `Unsupported format. Allowed formats: ${allowedFormats.join(', ')}.`
      }));
      return;
    }

    inFlightRef.current[key] = true;
    setUploadingMap((prev) => ({ ...prev, [key]: true }));
    setDocErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('serviceType', 'DOCUMENTATION');
      formData.append('documentCategory', 'SUPPORTING');
      formData.append('requirementKey', key);
      formData.append('documentType', field.title);
      formData.append('name', field.title);
      formData.append('checkoutSessionId', checkoutSessionId || '');

      const existing = uploadedDocs[key];
      if (existing?.storageKey) {
        formData.append('previousStorageKey', existing.storageKey);
      }

      const uploaded = await documentService.uploadDocumentDirect(formData, '', { checkoutSessionId });
      onDocUploaded(key, {
        ...uploaded,
        requirementKey: key,
        documentType: field.title,
        name: uploaded.name || field.title,
        originalFilename: uploaded.originalFilename || file.name,
        fileSize: uploaded.fileSize || file.size
      });
    } catch (err) {
      setDocErrors((prev) => ({ ...prev, [key]: getSafeUploadErrorMessage(err) }));
    } finally {
      inFlightRef.current[key] = false;
      setUploadingMap((prev) => ({ ...prev, [key]: false }));
    }
  };

  const handlePreview = async (doc) => {
    try {
      const url = await documentService.getDocumentPreviewUrl(doc, '', {
        checkoutSessionId,
        mode: 'preview'
      });
      if (url) {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setDocErrors((prev) => ({
        ...prev,
        [doc.requirementKey || '_preview']: getSafeUploadErrorMessage(err)
      }));
    }
  };

  const handleRemove = async (field, doc) => {
    const key = field.fieldId;
    if (doc?.documentId || doc?._id || doc?.id) {
      try {
        await documentService.deleteDocument(doc.documentId || doc._id || doc.id, { checkoutSessionId });
      } catch {
        // Non-fatal if staged document already cleaned up or guest session rotated
      }
    }
    onDocRemoved(key);
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl sm:text-2xl font-black text-[#082B61] tracking-tight">
          Supporting Documents
        </h2>
        <p className="text-sm text-slate-500 mt-1">
          Upload clear scans or photos for the documents listed below. Only applicable files are requested.
        </p>
      </div>

      {sensitiveDataNotice && (
        <div className="p-4 rounded-2xl bg-blue-50/60 border border-blue-200/80 flex items-start gap-3">
          <ShieldCheck size={18} className="text-[#2563EB] shrink-0 mt-0.5" />
          <p className="text-xs sm:text-[13px] text-[#082B61] leading-relaxed">{sensitiveDataNotice}</p>
        </div>
      )}

      {stepError && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-700">
          <AlertCircle size={17} className="shrink-0 mt-0.5" />
          <span>{stepError}</span>
        </div>
      )}

      {allDocCards.length === 0 ? (
        <div className="p-6 rounded-2xl border border-slate-200 bg-slate-50/50 text-center text-sm text-slate-600">
          No supporting document uploads are required for your selected answers. You can continue to Review & Payment.
        </div>
      ) : (
        <div className="space-y-6">
          {requiredCards.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                Required Documents ({requiredCards.length})
              </h3>
              <div className="space-y-3">
                {requiredCards.map((field) => (
                  <DocumentUploadCard
                    key={field.fieldId}
                    field={field}
                    requiredNow={true}
                    uploadedDoc={uploadedDocs[field.fieldId]}
                    textProvidedForHybrid={false}
                    isUploading={Boolean(uploadingMap[field.fieldId])}
                    error={docErrors[field.fieldId] || ''}
                    onSelectFile={handleSelectFile}
                    onPreview={handlePreview}
                    onRemove={handleRemove}
                  />
                ))}
              </div>
            </div>
          )}

          {optionalCards.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                Optional / Supporting Documents ({optionalCards.length})
              </h3>
              <div className="space-y-3">
                {optionalCards.map((field) => {
                  const val = details?.[field.fieldId];
                  const hasText =
                    field.inputType === 'text-or-file' &&
                    (typeof val === 'object' ? Boolean(String(val?.text || '').trim()) : Boolean(String(val || '').trim()));
                  return (
                    <DocumentUploadCard
                      key={field.fieldId}
                      field={field}
                      requiredNow={false}
                      uploadedDoc={uploadedDocs[field.fieldId]}
                      textProvidedForHybrid={hasText}
                      isUploading={Boolean(uploadingMap[field.fieldId])}
                      error={docErrors[field.fieldId] || ''}
                      onSelectFile={handleSelectFile}
                      onPreview={handlePreview}
                      onRemove={handleRemove}
                    />
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
