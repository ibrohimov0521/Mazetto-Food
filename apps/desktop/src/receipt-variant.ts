/** Receipt-only label: the default price selection can still have a real name. */
export function printableVariantLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const label = value.trim();
  return !label || /^(standart|asosiy)$/i.test(label) ? null : label;
}
