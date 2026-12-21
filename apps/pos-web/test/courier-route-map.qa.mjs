import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin = new URL(process.env.POS_WEB_URL ?? "http://127.0.0.1:3938").origin;
assert.match(origin,/^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
const realStreetTiles = process.env.MAZETTO_QA_REAL_STREET_TILES === "1";
const browser=await chromium.launch({executablePath:process.env.MAZETTO_QA_CHROMIUM_PATH||undefined});
const user={id:"qa",employeeId:"qa-driver",branchId:"qa-branch",roles:["COURIER"],
  permissions:["COURIER_DELIVERY_VIEW","COURIER_DELIVERY_UPDATE","SHIFT_VIEW_OWN"]};
const fixtures=[
  ["QA31","Sergeli metrosi",41.22065,69.20887],["QA32","Sergeli bozori",41.229509,69.217982],
];
const record=([id,address,latitude,longitude],ready=true)=>({
  id,status:ready?"READY":"SERVED",createdAt:"2026-12-20T18:00:00Z",deliveryAddress:address,
  deliveryLocation:{latitude,longitude},branch:{id:"qa-branch",name:"Sinov"},
  order:{orderNumber:id,status:ready?"READY":"SERVED",version:3,
    servedById:ready?null:user.employeeId,total:"29000",outstandingAmount:"0",items:[]},
});
try {
  for(const width of (realStreetTiles ? [390] : [320,390])){
    const ctx=await browser.newContext({viewport:{width,height:780},hasTouch:true,isMobile:true});
    await ctx.addInitScript((session)=>globalThis.localStorage.setItem("mazetto.auth.session",JSON.stringify(session)),
      {user,tokens:{accessToken:"fixture",tokenType:"Bearer"}});
    await ctx.addInitScript(() => {
      delete AbortSignal.any;
      delete AbortSignal.timeout;
    });
    let enabled=true;
    let gpsReady=false;
    let fixAgeMs=0;
    let orders=fixtures.map(value=>record(value));
    const updates=[];
    await ctx.route("**/*",route=>{
      const req=route.request(), url=new URL(req.url());
      if(url.hostname==="tile.openstreetmap.org" && realStreetTiles) return route.continue();
      if(url.hostname==="tile.openstreetmap.org") return route.fulfill({status:200,contentType:"image/png",body:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXioAAAAASUVORK5CYII=","base64")});
      if(url.origin!==origin) return route.abort();
      if(!url.pathname.startsWith("/api/v1/"))return route.continue();
      const p=url.pathname;
      let data=[];
      if(p.endsWith("/courier/navigation/access")) {
        if(!enabled) return route.fulfill({status:404,json:{message:"Not enabled"}});
        data={enabled:true};
      }
      if(p.endsWith("/courier/orders")) {
        const term=url.searchParams.get("search");
        const status=url.searchParams.get("status");
        data=orders.filter(row=>(!term||row.id===term)&&(!status||row.order.status===status));
      }
      if(p.endsWith("/courier/tracking/eligible"))data=[];
      if(p.endsWith("/cash-register/courier-shift"))data={id:"shift-test",status:"OPEN",shiftNumber:1,currentCash:"0"};
      if(p.endsWith("/courier/navigation/plan")){
        const active=orders.filter(value=>value.order.status==="SERVED");
        data=!active.length?{status:"empty"}:!gpsReady?{status:"waiting-for-gps"}:{
          status:"ready",updatedAt:new Date(Date.now()-fixAgeMs).toISOString(),origin:{latitude:41.2215,longitude:69.2088},totalDistanceMeters:2230,
          geometry:[[41.2215,69.2088],[41.2255,69.2111],[41.228,69.216],[41.229509,69.217982]],
          stops:active.map((row,index)=>({orderId:row.id,destination:row.deliveryLocation,arrivalSeconds:120+index*190})),
        };
      }
      if(req.method()==="PATCH"&&/\/courier\/orders\/[^/]+\/status$/.test(p)){
        const id=p.split("/").at(-2), body=req.postDataJSON();
        updates.push({id,body});
        if(body.status==="SERVED"){
          orders=orders.map(value=>value.id===id?record(fixtures.find(f=>f[0]===id),false):value);
        }
        if(body.status==="COMPLETED")orders=orders.filter(value=>value.id!==id);
        data={};
      }
      return route.fulfill({json:{success:true,data}});
    });
    const page=await ctx.newPage();
    await page.goto(origin+"/courier",{waitUntil:"domcontentloaded"});
    const start=(id)=>page.getByRole("article").filter({has:page.getByRole("heading",{name:"#"+id})}).getByRole("button",{name:/Yo.lga chiqish/});
    const map=page.getByRole("dialog",{name:"Kuryer marshruti"});
    const confirm=()=>page.getByRole("button",{name:"Tasdiqlash",exact:true}).click();
    await start("QA31").click({timeout:45000});
    await confirm();
    await map.getByText(/aniq GPS signali/).waitFor();
    assert.equal(updates[0].body.status,"SERVED");
    assert.equal(updates[0].body.expectedVersion,3);
    await map.getByRole("button",{name:"Buyurtmalarga qaytish"}).click();
    await map.waitFor({state:"hidden"});
    gpsReady=true;
    await start("QA32").click();
    await confirm();
    await map.getByText("#QA32 · 6 daqiqa",{exact:true}).waitFor();
    await map.getByRole("button",{name:"#QA32 topshirish"}).waitFor();
    await map.getByText("Sergeli bozori").waitFor();
    await map.locator(".leaflet-overlay-pane path").first().waitFor();
    assert.equal(await map.locator("li").count(),2);
    if (!realStreetTiles) {
      await ctx.setOffline(true);
      await map.getByRole("button",{name:"Qayta urinish"}).waitFor();
      assert.equal(await map.locator(".leaflet-overlay-pane path").count(),0);
      assert.equal(await map.locator("li").count(),2);
      await ctx.setOffline(false);
      await map.getByText("#QA32 · 6 daqiqa",{exact:true}).waitFor();
      await map.locator(".leaflet-overlay-pane path").first().waitFor();
    }
    if (realStreetTiles) {
      await page.waitForFunction(() => [...globalThis.document.querySelectorAll("dialog img.leaflet-tile-loaded")]
        .some((image) => image.complete && image.naturalWidth >= 256));
      console.log("Real street raster decoded from the configured map origin");
    }
    const bounds=await map.boundingBox();
    assert.ok(bounds.width<=width && bounds.width>=width-2);
    await map.getByRole("button",{name:"Buyurtmalarga qaytish"}).click();
    const search=page.getByRole("searchbox",{name:/Buyurtma, mijoz yoki manzil/});
    await search.fill("QA32");
    await page.getByRole("heading",{name:"#QA31",exact:true}).waitFor({state:"hidden"});
    await page.getByRole("heading",{name:"#QA32",exact:true}).waitFor();
    fixAgeMs=27000;
    await page.getByRole("button",{name:"#QA32 marshrutini ochish"}).click();
    await map.getByRole("button",{name:"#QA31 manzilini tanlash"}).waitFor();
    await map.getByRole("button",{name:"#QA32 topshirish"}).waitFor();
    await map.getByText("#QA32 · 6 daqiqa",{exact:true}).waitFor();
    await map.getByText(/Joylashuv eskirdi/).waitFor({timeout:6500});
    assert.equal(await map.locator(".leaflet-overlay-pane path").count(),0);
    assert.equal(await map.getByText("Sergeli bozori").count(),1);
    await map.getByRole("button",{name:"#QA32 topshirish"}).click();
    const delivery=page.getByRole("dialog",{name:"Buyurtma yetkazildimi?"});
    await delivery.getByText("Sergeli bozori",{exact:true}).waitFor();
    await delivery.getByRole("button",{name:"Ortga",exact:true}).click();
    await map.getByRole("button",{name:"#QA32 topshirish"}).click();
    assert.equal(updates.length,2);
    await delivery.getByRole("button",{name:"Tasdiqlash",exact:true}).evaluate(button=>{button.click();button.click()});
    await delivery.waitFor({state:"hidden",timeout:10000});
    await map.getByRole("button",{name:"#QA32 manzilini tanlash"}).waitFor({state:"hidden"});
    assert.equal(updates.length,3);
    assert.equal(updates[2].id,"QA32");
    assert.equal(updates[2].body.status,"COMPLETED");
    assert.equal("paymentMethodCode" in updates[2].body,false);
    enabled=false;
    await page.reload({waitUntil:"domcontentloaded"});
    await page.getByRole("heading",{name:"#QA31"}).waitFor();
    assert.equal(await map.count(),0);
    assert.equal(await page.getByRole("button",{name:"Yetkazish marshrutini ochish"}).count(),0);
    console.log(width+": pickup, GPS pending, two stops, in-app road, handed-over, disabled scope");
    await ctx.close();
  }
}finally{await browser.close();}
