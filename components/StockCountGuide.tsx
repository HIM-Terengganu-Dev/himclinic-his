'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export function getStockCountGuideStorageKey(userId?: number | null): string {
  return `himclinic_stock_count_guide_seen_${userId ?? 'anon'}`;
}

export interface StockCountGuideStep {
  id: string;
  section: string;
  title: string;
  description: string;
  target?: string;
  viewMode?: 'form' | 'history';
  placement?: 'auto' | 'top' | 'bottom' | 'left' | 'right';
  fallbackNote?: string;
}

export const STOCK_COUNT_GUIDE_STEPS: StockCountGuideStep[] = [
  {
    id: 'welcome',
    section: 'Overview',
    title: 'Welcome to Stock Count',
    description:
      'This page records physical warehouse audits only and never changes live system stock. Use Next/Back or the Left/Right arrow keys to move around, and press Esc anytime to close.',
  },
  {
    id: 'guide-button',
    section: 'Header',
    title: 'Replay This Guide Anytime',
    description:
      'Click Guide whenever you want a quick refresher on how Stock Count works. It stays available on both the Audit Form and History views.',
    target: 'guide-button',
    viewMode: 'form',
    placement: 'bottom',
  },
  {
    id: 'view-toggle',
    section: 'Header',
    title: 'Switch Between Audit Form & History',
    description:
      'Toggle between filling in a count sheet and reviewing past saved audits. You can switch back and forth anytime without losing saved records.',
    target: 'view-toggle',
    viewMode: 'form',
    placement: 'bottom',
  },
  {
    id: 'new-audit-btn',
    section: 'Header',
    title: 'Start a New Audit',
    description:
      'Click New Audit to clear the current sheet and start a fresh draft. Save any work in progress first before resetting the form.',
    target: 'new-audit-btn',
    viewMode: 'form',
    placement: 'bottom',
  },
  {
    id: 'audit-date-group',
    section: 'Audit Setup',
    title: 'Pick Audit Date & Load EOD Balance',
    description:
      'Choose a date and click Load to pull the end-of-day (23:59:59 GMT+8) warehouse balance. When viewing a saved record, historical protection prevents accidental overwrites when changing dates.',
    target: 'audit-date-group',
    viewMode: 'form',
    placement: 'bottom',
  },
  {
    id: 'metadata-fields',
    section: 'Audit Setup',
    title: 'Auditor Details & Default Location',
    description:
      'Enter the Auditor Name, Location, and an optional Copy No. Click Save Default on your location so future audits pre-fill automatically.',
    target: 'metadata-fields',
    viewMode: 'form',
    placement: 'bottom',
  },
  {
    id: 'include-hidden',
    section: 'Audit Setup',
    title: 'Include Hidden or Dummy SKUs',
    description:
      'Tick this option only when you need to audit hidden or dummy SKUs alongside active inventory. Leave it unchecked for routine warehouse counts.',
    target: 'include-hidden',
    viewMode: 'form',
    placement: 'bottom',
  },
  {
    id: 'kpi-strip',
    section: 'Audit Setup',
    title: 'Live Audit Summary Cards',
    description:
      'Track five live totals as you count: Total SKUs, Counted, Tally, Mismatch, and Remarks Filled. Check them quickly to spot missing counts or variances before saving.',
    target: 'kpi-strip',
    viewMode: 'form',
    placement: 'bottom',
  },
  {
    id: 'search-filters',
    section: 'Table & Counting',
    title: 'Search & Status Filters',
    description:
      'Search by SKU code or product name, or filter rows by All, Pending, Mismatch, or Tally. Filtering only narrows the display and never clears your entered counts.',
    target: 'search-filters',
    viewMode: 'form',
    placement: 'bottom',
  },
  {
    id: 'col-system-qty',
    section: 'Table & Counting',
    title: 'Locked System Quantity',
    description:
      'This read-only column displays the warehouse balance pulled for your selected audit date. It stays locked so every physical count compares against an exact baseline.',
    target: 'col-system-qty',
    viewMode: 'form',
    placement: 'bottom',
  },
  {
    id: 'col-manual-count',
    section: 'Table & Counting',
    title: 'Manual Count Entry',
    description:
      'Type the physical stock counted for each SKU here. Press Enter to jump straight down to the next visible row for faster keyboard entry.',
    target: 'col-manual-count',
    viewMode: 'form',
    placement: 'bottom',
  },
  {
    id: 'tadigra-unit-toggle',
    section: 'Table & Counting',
    title: 'Tadigra 20mg Unit Toggle',
    description:
      'On Tadigra 20mg (tad20/4tab), switch between Strips (÷2) and SKU Unit so loose strips convert automatically to the matching system unit.',
    target: 'tadigra-unit-toggle',
    viewMode: 'form',
    placement: 'bottom',
    fallbackNote:
      'This toggle appears directly on the Tadigra 20mg (tad20/4tab) row when that SKU is visible in the table. Clear your search or filters if you do not see it right now.',
  },
  {
    id: 'col-difference',
    section: 'Table & Counting',
    title: 'Live Variance Highlighting',
    description:
      'Difference updates immediately as Manual Count minus System Quantity. Any row with a mismatch gets a subtle red highlight so variances stand out at a glance.',
    target: 'col-difference',
    viewMode: 'form',
    placement: 'bottom',
  },
  {
    id: 'col-remarks',
    section: 'Table & Counting',
    title: 'Damage, Missing & Recounted Remarks',
    description:
      'Record variance notes under the Damage, Missing, and Recounted sub-columns. Everything typed here appears directly in the exported PDF form.',
    target: 'col-remarks',
    viewMode: 'form',
    placement: 'top',
  },
  {
    id: 'col-remove',
    section: 'Table & Counting',
    title: 'Remove & Restore SKUs',
    description:
      'Remove a SKU if it should be excluded from this audit sheet only. Once removed, a Removed SKUs button appears above the table so you can restore items anytime.',
    target: 'col-remove',
    viewMode: 'form',
    placement: 'left',
  },
  {
    id: 'ai-check-btn',
    section: 'AI Check',
    title: 'AI / Smart Anomaly Check',
    description:
      'Scan database activity for duplicate orders, failed webhooks, stuck orders, manual adjustments, and negative stock—without sending any patient personal data (PII).',
    target: 'ai-check-btn',
    viewMode: 'form',
    placement: 'bottom',
  },
  {
    id: 'checked-by-card',
    section: 'Sign-Off',
    title: 'Checked By Signature',
    description:
      'Draw or upload your signature, confirm your Name, and adjust the auto-filled Date if needed. Click Save as Default so your sign-off details load automatically next time.',
    target: 'checked-by-card',
    viewMode: 'form',
    placement: 'top',
  },
  {
    id: 'verified-by-card',
    section: 'Sign-Off',
    title: 'Verified & Approved By',
    description:
      'Admins and Developers can sign and approve completed audits here. Standard staff accounts see this section as read-only until an Admin reviews the sheet.',
    target: 'verified-by-card',
    viewMode: 'form',
    placement: 'top',
  },
  {
    id: 'action-bar-save',
    section: 'Save & Export',
    title: 'Save Draft, Submit & Approve',
    description:
      'Save Draft to keep working later, Submit Audit when ready for review, or click Verify & Approve (Admin/Dev only) to finalize the audit record.',
    target: 'action-bar-save',
    viewMode: 'form',
    placement: 'top',
  },
  {
    id: 'action-bar-export',
    section: 'Save & Export',
    title: 'Download PDF & Share to WhatsApp',
    description:
      'Download a PDF matching official form HIM-FRM-OP-003 or share a ready-made summary to WhatsApp. After saving, a confirmation banner also provides one-click export shortcuts.',
    target: 'action-bar-export',
    viewMode: 'form',
    placement: 'top',
  },
  {
    id: 'history-panel',
    section: 'History',
    title: 'Browse Saved Audits & Row Actions',
    description:
      'Review past audits, open any record, download its PDF, or share it to WhatsApp. You can delete your own drafts, while Admins can remove any saved record.',
    target: 'history-panel',
    viewMode: 'history',
    placement: 'top',
  },
];

const REMOVED_TRAY_STEP: StockCountGuideStep = {
  id: 'removed-tray-btn',
  section: 'Table & Counting',
  title: 'Restore Removed SKUs',
  description:
    'Open this tray to view every SKU excluded from the current audit. Restore items one by one or click Restore All to bring them back into the sheet.',
  target: 'removed-tray-btn',
  viewMode: 'form',
  placement: 'bottom',
  fallbackNote:
    'This restore tray button appears above the table after you remove at least one SKU from the current audit.',
};

const AI_REPORT_STEP: StockCountGuideStep = {
  id: 'ai-report-panel',
  section: 'AI Check',
  title: 'Anomaly Report Findings',
  description:
    'Review possible causes, recommended checks, and High, Medium, or Info system findings for this scan window before finalizing variances.',
  target: 'ai-report-panel',
  viewMode: 'form',
  placement: 'top',
  fallbackNote:
    'This report panel appears below the table after you run the AI Check Error / Anomaly scan.',
};

const SAVED_BANNER_STEP: StockCountGuideStep = {
  id: 'saved-banner',
  section: 'Save & Export',
  title: 'Post-Save Quick Actions',
  description:
    'After saving, submitting, or approving, use this banner for quick one-click PDF downloads and WhatsApp sharing without scrolling back down.',
  target: 'saved-banner',
  viewMode: 'form',
  placement: 'bottom',
  fallbackNote:
    'This confirmation banner appears right after saving, submitting, or approving an audit.',
};

export interface StockCountGuideProps {
  isOpen: boolean;
  currentViewMode: 'form' | 'history';
  onRequestViewMode: (mode: 'form' | 'history') => void;
  onClose: (markSeen: boolean) => void;
  canApprove: boolean;
  hasRemovedItems: boolean;
  hasAiReport: boolean;
  hasSavedBanner: boolean;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

type PlacementSide = 'top' | 'bottom' | 'left' | 'right' | 'center' | 'dock-br' | 'dock-tc' | 'mobile-top' | 'mobile-bottom';

interface CardPosition {
  placement: PlacementSide;
  style: React.CSSProperties;
  arrowStyle?: React.CSSProperties;
}

const VIEWPORT_MARGIN = 12;
const SPOTLIGHT_PAD = 8;
const SPOTLIGHT_EDGE_MIN = 4;
const CARD_GAP = 14;
const DEFAULT_CARD_WIDTH = 348;
const DEFAULT_CARD_HEIGHT = 216;
const MOBILE_BREAKPOINT = 640;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isScrollableAxis(overflow: string): boolean {
  return overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay';
}

function findScrollableAncestor(el: HTMLElement, axis: 'x' | 'y'): HTMLElement | null {
  let parent = el.parentElement;
  while (parent && parent !== document.body && parent !== document.documentElement) {
    const style = window.getComputedStyle(parent);
    if (axis === 'x') {
      if (isScrollableAxis(style.overflowX) && parent.scrollWidth > parent.clientWidth + 2) {
        return parent;
      }
    } else {
      if (isScrollableAxis(style.overflowY) && parent.scrollHeight > parent.clientHeight + 2) {
        return parent;
      }
    }
    parent = parent.parentElement;
  }
  return null;
}

function isTargetVisible(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') <= 0) {
    return false;
  }
  if (el.getClientRects().length === 0) return false;
  return true;
}

function isPinnedOrStickyInView(el: HTMLElement, rect: DOMRect): boolean {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const fullyInViewport =
    rect.top >= 4 && rect.bottom <= vh - 4 && rect.left >= 4 && rect.right <= vw - 4;
  if (!fullyInViewport) return false;

  let node: HTMLElement | null = el;
  let depth = 0;
  while (node && node !== document.body && depth < 5) {
    const pos = window.getComputedStyle(node).position;
    if (pos === 'fixed' || pos === 'sticky') {
      return true;
    }
    node = node.parentElement;
    depth += 1;
  }
  return false;
}

function scrollTargetIntoView(el: HTMLElement): void {
  const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isMobile = vw < MOBILE_BREAKPOINT;

  // Step 1: Scroll horizontally inside overflow-x containers (e.g., wide tables)
  const hContainer = findScrollableAncestor(el, 'x');
  if (hContainer) {
    const cRect = hContainer.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const outLeft = eRect.left < cRect.left + 16;
    const outRight = eRect.right > cRect.right - 16;
    if (outLeft || outRight) {
      const relativeCenter = eRect.left - cRect.left + hContainer.scrollLeft + eRect.width / 2;
      const targetScrollLeft = Math.max(
        0,
        Math.min(hContainer.scrollWidth - hContainer.clientWidth, relativeCenter - hContainer.clientWidth / 2)
      );
      hContainer.scrollTo({ left: targetScrollLeft, behavior });
    }
  }

  // Step 2: Check vertical visibility before scrolling (skip sticky bars & visible targets)
  const rect = el.getBoundingClientRect();
  if (isPinnedOrStickyInView(el, rect)) {
    return;
  }

  const topComfort = 64;
  const bottomComfort = isMobile ? Math.min(vh * 0.44, 240) : 72;
  const comfortablyVisible =
    rect.top >= topComfort &&
    rect.bottom <= vh - bottomComfort &&
    rect.left >= 8 &&
    rect.right <= vw - 8;

  if (comfortablyVisible) {
    return;
  }

  const isTall = rect.height > vh * 0.62;
  const vContainer = findScrollableAncestor(el, 'y');

  if (vContainer) {
    const cRect = vContainer.getBoundingClientRect();
    const relTop = rect.top - cRect.top + vContainer.scrollTop;
    const desiredOffset = isTall ? 24 : Math.max(24, (vContainer.clientHeight - rect.height) / 2);
    vContainer.scrollTo({ top: Math.max(0, relTop - desiredOffset), behavior });
    return;
  }

  // Window vertical scroll
  const targetDocTop = rect.top + window.scrollY;
  let desiredTopInViewport: number;
  if (isTall) {
    desiredTopInViewport = 24;
  } else if (isMobile) {
    // Keep target comfortably in the upper half so bottom mobile card doesn't cover it
    desiredTopInViewport = Math.max(24, Math.min(96, (vh * 0.5 - rect.height) / 2));
  } else {
    desiredTopInViewport = Math.max(56, (vh - rect.height) / 2);
  }

  const maxScrollY = Math.max(0, document.documentElement.scrollHeight - vh);
  const nextScrollY = Math.max(0, Math.min(maxScrollY, targetDocTop - desiredTopInViewport));
  window.scrollTo({ top: nextScrollY, behavior });
}

function measureSpotlightRect(el: HTMLElement): SpotlightRect | null {
  if (!isTargetVisible(el)) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rect = el.getBoundingClientRect();

  let visLeft = rect.left;
  let visTop = rect.top;
  let visRight = rect.right;
  let visBottom = rect.bottom;

  // Clip against scrollable horizontal containers so off-screen table columns don't bleed past container edge
  const hContainer = findScrollableAncestor(el, 'x');
  if (hContainer) {
    const cRect = hContainer.getBoundingClientRect();
    const clippedLeft = Math.max(visLeft, cRect.left);
    const clippedRight = Math.min(visRight, cRect.right);
    if (clippedRight - clippedLeft >= 8) {
      visLeft = clippedLeft;
      visRight = clippedRight;
    }
  }

  const left = Math.max(SPOTLIGHT_EDGE_MIN, visLeft - SPOTLIGHT_PAD);
  const top = Math.max(SPOTLIGHT_EDGE_MIN, visTop - SPOTLIGHT_PAD);
  const right = Math.min(vw - SPOTLIGHT_EDGE_MIN, visRight + SPOTLIGHT_PAD);
  const bottom = Math.min(vh - SPOTLIGHT_EDGE_MIN, visBottom + SPOTLIGHT_PAD);

  const width = right - left;
  const height = bottom - top;
  if (width < 4 || height < 4) return null;

  return { top, left, width, height };
}

function computeCardPosition(
  spotlight: SpotlightRect | null,
  preferred: StockCountGuideStep['placement'],
  measuredWidth: number,
  measuredHeight: number
): CardPosition {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;

  // Centered modal for Welcome or missing/conditional targets
  if (!spotlight) {
    const maxW = Math.min(400, vw - VIEWPORT_MARGIN * 2);
    return {
      placement: 'center',
      style: {
        position: 'fixed',
        left: '50%',
        top: '50%',
        transform: 'translate(-50%, -50%)',
        width: `${maxW}px`,
        maxWidth: `calc(100vw - ${VIEWPORT_MARGIN * 2}px)`,
        maxHeight: `calc(100dvh - ${VIEWPORT_MARGIN * 2}px)`,
      },
    };
  }

  // Mobile (< 640px): dock cleanly at bottom or top half opposite the target
  if (vw < MOBILE_BREAKPOINT) {
    const targetMidY = spotlight.top + spotlight.height / 2;
    const dockTop = targetMidY > vh * 0.52;
    const maxH = vh < 460 ? `min(72dvh, calc(100dvh - ${VIEWPORT_MARGIN * 2}px))` : `min(48dvh, calc(100dvh - ${VIEWPORT_MARGIN * 2}px))`;

    return {
      placement: dockTop ? 'mobile-top' : 'mobile-bottom',
      style: {
        position: 'fixed',
        left: `max(${VIEWPORT_MARGIN}px, env(safe-area-inset-left))`,
        right: `max(${VIEWPORT_MARGIN}px, env(safe-area-inset-right))`,
        ...(dockTop
          ? { top: `max(${VIEWPORT_MARGIN}px, env(safe-area-inset-top))` }
          : { bottom: `max(${VIEWPORT_MARGIN}px, env(safe-area-inset-bottom))` }),
        maxHeight: maxH,
      },
    };
  }

  // Desktop / Tablet (>= 640px)
  const cardW = Math.min(360, vw - VIEWPORT_MARGIN * 2, Math.max(260, measuredWidth || DEFAULT_CARD_WIDTH));
  const maxCardH = vh - VIEWPORT_MARGIN * 2;
  const cardH = Math.min(maxCardH, Math.max(140, measuredHeight || DEFAULT_CARD_HEIGHT));

  const space = {
    bottom: vh - (spotlight.top + spotlight.height) - CARD_GAP - VIEWPORT_MARGIN,
    top: spotlight.top - CARD_GAP - VIEWPORT_MARGIN,
    right: vw - (spotlight.left + spotlight.width) - CARD_GAP - VIEWPORT_MARGIN,
    left: spotlight.left - CARD_GAP - VIEWPORT_MARGIN,
  };

  const fits: Record<'bottom' | 'top' | 'right' | 'left', boolean> = {
    bottom: space.bottom >= cardH,
    top: space.top >= cardH,
    right: space.right >= cardW,
    left: space.left >= cardW,
  };

  const spotCenterX = spotlight.left + spotlight.width / 2;
  const spotCenterY = spotlight.top + spotlight.height / 2;

  let chosen: 'bottom' | 'top' | 'right' | 'left' | null = null;

  if (preferred && preferred !== 'auto' && fits[preferred]) {
    chosen = preferred;
  } else {
    const candidates: Array<{ side: 'bottom' | 'top' | 'right' | 'left'; score: number }> = [
      { side: 'bottom', score: fits.bottom ? space.bottom / cardH + 0.08 : -1 },
      { side: 'top', score: fits.top ? space.top / cardH + 0.05 : -1 },
      { side: 'right', score: fits.right ? space.right / cardW + 0.02 : -1 },
      { side: 'left', score: fits.left ? space.left / cardW : -1 },
    ];
    candidates.sort((a, b) => b.score - a.score);
    if (candidates[0].score >= 0) {
      chosen = candidates[0].side;
    }
  }

  // Fallback when spotlight covers almost the whole viewport so no side fits cleanly
  if (!chosen) {
    const avoidBottomRight =
      spotlight.left + spotlight.width > vw * 0.72 &&
      spotlight.top + spotlight.height > vh * 0.72 &&
      spotlight.top > vh * 0.45;
    if (avoidBottomRight) {
      const left = Math.max(VIEWPORT_MARGIN, Math.min(vw - cardW - VIEWPORT_MARGIN, (vw - cardW) / 2));
      return {
        placement: 'dock-tc',
        style: {
          position: 'fixed',
          left: `${Math.round(left)}px`,
          top: `${VIEWPORT_MARGIN}px`,
          width: `${Math.round(cardW)}px`,
          maxWidth: `calc(100vw - ${VIEWPORT_MARGIN * 2}px)`,
          maxHeight: `calc(100dvh - ${VIEWPORT_MARGIN * 2}px)`,
        },
      };
    }

    const left = Math.max(VIEWPORT_MARGIN, vw - cardW - VIEWPORT_MARGIN);
    const top = Math.max(VIEWPORT_MARGIN, vh - cardH - VIEWPORT_MARGIN);
    return {
      placement: 'dock-br',
      style: {
        position: 'fixed',
        left: `${Math.round(left)}px`,
        top: `${Math.round(top)}px`,
        width: `${Math.round(cardW)}px`,
        maxWidth: `calc(100vw - ${VIEWPORT_MARGIN * 2}px)`,
        maxHeight: `calc(100dvh - ${VIEWPORT_MARGIN * 2}px)`,
      },
    };
  }

  const arrowClampX = (rawX: number) => Math.max(20, Math.min(cardW - 20, rawX));
  const arrowClampY = (rawY: number) => Math.max(20, Math.min(cardH - 20, rawY));

  let left = VIEWPORT_MARGIN;
  let top = VIEWPORT_MARGIN;
  let arrowStyle: React.CSSProperties | undefined;

  if (chosen === 'bottom') {
    left = Math.max(VIEWPORT_MARGIN, Math.min(vw - cardW - VIEWPORT_MARGIN, spotCenterX - cardW / 2));
    top = Math.max(VIEWPORT_MARGIN, Math.min(vh - cardH - VIEWPORT_MARGIN, spotlight.top + spotlight.height + CARD_GAP));
    arrowStyle = {
      position: 'absolute',
      top: '-5px',
      left: `${Math.round(arrowClampX(spotCenterX - left) - 5)}px`,
      width: '10px',
      height: '10px',
      transform: 'rotate(45deg)',
      backgroundColor: '#ffffff',
      borderTop: '1px solid #e2e8f0',
      borderLeft: '1px solid #e2e8f0',
      zIndex: 20,
    };
  } else if (chosen === 'top') {
    left = Math.max(VIEWPORT_MARGIN, Math.min(vw - cardW - VIEWPORT_MARGIN, spotCenterX - cardW / 2));
    top = Math.max(VIEWPORT_MARGIN, Math.min(vh - cardH - VIEWPORT_MARGIN, spotlight.top - CARD_GAP - cardH));
    arrowStyle = {
      position: 'absolute',
      bottom: '-5px',
      left: `${Math.round(arrowClampX(spotCenterX - left) - 5)}px`,
      width: '10px',
      height: '10px',
      transform: 'rotate(45deg)',
      backgroundColor: '#ffffff',
      borderBottom: '1px solid #e2e8f0',
      borderRight: '1px solid #e2e8f0',
      zIndex: 20,
    };
  } else if (chosen === 'right') {
    left = Math.max(VIEWPORT_MARGIN, Math.min(vw - cardW - VIEWPORT_MARGIN, spotlight.left + spotlight.width + CARD_GAP));
    top = Math.max(VIEWPORT_MARGIN, Math.min(vh - cardH - VIEWPORT_MARGIN, spotCenterY - cardH / 2));
    arrowStyle = {
      position: 'absolute',
      left: '-5px',
      top: `${Math.round(arrowClampY(spotCenterY - top) - 5)}px`,
      width: '10px',
      height: '10px',
      transform: 'rotate(45deg)',
      backgroundColor: '#ffffff',
      borderBottom: '1px solid #e2e8f0',
      borderLeft: '1px solid #e2e8f0',
      zIndex: 20,
    };
  } else {
    left = Math.max(VIEWPORT_MARGIN, Math.min(vw - cardW - VIEWPORT_MARGIN, spotlight.left - CARD_GAP - cardW));
    top = Math.max(VIEWPORT_MARGIN, Math.min(vh - cardH - VIEWPORT_MARGIN, spotCenterY - cardH / 2));
    arrowStyle = {
      position: 'absolute',
      right: '-5px',
      top: `${Math.round(arrowClampY(spotCenterY - top) - 5)}px`,
      width: '10px',
      height: '10px',
      transform: 'rotate(45deg)',
      backgroundColor: '#ffffff',
      borderTop: '1px solid #e2e8f0',
      borderRight: '1px solid #e2e8f0',
      zIndex: 20,
    };
  }

  return {
    placement: chosen,
    style: {
      position: 'fixed',
      left: `${Math.round(left)}px`,
      top: `${Math.round(top)}px`,
      width: `${Math.round(cardW)}px`,
      maxWidth: `calc(100vw - ${VIEWPORT_MARGIN * 2}px)`,
      maxHeight: `calc(100dvh - ${VIEWPORT_MARGIN * 2}px)`,
    },
    arrowStyle,
  };
}

export default function StockCountGuide({
  isOpen,
  currentViewMode,
  onRequestViewMode,
  onClose,
  canApprove,
  hasRemovedItems,
  hasAiReport,
  hasSavedBanner,
}: StockCountGuideProps) {
  const [mounted, setMounted] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [spotlight, setSpotlight] = useState<SpotlightRect | null>(null);
  const [targetMissing, setTargetMissing] = useState(false);
  const [isSettlingView, setIsSettlingView] = useState(false);
  const [cardSize, setCardSize] = useState({ width: DEFAULT_CARD_WIDTH, height: DEFAULT_CARD_HEIGHT });
  const [viewportTick, setViewportTick] = useState(0);

  const maskId = useId().replace(/:/g, '');
  const titleId = useId();
  const descId = useId();

  const cardRef = useRef<HTMLDivElement | null>(null);
  const switchedToHistoryRef = useRef(false);
  const wasOpenRef = useRef(false);
  const onRequestViewModeRef = useRef(onRequestViewMode);
  const onCloseRef = useRef(onClose);
  const currentViewModeRef = useRef(currentViewMode);

  onRequestViewModeRef.current = onRequestViewMode;
  onCloseRef.current = onClose;
  currentViewModeRef.current = currentViewMode;

  useEffect(() => {
    setMounted(true);
  }, []);

  const steps = useMemo<StockCountGuideStep[]>(() => {
    const list: StockCountGuideStep[] = [];
    for (const step of STOCK_COUNT_GUIDE_STEPS) {
      if (step.id === 'verified-by-card') {
        list.push({
          ...step,
          description: canApprove
            ? 'Because you have Admin or Developer access, you can draw or upload your verifier signature, confirm the date, and approve completed audits here.'
            : 'This verifier section is read-only for standard staff accounts. Once you submit the audit, an Admin or Developer will sign and approve it here.',
        });
      } else {
        list.push(step);
      }

      if (step.id === 'col-remove' && hasRemovedItems) {
        list.push(REMOVED_TRAY_STEP);
      }
      if (step.id === 'ai-check-btn' && hasAiReport) {
        list.push(AI_REPORT_STEP);
      }
      if (step.id === 'action-bar-export' && hasSavedBanner) {
        list.push(SAVED_BANNER_STEP);
      }
    }
    return list;
  }, [canApprove, hasRemovedItems, hasAiReport, hasSavedBanner]);

  const clampedIndex = Math.min(Math.max(0, stepIndex), Math.max(0, steps.length - 1));
  const currentStep = steps[clampedIndex] ?? steps[0];
  const isFirst = clampedIndex === 0;
  const isLast = clampedIndex === steps.length - 1;
  const progress = steps.length > 0 ? (clampedIndex + 1) / steps.length : 1;

  // Reset step to 0 when newly opened; restore form view if unmounted or closed after switching to history
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setStepIndex(0);
      setSpotlight(null);
      setTargetMissing(false);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (switchedToHistoryRef.current) {
        switchedToHistoryRef.current = false;
        onRequestViewModeRef.current('form');
      }
    };
  }, []);

  const handleCloseGuide = useCallback((markSeen: boolean) => {
    if (switchedToHistoryRef.current) {
      switchedToHistoryRef.current = false;
      onRequestViewModeRef.current('form');
    }
    onCloseRef.current(markSeen);
  }, []);

  const handleNext = useCallback(() => {
    if (isLast) {
      handleCloseGuide(true);
      return;
    }
    setStepIndex((prev) => Math.min(steps.length - 1, prev + 1));
  }, [handleCloseGuide, isLast, steps.length]);

  const handleBack = useCallback(() => {
    setStepIndex((prev) => Math.max(0, prev - 1));
  }, []);

  // Move focus softly onto the dialog when opening
  useEffect(() => {
    if (!isOpen || !mounted) return;
    const raf = window.requestAnimationFrame(() => {
      cardRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen, mounted]);

  // Keyboard navigation: Esc closes, ArrowRight advances, ArrowLeft goes back
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        handleCloseGuide(true);
      } else if (event.key === 'ArrowRight') {
        if (!isLast) {
          event.preventDefault();
          handleNext();
        }
      } else if (event.key === 'ArrowLeft') {
        if (!isFirst) {
          event.preventDefault();
          handleBack();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleBack, handleCloseGuide, handleNext, isFirst, isLast, isOpen]);

  // Track rendered popover size accurately so viewport clamping matches real dimensions
  useEffect(() => {
    if (!isOpen || !mounted) return;
    const card = cardRef.current;
    if (!card) return;

    const updateSize = () => {
      const rect = card.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCardSize((prev) => {
          if (Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.height - rect.height) < 1) {
            return prev;
          }
          return { width: rect.width, height: rect.height };
        });
      }
    };

    updateSize();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateSize);
    ro.observe(card);
    return () => ro.disconnect();
  }, [isOpen, mounted, clampedIndex, targetMissing, isSettlingView]);

  // Switch viewMode if required by step, scroll target cleanly into view, and track measurements
  useEffect(() => {
    if (!isOpen || !mounted || !currentStep) return;

    // Request view switch if needed
    if (currentStep.viewMode && currentStep.viewMode !== currentViewMode) {
      setIsSettlingView(true);
      setSpotlight(null);
      setTargetMissing(false);
      if (currentStep.viewMode === 'history') {
        switchedToHistoryRef.current = true;
      } else {
        switchedToHistoryRef.current = false;
      }
      onRequestViewModeRef.current(currentStep.viewMode);
      return;
    }

    setIsSettlingView(false);

    if (!currentStep.target) {
      setSpotlight(null);
      setTargetMissing(false);
      return;
    }

    const selector = `[data-tour="${currentStep.target}"]`;
    let targetEl: HTMLElement | null = null;
    let rafId: number | null = null;
    let targetObserver: ResizeObserver | null = null;
    let didAttemptScroll = false;

    const measure = (allowMissingState: boolean) => {
      const el = document.querySelector<HTMLElement>(selector);
      if (!el || !isTargetVisible(el)) {
        setSpotlight(null);
        if (allowMissingState) {
          setTargetMissing(true);
        }
        return;
      }

      if (el !== targetEl) {
        if (targetObserver) targetObserver.disconnect();
        targetEl = el;
        if (typeof ResizeObserver !== 'undefined') {
          targetObserver = new ResizeObserver(() => scheduleMeasure(false));
          targetObserver.observe(el);
        }
      }

      if (!didAttemptScroll) {
        didAttemptScroll = true;
        scrollTargetIntoView(el);
      }

      const nextRect = measureSpotlightRect(el);
      if (nextRect) {
        setTargetMissing(false);
        setSpotlight(nextRect);
      } else if (allowMissingState) {
        setSpotlight(null);
        setTargetMissing(true);
      }
    };

    const scheduleMeasure = (allowMissingState = false) => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        setViewportTick((n) => n + 1);
        measure(allowMissingState);
      });
    };

    // Initial pass + short settle timers for smooth scrolling and view transitions
    measure(false);
    const t80 = window.setTimeout(() => measure(false), 80);
    const t260 = window.setTimeout(() => measure(false), 260);
    const t450 = window.setTimeout(() => measure(true), 450);

    const onScrollOrResize = () => scheduleMeasure(false);
    window.addEventListener('scroll', onScrollOrResize, { capture: true, passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });
    window.visualViewport?.addEventListener('resize', onScrollOrResize);
    window.visualViewport?.addEventListener('scroll', onScrollOrResize);

    return () => {
      window.clearTimeout(t80);
      window.clearTimeout(t260);
      window.clearTimeout(t450);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (targetObserver) targetObserver.disconnect();
      window.removeEventListener('scroll', onScrollOrResize, { capture: true });
      window.removeEventListener('resize', onScrollOrResize);
      window.visualViewport?.removeEventListener('resize', onScrollOrResize);
      window.visualViewport?.removeEventListener('scroll', onScrollOrResize);
    };
  }, [isOpen, mounted, currentStep, currentViewMode]);

  // Re-evaluate position cleanly on viewport tick
  const cardPosition = useMemo(() => {
    void viewportTick;
    return computeCardPosition(spotlight, currentStep?.placement, cardSize.width, cardSize.height);
  }, [spotlight, currentStep?.placement, cardSize.width, cardSize.height, viewportTick]);

  if (!isOpen || !mounted || !currentStep) {
    return null;
  }

  const showFallbackNote = Boolean(currentStep.target && currentStep.fallbackNote && targetMissing && !isSettlingView);

  return createPortal(
    <div
      className="fixed inset-0 z-[100] pointer-events-none"
      aria-live="polite"
    >
      {/* Click-blocking scrim layer with crisp rounded SVG mask cutout */}
      <div className="fixed inset-0 pointer-events-auto">
        <svg className="block size-full" aria-hidden="true">
          <defs>
            <mask id={maskId}>
              <rect x="0" y="0" width="100%" height="100%" fill="#ffffff" />
              {spotlight ? (
                <rect
                  x={spotlight.left}
                  y={spotlight.top}
                  width={spotlight.width}
                  height={spotlight.height}
                  rx={12}
                  ry={12}
                  fill="#000000"
                />
              ) : null}
            </mask>
          </defs>
          <rect
            x="0"
            y="0"
            width="100%"
            height="100%"
            fill="rgba(15, 23, 42, 0.58)"
            mask={`url(#${maskId})`}
          />
        </svg>
      </div>

      {/* Subtle animated blue spotlight border ring */}
      {spotlight ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-xl border-2 border-blue-400 ring-4 ring-blue-500/20 motion-safe:animate-pulse"
          style={{
            top: `${spotlight.top}px`,
            left: `${spotlight.left}px`,
            width: `${spotlight.width}px`,
            height: `${spotlight.height}px`,
            animationDuration: '2.4s',
          }}
        />
      ) : null}

      {/* Popover / modal card */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        style={cardPosition.style}
        className="pointer-events-auto flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl outline-none"
      >
        {cardPosition.arrowStyle ? (
          <div aria-hidden="true" style={cardPosition.arrowStyle} />
        ) : null}

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[15px]">
          {/* Internally scrollable body for short viewports (e.g. landscape mobile) */}
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3 pt-3.5 sm:px-5 sm:pb-4 sm:pt-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-full border border-blue-200/80 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700">
                  {currentStep.section}
                </span>
                <span className="text-xs font-medium text-slate-500 tabular-nums">
                  {clampedIndex + 1} / {steps.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleCloseGuide(true)}
                aria-label="Close guide"
                className="-mr-1 -mt-1 inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-4"
                  aria-hidden="true"
                >
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>

            {/* Smooth GPU-composited progress bar */}
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full w-full rounded-full bg-blue-600 motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out"
                style={{
                  transform: `scaleX(${progress})`,
                  transformOrigin: 'left center',
                }}
              />
            </div>

            <h2
              id={titleId}
              className="mt-3 text-balance text-base font-semibold leading-snug text-slate-900"
            >
              {currentStep.title}
            </h2>
            <p
              id={descId}
              className="mt-1.5 text-pretty text-sm leading-relaxed text-slate-600"
            >
              {currentStep.description}
            </p>

            {showFallbackNote ? (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200/80 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="mt-0.5 size-3.5 shrink-0 text-amber-600"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="10" />
                  <path d="M12 16v-4" />
                  <path d="M12 8h.01" />
                </svg>
                <span>{currentStep.fallbackNote}</span>
              </div>
            ) : null}

            {isSettlingView ? (
              <p className="mt-2.5 text-xs font-medium text-slate-400">
                Switching view...
              </p>
            ) : null}
          </div>

          {/* Footer controls */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-slate-100 bg-white px-4 py-2.5 sm:px-5 sm:py-3">
            <button
              type="button"
              onClick={() => handleCloseGuide(true)}
              className="rounded-lg px-2 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              {isFirst ? 'Skip Tour' : 'Skip'}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleBack}
                disabled={isFirst}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-3.5"
                  aria-hidden="true"
                >
                  <path d="m15 18-6-6 6-6" />
                </svg>
                Back
              </button>
              <button
                type="button"
                onClick={handleNext}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1"
              >
                {isLast ? 'Finish' : 'Next'}
                {!isLast ? (
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="size-3.5"
                    aria-hidden="true"
                  >
                    <path d="m9 18 6-6-6-6" />
                  </svg>
                ) : null}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
