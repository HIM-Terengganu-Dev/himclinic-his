'use client';

import { AlertTriangle, ArrowRight } from 'lucide-react';
import type { StockChangeSafetyResult } from '@/lib/v2/smartCheck';

interface SmartConfirmModalProps {
  open: boolean;
  title?: string;
  sku: string;
  itemName: string;
  safety: StockChangeSafetyResult | null;
  submitting?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function SmartConfirmModal({
  open,
  title = 'Please Double-Check This Change',
  sku,
  itemName,
  safety,
  submitting = false,
  onCancel,
  onConfirm,
}: SmartConfirmModalProps) {
  if (!open || !safety) return null;

  const deltaLabel = safety.delta > 0 ? `+${safety.delta}` : `${safety.delta}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#111111]/50 p-3 sm:items-center sm:p-4"
      role="alertdialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-md rounded-2xl border-2 border-[#111111] bg-[#FFFFFF] p-5 shadow-xl">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FCC522] text-[#111111]">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold text-[#111111]">{title}</h2>
            <p className="mt-0.5 text-xs text-[#55554F]">
              {sku} · {itemName}
            </p>
          </div>
        </div>

        {/* Before -> After summary */}
        <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] px-4 py-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55554F]">
              Before
            </p>
            <p className="v2-num text-xl font-bold text-[#111111]">{safety.before}</p>
          </div>

          <div className="flex flex-col items-center">
            <ArrowRight className="h-4 w-4 text-[#111111]" aria-hidden="true" />
            <span className="v2-num mt-0.5 rounded-full bg-[#111111] px-2 py-0.5 text-[11px] font-bold text-[#FCC522]">
              {deltaLabel}
            </span>
          </div>

          <div className="text-right">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55554F]">
              After
            </p>
            <p className="v2-num text-xl font-bold text-[#111111]">{safety.after}</p>
          </div>
        </div>

        {/* Plain English reasons */}
        <ul className="mt-4 space-y-2">
          {safety.reasons.map((reason, idx) => (
            <li
              key={idx}
              className="rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-3 py-2 text-xs leading-relaxed text-[#111111]"
            >
              {reason}
            </li>
          ))}
        </ul>

        {/* Actions */}
        <div className="mt-5 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="min-h-[46px] rounded-xl border border-[#111111] bg-[#FFFFFF] px-4 text-sm font-semibold text-[#111111] transition-colors hover:bg-[#F7F7F5] disabled:opacity-50"
          >
            Go Back
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={submitting}
            className="min-h-[46px] rounded-xl bg-[#111111] px-4 text-sm font-semibold text-[#FFFFFF] transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {submitting ? 'Saving...' : 'Yes, Save Anyway'}
          </button>
        </div>
      </div>
    </div>
  );
}
