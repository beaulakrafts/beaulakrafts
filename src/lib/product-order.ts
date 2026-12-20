// Moves one product within the products on show. The ones not on show
// (other categories, archived products) keep their own places in the full list.
export function moveProduct(allIds: string[], shownIds: string[], id: string, to: number) {
  const moved = shownIds.filter((shownId) => shownId !== id);
  moved.splice(Math.min(Math.max(to, 0), moved.length), 0, id);
  const shown = new Set(shownIds);
  let next = 0;
  return allIds.map((current) => (shown.has(current) ? moved[next++] : current));
}
