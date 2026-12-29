/*
 * Telefon normalizatsiyasi — `apps/backend/src/modules/customers/customer-phone.ts`
 * dagi `normalizeCustomerPhone` NUSXASI, bir xil qoidalar bilan.
 *
 * Nima uchun frontendda ham kerak: mijoz "90 123 45 67", "+998901234567",
 * "998 90 123-45-67" — hammasini yozadi. Ilgari brauzer shaklni faqat
 * TEKSHIRARDI va xom satrni yuborardi; normallashtirishni server qilardi.
 * Natijada mijoz o'zi kiritgan raqam saqlangan raqamdan farq qilardi va
 * "raqamim noto'g'ri saqlanibdi" degan tushunmovchilik chiqardi.
 *
 * FARQ: bu yerda xato TASHLANMAYDI — `null` qaytadi. Brauzerda xato
 * tashlash shaklni buzardi; chaqiruvchi `null` ni "yaroqsiz" deb ko'rsatadi.
 *
 * Yakuniy tekshiruv baribir SERVERDA: bu funksiya faqat qulaylik va
 * ko'rinishni birxillashtirish uchun.
 */

import { canonicalUzPhone } from "@mazetto/ui/phone-mask";
export function normalizePhone(phone: string): string | null { return canonicalUzPhone(phone); }

/** Ko'rsatish uchun: `+998 90 123 45 67`. */
export function formatPhone(phone: string): string {
  const normalized = normalizePhone(phone);
  if (!normalized) return phone;
  const digits = normalized.slice(4); // "+998" dan keyingi 9 raqam
  return `+998 ${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5, 7)} ${digits.slice(7)}`;
}
