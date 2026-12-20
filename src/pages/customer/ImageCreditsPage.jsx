import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Camera, ExternalLink, ArrowLeft } from 'lucide-react';
import { DESTINATION_IMAGE_CREDITS } from '../../constants/imageCredits';

export default function ImageCreditsPage() {
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return undefined;
    const href = `${window.location.origin}/image-credits`;
    let linkEl = document.querySelector('link[rel="canonical"]');
    const created = !linkEl;
    if (!linkEl) {
      linkEl = document.createElement('link');
      linkEl.setAttribute('rel', 'canonical');
      document.head.appendChild(linkEl);
    }
    const prevHref = linkEl.getAttribute('href');
    linkEl.setAttribute('href', href);
    return () => {
      if (created && linkEl.parentNode) {
        linkEl.parentNode.removeChild(linkEl);
      } else if (prevHref) {
        linkEl.setAttribute('href', prevHref);
      }
    };
  }, []);

  return (
    <div className="bg-[#F8FAFC] min-h-screen text-[#082B61] py-12 sm:py-16">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="bg-white rounded-3xl p-6 sm:p-10 border border-slate-200/80 shadow-xs space-y-6">
          <div className="space-y-2 border-b border-slate-100 pb-5">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2563EB] hover:text-[#082B61] transition-colors mb-2"
            >
              <ArrowLeft size={14} />
              <span>Back to Home</span>
            </Link>

            <div className="flex items-center gap-2 text-xs font-extrabold text-[#1479F5] uppercase tracking-wider">
              <Camera size={15} />
              <span>Attribution &amp; Licensing</span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-black text-[#082B61] tracking-tight">
              Image Credits
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Destination photographs listed below are used under Creative Commons Attribution licenses. Public domain and CC0 photographs do not require attribution. All images were cropped/resized to 1200×800 landscape WebP for web performance.
            </p>
          </div>

          <div className="divide-y divide-slate-100">
            {DESTINATION_IMAGE_CREDITS.map((credit) => (
              <div key={credit.slug} className="py-4 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-start justify-between gap-2 text-xs sm:text-sm">
                <div className="space-y-1 min-w-0">
                  <p className="font-extrabold text-[#082B61]">
                    {credit.country} — <span className="font-semibold text-slate-600">{credit.landmark}</span>
                  </p>
                  <p className="text-xs text-slate-600 break-words">
                    <span className="font-semibold">Original file:</span> {credit.originalTitle}
                  </p>
                  <p className="text-xs text-slate-600">
                    <span className="font-semibold">Author:</span> {credit.author}
                  </p>
                  <p className="text-[11.5px] text-slate-500">{credit.modifications}</p>
                </div>

                <div className="flex flex-wrap sm:flex-col items-start sm:items-end gap-1.5 shrink-0 pt-1 sm:pt-0 text-xs">
                  <a
                    href={credit.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-bold text-[#2563EB] hover:text-[#082B61] whitespace-nowrap"
                  >
                    <span>{credit.sourceName}</span>
                    <ExternalLink size={12} />
                  </a>
                  {credit.licenseUrl ? (
                    <a
                      href={credit.licenseUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 hover:bg-blue-50 text-slate-700 font-bold text-[11px] whitespace-nowrap"
                    >
                      <span>{credit.license}</span>
                      <ExternalLink size={10} />
                    </a>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-[11px] whitespace-nowrap">
                      {credit.license}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
