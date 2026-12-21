import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin = new URL(process.env.POS_WEB_URL ?? "http://127.0.0.1:3938").origin;
assert.match(origin,/^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
const realStreetTiles = process.env.MAZETTO_QA_REAL_STREET_TILES === "1";
const browser=await chromium.launch({executablePath:process.env.MAZETTO_QA_CHROMIUM_PATH||undefined});
const user={id:"qa",employeeId:"qa-driver",branchId:"qa-branch",roles:["COURIER"],
  permissions:["COURIER_DELIVERY_VIEW","COURIER_DELIVERY_UPDATE","SHIFT_VIEW_OWN"]};
const fixtures=[
  ["QA31","Sergeli metrosi",41.22065,69.20887],["QA32","Sergeli bozori",41.229509,69.217982],["QA33","Sergeli bog‘i",41.2312,69.2143],
];
const record=([id,address,latitude,longitude],ready=true)=>({
  id,status:ready?"READY":"SERVED",createdAt:"2026-12-20T18:00:00Z",deliveryAddress:address,
  deliveryLocation:{latitude,longitude},branch:{id:"qa-branch",name:"Sinov"},
  customer:{phone:"+998 90 000 00 00"},
  order:{orderNumber:id,status:ready?"READY":"SERVED",version:3,
    servedById:ready?null:user.employeeId,total:"29000",outstandingAmount:id==="QA33"?"17000":"0",items:[]},
});
try {
  for(const width of (realStreetTiles ? [390] : [320,390])){
    const ctx=await browser.newContext({viewport:{width,height:780},hasTouch:true,isMobile:true,permissions:["geolocation"],geolocation:{latitude:41.2215,longitude:69.2088,accuracy:12}});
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
      if(p.endsWith("/courier/tracking/eligible"))data={orderIds:orders.filter(row=>row.order.status==="SERVED").map(row=>row.id)};
      if(/\/courier\/orders\/[^/]+\/location$/.test(p)){
        if(req.method()==="POST") data={sessionId:"qa-location"};
        if(req.method()==="PATCH") data={updatedAt:new Date().toISOString()};
      }
      if(p.endsWith("/courier/payment-methods"))data=[{code:"CASH"},{code:"CARD"}];
      if(p.endsWith("/cash-register/courier-shift"))data={id:"shift-test",status:"OPEN",shiftNumber:1,currentCash:"0"};
      if(p.endsWith("/courier/navigation/plan")){
        const active=orders.filter(value=>value.order.status==="SERVED");
        data=!active.length?{status:"empty"}:!gpsReady?{status:"waiting-for-gps"}:{
          status:"ready",updatedAt:new Date(Date.now()-fixAgeMs).toISOString(),origin:{latitude:41.2215,longitude:69.2088},totalDistanceMeters:2230,
          geometry:[[41.2215,69.2088],[41.2255,69.2111],[41.228,69.216],[41.229509,69.217982]],
          steps:[{type:"depart",distanceMeters:120},{type:"turn",modifier:"right",name:"Sinov ko‘chasi",distanceMeters:700},{type:"arrive",distanceMeters:0}],
          stops:active.map((row,index)=>({orderId:row.id,destination:row.deliveryLocation,arrivalSeconds:120+index*190})),
        };
      }
      if(req.method()==="PATCH"&&/\/courier\/orders\/[^/]+\/status$/.test(p)){
        const id=p.split("/").at(-2), body=req.postDataJSON();
        updates.push({id,body});
        if(body.status==="SERVED"){
          orders=orders.map(value=>value.id===id?record(fixtures.find(f=>f[0]===id),false):value);
        }
        if(body.status==="COMPLETED") {
          orders=orders.filter(value=>value.id!==id);
          if(id==="QA33") return route.fulfill({status:409,json:{success:false,error:{message:"Buyurtma allaqachon yangilangan"}}});
        }
        data={};
      }
      return route.fulfill({json:{success:true,data}});
    });
    const page=await ctx.newPage();
    await page.goto(origin+"/courier",{waitUntil:"domcontentloaded"});
    const start=(id)=>page.getByRole("article").filter({has:page.getByRole("heading",{name:"#"+id})}).getByRole("button",{name:/Yo.lga chiqish/});
    const map=page.getByRole("dialog",{name:"Kuryer marshruti"});
    const queue=map.getByRole("button",{name:"Yetkazish navbati"});
    const choose=(id)=>map.getByRole("button",{name:"#"+id+" manzilini tanlash"});
    const arrive=()=>map.getByRole("button",{name:"Yetib keldim",exact:true}).click();
    const eta=()=>map.getByText("~6 daq.",{exact:true});
    const confirm=()=>page.getByRole("button",{name:"Tasdiqlash",exact:true}).click();
    await start("QA31").click({timeout:45000});
    await confirm();
    await map.getByText(/aniq GPS signali/).waitFor();
    await map.locator(".leaflet-overlay-pane .mazetto-courier-local-fix").waitFor();
    assert.equal(updates[0].body.status,"SERVED");
    assert.equal(updates[0].body.expectedVersion,3);
    await map.getByRole("button",{name:"Buyurtmalarga qaytish"}).click();
    await map.waitFor({state:"hidden"});
    gpsReady=true;
    await start("QA32").click();
    await confirm();
    await eta().waitFor();
    assert.ok((await map.getByRole("button",{name:"Yetib keldim"}).boundingBox()).height>=52);
    const marker=map.locator(".leaflet-marker-icon").first();
    await marker.waitFor();
    const hit=await marker.boundingBox();
    assert.ok(hit.width>=44 && hit.height>=44);
    const fullMap=await map.boundingBox();
    const closedSheet=await map.getByRole("region",{name:"Yetkazish manzillari"}).boundingBox();
    assert.ok(closedSheet.height<=fullMap.height*.35+1,"Closed sheet leaves at least 65% for the map");
    await queue.click();
    await choose("QA32").getByText("Sergeli bozori").waitFor();
    await map.locator(".leaflet-overlay-pane path").first().waitFor();
    assert.equal(await map.locator("li").count(),2);
    const guidance=map.getByLabel("Keyingi yo‘l ko‘rsatmasi");
    assert.equal(await guidance.count(),0,"second stop must not display first-stop maneuver");
    await choose("QA31").click();
    await guidance.getByText("O‘ngga buriling",{exact:true}).waitFor();
    await guidance.getByText(/120 m/).waitFor();
    await queue.click();
    await choose("QA32").click();
    assert.equal(await guidance.count(),0);
    const chosenAddress=map.getByRole("button",{name:"Sergeli bozori",exact:true});
    assert.equal(await chosenAddress.locator("span").evaluate(node=>globalThis.getComputedStyle(node).webkitLineClamp),"2");
    await chosenAddress.click();
    assert.equal(await map.getByRole("region",{name:"Manzil tafsilotlari"}).getByText("Sergeli bozori",{exact:true}).count(),0);
    assert.equal(await map.getByRole("link",{name:"Mijozga qo‘ng‘iroq"}).getAttribute("href"),"tel:+998900000000");
    const external=new URL(await map.getByRole("link",{name:/Google Maps/}).getAttribute("href"));
    assert.equal(external.searchParams.get("destination"),"41.229509,69.217982");
    assert.equal(external.searchParams.get("origin"),null);
    if(process.env.MAZETTO_QA_SCREENSHOT_DIR)
      await page.screenshot({path:process.env.MAZETTO_QA_SCREENSHOT_DIR+"/courier-map-"+width+".png"});
    await map.getByRole("button",{name:"Sergeli bozori",exact:true}).click();
    if (!realStreetTiles) {
      await ctx.setOffline(true);
      await map.getByRole("button",{name:"Qayta urinish"}).waitFor();
      assert.equal(await map.locator(".leaflet-overlay-pane path:not(.mazetto-courier-local-fix)").count(),0);
      await map.getByRole("button",{name:"Sergeli bozori",exact:true}).waitFor();
      await ctx.setOffline(false);
      await eta().waitFor();
      await map.locator(".leaflet-overlay-pane path").first().waitFor();
    }
    if (realStreetTiles) {
      await page.waitForFunction(() => [...globalThis.document.querySelectorAll("dialog img.leaflet-tile-loaded")]
        .some((image) => image.complete && image.naturalWidth >= 256));
      console.log("Real street raster decoded from the configured map origin");
    }
    const sheet=map.getByRole("region",{name:"Yetkazish manzillari"});
    const sheetBounds=await sheet.boundingBox();
    assert.ok(sheetBounds.height < 250 && sheetBounds.x >= 7 && sheetBounds.x + sheetBounds.width <= width - 7);
    await page.evaluate(()=>{globalThis.document.documentElement.dataset.mzTheme="dark";});
    assert.equal(await sheet.evaluate(element=>globalThis.getComputedStyle(element).backgroundColor),"rgb(23, 43, 44)");
    await page.evaluate(()=>{globalThis.document.documentElement.dataset.mzTheme="light";});
    const bounds=await map.boundingBox();
    assert.ok(bounds.width<=width && bounds.width>=width-2);
    await map.getByRole("button",{name:"Buyurtmalarga qaytish"}).click();
    await start("QA33").click();
    await confirm();
    await queue.click();
    await choose("QA33").waitFor();
    assert.equal(await map.locator("li").count(),3);
    await choose("QA32").click();
    const secondStop=map.getByRole("button",{name:"Sergeli bozori",exact:true});
    const detail=map.getByRole("region",{name:"Manzil tafsilotlari"});
    const statusUpdatesBeforeBack=updates.length;
    await secondStop.waitFor();
    await map.locator("#courier-map-stops").waitFor({state:"hidden"});
    const historyBack=()=>page.evaluate(()=>globalThis.history.back());
    for (const goBack of [
      ()=>map.getByRole("button",{name:"Xarita panelini yopish"}).click(),
      ()=>page.keyboard.press("Escape"),
      historyBack,
    ]) {
      await secondStop.click();
      await detail.waitFor();
      await goBack();
      await detail.waitFor({state:"hidden"});
      await secondStop.waitFor();
    }
    await arrive();
    await map.getByRole("button",{name:"#QA32 topshirish"}).waitFor();
    await secondStop.click();
    await detail.waitFor();
    await historyBack();
    await detail.waitFor({state:"hidden"});
    await map.getByRole("button",{name:"#QA32 topshirish"}).waitFor();
    await historyBack();
    await map.getByRole("button",{name:"Yetib keldim"}).waitFor();
    await map.getByRole("button",{name:"Buyurtmalarga qaytish"}).click();
    await map.waitFor({state:"hidden"});
    await page.getByRole("button",{name:"Yetkazish marshrutini ochish"}).click();
    await secondStop.waitFor();
    await historyBack();
    await map.waitFor({state:"hidden"});
    assert.equal(updates.length,statusUpdatesBeforeBack,"Back, earlier layers and re-opening never change order status");
    const search=page.getByRole("searchbox",{name:/Buyurtma, mijoz yoki manzil/});
    await search.fill("QA32");
    await page.getByRole("heading",{name:"#QA31",exact:true}).waitFor({state:"hidden"});
    await page.getByRole("heading",{name:"#QA32",exact:true}).waitFor();
    fixAgeMs=27000;
    await page.getByRole("button",{name:"#QA32 marshrutini ochish"}).click();
    await map.getByRole("button",{name:"Sergeli bozori",exact:true}).waitFor();
    await eta().waitFor();
    await map.getByText(/Joylashuv eskirdi/).waitFor({timeout:6500});
    assert.equal(await guidance.count(),0);
    assert.equal(await map.locator(".leaflet-overlay-pane path:not(.mazetto-courier-local-fix)").count(),0);
    assert.equal(await map.getByRole("button",{name:"Sergeli bozori",exact:true}).count(),1);
    await arrive();
    assert.equal(updates.length,3,"arrival is local, not a status update");
    await map.getByRole("button",{name:"#QA32 topshirish"}).click();
    const delivery=page.getByRole("dialog",{name:"Buyurtma yetkazildimi?"});
    await delivery.getByText("Sergeli bozori",{exact:true}).waitFor();
    await delivery.getByRole("button",{name:"Ortga",exact:true}).click();
    await map.getByRole("button",{name:"#QA32 topshirish"}).click();
    assert.equal(updates.length,3);
    await delivery.getByRole("button",{name:"Tasdiqlash",exact:true}).evaluate(button=>{button.click();button.click()});
    await delivery.waitFor({state:"hidden",timeout:10000});
    await map.getByRole("button",{name:"#QA32 manzilini tanlash"}).waitFor({state:"hidden"});
    assert.equal(updates.length,4);
    assert.equal(updates[3].id,"QA32");
    assert.equal(updates[3].body.status,"COMPLETED");
    assert.equal("paymentMethodCode" in updates[3].body,false);
    await map.getByRole("button",{name:"Buyurtmalarga qaytish"}).click();
    await map.waitFor({state:"hidden"});
    await page.getByRole("button",{name:"Yetkazish marshrutini ochish"}).click();
    await map.getByRole("button",{name:"Sergeli metrosi",exact:true}).waitFor();
    await queue.click();
    assert.equal(await map.locator("li").count(),2);
    await choose("QA33").click();
    await arrive();
    await map.getByRole("button",{name:"#QA33 topshirish"}).click();
    const collectionText=await delivery.getByText(/Olinadigan to‘lov:/).innerText({timeout:10000});
    assert.equal(collectionText.replace(/\D/g,""),"17000");
    const submit=delivery.getByRole("button",{name:"Tasdiqlash",exact:true});
    assert.equal(await submit.isDisabled(),true);
    await delivery.getByRole("radio",{name:"Naqd",exact:true}).check();
    await submit.click();
    await delivery.getByText(/Xaritadan manzilni qayta tanlang/).waitFor();
    assert.equal(await submit.isDisabled(),true);
    assert.equal(updates.length,5);
    assert.equal(updates[4].id,"QA33");
    assert.equal(updates[4].body.paymentMethodCode,"CASH");
    assert.equal(updates[4].body.amount,17000);
    await delivery.getByRole("button",{name:"Ortga",exact:true}).click();
    await queue.waitFor({state:"hidden"});
    enabled=false;
    await page.reload({waitUntil:"domcontentloaded"});
    await page.getByRole("heading",{name:"#QA31"}).waitFor();
    assert.equal(await map.count(),0);
    assert.equal(await page.getByRole("button",{name:"Yetkazish marshrutini ochish"}).count(),0);
    console.log(width+": pickup, GPS pending, three stops, paid/unpaid and conflict, disabled scope");
    await ctx.close();
  }
}finally{await browser.close();}
