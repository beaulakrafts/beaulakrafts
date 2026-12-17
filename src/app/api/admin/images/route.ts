import { apiError, isSameOrigin, originRejected } from "@/lib/admin-api";
import { addLibraryImage, getImageLibrary } from "@/lib/image-library";
import { getProductApiError } from "@/lib/product-catalog";

export const runtime = "nodejs";

export async function GET() {
  try {
    return Response.json(await getImageLibrary());
  } catch (error) {
    return apiError(getProductApiError(error));
  }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return originRejected();
  try {
    return Response.json(await addLibraryImage(request), { status: 201 });
  } catch (error) {
    return apiError(getProductApiError(error));
  }
}
