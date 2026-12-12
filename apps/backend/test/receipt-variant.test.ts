import assert from "node:assert/strict";
import test from "node:test";
import { queueTargetedReprint, writeReceiptRow } from "../src/modules/receipts/receipt-writer";
import { ReceiptsService } from "../src/modules/receipts/receipts.service";

const lines = [
  { productName: "Flash", variantName: "Standart" },
  { productName: "Chili", variantName: " ASOSIY " },
  { productName: "Lavash", variantName: "Katta" },
  { productName: "Cola", variantName: "0.5 L" },
].map((item) => ({
  ...item,
  quantity: { toFixed: () => "1.000", toString: () => "1" },
  totalPrice: { toFixed: () => "3.00" },
  notes: null,
  modifierSnapshot: null,
}));

const order = {
  id: "order-a", branchId: "branch-a", branch: { name: "Sergeli" },
  type: "TAKEAWAY", orderNumber: "M-101", displayOrderNumber: "101",
  items: lines, payments: [], total: { toFixed: () => "12.00" },
};

const oldContent = {
  items: [
    { name: "Flash", variant: "Standart", quantity: "1", total: "3.00", notes: "No ice" },
    { productName: "Chili", variantName: " ASOSIY ", quantity: "1", total: "3.00" },
    { name: "Lavash", variant: "Katta", quantity: "1", total: "3.00" },
    { name: "Cola", variant: "0.5 L", quantity: "1", total: "3.00" },
  ],
};

test("new sale and kitchen receipts and targeted reprints omit only placeholder labels", async () => {
  const written: Record<string, unknown>[] = [];
  const printed: Record<string, unknown>[] = [];
  const tx = {
    $executeRaw: async () => 1,
    receipt: {
      findUnique: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        written.push(data);
        return { id: "receipt-a", ...data };
      },
    },
    printer: {
      findMany: async () => [{ id: "p-a", type: "THERMAL", metadata: { printRoles: ["RECEIPT", "KITCHEN"] } }],
    },
    printJob: {
      create: async ({ data }: { data: Record<string, unknown> }) => printed.push(data),
      createMany: async ({ data }: { data: Record<string, unknown>[] }) => printed.push(...data),
    },
  } as never;
  for (const documentType of ["RECEIPT", "KITCHEN"] as const) {
    await writeReceiptRow(tx, order as never, { documentType });
    await queueTargetedReprint(tx, { id: "old", branchId: "branch-a", content: oldContent }, documentType, "reprint-" + documentType);
  }
  assert.equal(written.length, 2);
  assert.equal(printed.length, 4);
  for (const row of [...written.map((row) => row.content), ...printed.map((row) => row.payload)]) {
    assert.deepEqual((row as { items: { variant: string | null }[] }).items.map((item) => item.variant), [null, null, "Katta", "0.5 L"]);
  }
  assert.equal(oldContent.items[0]?.variant, "Standart");
  assert.equal(oldContent.items[1]?.variantName, " ASOSIY ");
});

test("LAN print emits clean labels for both the issued snapshot and older fallback", () => {
  const service = new ReceiptsService({} as never);
  for (const content of [oldContent, {}]) {
    const commands = service["buildEscPos"]({
      branch: order.branch,
      order,
      content,
      documentType: "RECEIPT",
      total: order.total,
      createdAt: new Date("2026-12-12T06:00:00Z"),
    } as never).commands;
    assert.deepEqual(commands.filter((c) => c.type === "item").map((c) => "name" in c ? c.name : null),
      ["Flash", "Chili", "Lavash Katta", "Cola 0.5 L"]);
  }
});
