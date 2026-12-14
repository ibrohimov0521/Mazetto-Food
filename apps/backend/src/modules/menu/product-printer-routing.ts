function isKitchenPrinterRouting(
  routing: string | null | undefined,
): boolean {
  // BAR is a legacy route that still prints on the kitchen path.
  return (
    routing === null ||
    routing === undefined ||
    routing === "KITCHEN" ||
    routing === "BAR"
  );
}

export function kitchenRoutedItems<
  T extends { product?: { printerRouting?: string | null } | null },
>(items: T[]): T[] {
  return items.filter((item) =>
    isKitchenPrinterRouting(item.product?.printerRouting),
  );
}

/** Screen workflow is independent of the kitchen printer. NONE remains excluded. */
export function kitchenDisplayItems<
  T extends { product?: { printerRouting?: string | null } | null },
>(items: T[]): T[] {
  return items.filter(({ product }) =>
    product?.printerRouting === "RECEIPT" ||
    isKitchenPrinterRouting(product?.printerRouting),
  );
}
