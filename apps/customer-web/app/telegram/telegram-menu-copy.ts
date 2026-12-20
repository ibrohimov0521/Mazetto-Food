import type { TelegramLanguage } from "./telegram-locale";

const uz = {
  navigation: "Menyu, savat va buyurtmalar", menu: "Menyu", cart: "Savat", orders: "Buyurtmalar",
  menuTitle: "Mazetto menyusi", loading: "Menyu yuklanmoqda…", openBot: "Telegram botini ochish",
  siteMenu: "Saytda menyuni ko‘rish", retry: "Qayta urinish", refresh: "Yangilash",
  botOnly: "Bu menyuni Mazetto Telegram botidagi «Menyu» tugmasidan oching.",
  bridgeError: "Telegram bilan bog‘lanib bo‘lmadi. Qayta urinib ko‘ring.",
  phonePending: "Telefon hali bog‘lanmagan. Botdagi holatni tekshiring yoki «Yangilash»ni bosing.",
  menuFailed: "Menyu yuklanmadi.", openInside: "Menyuni Telegram orqali qayta oching.",
  cartFailed: "Savat yuklanmadi.", addFailed: "Savatga qo‘shilmadi.", cartRetry: "Savat yangilandi. Qayta urinib ko‘ring.",
  cartChangeFailed: "Savatni yangilab bo‘lmadi.", phoneSent: "Telefon yuborildi. Bog‘lanishni tekshiryapmiz…",
  phoneDeclined: "Telefon ulashilmadi. Menyuni ko‘rishda davom etishingiz yoki qayta urinishingiz mumkin.",
  phoneBot: "Bot chatida telefonni ulashing, keyin menyuga qaytib «Yangilash»ni bosing.",
  phoneFallback: "Telefonni Mazetto botidagi tugma orqali ulashing va menyuni qayta oching.",
  linkPhone: "Telefonni bog‘lash", linkOrders: "Buyurtmalaringizni ko‘rish uchun telefon raqamingizni bog‘lang.",
  linkCart: "Savatdan foydalanish uchun telefon raqamingizni bog‘lang.",
  linkAdd: "Savatga qo‘shish uchun telefon raqamingizni bog‘lang.",
  cartEmpty: "Savat hozircha bo‘sh.", browseMenu: "Menyuga o‘tish", cartLoading: "Savat yangilanmoqda…",
  cartSuggestions: "Taomingizga mos",
  selectedAddons: "Tanlangan qo‘shimchalar", total: "Jami", continueOrder: "Davom etish",
  search: "Taom qidirish", clear: "Tozalash", categories: "Taom kategoriyalari", all: "Hammasi",
  miniCategories: "Ichimlik turlari", allMini: "Barchasi", noResults: "Mos taom topilmadi.",
  noMenuItems: "Menyuda hozircha taom yo‘q.", seeAll: "Barcha taomlarni ko‘rish", openCart: "Savatni ochish",
  configure: "Tanlash", productBack: "‹ Menyuga", variants: "Taom turi", amount: "Taom miqdori",
  refreshMenu: "Menyuni yangilash", adding: "Qo‘shilmoqda…", add: "Savatga qo‘shish",
};

export const telegramMenuCopy: Record<TelegramLanguage, Record<keyof typeof uz, string>> = {
  uz,
  ru: {
    navigation: "Меню, корзина и заказы", menu: "Меню", cart: "Корзина", orders: "Заказы",
    menuTitle: "Меню Mazetto", loading: "Загружаем меню…", openBot: "Открыть Telegram-бота",
    siteMenu: "Посмотреть меню на сайте", retry: "Повторить", refresh: "Обновить",
    botOnly: "Откройте меню кнопкой «Меню» в Telegram-боте Mazetto.",
    bridgeError: "Не удалось подключиться к Telegram. Попробуйте ещё раз.",
    phonePending: "Телефон ещё не привязан. Проверьте чат с ботом или нажмите «Обновить».",
    menuFailed: "Не удалось загрузить меню.", openInside: "Откройте меню заново через Telegram.",
    cartFailed: "Не удалось загрузить корзину.", addFailed: "Не удалось добавить в корзину.", cartRetry: "Корзина обновилась. Попробуйте ещё раз.",
    cartChangeFailed: "Не удалось обновить корзину.", phoneSent: "Телефон отправлен. Проверяем привязку…",
    phoneDeclined: "Номер не отправлен. Вы можете продолжить просмотр меню или попробовать снова.",
    phoneBot: "Отправьте номер в чат с ботом, затем вернитесь в меню и нажмите «Обновить».",
    phoneFallback: "Нажмите кнопку отправки номера в боте Mazetto и снова откройте меню.",
    linkPhone: "Привязать телефон", linkOrders: "Привяжите телефон, чтобы увидеть свои заказы.",
    linkCart: "Привяжите телефон, чтобы воспользоваться корзиной.",
    linkAdd: "Привяжите телефон, чтобы добавлять товары в корзину.",
    cartEmpty: "Корзина пока пуста.", browseMenu: "Перейти в меню", cartLoading: "Обновляем корзину…",
    cartSuggestions: "К вашему заказу",
    selectedAddons: "Выбранные добавки", total: "Итого", continueOrder: "Продолжить",
    search: "Поиск блюда", clear: "Очистить", categories: "Категории блюд", all: "Все",
    miniCategories: "Виды напитков", allMini: "Все", noResults: "Ничего не найдено.",
    noMenuItems: "В меню пока нет блюд.", seeAll: "Посмотреть все блюда", openCart: "Открыть корзину",
    configure: "Выбрать", productBack: "‹ В меню", variants: "Вариант блюда", amount: "Количество блюда",
    refreshMenu: "Обновить меню", adding: "Добавляем…", add: "В корзину",
  },
};

const categoryNamesRu: Record<string, string> = {
  LAVASH: "Лаваши", CHICKEN_LAVASH: "Лаваш с курицей", BURGER: "Бургеры",
  CHICKEN_BURGER: "Бургеры с курицей", HOT_DOG: "Хот-доги", DONER: "Донеры",
  BLYUDALAR: "Блюда", FAST_FOOD: "Закуски", DRINKS: "Напитки", SAUCES: "Соусы", SETS: "Наборы",
};
export function telegramCategoryName(category: { name: string; code?: string | null }, locale: TelegramLanguage) {
  return locale === "ru" && category.code ? categoryNamesRu[category.code] ?? category.name : category.name;
}

export function telegramQuantityLabel(name: string, locale: TelegramLanguage, operation?: "inc" | "dec") {
  if (locale === "ru") return operation === "inc" ? name + ": увеличить количество" : operation === "dec" ? name + ": уменьшить количество" : name + ": количество";
  return name + (operation === "inc" ? " miqdorini oshirish" : operation === "dec" ? " miqdorini kamaytirish" : " miqdori");
}

export function telegramMenuTextAtEvent() {
  return telegramMenuCopy[typeof document !== "undefined" && document.documentElement.lang === "ru" ? "ru" : "uz"];
}
