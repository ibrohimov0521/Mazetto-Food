/* global localStorage, window, getComputedStyle */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const posPort = 3096;
const apiPort = 3987;
const base = `http://127.0.0.1:${posPort}`;
const email = "staff@example.invalid";
const password = "synthetic-password";
const session = {
  user: { id: "fixture", branchId: "test-branch", employeeId: "test-employee", roles: ["COURIER"], permissions: ["COURIER_DELIVERY_VIEW"] },
  tokens: { accessToken: "fixture-access", tokenType: "Bearer" },
};
let logins = 0;
let refreshes = 0;
let seenCookie = false;
let allowRefresh = false;
let refreshLatencyMs = 0;
let enforceSingleDevice = false;
let deviceSignedIn = false;
const syntheticChallenge = "1780000000." + "a".repeat(64);
let confirmations = 0;
const api = createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (req.url === "/api/v1/auth/login" && req.method === "POST") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    logins++;
    if (body.identifier !== email || body.password !== password) {
      res.writeHead(401).end(JSON.stringify({ success: false }));
      return;
    }
    if (enforceSingleDevice && deviceSignedIn && body.sessionTakeoverToken !== syntheticChallenge) {
      res.writeHead(409).end(JSON.stringify({
        success: false,
        error: { code: "STAFF_SESSION_ALREADY_ACTIVE", details: { sessionTakeoverToken: syntheticChallenge, deviceLabel: "Windows brauzeri", signedInAt: "2026-12-16T06:00:00Z" } },
      }));
      return;
    }
    if (body.sessionTakeoverToken === syntheticChallenge) confirmations++;
    if (enforceSingleDevice) deviceSignedIn = true;
    res.setHeader("Set-Cookie", "mazetto_staff_refresh=fixture-cookie; HttpOnly; SameSite=Lax; Path=/api/v1/auth");
    res.end(JSON.stringify({ success: true, data: session }));
    return;
  }
  if (req.url === "/api/v1/auth/logout" && req.method === "POST") {
    const ownsSession = String(req.headers.cookie || "").includes("mazetto_staff_refresh=fixture-cookie");
    if (ownsSession) deviceSignedIn = false;
    res.setHeader("Set-Cookie", "mazetto_staff_refresh=; Max-Age=0; HttpOnly; SameSite=Lax; Path=/api/v1/auth");
    res.end(JSON.stringify({ success: true, data: { revoked: ownsSession } }));
    return;
  }
  if (req.url === "/api/v1/auth/refresh") {
    refreshes++;
    seenCookie = String(req.headers.cookie || "").includes("mazetto_staff_refresh=fixture-cookie");
    if (!allowRefresh) {
      res.writeHead(503).end(JSON.stringify({ success: false }));
      return;
    }
    if (refreshLatencyMs) await new Promise(resolve => setTimeout(resolve, refreshLatencyMs));
    res.end(JSON.stringify({ success: true, data: { ...session, tokens: { accessToken: "fixture-refreshed", tokenType: "Bearer" } } }));
    return;
  }
  if (!String(req.headers.authorization || "").endsWith("fixture-refreshed")) {
    res.writeHead(401).end(JSON.stringify({ success: false }));
  } else {
    res.end(JSON.stringify({ success: true, data: [] }));
  }
});
await new Promise((resolve, reject) => {
  api.once("error", reject);
  api.listen(apiPort, "127.0.0.1", resolve);
});
const server = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "dev", "--port", String(posPort), "--hostname", "127.0.0.1"], {
  cwd: new URL("../", import.meta.url),
  env: { ...process.env, API_INTERNAL_URL: `http://127.0.0.1:${apiPort}`, NEXT_PUBLIC_API_BASE_URL: "/api/v1", NEXT_TELEMETRY_DISABLED: "1" },
  stdio: "ignore",
  windowsHide: true,
});
let browser;
try {
  for (let attempt = 0; attempt < 70; attempt++) {
    if (await fetch(base + "/api/health", { signal: AbortSignal.timeout(3500) }).then(r => r.ok).catch(() => false)) break;
    if (attempt === 69) throw new Error("Local POS fixture did not start");
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  browser = await chromium.launch({ headless: true, ...(process.env.MAZETTO_QA_CHROMIUM_PATH ? { executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH } : {}) });
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    allowRefresh = false;
    let simulateOffline = true;
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== base) return route.abort();
      if (url.pathname === "/api/v1/auth/login" && simulateOffline) return route.abort("internetdisconnected");
      return route.continue();
    });
    const refreshBefore = refreshes;
    const loginBefore = logins;
    await page.goto(base + "/login");
    assert.equal(await page.getByRole("tab", { name: "Telefon" }).count(), 0);
    assert.equal(await page.locator('input[type="tel"]').count(), 0);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Parol", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Kirish", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Serverga ulanib" }).waitFor();
    assert.equal(logins, loginBefore);
    simulateOffline = false;
    await page.getByLabel("Parol", { exact: true }).fill("not-the-test-password");
    await page.getByRole("button", { name: "Kirish", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Email yoki parol" }).waitFor();
    await page.getByLabel("Parol", { exact: true }).fill(password);
    const interruptedRefresh = page.waitForResponse(r =>
      r.url().endsWith("/api/v1/auth/refresh") && r.status() === 503);
    await page.getByRole("button", { name: "Kirish", exact: true }).click();
    await page.waitForURL("**/courier");
    await interruptedRefresh;
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem("mazetto.auth.session") || "null")?.tokens?.accessToken), "fixture-access");
    allowRefresh = true;
    await page.reload();
    await page.waitForFunction(() => {
      const state = JSON.parse(globalThis.localStorage.getItem("mazetto.auth.session") || "null");
      return state?.staffAuthSameOrigin === true && state?.tokens?.accessToken === "fixture-refreshed";
    });
    assert.equal(logins, loginBefore + 2);
    assert.ok(refreshes > refreshBefore && seenCookie);
    assert.equal((await page.context().cookies()).find(c => c.name === "mazetto_staff_refresh")?.httpOnly, true);
    console.log(`${width}px: email-only, offline error, invalid credentials, successful login, refresh outage recovery, and refresh cookie`);
    await page.close();
  }
  const tabContext = await browser.newContext();
  // Older Android WebViews support AbortController but not AbortSignal.timeout.
  await tabContext.addInitScript(() => {
    Object.defineProperty(globalThis.AbortSignal, "timeout", { value: undefined, configurable: true });
  });
  await tabContext.addCookies([{
    name: "mazetto_staff_refresh", value: "fixture-cookie", domain: "127.0.0.1",
    path: "/api/v1/auth", httpOnly: true, sameSite: "Lax",
  }]);
  const tabs = await Promise.all([tabContext.newPage(), tabContext.newPage()]);
  await tabs[0].goto(base + "/login");
  await tabs[0].evaluate((value) => globalThis.localStorage.setItem("mazetto.auth.session", JSON.stringify(value)), {
    ...session, staffAuthSameOrigin: true,
  });
  assert.equal(await tabs[0].evaluate(() => !!globalThis.navigator.locks), true);
  allowRefresh = true;
  refreshLatencyMs = 750;
  const before = refreshes;
  const finished = tabs.map(page => page.waitForResponse(response =>
    response.url().includes("/api/v1/") &&
    response.request().headers().authorization === "Bearer fixture-refreshed" &&
    response.status() === 200,
  ));
  await Promise.all(tabs.map(page => page.goto(base + "/courier")));
  await Promise.all(finished);
  for (const page of tabs) {
    assert.ok(page.url().endsWith("/courier"));
    assert.equal(await page.evaluate(() =>
      JSON.parse(globalThis.localStorage.getItem("mazetto.auth.session") || "null")?.tokens.accessToken), "fixture-refreshed");
  }
  assert.equal(refreshes - before, 1, "simultaneous browser tabs must rotate the cookie only once");
  await tabContext.close();
  console.log("two Chromium tabs retained the session after exactly one refresh");

  enforceSingleDevice = true;
  refreshLatencyMs = 0;
  const deviceA = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const deviceB = await browser.newPage({ viewport: { width: 390, height: 844 } });
  for (const device of [deviceA, deviceB]) {
    await device.goto(base + "/login");
    await device.getByLabel("Email").fill(email);
    await device.getByLabel("Parol", { exact: true }).fill(password);
    await device.getByRole("button", { name: "Kirish", exact: true }).click();
    if (device === deviceA) await device.waitForURL("**/courier");
  }
  const prompt = deviceB.getByRole("dialog", { name: "Bu hisob boshqa qurilmada ochiq" });
  await prompt.getByText("Windows brauzeri").waitFor();
  assert.ok(deviceA.url().endsWith("/courier"));
  assert.ok(deviceB.url().endsWith("/login"));
  assert.ok((await deviceA.context().cookies()).some(c => c.name === "mazetto_staff_refresh"));
  assert.ok(!(await deviceB.context().cookies()).some(c => c.name === "mazetto_staff_refresh"));
  await prompt.getByRole("button", { name: "Bekor qilish", exact: true }).click();
  await prompt.waitFor({ state: "hidden" });
  assert.equal(confirmations, 0);
  assert.ok(deviceSignedIn);
  await deviceB.getByRole("button", { name: "Kirish", exact: true }).click();
  await prompt.getByRole("button", { name: "OK", exact: true }).click();
  await deviceB.waitForURL("**/courier");
  assert.equal(confirmations, 1);
  console.log("separate browser devices: device shown, cancel keeps current session, OK signs into new device");
  await deviceA.close();
  await deviceB.close();
  // Regression: saved staff theme must paint matching surface+ink at sign-in
  // and in the native HTML dialog, regardless of OS palette. All auth is fixture-only.
  const paint = async (locator, label, minimum = 4.5) => {
    const pair = await locator.evaluate(el => {
      const style = getComputedStyle(el);
      let bg = "transparent", ancestor = el;
      while (ancestor) {
        bg = getComputedStyle(ancestor).backgroundColor;
        if (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") break;
        ancestor = ancestor.parentElement;
      }
      return { foreground: style.color, background: bg };
    });
    const lum = value => {
      const a = value.match(/[\d.]+/g);
      assert.ok(a?.length >= 3, label + " valid computed color: " + value);
      return a.slice(0,3).map(Number).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v+.055)/1.055)**2.4).reduce((sum,v,i) => sum + v * [.2126,.7152,.0722][i],0);
    };
    const values = [lum(pair.foreground),lum(pair.background)].sort((a,b) => b-a);
    const ratio = (values[0]+.05)/(values[1]+.05);
    assert.ok(ratio >= minimum, label + " contrast " + ratio.toFixed(2) + ":1, " + JSON.stringify(pair));
    return ratio;
  };
  const combinations = [
    ...[320,390,1440].flatMap(width => [{ width, choice:"light", system:"dark" },{ width, choice:"dark", system:"light" }]),
    {width:390,choice:"system",system:"light"},{width:390,choice:"system",system:"dark"},
  ];
  for (const {width, choice, system} of combinations) {
    const page = await browser.newPage({ viewport:{width,height:width===320?640:844}, colorScheme:system, reducedMotion:"reduce" });
    await page.addInitScript(({choice,desktop}) => {
      localStorage.setItem("mazetto.staff.appearance",choice);
      if (desktop) {
        Object.defineProperty(window,"mazettoDesktop",{configurable:true,value:{auth:{credentials:{list:async()=>["staff@example.invalid"],remove:async()=>[]}}}});
      }
    }, {choice, desktop:width===1440});
    await page.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    try {
      await page.goto(base+"/login");
      const expected = choice==="system"?system:choice;
      await page.locator("html[data-mz-theme='"+expected+"']").waitFor({state:"attached"});
      const ratios = [];
      const title=page.getByRole("heading",{name:"Xodim sifatida kirish"});
      ratios.push(await paint(title,"login title"));
      ratios.push(await paint(page.getByText("Ish emailingiz va parolingizni kiriting."),"login subtitle"));
      ratios.push(await paint(page.getByLabel("Email"),"email field"));
      ratios.push(await paint(page.getByLabel("Parol",{exact:true}),"password field"));
      ratios.push(await paint(page.locator("#staff-login-password-help"),"password hint"));
      ratios.push(await paint(page.getByRole("button",{name:"Kirish",exact:true}),"login CTA"));
      if(width===1440) {
        const saved=page.getByRole("combobox",{name:/Saqlangan hisob/}); await saved.waitFor(); await saved.selectOption(email);
        ratios.push(await paint(saved,"saved account select"));
        ratios.push(await paint(page.getByRole("button",{name:"Saqlangan hisobni o'chirish"}),"saved account remove icon",3));
        await page.getByLabel("Parol",{exact:true}).waitFor();
        assert.equal(await page.getByLabel("Parol",{exact:true}).getAttribute("placeholder"),"Saqlangan parol");
        const ph=await page.getByLabel("Parol",{exact:true}).evaluate(el=>getComputedStyle(el,"::placeholder").color);
        const ink=await page.getByLabel("Parol",{exact:true}).evaluate(el=>getComputedStyle(el).color);
        assert.notEqual(ph,"rgba(0, 0, 0, 0)");assert.notEqual(ink,"rgba(0, 0, 0, 0)");
      }
      if(process.env.QA_OUT) await page.screenshot({path:process.env.QA_OUT+"/login-"+width+"-"+choice+"-"+system+".png",animations:"disabled"});
      await page.getByLabel("Email").fill(email);
      await page.getByLabel("Parol",{exact:true}).fill("not-the-test-password");
      await page.getByRole("button",{name:"Kirish",exact:true}).click();
      const error=page.getByRole("alert").filter({hasText:"Email yoki parol"});await error.waitFor();
      ratios.push(await paint(error,"invalid credential error"));
      await page.getByLabel("Parol",{exact:true}).fill(password);
      ratios.push(await paint(page.getByRole("button",{name:"Parol ko‘rinishi"}),"password visibility icon",3));
      await page.getByRole("button",{name:"Kirish",exact:true}).click();
      const dialog=page.getByRole("dialog",{name:"Bu hisob boshqa qurilmada ochiq"});
      await dialog.getByText("Windows brauzeri").waitFor();
      for(const e of await dialog.locator("h2,p,strong,button").all()) ratios.push(await paint(e,"takeover dialog "+(await e.innerText()).slice(0,25)));
      const cancel=dialog.getByRole("button",{name:"Bekor qilish",exact:true}),ok=dialog.getByRole("button",{name:"OK",exact:true});
      const c=await cancel.boundingBox(),o=await ok.boundingBox();
      assert.ok(c.height>=44 && o.height>=44 && Math.abs(c.width-o.width)<=1 && Math.abs(c.height-o.height)<=1,"symmetric readable actions");
      const rect=await dialog.boundingBox();assert.ok(rect.x>=0 && rect.x+rect.width<=width+1,"dialog within viewport");
      assert.equal(confirmations,1,"no synthetic session takeover confirmed by contrast test");
      if(process.env.QA_OUT) await page.screenshot({path:process.env.QA_OUT+"/takeover-"+width+"-"+choice+"-"+system+".png",animations:"disabled"});
      await cancel.click();await dialog.waitFor({state:"hidden"});assert.equal(confirmations,1);
      console.log("PASS login contrast",width,choice,system,"minimum",Math.min(...ratios).toFixed(2),"all text/CTA, cancel safe");
    } finally { await page.close(); }
  }
} finally {
  await browser?.close();
  server.kill();
  api.closeAllConnections();
  await new Promise(resolve => api.close(resolve));
}
