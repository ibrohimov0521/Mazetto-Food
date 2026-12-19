// Storefront presentation only: the Telegram Mini App keeps its existing format.
const numbers = {
  uz: new Intl.NumberFormat("uz-Latn-UZ", { maximumFractionDigits: 3 }),
  ru: new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 }),
};
const timestamps = {
  uz: new Intl.DateTimeFormat("uz-Latn-UZ", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tashkent", hourCycle: "h23" }),
  ru: new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tashkent", hourCycle: "h23" }),
};
const russianPlural = new Intl.PluralRules("ru");
const language = (locale) => locale === "ru" ? "ru" : "uz";

export function formatStorefrontNumber(value, locale = "uz") {
  return Number.isFinite(value) ? numbers[language(locale)].format(value) : "—";
}
export function storefrontCurrency(locale = "uz") {
  return language(locale) === "ru" ? "сум" : "so‘m";
}
export function formatStorefrontMoney(value, locale = "uz") {
  const amount = Number(value || 0);
  return Number.isFinite(amount) ? formatStorefrontNumber(amount, locale) + "\u00a0" + storefrontCurrency(locale) : "—";
}
export function storefrontProductNoun(count, locale = "uz") {
  if (language(locale) !== "ru") return "ta mahsulot";
  const form = russianPlural.select(count);
  return form === "one" ? "товар" : form === "few" ? "товара" : "товаров";
}
export function formatStorefrontProductCount(count, locale = "uz") {
  return formatStorefrontNumber(count, locale) + " " + storefrontProductNoun(count, locale);
}
export function formatStorefrontTimestamp(value, locale = "uz") {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? timestamps[language(locale)].format(date) : "—";
}
