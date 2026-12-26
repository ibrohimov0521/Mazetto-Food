export const MAX_POS_DELIVERY_FEE = 100_000;
export const POS_DELIVERY_FEE_LIMIT_MESSAGE = "Yetkazish narxi 100 000 so‘mdan oshmasligi kerak.";

export function isPosDeliveryFee(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_POS_DELIVERY_FEE;
}
