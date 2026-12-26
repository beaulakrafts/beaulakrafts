import Link from "next/link";
import { isValidElement, type ReactNode } from "react";

// Shown in place of a list or table that has nothing in it yet.
// The action is a link, or a ready-made button for pages that act in place.
export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: { href: string; label: string } | ReactNode;
}) {
  return (
    <div className="ui-empty">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {isValidElement(action)
        ? action
        : action && typeof action === "object" && "href" in action && (
          <Link className="ui-button" href={action.href}>
            {action.label}
          </Link>
        )}
    </div>
  );
}
