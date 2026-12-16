import {
  createCategory,
  getCategoryApiError,
  getCategoryManagementData,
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

export async function GET(request: Request) {
  if (request.headers.has("origin") && !isSameOrigin(request)) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }
  try {
    return Response.json(await getCategoryManagementData());
  } catch (error) {
    const result = getCategoryApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }
  try {
    const result = await createCategory(await request.json());
    return Response.json(result, { status: 201 });
  } catch (error) {
    const result = getCategoryApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}
