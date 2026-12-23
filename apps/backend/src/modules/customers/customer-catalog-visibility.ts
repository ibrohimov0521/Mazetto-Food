import type { Prisma } from "@prisma/client";

export const customerVisibleCategoryCodes = [
  "LAVASH",
  "BURGER",
  "DONER",
  "BLYUDALAR",
  "HOT_DOG",
  "FAST_FOOD",
  "SAUCES",
  "DRINKS",
  "SETS",
] as const;

export const customerVisibleProductCodes = [
  "CLASSIC_LAVASH",
  "BIG_LAVASH",
  "LAVASH_CHEESE",
  "BIG_LAVASH_CHEESE",
  "LAVASH_SPICY",
  "BIG_LAVASH_SPICY",
  "TANDIR_LAVASH",
  "TANDIR_LAVASH_CHEESE",
  "CHICKEN_LAVASH",
  "BIG_CHICKEN_LAVASH",
  "CHICKEN_CHEESE_LAVASH",
  "BIG_CHICKEN_LAVASH_CHEESE",
  "CHICKEN_SPICY_LAVASH",
  "BIG_CHICKEN_SPICY_LAVASH",
  "CLASSIC_BURGER",
  "CHEESEBURGER",
  "DOUBLE_BURGER",
  "DOUBLE_CHEESEBURGER",
  "CHICKEN_BURGER",
  "CHICKEN_CHEESEBURGER",
  "DOUBLE_CHICKEN_BURGER",
  "DOUBLE_CHICKEN_CHEESEBURGER",
  "DONER_WRAP",
  "CHICKEN_DONER",
  "CLUB_SANDWICH_NO_FRIES",
  "CLUB_SANDWICH",
  "XAGGI",
  "DONER_PLATE",
  "CUTLET_HOME_STYLE",
  "SAUSAGE_HOME_STYLE",
  "CHICKEN_HOT_DOG_MINI",
  "CHICKEN_HOT_DOG_LARGE",
  "SALAD_HOT_DOG_SMALL",
  "SALAD_HOT_DOG_LARGE",
  "SALAD_MEGA_HOT_DOG",
  "FRESH_HOT_DOG",
  "ROYAL_HOT_DOG",
  "QAZILI_HOT_DOG_SMALL",
  "QAZILI_HOT_DOG_MEDIUM",
  "QAZILI_HOT_DOG_LARGE",
  "QAZILI_HOT_DOG_ULTRA",
  "SHASHLIK_HOT_DOG",
  "SHASHLIK_CUTLET_HOT_DOG",
  "CHICKEN_BALLS_3",
  "CHICKEN_BALLS_5",
  "NUGGETS",
  "ONION_RINGS_8",
  "FRIES_SMALL",
  "FRIES",
  "COUNTRY_POTATO_120",
  "COUNTRY_POTATO_150",
  "KETCHUP",
  "CHEESE_SAUCE",
  "GARLIC_SAUCE",
  "KOMPOT",
  "MOJITO",
  "SET_LAVASH_TRIO",
  "SET_TANDIR_LAVASH_PAIR",
  "SET_DONER_BARAKA",
  "SET_CUTLET_HOME_PAIR",
  "FAMILY_SET",
  "SET_CLUB_SANDWICH_PAIR",
  "SET_XAGGI_TRIO",
  "SET_CLUB_SANDWICH",
  "SET_LAVASH_PAIR",
  "SET_DOUBLE_CHEESEBURGER_PAIR",
  "SET_DONER_BLYUDA_PAIR",
  "SET_SALAD_HOT_DOG",
  "LAVASH_SET",
  "SET_XAGGI",
  "SET_QAZILI_HOT_DOG",
  "SET_CHEESEBURGER",
  "SET_DONER",
  "SET_DOUBLE_CHEESEBURGER",
] as const;

export const legacyProductCodes = [
  "MINI_LAVASH",
  "BEEF_LAVASH",
  "BIG_BURGER",
  "CRISPY_CHICKEN_BURGER",
  "CLASSIC_HOT_DOG",
  "CHEESE_HOT_DOG",
  "DOUBLE_HOT_DOG",
  "CHEESE_FRIES",
  "CHICKEN_STRIPS",
  "HOUSE_SAUCE",
  "SPICY_SAUCE",
  "COCA_COLA",
  "FANTA",
  "SPRITE",
  "WATER",
  "BURGER_SET",
  "KIDS_SET",
] as const;

export const customerVisibleProductCodeSet = new Set<string>(
  customerVisibleProductCodes,
);
export const legacyProductCodeSet = new Set<string>(legacyProductCodes);

export function customerVisibleProductWhere(): Prisma.ProductWhereInput {
  return {
    code: { notIn: [...legacyProductCodes] },
  };
}

export function isCustomerVisibleProductCode(code: string): boolean {
  return !legacyProductCodeSet.has(code);
}

// Legacy exclusions belong only to Mazetto Food's initial catalogue. Other
// restaurants can define their own product and category codes. Callers must
// combine these policies with explicit tenantId ownership, not replace it.
export function tenantVisibleProductWhere(): Prisma.ProductWhereInput {
  return { OR: [{ tenant: { code: { not: "MAZETTO_FOOD" } } }, customerVisibleProductWhere()] };
}

export function tenantVisibleCategoryWhere(): Prisma.CategoryWhereInput {
  return { OR: [{ tenant: { code: { not: "MAZETTO_FOOD" } } }, { code: { in: [...customerVisibleCategoryCodes] } }] };
}
