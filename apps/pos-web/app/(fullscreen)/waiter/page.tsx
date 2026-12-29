"use client";

import { normalizeMenuSearch, menuSearchIndex, matchesMenuSearch } from "@mazetto/ui/catalog-search";

import { requestSignal } from "../../../lib/request-signal.mjs";


import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChefHat,
  LayoutGrid,
  ReceiptText,
  Trash2,
  Utensils,
} from "lucide-react";
import { PermissionGuard } from "../../../components/auth/permission-guard";
import { useAuth } from "../../../components/auth/auth-provider";
import { hasIssuedReceiptOrPayment, isReceiptCorrectionAdmin } from "../../../lib/issued-receipt-policy";
import {
  StaffDialog,
  StaffShell,
  StaffNotice,
  StaffSync,
} from "../../../components/staff/staff-shell";
import { useStaffRealtime } from "../../../lib/use-staff-realtime";
import styles from "../../../components/staff/staff.module.css";
import { ItemDialog } from "../../../components/waiter/item-dialog";
import { MenuPicker } from "../../../components/waiter/menu-picker";
import {
  OrderPanel,
  type WaiterAction,
} from "../../../components/waiter/order-panel";
import { TableMap } from "../../../components/waiter/table-map";
import {
  activeLines,
  canRequestPayment,
  canSendToKitchen,
  defaultVariant,
  initialModifierQuantities,
  isOrderEditable,
  lineModifierIds,
  lineModifierQuantities,
  lineQuantity,
  lineSubtitle,
  maxGuestCount,
  maxLineQuantity,
  orderLabel,
  totalQuantity,
  type LineDraft,
  type MenuCategory,
  type MenuProduct,
  type OrderLine,
  type TableOrder,
  type WaiterTable,
} from "../../../components/waiter/waiter-model";
import {
  apiFetch,
  ApiRequestError,
  isOfflineQueuedResult,
  SessionExpiredError,
} from "../../../lib/api";
import { formatMoney } from "../../../lib/order-display";
import { readOfflineWaiterSnapshot } from "../../../lib/offline-waiter-bootstrap.mjs";

type PendingTableOrderIntent = {
  signature: string;
  idempotencyKey: string;
  createdAt: number;
  baselineOrderIds: string[];
};

function tableOrderIntentStorageKey(
  actorId: string,
  tableId: string,
  isSupplemental: boolean,
): string {
  return [
    "mazetto",
    "waiter-table-order",
    "v1",
    encodeURIComponent(actorId),
    encodeURIComponent(tableId),
    isSupplemental ? "additional" : "open",
  ].join(":");
}

function readPendingTableOrderIntent(
  storageKey: string,
): PendingTableOrderIntent | null {
  try {
    const value = window.localStorage.getItem(storageKey);
    if (!value) return null;
    const parsed = JSON.parse(value) as Partial<PendingTableOrderIntent>;
    if (
      typeof parsed.signature !== "string" ||
      typeof parsed.idempotencyKey !== "string" ||
      typeof parsed.createdAt !== "number" ||
      !Array.isArray(parsed.baselineOrderIds) ||
      !parsed.baselineOrderIds.every((id) => typeof id === "string")
    ) {
      return null;
    }
    return parsed as PendingTableOrderIntent;
  } catch {
    return null;
  }
}

function savePendingTableOrderIntent(
  storageKey: string,
  intent: PendingTableOrderIntent,
): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(intent));
  } catch {
    // The in-memory key still protects retries for this open app session.
  }
}

function clearPendingTableOrderIntent(storageKey: string): void {
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // Storage can be unavailable in restricted browser contexts.
  }
}

type Confirmation =
  | { kind: "kitchen" }
  | { kind: "payment" }
  | { kind: "remove"; line: OrderLine };

const removeReason = "Ofitsiant qatorni o'chirdi";

export default function WaiterPage() {
  return (
    <PermissionGuard permission="TABLE_VIEW">
      <StaffShell title="Ofitsiant">
        <WaiterFloor />
      </StaffShell>
    </PermissionGuard>
  );
}

function WaiterFloor() {
  const { user, logout, session } = useAuth();
  const [tables, setTables] = useState<WaiterTable[]>([]);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [products, setProducts] = useState<MenuProduct[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);

  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [tableDetail, setTableDetail] = useState<WaiterTable | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [pane, setPane] = useState<"tables" | "menu">("tables");
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("ALL");
  const [guestCount, setGuestCount] = useState(2);
  const [openNote, setOpenNote] = useState("");

  const [addTarget, setAddTarget] = useState<MenuProduct | null>(null);
  const [editTarget, setEditTarget] = useState<OrderLine | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  const [pendingAction, setPendingAction] = useState<WaiterAction | null>(null);
  const [busyLineId, setBusyLineId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const actionLock = useRef(false);
  const itemActionKeys = useRef(new Map<string, string>());
  const tableOrderActionKeys = useRef(
    new Map<string, PendingTableOrderIntent>(),
  );
  const floorRequest = useRef<AbortController | null>(null);
  const floorVersion = useRef(0);
  const detailRequest = useRef<AbortController | null>(null);
  const detailVersion = useRef(0);
  const asideRef = useRef<HTMLElement | null>(null);
  const selectedTableRef = useRef<string | null>(null);
  const branchQuery = user?.branchId
    ? `?branchId=${encodeURIComponent(user.branchId)}`
    : "";

  const loadFloor = useCallback(
    async (includeMenu = true): Promise<boolean> => {
      floorRequest.current?.abort();
      const controller = new AbortController();
      floorRequest.current = controller;
      const version = ++floorVersion.current;
      setIsRefreshing(true);
      try {
        const signal = requestSignal(15000, controller.signal);
        if (window.mazettoDesktop?.api) {
          const snapshot = await apiFetch<unknown>(
            `/realtime/bootstrap${branchQuery}`,
            { cache: "no-store", signal },
          );
          const restored = readOfflineWaiterSnapshot(
            snapshot,
            user?.branchId ?? null,
            includeMenu,
          );
          if (!restored) {
            throw new Error("Filialning oflayn snapshot ma'lumoti topilmadi.");
          }
          if (version !== floorVersion.current) return false;

          setTables(restored.tables as WaiterTable[]);
          if (includeMenu) {
            setCategories(restored.categories as MenuCategory[]);
            setProducts(restored.products as MenuProduct[]);
          }
          setLoadError(null);
          setLastUpdatedAt(new Date(restored.generatedAt));
          return true;
        }

        const [nextTables, menu] = await Promise.all([
          apiFetch<WaiterTable[]>(`/tables${branchQuery}`, {
            cache: "no-store",
            signal,
          }),
          includeMenu
            ? Promise.all([
                apiFetch<MenuCategory[]>(`/menu/categories${branchQuery}`, {
                  signal,
                }),
                apiFetch<MenuProduct[]>(`/menu/products${branchQuery}`, {
                  signal,
                }),
              ])
            : Promise.resolve(null),
        ]);

        if (version !== floorVersion.current) {
          return false;
        }

        setTables(nextTables);
        if (menu) {
          setCategories(menu[0]);
          setProducts(menu[1]);
        }
        setLoadError(null);
        setLastUpdatedAt(new Date());
        return true;
      } catch (caught) {
        if (version !== floorVersion.current) {
          return false;
        }

        if (caught instanceof SessionExpiredError) {
          void logout();
          return false;
        }

        setLoadError(
          caught instanceof Error
            ? caught.message
            : "Zal ma'lumotlarini yuklab bo'lmadi.",
        );
        return false;
      } finally {
        if (floorRequest.current === controller) {
          floorRequest.current = null;
        }

        if (version === floorVersion.current) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [branchQuery, logout, user?.branchId],
  );

  /*
   * `GET /tables` har stolda FAQAT eng yangi ochiq buyurtmani qaytaradi
   * (`take: 1`). `GET /tables/:id` esa barchasini beradi — shuning uchun
   * tanlangan stol alohida yuklanadi va bir nechta ochiq buyurtma bo'lsa
   * ofitsiant ular orasidan tanlaydi.
   */
  const loadTableDetail = useCallback(
    async (tableId: string): Promise<boolean> => {
      detailRequest.current?.abort();
      const controller = new AbortController();
      detailRequest.current = controller;
      const version = ++detailVersion.current;
      try {
        const detail = await apiFetch<WaiterTable>(`/tables/${tableId}`, {
          cache: "no-store",
          signal: requestSignal(15000, controller.signal),
        });

        if (version !== detailVersion.current) {
          return false;
        }

        setTableDetail(detail);
        setDetailError(null);
        return true;
      } catch (caught) {
        if (version !== detailVersion.current) {
          return false;
        }

        if (caught instanceof SessionExpiredError) {
          void logout();
          return false;
        }

        setTableDetail(null);
        setDetailError(
          "Stol tafsilotlari yangilanmadi — ro'yxatdagi ma'lumot ko'rsatilmoqda.",
        );
        return false;
      } finally {
        if (detailRequest.current === controller) {
          detailRequest.current = null;
        }
      }
    },
    [logout],
  );

  useEffect(() => {
    void loadFloor();

    return () => {
      floorVersion.current += 1;
      floorRequest.current?.abort();
      floorRequest.current = null;
    };
  }, [loadFloor]);

  useEffect(() => {
    selectedTableRef.current = selectedTableId;

    if (!selectedTableId) {
      setTableDetail(null);
      setDetailError(null);
      return;
    }

    void loadTableDetail(selectedTableId);

    return () => {
      detailVersion.current += 1;
      detailRequest.current?.abort();
      detailRequest.current = null;
    };
  }, [loadTableDetail, selectedTableId]);

  const realtimeState = useStaffRealtime({
    accessToken: session?.tokens.accessToken,
    branchId: user?.branchId,
    cursorScope: (user?.id ?? "staff") + ":waiter:" + (user?.branchId ?? "all"),
    onEvent: async () => {
      if (actionLock.current) return false;
      if (!(await loadFloor(false))) return false;
      const tableId = selectedTableRef.current;
      return tableId ? loadTableDetail(tableId) : true;
    },
  });

  const selectedTable = useMemo(
    () => tables.find((table) => table.id === selectedTableId) ?? null,
    [selectedTableId, tables],
  );
  const detailMatches = tableDetail?.id === selectedTableId;
  const panelTable = (detailMatches ? tableDetail : selectedTable) ?? null;
  useEffect(() => {
    if (!detailMatches || !tableDetail || !user?.id) return;

    for (const isSupplemental of [false, true]) {
      const storageKey = tableOrderIntentStorageKey(
        user.id,
        tableDetail.id,
        isSupplemental,
      );
      const pending =
        tableOrderActionKeys.current.get(storageKey) ??
        readPendingTableOrderIntent(storageKey);
      if (!pending) continue;

      const completedOrderVisible = tableDetail.orders.some(
        (order) =>
          order.isSupplemental === isSupplemental &&
          !order.pendingSync &&
          !pending.baselineOrderIds.includes(order.id),
      );
      if (completedOrderVisible) {
        tableOrderActionKeys.current.delete(storageKey);
        clearPendingTableOrderIntent(storageKey);
      }
    }
  }, [detailMatches, tableDetail, user?.id]);
  const openOrders = useMemo(() => {
    const source = detailMatches
      ? (tableDetail?.orders ?? [])
      : (selectedTable?.orders ?? []);

    return [...source].sort((left, right) =>
      right.createdAt.localeCompare(left.createdAt),
    );
  }, [detailMatches, selectedTable, tableDetail]);
  const currentOrder: TableOrder | null =
    openOrders.find((order) => order.id === selectedOrderId) ??
    openOrders[0] ??
    null;
  const menuEnabled = Boolean(currentOrder && isOrderEditable(currentOrder));
  const canRemoveCurrentLine = Boolean(
    currentOrder && (!hasIssuedReceiptOrPayment(currentOrder) || isReceiptCorrectionAdmin(user)),
  );
  const productById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products],
  );
  const filteredProducts = useMemo(() => {
    const normalized = normalizeMenuSearch(query);

    return products.filter(
      (product) =>
        (categoryId === "ALL" || product.categoryId === categoryId) &&
        matchesMenuSearch(menuSearchIndex(product), normalized),
    );
  }, [categoryId, products, query]);
  const usedCategories = useMemo(
    () =>
      categories.filter((category) =>
        products.some((product) => product.categoryId === category.id),
      ),
    [categories, products],
  );

  useEffect(() => {
    if (pane === "menu" && !menuEnabled) {
      setPane("tables");
    }
  }, [menuEnabled, pane]);

  useEffect(() => {
    if (window.matchMedia("(max-width: 1023px)").matches) {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
  }, [pane, selectedTableId]);

  const refreshAfterAction = useCallback(async () => {
    await Promise.all([
      loadFloor(false),
      selectedTableId ? loadTableDetail(selectedTableId) : Promise.resolve(),
    ]);
  }, [loadFloor, loadTableDetail, selectedTableId]);

  const runAction = useCallback(
    async (
      kind: WaiterAction,
      request: () => Promise<unknown>,
      fallback: string,
      options?: { lineId?: string; inDialog?: boolean },
    ): Promise<boolean> => {
      if (actionLock.current) {
        return false;
      }

      actionLock.current = true;
      setPendingAction(kind);
      setBusyLineId(options?.lineId ?? null);
      setActionError(null);
      setDialogError(null);
      try {
        const result = await request();
        if (isOfflineQueuedResult(result)) {
          setActionError(
            result.message ??
              "Amal navbatga olindi. Internet qaytganda yuboriladi.",
          );
          // Refresh through the local gateway so queued mutations are projected immediately.
          await refreshAfterAction();
          return true;
        }
        await refreshAfterAction();
        return true;
      } catch (caught) {
        if (caught instanceof SessionExpiredError) {
          void logout();
          return false;
        }

        const message = caught instanceof Error ? caught.message : fallback;

        if (options?.inDialog) {
          setDialogError(message);
        } else {
          setActionError(message);
        }

        return false;
      } finally {
        actionLock.current = false;
        setPendingAction(null);
        setBusyLineId(null);
      }
    },
    [logout, refreshAfterAction],
  );

  function selectTable(tableId: string) {
    setSelectedTableId(tableId);
    setPane("tables");
    setSelectedOrderId(null);
    setActionError(null);
    setOpenNote("");
    setGuestCount(2);
  }

  async function openTable(isSupplemental = false) {
    if (!panelTable) {
      return;
    }

    const note = openNote.trim();
    const payload = {
      guestCount: isSupplemental
        ? (currentOrder?.guestCount ?? guestCount)
        : guestCount,
      ...(isSupplemental ? { isSupplemental: true } : {}),
      ...(note ? { notes: note } : {}),
    };
    const signature = JSON.stringify(payload);
    const intentStorageKey = tableOrderIntentStorageKey(
      user?.id ?? "unknown",
      panelTable.id,
      isSupplemental,
    );
    const pendingIntent =
      tableOrderActionKeys.current.get(intentStorageKey) ??
      readPendingTableOrderIntent(intentStorageKey);

    if (pendingIntent && pendingIntent.signature !== signature) {
      setActionError(
        "Bu stol uchun oldingi buyurtma hali sinxronlanmoqda. Avval internet tiklanib, buyurtma ko'rinishini kuting.",
      );
      return;
    }

    const intent = pendingIntent ?? {
      signature,
      idempotencyKey: crypto.randomUUID(),
      createdAt: Date.now(),
      baselineOrderIds: panelTable.orders.map((order) => order.id),
    };
    tableOrderActionKeys.current.set(intentStorageKey, intent);
    savePendingTableOrderIntent(intentStorageKey, intent);

    let createdOrderId: string | null = null;
    let queuedOpen = false;
    const created = await runAction(
      isSupplemental ? "additional" : "open",
      async () => {
        try {
          const createdOrder = await apiFetch<{ id: string }>(
            "/tables/" + panelTable.id + "/orders",
            {
              method: "POST",
              headers: { "Idempotency-Key": intent.idempotencyKey },
              signal: requestSignal(15000),
              body: JSON.stringify(payload),
            },
          );
          queuedOpen = isOfflineQueuedResult(createdOrder);
          createdOrderId = createdOrder.id;
          return createdOrder;
        } catch (error) {
          if (
            error instanceof ApiRequestError &&
            error.status >= 400 &&
            error.status < 500 &&
            !(
              error.status === 409 &&
              error.message.toLowerCase().includes("still in progress")
            )
          ) {
            tableOrderActionKeys.current.delete(intentStorageKey);
            clearPendingTableOrderIntent(intentStorageKey);
          }
          throw error;
        }
      },
      isSupplemental
        ? "Qo'shimcha buyurtma ochilmadi."
        : "Stolni ochib bo'lmadi.",
    );

    if (created && createdOrderId) {
      if (!queuedOpen) {
        tableOrderActionKeys.current.delete(intentStorageKey);
        clearPendingTableOrderIntent(intentStorageKey);
      }
      setOpenNote("");
      setSelectedOrderId(createdOrderId);
      setPane("menu");
    }
  }

  async function addLine(product: MenuProduct, draft: LineDraft) {
    if (!currentOrder) {
      return;
    }

    const fingerprint = [
      currentOrder.id,
      product.id,
      draft.variantId ?? "",
      draft.quantity,
      JSON.stringify(Object.entries(draft.modifierQuantities).sort()),
      draft.notes.trim(),
    ].join(":");
    const idempotencyKey =
      itemActionKeys.current.get(fingerprint) ?? crypto.randomUUID();
    itemActionKeys.current.set(fingerprint, idempotencyKey);
    const added = await runAction(
      "line",
      () =>
        apiFetch(`/orders/${currentOrder.id}/items`, {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey },
          signal: requestSignal(15000),
          body: JSON.stringify({
            productId: product.id,
            ...(draft.variantId ? { variantId: draft.variantId } : {}),
            quantity: draft.quantity,
            expectedVersion: currentOrder.version,
            modifiers: draft.modifierIds.map((modifierId) => ({
              modifierId,
              quantity: draft.modifierQuantities[modifierId] ?? 1,
            })),
            ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}),
          }),
        }),
      "Mahsulot qo'shilmadi.",
      { inDialog: true },
    );

    if (added) {
      itemActionKeys.current.delete(fingerprint);
      setAddTarget(null);
    }
  }

  async function saveLine(line: OrderLine, draft: LineDraft) {
    if (!currentOrder) {
      return;
    }

    const product = line.productId
      ? (productById.get(line.productId) ?? null)
      : null;
    const currentModifierIds = lineModifierIds(line);
    const currentModifierQuantities = lineModifierQuantities(line);
    const modifiersChanged =
      product !== null &&
      (currentModifierIds.length !== draft.modifierIds.length ||
        currentModifierIds.some((id) => !draft.modifierIds.includes(id)) ||
        draft.modifierIds.some(
          (id) =>
            currentModifierQuantities[id] !==
            (draft.modifierQuantities[id] ?? 1),
        ));
    const body = {
      quantity: draft.quantity,
      notes: draft.notes.trim(),
      expectedVersion: currentOrder.version,
      ...(modifiersChanged
        ? {
            modifiers: draft.modifierIds.map((modifierId) => ({
              modifierId,
              quantity: draft.modifierQuantities[modifierId] ?? 1,
            })),
          }
        : {}),
    };
    const fingerprint = `${currentOrder.id}:${currentOrder.version}:${line.id}:edit:${JSON.stringify(body)}`;
    const idempotencyKey =
      itemActionKeys.current.get(fingerprint) ?? crypto.randomUUID();
    itemActionKeys.current.set(fingerprint, idempotencyKey);
    const saved = await runAction(
      "line",
      () =>
        apiFetch(`/orders/${currentOrder.id}/items/${line.id}`, {
          method: "PATCH",
          headers: { "Idempotency-Key": idempotencyKey },
          signal: requestSignal(15000),
          body: JSON.stringify(body),
        }),
      "Qator saqlanmadi.",
      { lineId: line.id, inDialog: true },
    );

    if (saved) {
      itemActionKeys.current.delete(fingerprint);
      setEditTarget(null);
    }
  }

  async function changeLineQuantity(line: OrderLine, delta: number):Promise<boolean> {
    if (!currentOrder) {
      return false;
    }

    const next = lineQuantity(line) + delta;

    if (next < 1) {
      if (canRemoveCurrentLine) setConfirmation({ kind: "remove", line });
      return false;
    }

    if (next > maxLineQuantity) {
      return false;
    }

    const expectedVersion = currentOrder.version;
    const fingerprint = `${currentOrder.id}:${expectedVersion}:${line.id}:quantity:${next}`;
    const idempotencyKey =
      itemActionKeys.current.get(fingerprint) ?? crypto.randomUUID();
    itemActionKeys.current.set(fingerprint, idempotencyKey);
    const changed=await runAction(
      "line",
      () =>
        apiFetch(`/orders/${currentOrder.id}/items/${line.id}`, {
          method: "PATCH",
          headers: { "Idempotency-Key": idempotencyKey },
          signal: requestSignal(15000),
          body: JSON.stringify({
            quantity: next,
            expectedVersion,
          }),
        }),
      "Sonni o'zgartirib bo'lmadi.",
      { lineId: line.id },
    );
    if(changed)itemActionKeys.current.delete(fingerprint);
    return changed;
  }

  async function removeLine(line: OrderLine) {
    if (!currentOrder || !canRemoveCurrentLine) {
      return;
    }

    const fingerprint = `${currentOrder.id}:${currentOrder.version}:${line.id}:cancel`;
    const idempotencyKey =
      itemActionKeys.current.get(fingerprint) ?? crypto.randomUUID();
    itemActionKeys.current.set(fingerprint, idempotencyKey);
    const removed = await runAction(
      "line",
      () =>
        apiFetch(`/orders/${currentOrder.id}/items/${line.id}/actions/cancel`, {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey },
          signal: requestSignal(15000),
          body: JSON.stringify({
            expectedVersion: currentOrder.version,
            reasonCode: "WAITER_REMOVED_ITEM",
            reason: removeReason,
          }),
        }),
      "Qatorni o'chirib bo'lmadi.",
      { lineId: line.id },
    );

    if (removed) {
      itemActionKeys.current.delete(fingerprint);
      setConfirmation(null);
    }
  }

  async function changeOrderStatus(kind: "kitchen" | "payment") {
    if (!currentOrder) {
      return;
    }

    const status = kind === "kitchen" ? "CONFIRMED" : "SERVED";
    const fingerprint = `${currentOrder.id}:${currentOrder.version}:status:${status}`;
    const idempotencyKey =
      itemActionKeys.current.get(fingerprint) ?? crypto.randomUUID();
    itemActionKeys.current.set(fingerprint, idempotencyKey);
    const changed = await runAction(
      kind,
      () =>
        apiFetch(`/orders/${currentOrder.id}/status`, {
          method: "PATCH",
          headers: { "Idempotency-Key": idempotencyKey },
          signal: requestSignal(20000),
          body: JSON.stringify(
            kind === "kitchen"
              ? {
                  status: "CONFIRMED",
                  reason: "Ofitsiant buyurtmani oshxonaga yubordi",
                  expectedVersion: currentOrder.version,
                }
              : {
                  status: "SERVED",
                  reason: "Ofitsiant hisob so'radi",
                  expectedVersion: currentOrder.version,
                },
          ),
        }),
      kind === "kitchen"
        ? "Buyurtmani oshxonaga yuborib bo'lmadi."
        : "Hisob so'rovini yuborib bo'lmadi.",
    );

    if (changed) {
      itemActionKeys.current.delete(fingerprint);
      setConfirmation(null);

      if (kind === "kitchen") {
        setPane("tables");
      }
    }
  }

  function scrollToOrder() {
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    asideRef.current?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
  }

  const editProduct = editTarget?.productId
    ? (productById.get(editTarget.productId) ?? null)
    : null;
  const busy = pendingAction !== null;

  return (
    <div className={`${styles.content} ${styles.waiterWorkspace}`}>
      <div className={`${styles.overview} ${styles.opsOverview}`}>
        <h1 className={styles.pageHeading}>Zal va buyurtmalar</h1>
        <StaffSync
          error={Boolean(loadError)}
          connectionState={realtimeState}
          updatedAt={lastUpdatedAt}
          refreshing={isRefreshing}
          onRefresh={() => void loadFloor()}
        />
      </div>

      {loadError && tables.length > 0 ? (
        <StaffNotice label="Zal yangilanmadi" detail={loadError} busy={isRefreshing} onRetry={() => void loadFloor()} />
      ) : null}

      {isLoading ? (
        <div className={styles.waiterLoading} aria-busy="true">
          <p className={styles.waiterHint}>Zal yuklanmoqda...</p>
          <div className={styles.skeleton} />
          <div className={styles.skeleton} />
        </div>
      ) : loadError && tables.length === 0 ? (
        <div className={styles.error} role="alert">
          {loadError}
          <button
            className={styles.button}
            disabled={isRefreshing}
            onClick={() => void loadFloor()}
            type="button"
          >
            Qayta urinish
          </button>
        </div>
      ) : (
        <div
          className={styles.waiterBody}
          data-has-order={selectedTableId ? "true" : "false"}
          data-pane={pane}
        >
          <div className={styles.waiterMain}>
            <div
              className={`${styles.segments} ${styles.waiterViewNav}`}
              role="group"
              aria-label="Ko'rinish"
            >
              <button
                className={styles.segment}
                aria-pressed={pane === "tables"}
                onClick={() => setPane("tables")}
                type="button"
              >
                <LayoutGrid size={17} aria-hidden="true" />
                <span className={styles.waiterNavDesktop}>Stollar</span>
                <span className={styles.waiterNavCompact}>
                  {selectedTableId ? "Buyurtma" : "Stollar"}
                </span>
              </button>
              <button
                className={styles.segment}
                aria-pressed={pane === "menu"}
                disabled={!menuEnabled}
                title={
                  menuEnabled
                    ? "Menyu"
                    : "Menyu uchun avval stolni ochish kerak"
                }
                onClick={() => setPane("menu")}
                type="button"
              >
                <Utensils size={17} aria-hidden="true" />
                Menyu
              </button>
            </div>

            {pane === "tables" ? (
              <TableMap
                tables={tables}
                selectedTableId={selectedTableId}
                disabled={busy}
                onSelect={selectTable}
              />
            ) : (
              <MenuPicker
                categories={usedCategories}
                products={filteredProducts}
                query={query}
                categoryId={categoryId}
                disabled={busy}
                onQueryChange={setQuery}
                onCategoryChange={setCategoryId}
                onSelect={setAddTarget}
              />
            )}
          </div>

          {selectedTableId ? (
            <aside
              className={styles.waiterAside}
              aria-label="Joriy buyurtma"
              ref={asideRef}
            >
              <button
                className={`${styles.button} ${styles.waiterBack}`}
                onClick={() => {
                  setSelectedTableId(null);
                  setSelectedOrderId(null);
                  setPane("tables");
                }}
                type="button"
              >
                <ArrowLeft size={17} aria-hidden="true" />
                Stollarga qaytish
              </button>
              <OrderPanel
                table={panelTable}
                orders={openOrders}
                order={currentOrder}
                detailError={detailError}
                guestCount={guestCount}
                openNote={openNote}
                pendingAction={pendingAction}
                busyLineId={busyLineId}
                actionError={actionError}
                onSelectOrder={setSelectedOrderId}
                onGuestCountChange={(next) =>
                  setGuestCount(Math.min(maxGuestCount, Math.max(1, next)))
                }
                onOpenNoteChange={setOpenNote}
                onOpenTable={() => void openTable(false)}
                onOpenAdditional={() => void openTable(true)}
                onGoToMenu={() => setPane("menu")}
                onEditLine={setEditTarget}
                onChangeQuantity={changeLineQuantity}
                canRemoveLine={canRemoveCurrentLine}
                onRemoveLine={(line) =>
                  canRemoveCurrentLine && setConfirmation({ kind: "remove", line })
                }
                onSendKitchen={() => setConfirmation({ kind: "kitchen" })}
                onRequestPayment={() => setConfirmation({ kind: "payment" })}
              />
            </aside>
          ) : null}
        </div>
      )}

      {currentOrder && pane === "menu" && (
        <div className={styles.mobilePaybar}>
          <div>
            <small>{totalQuantity(currentOrder)} ta mahsulot</small>
            <strong>{formatMoney(currentOrder.total)}</strong>
          </div>
          <button
            className={styles.primary}
            onClick={() => {
              setPane("tables");
              window.requestAnimationFrame(scrollToOrder);
            }}
            type="button"
          >
            <ReceiptText size={18} aria-hidden="true" />
            Buyurtma
          </button>
        </div>
      )}

      {addTarget && (
        <ItemDialog
          title={addTarget.name}
          product={addTarget}
          initial={{
            variantId: defaultVariant(addTarget)?.id ?? null,
            modifierQuantities: initialModifierQuantities(addTarget.modifiers),
            modifierIds: Object.keys(
              initialModifierQuantities(addTarget.modifiers),
            ),
            quantity: 1,
            notes: "",
          }}
          allowVariantChange
          variantName={null}
          fallbackUnitPrice={addTarget.sellingPrice}
          submitLabel="Qo'shish"
          busy={busy}
          error={dialogError}
          onClose={() => {
            setAddTarget(null);
            setDialogError(null);
          }}
          onSubmit={(draft) => void addLine(addTarget, draft)}
        />
      )}

      {editTarget && (
        <ItemDialog
          title={editTarget.productName}
          product={editProduct}
          initial={{
            variantId: editTarget.variantId,
            modifierIds: lineModifierIds(editTarget),
            modifierQuantities: lineModifierQuantities(editTarget),
            quantity: lineQuantity(editTarget),
            notes: editTarget.notes ?? "",
          }}
          allowVariantChange={false}
          variantName={editTarget.variantName ?? null}
          fallbackUnitPrice={editTarget.unitPrice}
          submitLabel="Saqlash"
          busy={busy}
          error={dialogError}
          onClose={() => {
            setEditTarget(null);
            setDialogError(null);
          }}
          onSubmit={(draft) => void saveLine(editTarget, draft)}
        />
      )}

      {confirmation?.kind === "remove" && (
        <StaffDialog
          title="Qatorni o'chirish"
          busy={busy}
          onClose={() => setConfirmation(null)}
        >
          <p className={styles.waiterHint}>
            <strong>{confirmation.line.productName}</strong> (
            {lineQuantity(confirmation.line)} ta) buyurtmadan o&apos;chiriladi.
            Summa qayta hisoblanadi.
          </p>
          {actionError && (
            <p className={styles.error} role="alert">
              {actionError}
            </p>
          )}
          <div className={styles.dialogActions} data-keyboard-actions>
            <button
              className={styles.button}
              disabled={busy}
              onClick={() => setConfirmation(null)}
              type="button"
            >
              Bekor qilish
            </button>
            <button
              className={styles.danger}
              data-keyboard-primary
              disabled={busy}
              onClick={() => void removeLine(confirmation.line)}
              type="button"
            >
              <Trash2 size={18} aria-hidden="true" />
              {busy ? "O'chirilmoqda..." : "O'chirish"}
            </button>
          </div>
        </StaffDialog>
      )}

      {confirmation?.kind === "kitchen" && currentOrder && (
        <StaffDialog
          title="Oshxonaga yuborish"
          busy={busy}
          onClose={() => setConfirmation(null)}
        >
          <p className={styles.waiterHint}>
            #{orderLabel(currentOrder)} · {panelTable?.name ?? ""} — quyidagilar
            oshxonaga yuboriladi:
          </p>
          <ul className={styles.confirmList}>
            {activeLines(currentOrder).map((line) => (
              <li key={line.id}>
                <span className={styles.itemQuantity}>
                  {lineQuantity(line)}
                </span>
                <span className={styles.itemName}>
                  {line.productName}
                  {lineSubtitle(line) && <small>{lineSubtitle(line)}</small>}
                  {line.notes && <small>Izoh: {line.notes}</small>}
                </span>
                <strong className={styles.waiterLineTotal}>
                  {formatMoney(line.totalPrice)}
                </strong>
              </li>
            ))}
          </ul>
          <div className={styles.totalRow}>
            <span>Jami</span>
            <strong>{formatMoney(currentOrder.total)}</strong>
          </div>
          <p className={`${styles.note} ${styles.waiterNote}`}>
            Yuborilgandan keyin bu buyurtmani qayta yuborish mumkin emas.
          </p>
          {actionError && (
            <p className={styles.error} role="alert">
              {actionError}
            </p>
          )}
          <div className={styles.dialogActions} data-keyboard-actions>
            <button
              className={styles.button}
              disabled={busy}
              onClick={() => setConfirmation(null)}
              type="button"
            >
              Bekor qilish
            </button>
            <button
              className={styles.primary}
              disabled={busy || !canSendToKitchen(currentOrder)}
              data-keyboard-primary
              onClick={() => void changeOrderStatus("kitchen")}
              type="button"
            >
              <ChefHat size={18} aria-hidden="true" />
              {busy ? "Yuborilmoqda..." : "Tasdiqlash va yuborish"}
            </button>
          </div>
        </StaffDialog>
      )}

      {confirmation?.kind === "payment" && currentOrder && (
        <StaffDialog
          title="Hisob so'rash"
          busy={busy}
          onClose={() => setConfirmation(null)}
        >
          <p className={styles.waiterHint}>
            #{orderLabel(currentOrder)} · {panelTable?.name ?? ""} buyurtmasi
            &quot;Berildi&quot; holatiga o&apos;tadi va kassir to&apos;lovni
            yakunlaydi.
          </p>
          <div className={styles.totalRow}>
            <span>To&apos;lov summasi</span>
            <strong>{formatMoney(currentOrder.total)}</strong>
          </div>
          {actionError && (
            <p className={styles.error} role="alert">
              {actionError}
            </p>
          )}
          <div className={styles.dialogActions} data-keyboard-actions>
            <button
              className={styles.button}
              disabled={busy}
              onClick={() => setConfirmation(null)}
              type="button"
            >
              Bekor qilish
            </button>
            <button
              className={styles.secondary}
              disabled={busy || !canRequestPayment(currentOrder)}
              data-keyboard-primary
              onClick={() => void changeOrderStatus("payment")}
              type="button"
            >
              <ReceiptText size={18} aria-hidden="true" />
              {busy ? "Yuborilmoqda..." : "Hisobni so'rash"}
            </button>
          </div>
        </StaffDialog>
      )}
    </div>
  );
}
