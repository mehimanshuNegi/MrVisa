import { normalizeDocumentationField } from '../utils/documentationEngine.js';

export const PHASE7_DOCUMENTATION_TEMPLATES = Object.freeze({
  'cover-letter': {
    slug: 'cover-letter',
    title: 'Cover Letter',
    category: 'Visa & Immigration Documentation',
    processingTime: '24–48 Hours',
    deliverablesHeader: 'What NimuFly prepares for you',
    deliverables: [
      'Consulate-ready personalized visa cover letter (PDF & editable format)',
      'Structured day-wise summary, sponsor & financial tie narrative',
      '1 round of revision aligned with embassy feedback'
    ],
    sensitiveDataNotice:
      'Your passport copy and supporting financial documents are stored privately with encrypted transport and short-lived authorized access only.',
    eligibilityNotes: [
      'Tailored for Tourism, Business, Family Visit, Study, and other short/long-stay visa categories.',
      'Business invitation fields apply only when Business travel is selected.'
    ],
    disclaimers: [
      'Embassy and consulate visa officers retain sole authority over visa approvals.',
      'A well-structured cover letter supports your application file but does not guarantee visa issuance.'
    ],
    faqs: [
      {
        question: 'Can I preview and edit details before paying?',
        answer: 'Yes. Step 3 shows your full summary before OTP verification and payment.'
      },
      {
        question: 'Do tourism applicants need business invitation details?',
        answer: 'No. Business travel fields appear only when Purpose of travel is set to Business.'
      }
    ],
    sections: [
      { id: 'trip_overview', name: 'Trip & Visa Overview', description: 'Destination, travel schedule, and visa category details', order: 1 },
      { id: 'employment_profile', name: 'Employment & Profile', description: 'Current occupation or study profile for strong home-country ties', order: 2 },
      { id: 'business_travel', name: 'Business Travel Details', description: 'Shown only for Business travel applicants', order: 3 },
      { id: 'background_notes', name: 'Travel History & Additional Info', description: 'Previous visa background and special cover letter notes', order: 4 }
    ],
    requirements: [
      {
        fieldId: 'destination_country',
        title: 'Destination country',
        section: 'Trip & Visa Overview',
        inputType: 'searchable-select',
        optionsSource: 'countries',
        placeholder: 'Search destination country...',
        helpText: 'Primary embassy/country you are applying to',
        required: true,
        displayOrder: 1
      },
      {
        fieldId: 'destination_cities',
        title: 'Destination cities',
        section: 'Trip & Visa Overview',
        inputType: 'text',
        placeholder: 'e.g. Paris, Lyon, Nice',
        helpText: 'Main cities you plan to visit',
        required: true,
        displayOrder: 2
      },
      {
        fieldId: 'visa_type',
        title: 'Visa application form / visa type',
        section: 'Trip & Visa Overview',
        inputType: 'text-or-file',
        options: ['Tourist Visa', 'Business Visa', 'Visitor / Family Visit Visa', 'Student Visa', 'Transit / Other Visa'],
        placeholder: 'Select or enter visa type (or upload filled form in Step 2)',
        helpText: 'Enter your visa type or attach your visa application form in Supporting Documents',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        required: true,
        displayOrder: 3
      },
      {
        fieldId: 'departure_date',
        title: 'Departure date',
        section: 'Trip & Visa Overview',
        inputType: 'date',
        minDate: 'today',
        required: true,
        displayOrder: 4
      },
      {
        fieldId: 'is_round_trip',
        title: 'Do you have a planned return date?',
        section: 'Trip & Visa Overview',
        inputType: 'yes-no',
        defaultValue: 'Yes',
        required: true,
        displayOrder: 5
      },
      {
        fieldId: 'return_date',
        title: 'Return date',
        section: 'Trip & Visa Overview',
        inputType: 'date',
        required: false,
        visibilityRules: {
          logic: 'AND',
          rules: [{ fieldId: 'is_round_trip', operator: 'equals', value: 'Yes' }]
        },
        requiredRules: {
          logic: 'AND',
          rules: [{ fieldId: 'is_round_trip', operator: 'equals', value: 'Yes' }]
        },
        displayOrder: 6
      },
      {
        fieldId: 'purpose_of_travel',
        title: 'Purpose of travel',
        section: 'Trip & Visa Overview',
        inputType: 'select',
        options: ['Tourism', 'Business', 'Family Visit', 'Study', 'Other'],
        required: true,
        displayOrder: 7
      },
      {
        fieldId: 'employment_status',
        title: 'Employment status',
        section: 'Employment & Profile',
        inputType: 'select',
        options: ['Employed', 'Self-Employed', 'Student', 'Retired', 'Unemployed', 'Other'],
        required: true,
        displayOrder: 8
      },
      {
        fieldId: 'employment_details_employed',
        title: 'Employer & Role Details',
        section: 'Employment & Profile',
        inputType: 'group',
        required: false,
        visibilityRules: {
          logic: 'AND',
          rules: [{ fieldId: 'employment_status', operator: 'equals', value: 'Employed' }]
        },
        requiredRules: {
          logic: 'AND',
          rules: [{ fieldId: 'employment_status', operator: 'equals', value: 'Employed' }]
        },
        subFields: [
          { fieldId: 'employer_name', title: 'Employer / Company Name', inputType: 'text', placeholder: 'e.g. Acme India Pvt. Ltd.', required: true },
          { fieldId: 'designation', title: 'Job Title / Designation', inputType: 'text', placeholder: 'e.g. Senior Engineer', required: true },
          { fieldId: 'work_location', title: 'Work City & Tenure', inputType: 'text', placeholder: 'e.g. Bengaluru (4 years)', required: true }
        ],
        displayOrder: 9
      },
      {
        fieldId: 'employment_details_self_employed',
        title: 'Business / Practice Details',
        section: 'Employment & Profile',
        inputType: 'group',
        required: false,
        visibilityRules: {
          logic: 'AND',
          rules: [{ fieldId: 'employment_status', operator: 'equals', value: 'Self-Employed' }]
        },
        requiredRules: {
          logic: 'AND',
          rules: [{ fieldId: 'employment_status', operator: 'equals', value: 'Self-Employed' }]
        },
        subFields: [
          { fieldId: 'business_name', title: 'Business / Firm Name', inputType: 'text', placeholder: 'Registered trade or firm name', required: true },
          { fieldId: 'business_nature', title: 'Nature of Business / Profession', inputType: 'text', placeholder: 'e.g. Software Consulting / Retail', required: true },
          { fieldId: 'business_tenure', title: 'City & Years in Operation', inputType: 'text', placeholder: 'e.g. Mumbai (6 years)', required: true }
        ],
        displayOrder: 10
      },
      {
        fieldId: 'employment_details_student',
        title: 'Academic / Institution Details',
        section: 'Employment & Profile',
        inputType: 'group',
        required: false,
        visibilityRules: {
          logic: 'AND',
          rules: [{ fieldId: 'employment_status', operator: 'equals', value: 'Student' }]
        },
        requiredRules: {
          logic: 'AND',
          rules: [{ fieldId: 'employment_status', operator: 'equals', value: 'Student' }]
        },
        subFields: [
          { fieldId: 'institution_name', title: 'School / University Name', inputType: 'text', placeholder: 'Full name of institution', required: true },
          { fieldId: 'course_name', title: 'Course / Program', inputType: 'text', placeholder: 'e.g. B.Tech Computer Science', required: true }
        ],
        displayOrder: 11
      },
      {
        fieldId: 'employment_details_other',
        title: 'Occupation / Funding Background',
        section: 'Employment & Profile',
        inputType: 'textarea',
        placeholder: 'Briefly explain retirement/pension status, sponsor support, or occupation details',
        required: false,
        visibilityRules: {
          logic: 'AND',
          rules: [{ fieldId: 'employment_status', operator: 'in', value: ['Retired', 'Unemployed', 'Other'] }]
        },
        requiredRules: {
          logic: 'AND',
          rules: [{ fieldId: 'employment_status', operator: 'in', value: ['Retired', 'Unemployed', 'Other'] }]
        },
        displayOrder: 12
      },
      {
        fieldId: 'inviting_company_details',
        title: 'Inviting company details',
        section: 'Business Travel Details',
        inputType: 'group',
        required: false,
        visibilityRules: {
          logic: 'AND',
          rules: [{ fieldId: 'purpose_of_travel', operator: 'equals', value: 'Business' }]
        },
        subFields: [
          { fieldId: 'company_name', title: 'Inviting Company Name', inputType: 'text', placeholder: 'Legal name of host organization', required: true },
          { fieldId: 'company_address', title: 'Company City & Address', inputType: 'text', placeholder: 'Host office city/address', required: false },
          { fieldId: 'host_contact', title: 'Host Contact Person & Role', inputType: 'text', placeholder: 'Name & title of host signatory', required: false }
        ],
        displayOrder: 13
      },
      {
        fieldId: 'meeting_event_details',
        title: 'Meeting / event details',
        section: 'Business Travel Details',
        inputType: 'textarea',
        placeholder: 'Describe meeting agenda, conference dates, or event location',
        required: false,
        visibilityRules: {
          logic: 'AND',
          rules: [{ fieldId: 'purpose_of_travel', operator: 'equals', value: 'Business' }]
        },
        displayOrder: 14
      },
      {
        fieldId: 'invitation_letter',
        title: 'Invitation letter',
        section: 'Business Travel Details',
        inputType: 'file',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        helpText: 'Official invitation letter from the host company, if available',
        required: false,
        visibilityRules: {
          logic: 'AND',
          rules: [{ fieldId: 'purpose_of_travel', operator: 'equals', value: 'Business' }]
        },
        displayOrder: 15
      },
      {
        fieldId: 'previous_visa_history',
        title: 'Have you had previous international travel or visas?',
        section: 'Travel History & Additional Info',
        inputType: 'yes-no',
        defaultValue: 'No',
        required: false,
        displayOrder: 16
      },
      {
        fieldId: 'previous_visa_details',
        title: 'Previous travel / visa history details',
        section: 'Travel History & Additional Info',
        inputType: 'textarea',
        placeholder: 'List countries visited, approximate years, or any prior visa refusal context',
        required: false,
        visibilityRules: {
          logic: 'AND',
          rules: [{ fieldId: 'previous_visa_history', operator: 'equals', value: 'Yes' }]
        },
        requiredRules: {
          logic: 'AND',
          rules: [{ fieldId: 'previous_visa_history', operator: 'equals', value: 'Yes' }]
        },
        displayOrder: 17
      },
      {
        fieldId: 'bank_financial_details',
        title: 'Bank / financial details (if relevant)',
        section: 'Travel History & Additional Info',
        inputType: 'text-or-file',
        placeholder: 'Optional: enter funding source / approximate savings or upload statement in Step 2',
        helpText: 'Helpful when demonstrating sufficient travel funds in your cover letter',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        isSensitive: true,
        required: false,
        displayOrder: 18
      },
      {
        fieldId: 'specific_information',
        title: 'Specific information to include',
        section: 'Travel History & Additional Info',
        inputType: 'textarea',
        placeholder: 'Any sponsorship note, family relationship, or special point to highlight (optional)',
        required: false,
        displayOrder: 19
      },
      {
        fieldId: 'passport_copy',
        title: 'Passport copy',
        section: 'Supporting Documents',
        inputType: 'file',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        helpText: 'Clear scan or photo of passport front/bio page',
        isSensitive: true,
        required: true,
        displayOrder: 20
      },
      {
        fieldId: 'hotel_booking',
        title: 'Hotel booking',
        section: 'Supporting Documents',
        inputType: 'file',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        helpText: 'Optional — upload if already booked so we can reference exact hotel details',
        required: false,
        displayOrder: 21
      },
      {
        fieldId: 'flight_reservation',
        title: 'Flight reservation',
        section: 'Supporting Documents',
        inputType: 'file',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        helpText: 'Optional — upload if available so flight dates match your cover letter',
        required: false,
        displayOrder: 22
      }
    ]
  },

  'travel-itinerary': {
    slug: 'travel-itinerary',
    title: 'Travel Itinerary',
    category: 'Visa & Immigration Documentation',
    processingTime: '24–48 Hours',
    deliverablesHeader: 'What NimuFly prepares for you',
    deliverables: [
      'Complete day-by-day travel itinerary PDF (cities, sightseeing activities, accommodation & inter-city movement)',
      'Consulate-aligned route pacing matching your trip duration and visa category',
      '1 round of custom date or city adjustment'
    ],
    sensitiveDataNotice:
      'Your passport copy and optional travel attachments are stored privately in encrypted cloud storage solely for itinerary preparation.',
    eligibilityNotes: [
      'Ideal for Schengen, UK, Japan, US, Australia, and other tourist/business visa submissions.'
    ],
    disclaimers: [
      'NimuFly prepares an organized day-by-day travel itinerary only. We do not automatically fabricate confirmed hotel reservations, paid flight tickets, or official appointment confirmations.'
    ],
    faqs: [
      {
        question: 'Does this include confirmed flight tickets or paid hotel vouchers?',
        answer: 'No. This service prepares a realistic day-by-day itinerary plan. Optional dummy flight bookings are handled separately if requested.'
      }
    ],
    sections: [
      { id: 'trip_basics', name: 'Trip Essentials', description: 'Destination, dates, cities, and traveller count', order: 1 },
      { id: 'preferences', name: 'Preferences & Bookings (If Available)', description: 'Optional hotel/flight notes, sightseeing interests, or scheduled events', order: 2 }
    ],
    requirements: [
      {
        fieldId: 'destination_country',
        title: 'Destination country',
        section: 'Trip Essentials',
        inputType: 'searchable-select',
        optionsSource: 'countries',
        placeholder: 'Search destination country...',
        required: true,
        displayOrder: 1
      },
      {
        fieldId: 'departure_date',
        title: 'Departure date',
        section: 'Trip Essentials',
        inputType: 'date',
        minDate: 'today',
        required: true,
        displayOrder: 2
      },
      {
        fieldId: 'is_round_trip',
        title: 'Do you have a return date?',
        section: 'Trip Essentials',
        inputType: 'yes-no',
        defaultValue: 'Yes',
        required: true,
        displayOrder: 3
      },
      {
        fieldId: 'return_date',
        title: 'Return date',
        section: 'Trip Essentials',
        inputType: 'date',
        required: false,
        visibilityRules: {
          logic: 'AND',
          rules: [{ fieldId: 'is_round_trip', operator: 'equals', value: 'Yes' }]
        },
        requiredRules: {
          logic: 'AND',
          rules: [{ fieldId: 'is_round_trip', operator: 'equals', value: 'Yes' }]
        },
        displayOrder: 4
      },
      {
        fieldId: 'cities_to_visit',
        title: 'Cities to be visited',
        section: 'Trip Essentials',
        inputType: 'repeatable-text',
        placeholder: 'Enter city name (e.g. Zurich)',
        repeatableConfig: { itemLabel: 'City', minItems: 1, maxItems: 15, addButtonLabel: 'Add another city' },
        required: true,
        displayOrder: 5
      },
      {
        fieldId: 'purpose_of_travel',
        title: 'Purpose of travel',
        section: 'Trip Essentials',
        inputType: 'select',
        options: ['Tourism & Leisure', 'Honeymoon', 'Business & Sightseeing', 'Family Vacation', 'Cultural / Heritage Tour', 'Other'],
        required: true,
        displayOrder: 6
      },
      {
        fieldId: 'number_of_travellers',
        title: 'Number of travellers',
        section: 'Trip Essentials',
        inputType: 'number',
        minValue: 1,
        maxValue: 25,
        placeholder: 'e.g. 2',
        required: true,
        displayOrder: 7
      },
      {
        fieldId: 'preferred_hotels',
        title: 'Preferred / booked hotels (if available)',
        section: 'Preferences & Bookings (If Available)',
        inputType: 'text-or-file',
        placeholder: 'Enter preferred areas/hotel names OR attach booking confirmation in Step 2',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        required: false,
        displayOrder: 8
      },
      {
        fieldId: 'flight_details',
        title: 'Flight details (if available)',
        section: 'Preferences & Bookings (If Available)',
        inputType: 'text-or-file',
        placeholder: 'Enter arrival/departure flight timings OR attach reservation in Step 2',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        required: false,
        displayOrder: 9
      },
      {
        fieldId: 'preferred_places_activities',
        title: 'Preferred places and activities',
        section: 'Preferences & Bookings (If Available)',
        inputType: 'textarea',
        placeholder: 'Optional landmarks, museums, scenic routes, or pace preferences',
        required: false,
        displayOrder: 10
      },
      {
        fieldId: 'fixed_appointments',
        title: 'Fixed appointments / events (if applicable)',
        section: 'Preferences & Bookings (If Available)',
        inputType: 'textarea',
        placeholder: 'Any scheduled conferences, concerts, train legs, or specific date commitments',
        required: false,
        displayOrder: 11
      },
      {
        fieldId: 'passport_copy',
        title: 'Passport copy',
        section: 'Supporting Documents',
        inputType: 'file',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        isSensitive: true,
        helpText: 'Front bio-data page of primary traveller passport',
        required: true,
        displayOrder: 12
      }
    ]
  },

  gst: {
    slug: 'gst',
    title: 'GST Registration',
    category: 'Business & Tax Compliance',
    isComingSoon: true,
    isActive: false,
    processingTime: 'Coming Soon',
    deliverablesHeader: 'Service Status',
    deliverables: [],
    disclaimers: [
      'GST Registration requirements and pricing are pending finalization. Online ordering is currently disabled.'
    ],
    sections: [],
    requirements: []
  },

  itr: {
    slug: 'itr',
    title: 'Income Tax Return + Computation',
    category: 'Tax & Financial Compliance',
    processingTime: '24–48 Hours',
    deliverablesHeader: 'What NimuFly prepares for you',
    deliverables: [
      'Computation of Total Income & Tax Liability summary',
      'Assisted ITR preparation & official acknowledgment copy',
      'Consulate-friendly financial filing documentation'
    ],
    sensitiveDataNotice:
      'Security Commitment: Your PAN, Aadhaar, and mobile details are collected strictly for ITR preparation under encrypted private storage. NimuFly NEVER asks for your Income Tax portal password, Aadhaar OTP, or net-banking passwords.',
    eligibilityNotes: [
      'Detailed income-specific statutory checklists remain configurable per client case and will be coordinated cleanly by our team if additional records are needed.'
    ],
    disclaimers: [
      'Final tax liability depends on verified income records and applicable Income Tax Act rules.',
      'Income-specific supplemental document requests remain pending final detailed checklist configuration and are marked optional here.'
    ],
    sections: [
      { id: 'taxpayer_profile', name: 'Taxpayer Contact & Income Profile', description: 'Basic mobile and income category selection', order: 1 },
      { id: 'income_specific_optional', name: 'Income-Specific Information (Optional / Configurable)', description: 'Relevant optional fields shown based on selected income category', order: 2 }
    ],
    requirements: [
      {
        fieldId: 'mobile_number',
        title: 'Mobile number',
        section: 'Taxpayer Contact & Income Profile',
        inputType: 'phone',
        placeholder: '10-digit PAN/Aadhaar-linked mobile number',
        isSensitive: false,
        required: true,
        displayOrder: 1
      },
      {
        fieldId: 'income_type',
        title: 'Income type',
        section: 'Taxpayer Contact & Income Profile',
        inputType: 'multi-select',
        options: [
          'Salaried',
          'Business',
          'Professional / Freelancer',
          'Rental Income',
          'Capital Gains',
          'Other Income'
        ],
        helpText: 'Select one or multiple income sources applicable to you',
        required: true,
        displayOrder: 2
      },
      {
        fieldId: 'salaried_income_details',
        title: 'Salaried income information (optional — pending detailed checklist)',
        section: 'Income-Specific Information (Optional / Configurable)',
        inputType: 'text-or-file',
        placeholder: 'Optional: employer name or attach Form 16 / salary summary in Step 2',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        required: false,
        visibilityRules: {
          logic: 'AND',
          rules: [{ fieldId: 'income_type', operator: 'includes', value: 'Salaried' }]
        },
        displayOrder: 3
      },
      {
        fieldId: 'business_professional_details',
        title: 'Business / professional income notes (optional — pending detailed checklist)',
        section: 'Income-Specific Information (Optional / Configurable)',
        inputType: 'text-or-file',
        placeholder: 'Optional: firm name / nature of work or attach statement in Step 2',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        required: false,
        visibilityRules: {
          logic: 'AND',
          rules: [{ fieldId: 'income_type', operator: 'includes', value: ['Business', 'Professional / Freelancer'] }]
        },
        displayOrder: 4
      },
      {
        fieldId: 'other_income_details',
        title: 'Rental / capital gains / other income notes (optional — pending detailed checklist)',
        section: 'Income-Specific Information (Optional / Configurable)',
        inputType: 'text-or-file',
        placeholder: 'Optional: describe source or attach supporting statement in Step 2',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        required: false,
        visibilityRules: {
          logic: 'AND',
          rules: [{ fieldId: 'income_type', operator: 'includes', value: ['Rental Income', 'Capital Gains', 'Other Income'] }]
        },
        displayOrder: 5
      },
      {
        fieldId: 'pan_card',
        title: 'PAN card',
        section: 'Supporting Documents',
        inputType: 'file',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        isSensitive: true,
        required: true,
        displayOrder: 6
      },
      {
        fieldId: 'aadhaar_card',
        title: 'Aadhaar card',
        section: 'Supporting Documents',
        inputType: 'file',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        isSensitive: true,
        helpText: 'Secure KYC upload — private encrypted storage only',
        required: true,
        displayOrder: 7
      }
    ]
  },

  'import-export': {
    slug: 'import-export',
    title: 'Import Export Code (IEC)',
    category: 'Business & Trade Licensing',
    processingTime: '2–4 Business Days',
    deliverablesHeader: 'What NimuFly prepares for you',
    deliverables: [
      'Complete DGFT Import Export Code (IEC) application preparation',
      'Official DGFT IEC Certificate upon approval'
    ],
    sensitiveDataNotice:
      'Bank account numbers and identity documents are encrypted at rest and masked on review summaries. NimuFly never collects DSC private keys, DSC passwords, bank passwords, or OTPs.',
    eligibilityNotes: [
      'Corporate incorporation documents apply only to Company and LLP applicants.'
    ],
    disclaimers: [
      'DGFT issuance timelines depend on government portal verification.'
    ],
    sections: [
      { id: 'applicant_entity', name: 'Entity & Contact Details', description: 'Business legal structure and primary contact', order: 1 },
      { id: 'business_banking', name: 'Business & Bank Account Information', description: 'Business specifics and current/savings bank account for DGFT registration', order: 2 }
    ],
    requirements: [
      {
        fieldId: 'entity_type',
        title: 'Business / Entity Type',
        section: 'Entity & Contact Details',
        inputType: 'select',
        options: ['Proprietorship', 'Partnership', 'LLP', 'Company'],
        required: true,
        displayOrder: 1
      },
      {
        fieldId: 'mobile_number',
        title: 'Mobile number',
        section: 'Entity & Contact Details',
        inputType: 'phone',
        placeholder: '10-digit primary mobile number',
        required: true,
        displayOrder: 2
      },
      {
        fieldId: 'email_id',
        title: 'Email ID',
        section: 'Entity & Contact Details',
        inputType: 'email',
        placeholder: 'Official email address for DGFT correspondence',
        required: true,
        displayOrder: 3
      },
      {
        fieldId: 'business_details',
        title: 'Business details',
        section: 'Business & Bank Account Information',
        inputType: 'group',
        required: true,
        subFields: [
          { fieldId: 'legal_name', title: 'Business / Legal Name', inputType: 'text', placeholder: 'As per PAN / Incorporation record', required: true },
          { fieldId: 'business_address', title: 'Principal Business Address', inputType: 'text', placeholder: 'Building, street, city, state, PIN', required: true },
          { fieldId: 'trade_nature', title: 'Nature of Export / Import Business', inputType: 'text', placeholder: 'e.g. Merchant Exporter — Textiles / IT Services', required: true }
        ],
        displayOrder: 4
      },
      {
        fieldId: 'bank_account_details',
        title: 'Bank account details',
        section: 'Business & Bank Account Information',
        inputType: 'group',
        isSensitive: true,
        helpText: 'Stored encrypted & masked in summaries. Never enter banking passwords or PINs.',
        required: true,
        subFields: [
          { fieldId: 'account_holder_name', title: 'Account Holder / Firm Name', inputType: 'text', placeholder: 'Exact bank account title', required: true },
          { fieldId: 'account_number', title: 'Bank Account Number', inputType: 'text', placeholder: 'Current or business account number', required: true, isSensitive: true },
          { fieldId: 'ifsc_code', title: 'IFSC Code', inputType: 'text', placeholder: '11-character bank IFSC (e.g. HDFC0001234)', required: true, isSensitive: true },
          { fieldId: 'bank_name', title: 'Bank & Branch Name', inputType: 'text', placeholder: 'e.g. HDFC Bank, Connaught Place', required: true }
        ],
        displayOrder: 5
      },
      {
        fieldId: 'dsc_available',
        title: 'Is Digital Signature Certificate (DSC) available (where applicable)?',
        section: 'Business & Bank Account Information',
        inputType: 'yes-no',
        helpText: 'Only select availability — never share DSC PIN or private key',
        required: false,
        displayOrder: 6
      },
      {
        fieldId: 'pan_card',
        title: 'PAN card',
        section: 'Supporting Documents',
        inputType: 'file',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        isSensitive: true,
        required: true,
        displayOrder: 7
      },
      {
        fieldId: 'aadhaar_identity_proof',
        title: 'Aadhaar / identity proof',
        section: 'Supporting Documents',
        inputType: 'file',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        isSensitive: true,
        required: true,
        displayOrder: 8
      },
      {
        fieldId: 'business_address_proof',
        title: 'Business address proof',
        section: 'Supporting Documents',
        inputType: 'file',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        helpText: 'Electricity bill, rent agreement, or property ownership proof',
        required: true,
        displayOrder: 9
      },
      {
        fieldId: 'cancelled_cheque_bank_proof',
        title: 'Cancelled cheque / bank proof',
        section: 'Supporting Documents',
        inputType: 'file',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        isSensitive: true,
        helpText: 'As applicable — cheque showing pre-printed account holder name',
        required: false,
        displayOrder: 10
      },
      {
        fieldId: 'incorporation_documents',
        title: 'Company / LLP incorporation documents',
        section: 'Supporting Documents',
        inputType: 'file',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        helpText: 'Required for Company or LLP applicants (Certificate of Incorporation / MOA / LLP Agreement)',
        required: false,
        visibilityRules: {
          logic: 'AND',
          rules: [{ fieldId: 'entity_type', operator: 'in', value: ['Company', 'LLP'] }]
        },
        requiredRules: {
          logic: 'AND',
          rules: [{ fieldId: 'entity_type', operator: 'in', value: ['Company', 'LLP'] }]
        },
        displayOrder: 11
      }
    ]
  },

  msme: {
    slug: 'msme',
    title: 'Udyam Registration (MSME)',
    category: 'Business & Tax Compliance',
    processingTime: '24–48 Hours',
    deliverablesHeader: 'What NimuFly prepares for you',
    deliverables: [
      'Official Udyam Registration Certificate with URN',
      'NIC business activity classification'
    ],
    sensitiveDataNotice:
      'Aadhaar, PAN, and bank details are encrypted at rest and masked in summary screens. Initial configuration covers Proprietorship applicants; additional entity types can be configured by admin.',
    eligibilityNotes: [
      'Configured initially for Proprietorship enterprises with Aadhaar-linked mobile number.'
    ],
    disclaimers: [
      'Zero government fee applies to standard MSME Udyam registration; NimuFly charges an assisted preparation service fee only.'
    ],
    sections: [
      { id: 'proprietor_contact', name: 'Enterprise & Contact Details', description: 'Aadhaar-linked mobile and proprietorship details', order: 1 },
      { id: 'bank_scale', name: 'Banking & Operations Scale', description: 'Bank account details, workforce, and optional investment/turnover figures', order: 2 }
    ],
    requirements: [
      {
        fieldId: 'mobile_number',
        title: 'Mobile number',
        section: 'Enterprise & Contact Details',
        inputType: 'phone',
        placeholder: '10-digit Aadhaar-linked mobile number',
        required: true,
        displayOrder: 1
      },
      {
        fieldId: 'business_name',
        title: 'Business name',
        section: 'Enterprise & Contact Details',
        inputType: 'text',
        placeholder: 'Registered enterprise / shop / trade name',
        required: true,
        displayOrder: 2
      },
      {
        fieldId: 'business_address',
        title: 'Business address',
        section: 'Enterprise & Contact Details',
        inputType: 'group',
        required: true,
        subFields: [
          { fieldId: 'address_line', title: 'Premises / Street Address', inputType: 'text', placeholder: 'Door/Shop no., building, street', required: true },
          { fieldId: 'city', title: 'City / Town', inputType: 'text', placeholder: 'City', required: true },
          { fieldId: 'state', title: 'State', inputType: 'text', placeholder: 'State', required: true },
          { fieldId: 'pincode', title: 'PIN Code', inputType: 'text', placeholder: '6-digit PIN code', required: true }
        ],
        displayOrder: 3
      },
      {
        fieldId: 'business_activity',
        title: 'Business activity / nature',
        section: 'Enterprise & Contact Details',
        inputType: 'select',
        options: ['Manufacturing', 'Services', 'Trading', 'Mixed / Other'],
        required: true,
        displayOrder: 4
      },
      {
        fieldId: 'bank_account_details',
        title: 'Bank account details',
        section: 'Banking & Operations Scale',
        inputType: 'group',
        isSensitive: true,
        helpText: 'Stored encrypted & masked in summaries. Never enter banking passwords or PINs.',
        required: true,
        subFields: [
          { fieldId: 'account_holder_name', title: 'Account Holder Name', inputType: 'text', placeholder: 'Proprietor / business account title', required: true },
          { fieldId: 'account_number', title: 'Bank Account Number', inputType: 'text', placeholder: 'Account number', required: true, isSensitive: true },
          { fieldId: 'ifsc_code', title: 'IFSC Code', inputType: 'text', placeholder: '11-character IFSC', required: true, isSensitive: true },
          { fieldId: 'bank_name', title: 'Bank Name', inputType: 'text', placeholder: 'Bank name', required: true }
        ],
        displayOrder: 5
      },
      {
        fieldId: 'number_of_employees',
        title: 'Number of employees',
        section: 'Banking & Operations Scale',
        inputType: 'number',
        minValue: 0,
        maxValue: 100000,
        placeholder: 'e.g. 3',
        required: true,
        displayOrder: 6
      },
      {
        fieldId: 'investment_information',
        title: 'Investment information (INR, where required)',
        section: 'Banking & Operations Scale',
        inputType: 'number',
        minValue: 0,
        placeholder: 'Approximate investment in plant/machinery/equipment (optional)',
        required: false,
        displayOrder: 7
      },
      {
        fieldId: 'turnover_information',
        title: 'Turnover information (INR, where required)',
        section: 'Banking & Operations Scale',
        inputType: 'number',
        minValue: 0,
        placeholder: 'Approximate annual turnover in INR (optional)',
        required: false,
        displayOrder: 8
      },
      {
        fieldId: 'aadhaar_card',
        title: 'Aadhaar',
        section: 'Supporting Documents',
        inputType: 'file',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        isSensitive: true,
        helpText: 'Secure KYC upload — private encrypted storage only',
        required: true,
        displayOrder: 9
      },
      {
        fieldId: 'pan_card',
        title: 'PAN',
        section: 'Supporting Documents',
        inputType: 'file',
        acceptedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
        maxSizeMb: 25,
        isSensitive: true,
        required: true,
        displayOrder: 10
      }
    ]
  }
});

/**
 * Determines whether an unmigrated v1 service record matches the original legacy seed shape
 * rather than a customized Phase 7 configuration (`configVersion >= 2`) or minimal test fixture.
 */
function shouldApplyPhase7LegacyOverlay(plain, slug) {
  if (!plain || !slug || !PHASE7_DOCUMENTATION_TEMPLATES[slug]) return false;
  if (slug === 'gst') return true;
  const dbVersion = Number(plain.configVersion || 1);
  if (dbVersion >= 2) return false;
  const rawReqs = Array.isArray(plain.requirements) ? plain.requirements : [];
  if (rawReqs.length === 0) return true;
  const hasPhase7OrTestIds = rawReqs.some(
    (r) =>
      r &&
      (Boolean(r.fieldId) ||
        (typeof r.id === 'string' && r.id.startsWith('req_')) ||
        (Array.isArray(r.visibilityRules?.rules) && r.visibilityRules.rules.length > 0))
  );
  if (hasPhase7OrTestIds) return false;
  // Original Atlas seeded records have >= 10 legacy requirements without fieldId/visibilityRules
  return rawReqs.length >= 10;
}

/**
 * Enriches an existing database service record with Phase 7 metadata and dynamic field
 * configurations when `configVersion < 2` (unmigrated legacy Atlas records), while strictly
 * preserving database `_id`, `slug`, `title`, live fees, `processingTime`, and `isActive` flags.
 * When `configVersion >= 2` (published via Admin Builder or migrated), uses DB config directly.
 */
export function hydrateServiceWithPhase7Template(serviceDoc) {
  if (!serviceDoc || typeof serviceDoc !== 'object') return serviceDoc;
  const plain = typeof serviceDoc.toJSON === 'function' ? serviceDoc.toJSON() : { ...serviceDoc };
  const slug = String(plain.slug || '').toLowerCase().trim();
  const template = PHASE7_DOCUMENTATION_TEMPLATES[slug];
  const dbVersion = Number(plain.configVersion || 1);

  if (!template) {
    return {
      ...plain,
      configVersion: dbVersion,
      sections: Array.isArray(plain.sections) ? plain.sections : [],
      requirements: Array.isArray(plain.requirements)
        ? plain.requirements.map((r, i) => normalizeDocumentationField(r, i))
        : []
    };
  }

  if (!shouldApplyPhase7LegacyOverlay(plain, slug)) {
    return {
      ...plain,
      configVersion: dbVersion,
      isComingSoon: Boolean(plain.isComingSoon ?? template.isComingSoon),
      sensitiveDataNotice: plain.sensitiveDataNotice || template.sensitiveDataNotice || '',
      eligibilityNotes:
        Array.isArray(plain.eligibilityNotes) && plain.eligibilityNotes.length > 0
          ? plain.eligibilityNotes
          : template.eligibilityNotes || [],
      disclaimers:
        Array.isArray(plain.disclaimers) && plain.disclaimers.length > 0
          ? plain.disclaimers
          : template.disclaimers || [],
      faqs:
        Array.isArray(plain.faqs) && plain.faqs.length > 0
          ? plain.faqs
          : template.faqs || [],
      sections:
        Array.isArray(plain.sections) && plain.sections.length > 0
          ? plain.sections
          : template.sections || [],
      requirements: Array.isArray(plain.requirements)
        ? plain.requirements.map((r, i) => normalizeDocumentationField(r, i))
        : []
    };
  }

  // Legacy unmigrated Atlas doc (configVersion === 1): overlay rich Phase 7 declarative fields cleanly
  // while keeping live DB _id, slug, prices, displayOrder, and isActive untouched.
  const templateReqs = (template.requirements || []).map((r, i) => normalizeDocumentationField(r, i));
  return {
    ...plain,
    configVersion: 1,
    templateSynced: true,
    isComingSoon: Boolean(template.isComingSoon),
    isActive: slug === 'gst' ? false : plain.isActive,
    sensitiveDataNotice: plain.sensitiveDataNotice || template.sensitiveDataNotice || '',
    eligibilityNotes:
      Array.isArray(plain.eligibilityNotes) && plain.eligibilityNotes.length > 0
        ? plain.eligibilityNotes
        : template.eligibilityNotes || [],
    disclaimers:
      Array.isArray(plain.disclaimers) && plain.disclaimers.length > 0
        ? plain.disclaimers
        : template.disclaimers || [],
    faqs:
      Array.isArray(plain.faqs) && plain.faqs.length > 0
        ? plain.faqs
        : template.faqs || [],
    deliverablesHeader: plain.deliverablesHeader || template.deliverablesHeader || 'What NimuFly prepares for you',
    deliverables:
      Array.isArray(plain.deliverables) && plain.deliverables.length > 0
        ? plain.deliverables
        : template.deliverables || [],
    sections:
      Array.isArray(plain.sections) && plain.sections.length > 0
        ? plain.sections
        : template.sections || [],
    requirements: templateReqs
  };
}
