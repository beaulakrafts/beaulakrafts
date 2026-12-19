type AvailableProduct = {
  id: string;
  inStock: boolean;
  availableQuantity: number;
  minimumOrderQuantity: number;
  bulkPricingTiers?: { minimumQuantity: number; maximumQuantity: number | null }[];
};

const MAX_ORDER_QUANTITY = 25;

// Stops one order from taking all the stock. A larger minimum order or bulk
// price set in the admin raises the limit for that product.
export function orderLimit(product: Pick<AvailableProduct, "minimumOrderQuantity" | "bulkPricingTiers">) {
  return Math.max(
    MAX_ORDER_QUANTITY,
    product.minimumOrderQuantity,
    ...(product.bulkPricingTiers ?? []).map((tier) => tier.maximumQuantity ?? Infinity),
  );
}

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
    if (quantity > orderLimit(product)) {
      return Response.json(
        { error: `The most you can order online is ${orderLimit(product)}.` },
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
