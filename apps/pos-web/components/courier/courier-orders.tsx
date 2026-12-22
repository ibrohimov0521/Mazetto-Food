"use client";

import { SearchInput } from "../ui/search-input";

import { StaffSelect } from "../staff/staff-select";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Banknote,
  Check,
  ChevronDown,
  ChevronUp,
  Clock3,
  History,
  MapPin,
  Navigation,
  PackageCheck,
  Phone,
  Truck,
  X,
} from "lucide-react";
import { isRecordList } from "../../lib/staff-read-shape";
import { SessionExpiredError } from "../../lib/api";
import { courierFetch } from "./courier-fetch";
import { getIdempotencyIntent } from "../../lib/idempotency-intent.mjs";
import { mutationOutcomeUnknown, reconcileMutation } from "../../lib/reconcile-mutation.mjs";
import { useStaffRealtime } from "../../lib/use-staff-realtime";
import { canOpenOwnStaffShift, hasPermission } from "../../lib/auth";
import {
  formatMoney,
  orderStatusLabels,
  type OrderStatus,
} from "../../lib/order-display";
import { useAuth } from "../auth/auth-provider";
import { StaffDialog, StaffEmpty, StaffNotice, StaffSync } from "../staff/staff-shell";
import styles from "../staff/staff.module.css";
import { CourierLocationSharing, type CourierGpsState } from "./courier-location-sharing";
import { CourierRouteMap, courierRouteHash, enterCourierRouteView, type RouteOrder } from "./courier-route-map";

type DeliveryPoint = {
  lat?: number;
  lng?: number;
  latitude?: number;
  longitude?: number;
  lon?: number;
  label?: string;
  address?: string;
};
type CourierStatusHistoryEntry = {
  id: string;
  toStatus: OrderStatus;
  reason?: string | null;
  createdAt: string;
  changedByEmployee?: {
    firstName: string;
    lastName?: string | null;
    employeeCode?: string | null;
  } | null;
  changedByUser?: {
    displayName?: string | null;
    email?: string | null;
  } | null;
};
type CourierOrder = {
  id: string;
  status: OrderStatus;
  deliveryAddress?: string | null;
  deliveryLocation?: DeliveryPoint | null;
  notes?: string | null;
  createdAt: string;
  customer?: { name: string; phone: string } | null;
  branch?: { name: string; address?: string | null } | null;
  /*
   * Filialdan mijozgacha TO'G'RI CHIZIQ masofasi, kilometrda. Serverdan
   * keladi (Haversine). Haqiqiy yo'l undan uzunroq — bu raqam "qaysi
   * buyurtma yaqinroq" degan tartib uchun, aniq masofa uchun emas.
   */
  distanceKm?: number | null;
  order?: {
    orderNumber: string;
    displayOrderNumber?: string | null;
    status: OrderStatus;
    version?: number;
    servedById?: string | null;
    awaitingKitchenHandoff?: boolean;
    total: string;
    /*
     * Buyurtma allaqachon to'langanmi. Server buni har doim qaytaradi
     * (`include: { order: ... }` skalyar maydonlarni beradi), lekin ilgari
     * bu tipda e'lon qilinmagani uchun kuryer kartasida KO'RSATILMASDI —
     * kuryer eshik oldida pul olish kerakmi-yo'qmi bilmasdi.
     */
    paymentStatus?: "PENDING" | "PAID" | "SUCCESS" | "FAILED" | "REFUNDED";
    outstandingAmount?: string;
    items: {
      id: string;
      productName: string;
      quantity: string;
      totalPrice: string;
    }[];
    statusHistory?: CourierStatusHistoryEntry[];
  } | null;
};
/*
 * Mijozdan hali qancha to‘lov olinishi kerak.
 *
 * Server pul yozuvini faqat `outstanding > 0` bo'lganda yaratadi
 * (`customer-courier.service.ts`), ya'ni onlayn to'langan buyurtma
 * kuryer kassasiga tushmaydi. Bu funksiya shu qarorni EKRANDA ham
 * ko'rsatish uchun: kuryer qancha pul olishini oldindan biladi.
 */
const paymentDue = (order: CourierOrder) => {
  if (!order.order) return 0;
  if (order.order.outstandingAmount !== undefined) {
    return Math.max(0, Number(order.order.outstandingAmount) || 0);
  }
  return ["PAID", "SUCCESS"].includes(order.order.paymentStatus ?? "")
    ? 0
    : Number(order.order.total) || 0;
};
const needsCollection = (order: CourierOrder) => paymentDue(order) > 0;
type CourierTender = "CASH" | "CARD";
type DeliveryAction = "SERVED" | "COMPLETED" | "CANCELLED";
type CourierShift = {
  id: string;
  shiftNumber: number;
  currentCash?: string;
  status: "OPEN" | "CLOSED";
  openedAt: string;
};
type TransferReceiver = {
  shiftId: string;
  firstName: string;
  lastName?: string | null;
  employeeCode?: string | null;
};
function historyActor(entry: CourierStatusHistoryEntry): string {
  const employee = entry.changedByEmployee;
  if (employee) {
    return [employee.firstName, employee.lastName].filter(Boolean).join(" ");
  }
  return (
    entry.changedByUser?.displayName || entry.changedByUser?.email || "Tizim"
  );
}

const readyForDelivery = (order: CourierOrder) =>
  ["READY", "SERVED"].includes(order.order?.status ?? order.status);
const courierPageSize = 50;
const courierHistoryStatuses = ["SERVED", "COMPLETED", "CANCELLED"] as const;

export function CourierOrdersPage() {
  const { user, session } = useAuth();
  const canOpenShift = canOpenOwnStaffShift(user);
  const [orders, setOrders] = useState<CourierOrder[]>([]);
  const routeScope = user?.employeeId && user.branchId
    ? [user.id,user.employeeId,user.branchId].join(":") : "";
  const [allowedRouteScope, setAllowedRouteScope] = useState("");
  const [localMapFix, setLocalMapFix] = useState<CourierGpsState>(null);
  const [routeGpsDenied, setRouteGpsDenied] = useState(false);
  const [routeVisible, setRouteVisible] = useState(false);
  const [selectedRouteOrder, setSelectedRouteOrder] = useState<string | null>(null);
  const navigationEnabled = routeScope !== "" && allowedRouteScope === routeScope;
  const canNavigate = hasPermission(user,"COURIER_DELIVERY_UPDATE");
  const routeAutoOpened = useRef("");
  const routeRequest = useRef<AbortController | null>(null);
  const [assignedRouteOrders, setAssignedRouteOrders] = useState<CourierOrder[]>([]);
  const [routeOrdersCurrent, setRouteOrdersCurrent] = useState(false);
  useEffect(() => {
    setAllowedRouteScope("");
    setRouteVisible(false);
    setSelectedRouteOrder(null);
    routeAutoOpened.current = "";
    if (!routeScope || !canNavigate) return;
    const controller = new AbortController();
    void courierFetch<{enabled:boolean}>("/courier/navigation/access", {
      cache:"no-store", signal: controller.signal, timeoutMs: 8000,
    }).then((payload)=>{
      if (payload.enabled && !controller.signal.aborted) setAllowedRouteScope(routeScope);
    }).catch(()=>{});
    return () => controller.abort();
  }, [routeScope,canNavigate]);
  const openRoute = useCallback((orderId: string | null = null) => {
    enterCourierRouteView();
    if (orderId !== null) setSelectedRouteOrder(orderId);
    setRouteVisible(true);
  }, []);
  const closeRoute = useCallback(() => {
    if (window.location.hash === courierRouteHash)
      window.history.replaceState(null,"",window.location.pathname+window.location.search);
    setRouteVisible(false);
  }, []);
  useEffect(() => {
    const handleBack = () => setRouteVisible(window.location.hash === courierRouteHash);
    window.addEventListener("popstate",handleBack);
    return () => window.removeEventListener("popstate",handleBack);
  }, []);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [statusCheck, setStatusCheck] = useState(false);
  const [eligibilityRevision, setEligibilityRevision] = useState(0);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [filter, setFilter] = useState<"all" | "ready" | "waiting">("all");
  const [page, setPage] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [query, setQuery] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyOrders, setHistoryOrders] = useState<CourierOrder[]>([]);
  const [historyStatus, setHistoryStatus] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [courierShift, setCourierShift] = useState<CourierShift | null>(null);
  const [transferAmount, setTransferAmount] = useState("");
  const [transferReceiverId, setTransferReceiverId] = useState("");
  const [transferReceivers, setTransferReceivers] = useState<
    TransferReceiver[]
  >([]);
  const [shiftBusy, setShiftBusy] = useState(false);
  const [shiftError, setShiftError] = useState("");
  const [cashPanelOpen, setCashPanelOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<{
    order: CourierOrder;
    status: DeliveryAction;
    fromRoute?: boolean;
  } | null>(null);
  const [chosenTender, setChosenTender] = useState<CourierTender | "">("");
  const [tenderOptions, setTenderOptions] = useState<CourierTender[] | null>(null);
  const [tenderError, setTenderError] = useState("");
  const [tenderRetry, setTenderRetry] = useState(0);
  const request = useRef<AbortController | null>(null);
  const version = useRef(0);
  const actionLock = useRef(false);
  const statusIdempotency = useRef<{ fingerprint: string; key: string } | null>(null);
  const routeTargetChanged = Boolean(confirmation?.fromRoute && (!routeOrdersCurrent ||
    !assignedRouteOrders.some(order => order.id === confirmation.order.id &&
      order.order?.version === confirmation.order.order?.version)));
  const transferIdempotency = useRef<{
    fingerprint: string;
    key: string;
  } | null>(null);
  const canUpdate = hasPermission(user, "COURIER_DELIVERY_UPDATE");
  const collectionOrderId = confirmation?.status === "COMPLETED" &&
    needsCollection(confirmation.order) ? confirmation.order.id : null;
  const canConfirmCollection = Boolean(
    courierShift?.status === "OPEN" && chosenTender && tenderOptions?.includes(chosenTender),
  );

  useEffect(() => {
    if (!collectionOrderId) return;
    const controller = new AbortController();
    void courierFetch<{ code: CourierTender }[]>("/courier/payment-methods", {
      cache: "no-store",
      signal: controller.signal,
    }).then((methods) => {
      if (controller.signal.aborted) return;
      const enabled = new Set(methods.map(({ code }) => code));
      setTenderOptions((["CASH", "CARD"] as const).filter((code) => enabled.has(code)));
    }).catch(() => {
      if (!controller.signal.aborted) setTenderError("To‘lov turlarini yuklab bo‘lmadi.");
    });
    return () => controller.abort();
  }, [collectionOrderId, tenderRetry]);
  const availableCash = Math.max(0, Number(courierShift?.currentCash ?? 0));
  const parsedTransferAmount = Number(transferAmount);
  const validTransferAmount =
    transferAmount.trim() !== "" &&
    Number.isFinite(parsedTransferAmount) &&
    parsedTransferAmount > 0 &&
    parsedTransferAmount <= availableCash;

  const loadCourierShift = useCallback(async () => {
    try {
      setCourierShift(
        await courierFetch<CourierShift | null>("/cash-register/courier-shift", {
          cache: "no-store",
          timeoutMs: 12000,
        }),
      );
      setShiftError("");
    } catch (caught) {
      setShiftError(
        caught instanceof Error ? caught.message : "Xodim kassasi yuklanmadi",
      );
    }
  }, []);

  const loadTransferReceivers = useCallback(async () => {
    try {
      const receivers = await courierFetch<TransferReceiver[]>(
        "/cash-register/transfers/receivers",
        { cache: "no-store", timeoutMs: 12000 },
      );
      setTransferReceivers(receivers);
      setTransferReceiverId((current) =>
        receivers.some((receiver) => receiver.shiftId === current)
          ? current
          : "",
      );
    } catch (caught) {
      setShiftError(
        caught instanceof Error
          ? caught.message
          : "Kassirlar ro'yxati yuklanmadi",
      );
    }
  }, []);

  useEffect(() => {
    if (courierShift && cashPanelOpen) void loadTransferReceivers();
  }, [courierShift?.id, cashPanelOpen, loadTransferReceivers]);

  const load = useCallback(async (force = false): Promise<boolean> => {
    if (!force && (request.current || actionLock.current)) return false;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const current = ++version.current;
    setRefreshing(true);
    try {
      const params = new URLSearchParams({
        limit: String(courierPageSize + 1),
        offset: String(page * courierPageSize),
      });
      if (filter !== "all") params.set("queue", filter);
      if (query.trim()) params.set("search", query.trim());
      const data = await courierFetch<CourierOrder[]>(
        `/courier/orders?${params.toString()}`,
        {
          cache: "no-store",
          signal: controller.signal, timeoutMs: 12000,
        },
      );
      if (current !== version.current) return false;
      if (!isCourierOrderList(data)) {
        throw new Error("Kuryer buyurtmalari to'liq kelmadi. Yangilab ko'ring.");
      }
      setOrders(data.slice(0, courierPageSize));
      setHasNextPage(data.length > courierPageSize);
      setUpdatedAt(new Date());
      setError("");
      return true;
    } catch (caught) {
      if (current !== version.current || caught instanceof SessionExpiredError)
        return false;
      setError(
        caught instanceof Error ? caught.message : "Buyurtmalar yuklanmadi.",
      );
      return false;
    } finally {
      if (request.current === controller) request.current = null;
      if (current === version.current) {
        setIsLoading(false);
        setRefreshing(false);
      }
    }
  }, [filter, page, query]);

  // The map belongs to the courier, not to the currently filtered queue page.
  const loadRouteOrders = useCallback(async (force = false) => {
    if (!navigationEnabled || !user?.employeeId || (!force && (routeRequest.current || actionLock.current))) return;
    routeRequest.current?.abort();
    const controller = new AbortController();
    routeRequest.current = controller;
    try {
      const data = await courierFetch<CourierOrder[]>("/courier/orders?status=SERVED&limit=100&offset=0", {
        cache: "no-store", signal: controller.signal, timeoutMs: 12000,
      });
      if (controller.signal.aborted) return;
      if (!isCourierOrderList(data)) throw new Error("invalid route orders");
      const assigned = data.filter(order => (order.order?.status ?? order.status) === "SERVED" &&
        order.order?.servedById === user.employeeId);
      setAssignedRouteOrders(assigned);
      setSelectedRouteOrder(id => id !== null && assigned.some(order => order.id === id) ? id : null);
      setRouteOrdersCurrent(true);
    } catch {
      if (!controller.signal.aborted) setRouteOrdersCurrent(false);
    } finally {
      if (routeRequest.current === controller) routeRequest.current = null;
    }
  }, [navigationEnabled, user?.employeeId]);

  useEffect(() => {
    setAssignedRouteOrders([]);
    setRouteOrdersCurrent(false);
    if (!navigationEnabled) return;
    const refresh = () => { if (document.visibilityState === "visible") void loadRouteOrders(); };
    refresh();
    const timer = window.setInterval(refresh, 12000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
      routeRequest.current?.abort();
      routeRequest.current = null;
    };
  }, [loadRouteOrders, navigationEnabled, routeScope]);

  const realtimeState = useStaffRealtime({
    accessToken: session?.tokens.accessToken,
    cursorScope: `${user?.id ?? "staff"}:courier`,
    onEvent: () => { void loadRouteOrders(); return load(); },
  });

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError("");
    const params = new URLSearchParams({ limit: "100", offset: "0" });
    if (historyStatus) params.set("status", historyStatus);
    if (historySearch.trim()) params.set("search", historySearch.trim());
    try {
      const data = await courierFetch<CourierOrder[]>(
        `/courier/orders/history?${params.toString()}`,
        {
          cache: "no-store",
          timeoutMs: 12000,
        },
      );
      if (!isCourierOrderList(data)) {
        throw new Error("Kuryer buyurtmalari to'liq kelmadi. Yangilab ko'ring.");
      }
      setHistoryOrders(data);
    } catch (caught) {
      setHistoryError(
        caught instanceof Error ? caught.message : "Tarix yuklanmadi.",
      );
    } finally {
      setHistoryLoading(false);
    }
  }, [historySearch, historyStatus]);

  useEffect(() => {
    if (historyOpen) void loadHistory();
  }, [historyOpen, loadHistory]);

  useEffect(() => { void loadCourierShift(); }, [loadCourierShift]);

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 220);
    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = window.setInterval(refresh, 12000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      version.current++;
      request.current?.abort();
      request.current = null;
    };
  }, [load]);

  const visible = useMemo(() => {
    /*
     * Tartib: qo'lda olingan buyurtma tepada, keyin olishga tayyorlari,
     * keyin yaqinlari, oxirida oshxonada kutayotganlari.
     *
     * Ilgari server tartibi (faqat `createdAt`) saqlanardi va tayyor
     * buyurtma hali tayyorlanmagani bilan aralashib ketardi — kuryer
     * butun ro'yxatni ko'zdan kechirishga majbur bo'lardi.
     */
    const rank = (order: CourierOrder) => {
      const status = order.order?.status ?? order.status;
      if (status === "SERVED") return 0;
      if (readyForDelivery(order)) return 1;
      return 2;
    };
    return [...orders].sort((left, right) => {
      const byRank = rank(left) - rank(right);
      if (byRank !== 0) return byRank;
      const leftDistance = left.distanceKm ?? Number.POSITIVE_INFINITY;
      const rightDistance = right.distanceKm ?? Number.POSITIVE_INFINITY;
      if (leftDistance !== rightDistance) return leftDistance - rightDistance;
      return left.createdAt.localeCompare(right.createdAt);
    });
  }, [orders]);

  const routeOrders = useMemo<RouteOrder[]>(()=>assignedRouteOrders.map((order)=>{
      const point=resolvePoint(order.deliveryLocation);
      return {
        id:order.id,
        number:order.order?.displayOrderNumber ?? order.order?.orderNumber ?? "Buyurtma",
        address:order.deliveryAddress ?? point?.label ?? point?.address ?? "",
        phone:order.customer?.phone ?? null,
        due:paymentDue(order),
        point:point ? [point.lat,point.lng] : null,
      };
    }),[assignedRouteOrders]);
  useEffect(()=>{
    if (!navigationEnabled || !routeOrders.length || routeAutoOpened.current === routeScope) return;
    routeAutoOpened.current = routeScope;
    openRoute();
  },[navigationEnabled,routeOrders.length,routeScope,openRoute]);

  const historyVisible = useMemo(() => {
    const term = historySearch.trim().toLocaleLowerCase();
    return historyOrders.filter((order) => {
      const status = order.order?.status ?? order.status;
      if (historyStatus && status !== historyStatus) return false;
      return (
        !term ||
        [
          order.deliveryAddress,
          order.customer?.name,
          order.customer?.phone,
          order.order?.displayOrderNumber,
          order.order?.orderNumber,
        ].some((value) => value?.toLocaleLowerCase().includes(term))
      );
    });
  }, [historyOrders, historySearch, historyStatus]);

  async function updateStatus() {
    if (!confirmation || actionLock.current || !canUpdate || routeTargetChanged) return;
    if (collectionOrderId && !canConfirmCollection) return;
    actionLock.current = true;
    version.current++;
    request.current?.abort();
    routeRequest.current?.abort();
    const { order, status } = confirmation;
    setBusyOrderId(order.id);
    setError("");
    const body = JSON.stringify({
      status,
      ...(order.order?.version !== undefined
        ? { expectedVersion: order.order.version }
        : {}),
      ...(status === "COMPLETED" && needsCollection(order)
        ? { shiftId: courierShift?.id, paymentMethodCode: chosenTender, amount: paymentDue(order) }
        : {}),
    });
    const path = `/courier/orders/${order.id}/status`;
    const intent = getIdempotencyIntent(statusIdempotency.current, JSON.stringify([path, body]), "courier-status");
    statusIdempotency.current = intent;
    try {
      await reconcileMutation(
        () => courierFetch(path, {
          method: "PATCH",
          headers: { "Idempotency-Key": intent.key },
          body,
          timeoutMs: 12000,
        }),
        mutationOutcomeUnknown,
        () => setStatusCheck(true),
      );
      statusIdempotency.current = null;
      if (status !== "SERVED") {
        setOrders((current) => current.filter((item) => item.id !== order.id));
        setAssignedRouteOrders((current) => current.filter((item) => item.id !== order.id));
        setSelectedRouteOrder((current) => current === order.id ? null : current);
      }
      setConfirmation(null);
      if (status === "SERVED" && navigationEnabled) {
        routeAutoOpened.current = routeScope;
        openRoute(order.id);
      }
      await Promise.all([load(true), loadRouteOrders(true)]);
      await loadCourierShift();
    } catch (caught) {
      await Promise.all([load(true), loadRouteOrders(true)]);
      if (caught instanceof SessionExpiredError) return;
      setError(mutationOutcomeUnknown(caught)
        ? "Natija tasdiqlanmadi. Buyurtma holatini tekshiring yoki shu amalni qayta urinib ko'ring."
        : caught instanceof Error ? caught.message : "Holatni o'zgartirib bo'lmadi.");
    } finally {
      setEligibilityRevision((revision) => revision + 1);
      setStatusCheck(false);
      actionLock.current = false;
      setBusyOrderId(null);
    }
  }

  async function openCourierShift() {
    if (!canOpenShift || shiftBusy) return;
    setShiftBusy(true);
    setShiftError("");
    try {
      const opened = await courierFetch<CourierShift>(
        "/cash-register/courier-shift/open",
        {
          method: "POST",
          body: JSON.stringify({ openingBalance: 0 }),
          timeoutMs: 15000,
        },
      );
      setCourierShift(opened);
    } catch (caught) {
      setShiftError(
        caught instanceof Error ? caught.message : "Xodim smenasi ochilmadi",
      );
    } finally {
      setShiftBusy(false);
    }
  }

  async function transferCash() {
    if (
      !courierShift ||
      !validTransferAmount ||
      !transferReceiverId ||
      shiftBusy
    )
      return;
    setShiftBusy(true);
    setShiftError("");
    try {
      const fingerprint = `${courierShift.id}:${transferReceiverId}:${parsedTransferAmount}`;
      transferIdempotency.current = getIdempotencyIntent(
        transferIdempotency.current,
        fingerprint,
        "courier-cash-transfer",
      );
      await courierFetch("/cash-register/courier-shift/transfers", {
        method: "POST",
        headers: {
          "Idempotency-Key": transferIdempotency.current.key,
        },
        body: JSON.stringify({
          amount: parsedTransferAmount,
          toShiftId: transferReceiverId,
          reason: "Kassirga topshirish",
        }),
        timeoutMs: 15000,
      });
      transferIdempotency.current = null;
      setTransferAmount("");
      await loadCourierShift();
    } catch (caught) {
      setShiftError(
        caught instanceof Error ? caught.message : "Naqd topshirilmadi",
      );
    } finally {
      setShiftBusy(false);
    }
  }

  return (
    <div
      className={`${styles.content} ${styles.narrowContent} ${styles.courierContent}`}
    >
      {navigationEnabled && routeVisible && <CourierRouteMap orders={routeOrders} close={closeRoute} localFix={localMapFix} gpsDenied={routeGpsDenied}
        selectedOrderId={selectedRouteOrder} selectOrder={setSelectedRouteOrder}
        busy={!!busyOrderId || !routeOrdersCurrent} handover={(id)=>{
          const order=assignedRouteOrders.find((item)=>item.id===id);
          if (!order || !canUpdate || !routeOrdersCurrent || actionLock.current ||
              (order.order?.status ?? order.status)!=="SERVED" ||
              order.order?.servedById!==user?.employeeId) return;
          setError("");
          setChosenTender("");
          setTenderOptions(null);
          setTenderError("");
          setConfirmation({order,status:"COMPLETED",fromRoute:true});
        }}/>}
      <div className={`${styles.overview} ${styles.opsOverview} ${styles.courierOverview}`}>
        <h2 className={styles.pageHeading}>Yetkazib berishlar</h2>
        <div className={styles.inlineActions}>
          {navigationEnabled && !!routeOrders.length &&
            <button type="button" className={styles.iconButton} onClick={() => openRoute()} aria-label="Yetkazish marshrutini ochish" title="Marshrut"><Navigation size={19}/></button>}
          <button
            className={styles.button}
            onClick={() => setHistoryOpen(true)}
            type="button"
          >
            <History size={17} />
            Tarix
          </button>
          <a className={styles.button} href="#courier-cash">
            <Banknote size={17} aria-hidden="true" />
            Kassa
          </a>
          <StaffSync
            updatedAt={updatedAt}
            connectionState={realtimeState}
            error={!!error}
            refreshing={refreshing || !!busyOrderId}
            onRefresh={() => void load()}
          />
        </div>
      </div>
      <CourierLocationSharing user={user} eligibilityRevision={eligibilityRevision} onMapFix={setLocalMapFix} onPermissionDenied={setRouteGpsDenied} />
      <div className={`${styles.toolbar} ${styles.courierQueueTools}`}>
        <div className={styles.segments} aria-label="Yetkazish holati">
          {([
            ["all", "Barchasi"],
            ["ready", "Tayyor"],
            ["waiting", "Oshxonada"],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              className={styles.segment}
              aria-pressed={filter === id}
              disabled={!!busyOrderId}
              onClick={() => {
                if (id === filter) return;
                setIsLoading(true);
                setOrders([]);
                setHasNextPage(false);
                setFilter(id);
                setPage(0);
              }}
              type="button"
            >
              {label}
            </button>
          ))}
        </div>
        <SearchInput
          className="md:max-w-[330px]"
          aria-label="Buyurtma, mijoz yoki manzil qidirish"
          placeholder="Buyurtma, mijoz yoki manzil"
          value={query}
          disabled={!!busyOrderId}
          onChange={(event) => {
            const next = event.target.value;
            if (next === query) return;
            setIsLoading(true);
            setOrders([]);
            setHasNextPage(false);
            setQuery(next);
            setPage(0);
          }}
        />
      </div>
      {statusCheck && <p className={styles.muted} role="status">Natija tekshirilmoqda…</p>}
      {error ? <StaffNotice label="Yetkazish navbatida xato" detail={error} busy={refreshing || !!busyOrderId} onRetry={() => void load()} /> : null}
      {isLoading ? (
        <div
          className={styles.deliveryGrid}
          aria-label="Buyurtmalar yuklanmoqda"
        >
          <div className={styles.skeleton} />
          <div className={styles.skeleton} />
        </div>
      ) : visible.length ? (
        <section
          className={styles.deliveryGrid}
          aria-label="Yetkazish buyurtmalari"
        >
          {visible.map((order) => (
            <CourierOrderCard
              key={order.id}
              order={order}
              busy={!!busyOrderId}
              canUpdate={canUpdate}
              onRoute={navigationEnabled && routeOrders.some(row=>row.id===order.id) ? () => openRoute(order.id) : undefined}
              onStatus={(status) => {
                setError("");
                setChosenTender("");
                setTenderOptions(null);
                setTenderError("");
                setConfirmation({ order, status });
              }}
            />
          ))}
        </section>
      ) : (
        <StaffEmpty
          title={
            query.trim() || filter !== "all" ? "Mos buyurtma topilmadi" : "Hozircha yetkazish yo'q"
          }
        >
          {query.trim() || filter !== "all"
            ? "Boshqa manzil, holat yoki buyurtma raqamini tekshiring."
            : "Yangi buyurtmalar shu yerda ko'rinadi."}
        </StaffEmpty>
      )}
      {(page > 0 || hasNextPage) && (
        <nav className={styles.toolbar} aria-label="Buyurtmalar sahifalari">
          <button type="button" className={styles.button} disabled={page === 0 || isLoading || !!busyOrderId}
            onClick={() => { setIsLoading(true); setOrders([]); setPage((current) => current - 1); }}>Oldingi</button>
          <span className={styles.muted}>Sahifa {page + 1}</span>
          <button type="button" className={styles.button} disabled={!hasNextPage || isLoading || !!busyOrderId}
            onClick={() => { setIsLoading(true); setOrders([]); setPage((current) => current + 1); }}>Keyingi</button>
        </nav>
      )}
      <section className={styles.courierCashPanel} id="courier-cash" aria-label="Xodim kassasi">
        <div className={styles.courierCashSummary}>
          <div>
            <span>Xodim kassasi</span>
            <strong>
              {courierShift
                ? formatMoney(courierShift.currentCash ?? 0)
                : "Smena ochilmagan"}
            </strong>
            <small>
              {courierShift
                ? `Smena #${courierShift.shiftNumber}`
                : "Yetkazilgan naqdlar shu yerda yuritiladi"}
            </small>
          </div>
          {courierShift ? (
            <button
              aria-expanded={cashPanelOpen}
              className={styles.button}
              onClick={() => setCashPanelOpen((current) => !current)}
              type="button"
            >
              {cashPanelOpen ? (
                <ChevronUp size={17} />
              ) : (
                <ChevronDown size={17} />
              )}
              {cashPanelOpen ? "Yig'ish" : "Kassani boshqarish"}
            </button>
          ) : canOpenShift ? (
            <button
              className={styles.primary}
              disabled={shiftBusy}
              onClick={() => void openCourierShift()}
              type="button"
            >
              Smenani ochish
            </button>
          ) : null}
        </div>
        {courierShift && cashPanelOpen ? (
          <div className={styles.courierCashControls}>
            <StaffSelect
              className={styles.input}
              aria-label="Pulni qabul qiladigan kassir"
              value={transferReceiverId}
              onChange={(event) => setTransferReceiverId(event.target.value)}
            >
              <option value="">Kassirni tanlang</option>
              {transferReceivers.map((receiver) => (
                <option key={receiver.shiftId} value={receiver.shiftId}>
                  {[receiver.firstName, receiver.lastName]
                    .filter(Boolean)
                    .join(" ")}
                  {receiver.employeeCode ? ` (${receiver.employeeCode})` : ""}
                </option>
              ))}
            </StaffSelect>
            <input
              className={styles.input}
              inputMode="decimal"
              type="number"
              min="0.01"
              max={availableCash}
              step="0.01"
              placeholder="Topshiriladigan summa"
              aria-label="Kassirga topshiriladigan summa"
              value={transferAmount}
              onChange={(event) => setTransferAmount(event.target.value)}
            />
            <button
              className={styles.primary}
              disabled={
                shiftBusy || !validTransferAmount || !transferReceiverId
              }
              onClick={() => void transferCash()}
              type="button"
            >
              Kassirga topshirish
            </button>
          </div>
        ) : null}
        {courierShift &&
        cashPanelOpen &&
        !transferReceivers.length &&
        !shiftError ? (
          <p className={styles.muted}>
            Pul topshirish uchun kassirning ochiq smenasi kerak.
          </p>
        ) : null}
        {shiftError && (
          <p className={styles.error} role="alert">
            {shiftError}
          </p>
        )}
      </section>
      {historyOpen && (
        <StaffDialog
          title="Smenadagi yetkazish tarixi"
          busy={historyLoading}
          onClose={() => setHistoryOpen(false)}
        >
          <div className={styles.historyControls}>
            <SearchInput
              aria-label="Tarixdan qidirish"
              placeholder="Buyurtma, mijoz yoki manzil"
              value={historySearch}
              onChange={(event) => setHistorySearch(event.target.value)}
            />
            <StaffSelect
              className={styles.historySelect}
              aria-label="Yetkazish holati"
              value={historyStatus}
              onChange={(event) => setHistoryStatus(event.target.value)}
            >
              <option value="">Barcha holatlar</option>
              {courierHistoryStatuses.map((status) => (
                <option key={status} value={status}>
                  {status === "SERVED"
                    ? "Kuryer yo'lda"
                    : orderStatusLabels[status]}
                </option>
              ))}
            </StaffSelect>
            <button
              className={styles.button}
              onClick={() => void loadHistory()}
              disabled={historyLoading}
              type="button"
            >
              Yangilash
            </button>
          </div>
          {historyError && (
            <div className={styles.error} role="alert">
              {historyError}
            </div>
          )}
          <div className={styles.historyList}>
            {historyLoading ? (
              <div className={styles.skeleton} />
            ) : historyVisible.length ? (
              historyVisible.map((order) => {
                const status = order.order?.status ?? order.status;
                return (
                  <article className={styles.historyOrder} key={order.id}>
                    <div>
                      <strong>
                        #
                        {order.order?.displayOrderNumber ??
                          order.order?.orderNumber}
                      </strong>
                      <span className={styles.muted}>
                        {order.customer?.name ?? "Mijoz"} ·{" "}
                        {formatMoney(order.order?.total)}
                      </span>
                      {order.order?.statusHistory?.length ? (
                        <details className={styles.deliveryDetails}>
                          <summary>
                            <Clock3 size={14} /> Statuslar tarixi
                          </summary>
                          <ul className={styles.itemList}>
                            {order.order.statusHistory.map((entry) => (
                              <li key={entry.id}>
                                <span>
                                  {orderStatusLabels[entry.toStatus] ??
                                    entry.toStatus}
                                </span>
                                <span className={styles.muted}>
                                  {historyActor(entry)} ·{" "}
                                  {new Date(entry.createdAt).toLocaleTimeString(
                                    "uz-UZ",
                                    {
                                      hour: "2-digit",
                                      minute: "2-digit",
                                      timeZone: "Asia/Tashkent",
                                    },
                                  )}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </details>
                      ) : null}
                    </div>
                    <span
                      className={styles.badge}
                      data-tone={
                        status === "CANCELLED"
                          ? "late"
                          : status === "COMPLETED"
                            ? "ready"
                            : "waiting"
                      }
                    >
                      {status === "SERVED"
                        ? "Kuryer yo'lda"
                        : orderStatusLabels[status]}
                    </span>
                  </article>
                );
              })
            ) : (
              <StaffEmpty title="Tarix bo'sh">
                Siz olib ketgan buyurtmalar shu yerda saqlanadi.
              </StaffEmpty>
            )}
          </div>
        </StaffDialog>
      )}
      {confirmation && (
        <StaffDialog
          title={
            confirmation.status === "COMPLETED"
              ? "Buyurtma yetkazildimi?"
              : confirmation.status === "SERVED"
                ? "Buyurtmani olib yo'lga chiqdingizmi?"
                : "Buyurtmani bekor qilasizmi?"
          }
          busy={!!busyOrderId}
          onClose={() => {
            setConfirmation(null);
            setError("");
          }}
        >
          <p>
            <strong>
              #
              {confirmation.order.order?.displayOrderNumber ??
                confirmation.order.order?.orderNumber}
            </strong>{" "}
            · {confirmation.order.customer?.name}
          </p>
          {confirmation.status === "COMPLETED" && confirmation.order.deliveryAddress &&
            <p>{confirmation.order.deliveryAddress}</p>}
          <p className={styles.muted}>
            {confirmation.status === "COMPLETED"
              ? "Buyurtma mijozga topshirilganini tasdiqlang."
              : confirmation.status === "SERVED"
                ? "Buyurtmani olganingizni tasdiqlang. Mijozga kuryer yo'lda ekanligi ko'rinadi."
                : "Buyurtma bekor qilinadi va faol ro'yxatdan olinadi."}
          </p>
          {/*
            Yakunlashdan OLDIN pul haqida aniq gap. Kuryer "Tasdiqlash"ni
            bosishdan avval mijozdan qancha naqd olishini yoki hech narsa
            olmasligini ko'radi — ilgari bu ma'lumot ekranda yo'q edi.
          */}
          {confirmation.status === "COMPLETED" ? (
            needsCollection(confirmation.order) ? (
              <fieldset className={styles.choices}>
                <legend className={styles.subheading}>To‘lov turi</legend>
                <strong>Olinadigan to‘lov: {formatMoney(paymentDue(confirmation.order))}</strong>
                {tenderError ? (
                  <p role="alert">{tenderError}{" "}
                    <button className={styles.button} type="button" onClick={() => {
                      setTenderError("");
                      setTenderRetry((value) => value + 1);
                    }}>Qayta urinish</button>
                  </p>
                ) : tenderOptions === null ? (
                  <p role="status">To‘lov turlari yuklanmoqda…</p>
                ) : tenderOptions.length === 0 ? (
                  <p role="alert">Filialda to‘lov turi yoqilmagan.</p>
                ) : tenderOptions.map((code) => (
                  <label key={code} className={styles.choice}>
                    <input type="radio" name="courier-delivery-payment"
                      disabled={!!busyOrderId} checked={chosenTender === code}
                      onChange={() => setChosenTender(code)} />
                    {code === "CASH" ? "Naqd" : "Karta"}
                  </label>
                ))}
                {courierShift?.status !== "OPEN" ? (
                  <p role="alert">To‘lov olishdan oldin smenangizni oching.</p>
                ) : chosenTender === "CARD" ? (
                  <p className={styles.muted}>Terminalda karta to‘lovi o‘tganidan keyin tasdiqlang.</p>
                ) : chosenTender === "CASH" ? (
                  <p className={styles.muted}>Naqd pulni olganingizdan keyin tasdiqlang.</p>
                ) : null}
              </fieldset>
            ) : (
              <p className={styles.muted}>
                Buyurtma allaqachon to'langan. Mijozdan pul olinmaydi.
              </p>
            )
          ) : null}
          {(routeTargetChanged || error) && (
            <div className={styles.error} role="alert">
              {routeTargetChanged ? "Buyurtma holatini tasdiqlab bo‘lmadi. Xaritadan manzilni qayta tanlang." : error}
            </div>
          )}
          <div className={styles.dialogActions} data-keyboard-actions>
            <button
              className={styles.button}
              disabled={!!busyOrderId}
              onClick={() => setConfirmation(null)}
              type="button"
            >
              Ortga
            </button>
            <button
              className={
                confirmation.status === "CANCELLED"
                  ? styles.danger
                  : styles.primary
              }
              data-keyboard-primary
              data-mz-critical-action
              disabled={!!busyOrderId || routeTargetChanged || Boolean(collectionOrderId && !canConfirmCollection)}
              onClick={() => void updateStatus()}
              type="button"
            >
              <Check size={18} />
              {busyOrderId ? "Saqlanmoqda..." : "Tasdiqlash"}
            </button>
          </div>
        </StaffDialog>
      )}
    </div>
  );
}

function CourierOrderCard({
  order,
  busy,
  canUpdate,
  onStatus,
  onRoute,
}: {
  order: CourierOrder;
  busy: boolean;
  canUpdate: boolean;
  onStatus: (status: DeliveryAction) => void;
  onRoute?: (() => void) | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const point = resolvePoint(order.deliveryLocation);
  const status = order.order?.status ?? order.status;
  const isReady = readyForDelivery(order);
  const awaitingHandoff = status === "READY" && order.order?.awaitingKitchenHandoff;
  const collectCash = needsCollection(order);
  const title =
    order.order?.displayOrderNumber ?? order.order?.orderNumber ?? "Buyurtma";
  const destination = point
    ? encodeURIComponent(`${point.lat},${point.lng}`)
    : null;
  return (
    <article className={styles.deliveryCard}>
      <div className={styles.deliveryTop}>
        <div>
          <h3 className={styles.ticketNumber}>#{title}</h3>
          <p className={styles.muted}>
            {new Date(order.createdAt).toLocaleString("uz-UZ", {
              day: "2-digit",
              month: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
              timeZone: "Asia/Tashkent",
            })}{" "}
            · {order.branch?.name ?? "Filial"}
          </p>
        </div>
        <div className={styles.inlineActions}>
          {/*
            To'lov holati buyurtma holatining YONIDA turadi: kuryer kartaga
            bir qarab, pul olish kerakmi-yo'qmi tushunadi. "ready" toni —
            hech narsa qilinmaydi, "waiting" toni — e'tibor talab qiladi.
          */}
          <span
            className={styles.badge}
            data-tone={isReady ? "ready" : "waiting"}
          >
            {status === "SERVED" ? (
              <Truck size={14} />
            ) : isReady ? (
              <PackageCheck size={14} />
            ) : (
              <Clock3 size={14} />
            )}
            {status === "SERVED" ? "Kuryer yo'lda" : orderStatusLabels[status]}
          </span>
        </div>
      </div>
      <div className={styles.deliveryBody}>
        <div className={styles.addressRow}>
          <MapPin className={styles.addressIcon} size={22} />
          <div>
            <h3>
              {order.deliveryAddress ||
                point?.label ||
                point?.address ||
                "Manzil kiritilmagan"}
            </h3>
            <span className={styles.muted}>
              Yetkazish manzili
              {typeof order.distanceKm === "number"
                ? ` · ~${order.distanceKm} km`
                : ""}
            </span>
          </div>
        </div>
        <div className={styles.deliveryQuickActions}>
          <strong>{order.customer?.name ?? "Mijoz"}</strong>
          {order.customer?.phone && (
            <a
              href={`tel:${order.customer.phone}`}
              className={styles.iconButton}
              aria-label={`${order.customer.name}: qo'ng'iroq qilish`}
              title="Mijozga qo'ng'iroq qilish"
            >
              <Phone size={16} />
            </a>
          )}
          {!onRoute && destination && (
            <a
              className={styles.iconButton}
              href={`https://www.google.com/maps/dir/?api=1&destination=${destination}`}
              target="_blank"
              rel="noreferrer"
              aria-label={`#${title} manzilini xaritada ochish`}
              title="Google Maps'da yo'nalish"
            >
              <Navigation size={16} />
            </a>
          )}
        </div>
        {canUpdate && (
          <>
          <p className={styles.deliveryPayment} data-payment-due={collectCash}>
            {collectCash ? <Banknote size={14} /> : <Check size={14} />}{" "}
            {collectCash ? `Olinadigan to‘lov: ${formatMoney(paymentDue(order))}` : "To‘langan. Pul olinmaydi."}
          </p>
          <div className={styles.deliveryFooter}>
            <button
              className={styles.primary}
              data-mz-critical-action
              disabled={busy || !isReady || awaitingHandoff}
              onClick={() => {
                if (status === "SERVED" && onRoute) onRoute();
                else onStatus(status === "SERVED" ? "COMPLETED" : "SERVED");
              }}
              aria-label={status === "SERVED" && onRoute ? `#${title} marshrutini ochish` : undefined}
              type="button"
            >
              {status === "SERVED" ? onRoute ? <Navigation size={18} /> : <Check size={18} /> : <Truck size={18} />}
              {status === "SERVED"
                ? onRoute ? "Marshrutni ochish" : "Topshirish"
                : awaitingHandoff
                  ? "Oshxonadan topshirilishi kutilmoqda"
                  : isReady
                    ? "Yo'lga chiqish"
                    : "Oshxonada tayyorlanmoqda"}
            </button>
          </div>
          </>
        )}
        <button
          className={styles.detailsButton}
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          type="button"
        >
          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          {expanded ? "Yig'ish" : "Batafsil"}
        </button>
        {expanded && (
          <>
            <p className={styles.muted}>
              {order.customer?.phone || "Telefon kiritilmagan"}
            </p>
            {order.notes && <p className={styles.note}>{order.notes}</p>}
            {destination ? (
              <div className={styles.routeLinks}>
                <a
                  className={styles.button}
                  href={`https://yandex.com/maps/?rtext=~${destination}&rtt=auto`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <MapPin size={17} />
                  Yandex Maps
                </a>
              </div>
            ) : (
              <p className={styles.note}>
                Lokatsiya belgilanmagan. Manzilni mijozdan aniqlashtiring.
              </p>
            )}
            {canUpdate && <button type="button" className={styles.button} disabled={busy}
              aria-label={`#${title} buyurtmani bekor qilish`} onClick={() => onStatus("CANCELLED")}>
              <X size={16} aria-hidden="true" /> Buyurtmani bekor qilish
            </button>}
            <details className={styles.deliveryDetails}>
              <summary>
                <ChevronDown size={16} />
                {order.order?.items?.reduce(
                  (sum, item) => sum + Number(item.quantity),
                  0,
                ) ?? 0}{" "}
                ta mahsulot<strong>{formatMoney(order.order?.total)}</strong>
              </summary>
              <ul className={styles.itemList}>
                {order.order?.items?.map((item) => (
                  <li key={item.id}>
                    <span className={styles.itemQuantity}>
                      {Number(item.quantity)}x
                    </span>
                    <span className={styles.itemName}>{item.productName}</span>
                  </li>
                ))}
              </ul>
            </details>
          </>
        )}
      </div>
    </article>
  );
}

function resolvePoint(
  location: DeliveryPoint | null | undefined,
): { lat: number; lng: number; label?: string; address?: string } | null {
  if (!location || typeof location !== "object") return null;
  const rawLat = location.lat ?? location.latitude;
  const rawLng = location.lng ?? location.lon ?? location.longitude;
  if (
    rawLat == null ||
    rawLng == null ||
    String(rawLat).trim() === "" ||
    String(rawLng).trim() === ""
  )
    return null;
  const lat = Number(rawLat),
    lng = Number(rawLng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  )
    return null;
  return {
    lat,
    lng,
    ...(location.label ? { label: location.label } : {}),
    ...(location.address ? { address: location.address } : {}),
  };
}

function isCourierOrderList(data: unknown): boolean {
  return isRecordList(data) && data.every((order) =>
    typeof order.id === "string" && typeof order.createdAt === "string",
  );
}
