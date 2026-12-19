"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { apiFetch } from "@/lib/api";
import { useCart, formatMoney } from "@/lib/cart";
import { displayProducts } from "@/lib/customer-display";
import { pickPreviousProducts } from "@/lib/home-repeat-picks";
import type { Product } from "@/lib/types";
import { MediaImage } from "./media-image";

export function HomeRepeatPicks() {
  const { customer, customerReady, fulfillment } = useCart();
  if (!customerReady || !customer?.id || !customer.accessToken) return null;
  const branchId = fulfillment?.branchId ?? "";
  return <AccountPicks key={JSON.stringify([customer.id, branchId])} token={customer.accessToken} branchId={branchId} />;
}

function AccountPicks({ token, branchId }: { token: string; branchId: string }) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const titleId = useId();
  const panelId = useId();
  const request = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Product[] | "error" | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function load() {
    if (request.current) return;
    const call = new AbortController();
    request.current = call;
    setResult(null);
    try {
      const own = await apiFetch<{ productIds: string[] }>("/customer/me/repeat-picks", {
        accessToken: token, cache: "no-store", signal: call.signal,
      });
      if (request.current !== call || call.signal.aborted) return;
      if (!Array.isArray(own.productIds)) {
        setResult("error");
        return;
      }
      // Match against fresh orderable products, not historical names/prices.
      // Missing branch falls back to the existing general public menu scope.
      const query = branchId ? "?branchId=" + encodeURIComponent(branchId) : "";
      const available = await apiFetch<Product[]>("/customer/menu/products" + query);
      if (request.current !== call || call.signal.aborted) return;
      setResult(pickPreviousProducts(own.productIds, available));
    } catch {
      if (request.current === call && !call.signal.aborted) setResult("error");
    } finally {
      if (request.current === call) request.current = null;
    }
  }

  function toggle() {
    if (open) {
      request.current?.abort();
      request.current = null;
      setResult(null);
      setOpen(false);
    } else {
      setOpen(true);
      void load();
    }
  }

  return (
    <section className="mf-catalog-inset pb-5" aria-labelledby={titleId} data-home-account-picks>
      <div className="mf-card min-w-0 p-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h2 id={titleId} className="min-w-0 text-base font-black leading-snug text-[color:var(--mf-text)]">{t("homeAccountPicks")}</h2>
          <button className="pressable mf-button-secondary min-h-11 px-3 text-sm font-bold" aria-controls={panelId} aria-expanded={open} type="button" onClick={toggle}>
            {t(open ? "homeAccountPicksHide" : "homeAccountPicksShow")}
          </button>
        </div>
        <div id={panelId} hidden={!open} className="mt-3">
          {open && result === null ? <p role="status" className="text-sm text-[color:var(--mf-muted)]">{t("homeAccountPicksLoading")}</p> : null}
          {open && result === "error" ? (
            <div className="flex flex-wrap items-center gap-2">
              <p role="status" className="text-sm text-[color:var(--mf-muted)]">{t("homeAccountPicksError")}</p>
              <button type="button" className="pressable mf-button-secondary min-h-11 px-3 text-sm font-bold" onClick={() => void load()}>{t("qayta_urinish_422d2790")}</button>
            </div>
          ) : null}
          {open && Array.isArray(result) ? (
            result.length ? (
              <ul className="grid min-w-0 gap-2 sm:grid-cols-2" data-account-pick-list>
                {displayProducts(result, locale).map((product) => (
                  <li key={product.id} className="min-w-0">
                    <Link className="pressable mf-cart-row grid min-h-11 min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 p-2" href={"/product/" + encodeURIComponent(product.id)}>
                      {product.imageUrl ? <MediaImage alt="" className="rounded-lg" aspectClassName="size-12" sizes="48px" src={product.imageUrl} /> : <span aria-hidden="true" className="size-12" />}
                      <span className="grid min-w-0 gap-1 break-words text-sm leading-tight">
                        <strong className="text-[color:var(--mf-text)]">{product.name}</strong>
                        <span className="text-xs font-bold text-[color:var(--mf-ink-accent)]">{formatMoney(product.sellingPrice, locale)}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p role="status" className="text-sm text-[color:var(--mf-muted)]">{t("homeAccountPicksEmpty")}</p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
