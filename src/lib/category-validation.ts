export type CategoryInput = {
  name: string;
  slug: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  // The cover photo for the home page card, from Images. Null means automatic.
  coverImageId: string | null;
  // One tip per line, for the product pages. Null means none.
  careTips: string | null;
};

export const MAX_CARE_TIPS_LENGTH = 1000;

// The tips as a list: one per line, blank lines left out.
export function careTipLines(careTips: string | null) {
  return (careTips ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
}

export class CategoryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CategoryValidationError";
  }
}

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SORT_ORDER = 1_000_000;

export function slugify(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function parseCategoryInput(body: unknown): CategoryInput {
  if (typeof body !== "object" || body === null) {
    throw new CategoryValidationError("Enter the category details.");
  }
  const raw = body as Record<string, unknown>;

  if (typeof raw.name !== "string" || raw.name.trim() === "") {
    throw new CategoryValidationError("Enter a category name.");
  }
  const name = raw.name.trim();
  if (name.length > 100) {
    throw new CategoryValidationError(
      "Category names must be 100 characters or fewer.",
    );
  }

  let slug: string;
  if (raw.slug === undefined || raw.slug === null || raw.slug === "") {
    slug = slugify(name);
  } else if (typeof raw.slug === "string") {
    slug = raw.slug.trim().toLowerCase();
  } else {
    throw new CategoryValidationError("Enter a valid slug.");
  }
  if (!slug || slug.length > 100 || !SLUG_PATTERN.test(slug)) {
    throw new CategoryValidationError(
      "Slugs may only use lowercase letters, numbers and single hyphens.",
    );
  }

  let description: string | null = null;
  if (raw.description !== undefined && raw.description !== null) {
    if (typeof raw.description !== "string") {
      throw new CategoryValidationError("Enter a valid description.");
    }
    const trimmed = raw.description.trim();
    if (trimmed.length > 1000) {
      throw new CategoryValidationError(
        "Descriptions must be 1000 characters or fewer.",
      );
    }
    description = trimmed === "" ? null : trimmed;
  }

  let sortOrder = 0;
  if (raw.sortOrder !== undefined && raw.sortOrder !== null) {
    if (
      typeof raw.sortOrder !== "number" ||
      !Number.isInteger(raw.sortOrder) ||
      raw.sortOrder < 0 ||
      raw.sortOrder > MAX_SORT_ORDER
    ) {
      throw new CategoryValidationError(
        "Display order must be a whole number of 0 or more.",
      );
    }
    sortOrder = raw.sortOrder;
  }

  let isActive = true;
  if (raw.isActive !== undefined) {
    if (typeof raw.isActive !== "boolean") {
      throw new CategoryValidationError("Choose a valid category status.");
    }
    isActive = raw.isActive;
  }

  let coverImageId: string | null = null;
  if (raw.coverImageId !== undefined && raw.coverImageId !== null && raw.coverImageId !== "") {
    if (typeof raw.coverImageId !== "string" || !UUID_PATTERN.test(raw.coverImageId)) {
      throw new CategoryValidationError("Choose a valid cover photo.");
    }
    coverImageId = raw.coverImageId.toLowerCase();
  }

  let careTips: string | null = null;
  if (raw.careTips !== undefined && raw.careTips !== null) {
    if (typeof raw.careTips !== "string") {
      throw new CategoryValidationError("Enter valid care tips.");
    }
    const lines = careTipLines(raw.careTips.replace(/\r\n?/g, "\n"));
    const joined = lines.join("\n");
    if (joined.length > MAX_CARE_TIPS_LENGTH) {
      throw new CategoryValidationError(
        `Care tips must be ${MAX_CARE_TIPS_LENGTH} characters or fewer.`,
      );
    }
    careTips = joined === "" ? null : joined;
  }

  return { name, slug, description, sortOrder, isActive, coverImageId, careTips };
}
