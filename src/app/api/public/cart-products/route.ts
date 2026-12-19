import { getPublicCartProducts } from "@/lib/public-catalog";
import { validateCartProductRequest } from "@/lib/cart-validation";
import { checkoutRateLimitResponse } from "@/lib/checkout-rate-limit-response";
import { db } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const limited = await checkoutRateLimitResponse(request, db, "browse");
  if (limited) return limited;
  const ids = new URL(request.url).searchParams.get("ids")?.split(",") ?? [];
  if (ids.length > 100) {
    return Response.json({ error: "Invalid cart data." }, { status: 400 });
  }

  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const uniqueIds = Array.from(
    new Set(
      ids.filter(
        (id): id is string =>
          typeof id === "string" && uuidPattern.test(id),
      ),
    ),
  );

  try {
    return Response.json(await getPublicCartProducts(uniqueIds), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json(
      { error: "Current product availability could not be loaded." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const limited = await checkoutRateLimitResponse(request, db, "browse");
  if (limited) return limited;
  return validateCartProductRequest(request, getPublicCartProducts);
}
