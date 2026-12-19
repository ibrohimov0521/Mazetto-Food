/* global window */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3935").origin;
if (!/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin)) {
  throw new Error("Run this fixture only against a loopback customer app.");
}
const russian = process.env.QA_TELEGRAM_LOCALE === "ru";
const browser = await chromium.launch({ executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH });
let releaseFirstScript;
const firstStall = new Promise((resolve) => { releaseFirstScript = resolve; });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 740 } });
  if (russian) await page.addInitScript(() => window.localStorage.setItem("mazetto.telegram.locale", "ru"));
  let bridgeLoads = 0;
  let menuLoads = 0;
  const bridge = `window.Telegram={WebApp:{
    initData:"startup-fixture",
    ready(){ window.fixtureReady = true; },
    expand(){ window.fixtureExpanded = true; },
    BackButton:{show(){window.fixtureBack=true;},hide(){window.fixtureBack=false;},
      onClick(cb){window.fixtureBackAction=cb;},offClick(){}}
  }};`;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "telegram.org" && url.pathname === "/js/telegram-web-app.js") {
      if (++bridgeLoads === 1) {
        await firstStall;
        await route.abort().catch(() => {});
        return;
      }
      return route.fulfill({ contentType:"application/javascript", body:bridge });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/v1/telegram/mini-app/menu") {
      assert.equal(route.request().postDataJSON().initData, "startup-fixture");
      menuLoads++;
      return route.fulfill({ json: { success:true,data:{ linked:true, botLink:null, cart:null, products:[{
        id:"fixture", revision:"fixture", name:"Sinov lavashi", price:25000,
        imageUrl:null, category:{ id:"lav",name:"Lavashlar" }, variants:[], modifiers:[],
      }] } } });
    }
    if (url.pathname.startsWith("/api/")) return route.abort();
    return route.continue();
  });
  await page.goto(origin + "/telegram", { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: russian ? "Меню Mazetto" : "Mazetto menyusi" }).waitFor();
  const retry = page.getByRole("button", { name: russian ? "Повторить" : "Qayta urinish" });
  await retry.waitFor({timeout:12500});
  if (russian) await page.getByText(/Не удалось подключиться к Telegram/).waitFor();
  assert.equal(bridgeLoads,1);
  assert.equal(menuLoads,0,"No unauthenticated menu request while the bridge stalls");
  await retry.click();
  await page.getByRole("searchbox", { name: russian ? "Поиск блюда" : "Taom qidirish" }).waitFor();
  assert.equal(bridgeLoads,2);
  assert.equal(menuLoads,1);
  assert.ok(await page.evaluate(() => window.fixtureReady && window.fixtureExpanded));
  await page.getByText("Sinov lavashi", {exact:true}).click();
  await page.waitForFunction(() => window.fixtureBack === true);
  await page.evaluate(() => window.fixtureBackAction());
  await page.getByRole("searchbox", { name: russian ? "Поиск блюда" : "Taom qidirish" }).waitFor();
  console.log("A stalled official SDK leaves the Mini App retryable; leading auth and native BackButton recover.");
} finally {
  releaseFirstScript();
  await browser.close();
}
