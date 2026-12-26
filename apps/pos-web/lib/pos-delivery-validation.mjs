// Keep checkout validation aligned with backend customer-phone and POS delivery limits.
export const MAX_POS_DELIVERY_FEE = 100_000;
export const POS_DELIVERY_FEE_LIMIT_MESSAGE = "Yetkazish narxi 0 dan 100 000 so‘mgacha bo‘lishi kerak.";

/** @param {string} value */
export function isValidPosDeliveryFee(value) {
  return /^[0-9]+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) <= MAX_POS_DELIVERY_FEE;
}

/** @param {string} value */
export function isValidPosDeliveryPhone(value) {
  const trimmed = value.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 9) digits = "998" + digits;
  return digits.length === 12 && digits.startsWith("998") &&
    (!trimmed.startsWith("+") || trimmed.replace(/[^\d+]/g, "").startsWith("+998"));
}
