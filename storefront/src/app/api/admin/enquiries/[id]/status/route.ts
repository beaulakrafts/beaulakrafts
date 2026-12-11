import { getEnquiryApiError, updateEnquiryStatus } from "@/lib/enquiry-catalog";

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

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "The request origin is not allowed." }, { status: 403 });
  }
  try {
    const { id } = await context.params;
    return Response.json(await updateEnquiryStatus(id, await request.json()));
  } catch (error) {
    const result = getEnquiryApiError(error);
    return Response.json({ error: result.message }, { status: result.status });
  }
}
