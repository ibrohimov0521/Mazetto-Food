/* global document, localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_URL ?? "http://127.0.0.1:33336");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 600 } });
  await page.addInitScript(() => localStorage.setItem("mazetto.auth.session", JSON.stringify({
    user: { id: "qa-admin", email: "fixture@example.test", roles: ["SUPER_ADMIN"], permissions: ["*"], branchId: null },
    tokens: { accessToken: "qa", refreshToken: "qa", tokenType: "Bearer" },
  })));
  let posted = 0;
  await page.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/roles") && route.request().method() === "POST") posted++;
    const data = path.endsWith("/permissions") ? [
      { id: "menu-view", code: "MENU_VIEW", name: "Menyu" },
      ...Array.from({ length: 45 }, (_, i) => ({ id: `permission-${i}`, code: `FIXTURE_${i}`, name: `Sinov huquqi ${i}` })),
    ] : [];
    return route.fulfill({ json: { success: true, data } });
  });
  await page.goto(new URL("/admin/roles", base).href);
  await page.getByRole("button", { name: "Yangi maxsus rol" }).click();
  const dialog = page.getByRole("dialog");
  // QA spacer makes the actual production dialog overflow even when its groups are collapsed.
  await dialog.evaluate((el) => {
    const body = el.children[1];
    if (!body) throw new Error("Missing dialog body");
    el.style.height = "440px";
    el.style.maxHeight = "440px";
    el.style.overflowY = "auto";
    body.style.minHeight = "1300px";
    const footer = el.querySelector("[data-keyboard-actions]");
    if (footer) footer.style.position = "static";
  });
  const name = dialog.getByLabel("Rol nomi");
  const save = dialog.getByRole("button", { name: "Saqlash", exact: true });
  await dialog.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await save.scrollIntoViewIfNeeded();
  assert.ok(await dialog.evaluate(el => el.scrollTop > 0));
  await save.click();
  await dialog.getByText("Rol nomini kiriting.", { exact: true }).waitFor();
  await page.waitForFunction(() => {
    const block = document.querySelector("[role=dialog]");
    const field = block?.querySelector("[aria-invalid=true]");
    if (!block || !field) return false;
    return field.getBoundingClientRect().top >= block.getBoundingClientRect().top
      && field.getBoundingClientRect().bottom <= block.getBoundingClientRect().bottom;
  });
  assert.equal(posted, 0);
  assert.equal(await name.getAttribute("aria-invalid"), "true");
  console.log("Admin roles: custom submit scrolled a nested modal to the invalid field without sending a request.");
} finally {
  await browser.close();
}
