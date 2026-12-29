/* global localStorage, document, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3468");
assert.equal(base.hostname, "127.0.0.1");
const browser = await chromium.launch();
const actor={id:"qa-admin", employeeId:"admin", branchId:"qa-branch", roles:["BRANCH_MANAGER"],permissions:["ADMIN_ACCESS","SHIFT_VIEW_BRANCH","CASH_HANDOVER_FORCE","SHIFT_VIEW_OWN"]};
const shift={id:"qa-source",shiftNumber:64,status:"CLOSED",type:"CASHIER",openedAt:"2026-12-25T08:00:00Z",closedAt:"2026-12-25T17:00:00Z",openingBalance:"10000",expectedCash:"100000",closingBalance:"50000",cashDifference:"-50000",orderCount:3,salesTotal:"90000",cashTotal:"90000",branch:{id:"qa-branch",code:"QA",name:"QA"},employee:{id:"qa-cashier",firstName:"QA"}};
try {
  for(const width of [390,1440]) {
    const ctx=await browser.newContext({viewport:{width,height:850},isMobile:width===390,hasTouch:width===390});
    try {
      await ctx.addInitScript(user=>localStorage.setItem("mazetto.auth.session",JSON.stringify({user,tokens:{accessToken:"qa-local",tokenType:"Bearer"}})),actor);
      const summary={original:"50000",cash:"0",accounting:"0",remaining:"50000",receivers:[{id:"qa-receiver",shiftNumber:65,employee:{firstName:"QA receiver"}}],history:[]};
      const posts=[];
      await ctx.route("**/api/v1/**",route=>{
        const req=route.request(), path=new URL(req.url()).pathname.replace(/^\/api\/v1/,"");
        assert.ok(["127.0.0.1","localhost"].includes(new URL(req.url()).hostname));
        let data=[];
        if(path==="/shifts") data=[{...shift,shortage:summary}];
        else if(path==="/cash-register/shift/qa-source/transactions") data={items:[],total:0};
        else if(path==="/shifts/qa-source/shortage"){
          if(req.method()==="POST"){
            const payload=req.postDataJSON();posts.push(payload);
            assert.ok(payload.requestKey);
            const amount=Number(payload.amount);
            assert.ok(amount<=Number(summary.remaining));
            if(payload.kind==="CASH_RECEIVED"){
              assert.equal(payload.confirmCashReceived,true); assert.equal(payload.receivingShiftId,"qa-receiver");summary.cash=String(Number(summary.cash)+amount);
            }else{assert.equal(payload.confirmCashReceived,undefined);assert.equal(payload.receivingShiftId,undefined);summary.accounting=String(Number(summary.accounting)+amount);}
            summary.remaining=String(Number(summary.remaining)-amount);
            summary.history.push({id:"qa-"+posts.length,kind:payload.kind,amount:payload.amount,reason:payload.reason,createdAt:shift.closedAt,actor:"QA administrator",receivingShiftNumber:payload.kind==="CASH_RECEIVED"?65:null});
          }
          data=summary;
        }else if(req.method()!=="GET"&&path!=="/devices/heartbeat")assert.fail("Unexpected mutation "+path);
        return route.fulfill({json:{success:true,data}});
      });
      const page=await ctx.newPage();
      await page.goto(new URL("/admin/shifts",base).href,{waitUntil:"domcontentloaded"});
      await page.getByRole("button",{name:"#64 smenani ochish"}).click();
      const panel=page.getByRole("dialog");
      await panel.getByText("Kamomadni qoplash",{exact:true}).waitFor();
      const save=panel.getByRole("button",{name:"Qoplamani tasdiqlash"});
      assert.equal(await save.isDisabled(),true);
      await panel.getByRole("combobox",{name:"Pulni olgan ochiq kassa smenasi",exact:true}).click();
      await page.getByRole("option",{name:/#65 · QA receiver/}).click();
      await panel.getByLabel("Qoplanadigan summa (so‘m)").fill("20000");
      await panel.getByLabel("Sabab va kimdan olindi").fill("QA naqd qoplash");
      assert.equal(await save.isDisabled(),true);
      await panel.getByRole("checkbox",{name:/Pul haqiqatan/}).check();
      await save.click();
      await panel.getByText("QA naqd qoplash",{exact:true}).waitFor();
      await panel.getByRole("combobox",{name:"Qoplash turi",exact:true}).click();
      await page.getByRole("option",{name:/Hisob xatosi tasdiqlandi/}).click();
      await panel.getByLabel("Qoplanadigan summa (so‘m)").fill("30001");
      await panel.getByLabel("Hisob xatosining sababi va dalil").fill("QA hujjatdagi xato");
      assert.equal(await save.isDisabled(),true);
      await panel.getByLabel("Qoplanadigan summa (so‘m)").fill("30000");
      await save.click();
      await panel.getByText("QA hujjatdagi xato",{exact:true}).waitFor();
      assert.equal(await panel.getByRole("button",{name:"Qoplamani tasdiqlash"}).count(),0);
      assert.equal(posts.length,2);
      assert.equal(summary.remaining,"0");
      assert.equal(shift.cashDifference,"-50000");
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
      console.log(width+"px: shortage cash confirmation, remaining limit, accounting correction, immutable close passed");
    } finally {await ctx.close();}
  }
}finally{await browser.close();}
