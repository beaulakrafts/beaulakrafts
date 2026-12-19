import { checkoutRateLimitResponse } from "@/lib/checkout-rate-limit-response";
import { db } from "@/lib/db";
import { getPublicProducts } from "@/lib/public-catalog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Published products in a small form, for search suggestions in the header.
// Stock is left out: product pages and the cart always check it live.
export async function GET(request: Request) {
  const limited = await checkoutRateLimitResponse(request, db, "browse");
  if (limited) return limited;
  try {
    const products = await getPublicProducts();
    return Response.json(
      products.map((product) => ({
        id: product.id,
        name: product.name,
        slug: product.slug,
        price: product.price,
        description: product.description,
        category: { name: product.category.name },
        fragrances: product.fragrances,
        image: product.images.find((image) => image.url !== null)?.url ?? null,
      })),
      { headers: { "Cache-Control": "public, max-age=60" } },
    );
  } catch {
    return Response.json(
      { error: "Suggestions could not be loaded." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
