'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { signOut } from 'next-auth/react';
import { Clock } from 'lucide-react';

const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
const WARNING_THRESHOLD_MS = 28 * 60 * 1000; // 28 minutes (2-min warning)
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'scroll', 'touchstart'] as const;

export default function IdleTimeoutGuard() {
  const [showWarning, setShowWarning] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(120);
  const showWarningRef = useRef<boolean>(false);
  const lastActivityRef = useRef<number>(Date.now());
  const warningTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const logoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearAllTimers = useCallback(() => {
    if (warningTimerRef.current) clearTimeout(warningTimerRef.current);
    if (logoutTimerRef.current) clearTimeout(logoutTimerRef.current);
    if (countdownRef.current) clearInterval(countdownRef.current);
    warningTimerRef.current = null;
    logoutTimerRef.current = null;
    countdownRef.current = null;
  }, []);

  const scheduleTimers = useCallback(() => {
    clearAllTimers();
    showWarningRef.current = false;
    lastActivityRef.current = Date.now();

    warningTimerRef.current = setTimeout(() => {
      showWarningRef.current = true;
      setShowWarning(true);
      setSecondsLeft(Math.ceil((IDLE_TIMEOUT_MS - WARNING_THRESHOLD_MS) / 1000));

      countdownRef.current = setInterval(() => {
        const elapsed = Date.now() - lastActivityRef.current;
        const remaining = Math.max(0, Math.ceil((IDLE_TIMEOUT_MS - elapsed) / 1000));
        setSecondsLeft(remaining);
      }, 1000);
    }, WARNING_THRESHOLD_MS);

    logoutTimerRef.current = setTimeout(() => {
      clearAllTimers();
      signOut({ callbackUrl: '/v2' });
    }, IDLE_TIMEOUT_MS);
  }, [clearAllTimers]);

  const handleStaySignedIn = useCallback(() => {
    showWarningRef.current = false;
    setShowWarning(false);
    scheduleTimers();
  }, [scheduleTimers]);

  useEffect(() => {
    scheduleTimers();

    const onActivity = () => {
      // Once the warning banner is shown, require explicit button click
      if (showWarningRef.current) return;
      // Throttle timer resets so scrolling/pointermove stays lightweight
      if (Date.now() - lastActivityRef.current < 10_000) return;
      scheduleTimers();
    };

    ACTIVITY_EVENTS.forEach((event) => {
      window.addEventListener(event, onActivity, { passive: true });
    });

    return () => {
      clearAllTimers();
      ACTIVITY_EVENTS.forEach((event) => {
        window.removeEventListener(event, onActivity);
      });
    };
  }, [scheduleTimers, clearAllTimers]);

  if (!showWarning) return null;

  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;
  const countdownText = `${mins}:${secs.toString().padStart(2, '0')}`;

  return (
    <div
      role="alertdialog"
      aria-live="assertive"
      aria-label="Session timeout warning"
      className="fixed bottom-20 left-3 right-3 z-50 md:bottom-6 md:left-auto md:right-6 md:max-w-md"
    >
      <div className="rounded-2xl border-2 border-[#111111] bg-[#FFFFFF] p-4 shadow-lg">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FCC522] text-[#111111]">
            <Clock className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-[#111111]">
              Are you still there?
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#111111]">
              You will be signed out in <span className="font-bold tabular-nums">{countdownText}</span> due to inactivity.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleStaySignedIn}
                className="min-h-[40px] rounded-xl bg-[#111111] px-4 py-2 text-xs font-semibold text-[#FFFFFF] transition-opacity hover:opacity-90"
              >
                Stay Signed In
              </button>
              <button
                type="button"
                onClick={() => signOut({ callbackUrl: '/v2' })}
                className="min-h-[40px] rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-4 py-2 text-xs font-semibold text-[#111111] transition-colors hover:bg-[#F7F7F5]"
              >
                Sign Out Now
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
