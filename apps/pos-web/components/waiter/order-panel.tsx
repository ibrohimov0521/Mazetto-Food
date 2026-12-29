"use client";
import { HoldButton, QuantityDigits } from "@mazetto/ui/quantity-control";

import {
  ChefHat,
  ClipboardList,
  Minus,
  Pencil,
  Plus,
  ReceiptText,
  Trash2,
  TriangleAlert,
  Users,
  Utensils,
} from "lucide-react";
import { StaffEmpty } from "../staff/staff-shell";
import styles from "../staff/staff.module.css";
import {
  formatDateTime,
  formatMoney,
  orderStatusLabels,
} from "../../lib/order-display";
import {
  activeLines,
  canOpenSupplementalOrder,
  canRequestPayment,
  canSendToKitchen,
  isOrderEditable,
  lineQuantity,
  lineSubtitle,
  maxGuestCount,
  orderLabel,
  orderTone,
  tableOpenBlockReason,
  tableStatusLabels,
  tableStatusTones,
  totalQuantity,
  type OrderLine,
  type TableOrder,
  type WaiterTable,
} from "./waiter-model";

export type WaiterAction =
  | "open"
  | "additional"
  | "line"
  | "kitchen"
  | "payment";

export function OrderPanel({
  table,
  orders,
  order,
  detailError,
  guestCount,
  openNote,
  pendingAction,
  busyLineId,
  actionError,
  onSelectOrder,
  onGuestCountChange,
  onOpenNoteChange,
  onOpenTable,
  onOpenAdditional,
  onGoToMenu,
  onEditLine,
  onChangeQuantity,
  onRemoveLine,
  canRemoveLine,
  onSendKitchen,
  onRequestPayment,
}: {
  table: WaiterTable | null;
  orders: TableOrder[];
  order: TableOrder | null;
  detailError: string | null;
  guestCount: number;
  openNote: string;
  pendingAction: WaiterAction | null;
  busyLineId: string | null;
  actionError: string | null;
  onSelectOrder: (orderId: string) => void;
  onGuestCountChange: (next: number) => void;
  onOpenNoteChange: (next: string) => void;
  onOpenTable: () => void;
  onOpenAdditional: () => void;
  onGoToMenu: () => void;
  onEditLine: (line: OrderLine) => void;
  onChangeQuantity: (line: OrderLine, delta: number) => Promise<boolean>;
  onRemoveLine: (line: OrderLine) => void;
  canRemoveLine: boolean;
  onSendKitchen: () => void;
  onRequestPayment: () => void;
}) {
  if (!table) {
    return (
      <div className={styles.waiterAsideBody}>
        <StaffEmpty title="Stol tanlanmagan">
          Buyurtma ochish yoki ko&apos;rish uchun zal xaritasidan stolni
          tanlang.
        </StaffEmpty>
      </div>
    );
  }

  const busy = pendingAction !== null;
  const lines = activeLines(order);
  const blockReason = tableOpenBlockReason(table, orders);
  const canOpenAdditional = Boolean(
    order && canOpenSupplementalOrder(order, orders),
  );

  return (
    <>
      <div className={styles.waiterOrderHead}>
        <div className={styles.waiterOrderTitle}>
          <h2>{table.name}</h2>
          <span
            className={`${styles.badge} ${styles.tableStatus}`}
            data-tone={tableStatusTones[table.status]}
          >
            {tableStatusLabels[table.status]}
          </span>
        </div>
        <p className={styles.waiterOrderFacts}>
          <span>
            <Users size={14} aria-hidden="true" /> {table.capacity ?? 0}{" "}
            o&apos;rin
          </span>
          {table.hall?.name && <span>{table.hall.name}</span>}
        </p>
      </div>

      <div className={styles.waiterAsideBody}>
        {detailError && (
          <p className={`${styles.note} ${styles.waiterNote}`} role="alert">
            {detailError}
          </p>
        )}

        {orders.length > 1 && (
          <div className={styles.waiterOrderSwitch}>
            <p className={styles.waiterHint}>
              Bu stolda {orders.length} ta ochiq buyurtma bor:
            </p>
            <div className={styles.segments} role="group">
              {orders.map((entry) => (
                <button
                  className={styles.segment}
                  key={entry.id}
                  aria-pressed={entry.id === order?.id}
                  disabled={busy}
                  onClick={() => onSelectOrder(entry.id)}
                  type="button"
                >
                  {entry.isSupplemental
                    ? `Qo'shimcha ${entry.supplementNumber ?? ""} · `
                    : ""}
                  #{orderLabel(entry)}
                </button>
              ))}
            </div>
          </div>
        )}

        {order ? (
          <>
            <dl className={styles.waiterFacts}>
              <div>
                <dt>Buyurtma</dt>
                <dd>
                  {order.isSupplemental
                    ? `Qo'shimcha ${order.supplementNumber ?? ""} · `
                    : ""}
                  #{orderLabel(order)}
                </dd>
              </div>
              <div>
                <dt>Holat</dt>
                <dd>
                  <span
                    className={`${styles.badge} ${styles.tableStatus}`}
                    data-tone={orderTone(order.status)}
                  >
                    {orderStatusLabels[order.status]}
                  </span>
                </dd>
              </div>
              <div>
                <dt>Mehmonlar</dt>
                <dd>{order.guestCount ?? "—"}</dd>
              </div>
              <div>
                <dt>Ochilgan</dt>
                <dd>{formatDateTime(order.createdAt)}</dd>
              </div>
            </dl>

            {order.notes && (
              <p className={`${styles.note} ${styles.waiterNote}`}>
                Buyurtma izohi: {order.notes}
              </p>
            )}

            {lines.length ? (
              <div className={styles.waiterLines}>
                {lines.map((line) => {
                  const lineBusy = busyLineId === line.id;
                  const subtitle = lineSubtitle(line);
                  const quantity = lineQuantity(line);

                  return (
                    <div className={styles.waiterLine} key={line.id}>
                      <div className={styles.waiterLineTop}>
                        <div>
                          <strong>{line.productName}</strong>
                          {line.pendingSync && (
                            <span className={styles.badge} data-tone="warning">
                              Sinxronlanmoqda
                            </span>
                          )}
                          {subtitle && (
                            <p className={styles.waiterLineMeta}>{subtitle}</p>
                          )}
                        </div>
                        <div className={styles.waiterLineActions}>
                          <button
                            className={styles.iconButton}
                            aria-label={`${line.productName} qatorini tahrirlash`}
                            title={line.pendingSync ? "Sinxronlash kutilmoqda" : "Tahrirlash"}
                            disabled={busy || line.pendingSync || !isOrderEditable(order)}
                            onClick={() => onEditLine(line)}
                            type="button"
                          >
                            <Pencil size={17} />
                          </button>
                          {canRemoveLine && <button
                            className={`${styles.iconButton} ${styles.waiterRemove}`}
                            aria-label={`${line.productName} qatorini o'chirish`}
                            title={line.pendingSync ? "Sinxronlash kutilmoqda" : "O'chirish"}
                            disabled={busy || line.pendingSync || !isOrderEditable(order)}
                            onClick={() => onRemoveLine(line)}
                            type="button"
                          >
                            <Trash2 size={17} />
                          </button>}
                        </div>
                      </div>

                      {line.notes && (
                        <p className={`${styles.note} ${styles.waiterNote}`}>
                          {line.notes}
                        </p>
                      )}

                      <div className={styles.waiterLineBottom}>
                        <div className={styles.waiterQty}>
                          <HoldButton
                            aria-label={`${line.productName} sonini kamaytirish`}
                            title={line.pendingSync ? "Sinxronlash kutilmoqda" : "Kamaytirish"}
                            disabled={line.pendingSync || !isOrderEditable(order)} pending={busy}
                            hold={quantity>1} onStep={() => onChangeQuantity(line, -1)}
                            type="button"
                          >
                            <Minus size={17} />
                          </HoldButton>
                          <span aria-busy={lineBusy||undefined}><QuantityDigits value={quantity}/></span>
                          <HoldButton
                            aria-label={`${line.productName} sonini ko'paytirish`}
                            title={line.pendingSync ? "Sinxronlash kutilmoqda" : "Ko'paytirish"}
                            disabled={line.pendingSync || !isOrderEditable(order)||quantity>=99} pending={busy}
                            onStep={() => onChangeQuantity(line, 1)}
                            type="button"
                          >
                            <Plus size={17} />
                          </HoldButton>
                        </div>
                        <strong className={styles.waiterLineTotal}>
                          {formatMoney(line.totalPrice)}
                        </strong>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <StaffEmpty title="Buyurtma bo'sh">
                Menyudan mahsulot tanlab qo&apos;shing.
              </StaffEmpty>
            )}
          </>
        ) : (
          <div className={styles.waiterOpenForm}>
            {blockReason ? (
              <p
                className={`${styles.note} ${styles.waiterNote}`}
                role="status"
              >
                <TriangleAlert size={15} aria-hidden="true" /> {blockReason}
              </p>
            ) : null}

            <div className={`${styles.field} ${styles.waiterGuests}`}>
              <span id="waiter-guest-count-label">Mehmonlar soni</span>
              <div
                className={styles.waiterQty}
                role="group"
                aria-labelledby="waiter-guest-count-label"
              >
                <HoldButton
                  aria-label="Mehmonlar sonini kamaytirish"
                  title="Kamaytirish"
                  disabled={busy || guestCount <= 1}
                  onStep={() => onGuestCountChange(guestCount - 1)}
                  type="button"
                >
                  <Minus size={17} />
                </HoldButton>
                <span aria-live="polite"><QuantityDigits value={guestCount}/></span>
                <HoldButton
                  aria-label="Mehmonlar sonini ko'paytirish"
                  title="Ko'paytirish"
                  disabled={busy || guestCount >= maxGuestCount}
                  onStep={() => onGuestCountChange(guestCount + 1)}
                  type="button"
                >
                  <Plus size={17} />
                </HoldButton>
              </div>
            </div>

            {actionError && (
              <p className={styles.error} role="alert">
                {actionError}
              </p>
            )}
            <button
              className={`${styles.primary} ${styles.tall} ${styles.full}`}
              disabled={busy || blockReason !== null}
              onClick={onOpenTable}
              type="button"
            >
              <ClipboardList size={18} aria-hidden="true" />
              {pendingAction === "open" ? "Ochilmoqda..." : "Stolni ochish"}
            </button>
            <details className={styles.waiterOptionalNote}>
              <summary>Buyurtma izohi (ixtiyoriy)</summary>
              <label className={styles.field}>
                <span className={styles.srOnly}>Buyurtma izohi</span>
                <textarea
                  className={styles.waiterTextarea}
                  maxLength={1000}
                  disabled={busy}
                  placeholder="Masalan: tug'ilgan kun dasturxoni"
                  value={openNote}
                  onChange={(event) => onOpenNoteChange(event.target.value)}
                />
              </label>
            </details>
          </div>
        )}
      </div>

      <div className={styles.waiterFooter}>
        {order && actionError && (
          <p className={styles.error} role="alert">
            {actionError}
          </p>
        )}

        {order ? (
          <>
            <div className={styles.totalRow}>
              <span>Jami · {totalQuantity(order)} ta</span>
              <strong>{formatMoney(order.total)}</strong>
            </div>

            <div className={styles.waiterActions}>
              <button
                className={`${styles.button} ${styles.tall} ${styles.full}`}
                disabled={
                  busy || (!isOrderEditable(order) && !canOpenAdditional)
                }
                onClick={isOrderEditable(order) ? onGoToMenu : onOpenAdditional}
                type="button"
              >
                {isOrderEditable(order) ? (
                  <Utensils size={18} aria-hidden="true" />
                ) : (
                  <ClipboardList size={18} aria-hidden="true" />
                )}
                {pendingAction === "additional"
                  ? "Ochilmoqda..."
                  : isOrderEditable(order)
                    ? "Mahsulot qo'shish"
                    : "Qo'shimcha buyurtma"}
              </button>
              <button
                className={`${styles.primary} ${styles.tall} ${styles.full}`}
                disabled={busy || !canSendToKitchen(order)}
                onClick={onSendKitchen}
                type="button"
              >
                <ChefHat size={18} aria-hidden="true" />
                {pendingAction === "kitchen"
                  ? "Yuborilmoqda..."
                  : "Oshxonaga yuborish"}
              </button>
              <button
                className={`${styles.secondary} ${styles.tall} ${styles.full}`}
                disabled={busy || !canRequestPayment(order)}
                onClick={onRequestPayment}
                type="button"
              >
                <ReceiptText size={18} aria-hidden="true" />
                {pendingAction === "payment"
                  ? "Yuborilmoqda..."
                  : "Hisob so'rash"}
              </button>
            </div>

            <p className={styles.waiterHint}>{orderHint(order)}</p>
          </>
        ) : null}
      </div>
    </>
  );
}

function orderHint(order: TableOrder): string {
  if (order.status === "NEW") {
    return 'Buyurtma hali oshxonaga yuborilmagan. "Hisob so\'rash" tasdiqlangandan keyin ochiladi.';
  }

  if (canRequestPayment(order)) {
    return "Buyurtma oshxonada. Mehmon hisob so'rasa, \"Hisob so'rash\" ni bosing.";
  }

  if (order.status === "SERVED") {
    return "Hisob so'raldi — to'lovni kassir yakunlaydi.";
  }

  return "Buyurtma yopilgan.";
}
