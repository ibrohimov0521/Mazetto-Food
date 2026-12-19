type AvailableProduct = { id: string };

/** Resolve up to four account-derived IDs against the current orderable menu. */
export function pickPreviousProducts<P extends AvailableProduct>(
  orderedIds: readonly string[],
  available: readonly P[],
): P[] {
  const byId = new Map(available.map((product) => [product.id, product]));
  const picks: P[] = [];
  for (const id of new Set(orderedIds.slice(0, 24))) {
    const liveProduct = byId.get(id);
    if (!liveProduct) continue;
    picks.push(liveProduct);
    if (picks.length === 4) break;
  }
  return picks;
}
