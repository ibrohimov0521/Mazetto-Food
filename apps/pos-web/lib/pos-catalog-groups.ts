export function groupCashierProducts<T extends { categoryId: string }>(
  categories: readonly { id: string; name: string }[],
  products: readonly T[],
) {
  const groups = new Map(categories.map(({ id, name }) => [id, { id, name, products: [] as T[] }]));
  const unlisted = { id: null, name: "Boshqa mahsulotlar", products: [] as T[] };
  for (const product of products) {
    (groups.get(product.categoryId) ?? unlisted).products.push(product);
  }
  return [...groups.values(), unlisted].filter((group) => group.products.length > 0);
}