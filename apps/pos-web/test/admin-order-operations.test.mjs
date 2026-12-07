import assert from "node:assert/strict";
import test from "node:test";
import {
  courierStage,
  kitchenTicketStatus,
  orderListHref,
  orderDocumentLabel,
} from "../components/admin/order-operations.ts";
import { receiptPrintState } from "../components/admin/receipt-print-state.ts";

test("operations cards distinguish kitchen tickets, deliveries and local handoffs", () => {
  assert.deepEqual(kitchenTicketStatus("COOKING"), { label: "Tayyorlanmoqda", tone: "info" });
  assert.equal(kitchenTicketStatus("NOT_AVAILABLE").tone, "neutral");
  assert.equal(courierStage("DELIVERY", "SERVED").label, "Yo‘lda");
  assert.equal(courierStage("DELIVERY", "COMPLETED").label, "Yetkazildi");
  assert.equal(courierStage("DELIVERY", "CANCELLED").tone, "danger");
  assert.equal(courierStage("TAKEAWAY", "SERVED").label, "Yetkazish talab qilinmaydi");
});

test("printer queue, errors, and driver acknowledgement do not claim on-paper printing", () => {
  assert.equal(orderDocumentLabel("KITCHEN"), "Oshxona cheki");
  assert.equal(orderDocumentLabel("RECEIPT"), "Mijoz cheki");
  assert.equal(orderDocumentLabel("REFUND-CASH"), "Pul qaytarish cheki");
  assert.equal(receiptPrintState({ printed: false, printJobs: [{ status: "PENDING" }] }).label, "Printer navbatida");
  assert.equal(receiptPrintState({ printed: false, printJobs: [{ status: "SUBMITTED" }] }).note, "Qog‘ozni tekshiring");
  assert.equal(receiptPrintState({ printed: true, printJobs: [{ status: "DEAD_LETTER" }] }).tone, "danger");
  assert.match(receiptPrintState({ printed: true }).label, /Qo‘lda belgilangan/);
  assert.match(receiptPrintState({ printed: false }).label, /Tasdiq yo‘q/);
});

test("admin-order back link preserves filters only in its own local route", () => {
  assert.equal(
    orderListHref("search=WEB%2F123&offset=25&branchId=branch-a&returnTo=https://example.com"),
    "/admin/orders?branchId=branch-a&search=WEB%2F123&offset=25",
  );
  assert.equal(orderListHref("https://example.com"), "/admin/orders");
});
