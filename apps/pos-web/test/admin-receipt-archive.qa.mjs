/* global document, innerWidth, localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3483");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});
const at = "2026-12-12T09:00:00.000Z";
const branch = { id: "qa-branch", code: "QA", name: "Sinov" };

try {
  for (const [width, writable] of [[360, true], [1440, true], [1440, false]]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, hasTouch: width < 768 });
    try {
      await context.addInitScript((canWrite) => {
        localStorage.setItem("mazetto.auth.session", JSON.stringify({
          user: { id: "qa-user", branchId: "qa-branch", isGlobalScope: false, roles: ["ADMIN"], permissions: canWrite ? ["ADMIN_ACCESS", "RECEIPT_VIEW", "RECEIPT_PRINT"] : ["ADMIN_ACCESS", "RECEIPT_VIEW"] },
          tokens: { accessToken: "fixture", tokenType: "Bearer" },
        }));
      }, writable);
      const receipts = [
        ["sale", "RECEIPT"],
        ["kitchen", "KITCHEN"],
        ["refund", "REFUND:qa"],
      ].map(([id, documentType]) => ({
        id, documentType, receiptNumber: "QA-" + id, total: "1000", printed: false,
        createdAt: at, orderId: "order-" + id, branch, archived: false,
      }));
      const writes = [];
      const queueReads = [];
      await context.route("**/api/v1/**", async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        let data = [];
        if (url.pathname.endsWith("/receipts") && req.method() === "GET") {
          const activeOnly = url.searchParams.get("archived");
          assert.ok(["true", "false"].includes(activeOnly), "Admin list explicitly chooses archive visibility");
          data = receipts.filter((receipt) => String(receipt.archived) === activeOnly);
        } else if (url.pathname.endsWith("/receipts/bulk/archive") && req.method() === "PATCH") {
          assert.ok(writable);
          const patch = req.postDataJSON();
          writes.push(patch);
          for (const receipt of receipts) if (patch.ids.includes(receipt.id)) receipt.archived = patch.archived;
          data = { updatedCount: patch.ids.length };
        } else if (url.pathname.endsWith("/receipts/print-jobs/error-count") && req.method() === "GET") {
          data = { count: 0 };
        } else if (url.pathname.endsWith("/receipts/print-jobs") && req.method() === "GET") {
          queueReads.push(url.searchParams.get("archived"));
        } else if (url.pathname.includes("/receipts")) {
          assert.fail("Unexpected receipt or print mutation: " + req.method() + " " + url.pathname);
        }
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      await page.goto(new URL("/admin/receipts", base).href, { waitUntil: "domcontentloaded" });
      const list = page.locator("#admin-receipt-list");
      const listed = (id) => list.getByText("QA-" + id, { exact: true }).filter({ visible: true });
      await listed("sale").waitFor({ timeout: 60_000 });
      await listed("kitchen").waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

      if (!writable) {
        assert.equal(await list.getByRole("checkbox").count(), 0);
        assert.deepEqual(writes, []);
        continue;
      }
      const selectAll = list.getByRole("checkbox", {
        name: width < 768 ? /rinayotganlarni belgilash/ : "Chekni tanlash: barchasi", exact: true,
      });
      if (width >= 768) {
        assert.equal(await list.getByRole("columnheader").first().getByRole("checkbox").count(), 1);
      }
      await selectAll.check();
      const bulk = list.getByRole("button", { name: "Tanlanganlarni arxivlash (3)", exact: true });
      await bulk.click();
      const archive = page.getByRole("dialog", { name: "Cheklarni arxivlash" });
      await archive.getByRole("button", { name: "Ortga", exact: true }).click();
      assert.deepEqual(writes, []);
      await bulk.click();
      await archive.getByRole("button", { name: "Arxivlash", exact: true }).click();
      await listed("sale").waitFor({ state: "hidden" });
      assert.deepEqual(writes, [{ ids: ["sale", "kitchen", "refund"], archived: true }]);

      await list.getByText("Filtrlar", { exact: true }).click();
      await list.getByLabel("Arxiv holati", { exact: true }).click();
      await page.getByRole("option", { name: "Arxivlangan", exact: true }).click();
      await listed("sale").waitFor();
      await listed("refund").waitFor();
      await selectAll.check();
      await list.getByRole("button", { name: "Arxivdan qaytarish (3)", exact: true }).click();
      await page.getByRole("dialog", { name: "Cheklarni arxivdan qaytarish" })
        .getByRole("button", { name: "Arxivdan qaytarish", exact: true }).click();
      await listed("sale").waitFor({ state: "hidden" });
      assert.deepEqual(writes, [
        { ids: ["sale", "kitchen", "refund"], archived: true },
        { ids: ["sale", "kitchen", "refund"], archived: false },
      ]);
      assert.deepEqual(queueReads, []);
      const queueRequest = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith("/receipts/print-jobs"));
      await page.getByRole("tab", { name: "Chop navbati", exact: true }).click();
      const pendingQueue = await queueRequest;
      await pendingQueue.response();
      assert.ok(queueReads.length > 0);
      assert.equal(queueReads.every((query) => query === null), true);
      console.log("Receipt selection, archive, and restore verified at " + width + "px.");
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
