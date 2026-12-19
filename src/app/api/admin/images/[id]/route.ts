import { apiError, isSameOrigin, originRejected } from "@/lib/admin-api";
import { openLibraryImage, removeLibraryImage, renameLibraryImage, replaceLibraryImage } from "@/lib/image-library";
import { getProductApiError } from "@/lib/product-catalog";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    return await openLibraryImage((await context.params).id);
  } catch (error) {
    return apiError(getProductApiError(error));
  }
}

export async function PUT(request: Request, context: Context) {
  if (!isSameOrigin(request)) return originRejected();
  try {
    return Response.json(await replaceLibraryImage((await context.params).id, request));
  } catch (error) {
    return apiError(getProductApiError(error));
  }
}

export async function PATCH(request: Request, context: Context) {
  if (!isSameOrigin(request)) return originRejected();
  try {
    return Response.json(await renameLibraryImage((await context.params).id, await request.json()));
  } catch (error) {
    return apiError(getProductApiError(error));
  }
}

export async function DELETE(
  request: Request,
  context: Context,
) {
  if (!isSameOrigin(request)) return originRejected();
  try {
    const { id } = await context.params;
    return Response.json(await removeLibraryImage(id));
  } catch (error) {
    return apiError(getProductApiError(error));
  }
}
