"use client";
import { HoldButton, QuantityDigits } from "@mazetto/ui/quantity-control";
import { useLocale, useTranslations } from "next-intl";

import { Link, useRouter } from "@/i18n/navigation";
import { navigateProduct, productDestination, readCatalogOrigin } from "@/lib/product-transition";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Heart, ShoppingBag } from "lucide-react";
import styles from "./product-detail.module.css";
import { relatedProductChoices } from "@/lib/product-discovery.mjs";
import { ProductAddons } from "@/components/product-addons";
import { MediaImage } from "@/components/media-image";
import { hapticTap } from "@/components/motion-primitives";
import { SiteShell } from "@/components/site-shell";
import { apiFetch } from "@/lib/api";
import { displayProduct } from "@/lib/customer-display";
import { localizeCustomerCopy } from "@/lib/customer-copy.mjs";
import { useCart } from "@/lib/cart";
import { formatStorefrontMoney, formatStorefrontProductCount } from "@/lib/storefront-format.mjs";
import type { Product } from "@/lib/types";
import { menuLocationParams, readMenuLocation } from "@/lib/menu-discovery.mjs";

export default function ProductPage({
  id,
  initialProduct,
}: {
  id: string;
  initialProduct: Product;
}) {
  return (
    <SiteShell bottomDock="product">
      <ProductDetails id={id} key={id} initialProduct={initialProduct} />
    </SiteShell>
  );
}

function ProductDetails({
  id,
  initialProduct,
}: {
  id: string;
  initialProduct: Product;
}) {
  const locale = useLocale();
  const router = useRouter();
  const detailRef = useRef<HTMLElement | null>(null);
  const t = useTranslations("Customer");
  const imageRef = useRef<HTMLDivElement | null>(null);
  const { addItem, cartReady, favoriteDisabled, isFavorite, items, toggleFavorite, triggerCartFlight } = useCart();
  const [product, setProduct] = useState<Product | null>(() =>
    displayProduct(initialProduct, locale),
  );
  const [variantId, setVariantId] = useState<string | undefined>(
    () =>
      initialProduct.variants.find((variant) => variant.isDefault)?.id ??
      initialProduct.variants[0]?.id,
  );
  const [modifierQuantities, setModifierQuantities] = useState<
    Record<string, number>
  >(() =>
    Object.fromEntries(
      initialProduct.modifiers
        .map((link) => [
          link.modifier.id,
          Math.max(link.minSelect ?? 0, link.isRequired ? 1 : 0),
        ])
        .filter(([, quantity]) => Number(quantity) > 0),
    ),
  );
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [menuQuery, setMenuQuery] = useState("");
  const [origin, setOrigin] = useState<ReturnType<typeof readCatalogOrigin>>(null);
  const menuHref = origin?.href ?? (menuQuery ? "/menu?" + menuQuery : "/menu");
  const returnToCatalog = (event: { preventDefault: () => void }) => {
    if (!origin) return;
    event.preventDefault();
    navigateProduct(detailRef.current, () => router.push(menuHref, { scroll: false }), () => productDestination(id, false), origin.scroll);
  };

  useEffect(() => {
    const location = readMenuLocation(new URLSearchParams(window.location.search));
    setMenuQuery(menuLocationParams(location).toString());
    setOrigin(readCatalogOrigin(id));
  }, [id]);

  useEffect(() => {
    let active = true;
    setError(null);
    const branchId = window.localStorage.getItem("mazetto.customer.branchId");
    // SSR already supplied the tenant’s default product; only a chosen branch needs a refresh.
    if (!branchId) return;
    const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : "";
    void apiFetch<Product>(`/customer/menu/products/${id}${query}`)
      .then((data) => {
        if (!active) return;
        setProduct(displayProduct(data, locale));
        setVariantId(
          data.variants.find((variant) => variant.isDefault)?.id ??
            data.variants[0]?.id,
        );
        setModifierQuantities(
          Object.fromEntries(
            data.modifiers
              .map((link) => [
                link.modifier.id,
                Math.max(link.minSelect ?? 0, link.isRequired ? 1 : 0),
              ])
              .filter(([, value]) => Number(value) > 0),
          ),
        );
      })
      .catch((caught: unknown) => {
        if (active && !initialProduct)
          setError(
            caught instanceof Error ? caught.message : "Mahsulot topilmadi.",
          );
      });
    return () => {
      active = false;
    };
  }, [attempt, id, initialProduct, locale]);

  const variant = useMemo(
    () => product?.variants.find((item) => item.id === variantId),
    [product, variantId],
  );
  const selectedModifiers =
    product?.modifiers.filter(
      (link) => (modifierQuantities[link.modifier.id] ?? 0) > 0,
    ) ?? [];
  const unitTotal =
    Number(variant?.sellingPrice ?? product?.sellingPrice ?? 0) +
    selectedModifiers.reduce(
      (sum, link) =>
        sum +
        Number(link.modifier.price) *
          (modifierQuantities[link.modifier.id] ?? 0),
      0,
    );
  const total = unitTotal * quantity;

  if (error)
    return (
      <section className="mx-auto max-w-3xl px-4 py-6">
        <div className="mf-card p-6 text-center" role="alert">
          <h1 className="text-2xl font-black">
            {t("mahsulot_ochilmadi_6468bdee")}
          </h1>
          <p className="mt-3 text-sm">{localizeCustomerCopy(error, locale)}</p>
          <button
            className="mf-button-primary mt-5 px-5 py-3 font-bold"
            onClick={() => setAttempt((value) => value + 1)}
            type="button"
          >
            {t("qayta_urinish_422d2790")}
          </button>
          <Link className="mt-4 block font-bold" href={menuHref} prefetch={false}>
            {t("menyuga_qaytish_1bc4a9f0")}
          </Link>
        </div>
      </section>
    );

  if (!product)
    return (
      <section
        aria-busy="true"
        aria-label={t("mahsulot_yuklanmoqda_ab5f42c8")}
        className="mf-product-detail-stage mf-page-gutter w-full py-4"
      >
        <div className="mf-product-config p-4 sm:p-6">
          <div className="mf-product-overview">
            <div className="skeleton aspect-square rounded-2xl" />
            <div className="grid content-center gap-4">
              <div className="skeleton h-12 rounded-lg" />
              <div className="skeleton h-16 rounded-lg" />
              <div className="skeleton h-8 w-24 rounded-lg" />
            </div>
          </div>
          <div className="skeleton mt-5 h-36 rounded-xl" />
        </div>
      </section>
    );

  const favorite = isFavorite(product.id);
  const cartCount = items.reduce((count, item) => count + item.quantity, 0);
  const cartLabel = locale === "ru" ? "Корзина" : "Savat";
  return (
    <>
      <section ref={detailRef} data-mz-detail-id={id} className="mf-product-detail-stage mf-page-gutter w-full py-4">
        <div className={`mf-product-config ${styles.layout}`}>
          <div className={styles.toolbar}>
            <Link
              aria-label={t("menyuga_qaytish_1bc4a9f0")}
              className={styles.backButton}
              href={menuHref}
              onNavigate={returnToCatalog}
              prefetch={false}
            >
              <ArrowLeft aria-hidden="true" size={20} />
              <span>{t("menyu_e4bc6451")}</span>
            </Link>
            <button
              aria-label={
                favorite
                  ? localizeCustomerCopy("Sevimlilardan olib tashlash", locale)
                  : localizeCustomerCopy("Sevimlilarga qo'shish", locale)
              }
              aria-pressed={favorite}
              disabled={!cartReady || favoriteDisabled(product.id)}
              title={
                favorite
                  ? localizeCustomerCopy("Sevimlilardan olib tashlash", locale)
                  : localizeCustomerCopy("Sevimlilarga qo'shish", locale)
              }
              className={styles.favoriteButton}
              onClick={() => toggleFavorite(product.id)}
              type="button"
            >
              <Heart
                className="mz-favorite-heart"
                aria-hidden="true"
                size={21}
                fill={favorite ? "currentColor" : "none"}
              />
            </button>
          </div>
          <div className="mf-product-overview">
            <MediaImage
              alt={product.name}
              aspectClassName="aspect-square"
              className="mf-product-detail-image rounded-2xl"
              fallbackLabel={product.name}
              fit="contain"
              priority
              ref={imageRef}
              sizes="(max-width: 767px) 40vw, 360px"
              src={product.imageUrl}
            />
            <div className="mf-product-summary min-w-0">
              {product.category?.name ? (
                <p className="text-xs font-bold text-[color:var(--mf-ink-accent)]">
                  {product.category.name}
                </p>
              ) : null}
              <h1 className="mt-2 font-black text-[color:var(--mf-text)]">{product.name}</h1>
              {product.variants.length === 1 && product.variants[0]?.name ? (
                <p className={styles.onlyVariant}>{product.variants[0].name}</p>
              ) : null}
              {product.description?.trim() ? (
                <p className="mf-product-detail-description mt-3 text-sm leading-6 text-[color:var(--mf-text)]">
                  {product.description}
                </p>
              ) : null}
              <p className="mf-product-detail-price mt-4 font-black text-[color:var(--mf-ink-accent)]">
                {formatStorefrontMoney(unitTotal, locale)}
              </p>
              {product.preparationTime != null ? (
                <p className="mt-2 text-xs font-semibold text-[color:var(--mf-text)]">
                  {product.preparationTime} {t("daq_0ff9d687")}
                </p>
              ) : null}
            </div>
          </div>
          <div className={styles.options}>
            {product.variants.length > 1 ? (
              <fieldset>
                <legend className="text-sm font-bold">
                  {t("turini_tanlang_93395dc9")}
                </legend>
                <div className="mf-product-variants mt-2">
                  {product.variants.map((item) => (
                    <label
                      className={`mf-option-row mf-variant-option ${variantId === item.id ? "is-selected" : ""}`}
                      key={item.id}
                    >
                      <input
                        checked={variantId === item.id}
                        name={`variant-${product.id}`}
                        onChange={() => setVariantId(item.id)}
                        type="radio"
                        value={item.id}
                      />
                      <span className="min-w-0">
                        <span className="block font-bold">{item.name}</span>
                        <span className="mt-1 block text-xs text-[color:var(--mf-ink-accent)]">
                          {formatStorefrontMoney(item.sellingPrice, locale)}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
            <ProductAddons
              addons={product.modifiers.map((link) => ({
                ...link.modifier,
                min: Math.max(link.minSelect ?? 0, link.isRequired ? 1 : 0),
                max: Math.min(99,link.maxSelect ?? 99),
              }))}
              quantities={modifierQuantities}
              onChange={(modifierId, count) =>
                setModifierQuantities((current) => ({ ...current, [modifierId]: count }))
              }
              formatPrice={(price) => formatStorefrontMoney(price, locale)}
            />
            <label className="grid gap-2 text-sm font-bold">
              {t("izoh_ixtiyoriy_18cf5a79")}
              <textarea
                className="mf-input min-h-20 resize-y px-3 py-3 font-normal"
                placeholder={t("oshxonaga_izoh_36b0eaf6")}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </label>
          </div>
        </div>
      </section>
      <div className={styles.dock} data-product-purchase-dock>
        <div className={styles.dockContent}>
          <div
            aria-label={t("mahsulot_miqdori_40e73cc3")}
            className={styles.quantity}
            role="group"
          >
            <HoldButton
              aria-label={t("miqdorni_kamaytirish_41a2d3d1")}
              className="mz-compact-control"
              data-compact-control="step"
              disabled={!cartReady || quantity <= 1}
              onStep={() => setQuantity((value) => Math.max(1, value - 1))}
              type="button"
            >
              −
            </HoldButton>
            <output aria-live="polite"><QuantityDigits value={quantity}/></output>
            <HoldButton
              aria-label={t("miqdorni_oshirish_9159d17d")}
              className="mz-compact-control"
              data-compact-control="step"
              disabled={!cartReady || quantity>=99}
              onStep={() => setQuantity((value) => Math.min(99,value + 1))}
              type="button"
            >
              +
            </HoldButton>
          </div>
          <button
            className={styles.add + " mf-button-primary"}
            disabled={!cartReady}
            onClick={() => {
              const rect = imageRef.current?.getBoundingClientRect();
              hapticTap([10, 24, 10]);
              const added = addItem({
                productId: product.id,
                productName: product.name,
                imageUrl: product.imageUrl,
                variantId: variant?.id,
                variantName: variant?.name,
                unitPrice: variant?.sellingPrice ?? product.sellingPrice,
                quantity,
                notes,
                modifiers: selectedModifiers.map(({ modifier }) => ({
                  modifierId: modifier.id,
                  name: modifier.name,
                  price: modifier.price,
                  quantity: modifierQuantities[modifier.id] ?? 1,
                })),
              });
              if (added && rect && rect.bottom > 0 && rect.top < window.innerHeight) triggerCartFlight(product.imageUrl, rect);
            }}
            type="button"
          >
            <span>{t("savatchaga_qo_shish_87a3b40d")}</span>
            <span>{formatStorefrontMoney(total, locale)}</span>
          </button>
          <Link aria-label={cartCount ? cartLabel + ", " + formatStorefrontProductCount(cartCount, locale) : cartLabel} href="/cart" prefetch={false} data-cart-target="true" className={styles.dockCart}>
            <ShoppingBag aria-hidden="true" size={19} />
            {cartCount > 0 ? <span aria-hidden="true">{cartCount > 99 ? "99+" : cartCount}</span> : null}
          </Link>
        </div>
      </div>
      <RelatedProducts key={product.categoryId + ":" + product.id} product={product} menuHref={menuHref} menuQuery={menuQuery} onReturn={returnToCatalog} />
    </>
  );
}

function RelatedProducts({ product, menuHref, menuQuery, onReturn }: { product: Product; menuHref: string; menuQuery: string; onReturn: (event: { preventDefault: () => void }) => void }) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const region = useRef<HTMLElement | null>(null);
  const [items, setItems] = useState<Product[]>([]);
  const [inRange, setInRange] = useState(false);
  const { id, categoryId, miniCategoryId } = product;
  const title = locale === "ru" ? "Похожие блюда" : "O‘xshash taomlar";

  useEffect(() => {
    if (!region.current || inRange) return;
    if (typeof IntersectionObserver !== "function") { setInRange(true); return; }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setInRange(true);
    }, { rootMargin: "240px" });
    observer.observe(region.current);
    return () => observer.disconnect();
  }, [inRange]);

  useEffect(() => {
    if (!inRange || !categoryId) return;
    let active = true;
    const params = new URLSearchParams({ categoryId });
    const branchId = window.localStorage.getItem("mazetto.customer.branchId");
    if (branchId) params.set("branchId", branchId);
    void apiFetch<Product[]>("/customer/menu/products?" + params.toString())
      .then((data) => { if (active && Array.isArray(data)) setItems(relatedProductChoices({ id, categoryId, miniCategoryId: miniCategoryId ?? null }, data)); })
      .catch(() => { /* Suggestions are optional: product ordering remains available. */ });
    return () => { active = false; };
  }, [inRange, id, categoryId, miniCategoryId]);

  return (
    <section ref={region} className={styles.related + " mf-page-gutter"} aria-label={items.length ? title : undefined}>
      {items.length > 0 ? (
        <>
          <h2>{title}</h2>
          <ul className={styles.relatedGrid}>
            {items.map((raw) => {
              const item = displayProduct(raw, locale);
              const price = item.variants.find((variant) => variant.isDefault)?.sellingPrice ?? item.variants[0]?.sellingPrice ?? item.sellingPrice;
              return (
                <li key={item.id}>
                  <Link href={"/product/" + encodeURIComponent(item.id) + (menuQuery ? "?" + menuQuery : "")} prefetch={false}>
                    <MediaImage alt="" src={item.imageUrl} aspectClassName="aspect-[4/3]" sizes="(max-width: 767px) 45vw, 240px" />
                    <span>{item.name}</span>
                    <strong>{formatStorefrontMoney(price, locale)}</strong>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      <Link className={styles.backButton} href={menuHref} onNavigate={onReturn} prefetch={false}>{t("menyuga_qaytish_1bc4a9f0")}</Link>
    </section>
  );
}
