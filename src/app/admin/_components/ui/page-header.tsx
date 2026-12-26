import Link from "next/link";
import { isValidElement, type ReactNode } from "react";

// Page title with at most one main button. The main button is a link, or a
// ready-made amber button for pages that act without leaving the page.
// Outlined buttons can sit beside it in `secondary`.
export function PageHeader({
  title,
  description,
  back,
  action,
  secondary,
  children,
}: {
  title: string;
  description?: ReactNode;
  back?: { href: string; label: string };
  action?: { href: string; label: string } | ReactNode;
  secondary?: ReactNode;
  children?: ReactNode;
}) {
  const main = isValidElement(action)
    ? action
    : action && typeof action === "object" && "href" in action
      ? (
        <Link className="ui-button ui-button-primary" href={action.href}>
          {action.label}
        </Link>
      )
      : null;
  return (
    <header className="ui-page-header">
      <div className="ui-page-header-text">
        {back && (
          <Link className="ui-back-link" href={back.href}>
            <span aria-hidden="true">←</span> {back.label}
          </Link>
        )}
        <h1>{title}</h1>
        {description && <p className="ui-page-header-description">{description}</p>}
        {children}
      </div>
      {(main || secondary) && (
        <div className="ui-page-header-actions">
          {secondary}
          {main}
        </div>
      )}
    </header>
  );
}
