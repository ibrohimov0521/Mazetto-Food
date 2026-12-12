import type { Prisma } from "@prisma/client";

/** Receipt-only label: the default price selection can still have a real name. */
export function printableVariantLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const label = value.trim();
  return !label || /^(standart|asosiy)$/i.test(label) ? null : label;
}

/** Return a print projection without modifying already issued snapshots. */
export function receiptPrintContent(value: Prisma.JsonValue): Prisma.JsonValue {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.items)) return value;
  return {
    ...value,
    items: value.items.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      if (!("variant" in item) && !("variantName" in item)) return item;
      const label = printableVariantLabel(item.variant ?? item.variantName);
      return { ...item, variant: label, ...("variantName" in item ? { variantName: label } : {}) };
    }),
  };
}
