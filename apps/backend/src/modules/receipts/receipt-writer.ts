import { BadRequestException, ConflictException } from "@nestjs/common";
import { OrderType, Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { kitchenRoutedItems } from "../menu/product-printer-routing";
import { printableVariantLabel, receiptPrintContent } from "./receipt-variant";

type TransactionClient = Prisma.TransactionClient;

export type OrderForReceipt = Prisma.OrderGetPayload<{
  include: {
    branch: true;
    items: true;
    payments: { include: { method: true } };
    receipts: true;
  };
}>;

export const POS_ORDER_SLIP = "ORDER_SLIP";

// Legacy polling and durable recovery must not turn a financial record into a second automatic print.
export const excludePaidReceiptAfterOrderSlip: Prisma.ReceiptWhereInput = {
  NOT: { documentType: "RECEIPT", order: { receipts: { some: { documentType: POS_ORDER_SLIP } } } },
};

export type ReceiptPrintRoute =
  | "RECEIPT"
  | "KITCHEN"
  | "CANCELLATION"
  | "REFUND";
const RECEIPT_NUMBER_ATTEMPTS = 5;
const RECEIPT_CONTENT_SCHEMA_VERSION = 1;
// Explicit opt-in remains supported: MAZETTO_DURABLE_PRINT_JOBS === "true". Only an explicit false disables durable jobs.
const durablePrintJobsEnabled = () =>
  process.env.MAZETTO_DURABLE_PRINT_JOBS !== "false";
const tashkentDateTimeFormatter = new Intl.DateTimeFormat("uz-UZ", {
  timeZone: "Asia/Tashkent",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function jsonObject(
  value: Prisma.JsonValue | null | undefined,
): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function receiptPrintRoute(
  content: Prisma.JsonValue | null | undefined,
): ReceiptPrintRoute {
  const type = jsonObject(content).documentType;
  return type === "KITCHEN" || type === "CANCELLATION" || type === "REFUND"
    ? type
    : "RECEIPT";
}

export function createReceiptNumber(): string {
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase();
  return `RCPT-${date}-${suffix}`;
}

export async function allocateReceiptNumber(
  tx: TransactionClient,
): Promise<string> {
  for (let attempt = 0; attempt < RECEIPT_NUMBER_ATTEMPTS; attempt += 1) {
    const candidate = createReceiptNumber();
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`receipt-number:${candidate}`}))`;
    const existing = await tx.receipt.findUnique({
      where: { receiptNumber: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
  throw new BadRequestException("Unable to allocate a receipt number");
}

export type ReceiptReprintTarget = "KITCHEN" | "RECEIPT";
export const REPRINT_JOB_PREFIX = "reprint-";
export const REPRINT_TARGET_KEY = "__bestteamReprintTarget";

function routeMatches(
  printer: { type: string; metadata: Prisma.JsonValue | null },
  route: ReceiptPrintRoute,
): boolean {
  const metadata = jsonObject(printer.metadata);
  const roles = Array.isArray(metadata.printRoles)
    ? metadata.printRoles.filter(
        (role): role is string => typeof role === "string",
      )
    : [];
  if (roles.length > 0) return roles.includes(route);
  return (
    route === "RECEIPT" &&
    (printer.type === "THERMAL" || printer.type === "RECEIPT")
  );
}

export async function lockReceiptPrintQueue(
  tx: TransactionClient,
  receiptId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`receipt-print-jobs:${receiptId}`}))`;
}

export async function lockPrinterPrintQueue(
  tx: TransactionClient,
  printerId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`printer-print-jobs:${printerId}`}))`;
}

/** Creates one durable job per active printer configured for this document route. */
export async function queuePrintJobsForReceipt(
  tx: TransactionClient,
  receipt: { id: string; branchId: string; content: Prisma.JsonValue | null },
  options: { allowLocalReprint?: boolean } = {},
): Promise<void> {
  if (!durablePrintJobsEnabled()) return;
  await lockReceiptPrintQueue(tx, receipt.id);
  const route = receiptPrintRoute(receipt.content);
  const content = receiptPrintContent(receipt.content);
  const payload = options.allowLocalReprint
    ? { ...jsonObject(content), __bestteamAllowLocalReprint: true } as Prisma.InputJsonObject
    : (content ?? {});
  const printers = await tx.printer.findMany({
    where: { branchId: receipt.branchId, isActive: true },
    select: { id: true, type: true, metadata: true },
  });
  const candidateTargets = printers.filter((printer) =>
    routeMatches(printer, route),
  );
  for (const printer of candidateTargets.sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    await lockPrinterPrintQueue(tx, printer.id);
  }
  const targets = candidateTargets.length
    ? (
        await tx.printer.findMany({
          where: {
            branchId: receipt.branchId,
            isActive: true,
            id: { in: candidateTargets.map((printer) => printer.id) },
          },
          select: { id: true, type: true, metadata: true },
        })
      ).filter((printer) => routeMatches(printer, route))
    : [];
  if (targets.length === 0) {
    await tx.printJob.create({
      data: {
        receiptId: receipt.id,
        branchId: receipt.branchId,
        payload,
        printerId: null,
      },
    });
    return;
  }
  await tx.printJob.createMany({
    data: targets.map((printer) => ({
      receiptId: receipt.id,
      branchId: receipt.branchId,
      printerId: printer.id,
      payload,
    })),
  });
}

/**
 * Manual reprints never fan out or fall back to an unassigned queue.
 * The caller holds the receipt queue lock, and marks its state in the same transaction.
 */
export async function queueTargetedReprint(
  tx: TransactionClient,
  receipt: { id: string; branchId: string; content: Prisma.JsonValue | null },
  target: ReceiptReprintTarget,
  jobId: string,
): Promise<void> {
  if (!durablePrintJobsEnabled()) throw new ConflictException("Printer navbati hozir o‘chiq.");
  const printerLabel = target === "KITCHEN" ? "oshxona printeri" : "kassa printeri";
  const where = { branchId: receipt.branchId, isActive: true };
  const select = { id: true, type: true, metadata: true } as const;
  const printers = (await tx.printer.findMany({ where, select })).filter(printer => routeMatches(printer, target));
  if (printers.length !== 1) {
    throw new ConflictException(printers.length === 0
      ? `Filial uchun faol ${printerLabel} topilmadi.`
      : `Filialda bir nechta ${printerLabel} bor. Sozlamadan ushbu yo‘nalish uchun bitta printerni belgilang.`);
  }
  const printer = printers[0]!;
  await lockPrinterPrintQueue(tx, printer.id);
  const current = (await tx.printer.findMany({ where, select })).filter(entry => routeMatches(entry, target));
  if (current.length !== 1 || current[0]?.id !== printer.id) {
    throw new ConflictException("Printer sozlamasi o‘zgardi. Qayta urinib ko‘ring.");
  }
  await tx.printJob.create({
    data: {
      id: jobId,
      branchId: receipt.branchId,
      receiptId: receipt.id,
      printerId: printer.id,
      payload: {
        ...jsonObject(receiptPrintContent(receipt.content)),
        __bestteamAllowLocalReprint: true,
        [REPRINT_TARGET_KEY]: target,
      } as Prisma.InputJsonObject,
    },
  });
}

export async function writeReceiptRow(
  tx: TransactionClient,
  order: OrderForReceipt,
  options: {
    documentType?: ReceiptPrintRoute | typeof POS_ORDER_SLIP;
    cancellationReason?: string | null;
    items?: OrderForReceipt["items"];
    autoPrint?: boolean;
  } = {},
): Promise<void> {
  const documentType = options.documentType ?? "RECEIPT";
  const items = options.items ?? order.items;
  const receiptNumber = await allocateReceiptNumber(tx);
  const receipt = await tx.receipt.create({
    data: {
      orderId: order.id,
      branchId: order.branchId,
      documentType,
      receiptNumber,
      total: order.total,
      content: {
        schemaVersion: RECEIPT_CONTENT_SCHEMA_VERSION,
        title: "MAZETTO FOOD",
        documentType,
        statusLabel:
          documentType === "CANCELLATION"
            ? "BUYURTMA BEKOR QILINDI"
            : documentType === "KITCHEN"
              ? "OSHXONA BUYURTMASI"
              : documentType === POS_ORDER_SLIP
                ? "BUYURTMA CHEKI - TO'LANMAGAN"
                : "SOTUV CHEKI",
        cancellationReason: options.cancellationReason ?? null,
        branchName: order.branch.name,
        orderNumber: order.orderNumber,
        displayOrderNumber: order.displayOrderNumber,
        orderType: orderTypeLabel(order.type),
        orderSource: order.source,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        address: order.deliveryAddress,
        orderNotes:
          typeof order.notes === "string" ? order.notes.trim() || null : null,
        items: items.map((item) => ({
          name: item.productName,
          variant: printableVariantLabel(item.variantName),
          quantity: formatQuantity(item.quantity),
          total: item.totalPrice.toFixed(2),
          notes: item.notes,
          modifiers: item.modifierSnapshot,
        })),
        payments: (documentType === POS_ORDER_SLIP ? [] : order.payments).map((payment) => ({
          method: payment.method.code,
          amount: payment.amount.toFixed(2),
        })),
        total: order.total.toFixed(2),
        dateTime: formatTashkentDateTime(new Date()),
      },
    },
  });
  if (options.autoPrint !== false) await queuePrintJobsForReceipt(tx, receipt);
}

function receiptOrderSnapshot(tx: TransactionClient, orderId: string): Promise<OrderForReceipt | null> {
  return tx.order.findUnique({
    where: { id: orderId },
    include: {
      branch: true,
      items: true,
      payments: { include: { method: true } },
      receipts: true,
    },
  });
}

async function ensureFinancialReceipt(tx: TransactionClient, order: OrderForReceipt): Promise<void> {
  if ((order.receipts ?? []).some(({ documentType }) => documentType === "RECEIPT")) return;
  const printedAtAcceptance = (order.receipts ?? []).some(({ documentType }) => documentType === POS_ORDER_SLIP);
  await writeReceiptRow(tx, order, { autoPrint: !printedAtAcceptance });
}

async function ensureUnpaidOrderSlip(tx: TransactionClient, order: OrderForReceipt): Promise<void> {
  if (order.paymentStatus !== "PENDING" || (order.receipts ?? []).some(
    ({ documentType }) => documentType === POS_ORDER_SLIP || documentType === "RECEIPT",
  )) return;
  await writeReceiptRow(tx, order, { documentType: POS_ORDER_SLIP });
}

export async function ensureOrderReceipt(tx: TransactionClient, orderId: string): Promise<void> {
  const order = await receiptOrderSnapshot(tx, orderId);
  if (order) await ensureFinancialReceipt(tx, order);
}

export async function ensureUnpaidPosOrderSlip(tx: TransactionClient, orderId: string): Promise<void> {
  const order = await receiptOrderSnapshot(tx, orderId);
  if (!order || order.source !== "POS" ||
      (order.type !== OrderType.DELIVERY && order.type !== OrderType.DINE_IN)) return;
  await ensureUnpaidOrderSlip(tx, order);
}

/** Called at first acceptance under the order lock, not during a draft edit. */
export async function ensureCustomerAcceptanceReceipt(tx: TransactionClient, orderId: string): Promise<void> {
  const order = await receiptOrderSnapshot(tx, orderId);
  if (!order) return;
  const supportedOnlineOrder = (order.source === "WEB" || order.source === "TELEGRAM") &&
    (order.type === OrderType.DELIVERY || order.type === OrderType.TAKEAWAY);
  const tableOrder = order.source === "POS" && order.tableId != null;
  if (!supportedOnlineOrder && !tableOrder) return;
  if (order.paymentStatus === "PAID") await ensureFinancialReceipt(tx, order);
  else await ensureUnpaidOrderSlip(tx, order);
}

export async function ensureCancellationReceipt(
  tx: TransactionClient,
  orderId: string,
  reason?: string | null,
): Promise<void> {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: {
      branch: true,
      items: true,
      payments: { include: { method: true } },
      receipts: true,
    },
  });
  if (
    !order ||
    !order.branch ||
    !Array.isArray(order.items) ||
    !Array.isArray(order.payments)
  )
    return;
  const alreadyCreated = (order.receipts ?? []).some(
    (receipt) => receipt.documentType === "CANCELLATION",
  );
  if (alreadyCreated) return;
  await writeReceiptRow(tx, order, {
    documentType: "CANCELLATION",
    cancellationReason: reason || "Buyurtma bekor qilindi",
  });
}

export async function ensureKitchenReceipt(
  tx: TransactionClient,
  orderId: string,
): Promise<void> {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: {
      branch: true,
      items: {
        where: { status: "ACTIVE" },
        include: { product: { select: { printerRouting: true, category: { select: { code: true } } } } },
      },
      payments: { include: { method: true } },
      receipts: true,
    },
  });
  if (
    !order ||
    (order.receipts ?? []).some((receipt) => receipt.documentType === "KITCHEN")
  ) {
    return;
  }
  const items = kitchenRoutedItems(order.items);
  if (items.length === 0) return;
  await writeReceiptRow(tx, order, { documentType: "KITCHEN", items });
}

export async function ensureRefundReceipt(
  tx: TransactionClient,
  paymentId: string,
  reason: string,
  amount: Prisma.Decimal,
  refundId: string,
): Promise<void> {
  const payment = await tx.payment.findUnique({
    where: { id: paymentId },
    include: {
      method: true,
      order: {
        include: {
          branch: true,
          items: true,
          payments: { include: { method: true } },
        },
      },
    },
  });
  if (!payment) return;
  const documentType = `REFUND:${refundId}`;
  const existing = await tx.receipt.findUnique({
    where: { orderId_documentType: { orderId: payment.orderId, documentType } },
  });
  if (existing) return;
  const receipt = await tx.receipt.create({
    data: {
      orderId: payment.orderId,
      branchId: payment.order.branchId,
      documentType,
      receiptNumber: await allocateReceiptNumber(tx),
      total: amount.negated(),
      content: {
        schemaVersion: RECEIPT_CONTENT_SCHEMA_VERSION,
        title: "MAZETTO FOOD",
        documentType: "REFUND",
        statusLabel: "TO'LOV QAYTARILDI",
        refundReason: reason,
        branchName: payment.order.branch.name,
        orderNumber: payment.order.orderNumber,
        items: [],
        payments: [
          { method: payment.method.code, amount: `-${amount.toFixed(2)}` },
        ],
        total: `-${amount.toFixed(2)}`,
        dateTime: formatTashkentDateTime(new Date()),
      },
    },
  });
  await queuePrintJobsForReceipt(tx, receipt);
}

function orderTypeLabel(type: OrderType): string {
  switch (type) {
    case OrderType.DELIVERY:
      return "Yetkazib berish";
    case OrderType.DINE_IN:
      return "Zal";
    case OrderType.TAKEAWAY:
      return "Olib ketish";
    default:
      return "Noma'lum";
  }
}

function formatQuantity(quantity: Prisma.Decimal): string {
  const numeric = Number(quantity);
  if (Number.isInteger(numeric)) return String(numeric);
  return quantity.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
}

function formatTashkentDateTime(value: Date): string {
  return tashkentDateTimeFormatter.format(value);
}
