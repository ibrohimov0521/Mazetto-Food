
/* global document, innerWidth, localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3477");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});

async function setup(width, canPrint = true) {
  const context = await browser.newContext({ viewport: { width, height: 850 }, hasTouch: width < 768 });
  await context.addInitScript((print) => {
    localStorage.setItem("mazetto.auth.session", JSON.stringify({
      user: {
        id: "queue-qa", isGlobalScope: true, roles: print ? ["SUPER_ADMIN"] : [],
        permissions: print ? ["*"] : ["ADMIN_ACCESS", "RECEIPT_VIEW"],
      },
      tokens: { accessToken: "queue-only", tokenType: "Bearer" },
    }));
  }, canPrint);
  const createdAt = new Date().toISOString();
  const branch = { id: "qa-branch", name: "Sinov filiali", code: "QA" };
  let jobs = [
    ["pending", "PENDING"], ["failed", "DEAD_LETTER"], ["printing", "PROCESSING"], ["done", "SUBMITTED"], ["history", "CANCELLED"],
  ].map(([id, status]) => ({
    id, status, branch, receipt: { receiptNumber: "QA-" + id, id: "receipt-" + id, total: "0" },
    createdAt, nextAttemptAt: createdAt, leaseExpiresAt: null, attemptCount: 1, maxAttempts: 5, attempts: [],
  }));
  const writes = [];
  let conflict = false;
  await context.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "POST" && url.pathname.endsWith("/receipts/print-jobs/cancel")) {
      const { ids } = request.postDataJSON();
      writes.push(ids);
      if (conflict) {
        jobs = jobs.map((job) => job.id === "failed" ? { ...job, status: "PROCESSING" } : job);
        return route.fulfill({ status: 409, json: { success: false, error: { message: "Chop navbati o‘zgardi." } } });
      }
      jobs = jobs.map((job) => ids.includes(job.id) ? { ...job, status: "CANCELLED" } : job);
      return route.fulfill({ json: { success: true, data: { count: ids.length, ids } } });
    }
    if (request.method() !== "GET") {
      assert.ok(!url.pathname.startsWith("/api/v1/receipts"), "Unexpected receipt mutation: " + url.pathname);
      return route.fulfill({ json: { success: true, data: {} } });
    }
    let data = [];
    if (url.pathname.endsWith("/receipts/print-jobs/error-count")) data = { count: jobs.filter((job) => job.status === "DEAD_LETTER").length };
    if (url.pathname.endsWith("/receipts/print-jobs")) {
      const statusFilter = url.searchParams.get("status");
      if (!statusFilter) assert.equal(url.searchParams.get("excludeCancelled"), "1");
      data = jobs.filter((job) => statusFilter ? job.status === statusFilter : job.status !== "CANCELLED");
    }
    return route.fulfill({ json: { success: true, data } });
  });
  const page = await context.newPage();
  await page.goto(new URL("/admin/receipts", base).href, { waitUntil: "domcontentloaded" });
  assert.equal(await page.locator("#admin-print-queue").count(), 0);
  await page.getByRole("tab", { name: /Chop navbati/ }).click();
  const queue = page.locator("#admin-print-queue");
  const item = (id) => queue.getByText("QA-" + id, { exact: true }).filter({ visible: true });
  await item("pending").waitFor({ timeout: 60_000 });
  return { context, page, queue, item, writes, conflict: () => { conflict = true; } };
}

try {
  for (const width of [360, 1440]) {
    const { context, page, queue, item, writes } = await setup(width);
    try {
      const checkbox = (id) => queue.getByRole("checkbox", { name: "Chop ishini tanlash: " + id, exact: true });
      const selectAll = queue.getByRole("checkbox", { name: width < 768 ? /rinayotganlarni belgilash/ : "Chop ishini tanlash: barchasi", exact: true });
      assert.ok(await checkbox("pending").isEnabled());
      assert.ok(await checkbox("failed").isEnabled());
      assert.ok(await checkbox("printing").isDisabled());
      assert.ok(await checkbox("done").isDisabled());
      assert.equal(await item("history").count(), 0);
      await checkbox("pending").check();
      await queue.getByText("1 ta chop ishi tanlandi").waitFor();
      const remove = queue.getByRole("button", { name: "Navbatdan olib tashlash", exact: true });
      await remove.click();
      const dialog = page.getByRole("dialog", { name: "Chop navbatidan olib tashlash" });
      await dialog.getByRole("button", { name: "Ortga", exact: true }).click();
      assert.deepEqual(writes, []);
      await selectAll.check();
      await queue.getByText("2 ta chop ishi tanlandi").waitFor();
      await remove.click();
      await dialog.getByRole("button", { name: "Navbatdan olib tashlash", exact: true }).click();
      await item("pending").waitFor({ state: "hidden" });
      await item("failed").waitFor({ state: "hidden" });
      assert.deepEqual(writes, [["pending", "failed"]]);
      assert.ok(await item("printing").isVisible());
      assert.ok(await item("done").isVisible());

      await queue.getByLabel("Navbat holati", { exact: true }).click();
      await page.getByRole("option", { name: "Bekor qilingan (tarix)", exact: true }).click();
      await item("history").waitFor();
      await item("pending").waitFor();
      assert.equal(await queue.getByRole("checkbox").count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      console.log("Print queue cancel & history:", width, "px OK");
    } finally { await context.close(); }
  }
  const { context, page, queue, item, writes, conflict } = await setup(390);
  try {
    conflict();
    await queue.getByRole("checkbox", { name: /rinayotganlarni belgilash/, exact: true }).check();
    await queue.getByRole("button", { name: "Navbatdan olib tashlash", exact: true }).click();
    await page.getByRole("dialog", { name: "Chop navbatidan olib tashlash" })
      .getByRole("button", { name: "Navbatdan olib tashlash", exact: true }).click();
    await page.getByText("Chop navbati o‘zgardi.", { exact: true }).waitFor();
    await queue.getByText("1 ta chop ishi tanlandi").waitFor();
    assert.ok(await item("pending").isVisible());
    assert.ok(await item("failed").isVisible());
    assert.equal(writes.length, 1);
    console.log("Print queue claim conflict: no partial change, refreshed eligibility OK");
  } finally { await context.close(); }

  const view = await setup(390, false);
  try {
    assert.equal(await view.queue.getByRole("checkbox").count(), 0);
    assert.equal(await view.queue.getByRole("button", { name: /qayta navbatga yuborish|Navbatdan olib tashlash/i }).count(), 0);
    assert.deepEqual(view.writes, []);
    console.log("Print queue view-only permissions OK");
  } finally { await view.context.close(); }
} finally {
  await browser.close();
}
