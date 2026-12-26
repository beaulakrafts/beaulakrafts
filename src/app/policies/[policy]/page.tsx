import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Announcement } from "@/components/announcement";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { PolicyText } from "@/components/policy-text";
import {
  ORDER_EMAIL,
  ORDER_PHONE_DISPLAY,
  ORDER_PHONE_HREF,
  whatsAppOrderUrl,
} from "@/lib/order-contact";
import { POLICIES, POLICIES_UPDATED } from "@/lib/policies";
import { PRIVACY_SECTIONS, formatPolicyDate } from "@/lib/privacy-policy";
import { getPublicCategories } from "@/lib/public-catalog";
import { getPrivacyPolicy } from "@/lib/public-content";
import { pageMetadata, pageTitle } from "@/lib/seo";
import { getStorefrontMenu } from "@/lib/menu-content-catalog";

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
  return pageMetadata({
    title: pageTitle(policy.title),
    description: policy.summary,
    path: `/policies/${policy.slug}`,
  });
}

export default async function PolicyPage({ params }: PageProps<"/policies/[policy]">) {
  const policy = await findPolicy(params);
  if (!policy) notFound();
  const [categories, privacy] = await Promise.all([
    getPublicCategories(),
    policy.slug === "privacy" ? getPrivacyPolicy() : null,
  ]);

  return (
    <>
      <Announcement />
      <Header menu={await getStorefrontMenu(categories)} />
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
        {privacy && PRIVACY_SECTIONS.map(({ id, heading }) => (
          <section key={id}>
            <h2>{heading}</h2>
            <PolicyText text={privacy.sections[id]} />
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
        <p className="policy-updated">
          {privacy
            ? `Last updated ${formatPolicyDate(privacy.updatedOn)} · Version ${privacy.version}`
            : `Last updated ${POLICIES_UPDATED}`}
        </p>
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
