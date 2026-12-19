import type { CartCustomisation } from "./cart.ts";
import { orderLimit } from "./cart-validation.ts";
import { splitProblem } from "./colours.ts";
import type { CheckoutPriceTier, PublicProduct } from "./public-catalog.ts";

export type CheckoutErrors = Record<string, string>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const customisationLabels: Record<keyof CartCustomisation, string> = {
  fragrance: "Fragrance",
  colour: "Colour request",
  personalisedLabels: "Personalised label request",
  packaging: "Packaging request",
  customQuantities: "Custom quantity request",
};

export function checkoutUnitPricing(product: Pick<PublicProduct, "price" | "bulkPricingTiers">, quantity: number): {
  unitPrice: string; tier: CheckoutPriceTier | null;
} {
  if (!Number.isSafeInteger(quantity) || quantity < 1 ||
      !/^\d+\.\d{2}$/.test(product.price) || !Array.isArray(product.bulkPricingTiers)) {
    throw new Error("Invalid checkout pricing data.");
  }
  let match: CheckoutPriceTier | null = null;
  for (const tier of product.bulkPricingTiers) {
    if (!tier || typeof tier.id !== "string" || !uuidPattern.test(tier.id) ||
        !Number.isSafeInteger(tier.minimumQuantity) || tier.minimumQuantity < 1 ||
        (tier.maximumQuantity !== null && (!Number.isSafeInteger(tier.maximumQuantity) ||
          tier.maximumQuantity < tier.minimumQuantity)) || !/^\d+\.\d{2}$/.test(tier.unitPrice)) {
      throw new Error("Invalid checkout bulk pricing data.");
    }
    if (quantity >= tier.minimumQuantity && (tier.maximumQuantity === null || quantity <= tier.maximumQuantity)) {
      if (match) throw new Error("Overlapping checkout bulk pricing.");
      match = tier;
    }
  }
  return { unitPrice: match?.unitPrice ?? product.price, tier: match };
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function validEmail(email: string): boolean {
  if (email.length > 254 || /[\s\u0000-\u001f\u007f<>(),;:"\\[\]]/.test(email)) return false;
  const parts = email.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || local.length > 64 || local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  if (!domain || /[\/\\%#?@:]/.test(domain) || domain.startsWith(".") || domain.endsWith(".") || domain.includes("..")) return false;
  let hostname: string;
  try {
    hostname = new URL(`http://${domain}`).hostname;
  } catch {
    return false;
  }
  if (hostname.length > 253) return false;
  const labels = hostname.split(".");
  return labels.length >= 2 && labels.every((label) =>
    label.length > 0 && label.length <= 63 &&
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label),
  );
}

export function validateCheckoutDetails(value: unknown): CheckoutErrors {
  const data = record(value) ?? {};
  const errors: CheckoutErrors = {};
  function required(key: string, label: string, max = 200) {
    const text = data[key];
    if (typeof text !== "string" || !text.trim() || text.includes("\0") || text.trim().length > max) {
      errors[key] = `Enter ${label} (${max} characters or fewer).`;
    }
  }
  required("name", "your full name", 100);
  const mobile = typeof data.mobile === "string"
    ? data.mobile.trim().replace(/[\s-]/g, "")
    : "";
  if (!/^(?:\+91|0)?[6-9]\d{9}$/.test(mobile)) {
    errors.mobile = "Enter a valid Indian mobile number.";
  }
  const email = typeof data.email === "string" ? data.email.trim() : "";
  if (!validEmail(email)) {
    errors.email = "Enter a valid email address.";
  }
  function address(prefix: string) {
    required(`${prefix}Line1`, "address line 1");
    const line2 = data[`${prefix}Line2`];
    if (line2 !== undefined && (typeof line2 !== "string" || line2.includes("\0") || line2.trim().length > 200)) {
      errors[`${prefix}Line2`] = "Address line 2 must be 200 characters or fewer.";
    }
    required(`${prefix}City`, "a city", 100);
    required(`${prefix}State`, "a state", 100);
    const pin = data[`${prefix}Pin`];
    if (typeof pin !== "string" || !/^[1-9]\d{5}$/.test(pin.trim())) {
      errors[`${prefix}Pin`] = "Enter a valid six-digit Indian PIN code.";
    }
  }
  address("delivery");
  if (typeof data.billingSame !== "boolean") {
    errors.billingSame = "Choose a billing address.";
  } else if (!data.billingSame) {
    address("billing");
  }
  return errors;
}

export function checkoutProductIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) return null;
  const ids = new Set<string>();
  for (const raw of value) {
    const item = record(raw);
    if (
      !item || typeof item.productId !== "string" || !uuidPattern.test(item.productId) ||
      typeof item.quantity !== "number" || !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 || item.quantity > 2_147_483_647
    ) return null;
    const id = item.productId.toLowerCase();
    if (ids.has(id)) return null;
    ids.add(id);
  }
  return [...ids];
}

export function validateCheckoutCart(
  value: unknown,
  products: PublicProduct[],
): { errors: string[]; subtotal: string | null } {
  if (!checkoutProductIds(value) || !Array.isArray(value)) {
    return { errors: ["Your cart is empty or contains invalid or duplicate items. Return to the cart to update it."], subtotal: null };
  }
  const byId = new Map(products.map((product) => [product.id.toLowerCase(), product]));
  const errors: string[] = [];
  let subtotal = BigInt(0);
  for (const raw of value) {
    const item = record(raw)!;
    const product = byId.get((item.productId as string).toLowerCase());
    if (!product || !product.inStock) {
      errors.push("A product is no longer available. Return to the cart to remove it.");
      continue;
    }
    const quantity = item.quantity as number;
    if (quantity > product.availableQuantity) {
      errors.push(`${product.name}: only ${product.availableQuantity} available.`);
    }
    if (quantity > orderLimit(product)) {
      errors.push(`${product.name}: the most you can order online is ${orderLimit(product)}.`);
    }
    if (quantity < product.minimumOrderQuantity) {
      errors.push(`${product.name}: minimum order quantity is ${product.minimumOrderQuantity}.`);
    }
    const customisation = item.customisation === undefined ? {} : record(item.customisation);
    const hasColours = product.colours?.length > 0;
    if (hasColours) {
      const problem = splitProblem(product.colours, customisation?.colour, quantity);
      if (problem) errors.push(`${product.name}: ${problem}`);
    }
    if (!customisation) {
      errors.push(`${product.name}: invalid customisation. Update it before continuing.`);
    } else {
      for (const [key, rawValue] of Object.entries(customisation)) {
        if (!Object.prototype.hasOwnProperty.call(customisationLabels, key) || typeof rawValue !== "string" || rawValue.includes("\0") || rawValue.length > 200) {
          errors.push(`${product.name}: invalid customisation. Update it before continuing.`);
          continue;
        }
        const selection = rawValue.trim();
        const option = key as keyof CartCustomisation;
        if (option === "colour" && hasColours) continue;
        if (selection && (!product.customisations[option] ||
          (option === "fragrance" && !product.fragrances.includes(selection)))) {
          errors.push(`${product.name}: ${customisationLabels[option]} is no longer available. Update it before continuing.`);
        }
      }
    }
    const { unitPrice } = checkoutUnitPricing(product, quantity);
    subtotal += BigInt(unitPrice.replace(".", "")) * BigInt(quantity);
  }
  return {
    errors,
    subtotal: errors.length ? null : `${subtotal / BigInt(100)}.${String(subtotal % BigInt(100)).padStart(2, "0")}`,
  };
}

export function formatCheckoutMoney(amount: string): string {
  const [whole, fraction] = amount.split(".");
  return `₹${new Intl.NumberFormat("en-IN").format(BigInt(whole))}.${fraction}`;
}

export function checkoutLineTotal(price: string, quantity: number): string {
  if (!/^\d+\.\d{2}$/.test(price) || !Number.isSafeInteger(quantity) || quantity < 1) {
    throw new Error("Invalid checkout line amount.");
  }
  const cents = BigInt(price.replace(".", "")) * BigInt(quantity);
  return `${cents / BigInt(100)}.${String(cents % BigInt(100)).padStart(2, "0")}`;
}
