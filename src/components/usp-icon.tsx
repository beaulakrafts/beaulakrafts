import type { ReactNode } from "react";
import type { UspIconId } from "@/lib/content-validation";

// Thin-line drawings: the colour of the surrounding text (mauve), with one darker detail each.
const gold = "var(--gold)";
const drawings: Record<UspIconId, ReactNode> = {
  leaf: (
    <>
      <path d="M6 26C4 14 12 6 27 5c0 15-7 23-18 21" />
      <path d="M5 28C9 20 14 15 20 12" stroke={gold} />
    </>
  ),
  scent: (
    <>
      {[0, 72, 144, 216, 288].map((turn) => (
        <path d="M16 13c-5-3-4-9 0-9.5 4 .5 5 6.5 0 9.5z" key={turn} transform={`rotate(${turn} 16 16)`} />
      ))}
      <circle cx="16" cy="16" r="3" stroke={gold} />
    </>
  ),
  hand: (
    <>
      <path d="M3 19h4l4-2h5a2 2 0 0 1 0 4h-4M16 20.5l8-3.5a2 2 0 0 1 2 3.5L17 26H3" />
      <path d="M17 12.5c-3-2-5-3.8-5-6A2.6 2.6 0 0 1 17 5a2.6 2.6 0 0 1 5 1.5c0 2.200-2 4-5 6z" stroke={gold} />
    </>
  ),
  gift: (
    <>
      <path d="M5 12h22v5H5zM7 17h18v10H7z" />
      <path d="M16 12v15M16 12c-6 0-8-3-6-5s6 1 6 5c0-4 4-7 6-5s0 5-6 5z" stroke={gold} />
    </>
  ),
  flame: (
    <>
      <path d="M16 4c1 6 8 8 8 15a8 8 0 0 1-16 0c0-4 3-5 4-9 2 1 3 3 3 5 2-3 2-7 1-11z" />
      <path d="M16 27c-3 0-4-4 0-7 4 3 3 7 0 7z" stroke={gold} />
    </>
  ),
  heart: (
    <>
      <path d="M16 27C9 22 4 17 4 11.5A6 6 0 0 1 16 9a6 6 0 0 1 12 2.5C28 17 23 22 16 27z" />
      <path d="M8 12a3 3 0 0 1 3-3" stroke={gold} />
    </>
  ),
  drop: (
    <>
      <path d="M16 4c5 7 8 11 8 15a8 8 0 0 1-16 0c0-4 3-8 8-15z" />
      <path d="M12 19a4 4 0 0 0 4 4" stroke={gold} />
    </>
  ),
  star: (
    <>
      <path d="M14 6c1 7 3 9 10 10-7 1-9 3-10 10-1-7-3-9-10-10 7-1 9-3 10-10z" />
      <path d="M25 4v6M22 7h6" stroke={gold} />
    </>
  ),
};

export function UspIcon({ icon }: { icon: UspIconId }) {
  return (
    <svg aria-hidden="true" className="usp-icon" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.25" viewBox="0 0 32 32">
      {drawings[icon]}
    </svg>
  );
}
