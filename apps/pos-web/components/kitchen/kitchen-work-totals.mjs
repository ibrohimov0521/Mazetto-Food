const inPreparation = new Set(["NEW", "ACCEPTED", "COOKING"]);
const closedOrder = new Set(["SERVED", "COMPLETED", "CANCELLED"]);

function thousandths(value) {
  const parts = /^(\d{1,7})(?:\.(\d{1,3}))?$/.exec(String(value));
  if (!parts) return 0;
  return Number(parts[1]) * 1000 + Number((parts[2] ?? "").padEnd(3, "0"));
}

function modifierDetails(snapshot, itemId) {
  if (snapshot == null) return { key: [], label: "" };
  if (!Array.isArray(snapshot)) return { key: ["unknown", itemId], label: "Qo‘shimcha: chiptani ko‘ring" };
  const entries = [];
  for (const modifier of snapshot) {
    const name = typeof modifier?.name === "string" ? modifier.name.trim() : "";
    const quantity = thousandths(modifier?.quantity ?? 1);
    if (!name || !quantity) return { key: ["unknown", itemId], label: "Qo‘shimcha: chiptani ko‘ring" };
    const id = modifier.id ?? modifier.modifierId ?? modifier.code ?? name;
    entries.push({ id, name, quantity, key: JSON.stringify([id, name, quantity]) });
  }
  entries.sort((a, b) => a.key.localeCompare(b.key));
  return {
    key: entries.map((entry) => entry.key),
    label: entries.map(({ name, quantity }) => quantity === 1000 ? name : `${name} ×${quantity / 1000}`).join(", "),
  };
}

export function kitchenWorkTotals(tickets) {
  const groups = new Map();
  const seenOrderItems = new Set();
  // A newer active or ready revision supersedes an older snapshot of the same order item.
  const newestFirst = [...tickets].sort((a, b) => (b.revisionNumber ?? 1) - (a.revisionNumber ?? 1));
  for (const ticket of newestFirst) {
    const order = ticket.order;
    if (closedOrder.has(order.status)) continue;
    const orderItems = new Map(order.items.map((item) => [item.id, item]));
    for (const item of ticket.items) {
      const stableKey = item.orderItemId ? JSON.stringify([order.id, item.orderItemId]) : item.id;
      if (seenOrderItems.has(stableKey)) continue;
      seenOrderItems.add(stableKey);
      if (!inPreparation.has(ticket.status) || (item.status && item.status !== "ACTIVE")) continue;
      const quantity = thousandths(item.quantity);
      if (quantity === 0) continue;
      const original = orderItems.get(item.orderItemId);
      const branch = order.branch?.name ?? "";
      const station = item.stationRouting ?? "NONE";
      const printer = item.printerNameSnapshot ?? "";
      const mods = modifierDetails(item.modifierSnapshot, item.id);
      const note = item.notes?.trim() ?? "";
      const key = JSON.stringify([
        order.branchId ?? order.branch?.id ?? branch,
        station, item.printerIdSnapshot ?? printer,
        original?.productId ?? item.productName, item.productName,
        original?.variantId ?? item.variantName ?? "", item.variantName ?? "",
        mods.key, note,
      ]);
      const existing = groups.get(key);
      if (existing) existing.thousandths += quantity;
      else groups.set(key, {
        key, thousandths: quantity, product: item.productName, variant: item.variantName ?? "",
        modifiers: mods.label, note, branch, station, printer,
      });
    }
  }
  return [...groups.values()].sort((a, b) =>
    b.thousandths - a.thousandths || a.product.localeCompare(b.product, "uz") || a.key.localeCompare(b.key),
  );
}
