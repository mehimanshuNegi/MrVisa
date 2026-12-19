export const DEFAULT_BUSINESS_INFO = Object.freeze({
  legalName: 'NimuFly Enterprises',
  proprietorName: '',
  email: 'support@nimufly.com',
  phone: '',
  whatsapp: '',
  address: '',
  supportHours: 'Mon – Sat, 9:00 AM – 7:00 PM IST',
  grievanceContactName: '',
  grievanceEmail: 'support@nimufly.com',
  grievancePhone: '',
  grievanceAddress: ''
});

export const DEFAULT_LEGAL_POLICIES = Object.freeze({
  privacyPolicy: {
    key: 'privacyPolicy',
    title: 'Privacy Policy',
    version: '1.0-draft',
    status: 'DRAFT',
    isApproved: false,
    effectiveDate: 'Pending final owner & legal review',
    notice:
      'Prepared for review under applicable Indian data protection principles (including the Digital Personal Data Protection framework). Final legal review and retention schedule confirmation remain pending.',
    sections: [
      {
        heading: '1. Categories of Personal Information Collected',
        body: 'NimuFly Enterprises collects information necessary to prepare and submit visa applications, travel itineraries, documentation filings, and travel support requests. Depending on the service selected, this may include applicant name, contact email and mobile number, date of birth, passport details, travel dates, employment or business details, and applicable tax or enterprise identifiers such as PAN or Aadhaar.'
      },
      {
        heading: '2. Uploaded Documents & Sensitive Information',
        body: 'Customers may upload passport scans, passport photographs, bank statements, PAN cards, Aadhaar proofs, incorporation documents, or business address proofs directly required for the chosen service. NimuFly never asks for Income Tax portal passwords, Aadhaar OTPs, DSC private keys/passwords, or net-banking credentials.'
      },
      {
        heading: '3. Purposes of Collection and Processing',
        body: 'Information is used strictly to evaluate application completeness, extract passport bio-data for customer convenience where enabled, prepare requested cover letters or travel/tax/business filings, communicate status or document correction updates, verify identity via mobile OTP, and process authorized service payments.'
      },
      {
        heading: '4. Sharing with Authorities & Service Providers',
        body: 'Customer records are shared only with authorized NimuFly staff handling your request, relevant visa/government/consular portals required to fulfil the service you ordered, and essential infrastructure providers such as payment gateway processors (Razorpay) and private cloud document storage (Cloudflare R2).'
      },
      {
        heading: '5. Payments & Account Authentication',
        body: 'Payments are processed via Razorpay. NimuFly does not store card numbers, CVV, or UPI PINs on its servers. Customer login and checkout verification use mobile OTP and server-issued HttpOnly session cookies rather than storing access tokens or sensitive documents in browser localStorage.'
      },
      {
        heading: '6. Data Security Practices',
        body: 'Uploaded customer documents are stored in private cloud object storage and accessed only through short-lived authorized signed URLs after ownership verification. Sensitive structured inputs (such as bank account details on business compliance filings) are masked in customer summary views and protected on the server. No security system can guarantee absolute immunity from all risks.'
      },
      {
        heading: '7. Data Retention & Customer Privacy Requests',
        body: 'Draft application sessions expire after periods of inactivity, while submitted orders, tax/compliance records, and payment logs are retained as needed for order fulfilment, auditability, and legal compliance until final retention schedules are published. You may contact our grievance/privacy contact regarding access, correction, or deletion inquiries, subject to applicable statutory and payment record-keeping obligations.'
      },
      {
        heading: '8. Cookies & Policy Updates',
        body: 'Essential security and session cookies (such as authentication refresh cookies and guest draft session tokens) are used to keep your session and application progress intact. Policy updates will be reflected with updated version identifiers and effective dates on this page.'
      }
    ]
  },

  termsAndConditions: {
    key: 'termsAndConditions',
    title: 'Terms & Conditions',
    version: '1.0-draft',
    status: 'DRAFT',
    isApproved: false,
    effectiveDate: 'Pending final owner & legal review',
    notice: 'Draft commercial terms prepared for owner review prior to full public launch.',
    sections: [
      {
        heading: '1. Role of NimuFly Enterprises',
        body: 'NimuFly Enterprises acts solely as an independent travel assistance, visa facilitation, and business/travel documentation service provider. NimuFly is not an embassy, consulate, government ministry, tax authority, or immigration department.'
      },
      {
        heading: '2. Scope of Services & Government Authority',
        body: 'Our services cover visa application preparation, cover letter and travel itinerary preparation, assisted documentation filings (such as ITR computation, IEC, and Udyam registration), and travel support reservations. Final decisions on visa approvals, tax assessments, and government registrations rest exclusively with the relevant embassy, immigration authority, or statutory portal. NimuFly does not guarantee visa or registration approval.'
      },
      {
        heading: '3. Customer Responsibilities & Accuracy',
        body: 'Applicants must submit genuine, accurate, up-to-date information and authentic supporting documents. Any rejection, delay, penalty, or refusal arising from incomplete, inaccurate, or non-authentic customer submissions remains the responsibility of the applicant.'
      },
      {
        heading: '4. Fee Structure & Payment Terms',
        body: 'Applicable fees are displayed transparently prior to checkout and locked server-side at order creation:\n• Visa Applications (Two-Stage Payment): Applicable government/embassy fees are payable upfront before submission processing; NimuFly’s visa service fee becomes payable after visa issuance in accordance with platform delivery rules.\n• Documentation & Travel Support Services: Full order payment (any applicable government/third-party fee plus NimuFly service fee) is collected upfront before preparation begins.'
      },
      {
        heading: '5. Processing Estimates, Corrections & Delays',
        body: 'Published processing times are indicative estimates based on typical turnaround. Consular backlogs, statutory portal outages, additional document verification, or specialist correction requests may extend timelines. Promptly uploading requested corrections helps prevent avoidable delays.'
      },
      {
        heading: '6. Cancellation, Refunds & Limitation of Service',
        body: 'Cancellations and refunds are governed by our Refund & Cancellation Policy. To the extent permitted by applicable law, NimuFly’s responsibility is limited to the service facilitation fees paid directly to NimuFly for the specific order, and we are not liable for consequential travel costs such as non-refundable flights, hotels, or missed events.'
      },
      {
        heading: '7. Contact & Dispute Resolution',
        body: 'Questions, service concerns, or complaints should be directed first to NimuFly Enterprises via our Contact & Grievance support details listed on the Contact page.'
      }
    ]
  },

  refundPolicy: {
    key: 'refundPolicy',
    title: 'Refund & Cancellation Policy',
    version: '1.0-draft',
    status: 'DRAFT',
    isApproved: false,
    effectiveDate: 'Draft — Pending Final Owner Approval',
    notice:
      'DRAFT POLICY: Final cancellation windows, fee-deduction rules, and refund settlement timelines have not yet been finalized by the business owner. Do not treat this draft as finalized refund terms until approved and published.',
    sections: [
      {
        heading: '1. Requests Before Processing Begins',
        body: 'Customers may request cancellation through support if preparation or portal submission has not yet started. Eligibility criteria and applicable deductions remain subject to finalized owner policy approval.'
      },
      {
        heading: '2. Requests After Processing Begins',
        body: 'Once specialists have initiated document drafting, application review, or portal/embassy filing, cancellation eligibility may be restricted based on work completed and third-party submission status.'
      },
      {
        heading: '3. Government, Embassy & Third-Party Fees',
        body: 'Government portal charges, statutory duties, and embassy/consular fees remitted to authorities are governed by those respective authorities and generally cannot be recovered once paid on your behalf.'
      },
      {
        heading: '4. NimuFly Service Fees',
        body: 'Under our two-stage visa model, NimuFly’s visa service fee is collected after visa issuance; upfront documentation and travel support service fees cover specialist preparation time and handling, subject to finalized owner refund rules.'
      },
      {
        heading: '5. Visa Rejections & Failed / Duplicate Payments',
        body: 'If a payment fails or is inadvertently charged twice for the same order, customers may share their order reference and Razorpay payment reference with support for verification and reconciliation. Visa outcome decisions remain solely with immigration authorities, and rejection refund rules will be published upon owner finalization.'
      },
      {
        heading: '6. How to Submit a Refund Request',
        body: 'To request a review or report a duplicate charge, contact NimuFly Enterprises via the Contact page quoting your order reference number (e.g. MV-*, DOC-*, or FLT-*), registered mobile number, and payment transaction reference.'
      }
    ]
  },

  disclaimer: {
    key: 'disclaimer',
    title: 'Disclaimer',
    version: '1.0-draft',
    status: 'DRAFT',
    isApproved: false,
    effectiveDate: 'Pending final owner review',
    notice: 'Important service scope and authority notice for all NimuFly customers.',
    sections: [
      {
        heading: 'No Guarantee of Visa Approval',
        body: 'Visa decisions are made solely by the relevant embassy, immigration authority or government department. NimuFly does not guarantee visa approval.'
      },
      {
        heading: 'Independent Facilitation Service',
        body: 'NimuFly Enterprises is an independent private visa, documentation, and travel support platform and is not affiliated with, endorsed by, or acting on behalf of any embassy, consulate, ministry, or government authority.'
      },
      {
        heading: 'Processing Estimates & Changing Rules',
        body: 'Displayed processing durations, checklists, and government fees are estimates compiled for customer convenience and may change without prior notice based on embassy or statutory updates.'
      },
      {
        heading: 'Documentation & Flight Reservation Scope',
        body: 'Preparation of cover letters, travel itineraries, or compliance filings does not guarantee acceptance by any third-party authority. Flight reservations / dummy itinerary bookings provided for visa support are not confirmed paid airline tickets for commercial boarding unless explicitly stated as confirmed.'
      }
    ]
  }
});

export const DEFAULT_SITE_SETTINGS = Object.freeze({
  key: 'default',
  businessInfo: DEFAULT_BUSINESS_INFO,
  legalPolicies: DEFAULT_LEGAL_POLICIES
});
