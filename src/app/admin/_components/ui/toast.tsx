"use client";

import { useEffect, useRef } from "react";

// A short message at the bottom of the screen after something is saved.
// The region is always on the page so screen readers announce new messages.
// Success messages close by themselves after 6 seconds; errors stay until closed.
export function Toast({
  message,
  tone = "success",
  onClose,
}: {
  message: string;
  tone?: "success" | "error";
  onClose: () => void;
}) {
  // Kept in a ref so a redraw of the page does not restart the timer.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    if (!message || tone === "error") return;
    const timer = window.setTimeout(() => close.current(), 6000);
    return () => window.clearTimeout(timer);
  }, [message, tone]);

  return (
    <div aria-live={tone === "error" ? "assertive" : "polite"} className="ui-toast-region">
      {message && (
        <div className={`ui-toast ui-toast-${tone}`}>
          <p>{message}</p>
          <button aria-label="Close message" className="ui-toast-close" onClick={onClose} type="button">
            <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 24 24">
              <path d="m7 7 10 10M17 7 7 17" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
