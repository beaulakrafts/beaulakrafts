import { UspIcon } from "@/components/usp-icon";
import type { HomepageContent } from "@/lib/content-validation";

export function UspStrip({ items }: { items: HomepageContent["usp"]["items"] }) {
  return (
    <section aria-labelledby="usp-title" className="usp-strip">
      <h2 className="sr-only" id="usp-title">Why BeaulaKrafts</h2>
      <ul>
        {items.map(({ icon, heading, text }, index) => (
          <li key={index}>
            <UspIcon icon={icon} />
            <h3>{heading}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
