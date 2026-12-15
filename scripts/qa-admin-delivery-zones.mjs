import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = process.env.POS_WEB_URL ?? "http://127.0.0.1:3001";
const tiers = [
  { maxKm: 1, fee: 0 },
  { maxKm: 2, fee: 10000 },
  { maxKm: 3, fee: 30000 },
  { maxKm: 4, fee: 30000 },
  { maxKm: 5, fee: 35000 },
];
const settings = [
  { key: "customer_delivery_enabled", value: "true", rule: { kind: "bool", fallback: false } },
  { key: "customer_delivery_fee", value: "10000", rule: { kind: "int", min: 0, max: 1000000, fallback: 0 } },
  { key: "customer_free_delivery_radius_meters", value: "1000", rule: { kind: "int", min: 0, max: 50000, fallback: 1000 } },
  { key: "customer_delivery_tiers", value: JSON.stringify(tiers), rule: { kind: "delivery-tiers", fallback: "[]" } },
];
const browser = await chromium.launch();
try {
  for (const width of [360, 1600]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    let zoneValue = JSON.stringify(tiers);
    const writes = [];
    await page.addInitScript(() => {
      localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "qa-admin", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true },
        tokens: { accessToken: "qa", refreshToken: "qa", tokenType: "Bearer" },
      }));
    });
    await page.route("**/api/v1/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === "PATCH") {
        const key = path.split("/").at(-1);
        const { value } = request.postDataJSON();
        writes.push(key);
        if (key === "customer_delivery_tiers") zoneValue = value;
      }
      const data = path.endsWith("/settings") ? settings.map((row) => ({
        ...row,
        value: row.key === "customer_delivery_tiers" ? zoneValue : row.value,
        isStored: true, isPublic: true, affectsCustomer: true,
        fallback: String(row.rule.fallback),
      })) : [];
      await route.fulfill({ json: { success: true, data } });
    });
    await page.goto(`${baseUrl}/admin/settings`);
    const editor = page.getByRole("region", { name: "Onlayn yetkazib berish zonalari" });
    await editor.waitFor();
    assert.equal(await page.getByLabel("Yetkazish narxi", { exact: true }).count(), 0);
    assert.equal(await page.getByLabel("Tekin yetkazish radiusi", { exact: true }).count(), 0);
    assert.equal(await page.getByRole("switch", { name: "Yetkazib berish", exact: true }).count(), 1);
    for (const [index, tier] of tiers.entries()) {
      assert.equal(await editor.getByLabel(`Radiusgacha, km (${index + 1})`).inputValue(), String(tier.maxKm));
      assert.equal(await editor.getByLabel(`Yetkazish narxi, so‘m (${index + 1})`).inputValue(), String(tier.fee));
    }
    await editor.getByText(/Maksimal radius: 5 km/).waitFor();
    const fee = editor.getByLabel("Yetkazish narxi, so‘m (2)");
    await fee.fill("11000");
    await editor.getByRole("button", { name: "Saqlash", exact: true }).click();
    await page.getByRole("dialog").waitFor();
    assert.deepEqual(writes, []);
    await page.getByRole("button", { name: "Tasdiqlayman va saqlayman" }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.deepEqual(writes, ["customer_delivery_tiers"]);
    assert.deepEqual(JSON.parse(zoneValue), tiers.map((tier, i) => i === 1 ? { ...tier, fee: 11000 } : tier));
    await page.reload();
    await fee.waitFor();
    assert.equal(await fee.inputValue(), "11000");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.close();
    console.log(`delivery zones ${width}px: passed`);
  }
} finally {
  await browser.close();
}
