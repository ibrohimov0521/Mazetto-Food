/*
 * Kassada CASH, CARD va sozlamalarda yoqilgan boshqa usullar ishlatiladi.
 * Boshqa eski kodlar avvalgi yozuvlarni o‘qish uchun qoladi.
 */

export type PaymentMethodCode =
  | "CASH"
  | "CARD"
  | "UZCARD"
  | "HUMO"
  | "CLICK"
  | "PAYME"
  | "FAMILIAR"
  | "ONLINE";

export const cashierOtherPaymentCodes = ["CLICK", "PAYME", "FAMILIAR"] as const;

export function isCashierOtherPayment(code: string): boolean {
  return cashierOtherPaymentCodes.some((method) => method === code);
}

/** Kassir ekranida xom kod ("UZCARD") emas, odam o'qiydigan nom ko'rinadi. */
const paymentMethodNames: Record<string, string> = {
  CASH: "Naqd",
  CARD: "Karta",
  UZCARD: "Uzcard",
  HUMO: "Humo",
  CLICK: "Click",
  PAYME: "Pay me",
  FAMILIAR: "Tanishlarga",
  ONLINE: "Onlayn to'lov",
};

export function paymentMethodLabel(code: string): string {
  return (
    (paymentMethodNames as Record<string, string | undefined>)[code] ?? code
  );
}
