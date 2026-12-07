"use client";
import { useLocale, useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { useEffect, useMemo, useState } from "react";
import { CartUpsell } from "@/components/cart-upsell";
import { OrderActionBar } from "@/components/order-action-bar";
import { MapPin, ShoppingBag } from "lucide-react";
import "../checkout/checkout.css";
import {
  AnimatedMoney,
  MotionDiv,
  hapticTap,
  pageMotion,
  sectionMotion,
} from "@/components/motion-primitives";
import { MediaImage } from "@/components/media-image";
import { SiteShell } from "@/components/site-shell";
import { apiFetch } from "@/lib/api";
import { cartItemTotal } from "@/lib/cart-item-total.mjs";
import { cartReviewPricing, customerOrderItemsPayload } from "@/lib/cart-review.mjs";
import {
  displayCategory,
  displayProducts,
  localizeMenuName,
} from "@/lib/customer-display";
import { localizeCustomerCopy } from "@/lib/customer-copy.mjs";
import { useCart } from "@/lib/cart";
import type { Category, Product } from "@/lib/types";

type CartQuote = { subtotal: string; deliveryFee: string; total: string };
type QuoteRequest = { body: string; accessToken: string };
type QuoteResult =
  | { request: QuoteRequest; quote: CartQuote; error: false }
  | { request: QuoteRequest; quote: null; error: true };

export default function CartPage() {
  return (
    <SiteShell>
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
  const [catalogProducts, setCatalogProducts] = useState<Product[]>([]);
  const [catalogCategories, setCatalogCategories] = useState<Category[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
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
  const cartProductKey = useMemo(
    () =>
      items
        .map((item) => item.productId)
        .sort()
        .join("|"),
    [items],
  );
  const catalogImageByProductId = useMemo(
    () =>
      new Map(catalogProducts.map((product) => [product.id, product.imageUrl])),
    [catalogProducts],
  );

  useEffect(() => {
    if (!items.length) {
      setCatalogProducts([]);
      setCatalogCategories([]);
      setCatalogLoading(false);
      return;
    }

    let cancelled = false;
    setCatalogLoading(true);
    const branchId = window.localStorage.getItem("mazetto.customer.branchId");
    const branchQuery = branchId
      ? `?branchId=${encodeURIComponent(branchId)}`
      : "";

    Promise.all([
      apiFetch<Category[]>(`/customer/menu/categories${branchQuery}`),
      apiFetch<Product[]>(`/customer/menu/products${branchQuery}`),
    ])
      .then(([nextCategories, nextProducts]) => {
        if (cancelled) {
          return;
        }

        setCatalogCategories(
          nextCategories.map((category) => displayCategory(category, locale)),
        );
        setCatalogProducts(displayProducts(nextProducts, locale));
      })
      .catch(() => {
        if (cancelled) {
          return;
        }

        setCatalogCategories([]);
        setCatalogProducts([]);
      })
      .finally(() => {
        if (!cancelled) {
          setCatalogLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cartProductKey, items.length, locale]);

  return (
    <MotionDiv
      {...pageMotion}
      className="mf-cart-page mf-page-gutter grid w-full gap-5 pt-5 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,360px)]"
    >
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-black text-[color:var(--mf-text)]">
              {t("savatcha_7a2af186")}
            </h1>
          </div>
          <span className="text-sm font-bold text-[color:var(--mf-ink-accent)]">
            {items.reduce((count, item) => count + item.quantity, 0)}{" "}
            {t("ta_mahsulot_27250bf2")}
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
                        className="pressable mf-quantity-button size-[44px] shrink-0 rounded-full font-bold"
                        onClick={() => {
                          hapticTap(8);
                          updateQuantity(item.key, item.quantity - 1);
                        }}
                        type="button"
                      >
                        -
                      </button>
                      <span
                        className="mf-count-pop w-8 text-center font-bold text-[color:var(--mf-text)]"
                        key={item.quantity}
                      >
                        {item.quantity}
                      </span>
                      <button
                        aria-label={t("cart_increase_quantity", { product: localizeMenuName(item.productName, locale) })}
                        className="pressable mf-quantity-button size-[44px] shrink-0 rounded-full font-bold"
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
                      <AnimatedMoney value={cartItemTotal(item)} />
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
            <Link
              className="pressable ripple mf-button-primary mt-4 inline-flex px-5 py-3 font-bold"
              href="/menu"
            >
              {t("menyuga_o_tish_cd33f01c")}
            </Link>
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
                <p>
                  {destinationReady && fulfillment
                    ? pickup
                      ? fulfillment.branchAddress
                      : [fulfillment.location?.address, fulfillment.location?.house].filter(Boolean).join(", ")
                    : t(pickup ? "filial_tanlang_5c7edf5a" : "manzil_hali_tanlanmagan_f53fd2a0")}
                </p>
                <button
                  className="mf-location-button mt-2 min-h-11"
                  type="button"
                  onClick={openFulfillment}
                >
                  {destinationAction}
                </button>
              </div>
            </div>
            <div className="grid gap-3 pb-4" aria-live="polite">
              <div className="flex min-w-0 justify-between gap-3 text-sm font-bold text-[color:var(--mf-muted)]">
                <span>{t("cart_subtotal")}</span>
                <span className="min-w-0 break-words text-right">
                  <AnimatedMoney value={pricing.subtotal} />
                </span>
              </div>
              {!pickup ? (
                <div className="flex min-w-0 justify-between gap-3 text-sm font-bold text-[color:var(--mf-muted)]">
                  <span>{t("yetkazib_berish_199c427a")}</span>
                  <span className="min-w-0 break-words text-right">
                    {pricing.deliveryFee !== null
                      ? pricing.deliveryFee > 0
                        ? <AnimatedMoney value={pricing.deliveryFee} />
                        : t("bepul_e462cc49")
                      : t(quotePending ? "hisoblanmoqda_82915ab1" : !destinationReady ? "cart_fee_after_address" : !accessToken ? "cart_fee_after_verification" : "cart_quote_unavailable")}
                  </span>
                </div>
              ) : null}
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
              {pricing.quoted ? (
                <div className="flex min-w-0 justify-between gap-3 border-t border-[color:var(--mf-divider)] pt-3 text-lg font-black text-[color:var(--mf-text)]">
                  <span>{t("jami_52cea6a5")}</span>
                  <span className="min-w-0 break-words text-right"><AnimatedMoney value={pricing.total} /></span>
                </div>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>

      {items.length ? (
        <aside
          className="mf-cart-recommendations min-w-0"
          aria-label={t("tavsiyalar_71b5be55")}
        >
          <CartUpsell
            categories={catalogCategories}
            loading={catalogLoading}
            products={catalogProducts}
          />
        </aside>
      ) : null}

      {items.length ? (
        <OrderActionBar
          total={pricing.total}
          totalLabel={t(pricing.quoted ? "jami_52cea6a5" : "cart_subtotal")}
          label={destinationReady
            ? accessToken ? meta("checkout") : t("telefonni_tasdiqlang_517d50f6")
            : destinationAction}
          {...(destinationReady
            ? { href: accessToken ? "/checkout" : "/checkout?auth=1" }
            : { onConfirm: openFulfillment })}
        />
      ) : null}
    </MotionDiv>
  );
}
