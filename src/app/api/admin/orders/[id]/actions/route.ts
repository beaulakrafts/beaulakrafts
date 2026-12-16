import { apiError, isSameOrigin, originRejected } from "@/lib/admin-api";
import { getOrderApiError, performOrderAction } from "@/lib/order-catalog";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!isSameOrigin(request)) return originRejected();
  try {
    const { id } = await context.params;
    return Response.json(await performOrderAction(id, await request.json()));
  } catch (error) {
    return apiError(getOrderApiError(error));
  }
}
