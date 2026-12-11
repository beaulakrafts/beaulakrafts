import {
  adjustStock,
  getInventoryApiError,
  getInventoryManagementData,
} from "@/lib/inventory-catalog";
import { apiError, isSameOrigin, originRejected } from "@/lib/admin-api";

export const runtime = "nodejs";

export async function GET(request: Request) {
  if (request.headers.has("origin") && !isSameOrigin(request)) {
    return originRejected();
  }
  try {
    return Response.json(await getInventoryManagementData());
  } catch (error) {
    return apiError(getInventoryApiError(error));
  }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return originRejected();
  try {
    return Response.json(await adjustStock(await request.json()), { status: 201 });
  } catch (error) {
    return apiError(getInventoryApiError(error));
  }
}
