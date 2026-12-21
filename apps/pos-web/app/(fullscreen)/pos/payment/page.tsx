"use client";

import { requestSignal } from "../../../../lib/request-signal.mjs";


import { SearchInput } from "../../../../components/ui/search-input";

import { CashierPaymentPicker } from "../../../../components/payment/cashier-payment-picker";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Banknote,
  Check,
  ReceiptText,
  RotateCcw,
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
  isCashierOtherPayment,
  paymentMethodLabel,
  type PaymentMethodCode,
} from "../../../../components/payment/payment-methods";
import { PartialCashFields } from "../../../../components/payment/partial-cash-fields";
import { PARTIAL_CASH, canSplitCashAndCard, splitCashAndCard } from "../../../../lib/partial-cash-payment.mjs";
import { isRecordList, isOptionalRecordList } from "../../../../lib/staff-read-shape";
import { calculateOutstandingPaymentBalance } from "../../../../lib/payment-balance.mjs";
import {
  apiFetch,
  isOfflineQueuedResult,
  SessionExpiredError,
} from "../../../../lib/api";
import { useStaffRealtime } from "../../../../lib/use-staff-realtime";
import { Pagination } from "../../../../components/admin-ui/pagination";
import { CashierWorkspaceNavigation, notifyCashierQueueChanged } from "../../../../components/staff/staff-panel-navigation";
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
type PaymentChoice = PaymentMethodCode | typeof PARTIAL_CASH;
type ProcessResult = {
  offlineReceiptQueued?: boolean;
  offlineReceiptNotRequired?: boolean;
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
  offlineReceiptNotRequired: boolean;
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
  const [paymentChoice, setPaymentChoice] = useState<PaymentChoice>("CASH");
  const [partialCash, setPartialCash] = useState("");
  const [cashReceived, setCashReceived] = useState("");
  const [currentShift, setCurrentShift] = useState<Shift>(null);
  const [rejectedShiftId, setRejectedShiftId] = useState<string | null>(null);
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
      const signal = requestSignal(12000, controller.signal);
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
          apiFetch<Shift>("/cash-register/shift", { cache: "no-store", signal }).catch(() => null),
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
      const ordersToCheck = isRecordList(nextOrders) && requestedOrder ? [...nextOrders, requestedOrder] : nextOrders;
      if (
        !isRecordList(ordersToCheck) ||
        !ordersToCheck.every((order) => isRecordList(order.items) &&
          isOptionalRecordList(order.payments) &&
          (order.payments == null || order.payments.every((payment) =>
            typeof payment.status === "string" &&
            (typeof payment.amount === "string" || typeof payment.amount === "number") &&
            isOptionalRecordList(payment.refunds),
          ))) ||
        !isRecordList(nextPaymentMethods)
      ) {
        throw new Error("Buyurtma ma'lumoti to'liq emas. Yangilab ko'ring.");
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
      setPaymentMethods((current) =>
        current.length === nextPaymentMethods.length &&
        current.every((method, index) => method.code === nextPaymentMethods[index]?.code)
          ? current : nextPaymentMethods,
      );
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
  const isSplit = paymentChoice === PARTIAL_CASH;
  const partialAllowed = canSplitCashAndCard(enabledPaymentMethods);
  const split = useMemo(
    () => isSplit && partialAllowed ? splitCashAndCard(outstanding, partialCash) : null,
    [isSplit, partialAllowed, outstanding, partialCash],
  );
  const payload = useMemo<{ code: PaymentMethodCode; amount: number }[]>(() => {
    if (paymentChoice === PARTIAL_CASH) {
      return split ? [{ code: "CASH", amount: split.cash }, { code: "CARD", amount: split.card }] : [];
    }
    return outstanding > 0 ? [{ code: paymentChoice, amount: outstanding }] : [];
  }, [outstanding, paymentChoice, split]);

  const payloadTotal = payload.reduce((sum, item) => sum + item.amount, 0);
  const cashDue = payload.find((item) => item.code === "CASH")?.amount ?? 0;
  const cash = resolveCash(!isSplit && cashDue > 0 ? cashReceived : "", cashDue);
  const needsShift = payload.length > 0;
  const shiftRejected = !!rejectedShiftId && currentShift?.id === rejectedShiftId;
  const shiftMissing = needsShift && (currentShift?.status !== "OPEN" || shiftRejected);
  const canSubmit =
    !!selectedOrder &&
    paymentBalanceValid &&
    outstanding > 0 &&
    payload.length > 0 &&
    payload.every((item) => enabledPaymentMethods.includes(item.code)) &&
    cash.valid &&
    !shiftMissing &&
    !isSubmitting;

  // Never carry one order's tender choice and cash into another order.
  useEffect(() => {
    setPaymentChoice("CASH");
    setPartialCash("");
    setCashReceived("");
    setSubmitError(null);
    setConfirmOpen(false);
  }, [selectedOrderId]);

  useEffect(() => {
    const fallback = enabledPaymentMethods[0];
    // No silent substitution after the cashier picks an electronic transfer.
    if (fallback && paymentChoice !== PARTIAL_CASH &&
        !isCashierOtherPayment(paymentChoice) && !enabledPaymentMethods.includes(paymentChoice)) {
      setPaymentChoice(fallback);
    }
  }, [enabledPaymentMethods, paymentChoice]);

  /*
   * Kalitni yangilash sharti: buyurtma, qoldiq yoki YUBORILADIGAN tender
   * to'plami o'zgarsa. Xato chiqqandan keyin qayta bosish imzoni
   * o'zgartirmaydi — kalit ham o'zgarmaydi, ya'ni qayta urinish
   * mavjud operatsiyani qaytaradi, ikkinchi to'lovni yaratmaydi.
   */
  useEffect(() => {
    const attempt = JSON.stringify({
      orderId: selectedOrderId,
      outstanding,
      payload: payload.map((item) => [item.code, item.amount]),
    });

    if (attemptRef.current !== attempt) {
      attemptRef.current = attempt;
      setPaymentKey(createPaymentKey());
    }
  }, [outstanding, payload, selectedOrderId]);

  function resetForNextOrder() {
    setCompletion(null);
    setPaymentChoice(enabledPaymentMethods[0] ?? "CASH");
    setPartialCash("");
    setCashReceived("");
    setSubmitError(null);
    void loadOrders();
  }

  async function submitPayment() {
    if (submissionLock.current || !selectedOrder || !canSubmit) {
      return;
    }

    if (payload.some(({ code }) => code !== "CASH") && navigator.onLine === false) {
      setSubmitError("Naqd bo‘lmagan to‘lovni qayd etish uchun internetga ulaning.");
      return;
    }
    submissionLock.current = true;
    setIsSubmitting(true);
    setSubmitError(null);
    const order = selectedOrder;
    const orderLabel = order.displayOrderNumber ?? order.orderNumber;
    let refreshAfterSubmit = false;
    try {
      const result = await apiFetch<ProcessResult>("/payments/process", {
        method: "POST",
        signal: requestSignal(20000),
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

      notifyCashierQueueChanged();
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
        offlineReceiptNotRequired: result.offlineReceiptNotRequired === true,
        receiptId:
          latestReceipt?.id ??
          (offlineQueued ? null : await findReceiptId(order.id)),
      });
      setPaymentChoice("CASH");
      setPartialCash("");
      setCashReceived("");
      refreshAfterSubmit = true;
    } catch (caught) {
      if (caught instanceof Error && caught.message === "Open shift not found for this employee and branch") {
        setRejectedShiftId(currentShift?.id ?? null);
        setConfirmOpen(false);
        setSubmitError("To'lov yozilmadi. Kassir va filialga mos smenani tekshiring, so'ng to'lovni qayta tasdiqlang.");
        refreshAfterSubmit = true;
      } else {
        setSubmitError(handleFailure(caught, "To'lov qabul qilinmadi."));
      }
    } finally {
      submissionLock.current = false;
      setIsSubmitting(false);
      if (refreshAfterSubmit) void loadOrders();
    }
  }

  const orderLabel = selectedOrder
    ? (selectedOrder.displayOrderNumber ?? selectedOrder.orderNumber)
    : "";

  return (
    <StaffShell
      title="Kassa"
      sidebar
      headerActions={<CashierWorkspaceNavigation user={user} />}
    >
      <div className={`${styles.content} ${styles.narrowContent} ${styles.paymentContent}`}>
        <div className={`${styles.overview} ${styles.opsOverview}`}>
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
              <SearchInput
                aria-label="Buyurtma qidirish"
                onChange={(event) => setSearch(event.target.value)}
                maxLength={120}
                placeholder="Raqam, mijoz yoki taom"
                value={search}
              />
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
                      <strong>
                        #{order.displayOrderNumber ?? order.orderNumber}
                      </strong>
                      <span className={styles.muted}>{tableLabel(order)}</span>
                      <span className={styles.muted}>{orderOrigin(order)}</span>
                      <b>{formatMoney(order.total)}</b>
                    </button>
                  ))}
                </div>
              ) : (
                <StaffEmpty title="To'lanmagan buyurtma yo'q">
                  Qidiruvni o'zgartiring yoki yangi buyurtma tushishini kuting.
                </StaffEmpty>
              )}
              <Pagination
                count={orders.length}
                isLoading={isLoading}
                noun="buyurtma"
                offset={offset}
                onOffsetChange={setOffset}
                pageSize={orderPageSize}
              />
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
                        {tableLabel(selectedOrder)}
                      </span>
                      <span className={styles.muted}>
                        {orderOrigin(selectedOrder)}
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
                  <div className={styles.payTenderRow}>
                    <div className={styles.payFixedAmount}>
                      <span>Qabul qilinadigan summa</span>
                      <strong>{outstandingLabel}</strong>
                    </div>
                    <div className={styles.field}>
                      <h3 className={styles.subheading}>To‘lov usuli</h3>
                      <CashierPaymentPicker<PaymentChoice>
                        disabled={isSubmitting}
                        methods={enabledPaymentMethods}
                        onChange={(value) => {
                          setSubmitError(null);
                          setPaymentChoice(value);
                          setCashReceived("");
                        }}
                        partialAllowed={partialAllowed}
                        partialValue={PARTIAL_CASH}
                        value={paymentChoice}
                      />
                    </div>
                  </div>
                  {isSplit ? (
                    partialAllowed ? (
                      <PartialCashFields value={partialCash} card={split?.card ?? null} onChange={(next) => {
                        setSubmitError(null);
                        setPartialCash(next);
                      }} disabled={isSubmitting} />
                    ) : (
                      <p className={styles.note}>Qisman naqd uchun Naqd va Karta faol bo‘lishi kerak.</p>
                    )
                  ) : null}
                  {!isSplit && !enabledPaymentMethods.includes(paymentChoice) ? (
                    <p className={styles.note} role="alert">Tanlangan to‘lov usuli faol emas. Boshqa usulni tanlang.</p>
                  ) : null}
                  {(isSplit || paymentChoice === "CARD") ? (
                    <p className={styles.note}>Karta qismini terminalda tasdiqlagandan keyin to‘lovni qabul qiling.</p>
                  ) : null}

                  {cashDue > 0 && !isSplit ? (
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
                        To'lovni qabul qilish uchun smena ochilishi kerak.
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
                        onClick={() => { if (canSubmit) setConfirmOpen(true); else void loadOrders(); }}
                        type="button"
                      >
                        <RotateCcw size={16} aria-hidden="true" />
                        Qayta urinish
                      </button>
                    </div>
                  ) : null}

                  <div className={styles.payActions}>
                    <div className={styles.payActionSummary}>
                      <span>Buyurtma #{orderLabel}</span>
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
          <div className={styles.dialogActions} data-keyboard-actions>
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
              data-mz-keep-size
              data-mz-critical-action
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
                  : completion.offlineReceiptNotRequired ? "" : "Chekni chop etish navbatiga qo'shib bo'lmadi. ") +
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
              <Link className={styles.secondary} href="/kitchen">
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
      { signal: requestSignal(8000) },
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

function orderOrigin(order: Order): string {
  if (order.source === "WEB") return "Web buyurtma";
  if (order.source === "TELEGRAM") return "Telegram buyurtma";
  if (order.type === "DINE_IN") {
    const employee = order.createdBy;
    const name = employee
      ? [employee.firstName, employee.lastName].filter(Boolean).join(" ")
      : "";
    return name ? `Zal · ${name}` : "Zal buyurtmasi";
  }
  return "Kassa buyurtmasi";
}

function formatQuantity(value: string): string {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? String(parsed) : parsed.toFixed(2);
}
