import { BadRequestException } from "@nestjs/common";

// Keep the supported punctuation and country prefix aligned with the shared
// storefront mask. Do not silently reinterpret another country's number.
export function normalizeCustomerPhone(phone: string): string {
  const text = phone.trim();
  if (!/^[+\d\s().-]*$/u.test(text) ||
      (text.includes("+") && (!text.startsWith("+") || text.slice(1).includes("+")))) {
    throw new BadRequestException("Phone number is invalid");
  }
  let digits = text.replace(/\D/g, "");
  if (/^(?:\+|00)/.test(text)) {
    const prefix = text.startsWith("+") ? "998" : "00998";
    if (!digits.startsWith(prefix)) throw new BadRequestException("Phone number is invalid");
    digits = digits.slice(prefix.length);
  } else if (digits.length > 9 && digits.startsWith("998")) {
    digits = digits.slice(3);
  }
  if (digits.length !== 9) throw new BadRequestException("Phone number is invalid");
  return "+998" + digits;
}
