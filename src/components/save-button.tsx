"use client";

import { HeartIcon } from "@/components/icons";
import { useSaved } from "@/components/use-saved";

// The heart on product cards and product pages. "withText" adds a visible label.
export function SaveButton({
  productId,
  name,
  withText = false,
}: {
  productId: string;
  name: string;
  withText?: boolean;
}) {
  const { isSaved, toggle } = useSaved();
  const saved = isSaved(productId);
  return (
    <button
      aria-label={withText ? undefined : `${saved ? "Remove" : "Save"} ${name}${saved ? " from saved items" : ""}`}
      aria-pressed={saved}
      className={withText ? "save-button save-button-text" : "save-button"}
      onClick={() => toggle(productId)}
      type="button"
    >
      <HeartIcon className="save-icon" filled={saved} />
      {withText && <span>{saved ? "Saved" : "Save for later"}</span>}
    </button>
  );
}
