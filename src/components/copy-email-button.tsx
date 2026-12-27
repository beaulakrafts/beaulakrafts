"use client";

import { useEffect, useState } from "react";

// A tiny copy icon raised beside the email address, for visitors whose computer
// opens an unexpected mail app. After a tap it reads "Copied" for two seconds.
// Hidden where the browser cannot copy.
export function CopyEmailButton({ email }: { email: string }) {
  const [canCopy, setCanCopy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setCanCopy(Boolean(navigator.clipboard?.writeText)), 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (!canCopy) return null;
  return (
    <>
      <button
        aria-label={`Copy email address ${email}`}
        className={copied ? "copy-email-button is-copied" : "copy-email-button"}
        onClick={() => {
          navigator.clipboard.writeText(email).then(() => setCopied(true), () => setCanCopy(false));
        }}
        title="Copy email address"
        type="button"
      >
        {copied ? (
          <span aria-hidden="true">Copied</span>
        ) : (
          <svg aria-hidden="true" fill="none" viewBox="0 0 24 24">
            <rect height="12" rx="2" stroke="currentColor" strokeWidth="1.8" width="11" x="9" y="9" />
            <path d="M5 15V6a2 2 0 0 1 2-2h8" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
          </svg>
        )}
      </button>
      <span aria-live="polite" className="sr-only">
        {copied ? "Email address copied" : ""}
      </span>
    </>
  );
}
