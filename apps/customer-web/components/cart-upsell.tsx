"use client";

import { useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { MediaImage } from "./media-image";
import { hapticTap } from "./motion-primitives";
import { formatMoney, useCart } from "../lib/cart";
import { groupCartSuggestions, readCartSuggestionPrice } from "../lib/cart-suggestions.mjs";
import type { Product } from "../lib/types";

export function CartUpsell({ products }: { products: Product[] }) {
  const t = useTranslations("Customer");
  const { addItem, triggerCartFlight } = useCart();

  if (!products.length) return null;

  return (
    <aside aria-labelledby="cart-suggestions-heading" className="mf-cart-recommendations min-w-0" data-cart-suggestions>
      <h2 className="font-black text-[color:var(--mf-text)]" id="cart-suggestions-heading">{t("cart_suggestions_title")}</h2>
      <p className="mt-1 text-sm text-[color:var(--mf-muted)]">{t("cart_suggestions_optional")}</p>
      {groupCartSuggestions(products).map(({ category, products: options }) => (
        <section key={category.id} className="pt-3">
          <h3 className="mb-1 text-sm font-bold text-[color:var(--mf-ink-accent)]">{category.name}</h3>
          <div className="mf-upsell-grid">
            {options.map((product) => (
              <UpsellCard addItem={addItem} key={product.id} product={product} triggerCartFlight={triggerCartFlight} />
            ))}
          </div>
        </section>
      ))}
    </aside>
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
  const t = useTranslations("Customer");
  const meta = useTranslations("CustomerMeta");
  const imageRef = useRef<HTMLDivElement | null>(null);
  const variant = product.variants.find((candidate) => candidate.isDefault) ?? product.variants[0];
  const price = readCartSuggestionPrice(product);
  if (price === null) return null;
  const canQuickAdd = product.variants.length <= 1 && product.modifiers.length === 0;

  return (
    <article className="grid min-w-0 grid-cols-[56px_minmax(0,1fr)_auto] items-center gap-2 rounded-2xl border border-[color:var(--mf-border)] bg-[color:var(--mf-raised)] p-2">
      <MediaImage
        alt=""
        aspectClassName="h-14 rounded-lg"
        fit="contain"
        ref={imageRef}
        sizes="56px"
        src={product.imageUrl}
      />
      <div className="min-w-0">
        <h4 className="[overflow-wrap:anywhere] text-sm font-bold leading-tight text-[color:var(--mf-text)]">{product.name}</h4>
        <p className="mt-1 text-xs font-bold text-[color:var(--mf-ink-accent)]">
          {canQuickAdd ? formatMoney(price, locale) : t("cart_suggestion_catalog_price", { price: formatMoney(price, locale) })}
        </p>
      </div>
      {canQuickAdd ? (
        <button
          aria-label={meta("addToCart", { product: product.name })}
          className="mf-button-primary grid min-h-11 min-w-11 shrink-0 place-items-center rounded-xl"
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
          <Plus aria-hidden="true" size={19} />
        </button>
      ) : (
        <Link
          aria-label={t("cart_suggestion_choose", { product: product.name })}
          className="mf-button-primary grid min-h-11 min-w-11 shrink-0 place-items-center rounded-xl px-2 text-xs font-bold"
          href={`/product/${product.id}`}
          prefetch={false}
        >
          {t("tanlash_9c8e93d8")}
        </Link>
      )}
    </article>
  );
}
