// Storefront presentation only. Use stable ICU primitives and spell out the
// storefront vocabulary: some browsers ship less ICU locale data than Node.
const numbers = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3, useGrouping: true });
const tashkentParts = new Intl.DateTimeFormat("en-GB", {
  year: "numeric", month: "numeric", day: "numeric",
  hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tashkent", hourCycle: "h23",
});
const months = {
  uz: ["yan", "fev", "mar", "apr", "may", "iyn", "iyl", "avg", "sen", "okt", "noy", "dek"],
  ru: ["янв.", "февр.", "мар.", "апр.", "мая", "июня", "июля", "авг.", "сент.", "окт.", "нояб.", "дек."],
};
const language = (locale) => locale === "ru" ? "ru" : "uz";

export function formatStorefrontNumber(value) {
  if (!Number.isFinite(value)) return "—";
  // UZ and RU both use a decimal comma and non-breaking digit grouping.
  return numbers.format(value).replace(/[,.]/g, (separator) => separator === "," ? "\u00a0" : ",");
}
export function storefrontCurrency(locale = "uz") {
  return language(locale) === "ru" ? "сум" : "so‘m";
}
export function formatStorefrontMoney(value, locale = "uz") {
  const amount = Number(value || 0);
  return Number.isFinite(amount) ? formatStorefrontNumber(amount) + "\u00a0" + storefrontCurrency(locale) : "—";
}
export function storefrontProductNoun(count, locale = "uz") {
  if (language(locale) !== "ru") return "ta mahsulot";
  const absolute = Math.abs(count);
  if (!Number.isFinite(absolute)) return "товаров";
  if (!Number.isInteger(absolute)) return "товара";
  const last = absolute % 10;
  const tail = absolute % 100;
  if (tail >= 11 && tail <= 14) return "товаров";
  return last === 1 ? "товар" : last >= 2 && last <= 4 ? "товара" : "товаров";
}
export function formatStorefrontProductCount(count, locale = "uz") {
  return formatStorefrontNumber(count) + " " + storefrontProductNoun(count, locale);
}
export function formatStorefrontTimestamp(value, locale = "uz") {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  const { day, month, year, hour, minute } = Object.fromEntries(tashkentParts.formatToParts(date).map(({ type, value: part }) => [type, part]));
  const lang = language(locale);
  const monthName = months[lang][Number(month) - 1];
  const dayNumber = String(Number(day));
  const time = hour.padStart(2, "0") + ":" + minute.padStart(2, "0");
  return lang === "ru" ? dayNumber + " " + monthName + " " + year + " г., " + time : dayNumber + "-" + monthName + ", " + year + ", " + time;
}

/** Compact numeric Tashkent date/time for order history cards. */
export function formatStorefrontShortTimestamp(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  const {day,month,year,hour,minute}=Object.fromEntries(tashkentParts.formatToParts(date).map(({type,value:part})=>[type,part]));
  return day.padStart(2,"0")+"."+month.padStart(2,"0")+"."+year.slice(-2)+" "+hour.padStart(2,"0")+":"+minute.padStart(2,"0");
}
