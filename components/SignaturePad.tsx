'use client';

import React, { useRef, useState, useEffect, useCallback } from 'react';
import { PenTool, Upload, Trash2, Check, Lock } from 'lucide-react';

interface SignaturePadProps {
  label: string;
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  disabled?: boolean;
  disabledHint?: string;
}

const CANVAS_WIDTH = 560;
const CANVAS_HEIGHT = 180;

export default function SignaturePad({
  label,
  value,
  onChange,
  disabled = false,
  disabledHint,
}: SignaturePadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isDrawingRef = useRef(false);
  const drewStrokeRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  const [mode, setMode] = useState<'draw' | 'upload'>('draw');
  const [hasUnsavedStroke, setHasUnsavedStroke] = useState(false);
  const [editing, setEditing] = useState(!value);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Sync editing state when parent loads a saved/default signature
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

    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 2.6;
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
      setUploadError('Saiz gambar tandatangan terlalu besar. Sila lukis lebih ringkas.');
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
    // Only commit when user actually drew a stroke (prevents blank transparent PNG on single tap)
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
      setUploadError('Sila pilih fail gambar PNG atau JPEG sahaja.');
      e.target.value = '';
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setUploadError('Saiz fail gambar melebihi had 5MB. Sila pilih gambar lebih kecil.');
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const off = document.createElement('canvas');
        const maxW = 560;
        const maxH = 180;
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
          setUploadError('Saiz gambar terlalu besar selepas diproses. Cuba gambar lebih ringkas.');
          return;
        }
        onChange(dataUrl);
        setHasUnsavedStroke(false);
        setEditing(false);
      };
      img.onerror = () => {
        setUploadError('Gagal membaca gambar tandatangan.');
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  if (disabled) {
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-gray-500">Tandatangan</span>
          <span className="inline-flex items-center gap-1 text-xs text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
            <Lock className="w-3 h-3" />
            {disabledHint || 'Admin/Dev sahaja'}
          </span>
        </div>
        <div className="h-28 rounded-xl border border-dashed border-gray-300 bg-gray-50 flex items-center justify-center p-2">
          {value ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={value}
              alt={`Tandatangan ${label}`}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <span className="text-xs text-gray-400">Belum ditandatangani</span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-gray-600">Tandatangan</span>
        <div className="flex items-center gap-1 bg-gray-100 p-0.5 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setMode('draw');
              setEditing(true);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition ${
              mode === 'draw' && editing
                ? 'bg-white text-blue-600 shadow-sm'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <PenTool className="w-3 h-3" />
            Lukis
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('upload');
              fileInputRef.current?.click();
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition ${
              mode === 'upload'
                ? 'bg-white text-blue-600 shadow-sm'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Upload className="w-3 h-3" />
            Muat Naik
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

      {!editing && value ? (
        <div className="relative h-28 rounded-xl border border-gray-200 bg-white flex items-center justify-center p-2 group">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={value}
            alt={`Tandatangan ${label}`}
            className="max-h-full max-w-full object-contain"
          />
          <div className="absolute top-2 right-2 flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setMode('draw');
                setEditing(true);
                setHasUnsavedStroke(false);
              }}
              className="text-xs px-2 py-1 rounded-md bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium transition"
            >
              Tukar
            </button>
            <button
              type="button"
              onClick={clearCanvas}
              title="Padam tandatangan"
              className="p-1 rounded-md bg-red-50 hover:bg-red-100 text-red-600 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="relative rounded-xl border-2 border-dashed border-gray-300 bg-white overflow-hidden">
            <canvas
              ref={canvasRef}
              width={CANVAS_WIDTH}
              height={CANVAS_HEIGHT}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="w-full h-28 touch-none cursor-crosshair block"
            />
            {!hasUnsavedStroke && !value && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-gray-400">
                Lukis tandatangan di sini atau klik Muat Naik
              </div>
            )}
            <div className="absolute bottom-2 left-4 right-4 border-b border-gray-200 pointer-events-none" />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-gray-400">
              Sokong tetikus, skrin sentuh, atau gambar PNG/JPG.
            </span>
            <div className="flex items-center gap-2">
              {value && (
                <button
                  type="button"
                  onClick={() => {
                    setHasUnsavedStroke(false);
                    setEditing(false);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800"
                >
                  <Check className="w-3 h-3" />
                  Guna
                </button>
              )}
              <button
                type="button"
                onClick={clearCanvas}
                className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-red-600"
              >
                <Trash2 className="w-3 h-3" />
                Bersihkan
              </button>
            </div>
          </div>
        </div>
      )}

      {uploadError && (
        <p className="text-xs text-red-600 font-medium">{uploadError}</p>
      )}
    </div>
  );
}
