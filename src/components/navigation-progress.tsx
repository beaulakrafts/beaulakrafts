"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

// Pages are rendered on request, so a tap can take a moment to show the next
// page. This bar appears straight away so the tap is visibly acknowledged.
export function NavigationProgress() {
  const pathname = usePathname();
  const [leaving, setLeaving] = useState<string | null>(null);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a");
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      setLeaving(window.location.pathname);
    }
    // Returning with the browser's back button can restore the page as it was left.
    const reset = () => setLeaving(null);
    document.addEventListener("click", onClick);
    window.addEventListener("pageshow", reset);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener("pageshow", reset);
    };
  }, []);

  if (leaving === null || leaving !== pathname) return null;
  return (
    <div className="navigation-progress" role="status">
      <span className="sr-only">Loading page…</span>
    </div>
  );
}
