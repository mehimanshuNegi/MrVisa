import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

export default function DestinationCard({ destination, index = 0 }) {
  const {
    id,
    country,
    displayName,
    flagUrl,
    flagEmoji,
    image,
    visaType,
    routeId
  } = destination;

  const [failedFlagUrl, setFailedFlagUrl] = useState(null);
  const [failedImageUrl, setFailedImageUrl] = useState(null);

  const flagError = Boolean(flagUrl && failedFlagUrl === flagUrl);
  const imageError = Boolean(image && failedImageUrl === image);

  const countryTitle = country || displayName;

  // Clean, short visa label matching destination offering
  const formatVisaType = () => {
    const raw = String(visaType || '').toLowerCase();
    const cLower = String(countryTitle || '').toLowerCase();
    if (cLower.includes('thailand')) return 'e-Visa / TDAC';
    if (cLower.includes('united arab') || cLower.includes('emirates')) return 'Tourist Visa';
    if (raw.includes('arrival card') || raw.includes('tdac')) return 'e-Visa / Arrival Card';
    if (raw.includes('e-visa') || raw.includes('eta')) return 'e-Visa';
    return visaType || 'Tourist Visa';
  };

  return (
    <Link
      to={`/visa/${routeId || id}`}
      className="group bg-white rounded-2xl border border-slate-200/90 shadow-[0_2px_8px_-2px_rgba(8,43,97,0.06)] hover:shadow-[0_12px_24px_-4px_rgba(8,43,97,0.12)] hover:-translate-y-1 transition-all duration-200 overflow-hidden flex flex-col justify-between cursor-pointer select-none"
      style={{
        animationDelay: `${Math.min(index, 6) * 50}ms`
      }}
    >
      {/* TOP: Destination Image */}
      <div className="relative h-24 sm:h-28 w-full overflow-hidden bg-slate-100 flex-shrink-0">
        {image && !imageError ? (
          <img
            src={image}
            alt={countryTitle}
            loading="lazy"
            className="w-full h-full object-cover object-center transition-transform duration-500 ease-out group-hover:scale-105"
            onError={() => setFailedImageUrl(image || null)}
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#082B61] via-[#123B7A] to-[#2563EB] text-white/90 px-2 text-center">
            <span className="text-2xl leading-none mb-1" aria-hidden="true">{flagEmoji || '🌍'}</span>
            <span className="text-[10px] font-bold tracking-wider uppercase opacity-80 truncate max-w-full">
              {countryTitle}
            </span>
          </div>
        )}
      </div>

      {/* BOTTOM: Flag, Country Name, Arrow, Visa Label, Service Pill */}
      <div className="p-2.5 sm:p-3 flex flex-col justify-between flex-1 bg-white">
        <div>
          {/* Row 1: Flag + Country Name + Circular Arrow Action */}
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <div className="w-4.5 h-4.5 rounded-full overflow-hidden border border-slate-200/80 flex items-center justify-center bg-slate-50 flex-shrink-0 text-xs shadow-2xs">
                {!flagError && flagUrl ? (
                  <img
                    src={flagUrl}
                    alt={`${countryTitle} flag`}
                    className="w-full h-full object-cover"
                    onError={() => setFailedFlagUrl(flagUrl || null)}
                  />
                ) : (
                  <span className="leading-none">{flagEmoji || '🌍'}</span>
                )}
              </div>

              <h3 className="text-xs sm:text-[13px] font-extrabold text-[#082B61] group-hover:text-[#1479F5] transition-colors leading-tight line-clamp-2">
                {countryTitle}
              </h3>
            </div>

            {/* Circular Light-Blue Arrow Button */}
            <div className="w-5.5 h-5.5 rounded-full bg-[#EBF3FF] text-[#1479F5] group-hover:bg-[#1479F5] group-hover:text-white flex items-center justify-center transition-colors flex-shrink-0">
              <ArrowRight size={10.5} strokeWidth={2.4} className="transform group-hover:translate-x-0.5 transition-transform" />
            </div>
          </div>

          {/* Row 2: Visa Type Label */}
          <p className="text-[10px] sm:text-[10.5px] text-slate-500 font-medium pl-6 truncate mt-0.5">
            {formatVisaType()}
          </p>
        </div>

        {/* Row 3: Honest Online Service Pill Badge */}
        <div className="mt-2">
          <div className="w-full text-center py-0.5 sm:py-1 px-1.5 rounded-md sm:rounded-lg bg-[#F0F7FF] text-[#082B61] text-[10px] font-bold leading-none">
            Online Guided Process
          </div>
        </div>
      </div>
    </Link>
  );
}
