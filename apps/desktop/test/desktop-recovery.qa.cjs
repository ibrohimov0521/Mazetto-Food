const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {once}=require("node:events");
const {mkdtemp}=require("node:fs/promises");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {_electron}=require("playwright");
const appDir=join(__dirname,"..");
const exe=require("electron");
const profile=()=>mkdtemp(join(tmpdir(),"dot-mazetto-recovery-profile-"));
const listen=async (s,p=0)=>{s.listen(p,"127.0.0.1");await once(s,"listening");return s.address().port};
const close=async s=>{if(s.listening){s.close();s.closeAllConnections();await once(s,"close")}};
const sleep=(ms)=>new Promise(resolve=>setTimeout(resolve,ms));
let writes=0;
const api=createServer((req,res)=>{if(!["GET","HEAD"].includes(req.method))writes++; res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify({success:true,data:{ok:true}}))});
const createUi=()=>createServer((req,res)=>res.writeHead(200,{"Content-Type":"text/html"}).end("<!doctype html><title>Mazetto local test</title><main>Local fixture ready</main>"));
const mainInfo=(electron,t)=>electron.evaluate(({BrowserWindow},t)=>{
 const win=BrowserWindow.getAllWindows()[0];if(!win||win.isDestroyed())return null;
 const u=win.webContents.getURL();return {healthy:u===t || u===t+"/",recovery:u.startsWith("data:text/html")?decodeURIComponent(u.slice(u.indexOf(",")+1)).match(/MZ-SHELL-[A-Z]+/)?.[0]:null};
},t);
async function expectState(e,t,key,val){
 let last;for(let j=0;j<100;j++){try{last=await mainInfo(e,t);if(last?.[key]===val)return;}catch { /* The renderer can be unavailable while its replacement starts. */ }await sleep(100)}
 assert.fail("expected "+key+"="+val+", got "+JSON.stringify(last));
}
async function clickRetry(e){
 const pages=e.windows();
 const data=pages.find(p=>p.url().startsWith("data:text/html"));
 if(!data)throw Error("Recovery window not available via Playwright");
 await data.getByRole("link",{name:"Qayta urinish"}).click();
}
(async()=>{
 if(process.env.MAZETTO_RECOVERY_QA!=="1") throw Error("Use MAZETTO_RECOVERY_QA=1 on a disposable QA profile with free ports 7359 and 7360.");
 for (const port of [7359,7360]) {const probe=createServer();await listen(probe,port);await close(probe);}
 const apiPort=await listen(api); let ui=createUi(); const port=await listen(ui);const base="http://127.0.0.1:"+port;
 let e;
 const launch=async()=>{
  const userData=await profile();
  const env={...process.env,MAZETTO_DESKTOP_UI_URL:base,MAZETTO_API_URL:"http://127.0.0.1:"+apiPort+"/api/v1",MAZETTO_DESKTOP_UPDATE_URL:"http://127.0.0.1:"+apiPort+"/updates/",MAZETTO_PRINTER_HOST:"",ELECTRON_ENABLE_LOGGING:"0"};
  const a=await _electron.launch({executablePath:exe,args:["--user-data-dir="+userData,"."],cwd:appDir,env,timeout:20000});
  const actual=await a.evaluate(({app})=>app.getPath("userData"));
  assert.equal(actual.toLowerCase(),userData.toLowerCase());
  return a;
 };
 try{
  e=await launch();await expectState(e,base,"healthy",true);await (await e.firstWindow()).getByText("Local fixture ready").waitFor();
  await close(ui);
  await e.evaluate(({BrowserWindow},base)=>{ const w=BrowserWindow.getAllWindows()[0];void w.loadURL(base+"/shift").catch(()=>{});},base);
  await expectState(e,base,"recovery","MZ-SHELL-NAV");console.log("PASS native navigation failure after local UI service stops");
  ui=createUi();await listen(ui,port);await clickRetry(e);await expectState(e,base,"healthy",true);console.log("PASS manual retry after local service restarts");
  await e.evaluate(({BrowserWindow})=>{setTimeout(()=>BrowserWindow.getAllWindows()[0]?.webContents.forcefullyCrashRenderer(),250);});
  await expectState(e,base,"recovery","MZ-SHELL-RENDER");console.log("PASS real Electron renderer termination");
  const label=await e.evaluate(async ({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.executeJavaScript("document.querySelector(\x27.primary\x27)?.getAttribute(\x27href\x27)")); assert.equal(label,base+"/"); await e.evaluate(({BrowserWindow},url)=>{void BrowserWindow.getAllWindows()[0].loadURL(url);},label); await expectState(e,base,"healthy",true);console.log("PASS fresh renderer is responsive and retry target restores panel");
  await e.close();e=null;await close(ui);
  e=await launch();await expectState(e,base,"recovery","MZ-SHELL-BOOT");console.log("PASS startup with unavailable local panel");
  assert.equal(writes,0);console.log("PASS no non-GET requests");
 }finally{if(e)await e.close().catch(()=>{});await close(ui);await close(api)}
})().catch(e=>{console.error(e);process.exitCode=1});
