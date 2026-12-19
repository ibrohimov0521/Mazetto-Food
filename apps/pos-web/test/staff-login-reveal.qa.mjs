import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:39785");
assert.equal(origin.hostname, "127.0.0.1", "Use the local login preview only");
const browser = await chromium.launch();
try {
  for (const width of [320, 390, 768, 1440]) {
    const ctx = await browser.newContext({ viewport: { width, height: 844 } });
    let writes = 0;
    try {
      await ctx.route("**/*", (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin !== origin.origin) return route.abort();
        if (req.method() !== "GET") { writes++; return route.abort(); }
        if (url.pathname.startsWith("/api/")) return route.fulfill({ json: { data: null } });
        return route.continue();
      });
      const page = await ctx.newPage();
      await page.goto(new URL("/login", origin).href);
      const field = page.getByLabel("Parol", { exact: true });
      const toggle = page.getByRole("button", { name: "Parol ko‘rinishi" });
      assert.equal(await field.getAttribute("type"), "password");
      assert.equal(await field.getAttribute("autocomplete"), "current-password");
      assert.ok(await toggle.isDisabled());
      const help = page.getByText(/Restoran administratoriga murojaat/);
      await help.waitFor();
      assert.equal(await field.getAttribute("aria-describedby"), await help.getAttribute("id"));
      assert.equal(await toggle.getAttribute("aria-controls"), await field.getAttribute("id"));
      await field.fill("Not-a-production-credential");
      await toggle.focus();
      await toggle.press("Space");
      assert.equal(await field.getAttribute("type"), "text");
      assert.equal(await toggle.getAttribute("aria-pressed"), "true");
      assert.equal(await field.inputValue(), "Not-a-production-credential");
      assert.ok(await toggle.evaluate((node) => node.getBoundingClientRect().height >= 44));
      await toggle.press("Enter");
      assert.equal(await field.getAttribute("type"), "password");
      assert.equal(await toggle.getAttribute("aria-pressed"), "false");
      assert.equal(writes, 0, "Password reveal and hide do not submit the form");
      console.log(width + ": masked, keyboard reveal/hide, reset help, no writes");
    } finally { await ctx.close(); }
  }
} finally { await browser.close(); }
