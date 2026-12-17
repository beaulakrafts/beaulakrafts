import { apiError, isSameOrigin, originRejected } from "@/lib/admin-api";
import { removeLibraryImage } from "@/lib/image-library";
import { getProductApiError } from "@/lib/product-catalog";

export const runtime = "nodejs";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!isSameOrigin(request)) return originRejected();
  try {
    const { id } = await context.params;
    return Response.json(await removeLibraryImage(id));
  } catch (error) {
    return apiError(getProductApiError(error));
  }
}
