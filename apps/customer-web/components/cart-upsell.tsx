"use client";
import { useLocale, useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MediaImage } from "./media-image";
import { MotionButton, MotionDiv, buttonMotion, hapticTap, sectionMotion } from "./motion-primitives";
import { apiFetch } from "../lib/api";
import { displayCategory, displayProducts, localizeMenuName } from "../lib/customer-display";
import { localizeCustomerCopy } from "../lib/customer-copy.mjs";
import { formatMoney, useCart } from "../lib/cart";
import type { Category, Product } from "../lib/types";

const upsellCategoryCodes = ["SAUCES", "DRINKS", "FAST_FOOD"];

type CartUpsellProps = {
  categories?: Category[];
  loading?: boolean;
  products?: Product[];
};

export function CartUpsell({ categories: providedCategories, loading: providedLoading, products: providedProducts }: CartUpsellProps = {}) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const { addItem, items, triggerCartFlight } = useCart();
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(false);
  const activeProducts = providedProducts ?? products;
  const activeCategories = providedCategories ?? categories;
  const activeLoading = providedLoading ?? loading;
  const shouldLoadCatalog = !providedProducts || !providedCategories;

  const loadUpsell = useCallback(async () => {
    if (!shouldLoadCatalog) {
      return;
    }

    if (!items.length) {
      setProducts([]);
      setCategories([]);
      return;
    }

    setLoading(true);
    try {
      const [nextCategories, nextProducts] = await Promise.all([
        apiFetch<Category[]>("/customer/menu/categories"),
        apiFetch<Product[]>("/customer/menu/products"),
      ]);
      setCategories(nextCategories.map((category) => displayCategory(category, locale)));
      setProducts(displayProducts(nextProducts, locale));
    } catch {
      setProducts([]);
      setCategories([]);
    } finally {
      setLoading(false);
    }
  }, [items.length, locale, shouldLoadCatalog]);

  useEffect(() => {
    void loadUpsell();
  }, [loadUpsell]);

  const recommended = useMemo(() => {
    const categoryRank = new Map(activeCategories.map((category) => [category.id, getUpsellRank(category)]));
    const cartProductIds = new Set(items.map((item) => item.productId));

    return activeProducts
      .filter((product) => !cartProductIds.has(product.id))
      .map((product) => ({ product, rank: categoryRank.get(product.categoryId) ?? getUpsellRank(product.category) }))
      .filter(({ rank }) => rank < Number.POSITIVE_INFINITY)
      .sort((a, b) => a.rank - b.rank || Number(a.product.sellingPrice) - Number(b.product.sellingPrice) || a.product.name.localeCompare(b.product.name))
      .slice(0, 8)
      .map(({ product }) => product);
  }, [activeCategories, activeProducts, items]);

  if (!items.length) {
    return null;
  }

  if (activeLoading) {
    return (
      <section className="mt-5">
        <div className="skeleton h-6 w-56 rounded-full" />
        <div className="mf-upsell-grid mt-3">
          {Array.from({ length: 4 }, (_, index) => (
            <div className="skeleton h-48 min-w-0 rounded-2xl" key={index} />
          ))}
        </div>
      </section>
    );
  }

  if (!recommended.length) {
    return null;
  }

  return (
    <MotionDiv {...sectionMotion} className="mt-5">
      <div className="mb-2.5 flex items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-[color:var(--mf-text)] sm:text-2xl">{t("hech_narsa_qolib_ketmadimi_8b2f80d0")}</h2>
          <p className="mt-0.5 text-xs font-semibold text-[color:var(--mf-muted)] sm:text-sm">{t("sous_ichimlik_yoki_gazak_qo_shing_9da8955d")}</p>
        </div>
        <Link className="hidden text-sm font-black text-[color:var(--mf-ink-accent)] sm:inline" href="/menu">{t("menyu_e4bc6451")}</Link>
      </div>
      <div
        aria-label={t("qo_shimcha_mahsulotlar_02bd5846")}
        className="mf-upsell-grid"
        data-upsell-rail
        role="region"
      >
        {recommended.map((product) => (
          <UpsellCard addItem={addItem} key={product.id} product={product} triggerCartFlight={triggerCartFlight} />
        ))}
      </div>
    </MotionDiv>
  );
}

function UpsellCard({
  addItem,
  product,
  triggerCartFlight,
}: {
  addItem: ReturnType<typeof useCart>["addItem"];
  product: Product;
  triggerCartFlight: ReturnType<typeof useCart>["triggerCartFlight"];
}) {
  const locale = useLocale();
  const meta = useTranslations("CustomerMeta");
  const displayName = localizeMenuName(product.name, locale);
  const imageRef = useRef<HTMLDivElement | null>(null);
  const variant = product.variants.find((candidate) => candidate.isDefault) ?? product.variants[0];
  const price = variant?.sellingPrice ?? product.sellingPrice;
  const canQuickAdd = product.variants.length <= 1 && !product.modifiers.length;

  return (
    <article className="mf-cart-upsell-card grid min-w-0 overflow-hidden rounded-2xl">
      <MediaImage
        alt={displayName}
        aspectClassName="h-24 sm:h-[6.5rem]"
        ref={imageRef}
        sizes="168px"
        src={product.imageUrl}
      />
      <div className="grid min-w-0 gap-2 p-2.5">
        <h3 className="line-clamp-2 min-h-[2.25rem] text-sm font-black leading-tight text-[color:var(--mf-text)]">{displayName}</h3>
        <div className="flex min-w-0 items-center justify-between gap-1.5">
          <span className="min-w-0 truncate text-xs font-black text-[color:var(--mf-ink-accent)]">{formatMoney(price, locale)}</span>
          {canQuickAdd ? (
            <MotionButton
              {...buttonMotion}
              aria-label={meta("addToCart", { product: displayName })}
              className="pressable ripple mf-button-primary grid h-9 w-9 shrink-0 place-items-center rounded-xl text-base font-black"
              onClick={() => {
                const rect = imageRef.current?.getBoundingClientRect();

                hapticTap([8, 20, 8]);
                const added = addItem({
                  productId: product.id,
                  productName: product.name,
                  imageUrl: product.imageUrl,
                  variantId: variant?.id,
                  variantName: variant?.name,
                  unitPrice: price,
                  quantity: 1,
                  modifiers: [],
                });
                if (added && rect) triggerCartFlight(product.imageUrl, rect);
              }}
              type="button"
            >
              +
            </MotionButton>
          ) : (
            <Link
              aria-label={localizeCustomerCopy(product.name + " tanlash", locale)}
              className="mf-button-primary grid h-9 w-9 shrink-0 place-items-center rounded-xl text-sm font-black"
              href={`/product/${product.id}`}
            >
              →
            </Link>
          )}
        </div>
      </div>
    </article>
  );
}

function getUpsellRank(category?: Pick<Category, "code" | "name"> | null): number {
  const normalizedCode = category?.code?.toUpperCase();

  if (normalizedCode && upsellCategoryCodes.includes(normalizedCode)) {
    return upsellCategoryCodes.indexOf(normalizedCode);
  }

  const normalizedName = category?.name.toLowerCase() ?? "";

  if (normalizedName.includes("sauce") || normalizedName.includes("sous")) {
    return 0;
  }

  if (normalizedName.includes("drink") || normalizedName.includes("ichimlik")) {
    return 1;
  }

  if (normalizedName.includes("fast") || normalizedName.includes("fries") || normalizedName.includes("fri")) {
    return 2;
  }

  return Number.POSITIVE_INFINITY;
}
