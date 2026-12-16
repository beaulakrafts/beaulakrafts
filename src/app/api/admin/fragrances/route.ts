import {
  createFragrance,
  getFragranceApiError,
  getFragranceManagementData,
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

export async function GET(request: Request) {
  if (!isSameOrigin(request) && request.headers.has("origin")) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }
  try {
    return Response.json(await getFragranceManagementData());
  } catch (error) {
    const result = getFragranceApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }
  try {
    const body = (await request.json()) as { name?: unknown };
    const result = await createFragrance(body.name);
    return Response.json(result, { status: 201 });
  } catch (error) {
    const result = getFragranceApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}
