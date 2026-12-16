import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Announcement } from "@/components/announcement";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import {
  ORDER_EMAIL,
  ORDER_PHONE_DISPLAY,
  ORDER_PHONE_HREF,
  whatsAppOrderUrl,
} from "@/lib/order-contact";
import { POLICIES, POLICIES_UPDATED } from "@/lib/policies";
import { getPublicCategories } from "@/lib/public-catalog";

// The header and footer read live categories and settings.
export const dynamic = "force-dynamic";

async function findPolicy(params: PageProps<"/policies/[policy]">["params"]) {
  const { policy: slug } = await params;
  return POLICIES.find((policy) => policy.slug === slug);
}

export async function generateMetadata({
  params,
}: PageProps<"/policies/[policy]">): Promise<Metadata> {
  const policy = await findPolicy(params);
  if (!policy) return {};
  return { title: `${policy.title} | BeaulaKrafts`, description: policy.summary };
}

export default async function PolicyPage({ params }: PageProps<"/policies/[policy]">) {
  const policy = await findPolicy(params);
  if (!policy) notFound();
  const categories = await getPublicCategories();

  return (
    <>
      <Announcement />
      <Header categories={categories} />
      <main className="policy-page">
        <h1>{policy.title}</h1>
        <p className="policy-summary">{policy.summary}</p>
        {policy.sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            {section.text.map((text) => (
              <p key={text}>{text}</p>
            ))}
            {section.list ? (
              <ul>
                {section.list.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
        <section>
          <h2>Contact us</h2>
          <p>
            BeaulaKrafts ·{" "}
            <a href={whatsAppOrderUrl()} rel="noopener noreferrer" target="_blank">WhatsApp</a>
            {" "}· <a href={ORDER_PHONE_HREF}>{ORDER_PHONE_DISPLAY}</a>
            {" "}· <a href={`mailto:${ORDER_EMAIL}`}>{ORDER_EMAIL}</a>
          </p>
        </section>
        <p className="policy-updated">Last updated {POLICIES_UPDATED}</p>
        <nav aria-label="Other policies" className="policy-links">
          {POLICIES.filter((other) => other.slug !== policy.slug).map((other) => (
            <Link href={`/policies/${other.slug}`} key={other.slug}>
              {other.title}
            </Link>
          ))}
        </nav>
      </main>
      <Footer categories={categories} />
    </>
  );
}
