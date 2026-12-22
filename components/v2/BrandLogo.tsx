'use client';

import React from 'react';

export interface BrandLogoProps {
  variant?: 'full' | 'compact';
  className?: string;
}

export function BrandLogo({ variant = 'full', className = '' }: BrandLogoProps) {
  if (variant === 'compact') {
    return (
      <span
        className={`inline-flex items-center gap-[0.18em] select-none whitespace-nowrap bg-transparent ${className}`}
        aria-label="HIM Clinic Inventory System"
      >
        <span className="text-[16px] font-bold tracking-[0.2em] leading-none text-[#FCC522]">
          HIM
        </span>
        <span className="text-[16px] font-bold tracking-[0.2em] -mr-[0.2em] leading-none text-[#111111]">
          CLINIC
        </span>
      </span>
    );
  }

  return (
    <div
      className={`inline-flex flex-col items-center justify-center select-none bg-transparent ${className}`}
      aria-label="HIM Clinic Inventory System"
    >
      <div className="inline-flex items-baseline justify-center gap-[0.24em] leading-none whitespace-nowrap">
        <span className="text-[20px] font-bold tracking-[0.24em] text-[#FCC522]">
          HIM
        </span>
        <span className="text-[20px] font-bold tracking-[0.24em] -mr-[0.24em] text-[#111111]">
          CLINIC
        </span>
      </div>
      <div className="mt-1.5 flex w-full items-center justify-center gap-1.5">
        <span className="h-px flex-1 bg-[#111111]/25" aria-hidden="true" />
        <span className="text-[8.5px] font-semibold tracking-[0.18em] -mr-[0.18em] text-[#111111]/75 uppercase whitespace-nowrap text-center">
          Inventory System
        </span>
        <span className="h-px flex-1 bg-[#111111]/25" aria-hidden="true" />
      </div>
    </div>
  );
}

export default BrandLogo;
