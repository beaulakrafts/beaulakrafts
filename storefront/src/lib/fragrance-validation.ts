export class FragranceCatalogError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "FragranceCatalogError";
  }
}

export function validateFragranceName(rawName: unknown) {
  if (typeof rawName !== "string") {
    throw new FragranceCatalogError(400, "Enter a fragrance name.");
  }
  const name = rawName.trim();
  if (!name) {
    throw new FragranceCatalogError(400, "Enter a fragrance name.");
  }
  if (name.length > 100) {
    throw new FragranceCatalogError(400, "Fragrance names must be 100 characters or fewer.");
  }
  return name;
}

export function validateFragranceId(id: string) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      id,
    )
  ) {
    throw new FragranceCatalogError(404, "The fragrance was not found.");
  }
}
