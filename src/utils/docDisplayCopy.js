/**
 * Customer-facing display text sanitizer for documentation services.
 * Removes legacy internal/draft phrasing from live database records without
 * altering stored configurations, requirements, or pricing.
 */
export function sanitizeCustomerDocCopy(text = '') {
  if (!text) return '';
  return String(text)
    .replace(/\s*\(optional\s*[—–-]\s*pending detailed checklist\)/gi, ' (optional)')
    .replace(/\s*\(Optional\s*\/\s*Configurable\)/gi, ' (Optional)')
    .replace(
      /Initial configuration covers Proprietorship applicants;\s*additional entity types can be configured by admin\./gi,
      'This service currently covers Proprietorship applicants.'
    )
    .replace(
      /Detailed income-specific statutory checklists remain configurable per client case and will be coordinated cleanly by our team if additional records are needed\./gi,
      'Income-specific supporting documents are optional at intake; our specialist will confirm any additional records needed for your case.'
    )
    .replace(
      /Income-specific supplemental document requests remain pending final detailed checklist configuration and are marked optional here\./gi,
      'Additional income-specific records may be requested by our specialist after reviewing your initial details.'
    )
    .trim();
}
