import {
  deleteCategory,
  getCategoryApiError,
  setCategoryActive,
  updateCategory,
} from "@/lib/category-catalog";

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

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }
  try {
    const { id } = await context.params;
    return Response.json(await updateCategory(id, await request.json()));
  } catch (error) {
    const result = getCategoryApiError(error);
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
    const body = (await request.json()) as { isActive?: unknown };
    return Response.json(await setCategoryActive(id, body?.isActive));
  } catch (error) {
    const result = getCategoryApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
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
    return Response.json(await deleteCategory(id));
  } catch (error) {
    const result = getCategoryApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}
