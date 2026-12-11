import {
  activateFragrance,
  deactivateFragrance,
  getFragranceApiError,
  updateFragrance,
} from "@/lib/fragrance-catalog";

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
    const body = (await request.json()) as {
      name?: unknown;
      isActive?: unknown;
    };
    const result = await updateFragrance(id, body.name, body.isActive);
    return Response.json(result);
  } catch (error) {
    const result = getFragranceApiError(error);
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
    if (typeof body.isActive !== "boolean") {
      return Response.json(
        { error: "Choose a valid fragrance status." },
        { status: 400 },
      );
    }
    const result = body.isActive
      ? await activateFragrance(id)
      : await deactivateFragrance(id);
    return Response.json(result);
  } catch (error) {
    const result = getFragranceApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}

