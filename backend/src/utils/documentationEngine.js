/**
 * Declarative Dynamic Documentation Form & Condition Engine (Shared FE/BE Logic)
 *
 * Strictly declarative — never evaluates arbitrary code or JS expressions.
 */

export const SUPPORTED_INPUT_TYPES = Object.freeze([
  'text',
  'email',
  'phone',
  'number',
  'select',
  'searchable-select',
  'multi-select',
  'date',
  'date-range',
  'yes-no',
  'radio',
  'textarea',
  'repeatable-text',
  'group',
  'text-or-file',
  'file',
  'checkbox'
]);

export const CONDITION_OPERATORS = Object.freeze([
  'equals',
  'not_equals',
  'in',
  'not_in',
  'includes',
  'not_includes',
  'is_true',
  'is_false',
  'not_empty',
  'is_empty'
]);

export const PROHIBITED_CREDENTIAL_PATTERNS = [
  /portal\s*password/i,
  /income\s*tax.*password/i,
  /aadhaa?r\s*otp/i,
  /dsc\s*password/i,
  /dsc\s*(pin|private\s*key)/i,
  /private\s*key/i,
  /bank(ing)?\s*(login|password|pin|otp)/i,
  /net\s*banking/i,
  /debit\s*card\s*pin/i
];

export const LEGACY_FIELD_ALIASES = Object.freeze({
  purpose: ['purpose_of_travel', 'Purpose of travel'],
  purpose_of_travel: ['purpose', 'Purpose of travel'],
  incometype: ['income_type', 'Income Category', 'incomeType'],
  income_type: ['incomeType', 'Income Category'],
  entitytype: ['entity_type', 'Entity Type', 'entityType'],
  entity_type: ['entityType', 'Entity Type'],
  previous_visa_history: ['Previous travel/visa history'],
  is_round_trip: ['round_trip', 'Round Trip']
});

export function slugifyFieldId(raw = '') {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

export function normalizeConditionRules(rawRules) {
  if (!rawRules || typeof rawRules !== 'object') {
    return { logic: 'AND', rules: [] };
  }
  const logic = String(rawRules.logic || 'AND').toUpperCase() === 'OR' ? 'OR' : 'AND';
  const rules = Array.isArray(rawRules.rules)
    ? rawRules.rules
        .filter((r) => r && String(r.fieldId || '').trim())
        .map((r) => ({
          fieldId: String(r.fieldId).trim(),
          operator: CONDITION_OPERATORS.includes(r.operator) ? r.operator : 'equals',
          value: Array.isArray(r.value)
            ? r.value.map((v) => String(v ?? '').trim()).filter(Boolean)
            : r.value !== undefined && r.value !== null
              ? String(r.value).trim()
              : ''
        }))
    : [];
  return { logic, rules };
}

const DEFAULT_MAX_TEXT_LENGTH = 5000;
const PAN_FIELD_ID_RE = /^(pan|pan_number|pan_num|applicant_pan|business_pan)$/i;
const IFSC_FIELD_ID_RE = /^(ifsc|ifsc_code|bank_ifsc)$/i;
const PINCODE_FIELD_ID_RE = /^(pincode|pin_code|postal_code)$/i;
const PAN_VALUE_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC_VALUE_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const PINCODE_VALUE_RE = /^[1-9][0-9]{5}$/;

function todayIsoDate() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function parseDateOnly(raw) {
  const str = String(raw || '').trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const [y, m, d] = str.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      return null;
    }
    return str;
  }
  const dt = new Date(str);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString().slice(0, 10);
}

function resolveDateBound(bound) {
  const raw = String(bound || '').trim();
  if (!raw) return null;
  if (raw.toLowerCase() === 'today') return todayIsoDate();
  return parseDateOnly(raw);
}

function validateConfiguredStringFormat(fieldMeta, rawValue) {
  const inputType = String(fieldMeta?.inputType || 'text');
  if (inputType === 'file') return null;
  const fieldId = String(fieldMeta?.fieldId || '').trim();
  const normalized = String(rawValue || '').trim().toUpperCase();
  if (!normalized) return null;

  if (PAN_FIELD_ID_RE.test(fieldId) && !PAN_VALUE_RE.test(normalized)) {
    return `Enter a valid 10-character PAN (e.g., ABCDE1234F) for ${fieldMeta.title || 'PAN'}.`;
  }
  if (IFSC_FIELD_ID_RE.test(fieldId) && !IFSC_VALUE_RE.test(normalized)) {
    return `Enter a valid 11-character IFSC code (e.g., HDFC0001234) for ${fieldMeta.title || 'IFSC Code'}.`;
  }
  if (PINCODE_FIELD_ID_RE.test(fieldId) && !PINCODE_VALUE_RE.test(String(rawValue || '').trim())) {
    return `Enter a valid 6-digit PIN code for ${fieldMeta.title || 'PIN Code'}.`;
  }
  return null;
}

function validateOptionsMembership(fieldMeta, rawValue) {
  const inputType = String(fieldMeta?.inputType || '');
  if (!['select', 'radio', 'multi-select'].includes(inputType)) return null;
  const options = Array.isArray(fieldMeta?.options)
    ? fieldMeta.options.map((o) => String(o || '').trim()).filter(Boolean)
    : [];
  if (options.length === 0) return null;
  const allowedLower = new Set(options.map((o) => o.toLowerCase()));

  if (inputType === 'multi-select') {
    const selections = Array.isArray(rawValue)
      ? rawValue.map((v) => String(v || '').trim()).filter(Boolean)
      : String(rawValue || '')
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean);
    const invalid = selections.find((sel) => !allowedLower.has(sel.toLowerCase()));
    if (invalid) {
      return `Invalid option selected for ${fieldMeta.title}.`;
    }
    return null;
  }

  const single = String(rawValue || '').trim();
  if (single && !allowedLower.has(single.toLowerCase())) {
    return `Select a valid option for ${fieldMeta.title}.`;
  }
  return null;
}

function validateDateBounds(fieldMeta, isoDate) {
  if (!isoDate) return null;
  const minBound = resolveDateBound(fieldMeta?.minDate);
  if (minBound && isoDate < minBound) {
    return fieldMeta.minDate.toLowerCase() === 'today'
      ? `${fieldMeta.title} cannot be in the past.`
      : `${fieldMeta.title} cannot be earlier than ${minBound}.`;
  }
  const maxBound = resolveDateBound(fieldMeta?.maxDate);
  if (maxBound && isoDate > maxBound) {
    return fieldMeta.maxDate.toLowerCase() === 'today'
      ? `${fieldMeta.title} cannot be in the future.`
      : `${fieldMeta.title} cannot be later than ${maxBound}.`;
  }
  return null;
}

export function normalizeSubField(sub = {}, idx = 0) {
  const title = String(sub.title || sub.label || `Field ${idx + 1}`).trim();
  const fieldId = String(sub.fieldId || '').trim() || slugifyFieldId(title) || `sub_${idx + 1}`;
  const inputType = SUPPORTED_INPUT_TYPES.includes(sub.inputType) ? sub.inputType : 'text';
  return {
    fieldId,
    title,
    inputType,
    placeholder: String(sub.placeholder || '').trim(),
    helpText: String(sub.helpText || sub.description || '').trim(),
    required: sub.required !== false && sub.isRequired !== false,
    options: Array.isArray(sub.options) ? sub.options.map((o) => String(o || '').trim()).filter(Boolean) : [],
    minValue: sub.minValue !== undefined && sub.minValue !== '' && sub.minValue !== null ? Number(sub.minValue) : undefined,
    maxValue: sub.maxValue !== undefined && sub.maxValue !== '' && sub.maxValue !== null ? Number(sub.maxValue) : undefined,
    minLength: sub.minLength !== undefined && sub.minLength !== '' && sub.minLength !== null ? Number(sub.minLength) : undefined,
    maxLength: sub.maxLength !== undefined && sub.maxLength !== '' && sub.maxLength !== null ? Number(sub.maxLength) : undefined,
    minDate: String(sub.minDate || '').trim(),
    maxDate: String(sub.maxDate || '').trim(),
    isSensitive: Boolean(sub.isSensitive),
    displayOrder: Number.isFinite(Number(sub.displayOrder)) ? Number(sub.displayOrder) : idx + 1
  };
}

export function normalizeDocumentationField(raw = {}, idx = 0) {
  if (typeof raw === 'string') {
    const title = raw.trim();
    return {
      fieldId: slugifyFieldId(title) || `field_${idx + 1}`,
      title,
      description: '',
      helpText: '',
      category: 'Supporting Documents',
      section: 'Supporting Documents',
      required: true,
      isRequired: true,
      inputType: 'file',
      options: [],
      optionsSource: '',
      condition: '',
      acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
      maxSizeMb: 25,
      placeholder: '',
      conditionField: '',
      conditionValue: '',
      visibilityRules: { logic: 'AND', rules: [] },
      requiredRules: { logic: 'AND', rules: [] },
      subFields: [],
      repeatableConfig: { itemLabel: 'Entry', minItems: 1, maxItems: 15, addButtonLabel: 'Add item' },
      isSensitive: false,
      allowMultipleFiles: false,
      displayOrder: idx + 1,
      isActive: true
    };
  }

  const title = String(raw.title || raw.name || `Requirement ${idx + 1}`).trim();
  const fieldId =
    String(raw.fieldId || '').trim() ||
    slugifyFieldId(title) ||
    (raw._id ? `req_${String(raw._id)}` : `field_${idx + 1}`);
  const inputType = SUPPORTED_INPUT_TYPES.includes(String(raw.inputType || '').trim())
    ? String(raw.inputType).trim()
    : 'file';
  const section = String(raw.section || raw.category || (inputType === 'file' ? 'Supporting Documents' : 'Application Details')).trim();
  const helpText = String(raw.helpText || raw.description || raw.subtitle || '').trim();
  const reqBool = raw.required !== false && raw.isRequired !== false;

  return {
    ...(raw._id ? { _id: raw._id } : {}),
    ...(raw.id ? { id: raw.id } : {}),
    fieldId,
    title,
    name: title,
    description: helpText,
    helpText,
    category: section,
    section,
    required: reqBool,
    isRequired: reqBool,
    inputType,
    placeholder: String(raw.placeholder || '').trim(),
    options: Array.isArray(raw.options) ? raw.options.map((o) => String(o || '').trim()).filter(Boolean) : [],
    optionsSource: String(raw.optionsSource || '').trim(),
    condition: String(raw.condition || '').trim(),
    acceptedFormats:
      Array.isArray(raw.acceptedFormats) && raw.acceptedFormats.length > 0
        ? raw.acceptedFormats.map((f) => String(f || '').trim().toUpperCase()).filter(Boolean)
        : ['PDF', 'JPG', 'JPEG', 'PNG'],
    maxSizeMb: Number(raw.maxSizeMb) > 0 ? Math.min(50, Number(raw.maxSizeMb)) : 25,
    minValue: raw.minValue !== undefined && raw.minValue !== '' && raw.minValue !== null ? Number(raw.minValue) : undefined,
    maxValue: raw.maxValue !== undefined && raw.maxValue !== '' && raw.maxValue !== null ? Number(raw.maxValue) : undefined,
    minLength: raw.minLength !== undefined && raw.minLength !== '' && raw.minLength !== null ? Number(raw.minLength) : undefined,
    maxLength: raw.maxLength !== undefined && raw.maxLength !== '' && raw.maxLength !== null ? Number(raw.maxLength) : undefined,
    minDate: String(raw.minDate || '').trim(),
    maxDate: String(raw.maxDate || '').trim(),
    afterField: String(raw.afterField || '').trim(),
    conditionField: String(raw.conditionField || '').trim(),
    conditionValue: String(raw.conditionValue || '').trim(),
    visibilityRules: normalizeConditionRules(raw.visibilityRules),
    requiredRules: normalizeConditionRules(raw.requiredRules),
    subFields: Array.isArray(raw.subFields) ? raw.subFields.map(normalizeSubField) : [],
    repeatableConfig: {
      itemLabel: String(raw.repeatableConfig?.itemLabel || 'City / Entry').trim(),
      minItems: Number.isFinite(Number(raw.repeatableConfig?.minItems)) ? Number(raw.repeatableConfig.minItems) : 1,
      maxItems: Number.isFinite(Number(raw.repeatableConfig?.maxItems)) ? Number(raw.repeatableConfig.maxItems) : 15,
      addButtonLabel: String(raw.repeatableConfig?.addButtonLabel || 'Add entry').trim()
    },
    isSensitive: Boolean(raw.isSensitive),
    allowMultipleFiles: Boolean(raw.allowMultipleFiles),
    defaultValue: raw.defaultValue !== undefined ? raw.defaultValue : undefined,
    displayOrder: Number.isFinite(Number(raw.displayOrder)) ? Number(raw.displayOrder) : idx + 1,
    isActive: raw.isActive !== false
  };
}

export function buildFieldLookupMap(fields = []) {
  const map = new Map();
  for (const f of Array.isArray(fields) ? fields : []) {
    if (!f) continue;
    if (f.fieldId) {
      map.set(String(f.fieldId), f);
      map.set(String(f.fieldId).toLowerCase(), f);
    }
    if (f._id) map.set(String(f._id), f);
    if (f.id) map.set(String(f.id), f);
    if (f.title) {
      map.set(String(f.title), f);
      map.set(String(f.title).toLowerCase(), f);
    }
  }
  return map;
}

export function resolveDetailValue(fieldOrKey, details = {}, fieldMap = null) {
  if (!details || typeof details !== 'object') return undefined;
  const candidateKeys = [];

  if (typeof fieldOrKey === 'string') {
    const rawKey = fieldOrKey.trim();
    candidateKeys.push(rawKey, rawKey.toLowerCase());
    const aliases = LEGACY_FIELD_ALIASES[rawKey] || LEGACY_FIELD_ALIASES[rawKey.toLowerCase()] || [];
    candidateKeys.push(...aliases);
    if (fieldMap) {
      const targetMeta = fieldMap.get(rawKey) || fieldMap.get(rawKey.toLowerCase());
      if (targetMeta) {
        if (targetMeta.fieldId) candidateKeys.push(targetMeta.fieldId);
        if (targetMeta._id) candidateKeys.push(String(targetMeta._id));
        if (targetMeta.id) candidateKeys.push(String(targetMeta.id));
        if (targetMeta.title) candidateKeys.push(targetMeta.title);
      }
    }
  } else if (fieldOrKey && typeof fieldOrKey === 'object') {
    if (fieldOrKey.fieldId) candidateKeys.push(fieldOrKey.fieldId);
    if (fieldOrKey._id) candidateKeys.push(String(fieldOrKey._id));
    if (fieldOrKey.id) candidateKeys.push(String(fieldOrKey.id));
    if (fieldOrKey.title) {
      candidateKeys.push(fieldOrKey.title);
      candidateKeys.push(slugifyFieldId(fieldOrKey.title));
    }
    const aliases = LEGACY_FIELD_ALIASES[fieldOrKey.fieldId] || [];
    candidateKeys.push(...aliases);
  }

  for (const key of candidateKeys) {
    if (!key) continue;
    if (Object.prototype.hasOwnProperty.call(details, key)) {
      const val = details[key];
      if (val !== undefined && val !== null) return val;
    }
  }

  const lowerKeys = new Set(candidateKeys.map((k) => String(k || '').toLowerCase()).filter(Boolean));
  for (const [dk, dv] of Object.entries(details)) {
    if (lowerKeys.has(dk.toLowerCase()) && dv !== undefined && dv !== null) {
      return dv;
    }
  }
  return undefined;
}

function normalizeComparableString(val) {
  if (Array.isArray(val)) {
    return val.map((v) => String(v || '').trim()).filter(Boolean).join(', ');
  }
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (val && typeof val === 'object') {
    if (val.text !== undefined) return String(val.text || '').trim();
    if (val.startDate || val.endDate) return `${val.startDate || ''} ${val.endDate || ''}`.trim();
    return Object.values(val).map((v) => String(v || '').trim()).filter(Boolean).join(' ');
  }
  if (val === undefined || val === null) return '';
  return String(val).trim();
}

export function isValueEmpty(val, inputType = 'text') {
  if (val === undefined || val === null) return true;
  if (Array.isArray(val)) return val.map((v) => String(v || '').trim()).filter(Boolean).length === 0;
  if (typeof val === 'boolean') return inputType === 'checkbox' ? !val : false;
  if (typeof val === 'object') {
    if (inputType === 'date-range') {
      return !String(val.startDate || '').trim() || !String(val.endDate || '').trim();
    }
    if (inputType === 'text-or-file') {
      return !String(val.text || '').trim() && !String(val.fileName || val.storageKey || '').trim();
    }
    return Object.values(val).every((v) => isValueEmpty(v));
  }
  return String(val).trim().length === 0;
}

export function evaluateSingleRule(rule, details = {}, fieldMap = null) {
  if (!rule || !rule.fieldId) return true;
  const rawVal = resolveDetailValue(rule.fieldId, details, fieldMap);
  const strVal = normalizeComparableString(rawVal).toLowerCase();
  const arrVals = Array.isArray(rawVal)
    ? rawVal.map((v) => String(v || '').trim().toLowerCase()).filter(Boolean)
    : strVal
      ? strVal.split(',').map((s) => s.trim()).filter(Boolean)
      : [];

  const targets = (Array.isArray(rule.value) ? rule.value : String(rule.value || '').split(','))
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  switch (rule.operator) {
    case 'is_empty':
      return isValueEmpty(rawVal);
    case 'not_empty':
      return !isValueEmpty(rawVal);
    case 'is_true':
      return rawVal === true || strVal === 'true' || strVal === 'yes' || strVal === '1';
    case 'is_false':
      return rawVal === false || strVal === 'false' || strVal === 'no' || strVal === '0';
    case 'equals':
      return Boolean(strVal) && targets.some((t) => strVal === t || arrVals.includes(t));
    case 'not_equals':
      return !strVal || !targets.some((t) => strVal === t || arrVals.includes(t));
    case 'in':
      return Boolean(strVal) && targets.some((t) => arrVals.includes(t) || strVal === t);
    case 'not_in':
      return !strVal || !targets.some((t) => arrVals.includes(t) || strVal === t);
    case 'includes':
      return Boolean(strVal) && targets.some((t) => strVal.includes(t) || arrVals.some((a) => a.includes(t)));
    case 'not_includes':
      return !strVal || !targets.some((t) => strVal.includes(t) || arrVals.some((a) => a.includes(t)));
    default:
      return true;
  }
}

export function evaluateConditionRuleGroup(ruleGroup, details = {}, fieldMap = null) {
  const rules = Array.isArray(ruleGroup?.rules) ? ruleGroup.rules : [];
  if (rules.length === 0) return null; // null = no rules defined
  const isOr = String(ruleGroup.logic || 'AND').toUpperCase() === 'OR';
  if (isOr) {
    return rules.some((rule) => evaluateSingleRule(rule, details, fieldMap));
  }
  return rules.every((rule) => evaluateSingleRule(rule, details, fieldMap));
}

export function isFieldVisible(field, details = {}, fieldMap = null) {
  if (!field || field.isActive === false) return false;

  const groupResult = evaluateConditionRuleGroup(field.visibilityRules, details, fieldMap);
  if (groupResult !== null) {
    return groupResult;
  }

  // Fallback to legacy conditionField / conditionValue
  if (field.conditionField && field.conditionValue) {
    const rawVal = resolveDetailValue(field.conditionField, details, fieldMap);
    const valStr = normalizeComparableString(rawVal).toLowerCase();
    const arrVals = Array.isArray(rawVal)
      ? rawVal.map((v) => String(v || '').trim().toLowerCase()).filter(Boolean)
      : valStr
        ? valStr.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
    const targets = String(field.conditionValue)
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (!valStr && arrVals.length === 0) return false;
    return targets.some((t) => valStr === t || valStr.includes(t) || arrVals.some((a) => a === t || a.includes(t)));
  }

  return true;
}

export function isFieldRequired(field, details = {}, fieldMap = null) {
  if (!isFieldVisible(field, details, fieldMap)) return false;
  if (field.required === true || field.isRequired === true) return true;
  const reqRuleResult = evaluateConditionRuleGroup(field.requiredRules, details, fieldMap);
  return reqRuleResult === true;
}

export function findMatchingDocument(field, documents = []) {
  const reqIdStr = field._id ? String(field._id) : String(field.id || '').trim();
  const fieldIdLower = String(field.fieldId || '').toLowerCase().trim();
  const titleLower = String(field.title || '').toLowerCase().trim();

  return (Array.isArray(documents) ? documents : []).find((doc) => {
    if (!doc || (!doc.storageKey && !doc.documentId)) return false;
    const docKeyLower = String(doc.requirementKey || '').toLowerCase().trim();
    if (reqIdStr && docKeyLower === reqIdStr.toLowerCase()) return true;
    if (fieldIdLower && docKeyLower === fieldIdLower) return true;
    const docTypeLower = String(doc.documentType || doc.title || doc.name || '').toLowerCase().trim();
    if (!docTypeLower || !titleLower) return false;
    return docTypeLower === titleLower || docTypeLower.includes(titleLower) || titleLower.includes(docTypeLower);
  });
}

export function stripHiddenConditionalDetails(fields = [], details = {}, documents = []) {
  const normalizedFields = (Array.isArray(fields) ? fields : []).map(normalizeDocumentationField);
  const fieldMap = buildFieldLookupMap(normalizedFields);
  const cleanedDetails = {};
  const visibleDocKeys = new Set();
  const referencedCondKeys = new Set();

  for (const field of normalizedFields) {
    if (field.conditionField) referencedCondKeys.add(String(field.conditionField).toLowerCase());
    for (const r of field.visibilityRules?.rules || []) {
      if (r.fieldId) referencedCondKeys.add(String(r.fieldId).toLowerCase());
    }
    for (const r of field.requiredRules?.rules || []) {
      if (r.fieldId) referencedCondKeys.add(String(r.fieldId).toLowerCase());
    }

    if (!isFieldVisible(field, details, fieldMap)) continue;
    if (field.inputType === 'file') {
      visibleDocKeys.add(field.fieldId);
      if (field._id) visibleDocKeys.add(String(field._id));
      visibleDocKeys.add(field.title.toLowerCase());
      continue;
    }
    if (field.inputType === 'text-or-file') {
      visibleDocKeys.add(field.fieldId);
    }

    const val = resolveDetailValue(field, details, fieldMap);
    if (val === undefined) continue;

    if (field.inputType === 'group' && val && typeof val === 'object' && !Array.isArray(val) && Array.isArray(field.subFields) && field.subFields.length > 0) {
      const scopedGroup = {};
      const allowedSubIds = new Set(field.subFields.map((s) => String(s.fieldId)));
      for (const [sk, sv] of Object.entries(val)) {
        if (allowedSubIds.has(sk)) scopedGroup[sk] = sv;
      }
      cleanedDetails[field.fieldId] = scopedGroup;
    } else if (field.inputType === 'repeatable-text' && Array.isArray(val)) {
      cleanedDetails[field.fieldId] = val.map((item) => String(item ?? '').trim()).filter(Boolean);
    } else {
      cleanedDetails[field.fieldId] = val;
    }
  }

  // Retain primitive conditional selector values referenced by rules when not already modeled as a field
  const allConfiguredKeys = new Set();
  for (const f of normalizedFields) {
    allConfiguredKeys.add(f.fieldId.toLowerCase());
    if (f._id) allConfiguredKeys.add(String(f._id).toLowerCase());
    allConfiguredKeys.add(f.title.toLowerCase());
    for (const alias of LEGACY_FIELD_ALIASES[f.fieldId] || []) {
      allConfiguredKeys.add(String(alias).toLowerCase());
    }
  }
  for (const [k, v] of Object.entries(details || {})) {
    const kl = k.toLowerCase();
    if (!allConfiguredKeys.has(kl) && referencedCondKeys.has(kl) && !Object.prototype.hasOwnProperty.call(cleanedDetails, k)) {
      cleanedDetails[k] = v;
    }
  }

  const cleanedDocuments = (Array.isArray(documents) ? documents : []).filter((doc) => {
    if (!doc) return false;
    const keyLower = String(doc.requirementKey || '').toLowerCase();
    const typeLower = String(doc.documentType || doc.title || '').toLowerCase();
    const matchedField = normalizedFields.find(
      (f) =>
        (keyLower && (f.fieldId.toLowerCase() === keyLower || String(f._id || '').toLowerCase() === keyLower)) ||
        (typeLower && (f.title.toLowerCase() === typeLower || f.title.toLowerCase().includes(typeLower)))
    );
    if (!matchedField) return true;
    return isFieldVisible(matchedField, details, fieldMap);
  });

  return { details: cleanedDetails, documents: cleanedDocuments };
}

export function maskSensitiveDetailValue(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string' || typeof value === 'number') {
    const str = String(value).trim();
    if (!str) return '';
    if (str.length <= 4) return '*'.repeat(str.length);
    return `${'*'.repeat(Math.min(12, Math.max(4, str.length - 4)))}${str.slice(-4)}`;
  }
  if (Array.isArray(value)) {
    return value.map((item) => maskSensitiveDetailValue(item));
  }
  if (typeof value === 'object') {
    if (value.text !== undefined) {
      return { ...value, text: maskSensitiveDetailValue(value.text) };
    }
    const masked = {};
    for (const [k, v] of Object.entries(value)) {
      if (/account.*name|bank.*name|branch/i.test(k) && !/number|num|ifsc|iban|swift|routing|pan|aadhaa?r/i.test(k)) {
        masked[k] = v;
      } else {
        masked[k] = maskSensitiveDetailValue(v);
      }
    }
    return masked;
  }
  return value;
}

export function detectConditionCycles(fields = []) {
  const normalized = fields.map(normalizeDocumentationField);
  const graph = new Map();
  for (const f of normalized) {
    const deps = new Set();
    for (const r of f.visibilityRules?.rules || []) {
      if (r.fieldId) deps.add(r.fieldId);
    }
    for (const r of f.requiredRules?.rules || []) {
      if (r.fieldId) deps.add(r.fieldId);
    }
    if (f.conditionField) {
      const target = normalized.find(
        (x) =>
          x.fieldId === f.conditionField ||
          x.fieldId.toLowerCase() === f.conditionField.toLowerCase() ||
          (LEGACY_FIELD_ALIASES[f.conditionField.toLowerCase()] || []).includes(x.fieldId)
      );
      if (target) deps.add(target.fieldId);
    }
    graph.set(f.fieldId, Array.from(deps));
  }

  const visited = new Set();
  const stack = new Set();

  function hasCycle(node) {
    if (stack.has(node)) return node;
    if (visited.has(node)) return null;
    visited.add(node);
    stack.add(node);
    for (const dep of graph.get(node) || []) {
      const cyc = hasCycle(dep);
      if (cyc) return cyc;
    }
    stack.delete(node);
    return null;
  }

  for (const key of graph.keys()) {
    const cyc = hasCycle(key);
    if (cyc) return cyc;
  }
  return null;
}

export function validateDocumentationConfig({ requirements = [], sections = [] } = {}) {
  const errors = [];
  const normalized = (Array.isArray(requirements) ? requirements : []).map(normalizeDocumentationField);
  const seenIds = new Set();

  for (const field of normalized) {
    if (!field.title) {
      errors.push('Every requirement field must have a label/title.');
    }
    const idLower = field.fieldId.toLowerCase();
    if (seenIds.has(idLower)) {
      errors.push(`Duplicate field identifier detected: '${field.fieldId}'.`);
    }
    seenIds.add(idLower);

    if (PROHIBITED_CREDENTIAL_PATTERNS.some((re) => re.test(field.title) || re.test(field.placeholder))) {
      errors.push(
        `Field '${field.title}' violates security policy: external passwords, PINs, private keys, or Aadhaar OTPs cannot be collected.`
      );
    }

    if (
      field.isActive !== false &&
      ['select', 'multi-select', 'radio'].includes(field.inputType) &&
      (!Array.isArray(field.options) || field.options.length === 0)
    ) {
      errors.push(`Field '${field.title}' (${field.inputType}) must define at least one option.`);
    }

    if (field.minValue !== undefined && field.maxValue !== undefined && field.minValue > field.maxValue) {
      errors.push(`Field '${field.title}' has minValue greater than maxValue.`);
    }

    if (field.minLength !== undefined && field.maxLength !== undefined && field.minLength > field.maxLength) {
      errors.push(`Field '${field.title}' has minLength greater than maxLength.`);
    }

    if (field.inputType === 'group' && field.isActive !== false && (!Array.isArray(field.subFields) || field.subFields.length === 0)) {
      errors.push(`Structured group '${field.title}' should define at least one sub-field.`);
    }
  }

  const cycleNode = detectConditionCycles(normalized);
  if (cycleNode) {
    errors.push(`Circular conditional dependency detected involving '${cycleNode}'.`);
  }

  // Validate rule targets exist
  for (const field of normalized) {
    const allRules = [...(field.visibilityRules?.rules || []), ...(field.requiredRules?.rules || [])];
    for (const rule of allRules) {
      if (rule.fieldId === field.fieldId) {
        errors.push(`Field '${field.title}' cannot depend on itself.`);
      } else if (!seenIds.has(String(rule.fieldId).toLowerCase())) {
        errors.push(`Field '${field.title}' references unknown conditional source '${rule.fieldId}'.`);
      }
    }
  }

  if (Array.isArray(sections)) {
    const seenSections = new Set();
    for (const sec of sections) {
      const id = String(sec?.id || sec?.name || '').trim().toLowerCase();
      if (id && seenSections.has(id)) {
        errors.push(`Duplicate section identifier '${sec.id || sec.name}'.`);
      }
      if (id) seenSections.add(id);
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    normalizedRequirements: normalized
  };
}

export function validateDynamicDetailsAndDocs({
  fields = [],
  details = {},
  documents = [],
  validateEmailFn = null,
  validatePhoneFn = null
} = {}) {
  const normalized = (Array.isArray(fields) ? fields : []).map(normalizeDocumentationField);
  const fieldMap = buildFieldLookupMap(normalized);
  const fieldErrors = {};
  const missingFields = [];
  const missingDocs = [];

  for (const field of normalized) {
    if (!isFieldVisible(field, details, fieldMap)) continue;
    const reqNow = isFieldRequired(field, details, fieldMap);

    if (field.inputType === 'file') {
      const matched = findMatchingDocument(field, documents);
      if (reqNow && !matched) {
        missingDocs.push(field.title);
        fieldErrors[field.fieldId] = `Please upload ${field.title}.`;
      }
      continue;
    }

    if (field.inputType === 'text-or-file') {
      const raw = resolveDetailValue(field, details, fieldMap);
      const textVal = typeof raw === 'object' ? String(raw?.text || '').trim() : String(raw || '').trim();
      const matched = findMatchingDocument(field, documents);
      if (reqNow && !textVal && !matched) {
        missingFields.push(field.title);
        fieldErrors[field.fieldId] = `Provide ${field.title} details or attach a supporting file.`;
      } else if (textVal) {
        const maxLen = field.maxLength !== undefined ? field.maxLength : DEFAULT_MAX_TEXT_LENGTH;
        if (field.minLength !== undefined && textVal.length < field.minLength) {
          fieldErrors[field.fieldId] = `${field.title} must be at least ${field.minLength} characters.`;
        } else if (textVal.length > maxLen) {
          fieldErrors[field.fieldId] = `${field.title} must not exceed ${maxLen} characters.`;
        } else {
          const fmtErr = validateConfiguredStringFormat(field, textVal);
          if (fmtErr) fieldErrors[field.fieldId] = fmtErr;
        }
      }
      continue;
    }

    if (field.inputType === 'group') {
      const groupObj = resolveDetailValue(field, details, fieldMap);
      const subValues = groupObj && typeof groupObj === 'object' && !Array.isArray(groupObj) ? groupObj : {};
      const hasAnySubValue = Object.values(subValues).some((sv) => !isValueEmpty(sv));
      const checkSubRequired = reqNow || hasAnySubValue;
      let groupMissing = false;
      for (const sub of field.subFields || []) {
        const subVal = subValues[sub.fieldId];
        const subErrKey = `${field.fieldId}.${sub.fieldId}`;
        if (checkSubRequired && sub.required !== false && isValueEmpty(subVal, sub.inputType)) {
          groupMissing = true;
          fieldErrors[subErrKey] = `${sub.title} is required.`;
        } else if (!isValueEmpty(subVal, sub.inputType)) {
          if (sub.inputType === 'email' && validateEmailFn && !validateEmailFn(subVal)?.isValid) {
            fieldErrors[subErrKey] = 'Enter a valid email address.';
          } else if (sub.inputType === 'phone' && validatePhoneFn && !validatePhoneFn(subVal)?.isValid) {
            fieldErrors[subErrKey] = 'Enter a valid mobile number.';
          } else if (sub.inputType === 'number') {
            const subNum = Number(subVal);
            if (Number.isNaN(subNum) || !Number.isFinite(subNum)) {
              fieldErrors[subErrKey] = `${sub.title} must be a valid number.`;
            } else {
              if (sub.minValue !== undefined && subNum < sub.minValue) {
                fieldErrors[subErrKey] = `${sub.title} must be at least ${sub.minValue}.`;
              }
              if (sub.maxValue !== undefined && subNum > sub.maxValue) {
                fieldErrors[subErrKey] = `${sub.title} cannot exceed ${sub.maxValue}.`;
              }
            }
          } else if (sub.inputType === 'date') {
            const iso = parseDateOnly(subVal);
            if (!iso) {
              fieldErrors[subErrKey] = `Select a valid date for ${sub.title}.`;
            } else {
              const dateErr = validateDateBounds(sub, iso);
              if (dateErr) fieldErrors[subErrKey] = dateErr;
            }
          } else if (['select', 'radio', 'multi-select'].includes(sub.inputType)) {
            const optErr = validateOptionsMembership(sub, subVal);
            if (optErr) fieldErrors[subErrKey] = optErr;
          } else if (typeof subVal === 'string') {
            const trimmed = subVal.trim();
            const maxLen = sub.maxLength !== undefined ? sub.maxLength : DEFAULT_MAX_TEXT_LENGTH;
            if (sub.minLength !== undefined && trimmed.length < sub.minLength) {
              fieldErrors[subErrKey] = `${sub.title} must be at least ${sub.minLength} characters.`;
            } else if (trimmed.length > maxLen) {
              fieldErrors[subErrKey] = `${sub.title} must not exceed ${maxLen} characters.`;
            } else {
              const fmtErr = validateConfiguredStringFormat(sub, trimmed);
              if (fmtErr) fieldErrors[subErrKey] = fmtErr;
            }
          }
        }
      }
      if (reqNow && groupMissing) {
        missingFields.push(field.title);
        if (!fieldErrors[field.fieldId]) {
          fieldErrors[field.fieldId] = `Please complete all required fields in ${field.title}.`;
        }
      }
      continue;
    }

    const val = resolveDetailValue(field, details, fieldMap);
    if (reqNow && isValueEmpty(val, field.inputType)) {
      missingFields.push(field.title);
      fieldErrors[field.fieldId] = `${field.title} is required.`;
      continue;
    }

    if (isValueEmpty(val, field.inputType)) continue;

    if (field.inputType === 'email' && validateEmailFn) {
      const res = validateEmailFn(val);
      if (!res?.isValid) {
        fieldErrors[field.fieldId] = res?.error || 'Please enter a valid email address.';
      }
    } else if (field.inputType === 'phone' && validatePhoneFn) {
      const res = validatePhoneFn(val);
      if (!res?.isValid) {
        fieldErrors[field.fieldId] = res?.error || 'Please enter a valid 10-digit mobile number.';
      }
    } else if (field.inputType === 'number') {
      const num = Number(val);
      if (Number.isNaN(num) || !Number.isFinite(num)) {
        fieldErrors[field.fieldId] = `${field.title} must be a valid number.`;
      } else {
        if (field.minValue !== undefined && num < field.minValue) {
          fieldErrors[field.fieldId] = `${field.title} must be at least ${field.minValue}.`;
        }
        if (field.maxValue !== undefined && num > field.maxValue) {
          fieldErrors[field.fieldId] = `${field.title} cannot exceed ${field.maxValue}.`;
        }
      }
    } else if (['select', 'radio', 'multi-select'].includes(field.inputType)) {
      const optErr = validateOptionsMembership(field, val);
      if (optErr) fieldErrors[field.fieldId] = optErr;
    } else if (field.inputType === 'date-range' && typeof val === 'object') {
      const s = parseDateOnly(val.startDate);
      const e = parseDateOnly(val.endDate);
      if (!s || !e) {
        fieldErrors[field.fieldId] = 'Select valid start and end dates.';
      } else if (e < s) {
        fieldErrors[field.fieldId] = 'Return / end date cannot be earlier than start date.';
      } else {
        const startErr = validateDateBounds(field, s);
        const endErr = field.maxDate ? validateDateBounds({ ...field, minDate: '' }, e) : null;
        if (startErr) fieldErrors[field.fieldId] = startErr;
        else if (endErr) fieldErrors[field.fieldId] = endErr;
      }
    } else if (field.inputType === 'date') {
      const iso = parseDateOnly(val);
      if (!iso) {
        fieldErrors[field.fieldId] = 'Select a valid date.';
      } else {
        const dateErr = validateDateBounds(field, iso);
        if (dateErr) {
          fieldErrors[field.fieldId] = dateErr;
        }
        const compareKey = field.afterField || (field.fieldId === 'return_date' ? 'departure_date' : '');
        if (!fieldErrors[field.fieldId] && compareKey) {
          const refRaw = resolveDetailValue(compareKey, details, fieldMap);
          const refIso = refRaw ? parseDateOnly(refRaw) : null;
          if (refIso && iso < refIso) {
            fieldErrors[field.fieldId] =
              field.fieldId === 'return_date'
                ? 'Return date cannot precede departure date.'
                : `${field.title} cannot precede ${fieldMap.get(compareKey)?.title || compareKey}.`;
          }
        }
      }
    } else if (field.inputType === 'repeatable-text') {
      const items = Array.isArray(val) ? val.map((x) => String(x || '').trim()).filter(Boolean) : [];
      const minItems = field.repeatableConfig?.minItems ?? (reqNow ? 1 : 0);
      const maxItems = field.repeatableConfig?.maxItems;
      const itemMaxLen = field.maxLength !== undefined ? field.maxLength : DEFAULT_MAX_TEXT_LENGTH;
      if (reqNow && items.length < Math.max(1, minItems)) {
        fieldErrors[field.fieldId] = `Add at least ${Math.max(1, minItems)} ${field.repeatableConfig?.itemLabel || 'entry'}.`;
      } else if (Number.isFinite(Number(maxItems)) && Number(maxItems) > 0 && items.length > Number(maxItems)) {
        fieldErrors[field.fieldId] = `You can add at most ${Number(maxItems)} ${field.repeatableConfig?.itemLabel || 'entries'} for ${field.title}.`;
      } else if (items.some((item) => item.length > itemMaxLen)) {
        fieldErrors[field.fieldId] = `Each ${field.repeatableConfig?.itemLabel || 'entry'} in ${field.title} must not exceed ${itemMaxLen} characters.`;
      }
    } else if (typeof val === 'string') {
      const trimmed = val.trim();
      const maxLen = field.maxLength !== undefined ? field.maxLength : DEFAULT_MAX_TEXT_LENGTH;
      if (field.minLength !== undefined && trimmed.length < field.minLength) {
        fieldErrors[field.fieldId] = `${field.title} must be at least ${field.minLength} characters.`;
      } else if (trimmed.length > maxLen) {
        fieldErrors[field.fieldId] = `${field.title} must not exceed ${maxLen} characters.`;
      } else {
        const fmtErr = validateConfiguredStringFormat(field, trimmed);
        if (fmtErr) fieldErrors[field.fieldId] = fmtErr;
      }
    }
  }

  return {
    isValid: missingFields.length === 0 && missingDocs.length === 0 && Object.keys(fieldErrors).length === 0,
    missingFields,
    missingDocs,
    fieldErrors
  };
}
