import type { ProductPrinterRouting } from "@prisma/client";

type KitchenProduct = {
  printerRouting?: ProductPrinterRouting | string | null;
  category?: { code: string } | null;
};

/** Use the catalog category, not a translated product name or stale printer setting. */
export function effectiveKitchenRouting(product: KitchenProduct | null | undefined): ProductPrinterRouting {
  const route = product?.printerRouting;
  const categoryCode = product?.category?.code;
  if (categoryCode) {
    if (categoryCode === "DRINKS") return "RECEIPT";
    return route === "BAR" ? "BAR" : "KITCHEN";
  }
  // Historical or missing catalog relations keep the previous compatibility rule.
  if (route === "BAR" || route === "RECEIPT" || route === "NONE") return route;
  return "KITCHEN";
}

export function kitchenRoutedItems<
  T extends { product?: KitchenProduct | null },
>(items: T[]): T[] {
  return items.filter(({ product }) => {
    const route = effectiveKitchenRouting(product);
    return route === "KITCHEN" || route === "BAR";
  });
}

/** Display work and paper routing are distinct: drinks remain on screen. */
export function kitchenDisplayItems<
  T extends { product?: KitchenProduct | null },
>(items: T[]): T[] {
  return items.filter(({ product }) => effectiveKitchenRouting(product) !== "NONE");
}
