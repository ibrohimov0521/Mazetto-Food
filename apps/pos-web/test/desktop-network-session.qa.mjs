/* global window, localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3497");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const user = { id:"demo-user",branchId:"demo",employeeId:"employee",roles:["CASHIER"],permissions:["POS_USE","ORDER_VIEW","PAYMENT_CREATE","SHIFT_VIEW_OWN"] };
const shift = {id:"server-shift",status:"OPEN",shiftNumber:53,branchId:"demo",openedAt:"2026-12-18T06:10:22Z",openingBalance:"0"};
const catalog = {branchId:"demo",categories:[],products:[],tables:[],paymentMethods:[{code:"CASH",name:"Naqd"}]};
const webSession = (access) => ({user,tokens:{accessToken:access,tokenType:"Bearer"}});
const browser = await chromium.launch(process.env.CHROMIUM_EXECUTABLE_PATH ? {executablePath:process.env.CHROMIUM_EXECUTABLE_PATH} : {});
const cases = [
  "network-reset","500-html","503-json","403-access-restored","read-timeout","offline-cache-then-online",
  "parallel-401-refresh","parallel-401-refresh-protected","refresh-503-retains-session","refresh-401-expiry","refresh-401-expiry-protected",
  "refreshed-request-still-401","refreshed-request-still-401-protected","aborted-fetch-does-not-start-native-fallback","native-fallback-pending-times-out",
];

try {
 for(const test of cases.filter((entry)=>!process.env.QA_CASE || entry.includes(process.env.QA_CASE))) {
  const context=await browser.newContext({userAgent:"Mozilla/5.0 MAZETTO-Desktop/0.2.26"});
  try {
   await context.addInitScript(({mode,session,shift,catalog})=>{
    localStorage.setItem("mazetto.auth.session",JSON.stringify(session));
    window.nativeFixtureCalls=[];
    if (mode.endsWith("-protected")) {
      window.protectedFixtureStore=JSON.stringify({...session,tokens:{...session.tokens,refreshToken:"protected-fixture"}});
      window.mazettoDesktop={session:{
        load:async ()=>window.protectedFixtureStore,
        save:async (raw)=>{window.protectedFixtureStore=raw;},
        clear:async ()=>{window.protectedFixtureStore=null;},
      }};
    }
    if (["read-timeout","aborted-fetch-does-not-start-native-fallback","native-fallback-pending-times-out"].includes(mode)) {
      const realTimeout=AbortSignal.timeout.bind(AbortSignal);
      AbortSignal.timeout=(ms)=>realTimeout(Math.min(ms,650));
    }
    if (["offline-cache-then-online","aborted-fetch-does-not-start-native-fallback","native-fallback-pending-times-out"].includes(mode)) {
      window.mazettoDesktop={api:{request:async ({path,method})=>{
       window.nativeFixtureCalls.push([path,method]);
       if (path === "/pos/catalog" && mode === "native-fallback-pending-times-out") return new Promise(()=>{});
       const data=path==="/pos/catalog"?catalog:path==="/cash-register/shift"?shift:[];
       return {status:200,contentType:"application/json",body:JSON.stringify({success:true,data}),desktopSource:"offline-cache",cachedAt:new Date().toISOString()};
      }}};
    }
   },{mode:test,session:webSession("old"),shift,catalog});
   let healthy = false;
   let refreshCalls = 0;
   let oldReads = 0;
   let freshReads = 0;
   const unexpectedWrites=[];
   const authCase=test.startsWith("refresh")||test.startsWith("parallel-401-refresh");
   const pausedReads=[];
   await context.route("**/*",async route=>{
    const req=route.request();
    const url=new URL(req.url());
    if (!url.pathname.startsWith("/api/v1/"))
      return url.origin===base.origin ? route.continue() : route.abort();
    assert.ok(["127.0.0.1","localhost"].includes(url.hostname),"No production API permitted");
    const path=url.pathname.slice("/api/v1".length);
    if(path==="/auth/refresh"){
      refreshCalls++;
      if(test.endsWith("-protected")) assert.equal(req.postDataJSON()?.refreshToken,"protected-fixture");
      if(test.startsWith("refresh-401-expiry"))return route.fulfill({status:401,json:{success:false}});
      if(test==="refresh-503-retains-session"&&!healthy)return route.fulfill({status:503,json:{success:false}});
      const renewed=webSession("new");
      if(test.endsWith("-protected")) renewed.tokens.refreshToken="protected-rotated";
      return route.fulfill({json:{success:true,data:renewed}});
    }
    if(req.method()!=="GET"){
      if(!path.startsWith("/realtime/")&&!["/devices/heartbeat","/auth/logout"].includes(path))unexpectedWrites.push(path);
      return route.fulfill({status:405,json:{success:false}});
    }
    if (authCase && (["/pos/catalog","/cash-register/shift"].includes(path) || test.startsWith("refreshed-request-still-401"))) {
      const token=req.headers().authorization;
      if(token==="Bearer old") oldReads++;
      if(token==="Bearer new") freshReads++;
      if (token==="Bearer old" || (token==="Bearer new" && test.startsWith("refreshed-request-still-401"))) {
        return route.fulfill({status:401,json:{success:false,error:{message:"Expired fixture"}}});
      }
    }
    if(path==="/pos/catalog"&&!healthy){
      if(["network-reset","offline-cache-then-online","native-fallback-pending-times-out"].includes(test))return route.abort("connectionreset");
      if(test==="500-html")return route.fulfill({status:500,contentType:"text/html",body:"<p>Synthetic proxy error</p>"});
      if(test==="403-access-restored")return route.fulfill({status:403,json:{success:false,error:{message:"Ruxsat vaqtincha mavjud emas"}}});
      if(test==="503-json")return route.fulfill({status:503,json:{success:false,error:{message:"Xizmat vaqtincha band",requestId:"qa-503"}}});
      if(["read-timeout","aborted-fetch-does-not-start-native-fallback"].includes(test)){
        pausedReads.push(route); return;
      }
    }
    const data=path==="/pos/catalog"?catalog:path==="/cash-register/shift"?shift:[];
    return route.fulfill({json:{success:true,data}});
   });

   const page=await context.newPage();
   const errors=[];
   page.on("pageerror",error=>errors.push(error.message));
   await page.goto(new URL("/pos",base).href);
   const loaded=page.getByText("0 ta mahsulot",{exact:true});
   const alert=page.getByRole("alert");
   const retry=page.getByRole("button",{name:"Qayta urinish",exact:true});
   if(test.startsWith("refresh-401-expiry")||test.startsWith("refreshed-request-still-401")){
     await page.waitForURL("**/login",{timeout:14000});
     assert.equal(await page.evaluate(()=>localStorage.getItem("mazetto.auth.session")),null);
     if(test.endsWith("-protected")) assert.equal(await page.evaluate(()=>window.protectedFixtureStore),null);
     assert.equal(refreshCalls,1);
   }else if (test.startsWith("parallel-401-refresh")){
     await loaded.waitFor({timeout:14000});
     assert.ok(oldReads>=2&&freshReads>=2,JSON.stringify({oldReads,freshReads}));
     assert.equal(refreshCalls,1);
     if(test.endsWith("-protected")) {
       const stored=await page.evaluate(()=>JSON.parse(window.protectedFixtureStore));
       assert.equal(stored.tokens.accessToken,"new");
       assert.equal(stored.tokens.refreshToken,"protected-rotated");
       assert.equal(await page.evaluate(()=>localStorage.getItem("mazetto.auth.session")),null);
     }
   }else if (test==="offline-cache-then-online"){
     await loaded.waitFor({timeout:14000});
     const calls=await page.evaluate(()=>window.nativeFixtureCalls);
     assert.ok(calls.some(([path])=>path==="/pos/catalog"));
     healthy=true;
     await page.reload();
     await loaded.waitFor({timeout:14000});
     assert.deepEqual(await page.evaluate(()=>window.nativeFixtureCalls),[]);
   }else{
     if (test==="500-html")await alert.filter({hasText:"Server xatosi: 500"}).waitFor({timeout:8000});
     if (test==="403-access-restored")await alert.filter({hasText:"Ruxsat vaqtincha mavjud emas"}).waitFor({timeout:8000});
     if (test==="503-json")await alert.filter({hasText:"qa-503"}).waitFor({timeout:8000});
     if (test==="refresh-503-retains-session"){
       await alert.filter({hasText:"Sessiyani hozir yangilab"}).waitFor({timeout:8000});
       assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem("mazetto.auth.session")).tokens.accessToken),"old");
     }
     await retry.waitFor({timeout:8000}).catch(async (error)=>{
       const calls=await page.evaluate(()=>window.nativeFixtureCalls);
       throw new Error(test+" did not return a retry: "+JSON.stringify(calls)+" "+error.message);
     });
     if(test==="aborted-fetch-does-not-start-native-fallback"){
       const calls=await page.evaluate(()=>window.nativeFixtureCalls);
       assert.equal(calls.filter(([p])=>p==="/pos/catalog").length,0);
     }
     if(test==="native-fallback-pending-times-out"){
       const calls=await page.evaluate(()=>window.nativeFixtureCalls);
       assert.ok(calls.some(([path])=>path==="/pos/catalog"));
     }
     healthy=true;
     await retry.click();
     await loaded.waitFor({timeout:14000});
   }
   assert.deepEqual(errors,[]);
   assert.deepEqual(unexpectedWrites,[]);
   console.log("PASS",test);
  } catch(error) {
   process.exitCode=1;
   console.error("FAIL",test,error.message);
  } finally {await context.close();}
 }
}finally{await browser.close();}
