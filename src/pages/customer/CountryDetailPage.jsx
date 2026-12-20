import React, { useState, useEffect, useRef } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  ShieldCheck,
  Clock,
  FileText,
  CheckCircle2,
  Calendar,
  Users,
  ChevronDown,
  Check,
  Info,
  HelpCircle,
  Lock,
  Compass,
  Loader2,
  Sparkles,
  Zap,
  FileCheck2
} from 'lucide-react';
import { visaService, countryService } from '../../services';
import { useRegisterPersistentCta } from '../../context/usePersistentCta';
import {
  DEFAULT_VISA_PROCESSING_FALLBACK,
  VISA_PROCESSING_DISCLAIMER,
  formatVisaProcessingTime
} from '../../utils/visaTimeline';

export default function CountryDetailPage() {
  const { country: countryParam, visaId: visaParam } = useParams();
  const navigate = useNavigate();
  const [destination, setDestination] = useState(null);
  const [countryData, setCountryData] = useState(null);
  const [countryVisas, setCountryVisas] = useState([]);
  const [failedFlagUrl, setFailedFlagUrl] = useState(null);
  const [failedHeroImageUrl, setFailedHeroImageUrl] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  useRegisterPersistentCta(Boolean(!isLoading && !loadError && destination), `visa-detail:${countryParam || ''}:${visaParam || ''}`);

  const [activeTab, setActiveTab] = useState('visa-info');
  const [travellerCount, setTravellerCount] = useState(1);
  const [expandedFaq, setExpandedFaq] = useState(null);

  // Pricing card ref and upper sticky nav CTA visibility state
  const pricingCardRef = useRef(null);
  const [showStickyNavApply, setShowStickyNavApply] = useState(false);

  // Load destination and country from services
  useEffect(() => {
    let isMounted = true;
    async function loadVisaData() {
      setIsLoading(true);
      setLoadError(null);
      setFlagError(false);
      try {
        let selectedVisa = null;
        let fetchedCountry = null;
        let visasForCountry = [];

        // 1. If explicit visaParam is in URL (/visa/:country/:visaId)
        if (visaParam) {
          selectedVisa = await visaService.getVisaById(visaParam);
          if (countryParam) {
            fetchedCountry = await countryService.getCountryById(countryParam);
          }
        } else if (countryParam) {
          // 2. /visa/:country route: countryParam could be either a visa slug or a country slug
          selectedVisa = await visaService.getVisaById(countryParam);

          if (!selectedVisa) {
            fetchedCountry = await countryService.getCountryById(countryParam);
          }
        }

        // 3. Resolve country & sibling visa options for this destination
        const resolvedCountryKey =
          fetchedCountry?.id ||
          selectedVisa?.countryId ||
          selectedVisa?.country?.slug ||
          countryParam;

        if (selectedVisa && !fetchedCountry && resolvedCountryKey) {
          fetchedCountry = await countryService.getCountryById(resolvedCountryKey);
        }

        if (resolvedCountryKey) {
          visasForCountry = await visaService.getVisasByCountry(resolvedCountryKey);
        }

        if (!selectedVisa && visasForCountry.length > 0) {
          selectedVisa = visasForCountry[0];
        }

        if (isMounted) {
          setCountryData(fetchedCountry);
          setCountryVisas(Array.isArray(visasForCountry) ? visasForCountry : []);
          if (selectedVisa) {
            setDestination(selectedVisa);
          } else if (fetchedCountry) {
            setDestination(null);
          } else {
            setLoadError('Destination not found.');
          }
        }
      } catch (err) {
        console.error('Error in loadVisaData:', err);
        if (isMounted) {
          setLoadError('Failed to load visa details.');
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    }
    loadVisaData();
    return () => { isMounted = false; };
  }, [countryParam, visaParam]);

  // Parse numerical fee breakdown (Government / Embassy Fee + NimuFly Service Fee)
  // Strictly database-driven: missing -> 0. No 1400 fallback, no 70/30 split.
  const embassyFeePerPerson = destination?.governmentFee !== undefined && destination?.governmentFee !== null && !isNaN(Number(destination.governmentFee))
    ? Number(destination.governmentFee)
    : 0;

  const serviceFeePerPerson = destination?.serviceFee !== undefined && destination?.serviceFee !== null && !isNaN(Number(destination.serviceFee))
    ? Number(destination.serviceFee)
    : 0;

  const totalEmbassyFee = embassyFeePerPerson * travellerCount;
  const totalServiceFee = serviceFeePerPerson * travellerCount;
  const totalFee = totalEmbassyFee + totalServiceFee;

  // Nav tabs definition
  const navTabs = [
    { id: 'visa-info', label: 'Visa Info' },
    { id: 'documents', label: 'Documents' },
    { id: 'visa-process', label: 'Visa Process' },
    { id: 'faqs', label: 'FAQs' }
  ];

  // Scroll spy with bidirectional tracking & pricing card visibility
  useEffect(() => {
    const handleScroll = () => {
      const scrollPos = window.scrollY + 160; // Offset for header + sticky subnav
      const sectionIds = ['visa-info', 'documents', 'visa-process', 'faqs'];

      for (let i = sectionIds.length - 1; i >= 0; i--) {
        const id = sectionIds[i];
        const el = document.getElementById(id);
        if (el) {
          const top = el.offsetTop;
          if (scrollPos >= top) {
            setActiveTab(id);
            break;
          }
        }
      }

      // Check if the normal right-side pricing card has scrolled up out of view
      if (pricingCardRef.current) {
        const rect = pricingCardRef.current.getBoundingClientRect();
        // When bottom of pricing card is above 120px, it has left the viewport
        const isPast = rect.bottom < 120;
        setShowStickyNavApply(isPast);
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const scrollToSection = (id) => {
    const el = document.getElementById(id);
    if (el) {
      const yOffset = -140; // Accounts for sticky header (~76px) + subnav (~56px) + spacing
      const y = el.getBoundingClientRect().top + window.pageYOffset + yOffset;
      window.scrollTo({ top: y, behavior: 'smooth' });
      setActiveTab(id);
    }
  };

  const handleApplyClick = () => {
    if (destination) {
      const countrySlug = destination.countryId || (destination.country && typeof destination.country === 'string' ? destination.country.toLowerCase() : destination.country?.slug) || countryParam;
      navigate(`/visa/${countrySlug}/${destination.id}/apply?travellers=${travellerCount}`, {
        state: { travellerCount }
      });
    }
  };

  if (isLoading) {
    return (
      <div className="bg-[#F8FAFC] min-h-[70vh] flex flex-col items-center justify-center text-center px-6">
        <Loader2 size={36} className="animate-spin text-[#2563EB] mb-3" />
        <p className="text-sm font-bold text-[#082B61]">Loading visa details...</p>
      </div>
    );
  }

  if (!destination && countryData) {
    return (
      <div className="bg-white min-h-[70vh] flex flex-col items-center justify-center text-center px-6">
        <div className="w-16 h-16 rounded-2xl bg-blue-50 flex items-center justify-center text-3xl mb-4 shadow-sm border border-blue-100">
          {countryData.flagEmoji || '🌍'}
        </div>
        <h2 className="text-3xl font-extrabold text-[#123B7A]">
          {countryData.name} Visa Services
        </h2>
        <p className="text-base text-[#64748B] mt-2 mb-6 max-w-md">
          {countryData.description || `Visa offerings for ${countryData.name} are currently being configured by our consular operations team.`}
        </p>
        <div className="flex flex-wrap gap-3 justify-center">
          <Link
            to="/visa"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#2563EB] text-white text-sm font-bold shadow-md hover:bg-[#123B7A] transition-colors"
          >
            <ArrowLeft size={16} />
            <span>Browse All Visa Destinations</span>
          </Link>
          <Link
            to="/contact"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-slate-100 text-[#082B61] text-sm font-bold hover:bg-slate-200 transition-colors"
          >
            <span>Inquire Directly</span>
          </Link>
        </div>
      </div>
    );
  }

  if (!destination || loadError) {
    return (
      <div className="bg-white min-h-[70vh] flex flex-col items-center justify-center text-center px-6">
        <h2 className="text-3xl font-extrabold text-[#123B7A]">Destination Not Found</h2>
        <p className="text-base text-[#64748B] mt-2 mb-6">
          We couldn't locate visa details for "{countryParam}".
        </p>
        <Link
          to="/visa"
          className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#2563EB] text-white text-sm font-bold shadow-md hover:bg-[#123B7A] transition-colors"
        >
          <ArrowLeft size={16} />
          <span>Browse All Visa Destinations</span>
        </Link>
      </div>
    );
  }

  const {
    displayName,
    country,
    flagUrl,
    flagEmoji,
    image,
    visaType = 'E-Visa',
    validity = '90 Days',
    stayPeriod = '60 Days',
    entryType = 'Single Entry',
    processingTime = '',
    shortDescription,
    documentsRequired = [],
    faqs = []
  } = destination;

  const processingTimeDisplay = formatVisaProcessingTime(processingTime);
  const hasSpecificProcessingTime = processingTimeDisplay !== DEFAULT_VISA_PROCESSING_FALLBACK;

  // Combined FAQs
  const allFaqs = [
    ...faqs,
    {
      q: `What is the estimated processing time for ${displayName}?`,
      a: hasSpecificProcessingTime
        ? `Estimated processing time is ${processingTimeDisplay}. ${VISA_PROCESSING_DISCLAIMER}`
        : `${DEFAULT_VISA_PROCESSING_FALLBACK}. ${VISA_PROCESSING_DISCLAIMER}`
    },
    {
      q: 'Do I need to visit any embassy or physical visa center?',
      a: 'No! The entire application and document preparation flow is digital, allowing you to submit online directly from your phone or computer.'
    }
  ];

  const flagError = Boolean(flagUrl && failedFlagUrl === flagUrl);
  const heroImageError = Boolean(image && failedHeroImageUrl === image);

  const uniqueDocuments = [];
  const seenDocNames = new Set();
  for (const doc of documentsRequired) {
    const rawName = typeof doc === 'string' ? doc : (doc?.name || doc?.title || 'Document');
    const key = String(rawName).trim().toLowerCase();
    if (!key || seenDocNames.has(key)) continue;
    seenDocNames.add(key);
    uniqueDocuments.push(doc);
  }
  const hasPhotoDoc = uniqueDocuments.some((doc) => {
    const name = typeof doc === 'string' ? doc : (doc?.name || doc?.title || '');
    return /photo|picture|portrait/i.test(String(name));
  });
  const showSupplementalPhotoCard =
    destination?.passportPhotoRequired !== false && !hasPhotoDoc && uniqueDocuments.length < 2;
  const docCount = uniqueDocuments.length + (showSupplementalPhotoCard ? 1 : 0);

  const trimmedName = String(displayName || '').trim();
  const indefiniteArticle =
    /^[aeiou]/i.test(trimmedName) && !/^(united|ukraine|uruguay|european)/i.test(trimmedName) ? 'an' : 'a';

  return (
    <div className="bg-[#FAFBFD] min-h-screen text-[#0F172A] selection:bg-[#2563EB]/15 selection:text-[#123B7A] pb-24 sm:pb-28 lg:pb-0">
      
      {/* TOP COMPACT HERO BANNER */}
      <section className="bg-white border-b border-slate-100 pt-6 pb-8 lg:pt-8 lg:pb-10">
        <div className="max-w-[1360px] mx-auto px-6 lg:px-12">
          
          {/* Breadcrumbs */}
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 mb-5">
            <Link to="/" className="hover:text-[#2563EB] transition-colors">Home</Link>
            <span>/</span>
            <Link to="/visa" className="hover:text-[#2563EB] transition-colors">Visas</Link>
            <span>/</span>
            <span className="text-[#123B7A] font-bold">{displayName}</span>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-3 max-w-2xl">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-full overflow-hidden border border-slate-200 shadow-sm flex items-center justify-center bg-slate-50">
                  {flagUrl && !flagError ? (
                    <img
                      src={flagUrl}
                      alt={`${displayName} flag`}
                      onError={() => setFailedFlagUrl(flagUrl || null)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-xl leading-none">{flagEmoji || '🌍'}</span>
                  )}
                </div>
                <span className="text-xs font-extrabold tracking-[0.2em] text-[#2563EB] uppercase">
                  {country || displayName}
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200/60">
                  <CheckCircle2 size={12} />
                  100% Online
                </span>
              </div>

              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-black text-[#082B61] tracking-tight leading-[1.15]">
                Apply for {displayName} Visa
              </h1>

              <p className="text-sm sm:text-base text-slate-600 font-medium leading-relaxed">
                {shortDescription || 'Guided online visa preparation, document verification, and application status tracking.'}
              </p>

              {/* Immediate Hero Action Row & Multi-Visa Tier Switcher */}
              {countryVisas.length > 1 && (
                <div className="pt-2 space-y-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                    Available Visa Options for {displayName}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {countryVisas.map((tier) => {
                      const isCurrent = tier.id === destination.id;
                      const tierCountrySlug = tier.countryId || countryData?.id || countryParam;
                      const tierFee = (Number(tier.governmentFee) || 0) + (Number(tier.serviceFee) || 0);
                      return (
                        <Link
                          key={tier.id}
                          to={`/visa/${tierCountrySlug}/${tier.id}`}
                          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-all ${
                            isCurrent
                              ? 'bg-[#082B61] text-white border-[#082B61] shadow-sm'
                              : 'bg-white text-[#082B61] border-slate-200 hover:border-[#2563EB]/50 hover:bg-blue-50/50'
                          }`}
                        >
                          <span>{tier.title || tier.visaType}</span>
                          <span className={isCurrent ? 'text-blue-200' : 'text-[#2563EB]'}>
                            ₹{tierFee.toLocaleString('en-IN')}
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="pt-2 hidden sm:flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={handleApplyClick}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#2563EB] hover:bg-[#082B61] text-white text-sm font-extrabold shadow-md shadow-[#2563EB]/25 hover:shadow-lg transition-all duration-200 cursor-pointer active:scale-95"
                >
                  <span>Apply Now</span>
                  <ArrowRight size={16} strokeWidth={2.5} />
                </button>
              </div>
            </div>
          </div>

        </div>
      </section>

      {/* 1. STICKY VISA DETAILS NAVIGATION WITH TRANSITIONING START APPLICATION CTA (Desktop Only) */}
      <nav 
        aria-label="Visa Details Sections"
        className="hidden lg:block sticky top-[80px] z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.03)]"
      >
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-12 flex items-center justify-between gap-4">
          
          {/* Centered/Left Navigation Tabs */}
          <div className="flex items-center overflow-x-auto no-scrollbar gap-2 sm:gap-6 md:gap-8 lg:gap-10 py-1">
            {navTabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => scrollToSection(tab.id)}
                  className={`relative py-3.5 px-2.5 sm:px-3 text-xs sm:text-sm font-bold whitespace-nowrap transition-all duration-200 cursor-pointer ${
                    isActive
                      ? 'text-[#2563EB]'
                      : 'text-slate-600 hover:text-[#082B61]'
                  }`}
                >
                  <span>{tab.label}</span>
                  {isActive && (
                    <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#2563EB] rounded-full" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Right: Prominent "Start Application" CTA that transitions in when pricing card scrolls past */}
          <div
            className={`flex-shrink-0 overflow-hidden transition-all duration-300 ease-out py-1.5 ${
              showStickyNavApply
                ? 'max-w-[210px] opacity-100 translate-x-0'
                : 'max-w-0 opacity-0 translate-x-4 pointer-events-none'
            }`}
          >
            <button
              type="button"
              onClick={handleApplyClick}
              className="inline-flex items-center gap-1.5 sm:gap-2 px-4 sm:px-5 py-2 rounded-full bg-[#2563EB] hover:bg-[#082B61] text-white text-xs sm:text-sm font-extrabold shadow-md shadow-[#2563EB]/25 hover:shadow-lg transition-all duration-200 cursor-pointer whitespace-nowrap active:scale-95 group"
            >
              <span>Start Application</span>
              <ArrowRight size={14} className="stroke-[2.5] group-hover:translate-x-0.5 transition-transform" />
            </button>
          </div>

        </div>
      </nav>

      {/* MAIN CONTENT AREA: TWO COLUMNS (Content Sections + Sticky Sidebar on Desktop; Fees Card first on Mobile) */}
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-12 py-6 sm:py-8 lg:py-14">
        <div className="flex flex-col lg:grid lg:grid-cols-12 gap-8 sm:gap-10 lg:gap-12 items-start">
          
          {/* CONTENT COLUMN: SCROLLABLE SECTIONS (Order 2 on Mobile, Order 1 on Desktop) */}
          <div className="w-full order-2 lg:order-1 lg:col-span-7 xl:col-span-8 flex flex-col space-y-10 sm:space-y-14 lg:space-y-20">

            {/* SECTION 1: VISA INFO */}
            <section id="visa-info" className="order-1 scroll-mt-40 transition-all duration-300">
              <div className="mb-6">
                <h2 className="text-2xl sm:text-3xl font-black text-[#082B61] tracking-tight">
                  Visa Information
                </h2>
                <p className="text-sm sm:text-base text-slate-500 font-medium mt-1">
                  A 100% online visa application process
                </p>
              </div>

              {/* 3 Clean Minimal Rounded Cards: Length of Stay, Validity, Entry */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-5 mb-6">
                
                {/* Card 1: Length of Stay */}
                <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200/90 shadow-[0_2px_8px_rgba(0,0,0,0.02)] hover:border-[#2563EB]/40 transition-all">
                  <div className="w-10 h-10 rounded-xl bg-[#F5F9FF] text-[#2563EB] flex items-center justify-center mb-4">
                    <Clock size={20} strokeWidth={2.2} />
                  </div>
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                    Length of Stay
                  </span>
                  <span className="text-xl sm:text-2xl font-black text-[#082B61] mt-1 block">
                    {stayPeriod}
                  </span>
                  <span className="text-xs text-slate-500 font-medium mt-1 block">
                    Per entry into {displayName}
                  </span>
                </div>

                {/* Card 2: Validity */}
                <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200/90 shadow-[0_2px_8px_rgba(0,0,0,0.02)] hover:border-[#2563EB]/40 transition-all">
                  <div className="w-10 h-10 rounded-xl bg-[#F5F9FF] text-[#2563EB] flex items-center justify-center mb-4">
                    <Calendar size={20} strokeWidth={2.2} />
                  </div>
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                    Validity
                  </span>
                  <span className="text-xl sm:text-2xl font-black text-[#082B61] mt-1 block">
                    {validity}
                  </span>
                  <span className="text-xs text-slate-500 font-medium mt-1 block">
                    From date of visa grant
                  </span>
                </div>

                {/* Card 3: Entry */}
                <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200/90 shadow-[0_2px_8px_rgba(0,0,0,0.02)] hover:border-[#2563EB]/40 transition-all">
                  <div className="w-10 h-10 rounded-xl bg-[#F5F9FF] text-[#2563EB] flex items-center justify-center mb-4">
                    <Compass size={20} strokeWidth={2.2} />
                  </div>
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                    Entry Type
                  </span>
                  <span className="text-xl sm:text-2xl font-black text-[#082B61] mt-1 block">
                    {entryType}
                  </span>
                  <span className="text-xs text-slate-500 font-medium mt-1 block">
                    Standard tourist permit
                  </span>
                </div>

              </div>

              {/* Quick Inline Apply CTA Banner for Visa Info Section (Hidden on mobile to prioritize clean scanning) */}
              <div className="mb-8 hidden sm:flex items-center justify-between gap-4 p-4 sm:p-5 rounded-2xl bg-[#F5F9FF] border border-[#2563EB]/25 shadow-sm">
                <div className="flex items-center gap-3.5">
                  <div className="w-10 h-10 rounded-xl bg-[#2563EB] text-white flex items-center justify-center font-bold flex-shrink-0 shadow-sm">
                    <ShieldCheck size={22} />
                  </div>
                  <div>
                    <div className="text-sm font-extrabold text-[#082B61]">
                      Ready to apply for your {displayName} Visa?
                    </div>
                    <div className="text-xs text-slate-600 font-medium mt-0.5">
                      Apply with government fee upfront • Pay NimuFly service fee only after your visa is issued
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleApplyClick}
                  className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full bg-[#2563EB] hover:bg-[#082B61] text-white text-xs sm:text-sm font-extrabold shadow-md shadow-[#2563EB]/25 hover:shadow-lg transition-all duration-200 cursor-pointer active:scale-95 whitespace-nowrap"
                >
                  <span>Apply Now</span>
                  <ArrowRight size={15} strokeWidth={2.5} />
                </button>
              </div>

              {/* Destination Photo & Quick Highlight */}
              <div className="rounded-3xl overflow-hidden border border-slate-200/90 shadow-sm relative h-48 sm:h-64 lg:h-80 bg-gradient-to-br from-[#082B61] via-[#123B7A] to-[#2563EB]">
                {image && !heroImageError ? (
                  <img
                    src={image}
                    alt={`${displayName} scenic`}
                    className="w-full h-full object-cover"
                    onError={() => setFailedHeroImageUrl(image || null)}
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center opacity-25 text-7xl sm:text-8xl select-none" aria-hidden="true">
                    {flagEmoji || '🌍'}
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/20 to-transparent" />
                <div className="absolute bottom-6 left-6 right-6 text-white">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 backdrop-blur-md text-xs font-bold mb-2">
                    <Sparkles size={13} className="text-amber-300" />
                    Private Visa Assistance Portal
                  </div>
                  <h3 className="text-xl sm:text-2xl font-black">
                    Explore {displayName} Hassle-Free
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-200 mt-1 max-w-lg">
                    Submit your documents online with fast digital verification and tracking.
                  </p>
                </div>
              </div>
            </section>

            {/* SECTION 2: DOCUMENTS */}
            <section id="documents" className="order-2 scroll-mt-40 transition-all duration-300">
              <div className="mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <h2 className="text-2xl sm:text-3xl font-black text-[#082B61] tracking-tight">
                    {docCount === 1 ? 'Only 1 document required' : `Only ${docCount} documents required`}
                  </h2>
                  <p className="text-sm sm:text-base text-slate-500 font-medium mt-1">
                    Fast, streamlined verification with zero physical embassy visits
                  </p>
                </div>

                {/* Estimated Time Badge */}
                <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-blue-50 border border-blue-200 text-[#2563EB] text-xs font-extrabold flex-shrink-0">
                  <Zap size={14} className="fill-[#2563EB]" />
                  <span>~3–5 mins application time</span>
                </div>
              </div>

              {/* Documents Grid / Visual Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                {uniqueDocuments.map((doc, idx) => {
                  const docName = typeof doc === 'string' ? doc : (doc?.name || doc?.title || 'Document');
                  const docDetail = typeof doc === 'object' && (doc?.detail || doc?.subtitle || doc?.guidance)
                    ? (doc.detail || doc.subtitle || doc.guidance)
                    : 'Clear digital scan or photo.';
                  const acceptedFormats = Array.isArray(doc?.acceptedFormats) && doc.acceptedFormats.length > 0
                    ? doc.acceptedFormats.map((f) => f.toUpperCase())
                    : null;
                  const formatBadge = acceptedFormats ? acceptedFormats.join(', ') : 'Digital Scan Only';

                  return (
                    <div
                      key={idx}
                      className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-[0_2px_8px_rgba(0,0,0,0.02)] hover:border-[#2563EB]/40 transition-all flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-center justify-between mb-4">
                          <div className="w-11 h-11 rounded-xl bg-[#F5F9FF] text-[#2563EB] flex items-center justify-center font-bold">
                            <FileText size={22} strokeWidth={2} />
                          </div>
                          <span className="text-[11px] font-bold text-emerald-600 bg-emerald-50 px-2.5 py-1 rounded-md border border-emerald-200/50">
                            {formatBadge}
                          </span>
                        </div>

                        <h3 className="text-lg font-bold text-[#082B61]">
                          {docName}
                        </h3>
                        <p className="text-xs sm:text-sm text-slate-600 font-medium mt-2 leading-relaxed">
                          {docDetail}
                        </p>
                      </div>

                      <div className="mt-6 pt-4 border-t border-slate-100 flex items-center gap-2 text-xs font-semibold text-slate-500">
                        <CheckCircle2 size={14} className="text-[#2563EB]" />
                        <span>{acceptedFormats ? `Accepted formats: ${formatBadge}` : 'Clear photo or color scan via phone camera'}</span>
                      </div>
                    </div>
                  );
                })}

                {/* Show supplemental Digital Photograph card only when mandatory and not already listed */}
                {showSupplementalPhotoCard && (
                  <div className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-4">
                        <div className="w-11 h-11 rounded-xl bg-[#F5F9FF] text-[#2563EB] flex items-center justify-center font-bold">
                          <FileCheck2 size={22} strokeWidth={2} />
                        </div>
                        <span className="text-[11px] font-bold text-blue-600 bg-blue-50 px-2.5 py-1 rounded-md border border-blue-200/50">
                          Smart Verification
                        </span>
                      </div>
                      <h3 className="text-lg font-bold text-[#082B61]">
                        Digital Photograph
                      </h3>
                      <p className="text-xs sm:text-sm text-slate-600 font-medium mt-2 leading-relaxed">
                        Recent front-facing portrait photo with a clean plain background meeting standard embassy size requirements.
                      </p>
                    </div>

                    <div className="mt-6 pt-4 border-t border-slate-100 flex items-center gap-2 text-xs font-semibold text-slate-500">
                      <CheckCircle2 size={14} className="text-[#2563EB]" />
                      <span>Photo clarity verified during application review</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Document Preparation Tips */}
              <div className="mt-6 p-4 rounded-2xl bg-white border border-slate-200/80 flex items-center gap-3 text-xs text-slate-600">
                <Info size={18} className="text-[#2563EB] flex-shrink-0" />
                <span>
                  <strong>Tip:</strong> No physical photocopies, no couriers, and no notary required. We handle complete consular formatting.
                </span>
              </div>
            </section>

            {/* SECTION 3: VISA PROCESS */}
            <section id="visa-process" className="order-4 lg:order-3 scroll-mt-40 transition-all duration-300">
              <div className="mb-8">
                <h2 className="text-2xl sm:text-3xl font-black text-[#082B61] tracking-tight">
                  Visa Process
                </h2>
                <p className="text-sm sm:text-base text-slate-500 font-medium mt-1">
                  Step-by-step transparent journey from application to visa issuance
                </p>
              </div>

              {/* 4-Step Interactive Horizontal / Vertical Visual Journey */}
              <div className="relative">
                {/* Connecting Line on Desktop */}
                <div className="hidden md:block absolute top-12 left-10 right-10 h-[2px] bg-slate-200 z-0" />

                <div className="grid grid-cols-1 md:grid-cols-4 gap-6 relative z-10">
                  
                  {/* Step 1 */}
                  <div className="bg-white rounded-2xl p-5 border border-slate-200/90 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex flex-col justify-between">
                    <div>
                      <div className="w-12 h-12 rounded-2xl bg-[#F5F9FF] text-[#2563EB] border-2 border-white shadow-sm flex items-center justify-center font-black text-sm mb-4">
                        1
                      </div>
                      <h3 className="text-base font-bold text-[#082B61]">
                        Submit Documents
                      </h3>
                      <p className="text-xs text-slate-500 font-medium mt-2 leading-relaxed">
                        Fill traveler passport details and snap quick photos of required papers in under 3 mins.
                      </p>
                    </div>
                    <div className="mt-4 pt-3 border-t border-slate-100 text-[11px] font-bold text-[#2563EB]">
                      3 minutes
                    </div>
                  </div>

                  {/* Step 2 */}
                  <div className="bg-white rounded-2xl p-5 border border-slate-200/90 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex flex-col justify-between">
                    <div>
                      <div className="w-12 h-12 rounded-2xl bg-[#F5F9FF] text-[#2563EB] border-2 border-white shadow-sm flex items-center justify-center font-black text-sm mb-4">
                        2
                      </div>
                      <h3 className="text-base font-bold text-[#082B61]">
                        Application Review
                      </h3>
                      <p className="text-xs text-slate-500 font-medium mt-2 leading-relaxed">
                        Our team reviews your forms and uploaded documents against standard requirements before submission.
                      </p>
                    </div>
                    <div className="mt-4 pt-3 border-t border-slate-100 text-[11px] font-bold text-[#2563EB]">
                      Under 2 hours
                    </div>
                  </div>

                  {/* Step 3 */}
                  <div className="bg-white rounded-2xl p-5 border border-slate-200/90 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex flex-col justify-between">
                    <div>
                      <div className="w-12 h-12 rounded-2xl bg-[#F5F9FF] text-[#2563EB] border-2 border-white shadow-sm flex items-center justify-center font-black text-sm mb-4">
                        3
                      </div>
                      <h3 className="text-base font-bold text-[#082B61]">
                        Embassy Processing
                      </h3>
                      <p className="text-xs text-slate-500 font-medium mt-2 leading-relaxed">
                        Submission to the official {displayName} portal, subject to embassy and authority review timelines.
                      </p>
                    </div>
                    <div className="mt-4 pt-3 border-t border-slate-100 text-[11px] font-bold text-[#2563EB]">
                      {processingTimeDisplay}
                    </div>
                  </div>

                  {/* Step 4 */}
                  <div className="bg-[#F5F9FF] rounded-2xl p-5 border border-[#2563EB]/30 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex flex-col justify-between">
                    <div>
                      <div className="w-12 h-12 rounded-2xl bg-[#2563EB] text-white shadow-md flex items-center justify-center font-black text-sm mb-4">
                        <Check size={20} strokeWidth={3} />
                      </div>
                      <h3 className="text-base font-bold text-[#082B61]">
                        Visa Issued!
                      </h3>
                      <p className="text-xs text-slate-600 font-medium mt-2 leading-relaxed">
                        Settle the NimuFly service fee (if applicable) to unlock and download your issued visa PDF from your account.
                      </p>
                    </div>
                    <div className="mt-4 pt-3 border-t border-[#2563EB]/20 text-[11px] font-black text-[#2563EB] uppercase tracking-wider">
                      Account Download
                    </div>
                  </div>

                </div>
              </div>

              {/* 6. ESTIMATED PROCESSING & FEE COLLECTION SECTION */}
              <div className="mt-10 rounded-3xl bg-gradient-to-br from-[#082B61] to-[#123B7A] text-white p-7 sm:p-9 shadow-xl relative overflow-hidden">
                <div className="absolute right-0 top-0 translate-x-10 -translate-y-10 w-72 h-72 bg-[#2563EB]/30 rounded-full blur-3xl pointer-events-none" />
                
                <div className="relative z-10 max-w-xl">
                  <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-white/15 backdrop-blur-md text-xs font-bold text-white mb-4">
                    <ShieldCheck size={16} className="text-emerald-400" />
                    <span>Transparent Two-Stage Processing</span>
                  </div>

                  <h3 className="text-2xl sm:text-3xl font-black tracking-tight leading-tight text-white">
                    {hasSpecificProcessingTime ? (
                      <>
                        Estimated processing time: <span className="text-[#60A5FA]">{processingTimeDisplay}</span>
                      </>
                    ) : (
                      <span className="text-[#60A5FA]">{DEFAULT_VISA_PROCESSING_FALLBACK}</span>
                    )}
                  </h3>

                  <p className="text-sm font-semibold text-blue-100 mt-1.5">
                    {VISA_PROCESSING_DISCLAIMER}
                  </p>

                  <p className="text-sm text-slate-200 mt-3 font-medium leading-relaxed">
                    Government/embassy fees are collected upfront for filing, while NimuFly service fees become payable only after your visa is issued. All visa decisions rest with the issuing government authority.
                  </p>

                  <div className="mt-6 flex flex-wrap items-center gap-4 text-xs font-bold text-slate-200">
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 size={16} className="text-emerald-400" />
                      <span>Live 24/7 Tracking</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 size={16} className="text-emerald-400" />
                      <span>Verified Document Review</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 size={16} className="text-emerald-400" />
                      <span>Instant Digital Download</span>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* 7. TRUST & COMPARISON SECTION */}
            <section className="order-5 lg:order-4 bg-white rounded-3xl p-6 sm:p-8 border border-slate-200/90 shadow-sm">
              <div className="mb-6">
                <span className="text-xs font-extrabold text-[#2563EB] tracking-widest uppercase block mb-1">
                  Why NimuFly
                </span>
                <h3 className="text-2xl font-black text-[#082B61] tracking-tight">
                  Why travelers choose NimuFly
                </h3>
                <p className="text-xs sm:text-sm text-slate-500 font-medium mt-1">
                  See how we compare to traditional travel agents and offline visa centers
                </p>
              </div>

              {/* Comparison Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200">
                      <th className="py-3 px-4 font-bold text-slate-500">Feature</th>
                      <th className="py-3 px-4 font-extrabold text-[#2563EB] bg-[#F5F9FF] rounded-t-xl">
                        NimuFly
                      </th>
                      <th className="py-3 px-4 font-bold text-slate-500">Traditional Agents</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="py-3.5 px-4 font-bold text-[#082B61]">Pricing & Fees</td>
                      <td className="py-3.5 px-4 font-bold text-[#082B61] bg-[#F5F9FF]">
                        Transparent, all-inclusive
                      </td>
                      <td className="py-3.5 px-4 text-slate-500">
                        Hidden extra charges
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3.5 px-4 font-bold text-[#082B61]">Visa Tracking</td>
                      <td className="py-3.5 px-4 font-bold text-[#082B61] bg-[#F5F9FF]">
                        Online Dashboard &amp; Email Updates
                      </td>
                      <td className="py-3.5 px-4 text-slate-500">
                        Manual phone calls & delays
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3.5 px-4 font-bold text-[#082B61]">Processing Timeline</td>
                      <td className="py-3.5 px-4 font-bold text-[#082B61] bg-[#F5F9FF]">
                        Estimated window tracked online
                      </td>
                      <td className="py-3.5 px-4 text-slate-500">
                        Vague "few days to weeks"
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3.5 px-4 font-bold text-[#082B61]">Application Method</td>
                      <td className="py-3.5 px-4 font-bold text-[#082B61] bg-[#F5F9FF] rounded-b-xl">
                        100% online from phone in 3 mins
                      </td>
                      <td className="py-3.5 px-4 text-slate-500">
                        Physical forms, couriers & visits
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            {/* SECTION 4: FAQS */}
            <section id="faqs" className="order-3 lg:order-6 scroll-mt-40 transition-all duration-300">
              <div className="mb-6">
                <h2 className="text-2xl sm:text-3xl font-black text-[#082B61] tracking-tight">
                  Frequently Asked Questions
                </h2>
                <p className="text-sm text-slate-500 font-medium mt-1">
                  Everything you need to know about applying for {indefiniteArticle} {displayName} visa
                </p>
              </div>

              <div className="space-y-3">
                {allFaqs.map((faq, idx) => {
                  const isOpen = expandedFaq === idx;
                  return (
                    <div
                      key={idx}
                      className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden transition-all"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedFaq(isOpen ? null : idx)}
                        className="w-full text-left p-5 flex items-center justify-between gap-4 font-bold text-sm sm:text-base text-[#082B61] hover:text-[#2563EB] transition-colors cursor-pointer"
                      >
                        <span>{faq.q}</span>
                        <ChevronDown
                          size={18}
                          className={`text-slate-400 flex-shrink-0 transition-transform duration-200 ${
                            isOpen ? 'rotate-180 text-[#2563EB]' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <div className="px-5 pb-5 pt-1 text-xs sm:text-sm text-slate-600 font-medium leading-relaxed border-t border-slate-100">
                          {faq.a}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

          </div>

          {/* RIGHT COLUMN: APPLICATION / PAYMENT PANEL (Order 1 on Mobile, Order 2 on Desktop) */}
          <aside ref={pricingCardRef} className="w-full order-1 lg:order-2 lg:col-span-5 xl:col-span-4 space-y-5 lg:sticky lg:top-[148px] lg:max-h-[calc(100vh-164px)] lg:overflow-y-auto lg:pr-0.5">
            
            <div className="bg-white rounded-3xl p-6 sm:p-7 border border-slate-200/90 shadow-[0_8px_30px_rgba(8,43,97,0.06)]">
              
              {/* Estimated Processing Time Pill */}
              <div className="p-3.5 rounded-2xl bg-[#F5F9FF] border border-[#2563EB]/25 mb-6 flex items-start gap-3">
                <Clock size={18} className="text-[#2563EB] flex-shrink-0 mt-0.5" />
                <div>
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    Estimated Processing Time
                  </div>
                  <div className="text-sm font-black text-[#082B61]">
                    {processingTimeDisplay}
                  </div>
                  <div className="text-[11px] font-medium text-slate-500 mt-0.5">
                    {VISA_PROCESSING_DISCLAIMER}
                  </div>
                </div>
              </div>

              {/* Destination & Visa Type Header in Card */}
              <div className="flex items-center justify-between pb-5 border-b border-slate-100 mb-5">
                <div>
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                    Destination
                  </span>
                  <span className="text-lg font-black text-[#082B61]">
                    {displayName} {visaType}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                    Duration
                  </span>
                  <span className="text-sm font-bold text-slate-700">
                    {stayPeriod}
                  </span>
                </div>
              </div>

              {/* Traveller Counter */}
              <div className="mb-6">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider block mb-2">
                  Number of Travellers
                </label>
                <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
                    <Users size={16} className="text-[#2563EB]" />
                    <span>{travellerCount} {travellerCount === 1 ? 'Adult Traveller' : 'Adult Travellers'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setTravellerCount(Math.max(1, travellerCount - 1))}
                      disabled={travellerCount <= 1}
                      className="w-8 h-8 rounded-full bg-white border border-slate-200 text-slate-700 flex items-center justify-center font-bold text-base hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      -
                    </button>
                    <span className="w-6 text-center font-black text-[#082B61] text-sm">
                      {travellerCount}
                    </span>
                    <button
                      type="button"
                      onClick={() => setTravellerCount(Math.min(8, travellerCount + 1))}
                      disabled={travellerCount >= 8}
                      className="w-8 h-8 rounded-full bg-white border border-slate-200 text-slate-700 flex items-center justify-center font-bold text-base hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              {/* Price Breakdown */}
              <div className="space-y-2.5 pb-5 border-b border-slate-100 text-xs font-medium text-slate-600 mb-5">
                <div className="flex items-center justify-between">
                  <span>Embassy / Government Fee (Upfront)</span>
                  <span className="font-bold text-[#082B61]">₹{totalEmbassyFee.toLocaleString('en-IN')}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>NimuFly Service Fee (After Issuance)</span>
                  <span className="font-bold text-[#082B61]">₹{totalServiceFee.toLocaleString('en-IN')}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Embassy Document Verification</span>
                  <span className="font-bold text-emerald-600">Included (₹0)</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>NimuFly Priority Assistance</span>
                  <span className="font-bold text-emerald-600">Included</span>
                </div>
                <div className="pt-2 flex items-center justify-between text-sm font-extrabold text-[#082B61]">
                  <span>Total Fee</span>
                  <span className="text-xl font-black text-[#2563EB]">₹{totalFee.toLocaleString('en-IN')}</span>
                </div>
                <p className="text-[11px] text-slate-500 font-medium pt-1">
                  Pay ₹{totalEmbassyFee.toLocaleString('en-IN')} upfront; service fee applies only after visa issuance.
                </p>
              </div>



              {/* CTA Button */}
              <button
                type="button"
                onClick={handleApplyClick}
                className="w-full py-4 px-6 rounded-2xl bg-[#2563EB] hover:bg-[#082B61] text-white font-extrabold text-base shadow-lg shadow-[#2563EB]/25 transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer group"
              >
                <span>Start Application</span>
                <ArrowRight size={18} className="group-hover:translate-x-1 transition-transform" />
              </button>

              <div className="mt-4 flex items-center justify-center gap-2 text-[11px] font-bold text-slate-500 text-center">
                <Lock size={12} className="text-slate-400" />
                <span>256-bit Bank Grade Encrypted Application</span>
              </div>

            </div>

            {/* Support Callout - Hidden on mobile to keep breathing room after fees card */}
            <div className="hidden lg:flex bg-white rounded-2xl p-5 border border-slate-200/80 shadow-sm items-center gap-4">
              <div className="w-10 h-10 rounded-xl bg-[#F5F9FF] text-[#2563EB] flex items-center justify-center flex-shrink-0">
                <HelpCircle size={20} />
              </div>
              <div>
                <div className="text-xs font-bold text-[#082B61]">
                  Need guidance with {displayName}?
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Reach our team via the Contact & Support page.
                </div>
              </div>
            </div>

          </aside>

        </div>
      </div>

      {/* FIXED MOBILE BOTTOM BAR - START APPLICATION */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 shadow-[0_-4px_25px_rgba(8,43,97,0.08)] px-4 py-3 sm:px-6">
        <div className="max-w-md mx-auto flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="block text-[10px] font-extrabold text-slate-500 uppercase tracking-wider truncate">
              {totalServiceFee > 0 ? 'Due Now (Gov Fee)' : 'Total Fee'}
            </span>
            <div className="flex items-baseline gap-1.5 flex-wrap">
              <span className="text-xl sm:text-2xl font-black text-[#2563EB]">
                ₹{(totalServiceFee > 0 ? totalEmbassyFee : totalFee).toLocaleString('en-IN')}
              </span>
              <span className="text-[10px] text-slate-500 font-bold truncate">
                {totalServiceFee > 0
                  ? `+ ₹${totalServiceFee.toLocaleString('en-IN')} on issuance`
                  : `(${travellerCount} ${travellerCount === 1 ? 'traveller' : 'travellers'})`}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={handleApplyClick}
            className="inline-flex items-center justify-center gap-1.5 px-5 sm:px-6 py-2.5 sm:py-3 rounded-full bg-[#2563EB] hover:bg-[#082B61] text-white text-xs sm:text-sm font-extrabold shadow-md shadow-[#2563EB]/25 hover:shadow-lg transition-all duration-200 cursor-pointer active:scale-95 whitespace-nowrap group flex-shrink-0"
          >
            <span>Start Application</span>
            <ArrowRight size={15} strokeWidth={2.5} className="group-hover:translate-x-0.5 transition-transform" />
          </button>
        </div>
      </div>

    </div>
  );
}
