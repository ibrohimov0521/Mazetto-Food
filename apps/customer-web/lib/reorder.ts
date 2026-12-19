import { apiFetch } from "./api";
import type { CartItem } from "./cart";
import type { Product } from "./types";
import { restoreReorderModifiers } from "./reorder-modifiers.mjs";

/*
 * QAYTA BUYURTMA.
 *
 * Ilgari buyurtma tarixida ham, tafsilot sahifasida ham qayta buyurtma
 * yo'q edi: doimiy mijoz o'tgan buyurtmasini takrorlash uchun savatni
 * qo'lda qaytadan yig'ishga majbur bo'lardi.
 *
 * NARX JORIY KATALOGDAN olinadi, buyurtma snapshot'idan EMAS. Snapshot
 * narxi o'tgan buyurtmaning o'zgarmas yozuvi — uni savatga ko'chirish
 * mijozga eski narxni ko'rsatib, keyin checkout kotirovkasida summani
 * sakratib yuborardi. Shu sababli menyu bir marta o'qiladi va mahsulot
 * id bo'yicha topiladi.
 *
 * Menyudan tushib qolgan, varianti o'chirilgan yoki endi mavjud
 * bo'lmagan qatorlar QAYTA TIKLANMAYDI va chaqiruvchiga qaytariladi,
 * shunda foydalanuvchiga nima tushmaganini aytish mumkin.
 */

export type ReorderSourceItem = {
  productId?: string | null;
  variantId?: string | null;
  productName: string;
  quantity: string | number;
  notes?: string | null;
  modifierSnapshot?:
    | {
        id?: string | null;
        name: string;
        quantity?: string | number | null;
      }[]
    | null;
};

export type ReorderResult = {
  /** Savatga qo'shilgan qatorlar. */
  restored: Omit<CartItem, "key">[];
  /** Tiklanmagan qatorlarning nomlari. */
  skipped: string[];
};

export async function buildReorderItems(
  items: ReorderSourceItem[],
  options: { accessToken?: string | undefined; branchId?: string | undefined; signal?: AbortSignal } = {},
): Promise<ReorderResult> {
  const query = options.branchId ? "?branchId=" + encodeURIComponent(options.branchId) : "";
  const products = await apiFetch<Product[]>("/customer/menu/products" + query, {
    cache: "no-store",
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.accessToken ? { accessToken: options.accessToken } : {}),
  });
  const byId = new Map(products.map((product) => [product.id, product]));
  const restored: Omit<CartItem, "key">[] = [];
  const skipped: string[] = [];

  for (const item of items) {
    const product = item.productId ? byId.get(item.productId) : undefined;
    const quantity = Math.round(Number(item.quantity));

    if (!product || !Number.isFinite(quantity) || quantity <= 0) {
      skipped.push(item.productName);
      continue;
    }

    /*
     * Variant O'SHA variant bo'lishi kerak. Boshqasiga almashtirish
     * mijoz so'ramagan mahsulotni savatga solish bo'lardi.
     */
    const variant = item.variantId
      ? product.variants.find((candidate) => candidate.id === item.variantId)
      : undefined;

    // Match checkout’s current default pricing when a historical line had no explicit variant.
    const price = variant?.sellingPrice ?? product.variants.find((choice) => choice.isDefault)?.sellingPrice ?? product.sellingPrice;
    if ((item.variantId && !variant) || !Number.isFinite(Number(price)) || Number(price) < 0) {
      skipped.push(item.productName);
      continue;
    }

    const snapshotModifiers = item.modifierSnapshot ?? [];
    const modifiers = restoreReorderModifiers(
      snapshotModifiers,
      product.modifiers,
    );
    if (modifiers === null) {
      skipped.push(item.productName);
      continue;
    }

    restored.push({
      productId: product.id,
      productName: product.name,
      imageUrl: product.imageUrl,
      ...(variant ? { variantId: variant.id, variantName: variant.name } : {}),
      unitPrice: price,
      quantity,
      modifiers,
      ...(item.notes ? { notes: item.notes } : {}),
    });
  }

  return { restored, skipped };
}
