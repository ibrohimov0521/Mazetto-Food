import type { Product } from "./types";
export function selectCartSuggestions(products: Product[], items: readonly { productId: string }[], branchId?: string | null): Product[];
export function groupCartSuggestions<T extends { category?: { id: string; name: string } | null }>(
  products: readonly T[],
): { category: NonNullable<T["category"]>; products: T[] }[];
export function readCartSuggestionPrice(product: Product): string | null;

type TelegramCatalogProduct = { id: string; category: { id: string }; price: number; variants: readonly { price: number }[]; modifiers: readonly unknown[]; miniCategoryId?: string | null; isAvailable?: boolean; isCombo?: boolean };
export function selectTelegramCartSuggestions<T extends TelegramCatalogProduct>(products: readonly T[], items: readonly { productId?: string }[], categories: readonly { id: string; code?: string | null }[]): T[];
export function telegramSuggestionPrice(product: TelegramCatalogProduct): number | null;
