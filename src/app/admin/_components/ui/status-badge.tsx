import type { ReactNode } from "react";

// success: done · info: needs you · warning: waiting · critical: a problem · neutral: closed
export type StatusTone = "success" | "info" | "warning" | "critical" | "neutral";

export function StatusBadge({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return <span className={`ui-badge ui-badge-${tone}`}>{children}</span>;
}
