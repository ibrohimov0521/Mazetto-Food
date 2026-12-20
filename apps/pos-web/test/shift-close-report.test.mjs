import assert from "node:assert/strict";
import test from "node:test";
import { createShiftReportPrintPayload, groupShiftOrders, readAllShiftOrders, shiftReportHtml, sumAmounts } from "../lib/shift-close-report.mjs";

test("shift close report includes every order in its proper status group", () => {
  const orders = [
    { id: "a", status: "SERVED", total: "12000" },
    { id: "b", status: "CANCELLED", total: "9000" },
    { id: "c", status: "PREPARING", total: "25000" },
    { id: "d", status: "COMPLETED", total: "14000" },
  ];

  const groups = groupShiftOrders(orders);
  assert.deepEqual(groups.map(({ key, orders: rows, total }) => ({
    key,
    ids: rows.map(({ id }) => id),
    total,
  })), [
    { key: "completed", ids: ["a", "d"], total: 26000 },
    { key: "cancelled", ids: ["b"], total: 9000 },
    { key: "in-progress", ids: ["c"], total: 25000 },
  ]);
  assert.equal(groups.flatMap(({ orders: rows }) => rows).length, orders.length);
});

test("invalid amounts make the total unknown instead of silently reporting less revenue", () => {
  const groups = groupShiftOrders([
    { id: "a", status: "COMPLETED", total: "10000" },
    { id: "b", status: "COMPLETED", total: "invalid" },
  ]);

  assert.equal(groups[0].total, null);
});

test("decimal totals and missing values are handled explicitly", () => {
  assert.equal(sumAmounts(["0.1", "0.2"]), 0.3);
  assert.equal(sumAmounts(["1", null]), null);
  assert.equal(sumAmounts(["1", ""]), null);
  assert.equal(sumAmounts([]), 0);
});

test("report hides order detail and sorts escaped product totals by units", () => {
  const html = shiftReportHtml({ shiftNumber: 7, salesTotal: "5000", branch: { name: "<script>bad</script>" } }, [
    { id: '"unsafe', orderNumber: "A-1", status: "SERVED", total: "10000", items: [{ quantity: "1", productName: "Tea & cake", status: "CANCELLED" }] },
    { id: "b", orderNumber: "B-2", status: "CANCELLED", total: "3000", items: [] },
  ], false, [{ productName: "Tea & cake", quantity: "2" }, { productName: "Burger <large>", quantity: "11" }]);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /Burger &lt;large&gt;<\/td><td>11/);
  assert.ok(html.indexOf("Burger &lt;large&gt;") < html.indexOf("Tea &amp; cake"));
  assert.doesNotMatch(html, /data-order-id|#A-1|#B-2|Buyurtmalar summasi|10.000|3.000/);
  assert.match(html, /Jami savdo tushumi/);
  assert.match(html, /Buyurtmalar soni: 2/);
  assert.doesNotMatch(html, /Yakunlangan savdo:/);
});

test("loads every page, including more than 200 shift orders", async () => {
  const orders = Array.from({ length: 205 }, (_, i) => ({ id: String(i) }));
  const offsets = [];
  const result = await readAllShiftOrders("shift", async (id, offset) => {
    assert.equal(id, "shift");
    offsets.push(offset);
    return orders.slice(offset, offset + 100);
  });
  assert.deepEqual(result, orders);
  assert.deepEqual(offsets, [0, 100, 200]);
});

test("repeated pages cannot loop forever or silently duplicate orders", async () => {
  const page = Array.from({ length: 100 }, (_, i) => ({ id: String(i) }));
  await assert.rejects(readAllShiftOrders("shift", async () => page), /ro'yxati o'zgardi/);
});

test("shift printer payload contains only the report data and is branch-bound", () => {
  const payload = createShiftReportPrintPayload({
    id: "shift-1",
    shiftNumber: 12,
    employeeId: "employee-1",
    branch: { id: "branch-1", name: "Sergeli", internalSecret: "omit" },
    employee: { firstName: "Ali", lastName: "Valiyev", password: "omit" },
    payments: [{ method: "CASH", amount: "10" }],
  }, [
    {
      id: "order-1",
      orderNumber: "M-1",
      displayOrderNumber: 1,
      status: "SERVED",
      total: "10000",
      items: [{ productName: "Lavash", quantity: "1", private: "omit" }],
      payment: { secret: "omit" },
    },
  ], "request-1", false, [{ productName: "Lavash", quantity: "1", internal: "omit" }]);

  assert.equal(payload.documentType, "SHIFT_REPORT");
  assert.equal(payload.branchId, "branch-1");
  assert.equal(payload.requestId, "request-1");
  assert.equal(payload.shift.employeeId, "employee-1");
  assert.deepEqual(payload.orders, []);
  assert.equal(payload.shift.orderCount, 1);
  assert.deepEqual(payload.productSales, [{ productName: "Lavash", quantity: "1" }]);
  assert.doesNotMatch(JSON.stringify(payload), /10000|order-1|M-1/);
  assert.equal("payments" in payload.shift, false);
  assert.equal("internalSecret" in payload.shift.branch, false);
  assert.throws(
    () => createShiftReportPrintPayload({ id: "shift-1", branch: { id: "" } }, [], "request-2"),
    /ma'lumoti noto'g'ri/,
  );
});

test("report does not turn missing or blank shift amounts into zero", () => {
  const html = shiftReportHtml({
    shiftNumber: 8,
    expectedCash: null,
    closingBalance: "",
    cashDifference: "  ",
    salesTotal: "0",
  }, []);

  assert.match(html, /Kutilgan naqd<\/dt><dd>Ma&#39;lumot yo&#39;q/);
  assert.match(html, /Haqiqiy naqd<\/dt><dd>Ma&#39;lumot yo&#39;q/);
  assert.match(html, /Farq<\/dt><dd>Ma&#39;lumot yo&#39;q/);
  assert.match(html, /Jami savdo tushumi<\/dt><dd>0 so&#39;m/);
  assert.match(html, /Tanishlarga tushumi<\/dt><dd>Ma&#39;lumot yo&#39;q/);
});
test("compact report never prints selected-shift order details", () => {
  const shift = { id: "selected", shiftNumber: 23, branch: { id: "branch", name: "Sergeli" } };
  const orders = [
    { id: "picked", orderNumber: "Q-1", status: "PREPARING", total: "4000", items: [{ productName: "Private & long menu name", quantity: 10 }] },
    { id: "cancelled", orderNumber: "Q-2", status: "CANCELLED", total: "5000", items: [] },
  ];
  const html = shiftReportHtml(shift, orders, true);
  assert.match(html, /Smena #23 hisoboti/);
  assert.match(html, /Ochiq smena: yakuniy hisobot emas/);
  assert.doesNotMatch(html, /#Q-1/);
  assert.doesNotMatch(html, /#Q-2/);
  assert.match(html, /Buyurtmalar soni: 2/);
  assert.doesNotMatch(html, /Private|Buyurtma \/ tarkibi|Topshirilgan \/ yakunlangan: 0/);
  assert.match(shiftReportHtml({ ...shift, closedAt: "2026-12-09T16:00:00Z" }, [], true, []), /Sotilgan mahsulot yo'q/);
  const payload = createShiftReportPrintPayload(shift, orders, "print-1", true);
  assert.equal(payload.reportFormat, "COMPACT_ORDERS");
  assert.deepEqual(payload.orders, []);
  assert.equal(payload.shift.orderCount, 2);
});

test("printed shift and Desktop payload include every method and collected total", () => {
  const shift = { id: "shift", shiftNumber: 1, branch: { id: "branch" },
    cashTotal: "1000", terminalTotal: "2000", clickTotal: "3000", paymeTotal: "4000",
    familiarTotal: "6000", otherPaymentTotal: "5000", salesTotal: "21000",
  };
  const html = shiftReportHtml(shift, []);
  assert.match(html, /Naqd tushum<\/dt><dd>1.000/);
  assert.match(html, /Karta tushumi<\/dt><dd>2.000/);
  const payload = createShiftReportPrintPayload(shift, [], "qa-cash-card");
  assert.equal(payload.shift.cashTotal, "1000");
  assert.equal(payload.shift.terminalTotal, "2000");
  assert.equal(payload.shift.clickTotal, "3000");
  assert.equal(payload.shift.paymeTotal, "4000");
  assert.equal(payload.shift.otherPaymentTotal, "5000");
  assert.equal(payload.shift.familiarTotal, "6000");
  assert.equal(payload.shift.salesTotal, "21000");
  assert.match(html, /Click tushumi<\/dt><dd>3.000/);
  assert.match(html, /Pay me tushumi<\/dt><dd>4.000/);
  assert.match(html, /Boshqa to&#39;lovlar<\/dt><dd>5.000/);
  assert.match(html, /Tanishlarga tushumi<\/dt><dd>6.000/);
  assert.match(html, /Jami savdo tushumi<\/dt><dd>21.000/);
});
