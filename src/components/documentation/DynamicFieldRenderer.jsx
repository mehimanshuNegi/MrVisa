import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Search,
  ChevronDown,
  Plus,
  Trash2,
  Check,
  AlertCircle,
  Paperclip,
  Shield
} from 'lucide-react';

const FALLBACK_COUNTRIES = [
  'Australia', 'Austria', 'Azerbaijan', 'Bahrain', 'Belgium', 'Cambodia', 'Canada',
  'Croatia', 'Czech Republic', 'Denmark', 'Egypt', 'Ethiopia', 'Finland', 'France',
  'Georgia', 'Germany', 'Greece', 'Hungary', 'Iceland', 'Indonesia', 'Ireland',
  'Italy', 'Japan', 'Jordan', 'Kenya', 'Kyrgyzstan', 'Laos', 'Luxembourg',
  'Madagascar', 'Malaysia', 'Maldives', 'Malta', 'Mauritius', 'Mongolia', 'Netherlands',
  'New Zealand', 'Norway', 'Oman', 'Philippines', 'Poland', 'Portugal', 'Qatar',
  'Romania', 'Russia', 'Saudi Arabia', 'Schengen (Multiple Countries)', 'Singapore',
  'Slovakia', 'Slovenia', 'South Africa', 'South Korea', 'Spain', 'Sri Lanka',
  'Sweden', 'Switzerland', 'Tajikistan', 'Thailand', 'Turkey', 'United Arab Emirates',
  'United Kingdom', 'United States', 'Uzbekistan', 'Vietnam'
];

function FieldLabel({ htmlFor, title, requiredNow, helpText, isSensitive }) {
  return (
    <div className="mb-1.5">
      <label htmlFor={htmlFor} className="inline-flex items-center gap-1.5 text-[13.5px] font-bold text-[#082B61]">
        <span>
          {title}
          {requiredNow && <span className="text-red-500 ml-0.5" aria-hidden="true">*</span>}
        </span>
        {isSensitive && (
          <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-slate-500" title="Encrypted in transit & masked in summaries">
            <Shield size={11} className="text-emerald-600" />
          </span>
        )}
      </label>
      {helpText && <p className="text-[12px] text-slate-500 mt-0.5 leading-snug">{helpText}</p>}
    </div>
  );
}

function SearchableSelectInput({
  id,
  value,
  onChange,
  options,
  placeholder,
  hasError
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapperRef = useRef(null);

  useEffect(() => {
    function handleOutside(e) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => String(opt).toLowerCase().includes(q));
  }, [options, query]);

  return (
    <div ref={wrapperRef} className="relative">
      <button
        id={id}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-sm text-left bg-white transition-colors ${
          hasError ? 'border-red-400 focus:border-red-500' : 'border-slate-200 hover:border-slate-300 focus:border-[#2563EB]'
        } ${value ? 'text-[#0F172A] font-medium' : 'text-slate-400'}`}
      >
        <span className="truncate">{value || placeholder || 'Select an option'}</span>
        <ChevronDown size={16} className={`shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute z-30 mt-1.5 w-full bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
          <div className="p-2 border-b border-slate-100 flex items-center gap-2 bg-slate-50/70">
            <Search size={14} className="text-slate-400 shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search..."
              autoFocus
              className="w-full text-sm bg-transparent outline-none text-[#0F172A] placeholder:text-slate-400"
            />
          </div>
          <div className="max-h-56 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <div className="px-3.5 py-2.5 text-xs text-slate-500">No matches found</div>
            ) : (
              filtered.map((opt) => {
                const selected = value === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => {
                      onChange(opt);
                      setOpen(false);
                      setQuery('');
                    }}
                    className={`w-full px-3.5 py-2 text-left text-sm flex items-center justify-between transition-colors ${
                      selected ? 'bg-blue-50 text-[#082B61] font-semibold' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate">{opt}</span>
                    {selected && <Check size={14} className="text-[#2563EB] shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function DynamicFieldRenderer({
  field,
  value,
  onChange,
  requiredNow = false,
  error = '',
  fieldErrors = {},
  countryOptions = [],
  allDetails = {},
  attachedDoc = null
}) {
  const inputId = `doc-field-${field.fieldId}`;
  const inputType = field.inputType || 'text';
  const baseInputClass = `w-full px-3.5 py-2.5 rounded-xl border text-sm bg-white text-[#0F172A] placeholder:text-slate-400 outline-none transition-colors ${
    error
      ? 'border-red-400 focus:border-red-500'
      : 'border-slate-200 focus:border-[#2563EB]'
  }`;

  const resolvedOptions = useMemo(() => {
    if (field.optionsSource === 'countries') {
      const merged = new Set([
        ...(Array.isArray(countryOptions) ? countryOptions : []),
        ...FALLBACK_COUNTRIES
      ]);
      return Array.from(merged).sort((a, b) => a.localeCompare(b));
    }
    return Array.isArray(field.options) ? field.options : [];
  }, [field.options, field.optionsSource, countryOptions]);

  const minDateAttr = useMemo(() => {
    if (field.fieldId === 'return_date' && allDetails?.departure_date) {
      return String(allDetails.departure_date);
    }
    if (field.minDate === 'today') {
      try {
        return new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        }).format(new Date());
      } catch {
        return new Date().toISOString().split('T')[0];
      }
    }
    return undefined;
  }, [field.fieldId, field.minDate, allDetails?.departure_date]);

  const renderInnerControl = () => {
    if (inputType === 'select') {
      return (
        <select
          id={inputId}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value)}
          className={baseInputClass}
        >
          <option value="">{field.placeholder || 'Select an option'}</option>
          {resolvedOptions.map((opt) => (
            <option key={opt} value={opt}>{opt}</option>
          ))}
        </select>
      );
    }

    if (inputType === 'searchable-select') {
      return (
        <SearchableSelectInput
          id={inputId}
          value={value ?? ''}
          onChange={onChange}
          options={resolvedOptions}
          placeholder={field.placeholder || 'Select country or option'}
          hasError={Boolean(error)}
        />
      );
    }

    if (inputType === 'yes-no' || inputType === 'radio') {
      const opts = inputType === 'yes-no' ? ['Yes', 'No'] : resolvedOptions;
      return (
        <div className="flex flex-wrap gap-2.5 pt-0.5" role="radiogroup" aria-labelledby={inputId}>
          {opts.map((opt) => {
            const active = String(value || '') === opt;
            return (
              <button
                key={opt}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onChange(opt)}
                className={`px-4 py-2 rounded-xl border text-sm font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#082B61] border-[#082B61] text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-[#2563EB]'
                }`}
              >
                {opt}
              </button>
            );
          })}
        </div>
      );
    }

    if (inputType === 'multi-select') {
      const selected = Array.isArray(value) ? value : value ? String(value).split(',').map((s) => s.trim()).filter(Boolean) : [];
      const toggle = (opt) => {
        if (selected.includes(opt)) {
          onChange(selected.filter((x) => x !== opt));
        } else {
          onChange([...selected, opt]);
        }
      };
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
          {resolvedOptions.map((opt) => {
            const checked = selected.includes(opt);
            return (
              <button
                key={opt}
                type="button"
                onClick={() => toggle(opt)}
                className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border text-left text-sm transition-colors cursor-pointer ${
                  checked
                    ? 'bg-blue-50/70 border-[#2563EB] text-[#082B61] font-semibold'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                    checked ? 'bg-[#2563EB] border-[#2563EB] text-white' : 'border-slate-300 bg-white'
                  }`}
                >
                  {checked && <Check size={12} />}
                </span>
                <span className="truncate">{opt}</span>
              </button>
            );
          })}
        </div>
      );
    }

    if (inputType === 'textarea') {
      return (
        <textarea
          id={inputId}
          rows={3}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder || ''}
          className={`${baseInputClass} resize-y min-h-[88px]`}
        />
      );
    }

    if (inputType === 'date-range') {
      const rangeVal = value && typeof value === 'object' ? value : { startDate: '', endDate: '' };
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <span className="block text-[11.5px] font-semibold text-slate-500 mb-1">Start date</span>
            <input
              type="date"
              value={rangeVal.startDate || ''}
              onChange={(e) => onChange({ ...rangeVal, startDate: e.target.value })}
              className={baseInputClass}
            />
          </div>
          <div>
            <span className="block text-[11.5px] font-semibold text-slate-500 mb-1">End / Return date</span>
            <input
              type="date"
              min={rangeVal.startDate || undefined}
              value={rangeVal.endDate || ''}
              onChange={(e) => onChange({ ...rangeVal, endDate: e.target.value })}
              className={baseInputClass}
            />
          </div>
        </div>
      );
    }

    if (inputType === 'repeatable-text') {
      const items = Array.isArray(value) && value.length > 0 ? value : [''];
      const maxItems = field.repeatableConfig?.maxItems || 15;
      const itemLabel = field.repeatableConfig?.itemLabel || 'Entry';
      const addLabel = field.repeatableConfig?.addButtonLabel || `Add ${itemLabel}`;

      const updateItem = (idx, nextText) => {
        const next = [...items];
        next[idx] = nextText;
        onChange(next);
      };
      const addItem = () => {
        if (items.length >= maxItems) return;
        onChange([...items, '']);
      };
      const removeItem = (idx) => {
        if (items.length <= 1) {
          onChange(['']);
          return;
        }
        onChange(items.filter((_, i) => i !== idx));
      };

      return (
        <div className="space-y-2">
          {items.map((itemVal, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <input
                type="text"
                value={itemVal || ''}
                onChange={(e) => updateItem(idx, e.target.value)}
                placeholder={field.placeholder || `${itemLabel} ${idx + 1}`}
                className={baseInputClass}
              />
              {items.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeItem(idx)}
                  aria-label={`Remove ${itemLabel} ${idx + 1}`}
                  className="p-2.5 rounded-xl border border-slate-200 text-slate-400 hover:text-red-600 hover:border-red-200 transition-colors cursor-pointer"
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          ))}
          {items.length < maxItems && (
            <button
              type="button"
              onClick={addItem}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2563EB] hover:text-[#082B61] py-1 cursor-pointer"
            >
              <Plus size={14} />
              <span>{addLabel}</span>
            </button>
          )}
        </div>
      );
    }

    if (inputType === 'group') {
      const groupObj = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
      const subFields = Array.isArray(field.subFields) ? field.subFields : [];

      return (
        <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200/80 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {subFields.map((sub) => {
            const subErr = fieldErrors[`${field.fieldId}.${sub.fieldId}`] || '';
            const subId = `${inputId}-${sub.fieldId}`;
            return (
              <div key={sub.fieldId} className={subFields.length % 2 === 1 && sub === subFields[subFields.length - 1] ? 'sm:col-span-2' : ''}>
                <label htmlFor={subId} className="block text-[12.5px] font-bold text-[#082B61] mb-1">
                  {sub.title}
                  {sub.required !== false && <span className="text-red-500 ml-0.5">*</span>}
                </label>
                <input
                  id={subId}
                  type={sub.inputType === 'number' ? 'number' : sub.inputType === 'email' ? 'email' : sub.inputType === 'phone' ? 'tel' : 'text'}
                  value={groupObj[sub.fieldId] ?? ''}
                  onChange={(e) => onChange({ ...groupObj, [sub.fieldId]: e.target.value })}
                  placeholder={sub.placeholder || ''}
                  className={`w-full px-3 py-2 rounded-lg border text-sm bg-white text-[#0F172A] placeholder:text-slate-400 outline-none transition-colors ${
                    subErr ? 'border-red-400 focus:border-red-500' : 'border-slate-200 focus:border-[#2563EB]'
                  }`}
                />
                {subErr && (
                  <p className="mt-1 text-[11.5px] font-medium text-red-600">{subErr}</p>
                )}
              </div>
            );
          })}
        </div>
      );
    }

    if (inputType === 'text-or-file') {
      const textValue = typeof value === 'object' ? (value?.text || '') : (value ?? '');
      return (
        <div className="space-y-2">
          {resolvedOptions.length > 0 ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {resolvedOptions.map((preset) => {
                  const isPicked = textValue === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => onChange(preset)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        isPicked
                          ? 'bg-[#082B61] border-[#082B61] text-white'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-[#2563EB]'
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
              <input
                id={inputId}
                type="text"
                value={textValue}
                onChange={(e) => onChange(e.target.value)}
                placeholder={field.placeholder || ''}
                className={baseInputClass}
              />
            </div>
          ) : (
            <input
              id={inputId}
              type="text"
              value={textValue}
              onChange={(e) => onChange(e.target.value)}
              placeholder={field.placeholder || ''}
              className={baseInputClass}
            />
          )}
          <div className="flex items-center gap-1.5 text-[12px] text-slate-500">
            <Paperclip size={12} className="text-[#2563EB] shrink-0" />
            {attachedDoc ? (
              <span className="text-emerald-700 font-semibold">
                File attached in Step 2: {attachedDoc.originalFilename || attachedDoc.name}
              </span>
            ) : (
              <span>Or attach a supporting file in Step 2 (Supporting Documents)</span>
            )}
          </div>
        </div>
      );
    }

    if (inputType === 'checkbox') {
      const checked = Boolean(value);
      return (
        <label className="flex items-center gap-2.5 cursor-pointer select-none">
          <input
            id={inputId}
            type="checkbox"
            checked={checked}
            onChange={(e) => onChange(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
          />
          <span className="text-sm text-slate-700">{field.placeholder || field.title}</span>
        </label>
      );
    }

    const htmlType =
      inputType === 'email'
        ? 'email'
        : inputType === 'phone'
          ? 'tel'
          : inputType === 'number'
            ? 'number'
            : inputType === 'date'
              ? 'date'
              : 'text';

    return (
      <input
        id={inputId}
        type={htmlType}
        min={inputType === 'date' ? minDateAttr : field.minValue}
        max={inputType === 'number' ? field.maxValue : undefined}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={field.placeholder || ''}
        className={baseInputClass}
      />
    );
  };

  return (
    <div>
      {inputType !== 'checkbox' && (
        <FieldLabel
          htmlFor={inputId}
          title={field.title}
          requiredNow={requiredNow}
          helpText={field.helpText || field.description}
          isSensitive={field.isSensitive}
        />
      )}
      {renderInnerControl()}
      {error && (
        <p className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-red-600">
          <AlertCircle size={13} className="shrink-0" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
