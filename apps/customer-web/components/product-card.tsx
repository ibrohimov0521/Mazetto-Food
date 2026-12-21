"use client";
import { Heart, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { useEffect, useRef, type RefObject } from "react";
import styles from "./product-card.module.css";
import { conciseProductDetail } from "../lib/product-discovery.mjs";
import { MediaImage } from "./media-image";
import { hapticTap } from "./motion-primitives";
import { cartItemKey, useCart } from "../lib/cart";
import { formatStorefrontMoney } from "../lib/storefront-format.mjs";
import type { Product } from "../lib/types";
import { localizeMenuName } from "../lib/customer-display";

export function ProductCard({ anchorId, compact = false, eager = false, menuContext, product }: {
  anchorId?: string;
  compact?: boolean;
  eager?: boolean;
  menuContext?: string;
  product: Product;
}) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const meta = useTranslations("CustomerMeta");
  const displayName = localizeMenuName(product.name, locale);
  const description = conciseProductDetail(displayName, product.description, product.variants);
  const productHref = `/product/${product.id}${menuContext ? `?${menuContext}` : ""}`;
  const preserveMenuHistory = menuContext ? () => {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?${menuContext}`);
  } : undefined;
  const imageRef = useRef<HTMLDivElement | null>(null);
  const { addItem, isFavorite, items, toggleFavorite, triggerCartFlight, updateQuantity } = useCart();
  const variant = product.variants.find((candidate) => candidate.isDefault) ?? product.variants[0];
  const price = variant?.sellingPrice ?? product.sellingPrice;
  const hasAddons = product.modifiers.length > 0;
  const requiresConfiguration = hasAddons || product.variants.length > 1;
  const quickCartKey = cartItemKey({ productId: product.id, variantId: variant?.id, modifiers: [] });
  const cartLine = items.find((item) => item.key === quickCartKey);
  const initialButtonRef = useRef<HTMLButtonElement | null>(null);
  const increaseButtonRef = useRef<HTMLButtonElement | null>(null);
  const focusAfterChange = useRef<"initial" | "increase" | null>(null);
  useEffect(() => {
    if (focusAfterChange.current === "initial" && !cartLine) {
      initialButtonRef.current?.focus({ preventScroll: true });
      focusAfterChange.current = null;
    } else if (focusAfterChange.current === "increase" && cartLine) {
      increaseButtonRef.current?.focus({ preventScroll: true });
      focusAfterChange.current = null;
    }
  }, [cartLine]);
  const actionControl = cartLine && !requiresConfiguration ? (
    <ProductQuantityControl
      increaseRef={increaseButtonRef}
      onDecrease={(keyboard) => {
        if (keyboard && cartLine.quantity === 1) focusAfterChange.current = "initial";
        hapticTap(8);
        updateQuantity(cartLine.key, cartLine.quantity - 1);
      }}
      onIncrease={() => {
        hapticTap(8);
        updateQuantity(cartLine.key, cartLine.quantity + 1);
      }}
      productName={displayName}
      quantity={cartLine.quantity}
    />
  ) : requiresConfiguration ? (
    <Link aria-label={meta(hasAddons ? "chooseProductOptions" : "chooseVariant", { product: displayName })} className={styles.action + " " + styles.choose + " mz-compact-control"} data-compact-control="choose" href={productHref} onNavigate={preserveMenuHistory} prefetch={menuContext ? false : undefined}>
      {t("tanlash_9c8e93d8")}
    </Link>
  ) : (
    <button
      aria-label={meta("addToCart", { product: displayName })}
      className={styles.action + " mz-compact-control"}
      data-compact-control="add"
      ref={initialButtonRef}
      onClick={(event) => {
        if (event.detail === 0) focusAfterChange.current = "increase";
        const rect = imageRef.current?.getBoundingClientRect();

        hapticTap([10, 24, 10]);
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
        if (!added) focusAfterChange.current = null;
        if (added && rect) triggerCartFlight(product.imageUrl, rect);
      }}
      type="button"
    >
      <Plus aria-hidden="true" size={16} strokeWidth={1.8} />
    </button>
  );

  return (
    <article
      // Lift without scaling/tilting the text and image's rasterized layer.
      data-product-card="true"
      id={anchorId}
      className={`${styles.card} mf-product-card mf-product-card-locked mf-product-card-lift group min-w-0 overflow-hidden ${compact ? "is-compact" : ""}`}
    >
      <div className="mf-product-media-shell relative">
        <Link aria-hidden="true" tabIndex={-1} href={productHref} onNavigate={preserveMenuHistory} prefetch={menuContext ? false : undefined}>
          <MediaImage
            alt={displayName}
            aspectClassName={compact ? "aspect-[1.22/1]" : "aspect-[4/3]"}
            className="mf-product-media"
            ref={imageRef}
            eager={eager}
            fit={product.category?.code === "DRINKS" ? "contain" : "cover"}
            src={product.imageUrl}
            sizes={compact ? "(max-width: 767px) 50vw, (max-width: 1279px) 33vw, 20vw" : "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 360px"}
          />
        </Link>
        <button
          aria-label={isFavorite(product.id) ? meta("removeFavorite", { product: displayName }) : meta("addFavorite", { product: displayName })}
          aria-pressed={isFavorite(product.id)}
          title={isFavorite(product.id) ? meta("removeFavorite", { product: displayName }) : meta("addFavorite", { product: displayName })}
          className={`pressable mf-favorite-button absolute right-2 top-2 grid h-11 w-11 place-items-center rounded-xl text-lg ${isFavorite(product.id) ? "is-active" : ""}`}
          onClick={() => {
            hapticTap(8);
            toggleFavorite(product.id);
          }}
          type="button"
        >
          <Heart aria-hidden="true" size={19} fill={isFavorite(product.id) ? "currentColor" : "none"} />
        </button>
        {product.isCombo ? (
          <span className="absolute left-2.5 top-2.5 rounded-full bg-[#F5CF00] px-2.5 py-1 text-[11px] font-black uppercase text-[#07373A] shadow-[0_10px_22px_rgba(245,207,0,0.28)]">
            {t("set_448ab73b")}</span>
        ) : null}
      </div>
      <div className={compact ? "mf-product-copy grid min-h-0 gap-1.5 p-2.5" : "grid gap-2 p-4"}>
        <div className="relative min-w-0">
          <Link className={styles.title + " mf-product-title min-w-0 break-words font-bold " + (compact ? "text-[13px] sm:text-sm" : "text-lg")} href={productHref} onNavigate={preserveMenuHistory} prefetch={menuContext ? false : undefined}>
            {displayName}
          </Link>
          <span className={`${compact ? "hidden" : "inline-flex mt-1"} mf-product-badge shrink-0 rounded-full bg-white/12 px-2 py-1 text-[11px] font-black text-[#DDFCF3] sm:px-3 sm:text-xs`}>
            {product.preparationTime != null ? meta("minutes", { minutes: product.preparationTime }) : ""}
          </span>
        </div>
        {description ? <p className={styles.description + " mf-product-description"}>{description}</p> : null}
        <div className={styles.actions + " min-w-0"}>
          <span className={`${compact ? "text-[14px] min-[390px]:text-[15px] sm:text-base" : "text-lg"} mf-product-price min-w-0 font-black text-[#F5CF00] ${styles.price}`}>
            {formatStorefrontMoney(price, locale).replace(/\u00a0(?=[^\s]+$)/u, " ")}
          </span>
          {actionControl}
        </div>
      </div>
    </article>
  );
}

function ProductQuantityControl({
  increaseRef,
  onDecrease,
  onIncrease,
  productName,
  quantity,
}: {
  increaseRef: RefObject<HTMLButtonElement | null>;
  onDecrease: (keyboard: boolean) => void;
  onIncrease: () => void;
  productName: string;
  quantity: number;
}) {
  const meta = useTranslations("CustomerMeta");
  return (
    <div className={styles.stepper}>
      <button className="mz-compact-control" data-compact-control="step" aria-label={meta("decreaseQuantity", { product: productName })} onClick={(event) => onDecrease(event.detail === 0)} type="button">−</button>
      <output aria-live="polite">{quantity}</output>
      <button className="mz-compact-control" data-compact-control="step" ref={increaseRef} aria-label={meta("increaseQuantity", { product: productName })} onClick={onIncrease} type="button">+</button>
    </div>
  );
}
