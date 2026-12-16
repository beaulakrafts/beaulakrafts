import {
  adjustStock,
  getInventoryApiError,
} from "@/lib/inventory-catalog";
import { apiError, isSameOrigin, originRejected } from "@/lib/admin-api";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return originRejected();
  try {
    return Response.json(await adjustStock(await request.json()), { status: 201 });
  } catch (error) {
    return apiError(getInventoryApiError(error));
  }
}
