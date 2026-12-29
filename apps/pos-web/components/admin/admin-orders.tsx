"use client";

import { AdminListError } from "./admin-list-error";
import { AdminFilterSheet } from "./admin-filter-sheet";
import { OrderAuditPanel } from "./operations-audit-panel";
import { SearchInput } from "../ui/search-input";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { apiFetch, SessionExpiredError } from "../../lib/api";
import { useApiResource } from "../../lib/use-api-resource";
import { useStaffRealtime } from "../../lib/use-staff-realtime";
import { canSwitchBranch } from "../../lib/admin-nav";
import { hasPermission, type AuthUser } from "../../lib/auth";
import {
  formatDateTime,
  formatMoney,
  maskPhone,
  orderSourceLabels,
  orderStatusLabel,
  orderStatusLabels,
  orderStatusTone,
  orderTypeLabels,
  paymentStatusLabels,
  paymentStatusTone,
  type OrderSource,
  type OrderStatus,
  type OrderType,
  type PaymentStatus,
} from "../../lib/order-display";
import { useAuth } from "../auth/auth-provider";
import { StaffSync } from "../staff/staff-shell";
import { Badge } from "../admin-ui/badge";
import { Button, ButtonLink } from "../admin-ui/button";
import { Card, CardBody, CardHeader } from "../admin-ui/card";
import { DataTable, type DataTableColumn } from "../admin-ui/data-table";
import { ErrorState, SkeletonRows } from "../admin-ui/feedback";
import {
  FormField,
  Select,
  Textarea,
  TextInput,
} from "../admin-ui/form";
import { Modal } from "../admin-ui/modal";
import { Pagination } from "../admin-ui/pagination";
import { useToast } from "../admin-ui/toast";
import {
  courierStage,
  kitchenTicketStatus,
  orderDocumentLabel,
  orderListHref,
  type KitchenTicketStatus,
} from "./order-operations";
import { receiptPrintState, type ReceiptPrintJobStatus } from "./receipt-print-state";
import { IssuedOrderItemCorrection } from "./issued-order-item-correction";

/*
 * Admin buyurtmalar moduli.
 *
 * Backend allaqachon tayyor edi (`/orders`, `/orders/:id`), lekin admin panelda
 * ekrani yo'q edi — POS, sayt va Telegram buyurtmalari birga ko'rinmasdi.
 *
 * Ekran O'QIYDI va IKKI xil yozadi:
 *   - ro'yxatda ommaviy holat o'zgartirish (`PATCH /orders/bulk/status`),
 *   - detalda accept/cancel amallari va qolgan legacy holatlar.
 * Ikkalasi ham `ORDER_SEND_KITCHEN` talab qiladi va serverda qo'shimcha
 * shart bor: chaqiruvchi shu FILIALNING faol xodimi bo'lishi kerak.
 *
 * PUL QAYTARISH (refund/void) buyurtma ro'yxatida bajarilmaydi: bu amal
 * `Kassa va hisobot > To'lovlar` sahifasida permission, ochiq smena va
 * sabab bilan boshqariladi. Buyurtma ekrani faqat to'lov holatini ko'rsatadi.
 */

type Branch = { id: string; code: string; name: string };

type OrderItem = {
  id: string;
  productName: string;
  variantName?: string | null;
  quantity: string;
  unitPrice: string;
  totalPrice: string;
  notes?: string | null;
  status?: string;
};

type OrderPayment = {
  id: string;
  amount: string;
  status: PaymentStatus;
  methodCode?: string | null;
  refunds?: { amount: string }[];
  paidAt?: string | null;
  method?: { code: string; name: string } | null;
};

type OrderStatusHistory = {
  id: string;
  toStatus: OrderStatus;
  reason?: string | null;
  createdAt: string;
  changedByEmployee?: {
    id: string;
    firstName: string;
    lastName?: string | null;
    employeeCode?: string | null;
  } | null;
  changedByUser?: {
    id: string;
    displayName?: string | null;
    email?: string | null;
  } | null;
};

type OrderEventEntry = {
  id: string;
  eventType: string;
  aggregateVersion: number;
  actorType: string;
  source: string;
  reasonCode?: string | null;
  correlationId: string;
  payload?: { reason?: string; previous?: { total?: string; cash?: string }; corrected?: { total?: string; cash?: string } };
  createdAt: string;
};

type AllowedOrderActions = {
  orderId: string;
  version: number;
  orderState:
    | "DRAFT"
    | "PLACED"
    | "ACCEPTED"
    | "REJECTED"
    | "COMPLETED"
    | "CANCELLED";
  actions: Array<"accept" | "cancel">;
};

/*
 * Chek ishoratlari. `orderInclude()` (backend) `receipts` ni MAZMUNSIZ
 * qaytaradi — faqat id, raqam va chop etilgani. Shuning uchun bu yerda
 * chekni ko‘rsatib bo‘lmaydi, unga admin ichidagi ko‘rish havolasi qo‘yiladi.
 */
type OrderReceipt = {
  id: string;
  receiptNumber: string;
  documentType?: string;
  printed: boolean;
  printedAt?: string | null;
  createdAt?: string;
  printJobs?: { status: ReceiptPrintJobStatus; submittedAt?: string | null }[];
};

type BulkOrderStatusResult = {
  requested: number;
  updatedCount: number;
  failedCount: number;
  failed: { id: string; message: string }[];
};

export type AdminOrder = {
  id: string;
  orderNumber: string;
  displayOrderNumber?: string | null;
  source: OrderSource;
  type: OrderType;
  status: OrderStatus;
  orderState: AllowedOrderActions["orderState"];
  version: number;
  shiftId?: string | null;
  shift?: { id: string; status: "OPEN" | "CLOSED"; shiftNumber: number } | null;
  adminArchivedByShiftId?: string | null;
  paymentStatus: PaymentStatus;
  customerName?: string | null;
  customerPhone?: string | null;
  deliveryAddress?: string | null;
  notes?: string | null;
  kitchenComment?: string | null;
  subtotal: string;
  discountTotal: string;
  deliveryFeeTotal: string;
  total: string;
  createdAt: string;
  branch?: { id: string; code: string; name: string } | null;
  table?: { id: string; name: string } | null;
  createdBy?: {
    id: string;
    firstName: string;
    lastName?: string | null;
  } | null;
  items?: OrderItem[];
  payments?: OrderPayment[];
  receipts?: OrderReceipt[];
  operations?: {
    kitchenTickets?: { id: string; ticketNumber: string; status: KitchenTicketStatus }[];
    courier?: { firstName: string; lastName: string | null } | null;
  };
  statusHistory?: OrderStatusHistory[];
};

const pageSize = 25;
const openOrderStatuses = ["NEW", "CONFIRMED", "PREPARING", "READY"] as const;
const paidOrderStatuses = [
  "CONFIRMED",
  "PREPARING",
  "READY",
  "SERVED",
  "COMPLETED",
] as const;
type StatusGroup = "" | "open" | "paid";

function queryOrderStatus(value: string | null): OrderStatus | "" {
  return value && value in orderStatusLabels ? (value as OrderStatus) : "";
}

function queryOrderType(value: string | null): OrderType | "" {
  return value && value in orderTypeLabels ? (value as OrderType) : "";
}

function queryPaymentStatus(value: string | null): PaymentStatus | "" {
  return value && value in paymentStatusLabels ? (value as PaymentStatus) : "";
}

function queryStatusGroup(value: string | null): StatusGroup {
  return value === "open" || value === "paid" ? value : "";
}

function queryDate(value: string | null): string {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

function queryOffset(value: string | null): number {
  const offset = Number(value ?? 0);
  return Number.isInteger(offset) && offset > 0 ? offset : 0;
}

function statusGroupStatuses(group: StatusGroup): OrderStatus[] | null {
  if (group === "open") {
    return [...openOrderStatuses];
  }

  if (group === "paid") {
    return [...paidOrderStatuses];
  }

  return null;
}

/*
 * HOLAT O'TISHLARI — serverdagi qoidaning aynan o'zi.
 *
 * `orders.service.ts#updateStatus` ikki qoidani qo'yadi:
 *   1. COMPLETED/CANCELLED — yakuniy, o'zgarmaydi;
 *   2. NEW dan faqat CONFIRMED yoki CANCELLED ga o'tiladi
 *      ("Order must be confirmed before moving to preparation...").
 * Qolgan holatlarda server har qanday oldinga o'tishni qabul qiladi,
 * lekin UI oshxona oqimini buzmaydi: har holatdan KEYINGI qadam va
 * bekor qilish taklif qilinadi.
 *
 * Ilgari bu yerda oltita maqsad bir qatorda, joriy holatga qaramay
 * ko'rsatilardi — ya'ni NEW → SERVED tugmasi bosilardi va server 400
 * qaytarardi. Mumkin bo'lmagan tugmani ko'rsatmaslik eng arzon tuzatish.
 */
const orderStatusFlow: Record<OrderStatus, OrderStatus[]> = {
  NEW: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PREPARING", "CANCELLED"],
  PREPARING: ["READY", "CANCELLED"],
  READY: ["SERVED", "COMPLETED", "CANCELLED"],
  SERVED: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export function nextOrderStatuses(current: OrderStatus): OrderStatus[] {
  return orderStatusFlow[current] ?? [];
}

function AccountingCorrection({ order, user, onChanged }: { order: AdminOrder; user: AuthUser | null; onChanged: () => void }) {
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [total, setTotal] = useState("");
  const [cash, setCash] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(order.version);
  const key = useRef({ fingerprint: "", value: "" });
  const payments = order.payments ?? [];
  const eligible = order.source === "POS" && order.shift?.status === "OPEN" &&
    hasPermission(user, "ADMIN_ACCESS") && hasPermission(user, "ORDER_UPDATE") &&
    (order.status === "CANCELLED" || (payments.length <= 1 && payments.every(p =>
      (p.method?.code ?? p.methodCode) === "CASH" && !p.refunds?.length &&
      (p.status === "PAID" || p.status === "SUCCESS" || (p.status === "FAILED" && Number(p.amount) === 0)))));
  const recorded = order.status === "CANCELLED" ? 0 : payments.reduce((sum, p) => sum +
    (p.status === "PAID" || p.status === "SUCCESS" ? Number(p.amount) : 0), 0);
  const valid = total.trim() !== "" && cash.trim() !== "" && Number.isSafeInteger(Number(total)) &&
    Number.isSafeInteger(Number(cash)) && Number(total) >= 0 && Number(total) <= 999999999 &&
    Number(cash) >= 0 && Number(cash) <= Number(total) && reason.trim().length >= 5 && confirmed;

  async function submit() {
    if (!valid || busy) return;
    setError("");
    setBusy(true);
    try {
      const body = JSON.stringify({ total: Number(total), actualCash: Number(cash), reason: reason.trim(), expectedVersion: version, confirmRecordedCashError: true });
      if (key.current.fingerprint !== body) key.current = { fingerprint: body, value: crypto.randomUUID() };
      await apiFetch("/orders/" + encodeURIComponent(order.id) + "/accounting-correction", {
        method: "PATCH",
        headers: { "Idempotency-Key": key.current.value },
        body,
      });
      showToast("Summa va ochiq smena hisobi tuzatildi.", "success");
      setOpen(false);
      onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Tuzatish bajarilmadi.");
    } finally {
      setBusy(false);
    }
  }
  if (!eligible) return <span className="font-semibold text-mz-text">{formatMoney(order.total)}</span>;
  return <>
    <button type="button" className="font-semibold text-mz-text underline decoration-dotted underline-offset-4 hover:text-mz-info" aria-label="Buyurtma summasini tuzatish" onClick={() => {
      setTotal(String(Number(order.total))); setCash(String(recorded)); setReason(""); setConfirmed(false);
      setError(""); setVersion(order.version); key.current = { fingerprint: "", value: "" }; setOpen(true);
    }}>{formatMoney(order.total)}</button>
    <Modal title="Buyurtma summasini tuzatish" description={"Ochiq smena #" + order.shift?.shiftNumber + ". Avvalgi chek va tuzatish tarixi saqlanadi."}
      isOpen={open} dismissOnBackdrop={false} onClose={() => { if (!busy) setOpen(false); }}
      footer={<><Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Ortga</Button><Button disabled={!valid || busy} isLoading={busy} onClick={() => void submit()}>Tasdiqlash</Button></>}>
      <div className="grid gap-3">
        <p className="text-sm text-mz-text-muted">{order.type === "DELIVERY" ? "Jami summa o‘zgarsa, mahsulot narxlari saqlanib, yetkazish summasi tuzatiladi." : "Jami summa mahsulot narxlarini o‘zgartirmasdan chegirma orqali tuzatiladi."}</p>
        <FormField label="To‘g‘ri jami summa">{props => <TextInput {...props} type="number" min={0} max={999999999} step={1} value={total} onChange={e => { setTotal(e.target.value); setConfirmed(false); }} />}</FormField>
        <FormField label="Haqiqatan olingan naqd pul">{props => <TextInput {...props} type="number" min={0} max={999999999} step={1} disabled={order.status === "CANCELLED" || payments.length === 0} value={cash} onChange={e => { setCash(e.target.value); setConfirmed(false); }} />}</FormField>
        <p className="text-xs text-mz-text-muted">Agar pul aslida olinmagan bo‘lsa, 0 kiriting. Pul haqiqatda qaytarilgan bo‘lsa, to‘lovni qaytarish amalidan foydalaning.</p>
        <FormField label="Tuzatish sababi">{props => <Textarea {...props} value={reason} maxLength={500} onChange={e => setReason(e.target.value)} />}</FormField>
        <label className="flex items-start gap-2 text-sm text-mz-text"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} className="mt-1" />Tushum ham haqiqiy miqdorga mosligini tasdiqlayman. Bu yangi pul olish yoki pul qaytarish emas.</label>
        {error ? <p className="text-sm text-mz-danger" role="alert">{error}</p> : null}
      </div>
    </Modal>
  </>;
}

export function AdminOrdersPage() {
  const { user, session } = useAuth();
  const showBranchFilter = canSwitchBranch(user);
  const canViewArchive = hasPermission(user, "ADMIN_ACCESS");
  const canArchive = canViewArchive && hasPermission(user, "ORDER_UPDATE");
  const { showToast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsKey = searchParams.toString();

  const [archiveAction, setArchiveAction] = useState<{ ids: string[]; archived: boolean; versions: Record<string,number> } | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveError, setArchiveError] = useState("");
  const [archiveFilter, setArchiveFilter] = useState(() => searchParams.get("archive") === "1");
  const archivedView = canViewArchive && archiveFilter;
  const [branches, setBranches] = useState<Branch[]>([]);
  const [status, setStatus] = useState(() =>
    queryOrderStatus(searchParams.get("status")),
  );
  const [statusGroup, setStatusGroup] = useState<StatusGroup>(() =>
    queryStatusGroup(searchParams.get("statusGroup")),
  );
  const [type, setType] = useState(() =>
    queryOrderType(searchParams.get("type")),
  );
  const [paymentStatus, setPaymentStatus] = useState(() =>
    queryPaymentStatus(searchParams.get("paymentStatus")),
  );
  const [branchId, setBranchId] = useState(
    () => searchParams.get("branchId") ?? "",
  );
  /*
   * QIDIRUV va SANA ORALIG'I.
   *
   * Ilgari bu ekranda erkin qidiruv umuman yo'q edi: aniq buyurtmani
   * topish uchun 25 tadan varaqlash kerak bo'lardi. Server tomonida
   * `buildOrderSearchWhere` allaqachon buyurtma raqami, mijoz
   * ismi/telefoni, manzil va taom nomi bo'yicha qidiradi.
   *
   * `search` kiritilayotganda, `appliedSearch` esa so'rovda ishlatiladi:
   * har harf uchun so'rov yubormaslik uchun 400 ms kechiktiriladi.
   */
  const [search, setSearch] = useState(() => searchParams.get("search") ?? "");
  const [appliedSearch, setAppliedSearch] = useState(() =>
    (searchParams.get("search") ?? "").trim(),
  );
  const [from, setFrom] = useState(() => queryDate(searchParams.get("from")));
  const [to, setTo] = useState(() => queryDate(searchParams.get("to")));
  const [offset, setOffset] = useState(() =>
    queryOffset(searchParams.get("offset")),
  );
  const [selectedOrderIds, setSelectedOrderIds] = useState<Set<string>>(
    new Set(),
  );
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkVersions,setBulkVersions] = useState<Record<string,number>>({});
  const [bulkChoice, setBulkChoice] = useState<OrderStatus | "archive" | "restore" | "">("");
  const [bulkReason, setBulkReason] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkOrderStatusResult | null>(
    null,
  );

  useEffect(() => {
    if (!showBranchFilter) {
      return;
    }

    void apiFetch<Branch[]>("/branches")
      .then(setBranches)
      .catch(() => {
        // Filial ro'yxati ixtiyoriy — buyurtmalar baribir yuklanadi.
      });
  }, [showBranchFilter]);

  useEffect(() => {
    const term = search.trim();
    if (term === appliedSearch) return;
    const timer = window.setTimeout(() => {
      setAppliedSearch(term);
      setOffset(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [appliedSearch, search]);

  useEffect(() => {
    const nextStatusGroup = queryStatusGroup(searchParams.get("statusGroup"));
    setStatus(
      nextStatusGroup ? "" : queryOrderStatus(searchParams.get("status")),
    );
    setStatusGroup(nextStatusGroup);
    setType(queryOrderType(searchParams.get("type")));
    setPaymentStatus(queryPaymentStatus(searchParams.get("paymentStatus")));
    setBranchId(searchParams.get("branchId") ?? "");
    setSearch(searchParams.get("search") ?? "");
    setArchiveFilter(searchParams.get("archive") === "1");
    setAppliedSearch((searchParams.get("search") ?? "").trim());
    setFrom(queryDate(searchParams.get("from")));
    setTo(queryDate(searchParams.get("to")));
    setOffset(queryOffset(searchParams.get("offset")));
  }, [searchParams, searchParamsKey]);

  const filterQuery = useMemo(() => {
    const params = new URLSearchParams();
    if (archivedView) params.set("archive", "1");
    if (statusGroup) params.set("statusGroup", statusGroup);
    else if (status) params.set("status", status);
    if (type) params.set("type", type);
    if (paymentStatus) params.set("paymentStatus", paymentStatus);
    if (branchId) params.set("branchId", branchId);
    if (appliedSearch) params.set("search", appliedSearch);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (offset > 0) params.set("offset", String(offset));
    return params.toString();
  }, [
    appliedSearch,
    archivedView,
    branchId,
    from,
    offset,
    paymentStatus,
    status,
    statusGroup,
    to,
    type,
  ]);

  useEffect(() => {
    if (filterQuery === searchParamsKey) {
      return;
    }

    router.replace(filterQuery ? `${pathname}?${filterQuery}` : pathname, {
      scroll: false,
    });
  }, [filterQuery, pathname, router, searchParamsKey]);

  const {
    data,
    isLoading,
    error: loadError,
    reload: load,
    reloadAndWait,
  } = useApiResource(
    (signal) => {
      const params = new URLSearchParams();
      if (canViewArchive) params.set("adminArchive", archivedView ? "archived" : "visible");
      if (status) params.set("status", status);
      if (type) params.set("type", type);
      if (paymentStatus) params.set("paymentStatus", paymentStatus);
      if (branchId) params.set("branchId", branchId);
      if (appliedSearch) params.set("search", appliedSearch);
      // Sana kalitlari serverda Asia/Tashkent kun oralig'iga aylantiriladi.
      if (from) params.set("from", from);
      if (to) params.set("to", to);

      const groupedStatuses = statusGroupStatuses(statusGroup);
      if (groupedStatuses) {
        const requests = groupedStatuses.map((groupedStatus) => {
          const groupedParams = new URLSearchParams(params);
          groupedParams.set("status", groupedStatus);
          groupedParams.set("limit", String(pageSize + offset));
          groupedParams.set("offset", "0");
          return apiFetch<AdminOrder[]>(`/orders?${groupedParams.toString()}`, {signal});
        });

        return Promise.all(requests).then((groups) =>
          groups
            .flat()
            .sort(
              (left, right) =>
                new Date(right.createdAt).getTime() -
                new Date(left.createdAt).getTime(),
            )
            .slice(offset, offset + pageSize),
        );
      }

      params.set("limit", String(pageSize));
      params.set("offset", String(offset));
      return apiFetch<AdminOrder[]>(`/orders?${params.toString()}`, {signal});
    },
    [
      appliedSearch,
      archivedView,
      canViewArchive,
      branchId,
      from,
      offset,
      paymentStatus,
      status,
      statusGroup,
      to,
      type,
    ],
    "Buyurtmalarni yuklab bo'lmadi.",
  );
  // `data` hali kelmagan yoki xato bo'lgan paytda yangi `[]` yaratish
  // pastdagi selection-effect'ni har renderda qayta ishga tushirardi.
  const orders = useMemo(() => data ?? [], [data]);

  const [realtimeUpdatedAt, setRealtimeUpdatedAt] = useState<Date | null>(null);
  const realtimeState = useStaffRealtime({
    accessToken: session?.tokens.accessToken,
    branchId: branchId || undefined,
    cursorScope: `${user?.id ?? "staff"}:${branchId || "all"}`,
    onEvent: async () => {
      const refreshed = await reloadAndWait();
      if (refreshed) setRealtimeUpdatedAt(new Date());
      return refreshed;
    },
  });
  /*
   * Yuklash xatosi va AMAL xatosi alohida: ommaviy amal yiqilganda
   * ro'yxat baribir ko'rinib turishi kerak, va keyingi qayta yuklash
   * amal xatosini jimgina o'chirib yubormasligi kerak.
   */
  const [saveError, setSaveError] = useState("");
  const error = saveError || loadError;

  useEffect(() => {
    setSelectedOrderIds((current) => {
      const pageIds = new Set(orders.map((order) => order.id));
      const next = new Set([...current].filter((id) => pageIds.has(id)));

      return next.size === current.size ? current : next;
    });
  }, [orders]);

  const selectedOrders = useMemo(
    () => orders.filter((order) => selectedOrderIds.has(order.id)),
    [orders, selectedOrderIds],
  );
  const selectableOrders = orders;
  const archiveEligibleOrders = archivedView
    ? selectedOrders.filter(({ adminArchivedByShiftId }) => !adminArchivedByShiftId)
    : selectedOrders.filter(
    ({ status, type, paymentStatus }) => status === "COMPLETED" || status === "CANCELLED" ||
      (status === "SERVED" && (type === "DINE_IN" || type === "TAKEAWAY") && paymentStatus === "PAID"),
  );
  const unarchivableCount = selectedOrders.length - archiveEligibleOrders.length;
  const allSelectableChecked =
    selectableOrders.length > 0 &&
    selectableOrders.every((order) => selectedOrderIds.has(order.id));

  /*
   * Admin ommaviy amali majburiy status qo'yadi. Shu sabab oddiy oqimdagi
   * "keyingi qadam" bilan cheklanmaydi: yakunlangan yoki bekor qilingan
   * buyurtmani ham xato tuzatish uchun qayta statuslash mumkin.
   */
  const bulkStatusOptions = useMemo(() => {
    if (!selectedOrders.length) {
      return [] as OrderStatus[];
    }

    if (selectedOrders.some(order => order.shift?.status === "CLOSED" || order.status === "CANCELLED")) return [] as OrderStatus[];
    return Object.keys(orderStatusLabels) as OrderStatus[];
  }, [selectedOrders]);

  const bulkStatus = bulkChoice && bulkChoice !== "archive" && bulkChoice !== "restore" ? bulkChoice : null;
  const archiveChoice = bulkChoice === "archive" || bulkChoice === "restore";
  const archiveAllowed = canArchive && archiveEligibleOrders.length > 0 &&
    (archivedView ? bulkChoice === "restore" : bulkChoice === "archive");
  const statusAllowed = !archivedView && bulkStatus !== null && bulkStatusOptions.includes(bulkStatus);
  const bulkActionLabel = archiveChoice
    ? bulkChoice === "archive"
      ? archiveEligibleOrders.length + " ta buyurtmani arxivlash"
      : archiveEligibleOrders.length + " ta buyurtmani arxivdan qaytarish"
    : bulkStatus === "CANCELLED"
      ? selectedOrders.length + " ta buyurtmani bekor qilish"
      : bulkStatus
        ? selectedOrders.length + " ta buyurtma: " + orderStatusLabels[bulkStatus]
        : "Amalni tanlang";

  useEffect(() => {
    if (!selectedOrders.length) {
      setBulkChoice("");
      setBulkConfirmOpen(false);
      setBulkReason("");
    }
  }, [selectedOrders.length]);

  function clearBulkChoiceForNewSelection(): void {
    setBulkChoice("");
    setBulkConfirmOpen(false);
    setBulkReason("");
    setBulkResult(null);
  }

  function toggleSelected(orderId: string, checked: boolean): void {
    setSelectedOrderIds((current) => {
      const next = new Set(current);
      if (checked) next.add(orderId);
      else next.delete(orderId);
      return next;
    });
    clearBulkChoiceForNewSelection();
  }

  function toggleCurrentPage(checked: boolean): void {
    setSelectedOrderIds((current) => {
      const next = new Set(current);
      for (const order of selectableOrders) {
        if (checked) next.add(order.id);
        else next.delete(order.id);
      }
      return next;
    });
    clearBulkChoiceForNewSelection();
  }

  async function bulkUpdateSelected(): Promise<void> {
    if (!bulkStatus || !statusAllowed || !selectedOrders.length || !bulkConfirmOpen || bulkBusy || archiveBusy) return;
    const reason = bulkReason.trim();

    setBulkBusy(true);
    setSaveError("");
    setBulkResult(null);

    try {
      const result = await apiFetch<BulkOrderStatusResult>(
        "/orders/bulk/status",
        {
          method: "PATCH",
          body: JSON.stringify({
            orderIds: selectedOrders.map(({ id }) => id),
            expectedVersions: bulkVersions,
            status: bulkStatus,
            reason:
              reason ||
              (bulkStatus === "CANCELLED"
                ? "Buyurtma bekor qilindi"
                : `Ommaviy amal: ${orderStatusLabels[bulkStatus]} (admin ro'yxati)`),
            confirm: true,
            force: true,
          }),
        },
      );
      setBulkResult(result);
      setBulkConfirmOpen(false);
      setBulkChoice("");
      setBulkReason("");
      setSelectedOrderIds(new Set(result.failed.map(({ id }) => id)));
      await load();
    } catch (caught) {
      setSaveError(
        caught instanceof Error ? caught.message : "Ommaviy amal bajarilmadi.",
      );
    } finally {
      setBulkBusy(false);
    }
  }

  async function applyArchiveAction() {
    if (!archiveAction || !canArchive || archiveBusy || bulkBusy) return;
    setArchiveBusy(true);
    setArchiveError("");
    try {
      const result = await apiFetch<{ updatedCount: number }>("/orders/bulk/archive", {
        method: "PATCH",
        body: JSON.stringify({ orderIds: archiveAction.ids, archived: archiveAction.archived, expectedVersions: archiveAction.versions }),
      });
      setSelectedOrderIds(new Set());
      setBulkResult(null);
      setSaveError("");
      setArchiveAction(null);
      setBulkChoice("");
      showToast(
        archiveAction.archived
          ? `${result.updatedCount} ta buyurtma arxivlandi.`
          : `${result.updatedCount} ta buyurtma ro‘yxatga qaytarildi.`,
        "success",
      );
      if (orders.length === result.updatedCount && offset > 0) setOffset(Math.max(0, offset - pageSize));
      else await load();
    } catch (caught) {
      setArchiveError(caught instanceof Error ? caught.message : "Arxiv amali bajarilmadi.");
    } finally {
      setArchiveBusy(false);
    }
  }

  /** Filtr o'zgarganda birinchi sahifaga qaytamiz. */
  function changeFilter(apply: () => void): void {
    apply();
    setOffset(0);
  }

  const statusFilterValue = archivedView ? "archive" : statusGroup ? `group:${statusGroup}` : status;
  const activeFilters = [statusFilterValue, type, paymentStatus, branchId, from, to]
    .filter(Boolean).length;
  function clearFilters() {
    if (archivedView) {
      setArchiveFilter(false);
      setSelectedOrderIds(new Set());
    }
    setStatusGroup("");
    setStatus("");
    setType("");
    setPaymentStatus("");
    setBranchId("");
    setFrom("");
    setTo("");
    setOffset(0);
  }

  const detailsHref = (id: string) => {
    const base = `/admin/orders/${encodeURIComponent(id)}`;
    return filterQuery
      ? `${base}?${new URLSearchParams({ filters: filterQuery })}`
      : base;
  };
  const columns: DataTableColumn<AdminOrder>[] = [
    {
      key: "order",
      header: "Buyurtma",
      primary: true,
      render: (order) => (
        <div className="min-w-0">
          <Link
            className="block w-fit max-w-full truncate rounded-sm font-semibold text-mz-info hover:underline focus-visible:outline-2"
            href={detailsHref(order.id)}
            prefetch={false}
          >
            {order.displayOrderNumber ?? order.orderNumber}
          </Link>
          <p className="truncate text-xs text-mz-text-muted">
            {orderSourceLabels[order.source]} · {order.branch?.name ?? "Filial noma’lum"}
          </p>
          <p className="truncate text-xs text-mz-text-muted">
            {formatDateTime(order.createdAt)}
            {order.displayOrderNumber && order.displayOrderNumber !== order.orderNumber
              ? ` · ${order.orderNumber}`
              : null}
          </p>
        </div>
      ),
    },
    {
      key: "customer",
      header: "Mijoz",
      render: (order) => (
        <div className="min-w-0">
          <p className="truncate text-sm text-mz-text">
            {order.customerName ?? "—"}
          </p>
          <p className="truncate text-xs text-mz-text-muted">
            {maskPhone(order.customerPhone)}
          </p>
        </div>
      ),
    },
    {
      key: "type",
      header: "Tur",
      hideOnMobile: true,
      render: (order) => orderTypeLabels[order.type],
    },
    {
      key: "status",
      header: "Holat",
      render: (order) => (
        <Badge tone={orderStatusTone(order.status, order.type)} withDot>
          {orderStatusLabel(order.status, order.type)}
        </Badge>
      ),
    },
    {
      key: "payment",
      header: "To'lov",
      render: (order) => (
        <Badge tone={paymentStatusTone(order.paymentStatus)}>
          {paymentStatusLabels[order.paymentStatus]}
        </Badge>
      ),
    },
    {
      key: "total",
      header: "Summa",
      align: "right",
      render: (order) => (
        <AccountingCorrection order={order} user={user} onChanged={() => void load()} />
      ),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (order) => (
        <ButtonLink
          href={detailsHref(order.id)}
          size="sm"
          variant="ghost"
        >
          Ochish
        </ButtonLink>
      ),
    },
  ];

  const filterFields = (
    <>
      <div className="min-w-0">
        <FormField label="Sanadan">
          {(props) => (
            <TextInput
              {...props}
              className="min-h-11 min-w-0"
              max={to || undefined}
              onChange={(event) =>
                changeFilter(() => setFrom(event.target.value))
              }
              type="date"
              value={from}
            />
          )}
        </FormField>
      </div>

      <div className="min-w-0">
        <FormField label="Sanagacha">
          {(props) => (
            <TextInput
              {...props}
              className="min-h-11 min-w-0"
              min={from || undefined}
              onChange={(event) =>
                changeFilter(() => setTo(event.target.value))
              }
              type="date"
              value={to}
            />
          )}
        </FormField>
      </div>

      <div className="min-w-0">
        <FormField label="Holat">
          {(props) => (
            <Select
              {...props}
              className="min-h-11 min-w-0"
              onChange={(event) =>
                changeFilter(() => {
                  const value = event.target.value;
                  const archive = canViewArchive && value === "archive";
                  if (archivedView !== archive) {
                    setArchiveFilter(archive);
                    setSelectedOrderIds(new Set());
                    setBulkChoice("");
                    setBulkResult(null);
                    setSaveError("");
                  }
                  if (value === "group:open" || value === "group:paid") {
                    setStatusGroup(
                      value.replace("group:", "") as StatusGroup,
                    );
                    setStatus("");
                    return;
                  }

                  setStatusGroup("");
                  setStatus(queryOrderStatus(value));
                })
              }
              value={statusFilterValue}
              disabled={archiveBusy || bulkBusy}
            >
              <option value="">Barcha holatlar</option>
              {canViewArchive ? <option value="archive">Arxivlangan</option> : null}
              <option value="group:open">Ochiq buyurtmalar</option>
              <option value="group:paid">
                Tushumga kirgan buyurtmalar
              </option>
              {Object.entries(orderStatusLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      </div>

      <div className="min-w-0">
        <FormField label="Tur">
          {(props) => (
            <Select
              {...props}
              className="min-h-11 min-w-0"
              onChange={(event) =>
                changeFilter(() =>
                  setType(queryOrderType(event.target.value)),
                )
              }
              value={type}
            >
              <option value="">Barcha turlar</option>
              {Object.entries(orderTypeLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      </div>

      <div className="min-w-0">
        <FormField label="To'lov holati">
          {(props) => (
            <Select
              {...props}
              className="min-h-11 min-w-0"
              onChange={(event) =>
                changeFilter(() =>
                  setPaymentStatus(queryPaymentStatus(event.target.value)),
                )
              }
              value={paymentStatus}
            >
              <option value="">Barcha to'lovlar</option>
              {Object.entries(paymentStatusLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      </div>

      {/*
       * Filial tanlagichi FAQAT global scope rollar uchun.
       * Branch-scoped rol boshqa filialga o'ta olmaydi (RBAC core_rules).
       */}
      {showBranchFilter ? (
        <div className="min-w-0">
          <FormField label="Filial">
            {(props) => (
              <Select
                {...props}
                className="min-h-11 min-w-0"
                onChange={(event) =>
                  changeFilter(() => setBranchId(event.target.value))
                }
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
      {activeFilters > 0 ? (
        <Button className="min-h-11 justify-self-start" onClick={clearFilters} size="sm" variant="ghost">
          Filtrni tozalash
        </Button>
      ) : null}    </>
  );
  const filtered = activeFilters > 0 || Boolean(search.trim());
  const listUnavailable = Boolean(loadError) && orders.length === 0 && !isLoading;

  return (
    <div className="grid min-w-0 gap-3 sm:gap-5">
      {error ? (
        <AdminListError message={error} onRetry={() => void load()} />
      ) : null}

      <Card>
        <div className="admin-list-toolbar">
          <SearchInput
            aria-label="Buyurtmani topish"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Raqam yoki ism"
            value={search}
          />
          <AdminFilterSheet count={activeFilters} title="Buyurtma filtrlari">
            <div className="grid grid-cols-2 items-end gap-3 p-3">{filterFields}</div>
          </AdminFilterSheet>
          <div className="flex justify-end [&_button]:min-h-11! [&_button]:min-w-11!">
            <StaffSync
              updatedAt={realtimeUpdatedAt}
              connectionState={realtimeState}
              error={Boolean(loadError)}
              refreshing={isLoading}
              onRefresh={() => void load()}
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2 border-t border-mz-border px-4 py-2">
          <Button size="sm" variant={!archivedView && status === "" && statusGroup === "" ? "primary" : "ghost"} onClick={() => changeFilter(() => { setArchiveFilter(false); setStatus(""); setStatusGroup(""); })}>Barchasi</Button>
          <Button size="sm" variant={!archivedView && status === "CANCELLED" ? "primary" : "ghost"} onClick={() => changeFilter(() => { setArchiveFilter(false); setStatus("CANCELLED"); setStatusGroup(""); })}>Bekor qilinganlar</Button>
          {canViewArchive ? <Button size="sm" variant={archivedView ? "primary" : "ghost"} onClick={() => changeFilter(() => { setArchiveFilter(true); setStatus(""); setStatusGroup(""); })}>Arxiv</Button> : null}
        </div>
        <div className="hidden grid-cols-3 items-end gap-2 border-t border-mz-border px-4 py-2 md:grid lg:grid-cols-4 xl:grid-cols-6">
          {filterFields}
        </div>

        {bulkResult ? (
          <div className="flex justify-end border-t border-mz-border px-2 sm:px-4">
            <span className="ms-auto text-[13px] font-semibold text-mz-text-muted">
              {bulkResult.updatedCount} ta bajarildi
              {bulkResult.failedCount
                ? `, ${bulkResult.failedCount} ta o'tmadi`
                : ""}
            </span>
          </div>
        ) : null}
        {bulkResult?.failed.length ? (
          <ul role="alert" className="grid gap-1 px-4 pb-2 text-[13px] text-mz-danger">
            {[...new Set(bulkResult.failed.map(({ message }) => message))].map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        ) : null}

        {/*
         * OMMAVIY AMAL PANELI faqat tanlov bo'lganda ko'rinadi.
         *
         * Ilgari u doim turardi — o'chirilgan tanlagich va o'chirilgan
         * tugma bilan, ya'ni ekranning doimiy qismi hech qachon
         * ishlamaydigan boshqaruvdan iborat edi.
         */}
        {selectedOrders.length ? (
          <div className="flex flex-wrap items-end justify-between gap-3 border-t border-mz-border bg-mz-info-bg px-4 py-3">
            <p className="text-[13px] font-semibold text-mz-text">
              {selectedOrders.length} ta buyurtma tanlandi
            </p>
            <div className="flex min-w-0 flex-wrap items-end gap-2">
              <Select
                aria-label="Tanlangan buyurtmalar uchun ommaviy amal"
                className="w-full max-w-full sm:w-56"
                disabled={isLoading || archiveBusy || bulkBusy}
                value={bulkChoice}
                onChange={(event) => {
                  const choice = event.target.value;
                  if (choice === "archive" || choice === "restore") setBulkChoice(choice);
                  else setBulkChoice(bulkStatusOptions.find((option) => option === choice) ?? "");
                }}
              >
                <option value="">Amalni tanlang</option>
                {canArchive ? (
                  <option disabled={!archiveEligibleOrders.length} value={archivedView ? "restore" : "archive"}>
                    {archivedView ? "Arxivdan qaytarish" : "Arxivlash"}
                  </option>
                ) : null}
                {!archivedView ? bulkStatusOptions.map((value) => (
                  <option key={value} value={value}>
                    {value === "CANCELLED" ? "Bekor qilish" : "Holat: " + orderStatusLabels[value]}
                  </option>
                )) : null}
              </Select>
              {archiveAllowed || statusAllowed ? (
                <Button
                  disabled={isLoading || archiveBusy || bulkBusy}
                  onClick={() => {
                    if (archiveAllowed) {
                      setArchiveError("");
                      setArchiveAction({ ids: archiveEligibleOrders.map(({ id }) => id), archived: !archivedView, versions: Object.fromEntries(archiveEligibleOrders.map(({id,version})=>[id,version])) });
                    } else if (statusAllowed) {
                      setBulkVersions(Object.fromEntries(selectedOrders.map(({id,version})=>[id,version])));
                      setBulkConfirmOpen(true);
                    }
                  }}
                  variant={bulkStatus === "CANCELLED" ? "danger" : "primary"}
                >
                  {bulkActionLabel}
                </Button>
              ) : null}
            </div>
            {canArchive && unarchivableCount > 0 ? (
              <p className="w-full text-[13px] text-mz-text-muted">
                {archivedView
                  ? `${unarchivableCount} ta buyurtmani qaytarish uchun ularning smenasini arxivdan qaytaring.`
                  : `${unarchivableCount} ta faol yoki to‘lovi yakunlanmagan buyurtma arxivlanmaydi.`}
              </p>
            ) : null}

          </div>
        ) : null}

        {!isLoading && selectableOrders.length > 0 ? (
          <label className="flex min-h-11 items-center gap-2 border-t border-mz-border px-3 text-sm font-semibold text-mz-text md:hidden">
            <input
              checked={allSelectableChecked}
              className="size-4 accent-mz-info"
              onChange={(event) => toggleCurrentPage(event.target.checked)}
              ref={(input) => {
                if (input) input.indeterminate = !allSelectableChecked && selectedOrders.length > 0;
              }}
              type="checkbox"
            />
            Bu sahifadagi buyurtmalarni belgilash
          </label>
        ) : null}
        <div className="border-t border-mz-border md:hidden">
          {isLoading ? <SkeletonRows rows={3} /> : listUnavailable ? null : orders.length === 0 ? (
            <p className="px-3 py-5 text-sm text-mz-text-muted">{filtered ? "Qidiruv yoki filtrga mos buyurtma topilmadi." : "Hali buyurtmalar yo‘q."}</p>
          ) : (
            <ul aria-label="Buyurtmalar ro‘yxati" className="divide-y divide-mz-border">
              {orders.map((order) => (
                <li className="grid min-w-0 grid-cols-[2.75rem_minmax(0,1fr)] items-center pr-3" key={order.id}>
                  <SelectRowCheckbox
                    checked={selectedOrderIds.has(order.id)}
                    label={`${order.displayOrderNumber ?? order.orderNumber} buyurtmani tanlash`}
                    onChange={(checked) => toggleSelected(order.id, checked)}
                  />
                  <div className="grid min-h-11 min-w-0 gap-1 py-2.5">
                    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2">
                      <Link className="min-w-0 break-words font-bold text-mz-info" href={detailsHref(order.id)} prefetch={false}>
                        {order.displayOrderNumber ?? order.orderNumber}
                      </Link>
                      <span className="text-sm tabular-nums"><AccountingCorrection order={order} user={user} onChanged={() => void load()} /></span>
                    </div>
                    <Link className="grid min-w-0 gap-1 rounded-sm focus-visible:outline-2 focus-visible:outline-mz-accent" href={detailsHref(order.id)} prefetch={false}>
                    <span className="min-w-0 break-words text-[13px] leading-tight text-mz-text-muted">
                      {orderSourceLabels[order.source]} · {order.branch?.name ?? "Filial noma’lum"} · {formatDateTime(order.createdAt)}
                      {order.customerName ? ` · ${order.customerName}` : ""}
                    </span>
                    <span className="flex flex-wrap gap-1">
                      <Badge tone={orderStatusTone(order.status, order.type)}>{orderStatusLabel(order.status, order.type)}</Badge>
                      <Badge tone={paymentStatusTone(order.paymentStatus)}>{paymentStatusLabels[order.paymentStatus]}</Badge>
                    </span>
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        {!listUnavailable ? <div className="hidden md:block">
          <DataTable
            caption="Buyurtmalar ro'yxati"
            columns={columns}
            {...(filtered ? { emptyDescription: "Qidiruvni o‘zgartiring yoki filtrlarni tozalang." } : {})}
            emptyTitle={filtered ? "Buyurtma topilmadi" : "Hali buyurtmalar yo‘q"}
            getRowKey={(order) => order.id}
            isLoading={isLoading}
            rows={orders}
            selectable
            selectedKeys={[...selectedOrderIds]}
            selectionLabel="Bu sahifadagi buyurtmalarni belgilash"
            onSelectionChange={(keys) => {
              setSelectedOrderIds(new Set(keys));
              clearBulkChoiceForNewSelection();
            }}
          />
        </div> : null}

        {/*
         * Backend jami sonni qaytarmaydi, shuning uchun sahifa raqamlari emas,
         * oldinga/orqaga navigatsiya ishlatiladi.
         */}
        <Pagination
          count={orders.length}
          isLoading={isLoading}
          noun="buyurtma"
          offset={offset}
          onOffsetChange={setOffset}
          pageSize={pageSize}
        />
      </Card>

      <Modal
        description={
          archiveAction?.archived
            ? `${archiveAction.ids.length} ta buyurtma asosiy ro‘yxatdan olinadi. Chek, to‘lov va buyurtma tarixi saqlanadi.`
            : `${archiveAction?.ids.length ?? 0} ta buyurtma asosiy ro‘yxatga qaytariladi.`
        }
        dismissOnBackdrop={false}
        footer={
          <>
            <Button disabled={archiveBusy} onClick={() => setArchiveAction(null)} variant="ghost">Bekor qilish</Button>
            <Button isLoading={archiveBusy} data-form-error-trigger onClick={() => void applyArchiveAction()}>
              {archiveAction ? archiveAction.ids.length + (archiveAction.archived ? " ta buyurtmani arxivlash" : " ta buyurtmani arxivdan qaytarish") : "Tasdiqlash"}
            </Button>
          </>
        }
        isOpen={archiveAction !== null}
        onClose={() => { if (!archiveBusy) setArchiveAction(null); }}
        title={archiveAction?.archived ? "Buyurtmalarni arxivlash" : "Arxivdan qaytarish"}
      >
        {archiveError ? <p role="alert" className="text-sm text-mz-danger">{archiveError}</p> : null}
      </Modal>

      <Modal
        {...(bulkStatus ? { description: "Bu amal tanlangan buyurtmalarni “" + orderStatusLabels[bulkStatus] + "” holatiga o‘tkazadi. Davom etish uchun tasdiqlang." } : {})}
        dismissOnBackdrop={false}
        footer={
          <>
            <Button
              disabled={bulkBusy}
              onClick={() => setBulkConfirmOpen(false)}
              variant="ghost"
            >
              Ortga
            </Button>
            <Button
              isLoading={bulkBusy}
              onClick={() => void bulkUpdateSelected()}
              variant={bulkStatus === "CANCELLED" ? "danger" : "primary"}
            >
              {bulkActionLabel}
            </Button>
          </>
        }
        isOpen={bulkConfirmOpen && statusAllowed}
        onClose={() => { if (!bulkBusy) setBulkConfirmOpen(false); }}
        title={bulkActionLabel}
      >
        <div className="grid gap-3">
          <FormField
            hint="Ixtiyoriy. Kiritilsa har bir buyurtma tarixida saqlanadi."
            label="Sabab"
          >
            {(props) => (
              <Textarea
                {...props}
                onChange={(event) => {
                  setBulkReason(event.target.value);
                }}
                placeholder="Masalan: mijoz telefon orqali bekor qildi"
                value={bulkReason}
              />
            )}
          </FormField>
        </div>
        <div className="mt-3 grid gap-2 text-sm text-mz-text">
          {selectedOrders.slice(0, 8).map((order) => (
            <div
              className="flex items-center justify-between gap-3 rounded-mz-control border border-mz-border bg-mz-surface-sunken px-3 py-2"
              key={order.id}
            >
              <span className="font-semibold">
                {order.displayOrderNumber ?? order.orderNumber}
              </span>
              <span className="text-mz-text-muted">
                {formatMoney(order.total)}
              </span>
            </div>
          ))}
          {selectedOrders.length > 8 ? (
            <p className="text-xs text-mz-text-muted">
              Yana {selectedOrders.length - 8} ta buyurtma tanlangan.
            </p>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}

/*
 * Holat o'zgartirish uchun ruxsat.
 *
 * `PATCH /orders/:id/status` `ORDER_UPDATE` emas, `ORDER_SEND_KITCHEN`
 * talab qiladi va bundan tashqari `orders.service.ts` ikki shart qo'yadi:
 * chaqiruvchi xodim bo'lishi va o'sha buyurtma FILIALIDA faol bo'lishi kerak
 * (`requireEmployee` + `assertEmployeeInBranch`). Super-admin uchun ham
 * istisno yo'q.
 *
 * Shuning uchun bu yerda tugmalarni ko'rsatib, 403 ni kutib o'tirmaymiz —
 * sababi bilan oldindan bloklaymiz.
 */
function statusActor(entry: OrderStatusHistory): string {
  const employee = entry.changedByEmployee;
  if (employee) {
    return ["employee:", employee.firstName, employee.lastName]
      .filter(Boolean)
      .join(" ");
  }

  return entry.changedByUser?.displayName
    ? "user: " + entry.changedByUser.displayName
    : "system";
}

export function statusChangeBlockReason(
  user: AuthUser | null,
  order: { status: OrderStatus; branch?: { id: string; name: string } | null },
): string | null {
  if (!nextOrderStatuses(order.status).length) {
    return "Yakunlangan va bekor qilingan buyurtma holati o'zgarmaydi.";
  }

  if (!user?.employeeId) {
    return "Holatni faqat xodim hisobiga bog'langan foydalanuvchi o'zgartira oladi.";
  }

  if (!order.branch) {
    return "Buyurtma filiali aniqlanmadi.";
  }

  if (user.branchId !== order.branch.id) {
    return `Holatni ${order.branch.name} filialining faol xodimi o'zgartiradi.`;
  }

  return null;
}

/**
 * Qator ichidagi tanlash katakchasi.
 *
 * `admin-ui/form.tsx` dagi `Checkbox` yorliqni KO'RINADIGAN qilib
 * chiqaradi, jadval katagida esa yorliq matni ("ORD-123 tanlash")
 * "Buyurtma" ustunini takrorlardi. Shuning uchun bu yerda shu
 * primitivning o'lchamlari (20px kvadrat, 44px nishon) saqlanib,
 * yorliq faqat ekran o'quvchi uchun qoldirildi. Umumiy primitiv
 * o'zgartirilmadi — u boshqa muallifning fayli.
 */
function SelectRowCheckbox({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-mz-control ${
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
      }`}
    >
      <input
        checked={checked}
        className="h-5 w-5 shrink-0 rounded-sm border-mz-border-strong accent-mz-info"
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        type="checkbox"
      />
      <span className="sr-only">{label}</span>
    </label>
  );
}

export function AdminOrderDetail({ orderId, filters = "" }: {
  orderId: string;
  filters?: string;
}) {
  const { user, session } = useAuth();
  const { showToast } = useToast();
  const [order, setOrder] = useState<AdminOrder | null>(null);
  const [events, setEvents] = useState<OrderEventEntry[]>([]);
  const [domainActions, setDomainActions] =
    useState<AllowedOrderActions | null>(null);
  const [error, setError] = useState("");
  const [timelineUnavailable, setTimelineUnavailable] = useState(false);
  const [isActionsLoading, setIsActionsLoading] = useState(true);
  const loadVersion = useRef(0);
  const [isLoading, setIsLoading] = useState(true);
  const [realtimeUpdatedAt, setRealtimeUpdatedAt] = useState<Date | null>(null);
  const [statusReason, setStatusReason] = useState("");
  const [pendingStatus, setPendingStatus] = useState<OrderStatus | null>(null);
  const [isChanging, setIsChanging] = useState(false);
  const pendingActionKey = useRef<{ fingerprint: string; key: string } | null>(
    null,
  );

  const load = useCallback(async (): Promise<boolean> => {
    const version = ++loadVersion.current;
    setIsLoading(true);
    setError("");
    setDomainActions(null);
    setIsActionsLoading(true);
    setTimelineUnavailable(false);
    const target = `/orders/${encodeURIComponent(orderId)}`;
    const timelineRequest = apiFetch<OrderEventEntry[]>(`${target}/timeline`)
      .then((value) => ({ value, failed: false }), () => ({ value: [], failed: true }));
    const actionsRequest = apiFetch<AllowedOrderActions>(`${target}/allowed-actions`)
      .catch(() => null);

    try {
      const nextOrder = await apiFetch<AdminOrder>(`${target}?view=operations`);
      if (version !== loadVersion.current) return false;
      setOrder(nextOrder);

      // History/actions are supplementary and cannot delay the operational view.
      void timelineRequest.then(({ value, failed }) => {
        if (version !== loadVersion.current) return;
        setEvents(value);
        setTimelineUnavailable(failed);
      });
      void actionsRequest.then((actions) => {
        if (version !== loadVersion.current) return;
        setDomainActions(actions);
        setIsActionsLoading(false);
      });
      return true;
    } catch (caught) {
      if (version !== loadVersion.current || caught instanceof SessionExpiredError) {
        return false;
      }

      setDomainActions(null);
      setIsActionsLoading(false);
      setError(
        caught instanceof Error
          ? caught.message
          : "Buyurtmani yuklab bo'lmadi.",
      );
      return false;
    } finally {
      if (version === loadVersion.current) setIsLoading(false);
    }
  }, [orderId]);

  const realtimeState = useStaffRealtime({
    accessToken: session?.tokens.accessToken,
    branchId: order?.branch?.id,
    cursorScope: (user?.id ?? "staff") + ":order-detail:" + orderId,
    onEvent: async () => {
      const refreshed = await load();
      if (refreshed) setRealtimeUpdatedAt(new Date());
      return refreshed;
    },
  });

  useEffect(() => {
    void load();
    return () => {
      loadVersion.current += 1;
    };
  }, [load]);

  async function changeStatus(): Promise<void> {
    if (!pendingStatus || !domainActions || isLoading) {
      return;
    }

    const reason = statusReason.trim();
    const actionVersion = domainActions?.version ?? order?.version;
    const action =
      pendingStatus === "CONFIRMED" && domainActions?.actions.includes("accept")
        ? "accept"
        : pendingStatus === "CANCELLED" &&
            domainActions?.actions.includes("cancel")
          ? "cancel"
          : null;

    if (actionVersion === undefined) {
      showToast("Buyurtma versiyasi topilmadi. Qayta yuklang.", "danger");
      await load();
      return;
    }

    setIsChanging(true);

    try {
      const fingerprint = JSON.stringify({
        orderId,
        action,
        status: pendingStatus,
        actionVersion,
        reason,
      });
      if (pendingActionKey.current?.fingerprint !== fingerprint) {
        pendingActionKey.current = { fingerprint, key: crypto.randomUUID() };
      }

      await apiFetch(
        action
          ? `/orders/${orderId}/actions/${action}`
          : `/orders/${orderId}/status`,
        action
          ? {
              method: "POST",
              headers: { "Idempotency-Key": pendingActionKey.current!.key },
              body: JSON.stringify({
                expectedVersion: actionVersion,
                ...(reason ? { reason } : {}),
                ...(action === "cancel"
                  ? { reasonCode: "ADMIN_CANCELLED" }
                  : {}),
              }),
            }
          : {
              method: "PATCH",
              headers: { "Idempotency-Key": pendingActionKey.current!.key },
              body: JSON.stringify({
                status: pendingStatus,
                force: true,
                expectedVersion: actionVersion,
                ...(reason ? { reason } : {}),
              }),
            },
      );

      showToast("Buyurtma holati yangilandi.", "success");
      pendingActionKey.current = null;
      setPendingStatus(null);
      setStatusReason("");
      await load();
    } catch (caught) {
      if (caught instanceof SessionExpiredError) {
        return;
      }

      showToast(
        caught instanceof Error
          ? caught.message
          : "Holatni o'zgartirib bo'lmadi.",
        "danger",
      );
    } finally {
      setIsChanging(false);
    }
  }

  if (isLoading && order?.id !== orderId) {
    return <SkeletonRows rows={8} />;
  }

  if (!order || order.id !== orderId) {
    return (
      <ErrorState
        message={error || "Buyurtma topilmadi."}
        onRetry={() => void load()}
      />
    );
  }

  const statusBlockReason = order.shift?.status === "CLOSED"
    ? "Smena yopilgan. Admin orqali holat va hisobni tuzatish mumkin emas."
    : order.status === "CANCELLED" ? "Bekor qilingan buyurtma tarixda saqlanadi."
    : isActionsLoading
    ? "Amallar tekshirilmoqda."
    : !domainActions
      ? "Amallar mavjudligi tasdiqlanmadi. Sahifani yangilang."
      : null;
  const allowedStatuses = order.status === "CANCELLED" ? [] : (
    Object.keys(orderStatusLabels) as OrderStatus[]
  ).filter((status) => status !== order.status);
  const canSeeReceipt = hasPermission(user, "RECEIPT_VIEW");

  const itemColumns: DataTableColumn<OrderItem>[] = [
    {
      key: "product",
      header: "Mahsulot",
      primary: true,
      render: (item) => (
        <div className="min-w-0">
          <p className="truncate text-mz-text">
            {item.productName}
            {item.variantName ? ` · ${item.variantName}` : ""}
          </p>
          {item.notes ? (
            <p className="truncate text-xs text-mz-text-muted">{item.notes}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: "qty",
      header: "Soni",
      align: "right",
      render: (item) => item.quantity,
    },
    {
      key: "unit",
      header: "Narx",
      align: "right",
      hideOnMobile: true,
      render: (item) => formatMoney(item.unitPrice),
    },
    {
      key: "total",
      header: "Jami",
      align: "right",
      render: (item) => (
        <span className="font-semibold text-mz-text">
          {formatMoney(item.totalPrice)}
        </span>
      ),
    },
  ];

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ButtonLink href={orderListHref(filters)} size="sm" variant="ghost">
          ← Buyurtmalar ro‘yxatiga
        </ButtonLink>
        <StaffSync
          updatedAt={realtimeUpdatedAt}
          connectionState={realtimeState}
          error={Boolean(error)}
          refreshing={isLoading}
          onRefresh={() => void load()}
        />
      </div>

      {error ? (
        <ErrorState
          message={`Oxirgi yuklangan ma’lumot ko‘rsatilmoqda. ${error}`}
          onRetry={() => void load()}
        />
      ) : null}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid gap-5">
          <Card>
            <CardHeader
              description={`${orderSourceLabels[order.source]} · ${orderTypeLabels[order.type]}`}
              title={
                order.displayOrderNumber
                  ? `${order.displayOrderNumber} · ${order.orderNumber}`
                  : order.orderNumber
              }
            />
            <CardBody className="grid gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={orderStatusTone(order.status, order.type)} withDot>
                  {orderStatusLabel(order.status, order.type)}
                </Badge>
                <span className="text-xs text-mz-text-muted">{formatDateTime(order.createdAt)}</span>
                {order.table ? <Badge tone="neutral">{order.table.name}</Badge> : null}
              </div>
              <OrderOperationsSummary
                canSeeReceipt={canSeeReceipt}
                order={order}
              />
            </CardBody>
          </Card>

          {hasPermission(user, "ADMIN_ACCESS") && hasPermission(user, "ORDER_VIEW") ? (
            <OrderAuditPanel id={order.id} revision={realtimeUpdatedAt?.getTime() ?? order.version} />
          ) : null}

          {hasPermission(user, "ORDER_SEND_KITCHEN") ? (
            <Card>
              <CardHeader
                description="Faqat joriy holatdan mumkin bo'lgan qadamlar ko'rsatiladi. O'zgarish tarixga yoziladi va oshxonaga yetkaziladi."
                title="Holatni o'zgartirish"
              />
              <CardBody>
                {statusBlockReason ? (
                  <p className="text-sm text-mz-text-muted">
                    {statusBlockReason}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {allowedStatuses.map((status) => (
                      <Button
                        disabled={isLoading}
                        key={status}
                        onClick={() => {
                          setPendingStatus(status);
                        }}
                        variant={status === "CANCELLED" ? "danger" : "ghost"}
                      >
                        {orderStatusLabel(status, order.type)}
                      </Button>
                    ))}
                  </div>
                )}
              </CardBody>
            </Card>
          ) : null}

          <Card>
            <CardHeader title="Tarkib" />
            <DataTable
              caption="Buyurtma tarkibi"
              columns={itemColumns}
              emptyTitle="Buyurtmada mahsulot yo'q"
              getRowKey={(item) => item.id}
              rows={order.items ?? []}
            />
            <IssuedOrderItemCorrection order={order} user={user} onChanged={() => void load()} />
          </Card>

          {timelineUnavailable ? (
            <p className="text-sm text-mz-text-muted" role="status">
              Amallar tarixi yuklanmadi. Buyurtmaning joriy ma’lumoti ko‘rsatilmoqda.
            </p>
          ) : null}

          {events.length > 0 ? (
            <Card>
              <CardHeader
                description="O'zgarmas business eventlar va aggregate versiyalari"
                title="Amallar tarixi"
              />
              <CardBody>
                <ol className="grid gap-2">
                  {events.map((entry) => (
                    <li
                      className="grid gap-1 border-b border-mz-border py-2 last:border-0"
                      key={entry.id}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="neutral">v{entry.aggregateVersion}</Badge>
                        <span className="text-sm font-semibold text-mz-text">
                          {entry.eventType}
                        </span>
                        <span className="text-xs text-mz-text-muted">
                          {formatDateTime(entry.createdAt)}
                        </span>
                      </div>
                      {entry.eventType === "OrderAccountingCorrected" && entry.payload?.previous && entry.payload.corrected ? (
                        <p className="text-sm text-mz-text-muted">Jami: {formatMoney(entry.payload.previous.total ?? "0")} → {formatMoney(entry.payload.corrected.total ?? "0")} · Naqd: {formatMoney(entry.payload.previous.cash ?? "0")} → {formatMoney(entry.payload.corrected.cash ?? "0")} · {entry.payload.reason}</p>
                      ) : null}
                      <p className="break-all text-xs text-mz-text-faint">
                        {entry.actorType} · {entry.source}
                        {entry.reasonCode
                          ? ` · ${entry.reasonCode}`
                          : ""} · {entry.correlationId}
                      </p>
                    </li>
                  ))}
                </ol>
              </CardBody>
            </Card>
          ) : null}

          {order.statusHistory && order.statusHistory.length > 0 ? (
            <Card>
              <CardHeader title="Holat tarixi" />
              <CardBody>
                <ol className="grid gap-2">
                  {order.statusHistory.map((entry) => (
                    <li
                      className="flex flex-wrap items-center gap-2 text-sm"
                      key={entry.id}
                    >
                      <Badge tone={orderStatusTone(entry.toStatus, order.type)}>
                        {orderStatusLabel(entry.toStatus, order.type)}
                      </Badge>
                      <span className="text-xs text-mz-text-muted">
                        {formatDateTime(entry.createdAt)}
                      </span>
                      <span className="text-xs text-mz-text-muted">
                        {statusActor(entry)}
                      </span>
                      {entry.reason ? (
                        <span className="text-xs text-mz-text-faint">
                          {entry.reason}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ol>
              </CardBody>
            </Card>
          ) : null}
        </div>

        <aside className="grid content-start gap-5">
          <Card>
            <CardHeader title="Hisob" />
            <CardBody className="grid gap-2 text-sm">
              <SummaryRow
                label="Oraliq summa"
                value={formatMoney(order.subtotal)}
              />
              {Number(order.discountTotal) > 0 ? (
                <SummaryRow
                  label="Chegirma"
                  value={`− ${formatMoney(order.discountTotal)}`}
                />
              ) : null}
              {Number(order.deliveryFeeTotal) > 0 ? (
                <SummaryRow
                  label="Yetkazib berish"
                  value={formatMoney(order.deliveryFeeTotal)}
                />
              ) : null}
              <div className="mt-1 flex items-center justify-between border-t border-mz-border pt-2">
                <span className="font-semibold text-mz-text">Jami</span>
                <div className="text-lg font-bold"><AccountingCorrection order={order} user={user} onChanged={() => void load()} /></div>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Mijoz" />
            <CardBody className="grid gap-2 text-sm">
              <SummaryRow label="Ism" value={order.customerName ?? "—"} />
              {/* Detal sahifasida to'liq raqam — operatorga qo'ng'iroq qilish uchun kerak. */}
              <SummaryRow label="Telefon" value={order.customerPhone ?? "—"} />
              {order.deliveryAddress ? (
                <SummaryRow label="Manzil" value={order.deliveryAddress} />
              ) : null}
              {order.notes ? (
                <SummaryRow label="Izoh" value={order.notes} />
              ) : null}
            </CardBody>
          </Card>

          {order.payments && order.payments.length > 0 ? (
            <Card>
              <CardHeader title="To'lovlar" />
              <CardBody className="grid gap-3 text-sm">
                {order.payments.map((payment) => (
                  <div className="grid gap-1" key={payment.id}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-mz-text">
                        {payment.method?.name ?? payment.methodCode ?? "To'lov"}
                      </span>
                      <span className="font-semibold text-mz-text">
                        {formatMoney(payment.amount)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={paymentStatusTone(payment.status)}>
                        {paymentStatusLabels[payment.status]}
                      </Badge>
                      <span className="text-xs text-mz-text-muted">
                        {formatDateTime(payment.paidAt)}
                      </span>
                    </div>
                  </div>
                ))}
              </CardBody>
            </Card>
          ) : null}
        </aside>
      </div>

      <Modal
        description="Bekor qilish qaytarilmaydi. Izoh ixtiyoriy, kiritilsa buyurtma tarixida qoladi."
        dismissOnBackdrop={false}
        footer={
          <>
            <Button onClick={() => setPendingStatus(null)} variant="ghost">
              Ortga
            </Button>
            <Button
              disabled={!domainActions || isLoading}
              isLoading={isChanging}
              data-form-error-trigger onClick={() => void changeStatus()}
              variant={pendingStatus === "CANCELLED" ? "danger" : "primary"}
            >
              {pendingStatus === "CANCELLED"
                ? "Buyurtmani bekor qilish"
                : "Tasdiqlash"}
            </Button>
          </>
        }
        isOpen={pendingStatus !== null}
        onClose={() => setPendingStatus(null)}
        title={
          pendingStatus
            ? `${order.displayOrderNumber ?? order.orderNumber} → ${orderStatusLabel(
                pendingStatus,
                order.type,
              )}`
            : "Holatni o'zgartirish"
        }
      >
        <FormField
          hint="Ixtiyoriy. Kiritilsa buyurtma tarixida saqlanadi."
          label="Sabab"
        >
          {(props) => (
            <Textarea
              {...props}
              onChange={(event) => {
                setStatusReason(event.target.value);
              }}
              placeholder="Masalan: mijoz bekor qildi"
              value={statusReason}
            />
          )}
        </FormField>
      </Modal>
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-mz-text-muted">{label}</span>
      <span className="text-right text-mz-text">{value}</span>
    </div>
  );
}

function OrderOperationsSummary({ order, canSeeReceipt }: {
  order: AdminOrder;
  canSeeReceipt: boolean;
}) {
  const kitchen = order.operations?.kitchenTickets;
  const courier = order.operations?.courier;
  const delivery = courierStage(order.type, order.status);

  return (
    <dl className="grid gap-px overflow-hidden rounded-mz-control border border-mz-border bg-mz-border sm:grid-cols-2">
      <div className="min-w-0 bg-mz-surface px-3 py-2">
        <dt className="text-xs font-semibold text-mz-text-muted">Kanal va filial</dt>
        <dd className="mt-1 break-words text-sm text-mz-text">
          {orderSourceLabels[order.source]} · {order.branch?.name ?? "Filial noma’lum"}
        </dd>
      </div>
      <div className="min-w-0 bg-mz-surface px-3 py-2">
        <dt className="text-xs font-semibold text-mz-text-muted">Oshxona</dt>
        <dd className="mt-1 text-sm text-mz-text">
          {!kitchen ? "Oshxona ma’lumoti mavjud emas" : kitchen.length === 0 ? "Chipta yo‘q" : (
            <ul className="grid gap-1.5">
              {kitchen.map((ticket) => {
                const status = kitchenTicketStatus(ticket.status);
                return (
                  <li className="flex flex-wrap items-center gap-2" key={ticket.id}>
                    <span>{ticket.ticketNumber}</span>
                    <Badge tone={status.tone}>{status.label}</Badge>
                  </li>
                );
              })}
            </ul>
          )}
        </dd>
      </div>
      <div className="min-w-0 bg-mz-surface px-3 py-2">
        <dt className="text-xs font-semibold text-mz-text-muted">Yetkazish</dt>
        <dd className="mt-1 flex flex-wrap items-center gap-2 text-sm text-mz-text">
          <Badge tone={delivery.tone}>{delivery.label}</Badge>
          {order.type === "DELIVERY" ? (
            <span>
              {courier === undefined ? "Kuryer ma’lumoti mavjud emas"
                : courier === null ? "Kuryer biriktirilmagan"
                  : [courier.firstName, courier.lastName].filter(Boolean).join(" ")}
            </span>
          ) : null}
        </dd>
      </div>
      <div className="min-w-0 bg-mz-surface px-3 py-2">
        <dt className="text-xs font-semibold text-mz-text-muted">To‘lov</dt>
        <dd className="mt-1 flex flex-wrap items-center gap-2 text-sm text-mz-text">
          <Badge tone={paymentStatusTone(order.paymentStatus)}>
            {paymentStatusLabels[order.paymentStatus]}
          </Badge>
          <span>{formatMoney(order.total)} · buyurtma summasi</span>
        </dd>
      </div>
      <div className="min-w-0 bg-mz-surface px-3 py-2 sm:col-span-2">
        <dt className="text-xs font-semibold text-mz-text-muted">Chek va chop</dt>
        <dd className="mt-1 text-sm text-mz-text">
          {order.receipts?.length ? (
            <ul className="divide-y divide-mz-border">
              {order.receipts.map((receipt) => {
                const print = receiptPrintState(receipt);
                return (
                  <li className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 py-1" key={receipt.id}>
                    <span className="break-words">{orderDocumentLabel(receipt.documentType)} {receipt.receiptNumber}</span>
                    <Badge tone={print.tone}>{print.label}</Badge>
                    {print.note ? <span className="text-xs text-mz-text-muted">{print.note}</span> : null}
                    {canSeeReceipt ? (
                      <ButtonLink aria-label={`Chekni ochish: ${receipt.receiptNumber}`} className="ml-auto" href={`/admin/receipts/${encodeURIComponent(receipt.id)}/preview`} size="sm" variant="ghost">
                        Ochish
                      </ButtonLink>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : order.receipts ? "Chek hali yo‘q" : "Chek ma’lumoti mavjud emas"}
        </dd>
      </div>
    </dl>
  );
}
