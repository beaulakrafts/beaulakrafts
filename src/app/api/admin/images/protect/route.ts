import { apiError, isSameOrigin, originRejected } from "@/lib/admin-api";
import { protectExistingPhotos } from "@/lib/image-library";
import { getProductApiError } from "@/lib/product-catalog";

export const runtime = "nodejs";

// One batch of the one-time processing of photos saved before 25 December.
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return originRejected();
  try {
    return Response.json(await protectExistingPhotos());
  } catch (error) {
    return apiError(getProductApiError(error));
  }
}
