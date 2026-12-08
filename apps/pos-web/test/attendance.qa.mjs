/* global document, localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(
  process.env.ATTENDANCE_WEB_QA_URL ?? "http://127.0.0.1:3483",
);
assert.equal(base.hostname, "127.0.0.1");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
});
const user = {
  id: "qa-staff",
  employeeId: "qa-employee",
  branchId: "qa-branch",
  tenantId: "qa-tenant",
  membershipId: "qa-membership",
  tenantFeatures: ["STAFF_ATTENDANCE"],
  roles: ["CASHIER"],
  permissions: ["POS_USE", "SHIFT_VIEW_OWN", "PAYMENT_CREATE"],
};

async function fixture({ width, features, enabled = true, native = false }) {
  const context = await browser.newContext({
    viewport: { width, height: 840 },
    hasTouch: width < 768,
    isMobile: width < 768,
    ...(native ? { userAgent: "MAZETTO-Desktop/0.1.129" } : {}),
  });
  await context.addInitScript(
    (sessionUser) => {
      localStorage.setItem(
        "mazetto.auth.session",
        JSON.stringify({
          user: sessionUser,
          tokens: { accessToken: "synthetic-attendance", tokenType: "Bearer" },
        }),
      );
    },
    { ...user, tenantFeatures: features },
  );
  let gets = 0;
  let status = "OFF_DUTY";
  let events = [];
  let loseStartResponse = true;
  const keys = [];
  const failures = [];
  await context.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    if (!path.includes("/attendance/")) {
      const data = path.endsWith("/cash-register/shift") ? null : [];
      return route.fulfill({ json: { success: true, data } });
    }
    if (req.headers().authorization !== "Bearer synthetic-attendance") {
      failures.push("Attendance lost staff auth");
    }
    if (path.endsWith("/events")) {
      const { action } = req.postDataJSON();
      const key = req.headers()["idempotency-key"];
      assert.match(key, /^[0-9a-f-]{36}$/);
      keys.push([action, key]);
      if (loseStartResponse && action === "START") {
        loseStartResponse = false;
        // Server recorded the action but its response was lost.
        status = "WORKING";
        events = [
          { action, sequence: 1, occurredAt: "2026-12-09T02:00:00.000Z" },
        ];
        return route.abort("failed");
      }
      if (action !== "START") {
        status = { BREAK: "ON_BREAK", RESUME: "WORKING", END: "OFF_DUTY" }[
          action
        ];
        events.unshift({
          action,
          sequence: events.length + 1,
          occurredAt: "2026-12-09T02:01:00.000Z",
        });
      }
      return route.fulfill({
        json: {
          success: true,
          data: { event: events[0], replayed: action === "START" },
        },
        status: 201,
      });
    }
    gets += 1;
    if (!enabled)
      return route.fulfill({ json: { success: false }, status: 404 });
    return route.fulfill({
      json: {
        success: true,
        data: {
          timezone: "Asia/Tashkent",
          state: status,
          events: url.searchParams.has("before") ? [] : events,
          nextBefore: null,
        },
      },
    });
  });
  const page = await context.newPage();
  return {
    context,
    page,
    keys,
    failures,
    get gets() {
      return gets;
    },
  };
}

try {
  for (const width of [360, 1440]) {
    const f = await fixture({ width, features: ["STAFF_ATTENDANCE"] });
    try {
      const { context, page, keys } = f;
      await page.goto(new URL("/attendance", base).href);
      await page.getByRole("button", { name: "Ishni boshlash" }).waitFor();
      await page.getByRole("button", { name: "Profil menyusi" }).click();
      await page.getByRole("menuitem", { name: "Davomat" }).waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Ishni boshlash" }).click();
      await page
        .getByRole("alert")
        .filter({ hasText: "Server tasdig‘i kelmadi" })
        .waitFor();
      assert.equal(
        await page.getByRole("button", { name: "Ishni boshlash" }).isDisabled(),
        true,
      );
      await page
        .getByRole("button", { name: "Amalni qayta tekshirish" })
        .click();
      await page.getByRole("button", { name: "Tanaffusni boshlash" }).waitFor();
      assert.deepEqual(keys[0], keys[1]);
      await page.getByRole("button", { name: "Tanaffusni boshlash" }).click();
      await page.getByRole("button", { name: "Ishga qaytish" }).waitFor();
      await page.getByRole("button", { name: "Ishga qaytish" }).click();
      await page.getByRole("button", { name: "Tanaffusni boshlash" }).waitFor();
      await page.getByRole("button", { name: "Ishni yakunlash" }).click();
      await page.getByRole("button", { name: "Ishni boshlash" }).waitFor();
      assert.equal(await page.locator("time[datetime]").count(), 4);
      assert.equal(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
        true,
      );
      await context.setOffline(true);
      await page
        .getByText("Internet yo‘q. Davomat oflayn qayd etilmaydi.")
        .waitFor();
      assert.equal(
        await page.getByRole("button", { name: "Ishni boshlash" }).count(),
        0,
      );
      assert.equal(await page.locator("time[datetime]").count(), 0);
      assert.deepEqual(
        keys.map(([a]) => a),
        ["START", "START", "BREAK", "RESUME", "END"],
      );
      assert.deepEqual(f.failures, []);
    } finally {
      await f.context.close();
    }
  }

  const off = await fixture({
    width: 360,
    features: ["STAFF_ATTENDANCE"],
    enabled: false,
  });
  try {
    await off.page.goto(new URL("/attendance", base).href);
    await off.page
      .getByText("Davomat bu filial yoki hisob uchun hozir ochiq emas.")
      .waitFor();
    await Promise.all([
      off.page.waitForResponse((r) =>
        r.url().includes("attendance/me?before=1"),
      ),
      off.page.getByRole("button", { name: "Profil menyusi" }).click(),
    ]);
    assert.equal(
      await off.page.getByRole("menuitem", { name: "Davomat" }).count(),
      0,
    );
  } finally {
    await off.context.close();
  }

  for (const native of [true, false]) {
    const hidden = await fixture({
      width: 1440,
      features: native ? ["STAFF_ATTENDANCE"] : [],
      native,
    });
    try {
      await hidden.page.goto(new URL("/attendance", base).href);
      if (native)
        await hidden.page
          .getByText("Davomatni bog‘langan telefonda", { exact: false })
          .waitFor();
      else
        await hidden.page.waitForURL((url) => url.pathname !== "/attendance");
      await hidden.page.getByRole("button", { name: "Profil menyusi" }).click();
      assert.equal(
        await hidden.page.getByRole("menuitem", { name: "Davomat" }).count(),
        0,
      );
      assert.equal(hidden.gets, 0);
    } finally {
      await hidden.context.close();
    }
  }
  console.log(
    "Attendance Chrome QA passed: 360/1440, exact retry, offline, disabled and Desktop gates.",
  );
} finally {
  await browser.close();
}
