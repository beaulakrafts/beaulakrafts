"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { dismissCookieNotice } from "@/lib/cookie-notice";

// The site has only essential cookies, and visits are counted without any, so there is
// nothing to accept or refuse. Adding a tool that uses cookies or marketing needs a real
// choice here before anything loads.
export function CookieNotice({ text }: { text: string }) {
  const [closed, setClosed] = useState(false);
  const notice = useRef<HTMLElement>(null);

  useEffect(() => {
    // Keyboard and screen reader users start here, unless they are already busy elsewhere.
    if (document.activeElement === document.body) notice.current?.focus({ preventScroll: true });
  }, []);

  if (closed) return null;
  return (
    <section aria-label="Cookie notice" className="cookie-notice" ref={notice} tabIndex={-1}>
      <p>
        {text} <Link href="/policies/privacy">Read our Privacy Policy</Link>
      </p>
      <form action={dismissCookieNotice} onSubmit={() => setClosed(true)}>
        <button className="button button-dark" type="submit">OK</button>
      </form>
    </section>
  );
}
