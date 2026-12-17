"use client";

import Link from "next/link";
import { useState } from "react";
import { apiFetch } from "../../lib/api";
import { formatMoney } from "../../lib/order-display";
import { useApiResource } from "../../lib/use-api-resource";
import { Badge } from "../admin-ui/badge";
import { Button } from "../admin-ui/button";
import { Card, CardBody, CardHeader } from "../admin-ui/card";
import { EmptyState, ErrorState, SkeletonRows } from "../admin-ui/feedback";

const eventNames: Record<string, string> = {
  SHIFT_OPENED: "Smena ochildi",
  SHIFT_CLOSED: "Smena yopildi",
  ORDER_ADDED: "Buyurtma yaratildi",
  ORDER_CANCELLED: "Buyurtma bekor qilindi",
  ORDER_ITEM_CHANGED: "Buyurtma tarkibi o‘zgardi",
  PAYMENT_ADDED: "To‘lov qayd etildi",
  REFUND: "Mablag‘ qaytarildi",
  CASH_MOVEMENT: "Kassa harakati",
  SHIFT_ARCHIVED: "Smena arxivlandi",
  SHIFT_RESTORED: "Smena arxivdan qaytarildi",
};

const cashLabels: Record<string, string> = {
  INCOME: "Kirim",
  EXPENSE: "Xarajat",
  WITHDRAW: "Kassadan chiqim",
  CASH_IN: "Naqd qabul qilindi",
  CASH_OUT: "Naqd topshirildi",
};

const dateTime = new Intl.DateTimeFormat("uz-Latn-UZ", {
  timeZone: "Asia/Tashkent",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

type Actor = { id: string; name: string };
type LifecycleAction = { at: string; actor: Actor | null };

type ShiftAuditEvent = {
  id: string;
  type: string;
  at: string;
  actor: Actor | null;
  orderId: string | null;
  orderNumber: string | null;
  amount: string | null;
  moneyAmount?: string | null;
  detail?: string | null;
};

type ShiftAuditPage = {
  shiftId: string;
  events: ShiftAuditEvent[];
  hasMore: boolean;
  nextCursor?: string | null;
  lifecycle?: {
    opened: LifecycleAction;
    closed: LifecycleAction | null;
  };
};

export function ShiftAuditTimeline({
  shiftId,
  canOpenOrders,
}: {
  shiftId: string;
  canOpenOrders: boolean;
}) {
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1) ?? "";
  return (
    <Card>
      <CardHeader
        title="Smena o‘zgarishlari"
        description="Toshkent vaqti. Savdoga ta’sir va pul harakati alohida ko‘rsatiladi."
      />
      <ShiftAuditPageView
        key={cursor}
        shiftId={shiftId}
        before={cursor}
        canOpenOrders={canOpenOrders}
        onBack={
          cursors.length
            ? () => setCursors((previous) => previous.slice(0, -1))
            : undefined
        }
        onNext={(value) => setCursors((previous) => [...previous, value])}
      />
    </Card>
  );
}

function ShiftAuditPageView({
  shiftId,
  before,
  canOpenOrders,
  onBack,
  onNext,
}: {
  shiftId: string;
  before: string;
  canOpenOrders: boolean;
  onBack: (() => void) | undefined;
  onNext: (cursor: string) => void;
}) {
  const suffix = before ? `?${new URLSearchParams({ before })}` : "";
  const { data, isLoading, error, reload } = useApiResource<ShiftAuditPage>(
    () =>
      apiFetch<ShiftAuditPage>(
        `/shifts/${encodeURIComponent(shiftId)}/timeline${suffix}`,
      ),
    [shiftId, suffix],
    "Smena tarixini yuklab bo‘lmadi.",
  );

  const shift = data?.shiftId === shiftId ? data : null;
  const events = shift?.events ?? [];
  const next =
    shift?.hasMore && shift.nextCursor !== before ? shift.nextCursor : null;

  return (
    <CardBody>
      {shift?.lifecycle && !error && (
        <dl className="mb-3 grid gap-2 rounded-mz-control border border-mz-border bg-mz-surface-sunken p-3 text-sm sm:grid-cols-2">
          <LifecycleRow title="Ochgan" action={shift.lifecycle.opened} />
          <LifecycleRow title="Yopgan" action={shift.lifecycle.closed} />
        </dl>
      )}
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : isLoading ? (
        <SkeletonRows rows={3} />
      ) : events.length === 0 ? (
        <EmptyState icon="clock" title="Hozircha tarix yozuvi yo‘q" />
      ) : (
        <ol aria-label="Smena tarixi" className="divide-y divide-mz-border">
          {events.map((event) => (
            <li
              key={event.id}
              className="grid min-w-0 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto]"
            >
              <AuditEventText canOpenOrders={canOpenOrders} event={event} />
              <AuditEventMoney event={event} />
            </li>
          ))}
        </ol>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {onBack && (
          <Button onClick={onBack} variant="ghost">
            Yangiroq yozuvlar
          </Button>
        )}
        {next && !error && !isLoading && (
          <Button onClick={() => onNext(next)} variant="secondary">
            Eskiroq yozuvlar
          </Button>
        )}
        {!before && !error && (
          <Button disabled={isLoading} onClick={reload} variant="ghost">
            Tarixni yangilash
          </Button>
        )}
      </div>
    </CardBody>
  );
}

function LifecycleRow({
  title,
  action,
}: {
  title: string;
  action: LifecycleAction | null;
}) {
  const date = action ? new Date(action.at) : null;
  return (
    <div className="min-w-0 break-words">
      <dt className="font-semibold text-mz-text">{title}</dt>
      <dd className="mt-1 text-mz-text-muted">
        {action ? (
          <>
            {action.actor?.name || "Kim bajargani qayd etilmagan"}
            {date && !Number.isNaN(date.getTime()) && (
              <>
                {" "}
                · <time dateTime={action.at}>{dateTime.format(date)}</time>
              </>
            )}
          </>
        ) : (
          "Hali ochiq"
        )}
      </dd>
    </div>
  );
}

function AuditEventText({
  event,
  canOpenOrders,
}: {
  event: ShiftAuditEvent;
  canOpenOrders: boolean;
}) {
  const date = new Date(event.at);
  const orderNumber = event.orderNumber
    ? `#${event.orderNumber.replace(/^#/, "")}`
    : "";
  const label =
    (event.type === "CASH_MOVEMENT" && event.detail
      ? cashLabels[event.detail]
      : undefined) ??
    (event.type === "ORDER_ITEM_CHANGED" && event.detail === "ITEM_CANCELLED"
      ? "Buyurtmadan mahsulot olib tashlandi"
      : eventNames[event.type]) ??
    "Boshqa o‘zgarish";
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <p className="font-semibold text-mz-text">{label}</p>
        {(event.type === "SHIFT_ARCHIVED" || event.type === "SHIFT_RESTORED") && event.detail != null && (
          <span className="text-sm text-mz-text-muted">{event.detail} ta buyurtma</span>
        )}
        {orderNumber &&
          (canOpenOrders && event.orderId ? (
            <Link
              className="break-all text-sm text-mz-info underline"
              href={`/admin/orders/${encodeURIComponent(event.orderId)}`}
              prefetch={false}
            >
              {orderNumber}
            </Link>
          ) : (
            <span className="break-all text-sm text-mz-text-muted">
              {orderNumber}
            </span>
          ))}
      </div>
      <p className="mt-1 break-words text-sm text-mz-text-muted">
        {Number.isNaN(date.getTime()) ? (
          <span>Vaqti qayd etilmagan</span>
        ) : (
          <time dateTime={event.at}>{dateTime.format(date)}</time>
        )}
        {" · "}
        {event.actor?.name || "Kim bajargani qayd etilmagan"}
      </p>
    </div>
  );
}

function AuditEventMoney({ event }: { event: ShiftAuditEvent }) {
  const amount = event.amount == null ? null : Number(event.amount);
  return (
    <div className="flex flex-wrap items-start gap-1 sm:flex-col sm:items-end">
      {amount != null && Number.isFinite(amount) && amount !== 0 && (
        <Badge tone={amount < 0 ? "danger" : "success"}>
          Savdoga: {amount < 0 ? "−" : "+"}
          {formatMoney(Math.abs(amount))}
        </Badge>
      )}
      {event.moneyAmount != null &&
        Number.isFinite(Number(event.moneyAmount)) && (
          <Badge tone="neutral">
            {event.type === "REFUND" ? "Qaytarim: " : "Pul harakati: "}
            {formatMoney(event.moneyAmount)}
          </Badge>
        )}
    </div>
  );
}
