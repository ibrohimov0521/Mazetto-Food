import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3948").origin;
assert.match(origin, /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/);
const archive = process.env.QA_MAZETTO_MAP_ARCHIVE;
assert.match(archive ?? "", /^\/maps\/[a-z0-9-]+\.pmtiles$/);
const browser=await chromium.launch();
try {
 for (const width of [320,390]) {
  const page=await browser.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true});
  let publicTiles=0, archiveResponses=0; const errors=[];
  page.on("pageerror", e=>errors.push(e.message));
  page.on("response",r=>{if (r.url()===origin+archive && r.status()===206) archiveResponses++;});
  await page.route("**/*",async (route)=>{
   const u=new URL(route.request().url());
   if (u.hostname==="tile.openstreetmap.org") publicTiles++;
   if(u.origin!==origin || u.pathname.startsWith("/api/v1/")) return route.abort();
   return route.continue();
  });
  await page.goto(origin+"/ru/checkout/preview");
  await page.locator("button.mf-location-button.is-primary").first().click();
  const map=page.locator(".leaflet-container");
  await map.locator("canvas.leaflet-tile-loaded").first().waitFor();
  assert.ok(archiveResponses>=2);
  assert.equal(publicTiles,0);
  assert.deepEqual(errors,[]);
  console.log("Web map",width,"px",archiveResponses,"partial responses");
  await page.close();
 }
} finally {await browser.close();}
