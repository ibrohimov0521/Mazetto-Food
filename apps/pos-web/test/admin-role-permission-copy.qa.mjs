/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin=new URL(process.env.POS_WEB_QA_URL??"http://127.0.0.1:3978").origin;
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const right={id:"p1",code:"STAFF_PASSWORD_RESET",name:"Reset staff passwords"};
const roles=[
  {id:"r1",code:"CASHIER",name:"Cashier",isSystem:true,isBranchScoped:true,description:"Access account and token",permissions:[]},
  {id:"r2",code:"FIXTURE_PARTNER",name:"Smena nazoratchisi",isSystem:false,isBranchScoped:true,permissions:[{permission:right}]},
];
const browser=await chromium.launch();
try {
  for(const [width,mode] of [[320,"roles"],[390,"view"],[1440,"manage"]]) {
    const permissions=mode==="manage"?["*"]:["ADMIN_ACCESS","ROLE_VIEW",...(mode==="view"?["PERMISSION_VIEW"]:[])];
    const user={id:"qa-"+mode,tenantId:"qa",roles:mode==="manage"?["SUPER_ADMIN"]:["FIXTURE_ROLE"],permissions,isGlobalScope:true};
    const ctx=await browser.newContext({viewport:{width,height:860},serviceWorkers:"block"});
    await ctx.addInitScript(user=>localStorage.setItem("mazetto.auth.session",JSON.stringify({user,tokens:{accessToken:"qa",tokenType:"Bearer"}})),user);
    let matrixRequests=0;
    let writes=0;
    await ctx.route("**/*",route=>{
      const req=route.request(), url=new URL(req.url());
      if(url.origin!==origin)return route.abort();
      if(!url.pathname.startsWith("/api/v1/"))return route.continue();
      if(req.method()!=="GET"){
        if(/\/roles(?:\/|$)/.test(url.pathname))writes++;
        return route.abort();
      }
      if(url.pathname.endsWith("/permissions")) {
        matrixRequests++;
        if(mode==="roles")return route.fulfill({status:403,json:{success:false}});
      }
      const data=url.pathname.endsWith("/permissions")?[right]:url.pathname.endsWith("/roles")?roles:url.pathname.endsWith("/auth/me")?user:[];
      return route.fulfill({json:{success:true,data}});
    });
    const page=await ctx.newPage();
    await page.goto(origin+"/admin/roles");
    await page.getByText("Smena nazoratchisi",{exact:true}).first().waitFor({timeout:15000});
    await page.getByText("Maxsus rol",{exact:true}).first().waitFor();
    await page.getByText("Tizim roli",{exact:true}).first().waitFor();
    const change=page.getByRole("button",{name:"Yangi maxsus rol"});
    if(mode==="roles"){
      assert.equal(matrixRequests,0);
      await page.getByText("Matritsani ko‘rish uchun ruxsat kerak",{exact:true}).waitFor();
    } else {
      assert.ok(matrixRequests>0);
      await page.getByText("Xodim parolini yangilash",{exact:true}).filter({visible:true}).first().waitFor();
      assert.equal(await page.getByText(right.code,{exact:true}).count(),0);
      assert.equal(await page.getByText(right.name,{exact:true}).count(),0);
    }
    if(mode==="manage"){
      await change.click();
      const editor=page.getByRole("dialog");
      await editor.getByRole("checkbox",{name:/Xodim parolini yangilash/}).waitFor();
      assert.equal(await editor.getByText(right.code,{exact:true}).count(),0);
      await page.keyboard.press("Escape");
      await editor.waitFor({state:"hidden"});
    } else assert.equal(await change.count(),0);
    assert.equal(writes,0);
    console.log(width,mode,"correct read/manage boundary and localized permission copy");
    await ctx.close();
  }
} finally {await browser.close();}
