import { canonicalUzPhone } from "@mazetto/ui/phone-mask";
// Keep checkout validation aligned with backend customer-phone and POS delivery limits.
export const MAX_POS_DELIVERY_FEE = 100_000;
export const POS_DELIVERY_FEE_LIMIT_MESSAGE = "Yetkazish narxi 0 dan 100 000 so‘mgacha bo‘lishi kerak.";

/** @param {string} value */
export function isValidPosDeliveryFee(value) {
  return /^[0-9]+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) <= MAX_POS_DELIVERY_FEE;
}

/** @param {string} value */
export function isValidPosDeliveryPhone(value) { return canonicalUzPhone(value)!==null; }
