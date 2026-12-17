import { BadRequestException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { resolveRestaurantScope } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import type { PrismaService } from "../../prisma/prisma.service";
import { SHIFT_SALE_PAYMENT_STATUSES } from "./shift-payment-report";

const PAGE_SIZE = 50;
type EventType = "SHIFT_OPENED" | "SHIFT_CLOSED" | "ORDER_ADDED" | "ORDER_CANCELLED" |
  "PAYMENT_ADDED" | "REFUND" | "CASH_MOVEMENT" | "ORDER_ITEM_CHANGED" | "SHIFT_ARCHIVED" | "SHIFT_RESTORED";
type TimelineRow = {
  id: string; type: EventType; at: Date; actorId: string | null; actorName: string | null;
  orderId: string | null; orderNumber: string | null; amount: Prisma.Decimal | null;
  moneyAmount: Prisma.Decimal | null; detail: string | null;
};

function parseCursor(cursor?: string) {
  if (cursor === undefined) return null;
  try {
    if (!/^[A-Za-z0-9_-]{1,250}$/.test(cursor)) throw new Error();
    const [at, id, ...remainder]: unknown[] = JSON.parse(Buffer.from(cursor, "base64url").toString());
    if (typeof at !== "string" || typeof id !== "string" || remainder.length ||
        !/^[a-z]{1,12}:[A-Za-z0-9_-]{1,100}$/.test(id)) throw new Error();
    const date = new Date(at);
    if (date.toISOString() !== at) throw new Error();
    return { date, id };
  } catch {
    throw new BadRequestException("Smena tarixi sahifasi yaroqsiz.");
  }
}

export async function readShiftTimeline(prisma: PrismaService, actor: AuthenticatedUser, id: string, before?: string) {
  const cursor = parseCursor(before);
  const scope = await resolveRestaurantScope(prisma, actor);
  const shift = await prisma.shift.findFirst({
    where: { id, ...(scope.branchId ? { branchId: scope.branchId } : {}), branch: { tenantId: scope.tenantId } },
    select: {
      id: true, branchId: true, openedAt: true, closedAt: true,
      cashTransactions: {
        where: { type: { in: ["OPENING", "OPENING_BALANCE", "CLOSING", "CLOSING_BALANCE"] } },
        orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
        select: {
          branchId: true, type: true,
          createdBy: { select: {
            id: true, displayName: true,
            employee: { select: { id: true, firstName: true, lastName: true } },
          } },
        },
      },
    },
  });
  if (!shift) throw new NotFoundException("Smena topilmadi.");

  // Same payment/legacy ledger sources as the gross sales report. Revenue rows establish
  // shift attribution + inclusion time; a duplicate revenue row never duplicates a tender.
  // Cancellation only reverses documented contributions up to the cancellation instant.
  // Physical cash movements and refunds are exposed separately from gross sales.
  const rows = await prisma.$queryRaw<TimelineRow[]>(Prisma.sql`
    WITH shift_cash AS MATERIALIZED (
      SELECT c.id, c.type, c.amount, c."occurredAt", c."orderId", c."paymentId", c."createdById"
      FROM cash_transactions c WHERE c."shiftId" = ${shift.id} AND c."branchId" = ${shift.branchId}
    ), sale_payments AS MATERIALIZED (
      SELECT DISTINCT ON (p.id) p.id, p."orderId", p.amount, p."createdById", p."acceptedById",
        r."recordedAt" AS at
      FROM revenue_records r
      JOIN payments p ON p.id = r."paymentId"
      JOIN orders o ON o.id = p."orderId" AND o."branchId" = ${shift.branchId} AND o."tenantId" = ${scope.tenantId}
      WHERE r."shiftId" = ${shift.id} AND r."branchId" = ${shift.branchId} AND r.source = 'ORDER'
        AND p.status IN (${Prisma.join(SHIFT_SALE_PAYMENT_STATUSES.map((status) => Prisma.sql`${status}::"PaymentStatus"`))})
      ORDER BY p.id, r."recordedAt", r.id
    ), legacy_sales AS MATERIALIZED (
      SELECT c.id, COALESCE(c."orderId", p."orderId") AS "orderId", c.amount, c."createdById",
        c."occurredAt" AS at
      FROM shift_cash c
      LEFT JOIN payments p ON p.id = c."paymentId"
      WHERE c.type = 'SALE' AND NOT EXISTS (SELECT 1 FROM sale_payments a WHERE a.id = c."paymentId")
    ), refund_rows AS MATERIALIZED (
      SELECT f.id, f."paymentId", p."orderId", f.amount, f."createdById", f."createdAt" AS at
      FROM payment_refunds f JOIN payments p ON p.id = f."paymentId"
      WHERE f."shiftId" = ${shift.id} AND f."branchId" = ${shift.branchId}
    ), related_ids AS (
      SELECT o.id FROM orders o WHERE o."shiftId" = ${shift.id}
      UNION SELECT r."orderId" FROM revenue_records r WHERE r."shiftId" = ${shift.id} AND r."branchId" = ${shift.branchId}
      UNION SELECT p."orderId" FROM sale_payments p
      UNION SELECT c."orderId" FROM legacy_sales c
      UNION SELECT f."orderId" FROM refund_rows f
    ), relevant_orders AS MATERIALIZED (
      SELECT o.id, o."shiftId", o."createdAt", o."createdById", o."cancelledById", o.status = 'CANCELLED' AS is_cancelled,
        CASE WHEN o.status = 'CANCELLED' THEN COALESCE(o."cancelledAt", h."createdAt") END AS cancelled_at,
        CASE WHEN o.status = 'CANCELLED' THEN h."changedByUserId" END AS cancelled_by_user,
        CASE WHEN o.status = 'CANCELLED' THEN h."changedByEmployeeId" END AS cancelled_by_employee,
        COALESCE(NULLIF(o."displayOrderNumber", ''), o."orderNumber") AS number
      FROM related_ids ids JOIN orders o ON o.id = ids.id
      LEFT JOIN LATERAL (
        SELECT k."createdAt", k."changedByUserId", k."changedByEmployeeId"
        FROM order_status_history k WHERE o.status = 'CANCELLED' AND k."orderId" = o.id AND k."toStatus" = 'CANCELLED'
        ORDER BY k."createdAt" DESC, k.id DESC LIMIT 1
      ) h ON true
      WHERE o."branchId" = ${shift.branchId} AND o."tenantId" = ${scope.tenantId}
    ), sales AS MATERIALIZED (
      SELECT 'payment:' || id AS id, "orderId", amount, at, "createdById" AS actor_user, "acceptedById" AS actor_employee
      FROM sale_payments
      UNION ALL
      SELECT 'sale:' || id, "orderId", amount, at, "createdById", NULL::text FROM legacy_sales
    ), reversal AS (
      SELECT s."orderId", -SUM(s.amount) AS amount
      FROM sales s JOIN relevant_orders o ON o.id = s."orderId" AND s.at <= o.cancelled_at
      GROUP BY s."orderId"
    ), events AS (
      SELECT 'open:' || st.id AS id, 'SHIFT_OPENED' AS type, st."openedAt" AS at,
        c."createdById" AS actor_user, NULL::text AS actor_employee,
        NULL::text AS order_id, NULL::numeric AS amount, NULL::numeric AS money_amount, NULL::text AS detail
      FROM shifts st LEFT JOIN LATERAL (
        SELECT "createdById" FROM shift_cash WHERE type IN ('OPENING_BALANCE', 'OPENING') ORDER BY "occurredAt", id LIMIT 1
      ) c ON true WHERE st.id = ${shift.id}
      UNION ALL
      SELECT 'close:' || st.id, 'SHIFT_CLOSED', st."closedAt", c."createdById", NULL, NULL, NULL, NULL, NULL
      FROM shifts st LEFT JOIN LATERAL (
        SELECT "createdById" FROM shift_cash WHERE type IN ('CLOSING_BALANCE', 'CLOSING') ORDER BY "occurredAt" DESC, id DESC LIMIT 1
      ) c ON true WHERE st.id = ${shift.id} AND st."closedAt" IS NOT NULL
      UNION ALL
      SELECT 'audit:' || a.id, a.action, a."createdAt", a."userId", NULL, NULL, NULL, NULL,
        a.metadata->>'orderCount'
      FROM audit_logs a
      WHERE a."tenantId" = ${scope.tenantId} AND a.entity = 'Shift' AND a."entityId" = ${shift.id}
        AND a.action IN ('SHIFT_ARCHIVED', 'SHIFT_RESTORED')
      UNION ALL
      SELECT 'order:' || o.id, 'ORDER_ADDED', o."createdAt", NULL, o."createdById", o.id, NULL, NULL, NULL
      FROM relevant_orders o WHERE o."shiftId" = ${shift.id}
      UNION ALL
      SELECT 'cancel:' || o.id, 'ORDER_CANCELLED', o.cancelled_at, o.cancelled_by_user,
        COALESCE(o."cancelledById", o.cancelled_by_employee), o.id, z.amount, NULL, NULL
      FROM relevant_orders o LEFT JOIN reversal z ON z."orderId" = o.id WHERE o.cancelled_at IS NOT NULL
      UNION ALL
      SELECT s.id, 'PAYMENT_ADDED', s.at, s.actor_user, s.actor_employee, o.id,
        CASE WHEN o.id IS NULL OR NOT o.is_cancelled OR s.at <= o.cancelled_at THEN s.amount END, NULL, NULL
      FROM sales s LEFT JOIN relevant_orders o ON o.id = s."orderId"
      WHERE s."orderId" IS NULL OR o.id IS NOT NULL
      UNION ALL
      SELECT 'item:' || oe.id, 'ORDER_ITEM_CHANGED', oe."createdAt",
        CASE WHEN oe."actorType" = 'STAFF' THEN oe."actorId" END, NULL, o.id, NULL, NULL,
        CASE WHEN oe."eventType" = 'OrderItemCancelled' THEN 'ITEM_CANCELLED' ELSE 'ITEM_UPDATED' END
      FROM relevant_orders o JOIN order_events oe ON oe."orderId" = o.id AND oe."branchId" = ${shift.branchId}
      WHERE oe."eventType" = 'OrderItemCancelled'
        OR (oe."eventType" = 'OrderItemUpdated'
          AND oe.payload->>'activeLineTotalBefore' <> oe.payload->>'activeLineTotalAfter')
      UNION ALL
      SELECT 'refund:' || f.id, 'REFUND', f.at, f."createdById", NULL, o.id, NULL, -f.amount, NULL
      FROM refund_rows f JOIN relevant_orders o ON o.id = f."orderId"
      UNION ALL
      SELECT 'cash:' || c.id, 'CASH_MOVEMENT', c."occurredAt", c."createdById", NULL, NULL, NULL,
        CASE WHEN c.type IN ('WITHDRAW', 'CASH_OUT', 'EXPENSE', 'REFUND') THEN -c.amount ELSE c.amount END,
        c.type::text
      FROM shift_cash c WHERE c.type NOT IN ('OPENING_BALANCE', 'OPENING', 'CLOSING_BALANCE', 'CLOSING', 'SALE')
        AND NOT (c.type = 'REFUND' AND EXISTS (SELECT 1 FROM refund_rows f
          WHERE f."paymentId" = c."paymentId" AND f.at = c."occurredAt" AND f.amount = c.amount))
    ), page AS (
      SELECT * FROM events
      ${cursor ? Prisma.sql`WHERE (at, id) < (${cursor.date}, ${cursor.id})` : Prisma.empty}
      ORDER BY at DESC, id DESC LIMIT ${PAGE_SIZE + 1}
    )
    SELECT p.id, p.type, p.at, o.id AS "orderId", o.number AS "orderNumber",
      COALESCE(e.id, u.id) AS "actorId",
      COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', e."firstName", e."lastName")), ''), NULLIF(u."displayName", '')) AS "actorName",
      p.amount, p.money_amount AS "moneyAmount", p.detail
    FROM page p LEFT JOIN relevant_orders o ON o.id = p.order_id
    LEFT JOIN users u ON u.id = p.actor_user
    LEFT JOIN employees e ON e.id = p.actor_employee OR (p.actor_employee IS NULL AND e."userId" = p.actor_user)
    ORDER BY p.at DESC, p.id DESC
  `);
  const actorFor = (row: (typeof shift.cashTransactions)[number] | undefined) => {
    const by = row?.createdBy;
    if (!by) return null;
    const name = by.employee
      ? [by.employee.firstName, by.employee.lastName].filter(Boolean).join(" ").trim() || by.displayName?.trim()
      : by.displayName?.trim();
    return name ? { id: by.employee?.id ?? by.id, name } : null;
  };
  const opener = shift.cashTransactions.find((row) => row.branchId === shift.branchId && ["OPENING", "OPENING_BALANCE"].includes(row.type));
  const closer = [...shift.cashTransactions].reverse().find((row) => row.branchId === shift.branchId && ["CLOSING", "CLOSING_BALANCE"].includes(row.type));
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  const hasMore = rows.length > PAGE_SIZE;
  return {
    shiftId: shift.id,
    lifecycle: {
      opened: { at: shift.openedAt.toISOString(), actor: actorFor(opener) },
      closed: shift.closedAt ? { at: shift.closedAt.toISOString(), actor: actorFor(closer) } : null,
    },
    events: page.map((event) => ({
      id: event.id, type: event.type, at: event.at.toISOString(),
      orderId: event.orderId, orderNumber: event.orderNumber,
      actor: event.actorId && event.actorName ? { id: event.actorId, name: event.actorName } : null,
      amount: event.amount?.toString() ?? null,
      moneyAmount: event.moneyAmount?.toString() ?? null,
      detail: event.detail,
    })),
    hasMore,
    nextCursor: hasMore && last ? Buffer.from(JSON.stringify([last.at.toISOString(), last.id])).toString("base64url") : null,
  };
}
