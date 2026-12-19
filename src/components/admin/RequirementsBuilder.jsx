import React, { useState, useMemo } from 'react';
import {
  FileText,
  Plus,
  Edit2,
  Trash2,
  Copy,
  ChevronUp,
  ChevronDown,
  X,
  Eye,
  EyeOff,
  Sliders,
  ExternalLink,
  AlertCircle,
  Shield,
  Layers
} from 'lucide-react';
import {
  CONDITION_OPERATORS,
  normalizeDocumentationField,
  slugifyFieldId,
  validateDocumentationConfig
} from '../../utils/documentationEngine';
import CustomerFormPreviewModal from './CustomerFormPreviewModal';

const COMMON_FORMATS = ['PDF', 'JPG', 'JPEG', 'PNG', 'WEBP'];

const FIELD_TYPES = [
  { value: 'file', label: 'File Upload' },
  { value: 'text', label: 'Short Text' },
  { value: 'email', label: 'Email' },
  { value: 'phone', label: 'Phone Number' },
  { value: 'number', label: 'Number' },
  { value: 'select', label: 'Dropdown Select' },
  { value: 'searchable-select', label: 'Searchable Dropdown' },
  { value: 'multi-select', label: 'Multi-Select' },
  { value: 'date', label: 'Date Picker' },
  { value: 'date-range', label: 'Date Range' },
  { value: 'yes-no', label: 'Yes / No' },
  { value: 'radio', label: 'Radio Buttons' },
  { value: 'textarea', label: 'Textarea' },
  { value: 'repeatable-text', label: 'Repeatable Text List' },
  { value: 'group', label: 'Structured Field Group' },
  { value: 'text-or-file', label: 'Text or File Upload' },
  { value: 'checkbox', label: 'Checkbox' }
];

const OPERATOR_LABELS = {
  equals: 'Equals',
  not_equals: 'Does Not Equal',
  in: 'Matches Any (comma-separated)',
  not_in: 'Excludes Any',
  includes: 'Includes',
  not_includes: 'Does Not Include',
  is_true: 'Is Checked / Yes',
  is_false: 'Is Unchecked / No',
  not_empty: 'Is Filled',
  is_empty: 'Is Empty'
};

export function normalizeRequirement(item) {
  if (!item) return null;
  if (typeof item === 'string' && !item.trim()) return null;
  if (typeof item === 'object' && !(item.title || item.name || '').trim()) return null;
  return normalizeDocumentationField(item);
}

export default function RequirementsBuilder({
  requirements = [],
  sections = [],
  onSectionsChange = null,
  onChange,
  allowFieldTypes = true,
  enableDynamicBuilder = false,
  serviceTitle = 'Documentation Service',
  previewSlug = '',
  helperText = 'Configure fields, conditional rules, and document uploads for this service.'
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingIndex, setEditingIndex] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [sectionInput, setSectionInput] = useState('');

  // Modal Form State
  const [fieldId, setFieldId] = useState('');
  const [fieldIdManual, setFieldIdManual] = useState(false);
  const [title, setTitle] = useState('');
  const [section, setSection] = useState('Application Details');
  const [inputType, setInputType] = useState('file');
  const [placeholder, setPlaceholder] = useState('');
  const [helpText, setHelpText] = useState('');
  const [isRequired, setIsRequired] = useState(true);
  const [isActive, setIsActive] = useState(true);
  const [isSensitive, setIsSensitive] = useState(false);
  const [optionsSource, setOptionsSource] = useState('');
  const [selectedFormats, setSelectedFormats] = useState(['PDF', 'JPG', 'PNG']);
  const [maxSizeMb, setMaxSizeMb] = useState(25);
  const [customFormatInput, setCustomFormatInput] = useState('');
  const [minValue, setMinValue] = useState('');
  const [maxValue, setMaxValue] = useState('');

  // Choice options
  const [optionsList, setOptionsList] = useState([]);
  const [newOptionInput, setNewOptionInput] = useState('');

  // Structured Group subFields
  const [subFields, setSubFields] = useState([]);

  // Declarative Rules
  const [visibilityLogic, setVisibilityLogic] = useState('AND');
  const [visibilityRules, setVisibilityRules] = useState([]);
  const [requiredLogic, setRequiredLogic] = useState('AND');
  const [requiredRules, setRequiredRules] = useState([]);
  const [modalError, setModalError] = useState('');

  const items = useMemo(
    () => (Array.isArray(requirements) ? requirements.map((r, i) => normalizeDocumentationField(r, i)).filter(Boolean) : []),
    [requirements]
  );

  const configValidation = useMemo(
    () => (enableDynamicBuilder ? validateDocumentationConfig({ requirements: items, sections }) : { isValid: true, errors: [] }),
    [enableDynamicBuilder, items, sections]
  );

  const availableSectionNames = useMemo(() => {
    const names = new Set(['Application Details', 'Supporting Documents']);
    for (const s of Array.isArray(sections) ? sections : []) {
      if (s?.name) names.add(s.name);
    }
    for (const f of items) {
      if (f.section) names.add(f.section);
      else if (f.category) names.add(f.category);
    }
    return Array.from(names);
  }, [sections, items]);

  const openAddModal = () => {
    setEditingIndex(null);
    setFieldId('');
    setFieldIdManual(false);
    setTitle('');
    setSection(enableDynamicBuilder ? (availableSectionNames[0] || 'Application Details') : 'Basic Information');
    setInputType(allowFieldTypes ? 'text' : 'file');
    setPlaceholder('');
    setHelpText('');
    setIsRequired(true);
    setIsActive(true);
    setIsSensitive(false);
    setOptionsSource('');
    setSelectedFormats(['PDF', 'JPG', 'PNG']);
    setMaxSizeMb(25);
    setCustomFormatInput('');
    setMinValue('');
    setMaxValue('');
    setOptionsList([]);
    setNewOptionInput('');
    setSubFields([]);
    setVisibilityLogic('AND');
    setVisibilityRules([]);
    setRequiredLogic('AND');
    setRequiredRules([]);
    setModalError('');
    setModalOpen(true);
  };

  const openEditModal = (index) => {
    const item = items[index];
    if (!item) return;
    setEditingIndex(index);
    setFieldId(item.fieldId || '');
    setFieldIdManual(true);
    setTitle(item.title || '');
    setSection(item.section || item.category || 'Application Details');
    setInputType(item.inputType || 'file');
    setPlaceholder(item.placeholder || '');
    setHelpText(item.helpText || item.description || '');
    setIsRequired(item.required !== false && item.isRequired !== false);
    setIsActive(item.isActive !== false);
    setIsSensitive(Boolean(item.isSensitive));
    setOptionsSource(item.optionsSource || '');
    setSelectedFormats(item.acceptedFormats?.length ? [...item.acceptedFormats] : ['PDF', 'JPG', 'PNG']);
    setMaxSizeMb(item.maxSizeMb || 25);
    setCustomFormatInput('');
    setMinValue(item.minValue !== undefined ? String(item.minValue) : '');
    setMaxValue(item.maxValue !== undefined ? String(item.maxValue) : '');
    setOptionsList(Array.isArray(item.options) ? [...item.options] : []);
    setNewOptionInput('');
    setSubFields(Array.isArray(item.subFields) ? item.subFields.map((s) => ({ ...s })) : []);

    const vis = item.visibilityRules?.rules?.length
      ? item.visibilityRules
      : item.conditionField && item.conditionValue
        ? { logic: 'AND', rules: [{ fieldId: item.conditionField, operator: 'in', value: item.conditionValue }] }
        : { logic: 'AND', rules: [] };
    setVisibilityLogic(vis.logic || 'AND');
    setVisibilityRules(vis.rules.map((r) => ({ ...r, value: Array.isArray(r.value) ? r.value.join(', ') : (r.value || '') })));

    const reqR = item.requiredRules?.rules?.length ? item.requiredRules : { logic: 'AND', rules: [] };
    setRequiredLogic(reqR.logic || 'AND');
    setRequiredRules(reqR.rules.map((r) => ({ ...r, value: Array.isArray(r.value) ? r.value.join(', ') : (r.value || '') })));
    setModalError('');
    setModalOpen(true);
  };

  const handleDuplicate = (index) => {
    const src = items[index];
    if (!src) return;
    const usedIds = new Set(items.map((x) => x.fieldId.toLowerCase()));
    let copyId = `${src.fieldId}_copy`;
    let n = 2;
    while (usedIds.has(copyId.toLowerCase())) {
      copyId = `${src.fieldId}_copy_${n++}`;
    }
    const duplicated = {
      ...src,
      _id: undefined,
      id: undefined,
      fieldId: copyId,
      title: `${src.title} (Copy)`,
      name: `${src.title} (Copy)`,
      displayOrder: items.length + 1
    };
    const next = [...items];
    next.splice(index + 1, 0, duplicated);
    onChange(next.map((r, i) => ({ ...r, displayOrder: i + 1 })));
  };

  const handleToggleActive = (index) => {
    const next = [...items];
    const cur = next[index];
    if (!cur) return;
    next[index] = { ...cur, isActive: cur.isActive === false };
    onChange(next);
  };

  const handleToggleRequired = (index) => {
    const next = [...items];
    const cur = next[index];
    if (!cur) return;
    const nextReq = !(cur.required !== false && cur.isRequired !== false);
    next[index] = { ...cur, required: nextReq, isRequired: nextReq };
    onChange(next);
  };

  const handleMove = (index, dir) => {
    const target = index + dir;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next.map((r, i) => ({ ...r, displayOrder: i + 1 })));
  };

  const handleDelete = (index) => {
    const next = items.filter((_, i) => i !== index).map((r, i) => ({ ...r, displayOrder: i + 1 }));
    onChange(next);
  };

  const handleAddSection = () => {
    const name = sectionInput.trim();
    if (!name || !onSectionsChange) return;
    if ((sections || []).some((s) => s.name?.toLowerCase() === name.toLowerCase())) {
      setSectionInput('');
      return;
    }
    onSectionsChange([
      ...(sections || []),
      { id: slugifyFieldId(name), name, description: '', order: (sections || []).length + 1 }
    ]);
    setSectionInput('');
  };

  const handleSaveFieldModal = (e) => {
    e?.preventDefault();
    setModalError('');
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setModalError('Field label is required.');
      return;
    }
    const cleanId = slugifyFieldId(fieldId || cleanTitle);
    if (!cleanId) {
      setModalError('Valid unique field identifier is required.');
      return;
    }

    const effectiveType = allowFieldTypes ? inputType : 'file';
    const nextObj = normalizeDocumentationField({
      ...(editingIndex !== null && items[editingIndex]?._id ? { _id: items[editingIndex]._id } : {}),
      fieldId: cleanId,
      title: cleanTitle,
      section: section.trim() || (effectiveType === 'file' ? 'Supporting Documents' : 'Application Details'),
      category: section.trim() || (effectiveType === 'file' ? 'Supporting Documents' : 'Application Details'),
      inputType: effectiveType,
      placeholder: placeholder.trim(),
      helpText: helpText.trim(),
      description: helpText.trim(),
      required: isRequired,
      isRequired,
      isActive,
      isSensitive,
      optionsSource: effectiveType === 'searchable-select' ? optionsSource : '',
      options: ['select', 'searchable-select', 'multi-select', 'radio', 'text-or-file'].includes(effectiveType)
        ? optionsList
        : [],
      acceptedFormats: ['file', 'text-or-file'].includes(effectiveType)
        ? (selectedFormats.length > 0 ? selectedFormats : ['PDF', 'JPG', 'PNG'])
        : [],
      maxSizeMb: ['file', 'text-or-file'].includes(effectiveType) ? Number(maxSizeMb) || 25 : 25,
      minValue: effectiveType === 'number' && minValue !== '' ? Number(minValue) : undefined,
      maxValue: effectiveType === 'number' && maxValue !== '' ? Number(maxValue) : undefined,
      subFields:
        effectiveType === 'group'
          ? subFields.filter((s) => s.title?.trim()).map((s) => ({
              ...s,
              fieldId: slugifyFieldId(s.fieldId || s.title)
            }))
          : [],
      visibilityRules: {
        logic: visibilityLogic,
        rules: visibilityRules.filter((r) => r.fieldId).map((r) => ({ ...r }))
      },
      requiredRules: {
        logic: requiredLogic,
        rules: requiredRules.filter((r) => r.fieldId).map((r) => ({ ...r }))
      },
      displayOrder: editingIndex !== null ? editingIndex + 1 : items.length + 1
    });

    const candidateList = [...items];
    if (editingIndex !== null) candidateList[editingIndex] = nextObj;
    else candidateList.push(nextObj);

    const check = validateDocumentationConfig({ requirements: candidateList, sections });
    if (!check.isValid) {
      setModalError(check.errors[0]);
      return;
    }

    onChange(candidateList);
    setModalOpen(false);
    setEditingIndex(null);
  };

  const otherFields = items.filter((_, i) => i !== editingIndex);

  return (
    <div className="space-y-3">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl p-3">
        <div>
          <p className="text-xs font-bold text-[#082B61]">
            Configured Fields & Documents ({items.length})
          </p>
          <p className="text-[11px] text-slate-500">{helperText}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {enableDynamicBuilder && (
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-[#2563EB] text-[#082B61] text-xs font-bold cursor-pointer"
            >
              <Eye size={13} />
              <span>Preview Form</span>
            </button>
          )}
          {previewSlug && (
            <a
              href={`/documentation/${previewSlug}/apply`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-600 hover:text-[#2563EB]"
            >
              <ExternalLink size={12} />
              <span>Live Page</span>
            </a>
          )}
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
          >
            <Plus size={13} />
            <span>Add Field</span>
          </button>
        </div>
      </div>

      {/* Section Manager */}
      {enableDynamicBuilder && onSectionsChange && (
        <div className="p-3 rounded-xl border border-slate-200 bg-white space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#082B61]">
            <Layers size={13} className="text-[#2563EB]" />
            <span>Sections / Groups ({(sections || []).length})</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(sections || []).map((s, idx) => (
              <span
                key={s.id || s.name || idx}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-[11px] font-semibold text-[#082B61]"
              >
                {s.name}
                <button
                  type="button"
                  onClick={() => onSectionsChange(sections.filter((_, i) => i !== idx))}
                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                  title="Remove section label"
                >
                  <X size={11} />
                </button>
              </span>
            ))}
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={sectionInput}
                onChange={(e) => setSectionInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddSection();
                  }
                }}
                placeholder="New section name..."
                className="h-7 px-2.5 rounded-lg border border-slate-200 text-xs outline-none focus:border-[#2563EB]"
              />
              <button
                type="button"
                onClick={handleAddSection}
                className="h-7 px-2.5 rounded-lg bg-slate-800 text-white text-[11px] font-bold cursor-pointer"
              >
                Add Section
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Config Validation Warnings */}
      {!configValidation.isValid && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 space-y-1">
          <div className="flex items-center gap-1.5 font-bold">
            <AlertCircle size={14} />
            <span>Configuration Validation Error(s)</span>
          </div>
          {configValidation.errors.map((err, i) => (
            <p key={i} className="pl-5">• {err}</p>
          ))}
        </div>
      )}

      {/* Fields List */}
      {items.length === 0 ? (
        <div className="p-6 text-center rounded-xl border border-dashed border-slate-300 bg-white text-xs text-slate-500">
          No fields or document uploads configured yet. Click <strong>Add Field</strong> to begin.
        </div>
      ) : (
        <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white overflow-hidden">
          {items.map((item, idx) => {
            const hasRule = Boolean(
              item.visibilityRules?.rules?.length ||
              item.requiredRules?.rules?.length ||
              item.conditionField
            );
            const inactive = item.isActive === false;
            return (
              <div
                key={`${item.fieldId}-${idx}`}
                className={`p-3 flex items-center justify-between gap-3 text-xs ${
                  inactive ? 'bg-slate-50 opacity-65' : 'hover:bg-slate-50/70'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-[#082B61] truncate">{item.title}</span>
                    <code className="text-[10px] text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">
                      {item.fieldId}
                    </code>
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-[#2563EB]">
                      {item.inputType}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleToggleRequired(idx)}
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded cursor-pointer ${
                        item.required ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {item.required ? 'Required' : 'Optional'}
                    </button>
                    {hasRule && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 inline-flex items-center gap-0.5">
                        <Sliders size={10} /> Conditional
                      </span>
                    )}
                    {item.isSensitive && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 inline-flex items-center gap-0.5">
                        <Shield size={10} /> Sensitive
                      </span>
                    )}
                    {inactive && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                        Inactive
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 truncate">
                    Section: {item.section || item.category}
                  </p>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => handleMove(idx, -1)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-[#082B61] disabled:opacity-30 cursor-pointer"
                    title="Move Up"
                  >
                    <ChevronUp size={14} />
                  </button>
                  <button
                    type="button"
                    disabled={idx === items.length - 1}
                    onClick={() => handleMove(idx, 1)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-[#082B61] disabled:opacity-30 cursor-pointer"
                    title="Move Down"
                  >
                    <ChevronDown size={14} />
                  </button>
                  {enableDynamicBuilder && (
                    <button
                      type="button"
                      onClick={() => handleToggleActive(idx)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-[#082B61] cursor-pointer"
                      title={inactive ? 'Activate field' : 'Deactivate field (preserves history)'}
                    >
                      {inactive ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDuplicate(idx)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-[#2563EB] cursor-pointer"
                    title="Duplicate Field"
                  >
                    <Copy size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditModal(idx)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-[#2563EB] cursor-pointer"
                    title="Edit Field"
                  >
                    <Edit2 size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(idx)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                    title="Remove Field"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Field Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <FileText size={16} className="text-[#2563EB]" />
                <h4 className="text-sm font-black text-[#082B61]">
                  {editingIndex !== null ? 'Edit Dynamic Field' : 'Add Dynamic Field'}
                </h4>
              </div>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X size={16} />
              </button>
            </div>

            {modalError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
                {modalError}
              </div>
            )}

            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#082B61] mb-1">Field Label *</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTitle(val);
                      if (!fieldIdManual) setFieldId(slugifyFieldId(val));
                    }}
                    placeholder="e.g. Purpose of travel"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#082B61] mb-1">Stable Field Identifier (fieldId) *</label>
                  <input
                    type="text"
                    value={fieldId}
                    onChange={(e) => {
                      setFieldIdManual(true);
                      setFieldId(slugifyFieldId(e.target.value));
                    }}
                    placeholder="e.g. purpose_of_travel"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#082B61] mb-1">Input Type</label>
                  <select
                    disabled={!allowFieldTypes}
                    value={inputType}
                    onChange={(e) => setInputType(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 font-semibold"
                  >
                    {FIELD_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-[#082B61] mb-1">Section / Group</label>
                  <select
                    value={section}
                    onChange={(e) => setSection(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200"
                  >
                    {availableSectionNames.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#082B61] mb-1">Placeholder</label>
                  <input
                    type="text"
                    value={placeholder}
                    onChange={(e) => setPlaceholder(e.target.value)}
                    placeholder="Optional input placeholder"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#082B61] mb-1">Help Text</label>
                  <input
                    type="text"
                    value={helpText}
                    onChange={(e) => setHelpText(e.target.value)}
                    placeholder="Short customer guidance"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 pt-1">
                <label className="inline-flex items-center gap-2 font-bold text-[#082B61] cursor-pointer">
                  <input type="checkbox" checked={isRequired} onChange={(e) => setIsRequired(e.target.checked)} />
                  <span>Always Required</span>
                </label>
                <label className="inline-flex items-center gap-2 font-bold text-[#082B61] cursor-pointer">
                  <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
                  <span>Active (Visible to customers)</span>
                </label>
                <label className="inline-flex items-center gap-2 font-bold text-emerald-800 cursor-pointer">
                  <input type="checkbox" checked={isSensitive} onChange={(e) => setIsSensitive(e.target.checked)} />
                  <span>Sensitive (Encrypt & mask in summary)</span>
                </label>
              </div>

              {/* Number bounds */}
              {inputType === 'number' && (
                <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div>
                    <label className="block font-bold text-[#082B61] mb-1">Minimum Value</label>
                    <input type="number" value={minValue} onChange={(e) => setMinValue(e.target.value)} className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white" />
                  </div>
                  <div>
                    <label className="block font-bold text-[#082B61] mb-1">Maximum Value</label>
                    <input type="number" value={maxValue} onChange={(e) => setMaxValue(e.target.value)} className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white" />
                  </div>
                </div>
              )}

              {/* Choice Options */}
              {['select', 'searchable-select', 'multi-select', 'radio', 'text-or-file'].includes(inputType) && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#082B61]">Options Configuration</span>
                    {inputType === 'searchable-select' && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold">
                        <input
                          type="checkbox"
                          checked={optionsSource === 'countries'}
                          onChange={(e) => setOptionsSource(e.target.checked ? 'countries' : '')}
                        />
                        <span>Use Destination Countries Catalogue</span>
                      </label>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {optionsList.map((opt, idx) => (
                      <span key={idx} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-semibold">
                        {opt}
                        <button type="button" onClick={() => setOptionsList(optionsList.filter((_, i) => i !== idx))} className="text-slate-400 hover:text-red-600 cursor-pointer">
                          <X size={11} />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newOptionInput}
                      onChange={(e) => setNewOptionInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const clean = newOptionInput.trim();
                          if (clean && !optionsList.includes(clean)) {
                            setOptionsList([...optionsList, clean]);
                            setNewOptionInput('');
                          }
                        }
                      }}
                      placeholder="Add option choice..."
                      className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = newOptionInput.trim();
                        if (clean && !optionsList.includes(clean)) {
                          setOptionsList([...optionsList, clean]);
                          setNewOptionInput('');
                        }
                      }}
                      className="px-3 h-8 rounded-lg bg-[#082B61] text-white font-bold cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                </div>
              )}

              {/* File Constraints */}
              {['file', 'text-or-file'].includes(inputType) && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <span className="font-bold text-[#082B61] block">File Upload Limits</span>
                  <div className="flex flex-wrap gap-1.5">
                    {COMMON_FORMATS.map((fmt) => {
                      const active = selectedFormats.includes(fmt);
                      return (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => {
                            if (active && selectedFormats.length > 1) {
                              setSelectedFormats(selectedFormats.filter((x) => x !== fmt));
                            } else if (!active) {
                              setSelectedFormats([...selectedFormats, fmt]);
                            }
                          }}
                          className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer ${
                            active ? 'bg-[#082B61] text-white border-[#082B61]' : 'bg-white text-slate-600 border-slate-200'
                          }`}
                        >
                          {fmt}
                        </button>
                      );
                    })}
                    <input
                      type="text"
                      value={customFormatInput}
                      onChange={(e) => setCustomFormatInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const clean = customFormatInput.trim().toUpperCase();
                          if (clean && !selectedFormats.includes(clean)) {
                            setSelectedFormats([...selectedFormats, clean]);
                            setCustomFormatInput('');
                          }
                        }
                      }}
                      placeholder="+ Ext"
                      className="w-16 h-7 px-2 rounded-lg border border-slate-200 bg-white text-[11px]"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="font-semibold">Max File Size (MB):</label>
                    <input
                      type="number"
                      min="1"
                      max="50"
                      value={maxSizeMb}
                      onChange={(e) => setMaxSizeMb(Number(e.target.value))}
                      className="w-20 h-8 px-2 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                </div>
              )}

              {/* Sub-fields Editor for Structured Group */}
              {inputType === 'group' && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#082B61]">Group Sub-Fields ({subFields.length})</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSubFields([
                          ...subFields,
                          { fieldId: '', title: '', inputType: 'text', placeholder: '', required: true }
                        ])
                      }
                      className="px-2.5 py-1 rounded-lg bg-[#2563EB] text-white font-bold text-[11px] cursor-pointer"
                    >
                      + Sub-Field
                    </button>
                  </div>
                  {subFields.map((sub, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-white p-2 rounded-lg border border-slate-200">
                      <input
                        type="text"
                        placeholder="Sub-field label *"
                        value={sub.title || ''}
                        onChange={(e) => {
                          const next = [...subFields];
                          next[idx] = { ...sub, title: e.target.value, fieldId: slugifyFieldId(e.target.value) };
                          setSubFields(next);
                        }}
                        className="col-span-5 h-7 px-2 rounded border border-slate-200"
                      />
                      <select
                        value={sub.inputType || 'text'}
                        onChange={(e) => {
                          const next = [...subFields];
                          next[idx] = { ...sub, inputType: e.target.value };
                          setSubFields(next);
                        }}
                        className="col-span-3 h-7 px-1.5 rounded border border-slate-200"
                      >
                        <option value="text">Text</option>
                        <option value="number">Number</option>
                        <option value="email">Email</option>
                        <option value="phone">Phone</option>
                      </select>
                      <label className="col-span-3 inline-flex items-center gap-1 text-[11px] font-semibold">
                        <input
                          type="checkbox"
                          checked={sub.required !== false}
                          onChange={(e) => {
                            const next = [...subFields];
                            next[idx] = { ...sub, required: e.target.checked };
                            setSubFields(next);
                          }}
                        />
                        Req
                      </label>
                      <button
                        type="button"
                        onClick={() => setSubFields(subFields.filter((_, i) => i !== idx))}
                        className="col-span-1 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Declarative Conditional Rules */}
              {otherFields.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50/50 border border-amber-200/80 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-amber-950">Declarative Visibility Rules (Show field when...)</span>
                    <div className="flex items-center gap-2">
                      <select
                        value={visibilityLogic}
                        onChange={(e) => setVisibilityLogic(e.target.value)}
                        className="h-7 px-2 rounded border border-amber-200 bg-white text-[11px] font-bold"
                      >
                        <option value="AND">Match ALL (AND)</option>
                        <option value="OR">Match ANY (OR)</option>
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setVisibilityRules([
                            ...visibilityRules,
                            { fieldId: otherFields[0]?.fieldId || '', operator: 'equals', value: '' }
                          ])
                        }
                        className="px-2.5 py-1 rounded bg-amber-700 text-white font-bold text-[11px] cursor-pointer"
                      >
                        + Rule
                      </button>
                    </div>
                  </div>
                  {visibilityRules.map((rule, rIdx) => (
                    <div key={rIdx} className="grid grid-cols-12 gap-2 items-center">
                      <select
                        value={rule.fieldId}
                        onChange={(e) => {
                          const next = [...visibilityRules];
                          next[rIdx] = { ...rule, fieldId: e.target.value };
                          setVisibilityRules(next);
                        }}
                        className="col-span-4 h-8 px-2 rounded border border-amber-200 bg-white"
                      >
                        {otherFields.map((of) => (
                          <option key={of.fieldId} value={of.fieldId}>{of.title}</option>
                        ))}
                      </select>
                      <select
                        value={rule.operator}
                        onChange={(e) => {
                          const next = [...visibilityRules];
                          next[rIdx] = { ...rule, operator: e.target.value };
                          setVisibilityRules(next);
                        }}
                        className="col-span-4 h-8 px-2 rounded border border-amber-200 bg-white"
                      >
                        {CONDITION_OPERATORS.map((op) => (
                          <option key={op} value={op}>{OPERATOR_LABELS[op] || op}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        disabled={['is_true', 'is_false', 'is_empty', 'not_empty'].includes(rule.operator)}
                        value={rule.value}
                        onChange={(e) => {
                          const next = [...visibilityRules];
                          next[rIdx] = { ...rule, value: e.target.value };
                          setVisibilityRules(next);
                        }}
                        placeholder="Target value..."
                        className="col-span-3 h-8 px-2 rounded border border-amber-200 bg-white disabled:opacity-40"
                      />
                      <button
                        type="button"
                        onClick={() => setVisibilityRules(visibilityRules.filter((_, i) => i !== rIdx))}
                        className="col-span-1 text-amber-700 hover:text-red-600 cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}

                  {enableDynamicBuilder && (
                    <div className="pt-2 border-t border-amber-200/70 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-amber-950">Conditional Required Rules (Make required when...)</span>
                        <div className="flex items-center gap-2">
                          <select
                            value={requiredLogic}
                            onChange={(e) => setRequiredLogic(e.target.value)}
                            className="h-7 px-2 rounded border border-amber-200 bg-white text-[11px] font-bold"
                          >
                            <option value="AND">Match ALL</option>
                            <option value="OR">Match ANY</option>
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              setRequiredRules([
                                ...requiredRules,
                                { fieldId: otherFields[0]?.fieldId || '', operator: 'equals', value: '' }
                              ])
                            }
                            className="px-2.5 py-1 rounded bg-white border border-amber-300 text-amber-900 font-bold text-[11px] cursor-pointer"
                          >
                            + Required Rule
                          </button>
                        </div>
                      </div>
                      {requiredRules.map((rule, rIdx) => (
                        <div key={rIdx} className="grid grid-cols-12 gap-2 items-center">
                          <select
                            value={rule.fieldId}
                            onChange={(e) => {
                              const next = [...requiredRules];
                              next[rIdx] = { ...rule, fieldId: e.target.value };
                              setRequiredRules(next);
                            }}
                            className="col-span-4 h-8 px-2 rounded border border-amber-200 bg-white"
                          >
                            {otherFields.map((of) => (
                              <option key={of.fieldId} value={of.fieldId}>{of.title}</option>
                            ))}
                          </select>
                          <select
                            value={rule.operator}
                            onChange={(e) => {
                              const next = [...requiredRules];
                              next[rIdx] = { ...rule, operator: e.target.value };
                              setRequiredRules(next);
                            }}
                            className="col-span-4 h-8 px-2 rounded border border-amber-200 bg-white"
                          >
                            {CONDITION_OPERATORS.map((op) => (
                              <option key={op} value={op}>{OPERATOR_LABELS[op] || op}</option>
                            ))}
                          </select>
                          <input
                            type="text"
                            disabled={['is_true', 'is_false', 'is_empty', 'not_empty'].includes(rule.operator)}
                            value={rule.value}
                            onChange={(e) => {
                              const next = [...requiredRules];
                              next[rIdx] = { ...rule, value: e.target.value };
                              setRequiredRules(next);
                            }}
                            placeholder="Target value..."
                            className="col-span-3 h-8 px-2 rounded border border-amber-200 bg-white disabled:opacity-40"
                          />
                          <button
                            type="button"
                            onClick={() => setRequiredRules(requiredRules.filter((_, i) => i !== rIdx))}
                            className="col-span-1 text-amber-700 hover:text-red-600 cursor-pointer"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveFieldModal}
                className="px-5 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
              >
                {editingIndex !== null ? 'Update Field' : 'Add Field'}
              </button>
            </div>
          </div>
        </div>
      )}

      {enableDynamicBuilder && (
        <CustomerFormPreviewModal
          isOpen={previewOpen}
          onClose={() => setPreviewOpen(false)}
          serviceTitle={serviceTitle}
          requirements={items}
          sections={sections}
        />
      )}
    </div>
  );
}
