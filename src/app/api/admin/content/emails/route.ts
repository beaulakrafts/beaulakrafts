import { getContentApiError } from "@/lib/content-catalog";
import { saveEmailContent } from "@/lib/email-content-catalog";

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

export async function PUT(request: Request) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }
  try {
    return Response.json(await saveEmailContent(await request.json()));
  } catch (error) {
    const result = getContentApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}
