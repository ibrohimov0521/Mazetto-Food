"use client";

import { formatStaffWholeMoney as money, formatStaffTransferMoney as transferMoney } from "../../../lib/staff-money";

import { requestSignal } from "../../../lib/request-signal.mjs";


import { StaffSelect } from "../../../components/staff/staff-select";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowRight,
  Banknote,
  Check,
  DoorOpen,
  LockKeyhole,
  RefreshCw,
} from "lucide-react";
import { PermissionGuard } from "../../../components/auth/permission-guard";
import { useAuth } from "../../../components/auth/auth-provider";
import {
  StaffDialog,
  StaffEmpty,
  StaffNotice,
  StaffShell,
} from "../../../components/staff/staff-shell";
import styles from "../../../components/staff/staff.module.css";
import { apiFetch, ApiRequestError, SessionExpiredError } from "../../../lib/api";
import { getIdempotencyIntent } from "../../../lib/idempotency-intent.mjs";
import { canOpenOwnStaffShift, hasPermission } from "../../../lib/auth";
import {
  CashHandover,
  type CashReceiver,
  type OutgoingTransfer,
} from "../../../components/staff/cash-handover";
import { CashTransferDetailButton } from "../../../components/staff/cash-transfer-detail";
import { CashierWorkspaceNavigation } from "../../../components/staff/staff-panel-navigation";
import { getApiFreshnessScope, isApiResponseCached } from "../../../lib/offline-freshness.mjs";
import { readSession } from "../../../lib/session";
import { ShiftPaymentSummary, type ShiftPaymentTotals } from "../../../components/staff/shift-payment-summary";
import { ShiftClosePrintReport } from "../../../components/staff/shift-close-print-report";
import { readAllShiftOrders } from "../../../lib/shift-close-report.mjs";

type CashTransfer = {
  id: string;
  recountReason?: string;
  amount: string;
  reason?: string | null;
  createdAt: string;
  fromShift?: {
    employee?: { firstName: string; lastName?: string | null } | null;
  } | null;
  toShiftId?: string | null;
  toShift?: {
    employee?: { firstName: string; lastName?: string | null } | null;
  } | null;
};
type Branch = {
  id: string;
  name: string;
  address?: string | null;
};
type Shift = ShiftPaymentTotals & {
  outgoingCashTransfers?: OutgoingTransfer[];
  id: string;
  shiftNumber: number;
  employeeId?: string | null;
  status: "OPEN" | "CLOSED";
  openingBalance: string;
  closingBalance?: string | null;
  expectedCash?: string | null;
  cashDifference?: string | null;
  currentBalance?: string;
  orderCount?: number;
  openedAt: string;
  closedAt?: string | null;
  branch?: { id: string; name: string; address?: string | null } | null;
  employee?: { id?: string; firstName: string; lastName?: string | null } | null;
  pendingSync?: boolean;
  cashTransactions?: {
    id: string;
    type: string;
    amount: string;
    reason?: string | null;
    occurredAt: string;
  }[];
};
type ShiftSummaryOrder = {
  id: string;
  orderNumber: string;
  displayOrderNumber?: string | null;
  status: string;
  createdAt?: string;
  total: string;
  items: { id: string; productName: string; quantity: string }[];
};

export default function ShiftPage() {
  return (
    <PermissionGuard permission="SHIFT_VIEW_OWN">
      <ShiftConsole />
    </PermissionGuard>
  );
}

function ShiftConsole() {
  const router = useRouter();
  const { user, logout } = useAuth();
  const canOpenShift = canOpenOwnStaffShift(user);
  const canTrade = hasPermission(user, "POS_USE");
  const canReceive = Boolean(user?.roles.some(role => ["CASHIER", "BRANCH_MANAGER", "SUPER_ADMIN"].includes(role))) && hasPermission(user, "CASH_TRANSACTION_CREATE");
  const [transferConfirmation, setTransferConfirmation] = useState<{ transfer: CashTransfer; action: "accept" | "reject" } | null>(null);
  const [transferCount, setTransferCount] = useState("");
  const [transferVarianceRecorded, setTransferVarianceRecorded] = useState(false);
  const countedTransferAmount = /^\d{1,10}(?:[.,]\d{1,2})?$/.test(transferCount.trim())
    ? Number(transferCount.trim().replace(",", ".")) : null;
  const transferDifference = countedTransferAmount !== null && transferConfirmation?.action === "accept"
    ? (Math.round(countedTransferAmount * 100) - Math.round(Number(transferConfirmation.transfer.amount) * 100)) / 100
    : null;
  const [shift, setShift] = useState<Shift | null>(null);
  const [shiftCached, setShiftCached] = useState(false);
  const [closedShift, setClosedShift] = useState<Shift | null>(null);
  const [closedShiftOrders, setClosedShiftOrders] = useState<ShiftSummaryOrder[]>([]);
  const [closingOrders, setClosingOrders] = useState<ShiftSummaryOrder[] | null>(null);
  const [closingOrdersError, setClosingOrdersError] = useState("");
  const [loadingClosingOrders, setLoadingClosingOrders] = useState(false);
  const [openingCash, setOpeningCash] = useState("0");
  const [branches, setBranches] = useState<Branch[]>([]);
  const [openingBranchId, setOpeningBranchId] = useState("");
  const [branchLoadError, setBranchLoadError] = useState<string | null>(null);
  const needsBranchChoice = Boolean(
    user && (user.roles.includes("SUPER_ADMIN") || !user.branchId),
  );
  const [closingCash, setClosingCash] = useState("");
  const [varianceNote, setVarianceNote] = useState("");
  const [isConfirmingClose, setIsConfirmingClose] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingTransfers, setPendingTransfers] = useState<CashTransfer[]>([]);
  const [receivers, setReceivers] = useState<CashReceiver[]>([]);
  const saving = useRef(false);
  const transferResolutionIntent = useRef<{
    fingerprint: string;
    key: string;
  } | null>(null);
  const shiftOpenIntent = useRef<{ fingerprint: string; key: string } | null>(
    null,
  );
  const shiftCloseIntent = useRef<{ fingerprint: string; key: string } | null>(
    null,
  );
  const loadRequest = useRef<AbortController | null>(null);
  const expectedCash = Number(
    shift?.expectedCash ?? shift?.currentBalance ?? shift?.openingBalance ?? 0,
  );
  const hasUnresolvedCashTransfer = Boolean(
    shift?.outgoingCashTransfers?.some(
      (transfer) => transfer.status === "PENDING" || transfer.pendingSync,
    ),
  );
  const closeBlockedByTransfer =
    "Smenani yopishdan oldin pul topshiruvi qabul qilinishi yoki rad etilishi kerak. Internet aloqasi tiklangach, topshiruvni hal qiling.";
  const closingValue = Number(closingCash || 0);
  const difference = closingValue - expectedCash;
  const needsVarianceNote = Math.abs(difference) >= 0.005;
  const closingValid =
    closingCash !== "" && Number.isFinite(closingValue) && closingValue >= 0;
  const openingValid =
    openingCash !== "" &&
    Number.isFinite(Number(openingCash)) &&
    Number(openingCash) >= 0 &&
    (!needsBranchChoice || openingBranchId !== "");
  const openingHint = loadFailed
    ? "Smena holatini yangilagandan keyin ochish mumkin."
    : branchLoadError
      ? "Filiallar yuklanmadi. Yangilab ko‘ring."
      : needsBranchChoice && !openingBranchId
        ? "Avval filialni tanlang."
        : !openingValid
          ? "Boshlang‘ich naqd summani kiriting (kamida 0 so‘m)."
          : null;

  const loadShift = useCallback(async () => {
    loadRequest.current?.abort();
    const controller = new AbortController();
    loadRequest.current = controller;
    setIsLoading(true);
    setError(null);
    try {
      const current = await apiFetch<Shift | null>("/cash-register/shift", {
        cache: "no-store",
        signal: requestSignal(12000, controller.signal),
      });
      if (!controller.signal.aborted) {
        setShiftCached(isCachedShift());
        setShift(current?.status === "OPEN" ? current : null);
        if (current?.status === "OPEN") {
          const [pending, availableReceivers] = await Promise.all([
            canReceive
              ? apiFetch<CashTransfer[]>(
                  "/cash-register/transfers/pending",
                  { signal: requestSignal(12000) },
                )
              : Promise.resolve([]),
            apiFetch<CashReceiver[]>(
              "/cash-register/transfers/receivers",
              { signal: requestSignal(12000) },
            ).catch(() => []),
          ]);
          setPendingTransfers(pending);
          setReceivers(availableReceivers);
        } else {
          setPendingTransfers([]);
          setReceivers([]);
        }
        setLoadFailed(false);
      }
    } catch (caught) {
      if (controller.signal.aborted) return;
      if (
        caught instanceof Error &&
        /invalid or expired access token|unauthorized|jwt/i.test(caught.message)
      ) {
        void logout();
        return;
      }
      setLoadFailed(true);
      setError(
        caught instanceof Error ? caught.message : "Smena ma'lumoti yuklanmadi",
      );
    } finally {
      if (!controller.signal.aborted) setIsLoading(false);
    }
  }, [logout, canReceive]);
  useEffect(() => {
    void loadShift();
    return () => loadRequest.current?.abort();
  }, [loadShift]);

  const openShiftId = shift?.id;
  useEffect(() => {
    if (!openShiftId || isConfirmingClose || isSaving) return;
    const stop = new AbortController();
    let running = false;
    const refresh = async () => {
      if (running || document.visibilityState !== "visible") return;
      running = true;
      try {
        const current = await apiFetch<Shift | null>("/cash-register/shift", {
          cache: "no-store",
          signal: requestSignal(10000, stop.signal),
        });
        if (!stop.signal.aborted) {
          setShiftCached(isCachedShift());
          setShift((previous) => previous?.id === openShiftId
            ? current?.status === "OPEN" ? current : null
            : previous);
        }
      } catch (caught) {
        if (stop.signal.aborted) return;
        if (caught instanceof SessionExpiredError) void logout();
        else if (caught instanceof ApiRequestError && [401, 403].includes(caught.status)) setShift(null);
        else setShiftCached(true);
      } finally {
        running = false;
      }
    };
    const timer = window.setInterval(() => void refresh(), 15000);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      stop.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [openShiftId, isConfirmingClose, isSaving, logout]);

  useEffect(() => {
    if (!isConfirmingClose || !shift) return;
    let active = true;
    setClosingOrders(null);
    setClosingOrdersError("");
    setLoadingClosingOrders(true);
    void readShiftOrders(shift.id)
      .then((orders) => {
        if (active) setClosingOrders(orders);
      })
      .catch((caught) => {
        if (active) setClosingOrdersError(caught instanceof Error ? caught.message : "Smena buyurtmalari yuklanmadi.");
      })
      .finally(() => {
        if (active) setLoadingClosingOrders(false);
      });
    return () => {
      active = false;
    };
  }, [isConfirmingClose, shift]);
  useEffect(() => {
    if (!needsBranchChoice) {
      setBranches([]);
      setOpeningBranchId("");
      setBranchLoadError(null);
      return;
    }
    setBranchLoadError(null);
    apiFetch<Branch[]>("/branches")
      .then((nextBranches) => {
        setBranches(nextBranches);
        if (nextBranches.length === 1) {
          setOpeningBranchId(nextBranches[0]?.id ?? "");
        }
        if (nextBranches.length === 0) {
          setBranchLoadError("Faol filiallar topilmadi");
        }
      })
      .catch((caught) => {
        setBranches([]);
        setBranchLoadError(
          caught instanceof Error
            ? caught.message
            : "Filiallar ro'yxati yuklanmadi",
        );
      });
  }, [needsBranchChoice]);

  async function processTransfer(id: string, action: "accept" | "reject" | "count-variance") {
    if (saving.current || (action !== "reject" && countedTransferAmount === null)) return;
    if (action === "accept" && transferDifference !== 0) return;
    if (action === "count-variance" && (transferDifference === 0 || transferDifference === null || transferVarianceRecorded)) return;
    saving.current = true;
    setIsSaving(true);
    setError(null);
    try {
      const transferBody = action === "reject" ? {} : { countedAmount: countedTransferAmount };
      const fingerprint = JSON.stringify({ transferId: id, action, ...transferBody });
      transferResolutionIntent.current = getIdempotencyIntent(
        transferResolutionIntent.current,
        fingerprint,
        "cash-transfer-resolution",
      );
      const result = await apiFetch<{ varianceRecorded?: boolean }>("/cash-register/transfers/" + id + "/" + action, {
        method: "POST",
        headers: {
          "Idempotency-Key": transferResolutionIntent.current.key,
        },
        body: JSON.stringify(transferBody),
        signal: requestSignal(15000),
      });
      transferResolutionIntent.current = null;
      if (action === "count-variance") {
        if (!result.varianceRecorded) throw new Error("Tafovut qayd etilgani tasdiqlanmadi.");
        setTransferVarianceRecorded(true);
        return;
      }
      await loadShift();
      setTransferConfirmation(null);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Topshirish qabul qilinmadi",
      );
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  }

  async function openShift() {
    if (!canOpenShift || saving.current || !openingValid) return;
    saving.current = true;
    setIsSaving(true);
    setError(null);
    try {
      const openingBalance = Number(openingCash);
      const openRequest = {
        openingBalance,
        ...(needsBranchChoice ? { branchId: openingBranchId } : {}),
      };
      const fingerprint = JSON.stringify({
        branchId: needsBranchChoice ? openingBranchId : (user?.branchId ?? null),
        employeeId: user?.employeeId ?? null,
        openingBalance,
      });
      shiftOpenIntent.current = getIdempotencyIntent(
        shiftOpenIntent.current,
        fingerprint,
        "cash-shift-open",
      );
      const opened = await apiFetch<Shift>("/cash-register/shift/open", {
        method: "POST",
        headers: { "Idempotency-Key": shiftOpenIntent.current.key },
        body: JSON.stringify(openRequest),
        signal: requestSignal(15000),
      });
      shiftOpenIntent.current = null;
      setShift(opened);
      setClosedShift(null);
      setClosedShiftOrders([]);
      if (canTrade) router.replace("/pos");
      else await loadShift();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Smena ochilmadi");
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  }

  async function closeShift() {
    if (!shift || saving.current || !closingValid || (needsVarianceNote && !varianceNote.trim())) return;
    if (hasUnresolvedCashTransfer) {
      setIsConfirmingClose(false);
      setError(closeBlockedByTransfer);
      return;
    }
    saving.current = true;
    setIsSaving(true);
    setError(null);
    try {
      const closeBody = {
        closingBalance: closingValue,
        ...(needsVarianceNote ? { varianceNote: varianceNote.trim() } : {}),
      };
      const fingerprint = JSON.stringify({ shiftId: shift.id, ...closeBody });
      shiftCloseIntent.current = getIdempotencyIntent(
        shiftCloseIntent.current,
        fingerprint,
        "cash-shift-close",
      );
      const closed = await apiFetch<Shift>(
        `/cash-register/shift/${shift.id}/close`,
        {
          method: "POST",
          headers: { "Idempotency-Key": shiftCloseIntent.current.key },
          body: JSON.stringify(closeBody),
          signal: requestSignal(15000),
        },
      );
      shiftCloseIntent.current = null;
      setClosedShift({ ...shift, ...closed });
      setClosedShiftOrders(closingOrders ?? []);
      setShift(null);
      setClosingCash("");
      setVarianceNote("");
      setIsConfirmingClose(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Smena yopilmadi");
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  }

  return (
    <StaffShell title="Kassa" headerActions={<CashierWorkspaceNavigation user={user} />}>
      <div className={`${styles.content} ${styles.shiftContent}`}>
        <div className={`${styles.overview} ${styles.opsOverview} ${styles.shiftOverview}`}>
          <div>
            <h2 className={styles.pageHeading}>
              {shift ? (shift.shiftNumber > 0 ? `Smena #${shift.shiftNumber}` : "Mahalliy smena") : "Kassa"}
            </h2>
            <p className={styles.muted}>
              {shift
                ? [shift.employee?.firstName, shift.employee?.lastName]
                    .filter(Boolean)
                    .join(" ")
                : (user?.email ?? user?.phone)}
            </p>
          </div>
          <div className={styles.toolbarGroup}>
            <button
              className={styles.iconButton}
              disabled={isLoading || isSaving}
              aria-label="Smenani yangilash"
              title="Smenani yangilash"
              onClick={() => void loadShift()}
              type="button"
            >
              <RefreshCw size={18} />
            </button>
            {shift && canTrade && (
              <button
                className={styles.primary}
                disabled={isSaving}
                onClick={() => router.push("/pos")}
                type="button"
              >
                Savdoga o'tish
                <ArrowRight size={18} />
              </button>
            )}
          </div>
        </div>
        {error ? <StaffNotice label="Kassa ma’lumotida xato" detail={error} busy={isLoading || isSaving} onRetry={() => void loadShift()} /> : null}
        {isLoading ? (
          <StaffEmpty title="Smena yuklanmoqda..." />
        ) : shift ? (
          <>
            <section className={styles.stats} aria-label="Umumiy kassa xulosasi">
              <div className={styles.stat}>
                <span>Boshlang'ich naqd</span>
                <strong>{money(shift.openingBalance)}</strong>
              </div>
              <div className={styles.stat} data-tone="ready">
                <span>Kassadagi naqd</span>
                <strong>{money(expectedCash)}</strong>
              </div>
              <div className={styles.stat} data-tone="waiting">
                <span>Buyurtmalar</span>
                <strong>{shift.orderCount ?? 0} ta</strong>
              </div>
            </section>
            {shift.pendingSync ? (
              <p className={styles.note} role="status">
                Mahalliy smena hali server bilan sinxronlanmagan.
              </p>
            ) : null}
            <ShiftPaymentSummary totals={shift} cached={shiftCached || shift.pendingSync === true} />
            <Link className={styles.button} href={"/pos/history?shiftId=" + encodeURIComponent(shift.id)}>
              Smena buyurtmalarini izlash va filtrlash
            </Link>
            <CashHandover
              shiftId={shift.id}
              balance={expectedCash}
              receivers={receivers}
              transfers={shift.outgoingCashTransfers ?? []}
              onChanged={loadShift}
            />
            {pendingTransfers.length > 0 && (
              <section
                className={styles.shiftSummary}
                aria-label="Xodimlardan pul topshiriqlari"
              >
                <div className={styles.toolbar}>
                  <div>
                    <h2>Xodimlardan pul topshiriqlari</h2>
                    <p className={styles.muted}>
                      Naqd kassaga qabul qilinmaguncha bu yerda kutadi.
                    </p>
                  </div>
                  <span className={styles.badge} data-tone="waiting">
                    {pendingTransfers.length} ta
                  </span>
                </div>
                <div className={styles.historyList}>
                  {pendingTransfers.map((transfer) => (
                    <article className={styles.historyOrder} key={transfer.id}>
                      <div>
                        <strong>
                          {transfer.fromShift?.employee?.firstName ?? "Xodim"}{" "}
                          {transfer.fromShift?.employee?.lastName ?? ""}
                        </strong>
                        <span className={styles.muted}>
                          {transfer.reason ?? "Naqd topshirish"} -{" "}
                          {dateTime(transfer.createdAt)}
                        </span>
                        {transfer.recountReason && (
                          <p className={styles.muted}>Rahbar qayta sanashni so'radi: {transfer.recountReason}</p>
                        )}
                      </div>
                      <div className={styles.historyAmount}>
                        <strong>{money(transfer.amount)}</strong>
                        <CashTransferDetailButton transferId={transfer.id} />
                        <button
                          className={styles.primary}
                          disabled={isSaving}
                          onClick={() => {
                            setError(null);
                            setTransferCount("");
                            setTransferVarianceRecorded(false);
                            setTransferConfirmation({ transfer, action: "accept" });
                          }}
                          type="button"
                        >
                          <Check size={16} />
                          Qabul qilish
                        </button>
                        <button className={styles.secondary} disabled={isSaving} onClick={() => setTransferConfirmation({ transfer, action: "reject" })} type="button">Rad etish</button>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
            <div className={styles.shiftLayout}>
              <section className={styles.shiftSummary}>
                <div className={styles.toolbar}>
                  <div>
                    <h2>{shift.branch?.name ?? "Filial"}</h2>
                    {shift.branch?.address ? <p className={styles.muted}>{shift.branch.address}</p> : null}
                  </div>
                  <span className={styles.badge} data-tone="ready">
                    <DoorOpen size={14} />
                    Smena ochiq
                  </span>
                </div>
                <p className={styles.muted}>
                  Ochilgan: {dateTime(shift.openedAt)}
                </p>
                <h3 className={styles.subheading}>Oxirgi kassa harakatlari</h3>
                <p className={styles.muted}>
                  Smena ekranida oxirgi 50 ta yozuv ko&apos;rsatiladi.
                </p>
                <div className={styles.shiftRows}>
                  {shift.cashTransactions?.length ? (
                    shift.cashTransactions.map((item) => (
                      <div key={item.id}>
                        <span>
                          {transactionLabel(item.type)}
                          {item.reason && (
                            <small className={styles.muted}>
                              {" "}
                              · {item.reason}
                            </small>
                          )}
                          <small
                            className={styles.muted}
                            style={{ display: "block" }}
                          >
                            {dateTime(item.occurredAt)}
                          </small>
                        </span>
                        <strong>{money(item.amount)}</strong>
                      </div>
                    ))
                  ) : (
                    <StaffEmpty title="Hali kassa harakati yo'q" />
                  )}
                </div>
              </section>
              <section className={styles.shiftFinance}>
                <h2 className={styles.pageHeading}>Smenani yakunlash</h2>
                <div className={styles.totalRow} style={{ marginTop: 20 }}>
                  <span>Kutilgan naqd</span>
                  <strong>{money(expectedCash)}</strong>
                </div>
                <label className={styles.field}>
                  Haqiqiy naqd summa
                  <input
                    className={styles.input}
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={closingCash}
                    placeholder="0"
                    onChange={(event) => {
                      setClosingCash(event.target.value);
                      setVarianceNote("");
                    }}
                    disabled={isSaving}
                  />
                </label>
                <div className={styles.change}>
                  <span>Farq</span>
                  <strong>
                    {closingValid
                      ? differenceText(difference)
                      : "Summa kiritilmagan"}
                  </strong>
                </div>
                <button
                  className={`${styles.secondary} ${styles.full}`}
                  disabled={isSaving || !closingValid || hasUnresolvedCashTransfer}
                  onClick={() => setIsConfirmingClose(true)}
                  type="button"
                >
                  <LockKeyhole size={18} />
                  Smenani yopish
                </button>
                {hasUnresolvedCashTransfer && (
                  <p className={styles.error} role="status">
                    {closeBlockedByTransfer}
                  </p>
                )}
              </section>
            </div>
          </>
        ) : (
          <div className={styles.shiftLayout}>
            <section className={styles.shiftSummary}>
              <span className={styles.badge}>Smena yopiq</span>
              <h2 style={{ marginTop: 12 }}>Yangi smena</h2>
              {closedShift && (
                <>
                  <p className={styles.success} role="status">
                    #{closedShift.shiftNumber} smena yakunlandi.
                  </p>
                  <div className={styles.shiftRows}>
                    <div>
                      <span>Kutilgan naqd</span>
                      <strong>{money(closedShift.expectedCash ?? 0)}</strong>
                    </div>
                    <div>
                      <span>Farq</span>
                      <strong>
                        {differenceText(
                          Number(closedShift.cashDifference ?? 0),
                        )}
                      </strong>
                    </div>
                  </div>
                  <ShiftPaymentSummary totals={closedShift} />
                  <ShiftClosePrintReport
                    shift={closedShift}
                    autoPrint
                  />
                  {closedShiftOrders.length ? (
                    <details>
                      <summary>Smena buyurtmalari · {closedShiftOrders.length}</summary>
                      <ShiftOrdersSummary orders={closedShiftOrders} />
                    </details>
                  ) : null}
                </>
              )}
            </section>
            {canOpenShift ? (
              <section className={styles.shiftFinance}>
                <h2 className={styles.pageHeading}>Smenani ochish</h2>
                {needsBranchChoice && (
                  <label className={styles.field} style={{ marginTop: 20 }}>
                    Smena uchun filial
                    <StaffSelect
                      className={styles.input}
                      value={openingBranchId}
                      onChange={(event) => setOpeningBranchId(event.target.value)}
                      disabled={isSaving}
                    >
                      <option value="">Filialni tanlang</option>
                      {branches.map((branch) => (
                        <option key={branch.id} value={branch.id}>
                          {branch.name}
                        </option>
                      ))}
                    </StaffSelect>
                    {branchLoadError && (
                      <span className={styles.error} role="alert">
                        {branchLoadError}
                      </span>
                    )}
                  </label>
                )}
                <label
                  className={styles.field}
                  style={{ marginTop: needsBranchChoice ? 12 : 20 }}
                >
                  Boshlang'ich naqd summa
                  <input
                    className={styles.input}
                    type="number"
                    min="0"
                    step="1000"
                    inputMode="numeric"
                    value={openingCash}
                    onChange={(event) => setOpeningCash(event.target.value)}
                    disabled={isSaving}
                  />
                </label>
                {openingHint ? <p id="shift-opening-hint" className={styles.muted}>{openingHint}</p> : null}
                <button
                  aria-describedby={openingHint ? "shift-opening-hint" : undefined}
                  className={`${styles.primary} ${styles.full}`}
                  style={{ marginTop: 18 }}
                  disabled={
                    isSaving ||
                    !openingValid ||
                    loadFailed ||
                    Boolean(branchLoadError)
                  }
                  onClick={() => void openShift()}
                  type="button"
                >
                  <Banknote size={18} />
                  {isSaving ? "Ochilmoqda..." : "Smenani ochish"}
                </button>
              </section>
            ) : (
              <p className={styles.muted}>Bu rol bilan ishchi smenasini ochib bo‘lmaydi.</p>
            )}
          </div>
        )}
      </div>
      {shift && isConfirmingClose && (
        <StaffDialog
          title="Smenani yakunlaysizmi?"
          busy={isSaving}
          onClose={() => setIsConfirmingClose(false)}
        >
          <p className={styles.muted}>
            Smena yopilgach, savdoni davom ettirish uchun yangi smena ochiladi.
          </p>
          <div className={styles.shiftRows}>
            <div>
              <span>Kutilgan naqd</span>
              <strong>{money(expectedCash)}</strong>
            </div>
            <div>
              <span>Haqiqiy naqd</span>
              <strong>{money(closingValue)}</strong>
            </div>
            <div>
              <span>Farq</span>
              <strong>{differenceText(difference)}</strong>
            </div>
          </div>
          {needsVarianceNote && (
            <label className={styles.field}>
              <span>{difference < 0 ? "Kamomad sababi" : "Ortiqcha naqd sababi"}</span>
              <textarea
                className={styles.input}
                disabled={isSaving}
                maxLength={500}
                onChange={(event) => setVarianceNote(event.target.value)}
                required
                rows={2}
                value={varianceNote}
              />
              <small className={styles.muted}>Sabab noma’lum bo‘lsa, qayta sanash natijasini yozing.</small>
            </label>
          )}
          {loadingClosingOrders ? (
            <p className={styles.muted}>Smenadagi buyurtmalar yuklanmoqda...</p>
          ) : closingOrdersError ? (
            <p className={styles.error} role="alert">{closingOrdersError}</p>
          ) : closingOrders ? (
            <ShiftOrdersSummary orders={closingOrders} />
          ) : null}
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          <div className={styles.dialogActions} data-keyboard-actions>
            <button
              className={styles.button}
              disabled={isSaving}
              onClick={() => setIsConfirmingClose(false)}
              type="button"
            >
              Ortga
            </button>
            <button
              className={styles.primary}
              data-keyboard-primary
              disabled={isSaving || loadingClosingOrders || !closingOrders || Boolean(closingOrdersError) || (needsVarianceNote && !varianceNote.trim())}
              onClick={() => void closeShift()}
              type="button"
            >
              <Check size={18} />
              {isSaving ? "Yopilmoqda..." : "Yakunlash"}
            </button>
          </div>
        </StaffDialog>
      )}
      {transferConfirmation && (
        <StaffDialog
          busy={isSaving}
          title={transferConfirmation.action === "reject" ? "Pul topshirishni rad etish" : "Naqd pulni qabul qilish"}
          onClose={() => { if (!isSaving) setTransferConfirmation(null); }}
        >
          <p>{transferConfirmation.transfer.fromShift?.employee?.firstName} · <strong>{transferMoney(transferConfirmation.transfer.amount)}</strong></p>
          {transferConfirmation.action === "reject" ? (
            <p className={styles.muted}>Summa xodim kassasiga qaytariladi.</p>
          ) : (
            <>
              <label className={styles.field}>
                <span>Sanalgan naqd summa</span>
                <input className={styles.input} inputMode="decimal" maxLength={13} disabled={isSaving}
                  value={transferCount} onChange={(event) => { setTransferCount(event.target.value); setTransferVarianceRecorded(false); setError(null); }} />
              </label>
              {transferDifference !== null && (
                <p className={transferDifference === 0 ? styles.muted : styles.error} role="status">
                  {transferDifference === 0 ? "Mos" : (transferDifference < 0 ? "Kamomad: " : "Ortiqcha: ") + transferMoney(Math.abs(transferDifference))}{transferDifference !== 0 ? ". Kirim qilinmaydi. Qayta sanang." : ""}
                </p>
              )}
            </>
          )}
          {transferConfirmation.action === "accept" && transferDifference !== null && transferDifference !== 0 && (
            !transferConfirmation.transfer.toShiftId ? (
              <p>Qayd etish uchun topshiriqqa qabul qiluvchi biriktirilishi kerak.</p>
            ) : transferVarianceRecorded ? (
              <p role="status">Tafovut qayd etildi. Kassaga kirim qilinmadi.</p>
            ) : (
              <button className={styles.secondary} disabled={isSaving} type="button"
                onClick={() => void processTransfer(transferConfirmation.transfer.id, "count-variance")}>
                Tafovutni qayd etish
              </button>
            )
          )}
          {error && <p className={styles.error} role="alert">{error}</p>}
          <button className={styles.primary} data-keyboard-primary
            disabled={isSaving || (transferConfirmation.action === "accept" && transferDifference !== 0)}
            type="button" onClick={() => void processTransfer(transferConfirmation.transfer.id, transferConfirmation.action)}>
            <Check size={16} />{isSaving ? "Saqlanmoqda..." : "Tasdiqlash"}
          </button>
        </StaffDialog>
      )}
    </StaffShell>
  );
}

function isCachedShift() {
  return isApiResponseCached(
    "/cash-register/shift", window.location.pathname,
    getApiFreshnessScope(readSession()?.user ?? null),
  );
}

async function readShiftOrders(shiftId: string): Promise<ShiftSummaryOrder[]> {
  return readAllShiftOrders(shiftId, (id: string, offset: number) =>
    apiFetch<ShiftSummaryOrder[]>(
      `/cash-register/shift/${encodeURIComponent(id)}/orders?limit=100&offset=${offset}`,
      { cache: "no-store", signal: requestSignal(15000) },
    ));
}

function ShiftOrdersSummary({ orders }: { orders: ShiftSummaryOrder[] }) {
  const groups = [
    { label: "Topshirilgan / yakunlangan", orders: orders.filter((order) => ["COMPLETED", "SERVED"].includes(order.status)) },
    { label: "Bekor qilingan", orders: orders.filter((order) => order.status === "CANCELLED") },
    { label: "Jarayonda", orders: orders.filter((order) => !["COMPLETED", "SERVED", "CANCELLED"].includes(order.status)) },
  ];

  return (
    <section className={styles.shiftSummary} aria-label="Smena buyurtmalari">
      <h3 className={styles.subheading}>Smenadagi buyurtmalar · {orders.length}</h3>
      {groups.map((group) => group.orders.length ? (
        <div className={styles.shiftRows} key={group.label}>
          <strong>{group.label} · {group.orders.length}</strong>
          {group.orders.map((order) => (
            <div key={order.id}>
              <span>#{order.displayOrderNumber ?? order.orderNumber} · {order.items.length} ta mahsulot</span>
              <strong>{money(order.total)}</strong>
            </div>
          ))}
          <div>
            <span>{group.label} jami</span>
            <strong>{money(group.orders.reduce((sum, order) => sum + Number(order.total), 0))}</strong>
          </div>
        </div>
      ) : null)}
      <div className={styles.totalRow}>
        <span>Barcha buyurtmalar jami · bekor qilinganlar bilan</span>
        <strong>{money(orders.reduce((sum, order) => sum + Number(order.total), 0))}</strong>
      </div>
    </section>
  );
}

function dateTime(value: string) {
  return new Date(value).toLocaleString("uz-UZ", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Tashkent",
  });
}
function differenceText(value: number) {
  return value === 0
    ? "Mos"
    : `${value > 0 ? "Ortiqcha" : "Kamomad"}: ${money(Math.abs(value))}`;
}
function transactionLabel(value: string) {
  return (
    (
      {
        OPENING: "Smena ochildi",
        OPENING_BALANCE: "Boshlang'ich naqd",
        CASH_SALE: "Naqd savdo",
        SALE: "Savdo",
        CASH_IN: "Kirim",
        CASH_OUT: "Chiqim",
        REFUND: "Qaytarish",
        CLOSING: "Smena yopildi",
      } as Record<string, string>
    )[value] ?? value
  );
}
