import Link from "next/link";

// A row of links to views of the same page, such as order lists by status.
// They are ordinary links, so each view has its own address.
export function Tabs({
  label,
  items,
}: {
  label: string;
  items: { label: string; href: string; current: boolean; count?: number }[];
}) {
  return (
    <nav aria-label={label} className="ui-tabs">
      <ul>
        {items.map((item) => (
          <li key={item.href}>
            <Link aria-current={item.current ? "page" : undefined} className="ui-tab" href={item.href}>
              {item.label}
              {item.count !== undefined && <span className="ui-tab-count">{item.count}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
