/**
 * @typedef {{ key: string; payloadSignature: string }} PosCheckoutAttempt
 * @typedef {{ key: string; productId: string; variantId?: string | null; modifierIds: string[]; modifierQuantities?: Record<string, number>; quantity: number; unitPriceOverride?: number | undefined }} PosCartLineDraft
 * @typedef {{
 *   lines: PosCartLineDraft[];
 *   checkoutAttempt: PosCheckoutAttempt | null;
 *   orderType: "TAKEAWAY" | "DINE_IN" | "DELIVERY";
 *   payLater: boolean;
 *   delivery?: {name: string; phone: string; address: string; fee?: string};
 *   tableId: string;
 *   paymentCode: string;
 *   cashReceived: string;
 * }} PosCheckoutDraft
 * @typedef {{ modifierId: string; quantity?: number }} PosCheckoutModifier
 * @typedef {{ productId: string; variantId?: string | null; quantity: number; unitPriceOverride?: number | undefined; modifiers: PosCheckoutModifier[] }} PosCheckoutItem
 * @typedef {{ orderType: "TAKEAWAY" | "DINE_IN" | "DELIVERY"; deferPayment: boolean; tableId: string | null; paymentCode: string | null; cashReceived: number | null; total: number; delivery?: {name: string; phone: string; address: string; expectedFee: number; manualFee?: number}; items: PosCheckoutItem[] }} PosCheckoutSignatureInput
 */

export const MAX_POS_UNIT_PRICE = 999_999_999;

/** @param {unknown} value @returns {value is number} */
export function isPosUnitPriceOverride(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_POS_UNIT_PRICE;
}

/** @param {number} total @param {{value: string; total: number} | null} entry */
export function resolvePosCashReceived(total, entry) {
  return entry?.total === total ? entry.value : total > 0 ? String(total) : "";
}

/** @param {PosCheckoutDraft} draft */
export function restorePosCashEntry(draft) {
  if (!draft.checkoutAttempt) return null;
  try {
    const savedTotal = JSON.parse(draft.checkoutAttempt.payloadSignature)?.total;
    return typeof savedTotal === "number" && Number.isFinite(savedTotal) && savedTotal >= 0
      ? { value: draft.cashReceived, total: savedTotal }
      : null;
  } catch {
    return null;
  }
}

/** @param {unknown} value */
function isCartLine(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const line = /** @type {Record<string, unknown>} */ (value);
  return (
    typeof line.key === "string" &&
    typeof line.productId === "string" &&
    (line.variantId === undefined ||
      line.variantId === null ||
      typeof line.variantId === "string") &&
    Array.isArray(line.modifierIds) &&
    line.modifierIds.every((id) => typeof id === "string") &&
    (line.modifierQuantities === undefined ||
      (line.modifierQuantities !== null &&
        typeof line.modifierQuantities === "object" &&
        !Array.isArray(line.modifierQuantities) &&
        Object.values(line.modifierQuantities).every(
          (quantity) =>
            typeof quantity === "number" &&
            Number.isInteger(quantity) &&
            quantity > 0,
        ))) &&
    (line.unitPriceOverride === undefined || isPosUnitPriceOverride(line.unitPriceOverride)) &&
    typeof line.quantity === "number" &&
    Number.isInteger(line.quantity) &&
    line.quantity > 0
  );
}

/** @param {string} raw @returns {PosCheckoutDraft | null} */
export function parsePosCheckoutDraft(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      if (!parsed.every(isCartLine)) return null;
      return {
        lines: parsed,
        checkoutAttempt: null,
        orderType: "TAKEAWAY",
        payLater: false,
        tableId: "",
        paymentCode: "CASH",
        cashReceived: "",
      };
    }
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.version !== 1 ||
      !Array.isArray(parsed.lines) ||
      !parsed.lines.every(isCartLine)
    ) {
      return null;
    }
    const attempt = parsed.checkoutAttempt;
    const checkoutAttempt =
      attempt &&
      typeof attempt.key === "string" &&
      attempt.key.length > 0 &&
      attempt.key.length <= 256 &&
      typeof attempt.payloadSignature === "string"
        ? { key: attempt.key, payloadSignature: attempt.payloadSignature }
        : null;
    const orderType = parsed.orderType === "DINE_IN" || parsed.orderType === "DELIVERY" ? parsed.orderType : "TAKEAWAY";
    const delivery = parsed.delivery;
    return {
      lines: parsed.lines,
      checkoutAttempt,
      orderType,
      payLater: orderType !== "TAKEAWAY" && parsed.payLater === true,
      ...(orderType === "DELIVERY" && delivery &&
        typeof delivery.name === "string" && delivery.name.length <= 120 &&
        typeof delivery.phone === "string" && delivery.phone.length <= 32 &&
        typeof delivery.address === "string" && delivery.address.length <= 500
        ? { delivery: { name: delivery.name, phone: delivery.phone, address: delivery.address,
          ...(typeof delivery.fee === "string" && /^[0-9]{0,9}$/.test(delivery.fee) ? { fee: delivery.fee } : {}) } }
        : {}),
      tableId: typeof parsed.tableId === "string" ? parsed.tableId : "",
      paymentCode:
        typeof parsed.paymentCode === "string" ? parsed.paymentCode : "CASH",
      cashReceived:
        typeof parsed.cashReceived === "string" ? parsed.cashReceived : "",
    };
  } catch {
    return null;
  }
}

/** @param {PosCheckoutDraft} draft */
export function serializePosCheckoutDraft(draft) {
  return JSON.stringify({ version: 1, ...draft });
}

/** @param {PosCheckoutSignatureInput} input */
export function buildPosCheckoutPayloadSignature(input) {
  return JSON.stringify({
    orderType: input.orderType,
    deferPayment: input.deferPayment,
    tableId: input.tableId,
    paymentCode: input.paymentCode,
    cashReceived: input.cashReceived,
    total: input.total,
    ...(input.delivery ? { delivery: input.delivery } : {}),
    items: input.items.map((item) => [
      item.productId,
      item.variantId ?? null,
      item.quantity,
      item.modifiers
        .map((modifier) => [modifier.modifierId, modifier.quantity ?? 1])
        .sort(([left], [right]) => left.localeCompare(right)),
      // Preserve retry signatures from earlier versions for ordinary checkout.
      ...(item.unitPriceOverride === undefined ? [] : [item.unitPriceOverride]),
    ]),
  });
}
