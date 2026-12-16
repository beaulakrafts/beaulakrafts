import {
  getInventoryApiError,
  getStockMovements,
} from "@/lib/inventory-catalog";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) throw new Error();
    } catch {
      return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
    }
  }
  try {
    const productId = new URL(request.url).searchParams.get("productId");
    return Response.json(await getStockMovements(productId));
  } catch (error) {
    const result = getInventoryApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}
