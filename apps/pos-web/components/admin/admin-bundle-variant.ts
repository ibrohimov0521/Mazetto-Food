type VariantAvailability = { id?: string; isDefault: boolean; isAvailable?: boolean };
type BundleVariantLink = { componentVariantId?: string | null };

/** Unpriced or ambiguous component links must not suggest set savings. */
export function hasResolvedBundleVariant(
  item: BundleVariantLink,
  option?: { variants?: readonly VariantAvailability[] },
): boolean {
  if (!option) return false;
  const variants = option.variants ?? [];
  if (item.componentVariantId) {
    return variants.some(variant => variant.id === item.componentVariantId && variant.isAvailable !== false);
  }
  return variants.length === 0 ||
    (variants.length === 1 && Boolean(variants[0]?.isDefault) && variants[0]?.isAvailable !== false);
}
