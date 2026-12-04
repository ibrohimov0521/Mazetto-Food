"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Banknote,
  Check,
  Plus,
  ReceiptText,
  RotateCcw,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { PermissionGuard } from "../../../../components/auth/permission-guard";
import { useAuth } from "../../../../components/auth/auth-provider";
import {
  StaffDialog,
  StaffEmpty,
  StaffShell,
  StaffSync,
} from "../../../../components/staff/staff-shell";
import styles from "../../../../components/staff/staff.module.css";
import {
  CashChangePanel,
  resolveCash,
} from "../../../../components/payment/cash-change-panel";
import {
  paymentMethodLabel,
  type PaymentMethodCode,
} from "../../../../components/payment/payment-methods";
import { calculateOutstandingPaymentBalance } from "../../../../lib/payment-balance.mjs";
import {
  apiFetch,
  isOfflineQueuedResult,
  SessionExpiredError,
} from "../../../../lib/api";
import { useStaffRealtime } from "../../../../lib/use-staff-realtime";
import { Pagination } from "../../../../components/admin-ui/pagination";
import { CashierWorkspaceNavigation } from "../../../../components/staff/staff-panel-navigation";
import {
  formatMoney,
  orderTypeLabels,
  type OrderType,
} from "../../../../lib/order-display";

type Order = {
  id: string;
  orderNumber: string;
  displayOrderNumber?: string | null;
  source?: "WEB" | "TELEGRAM" | "POS";
  status: string;
  paymentStatus: string;
  total: string;
  type?: OrderType | null;
  table?: { name?: string | null; number?: number | null } | null;
  createdBy?: { firstName: string; lastName?: string | null } | null;
  items: {
    id: string;
    productName: string;
    variantName?: string | null;
    quantity: string;
    totalPrice: string;
  }[];
  payments: {
    id: string;
    amount: string;
    status: string;
    refunds?: { amount: string }[];
  }[];
};
type Shift = { id: string; status: string; shiftNumber?: number } | null;
type PaymentMethodOption = { code: PaymentMethodCode; name: string };
type Tender = { code: PaymentMethodCode; amount: string };
type ProcessResult = {
  offlineReceiptQueued?: boolean;
  order?: {
    id: string;
    orderNumber: string;
    displayOrderNumber?: string | null;
    paymentStatus: string;
    receipts?: { id: string; createdAt: string }[] | null;
  } | null;
};
type Completion = {
  orderLabel: string;
  paid: number;
  change: number;
  receiptId: string | null;
  offlineQueued: boolean;
  offlineReceiptQueued: boolean;
};

const createPaymentKey = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;

const orderPageSize = 50;

export default function PaymentPage() {
  return (
    <PermissionGuard permission="PAYMENT_CREATE">
      <PaymentTerminal />
    </PermissionGuard>
  );
}

function PaymentTerminal() {
  const router = useRouter();
  const { logout, session, user } = useAuth();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodOption[]>(
    [],
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [tenders, setTenders] = useState<Tender[]>([
    { code: "CASH", amount: "" },
  ]);
  const [cashReceived, setCashReceived] = useState("");
  const [currentShift, setCurrentShift] = useState<Shift>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [completion, setCompletion] = useState<Completion | null>(null);
  const [paymentKey, setPaymentKey] = useState(createPaymentKey);
  const submissionLock = useRef(false);
  const loadRequest = useRef<AbortController | null>(null);
  /*
   * Idempotentlik kaliti FAQAT urinish o'zgarganda yangilanadi.
   * `attemptRef` — oxirgi hisoblangan "imzo". Bir xil imzo bilan qayta
   * bosilsa kalit o'zgarmaydi va backend `paymentOperation.idempotencyKey`
   * unique indeksi ikkinchi to'lovni yaratmaydi.
   */
  const attemptRef = useRef<string | null>(null);
  const enabledPaymentMethods = useMemo(
    () => paymentMethods.map((method) => method.code),
    [paymentMethods],
  );

  const handleFailure = useCallback(
    (caught: unknown, fallback: string): string => {
      if (caught instanceof SessionExpiredError) {
        void logout();
        return caught.message;
      }

      return caught instanceof Error ? caught.message : fallback;
    },
    [logout],
  );

  const loadOrders = useCallback(async (): Promise<boolean> => {
    if (submissionLock.current) return false;
    loadRequest.current?.abort();
    const controller = new AbortController();
    loadRequest.current = controller;
    setIsLoading(true);
    setLoadError(null);
    try {
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(12000),
      ]);
      const params = new URLSearchParams({
        paymentStatus: "PENDING",
        excludeStatus: "CANCELLED",
        excludeType: "DELIVERY",
        limit: String(orderPageSize),
        offset: String(offset),
      });
      if (appliedSearch) params.set("search", appliedSearch);
      const requestedOrderId = new URLSearchParams(window.location.search).get(
        "orderId",
      );
      const [nextOrders, shift, requestedOrder, nextPaymentMethods] =
        await Promise.all([
          apiFetch<Order[]>(`/orders?${params.toString()}`, {
            cache: "no-store",
            signal,
          }),
          apiFetch<Shift>("/cash-register/shift", { signal }).catch(() => null),
          requestedOrderId
            ? apiFetch<Order>(
                `/orders/${encodeURIComponent(requestedOrderId)}`,
                {
                  cache: "no-store",
                  signal,
                },
              ).catch(() => null)
            : Promise.resolve(null),
          apiFetch<PaymentMethodOption[]>("/payments/methods", {
            cache: "no-store",
            signal,
          }),
        ]);

      if (controller.signal.aborted) {
        return false;
      }
      if (!nextPaymentMethods.length) {
        throw new Error("Kassada hozircha faol to'lov usuli yo'q.");
      }

      const payable = nextOrders.filter(
        (order) => order.paymentStatus !== "PAID" && order.type !== "DELIVERY",
      );
      if (
        requestedOrder &&
        requestedOrder.paymentStatus !== "PAID" &&
        requestedOrder.status !== "CANCELLED" &&
        requestedOrder.type !== "DELIVERY" &&
        !payable.some((order) => order.id === requestedOrder.id)
      ) {
        payable.unshift(requestedOrder);
      }
      setOrders(payable);
      setPaymentMethods(nextPaymentMethods);
      setCurrentShift(shift);
      setUpdatedAt(new Date());
      setSelectedOrderId((current) =>
        current && payable.some((order) => order.id === current)
          ? current
          : requestedOrder &&
              payable.some((order) => order.id === requestedOrder.id)
            ? requestedOrder.id
            : (payable[0]?.id ?? null),
      );
      return true;
    } catch (caught) {
      if (controller.signal.aborted) {
        return false;
      }
      // Bo'sh ro'yxat va yuklanmagan ro'yxat — IKKI XIL holat.
      setOrders(null);
      setLoadError(handleFailure(caught, "Buyurtmalar yuklanmadi."));
      return false;
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, [appliedSearch, handleFailure, offset]);

  useEffect(() => {
    void loadOrders();
    return () => loadRequest.current?.abort();
  }, [loadOrders]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedSearch(search.trim());
      setOffset(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const realtimeState = useStaffRealtime({
    accessToken: session?.tokens.accessToken,
    branchId: user?.branchId,
    cursorScope: `${user?.id ?? "staff"}:payment-queue:${user?.branchId ?? "all"}`,
    onEvent: () => loadOrders(),
  });

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void loadOrders();
    };
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadOrders]);

  const selectedOrder = useMemo(
    () => orders?.find((order) => order.id === selectedOrderId) ?? null,
    [orders, selectedOrderId],
  );
  const total = Number(selectedOrder?.total ?? 0);
  const paymentBalance = selectedOrder
    ? calculateOutstandingPaymentBalance(
        selectedOrder.total,
        selectedOrder.payments,
      )
    : null;
  const paymentBalanceValid = !selectedOrder || paymentBalance !== null;
  const alreadyPaid = paymentBalance?.paid ?? 0;
  const outstanding = paymentBalance?.outstanding ?? 0;
  const outstandingLabel = paymentBalanceValid
    ? formatMoney(outstanding)
    : "Tekshirish kerak";
  const isSplit = tenders.length > 1;

  /*
   * Bitta tender rejimida summa har doim qoldiqqa teng: backend bittadan
   * ortiq tender bo'lsa aniq tenglikni talab qiladi, ortiq summani esa
   * har qanday holatda rad etadi. Shuning uchun kassir summani emas,
   * USULNI tanlaydi.
   */
  const payload = useMemo<{ code: PaymentMethodCode; amount: number }[]>(() => {
    if (!isSplit) {
      const code = tenders[0]?.code ?? "CASH";
      return outstanding > 0 ? [{ code, amount: outstanding }] : [];
    }

    return tenders.map((tender) => ({
      code: tender.code,
      amount: Number(tender.amount || 0),
    }));
  }, [isSplit, outstanding, tenders]);

  const payloadTotal = payload.reduce((sum, item) => sum + item.amount, 0);
  const cashDue = payload
    .filter((item) => item.code === "CASH")
    .reduce((sum, item) => sum + item.amount, 0);
  /*
   * Naqd ulushi bo'lmasa kiritilgan qiymat butunlay e'tiborsiz qoldiriladi:
   * aks holda kassir naqddan kartaga o'tganda eski summa "qaytim" bo'lib
   * ko'rinib qolardi.
   */
  const cash = resolveCash(cashDue > 0 ? cashReceived : "", cashDue);
  const needsShift = payload.length > 0;
  const shiftMissing = needsShift && currentShift?.status !== "OPEN";
  const splitMismatch =
    paymentBalanceValid &&
    isSplit &&
    Math.round(payloadTotal) !== Math.round(outstanding);
  const canSubmit =
    !!selectedOrder &&
    paymentBalanceValid &&
    outstanding > 0 &&
    payload.length > 0 &&
    enabledPaymentMethods.length > 0 &&
    payload.every((item) => enabledPaymentMethods.includes(item.code)) &&
    payload.every((item) => item.amount > 0) &&
    !splitMismatch &&
    cash.valid &&
    !shiftMissing &&
    !isSubmitting;

  // Buyurtma almashsa tenderlar va naqd maydoni tozalanadi.
  useEffect(() => {
    setTenders([{ code: enabledPaymentMethods[0] ?? "CASH", amount: "" }]);
    setCashReceived("");
    setSubmitError(null);
  }, [enabledPaymentMethods, selectedOrderId]);

  useEffect(() => {
    const fallbackCode = enabledPaymentMethods[0];
    if (!fallbackCode) return;
    setTenders((current) =>
      current.map((tender) =>
        enabledPaymentMethods.includes(tender.code)
          ? tender
          : { ...tender, code: fallbackCode },
      ),
    );
  }, [enabledPaymentMethods]);

  /*
   * Kalitni yangilash sharti: buyurtma, qoldiq yoki YUBORILADIGAN tender
   * to'plami o'zgarsa. Xato chiqqandan keyin qayta bosish imzoni
   * o'zgartirmaydi — kalit ham o'zgarmaydi, ya'ni qayta urinish
   * mavjud operatsiyani qaytaradi, ikkinchi to'lovni yaratmaydi.
   */
  useEffect(() => {
    const attempt = JSON.stringify({
      orderId: selectedOrderId,
      outstanding: Math.round(outstanding),
      payload: payload.map((item) => [item.code, Math.round(item.amount)]),
    });

    if (attemptRef.current !== attempt) {
      attemptRef.current = attempt;
      setPaymentKey(createPaymentKey());
    }
  }, [outstanding, payload, selectedOrderId]);

  function updateTender(index: number, patch: Partial<Tender>) {
    setSubmitError(null);
    setTenders((current) =>
      current.map((tender, candidateIndex) =>
        candidateIndex === index ? { ...tender, ...patch } : tender,
      ),
    );
  }

  function addTender() {
    if (enabledPaymentMethods.length < 2) return;
    setSubmitError(null);
    setTenders((current) => {
      /*
       * Birinchi tender rejimida summa yashirin (qoldiqqa teng) edi —
       * aralash rejimga o'tganda uni ko'rinadigan qiymatga aylantiramiz,
       * aks holda yig'indi noto'g'ri hisoblanadi.
       */
      const normalized =
        current.length === 1 && current[0]
          ? [{ ...current[0], amount: String(Math.round(outstanding)) }]
          : current;
      const used = normalized.reduce(
        (sum, tender) => sum + Number(tender.amount || 0),
        0,
      );
      const rest = Math.max(0, Math.round(outstanding - used));
      return [
        ...normalized,
        { code: enabledPaymentMethods[1]!, amount: rest ? String(rest) : "" },
      ];
    });
  }

  function removeTender(index: number) {
    setSubmitError(null);
    setTenders((current) =>
      current.length > 1
        ? current.filter((_, candidateIndex) => candidateIndex !== index)
        : current,
    );
  }

  function resetForNextOrder() {
    setCompletion(null);
    setTenders([{ code: enabledPaymentMethods[0] ?? "CASH", amount: "" }]);
    setCashReceived("");
    setSubmitError(null);
    void loadOrders();
  }

  async function submitPayment() {
    if (submissionLock.current || !selectedOrder || !canSubmit) {
      return;
    }

    submissionLock.current = true;
    setIsSubmitting(true);
    setSubmitError(null);
    const order = selectedOrder;
    const orderLabel = order.displayOrderNumber ?? order.orderNumber;
    try {
      const result = await apiFetch<ProcessResult>("/payments/process", {
        method: "POST",
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          orderId: order.id,
          idempotencyKey: paymentKey,
          ...(needsShift && currentShift?.id
            ? { shiftId: currentShift.id }
            : {}),
          /*
           * Naqd ustidan qabul qilingan ortiqcha pul SERVERGA
           * YUBORILMAYDI — faqat qoldiq summasi yoziladi.
           */
          payments: payload.map((item) => ({
            paymentMethodCode: item.code,
            amount: item.amount,
          })),
        }),
      });

      const receipts = result.order?.receipts ?? [];
      const latestReceipt = [...receipts].sort((left, right) =>
        right.createdAt.localeCompare(left.createdAt),
      )[0];
      const offlineQueued = isOfflineQueuedResult(result);
      setConfirmOpen(false);
      setCompletion({
        orderLabel,
        paid: payloadTotal,
        change: cash.change,
        offlineQueued,
        offlineReceiptQueued: result.offlineReceiptQueued === true,
        receiptId:
          latestReceipt?.id ??
          (offlineQueued ? null : await findReceiptId(order.id)),
      });
      setTenders([{ code: "CASH", amount: "" }]);
      setCashReceived("");
      await loadOrders();
    } catch (caught) {
      setSubmitError(handleFailure(caught, "To'lov qabul qilinmadi."));
    } finally {
      submissionLock.current = false;
      setIsSubmitting(false);
    }
  }

  const orderLabel = selectedOrder
    ? (selectedOrder.displayOrderNumber ?? selectedOrder.orderNumber)
    : "";

  return (
    <StaffShell
      title="Kassa"
      sidebar
      actions={<CashierWorkspaceNavigation user={user} />}
    >
      <div className={`${styles.content} ${styles.narrowContent} ${styles.paymentWorkspace}`}>
        <div className={styles.overview}>
          <h2 className={styles.pageHeading}>To'lovni qabul qilish</h2>
          <StaffSync
            updatedAt={updatedAt}
            connectionState={realtimeState}
            error={!!loadError}
            refreshing={isLoading}
            onRefresh={() => void loadOrders()}
          />
        </div>

        {loadError ? (
          <div className={styles.error} role="alert">
            <span>{loadError}</span>
            <button
              className={styles.button}
              onClick={() => void loadOrders()}
              type="button"
            >
              <RotateCcw size={16} aria-hidden="true" />
              Qayta urinish
            </button>
          </div>
        ) : null}

        {isLoading && !orders ? (
          <StaffEmpty title="Buyurtmalar yuklanmoqda..." />
        ) : !orders ? null : (
          <div className={styles.payLayout}>
            <aside
              className={styles.payOrders}
              aria-label="To'lanmagan buyurtmalar"
            >
              <div className={styles.payOrdersHead}>
                <h3 className={styles.subheading}>To'lanmagan buyurtmalar</h3>
                <span className={styles.badge}>{orders.length} ta</span>
              </div>
              <label className={styles.field}>
                <span>Buyurtma qidirish</span>
                <input
                  className={styles.input}
                  onChange={(event) => setSearch(event.target.value)}
                  maxLength={120}
                  placeholder="Raqam, mijoz yoki taom"
                  type="search"
                  value={search}
                />
              </label>
              {orders.length ? (
                <div className={styles.payOrderList}>
                  {orders.map((order) => (
                    <button
                      className={styles.payOrderCard}
                      aria-pressed={selectedOrderId === order.id}
                      disabled={isSubmitting}
                      key={order.id}
                      onClick={() => setSelectedOrderId(order.id)}
                      type="button"
                    >
                      <span className={styles.payOrderLine}>
                        <strong>#{order.displayOrderNumber ?? order.orderNumber}</strong>
                        <b>{formatMoney(order.total)}</b>
                      </span>
                      <span className={styles.muted}>
                        {orderContext(order)}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <StaffEmpty title="To'lanmagan buyurtma yo'q">
                  Qidiruvni o'zgartiring yoki yangi buyurtma tushishini kuting.
                </StaffEmpty>
              )}
              {offset > 0 || orders.length >= orderPageSize ? (
                <Pagination
                  count={orders.length}
                  isLoading={isLoading}
                  noun="buyurtma"
                  offset={offset}
                  onOffsetChange={setOffset}
                  pageSize={orderPageSize}
                />
              ) : null}
            </aside>

            {selectedOrder ? (
              <section
                className={styles.payMain}
                aria-label="To'lov ma'lumotlari"
              >
                <div className={styles.payPanel}>
                  <div className={styles.payOrderHead}>
                    <div>
                      <span className={styles.muted}>Buyurtma</span>
                      <h3 className={styles.payOrderNumber}>#{orderLabel}</h3>
                      <span className={styles.muted}>
                        {orderContext(selectedOrder)}
                      </span>
                    </div>
                    <div className={styles.payTotalBox}>
                      <span>To'lanishi kerak</span>
                      <strong>{outstandingLabel}</strong>
                      {alreadyPaid > 0 ? (
                        <small>
                          Jami {formatMoney(total)} · To'langan{" "}
                          {formatMoney(alreadyPaid)}
                        </small>
                      ) : null}
                    </div>
                  </div>
                  <ul className={styles.payItems}>
                    {selectedOrder.items.map((item) => (
                      <li className={styles.payItemRow} key={item.id}>
                        <span>
                          {formatQuantity(item.quantity)} × {item.productName}
                          {item.variantName ? ` (${item.variantName})` : ""}
                        </span>
                        <b>{formatMoney(item.totalPrice)}</b>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className={styles.payPanel}>
                  <div className={styles.payOrdersHead}>
                    <h3 className={styles.subheading}>To'lov usuli</h3>
                    {enabledPaymentMethods.length > 1 ? (
                      <button
                        className={styles.button}
                        disabled={
                          isSubmitting ||
                          !paymentBalanceValid ||
                          outstanding <= 0
                        }
                        onClick={addTender}
                        type="button"
                      >
                        <Plus size={16} aria-hidden="true" />
                        Aralash to'lov
                      </button>
                    ) : null}
                  </div>

                  <div className={styles.payTenders}>
                    {tenders.map((tender, index) => (
                      <div
                        className={styles.payTenderRow}
                        data-split={isSplit}
                        key={`tender-${index}`}
                      >
                        <label className={styles.field}>
                          <span>Usul {isSplit ? index + 1 : ""}</span>
                          {enabledPaymentMethods.length === 1 ? (
                            <strong className={styles.payTenderSelect}>
                              {paymentMethodLabel(tender.code)}
                            </strong>
                          ) : (
                            <select
                              className={styles.payTenderSelect}
                              aria-label={`To'lov usuli ${index + 1}`}
                              disabled={isSubmitting}
                              value={tender.code}
                              onChange={(event) =>
                                updateTender(index, {
                                  code: event.target.value as PaymentMethodCode,
                                })
                              }
                            >
                              {enabledPaymentMethods.map((code) => (
                                <option key={code} value={code}>
                                  {paymentMethodLabel(code)}
                                </option>
                              ))}
                            </select>
                          )}
                        </label>
                        {isSplit ? (
                          <>
                            <label className={styles.field}>
                              <span>Summa</span>
                              <input
                                className={styles.input}
                                inputMode="numeric"
                                type="number"
                                min="0"
                                step="1"
                                disabled={isSubmitting}
                                value={tender.amount}
                                onChange={(event) =>
                                  updateTender(index, {
                                    amount: event.target.value,
                                  })
                                }
                              />
                            </label>
                            <button
                              className={styles.payRemove}
                              disabled={isSubmitting || tenders.length <= 1}
                              onClick={() => removeTender(index)}
                              type="button"
                            >
                              <Trash2 size={17} aria-hidden="true" />
                              <span>O'chirish</span>
                            </button>
                          </>
                        ) : (
                          <div className={styles.payFixedAmount}>
                            <span>Summa</span>
                            <strong>{outstandingLabel}</strong>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {payload.some((item) => item.code !== "CASH") ? (
                    <p className={styles.note}>
                      Naqd bo'lmagan to'lovni terminal ma'lumotidan tekshiring.
                      Tizim provayder orqali avtomatik tasdiqlamaydi.
                    </p>
                  ) : null}

                  {isSplit ? (
                    <div className={styles.paySummary}>
                      <div className={styles.paySummaryRow}>
                        <span>Kiritilgan</span>
                        <b>{formatMoney(payloadTotal)}</b>
                      </div>
                      <div className={styles.paySummaryRow}>
                        <span>Qoldiq</span>
                        <b>{outstandingLabel}</b>
                      </div>
                    </div>
                  ) : null}

                  {splitMismatch ? (
                    <p className={styles.note}>
                      Aralash to'lovda summalar yig'indisi qoldiqqa aniq teng
                      bo'lishi shart: {outstandingLabel}.
                    </p>
                  ) : null}

                  {cashDue > 0 ? (
                    <CashChangePanel
                      cashDue={cashDue}
                      value={cashReceived}
                      onChange={(next) => {
                        setSubmitError(null);
                        setCashReceived(next);
                      }}
                      cash={cash}
                      disabled={isSubmitting}
                    />
                  ) : null}

                  {selectedOrder && !paymentBalanceValid ? (
                    <div className={styles.error} role="alert">
                      <span>
                        To'lov yoki qaytarish ma'lumoti to'liq emas. Pul qabul
                        qilishdan oldin buyurtmalarni yangilang.
                      </span>
                      <button
                        className={styles.button}
                        disabled={isLoading || isSubmitting}
                        onClick={() => void loadOrders()}
                        type="button"
                      >
                        <RotateCcw size={16} aria-hidden="true" />
                        Yangilash
                      </button>
                    </div>
                  ) : null}

                  {shiftMissing ? (
                    <div className={styles.error} role="alert">
                      <span>
                        Naqd pul qabul qilish uchun smena ochilishi kerak.
                      </span>
                      <button
                        className={styles.button}
                        onClick={() => router.push("/shift")}
                        type="button"
                      >
                        Smenani ochish
                      </button>
                    </div>
                  ) : null}

                  {paymentBalanceValid && outstanding <= 0 ? (
                    <p className={styles.note}>
                      Bu buyurtmada to'lanishi kerak summa qolmagan.
                    </p>
                  ) : null}

                  {submitError ? (
                    <div className={styles.error} role="alert">
                      <span>{submitError}</span>
                      <button
                        className={styles.button}
                        disabled={isSubmitting}
                        onClick={() => void submitPayment()}
                        type="button"
                      >
                        <RotateCcw size={16} aria-hidden="true" />
                        Qayta urinish
                      </button>
                    </div>
                  ) : null}

                  <div className={styles.payActions}>
                    <div className={styles.payActionSummary}>
                      <span>To‘lov · #{orderLabel}</span>
                      <strong>{outstandingLabel}</strong>
                    </div>
                    <button
                      className={`${styles.primary} ${styles.full} ${styles.payPrimary}`}
                      disabled={!canSubmit}
                      onClick={() => setConfirmOpen(true)}
                      type="button"
                    >
                      <Banknote size={20} aria-hidden="true" />
                      {isSubmitting
                        ? "Qabul qilinmoqda..."
                        : "Tasdiqlashga o‘tish"}
                    </button>
                  </div>
                </div>
              </section>
            ) : orders.length ? (
              <StaffEmpty title="Buyurtma tanlanmagan">
                Chapdagi ro'yxatdan buyurtmani tanlang.
              </StaffEmpty>
            ) : null}
          </div>
        )}
      </div>

      {confirmOpen && selectedOrder ? (
        <StaffDialog
          title="To'lovni tasdiqlaysizmi?"
          busy={isSubmitting}
          onClose={() => setConfirmOpen(false)}
        >
          <p className={styles.muted}>
            #{orderLabel} · {tableLabel(selectedOrder)}
          </p>
          {needsShift && currentShift?.status === "OPEN" ? (
            <p className={styles.muted}>
              To'lov{" "}
              {currentShift.shiftNumber
                ? `#${currentShift.shiftNumber}`
                : "joriy"}{" "}
              smenaga yoziladi; naqd qismi kassaga qo'shiladi.
            </p>
          ) : null}
          <div className={styles.payConfirmList}>
            {payload.map((item, index) => (
              <div
                className={styles.paySummaryRow}
                key={`${item.code}-${index}`}
              >
                <span>{paymentMethodLabel(item.code)}</span>
                <b>{formatMoney(item.amount)}</b>
              </div>
            ))}
            <div className={styles.paySummaryRow} data-tone="total">
              <span>Yoziladigan summa</span>
              <b>{formatMoney(payloadTotal)}</b>
            </div>
            {cashDue > 0 ? (
              <div className={styles.paySummaryRow}>
                <span>Mijoz uzatgan naqd</span>
                <b>{formatMoney(cash.received)}</b>
              </div>
            ) : null}
          </div>
          {cash.change > 0 ? (
            <div className={styles.payDialogChange}>
              <span>Qaytim</span>
              <strong>{formatMoney(cash.change)}</strong>
            </div>
          ) : null}
          {payload.some((item) => item.code !== "CASH") ? (
            <p className={styles.note}>
              Naqd bo'lmagan to'lov avtomatik tasdiqlanmaydi; tushumni
              tekshirgandan keyingina qabul qiling.
            </p>
          ) : null}
          <p className={styles.note}>
            <TriangleAlert size={15} aria-hidden="true" /> Tasdiqlangandan keyin
            to'lov bekor qilinmaydi.
          </p>
          {submitError ? (
            <p className={styles.error} role="alert">
              {submitError}
            </p>
          ) : null}
          <div className={`${styles.dialogActions} ${styles.balancedDialogActions}`} data-keyboard-actions>
            <button
              className={styles.button}
              disabled={isSubmitting}
              onClick={() => setConfirmOpen(false)}
              type="button"
            >
              Bekor qilish
            </button>
            <button
              className={styles.primary}
              disabled={!canSubmit}
              data-keyboard-primary
              onClick={() => void submitPayment()}
              type="button"
            >
              <Check size={18} aria-hidden="true" />
              {isSubmitting ? "Qabul qilinmoqda..." : "To'lovni qabul qilish"}
            </button>
          </div>
        </StaffDialog>
      ) : null}

      {completion ? (
        <StaffDialog
          title={
            completion.offlineQueued
              ? "To'lov qurilmada saqlandi"
              : "To'lov qabul qilindi"
          }
          onClose={resetForNextOrder}
        >
          <div
            className={
              completion.offlineQueued ? styles.pendingSync : styles.success
            }
            role="status"
          >
            {completion.offlineQueued
              ? "#" +
                completion.orderLabel +
                " uchun " +
                formatMoney(completion.paid) +
                " naqd to'lov qurilmada saqlandi. " +
                (completion.offlineReceiptQueued
                  ? "Chek mahalliy printer navbatiga yuborildi, qog'oz chiqqanini tekshiring. "
                  : "Chekni chop etish navbatiga qo'shib bo'lmadi. ") +
                "Internet qaytgach serverga avtomatik sinxronlanadi."
              : "#" +
                completion.orderLabel +
                " uchun " +
                formatMoney(completion.paid) +
                " qabul qilindi."}
          </div>
          <div className={styles.payDialogChange}>
            <span>Qaytim</span>
            <strong>{formatMoney(completion.change)}</strong>
          </div>
          <div className={styles.dialogActions} data-keyboard-actions>
            {!completion.offlineQueued &&
            new URLSearchParams(window.location.search).get("returnTo") ===
              "kitchen" ? (
              <Link className={styles.secondary} data-mz-button href="/kitchen">
                Oshxonaga qaytish
              </Link>
            ) : null}
            {completion.receiptId ? (
              <Link
                className={styles.secondary}
                href={`/pos/receipt/${completion.receiptId}`}
              >
                <ReceiptText size={18} aria-hidden="true" />
                Chekni ko'rish
              </Link>
            ) : null}
            <button
              className={styles.primary}
              data-keyboard-primary
              onClick={resetForNextOrder}
              type="button"
            >
              <Check size={18} aria-hidden="true" />
              Yangi buyurtma
            </button>
          </div>
        </StaffDialog>
      ) : null}
    </StaffShell>
  );
}

/**
 * `/payments/process` javobida chek bo'lmasa (masalan qisman to'lov
 * to'liq bo'lib qolgan holatlar), chekni buyurtma bo'yicha izlaymiz.
 * Topilmasa `null` — bu to'lovni buzmaydi, faqat havola ko'rsatilmaydi.
 */
async function findReceiptId(orderId: string): Promise<string | null> {
  try {
    const receipt = await apiFetch<{ id: string }>(
      `/receipts/order/${orderId}`,
      { signal: AbortSignal.timeout(8000) },
    );
    return receipt.id;
  } catch {
    return null;
  }
}

function tableLabel(order: Order): string {
  if (order.table?.name) {
    return order.table.name;
  }

  if (order.table?.number) {
    return `${order.table.number}-stol`;
  }

  return order.type ? orderTypeLabels[order.type] : "Olib ketish";
}

function orderContext(order: Order): string {
  return [tableLabel(order), orderOrigin(order)].filter(Boolean).join(" · ");
}

function orderOrigin(order: Order): string {
  if (order.source === "WEB") return "Web buyurtma";
  if (order.source === "TELEGRAM") return "Telegram buyurtma";
  if (order.type === "DINE_IN") {
    const employee = order.createdBy;
    const name = employee
      ? [employee.firstName, employee.lastName].filter(Boolean).join(" ")
      : "";
    return name;
  }
  return "Kassa buyurtmasi";
}

function formatQuantity(value: string): string {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? String(parsed) : parsed.toFixed(2);
}
