const statusMessages = new Map([
  [400, "Kiritilgan ma’lumotlarni tekshirib, qayta urinib ko‘ring."],
  [401, "Kirishni tasdiqlab bo‘lmadi. Qaytadan kiring."],
  [403, "Bu amal uchun ruxsatingiz yo‘q."],
  [404, "So‘ralgan ma’lumot topilmadi."],
  [409, "Ma’lumot o‘zgargan. Sahifani yangilab, qayta urinib ko‘ring."],
  [413, "Yuborilgan fayl juda katta."],
  [422, "Kiritilgan ma’lumotlar talabga mos kelmadi."],
  [429, "Juda ko‘p urinish. Biroz kutib, qayta urinib ko‘ring."],
]);

const uzbekText = /\b(?:amalga|bilan|bo['’‘‘ʻ]?l[am]|qayta|kirish|kirit|saql|so['’‘ʻ]rov|ruxsat|mavjud|yukla|topilmadi|tekshir|xato|yangila|tanlan|o['’‘ʻ]chir|kerak|tizim|uchun|parol|raqam|muammo|fayl|rasm|yuboril)\p{L}*/iu;

export function staffErrorMessage(value, { status = 0, login = false } = {}) {
  const message = Array.isArray(value)
    ? value.filter((part) => typeof part === "string").join(". ")
    : value instanceof Error ? value.message : typeof value === "string" ? value : "";
  const text = message.trim();
  const isTimeout = value instanceof Error && value.name === "TimeoutError";
  if (isTimeout || /timed?\s*out|timeout|vaqt chegarasi/i.test(text)) {
    return "Server javobi kechikdi. Bir ozdan keyin qayta urinib ko‘ring.";
  }
  if (/failed to fetch|fetch failed|networkerror|load failed|network request|internet aloqasi/i.test(text)) {
    return "Server bilan aloqa o‘rnatilmadi. Internetni tekshirib, qayta urinib ko‘ring.";
  }
  if (value instanceof Error && value.name === "AbortError") return "So‘rov bekor qilindi.";
  if (status >= 500) return "Serverda vaqtinchalik muammo yuz berdi. Keyinroq qayta urinib ko‘ring.";
  if ((login && status === 401) || /invalid credentials|login failed/i.test(text)) {
    return "Telefon raqami, email yoki parol noto‘g‘ri.";
  }
  if (login && status === 403) return "Bu hisob orqali ushbu restoranga kirish imkoni yo‘q.";
  if (login && status === 400) return "Telefon raqami yoki email va parolni tekshiring.";
  if (/still in progress/i.test(text)) return "So‘rov bajarilmoqda. Biroz kuting.";
  if (uzbekText.test(text)) return text;
  if (/not found/i.test(text)) return "So‘ralgan ma’lumot topilmadi.";
  if (/already exists|duplicate/i.test(text)) return "Bunday yozuv allaqachon mavjud.";
  return statusMessages.get(status) ?? (login
    ? "Kirish amalga oshmadi. Qayta urinib ko‘ring."
    : "Amalni bajarib bo‘lmadi. Qayta urinib ko‘ring.");
}
