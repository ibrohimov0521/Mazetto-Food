"use client";

import { ShiftAuditPanel } from "../admin/operations-audit-panel";
import { SearchInput } from "../ui/search-input";

import { ReceiptReprintPicker } from "./receipt-reprint-picker";
import { StaffSelect } from "./staff-select";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { adminShiftListHref, adminShiftParams, readAdminShiftFilters } from "../../lib/admin-shift-filters";
import { Ban, ChevronDown, RefreshCw } from "lucide-react";
import { useAuth } from "../auth/auth-provider";
import { Select } from "../admin-ui/form";
import { CashierWorkspaceNavigation } from "./staff-panel-navigation";
import { ShiftClosePrintReport } from "./shift-close-print-report";
import { SHIFT_PAYMENT_METHODS, ShiftPaymentSummary, type ShiftPaymentTotals } from "./shift-payment-summary";
import { getApiFreshnessScope, isApiResponseCached } from "../../lib/offline-freshness.mjs";
import { readSession } from "../../lib/session";
import {
  StaffDialog,
  StaffEmpty,
  StaffShell,
} from "./staff-shell";
import styles from "./staff.module.css";
import { apiFetch, ApiRequestError, SessionExpiredError } from "../../lib/api";
import { hasPermission } from "../../lib/auth";
import { hasIssuedReceiptOrPayment, isReceiptCorrectionAdmin } from "../../lib/issued-receipt-policy";
import { orderItemCancellationRefundPlan } from "../../lib/order-item-cancellation.mjs";
import { isRecordList, isOptionalRecordList } from "../../lib/staff-read-shape";
import { formatMoney, orderStatusLabels } from "../../lib/order-display";

type ShiftRow = ShiftPaymentTotals & {
  id: string;
  shiftNumber: number;
  employeeId?: string | null;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  closedAt?: string | null;
  openingBalance: string;
  closingBalance?: string | null;
  expectedCash?: string | null;
  currentCash?: string | null;
  cashDifference?: string | null;
  orderCount?: number;
  branch?: { id: string; name: string };
  employee?: { id?: string; firstName: string; lastName?: string | null };
};

type OrderRow = {
  id: string;
  version: number;
  shiftId?: string | null;
  orderNumber: string;
  displayOrderNumber?: string | null;
  status: string;
  paymentStatus: string;
  total: string;
  type?: string | null;
  customerName?: string | null;
  notes?: string | null;
  createdAt: string;
  table?: { name?: string | null; number?: number | null } | null;
  items: {
    id: string;
    productName: string;
    variantName?: string | null;
    quantity: string;
    totalPrice: string;
    status?: string;
    cancellationReason?: string | null;
  }[];
  revenueRecords?: { paymentId: string | null }[];
  cashTransactions?: { id: string }[];
  receipts?: {
    id: string;
    documentType?: string;
    receiptNumber: string;
  }[];
  payments?: {
    id: string;
    amount: string;
    status: string;
    method?: { name: string; code: string } | null;
    refunds?: {
      id: string;
      orderItemId?: string | null;
      amount: string;
      reason: string;
      createdAt: string;
    }[];
  }[];
  statusHistory?: {
    id: string;
    toStatus: string;
    reason?: string | null;
    createdAt: string;
  }[];
};

const pageSize = 100;

export function CashierHistory({ administrative = false }: { administrative?: boolean }) {
  const router = useRouter();
  const { isReady, user } = useAuth();
  const canViewOwn = hasPermission(user, "SHIFT_VIEW_OWN");
  const canViewBranch = hasPermission(user, "SHIFT_VIEW_BRANCH");
  const [shifts, setShifts] = useState<ShiftRow[]>([]);
  const [shiftOffset, setShiftOffset] = useState(0);
  const [hasMoreShifts, setHasMoreShifts] = useState(false);
  const [loadingMoreShifts, setLoadingMoreShifts] = useState(false);
  const [shiftId, setShiftId] = useState("");
  const [reportState, setReportState] = useState<{ id: string; cached: boolean } | null>(null);
  const [entry, setEntry] = useState<{ requestedShiftId: string; adminListHref: string } | null>(null);
  const requestedShiftId = entry?.requestedShiftId ?? "";
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [status, setStatus] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [sort, setSort] = useState("newest");
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingShifts, setLoadingShifts] = useState(true);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const orderRequest = useRef<AbortController | null>(null);
  const [error, setError] = useState("");
  const [selectedOrderId, setSelectedOrderId] = useState("");
  const [message, setMessage] = useState("");
  const [cancelTarget, setCancelTarget] = useState<{
    itemId: string;
    productName: string;
    amount: string;
    idempotencyKey: string;
  } | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancellingItemId, setCancellingItemId] = useState("");
  const [isOnline, setIsOnline] = useState(true);
  const shiftPageRequest = useRef(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setEntry({
      requestedShiftId: params.get("shiftId") ?? "",
      adminListHref: administrative ? adminShiftListHref(adminShiftParams(readAdminShiftFilters(params))) : "/admin/shifts",
    });
  }, [administrative]);

  useEffect(() => {
    const updateOnline = () => setIsOnline(navigator.onLine);
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  useEffect(() => {
    if (!isReady) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    if (!canViewOwn && !canViewBranch) {
      router.replace("/access-denied");
      return;
    }
    // Wait for the route's shift ID to avoid listing shifts twice on deep links.
    if (!entry) return;

    let active = true;
    setLoadingShifts(true);
    setHasMoreShifts(false);
    setShiftOffset(0);
    setError("");
    const params = new URLSearchParams({
      limit: String(pageSize),
      offset: "0",
    });
    const endpoint = `${canViewBranch ? "/shifts" : "/cash-register/shifts"}?${params}`;
    apiFetch<ShiftRow[]>(endpoint, {
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    })
      .then(async (listedShifts) => {
        if (!active) return;
        let nextShifts = listedShifts;
        if (
          requestedShiftId &&
          !listedShifts.some((shift) => shift.id === requestedShiftId)
        ) {
          try {
            const requestedShift = await apiFetch<ShiftRow>(
              `/cash-register/shifts/${encodeURIComponent(requestedShiftId)}`,
              { cache: "no-store", signal: AbortSignal.timeout(12000) },
            );
            nextShifts = [requestedShift, ...listedShifts];
          } catch {
            // Keep the available shift list if the requested shift is outside the actor's scope.
          }
        }
        if (!active) return;
        setShiftOffset(listedShifts.length);
        setHasMoreShifts(listedShifts.length === pageSize);
        setShifts(nextShifts);
        setShiftId((current) =>
          requestedShiftId &&
          nextShifts.some((shift) => shift.id === requestedShiftId)
            ? requestedShiftId
            : current && nextShifts.some((shift) => shift.id === current)
              ? current
              : (nextShifts.find((shift) => shift.status === "OPEN")?.id ??
                nextShifts[0]?.id ??
                ""),
        );
      })
      .catch((caught) => {
        if (active)
          setError(
            caught instanceof Error ? caught.message : "Smenalar yuklanmadi.",
          );
      })
      .finally(() => {
        if (active) setLoadingShifts(false);
      });

    return () => {
      active = false;
    };
  }, [canViewBranch, canViewOwn, entry, isReady, requestedShiftId, router, user]);

  const loadMoreShifts = useCallback(async () => {
    if (!hasMoreShifts || shiftPageRequest.current) return;
    shiftPageRequest.current = true;
    setLoadingMoreShifts(true);
    setError("");
    const params = new URLSearchParams({
      limit: String(pageSize),
      offset: String(shiftOffset),
    });
    const endpoint = `${canViewBranch ? "/shifts" : "/cash-register/shifts"}?${params}`;

    try {
      const page = await apiFetch<ShiftRow[]>(endpoint, {
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      setShifts((current) => {
        const knownIds = new Set(current.map((shift) => shift.id));
        const additions = page.filter((shift) => {
          if (knownIds.has(shift.id)) return false;
          knownIds.add(shift.id);
          return true;
        });
        return [...current, ...additions];
      });
      setShiftOffset((current) => current + page.length);
      setHasMoreShifts(page.length === pageSize);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Eski smenalar yuklanmadi.",
      );
    } finally {
      shiftPageRequest.current = false;
      setLoadingMoreShifts(false);
    }
  }, [canViewBranch, hasMoreShifts, shiftOffset]);

  const loadOrders = useCallback(
    async (nextOffset = 0, append = false, quiet = false) => {
      if (quiet && orderRequest.current) return;
      orderRequest.current?.abort();
      const controller = new AbortController();
      orderRequest.current = controller;
      if (!shiftId) {
        orderRequest.current = null;
        setOrders([]);
        setSelectedOrderId("");
        setHasMore(false);
        setLoadingOrders(false);
        return;
      }
      if (!append && !quiet) {
        setOrders([]);
        setSelectedOrderId("");
        setOffset(nextOffset);
        setHasMore(false);
      }
      if (!quiet) {
        setLoadingOrders(true);
        setError("");
      }
      const params = new URLSearchParams({
        limit: String(pageSize),
        offset: String(nextOffset),
        sort,
      });
      if (status) params.set("status", status);
      if (paymentMethod) params.set("paymentMethod", paymentMethod);
      if (appliedSearch.trim()) params.set("search", appliedSearch.trim());
      try {
        const page = await apiFetch<OrderRow[]>(
          `/cash-register/shift/${encodeURIComponent(shiftId)}/orders?${params}`,
          {
            cache: "no-store",
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(15000),
            ]),
          },
        );
        if (controller.signal.aborted) return;
        if (!isRecordList(page) || !page.every((order) =>
          isRecordList(order.items) &&
          isOptionalRecordList(order.receipts) &&
          isOptionalRecordList(order.revenueRecords) &&
          isOptionalRecordList(order.cashTransactions) &&
          isOptionalRecordList(order.statusHistory) &&
          isOptionalRecordList(order.payments) &&
          (order.payments == null || order.payments.every((payment) => isOptionalRecordList(payment.refunds))),
        )) {
          throw new Error("Buyurtmalar tarixi to'liq kelmadi. Yangilab ko'ring.");
        }
        setOrders((current) =>
          append
            ? [
                ...current,
                ...page.filter(
                  (row) => !current.some((item) => item.id === row.id),
                ),
              ]
            : page,
        );
        setOffset(nextOffset);
        setHasMore(page.length === pageSize);
      } catch (caught) {
        if (controller.signal.aborted) return;
        if (caught instanceof SessionExpiredError || (caught instanceof ApiRequestError && [401, 403].includes(caught.status))) {
          setOrders([]);
          setSelectedOrderId("");
          setHasMore(false);
        }
        setError(
          caught instanceof Error ? caught.message : "Buyurtmalar yuklanmadi.",
        );
      } finally {
        if (orderRequest.current === controller) orderRequest.current = null;
        if (!controller.signal.aborted && !quiet) setLoadingOrders(false);
      }
    },
    [appliedSearch, shiftId, status, sort, paymentMethod],
  );

  useEffect(() => {
    void loadOrders(0, false);
    return () => orderRequest.current?.abort();
  }, [loadOrders]);

  const shiftStatus = shifts.find((row) => row.id === shiftId)?.status;
  useEffect(() => {
    if (!shiftId || !shiftStatus) return;
    const stop = new AbortController();
    let running = false;
    const path = "/cash-register/shifts/" + encodeURIComponent(shiftId);
    const refresh = async () => {
      if (running || document.visibilityState !== "visible") return;
      running = true;
      try {
        const detail = await apiFetch<ShiftRow>(path, {
          cache: "no-store",
          signal: AbortSignal.any([stop.signal, AbortSignal.timeout(10000)]),
        });
        if (stop.signal.aborted || detail.id !== shiftId) return;
        setShifts((current) => current.map((row) => row.id === shiftId ? { ...row, ...detail } : row));
        setReportState({ id: shiftId, cached: isApiResponseCached(
          path, window.location.pathname, getApiFreshnessScope(readSession()?.user ?? null),
        ) });
      } catch (caught) {
        if (stop.signal.aborted) return;
        if (caught instanceof SessionExpiredError || (caught instanceof ApiRequestError && [401, 403, 404].includes(caught.status))) {
          setShifts((current) => current.filter((row) => row.id !== shiftId));
          setOrders([]);
          setSelectedOrderId("");
          setShiftId("");
        } else {
          setReportState({ id: shiftId, cached: true });
        }
      } finally {
        running = false;
      }
    };
    void refresh();
    const onFocus = () => void refresh();
    const timer = shiftStatus === "OPEN" ? window.setInterval(onFocus, 15000) : null;
    window.addEventListener("focus", onFocus);
    return () => {
      stop.abort();
      if (timer !== null) window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [shiftId, shiftStatus]);

  useEffect(() => {
    if (shiftStatus !== "OPEN" || offset > 0 || selectedOrderId) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void loadOrders(0, false, true);
    };
    const timer = window.setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [loadOrders, shiftStatus, offset, selectedOrderId]);

  const HistorySelect = administrative ? Select : StaffSelect;
  const sortedOrders = useMemo(() => {
    if (sort === "payment-method") return orders;
    const result = [...orders];
    result.sort((a, b) => {
      if (sort === "oldest") return a.createdAt.localeCompare(b.createdAt);
      if (sort === "amount-high") return Number(b.total) - Number(a.total);
      if (sort === "amount-low") return Number(a.total) - Number(b.total);
      return b.createdAt.localeCompare(a.createdAt);
    });
    return result;
  }, [orders, sort]);

  const shift = shifts.find((row) => row.id === shiftId);
  const orderDetail = orders.find((row) => row.id === selectedOrderId) ?? null;
  const completedOrders = sortedOrders.filter((row) =>
    ["SERVED", "COMPLETED"].includes(row.status),
  );
  const cancelledOrders = sortedOrders.filter(
    (row) => row.status === "CANCELLED",
  );
  const inProgressOrders = sortedOrders.filter(
    (row) => !["SERVED", "COMPLETED", "CANCELLED"].includes(row.status),
  );
  const showPrint = hasPermission(user, "RECEIPT_PRINT");
  const canCancelItems =
    hasPermission(user, "ORDER_UPDATE") &&
    shift?.status === "OPEN" &&
    orderDetail !== null &&
    orderDetail.status !== "CANCELLED" &&
    (!hasIssuedReceiptOrPayment(orderDetail) || isReceiptCorrectionAdmin(user));
  const canRefundPayments = hasPermission(user, "PAYMENT_REFUND");

  async function cancelItem() {
    if (
      !canCancelItems ||
      !orderDetail ||
      shift?.status !== "OPEN" ||
      !cancelTarget
    )
      return;
    const itemId = cancelTarget.itemId;
    setCancellingItemId(itemId);
    setMessage("");
    setError("");
    try {
      await apiFetch(
        `/orders/${encodeURIComponent(orderDetail.id)}/items/${encodeURIComponent(itemId)}/actions/cancel`,
        {
          method: "POST",
          headers: { "Idempotency-Key": cancelTarget.idempotencyKey },
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify({
            shiftId: shift.id,
            expectedVersion: orderDetail.version,
            reasonCode: "CASHIER_ITEM_CANCELLED",
            ...(cancelReason.trim() ? { reason: cancelReason.trim() } : {}),
          }),
        },
      );
      setCancelTarget(null);
      setCancelReason("");
      setMessage("Mahsulot bekor qilindi va buyurtma yangilandi.");
      await loadOrders(0, false);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Mahsulotni bekor qilib bo'lmadi.",
      );
    } finally {
      setCancellingItemId("");
    }
  }

  if (!isReady || !user || (!canViewOwn && !canViewBranch)) {
    return administrative ? null : <main className="min-h-screen bg-white" />;
  }

  const content = (
    <>
      <div className={styles.content}>
        <div className={styles.overview}>
          <div>
            <h2 className={styles.pageHeading}>Smena va buyurtmalar tarixi</h2>
            {shift ? (
              <p className={styles.muted}>
                {shift.branch?.name ? `${shift.branch.name} · ` : ""}
                Smena #{shift.shiftNumber} ·{" "}
                {shift.status === "OPEN" ? "Ochiq" : "Yopilgan"}
              </p>
            ) : null}
          </div>
          <div className={styles.inlineActions}>
            {administrative ? (
              <Link className={styles.button} href={entry?.adminListHref ?? "/admin/shifts"}>
                Smenalar ro'yxati
              </Link>
            ) : null}
            {hasMoreShifts ? (
              <button
                className={styles.button}
                disabled={loadingShifts || loadingMoreShifts}
                onClick={() => void loadMoreShifts()}
                type="button"
              >
                {loadingMoreShifts ? (
                  <RefreshCw className={styles.spinning} size={16} />
                ) : (
                  <ChevronDown size={16} />
                )}
                {loadingMoreShifts
                  ? "Yuklanmoqda..."
                  : "Eski smenalarni yuklash"}
              </button>
            ) : null}
            <button
              aria-label="Tarixni yangilash"
              className={styles.iconButton}
              disabled={loadingShifts || loadingOrders || loadingMoreShifts}
              onClick={() => {
                window.location.reload();
              }}
              title="Yangilash"
              type="button"
            >
              <RefreshCw size={17} />
            </button>
          </div>
        </div>

        {shift && (
          <>
            <ShiftPaymentSummary totals={shift} cached={!isOnline || (reportState?.id === shift.id && reportState.cached)} />
            <ShiftClosePrintReport key={"report-" + shift.id} shift={{
              ...shift,
              pendingSync: shift.pendingSync || !isOnline || (reportState?.id === shift.id && reportState.cached),
            }} compact />
          </>
        )}
        <div className={styles.historyControls}>
          <label className={styles.field}>
            <span>Smena</span>
            <HistorySelect
              className={styles.input}
              value={shiftId}
              onChange={(event) => setShiftId(event.target.value)}
              disabled={loadingShifts || shifts.length === 0}
            >
              {shifts.length === 0 ? (
                <option value="">Smena topilmadi</option>
              ) : null}
              {shifts.map((row) => (
                <option key={row.id} value={row.id}>
                  #{row.shiftNumber} · {formatDate(row.openedAt)} ·{" "}
                  {row.status === "OPEN" ? "Ochiq" : "Yopilgan"}
                  {canViewBranch && row.employee
                    ? ` · ${row.employee.firstName} ${row.employee.lastName ?? ""}`
                    : ""}
                </option>
              ))}
            </HistorySelect>
          </label>
          <SearchInput
            aria-label="Buyurtma qidirish"
            placeholder="#123, mijoz yoki mahsulot"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") setAppliedSearch(search);
            }}
          />
          <HistorySelect
            aria-label="Buyurtma holati"
            className={styles.historySelect}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">Barcha holatlar</option>
            {Object.entries(orderStatusLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </HistorySelect>
          <HistorySelect
            aria-label="To'lov turi"
            className={styles.historySelect}
            value={paymentMethod}
            onChange={(event) => setPaymentMethod(event.target.value)}
          >
            <option value="">Barcha to'lov turlari</option>
            {SHIFT_PAYMENT_METHODS.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </HistorySelect>
          <HistorySelect
            aria-label="Tartiblash"
            className={styles.historySelect}
            value={sort}
            onChange={(event) => setSort(event.target.value)}
          >
            <option value="newest">Yangi avval</option>
            <option value="oldest">Eski avval</option>
            <option value="payment-method">To'lov turi bo'yicha</option>
            <option value="amount-high">Summa: ko'pdan kamga</option>
            <option value="amount-low">Summa: kamdan ko'pga</option>
          </HistorySelect>
          <button
            className={styles.button}
            disabled={loadingOrders}
            onClick={() => setAppliedSearch(search)}
            type="button"
          >
            Izlash
          </button>
        </div>

        {administrative && shift && hasPermission(user, "ADMIN_ACCESS") && canViewBranch && hasPermission(user, "AUDIT_VIEW") ? (
          <ShiftAuditPanel id={shift.id} key={"audit-" + shift.id} />
        ) : null}

        {shift ? (
          <section className={styles.stats} aria-label="Smena xulosasi">
            <div className={styles.stat}>
              <span>Smenadagi buyurtmalar</span>
              <strong>{shift.orderCount ?? sortedOrders.length}</strong>
            </div>
            <div className={styles.stat}>
              <span>
                {shift.status === "OPEN" ? "Kassadagi naqd" : "Kutilgan naqd"}
              </span>
              <strong>
                {formatMoney(
                  shift.status === "OPEN"
                    ? shift.currentCash
                    : shift.expectedCash,
                )}
              </strong>
            </div>
            <div className={styles.stat}>
              <span>
                {shift.status === "OPEN" ? "Boshlang'ich naqd" : "Yakuniy naqd"}
              </span>
              <strong>
                {formatMoney(
                  shift.status === "OPEN"
                    ? shift.openingBalance
                    : shift.closingBalance,
                )}
              </strong>
            </div>
          </section>
        ) : null}

        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
        {message ? (
          <p className={styles.success} role="status">
            {message}
          </p>
        ) : null}
        {loadingShifts ? (
          <StaffEmpty title="Smenalar yuklanmoqda..." />
        ) : !shift ? (
          <StaffEmpty title="Smena topilmadi">
            Tanlangan foydalanuvchi yoki filialda smena yo'q.
          </StaffEmpty>
        ) : loadingOrders && orders.length === 0 ? (
          <StaffEmpty title="Buyurtmalar yuklanmoqda..." />
        ) : sortedOrders.length === 0 ? (
          <StaffEmpty title="Buyurtmalar topilmadi">
            Qidiruv yoki tanlangan filtrlar bo'yicha natija yo'q.
          </StaffEmpty>
        ) : (
          <div className={styles.historyList}>
            {sort === "payment-method" ? (
              [...SHIFT_PAYMENT_METHODS, ["UNPAID", "Smenada to'lov qayd etilmagan"]].map(([key, label]) => (
                <OrderGroup key={key} title={label} rows={sortedOrders.filter((row) => (shiftOrderMethods(row)[0] ?? "UNPAID") === key)} onSelect={setSelectedOrderId} />
              ))
            ) : (
              <>
                <OrderGroup
                  title="Topshirilgan / yakunlangan"
                  rows={completedOrders}
                  onSelect={setSelectedOrderId}
                />
                <OrderGroup
                  title="Jarayonda"
                  rows={inProgressOrders}
                  onSelect={setSelectedOrderId}
                />
                <OrderGroup
                  title="Bekor qilingan"
                  rows={cancelledOrders}
                  onSelect={setSelectedOrderId}
                />
              </>
            )}
            <div className={styles.totalRow}>
              <span>Ko'rsatilgan buyurtmalar jami</span>
              <strong>
                {formatMoney(
                  sortedOrders.reduce((sum, row) => sum + Number(row.total), 0),
                )}
              </strong>
            </div>
            {hasMore ? (
              <button
                className={styles.secondary}
                disabled={loadingOrders}
                onClick={() => void loadOrders(offset + pageSize, true)}
                type="button"
              >
                {loadingOrders ? "Yuklanmoqda..." : "Keyingi buyurtmalar"}
              </button>
            ) : null}
          </div>
        )}
      </div>

      {selectedOrderId ? (
        <StaffDialog
          title={
            orderDetail
              ? `Buyurtma #${orderDetail.displayOrderNumber ?? orderDetail.orderNumber}`
              : "Buyurtma tafsiloti"
          }
          busy={false}
          onClose={() => setSelectedOrderId("")}
        >
          {orderDetail ? (
            <>
              <div className={styles.shiftRows}>
                <div>
                  <span>Holat</span>
                  <strong>
                    {orderStatusLabels[
                      orderDetail.status as keyof typeof orderStatusLabels
                    ] ?? orderDetail.status}
                  </strong>
                </div>
                <div>
                  <span>Vaqt</span>
                  <strong>{formatDate(orderDetail.createdAt)}</strong>
                </div>
                <div>
                  <span>Buyurtma turi</span>
                  <strong>{orderTypeLabel(orderDetail.type)}</strong>
                </div>
                {orderDetail.customerName ? (
                  <div>
                    <span>Mijoz</span>
                    <strong>{orderDetail.customerName}</strong>
                  </div>
                ) : null}
                {orderDetail.table ? (
                  <div>
                    <span>Stol</span>
                    <strong>
                      {orderDetail.table.name ??
                        orderDetail.table.number ??
                        "—"}
                    </strong>
                  </div>
                ) : null}
              </div>
              <h3 className={styles.subheading}>Mahsulotlar</h3>
              <ul className={styles.itemList}>
                {orderDetail.items.map((item) => {
                  const refundPlan = orderItemCancellationRefundPlan({
                    orderTotal: orderDetail.total,
                    itemTotal: item.totalPrice,
                    payments: orderDetail.payments ?? [],
                  });
                  const refundBlocked =
                    refundPlan.refundRequired &&
                    (!canRefundPayments || !refundPlan.canRefundInCash);
                  const refundBlockReason = !canRefundPayments
                    ? "Pul qaytarish uchun alohida ruxsat kerak"
                    : "Naqd qaytarish uchun kassada mos naqd to'lov yetarli emas; karta/Click/Payme qaytarimini provayder orqali alohida bajaring";

                  return (
                    <li className={styles.historyItemRow} key={item.id}>
                      <span>
                        {item.productName}
                        {item.variantName
                          ? ` · ${item.variantName}`
                          : ""} × {item.quantity}
                        {item.status === "CANCELLED" ? " · Bekor qilingan" : ""}
                        {item.status === "CANCELLED" &&
                        item.cancellationReason ? (
                          <small className={styles.muted}>
                            Bekor sababi: {item.cancellationReason}
                          </small>
                        ) : null}
                      </span>
                      <strong>{formatMoney(item.totalPrice)}</strong>
                      {canCancelItems && item.status !== "CANCELLED" ? (
                        <button
                          aria-label={`${item.productName} mahsulotini bekor qilish`}
                          className={styles.itemCancel}
                          disabled={
                            !isOnline ||
                            Boolean(cancellingItemId) ||
                            refundBlocked
                          }
                          onClick={() => {
                            setCancelReason("");
                            setCancelTarget({
                              itemId: item.id,
                              productName: item.productName,
                              amount: item.totalPrice,
                              idempotencyKey: crypto.randomUUID(),
                            });
                          }}
                          title={
                            !isOnline
                              ? "Bekor qilish uchun internet kerak"
                              : refundBlocked
                                ? refundBlockReason
                                : "Mahsulotni bekor qilish"
                          }
                          type="button"
                        >
                          <Ban size={15} />
                          <span>Bekor</span>
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {orderDetail.notes ? (
                <p className={styles.note}>Izoh: {orderDetail.notes}</p>
              ) : null}
              <div className={styles.totalRow}>
                <span>Jami</span>
                <strong>{formatMoney(orderDetail.total)}</strong>
              </div>
              {orderDetail.payments?.length ? (
                <>
                  <h3 className={styles.subheading}>To'lovlar</h3>
                  <ul className={styles.itemList}>
                    {orderDetail.payments.map((payment) => (
                      <li key={payment.id}>
                        <span>
                          {payment.method?.name ??
                            payment.method?.code ??
                            "To'lov"}{" "}
                          · {payment.status}
                        </span>
                        <strong>{formatMoney(payment.amount)}</strong>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              {orderDetail.payments?.some(
                (payment) => (payment.refunds?.length ?? 0) > 0,
              ) ? (
                <>
                  <h3 className={styles.subheading}>Naqd qaytarimlar</h3>
                  <ul className={styles.itemList}>
                    {orderDetail.payments.flatMap((payment) =>
                      (payment.refunds ?? []).map((refund) => {
                        const itemName = refund.orderItemId
                          ? orderDetail.items.find(
                              (item) => item.id === refund.orderItemId,
                            )?.productName
                          : null;
                        return (
                          <li key={refund.id}>
                            <span>
                              <strong>
                                -{formatMoney(refund.amount)}
                                {itemName ? ` · ${itemName}` : ""}
                              </strong>
                              <small className={styles.muted}>
                                {refund.reason} · {formatDate(refund.createdAt)}
                              </small>
                            </span>
                            <span className={styles.muted}>Qaytarildi</span>
                          </li>
                        );
                      }),
                    )}
                  </ul>
                </>
              ) : null}
              {orderDetail.statusHistory?.length ? (
                <details className={styles.deliveryDetails}>
                  <summary>Holatlar tarixi</summary>
                  <ul className={styles.itemList}>
                    {orderDetail.statusHistory.map((entry) => (
                      <li key={entry.id}>
                        <span>
                          {orderStatusLabels[
                            entry.toStatus as keyof typeof orderStatusLabels
                          ] ?? entry.toStatus}
                        </span>
                        <span className={styles.muted}>
                          {formatDate(entry.createdAt)}
                          {entry.reason ? ` · ${entry.reason}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              {showPrint &&
              orderDetail.receipts?.filter(
                (receipt) =>
                  !receipt.documentType || receipt.documentType === "RECEIPT",
              ).length ? (
                <div className={styles.dialogActions} data-keyboard-actions>
                  {orderDetail.receipts
                    .filter(
                      (receipt) =>
                        !receipt.documentType ||
                        receipt.documentType === "RECEIPT",
                    )
                    .map((receipt) => (
                      <ReceiptReprintPicker
                        buttonClass={styles.secondary ?? ""}
                        key={receipt.id}
                        label={`Chekni qayta chiqarish · ${receipt.receiptNumber}`}
                        receiptId={receipt.id}
                      />
                    ))}
                </div>
              ) : null}
            </>
          ) : (
            <StaffEmpty title="Buyurtma ma'lumoti yo'q">
              Tarix ro'yxatini yangilang va qayta oching.
            </StaffEmpty>
          )}
        </StaffDialog>
      ) : null}

      {cancelTarget && orderDetail ? (
        <StaffDialog
          title="Mahsulotni bekor qilish"
          busy={Boolean(cancellingItemId)}
          onClose={() => {
            if (cancellingItemId) return;
            setCancelTarget(null);
            setCancelReason("");
          }}
        >
          <p className={styles.muted}>
            {cancelTarget.productName} · {formatMoney(cancelTarget.amount)}
          </p>
          <p className={styles.note}>
            Buyurtmaning ochiq smenasi tekshiriladi. To'langan ortiqcha summa
            faqat naqd to'lovdan qaytariladi; karta yoki QR uchun provayder
            qaytarishi sozlanmagan bo'lsa amal rad etiladi.
          </p>
          <label className={styles.field}>
            <span>Bekor qilish sababi (ixtiyoriy)</span>
            <textarea
              className={styles.input}
              maxLength={500}
              value={cancelReason}
              onChange={(event) => {
                const reason = event.target.value;
                if (reason !== cancelReason) {
                  setCancelTarget((current) =>
                    current
                      ? { ...current, idempotencyKey: crypto.randomUUID() }
                      : current,
                  );
                }
                setCancelReason(reason);
              }}
              rows={3}
            />
          </label>
          <div className={styles.dialogActions} data-keyboard-actions>
            <button
              className={styles.secondary}
              disabled={Boolean(cancellingItemId)}
              onClick={() => {
                setCancelTarget(null);
                setCancelReason("");
              }}
              type="button"
            >
              Ortga
            </button>
            <button
              className={styles.danger}
              data-keyboard-primary
              disabled={
                !isOnline ||
                Boolean(cancellingItemId) ||
                (cancelReason.trim().length > 0 && cancelReason.trim().length < 3)
              }
              onClick={() => void cancelItem()}
              type="button"
            >
              {cancellingItemId
                ? "Bajarilmoqda..."
                : "Bekor qilishni tasdiqlash"}
            </button>
          </div>
        </StaffDialog>
      ) : null}
    </>
  );

  if (administrative) return content;

  return (
    <StaffShell title="Kassa" headerActions={<CashierWorkspaceNavigation user={user} />}>
      {content}
    </StaffShell>
  );
}

const settledStatuses = new Set(["PAID", "SUCCESS", "REFUNDED", "PARTIALLY_REFUNDED"]);
function shiftOrderMethods(row: OrderRow) {
  const attributable = new Set(row.revenueRecords?.map((record) => record.paymentId));
  const codes = new Set((row.payments ?? [])
    .filter((payment) => attributable.has(payment.id) && settledStatuses.has(payment.status))
    .flatMap((payment) => payment.method?.code ? [payment.method.code] : []));
  if (row.cashTransactions?.length) codes.add("CASH");
  const normalized = new Set([...codes].map((code) =>
    ["CARD", "TERMINAL", "UZCARD", "HUMO"].includes(code)
      ? "CARD" : ["CASH", "CLICK", "PAYME", "FAMILIAR"].includes(code) ? code : "OTHER",
  ));
  return SHIFT_PAYMENT_METHODS.map(([key]) => key).filter((key) => normalized.has(key));
}

function OrderGroup({
  title,
  rows,
  onSelect,
}: {
  title: string;
  rows: OrderRow[];
  onSelect: (orderId: string) => void;
}) {
  if (!rows.length) return null;
  return (
    <section>
      <h3 className={styles.subheading}>
        {title} · {rows.length}
      </h3>
      <div className={styles.historyList}>
        {rows.map((row) => (
          <button
            className={styles.historyOrder}
            key={row.id}
            onClick={() => onSelect(row.id)}
            type="button"
          >
            <span>
              <strong>#{row.displayOrderNumber ?? row.orderNumber}</strong>
              <span className={styles.muted}>
                {formatDate(row.createdAt)} · {row.items.length} ta mahsulot
                {shiftOrderMethods(row).map((key) => " · " + SHIFT_PAYMENT_METHODS.find(([method]) => method === key)?.[1]).join("")}
              </span>
            </span>
            <span className={styles.historyAmount}>
              <span
                className={styles.badge}
                data-tone={
                  row.status === "CANCELLED"
                    ? "late"
                    : row.status === "COMPLETED" || row.status === "SERVED"
                      ? "ready"
                      : "waiting"
                }
              >
                {orderStatusLabels[
                  row.status as keyof typeof orderStatusLabels
                ] ?? row.status}
              </span>
              <strong>{formatMoney(row.total)}</strong>
            </span>
          </button>
        ))}
      </div>
      <div className={styles.totalRow}>
        <span>{title} jami</span>
        <strong>
          {formatMoney(rows.reduce((sum, row) => sum + Number(row.total), 0))}
        </strong>
      </div>
    </section>
  );
}

function formatDate(value: string) {
  return new Date(value).toLocaleString("uz-UZ", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Tashkent",
  });
}

function orderTypeLabel(type?: string | null) {
  if (type === "DINE_IN") return "Zal";
  if (type === "TAKEAWAY") return "Olib ketish";
  if (type === "DELIVERY") return "Yetkazib berish";
  return type ?? "—";
}
