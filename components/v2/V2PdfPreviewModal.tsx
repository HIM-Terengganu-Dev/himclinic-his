'use client';

import React, { useEffect } from 'react';
import { Download, ExternalLink, FileText, X } from 'lucide-react';

interface V2PdfPreviewModalProps {
  open: boolean;
  pdfUrl: string | null;
  filename: string;
  onClose: () => void;
  onDownload: () => void;
}

export default function V2PdfPreviewModal({
  open,
  pdfUrl,
  filename,
  onClose,
  onDownload,
}: V2PdfPreviewModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open || !pdfUrl) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/65 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="PDF Report Preview"
    >
      <div className="flex h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#111111] bg-[#FFFFFF] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E5E5E0] bg-[#FFFFFF] px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FCC522] text-[#111111]">
              <FileText className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-base font-extrabold text-[#111111]">
                PDF Preview
              </h2>
              <p className="truncate text-xs text-[#55554F]">{filename}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:border-[#111111] transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Preview Canvas */}
        <div className="relative flex-1 overflow-hidden bg-[#F7F7F5] p-2 sm:p-3">
          <iframe
            src={`${pdfUrl}#view=FitH`}
            title="Stock Count PDF Preview"
            className="h-full w-full rounded-xl border border-[#E5E5E0] bg-[#FFFFFF]"
          />
        </div>

        {/* Mobile tip + Actions */}
        <div className="flex flex-col gap-3 border-t border-[#E5E5E0] bg-[#FFFFFF] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <p className="text-xs text-[#55554F]">
            Check the table and signature above before downloading.
          </p>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <a
              href={pdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-4 text-sm font-semibold text-[#111111] hover:border-[#111111] transition"
            >
              <ExternalLink className="h-4 w-4" />
              <span>Open Full</span>
            </a>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-4 text-sm font-semibold text-[#111111] hover:border-[#111111] transition"
            >
              Close
            </button>
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#111111] px-5 text-sm font-semibold text-[#FCC522] hover:bg-[#1E1E1C] transition"
            >
              <Download className="h-4 w-4" />
              <span>Download PDF</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
