import { cache } from "react";
import { headers } from "next/headers";
import type { Category, CustomerHome, Product } from "./types";
import {
  fetchPublicDataWithRetry,
  logCatalogUpstreamEvent,
} from "./public-fetch.mjs";

type PublicSnapshot<T> = { value: T | null; checkedAt: number | null };

async function readPublic<T>(path: string, revalidate = 300): Promise<PublicSnapshot<T>> {
  const origin = process.env.CUSTOMER_SEO_API_URL ?? "https://api.mazettofood.uz/api/v1";
  const startedAt = Date.now();
  const requestHost = (await headers()).get("host") ?? "mazettofood.uz";
  const result = await fetchPublicDataWithRetry(
    origin.replace(/\/$/, "") + path,
    {
      headers: { "x-forwarded-host": requestHost },
      next: { revalidate },
    },
    { maxAttempts: 3, retryDelayMs: 200, timeoutMs: 3000 },
  );
  if (result.response === null) {
    logCatalogUpstreamEvent({
      path,
      status: null,
      attempts: result.attempts,
      elapsedMs: Date.now() - startedAt,
      ...(result.error instanceof Error ? { reason: result.error.name } : {}),
    });
    throw new Error("Public catalog unavailable");
  }

  const response = result.response;
  if (result.attempts > 1 || (!response.ok && response.status !== 404)) {
    logCatalogUpstreamEvent({
      path,
      status: response.status,
      attempts: result.attempts,
      elapsedMs: Date.now() - startedAt,
      recovered: response.ok && result.attempts > 1,
    });
  }

  if (response.status === 404) return { value: null, checkedAt: null };
  if (!response.ok) throw new Error("Public catalog unavailable");
  const payload = await response.json() as { success: boolean; data: T };
  if (!payload.success || payload.data == null) throw new Error("Invalid public catalog");
  const sourceDate = Date.parse(response.headers.get("date") ?? "");
  return { value: payload.data, checkedAt: Number.isFinite(sourceDate) ? sourceDate : null };
}
const catalogRevalidateSeconds = 60;
const getPublicProductSnapshot = cache(() => readPublic<Product[]>("/customer/menu/products", catalogRevalidateSeconds));
export const getPublicProducts = cache(async () => (await getPublicProductSnapshot()).value ?? []);
export const getPublicProduct = cache(async (id: string) => (await readPublic<Product>("/customer/menu/products/" + encodeURIComponent(id))).value);

function oldestSnapshot(...timestamps: (number | null)[]) {
  return timestamps.some((value) => value === null) ? null : Math.min(...timestamps.map((value) => value ?? 0));
}

export const getPublicMenu = cache(async () => {
  const [categories, products] = await Promise.all([
    readPublic<Category[]>("/customer/menu/categories", catalogRevalidateSeconds),
    getPublicProductSnapshot(),
  ]);
  return {
    categories: categories.value ?? [],
    products: products.value ?? [],
    checkedAt: oldestSnapshot(categories.checkedAt, products.checkedAt),
  };
});
export const getPublicHome = cache(async () => {
  const [menu, home] = await Promise.all([getPublicMenu(), readPublic<CustomerHome>("/customer/home", catalogRevalidateSeconds)]);
  return {
    ...menu,
    home: home.value ?? { heroSlides: [], promotions: [] },
    checkedAt: oldestSnapshot(menu.checkedAt, home.checkedAt),
  };
});
