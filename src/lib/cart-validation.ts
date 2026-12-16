type AvailableProduct = {
  id: string;
  inStock: boolean;
  availableQuantity: number;
  minimumOrderQuantity: number;
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function validateCartProductRequest(
  request: Request,
  getProducts: (ids: string[]) => Promise<AvailableProduct[]>,
) {
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "Invalid cart quantity." }, { status: 400 });
  }

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return Response.json({ error: "Invalid cart quantity." }, { status: 400 });
  }
  const { productId, quantity } = input as Record<string, unknown>;
  if (
    typeof productId !== "string" ||
    !uuidPattern.test(productId) ||
    typeof quantity !== "number" ||
    !Number.isSafeInteger(quantity) ||
    quantity < 1
  ) {
    return Response.json({ error: "Invalid cart quantity." }, { status: 400 });
  }

  try {
    const products = await getProducts([productId]);
    const product = products.find(
      (candidate) => candidate.id.toLowerCase() === productId.toLowerCase(),
    );
    if (!product || !product.inStock || product.availableQuantity < 1) {
      return Response.json(
        { error: "This product is no longer available." },
        { status: 409 },
      );
    }
    if (quantity > product.availableQuantity) {
      return Response.json(
        { error: `Only ${product.availableQuantity} available.` },
        { status: 409 },
      );
    }
    if (quantity < product.minimumOrderQuantity) {
      return Response.json(
        { error: `Minimum order quantity is ${product.minimumOrderQuantity}.` },
        { status: 409 },
      );
    }
    return Response.json({ availableQuantity: product.availableQuantity });
  } catch (error) {
    console.error("Cart stock validation failed.", error);
    return Response.json(
      { error: "Current product availability could not be checked." },
      { status: 503 },
    );
  }
}
