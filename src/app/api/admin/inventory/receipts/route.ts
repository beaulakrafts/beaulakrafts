import { apiError, isSameOrigin, originRejected } from "@/lib/admin-api";
import { getInventoryApiError, receiveStock } from "@/lib/inventory-catalog";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return originRejected();
  try {
    return Response.json(await receiveStock(await request.json()), { status: 201 });
  } catch (error) {
    return apiError(getInventoryApiError(error));
  }
}
