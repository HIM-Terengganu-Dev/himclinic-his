'use client';

import { AlertCircle, Info, X } from 'lucide-react';
import type { BackgroundAnomalyResult } from '@/lib/v2/smartCheck';

interface SmartCheckToastProps {
  anomaly: BackgroundAnomalyResult | null;
  onDismiss: () => void;
  onReview: () => void;
}

export default function SmartCheckToast({
  anomaly,
  onDismiss,
  onReview,
}: SmartCheckToastProps) {
  if (!anomaly) return null;

  const isWarn = anomaly.severity === 'warn';

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 left-3 right-3 z-50 md:bottom-6 md:left-auto md:right-6 md:max-w-md"
    >
      <div className="rounded-2xl border-2 border-[#111111] bg-[#FFFFFF] p-4 shadow-lg">
        <div className="flex items-start gap-3">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              isWarn
                ? 'bg-[#FCC522] text-[#111111]'
                : 'bg-[#111111] text-[#FFFFFF]'
            }`}
          >
            {isWarn ? (
              <AlertCircle className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Info className="h-5 w-5" aria-hidden="true" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm font-bold text-[#111111]">{anomaly.title}</p>
              <button
                type="button"
                onClick={onDismiss}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#111111] hover:bg-[#F7F7F5]"
                aria-label="Close notice"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="v2-num mt-1 text-xs font-semibold text-[#111111]">
              {anomaly.summary}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#55554F]">
              {anomaly.message}
            </p>

            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                onClick={onReview}
                className="min-h-[38px] rounded-xl bg-[#FCC522] px-3.5 text-xs font-bold text-[#111111] transition-opacity hover:opacity-90"
              >
                Review
              </button>
              <button
                type="button"
                onClick={onDismiss}
                className="min-h-[38px] rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-3.5 text-xs font-semibold text-[#111111] transition-colors hover:bg-[#F7F7F5]"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
