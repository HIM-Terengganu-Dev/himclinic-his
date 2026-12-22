'use client';

import React, { useRef, useState, useEffect, useCallback } from 'react';
import { PenTool, Upload, Trash2, Check, Lock } from 'lucide-react';
import { trimAndSharpenSignature } from '@/lib/v2/signatureImage';

interface V2SignaturePadProps {
  label: string;
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  disabled?: boolean;
  disabledHint?: string;
}

const CANVAS_WIDTH = 1120;
const CANVAS_HEIGHT = 440;

/**
 * Trims surrounding transparent or near-white empty padding from a signature
 * image data URL purely for clearer on-screen preview (does not mutate DB value).
 */
function useTrimmedPreview(value: string | null): string | null {
  const [previewSrc, setPreviewSrc] = useState<string | null>(value);

  useEffect(() => {
    if (!value) {
      setPreviewSrc(null);
      return;
    }

    let cancelled = false;
    trimAndSharpenSignature(value, {
      minHeight: 200,
      maxWidth: 960,
      maxHeight: 320,
      whiteBackground: false,
      enhanceInk: true,
    }).then((result) => {
      if (!cancelled) setPreviewSrc(result || value);
    });

    return () => {
      cancelled = true;
    };
  }, [value]);

  return previewSrc;
}

export default function V2SignaturePad({
  label,
  value,
  onChange,
  disabled = false,
  disabledHint,
}: V2SignaturePadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isDrawingRef = useRef(false);
  const drewStrokeRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  const [mode, setMode] = useState<'draw' | 'upload'>('draw');
  const [hasUnsavedStroke, setHasUnsavedStroke] = useState(false);
  const [editing, setEditing] = useState(!value);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const previewSrc = useTrimmedPreview(value);

  useEffect(() => {
    if (value && !hasUnsavedStroke) {
      setEditing(false);
    } else if (!value) {
      setEditing(true);
    }
  }, [value, hasUnsavedStroke]);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    drewStrokeRef.current = false;
    lastPointRef.current = getPoint(e);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || disabled) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !lastPointRef.current) return;

    const next = getPoint(e);
    const dx = next.x - lastPointRef.current.x;
    const dy = next.y - lastPointRef.current.y;
    if (dx * dx + dy * dy < 1) return;

    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 4.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    ctx.lineTo(next.x, next.y);
    ctx.stroke();

    lastPointRef.current = next;
    drewStrokeRef.current = true;
    if (!hasUnsavedStroke) setHasUnsavedStroke(true);
  };

  const commitCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    if (dataUrl.length > 440_000) {
      setUploadError('Signature image is too large. Please draw a simpler signature.');
      return;
    }
    setUploadError(null);
    onChange(dataUrl);
  }, [onChange]);

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    lastPointRef.current = null;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
    if (drewStrokeRef.current) {
      drewStrokeRef.current = false;
      commitCanvas();
    }
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasUnsavedStroke(false);
    setUploadError(null);
    onChange(null);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (!['image/png', 'image/jpeg', 'image/jpg'].includes(file.type)) {
      setUploadError('Please select a PNG or JPEG image file only.');
      e.target.value = '';
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setUploadError('Image file exceeds the 5MB limit. Please choose a smaller image.');
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const off = document.createElement('canvas');
        const maxW = CANVAS_WIDTH;
        const maxH = CANVAS_HEIGHT;
        const scale = Math.min(maxW / img.width, maxH / img.height, 1);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        off.width = w;
        off.height = h;
        const ctx = off.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = off.toDataURL('image/png');
        if (dataUrl.length > 440_000) {
          setUploadError('Processed image is too large. Please try a simpler image.');
          return;
        }
        onChange(dataUrl);
        setHasUnsavedStroke(false);
        setEditing(false);
      };
      img.onerror = () => {
        setUploadError('Failed to read signature image.');
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  if (disabled) {
    return (
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-[0.1em] text-[#55554F]">
            Signature
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-[#111111] px-2.5 py-0.5 text-xs font-semibold text-[#FCC522]">
            <Lock className="h-3 w-3" />
            {disabledHint || 'Locked'}
          </span>
        </div>
        <div className="flex h-48 sm:h-56 items-center justify-center rounded-xl border border-dashed border-[#E5E5E0] bg-[#FFFFFF] p-5">
          {previewSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={previewSrc}
              alt={`${label} signature`}
              className="max-h-32 sm:max-h-36 w-auto max-w-[85%] object-contain"
            />
          ) : (
            <span className="text-sm text-[#55554F]">Not signed yet</span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-[0.1em] text-[#55554F]">
          Signature
        </span>
        <div className="inline-flex items-center gap-1 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('draw');
              setEditing(true);
            }}
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
              mode === 'draw' && editing
                ? 'bg-[#FCC522] text-[#111111]'
                : 'text-[#55554F] hover:text-[#111111]'
            }`}
          >
            <PenTool className="h-3.5 w-3.5" />
            Draw
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('upload');
              fileInputRef.current?.click();
            }}
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
              mode === 'upload'
                ? 'bg-[#FCC522] text-[#111111]'
                : 'text-[#55554F] hover:text-[#111111]'
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            Upload
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/jpg"
          onChange={handleFileUpload}
          className="hidden"
        />
      </div>

      {!editing && previewSrc ? (
        <div className="relative flex h-48 sm:h-56 items-center justify-center rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-6 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={previewSrc}
            alt={`${label} signature`}
            className="max-h-32 sm:max-h-36 w-auto max-w-[85%] object-contain"
          />
          <div className="pointer-events-none absolute bottom-4 left-8 right-8 border-b border-[#E5E5E0]" />
          <div className="absolute right-3 top-3 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setMode('draw');
                setEditing(true);
                setHasUnsavedStroke(false);
              }}
              className="min-h-[36px] rounded-lg border border-[#E5E5E0] bg-[#F7F7F5] px-3 text-xs font-semibold text-[#111111] hover:border-[#111111] transition"
            >
              Change
            </button>
            <button
              type="button"
              onClick={clearCanvas}
              title="Delete signature"
              aria-label="Delete signature"
              className="inline-flex h-[36px] w-[36px] items-center justify-center rounded-lg border border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:bg-[#111111] hover:text-[#FFFFFF] transition"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="relative overflow-hidden rounded-xl border-2 border-dashed border-[#111111]/30 bg-[#FFFFFF]">
            <canvas
              ref={canvasRef}
              width={CANVAS_WIDTH}
              height={CANVAS_HEIGHT}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="block h-48 sm:h-56 w-full cursor-crosshair touch-none"
            />
            {!hasUnsavedStroke && !value && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-4 text-center text-sm text-[#55554F]">
                Draw your signature here, or click Upload
              </div>
            )}
            <div className="pointer-events-none absolute bottom-5 left-8 right-8 border-b border-[#E5E5E0]" />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[#55554F]">
              Works with mouse, finger/touch, or PNG/JPG image.
            </span>
            <div className="flex items-center gap-3">
              {value && (
                <button
                  type="button"
                  onClick={() => {
                    setHasUnsavedStroke(false);
                    setEditing(false);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#111111] underline decoration-[#FCC522] decoration-2 underline-offset-4"
                >
                  <Check className="h-3.5 w-3.5" />
                  Use Saved
                </button>
              )}
              <button
                type="button"
                onClick={clearCanvas}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#55554F] hover:text-[#111111] transition"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            </div>
          </div>
        </div>
      )}

      {uploadError && (
        <p className="rounded-lg border border-[#111111] bg-[#FCC522]/25 px-3 py-2 text-xs font-semibold text-[#111111]">
          {uploadError}
        </p>
      )}
    </div>
  );
}
