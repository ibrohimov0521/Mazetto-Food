"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, SessionExpiredError } from "../../lib/api";
import { useApiResource } from "../../lib/use-api-resource";
import { canSwitchBranch } from "../../lib/admin-nav";
import { adminShiftListHref, adminShiftPageSize as pageSize, adminShiftParams, readAdminShiftFilters } from "../../lib/admin-shift-filters";
import { hasPermission } from "../../lib/auth";
import { formatDateTime, formatMoney } from "../../lib/order-display";
import {
  tashkentDateEndUtc,
  tashkentDateStartUtc,
} from "../../lib/tashkent-date-range.mjs";
import { useAuth } from "../auth/auth-provider";
import { Badge, type BadgeTone } from "../admin-ui/badge";
import { Button, GuardedButton } from "../admin-ui/button";
import { Card, CardBody, CardHeader } from "../admin-ui/card";
import {
  DataTable,
  RowAction,
  type DataTableColumn,
} from "../admin-ui/data-table";
import { EmptyState, ErrorState, SkeletonRows } from "../admin-ui/feedback";
import {
  FilterBar,
  focusFirstInvalidField,
  FormField,
  Select,
  TextInput,
} from "../admin-ui/form";
import { Modal } from "../admin-ui/modal";
import { Pagination } from "../admin-ui/pagination";
import { ChipGroup } from "../admin-ui/tabs";
import { ShiftArchiveDialog } from "./shift-archive-dialog";
import { useToast } from "../admin-ui/toast";
import { moneyCell, numberCell } from "./admin-report-views";
import { CashTransferDetailButton } from "../staff/cash-transfer-detail";
import { HandoverVariancePanel } from "./handover-variance-panel";
import { ShiftClosePrintReport } from "../staff/shift-close-print-report";
import { ShiftShortagePanel } from "./shift-shortage-panel";
import { ShiftAuditTimeline } from "./shift-audit-timeline";

/*
 * Xodimlarning umumiy kassasi va smena solishtiruvi.
 *
 * BU EKRAN ENDI FAQAT O'QISH UCHUN EMAS.
 *
 * Oldingi holat: ekran birorta mutatsiya yubormasdi. Ro'yxat ekrani uchun
 * bu to'g'ri, lekin bitta HAQIQIY bo'shliq bor edi — ochiq smenani YOPISH.
 * Backend'da `POST /shifts/:id/close` bor va `SUPER_ADMIN`/`BRANCH_MANAGER`
 * boshqa xodim smenasini yopishi mumkin (`canManageBranchShift`), ya'ni
 * kassir smenasini yopmasdan ketib qolganda admin qo'lidan hech narsa
 * kelmasdi va `expectedCash`/`cashDifference` hech qachon hisoblanmasdi.
 *
 * MONEY_PATH qoidalari shu ekranda:
 *   · Smena BIR MARTA yopiladi — yopilgan smenada tugma ko'rsatilmaydi
 *     (`GuardedButton` sababini aytadi), backend ham ikkinchi urinishni rad
 *     etadi.
 *   · Kutilgan, topshirilgan va farq UCHTA ALOHIDA qiymat sifatida
 *     ko'rsatiladi — bittasini ikkinchisidan chiqarib tashlamaydi.
 *   · Kamomad hech qachon yashil emas.
 *
 * CASH_HANDOVER_FORCE ruxsati bor rahbar ochiq smenadagi naqdni shu
 * filialdagi faol qabul qiluvchi kassaga majburan topshirishi mumkin.
 * Backend ikkala smenani qulflaydi va CASH_OUT/CASH_IN yozuvlarini bitta
 * serializable tranzaksiyada yaratadi.
 */

type Branch = { id: string; code: string; name: string };

type Employee = {
  id: string;
  firstName: string;
  lastName?: string | null;
} | null;

type Shift = {
  id: string;
  shiftNumber: number;
  employeeId?: string | null;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  closedAt?: string | null;
  adminArchivedAt?: string | null;
  openingBalance: string;
  currentCash?: string | null;
  closingBalance?: string | null;
  expectedCash?: string | null;
  cashDifference?: string | null;
  shortage?: { original: string; cash: string; accounting: string; remaining: string };
  salesTotal: string;
  cashTotal: string;
  terminalTotal?: string | null;
  clickTotal?: string | null;
  paymeTotal?: string | null;
  familiarTotal?: string | null;
  otherPaymentTotal?: string | null;
  refundsTotal?: string | null;
  cancellationsTotal?: string | null;
  expensesTotal?: string | null;
  incomeTotal?: string | null;
  orderCount: number;
  branch?: Branch | null;
  employee?: Employee;
  device?: { id: string; name: string } | null;
};

/** `CashTransactionType` — schema.prisma dagi to'liq ro'yxat. */
type CashTransactionType =
  | "OPENING"
  | "OPENING_BALANCE"
  | "SALE"
  | "REFUND"
  | "EXPENSE"
  | "WITHDRAW"
  | "INCOME"
  | "CASH_IN"
  | "CASH_OUT"
  | "CLOSING"
  | "CLOSING_BALANCE";

type CashTransaction = {
  id: string;
  type: CashTransactionType;
  amount: string;
  reason?: string | null;
  occurredAt: string;
  cashTransferId?: string | null;
  employee?: { firstName: string; lastName?: string | null } | null;
  order?: { id: string; orderNumber: string } | null;
};

type CashTransactionPage = {
  items: CashTransaction[];
  total: number;
};

const cashTypeLabels: Record<CashTransactionType, string> = {
  OPENING: "Boshlang'ich",
  OPENING_BALANCE: "Boshlang'ich qoldiq",
  SALE: "Sotuv",
  REFUND: "Qaytarish",
  EXPENSE: "Xarajat",
  WITHDRAW: "Chiqarildi",
  INCOME: "Kirim",
  CASH_IN: "Naqd qabul qilindi",
  CASH_OUT: "Naqd topshirildi",
  CLOSING: "Yopilish",
  CLOSING_BALANCE: "Yopilish qoldig'i",
};

/*
 * Kassa qoldig'iga TA'SIRI — backend `calculateCashBalance` bilan bir xil.
 * Yopilish yozuvlari qoldiqqa qo'shilmaydi (ular faqat qayd).
 */
const cashTypeSign: Record<CashTransactionType, -1 | 0 | 1> = {
  OPENING: 1,
  OPENING_BALANCE: 1,
  SALE: 1,
  INCOME: 1,
  CASH_IN: 1,
  REFUND: -1,
  EXPENSE: -1,
  WITHDRAW: -1,
  CASH_OUT: -1,
  CLOSING: 0,
  CLOSING_BALANCE: 0,
};

function cashTypeTone(type: CashTransactionType): BadgeTone {
  const sign = cashTypeSign[type];

  if (type === "REFUND") return "danger";
  if (sign === -1) return "warning";
  if (sign === 0) return "neutral";
  return "success";
}

const transactionPageSize = 50;

function employeeName(employee: Employee | undefined): string {
  if (!employee) {
    return "—";
  }

  return [employee.firstName, employee.lastName].filter(Boolean).join(" ");
}

/**
 * Kassa farqi.
 *
 * DESIGN_RULES: KAMOMAD hech qachon muvaffaqiyat rangida ko'rsatilmaydi.
 * Ortiqcha pul ham "yaxshi" emas — u ham qayd etilmagan tushum yoki
 * sanoq xatosi belgisi, shuning uchun OGOHLANTIRISH rangida.
 */
function differenceTone(difference: number): {
  className: string;
  label: string;
} {
  if (Math.abs(difference) < 0.01) {
    return { className: "text-mz-success", label: "To'g'ri" };
  }

  if (difference < 0) {
    return {
      className: "font-semibold text-mz-danger",
      label: `Kamomad ${formatMoney(Math.abs(difference))}`,
    };
  }

  return {
    className: "font-semibold text-mz-warning",
    label: `Ortiqcha ${formatMoney(difference)}`,
  };
}

export function AdminShiftsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const showBranchFilter = canSwitchBranch(user);
  const canClose = hasPermission(user, "SHIFT_CLOSE");
  const canOpenOrders = hasPermission(user, "ORDER_VIEW");
  const canViewTimeline = hasPermission(user, "ADMIN_ACCESS") && hasPermission(user, "SHIFT_VIEW_BRANCH");
  const canArchive = canViewTimeline && canOpenOrders && hasPermission(user, "ORDER_UPDATE");
  const canForceHandover = hasPermission(user, "CASH_HANDOVER_FORCE");

  const [branches, setBranches] = useState<Branch[]>([]);
  const searchParams = useSearchParams();
  const requestedFilters = readAdminShiftFilters(searchParams);
  const archivedView = canViewTimeline && requestedFilters.archived;
  const filters = {
    ...requestedFilters,
    archived: archivedView,
    branchId: showBranchFilter ? requestedFilters.branchId : "",
  };
  const { status, branchId, from, to, offset } = filters;
  const [archiveShift, setArchiveShift] = useState<Shift | null>(null);

  function updateFilters(patch: Partial<typeof filters>) {
    const params = adminShiftParams({ ...filters, ...patch });
    const href = adminShiftListHref(params);
    if (href !== window.location.pathname + window.location.search) {
      window.history.replaceState(null, "", href);
    }
  }

  function historyHref(id: string) {
    const params = adminShiftParams(filters);
    params.set("shiftId", id);
    return `/admin/shifts/history?${params}`;
  }

  const [detail, setDetail] = useState<Shift | null>(null);
  const [autoPrintShiftId, setAutoPrintShiftId] = useState<string | null>(null);
  const [closing, setClosing] = useState<Shift | null>(null);
  const [closingBalance, setClosingBalance] = useState("");
  const [closeError, setCloseError] = useState("");
  const [isClosing, setIsClosing] = useState(false);
  const closeFormRef = useRef<HTMLFormElement>(null);
  const [handover, setHandover] = useState<Shift | null>(null);
  const [handoverReceiverId, setHandoverReceiverId] = useState("");
  const [handoverAmount, setHandoverAmount] = useState("");
  const [handoverReason, setHandoverReason] = useState("");
  const [handoverError, setHandoverError] = useState("");
  const [isHandingOver, setIsHandingOver] = useState(false);

  useEffect(() => {
    if (!showBranchFilter) {
      return;
    }

    void apiFetch<Branch[]>("/branches")
      .then(setBranches)
      .catch(() => {
        // Filial ro'yxati ixtiyoriy.
      });
  }, [showBranchFilter]);

  const rangeError =
    from && to && from > to
      ? "Boshlanish sanasi tugash sanasidan keyin bo'lmasligi kerak."
      : "";

  const {
    data,
    isLoading,
    error,
    reload: load,
  } = useApiResource(
    () => {
      if (rangeError) {
        return Promise.resolve<Shift[]>([]);
      }

      const params = new URLSearchParams({
        limit: String(pageSize),
        offset: String(offset),
      });
      if (canViewTimeline) params.set("adminArchive", archivedView ? "archived" : "visible");
      if (status) params.set("status", status);
      if (branchId) params.set("branchId", branchId);
      /* Date inputs represent Tashkent calendar days, not UTC days. */
      if (from) params.set("from", tashkentDateStartUtc(from));
      if (to) params.set("to", tashkentDateEndUtc(to));
      return apiFetch<Shift[]>(`/shifts?${params.toString()}`);
    },
    [branchId, offset, status, from, to, rangeError, canViewTimeline, archivedView],
    "Smenalarni yuklab bo'lmadi.",
  );
  const shifts = useMemo(
    () => data?.filter((shift) => !canViewTimeline || Boolean(shift.adminArchivedAt) === archivedView) ?? [],
    [data, canViewTimeline, archivedView],
  );

  const stats = useMemo(() => {
    const open = shifts.filter((shift) => shift.status === "OPEN").length;
    const sales = shifts.reduce(
      (sum, shift) => sum + Number(shift.salesTotal ?? 0),
      0,
    );
    const shortage = shifts.reduce((sum, shift) => {
      const difference = Number(shift.cashDifference ?? 0);
      return difference < -0.01 ? sum + Math.abs(difference) : sum;
    }, 0);
    const mismatched = shifts.filter(
      (shift) =>
        shift.cashDifference != null &&
        Math.abs(Number(shift.cashDifference)) > 0.01,
    ).length;

    const remainingShortage = shifts.reduce((sum, shift) => sum + (shift.shortage ? Number(shift.shortage.remaining) : Math.max(0, -Number(shift.cashDifference ?? 0))), 0);
    return { open, sales, mismatched, shortage, remainingShortage, total: shifts.length };
  }, [shifts]);

  const openCloseDialog = useCallback((shift: Shift) => {
    setClosing(shift);
    setCloseError("");
    setClosingBalance(shift.currentCash ? String(Number(shift.currentCash)) : "");
  }, []);

  const openHandoverDialog = useCallback(
    (shift: Shift) => {
      const receiver = shifts.find(
        (candidate) => candidate.status === "OPEN" && candidate.id !== shift.id,
      );
      setHandover(shift);
      setHandoverReceiverId(receiver?.id ?? "");
      setHandoverAmount(
        shift.currentCash ? String(Number(shift.currentCash)) : "",
      );
      setHandoverReason("");
      setHandoverError("");
    },
    [shifts],
  );

  async function submitHandover(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!handover || !handoverReceiverId) {
      setHandoverError("Qabul qiluvchi ochiq kassir smenasini tanlang.");
      return;
    }
    const amount = Number(handoverAmount);
    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > Number(handover.currentCash ?? 0)
    ) {
      setHandoverError(
        "Summa joriy naqd qoldiqdan oshmasligi va 0 dan katta bo'lishi kerak.",
      );
      return;
    }
    setIsHandingOver(true);
    setHandoverError("");
    try {
      await apiFetch(`/shifts/${handover.id}/force-handover`, {
        method: "POST",
        body: JSON.stringify({
          toShiftId: handoverReceiverId,
          amount,
          reason: handoverReason.trim() || undefined,
        }),
      });
      showToast("Naqd topshiruv qayd qilindi.", "success");
      setHandover(null);
      load();
    } catch (caught) {
      setHandoverError(
        caught instanceof Error ? caught.message : "Naqd topshirilmadi.",
      );
    } finally {
      setIsHandingOver(false);
    }
  }

  async function submitClose(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!closing) {
      return;
    }

    const amount = Number(closingBalance);

    if (
      closingBalance.trim() === "" ||
      !Number.isFinite(amount) ||
      amount < 0
    ) {
      setCloseError("Sanab olingan naqd summani kiriting (0 yoki katta son).");
      /*
       * Inline xato + birinchi noto'g'ri maydonga fokus. Ilgari butun panel
       * bo'ylab validatsiya 5 soniyalik toast'ga ketardi va qaysi maydon
       * aybdor ekani aytilmasdi.
       */
      requestAnimationFrame(() => focusFirstInvalidField(closeFormRef.current));
      return;
    }

    setIsClosing(true);
    setCloseError("");

    try {
      const forceClose = canForceHandover;
      const closed = await apiFetch<Shift>(
        `/shifts/${closing.id}/${forceClose ? "force-close" : "close"}`,
        {
        method: "POST",
          body: JSON.stringify({
            closingBalance: amount,
            ...(forceClose ? { reason: "Admin paneldan majburiy yopildi" } : {}),
          }),
        },
      );

      showToast(
        `#${closed.shiftNumber} smena ${forceClose ? "majburiy " : ""}yopildi. Farq: ${formatMoney(closed.cashDifference)}`,
        "success",
      );
      setClosing(null);
      setDetail(closed);
      setAutoPrintShiftId(closed.id);
      load();
    } catch (caught) {
      if (caught instanceof SessionExpiredError) {
        return;
      }

      /*
       * Server rad etishi ham INLINE ko'rsatiladi: sabablar aniq va
       * amal qilinadigan ("topshirish tasdiqlanmagan", "xodim bu filialda
       * faol emas"), toast esa ularni 10 soniyada olib ketardi.
       */
      setCloseError(
        caught instanceof Error ? caught.message : "Smenani yopib bo'lmadi.",
      );
    } finally {
      setIsClosing(false);
    }
  }

  const columns: DataTableColumn<Shift>[] = [
    {
      key: "shift",
      header: "Smena",
      primary: true,
      render: (shift) => (
        <div className="min-w-0">
          <p className="truncate font-semibold text-mz-text">
            #{shift.shiftNumber} · {employeeName(shift.employee)}
          </p>
          <p className="truncate text-[13px] text-mz-text-muted">
            {formatDateTime(shift.openedAt)}
            {shift.closedAt ? ` — ${formatDateTime(shift.closedAt)}` : ""}
          </p>
        </div>
      ),
    },
    {
      key: "branch",
      header: "Filial",
      hideOnMobile: true,
      render: (shift) => shift.branch?.name ?? "—",
    },
    {
      key: "orders",
      header: "Smenadagi buyurtmalar",
      align: "right",
      hideOnMobile: true,
      render: (shift) => (
        <span className={numberCell}>{shift.orderCount} ta</span>
      ),
    },
    {
      key: "sales",
      header: "Savdo",
      align: "right",
      render: (shift) => (
        <span className={moneyCell}>{formatMoney(shift.salesTotal)}</span>
      ),
    },
    {
      key: "expected",
      header: "Kutilgan naqd",
      align: "right",
      hideOnMobile: true,
      render: (shift) => (
        <span className={numberCell}>{formatMoney(shift.expectedCash)}</span>
      ),
    },
    {
      key: "currentCash",
      header: "Joriy naqd",
      align: "right",
      hideOnMobile: true,
      render: (shift) => (
        <span className={numberCell}>
          {shift.status === "OPEN" ? formatMoney(shift.currentCash) : "—"}
        </span>
      ),
    },
    {
      key: "actual",
      header: "Topshirilgan",
      align: "right",
      hideOnMobile: true,
      render: (shift) => (
        <span className={numberCell}>{formatMoney(shift.closingBalance)}</span>
      ),
    },
    {
      key: "difference",
      header: "Farq",
      align: "right",
      render: (shift) => {
        if (shift.cashDifference == null) {
          return <span className="text-mz-text-faint">—</span>;
        }

        const difference = Number(shift.cashDifference);
        const tone = differenceTone(difference);

        return (
          <div className="grid gap-1">
            <span className={`tabular-nums ${tone.className}`}>{tone.label}</span>
            {shift.shortage && <span className={`text-xs ${Number(shift.shortage.remaining) > 0 ? "text-mz-danger" : "text-mz-success"}`}>Qoldiq: {formatMoney(shift.shortage.remaining)}</span>}
          </div>
        );
      },
    },
    {
      key: "status",
      header: "Holat",
      align: "right",
      render: (shift) => (
        <Badge tone={shift.status === "OPEN" ? "info" : "neutral"} withDot>
          {shift.status === "OPEN" ? "Ochiq" : "Yopilgan"}
        </Badge>
      ),
    },
  ];

  const activeFilterCount = Number(Boolean(status)) + Number(Boolean(branchId)) + Number(Boolean(from || to));

  return (
    <div className="grid gap-4">
      {error ? <ErrorState message={error} onRetry={() => load()} /> : null}

      <Card>
        {canViewTimeline && (
          <div className="px-4 pb-3">
            <ChipGroup
              active={archivedView ? "archive" : "current"}
              items={[
                { key: "current", label: "Joriy" },
                { key: "archive", label: "Arxiv" },
              ]}
              label="Smenalar ro‘yxati"
              onChange={(tab) => {
                updateFilters({ archived: tab === "archive", status: "", offset: 0 });
              }}
            />
          </div>
        )}

        <p aria-live="polite" className="mx-4 mb-2 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-mz-text-muted">
          <span>{stats.total} ta smena</span>
          {!archivedView && <span>{stats.open} ta ochiq</span>}
          <span>Sahifa savdosi: <strong className="text-mz-text">{formatMoney(stats.sales)}</strong></span>
          {stats.mismatched > 0 && <span className="font-semibold text-mz-danger">{stats.mismatched} ta kassa farqi{stats.shortage > 0 ? ' · Asl kamomad: ' + formatMoney(stats.shortage) : ''}</span>}
          {canForceHandover && stats.shortage > 0 && <span>Qolgan kamomad: <strong className={stats.remainingShortage > 0 ? "text-mz-danger" : "text-mz-success"}>{formatMoney(stats.remainingShortage)}</strong></span>}
        </p>

        <details className="mx-4 mb-2 rounded-mz-control border border-mz-border">
          <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Filtr{activeFilterCount > 0 ? " · " + activeFilterCount : ""}</summary>
          <FilterBar>
          <div className="w-44">
            <FormField label="Holat">
              {(props) => (
                <Select
                  {...props}
                  onChange={(event) => {
                    updateFilters({ status: event.target.value, offset: 0 });
                  }}
                  value={status}
                >
                  <option value="">Barcha holatlar</option>
                  {!archivedView && <option value="OPEN">Ochiq</option>}
                  <option value="CLOSED">Yopilgan</option>
                </Select>
              )}
            </FormField>
          </div>

          {showBranchFilter ? (
            <div className="w-56">
              <FormField label="Filial">
                {(props) => (
                  <Select
                    {...props}
                    onChange={(event) => {
                      updateFilters({ branchId: event.target.value, offset: 0 });
                    }}
                    value={branchId}
                  >
                    <option value="">Barcha filiallar</option>
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>
            </div>
          ) : null}

          <div className="w-44">
            <FormField error={rangeError} label="Ochilgan (dan)">
              {(props) => (
                <TextInput
                  {...props}
                  onChange={(event) => {
                    updateFilters({ from: event.target.value, offset: 0 });
                  }}
                  type="date"
                  value={from}
                />
              )}
            </FormField>
          </div>

          <div className="w-44">
            <FormField label="Ochilgan (gacha)">
              {(props) => (
                <TextInput
                  {...props}
                  onChange={(event) => {
                    updateFilters({ to: event.target.value, offset: 0 });
                  }}
                  type="date"
                  value={to}
                />
              )}
            </FormField>
          </div>
          </FilterBar>
        </details>
        {rangeError && <p className="mx-4 mb-2 text-sm text-mz-danger" role="alert">{rangeError}</p>}

        <DataTable
          caption="Xodim smenalari"
          columns={columns}
          emptyDescription={
            rangeError
              ? "Sana oralig'ini to'g'rilang."
              : "Filtrni o'zgartirib ko'ring yoki boshqa sahifaga o'ting."
          }
          emptyTitle={rangeError ? "Oraliq noto'g'ri" : "Smena topilmadi"}
          getRowKey={(shift) => shift.id}
          isLoading={isLoading}
          rowActions={(shift) => (
            <>
              <RowAction
                icon="eye"
                label={`#${shift.shiftNumber} smenani ochish`}
                onClick={() => setDetail(shift)}
              />
              {canArchive && shift.status === "CLOSED" && (
                <Button onClick={() => setArchiveShift(shift)} size="sm" variant="secondary">
                  {shift.adminArchivedAt ? "Arxivdan qaytarish" : "Arxivlash"}
                </Button>
              )}
              {/*
               * Yopilgan smenada tugma UMUMAN chizilmaydi. `RowAction` da
               * `disabled` yo'q, shuning uchun uni `onClick` siz chizish
               * bosiladigan, lekin hech narsa qilmaydigan tugma berardi —
               * aynan shu ekran tuzatmoqchi bo'lgan nuqson.
               */}
              {(canClose || canForceHandover) && shift.status === "OPEN" ? (
                <RowAction
                  icon="check"
                  label={`#${shift.shiftNumber} smenani ${canForceHandover ? "majburiy " : ""}yopish`}
                  onClick={() => openCloseDialog(shift)}
                />
              ) : null}
              {canForceHandover &&
              shift.status === "OPEN" &&
              Number(shift.currentCash ?? 0) > 0 ? (
                <RowAction
                  icon="send"
                  label={`#${shift.shiftNumber} naqdini majburiy topshirish`}
                  onClick={() => openHandoverDialog(shift)}
                />
              ) : null}
            </>
          )}
          rows={shifts}
          readOnlySelection
        />

        <Pagination
          count={shifts.length}
          isLoading={isLoading}
          noun="smena"
          offset={offset}
          onOffsetChange={(next) => updateFilters({ offset: next })}
          pageSize={pageSize}
        />
      </Card>

      {!archivedView && canForceHandover && hasPermission(user, "SHIFT_VIEW_BRANCH") && (
        <HandoverVariancePanel key={showBranchFilter ? branchId : user?.branchId}
          branchId={(showBranchFilter ? branchId : user?.branchId) ?? ""} />
      )}

      {archiveShift && (
        <ShiftArchiveDialog
          archived={Boolean(archiveShift.adminArchivedAt)}
          onClose={() => setArchiveShift(null)}
          onComplete={(archived, orderCount) => {
            showToast(
              archived
                ? `Smena va ${orderCount} ta buyurtma arxivlandi.`
                : `Smena va ${orderCount} ta buyurtma arxivdan qaytarildi.`,
              "success",
            );
            setArchiveShift(null);
            if (offset > 0 && shifts.length <= 1) updateFilters({ offset: offset - pageSize });
            else load();
          }}
          shiftId={archiveShift.id}
          shiftNumber={archiveShift.shiftNumber}
        />
      )}

      <ShiftDetailModal
        autoPrintShiftId={autoPrintShiftId}
        canClose={canClose || canForceHandover}
        canForceHandover={canForceHandover}
        canOpenOrders={canOpenOrders}
        canViewTimeline={canViewTimeline}
        historyHref={historyHref}
        onClose={() => {
          setDetail(null);
          setAutoPrintShiftId(null);
        }}
        onShortageUpdated={load}
        onRequestHandover={openHandoverDialog}
        onRequestShiftClose={openCloseDialog}
        shift={detail}
      />

      <Modal
        description="Bu amal tanlangan xodim smenasidan naqdni chiqarib, tanlangan kassir smenasiga darhol qabul qilingan deb yozadi."
        dismissOnBackdrop={false}
        footer={
          <>
            <Button onClick={() => setHandover(null)} variant="ghost">
              Bekor qilish
            </Button>
            <Button
              form="cash-force-handover-form"
              isLoading={isHandingOver}
              size="lg"
              type="submit"
              variant="danger"
            >
              Topshiruvni tasdiqlash
            </Button>
          </>
        }
        isOpen={handover !== null}
        onClose={() => setHandover(null)}
        title={
          handover
            ? `#${handover.shiftNumber} naqdini topshirish`
            : "Naqd topshirish"
        }
      >
        {handover ? (
          <form
            className="grid gap-4"
            id="cash-force-handover-form"
            onSubmit={submitHandover}
          >
            <dl className="grid gap-2 rounded-mz-control border border-mz-border bg-mz-surface-sunken p-3 text-sm">
              <Row label="Xodim" value={employeeName(handover.employee)} />
              <Row
                label="Joriy qoldiq"
                numeric
                value={formatMoney(handover.currentCash)}
              />
            </dl>
            <FormField
              error={handoverError}
              label="Qabul qiluvchi kassir smenasi"
              required
            >
              {(props) => (
                <Select
                  {...props}
                  value={handoverReceiverId}
                  onChange={(event) =>
                    setHandoverReceiverId(event.target.value)
                  }
                >
                  <option value="">Smenani tanlang</option>
                  {shifts
                    .filter(
                      (candidate) =>
                        candidate.status === "OPEN" &&
                        candidate.id !== handover.id,
                    )
                    .map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        #{candidate.shiftNumber} ·{" "}
                        {employeeName(candidate.employee)}
                      </option>
                    ))}
                </Select>
              )}
            </FormField>
            <FormField label="Topshiriladigan summa" required>
              {(props) => (
                <TextInput
                  {...props}
                  inputMode="decimal"
                  min={0.01}
                  step="0.01"
                  type="number"
                  value={handoverAmount}
                  onChange={(event) => setHandoverAmount(event.target.value)}
                />
              )}
            </FormField>
            <FormField label="Izoh">
              {(props) => (
                <TextInput
                  {...props}
                  value={handoverReason}
                  onChange={(event) => setHandoverReason(event.target.value)}
                />
              )}
            </FormField>
          </form>
        ) : null}
      </Modal>

      <Modal
        description="Smena BIR MARTA yopiladi va keyin o'zgartirilmaydi. Kutilgan naqd, topshirilgan naqd va farq alohida yoziladi."
        dismissOnBackdrop={false}
        footer={
          <>
            <Button onClick={() => setClosing(null)} variant="ghost">
              Bekor qilish
            </Button>
            <Button
              form="shift-close-form"
              isLoading={isClosing}
              size="lg"
              type="submit"
            >
              Smenani yopish
            </Button>
          </>
        }
        isOpen={closing !== null}
        onClose={() => setClosing(null)}
        title={
          closing ? `#${closing.shiftNumber} smenani yopish` : "Smenani yopish"
        }
      >
        {closing ? (
          <form
            className="grid gap-4"
            id="shift-close-form"
            onSubmit={submitClose}
            ref={closeFormRef}
          >
            <dl className="grid gap-2 rounded-mz-control border border-mz-border bg-mz-surface-sunken p-3 text-sm">
              <Row label="Kassir" value={employeeName(closing.employee)} />
              <Row label="Filial" value={closing.branch?.name ?? "—"} />
              <Row
                label="Boshlang'ich qoldiq"
                numeric
                value={formatMoney(closing.openingBalance)}
              />
              <Row
                label="Naqd sotuv"
                numeric
                value={formatMoney(closing.cashTotal)}
              />
            </dl>

            <FormField
              error={closeError}
              hint="Kutilgan naqd va farq shu summadan serverda hisoblanadi — bu yerda qo'lda kiritilmaydi."
              label="Sanab olingan naqd (topshirilgan)"
              required
            >
              {(props) => (
                <TextInput
                  {...props}
                  inputMode="decimal"
                  min={0}
                  onChange={(event) => setClosingBalance(event.target.value)}
                  step="0.01"
                  type="number"
                  value={closingBalance}
                />
              )}
            </FormField>
          </form>
        ) : null}
      </Modal>
    </div>
  );
}

function Row({
  label,
  numeric = false,
  value,
}: {
  label: string;
  numeric?: boolean;
  value: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-[13px] text-mz-text-muted">{label}</dt>
      <dd
        className={`text-right text-sm ${numeric ? moneyCell : "font-semibold text-mz-text"}`}
      >
        {value}
      </dd>
    </div>
  );
}

/**
 * Smena detali.
 *
 * Kutilgan / topshirilgan / farq — uchta alohida blok. Pastda esa kassa
 * qutisining harakatlar tarixi (`GET /cash-register/shift/:id/transactions`),
 * ya'ni kutilgan summa QAYERDAN kelganini ko'rsatadi. Ilgari ekranda faqat
 * farq raqami bor edi va uni tekshirishning yo'li yo'q edi.
 */
function ShiftDetailModal({
  autoPrintShiftId,
  canClose,
  canForceHandover,
  canOpenOrders,
  canViewTimeline,
  historyHref,
  onClose,
  onRequestHandover,
  onRequestShiftClose,
  onShortageUpdated,
  shift,
}: {
  autoPrintShiftId: string | null;
  canClose: boolean;
  canForceHandover: boolean;
  canOpenOrders: boolean;
  canViewTimeline: boolean;
  historyHref: (id: string) => string;
  onClose: () => void;
  onRequestHandover: (shift: Shift) => void;
  onRequestShiftClose: (shift: Shift) => void;
  onShortageUpdated: () => void;
  shift: Shift | null;
}) {
  const shiftId = shift?.id ?? "";
  const [transactionPage, setTransactionPage] = useState({
    shiftId: "",
    offset: 0,
  });
  const transactionOffset =
    transactionPage.shiftId === shiftId ? transactionPage.offset : 0;

  const {
    data: transactionPageData,
    isLoading,
    error,
    reload,
  } = useApiResource<CashTransactionPage>(
    () =>
      shiftId
        ? apiFetch<CashTransactionPage>(
            `/cash-register/shift/${shiftId}/transactions?limit=${transactionPageSize}&offset=${transactionOffset}`,
          )
        : Promise.resolve({ items: [], total: 0 }),
    /*
     * `closedAt` ham bog'liqlik: smena yopilgandan keyin oyna AYNI shu
     * `id` bilan qayta ochiladi, lekin kassa daftariga `CLOSING_BALANCE`
     * yozuvi qo'shilgan bo'ladi. Faqat `shiftId` ga tayansak, jadval
     * yopilishdan oldingi holatni ko'rsatib turardi.
     */
    [shiftId, shift?.closedAt ?? "", transactionOffset],
    "Kassa harakatlarini yuklab bo'lmadi.",
  );

  const rows = transactionPageData?.items ?? [];
  const transactionTotal = transactionPageData?.total ?? 0;

  const columns: DataTableColumn<CashTransaction>[] = [
    {
      key: "type",
      header: "Turi",
      primary: true,
      render: (row) => (
        <div className="min-w-0">
          <Badge tone={cashTypeTone(row.type)}>
            {cashTypeLabels[row.type] ?? row.type}
          </Badge>
          <p className="mt-1 truncate text-[13px] text-mz-text-muted">
            {formatDateTime(row.occurredAt)}
            {row.cashTransferId ? " · topshirish" : ""}
          </p>
        </div>
      ),
    },
    {
      key: "reason",
      header: "Sabab",
      hideOnMobile: true,
      render: (row) => (
        <div className="flex items-center gap-2">
          <span className="text-[13px] text-mz-text-muted">
            {row.reason ?? row.order?.orderNumber ?? "—"}
          </span>
          {row.cashTransferId ? (
            <CashTransferDetailButton transferId={row.cashTransferId} />
          ) : null}
        </div>
      ),
    },
    {
      key: "amount",
      header: "Summa",
      align: "right",
      render: (row) => {
        const sign = cashTypeSign[row.type] ?? 0;
        const amount = Number(row.amount);

        return (
          <span
            className={`tabular-nums font-semibold ${
              sign === -1 ? "text-mz-danger" : "text-mz-text"
            }`}
          >
            {sign === -1 ? "−" : sign === 1 ? "+" : ""}
            {formatMoney(amount)}
          </span>
        );
      },
    },
  ];

  const difference =
    shift?.cashDifference == null ? null : Number(shift.cashDifference);
  const tone = difference === null ? null : differenceTone(difference);

  return (
    <Modal
      footer={
        <>
          <Button onClick={onClose} variant="ghost">
            Yopish
          </Button>
          {canClose && shift ? (
            <GuardedButton
              blockedReason={
                shift.status === "CLOSED"
                  ? "Smena allaqachon yopilgan — smena bir marta yopiladi."
                  : null
              }
              onClick={() => onRequestShiftClose(shift)}
              size="lg"
            >
              Smenani yopish
            </GuardedButton>
          ) : null}
          {canForceHandover &&
          shift?.status === "OPEN" &&
          Number(shift.currentCash ?? 0) > 0 ? (
            <GuardedButton
              onClick={() => onRequestHandover(shift)}
              variant="danger"
            >
              Majburiy topshiruv
            </GuardedButton>
          ) : null}
        </>
      }
      isOpen={shift !== null}
      onClose={onClose}
      title={shift ? `#${shift.shiftNumber} smena` : "Smena"}
    >
      {shift ? (
        <div className="grid gap-4">
          <div className="flex flex-wrap gap-2">
            <Badge tone={shift.status === "OPEN" ? "info" : "neutral"} withDot>
              {shift.status === "OPEN" ? "Ochiq" : "Yopilgan"}
            </Badge>
            {shift.adminArchivedAt && <Badge tone="neutral">Arxivda</Badge>}
            {shift.branch ? (
              <Badge tone="neutral">{shift.branch.name}</Badge>
            ) : null}
            {shift.device ? (
              <Badge tone="neutral">{shift.device.name}</Badge>
            ) : null}
          </div>

          <Link
            className="inline-flex min-h-10 items-center justify-center rounded-mz-control border border-mz-border bg-mz-surface px-3 text-sm font-semibold text-mz-text hover:bg-mz-surface-sunken"
            href={historyHref(shift.id)}
          >
            Smena tarkibi va buyurtmalari
          </Link>
          {canViewTimeline && canForceHandover && shift.status === "CLOSED" && Number(shift.cashDifference ?? 0) < 0 &&
            <ShiftShortagePanel key={shift.id} shiftId={shift.id} onUpdated={onShortageUpdated} />}
          <ShiftClosePrintReport key={shift.id} shift={shift} compact autoPrint={autoPrintShiftId === shift.id} />

          {/*
           * Uchta ALOHIDA blok — MONEY_PATH: "expected, actual and
           * difference are each shown separately".
           */}
          <div className="grid gap-3 sm:grid-cols-3">
            <Figure
              label="Kutilgan naqd"
              value={formatMoney(shift.expectedCash)}
            />
            <Figure
              label="Topshirilgan naqd"
              value={formatMoney(shift.closingBalance)}
            />
            <Figure
              className={tone?.className ?? "text-mz-text-faint"}
              label="Farq"
              value={
                difference === null
                  ? "Smena yopilmagan"
                  : (tone?.label ?? formatMoney(difference))
              }
            />
          </div>

          {canViewTimeline && (
            <ShiftAuditTimeline
              key={`${shift.id}:${shift.closedAt ?? "open"}`}
              shiftId={shift.id}
              canOpenOrders={canOpenOrders}
            />
          )}

          <dl className="grid gap-2">
            <Row label="Kassir" value={employeeName(shift.employee)} />
            <Row label="Ochilgan" value={formatDateTime(shift.openedAt)} />
            <Row
              label="Yopilgan"
              value={
                shift.closedAt ? formatDateTime(shift.closedAt) : "Hali ochiq"
              }
            />
            <Row
              label="Boshlang'ich qoldiq"
              numeric
              value={formatMoney(shift.openingBalance)}
            />
            <Row label="Smenadagi buyurtmalar" value={`${shift.orderCount} ta`} />
            <Row label="Savdo" numeric value={formatMoney(shift.salesTotal)} />
            <Row label="Naqd" numeric value={formatMoney(shift.cashTotal)} />
            <Row
              label="Karta"
              numeric
              value={formatMoney(shift.terminalTotal)}
            />
            <Row label="Click" numeric value={formatMoney(shift.clickTotal)} />
            <Row label="Payme" numeric value={formatMoney(shift.paymeTotal)} />
            <Row label="Tanishlarga" numeric value={formatMoney(shift.familiarTotal)} />
            <Row
              label="Boshqa to'lov"
              numeric
              value={formatMoney(shift.otherPaymentTotal)}
            />
            <Row
              label="Xarajat"
              numeric
              value={formatMoney(shift.expensesTotal)}
            />
            <Row label="Kirim" numeric value={formatMoney(shift.incomeTotal)} />
            <Row
              label="Qaytarish"
              numeric
              value={formatMoney(shift.refundsTotal)}
            />
          </dl>

          <Card>
            <CardHeader
              description="Kutilgan naqd shu yozuvlardan hisoblanadi"
              title="Kassa harakatlari"
            />
            {error ? (
              <CardBody>
                <ErrorState message={error} onRetry={() => reload()} />
              </CardBody>
            ) : isLoading ? (
              <CardBody>
                <SkeletonRows rows={4} />
              </CardBody>
            ) : (
              <DataTable
                caption="Kassa harakatlari"
                columns={columns}
                emptyDescription="Bu smenada kassa qutisi harakati qayd etilmagan."
                emptyIcon="wallet"
                emptyTitle="Harakat yo'q"
                getRowKey={(row) => row.id}
                rows={rows}
          readOnlySelection
                scrollHeightClass="max-h-72"
              />
            )}
            {!error && !isLoading &&
            (transactionTotal > transactionPageSize || transactionOffset > 0) ? (
              <Pagination
                count={rows.length}
                isLoading={isLoading}
                noun="harakat"
                offset={transactionOffset}
                onOffsetChange={(offset) =>
                  setTransactionPage({ shiftId, offset })
                }
                pageSize={transactionPageSize}
                total={transactionTotal}
              />
            ) : null}
          </Card>

          {rows.some((row) => row.cashTransferId) ? (
            <p className="rounded-mz-control border border-mz-border border-l-4 border-l-mz-info bg-mz-surface px-3 py-2 text-[13px] text-mz-text-muted">
              Topshirish yozuvidagi <strong>Tarkib</strong> tugmasi pul kimdan
              kimga o&apos;tgani va summani tashkil qilgan buyurtmalarni
              ko&apos;rsatadi.
            </p>
          ) : null}
        </div>
      ) : (
        <EmptyState icon="clock" title="Smena tanlanmagan" />
      )}
    </Modal>
  );
}

function Figure({
  className = "text-mz-text",
  label,
  value,
}: {
  className?: string;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-mz-control border border-mz-border bg-mz-surface-sunken p-3">
      <p className="text-[13px] font-semibold uppercase tracking-wide text-mz-text-muted">
        {label}
      </p>
      <p className={`mt-1 text-lg font-bold tabular-nums ${className}`}>
        {value}
      </p>
    </div>
  );
}
