import type { Product } from "./types";
export function selectCartSuggestions(products: Product[], items: readonly { productId: string }[]): Product[];
export function readCartSuggestionPrice(product: Product): string | null;

type TelegramCatalogProduct = { id: string; category: { id: string }; price: number; variants: readonly { price: number }[]; modifiers: readonly unknown[]; isCombo?: boolean };
export function selectTelegramCartSuggestions<T extends TelegramCatalogProduct>(products: readonly T[], items: readonly { productId?: string }[], categories: readonly { id: string; code?: string | null }[]): T[];
export function telegramSuggestionPrice(product: TelegramCatalogProduct): number | null;
