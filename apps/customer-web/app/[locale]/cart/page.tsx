"use client";
import { useLocale, useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { CartUpsell } from "@/components/cart-upsell";
import { OrderActionBar } from "@/components/order-action-bar";
import { ArrowLeft, MapPin, ShoppingBag } from "lucide-react";
import "../checkout/checkout.css";
import {
  MotionDiv,
  hapticTap,
  pageMotion,
  sectionMotion,
} from "@/components/motion-primitives";
import { MediaImage } from "@/components/media-image";
import { SiteShell } from "@/components/site-shell";
import { apiFetch } from "@/lib/api";
import { selectCartSuggestions } from "@/lib/cart-suggestions.mjs";
import { cartItemTotal } from "@/lib/cart-item-total.mjs";
import { cartReviewPricing, customerOrderItemsPayload, verifiedQuoteSetOffer } from "@/lib/cart-review.mjs";
import {
  displayProducts,
  localizeMenuName,
} from "@/lib/customer-display";
import { localizeCustomerCopy } from "@/lib/customer-copy.mjs";
import { useCart } from "@/lib/cart";
import { formatStorefrontMoney, formatStorefrontProductCount } from "@/lib/storefront-format.mjs";
import { CheckoutAddress } from "@/components/checkout-address";
import type { Product } from "@/lib/types";

type CartQuote = { subtotal: string; deliveryFee: string; total: string };
type QuoteRequest = { body: string; accessToken: string };
type SetComparison = { productId: string; name: string; subtotal: string; savings: string };
type CompareResult = { request: QuoteRequest; loading: boolean; error: boolean; offer: SetComparison | null; priceUpdated?: boolean; needsVariant?: boolean };

type QuoteResult =
  | { request: QuoteRequest; quote: CartQuote; error: false }
  | { request: QuoteRequest; quote: null; error: true };

export default function CartPage() {
  const { items } = useCart();
  return (
    <SiteShell {...(items.length ? { bottomDock: "cart" as const } : {})}>
      <CartReview />
    </SiteShell>
  );
}

function CartReview() {
  const locale = useLocale();
  const meta = useTranslations("CustomerMeta");
  const t = useTranslations("Customer");
  const {
    customer,
    customerReady,
    items,
    removeItem,
    subtotal,
    updateQuantity,
    fulfillment,
    fulfillmentConfirmed,
    openFulfillment,
  } = useCart();
  const [catalog, setCatalog] = useState<{ branchId: string | null; products: Product[] } | null>(null);
  const selectedBranchId = fulfillmentConfirmed ? fulfillment?.branchId ?? null : null;
  // Guest/legacy carts may still contain lines without an image snapshot.
  const needsImageFallback = items.some((item) => !item.imageUrl);
  const shouldLoadCatalog = items.length > 0 && Boolean(selectedBranchId || needsImageFallback);
  const [quoteResult, setQuoteResult] = useState<QuoteResult | null>(null);
  const [quoteRetry, setQuoteRetry] = useState(0);
  const accessToken = customer?.accessToken;
  const pickup = fulfillment?.type === "PICKUP";
  const destinationReady = Boolean(
    fulfillmentConfirmed && fulfillment?.branchId && (pickup || fulfillment.location),
  );
  const body = destinationReady && items.length && fulfillment
    ? JSON.stringify({
        branchId: fulfillment.branchId,
        type: fulfillment.type,
        deliveryLocation: pickup ? undefined : fulfillment.location,
        items: customerOrderItemsPayload(items),
      })
    : null;
  const quoteRequest = useMemo(
    () => body && accessToken ? { body, accessToken, retry: quoteRetry } : null,
    [accessToken, body, quoteRetry],
  );
  const currentQuote = quoteRequest && quoteResult?.request === quoteRequest ? quoteResult : null;
  const quotePending = Boolean(quoteRequest && !currentQuote);
  const pricing = cartReviewPricing(subtotal, currentQuote?.quote);
  const comparisonController = useRef<{ request: QuoteRequest; signal: AbortController } | null>(null);
  const [comparison, setComparison] = useState<CompareResult | null>(null);
  const visibleComparison = comparison?.request === quoteRequest ? comparison : null;
  const canCompareSet = Boolean(quoteRequest && pricing.quoted && new Set(items.map(({ productId }) => productId)).size >= 2
    && items.every((item) => Number.isSafeInteger(item.quantity) && !item.notes?.trim() && !item.modifiers?.length));

  useEffect(() => () => {
    const pending = comparisonController.current;
    if (pending?.request === quoteRequest) {
      pending.signal.abort();
      comparisonController.current = null;
    }
  }, [quoteRequest]);

  async function compareSet() {
    if (!quoteRequest || visibleComparison?.loading || comparisonController.current?.request === quoteRequest) return;
    comparisonController.current?.signal.abort();
    const controller = new AbortController();
    const request = quoteRequest;
    comparisonController.current = { request, signal: controller };
    setComparison({ request, loading: true, offer: null, error: false });
    try {
      const response = await apiFetch<CartQuote & { setComparison?: SetComparison | null; setComparisonStatus?: "VARIANT_SELECTION_REQUIRED" }>("/customer/checkout/quote", {
        method: "POST",
        accessToken: request.accessToken,
        body: JSON.stringify({ ...JSON.parse(request.body), compareSet: true }),
        signal: controller.signal,
      });
      if (controller.signal.aborted || comparisonController.current?.signal !== controller) return;
      const refreshed = cartReviewPricing(0, response);
      if (!refreshed.quoted) {
        setComparison({ request, loading: false, offer: null, error: true });
        return;
      }
      const offer = response.setComparison;
      const needsVariant = response.setComparisonStatus === "VARIANT_SELECTION_REQUIRED";
      const verified = needsVariant ? null : verifiedQuoteSetOffer(response.subtotal, offer);
      setQuoteResult({ request, quote: response, error: false });
      setComparison({
        request, loading: false, offer: verified,
        error: !needsVariant && offer !== null && !verified,
        needsVariant,
        priceUpdated: pricing.subtotal !== refreshed.subtotal ||
          pricing.deliveryFee !== refreshed.deliveryFee || pricing.total !== refreshed.total,
      });
    } catch {
      if (!controller.signal.aborted && comparisonController.current?.signal === controller) {
        setComparison({ request, loading: false, offer: null, error: true });
      }
    } finally {
      if (comparisonController.current?.signal === controller) comparisonController.current = null;
    }
  }

  const quoteProcessing = quotePending || visibleComparison?.loading === true;
  const checkoutBlocked = Boolean(accessToken && (quoteProcessing || currentQuote?.error));
  const feeText = pricing.deliveryFee !== null
    ? pricing.deliveryFee > 0
      ? formatStorefrontMoney(pricing.deliveryFee, locale)
      : t("bepul_e462cc49")
    : t(quotePending
        ? "hisoblanmoqda_82915ab1"
        : !destinationReady
          ? "cart_fee_after_address"
          : !accessToken
            ? "cart_fee_after_verification"
            : "cart_quote_unavailable");
  const destinationAction = destinationReady
    ? t(pickup ? "cart_change_branch" : "manzilni_o_zgartirish_928ae6cc")
    : t(pickup ? "filial_tanlash_0ab2f13f" : "cart_choose_address");

  useEffect(() => {
    if (!quoteRequest) return;
    const { body, accessToken } = quoteRequest;
    const controller = new AbortController();
    // Batch rapid quantity taps into one request. Checkout verifies again.
    const timer = window.setTimeout(async () => {
      try {
        const quote = await apiFetch<CartQuote>("/customer/checkout/quote", {
          accessToken,
          body,
          method: "POST",
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setQuoteResult(cartReviewPricing(0, quote).quoted
            ? { request: quoteRequest, quote, error: false }
            : { request: quoteRequest, quote: null, error: true });
        }
      } catch {
        if (!controller.signal.aborted) {
          setQuoteResult({ request: quoteRequest, quote: null, error: true });
        }
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [quoteRequest]);
  const matchingCatalog = catalog?.branchId === selectedBranchId ? catalog : null;
  const catalogImageByProductId = useMemo(
    () => new Map(matchingCatalog?.products.map((product) => [product.id, product.imageUrl])),
    [matchingCatalog],
  );
  const optionalProducts = useMemo(
    () => selectedBranchId && matchingCatalog
      ? displayProducts(selectCartSuggestions(matchingCatalog.products, items), locale)
      : [],
    [items, locale, matchingCatalog, selectedBranchId],
  );

  useEffect(() => {
    if (!shouldLoadCatalog) return;
    let active = true;
    const query = selectedBranchId ? `?branchId=${encodeURIComponent(selectedBranchId)}` : "";
    // This is optional, never on the critical quote path. Re-use the catalog independently of quantity and locale.
    void apiFetch<Product[]>(`/customer/menu/products${query}`)
      .then((products) => {
        if (active) setCatalog({ branchId: selectedBranchId, products });
      })
      .catch(() => {
        if (active) setCatalog(null);
      });
    return () => { active = false; };
  }, [selectedBranchId, shouldLoadCatalog]);

  return (
    <MotionDiv
      {...pageMotion}
      className="mf-cart-page mf-page-gutter grid w-full gap-5 pt-5 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,360px)]"
      data-with-cart-dock={items.length > 0 || undefined}
    >
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 flex-1">
            <Link className="mf-cart-menu-link" href="/menu">
              <ArrowLeft size={18} aria-hidden="true" />
              {t("menyuga_qaytish_1bc4a9f0")}
            </Link>
            <h1 className="text-2xl font-black text-[color:var(--mf-text)]">
              {t("savatcha_7a2af186")}
            </h1>
          </div>
          <span className="text-sm font-bold text-[color:var(--mf-ink-accent)]">
            {formatStorefrontProductCount(items.reduce((count, item) => count + item.quantity, 0), locale)}
          </span>
        </div>

        {items.length ? (
          <MotionDiv {...sectionMotion} className="mt-5 grid gap-3">
            {items.map((item) => (
              <div
                className="mf-cart-row grid min-w-0 grid-cols-[80px_minmax(0,1fr)] gap-3 py-3 sm:grid-cols-[96px_minmax(0,1fr)]"
                key={item.key}
              >
                <MediaImage
                  alt={item.productName}
                  aspectClassName="h-20 w-20 sm:h-24 sm:w-24"
                  className="rounded-2xl"
                  sizes="96px"
                  src={
                    item.imageUrl || catalogImageByProductId.get(item.productId)
                  }
                />
                <div className="min-w-0">
                  <div className="flex min-w-0 justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="break-words font-bold leading-snug text-[color:var(--mf-text)]">
                        {localizeMenuName(item.productName, locale)}
                      </h2>
                      <p className="text-sm text-[color:var(--mf-muted)]">
                        {localizeMenuName(item.variantName, locale) ||
                          t("oddiy_fcb3a5e4")}
                      </p>
                    </div>
                    <button
                      aria-label={localizeCustomerCopy(
                        item.productName + " savatdan olib tashlash",
                        locale,
                      )}
                      title={t("savatdan_olib_tashlash_5e8a59da")}
                      className="pressable grid h-11 w-11 shrink-0 place-items-center rounded-xl text-xl text-[color:var(--mf-ink-accent)]"
                      onClick={() => removeItem(item.key)}
                      type="button"
                    >
                      &#215;
                    </button>
                  </div>
                  {item.modifiers.length ? (
                    <p className="mt-1 break-words text-sm font-semibold text-[color:var(--mf-ink-accent)]">
                      {item.modifiers
                        .map(
                          (modifier) =>
                            `${localizeMenuName(modifier.name, locale)}${(modifier.quantity ?? 1) > 1 ? ` ×${modifier.quantity}` : ""}`,
                        )
                        .join(", ")}
                    </p>
                  ) : null}
                  {item.notes ? (
                    <p className="mt-1 break-words text-xs font-semibold text-[color:var(--mf-muted)]">
                      {t("izoh_70aacec3")} {item.notes}
                    </p>
                  ) : null}
                  <div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-3">
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        aria-label={t("cart_decrease_quantity", { product: localizeMenuName(item.productName, locale) })}
                        className="mz-compact-control size-[44px] shrink-0"
                        data-compact-control="step"
                        onClick={() => {
                          hapticTap(8);
                          updateQuantity(item.key, item.quantity - 1);
                        }}
                        type="button"
                      >
                        −
                      </button>
                      <span
                        className="mf-count-pop w-8 text-center font-bold text-[color:var(--mf-text)]"
                        key={item.quantity}
                      >
                        {item.quantity}
                      </span>
                      <button
                        aria-label={t("cart_increase_quantity", { product: localizeMenuName(item.productName, locale) })}
                        className="mz-compact-control size-[44px] shrink-0"
                        data-compact-control="step"
                        onClick={() => {
                          hapticTap(8);
                          updateQuantity(item.key, item.quantity + 1);
                        }}
                        type="button"
                      >
                        +
                      </button>
                    </div>
                    <span className="min-w-0 break-words text-right font-black text-[color:var(--mf-ink-accent)]">
                      {formatStorefrontMoney(cartItemTotal(item), locale)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </MotionDiv>
        ) : (
          <div className="mt-5 py-8 text-center">
            <p className="font-bold text-[color:var(--mf-text)]">
              {t("savatchangiz_hozircha_bo_sh_44282cb8")}
            </p>
          </div>
        )}

        {items.length ? (
          <section
            className="mf-cart-summary min-w-0 h-fit"
            aria-label={t("buyurtma_xulosasi_db1cafac")}
          >
            <h2 className="text-2xl font-black text-[color:var(--mf-text)]">
              {t("xulosa_39195b11")}
            </h2>
            {customerReady && !customer?.accessToken ? (
              <div className="mf-surface-note mt-4 rounded-2xl px-4 py-3 text-sm font-bold">
                {t("buyurtma_berish_uchun_telefon_raqaming_9bc83fb6")}
              </div>
            ) : null}
            <div className="mf-cart-destination mt-4">
              {pickup ? <ShoppingBag size={22} aria-hidden="true" /> : <MapPin size={22} aria-hidden="true" />}
              <div className="min-w-0">
                <strong>{t(pickup ? "olib_ketish_903d19bf" : "yetkazish_manzili_1de1c8d6")}</strong>
                {destinationReady && fulfillment ? (
                  pickup ? <p>{fulfillment.branchAddress || fulfillment.branchName}</p>
                    : fulfillment.location ? <CheckoutAddress location={fulfillment.location} /> : null
                ) : (
                  <p>{t(pickup ? "filial_tanlang_5c7edf5a" : "manzil_hali_tanlanmagan_f53fd2a0")}</p>
                )}
                {destinationReady ? (
                  <button className="mf-location-button mt-2 min-h-11" type="button" onClick={openFulfillment}>
                    {destinationAction}
                  </button>
                ) : null}
              </div>
            </div>
            <div className="grid gap-3 pb-4" aria-live="polite">
              {pickup && (quotePending || currentQuote?.error) ? (
                <p className="text-sm font-bold text-[color:var(--mf-muted)]">
                  {t(quotePending ? "hisoblanmoqda_82915ab1" : "cart_quote_unavailable")}
                </p>
              ) : null}
              {currentQuote?.error ? (
                <button
                  className="mf-location-button min-h-11 justify-self-end"
                  type="button"
                  onClick={() => setQuoteRetry((count) => count + 1)}
                >
                  {t("qayta_urinish_422d2790")}
                </button>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>

      {canCompareSet ? (
        <section className="mf-checkout-card grid gap-2 p-4" aria-labelledby="cart-set-comparison-title">
          <h2 className="font-bold text-[color:var(--mf-text)]" id="cart-set-comparison-title">{t("cart_set_title")}</h2>
          {(!visibleComparison || visibleComparison.loading || visibleComparison.error) && (
            <button type="button" className="mf-location-button min-h-11 justify-self-start"
              disabled={visibleComparison?.loading} onClick={() => void compareSet()}>
              {t(visibleComparison?.loading ? "hisoblanmoqda_82915ab1" : "cart_set_compare")}
            </button>
          )}
          <div aria-live="polite">
            {visibleComparison?.priceUpdated ? <p>{t("cart_price_updated")}</p> : null}
            {visibleComparison?.error ? <p>{t("cart_set_error")}</p> : null}
            {visibleComparison && !visibleComparison.loading && !visibleComparison.error
              ? visibleComparison.offer ? (
                <>
                  <p className="font-semibold">{t("cart_set_savings", {
                    name: localizeMenuName(visibleComparison.offer.name, locale),
                    amount: formatStorefrontMoney(visibleComparison.offer.savings, locale),
                  })}</p>
                  <p className="text-sm text-[color:var(--mf-muted)]">{t("cart_set_shipping_note")}</p>
                  <Link className="mf-location-button mt-2 inline-flex min-h-11 items-center" href={`/product/${encodeURIComponent(visibleComparison.offer.productId)}`}>
                    {t("cart_set_details")}
                  </Link>
                </>
              ) : <p>{t(visibleComparison.needsVariant ? "cart_set_choose_variant" : "cart_set_none")}</p>
              : null}
          </div>
        </section>
      ) : null}
      <CartUpsell products={optionalProducts} />

      {items.length ? (
        <OrderActionBar
          total={pricing.total}
          {...(!pickup ? { feeLabel: t("yetkazib_berish_199c427a"), fee: feeText } : {})}
          totalLabel={t(pricing.quoted ? "jami_52cea6a5" : "cart_subtotal")}
          label={destinationReady
            ? accessToken ? meta("checkout") : t("telefonni_tasdiqlang_517d50f6")
            : destinationAction}
          {...(checkoutBlocked
            ? { disabled: true, busy: quoteProcessing }
            : destinationReady
              ? { href: accessToken ? "/checkout" : "/checkout?auth=1" }
              : { onConfirm: openFulfillment })}
        />
      ) : null}
    </MotionDiv>
  );
}
