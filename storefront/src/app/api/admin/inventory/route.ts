import {
  adjustStock,
  getInventoryApiError,
  getInventoryManagementData,
} from "@/lib/inventory-catalog";

export const runtime = "nodejs";

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  if (request.headers.has("origin") && !isSameOrigin(request)) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }
  try {
    return Response.json(await getInventoryManagementData());
  } catch (error) {
    const result = getInventoryApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }
  try {
    return Response.json(await adjustStock(await request.json()), { status: 201 });
  } catch (error) {
    const result = getInventoryApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}
