"use client";

import { useEffect, useState } from "react";

// A small Copy button beside the email address, for visitors whose computer
// opens an unexpected mail app. Hidden where the browser cannot copy.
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
        className="copy-email-button"
        onClick={() => {
          navigator.clipboard.writeText(email).then(() => setCopied(true), () => setCanCopy(false));
        }}
        type="button"
      >
        {copied ? "Copied" : "Copy"}
      </button>
      <span aria-live="polite" className="sr-only">
        {copied ? "Email address copied" : ""}
      </span>
    </>
  );
}
