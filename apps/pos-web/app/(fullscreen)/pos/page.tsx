"use client";
import { HoldButton, QuantityDigits } from "@mazetto/ui/quantity-control";

import { MaskedPhoneInput } from "@mazetto/ui/phone-input";
import { canonicalUzPhone } from "@mazetto/ui/phone-mask";

import { normalizeMenuSearch, menuSearchIndex, matchesMenuSearch } from "@mazetto/ui/catalog-search";

import { formatStaffWholeMoney as money } from "../../../lib/staff-money";

import { requestSignal } from "../../../lib/request-signal.mjs";


import { SearchInput } from "../../../components/ui/search-input";

import { StaffSelect } from "../../../components/staff/staff-select";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CatalogCategoryIcon, type CatalogMiniCategory } from "@mazetto/ui";
import {
  ArrowRight,
  Banknote,
  BellRing,
  Minus,
  Plus,
  Pencil,
  ReceiptText,
  ShoppingBag,
  Trash2,
  Truck,
  Utensils,
} from "lucide-react";
import { PermissionGuard } from "../../../components/auth/permission-guard";
import { useAuth } from "../../../components/auth/auth-provider";
import { hasPermission } from "../../../lib/auth";
import { useKitchenChime } from "../../../components/kitchen/use-kitchen-chime";
import type { KitchenQueueResponse } from "../../../components/kitchen/kitchen-types";
import {
  StaffDialog,
  StaffEmpty,
  StaffNotice,
  StaffShell,
  StaffSync,
} from "../../../components/staff/staff-shell";
import styles from "../../../components/staff/staff.module.css";
import density from "./pos-catalog.module.css";
import { ApiRequestError, apiFetch, SessionExpiredError } from "../../../lib/api";
import {
  getApiFreshnessScope,
  isApiResponseCached,
} from "../../../lib/offline-freshness.mjs";
import { groupCashierProducts } from "../../../lib/pos-catalog-groups";
import { isValidPosDeliveryFee, isValidPosDeliveryPhone, POS_DELIVERY_FEE_LIMIT_MESSAGE } from "../../../lib/pos-delivery-validation.mjs";
import { sanitizeCashInput } from "../../../lib/cash-entry.mjs";
import {
  canSubmitPosCheckout,
  filterOfflinePaymentMethods,
  isOfflineCatalogSnapshot,
} from "../../../lib/offline-payment-methods.mjs";
import { isDataRecord, isRecordList, isOptionalRecordList } from "../../../lib/staff-read-shape";
import { readOfflinePosCatalogSnapshot } from "../../../lib/offline-pos-bootstrap.mjs";
import {
  buildPosCheckoutPayloadSignature,
  isPosUnitPriceOverride,
  resolvePosCashReceived,
  restorePosCashEntry,
  parsePosCheckoutDraft,
  serializePosCheckoutDraft,
} from "../../../lib/pos-checkout-draft.mjs";
import { useStaffRealtime } from "../../../lib/use-staff-realtime";
import { AddonIcon } from "../../../components/addon-icon";
import { CatalogProductImage } from "../../../components/catalog-product-image";
import { CashierPaymentPicker } from "../../../components/payment/cashier-payment-picker";
import { isCashierOtherPayment, paymentMethodLabel } from "../../../components/payment/payment-methods";
import { PartialCashFields } from "../../../components/payment/partial-cash-fields";
import { PARTIAL_CASH, canSplitCashAndCard, splitCashAndCard } from "../../../lib/partial-cash-payment.mjs";
import { CashierWorkspaceNavigation, notifyCashierQueueChanged } from "../../../components/staff/staff-panel-navigation";

type Variant = {
  id: string;
  name: string;
  sellingPrice: string;
  isDefault: boolean;
};
type Modifier = {
  isRequired: boolean;
  minSelect?: number;
  maxSelect?: number | null;
  quantity?: number;
  modifier: { id: string; name: string; price: string; imageUrl?: string | null };
};
type Product = {
  id: string;
  categoryId: string;
  miniCategoryId?: string | null;
  name: string;
  imageUrl?: string | null;
  sellingPrice: string;
  preparationTime?: number | null;
  isCombo: boolean;
  variants: Variant[];
  modifiers: Modifier[];
};
type PaymentMethodOption = { code: string; name: string; active?: boolean };
type PosTable = {
  id: string;
  code: string;
  name: string;
  number?: number | null;
  capacity?: number | null;
  status: string;
  hall?: { id: string; name: string } | null;
};
type Catalog = {
  branchId: string;
  categories: { id: string; name: string; code?: string; miniCategories?: CatalogMiniCategory[] }[];
  products: Product[];
  /*
   * Server filialning sozlangan usullarini qaytaradi. Eski server
   * javobida bo'lmasligi mumkin, shuning uchun ixtiyoriy — bunda
   * naqdga qaytiladi.
   */
  paymentMethods?: PaymentMethodOption[];
  tables?: PosTable[];
  deliveryFee?: number | null;
};
type CartLine = {
  key: string;
  product: Product;
  variant?: Variant;
  modifiers: Modifier[];
  quantity: number;
  unitPriceOverride?: number | undefined;
};
type OrderType = "TAKEAWAY" | "DINE_IN" | "DELIVERY";
const emptyDelivery = { name: "", phone: "", address: "", fee: "0" };
type PosOrderResult = {
  offlineQueued?: boolean;
  payLater?: boolean;
  type?: OrderType;
  message?: string;
  order: {
    id?: string;
    orderNumber: string;
    displayOrderNumber?: string | null;
    total: string;
    receipts?: { id: string; receiptNumber: string; documentType?: string }[];
  };
  payment: {
    cashReceived: string;
    change: string;
    method?: string;
    methods?: { code: string; amount: string }[];
  };
};
type CurrentShift = {
  id: string;
  branchId?: string;
  shiftNumber?: number;
  status: "OPEN" | "CLOSED";
  openedAt?: string;
  branch?: { name?: string | null } | null;
};
const createCheckoutKey = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
const cashMethodCode = "CASH";
const fallbackPaymentMethods: PaymentMethodOption[] = [
  { code: cashMethodCode, name: paymentMethodLabel(cashMethodCode) },
];
const cartStorageKey = (shiftId: string) => `mazetto.pos.cart.${shiftId}`;

export default function PosPage() {
  return (
    <PermissionGuard permission="POS_USE">
      <PosTerminal />
    </PermissionGuard>
  );
}

function PosTerminal() {
  const router = useRouter();
  const { user, logout, session } = useAuth();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogOffline, setCatalogOffline] = useState(false);
  const [currentShift, setCurrentShift] = useState<CurrentShift | null>(null);
  const [isCheckingShift, setIsCheckingShift] = useState(true);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [removeFromProductId, setRemoveFromProductId] = useState<string | null>(null);
  const cartByProduct = useMemo(() => {
    const byProduct = new Map<string, CartLine[]>();
    for (const line of cart) {
      const matching = byProduct.get(line.product.id);
      if (matching) matching.push(line);
      else byProduct.set(line.product.id, [line]);
    }
    return byProduct;
  }, [cart]);
  const removalLines = removeFromProductId ? cartByProduct.get(removeFromProductId) : undefined;
  const removalProduct = removalLines?.[0]?.product;
  const [categoryId, setCategoryId] = useState("ALL");
  const [miniCategoryId, setMiniCategoryId] = useState("");
  const miniCategories = catalog?.categories.find((category) => category.id === categoryId)?.miniCategories;
  const activeMiniCategoryId = miniCategories?.some((item) => item.id === miniCategoryId)
    ? miniCategoryId
    : "";

  function selectCategory(id: string) {
    setCategoryId(id);
    setMiniCategoryId("");
  }
  const [query, setQuery] = useState("");
  const [cashEntry, setCashEntry] = useState<{ value: string; total: number } | null>(null);
  const [priceLineKey, setPriceLineKey] = useState<string | null>(null);
  const [priceInput, setPriceInput] = useState("");
  const priceLine = cart.find((line) => line.key === priceLineKey);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const selectedProductOrigin = useRef<DOMRect | null>(null);
  const selectedProductMedia = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!selectedProduct || !selectedProductOrigin.current ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let animation: Animation | undefined;
    const frame = requestAnimationFrame(() => {
      const target = selectedProductMedia.current;
      const source = selectedProductOrigin.current;
      if (!target || !source || typeof target.animate !== "function") return;
      const rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height || !source.width || !source.height) return;
      // Transform only the real thumbnail, never the whole editable dialog.
      animation = target.animate([
        { transformOrigin: "0 0", transform: `translate(${source.left - rect.left}px, ${source.top - rect.top}px) scale(${source.width / rect.width}, ${source.height / rect.height})`, opacity: .5 },
        { transformOrigin: "0 0", transform: "none", opacity: 1 },
      ], { duration: 260, easing: "cubic-bezier(.22,.75,.32,1)" });
    });
    return () => { cancelAnimationFrame(frame); animation?.cancel(); };
  }, [selectedProduct]);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(
    null,
  );
  const [selectedModifierQuantities, setSelectedModifierQuantities] = useState<
    Record<string, number>
  >({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [checkoutAttempt, setCheckoutAttempt] = useState<{
    key: string;
    payloadSignature: string | null;
  }>(() => ({ key: createCheckoutKey(), payloadSignature: null }));
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<PosOrderResult | null>(null);
  const [mobileView, setMobileView] = useState("menu");
  const [cartCollapsed, setCartCollapsed] = useState(false);

  const [orderType, setOrderType] = useState<OrderType>("DINE_IN");
  const [payLater, setPayLater] = useState(false);
  const [delivery, setDelivery] = useState(emptyDelivery);
  const [tableId, setTableId] = useState("");
  const [paymentCode, setPaymentCode] = useState(cashMethodCode);
  const [partialCash, setPartialCash] = useState("");
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [newOnlineOrders, setNewOnlineOrders] = useState(0);
  const [onlineOrdersError, setOnlineOrdersError] = useState(false);
  const onlineOrdersLoading = useRef(false);
  const submissionLock = useRef(false);
  const loadRequest = useRef<AbortController | null>(null);
  /*
   * Savat sessiyadan TIKLANDIMI. Tiklanmagan holda saqlash effekti
   * bo'sh savatni yozib, saqlangan savatni o'chirib yuborardi.
   */
  const cartRestored = useRef<string | null>(null);
  const draftRestorePending = useRef<string | null>(null);

  const loadTerminal = useCallback(async (): Promise<boolean> => {
    loadRequest.current?.abort();
    const controller = new AbortController();
    loadRequest.current = controller;
    setIsCheckingShift(true);
    setError(null);
    try {
      const signal = requestSignal(12000, controller.signal);
      // Each request has its own backend permission check. Start both now,
      // but never expose catalog data until the current shift is confirmed.
      const catalogRequest = apiFetch<Catalog>("/pos/catalog", { signal }).then(
        (data) => ({ ok: true as const, data }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      const shift = await apiFetch<CurrentShift | null>(
        "/cash-register/shift",
        { signal },
      );
      if (controller.signal.aborted) return false;
      if (!shift || shift.status !== "OPEN") {
        controller.abort();
        setCurrentShift(null);
        setCatalog(null);
        router.replace("/shift");
        return true;
      }
      setCurrentShift(shift);
      let data: Catalog;
      let catalogUpdatedAt = new Date();
      let offlineSnapshotUsed = false;
      try {
        const result = await catalogRequest;
        if (!result.ok) throw result.error;
        data = result.data;
      } catch (catalogError) {
        const offlineStatusCodes = new Set([502, 503, 504, 521, 522, 523, 524]);
        if (
          !window.mazettoDesktop?.api ||
          !(catalogError instanceof ApiRequestError) ||
          !offlineStatusCodes.has(catalogError.status)
        ) {
          throw catalogError;
        }

        try {
          const snapshot = await apiFetch<unknown>("/realtime/bootstrap", {
            signal,
          });
          const restored = readOfflinePosCatalogSnapshot(
            snapshot,
            shift.branchId || user?.branchId || null,
          );
          if (!restored) throw catalogError;
          data = restored.catalog as Catalog;
          catalogUpdatedAt = new Date(restored.generatedAt);
          offlineSnapshotUsed = true;
        } catch {
          throw catalogError;
        }
      }
      if (
        !isDataRecord(data) ||
        !isRecordList(data.categories) ||
        !data.categories.every((category) => isOptionalRecordList(category.miniCategories)) ||
        !isRecordList(data.products) ||
        !data.products.every((product) => isRecordList(product.variants) && isRecordList(product.modifiers)) ||
        !isOptionalRecordList(data.paymentMethods) ||
        !isOptionalRecordList(data.tables)
      ) {
        setCatalog(null);
        throw new Error("Katalog ma'lumoti to'liq emas. Yangilab ko'ring.");
      }
      const branchId = shift.branchId || user?.branchId;
      if (branchId && data.branchId !== branchId) {
        setCatalog(null);
        throw new Error("Katalog boshqa filialga tegishli.");
      }
      if (!controller.signal.aborted) {
        setCatalog(data);
        setCatalogOffline(
          isOfflineCatalogSnapshot(
            offlineSnapshotUsed,
            isApiResponseCached(
              "/pos/catalog",
              window.location.pathname,
              getApiFreshnessScope(user ?? null),
            ),
          ),
        );
        setLastUpdatedAt(catalogUpdatedAt);
      }
      return true;
    } catch (caught) {
      if (controller.signal.aborted) return false;
      if (caught instanceof SessionExpiredError ||
          (caught instanceof Error && /invalid or expired access token|unauthorized|jwt/i.test(caught.message))) {
        setCatalog(null);
        setCurrentShift(null);
        void logout();
        return false;
      }
      if (caught instanceof ApiRequestError && [401, 403].includes(caught.status)) {
        setCatalog(null);
        setCurrentShift(null);
      }
      setError(caught instanceof Error ? caught.message : "Katalog yuklanmadi");
      return false;
    } finally {
      if (!controller.signal.aborted) setIsCheckingShift(false);
    }
  }, [logout, router, user]);

  useEffect(() => {
    void loadTerminal();
    return () => loadRequest.current?.abort();
  }, [loadTerminal]);

  const loadOnlineOrders = useCallback(async () => {
    if (!hasPermission(user, "KITCHEN_VIEW") || onlineOrdersLoading.current)
      return;
    onlineOrdersLoading.current = true;
    try {
      const queue = await apiFetch<KitchenQueueResponse>("/kitchen/orders", {
        cache: "no-store",
        signal: requestSignal(10000),
      });
      setNewOnlineOrders(
        queue.items.filter(
          (ticket) =>
            ticket.status === "NEW" &&
            (ticket.order.source === "WEB" ||
              ticket.order.source === "TELEGRAM"),
        ).length,
      );
      setOnlineOrdersError(false);
    } catch {
      setOnlineOrdersError(true);
    } finally {
      onlineOrdersLoading.current = false;
    }
  }, [user]);

  useEffect(() => {
    void loadOnlineOrders();
    const refresh = () => void loadOnlineOrders();
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadOnlineOrders]);

  const onlineChime = useKitchenChime({
    soundOn: true,
    alerting: newOnlineOrders > 0,
  });

  const realtimeState = useStaffRealtime({
    accessToken: session?.tokens.accessToken,
    cursorScope: (user?.id ?? "staff") + ":pos",
    bootstrapSnapshot: true,
    onEvent: () => {
      void loadOnlineOrders();
      return loadTerminal();
    },
  });

  const filteredProducts = useMemo(() => {
    const normalized = normalizeMenuSearch(query);
    return (catalog?.products ?? []).filter(
      (product) =>
        (categoryId === "ALL" || product.categoryId === categoryId) &&
        (!activeMiniCategoryId || product.miniCategoryId === activeMiniCategoryId) &&
        matchesMenuSearch(menuSearchIndex(product), normalized),
    );
  }, [activeMiniCategoryId, categoryId, catalog, query]);
  const productGroups = useMemo(
    () => categoryId === "ALL"
      ? groupCashierProducts(catalog?.categories ?? [], filteredProducts)
      : [{ id: categoryId, name: null, products: filteredProducts }],
    [catalog, categoryId, filteredProducts],
  );
  const productGrid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (productGrid.current) productGrid.current.scrollTop = 0;
  }, [categoryId, activeMiniCategoryId, query]);
  const subtotal = cart.reduce((sum, line) => sum + lineTotal(line), 0);
  const isDelivery = orderType === "DELIVERY";
  const configuredDeliveryFee = catalog?.deliveryFee;
  const deliveryFee = isDelivery ? Number(delivery.fee || "0") : 0;
  const total = subtotal + deliveryFee;
  const deliveryPayload = useMemo(() => ({
    name: delivery.name.trim(),
    phone: canonicalUzPhone(delivery.phone) ?? delivery.phone.trim(),
    address: delivery.address.trim(),
    expectedFee: deliveryFee,
    manualFee: deliveryFee,
  }), [delivery, deliveryFee]);
  const deliveryOnline = typeof configuredDeliveryFee === "number" && !catalogOffline;
  const validDeliveryPhone = isValidPosDeliveryPhone(deliveryPayload.phone);
  const validDeliveryAddress = deliveryPayload.address.length >= 5;
  const validDeliveryFee = isValidPosDeliveryFee(delivery.fee);
  const deliveryDetailsReady = validDeliveryPhone && validDeliveryAddress && validDeliveryFee;
  const itemCount = cart.reduce((sum, line) => sum + line.quantity, 0);
  const cashReceived = resolvePosCashReceived(total, cashEntry);
  const received = Number(cashReceived || 0);
  const priceOverridesNeedNetwork = catalogOffline && cart.some((line) => line.unitPriceOverride !== undefined);
  const validCash =
    Number.isFinite(received) && received >= total && received >= 0;
  const change = Number.isFinite(received) ? Math.max(0, received - total) : 0;
  const availablePaymentMethods = catalog?.paymentMethods;
  const paymentMethods = filterOfflinePaymentMethods(
    availablePaymentMethods ?? fallbackPaymentMethods,
    catalogOffline,
  ).map((method) => ({
    ...method,
    name: paymentMethodLabel(method.code),
  }));
  const isCashPayment = paymentCode === cashMethodCode;
  const methodAvailable = paymentMethods.some((method) => method.code === paymentCode);
  const isPartialCash = paymentCode === PARTIAL_CASH;
  const partialAllowed = canSplitCashAndCard(paymentMethods.map(({ code }) => code));
  const split = isPartialCash && partialAllowed ? splitCashAndCard(total, partialCash) : null;
  const settledCash = isPartialCash ? split?.cash ?? null : isCashPayment ? received : null;
  const draftCash = isPartialCash ? partialCash : cashReceived;
  const tables = catalog?.tables ?? [];
  const isDineIn = orderType === "DINE_IN";
  const deferPayment = (isDineIn || isDelivery) && payLater;
  const courierPaymentEnabled = paymentMethods.some((method) => method.code === cashMethodCode || method.code === "CARD");
  const validDelivery = !isDelivery || (deliveryOnline && deliveryDetailsReady &&
    (!deferPayment || courierPaymentEnabled));
  /*
   * Yuborish sharti to'lov usuliga QARAB o'zgaradi: naqd bo'lmaganda
   * "qabul qilingan naqd" degan tushuncha yo'q, shuning uchun uni talab
   * qilish kartani bloklab qo'yardi.
   */
  const canSubmit = canSubmitPosCheckout({
    catalogReady: catalog !== null && !priceOverridesNeedNetwork && validDelivery,
    hasItems: cart.length > 0,
    deferredPayment: deferPayment,
    paymentMethodCount: paymentMethods.length,
    isCashPayment,
    validCash,
  }) && (deferPayment || (isPartialCash ? split !== null : methodAvailable));

  /*
   * Server tanlagan usulni bilmasa (masalan sozlamadan o'chirilgan),
   * mavjud birinchisiga o'tiladi — aks holda kassir yo'q usul bilan
   * yuborib, faqat serverdan xato olardi.
   */
  useEffect(() => {
    // Never convert a selected manual electronic payment into a cash sale
    // while its method is temporarily unavailable or has been disabled.
    if (paymentCode === PARTIAL_CASH || isCashierOtherPayment(paymentCode) || methodAvailable) return;
    setPaymentCode(paymentMethods[0]?.code ?? "");
  }, [methodAvailable, paymentMethods, paymentCode]);

  /*
   * Zaldan olib ketishga o'tilsa tanlangan stol tozalanadi: server
   * olib ketish buyurtmasida stolni rad etadi.
   */
  useEffect(() => {
    if (!isDineIn && tableId) setTableId("");
  }, [isDineIn, tableId]);

  /*
   * Idempotentlik kaliti so'rov MAZMUNI o'zgarganda yangilanadi.
   *
   * Server `requestHash` ni tur, stol, to'lov usuli va naqd summasidan
   * ham yasaydi. Kalit o'zgarmasa, kassir turni o'zgartirib qayta
   * yuborganda server "boshqa mazmun" deb rad etardi. Mazmun
   * o'zgarmaganda esa kalit SAQLANADI — tarmoq uzilganda qayta urinish
   * shu tufayli ikkinchi buyurtma yaratmaydi.
   */
  const payloadSignature = useMemo(
    () =>
      buildPosCheckoutPayloadSignature({
        orderType,
        deferPayment,
        tableId: isDineIn ? tableId : null,
        paymentCode: deferPayment ? null : paymentCode,
        cashReceived: deferPayment ? null : settledCash,
        total,
        ...(isDelivery ? { delivery: deliveryPayload } : {}),
        items: cart.map((line) => ({
          productId: line.product.id,
          variantId: line.variant?.id ?? null,
          quantity: line.quantity,
          unitPriceOverride: line.unitPriceOverride,
          modifiers: line.modifiers.map((modifier) => ({
            modifierId: modifier.modifier.id,
            quantity: modifier.quantity ?? 1,
          })),
        })),
      }),
    [
      orderType,
      deferPayment,
      tableId,
      isDineIn,
      isDelivery,
      deliveryPayload,
      paymentCode,
      settledCash,
      total,
      cart,
    ],
  );

  useEffect(() => {
    setCheckoutAttempt((current) =>
      current.payloadSignature === payloadSignature
        ? current
        : { key: createCheckoutKey(), payloadSignature },
    );
  }, [payloadSignature]);

  /*
   * SAVAT SESSIYADA SAQLANADI.
   *
   * Ilgari savat faqat komponent holatida turardi: kassir "Smena"ga
   * o'tsa, brauzerda orqaga bossa yoki planshet qayta yuklansa, butun
   * savat jimgina yo'qolardi — bu tirbandlikda to'g'ridan-to'g'ri vaqt
   * va pul yo'qotish edi.
   *
   * `sessionStorage` tanlandi, `localStorage` emas: savat SMENAGA
   * tegishli va boshqa kunga o'tib ketmasligi kerak. Kalitga smena id'si
   * kiritilgani uchun boshqa smena boshqa kassirning savatini ko'rmaydi.
   *
   * Mahsulotlar ID bo'yicha saqlanadi va katalogdan QAYTA tiklanadi:
   * shunda narx har doim joriy narx bo'ladi va o'chirilgan mahsulot
   * o'zidan-o'zi tushib qoladi.
   */
  useEffect(() => {
    const shiftId = currentShift?.id;
    if (!shiftId || !catalog || cartRestored.current === shiftId) return;
    cartRestored.current = shiftId;
    let draft: ReturnType<typeof parsePosCheckoutDraft> = null;
    try {
      const raw = window.sessionStorage.getItem(cartStorageKey(shiftId));
      if (raw) draft = parsePosCheckoutDraft(raw);
    } catch {
      // Buzilgan yozuv savatni bloklamasligi kerak — bo'sh savat bilan boshlanadi.
      return;
    }
    if (!draft) return;

    setOrderType(draft.orderType);
    setPayLater(draft.payLater);
    setDelivery({ ...emptyDelivery, ...draft.delivery });
    setTableId(draft.tableId);
    setPaymentCode(draft.paymentCode);
    if (draft.paymentCode === PARTIAL_CASH) setPartialCash(draft.cashReceived);
    else setCashEntry(restorePosCashEntry(draft));
    if (draft.checkoutAttempt) setCheckoutAttempt(draft.checkoutAttempt);
    const restored = draft.lines.flatMap((line) => {
      const product = catalog.products.find(
        (candidate) => candidate.id === line.productId,
      );
      if (!product || !(line.quantity > 0)) return [];
      const variant = line.variantId
        ? product.variants.find((candidate) => candidate.id === line.variantId)
        : undefined;
      // Saqlangan variant endi mavjud bo'lmasa, qator tiklanmaydi.
      if (line.variantId && !variant) return [];
      const savedModifierQuantities =
        line.modifierQuantities ??
        Object.fromEntries(line.modifierIds.map((id) => [id, 1]));
      const modifiers = product.modifiers.flatMap((modifier) => {
        const minimum = Math.max(
          modifier.minSelect ?? 0,
          modifier.isRequired ? 1 : 0,
        );
        const maximum = modifier.maxSelect ?? Number.POSITIVE_INFINITY;
        const quantity = Math.min(
          maximum,
          Math.max(minimum, savedModifierQuantities[modifier.modifier.id] ?? 0),
        );
        return quantity > 0 ? [{ ...modifier, quantity }] : [];
      });
      return [
        {
          key: line.key,
          product,
          ...(variant ? { variant } : {}),
          modifiers,
          quantity: line.quantity,
          unitPriceOverride: line.unitPriceOverride,
        } satisfies CartLine,
      ];
    });
    if (restored.length) {
      draftRestorePending.current = shiftId;
      setCart(restored);
    }
  }, [catalog, currentShift?.id]);

  useEffect(() => {
    const shiftId = currentShift?.id;
    if (!shiftId || cartRestored.current !== shiftId) return;
    if (draftRestorePending.current === shiftId) {
      draftRestorePending.current = null;
      return;
    }
    const key = cartStorageKey(shiftId);
    try {
      if (!cart.length) {
        window.sessionStorage.removeItem(key);
        return;
      }
      if (checkoutAttempt.payloadSignature !== payloadSignature) return;
      window.sessionStorage.setItem(
        key,
        serializePosCheckoutDraft({
          lines: cart.map((line) => ({
            key: line.key,
            productId: line.product.id,
            variantId: line.variant?.id ?? null,
            modifierIds: line.modifiers.map((modifier) => modifier.modifier.id),
            modifierQuantities: Object.fromEntries(
              line.modifiers.map((modifier) => [
                modifier.modifier.id,
                modifier.quantity ?? 1,
              ]),
            ),
            quantity: line.quantity,
            unitPriceOverride: line.unitPriceOverride,
          })),
          checkoutAttempt: {
            key: checkoutAttempt.key,
            payloadSignature: checkoutAttempt.payloadSignature,
          },
          orderType,
          payLater,
          ...(isDelivery ? { delivery } : {}),
          tableId: isDineIn ? tableId : "",
          paymentCode,
          cashReceived: draftCash,
        }),
      );
    } catch {
      // Xotira to'lgan bo'lsa sotuvni to'xtatmaslik kerak.
    }
  }, [
    cart,
    currentShift?.id,
    checkoutAttempt,
    payloadSignature,
    orderType,
    payLater,
    tableId,
    paymentCode,
    draftCash,
    delivery,
    isDelivery,
  ]);

  /*
   * Yorliq yopilishi `sessionStorage` ni ham o'chiradi, shuning uchun
   * to'ldirilgan savat bilan chiqishda brauzer ogohlantiradi.
   */
  useEffect(() => {
    if (!cart.length) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [cart.length]);

  function addProduct(product: Product, source?: HTMLElement) {
    if (submissionLock.current) return;
    if (product.variants.length > 1 || product.modifiers.length > 0) {
      selectedProductOrigin.current = source?.closest("[data-mz-pos-product]")?.querySelector("[data-mz-pos-product-media]")?.getBoundingClientRect() ?? null;
      setSelectedProduct(product);
      setSelectedVariantId(
        product.variants.find((variant) => variant.isDefault)?.id ??
          product.variants[0]?.id ??
          null,
      );
      setSelectedModifierQuantities(
        Object.fromEntries(
          product.modifiers
            .map((item) => [
              item.modifier.id,
              Math.max(item.minSelect ?? 0, item.isRequired ? 1 : 0),
            ])
            .filter(([, quantity]) => Number(quantity) > 0),
        ),
      );
      return;
    }
    addLine(
      product,
      product.variants.find((variant) => variant.isDefault) ??
        product.variants[0],
    );
  }

  function addLine(
    product: Product,
    variant?: Variant,
    modifiers: Modifier[] = [],
  ) {
    if (submissionLock.current) return;
    setCashEntry(null);
    const key = catalogCartLineKey(product, variant, modifiers);
    const fallbackKey = `${key}:line:${createCheckoutKey()}`;
    setCart((current) => {
      const normalLine = current.find((line) =>
        line.unitPriceOverride === undefined &&
        catalogCartLineKey(line.product, line.variant, line.modifiers) === key,
      );
      if (normalLine) {
        return current.map((line) =>
          line.key === normalLine.key ? { ...line, quantity: line.quantity>=99?line.quantity:line.quantity+1 } : line,
        );
      }
      return [...current, {
        key: current.some((line) => line.key === key) ? fallbackKey : key,
        product,
        ...(variant ? { variant } : {}),
        modifiers,
        quantity: 1,
      }];
    });
    setSuccess(null);
    setError(null);
  }

  function changeQuantity(key: string, delta: number) {
    if (submissionLock.current) return;
    setCashEntry(null);
    setCart((current) =>
      current
        .map((line) =>
          line.key === key
            ? { ...line, quantity: delta>0?Math.max(line.quantity,Math.min(99,line.quantity+delta)):line.quantity+delta }
            : line,
        )
        .filter((line) => line.quantity > 0),
    );
    setSuccess(null);
  }

  function setLinePrice(line: CartLine, price?: number) {
    if (submissionLock.current) return;
    if (price !== undefined && (!isPosUnitPriceOverride(price) || catalogOffline)) return;
    setCashEntry(null);
    const catalogPrice = Number(line.variant?.sellingPrice ?? line.product.sellingPrice);
    setCart((current) => current.map((item) => item.key === line.key ? {
      ...item,
      unitPriceOverride: price === catalogPrice ? undefined : price,
    } : item));
    setPriceLineKey(null);
    setError(null);
  }

  function openCheckout() {
    if (!cart.length || isSubmitting) return;
    setError(null);
    setCheckoutOpen(true);
  }

  async function submitOrder() {
    if (submissionLock.current) return;
    setError(null);
    if (!cart.length) {
      setError("Buyurtma bo'sh");
      return;
    }
    if (priceOverridesNeedNetwork || (navigator.onLine === false && cart.some((line) => line.unitPriceOverride !== undefined))) {
      setError("Qo‘lda narx belgilangan buyurtmani tasdiqlash uchun internetga ulaning.");
      return;
    }
    if (isDelivery && (!validDelivery || navigator.onLine === false)) {
      setError(!validDeliveryFee ? POS_DELIVERY_FEE_LIMIT_MESSAGE : "Yetkazish uchun internet, mijoz telefoni va aniq manzil kerak.");
      return;
    }
    if (!deferPayment && isCashPayment && !validCash) {
      setError("Qabul qilingan naqd summani tekshiring");
      return;
    }
    if (!deferPayment && !isPartialCash && !methodAvailable) {
      setError("Tanlangan to‘lov usuli faol emas. Boshqa usulni tanlang.");
      return;
    }
    if (!deferPayment && !isCashPayment && !isPartialCash && navigator.onLine === false) {
      setError("Naqd bo‘lmagan to‘lovni qayd etish uchun internetga ulaning.");
      return;
    }
    if (!deferPayment && isPartialCash && (!split || navigator.onLine === false)) {
      setError("Qisman naqd uchun summani tekshiring va internetga ulaning.");
      return;
    }
    submissionLock.current = true;
    setIsSubmitting(true);
    const attempt =
      checkoutAttempt.payloadSignature === payloadSignature
        ? checkoutAttempt
        : { key: createCheckoutKey(), payloadSignature };
    setCheckoutAttempt(attempt);
    try {
      if (currentShift?.id) {
        try {
          window.sessionStorage.setItem(
            cartStorageKey(currentShift.id),
            serializePosCheckoutDraft({
              lines: cart.map((line) => ({
                key: line.key,
                productId: line.product.id,
                variantId: line.variant?.id ?? null,
                modifierIds: line.modifiers.map(
                  (modifier) => modifier.modifier.id,
                ),
                modifierQuantities: Object.fromEntries(
                  line.modifiers.map((modifier) => [
                    modifier.modifier.id,
                    modifier.quantity ?? 1,
                  ]),
                ),
                quantity: line.quantity,
                unitPriceOverride: line.unitPriceOverride,
              })),
              checkoutAttempt: {
                key: attempt.key,
                payloadSignature,
              },
              orderType,
              payLater,
              ...(isDelivery ? { delivery } : {}),
              tableId: isDineIn ? tableId : "",
              paymentCode,
              cashReceived: draftCash,
            }),
          );
        } catch {
          // Sessiya xotirasi sotuvni to'xtatmasligi kerak.
        }
      }
      const result = await apiFetch<PosOrderResult>("/pos/orders", {
        method: "POST",
        signal: requestSignal(20000),
        body: JSON.stringify({
          idempotencyKey: attempt.key,
          type: orderType,
          payLater: deferPayment,
          ...(isDelivery ? { delivery: deliveryPayload } : { offlineEstimatedTotal: total }),
          ...(isDineIn && tableId ? { tableId } : {}),
          /*
           * Bo'lak summasi buyurtma summasiga TENG yuboriladi. Mijoz
           * bergan ortiqcha naqd `cashReceived` da qoladi va qaytim
           * sifatida qaytariladi — ortiqcha pul daromad deb yozilmaydi.
           */
          ...(!deferPayment
            ? { payments: split
                ? [{ paymentMethodCode: "CASH", amount: split.cash }, { paymentMethodCode: "CARD", amount: split.card }]
                : [{ paymentMethodCode: paymentCode, amount: total }] }
            : {}),
          ...(!deferPayment && settledCash !== null ? { cashReceived: settledCash } : {}),
          items: cart.map((line) => ({
            productId: line.product.id,
            variantId: line.variant?.id,
            quantity: line.quantity,
            ...(line.unitPriceOverride === undefined ? {} : { unitPriceOverride: line.unitPriceOverride }),
            modifiers: line.modifiers.map((modifier) => ({
              modifierId: modifier.modifier.id,
              quantity: modifier.quantity ?? 1,
            })),
          })),
        }),
      });
      notifyCashierQueueChanged();
      setSuccess({ ...result, payLater: deferPayment, type: orderType });
      setPartialCash("");
      if (isPartialCash) setPaymentCode(cashMethodCode);
      setCart([]);
      setPayLater(false);
      setDelivery(emptyDelivery);
      if (isDelivery) setOrderType("DINE_IN");
      setCashEntry(null);
      setTableId("");
      setCheckoutOpen(false);
      // Mobil'da keyingi mijoz uchun darhol menyuga qaytiladi.
      setMobileView("menu");
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Buyurtma yaratilmadi",
      );
    } finally {
      submissionLock.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <StaffShell
      title="Kassa"
      terminal
      headerActions={<CashierWorkspaceNavigation user={user} />}
    >
      <div className={`${styles.overview} ${styles.posOverview} ${styles.opsOverview}`}>
        <h2 className={styles.pageHeading}>Buyurtma qabul qilish</h2>
        <StaffSync
          updatedAt={lastUpdatedAt}
          connectionState={realtimeState}
          error={Boolean(error)}
          refreshing={isCheckingShift || isSubmitting}
          onRefresh={() => void loadTerminal()}
        />
      </div>
      {catalog && error && !checkoutOpen ? (
        <StaffNotice
          label="Kassa ma’lumoti tekshirilmadi"
          detail={error}
          busy={isCheckingShift}
          onRetry={() => void loadTerminal()}
        />
      ) : null}
      {hasPermission(user, "KITCHEN_VIEW") &&
      (newOnlineOrders > 0 || onlineOrdersError) ? (
        <div className={styles.posOnlineAlert} role="status">
          <BellRing size={16} aria-hidden="true" />
          <strong>
            {onlineOrdersError
              ? "Onlayn navbat tekshirilmadi"
              : `${newOnlineOrders} ta yangi onlayn buyurtma`}
          </strong>
          {onlineOrdersError && (
            <button className={styles.button} onClick={() => void loadOnlineOrders()} type="button">
              Qayta tekshirish
            </button>
          )}
          {newOnlineOrders > 0 && !onlineChime.unlocked ? (
            <button
              className={styles.button}
              onClick={onlineChime.unlock}
              type="button"
            >
              Ovozni yoqish
            </button>
          ) : null}
          <button
            className={styles.button}
            onClick={() => router.push("/kitchen")}
            type="button"
          >
            Oshxonani ochish
          </button>
        </div>
      ) : null}
      {catalog && !isCheckingShift ? (
        <div className={styles.mobilePosNav}>
          <div className={styles.segments}>
            <button
              className={styles.segment}
              aria-pressed={mobileView === "menu"}
              onClick={() => setMobileView("menu")}
              type="button"
            >
              <ShoppingBag size={17} />
              Menyu
            </button>
            <button
              className={styles.segment}
              aria-pressed={mobileView === "cart"}
              onClick={() => setMobileView("cart")}
              type="button"
            >
              <ReceiptText size={17} />
              Buyurtma<span>{itemCount}</span>
            </button>
          </div>
        </div>
      ) : null}
      {isCheckingShift ? (
        <StaffEmpty title="Kassa yuklanmoqda..." />
      ) : !catalog ? (
        <div className={styles.content}>
          <div className={styles.error} role="alert">
            {error ?? "Katalog topilmadi"}
            <button
              className={styles.button}
              onClick={() => void loadTerminal()}
              type="button"
            >
              Qayta urinish
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.posBody} data-cart-collapsed={cartCollapsed || undefined}>
          <div className={styles.posCatalogControls} data-hidden={mobileView !== "menu"}>
            <div className={styles.catalogBar}>
              <SearchInput
                className="flex-1"
                placeholder="Mahsulot qidirish..."
                aria-label="Mahsulot qidirish"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onClear={() => setQuery("")}
              />
              <span className={styles.catalogCount}>
                {filteredProducts.length} ta mahsulot
              </span>
              <button className={`${styles.button} ${styles.posCartToggle}`} type="button"
                aria-label={cartCollapsed ? "Savatni ochish" : "Savatni yopish"}
                aria-controls="pos-cart"
                aria-expanded={!cartCollapsed}
                onClick={() => setCartCollapsed((collapsed) => !collapsed)}>
                <ShoppingBag size={16} aria-hidden="true" />
                <span>{cartCollapsed ? `Savat (${itemCount})` : "Savatni yopish"}</span>
              </button>
            </div>
            <nav
              className={styles.categoryNav}
              aria-label="Mahsulot kategoriyalari"
            >
              <button
                aria-pressed={categoryId === "ALL"}
                onClick={() => selectCategory("ALL")}
                type="button"
              >
                Barchasi
              </button>
              {catalog.categories.map((category) => (
                <button
                  key={category.id}
                  aria-pressed={categoryId === category.id}
                  onClick={() => selectCategory(category.id)}
                  type="button"
                >
                  <CatalogCategoryIcon code={category.code} />
                  {category.name}
                </button>
              ))}
            </nav>
            {miniCategories?.length ? (
              <nav className={styles.categoryNav} aria-label="Ichimlik turlari">
                <button type="button" aria-pressed={!activeMiniCategoryId} onClick={() => setMiniCategoryId("")}>
                  Barchasi
                </button>
                {miniCategories.map((item) => (
                  <button type="button" key={item.id} aria-pressed={activeMiniCategoryId === item.id}
                    onClick={() => setMiniCategoryId(item.id)}>
                    <CatalogCategoryIcon code={item.icon} />
                    {item.name}
                  </button>
                ))}
              </nav>
            ) : null}
          </div>
          <section className={styles.catalog} data-hidden={mobileView !== "menu"} aria-label="Mahsulotlar katalogi">
            {filteredProducts.length ? (
              <div className={`${styles.productGrid} ${density.grid}`} ref={productGrid}>
                {productGroups.map((group, groupIndex) => (
                  <Fragment key={group.id === null ? "other" : `category-${group.id}`}>
                    {group.name ? <h2 className={styles.posCategoryHeading}>{group.name}</h2> : null}
                    {group.products.map((product, index) => {
                        const lines = cartByProduct.get(product.id);
                        const firstLine = lines?.[0];
                        const quantity = lines?.reduce((total, line) => total + line.quantity, 0) ?? 0;
                        return (
                          <div className={`${styles.posProductTile} ${density.tile}`} data-mz-pos-product key={product.id}>
                            <button
                              className={`${styles.product} ${density.card}`}
                              onClick={(event) => addProduct(product, event.currentTarget)}
                              disabled={isSubmitting}
                              aria-label={`${product.name}, ${money(basePrice(product))}, qo'shish`}
                              type="button"
                            >
                              <div className={`${styles.productImage} ${density.image}`} data-mz-pos-product-media>
                                <CatalogProductImage variant="cashier" src={product.imageUrl} eager={groupIndex === 0 && index < 4} />
                              </div>
                              <div className={`${styles.productInfo} ${density.info}`}>
                                <h3 title={product.name}><span className={density.titleText}>{product.name}</span></h3>
                                <p>{money(basePrice(product))}</p>
                              </div>
                            </button>
                            <div className={styles.posProductOverlay}>
                              <div className={`${styles.posProductStepper} ${density.stepper}`} role="group" aria-label={`${product.name}: savat miqdori`}>
                                {firstLine ? (
                                  <>
                                    <HoldButton
                                      aria-label={`${product.name}: savatdan bittani ayirish`}
                                      disabled={isSubmitting}
                                      type="button"
                                      hold={lines?.length===1}
                                      onStep={(button) => {
                                        if (submissionLock.current) return;
                                        if (lines?.length === 1) {
                                          if (quantity === 1 && button === document.activeElement) {
                                            button.parentElement?.querySelector<HTMLButtonElement>("[data-pos-increase]")?.focus();
                                          }
                                          changeQuantity(firstLine.key, -1);
                                        } else {
                                          setRemoveFromProductId(product.id);
                                        }
                                      }}
                                    >
                                      <Minus aria-hidden="true" size={16} />
                                    </HoldButton>
                                    <output className={`${styles.posProductCount} ${density.stepperCount}`} aria-label="Savatdagi son"><QuantityDigits value={quantity}/></output>
                                  </>
                                ) : null}
                                <HoldButton
                                  aria-label={`${product.name}: savatga bittani qo'shish`}
                                  data-pos-increase=""
                                  disabled={isSubmitting || (product.variants.length<=1&&product.modifiers.length===0&&Boolean(firstLine&&lines?.length===1&&firstLine.quantity>=99))}
                                  hold={product.variants.length<=1 && product.modifiers.length===0}
                                  onStep={(button) => addProduct(product, button)}
                                  type="button"
                                >
                                  <Plus aria-hidden="true" size={17} />
                                </HoldButton>
                              </div>
                            </div>
                          </div>
                        );
                    })}
                  </Fragment>
                ))}
              </div>
            ) : (
              <StaffEmpty title="Mahsulot topilmadi">
                Qidiruv yoki kategoriyani o'zgartiring.
              </StaffEmpty>
            )}
          </section>
          <aside
            id="pos-cart"
            className={styles.receipt}
            data-hidden={mobileView !== "cart"}
            aria-label="Joriy buyurtma"
          >
            <div className={styles.receiptHeader}>
              <h2>Joriy buyurtma</h2>
              <span className={styles.badge}>{itemCount} ta</span>
            </div>
            <div className={styles.cartLines}>
              {cart.length ? (
                cart.map((line) => (
                  <div className={styles.cartLine} key={line.key}>
                    <div className={styles.cartLineHeader}>
                      <div>
                        <strong>{line.product.name}</strong>
                        {(line.variant?.name || line.modifiers.length > 0) && <p className={styles.muted}>
                          {line.variant?.name}
                          {line.modifiers.length
                            ? `${line.variant?.name ? " · " : ""}${line.modifiers.map((item) => `${item.modifier.name}${(item.quantity ?? 1) > 1 ? ` ×${item.quantity}` : ""}`).join(", ")}`
                            : ""}
                        </p>}
                      </div>
                      <button
                        className={styles.iconButton}
                        disabled={isSubmitting}
                        aria-label={`${line.product.name}ni o'chirish`}
                        title="O'chirish"
                        onClick={() => changeQuantity(line.key, -line.quantity)}
                        type="button"
                      >
                        <Trash2 size={17} />
                      </button>
                    </div>
                    <div className={styles.cartLineBottom}>
                      <div className={styles.quantity}>
                        <HoldButton
                          aria-label={`${line.product.name}ni kamaytirish`}
                          disabled={isSubmitting}
                          onStep={() => changeQuantity(line.key, -1)}
                          type="button"
                        >
                          <Minus size={16} />
                        </HoldButton>
                        <span><QuantityDigits value={line.quantity}/></span>
                        <HoldButton
                          aria-label={`${line.product.name}ni ko'paytirish`}
                          disabled={isSubmitting || line.quantity>=99}
                          onStep={() => changeQuantity(line.key, 1)}
                          type="button"
                        >
                          <Plus size={16} />
                        </HoldButton>
                      </div>
                      <button
                        className={styles.cartEditPrice}
                        type="button"
                        disabled={isSubmitting}
                        aria-label={`${line.product.name}: narxni o‘zgartirish`}
                        onClick={() => {
                          setPriceLineKey(line.key);
                          setPriceInput(String(line.unitPriceOverride ?? Number(line.variant?.sellingPrice ?? line.product.sellingPrice)));
                        }}
                      >
                        <strong>{money(lineTotal(line))}</strong>
                        <Pencil size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <StaffEmpty title="Buyurtma bo'sh">
                  Menyudan mahsulot tanlang.
                </StaffEmpty>
              )}
            </div>
            <div className={styles.receiptFooter}>
              <button
                className={styles.checkoutTrigger}
                data-mz-critical-action
                disabled={isSubmitting || !cart.length}
                onClick={openCheckout}
                type="button"
              >
                <span>To&apos;lovga o&apos;tish</span>
                <strong>{money(total)}</strong>
                <ArrowRight size={20} aria-hidden="true" />
              </button>
            </div>
          </aside>
        </div>
      )}
      {priceLine && (
        <StaffDialog title="Mahsulot narxini o‘zgartirish" onClose={() => setPriceLineKey(null)}>
          <div className={styles.checkoutSheetBody}>
            <strong>{priceLine.product.name}</strong>
            <label className={styles.field}>
              <span>1 dona narxi, so‘m</span>
              <input
                className={styles.input}
                inputMode="numeric"
                maxLength={9}
                value={priceInput}
                onChange={(event) => setPriceInput(sanitizeCashInput(event.target.value).slice(0, 9))}
              />
            </label>
            <p className={styles.note}>Faqat shu savat qatoriga tegishli. Qo‘shimchalar narxi alohida hisoblanadi.</p>
            {catalogOffline && <p className={styles.pendingSync} role="status">Qo‘lda narx belgilash uchun internetga ulaning.</p>}
            <div className={styles.checkoutSheetActions}>
              {priceLine.unitPriceOverride !== undefined && (
                <button type="button" className={styles.secondary} onClick={() => setLinePrice(priceLine)}>Katalog narxini tiklash</button>
              )}
              <button
                type="button"
                className={styles.primary}
                data-keyboard-primary
                disabled={catalogOffline || priceInput === "" || !isPosUnitPriceOverride(Number(priceInput))}
                onClick={() => setLinePrice(priceLine, Number(priceInput))}
              >Narxni saqlash</button>
            </div>
          </div>
        </StaffDialog>
      )}
      {catalog && checkoutOpen && (
        <StaffDialog
          title={isDelivery ? "Yetkazib berish" : isDineIn ? "Zal buyurtmasi" : "Olib ketish va to'lov"}
          busy={isSubmitting}
          onClose={() => {
            setCheckoutOpen(false);
            setError(null);
          }}
        >
          <div className={styles.checkoutSheetBody}>
            <div className={styles.totalRow}>
              <span>{itemCount} ta mahsulot</span>
              <strong>{money(total)}</strong>
            </div>

            <div className={styles.checkoutSheetSection}>
              <span className={styles.checkoutLabel}>Buyurtma turi</span>
              <div
                className={styles.segments}
                role="group"
                aria-label="Buyurtma turi"
              >
                <button
                  className={styles.segment}
                  aria-pressed={isDineIn}
                  disabled={isSubmitting}
                  onClick={() => {
                    if (isDelivery) setPayLater(false);
                    setOrderType("DINE_IN");
                  }}
                  type="button"
                >
                  <Utensils size={16} />
                  Zal
                </button>
                <button
                  className={styles.segment}
                  aria-pressed={orderType === "TAKEAWAY"}
                  disabled={isSubmitting}
                  onClick={() => {
                    setOrderType("TAKEAWAY");
                    setPayLater(false);
                  }}
                  type="button"
                >
                  <ShoppingBag size={16} />
                  Olib ketish
                </button>
                {(typeof configuredDeliveryFee === "number" || isDelivery) && (
                  <button className={styles.segment} aria-pressed={isDelivery}
                    disabled={isSubmitting || !deliveryOnline}
                    onClick={() => { if (!isDelivery) setPayLater(false); setOrderType("DELIVERY"); }}
                    type="button">
                    <Truck size={16} /> Yetkazib berish
                  </button>
                )}
              </div>
              {isDelivery && (
                <div className={styles.checkoutSheetSection}>
                  <label className={styles.deliveryField}>
                    <span>Mijoz ismi (ixtiyoriy)</span>
                    <input className={styles.input} disabled={isSubmitting} maxLength={120}
                      value={delivery.name} onChange={(event) => setDelivery({ ...delivery, name: event.target.value })} />
                  </label>
                  <label className={styles.deliveryField}>
                    <span>Mijoz telefoni</span>
                    <MaskedPhoneInput disabled={isSubmitting} aria-label="Mijoz telefoni" required
                      aria-invalid={Boolean(delivery.phone) && !validDeliveryPhone}
                      value={delivery.phone} onValueChange={phone => setDelivery(current => ({ ...current, phone }))} />
                  </label>
                  <label className={styles.deliveryField}>
                    <span>Yetkazish manzili</span>
                    <input className={styles.input} disabled={isSubmitting} maxLength={500}
                      value={delivery.address} onChange={(event) => setDelivery({ ...delivery, address: event.target.value })} />
                  </label>
                  <label className={styles.deliveryField}>
                    <span>Yetkazish narxi (so‘m)</span>
                    <input className={styles.input} disabled={isSubmitting} inputMode="numeric"
                      maxLength={9} value={delivery.fee} aria-invalid={!validDeliveryFee} aria-describedby="pos-delivery-fee-hint"
                      onChange={(event) => {
                        const fee = event.target.value;
                        if (/^[0-9]{0,9}$/.test(fee)) setDelivery({ ...delivery, fee });
                      }} />
                  </label>
                  <p id="pos-delivery-fee-hint" className={validDeliveryFee ? styles.muted : styles.error} role={validDeliveryFee ? undefined : "alert"}>{validDeliveryFee ? "Maksimal 100 000 so‘m. Bepul yetkazish uchun 0." : POS_DELIVERY_FEE_LIMIT_MESSAGE}</p>
                  <p className={styles.muted}>{deliveryOnline
                    ? `Yetkazish tarifi: ${money(deliveryFee)}. Jami: ${money(total)}.`
                    : "Yetkazish uchun jonli ulanish kerak."}</p>
                </div>
              )}
              {isDineIn && (
                <label className={styles.checkoutTable}>
                  <span>
                    Stol <small>(ixtiyoriy)</small>
                  </span>
                  <StaffSelect
                    aria-label="Stol (ixtiyoriy)"
                    disabled={isSubmitting || !tables.length}
                    value={tableId}
                    onChange={(event) => setTableId(event.target.value)}
                  >
                    <option value="">Tanlanmagan</option>
                    {tables.map((table) => (
                      <option key={table.id} value={table.id}>
                        {table.hall?.name
                          ? table.hall.name + " · " + table.name
                          : table.name}
                      </option>
                    ))}
                  </StaffSelect>
                </label>
              )}
              {isDineIn || isDelivery ? (
                <div className={styles.checkoutSheetSection}>
                  <span className={styles.checkoutLabel}>
                    To'lov qachon olinadi?
                  </span>
                  <div
                    className={styles.segments}
                    role="group"
                    aria-label="To'lov vaqti"
                  >
                    <button
                      aria-pressed={!payLater}
                      className={styles.segment}
                      disabled={isSubmitting}
                      onClick={() => {
                        setPayLater(false);
                      }}
                      type="button"
                    >
                      {isDelivery ? "Hozir to‘lov olish" : "Hozir to'lash"}
                    </button>
                    <button
                      aria-pressed={payLater}
                      className={styles.segment}
                      disabled={isSubmitting || (isDelivery && !courierPaymentEnabled)}
                      onClick={() => setPayLater(true)}
                      type="button"
                    >
                      {isDelivery ? "Yetkazilganda to‘lov olish" : "Chiqishda to'lash"}
                    </button>
                  </div>
                </div>
              ) : null}
              {deferPayment ? (
                <p className={styles.muted}>
                  {isDelivery
                    ? "Hozir hech qanday pul yozilmaydi. Kuryer buyurtmani topshirganda to‘lov turini tanlaydi."
                    : "Hozir faqat oshxona cheki chiqadi. Mijoz chiqayotganda to'lov kassada qabul qilinadi."}
                </p>
              ) : null}
            </div>

            {!deferPayment && paymentMethods.length > 0 ? (
              <div className={styles.checkoutSheetSection}>
                <span className={styles.checkoutLabel}>To'lov turi</span>
                <CashierPaymentPicker
                  disabled={isSubmitting}
                  methods={paymentMethods.map(({ code }) => code)}
                  onChange={setPaymentCode}
                  partialAllowed={partialAllowed}
                  partialValue={PARTIAL_CASH}
                  value={paymentCode}
                />
                {isPartialCash ? (
                  partialAllowed ? (
                    <PartialCashFields value={partialCash} card={split?.card ?? null} onChange={setPartialCash} disabled={isSubmitting} />
                  ) : (
                    <p className={styles.note}>Qisman naqd uchun Naqd va Karta faol, internet ulangan bo‘lishi kerak.</p>
                  )
                ) : null}
                {!isPartialCash && !methodAvailable && paymentCode ? (
                  <p className={styles.note} role="alert">Tanlangan to‘lov usuli faol emas. Boshqa usulni tanlang.</p>
                ) : null}
                {!isCashPayment ? (
                  <p className={styles.note}>
                    Naqd bo'lmagan to'lovni terminalda yoki tegishli xizmatda tekshiring.
                    Tizim uni provayder orqali avtomatik tasdiqlamaydi.
                  </p>
                ) : null}
              </div>
            ) : null}
            {!deferPayment && paymentMethods.length === 0 ? (
              <p className={styles.pendingSync} role="alert">
                Hozir internet uzilgan va naqd to'lov usuli yoqilmagan. Smena
                buyurtmasini to'lov usuli mavjud bo'lganda qabul qiling.
              </p>
            ) : null}

            {!deferPayment && isCashPayment && (
              <div className={styles.checkoutSheetSection}>
                <label className={styles.field}>
                  <span>Qabul qilingan naqd pul</span>
                  <input
                    className={styles.input}
                    inputMode="numeric"
                    type="text"
                    maxLength={12}
                    pattern="[0-9]*"
                    placeholder="0"
                    disabled={isSubmitting}
                    value={cashReceived}
                    onChange={(event) =>
                      setCashEntry({ value: sanitizeCashInput(event.target.value), total })
                    }
                  />
                </label>
                <div className={styles.change} role="status">
                  <span>{received < total ? "Yetishmayapti" : "Qaytim"}</span>
                  <strong>
                    {money(received < total ? total - received : change)}
                  </strong>
                </div>
              </div>
            )}

            {priceOverridesNeedNetwork && (
              <p className={styles.pendingSync} role="alert">Qo‘lda narx belgilangan buyurtmani tasdiqlash uchun internetga ulaning yoki katalog narxini tiklang.</p>
            )}
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            <div className={styles.checkoutSheetActions}>
              <button
                className={styles.primary}
                disabled={isSubmitting || !canSubmit}
                data-keyboard-primary
                data-mz-critical-action={!deferPayment || undefined}
                data-mz-keep-size={!deferPayment || undefined}
                onClick={() => void submitOrder()}
                type="button"
              >
                {deferPayment ? <Utensils size={19} /> : <Banknote size={19} />}
                {isSubmitting
                  ? "Tasdiqlanmoqda..."
                  : deferPayment
                    ? "Oshxonaga yuborish"
                    : "To'lov va buyurtmani tasdiqlash"}
              </button>
            </div>
          </div>
        </StaffDialog>
      )}
      {catalog && mobileView === "cart" && (
        <div className={styles.mobilePaybar}>
          <div>
            <small>{itemCount} ta mahsulot</small>
            <strong>{money(total)}</strong>
          </div>
          <button
            className={styles.primary}
            data-mz-critical-action
            disabled={isSubmitting || !cart.length}
            onClick={openCheckout}
            type="button"
          >
            To&apos;lovga o&apos;tish
            <ArrowRight size={18} />
          </button>
        </div>
      )}
      {/*
        SOTUVDAN KEYINGI QADAM.
        Ilgari muvaffaqiyat savat ichidagi kichik banner edi: qaytim
        bir qatorda ko'rinardi, chekka o'tish yo'li yo'q edi (chek
        sahifasi bor, lekin unga hech qayerdan havola qilinmagan) va
        mobil'da kassir bo'sh "Buyurtma" ko'rinishida qolib ketardi.
      */}
      {success && (
        <StaffDialog
          title={
            success.offlineQueued
              ? "Buyurtma qurilmada saqlandi"
              : "Buyurtma qabul qilindi"
          }
          onClose={() => setSuccess(null)}
        >
          <p className={styles.ticketNumber}>
            #{success.order.displayOrderNumber ?? success.order.orderNumber}
          </p>
          {success.offlineQueued ? (
            <div className={styles.pendingSync} role="status">
              {success.payLater
                ? "Internet ulanmagani sababli buyurtma va uning cheklari qurilmadagi navbatga saqlandi. To'lovni sinxronlangandan keyin qabul qiling."
                : "Internet ulanmagani sababli buyurtma va chek qurilmadagi navbatga saqlandi. Serverga internet tiklangach avtomatik yuboriladi."}
            </div>
          ) : null}
          {success.payLater ? (
            <p className={styles.muted} role="status">
              {success.type === "DELIVERY"
                ? "To‘lov olinmadi. Kuryer yetkazilganda qabul qiladi."
                : "To'lov hali olinmadi. Mijoz chiqayotganda kassada qabul qiling."}
            </p>
          ) : (
            <div className={styles.change} role="status">
              <span>Qaytim</span>
              <strong>{money(success.payment.change)}</strong>
            </div>
          )}
          <div className={styles.totalRow}>
            <span>Buyurtma summasi</span>
            <strong>{money(success.order.total)}</strong>
          </div>
          <div className={styles.dialogActions} data-keyboard-actions>
            {success.payLater && success.type !== "DELIVERY" && !success.offlineQueued && success.order.id ? (
              <button
                className={styles.button}
                onClick={() =>
                  router.push(
                    `/pos/payment?orderId=${encodeURIComponent(success.order.id!)}`,
                  )
                }
                type="button"
              >
                <Banknote size={18} />
                To'lovlar
              </button>
            ) : null}
            {success.order.receipts?.find(
              (receipt) =>
                receipt.documentType === "RECEIPT" || (success.payLater && receipt.documentType === "ORDER_SLIP") || !receipt.documentType,
            )?.id ? (
              <button
                className={styles.button}
                onClick={() =>
                  router.push(
                    `/pos/receipt/${success.order.receipts!.find((receipt) => receipt.documentType === "RECEIPT" || (success.payLater && receipt.documentType === "ORDER_SLIP") || !receipt.documentType)!.id}`,
                  )
                }
                type="button"
              >
                <ReceiptText size={18} />
                Chek
              </button>
            ) : null}
            <button
              className={styles.primary}
              data-keyboard-primary
              onClick={() => setSuccess(null)}
              type="button"
            >
              <Plus size={18} />
              Yangi buyurtma
            </button>
          </div>
        </StaffDialog>
      )}
      {removalLines && removalProduct ? (
        <StaffDialog
          title={`${removalProduct.name}: qaysi qatordan ayiramiz?`}
          onClose={() => setRemoveFromProductId(null)}
        >
          <div className={styles.posRemovalOptions}>
            {removalLines.map((line) => (
              <button
                className={styles.button}
                disabled={isSubmitting}
                key={line.key}
                type="button"
                onClick={() => {
                  changeQuantity(line.key, -1);
                  setRemoveFromProductId(null);
                }}
              >
                <Minus size={18} aria-hidden="true" />
                <span>
                  {line.variant?.name ?? "Standart"}
                  {line.modifiers.map((item) => ` · ${item.modifier.name} ×${item.quantity ?? 1}`)}
                  {` · savatda ${line.quantity} ta`}
                </span>
              </button>
            ))}
          </div>
        </StaffDialog>
      ) : null}
      {selectedProduct && (
        <StaffDialog
          title={selectedProduct.name}
          className={density.modifierDialog ?? ""}
          onClose={() => setSelectedProduct(null)}
        >
          <div className={density.modifierPreview} data-mz-pos-product-preview>
            <div ref={selectedProductMedia} className={density.modifierPreviewMedia}>
              <CatalogProductImage variant="cashier" src={selectedProduct.imageUrl} />
            </div>
            <strong>{money(selectedProduct.variants.find((variant) => variant.id === selectedVariantId)?.sellingPrice ?? basePrice(selectedProduct))}</strong>
          </div>
          {selectedProduct.variants.length > 1 && (
            <fieldset className={styles.choices}>
              <legend className={styles.subheading}>Mahsulot turi</legend>
              {selectedProduct.variants.map((variant) => (
                <label className={styles.choice} key={variant.id}>
                  <input
                    type="radio"
                    name="product-variant"
                    checked={selectedVariantId === variant.id}
                    onChange={() => setSelectedVariantId(variant.id)}
                  />
                  <span>{variant.name}</span>
                  <strong>{money(variant.sellingPrice)}</strong>
                </label>
              ))}
            </fieldset>
          )}
          {!!selectedProduct.modifiers.length && (
            <PosModifierChoices
              modifiers={selectedProduct.modifiers}
              quantities={selectedModifierQuantities}
              disabled={isSubmitting}
              setQuantities={setSelectedModifierQuantities}
            />
          )}
          <div className={styles.dialogActions} data-keyboard-actions>
            <button
              className={styles.button}
              onClick={() => setSelectedProduct(null)}
              type="button"
            >
              Bekor qilish
            </button>
            <button
              className={styles.primary}
              data-keyboard-primary
              onClick={() => {
                addLine(
                  selectedProduct,
                  selectedProduct.variants.find(
                    (item) => item.id === selectedVariantId,
                  ),
                  selectedProduct.modifiers.flatMap((item) => {
                    const quantity =
                      selectedModifierQuantities[item.modifier.id] ?? 0;
                    return quantity > 0 ? [{ ...item, quantity }] : [];
                  }),
                );
                setSelectedProduct(null);
              }}
              type="button"
            >
              <Plus size={18} />
              Qo'shish
            </button>
          </div>
        </StaffDialog>
      )}
    </StaffShell>
  );
}

function basePrice(product: Product): number {
  return Number(
    (
      product.variants.find((variant) => variant.isDefault) ??
      product.variants[0]
    )?.sellingPrice ?? product.sellingPrice,
  );
}
function PosModifierChoices({
  modifiers,
  quantities,
  disabled,
  setQuantities,
}: {
  modifiers: Modifier[];
  quantities: Record<string, number>;
  disabled: boolean;
  setQuantities: (update: (current: Record<string, number>) => Record<string, number>) => void;
}) {
  const counted = modifiers.filter((item) => item.maxSelect !== 1);
  const selectable = modifiers.filter((item) => item.maxSelect === 1);

  return (
    <section className={density.modifiers} aria-label="Qo'shimchalar">
      {counted.length > 0 && (
        <fieldset className={density.modifierGroup}>
          <legend>Miqdori belgilanadi</legend>
          <div className={density.modifierGrid}>
            {counted.map((item) => {
              const { id, name, imageUrl, price } = item.modifier;
              const quantity = quantities[id] ?? 0;
              const minimum = Math.max(item.minSelect ?? 0, item.isRequired ? 1 : 0);
              const maximum = Math.min(99,item.maxSelect ?? 99);
              const change = (delta: number) =>
                setQuantities((current) => ({
                  ...current,
                  [id]: Math.max(minimum, Math.min(maximum, (current[id] ?? 0) + delta)),
                }));

              return (
                <div className={density.modifierOption} key={id}>
                  <span className={density.modifierIcon} aria-hidden="true"><AddonIcon src={imageUrl} /></span>
                  <span className={density.modifierMeta}>
                    <span>{name}</span>
                    <small>{money(price)} / dona{item.isRequired ? " · Majburiy" : ""}</small>
                  </span>
                  <span className={`${styles.quantity} ${density.modifierStepper}`}>
                    <HoldButton aria-label={`${name}ni kamaytirish`} disabled={disabled || quantity <= minimum} onStep={() => change(-1)} type="button">
                      <Minus aria-hidden="true" size={16} />
                    </HoldButton>
                    <output aria-label={`${name} miqdori`}><QuantityDigits value={quantity}/></output>
                    <HoldButton aria-label={`${name}ni ko'paytirish`} disabled={disabled || quantity >= maximum} onStep={() => change(1)} type="button">
                      <Plus aria-hidden="true" size={16} />
                    </HoldButton>
                  </span>
                </div>
              );
            })}
          </div>
        </fieldset>
      )}
      {selectable.length > 0 && (
        <fieldset className={density.modifierGroup}>
          <legend>Bir martalik tanlov</legend>
          <div className={density.modifierGrid}>
            {selectable.map((item) => {
              const { id, name, imageUrl, price } = item.modifier;
              const minimum = Math.max(item.minSelect ?? 0, item.isRequired ? 1 : 0);
              return (
                <label className={`${density.modifierOption} ${density.toggleOption}`} key={id}>
                  <span className={density.modifierIcon} aria-hidden="true"><AddonIcon src={imageUrl} /></span>
                  <span className={density.modifierMeta}>
                    <span>{name}</span>
                    <small>{money(price)}{item.isRequired ? " · Majburiy" : ""}</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={(quantities[id] ?? 0) > 0}
                    disabled={disabled || minimum >= 1}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setQuantities((current) => ({ ...current, [id]: checked ? 1 : 0 }));
                    }}
                  />
                </label>
              );
            })}
          </div>
        </fieldset>
      )}
    </section>
  );
}

function catalogCartLineKey(product: Product, variant: Variant | undefined, modifiers: Modifier[]): string {
  return [product.id, variant?.id ?? "base", ...modifiers
    .map((item) => `${item.modifier.id}:${item.quantity ?? 1}`)
    .sort()].join(":");
}

function lineTotal(line: CartLine): number {
  return (
    ((line.unitPriceOverride ?? Number(line.variant?.sellingPrice ?? line.product.sellingPrice)) +
      line.modifiers.reduce(
        (sum, item) => sum + Number(item.modifier.price) * (item.quantity ?? 1),
        0,
      )) *
    line.quantity
  );
}
