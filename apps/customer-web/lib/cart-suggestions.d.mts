import type { Product } from "./types";
export function selectCartSuggestions(products: Product[], items: readonly { productId: string }[]): Product[];
export function readCartSuggestionPrice(product: Product): string | null;
