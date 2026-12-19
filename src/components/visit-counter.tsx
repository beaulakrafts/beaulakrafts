"use client";

import { useEffect } from "react";
import { VISIT_COUNTER_TOKEN, countsVisit } from "@/lib/visit-counter";

// Counts visits without cookies. Decided once, for the page a visit starts on: the counter
// can read that first address, so it must never load after starting on a private page.
export function VisitCounter() {
  useEffect(() => {
    if (!VISIT_COUNTER_TOKEN || !countsVisit(location.hostname, location.pathname)) return;
    if (document.querySelector("script[data-cf-beacon]")) return;
    const script = document.createElement("script");
    script.type = "module";
    script.src = "https://static.cloudflareinsights.com/beacon.min.js";
    script.dataset.cfBeacon = JSON.stringify({ token: VISIT_COUNTER_TOKEN });
    document.body.append(script);
  }, []);
  return null;
}
