export const menuModifiers = [
  {
    code: "JALAPENO",
    name: "Xalapenyo",
    description: "Dilimlangan xalapenyo qalampiri.",
    price: 5000,
    imageUrl: "/addons/jalapeno.webp",
    sortOrder: 10,
    maxSelect: 1,
  },
  {
    code: "EXTRA_CHEESE",
    name: "Qo'shimcha pishloq",
    description: "Cheddar pishlog'i porsiyasi.",
    price: 5000,
    imageUrl: "/addons/extra-cheese.webp",
    sortOrder: 20,
    maxSelect: 2,
  },
  {
    code: "CHILI_SAUCE",
    name: "Chili sousi",
    description: "Achchiq chili sousi.",
    price: 4000,
    imageUrl: "/addons/chili-sauce.webp",
    sortOrder: 30,
    maxSelect: 4,
  },
  {
    code: "MAYONNAISE",
    name: "Mayonez",
    description: "Mayonez porsiyasi.",
    price: 4000,
    imageUrl: "/addons/mayonnaise.webp",
    sortOrder: 40,
    maxSelect: 4,
  },
  {
    code: "GARLIC_SAUCE",
    name: "Sarimsoqli sous",
    description: "Sarimsoq ta'mli sous.",
    price: 4000,
    imageUrl: "/addons/garlic-sauce.webp",
    sortOrder: 50,
    maxSelect: 4,
  },
  {
    code: "CHEESE_SAUCE",
    name: "Pishloqli sous",
    description: "Pishloq ta'mli sous.",
    price: 4000,
    imageUrl: "/addons/cheese-sauce.webp",
    sortOrder: 60,
    maxSelect: 4,
  },
  {
    code: "KETCHUP",
    name: "Ketchup",
    description: "Pomidorli ketchup.",
    price: 4000,
    imageUrl: "/addons/ketchup.webp",
    sortOrder: 70,
    maxSelect: 4,
  },
  {
    code: "BBQ_SAUCE",
    name: "Barbekyu sousi",
    description: "Tutun ta'mli barbekyu sousi.",
    price: 4000,
    imageUrl: "/addons/bbq-sauce.webp",
    sortOrder: 80,
    maxSelect: 4,
  },
] as const;

const lavashProducts = new Set([
  "CLASSIC_LAVASH",
  "BIG_LAVASH",
  "LAVASH_CHEESE",
  "BIG_LAVASH_CHEESE",
  "LAVASH_SPICY",
  "BIG_LAVASH_SPICY",
  "CHICKEN_LAVASH",
  "BIG_CHICKEN_LAVASH",
  "CHICKEN_CHEESE_LAVASH",
  "BIG_CHICKEN_LAVASH_CHEESE",
  "CHICKEN_SPICY_LAVASH",
  "BIG_CHICKEN_SPICY_LAVASH",
]);
const potatoProducts = new Set([
  "FRIES_SMALL",
  "FRIES",
  "COUNTRY_POTATO_120",
  "COUNTRY_POTATO_150",
]);

export function productAddons(productCode: string) {
  if (lavashProducts.has(productCode)) return menuModifiers.slice(0, 2);
  if (potatoProducts.has(productCode)) return menuModifiers.slice(2);
  return [];
}
