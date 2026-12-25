type PhotographedProduct = {
  image: string;
  product: { category: { id: string }; extraCategoryIds?: string[] };
};

// One photo for each category card. A cover chosen in the admin comes first.
// Otherwise a category's own products come first, then products only also
// listed in it. Cards avoid repeating a photo when they can.
export function withCategoryPhotos<T extends { id: string }>(
  categories: T[],
  photographed: PhotographedProduct[],
  covers: Map<string, string> = new Map(),
): (T & { image: string })[] {
  const used = new Set<string>(covers.values());
  return categories.flatMap((category) => {
    const cover = covers.get(category.id);
    if (cover) return [{ ...category, image: cover }];
    const photos = [
      ...photographed.filter(({ product }) => product.category.id === category.id),
      ...photographed.filter(({ product }) => product.extraCategoryIds?.includes(category.id)),
    ].map(({ image }) => image);
    const image = photos.find((photo) => !used.has(photo)) ?? photos[0];
    if (!image) return [];
    used.add(image);
    return [{ ...category, image }];
  });
}
