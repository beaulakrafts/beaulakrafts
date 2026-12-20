import {
  changeAdminProductsStatus,
  createAdminProduct,
  getProductApiError,
  orderAdminProducts,
} from "@/lib/product-catalog";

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

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }

  try {
    const result = await createAdminProduct(request);
    return Response.json(result, { status: 201 });
  } catch (error) {
    const result = getProductApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}

// Makes the chosen products active, or archives them.
export async function PATCH(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }

  try {
    return Response.json(await changeAdminProductsStatus(await request.json().catch(() => null)));
  } catch (error) {
    const result = getProductApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}

// Saves the order products appear in the shop.
export async function PUT(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }

  try {
    return Response.json(await orderAdminProducts(await request.json().catch(() => null)));
  } catch (error) {
    const result = getProductApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}
