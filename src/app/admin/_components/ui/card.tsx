import type { ReactNode } from "react";

// White box with a thin border. The title, when given, names the section.
export function Card({
  id,
  title,
  description,
  actions,
  children,
}: {
  id?: string;
  title?: string;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const headingId = id && title ? `${id}-title` : undefined;
  return (
    <section
      aria-label={title && !headingId ? title : undefined}
      aria-labelledby={headingId}
      className="ui-card"
      id={id}
    >
      {(title || actions) && (
        <div className="ui-card-header">
          <div className="ui-card-heading">
            {title && <h2 id={headingId}>{title}</h2>}
            {description && <p className="ui-card-description">{description}</p>}
          </div>
          {actions && <div className="ui-card-actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
