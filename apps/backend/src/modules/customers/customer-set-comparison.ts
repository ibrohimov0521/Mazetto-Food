import { Prisma } from "@prisma/client";

type CartLine = {
  productId: string;
  variantId?: string | null;
  legacyComparable?: boolean;
  quantity: number;
  comparable: boolean;
};
type SetCandidate = {
  id: string;
  name: string;
  price: Prisma.Decimal;
  bundleItems: readonly {
    componentProductId: string | null;
    componentVariantId?: string | null;
    quantity: Prisma.Decimal;
    unitLabel: string | null;
  }[];
};

type CandidateProduct = Omit<SetCandidate, "price"> & {
  sellingPrice: Prisma.Decimal;
  variants: readonly {
    sellingPrice: Prisma.Decimal;
    isDefault: boolean;
    isAvailable: boolean;
  }[];
};

/** A checkout recommendation must resolve to one exact sellable price. */
export function comparableSetCandidate(product: CandidateProduct): SetCandidate[] {
  const option = product.variants[0];
  if (product.variants.length > 1 || (option && (!option.isDefault || !option.isAvailable))) return [];
  const { id, name, bundleItems } = product;
  return [{ id, name, bundleItems, price: option?.sellingPrice ?? product.sellingPrice }];
}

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
  const key = (productId: string, variantId?: string | null) => JSON.stringify([productId, variantId ?? null]);
  const legacy = new Map(lines.filter(line => line.legacyComparable ?? !line.variantId)
    .map(line => [line.productId, key(line.productId, line.variantId)]));
  const cart = quantityMap(lines.map(({ productId, variantId, quantity }) => ({ id: key(productId, variantId), quantity })));
  if (!cart || cart.size < 2) return null;
  let best: { productId: string; name: string; subtotal: string; savings: string } | null = null;
  let bestPrice: Prisma.Decimal | null = null;
  for (const set of candidates) {
    if (!set.price.isFinite() || set.price.lte(0) || set.price.gte(subtotal)) continue;
    if (set.bundleItems.some(({ unitLabel }) => !/^(?:dona|шт\.?)$/iu.test(unitLabel?.trim() ?? ""))) continue;
    const components = quantityMap(set.bundleItems.map(({ componentProductId, componentVariantId, quantity }) => ({
      id: !componentProductId ? null : componentVariantId ? key(componentProductId, componentVariantId) : legacy.get(componentProductId) ?? null,
      quantity: quantity.toNumber(),
    })));
    if (!components || components.size !== cart.size || [...cart].some(([id, count]) => components.get(id) !== count)) continue;
    if (bestPrice && set.price.gte(bestPrice)) continue;
    bestPrice = set.price;
    best = { productId: set.id, name: set.name, subtotal: set.price.toFixed(2), savings: subtotal.sub(set.price).toFixed(2) };
  }
  return best;
}
