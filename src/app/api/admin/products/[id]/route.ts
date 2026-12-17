import {
  archiveAdminProduct,
  getProductApiError,
  removeAdminProduct,
  updateAdminProduct,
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

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }

  try {
    const { id } = await context.params;
    return Response.json(await removeAdminProduct(id));
  } catch (error) {
    const result = getProductApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }

  try {
    const { id } = await context.params;
    const result = await updateAdminProduct(id, request);
    return Response.json(result);
  } catch (error) {
    const result = getProductApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }

  try {
    const { id } = await context.params;
    return Response.json(await archiveAdminProduct(id, await request.json().catch(() => null)));
  } catch (error) {
    const result = getProductApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}
