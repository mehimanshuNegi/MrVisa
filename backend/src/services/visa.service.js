import mongoose from 'mongoose';
import { Visa } from '../models/Visa.js';
import { Country } from '../models/Country.js';
import { ApiError } from '../utils/apiError.js';
import { auditService } from './audit.service.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from '../constants/statuses.js';
import { generateSlug } from './country.service.js';
import { pricingService } from './pricing.service.js';
import { escapeRegex } from '../utils/sanitize.js';
import { publicCache } from '../utils/publicCache.js';

function normalizeDocRequirementItem(d) {
  if (!d) return null;
  if (typeof d === 'string') {
    const trimmed = d.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof d === 'object') {
    const title = (d.title || d.name || '').trim();
    if (!title) return null;
    const acceptedFormats = Array.isArray(d.acceptedFormats) && d.acceptedFormats.length > 0
      ? d.acceptedFormats.map((f) => String(f).trim().toUpperCase()).filter(Boolean)
      : ['PDF', 'JPG', 'PNG'];
    const isReq = d.required !== false && d.isRequired !== false;
    return {
      ...(d.id || d._id ? { id: String(d.id || d._id).trim() } : {}),
      title,
      name: title,
      acceptedFormats,
      subtitle: d.subtitle ? String(d.subtitle).trim() : '',
      description: d.description ? String(d.description).trim() : '',
      detail: d.detail ? String(d.detail).trim() : '',
      guidance: d.guidance ? String(d.guidance).trim() : '',
      required: isReq,
      isRequired: isReq,
      ...(d.category ? { category: String(d.category).trim() } : {}),
      ...(d.inputType ? { inputType: String(d.inputType).trim() } : {}),
      ...(d.placeholder ? { placeholder: String(d.placeholder).trim() } : {}),
      ...(Array.isArray(d.options) ? { options: d.options.map((o) => String(o).trim()).filter(Boolean) } : {}),
      ...(d.maxSizeMb !== undefined ? { maxSizeMb: Number(d.maxSizeMb) || 5 } : {}),
      ...(d.condition ? { condition: String(d.condition).trim() } : {}),
      ...(d.conditionField ? { conditionField: String(d.conditionField).trim() } : {}),
      ...(d.conditionValue ? { conditionValue: String(d.conditionValue).trim() } : {}),
      ...(d.displayOrder !== undefined ? { displayOrder: Number(d.displayOrder) || 0 } : {}),
      ...(d.isActive !== undefined ? { isActive: Boolean(d.isActive) } : {})
    };
  }
  return null;
}

class VisaService {
  /**
   * Fetch all visas with multi-parameter filtering, search, and pagination
   */
  async getAllVisas({
    query = '',
    country = '',
    visaType = '',
    documentCategory = '',
    status = 'ALL',
    isPopular = undefined,
    page = 1,
    limit = 50,
    includeDeleted = false,
    compact = false
  } = {}) {
    const cleanVisaType = typeof visaType === 'string' ? visaType.trim() : '';
    const cleanDocCat = typeof documentCategory === 'string' ? documentCategory.trim() : '';
    const cleanQuery = typeof query === 'string' ? query.trim() : '';
    const cleanCountry = typeof country === 'string' ? country.trim() : '';
    const cleanPage = Math.max(1, Number(page) || 1);
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 50));

    const runQuery = async () => {
      const filter = {};
      if (!includeDeleted) filter.isDeleted = false;

      if (status === 'ACTIVE') filter.isActive = true;
      if (status === 'INACTIVE') filter.isActive = false;

      if (isPopular !== undefined && isPopular !== 'ALL' && isPopular !== 'All') {
        filter.isPopular = isPopular === true || isPopular === 'true';
      }

      if (cleanVisaType && cleanVisaType !== 'All Visa Types' && cleanVisaType !== 'all') {
        filter.visaType = { $regex: new RegExp(`^${escapeRegex(cleanVisaType)}$`, 'i') };
      }

      if (cleanDocCat && cleanDocCat !== 'Any Documents' && cleanDocCat !== 'all') {
        filter.documentCategory = { $regex: new RegExp(`^${escapeRegex(cleanDocCat)}$`, 'i') };
      }

      if (cleanQuery) {
        const q = escapeRegex(cleanQuery);
        filter.$or = [
          { title: { $regex: q, $options: 'i' } },
          { displayName: { $regex: q, $options: 'i' } },
          { countryName: { $regex: q, $options: 'i' } },
          { countryCode: { $regex: q, $options: 'i' } },
          { slug: { $regex: q, $options: 'i' } },
          { description: { $regex: q, $options: 'i' } }
        ];
      }

      // Country filter: can be country name, slug, code, or ObjectId
      if (cleanCountry && cleanCountry !== 'Any Country' && cleanCountry !== 'All Countries' && cleanCountry !== 'all') {
        const safeCountry = escapeRegex(cleanCountry);
        const countryDoc = await Country.findOne({
          $or: [
            { slug: cleanCountry.toLowerCase() },
            { code: cleanCountry.toUpperCase() },
            { name: { $regex: new RegExp(`^${safeCountry}$`, 'i') } },
            ...(mongoose.Types.ObjectId.isValid(cleanCountry) ? [{ _id: cleanCountry }] : [])
          ]
        }).select('_id').lean();

        if (countryDoc) {
          filter.country = countryDoc._id;
        } else {
          return { items: [], pagination: { page: cleanPage, limit: cleanLimit, total: 0, totalPages: 0 } };
        }
      }

      const skip = (cleanPage - 1) * cleanLimit;
      let findQ = Visa.find(filter)
        .populate('country', 'name displayName slug code flagEmoji flagUrl image isActive isDeleted')
        .sort({ displayOrder: 1, 'country.name': 1, createdAt: -1 })
        .skip(skip)
        .limit(cleanLimit);

      if (compact) {
        findQ = findQ.select('-requiredDocuments -documents -documentsRequired -faqs -__v');
      } else {
        findQ = findQ.select('-__v');
      }

      const [visas, total] = await Promise.all([
        findQ.lean(),
        Visa.countDocuments(filter)
      ]);

      // For active customer listings, filter out visas whose country is inactive or soft-deleted
      const activeFilteredVisas = status === 'ACTIVE'
        ? visas.filter((v) => v.country && (v.country.isActive !== false) && !v.country.isDeleted)
        : visas;

      return {
        items: activeFilteredVisas,
        pagination: {
          page: cleanPage,
          limit: cleanLimit,
          total: status === 'ACTIVE' ? activeFilteredVisas.length : total,
          totalPages: Math.ceil((status === 'ACTIVE' ? activeFilteredVisas.length : total) / cleanLimit) || 1
        }
      };
    };

    if (!includeDeleted && !cleanQuery && !cleanCountry && !cleanVisaType && !cleanDocCat && status === 'ACTIVE') {
      return publicCache.getOrFetch(
        'visas',
        { status, isPopular: isPopular ?? '', page: cleanPage, limit: cleanLimit, compact: Boolean(compact) },
        runQuery
      );
    }
    return runQuery();
  }

  /**
   * Find visa by ID or slug
   */
  async getVisaById(idOrSlug) {
    if (!idOrSlug) return null;
    let clean = String(idOrSlug).trim();
    try {
      clean = decodeURIComponent(clean);
    } catch {
      // ignore
    }

    let query;
    if (mongoose.Types.ObjectId.isValid(clean)) {
      query = { _id: clean, isDeleted: false };
    } else {
      const safeClean = escapeRegex(clean);
      query = {
        $or: [
          { slug: clean.toLowerCase() },
          { title: { $regex: `^${safeClean}$`, $options: 'i' } },
          { displayName: { $regex: `^${safeClean}$`, $options: 'i' } }
        ],
        isDeleted: false
      };
    }

    let visa = await Visa.findOne(query).populate('country', 'name displayName slug code flagEmoji flagUrl image isActive isDeleted');
    if (visa) return visa;

    // Fallback: If not found as visa slug, check if idOrSlug matches a country slug/name
    const safeClean = escapeRegex(clean);
    const country = await Country.findOne({
      $or: [
        { slug: clean.toLowerCase() },
        { name: { $regex: new RegExp(`^${safeClean}$`, 'i') } },
        ...(mongoose.Types.ObjectId.isValid(clean) ? [{ _id: clean }] : [])
      ]
    });

    if (country) {
      visa = await Visa.findOne({ country: country._id, isDeleted: false, isActive: true })
        .populate('country', 'name displayName slug code flagEmoji flagUrl image isActive isDeleted')
        .sort({ createdAt: -1 });
    }

    return visa;
  }

  /**
   * Get all visas for a specific country
   */
  async getVisasByCountry(countryIdOrSlug) {
    const clean = (countryIdOrSlug || '').trim();
    if (!clean) return [];

    const safeClean = escapeRegex(clean);
    let countryQuery = mongoose.Types.ObjectId.isValid(clean)
      ? { _id: clean }
      : {
          $or: [
            { slug: clean.toLowerCase() },
            { name: { $regex: new RegExp(`^${safeClean}$`, 'i') } },
            { code: clean.toUpperCase() }
          ]
        };

    const country = await Country.findOne(countryQuery);
    if (!country) return [];

    return Visa.find({ country: country._id, isDeleted: false, isActive: true })
      .populate('country', 'name displayName slug code flagEmoji flagUrl image isActive isDeleted')
      .sort({ createdAt: -1 });
  }

  /**
   * Create a new visa offering (Unified Destination & Visa management)
   */
  async createVisa(visaData, req = null) {
    // 1. Resolve or Auto-create Country (No duplicate countries!)
    let countryDoc = null;
    const cleanCode = String(visaData.countryCode || visaData.code || '').trim().toUpperCase();
    const cleanName = String(visaData.countryName || visaData.country || '').trim();
    const targetCountryRef = visaData.countryId || visaData.country;

    // Strategy A: Find by ISO Code if provided
    if (cleanCode && cleanCode.length >= 2) {
      countryDoc = await Country.findOne({ code: cleanCode });
    }

    // Strategy B: Find by countryId (slug or ObjectId)
    if (!countryDoc && targetCountryRef) {
      const safeCountryId = escapeRegex(String(targetCountryRef));
      countryDoc = await Country.findOne({
        $or: [
          ...(mongoose.Types.ObjectId.isValid(targetCountryRef) ? [{ _id: targetCountryRef }] : []),
          { slug: String(targetCountryRef).toLowerCase() },
          { name: { $regex: new RegExp(`^${safeCountryId}$`, 'i') } }
        ]
      });
    }

    // Strategy C: Find by Name
    if (!countryDoc && cleanName) {
      const safeCountryName = escapeRegex(cleanName);
      countryDoc = await Country.findOne({
        $or: [
          { name: { $regex: new RegExp(`^${safeCountryName}$`, 'i') } },
          { displayName: { $regex: new RegExp(`^${safeCountryName}$`, 'i') } }
        ]
      });
    }

    // If country exists: update details and ensure not deleted
    if (countryDoc) {
      let changed = false;
      if (visaData.countryImage && countryDoc.image !== visaData.countryImage.trim()) {
        countryDoc.image = visaData.countryImage.trim();
        changed = true;
      }
      if (visaData.countryFlag && countryDoc.flagEmoji !== visaData.countryFlag.trim()) {
        countryDoc.flagEmoji = visaData.countryFlag.trim();
        changed = true;
      }
      if (countryDoc.isDeleted) {
        countryDoc.isDeleted = false;
        countryDoc.isActive = true;
        changed = true;
      }
      if (changed) await countryDoc.save();
    } else {
      // If country doesn't exist, auto-create it! (Zero duplicate countries, zero manual slug needed)
      const finalName = cleanName || (cleanCode ? cleanCode : 'Destination');
      const cBaseSlug = generateSlug(finalName);
      let cUniqueSlug = cBaseSlug;
      let cCount = 1;
      while (await Country.findOne({ slug: cUniqueSlug })) {
        cUniqueSlug = `${cBaseSlug}-${cCount++}`;
      }
      countryDoc = await Country.create({
        name: finalName,
        displayName: finalName,
        code: cleanCode || finalName.slice(0, 3).toUpperCase(),
        slug: cUniqueSlug,
        flagEmoji: visaData.countryFlag || visaData.flagEmoji || '🌍',
        image: visaData.countryImage || '',
        isActive: true,
        isDeleted: false
      });
    }

    // 2. Parse and validate pricing using shared authoritative pricing validator
    const validatedPricing = pricingService.validateAdminPricingConfig('VISA', {
      governmentFee: visaData.governmentFee ?? 0,
      serviceFee: visaData.serviceFee ?? 0,
      currency: visaData.currency || 'INR'
    });
    const govFee = validatedPricing.governmentFee;
    const svcFee = validatedPricing.serviceFee;

    const countryName = countryDoc.name;
    const visaType = visaData.visaType || 'Tourist Visa';
    const stayPeriod = visaData.stayPeriod || visaData.validity || '30 Days';
    const title = visaData.title || `${countryName} ${visaType}`;

    const baseSlug = visaData.slug
      ? generateSlug(visaData.slug)
      : generateSlug(`${countryDoc.slug}-${stayPeriod}-${visaType}`);

    let uniqueSlug = baseSlug;
    let counter = 1;
    while (await Visa.findOne({ slug: uniqueSlug })) {
      uniqueSlug = `${baseSlug}-${counter++}`;
    }

    const rawDocs = Array.isArray(visaData.requiredDocuments) && visaData.requiredDocuments.length > 0
      ? visaData.requiredDocuments
      : Array.isArray(visaData.documents) && visaData.documents.length > 0
      ? visaData.documents
      : Array.isArray(visaData.documentsRequired) && visaData.documentsRequired.length > 0
      ? visaData.documentsRequired
      : ['Passport Front & Back Scan', 'Passport Size Photo'];
    const processedDocs = rawDocs.map(normalizeDocRequirementItem).filter(Boolean);

    const visa = await Visa.create({
      country: countryDoc._id,
      countryName: countryDoc.name,
      countryCode: countryDoc.code,
      countryFlag: countryDoc.flagEmoji,
      countryImage: countryDoc.image || '',
      category: visaData.category || 'Standard',
      isPopular: Boolean(visaData.isPopular || visaData.popularity),
      displayOrder: Number(visaData.displayOrder) || 0,
      slug: uniqueSlug,
      title,
      displayName: visaData.displayName || countryName,
      visaType,
      description: visaData.description || `Explore ${countryName} with fast online ${visaType} processing.`,
      shortDescription: visaData.shortDescription || visaData.description || '',
      stayPeriod,
      validity: visaData.validity || '90 Days',
      entryType: visaData.entryType || 'Single Entry',
      processingTime: visaData.processingTime || '3–5 Days',
      governmentFee: govFee,
      serviceFee: svcFee,
      currency: visaData.currency || 'INR',
      documentCategory: visaData.documentCategory || 'Only Passport',
      documentsSummary: visaData.documentsSummary || 'Passport, Photograph',
      travelPurpose: visaData.travelPurpose || 'Tourism',
      requiredDocuments: processedDocs.length > 0 ? processedDocs : ['Passport Front & Back Scan', 'Passport Size Photo'],
      faqs: Array.isArray(visaData.faqs) ? visaData.faqs : [],
      image: (typeof visaData.image === 'string' && visaData.image.trim() !== (countryDoc.image || '').trim())
        ? visaData.image.trim()
        : '',
      guaranteedDate: visaData.guaranteedDate || '',
      isActive: visaData.status === 'INACTIVE' ? false : visaData.isActive !== false
    });

    await auditService.log({
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.VISA,
      entityId: visa._id,
      newValues: visa.toJSON(),
      req
    });

    publicCache.invalidateNamespace('visas');
    publicCache.invalidateNamespace('countries');
    return Visa.findById(visa._id).populate('country', 'name displayName slug code flagEmoji flagUrl image isActive isDeleted');
  }

  /**
   * Update an existing visa
   */
  async updateVisa(id, updates, req = null) {
    const visa = await this.getVisaById(id);
    if (!visa) throw ApiError.notFound(`Visa '${id}' not found`);

    const previous = visa.toJSON();
    let priceChanged = false;

    if (updates.countryId || updates.country) {
      const cId = updates.countryId || updates.country;
      const countryDoc = await Country.findOne({
        $or: [
          ...(mongoose.Types.ObjectId.isValid(cId) ? [{ _id: cId }] : []),
          { slug: String(cId).toLowerCase() },
          { name: { $regex: new RegExp(`^${escapeRegex(String(cId))}$`, 'i') } }
        ]
      });
      if (countryDoc) {
        visa.country = countryDoc._id;
        visa.countryName = countryDoc.name;
        visa.countryCode = countryDoc.code;
        visa.countryFlag = countryDoc.flagEmoji;
        visa.countryImage = countryDoc.image || '';
      }
    }

    if (updates.countryImage !== undefined) {
      const cImg = String(updates.countryImage).trim();
      visa.countryImage = cImg;
      if (visa.country) {
        await Country.findByIdAndUpdate(visa.country, { $set: { image: cImg } });
      }
    }

    if (updates.countryFlag !== undefined) {
      const cFlag = String(updates.countryFlag).trim();
      visa.countryFlag = cFlag;
      if (visa.country) {
        await Country.findByIdAndUpdate(visa.country, { $set: { flagEmoji: cFlag } });
      }
    }

    if (updates.countryName !== undefined) {
      const cName = String(updates.countryName).trim();
      if (cName) {
        visa.countryName = cName;
      }
    }

    if (updates.countryCode !== undefined) {
      const cCode = String(updates.countryCode).trim().toUpperCase();
      if (cCode) {
        visa.countryCode = cCode;
      }
    }

    if (updates.isPopular !== undefined) {
      visa.isPopular = Boolean(updates.isPopular);
    } else if (updates.popularity !== undefined) {
      visa.isPopular = Boolean(updates.popularity);
    }

    if (updates.displayOrder !== undefined) {
      visa.displayOrder = Number(updates.displayOrder) || 0;
    }

    if (updates.category !== undefined) {
      visa.category = String(updates.category).trim() || 'Standard';
    }

    if (updates.slug) {
      const newSlug = generateSlug(updates.slug);
      if (newSlug && newSlug !== visa.slug) {
        const existing = await Visa.findOne({ slug: newSlug, _id: { $ne: visa._id } });
        if (existing) {
          throw ApiError.conflict(`A visa with slug '${newSlug}' already exists`);
        }
        visa.slug = newSlug;
      }
    }

    if (updates.title) visa.title = updates.title.trim();
    if (updates.displayName) visa.displayName = updates.displayName.trim();
    if (updates.visaType) visa.visaType = updates.visaType;
    if (updates.description !== undefined) visa.description = updates.description.trim();
    if (updates.shortDescription !== undefined) visa.shortDescription = updates.shortDescription.trim();
    if (updates.stayPeriod) visa.stayPeriod = updates.stayPeriod;
    if (updates.validity) visa.validity = updates.validity;
    if (updates.entryType) visa.entryType = updates.entryType;
    if (updates.processingTime) visa.processingTime = updates.processingTime;
    if (updates.image !== undefined) {
      const trimmed = typeof updates.image === 'string' ? updates.image.trim() : '';
      const countryDoc = await Country.findById(visa.country);
      const countryImg = countryDoc?.image ? countryDoc.image.trim() : '';
      visa.image = (trimmed && trimmed !== countryImg) ? trimmed : '';
    }
    if (updates.guaranteedDate !== undefined) visa.guaranteedDate = updates.guaranteedDate;
    if (updates.documentCategory) visa.documentCategory = updates.documentCategory;
    if (updates.documentsSummary) visa.documentsSummary = updates.documentsSummary;

    if (Array.isArray(updates.requiredDocuments)) {
      visa.requiredDocuments = updates.requiredDocuments.map(normalizeDocRequirementItem).filter(Boolean);
    } else if (Array.isArray(updates.documents)) {
      visa.requiredDocuments = updates.documents.map(normalizeDocRequirementItem).filter(Boolean);
    } else if (Array.isArray(updates.documentsRequired)) {
      visa.requiredDocuments = updates.documentsRequired.map(normalizeDocRequirementItem).filter(Boolean);
    }

    if (Array.isArray(updates.faqs)) {
      visa.faqs = updates.faqs;
    }

    // Pricing update logic (Authoritative pricing validator; missing values cannot coerce to 0 accidentally)
    if (updates.governmentFee !== undefined || updates.serviceFee !== undefined || updates.currency !== undefined) {
      const validatedPricing = pricingService.validateAdminPricingConfig('VISA', {
        governmentFee: updates.governmentFee !== undefined ? updates.governmentFee : visa.governmentFee,
        serviceFee: updates.serviceFee !== undefined ? updates.serviceFee : visa.serviceFee,
        currency: updates.currency !== undefined ? updates.currency : (visa.currency || 'INR')
      });
      if (visa.governmentFee !== validatedPricing.governmentFee || visa.serviceFee !== validatedPricing.serviceFee || (visa.currency || 'INR') !== validatedPricing.currency) {
        priceChanged = true;
      }
      visa.governmentFee = validatedPricing.governmentFee;
      visa.serviceFee = validatedPricing.serviceFee;
      visa.currency = validatedPricing.currency;
    }

    if (updates.status !== undefined) {
      visa.isActive = updates.status === 'ACTIVE';
    } else if (updates.isActive !== undefined) {
      visa.isActive = Boolean(updates.isActive);
    }

    await visa.save();
    publicCache.invalidateNamespace('visas');
    publicCache.invalidateNamespace('countries');

    await auditService.log({
      action: priceChanged ? AUDIT_ACTIONS.PRICE_UPDATE : AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.VISA,
      entityId: visa._id,
      previousValues: previous,
      newValues: visa.toJSON(),
      req
    });

    return Visa.findById(visa._id).populate('country', 'name displayName slug code flagEmoji flagUrl image isActive isDeleted');
  }

  /**
   * Toggle active/inactive status
   */
  async toggleVisaStatus(id, req = null) {
    const visa = await this.getVisaById(id);
    if (!visa) throw ApiError.notFound(`Visa '${id}' not found`);
    return this.updateVisa(id, { isActive: !visa.isActive }, req);
  }

  /**
   * Soft-delete visa
   */
  async deleteVisa(id, req = null) {
    const visa = await this.getVisaById(id);
    if (!visa) throw ApiError.notFound(`Visa '${id}' not found`);

    visa.isDeleted = true;
    visa.isActive = false;
    await visa.save();
    publicCache.invalidateNamespace('visas');
    publicCache.invalidateNamespace('countries');

    await auditService.log({
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.VISA,
      entityId: visa._id,
      req
    });

    return true;
  }
}

export const visaService = new VisaService();
export default visaService;
