// UI choice only. Persist CASH and CARD as distinct tenders.
export const PARTIAL_CASH = "PARTIAL_CASH";

/** @param {readonly string[]} codes */
export function canSplitCashAndCard(codes) {
  return codes.includes("CASH") && codes.includes("CARD");
}

/** @param {number} total @param {string} cashText */
export function splitCashAndCard(total, cashText) {
  if (!Number.isFinite(total) || total <= 0 || !/^\d{1,12}$/.test(cashText)) return null;
  const totalCents = Math.round(total * 100);
  const cash = Number(cashText);
  const cashCents = cash * 100;
  if (!Number.isSafeInteger(totalCents) || !Number.isSafeInteger(cashCents) ||
      Math.abs(total - totalCents / 100) > 1e-7 || cashCents <= 0 || cashCents >= totalCents) return null;
  return { cash, card: (totalCents - cashCents) / 100 };
}
