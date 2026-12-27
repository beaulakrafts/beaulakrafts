"use client";

import { useSyncExternalStore } from "react";
import {
  WISHLIST_CHANGE_EVENT,
  parseSaved,
  readSavedRaw,
  toggleSaved,
  writeSaved,
} from "@/lib/wishlist";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(WISHLIST_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(WISHLIST_CHANGE_EVENT, onChange);
  };
}

// The raw stored text is the snapshot, so React sees a stable value between changes.
// On the server, and before the page has loaded, nothing is saved.
export function useSaved() {
  const raw = useSyncExternalStore(subscribe, readSavedRaw, () => null);
  const ids = parseSaved(raw);
  return {
    ids,
    isSaved: (productId: string) => ids.includes(productId.toLowerCase()),
    toggle: (productId: string) => writeSaved(toggleSaved(parseSaved(readSavedRaw()), productId)),
    remove: (productId: string) =>
      writeSaved(parseSaved(readSavedRaw()).filter((id) => id !== productId.toLowerCase())),
  };
}
