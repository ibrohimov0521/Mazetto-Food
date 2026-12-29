"use client";
import { HoldButton, QuantityDigits } from "@mazetto/ui/quantity-control";
import { Heart } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { navigateProduct, productDestination, rememberCatalogOrigin } from "@/lib/product-transition";
import { useId, useRef } from "react";
import styles from "./product-card.module.css";
import { conciseLocalizedProductDetail, splitDrinkTitleVolume } from "../lib/product-discovery.mjs";
import { MediaImage } from "./media-image";
import { hapticTap } from "./motion-primitives";
import { cartItemKey, useCart } from "../lib/cart";
import { formatStorefrontMoney } from "../lib/storefront-format.mjs";
import type { Product } from "../lib/types";
import { localizeMenuName } from "../lib/customer-display";

export function ProductCard({ anchorId, compact = false, eager = false, deferImage = false, stableImage = false, menuContext, product }: {
  anchorId?: string;
  compact?: boolean;
  eager?: boolean;
  deferImage?: boolean;
  stableImage?: boolean;
  menuContext?: string;
  product: Product;
}) {
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const cardRef = useRef<HTMLElement | null>(null);
  const t = useTranslations("Customer");
  const meta = useTranslations("CustomerMeta");
  const displayName = localizeMenuName(product.name, locale);
  const drinkTitle = splitDrinkTitleVolume(displayName, product.category?.code);
  const description = conciseLocalizedProductDetail(displayName, product.description, product.variants, locale);
  const productHref = `/product/${product.id}${menuContext ? `?${menuContext}` : ""}`;
  const openProduct = (event: { preventDefault: () => void }) => {
    if (menuContext) window.history.replaceState(window.history.state, "", `${window.location.pathname}?${menuContext}`);
    rememberCatalogOrigin(product.id, pathname, window.location.search);
    event.preventDefault();
    navigateProduct(cardRef.current, () => router.push(productHref), () => productDestination(product.id, true));
  };
  const imageRef = useRef<HTMLDivElement | null>(null);
  const { addItem, cartReady, favoriteDisabled, isFavorite, items, toggleFavorite, triggerCartFlight, changeQuantityBy } = useCart();
  const variant = product.variants.find((candidate) => candidate.isDefault) ?? product.variants[0];
  const price = variant?.sellingPrice ?? product.sellingPrice;
  const detailHint = useId();
  // Optional extras never block adding the plain item. Ambiguous sizes and
  // mandatory extras must be explicitly reviewed in the product screen.
  const needsDetails = product.variants.length > 1 ||
    product.modifiers.some((item) => item.isRequired || (item.minSelect ?? 0) > 0);
  const quickCartKey = cartItemKey({ productId: product.id, variantId: variant?.id, modifiers: [] });
  const productLines = items.filter((item) => item.productId === product.id);
  const baseLine = productLines.find((item) => item.key === quickCartKey);
  const decreaseLine = baseLine ?? (productLines.length === 1 ? productLines[0] : undefined);
  const quantity = productLines.reduce((sum, item) => sum + item.quantity, 0);
  const addPlain = () => {
    if (!cartReady || needsDetails || (baseLine?.quantity ?? 0) >= 99) return;
    hapticTap(8);
    if (baseLine) {
      changeQuantityBy(baseLine.key, 1);
      return;
    }
    const rect = imageRef.current?.getBoundingClientRect();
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
  };
  const detailsCopy = locale === "ru" ? "Нажмите на товар, чтобы настроить" : "Sozlash uchun mahsulotni bosing";

  return (
    <article
      // Lift without scaling/tilting the text and image's rasterized layer.
      data-product-card="true"
      data-mz-card-id={product.id}
      ref={cardRef}
      id={anchorId}
      className={`${styles.card} mf-product-card mf-product-card-locked mf-product-card-lift group min-w-0 overflow-hidden ${compact ? "is-compact" : ""}`}
    >
      <div className="mf-product-media-shell relative">
        <Link aria-hidden="true" tabIndex={-1} href={productHref} onNavigate={openProduct} prefetch={false}>
          <MediaImage
            alt={displayName}
            aspectClassName={compact ? "aspect-[1.22/1]" : "aspect-[4/3]"}
            className="mf-product-media"
            ref={imageRef}
            eager={eager}
            deferUntilNear={deferImage}
            stableHydration={stableImage}
            fit={product.category?.code === "DRINKS" ? "contain" : "cover"}
            src={product.imageUrl}
            sizes={compact ? "(max-width: 767px) 50vw, (max-width: 1279px) 33vw, 20vw" : "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 360px"}
          />
        </Link>
        <button
          aria-label={isFavorite(product.id) ? meta("removeFavorite", { product: displayName }) : meta("addFavorite", { product: displayName })}
          aria-pressed={isFavorite(product.id)}
          disabled={!cartReady || favoriteDisabled(product.id)}
          title={isFavorite(product.id) ? meta("removeFavorite", { product: displayName }) : meta("addFavorite", { product: displayName })}
          className={`pressable mf-favorite-button absolute right-2 top-2 grid h-11 w-11 place-items-center rounded-xl text-lg ${isFavorite(product.id) ? "is-active" : ""}`}
          onClick={() => {
            hapticTap(8);
            toggleFavorite(product.id);
          }}
          type="button"
        >
          <Heart className="mz-favorite-heart" aria-hidden="true" size={19} fill={isFavorite(product.id) ? "currentColor" : "none"} />
        </button>
        <div className={styles.mediaActions}>
          <ProductQuantityControl
            {...(needsDetails ? { desc: detailHint } : {})}
            preventAdd={!cartReady || needsDetails || (baseLine?.quantity ?? 0) >= 99}
            preventDecrease={!cartReady || !decreaseLine}
            onDecrease={() => {
              if (!decreaseLine) return;
              hapticTap(8);
              changeQuantityBy(decreaseLine.key, -1);
            }}
            onIncrease={addPlain}
            productName={displayName}
            quantity={quantity}
          />
        </div>
        {product.isCombo ? (
          <span className="absolute left-2.5 top-2.5 rounded-full bg-[#F5CF00] px-2.5 py-1 text-[11px] font-black uppercase text-[#07373A] shadow-[0_10px_22px_rgba(245,207,0,0.28)]">
            {t("set_448ab73b")}</span>
        ) : null}
      </div>
      <div className={compact ? "mf-product-copy grid min-h-0 gap-1.5 p-2.5" : "grid gap-2 p-4"}>
        <div className="relative min-w-0">
          <Link className={styles.title + (drinkTitle ? " " + styles.titleWithVolume : "") + " mf-product-title min-w-0 break-words font-bold " + (compact ? "text-[13px] sm:text-sm" : "text-lg")} href={productHref} onNavigate={openProduct} prefetch={false}>
            {drinkTitle ? <>
              <span className={styles.drinkName}>{drinkTitle.name}</span>{drinkTitle.separator}
              <span className={styles.drinkVolume} data-drink-volume>{drinkTitle.volume}</span>
            </> : displayName}
          </Link>
          <span className={`${compact ? "hidden" : "inline-flex mt-1"} mf-product-badge shrink-0 rounded-full bg-white/12 px-2 py-1 text-[11px] font-black text-[#DDFCF3] sm:px-3 sm:text-xs`}>
            {product.preparationTime != null ? meta("minutes", { minutes: product.preparationTime }) : ""}
          </span>
        </div>
        {description ? <p className={styles.description + " mf-product-description"}>{description}</p> : null}
        {needsDetails && <span id={detailHint} className={styles.detailHint}>{detailsCopy}</span>}
        <div className={styles.actions + " mf-product-price-row min-w-0"}>
          <span className={`${compact ? "text-[14px] min-[390px]:text-[15px] sm:text-base" : "text-lg"} mf-product-price min-w-0 font-black text-[#F5CF00] ${styles.price}`}>
            {formatStorefrontMoney(price, locale).replace(/\u00a0(?=[^\s]+$)/u, " ")}
          </span>
        </div>

      </div>
    </article>
  );
}

function ProductQuantityControl({
  desc, onDecrease, onIncrease, preventAdd, preventDecrease, productName, quantity,
}: {
  desc?: string;
  onDecrease: () => void;
  onIncrease: () => void;
  preventAdd: boolean;
  preventDecrease: boolean;
  productName: string;
  quantity: number;
}) {
  const meta = useTranslations("CustomerMeta");
  return (
    <div className={styles.stepper} role="group" aria-label={productName}>
      <HoldButton className="mz-compact-control" data-compact-control="step" aria-label={meta("decreaseQuantity", { product: productName })} disabled={preventDecrease} onStep={onDecrease} type="button">−</HoldButton>
      <output aria-live="polite"><QuantityDigits value={quantity}/></output>
      <HoldButton className="mz-compact-control" data-compact-control="add" aria-label={meta(quantity ? "increaseQuantity" : "addToCart", { product: productName })} aria-describedby={desc} disabled={preventAdd} onStep={onIncrease} type="button">+</HoldButton>
    </div>
  );
}
