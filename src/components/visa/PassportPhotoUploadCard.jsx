import React, { useState, useRef } from 'react';
import {
  Camera,
  RefreshCw,
  ArrowRight,
  ArrowLeft,
  AlertCircle
} from 'lucide-react';

export default function PassportPhotoUploadCard({
  travellerLabel = '',
  isMandatory = true,
  photoFile,
  previewUrl,
  isUploading,
  validation,
  uploadedDoc,
  error,
  onUpload,
  onRetry,
  onConfirm,
  onBack
}) {
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef(null);

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    if (isUploading) return;
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      onUpload(e.dataTransfer.files[0]);
    }
  };

  const handleFileInputChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      onUpload(e.target.files[0]);
      e.target.value = '';
    }
  };

  const isInvalid = validation?.status === 'INVALID' || validation?.canContinue === false;
  const inlineError =
    error ||
    (isInvalid
      ? validation?.errors?.[0] ||
        validation?.messages?.[0] ||
        'Unable to read this photograph. Please upload a valid image.'
      : '');

  const isContinueDisabled =
    isUploading ||
    (isMandatory && (!photoFile || !uploadedDoc || Boolean(inlineError) || isInvalid));

  return (
    <div className="max-w-xl mx-auto py-4 sm:py-6">
      <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200/90 shadow-sm space-y-6">
        {/* Header */}
        <div className="text-left space-y-1.5">
          {travellerLabel && (
            <span className="text-[11px] font-extrabold tracking-wider uppercase text-[#2563EB] bg-[#2563EB]/10 px-3 py-1 rounded-full inline-block">
              {travellerLabel}
            </span>
          )}
          <h1 className="text-2xl sm:text-3xl font-black text-[#082B61] tracking-tight">
            Upload your photograph
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 font-medium">
            Upload a clear, recent passport-size photograph against a plain light background.
          </p>
        </div>

        <input
          type="file"
          ref={fileInputRef}
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          onChange={handleFileInputChange}
          className="hidden"
        />

        {/* Mandatory Photograph Section */}
        <div className="space-y-2 text-left">
          <label className="text-xs font-bold text-[#082B61] block">
            Passport photograph{isMandatory && <span className="text-rose-500 ml-0.5">*</span>}
          </label>

          {!previewUrl ? (
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => !isUploading && fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-3xl p-8 sm:p-10 text-center transition-all cursor-pointer group ${
                inlineError
                  ? 'border-red-300 bg-red-50/20'
                  : isDragOver
                  ? 'border-[#2563EB] bg-[#2563EB]/5'
                  : 'border-slate-200 hover:border-[#2563EB] bg-slate-50/50 hover:bg-[#2563EB]/5'
              }`}
            >
              <div className="w-14 h-14 rounded-full bg-white border border-slate-200 group-hover:border-[#2563EB]/40 flex items-center justify-center mx-auto text-[#2563EB] shadow-xs transition-transform group-hover:scale-105">
                {isUploading ? <RefreshCw size={22} className="animate-spin" /> : <Camera size={24} />}
              </div>
              <div className="mt-4 space-y-1">
                <span className="text-sm font-bold text-[#082B61] group-hover:text-[#2563EB] transition-colors block">
                  {isUploading ? 'Checking photograph...' : 'Drag and drop your photo here'}
                </span>
                <span className="text-xs text-slate-400 font-medium block">
                  or <span className="text-[#2563EB] underline font-semibold">browse from your computer</span>
                </span>
              </div>
              <div className="mt-4 inline-block text-[11px] font-bold text-slate-500 bg-white border border-slate-200/80 px-3 py-1 rounded-full shadow-2xs">
                Accepted: JPG / JPEG / PNG / WEBP
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 p-4 sm:p-5 rounded-3xl bg-slate-50/70 border border-slate-200/80">
              <div
                className={`relative w-full max-w-[220px] aspect-[3/4] rounded-2xl overflow-hidden bg-white border ${
                  inlineError ? 'border-red-400' : 'border-slate-200'
                }`}
              >
                <img
                  src={previewUrl}
                  alt="Uploaded passport photograph"
                  className="w-full h-full object-contain"
                />
                {isUploading && (
                  <div className="absolute inset-0 bg-slate-950/65 backdrop-blur-xs flex flex-col items-center justify-center text-white p-4 text-center gap-2">
                    <RefreshCw size={24} className="animate-spin text-[#38BDF8]" />
                    <span className="text-xs font-bold">Checking photograph...</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {Boolean(error) && Boolean(photoFile) && !uploadedDoc && !isUploading && !isInvalid && typeof onRetry === 'function' && (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#123B7A] text-xs font-bold text-white transition-colors cursor-pointer shadow-2xs"
                  >
                    <RefreshCw size={13} />
                    <span>Retry upload</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isUploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white border border-slate-200 hover:border-[#2563EB] text-xs font-bold text-[#082B61] hover:text-[#2563EB] transition-colors cursor-pointer shadow-2xs disabled:opacity-50"
                >
                  <RefreshCw size={13} />
                  <span>Change photo</span>
                </button>
              </div>
            </div>
          )}

          {inlineError && (
            <p role="alert" className="text-xs font-medium text-red-600 flex items-center gap-1.5 pt-1">
              <AlertCircle size={14} className="flex-shrink-0" />
              <span>{inlineError}</span>
            </p>
          )}
        </div>

        {/* Footer Actions */}
        <div className="pt-4 flex items-center justify-between gap-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 hover:border-slate-300 text-xs font-bold text-slate-500 hover:text-[#082B61] transition-colors cursor-pointer"
          >
            <ArrowLeft size={14} />
            <span>Back</span>
          </button>

          <button
            type="button"
            onClick={onConfirm}
            disabled={isContinueDisabled}
            className={`inline-flex items-center justify-center gap-2 py-2.5 px-7 rounded-full text-xs sm:text-sm font-extrabold transition-all ${
              isContinueDisabled
                ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                : 'bg-[#2563EB] hover:bg-[#123B7A] text-white shadow-md shadow-[#2563EB]/25 cursor-pointer'
            }`}
          >
            <span>Continue</span>
            <ArrowRight size={15} strokeWidth={2.5} />
          </button>
        </div>
      </div>
    </div>
  );
}
