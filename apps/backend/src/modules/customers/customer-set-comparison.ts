import { Prisma } from "@prisma/client";

type CartLine = {
  productId: string;
  quantity: number;
  comparable: boolean;
};
type SetCandidate = {
  id: string;
  name: string;
  price: Prisma.Decimal;
  bundleItems: readonly {
    componentProductId: string | null;
    quantity: Prisma.Decimal;
    unitLabel: string | null;
  }[];
};

function quantityMap(lines: readonly { id: string | null; quantity: number }[]) {
  const counts = new Map<string, number>();
  for (const { id, quantity } of lines) {
    if (!id || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) return null;
    const total = (counts.get(id) ?? 0) + quantity;
    if (total > 99) return null;
    counts.set(id, total);
  }
  return counts;
}

export function exactSetComparison(
  lines: readonly CartLine[],
  subtotal: Prisma.Decimal,
  candidates: readonly SetCandidate[],
) {
  if (!lines.length || lines.some(({ comparable }) => !comparable)) return null;
  const cart = quantityMap(lines.map(({ productId: id, quantity }) => ({ id, quantity })));
  if (!cart || cart.size < 2) return null;
  let best: { productId: string; name: string; subtotal: string; savings: string } | null = null;
  let bestPrice: Prisma.Decimal | null = null;
  for (const set of candidates) {
    if (!set.price.isFinite() || set.price.lte(0) || set.price.gte(subtotal)) continue;
    if (set.bundleItems.some(({ unitLabel }) => !/^(?:dona|шт\.?)$/iu.test(unitLabel?.trim() ?? ""))) continue;
    const components = quantityMap(set.bundleItems.map(({ componentProductId: id, quantity }) => ({ id, quantity: quantity.toNumber() })));
    if (!components || components.size !== cart.size || [...cart].some(([id, count]) => components.get(id) !== count)) continue;
    if (bestPrice && set.price.gte(bestPrice)) continue;
    bestPrice = set.price;
    best = { productId: set.id, name: set.name, subtotal: set.price.toFixed(2), savings: subtotal.sub(set.price).toFixed(2) };
  }
  return best;
}
