import React from 'react';
import { Link } from 'react-router-dom';

export default function Footer() {
  const links = [
    { name: 'Home', path: '/' },
    { name: 'Visa', path: '/visa' },
    { name: 'Documentation', path: '/documentation' },
    { name: 'Dummy Tickets', path: '/dummy-tickets' },
    { name: 'About Us', path: '/about' },
    { name: 'Contact', path: '/contact' },
    { name: 'Privacy Policy', path: '/privacy-policy' },
    { name: 'Terms & Conditions', path: '/terms-and-conditions' },
    { name: 'Refund Policy', path: '/refund-policy' },
    { name: 'Disclaimer', path: '/disclaimer' },
    { name: 'Image Credits', path: '/image-credits' }
  ];

  return (
    <footer className="bg-white border-t border-slate-100 pt-12 pb-24 sm:pb-24 lg:pt-16">
      <div className="max-w-[1440px] mx-auto px-6 lg:px-12">
        <div className="flex flex-col md:flex-row items-center justify-between gap-8 pb-10 border-b border-slate-100">

          {/* Brand Lockup */}
          <div className="flex items-center">
            <Link to="/" className="flex items-center gap-3.5 group" aria-label="NimuFly Home">
              <img
                src="/mrvisa-mascot.webp"
                alt="NimuFly Mascot"
                width={64}
                height={76}
                loading="lazy"
                decoding="async"
                className="h-16 w-auto object-contain flex-shrink-0 transition-transform group-hover:scale-105"
              />
              <div className="flex flex-col justify-center">
                <span className="text-2xl font-extrabold text-[#2563EB] tracking-tight leading-none">
                  NimuFly
                </span>
                <span className="text-xs font-semibold tracking-wider text-[#2563EB] mt-1.5 leading-none whitespace-nowrap">
                  On Time, Every Time.
                </span>
              </div>
            </Link>
          </div>

          {/* Links */}
          <nav className="flex flex-wrap items-center justify-center md:justify-end gap-x-6 gap-y-3 sm:gap-8" aria-label="Footer Navigation">
            {links.map((link) => (
              <Link
                key={link.name}
                to={link.path}
                className="text-sm font-semibold text-[#5D7190] hover:text-[#1479F5] transition-colors"
              >
                {link.name}
              </Link>
            ))}
          </nav>
        </div>

        {/* Copyright */}
        <div className="pt-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs font-medium text-[#5D7190]">
          <p>© {new Date().getFullYear()} NimuFly Enterprises. All rights reserved.</p>
          <p className="text-slate-600 text-center sm:text-right">
            Independent Visa &amp; Travel Documentation Facilitation • Not a Government Authority
          </p>
        </div>
      </div>
    </footer>
  );
}
