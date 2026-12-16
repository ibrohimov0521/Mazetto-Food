/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = new URL(
  process.env.POS_DELIVERY_QA_URL ?? "http://127.0.0.1:3467",
);
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
});
try {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    permissions: ["geolocation"],
    geolocation: { latitude: 41.224173, longitude: 69.222146, accuracy: 15 },
  });
  if (process.env.MAZETTO_QA_OLDER_WEBVIEW === "1") {
    await ctx.addInitScript(() => {
      Object.defineProperty(globalThis.AbortSignal, "any", { value: undefined, configurable: true });
      Object.defineProperty(globalThis.AbortSignal, "timeout", { value: undefined, configurable: true });
    });
  }
  const requests = [];
  const branch = { id: "branch-qa", name: "QA" };
  const role = {
    id: "courier-user-qa",
    employeeId: "courier-qa",
    branchId: branch.id,
    roles: ["COURIER"],
    permissions: [
      "COURIER_DELIVERY_VIEW",
      "COURIER_DELIVERY_UPDATE",
      "SHIFT_VIEW_OWN",
    ],
  };
  await ctx.addInitScript(
    (user) =>
      localStorage.setItem(
        "mazetto.auth.session",
        JSON.stringify({
          user,
          tokens: { accessToken: "fixture", tokenType: "Bearer" },
        }),
      ),
    role,
  );
  const fixture = (id, paid) => ({
    id,
    status: "READY",
    deliveryAddress: "QA manzil",
    deliveryLocation: { latitude: 41.221392, longitude: 69.223942 },
    createdAt: "2026-12-11T10:00:00Z",
    customer: { name: "QA Mijoz", phone: "+998901234567" },
    branch,
    order: {
      orderNumber: id,
      displayOrderNumber: id,
      status: "SERVED",
      version: 3,
      servedById: "courier-qa",
      total: "32000",
      outstandingAmount: paid ? "0" : "32000",
      paymentStatus: paid ? "PAID" : "PENDING",
      items: [],
    },
  });
  let orders = [fixture("QA201", false), fixture("QA202", true)];
  await ctx.route("**/api/v1/**", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
    const path = url.pathname;
    let data = [];
    if (path.endsWith("/courier/orders")) data = orders;
    if (path.endsWith("/courier/tracking/eligible")) {
      data = { orderIds: orders.filter(order => order.id === "QA201").map(order => order.id) };
    }
    if (path.endsWith("/QA201/location")) {
      if (req.method() === "POST") data = { sessionId: "synthetic-location-session" };
      if (req.method() === "PATCH") data = { updatedAt: new Date().toISOString() };
    }
    if (path.endsWith("/navigation")) {
      const origin = { latitude: 41.224173, longitude: 69.222146 };
      const destination = { latitude: 41.221392, longitude: 69.223942 };
      data = { status: "active", origin, destination, route: {
        geometry: [[origin.latitude, origin.longitude], [destination.latitude, destination.longitude]],
        durationSeconds: 180, distanceMeters: 1170,
        steps: [{ type: "depart", distanceMeters: 180 }, { type: "turn", modifier: "right", distanceMeters: 990 }],
      } };
    }
    if (path.endsWith("/courier/payment-methods"))
      data = [{ code: "CASH" }, { code: "CARD" }];
    if (path.endsWith("/cash-register/courier-shift"))
      data = {
        id: "courier-shift-qa",
        status: "OPEN",
        shiftNumber: 1,
        currentCash: "0",
      };
    if (
      req.method() === "PATCH" &&
      /\/courier\/orders\/[^/]+\/status$/.test(path)
    ) {
      const id = path.split("/").at(-2);
      requests.push({ id, body: req.postDataJSON() });
      orders = orders.filter((item) => item.id !== id);
      data = {};
    }
    return route.fulfill({ json: { success: true, data } });
  });
  const page = await ctx.newPage();
  await page.route("https://tile.openstreetmap.org/**", route => route.abort());
  const uploaded = page.waitForResponse(response =>
    response.url().endsWith("/courier/orders/QA201/location") &&
    response.request().method() === "PATCH" && response.ok());
  await page.goto(new URL("/courier", base).href, {
    waitUntil: "domcontentloaded",
  });
  const uploadedPosition = (await uploaded).request().postDataJSON();
  assert.equal(uploadedPosition.sessionId, "synthetic-location-session");
  assert.equal(uploadedPosition.latitude, 41.224173);
  assert.equal(uploadedPosition.longitude, 69.222146);
  const panel = page.getByRole("dialog");
  for (const [id, pending] of [
    ["QA201", true],
    ["QA202", false],
  ]) {
    const order = page
      .getByRole("article")
      .filter({ has: page.getByRole("heading", { name: "#" + id }) });
    const button = order.getByRole("button", { name: "Yo‘lni ochish" });
    await button.waitFor({ timeout: 45000 });
    const signal = order.getByText(
      pending ? /Olinadigan to‘lov:.*32.000/ : "To‘langan. Pul olinmaydi.",
    );
    assert.ok((await signal.boundingBox()).y < (await button.boundingBox()).y);
    await button.click();
    await panel.getByText("O‘ngga buriling", { exact: true }).waitFor();
    assert.equal(await panel.getByRole("region", { name: "Yetkazish marshruti xaritasi" }).count(), 1);
    await panel.locator(".leaflet-overlay-pane path").first().waitFor();
    for (const pin of ["courier", "finish"]) {
      const marker = panel.locator(`.mazetto-map-marker--${pin}`);
      assert.equal(await marker.count(), 1);
      assert.equal(await marker.getAttribute("tabindex"), null);
      await marker.locator("svg[aria-hidden=true]").waitFor();
    }
    assert.equal(ctx.pages().length, 1, "Navigation stays inside Mazetto");
    await panel.getByRole("button", { name: "Manzilga yetdim" }).click();
    if (pending) {
      const card = panel.getByRole("radio", { name: "Karta" });
      await card.waitFor();
      assert.equal(
        await panel.getByRole("button", { name: "Tasdiqlash" }).isEnabled(),
        false,
      );
      await card.check();
      await panel.getByText(/Terminalda karta/).waitFor();
    } else {
      assert.equal(await panel.getByRole("radio").count(), 0);
    }
    await panel.getByRole("button", { name: "Tasdiqlash" }).click();
    await panel.waitFor({ state: "hidden" });
  }
  assert.deepEqual(requests, [
    {
      id: "QA201",
      body: {
        status: "COMPLETED",
        expectedVersion: 3,
        shiftId: "courier-shift-qa",
        paymentMethodCode: "CARD",
        amount: 32000,
      },
    },
    { id: "QA202", body: { status: "COMPLETED", expectedVersion: 3 } },
  ]);
  console.log(
    "Courier: foreground GPS, in-app navigation, and payment selection pass" +
      (process.env.MAZETTO_QA_OLDER_WEBVIEW === "1" ? " without newer AbortSignal APIs." : "."),
  );
} finally {
  await browser.close();
}
