import { jsonLdText } from "@/lib/seo";

// Facts about the page for search engines. Nothing here is shown to customers.
export function JsonLd({ data }: { data: object }) {
  return <script dangerouslySetInnerHTML={{ __html: jsonLdText(data) }} type="application/ld+json" />;
}
