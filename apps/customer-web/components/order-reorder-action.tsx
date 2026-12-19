"use client";

import { RotateCcw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { useCart } from "@/lib/cart";
import { buildReorderItems, type ReorderSourceItem } from "@/lib/reorder";

export function OrderReorderAction({ items }: { items: ReorderSourceItem[] }) {
  const locale = useLocale();
  const t = useTranslations("Customer");
  const ru = locale === "ru";
  const { addItem, customer, fulfillment, items: cart, showToast } = useCart();
  const accessToken = customer?.accessToken;
  const branchId = fulfillment?.branchId;
  const hintId = useId();
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, [accessToken, branchId]);

  async function addAgain() {
    if (!accessToken || active.current || !items.length) return;
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    try {
      const result = await buildReorderItems(items, { accessToken, branchId, signal: request.signal });
      if (active.current !== request || request.signal.aborted) return;
      // addItem only merges matching cart quantities or appends new lines.
      // The catalog read is complete before any cart entry can change.
      for (const item of result.restored) addItem(item);
      showToast(!result.restored.length
        ? ru ? "Эти позиции сейчас недоступны. Корзина не изменилась." : "Bu mahsulotlar hozir mavjud emas. Savat o‘zgarmadi."
        : result.skipped.length
          ? ru
            ? "Доступные позиции добавлены в корзину. Недоступных позиций: " + result.skipped.length + "."
            : "Mavjud mahsulotlar savatga qo‘shildi. Mavjud bo‘lmaganlari: " + result.skipped.length + " ta."
          : ru ? "Позиции из заказа добавлены в корзину." : "Buyurtmadagi mahsulotlar savatga qo‘shildi.");
    } catch {
      if (active.current === request && !request.signal.aborted) {
        showToast(ru ? "Не удалось проверить меню. Корзина не изменилась." : "Menyuni tekshirib bo‘lmadi. Savat o‘zgarmadi.");
      }
    } finally {
      if (active.current === request) active.current = null;
      if (active.current === null) setBusy(false);
    }
  }

  if (!items.length) return null;
  return (
    <section aria-label={ru ? "Повтор заказа из истории" : "Tarixdagi buyurtmani takrorlash"} className="mf-checkout-card grid min-w-0 justify-items-start gap-2 p-4 sm:p-5">
      <p className="text-sm text-[color:var(--mf-muted)]" id={hintId}>
        {cart.length
          ? ru ? "Добавим доступные позиции по текущим ценам. Товары в корзине останутся." : "Mavjud mahsulotlar joriy narxlarda qo‘shiladi. Savatdagi mahsulotlar qoladi."
          : ru ? "Добавим доступные позиции в корзину по текущим ценам." : "Mavjud mahsulotlar joriy narxlarda savatga qo‘shiladi."}
      </p>
      <button
        aria-busy={busy || undefined}
        aria-describedby={hintId}
        className="pressable mf-button-secondary inline-flex min-h-11 items-center gap-2 px-4 py-3 text-sm font-bold"
        disabled={busy}
        onClick={() => void addAgain()}
        type="button"
      >
        <RotateCcw aria-hidden="true" size={17} />
        {busy ? t("qo_shilmoqda_5abdc1bc") : t("qayta_buyurtma_3180ac19")}
      </button>
    </section>
  );
}
